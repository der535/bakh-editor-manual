
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {Script,runInNewContext} from 'node:vm';
import {memoryBucket} from '../scripts/memory-r2.mjs';
import worker from '../dist/server/index.js';
const localeForUnits="globalThis.navigator={languages:['ru-RU']};\n"+await readFile(new URL('../web/locale.js',import.meta.url),'utf8')+'\n';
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
  const shell=await r.text();
  assert.match(shell,/Мануал BAKH/);
  assert.match(shell,/<link rel="icon" href="\/mark\.png"/);
  assert.match(shell,/<img class="mark" src="\/mark\.png"/);
  r=await call(env,'/mark.png');
  assert.equal(r.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),await readFile(new URL('../web/mark.png',import.meta.url)));
  r=await call(env,'/app.js');
  const app=await r.text();
  assert.match(app,/Добавить шаг/);
  assert.match(app,/const maxMediaMiB = 60;/);
  r=await call(env,'/reader.js');
  assert.match(await r.text(),/Следующий урок/);
  r=await call(env,'/api/manual');
  const data=await r.json();
  assert.equal(data.canEdit,false);
  assert.deepEqual(data.sections.map(x=>x.id),['basics','rhythm','gameplay','advanced','release']);
  assert.deepEqual(data.lessons.slice(0,3).map(x=>x.id),['create-level','navigation','first-run']);
  assert.ok(data.lessons.some(x=>x.id==='lua' && x.section==='advanced'));
  assert.equal(data.lessons.at(-1).id,'export-level');
});
async function catalogEditor(initial) {
  const source=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
  return runInNewContext(localeForUnits+source.replace(/\ninitialize\(\);\s*$/,'')+'\nmanual=initial;({placeLesson,placeBlock,nextBlockId});',
    {q:()=>null,window:{addEventListener(){}},initial});
}
test('lesson placement changes only the requested block order',async()=>{
  const lessons=[{id:'a',section:'one'},{id:'x',section:'two'},{id:'b',section:'one'},{id:'y',section:'two'},{id:'c',section:'one'}];
  const {placeLesson:place}=await catalogEditor({lessons});
  const ids=(result,section)=>Array.from(result).filter(x=>x.section===section).map(x=>x.id);
  const first=place(lessons[4],'a');
  assert.deepEqual(ids(first,'one'),['c','a','b']);
  assert.deepEqual(ids(first,'two'),['x','y']);
  assert.deepEqual(ids(place(lessons[0]),'one'),['b','c','a']);
  assert.deepEqual(ids(place({...lessons[2],section:'two'}),'two'),['x','y','b']);
  assert.deepEqual(Array.from(place({...lessons[2],title:'Обновлено'},'c')).map(x=>x.id),['a','x','b','y','c']);
  assert.equal(lessons[2].section,'one');
});
test('blocks can move before another block or to the end without changing lessons',async()=>{
  const sections=[{id:'one',title:'Первый',icon:null},{id:'two',title:'Второй',icon:'data:image/png;base64,AA=='},{id:'empty',title:'Пустой',icon:null}];
  const lessons=[{id:'a',section:'two'},{id:'b',section:'one'},{id:'c',section:'two'}];
  const {placeBlock,nextBlockId}=await catalogEditor({sections,lessons});
  const [one,two,empty]=sections;
  assert.deepEqual(Array.from(placeBlock(empty,'one')),[empty,one,two]);
  assert.deepEqual(Array.from(placeBlock(one,'')),[two,empty,one]);
  assert.deepEqual(Array.from(placeBlock({...two,title:'Новое название'},nextBlockId(two))),[one,{...two,title:'Новое название'},empty]);
  assert.deepEqual(sections,[one,two,empty]);
  assert.deepEqual(lessons,[{id:'a',section:'two'},{id:'b',section:'one'},{id:'c',section:'two'}]);
});
test('lesson save keeps the draft open until the author chooses to close',async()=>{
  const source=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
  const lesson={id:'lesson',section:'block',title:'Начало',intro:'',steps:[{
    title:'Шаг',body:'Описание',media:{key:'step.gif',type:'image/gif',name:'step.gif',caption:'Подпись'}
  }]};
  const initial={revision:'initial',sections:[{id:'block',title:'Блок'}],lessons:[lesson]};
  let saved=initial, fail=false, renders=0;
  const messages=[];
  const editor=runInNewContext(localeForUnits+source.replace(/\ninitialize\(\);\s*$/,'')+`
manual=initial;
setBusy=(next)=>{busy=next;}; render=redraw; status=(...message)=>messages.push(message);
({begin,saveLesson,hasUnsavedLesson,getDraft:()=>draft});`,{
    q:()=>null,window:{addEventListener(){}},structuredClone,initial,messages,
    location:{hash:'#/lesson/lesson'},lessonUrl:(id)=>'#/lesson/'+id,main:{focus(){}},
    redraw:()=>{renders++;},
    localSave:async (input)=>{
      assert.equal(input.revision,saved.revision);
      if (fail) throw Error('Ошибка записи');
      return saved={...input,revision:saved.revision+'-next'};
    }
  });
  editor.begin(lesson);
  const draft=editor.getDraft();
  draft.title='Изменённый урок';
  await editor.saveLesson(false);
  assert.equal(saved.lessons[0].title,draft.title);
  assert.equal(editor.getDraft(),draft);
  assert.equal(editor.hasUnsavedLesson(),false);
  assert.equal(renders,1);
  await editor.saveLesson(false);
  assert.equal(saved.history.undo.length,1);
  draft.steps[0].caption='Новая подпись';
  fail=true;
  await editor.saveLesson(true);
  assert.equal(saved.lessons[0].steps[0].media.caption,'Подпись');
  assert.equal(editor.getDraft(),draft);
  assert.equal(editor.hasUnsavedLesson(),true);
  assert.deepEqual(Array.from(messages.at(-1)),['Ошибка записи',true,true]);
  fail=false;
  await editor.saveLesson(true);
  assert.equal(saved.lessons[0].steps[0].media.caption,'Новая подпись');
  assert.equal(editor.getDraft(),null);
  assert.equal(renders,2);
});
function readPublished(html){
  const data=html.match(/<script type="application\/json" id="published-data">([\s\S]*?)<\/script>/);
  assert.ok(data);
  const shell=html.replace(data[0],'');
  const script=shell.match(/<script>\n([\s\S]*?)\n<\/script>/)?.[1];
  assert.ok(script);
  assert.doesNotThrow(()=>new Script(script));
  assert.doesNotMatch(shell,/<form\b|id="actions"|\/api\/manual|\/api\/media|indexedDB|Экспорт в проект|Новый урок|Сохранить изменения|Сохранить и закрыть|Редактировать блок|block-position|Удалить урок|Удалить блок/);
  assert.doesNotMatch(shell,/<script[^>]+src=|(?:src|href)="\//);
  assert.match(shell,/form-action 'none'/);
  return JSON.parse(data[1]);
}
test('offline file contains the current course and authoring controls',async()=>{
  const offline=await readFile(new URL('../BAKH-Manual.html',import.meta.url),'utf8');
  const seed=JSON.parse(await readFile(new URL('../content/manual.json',import.meta.url),'utf8'));
  assert.deepEqual(JSON.parse(offline.match(/^const LOCAL_SEED = (.*);$/m)[1]),seed);
  const sources=JSON.parse(offline.match(/^const LOCAL_MEDIA = (.*);$/m)[1]);
  const keys=new Set(seed.lessons.flatMap(l=>l.steps.flatMap(s=>s.media?[s.media.key]:[])));
  assert.deepEqual(new Set(Object.keys(sources)),keys);
  for (const [key,path] of Object.entries(sources)) {
    assert.ok(path==='docs/media/'+key || (key.endsWith('.gif') && path==='content/media/'+key));
    assert.ok((await stat(new URL('../'+path,import.meta.url))).size);
  }
  assert.doesNotThrow(()=>new Script(offline.match(/<script>\n([\s\S]*?)\n<\/script>/)[1]));
  assert.match(offline,/\+ Новый урок/);
  assert.match(offline,/\+ Новый блок/);
  assert.match(offline,/Экспорт в проект/);
  assert.match(offline,/Сохранить изменения/);
  assert.match(offline,/Сохранить и закрыть/);
  assert.match(offline,/const maxMediaMiB = 100;/);
  assert.match(offline,/row\.append\(catalogDelete\('Удалить урок'/);
  assert.match(offline,/catalogDelete\('Удалить блок',section,deleteBlock\)/);
  assert.match(offline,/e\.code==='KeyZ'/);
  assert.doesNotMatch(offline,/data-edit-history|control\.dataset\.editHistory/);
});
test('GitHub Pages build contains the shared catalog and every attachment, without authoring',async()=>{
  const html=await readFile(new URL('../docs/index.html',import.meta.url),'utf8');
  const data=readPublished(html);
  const {media,...content}=data;
  assert.deepEqual(content,JSON.parse(await readFile(new URL('../content/manual.json',import.meta.url),'utf8')));
  const keys=new Set(data.lessons.flatMap(l=>l.steps.flatMap(s=>s.media?[s.media.key]:[])));
  assert.deepEqual(new Set(Object.keys(media)),keys);
  for (const key of keys) {
    const published=media[key];
    assert.ok(published==='media/'+key || (key.endsWith('.gif') && published==='media/'+key.slice(0,-4)+'.webp'));
    if(published.endsWith('.webp') && key.endsWith('.gif')){
      assert.ok((await stat(new URL('../content/media/'+key,import.meta.url))).size);
    }
    assert.ok((await stat(new URL('../docs/'+media[key],import.meta.url))).size);
  }
  assert.match(html,/\.top \{ position: sticky; top: 0;/);
  assert.ok(data.sections.length);
  assert.ok(data.lessons.every(lesson=>data.sections.some(section=>section.id===lesson.section)));
});
test('photos and GIFs animate in the page and return to the same thumbnail',async()=>{
  const source=await readFile(new URL('../web/reader.js',import.meta.url),'utf8');
  const thumb={left:30,top:40,width:320,height:160},zoom={left:10,top:20,width:800,height:400};
  const makeElement=(tag)=>({
    tag,children:[],style:{setProperty(){}},dataset:{},open:false,
    append(...nodes){for(const node of nodes){node.remove();this.children.push(node);node.parent=this;}},
    remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;},
    replaceWith(node){node.remove();this.parent.children[this.parent.children.indexOf(this)]=node;node.parent=this.parent;this.parent=null;},
    setAttribute(name,value){this[name]=value;},addEventListener(name,handler){this['on'+name]=handler;},
    getBoundingClientRect(){return this.parent?.tag==='dialog'?zoom:thumb;},
    showModal(){this.open=true;},close(){this.open=false;},focus(){this.focused=true;},
    animate(frames){
      let finish;
      const finished=new Promise(resolve=>{finish=resolve;});
      return this.motion={frames,finished,finish,cancel(){}};
    }
  });
  const renderMedia=runInNewContext(localeForUnits+source+'\nmediaBlock;',{
    document:{createElement:makeElement,querySelector:()=>makeElement('div')},
    window:{matchMedia:()=>({matches:false})}
  });
  for (const type of ['image/png','image/gif']) {
    const figure=renderMedia({type},'Шаг','file');
    const [view,dialog]=figure.children;
    const [image]=view.children;
    assert.equal(view.tag,'button');
    assert.equal(view.type,'button');
    assert.equal(image.tag,'img');
    assert.equal(view.inert,true);
    image.naturalWidth=320;
    image.naturalHeight=160;
    image.onload();
    assert.equal(view.inert,false);
    assert.equal(view['aria-label'],'Увеличить: Шаг');
    view.onclick();
    assert.equal(dialog.open,true);
    assert.equal(dialog.children[0],view);
    assert.equal(view['aria-label'],'Уменьшить: Шаг');
    const expansion=view.motion.frames.map(({transform})=>transform);
    assert.deepEqual(Array.from(expansion),['translate(20px, 20px) scale(0.4, 0.4)','translate(0px, 0px) scale(1, 1)']);
    const closing=view.onclick();
    assert.equal(dialog.open,true);
    assert.deepEqual(Array.from(view.motion.frames,({transform})=>transform),Array.from(expansion).reverse());
    view.motion.finish();
    await closing;
    assert.equal(dialog.open,false);
    assert.equal(figure.children[0],view);
    assert.equal(view.children[0],image);
    assert.equal(view.focused,true);
    assert.equal(view['aria-label'],'Увеличить: Шаг');
  }
  const video=renderMedia({type:'video/mp4'},'Шаг','file').children;
  assert.equal(video.length,1);
  assert.equal(video[0].tag,'video');
  assert.equal(video[0].controls,true);
  const readerMedia=source.slice(source.indexOf('function mediaBlock('),source.indexOf('\nfunction showLesson('));
  const styles=await readFile(new URL('../web/site.css',import.meta.url),'utf8');
  const viewerStyles=styles.slice(styles.indexOf('.media-view {'),styles.indexOf('\nfigcaption {'));
  const offline=await readFile(new URL('../BAKH-Manual.html',import.meta.url),'utf8');
  const pages=await readFile(new URL('../docs/index.html',import.meta.url),'utf8');
  for (const html of [pages,offline]) {
    assert.ok(html.includes(readerMedia));
    assert.ok(html.includes(viewerStyles));
    assert.doesNotMatch(html,/\b(?:requestFullscreen|exitFullscreen)\b|\.media-view:fullscreen/);
  }
});
test('an offline database upgrade preserves existing lessons and media',async()=>{
  const runtime=await readFile(new URL('../scripts/offline-runtime.js',import.meta.url),'utf8');
  for (const oldVersion of [0,1]) {
    const changes=[];
    const request={result:{objectStoreNames:{contains:()=>oldVersion>0},createObjectStore:(name)=>changes.push(name)}};
    const ready=runInNewContext(localeForUnits+runtime+'\nopenLocalDb();',{
      LOCAL_SEED:{lessons:[]},
      indexedDB:{open(name,version){
        assert.equal(name,'BAKH Manual Offline v1');
        assert.equal(version,2);
        return request;
      }}
    });
    request.onupgradeneeded({oldVersion});
    request.onsuccess();
    await ready;
    assert.deepEqual(changes,oldVersion===0?['manual','media']:[]);
  }
});
test('contributor export writes new media and only serializes the saved lessons',async()=>{
  const code=await readFile(new URL('../scripts/project-export.js',import.meta.url),'utf8');
  const output=new Map();
  const file=(name,size)=>({
    getFile:async()=>({size}),
    createWritable:async()=>({write:async value=>output.set(name,value),close:async()=>{}})
  });
  const assetDir={async getFileHandle(key,{create=false}={}){
    if (key==='existing.gif' || create) return file(key,42);
    const error=Error(key); error.name='NotFoundError'; throw error;
  }};
  const originals={async getFileHandle(key,{create=false}={}){
    if (create) return file('original:'+key,42);
    const error=Error(key); error.name='NotFoundError'; throw error;
  }};
  const root={async getDirectoryHandle(name){
    if (name==='content') return {getFileHandle:async()=>file('manual.json',1),getDirectoryHandle:async()=>originals};
    assert.equal(name,'docs');return {getDirectoryHandle:async()=>assetDir};
  }};
  const sections=[{id:'mechanics',title:'Механики'}];
  const steps=[{title:'Один',body:'Первый',media:{key:'existing.gif'}},{title:'Два',body:'Второй',media:{key:'new.png'}},{title:'Три',body:'Третий',media:{key:'new.gif'}}];
  const lessons=[{id:'tutorial',section:'mechanics',title:'Урок',steps}];
  const state={sections,lessons,revision:'private',history:{undo:[{title:'Старый черновик'}]}};
  const write=runInNewContext(localeForUnits+code+'\nwriteProjectSnapshot;',{Blob});
  const img=new Blob(['test'],{type:'image/png'});
  await assert.rejects(write(root,state,async()=>undefined),/new\.png/);
  assert.equal(output.size,0);
  const gif=new Blob(['gif'],{type:'image/gif'});
  await write(root,state,async key=>({ 'new.png':img,'new.gif':gif }[key]));
  assert.equal(output.get('new.png'),img);
  assert.equal(output.get('original:new.gif'),gif);
  assert.deepEqual(JSON.parse(output.get('manual.json')),{sections,lessons});
  assert.deepEqual([...output.keys()],['new.png','original:new.gif','manual.json']);
  steps.at(-1).media.key='../outside.png';
  await assert.rejects(write(root,state,async()=>img),/Недопустимое имя/);
});

test('existing lessons keep their IDs and move into validated custom blocks',async()=>{
  const env=setup();
  const seed=await (await call(env,'/api/manual')).json();
  await env.MEDIA.put('manual.json',JSON.stringify({revision:'legacy',lessons:seed.lessons}));
  const legacy=await (await call(env,'/api/manual',{headers:own})).json();
  assert.deepEqual(legacy.sections,seed.sections);
  assert.deepEqual(legacy.lessons,seed.lessons);
  const icon='data:image/png;base64,'+await readFile(new URL('../web/mark.png',import.meta.url),'base64');
  const moved=structuredClone(legacy);
  moved.sections.push({id:'new-block',title:'  Новый раздел  ',icon});
  moved.lessons[0].section='new-block';
  const put=(data)=>call(env,'/api/manual',{method:'PUT',headers:{...own,'Content-Type':'application/json'},body:JSON.stringify(data)});
  for (const corrupt of [
    (data)=>{data.sections.at(-1).icon='data:image/svg+xml,<svg/>';},
    (data)=>{data.sections.at(-1).id='basics';},
    (data)=>{data.lessons[0].section='not-a-block';}
  ]) {
    const data=structuredClone(moved);corrupt(data);
    assert.equal((await put(data)).status,400);
  }
  assert.equal((await put(moved)).status,200);
  const saved=await (await call(env,'/api/manual')).json();
  assert.deepEqual(saved.sections.at(-1),{id:'new-block',title:'Новый раздел',icon});
  assert.deepEqual(saved.lessons[0],{...legacy.lessons[0],section:'new-block'});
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

test('author can save an empty catalog and restore its blocks and lessons',async()=>{
  const env=setup();
  const initial=await (await call(env,'/api/manual',{headers:own})).json();
  const put=async (data)=>call(env,'/api/manual',{method:'PUT',headers:{...own,'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await put({...initial,sections:[]})).status,400);
  const removed=await put({revision:initial.revision,sections:[],lessons:[]});
  assert.equal(removed.status,200);
  const empty=await (await call(env,'/api/manual',{headers:own})).json();
  assert.deepEqual([empty.sections,empty.lessons],[[],[]]);
  assert.equal((await put({...initial,revision:empty.revision})).status,200);
  const restored=await (await call(env,'/api/manual',{headers:own})).json();
  assert.deepEqual([restored.sections,restored.lessons],[initial.sections,initial.lessons]);
});

test('catalog history restores block order, lesson attachments and survives a failed write',async()=>{
  const source=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
  const initial={revision:'original',sections:[{id:'a',title:'A'},{id:'b',title:'B'}],lessons:[
    {id:'lesson',section:'a',steps:[{media:{key:'original.gif'}}]}
  ]};
  let last=initial, rejectWrite=false;
  const editor=runInNewContext(localeForUnits+source.replace(/\ninitialize\(\);\s*$/,'')+`
manual=initial; canEdit=true;
setBusy=(next)=>{busy=next;}; refreshCatalog=()=>{}; status=()=>{};
({deleteBlock,changeHistory,saveCatalog});`,{
    q:()=>null,window:{addEventListener(){}},confirm:()=>true,initial,
    localSave:async (input)=>{
      assert.equal(input.revision,last.revision);
      if (rejectWrite) throw Error('Write failed.');
      return last={...input,revision:last.revision+'-next'};
    }
  });
  await editor.deleteBlock(initial.sections[0]);
  assert.deepEqual(Array.from(last.sections),[initial.sections[1]]);
  assert.equal(last.lessons.length,0);
  const deleted=last;
  rejectWrite=true;
  await editor.changeHistory('undo');
  assert.equal(last,deleted);
  rejectWrite=false;
  await editor.changeHistory('undo');
  assert.deepEqual(last.sections,initial.sections);
  assert.deepEqual(last.lessons,initial.lessons);
  await editor.changeHistory('redo');
  assert.equal(last.lessons.length,0);
  await editor.changeHistory('undo');
  await editor.saveCatalog(initial.lessons,[...initial.sections].reverse());
  assert.equal(last.history.redo.length,0);
});
