import assert from "node:assert/strict";
import { test } from "node:test";
import { asset, cacheLabel, csv, elapsedMs, matchesAsset, requireLocalAsset, selectedHeaders, statistics } from "../dist/model.js";
import { validateOriginUrl } from "../dist/campaign.js";
import { validateTrials } from "../dist/summary.js";

test("official canonical file matches pinned decoded bytes and hash", async () => {
  const bytes = await requireLocalAsset();
  assert.equal(bytes.length, asset.decodedBytes);
  assert.equal(matchesAsset(Buffer.concat([bytes, Buffer.from(" ") ])), false);
});
test("synthetic header cases keep missing, explicit miss and contradictory values distinct", () => {
  assert.equal(cacheLabel(selectedHeaders({ Age: 360 })), "unknown");
  assert.equal(cacheLabel(selectedHeaders({ "CF-Cache-Status": "DYNAMIC" })), "unknown");
  assert.equal(cacheLabel(selectedHeaders({ "X-Cache": "TCP_MISS" })), "miss");
  assert.equal(cacheLabel(selectedHeaders({ "X-Cache": "HIT, MISS" })), "mixed");
  assert.equal(cacheLabel(selectedHeaders({ "X-Cache": "MISSISSIPPI" })), "unknown");
  assert.equal(cacheLabel(selectedHeaders({ "CF-Cache-Status": "HIT" })), "hit");
});
test("synthetic CDP timestamps and summary statistics use matched event bounds", () => {
  assert.ok(Math.abs(elapsedMs(5, 5.025) - 25) < 1e-8);
  assert.equal(elapsedMs(5, 4), null);
  assert.deepEqual(statistics([9, 2, 3, 8]), { count: 4, meanMs: 5.5, medianMs: 5.5, minMs: 2, maxMs: 9 });
  assert.equal(csv([{ headers: "HIT, MISS", unknown: null }]), 'headers,unknown\n"HIT, MISS",\n');
});
test("origin validation rejects localhost, private IP, CDN and tokenized URLs without connecting", () => {
  for (const url of [
    "http://127.0.0.1/chart.umd.min.js", "http://[::1]/chart.umd.min.js", "http://10.0.0.1/chart.umd.min.js",
    "https://origin.example/chart.umd.min.js?secret=no", asset.cdnUrl,
  ]) assert.throws(() => validateOriginUrl(url));
  assert.equal(validateOriginUrl("https://origin.example/chart.umd.min.js"), "https://origin.example/chart.umd.min.js");
});
test("synthetic trial policy retains failure but requires 10 accepted loads per source in order", () => {
  const mock = Array.from({ length: 20 }, (_, i) => ({
    stage: "measured", source: i % 2 ? "origin" : "cdn", pairIndex: Math.floor(i / 2) + 1, attempt: 1,
    browserCacheHit: false, browserCacheDisabled: true, sha256: asset.sha256, decodedBytes: asset.decodedBytes, durationMs: 5,
  }));
  assert.equal(validateTrials([{ ...mock[0], failureReason: "synthetic timeout" }, ...mock]).length, 20);
  assert.throws(() => validateTrials(mock.slice(1)));
  assert.throws(() => validateTrials([{ ...mock[0], browserCacheHit: true }, ...mock.slice(1)]));
});
