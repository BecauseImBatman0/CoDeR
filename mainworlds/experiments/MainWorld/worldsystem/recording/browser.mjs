// MainWorld-owned launcher. The donor experiment's browser stays unchanged.
import {access,mkdir,stat,writeFile,rename} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {availableParallelism} from 'node:os';
const exec=promisify(execFile);
async function devices(){const {stdout}=await exec('nvidia-smi',['--query-gpu=index,pci.bus_id,uuid','--format=csv,noheader']);return stdout.trim().split('\n').filter(Boolean).map(line=>{const [index,pci,uuid]=line.split(',').map(s=>s.trim());return {index:Number(index),pci,uuid};});}
export async function exportGpuPlan(frames){
 const requested=Number(process.env.MAINWORLD_EXPORT_WORKERS??(frames>=240?4:1));if(!Number.isInteger(requested)||requested<1||requested>4)throw Error('MAINWORLD_EXPORT_WORKERS must be 1..4');
 if(requested===1)return [null];
 try{await access('/usr/lib/x86_64-linux-gnu/libVkLayer_MESA_device_select.so');let rows=await devices();const selected=process.env.MAINWORLD_EXPORT_GPU_IDS??process.env.CUDA_VISIBLE_DEVICES;if(selected){const ids=selected.split(',').map(s=>s.trim());rows=rows.filter(d=>ids.includes(String(d.index))||ids.includes(d.uuid));}const plan=rows.slice(0,Math.max(1,Math.min(requested,Math.floor(availableParallelism()/4)))).map(d=>d.index);return plan.length?plan:[null];}catch{return [null];}
}
// At most two in-flight results per worker; consumption and encoding stay ordered.
export async function* orderedWork(count,workers,work){
 const tails=workers.map(()=>Promise.resolve()),pending=[];let next=0;
 const add=()=>{const index=next++,slot=index%workers.length,result=tails[slot].then(()=>work(index,workers[slot]));tails[slot]=result.then(()=>{},()=>{});result.catch(()=>{});pending.push(result);};
 try{while(next<count&&pending.length<workers.length*2)add();while(pending.length){const result=await pending.shift();yield result;if(next<count)add();}}finally{await Promise.allSettled(tails);}
}
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
async function loadPlaywright(project){
  const candidates=[
    ...(process.env.PLAYWRIGHT_PATH?[process.env.PLAYWRIGHT_PATH,path.join(process.env.PLAYWRIGHT_PATH,'index.mjs')]:[]),
    path.join(project,'node_modules/playwright/index.mjs'),
    path.join(project,'experiments/creator-world/node_modules/playwright/index.mjs'),
  ];
  for(const candidate of candidates){
    try{if((await stat(candidate)).isFile())return await import(pathToFileURL(candidate));}catch{}
  }
  return await import('playwright');
}
export async function launchBrowser(project,backend='auto',{gpuIndex=null}={}){
  if(backend==='auto'){try{return await launchBrowser(project,'gpu',{gpuIndex});}catch(error){const browser=await launchBrowser(project,'software');browser.mainworldRenderBackend.fallback=String(error.message);return browser;}}
  const {chromium}=await loadPlaywright(project);
  let executablePath;
  for(const p of [process.env.CHROMIUM_EXECUTABLE,chromium.executablePath()].filter(Boolean)){try{await access(p);executablePath=p;break;}catch{}}
  if(!executablePath)throw Error('No Chromium executable');
  let selectedDevice;const env={...process.env};
  const args=['--js-flags=--expose-gc','--enable-webgl','--ignore-gpu-blocklist','--disable-dev-shm-usage'];
  if(backend==='gpu'){
    if(gpuIndex!==null){
      selectedDevice=(await devices()).find(d=>d.index===gpuIndex);if(!selectedDevice)throw Error('GPU unavailable: '+gpuIndex);
      const library='/usr/lib/x86_64-linux-gnu/libVkLayer_MESA_device_select.so';await access(library);
      const layers=path.join(project,'tmp/mainworld-vulkan-device-select');await mkdir(layers,{recursive:true});const manifest=path.join(layers,`select-${process.pid}-${gpuIndex}.pending`);await writeFile(manifest,JSON.stringify({file_format_version:'1.0.0',layer:{name:'VK_LAYER_MESA_device_select',type:'GLOBAL',library_path:library,api_version:'1.3.211',implementation_version:1,description:'MainWorld explicit GPU selection',functions:{vkNegotiateLoaderLayerInterfaceVersion:'vkNegotiateLoaderLayerInterfaceVersion'}}}));await rename(manifest,path.join(layers,'select.json'));
      env.VK_LAYER_PATH=layers;env.VK_INSTANCE_LAYERS='VK_LAYER_MESA_device_select';env.MESA_VK_DEVICE_SELECT_FORCE_DEFAULT_DEVICE='1';env.DRI_PRIME='pci-'+selectedDevice.pci.replace(/^00000000:/,'0000:').replace(/[:.]/g,'_').toLowerCase();
    }

    const icd=fileURLToPath(new URL('./nvidia-vulkan.json',import.meta.url));
    env.VK_DRIVER_FILES=icd;env.VK_ICD_FILENAMES=icd;env.__EGL_VENDOR_LIBRARY_FILENAMES=fileURLToPath(new URL('./nvidia-egl.json',import.meta.url));
    args.push('--use-gl=angle','--use-angle=vulkan','--enable-features=Vulkan','--disable-vulkan-surface','--disable-software-rasterizer');
  }else args.push('--enable-unsafe-swiftshader','--use-angle=swiftshader');
  const browser=await chromium.launch({headless:true,executablePath,env,args});
  try{
    const p=await browser.newPage();let timer;
    const renderer=await Promise.race([p.evaluate(()=>{const gl=document.createElement('canvas').getContext('webgl2');if(!gl)throw Error('No WebGL2');const ext=gl.getExtension('WEBGL_debug_renderer_info');return gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('GPU initialization timed out')),30000);})]).finally(()=>clearTimeout(timer));
    if(backend==='gpu'&&!renderer.includes('NVIDIA'))throw Error('Hardware NVIDIA renderer unavailable: '+renderer);
    browser.mainworldRenderBackend={kind:backend,renderer,chromium:browser.version(),...(selectedDevice?{deviceIndex:selectedDevice.index,devicePci:selectedDevice.pci,deviceUuid:selectedDevice.uuid,selection:'explicit Vulkan PCI device layer'}:{})};await p.close();return browser;
  }catch(e){await browser.close();throw e;}
}
