import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const formats=new Set(['video/mp4','video/webm;codecs=vp8,opus']);
const {formatVideoTime,parseVideoTime,videoSelection,videoGifFrames,videoRecorderFormat}=runInNewContext(
  await readFile(new URL('../scripts/video-editor.js',import.meta.url),'utf8')+'\n({formatVideoTime,parseVideoTime,videoSelection,videoGifFrames,videoRecorderFormat})',
  {MediaRecorder:{isTypeSupported:(type)=>formats.has(type)}}
);
test('video times show minutes and seconds with up to three fractional digits',()=>{
  for (const [time,shown] of [[0,'0:00'],[65,'1:05'],[59.9999,'1:00'],[465.194646,'7:45,195'],[.02,'0:00,02'],[3661,'61:01']]) {
    assert.equal(formatVideoTime(time),shown);
    assert.ok(Math.abs(parseVideoTime(shown)-time)<=.0005);
  }
});
test('manually entered video times accept comma, dot, and plain seconds',()=>{
  for (const [input,time] of [[' 1:5 ',65],['1:05,125',65.125],['1:05.125',65.125],['65,125',65.125]]) {
    assert.equal(parseVideoTime(input),time);
  }
  for (const input of ['','-1','1:60','1:','1:02:03','1:20text']) {
    assert.ok(Number.isNaN(parseVideoTime(input)),input);
  }
});
test('video selections allow the full duration and reject invalid bounds',()=>{
  assert.deepEqual({...videoSelection(14,0,14)},{start:0,end:14,length:14});
  assert.deepEqual({...videoSelection(14,1.25,3)},{start:1.25,end:3,length:1.75});
  for (const args of [[14,-1,3],[14,4,3],[14,0,15],[14,1,1],[14,NaN,3],[Infinity,0,3]]) {
    assert.equal(videoSelection(...args),null);
  }
});
test('GIF samples stay inside the clip, retain its duration, and fit the GIF editor limit',()=>{
  for (const [length,frameCount] of [[.025,1],[1.01,10],[2.43,25],[300,2400]]) {
    const frames=videoGifFrames(length);
    assert.equal(frames.length,frameCount);
    assert.equal(frames[0].time,0);
    assert.ok(frames.every((f)=>f.time<length && f.delay>=20));
    assert.equal(frames.reduce((sum,f)=>sum+f.delay,0),Math.round(length*100)*10);
  }
});
test('MP4 falls back to a supported WebM recorder',()=>{
  assert.equal(videoRecorderFormat('video/mp4'),'video/mp4');
  assert.equal(videoRecorderFormat('video/webm'),'video/webm;codecs=vp8,opus');
  formats.delete('video/mp4');
  assert.equal(videoRecorderFormat('video/mp4'),'video/webm;codecs=vp8,opus');
  formats.clear();
  assert.equal(videoRecorderFormat('video/mp4'),null);
});
test('video controls ship in the offline author but not the reader export',async()=>{
  const html=await readFile(new URL('../BAKH-Manual.html',import.meta.url),'utf8');
  assert.match(html,/Редактировать видео/);
  assert.match(html,/Сделать GIF/);
  assert.match(html,/С плейхэда/);
  const reader=await readFile(new URL('../docs/index.html',import.meta.url),'utf8');
  assert.doesNotMatch(reader,/Редактировать видео|Сделать GIF|С плейхэда|encodeVideoClip/);
});
