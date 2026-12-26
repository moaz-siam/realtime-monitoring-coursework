import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { arch, cpus, release, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { browser, json, rawDirectory, server, sourceDirectory } from "./runtime.mjs";

const protocol = {
  scenarioId: "L02-TRANSPORT", protocolVersion: "1.0", seed: 202602,
  warmupEvents: 5, measuredEvents: 60, intervalMs: 1000, startDelayMs: 3500, drainMs: 2000,
  pollPhasesMs: [250, 500, 750],
  order: [["rest", "sse", "ws"], ["sse", "ws", "rest"], ["ws", "rest", "sse"]],
};
const id = `l02-${new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14)}-${randomUUID().slice(0, 8)}`;
const root = fileURLToPath(sourceDirectory);
const directory = new URL(`${id}/`, rawDirectory);
const viewport = { width: 1440, height: 900 };
const encoded = (value) => `${JSON.stringify(value, null, 2)}\n`;
const jsonl = (rows) => rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : "");
const fields = ["runId", "transport", "eventId", "sequence", "cursor", "deliveryIndex", "producedAtEpochMs",
  "receivedAtEpochMs", "receiptElapsedMs", "latencyMs", "duplicate"];
const csv = (rows) => [fields.join(","), ...rows.map((row) => fields.map((key) => row[key]).join(","))].join("\n") + "\n";
let abort = false;
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { abort = true; });
async function waitUntil(time) {
  while (!abort && Date.now() < time) await sleep(Math.min(250, time - Date.now()));
  if (abort) throw new Error("Benchmark interrupted");
}

async function fingerprints(path, prefix = "") {
  const entries = (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    if (["dist", "node_modules", ".git"].includes(entry.name)) continue;
    const full = join(path, entry.name);
    const key = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await fingerprints(full, `${key}/`));
    else if (entry.isFile()) files.push([key, createHash("sha256").update(await readFile(full)).digest("hex")]);
  }
  return files;
}

function networkCapture(session, origin, transport) {
  const requestIds = new Set();
  const rows = [];
  const expected = new URL(transport === "rest" ? "/api/updates" : `/api/updates/${transport}`, origin);
  if (transport === "ws") expected.protocol = "ws:";
  const keep = (url) => {
    const item = new URL(url);
    return item.origin === expected.origin && item.pathname === expected.pathname;
  };
  const add = (kind, event, fields = {}) => {
    if (requestIds.has(event.requestId)) rows.push({
      kind, observedAtEpochMs: Date.now(), requestId: event.requestId, cdpTimestamp: event.timestamp, ...fields,
    });
  };
  session.on("Network.requestWillBeSent", (event) => {
    if (!keep(event.request.url)) return;
    requestIds.add(event.requestId);
    add("request", event, { url: event.request.url, method: event.request.method, cdpWallTime: event.wallTime });
  });
  session.on("Network.responseReceived", (event) => add("response", event, {
    status: event.response.status, mimeType: event.response.mimeType,
    protocol: event.response.protocol, connectionId: event.response.connectionId,
    connectionReused: event.response.connectionReused,
  }));
  session.on("Network.dataReceived", (event) => add("data", event, {
    decodedLength: event.dataLength, encodedLength: event.encodedDataLength,
  }));
  session.on("Network.loadingFinished", (event) => add("finished", event, { encodedLength: event.encodedDataLength }));
  session.on("Network.loadingFailed", (event) => add("failed", event, { errorText: event.errorText, canceled: event.canceled }));
  session.on("Network.eventSourceMessageReceived", (event) => add("sse-message", event, {
    eventId: event.eventId, jsonBytes: Buffer.byteLength(event.data),
  }));
  session.on("Network.webSocketCreated", (event) => {
    if (!keep(event.url)) return;
    requestIds.add(event.requestId);
    add("ws-created", event, { url: event.url });
  });
  session.on("Network.webSocketWillSendHandshakeRequest", (event) => add("ws-upgrade", event));
  session.on("Network.webSocketHandshakeResponseReceived", (event) => add("ws-handshake", event, { status: event.response.status }));
  for (const [method, name] of [
    ["webSocketFrameReceived", "ws-frame-received"], ["webSocketFrameSent", "ws-frame-sent"],
  ]) {
    session.on(`Network.${method}`, (event) => add(name, event, {
      opcode: event.response.opcode, payloadBytes: event.response.opcode === 1 ? Buffer.byteLength(event.response.payloadData) : null,
    }));
  }
  session.on("Network.webSocketClosed", (event) => add("ws-closed", event));
  return rows;
}

