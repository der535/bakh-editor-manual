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
const sections = {basics:'Первые шаги', advanced:'Продвинутая работа'};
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
function showHome(lessons) {
  main.append(heading('Мануал BAKH', 'Уроки по редактору уровней: от первого объекта до композиций и выражений.'));
  if (!lessons.length) {
    main.append(create('p','muted','Уроков пока нет.'));
    return;
  }
  const catalog = create('nav');
  catalog.setAttribute('aria-label','Уроки');
  for (const [id,label] of Object.entries(sections)) {
    const entries = lessons.filter((x)=>x.section===id);
    if (!entries.length) continue;
    const group = create('section','catalog-section');
    const list = create('ul','catalog');
    for (const lesson of entries) {
      const li = create('li');
      const a = link('',lessonUrl(lesson.id),'catalog-row');
      a.append(create('h3',null,lesson.title));
      if (lesson.intro) a.append(create('p','muted',lesson.intro));
      li.append(a); list.append(li);
    }
    group.append(create('h2',null,label),list);
    catalog.append(group);
  }
  main.append(catalog);
}
function mediaBlock(m, title, src) {
  if (!src) return create('p','hint','Файл недоступен в этой версии.');
  const isVideo = m.type.startsWith('video/');
  const figure = create('figure','media');
  const media = create(isVideo?'video':'img');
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
function showLesson(lesson, lessons, mediaUrl) {
  main.append(heading(lesson.title,lesson.intro,sections[lesson.section]));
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
  if (next) main.append(link('Следующий урок: ' + next.title,lessonUrl(next.id),'next'));
}
function renderReading(lessons, current, mediaUrl) {
  main.replaceChildren();
  if (current) showLesson(current,lessons,mediaUrl); else showHome(lessons);
  window.scrollTo(0,0);
}
q('.skip').addEventListener('click',(e)=>{e.preventDefault();main.focus();main.scrollIntoView();});
