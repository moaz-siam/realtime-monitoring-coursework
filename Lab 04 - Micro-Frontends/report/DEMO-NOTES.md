# Lab 04 demo and discussion

1. Start the five local production processes using the [README](../README.md). Open the shell and monolith. Filter by service and acknowledge the same alert in both. Show that Monitoring, Analytics and Alerts use the same filtered data.
2. In Chrome Network on the shell, show three separate `remoteEntry.js` requests from ports 4311, 4312 and 4313, then inspect the monolith's single initial JavaScript request.
3. Run `npm run build -- analytics 1.0.1` from `source/` and reload the shell. Inspect `[data-role=analytics] [data-revision]`. Use the [deployment evidence](../results/raw/l04-20261224152933-0d818209/deployment.json) to compare the other hashes. Rebuild all default releases before measuring.
4. Explain the difference between deployed uncompressed files and observed initial-route transfer. The composed deployment included repeated content, and the browser requested chunks from multiple URLs. Use the [origin breakdown](../results/processed/origin-breakdown.csv) to illustrate.
5. Explain why the readiness marker waits for three committed panels instead of relying on document load. The local size and timing costs support the monolith for this small fixture. Independent releases and ownership may justify federation in a larger system. The experiment did not measure a public deployment.
