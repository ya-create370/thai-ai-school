# 個人専属AIタイ語スクール（MVP / Phase 1）

学習状態をSupabaseに保存し、授業ごとに更新して次回へ引き継ぐ、個人用のAI語学スクール（iPhone＋PC、PWA）。
設計ルールは [CLAUDE.md](CLAUDE.md)、受入テストの状況は [docs/acceptance.md](docs/acceptance.md)。

## 仕組み（要点）
- **DBが正本**：学習状態はすべてSupabase（PostgreSQL、全テーブルRLS）。AIの会話記憶に頼らない
- **AIは教える、コードは数える**：復習日・習得度は `supabase/functions/_shared/srs.ts`（忘却曲線にもとづく段階式。1日→4日→2週間→1か月→3か月→半年。忘れたら翌日に戻る）が計算
- **AIの出力はJSONで受け取り、検証してから保存**（`prompts/lesson-end-schema.json`）
- **予算ガード**：呼び出し前に当月累計を確認し、上限で停止。70%・90%で画面に警告。短時間の連続呼び出しは一時停止
- AIキーは Edge Function のシークレットだけ。ブラウザに出るのは Supabase の URL と anon キーのみ

```
web/                PWA（ビルド工程なし）  config.js に URL と anon キーを書く
web/i18n/ja.json    画面の文言
supabase/migrations DBスキーマ・RLS・保存関数
supabase/functions  lesson-start / lesson-chat / lesson-end / lesson-speak（読み上げ）＋ _shared/
prompts/            AI教師の指示文（common.md, teacher.th.md, lesson-end.md）・JSONスキーマ・languages.json
tests/              テスト
```

## 開発用コマンド
```bash
npm install          # 開発用依存（PGliteのみ）
npm test             # ユニット／結合テスト一式（RLS・保存関数・予算・JSON検証・i18n・秘密情報スキャン）
npm run test:rls     # RLSテストだけ（ローカルの代替Postgres）
npm run sync         # prompts/ を Edge Function 用に同期（prompts を変えたら必ず実行）
npm run scan         # 秘密情報の混入チェック
```

---

## セットアップ手順（あなたの手作業）

> 値（キー・パスワード）はチャットに貼らないでください。入力するのは、自分のMacのターミナルかブラウザの画面だけです。

### 1. Supabase を用意する
1. https://supabase.com でアカウントを作り、新しいプロジェクトを作る（無料プラン。リージョンは Southeast Asia (Singapore) が近い）
2. Project Settings → API で **Project URL** と **anon public キー**を確認する（`service_role` キーは使わない・どこにも書かない）
3. `web/config.js` の `SUPABASE_URL` と `SUPABASE_ANON_KEY` に、1の2つを自分のエディタで書き込む（この2つは公開されても問題ない値）

### 2. DB（マイグレーション）を適用する
ターミナルで、このフォルダを開いて実行（途中でDBパスワードを聞かれたら、ターミナルに直接入力）：
```bash
npx supabase login
npx supabase init            # supabase/config.toml が無い場合だけ。聞かれたら IDE設定などは No でよい
npx supabase link --project-ref <プロジェクトのRef>   # Ref は Project Settings → General
npx supabase db push
```
適用後、**RLSテスト**を本番ではなく確認用として実行する場合は、SQL Editor に [tests/rls.test.sql](tests/rls.test.sql) を貼って実行し、最後に `RLS TESTS PASSED` が出ればOK（全体がロールバックされるのでデータは残らない）。

### 3. Gemini の APIキーを登録する
1. Google AI Studio（https://aistudio.google.com）でAPIキーを作る。無料枠の上限とデータの取り扱い規約を確認する
2. `.env` ファイルを作り（`.env.example` をコピー）、自分のエディタで `GEMINI_API_KEY=` の右側にキーを書く。`ALLOWED_ORIGIN=` には公開先のオリジン（例 `https://<ユーザー名>.github.io`）を書く
3. シークレットに登録する：
   ```bash
   npx supabase secrets set --env-file .env
   ```
   （`.env` は `.gitignore` 済み。Gitには入らない）

### 4. Edge Functions をデプロイする
```bash
npx supabase functions deploy lesson-start
npx supabase functions deploy lesson-chat
npx supabase functions deploy lesson-end
npx supabase functions deploy lesson-speak
```
（新しいCLIでは各コマンドに `--remote` を付ける）
Docker が無くて失敗する場合は、各コマンドに `--use-api` を付ける。

