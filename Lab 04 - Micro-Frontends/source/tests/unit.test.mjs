import {test} from "node:test";
import assert from "node:assert/strict";
import {fixture,select,mean} from "../shared/fixture.mjs";
import {javascriptTotals,statistics} from "../scripts/statistics.mjs";
test("fixture is repeatable and updates each simulated service in order",()=>{
  const events=fixture();
  assert.deepEqual(events,fixture(202604));
  assert.equal(new Set(events.map(row=>row.eventId)).size,9);
  assert.deepEqual(events.slice(0,3).map(row=>row.sourceId),["api","worker","store"]);
  assert.notDeepEqual(events,fixture(202605));
});
test("filter and response aggregation cover a selected source and empty state",()=>{
  const events=fixture();
  assert.equal(select(events,"all").length,9);
  assert.equal(select(events,"api").length,3);
  assert.equal(select(events,"unknown").length,0);
  assert.equal(mean([]),null);
  assert.equal(mean([5,10,15]),10);
});
test("timing summary rejects missing values and reports sample distribution",()=>{
  assert.deepEqual(statistics([5,3,1,2,4]),{count:5,mean:3,median:3,min:1,max:5});
  assert.throws(()=>statistics([null]));
  assert.throws(()=>statistics([]));
});
test("distinct JS requests for one URL still transfer bytes and duplicate IDs are invalid",()=>{
  const a={mime:"text/javascript",requestId:"1",url:"http://local/a.js",encodedBodyBytes:7,transferBytes:10};
  assert.deepEqual(javascriptTotals([a,{...a,requestId:"2"}]),{jsRequests:2,uniqueJsUrls:1,encodedJsBodyBytes:14,jsTransferBytes:20});
  assert.throws(()=>javascriptTotals([a,a]));
  assert.throws(()=>javascriptTotals([{...a,failure:"connection closed"}]));
});
