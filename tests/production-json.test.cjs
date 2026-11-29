const assert = require('node:assert/strict');
const fs = require('node:fs');
const production = require('../main/production-json.js');
const dxf = require('../main/cnc-dxf.js');
const original = JSON.parse(fs.readFileSync(__dirname+'/fixtures/honeycomb/mixed.json','utf8'));
original.parts.sort((a,b)=>b.operations.filter(o=>o.kind==='miter').length-a.operations.filter(o=>o.kind==='miter').length);
const transformDir='/tmp/deepnest-multi-tool-split/transforms';
fs.mkdirSync(transformDir,{recursive:true});
const encode = p => JSON.stringify(p);
const clone = () => structuredClone(original);
for (const name of ['default','mixed']) {
  const payload = fs.readFileSync(__dirname+`/fixtures/honeycomb/${name}.json`,'utf8');
  const parsed = production.parse(payload);
  assert.equal(parsed.length, name === 'default' ? 36 : 16);
  assert.equal(parsed.flatMap(p=>p.lines).length, name === 'default' ? 72 : 18);
}
const bad = change => {const p=clone();change(p);assert.throws(()=>production.parse(encode(p)),/Invalid/);};
for (const change of [p=>p.production_schema_version=2,p=>p.model_version=3,p=>p.model='other',p=>p.units='inch',
  p=>p.parts=[],p=>p.counts.total_parts++,p=>p.counts.boards++,p=>p.counts.panels=-1,p=>p.counts.full_cells=1.5,p=>p.parts[1].part_id=p.parts[0].part_id,
  p=>p.parts[0].part_id='<img src=x onerror=alert(1)>',p=>p.parts[0].stock_size[0]=0,
  p=>p.parts[0].stock_size[0]=1e9,p=>p.parts[0].thickness++,p=>p.parts[0].outline_local.pop(),
  p=>p.parts[0].outline_local[2][0]++,p=>p.parts[0].outline_flat[0][1]++,
  p=>p.parts[0].local_to_flat[0][0]=-1,p=>p.parts[0].operations[0].kind='drill',
  p=>p.parts[0].operations[0].axis_flat[0][0]++,p=>p.parts[0].operations[0].axis_local[0][2]=1,
  p=>p.parts[0].operations[0].layer='OTHER',p=>p.parts[0].operations[0].offset++,
  p=>p.parts[0].operations[1].end=p.parts[0].operations[0].end,p=>p.parts[0].operations=[],
  p=>p.parts.find(x=>x.operations[0].kind==='straight').operations[0].axis_local=[],
  p=>p.parts[0].operations[0].tip_depth_from_top++,p=>p.parts[0].operations[0].order=2]) bad(change);
assert.throws(()=>production.parse('{"a":1e999}'));
assert.throws(()=>production.parse('null'));
assert.throws(()=>production.parse('{}'.repeat(production.MAX_BYTES/2+1)));
let deep=0; for(let i=0;i<40;i++) deep=[deep]; assert.throws(()=>production.parse(encode({...clone(),junk:deep})),/Invalid/);
// Ignored paths/text are never fetched, interpolated or executed.
const ignored = clone();ignored.exports={svg:'/etc/passwd'};ignored.warnings=['<script>throw 1</script>'];
assert.equal(production.parse(encode(ignored)).length,16);

// Keep validated JSON axis coordinates, rather than reconstructing or shifting the nominal line.
const precise=clone(),op=precise.parts[0].operations[0];
op.axis_local[0][1]+=1e-8;op.axis_flat[0][1]+=1e-8;
assert.equal(production.parse(encode(precise))[0].lines[0].points[0].y,-op.axis_local[0][1]);

