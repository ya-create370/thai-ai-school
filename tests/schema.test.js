import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate, parseJsonLoose } from '../supabase/functions/_shared/jsonschema.ts';
import { render } from '../scripts/sync-shared.mjs';

const schema = JSON.parse(readFileSync(new URL('../prompts/lesson-end-schema.json', import.meta.url)));
export const validResult = () => ({
  summary: 's', next_plan: 'p', profile_summary: 'ps',
  vocabulary: [{ term: 'สวัสดี', reading: 'sawatdii', meaning: 'こんにちは', attempts: 2, correct: 2, hint_used: false }],
  grammar: [], letters: [], mistakes: [{ question: 'q', user_answer: 'a', correct_answer: 'b', reason: 'r', category: 'prosody' }],
  retests: [], skills: [{ skill: 'greeting', level: 2 }], uncertain_items: [],
});

test('正しいJSONは合格', () => assert.deepEqual(validate(schema, validResult()), []));

test('必須キー欠落・型違い・enum違反・余計なキー・範囲外を検出', () => {
  const r = validResult(); delete r.summary;
  assert.ok(validate(schema, r).some((e) => e.includes('summary')));
  const t = validResult(); t.vocabulary[0].attempts = '2';
  assert.ok(validate(schema, t).length > 0);
  const c = validResult(); c.mistakes[0].category = 'tone';
  assert.ok(validate(schema, c).length > 0);
  const x = validResult(); x.extra = 1;
  assert.ok(validate(schema, x).some((e) => e.includes('unexpected')));
  const o = validResult(); o.vocabulary[0].attempts = 99;
  assert.ok(validate(schema, o).length > 0);
  const l = validResult(); l.summary = 'あ'.repeat(601);
  assert.ok(validate(schema, l).length > 0);
  const f = validResult(); f.skills[0].level = 1.5;
  assert.ok(validate(schema, f).length > 0);
  assert.ok(validate(schema, []).length > 0);
});

test('parseJsonLoose: 素のJSON／コードフェンス／前後の文', () => {
  assert.deepEqual(parseJsonLoose('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonLoose('```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(parseJsonLoose('はい。{"a":3} 以上'), { a: 3 });
  assert.equal(parseJsonLoose('not json'), null);
});

test('generated/prompts.ts は prompts/ と同期している（npm run sync）', () => {
  const generated = readFileSync(new URL('../supabase/functions/_shared/generated/prompts.ts', import.meta.url), 'utf8');
  assert.equal(generated, render());
});

test('プロンプトファイルは言語ごとに分離され、共通原則に特定言語の固有表現を直書きしていない', () => {
  const common = readFileSync(new URL('../prompts/common.md', import.meta.url), 'utf8');
  assert.ok(!/タイ語|日本語|タイ文字/.test(common), 'common.md は言語名をプレースホルダで扱う');
  assert.ok(common.includes('{{TARGET_LANGUAGE_NAME}}'));
});
