# Lab 04 — Micro-Frontends

Week 5 · Independently served local production builds · Five measured navigations per variant

Compare a React dashboard composed from three Module Federation remotes with an equivalent monolith. Both show Monitoring, Analytics and Alerts using the same seeded synthetic events, panels, service selector, acknowledgement state, styling and readiness logic.

## Standalone use

From this lab directory:

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
npm run benchmark
npm run summarize -- l04-20261224152933-0d818209
```

Node 24.15.0, npm 11.12.1, Vite 8.4.6, React 19.3.1, TypeScript 5.9.3, Module Federation Vite 1.26.2, Playwright 1.66.1 and Chrome 159.0.8154.58 were exercised locally. Use `CHROME_PATH` if Chrome is installed elsewhere. `npm test` and the benchmark each own and stop their five loopback processes. Keep manual servers stopped while running either command. `LAB04_PORT` changes the first port. Use the same value for builds, starts and tests because compiled remote addresses reflect it.

To inspect the demo, run each command in a separate terminal from `source/`:

| Command | Loopback URL |
| --- | --- |
| `npm start -- shell` | http://127.0.0.1:4310/ |
| `npm start -- monitoring` | http://127.0.0.1:4311/remoteEntry.js |
| `npm start -- analytics` | http://127.0.0.1:4312/remoteEntry.js |
| `npm start -- alerts` | http://127.0.0.1:4313/remoteEntry.js |
| `npm start -- monolith` | http://127.0.0.1:4314/ |

Each remote exports its React panel and revision from its own entry. In a demo, `npm run build -- analytics 1.0.1` builds Analytics alone. After a page reload, inspect the Analytics wrapper's `data-revision` in Chrome. The shell and other remotes keep the same builds. The browser test records before/after hashes, checks that the updated revision appears and restores the benchmark baseline bytes. For a manual demo, run the full build again before benchmarking to restore the default revision. The deliberate Analytics outage test validates the error state and two remaining panels.

The shell owns shared state. Each remote consumes typed `PanelProps` containing filtered telemetry, acknowledged IDs, an acknowledgement callback and a readiness callback. The monolith statically bundles the same panels. Both variants render the same first data, including an Analytics table with no external chart dependency. The input contract can accept a future gateway adapter. This experiment uses local independent deployments. Instructor expectations for online deployment remain pending. [Architecture](report/ARCHITECTURE.md) · [Federation production plugin](https://github.com/module-federation/vite)

## Evidence

The [protocol](results/PROTOCOL.md) defines the readiness marker, byte boundaries and run order. [Raw manifest](results/raw/l04-20261224152933-0d818209/run.json) · [Independent deployment evidence](results/raw/l04-20261224152933-0d818209/deployment.json) · [Asset inventory](results/processed/assets.csv) · [Run table](results/processed/navigation.csv) · [Initial request table](results/processed/initial-requests.csv) · [Summary](results/processed/build-load-comparison.csv) · [Plot](figures/mfe-size-and-load.svg)

All source and lockfiles are local to this lab. Exclude installed dependencies and generated builds from the submission. Keep the measured evidence. [Public GitHub source](https://github.com/moaz-siam/realtime-monitoring-coursework/tree/e337adba3e639c8ac068bfa0b042d85912e23d28/Lab%2004%20-%20Micro-Frontends). [Final report](report/Lab-04-Report.pdf) · [Demo notes](report/DEMO-NOTES.md)

[Final two-page PDF](report/Lab-04-Report.pdf)
