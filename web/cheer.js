// 気持ちが上がる一言・連続日数など。文言はi18n側、ここは選び方の計算だけ（テストしやすい純関数）。

export function timeOfDay(hour) {
  return hour < 5 ? 'night' : hour < 11 ? 'morning' : hour < 17 ? 'day' : 'evening';
}

// 日付（YYYY-MM-DD、端末の日付）の一覧から、今日（まだなら昨日）から数えた連続日数を返す
export function streakDays(dates, today) {
  const set = new Set(dates);
  const d = new Date(`${today}T12:00:00`);
  const key = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  if (!set.has(key(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (set.has(key(d))) { n += 1; d.setDate(d.getDate() - 1); }
  return n;
}

// 文字列から安定した数を作る（同じ日・同じ授業なら同じ一言。開くたびに変わって落ち着かないのを避ける）
export function pickIndex(seed, count) {
  let h = 0;
  for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return count > 0 ? h % count : 0;
}

// 区切りの日数（励ましを強める）
export function milestone(n) {
  return [3, 7, 14, 30, 50, 100].includes(n) ? n : 0;
}
