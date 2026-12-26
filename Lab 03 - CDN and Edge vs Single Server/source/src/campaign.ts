import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { arch, cpus, platform, release } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { asset, csv, policy, requireLocalAsset, type Source } from "./model.js";
import { launchChrome, openRecorder, type Observation } from "./browser.js";

export const rawRoot = new URL("../../results/raw/", import.meta.url);
export const pilotRoot = new URL("../../results/pilots/", import.meta.url);
export const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

export interface Trial extends Observation {
  runId: string;
  source: Source;
  stage: "setup" | "measured";
  pairIndex: number;
  attempt: number;
  order: number;
}

const excluded = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) excluded.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32],
] as const) excluded.addSubnet(network, prefix, "ipv6");
const unbracket = (host: string) => host.replace(/^\[|\]$/g, "");
const normalizedIp = (address: string) => address.replace(/^::ffff:/i, "");

export function validateOriginUrl(raw: string) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      !url.pathname.endsWith(`/${asset.filename}`) || url.hostname === new URL(asset.cdnUrl).hostname ||
      url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname.endsWith(".local")) {
    throw new Error("Supply a direct public HTTP(S) asset URL, without credentials, a token/query, fragment or CDN redirect");
  }
  const host = normalizedIp(unbracket(url.hostname));
  if (isIP(host) && !publicAddress(host)) throw new Error("Origin resolves to a reserved/private target");
  return url.href;
}

function publicAddress(address: string) {
  const ip = normalizedIp(address);
  const family = isIP(ip);
  return family !== 0 && !excluded.check(ip, family === 4 ? "ipv4" : "ipv6");
}

function dns(address: string) {
  const host = unbracket(new URL(address).hostname);
  return lookup(host, { all: true });
}

function verifyDirectRoute(observed: Observation, addresses: string[]) {
  const response = observed.response;
  const headers = response?.headers;
  if (!response || !headers || !response.remoteIPAddress || !addresses.includes(normalizedIp(response.remoteIPAddress))) {
    return "Chrome did not report an ingress address matching the authorized origin DNS/IP";
  }
  if (headers.via || headers["cf-ray"] || headers["cf-cache-status"] || headers["x-cache"] || headers["x-served-by"] ||
      headers["x-amz-cf-id"] || headers["x-vercel-cache"] || Number(headers.age) > 0 ||
      /cloudflare|varnish|cloudfront|akamai|fastly/i.test(headers.server ?? "")) {
    return "Origin response exposes a cache or intermediary marker. Review provider topology and get instructor approval before using a mediated route.";
  }
  return null;
}

function command(program: string, args: string[], timeout: number) {
  return new Promise<{ program: string; args: string[]; code: number | string | null; stdout: string; stderr: string }>((resolve) => {
    execFile(program, args, { timeout, maxBuffer: 128 * 1024 }, (error, stdout, stderr) => {
      resolve({ program, args, code: error?.code ?? (error?.killed ? "timeout" : 0), stdout, stderr });
    });
  });
}

async function probe(urls: Record<Source, string>) {
  const hosts = Object.values(urls).map((url) => unbracket(new URL(url).hostname));
  const blocks = [];
  for (const host of hosts) blocks.push(await command("ping", ["-n", "-c", "4", "-W", "2", "-w", "12", host], 14_000));
  if (blocks.some((result) => result.code !== 0)) {
    for (const host of hosts) blocks.push(await command("traceroute", ["-n", "-q", "1", "-w", "1", "-m", "15", host], 22_000));
  }
  return blocks.map(({ program, args, code, stdout, stderr }) =>
    `$ ${[program, ...args].join(" ")}\nExit: ${code}\nSTDOUT\n${stdout}\nSTDERR\n${stderr}\n`).join("\n");
}

function trialRow(trial: Trial) {
  const response = trial.response;
  const headers = response?.headers;
  return {
    runId: trial.runId, trialIndex: trial.order, source: trial.source, pairIndex: trial.pairIndex, attempt: trial.attempt,
    phase: trial.stage, utc: trial.utc, url: trial.requestedUrl, finalUrl: trial.finalUrl,
    hostname: new URL(trial.requestedUrl).hostname, scheme: new URL(trial.requestedUrl).protocol,
    version: asset.version, sha256: trial.sha256, statusCode: trial.statusCode, durationMs: trial.durationMs, ttfbMs: trial.ttfbMs,
    decodedBytes: trial.decodedBytes, encodedTransferBytes: trial.encodedTransferBytes,
    contentLengthBytes: headers?.["content-length"], contentEncoding: headers?.["content-encoding"],
    protocol: response?.protocol, connectionId: response?.connectionId, connectionReused: response?.connectionReused,
    remoteIPAddress: response?.remoteIPAddress, browserCacheDisabled: trial.browserCacheDisabled, browserCacheHit: trial.browserCacheHit,
    cacheInterpretation: trial.cacheInterpretation, xCache: headers?.["x-cache"], cfCacheStatus: headers?.["cf-cache-status"],
    ageSeconds: headers?.age, cacheControl: headers?.["cache-control"], etag: headers?.etag, lastModified: headers?.["last-modified"],
    via: headers?.via, server: headers?.server, failureReason: trial.failureReason,
  };
}
export { trialRow };

