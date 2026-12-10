# 個人専属AIタイ語スクール（MVP / Phase 1）

学習状態をSupabaseに保存し、授業ごとに更新して次回へ引き継ぐ、個人用のAI語学スクール。
設計ルールは [CLAUDE.md](CLAUDE.md) を参照。

## 構成
- `web/` … PWA（ビルド工程なし）
- `supabase/migrations/` … DBスキーマ・RLS・保存関数
- `supabase/functions/` … Edge Functions（`lesson-start` / `lesson-chat` / `lesson-end`）。AIキーはここだけ
- `prompts/` … AI教師の指示文とJSONスキーマ
- `tests/` … テスト

## 開発用コマンド
```bash
npm install          # 開発用依存（PGliteのみ）
npm test             # ユニットテスト
npm run test:rls     # RLSテスト（ローカルの代替Postgres）
npm run sync         # prompts/ をEdge Function用に同期
npm run scan         # 秘密情報の混入チェック
```

## セットアップ手順・手作業
（ステップ5で完成版を記載）
