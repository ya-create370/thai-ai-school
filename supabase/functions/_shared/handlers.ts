// 3つのEdge Functionの本体ロジック。DB・AIは差し替え可能（テストでは偽物を渡す）。
import { type CallMedia, type CallModel, type CallTranscribe, type CallTts, type CreateLiveToken, AiError } from './ai.ts';
import { budgetStatus, estimateCostJpy, estimateLiveCostJpy, estimateTtsCostJpy, isRateLimited, monthStartIso, type BudgetStatus } from './budget.ts';
import { CONFIG } from './config.ts';
import { buildApplyPayload, buildUnsummarizedPayload, plausibleAttempts, type ExistingMaps } from './lessonEnd.ts';
import { parseJsonLoose, validate } from './jsonschema.ts';
import { buildInterpretPrompt, buildLessonEndPrompt, buildLevelTestPrompt, buildListenPrompt, buildPhotoPrompt, buildLivePrompt, buildSystemPrompt, buildTranscribePrompt, INTERPRET_SCHEMA, LESSON_END_SCHEMA, LEVELS, LEVEL_TEST_SCHEMA, LISTEN_SCHEMA, PHOTO_SCHEMA, startInstruction } from './prompt.ts';
import { todayIn } from './srs.ts';

// deno-lint-ignore no-explicit-any
type AnyRec = Record<string, any>;

export interface Profile { native_language: string; target_language: string; profile_summary: string; monthly_budget_jpy: number | null; tester?: boolean; ai_voice?: boolean }
export interface StartContext {
  vocabulary: AnyRec[]; grammar: AnyRec[]; letters: AnyRec[];
  mistakes: { id: string; question: string; correct_answer: string; category: string }[];
  next_plan: string; last_summary: string;
}
export interface LessonRow {
  id: string; language: string; status: string; turn_count: number; context: AnyRec;
  transcript: { role: 'user' | 'model'; text: string; at: string }[]; ai_result: AnyRec | null;
}
export interface LevelQuestion { question: string; choices: string[]; answer_index: number; explanation: string }
export interface LevelTestRow {
  id: string; language: string; level: number; status: 'open' | 'done'; questions: LevelQuestion[];
  answers: number[] | null; correct: number; total: number; passed: boolean | null; created_at: string;
}
export interface Usage { inputTokens: number; outputTokens: number; costJpy: number }

export interface Repo {
  getProfile(): Promise<Profile>;
  testerBudget(sinceIso: string): Promise<{ used: number; cap: number }>;   // テスター全員の当月利用額と合計上限
  usageSince(sinceIso: string): Promise<number>;
  recentCalls(seconds: number): Promise<number>;
  logUsage(a: { lessonId: string | null; fn: string; model: string; usage: Usage; status: string }): Promise<void>;
  loadStartContext(language: string, today: string): Promise<StartContext>;
  createLesson(a: { language: string; context: AnyRec }): Promise<string>;
  getLesson(id: string): Promise<LessonRow | null>;
  appendTurn(id: string, turn: { userText: string; modelText: string; usage: Usage; at: string }): Promise<number>;
  addLessonUsage(id: string, usage: Usage): Promise<void>;
  getExisting(language: string, keys: { terms: string[]; patterns: string[]; symbols: string[] }): Promise<ExistingMaps>;
  saveAiResult(id: string, aiResult: AnyRec): Promise<void>;
  applyResult(id: string, payload: AnyRec): Promise<AnyRec>;
  // 進級テスト（レベルは learning_state.level、記録は tests テーブル）
  getLevel(language: string): Promise<number>;
  setLevel(language: string, level: number): Promise<void>;
  vocabMastery(language: string): Promise<{ term: string; reading: string; meaning: string; mastery: number }[]>;
  findLevelTests(language: string, level: number): Promise<LevelTestRow[]>;
  createLevelTest(a: { language: string; level: number; questions: LevelQuestion[] }): Promise<LevelTestRow>;
  getLevelTest(id: string): Promise<LevelTestRow | null>;
  finishLevelTest(id: string, a: { answers: number[]; correct: number; total: number; passed: boolean }): Promise<void>;
}

export interface Deps { repo: Repo; callModel: CallModel; callTts: CallTts; callTranscribe: CallTranscribe; callMedia: CallMedia; createLiveToken: CreateLiveToken; now: () => Date; modelName: string }
export interface Reply { status: number; body: AnyRec }

const reply = (status: number, body: AnyRec): Reply => ({ status, body });

