-- 個人専属AIタイ語スクール MVP: 初期スキーマ
-- 方針: 全テーブルに user_id / created_at / updated_at、全テーブルでRLS有効。
-- 列名に特定言語の名前は使わない（language / native_language の値で切り替える）。


-- ---------- 共通 ----------
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique default auth.uid() references auth.users(id) on delete cascade,
  display_name text not null default '',
  native_language text not null default 'ja' check (native_language ~ '^[a-z]{2,3}$'),
  target_language text not null default 'th' check (target_language ~ '^[a-z]{2,3}$'),
  ui_language text not null default 'ja' check (ui_language ~ '^[a-z]{2,3}$'),
  reading_mode text not null default 'romanization',   -- 読みの表示切替の種類
  profile_summary text not null default '' check (char_length(profile_summary) <= 1500), -- 約500字の学習者要約
  monthly_budget_jpy integer check (monthly_budget_jpy is null or monthly_budget_jpy >= 0), -- null = 設定ファイルの既定値
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- lessons ----------
create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  language text not null,
  status text not null default 'active' check (status in ('active','ended','ended_unsummarized')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  turn_count integer not null default 0 check (turn_count >= 0),
  context jsonb not null default '{}'::jsonb,      -- 授業開始時にAIへ渡した対象データ
  transcript jsonb not null default '[]'::jsonb,   -- [{role, text, at}]
  ai_result jsonb,                                 -- 検証済みの授業終了JSON（再試行時に再利用）
  summary text not null default '',
  next_plan text not null default '',
  ai_call_count integer not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_jpy numeric(10,4) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);
create index lessons_user_started_idx on public.lessons (user_id, started_at desc);

-- ---------- 学習項目（vocabulary / grammar / letters） ----------
create table public.vocabulary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  language text not null,
  term text not null,
  reading text not null default '',
  readings jsonb not null default '{}'::jsonb,     -- {"romanization":"...","kana":"..."} など表示切替用
  prosody text not null default '',                -- 声調・アクセントなど（任意）
  meaning text not null default '',
  example text not null default '',
  correct_count integer not null default 0 check (correct_count >= 0),
  wrong_count integer not null default 0 check (wrong_count >= 0),
  mastery smallint not null default 0 check (mastery between 0 and 5),
  ease numeric(4,2) not null default 2.50 check (ease >= 1.3),
  interval_days integer not null default 0 check (interval_days >= 0),
  repetitions integer not null default 0 check (repetitions >= 0),
  next_review_date date,
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, language, term)
);
create index vocabulary_due_idx on public.vocabulary (user_id, language, next_review_date);

create table public.grammar (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  language text not null,
  pattern text not null,
  explanation text not null default '',
  example text not null default '',
  correct_count integer not null default 0 check (correct_count >= 0),
  wrong_count integer not null default 0 check (wrong_count >= 0),
  mastery smallint not null default 0 check (mastery between 0 and 5),
  ease numeric(4,2) not null default 2.50 check (ease >= 1.3),
  interval_days integer not null default 0 check (interval_days >= 0),
  repetitions integer not null default 0 check (repetitions >= 0),
  next_review_date date,
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, language, pattern)
);
create index grammar_due_idx on public.grammar (user_id, language, next_review_date);

create table public.letters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  language text not null,
  symbol text not null,                             -- 文字
  reading text not null default '',
  readings jsonb not null default '{}'::jsonb,
  note text not null default '',
  correct_count integer not null default 0 check (correct_count >= 0),
  wrong_count integer not null default 0 check (wrong_count >= 0),
  mastery smallint not null default 0 check (mastery between 0 and 5),
  ease numeric(4,2) not null default 2.50 check (ease >= 1.3),
  interval_days integer not null default 0 check (interval_days >= 0),
  repetitions integer not null default 0 check (repetitions >= 0),
  next_review_date date,
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, language, symbol)
);
create index letters_due_idx on public.letters (user_id, language, next_review_date);

create table public.skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  language text not null,
  skill text not null,                              -- 例: listening / speaking / 挨拶 など自由
  level smallint not null default 0 check (level between 0 and 5),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, language, skill)
);

