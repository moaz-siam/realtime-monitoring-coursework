import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const json=(directory,name)=>JSON.parse(readFileSync(resolve(directory,name),'utf8'));
const lines=(directory,name)=>readFileSync(resolve(directory,name),'utf8').trimEnd().split('\n').filter(Boolean).map(line=>JSON.parse(line));
const csvValue=value=>value==null?'':/[",\r\n]/.test(String(value))?`"${String(value).replaceAll('"','""')}"`:String(value);
function csv(path,rows) {
  assert(rows.length);
  const columns=Object.keys(rows[0]);
  const content=rows.map(row=>columns.map(column=>csvValue(row[column])).join(','));
  writeFileSync(path,[columns.join(','),...content].join('\n')+'\n');
}

const round=value=>Math.round(value*1000)/1000;
const count=(rows,check)=>rows.filter(check).length;
const conditions=['baseline','protected'];

export function aggregate(logicals,attempts,condition) {
  const logical=logicals.filter(row=>row.condition===condition);
  const attemptsForCondition=attempts.filter(row=>row.condition===condition);
  const elapsed=logical.map(row=>row.elapsedMs).sort((a,b)=>a-b);
  assert.equal(logical.length,20);
  assert.equal(new Set(logical.map(row=>row.logicalId)).size,20);
  assert(elapsed.every(value=>Number.isFinite(value)&&value>=0));
  for(const row of logical) {
    const observed=attemptsForCondition.filter(attempt=>attempt.logicalId===row.logicalId);
    assert.equal(observed.length,row.attemptCount);
    assert.deepEqual(observed.map(attempt=>attempt.attemptIndex),observed.map((_,index)=>index));
    assert(row.attemptCount<=(condition==='protected'?4:1));
    assert.equal(row.retryCount,Math.max(0,observed.length-1));
    assert.equal(row.timeoutCount,count(observed,attempt=>attempt.abortTriggered));
    assert.equal(row.freshSuccess,row.displayOutcome==='fresh');
    if(!row.watchdogCensored) {
      assert(row.attemptCount>=1);
      assert.equal(row.freshSuccess,observed.at(-1)?.attemptOutcome==='fresh');
    }
    assert(['fresh','stale','unavailable'].includes(row.displayOutcome));
  }
  const fresh=count(logical,row=>row.freshSuccess);
  const fallback=count(logical,row=>row.displayOutcome==='stale');
  const unavailable=count(logical,row=>row.displayOutcome==='unavailable');
  assert.equal(fresh+fallback+unavailable,20);
  const watchdog=count(logical,row=>row.watchdogCensored);
  if(condition==='baseline') {
    assert.equal(fallback,0);
    if(!watchdog) assert.equal(attemptsForCondition.length,20);
  }
  const received=attemptsForCondition.filter(row=>row.serverReceived);
  const faults=count(received,row=>row.faultObserved!=='none');
  assert(received.length>0 || watchdog);
  return {
    condition,logicalRequests:20,freshSuccesses:fresh,networkFailures:20-fresh,
    staleFallbackDisplays:fallback,unavailableResults:unavailable,attempts:attemptsForCondition.length,
    retries:logical.reduce((sum,row)=>sum+row.retryCount,0),actualTimeouts:count(attemptsForCondition,row=>row.abortTriggered),
    observedHttp503:count(attemptsForCondition,row=>row.httpStatus===503),
    attemptFailures:count(attemptsForCondition,row=>row.attemptOutcome!=='fresh'),
    serverReceived:received.length,plannedFaultAttempts:count(attemptsForCondition,row=>row.faultPlanned!=='none'),
    injectedFaultsObserved:faults,observedFaultRatePct:received.length?round(100*faults/received.length):null,
    meanElapsedMs:round(elapsed.reduce((a,b)=>a+b,0)/20),medianElapsedMs:round((elapsed[9]+elapsed[10])/2),
    minElapsedMs:round(elapsed[0]),maxElapsedMs:round(elapsed[19]),
    watchdogCensored:watchdog,serverCancelledDelays:count(received,row=>row.serverOutcome==='delay-cancelled-on-disconnect'),
    lateServerHttp200:count(received,row=>row.abortTriggered&&row.serverHttpStatus===200),
  };
}

function validateOffline(raw,net,server) {
  const transitions=lines(raw,'offline-transitions.jsonl');
  const summary=[];
  for(const row of transitions.filter(item=>item.scenario==='offline'||item.scenario==='recovery')) {
    const offline=row.scenario==='offline';
    const isSeeded=row.logicalId==='offline-seeded';
    const capture=transitions.find(item=>item.transition==='verified-display'&&item.label===(isSeeded?'seeded':'empty'));
    if(offline) {
      assert.equal(row.attempts.length,4);
      assert(row.attempts.every(attempt=>attempt.attemptOutcome==='network-error'&&!attempt.abortTriggered));
      assert.equal(row.displayOutcome,isSeeded?'stale':'unavailable');
      assert.equal(row.freshSuccess,false);
      assert(capture.storageBytesUnchanged);
      assert.deepEqual(capture.prior,row.cached);
      for(const attempt of row.attempts) {
        const events=net.filter(event=>event.identity.requestId===attempt.requestId);
        assert.equal(count(events,event=>event.event==='request'),1);
        assert.equal(count(events,event=>event.event==='failed'&&event.errorText==='net::ERR_INTERNET_DISCONNECTED'),1);
        assert(!server.has(attempt.requestId));
      }
    } else {
      assert(row.freshSuccess&&row.attempts.length===1&&server.get(row.attempts[0].requestId)?.status===200);
      const prior=transitions.find(item=>item.transition==='verified-display'&&item.label==='seeded');
      assert.notEqual(prior.prior.snapshot.snapshotId,row.cached.snapshot.snapshotId);
    }
    summary.push({case:row.logicalId,freshSuccess:row.freshSuccess,displayOutcome:row.displayOutcome,attempts:row.attempts.length,
      retries:row.attempts.length-1,actualTimeouts:count(row.attempts,attempt=>attempt.abortTriggered),
      serverAttempts:count(row.attempts,attempt=>server.has(attempt.requestId)),
      snapshotId:row.cached?.snapshot.snapshotId??null,snapshotAtEpochMs:row.cached?.snapshot.snapshotAtEpochMs??null,
      fetchedAtEpochMs:row.cached?.fetchedAtEpochMs??null,elapsedMs:round(row.elapsedMs),
      storageBytesUnchanged:offline?capture.storageBytesUnchanged:null});
  }
  assert.deepEqual(summary.map(row=>row.case),['offline-seeded','online-recovery','offline-empty']);
  return summary;
}

function figure(summary) {
  const bars=summary.flatMap((row,i)=>[
    {y:110+i*170,label:'Fresh successes',value:row.freshSuccesses,color:'#176960'},
    {y:146+i*170,label:'No fresh result',value:row.networkFailures,color:'#a64032'},
    {y:182+i*170,label:'Of failures: stale fallback',value:row.staleFallbackDisplays,color:'#69551a'},
  ]);
  const body=bars.map(({y,label,value,color})=>
    `<text x="20" y="${y+16}" font-size="15">${label}</text><rect x="209" y="${y}" width="${value*20}" height="22" rx="3" fill="${color}"/><text x="${221+value*20}" y="${y+16}" font-size="16" font-weight="700">${value}</text>`).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="415" viewBox="0 0 680 415" role="img" aria-labelledby="title subtitle">
<title id="title">Fresh results and failures by fetch mode</title>
<desc id="subtitle">20 requests per mode. Stale fallback is a breakdown of failed requests.</desc>
<rect width="680" height="415" fill="#f4f7fa"/>
<g font-family="system-ui,sans-serif" fill="#172c40">
<text x="20" y="33" font-size="25" font-weight="700">Snapshot reliability</text>
<text x="20" y="56" font-size="15">20 paired logical requests per mode</text>
<text x="20" y="93" font-size="18" font-weight="700">Without protection</text>
<text x="20" y="263" font-size="18" font-weight="700">With protection</text>
${body}
<text x="20" y="399" font-size="14">Offline scenarios are reported separately.</text>
</g></svg>\n`;
}

export function summarize(raw,lab) {
  const run=json(raw,'run.json');
  const plan=json(raw,'fault-schedule.json');
  assert.equal(run.profile,'benchmark');
  assert.equal(plan.seed,202608);
  assert.equal(count(plan.slots,slot=>slot.attempts[0].action==='http-503'),3);
  assert.equal(count(plan.slots,slot=>slot.attempts[0].action==='delay-1500'),3);
  const browserRows=lines(raw,'logical.jsonl');
  const serverRows=lines(raw,'server-attempts.jsonl');
  const net=lines(raw,'network.jsonl');
  const setups=lines(raw,'setup.jsonl').filter(row=>row.logicalId==='setup-seed');
  assert.equal(setups.length,2);
  assert(setups.every(row=>row.cachePersisted&&row.freshSuccess&&row.attempts.length===1));
  assert.deepEqual(setups[0].cached.snapshot.sources,setups[1].cached.snapshot.sources);
  const servers=new Map(serverRows.map(row=>[row.requestId,row]));
  assert.equal(servers.size,serverRows.length);
  const attempts=[];
  const logicals=[];
  assert.deepEqual(browserRows.map(row=>row.condition),conditions.flatMap(name=>Array(20).fill(name)));
  for(const condition of conditions) {
    assert.deepEqual(browserRows.filter(row=>row.condition===condition).map(row=>row.logicalId),plan.slots.map(slot=>slot.logicalId));
  }
  for(const row of browserRows) {
    assert.equal(row.runId,run.runId);
    const slot=plan.slots.find(slot=>slot.logicalId===row.logicalId);
    assert(slot);
    const content=row.attempts.slice();
    if(row.watchdogCensored) {
      const known=new Set(content.map(attempt=>attempt.requestId));
      for(const event of net.filter(event=>event.event==='request'&&event.identity.scenario==='paired'
        &&event.identity.condition===row.condition&&event.identity.logicalId===row.logicalId
        &&!known.has(event.identity.requestId))) {
        content.push({attemptIndex:Number(event.identity.attemptIndex),requestId:event.identity.requestId,
          startedAtEpochMs:Math.round(event.wallTime*1000),elapsedMs:null,httpStatus:null,backoffMs:null,
          attemptOutcome:'watchdog-censored',abortTriggered:false});
      }
      content.sort((a,b)=>a.attemptIndex-b.attemptIndex);
    }
    for(const attempt of content) {
      const faultPlanned=slot.attempts[attempt.attemptIndex].action;
      assert.equal(attempt.abortTriggered,attempt.attemptOutcome==='timeout');
      const events=net.filter(event=>event.identity.requestId===attempt.requestId);
      const starts=events.filter(event=>event.event==='request');
      assert.equal(starts.length,1);
      const s=servers.get(attempt.requestId);
      if(s) {
        assert.equal(s.plannedFault,faultPlanned);
        for(const key of ['runId','condition','logicalId']) assert.equal(s[key],row[key]);
        assert.equal(s.attemptIndex,attempt.attemptIndex);
        assert.notEqual(s.outcome,'capacity-limit');
      }
      if(attempt.httpStatus!==null) {
        assert.equal(s?.status,attempt.httpStatus);
        assert(events.some(event=>event.event==='response'&&event.status===attempt.httpStatus
          &&!event.diskCache&&!event.serviceWorker));
      }
      if(attempt.abortTriggered) assert(events.some(event=>event.event==='failed'&&event.canceled));
      const faultObserved=s?(s.outcome==='injected-http-503'?'http-503':
        ['delayed-http-200','delay-cancelled-on-disconnect'].includes(s.outcome)?'delay-1500':'none'):'not-received';
      attempts.push({runId:row.runId,logicalId:row.logicalId,condition:row.condition,attemptIndex:attempt.attemptIndex,
        requestId:attempt.requestId,startedAtEpochMs:attempt.startedAtEpochMs,elapsedMs:attempt.elapsedMs===null?null:round(attempt.elapsedMs),
        httpStatus:attempt.httpStatus,backoffMs:attempt.backoffMs,faultPlanned,faultObserved,
        attemptOutcome:attempt.attemptOutcome,serverReceived:Boolean(s),serverOutcome:s?.outcome??null,
        serverHttpStatus:s?.status??null,serverDelayMs:s?.actualDelayMs??null,serverDisconnected:s?.disconnected??null,
        abortTriggered:attempt.abortTriggered,cdpNetworkId:starts[0].networkId});
    }
    logicals.push({runId:row.runId,logicalId:row.logicalId,condition:row.condition,
      startedAtEpochMs:row.startedAtEpochMs,endedAtEpochMs:row.endedAtEpochMs,elapsedMs:round(row.elapsedMs),
      attemptCount:content.length,retryCount:Math.max(0,content.length-1),timeoutCount:count(content,attempt=>attempt.abortTriggered),
      freshSuccess:row.freshSuccess,watchdogCensored:row.watchdogCensored,displayOutcome:row.displayOutcome,finalCause:row.finalCause,
      displayedSnapshotId:row.cached?.snapshot.snapshotId??null,displayedSnapshotAtEpochMs:row.cached?.snapshot.snapshotAtEpochMs??null,
      fetchedAtEpochMs:row.cached?.fetchedAtEpochMs??null,cacheAgeMs:row.cacheAgeMs});
  }
  assert.equal(new Set(attempts.map(attempt=>attempt.requestId)).size,attempts.length);
  assert(serverRows.filter(row=>row.scenario==='paired').every(row=>attempts.some(attempt=>attempt.requestId===row.requestId)),
    'Unmatched server observation for the paired study');
  const summary=conditions.map(condition=>aggregate(logicals,attempts,condition));
  const offline=validateOffline(raw,net,servers);
  csv(resolve(raw,'logical.csv'),logicals);
  csv(resolve(raw,'attempts.csv'),attempts);
  csv(resolve(lab,'results/processed/reliability-comparison.csv'),summary);
  csv(resolve(lab,'results/processed/offline-summary.csv'),offline);
  writeFileSync(resolve(lab,'figures/request-outcomes.svg'),figure(summary));
  console.log(JSON.stringify({summary,offline},null,2));
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const id=process.argv[2];
  assert(/^l08-\d{14}-[a-f0-9]{8}$/.test(id??''),'Pass the completed campaign ID');
  const lab=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
  const raw=resolve(lab,'results/raw',id);
  assert.equal(json(raw,'run.json').status,'complete','Only complete campaigns can be summarized for reporting.');
  summarize(raw,lab);
}
