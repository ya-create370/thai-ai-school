-- テスト配布の出費を抑える：招待制、テスターの1人あたり上限と全員の合計上限、高い機能の停止。
-- 利用者は自分の権限を読むだけで、変更できない（書き込みの policy を作らない）。変更は管理者が Table Editor で行う。

create table public.account_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'tester' check (role in ('full','tester')),   -- full=本人・家族（上限は本人が設定）
  monthly_cap_jpy integer not null default 100 check (monthly_cap_jpy >= 0), -- tester の月額上限
  allow_ai_voice boolean not null default false,                            -- tester にAIの声を許可するか
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.account_access enable row level security;
create policy account_access_select_own on public.account_access for select to authenticated using (user_id = auth.uid());

-- 招待したメールアドレス（管理者だけが扱う。policy なし＝利用者は読めない）
create table public.invited_emails (
  email text primary key,
  monthly_cap_jpy integer not null default 100 check (monthly_cap_jpy >= 0),
  allow_ai_voice boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.invited_emails enable row level security;

-- アプリ全体の設定（1行だけ）
create table public.app_settings (
  id boolean primary key default true check (id),
  invite_only boolean not null default true,
  tester_total_cap_jpy integer not null default 1000 check (tester_total_cap_jpy >= 0)
);
alter table public.app_settings enable row level security;
insert into public.app_settings default values;

-- 利用者にできるのは、自分の権限を読むことだけ
revoke all on public.account_access, public.invited_emails, public.app_settings from anon, authenticated;
grant select on public.account_access to authenticated;

-- すでにいる利用者は本人・家族として扱う
insert into public.account_access (user_id, role) select id, 'full' from auth.users on conflict do nothing;

-- テスター全員の当月の利用額と、合計の上限
create or replace function public.tester_budget(p_since timestamptz)
returns table (used numeric, cap integer)
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(u.cost_jpy) from public.usage_log u
           left join public.account_access a on a.user_id = u.user_id
          where u.created_at >= p_since and coalesce(a.role, 'tester') = 'tester'), 0),
         (select tester_total_cap_jpy from public.app_settings)
$$;
revoke all on function public.tester_budget(timestamptz) from public, anon;
grant execute on function public.tester_budget(timestamptz) to authenticated;

-- 新規登録：招待されたメールだけを受け付け、テスターとして登録する（言語の組み合わせは従来どおり）
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  n text := coalesce(new.raw_user_meta_data->>'native_language', 'ja');
  t text := coalesce(new.raw_user_meta_data->>'target_language', 'th');
  inv public.invited_emails%rowtype;
begin
  select * into inv from public.invited_emails where lower(email) = lower(new.email) limit 1;
  if not found and (select invite_only from public.app_settings) then raise exception 'not_invited'; end if;
  if not ((n = 'ja' and t = 'th') or (n = 'th' and t = 'ja')) then n := 'ja'; t := 'th'; end if;
  insert into public.profiles (user_id, native_language, target_language, ui_language, reading_mode)
  values (new.id, n, t, n, case when t = 'ja' then 'kana' else 'romanization' end)
  on conflict (user_id) do nothing;
  insert into public.account_access (user_id, role, monthly_cap_jpy, allow_ai_voice)
  values (new.id, 'tester', coalesce(inv.monthly_cap_jpy, 100), coalesce(inv.allow_ai_voice, false))
  on conflict (user_id) do nothing;
  return new;
end $$;
