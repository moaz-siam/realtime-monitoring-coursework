import {Component,lazy,Suspense,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import type {Update} from '../../contracts/events.js';
import {replayLimit,type FaultProfile,type Health,type Position,type Snapshot,type Transport} from '../../contracts/relay.js';
import {loadChart,type ChartResult} from '../../shared/chart';
import {time,type PanelProps} from '../../shared/contract';
import {fetchSnapshot,type Attempt,type SnapshotResult} from '../../shared/snapshot-client';
import {openStream,type LinkState} from '../../shared/stream';
import './style.css';

type Marker={eventId:string;cursor:number;transport:Transport;producedAtEpochMs:number;receivedAtEpochMs:number;receivedMonotonicMs:number};
declare global {interface Window {relayEvidence?:(data:object)=>Promise<void>}}
const emit=(data:object)=>{void window.relayEvidence?.(data).catch(()=>{});};
const roles=['monitoring','analytics','alerts'] as const;
const loads={monitoring:()=>import('monitoring/panel'),analytics:()=>import('analytics/panel'),alerts:()=>import('alerts/panel')};
const panels=Object.fromEntries(roles.map(role=>[role,lazy(async()=>{
  const panel=await loads[role]();
  return {default:(props:PanelProps)=><div data-revision={panel.revision}><panel.default {...props}/></div>};
})])) as Record<typeof roles[number],ReturnType<typeof lazy<React.ComponentType<PanelProps>>>>;
const titles={overview:'Overview',monitoring:'Live Monitoring',analytics:'Analytics',alerts:'Alerts',health:'System Health'};
type View=keyof typeof titles;
const view=():View=>Object.hasOwn(titles,location.hash.slice(1))?location.hash.slice(1) as View:'overview';
const ns=(value:number|undefined)=>value===undefined?'—':value.toFixed(1);

class Boundary extends Component<{name:string;children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    return this.state.failed?<div role="alert"><h2>{this.props.name} unavailable</h2>
      <button onClick={()=>location.reload()}>Reload console to retry</button></div>:this.props.children;
  }
}
function App(){
  const [page,setPage]=useState<View>(view);
  const [transport,setTransport]=useState<Transport>('ws');
  const [link,setLink]=useState<LinkState>('Connecting');
  const [updates,setUpdates]=useState<Update[]>([]);
  const buffer=useRef<Update[]>([]);
  const position=useRef<Position>({cursor:0,streamId:''});
  const pendingCommit=useRef<Marker[]>([]);
  const mounted=useRef(true);
  const [health,setHealth]=useState<Health|null>(null);
  const [service,setService]=useState('all');
  const [range,setRange]=useState(15);
  const [snapshot,setSnapshot]=useState<SnapshotResult|null>(null);
  const [snapshotBusy,setSnapshotBusy]=useState(false);
  const [profile,setProfile]=useState<FaultProfile>('healthy');
  const profileRef=useRef<FaultProfile>('healthy');
  const snapshotJob=useRef<AbortController|null>(null);
  const [attempts,setAttempts]=useState<Attempt[]>([]);
  const [chart,setChart]=useState<ChartResult|null>(null);
  const [acknowledged,setAcknowledged]=useState<string[]>([]);
  const [now,setNow]=useState(Date.now());

  const merge=(next:Snapshot)=>{
    if(position.current.streamId===next.streamId && position.current.cursor>=next.cursor) return;
    position.current={streamId:next.streamId,cursor:next.cursor};
    buffer.current=next.updates;
    setUpdates(next.updates);
    setAcknowledged(next.acknowledged);
    emit({kind:'snapshot-position',epochMs:Date.now(),streamId:next.streamId,cursor:next.cursor});
  };
  const refresh=useCallback(async(next:FaultProfile)=>{
    snapshotJob.current?.abort();
    const controller=new AbortController();
    snapshotJob.current=controller;
    setSnapshotBusy(true);setAttempts([]);
    try {
      const result=await fetchSnapshot(next,controller.signal,localStorage,
        attempt=>setAttempts(old=>[...old,attempt]));
      if(!mounted.current||controller.signal.aborted) return false;
      setSnapshot(result);
      if(result.state==='fresh'&&result.snapshot) merge(result.snapshot);
      emit({kind:'snapshot',at:Date.now(),profile:next,...result});
      return result.state==='fresh';
    } catch {return false;}
    finally {
      if(!controller.signal.aborted&&mounted.current) setSnapshotBusy(false);
    }
  },[]);
  useEffect(()=>{
    mounted.current=true;
    const change=()=>setPage(view());
    const online=()=>void refresh(profileRef.current);
    const tick=setInterval(()=>setNow(Date.now()),1000);
    window.addEventListener('hashchange',change);
    window.addEventListener('online',online);
    let live=true;
    void loadChart().then(result=>{if(live)setChart(result);});
    void refresh('healthy');
    return ()=>{
      mounted.current=false;live=false;clearInterval(tick);snapshotJob.current?.abort();
      window.removeEventListener('hashchange',change);window.removeEventListener('online',online);
    };
  },[refresh]);

  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try {
        const response=await fetch('/health',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(1500)])});
        if(!response.ok) throw new Error('Health request failed');
        const current:Health=await response.json();
        if(!controller.signal.aborted){setHealth(current);setAcknowledged(current.acknowledged);}
      } catch {if(!controller.signal.aborted)setHealth(null);}
      if(!controller.signal.aborted) timer=setTimeout(poll,1000);
    }
    void poll();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[]);

  useEffect(()=>{
    return openStream(transport,()=>position.current,frame=>{
      const previous=position.current;
      if(previous.streamId&&previous.streamId!==frame.streamId) return false;
      if(frame.cursor<=previous.cursor){emit({kind:'duplicate',cursor:frame.cursor,transport,epochMs:Date.now()});return true;}
      if(frame.cursor!==previous.cursor+1) return false;
      position.current={streamId:frame.streamId,cursor:frame.cursor};
      const marker={eventId:frame.event.analytics.eventId,cursor:frame.cursor,transport,
        producedAtEpochMs:frame.event.analytics.producedAtEpochMs,receivedAtEpochMs:Date.now(),receivedMonotonicMs:performance.now()};
      emit({kind:'receipt',...marker});pendingCommit.current.push(marker);
      buffer.current=[...buffer.current,frame].slice(-replayLimit);setUpdates(buffer.current);
      return true;
    },setLink,()=>refresh('healthy'),(kind,data)=>emit({kind,transport,epochMs:Date.now(),...data}));
  },[transport,refresh]);

  useLayoutEffect(()=>{
    const root=document.querySelector('main');
    const domCursor=Number(root?.getAttribute('data-cursor')??0);
    const ready=pendingCommit.current.filter(item=>item.cursor<=domCursor);
    pendingCommit.current=pendingCommit.current.filter(item=>item.cursor>domCursor);
    for(const item of ready){
      emit({kind:'commit',...item,committedAtEpochMs:Date.now(),committedMonotonicMs:performance.now(),
        rowVisible:Boolean(root?.querySelector(`[data-event-id="${CSS.escape(item.eventId)}"]`))});
    }
  },[updates]);

  const latest=updates.at(-1)?.event.analytics;
  const shown=useMemo(()=>updates.filter(u=>(!latest||u.event.analytics.producedAtEpochMs>=latest.producedAtEpochMs-range*1000)&&
    (service==='all'||u.event.analytics.sourceId===service)),[latest,updates,range,service]);
  const observed=link==='Connected'&&latest&&now-latest.producedAtEpochMs<=range*1000
    ? shown.filter(u=>u.event.analytics.producedAtEpochMs>now-range*1000).length/range:undefined;
  const durations=shown.map(u=>u.event.analytics.payload.responseTimeMs).sort((a,b)=>a-b);
  const errors=shown.filter(u=>u.event.alerts.payload.status!=='ok'&&!acknowledged.includes(u.event.alerts.eventId));
  const p95=durations.length?durations[Math.ceil(.95*durations.length)-1]:undefined;
  const cachedLatest=snapshot?.snapshot?.updates.at(-1)?.event.analytics;
  const age=snapshot?.snapshot?Math.max(0,Math.floor((now-snapshot.snapshot.snapshotAtEpochMs)/1000)):null;
  const acknowledge=async(id:string)=>{
    const response=await fetch('/api/alerts/'+encodeURIComponent(id)+'/acknowledge',{method:'POST',signal:AbortSignal.timeout(2000)});
    if(!response.ok) throw new Error('Acknowledgement failed');
    setAcknowledged(old=>Array.from(new Set([...old,id])));
  };
  const props:PanelProps={updates:shown,acknowledged,chart:chart?.Chart??null,assetSource:chart?.source??'Loading',acknowledge};
  const panel=(role:typeof roles[number])=>{
    const Content=panels[role];
    return <section className={`panel remote ${role}`} data-role={role} key={role}><Boundary name={titles[role]}>
      <Suspense fallback={<p role="status">Loading {titles[role]}…</p>}><Content {...props}/></Suspense>
    </Boundary></section>;
  };
  const pipeline=<section className="panel pipeline"><h2>Pipeline health</h2><dl>
    <div><dt>Producer</dt><dd>{health?.roles.producer??'Unknown'}</dd></div>
    <div><dt>RabbitMQ</dt><dd>{health?.broker??'Unknown'}</dd></div>
    <div><dt>Analytics worker</dt><dd>{health?.roles.analytics??'Unknown'} · {health?.queues?.analytics.ready??'—'} ready</dd></div>
    <div><dt>Alerts worker</dt><dd>{health?.roles.alerts??'Unknown'} · {health?.queues?.alerts.ready??'—'} ready</dd></div>
    <div><dt>Gateway</dt><dd>{health?'Responding':'Unknown'}</dd></div>
    <div><dt>Stream client</dt><dd>{link}</dd></div>
    <div><dt>Pending joins</dt><dd>{health?.pendingJoins??'—'}</dd></div>
    <div><dt>Chart asset</dt><dd data-testid="asset-source">{chart?.source??'Loading'}</dd></div>
  </dl></section>;
  const snapshotPanel=<section className="panel snapshot"><div className="panel-heading"><h2>Snapshot recovery</h2>
    <span data-testid="snapshot-state" className={'status '+(snapshotBusy?'waiting':snapshot?.state??'waiting')}>
      {snapshotBusy?'Requesting':snapshot?.state==='stale'?'STALE · Last successful update':snapshot?.state??'Waiting'}
    </span></div>
    {snapshot?.snapshot&&<>
      <p className="muted"><time dateTime={new Date(snapshot.snapshot.snapshotAtEpochMs).toISOString()}>
        {new Date(snapshot.snapshot.snapshotAtEpochMs).toISOString()}</time> · {age} s old</p>
      <p className="muted" data-testid="snapshot-id"><code>{snapshot.snapshot.snapshotId}</code></p>
      {snapshot.state==='stale'&&cachedLatest&&<p>Last snapshot event #{cachedLatest.sequence} · {cachedLatest.sourceId}
        {' · '}{cachedLatest.payload.responseTimeMs} ms response</p>}
    </>}
    <details><summary>Experiment controls</summary><div className="controls">
      <label>Snapshot fault profile <select value={profile} disabled={snapshotBusy} onChange={event=>{
        const next=event.target.value as FaultProfile;profileRef.current=next;setProfile(next);
      }}>
        <option value="healthy">Healthy</option><option value="transient">Delay → HTTP 503 → recovery</option><option value="unavailable">All attempts return HTTP 503</option>
      </select></label>
      <button disabled={snapshotBusy} onClick={()=>void refresh(profile)}>Refresh snapshot</button>
    </div></details>
    <p className="muted" data-testid="snapshot-attempts">{attempts.length?attempts.map(a=>`#${a.index+1} ${a.outcome}${a.status?` (${a.status})`:''}`).join(' · '):'Waiting for an attempt'}
      {snapshot&&!snapshotBusy?` · ${snapshot.elapsedMs.toFixed(1)} ms`:''}</p>
  </section>;

  return <div className="layout"><aside><strong className="brand">Relay</strong><span className="muted">Monitoring Console</span>
    <nav aria-label="Views">{Object.entries(titles).map(([key,title])=><a key={key} href={'#'+key}
      aria-current={page===key?'page':undefined}>{title}</a>)}</nav></aside>
    <div className="workspace">
      <header className="toolbar"><span>Simulated service telemetry</span><span data-testid="stream-link"
        className={'status '+(link==='Connected'?'ok':'waiting')}>{link}</span>
        <label>Transport <select value={transport} onChange={event=>{snapshotJob.current?.abort();setSnapshotBusy(false);setTransport(event.target.value as Transport);}}>
          <option value="ws">WebSocket</option><option value="sse">SSE</option><option value="rest">REST polling</option></select></label>
        <span className="last">Last update {latest?time(latest.producedAtEpochMs)+' UTC':'—'}</span></header>
      <main data-cursor={latest?.sequence??0}>
        <div className="heading"><h1>{titles[page]}</h1>{page!=='health'&&<div className="controls">
          <label>Service <select value={service} onChange={event=>setService(event.target.value)}>
            <option value="all">All services</option><option value="api">API</option><option value="worker">Worker</option><option value="store">Store</option>
          </select></label>
          <label>Window <select value={range} onChange={event=>setRange(Number(event.target.value))}>
            <option value={5}>5 s</option><option value={15}>15 s</option><option value={30}>30 s</option>
          </select></label></div>}</div>
        {page==='overview'&&<><dl className="kpis">
          <div><dt>Joined event rate · {range} s</dt><dd>{ns(observed)} <small>events/s</small></dd></div>
          <div><dt>p95 service response · {range} s</dt><dd>{p95??'—'} <small>ms</small></dd></div>
          <div><dt>Unacknowledged alerts · {range} s</dt><dd>{updates.length?errors.length:'—'}</dd></div>
          <div><dt>Analytics queue ready</dt><dd>{health?.queues?.analytics.ready??'—'}</dd></div>
        </dl>
        <div className="overview">{panel('analytics')}{pipeline}{panel('monitoring')}{panel('alerts')}</div>{snapshotPanel}</>}
        {page==='health'&&<div className="overview">{pipeline}{snapshotPanel}</div>}
        {roles.map(role=>page===role?panel(role):null)}
      </main>
    </div></div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
