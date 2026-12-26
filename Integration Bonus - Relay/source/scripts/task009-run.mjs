import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {chromium} from 'playwright';
import {observe,cdn,expectedChart,setOffline,jsonl} from './browser.mjs';
import {startRuntime,until} from './runtime.mjs';
import {configuration as spec} from './task009-matrix.mjs';

const snapshotSelector='[data-testid="snapshot-state"]';
const cacheKey='relay.snapshot.v1.last-success';
const readLines=(root,name)=>readFileSync(join(root,name+'.jsonl'),'utf8').trimEnd().split('\n').filter(Boolean).map(JSON.parse);

async function snapshotCases(session,runtime,transition){
  const page=session.page;
  const state=()=>page.getByTestId('snapshot-state').textContent();
  const storage=()=>page.evaluate(key=>localStorage.getItem(key),cacheKey);
  const stream=()=>page.getByTestId('stream-link').textContent();
  const count=()=>readLines(runtime.root,'browser').filter(r=>r.kind==='snapshot').length;
  const done=async(before)=>until(()=>{
    const got=readLines(runtime.root,'browser').filter(r=>r.kind==='snapshot');
    return got.length>before?got.at(-1):null;
  },9000,'terminal snapshot event');
  await page.getByRole('link',{name:'System Health'}).click();
  await page.getByText('Experiment controls',{exact:true}).click();
  const profile=page.getByLabel('Snapshot fault profile');
  const refresh=page.getByRole('button',{name:'Refresh snapshot'});
  const assertState=async wanted=>page.waitForFunction(({wanted,selector})=>
    document.querySelector(selector)?.textContent.toLowerCase().includes(wanted),{wanted,selector:snapshotSelector});
  const cases=[
    {id:'normal',profile:'healthy',expected:'fresh',statuses:[200]},
    {id:'timeout-503-fresh',profile:'transient',expected:'fresh',statuses:[null,503,200]},
    {id:'all-503-cached',profile:'unavailable',expected:'stale',statuses:[503,503,503,503]},
    {id:'all-503-empty',profile:'unavailable',clear:true,expected:'unavailable',statuses:[503,503,503,503]},
    {id:'refresh-cache',profile:'healthy',expected:'fresh',statuses:[200]},
    {id:'offline-cached',profile:'healthy',offline:true,expected:'stale',statuses:[null,null,null,null]},
    {id:'online-recovery',profile:'healthy',online:true,expected:'fresh',statuses:[200]},
    {id:'offline-empty',profile:'healthy',offline:true,clear:true,expected:'unavailable',statuses:[null,null,null,null]},
    {id:'online-recovery-empty',profile:'healthy',online:true,expected:'fresh',statuses:[200]},
  ];
  for(const scenario of cases){
    await profile.selectOption(scenario.profile);
    if(scenario.clear) await page.evaluate(key=>localStorage.removeItem(key),cacheKey);
    const before=await storage(), streamBefore=await stream(), records=count();
    if(scenario.offline) await setOffline(session,true);
    transition('snapshot-case-start',{caseId:scenario.id});
    const started=Date.now();
    if(scenario.online) await setOffline(session,false);
    else await refresh.click();
    const result=await done(records);
    await assertState(scenario.expected);
    if(scenario.online){
      await page.waitForFunction(()=>document.querySelector('[data-testid="stream-link"]')?.textContent==='Connected');
      await page.waitForFunction(()=>document.querySelector('main').getAttribute('data-cursor')!=='0');
    }
    const ended=Date.now();
    const after=await storage(), streamAfter=await stream();
    const beforeSnapshot=before?JSON.parse(before):null;
    const afterSnapshot=after?JSON.parse(after):null;
    assert.equal(result.state,scenario.expected);
    assert.deepEqual(result.attempts.map(a=>a.status),scenario.statuses);
    if(scenario.id==='timeout-503-fresh') assert.equal(result.attempts[0].outcome,'timeout');
    if(scenario.offline) assert(result.attempts.every(a=>a.outcome==='network-error'));
    if(scenario.expected==='stale'){
      assert.equal(before,after);assert.equal(result.snapshot.snapshotId,beforeSnapshot.snapshotId);
    }
    if(scenario.expected==='unavailable') assert.equal(after,null);
    if(scenario.online) assert.notEqual(before,after);
    const retained=await page.locator('main').getAttribute('data-cursor');
    const h=await runtime.health();
    jsonl(runtime.root,'resilience',{caseId:scenario.id,startedEpochMs:started,endedEpochMs:ended,
      profile:scenario.profile,offline:scenario.offline??false,restored:scenario.online??false,streamBefore,streamAfter,
      displayedState:await state(),uiCursor:Number(retained),gatewayCursor:h.cursor,
      cacheBeforeId:beforeSnapshot?.snapshotId??null,cacheBeforeEpochMs:beforeSnapshot?.snapshotAtEpochMs??null,
      cacheAfterId:afterSnapshot?.snapshotId??null,cacheAfterEpochMs:afterSnapshot?.snapshotAtEpochMs??null,
      cacheUnchanged:before===after,result:{state:result.state,elapsedMs:result.elapsedMs,attempts:result.attempts,
        snapshotId:result.snapshot?.snapshotId??null,snapshotEpochMs:result.snapshot?.snapshotAtEpochMs??null}});
    if(scenario.expected!=='fresh'||scenario.online)
      await page.screenshot({path:join(runtime.root,scenario.id+'.png')});
  }
}

