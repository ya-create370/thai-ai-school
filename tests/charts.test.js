import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonStats, masteryDistribution } from '../web/charts.js';

test('lessonStats: 授業ごとの正答率（品質3以上）と平均点を、古い順に出す', () => {
  const lessons = [{ id: 'b', started_at: '2026-12-02T00:00:00Z' }, { id: 'a', started_at: '2026-12-01T00:00:00Z' }, { id: 'c', started_at: '2026-12-03T00:00:00Z' }];
  const reviews = [{ lesson_id: 'a', quality: 5 }, { lesson_id: 'a', quality: 1 }, { lesson_id: 'b', quality: 4 }, { lesson_id: 'x', quality: 5 }, { lesson_id: null, quality: 5 }];
  const s = lessonStats(reviews, lessons);
  assert.deepEqual(s.map((x) => x.id), ['a', 'b'], '復習のない授業・不明な授業は出さない／古い順');
  assert.deepEqual([s[0].n, s[0].accuracy, s[0].avgQuality], [2, 0.5, 3]);
  assert.deepEqual([s[1].accuracy, s[1].avgQuality], [1, 4]);
});
test('lessonStats: 最新 max 件だけ／空でも落ちない', () => {
  const lessons = Array.from({ length: 5 }, (_, i) => ({ id: `l${i}`, started_at: `2026-12-0${i + 1}T00:00:00Z` }));
  const reviews = lessons.map((l) => ({ lesson_id: l.id, quality: 4 }));
  assert.deepEqual(lessonStats(reviews, lessons, 3).map((x) => x.id), ['l2', 'l3', 'l4']);
  assert.deepEqual(lessonStats(null, null), []);
});
test('masteryDistribution: 習得度0〜5の件数（範囲外は丸める）', () => {
  assert.deepEqual(masteryDistribution([{ mastery: 0 }, { mastery: 2 }, { mastery: 2 }, { mastery: 9 }, { mastery: -3 }, {}]), [3, 0, 2, 0, 0, 1]);
  assert.deepEqual(masteryDistribution(null), [0, 0, 0, 0, 0, 0]);
});
