import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { lessonStart, lessonSpeak, lessonLiveToken } from '../supabase/functions/_shared/handlers.ts';

const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const A = '00000000-0000-0000-0000-00000000000a';

async function db() {
  const d = new PGlite();
  await d.exec(rd('tests/shim/supabase_shim.sql'));
  for (const f of readdirSync(new URL('../supabase/migrations/', import.meta.url)).sort()) await d.exec(rd('supabase/migrations/' + f));
  return d;
}

test('招待制: 招待のないメールは登録できず、招待されたメールはテスターになる', async () => {
  const d = await db();
  await assert.rejects(d.query('insert into auth.users (id, email) values ($1, $2)', [A, 'x@example.com']), /not_invited/);
  await d.exec("insert into invited_emails (email, monthly_cap_jpy) values ('Friend@Example.com', 50)");
  await d.query('insert into auth.users (id, email) values ($1, $2)', [A, 'friend@example.com']);
  const { rows } = await d.query('select role, monthly_cap_jpy, allow_ai_voice from account_access');
  assert.deepEqual(rows, [{ role: 'tester', monthly_cap_jpy: 50, allow_ai_voice: false }]);
});

test('テスターは自分の権限や上限を変えられず、全員の合計はコードから読める', async () => {
  const d = await db();
  await d.exec("insert into invited_emails (email) values ('a@example.com')");
  await d.query('insert into auth.users (id, email) values ($1, $2)', [A, 'a@example.com']);
  await d.query("insert into usage_log (user_id, function_name, cost_jpy) values ($1, 'x', 12.5)", [A]);
  await d.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${A}', false);`);
  await d.exec("update account_access set role = 'full', monthly_cap_jpy = 99999").catch(() => {});
  assert.deepEqual((await d.query('select role, monthly_cap_jpy from account_access')).rows, [{ role: 'tester', monthly_cap_jpy: 100 }]);
  await assert.rejects(d.exec("insert into invited_emails (email) values ('b@example.com')"));
  await assert.rejects(d.query('select * from app_settings'));
  const { rows } = await d.query("select * from tester_budget(now() - interval '1 day')");
  assert.equal(Number(rows[0].used), 12.5); assert.equal(rows[0].cap, 1000);
});

function env(profile, all = { used: 0, cap: 1000 }) {
  let called = 0;
  const repo = {
    getProfile: async () => ({ native_language: 'ja', target_language: 'th', profile_summary: '', monthly_budget_jpy: 100, ...profile }),
    usageSince: async () => 0, recentCalls: async () => 0, testerBudget: async () => all,
    getLesson: async () => ({ id: 'L', status: 'active', turn_count: 0, context: {}, transcript: [] }),
  };
  const call = async () => { called++; throw new Error('should not be called'); };
  return { d: { repo, callModel: call, callTts: call, createLiveToken: call, now: () => new Date('2026-12-17T05:00:00Z'), modelName: 'm' }, called: () => called };
}

test('テスター: 合計の上限に達したら402。AIの声とリアルタイム音声は403。AIは呼ばない', async () => {
  const over = env({ tester: true }, { used: 1000, cap: 1000 });
  assert.equal((await lessonStart(over.d)).status, 402);
  const t = env({ tester: true });
  assert.equal((await lessonSpeak(t.d, { text: 'a' })).status, 403);
  assert.equal((await lessonLiveToken(t.d, { lesson_id: 'L' })).status, 403);
  assert.equal(over.called() + t.called(), 0);
});

test('招待リンク: 人数と期限の範囲だけ登録でき、テスターになる', async () => {
  const d = await db();
  await d.exec("insert into invite_links (code, max_uses) values ('ok', 1); insert into invite_links (code, expires_at) values ('old', now() - interval '1 day')");
  const signup = (n, code) => d.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::jsonb)',
    [`00000000-0000-0000-0000-00000000000${n}`, `u${n}@example.com`, JSON.stringify({ invite_code: code })]);
  await assert.rejects(signup(1, 'old'), /not_invited/);
  await assert.rejects(signup(2, 'nope'), /not_invited/);
  await signup(3, 'ok');
  await assert.rejects(signup(4, 'ok'), /not_invited/);
  assert.deepEqual((await d.query('select role, monthly_cap_jpy from account_access')).rows, [{ role: 'tester', monthly_cap_jpy: 100 }]);
  await d.exec(`set role authenticated`);
  await assert.rejects(d.query('select * from invite_links'));
});