-- ---------- mistakes / reviews / tests ----------
create table public.mistakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id uuid,
  language text not null,
  question text not null,
  user_answer text not null default '',
  correct_answer text not null default '',
  reason text not null default '',
  category text not null default 'vocabulary' check (category in ('prosody','vocabulary','grammar','context')),
  retest_result text not null default 'pending' check (retest_result in ('pending','correct','wrong')),
  retest_count integer not null default 0 check (retest_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 他人の授業を参照できないよう (id, user_id) で結合する
  foreign key (lesson_id, user_id) references public.lessons (id, user_id) on delete set null (lesson_id)
);
create index mistakes_user_idx on public.mistakes (user_id, language, retest_result, created_at desc);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id uuid,
  language text not null,
  item_type text not null check (item_type in ('vocabulary','grammar','letter')),
  item_key text not null,
  quality smallint not null check (quality between 0 and 5),
  prev_interval_days integer not null default 0,
  new_interval_days integer not null default 0,
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (lesson_id, user_id) references public.lessons (id, user_id) on delete set null (lesson_id)
);
create index reviews_user_idx on public.reviews (user_id, reviewed_at desc);

create table public.tests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id uuid,
  language text not null,
  kind text not null default 'lesson_check',
  total integer not null default 0 check (total >= 0),
  correct integer not null default 0 check (correct >= 0),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (lesson_id, user_id) references public.lessons (id, user_id) on delete set null (lesson_id)
);

-- ---------- learning_state（言語ごとの現在地と次回計画） ----------
create table public.learning_state (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  language text not null,
  next_plan text not null default '',
  last_summary text not null default '',
  lesson_count integer not null default 0 check (lesson_count >= 0),
  total_answered integer not null default 0 check (total_answered >= 0),
  total_correct integer not null default 0 check (total_correct >= 0),
  last_lesson_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, language),
  foreign key (last_lesson_id, user_id) references public.lessons (id, user_id) on delete set null (last_lesson_id)
);

-- ---------- usage_log（予算ガード用。書き込みは log_usage() 経由のみ） ----------
create table public.usage_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id uuid,
  function_name text not null,
  model text not null default '',
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_jpy numeric(10,4) not null default 0 check (cost_jpy >= 0),
  status text not null default 'ok',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index usage_log_user_idx on public.usage_log (user_id, created_at desc);

-- ---------- updated_at トリガ ----------
do $$
declare t text;
begin
  foreach t in array array['profiles','lessons','vocabulary','grammar','letters','skills',
                           'mistakes','reviews','tests','learning_state','usage_log']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
                   t || '_set_updated_at', t);
  end loop;
end $$;

-- ---------- RLS（全テーブル有効。自分の行のみ） ----------
do $$
declare t text;
begin
  foreach t in array array['profiles','lessons','vocabulary','grammar','letters','skills',
                           'mistakes','reviews','tests','learning_state']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy %I on public.%I for all to authenticated
                      using (user_id = (select auth.uid()))
                      with check (user_id = (select auth.uid()))$p$, t || '_own', t);
  end loop;
end $$;

-- usage_log は読み取りのみ（直接 INSERT/UPDATE/DELETE は不可）
alter table public.usage_log enable row level security;
create policy usage_log_select_own on public.usage_log for select to authenticated
  using (user_id = (select auth.uid()));

-- anon には何も許可しない
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.usage_log from authenticated;

-- ---------- 新規ユーザー作成時に profile を作る ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 予算ガード用の関数 ----------
create or replace function public.log_usage(
  p_lesson_id uuid, p_function text, p_model text,
  p_input_tokens int, p_output_tokens int, p_cost_jpy numeric, p_status text default 'ok')
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_input_tokens < 0 or p_output_tokens < 0 or p_cost_jpy < 0 then raise exception 'invalid_usage'; end if;
  insert into public.usage_log (user_id, lesson_id, function_name, model, input_tokens, output_tokens, cost_jpy, status)
  values (auth.uid(), p_lesson_id, p_function, p_model, p_input_tokens, p_output_tokens, p_cost_jpy, p_status);
end $$;

create or replace function public.usage_since(p_since timestamptz) returns numeric
language sql stable security invoker set search_path = public as $$
  select coalesce(sum(cost_jpy), 0) from public.usage_log
  where user_id = auth.uid() and created_at >= p_since and status = 'ok';
$$;

create or replace function public.recent_call_count(p_seconds int) returns int
language sql stable security invoker set search_path = public as $$
  select count(*)::int from public.usage_log
  where user_id = auth.uid() and created_at >= now() - make_interval(secs => p_seconds);
$$;

revoke all on function public.log_usage(uuid,text,text,int,int,numeric,text) from public, anon;
grant execute on function public.log_usage(uuid,text,text,int,int,numeric,text) to authenticated;
revoke all on function public.usage_since(timestamptz) from public, anon;
grant execute on function public.usage_since(timestamptz) to authenticated;
revoke all on function public.recent_call_count(int) from public, anon;
grant execute on function public.recent_call_count(int) to authenticated;
