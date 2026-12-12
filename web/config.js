// 公開してよい設定だけを置く（Supabase の URL と anon キー）。
// 管理者用の秘密キーや AI のキーは絶対に書かない。値の取得場所は README を参照。
window.APP_CONFIG = {
  SUPABASE_URL: 'https://ipfmorvdkostguikqdet.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_QkI4XiqaTyvxUayINqs9pw_OuQrccM4',
  UI_LANGUAGE: 'ja',                 // ログイン前の既定の画面言語（ログイン後は、母語に合わせる）
  // 画面言語（母語）の選択肢と、その母語の人が学ぶ言語。ログイン画面の切り替えと新規登録に使う
  UI_LANGUAGES: { ja: '日本語', th: 'ภาษาไทย' },
  LEARNING_PAIRS: { ja: 'th', th: 'ja' },
  // 学習言語ごとのマスコットの置き場所
  MASCOT_DIR: { th: 'mascot', ja: 'mascot-ja' },
  TIMEZONE: 'Asia/Bangkok',
  TIMEZONE_OFFSET: '+07:00',
  MAX_TURNS_PER_LESSON: 40,          // supabase/functions/_shared/config.ts と同じ値にする（表示用）
  MONTHLY_BUDGET_JPY_DEFAULT: 3000, // supabase/functions/_shared/config.ts と同じ値にする（表示用）
  // 音声（ブラウザ標準の音声認識・音声合成）。script は学習言語の文字にマッチする文字クラス
  SPEECH: {
    th: { lang: 'th-TH', script: '[\\u0E00-\\u0E7F]', rate: 0.85 },
    ja: { lang: 'ja-JP', script: '[\\u3040-\\u30ff\\u4e00-\\u9fff]', rate: 1 },
  },
  // 学習言語ごとの「読みの表示切替」の種類。id は vocabulary.readings のキー（'none' は表示しない）
  READING_MODES: {
    th: ['romanization', 'kana', 'none'],
    ja: ['kana', 'romaji', 'none'],
  },
};
