import test from 'node:test';
import assert from 'node:assert/strict';
import { levelTestStart, levelTestSubmit, masteryScore, shuffleQuestion } from '../supabase/functions/_shared/handlers.ts';

const q = (i) => ({ question: `Q${i}`, choices: [`a${i}`, `b${i}`, `c${i}`, `d${i}`], answer_index: 1, explanation: `E${i}` });
const goodJson = () => JSON.stringify({ questions: Array.from({ length: 10 }, (_, i) => q(i)) });

function env({ level = 1, vocab = [], aiTexts = [goodJson()], tests = [], used = 0 } = {}) {
  const st = { level, tests: [...tests], setLevel: [], model: 0, usage: [] };
  const repo = {
    getProfile: async () => ({ native_language: 'ja', target_language: 'th', profile_summary: '', monthly_budget_jpy: null }),
    usageSince: async () => used, recentCalls: async () => 0,
    logUsage: async (a) => { st.usage.push(a); },
    getLevel: async () => st.level, setLevel: async (l, v) => { st.level = v; st.setLevel.push(v); },
    vocabMastery: async () => vocab,
    findLevelTests: async (l, lv) => st.tests.filter((t) => t.level === lv),
    createLevelTest: async ({ language, level: lv, questions }) => { const row = { id: 'T1', language, level: lv, status: 'open', questions, answers: null, correct: 0, total: questions.length, passed: null, created_at: '2026-12-11T05:00:00Z' }; st.tests.push(row); return row; },
    getLevelTest: async (id) => st.tests.find((t) => t.id === id) ?? null,
    finishLevelTest: async (id, a) => { Object.assign(st.tests.find((t) => t.id === id), { status: 'done', ...a }); },
  };
  const texts = [...aiTexts];
  const callModel = async () => { st.model++; return { text: texts.shift() ?? '{}', inputTokens: 1000, outputTokens: 500 }; };
  return { d: { repo, callModel, now: () => new Date('2026-12-11T05:00:00Z'), modelName: 'm' }, st };
}
const words = (n, mastery) => Array.from({ length: n }, (_, i) => ({ term: `t${i}`, reading: '', meaning: `m${i}`, mastery }));

test('習得語数は画面側（web/levels.js）と同じ式', () => {
  assert.equal(masteryScore([{ mastery: 4 }, { mastery: 5 }, { mastery: 2 }, { mastery: 0 }]), 2.5);
});
test('選択肢の並びを混ぜても、正解の中身は変わらない', () => {
  for (let k = 0; k < 20; k++) { const s = shuffleQuestion(q(1), Math.random); assert.equal(s.choices[s.answer_index], 'b1'); assert.equal(new Set(s.choices).size, 4); }
});
test('開始: 習得語数が足りなければAIを呼ばず 409 not_ready', async () => {
  const { d, st } = env({ vocab: words(10, 4) });     // Lv1の修了目安は30語
  const r = await levelTestStart(d);
  assert.equal(r.status, 409); assert.equal(r.body.error, 'not_ready'); assert.equal(st.model, 0);
});
test('開始: 条件を満たせば問題を作り、答えは画面に返さない', async () => {
  const { d, st } = env({ vocab: words(30, 4) });
  const r = await levelTestStart(d);
  assert.equal(r.status, 200); assert.equal(r.body.questions.length, 10); assert.equal(st.model, 1);
  assert.ok(!JSON.stringify(r.body).includes('answer_index') && !JSON.stringify(r.body).includes('explanation'));
  assert.equal(st.usage[0].fn, 'level-test');
});
test('開始: 作りかけのテストがあればAIを呼ばず再開', async () => {
  const open = { id: 'T0', language: 'th', level: 1, status: 'open', questions: Array.from({ length: 10 }, (_, i) => q(i)), created_at: '2026-12-11T01:00:00Z' };
  const { d, st } = env({ vocab: words(30, 4), tests: [open] });
  const r = await levelTestStart(d);
  assert.equal(r.status, 200); assert.equal(r.body.test_id, 'T0'); assert.equal(r.body.resumed, true); assert.equal(st.model, 0);
});
test('開始: 今日不合格なら翌日まで 409。予算超過なら 402', async () => {
  const failed = { id: 'T0', language: 'th', level: 1, status: 'done', passed: false, questions: [], created_at: '2026-12-11T01:00:00Z' };
  assert.equal((await levelTestStart(env({ vocab: words(30, 4), tests: [failed] }).d)).body.error, 'retry_tomorrow');
  const old = { ...failed, created_at: '2026-12-09T01:00:00Z' };
  assert.equal((await levelTestStart(env({ vocab: words(30, 4), tests: [old] }).d)).status, 200);
  const e = env({ vocab: words(30, 4), used: 3000 });
  assert.equal((await levelTestStart(e.d)).status, 402); assert.equal(e.st.model, 0);
});
test('開始: AIの出力が不正なら再試行し、それでも不正なら 502（テストは作らない）', async () => {
  const bad = JSON.stringify({ questions: [q(1)] });
  const e1 = env({ vocab: words(30, 4), aiTexts: [bad, goodJson()] });
  assert.equal((await levelTestStart(e1.d)).status, 200); assert.equal(e1.st.model, 2);
  const e2 = env({ vocab: words(30, 4), aiTexts: [bad, bad] });
  const r = await levelTestStart(e2.d); assert.equal(r.status, 502); assert.equal(e2.st.tests.length, 0);
});
test('開始: 最高レベルでは受けられない', async () => {
  assert.equal((await levelTestStart(env({ level: 21, vocab: words(99999, 4) }).d)).body.error, 'max_level');
});

async function started(opts) {
  const e = env({ vocab: words(30, 4), ...opts }); await levelTestStart(e.d, () => 0.99);
  return e;
}
test('提出: 8問以上正解で合格してレベルが1つ上がる（二重提出は不可）', async () => {
  const e = await started();
  const t = e.st.tests[0];
  const answers = t.questions.map((qq, i) => (i < 8 ? qq.answer_index : (qq.answer_index + 1) % 4));
  const r = await levelTestSubmit(e.d, { test_id: 'T1', answers });
  assert.equal(r.status, 200); assert.equal(r.body.passed, true); assert.equal(r.body.correct, 8); assert.equal(r.body.new_level, 2); assert.deepEqual(e.st.setLevel, [2]);
  assert.equal(r.body.results.filter((x) => !x.correct).length, 2);
  assert.equal((await levelTestSubmit(e.d, { test_id: 'T1', answers })).status, 409);
  assert.deepEqual(e.st.setLevel, [2]);
});
test('提出: 7問正解では不合格でレベルは変わらない。不正な回答は 400', async () => {
  const e = await started();
  const t = e.st.tests[0];
  assert.equal((await levelTestSubmit(e.d, { test_id: 'T1', answers: [0, 1] })).status, 400);
  assert.equal((await levelTestSubmit(e.d, { test_id: 'nope', answers: [] })).status, 404);
  const answers = t.questions.map((qq, i) => (i < 7 ? qq.answer_index : (qq.answer_index + 1) % 4));
  const r = await levelTestSubmit(e.d, { test_id: 'T1', answers });
  assert.equal(r.body.passed, false); assert.equal(r.body.new_level, 1); assert.deepEqual(e.st.setLevel, []);
});