### 5. 認証の設定
Supabase の Authentication で：
- **URL Configuration** の Site URL を公開URL（手順6で決まる）にする
- 個人利用なら **Providers → Email → Confirm email** をオフにすると、確認メールなしでログインできる（オンのままならメールのリンクを開く）
- **自分のアカウントを作ったあとは、Sign In / Providers の「Allow new users to sign up」をオフにする**（他人がサインアップしてAI利用料を使うのを防ぐ。奥様のアカウントは、その時にまたオンにする）

### 6. 公開する（GitHub Pages）
1. GitHub に空のリポジトリを作り、このフォルダをpushする：
   ```bash
   git remote add origin <リポジトリのURL>
   git push -u origin main
   ```
2. リポジトリの Settings → Pages → Source を **GitHub Actions** にする（`.github/workflows/pages.yml` が `web/` を公開する）
3. 公開URLを iPhone の Safari で開き、共有ボタン → **ホーム画面に追加**
   - 注意：GitHub の無料プランでは、Pages は**公開リポジトリ**のみ。このリポジトリに秘密情報は入っていない（`npm run scan` で確認可）ので公開でも問題ないが、非公開にしたい場合は Cloudflare Pages（ビルド出力ディレクトリ `web`、ビルドコマンドなし）を使う
4. 手順5の Site URL と、手順3の `ALLOWED_ORIGIN` を、この公開URLに合わせる（変えたら `npx supabase secrets set --env-file .env` をやり直す）

### 7. 予算の保険（推奨）
- Google Cloud 側でも請求の予算アラートを設定する（通知のみで自動停止ではない。アプリ側の月額上限が本体の防御）
- 月額上限は初期値3000円。アプリの「設定」から変更できる。既定値は `supabase/functions/_shared/config.ts` の `MONTHLY_BUDGET_JPY` と `web/config.js` の `MONTHLY_BUDGET_JPY_DEFAULT`（表示用）に同じ値を置く

---

## よく調整する場所
| 変えたいこと | 場所 |
|---|---|
| AIのモデル・提供元、単価、月額上限、ターン数、出力トークン上限 | `supabase/functions/_shared/config.ts` |
| AI教師の振る舞い | `prompts/*.md`（変更後に `npm run sync` → 再デプロイ） |
| 画面の文言 | `web/i18n/ja.json` |
| 読みの表示の種類 | `web/config.js` の `READING_MODES` と `web/i18n/ja.json` |

## 将来の拡張（MVPでは作らない）
- 学習言語の追加：`prompts/teacher.<対象言語>-for-<母語>.md` を追加し、`prompts/languages.json` に言語名を足す（例：タイ語話者向け日本語教師は `teacher.ja-for-th.md`）。DBは `language` / `native_language` の値で切り替わる
- UI言語の追加：`web/i18n/th.json` を追加し、`web/config.js` の `UI_LANGUAGE` を切り替える
- 音声・画像・グラフ・課金・管理画面は未対応


## 音声会話（Gemini Live）の関数
リアルタイム音声会話には、次の2つの関数が必要です（`--remote` を付けてデプロイ）。

```bash
npx supabase functions deploy lesson-live-token --remote
npx supabase functions deploy lesson-live-log --remote
```

- `lesson-live-token`：予算・異常検知を確認し、先生の指示文を固定した一時トークンを発行（有効10分）
- `lesson-live-log`：会話内容と利用量を保存（ターンごと。失敗時は画面に表示し、次のターンで再送）
- 授業画面の「音声会話を始める」を押すと、そのまま話しかけられます。スピーカーの音の回り込みを避けるため、先生が話している間はマイクを送りません（イヤホンなら「割り込み可」をオン）

## 進級テスト（レベル）の準備
レベルは全21段階（定義は `web/levels/th.json`）。習得語数が各レベルの目安に届くと、ホームに「進級テストを受ける」が出ます（4択10問、8問以上の正解で合格）。
**データベースの変更（列の追加）と関数のデプロイが必要です。**

```bash
npx supabase db push --remote
npx supabase functions deploy level-test-start --remote
npx supabase functions deploy level-test-submit --remote
```

- `level-test-start`：条件（習得語数）と予算を確認し、AIが問題を作成。答えは画面に返さず、選択肢の並びはコードが混ぜる
- `level-test-submit`：コードが採点し、合格ならレベルを1つ上げる。不合格の日は、翌日まで再挑戦できない
- テストのAI利用料は、他の機能と同じ月額上限（予算ガード）に合算される

