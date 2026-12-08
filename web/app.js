
'use strict';
const q = (s) => document.querySelector(s);
const create = (tag, cls, txt) => {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (txt !== undefined) x.textContent = txt;
  return x;
};
function button(txt, action, cls = 'button') {
  const b = create('button', cls, txt);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
function link(text, href, cls) { const a = create('a', cls, text); a.href = href; return a; }
const main = q('#main'), nav = q('#lessons'), actions = q('#actions'), notice = q('#notice');
const sections = {basics:'Первые шаги', advanced:'Продвинутая работа'};
const maxMedia = 60 * 1024 * 1024;
let manual, canEdit = false, draft = null, busy = false, lastRoute = '';
let statusTimer, selectedStep = 0, selectionLesson = '';
const openGroups = new Map(Object.keys(sections).map((id)=>[id,true]));
const home = () => '#/';
const lessonUrl = (id) => '#/lesson/' + id;
const getLesson = () => manual.lessons.find((item) => location.hash.split('/')[2] === item.id);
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
function renderNav() {
  nav.replaceChildren();
  const current = getLesson();
  const index = link('Оглавление', home(), 'nav-link');
  if (!current) index.setAttribute('aria-current', 'page');
  nav.append(index);
  for (const [id,label] of Object.entries(sections)) {
    const part = create('details','nav-group');
    part.open = current?.section === id || openGroups.get(id);
    part.addEventListener('toggle',()=>openGroups.set(id,part.open));
    part.append(create('summary','nav-label',label));
    const ul = create('ul');
    for (const lesson of manual.lessons.filter((x) => x.section === id)) {
      const row = create('li');
      const a = link(lesson.title,lessonUrl(lesson.id),'nav-link');
      if (current?.id === lesson.id) a.setAttribute('aria-current','page');
      row.append(a);
      ul.append(row);
    }
    part.append(ul);
    nav.append(part);
  }
  nav.hidden = false;
}
function heading(label, title, lead) {
  const head = create('header','chapter-head');
  head.append(create('p','eyebrow',label),create('h1',null,title));
  if (lead) head.append(create('p','lead',lead));
  return head;
}
function showHome() {
  main.append(heading('Редактор уровней', 'Мануал BAKH', 'Начни с первого объекта и проверь его в превью. Затем переходи к ключам, композициям и выражениям.'));
  for (const [id,label] of Object.entries(sections)) {
    const group = create('section','catalog-section');
    const title = create('h2',null,label);
    group.append(title);
    if (id === 'advanced') group.append(create('p','muted','Открывай по мере необходимости: эти приёмы можно применять в любом уровне.'));
    const list = create(id === 'basics' ? 'ol' : 'ul','catalog');
    for (const [index,lesson] of manual.lessons.filter((x)=>x.section===id).entries()) {
      const li = create('li');
      const a = link('',lessonUrl(lesson.id),'catalog-row');
      const copy = create('div');
      if (id === 'basics') {
        const step = create('span','num',String(index+1).padStart(2,'0'));
        step.setAttribute('aria-hidden','true');
        a.append(step);
      }
      copy.append(create('h3',null,lesson.title),create('p','muted',lesson.intro));
      const count = create('span','step-count',lesson.steps.length + ' ' + pluralSteps(lesson.steps.length));
      a.append(copy,count);
      li.append(a); list.append(li);
    }
    group.append(list); main.append(group);
  }
}
function pluralSteps(n) {
  return n%100>=11 && n%100<=14 ? 'шагов' : n%10===1 ? 'шаг' : [2,3,4].includes(n%10) ? 'шага' : 'шагов';
}
function mediaBlock(m, title) {
  const isVideo = m.type.startsWith('video/');
  const figure = create('figure','media');
  const media = create(isVideo?'video':'img');
  const src = '/media/' + m.key;
  if (isVideo) {
    media.controls = true; media.playsInline = true; media.preload = 'metadata';
    media.setAttribute('aria-label',m.caption || title);
  } else {
    media.loading = 'lazy'; media.decoding = 'async'; media.alt = m.caption || title;
  }
  media.src = src;
  figure.append(media);
  if (m.caption) figure.append(create('figcaption',null,m.caption));
  media.addEventListener('error',()=>figure.append(link('Открыть файл отдельно',src,'media-link')), { once:true });
  return figure;
}
function showLesson(lesson) {
  main.append(link('Все уроки',home(),'back'),heading(sections[lesson.section],lesson.title,lesson.intro));
  const order = create('ol','steps');
  lesson.steps.forEach((s,i)=>{
    const row = create('li','step');
    row.id = 'step-' + i;
    row.tabIndex = -1;
    const number = create('span','num',String(i+1).padStart(2,'0'));
    number.setAttribute('aria-hidden','true');
    const content = create('div','step-copy');
    content.append(create('h2',null,s.title),create('p','step-text',s.body));
    if (s.media) content.append(mediaBlock(s.media,s.title));
    row.append(number,content); order.append(row);
  });
  main.append(order);
  const local = manual.lessons.filter((x)=>x.section===lesson.section);
  const next = local[local.findIndex((x)=>x.id===lesson.id)+1];
  if (next) main.append(link('Следующий урок: ' + next.title,lessonUrl(next.id),'button next'));
}
function begin(lesson) {
  draft = lesson ? structuredClone(lesson) : {
    id: 'lesson-' + crypto.randomUUID(), section:'basics', title:'', intro:'',
    steps:[{title:'',body:'',media:null,caption:''}]
  };
  draft.steps.forEach((s)=>{ s.caption = s.media?.caption || ''; });
  if (!lesson && getLesson()?.section === 'advanced') draft.section = 'advanced';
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
function showEditor() {
  main.append(heading('Режим автора',draft.title || 'Новый урок','Заполни текст шагов. В каждый шаг можно загрузить видео, GIF или скриншот.'));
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
      card.append(mediaBlock({...s.media,caption:s.caption},s.title || 'Медиа шага'));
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
    else render();
    status('Урок сохранён.');
  } catch(e) {setBusy(false);status(e.message,true,true);}
}
function renderPanels(lesson) {
  const panel=q('#inspector-body');
  const tracks=q('#timeline-body');
  const timeline=q('#timeline');
  const meta=q('#step-status');
  const label=q('#timeline-label');
  const scene=q('#scene-label');
  panel.replaceChildren();
  tracks.replaceChildren();
  q('.layout').classList.toggle('editing',!!draft);
  scene.textContent=draft ? 'режим автора' : lesson ? sections[lesson.section] : 'BAKH / мануал';
  timeline.hidden=!!draft;
  if (draft) {
    panel.append(create('h2','inspector-line','Режим автора'));
    panel.append(create('p','inspector-note','Добавляй текст и медиа в панели урока. После загрузки нажми «Сохранить урок».'));
    meta.textContent='редактирование';
    return;
  }
  if (!lesson) {
    selectionLesson='';
    selectedStep=0;
    label.textContent='порядок уроков';
    meta.textContent=manual.lessons.length + ' · уроков в мануале';
    panel.append(create('h2','inspector-line','Мануал редактора'));
    for (const [id,name] of Object.entries(sections)) {
      const row=create('div','inspector-data');
      row.append(create('span',null,name),create('span','inspector-value',String(manual.lessons.filter(x=>x.section===id).length)));
      panel.append(row);
    }
    const note=create('p','inspector-note','Выбери урок в содержании или на таймлайне. Внутри урока здесь будут его шаги.');
    panel.append(note);
    for(const [id,name] of Object.entries(sections)) {
      const items=manual.lessons.filter(x=>x.section===id);
      if (!items.length) continue;
      const line=create('div','track');
      const short=id==='basics'?'Старт':'Приёмы';
      const rowName=create('div','track-name',short);
      rowName.title=name;
      const lane=create('div','lane');
      for(const [index,item] of items.entries()) {
        const a=link(item.title,lessonUrl(item.id),'clip');
        a.prepend(create('span','clip-number',String(index+1).padStart(2,'0')));
        lane.append(a);
      }
      line.append(rowName,lane);
      tracks.append(line);
    }
    return;
  }
  if (selectionLesson!==lesson.id) selectedStep=0;
  selectionLesson=lesson.id;
  selectedStep=Math.min(selectedStep,lesson.steps.length-1);
  panel.append(create('h2','inspector-line','Шаги урока'));
  const detail=create('div','inspector-data');
  detail.append(create('span',null,'Тип'),create('span','inspector-value','Урок'));
  panel.append(detail);
  label.textContent='порядок шагов';
  const ruler=create('div','track ruler');
  const lane=create('div','lane');
  const line=create('div','track');
  const clips=create('div','lane');
  const inspectorButtons=[],ticks=[],clipButtons=[];
  const setStep=(index)=>{
    selectedStep=index;
    [inspectorButtons,ticks,clipButtons].forEach((list)=>list.forEach((b,i)=>{
      if(i===index)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');
    }));
    main.querySelectorAll('.step').forEach((row,i)=>row.classList.toggle('current',i===index));
    meta.textContent='шаг ' + (index+1) + ' / ' + lesson.steps.length;
  };
  const openStep=(i)=>{
    setStep(i);
    const target=q('#step-'+i);
    if (!target) return;
    if (window.matchMedia('(min-width: 930px)').matches) {
      main.scrollTop += target.getBoundingClientRect().top - main.getBoundingClientRect().top - 12;
    } else {
      target.scrollIntoView({block:'start'});
    }
    target.focus({preventScroll:true});
  };
  lesson.steps.forEach((step,i)=>{
    const n=String(i+1).padStart(2,'0');
    const btn=button(step.title,()=>openStep(i),'inspector-step');
    btn.prepend(create('span','key-diamond'));
    btn.setAttribute('aria-label','Перейти к шагу '+(i+1)+': '+step.title);
    const tick=button(n,()=>openStep(i),'tick');
    tick.setAttribute('aria-label','Отметка шага '+(i+1));
    const clip=button(step.title,()=>openStep(i),'clip');
    clip.title=step.title;
    if (step.media) clip.append(create('span','media-mark',step.media.type.startsWith('video/')?'VIDEO':step.media.type==='image/gif'?'GIF':'IMG'));
    inspectorButtons.push(btn);ticks.push(tick);clipButtons.push(clip);
    panel.append(btn);lane.append(tick);clips.append(clip);
  });
  const caption=create('div','track-name','шаг');
  const rowName=create('div','track-name','Урок');
  ruler.append(caption,lane);line.append(rowName,clips);
  tracks.append(ruler,line);
  lane.addEventListener('scroll',()=>{if(clips.scrollLeft!==lane.scrollLeft) clips.scrollLeft=lane.scrollLeft;}, {passive:true});
  clips.addEventListener('scroll',()=>{if(lane.scrollLeft!==clips.scrollLeft) lane.scrollLeft=clips.scrollLeft;}, {passive:true});
  setStep(selectedStep);
}
function render() {
  main.replaceChildren(); actions.replaceChildren();
  renderNav();
  const current=getLesson();
  if (draft) {showEditor();renderPanels(current);return;}
  if (canEdit) {
    if (current) actions.append(button('Редактировать',()=>begin(current)));
    actions.append(button('+ Новый урок',()=>begin(null),'button primary'));
  }
  if (current) showLesson(current); else showHome();
  renderPanels(current);
  main.scrollTop=0;
}
function navigate() {
  if (!manual) return;
  if (draft && (busy || !confirm('Покинуть урок без сохранения?'))) {
    history.replaceState(null,'',lastRoute || home()); return;
  }
  draft=null; lastRoute=location.hash; render();
  q('#toggle-menu').setAttribute('aria-expanded','false');
  q('#side').classList.remove('opened');
  main.focus({preventScroll:true}); window.scrollTo(0,0);
}
q('.skip').addEventListener('click', (e)=>{e.preventDefault();main.focus();main.scrollIntoView();});
q('#toggle-menu').addEventListener('click',(event)=>{
  const mode=q('#side').classList.toggle('opened'); event.currentTarget.setAttribute('aria-expanded',String(mode));
});
window.addEventListener('hashchange',navigate);
window.addEventListener('beforeunload',(e)=>{if(draft){e.preventDefault();e.returnValue='';}});
async function initialize() {
  try {
    const data=await api('/api/manual');
    manual={revision:data.revision,lessons:data.lessons}; canEdit=data.canEdit;
    lastRoute=location.hash; render();
  } catch(e) {
    main.replaceChildren(heading('Редактор уровней','Мануал BAKH','Не удалось загрузить уроки.'));
    main.append(button('Попробовать ещё раз',initialize));
  }
}
initialize();