// ---------- 共通: 予算・異常検知 ----------
async function gate(d: Deps, profile: Profile): Promise<{ block?: Reply; budget: BudgetStatus }> {   // 当月累計と直近の呼び出し数は並列で取得する
  const limit = profile.monthly_budget_jpy ?? CONFIG.MONTHLY_BUDGET_JPY;
  const today = todayIn(CONFIG.TIMEZONE, d.now());
  const [used, recent] = await Promise.all([d.repo.usageSince(monthStartIso(today)), d.repo.recentCalls(CONFIG.RATE_LIMIT.WINDOW_SECONDS)]);
  const budget = budgetStatus(used, limit);
  if (budget.level === 'exceeded') return { budget, block: reply(402, { error: 'budget_exceeded', budget }) };
  if (profile.tester) {                                   // テスターは、全員の合計にも上限がある
    const all = await d.repo.testerBudget(monthStartIso(today));
    if (all.used >= all.cap) return { budget, block: reply(402, { error: 'budget_exceeded', budget }) };
  }
  if (isRateLimited(recent)) {
    return { budget, block: reply(429, { error: 'rate_limited', retry_after_seconds: CONFIG.RATE_LIMIT.WINDOW_SECONDS, budget }) };
  }
  return { budget };
}

async function callAndLog(d: Deps, fn: string, lessonId: string | null, req: Parameters<CallModel>[0], profile: Profile, usedBefore: number) {
  const res = await d.callModel(req);
  const usage: Usage = { inputTokens: res.inputTokens, outputTokens: res.outputTokens,
    costJpy: estimateCostJpy(res.inputTokens, res.outputTokens) };
  await d.repo.logUsage({ lessonId, fn, model: d.modelName, usage, status: 'ok' });
  // 累計は呼び出し前の値＋今回分で計算する（DBへの再問い合わせを省いて速くする）
  const budget = budgetStatus(usedBefore + usage.costJpy, profile.monthly_budget_jpy ?? CONFIG.MONTHLY_BUDGET_JPY);
  return { text: res.text, usage, budget };
}

const aiFail = (e: unknown): Reply => {
  if (e instanceof AiError && (e.httpStatus === 429 || e.httpStatus === 503)) {
    return reply(503, { error: 'ai_rate_limited', detail: e.message });   // AI提供元の混雑・回数上限。少し待てば直る
  }
  const code = e instanceof AiError ? e.message : 'ai_unavailable';
  return reply(502, { error: 'ai_unavailable', detail: code });
};

export function formatLessonContext(raw: Partial<StartContext>): string {
  const c: StartContext = { vocabulary: [], grammar: [], letters: [], mistakes: [], next_plan: '', last_summary: '', ...raw };
  const lines: string[] = [];
  const due = (x: AnyRec) => (x.next_review_date ? `・復習日${x.next_review_date}` : '');
  const fmt = (title: string, items: string[]) => { if (items.length) lines.push(`### ${title}`, ...items); };
  fmt('復習候補（語彙）※忘却曲線に沿って復習日が来た項目。古い順', c.vocabulary.map((v) => `- ${v.term}（${v.reading || '-'}）= ${v.meaning} [習得度${v.mastery}${due(v)}]`));
  fmt('復習候補（文法）', c.grammar.map((g) => `- ${g.pattern}: ${g.explanation} [習得度${g.mastery}${due(g)}]`));
  fmt('復習候補（文字）', c.letters.map((l) => `- ${l.symbol}（${l.reading || '-'}） [習得度${l.mastery}${due(l)}]`));
  fmt('再テスト対象の誤答', c.mistakes.map((m) => `- [id:${m.id}] 問題: ${m.question} / 正解: ${m.correct_answer} / 分類: ${m.category}`));
  if (c.last_summary) lines.push('### 前回の授業の要約', c.last_summary);
  if (c.next_plan) lines.push('### 前回決めた次回計画', c.next_plan);
  return lines.length ? lines.join('\n') : '（対象データなし。初回授業です）';
}

// ---------- lesson-start ----------
export async function lessonStart(d: Deps): Promise<Reply> {
  const profile = await d.repo.getProfile();
  const { block, budget: gateBudget } = await gate(d, profile);
  if (block) return block;

  const today = todayIn(CONFIG.TIMEZONE, d.now());
  const ctx = await d.repo.loadStartContext(profile.target_language, today);
  const system = buildSystemPrompt({ native: profile.native_language, target: profile.target_language,
    profileSummary: profile.profile_summary, lessonContext: formatLessonContext(ctx) });

  let out;
  try {
    out = await callAndLog(d, 'lesson-start', null, {
      system, messages: [{ role: 'user', text: startInstruction() }],
      maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_START }, profile, gateBudget.used_jpy);
  } catch (e) { return aiFail(e); }

  const lessonId = await d.repo.createLesson({ language: profile.target_language, context: ctx as unknown as AnyRec });
  // 授業の最初の発話を記録（開始指示は記録しない）
  await d.repo.appendTurn(lessonId, { userText: '', modelText: out.text, usage: out.usage, at: d.now().toISOString() });
  return reply(200, { lesson_id: lessonId, message: out.text, turn_count: 0, budget: out.budget,
    counts: { review_items: ctx.vocabulary.length + ctx.grammar.length + ctx.letters.length, retest_mistakes: ctx.mistakes.length } });
}

