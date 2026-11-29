"""Independent R12 audit against original JSON axes/corners and native placements."""
import json
import math
import sys
from pathlib import Path
import ezdxf
from shapely.geometry import Polygon

def check_transforms(root):
    cases=0
    for scale in (25.4,72,90,96):
        for rotation in (0,90,180,270,37.25):
            for suffix,selected,combined in [('combined',[0,1],True),('sheet-0',[0],False),('sheet-1',[1],False)]:
                path=root/f'{scale}-{rotation}-{suffix}.dxf'
                doc=ezdxf.readfile(path)
                assert doc.dxfversion=='AC1009' and not doc.audit().errors
                outer=list(doc.modelspace().query('*[layer=="OUTER_CUT"]'))
                miters=list(doc.modelspace().query('*[layer=="MITER_CUT"]'))
                assert len(outer)==5*len(selected) and len(miters)==4*len(selected)
                oi=mi=0
                a=math.radians(rotation);c=math.cos(a);s=math.sin(a)
                for si in selected:
                    for source in range(1,5):
                        def xy(x,y):
                            return (x*c-y*s+80+source*110-17,-(x*s+y*c+90-23+(si*313 if combined else 0)))
                        corners=[xy(x,y) for x,y in [(0,0),(100,0),(100,-40),(0,-40)]]
                        removed=() if source==1 else (3,) if source==2 else (1,) if source==3 else (1,3)
                        paths=outer[oi:oi+(2 if source==4 else 1)];oi+=len(paths)
                        segments=[]
                        for e in paths:
                            assert e.dxftype()=='POLYLINE' and bool(e.is_closed)==(source==1)
                            points=[tuple(v.dxf.location)[:2] for v in e.vertices]
                            assert len(points)==(2 if source==4 else 4)
                            segments+=list(zip(points,points[1:]+(points[:1] if e.is_closed else [])))
                        def same(p,q):return math.dist(p,q)<1e-7
                        # Every retained edge is directed along the CCW source perimeter.
                        for i in range(4):
                            found=sum(same(p,corners[i]) and same(q,corners[(i+1)%4]) for p,q in segments)
                            assert found==(0 if i in removed else 1),(path,source,i,segments)
                        assert len(segments)==4-len(removed)
                        axes=miters[mi:mi+len(removed)];mi+=len(axes)
                        for e,x in zip(axes,([] if source==1 else [0] if source==2 else [100] if source==3 else [0,100])):
                            assert e.dxftype()=='LINE'
                            p,q=tuple(e.dxf.start)[:2],tuple(e.dxf.end)[:2]
                            assert same(p,xy(x,0)) and same(q,xy(x,-40))
                            segments.append((p,q))
                        assert len(segments)==4
                        for i in range(4):
                            p,q=corners[i],corners[(i+1)%4]
                            assert sum((same(p,u) and same(q,v)) or (same(p,v) and same(q,u)) for u,v in segments)==1
                        assert abs(sum(math.dist(p,q) for p,q in segments)-280)<1e-6
            cases+=1
    print(f'PRODUCTION_INDEPENDENT_TRANSFORMS_OK ({cases} cases, {cases*3} R12 files)')

if sys.argv[1]=='--transforms':
    check_transforms(Path(sys.argv[2]))
    sys.exit(0)

root = Path(sys.argv[1])
data = json.loads((root/'nest.json').read_text())
parts, sheets = data['parts'], data['nest']['placements']
factor = 25.4/float(data['scale'])
sources = {Path(p).name: json.loads(Path(p).read_text()) for p in data['files'] if p.endswith('.json')}
records = {(name,p['part_id']): p for name,source in sources.items() for p in source['parts']}
tol = 1e-6

def close(a,b):
    assert len(a)==len(b)
    for p,q in zip(a,b):
        assert math.dist(p,q)<tol, (p,q)

def polygon_equal(a,b):
    assert len(a)==len(b)
    assert all(any(math.dist(p,q)<tol for q in b) for p in a), (a,b)

