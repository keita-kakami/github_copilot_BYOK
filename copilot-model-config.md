# GitHub Copilot に Vertex AI の Claude モデルを BYOK 登録する手順

ローカルプロキシ（`vertex-proxy.mjs`）経由で、Vertex AI 上の Claude モデルを
GitHub Copilot Chat の BYOK モデルとして使うための設定です。プロキシは model 汎用のため、
同じプロキシで複数モデルを同時に登録できます。現在登録しているモデル:

| Vertex Model ID          | 表示名                     | vision |
| ------------------------ | -------------------------- | ------ |
| `claude-fable-5`         | Claude Fable 5 (Vertex)    | 不明（false 扱い） |
| `claude-opus-4-8`        | Claude Opus 4.8 (Vertex)   | true   |
| `claude-sonnet-5`        | Claude Sonnet 5 (Vertex)   | true   |
| `claude-haiku-4-5`       | Claude Haiku 4.5 (Vertex)  | true   |

4モデルとも `curl` で直接 `rawPredict` を叩いて実応答を確認済みです（2026-07-17 時点、
プロジェクト `tmc-prj-workanalysis-prod`）。組織のパートナーモデルポリシーが変わると
使えなくなる可能性があるため、エラーになった場合は該当モデルを `chatLanguageModels.json`
から削除するか、GCP 管理者にモデル有効化を依頼してください。

> **ハマりどころ**: Haiku の Vertex 上の ID は `claude-haiku-4-5`（日付サフィックス無し）です。
> Anthropic の直接 API でよく使われる `claude-haiku-4-5-20251001` 形式を Vertex にそのまま
> 使うと **404** になります（Vertex 側が内部的に `-20251001` 版へ解決するだけで、外向けの
> Model ID には付けません）。他のモデルも Vertex 側の実際の公開名と直接 API の名前が
> 異なる場合があるので、新しいモデルを追加する際は必ず実送信で確認してください。

## 前提

- `gcloud auth login` 済みで `gcloud auth print-access-token` が通ること
- プロキシが起動していること:

  ```bash
  ./start-proxy.sh
  # -> [proxy] listening on http://127.0.0.1:8787
  ```

  Copilot を使う間はプロキシを起動したままにしてください（別ターミナル推奨）。

## 手順（推奨: インストーラスクリプト）

