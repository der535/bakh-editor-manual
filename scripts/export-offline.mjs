
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const html=await readFile('web/index.html','utf8');
const css=await readFile('web/site.css','utf8');
const mark=await readFile('web/mark.svg','utf8');
const seed=JSON.parse(await readFile('web/seed.json','utf8'));
const offline=await readFile('scripts/offline-runtime.js','utf8');
const oldApp=await readFile('web/app.js','utf8');
const replace=(s,a,b)=>{
  const t=s.replace(a,b);
  if(t===s) throw Error('Не найдена точка подключения: '+a);
  return t;
};
const app=replace(
  replace(
    replace(oldApp,/async function api\(url, opts\) \{[\s\S]*?\n\}\nfunction renderNav\(/,
      'async function api(url, opts) { return localApi(url, opts); }\nfunction renderNav('),
    /function upload\(file, step\) \{[\s\S]*?\n\}\nasync function saveLesson\(/,
    'async function saveLesson('),
  "const src = '/media/' + m.key;",
  "const src = localMediaUrls.get(m.key);\n  if (!src) return create('p','hint','Файл не найден в локальном хранилище.');"
);
const packed=(
  'const LOCAL_SEED = '+JSON.stringify(seed).replaceAll('<','\\u003c')+';\n'+offline+'\n'+app
).replaceAll('</script','<\\/script');
let result=replace(html,'<link rel="icon" href="/mark.svg" type="image/svg+xml">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \u0027none\u0027; script-src \u0027unsafe-inline\u0027; style-src \u0027unsafe-inline\u0027; img-src blob: data:; media-src blob:;">\n  <link rel="icon" href="data:image/svg+xml,'+encodeURIComponent(mark)+'">');
result=replace(result,'<link rel="stylesheet" href="/site.css">','<style>\n'+css+'\n</style>');
result=replace(result,'<script src="/app.js" defer></script>','<!-- Не требует сервера или подключения к интернету. -->');
result=replace(result,'<span class="brand-label">Мануал</span>','<span class="brand-label">Мануал · локально</span>');
result=replace(result,'◆ BAKH editor manual','◆ BAKH editor manual / OFFLINE');
result=replace(result,'</body>','<script>\n'+packed+'\n</script>\n</body>');
await writeFile('BAKH-Manual.html',result);
console.log('Готово: BAKH-Manual.html');
