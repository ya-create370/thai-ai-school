import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanForSpeech, splitByScript } from '../web/speech.js';

const th = { lang: 'th-TH', script: '[\\u0E00-\\u0E7F]' };

test('cleanForSpeech: ローマ字の読み（括弧内）・記号・コードを除く', () => {
  assert.equal(cleanForSpeech('**ขอบคุณ** (khòop-khun) です'), 'ขอบคุณ です');
  assert.equal(cleanForSpeech('# 見出し\n本文'), '見出し 本文');
  assert.equal(cleanForSpeech('これは (テスト) です'), 'これは (テスト) です', '日本語の括弧は残す');
});
test('splitByScript: タイ語と日本語を別の声に分ける', () => {
  const r = splitByScript('「สวัสดีครับ」は「こんにちは」の意味です。', th, 'ja-JP');
  assert.deepEqual(r.map((x) => x.lang), ['th-TH', 'ja-JP']);   // 冒頭の「だけの断片は読まない
  const r2 = splitByScript('意味は สวัสดี です', th, 'ja-JP');
  assert.deepEqual(r2.map((x) => x.lang), ['ja-JP', 'th-TH', 'ja-JP']);
  assert.equal(r[0].text, 'สวัสดีครับ');
});
test('splitByScript: タイ語の語間スペースは1つのまとまりにする／記号だけの断片は読まない', () => {
  const r = splitByScript('ไม่ เป็น ไร 。', th, 'ja-JP');
  assert.deepEqual(r, [{ text: 'ไม่ เป็น ไร', lang: 'th-TH' }]);
});
test('splitByScript: 日本語だけ・空文字', () => {
  assert.deepEqual(splitByScript('次の問題です', th, 'ja-JP'), [{ text: '次の問題です', lang: 'ja-JP' }]);
  assert.deepEqual(splitByScript('', th, 'ja-JP'), []);
});

import { pcmToWav, toPlayable } from '../web/speech.js';
test('pcmToWav: 44バイトのWAVヘッダ（RIFF/WAVE/24kHz/16bit/モノラル）を付ける', () => {
  const w = pcmToWav(new Uint8Array([1, 2, 3, 4]), 24000);
  const dv = new DataView(w.buffer);
  assert.equal(w.length, 48);
  assert.equal(String.fromCharCode(...w.slice(0, 4)), 'RIFF'); assert.equal(String.fromCharCode(...w.slice(8, 12)), 'WAVE');
  assert.equal(dv.getUint32(24, true), 24000); assert.equal(dv.getUint16(34, true), 16); assert.equal(dv.getUint32(40, true), 4);
});
test('toPlayable: wavはそのまま、L16(PCM)はWAVにする', () => {
  const b64 = Buffer.from([1, 2, 3, 4]).toString('base64');
  assert.equal(toPlayable(b64, 'audio/wav').bytes.length, 4);
  const p = toPlayable(b64, 'audio/l16; rate=24000; channels=1');
  assert.equal(p.type, 'audio/wav'); assert.equal(p.bytes.length, 48);
});