// ---------- lesson-chat ----------
export async function lessonChat(d: Deps, body: AnyRec): Promise<Reply> {
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!body?.lesson_id || !message) return reply(400, { error: 'bad_request' });
  if ([...message].length > CONFIG.LIMITS.MAX_USER_MESSAGE_CHARS) return reply(400, { error: 'message_too_long', max: CONFIG.LIMITS.MAX_USER_MESSAGE_CHARS });

  const [lesson, profile] = await Promise.all([d.repo.getLesson(String(body.lesson_id)), d.repo.getProfile()]);
  if (!lesson) return reply(404, { error: 'lesson_not_found' });
  if (lesson.status !== 'active') return reply(409, { error: 'lesson_not_active' });
  if (lesson.turn_count >= CONFIG.LIMITS.MAX_TURNS_PER_LESSON) return reply(409, { error: 'turn_limit_reached', max: CONFIG.LIMITS.MAX_TURNS_PER_LESSON });
  const { block, budget: gateBudget } = await gate(d, profile);
  if (block) return block;

  const history = lesson.transcript.slice(-CONFIG.LIMITS.MAX_CONTEXT_MESSAGES)
    .filter((m) => m.text).map((m) => ({ role: m.role, text: m.text }));
  // Geminiは最初が user である必要がある。先頭が model なら開始指示を補う
  const messages = [...(history[0]?.role === 'model' ? [{ role: 'user' as const, text: startInstruction() }] : []),
    ...history, { role: 'user' as const, text: message }];
  const system = buildSystemPrompt({ native: profile.native_language, target: profile.target_language,
    profileSummary: profile.profile_summary, lessonContext: formatLessonContext(lesson.context as unknown as StartContext) });

  let out;
  try {
    out = await callAndLog(d, 'lesson-chat', lesson.id, { system, messages, maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_CHAT }, profile, gateBudget.used_jpy);
  } catch (e) { return aiFail(e); }

  const turn = await d.repo.appendTurn(lesson.id, { userText: message, modelText: out.text, usage: out.usage, at: d.now().toISOString() });
  return reply(200, { message: out.text, turn_count: turn, turn_limit: CONFIG.LIMITS.MAX_TURNS_PER_LESSON, budget: out.budget });
}

// ---------- lesson-end ----------
export function transcriptToText(t: LessonRow['transcript'], maxChars: number): string {
  const lines = t.filter((m) => m.text).map((m) => `${m.role === 'user' ? '学習者' : '教師'}: ${m.text}`);
  let text = lines.join('\n');
  if ([...text].length > maxChars) text = '（前半省略）\n' + [...text].slice(-maxChars).join('');
  return text;
}

export async function lessonEnd(d: Deps, body: AnyRec): Promise<Reply> {
  if (!body?.lesson_id) return reply(400, { error: 'bad_request' });
  const lesson = await d.repo.getLesson(String(body.lesson_id));
  if (!lesson) return reply(404, { error: 'lesson_not_found' });
  if (lesson.status !== 'active') return reply(200, { status: 'already_ended', lesson_status: lesson.status });

  const profile = await d.repo.getProfile();
  const skipSummary = body.skip_summary === true;

  const saveUnsummarized = async (reason: string, budget?: BudgetStatus): Promise<Reply> => {
    try {
      await d.repo.applyResult(lesson.id, buildUnsummarizedPayload());
    } catch { return reply(500, { error: 'save_failed' }); }
    return reply(200, { status: 'saved_unsummarized', reason, budget });
  };

  if (skipSummary || lesson.turn_count === 0) return await saveUnsummarized(skipSummary ? 'user_skipped' : 'empty_lesson');

  // 1) 検証済みAI結果があれば再利用（再試行でAI費用を二重に払わない）
  let ai: AnyRec | null = lesson.ai_result && validate(LESSON_END_SCHEMA, lesson.ai_result).length === 0 ? lesson.ai_result : null;

  // 2) なければAIに生成させ、検証する
  if (!ai) {
    const { block, budget } = await gate(d, profile);
    let usedNow = budget.used_jpy;
    if (block) {
      // 予算超過: AIは呼ばず、授業記録だけ保存して閉じる（保存は継続できる）
      if (block.status === 402) return await saveUnsummarized('budget_exceeded', budget);
      return block;
    }
    const prompt = buildLessonEndPrompt({ profileSummary: profile.profile_summary, native: profile.native_language,
      transcriptText: transcriptToText(lesson.transcript, CONFIG.LIMITS.MAX_TRANSCRIPT_CHARS_FOR_END) });
    let lastErrors: string[] = [];
    for (let i = 0; i < CONFIG.LIMITS.END_AI_ATTEMPTS && !ai; i++) {
      let out;
      try {
        out = await callAndLog(d, 'lesson-end', lesson.id, {
          system: prompt, messages: [{ role: 'user', text: '上記の指示どおりJSONのみを出力してください。' }],
          maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_END, json: true }, profile, usedNow);
        usedNow += out.usage.costJpy;
      } catch (e) { return aiFail(e); }
      await d.repo.addLessonUsage(lesson.id, out.usage);
      const parsed = parseJsonLoose(out.text);
      const errors = parsed === null ? ['not_json'] : validate(LESSON_END_SCHEMA, parsed);
      if (errors.length === 0) {
        const p = parsed as AnyRec;
        if (plausibleAttempts([...p.vocabulary, ...p.grammar, ...p.letters], lesson.turn_count)) ai = p;
        else errors.push('implausible_attempts');
      }
      lastErrors = errors;
    }
    if (!ai) return reply(422, { error: 'invalid_ai_output', detail: lastErrors.slice(0, 5) });  // 保存しない。再試行 or 要約なし保存を案内
    try { await d.repo.saveAiResult(lesson.id, ai); } catch { /* 保存できなくても続行（次の apply で ai_result も保存する） */ }
  }

  // 3) 習得度・復習日をコードで計算して、1トランザクションで保存
  const keys = { terms: ai.vocabulary.map((v: AnyRec) => v.term), patterns: ai.grammar.map((g: AnyRec) => g.pattern),
    symbols: ai.letters.map((l: AnyRec) => l.symbol) };
  try {
    const existing = await d.repo.getExisting(lesson.language, keys);
    const validIds = new Set<string>(((lesson.context as AnyRec).mistakes ?? []).map((m: AnyRec) => String(m.id).toLowerCase()));
    const payload = buildApplyPayload({ aiResult: ai, existing, validRetestIds: validIds, today: todayIn(CONFIG.TIMEZONE, d.now()) });
    const res = await d.repo.applyResult(lesson.id, payload);
    return reply(200, { status: 'saved', summary: ai.summary, next_plan: ai.next_plan, uncertain_items: ai.uncertain_items,
      counts: { vocabulary: payload.vocabulary.length, grammar: payload.grammar.length, letters: payload.letters.length, mistakes: payload.mistakes.length },
      already_applied: !!res.already_applied });
  } catch { return reply(500, { error: 'save_failed' }); }
}

