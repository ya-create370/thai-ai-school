import test from 'node:test';
import assert from 'node:assert/strict';
import { milestone, pickIndex, streakDays, timeOfDay } from '../web/cheer.js';

test('連続日数: 今日から数える。今日がまだなら昨日から', () => {
  assert.equal(streakDays(['2026-12-11', '2026-12-10', '2026-12-09'], '2026-12-11'), 3);
  assert.equal(streakDays(['2026-12-10', '2026-12-09'], '2026-12-11'), 2);
  assert.equal(streakDays(['2026-12-08'], '2026-12-11'), 0);
  assert.equal(streakDays(['2026-12-11', '2026-12-09'], '2026-12-11'), 1);
  assert.equal(streakDays([], '2026-12-11'), 0);
  assert.equal(streakDays(['2026-12-31', '2026-12-30'], '2027-01-01'), 2);
});
test('一言の選択は同じ入力で安定し、範囲内', () => {
  assert.equal(pickIndex('2026-12-11', 10), pickIndex('2026-12-11', 10));
  for (const s of ['a', '2026-12-12', 'xyz']) assert.ok(pickIndex(s, 6) >= 0 && pickIndex(s, 6) < 6);
});
test('時間帯と節目', () => {
  assert.equal(timeOfDay(8), 'morning'); assert.equal(timeOfDay(13), 'day');
  assert.equal(timeOfDay(19), 'evening'); assert.equal(timeOfDay(2), 'night');
  assert.equal(milestone(7), 7); assert.equal(milestone(8), 0);
});
