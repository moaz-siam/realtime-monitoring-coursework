import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { isUpdate, sourceIds, transports, type SourceId, type Transport, type Update } from "../contracts/telemetry";
import { connect, type ConnectionStatus } from "./transport";
import "./styles.css";

const query = new URLSearchParams(location.search);
const isBenchmark = query.get("benchmark") === "1";
const labels: Record<Transport, string> = { rest: "REST polling", sse: "Server-Sent Events", ws: "WebSocket" };
const descriptions: Record<Transport, string> = {
  rest: "The browser checks for new events every second.",
  sse: "The server pushes updates over one HTTP event stream.",
  ws: "The server pushes updates over a native WebSocket connection.",
};

type View = Partial<Record<SourceId, Update>>;
interface Receipt {
  runId: string;
  transport: Transport;
  eventId: string;
  sequence: number;
  cursor: number;
  deliveryIndex: number;
  producedAtEpochMs: number;
  receivedAtEpochMs: number;
  receiptElapsedMs: number;
  latencyMs: number;
  duplicate: boolean;
}
interface Note {
  epochMs: number;
  transport: Transport;
  status: ConnectionStatus;
  reason?: string;
}

declare global {
  interface Window {
    lab2?: {
      read: () => { receipts: Receipt[]; notes: Note[]; invalid: number };
      stop: () => void;
    };
  }
}

function Dashboard() {
  const initial = query.get("transport") as Transport;
  const [transport, setTransport] = useState<Transport>(transports.includes(initial) ? initial : "rest");
  const [status, setStatus] = useState<ConnectionStatus>("Connecting");
  const [error, setError] = useState("");
  const [view, setView] = useState<View>({});
  const [current, setCurrent] = useState<Update>();
  const [count, setCount] = useState(0);

  const cursor = useRef({ streamId: query.get("streamId") ?? "", after: 0 });
  const seen = useRef(new Set<string>());
  const record = useRef<{ receipts: Receipt[]; notes: Note[]; invalid: number }>({ receipts: [], notes: [], invalid: 0 });
  const deliveryIndex = useRef(0);

  useEffect(() => {
    const firstPoll = query.get("firstPollAt");
    const stop = connect({
      transport,
      firstPollAt: isBenchmark && firstPoll ? Number(firstPoll) : undefined,
      cursor: () => cursor.current,
      reset: ({ streamId, cursor: head, earliestCursor }) => {
        const previous = cursor.current;
        if (streamId !== previous.streamId) {
          cursor.current = { streamId, after: 0 };
          seen.current.clear();
          setView({});
          setCount(0);
          setCurrent(undefined);
        }
        if (previous.after > head || cursor.current.after < earliestCursor - 1) {
          cursor.current = { streamId, after: Math.max(0, earliestCursor - 1) };
        }
      },
      onStatus: (next, reason) => {
        setStatus(next);
        setError(reason ?? "");
        const notes = record.current.notes;
        const last = notes.at(-1);
        if (isBenchmark && (last?.status !== next || last.transport !== transport)) {
          notes.push({ epochMs: Date.now(), transport, status: next, reason });
        }
      },
      onPayload: (body, receivedAtEpochMs, receiptElapsedMs) => {
        let data: unknown;
        try {
          data = JSON.parse(body);
        } catch {
          record.current.invalid += 1;
          setError("Update could not be decoded");
          return;
        }
        const updates = (Array.isArray(data) ? data : [data]).filter((entry) => {
          if (isUpdate(entry)) return true;
          record.current.invalid += 1;
          setError("Update did not match the event contract");
          return false;
        }) as Update[];
        for (const update of updates) {
          const { streamId, cursor: position, event } = update;
          if (cursor.current.streamId !== streamId) {
            cursor.current = { streamId, after: 0 };
            seen.current.clear();
            setView({});
            setCount(0);
          }
          const duplicate = seen.current.has(event.eventId) || position <= cursor.current.after;
          deliveryIndex.current += 1;
          if (isBenchmark) {
            record.current.receipts.push({
              runId: event.runId, transport, eventId: event.eventId, sequence: event.sequence,
              cursor: position, deliveryIndex: deliveryIndex.current, producedAtEpochMs: event.producedAtEpochMs,
              receivedAtEpochMs, receiptElapsedMs, latencyMs: receivedAtEpochMs - event.producedAtEpochMs, duplicate,
            });
          }
          if (duplicate) continue;
          seen.current.add(event.eventId);
          if (seen.current.size > 4096) seen.current.delete(seen.current.values().next().value!);
          cursor.current.after = position;
          setView((previous) => ({ ...previous, [event.sourceId]: update }));
          setCurrent(update);
          setCount((value) => value + 1);
        }
      },
    });
    if (isBenchmark) window.lab2 = { read: () => record.current, stop };
    return stop;
  }, [transport]);

  return (
    <main>
      <header>
        <p className="kicker">Lab 02 · Web Communication Paradigms</p>
        <h1>Live infrastructure telemetry</h1>
        <p className="intro">Synthetic service metrics from one shared update stream.</p>
      </header>
      <section className="controls" aria-label="Connection settings">
        <div>
          <label htmlFor="transport">Transport</label>
          <select id="transport" value={transport} onChange={(event) => setTransport(event.target.value as Transport)}>
            {transports.map((key) => <option value={key} key={key}>{labels[key]}</option>)}
          </select>
          <p>{descriptions[transport]}</p>
        </div>
        <div className="state" role="status">
          <span className={`status ${status.toLowerCase()}`} data-testid="connection-status">{status}</span>
          {error && <p>{error}</p>}
        </div>
      </section>
      <section className="summary" aria-label="Current stream">
        <div><span>Events received</span><strong data-testid="event-count">{count}</strong></div>
        <div><span>Latest sequence</span><strong>{current?.event.sequence ?? "—"}</strong></div>
        <div><span>Last update</span><strong>{current ? new Date(current.event.producedAtEpochMs).toLocaleTimeString() : "—"}</strong></div>
      </section>
      <section className="services" aria-label="Services">
        {sourceIds.map((sourceId) => {
          const latest = view[sourceId]?.event.payload;
          return <article className="service" key={sourceId}>
            <h2>{sourceId.toUpperCase()}</h2>
            {latest ? <>
              <p className={`service-status ${latest.status}`}>{latest.status}</p>
              <dl>
                <div><dt>CPU</dt><dd>{latest.cpuPct}%</dd></div>
                <div><dt>Memory</dt><dd>{latest.memoryPct}%</dd></div>
                <div><dt>Response</dt><dd>{latest.responseTimeMs} ms</dd></div>
              </dl>
            </> : <p>Waiting for a service update.</p>}
          </article>;
        })}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Dashboard />);
