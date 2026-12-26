# Lab 08 — Timeouts, Retries, and Fallback

**Week 10 · Measured and ready for review.**

This lab compares ordinary browser fetch with timeouts, bounded retries and a last-success fallback. React calls a real NestJS `GET /api/snapshot` on loopback. The telemetry and injected faults are synthetic. Chrome's requests, timeouts and offline failures are measured.

## Run locally

The measured environment was Fedora 44, Node 24.15.0, npm 11.12.1 and Google Chrome 159.0.8154.58. The lockfile pins NestJS 12.7.6, React 19.3.1, TypeScript 5.9.3, Vite 8.4.6 and Playwright 1.66.1. Keep installed Chrome available for Playwright's `chrome` channel.

```bash
cd source
npm ci
npm run typecheck
npm run build
npm test
npm start
```

Open [the local dashboard](http://127.0.0.1:4338). Use `LAB08_PORT` to choose a different free port. Stop the server with Ctrl+C. Normal mode serves synthetic snapshots on demand. For the labelled fault demonstration, start with `ENABLE_FAULT_FIXTURE=1 npm start`, then open [the controlled fixture dashboard](http://127.0.0.1:4338/?fixture=1). A page visit starts at fixture position 1, a delayed response. Select a fetch mode and click **Refresh snapshot**. For a paired manual demonstration, reload the dashboard between modes to return to the same position.

### Benchmark and regenerate

Run from `source/` after the production build. These commands start their own loopback server on a free port and close it and Chrome on completion.

```bash
npm run pilot
npm run benchmark:lab8
npm run summarize -- l08-20261226075615-5f85ddf4
```

Each campaign writes to a unique raw directory. The benchmark generates per-logical and per-attempt CSVs for that campaign and updates the comparison CSV, Offline CSV and SVG. Pass the new campaign ID to summarize its results. The retained PNG is a rendering of the recorded campaign SVG. With ImageMagick available, run `magick -background white -font DejaVu-Sans ../figures/request-outcomes.svg -strip ../figures/request-outcomes.png` from `source/`.

## Frozen protocol

[Measurement freeze](report/MEASUREMENT-FREEZE.md) · [Actual schedule](results/raw/l08-20261226075615-5f85ddf4/fault-schedule.json)

- Run 20 requests without protection followed by 20 with protection, one at a time with a 250 ms gap. Each condition starts an empty Chrome context and seeds one successful snapshot via a separate real GET.
- Seed 202608 selects three initial HTTP 503s and three initial 1,500 ms delays at the same logical request positions in both conditions. A connected delayed request returns HTTP 200. Additional attempts use independently keyed fixture draws at a 30% injected-fault probability.
- The protected client uses a fresh AbortController per attempt and a 1,000 ms timeout through body reading and validation. It has at most three retries after the initial GET, with 100/200/400 ms backoff. Baseline uses one plain GET. The 10 s external watchdog had zero events.
- A fresh, validated response can update the last-success record in localStorage. On protected failure, a valid record displays its original timestamp and a stale marker. An empty or invalid record displays unavailable. The baseline never shows cached fallback. `contracts/snapshot.ts` specifies the version, snapshot ID, UTC timestamp, stream ID, cursor and per-source metrics. `frontend/client.ts` exports the reusable GET adapter and accepts an endpoint parameter.

## Measured results

| Mode | Logical | Fresh | No fresh result | Stale | Unavailable | Attempts | Retries | Aborts | Mean / median (ms) | Observed faults |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Without protection | 20 | 17 | 3 | 0 | 3 | 20 | 0 | 0 | 268.48 / 45.90 | 6/20 (30.00%) |
| With protection | 20 | 20 | 0 | 0 | 0 | 27 | 7 | 3 | 232.69 / 47.55 | 7/27 (25.93%) |

The baseline’s three delayed HTTP 200s count as fresh. With protection, Chrome aborted all three matching delayed attempts and the server observed disconnect and cancelled the work. Retries supplied all six affected logical requests with fresh data, at the cost of seven extra GETs. No delayed HTTP 200 arrived from the server after an observed abort. Stale and unavailable are breakdowns of failures. Mean time was lower in this case, while the median rose slightly.

[Comparison CSV](results/processed/reliability-comparison.csv) · [Figure](figures/request-outcomes.png) · [Logical CSV](results/raw/l08-20261226075615-5f85ddf4/logical.csv) · [Attempt CSV](results/raw/l08-20261226075615-5f85ddf4/attempts.csv) · [Server logs](results/raw/l08-20261226075615-5f85ddf4/server-attempts.jsonl) · [CDP records](results/raw/l08-20261226075615-5f85ddf4/network.jsonl)

### Chrome Offline

On an already-loaded page, obtain a fresh snapshot, open Chrome DevTools **Network**, select **Offline** and click **Refresh snapshot** with protection enabled. Switch back online and refresh to obtain fresh data. Repeat on another loaded browser context with empty localStorage for the unavailable state. The supplied evidence was collected through Chrome CDP `Network.emulateNetworkConditions`. Both Offline cases exhausted four attempts with `ERR_INTERNET_DISCONNECTED` and no server traffic. The seeded case retained the same exact cache record. The empty case showed no snapshot. After restoring online, the seeded case obtained a new snapshot in one attempt.

[Stale screenshot](results/raw/l08-20261226075615-5f85ddf4/offline-seeded.png) · [Empty-cache screenshot](results/raw/l08-20261226075615-5f85ddf4/offline-empty.png) · [Recovery screenshot](results/raw/l08-20261226075615-5f85ddf4/online-recovery.png) · [Offline logs](results/raw/l08-20261226075615-5f85ddf4/offline-transitions.jsonl) · [Offline CSV](results/processed/offline-summary.csv)

These results describe one fixed loopback experiment in one Chrome version. Recorded logical completion includes response handling, retries and terminal DOM commit. The live dashboard shows the fetch-and-retry duration, which ends immediately before that commit. CDN, WAN, server contention and paint timing were outside the measurement. Offline emulation covered an already-loaded page. The synthetic fixture does not estimate production fault probabilities.

[Final report](report/Lab-08-Report.pdf) · [Demo and discussion notes](report/DEMO-NOTES.md). [Public GitHub source](https://github.com/moaz-siam/realtime-monitoring-coursework/tree/e337adba3e639c8ac068bfa0b042d85912e23d28/Lab%2008%20-%20Timeouts%2C%20Retries%2C%20and%20Fallback).

[Final two-page PDF](report/Lab-08-Report.pdf)
