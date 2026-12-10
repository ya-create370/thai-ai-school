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
