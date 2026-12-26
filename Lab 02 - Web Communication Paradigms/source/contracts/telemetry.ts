export const sourceIds = ["api", "worker", "store"] as const;
export const transports = ["rest", "sse", "ws"] as const;
export type SourceId = typeof sourceIds[number];
export type Transport = typeof transports[number];
export type ServiceStatus = "ok" | "degraded" | "error";

export interface TelemetryEvent {
  schemaVersion: 1;
  runId: string;
  eventId: string;
  sequence: number;
  sourceId: SourceId;
  producedAtEpochMs: number;
  payload: {
    cpuPct: number;
    memoryPct: number;
    responseTimeMs: number;
    status: ServiceStatus;
    errorCode?: string;
  };
}

export interface Update {
  streamId: string;
  cursor: number;
  event: TelemetryEvent;
}

export function isUpdate(candidate: unknown): candidate is Update {
  if (!candidate || typeof candidate !== "object") return false;
  const { streamId, cursor, event } = candidate as Partial<Update>;
  if (typeof streamId !== "string" || !event || typeof event !== "object" || !event.payload) return false;
  const { cpuPct, memoryPct, responseTimeMs, status, errorCode } = event.payload;
  return Number.isSafeInteger(cursor) && Number(cursor) > 0 && event.schemaVersion === 1 &&
    event.runId === streamId && event.sequence === cursor && event.eventId === `${streamId}:${cursor}` &&
    Number.isSafeInteger(event.producedAtEpochMs) && event.producedAtEpochMs > 0 && sourceIds.includes(event.sourceId) &&
    Number.isFinite(cpuPct) && cpuPct >= 0 && cpuPct <= 100 &&
    Number.isFinite(memoryPct) && memoryPct >= 0 && memoryPct <= 100 &&
    Number.isFinite(responseTimeMs) && responseTimeMs >= 5 && responseTimeMs <= 500 &&
    ["ok", "degraded", "error"].includes(status) && (errorCode === undefined || typeof errorCode === "string");
}
