import assert from 'node:assert/strict';
import {appendFileSync, readFileSync, writeFileSync} from 'node:fs';
import {setTimeout as pause} from 'node:timers/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {observe,cdn,expectedChart,setOffline,jsonl} from './browser.mjs';
import {startRuntime,until} from './runtime.mjs';

const profiles={
  'B-BASE':{rate:10,clients:1,drainMs:10000,repetitions:2},
  'B-LOAD':{rate:25,clients:3,drainMs:10000,repetitions:2},
  'B-FAULT':{rate:10,clients:1,drainMs:30000,repetitions:1},
};
const [name,repetitionText,ack]=process.argv.slice(2);
const profile=profiles[name];
const repetition=Number(repetitionText);
assert(profile&&Number.isInteger(repetition)&&repetition>=1&&repetition<=profile.repetitions&&ack==='--approved',
  'Usage after student approval: node scripts/evaluate.mjs B-BASE|B-LOAD|B-FAULT REPETITION --approved');
const runtime=await startRuntime({mode:name.toLowerCase(),rate:profile.rate,count:65*profile.rate,warm:5*profile.rate,seed:202609});
const meta={runId:runtime.runId,name,repetition,primaryClientId:'client-1',
  targetRateHz:profile.rate,targetClientCount:profile.clients,durationSeconds:60,warmSeconds:5,drainMs:profile.drainMs,
  status:'incomplete',phases:{}};
function transition(event,data={}){
  const epochMs=Date.now();
  meta.phases[event]=epochMs;
  jsonl(runtime.root,'transitions',{event,epochMs,...data});
}
let browser,sampler,sampling;
let stopped=false;
try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  meta.chrome=browser.version();
  const sessions=await Promise.all(Array.from({length:profile.clients},(_,i)=>observe(browser,runtime,`client-${i+1}`)));
  for(const session of sessions){
    await session.page.waitForFunction(()=>document.querySelectorAll('[data-revision]').length===3&&
      document.querySelector('[data-testid="snapshot-state"]')?.textContent==='fresh'&&
      document.querySelector('[data-testid="stream-link"]')?.textContent==='Connected');
    const asset=await until(()=>session.assets.find(item=>item.url===cdn&&item.status===200),10000,'verified CDN asset');
    assert.equal(asset.sha256,expectedChart);
    await session.page.waitForFunction(()=>Boolean(window.Chart?.getChart(document.querySelector('canvas'))));
  }
  meta.observedClientCount=sessions.length;
  const primary=sessions[0].page;
  meta.actualModuleVersions=await primary.locator('[data-revision]').evaluateAll(nodes=>
    Object.fromEntries(nodes.map(n=>[n.closest('[data-role]').getAttribute('data-role'),n.getAttribute('data-revision')])));
  const sample=async()=>{
    try {jsonl(runtime.root,'health',await runtime.health());}
    catch(error){jsonl(runtime.root,'health',{epochMs:Date.now(),error:error.message});}
    if(!stopped)sampler=setTimeout(()=>{sampling=sample();},500);
  };
  sampling=sample();
  const producing=runtime.startProducer();
  transition('producer-requested',{pid:producing.pid});
  const fault=name==='B-FAULT'?(async()=>{
    const read=()=>readFileSync(join(runtime.root,'producer.jsonl'),'utf8').split('\n').filter(Boolean).map(JSON.parse);
    const measuredStart=await until(async()=>{
      try {return read().find(r=>r.phase==='measured'&&r.publishState==='sent')?.scheduledAtEpochMs;}
      catch {return false;}
    },10000,'first measured tick');
    await pause(Math.max(0,measuredStart+20000-Date.now()));
    transition('analytics-stop-requested');
    const stop=await runtime.stopRole('analytics');
    assert.equal(stop.code,0);
    transition('analytics-absent');
    await pause(Math.max(0,measuredStart+40000-Date.now()));
    transition('analytics-restart-requested');
    const worker=await runtime.startWorker('analytics');
    transition('analytics-ready',{pid:worker.pid});
  })():Promise.resolve();
  const [{code}]=await Promise.all([producing.exited,fault]);
  assert.equal(code,0);
  transition('drain-start');
  await pause(profile.drainMs);
  transition('drain-end');
  const chartEvidence=await primary.evaluate(()=>{
    const chart=window.Chart?.getChart(document.querySelector('canvas'));
    return {version:window.Chart?.version,points:chart?.data.datasets[0].data.filter(Number.isFinite).length??0};
  });
  assert(chartEvidence.points>0);
  meta.chart=chartEvidence;
  await primary.screenshot({path:join(runtime.root,'integrated-chart.png')});
  if(name==='B-FAULT'){
    await primary.getByRole('link',{name:'System Health'}).click();
    await primary.getByText('Experiment controls',{exact:true}).click();
    const profileSelect=primary.getByLabel('Snapshot fault profile');
    const refresh=primary.getByRole('button',{name:'Refresh snapshot'});
    await profileSelect.selectOption('unavailable');
    await refresh.click();
    await primary.waitForFunction(()=>document.querySelector('[data-testid="snapshot-state"]')?.textContent?.includes('STALE'));
    await primary.screenshot({path:join(runtime.root,'all-fail-stale.png')});
    await profileSelect.selectOption('healthy');
    await setOffline(sessions[0],true);
    await refresh.click();
    await primary.waitForFunction(()=>document.querySelector('[data-testid="snapshot-state"]')?.textContent?.includes('STALE'));
    await primary.screenshot({path:join(runtime.root,'offline-stale.png')});
    await setOffline(sessions[0],false);
    await primary.waitForFunction(()=>document.querySelector('[data-testid="snapshot-state"]')?.textContent==='fresh');
    transition('snapshot-recovered');
  }
  assert(sessions.every(s=>!s.errors.length));
  meta.status='complete';
}catch(error){
  meta.failure=error.stack;
  process.exitCode=1;
}finally{
  stopped=true;
  clearTimeout(sampler);
  await sampling;
  await browser?.close();
  try{await runtime.cleanup();}catch(error){
    meta.failure=(meta.failure??'')+'\n'+error.message;
    meta.status='incomplete';process.exitCode=1;
  }
  writeFileSync(join(runtime.root,'profile.json'),JSON.stringify({...meta,finishedAt:new Date().toISOString()},null,2)+'\n');
  appendFileSync(join(runtime.root,'operator.log'),meta.status+'\n');
  console.log(runtime.runId,meta.status);
}
