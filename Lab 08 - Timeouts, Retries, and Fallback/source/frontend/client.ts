import {
  cacheKey, fixture, isSnapshot, readCached, type CachedSnapshot, type Condition, type Scenario,
} from '../contracts/snapshot.js';

export type AttemptOutcome = 'fresh' | 'http-error' | 'timeout' | 'network-error' | 'invalid-data';
export type Attempt = {
  attemptIndex: number;
  requestId: string;
  startedAtEpochMs: number;
  elapsedMs: number;
  attemptOutcome: AttemptOutcome;
  httpStatus: number | null;
  abortTriggered: boolean;
  backoffMs: number;
};
export type RequestSpec = {
  runId: string;
  logicalId: string;
  condition: Condition;
  scenario: Scenario;
};
export type Result = RequestSpec & {
  startedAtEpochMs: number;
  endedAtEpochMs: number;
  attempts: Attempt[];
  elapsedMs: number;
  freshSuccess: boolean;
  displayOutcome: 'fresh' | 'stale' | 'unavailable';
  finalCause: AttemptOutcome | null;
  cached: CachedSnapshot | null;
  cachePersisted: boolean | null;
  cacheAgeMs: number | null;
};

const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

export async function fetchSnapshot(
  spec: RequestSpec,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  onProgress: (attemptIndex: number, attempts: Attempt[], backoffMs: number) => void,
  endpoint = '/api/snapshot',
): Promise<Result> {
  const startedAtEpochMs=Date.now();
  const start=performance.now();
  const attempts: Attempt[]=[];
  const protectedMode=spec.condition === 'protected';
  const maximum=protectedMode ? fixture.backoffMs.length + 1 : 1;
  let cached: CachedSnapshot | null = null;
  let cachePersisted: boolean | null = null;

  for (let attemptIndex=0; attemptIndex<maximum; attemptIndex++) {
    const backoffMs=attemptIndex===0 ? 0 : fixture.backoffMs[attemptIndex-1];
    onProgress(attemptIndex, [...attempts], backoffMs);
    if (backoffMs) {
      await wait(backoffMs);
      onProgress(attemptIndex, [...attempts], 0);
    }
    const requestId=crypto.randomUUID();
    const query=new URLSearchParams({...spec, requestId, attemptIndex: String(attemptIndex)});
    const startAttempt=performance.now();
    const attemptEpoch=Date.now();
    const controller=protectedMode ? new AbortController() : null;
    const timeout=controller ? setTimeout(() => controller.abort(), fixture.timeoutMs) : undefined;
    let status: number | null=null;
    let attemptOutcome: AttemptOutcome='network-error';
    try {
      const response=await fetch(`${endpoint}?${query}`, {cache:'no-store', signal:controller?.signal});
      status=response.status;
      if (!response.ok) {
        attemptOutcome='http-error';
        await response.body?.cancel();
      } else {
        const body=await response.text();
        attemptOutcome='invalid-data';
        try {
          const candidate: unknown=JSON.parse(body);
          if (isSnapshot(candidate)) {
            cached={version:1,fetchedAtEpochMs:Date.now(),snapshot:candidate};
            attemptOutcome='fresh';
          }
        } catch {
          // A response with malformed JSON is a failed attempt.
        }
      }
    } catch {
      attemptOutcome=controller?.signal.aborted ? 'timeout' : 'network-error';
    } finally {
      clearTimeout(timeout);
    }
    attempts.push({attemptIndex, requestId, startedAtEpochMs:attemptEpoch,
      elapsedMs:performance.now()-startAttempt, attemptOutcome, httpStatus:status,
      abortTriggered:controller?.signal.aborted ?? false, backoffMs});
    if (cached) {
      try {
        storage.setItem(cacheKey,JSON.stringify(cached));
        cachePersisted=true;
      } catch {
        cachePersisted=false;
      }
      break;
    }
  }
  const freshSuccess=cached!==null;
  if (!freshSuccess && protectedMode) cached=readCached(storage);
  const endedAtEpochMs=Date.now();
  return {...spec, startedAtEpochMs, endedAtEpochMs, attempts, elapsedMs:performance.now()-start,
    freshSuccess, displayOutcome:freshSuccess ? 'fresh' : cached ? 'stale' : 'unavailable',
    finalCause:freshSuccess ? null : attempts.at(-1)!.attemptOutcome, cached, cachePersisted,
    cacheAgeMs:cached ? Math.max(0, endedAtEpochMs-cached.fetchedAtEpochMs) : null};
}
