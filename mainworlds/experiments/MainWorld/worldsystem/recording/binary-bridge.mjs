// Large frames go over a local binary stream, never JSON/base64 over CDP.
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';

export async function binaryBridge() {
  const token=randomBytes(24).toString('hex');let pending;
  const server=http.createServer((req,res)=>{
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type');
    if(req.url!=='/'+token){res.writeHead(404).end();return;}
    if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
    if(req.method!=='POST'||!pending){res.writeHead(409).end();return;}
    const target=pending,chunks=[];let length=0;
    req.on('data',b=>{length+=b.length;if(length>128*1024**2)req.destroy(Error('Frame too large'));else chunks.push(b);});
    req.on('error',e=>target.reject(e));
    // A consumed 200 acknowledgment releases Chromium's upload body. A 204 response
    // aborts the request loader and leaked Blob storage on long G-buffer sequences.
    req.on('end',()=>{target.resolve(Buffer.concat(chunks,length));res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':'1'}).end('1');});
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url=`http://127.0.0.1:${server.address().port}/${token}`;
  return {
    async receive(page,fn,args={}) {
      if(pending)throw Error('Concurrent binary transfer');
      const bytes=new Promise((resolve,reject)=>{pending={resolve,reject};});
      const timer=setTimeout(()=>pending?.reject(Error('Binary frame transfer timed out')),120000);
      try {
        const evaluation=page.evaluate(fn,{...args,url}).catch(e=>{pending?.reject(e);throw e;});
        const [data]=await Promise.all([bytes,evaluation]);return data;
      } finally {clearTimeout(timer);pending=null;}
    },
    async close(){server.close();server.closeAllConnections();await once(server,'close');}
  };
}
