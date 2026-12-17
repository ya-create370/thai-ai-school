// 言語の組み合わせ（日本語話者→タイ語 / タイ語話者→日本語）が、画面・レベル・先生・登録で揃っていること。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { buildSystemPrompt, buildLessonEndPrompt, buildInterpretPrompt, buildPhotoPrompt, buildLevelTestPrompt, teacherPromptName } from '../supabase/functions/_shared/prompt.ts';

const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const ja = JSON.parse(rd('web/i18n/ja.json')), th = JSON.parse(rd('web/i18n/th.json'));
const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('画面の文言: タイ語版は日本語版と同じキーを持ち、{置換}も同じ', () => {
  assert.deepEqual(Object.keys(th).sort(), Object.keys(ja).sort());
  const bad = Object.keys(ja).filter((k) => k !== 'voice.target_cue' && ph(ja[k]) !== ph(th[k]));
  assert.deepEqual(bad, []);
  assert.ok(Object.values(th).every((v) => typeof v === 'string' && v.length > 0));
});
test('画面の文言: タイ語版にかな・漢字が入るのは、学習言語のあいさつだけ', () => {
  const jp = Object.entries(th).filter(([, v]) => /[぀-ヿ㐀-鿿]/.test(v)).map(([k]) => k);
  assert.deepEqual(jp, ['home.greeting_target']);
});
test('レベル定義: 学習言語ごと（th, ja）に21段階・連番・単語数は増加', () => {
  for (const f of readdirSync(new URL('../web/levels/', import.meta.url)).filter((f) => f.endsWith('.json'))) {
    const L = JSON.parse(rd('web/levels/' + f));
    assert.equal(L.length, 21, f);
    L.forEach((l, i) => { assert.equal(l.lv, i + 1); assert.ok(l.name && l.stage && l.can && l.vocab > 0, `${f} Lv${i + 1}`); if (i) assert.ok(l.vocab > L[i - 1].vocab); });
  }
});
test('マスコット: 学習言語ごとに、7段階×4表情と基本の絵がそろっている', () => {
  const cfg = rd('web/config.js'); const dirs = [...cfg.matchAll(/MASCOT_DIR:\s*\{([^}]*)\}/g)][0][1].match(/'([\w-]+)'/g).map((s) => s.replace(/'/g, '')).filter((s) => s.startsWith('mascot'));
  assert.equal(dirs.length, 2);
  for (const d of dirs) {
    for (const m of ['happy', 'joy', 'rest', 'cheer']) {
      assert.ok(existsSync(new URL(`../web/${d}/${m}.png`, import.meta.url)), `${d}/${m}`);
      for (let t = 1; t <= 7; t++) assert.ok(existsSync(new URL(`../web/${d}/t${t}/${m}.png`, import.meta.url)), `${d}/t${t}/${m}`);
    }
  }
});
test('先生の指示文: 組み合わせごとに別のファイルが選ばれ、学習言語の名前・読みの種類が入る', () => {
  assert.equal(teacherPromptName('th', 'ja'), 'teacher.th');
  assert.equal(teacherPromptName('ja', 'th'), 'teacher.ja-for-th');
  assert.throws(() => teacherPromptName('ja', 'ja'));
  const a = buildSystemPrompt({ native: 'th', target: 'ja', profileSummary: '', lessonContext: '{}' });
  assert.match(a, /タイ語話者向け 日本語教師/); assert.match(a, /ひらがな/); assert.ok(!/\{\{/.test(a));
  const b = buildSystemPrompt({ native: 'ja', target: 'th', profileSummary: '', lessonContext: '{}' });
  assert.match(b, /ローマ字/); assert.ok(!/\{\{/.test(b));
});
test('授業終了・通訳・写真・進級テストの指示文: 母語・学習言語・読みの種類が埋まる', () => {
  const e = buildLessonEndPrompt({ profileSummary: '', transcriptText: 'x', native: 'th' }); assert.match(e, /母語（タイ語）/); assert.ok(!/\{\{/.test(e));
  assert.match(buildInterpretPrompt({ native: 'th', target: 'ja', direction: 'listen' }), /日本語/);
  assert.match(buildPhotoPrompt({ native: 'th', target: 'ja' }), /ひらがな/);
  const lt = buildLevelTestPrompt({ native: 'th', target: 'ja', level: 1, levelName: 'x', canDo: 'y', vocab: '' }); assert.match(lt, /ひらがな/); assert.ok(!/\{\{/.test(lt));
});
test('新規登録: 許可された組み合わせだけが profile に入り、不正・未指定は ja→th', async () => {
  const db = new PGlite();
  await db.exec(rd('tests/shim/supabase_shim.sql'));
  for (const f of readdirSync(new URL('../supabase/migrations/', import.meta.url)).sort()) await db.exec(rd('supabase/migrations/' + f));
  await db.exec('update public.app_settings set invite_only = false');
  const ins = (id, meta) => db.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2::jsonb)', [id, meta]);
  await ins('00000000-0000-0000-0000-00000000000a', JSON.stringify({ native_language: 'th', target_language: 'ja' }));
  await ins('00000000-0000-0000-0000-00000000000b', null);
  await ins('00000000-0000-0000-0000-00000000000c', JSON.stringify({ native_language: 'th', target_language: 'th' }));
  await ins('00000000-0000-0000-0000-00000000000d', JSON.stringify({ native_language: 'xx; drop', target_language: 'ja' }));
  const { rows } = await db.query('select right(user_id::text,1) as u, native_language n, target_language t, ui_language ui, reading_mode r from profiles order by 1');
  assert.deepEqual(rows, [
    { u: 'a', n: 'th', t: 'ja', ui: 'th', r: 'kana' }, { u: 'b', n: 'ja', t: 'th', ui: 'ja', r: 'romanization' },
    { u: 'c', n: 'ja', t: 'th', ui: 'ja', r: 'romanization' }, { u: 'd', n: 'ja', t: 'th', ui: 'ja', r: 'romanization' }]);
});
