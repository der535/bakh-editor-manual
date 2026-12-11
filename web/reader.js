'use strict';
const q = (s) => document.querySelector(s);
const create = (tag, cls, txt) => {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (txt !== undefined) x.textContent = txt;
  return x;
};
function link(text, href, cls) { const a = create('a', cls, text); a.href = href; return a; }
const main = q('#main');
const home = () => '#/';
const lessonUrl = (id) => '#/lesson/' + id;
const findLesson = (lessons) => lessons.find((item) => location.hash.split('/')[2] === item.id);
function heading(title, lead, label) {
  const head = create('header','chapter-head');
  if (label) head.append(create('p','eyebrow',label));
  head.append(create('h1',null,title));
  if (lead) head.append(create('p','lead',lead));
  return head;
}
function sectionIcon(src) {
  const img = create('img','section-icon');
  img.alt = '';
  img.width = img.height = 18;
  img.src = src;
  img.draggable = false;
  return img;
}
function showHome({sections,lessons}) {
  main.append(heading(tr('Мануал BAKH'), tr('Начни с первого уровня. Дальше можно добавить препятствия, композиции и скрипты.')));
  const catalog = create('nav');
  catalog.setAttribute('aria-label',tr('Уроки'));
  if (!sections.length) catalog.append(create('p','catalog-empty muted',tr('Пока нет блоков.')));
  for (const {id,title,icon} of sections) {
    const entries = lessons.filter((x)=>x.section===id);
    const group = create('section','catalog-section');
    group.dataset.section = id;
    const head = create('div','catalog-head');
    const titleEl = create('h2');
    if (icon) titleEl.append(sectionIcon(icon));
    titleEl.append(create('span',null,title));
    head.append(titleEl);
    const list = create('ul','catalog');
    for (const lesson of entries) {
      const li = create('li');
      li.dataset.lesson = lesson.id;
      const a = link('',lessonUrl(lesson.id),'catalog-row');
      a.append(create('h3',null,lesson.title));
      if (lesson.intro) a.append(create('p','muted',lesson.intro));
      li.append(a); list.append(li);
    }
    group.append(head,list);
    if (!entries.length) group.append(create('p','catalog-empty muted',tr('Пока нет уроков.')));
    catalog.append(group);
  }
  main.append(catalog);
}
function mediaBlock(m, title, src) {
  if (!src) return create('p','hint',tr('Файл недоступен в этой версии.'));
  const isVideo = m.type.startsWith('video/');
  const figure = create('figure','media');
  const media = create(isVideo?'video':'img');
  if (isVideo) {
    media.controls = true; media.playsInline = true; media.preload = 'metadata';
    media.setAttribute('aria-label',m.caption || title);
  } else {
    media.loading = 'lazy'; media.decoding = 'async'; media.alt = m.caption || title;
  }
  const caption = m.caption ? create('figcaption',null,m.caption) : null;
  if (isVideo) figure.append(media);
  else imageZoom(figure,media,m.caption || title);
  if (caption) figure.append(caption);
  media.addEventListener('error',()=>figure.insertBefore(link(tr('Открыть файл отдельно'),src,'media-link'),caption), { once:true });
  media.src = src;
  return figure;
}
function imageZoom(figure, image, label) {
  const view = create('button','media-view');
  view.type = 'button';
  image.draggable = false;
  const dialog = create('dialog','media-dialog');
  dialog.setAttribute('aria-label',label);
  const spacer = create('span','media-spacer');
  let animation;
  const sync = () => {
    view.setAttribute('aria-label',(dialog.open ? tr('Уменьшить') : tr('Увеличить')) + ': ' + label);
    // The authoring UI manages disabled separately while saving or uploading.
    view.inert = !dialog.open && !image.naturalWidth;
  };
  const animate = (from, to, base) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !base.width || !base.height) return;
    // Keep the loaded image (and GIF playback) while animating between its two layouts.
    const frame = (rect) => ({transform:`translate(${rect.left-base.left}px, ${rect.top-base.top}px) scale(${rect.width/base.width}, ${rect.height/base.height})`});
    return view.animate([frame(from),frame(to)],{duration:220,easing:'ease-in-out',fill:'both'});
  };
  const shrink = async () => {
    if (!dialog.open || dialog.dataset.closing) return;
    dialog.dataset.closing = 'true';
    const from = view.getBoundingClientRect();
    animation?.cancel();
    animation = animate(from,spacer.getBoundingClientRect(),view.getBoundingClientRect());
    if (animation) await animation.finished.catch(()=>{});
    dialog.close();
    animation?.cancel();
    spacer.replaceWith(view);
    delete dialog.dataset.closing;
    sync();
    view.focus({preventScroll:true});
  };
  view.addEventListener('click',()=>{
    if (dialog.open) return shrink();
    if (!image.naturalWidth) return;
    const from = view.getBoundingClientRect();
    spacer.style.width = from.width + 'px';
    spacer.style.aspectRatio = `${from.width} / ${from.height}`;
    view.replaceWith(spacer);
    dialog.append(view);
    view.style.setProperty('--media-ratio',image.naturalWidth/image.naturalHeight);
    dialog.showModal();
    sync();
    const to = view.getBoundingClientRect();
    animation = animate(from,to,to);
  });
  dialog.addEventListener('cancel',(e)=>{e.preventDefault();shrink();});
  dialog.addEventListener('click',(e)=>{if (e.target===dialog) shrink();});
  image.addEventListener('load',sync,{once:true});
  image.addEventListener('error',sync,{once:true});
  sync();
  view.append(image);
  figure.append(view,dialog);
}
function showLesson(lesson, {sections,lessons}, mediaUrl) {
  main.append(heading(lesson.title,lesson.intro,sections.find((section)=>section.id===lesson.section)?.title));
  const order = create('ol','steps');
  for (const step of lesson.steps) {
    const row = create('li');
    row.append(create('h2',null,step.title),create('p','step-text',step.body));
    if (step.media) row.append(mediaBlock(step.media,step.title,mediaUrl(step.media.key)));
    order.append(row);
  }
  main.append(order);
  const local = lessons.filter((x)=>x.section===lesson.section);
  const next = local[local.findIndex((x)=>x.id===lesson.id)+1];
  if (next) main.append(link(tr('Следующий урок: %1',next.title),lessonUrl(next.id),'next'));
}
function renderReading(manual, current, mediaUrl) {
  const shown=localizeManual(manual);
  main.replaceChildren();
  if (current) showLesson(shown.lessons.find(lesson=>lesson.id===current.id),shown,mediaUrl); else showHome(shown);
  window.scrollTo(0,0);
}
q('.skip').addEventListener('click',(e)=>{e.preventDefault();main.focus();main.scrollIntoView();});
