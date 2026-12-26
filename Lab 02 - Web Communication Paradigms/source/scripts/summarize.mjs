import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { distribution, reconcile, transportMetrics } from "./metrics.mjs";
import { rawDirectory } from "./runtime.mjs";

const json = async (dir, name) => JSON.parse(await readFile(new URL(name, dir), "utf8"));
const lines = async (dir, name) => (await readFile(new URL(name, dir), "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

async function receipts(dir) {
  const [header, ...lines] = (await readFile(new URL("received.csv", dir), "utf8")).trim().split("\n");
  const keys = header.split(",");
  return lines.filter(Boolean).map((line) => {
    const entries = line.split(",");
    assert.equal(entries.length, keys.length);
    return Object.fromEntries(keys.map((key, index) => [key,
      ["runId", "transport", "eventId"].includes(key) ? entries[index] :
        key === "duplicate" ? entries[index] === "true" : Number(entries[index]),
    ]));
  });
}

function stringifyCsv(rows) {
  const keys = Object.keys(rows[0]);
  return [keys.join(","), ...rows.map((row) => keys.map((key) => {
    const value = row[key];
    if (value == null) return "";
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(","))].join("\n") + "\n";
}

function figure(rows) {
  const colors = ["#1d5b9e", "#13736a", "#7751a1"];
  const labels = ["REST polling", "SSE", "WebSocket"];
  const maxLatency = Math.max(1, ...rows.map((row) => row.p95Ms));
  const maxBytes = Math.max(1, ...rows.map((row) => row.appBytesPerSec));
  const panels = rows.map((row, index) => {
    const y = 138 + index * 77;
    const latencyWidth = (value) => (Math.max(0, value) * 285 / maxLatency).toFixed(2);
    const byteWidth = (row.appBytesPerSec * 285 / maxBytes).toFixed(2);
    return `
      <text x="34" y="${y}" class="label">${labels[index]}</text>
      <text x="34" y="${y + 21}" class="note">n = ${row.samples}</text>
      <rect x="184" y="${y - 14}" width="${latencyWidth(row.p95Ms)}" height="16" rx="4" fill="${colors[index]}" opacity=".28"/>
      <rect x="184" y="${y - 14}" width="${latencyWidth(row.medianMs)}" height="16" rx="4" fill="${colors[index]}"/>
      <text x="184" y="${y + 24}" class="note">${row.medianMs} ms median · ${row.p95Ms} ms p95</text>
      <rect x="530" y="${y - 14}" width="${byteWidth}" height="16" rx="4" fill="${colors[index]}"/>
      <text x="530" y="${y + 24}" class="note">${row.appBytesPerSec.toFixed(1)} B/s</text>`;
  }).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="382" viewBox="0 0 880 382" role="img" aria-labelledby="title desc">
  <title id="title">Lab 02 transport comparison</title>
  <desc id="desc">Pooled event median and 95th percentile latency and downstream application bytes per second from the measured runs.</desc>
  <style>
    text { font-family: system-ui, sans-serif; fill: #13253b; }
    .label { font-size: 16px; font-weight: 700; }
    .note { font-size: 13px; fill: #34495e; }
  </style>
  <rect width="880" height="382" fill="#f7f9fc" rx="14"/>
  <text x="34" y="41" font-size="25" font-weight="700">Live update transport comparison</text>
  <text x="184" y="96" class="label">Receipt latency (ms)</text>
  <text x="530" y="96" class="label">Downstream application bytes/s</text>
  ${panels}
  <text x="34" y="347" class="note">Three 60 s loopback windows per transport. Application bytes include SSE event framing.</text>
  <text x="34" y="368" class="note">HTTP and TCP headers and WebSocket frame overhead are outside the byte comparison.</text>
</svg>\n`;
}

const requested = process.argv[2];
const entries = await readdir(rawDirectory, { withFileTypes: true });
const ids = entries.filter((entry) => entry.isDirectory() && entry.name.startsWith("l02-")).map((entry) => entry.name).sort();
let chosen;
for (const id of requested ? [requested] : ids.reverse()) {
  assert.match(id, /^l02-[0-9]+-[a-f0-9]+$/);
  const dir = new URL(`${id}/`, rawDirectory);
  const manifest = await json(dir, "campaign.json");
  if (manifest.status === "complete") {
    chosen = { dir, manifest };
    break;
  }
}
assert.ok(chosen, "No complete campaign available");
const { dir, manifest } = chosen;
assert.deepEqual(manifest.order, [["rest", "sse", "ws"], ["sse", "ws", "rest"], ["ws", "rest", "sse"]]);
assert.equal(manifest.completedRunIds.length, 9);
assert.equal(new Set(manifest.completedRunIds).size, 9);
const runs = [];
const details = [];
const fixtureMatches = [];
let model;

for (const [index, id] of manifest.completedRunIds.entries()) {
  const folder = new URL(`${id}/`, dir);
  const [run, emitted, delivery, traffic, cdp] = await Promise.all([
    json(folder, "run.json"), lines(folder, "emitted.jsonl"), receipts(folder),
    lines(folder, "transport.jsonl"), lines(folder, "network-cdp.jsonl"),
  ]);
  const { schedule, condition, repetition } = run;
  assert.equal(id, run.runId);
  assert.equal(run.status, "complete");
  assert.equal(run.workingTreeFingerprint, manifest.workingTreeFingerprint);
  assert.ok(run.clock.before.verified && run.clock.after.verified);
  assert.equal(condition, manifest.order[Math.floor(index / 3)][index % 3]);
  assert.equal(repetition, Math.floor(index / 3) + 1);
  assert.equal(run.config.pollPhaseMs, manifest.pollPhasesMs[repetition - 1]);
  assert.equal(schedule.intervalMs, 1000);
  assert.equal(schedule.seed, 202602);
  assert.equal(schedule.measuredEnd - schedule.measuredStart, 60000);
  assert.equal(schedule.measuredStart - schedule.warmupStart, 5000);
  assert.equal(schedule.drainEnd - schedule.measuredEnd, 2000);
  assert.ok(run.captureFinishedAtEpochMs >= schedule.drainEnd);
  assert.equal(emitted.filter((event) => event.phase === "warmup").length, 5);
  assert.equal(emitted.length, 65);
  assert.equal(new Set(emitted.map((event) => event.eventId)).size, 65);
  emitted.forEach((event, eventIndex) => {
    assert.equal(event.runId, id);
    assert.equal(event.sequence, eventIndex + 1);
    assert.equal(event.observedPhase, event.phase);
  });
  const inputs = emitted.map(({ sourceId, payload }) => ({ sourceId, payload }));
  model ??= inputs;
  assert.deepEqual(inputs, model);
  fixtureMatches.push(id);
  assert.ok(delivery.every((row) => row.runId === id && row.transport === condition));
  assert.ok(traffic.every((row) => row.runId === id && row.transport === condition));
  const outcomes = reconcile(emitted, delivery, schedule.measuredEnd, schedule.drainEnd);
  assert.equal(outcomes.emitted, 60);
  assert.equal(outcomes.emitted, outcomes.unique + outcomes.missingIds.length);
  const bytes = transportMetrics(traffic, schedule.measuredStart, schedule.measuredEnd);
  const backendMessages = traffic.filter((row) => row.action === "message");
  assert.ok(backendMessages.every((row) => Number.isInteger(row.jsonBytes) && row.jsonBytes > 0 && row.appBytes >= row.jsonBytes));
  if (condition === "rest") {
    assert.equal(bytes.persistentSessionsTotal, 0);
    assert.ok(cdp.some((row) => row.kind === "response" && row.mimeType === "application/json"));
    assert.equal(cdp.filter((row) => row.kind === "request").length, traffic.filter((row) => row.action === "request").length);
  } else if (condition === "sse") {
    assert.ok(cdp.some((row) => row.kind === "response" && row.mimeType === "text/event-stream"));
    assert.equal(sum(cdp.filter((row) => row.kind === "sse-message"), "jsonBytes"), sum(backendMessages, "jsonBytes"));
  } else {
    assert.ok(cdp.some((row) => row.kind === "ws-handshake" && row.status === 101));
    assert.equal(sum(cdp.filter((row) => row.kind === "ws-frame-received"), "payloadBytes"), sum(backendMessages, "jsonBytes"));
  }
  const durationSec = (schedule.measuredEnd - schedule.measuredStart) / 1000;
  runs.push({
    runId: id, transport: condition, repetition, measuredSeconds: durationSec,
    emitted: outcomes.emitted, unique: outcomes.unique, duplicates: outcomes.duplicates, late: outcomes.late,
    missing: outcomes.missingIds.length, unexpected: outcomes.unexpected, invalidLatency: outcomes.invalidLatency,
    ...distribution(outcomes.latencies), ...bytes, jsonBytesPerSec: bytes.jsonBytes / durationSec, appBytesPerSec: bytes.appBytes / durationSec,
  });
  details.push({ runId: id, condition, missingIds: outcomes.missingIds, latencies: outcomes.latencies, networkRecords: cdp.length });
}
const sumFields = [
  "measuredSeconds", "emitted", "unique", "duplicates", "late", "missing", "unexpected", "invalidLatency",
  "requests", "requestsBeforeWindow", "requestsAfterWindow", "persistentAtStart", "persistentOpens", "persistentCloses",
  "persistentSessionsTotal", "messages", "eventsInMessages", "jsonBytes", "appBytes",
];
const summary = ["rest", "sse", "ws"].map((transport) => {
  const subset = runs.filter((row) => row.transport === transport);
  assert.equal(subset.length, 3);
  const totals = Object.fromEntries(sumFields.map((field) => [field, sum(subset, field)]));
  return {
    transport, repetitions: subset.length, ...totals,
    ...distribution(details.filter((item) => item.condition === transport).flatMap((item) => item.latencies)),
    jsonBytesPerSec: totals.jsonBytes / totals.measuredSeconds, appBytesPerSec: totals.appBytes / totals.measuredSeconds,
  };
});

const output = new URL("../../results/processed/", import.meta.url);
const figures = new URL("../../figures/", import.meta.url);
await mkdir(output, { recursive: true });
await mkdir(figures, { recursive: true });
await Promise.all([
  writeFile(new URL("per-run.csv", output), stringifyCsv(runs)),
  writeFile(new URL("transport-comparison.csv", output), stringifyCsv(summary)),
  writeFile(new URL("reconciliation.json", output), JSON.stringify({
    campaignId: manifest.campaignId, sourceFingerprint: manifest.workingTreeFingerprint, fixtureMatches, details,
    networkScope: "Selected local update requests only; DevTools body/data/frame observations are not a uniform wire-byte metric.",
  }, null, 2) + "\n"),
  writeFile(new URL("transport-comparison.svg", figures), figure(summary)),
]);
console.table(summary.map(({ transport, samples, meanMs, medianMs, p95Ms, appBytesPerSec, requests, persistentSessionsTotal }) =>
  ({ transport, samples, meanMs, medianMs, p95Ms, appBytesPerSec, requests, persistentSessionsTotal })));
