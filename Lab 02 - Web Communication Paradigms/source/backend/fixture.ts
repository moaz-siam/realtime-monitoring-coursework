import { sourceIds, type TelemetryEvent } from "../contracts/telemetry.js";

export function fixture(runId: string, seed: number) {
  let state = seed >>> 0;
  let sequence = 0;
  const draw = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };

  return (producedAtEpochMs: number): TelemetryEvent => {
    sequence += 1;
    const cpuPct = Math.floor(draw() * 101);
    const memoryPct = Math.floor(draw() * 101);
    const responseTimeMs = 5 + Math.floor(draw() * 496);
    const status = responseTimeMs >= 475 ? "error" : cpuPct >= 85 ? "degraded" : "ok";
    return {
      schemaVersion: 1, runId, eventId: `${runId}:${sequence}`, sequence,
      sourceId: sourceIds[(sequence - 1) % sourceIds.length], producedAtEpochMs,
      payload: { cpuPct, memoryPct, responseTimeMs, status, ...(status === "error" && { errorCode: "SIMULATED_DELAY" }) },
    };
  };
}
