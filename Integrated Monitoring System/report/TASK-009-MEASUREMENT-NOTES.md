# TASK-009 measurement definitions

The v1.0 campaign manifest is authoritative for the execution order and the hash-locked source and production artifacts. It supersedes the earlier proposed two-rate, varying-client design for this campaign. The 5/10/25 events/s matrix adds a third offered rate while holding one foreground Chrome page constant. Three counterbalanced repetitions separate load from simple time order. Two 10 events/s interruption runs retain the stop near generation second 20 and restart near second 40. Three shorter pilot runs checked request, queue and browser correlation, and remained outside formal results.

## Windows and units

- The window is the half-open interval from the first scheduled measured producer tick for 60.000 seconds. Setup and five warm-up seconds are outside that interval. The producer logs actual generation time and broker confirm time independently. Generation timestamps also have to fall inside the measured window. Scheduled and generated counts are separate fields.
- A confirmed ID enters the primary denominator if generated in the measured window with a matching confirmed publish record. A network receipt before the end of the same window counts toward steady throughput. Receipt in the bounded drain counts toward completion and the latency sample. Nominal drain is ten seconds. Fault drain is 30 seconds. The measured chronological boundary is derived from the producer schedule, so the final gap between scheduled publish and nominal window end is retained.
- Receipt latency is validated browser callback epoch minus event generation epoch. Commit latency ends at React's observed main cursor commit. One cursor commit can include several accepted events, and the visible-row flag only indicates that a corresponding marker existed in the observed DOM. Neither measures screen paint. Same-browser receipt-to-commit uses monotonic timestamps. Clock sanity checks bracket browser time with host wall-clock samples. No offset is subtracted. Noncausal or mismatched timestamps remain in reconciliation and are excluded from latency statistics with marked causes.
- Throughput counts unique in-window receipts divided by 60.000 seconds. Late receipts remain distinct from in-window receipts. Completion counts include unique receipts through drain. Identity joins preserve event ID and run ID, processing, result-confirm and input-ack epochs for both workers, gateway join, browser receipt and DOM commit. Duplicate receipts, cursor suppressions, broker redeliveries, unconfirmed sends and unexpected stage identities have separate counts.
- Arithmetic means, midpoint medians and nearest-rank p95 use individual eligible observations. Pool observations within the same nominal rate. The charts show individual run points and pooled summaries. Fault runs remain separate.
- Queue health samples are about one second apart, with HTTP request time and RabbitMQ management refresh contributing lag. The gateway reports ready messages. Management records ready and unacknowledged samples separately. These are observed peaks, and brief larger peaks may occur between samples.
- True absence starts at observed old-process exit and ends at restart invocation. Replacement readiness is observed by the supervisor. Strictly affected IDs are confirmed within that true absence interval. Catch-up ends when Analytics, the gateway and Chrome have all accounted for the final affected ID. The timestamps relative to restart invocation and observed readiness are both preserved. These boundaries are separate from the finite full-run drain.
- Client resilience cases run after the pipeline's generation and observation windows. Each logical case records its actual network attempt IDs, local server actions, last-success cache identity, snapshot timestamp and separate stream state. The seeded Offline case uses the loaded app. The empty-case cache is explicitly cleared before disabling connectivity. Offline errors are counted from Chrome CDP. Stale is a display outcome with no fresh success.

## Commands

Launch only when the dataset and machine are available for a complete, sequential formal sequence. Use a new campaign ID for a new pilot or a material protocol or source change.

```bash
cd "Integrated Monitoring System/source"
npm run typecheck
npm run build
npm test
npm run smoke
node scripts/task009-campaign.mjs pilot
node scripts/task009-campaign.mjs run <frozen-campaign-id> --approved
cd ../..
python3 -B -m unittest discover -s "Integrated Monitoring System/analysis" -p 'test_task009_summary.py'
python3 -B "Integrated Monitoring System"/analysis/task009_summary.py "Integrated Monitoring System"/results/raw/<frozen-campaign-id> --output "Integrated Monitoring System/results/processed" --figures "Integrated Monitoring System/figures"
```

The Python summarizer consumes JSON/JSONL from a stopped campaign and regenerates CSV and SVG. It uses Python's standard library for reduction and Matplotlib for figures. Use distinct output and figure paths for comparison with a preserved run. Ongoing or incomplete attempts never enter pooled statistics.
