// Exercise the real viewer with deterministic RAF timestamps, including the first frame.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
process.env.PLAYWRIGHT_BROWSERS_PATH ||=fileURLToPath(new URL('../.local/browsers',import.meta.url));
const {chromium}=await import('../.local/browser-tools/node_modules/playwright/index.mjs');
const target=process.argv[2]||'http://127.0.0.1:8043/world/';
const expectError=process.argv.includes('--expect-error');
const localLibs=fileURLToPath(new URL('../.local/browser-libs/root/usr/lib/x86_64-linux-gnu',import.meta.url));
const browser=await chromium.launch({headless:true,env:{...process.env,LD_LIBRARY_PATH:localLibs+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')},args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const cases=expectError?[{name:'first-RAF-before-performance-now',timestamps:[0]}]:[
 {name:'first-RAF-before-performance-now',timestamps:[0]},
 {name:'rollback-repeat-and-invalid-timestamps',timestamps:[0,20,10,10,'nan','infinity',40]},
 {name:'suspension-and-clock-rebase',timestamps:[0,16,120000,50,66]},
];
const reports=[];
try{
 for(const scenario of cases){
  const page=await browser.newPage({viewport:{width:900,height:600}});
  await page.addInitScript(({timestamps})=>{
   window.__frameTicks=[];let world;
   Object.defineProperty(window,'world',{configurable:true,get:()=>world,set(value){world=value;const tick=value.tick.bind(value);value.tick=dt=>{window.__frameTicks.push(dt);return tick(dt);};}});
   const original=window.requestAnimationFrame.bind(window);let index=0;
   window.requestAnimationFrame=callback=>original(timestamp=>{
    const injected=timestamps[index++];
    callback(injected==='nan'?NaN:injected==='infinity'?Infinity:injected===undefined?timestamp:injected);
   });
  },scenario);
  await page.goto(target,{waitUntil:'networkidle',timeout:30000});
  await page.waitForFunction(()=>window.__WORLD_ERROR__||window.__frameTicks.length>=10,{timeout:30000});
  const result=await page.evaluate(()=>({ready:window.__WORLD_READY__,error:window.__WORLD_ERROR__||null,
   ticks:window.__frameTicks.map(value=>Number.isFinite(value)?value:String(value)),time:window.world?.time,status:document.getElementById('status').textContent}));
  if(expectError){assert.match(result.error,/tick accepts 0\.\.3600 finite seconds/);assert.ok(result.ticks[0]<0);}
  else{
   assert.equal(result.error,null,JSON.stringify(result));assert.equal(result.ready,true);assert.equal(result.ticks[0],0);
   assert.ok(result.ticks.every(value=>typeof value==='number'&&value>=0&&value<=.05));
   assert.ok(result.time>0,'Clock did not recover after the injected timestamps');assert.match(result.status,/modules/);
  }
  reports.push({name:scenario.name,...result});await page.close();
 }
 const output=new URL('../.local/browser-evidence/',import.meta.url);await mkdir(output,{recursive:true});
 const report={target,expected_failure:expectError,passed:true,cases:reports};
 await writeFile(new URL(expectError?'frame-timing-before.json':'frame-timing-after.json',output),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
