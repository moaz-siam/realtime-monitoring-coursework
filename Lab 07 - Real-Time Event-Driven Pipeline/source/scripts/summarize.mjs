import assert from "node:assert/strict";
import {readFile,readdir,writeFile} from "node:fs/promises";
import {lab} from "./runtime.mjs";
import {distribution,groups,reconcile,firstById,inside} from "./metrics.mjs";

const raw=new URL("results/raw/",lab);
const id=process.argv[2]??(await readdir(raw)).filter(name=>/^l07-\d{14}-[a-f0-9]{8}$/.test(name)).sort().at(-1);
assert.match(id??"",/^l07-\d{14}-[a-f0-9]{8}$/);
const base=new URL(`${id}/`,raw);
const load=async(dir,filename)=>JSON.parse(await readFile(new URL(filename,dir),"utf8"));
const readLines=async(dir,filename)=>(await readFile(new URL(filename,dir),"utf8")).trim().split("\n").filter(Boolean).map(line=>JSON.parse(line));
const campaign=await load(base,"campaign.json");
assert.equal(campaign.status,"complete");
assert.deepEqual(campaign.kinds,["base","base","base","recovery","recovery"]);
assert.equal(campaign.order.length,5);
assert.equal(campaign.plan.seed,202607);
assert.equal(campaign.plan.rate,10);
assert.equal(campaign.plan.measuredSeconds,60);
assert.deepEqual(campaign.cleanup,{containers:"",volumes:"",networks:""});
const summary=[],allIds=[],samples=[],details=[],timelines=[];
let expectedFixture;

