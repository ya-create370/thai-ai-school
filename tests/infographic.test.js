import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, infographicSvg } from '../web/infographic.js';

const L = { app: 'App', title: '学習レポート', period: '今週', date: '12/11', cheer: '応援', lessons: '授業', newWords: '新語', mastered: '定着', due: '復習', newList: '新しい単語', weak: '苦手', kinds: '誤り', none: 'なし', kindNames: { grammar: '文法' } };
test('図解: 値がエスケープされ、象の画像と統計が入る', () => {
  const r = { lessonCount: 2, newWords: [{ term: '<b>สวัสดี</b>', meaning: 'a&b' }], mastered: 1, due: 3, weak: [{ term: 'x', meaning: 'y' }], categories: { grammar: 2 } };
  const svg = infographicSvg(r, L, 'data:image/png;base64,AAAA');
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
  assert.ok(!svg.includes('<b>') && svg.includes('&lt;b&gt;') && svg.includes('a&amp;b'));
  assert.ok(svg.includes('data:image/png;base64,AAAA') && svg.includes('文法'));
});
test('図解: データが空でも崩れない／象なし', () => {
  const svg = infographicSvg({ lessonCount: 0, newWords: [], mastered: 0, due: 0, weak: [], categories: {} }, L, null);
  assert.ok(svg.includes('なし') && !svg.includes('<image'));
  assert.equal(esc(`"'`), '&quot;&#39;');
});
