export function distribution(values) {
  if (values.length === 0) return { samples: 0, meanMs: null, medianMs: null, p95Ms: null, minMs: null, maxMs: null };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    samples: sorted.length, meanMs: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    medianMs: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
    p95Ms: sorted[Math.ceil(.95 * sorted.length) - 1], minMs: sorted[0], maxMs: sorted.at(-1),
  };
}

export function reconcile(emitted, receipts, end, drainEnd) {
  const known = new Map(emitted.map((event) => [event.eventId, event]));
  const expected = emitted.filter((event) => event.phase === "measured");
  const first = new Map();
  const latencies = [];
  let duplicates = 0;
  let late = 0;
  let unexpected = 0;
  let invalidLatency = 0;
  for (const row of receipts) {
    if (row.receivedAtEpochMs >= drainEnd) continue;
    const event = known.get(row.eventId);
    if (!event) {
      unexpected += 1;
      continue;
    }
    if (event.phase !== "measured") continue;
    if (first.has(row.eventId)) {
      duplicates += 1;
      continue;
    }
    first.set(row.eventId, row);
    if (row.receivedAtEpochMs >= end) late += 1;
    const latency = row.receivedAtEpochMs - event.producedAtEpochMs;
    if (latency >= 0 && row.latencyMs === latency && row.producedAtEpochMs === event.producedAtEpochMs) {
      latencies.push(latency);
    } else {
      invalidLatency += 1;
    }
  }
  const missingIds = expected.map((event) => event.eventId).filter((id) => !first.has(id));
  return { emitted: expected.length, unique: first.size, duplicates, late, unexpected, invalidLatency, latencies, missingIds };
}

const total = (rows, field) => rows.reduce((sum, row) => sum + (row[field] ?? 0), 0);

export function transportMetrics(traffic, start, end) {
  const measured = traffic.filter((row) => row.epochMs >= start && row.epochMs < end);
  const messages = measured.filter((row) => row.action === "message");
  const setups = traffic.filter((row) => row.action === "request");
  const opens = traffic.filter((row) => row.action === "open");
  const closes = new Map(traffic.filter((row) => row.action === "close").map((row) => [row.connectionId, row.epochMs]));
  return {
    requests: measured.filter((row) => row.action === "request").length,
    requestsBeforeWindow: setups.filter((row) => row.epochMs < start).length,
    requestsAfterWindow: setups.filter((row) => row.epochMs >= end).length,
    persistentAtStart: opens.filter((row) => row.epochMs < start && (closes.get(row.connectionId) ?? Infinity) > start).length,
    persistentOpens: measured.filter((row) => row.action === "open").length,
    persistentCloses: measured.filter((row) => row.action === "close").length,
    persistentSessionsTotal: opens.length,
    messages: messages.length,
    eventsInMessages: total(messages, "eventCount"),
    jsonBytes: total(messages, "jsonBytes"),
    appBytes: total(messages, "appBytes"),
  };
}
