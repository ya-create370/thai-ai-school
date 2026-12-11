// レベル（目安）の計算。定義は web/levels/<学習言語>.json。各レベルの vocab は「そのレベルを修了する目安の習得語数（累計）」。
// テストなしの段階では、習得語数だけで決める（コードが数える）。

/** 習得語数（目安）: 各単語の習得度(0〜5)を 0〜1 に換算（習得度4以上で1語）して合計する */
export function masteryScore(vocab) {
  return vocab.reduce((a, v) => a + Math.min(Math.max(v.mastery || 0, 0), 4) / 4, 0);
}

/** levels: [{lv, vocab, ...}]（昇順）。score: 習得語数。
 *  level=いまのレベル（修了の目安にまだ届いていない最初のレベル）、progress=そのレベル内の進み具合(0〜1)、toNext=修了まであと何語 */
export function levelState(levels, score) {
  const i = levels.findIndex((l) => score < l.vocab);
  if (i === -1) return { level: levels[levels.length - 1], next: null, progress: 1, toNext: 0, done: true };
  const base = i === 0 ? 0 : levels[i - 1].vocab;
  return { level: levels[i], next: levels[i + 1] || null, progress: Math.min(1, Math.max(0, (score - base) / (levels[i].vocab - base))), toNext: Math.ceil(levels[i].vocab - score), done: false };
}
