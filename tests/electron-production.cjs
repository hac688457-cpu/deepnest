// Real packaged renderer/parser/native solver and export menu on a private X server.
const {_electron}=require('playwright');
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
assert(process.env.DISPLAY && process.env.DISPLAY!==':0','Select an isolated X server');
const build=process.env.DEEPNEST_APP;
assert(build && path.isAbsolute(build),'DEEPNEST_APP must select the isolated test package');
const scenario=process.env.CASE || 'default';
const inch=process.env.UNITS==='inch';
const displayed=x=>String(inch?x/25.4:x);
const testRoot=process.env.PRODUCTION_TEST_ROOT || '/tmp/deepnest-multi-tool';
fs.mkdirSync(testRoot,{recursive:true});
const root=fs.mkdtempSync(path.join(testRoot,'electron-'+scenario+'-'));
const out=path.join(root,'output');fs.mkdirSync(out);
for(const d of ['home','config','cache','run']) fs.mkdirSync(path.join(root,d));
const fixture=path.join(__dirname,'fixtures/honeycomb',scenario+'.json');
const files=[fixture];
if(scenario==='mixed') {
  const data=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/honeycomb/default.json')));
  const reference=data.parts[0];
  data.parts=[[],['start'],['end'],['start','end']].map((ends,i)=>{
    const p=structuredClone(reference);p.part_id='identical_'+i;
    p.operations=p.operations.map(op=>ends.includes(op.end)?op:{...op,kind:'straight',bevel_angle_from_vertical_deg:0,tool_included_angle_deg:null,
      offset:0,tip_depth_from_top:null,axis_local:null,axis_flat:null,order:2,layer:'OUTER_CUT'});
    return p;
  });
  data.counts={...data.counts,total_parts:4,boards:4,panels:0,base:0};
  const variants=path.join(root,'identical.json');fs.writeFileSync(variants,JSON.stringify(data));files.push(variants);
  const ordinary=path.join(root,'ordinary.svg');fs.writeFileSync(ordinary,'<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><path d="M0 0 L100 0 L100 50 L0 50 Z"/></svg>');files.push(ordinary);
}
(async()=>{
 let app,page;
 try {
  app=await _electron.launch({executablePath:build,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'],timeout:30000,
    env:{...process.env,HOME:path.join(root,'home'),XDG_CONFIG_HOME:path.join(root,'config'),XDG_CACHE_HOME:path.join(root,'cache'),SAVE_PLACEMENTS_PATH:path.join(root,'run'),WAYLAND_DISPLAY:'',XDG_SESSION_TYPE:'x11'}});
  app.on('window',p=>{p.on('console',m=>fs.appendFileSync(path.join(out,'console.log'),m.type()+' '+m.text()+'\n'));p.on('pageerror',e=>fs.appendFileSync(path.join(out,'console.log'),'ERROR '+e.stack+'\n'));});
  page=await app.firstWindow();await page.waitForFunction(()=>window.DeepNest && window.config,null,{timeout:30000});
  await app.evaluate(({dialog},out)=>{dialog.showMessageBoxSync=o=>{require('fs').appendFileSync(out+'/dialogs.log',JSON.stringify(o)+'\n');return 0;};},out);
  await page.evaluate(out=>{require('@electron/remote').dialog.showMessageBoxSync=o=>{require('fs').appendFileSync(out+'/dialogs.log',JSON.stringify(o)+'\n');return 0;};},out);
  await page.click('#config_tab');
  await page.locator('#configform input[value='+ (inch?'inch':'mm') +']').check();
  for(const [selector,value] of [['[data-config=spacing]',displayed(8)],['[data-config=sheetEdgeMargin]',displayed(4)]]) {await page.locator(selector).fill(value);await page.locator(selector).blur();}
  await page.click('#home_tab');
  for(const [i,file] of files.entries()) {
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);
    await page.click('#import');await page.waitForFunction(n=>window.DeepNest.imports.length===n,i+1,{timeout:30000});
  }
  assert.equal(await page.evaluate(()=>window.DeepNest.parts.length),scenario==='default'?36:21);
  const state=await page.evaluate(()=>window.DeepNest.parts.filter(p=>p.machining).map(p=>({id:p.productionId,part:p.partId,lines:p.machining.lines.length,width:p.bounds.width,height:p.bounds.height})));
  assert.equal(new Set(state.map(p=>p.id)).size,state.length);
  assert(await page.evaluate(()=>window.DeepNest.parts.filter(p=>p.machining).every(p=>{
    const m=p.machining;
    return Object.isFrozen(m) && Object.isFrozen(m.cutOutline) && m.cutOutline.every(Object.isFrozen) &&
      Object.isFrozen(m.lines) && m.lines.every(l=>Object.isFrozen(l) && ['start','end'].includes(l.replacesEdge) &&
        Object.isFrozen(l.points) && l.points.every(Object.isFrozen));
  })),'Adapter replacement metadata must be deeply immutable');
  if(scenario==='mixed') {
    assert.deepEqual(state.slice(-4).map(p=>p.lines),[0,1,1,2]);
    // Real table sorting before nesting preserves source-object operation associations.
    await page.locator('#parts thead [data-sort-field=area]').click();
    const values=await page.evaluate(()=>window.DeepNest.parts.filter(p=>p.partId?.startsWith('identical')).map(p=>({id:p.partId,lines:p.machining.lines.length})));
    assert.deepEqual(values.map(p=>[p.id,p.lines]).sort(),[['identical_0',0],['identical_1',1],['identical_2',1],['identical_3',2]]);
    // Repeated file IDs acquire distinct import identities; no merge of coincident rectangles.
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},files[1]);
    await page.click('#import');await page.waitForFunction(()=>window.DeepNest.imports.length===4);
    assert.equal(await page.evaluate(()=>new Set(window.DeepNest.parts.filter(p=>p.machining).map(p=>p.productionId)).size),24);
    // Quantity through the UI, including otherwise identical parts with different operations.
    for(const input of await page.locator('#parts tbody input[type=number]').all()) {await input.fill('2');await input.blur();}
  }
  // A later parser failure must roll back all parts from that file.
  const rollback=await page.evaluate(file=>{
    const production=require('./production-json.js'),n=window.DeepNest;
    const data=JSON.parse(require('fs').readFileSync(file,'utf8'));
    data.parts=data.parts.slice(0,2);data.counts={...data.counts,total_parts:2,boards:2,panels:0,base:0};
    const p=data.parts[1],h=0.001,dy=p.local_to_flat[1][3];
    p.stock_size[1]=h;p.outline_local[2][1]=h;p.outline_local[3][1]=h;
    p.outline_flat[2][1]=dy+h;p.outline_flat[3][1]=dy+h;
    for(const op of p.operations) if(op.kind==='miter') {op.axis_local[1][1]=h;op.axis_flat[1][1]=dy+h;}
    production.parse(JSON.stringify(data));
    const beforeParts=n.parts.slice(),beforeImports=n.imports.slice();let error;
    try {production.importProduction(n,JSON.stringify(data),'tiny.json',window.config.getSync('scale'));}catch(e){error=e.message;}
    return {error,unchanged:n.parts.length===beforeParts.length && n.parts.every((p,i)=>p===beforeParts[i]) && n.imports.length===beforeImports.length};
  },fixture);
  assert(rollback.error && rollback.unchanged,'Import must be atomic after a parser failure');
  await page.click('#addsheet');await page.fill('#sheetwidth',displayed(1000));await page.fill('#sheetheight',displayed(700));await page.click('#confirmsheet');
  const sheets=page.locator('#parts tbody input[type=number]').last();await sheets.fill('12');await sheets.blur();
  await page.screenshot({path:path.join(out,'import.png')});
  await page.click('#startnest');
  await page.waitForFunction(()=>window.DeepNest.nests.some(n=>n.selected),null,{timeout:180000});
  const complete=await page.evaluate(()=>{
    const n=window.DeepNest.nests.find(n=>n.selected);
    return n.placements.reduce((n,s)=>n+s.sheetplacements.length,0)===window.DeepNest.parts.filter(p=>!p.sheet).reduce((n,p)=>n+p.quantity,0);
  });assert(complete,'Native solver returned incomplete nesting');
  await page.click('#stopnest');
  const data=await page.evaluate(()=>({nest:window.DeepNest.nests.find(n=>n.selected),scale:window.config.getSync('scale'),gap:window.config.getSync('exportWithSheetsSpace') ? Number(window.config.getSync('exportWithSheetsSpaceValue')) : 0,parts:window.DeepNest.parts.map(p=>({partId:p.partId,productionId:p.productionId,filename:p.filename,sheet:p.sheet,quantity:p.quantity,bounds:p.bounds,machining:p.machining}))}));
  fs.writeFileSync(path.join(out,'nest.json'),JSON.stringify({...data,files},null,2));
  await page.screenshot({path:path.join(out,'nest.png')});
  await app.evaluate(({dialog},out)=>{dialog.showSaveDialogSync=()=>out+'/combined.dxf';dialog.showOpenDialogSync=()=>[out];},out);
  await page.click('#export');await page.locator('#exportcncdxf').click();
  await page.click('#export');await page.locator('#exportcncdxfsheets').click();
  assert(fs.existsSync(path.join(out,'combined.dxf')));assert(fs.existsSync(path.join(out,'sheet_01.dxf')));
  // Invalid cut metadata must refuse both real menu exports before any file is written.
  const refused=path.join(root,'refused');fs.mkdirSync(refused);
  await app.evaluate(({dialog},out)=>{dialog.showSaveDialogSync=()=>out+'/refused.dxf';dialog.showOpenDialogSync=()=>[out];},refused);
  await page.evaluate(()=>{
    const p=window.DeepNest.parts.find(p=>p.machining?.lines.length);
    window.testMachining=p.machining;
    p.machining=JSON.parse(JSON.stringify(p.machining));p.machining.lines[0].replacesEdge='unknown';
  });
  await page.click('#export');await page.locator('#exportcncdxf').click();
  await page.click('#export');await page.locator('#exportcncdxfsheets').click();
  assert.deepEqual(fs.readdirSync(refused),[],'Invalid replacement metadata wrote partial files');
  await page.evaluate(()=>{
    const p=window.DeepNest.parts.find(p=>p.machining?.lines.length);p.machining=window.testMachining;delete window.testMachining;
  });
  // Legacy menu actions must refuse before invoking a conversion server or writing outlines.
  for(const selector of ['#exportsvg','#exportdxf','#exportjson']) {await page.click('#export');await page.locator(selector).click();}
  assert(!fs.existsSync(path.join(out,'combined.dxf.svg')));
  await page.waitForFunction(out=>require('fs').existsSync(out+'/dialogs.log') && (require('fs').readFileSync(out+'/dialogs.log','utf8').match(/Use CNC DXF R12/g)||[]).length===3,out);
  const dialogs=fs.readFileSync(path.join(out,'dialogs.log'),'utf8');assert.equal((dialogs.match(/Use CNC DXF R12/g)||[]).length,3);
  // Post-nest sorting and partial placements are rejected by the real exporter.
  const rejects=await page.evaluate(()=>{
    const p=require('./production-json.js'),d=require('./cnc-dxf.js'),parts=window.DeepNest.parts,n=window.DeepNest.nests.find(n=>n.selected),scale=window.config.getSync('scale');
    const errors=[];
    const missing=JSON.parse(JSON.stringify(n));missing.placements[0].sheetplacements.pop();
    try {d.sheets(missing,parts,scale,false,window.SvgParser,GeometryUtil);} catch(e) {errors.push(e.message);}
    parts.reverse();try {d(n,parts,scale,false,0,window.SvgParser,GeometryUtil);} catch(e) {errors.push(e.message);}parts.reverse();
    return errors;
  });assert.match(rejects[0],/Incomplete/);assert.match(rejects[1],/changed/);
  console.log('ELECTRON_PRODUCTION_OK',JSON.stringify({scenario,units:inch?'inch':'mm',root,parts:data.parts.length-1,placed:data.nest.placements.map(s=>s.sheetplacements.length),scale:data.scale}));
 } catch(e) {if(page) await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});console.error('Artifacts:',root);throw e;}finally{if(app) await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
