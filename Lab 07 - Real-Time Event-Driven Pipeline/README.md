# Lab 07 - Real-Time Event-Driven Pipeline

## Run the brokered pipeline

Use Node.js 24, npm, Chrome, Docker Engine and Docker Compose. Install the digest-pinned RabbitMQ 4.4.2 image declared in [compose.yaml](source/compose.yaml). Run against a local Docker daemon.

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
npm run pilot
```

Use `npm run demo` for a headed browser demonstration or `npm run benchmark:lab7` for a local measurement. Default loopback ports are 4320 for the dashboard, 5677 for AMQP and 15677 for management. Use Ctrl+C for normal launcher cleanup. Each exercise owns its run-specific Compose resources and leaves the image available. Use `npm run summarize` with locally collected results or from the corresponding instructor ZIP with the historical campaign.
