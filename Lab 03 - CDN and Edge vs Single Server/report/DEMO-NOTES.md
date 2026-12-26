# Lab 03 discussion and demonstration

- Open the [20 observed loads](../results/processed/delivery-comparison.csv) and [comparison plot](../figures/load-time-by-source.svg). Match a row to the request, response and completion records in the [CDP capture](../results/raw/l03-20261224151847-c76f4c81/devtools-cdp.jsonl).
- Compare the [identity checks](../results/raw/l03-20261224151847-c76f4c81/identity.json) for both hosts. Explain why identical decoded hashes coexist with different transferred byte counts.
- Show the CDN response headers and explain how explicit HIT markers differ from the origin's unknown status. The browser cache was disabled throughout.
- Explain the lower observed CDN RTT, compression and protocol differences. The timing difference cannot be attributed to edge placement alone. Explain how TTL and a URL reused after an origin update can allow a stale response.
- Reproduce the tables and plot from `source/` with `npm run summarize -- l03-20261224151847-c76f4c81`. For a live rerun, use an independently authorized direct origin with the pinned file. The old URL is historical.
