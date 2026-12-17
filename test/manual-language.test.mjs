import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const load=path=>readFile(new URL(path,import.meta.url),'utf8');
const source=await load('../web/locale.js');
const russian=JSON.parse(await load('../content/manual.json'));
const translations=JSON.parse(await load('../content/manual.en.json'));
const {chooseManualLanguage,localizeManual}=runInNewContext(source+'\n({chooseManualLanguage,localizeManual});');

test('regional browser preferences are used until the reader makes a choice',()=>{
  assert.equal(chooseManualLanguage(null,['ru-RU','en-GB']),'ru');
  assert.equal(chooseManualLanguage(null,['en-RU','ru-RU']),'en');
  assert.equal(chooseManualLanguage(null,['de-DE','ru-KZ']),'ru');
  assert.equal(chooseManualLanguage(null,['es-MX']),'en');
  assert.equal(chooseManualLanguage(null,[]),'en');
  assert.equal(chooseManualLanguage('en',['ru-RU']),'en');
  assert.equal(chooseManualLanguage('ru',['en-US']),'ru');
});

test('the English reading view preserves IDs, media and the Russian source',()=>{
  const before=JSON.stringify(russian);
  const english=localizeManual(russian,translations,'en');
  assert.equal(english.lessons[0].title,'Make your first level');
  assert.equal(english.sections[0].title,'Getting started');
  for(const [i,lesson] of english.lessons.entries()){
    assert.equal(lesson.id,russian.lessons[i].id);
    for(const [j,step] of lesson.steps.entries())
      assert.equal(step.media?.key,russian.lessons[i].steps[j].media?.key);
  }
  assert.equal(JSON.stringify(russian),before);
  assert.equal(localizeManual(russian,translations,'ru'),russian);
});

test('a reordered step keeps its language and a changed step shows the current Russian source',()=>{
  const fixture=structuredClone(russian);
  fixture.lessons[0].steps.reverse();
  fixture.lessons[0].steps[1].body='Новый текст без перевода.';
  const english=localizeManual(fixture,translations,'en');
  assert.equal(english.lessons[0].steps[0].title,'Save your level');
  assert.equal(english.lessons[0].steps[1].body,'Новый текст без перевода.');
  assert.equal(english.lessons[0].steps[2].title,'Pick a track');
});

for (const path of ['../BAKH-Manual.html','../docs/index.html']) {
  test(path+' includes the shared language switch and translation data',async()=>{
    const html=await load(path);
    assert.match(html,/id="manual-language"/);
    const data=html.match(/<script type="application\/json" id="manual-en">([^]*?)<\/script>/);
    assert.deepEqual(JSON.parse(data[1]),translations);
    assert.match(html,/addEventListener\('bakh-language-change'/);
  });
}


test('all catalog lessons and steps have current English translations',()=>{
  const english=localizeManual(russian,translations,'en');
  for(const [i,lesson] of russian.lessons.entries()){
    const translated=english.lessons[i];
    assert.notEqual(translated.title,lesson.title,lesson.id);
    for (const edition of [lesson,translated]) {
      const text=[edition.title,edition.intro,...edition.steps.flatMap(step=>[step.title,step.body,step.media?.caption])];
      assert.doesNotMatch(text.join(' '),/[—–]/,lesson.id);
    }
    for(const [j,step] of lesson.steps.entries()){
      const localized=translated.steps[j];
      assert.notEqual(localized,step,lesson.id+': '+step.title);
      assert.equal(localized.media?.key,step.media?.key);
    }
  }
});

test('the offline copyedit updates saved drafts without replacing later edits or video',async()=>{
  const entries=JSON.parse(await load('../content/local-proofreading-2026-12-17.json'));
  const {lessonCopyEdits}=runInNewContext(await load('../scripts/offline-runtime.js')+'\n({lessonCopyEdits});');
  const sample=entries.find(entry=>entry.title);
  const fixture=[{id:sample.id,title:sample.title.before,steps:[
    {...sample.steps[0].before,media:{key:'keep.mp4'}},
    {...sample.steps[1].before,body:'Later draft change',media:null}
  ]}];
  const revised=lessonCopyEdits(fixture,entries);
  assert.equal(revised[0].title,sample.title.after);
  assert.equal(revised[0].steps[0].body,sample.steps[0].after.body);
  assert.equal(revised[0].steps[0].media,fixture[0].steps[0].media);
  assert.equal(revised[0].steps[1],fixture[0].steps[1]);
  assert.equal(lessonCopyEdits(revised,entries),revised);
});
