import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelState, masteryScore } from '../web/levels.js';

const levels = JSON.parse(readFileSync(new URL('../web/levels/th.json', import.meta.url), 'utf8'));

test('レベル定義: 21段階・連番・単語数は増加・必須項目あり', () => {
  assert.equal(levels.length, 21);
  levels.forEach((l, i) => { assert.equal(l.lv, i + 1); assert.ok(l.name && l.stage && l.can && l.vocab > 0); if (i) assert.ok(l.vocab > levels[i - 1].vocab); });
});
test('習得語数: 習得度4以上で1語、途中は按分', () => {
  assert.equal(masteryScore([{ mastery: 4 }, { mastery: 5 }, { mastery: 2 }, { mastery: 0 }]), 2.5);
  assert.equal(masteryScore([]), 0);
});
test('レベル判定: 修了の目安に届くと次のレベル。進捗と残りを返す', () => {
  const a = levelState(levels, 0); assert.equal(a.level.lv, 1); assert.equal(a.next.lv, 2); assert.equal(a.progress, 0); assert.equal(a.toNext, 30);
  const b = levelState(levels, 15); assert.equal(b.level.lv, 1); assert.equal(b.progress, 0.5); assert.equal(b.toNext, 15);
  const c = levelState(levels, 30); assert.equal(c.level.lv, 2); assert.equal(c.progress, 0);
  const d = levelState(levels, 99999); assert.equal(d.level.lv, 21); assert.equal(d.next, null); assert.equal(d.done, true);
});

import { tierOf } from '../web/mascot.js';
test('衣装の段階: 3レベルごとに1〜7', () => {
  assert.deepEqual([1, 3, 4, 9, 10, 18, 19, 21, 99].map(tierOf), [1, 1, 2, 3, 4, 6, 7, 7, 7]);
});
