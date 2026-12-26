export const roles = ["monitoring", "analytics", "alerts"];
export const sourceIds = ["api", "worker", "store"];
export const seed = 202604;
export function fixture(initial = seed) {
  let state = initial >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return Array.from({length: 9}, (_, i) => {
    const cpuPct = Math.round(20 + 75 * next());
    const memoryPct = Math.round(20 + 75 * next());
    const responseTimeMs = Math.round(15 + 300 * next());
    const status = responseTimeMs >= 270 ? "error" : cpuPct >= 75 ? "degraded" : "ok";
    return {
      schemaVersion: 1, runId: "lab04-fixture", eventId: `lab04-fixture:${i+1}`,
      sequence: i+1, producedAtEpochMs: Date.UTC(2026, 0, 1) + i*1000, sourceId: sourceIds[i%3],
      payload: {cpuPct, memoryPct, responseTimeMs, status},
    };
  });
}
export const select = (events, source) => source === "all" ? events : events.filter(event => event.sourceId === source);
export const mean = (values) => values.length ? values.reduce((sum, value) => sum+value, 0)/values.length : null;
