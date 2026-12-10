-- 授業終了結果を1トランザクションで保存する。
-- 復習日・習得度などはコード側（srs.ts）で計算済みの値を受け取るだけ（AIの自己評価では確定しない）。
-- SECURITY INVOKER: RLSがそのまま効く。再実行しても二重適用されない（status != 'active' なら何もしない）。

create or replace function public.apply_lesson_result(p_lesson_id uuid, p jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_lesson public.lessons%rowtype;
  v_lang text;
  v_status text := coalesce(p->>'final_status', 'ended');
  v_total int := coalesce((p->'test'->>'total')::int, 0);
  v_correct int := coalesce((p->'test'->>'correct')::int, 0);
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if v_status not in ('ended','ended_unsummarized') then raise exception 'invalid_status'; end if;

  select * into v_lesson from public.lessons where id = p_lesson_id and user_id = v_uid for update;
  if not found then raise exception 'lesson_not_found'; end if;
  if v_lesson.status <> 'active' then
    return jsonb_build_object('already_applied', true, 'status', v_lesson.status);
  end if;
  v_lang := v_lesson.language;

  insert into public.vocabulary as v (user_id, language, term, reading, readings, prosody, meaning, example,
      correct_count, wrong_count, mastery, ease, interval_days, repetitions, next_review_date, last_reviewed_at)
  select v_uid, v_lang, r.term, coalesce(r.reading,''), coalesce(r.readings,'{}'::jsonb), coalesce(r.prosody,''),
         coalesce(r.meaning,''), coalesce(r.example,''), r.correct_delta, r.wrong_delta, r.mastery, r.ease,
         r.interval_days, r.repetitions, r.next_review_date, now()
  from jsonb_to_recordset(coalesce(p->'vocabulary','[]'::jsonb)) as r(term text, reading text, readings jsonb,
       prosody text, meaning text, example text, correct_delta int, wrong_delta int, mastery int, ease numeric,
       interval_days int, repetitions int, next_review_date date)
  on conflict (user_id, language, term) do update set
      reading = coalesce(nullif(excluded.reading,''), v.reading),
      readings = v.readings || excluded.readings,
      prosody = coalesce(nullif(excluded.prosody,''), v.prosody),
      meaning = coalesce(nullif(excluded.meaning,''), v.meaning),
      example = coalesce(nullif(excluded.example,''), v.example),
      correct_count = v.correct_count + excluded.correct_count,
      wrong_count = v.wrong_count + excluded.wrong_count,
      mastery = excluded.mastery, ease = excluded.ease, interval_days = excluded.interval_days,
      repetitions = excluded.repetitions, next_review_date = excluded.next_review_date,
      last_reviewed_at = now();

  insert into public.grammar as g (user_id, language, pattern, explanation, example,
      correct_count, wrong_count, mastery, ease, interval_days, repetitions, next_review_date, last_reviewed_at)
  select v_uid, v_lang, r.pattern, coalesce(r.explanation,''), coalesce(r.example,''),
         r.correct_delta, r.wrong_delta, r.mastery, r.ease, r.interval_days, r.repetitions, r.next_review_date, now()
  from jsonb_to_recordset(coalesce(p->'grammar','[]'::jsonb)) as r(pattern text, explanation text, example text,
       correct_delta int, wrong_delta int, mastery int, ease numeric, interval_days int, repetitions int,
       next_review_date date)
  on conflict (user_id, language, pattern) do update set
      explanation = coalesce(nullif(excluded.explanation,''), g.explanation),
      example = coalesce(nullif(excluded.example,''), g.example),
      correct_count = g.correct_count + excluded.correct_count,
      wrong_count = g.wrong_count + excluded.wrong_count,
      mastery = excluded.mastery, ease = excluded.ease, interval_days = excluded.interval_days,
      repetitions = excluded.repetitions, next_review_date = excluded.next_review_date,
      last_reviewed_at = now();

  insert into public.letters as l (user_id, language, symbol, reading, readings, note,
      correct_count, wrong_count, mastery, ease, interval_days, repetitions, next_review_date, last_reviewed_at)
  select v_uid, v_lang, r.symbol, coalesce(r.reading,''), coalesce(r.readings,'{}'::jsonb), coalesce(r.note,''),
         r.correct_delta, r.wrong_delta, r.mastery, r.ease, r.interval_days, r.repetitions, r.next_review_date, now()
  from jsonb_to_recordset(coalesce(p->'letters','[]'::jsonb)) as r(symbol text, reading text, readings jsonb,
       note text, correct_delta int, wrong_delta int, mastery int, ease numeric, interval_days int,
       repetitions int, next_review_date date)
  on conflict (user_id, language, symbol) do update set
      reading = coalesce(nullif(excluded.reading,''), l.reading),
      readings = l.readings || excluded.readings,
      note = coalesce(nullif(excluded.note,''), l.note),
      correct_count = l.correct_count + excluded.correct_count,
      wrong_count = l.wrong_count + excluded.wrong_count,
      mastery = excluded.mastery, ease = excluded.ease, interval_days = excluded.interval_days,
      repetitions = excluded.repetitions, next_review_date = excluded.next_review_date,
      last_reviewed_at = now();

  insert into public.reviews (user_id, lesson_id, language, item_type, item_key, quality, prev_interval_days, new_interval_days)
  select v_uid, p_lesson_id, v_lang, r.item_type, r.item_key, r.quality, r.prev_interval_days, r.new_interval_days
  from jsonb_to_recordset(coalesce(p->'reviews','[]'::jsonb)) as r(item_type text, item_key text, quality int,
       prev_interval_days int, new_interval_days int);

  insert into public.mistakes (user_id, lesson_id, language, question, user_answer, correct_answer, reason, category)
  select v_uid, p_lesson_id, v_lang, r.question, coalesce(r.user_answer,''), coalesce(r.correct_answer,''),
         coalesce(r.reason,''), r.category
  from jsonb_to_recordset(coalesce(p->'mistakes','[]'::jsonb)) as r(question text, user_answer text,
       correct_answer text, reason text, category text);

  update public.mistakes m
     set retest_result = case when r.correct then 'correct' else 'wrong' end,
         retest_count = m.retest_count + 1
    from jsonb_to_recordset(coalesce(p->'retests','[]'::jsonb)) as r(mistake_id uuid, correct boolean)
   where m.id = r.mistake_id and m.user_id = v_uid;

  insert into public.skills as s (user_id, language, skill, level, note)
  select v_uid, v_lang, r.skill, r.level, coalesce(r.note,'')
  from jsonb_to_recordset(coalesce(p->'skills','[]'::jsonb)) as r(skill text, level int, note text)
  on conflict (user_id, language, skill) do update set level = excluded.level,
      note = coalesce(nullif(excluded.note,''), s.note);

  if v_total > 0 then
    insert into public.tests (user_id, lesson_id, language, kind, total, correct, detail)
    values (v_uid, p_lesson_id, v_lang, 'lesson_check', v_total, v_correct, '{}'::jsonb);
  end if;

  insert into public.learning_state as ls (user_id, language, next_plan, last_summary, lesson_count,
      total_answered, total_correct, last_lesson_id)
  values (v_uid, v_lang, coalesce(p->>'next_plan',''), coalesce(p->>'summary',''), 1, v_total, v_correct, p_lesson_id)
  on conflict (user_id, language) do update set
      next_plan = case when v_status = 'ended' then excluded.next_plan else ls.next_plan end,
      last_summary = case when v_status = 'ended' then excluded.last_summary else ls.last_summary end,
      lesson_count = ls.lesson_count + 1,
      total_answered = ls.total_answered + excluded.total_answered,
      total_correct = ls.total_correct + excluded.total_correct,
      last_lesson_id = excluded.last_lesson_id;

  if coalesce(p->>'profile_summary','') <> '' then
    update public.profiles set profile_summary = left(p->>'profile_summary', 1500) where user_id = v_uid;
  end if;

  update public.lessons set
      status = v_status, ended_at = now(),
      summary = coalesce(p->>'summary',''), next_plan = coalesce(p->>'next_plan',''),
      ai_result = coalesce(p->'ai_result', ai_result)
   where id = p_lesson_id and user_id = v_uid;

  return jsonb_build_object('already_applied', false, 'status', v_status);
end $$;

revoke all on function public.apply_lesson_result(uuid, jsonb) from public, anon;
grant execute on function public.apply_lesson_result(uuid, jsonb) to authenticated;
