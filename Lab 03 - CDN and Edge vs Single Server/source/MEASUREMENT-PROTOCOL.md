# Lab 03 frozen execution protocol v1.0-A

## Scope and accepted loads

Measure the 208,522-byte decoded Chart.js 4.5.1 UMD minified JavaScript file on Fedora with the same Chrome instance, browser context, page, viewport, desktop connection and CDP method. Navigate to the resource directly. Chrome displays the JavaScript response as a document; the timed procedure does not insert it as a script. Separately, a local tooling smoke verifies that the canonical file renders a synthetic Chart.js chart.

Use one cache-disabled Chrome context for the paired session, block and bypass service workers, and allow same-session connection reuse. Record connection IDs, reuse, DNS and network details when available. Do not infer a cold DNS/TLS state or purge the CDN. Use the pinned path with no cache-busting query. Direct HTTP on an approved origin versus HTTPS on jsDelivr is allowed with disclosure. Protocol, TLS, compression, server and network differences confound a pure edge-location comparison. Preserve the actual scheme, negotiated protocol and response encoding.

First make one labelled setup GET per source, CDN then origin. Verify direct public, authorized routing separately using provider evidence and actual browser address and response checks. Both decoded bodies must match the canonical version, size and SHA-256. Setup requests stay outside the measured table. If a setup check fails, stop and preserve evidence.

Run 10 pairs in order, CDN first and origin second in each pair. Separate attempts by one second. Each slot accepts the first valid response, with up to two replacements if it fails. Retain every failed attempt, reason, sequence number and CDP trace. Valid slots remain in alternating order even when a failed attempt is replaced. A slot failure budget exhaustion leaves the campaign incomplete. Keep slow valid loads. A redirect, non-2xx response, wrong decoded hash, wrong MIME type, browser cache hit, service-worker hit, or missing matched completion invalidates the attempt. Each navigation has a 12-second timeout budget. Preserve setup defects and failed campaigns separately before repeating a corrected full campaign.

## Timing, header interpretation and path evidence

Join the target GET's `Network.requestWillBeSent`, `Network.responseReceived` and `Network.loadingFinished` by request ID. Duration in ms is 1,000 times the difference between finish and request start CDP monotonic timestamps. Optional TTFB is the start-of-response-headers timestamp minus request start, using CDP resource timing when offered. Store observed decoded body bytes, transfer length reported by DevTools, actual headers and explicit absences. CDP data records cover the target resource only. Connection and transfer accounting reflects DevTools observation, not packet-level overhead.

Cache hit and miss require explicit recognized header tokens. Conflicting hit and miss markers are mixed. A missing header, an ambiguous token or age alone remains unknown. Inspect browser cache flags separately from shared edge headers. Retain actual values for `x-cache`, `cf-cache-status`, `age`, `cache-control`, validators, proxy headers and encoding.

After timed loads, record DNS and use `ping -n -c 4 -W 2 -w 12` with each approved hostname. If either ping is unavailable or unsuccessful, collect bounded `traceroute -n -q 1 -w 1 -m 15` on both hosts and preserve tool failures and timeouts. Report observed RTT or hops with limitations. Anycast and ICMP availability affect interpretation. These observations do not measure geographic distance.

## Chrome DevTools manual corroboration

If the instructor requires manual recording, run a **separate** 10-pair dataset in normal Chrome during the authorized VM window. Open DevTools Network on a tab, enable **Disable cache** and **Preserve log**, and keep DevTools open. Use the same tab and session for both direct asset navigations, with the same CDN-first pair order, warm-up and replacement policy. Filter to `chart.umd.min.js`, verify the exact URL and status, and open the response headers and Timing view. Record the single target request's Duration and cache indicators, export the relevant HAR and save actual Network panel screenshots. Keep manual and automated runs distinct. A CDN-only check, timing from curl, or the local tooling pilot cannot be part of the primary dataset.
