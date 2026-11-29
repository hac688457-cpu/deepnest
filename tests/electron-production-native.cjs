// Exercise real GTK dialogs on an isolated X server; run inside dbus-run-session.
const { _electron } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
fs.mkdirSync('/tmp/deepnest-multi-tool',{recursive:true});
const root = fs.mkdtempSync('/tmp/deepnest-multi-tool/native-');
const exe = process.env.DEEPNEST_APP;
const svg = path.join(__dirname, 'fixtures/honeycomb/default.json');
const xd = process.env.XDOTOOL || 'xdotool';
if (!exe || !process.env.DBUS_SESSION_BUS_ADDRESS || (!process.env.DISPLAY || process.env.DISPLAY === ':0')) throw Error('Set DEEPNEST_APP and run under dbus-run-session with an isolated DISPLAY');
for (const d of ['native-home', 'native-config', 'native-cache', 'native-run', 'native-runtime']) fs.mkdirSync(path.join(root, d), {recursive:true, mode:0o700});
const input = root + '/native-input.json', out = root + '/output', output = out + '/combined.dxf';
fs.mkdirSync(out);
fs.copyFileSync(svg, input);
fs.rmSync(output, {force:true});
const env = {...process.env, XDG_SESSION_TYPE:'x11', WAYLAND_DISPLAY:'', HOME:root+'/native-home', XDG_CONFIG_HOME:root+'/native-config', XDG_CACHE_HOME:root+'/native-cache', XDG_RUNTIME_DIR:root+'/native-runtime', SAVE_PLACEMENTS_PATH:root+'/native-run', GTK_USE_PORTAL:'0', GSETTINGS_BACKEND:'memory', LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH || ''};
const xdo = (...args) => execFileSync(xd, args, {env, encoding:'utf8'}).trim();
async function enterPath(title, file) {
 const pattern = '^' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
 let id;
 for (let i=0; i<200 && !id; i++) {
  try { id = xdo('search', '--onlyvisible', '--name', pattern).split('\n').pop(); } catch (_) {}
  if (!id) await new Promise(r=>setTimeout(r,100));
 }
 if (!id) throw Error('GTK dialog did not appear: ' + title);
 console.log('GTK_DIALOG', title, id);
 xdo('windowraise', id);
 xdo('windowfocus', '--sync', id);
 xdo('key', '--clearmodifiers', 'ctrl+l');
 xdo('type', '--clearmodifiers', '--delay', '5', file);
 xdo('key', 'Return');
 await new Promise(r=>setTimeout(r,1000));
 try { if (xdo('search', '--onlyvisible', '--name', pattern).split('\n').includes(id)) { xdo('windowraise', id); xdo('windowfocus', '--sync', id); xdo('key', 'Return'); } } catch (_) {}
}
async function confirmSheetExport(out) {
 for(let i=0;i<200;i++) {
  if(fs.existsSync(out+'/sheet_01.dxf')) {
   let ids=[];try {ids=xdo('search','--onlyvisible','--name','^$').split('\n');}catch(_) {}
   for(const id of ids) {
    const bounds=xdo('getwindowgeometry','--shell',id);
    const width=Number(bounds.match(/WIDTH=(\d+)/)?.[1]),height=Number(bounds.match(/HEIGHT=(\d+)/)?.[1]);
    if(width>100 && width<900 && height>50 && height<600) {
     xdo('windowraise',id);xdo('windowfocus','--sync',id);xdo('key','Return');return;
    }
   }
  }
  await new Promise(r=>setTimeout(r,100));
 }
 throw Error('Sheet export confirmation did not appear');
}
(async()=>{let app; try {
 app = await _electron.launch({executablePath:exe, args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'], env, timeout:30000});
 app.on('window', p => p.waitForURL('**/notification.html', {timeout:10000}).then(()=>p.close()).catch(()=>{}));
 const p = await app.firstWindow();
 await p.waitForSelector('#config_tab'); await p.waitForFunction(()=>window.DeepNest && window.config);
 await p.click('#config_tab'); await p.locator('#configform input[value=mm]').check();
 for (const [selector,value] of [['[data-config=spacing]','8'],['[data-config=sheetEdgeMargin]','4']]) { await p.locator(selector).fill(value); await p.locator(selector).blur(); }
 await p.click('#home_tab');
 await Promise.all([enterPath('Open Files', input), p.click('#import')]);
 await p.waitForFunction(()=>window.DeepNest.parts.length===36, null, {timeout:30000}); console.log('NATIVE_OPEN_OK');
 await p.click('#addsheet'); await p.fill('#sheetwidth','1000'); await p.fill('#sheetheight','700'); await p.click('#confirmsheet');
 const qty=p.locator('#parts tbody input[type=number]').last();await qty.fill('12');await qty.blur();
 await p.click('#startnest'); await p.waitForFunction(()=>window.DeepNest.nests.some(n=>n.selected), null, {timeout:180000}); await p.click('#stopnest');
 await p.click('#export');
 await Promise.all([enterPath('Export CNC DXF R12 (mm)', output), p.locator('#exportcncdxf').click()]);
 for (let i=0;i<100&&!fs.existsSync(output);i++) await new Promise(r=>setTimeout(r,100));
 if (!fs.existsSync(output)) throw Error('Native save did not create output');
 console.log('NATIVE_SAVE_OK', fs.statSync(output).size);
 const data=await p.evaluate(()=>({nest:window.DeepNest.nests.find(n=>n.selected),scale:window.config.getSync('scale'),gap:0,
   parts:window.DeepNest.parts.map(p=>({partId:p.partId,productionId:p.productionId,filename:p.filename,sheet:p.sheet,quantity:p.quantity,bounds:p.bounds}))}));
 fs.writeFileSync(out+'/nest.json',JSON.stringify({...data,files:[input]},null,2));
 const handle=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('index.html')).getNativeWindowHandle().readUInt32LE(0));
 xdo('windowraise',String(handle));xdo('windowfocus','--sync',String(handle));
 await p.waitForTimeout(500);
 await p.click('#export');
 await p.screenshot({path:root+'/before-folder.png'});
 await Promise.all([enterPath('Choose folder for CNC DXF sheets',out+'/'),p.locator('#exportcncdxfsheets').click(),confirmSheetExport(out)]);
 for(let i=0;i<100&&!fs.existsSync(out+'/sheet_01.dxf');i++)await new Promise(r=>setTimeout(r,100));
 if(!fs.existsSync(out+'/sheet_01.dxf'))throw Error('Native folder dialog did not produce sheets');
 await p.screenshot({path:root+'/native.png'});
 console.log('NATIVE_PRODUCTION_OK',out,fs.readdirSync(out).filter(p=>p.endsWith('.dxf')));
} finally { if (app) await app.close(); }})().catch(e=>{console.error(e); process.exitCode=1;});
