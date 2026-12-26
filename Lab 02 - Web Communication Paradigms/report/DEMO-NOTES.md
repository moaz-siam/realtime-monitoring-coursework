# Lab 02 demo and discussion notes

1. From `source/`, install with `npm ci --no-fund`, build with `npm run build` and start with `npm start`.
2. Open [the local dashboard](http://127.0.0.1:4300/). Identify the synthetic input label, the transport selector, the connection state and the latest service values.
3. Open Chrome DevTools Network. Show the repeated REST GETs, a persistent SSE request and the native WebSocket upgrade and received frames. Switch one mode at a time and show the previous stream closing. Compare event IDs and cursors, which share the same contract across transports.
4. Open the [per-run table](../results/processed/per-run.csv) and [comparison figure](../figures/transport-comparison.svg). Explain how to regenerate them from raw evidence using `npm run summarize`. Run the full measurement again with `npm run benchmark:lab2` after stopping the demo.
5. Review the [report](Lab-02-Report.pdf) and practice tracing an event from the producer log to a browser receipt and derived result.

## Discussion prompts

**How does cursor polling avoid silently skipping intermediate updates?** Each response carries all retained updates after the requested cursor. A poll can return zero or several events. The shared callback advances the cursor when it accepts a new event ID. Retained history is bounded and an expired cursor triggers a reset.

**Why are request and connection counts separate?** REST initiates one HTTP request per poll. SSE starts a GET and streams multiple events. WebSocket starts with an HTTP upgrade and then receives messages on the upgraded connection. Underlying HTTP TCP reuse is a separate measurement boundary.

**What starts and ends the latency measurement?** The NestJS producer records wall-clock emission time. The browser records receipt after a REST body is fully read or when the SSE or WebSocket callback is entered, before common parsing and UI work. All events in one REST response share that receipt time. The local browser and server share a clock basis.

**Does the bandwidth table include protocol headers?** The primary rate uses actual downstream application bytes and includes SSE event-stream syntax. The JSON-only companion column removes that syntax for SSE. CDP preserves separate observations, but packet headers, HTTP and WebSocket framing are not covered uniformly.

**When could the recommendation change?** A slower update rate or a cacheable snapshot can favor REST. One-way continuous notifications fit SSE. Bidirectional interactive coordination can justify WebSocket even when this one-way local throughput test offers little grounds to distinguish the push protocols.
