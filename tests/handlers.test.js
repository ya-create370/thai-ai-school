import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonStart, lessonChat, lessonEnd, lessonSpeak, lessonListen, lessonLiveToken, lessonLiveLog, formatLessonContext } from '../supabase/functions/_shared/handlers.ts';
import { CONFIG } from '../supabase/functions/_shared/config.ts';
import { budgetStatus, estimateCostJpy } from '../supabase/functions/_shared/budget.ts';
import { AiError } from '../supabase/functions/_shared/ai.ts';
import { validResult } from './schema.test.js';

const MID = '11111111-2222-3333-4444-555555555555';

function makeEnv({ used = 0, recent = 0, profile = {}, lesson = null, aiTexts = [], applyFails = 0 } = {}) {
  const calls = { model: [], usage: [], applied: [], aiSaved: [] };
  const state = { lesson, used, applyFails };
  const repo = {
    getProfile: async () => ({ native_language: 'ja', target_language: 'th', profile_summary: '要約', monthly_budget_jpy: null, ...profile }),
    usageSince: async () => state.used,
    recentCalls: async () => recent,
    logUsage: async (a) => { calls.usage.push(a); state.used += a.usage.costJpy; },
    loadStartContext: async () => ({ vocabulary: [{ term: 'ก', reading: 'gor', meaning: 'k', mastery: 1 }], grammar: [], letters: [],
      mistakes: [{ id: MID, question: 'Q', correct_answer: 'A', category: 'prosody' }], next_plan: '前回計画', last_summary: '前回要約' }),
    createLesson: async ({ language, context }) => { state.lesson = { id: 'L1', language, status: 'active', turn_count: 0, context, transcript: [], ai_result: null }; return 'L1'; },
    getLesson: async (id) => (state.lesson && state.lesson.id === id ? structuredClone(state.lesson) : null),
    appendTurn: async (id, t) => {
      if (t.userText) { state.lesson.transcript.push({ role: 'user', text: t.userText, at: t.at }); state.lesson.turn_count++; }
      state.lesson.transcript.push({ role: 'model', text: t.modelText, at: t.at });
      return state.lesson.turn_count;
    },
    addLessonUsage: async () => {},
    getExisting: async () => ({ vocabulary: new Map(), grammar: new Map(), letters: new Map() }),
    saveAiResult: async (id, r) => { calls.aiSaved.push(r); state.lesson.ai_result = r; },
    applyResult: async (id, payload) => {
      if (state.applyFails > 0) { state.applyFails--; throw new Error('db down'); }
      calls.applied.push(payload); state.lesson.status = payload.final_status; return { already_applied: false };
    },
  };
  const texts = [...aiTexts];
  const callModel = async (req) => {
    calls.model.push(req);
    const next = texts.length ? texts.shift() : '次の問いです';
    if (next instanceof Error) throw next;
    return { text: next, inputTokens: 1000, outputTokens: 200 };
  };
  const ttsCalls = [];
  const callTts = async (text) => { ttsCalls.push(text); return { audioBase64: 'QUJD', mimeType: 'audio/wav', inputTokens: 20, outputTokens: 200 }; };
  calls.tts = ttsCalls;
  calls.transcribe = [];
  const callTranscribe = async (a) => { calls.transcribe.push(a); return { text: 'わかりません', inputTokens: 300, outputTokens: 5 }; };
  calls.live = [];
  const createLiveToken = async (a) => { calls.live.push(a); return { token: 'auth_tokens/fake' }; };
  const deps = { repo, callModel, callTts, callTranscribe, createLiveToken, now: () => new Date('2026-12-10T05:00:00Z'), modelName: 'test-model' };
  return { deps, calls, state };
}
const activeLesson = (over = {}) => ({ id: 'L1', language: 'th', status: 'active', turn_count: 3, context: { mistakes: [{ id: MID }] },
  transcript: [{ role: 'model', text: 'やあ', at: 'x' }, { role: 'user', text: 'こんにちは', at: 'x' }, { role: 'model', text: 'good', at: 'x' }], ai_result: null, ...over });

