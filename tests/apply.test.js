// コードが作る保存ペイロード → 実際のSQL関数 apply_lesson_result（PGlite上）の結合テスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { buildApplyPayload } from '../supabase/functions/_shared/lessonEnd.ts';
import { validResult } from './schema.test.js';

const U = 'aaaaaaaa-0000-0000-0000-000000000001';
const L = '11111111-1111-1111-1111-111111111111';
const L2 = '22222222-2222-2222-2222-222222222222';
const M = '33333333-3333-3333-3333-333333333333';

async function setup() {
  const db = new PGlite();
  await db.exec(readFileSync(new URL('./shim/supabase_shim.sql', import.meta.url), 'utf8'));
  for (const f of readdirSync(new URL('../supabase/migrations/', import.meta.url)).sort())
    await db.exec(readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8'));
  await db.exec(`update public.app_settings set invite_only = false; insert into auth.users (id) values ('${U}');`);
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${U}', false);`);
  return db;
}
const empty = () => ({ vocabulary: new Map(), grammar: new Map(), letters: new Map() });
const apply = (db, id, p) => db.query('select public.apply_lesson_result($1, $2::jsonb) as r', [id, JSON.stringify(p)]);

test('授業終了ペイロードがDBに保存され、翌授業で既存項目の復習間隔が進む', async () => {
  const db = await setup();
  await db.exec(`insert into lessons (id, language) values ('${L}','th'), ('${L2}','th');`);
  await db.exec(`insert into mistakes (id, lesson_id, language, question, category) values ('${M}','${L}','th','old','prosody');`);

  const ai = validResult();
  ai.grammar = [{ pattern: 'ไม่ + V', explanation: '否定', attempts: 1, correct: 0, hint_used: false }];
  ai.letters = [{ symbol: 'ก', reading: 'gor', attempts: 0, correct: 0, hint_used: false }];
  ai.retests = [{ mistake_id: M, correct: true }];
  const p1 = buildApplyPayload({ aiResult: ai, existing: empty(), validRetestIds: new Set([M]), today: '2026-12-10' });
  const r1 = (await apply(db, L, p1)).rows[0].r;
  assert.equal(r1.already_applied, false);

  const v = (await db.query(`select * from vocabulary where term = 'สวัสดี'`)).rows[0];
  assert.equal(v.correct_count, 2); assert.equal(v.mastery, 1); assert.equal(String(v.next_review_date).slice(0, 10) >= '2026-12-11', true);
  const g = (await db.query(`select * from grammar`)).rows[0];
  assert.equal(g.wrong_count, 1); assert.equal(g.mastery, 0);
  assert.equal((await db.query(`select count(*)::int c from letters`)).rows[0].c, 1);
  assert.equal((await db.query(`select retest_result from mistakes where id = '${M}'`)).rows[0].retest_result, 'correct');
  assert.equal((await db.query(`select count(*)::int c from mistakes where question = 'q'`)).rows[0].c, 1, '新しい誤答が保存される');
  assert.equal((await db.query(`select count(*)::int c from reviews`)).rows[0].c, 2);
  assert.equal((await db.query(`select status from lessons where id = '${L}'`)).rows[0].status, 'ended');
  const ls = (await db.query(`select * from learning_state`)).rows[0];
  assert.deepEqual([ls.next_plan, ls.lesson_count, ls.total_answered, ls.total_correct], ['p', 1, 3, 2]);
  assert.equal((await db.query(`select profile_summary from profiles`)).rows[0].profile_summary, 'ps');

  // 同じ授業の二重適用は無視される
  assert.equal((await apply(db, L, p1)).rows[0].r.already_applied, true);
  assert.equal((await db.query(`select correct_count from vocabulary where term = 'สวัสดี'`)).rows[0].correct_count, 2);

  // 2回目の授業: 既存の状態を読み込み、復習間隔が進む（1日→4日）
  const ex = (await db.query(`select term, mastery, ease, interval_days, repetitions, next_review_date from vocabulary`)).rows;
  const existing = empty();
  for (const r of ex) existing.vocabulary.set(r.term, { mastery: r.mastery, ease: Number(r.ease), intervalDays: r.interval_days,
    repetitions: r.repetitions, nextReviewDate: null });
  const ai2 = validResult(); ai2.mistakes = [];
  const p2 = buildApplyPayload({ aiResult: ai2, existing, validRetestIds: new Set(), today: '2026-12-11' });
  await apply(db, L2, p2);
  const v2 = (await db.query(`select * from vocabulary where term = 'สวัสดี'`)).rows[0];
  assert.deepEqual([v2.correct_count, v2.interval_days, v2.repetitions, v2.mastery], [4, 4, 2, 2]);
  assert.equal((await db.query(`select to_char(next_review_date,'YYYY-MM-DD') d from vocabulary where term = 'สวัสดี'`)).rows[0].d, '2026-12-15');
});

test('要約なし保存: 授業は閉じ、学習状態の next_plan は上書きされない', async () => {
  const db = await setup();
  await db.exec(`insert into lessons (id, language) values ('${L}','th'), ('${L2}','th');`);
  await db.exec(`insert into learning_state (language, next_plan, last_summary) values ('th','前回の計画','前回の要約');`);
  await apply(db, L, { final_status: 'ended_unsummarized', test: { total: 0, correct: 0 } });
  const ls = (await db.query(`select next_plan, last_summary from learning_state`)).rows[0];
  assert.deepEqual([ls.next_plan, ls.last_summary], ['前回の計画', '前回の要約']);
  assert.equal((await db.query(`select status from lessons where id='${L}'`)).rows[0].status, 'ended_unsummarized');
});

test('不正な値はDB制約で拒否され、途中まで保存されない（トランザクション）', async () => {
  const db = await setup();
  await db.exec(`insert into lessons (id, language) values ('${L}','th');`);
  const bad = { vocabulary: [{ term: 'a', correct_delta: 0, wrong_delta: 0, mastery: 9, ease: 2.5, interval_days: 1, repetitions: 1 }],
    mistakes: [{ question: 'q', category: 'prosody' }], test: { total: 0, correct: 0 } };
  await assert.rejects(() => apply(db, L, bad));
  assert.equal((await db.query(`select count(*)::int c from mistakes`)).rows[0].c, 0);
  assert.equal((await db.query(`select status from lessons`)).rows[0].status, 'active');
});