// ---------- lesson-speak（先生の返事を自然な声で読み上げる。費用は予算に合算） ----------
export async function lessonSpeak(d: Deps, body: AnyRec): Promise<Reply> {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) return reply(400, { error: 'bad_request' });
  if ([...text].length > CONFIG.LIMITS.MAX_TTS_CHARS) return reply(400, { error: 'text_too_long', max: CONFIG.LIMITS.MAX_TTS_CHARS });

  const profile = await d.repo.getProfile();
  if (profile.tester && !profile.ai_voice) return reply(403, { error: 'tester_restricted' });
  const { block } = await gate(d, profile);
  if (block) return block;                      // 予算超過・異常検知のときはAIを呼ばない（画面は端末の声に戻る）

  let out;
  try { out = await d.callTts(text); } catch (e) { return aiFail(e); }
  const usage: Usage = { inputTokens: out.inputTokens, outputTokens: out.outputTokens,
    costJpy: estimateTtsCostJpy(out.inputTokens, out.outputTokens) };
  await d.repo.logUsage({ lessonId: null, fn: 'lesson-speak', model: CONFIG.TTS.model, usage, status: 'ok' });
  const used = await d.repo.usageSince(monthStartIso(todayIn(CONFIG.TIMEZONE, d.now())));
  const budget = budgetStatus(used, profile.monthly_budget_jpy ?? CONFIG.MONTHLY_BUDGET_JPY);
  return reply(200, { audio: out.audioBase64, mime: out.mimeType, budget });
}

// ---------- lesson-listen（録音を文字起こし。日本語・学習言語を自動判別。費用は予算に合算） ----------
const AUDIO_MIMES = new Set(['audio/wav', 'audio/x-wav', 'audio/mp3', 'audio/mpeg', 'audio/aac', 'audio/ogg', 'audio/flac']);

export async function lessonListen(d: Deps, body: AnyRec): Promise<Reply> {
  const audio = typeof body?.audio === 'string' ? body.audio : '';
  const mime = typeof body?.mime === 'string' ? body.mime : 'audio/wav';
  if (!audio || !/^[A-Za-z0-9+/=]+$/.test(audio) || !AUDIO_MIMES.has(mime)) return reply(400, { error: 'bad_request' });
  if (audio.length > CONFIG.LIMITS.MAX_AUDIO_BASE64_CHARS) return reply(400, { error: 'audio_too_long' });

  const profile = await d.repo.getProfile();
  const { block } = await gate(d, profile);
  if (block) return block;

  let out;
  try {
    out = await d.callTranscribe({ audioBase64: audio, mime,
      prompt: buildTranscribePrompt({ native: profile.native_language, target: profile.target_language }) });
  } catch (e) { return aiFail(e); }
  const usage: Usage = { inputTokens: out.inputTokens, outputTokens: out.outputTokens,
    costJpy: estimateCostJpy(out.inputTokens, out.outputTokens) };
  await d.repo.logUsage({ lessonId: null, fn: 'lesson-listen', model: d.modelName, usage, status: 'ok' });
  const used = await d.repo.usageSince(monthStartIso(todayIn(CONFIG.TIMEZONE, d.now())));
  const budget = budgetStatus(used, profile.monthly_budget_jpy ?? CONFIG.MONTHLY_BUDGET_JPY);
  return reply(200, { text: out.text.slice(0, CONFIG.LIMITS.MAX_USER_MESSAGE_CHARS), budget });
}

