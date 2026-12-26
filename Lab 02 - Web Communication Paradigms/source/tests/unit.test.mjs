import assert from "node:assert/strict";
import { test } from "node:test";
import { TelemetryService } from "../dist/backend/telemetry.service.js";
import { fixture } from "../dist/backend/fixture.js";
import { encodeBatch, encodeSse, encodeUpdate } from "../dist/backend/encoding.js";
import { isUpdate } from "../dist/contracts/telemetry.js";
import { distribution, reconcile, transportMetrics } from "../scripts/metrics.mjs";

test("seeded payloads, source order and sequence are reproducible", () => {
  const generatorA = fixture("a", 202602);
  const generatorB = fixture("b", 202602);
  const ids = new Set();
  for (let sequence = 1; sequence <= 65; sequence++) {
    const left = generatorA(1700000000000 + sequence);
    const right = generatorB(1700000001000 + sequence);
    assert.equal(left.sequence, sequence);
    assert.ok(!ids.has(left.eventId));
    ids.add(left.eventId);
    assert.equal(left.sourceId, right.sourceId);
    assert.deepEqual(left.payload, right.payload);
    assert.ok(isUpdate({ event: left, cursor: sequence, streamId: "a" }));
  }
});

test("canonical JSON, UTF-8 bytes, SSE framing, empty and batched REST responses", () => {
  const source = fixture("test", 202602);
  const event = source(1700000000000);
  event.payload.errorCode = "é";
  const first = encodeUpdate({ streamId: "test", cursor: 1, event });
  const second = encodeUpdate({ streamId: "test", cursor: 2, event: source(1700000001000) });
  assert.equal(Buffer.byteLength(encodeBatch([])), 2);
  assert.deepEqual(JSON.parse(encodeBatch([first, second])), [first.update, second.update]);
  assert.equal(Buffer.byteLength(first.json), first.json.length + 1);
  assert.equal(encodeSse(first), `id: 1\ndata: ${first.json}\n\n`);
  assert.equal(Buffer.byteLength(encodeSse(first)), Buffer.byteLength(first.json) + 14);
  assert.equal(isUpdate({ ...first.update, cursor: 2 }), false);
});

test("missing, duplicate, late, unexpected and invalid latency remain distinct", () => {
  const input = ["a", "b", "c", "d"].map((eventId) => ({ eventId, phase: "measured", producedAtEpochMs: 100 }));
  const receipt = (eventId, epoch) => ({ eventId, producedAtEpochMs: 100, receivedAtEpochMs: epoch, latencyMs: epoch - 100 });
  const result = reconcile(input, [receipt("a", 110), receipt("a", 120), receipt("b", 141), receipt("c", 99), receipt("x", 111)], 140, 160);
  assert.deepEqual(result, {
    emitted: 4, unique: 3, duplicates: 1, late: 1, unexpected: 1, invalidLatency: 1, latencies: [10, 41], missingIds: ["d"],
  });
  assert.deepEqual(distribution([]), { samples: 0, meanMs: null, medianMs: null, p95Ms: null, minMs: null, maxMs: null });
  assert.deepEqual(distribution([10, 2, 4, 8]), { samples: 4, meanMs: 6, medianMs: 6, p95Ms: 10, minMs: 2, maxMs: 10 });
});

test("bandwidth window is half-open and persistent opens are separate from requests", () => {
  const rows = [
    { action: "request", epochMs: 1 }, { action: "open", epochMs: 2, connectionId: "a" },
    { action: "message", epochMs: 10, appBytes: 42, jsonBytes: 28, eventCount: 1 },
    { action: "message", epochMs: 20, appBytes: 45, jsonBytes: 31, eventCount: 1 },
    { action: "close", epochMs: 21, connectionId: "a" },
  ];
  const result = transportMetrics(rows, 10, 20);
  assert.equal(result.requests, 0);
  assert.equal(result.requestsBeforeWindow, 1);
  assert.equal(result.persistentAtStart, 1);
  assert.equal(result.persistentSessionsTotal, 1);
  assert.equal(result.appBytes, 42);
  assert.equal(result.jsonBytes, 28);
});

test("each server lifetime has a distinct demo stream identity for cursor reset", () => {
  const original = new TelemetryService();
  const restarted = new TelemetryService();
  const previousStreamId = original.state.streamId;
  assert.notEqual(restarted.state.streamId, previousStreamId);
  assert.throws(() => restarted.replay(previousStreamId, 0), /reset required/);
});
