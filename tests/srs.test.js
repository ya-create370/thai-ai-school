import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, applyObservation, introduce, qualityFromObservation, review, todayIn, INITIAL_STATE } from '../supabase/functions/_shared/srs.ts';

test('品質: 全問正解・ヒントなし=5、ヒントあり=4、半分以上=3、一部=2、全滅=1、未出題=null', () => {
  assert.equal(qualityFromObservation({ attempts: 3, correct: 3, hintUsed: false }), 5);
  assert.equal(qualityFromObservation({ attempts: 3, correct: 3, hintUsed: true }), 4);
  assert.equal(qualityFromObservation({ attempts: 2, correct: 1, hintUsed: false }), 3);
  assert.equal(qualityFromObservation({ attempts: 3, correct: 1, hintUsed: false }), 2);
  assert.equal(qualityFromObservation({ attempts: 2, correct: 0, hintUsed: false }), 1);
  assert.equal(qualityFromObservation({ attempts: 0, correct: 0, hintUsed: false }), null);
  assert.equal(qualityFromObservation({ attempts: 2, correct: 9, hintUsed: false }), 5, 'correct は attempts でクランプ');
});

test('addDays: 月またぎ・うるう年', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-12-10', 0), '2026-12-10');
});

test('todayIn: バンコク時間で日付が決まる', () => {
  assert.equal(todayIn('Asia/Bangkok', new Date('2026-12-10T18:00:00Z')), '2026-12-11');
  assert.equal(todayIn('Asia/Bangkok', new Date('2026-12-10T16:00:00Z')), '2026-12-10');
});

test('SM-2: 連続正解で 1日→6日→×ease と伸びる', () => {
  let s = { ...INITIAL_STATE };
  let r = review(s, 5, '2026-12-10');
  assert.deepEqual([r.intervalDays, r.repetitions, r.mastery, r.nextReviewDate], [1, 1, 1, '2026-12-11']);
  r = review(r, 5, '2026-12-11');
  assert.deepEqual([r.intervalDays, r.repetitions], [6, 2]);
  const e = r.ease;
  r = review(r, 5, '2026-12-17');
  assert.equal(r.intervalDays, Math.round(6 * e));
  assert.equal(r.repetitions, 3);
  assert.equal(r.mastery, 3);
});

test('SM-2: 失敗すると間隔が1日に戻り、easeは変わらず、習得度が1下がる', () => {
  const s = { mastery: 3, ease: 2.6, intervalDays: 20, repetitions: 4 };
  const r = review(s, 1, '2026-12-10');
  assert.deepEqual([r.intervalDays, r.repetitions, r.ease, r.mastery, r.nextReviewDate], [1, 0, 2.6, 2, '2026-12-11']);
});

test('SM-2: easeは1.3未満にならない／習得度は0〜5／間隔は365日上限', () => {
  let s = { mastery: 0, ease: 1.3, intervalDays: 0, repetitions: 0 };
  for (let i = 0; i < 5; i++) s = review(s, 3, '2026-12-10');
  assert.ok(s.ease >= 1.3);
  assert.equal(review({ mastery: 0, ease: 2.5, intervalDays: 0, repetitions: 0 }, 0, '2026-12-10').mastery, 0);
  assert.equal(review({ mastery: 5, ease: 2.5, intervalDays: 300, repetitions: 5 }, 5, '2026-12-10').mastery, 5);
  assert.equal(review({ mastery: 5, ease: 3, intervalDays: 300, repetitions: 5 }, 5, '2026-12-10').intervalDays, 365);
  assert.throws(() => review(INITIAL_STATE, 6, '2026-12-10'));
});

test('品質3は習得度を変えない（4以上で+1）', () => {
  assert.equal(review({ mastery: 2, ease: 2.5, intervalDays: 6, repetitions: 2 }, 3, '2026-12-10').mastery, 2);
  assert.equal(review({ mastery: 2, ease: 2.5, intervalDays: 6, repetitions: 2 }, 4, '2026-12-10').mastery, 3);
});

test('applyObservation: 新規で出題なし=明日に復習／既存で出題なし=状態維持', () => {
  const n = applyObservation(null, { attempts: 0, correct: 0, hintUsed: false }, '2026-12-10');
  assert.deepEqual([n.mastery, n.nextReviewDate, n.quality], [0, '2026-12-11', null]);
  const ex = { mastery: 3, ease: 2.4, intervalDays: 10, repetitions: 3, nextReviewDate: '2026-12-15' };
  const k = applyObservation(ex, { attempts: 0, correct: 0, hintUsed: false }, '2026-12-10');
  assert.deepEqual([k.mastery, k.intervalDays, k.nextReviewDate], [3, 10, '2026-12-15']);
  const u = applyObservation(ex, { attempts: 2, correct: 2, hintUsed: false }, '2026-12-10');
  assert.equal(u.prevIntervalDays, 10);
  assert.equal(u.mastery, 4);
});

test('introduce', () => assert.equal(introduce('2026-12-10').nextReviewDate, '2026-12-11'));