// ---------- 予算 ----------
test('予算: 70% / 90% / 100% の段階が正しい', () => {
  assert.equal(budgetStatus(2099, 3000).level, 'ok');
  assert.equal(budgetStatus(2100, 3000).level, 'warn70');
  assert.equal(budgetStatus(2700, 3000).level, 'warn90');
  assert.equal(budgetStatus(3000, 3000).level, 'exceeded');
  assert.equal(budgetStatus(1, 0).level, 'exceeded');
});
test('費用見積り: 入力/出力の単価から計算（保守的な単価）', () => {
  assert.equal(estimateCostJpy(1_000_000, 0), CONFIG.PRICING_JPY_PER_MTOKENS.input);
  assert.equal(estimateCostJpy(0, 1_000_000), CONFIG.PRICING_JPY_PER_MTOKENS.output);
});

// ---------- lesson-start ----------
test('start: 予算超過ならAIを呼ばず 402（授業は始まらない）', async () => {
  const { deps, calls } = makeEnv({ used: 3000 });
  const r = await lessonStart(deps);
  assert.equal(r.status, 402); assert.equal(r.body.error, 'budget_exceeded');
  assert.equal(calls.model.length, 0);
});
test('start: 利用者の月額上限（profile）が設定既定より優先される', async () => {
  const { deps, calls } = makeEnv({ used: 600, profile: { monthly_budget_jpy: 500 } });
  assert.equal((await lessonStart(deps)).status, 402); assert.equal(calls.model.length, 0);
});
test('start: 通常はAI呼び出し・利用量記録・授業作成。プロンプトに要約と復習対象と誤答idが入る', async () => {
  const { deps, calls, state } = makeEnv({ aiTexts: ['こんにちは！'] });
  const r = await lessonStart(deps);
  assert.equal(r.status, 200); assert.equal(r.body.lesson_id, 'L1'); assert.equal(r.body.message, 'こんにちは！');
  assert.equal(calls.usage.length, 1); assert.equal(calls.usage[0].fn, 'lesson-start');
  assert.equal(calls.model[0].maxOutputTokens, CONFIG.LIMITS.MAX_OUTPUT_TOKENS_START);
  const sys = calls.model[0].system;
  assert.ok(sys.includes('要約') && sys.includes('ก') && sys.includes(MID) && sys.includes('前回計画'));
  assert.ok(sys.includes('タイ語'), '言語名はデータ(languages.json)から差し込まれる');
  assert.equal(state.lesson.transcript[0].role, 'model');
});
test('start: 70%到達で警告レベルが返る', async () => {
  const { deps } = makeEnv({ used: 2200 });
  assert.equal((await lessonStart(deps)).body.budget.level, 'warn70');
});
test('start: 短時間に呼び出しが集中したら 429（AIを呼ばない）', async () => {
  const { deps, calls } = makeEnv({ recent: CONFIG.RATE_LIMIT.MAX_CALLS });
  const r = await lessonStart(deps);
  assert.equal(r.status, 429); assert.equal(calls.model.length, 0);
});
test('start: AI失敗は 502 で、授業は作られない', async () => {
  const { deps, state } = makeEnv({ aiTexts: [new AiError('ai_http_500', 500)] });
  const r = await lessonStart(deps);
  assert.equal(r.status, 502); assert.equal(state.lesson, null);
});

