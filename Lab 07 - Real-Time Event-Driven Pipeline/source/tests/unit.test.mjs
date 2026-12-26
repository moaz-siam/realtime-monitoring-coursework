import assert from "node:assert/strict";
import {test} from "node:test";
import {makeFixture,isEvent,isResult,processEvent} from "../dist/contracts/events.js";
import {distribution,reconcile,inside} from "../scripts/metrics.mjs";

test("deterministic payload, unique IDs and valid schema",()=>{
  const a=makeFixture("unit-fixture",202607),b=makeFixture("unit-fixture",202607);
  const events=Array.from({length:30},(_,index)=>{
    const value=a(1_000_000+index);assert.deepEqual(value,b(1_000_000+index));assert.ok(isEvent(value));return value;
  });
  assert.equal(new Set(events.map(event=>event.eventId)).size,30);
  assert.equal(isEvent({...events[0],eventId:"incorrect"}),false);
});
test("both consumer outputs retain the source ID and Alerts emits normal results",()=>{
  const event=makeFixture("unit-fixture",202607)(1_000_000);
  event.payload={cpuPct:22,memoryPct:30,responseTimeMs:32,status:"ok"};
  for (const role of ["analytics","alerts"]) {
    const result=processEvent(event,role,1_000_001);
    assert.ok(isResult(result));assert.equal(result.eventId,event.eventId);assert.equal(result.payload.status,"ok");
  }
  event.payload.responseTimeMs=500;
  assert.equal(processEvent(event,"alerts",1_000_001).payload.status,"error");
});
test("reconciliation separates missing, extra and duplicate IDs",()=>{
  const records=(...ids)=>ids.map(eventId=>({eventId}));
  assert.deepEqual(reconcile(records("a","b"),records("a","a","x")),{
    received:1,missing:["b"],extra:["x"],duplicates:["a"],duplicateCount:1,
  });
});
test("nearest-rank p95, pooled median and half-open window",()=>{
  assert.deepEqual(distribution([1,4,7,8]),{samples:4,meanMs:5,medianMs:5.5,p95Ms:8,minMs:1,maxMs:8});
  assert.throws(()=>distribution([-1]));
  assert.equal(distribution([]).samples,0);
  assert.ok(inside(5,5,10));assert.equal(inside(10,5,10),false);
});
