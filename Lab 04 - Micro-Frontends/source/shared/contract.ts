export interface TelemetryEvent {
  schemaVersion: number;
  runId: string;
  eventId: string;
  sequence: number;
  producedAtEpochMs: number;
  sourceId: string;
  payload: {cpuPct: number; memoryPct: number; responseTimeMs: number; status: string};
}
export interface PanelProps {
  events: readonly TelemetryEvent[];
  acknowledged: ReadonlySet<string>;
  acknowledge: (id: string) => void;
  onReady: () => void;
}
export type Role = "monitoring" | "analytics" | "alerts";
