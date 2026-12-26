import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {project} from './config.mjs';
import {cdn,expectedChart} from './browser.mjs';

const id=process.argv[2];
assert(/^relay-smoke-\d+-[a-f0-9]{8}$/.test(id??''),'Supply a completed smoke run ID');
const lab=resolve(project,'..'), directory=resolve(lab,'results/raw',id);
const json=file=>JSON.parse(readFileSync(resolve(directory,file),'utf8'));
const lines=file=>readFileSync(resolve(directory,file+'.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const proof=json('smoke.json');
assert.equal(proof.status,'complete');
const records=lines('producer').filter(row=>row.publishState==='confirmed');
const ids=new Set(records.map(row=>row.eventId));
assert.equal(ids.size,records.length);
const browser=lines('browser');
const gateway=lines('gateway');
const network=lines('network');
const traceCounts=Object.fromEntries(Object.entries({
  analytics:lines('analytics-journal'),alerts:lines('alerts-journal'),
  gateway:gateway.filter(row=>row.action==='paired'),
  receipts:browser.filter(row=>row.clientId==='primary'&&row.kind==='receipt'),
  commits:browser.filter(row=>row.clientId==='primary'&&row.kind==='commit'),
}).map(([name,rows])=>{
  const observed=new Set(rows.map(row=>row.eventId));
  assert.equal(observed.size,ids.size,name);
  assert.equal(rows.length,ids.size,name+' count');
  assert([...ids].every(id=>observed.has(id)),name+' ID mismatch');
  return [name,observed.size];
}));
const common=proof.checks.simultaneous.common;
assert(ids.has(common));
const cdnBody=network.find(row=>row.clientId==='primary'&&row.kind==='chart-body'&&row.url===cdn);
const fallback=network.find(row=>row.clientId==='cdn-blocked'&&row.kind==='chart-body'&&row.url.endsWith('/vendor/chart.umd.min.js'));
for(const body of [cdnBody,fallback]){
  assert.equal(body.status,200);
  assert.equal(body.decodedBytes,208522);
  assert.equal(body.sha256,expectedChart);
}
for(const role of ['monitoring','analytics','alerts']){
  assert(network.some(row=>row.clientId==='primary'&&row.kind==='response'&&row.status===200&&
    row.url.endsWith('/remoteEntry.js')&&new URL(row.url).port===String(json('run.json').ports[['monitoring','analytics','alerts'].indexOf(role)+1])));
}
const snapshot=browser.filter(row=>row.kind==='snapshot');
assert(snapshot.some(row=>row.profile==='transient'&&row.state==='fresh'&&
  row.attempts.map(attempt=>attempt.outcome).join(',')==='timeout,http-error,fresh'));
assert(snapshot.some(row=>row.clientId==='primary'&&row.profile==='unavailable'&&row.state==='stale'&&row.attempts.length===4));
assert(snapshot.some(row=>row.clientId==='primary'&&row.profile==='healthy'&&row.state==='stale'&&row.attempts.length===4));
assert(snapshot.some(row=>row.clientId==='cdn-blocked'&&row.profile==='healthy'&&row.state==='unavailable'&&!row.snapshot));
for(const clientId of ['primary','cdn-blocked']){
  assert.equal(network.filter(row=>row.clientId===clientId&&row.kind==='failed'&&row.url.includes('/api/snapshot')&&
    row.errorText==='net::ERR_INTERNET_DISCONNECTED').length,4);
}
const recovery=proof.checks.analyticsRecovery;
const mod=proof.checks.redeployment;
for(const unchanged of ['shell','monitoring','alerts']) assert.deepEqual(mod.before[unchanged],mod.after[unchanged]);
assert.notEqual(mod.before.analytics.digest,mod.after.analytics.digest);
const artifacts=Object.fromEntries(readdirSync(directory).sort().map(name=>[name,
  createHash('sha256').update(readFileSync(resolve(directory,name))).digest('hex')]));
const result={runId:id,scope:'functional only',confirmed:ids.size,traceCounts,sharedEventId:common,
  duplicateFrames:browser.filter(row=>row.clientId==='primary'&&row.kind==='duplicate').length,
  cdn:cdnBody,fallback,transportTransitions:proof.checks.transports,
  worker:{readyBeforeRestart:recovery.degraded.queues.analytics.ready,readyAfterCatchUp:recovery.recovered.queues.analytics.ready,
    publishedWhileAbsent:recovery.absentConfirmedIds.length,alertsCommittedWhileAbsent:recovery.absentAlertsCommittedBeforeRestart},
  redeployment:mod,snapshotStates:snapshot.map(row=>({scenario:row.profile,clientId:row.clientId,state:row.state,
    attemptOutcomes:row.attempts.map(a=>a.outcome),snapshotId:row.snapshot?.snapshotId??null})),artifacts};
writeFileSync(resolve(lab,'results/processed/smoke-summary.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({runId:id,confirmed:ids.size,traceCounts,cdn:cdnBody.protocol,worker:result.worker,artifacts:Object.keys(artifacts).length}));
