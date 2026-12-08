
import {createHash} from 'node:crypto';
export function memoryBucket() {
  const values = new Map();
  return {
    async head(key) { const x=values.get(key); return x && {size:x.bytes.length,httpEtag:x.httpEtag}; },
    async get(key,opts) {
      const x=values.get(key);
      if (!x) return null;
      const r=opts?.range;
      const bytes=r ? x.bytes.subarray(r.offset,r.offset+r.length) : x.bytes;
      return {httpEtag:x.httpEtag,body:bytes,json:()=>JSON.parse(Buffer.from(bytes).toString('utf8'))};
    },
    async put(key,value,opts) {
      const old=values.get(key);
      const only=opts?.onlyIf;
      if ((old && only?.get('If-None-Match')==='*') || (only?.has('If-Match') && only.get('If-Match')!==old?.httpEtag)) return null;
      const bytes=new Uint8Array(await new Response(value).arrayBuffer());
      const httpEtag='"'+createHash('sha256').update(bytes).digest('hex')+'"';
      values.set(key,{bytes,httpEtag});return {httpEtag};
    }
  };
}
