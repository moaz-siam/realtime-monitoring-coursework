import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSchedule} from '../dist/backend/schedule.js';
import {cacheKey, readCached, isSnapshot, snapshotSchema} from '../dist/contracts/snapshot.js';
import {aggregate} from '../scripts/summarize.mjs';

test('fixture is deterministic, paired by position and exactly 30% injected initially',()=>{
  const a=makeSchedule();
  assert.deepEqual(a,makeSchedule());
  assert.equal(a.seed,202608);
  assert.equal(a.slots.length,20);
  assert.equal(new Set(a.initialPermutation).size,20);
  assert.equal(new Set(a.slots.map(slot=>slot.logicalId)).size,20);
  const initial=a.slots.map(slot=>slot.attempts[0].action);
  assert.equal(initial.filter(x=>x==='http-503').length,3);
  assert.equal(initial.filter(x=>x==='delay-1500').length,3);
  assert.equal(a.retryProbability,0.30);
  for(const slot of a.slots) assert.deepEqual(slot.attempts.map(attempt=>attempt.attemptIndex),[0,1,2,3]);
});

const cachedFixture={
  version:1,
  fetchedAtEpochMs:10,
  snapshot:{
    schemaVersion:snapshotSchema,snapshotId:'demo-id',snapshotAtEpochMs:9,
    streamId:'demo-stream',cursor:0,sources:{
      analytics:{eventsPerSecond:10,p95LatencyMs:12},alerts:{activeAlerts:0},
    },
  },
};
const parse=value=>readCached({getItem:key=>{
  assert.equal(key,cacheKey);
  return value;
}});
test('storage validation preserves timestamps, rejects missing, malformed or invalid snapshot records',()=>{
  assert.deepEqual(parse(JSON.stringify(cachedFixture)),cachedFixture);
  assert.equal(parse(null),null);
  assert.equal(parse('invalid'),null);
  assert.equal(parse(JSON.stringify({...cachedFixture,version:2})),null);
  assert.equal(parse(JSON.stringify({...cachedFixture,fetchedAtEpochMs:0})),null);
  assert.equal(parse(JSON.stringify({...cachedFixture,fetchedAtEpochMs:Date.now()+10000})),null);
  assert.equal(isSnapshot({...cachedFixture.snapshot,cursor:-5}),false);
  assert.equal(isSnapshot({...cachedFixture.snapshot,sources:{}}),false);
});

function example(condition) {
  const logicals=[];const attempts=[];
  for(let i=0;i<20;i++) {
    const logicalId=`request-${i}`;
    const protectedMode=condition==='protected';
    const seq=protectedMode&&i===0?['timeout','http-error','http-error','http-error']:
      protectedMode&&i===1?['timeout','fresh']:i===0||i===2?['http-error']:['fresh'];
    const freshSuccess=seq.at(-1)==='fresh';
    for(const [attemptIndex,attemptOutcome] of seq.entries()) {
      const abortTriggered=attemptOutcome==='timeout';
      const delayed=abortTriggered||i===3;
      attempts.push({condition,logicalId,attemptIndex,attemptOutcome,abortTriggered,
        httpStatus:abortTriggered?null:attemptOutcome==='http-error'?503:200,
        serverReceived:true,faultObserved:delayed?'delay-1500':attemptOutcome==='http-error'?'http-503':'none',
        faultPlanned:delayed?'delay-1500':attemptOutcome==='http-error'?'http-503':'none',
        serverOutcome:abortTriggered?'delay-cancelled-on-disconnect':'http-200'});
    }
    logicals.push({condition,logicalId,elapsedMs:i+1,attemptCount:seq.length,retryCount:seq.length-1,
      timeoutCount:seq.filter(x=>x==='timeout').length,freshSuccess,
      displayOutcome:freshSuccess?'fresh':protectedMode&&i===0?'stale':'unavailable',watchdogCensored:false});
  }
  return {logicals,attempts};
}

test('summary partitions fresh, stale and unavailable and uses server-received denominator',()=>{
  const baseline=example('baseline');
  const a=aggregate(baseline.logicals,baseline.attempts,'baseline');
  const protectedExample=example('protected');
  const b=aggregate(protectedExample.logicals,protectedExample.attempts,'protected');
  assert.equal(a.attempts,20);
  assert.equal(a.freshSuccesses,18);
  assert.equal(a.unavailableResults,2);
  assert.equal(a.staleFallbackDisplays,0);
  assert.equal(b.freshSuccesses,18);
  assert.equal(b.networkFailures,2);
  assert.equal(b.staleFallbackDisplays,1);
  assert.equal(b.unavailableResults,1);
  assert.equal(b.attempts,24);
  assert.equal(b.retries,4);
  assert.equal(b.actualTimeouts,2);
  assert.equal(b.injectedFaultsObserved,7);
  assert.equal(b.observedFaultRatePct,29.167);
  assert.equal(b.attemptFailures,6);
  assert.equal(b.medianElapsedMs,10.5);
});

test('summary rejects missing trials, inconsistent display classification and a fifth attempt',()=>{
  const {logicals,attempts}=example('protected');
  assert.throws(()=>aggregate(logicals.slice(1),attempts,'protected'));
  assert.throws(()=>aggregate([{...logicals[0],displayOutcome:'fresh'},...logicals.slice(1)],attempts,'protected'));
  const extra={...attempts[3],attemptIndex:4};
  assert.throws(()=>aggregate([{...logicals[0],attemptCount:5,retryCount:4},...logicals.slice(1)],
    [...attempts.slice(0,4),extra,...attempts.slice(4)],'protected'));
});
