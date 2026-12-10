// 間隔反復（忘却曲線にもとづく段階式）と習得度の計算。「AIは教える、コードは数える」。
// Deno（Edge Functions）と Node（テスト）の両方で動く純粋関数だけを置く。

export interface SrsState {
  mastery: number;       // 0〜5
  ease: number;          // >= 1.3
  intervalDays: number;
  repetitions: number;
}

export interface SrsResult extends SrsState {
  nextReviewDate: string; // YYYY-MM-DD
}

export const INITIAL_STATE: SrsState = { mastery: 0, ease: 2.5, intervalDays: 0, repetitions: 0 };
const MAX_INTERVAL_DAYS = 365;
/** 復習の間隔（日）。覚えた直後ほど短く、定着するほど空ける。段階は repetitions（連続して思い出せた回数）。 */
export const REVIEW_LADDER_DAYS = [1, 4, 14, 30, 90, 180];
const ladder = (stage: number) => REVIEW_LADDER_DAYS[Math.min(Math.max(stage, 0), REVIEW_LADDER_DAYS.length - 1)];

/** 観測された回答から品質(0〜5)を決める。回答が無ければ null（SM-2を進めない）。 */
export function qualityFromObservation(o: { attempts: number; correct: number; hintUsed: boolean }): number | null {
  if (!Number.isInteger(o.attempts) || o.attempts <= 0) return null;
  const correct = Math.min(Math.max(o.correct, 0), o.attempts);
  const ratio = correct / o.attempts;
  if (ratio === 1) return o.hintUsed ? 4 : 5;
  if (ratio >= 0.5) return 3;
  if (ratio > 0) return 2;
  return 1;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** 指定タイムゾーンの「今日」を YYYY-MM-DD で返す。 */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** 新規に紹介しただけの項目（出題なし）: 明日に1回目の復習。 */
export function introduce(today: string): SrsResult {
  return { ...INITIAL_STATE, nextReviewDate: addDays(today, 1) };
}

/**
 * 段階式の1ステップ。
 * - 品質4以上（楽に思い出せた）: 次の段階へ進む（1→4→14→30→90→180日）
 * - 品質3（あやしかった）: 同じ段階の間隔でもう一度
 * - 品質2以下（忘れた）: 最初の段階（翌日）に戻る
 */
export function review(state: SrsState, quality: number, today: string): SrsResult {
  if (!Number.isInteger(quality) || quality < 0 || quality > 5) throw new RangeError('quality must be 0..5');
  let { repetitions } = state;
  let intervalDays: number;
  let mastery = state.mastery;

  if (quality < 3) {
    repetitions = 0;
    intervalDays = ladder(0);
  } else if (quality === 3) {
    intervalDays = ladder(Math.max(repetitions - 1, 0));   // 進めず、直前の段階の間隔でやり直す
  } else {
    intervalDays = ladder(repetitions);
    repetitions += 1;
  }
  intervalDays = Math.min(Math.max(intervalDays, 1), MAX_INTERVAL_DAYS);

  if (quality >= 4) mastery += 1;
  else if (quality < 3) mastery -= 1;
  mastery = Math.min(5, Math.max(0, mastery));

  return { mastery, ease: state.ease, intervalDays, repetitions, nextReviewDate: addDays(today, intervalDays) };
}

/** 観測に基づき、既存状態（無ければ新規）を更新する。出題が無ければ既存状態を保つ。 */
export function applyObservation(
  existing: SrsState & { nextReviewDate?: string | null } | null,
  obs: { attempts: number; correct: number; hintUsed: boolean },
  today: string,
): SrsResult & { quality: number | null; prevIntervalDays: number } {
  const quality = qualityFromObservation(obs);
  const prevIntervalDays = existing?.intervalDays ?? 0;
  if (quality === null) {
    if (!existing) return { ...introduce(today), quality: null, prevIntervalDays };
    return {
      mastery: existing.mastery, ease: existing.ease, intervalDays: existing.intervalDays,
      repetitions: existing.repetitions,
      nextReviewDate: existing.nextReviewDate ?? addDays(today, Math.max(existing.intervalDays, 1)),
      quality: null, prevIntervalDays,
    };
  }
  const r = review(existing ?? INITIAL_STATE, quality, today);
  return { ...r, quality, prevIntervalDays };
}
