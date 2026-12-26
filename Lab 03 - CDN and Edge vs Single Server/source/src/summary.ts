import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { rawRoot, trialRow, type Trial } from "./campaign.js";
import { asset, csv, policy, statistics } from "./model.js";

export function validateTrials(trials: Trial[]) {
  const valid = trials.filter((trial) => trial.stage === "measured" && !trial.failureReason);
  assert.equal(valid.length, 20, "Exactly 20 valid measured loads are required");
  for (const [index, trial] of valid.entries()) {
    assert.equal(trial.source, index % 2 === 0 ? "cdn" : "origin");
    assert.equal(trial.pairIndex, Math.floor(index / 2) + 1);
    assert.ok(trial.attempt >= 1 && trial.attempt <= policy.attemptsPerSlot);
    assert.equal(trial.browserCacheHit, false);
    assert.equal(trial.browserCacheDisabled, true);
    assert.equal(trial.sha256, asset.sha256);
    assert.equal(trial.decodedBytes, asset.decodedBytes);
    assert.ok(trial.durationMs !== null && Number.isFinite(trial.durationMs) && trial.durationMs >= 0);
  }
  return valid;
}

function chart(trials: Trial[]) {
  const scale = Math.max(1, ...trials.map((trial) => trial.durationMs!));
  const rows = ["cdn", "origin"].map((source, index) => {
    const y = 105 + index * 75;
    const values = trials.filter((trial) => trial.source === source).map((trial) => trial.durationMs!);
    const dots = values.map((value, sample) => `<circle cx="${140 + 440 * value / scale}" cy="${y - 4 + (sample % 4) * 5}" r="4" fill="${index ? "#276942" : "#1b60a4"}" opacity=".82"/>`).join("");
    const middle = statistics(values).medianMs;
    return `<text x="28" y="${y + 4}">${source === "cdn" ? "CDN" : "Single origin"}</text>${dots}<text x="140" y="${y + 32}" font-size="13">Median ${middle.toFixed(2)} ms · n=10</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="282" viewBox="0 0 680 282" role="img" aria-labelledby="title desc">
<title id="title">CDN versus single-origin file load duration</title><desc id="desc">Twenty Chrome DevTools observations, ten per source. Horizontal position represents milliseconds.</desc>
<rect width="680" height="282" fill="#f4f7fc" rx="12"/>
<g fill="#152c44" font-family="system-ui,sans-serif"><text x="28" y="44" font-size="22" font-weight="bold">Chart.js file load duration</text>
<path d="M140 217H580" stroke="#53677b"/>${rows}
<text x="140" y="242" font-size="13">0 ms</text><text x="580" y="242" font-size="13" text-anchor="end">${scale.toFixed(2)} ms</text>
<text x="28" y="268" font-size="12">Matched Chrome request start to loadingFinished. Browser cache disabled.</text></g></svg>\n`;
}

export async function summarize(runId: string) {
  if (!/^l03-\d{14}-[a-f0-9]{8}$/.test(runId)) throw new Error("Provide a complete raw campaign ID");
  const dir = new URL(`${runId}/`, rawRoot);
  const manifest = JSON.parse(await readFile(new URL("run.json", dir), "utf8"));
  assert.equal(manifest.status, "complete");
  assert.equal(manifest.mode, "benchmark");
  const trials = (await readFile(new URL("trials.jsonl", dir), "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Trial);
  const measured = validateTrials(trials);
  const summary = (["cdn", "origin"] as const).map((source) => {
    const observations = measured.filter((trial) => trial.source === source);
    const labels = observations.map((trial) => trial.cacheInterpretation);
    return {
      source, ...statistics(observations.map((trial) => trial.durationMs!)),
      hit: labels.filter((value) => value === "hit").length, miss: labels.filter((value) => value === "miss").length,
      mixed: labels.filter((value) => value === "mixed").length, unknown: labels.filter((value) => value === "unknown").length,
      failures: trials.filter((trial) => trial.stage === "measured" && trial.source === source && trial.failureReason).length,
    };
  });
  const output = new URL("../../results/processed/", import.meta.url);
  const figures = new URL("../../figures/", import.meta.url);
  await mkdir(output, { recursive: true });
  await mkdir(figures, { recursive: true });
  await writeFile(new URL("delivery-comparison.csv", output), csv(measured.map(trialRow)));
  await writeFile(new URL("summary.csv", output), csv(summary));
  await writeFile(new URL("load-time-by-source.svg", figures), chart(measured));
  console.table(summary);
}
