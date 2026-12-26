# Lab 07 — Real-Time Event-Driven Pipeline

Week 8 · Individual coursework

The standalone pipeline sends seeded synthetic telemetry through a real RabbitMQ fanout exchange and two separate durable queues. Independently started NestJS Analytics and Alerts workers commit a per-run journal, publish a persistent result, wait for its broker confirmation and then acknowledge the input. A separate NestJS gateway consumes the result queue and pushes paired results over native WebSocket to a React dashboard. [Architecture](report/ARCHITECTURE.md)

## Install and run

Use Node 24, npm, a local Docker daemon and Docker Compose, and Chrome. The measured setup used Node 24.15.0, npm 11.12.1, NestJS 12.7.6, amqplib 2.4.4, React 19.3.1, Vite 8.4.6, Playwright 1.66.1, Chrome 159 and RabbitMQ 4.4.2. The official broker image is pinned by tag and digest in `source/compose.yaml`. [RabbitMQ image](https://hub.docker.com/_/rabbitmq) · [Publisher confirmations and consumer acknowledgments](https://www.rabbitmq.com/docs/confirms)

From the lab folder:

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
docker --context default pull rabbitmq:4.4.2-management-alpine@sha256:6d46b6db6905068152b2930d3301ec7a8ab5ed4b287e2c8f57f23c86a338cd5a
npm run pilot
npm run benchmark:lab7
npm run summarize
```

The pilot runs a short, real consumer interruption and verifies the actual Chrome dashboard. The benchmark starts a uniquely named Compose project on the local Fedora daemon, spawns separate services, captures five sequential runs and removes its own project and data volume. It leaves the shared broker image available. Use `npm run demo` for a headed browser and one full recovery run outside the official dataset. Watch complete event count, current values and connection state at `http://127.0.0.1:4320/` while the demo is running. Stop the launcher with Ctrl+C for ordinary cleanup. In case the launcher was forcibly interrupted, inspect its recorded project ID and task-owned resources before cleanup.

Default ports are `5677` for AMQP, `15677` for management and `4320` for the browser. All bind to loopback. Set `L07_AMQP_PORT`, `L07_MANAGEMENT_PORT`, `L07_PORT` or `CHROME_PATH` if needed. The campaign uses disposable credentials in process environment. The recorded artifacts omit credentials. Keep raw results and the lockfile in the lab submission and exclude installed or generated output.

## Measurement and recovery

The [frozen run protocol](results/PROTOCOL.md) uses three baseline and two recovery runs, each with 60 measured seconds at 10 events/s and five warm-up seconds. The recovery controller stops Analytics at 20 s, checks that its RabbitMQ subscriber disappeared and restarts the same consumer against the same queue and journal at 40 s. Alerts keeps running. The receiver counts an event after Chrome sees one native WebSocket update containing both results. It measures before UI rendering.

The exact-ID reconciliation matches publish confirmations, journal records, consumer acknowledgments and gateway/browser receipts. A positive broker confirmation is distinct from processing or browser delivery. The test covers the graceful stop of one worker and local queue recovery. [Public GitHub source](https://github.com/moaz-siam/realtime-monitoring-coursework/tree/e337adba3e639c8ac068bfa0b042d85912e23d28/Lab%2007%20-%20Real-Time%20Event-Driven%20Pipeline).

## Verified campaign

Campaign `l07-20261224154436-0d153263` recorded 3,000 measured and 250 warm-up events. No measured confirmed ID was missing from either consumer or Chrome. The [performance table](results/processed/pipeline-summary.csv), [recovery timeline](figures/recovery-timeline.svg) and [reconciliation table](results/processed/id-reconciliation.csv) regenerate with `npm run summarize -- l07-20261224154436-0d153263`. [Raw campaign](results/raw/l07-20261224154436-0d153263/campaign.json) · [Final report](report/Lab-07-Report.pdf) · [Demo notes](report/DEMO-NOTES.md)

[Final two-page PDF](report/Lab-07-Report.pdf)