## 通訳・写真で学ぶ・お気に入り
**データベースの変更（お気に入りの列）と関数のデプロイが必要です。**

```bash
npx supabase db push --remote
npx supabase functions deploy interpret --remote
npx supabase functions deploy photo-learn --remote
```

- 通訳（`interpret`）：「聞く」（相手のタイ語→日本語）、「話す」（日本語→タイ語）、「字幕」（会議・映画などで、話し終わりごとに連続して日本語の字幕）。音声は保存しない
- 写真で学ぶ（`photo-learn`）：看板・メニューなどの文字から、語の意味と読みを出す。写真は保存しない。気に入った語は単語帳に登録し、その場で練習できる
- お気に入り：単語帳・通訳・写真の結果に★。カルテの「単語」で絞り込み、単語帳の「お気に入りを練習する」で練習
- どれも、他の機能と同じ月額上限（予算ガード）に合算される。字幕を長時間使うと費用が増えるので、上限に注意

## 聞くモード（声を出せない場所向け）

ホームの「🎧 聞くだけで学ぶ」から。音声を聞いて4択で答える（5問）。文字は答えたあとに出る。採点と復習日はコードが決め、間違いは誤答と単語帳に残る。読み上げはAIの声（月額上限に含まれる。失敗・上限時は端末の声）。

関数の配置（プロジェクトのフォルダーで実行）:

```bash
npx supabase functions deploy listen-start --remote
```

```bash
npx supabase functions deploy listen-submit --remote
```

## テスト配布（社内の人に試してもらう）

- **招待制**：Supabase の Table Editor → `invited_emails` に行を追加（メール、上限、AIの声の許可）。招待のないメールは登録できない。
- **招待リンク**（メールアドレスが分からない相手向け）：Table Editor → `invite_links` に行を追加（`max_uses`＝人数。code は自動）。渡すリンクは `https://ya-create370.github.io/thai-ai-school/?invite=<code>`。14日で期限切れ。
- **テスターの上限**：1人は月100円（`invited_emails.monthly_cap_jpy`。登録後は `account_access.monthly_cap_jpy`）。全員の合計は月1000円（`app_settings.tester_total_cap_jpy`）。利用者は変更できない。
- **テスターが使えない機能**：リアルタイム音声会話、AIの声（`allow_ai_voice` を true にすれば許可）。
- **家族などを上限固定から外す**：`account_access.role` を `full` にする。
- 費用は推定単価で数えるため、Google 側の支出上限・予算アラートも設定する。
- 参加者には、授業の内容が保存されることを先に伝える。

反映は、プロジェクトのフォルダーで次の順に実行する（データベースが先）:

```bash
npx supabase db push --remote
```

```bash
npx supabase functions deploy --remote
```

## 日本語学習版（タイ語話者向け。第2段階のプロトタイプ）
同じアプリ・同じSupabaseで、アカウントごとに「母語→学習言語」が決まります。ログイン画面の「日本語／ภาษาไทย」で画面の言語を選んで新規登録すると、
**ภาษาไทย を選んだアカウントは、タイ語の画面で日本語を学ぶ**（先生は日本語教師、マスコットは招き猫「マネキ」）設定になります。許可しているのは ja→th と th→ja の2通りだけです。

**データベースの変更（登録時の言語選択）が必要です。**

```bash
npx supabase db push --remote
```

関数は、先生の指示文（`prompts/teacher.ja-for-th.md` など）を含むため、再デプロイが必要です。

```bash
npx supabase functions deploy lesson-start --remote
npx supabase functions deploy lesson-chat --remote
npx supabase functions deploy lesson-end --remote
npx supabase functions deploy lesson-live-token --remote
npx supabase functions deploy level-test-start --remote
npx supabase functions deploy interpret --remote
npx supabase functions deploy photo-learn --remote
```

- 日本語版の先生：`prompts/teacher.ja-for-th.md`（N5から・家庭と旅行・1回15分）
- レベル表：`web/levels/ja.json`（21段階。Lv12がN5の目安。名前・目標はタイ語で記述）
- 画面の文言：`web/i18n/th.json`（日本語版と同じキー。**タイ語話者による確認が必要**）
- マスコット：`web/mascot-ja/`（7段階×4表情）
- 既存のアカウント（ja→th）はそのまま。奥様のアカウントは、**新しいメールアドレスで新規登録**してください（すでに登録済みのアカウントの言語は、画面からは変えられません）。
- 奥様の月額上限は、ログイン後の「ตั้งค่า（設定）」で少なめ（例：1000円）に設定できます。
