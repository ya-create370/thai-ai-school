// 公開してよい設定だけを置く（Supabase の URL と anon キー）。
// 管理者用の秘密キーや AI のキーは絶対に書かない。値の取得場所は README を参照。
window.APP_CONFIG = {
  SUPABASE_URL: 'https://ipfmorvdkostguikqdet.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_QkI4XiqaTyvxUayINqs9pw_OuQrccM4',
  UI_LANGUAGE: 'ja',
  TIMEZONE: 'Asia/Bangkok',
  TIMEZONE_OFFSET: '+07:00',
  MAX_TURNS_PER_LESSON: 40,          // supabase/functions/_shared/config.ts と同じ値にする（表示用）
  MONTHLY_BUDGET_JPY_DEFAULT: 3000, // supabase/functions/_shared/config.ts と同じ値にする（表示用）
  // 学習言語ごとの「読みの表示切替」の種類。id は vocabulary.readings のキー（'none' は表示しない）
  READING_MODES: {
    th: ['romanization', 'kana', 'none'],
    ja: ['kana', 'romaji', 'none'],
  },
};
