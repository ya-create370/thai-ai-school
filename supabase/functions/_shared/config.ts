// AI層・予算・制限の設定を1か所に集約する（CLAUDE.md 第3章・第9章）。
// 値を変えるときはここだけ。提供元・モデルの差し替えもここ。

export const CONFIG = {
  AI: {
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',       // 2.5-flash は新規提供終了、2.5-flash-lite は遅延が大きかった（実測11秒）。差し替え可能
    thinkingBudget: null as number | null, // 3.x系は thinkingBudget:0 を受け付けない。2.5系で思考を止めたいときだけ 0 を指定
    timeoutMs: 45_000,
    temperature: 0.6,
  },

  // 音声合成（TTS）。同じGeminiのキーで使う。失敗・予算上限時は画面側で端末の声に戻る
  TTS: {
    model: 'gemini-3.8-flash-tts',
    voice: 'Kore',                       // 声の種類（Gemini prebuilt voice）。好みで変更可
  },
  // TTSの推定単価（円 / 100万トークン）。音声出力は高めなので安全側に置く。料金表で未確認のため要更新
  PRICING_TTS_JPY_PER_MTOKENS: { input: 60, output: 3000 },

  // リアルタイム音声会話（Gemini Live）。ブラウザは、サーバーが発行した一時トークンで直接つなぐ。
  LIVE: {
    model: 'gemini-4-live',              // 実測: 話し終わりから約0.7秒で声が返る。差し替え可能
    voice: 'Aoede',
    // 先生が話す言語を母語に固定する（自動判定だと、タイ語＋雑音で韓国語などに取り違えた）。母語コード→音声のロケール
    LOCALES: { ja: 'ja-JP', th: 'th-TH', en: 'en-US' } as Record<string, string>,
    SILENCE_MS: 450,                     // 話し終わりと判定する無音の長さ。短いほど速いが、考え中に遮られやすい
    MAX_SESSION_SECONDS: 600,            // トークンの有効期限＝1回の接続の最大時間（予算の暴走防止）
    MAX_LOG_TURNS: 6,                    // lesson-live-log 1回で保存できるターン数
    MAX_TOKENS_PER_LOG: 200_000,         // 1回の報告で認める最大トークン数（不正な値の防止）
  },
  // Liveの推定単価（円 / 100万トークン）。音声は高めなので安全側に置く。料金表で未確認のため要更新
  PRICING_LIVE_JPY_PER_MTOKENS: { input: 600, output: 2400 },

  // 推定費用の単価（円 / 100万トークン）。実際より少し高め（安全側）に置く。料金改定時は更新すること。
  PRICING_JPY_PER_MTOKENS: { input: 60, output: 450 },

  // 月額上限（円）。利用者が profiles.monthly_budget_jpy で上書きできる。
  MONTHLY_BUDGET_JPY: 3000,
  BUDGET_WARN_LEVELS: [0.7, 0.9],

  LIMITS: {
    MAX_TURNS_PER_LESSON: 40,            // 1授業の最大ターン数
    MAX_OUTPUT_TOKENS_CHAT: 700,         // 1回の最大出力トークン（授業中）
    MAX_OUTPUT_TOKENS_START: 700,
    MAX_OUTPUT_TOKENS_END: 4000,         // 授業終了JSON
    MAX_CONTEXT_MESSAGES: 20,            // AIに渡す直近メッセージ数
    MAX_USER_MESSAGE_CHARS: 1000,
    MAX_TTS_CHARS: 500,
    MAX_AUDIO_BASE64_CHARS: 1_600_000,   // 録音（16kHz・約30秒）の上限
    MAX_OUTPUT_TOKENS_LISTEN: 300,                  // 1回の読み上げ文字数の上限
    MAX_TRANSCRIPT_CHARS_FOR_END: 14000, // 授業終了時にAIへ渡す記録の上限（超過分は古い方を切る）
    CONTEXT_ITEMS: { vocabulary: 12, grammar: 4, letters: 4, mistakes: 6 },
    MAX_OUTPUT_TOKENS_LEVELTEST: 4000,
    MAX_OUTPUT_TOKENS_INTERPRET: 700,    // 通訳（音声1発話分）
    MAX_OUTPUT_TOKENS_PHOTO: 1800,       // 写真の語の抽出
    MAX_IMAGE_BASE64_CHARS: 2_500_000,   // 写真（長辺1280px・JPEGで約0.4MB）の上限
    PHOTO_MAX_ITEMS: 8,   // 進級テストの問題生成
    MAX_OUTPUT_TOKENS_LISTENING_QUIZ: 3500, // 「聞く」モードの問題（5問）の生成
    END_AI_ATTEMPTS: 2,                  // JSON検証に失敗したときの再試行を含む最大回数
  },

  // 学習言語ごとの「読み」の種類（プロンプトに埋め込む。画面の表示切替は web/config.js の READING_MODES）
  READING_KIND: { th: 'ローマ字（声調記号つき）', ja: 'ひらがな（漢字にはふりがなのつもりで）' } as Record<string, string>,

  // 進級テスト
  LEVEL_TEST: { PASS_RATIO: 0.8, VOCAB_SAMPLE: 40 },

  // 異常検知: 短時間に呼び出しが集中したら一時停止
  RATE_LIMIT: { MAX_CALLS: 30, WINDOW_SECONDS: 60 }, // 会話（返事＋読み上げ）で1往復2回を想定,

  TIMEZONE: 'Asia/Bangkok',
  TIMEZONE_OFFSET: '+07:00',            // 月の境目の計算用（夏時間なし）

  // プロンプト選択: teacher.<target>-for-<native> を優先。母語がこの値のときは teacher.<target> を使う
  DEFAULT_NATIVE_FOR_PLAIN_PROMPT: 'ja',
} as const;
