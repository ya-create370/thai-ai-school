import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_LADDER_DAYS, addDays, applyObservation, introduce, qualityFromObservation, review, todayIn, INITIAL_STATE } from '../supabase/functions/_shared/srs.ts';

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

test('段階式: 連続して思い出せると 1日→4日→14日→30日→90日→180日 と伸び、その後は180日のまま', () => {
  let r = { ...INITIAL_STATE }; let day = '2026-12-10'; const got = [];
  for (let i = 0; i < 8; i++) { r = review(r, 5, day); got.push(r.intervalDays); day = r.nextReviewDate; }
  assert.deepEqual(got, [1, 4, 14, 30, 90, 180, 180, 180]);
  assert.deepEqual(REVIEW_LADDER_DAYS, [1, 4, 14, 30, 90, 180]);
  assert.equal(review({ ...INITIAL_STATE, repetitions: 1 }, 5, '2026-12-10').nextReviewDate, '2026-12-14');
});

test('段階式: 忘れる(品質2以下)と翌日・最初の段階に戻り、習得度が1下がる', () => {
  const r = review({ mastery: 3, ease: 2.5, intervalDays: 30, repetitions: 4 }, 1, '2026-12-10');
  assert.deepEqual([r.intervalDays, r.repetitions, r.mastery, r.nextReviewDate], [1, 0, 2, '2026-12-11']);
});

test('段階式: あやしい(品質3)は段階を進めず、直前の間隔でやり直す', () => {
  const r = review({ mastery: 2, ease: 2.5, intervalDays: 14, repetitions: 3 }, 3, '2026-12-10');
  assert.deepEqual([r.intervalDays, r.repetitions, r.mastery], [14, 3, 2]);
  assert.equal(review({ ...INITIAL_STATE }, 3, '2026-12-10').intervalDays, 1);
});

test('習得度は0〜5／間隔は365日以内／品質の範囲外は拒否', () => {
  assert.equal(review({ mastery: 0, ease: 2.5, intervalDays: 0, repetitions: 0 }, 0, '2026-12-10').mastery, 0);
  assert.equal(review({ mastery: 5, ease: 2.5, intervalDays: 300, repetitions: 9 }, 5, '2026-12-10').mastery, 5);
  assert.ok(review({ mastery: 5, ease: 2.5, intervalDays: 300, repetitions: 9 }, 5, '2026-12-10').intervalDays <= 365);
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