export async function campaign(mode: "preflight" | "benchmark", cdnOnly: boolean) {
  await requireLocalAsset();
  if (process.env.CDN_URL && process.env.CDN_URL !== asset.cdnUrl) throw new Error("CDN_URL must be the pinned canonical URL");
  if (!cdnOnly && (process.env.ORIGIN_CONFIRMED !== "1" || !process.env.ORIGIN_URL || !process.env.ORIGIN_ROUTE_NOTE?.trim())) {
    throw new Error("Gate B needs explicit student confirmation, ORIGIN_URL and a provider-supported direct ingress description in ORIGIN_ROUTE_NOTE");
  }

  const origin = cdnOnly ? null : validateOriginUrl(process.env.ORIGIN_URL!);
  const urls = { cdn: asset.cdnUrl, origin };
  const runId = `l03-${new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14)}-${randomUUID().slice(0, 8)}`;
  const base = mode === "benchmark" ? rawRoot : pilotRoot;
  const dir = new URL(`${runId}/`, base);
  await mkdir(base, { recursive: true });
  await mkdir(dir);
  console.log(`Evidence directory: ${dir.pathname}`);

  const trials: Trial[] = [];
  const manifest = {
    runId, scenarioId: "L03-ORIGIN", protocolVersion: "1.0-A", mode, cdnOnly, urls, asset, policy,
    originRouteNote: cdnOnly ? null : process.env.ORIGIN_ROUTE_NOTE,
    status: "incomplete", startedAtUtc: new Date().toISOString(), finishedAtUtc: null as string | null,
    reason: null as string | null, dns: {} as Record<string, unknown>, accepted: { cdn: 0, origin: 0 },
    environment: { node: process.version, playwright: "1.66.1", platform: platform(), release: release(), architecture: arch(), cpu: cpus()[0]?.model, chrome: "" },
    command: cdnOnly ? "npm run preflight -- --cdn-only" : `npm run ${mode}`,
  };
  const save = () => writeFile(new URL("run.json", dir), json(manifest));
  await save();
  const originAddresses: string[] = [];
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
  try {
    if (origin) {
      const addresses = await dns(origin);
      if (!addresses.length || !addresses.every(({ address }) => publicAddress(address))) throw new Error("The authorized origin must resolve only to public addresses");
      originAddresses.push(...addresses.map(({ address }) => normalizedIp(address)));
      manifest.dns.origin = addresses;
    }
    manifest.dns.cdn = await dns(asset.cdnUrl);
    browser = await launchChrome();
    manifest.environment.chrome = browser.version();
    const { context, recorder } = await openRecorder(browser);
    async function observe(source: Source, stage: Trial["stage"], pairIndex: number, attempt: number) {
      const seen = await recorder.load(urls[source]!);
      if (source === "origin" && !seen.failureReason) seen.failureReason = verifyDirectRoute(seen, originAddresses);
      const trial = { ...seen, runId, source, stage, pairIndex, attempt, order: trials.length + 1 };
      trials.push(trial);
      await appendFile(new URL("devtools-cdp.jsonl", dir), trial.events.map((entry) =>
        JSON.stringify({ trialIndex: trial.order, source, stage, ...entry })).join("\n") + (trial.events.length ? "\n" : ""));
      const { events: _events, ...record } = trial;
      await appendFile(new URL("trials.jsonl", dir), JSON.stringify(record) + "\n");
      await writeFile(new URL("loads.csv", dir), csv(trials.map(trialRow)));
      await pause(policy.gapMs);
      return trial;
    }

    const order: Source[] = origin ? ["cdn", "origin"] : ["cdn"];
    const identity: Record<string, object> = {};
    for (const source of order) {
      const trial = await observe(source, "setup", 0, 1);
      identity[source] = {
        requestedUrl: trial.requestedUrl, finalUrl: trial.finalUrl, statusCode: trial.statusCode,
        sha256: trial.sha256, decodedBytes: trial.decodedBytes, response: trial.response, valid: !trial.failureReason,
      };
      await writeFile(new URL("identity.json", dir), json(identity));
      if (trial.failureReason) throw new Error(`${source} preflight: ${trial.failureReason}`);
    }
    if (origin) {
      await writeFile(new URL("origin.md", dir), `# Authorized origin\n\n${manifest.originRouteNote}\n\nURL: ${origin}\n`);
    }
    if (mode === "benchmark") {
      for (let pair = 1; pair <= policy.repetitions; pair += 1) {
        for (const source of order) {
          let success = false;
          for (let attempt = 1; attempt <= policy.attemptsPerSlot; attempt += 1) {
            const trial = await observe(source, "measured", pair, attempt);
            if (trial.failureReason) continue;
            manifest.accepted[source] += 1;
            success = true;
            break;
          }
          await save();
          if (!success) throw new Error(`Out of valid attempts for ${source} pair ${pair}`);
        }
        console.log(`Pair ${pair}/${policy.repetitions} kept`);
      }
      await writeFile(new URL("network-probes.txt", dir), await probe({ cdn: asset.cdnUrl, origin: origin! }));
    }
    await context.close();
    manifest.status = "complete";
  } catch (error) {
    manifest.reason = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    await browser?.close();
    manifest.finishedAtUtc = new Date().toISOString();
    await save();
  }
}
