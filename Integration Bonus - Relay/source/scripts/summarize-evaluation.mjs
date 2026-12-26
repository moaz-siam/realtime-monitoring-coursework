import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {project} from './config.mjs';
const names=process.argv.slice(2);
assert(names.length>0,'Pass one or more completed formal run IDs');
const csv=[];
for(const name of names){
  assert(/^relay-b-(base|load|fault)-\d+-[a-f0-9]{8}$/.test(name),'Use formal run IDs only');
  const path=resolve(project,'../results/raw',name);
  const read=file=>JSON.parse(readFileSync(resolve(path,file),'utf8'));
  const rows=file=>readFileSync(resolve(path,file+'.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const run=read('profile.json');
  assert.equal(run.status,'complete');
  const sent=rows('producer').filter(row=>row.phase==='measured'&&row.publishState==='sent');
  const confirmed=rows('producer').filter(row=>row.phase==='measured'&&row.publishState==='confirmed');
  const ids=new Set(confirmed.map(row=>row.eventId));
  const matched=(name,filter)=>new Set(rows(name).filter(row=>ids.has(row.eventId)&&filter(row)).map(row=>row.eventId));
  const analytics=matched('analytics-journal',()=>true),alerts=matched('alerts-journal',()=>true);
  const analyticTimes=new Map(rows('analytics-journal').map(row=>[row.eventId,row.processedAtEpochMs]));
  const alertTimes=new Map(rows('alerts-journal').map(row=>[row.eventId,row.processedAtEpochMs]));
  const joined=matched('gateway',row=>row.action==='paired');
  const browser=rows('browser');
  const queues=rows('health');
  const peakAnalyticsReady=Math.max(0,...queues.map(row=>row.queues?.analytics?.ready??0));
  const stats=input=>{
    const xs=[...input].sort((a,b)=>a-b);
    if(!xs.length) return [null,null,null];
    return [xs.reduce((sum,v)=>sum+v,0)/xs.length,(xs[(xs.length-1)>>1]+xs[xs.length>>1])/2,
      xs[Math.ceil(.95*xs.length)-1]].map(value=>Number(value.toFixed(3)));
  };
  for(let client=1;client<=run.observedClientCount;client++){
    const clientId='client-'+client;
    const all=browser.filter(row=>row.clientId===clientId);
    const receipts=all.filter(row=>row.kind==='receipt'&&ids.has(row.eventId));
    const commits=all.filter(row=>row.kind==='commit'&&ids.has(row.eventId));
    const unique=new Set(receipts.map(row=>row.eventId)),committed=new Set(commits.map(row=>row.eventId));
    const deadline=sent[0].scheduledAtEpochMs+run.durationSeconds*1000;
    const within=new Set(receipts.filter(row=>row.receivedAtEpochMs<deadline).map(row=>row.eventId));
    const absent=run.phases['analytics-absent'],restart=run.phases['analytics-restart-requested'],ready=run.phases['analytics-ready'];
    const affected=absent&&restart?confirmed.filter(row=>row.publishStateAtEpochMs>=absent&&row.publishStateAtEpochMs<restart):[];
    const cohort=new Set(affected.map(row=>row.eventId));
    const got=receipts.filter(row=>cohort.has(row.eventId));
    const absentMissing=affected.length-new Set(got.map(row=>row.eventId)).size;
    const catchUpMs=affected.length&&!absentMissing&&ready?Math.max(0,Math.max(...got.map(row=>row.receivedAtEpochMs))-ready):null;
    const workerTimes=affected.map(row=>analyticTimes.get(row.eventId));
    const workerCatchUpMs=affected.length&&ready&&workerTimes.every(value=>Number.isFinite(value))
      ?Math.max(0,Math.max(...workerTimes)-ready):null;
    const absentAlertsBeforeRestart=affected.filter(row=>Number.isFinite(alertTimes.get(row.eventId))&&alertTimes.get(row.eventId)<restart).length;
    const [receiptMeanMs,receiptMedianMs,receiptP95Ms]=stats(receipts.map(row=>row.receivedAtEpochMs-row.producedAtEpochMs));
    const [commitMeanMs,commitMedianMs,commitP95Ms]=stats(commits.map(row=>row.committedAtEpochMs-row.producedAtEpochMs));
    csv.push({runId:name,profile:run.name,clientId,primary:clientId===run.primaryClientId,targetRate:run.targetRateHz,
      planned:sent.length,confirmed:ids.size,analytics:analytics.size,alerts:alerts.size,joined:joined.size,receipt:unique.size,
      committed:committed.size,rowVisibleCommits:commits.filter(row=>row.rowVisible).length,missingReceipt:ids.size-unique.size,duplicateFrames:all.filter(row=>row.kind==='duplicate').length,
      completedPerSecond:within.size/run.durationSeconds,drainOnly:unique.size-within.size,
      receiptMeanMs,receiptMedianMs,receiptP95Ms,commitMeanMs,commitMedianMs,commitP95Ms,peakAnalyticsReady,
      absentConfirmed:affected.length,absentAlertsBeforeRestart,absentMissing,workerCatchUpMs,catchUpMs});
  }
}
const keys=Object.keys(csv[0]);
writeFileSync(resolve(project,'../results/processed/evaluation.csv'),[keys.join(','),...csv.map(row=>keys.map(key=>row[key]??'').join(','))].join('\n')+'\n');