// ---------- lesson-live-token（音声会話の一時トークンを発行。先生の指示文はトークンに固定） ----------
export async function lessonLiveToken(d: Deps, body: AnyRec): Promise<Reply> {
  if (!body?.lesson_id) return reply(400, { error: 'bad_request' });
  const [lesson, profile] = await Promise.all([d.repo.getLesson(String(body.lesson_id)), d.repo.getProfile()]);
  if (profile.tester) return reply(403, { error: 'tester_restricted' });          // リアルタイム音声は費用が高い
  if (!lesson) return reply(404, { error: 'lesson_not_found' });
  if (lesson.status !== 'active') return reply(409, { error: 'lesson_not_active' });
  if (lesson.turn_count >= CONFIG.LIMITS.MAX_TURNS_PER_LESSON) return reply(409, { error: 'turn_limit_reached', max: CONFIG.LIMITS.MAX_TURNS_PER_LESSON });
  const { block, budget } = await gate(d, profile);
  if (block) return block;

  const system = buildLivePrompt({ native: profile.native_language, target: profile.target_language,
    profileSummary: profile.profile_summary, lessonContext: formatLessonContext(lesson.context as unknown as StartContext),
    recent: transcriptToText(lesson.transcript.slice(-CONFIG.LIMITS.MAX_CONTEXT_MESSAGES), 3000) });
  let out;
  try { out = await d.createLiveToken({ system, expireSeconds: CONFIG.LIVE.MAX_SESSION_SECONDS, languageCode: CONFIG.LIVE.LOCALES[profile.native_language],
      hearCodes: [profile.native_language, profile.target_language].map((l) => CONFIG.LIVE.LOCALES[l]).filter(Boolean) }); }
  catch (e) { return aiFail(e); }
  return reply(200, { token: out.token, model: CONFIG.LIVE.model, max_seconds: CONFIG.LIVE.MAX_SESSION_SECONDS, budget });
}

// ---------- lesson-live-log（音声会話の内容と利用量を保存。ターンごとに呼ばれる） ----------
export async function lessonLiveLog(d: Deps, body: AnyRec): Promise<Reply> {
  if (!body?.lesson_id) return reply(400, { error: 'bad_request' });
  const clean = (x: unknown) => (typeof x === 'string' ? [...x.replace(/\bundefined\b/g, '').replace(/\s+/g, ' ').trim()].slice(0, CONFIG.LIMITS.MAX_USER_MESSAGE_CHARS).join('') : '');
  const num = (x: unknown) => (Number.isFinite(x) ? Math.min(Math.max(Math.trunc(x as number), 0), CONFIG.LIVE.MAX_TOKENS_PER_LOG) : 0);
  const turns = (Array.isArray(body.turns) ? body.turns : []).slice(0, CONFIG.LIVE.MAX_LOG_TURNS)
    .map((t: AnyRec) => ({ user: clean(t?.user), model: clean(t?.model) })).filter((t: { user: string; model: string }) => t.model || t.user);
  const inputTokens = num(body.input_tokens), outputTokens = num(body.output_tokens);

  const [lesson, profile] = await Promise.all([d.repo.getLesson(String(body.lesson_id)), d.repo.getProfile()]);
  if (!lesson) return reply(404, { error: 'lesson_not_found' });
  if (lesson.status !== 'active') return reply(409, { error: 'lesson_not_active' });

  const usage: Usage = { inputTokens, outputTokens, costJpy: estimateLiveCostJpy(inputTokens, outputTokens) };
  let turnCount = lesson.turn_count;
  const at = d.now().toISOString();
  for (let i = 0; i < turns.length; i++) {
    turnCount = await d.repo.appendTurn(lesson.id, { userText: turns[i].user, modelText: turns[i].model,
      usage: i === 0 ? usage : { inputTokens: 0, outputTokens: 0, costJpy: 0 }, at });
  }
  if (!turns.length && usage.costJpy > 0) await d.repo.addLessonUsage(lesson.id, usage);
  await d.repo.logUsage({ lessonId: lesson.id, fn: 'lesson-live', model: CONFIG.LIVE.model, usage, status: 'ok' });
  const used = await d.repo.usageSince(monthStartIso(todayIn(CONFIG.TIMEZONE, d.now())));
  const budget = budgetStatus(used, profile.monthly_budget_jpy ?? CONFIG.MONTHLY_BUDGET_JPY);
  return reply(200, { turn_count: turnCount, turn_limit: CONFIG.LIMITS.MAX_TURNS_PER_LESSON, budget });
}


// ---------- 進級テスト ----------
/** 習得語数（目安）。web/levels.js の masteryScore と同じ式（習得度4以上で1語、途中は按分）。 */
export const masteryScore = (v: { mastery: number }[]) => v.reduce((a, x) => a + Math.min(Math.max(x.mastery || 0, 0), 4) / 4, 0);

