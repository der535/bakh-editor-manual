
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryBucket} from '../scripts/memory-r2.mjs';
import worker from '../dist/server/index.js';
const origin='https://manual.test';
const own={
  'oai-authenticated-user-id':'test-site-author',
  'oai-authenticated-user-email':'author@example.test',
  'X-Manual-Edit':'1',Origin:origin,'Sec-Fetch-Site':'same-origin'
};
const setup=()=>({MEDIA:memoryBucket(),MANUAL_EDITOR_EMAIL:'author@example.test'});
const call=(env,path,params)=>worker.fetch(new Request(origin+path,params),env);
test('manual serves the shell, scripts and Russian starter lessons', async()=>{
  const env=setup();
  let r=await call(env,'/');
  assert.match(r.headers.get('content-security-policy'),/script-src 'self'/);
  assert.match(await r.text(),/Мануал BAKH/);
  r=await call(env,'/app.js');
  assert.match(await r.text(),/Добавить шаг/);
  r=await call(env,'/api/manual');
  const data=await r.json();
  assert.equal(data.canEdit,false);
  assert.deepEqual(data.lessons.slice(0,3).map(x=>x.id),['bullet','laser','bouncing-ball']);
  assert.ok(data.lessons.some(x=>x.section==='advanced'));
});
test('only the author can edit, with same-origin checks', async()=>{
  const env=setup();
  const current=await (await call(env,'/api/manual',{headers:own})).json();
  assert.equal(current.canEdit,true);
  for (const headers of [{...own,Origin:'https://another.test'},{...own,'oai-authenticated-user-email':'viewer@example.test'},{}]) {
    const r=await call(env,'/api/manual',{method:'PUT',headers,body:JSON.stringify(current)});
    assert.equal(r.status,403);
  }
  assert.equal((await call(env,'/api/media',{method:'POST',body:'abc'})).status,403);
});
test('upload and serve a GIF and video; reload saved steps and reject stale edits', async()=>{
  const env=setup();
  const start=await (await call(env,'/api/manual',{headers:own})).json();
  async function send(content,type) {
    return call(env,'/api/media',{method:'POST',headers:{...own,'Content-Type':type,'Content-Length':String(content.length)},body:content});
  }
  const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  const clip=Buffer.from('0123456789');
  assert.equal((await send('<svg/>','image/svg+xml')).status,415);
  const a=await send(gif,'image/gif');
  const b=await send(clip,'video/mp4');
  assert.equal(a.status,201);assert.equal(b.status,201);
  const image=await a.json(),video=await b.json();
  const raw=await call(env,'/media/'+image.key);
  assert.equal(raw.headers.get('content-type'),'image/gif');
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()),gif);
  const seek=await call(env,'/media/'+video.key,{headers:{Range:'bytes=3-5'}});
  assert.equal(seek.status,206);assert.equal(seek.headers.get('content-range'),'bytes 3-5/10');
  assert.equal(await seek.text(),'345');
  assert.equal((await call(env,'/media/'+video.key,{headers:{Range:'bytes=45-80'}})).status,416);
  const head=await call(env,'/media/'+video.key,{method:'HEAD'});
  assert.equal(head.headers.get('accept-ranges'),'bytes');
  assert.equal(head.headers.get('content-length'),'10');
  const next=structuredClone(start);
  next.lessons.push({
    id:'test-new',section:'advanced',title:'Проверка',intro:'Описание',
    steps:[{title:'Один',body:'Первый шаг',media:{...image,name:'still.gif',caption:'Картинка'}},
           {title:'Два',body:'Второй шаг',media:{...video,name:'clip.mp4',caption:'Видео'}}]
  });
  const put=()=>call(env,'/api/manual',{method:'PUT',headers:{...own,'Content-Type':'application/json'},body:JSON.stringify(next)});
  const saved=await put();
  assert.equal(saved.status,200);
  assert.equal((await put()).status,409);
  const after=await (await call(env,'/api/manual')).json();
  assert.equal(after.lessons.at(-1).title,'Проверка');
  assert.deepEqual(after.lessons.at(-1).steps.map(x=>x.media.key),[image.key,video.key]);
  assert.equal(after.canEdit,false);
});
test('reject invalid files, invalid numbers and untrusted media keys',async()=>{
  const env=setup();
  const upload=(len)=>call(env,'/api/media',{method:'POST',body:'gif',headers:{...own,'Content-Type':'image/gif','Content-Length':String(len)}});
  assert.equal((await upload(0)).status,411);
  assert.equal((await upload(61*1024*1024)).status,413);
  const input=await (await call(env,'/api/manual')).json();
  input.lessons[0].steps[0].media={key:'https://elsewhere.test/thing.svg'};
  const r=await call(env,'/api/manual',{method:'PUT',headers:{...own,'Content-Type':'application/json'},body:JSON.stringify(input)});
  assert.equal(r.status,400);
});
