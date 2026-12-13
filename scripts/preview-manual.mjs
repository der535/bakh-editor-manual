import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
const reader=process.argv.includes('--reader');
const port=Number(process.env.PORT ?? (reader ? 4174 : 4173));
const types={html:'text/html; charset=utf-8',mp4:'video/mp4',webm:'video/webm',gif:'image/gif',png:'image/png',jpg:'image/jpeg',webp:'image/webp'};
createServer(async(req,res)=>{
  const path=req.url.split('?')[0];
  const media=/^\/(?:docs\/)?media\/([a-z0-9][a-z0-9-]{0,119}\.(mp4|webm|gif|png|jpg|webp))$/.exec(path);
  const source=!reader && /^\/content\/media\/([a-z0-9][a-z0-9-]{0,119}\.gif)$/.exec(path);
  const file=source ? 'content/media/'+source[1] : media ? 'docs/media/'+media[1] :
    path==='/' || path==='/index.html' ? (reader?'docs/index.html':'BAKH-Manual.html') : null;
  if (!file || !['GET','HEAD'].includes(req.method)) {res.writeHead(404).end();return;}
  let size;
  try { ({size}=await stat(file)); }
  catch {res.writeHead(404).end();return;}
  const ext=file.split('.').at(-1);
  const headers={'Content-Type':types[ext],'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
  let start=0,end=size-1,code=200;
  if(req.headers.range) {
    const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    const deny=()=>res.writeHead(416,{'Content-Range':'bytes */'+size}).end();
    if(!range || (!range[1]&&!range[2])) {deny();return;}
    if(range[1]) {start=Number(range[1]); if(range[2]) end=Math.min(end,Number(range[2]));}
    else start=Math.max(0,size-Number(range[2]));
    if(start>end || start>=size) {deny();return;}
    code=206; headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  res.writeHead(code,{...headers,'Content-Length':end-start+1});
  if(req.method==='HEAD') res.end();
  else createReadStream(file,{start,end}).on('error',()=>res.destroy()).pipe(res);
}).listen(port,'127.0.0.1',()=>console.log('BAKH Manual: http://127.0.0.1:'+port+'/'));
