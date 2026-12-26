import type { Transport } from "../contracts/telemetry";

export type ConnectionStatus = "Connecting" | "Connected" | "Disconnected";

interface ClientOptions {
  transport: Transport;
  firstPollAt?: number;
  cursor: () => { streamId: string; after: number };
  reset: (state: { streamId: string; cursor: number; earliestCursor: number }) => void;
  onStatus: (status: ConnectionStatus, reason?: string) => void;
  onPayload: (body: string, receivedAtEpochMs: number, receiptElapsedMs: number) => void;
}

export function connect(options: ClientOptions) {
  const { transport, onStatus, onPayload } = options;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closeStream: (() => void) | undefined;
  const requests = new AbortController();
  let target = options.firstPollAt ?? Date.now();

  const query = () => {
    const { streamId, after } = options.cursor();
    return new URLSearchParams({ streamId, after: String(after) });
  };
  const deliver = (payload: string) => onPayload(payload, Date.now(), performance.now());

  async function refreshCursor() {
    const response = await fetch("/health", { cache: "no-store", signal: requests.signal });
    if (!response.ok) throw new Error(`Health request returned HTTP ${response.status}`);
    const state = await response.json();
    if (!stopped) options.reset(state);
  }

  function reconnect(reason: string) {
    if (stopped) return;
    onStatus("Disconnected", reason);
    timer = setTimeout(async () => {
      try {
        await refreshCursor();
        if (!stopped) openStream();
      } catch {
        reconnect("Waiting for the update service");
      }
    }, 1000);
  }

  async function poll() {
    try {
      const response = await fetch(`/api/updates?${query()}`, { cache: "no-store", signal: requests.signal });
      if (response.status === 409) await refreshCursor();
      if (!response.ok) throw new Error(`Polling returned HTTP ${response.status}`);
      const body = await response.text();
      if (!stopped) {
        deliver(body);
        onStatus("Connected");
      }
    } catch (error) {
      if (!stopped) onStatus("Disconnected", error instanceof Error ? error.message : "Polling failed");
    } finally {
      if (!stopped) {
        do { target += 1000; } while (target <= Date.now());
        timer = setTimeout(poll, target - Date.now());
      }
    }
  }

  function openStream() {
    if (transport === "sse") {
      const stream = new EventSource(`/api/updates/sse?${query()}`);
      closeStream = () => stream.close();
      stream.onopen = () => { if (!stopped) onStatus("Connected"); };
      stream.onmessage = ({ data }) => { if (!stopped) deliver(data); };
      stream.onerror = () => {
        stream.close();
        reconnect("Event stream closed");
      };
      return;
    }

    const url = new URL(`/api/updates/ws?${query()}`, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    closeStream = () => socket.close();
    socket.onopen = () => { if (!stopped) onStatus("Connected"); };
    socket.onmessage = ({ data }) => { if (!stopped && typeof data === "string") deliver(data); };
    socket.onclose = () => reconnect("WebSocket closed");
  }

  onStatus("Connecting");
  if (transport === "rest") timer = setTimeout(poll, Math.max(0, target - Date.now()));
  else openStream();

  return () => {
    stopped = true;
    clearTimeout(timer);
    requests.abort();
    closeStream?.();
  };
}
