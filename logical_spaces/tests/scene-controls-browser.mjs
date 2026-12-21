// Self-contained browser acceptance; no model calls or existing service mutations.
import assert from 'node:assert/strict';
import {cp,mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
const root=fileURLToPath(new URL('../',import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ||=join(root,'.local/browsers');
const {chromium}=await import(process.env.DELM_PLAYWRIGHT_MODULE||new URL('../.local/browser-tools/node_modules/playwright/index.mjs',import.meta.url).href);
const folder=await mkdtemp(join(tmpdir(),'ls-scene-controls-'));
const fixture=`export const contract={id:'controls',summary:'Browser control fixture',owns:['controls.value'],provides:{value:'json'}};
export function create(api){
 api.defineState('controls.value',{distance:0,taps:0,interactions:0,dt:0});api.provide('value',()=>api.getState('controls.value'));
 api.setMetadata('scene',{title:'Scene Controls Test',description:'Hold to move forward, toggle action'});
 api.setMetadata('view',{position:[20,12,25],target:[0,1,0]});
 api.setMetadata('controls',[
  {id:'move',label:'Forward',command:'move',args:{gain:2,dt:99},key:'KeyW',hold:true},
  {id:'fire',label:'Toggle',command:'fire',key:'KeyF'},
  {id:'interact',label:'Scene Interact',command:'fire',key:'KeyE'},
  {id:'back',label:'Backward',command:'move',args:{gain:-2},hold:true}]);
 api.entity({id:'controls/body',position:[0,2,0],size:[2,1,4],yaw:.2,pitch:.3,roll:.4,color:'#69a7c6'});
 api.entity({id:'controls/door',position:[0,1,7],size:[1,2,.2],interaction:{command:'interact'}});
 return {commands:{move({gain,dt}){const s=api.getState('controls.value');s.distance+=gain*dt;s.dt=dt;api.setState('controls.value',s);},
  fire(){const s=api.getState('controls.value');s.taps++;api.setState('controls.value',s);},
  interact(){const s=api.getState('controls.value');s.interactions++;api.setState('controls.value',s);}}};}
`;
let browser,server;
const checks=[],errors=[];
try{
 await cp(join(root,'world'),folder,{recursive:true});await mkdir(join(folder,'spaces'));
 await writeFile(join(folder,'spaces/controls.mjs'),fixture);
 await writeFile(join(folder,'manifest.json'),JSON.stringify({run_id:'scene-controls-browser',modules:['spaces/controls.mjs']}));
 server=createServer(async(req,res)=>{try{const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(pathname.includes('..')){res.writeHead(403);res.end();return;}
  const file=join(folder,pathname==='/'?'index.html':pathname),content=await readFile(file);
  res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json'})[extname(file)]||'text/plain');res.end(content);
 }catch{res.writeHead(404);res.end();}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const libs=process.env.DELM_BROWSER_LIBS||join(root,'.local/browser-libs/root/usr/lib/x86_64-linux-gnu');
 browser=await chromium.launch({headless:true,env:{...process.env,LD_LIBRARY_PATH:libs+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')},args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1400,height:900}});page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'networkidle'});await page.waitForFunction(()=>window.__WORLD_READY__);
 const state=()=>page.evaluate(()=>window.world.readState('controls.value'));
 const hold=async(key,ms=250)=>{await page.keyboard.down(key);await page.waitForTimeout(ms);await page.keyboard.up(key);await page.waitForTimeout(70);};
 assert.equal(await page.title(),'Scene Controls Test · Logical Spaces');assert.deepEqual(await page.evaluate(()=>window.viewer.pose.position),[20,12,25]);
 assert.equal(await page.locator('[data-control]').count(),4);checks.push('Scene metadata sets title, overview and controls');
 await page.click('#scene-control-mode');assert.equal(await page.evaluate(()=>window.viewer.sceneControlsEnabled),true);
 await page.keyboard.down('f');await page.keyboard.down('f');await page.keyboard.up('f');
 assert.equal((await state()).taps,1);assert.equal(await page.evaluate(()=>window.viewer.mode),'overview');
 await page.keyboard.press('e');assert.equal((await state()).taps,2);assert.equal((await state()).interactions,0);
 checks.push('F/E bindings override flight and interaction; repeated keydown stays one-shot');
 const traveler=await page.evaluate(()=>structuredClone(window.world.travelers));await hold('w');
 let value=await state();assert.ok(value.distance>.05);assert.ok(value.dt>0&&value.dt<=.05);
 assert.deepEqual(await page.evaluate(()=>window.world.travelers),traveler);
 await page.waitForTimeout(200);assert.equal((await state()).distance,value.distance);
 checks.push('Held W gets frame dt, preserves Travelers and stops on release');
 await page.click('#scene-control-mode');await page.keyboard.press('e');assert.equal((await state()).interactions,1);
 await page.keyboard.press('f');assert.equal(await page.evaluate(()=>window.viewer.mode),'fly');
 const eye=await page.evaluate(()=>window.viewer.pose.position);await hold('w');
 assert.notDeepEqual(await page.evaluate(()=>window.viewer.pose.position),eye);assert.equal((await state()).distance,value.distance);
 checks.push('Disabling scene keys restores E, F and WASD defaults');
 const back=page.locator('[data-control="controls/back"]'),bounds=await back.boundingBox();
 await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.down();await page.waitForTimeout(250);
 await page.mouse.move(1000,700);await page.mouse.up();await page.waitForTimeout(70);
 const reversed=await state();assert.ok(reversed.distance<value.distance);await page.waitForTimeout(180);assert.equal((await state()).distance,reversed.distance);
 checks.push('Hold button works with keyboard mode off and releases outside the button');
 await page.click('#play');value=await state();
 const moved=await page.locator('[data-control="controls/move"]').boundingBox();
 await page.mouse.move(moved.x+moved.width/2,moved.y+moved.height/2);await page.mouse.down();await page.waitForTimeout(200);await page.mouse.up();
 assert.equal((await state()).distance,value.distance);await page.click('[data-control="controls/fire"]');assert.equal((await state()).taps,value.taps+1);
 checks.push('Pause prevents continuous actions while one-shot buttons remain usable');
 await page.click('#play');await page.click('#scene-control-mode');await page.keyboard.down('w');await page.waitForTimeout(120);
 await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.waitForTimeout(70);value=await state();
 await page.waitForTimeout(150);assert.equal((await state()).distance,value.distance);await page.keyboard.up('w');
 checks.push('Window blur releases held scene keys');
 await page.mouse.click(1050,600);await page.waitForFunction(()=>document.pointerLockElement===document.querySelector('canvas'));
 await page.keyboard.down('w');await page.waitForTimeout(120);await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.pointerLockElement);
 await page.waitForTimeout(70);value=await state();await page.waitForTimeout(150);assert.equal((await state()).distance,value.distance);await page.keyboard.up('w');
 checks.push('Escape releases pointer lock and held scene actions');
 assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>window.__WORLD_ERROR__||null),null);
 const out=join(root,'.local/browser-evidence');await mkdir(out,{recursive:true});
 const report={passed:true,checks,page_errors:errors};await writeFile(join(out,'scene-controls-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(folder,{recursive:true,force:true});}
