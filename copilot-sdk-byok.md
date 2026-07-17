# Copilot SDK から BYOK で Vertex AI の Claude を使う

参考: https://docs.github.com/ja/copilot/how-tos/copilot-sdk/auth/byok

`@github/copilot-sdk`（GitHub Copilot CLI を JSON-RPC で制御する Node SDK）の
**BYOK（Bring Your Own Key）** 機能を使い、プログラムから Vertex AI 上の Claude
（`claude-fable-5` など）を呼び出す構成です。

VS Code の Copilot Chat から使う UI 手順は [`copilot-model-config.md`](./copilot-model-config.md) を参照してください。
本書は **コードから使う** SDK 版です。どちらも同じローカルプロキシ（`vertex-proxy.mjs`）を再利用します。

## 仕組み

```
copilot-sdk-byok.mjs
  └─ Copilot SDK (createSession の provider = BYOK, type:"anthropic")
       └─ POST {baseUrl}/v1/messages          ← Anthropic Messages API 形式
            └─ vertex-proxy.mjs (127.0.0.1:8787)
                 ├─ Anthropic Messages → Vertex rawPredict に変換
                 └─ gcloud のアクセストークンを自動注入（50分キャッシュ＋401で更新）
                      └─ Vertex AI (publishers/anthropic/models/<model>:streamRawPredict)
```

- SDK の `type:"anthropic"` プロバイダは `{baseUrl}/v1/messages` に POST します。
  プロキシがちょうどそのパスを提供するため、`baseUrl` をプロキシに向けるだけで繋がります。
- `provider` を指定するとそのセッションは **完全に BYOK** になり、Copilot API 認証を
  バイパスします（＝ GitHub Copilot のサブスク・プレミアムリクエスト枠を消費しません）。
- Vertex はトークンが約1時間で失効しますが、トークン更新はプロキシ側が担うため、SDK には
  ダミーの API キーを渡すだけで十分です。

## 前提

- Node.js `^20.19.0` または `>=22.12.0`
- `gcloud auth login` 済み（プロキシが `gcloud auth print-access-token` を使う）
- 依存関係のインストール:

  ```bash
  npm install
  ```

## 使い方

1. 別ターミナルでプロキシを起動（起動したままにする）:

   ```bash
   ./start-proxy.sh          # or: npm run proxy
   # -> [proxy] listening on http://127.0.0.1:8787
   ```

2. BYOK スクリプトを実行:

   ```bash
   npm run byok -- "日本語で挨拶して"
   # or:
   node copilot-sdk-byok.mjs "Explain BYOK in one line"

   # モデルを変える場合（組織ポリシーで許可されている前提）:
   MODEL=claude-opus-4-8 node copilot-sdk-byok.mjs "..."
   ```

   ストリーミングで応答が表示され、プロキシ側ログに次の1行が出れば成功です:

   ```
   [proxy] POST /v1/messages model=claude-fable-5 stream=true -> 200
   ```

### 環境変数

| 変数           | 既定値                     | 説明                                             |
| -------------- | -------------------------- | ------------------------------------------------ |
| `PROXY_URL`    | `http://127.0.0.1:8787`    | プロキシのベース URL（末尾に `/v1/messages` は付けない） |
| `MODEL`        | `claude-fable-5`           | BYOK モデル ID                                   |
| `BYOK_API_KEY` | `local`                    | プロキシに渡すダミーキー（プロキシは無視するが欄は必須） |

## コードの要点（`copilot-sdk-byok.mjs`）

```js
import { CopilotClient, approveAll } from "@github/copilot-sdk";

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
  model: "claude-fable-5",           // BYOK では model 指定が必須
  streaming: true,
  provider: {
    type: "anthropic",               // {baseUrl}/v1/messages へ POST
    baseUrl: "http://127.0.0.1:8787",// ← ローカルプロキシ
    apiKey: "local",                 // ダミー（プロキシが本物のトークンを注入）
  },
  onPermissionRequest: approveAll,
});

session.on("assistant.message_delta", (e) => process.stdout.write(e.data.deltaContent ?? ""));
await session.send({ prompt: "日本語で挨拶して" });
```

## オフライン動作確認（gcloud 不要）

Vertex に繋がなくても、SDK が BYOK 設定で正しく `/v1/messages` を叩くかを確認できます。
`mock-upstream.mjs` が Anthropic 形式の応答を返すモックです:

```bash
node mock-upstream.mjs &                                   # 127.0.0.1:8799
PROXY_URL=http://127.0.0.1:8799 node copilot-sdk-byok.mjs "hi"
# -> こんにちは！BYOK 経由の応答です。
# モック側ログ: [mock] POST /v1/messages model=claude-fable-5 stream=true tools=15 msgs=1
```

## トラブルシューティング

- **`model is required` 系エラー**: BYOK（`provider` 指定）では `model` が必須です。
  `MODEL` env かコード内で必ず指定してください。
- **401 / 認証エラー**: gcloud セッション切れ。`gcloud auth login` 実行後、プロキシは自動で
  新トークンを取得します。復旧しなければプロキシを再起動。
- **組織ポリシー違反（`allowedPartnerModelFeatures` / 例: `web_search`）**: Vertex のパートナー
  モデルポリシーで一部機能がブロックされることがあります。CLI は毎リクエストで組込ツール
  （上記ログの `tools=15`）を Anthropic の tool 定義として送ります。通常の function calling は
  問題ありませんが、ポリシーで拒否される機能が混ざる場合は `vertex-proxy.mjs` の
  `toVertexBody()` で該当フィールドを除去してください。ツールを使わせたくない場合は
  `createSession({ availableTools: [] })` で無効化できます。
- **接続拒否**: プロキシが起動しているか、`PROXY_URL` のポートが一致しているか確認
  （`curl http://127.0.0.1:8787/health`）。

## 補足: トークン自動更新を SDK 側で行う場合

本構成ではトークン更新をプロキシが担いますが、SDK 単体でも `ProviderConfig.bearerTokenProvider`
（リクエスト毎に呼ばれるコールバック）で動的トークンを供給できます。ただし Vertex は URL/ボディ
形式が Anthropic Messages と異なる（モデルが URL に入る・`anthropic_version` 必須・`:rawPredict`）ため、
**ワイヤ形式の変換を行うプロキシは引き続き必要** です。`bearerTokenProvider` は、変換不要な
Anthropic 互換エンドポイントに直接繋ぎつつトークンだけ回したい場合に有効です。
