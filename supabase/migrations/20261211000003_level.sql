-- レベル（進級テストに合格すると上がる）。言語ごとの現在のレベルを learning_state に持つ。
-- 進級テストの記録は既存の tests テーブル（kind = 'level_up'、detail に問題・答え・結果）を使う。
alter table public.learning_state add column level smallint not null default 1 check (level between 1 and 99);
