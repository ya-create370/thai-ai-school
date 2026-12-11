// レベル（目安）の計算。定義は web/levels/<学習言語>.json。各レベルの vocab は「そのレベルを修了する目安の習得語数（累計）」。
// テストなしの段階では、習得語数だけで決める（コードが数える）。

/** 習得語数（目安）: 各単語の習得度(0〜5)を 0〜1 に換算（習得度4以上で1語）して合計する */
export function masteryScore(vocab) {
  return vocab.reduce((a, v) => a + Math.min(Math.max(v.mastery || 0, 0), 4) / 4, 0);
}

/** levels: [{lv, vocab, ...}]（昇順）。storedLv: 保存されている現在のレベル（進級テストに合格すると上がる）。score: 習得語数。
 *  level=いまのレベル、progress=そのレベル内の進み具合(0〜1)、toNext=修了の目安まであと何語、
 *  ready=目安に届いて進級テストを受けられる、max=最高レベル */
export function levelFor(levels, storedLv, score) {
  const i = Math.min(Math.max(Number(storedLv) || 1, 1), levels.length) - 1;
  const cur = levels[i], base = i === 0 ? 0 : levels[i - 1].vocab, max = i === levels.length - 1;
  return { level: cur, next: levels[i + 1] || null, max, ready: !max && score >= cur.vocab,
    progress: Math.min(1, Math.max(0, (score - base) / (cur.vocab - base))), toNext: Math.max(0, Math.ceil(cur.vocab - score)) };
}
