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

import { downsample, floatToPcm16, bytesToB64, makeVad } from '../web/speech.js';
test('downsample: 48kHz→16kHz で長さが1/3になる', () => {
  const out = downsample(new Float32Array(4800).fill(0.5), 48000, 16000);
  assert.equal(out.length, 1600); assert.ok(Math.abs(out[0] - 0.5) < 1e-6);
});
test('floatToPcm16: 範囲外はクリップし、16bitに変換する', () => {
  const b = floatToPcm16(new Float32Array([0, 1, -1, 2]));
  const dv = new DataView(b.buffer);
  assert.deepEqual([dv.getInt16(0, true), dv.getInt16(2, true), dv.getInt16(4, true), dv.getInt16(6, true)], [0, 32767, -32768, 32767]);
});
test('bytesToB64: 大きな配列でも変換できる', () => {
  assert.equal(bytesToB64(new Uint8Array(100000)).length, Math.ceil(100000 / 3) * 4);
});
test('VAD: 話して無音が続くと end／何も話さないと timeout／雑音だけでは始まらない', () => {
  const c = 0.1;
  let v = makeVad({ chunkSec: c }); let s = 'waiting';
  for (let i = 0; i < 5; i++) s = v.feed(0.001);          // 校正（静か）
  for (let i = 0; i < 10; i++) s = v.feed(0.1);           // 話す
  assert.equal(s, 'speaking');
  for (let i = 0; i < 7; i++) s = v.feed(0.001);          // 無音 0.7秒
  assert.equal(s, 'speaking');
  s = v.feed(0.001); s = v.feed(0.001);                    // 0.8秒を超える
  assert.equal(s, 'end');
  v = makeVad({ chunkSec: c, maxWaitSec: 2 }); s = 'waiting';
  for (let i = 0; i < 30; i++) { s = v.feed(0.002); if (s === 'timeout') break; }
  assert.equal(s, 'timeout');
});
test('VAD: 短すぎる音（0.25秒未満）では確定しない', () => {
  const v = makeVad({ chunkSec: 0.1 });
  for (let i = 0; i < 4; i++) v.feed(0.001);
  v.feed(0.2);                                              // 0.1秒だけ音
  let s; for (let i = 0; i < 20; i++) s = v.feed(0.001);
  assert.notEqual(s, 'end');
});

import { chunkForTts } from '../web/speech.js';
test('chunkForTts: 文の区切りで分け、最大個数を超えない／短い文は1つにまとめる', () => {
  assert.deepEqual(chunkForTts('はい。そうです。'), ['はい。 そうです。']);
  const long = Array.from({ length: 12 }, (_, i) => `これは${i}番目のとても長めの文章です。`.repeat(2)).join('');
  const parts = chunkForTts(long);
  assert.ok(parts.length <= 4 && parts.length >= 2);
  assert.equal(parts.join('').replace(/\s/g, ''), long.replace(/\s/g, ''), '内容が欠けない');
  assert.deepEqual(chunkForTts(''), []);
});

import { pcm16ToFloat, cleanTranscript, liveUsageTokens } from '../web/speech.js';
test('pcm16ToFloat: floatToPcm16 と往復して値が戻る', () => {
  const back = pcm16ToFloat(floatToPcm16(new Float32Array([0, 0.5, -0.5, 1])));
  assert.ok(Math.abs(back[1] - 0.5) < 1e-3 && Math.abs(back[2] + 0.5) < 1e-3 && back.length === 4);
});
test('cleanTranscript: undefined の混入と余分な空白を除く／単語の一部は残す', () => {
  assert.equal(cleanTranscript('では undefined  答えは'), 'では 答えは');
  assert.equal(cleanTranscript('undefinedX'), 'undefinedX');
  assert.equal(cleanTranscript(null), '');
});
test('liveUsageTokens: 出力＝合計−入力（思考トークンを含める）', () => {
  assert.deepEqual(liveUsageTokens({ promptTokenCount: 319, responseTokenCount: 184, totalTokenCount: 555 }), { input: 319, output: 236 });
  assert.deepEqual(liveUsageTokens(null), { input: 0, output: 0 });
});

import { targetSegments } from '../web/speech.js';
test('targetSegments: 学習言語の語句だけを重複なしで取り出す', () => {
  const th = { lang: 'th-TH', script: '[\\u0E00-\\u0E7F]' };
  assert.deepEqual(targetSegments('ホテルは \u0E42\u0E23\u0E07\u0E41\u0E23\u0E21 です。\u0E42\u0E23\u0E07\u0E41\u0E23\u0E21 と \u0E42\u0E23\u0E07\u0E40\u0E23\u0E35\u0E22\u0E19', th),
    ['\u0E42\u0E23\u0E07\u0E41\u0E23\u0E21', '\u0E42\u0E23\u0E07\u0E40\u0E23\u0E35\u0E22\u0E19']);
  assert.deepEqual(targetSegments('日本語だけ', th), []);
});
