# L02-TRANSPORT execution protocol

Declared before the first measured run. It applies the project measurement protocol v1.0 and restates the standalone Lab 02 settings here. The instructor requires the three-way comparison. The repetition and timing choices below are the project baseline.

| Item | Declared choice |
| --- | --- |
| Workload | One fixture instance per run, seed 202602, 1 Hz, five warm-up events and 60 measured events. Payload values and source sequence match across transports. Run identities and timestamps are generated per run. |
| Order | REST/SSE/WS, SSE/WS/REST, WS/REST/SSE. Run sequentially, one active page and one transport per run. |
| Timing | Start the source 3.5 s after the control request for browser setup, warm up 5 s, measure a half-open 60 s window and observe a 2 s drain. End the collector at or after the drain boundary. Late arrivals count toward delivered IDs and latency, with a separate late count. |
| Polling | Every 1,000 ms without overlapping requests. Phases 250, 500 and 750 ms relative to each repetition's source schedule. Cursor retrieval allows empty responses and batched events. |
| Conditions | Vite production build, one local NestJS process and installed Chrome in headless mode. Fresh browser context per run, 1440 × 900, cache disabled via CDP, no network throttling, same-origin loopback and browser service workers blocked. |
| Receipt | Capture browser epoch and monotonic timestamps at callback entry for SSE/WS and after full response-body read for REST, before common JSON parsing. All events in a REST batch share that response-receipt timestamp. Compare browser and producer epoch milliseconds on a verified same host clock. |
| Bytes | Use actual UTF-8 body/frame payloads at the server write boundary. `jsonBytes` measures REST JSON arrays including empty responses, SSE data JSON, and native WS text JSON. `appBytes` additionally includes actual SSE `id:` and `data:` lines and delimiter. Preserve both scopes. No heartbeat is emitted. Browser requests have no application body. Exclude HTTP headers/chunking, WebSocket frame headers, TCP/IP, UI asset and control traffic. |
| Counts | Count telemetry GETs, initial SSE GETs and WebSocket Upgrade requests by arrival phase. Count SSE/WS sessions by actual server opens and closes, including carry-in at window start. REST has request/response exchanges and no persistent application stream. TCP keepalive is a distinct layer. |
| Validation | Keep pre/post browser clock checks and raw CDP records. Match fixtures, event IDs, actual measured-window membership and UTF-8 send records. An incomplete run remains on disk. CDP encoded counters and WebSocket frame payloads describe different scopes and are recorded separately from the uniform application counters. |

The report pools valid event latencies by transport across three runs. Compute p95 using the nearest-rank rule and show variation in per-run tables. Bytes per second use the sum of measured bytes divided by summed measured time.
