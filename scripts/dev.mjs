
import './build.mjs';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {memoryBucket} from './memory-r2.mjs';
const {default:worker}=await import('../dist/server/index.js');
const env={MEDIA:memoryBucket(),MANUAL_EDITOR_EMAIL:'manual-preview@example.test'};
const port=Number(process.env.PORT ?? 3000);
createServer(async(req,res)=>{
  try{
    const origin='http://'+(req.headers.host || 'localhost:'+port);
    const headers=new Headers(req.headers);
    headers.set('oai-authenticated-user-id','manual-preview-owner');
    headers.set('oai-authenticated-user-email',env.MANUAL_EDITOR_EMAIL);
    if(headers.has('origin')) headers.set('origin',origin);
    const input={method:req.method,headers};
    if(req.method!=='GET'&&req.method!=='HEAD') {input.body=Readable.toWeb(req);input.duplex='half';}
    const result=await worker.fetch(new Request(origin+req.url,input),env);
    res.writeHead(result.status,Object.fromEntries(result.headers));
    if(result.body) Readable.fromWeb(result.body).pipe(res); else res.end();
  } catch(e) {res.writeHead(500);res.end('Preview error: '+e.message);}
}).listen(port,'0.0.0.0',()=>console.log('BAKH manual preview ready on '+port));
