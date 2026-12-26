export const snapshotSchema = 'monitoring.snapshot.v1';
export const fixture = {
  seed: 202608, logicalCount: 20, spacingMs: 250, delayMs: 1_500,
  timeoutMs: 1_000, backoffMs: [100, 200, 400], watchdogMs: 10_000,
} as const;

export type Condition = 'baseline' | 'protected';
export type Scenario = 'paired' | 'setup' | 'offline' | 'recovery' | 'forced-error';
export type Fault = 'none' | 'http-503' | 'delay-1500';
export type Snapshot = {
  schemaVersion: typeof snapshotSchema;
  snapshotId: string;
  snapshotAtEpochMs: number;
  streamId: string;
  cursor: number;
  sources: {
    analytics: { eventsPerSecond: number; p95LatencyMs: number };
    alerts: { activeAlerts: number };
  };
};

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
const metric = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function isSnapshot(value: unknown): value is Snapshot {
  if (!record(value) || value.schemaVersion !== snapshotSchema
      || typeof value.snapshotId !== 'string' || !value.snapshotId
      || typeof value.streamId !== 'string' || !value.streamId
      || !timestamp(value.snapshotAtEpochMs) || !timestamp(value.cursor)
      || !record(value.sources)) return false;
  const {analytics, alerts} = value.sources;
  return record(analytics) && metric(analytics.eventsPerSecond) && metric(analytics.p95LatencyMs)
    && record(alerts) && timestamp(alerts.activeAlerts);
}

export const cacheKey = 'lab08.last-success.v1';

export type CachedSnapshot = {
  version: 1;
  fetchedAtEpochMs: number;
  snapshot: Snapshot;
};

export function readCached(storage: Pick<Storage, 'getItem'>): CachedSnapshot | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(cacheKey) ?? 'null');
    if (record(value) && value.version === 1 && timestamp(value.fetchedAtEpochMs)
      && value.fetchedAtEpochMs <= Date.now() && value.fetchedAtEpochMs >= (record(value.snapshot)
        && timestamp(value.snapshot.snapshotAtEpochMs) ? value.snapshot.snapshotAtEpochMs : 0)
      && isSnapshot(value.snapshot)) {
      return {version: 1, fetchedAtEpochMs: value.fetchedAtEpochMs, snapshot: value.snapshot};
    }
  } catch {
    // Storage can be blocked or contain an invalid record.
  }
  return null;
}
