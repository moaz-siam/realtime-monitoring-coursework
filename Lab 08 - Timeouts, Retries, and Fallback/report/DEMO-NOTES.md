# Lab 08 demonstration and discussion

1. Build in `source/`, start with `ENABLE_FAULT_FIXTURE=1 npm start` and open `http://127.0.0.1:4338/?fixture=1`. Open the Network panel and show the local GET endpoint and JSON snapshot contract. On a clean page, position 1 is a planned delay. Select **Without protection** and refresh. The browser can accept the delayed HTTP 200.
2. Reload the page to reset the demonstration to position 1. Select **With protection** and refresh. The first attempt reaches its timeout, the next receives the planned 503, and the third obtains a fresh snapshot in the recorded fixture. Point to the separate attempt IDs in the [attempt CSV](../results/raw/l08-20261226075615-5f85ddf4/attempts.csv) and the disconnect record in the [server log](../results/raw/l08-20261226075615-5f85ddf4/server-attempts.jsonl).
3. Keep the successful page loaded. Select **Offline** in DevTools and refresh with protection. Show the stale badge, attempt failures, unchanged snapshot ID and original timestamp. Clear `lab08.last-success.v1` in Application → Local Storage while the page stays loaded, then refresh again to show the unavailable case. In the recorded experiment the empty case used a separate browser context. Restore online and refresh. [Offline transition evidence](../results/raw/l08-20261226075615-5f85ddf4/offline-transitions.jsonl)
4. Open the [comparison table](../results/processed/reliability-comparison.csv). Explain the distinction between logical requests and underlying attempts, why delayed baseline HTTP 200s counted as successes, and why stale data did not enter fresh success counts.

## Questions to prepare

- **Why four attempts?** The initial safe GET can be followed by up to three retries. A fresh AbortController applies independently to each protected attempt.
- **Why did 30% injected faults yield only three baseline failures?** Three of six injected initial actions were delayed successes. Both variants began with the same six injected positions.
- **What did retries cost?** Seven more attempts, a 35% increase. The median rose 1.65 ms, while the mean fell by 35.79 ms because of the delayed baseline tail in this fixture.
- **What happens to a delayed server handler after abort?** The server listens for response disconnect and clears its delay timer. All three protected delays in the measured run logged that cancellation.
- **Why retain the cached timestamp?** Showing fallback must preserve the age of the last successful update. The original record remains available for comparison with a later fresh snapshot.
- **What can be concluded?** The evidence covers one frozen local schedule and an emulated Offline test on a loaded page. It supports neither a production success-rate estimate nor offline reload behavior.
