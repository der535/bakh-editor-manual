import {mkdir,readFile,writeFile} from 'node:fs/promises';
const pages=process.argv.includes('--pages');
const html=await readFile('web/index.html','utf8');
const css=await readFile('web/site.css','utf8');
const markUrl='data:image/png;base64,'+await readFile('web/mark.png','base64');
const seed=JSON.parse(await readFile('web/seed.json','utf8'));
const reader=await readFile('web/reader.js','utf8');
const replace=(s,a,b)=>{
  const t=s.replace(a,()=>b);
  if(t===s) throw Error('Не найдена точка подключения: '+a);
  return t;
};
async function authorRuntime(){
  const offline=await readFile('scripts/offline-runtime.js','utf8');
  const source=await readFile('web/app.js','utf8');
  const app=replace(
    replace(
      replace(source,/async function api\(url, opts\) \{[\s\S]*?\n\}\nfunction begin\(/,
        'async function api(url, opts) { return localApi(url, opts); }\nfunction begin('),
      /function upload\(file, step\) \{[\s\S]*?\n\}\nasync function saveLesson\(/,
      'async function saveLesson('),
    "const mediaUrl = (key) => '/media/' + key;",
    'const mediaUrl = (key) => localMediaUrls.get(key);'
  );
  return offline+'\n'+app;
}
// Pages has no write API and never reads the local author's browser storage.
const publishedRuntime=`
const renderPublished=()=>renderReading(LOCAL_SEED,findLesson(LOCAL_SEED),()=>null);
renderPublished();
window.addEventListener('hashchange',()=>{
  renderPublished();
  main.focus({preventScroll:true});
});`;
const seedJs='const LOCAL_SEED = '+JSON.stringify(seed).replaceAll('<','\\u003c')+';';
const packed=[reader,seedJs,pages ? publishedRuntime : await authorRuntime()].join('\n').replaceAll('</script','<\\/script');
const csp="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "+(pages
  ? "img-src data:; form-action 'none'; base-uri 'none';"
  : 'img-src blob: data:; media-src blob:;');
let result=replace(html,'<link rel="icon" href="/mark.png" type="image/png">',
  '<meta http-equiv="Content-Security-Policy" content="'+csp+'">\n  <link rel="icon" href="'+markUrl+'" type="image/png">');
result=replace(result,'src="/mark.png"','src="'+markUrl+'"');
result=replace(result,'<link rel="stylesheet" href="/site.css">','<style>\n'+css+'\n</style>');
result=replace(result,/^  <script src="\/(?:reader|app)\.js" defer><\/script>\n/gm,'');
if(pages){
  result=replace(result,/^ +<div id="actions".*\n/m,'');
  result=replace(result,/^ +<div class="notice".*\n/m,'');
  result=replace(result,'для просмотра уроков и загрузки медиа.','для просмотра уроков.');
  await mkdir('docs',{recursive:true});
}else{
  result=replace(result,'<title>BAKH · Мануал редактора</title>','<title>BAKH · Мануал редактора (офлайн)</title>');
}
result=replace(result,'</body>','<script>\n'+packed+'\n</script>\n</body>');
const path=pages ? 'docs/index.html' : 'BAKH-Manual.html';
await writeFile(path,result);
console.log('Готово: '+path);
