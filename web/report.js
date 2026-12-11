// 学習レポートの集計（AIを使わず、DBの値だけから数える純関数）。
export function buildReport({ lessons = [], vocab = [], grammar = [], mistakes = [], sinceIso = null, today }) {
  const inPeriod = (iso) => !sinceIso || (iso && iso >= sinceIso);
  const ls = lessons.filter((l) => inPeriod(l.started_at));
  const newWords = vocab.filter((v) => inPeriod(v.created_at)).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const c = vocab.reduce((a, v) => a + (v.correct_count || 0), 0), w = vocab.reduce((a, v) => a + (v.wrong_count || 0), 0);
  const categories = {};
  for (const m of mistakes.filter((x) => inPeriod(x.created_at))) categories[m.category] = (categories[m.category] || 0) + 1;
  return {
    lessonCount: ls.length,
    turns: ls.reduce((a, l) => a + (l.turn_count || 0), 0),
    summaries: ls.filter((l) => l.summary).slice(0, 3).map((l) => ({ date: l.started_at, text: l.summary })),
    newWords,
    newGrammar: grammar.filter((g) => inPeriod(g.created_at)).length,
    mastered: vocab.filter((v) => v.mastery >= 4).length,
    totalWords: vocab.length,
    due: vocab.filter((v) => v.next_review_date && v.next_review_date <= today).length,
    accuracy: c + w > 0 ? c / (c + w) : null,
    weak: vocab.filter((v) => (v.wrong_count || 0) > 0).sort((a, b) => b.wrong_count - a.wrong_count).slice(0, 5),
    categories,
  };
}
