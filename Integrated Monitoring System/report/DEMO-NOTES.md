# Relay demonstration

1. **Startup, 1 minute.** From this project’s `source/` directory, run npm ci, npm run build and npm start. Open [the dashboard](http://127.0.0.1:4370). The status command npm run status prints actual queue-ready counts, consumer counts and cursor. The terminal command quit stops this project.
2. **One event and three transports, 1 minute.** Match an event ID in Monitoring to the Analytics latest-event label and to Alerts when the event triggers a rule. Change WebSocket to REST polling, then SSE and back to WebSocket. Open Network to show the different connections and compare cursors. Shell navigation and filters use one stream.
3. **CDN and remotes, 1 minute.** Show the Chart.js script request and three remoteEntry.js requests on separate ports. Explain that CDN bytes run the chart. The local asset has the same hash and covers a CDN failure. Use the saved Analytics-only revision proof for redeployment.
4. **Worker recovery, 1 minute.** In the Relay terminal enter stop analytics. Watch its ready queue rise and Alerts remain active. Enter start analytics, then watch the backlog and pending joins drain. Paired updates can pause when one worker is absent.
5. **Snapshot recovery, 1–2 minutes.** Open System Health and expand Experiment controls. Select **Delay → HTTP 503 → recovery**, refresh, and read the three outcomes. Select **All attempts return HTTP 503** and refresh to show stale data while the stream stays connected. Switch the profile to Healthy. Put the loaded Chrome page Offline, refresh, and inspect the original cache timestamp. For the empty case, clear relay.snapshot.v1.last-success in Application → Local Storage while keeping the page open. Restore online and refresh if needed.
6. **Architecture and evaluation, 1 minute.** Explain the five scopes on the [diagram](../figures/architecture.svg). The telemetry values are simulated. Browser requests and queue observations are actual. Durable messages and worker journals support the orderly interruption tested. Show the measured 5, 10 and 24.82 windowed receipts/s at offered rates 5, 10 and 25. At 25 events/s, 32 IDs arrived during drain and the per-run p95 ranged from 47 to 695 ms. Both worker stops gave zero Chrome receipts while Analytics was absent, then recovered all 199 affected IDs in each run. [Formal report](Integration-Report.pdf)

For a clean restart, quit and wait for cleanup before starting again. The default producer sends at 10 events/s for six minutes. Use the worker commands while production continues. Confirm the live assessment slot with the instructor.

## Discussion questions

- When does polling trade latency for recurring HTTP requests? How do SSE and WebSocket keep a push connection open?
- How does CDN delivery affect chart startup, and why are these transport measurements scoped to the event stream?
- What cost do separate federation assets add? Which artifact digests stayed unchanged when Analytics was replaced?
- Why do the workers confirm results before acknowledging inputs? What recovery properties does an orderly restart show?
- Why can a connected WebSocket coexist with a stale snapshot? When do backoff and retries help?
- Why are latency, within-window throughput, and completion through drain different measures? What explains the uncertainty at the top tested rate?


## Alternate chart demonstration

In the loaded demo, use Chrome DevTools request blocking for the pinned jsDelivr script only, then reload the console online. Confirm that the Analytics chart still renders, the source shows **Local fallback**, and localhost service requests are reachable. Unblock the script before restarting the live demonstration. This test does not require a direct origin server. [Final evaluation report](Integration-Report.pdf)
