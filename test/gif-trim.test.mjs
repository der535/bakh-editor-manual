
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import gifenc from '../scripts/vendor/gifenc-1.0.3.cjs';

const {readGif,losslessGif,indexedPixels}=runInNewContext(
  await readFile(new URL('../scripts/gif-trim.js',import.meta.url),'utf8')+'\nGIFTrimCore',
  {Blob,Uint8Array}
);
function synthetic(){
  const enc=gifenc.GIFEncoder();
  const map=[[255,0,0],[0,255,0],[0,0,255],[255,255,255]];
  for(let i=0;i<4;i++) enc.writeFrame(new Uint8Array(6).fill(i),3,2,{palette:map,delay:[80,120,160,200][i],repeat:3});
  enc.finish();
  return enc.bytes();
}
test('trim keeps the chosen frame bytes, source delays and loop count without re-encode',async()=>{
  const before=readGif(synthetic());
  const after=readGif(new Uint8Array(await losslessGif(before,1,2).arrayBuffer()));
  assert.deepEqual([after.width,after.height,after.repeat],[3,2,3]);
  assert.deepEqual(Array.from(after.frames,(f)=>f.delay),[120,160]);
  assert.deepEqual(after.frames[0].image,before.frames[1].image);
  assert.deepEqual(after.frames[1].image,before.frames[2].image);
});
test('a start needing preceding pixels takes the composition path',()=>{
  const buf=synthetic();
  const known=readGif(buf);
  const offset=known.frames[1].image.byteOffset - buf.byteOffset;
  const adjusted=Uint8Array.from(buf);
  adjusted[offset+1]=1;
  const partial=readGif(adjusted);
  assert.equal(partial.frames[1].independent,false);
  assert.equal(losslessGif(partial,1,2),null);
  assert.ok(losslessGif(partial,0,2));
  const gce=known.frames[1].gce.byteOffset-buf.byteOffset;
  const restore=Uint8Array.from(buf);
  restore[gce+3]=(restore[gce+3] & ~28) | (3<<2);
  assert.equal(losslessGif(readGif(restore),1,2),null);
});
test('wrong ranges and truncated inputs are rejected',()=>{
  const bytes=synthetic();
  assert.throws(()=>readGif(bytes.subarray(0,bytes.length-2)),/прочитать кадры/);
  assert.throws(()=>losslessGif(readGif(bytes),2,1),/начало и конец/);
  assert.throws(()=>losslessGif(readGif(bytes),1,4),/начало и конец/);
});
test('pixel palette stays exact with a reserved transparent index',()=>{
  const {index,palette}=indexedPixels(new Uint8ClampedArray([1,2,3,0,0,0,0,255,6,7,8,255,6,7,8,255]),true,gifenc);
  assert.deepEqual(Array.from(index),[0,1,2,2]);
  assert.deepEqual(Array.from(palette,(entry)=>Array.from(entry)),[[0,0,0],[0,0,0],[6,7,8]]);
});
test('a multicolour composite quantizes within the GIF limit and keeps transparent pixels',()=>{
  const rgba=new Uint8ClampedArray(300*4);
  for(let i=0;i<300;i++) rgba.set([i%256,(i*135)%255,Math.floor(i/256)*200,i===0?0:255],i*4);
  const {index,palette}=indexedPixels(rgba,true,gifenc);
  assert.ok(palette.length<=256);
  assert.equal(index[0],0);
  assert.ok(index.subarray(1).every((j)=>j>0&&j<palette.length));
});
test('the published reader has no local GIF editor controls',async()=>{
  const standalone=await readFile(new URL('../BAKH-Manual.html',import.meta.url),'utf8');
  const published=await readFile(new URL('../docs/index.html',import.meta.url),'utf8');
  assert.match(standalone,/Обрезать GIF/);
  assert.match(standalone,/Применить обрезку/);
  assert.doesNotMatch(published,/Обрезать GIF|GIFTrimCore|gifenc/);
});