// ---------- lesson-chat ----------
test('chat: 正常系。最大出力トークン・直近文脈の制限が効き、利用量が記録される', async () => {
  const { deps, calls, state } = makeEnv({ lesson: activeLesson(), aiTexts: ['正解です'] });
  const r = await lessonChat(deps, { lesson_id: 'L1', message: 'สวัสดีครับ' });
  assert.equal(r.status, 200); assert.equal(r.body.message, '正解です'); assert.equal(r.body.turn_count, 4);
  assert.equal(calls.model[0].maxOutputTokens, CONFIG.LIMITS.MAX_OUTPUT_TOKENS_CHAT);
  assert.equal(calls.model[0].messages[0].role, 'user', '先頭はuser');
  assert.equal(calls.model[0].messages.at(-1).text, 'สวัสดีครับ');
  assert.equal(calls.usage[0].fn, 'lesson-chat');
  assert.equal(state.lesson.transcript.length, 5);
});
test('chat: 文脈は直近N件に制限される', async () => {
  const long = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'user' : 'model', text: 'm' + i, at: 'x' }));
  const { deps, calls } = makeEnv({ lesson: activeLesson({ transcript: long, turn_count: 10 }) });
  await lessonChat(deps, { lesson_id: 'L1', message: 'hi' });
  assert.ok(calls.model[0].messages.length <= CONFIG.LIMITS.MAX_CONTEXT_MESSAGES + 2);
});
test('chat: 最大ターン到達で 409、AIは呼ばない', async () => {
  const { deps, calls } = makeEnv({ lesson: activeLesson({ turn_count: CONFIG.LIMITS.MAX_TURNS_PER_LESSON }) });
  const r = await lessonChat(deps, { lesson_id: 'L1', message: 'hi' });
  assert.equal(r.status, 409); assert.equal(r.body.error, 'turn_limit_reached'); assert.equal(calls.model.length, 0);
});
test('chat: 予算超過 402 / 異常検知 429 / 長すぎる入力 400 / 終了済み 409 / 他人・存在しない授業 404', async () => {
  let e = makeEnv({ lesson: activeLesson(), used: 3500 });
  assert.equal((await lessonChat(e.deps, { lesson_id: 'L1', message: 'hi' })).status, 402);
  e = makeEnv({ lesson: activeLesson(), recent: 99 });
  assert.equal((await lessonChat(e.deps, { lesson_id: 'L1', message: 'hi' })).status, 429);
  e = makeEnv({ lesson: activeLesson() });
  assert.equal((await lessonChat(e.deps, { lesson_id: 'L1', message: 'あ'.repeat(CONFIG.LIMITS.MAX_USER_MESSAGE_CHARS + 1) })).status, 400);
  assert.equal((await lessonChat(e.deps, { lesson_id: 'L1', message: '  ' })).status, 400);
  assert.equal((await lessonChat(e.deps, { lesson_id: 'NOPE', message: 'hi' })).status, 404);
  e = makeEnv({ lesson: activeLesson({ status: 'ended' }) });
  assert.equal((await lessonChat(e.deps, { lesson_id: 'L1', message: 'hi' })).status, 409);
  assert.equal(e.calls.model.length, 0);
});
test('chat: AI失敗時は発話を保存せず 502（クライアントが再送できる）', async () => {
  const { deps, state } = makeEnv({ lesson: activeLesson(), aiTexts: [new AiError('ai_unreachable')] });
  const r = await lessonChat(deps, { lesson_id: 'L1', message: 'hi' });
  assert.equal(r.status, 502); assert.equal(state.lesson.transcript.length, 3);
});

