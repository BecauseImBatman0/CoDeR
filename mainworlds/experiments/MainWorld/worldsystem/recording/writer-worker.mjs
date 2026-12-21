// Compression, durable outbox, serialization and upload all live off the UI thread.
const API=new URL('../api/recordings/',import.meta.url);let conn,chain=Promise.resolve(),uploads=Promise.resolve(),pending=0,lastError=null;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function db(op,key,value){conn??=await new Promise((resolve,reject)=>{const r=indexedDB.open('mainworld-compact-outbox',1);r.onupgradeneeded=()=>r.result.createObjectStore('pending');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});return new Promise((resolve,reject)=>{const t=conn.transaction('pending',op==='all'?'readonly':'readwrite'),s=t.objectStore('pending'),r=op==='put'?s.put(value,key):op==='delete'?s.delete(key):s.getAll();t.oncomplete=()=>resolve(r.result);t.onerror=()=>reject(t.error);});}
async function zip(value){return new Uint8Array(await new Response(new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());}
async function request(path,value){const bytes=await zip(value);let error;for(let i=0;i<4;i++){try{const r=await fetch(new URL(path,API),{method:'POST',headers:{'Content-Type':'application/gzip'},body:bytes});const d=await r.json();if(!r.ok)throw Error(d.error??'Save failed');return d;}catch(e){error=e;if(i<3)await wait(250*2**i);}}throw error;}
const status=()=>postMessage({type:'status',pending,error:lastError});
async function saveChunk(item){
 await db('put',item.key,item);pending+=item.value.samples.length;status();
 uploads=uploads.then(async()=>{if(lastError)return;try{await request(item.value.id+'/chunks',item.value);await db('delete',item.key);pending-=item.value.samples.length;}catch(e){lastError=e.message;}status();});
}
const operations={
 async start(v){lastError=null;const s=await request('start-compact',v);await db('put','session:'+s.id,{kind:'session',id:s.id,frames:0,duration:0});return s;},
 async chunk(v){const key=v.id+':'+v.samples[0].frame;await saveChunk({key,kind:'chunk',value:v});const last=v.samples.at(-1);await db('put','session:'+v.id,{kind:'session',id:v.id,frames:last.frame+1,duration:last.seconds});},
 async finish(v){await db('put','session:'+v.id,{kind:'session',...v});await uploads;if(lastError)throw Error(lastError);const s=await request(v.id+'/finish-compact',v);await db('delete','session:'+v.id);return s;},
 async pending(){return (await db('all')).filter(x=>x.kind==='session');},
 async recover(){await uploads;const all=await db('all'),out=[];for(const s of all.filter(x=>x.kind==='session')){for(const c of all.filter(x=>x.kind==='chunk'&&x.value.id===s.id).sort((a,b)=>a.value.samples[0].frame-b.value.samples[0].frame)){await request(s.id+'/chunks',c.value);await db('delete',c.key);}out.push(await request(s.id+'/finish-compact',s));await db('delete','session:'+s.id);}pending=0;lastError=null;status();return out;}
};
onmessage=({data:{call,type,value}})=>{chain=chain.then(async()=>{try{const result=await operations[type](value);postMessage({reply:call,value:result});}catch(e){lastError=e.message;status();postMessage({reply:call,error:e.message});}});};
