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
