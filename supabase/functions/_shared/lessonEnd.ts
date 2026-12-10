// 授業終了: AIの検証済みJSONから、DBへ渡す保存ペイロードを作る。
// 習得度・復習日・正誤の加算は、ここ（コード）で確定する。

import { applyObservation, type SrsState } from './srs.ts';

// deno-lint-ignore no-explicit-any
type AnyRec = Record<string, any>;

export interface ExistingItem extends SrsState { nextReviewDate?: string | null }
export interface ExistingMaps {
  vocabulary: Map<string, ExistingItem>;   // key = term
  grammar: Map<string, ExistingItem>;      // key = pattern
  letters: Map<string, ExistingItem>;      // key = symbol
}

/** 回答回数の水増しを防ぐ上限: 1授業のターン数に対する妥当な範囲か。 */
export function plausibleAttempts(items: AnyRec[], turnCount: number): boolean {
  const total = items.reduce((s, i) => s + (i.attempts ?? 0), 0);
  return total <= turnCount * 5 + 5;
}

export function buildApplyPayload(args: {
  aiResult: AnyRec;
  existing: ExistingMaps;
  validRetestIds: Set<string>;
  today: string;
}): AnyRec {
  const { aiResult: ai, existing, validRetestIds, today } = args;
  const reviews: AnyRec[] = [];
  let total = 0, correctTotal = 0;

  const mapItems = (
    list: AnyRec[], keyField: string, itemType: 'vocabulary' | 'grammar' | 'letter', ex: Map<string, ExistingItem>,
  ) => list.map((it) => {
    const attempts = it.attempts ?? 0;
    const correct = Math.min(Math.max(it.correct ?? 0, 0), attempts);
    const r = applyObservation(ex.get(it[keyField]) ?? null, { attempts, correct, hintUsed: !!it.hint_used }, today);
    total += attempts; correctTotal += correct;
    if (r.quality !== null) {
      reviews.push({ item_type: itemType, item_key: it[keyField], quality: r.quality,
        prev_interval_days: r.prevIntervalDays, new_interval_days: r.intervalDays });
    }
    return { ...it, correct_delta: correct, wrong_delta: attempts - correct,
      mastery: r.mastery, ease: r.ease, interval_days: r.intervalDays, repetitions: r.repetitions,
      next_review_date: r.nextReviewDate };
  });

  const dedupe = <T extends AnyRec>(list: T[], key: string): T[] => {
    const seen = new Set<string>();
    return list.filter((i) => (seen.has(i[key]) ? false : (seen.add(i[key]), true)));
  };

  return {
    final_status: 'ended',
    summary: ai.summary,
    next_plan: ai.next_plan,
    profile_summary: ai.profile_summary,
    vocabulary: mapItems(dedupe(ai.vocabulary, 'term'), 'term', 'vocabulary', existing.vocabulary),
    grammar: mapItems(dedupe(ai.grammar, 'pattern'), 'pattern', 'grammar', existing.grammar),
    letters: mapItems(dedupe(ai.letters, 'symbol'), 'symbol', 'letter', existing.letters),
    mistakes: ai.mistakes,
    retests: (ai.retests as AnyRec[]).filter((r) => validRetestIds.has(String(r.mistake_id).toLowerCase())),
    skills: dedupe(ai.skills, 'skill'),
    reviews,
    test: { total, correct: correctTotal },
    ai_result: ai,
  };
}

/** AI要約ができなかった場合に、授業記録だけを保存して閉じるペイロード。 */
export function buildUnsummarizedPayload(): AnyRec {
  return { final_status: 'ended_unsummarized', summary: '', next_plan: '', test: { total: 0, correct: 0 } };
}
