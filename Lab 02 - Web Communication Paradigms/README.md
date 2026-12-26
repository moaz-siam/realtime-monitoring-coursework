# Lab 02 — Web Communication Paradigms

Week 3 · Implemented and measured · Pending student review

Compare REST polling, Server-Sent Events and native WebSocket using one live-update service and the same synthetic infrastructure telemetry. The React dashboard uses actual browser transports and labels the input as synthetic. The measured outcome is real browser receipt time.

## Prerequisites and run

The pinned environment uses Node.js 24, npm, and Chrome. The verified machine used Node 24.15.0, npm 11.12.1, Chrome 159.0.8154.58, NestJS 12.7.6, React 19.3.1, TypeScript 5.9.3, Vite 8.4.6 and Playwright 1.66.1. Set `CHROME_PATH` for tests and measurement if Chrome is installed at a different executable path.

From this lab folder:

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
npm start
```

Open [the local dashboard](http://127.0.0.1:4300/) while the server is running. It binds only to loopback. If port 4300 is occupied, use `PORT=4301 npm start` and open the matching local address. Select REST polling, Server-Sent Events or WebSocket and watch the connection state, event count and service metrics. Stop the server with Ctrl+C before measuring.

## Design

NestJS owns the seeded telemetry fixture and bounded cursor history. REST `GET /api/updates` retrieves unseen updates in order, so a poll can be empty or batched. SSE `GET /api/updates/sse` writes actual event-stream messages. Native WebSocket `/api/updates/ws` uses a NestJS `WsAdapter` to send the same canonical update envelope. All paths use the typed event contract with `streamId`, cursor and underlying `TelemetryEvent` identity. In the browser, changing the selection cleans up the previous client, preserves the cursor and changes the actual connection. A stream identity change forces cursor resynchronization.

`source/backend/` implements the NestJS service and adapters, `source/frontend/` implements the React dashboard, and `source/contracts/` owns the shared TypeScript contract. Integration can reuse this update envelope and the cursor behavior with a different producer. This standalone copy has one direct fixture source and requires no external service.

## Benchmark and reproduction

```bash
npm run benchmark:lab2
npm run summarize
```

The harness starts its own loopback server and Chrome, runs the three conditions in rotated order with three 60 s measured runs each, and closes both. Leave the terminal active for approximately eleven minutes. The detailed parameters and validity rules are in the [declared protocol](results/PROTOCOL-L02.md). Captures are written to new campaign directories. An interrupted campaign remains available for inspection. `npm run summarize` reads the latest complete campaign and regenerates all derived evidence without restarting the server.

- `results/raw/<campaign>/<runId>/` contains the run manifest, actual producer events, actual browser receipts, transport write/lifecycle logs, selected Chrome DevTools Protocol records and browser notes. The campaign manifest records the source fingerprint, order, build and tool versions.
- [Per-run results](results/processed/per-run.csv) and [transport summary](results/processed/transport-comparison.csv) contain latency, counts and bandwidth measurements. [Reconciliation](results/processed/reconciliation.json) links every measured run to observed ID matching and browser evidence.
- [Comparison figure](figures/transport-comparison.svg), [Final report](report/Lab-02-Report.pdf) and [demo and discussion notes](report/DEMO-NOTES.md) summarize the findings.

The reported complete campaign is [l02-20261224133647-d16cb4fe](results/raw/l02-20261224133647-d16cb4fe/campaign.json). All 180 events per transport arrived within the defined observation window. [Campaign notes](results/CAMPAIGN-NOTES.md) explain the excluded incomplete attempts.

The latency boundary is producer emission to browser receipt, before UI rendering. The headline bandwidth metric measures downstream application bytes from actual serialization, including SSE event framing. The companion JSON scope excludes the SSE framing. Chrome CDP adds protocol-specific observations. Neither scope measures complete uniform wire bandwidth. HTTP requests and Upgrade requests are counted separately from persistent SSE/WS application sessions. Polling may reuse an underlying TCP connection. This loopback experiment does not establish internet or mobile performance.

## Submission

The standalone source and lockfile are in this folder. Exclude installed dependencies and production build output from the archive. Keep raw and derived evidence. [Public GitHub source](https://github.com/moaz-siam/realtime-monitoring-coursework/tree/e337adba3e639c8ac068bfa0b042d85912e23d28/Lab%2002%20-%20Web%20Communication%20Paradigms) · [Repository links](../Repository-Links.md).

References consulted: [NestJS WebSocket adapters](https://github.com/nestjs/docs.nestjs.com/blob/master/content/websockets/adapter.md), [Vite build and prerequisites](https://vite.dev/guide/), [Playwright CDP sessions](https://playwright.dev/docs/api/class-cdpsession).

[Final two-page PDF](report/Lab-02-Report.pdf)
