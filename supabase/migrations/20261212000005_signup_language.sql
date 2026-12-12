-- 新規登録時に、学習の組み合わせ（母語→学習言語）を選べるようにする。
-- 登録画面が user_metadata に native_language / target_language を入れる。許可する組み合わせだけを受け付け、
-- それ以外（空・不正）は従来どおり ja→th にする。ui_language は母語に合わせ、読みの表示の既定は学習言語ごとに決める。
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  n text := coalesce(new.raw_user_meta_data->>'native_language', 'ja');
  t text := coalesce(new.raw_user_meta_data->>'target_language', 'th');
begin
  if not ((n = 'ja' and t = 'th') or (n = 'th' and t = 'ja')) then n := 'ja'; t := 'th'; end if;
  insert into public.profiles (user_id, native_language, target_language, ui_language, reading_mode)
  values (new.id, n, t, n, case when t = 'ja' then 'kana' else 'romanization' end)
  on conflict (user_id) do nothing;
  return new;
end $$;
