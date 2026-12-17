import {mkdir,readFile,writeFile,stat,copyFile} from 'node:fs/promises';
const pagesOnly=process.argv.includes('--pages');
const offlineOnly=process.argv.includes('--offline');
const html=await readFile('web/index.html','utf8');
const css=await readFile('web/site.css','utf8');
const markUrl='data:image/png;base64,'+await readFile('web/mark.png','base64');
const seed=JSON.parse(await readFile('content/manual.json','utf8'));
const mediaKeys=[...new Set(seed.lessons.flatMap(l=>l.steps.flatMap(s=>s.media?[s.media.key]:[])))];
const originals=Object.create(null);
const publishedMedia=Object.create(null);
async function checkedAsset(path,{optional=false}={}){
  let file;
  try { file=await stat(path); }
  catch(error) { if(optional && error.code==='ENOENT') return false; throw error; }
  if(!file.isFile() || !file.size || file.size>100*1024*1024) throw Error('Пустое или слишком большое вложение: '+path);
  return true;
}
if(!offlineOnly) await mkdir('docs/media',{recursive:true});
for (const key of mediaKeys) {
  if (!/^[a-z0-9][a-z0-9-]{0,119}\.(mp4|webm|gif|png|jpg|webp)$/.test(key)) throw Error('Недопустимое имя вложения: '+key);
  const isGif=key.endsWith('.gif');
  const source='content/media/'+key;
  const legacy='docs/media/'+key;
  const original=isGif && await checkedAsset(source,{optional:true}) ? source : legacy;
  await checkedAsset(original);
  originals[key]=original;
  const webp=isGif ? key.slice(0,-4)+'.webp' : '';
  const published=webp && !mediaKeys.includes(webp) && await checkedAsset('docs/media/'+webp,{optional:true}) ? webp : key;
  publishedMedia[key]='media/'+published;
  // Newly authored animations work without additional tools; a checked WebP can be supplied later.
  if(!offlineOnly && published===key && original!==legacy) await copyFile(original,legacy);
}
const reader=await readFile('web/reader.js','utf8');
const locale=await readFile('web/locale.js','utf8');
const translations=JSON.parse(await readFile('content/manual.en.json','utf8'));
const dictionary=locale.match(/const uiEnglish = (\{[\s\S]*?\n\});/)[1];
const readerWords=Object.fromEntries(Object.entries(JSON.parse(dictionary)).filter(([key])=>reader.includes(key)||html.includes(key)));
const readerLocale=locale.replace(dictionary,()=>JSON.stringify(readerWords));
const dataSlot='__BAKH_PUBLIC_DATA__';
const jsonForHtml=(value)=>JSON.stringify(value).replaceAll('<','\\u003c');
const replace=(s,a,b)=>{
  const t=s.replace(a,()=>b);
  if(t===s) throw Error('Не найдена точка подключения: '+a);
  return t;
};
function shell(mediaPolicy){
  const csp="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; "+mediaPolicy;
  let markup=replace(html,'<link rel="icon" href="/mark.png" type="image/png">',
    '<meta http-equiv="Content-Security-Policy" content="'+csp+'">\n  <link rel="icon" href="'+markUrl+'" type="image/png">');
  markup=replace(markup,'src="/mark.png"','src="'+markUrl+'"');
  markup=replace(markup,'<link rel="stylesheet" href="/site.css">','<style>\n'+css+'\n</style>');
  markup=replace(markup,/^  <script src="\/(?:locale|reader|app)\.js" defer><\/script>\n/gm,'');
  return replace(markup,'</body>','<script type="application/json" id="manual-en">'+jsonForHtml(translations)+'</script>\n</body>');
}
function pack(markup,scripts){
  const packed=scripts.join('\n').replaceAll('</script','<\\/script');
  return replace(markup,'</body>','<script>\n'+packed+'\n</script>\n</body>');
}
function publishedTemplate(){
  let markup=shell("img-src 'self' file: data:; media-src 'self' file:;");
  markup=replace(markup,/^ +<div id="actions".*\n/m,'');
  markup=replace(markup,/^ +<div class="notice".*\n/m,'');
  markup=replace(markup,'для просмотра уроков и загрузки медиа.','для просмотра уроков.');
  markup=replace(markup,'</body>','<script type="application/json" id="published-data">'+dataSlot+'</script>\n</body>');
  // Both the starter site and browser exports run this reader without a write API.
  return pack(markup,[readerLocale,reader,`
const published=JSON.parse(q('#published-data').textContent);
const showPublished=()=>renderReading(published,findLesson(published.lessons),(key)=>published.media?.[key]);
showPublished();
window.addEventListener('bakh-language-change',()=>{
  const top=window.scrollY;
  showPublished();
  window.scrollTo(0,top);
});
window.addEventListener('hashchange',()=>{
  showPublished();
  main.focus({preventScroll:true});
});`]);
}
async function authorRuntime(){
  const offline=await readFile('scripts/offline-runtime.js','utf8');
  const projectExport=await readFile('scripts/project-export.js','utf8');
  const source=replace(await readFile('web/app.js','utf8'),
    'const maxMediaMiB = 60;', 'const maxMediaMiB = 100;');
  const app=replace(
    replace(
      replace(source,/async function api\(url, opts\) \{[\s\S]*?\n\}\nfunction begin\(/,
        'async function api(url, opts) { return localApi(url, opts); }\nfunction begin('),
      /function upload\(file, step\) \{[\s\S]*?\n\}\nasync function saveLesson\(/,
      'async function saveLesson('),
    "const mediaUrl = (key) => '/media/' + key;",
    'const mediaUrl = (key) => localMediaUrls.get(key) ?? localRepoMedia(key);'
  );
  const gifCore=await readFile('scripts/gif-trim.js','utf8');
  const gifEditor=await readFile('scripts/gif-editor.js','utf8');
  const videoEditor=await readFile('scripts/video-editor.js','utf8');
  const license=await readFile('scripts/vendor/gifenc-1.0.3.LICENSE.md','utf8');
  const encoder=(await readFile('scripts/vendor/gifenc-1.0.3.cjs','utf8')).replace(/^\/\/# sourceMappingURL=.*$/m,'');
  const bundled='/* gifenc 1.0.3 (mattdesl/gifenc)\n'+license+'*/\n'
    +'const gifenc = (()=>{ const exports = {};\n'+encoder+'\nreturn exports; })();';
  return [bundled,gifCore,gifEditor,videoEditor,offline,projectExport,app].join('\n');
}
if (!offlineOnly) {
  await mkdir('docs',{recursive:true});
  await writeFile('docs/index.html',replace(publishedTemplate(),dataSlot,jsonForHtml({...seed,media:publishedMedia})));
  await writeFile('docs/.nojekyll','');
  console.log('Готово: docs/index.html');
}
if (!pagesOnly) {
  const withStyles=replace(shell("img-src 'self' file: blob: data:; media-src 'self' file: blob:; connect-src 'self';"),'</style>',
    await readFile('scripts/gif-editor.css','utf8')+'\n</style>');
  const markup=replace(withStyles,
    '<title>BAKH · Мануал редактора</title>','<title>BAKH · Мануал редактора (офлайн)</title>');
  await writeFile('BAKH-Manual.html',pack(markup,[locale,reader,
    'const LOCAL_SEED = '+jsonForHtml(seed)+';',
    'const LOCAL_MEDIA = '+jsonForHtml(originals)+';',
    'const LOCAL_LESSON_COPYEDIT = '+jsonForHtml((await Promise.all(['2026-12-11','2026-12-17'].map(async date=>JSON.parse(await readFile('content/local-proofreading-'+date+'.json','utf8'))))).flat())+';',
    'const LOCAL_DASH_COPYEDIT = '+jsonForHtml(JSON.parse(await readFile('content/local-proofreading-no-em-dashes.json','utf8')))+';',
    await authorRuntime()
  ]));
  console.log('Готово: BAKH-Manual.html');
}
