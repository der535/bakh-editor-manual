
const types = Object.freeze({
  'video/mp4':'mp4', 'video/webm':'webm', 'image/gif':'gif',
  'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp'
});
const typeByExt = Object.fromEntries(Object.entries(types).map(([m,e])=>[e,m]));
const mediaKey = /^[a-f0-9-]{36}\.(mp4|webm|gif|png|jpg|webp)$/;
const maxMedia = 60*1024*1024;
const maxManual = 1024*1024;
const manualKey = 'manual.json';
const catalogId = /^[a-z0-9-]{1,60}$/;
const security = {
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'same-origin'
};

const json = (body,status=200) => Response.json(body,{status,headers:{
  ...security,'Cache-Control':'private, no-store'
}});
const fail = (error,status) => json({error},status);
function isEditor(req,env) {
  const who = req.headers.get('oai-authenticated-user-id');
  const email = req.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  const owner = env.MANUAL_EDITOR_EMAIL?.trim().toLowerCase();
  return Boolean(who && owner && email && email === owner);
}
function isWriteAllowed(req,env) {
  if (!isEditor(req,env) || req.headers.get('X-Manual-Edit')!=='1') return false;
  const site=req.headers.get('Sec-Fetch-Site');
  const origin=req.headers.get('Origin');
  return (!site || site==='same-origin') && (!origin || origin===new URL(req.url).origin);
}
function sanitizeText(x,max,required=false) {
  if (typeof x!=='string' || x.length>max || (required && !x.trim())) throw Error('Заполни обязательные поля и проверь длину текста.');
  return x.trim();
}
function sanitizeSections(raw) {
  if (!Array.isArray(raw) || raw.length>60) throw Error('Можно сохранить не больше 60 блоков.');
  const ids=new Set();
  return raw.map((section)=>{
    const id=section?.id;
    if (typeof id!=='string' || !catalogId.test(id) || ids.has(id)) throw Error('Не удалось опознать один из блоков.');
    ids.add(id);
    const icon=section.icon ?? null;
    if (icon!==null && (typeof icon!=='string' || icon.length>24*1024 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(icon))) throw Error('Иконку нужно загрузить через форму блока.');
    return {id,title:sanitizeText(section.title,100,true),icon};
  });
}
function sanitizeLessons(raw,sections) {
  if (!Array.isArray(raw) || raw.length>60) throw Error('Можно сохранить не больше 60 уроков.');
  const used = new Set();
  const sectionIds = new Set(sections.map((section)=>section.id));
  return raw.map((lesson)=>{
    if (!lesson || typeof lesson.id!=='string' || !catalogId.test(lesson.id) || used.has(lesson.id)) throw Error('Не удалось опознать один из уроков.');
    used.add(lesson.id);
    if (!sectionIds.has(lesson.section)) throw Error('Выбери существующий блок.');
    if (!Array.isArray(lesson.steps) || !lesson.steps.length || lesson.steps.length>30) throw Error('В уроке должно быть от 1 до 30 шагов.');
    return {id:lesson.id,section:lesson.section,
      title:sanitizeText(lesson.title,100,true),intro:sanitizeText(lesson.intro,360),
      steps:lesson.steps.map((step)=>{
        if (!step || typeof step!=='object') throw Error('Один из шагов не заполнен.');
        let media=null;
        if (step.media) {
          const key=step.media.key;
          if (typeof key!=='string' || !mediaKey.test(key)) throw Error('Файл нужно загрузить через форму урока.');
          media={key,type:typeByExt[key.split('.').at(-1)],name:sanitizeText(step.media.name,120),caption:sanitizeText(step.media.caption,280)};
        }
        return {title:sanitizeText(step.title,120,true),body:sanitizeText(step.body,10000,true),media};
      })
    };
  });
}
async function loadManual(env) {
  const stored = await env.MEDIA.get(manualKey);
  // Old saves contain only lessons; the original block IDs already match the seed.
  return stored ? {data:{sections:SEED.sections,...await stored.json()},etag:stored.httpEtag} : {data:{revision:'initial',...SEED},etag:null};
}
async function save(req,env) {
  if (!req.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return fail('Некорректный формат запроса.',415);
  if (Number(req.headers.get('Content-Length'))>maxManual) return fail('Мануал слишком большой для одного сохранения.',413);
  let input;
  try {
    const raw=await req.text();
    if (new TextEncoder().encode(raw).byteLength>maxManual) return fail('Мануал слишком большой для одного сохранения.',413);
    input=JSON.parse(raw);
  } catch {return fail('Не удалось прочитать данные урока.',400);}
  const {data,etag}=await loadManual(env);
  if (input?.revision!==data.revision) return fail('Мануал уже изменился в другой вкладке. Скопируй свой текст и обнови страницу.',409);
  let sections,lessons;
  try {
    sections=input.sections===undefined ? data.sections : sanitizeSections(input.sections);
    lessons=sanitizeLessons(input.lessons,sections);
  } catch(e) {return fail(e.message,400);}
  const next={revision:crypto.randomUUID(),sections,lessons};
  const onlyIf=new Headers(etag ? {'If-Match':etag} : {'If-None-Match':'*'});
  const put=await env.MEDIA.put(manualKey,JSON.stringify(next),{onlyIf,httpMetadata:{contentType:'application/json'}});
  return put ? json(next) : fail('Мануал только что изменился в другой вкладке. Скопируй свой текст и обнови страницу.',409);
}
async function upload(req,env) {
  const mime=req.headers.get('Content-Type')?.toLowerCase();
  if (!Object.hasOwn(types,mime)) return fail('Поддерживаются MP4, WebM, GIF, PNG, JPG и WebP.',415);
  const bytes=Number(req.headers.get('Content-Length'));
  if (!req.body || !Number.isSafeInteger(bytes) || bytes<1) return fail('Не удалось определить размер файла.',411);
  if (bytes>maxMedia) return fail('Файл больше 60 МиБ.',413);
  const key=crypto.randomUUID()+'.'+types[mime];
  await env.MEDIA.put('media/'+key,req.body,{httpMetadata:{contentType:mime}});
  return json({key,type:mime},201);
}
function getRange(header,size) {
  if (!header) return null;
  const m=/^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1]&&!m[2])) return false;
  let start=m[1] ? Number(m[1]) : Math.max(0,size-Number(m[2]));
  let end=m[1] && m[2] ? Math.min(Number(m[2]),size-1) : size-1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || start>=size || end<start) return false;
  return {offset:start,length:end-start+1};
}
async function readMedia(req,env,key) {
  if (!mediaKey.test(key)) return fail('Файл не найден.',404);
  const id='media/'+key;
  const head=await env.MEDIA.head(id);
  if (!head) return fail('Файл не найден.',404);
  const range=getRange(req.headers.get('Range'),head.size);
  const headers=new Headers({
    ...security,'Content-Type':typeByExt[key.split('.').at(-1)],
    'Accept-Ranges':'bytes','Cache-Control':'private, max-age=31536000, immutable',
    'ETag':head.httpEtag
  });
  if (range===false) {
    headers.set('Content-Range','bytes */'+head.size);
    return new Response(null,{status:416,headers});
  }
  headers.set('Content-Length',String(range ? range.length : head.size));
  if (range) headers.set('Content-Range','bytes '+range.offset+'-'+(range.offset+range.length-1)+'/'+head.size);
  const status=range ? 206 : 200;
  if (req.method==='HEAD') return new Response(null,{status,headers});
  const obj=await env.MEDIA.get(id,range ? {range} : undefined);
  return obj ? new Response(obj.body,{status,headers}) : fail('Файл не найден.',404);
}
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'";
export default {
  async fetch(req,env) {
    const path=new URL(req.url).pathname;
    try {
      if ((req.method==='GET' || req.method==='HEAD') && Object.hasOwn(FILES,path)) {
        const [type,body]=FILES[path];
        const content=type==='image/png' ? Uint8Array.from(atob(body),c=>c.charCodeAt(0)) : body;
        return new Response(req.method==='HEAD' ? null : content,{headers:{
          ...security,'Content-Type':type,'Cache-Control':'no-cache','Content-Security-Policy':csp
        }});
      }
      if (!env.MEDIA) return fail('Хранилище мануала пока недоступно.',503);
      if (path==='/api/manual' && req.method==='GET') {
        const {data}=await loadManual(env);
        return json({...data,canEdit:isEditor(req,env)});
      }
      if (path==='/api/manual' && req.method==='PUT') {
        return isWriteAllowed(req,env) ? await save(req,env) : fail('Редактировать может только автор мануала.',403);
      }
      if (path==='/api/media' && req.method==='POST') {
        return isWriteAllowed(req,env) ? await upload(req,env) : fail('Загружать файлы может только автор мануала.',403);
      }
      if (path.startsWith('/media/') && (req.method==='GET' || req.method==='HEAD')) {
        return await readMedia(req,env,path.slice(7));
      }
      return fail('Страница не найдена.',404);
    } catch(e) {
      console.error('[BAKH manual]',e instanceof Error ? e.message : 'unavailable');
      return fail('Не удалось обратиться к хранилищу. Попробуй ещё раз.',503);
    }
  }
};
