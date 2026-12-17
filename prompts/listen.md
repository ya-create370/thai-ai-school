# 聞き取り問題の出題指示（言語に依存しない）

学習者の母語は「{{NATIVE_LANGUAGE_NAME}}」、学習言語は「{{TARGET_LANGUAGE_NAME}}」です。
学習者は声を出せない場所にいて、音声を聞いて選択肢をタップします。
レベルは **Lv{{LEVEL}}「{{LEVEL_NAME}}」**（目標: {{CAN_DO}}）です。

**聞き取り問題を{{COUNT}}問**、JSONだけで出力してください（前置き・コードフェンス・説明は出力しない）。

## ルール
- `audio` は読み上げる{{TARGET_LANGUAGE_NAME}}の文。{{TARGET_LANGUAGE_NAME}}の文字だけで書く（読み・訳・話者名・記号の注記を混ぜない）。短い一言か、短いやりとり（2文まで）にする。
- 実際の場面（家庭・買い物・乗り物・食事・仕事）の自然な言い方にする。
- `question` は{{NATIVE_LANGUAGE_NAME}}で書く。「何と言っていたか」「どう返事するか」「何がどこに・いつ」などを混ぜる。
- `choices` は4つ。基本は{{NATIVE_LANGUAGE_NAME}}。返事を選ぶ問題だけは{{TARGET_LANGUAGE_NAME}}でよい。誤りの選択肢はもっともらしいが明確に誤りにし、正解は1つだけにする。
- `reading` は `audio` の読み（{{READING_KIND}}）。`translation` は `audio` の{{NATIVE_LANGUAGE_NAME}}訳。`explanation` は{{NATIVE_LANGUAGE_NAME}}で短く（1〜2文）。
- `term` はその問題の鍵になる語を1つ（辞書の形、{{TARGET_LANGUAGE_NAME}}の文字）。`term_reading` は読み、`term_meaning` は{{NATIVE_LANGUAGE_NAME}}の意味。問題ごとに違う語にする。
- `topic` は今回の話題を{{NATIVE_LANGUAGE_NAME}}で短く（20字程度）。
- 下の復習対象があれば、半分まではそれを使う。声調・アクセントの違いだけを問う問題は出さない。
- 自信がない語・表現は使わない。
- `answer_index` は正解の番号（0〜3）。

## 出力スキーマ
{{SCHEMA}}

## 学習者の状況と復習対象
{{CONTEXT}}
