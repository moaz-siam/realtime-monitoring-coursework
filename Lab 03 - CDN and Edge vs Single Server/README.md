# Lab 03 - CDN and Edge vs Single Server

## Run the delivery comparison

Use Node.js 24, npm and Chrome. Playwright uses `/usr/bin/google-chrome` by default; set `CHROME_PATH` if needed.

```bash
cd source
npm ci --no-fund
npm run typecheck
npm run build
npm test
npm run pilot
npm run preflight -- --cdn-only
```

The [asset manifest](source/asset-manifest.json) pins Chart.js 4.5.1 and its checksum. The exact local asset and MIT license notices are in [source/assets](source/assets/). A fresh full comparison needs a separately authorized, reachable direct origin serving the exact same file. The old measurement endpoint was closed. Follow the [generic origin setup](source/ORIGIN-SETUP.md) and [measurement protocol](source/MEASUREMENT-PROTOCOL.md). Once the new origin is verified, run the benchmark from `source/` using the documented origin variables. Stop the temporary server with Ctrl+C.

Historical measurements require the corresponding instructor ZIP folder to run the summarizer. The pilot and CDN-only preflight do not require a direct origin.
