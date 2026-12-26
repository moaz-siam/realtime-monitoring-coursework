# Relay — Monitoring Console

[Public GitHub source](https://github.com/moaz-siam/realtime-monitoring-coursework/tree/e337adba3e639c8ac068bfa0b042d85912e23d28/Integration%20Bonus%20-%20Relay) · [Repository links](../Repository-Links.md).

Integration bonus for Real-Time Distributed Monitoring & Analytics Platform. **TASK-008 functional verification complete.** The console displays simulated service telemetry from one real event pipeline. Formal latency, throughput and recovery results are ready for review. The live assessment remains pending.

## Run on Fedora

Start the following commands at the extracted coursework root. If you are already in this integration folder, use `cd source`.

Prerequisites are Node.js 24, npm, Google Chrome for automation, and a local Docker Engine with Compose. Tested on Fedora 44 with Node.js 24.15.0, Docker Compose 5.8.1 and Chrome 159.0.8154.58. The lockfile uses NestJS 12.7.6, React 19.3.1, TypeScript 5.9.3, Vite 8.4.6, Module Federation Vite 1.26.2, amqplib 2.4.4 and Playwright 1.66.1. The launcher expects the digest-pinned RabbitMQ 4.4.2 management image in Compose to be available locally. Load the pinned image into the local Docker image store if absent, then rerun setup.

```bash
cd "Integration Bonus - Relay/source"
npm ci
npm run typecheck
npm run build
npm test
npm start
```

Open [Relay](http://127.0.0.1:4370/). An Internet connection lets the chart load the pinned CDN asset. The identical local file and its licenses are in `apps/shell/public/vendor/`. The dashboard shows the source actually used.

- Use `status`, `stop analytics`, `start analytics` and `quit` in the launcher terminal. A separate terminal can run `npm run status`. Ctrl+C also requests shutdown.
- The shell and gateway use port 4370. Monitoring, Analytics and Alerts use 4371, 4372 and 4373. AMQP and management use 5688 and 15688. All listen on loopback. Set `RELAY_PORT` to an alternate base before **both** build and startup. `RELAY_AMQP_PORT` and `RELAY_MANAGEMENT_PORT` can change the broker bindings. Use the same base for status checks.
- `RELAY_RATE` accepts 5, 10 or 25. The demo defaults to 10 events/s for 3,600 events. `RELAY_COUNT` controls the bounded event total. The producer stops after the configured count. Worker interruption must occur while the producer is still running.
- `node scripts/build.mjs analytics 1.0.1` builds just Analytics. Use the corresponding module name for the other remote builds. The smoke script stages its change, verifies the served artifact in Chrome, and restores the baseline.

If startup fails, inspect the newest `results/raw/<run-id>/startup-failure.json` and scoped role logs. The launcher preflights ports, checks the local Docker socket and verifies a RabbitMQ management response and AMQP handshake before launching any application processes. It uses a dedicated ephemeral cookie and password, generated at launch, and a per-run durable volume. Cleanup stops only owned processes and removes that Compose project and volume.

## Reproduce functional verification

From the `source/` directory in this integration folder, after building:

```bash
npm run smoke
node scripts/summarize-smoke.mjs relay-smoke-1798273578755-7ff107e1
```

Use the new run ID from the smoke output when regenerating a new summary. The smoke tests one joined event in all three panels, all transports, the actual CDN and forced local fallback, independent Analytics revision, orderly worker recovery, snapshot failure and Offline, keyboard interaction and narrow viewports. It writes a separate directory per run and checks local shutdown.

| Concept | Functional evidence from one integrated stack |
| --- | --- |
| Lab 07 pipeline | 320 confirmed IDs matched Analytics, Alerts, gateway, Chrome receipts and React commits. Analytics queue reached 14 ready while the process was absent. Alerts journaled all 15 events confirmed during the absence, and Analytics later handled all 15. |
| Lab 02 transports | REST → SSE → WebSocket advanced the same cursor through 18 → 23 → 25 → 26 with exclusive subscriptions verified at the gateway. |
| Lab 04 remotes | Three independent remote entries loaded. Analytics changed to 1.0.1 while the other three builds kept their digests. With Analytics absent, two remotes remained usable. |
| Lab 03 CDN | Chrome observed the pinned asset through HTTP/2 with HTTP 200, decoded size 208,522 and the matching SHA-256. Chart.js rendered the live Analytics series. A separate CDN-only block exercised the byte-identical local source. |
| Lab 08 recovery | A real abort, HTTP 503 and HTTP 200 demonstrated recovery. Four 503 responses preserved the last successful snapshot while the stream remained connected. Chrome Offline preserved the seeded snapshot, showed unavailable with empty storage and recovered on reconnect. |

[Functional summary and evidence hashes](results/processed/smoke-summary.json) · [Main smoke logs](results/raw/relay-smoke-1798273578755-7ff107e1/smoke.json) · [Independent clean-folder verification](results/processed/independent-final-validation.json)

[Desktop](results/raw/relay-smoke-1798273578755-7ff107e1/desktop-1440.png) · [Mobile](results/raw/relay-smoke-1798273578755-7ff107e1/viewport-390.png) · [Analytics stopped](results/raw/relay-smoke-1798273578755-7ff107e1/analytics-degraded.png) · [Offline with a stale snapshot](results/raw/relay-smoke-1798273578755-7ff107e1/snapshot-stale-offline.png) · [Offline without a cache](results/raw/relay-smoke-1798273578755-7ff107e1/snapshot-empty-offline.png)

[Architecture](report/ARCHITECTURE.md) · [Demo sequence](report/DEMO-NOTES.md) · [Reuse and limitations](report/REUSE-NOTES.md) · [TASK-009 evaluation protocol](report/TASK-009-MEASUREMENT-NOTES.md)

These functional checks describe an orderly local worker interruption and loaded-page Offline emulation. Artifact replacement is independent local deployment. The earlier Lab 03 origin comparison and the other four lab submissions retain their own scope and evidence.

## Formal TASK-009 results

The fixed one-client campaign completed nine nominal and two recovery runs. See the [Final integration report](report/Integration-Report.pdf), [frozen measurement definitions and commands](report/TASK-009-MEASUREMENT-NOTES.md), [run index](results/processed/task009-run-index.csv) and [verification and artifact hashes](results/processed/task009-verification.json).

[Final integration PDF](report/Integration-Report.pdf)
