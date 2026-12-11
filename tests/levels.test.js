import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelFor, masteryScore } from '../web/levels.js';

const levels = JSON.parse(readFileSync(new URL('../web/levels/th.json', import.meta.url), 'utf8'));

test('レベル定義: 21段階・連番・単語数は増加・必須項目あり', () => {
  assert.equal(levels.length, 21);
  levels.forEach((l, i) => { assert.equal(l.lv, i + 1); assert.ok(l.name && l.stage && l.can && l.vocab > 0); if (i) assert.ok(l.vocab > levels[i - 1].vocab); });
});
test('習得語数: 習得度4以上で1語、途中は按分', () => {
  assert.equal(masteryScore([{ mastery: 4 }, { mastery: 5 }, { mastery: 2 }, { mastery: 0 }]), 2.5);
  assert.equal(masteryScore([]), 0);
});
test('レベル判定: 保存されたレベルを基準に、進捗・残り・受験可否を返す', () => {
  const a = levelFor(levels, 1, 0); assert.equal(a.level.lv, 1); assert.equal(a.next.lv, 2); assert.equal(a.progress, 0); assert.equal(a.toNext, 30); assert.equal(a.ready, false);
  const b = levelFor(levels, 1, 15); assert.equal(b.progress, 0.5); assert.equal(b.toNext, 15);
  const c = levelFor(levels, 1, 30); assert.equal(c.level.lv, 1); assert.equal(c.ready, true); assert.equal(c.progress, 1);   // 目安に届いても、合格するまでレベルは上がらない
  const d = levelFor(levels, 2, 30); assert.equal(d.level.lv, 2); assert.equal(d.progress, 0); assert.equal(d.ready, false);
  const e = levelFor(levels, 21, 99999); assert.equal(e.max, true); assert.equal(e.ready, false); assert.equal(e.next, null);
  assert.equal(levelFor(levels, 0, 0).level.lv, 1); assert.equal(levelFor(levels, 99, 0).level.lv, 21);
});

import { tierOf } from '../web/mascot.js';
test('衣装の段階: 3レベルごとに1〜7', () => {
  assert.deepEqual([1, 3, 4, 9, 10, 18, 19, 21, 99].map(tierOf), [1, 1, 2, 3, 4, 6, 7, 7, 7]);
});
