
const LOCAL_DB_NAME = 'BAKH Manual Offline v1';
const localMediaUrls = new Map();
const bundledMedia = new Set(LOCAL_SEED.lessons.flatMap(l=>l.steps.flatMap(s=>s.media?[s.media.key]:[])));
const localRepoMedia = key => bundledMedia.has(key) ? 'docs/media/'+key : undefined;
async function localMediaBlob(key) {
  const stored=await localGet('media',key);
  if (stored instanceof Blob) return stored;
  const url=localRepoMedia(key);
  if (url && location.protocol!=='file:') {
    const response=await fetch(url);
    if (response.ok) return response.blob();
  }
}
let localDbPromise;
function openLocalDb() {
  if (!localDbPromise) localDbPromise = new Promise((resolve,reject)=>{
    try {
      const req = indexedDB.open(LOCAL_DB_NAME,2);
      req.onupgradeneeded=()=>{
        for (const name of ['manual','media']) {
          if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
        }
      };
      req.onsuccess=()=>resolve(req.result);
      req.onblocked=()=>reject(new Error(tr('Закрой другие вкладки со старым мануалом и обнови страницу.')));
      req.onerror=()=>reject(new Error(tr('Браузер заблокировал локальное хранилище. Открой файл в обычном окне Chrome или Edge.')));
    } catch { reject(new Error(tr('Локальное хранилище недоступно в этом браузере.'))); }
  });
  return localDbPromise;
}
async function localGet(store,key) {
  const db=await openLocalDb();
  return new Promise((resolve,reject)=>{
    const req=db.transaction(store,'readonly').objectStore(store).get(key);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(new Error(tr('Не удалось прочитать локальные данные.')));
  });
}
async function localPut(store,key,value) {
  const db=await openLocalDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,'readwrite');
    tx.objectStore(store).put(value,key);
    tx.oncomplete=()=>resolve();
    tx.onerror=tx.onabort=()=>reject(new Error(tr('Не удалось сохранить данные. Возможно, исчерпано место браузера.')));
  });
}
async function localSave(input) {
  await loadLocalMedia(input.lessons);
  const db=await openLocalDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('manual','readwrite');
    const storage=tx.objectStore('manual');
    const check=storage.get('current');
    let next;
    let message=tr('Не удалось сохранить изменения в браузере.');
    check.onsuccess=()=>{
      if(input.revision!==(check.result?.revision ?? 'initial')) {
        message=tr('Мануал изменён в другой вкладке. Скопируй правки и обнови страницу.'); tx.abort(); return;
      }
      next={revision:crypto.randomUUID(),sections:input.sections,lessons:input.lessons,history:input.history};
      storage.put(next,'current');
    };
    tx.oncomplete=()=>resolve(next);
    tx.onerror=tx.onabort=()=>reject(new Error(message));
  });
}
async function loadLocalMedia(lessons) {
  const keys=new Set(lessons.flatMap((l)=>l.steps.map((s)=>s.media?.key).filter(Boolean)));
  await Promise.all([...keys].map(async (key)=>{
    if (!localMediaUrls.has(key)) {
      const blob=await localGet('media',key);
      if (blob instanceof Blob) localMediaUrls.set(key,URL.createObjectURL(blob));
    }
  }));
}

function lessonCopyEdits(lessons, entries) {
  const byLesson = new Map(entries.map(entry => [entry.id, entry]));
  let changed = false;
  const next = lessons.map(lesson => {
    const entry = byLesson.get(lesson.id);
    if (!entry) return lesson;
    const fields = {};
    if (entry.title && lesson.title === entry.title.before) fields.title = entry.title.after;
    const replacements = new Map();
    for (const {before, after} of entry.steps) {
      // Match the original text, not the position: a saved reorder is safe, and newer edits win.
      const matches = lesson.steps.flatMap((step, index) =>
        step.title === before.title && step.body === before.body ? [index] : []);
      if (matches.length === 1) replacements.set(matches[0], after);
    }
    if (!Object.keys(fields).length && !replacements.size) return lesson;
    changed = true;
    return {
      ...lesson, ...fields,
      steps: replacements.size ? lesson.steps.map((step, index) =>
        replacements.has(index) ? {...step, ...replacements.get(index)} : step) : lesson.steps
    };
  });
  return changed ? next : lessons;
}

function applyLocalLessonCopyedit(db) {
  const marker = 'lesson-copyedit:2026-12-11';
  return new Promise((resolve, reject) => {
    const tx = db.transaction('manual', 'readwrite');
    const store = tx.objectStore('manual');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error(tr('Не удалось сохранить вычитанный текст.')));
    const applied = store.get(marker);
    applied.onsuccess = () => {
      if (applied.result) return;
      const pending = store.get('current');
      pending.onsuccess = () => {
        const previous = pending.result;
        if (!previous?.lessons) return;
        const lessons = lessonCopyEdits(previous.lessons, LOCAL_LESSON_COPYEDIT);
        if (lessons === previous.lessons) return;
        const before = {sections: previous.sections ?? LOCAL_SEED.sections, lessons: previous.lessons};
        const history = {undo: [...(previous.history?.undo ?? []).slice(-19), before], redo: []};
        store.put({...previous, revision: crypto.randomUUID(), lessons, history}, 'current');
        store.put(true, marker);
      };
    };
  });
}
async function localApi(url) {
  if(url!=='/api/manual') throw Error(tr('Эта операция недоступна офлайн.'));
  const db=await openLocalDb();
  await applyLocalLessonCopyedit(db);
  const data=await localGet('manual','current') ?? {revision:'initial',...structuredClone(LOCAL_SEED)};
  await loadLocalMedia(data.lessons);
  return {sections:structuredClone(LOCAL_SEED.sections),...data,canEdit:true};
}
async function storeOfflineStepMedia(step,blob,name,ext) {
  const key=crypto.randomUUID()+'.'+ext;
  await localPut('media',key,blob);
  localMediaUrls.set(key,URL.createObjectURL(blob));
  step.media={key,type:blob.type,name:name.slice(0,120),caption:step.caption};
}
async function upload(file,step) {
  if (busy) return;
  if (file.size < 1 || file.size > maxMedia) {
    status(tr('Выбери непустой файл размером до %1 МиБ.',maxMediaMiB),true);return;
  }
  const inferred={mp4:'video/mp4',webm:'video/webm',gif:'image/gif',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
  const ext=file.name.split('.').at(-1).toLowerCase();
  const type=inferred[ext];
  if (!type) {status(tr('Этот формат не поддерживается.'),true);return;}
  setBusy(true);status(tr('Сохраняю файл в браузере…'),false,true);
  try {
    await storeOfflineStepMedia(step,file.slice(0,file.size,type),file.name,ext);
    setBusy(false);render();
    status(tr('Файл готов. Сохрани урок, чтобы прикрепить его к шагу.'));
  } catch(e) {setBusy(false);status(e.message,true);}
}
