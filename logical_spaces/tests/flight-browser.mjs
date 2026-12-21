// Browser acceptance against --grow --demo with the bundled initial town.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
process.env.PLAYWRIGHT_BROWSERS_PATH ||=fileURLToPath(new URL('../.local/browsers',import.meta.url));
const {chromium}=await import(process.env.DELM_PLAYWRIGHT_MODULE||new URL('../.local/browser-tools/node_modules/playwright/index.mjs',import.meta.url).href);
const target=process.argv[2],base=new URL('../',target),out=new URL('../.local/browser-evidence/',import.meta.url);await mkdir(out,{recursive:true});
const visit=async payload=>{const r=await fetch(new URL('api/growth/visit',base),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});assert.equal(r.status,200);return r.json();};
await visit({enabled:false,travelers:[]});
const libs=process.env.DELM_BROWSER_LIBS||fileURLToPath(new URL('../.local/browser-libs/root/usr/lib/x86_64-linux-gnu',import.meta.url));
const browser=await chromium.launch({headless:true,env:{...process.env,LD_LIBRARY_PATH:libs+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')},args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[],checks=[];let context;
const nextFrame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const unlock=async page=>{await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.pointerLockElement);};
const hold=async(page,key,ms)=>{await page.keyboard.down(key);await page.waitForTimeout(ms);await page.keyboard.up(key);await nextFrame(page);};
try{
 context=await browser.newContext({viewport:{width:1440,height:900}});let page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(target,{waitUntil:'networkidle'});await page.waitForFunction(()=>window.__WORLD_READY__);
 const initial=await page.evaluate(()=>{const w=window.world;w.paused=true;w.enterSeat('traveler-1',w.seats.keys().next().value);return w.snapshot();});
 await page.keyboard.press('KeyF');await page.waitForFunction(()=>window.viewer.mode==='fly');await page.mouse.click(1000,500);
 await page.waitForFunction(()=>document.pointerLockElement===document.querySelector('canvas'));await nextFrame(page);
 const eye=await page.evaluate(()=>window.viewer.pose);
 assert.deepEqual(eye,await page.evaluate(()=>window.world.camera('traveler-1')));checks.push('Entering pointer lock keeps the original view direction');
 await hold(page,'Space',500);const raised=await page.evaluate(()=>window.viewer.pose);
 assert.ok(raised.position[1]>eye.position[1]+1);checks.push('Space raises the observer while simulation is paused');
 await hold(page,'KeyE',250);const aliasUp=await page.evaluate(()=>window.viewer.pose);
 assert.ok(aliasUp.position[1]>raised.position[1]);checks.push('E raises the observer without exiting the occupied driver seat');
 await hold(page,'KeyQ',400);const lowered=await page.evaluate(()=>window.viewer.pose);assert.ok(lowered.position[1]<aliasUp.position[1]-1);
 await hold(page,'KeyC',200);const aliasDown=await page.evaluate(()=>window.viewer.pose);assert.ok(aliasDown.position[1]<lowered.position[1]);checks.push('Q and C lower the observer');
 await page.keyboard.down('ShiftLeft');await hold(page,'Space',500);await page.keyboard.up('ShiftLeft');
 const boosted=await page.evaluate(()=>window.viewer.pose);assert.ok(boosted.position[1]-aliasDown.position[1]>(raised.position[1]-eye.position[1])*1.5);checks.push('Shift increases flight speed');
 // CDP absolute mouse moves can report zero movement under pointer lock in headless Chromium.
 await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{movementX:120,movementY:-150,bubbles:true})));
 await nextFrame(page);const turned=await page.evaluate(()=>window.viewer.pose);
 assert.ok(Math.abs(turned.yaw-boosted.yaw)>.01);assert.ok(Math.abs(turned.pitch-boosted.pitch)>.01);
 await hold(page,'KeyW',300);const moved=await page.evaluate(()=>window.viewer.pose);
 assert.ok(Math.hypot(moved.position[0]-turned.position[0],moved.position[2]-turned.position[2])>.5,JSON.stringify({eye,boosted,turned,moved}));
 assert.ok(moved.position[1]>turned.position[1]);checks.push('Mouse look changes the flight direction including vertical movement');
 assert.deepEqual(await page.evaluate(()=>window.world.snapshot()),initial);checks.push('Flight preserves Travelers, vehicle poses, occupied seats and world state');
 await unlock(page);await page.click('#save');const savedView=await page.evaluate(()=>window.viewer.pose);
 await hold(page,'KeyD',250);await page.click('#load');await nextFrame(page);assert.deepEqual(await page.evaluate(()=>window.viewer.pose),savedView);checks.push('Manual save/load restores the flight viewpoint');
 await page.keyboard.press('KeyF');await nextFrame(page);assert.equal(await page.evaluate(()=>window.viewer.mode),'traveler');
 assert.deepEqual(await page.evaluate(()=>window.viewer.pose.position),await page.evaluate(()=>window.world.camera('traveler-1').position));checks.push('F returns to the original Traveler camera');
 await context.close();

 context=await browser.newContext({viewport:{width:1440,height:900}});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const reports=[];
 page.on('request',r=>{if(r.url().endsWith('/api/growth/visit')&&r.method()==='POST')reports.push(r.postDataJSON());});
 await page.goto(target,{waitUntil:'networkidle'});await page.waitForFunction(()=>window.__WORLD_READY__);
 const setup=await page.evaluate(async()=>{
  const status=await(await fetch('../api/growth')).json(),g=status.manifest.growth,w=window.world;
  w.paused=true;w.travelers.forEach((t,i)=>{t.position=[g.origin[0]+i,0,g.origin[1]];t.yaw=Math.PI/2;t.pitch=0;});
  window.__flightWorldBefore=w.snapshot();return {modules:w.modules.size,boundary:g.origin[0]-g.regionSize/2,origin:g.origin};
 });
 await page.keyboard.press('KeyF');await page.mouse.click(1000,500);await page.keyboard.down('ShiftLeft');await hold(page,'Space',500);await page.keyboard.up('ShiftLeft');
 const height=await page.evaluate(()=>window.viewer.pose.position[1]);assert.ok(height>5);
 await visit({enabled:true,travelers:[{id:'traveler-1',position:[setup.origin[0],0,setup.origin[1]]}]});
 await page.keyboard.down('ShiftLeft');await page.keyboard.down('KeyW');
 await page.waitForFunction(({modules,boundary})=>window.world.modules.size>modules&&window.viewer.pose.position[0]<boundary-1,setup,{timeout:30000});
 await page.keyboard.up('KeyW');await page.keyboard.up('ShiftLeft');await nextFrame(page);
 const expanded=await page.evaluate(()=>{
  const w=window.world,b=window.__flightWorldBefore,a=w.snapshot();return {mode:window.viewer.mode,pose:window.viewer.pose,modules:w.modules.size,
   statePreserved:Object.entries(b.states).every(([k,v])=>JSON.stringify(a.states[k])===JSON.stringify(v)),
   travelersPreserved:JSON.stringify(a.travelers)===JSON.stringify(b.travelers),timePreserved:a.time===b.time};
 });
 assert.equal(expanded.mode,'fly');assert.ok(Math.abs(expanded.pose.position[1]-height)<1e-8);
 assert.equal(expanded.statePreserved,true);assert.equal(expanded.travelersPreserved,true);assert.equal(expanded.timePreserved,true);
 assert.ok(reports.some(r=>r.travelers?.some(t=>t.position[1]>5&&Math.abs(t.position[0]-setup.origin[0])>20)));
 checks.push('The observer position triggers region generation and crosses the frontier without moving Travelers');
 checks.push('Hot attachment preserves flight mode, altitude and the existing world');
 await unlock(page);await page.click('#save');const checkpoint=await page.evaluate(()=>window.viewer.pose);
 await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>window.__WORLD_READY__);await nextFrame(page);
 assert.equal(await page.evaluate(()=>window.viewer.mode),'fly');assert.deepEqual(await page.evaluate(()=>window.viewer.pose),checkpoint);checks.push('Reload restores the flight viewpoint for the same world revision');
 await page.mouse.click(1000,500);await page.waitForFunction(()=>document.pointerLockElement===document.querySelector('canvas'));
 await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{movementX:0,movementY:200,bubbles:true})));await nextFrame(page);
 await page.screenshot({path:fileURLToPath(new URL('free-flight.png',out))});assert.deepEqual(errors,[]);
 const report={passed:true,target,checks,expanded,page_errors:errors,screenshot:'free-flight.png'};
 await writeFile(new URL('free-flight-report.json',out),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{await context?.close();await browser.close();}