for(const [index,runId] of campaign.order.entries()){
  const dir=new URL(`${runId}/`,base);
  const [run,producer,analytics,alerts,gateway,browser,analyticsDelivery,alertsDelivery,depth,transitions,broker]=await Promise.all([
    load(dir,"run.json"),readLines(dir,"producer.jsonl"),readLines(dir,"analytics-journal.jsonl"),readLines(dir,"alerts-journal.jsonl"),
    readLines(dir,"gateway.jsonl"),load(dir,"browser.json"),readLines(dir,"analytics-deliveries.jsonl"),readLines(dir,"alerts-deliveries.jsonl"),
    readLines(dir,"queue-depth.jsonl"),readLines(dir,"process-transitions.jsonl"),load(dir,"broker-topology.json"),
  ]);
  assert.equal(run.status,"complete");
  assert.equal(run.kind,campaign.kinds[index]);
  assert.ok(run.clock.before.valid&&run.clock.after.valid);
  assert.ok(browser.handshakes.some(handshake=>handshake.responseStatus===101));
  assert.equal(browser.invalid,0);assert.deepEqual(browser.errors,[]);
  assert.equal(broker.exType,"fanout");assert.ok(broker.durable&&broker.manualAck&&broker.queues.every(queue=>queue.durable));
  assert.equal(broker.observedBindings.length,2);
  const offered=producer.filter(row=>row.publishState==="sent");
  const confirmed=producer.filter(row=>row.publishState==="confirmed");
  const measured=confirmed.filter(row=>row.phase==="measured");
  assert.equal(offered.length,650);assert.equal(confirmed.length,650);assert.equal(measured.length,600);
  assert.equal(new Set(confirmed.map(row=>row.eventId)).size,650);
  const currentFixture=confirmed.map(({sourceId,sequence,payload})=>({sourceId,sequence,payload}));
  expectedFixture??=currentFixture;
  assert.deepEqual(currentFixture,expectedFixture);
  const {measuredStart:start,measuredEnd:end,drainLimit}=run.schedule;
  assert.equal(end-start,60000);
  assert.ok(measured.every(row=>inside(row.producedAtEpochMs,start,end)));
  assert.ok(confirmed.filter(row=>row.phase==="warmup").every(row=>inside(row.producedAtEpochMs,run.schedule.warmupStart,start)));
  const paired=gateway.filter(row=>row.action==="paired");
  const datasets={analytics,alerts,gateway:paired,browser:browser.receipts};
  const exact=Object.fromEntries(groups.map(key=>[key,reconcile(confirmed,datasets[key])]));
  const first=Object.fromEntries(groups.map(key=>[key,firstById(datasets[key]).first]));
  const acks={analytics:analyticsDelivery.filter(row=>row.action==="acked"),alerts:alertsDelivery.filter(row=>row.action==="acked")};
  const checkedAcks=Object.fromEntries(["analytics","alerts"].map(key=>[key,reconcile(confirmed,acks[key])]));
  for(const [role,records] of Object.entries({analytics:analyticsDelivery,alerts:alertsDelivery})){
    const stages=new Map();
    for(const row of records) {
      if(!stages.has(row.eventId)) stages.set(row.eventId,[]);
      stages.get(row.eventId).push(row);
    }
    for(const row of acks[role]){
      const entries=stages.get(row.eventId);
      assert.ok(entries.some(e=>e.action==="result-confirmed"&&e.pid===row.pid&&e.epochMs<=row.epochMs));
      assert.ok(first[role].get(row.eventId).processedAtEpochMs<=row.epochMs);
    }
  }
  const times={analytics:"processedAtEpochMs",alerts:"processedAtEpochMs",gateway:"epochMs",browser:"receivedAtEpochMs"};
  const stops=transitions.find(row=>row.consumerId==="analytics"&&row.transition==="stopped");
  const restarted=transitions.find(row=>row.consumerId==="analytics"&&row.transition==="ready"&&stops&&row.epochMs>stops.epochMs);
  if (run.kind==="recovery"){
    assert.ok(stops&&restarted);assert.notEqual(stops.pid,restarted.pid);assert.equal(stops.code,0);
  }
  const during=stops?measured.filter(row=>inside(row.publishStateAtEpochMs,stops.epochMs,restarted.epochMs)):[];
  const downtimeIds=new Set(during.map(row=>row.eventId));
  const restartRequested=transitions.find(row=>row.consumerId==="analytics"&&row.transition==="restart-requested");
  const absent=stops?during.filter(row=>row.publishStateAtEpochMs<restartRequested.epochMs):[];
  const absentIds=new Set(absent.map(row=>row.eventId));
  const absentAnalytics=stops?analytics.filter(row=>inside(row.processedAtEpochMs,stops.epochMs,restartRequested.epochMs)).length:0;
  const absentAlerts=stops?alerts.filter(row=>inside(row.processedAtEpochMs,stops.epochMs,restartRequested.epochMs)).length:0;
  const absentRecovered=absent.filter(row=>first.analytics.has(row.eventId));
  const absentCatchUp=absent.length&&absentRecovered.length===absent.length
    ?Math.max(...absentRecovered.map(row=>first.analytics.get(row.eventId).processedAtEpochMs))-restarted.epochMs:null;
  const downtimeAlerts=stops?alerts.filter(row=>inside(row.processedAtEpochMs,stops.epochMs,restarted.epochMs)).length:0;
  const downtimeAnalytics=stops?analytics.filter(row=>inside(row.processedAtEpochMs,stops.epochMs,restarted.epochMs)).length:0;
  const recovered=during.filter(row=>first.analytics.has(row.eventId));
  const caughtUp=during.length&&recovered.length===during.length?Math.max(...recovered.map(row=>first.analytics.get(row.eventId).processedAtEpochMs))-restarted.epochMs:null;
  const last=depth.filter(row=>row.reason==="drained");
  assert.equal(last.length,3);
  assert.ok(last.every(row=>row.readyCount===0&&row.unackedCount===0));
  const aDepth=depth.filter(row=>row.role==="analytics"&&row.readyCount!==null&&row.unackedCount!==null);
  const observedBacklog=Math.max(...aDepth.map(row=>row.readyCount+row.unackedCount));
  const before=stops?aDepth.filter(row=>row.sampleEpochMs<stops.epochMs).at(-1):aDepth.find(row=>row.reason==="pre-production");
  const justStopped=aDepth.find(row=>row.reason==="confirmed-stopped");
  const beforeRestart=aDepth.find(row=>row.reason==="before-restart");
  const anomalies=[];
  const latencies=[];
  for(const row of measured){
    const observed=first.browser.get(row.eventId);
    let latency=observed?observed.receivedAtEpochMs-row.producedAtEpochMs:null;
    if(observed&&(latency<0||row.producedAtEpochMs!==observed.producedAtEpochMs||observed.receivedAtEpochMs>=drainLimit)){
      anomalies.push(row.eventId);
      latency=null;
    }
    if(latency!==null) latencies.push(latency);
    allIds.push({runId,eventId:row.eventId,sequence:row.sequence,publishConfirmedEpochMs:row.publishStateAtEpochMs,
      outage:downtimeIds.has(row.eventId),processAbsent:absentIds.has(row.eventId),analytics:first.analytics.get(row.eventId)?.processedAtEpochMs??null,
      alerts:first.alerts.get(row.eventId)?.processedAtEpochMs??null,gateway:first.gateway.get(row.eventId)?.epochMs??null,
      browser:observed?.receivedAtEpochMs??null,endToEndMs:latency});
  }
  const inWindow=Object.fromEntries(groups.map(group=>[group,measured.filter(row=>inside(first[group].get(row.eventId)?.[times[group]],start,end)).length]));
  const drain=measured.filter(row=>inside(first.browser.get(row.eventId)?.receivedAtEpochMs,end,drainLimit)).length;
  summary.push({runId,scenario:run.kind,durationSeconds:(end-start)/1000,offered:offered.length-50,
    confirmed:measured.length,publishedPerSecond:measured.length/60,
    analyticsProcessed:measured.filter(row=>first.analytics.has(row.eventId)).length,alertsProcessed:measured.filter(row=>first.alerts.has(row.eventId)).length,
    analyticsPerSecond:inWindow.analytics/60,alertsPerSecond:inWindow.alerts/60,gatewayPerSecond:inWindow.gateway/60,
    browserWindow:inWindow.browser,browserPerSecond:inWindow.browser/60,browserDrain:drain,
    analyticsMissing:exact.analytics.missing.length,alertsMissing:exact.alerts.missing.length,browserMissing:exact.browser.missing.length,
    analyticsDuplicates:analyticsDelivery.filter(row=>row.action==="duplicate").length,alertsDuplicates:alertsDelivery.filter(row=>row.action==="duplicate").length,
    browserDuplicates:exact.browser.duplicateCount,anomalousLatency:anomalies.length,
    downtimeConfirmed:during.length,downtimeAnalytics,downtimeAlerts,downtimeRecovered:recovered.length,
    outageMs:stops?restarted.epochMs-stops.epochMs:null,catchUpMs:caughtUp,
    processAbsentMs:stops?restartRequested.epochMs-stops.epochMs:null,processAbsentConfirmed:absent.length,
    processAbsentAnalytics:absentAnalytics,processAbsentAlerts:absentAlerts,processAbsentRecovered:absentRecovered.length,processAbsentCatchUpMs:absentCatchUp,
    beforeReady:before?.readyCount??null,beforeUnacked:before?.unackedCount??null,
    justStoppedReady:justStopped?.readyCount??null,beforeRestartReady:beforeRestart?.readyCount??null,
    peakAnalyticsReadyPlusUnacked:observedBacklog,finalReadyAndUnacked:0,...distribution(latencies)});
  details.push({runId,exact,checkedAcks,anomalies,during:[...downtimeIds],recovered:recovered.map(row=>row.eventId),
    processAbsent:[...absentIds],processAbsentRecovered:absentRecovered.map(row=>row.eventId),
    downtimeMissing:{analytics:during.filter(row=>!first.analytics.has(row.eventId)).map(row=>row.eventId),
      alerts:during.filter(row=>!first.alerts.has(row.eventId)).map(row=>row.eventId),
      gateway:during.filter(row=>!first.gateway.has(row.eventId)).map(row=>row.eventId),
      browser:during.filter(row=>!first.browser.has(row.eventId)).map(row=>row.eventId)},finalQueueSamples:last});
  samples.push({scenario:run.kind,latencies});
  if(stops) timelines.push({runId,start,stop:stops.epochMs,restart:restarted.epochMs,depth:aDepth});
}

