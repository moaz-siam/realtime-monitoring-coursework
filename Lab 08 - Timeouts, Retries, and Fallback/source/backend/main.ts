import 'reflect-metadata';
import {Controller, Get, Module, Req, Res} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import type {NestExpressApplication} from '@nestjs/platform-express';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {resolve} from 'node:path';
import {fixture, snapshotSchema, type Fault, type Snapshot} from '../contracts/snapshot.js';
import {schedule} from './schedule.js';

const enabled = process.env.ENABLE_FAULT_FIXTURE === '1';
const streamId = 'lab08-simulated-stream-v1';
let inFlight = 0;
const concurrencyLimit = 16;

@Controller()
class SnapshotController {
  @Get('/api/snapshot')
  async get(@Req() request: IncomingMessage, @Res() response: ServerResponse) {
    const query = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams;
    const runId = query.get('runId') ?? 'demo';
    const logicalId = query.get('logicalId') ?? 'demo';
    const condition = query.get('condition') ?? 'baseline';
    const scenario = query.get('scenario') ?? 'setup';
    const rawAttempt = query.get('attemptIndex') ?? '0';
    const requestId = query.get('requestId') ?? 'demo';
    const validId = (value: string) => /^[a-zA-Z0-9-]{1,80}$/.test(value);
    const slot = schedule.slots.find(item => item.logicalId === logicalId);
    const send = (status: number, body: unknown) => {
      response.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
      response.end(JSON.stringify(body));
    };
    if (![runId, logicalId, requestId].every(validId) || !['baseline','protected'].includes(condition)
        || !/^[0-3]$/.test(rawAttempt)
        || !['paired','setup','offline','recovery','forced-error'].includes(scenario)
        || (scenario === 'paired' && (!enabled || !slot))
        || (scenario === 'forced-error' && !enabled)) {
      send(400, {error: 'invalid fixture request'});
      return;
    }
    const attemptIndex = Number(rawAttempt);
    const fault: Fault = scenario === 'paired' && slot ? slot.attempts[attemptIndex].action
      : scenario === 'forced-error' ? 'http-503' : 'none';
    const start = Date.now();
    const log = {runId, condition, scenario, logicalId, requestId, attemptIndex, receivedAtEpochMs: start,
      startedAtEpochMs: start, plannedFault: fault, plannedDelayMs: fault === 'delay-1500' ? fixture.delayMs : 0};
    const emit = (outcome: string, status: number | null, disconnected: boolean, delayMs: number) =>
      console.log('SERVER_ATTEMPT '+JSON.stringify({...log, outcome, status, disconnected, actualDelayMs: delayMs,
        endedAtEpochMs: Date.now()}));
    if (inFlight >= concurrencyLimit) {
      send(503, {error: 'fixture capacity reached'});
      emit('capacity-limit', 503, false, 0);
      return;
    }
    inFlight++;
    try {
      if (fault === 'delay-1500') {
        const complete = await new Promise<boolean>(resolveDelay => {
          const onClose = () => {
            clearTimeout(timer);
            resolveDelay(false);
          };
          const timer = setTimeout(() => {
            response.off('close', onClose);
            resolveDelay(true);
          }, fixture.delayMs);
          response.once('close', onClose);
        });
        if (!complete || response.destroyed) {
          emit('delay-cancelled-on-disconnect', null, true, Date.now()-start);
          return;
        }
      }
      if (fault === 'http-503') {
        send(503, {error: 'synthetic HTTP failure'});
        emit('injected-http-503', 503, false, 0);
        return;
      }
      const cursor = slot?.position ?? 0;
      const snapshot: Snapshot = {
        schemaVersion: snapshotSchema, snapshotId: `${streamId}-${logicalId}`, snapshotAtEpochMs: Date.now(),
        streamId, cursor, sources: {
          analytics: {eventsPerSecond: 10, p95LatencyMs: 12 + cursor % 5}, alerts: {activeAlerts: cursor % 3},
        },
      };
      const delayMs = fault === 'delay-1500' ? snapshot.snapshotAtEpochMs-start : 0;
      send(200, snapshot);
      emit(fault === 'delay-1500' ? 'delayed-http-200' : 'http-200', 200, false, delayMs);
    } finally {
      inFlight--;
    }
  }
}

@Module({controllers: [SnapshotController]})
class AppModule {}

async function start() {
  const configured = process.env.LAB08_PORT ?? '4338';
  if (!/^\d{1,5}$/.test(configured) || Number(configured) > 65535) throw new Error('Invalid LAB08_PORT');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {logger: ['error', 'warn']});
  app.enableShutdownHooks();
  app.useStaticAssets(resolve(import.meta.dirname, '../frontend'));
  await app.listen(Number(configured), '127.0.0.1');
  console.log('LAB08_READY '+JSON.stringify({url: await app.getUrl(), fixtureEnabled: enabled}));
}

start().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
