import {useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {isResult,type Update} from "../contracts/events";
import "./style.css";

const capture=new URLSearchParams(location.search).has("capture");
interface Receipt {eventId:string;streamId:string;cursor:number;receivedAtEpochMs:number;producedAtEpochMs:number;duplicate:boolean}
interface Status {state:string;epochMs:number}
declare global {interface Window {lab07?:{receipts:Receipt[];states:Status[];invalid:number}}}
const evidence={receipts:[] as Receipt[],states:[] as Status[],invalid:0};
if(capture) window.lab07=evidence;
type View=Record<string,Update>;

function Dashboard(){
  const [state,setState]=useState("Connecting");
  const [view,setView]=useState<View>({});
  const [received,setReceived]=useState(0);
  const [last,setLast]=useState<number>();
  useEffect(()=>{
    const seen=new Set<string>();
    const url=new URL("/api/updates/ws",location.href);
    url.protocol=location.protocol==="https:"?"wss:":"ws:";
    const socket=new WebSocket(url);
    let active=true;
    const change=(next:string)=>{
      if(!active) return;
      if(capture) evidence.states.push({state:next,epochMs:Date.now()});
      setState(next);
    };
    socket.onopen=()=>change("Connected");
    socket.onclose=()=>change("Disconnected");
    socket.onerror=()=>change("Disconnected");
    socket.onmessage=({data})=>{
      const receivedAtEpochMs=Date.now();
      let update:Update;
      try {update=JSON.parse(data);} catch {evidence.invalid++;return;}
      if(!update || !isResult(update.event?.analytics)||!isResult(update.event?.alerts)||
        update.event.analytics.eventId!==update.event.alerts.eventId||
        update.event.analytics.consumerId!=="analytics"||update.event.alerts.consumerId!=="alerts"){
        evidence.invalid++;return;
      }
      const {eventId,producedAtEpochMs,sourceId}=update.event.analytics;
      const duplicate=seen.has(eventId);
      if(capture) evidence.receipts.push({eventId,streamId:update.streamId,cursor:update.cursor,receivedAtEpochMs,producedAtEpochMs,duplicate});
      if(duplicate) return;
      seen.add(eventId);
      if(seen.size>10000) seen.delete(seen.values().next().value!);
      setView(old=>old[sourceId]?.event.analytics.sequence>update.event.analytics.sequence?old:{...old,[sourceId]:update});
      setLast(receivedAtEpochMs);
      setReceived(value=>value+1);
    };
    return ()=>{active=false;socket.close();};
  },[]);
  return <main>
    <header><h1>Live event pipeline</h1><p>Synthetic telemetry · RabbitMQ → Analytics and Alerts → WebSocket</p></header>
    <section className="summary"><div><span>Connection</span><strong role="status">{state}</strong></div>
      <div><span>Complete events</span><strong data-testid="received">{received}</strong></div>
      <div><span>Last receipt</span><strong>{last?new Date(last).toLocaleTimeString():"—"}</strong></div></section>
    {!received && <p>Waiting for both consumers to report the first event.</p>}
    {state==="Disconnected" && <p role="alert">Live data is disconnected. Displayed values may be stale.</p>}
    <div className="cards">{Object.entries(view).sort(([a],[b])=>a.localeCompare(b)).map(([source,{event}])=>
      <article key={source}><h2>{source.toUpperCase()}</h2><p>Alerts: <strong>{event.alerts.payload.status==="ok"?"No alert":event.alerts.payload.status}</strong></p>
        <dl><dt>CPU</dt><dd>{event.analytics.payload.cpuPct}%</dd><dt>Memory</dt><dd>{event.analytics.payload.memoryPct}%</dd>
          <dt>Response</dt><dd>{event.analytics.payload.responseTimeMs} ms</dd><dt>Source sequence</dt><dd>{event.analytics.sequence}</dd></dl>
      </article>)}</div>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Dashboard/>);