function csv(rows){
  const keys=Object.keys(rows[0]);
  return [keys.join(","),...rows.map(row=>keys.map(key=>row[key]??"").join(","))].join("\n")+"\n";
}
const aggregate=["base","recovery"].map(scenario=>{
  const runs=summary.filter(row=>row.scenario===scenario);
  const average=key=>runs.reduce((total,row)=>total+row[key],0)/runs.length;
  return {scenario,runs:runs.length,meanBrowserEventsPerSecond:average("browserPerSecond"),avgPeakAnalyticsBacklog:average("peakAnalyticsReadyPlusUnacked"),
    ...distribution(samples.filter(row=>row.scenario===scenario).flatMap(row=>row.latencies))};
});

function timelineSvg(){
  const w=780,h=340,x0=75,y0=277,plotWidth=655,plotHeight=205;
  const top=Math.max(1,...timelines.flatMap(run=>run.depth.map(sample=>sample.readyCount+sample.unackedCount)));
  const x=seconds=>x0+plotWidth*(seconds/65);
  const y=count=>y0-plotHeight*count/top;
  const paths=timelines.map((run,index)=>{
    const color=["#2264aa","#087a69"][index];
    const points=run.depth.filter(v=>inside(v.sampleEpochMs,run.start,run.start+65000))
      .map(v=>`${x((v.sampleEpochMs-run.start)/1000).toFixed(1)},${y(v.readyCount+v.unackedCount).toFixed(1)}`).join(" ");
    const markers=[run.stop,run.restart].map(ts=>`<path d="M${x((ts-run.start)/1000).toFixed(1)} ${y0}V72" stroke="${color}" opacity=".35" stroke-dasharray="4 4"/>`).join("");
    return `${markers}<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.5"/><text x="${450+index*110}" y="44" fill="${color}">Recovery ${index+1}</text>`;
  }).join("");
  const ticks=[0,10,20,30,40,50,60].map(v=>`<text x="${x(v)}" y="299" text-anchor="middle">${v}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="title">
<title id="title">Analytics queue backlog during consumer recovery</title><rect width="780" height="340" fill="#f4f7fb"/>
<g font-family="system-ui,sans-serif" fill="#172b43" font-size="13"><text x="26" y="40" font-size="22" font-weight="700">Analytics queue recovery</text><text x="26" y="62">Ready + unacknowledged messages</text>
<path d="M75 72V277H730" stroke="#526384" fill="none"/><text x="44" y="78">${top}</text><text x="53" y="279">0</text>${ticks}
<text x="345" y="323">Measured seconds</text>${paths}</g></svg>\n`;
}
const output=new URL("results/processed/",lab);
for(const [name,rows] of Object.entries({"pipeline-summary.csv":summary,"comparison.csv":aggregate,"id-reconciliation.csv":allIds})){
  await writeFile(new URL(name,output),csv(rows));
}
await writeFile(new URL("reconciliation.json",output),JSON.stringify({campaign:id,details},null,2)+"\n");
await writeFile(new URL("figures/recovery-timeline.svg",lab),timelineSvg());
console.table(summary.map(({runId,scenario,samples,meanMs,medianMs,p95Ms,browserPerSecond,browserMissing,processAbsentConfirmed,processAbsentRecovered,catchUpMs})=>
  ({runId,scenario,samples,meanMs,medianMs,p95Ms,browserPerSecond,browserMissing,processAbsentConfirmed,processAbsentRecovered,catchUpMs})));
console.table(aggregate);
