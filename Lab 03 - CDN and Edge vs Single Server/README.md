# Lab 03 — CDN and Edge vs Single Server

Week 4 · 20 measured loads collected · Final report available

Compare delivery of the exact pinned Chart.js 4.5.1 UMD minified file from jsDelivr and a genuine authorized single origin. The academic run requires ten valid Chrome DevTools loads per source, recorded cache headers, and ping or traceroute evidence. The tool captures actual Chrome CDP Network events and measures the individual request. The final report includes the measured results and stale-cache discussion.

## Independent local setup

From this lab folder, on Node.js 24 with Chrome already installed:

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
npm run pilot
npm run preflight -- --cdn-only
```

Playwright uses `/usr/bin/google-chrome` by default. Set `CHROME_PATH` for another compatible installed Chrome binary. The local pilot verifies the pinned file, preserves an intentional 404, and separately renders a sample chart from the canonical file. The CDN-only preflight verifies the actual Chrome download and checksum. Both write under `results/pilots/` and are outside the academic comparison.

The [asset manifest](source/asset-manifest.json) pins the URL, version, 208,522 decoded bytes and SHA-256. The identical local copy and both MIT notices are under `source/assets/`. The [execution protocol](source/MEASUREMENT-PROTOCOL.md) defines the alternating order, replacements, caching policy, timing boundary and manual DevTools procedure.

## Gate B — after confirmation of direct public ingress

Follow the [temporary origin guide](source/ORIGIN-SETUP.md). The experiment currently needs a provider-approved public direct HTTP(S) route into a disposable VM, plus authorization confirmed by the student. The standard sign-in-bound Kube Labs app link is insufficient evidence of direct public ingress.

Run from `source/` after explicit confirmation and reserve enough VM time:

```bash
export ORIGIN_URL='<authorized reachable URL ending in /chart.umd.min.js>'
export ORIGIN_ROUTE_NOTE='<non-secret description of the provider-supported direct public address and port>'
export ORIGIN_CONFIRMED=1
npm run preflight  # optional standalone Gate B check; the benchmark repeats the checks
npm run benchmark
npm run summarize -- '<completed campaign ID printed by the benchmark>'
```

The benchmark records one setup GET per source, then interleaves ten valid loads each and captures bounded network probes. It stores run metadata, raw attempts, CDP events, actual headers and probe logs under `results/raw/<runId>/`. The summarizer requires a complete 20-load campaign and emits two CSV tables and the SVG plot. After expiry, the original URL remains historical. Recreate the authorized endpoint using the same asset and commands for a future rerun.

The final English report is available below. [Public GitHub source](https://github.com/moaz-siam/realtime-monitoring-coursework/tree/e337adba3e639c8ac068bfa0b042d85912e23d28/Lab%2003%20-%20CDN%20and%20Edge%20vs%20Single%20Server). Final submission is due at 00:00 at the start of Sunday, 27 December 2026. Verify the portal time zone and target Saturday at 22:00 local time.


## Measured campaign

The campaign ran from Fedora on 24 December 2026. The temporary direct origin delivered the same pinned bytes and was stopped after the experiment. Rebuild the results with `npm run summarize -- l03-20261224151847-c76f4c81` from `source/`. A new campaign needs a currently authorized origin.

[Raw campaign](results/raw/l03-20261224151847-c76f4c81/run.json) · [Per-pair data](results/processed/delivery-comparison.csv) · [Summary](results/processed/summary.csv) · [Plot](figures/load-time-by-source.svg) · [Final report](report/Lab-03-Report.pdf) · [Demo notes](report/DEMO-NOTES.md)

[Final two-page PDF](report/Lab-03-Report.pdf)
