import test from 'node:test';
import assert from 'node:assert/strict';
import { review as reviewTs } from '../supabase/functions/_shared/srs.ts';
import { review } from '../web/srs.js';
import { buildReport } from '../web/report.js';

test('単語帳のSRSはサーバー側と全パターンで一致する', () => {
  for (let mastery = 0; mastery <= 5; mastery++) for (let repetitions = 0; repetitions <= 7; repetitions++) for (let q = 0; q <= 5; q++) {
    const s = { mastery, ease: 2.5, intervalDays: 0, repetitions };
    assert.deepEqual(review(s, q, '2026-12-11'), reviewTs(s, q, '2026-12-11'));
  }
});

test('レポート集計: 期間内の授業・新出語・誤りの種類・復習待ち', () => {
  const r = buildReport({
    today: '2026-12-11', sinceIso: '2026-12-05T00:00:00Z',
    lessons: [{ started_at: '2026-12-10T01:00:00Z', turn_count: 8, summary: 'A' }, { started_at: '2026-11-01T01:00:00Z', turn_count: 5, summary: 'B' }],
    vocab: [
      { term: 'a', created_at: '2026-12-10T01:00:00Z', mastery: 4, correct_count: 3, wrong_count: 1, next_review_date: '2026-12-11' },
      { term: 'b', created_at: '2026-11-01T01:00:00Z', mastery: 1, correct_count: 0, wrong_count: 2, next_review_date: '2026-12-20' }],
    grammar: [{ created_at: '2026-12-10T01:00:00Z' }],
    mistakes: [{ created_at: '2026-12-10T01:00:00Z', category: 'vocabulary' }, { created_at: '2026-11-01T00:00:00Z', category: 'grammar' }],
  });
  assert.equal(r.lessonCount, 1); assert.equal(r.turns, 8);
  assert.deepEqual(r.newWords.map((v) => v.term), ['a']);
  assert.equal(r.mastered, 1); assert.equal(r.due, 1); assert.equal(r.newGrammar, 1);
  assert.deepEqual(r.categories, { vocabulary: 1 });
  assert.equal(r.weak[0].term, 'b'); assert.equal(r.accuracy, 0.5);
  assert.equal(buildReport({ today: '2026-12-11' }).accuracy, null);
});
