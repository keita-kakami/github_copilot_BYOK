#!/usr/bin/env node
// Register the Vertex-proxy BYOK model in this machine's VS Code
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
// Usage (run once per machine, after `npm install`):
//   node install-vscode-model.mjs
//
// Env (all optional, only needed to deviate from defaults):
//   PROXY_URL            default: http://127.0.0.1:8787
//   MODEL_ID             default: claude-fable-5
//   MODEL_NAME           default: Claude Fable 5 (Vertex)
//   CONTEXT_WINDOW       default: 1000000
//   MAX_OUTPUT_TOKENS    default: 64000
//   VSCODE_USER_DIR      override auto-detected VS Code User dir (advanced)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROXY_URL = process.env.PROXY_URL || "http://127.0.0.1:8787";
const MODEL_ID = process.env.MODEL_ID || "claude-fable-5";
const MODEL_NAME = process.env.MODEL_NAME || "Claude Fable 5 (Vertex)";
const CONTEXT_WINDOW = Number(process.env.CONTEXT_WINDOW || 1000000);
const MAX_OUTPUT_TOKENS = Number(process.env.MAX_OUTPUT_TOKENS || 64000);
const GROUP_NAME = "Vertex Proxy";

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

function buildEntry() {
  return {
    vendor: "customendpoint",
    name: GROUP_NAME,
    apiKey: "local",
    apiType: "messages",
    models: [
      {
        id: MODEL_ID,
        name: MODEL_NAME,
        url: `${PROXY_URL.replace(/\/$/, "")}/v1/messages`,
        apiType: "messages",
        toolCalling: true,
        vision: false,
        contextWindow: CONTEXT_WINDOW,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
    ],
  };
}

function main() {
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

  const entry = buildEntry();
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
  console.log(`[install] モデル: ${MODEL_NAME} (id=${MODEL_ID}) -> ${entry.models[0].url}`);
  console.log("");
  console.log("次の手順:");
  console.log("  1. gcloud auth login   (未実施なら)");
  console.log("  2. ./start-proxy.sh    (別ターミナルで起動したままにする)");
  console.log('  3. VS Code で "Developer: Reload Window" を実行');
  console.log(`     -> モデルピッカーに "${MODEL_NAME}" が表示されます。`);
}

try {
  main();
} catch (e) {
  console.error(`[install] エラー: ${e.message}`);
  process.exit(1);
}
