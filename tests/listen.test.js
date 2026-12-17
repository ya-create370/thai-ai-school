import test from 'node:test';
import assert from 'node:assert/strict';
import { listenStart, listenSubmit } from '../supabase/functions/_shared/handlers.ts';

const q = (i) => ({ audio: `a${i}`, reading: '', translation: `tr${i}`, question: `Q${i}`, choices: ['w', 'x', 'y', 'z'], answer_index: 1,
  explanation: `E${i}`, term: `term${i}`, term_reading: 'r', term_meaning: `m${i}` });
const good = JSON.stringify({ topic: 'T', questions: Array.from({ length: 5 }, (_, i) => q(i)) });

function env({ aiTexts = [good], used = 0, existing = new Map(), failSave = false } = {}) {
  const st = { model: 0, lessons: {}, applied: [] };
  const repo = {
    getProfile: async () => ({ native_language: 'th', target_language: 'ja', profile_summary: '', monthly_budget_jpy: null }),
    usageSince: async () => used, recentCalls: async () => 0, logUsage: async () => {},
    loadStartContext: async () => ({ vocabulary: [], grammar: [], letters: [], mistakes: [], next_plan: 'keep', last_summary: '' }),
    getLevel: async () => 1,
    createLesson: async ({ language, context }) => { st.lessons.L1 = { id: 'L1', language, status: 'active', context, turn_count: 0 }; return 'L1'; },
    appendTurn: async () => 0, getLesson: async (id) => st.lessons[id] ?? null,
    getExisting: async () => ({ vocabulary: existing, grammar: new Map(), letters: new Map() }),
    applyResult: async (id, p) => { if (failSave) throw new Error('db'); st.applied.push(p); st.lessons[id].status = 'ended'; },
  };
  const texts = [...aiTexts];
  const callModel = async () => { st.model++; return { text: texts.shift() ?? '{}', inputTokens: 100, outputTokens: 100 }; };
  return { d: { repo, callModel, now: () => new Date('2026-12-17T05:00:00Z'), modelName: 'm' }, st };
}

test('聞く: 問題を作って授業として残し、再開ではAIを呼ばない', async () => {
  const { d, st } = env();
  const r = await listenStart(d);
  assert.equal(r.status, 200); assert.equal(r.body.questions.length, 5);
  assert.equal(st.lessons.L1.context.mode, 'listen');
  for (const x of r.body.questions) assert.equal(x.choices[x.answer_index], 'x');
  const again = await listenStart(d, { lesson_id: 'L1' });
  assert.equal(again.body.resumed, true); assert.equal(st.model, 1);
});

test('聞く: 予算超過はAIを呼ばず402、不正な出力は502で何も作らない', async () => {
  const over = env({ used: 3000 });
  assert.equal((await listenStart(over.d)).status, 402); assert.equal(over.st.model, 0);
  const bad = env({ aiTexts: ['{}', 'x'] });
  assert.equal((await listenStart(bad.d)).status, 502); assert.equal(bad.st.lessons.L1, undefined);
});

test('聞く: 採点はコード。間違いは誤答に残し、次回計画は消さない。二重保存しない', async () => {
  const existing = new Map([['term0', { mastery: 2, ease: 2.5, intervalDays: 14, repetitions: 3, nextReviewDate: '2027-01-01' }]]);
  const { d, st } = env({ existing });
  const s = await listenStart(d);
  const answers = s.body.questions.map((x, i) => (i === 1 ? (x.answer_index + 1) % 4 : x.answer_index));
  const r = await listenSubmit(d, { lesson_id: 'L1', answers });
  assert.equal(r.body.correct, 4);
  const p = st.applied[0];
  assert.equal(p.mistakes.length, 1); assert.equal(p.next_plan, 'keep'); assert.deepEqual(p.test, { total: 5, correct: 4 });
  assert.equal(p.vocabulary[0].mastery, 2);           // 復習日前の正解では進めない
  assert.equal(p.vocabulary[0].next_review_date, '2027-01-01');
  assert.equal(p.vocabulary[1].wrong_delta, 1);
  assert.equal((await listenSubmit(d, { lesson_id: 'L1', answers })).body.status, 'already_ended');
  assert.equal(st.applied.length, 1);
});

test('聞く: 保存に失敗したら500（画面で再試行できる）。回答の形が違えば400', async () => {
  const { d } = env({ failSave: true });
  await listenStart(d);
  assert.equal((await listenSubmit(d, { lesson_id: 'L1', answers: [0] })).status, 400);
  assert.equal((await listenSubmit(d, { lesson_id: 'L1', answers: [0, 0, 0, 0, 0] })).status, 500);
});
