# Lab 08 - Timeouts, Retries, and Fallback

## Run the protected snapshot client

Use Node.js 24, npm and Chrome.

```bash
cd source
npm ci
npm run typecheck
npm run build
npm test
npm start
```

Open http://127.0.0.1:4338/. Stop with Ctrl+C or set `LAB08_PORT` for a different free loopback port. For controlled faults use `ENABLE_FAULT_FIXTURE=1 npm start` and add `?fixture=1` to the local dashboard URL. To try the offline case, keep the page open, fetch a snapshot, set Chrome DevTools to Offline, and refresh the snapshot. Restore network access for a fresh request.

Run a new campaign with `npm run benchmark:lab8` or use the instructor ZIP data for historical results. Pass the resulting campaign ID to `npm run summarize -- <campaign-id>`.
