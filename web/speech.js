// 音声まわりの純粋関数（ブラウザAPIに依存しない部分）。テストは tests/speech.test.js。

/** 読み上げに向かない記号・ローマ字の読み（括弧内）などを取り除く。 */
export function cleanForSpeech(text) {
  return String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_#`>|~]/g, '')
    .replace(/[(（][A-Za-zÀ-ɏḀ-ỿ\s'’.,\-/]+[)）]/g, ' ') // ローマ字表記の読みは読み上げない
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 文字種で分割して、言語ごとの声で読めるようにする。
 * target: { lang, script }  script は学習言語の文字にマッチする正規表現の文字クラス（例: '[\\u0E00-\\u0E7F]'）
 */
export function splitByScript(text, target, nativeLang) {
  const clean = cleanForSpeech(text);
  const sc = target.script;
  const re = new RegExp(`${sc}(?:[\\s.,!?、。]*${sc})*`, 'g');
  const out = [];
  let last = 0;
  const push = (s, lang) => { const t = s.trim(); if (t && /[\p{L}\p{N}]/u.test(t)) out.push({ text: t, lang }); };
  for (const m of clean.matchAll(re)) {
    push(clean.slice(last, m.index), nativeLang);
    push(m[0], target.lang);
    last = m.index + m[0].length;
  }
  push(clean.slice(last), nativeLang);
  return out;
}

/** base64 → バイト列 */
export function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 生のPCM（16bit・モノラル）にWAVヘッダを付ける。サンプルレートは mime の rate= から読む（無ければ24000）。 */
export function pcmToWav(pcm, rate = 24000) {
  const h = new DataView(new ArrayBuffer(44));
  const w = (o, str) => { for (let i = 0; i < str.length; i++) h.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); h.setUint32(4, 36 + pcm.length, true); w(8, 'WAVEfmt ');
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  w(36, 'data'); h.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(h.buffer), 0); out.set(pcm, 44);
  return out;
}

/** APIの音声（mime付き）を、<audio> で再生できる { bytes, type } にそろえる。 */
export function toPlayable(b64, mime) {
  const bytes = b64ToBytes(b64);
  if (/l16|pcm/i.test(mime)) {
    const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
    return { bytes: pcmToWav(bytes, rate), type: 'audio/wav' };
  }
  return { bytes, type: mime || 'audio/wav' };
}

/** 録音データ（Float32）を別のサンプルレートへ（平均で間引く）。 */
export function downsample(input, inRate, outRate) {
  if (outRate >= inRate) return input;
  const ratio = inRate / outRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio), end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

/** Float32(-1〜1) → 16bit PCM（リトルエンディアン）。 */
export function floatToPcm16(f32) {
  const out = new Uint8Array(f32.length * 2);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < f32.length; i++) {
    const v = Math.max(-1, Math.min(1, f32[i]));
    dv.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return out;
}

export function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * 話し終わりの検知（無音で確定）。chunkごとの音量(RMS)を feed に渡す。
 * 戻り値の state: 'waiting'（まだ話していない）| 'speaking' | 'end'（話し終わり）| 'timeout'（何も話されなかった）
 */
export function makeVad({ chunkSec, calibrateSec = 0.3, minThreshold = 0.012, silenceSec = 0.8, maxSpeechSec = 25, maxWaitSec = 10, minSpeechSec = 0.25 }) {
  let elapsed = 0, baseSum = 0, baseN = 0, threshold = minThreshold, speaking = false, speech = 0, silence = 0, spoke = 0;
  return {
    get speaking() { return speaking; },
    feed(rms) {
      elapsed += chunkSec;
      if (elapsed <= calibrateSec) { baseSum += rms; baseN += 1; threshold = Math.max(minThreshold, (baseSum / baseN) * 3); return 'waiting'; }
      if (rms > threshold) { speaking = true; spoke += chunkSec; speech += chunkSec; silence = 0; }
      else if (speaking) { silence += chunkSec; speech += chunkSec; }
      if (speaking && spoke >= minSpeechSec && silence >= silenceSec) return 'end';
      if (speaking && speech >= maxSpeechSec) return 'end';
      if (!speaking && elapsed >= maxWaitSec) return 'timeout';
      return speaking ? 'speaking' : 'waiting';
    },
  };
}

/** 読み上げ用に、文の区切りで短いまとまりに分ける（最初の音声を早く出すため）。最大 maxParts 個。 */
export function chunkForTts(text, maxChars = 110, maxParts = 4) {
  const sentences = String(text).split(/(?<=[。！？!?\n])/).map((x) => x.trim()).filter(Boolean);
  const total = sentences.join('').length;
  const limit = Math.max(maxChars, Math.ceil(total / maxParts));
  const out = [];
  let cur = '';
  for (const s of sentences) {
    if (cur && (cur + s).length > limit) { out.push(cur); cur = s; } else cur += (cur ? ' ' : '') + s;
  }
  if (cur) out.push(cur);
  while (out.length > maxParts) { const last = out.pop(); out[out.length - 1] += ' ' + last; }   // 個数の上限を必ず守る
  return out;
}

/** 16bit PCM（リトルエンディアン）→ Float32。再生用。 */
export function pcm16ToFloat(bytes) {
  const n = bytes.length >> 1;
  const out = new Float32Array(n);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true) / 32768;
  return out;
}

/** 音声会話の文字起こしを整える（モデルが混ぜる "undefined" や余分な空白を除く）。 */
export function cleanTranscript(s) {
  return String(s || '').replace(/\bundefined\b/g, '').replace(/\s+/g, ' ').trim();
}

/** Liveのusageから、そのターンの入力・出力トークンを取り出す（出力＝合計−入力。思考トークンを含める）。 */
export function liveUsageTokens(u) {
  const input = Number(u?.promptTokenCount) || 0;
  const total = Number(u?.totalTokenCount) || 0;
  return { input, output: Math.max(0, total - input) };
}

/** 文の中の学習言語の語句（連続する学習言語の文字のまとまり）を、重複なしで取り出す。お手本の再生用。 */
export function targetSegments(text, target) {
  const sc = target.script;
  const re = new RegExp(`${sc}(?:[\\s.,!?、。]*${sc})*`, 'g');
  const seen = new Set(); const out = [];
  for (const m of String(text || '').matchAll(re)) {
    const t = m[0].replace(/\s+/g, ' ').trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out;
}
