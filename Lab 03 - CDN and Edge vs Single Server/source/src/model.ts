import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export const filename = "chart.umd.min.js";
export const assetDir = new URL("../assets/", import.meta.url);
export const asset = JSON.parse(await readFile(new URL("../asset-manifest.json", import.meta.url), "utf8")) as {
  version: string; filename: string; cdnUrl: string; decodedBytes: number; sha256: string;
};
export const policy = {
  repetitions: 10,
  startSource: "cdn",
  attemptsPerSlot: 3,
  timeoutMs: 12_000,
  gapMs: 1000,
  viewport: { width: 1440, height: 900 },
} as const;
export type Source = "cdn" | "origin";

export const hash = (body: Buffer) => createHash("sha256").update(body).digest("hex");
export const matchesAsset = (body: Buffer) => body.length === asset.decodedBytes && hash(body) === asset.sha256;
export async function requireLocalAsset() {
  const body = await readFile(new URL(asset.filename, assetDir));
  if (!matchesAsset(body)) throw new Error("Local canonical asset does not match its manifest");
  return body;
}

const recordedHeaders = [
  "content-type", "content-length", "content-encoding", "content-disposition", "cache-control", "age", "etag",
  "last-modified", "expires", "via", "server", "x-cache", "x-cache-hits", "cf-cache-status", "cf-ray",
  "x-served-by", "x-jsd-version", "x-amz-cf-id", "x-vercel-cache",
] as const;
export function selectedHeaders(headers: Record<string, string | number>) {
  const lower = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), String(value)]));
  return Object.fromEntries(recordedHeaders.map((key) => [key, lower[key] ?? null]));
}

export function cacheLabel(headers: ReturnType<typeof selectedHeaders>): "hit" | "miss" | "mixed" | "unknown" {
  const words = [headers["x-cache"], headers["cf-cache-status"]].flatMap((value) => value?.toUpperCase().match(/[A-Z_]+/g) ?? []);
  const hit = words.some((word) => ["HIT", "TCP_HIT", "TCP_MEM_HIT"].includes(word));
  const miss = words.some((word) => ["MISS", "TCP_MISS"].includes(word));
  return hit && miss ? "mixed" : hit ? "hit" : miss ? "miss" : "unknown";
}

export function elapsedMs(start?: number, finish?: number): number | null {
  if (start === undefined || finish === undefined || !Number.isFinite(start) || !Number.isFinite(finish) || finish < start) return null;
  return (finish - start) * 1000;
}

export function statistics(values: number[]) {
  if (values.length === 0 || values.some((value) => !Number.isFinite(value) || value < 0)) throw new Error("Invalid latency sample");
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  return {
    count,
    meanMs: sorted.reduce((total, value) => total + value, 0) / count,
    medianMs: (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2,
    minMs: sorted[0],
    maxMs: sorted.at(-1)!,
  };
}

export function csv(rows: Record<string, unknown>[]) {
  if (!rows.length) throw new Error("Cannot serialize an empty CSV table");
  const escape = (value: unknown) => {
    const text = value == null ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const keys = Object.keys(rows[0]);
  return [keys.join(","), ...rows.map((row) => keys.map((key) => escape(row[key])).join(","))].join("\n") + "\n";
}
