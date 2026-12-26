import {Panel} from "../../shared/Panel";
import {mean} from "../../shared/fixture.mjs";
import type {PanelProps} from "../../shared/contract";
export default function Analytics({events,onReady}: PanelProps) {
  const groups = Map.groupBy(events, event => event.sourceId);
  return <Panel title="Analytics" onReady={onReady}>
    {groups.size ? <table><caption>Mean response by service</caption><thead><tr><th scope="col">Service</th><th scope="col">Mean (ms)</th><th scope="col">Events</th></tr></thead>
    <tbody>{[...groups].map(([service,items]) => <tr key={service}><th scope="row">{service.toUpperCase()}</th><td>{mean(items.map(item => item.payload.responseTimeMs))?.toFixed(1)}</td><td>{items.length}</td></tr>)}</tbody></table> : <p>No samples to aggregate.</p>}
  </Panel>;
}
