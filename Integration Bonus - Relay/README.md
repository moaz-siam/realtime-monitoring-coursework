# Integration Bonus - Relay

## Run Relay locally

Use Node.js 24, npm, Chrome and local Docker Engine with Compose. The [Compose configuration](source/compose.yaml) pins a RabbitMQ 4.4.2 management image, which must be available to the local daemon. The pinned Chart.js asset has a byte-identical fallback with license notices under [source/apps/shell/public/vendor](source/apps/shell/public/vendor/).

```bash
cd source
npm ci
npm run typecheck
npm run build
npm test
npm start
```

Open http://127.0.0.1:4370/. The three local federation entries use 4371–4373, with AMQP on 5688 and broker management on 15688, all on loopback. Use `status` for runtime state and `quit` for ordinary cleanup. To change the base port, set `RELAY_PORT` before both build and start.

Run `npm run smoke` for a new local functional verification. The executable [analysis](analysis/) reads the corresponding raw data from the instructor ZIP or a new authorized local campaign. The formal evaluation and report are supplied separately.
