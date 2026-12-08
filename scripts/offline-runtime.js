
const LOCAL_DB_NAME = 'BAKH Manual Offline v1';
const localMediaUrls = new Map();
let localDbPromise;
function openLocalDb() {
  if (!localDbPromise) localDbPromise = new Promise((resolve,reject)=>{
    try {
      const req = indexedDB.open(LOCAL_DB_NAME,1);
      req.onupgradeneeded=()=>{
        for (const name of ['manual','media']) {
          if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
        }
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(new Error('Браузер заблокировал локальное хранилище. Открой файл в обычном окне Chrome или Edge.'));
    } catch { reject(new Error('Локальное хранилище недоступно в этом браузере.')); }
  });
  return localDbPromise;
}
async function localGet(store,key) {
  const db=await openLocalDb();
  return new Promise((resolve,reject)=>{
    const req=db.transaction(store,'readonly').objectStore(store).get(key);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(new Error('Не удалось прочитать локальные данные.'));
  });
}
async function localPut(store,key,value) {
  const db=await openLocalDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,'readwrite');
    tx.objectStore(store).put(value,key);
    tx.oncomplete=()=>resolve();
    tx.onerror=tx.onabort=()=>reject(new Error('Не удалось сохранить данные. Возможно, исчерпано место браузера.'));
  });
}
async function localSave(input) {
  const db=await openLocalDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('manual','readwrite');
    const storage=tx.objectStore('manual');
    const check=storage.get('current');
    let next;
    let message='Не удалось сохранить урок в браузере.';
    check.onsuccess=()=>{
      if(input.revision!==(check.result?.revision ?? 'initial')) {
        message='Мануал изменён в другой вкладке. Скопируй правки и обнови страницу.'; tx.abort(); return;
      }
      next={revision:crypto.randomUUID(),lessons:input.lessons};
      storage.put(next,'current');
    };
    tx.oncomplete=()=>resolve(next);
    tx.onerror=tx.onabort=()=>reject(new Error(message));
  });
}
async function localApi(url,opts) {
  if(url!=='/api/manual') throw Error('Эта операция недоступна офлайн.');
  if(opts?.method==='PUT') return localSave(JSON.parse(opts.body));
  const data=await localGet('manual','current') ?? {revision:'initial',lessons:structuredClone(LOCAL_SEED)};
  const keys=new Set(data.lessons.flatMap((l)=>l.steps.map((s)=>s.media?.key).filter(Boolean)));
  await Promise.all([...keys].map(async (key)=>{
    if (!localMediaUrls.has(key)) {
      const blob=await localGet('media',key);
      if (blob instanceof Blob) localMediaUrls.set(key,URL.createObjectURL(blob));
    }
  }));
  return {...data,canEdit:true};
}
async function upload(file,step) {
  if (busy) return;
  if (file.size < 1 || file.size > maxMedia) {
    status('Выбери непустой файл размером до 60 МиБ.',true);return;
  }
  const inferred={mp4:'video/mp4',webm:'video/webm',gif:'image/gif',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
  const ext=file.name.split('.').at(-1).toLowerCase();
  const type=inferred[ext];
  if (!type) {status('Этот формат не поддерживается.',true);return;}
  setBusy(true);status('Сохраняю файл в браузере…',false,true);
  try {
    const key=crypto.randomUUID()+'.'+ext;
    const blob=file.slice(0,file.size,type);
    await localPut('media',key,blob);
    localMediaUrls.set(key,URL.createObjectURL(blob));
    step.media={key,type,name:file.name.slice(0,120),caption:step.caption};
    setBusy(false);render();
    status('Файл готов. Сохрани урок, чтобы прикрепить его к шагу.');
  } catch(e) {setBusy(false);status(e.message,true);}
}
