import { chromium, type Browser, type CDPSession, type Page } from "playwright";
import { setTimeout as delay } from "node:timers/promises";
import { asset, cacheLabel, elapsedMs, hash, matchesAsset, policy, selectedHeaders } from "./model.js";

interface ResponseEvidence {
  url: string;
  status: number;
  protocol?: string;
  mimeType: string;
  connectionId: number;
  connectionReused: boolean;
  remoteIPAddress?: string;
  remotePort?: number;
  fromDiskCache?: boolean;
  fromServiceWorker?: boolean;
  fromPrefetchCache?: boolean;
  timing?: { requestTime: number; receiveHeadersStart: number; receiveHeadersEnd: number };
  headers: ReturnType<typeof selectedHeaders>;
}

interface Capture {
  target: string;
  id?: string;
  start?: number;
  finish?: number;
  failed?: string;
  redirect: boolean;
  servedFromCache: boolean;
  encodedTransferBytes?: number;
  response?: ResponseEvidence;
  events: object[];
}

export interface Observation {
  utc: string;
  requestedUrl: string;
  finalUrl: string | null;
  requestId: string | null;
  statusCode: number | null;
  durationMs: number | null;
  ttfbMs: number | null;
  response: ResponseEvidence | null;
  browserCacheHit: boolean;
  browserCacheDisabled: true;
  decodedBytes: number | null;
  sha256: string | null;
  encodedTransferBytes: number | null;
  cacheInterpretation: ReturnType<typeof cacheLabel>;
  failureReason: string | null;
  events: object[];
}

export class NetworkRecorder {
  private capture: Capture | undefined;

  constructor(private readonly page: Page, private readonly session: CDPSession) {
    session.on("Network.requestWillBeSent", (event) => {
      const current = this.capture;
      if (!current) return;
      if (!current.id && event.request.url === current.target && event.request.method === "GET") {
        current.id = event.requestId;
        current.start = event.timestamp;
      }
      if (event.requestId !== current.id) return;
      if (event.redirectResponse) current.redirect = true;
      current.events.push({
        event: "Network.requestWillBeSent", requestId: event.requestId, timestamp: event.timestamp,
        wallTime: event.wallTime, url: event.request.url, method: event.request.method,
        redirect: event.redirectResponse ? {
          url: event.redirectResponse.url, status: event.redirectResponse.status,
          headers: selectedHeaders(event.redirectResponse.headers),
        } : null,
      });
    });
    session.on("Network.responseReceived", (event) => {
      const current = this.capture;
      if (!current || event.requestId !== current.id) return;
      const { response } = event;
      current.response = {
        url: response.url, status: response.status, protocol: response.protocol, mimeType: response.mimeType,
        connectionId: response.connectionId, connectionReused: response.connectionReused,
        remoteIPAddress: response.remoteIPAddress, remotePort: response.remotePort,
        fromDiskCache: response.fromDiskCache, fromServiceWorker: response.fromServiceWorker,
        fromPrefetchCache: response.fromPrefetchCache, timing: response.timing,
        headers: selectedHeaders(response.headers),
      };
      current.events.push({ event: "Network.responseReceived", requestId: event.requestId, timestamp: event.timestamp, response: current.response });
    });
    session.on("Network.requestServedFromCache", (event) => {
      const current = this.capture;
      if (!current || event.requestId !== current.id) return;
      current.servedFromCache = true;
      current.events.push({ event: "Network.requestServedFromCache", requestId: event.requestId });
    });
    session.on("Network.dataReceived", (event) => {
      const current = this.capture;
      if (!current || event.requestId !== current.id) return;
      const { requestId, timestamp, dataLength, encodedDataLength } = event;
      current.events.push({ event: "Network.dataReceived", requestId, timestamp, dataLength, encodedDataLength });
    });
    session.on("Network.loadingFinished", (event) => {
      const current = this.capture;
      if (!current || event.requestId !== current.id) return;
      current.finish = event.timestamp;
      current.encodedTransferBytes = event.encodedDataLength;
      current.events.push({ event: "Network.loadingFinished", ...event });
    });
    session.on("Network.loadingFailed", (event) => {
      const current = this.capture;
      if (!current || event.requestId !== current.id) return;
      current.failed = event.errorText;
      current.events.push({ event: "Network.loadingFailed", ...event });
    });
  }

