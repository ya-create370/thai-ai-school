-- RLSテスト。Supabase の SQL Editor（本番ではなく開発用プロジェクト推奨）または psql で実行できる。
-- 全体を1トランザクションで実行し、最後に ROLLBACK するのでデータは残らない。
-- 失敗時は例外で止まる。最後に 'RLS TESTS PASSED' が出れば合格。
begin;

-- 1) public の全テーブルでRLSが有効
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
           where n.nspname='public' and c.relkind='r' and not c.relrowsecurity loop
    raise exception 'RLS disabled on table %', r.relname;
  end loop;
end $$;

-- 2) 2人のユーザーを用意（profiles はトリガで自動作成される）
update public.app_settings set invite_only = false;
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001','a@example.test'),
  ('bbbbbbbb-0000-0000-0000-000000000002','b@example.test');

-- 3) ユーザーAとしてデータ作成
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001', true);

insert into public.lessons (id, language) values ('11111111-1111-1111-1111-111111111111','th');
insert into public.vocabulary (language, term, meaning) values ('th','สวัสดี','こんにちは');
insert into public.mistakes (lesson_id, language, question, category)
  values ('11111111-1111-1111-1111-111111111111','th','q','vocabulary');
select public.log_usage(null,'lesson-chat','m',10,10,1.5,'ok');

do $$ begin
  if (select count(*) from public.vocabulary) <> 1 then raise exception 'A should see own vocabulary'; end if;
  if (select count(*) from public.profiles) <> 1 then raise exception 'A should see own profile'; end if;
  if public.usage_since(now() - interval '1 day') <> 1.5 then raise exception 'usage_since wrong'; end if;
end $$;

-- 4) ユーザーBには何も見えない／書けない
select set_config('request.jwt.claim.sub','bbbbbbbb-0000-0000-0000-000000000002', true);
do $$
declare t text; n int; ok boolean;
begin
  foreach t in array array['lessons','vocabulary','grammar','letters','skills','mistakes','reviews','tests','usage_log'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'B can see % rows in %', n, t; end if;
  end loop;
  if (select count(*) from public.profiles) <> 1 then raise exception 'B should only see own profile'; end if;
  if (select user_id from public.profiles) <> 'bbbbbbbb-0000-0000-0000-000000000002' then raise exception 'B sees wrong profile'; end if;

  -- 他人の user_id での INSERT は拒否される
  ok := false;
  begin
    insert into public.vocabulary (user_id, language, term) values ('aaaaaaaa-0000-0000-0000-000000000001','th','x');
  exception when others then ok := true; end;
  if not ok then raise exception 'B could insert as A'; end if;

  -- 他人の授業IDを参照する mistakes は拒否される（複合FK）
  ok := false;
  begin
    insert into public.mistakes (lesson_id, language, question) values ('11111111-1111-1111-1111-111111111111','th','x');
  exception when others then ok := true; end;
  if not ok then raise exception 'B could reference As lesson'; end if;

  -- UPDATE / DELETE は0行（他人の行は見えない）
  update public.vocabulary set meaning = 'hacked';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'B updated As rows'; end if;
  delete from public.vocabulary;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'B deleted As rows'; end if;

  -- usage_log への直接書き込みは不可
  ok := false;
  begin
    insert into public.usage_log (function_name, cost_jpy) values ('x', 0);
  exception when others then ok := true; end;
  if not ok then raise exception 'direct usage_log insert allowed'; end if;

  -- Bの利用量にAの分が混ざらない
  if public.usage_since(now() - interval '1 day') <> 0 then raise exception 'B sees As usage'; end if;
end $$;

-- 5) anon（未ログイン）は何も見えない／書けない
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','', true);
do $$
declare ok boolean := false;
begin
  begin perform count(*) from public.vocabulary; exception when others then ok := true; end;
  if not ok then raise exception 'anon can read vocabulary'; end if;
end $$;

-- 6) apply_lesson_result: Aは保存でき、Bは他人の授業を終了できず、再実行しても二重適用されない
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-0000-0000-0000-000000000002', true);
do $$
declare ok boolean := false;
begin
  begin perform public.apply_lesson_result('11111111-1111-1111-1111-111111111111','{}'::jsonb);
  exception when others then ok := true; end;
  if not ok then raise exception 'B applied As lesson'; end if;
end $$;

select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001', true);
do $$
declare r jsonb; mid uuid;
begin
  r := public.apply_lesson_result('11111111-1111-1111-1111-111111111111', jsonb_build_object(
    'summary','s','next_plan','np','profile_summary','ps','test', jsonb_build_object('total',3,'correct',2),
    'vocabulary', jsonb_build_array(jsonb_build_object('term','สวัสดี','meaning','やあ','correct_delta',1,'wrong_delta',0,
        'mastery',2,'ease',2.5,'interval_days',6,'repetitions',2,'next_review_date','2026-12-20')),
    'mistakes', jsonb_build_array(jsonb_build_object('question','Q','user_answer','x','correct_answer','y','reason','r','category','prosody')),
    'reviews', jsonb_build_array(jsonb_build_object('item_type','vocabulary','item_key','สวัสดี','quality',4,'prev_interval_days',1,'new_interval_days',6))));
  if (r->>'already_applied')::boolean then raise exception 'first apply flagged already_applied'; end if;
  if (select correct_count from public.vocabulary where term='สวัสดี') <> 1 then raise exception 'vocab count'; end if;
  if (select status from public.lessons) <> 'ended' then raise exception 'lesson not ended'; end if;
  if (select profile_summary from public.profiles) <> 'ps' then raise exception 'profile_summary not saved'; end if;
  if (select next_plan from public.learning_state where language='th') <> 'np' then raise exception 'next_plan not saved'; end if;
  r := public.apply_lesson_result('11111111-1111-1111-1111-111111111111', '{"vocabulary":[{"term":"สวัสดี","correct_delta":5,"wrong_delta":0,"mastery":5,"ease":2.5,"interval_days":1,"repetitions":1}]}'::jsonb);
  if not (r->>'already_applied')::boolean then raise exception 'second apply not detected'; end if;
  if (select correct_count from public.vocabulary where term='สวัสดี') <> 1 then raise exception 'double applied'; end if;
end $$;

reset role;
rollback;
select 'RLS TESTS PASSED' as result;
