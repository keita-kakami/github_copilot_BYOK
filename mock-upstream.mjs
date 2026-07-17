// Throwaway mock: emulates the proxy's POST /v1/messages so we can verify the
// Copilot SDK BYOK provider really hits {baseUrl}/v1/messages with an Anthropic
// Messages request — no gcloud / Vertex needed.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 8799);

function sse(res, events) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
  for (const [event, data] of events) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  res.end();
}

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/v1/messages") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {}
      const toolCount = Array.isArray(body.tools) ? body.tools.length : 0;
      console.error(`[mock] POST /v1/messages model=${body.model} stream=${body.stream === true} tools=${toolCount} msgs=${body.messages?.length}`);
      const text = "こんにちは！BYOK 経由の応答です。";
      if (body.stream === true) {
        sse(res, [
          ["message_start", { type: "message_start", message: { id: "msg_mock", type: "message", role: "assistant", model: body.model || "mock", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }],
          ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
          ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }],
          ["content_block_stop", { type: "content_block_stop", index: 0 }],
          ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 12 } }],
          ["message_stop", { type: "message_stop" }],
        ]);
      } else {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ id: "msg_mock", type: "message", role: "assistant", model: body.model || "mock", content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 12 } }));
      }
    });
    return;
  }
  console.error(`[mock] unhandled ${req.method} ${req.url}`);
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "not found" } }));
});

server.listen(PORT, "127.0.0.1", () => console.error(`[mock] listening on http://127.0.0.1:${PORT}`));
