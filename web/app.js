
'use strict';
const actions = q('#actions'), notice = q('#notice');
function button(txt, action, cls = 'button') {
  const b = create('button', cls, txt);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
const maxMedia = 60 * 1024 * 1024;
let manual, canEdit = false, draft = null, busy = false, lastRoute = '';
let statusTimer;
const getLesson = () => findLesson(manual.lessons);
const mediaUrl = (key) => '/media/' + key;
function status(text, asError = false, persistent = false) {
  clearTimeout(statusTimer);
  notice.textContent = text;
  notice.classList.toggle('error', asError);
  notice.hidden = !text;
  if (text && !persistent) statusTimer = setTimeout(() => { notice.hidden = true; }, 4800);
}
async function api(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Не удалось выполнить запрос (' + res.status + ').');
  }
  return res.json();
}
function begin(lesson) {
  draft = lesson ? structuredClone(lesson) : {
    id: 'lesson-' + crypto.randomUUID(), section:'basics', title:'', intro:'',
    steps:[{title:'',body:'',media:null,caption:''}]
  };
  draft.steps.forEach((s)=>{ s.caption = s.media?.caption || ''; });
  render();
  q('#lesson-title')?.focus();
}
function field(name, value, onInput, spec = {}) {
  const label = create('label','field');
  const control = create(spec.multi ? 'textarea' : 'input');
  control.value = value || '';
  if (spec.id) control.id = spec.id;
  if (spec.max) control.maxLength = spec.max;
  control.placeholder = spec.placeholder || '';
  control.required = !!spec.required;
  if (spec.multi) control.rows = 3;
  control.addEventListener('input',()=>onInput(control.value));
  label.append(create('span','field-label',name),control);
  return label;
}
function showEditor(current) {
  main.append(heading(current ? 'Редактирование урока' : 'Новый урок','К каждому шагу можно прикрепить видео или изображение.'));
  const form = create('form','author');
  const top = create('div','editor-top');
  top.append(field('Название урока',draft.title,(v)=>{draft.title=v;},{required:true,id:'lesson-title',max:100}));
  const lbl = create('label','field');
  const select = create('select');
  for (const [id,title] of Object.entries(sections)) {
    const op = create('option',null,title); op.value=id; select.append(op);
  }
  select.value=draft.section;
  select.addEventListener('change',()=>{draft.section=select.value;});
  lbl.append(create('span','field-label','Раздел'),select);
  top.append(lbl); form.append(top);
  form.append(field('Краткое описание',draft.intro,(v)=>{draft.intro=v;},{max:360,placeholder:'Что получится в конце урока?'}));
  draft.steps.forEach((s,i)=>{
    const card = create('fieldset','step-editor'); card.append(create('legend',null,'Шаг ' + (i+1)));
    card.append(field('Заголовок',s.title,(v)=>{s.title=v;},{required:true,max:120}));
    card.append(field('Что делать',s.body,(v)=>{s.body=v;},{multi:true,required:true,max:10000}));
    const tools = create('div','inline-actions');
    const picker = create('label','button file-button','Загрузить файл');
    const input = create('input');
    input.type='file'; input.accept='video/mp4,video/webm,image/gif,image/png,image/jpeg,image/webp,.mp4,.webm,.gif,.png,.jpg,.jpeg,.webp';
    input.setAttribute('aria-label','Загрузить видео или изображение для шага ' + (i+1));
    input.addEventListener('change',()=>{ if (input.files[0]) upload(input.files[0],s); });
    picker.append(input); tools.append(picker);
    if (s.media) tools.append(button('Убрать файл',()=>{s.media=null;render();},'button subtle'));
    card.append(tools);
    card.append(create('p','hint',s.media ? (s.media.name || 'Медиа готово') : 'MP4, WebM, GIF, PNG, JPG или WebP. До 60 МиБ на файл.'));
    if (s.media) {
      card.append(field('Подпись к файлу',s.caption,(v)=>{s.caption=v;},{max:280}));
      card.append(mediaBlock({...s.media,caption:s.caption},s.title || 'Медиа шага',mediaUrl(s.media.key)));
    }
    if (draft.steps.length > 1) {
      const order = create('div','inline-actions');
      const move = (offset) => {
        [draft.steps[i],draft.steps[i+offset]]=[draft.steps[i+offset],draft.steps[i]];
        render(); main.querySelectorAll('fieldset')[i+offset]?.querySelector('input')?.focus();
      };
      if (i > 0) order.append(button('Выше',()=>move(-1),'button subtle'));
      if (i < draft.steps.length-1) order.append(button('Ниже',()=>move(1),'button subtle'));
      order.append(button('Удалить шаг',()=>{draft.steps.splice(i,1);render();},'button subtle danger'));
      card.append(order);
    }
    form.append(card);
  });
  if (draft.steps.length < 30) form.append(button('+ Добавить шаг',()=>{
    draft.steps.push({title:'',body:'',media:null,caption:''}); render();
    main.querySelector('fieldset:last-of-type input')?.focus();
  }));
  const footer = create('div','edit-footer');
  const save = create('button','button primary','Сохранить урок');
  save.type='submit'; footer.append(save,button('Отмена',()=>{
    if (!confirm('Отменить правки в этом уроке?')) return;
    draft=null; render();
    actions.querySelector('button')?.focus();
  },'button subtle'));
  form.append(footer);
  form.addEventListener('submit',(e)=>{e.preventDefault();saveLesson();});
  main.append(form);
}
function setBusy(next) {
  busy=next;
  main.querySelectorAll('form button,form input,form select,form textarea').forEach((el)=>{el.disabled=next;});
}
function upload(file, step) {
  if (busy) return;
  if (file.size < 1 || file.size > maxMedia) {
    status('Выбери непустой файл размером до 60 МиБ.',true);return;
  }
  const inferred = {mp4:'video/mp4',webm:'video/webm',gif:'image/gif',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
  const type = inferred[file.name.split('.').at(-1).toLowerCase()];
  if (!type) {status('Этот формат не поддерживается.',true);return;}
  setBusy(true);
  status('Загрузка файла…',false,true);
  const xhr = new XMLHttpRequest();
  xhr.open('POST','/api/media');
  xhr.responseType='json';
  xhr.setRequestHeader('Content-Type',type);
  xhr.setRequestHeader('X-Manual-Edit','1');
  xhr.upload.addEventListener('progress',(e)=>{
    if (e.lengthComputable) status('Загрузка: ' + Math.round(100*e.loaded/e.total) + '%',false,true);
  });
  xhr.onload = () => {
    setBusy(false);
    if (xhr.status===201 && xhr.response?.key) {
      step.media={...xhr.response,name:file.name.slice(0,120),caption:step.caption};
      render(); status('Файл загружен. Сохрани урок, чтобы прикрепить его к шагу.');
    } else {
      status(xhr.response?.error || 'Файл не загрузился. Попробуй ещё раз.',true);
    }
  };
  xhr.onerror = () => {setBusy(false);status('Загрузка прервалась. Попробуй ещё раз.',true);};
  xhr.send(file);
}
async function saveLesson() {
  if (busy) return;
  const item={id:draft.id, title:draft.title, intro:draft.intro, section:draft.section,steps:draft.steps.map((s)=>({
    title:s.title,body:s.body,media:s.media ? {...s.media,caption:s.caption} : null
  }))};
  const lessons=manual.lessons.slice();
  const index=lessons.findIndex((x)=>x.id===item.id);
  if (index >= 0) lessons[index]=item; else lessons.push(item);
  setBusy(true); status('Сохраняю урок…',false,true);
  try {
    manual=await api('/api/manual',{method:'PUT',headers:{'Content-Type':'application/json','X-Manual-Edit':'1'},body:JSON.stringify({revision:manual.revision,lessons})});
    draft=null; setBusy(false);
    if (location.hash!==lessonUrl(item.id)) location.hash=lessonUrl(item.id);
    else { render(); main.focus({preventScroll:true}); }
    status('Урок сохранён.');
  } catch(e) {setBusy(false);status(e.message,true,true);}
}
function render() {
  actions.replaceChildren();
  const current=getLesson();
  if (draft) {main.replaceChildren();showEditor(current);return;}
  if (canEdit) actions.append(current
    ? button('Редактировать',()=>begin(current))
    : button('+ Новый урок',()=>begin(null),'button primary'));
  renderReading(manual.lessons,current,mediaUrl);
}
function navigate() {
  if (!manual) return;
  if (draft && (busy || !confirm('Покинуть урок без сохранения?'))) {
    history.replaceState(null,'',lastRoute || home()); return;
  }
  draft=null; lastRoute=location.hash; render();
  main.focus({preventScroll:true});
}
window.addEventListener('hashchange',navigate);
window.addEventListener('beforeunload',(e)=>{if(draft){e.preventDefault();e.returnValue='';}});
async function initialize() {
  try {
    const data=await api('/api/manual');
    manual={revision:data.revision,lessons:data.lessons}; canEdit=data.canEdit;
    lastRoute=location.hash; render();
  } catch(e) {
    main.replaceChildren(heading('Мануал BAKH','Не удалось загрузить уроки.'));
    main.append(button('Попробовать ещё раз',initialize));
  }
}
initialize();