export async function runProfile({entry,campaign,manifestSha256,sourceSha256,buildSha256,assetMode='CDN',announced}){
  const pilot=entry.kind==='pilot';
  const fault=entry.kind==='fault';
  const warm=pilot?2:spec.warmSeconds;
  const length=pilot?7:spec.measurementSeconds;
  const drain=pilot?3:fault?spec.faultDrainSeconds:spec.nominalDrainSeconds;
  const runtime=await startRuntime({mode:entry.id.toLowerCase(),rate:entry.rate,count:(warm+length)*entry.rate,
    warm:warm*entry.rate,seed:spec.seed,campaign,faults:fault});
  const meta={...entry,runId:runtime.runId,campaign,manifestSha256,sourceSha256,buildSha256,assetMode,
    offeredRate:entry.rate,warmSeconds:warm,windowSeconds:length,drainSeconds:drain,transport:'ws',viewport:spec.viewport,
    status:'incomplete',phases:{},startedAt:new Date().toISOString()};
  const save=()=>writeFileSync(join(runtime.root,'profile.json'),JSON.stringify(meta,null,2)+'\n');
  save();
  announced(runtime.runId);
  const transition=(event,fields={})=>{
    const epochMs=Date.now();
    meta.phases[event]=epochMs;
    jsonl(runtime.root,'transitions',{event,epochMs,...fields});
    return epochMs;
  };
  let chrome,sampleTimer,activeSample,stopping=false,producerTimer,workerTask;
  try{
    chrome=await chromium.launch({channel:'chrome',headless:true});
    meta.chrome=chrome.version();
    const session=await observe(chrome,runtime,spec.client,spec.viewport,{blockCdn:assetMode==='Local fallback'});
    const page=session.page;
    await page.waitForFunction(selector=>document.querySelectorAll('[data-revision]').length===3&&
      document.querySelector(selector)?.textContent==='fresh'&&
      document.querySelector('[data-testid="stream-link"]')?.textContent==='Connected',snapshotSelector);
    await page.waitForFunction(()=>Boolean(window.Chart?.getChart(document.querySelector('canvas'))));
    const present=await page.getByTestId('asset-source').textContent();
    if(assetMode!=='auto') assert.equal(present,assetMode);
    const chartAsset=await until(()=>session.assets.find(a=>present==='CDN'?a.url===cdn:a.url.endsWith('/vendor/chart.umd.min.js')),10000,'decoded chart');
    assert.equal(chartAsset.sha256,expectedChart);assert.equal(chartAsset.decodedBytes,208522);assert.equal(chartAsset.status,200);
    meta.observedAssetMode=present;meta.chartAsset=chartAsset;
    meta.modules=await page.locator('[data-revision]').evaluateAll(nodes=>Object.fromEntries(nodes.map(node=>[
      node.closest('[data-role]').getAttribute('data-role'),node.getAttribute('data-revision')])));
    assert.equal(Object.keys(meta.modules).length,3);
    const idle=await runtime.health();
    assert.equal(idle.cursor,0);assert.deepEqual(idle.clients,{ws:1,sse:0});
    meta.idle=idle;
    const clock=async label=>{
      for(let i=0;i<5;i++){
        const before=Date.now();
        const sample=await page.evaluate(()=>({epochMs:Date.now(),monotonicEpochMs:performance.timeOrigin+performance.now()}));
        const after=Date.now();
        jsonl(runtime.root,'clock',{label,before,after,...sample,hostBracketMs:after-before});
      }
    };
    await clock('before');
    const sample=async()=>{
      try{
        const [gateway,broker]=await Promise.all([runtime.health(),runtime.sampleQueues()]);
        jsonl(runtime.root,'queues',{atEpochMs:Date.now(),gateway,broker});
      }catch(error){jsonl(runtime.root,'queues',{atEpochMs:Date.now(),error:error.message});}
      if(!stopping)sampleTimer=setTimeout(()=>{activeSample=sample();},spec.queueSampleMs);
    };
    activeSample=sample();
    const producer=runtime.startProducer();
    transition('producer-requested',{pid:producer.pid});
    const firstMeasured=await until(()=>{
      try{return readLines(runtime.root,'producer').find(row=>row.phase==='measured'&&row.publishState==='sent');}
      catch{return false;}
    },(warm+10)*1000,'first measured event');
    meta.windowStartEpochMs=firstMeasured.scheduledAtEpochMs;
    meta.windowEndEpochMs=meta.windowStartEpochMs+length*1000;
    meta.drainCutoffEpochMs=meta.windowEndEpochMs+drain*1000;
    meta.analyticsOriginalPid=runtime.rolePid('analytics');
    save();
    if(fault){
      workerTask=(async()=>{
        await pause(Math.max(0,meta.windowStartEpochMs+spec.faultStopSecond*1000-Date.now()));
        transition('analytics-stop-requested',{pid:meta.analyticsOriginalPid});
        const ended=await runtime.stopRole('analytics');
        assert.equal(ended?.code,0);
        transition('analytics-absent',{exit:ended});
        await pause(Math.max(0,meta.windowStartEpochMs+3000+spec.faultStopSecond*1000-Date.now()));
        await page.screenshot({path:join(runtime.root,'worker-degraded.png')});
        await pause(Math.max(0,meta.windowStartEpochMs+spec.faultRestartSecond*1000-Date.now()));
        transition('analytics-restart-requested');
        const replacement=await runtime.startWorker('analytics');
        meta.analyticsReplacementPid=replacement.pid;
        transition('analytics-ready',{pid:replacement.pid});
        await pause(2200);
        await page.screenshot({path:join(runtime.root,'worker-recovered.png')});
      })();
    }
    try{
      await Promise.race([Promise.all([producer.exited.then(end=>assert.equal(end.code,0)),workerTask]),
        new Promise((_,reject)=>{producerTimer=setTimeout(()=>reject(new Error('Producer overrun')),length*1000+15000);})]);
    }finally{clearTimeout(producerTimer);}
    transition('producer-exited');
    await pause(Math.max(0,meta.windowEndEpochMs-Date.now()));
    transition('drain-start');
    await pause(Math.max(0,meta.drainCutoffEpochMs-Date.now()));
    transition('drain-end');
    await clock('after-drain');
    meta.final=await runtime.health();
    meta.finalBroker=await runtime.sampleQueues();
    meta.chart=await page.evaluate(()=>{
      const chart=window.Chart?.getChart(document.querySelector('canvas'));
      return {version:window.Chart?.version,points:chart?.data.datasets[0].data.filter(Number.isFinite).length??0,
        domCursor:Number(document.querySelector('main')?.getAttribute('data-cursor')),
        horizontalOverflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert(meta.chart.points>0);assert.equal(meta.chart.version,'4.5.1');assert(!meta.chart.horizontalOverflow);
    await page.screenshot({path:join(runtime.root,'overview.png')});
    if(fault) await snapshotCases(session,runtime,transition);
    assert.deepEqual(session.errors,[]);
    meta.status='complete';
  }catch(error){meta.failure=error.stack; console.error(error);}
  finally{
    stopping=true;clearTimeout(sampleTimer);clearTimeout(producerTimer);
    await activeSample;
    await workerTask?.catch(()=>{});
    await chrome?.close();
    try {await runtime.cleanup();} catch(error){meta.status='incomplete';meta.cleanupError=error.message;}
    meta.finishedAt=new Date().toISOString();save();
  }
  return meta;
}
