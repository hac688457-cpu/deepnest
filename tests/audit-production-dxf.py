"""Independent R12 audit against original JSON axes/corners and native placements."""
import json
import math
import sys
from pathlib import Path
import ezdxf
from shapely.geometry import Polygon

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
                expected_outer.append(outline)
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
    for e,points in zip(actual_outer,expected_outer):
        assert e.dxftype()=='POLYLINE' and e.is_closed
        polygon_equal([tuple(v.dxf.location)[:2] for v in e.vertices],points)
    for e,points in zip(actual_miter,expected_miter):
        assert e.dxftype()=='LINE'
        close([tuple(e.dxf.start)[:2],tuple(e.dxf.end)[:2]],points)
    for layer,points in expected_ordinary:
        found=[e for e in entities if e.dxf.layer==layer]
        assert len(found)==1 and found[0].is_closed
        polygon_equal([tuple(v.dxf.location)[:2] for v in found[0].vertices],points)
    assert len(entities)==len(actual_outer)+len(actual_miter)+len(expected_ordinary)+sum(e.dxf.layer=='SHEET_BOUNDARIES' for e in entities)
    print(path.name,'R12_OK',len(actual_outer),'OUTER',len(actual_miter),'MITER',len(expected_ordinary),'ordinary',
          f'edge={minimum_edge:.6f} spacing={minimum_spacing:.6f}')

check(root/'combined.dxf',sheets,True)
nonempty = [s for s in sheets if s['sheetplacements']]
files = sorted(root.glob('sheet_*.dxf'))
assert len(files)==len(nonempty)
for path,sheet in zip(files,nonempty):check(path,[sheet],False)
print('PRODUCTION_INDEPENDENT_AUDIT_OK')