// ---------- lesson-end ----------
test('end: 正常系。AI JSONを検証し、コードが復習日を計算して保存', async () => {
  const ai = validResult(); ai.retests = [{ mistake_id: MID, correct: true }, { mistake_id: '99999999-2222-3333-4444-555555555555', correct: true }];
  const { deps, calls } = makeEnv({ lesson: activeLesson(), aiTexts: [JSON.stringify(ai)] });
  const r = await lessonEnd(deps, { lesson_id: 'L1' });
  assert.equal(r.status, 200); assert.equal(r.body.status, 'saved');
  const p = calls.applied[0];
  assert.equal(p.final_status, 'ended');
  assert.equal(p.vocabulary[0].next_review_date, '2026-12-11');     // 新規・全問正解 → 1日後
  assert.equal(p.vocabulary[0].correct_delta, 2); assert.equal(p.vocabulary[0].mastery, 1);
  assert.equal(p.reviews[0].quality, 5);
  assert.deepEqual(p.retests.map((x) => x.mistake_id), [MID], '渡していないidの再テスト結果は捨てる');
  assert.equal(calls.usage[0].fn, 'lesson-end');
});
test('end: AIが壊れたJSONを返す→再試行→まだ不正なら 422 で保存しない', async () => {
  const bad = JSON.stringify({ summary: 'x' });
  const { deps, calls } = makeEnv({ lesson: activeLesson(), aiTexts: ['not json', bad, bad] });
  const r = await lessonEnd(deps, { lesson_id: 'L1' });
  assert.equal(r.status, 422); assert.equal(r.body.error, 'invalid_ai_output');
  assert.equal(calls.applied.length, 0);
  assert.equal(calls.model.length, CONFIG.LIMITS.END_AI_ATTEMPTS);
});
test('end: 1回目が不正でも2回目が正しければ保存される', async () => {
  const { deps, calls } = makeEnv({ lesson: activeLesson(), aiTexts: ['{"bad":1}', JSON.stringify(validResult())] });
  assert.equal((await lessonEnd(deps, { lesson_id: 'L1' })).body.status, 'saved');
  assert.equal(calls.model.length, 2);
});
test('end: 回答回数が不自然に多いJSONは拒否', async () => {
  const ai = validResult(); ai.vocabulary = Array.from({ length: 30 }, (_, i) => ({ term: 't' + i, reading: '', meaning: 'm', attempts: 10, correct: 10, hint_used: false }));
  const { deps, calls } = makeEnv({ lesson: activeLesson({ turn_count: 3 }), aiTexts: [JSON.stringify(ai), JSON.stringify(ai)] });
  assert.equal((await lessonEnd(deps, { lesson_id: 'L1' })).status, 422); assert.equal(calls.applied.length, 0);
});
test('end: 予算超過でも授業記録は保存できる（AIは呼ばない）', async () => {
  const { deps, calls } = makeEnv({ lesson: activeLesson(), used: 3000 });
  const r = await lessonEnd(deps, { lesson_id: 'L1' });
  assert.equal(r.status, 200); assert.equal(r.body.status, 'saved_unsummarized'); assert.equal(r.body.reason, 'budget_exceeded');
  assert.equal(calls.model.length, 0); assert.equal(calls.applied[0].final_status, 'ended_unsummarized');
});
test('end: 要約なしで保存（skip_summary）／発話ゼロの授業は要約なしで閉じる', async () => {
  let e = makeEnv({ lesson: activeLesson() });
  assert.equal((await lessonEnd(e.deps, { lesson_id: 'L1', skip_summary: true })).body.status, 'saved_unsummarized');
  assert.equal(e.calls.model.length, 0);
  e = makeEnv({ lesson: activeLesson({ turn_count: 0 }) });
  assert.equal((await lessonEnd(e.deps, { lesson_id: 'L1' })).body.reason, 'empty_lesson');
});
test('end: 保存に失敗したら 500 save_failed。再試行ではAIを再呼び出ししない（検証済み結果を再利用）', async () => {
  const { deps, calls } = makeEnv({ lesson: activeLesson(), aiTexts: [JSON.stringify(validResult())], applyFails: 1 });
  const r1 = await lessonEnd(deps, { lesson_id: 'L1' });
  assert.equal(r1.status, 500); assert.equal(r1.body.error, 'save_failed');
  const r2 = await lessonEnd(deps, { lesson_id: 'L1' });
  assert.equal(r2.status, 200); assert.equal(r2.body.status, 'saved');
  assert.equal(calls.model.length, 1, 'AIは1回だけ');
});
test('end: 終了済みの授業を再度終了しても二重保存しない', async () => {
  const { deps, calls } = makeEnv({ lesson: activeLesson({ status: 'ended' }) });
  assert.equal((await lessonEnd(deps, { lesson_id: 'L1' })).body.status, 'already_ended');
  assert.equal(calls.applied.length, 0);
});
test('formatLessonContext: 空なら初回扱い', () => {
  assert.ok(formatLessonContext({ vocabulary: [], grammar: [], letters: [], mistakes: [], next_plan: '', last_summary: '' }).includes('初回'));
});

test('chat: AI提供元の429/503は ai_rate_limited（待てば直る）として返す', async () => {
  const { deps } = makeEnv({ lesson: activeLesson(), aiTexts: [new AiError('ai_http_429', 429)] });
  const r = await lessonChat(deps, { lesson_id: 'L1', message: 'hi' });
  assert.equal(r.status, 503); assert.equal(r.body.error, 'ai_rate_limited');
});

// ---------- lesson-speak ----------
test('speak: 正常系。音声を返し、利用量を記録（TTS単価）', async () => {
  const { deps, calls } = makeEnv();
  const r = await lessonSpeak(deps, { text: 'สวัสดีครับ' });
  assert.equal(r.status, 200); assert.equal(r.body.audio, 'QUJD'); assert.equal(r.body.mime, 'audio/wav');
  assert.equal(calls.usage[0].fn, 'lesson-speak');
  assert.ok(calls.usage[0].usage.costJpy > 0);
});
test('speak: 予算超過はTTSを呼ばず 402（画面は端末の声に戻る）', async () => {
  const { deps, calls } = makeEnv({ used: 3000 });
  const r = await lessonSpeak(deps, { text: 'hi' });
  assert.equal(r.status, 402); assert.equal(calls.tts.length, 0);
});
test('speak: 異常検知 429／空文字・長文は 400／TTS失敗は 502', async () => {
  let e = makeEnv({ recent: 999 });
  assert.equal((await lessonSpeak(e.deps, { text: 'hi' })).status, 429); assert.equal(e.calls.tts.length, 0);
  e = makeEnv();
  assert.equal((await lessonSpeak(e.deps, { text: ' ' })).status, 400);
  assert.equal((await lessonSpeak(e.deps, { text: 'あ'.repeat(CONFIG.LIMITS.MAX_TTS_CHARS + 1) })).body.error, 'text_too_long');
  e.deps.callTts = async () => { throw new AiError('ai_http_500', 500); };
  assert.equal((await lessonSpeak(e.deps, { text: 'hi' })).status, 502);
});

