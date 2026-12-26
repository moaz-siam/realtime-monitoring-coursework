import {Component, lazy, Suspense, useMemo, useRef, useState, type ComponentType, type ReactNode} from "react";
import type {PanelProps, Role} from "./contract";
import {fixture, roles, select, sourceIds} from "./fixture.mjs";
import "./style.css";

export type Modules = Record<Role, () => Promise<{default: ComponentType<PanelProps>; revision?: string}>>;
const names: Record<Role,string> = {monitoring:"Monitoring",analytics:"Analytics",alerts:"Alerts"};
const initial = fixture();

class ModuleBoundary extends Component<{name:string; children:ReactNode},{failed:boolean}> {
  state = {failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  render() {
    return this.state.failed ? <p className="panel error" role="alert">{this.props.name} is unavailable.</p> : this.props.children;
  }
}

export function dashboard(modules: Modules) {
  const loadPanel = (role: Role) => lazy(async () => {
    const loaded = await modules[role]();
    return {default: (props:PanelProps) => <div data-revision={loaded.revision ?? "1.0.0"}><loaded.default {...props}/></div>};
  });
  const panels = {monitoring:loadPanel("monitoring"),analytics:loadPanel("analytics"),alerts:loadPanel("alerts")};

  return function Dashboard() {
    const [source, setSource] = useState("all");
    const [acknowledged, setAcknowledged] = useState<ReadonlySet<string>>(new Set());
    const committed = useRef(new Set<Role>());
    const ready = useMemo(() => Object.fromEntries(roles.map(role => [role, () => {
      if (committed.current.has(role)) return;
      committed.current.add(role);
      performance.mark(`module-${role}-ready`);
      if (committed.current.size === roles.length) requestAnimationFrame(() => {
        performance.mark("dashboard-ready");
        document.documentElement.dataset.dashboardReady="true";
      });
    }])), []);
    const events = select(initial, source);
    return <main>
      <header><h1>Infrastructure dashboard</h1><p>Synthetic telemetry · {events.length} updates</p></header>
      <div className="controls"><label htmlFor="source">Service</label><select id="source" value={source} onChange={event => setSource(event.target.value)}>
        <option value="all">All services</option>{sourceIds.map(id => <option key={id} value={id}>{id.toUpperCase()}</option>)}
      </select></div>
      <div className="dashboard">{roles.map(role => {
        const View = panels[role];
        return <div data-role={role} key={role}><ModuleBoundary name={names[role]}><Suspense fallback={<p className="panel" role="status">Loading {names[role]}…</p>}>
          <View events={events} acknowledged={acknowledged} acknowledge={id => setAcknowledged(previous => new Set([...previous,id]))} onReady={ready[role]}/>
        </Suspense></ModuleBoundary></div>;
      })}</div>
    </main>;
  };
}