async function clockCheck(page) {
  const before = Date.now();
  const browserMs = await page.evaluate(() => Date.now());
  const after = Date.now();
  return {
    timeBasis: "same-host UTC epoch milliseconds",
    estimatedOffsetMs: browserMs - (before + after) / 2,
    uncertaintyMs: (after - before) / 2 + 1,
    verified: browserMs >= before - 1 && browserMs <= after + 1,
  };
}

async function runTrial(app, chrome, campaign, transport, repetition, ordinal) {
  const runId = `${campaign.campaignId}-${String(ordinal).padStart(2, "0")}`;
  const output = new URL(`${runId}/`, directory);
  await mkdir(output);
  const startedAtUtc = new Date().toISOString();
  const context = await chrome.newContext({ viewport, serviceWorkers: "block" });
  let schedule;
  let audit;
  let clockBefore;
  let clockAfter;
  let captureFinishedAtEpochMs;
  let failure;
  let traffic = [];
  let browserEvidence = { receipts: [], notes: [], invalid: 0 };
  const errors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const session = await context.newCDPSession(page);
    traffic = networkCapture(session, app.origin, transport);
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    schedule = await json(app.origin, "/internal/lab2/run", {
      runId, seed: protocol.seed, warmupEvents: protocol.warmupEvents, measuredEvents: protocol.measuredEvents,
      intervalMs: protocol.intervalMs, startDelayMs: protocol.startDelayMs, drainMs: protocol.drainMs,
    });
    const query = new URLSearchParams({
      benchmark: "1", streamId: runId, transport,
      firstPollAt: String(schedule.warmupStart + protocol.pollPhasesMs[repetition - 1]),
    });
    await page.goto(`${app.origin}/?${query}`, { waitUntil: "load", timeout: 5000 });
    await page.waitForFunction(() => Boolean(window.lab2), { timeout: 5000 });
    if (Date.now() >= schedule.warmupStart) throw new Error("Browser setup missed warm-up start");
    if (transport !== "rest") {
      await page.waitForFunction(() => document.querySelector("[data-testid=connection-status]")?.textContent === "Connected");
      if (Date.now() >= schedule.warmupStart) throw new Error("Push connection was late");
    }
    clockBefore = await clockCheck(page);
    if (!clockBefore.verified) throw new Error("Pre-run clock check failed");
    await waitUntil(schedule.drainEnd);
    captureFinishedAtEpochMs = Date.now();
    browserEvidence = await page.evaluate(() => {
      window.lab2.stop();
      return window.lab2.read();
    });
    clockAfter = await clockCheck(page);
    if (!clockAfter.verified || errors.length || browserEvidence.invalid) throw new Error("Browser or clock validation failed");
  } catch (error) {
    failure = error.message;
    const page = context.pages()[0];
    if (page && !page.isClosed()) {
      browserEvidence = await page.evaluate(() => window.lab2?.read()).catch(() => null) ?? browserEvidence;
    }
  } finally {
    await context.close();
    audit = schedule ? await json(app.origin, "/internal/lab2/audit").catch((error) => {
      failure ??= error.message;
      return null;
    }) : null;
    if (audit?.activeStreams) failure ??= "Stream remained active after browser teardown";
    const measured = audit?.emitted.filter((event) => event.phase === "measured") ?? [];
    const warmup = audit?.emitted.filter((event) => event.phase === "warmup") ?? [];
    if (measured.length !== protocol.measuredEvents || warmup.length !== protocol.warmupEvents ||
        audit?.emitted.some((event) => event.phase !== event.observedPhase)) {
      failure ??= "Producer events crossed a phase boundary or did not match the declared counts";
    }
    const result = {
      runId, scenarioId: protocol.scenarioId, condition: transport, protocolVersion: protocol.protocolVersion,
      repetition, ordinal, seed: protocol.seed, operator: "Lab 02 automated browser harness",
      status: failure ? "incomplete" : "complete", deviations: failure ? [failure] : [],
      startedAtUtc, finishedAtUtc: new Date().toISOString(), schedule, captureFinishedAtEpochMs,
      environment: campaign.environment, toolVersions: campaign.toolVersions,
      workingTreeFingerprint: campaign.workingTreeFingerprint, fingerprintMethod: campaign.fingerprintMethod,
      gitRevision: campaign.gitRevision, dirty: campaign.dirty, buildIds: campaign.buildIds,
      commands: campaign.commands, clock: { before: clockBefore, after: clockAfter },
      config: { clients: 1, productionBuild: true, browserCacheDisabled: true, pollPhaseMs: protocol.pollPhasesMs[repetition - 1] },
      phases: schedule ? [
        { name: "warmup", startEpochMs: schedule.warmupStart, endEpochMs: schedule.measuredStart },
        { name: "measured", startEpochMs: schedule.measuredStart, endEpochMs: schedule.measuredEnd },
        { name: "drain", startEpochMs: schedule.measuredEnd, endEpochMs: schedule.drainEnd },
      ] : [],
      rawArtifacts: ["emitted.jsonl", "received.csv", "transport.jsonl", "network-cdp.jsonl", "browser-notes.json"],
    };
    await Promise.all([
      writeFile(new URL("run.json", output), encoded(result)),
      writeFile(new URL("emitted.jsonl", output), jsonl(audit?.emitted ?? [])),
      writeFile(new URL("received.csv", output), csv(browserEvidence.receipts)),
      writeFile(new URL("transport.jsonl", output), jsonl(audit?.traffic ?? [])),
      writeFile(new URL("network-cdp.jsonl", output), jsonl(traffic)),
      writeFile(new URL("browser-notes.json", output), encoded({ notes: browserEvidence.notes, errors, invalid: browserEvidence.invalid })),
    ]);
  }
  if (failure) throw new Error(`${runId}: ${failure}`);
  console.log(`${runId} ${transport} repetition ${repetition}: run stored`);
  return runId;
}