// ---------- lesson-listen ----------
test('listen: 正常系。文字起こしを返し、利用量を記録。プロンプトに母語・学習言語名が入る', async () => {
  const { deps, calls } = makeEnv();
  const r = await lessonListen(deps, { audio: 'QUJD', mime: 'audio/wav' });
  assert.equal(r.status, 200); assert.equal(r.body.text, 'わかりません');
  assert.equal(calls.usage[0].fn, 'lesson-listen');
  assert.ok(calls.transcribe[0].prompt.includes('タイ語') && calls.transcribe[0].prompt.includes('日本語'));
});
test('listen: 予算超過 402／異常検知 429／不正な入力 400／長すぎる録音 400（AIは呼ばない）', async () => {
  let e = makeEnv({ used: 3000 });
  assert.equal((await lessonListen(e.deps, { audio: 'QUJD', mime: 'audio/wav' })).status, 402);
  e = makeEnv({ recent: 999 });
  assert.equal((await lessonListen(e.deps, { audio: 'QUJD', mime: 'audio/wav' })).status, 429);
  e = makeEnv();
  assert.equal((await lessonListen(e.deps, { audio: '', mime: 'audio/wav' })).status, 400);
  assert.equal((await lessonListen(e.deps, { audio: 'QUJD', mime: 'text/html' })).status, 400);
  assert.equal((await lessonListen(e.deps, { audio: '<script>', mime: 'audio/wav' })).status, 400);
  assert.equal((await lessonListen(e.deps, { audio: 'A'.repeat(CONFIG.LIMITS.MAX_AUDIO_BASE64_CHARS + 1), mime: 'audio/wav' })).body.error, 'audio_too_long');
  assert.equal(e.calls.transcribe.length, 0);
});
test('listen: AI失敗は 502', async () => {
  const e = makeEnv(); e.deps.callTranscribe = async () => { throw new AiError('ai_http_500', 500); };
  assert.equal((await lessonListen(e.deps, { audio: 'QUJD', mime: 'audio/wav' })).status, 502);
});

// ---------- lesson-live-token / lesson-live-log ----------
const liveLesson = () => ({ id: 'L1', language: 'th', status: 'active', turn_count: 2, context: {},
  transcript: [{ role: 'model', text: 'こんにちは', at: 'x' }, { role: 'user', text: 'はい', at: 'x' }], ai_result: null });