このリポジトリ配下で実行するだけで、上記4モデルすべてが正しいスキーマで登録されます
（既存の他ベンダー設定は壊しません。詳細は「[他の PC への展開](#他の-pc-への展開)」参照）:

```bash
node install-vscode-model.mjs
```

## 手順（VS Code UI で1件ずつ追加する場合）

1. Copilot Chat のモデルピッカー（入力欄のモデル名部分）を開き、**「Manage Models…」/ ⚙️（歯車）** を選択。
2. **「Add Models」→「Custom Endpoint」** を選択。
3. **API type** で **`Messages`（Anthropic）** を選択。
4. 次を入力:
   - **URL**: `http://127.0.0.1:8787/v1/messages`
   - **API key**: 任意のダミー文字列（例 `local`）。プロキシ側で無視されるが、欄が必須。
   - **Model ID**: 上表の Vertex Model ID（例 `claude-opus-4-8`）
   - **Model name（表示名）**: 上表の表示名など任意
5. 保存すると、モデルピッカーに追加したモデルが現れます。選択してチャットで送信。
6. 同じ Custom Endpoint グループに複数モデルを追加できます（手順4〜5を繰り返す）。

## 手順（設定ファイル直編集の場合）

UI やインストーラの代わりに `chatLanguageModels.json` に直接書くこともできます。
コマンドパレット（`Cmd+Shift+P`）→ **「Open User Configuration (chatLanguageModels.json)」** を開き、
**配列のトップレベルに** 以下のエントリを追加します（copilot-chat v0.57 で検証済みのスキーマ）:

```json
[
  {
    "vendor": "customendpoint",
    "name": "Vertex Proxy",
    "apiKey": "local",
    "apiType": "messages",
    "models": [
      {
        "id": "claude-fable-5",
        "name": "Claude Fable 5 (Vertex)",
        "url": "http://127.0.0.1:8787/v1/messages",
        "apiType": "messages",
        "toolCalling": true,
        "vision": false,
        "contextWindow": 1000000,
        "maxOutputTokens": 64000
      },
      {
        "id": "claude-opus-4-8",
        "name": "Claude Opus 4.8 (Vertex)",
        "url": "http://127.0.0.1:8787/v1/messages",
        "apiType": "messages",
        "toolCalling": true,
        "vision": true,
        "contextWindow": 1000000,
        "maxOutputTokens": 64000
      },
      {
        "id": "claude-sonnet-5",
        "name": "Claude Sonnet 5 (Vertex)",
        "url": "http://127.0.0.1:8787/v1/messages",
        "apiType": "messages",
        "toolCalling": true,
        "vision": true,
        "contextWindow": 1000000,
        "maxOutputTokens": 64000
      },
      {
        "id": "claude-haiku-4-5",
        "name": "Claude Haiku 4.5 (Vertex)",
        "url": "http://127.0.0.1:8787/v1/messages",
        "apiType": "messages",
        "toolCalling": true,
        "vision": true,
        "contextWindow": 1000000,
        "maxOutputTokens": 64000
      }
    ]
  }
]
```

`contextWindow` はフル文脈長（入力+出力の合計、例は1M）。`maxInputTokens` を代わりに指定すれば
入力側だけを固定値にできます（どちらか一方が必須）。1M を指定しても実際に使えるかは Vertex 側の
モデル対応次第で、Anthropic の 1M コンテキストはベータヘッダ（`anthropic-beta: context-1m-2025-08-07`）
が必要な場合があります。必要なら `vertex-proxy.mjs` 側でヘッダを注入してください。

### スキーマの要点（ハマりどころ）

- **`vendor` は `customendpoint`**（"anthropic" ではない）。`anthropic` ベンダーは `apiKey` しか
  受け付けず（api.anthropic.com 直結専用）、`url`/`apiType` を書いてもエントリごと無効化され、
  モデルがピッカーに**出ません**。カスタム URL を使うには `customendpoint` が必須です。
- **`url` は各モデル内**に置く（トップレベルではない）。`/v1/messages` で終わる URL は自動で
  Anthropic Messages 形式と判定されますが、`apiType: "messages"` を明示しておくと確実。
- トップレベルの必須キーは **`vendor` と `name`**。
- 各モデルの必須キーは **`id`, `name`, `url`, `toolCalling`, `vision`, `maxOutputTokens`** と、
  **`maxInputTokens` か `contextWindow` のどちらか**。1つでも欠けるとそのモデルは表示されません。
- 編集後は **ウィンドウを再読み込み**（`Developer: Reload Window`）すると反映されます。

> ※ スキーマは VS Code / copilot-chat のバージョンで変わり得ます。確実なのは
> UI の **「Manage Models → Custom Endpoint」** で1件追加し、生成された `chatLanguageModels.json`
> の形に合わせる方法です（"Anthropic" ではなく "Custom Endpoint" を選ぶこと）。

## 動作確認

- Copilot Chat でモデルを選択 → 「Say hello in Japanese」等を送信。
- ストリーミングで応答が表示されれば成功。
- 同時に `proxy.log`（または起動ターミナル）に次のような1行が出ます:

  ```
  [proxy] POST /v1/messages model=claude-fable-5 stream=true -> 200
  ```

  `model=` の値がモデルごとに変わることを確認してください
  （`claude-opus-4-8` / `claude-sonnet-5` / `claude-haiku-4-5`）。
  Vertex 側にそのモデルが存在しない場合はここで 4xx/5xx が返ります
  （「トラブルシューティング」参照）。

## 他の PC への展開

このセットアップは **PC ごとにローカルプロキシを起動し、各自 `gcloud auth login` で認証する**
方式を前提にしています（1台のPCが落ちても他PCに影響しない）。

重要な点として、`chatLanguageModels.json` は **VS Code の Settings Sync では同期されません**
（VS Code 本体のコードを確認済み: `settings.json`/`mcp.json`/`tasks.json` 等と異なり、この
リソース用の同期クラスが存在しない）。そのため **新しい PC ごとに手動でこのファイルを作る必要が
あります**。手で JSON を書くとスキーマミス（上記の「ハマりどころ」）が起きやすいため、代わりに
付属のインストーラスクリプト（`install-vscode-model.mjs`）を使ってください。既存の他エントリを
壊さず追記し、既存ファイルは自動でバックアップします。

### 新しい PC でのセットアップ手順

1. **前提ソフトのインストール**
   - Node.js 18 以上（プロキシ・インストーラともに npm 依存ゼロ、`node` コマンドだけで動く）
   - Google Cloud CLI（`gcloud`）
2. **このプロジェクトを配置**（git clone、または フォルダをそのままコピー）
3. **GCP 認証**（自分のアカウントで、初回のみ）
   ```bash
   gcloud auth login
   ```
   > 事前に GCP プロジェクト `tmc-prj-workanalysis-prod` への Vertex AI 利用権限
   > （例: `roles/aiplatform.user`）がそのアカウントに付与されている必要があります。
   > 未付与の場合は GCP 管理者に依頼してください（このスクリプトでは自動化できません）。
4. **VS Code にモデルを登録**（このファイル配下で実行）
   ```bash
   node install-vscode-model.mjs
   ```
   実行すると `chatLanguageModels.json` に `customendpoint / Vertex Proxy` エントリが
   追加（または更新）され、上表の4モデルがまとめて登録されます。他ベンダーの既存エントリは
   そのまま残ります。
5. **プロキシを起動**（別ターミナルで起動したままにする）
   ```bash
   ./start-proxy.sh
   ```
6. **`chat.byokUtilityModelDefault` を設定**（VS Code の通常の `settings.json`。
   コマンドパレット → 「基本設定: 設定を開く (JSON)」）:
   ```json
   "chat.byokUtilityModelDefault": "mainAgent"
   ```
   これが未設定（既定 `"none"`）だと、BYOK モデル選択時にチャットタイトル生成などの
   補助タスクで `No utility model is configured for 'copilot-utility-small' ...` エラーになります。
   `settings.json` は **Settings Sync で同期される**ため、Sync 済みならこの手順は不要な場合が
   あります（要確認）。
7. VS Code で **「Developer: Reload Window」** を実行 → モデルピッカーに4モデルが表示されます。
   各モデルで実際にメッセージを送って応答を確認してください。

   > `ERR_CONNECTION_REFUSED` が出た場合はプロキシが停止しています（`./start-proxy.sh` を
   > 再実行）。401 やトークンエラーが出た場合は `gcloud auth login` を再実行してください
   > （社内ポリシーで定期的な再認証が必要になることがあります）。

### インストーラのカスタマイズ

プロキシの URL を変えている場合（例: ポート変更時）:

```bash
PROXY_URL=http://127.0.0.1:8888 node install-vscode-model.mjs
```

登録するモデル一覧そのものを変えたい場合は `MODELS` に JSON 配列を渡します
（`install-vscode-model.mjs` 冒頭の `DEFAULT_MODELS` を直接編集しても構いません）:

```bash
MODELS='[{"id":"claude-opus-4-8","name":"Opus (Vertex)","contextWindow":1000000,"maxOutputTokens":64000,"vision":true,"toolCalling":true}]' \
  node install-vscode-model.mjs
```

VS Code の User ディレクトリは OS ごとに自動判定されます
（macOS: `~/Library/Application Support/Code/User`、
Windows: `%APPDATA%\Code\User`、Linux: `~/.config/Code/User`）。
自動判定に失敗する場合は `VSCODE_USER_DIR=/path/to/Code/User` で明示してください。

## トラブルシューティング

- **401 / 認証エラー**: gcloud セッション切れ。`gcloud auth login` を再実行 → プロキシは自動で
  新トークンを取得（50分キャッシュ＋401時リフレッシュ）。復旧しなければプロキシを再起動。
- **モデルが応答しない / ログに未対応リクエスト**: `proxy.log` に `[proxy] unhandled ...` が出る場合、
  Copilot が想定と違うパス/形式で送っている。ログのパスを確認して `vertex-proxy.mjs` を調整。
- **組織ポリシー違反（例: web_search 等の機能）**: Vertex のパートナーモデルポリシーで一部機能が
  ブロックされることがある。Copilot がツール等を送ってポリシー違反になる場合は、プロキシの
  `toVertexBody()` で該当フィールドを除去する。
- **ポート競合**: `PORT=8888 ./start-proxy.sh` のように環境変数で変更可（URL 側も合わせる）。

## 補足

- プロキシは model 汎用です。新しいモデルを追加したい場合は `install-vscode-model.mjs` の
  `DEFAULT_MODELS` に1件足して再実行するだけ（プロキシの変更不要。Vertex 側にそのモデルが
  存在し、組織ポリシーで許可されている前提）。
- 個人PCでの利用を想定しユーザー認証（`gcloud auth login`）を使用。チーム共有ならサービス
  アカウント化（`gcloud auth activate-service-account`）が望ましい。
