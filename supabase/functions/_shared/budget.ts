import { CONFIG } from './config.ts';
import { addDays } from './srs.ts';

export type BudgetLevel = 'ok' | 'warn70' | 'warn90' | 'exceeded';
export interface BudgetStatus { used_jpy: number; limit_jpy: number; ratio: number; level: BudgetLevel }

export function estimateCostJpy(inputTokens: number, outputTokens: number): number {
  const p = CONFIG.PRICING_JPY_PER_MTOKENS;
  const cost = (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
  return Math.round(cost * 10_000) / 10_000;
}

export function estimateTtsCostJpy(inputTokens: number, outputTokens: number): number {
  const p = CONFIG.PRICING_TTS_JPY_PER_MTOKENS;
  return Math.round(((inputTokens * p.input + outputTokens * p.output) / 1_000_000) * 10_000) / 10_000;
}

export function budgetStatus(usedJpy: number, limitJpy: number): BudgetStatus {
  const [w1, w2] = CONFIG.BUDGET_WARN_LEVELS;
  const ratio = limitJpy > 0 ? usedJpy / limitJpy : 1;
  let level: BudgetLevel = 'ok';
  if (ratio >= 1) level = 'exceeded';
  else if (ratio >= w2) level = 'warn90';
  else if (ratio >= w1) level = 'warn70';
  return { used_jpy: Math.round(usedJpy * 100) / 100, limit_jpy: limitJpy, ratio: Math.round(ratio * 1000) / 1000, level };
}

/** 当月の開始時刻（設定タイムゾーンの1日0時）を ISO で返す。 */
export function monthStartIso(todayInTz: string): string {
  return `${todayInTz.slice(0, 7)}-01T00:00:00${CONFIG.TIMEZONE_OFFSET}`;
}

export function isRateLimited(recentCalls: number): boolean {
  return recentCalls >= CONFIG.RATE_LIMIT.MAX_CALLS;
}

export { addDays };

export function estimateLiveCostJpy(inputTokens: number, outputTokens: number): number {
  const p = CONFIG.PRICING_LIVE_JPY_PER_MTOKENS;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}