const publicQuestions = (qs: LevelQuestion[]) => qs.map((q) => ({ question: q.question, choices: q.choices }));

/** 選択肢の並びをコードで混ぜる（AIは正解を同じ位置に置きがちなため）。正解の位置は付け替える。 */
export function shuffleQuestion(q: LevelQuestion, rnd: () => number = Math.random): LevelQuestion {
  const idx = q.choices.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return { ...q, choices: idx.map((i) => q.choices[i]), answer_index: idx.indexOf(q.answer_index) };
}

function checkQuestions(parsed: unknown): LevelQuestion[] | null {
  if (validate(LEVEL_TEST_SCHEMA, parsed).length) return null;
  const qs = (parsed as { questions: LevelQuestion[] }).questions;
  for (const q of qs) if (new Set(q.choices.map((c) => c.trim())).size !== q.choices.length) return null;   // 同じ選択肢が重なる問題は不可
  return qs;
}

export async function levelTestStart(d: Deps, rnd: () => number = Math.random): Promise<Reply> {
  const profile = await d.repo.getProfile();
  const lang = profile.target_language;
  const levels = LEVELS[lang];
  if (!levels) return reply(400, { error: 'levels_unavailable' });
  const level = await d.repo.getLevel(lang);
  if (level >= levels.length) return reply(409, { error: 'max_level' });
  const def = levels[level - 1];
  const vocab = await d.repo.vocabMastery(lang);
  const score = masteryScore(vocab);
  if (score < def.vocab) return reply(409, { error: 'not_ready', score: Math.floor(score), need: def.vocab });

  const tests = await d.repo.findLevelTests(lang, level);
  const open = tests.find((t) => t.status === 'open');
  if (open) return reply(200, { test_id: open.id, level, name: def.name, total: open.questions.length, questions: publicQuestions(open.questions), resumed: true });
  const today = todayIn(CONFIG.TIMEZONE, d.now());
  if (tests.some((t) => t.status === 'done' && t.passed === false && todayIn(CONFIG.TIMEZONE, new Date(t.created_at)) === today)) {
    return reply(409, { error: 'retry_tomorrow' });
  }

  const { block, budget: gateBudget } = await gate(d, profile);
  if (block) return block;
  const sample = vocab.filter((v) => v.mastery >= 2).sort((a, b) => b.mastery - a.mastery).slice(0, CONFIG.LEVEL_TEST.VOCAB_SAMPLE)
    .map((v) => `- ${v.term}（${v.reading || '-'}）= ${v.meaning}`).join('\n');
  const prompt = buildLevelTestPrompt({ native: profile.native_language, target: lang, level, levelName: def.name, canDo: def.can, vocab: sample });

  let questions: LevelQuestion[] | null = null, used = gateBudget.used_jpy, budget = gateBudget;
  for (let attempt = 0; attempt < CONFIG.LIMITS.END_AI_ATTEMPTS && !questions; attempt++) {
    let out;
    try {
      out = await callAndLog(d, 'level-test', null, { system: prompt, messages: [{ role: 'user', text: '進級テストの問題をJSONで出力してください。' }],
        maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_LEVELTEST }, profile, used);
    } catch (e) { return aiFail(e); }
    used += out.usage.costJpy; budget = out.budget;
    questions = checkQuestions(parseJsonLoose(out.text));
  }
  if (!questions) return reply(502, { error: 'invalid_ai_output' });
  questions = questions.map((q) => shuffleQuestion(q, rnd));
  const row = await d.repo.createLevelTest({ language: lang, level, questions });
  return reply(200, { test_id: row.id, level, name: def.name, total: questions.length, questions: publicQuestions(questions), budget });
}

export async function levelTestSubmit(d: Deps, body: AnyRec): Promise<Reply> {
  const test = typeof body?.test_id === 'string' ? await d.repo.getLevelTest(body.test_id) : null;
  if (!test) return reply(404, { error: 'test_not_found' });
  if (test.status !== 'open') return reply(409, { error: 'already_submitted' });
  const n = test.questions.length;
  const answers = body?.answers;
  if (!Array.isArray(answers) || answers.length !== n || !answers.every((a) => Number.isInteger(a) && a >= 0 && a <= 3)) return reply(400, { error: 'bad_request' });

  const correct = test.questions.filter((q, i) => answers[i] === q.answer_index).length;
  const passed = correct / n >= CONFIG.LEVEL_TEST.PASS_RATIO;
  await d.repo.finishLevelTest(test.id, { answers, correct, total: n, passed });
  let newLevel = await d.repo.getLevel(test.language);
  if (passed && newLevel === test.level && test.level < (LEVELS[test.language]?.length ?? 0)) { newLevel = test.level + 1; await d.repo.setLevel(test.language, newLevel); }
  return reply(200, { passed, correct, total: n, pass_ratio: CONFIG.LEVEL_TEST.PASS_RATIO, level: test.level, new_level: newLevel,
    results: test.questions.map((q, i) => ({ question: q.question, choices: q.choices, your_index: answers[i], answer_index: q.answer_index,
      correct: answers[i] === q.answer_index, explanation: q.explanation })) });
}


