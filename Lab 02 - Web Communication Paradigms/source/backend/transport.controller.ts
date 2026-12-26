import { Body, Controller, Get, NotFoundException, Post, Query, Req, Res } from "@nestjs/common";
import type { IncomingMessage, ServerResponse } from "node:http";
import { encodeBatch, encodeSse, type EncodedUpdate } from "./encoding.js";
import { TelemetryService, type RunOptions } from "./telemetry.service.js";

@Controller()
export class TransportController {
  constructor(private readonly telemetry: TelemetryService) {}

  @Get("/health")
  health() {
    return { ...this.telemetry.state, epochMs: Date.now() };
  }

  @Get("/api/updates")
  updates(
    @Query("streamId") streamId: string | undefined, @Query("after") after: string | undefined,
    @Res() response: ServerResponse,
  ) {
    const requestId = this.telemetry.nextId();
    this.telemetry.record({ transport: "rest", action: "request", requestId });
    const updates = this.telemetry.replay(streamId, Number(after ?? 0));
    const body = encodeBatch(updates);
    const bytes = Buffer.byteLength(body);
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": bytes,
    });
    response.end(body);
    this.telemetry.record({
      transport: "rest", action: "message", requestId, statusCode: 200,
      jsonBytes: bytes, appBytes: bytes, eventCount: updates.length,
    });
  }

  @Get("/api/updates/sse")
  sse(
    @Query("streamId") streamId: string | undefined, @Query("after") after: string | undefined,
    @Req() request: IncomingMessage, @Res() response: ServerResponse,
  ) {
    const transport = "sse";
    const requestId = this.telemetry.nextId();
    const connectionId = requestId;
    this.telemetry.record({ transport, action: "request", requestId });
    const replay = this.telemetry.replay(streamId, Number(request.headers["last-event-id"] ?? after ?? 0));
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store",
    });
    response.flushHeaders();
    this.telemetry.record({ transport, action: "open", connectionId, requestId, statusCode: 200 });
    const forward = (encoded: EncodedUpdate | null) => {
      if (!encoded || response.destroyed || response.writableEnded) {
        response.end();
        return;
      }
      const frame = encodeSse(encoded);
      const ready = response.write(frame);
      this.telemetry.record({
        transport, action: "message", connectionId, jsonBytes: Buffer.byteLength(encoded.json),
        appBytes: Buffer.byteLength(frame), eventCount: 1,
      });
      if (!ready) response.end();
    };
    const detach = this.telemetry.subscribe(forward);
    response.once("close", () => {
      detach();
      this.telemetry.record({ transport, action: "close", connectionId });
    });
    for (const event of replay) forward(event);
  }

  @Post("/internal/lab2/run")
  run(@Body() options: RunOptions, @Req() request: IncomingMessage) {
    this.assertBenchmark(request);
    return this.telemetry.startRun(options);
  }

  @Get("/internal/lab2/audit")
  audit(@Req() request: IncomingMessage) {
    this.assertBenchmark(request);
    return this.telemetry.audit;
  }

  private assertBenchmark(request: IncomingMessage) {
    if (!this.telemetry.benchmark || (request.headers.origin && request.headers.origin !== `http://${request.headers.host}`)) {
      throw new NotFoundException();
    }
  }
}
