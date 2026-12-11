-- お気に入り（気に入った単語・フレーズに印を付けて、あとで見返す・練習する）
alter table public.vocabulary add column favorite boolean not null default false;
create index vocabulary_favorite_idx on public.vocabulary (user_id, language) where favorite;
