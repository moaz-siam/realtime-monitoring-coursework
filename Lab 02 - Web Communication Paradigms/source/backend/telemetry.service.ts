import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { type Transport } from "../contracts/telemetry.js";
import { encodeUpdate, type EncodedUpdate } from "./encoding.js";
import { fixture } from "./fixture.js";

export interface RunOptions {
  runId: string;
  seed: number;
  warmupEvents: number;
  measuredEvents: number;
  intervalMs: number;
  startDelayMs: number;
  drainMs: number;
}

export interface Schedule extends RunOptions {
  warmupStart: number;
  measuredStart: number;
  measuredEnd: number;
  drainEnd: number;
}

type Phase = "setup" | "warmup" | "measured" | "drain" | "after";
type Listener = (event: EncodedUpdate | null) => void;
type Action = "request" | "open" | "close" | "message" | "reset";
interface Traffic {
  transport: Transport;
  action: Action;
  requestId?: string;
  connectionId?: string;
  statusCode?: number;
  jsonBytes?: number;
  appBytes?: number;
  eventCount?: number;
  reason?: string;
}

const historyLimit = 4096;

function validOptions(candidate: RunOptions) {
  return candidate && typeof candidate.runId === "string" && /^[A-Za-z0-9-]{1,80}$/.test(candidate.runId) &&
    [
      [candidate.seed, 0, 2 ** 32 - 1], [candidate.warmupEvents, 0, 100],
      [candidate.measuredEvents, 1, 1000], [candidate.intervalMs, 20, 10000],
      [candidate.startDelayMs, 0, 15000], [candidate.drainMs, 0, 10000],
    ].every(([value, min, max]) => Number.isSafeInteger(value) && value >= min && value <= max);
}

@Injectable()
export class TelemetryService implements OnModuleInit, OnModuleDestroy {
  readonly benchmark = process.env.LAB2_BENCHMARK === "1";
  private readonly demoRunId = `demo-${randomUUID()}`;
  private timer?: ReturnType<typeof setTimeout>;
  private schedule?: Schedule;
  private history: EncodedUpdate[] = [];
  private readonly listeners = new Set<Listener>();
  private emitted: object[] = [];
  private traffic: object[] = [];
  private sequence = 0;
  private requestSequence = 0;

  onModuleInit() {
    if (!this.benchmark) {
      const source = fixture(this.demoRunId, 202602);
      const tick = () => {
        this.publish(source, "measured");
        this.timer = setTimeout(tick, 1000);
      };
      tick();
    }
  }

  onModuleDestroy() {
    this.cancelTimer();
    this.closeListeners();
  }

  private cancelTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private closeListeners() {
    for (const listener of this.listeners) listener(null);
    this.listeners.clear();
  }

  private phase(at: number): Phase {
    const run = this.schedule;
    if (!run || at >= run.drainEnd) return "after";
    if (at < run.warmupStart) return "setup";
    if (at < run.measuredStart) return "warmup";
    if (at < run.measuredEnd) return "measured";
    return "drain";
  }

  private publish(source: (epochMs: number) => EncodedUpdate["update"]["event"], sourcePhase: Phase) {
    const event = source(Date.now());
    this.sequence = event.sequence;
    const encoded = encodeUpdate({ streamId: event.runId, cursor: event.sequence, event });
    this.history.push(encoded);
    if (this.history.length > historyLimit) this.history.shift();
    if (this.benchmark) {
      this.emitted.push({
        ...event, phase: sourcePhase, observedPhase: this.phase(event.producedAtEpochMs),
        serializedUpdateBytes: Buffer.byteLength(encoded.json),
      });
    }
    for (const listener of this.listeners) listener(encoded);
  }

  startRun(options: RunOptions): Schedule {
    if (!validOptions(options)) throw new BadRequestException("Invalid benchmark run settings");
    this.cancelTimer();
    this.closeListeners();
    this.history = [];
    this.emitted = [];
    this.traffic = [];
    this.sequence = 0;
    this.requestSequence = 0;
    const warmupStart = Date.now() + options.startDelayMs;
    const monoStart = performance.now() + options.startDelayMs;
    const measuredStart = warmupStart + options.warmupEvents * options.intervalMs;
    const measuredEnd = measuredStart + options.measuredEvents * options.intervalMs;
    const schedule = { ...options, warmupStart, measuredStart, measuredEnd, drainEnd: measuredEnd + options.drainMs };
    this.schedule = schedule;
    const source = fixture(schedule.runId, schedule.seed);
    const total = schedule.warmupEvents + schedule.measuredEvents;
    const scheduleTick = (index: number) => {
      const due = monoStart + index * schedule.intervalMs;
      const delay = Math.max(0, Math.ceil(due - performance.now()));
      this.timer = setTimeout(() => {
        this.publish(source, index < schedule.warmupEvents ? "warmup" : "measured");
        if (index + 1 < total) scheduleTick(index + 1);
      }, delay);
    };
    scheduleTick(0);
    return schedule;
  }

  get state() {
    return { streamId: this.schedule?.runId ?? this.demoRunId, cursor: this.sequence, earliestCursor: this.history[0]?.update.cursor ?? 1, activeStreams: this.listeners.size };
  }

  get audit() {
    return { schedule: this.schedule, emitted: this.emitted, traffic: this.traffic, activeStreams: this.listeners.size };
  }

  nextId() {
    this.requestSequence += 1;
    return String(this.requestSequence);
  }

  record(traffic: Traffic) {
    if (!this.benchmark) return;
    const epochMs = Date.now();
    this.traffic.push({ runId: this.state.streamId, epochMs, phase: this.phase(epochMs), ...traffic });
  }

  replay(streamId: string | undefined, after: number) {
    if (!Number.isSafeInteger(after) || after < 0) throw new BadRequestException("Invalid cursor");
    if ((streamId && streamId !== this.state.streamId) || after > this.sequence ||
        after < (this.history[0]?.update.cursor ?? 1) - 1) {
      throw new ConflictException("Stream cursor reset required");
    }
    return this.history.filter(({ update }) => update.cursor > after);
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}
