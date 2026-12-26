# Lab 02 - Web Communication Paradigms

## Run on loopback

Use Node.js 24, npm and Chrome. If needed, set `CHROME_PATH` to your Chrome executable.

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
npm start
```

Open the dashboard at http://127.0.0.1:4300/ and select REST polling, SSE or native WebSocket. Stop with Ctrl+C. Set `PORT` if the default port is busy.

For a new local campaign run `npm run benchmark:lab2` after stopping the demo, then `npm run summarize`. The benchmark starts and stops its own server and Chrome. To summarize the historical campaign, use the matching instructor ZIP folder and its run instructions.