await mkdir(directory, { recursive: false });
console.log(`Evidence campaign: ${id}`);
const campaign = {
  campaignId: id, ...protocol, status: "incomplete", completedRunIds: [],
  commands: ["npm ci --no-fund", "npm run typecheck", "npm run build", "npm test", "npm run benchmark:lab2", "npm run summarize"],
  startedAtUtc: new Date().toISOString(),
  environment: {
    os: readFile(new URL("file:///etc/os-release"), "utf8").then((value) => value.match(/^PRETTY_NAME="?(.*?)"?$/m)?.[1]),
    kernel: release(), architecture: arch(), cpu: cpus()[0]?.model, logicalCpus: cpus().length, memoryBytes: totalmem(),
    network: "loopback, no throttling", viewport,
  },
  fingerprintMethod: "SHA-256 of ordered relative source paths and SHA-256 per file; excludes node_modules, dist and Git metadata",
  gitRevision: null,
  dirty: true,
};
const save = () => writeFile(new URL("campaign.json", directory), encoded(campaign));
let app;
let chrome;
try {
  campaign.environment.os = await campaign.environment.os;
  const inputDigest = await fingerprints(root);
  campaign.workingTreeFingerprint = createHash("sha256").update(JSON.stringify(inputDigest)).digest("hex");
  campaign.buildIds = {
    backendEntry: createHash("sha256").update(await readFile(new URL("../dist/backend/main.js", import.meta.url))).digest("hex"),
    frontend: createHash("sha256").update(JSON.stringify(await fingerprints(join(root, "dist/frontend")))).digest("hex"),
  };
  try {
    campaign.gitRevision = execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    campaign.dirty = Boolean(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim());
  } catch {
    campaign.gitRevision = null;
  }
  app = await server();
  chrome = await browser();
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  campaign.toolVersions = {
    node: process.version, npm: execFileSync("npm", ["--version"], { encoding: "utf8" }).trim(),
    browser: chrome.version(), ...manifest.dependencies, ...manifest.devDependencies,
  };
  await save();
  for (const [index, order] of protocol.order.entries()) {
    for (const transport of order) {
      if (abort) throw new Error("Benchmark interrupted");
      const runId = await runTrial(app, chrome, campaign, transport, index + 1, campaign.completedRunIds.length + 1);
      campaign.completedRunIds.push(runId);
      await save();
    }
  }
  campaign.status = "complete";
} catch (error) {
  campaign.failure = error.message;
  console.error(error);
  process.exitCode = 1;
} finally {
  await chrome?.close();
  await app?.stop();
  campaign.finishedAtUtc = new Date().toISOString();
  await save();
  if (app) await writeFile(new URL("server.log", directory), app.log());
}