// ---------- 通訳（音声 → 翻訳）・写真で学ぶ（画像 → 単語） ----------
async function mediaCall(d: Deps, fn: string, profile: Profile, gateBudget: BudgetStatus, req: Parameters<CallMedia>[0]) {
  const res = await d.callMedia(req);
  const usage: Usage = { inputTokens: res.inputTokens, outputTokens: res.outputTokens, costJpy: estimateCostJpy(res.inputTokens, res.outputTokens) };
  await d.repo.logUsage({ lessonId: null, fn, model: d.modelName, usage, status: 'ok' });   // 失敗した検証でも、使った分は記録する
  return { text: res.text, budget: budgetStatus(gateBudget.used_jpy + usage.costJpy, profile.monthly_budget_jpy ?? CONFIG.MONTHLY_BUDGET_JPY) };
}

export async function interpret(d: Deps, body: AnyRec): Promise<Reply> {
  const direction = body?.direction === 'speak' ? 'speak' : 'listen';
  const audio = typeof body?.audio === 'string' ? body.audio : '';
  const mime = typeof body?.mime === 'string' ? body.mime : 'audio/wav';
  if (!audio || !/^[A-Za-z0-9+/=]+$/.test(audio) || !AUDIO_MIMES.has(mime)) return reply(400, { error: 'bad_request' });
  if (audio.length > CONFIG.LIMITS.MAX_AUDIO_BASE64_CHARS) return reply(400, { error: 'audio_too_long' });
  const profile = await d.repo.getProfile();
  const { block, budget } = await gate(d, profile);
  if (block) return block;
  let out;
  try {
    out = await mediaCall(d, 'interpret', profile, budget, { system: buildInterpretPrompt({ native: profile.native_language, target: profile.target_language, direction }),
      text: '音声を通訳してください。', media: { mime, data: audio }, maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_INTERPRET, json: true });
  } catch (e) { return aiFail(e); }
  const parsed = parseJsonLoose(out.text);
  if (validate(INTERPRET_SCHEMA, parsed).length) return reply(502, { error: 'invalid_ai_output' });
  const r = parsed as { source_text: string; translation: string; reading: string; uncertain: boolean };
  return reply(200, { direction, source_text: r.source_text.trim(), translation: r.translation.trim(), reading: r.reading.trim(),
    uncertain: r.uncertain, empty: !r.source_text.trim(), budget: out.budget });
}

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export async function photoLearn(d: Deps, body: AnyRec): Promise<Reply> {
  const image = typeof body?.image === 'string' ? body.image : '';
  const mime = typeof body?.mime === 'string' ? body.mime : 'image/jpeg';
  if (!image || !/^[A-Za-z0-9+/=]+$/.test(image) || !IMAGE_MIMES.has(mime)) return reply(400, { error: 'bad_request' });
  if (image.length > CONFIG.LIMITS.MAX_IMAGE_BASE64_CHARS) return reply(400, { error: 'image_too_large' });
  const profile = await d.repo.getProfile();
  const { block, budget } = await gate(d, profile);
  if (block) return block;
  let out;
  try {
    out = await mediaCall(d, 'photo-learn', profile, budget, { system: buildPhotoPrompt({ native: profile.native_language, target: profile.target_language }),
      text: '写真の中の文字から、学習に役立つ語を抽出してください。', media: { mime, data: image }, maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_PHOTO, json: true });
  } catch (e) { return aiFail(e); }
  const parsed = parseJsonLoose(out.text);
  if (validate(PHOTO_SCHEMA, parsed).length) return reply(502, { error: 'invalid_ai_output' });
  const r = parsed as { scene: string; items: AnyRec[] };
  const seen = new Set<string>();
  const items = r.items.filter((it) => { const k = String(it.term).trim(); if (!k || seen.has(k)) return false; seen.add(k); return true; })
    .map((it) => ({ term: String(it.term).trim(), reading: String(it.reading ?? ''), meaning: String(it.meaning), example: String(it.example ?? ''), note: String(it.note ?? '') }));
  return reply(200, { scene: r.scene, items, budget: out.budget });
}


// ---------- 「聞く」モード（声を出せない場所向け。聞いて選ぶ） ----------
// 授業の1回として lessons に保存し、context.mode = 'listen' で会話の授業と区別する。採点と復習日はコードで決める。
export interface ListenQuestion {
  audio: string; reading: string; translation: string; question: string; choices: string[]; answer_index: number;
  explanation: string; term: string; term_reading: string; term_meaning: string;
}

