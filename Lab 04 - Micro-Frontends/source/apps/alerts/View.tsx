import {Panel} from "../../shared/Panel";
import type {PanelProps} from "../../shared/contract";
export default function Alerts({events, acknowledged, acknowledge, onReady}: PanelProps) {
  const alerts = events.filter(event => event.payload.status !== "ok");
  return <Panel title="Alerts" onReady={onReady}>
    {alerts.length ? <ul className="alerts">{alerts.map(event => <li key={event.eventId}>
      <div><strong>{event.sourceId.toUpperCase()}</strong> <span className={event.payload.status}>{event.payload.status}</span>
      <div className="muted">{event.payload.responseTimeMs} ms · update {event.sequence}</div></div>
      <button disabled={acknowledged.has(event.eventId)} onClick={() => acknowledge(event.eventId)}>{acknowledged.has(event.eventId)?"Acknowledged":"Acknowledge"}</button>
    </li>)}</ul> : <p>No alerts for this selection.</p>}
  </Panel>;
}
