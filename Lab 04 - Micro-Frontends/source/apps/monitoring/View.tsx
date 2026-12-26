import {Panel} from "../../shared/Panel";
import type {PanelProps} from "../../shared/contract";
export default function Monitoring({events, onReady}: PanelProps) {
  const latest = new Map(events.map(event => [event.sourceId,event]));
  return <Panel title="Monitoring" onReady={onReady}>
    {latest.size ? <ul className="metrics">{[...latest.values()].map(({sourceId,payload}) =>
      <li key={sourceId}><div className="metric-title"><strong>{sourceId.toUpperCase()}</strong><span className={payload.status}>{payload.status}</span></div>
        <dl><div><dt>CPU</dt><dd>{payload.cpuPct}%</dd></div><div><dt>Memory</dt><dd>{payload.memoryPct}%</dd></div><div><dt>Response</dt><dd>{payload.responseTimeMs} ms</dd></div></dl></li>)}</ul> : <p>No service updates.</p>}
  </Panel>;
}
