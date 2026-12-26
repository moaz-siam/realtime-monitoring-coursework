# Lab 04 - Micro-Frontends

## Run the federation builds

Use Node.js 24, npm and Chrome. For tests, set `CHROME_PATH` when needed.

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
```

For a manual demo, run these commands from `source/` in separate terminals: `npm start -- shell`, `npm start -- monitoring`, `npm start -- analytics`, `npm start -- alerts`, and `npm start -- monolith`. These use loopback ports 4310 through 4314 in that order. Stop each with Ctrl+C. If you change `LAB04_PORT`, use the same value at build and runtime. Stop manual servers before tests or benchmarking.

Run `npm run benchmark` for a new local campaign and `npm run summarize -- <campaign-id>` for its saved data. The historical campaign and results are in the instructor ZIP.
