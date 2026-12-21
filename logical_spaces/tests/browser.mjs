// Optional browser acceptance. Normal generation needs no Playwright dependency.
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
process.env.PLAYWRIGHT_BROWSERS_PATH ||=fileURLToPath(new URL('../.local/browsers',import.meta.url));
const {chromium}=await import('../.local/browser-tools/node_modules/playwright/index.mjs');
const target=process.argv[2]||'http://127.0.0.1:8043/world/';
const output=new URL('../.local/browser-evidence/',import.meta.url);await mkdir(output,{recursive:true});
const localLibs=fileURLToPath(new URL('../.local/browser-libs/root/usr/lib/x86_64-linux-gnu',import.meta.url));
const browser=await chromium.launch({headless:true,env:{...process.env,LD_LIBRARY_PATH:localLibs+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')},args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[],checks=[];
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(target,{waitUntil:'networkidle',timeout:30000});
 await page.waitForFunction(()=>window.__WORLD_READY__===true,{timeout:30000});
 await page.click('#play');
 const description=await page.evaluate(()=>{
  const w=window.world;return {...w.describe(),tagCounts:Object.fromEntries(['block','building','vehicle','door','water','construction'].map(tag=>[tag,[...w.entities.values()].filter(e=>e.tags?.includes(tag)).length])),collidingSpawns:w.travelers.filter(t=>w.collides(t.position)).map(t=>t.id)};
 });
 assert.equal(description.modules.length>=2,true);assert.equal(description.bindings.length>=1,true);
 assert.deepEqual(description.collidingSpawns,[]);checks.push('WebGL scene and unblocked Traveler spawn');
 await page.screenshot({path:fileURLToPath(new URL('overview.png',output)),fullPage:true});
 const mobility=await page.evaluate(()=>{
  const w=window.world,saved=w.snapshot(),id=[...w.seats.keys()][0];if(!id)return {skipped:true};
  w.enterSeat('traveler-1',id);const exclusive=!w.enterSeat('traveler-2',id),before=w.camera('traveler-1'),seat=w.seats.get(id);
  if(seat.controlTarget){const [module,command]=seat.controlTarget.split('.');for(let i=0;i<20;i++)w.command(module,command,{throttle:1,steer:0,dt:.05});}
  const after=w.camera('traveler-1'),distance=Math.hypot(after.position[0]-before.position[0],after.position[2]-before.position[2]);
  const response={exclusive,distance,camera:after};w.restore(saved);return response;
 });
 if(!mobility.skipped){assert.equal(mobility.exclusive,true);assert.ok(mobility.distance>.1,'Driving command did not move the camera');checks.push('Shared exclusive seat and driver camera follows actual motion');}
 await page.click('#save');const saved=await page.evaluate(()=>JSON.stringify(window.world.snapshot()));
 await page.evaluate(()=>{const w=window.world;w.paused=false;w.tick(25);w.paused=true;});
 await page.click('#load');assert.equal(await page.evaluate(()=>JSON.stringify(window.world.snapshot())),saved);checks.push('Browser save/load restores complete JSON world state');
 const door=await page.evaluate(()=>{
  const w=window.world;const e=[...w.entities.values()].find(e=>e.tags?.includes('door')&&e.interaction);if(!e)return null;
  const t=w.travelers[0];t.position=[e.position[0],0,e.position[2]-1.5];t.yaw=Math.PI;
  return {id:e.id,before:JSON.stringify(e)};
 });
 if(door){await page.mouse.click(900,550);await page.keyboard.press('KeyE');await page.waitForTimeout(80);
  const after=await page.evaluate(id=>JSON.stringify(window.world.entities.get(id)),door.id);assert.notEqual(after,door.before);checks.push('E-key interaction changes the real door in the viewer');}
 assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>window.__WORLD_ERROR__||null),null);
 const report={passed:true,target,checks,description,mobility,page_errors:errors,screenshot:'overview.png'};
 await writeFile(new URL('browser-report.json',output),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