test('live-token: 正常系。トークンと上限を返し、指示文（共通＋教師＋音声ルール＋直近の会話）をトークンに固定する', async () => {
  const { deps, calls } = makeEnv({ lesson: liveLesson() });
  const r = await lessonLiveToken(deps, { lesson_id: 'L1' });
  assert.equal(r.status, 200); assert.equal(r.body.token, 'auth_tokens/fake');
  assert.equal(r.body.model, CONFIG.LIVE.model); assert.equal(r.body.max_seconds, CONFIG.LIVE.MAX_SESSION_SECONDS);
  const sys = calls.live[0].system;
  assert.ok(sys.includes('音声会話モード') && sys.includes('タイ語') && sys.includes('こんにちは'));
  assert.ok(!sys.includes('{{'), '未置換の変数がない');
});
test('live-token: 予算超過 402／異常検知 429／授業なし 404／終了済み 409（トークンは発行しない）', async () => {
  let e = makeEnv({ lesson: liveLesson(), used: 3000 });
  assert.equal((await lessonLiveToken(e.deps, { lesson_id: 'L1' })).status, 402);
  e = makeEnv({ lesson: liveLesson(), recent: 999 });
  assert.equal((await lessonLiveToken(e.deps, { lesson_id: 'L1' })).status, 429);
  e = makeEnv({ lesson: null });
  assert.equal((await lessonLiveToken(e.deps, { lesson_id: 'L1' })).status, 404);
  e = makeEnv({ lesson: { ...liveLesson(), status: 'completed' } });
  assert.equal((await lessonLiveToken(e.deps, { lesson_id: 'L1' })).status, 409);
  assert.equal((await lessonLiveToken(e.deps, {})).status, 400);
  assert.equal(e.calls.live.length, 0);
});
test('live-token: AI側の失敗は 502', async () => {
  const e = makeEnv({ lesson: liveLesson() }); e.deps.createLiveToken = async () => { throw new AiError('ai_http_500', 500); };
  assert.equal((await lessonLiveToken(e.deps, { lesson_id: 'L1' })).status, 502);
});
test('live-log: 会話を保存し、利用量を live として記録。"undefined" の混入は除く', async () => {
  const { deps, calls } = makeEnv({ lesson: liveLesson() });
  const r = await lessonLiveLog(deps, { lesson_id: 'L1', turns: [{ user: 'わかりません', model: 'では undefined 答えは「コップンカー」です' }], input_tokens: 3000, output_tokens: 800 });
  assert.equal(r.status, 200); assert.equal(r.body.turn_count, 3);
  assert.equal(calls.usage[0].fn, 'lesson-live'); assert.ok(calls.usage[0].usage.costJpy > 0);
  const saved = (await deps.repo.getLesson('L1')).transcript.at(-1).text;
  assert.ok(!saved.includes('undefined') && saved.includes('コップンカー'));
});
test('live-log: 不正な数値は丸める／終了済み・存在しない授業は保存しない', async () => {
  let e = makeEnv({ lesson: liveLesson() });
  await lessonLiveLog(e.deps, { lesson_id: 'L1', turns: [{ user: 'a', model: 'b' }], input_tokens: 1e12, output_tokens: -5 });
  assert.equal(e.calls.usage[0].usage.inputTokens, CONFIG.LIVE.MAX_TOKENS_PER_LOG); assert.equal(e.calls.usage[0].usage.outputTokens, 0);
  e = makeEnv({ lesson: { ...liveLesson(), status: 'completed' } });
  assert.equal((await lessonLiveLog(e.deps, { lesson_id: 'L1', turns: [{ user: 'a', model: 'b' }] })).status, 409);
  e = makeEnv({ lesson: null });
  assert.equal((await lessonLiveLog(e.deps, { lesson_id: 'L1', turns: [] })).status, 404);
});

test('授業の文脈: 復習候補に復習日が付き、先生の指示に忘却曲線と「発音を採点しない」が入る', async () => {
  const txt = formatLessonContext({ vocabulary: [{ term: 'ก', reading: 'gor', meaning: 'k', mastery: 2, next_review_date: '2026-12-01' }] });
  assert.ok(txt.includes('復習日2026-12-01') && txt.includes('忘却曲線'));
  const { deps, calls } = makeEnv({ lesson: liveLesson() });
  await lessonLiveToken(deps, { lesson_id: 'L1' });
  assert.ok(calls.live[0].system.includes('評価も指摘もしない'));
});

test('音声会話の指示に「学習言語の語は学習言語の発音で言う」が入る', async () => {
  const { deps, calls } = makeEnv({ lesson: liveLesson() });
  await lessonLiveToken(deps, { lesson_id: 'L1' });
  assert.ok(calls.live[0].system.includes('タイ語の発音') && calls.live[0].system.includes('カタカナ語'));
});

test('live-token: 先生の話す言語を母語に固定し、母語以外で話さない指示が入る', async () => {
  const { deps, calls } = makeEnv({ lesson: liveLesson() });
  await lessonLiveToken(deps, { lesson_id: 'L1' });
  assert.equal(calls.live[0].languageCode, 'ja-JP');
  assert.ok(calls.live[0].system.includes('韓国語') && calls.live[0].system.includes('日本語で始める'));
});

test('live-token: 聞き取る言語を母語・学習言語に限る', async () => {
  const { deps, calls } = makeEnv({ lesson: liveLesson() });
  await lessonLiveToken(deps, { lesson_id: 'L1' });
  assert.deepEqual(calls.live[0].hearCodes, ['ja-JP', 'th-TH']);
});
