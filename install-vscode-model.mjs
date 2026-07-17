#!/usr/bin/env node
// Register the Vertex-proxy BYOK models in this machine's VS Code
// `chatLanguageModels.json`, without disturbing any other entries already
// there (Custom Endpoint, Azure, etc.).
//
// Why this exists: chatLanguageModels.json is NOT synced by VS Code Settings
// Sync (verified against the shipped workbench code — it has no registered
// sync resource, unlike settings.json/mcp.json/tasks.json). Each machine
// needs this file written locally. The required schema also has easy-to-miss
// gotchas (vendor must be "customendpoint", not "anthropic"; `url` lives on
// each model, not top-level) that cost real debugging time once already —
// this script hardcodes the verified-working shape instead of hand-editing.
//
// Usage (run once per machine):
//   node install-vscode-model.mjs
//
// The model IDs below must exist in this GCP project's Vertex AI Anthropic
// publisher-model catalog (subject to org partner-model policy). This script
// cannot verify that — the proxy will return an error from Vertex if a model
// isn't actually available. Send a test message per model after setup.
//
// Env (all optional):
//   PROXY_URL         base URL of the local proxy (default: http://127.0.0.1:8787)
//   MODELS            JSON array of {id, name, contextWindow, maxOutputTokens,
//                     vision, toolCalling} to override the default model list below
//   VSCODE_USER_DIR   override auto-detected VS Code User dir (advanced)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROXY_URL = process.env.PROXY_URL || "http://127.0.0.1:8787";
const GROUP_NAME = "Vertex Proxy";

// One entry per BYOK model exposed through the proxy. `id` must match the
// Vertex publisher model resource name (publishers/anthropic/models/<id>).
const DEFAULT_MODELS = [
  { id: "claude-fable-5", name: "Claude Fable 5 (Vertex)", contextWindow: 1_000_000, maxOutputTokens: 64_000, vision: false, toolCalling: true },
  { id: "claude-opus-4-8", name: "Claude Opus 4.8 (Vertex)", contextWindow: 1_000_000, maxOutputTokens: 64_000, vision: true, toolCalling: true },
  { id: "claude-sonnet-5", name: "Claude Sonnet 5 (Vertex)", contextWindow: 1_000_000, maxOutputTokens: 64_000, vision: true, toolCalling: true },
  { id: "claude-haiku-4-5", name: "Claude Haiku 4.5 (Vertex)", contextWindow: 1_000_000, maxOutputTokens: 64_000, vision: true, toolCalling: true },
];

function loadModelSpecs() {
  if (!process.env.MODELS) return DEFAULT_MODELS;
  try {
    const parsed = JSON.parse(process.env.MODELS);
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("must be a non-empty array");
    return parsed;
  } catch (e) {
    throw new Error(`MODELS env var is not valid JSON: ${e.message}`);
  }
}

function candidateUserDirs() {
  if (process.env.VSCODE_USER_DIR) return [process.env.VSCODE_USER_DIR];
  const home = os.homedir();
  if (process.platform === "darwin") {
    return [path.join(home, "Library", "Application Support", "Code", "User")];
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return [path.join(appData, "Code", "User")];
  }
  // Linux and others
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return [path.join(xdg, "Code", "User")];
}

function findUserDir() {
  const candidates = candidateUserDirs();
  const existing = candidates.find((d) => fs.existsSync(d));
  if (existing) return existing;
  throw new Error(
    `VS Code の User ディレクトリが見つかりません（試した候補: ${candidates.join(", ")}）。\n` +
      `VSCODE_USER_DIR=/path/to/Code/User で明示指定してください。`
  );
}

function buildEntry(modelSpecs) {
  const baseUrl = `${PROXY_URL.replace(/\/$/, "")}/v1/messages`;
  return {
    vendor: "customendpoint",
    name: GROUP_NAME,
    apiKey: "local",
    apiType: "messages",
    models: modelSpecs.map((m) => ({
      id: m.id,
      name: m.name,
      url: baseUrl,
      apiType: "messages",
      toolCalling: m.toolCalling ?? true,
      vision: m.vision ?? false,
      contextWindow: m.contextWindow,
      maxOutputTokens: m.maxOutputTokens,
    })),
  };
}

function main() {
  const modelSpecs = loadModelSpecs();
  const userDir = findUserDir();
  const file = path.join(userDir, "chatLanguageModels.json");

  let list = [];
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, "utf8").trim();
    if (raw) {
      try {
        list = JSON.parse(raw);
        if (!Array.isArray(list)) throw new Error("not an array");
      } catch (e) {
        throw new Error(`既存の ${file} が不正な JSON です。手動で確認してください: ${e.message}`);
      }
    }
    fs.copyFileSync(file, `${file}.bak-${Date.now()}`);
  }

  const entry = buildEntry(modelSpecs);
  const idx = list.findIndex((e) => e.vendor === entry.vendor && e.name === entry.name);
  if (idx >= 0) {
    list[idx] = entry;
    console.log(`[install] 既存の "${entry.vendor}/${entry.name}" エントリを更新しました。`);
  } else {
    list.push(entry);
    console.log(`[install] "${entry.vendor}/${entry.name}" エントリを追加しました。`);
  }

  fs.writeFileSync(file, JSON.stringify(list, null, "\t") + "\n", "utf8");
  console.log(`[install] 書き込み先: ${file}`);
  for (const m of entry.models) {
    console.log(`[install]   - ${m.name} (id=${m.id}) -> ${m.url}`);
  }
  console.log("");
  console.log("次の手順:");
  console.log("  1. gcloud auth login   (未実施なら)");
  console.log("  2. ./start-proxy.sh    (別ターミナルで起動したままにする)");
  console.log('  3. VS Code で "Developer: Reload Window" を実行');
  console.log("     -> モデルピッカーに上記モデルが表示されます。");
  console.log("     各モデルで実際にメッセージを送り、Vertex 側にそのモデルが");
  console.log("     存在するか（組織ポリシーで許可されているか）確認してください。");
}

try {
  main();
} catch (e) {
  console.error(`[install] エラー: ${e.message}`);
  process.exit(1);
}
