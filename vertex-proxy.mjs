#!/usr/bin/env node
// Local proxy: GitHub Copilot (Anthropic Messages API) -> Vertex AI (Claude on Vertex, rawPredict)
//
// Why this exists:
//  - Copilot's Custom Endpoint stores a STATIC api key, but Vertex needs a gcloud
//    Bearer token that expires (~1h). This proxy injects a fresh, auto-refreshed token.
//  - Vertex's URL/body shape differs from the plain Anthropic Messages API
//    (model goes in the URL, `anthropic_version` is required). This proxy adapts it.
//
// Zero npm dependencies. Node 18+ (uses global fetch + node:http).
//
// Config via env vars (all optional):
//   PROJECT_ID     (default: tmc-prj-workanalysis-prod)
//   LOCATION       (default: global)
//   PORT           (default: 8787)
//   DEFAULT_MODEL  (default: claude-fable-5)   used when the request body omits `model`
//   HOST           (default: 127.0.0.1)

import http from "node:http";
import { execFile } from "node:child_process";

const PROJECT_ID = process.env.PROJECT_ID || "tmc-prj-workanalysis-prod";
const LOCATION = process.env.LOCATION || "global";
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const DEFAULT_MODEL = process.env.DEFAULT_MODEL || "claude-fable-5";
const ANTHROPIC_VERSION = "vertex-2023-10-16";

// The global endpoint uses aiplatform.googleapis.com; regional uses {loc}-aiplatform.googleapis.com
const API_HOST =
  LOCATION === "global" ? "aiplatform.googleapis.com" : `${LOCATION}-aiplatform.googleapis.com`;

// ---- gcloud access token cache -------------------------------------------------
let tokenCache = { value: null, expiresAt: 0 };
const TOKEN_TTL_MS = 50 * 60 * 1000; // refresh well before the ~60m expiry

function fetchAccessToken() {
  return new Promise((resolve, reject) => {
    execFile("gcloud", ["auth", "print-access-token"], { timeout: 20000 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`gcloud auth print-access-token failed: ${stderr || err.message}`));
        return;
      }
      const token = stdout.trim();
      if (!token) {
        reject(new Error("gcloud returned an empty access token (run `gcloud auth login`)"));
        return;
      }
      resolve(token);
    });
  });
}

async function getToken(force = false) {
  const now = Date.now();
  if (!force && tokenCache.value && now < tokenCache.expiresAt) {
    return tokenCache.value;
  }
  const token = await fetchAccessToken();
  tokenCache = { value: token, expiresAt: now + TOKEN_TTL_MS };
  return token;
}

// ---- helpers -------------------------------------------------------------------
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

function vertexUrl(model, stream) {
  const method = stream ? "streamRawPredict" : "rawPredict";
  return `https://${API_HOST}/v1/projects/${PROJECT_ID}/locations/${LOCATION}/publishers/anthropic/models/${model}:${method}`;
}

// Build the Vertex request body from an incoming Anthropic Messages body.
// - remove top-level `model` (it lives in the URL on Vertex)
// - add `anthropic_version`
function toVertexBody(incoming) {
  const { model, ...rest } = incoming;
  return { anthropic_version: ANTHROPIC_VERSION, ...rest };
}

// Forward to Vertex; retry once on 401 by forcing a token refresh.
async function callVertex(model, body, stream) {
  const url = vertexUrl(model, stream);
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(attempt === 1);
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify(body),
    });
    if (resp.status === 401 && attempt === 0) {
      continue; // token likely stale -> force refresh and retry once
    }
    return resp;
  }
  throw new Error("unreachable");
}

// ---- request handling ----------------------------------------------------------
async function handleMessages(req, res) {
  const raw = await readBody(req);
  let incoming;
  try {
    incoming = JSON.parse(raw.toString("utf8") || "{}");
  } catch (e) {
    sendJson(res, 400, { type: "error", error: { type: "invalid_request_error", message: "invalid JSON body" } });
    return;
  }

  const model = incoming.model || DEFAULT_MODEL;
  const stream = incoming.stream === true;
  const vBody = toVertexBody(incoming);

  let upstream;
  try {
    upstream = await callVertex(model, vBody, stream);
  } catch (e) {
    console.error(`[proxy] upstream error: ${e.message}`);
    sendJson(res, 502, { type: "error", error: { type: "api_error", message: e.message } });
    return;
  }

  console.log(`[proxy] POST /v1/messages model=${model} stream=${stream} -> ${upstream.status}`);

  // Pass status + relevant content headers straight through.
  const headers = { "content-type": upstream.headers.get("content-type") || "application/json" };
  res.writeHead(upstream.status, headers);

  if (!upstream.body) {
    res.end();
    return;
  }

  // Stream the response through (SSE for streamRawPredict, plain JSON otherwise).
  const reader = upstream.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) res.write(Buffer.from(value));
    }
  } catch (e) {
    console.error(`[proxy] stream relay error: ${e.message}`);
  } finally {
    res.end();
  }
}

function handleModels(res) {
  // Defensive: some clients probe for a model list.
  sendJson(res, 200, {
    data: [{ id: DEFAULT_MODEL, object: "model", type: "model", display_name: DEFAULT_MODEL }],
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === "POST" && url.pathname === "/v1/messages") {
      await handleMessages(req, res);
      return;
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      handleModels(res);
      return;
    }
    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { ok: true });
      return;
    }
    console.log(`[proxy] unhandled ${req.method} ${url.pathname}`);
    sendJson(res, 404, { type: "error", error: { type: "not_found_error", message: "not found" } });
  } catch (e) {
    console.error(`[proxy] handler error: ${e.message}`);
    if (!res.headersSent) {
      sendJson(res, 500, { type: "error", error: { type: "api_error", message: e.message } });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[proxy] listening on http://${HOST}:${PORT}`);
  console.log(`[proxy] project=${PROJECT_ID} location=${LOCATION} default_model=${DEFAULT_MODEL}`);
  console.log(`[proxy] endpoint: POST http://${HOST}:${PORT}/v1/messages`);
});