def check(path, selected, combined):
    doc = ezdxf.readfile(path)
    assert doc.dxfversion=='AC1009'
    assert not doc.audit().errors
    entities = list(doc.modelspace())
    layers = {e.dxf.layer for e in entities}
    assert layers <= {layer.dxf.name for layer in doc.layers}
    assert all(e.dxftype() in ('LINE','POLYLINE') for e in entities)
    actual_outer = [e for e in entities if e.dxf.layer=='OUTER_CUT']
    actual_miter = [e for e in entities if e.dxf.layer=='MITER_CUT']
    expected_outer, expected_miter, expected_ordinary = [], [], []
    height = 0
    minimum_edge = math.inf
    minimum_spacing = math.inf
    for si, sheet in enumerate(selected):
        bounds = parts[sheet['sheet']]['bounds']
        shapes=[]
        for pi,placement in enumerate(sheet['sheetplacements']):
            part = parts[placement['source']]
            a=math.radians(placement['rotation']);c=math.cos(a);s=math.sin(a)
            def transform(point):
                x,y=point[:2]
                return (x*c+y*s+(placement['x']-bounds['x'])*factor,
                        -x*s+y*c-(placement['y']-bounds['y'])*factor-height)
            if part.get('productionId'):
                source = records[(part['filename'],part['partId'])]
                outline = [transform(p) for p in source['outline_local']]
                miters = [op for op in source['operations'] if op['kind']=='miter']
                removed = {3 if op['end']=='start' else 1 for op in miters}
                edges = [(outline[i],outline[(i+1)%4]) for i in range(4) if i not in removed]
                if not removed:
                    expected_outer.append((True,outline))
                else:
                    # Independently join retained directed edges only when their endpoints meet.
                    chains = [[a,b] for a,b in edges]
                    while True:
                        pair = next(((i,j) for i,p in enumerate(chains) for j,q in enumerate(chains)
                                     if i!=j and math.dist(p[-1],q[0])<tol),None)
                        if pair is None:break
                        i,j=pair
                        joined=chains[i]+chains[j][1:]
                        chains=[p for k,p in enumerate(chains) if k not in pair]+[joined]
                    assert sorted(map(len,chains))==([4] if len(removed)==1 else [2,2])
                    expected_outer.extend((False,p) for p in chains)
                # These nominal segments must cover the original closed perimeter exactly once.
                union = edges + [(transform(op['axis_local'][0]),transform(op['axis_local'][1])) for op in miters]
                assert len(union)==4
                for i in range(4):
                    a,b=outline[i],outline[(i+1)%4]
                    assert sum((math.dist(a,p)<tol and math.dist(b,q)<tol) or
                               (math.dist(a,q)<tol and math.dist(b,p)<tol) for p,q in union)==1
                for op in source['operations']:
                    if op['kind']=='miter':expected_miter.append([transform(p) for p in op['axis_local']])
            else:
                # Ordinary rectangular SVG in mixed scenario; SVG Y runs down.
                outline = [transform(p) for p in [(0,0),(100,0),(100,-50),(0,-50)]]
                expected_ordinary.append((f'PART_{si+1}_{pi+1}',outline))
            shape=Polygon(outline)
            assert shape.is_valid and shape.area>0
            x0,y0,x1,y1=shape.bounds
            edge=min(x0,bounds['width']*factor-x1,-height-y1,y0+height+bounds['height']*factor)
            assert edge>=4-0.001, edge
            minimum_edge=min(minimum_edge,edge)
            for other in shapes:
                distance=shape.distance(other)
                assert distance>=8-0.001,distance
                minimum_spacing=min(minimum_spacing,distance)
            shapes.append(shape)
        if combined:height+=bounds['height']*factor+data.get('gap',0)*factor
    assert len(actual_outer)==len(expected_outer),(len(actual_outer),len(expected_outer))
    assert len(actual_miter)==len(expected_miter),(len(actual_miter),len(expected_miter))
    remaining=list(actual_outer)
    for closed,points in expected_outer:
        def matches(e):
            if e.dxftype()!='POLYLINE' or bool(e.is_closed)!=closed:return False
            actual=[tuple(v.dxf.location)[:2] for v in e.vertices]
            if len(actual)!=len(points):return False
            if not closed:return all(math.dist(a,b)<tol for a,b in zip(actual,points))
            # Cyclic starting vertex is arbitrary; direction must still be CCW.
            area=sum(p[0]*q[1]-q[0]*p[1] for p,q in zip(actual,actual[1:]+actual[:1]))
            return area>0 and any(all(math.dist(actual[(i+j)%4],p)<tol for j,p in enumerate(points)) for i in range(4))
        found=[e for e in remaining if matches(e)]
        assert len(found)==1,(path,closed,points)
        remaining.remove(found[0])
    assert not remaining
    for e,points in zip(actual_miter,expected_miter):
        assert e.dxftype()=='LINE'
        close([tuple(e.dxf.start)[:2],tuple(e.dxf.end)[:2]],points)
    for layer,points in expected_ordinary:
        found=[e for e in entities if e.dxf.layer==layer]
        assert len(found)==1 and found[0].is_closed
        polygon_equal([tuple(v.dxf.location)[:2] for v in found[0].vertices],points)
    assert len(entities)==len(actual_outer)+len(actual_miter)+len(expected_ordinary)+sum(e.dxf.layer=='SHEET_BOUNDARIES' for e in entities)
    print(path.name,'R12_OK',len(actual_outer),'OUTER',sum(e.is_closed for e in actual_outer),'closed',sum(not e.is_closed for e in actual_outer),'open',len(actual_miter),'MITER',len(expected_ordinary),'ordinary',
          f'edge={minimum_edge:.6f} spacing={minimum_spacing:.6f}')

check(root/'combined.dxf',sheets,True)
nonempty = [s for s in sheets if s['sheetplacements']]
files = sorted(root.glob('sheet_*.dxf'))
assert len(files)==len(nonempty)
for path,sheet in zip(files,nonempty):check(path,[sheet],False)
print('PRODUCTION_INDEPENDENT_AUDIT_OK')
