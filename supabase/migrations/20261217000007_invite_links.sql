-- 招待リンク：メールアドレスが分からない相手にも、人数と期限を限って登録してもらう。
-- 行を追加すると code が自動で作られる。リンクは アプリのURL?invite=<code>
create table public.invite_links (
  code text primary key default substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
  note text not null default '',
  max_uses integer not null default 5 check (max_uses >= 0),
  used_count integer not null default 0 check (used_count >= 0),
  monthly_cap_jpy integer not null default 100 check (monthly_cap_jpy >= 0),
  allow_ai_voice boolean not null default false,
  expires_at timestamptz not null default now() + interval '14 days',
  created_at timestamptz not null default now()
);
alter table public.invite_links enable row level security;
revoke all on public.invite_links from anon, authenticated;   -- 管理者だけが扱う

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  n text := coalesce(new.raw_user_meta_data->>'native_language', 'ja');
  t text := coalesce(new.raw_user_meta_data->>'target_language', 'th');
  inv public.invited_emails%rowtype;
begin
  select * into inv from public.invited_emails where lower(email) = lower(new.email) limit 1;
  if not found then
    -- 招待リンク：期限内で、人数に空きがあるときだけ 1枠を使う（登録が失敗すれば枠も戻る）
    update public.invite_links set used_count = used_count + 1
     where code = new.raw_user_meta_data->>'invite_code' and used_count < max_uses and expires_at > now()
    returning monthly_cap_jpy, allow_ai_voice into inv.monthly_cap_jpy, inv.allow_ai_voice;
    if inv.monthly_cap_jpy is null and (select invite_only from public.app_settings) then raise exception 'not_invited'; end if;
  end if;
  if not ((n = 'ja' and t = 'th') or (n = 'th' and t = 'ja')) then n := 'ja'; t := 'th'; end if;
  insert into public.profiles (user_id, native_language, target_language, ui_language, reading_mode)
  values (new.id, n, t, n, case when t = 'ja' then 'kana' else 'romanization' end)
  on conflict (user_id) do nothing;
  insert into public.account_access (user_id, role, monthly_cap_jpy, allow_ai_voice)
  values (new.id, 'tester', coalesce(inv.monthly_cap_jpy, 100), coalesce(inv.allow_ai_voice, false))
  on conflict (user_id) do nothing;
  return new;
end $$;
