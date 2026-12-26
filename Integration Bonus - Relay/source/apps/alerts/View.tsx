import {useState} from 'react';
import {time,type PanelProps} from '../../shared/contract';
export default function Alerts({updates,acknowledged,acknowledge}:PanelProps){
  const [severity,setSeverity]=useState('all');
  const [pending,setPending]=useState<string|null>(null);
  const [error,setError]=useState('');
  const alerts=updates.filter(({event:{alerts}})=>alerts.payload.status!=='ok'&&
    (severity==='all'||severity===alerts.payload.status)).slice(-8).reverse();
  const act=async(id:string)=>{
    setPending(id);setError('');
    try {await acknowledge(id);}
    catch {setError('Acknowledgement could not be saved.');}
    finally {setPending(null);}
  };
  return <><div className="panel-heading"><h2>Recent alerts</h2>
    <label>Severity <select value={severity} onChange={event=>setSeverity(event.target.value)}>
      <option value="all">All</option><option value="error">Critical</option><option value="degraded">Warning</option>
    </select></label></div>
    {error&&<p role="alert">{error}</p>}
    {alerts.length?<ul className="alert-list">{alerts.map(({event:{alerts:a}})=>
      <li key={a.eventId} data-event-id={a.eventId}>
        <div><span className={'status '+a.payload.status}>{a.payload.status==='error'?'Critical':'Warning'}</span>
          <strong>{a.sourceId} · #{a.sequence}</strong><small>{time(a.producedAtEpochMs)} UTC</small></div>
        {acknowledged.includes(a.eventId)?<span className="muted">Acknowledged</span>:
          <button type="button" disabled={pending!==null} onClick={()=>void act(a.eventId)}>Acknowledge</button>}
      </li>)}</ul>:<p className="muted">No matching alerts in retained telemetry.</p>}</>;
}
