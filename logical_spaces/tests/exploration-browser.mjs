// Optional acceptance against --grow --demo and the bundled initial town.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
process.env.PLAYWRIGHT_BROWSERS_PATH ||=fileURLToPath(new URL('../.local/browsers',import.meta.url));
const {chromium}=await import(process.env.DELM_PLAYWRIGHT_MODULE||new URL('../.local/browser-tools/node_modules/playwright/index.mjs',import.meta.url).href);
const target=process.argv[2],out=new URL('../.local/browser-evidence/',import.meta.url);await mkdir(out,{recursive:true});
const libs=process.env.DELM_BROWSER_LIBS||fileURLToPath(new URL('../.local/browser-libs/root/usr/lib/x86_64-linux-gnu',import.meta.url));
const browser=await chromium.launch({headless:true,env:{...process.env,LD_LIBRARY_PATH:libs+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')},args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});page.on('pageerror',e=>errors.push(e.message));
 await page.goto(target,{waitUntil:'networkidle'});await page.waitForFunction(()=>window.__WORLD_READY__);
 const starting=await page.evaluate(async()=>{
  const status=await(await fetch('../api/growth')).json(),g=status.manifest.growth,w=window.world;
  w.tick(7);w.paused=true;w.command('town','toggleDoor',{index:0});
  const seat=w.seats.keys().next().value;w.enterSeat('traveler-1',seat);
  const [module,command]=w.seats.get(seat).controlTarget.split('.');w.command(module,command,{throttle:1,steer:0,dt:.1});
  const left=Math.min(...g.loadedCells.filter(c=>c[1]===0).map(c=>c[0]));
  w.travelers[1].position=[g.origin[0]+(left-.5)*g.regionSize+2,0,g.origin[1]];w.travelers[1].yaw=Math.PI/2;
  window.__beforeExpansion=w.snapshot();window.__sameWorld=w;
  return {revision:g.revision,boundary:g.origin[0]+(left-.5)*g.regionSize,modules:w.modules.size};
 });
 await page.waitForFunction(({modules})=>window.world.modules.size>modules,starting,{timeout:30000});
 const preserved=await page.evaluate(()=>{
  const before=window.__beforeExpansion,w=window.world,after=w.snapshot();
  return {sameWorld:w===window.__sameWorld,timeUnchanged:before.time===after.time,
   states:Object.entries(before.states).every(([k,v])=>JSON.stringify(v)===JSON.stringify(after.states[k])),
   entities:before.entities.every(e=>JSON.stringify(w.entities.get(e.id))===JSON.stringify(e)),
   travelers:JSON.stringify(before.travelers)===JSON.stringify(after.travelers),modules:w.modules.size};
 });
 for(const key of ['sameWorld','timeUnchanged','states','entities','travelers'])assert.equal(preserved[key],true,key);
 await page.click('#traveler');await page.evaluate(()=>window.world.paused=false);
 await page.keyboard.down('ShiftLeft');await page.keyboard.down('KeyW');
 await page.waitForFunction(boundary=>window.world.travelers[1].position[0]<boundary,starting.boundary,{timeout:10000});
 await page.keyboard.up('KeyW');await page.keyboard.up('ShiftLeft');
 const walked=await page.evaluate(()=>window.world.travelers[1].position[0]);assert.ok(walked<starting.boundary,'Traveler did not cross into the newly loaded district');
 await page.click('#save');const saved=await page.evaluate(()=>({time:window.world.time,position:window.world.travelers[1].position}));
 await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>window.__WORLD_READY__);
 const restored=await page.evaluate(()=>({time:window.world.time,position:window.world.travelers[1].position,error:window.__WORLD_ERROR__||null}));
 assert.deepEqual(restored.position,saved.position);assert.ok(restored.time>=saved.time);assert.equal(restored.error,null);
 const visibleColors=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>{
  const canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl2'),pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
  gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const colors=new Set();for(let i=0;i<pixels.length;i+=128)colors.add(pixels[i]+','+pixels[i+1]+','+pixels[i+2]);resolve(colors.size);
 })));
 assert.ok(visibleColors>20,'Overview is blank or entirely hidden by fog');
 await page.screenshot({path:fileURLToPath(new URL('exploration-hot-append.png',out))});assert.deepEqual(errors,[]);
 const report={passed:true,target,starting,preserved,walked,restored,visibleColors,page_errors:errors};
 await writeFile(new URL('exploration-report.json',out),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