export async function listenStart(d: Deps, body: AnyRec = {}, rnd: () => number = Math.random): Promise<Reply> {
  // 作りかけ（未回答）があれば、AIを呼ばずに再開する
  if (typeof body?.lesson_id === 'string') {
    const open = await d.repo.getLesson(body.lesson_id);
    if (open?.status === 'active' && open.context?.mode === 'listen') {
      return reply(200, { lesson_id: open.id, topic: open.context.topic, questions: open.context.questions, resumed: true });
    }
  }
  const profile = await d.repo.getProfile();
  const { block, budget: gateBudget } = await gate(d, profile);
  if (block) return block;
  const lang = profile.target_language;
  const [ctx, level] = await Promise.all([d.repo.loadStartContext(lang, todayIn(CONFIG.TIMEZONE, d.now())), d.repo.getLevel(lang)]);
  const def = LEVELS[lang]?.[level - 1];
  const system = buildListenPrompt({ native: profile.native_language, target: lang, level, levelName: def?.name ?? '', canDo: def?.can ?? '',
    context: `${profile.profile_summary}\n${formatLessonContext(ctx)}`.trim() });

  let quiz: { topic: string; questions: ListenQuestion[] } | null = null;
  let used = gateBudget.used_jpy, budget = gateBudget;
  const usage: Usage = { inputTokens: 0, outputTokens: 0, costJpy: 0 };
  for (let attempt = 0; attempt < CONFIG.LIMITS.END_AI_ATTEMPTS && !quiz; attempt++) {
    let out;
    try {
      out = await callAndLog(d, 'listen', null, { system, messages: [{ role: 'user', text: '聞き取り問題をJSONで出力してください。' }],
        maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_LISTENING_QUIZ }, profile, used);
    } catch (e) { return aiFail(e); }
    used += out.usage.costJpy; budget = out.budget;
    usage.inputTokens += out.usage.inputTokens; usage.outputTokens += out.usage.outputTokens; usage.costJpy += out.usage.costJpy;
    const parsed = parseJsonLoose(out.text);
    if (validate(LISTEN_SCHEMA, parsed).length) continue;
    const q = parsed as { topic: string; questions: ListenQuestion[] };
    if (q.questions.every((x) => new Set(x.choices.map((c) => c.trim())).size === x.choices.length)) quiz = q;
  }
  if (!quiz) return reply(502, { error: 'invalid_ai_output' });

  const questions = quiz.questions.map((q) => ({ ...q, ...shuffleQuestion(q, rnd) }));
  const context = { ...ctx, mode: 'listen', topic: quiz.topic, questions };
  const lessonId = await d.repo.createLesson({ language: lang, context });
  await d.repo.appendTurn(lessonId, { userText: '', modelText: quiz.topic, usage, at: d.now().toISOString() });
  return reply(200, { lesson_id: lessonId, topic: quiz.topic, questions, budget });
}

export async function listenSubmit(d: Deps, body: AnyRec): Promise<Reply> {
  if (!body?.lesson_id) return reply(400, { error: 'bad_request' });
  const lesson = await d.repo.getLesson(String(body.lesson_id));
  if (!lesson) return reply(404, { error: 'lesson_not_found' });
  if (lesson.context?.mode !== 'listen') return reply(400, { error: 'bad_request' });
  if (lesson.status !== 'active') return reply(200, { status: 'already_ended' });
  const questions = lesson.context.questions as ListenQuestion[];
  const answers = body?.answers;
  if (!Array.isArray(answers) || answers.length !== questions.length || !answers.every((a) => Number.isInteger(a) && a >= 0 && a <= 3)) {
    return reply(400, { error: 'bad_request' });
  }
  const right = questions.map((q, i) => answers[i] === q.answer_index);
  const correct = right.filter(Boolean).length;
  const today = todayIn(CONFIG.TIMEZONE, d.now());
  const existing = await d.repo.getExisting(lesson.language, { terms: questions.map((q) => q.term), patterns: [], symbols: [] });

  // 復習日が来ていない語に正解しても、習得度は進めない（4択の正解だけで水増ししない）。間違いは常に反映する
  const vocabulary = questions.map((q, i) => {
    const e = existing.vocabulary.get(q.term);
    const counts = !e || !right[i] || !e.nextReviewDate || e.nextReviewDate <= today;
    return { term: q.term, reading: q.term_reading, meaning: q.term_meaning, example: q.audio,
      attempts: counts ? 1 : 0, correct: counts && right[i] ? 1 : 0, hint_used: false };
  });
  const mistakes = questions.flatMap((q, i) => (right[i] ? [] : [{ question: `${q.audio} / ${q.question}`,
    user_answer: q.choices[answers[i]], correct_answer: q.choices[q.answer_index], reason: q.explanation, category: 'context' }]));
  const summary = `🎧 ${lesson.context.topic} (${correct}/${questions.length})`;
  const payload = buildApplyPayload({ existing, validRetestIds: new Set(), today, aiResult: {
    summary, next_plan: (lesson.context.next_plan as string) ?? '', profile_summary: '',
    vocabulary, grammar: [], letters: [], mistakes, retests: [], skills: [] } });
  payload.test = { total: questions.length, correct };
  try { await d.repo.applyResult(lesson.id, payload); } catch { return reply(500, { error: 'save_failed' }); }
  return reply(200, { status: 'saved', correct, total: questions.length, summary });
}
