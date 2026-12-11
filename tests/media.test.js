import test from 'node:test';
import assert from 'node:assert/strict';
import { interpret, photoLearn } from '../supabase/functions/_shared/handlers.ts';

function env({ used = 0, text } = {}) {
  const st = { calls: [], usage: [] };
  const repo = {
    getProfile: async () => ({ native_language: 'ja', target_language: 'th', profile_summary: '', monthly_budget_jpy: null }),
    usageSince: async () => used, recentCalls: async () => 0, logUsage: async (a) => { st.usage.push(a); },
  };
  const callMedia = async (req) => { st.calls.push(req); return { text, inputTokens: 800, outputTokens: 120 }; };
  return { d: { repo, callMedia, now: () => new Date('2026-12-11T05:00:00Z'), modelName: 'm' }, st };
}
const okAudio = { audio: 'QUJD', mime: 'audio/wav' };

test('通訳: 聞く（学習言語→母語）。方向がプロンプトに入り、利用量が記録される', async () => {
  const { d, st } = env({ text: JSON.stringify({ source_text: 'สวัสดีครับ', translation: 'こんにちは', reading: 'sawatdee khrap', uncertain: false }) });
  const r = await interpret(d, { ...okAudio, direction: 'listen' });
  assert.equal(r.status, 200); assert.equal(r.body.translation, 'こんにちは'); assert.equal(r.body.empty, false);
  assert.ok(st.calls[0].system.includes('話されているのは主に') && st.calls[0].system.includes('タイ語'));
  assert.equal(st.usage[0].fn, 'interpret'); assert.equal(st.calls[0].media.data, 'QUJD');
});
test('通訳: 話す（母語→学習言語）は方向が逆。何も話されていなければ empty', async () => {
  const { d, st } = env({ text: JSON.stringify({ source_text: '', translation: '', reading: '', uncertain: false }) });
  const r = await interpret(d, { ...okAudio, direction: 'speak' });
  assert.equal(r.body.empty, true); assert.ok(st.calls[0].system.includes('日本語') && st.calls[0].system.includes('タイ語に訳す'));
});
test('通訳: 不正な入力は400、予算超過は402でAIを呼ばない、AI出力が不正なら502', async () => {
  const e1 = env({ text: '{}' });
  assert.equal((await interpret(e1.d, { audio: '', mime: 'audio/wav' })).status, 400);
  assert.equal((await interpret(e1.d, { audio: 'QUJD', mime: 'text/plain' })).status, 400);
  assert.equal((await interpret(e1.d, okAudio)).status, 502);
  const e2 = env({ used: 3000, text: '{}' });
  assert.equal((await interpret(e2.d, okAudio)).status, 402); assert.equal(e2.st.calls.length, 0);
});

test('写真: 語を抽出し、重複・空の語は除く', async () => {
  const items = [{ term: 'ราคา', reading: 'raakhaa', meaning: '値段' }, { term: 'ราคา', reading: 'x', meaning: '重複' }, { term: 'ลดราคา', reading: 'lot raakhaa', meaning: '値引き', example: 'ลด 50%' }];
  const { d, st } = env({ text: JSON.stringify({ scene: '値札', items }) });
  const r = await photoLearn(d, { image: 'QUJD', mime: 'image/jpeg' });
  assert.equal(r.status, 200); assert.equal(r.body.items.length, 2); assert.equal(r.body.items[1].example, 'ลด 50%');
  assert.equal(st.usage[0].fn, 'photo-learn'); assert.equal(st.calls[0].media.mime, 'image/jpeg');
});
test('写真: 文字がなければ items は空。不正な入力・大きすぎる画像・不正なAI出力はエラー', async () => {
  const e1 = env({ text: JSON.stringify({ scene: '空', items: [] }) });
  assert.deepEqual((await photoLearn(e1.d, { image: 'QUJD', mime: 'image/png' })).body.items, []);
  assert.equal((await photoLearn(e1.d, { image: 'QUJD', mime: 'image/gif' })).status, 400);
  assert.equal((await photoLearn(e1.d, { image: 'A'.repeat(2_600_000), mime: 'image/jpeg' })).body.error, 'image_too_large');
  const e2 = env({ text: JSON.stringify({ scene: 'x', items: Array.from({ length: 9 }, (_, i) => ({ term: `t${i}`, reading: '', meaning: 'm' })) }) });
  assert.equal((await photoLearn(e2.d, { image: 'QUJD', mime: 'image/jpeg' })).status, 502);
});
