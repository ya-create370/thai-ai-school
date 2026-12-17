// Supabase（ユーザーのJWTで動くクライアント）経由のDBアクセス。RLSがそのまま効く。
import type { ExistingItem, ExistingMaps } from './lessonEnd.ts';
import type { LessonRow, LevelTestRow, Profile, Repo, StartContext, Usage } from './handlers.ts';
import { CONFIG } from './config.ts';

// deno-lint-ignore no-explicit-any
type Sb = any;

function must<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

const toExisting = (r: Record<string, unknown>): ExistingItem => ({
  mastery: Number(r.mastery), ease: Number(r.ease), intervalDays: Number(r.interval_days),
  repetitions: Number(r.repetitions), nextReviewDate: (r.next_review_date as string | null) ?? null,
});

// deno-lint-ignore no-explicit-any
const toTest = (r: any): LevelTestRow => ({ id: r.id, language: r.language, level: Number(r.detail?.level), status: r.detail?.status === 'done' ? 'done' : 'open',
  questions: r.detail?.questions ?? [], answers: r.detail?.answers ?? null, correct: Number(r.correct), total: Number(r.total), passed: r.detail?.passed ?? null, created_at: r.created_at });

export function createRepo(sb: Sb, userId: string): Repo {
  return {
    async getProfile(): Promise<Profile> {
      const cols = 'native_language,target_language,profile_summary,monthly_budget_jpy';
      const [got, access] = await Promise.all([sb.from('profiles').select(cols).eq('user_id', userId).maybeSingle(),
        sb.from('account_access').select('role,monthly_cap_jpy,allow_ai_voice').eq('user_id', userId).maybeSingle()]);
      let profile = got.data;
      if (!profile) {
        must(await sb.from('profiles').upsert({ user_id: userId }, { onConflict: 'user_id' }), 'profile upsert');
        profile = must(await sb.from('profiles').select(cols).eq('user_id', userId).single(), 'profile');
      }
      const a = must(access, 'access') as { role: string; monthly_cap_jpy: number; allow_ai_voice: boolean } | null;
      if (a?.role === 'full') return profile;
      // 権限の行が無い場合も、安全側でテスター扱い。上限は本人が変えられない値を使う
      return { ...profile, tester: true, ai_voice: !!a?.allow_ai_voice, monthly_budget_jpy: a?.monthly_cap_jpy ?? 100 };
    },
    async testerBudget(sinceIso) {
      const rows = must(await sb.rpc('tester_budget', { p_since: sinceIso }), 'tester_budget') as { used: number; cap: number }[];
      return { used: Number(rows[0]?.used ?? 0), cap: Number(rows[0]?.cap ?? 0) };
    },
    async usageSince(sinceIso) {
      return Number(must(await sb.rpc('usage_since', { p_since: sinceIso }), 'usage_since') ?? 0);
    },
    async recentCalls(seconds) {
      return Number(must(await sb.rpc('recent_call_count', { p_seconds: seconds }), 'recent_call_count') ?? 0);
    },
    async logUsage(a) {
      must(await sb.rpc('log_usage', { p_lesson_id: a.lessonId, p_function: a.fn, p_model: a.model,
        p_input_tokens: a.usage.inputTokens, p_output_tokens: a.usage.outputTokens, p_cost_jpy: a.usage.costJpy,
        p_status: a.status }), 'log_usage');
    },
    async loadStartContext(language, today): Promise<StartContext> {
      const n = CONFIG.LIMITS.CONTEXT_ITEMS;
      const due = (table: string, cols: string, limit: number) =>
        sb.from(table).select(cols).eq('language', language).lte('next_review_date', today)
          .order('next_review_date', { ascending: true }).limit(limit);
      const [v, g, l, m, ls] = await Promise.all([
        due('vocabulary', 'term,reading,meaning,mastery,next_review_date', n.vocabulary),
        due('grammar', 'pattern,explanation,mastery,next_review_date', n.grammar),
        due('letters', 'symbol,reading,mastery,next_review_date', n.letters),
        sb.from('mistakes').select('id,question,correct_answer,category').eq('language', language)
          .in('retest_result', ['pending', 'wrong']).order('created_at', { ascending: false }).limit(n.mistakes),
        sb.from('learning_state').select('next_plan,last_summary').eq('language', language).maybeSingle(),
      ]);
      return { vocabulary: must(v, 'due vocabulary'), grammar: must(g, 'due grammar'), letters: must(l, 'due letters'),
        mistakes: must(m, 'mistakes'), next_plan: ls.data?.next_plan ?? '', last_summary: ls.data?.last_summary ?? '' };
    },
    async createLesson({ language, context }) {
      const row = must(await sb.from('lessons').insert({ user_id: userId, language, context }).select('id').single(), 'create lesson');
      return row.id;
    },
    async getLesson(id): Promise<LessonRow | null> {
      const res = await sb.from('lessons').select('id,language,status,turn_count,context,transcript,ai_result').eq('id', id).maybeSingle();
      return must(res, 'get lesson');
    },
    async appendTurn(id, t) {
      const cur = must(await sb.from('lessons')
        .select('transcript,turn_count,ai_call_count,input_tokens,output_tokens,cost_jpy').eq('id', id).single(), 'lesson read');
      const transcript = [...cur.transcript];
      if (t.userText) transcript.push({ role: 'user', text: t.userText, at: t.at });
      transcript.push({ role: 'model', text: t.modelText, at: t.at });
      const turn = cur.turn_count + (t.userText ? 1 : 0);
      must(await sb.from('lessons').update({
        transcript, turn_count: turn, ai_call_count: cur.ai_call_count + 1,
        input_tokens: cur.input_tokens + t.usage.inputTokens, output_tokens: cur.output_tokens + t.usage.outputTokens,
        cost_jpy: Number(cur.cost_jpy) + t.usage.costJpy,
      }).eq('id', id), 'lesson append');
      return turn;
    },
    async addLessonUsage(id, u: Usage) {
      const cur = must(await sb.from('lessons').select('ai_call_count,input_tokens,output_tokens,cost_jpy').eq('id', id).single(), 'lesson read');
      must(await sb.from('lessons').update({ ai_call_count: cur.ai_call_count + 1,
        input_tokens: cur.input_tokens + u.inputTokens, output_tokens: cur.output_tokens + u.outputTokens,
        cost_jpy: Number(cur.cost_jpy) + u.costJpy }).eq('id', id), 'lesson usage');
    },
    async getExisting(language, keys): Promise<ExistingMaps> {
      const q = async (table: string, col: string, vals: string[]) => {
        const m = new Map<string, ExistingItem>();
        if (!vals.length) return m;
        const rows = must(await sb.from(table).select(`${col},mastery,ease,interval_days,repetitions,next_review_date`)
          .eq('language', language).in(col, vals), `existing ${table}`);
        for (const r of rows) m.set(r[col], toExisting(r));
        return m;
      };
      const [vocabulary, grammar, letters] = await Promise.all([
        q('vocabulary', 'term', keys.terms), q('grammar', 'pattern', keys.patterns), q('letters', 'symbol', keys.symbols)]);
      return { vocabulary, grammar, letters };
    },
    async saveAiResult(id, aiResult) {
      must(await sb.from('lessons').update({ ai_result: aiResult }).eq('id', id), 'save ai_result');
    },
    async applyResult(id, payload) {
      return must(await sb.rpc('apply_lesson_result', { p_lesson_id: id, p: payload }), 'apply_lesson_result');
    },
    async getLevel(language) {
      const r = must(await sb.from('learning_state').select('level').eq('language', language).maybeSingle(), 'get level');
      return Number(r?.level ?? 1);
    },
    async setLevel(language, level) {
      must(await sb.from('learning_state').upsert({ user_id: userId, language, level }, { onConflict: 'user_id,language' }), 'set level');
    },
    async vocabMastery(language) {
      return must(await sb.from('vocabulary').select('term,reading,meaning,mastery').eq('language', language).limit(5000), 'vocab mastery');
    },
    async findLevelTests(language, level) {
      const rows = must(await sb.from('tests').select('id,language,total,correct,detail,created_at').eq('language', language).eq('kind', 'level_up')
        .order('created_at', { ascending: false }).limit(20), 'find level tests');
      return rows.map(toTest).filter((t: LevelTestRow) => t.level === level);
    },
    async createLevelTest({ language, level, questions }) {
      const row = must(await sb.from('tests').insert({ user_id: userId, language, kind: 'level_up', total: questions.length, correct: 0,
        detail: { level, status: 'open', questions, answers: null, passed: null } }).select('id,language,total,correct,detail,created_at').single(), 'create level test');
      return toTest(row);
    },
    async getLevelTest(id) {
      const row = must(await sb.from('tests').select('id,language,total,correct,detail,created_at').eq('id', id).eq('kind', 'level_up').maybeSingle(), 'get level test');
      return row ? toTest(row) : null;
    },
    async finishLevelTest(id, a) {
      const cur = must(await sb.from('tests').select('detail').eq('id', id).single(), 'read level test');
      must(await sb.from('tests').update({ total: a.total, correct: a.correct, detail: { ...cur.detail, status: 'done', answers: a.answers, passed: a.passed } }).eq('id', id), 'finish level test');
    },
  };
}
