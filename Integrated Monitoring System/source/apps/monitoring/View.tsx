import {time,type PanelProps} from '../../shared/contract';
export default function Monitoring({updates}:PanelProps){
  return <><h2>Recent events</h2>
    {updates.length ? <div className="table-scroll" tabIndex={0} aria-label="Recent events table">
      <table><thead><tr><th>UTC</th><th>Sequence</th><th>Service</th><th>Status</th><th>Response</th></tr></thead>
        <tbody>{updates.slice(-12).reverse().map(({event:{analytics:a}})=>
          <tr key={a.eventId} data-event-id={a.eventId}><td>{time(a.producedAtEpochMs)}</td>
            <td><details><summary>#{a.sequence}</summary><code>{a.eventId}</code></details></td>
            <td>{a.sourceId}</td><td><span className={'status '+a.payload.status}>{a.payload.status}</span></td>
            <td>{a.payload.responseTimeMs} ms</td></tr>)}</tbody></table>
    </div>:<p className="muted">Waiting for joined telemetry.</p>}</>;
}
