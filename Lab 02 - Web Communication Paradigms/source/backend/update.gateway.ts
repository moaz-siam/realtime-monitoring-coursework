import { OnGatewayConnection, WebSocketGateway } from "@nestjs/websockets";
import type { IncomingMessage } from "node:http";
import { WebSocket } from "ws";
import type { EncodedUpdate } from "./encoding.js";
import { TelemetryService } from "./telemetry.service.js";

@WebSocketGateway({ path: "/api/updates/ws", perMessageDeflate: false })
export class UpdateGateway implements OnGatewayConnection {
  constructor(private readonly telemetry: TelemetryService) {}

  handleConnection(socket: WebSocket, request: IncomingMessage) {
    const transport = "ws";
    const connectionId = this.telemetry.nextId();
    this.telemetry.record({ transport, action: "request", requestId: connectionId });
    if (request.headers.origin && request.headers.origin !== `http://${request.headers.host}`) {
      socket.close(1008, "Unexpected origin");
      return;
    }
    this.telemetry.record({ transport, action: "open", connectionId, requestId: connectionId, statusCode: 101 });
    socket.once("close", () => this.telemetry.record({ transport, action: "close", connectionId }));
    let replay: EncodedUpdate[];
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      replay = this.telemetry.replay(url.searchParams.get("streamId") ?? undefined, Number(url.searchParams.get("after") ?? 0));
    } catch {
      this.telemetry.record({ transport, action: "reset", connectionId });
      socket.close(4001, "Stream cursor reset required");
      return;
    }
    const forward = (encoded: EncodedUpdate | null) => {
      if (!encoded || socket.bufferedAmount > 64 * 1024) {
        socket.close(1012, "Reconnect with cursor");
        return;
      }
      if (socket.readyState !== WebSocket.OPEN) return;
      socket.send(encoded.json, (error) => { if (error) socket.terminate(); });
      const bytes = Buffer.byteLength(encoded.json);
      this.telemetry.record({
        transport, action: "message", connectionId, jsonBytes: bytes, appBytes: bytes, eventCount: 1,
      });
    };
    const detach = this.telemetry.subscribe(forward);
    socket.once("close", detach);
    socket.on("error", () => socket.terminate());
    for (const event of replay) forward(event);
  }
}
