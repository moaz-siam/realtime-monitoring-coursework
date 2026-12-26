# Relay architecture

[Rendered diagram](../figures/architecture.svg) · [Mermaid source](ARCHITECTURE.mmd)

| Concept | Runtime ownership |
| --- | --- |
| Lab 07 queues and consumers | A seeded NestJS producer writes persistent messages to a durable fanout. Independent Analytics and Alerts workers journal and confirm each result before acknowledging its input. The gateway joins the durable result queue's records by event ID and publishes in producer sequence. |
| Lab 02 transport | WebSocket, SSE and REST read one gateway model on the shell origin. The shell owns the selected connection. SSE events carry the cursor ID. All modes reconnect using the last cursor, and missing history requires a fresh snapshot before streaming continues. |
| Lab 04 federation | Monitoring, Analytics and Alerts are independent Vite builds served by separate loopback processes. The shell passes one filtered read model and acknowledgement action to each panel. |
| Lab 03 CDN | The browser loads pinned Chart.js with SRI. Analytics uses that constructor to draw rolling event count and mean simulated service latency. Identical local bytes are available as a bounded fallback. |
| Lab 08 snapshot | The same gateway exposes a canonical versioned snapshot. The protected client validates success, retries transient failures, and keeps a versioned last-success record. Fresh snapshot state reconciles by stream and cursor. |

The producer fixture generates per-service simulated response duration in milliseconds, CPU and memory percentages, and status. Analytics derives measures from the same events. Alerts report critical for simulated response time of at least 400 ms and warning for CPU of at least 80% or memory of at least 85%. Each Acknowledge action is scoped to the retained run and uses a same-origin endpoint. The producer is capped at 25 events/s. Gateway retention and the pending sequence window are each 512 events. Fresh snapshots include the last 120 joined events. Late duplicate identities are recorded and suppressed. The gateway fails visibly if a missing event prevents the join from staying within that window.

All active services bind to loopback. Each run uses its own broker namespace and volume. System Health reports actual consumer counts and ready queue depth, and shows unknown when polling fails. The shell and gateway share an origin. The independent remote ports are bound into production artifacts at build time. Version and cache-control checks use fresh browser contexts.

[Source provenance and limitations](REUSE-NOTES.md) · [Formal evaluation plan](TASK-009-MEASUREMENT-NOTES.md)
