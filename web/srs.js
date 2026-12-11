// 単語帳の自己採点で使う間隔反復。サーバー側 supabase/functions/_shared/srs.ts の review() と同じ規則（tests/srs-parity.test.js が一致を確認する）。
export const REVIEW_LADDER_DAYS = [1, 4, 14, 30, 90, 180];
const ladder = (stage) => REVIEW_LADDER_DAYS[Math.min(Math.max(stage, 0), REVIEW_LADDER_DAYS.length - 1)];

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function review(state, quality, today) {
  if (!Number.isInteger(quality) || quality < 0 || quality > 5) throw new RangeError('quality must be 0..5');
  let { repetitions } = state; let intervalDays; let mastery = state.mastery;
  if (quality < 3) { repetitions = 0; intervalDays = ladder(0); }
  else if (quality === 3) intervalDays = ladder(Math.max(repetitions - 1, 0));
  else { intervalDays = ladder(repetitions); repetitions += 1; }
  intervalDays = Math.min(Math.max(intervalDays, 1), 365);
  if (quality >= 4) mastery += 1; else if (quality < 3) mastery -= 1;
  mastery = Math.min(5, Math.max(0, mastery));
  return { mastery, ease: state.ease, intervalDays, repetitions, nextReviewDate: addDays(today, intervalDays) };
}
