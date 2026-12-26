import {useEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {fixture, type Condition} from '../contracts/snapshot.js';
import {fetchSnapshot, type Attempt, type RequestSpec, type Result} from './client.js';
import './style.css';

type Progress={attemptIndex:number; attempts:Attempt[]; backoffMs:number};
type ViewState={result:Result|null; progress:Progress|null; busy:boolean; online:boolean};
declare global {
  interface Window {
    lab08?: {
      run: (spec: RequestSpec) => Promise<Result>;
      view: () => ViewState;
    };
  }
}

function App() {
  const [condition,setCondition]=useState<Condition>('protected');
  const [result,setResult]=useState<Result|null>(null);
  const [progress,setProgress]=useState<Progress|null>(null);
  const [busy,setBusy]=useState(false);
  const [online,setOnline]=useState(navigator.onLine);
  const [error,setError]=useState('');
  const [now,setNow]=useState(Date.now());
  const pending=useRef(false);
  const manualPosition=useRef(0);
  const state=useRef<ViewState>({result:null,progress:null,busy:false,online:navigator.onLine});
  state.current={result,progress,busy,online};
  const faultMode=new URLSearchParams(location.search).get('fixture')==='1';

  async function run(spec:RequestSpec): Promise<Result> {
    if (pending.current) throw new Error('Wait for the active logical request.');
    pending.current=true;
    const started=performance.now();
    setCondition(spec.condition);
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const next=await fetchSnapshot(spec,localStorage,(attemptIndex,attempts,backoffMs) =>
        setProgress({attemptIndex,attempts,backoffMs}));
      flushSync(() => {
        setBusy(false);
        setProgress(null);
        setNow(Date.now());
        setResult(next);
      });
      next.elapsedMs=performance.now()-started;
      next.endedAtEpochMs=Date.now();
      return next;
    } finally {
      pending.current=false;
      setBusy(false);
      setProgress(null);
    }
  }

  useEffect(() => {
    const update=()=>setOnline(navigator.onLine);
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    window.lab08={run,view:()=>state.current};
    return () => {
      delete window.lab08;
      window.removeEventListener('online',update);
      window.removeEventListener('offline',update);
    };
  }, []);

  useEffect(() => {
    if (result?.displayOutcome!=='stale') return;
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  }, [result]);

  function refresh() {
    const position=(manualPosition.current++ % fixture.logicalCount)+1;
    const logicalId=faultMode ? `request-${String(position).padStart(2,'0')}` : `manual-${crypto.randomUUID()}`;
    run({logicalId,runId:'browser-demo',condition,scenario:faultMode ? 'paired' : 'setup'})
      .catch(reason=>setError(String(reason)));
  }

  const snapshot=result?.cached?.snapshot;
  const outcome=result?.displayOutcome;
  const attempts=result?.attempts ?? progress?.attempts ?? [];
  const label=busy ? 'Fetching snapshot' : outcome==='fresh' ? 'Fresh snapshot'
    : outcome==='stale' ? 'STALE · Last successful update' : outcome==='unavailable' ? 'Snapshot unavailable' : 'No request yet';

  return <main>
    <header>
      <div><p className="eyebrow">Lab 08 · Client fault tolerance</p><h1>Snapshot reliability</h1></div>
      <div className="connection" data-online={online}>{online ? 'Browser online' : 'Browser offline'}</div>
    </header>
    <section className="panel controls" aria-labelledby="controls">
      <div>
        <h2 id="controls">Request controls</h2>
        <p>{faultMode ? 'Synthetic fault fixture · seed 202608' : 'Synthetic telemetry · fault injection off'}</p>
      </div>
      <fieldset disabled={busy}>
        <legend>Fetch mode</legend>
        <label><input type="radio" name="condition" checked={condition==='baseline'} onChange={()=>setCondition('baseline')}/>Without protection</label>
        <label><input type="radio" name="condition" checked={condition==='protected'} onChange={()=>setCondition('protected')}/>With protection</label>
      </fieldset>
      <button onClick={refresh} disabled={busy}>Refresh snapshot</button>
    </section>
    <section className="panel snapshot" aria-labelledby="snapshot-heading">
      <div className="section-title">
        <h2 id="snapshot-heading">Telemetry snapshot</h2>
        <p id="outcome" className="outcome" data-outcome={outcome ?? 'idle'} role="status">{label}</p>
      </div>
      {snapshot && result?.cached ? <>
        <p className="snapshot-meta">Captured <time dateTime={new Date(snapshot.snapshotAtEpochMs).toISOString()}>{new Date(snapshot.snapshotAtEpochMs).toISOString()}</time>
          {outcome==='stale' && <> · Cached {Math.max(0,Math.floor((now-result.cached.fetchedAtEpochMs)/1000))} s ago</>}</p>
        <dl className="metrics">
          <div><dt>Event rate</dt><dd>{snapshot.sources.analytics.eventsPerSecond} <small>events/s</small></dd></div>
          <div><dt>p95 processing latency</dt><dd>{snapshot.sources.analytics.p95LatencyMs} <small>ms</small></dd></div>
          <div><dt>Active alerts</dt><dd>{snapshot.sources.alerts.activeAlerts}</dd></div>
        </dl>
        <p className="snapshot-meta">Snapshot ID <code id="snapshot-id">{snapshot.snapshotId}</code></p>
      </> : <p>{outcome==='unavailable' ? 'This request did not return data.' : 'Refresh to request a snapshot.'}</p>}
    </section>
    <section className="panel" aria-labelledby="attempts-heading">
      <div className="section-title"><h2 id="attempts-heading">Request attempts</h2><p>{result ? `${attempts.length} attempt(s) · ${result.elapsedMs.toFixed(1)} ms` : ''}</p></div>
      {result && <p className="snapshot-meta">Logical request <code>{result.logicalId}</code></p>}
      {progress && <p role="status">{progress.backoffMs ? `Retry ${progress.attemptIndex} in ${progress.backoffMs} ms` : `Attempt ${progress.attemptIndex+1} in progress`}</p>}
      {error && <p role="alert">{error}</p>}
      {attempts.length>0 && <table><thead><tr><th>Attempt</th><th>Outcome</th><th>HTTP</th><th>Time</th></tr></thead><tbody>
        {attempts.map(attempt=><tr key={attempt.requestId}><td>{attempt.attemptIndex+1}</td><td>{attempt.attemptOutcome}</td>
          <td>{attempt.httpStatus??'—'}</td><td>{attempt.elapsedMs.toFixed(1)} ms</td></tr>)}
      </tbody></table>}
    </section>
  </main>;
}

createRoot(document.getElementById('root')!).render(<App/>);
