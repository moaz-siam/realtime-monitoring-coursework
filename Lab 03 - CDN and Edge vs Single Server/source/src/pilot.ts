import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { asset, assetDir, requireLocalAsset } from "./model.js";
import { launchChrome, openRecorder, verifyChartRendering } from "./browser.js";
import { json, pilotRoot } from "./campaign.js";

const body = await requireLocalAsset();
await mkdir(pilotRoot, { recursive: true });
const dir = await mkdtemp(fileURLToPath(new URL("local-only-", pilotRoot)), { encoding: "utf8" });
const local = createServer((request, response) => {
  const valid = request.url === `/${asset.filename}`;
  response.writeHead(valid ? 200 : 404, {
    "Content-Type": valid ? "application/javascript; charset=utf-8" : "text/plain; charset=utf-8",
    "Content-Length": valid ? body.length : 9,
    "Cache-Control": "no-store",
  });
  response.end(valid ? body : "Not found");
});
local.listen(0, "127.0.0.1");
await once(local, "listening");
const address = local.address();
assert.ok(address && typeof address !== "string");
let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
try {
  browser = await launchChrome();
  const { recorder, page, context } = await openRecorder(browser);
  const url = `http://127.0.0.1:${address.port}`;
  const observed = await recorder.load(`${url}/${asset.filename}`);
  const intentionalFailure = await recorder.load(`${url}/not-found.js`);
  await writeFile(`${dir}/pilot.json`, json({
    scenario: "LOCAL TOOLING PILOT ONLY", chrome: browser.version(), observed, intentionalFailure,
  }));
  assert.equal(observed.failureReason, null);
  assert.equal(observed.sha256, asset.sha256);
  assert.equal(observed.decodedBytes, asset.decodedBytes);
  assert.equal(observed.browserCacheHit, false);
  assert.ok(observed.durationMs !== null && observed.durationMs >= 0);
  assert.equal(intentionalFailure.statusCode, 404);
  assert.ok(intentionalFailure.failureReason);
  const rendering = await verifyChartRendering(page, fileURLToPath(new URL(asset.filename, assetDir)));
  await writeFile(`${dir}/render-smoke.json`, json(rendering));
  await context.close();
  console.log("Local Chrome/CDP identity, 404 retention and Chart.js rendering validated:", dir);
} catch (error) {
  await writeFile(`${dir}/error.txt`, `${String(error)}\n`);
  throw error;
} finally {
  await browser?.close();
  await new Promise<void>((resolve) => local.close(() => resolve()));
}