  async load(url: string): Promise<Observation> {
    const started = Date.now();
    const current: Capture = { target: url, redirect: false, servedFromCache: false, events: [] };
    this.capture = current;
    let body: Buffer | undefined;
    let caught: string | undefined;
    try {
      await this.page.goto(url, { waitUntil: "commit", timeout: policy.timeoutMs });
      while (current.finish === undefined && !current.failed && Date.now() - started < policy.timeoutMs) {
        await delay(20);
      }
      if (current.id && current.finish !== undefined && !current.redirect) {
        const result = await this.session.send("Network.getResponseBody", { requestId: current.id });
        body = Buffer.from(result.body, result.base64Encoded ? "base64" : "utf8");
      }
    } catch (error) {
      caught = error instanceof Error ? error.message : String(error);
    } finally {
      this.capture = undefined;
    }
    const response = current.response ?? null;
    const duration = elapsedMs(current.start, current.finish);
    const cache = Boolean(current.servedFromCache || response?.fromDiskCache || response?.fromServiceWorker || response?.fromPrefetchCache);
    let reason: string | null = null;
    if (current.redirect) reason = "Redirect observed";
    else if (current.failed) reason = current.failed;
    else if (caught) reason = caught;
    else if (!response || duration === null) reason = "Target response or loadingFinished unavailable before timeout";
    else if (response.url !== url || response.status < 200 || response.status >= 300) reason = "Unexpected final URL or HTTP status";
    else if (!/^(application|text)\/(javascript|ecmascript)$/.test(response.mimeType)) reason = "Unexpected JavaScript MIME type";
    else if (cache) reason = "Browser cache or service worker was used";
    else if (!body || !matchesAsset(body)) reason = "Decoded Chrome response does not match the canonical asset";
    const timing = response?.timing;
    const ttfb = timing && timing.receiveHeadersStart >= 0
      ? elapsedMs(current.start, timing.requestTime + timing.receiveHeadersStart / 1000)
      : null;
    return {
      utc: new Date(started).toISOString(), requestedUrl: url, finalUrl: response?.url ?? null,
      requestId: current.id ?? null, statusCode: response?.status ?? null, durationMs: duration,
      ttfbMs: ttfb, response, browserCacheHit: cache, browserCacheDisabled: true,
      decodedBytes: body?.length ?? null, sha256: body ? hash(body) : null,
      encodedTransferBytes: current.encodedTransferBytes ?? null,
      cacheInterpretation: response ? cacheLabel(response.headers) : "unknown", failureReason: reason, events: current.events,
    };
  }
}

export function launchChrome() {
  return chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
}
export async function openRecorder(browser: Browser) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: policy.viewport });
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });
  await session.send("Network.setBypassServiceWorker", { bypass: true });
  return { context, page, recorder: new NetworkRecorder(page, session) };
}

export async function verifyChartRendering(page: Page, canonicalPath: string) {
  await page.setContent('<canvas id="chart" width="320" height="120"></canvas>');
  await page.addScriptTag({ path: canonicalPath });
  const rendered = await page.evaluate(() => {
    const Chart = (globalThis as unknown as {
      Chart: new (canvas: HTMLCanvasElement, config: object) => { version?: string; destroy(): void };
    }).Chart;
    const canvas = document.querySelector("canvas")!;
    const chart = new Chart(canvas, {
      type: "line",
      data: { labels: ["Synthetic A", "Synthetic B"], datasets: [{ data: [10, 20] }] },
      options: { animation: false, responsive: false },
    });
    const used = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some((value) => value !== 0);
    const version = (Chart as unknown as { version: string }).version;
    chart.destroy();
    return { version, used };
  });
  if (rendered.version !== asset.version || !rendered.used) throw new Error("Pinned Chart.js rendering smoke failed");
  return rendered;
}
