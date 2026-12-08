
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
const fileTypes = {
  '/':['web/index.html','text/html; charset=utf-8'],
  '/app.js':['web/app.js','text/javascript; charset=utf-8'],
  '/site.css':['web/site.css','text/css; charset=utf-8'],
  '/mark.svg':['web/mark.svg','image/svg+xml']
};
const files={};
for(const [url,[path,mime]] of Object.entries(fileTypes)) files[url]=[mime,await readFile(path,'utf8')];
const seed=JSON.parse(await readFile('web/seed.json','utf8'));
await mkdir('dist/server',{recursive:true});
await mkdir('dist/.openai',{recursive:true});
try { await copyFile('.openai/hosting.json','dist/.openai/hosting.json'); }
catch(err) { if(err.code!=='ENOENT') throw err; }
await writeFile('dist/server/index.js','const FILES='+JSON.stringify(files)+';\nconst SEED='+JSON.stringify(seed)+';\n'+await readFile('worker/index.js','utf8'));