const polygon = points => ({tagName:'polygon', points});
const parser = {conf:{}, polygonify:e=>e.points};
const entities = text => {
  const rows=text.trim().split('\n'), out=[]; let section=false, current;
  for(let i=0;i<rows.length;i+=2) {
    const code=Number(rows[i]),value=rows[i+1];
    if(code===2 && value==='ENTITIES') {section=true;continue;}
    if(!section) continue;
    if(code===0) {current={type:value,fields:{}};out.push(current);}
    else current.fields[code]=value;
  }
  return out;
};
const approx = (a,b) => assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
// Identical rectangles with 0, start-only, end-only and 2 miters, two instances each.
for (const scale of [25.4,72,90,96]) for (const rotation of [0,90,180,270,37.25]) {
  const f=scale/25.4;
  const pts=[[0,0],[100,0],[100,-40],[0,-40]].map(([x,y])=>({x:x*f,y:y*f}));
  const sheet={sheet:true,quantity:2,bounds:{x:17*f,y:23*f,width:500*f,height:300*f},svgelements:[polygon([{x:17*f,y:23*f},{x:517*f,y:23*f},{x:517*f,y:323*f},{x:17*f,y:323*f}])]};
  const parts=[sheet,...[[],[0],[100],[0,100]].map((ends,i)=>({productionId:'test:'+i,quantity:2,svgelements:[polygon(pts)],machining:{version:1,cutOutline:structuredClone(pts),lines:ends.map(x=>({layer:'MITER_CUT',replacesEdge:x===0?'start':'end',points:[{x:x*f,y:0},{x:x*f,y:-40*f}]}))}})),
    {quantity:1,svgelements:[polygon(pts)]}];
  const makePlacement=(source,id)=>({source,id,x:(80+source*110)*f,y:90*f,rotation});
  const nest={placements:[{sheet:0,sheetplacements:[1,2,3,4,5].map(s=>makePlacement(s,s))},{sheet:0,sheetplacements:[1,2,3,4].map(s=>makePlacement(s,10+s))}]};
  nest.machiningState=production.state(parts,scale);
  const output=dxf(nest,parts,scale,true,13*f,parser,{});
  const es=entities(output), outlines=es.filter(e=>e.type==='POLYLINE' && e.fields[8]==='OUTER_CUT');
  assert.equal(outlines.length,10);assert.equal(outlines.filter(e=>e.fields[70]==='1').length,2);assert.equal(outlines.filter(e=>e.fields[70]==='0').length,8);
  const lines=es.filter(e=>e.type==='LINE');assert.equal(lines.length,8);
  const contours=[];let contour;
  for(const e of es) {
    if(e.type==='POLYLINE') {contour={layer:e.fields[8],closed:e.fields[70]==='1',points:[]};contours.push(contour);}
    if(e.type==='VERTEX') contour.points.push([Number(e.fields[10]),Number(e.fields[20])]);
  }
  const actualContours=contours.filter(p=>p.layer==='OUTER_CUT');
  let cursor=0;
  const segmentEqual=(a,b)=>a.every((p,i)=>p.every((v,j)=>Math.abs(v-b[i][j])<1e-7));
  for(let si=0;si<2;si++) for(let source=1;source<=4;source++) {
    const a=rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    const expected=[[0,0],[100,0],[100,-40],[0,-40]].map(([x,y])=>[x*c-y*s+80+source*110-17,-(x*s+y*c+90-23+si*313)]);
    const removed=source===1?[]:source===2?[3]:source===3?[1]:[3,1];
    const paths=actualContours.slice(cursor,cursor+(source===4?2:1));cursor+=paths.length;
    assert.deepEqual(paths.map(p=>p.points.length),source===1?[4]:source===4?[2,2]:[4]);
    const segments=paths.flatMap(p=>p.points.slice(0,p.closed?p.points.length:-1).map((v,i)=>[v,p.points[(i+1)%p.points.length]]));
    const remaining=expected.map((v,i)=>[v,expected[(i+1)%4]]).filter((_,i)=>!removed.includes(i));
    assert.equal(segments.length,remaining.length);
    // Directed edge equality proves CCW, no accidental closure, exact coverage and no duplicates.
    for(const edge of remaining) assert.equal(segments.filter(s=>segmentEqual(s,edge)).length,1);
    const totalLength=segments.reduce((sum,[p,q])=>sum+Math.hypot(p[0]-q[0],p[1]-q[1]),0)+40*removed.length;
    approx(totalLength,280);
  }

  assert.equal(es.filter(e=>e.type==='POLYLINE' && e.fields[8]==='SHEET_BOUNDARIES').length,2);
  assert.equal(es.filter(e=>e.type==='POLYLINE' && e.fields[8]==='PART_1_5').length,1);
  assert.match(output,/2\nLAYER/);
  const c=Math.cos(rotation*Math.PI/180),s=Math.sin(rotation*Math.PI/180);
  // Independently calculate endpoint registration, sheet offset and Y inversion.
  const expected=[];
  for(let sheetIndex=0;sheetIndex<2;sheetIndex++) for(const source of [2,3,4]) for(const x of source===2?[0]:source===3?[100]:[0,100]) {
    const transform=y=>[x*c-y*s+80+source*110-17,-(x*s+y*c+90-23+sheetIndex*313)];
    expected.push([...transform(0),...transform(-40)]);
  }
  lines.forEach((line,i)=>[10,20,11,21].forEach((key,j)=>approx(Number(line.fields[key]),expected[i][j])));
  const sheets=dxf.sheets(nest,parts,scale,false,parser,{});assert.equal(sheets.length,2);
  const l2=entities(sheets[1]).filter(e=>e.type==='LINE');
  l2.forEach((line,i)=>{approx(Number(line.fields[10]),Number(lines[i+4].fields[10]));approx(Number(line.fields[20]),Number(lines[i+4].fields[20])+313);});
  fs.writeFileSync(`${transformDir}/${scale}-${rotation}-combined.dxf`,output);
  sheets.forEach((text,i)=>fs.writeFileSync(`${transformDir}/${scale}-${rotation}-sheet-${i}.dxf`,text));
  sheets.forEach((text,si)=>{
    const es=entities(text), outer=es.filter(e=>e.type==='POLYLINE' && e.fields[8]==='OUTER_CUT');
    assert.deepEqual(outer.map(e=>e.fields[70]),['1','0','0','0','0']);
    const vertices=es.filter(e=>e.type==='VERTEX' && e.fields[8]==='OUTER_CUT');
    const expected=actualContours.slice(si*5,si*5+5).flatMap(p=>p.points);
    assert.equal(vertices.length,expected.length);
    vertices.forEach((v,i)=>{approx(Number(v.fields[10]),expected[i][0]);approx(Number(v.fields[20]),expected[i][1]+si*313);});
  });
  const straightParts=[sheet,parts[1]];
  const straightNest={placements:[{sheet:0,sheetplacements:[makePlacement(1,1),makePlacement(1,2)]}]};
  straightNest.machiningState=production.state(straightParts,scale);
  const straight=dxf(straightNest,straightParts,scale,false,0,parser,{});
  assert(!straight.includes('MITER_CUT'));
  assert.equal(entities(straight).filter(e=>e.type==='POLYLINE' && e.fields[70]==='1').length,2);
  // The internal line/layer contract is reusable; only the adapter restricts JSON to miter/straight.
  const firstLine=parts[2].machining.lines[0];delete firstLine.replacesEdge;firstLine.layer='CUSTOM_LINE';
  assert.match(dxf(nest,parts,scale,false,0,parser,{}),/8\nCUSTOM_LINE/);
  firstLine.layer='MITER_CUT\n0\nEOF';
  assert.throws(()=>dxf(nest,parts,scale,false,0,parser,{}),/Unsupported machining/);
  firstLine.layer='MITER_CUT';firstLine.replacesEdge='start';
  // Reject malformed replacement declarations before either export can return data.
  const invalid=change=>{
    const before=structuredClone(parts[2].machining);change(parts[2].machining);
    assert.throws(()=>dxf(nest,parts,scale,false,0,parser,{}),/cut edge/);
    assert.throws(()=>dxf.sheets(nest,parts,scale,false,parser,{}),/cut edge/);
    parts[2].machining=before;
  };
  // Work on a fresh object each time, including repeated/unknown edges and generic metadata misuse.
  for(const change of [m=>m.lines[0].replacesEdge='unknown',m=>m.lines.push(structuredClone(m.lines[0])),
    m=>m.lines[0].points[0].x+=f,m=>m.lines[0].layer='CUSTOM_LINE',m=>m.version=2,
    m=>delete m.cutOutline,m=>m.cutOutline[1].x+=f,m=>m.cutOutline[0].x=NaN,m=>m.cutOutline=null,m=>m.lines=null,m=>m.lines[0]=null,
    m=>m.lines[0].points=null,m=>m.lines[0].points[1].y=Infinity,m=>m.lines[0].replacesEdge='end']) {
    invalid(change);
  }
  const element=parts[2].svgelements[0];
  for(const points of [[pts[0],pts[2],pts[1],pts[3]],pts.slice(0,3),[pts[0],pts[1],pts[2],pts[2]]]) {
    element.points=points;assert.throws(()=>dxf(nest,parts,scale,false,0,parser,{}),/cut edge/);
  }
  for(const points of [pts.slice().reverse(),[...pts.slice(2),...pts.slice(0,2)]]) {
    element.points=points;assert.equal(dxf(nest,parts,scale,true,13*f,parser,{}),output);
  }
  element.points=pts;
  // A generic interior line on an adapter-tagged part is additive too.
  const interior={layer:'INTERNAL',points:[{x:10*f,y:-10*f},{x:20*f,y:-20*f}]};
  parts[2].machining.lines.push(interior);
  assert.equal(entities(dxf(nest,parts,scale,false,0,parser,{})).filter(e=>e.type==='LINE' && e.fields[8]==='INTERNAL').length,2);
  parts[2].machining.lines.pop();
  // Generic operations without replacement metadata preserve the complete contour.
  const saved=parts[2].machining;
  parts[2].machining={version:1,lines:[{layer:'INTERNAL',points:[{x:10*f,y:-10*f},{x:20*f,y:-20*f}]}]};
  const generic=entities(dxf(nest,parts,scale,false,0,parser,{}));
  assert.equal(generic.filter(e=>e.type==='LINE' && e.fields[8]==='INTERNAL').length,2);
  assert.equal(generic.filter(e=>e.type==='POLYLINE' && e.fields[8]==='OUTER_CUT' && e.fields[70]==='1').length,4);
  parts[2].machining=saved;
  assert.throws(()=>dxf(nest,[],scale,false,0,parser,{}),/changed/);
  const incomplete=structuredClone(nest);incomplete.placements[1].sheetplacements.pop();
  assert.throws(()=>dxf(incomplete,parts,scale,false,0,parser,{}),/Incomplete/);
  assert.throws(()=>dxf.sheets(incomplete,parts,scale,false,parser,{}),/Incomplete/);
  const duplicate=structuredClone(nest);duplicate.placements[1].sheetplacements[0].id=1;
  assert.throws(()=>dxf(duplicate,parts,scale,false,0,parser,{}),/duplicate/);
  assert.throws(()=>dxf(nest,parts,scale+1,false,0,parser,{}),/changed/);
  parts[1].quantity++;assert.throws(()=>dxf(nest,parts,scale,false,0,parser,{}),/changed/);parts[1].quantity--;
  [parts[1],parts[2]]=[parts[2],parts[1]];assert.throws(()=>dxf(nest,parts,scale,false,0,parser,{}),/changed/);
}
console.log('PRODUCTION_JSON_VALIDATION_AND_TRANSFORMS_OK (20 cases)');
