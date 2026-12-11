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
