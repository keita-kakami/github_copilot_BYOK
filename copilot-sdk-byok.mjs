#!/usr/bin/env node
// Use a BYOK (Bring Your Own Key) model from the GitHub Copilot SDK.
//
// Docs: https://docs.github.com/ja/copilot/how-tos/copilot-sdk/auth/byok
//
// The Copilot SDK's Anthropic BYOK provider POSTs to `{baseUrl}/v1/messages`
// (the standard Anthropic Messages API). We point it at the local Vertex proxy
// (vertex-proxy.mjs), which:
//   - adapts the Anthropic Messages wire format to Vertex AI rawPredict, and
//   - injects an auto-refreshed gcloud bearer token.
// So Copilot ends up talking to Vertex AI Claude models with your own GCP creds,
// bypassing Copilot's own model API and premium-request quota.
//
// Prerequisites:
//   1. `gcloud auth login` (the proxy calls `gcloud auth print-access-token`)
//   2. proxy running in another terminal:  ./start-proxy.sh
//
// Usage:
//   node copilot-sdk-byok.mjs "Say hello in Japanese"
//   MODEL=claude-opus-4-8 node copilot-sdk-byok.mjs "Explain BYOK in one line"
//
// Env (all optional):
//   PROXY_URL     base URL of the local proxy      (default http://127.0.0.1:8787)
//   MODEL         BYOK model id                     (default claude-fable-5)
//   BYOK_API_KEY  dummy key sent to the proxy       (default "local"; proxy ignores it,
//                 but ProviderConfig wants some credential present)

import { CopilotClient, approveAll } from "@github/copilot-sdk";

const PROXY_URL = process.env.PROXY_URL || "http://127.0.0.1:8787";
const MODEL = process.env.MODEL || "claude-fable-5";
const API_KEY = process.env.BYOK_API_KEY || "local";
const prompt = process.argv.slice(2).join(" ") || "Say hello in Japanese.";

async function main() {
  const client = new CopilotClient();
  await client.start();

  // `provider` makes the WHOLE session BYOK: the runtime talks only to `baseUrl`
  // and skips Copilot API auth. `model` is REQUIRED with a custom provider.
  const session = await client.createSession({
    model: MODEL,
    streaming: true,
    provider: {
      type: "anthropic",
      baseUrl: PROXY_URL,
      apiKey: API_KEY,
    },
    // Allow tool calls (edit/read/shell) without prompting. Drop this if you
    // want to approve each one yourself.
    onPermissionRequest: approveAll,
  });

  const done = new Promise((resolve) => {
    // Incremental streamed text.
    session.on("assistant.message_delta", (event) => {
      process.stdout.write(event.data.deltaContent ?? "");
    });
    // Session finished a turn.
    session.on("session.idle", () => resolve());
  });

  console.error(`[byok] model=${MODEL} via ${PROXY_URL}/v1/messages`);
  await session.send({ prompt });
  await done;
  process.stdout.write("\n");

  await session.disconnect();
  await client.stop();
}

main().catch((err) => {
  console.error(`[byok] error: ${err?.stack || err?.message || err}`);
  process.exit(1);
});
