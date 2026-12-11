
'use strict';
const actions = q('#actions'), notice = q('#notice');
function button(txt, action, cls = 'button') {
  const b = create('button', cls, txt);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
const maxMediaMiB = 60;
const maxMedia = maxMediaMiB * 1024 * 1024;
let manual, canEdit = false, draft = null, blockDraft = null, busy = false, lastRoute = '';
let statusTimer, catalogDrag, dropMarker, savedLessonDraft;
const historyLimit = 20;
let editHistory = {undo:[],redo:[]};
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
  if (busy || !manual.sections.length) return;
  draft = lesson ? structuredClone(lesson) : {
    id: 'lesson-' + crypto.randomUUID(), section:manual.sections[0].id, title:'', intro:'',
    steps:[{title:'',body:'',media:null,caption:''}]
  };
  draft.beforeId=lesson ? nextLessonId(lesson) : '';
  draft.steps.forEach((s)=>{ s.caption = s.media?.caption || ''; });
  savedLessonDraft=lesson ? JSON.stringify(draft) : '';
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
  if (spec.multi) control.rows = spec.rows ?? 3;
  control.addEventListener('input',()=>onInput(control.value));
  label.append(create('span','field-label',name),control);
  return label;
}
function showEditor(current) {
  main.append(heading(current ? 'Редактирование урока' : 'Новый урок',null,'Редактор курса'));
  const form = create('form','author lesson-author');
  form.id='lesson-editor';
  const settings = create('section','lesson-settings');
  const settingsTitle = create('h2',null,'Настройки урока');
  settingsTitle.id='lesson-settings-heading';
  settings.setAttribute('aria-labelledby',settingsTitle.id);
  const settingsGrid = create('div','lesson-settings-grid');
  const details = create('div','lesson-fields');
  details.append(
    field('Название урока',draft.title,(v)=>{draft.title=v;},{required:true,id:'lesson-title',max:100}),
    field('Краткое описание',draft.intro,(v)=>{draft.intro=v;},{max:360,placeholder:'Что получится в конце урока?'})
  );
  const lbl = create('label','field');
  const select = create('select');
  for (const {id,title} of manual.sections) {
    const op = create('option',null,title); op.value=id; select.append(op);
  }
  select.value=draft.section;
  lbl.append(create('span','field-label','Блок'),select);
  const position=create('select');
  position.id='lesson-position';
  const positionLabel=create('label','field');
  positionLabel.append(create('span','field-label','Место в блоке'),position);
  const fillPositions=()=>{
    position.replaceChildren();
    for (const lesson of manual.lessons) {
      if (lesson.section!==draft.section || lesson.id===draft.id) continue;
      const op=create('option',null,'Перед «'+lesson.title+'»');op.value=lesson.id;position.append(op);
    }
    const last=create('option',null,'В конце блока');last.value='';position.append(last);
    position.value=draft.beforeId;
  };
  select.addEventListener('change',()=>{
    draft.section=select.value;
    const saved=getLesson();
    draft.beforeId=saved?.section===select.value ? nextLessonId(saved) : '';
    fillPositions();
  });
  position.addEventListener('change',()=>{draft.beforeId=position.value;});
  fillPositions();
  const placement = create('div','lesson-fields');
  placement.append(lbl,positionLabel);
  settingsGrid.append(details,placement);
  settings.append(settingsTitle,settingsGrid);

  const steps = create('section','lesson-steps');
  const stepsTitle = create('h2',null,'Шаги урока');
  stepsTitle.id='lesson-steps-heading';
  steps.setAttribute('aria-labelledby',stepsTitle.id);
  const stepsHead = create('header');
  stepsHead.append(stepsTitle,create('p','hint','К каждому шагу можно прикрепить видео или изображение.'));
  const stepList = create('div','step-editor-list');
  steps.append(stepsHead,stepList);
  draft.steps.forEach((s,i)=>{
    const card = create('article','step-editor');
    const number = i+1;
    const stepHeading = create('h3','step-heading');
    stepHeading.id='edit-step-'+number;
    stepHeading.append(create('span',null,'Шаг'),' ',create('span','step-number',String(number).padStart(2,'0')));
    card.setAttribute('aria-labelledby',stepHeading.id);
    const copy = create('div','step-copy');
    copy.append(
      field('Заголовок',s.title,(v)=>{s.title=v;},{multi:true,rows:2,required:true,id:'step-title-'+number,max:120}),
      field('Что делать',s.body,(v)=>{s.body=v;},{multi:true,required:true,max:10000})
    );
    const attachment = create('section','step-attachment');
    const tools = create('div','inline-actions');
    const picker = create('label','button file-button',s.media ? 'Заменить файл' : 'Загрузить файл');
    const input = create('input');
    input.type='file'; input.accept='video/mp4,video/webm,image/gif,image/png,image/jpeg,image/webp,.mp4,.webm,.gif,.png,.jpg,.jpeg,.webp';
    input.setAttribute('aria-label',(s.media ? 'Заменить' : 'Загрузить')+' видео или изображение для шага '+number);
    input.addEventListener('change',()=>{ if (input.files[0]) upload(input.files[0],s); });
    picker.append(input); tools.append(picker);
    if (s.media?.type==='image/gif' && typeof openGifTrim==='function') {
      tools.append(button('Обрезать GIF',(e)=>openGifTrim(s,e.currentTarget),'button gif-trim-trigger'));
    }
    if (s.media?.type.startsWith('video/') && typeof openVideoEditor==='function') {
      tools.append(button('Редактировать видео',(e)=>openVideoEditor(s,e.currentTarget),'button video-editor-trigger'));
    }
    if (s.media) tools.append(button('Убрать файл',()=>{s.media=null;render();},'button subtle'));
    attachment.append(create('h4',null,'Вложение'),tools,
      create('p','hint',s.media ? (s.media.name || 'Медиа готово') : 'MP4, WebM, GIF, PNG, JPG или WebP. До '+maxMediaMiB+'\u00a0МиБ на файл.'));
    if (s.media) {
      attachment.append(field('Подпись к файлу',s.caption,(v)=>{s.caption=v;},{max:280}),
        mediaBlock({...s.media,caption:s.caption},s.title || 'Медиа шага',mediaUrl(s.media.key)));
    }
    card.append(stepHeading,copy,attachment);
    if (draft.steps.length > 1) {
      const order = create('div','inline-actions step-order');
      const move = (offset) => {
        [draft.steps[i],draft.steps[i+offset]]=[draft.steps[i+offset],draft.steps[i]];
        render(); q('#step-title-'+(number+offset))?.focus();
      };
      if (i > 0) order.append(button('Выше',()=>move(-1),'button subtle'));
      if (i < draft.steps.length-1) order.append(button('Ниже',()=>move(1),'button subtle'));
      order.append(button('Удалить шаг',()=>{draft.steps.splice(i,1);render();},'button subtle danger'));
      card.append(order);
    }
    stepList.append(card);
  });
  if (draft.steps.length < 30) steps.append(button('+ Добавить шаг',()=>{
    draft.steps.push({title:'',body:'',media:null,caption:''}); render();
    q('#step-title-'+draft.steps.length)?.focus();
  }));
  const saveChanges = () => {
    const save=create('button','button primary','Сохранить изменения');
    save.type='submit';
    return save;
  };
  const headerSave=saveChanges();
  headerSave.setAttribute('form',form.id);
  actions.append(headerSave);
  const close=create('button','button','Сохранить и закрыть');
  close.type='submit';
  const footer = create('footer','edit-footer');
  footer.append(button('Отмена',()=>{
    if (hasUnsavedLesson() && !confirm('Отменить несохранённые правки в этом уроке?')) return;
    draft=null; render();
    actions.querySelector('button')?.focus();
  },'button subtle'),close,saveChanges());
  form.append(settings,steps,footer);
  form.addEventListener('submit',async (e)=>{
    e.preventDefault();
    const focused=document.activeElement;
    await saveLesson(e.submitter===close);
    if (draft && document.activeElement===document.body) focused?.focus({preventScroll:true});
  });
  main.append(form);
}
function beginBlock(section) {
  if (busy) return;
  if (!section && manual.sections.length>=60) {status('Можно создать не больше 60 блоков.',true);return;}
  blockDraft=section ? {...section,beforeId:nextBlockId(section)} : {id:'block-'+crypto.randomUUID(),title:'',icon:null,beforeId:''};
  render();
  q('#block-title').focus();
}
async function loadBlockIcon(file) {
  if (busy) return;
  if (!/\.(png|jpe?g|webp)$/i.test(file.name) || file.size<1 || file.size>1024*1024) {
    status('Выбери PNG, JPG или WebP размером до 1 МиБ.',true);return;
  }
  setBusy(true);
  let image;
  try {
    image=await createImageBitmap(file);
    // Store a small raster image, not a URL or the original upload.
    const canvas=create('canvas');
    canvas.width=canvas.height=64;
    const scale=Math.min(64/image.width,64/image.height);
    const width=image.width*scale, height=image.height*scale;
    canvas.getContext('2d').drawImage(image,(64-width)/2,(64-height)/2,width,height);
    blockDraft.icon=canvas.toDataURL('image/png');
    render(); q('#block-icon').focus(); status('');
  } catch {status('Не удалось открыть изображение. Попробуй другой файл.',true);}
  finally {image?.close();setBusy(false);}
}
function showBlockEditor() {
  const existing=manual.sections.find((s)=>s.id===blockDraft.id);
  main.append(heading(existing ? 'Редактирование блока' : 'Новый блок'));
  const form=create('form','author');
  form.append(field('Название блока',blockDraft.title,(v)=>{blockDraft.title=v;},{required:true,id:'block-title',max:100}));
  const position=create('select');
  position.id='block-position';
  for (const section of manual.sections) {
    if (section.id===blockDraft.id) continue;
    const option=create('option',null,'Перед «'+section.title+'»');option.value=section.id;position.append(option);
  }
  const last=create('option',null,'В конце каталога');last.value='';position.append(last);
  position.value=blockDraft.beforeId;
  position.addEventListener('change',()=>{blockDraft.beforeId=position.value;});
  const label=create('label','field');label.append(create('span','field-label','Место в каталоге'),position);form.append(label);
  const tools=create('div','inline-actions');
  if (blockDraft.icon) tools.append(sectionIcon(blockDraft.icon));
  const picker=create('label','button file-button',blockDraft.icon ? 'Заменить иконку' : 'Загрузить иконку');
  const input=create('input');
  input.id='block-icon'; input.type='file'; input.accept='image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
  input.addEventListener('change',()=>{
    const file=input.files[0];
    input.value='';
    if (file) loadBlockIcon(file);
  });
  picker.append(input); tools.append(picker);
  if (blockDraft.icon) tools.append(button('Убрать иконку',()=>{blockDraft.icon=null;render();q('#block-icon').focus();},'button subtle'));
  form.append(tools,create('p','hint','Иконка необязательна. PNG, JPG или WebP до 1 МиБ.'));
  const footer=create('div','edit-footer');
  const save=create('button','button primary','Сохранить блок');
  save.type='submit'; footer.append(save,button('Отмена',()=>{blockDraft=null;render();main.focus();},'button subtle'));
  form.append(footer);
  form.addEventListener('submit',(e)=>{e.preventDefault();saveBlock();});
  main.append(form);
}
function setBusy(next) {
  busy=next;
  document.querySelectorAll('#actions button,#main button,#main form input,#main form select,#main form textarea').forEach((el)=>{
    el.disabled=next || (el.hasAttribute('data-needs-block') && !manual.sections.length);
  });
}
function hasUnsavedLesson() {
  return !!draft && (busy || JSON.stringify(draft)!==savedLessonDraft);
}
function upload(file, step) {
  if (busy) return;
  if (file.size < 1 || file.size > maxMedia) {
    status('Выбери непустой файл размером до '+maxMediaMiB+' МиБ.',true);return;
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
async function saveLesson(closeEditor) {
  if (busy) return;
  const snapshot=JSON.stringify(draft);
  const item={id:draft.id, title:draft.title, intro:draft.intro, section:draft.section,steps:draft.steps.map((s)=>({
    title:s.title,body:s.body,media:s.media ? {...s.media,caption:s.caption} : null
  }))};
  setBusy(true); status('Сохраняю урок…',false,true);
  try {
    if (snapshot!==savedLessonDraft) await saveCatalog(placeLesson(item,draft.beforeId));
    const route=lessonUrl(item.id);
    if (closeEditor) {
      draft=null;
      if (location.hash!==route) location.hash=route;
      else { render(); main.focus({preventScroll:true}); }
    } else {
      savedLessonDraft=snapshot;
      if (location.hash!==route) {
        // Give a new lesson its URL without firing hashchange and closing the form.
        history.pushState(null,'',route);
        lastRoute=location.hash;
        main.querySelector('h1').textContent='Редактирование урока';
      }
    }
    status('Урок сохранён.');
  } catch(e) {status(e.message,true,true);}
  finally {setBusy(false);}
}
function nextLessonId(item) {
  const index=manual.lessons.findIndex((lesson)=>lesson.id===item.id);
  return manual.lessons.slice(index+1).find((lesson)=>lesson.section===item.section)?.id ?? '';
}
function placeLesson(item,beforeId='') {
  const previous=manual.lessons.find((lesson)=>lesson.id===item.id);
  if (previous?.section===item.section && nextLessonId(previous)===beforeId) {
    return manual.lessons.map((lesson)=>lesson.id===item.id ? item : lesson);
  }
  const lessons=manual.lessons.filter((lesson)=>lesson.id!==item.id);
  const index=lessons.findIndex((lesson)=>lesson.section===item.section && lesson.id===beforeId);
  lessons.splice(index<0 ? lessons.length : index,0,item);
  return lessons;
}
const catalogSnapshot=({sections,lessons}=manual)=>({sections,lessons});
const remember=(stack,state)=>[...stack.slice(1-historyLimit),state];
async function writeCatalog(state,nextHistory) {
  const input={revision:manual.revision,...state};
  manual=typeof localSave==='function' ? await localSave({...input,history:nextHistory})
    : await api('/api/manual',{method:'PUT',headers:{'Content-Type':'application/json','X-Manual-Edit':'1'},body:JSON.stringify(input)});
  editHistory=nextHistory;
}
async function saveCatalog(lessons,sections=manual.sections) {
  const previous=catalogSnapshot();
  const next={sections,lessons};
  if (JSON.stringify(previous)===JSON.stringify(next)) return;
  await writeCatalog(next,{undo:remember(editHistory.undo,previous),redo:[]});
}
function refreshCatalog() {
  if (location.hash.startsWith('#/lesson/') && !getLesson()) location.hash=home();
  else {
    render(true);
    main.focus({preventScroll:true});
  }
}
async function changeHistory(direction) {
  if (!canEdit || busy || draft || blockDraft || !editHistory[direction].length) return;
  const other=direction==='undo' ? 'redo' : 'undo';
  const stack=editHistory[direction];
  setBusy(true);
  try {
    await writeCatalog(stack.at(-1),{
      [direction]:stack.slice(0,-1),
      [other]:remember(editHistory[other],catalogSnapshot())
    });
    setBusy(false);
    refreshCatalog();
    status(direction==='undo' ? 'Действие отменено.' : 'Действие повторено.');
  } catch(e) {setBusy(false);status(e.message,true,true);}
}
async function removeFromCatalog(lessons,sections,message) {
  setBusy(true);
  try {
    await saveCatalog(lessons,sections);
    draft=null; blockDraft=null;
    setBusy(false); refreshCatalog(); status(message);
  } catch(e) {setBusy(false);status(e.message,true,true);}
}
function deleteLesson(lesson) {
  if (busy || !confirm('Удалить урок «'+lesson.title+'»? Отмена: Ctrl+Z.')) return;
  return removeFromCatalog(manual.lessons.filter((item)=>item.id!==lesson.id),manual.sections,'Урок удалён. Отменить: Ctrl+Z.');
}
function deleteBlock(section) {
  const lessons=manual.lessons.filter((lesson)=>lesson.section!==section.id);
  const count=manual.lessons.length-lessons.length;
  const details=count ? ' В этом блоке будет удалено уроков: '+count+'.' : '';
  if (busy || !confirm('Удалить блок «'+section.title+'»?'+details+' Отмена: Ctrl+Z.')) return;
  return removeFromCatalog(lessons,manual.sections.filter((item)=>item.id!==section.id),'Блок удалён. Отменить: Ctrl+Z.');
}
function nextBlockId(section) {
  const index=manual.sections.findIndex((s)=>s.id===section.id);
  return manual.sections[index+1]?.id ?? '';
}
function placeBlock(item,beforeId) {
  const sections=manual.sections.filter((s)=>s.id!==item.id);
  const index=sections.findIndex((s)=>s.id===beforeId);
  sections.splice(index<0 ? sections.length : index,0,item);
  return sections;
}
async function saveBlock() {
  if (busy) return;
  const {beforeId,...section}=blockDraft;
  const item={...section,title:section.title.trim()};
  if (!item.title) {status('Введи название блока.',true);q('#block-title').focus();return;}
  setBusy(true);status('Сохраняю блок…',false,true);
  try {
    await saveCatalog(manual.lessons,placeBlock(item,beforeId));
    blockDraft=null; render();
    main.querySelector(`[data-section="${item.id}"] .catalog-head button`)?.focus();
    status('Блок сохранён.');
  } catch(e) {status(e.message,true,true);}
  finally {setBusy(false);}
}
async function saveMove(lessons,sections,message) {
  setBusy(true);status('Сохраняю порядок…',false,true);
  try {
    await saveCatalog(lessons,sections);
    render(true);
    status(message);
  } catch(e) {status(e.message,true,true);}
  finally {setBusy(false);}
}
function showDropTarget(target) {
  if (dropMarker===target?.node && dropMarker?.dataset.drop===target?.side) return;
  dropMarker?.removeAttribute('data-drop');
  dropMarker=target?.node;
  if (dropMarker) dropMarker.dataset.drop=target.side;
}
function endCatalogDrag() {
  catalogDrag=null;
  showDropTarget(null);
}
function catalogGrip(item,kind,title,preview) {
  const grip=create('span','catalog-grip','≡');
  grip.title=title;
  grip.draggable=true;
  grip.setAttribute('aria-hidden','true');
  grip.addEventListener('dragstart',(e)=>{
    if (busy) {e.preventDefault();return;}
    catalogDrag={item,kind};
    e.dataTransfer.setData('application/x-bakh-'+kind,item.id);
    e.dataTransfer.effectAllowed='move';
    const {left,top}=preview.getBoundingClientRect();
    e.dataTransfer.setDragImage(preview,e.clientX-left,e.clientY-top);
  });
  grip.addEventListener('dragend',endCatalogDrag);
  return grip;
}
function insertionTarget(e,node,key,itemId,nextId) {
  const id=node.dataset[key];
  if (id===itemId) return null;
  const rect=node.getBoundingClientRect();
  const after=e.clientY>=rect.top+rect.height/2;
  const beforeId=after ? (node.nextElementSibling?.dataset[key] ?? '') : id;
  if (beforeId===itemId || beforeId===nextId) return null;
  return {node,side:after ? 'after' : 'before',beforeId};
}
function catalogDelete(label,item,onDelete) {
  const control=button('×',()=>onDelete(item),'button subtle danger catalog-delete');
  control.title=label;
  control.setAttribute('aria-label',label+' «'+item.title+'»');
  return control;
}
function enableCatalogEditing() {
  for (const group of main.querySelectorAll('.catalog-section')) {
    const section=manual.sections.find((s)=>s.id===group.dataset.section);
    const head=group.querySelector('.catalog-head');
    if (manual.sections.length>1) head.querySelector('h2').prepend(catalogGrip(section,'block','Перетащи блок выше или ниже',group));
    const edit=button('Редактировать блок',()=>beginBlock(section),'button subtle');
    edit.setAttribute('aria-label','Редактировать блок «'+section.title+'»');
    const tools=create('div','catalog-head-actions');
    tools.append(edit,catalogDelete('Удалить блок',section,deleteBlock));
    head.append(tools);
    const dropTarget=(e)=>{
      if (busy || !catalogDrag) return null;
      const {item,kind}=catalogDrag;
      if (kind==='block') return insertionTarget(e,group,'section',item.id,nextBlockId(item));
      if (item.section!==section.id) return {node:group,side:'block',beforeId:''};
      const row=e.target.closest('li[data-lesson]');
      return row ? insertionTarget(e,row,'lesson',item.id,nextLessonId(item)) : null;
    };
    group.addEventListener('dragover',(e)=>{
      const target=dropTarget(e);
      showDropTarget(target);
      if (!target) return;
      e.preventDefault(); e.dataTransfer.dropEffect='move';
    });
    group.addEventListener('dragleave',(e)=>{
      if (dropMarker && group.contains(dropMarker) && !group.contains(e.relatedTarget)) showDropTarget(null);
    });
    group.addEventListener('drop',(e)=>{
      const target=dropTarget(e);
      if (!target) return;
      e.preventDefault();
      const {item,kind}=catalogDrag;
      endCatalogDrag();
      if (kind==='block') saveMove(manual.lessons,placeBlock(item,target.beforeId),'Порядок блоков сохранён.');
      else saveMove(placeLesson({...item,section:section.id},target.beforeId),manual.sections,
        item.section===section.id ? 'Порядок уроков сохранён.' : 'Урок перемещён в «'+section.title+'».');
    });
    for (const row of group.querySelectorAll('[data-lesson]')) {
      const lesson=manual.lessons.find((item)=>item.id===row.dataset.lesson);
      row.prepend(catalogGrip(lesson,'lesson','Перетащи урок выше, ниже или в другой блок',row));
      row.append(catalogDelete('Удалить урок',lesson,deleteLesson));
    }
  }
}
function render(keepScroll=false) {
  const top=window.scrollY;
  endCatalogDrag(); actions.replaceChildren();
  const current=getLesson();
  if (draft) {main.replaceChildren();showEditor(current);return;}
  if (blockDraft) {main.replaceChildren();showBlockEditor();return;}
  if (canEdit && current) actions.append(button('Редактировать',()=>begin(current)));
  if (canEdit && !current) {
    const addLesson=button('+ Новый урок',()=>begin(null),'button primary');
    addLesson.dataset.needsBlock='';
    if (!manual.sections.length) addLesson.title='Сначала создай блок.';
    actions.append(addLesson,button('+ Новый блок',()=>beginBlock(null)));
    if (typeof exportForSite==='function') actions.append(button('Экспорт в проект',exportForSite,'button subtle'));
  }
  renderReading(manual,current,mediaUrl);
  if (canEdit && !current) enableCatalogEditing();
  if (canEdit) setBusy(busy);
  if (keepScroll) window.scrollTo(0,top);
}
function navigate() {
  if (!manual) return;
  if ((hasUnsavedLesson() || blockDraft) && (busy || !confirm('Покинуть редактор без сохранения?'))) {
    history.replaceState(null,'',lastRoute || home()); return;
  }
  if (typeof closeGifTrim==='function') closeGifTrim();
  if (typeof closeVideoEditor==='function') closeVideoEditor();
  draft=null; blockDraft=null; lastRoute=location.hash; render();
  main.focus({preventScroll:true});
}
window.addEventListener('hashchange',navigate);
window.addEventListener('keydown',(e)=>{
  if (!canEdit || busy || draft || blockDraft || e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey)) return;
  if (e.target.closest?.('input,textarea,select,[contenteditable],dialog')) return;
  const key=e.key.toLowerCase();
  const z=key==='z' || e.code==='KeyZ';
  const y=key==='y' || e.code==='KeyY';
  if (!z && !y) return;
  const direction=y || e.shiftKey ? 'redo' : 'undo';
  if (!editHistory[direction].length) return;
  e.preventDefault();
  changeHistory(direction);
});
window.addEventListener('beforeunload',(e)=>{if(hasUnsavedLesson() || blockDraft){e.preventDefault();e.returnValue='';}});
async function initialize() {
  try {
    const data=await api('/api/manual');
    manual={revision:data.revision,sections:data.sections,lessons:data.lessons}; canEdit=data.canEdit;
    if (typeof localSave==='function' && data.history) editHistory=data.history;
    lastRoute=location.hash; render();
  } catch(e) {
    main.replaceChildren(heading('Мануал BAKH','Не удалось загрузить уроки.'));
    main.append(button('Попробовать ещё раз',initialize));
  }
}
initialize();
