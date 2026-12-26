import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { WebSocket } from "ws";
import { json, server } from "../scripts/runtime.mjs";

test("real NestJS REST/SSE/native WS share the same cursor stream and clean up", { timeout: 10000 }, async () => {
  const app = await server();
  const signal = new AbortController();
  try {
    const run = { runId: "integration", seed: 202602, warmupEvents: 0, measuredEvents: 3, intervalMs: 120, startDelayMs: 350, drainMs: 100 };
    await json(app.origin, "/internal/lab2/run", run);
    const streamed = await fetch(app.origin + "/api/updates/sse?streamId=integration&after=0", { signal: signal.signal });
    assert.match(streamed.headers.get("content-type"), /^text\/event-stream/);
    const ws = new WebSocket(app.origin.replace("http:", "ws:") + "/api/updates/ws?streamId=integration&after=0");
    const messages = [];
    let upgradeStatus;
    ws.on("upgrade", (response) => { upgradeStatus = response.statusCode; });
    ws.on("message", (data) => messages.push(JSON.parse(data)));
    await once(ws, "open");
    try {
      const reader = streamed.body.getReader();
      const decoder = new TextDecoder();
      let payload = "";
      while (payload.split("\n\n").length < 4) {
        const chunk = await reader.read();
        assert.ok(!chunk.done);
        payload += decoder.decode(chunk.value, { stream: true });
      }
      const sse = payload.trim().split("\n\n").map((item) => JSON.parse(item.split("\ndata: ")[1]));
      const rest = await json(app.origin, "/api/updates?streamId=integration&after=0");
      assert.equal(upgradeStatus, 101);
      assert.equal(rest.length, 3);
      assert.deepEqual(sse, rest);
      for (let attempt = 0; messages.length < 3 && attempt < 20; attempt++) await sleep(20);
      assert.deepEqual(messages, rest);
      assert.deepEqual(await json(app.origin, "/api/updates?streamId=integration&after=2"), rest.slice(2));
      assert.deepEqual(await json(app.origin, "/api/updates?streamId=integration&after=3"), []);
      assert.equal((await fetch(app.origin + "/api/updates?streamId=old&after=0")).status, 409);
      assert.equal((await fetch(app.origin + "/api/updates?after=invalid")).status, 400);
    } finally {
      signal.abort();
      const closed = once(ws, "close");
      ws.close();
      await closed;
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      if ((await json(app.origin, "/health")).activeStreams === 0) break;
      await sleep(25);
    }
    assert.equal((await json(app.origin, "/health")).activeStreams, 0);
    const audit = await json(app.origin, "/internal/lab2/audit");
    assert.equal(audit.emitted.length, 3);
    assert.equal(audit.traffic.filter((row) => row.action === "open").length, 2);
    assert.equal(audit.traffic.filter((row) => row.action === "close").length, 2);
  } finally {
    signal.abort();
    await app.stop();
  }
});
