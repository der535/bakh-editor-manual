async function writeProjectSnapshot(root,{sections,lessons},getBlob) {
  const content=await root.getDirectoryHandle('content');
  const catalog=await content.getFileHandle('manual.json');
  const docs=await root.getDirectoryHandle('docs');
  const assets=await docs.getDirectoryHandle('media',{create:true});
  const refs=new Set(lessons.flatMap(l=>l.steps.flatMap(s=>s.media?[s.media.key]:[])));
  const pending=[];
  let originalGifs;
  for (const key of refs) {
    if (!/^[a-z0-9][a-z0-9-]{0,119}\.(mp4|webm|gif|png|jpg|webp)$/.test(key)) throw Error(tr('Недопустимое имя вложения: %1',key));
    const isGif=key.endsWith('.gif');
    const target=isGif ? (originalGifs ??= await content.getDirectoryHandle('media',{create:true})) : assets;
    if (await validExisting(target,key) || (isGif && await validExisting(assets,key))) continue;
    const blob=await getBlob(key);
    if (!(blob instanceof Blob) || !blob.size || blob.size>100*1024*1024) throw Error(tr('Не найдено подходящее вложение: %1',key));
    pending.push([target,key,blob]);
  }
  async function validExisting(dir,key) {
    try {
      const file=await (await dir.getFileHandle(key)).getFile();
      return file.size>0 && file.size<=100*1024*1024;
    } catch(error) { if(error.name!=='NotFoundError') throw error; return false; }
  }
  async function write(file,value) {
    const output=await file.createWritable();
    try { await output.write(value); await output.close(); }
    catch (error) { await output.abort().catch(()=>{}); throw error; }
  }
  for(const [target,key,blob] of pending) await write(await target.getFileHandle(key,{create:true}),blob);
  // The saved catalog contains only current lessons, not browser revisions or Undo drafts.
  await write(catalog,JSON.stringify({sections,lessons},null,2)+'\n');
}
async function exportForSite() {
  if (busy) return;
  if (!globalThis.showDirectoryPicker) {status(tr('Для экспорта открой редактор в Chrome или Edge.'),true);return;}
  setBusy(true);
  try {
    const root=await showDirectoryPicker({mode:'readwrite',id:'bakh-manual-project'});
    status(tr('Экспортирую уроки и вложения…'),false,true);
    await writeProjectSnapshot(root,manual,localMediaBlob);
    status(tr('Готово. Выполни npm run build:manual, затем проверь изменения в Git.'));
  } catch(error) {
    if (error.name==='NotFoundError') status(tr('Выбери корневую папку репозитория BAKH Manual.'),true,true);
    else if (error.name!=='AbortError') status(error.message,true,true);
  } finally {setBusy(false);}
}
