import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync, mkdirSync, appendFileSync, writeFileSync, readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {cpus, release as kernel} from 'node:os';
import {resolve, dirname} from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {cacheKey, fixture} from '../dist/contracts/snapshot.js';
import {schedule} from '../dist/backend/schedule.js';
import {summarize} from './summarize.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url);
const versions=Object.fromEntries(['@nestjs/core','react','vite','typescript','playwright'].map(name=>[name,require(name+'/package.json').version]));
const profile=process.argv[2];
assert(['benchmark','pilot'].includes(profile),'Choose benchmark or pilot.');
const stamp=new Date().toISOString().replace(/\D/g,'').slice(0,14);
const runId=`l08-${profile==='pilot'?'pilot-':''}${stamp}-${randomUUID().slice(0,8)}`;
const raw=resolve(root,'../results/raw',runId);
mkdirSync(raw,{recursive:false});
console.log(runId);
const json=(name,value)=>writeFileSync(resolve(raw,name),JSON.stringify(value,null,2)+'\n');
const log=(name,value)=>appendFileSync(resolve(raw,`${name}.jsonl`),JSON.stringify(value)+'\n');
const at=()=>new Date().toISOString();
const fingerprint=createHash('sha256');
const sourceFiles=['package.json','package-lock.json','tsconfig.backend.json','tsconfig.frontend.json','vite.config.mts',
  ...['backend','contracts','frontend','scripts','tests'].flatMap(dir=>readdirSync(resolve(root,dir),{recursive:true,withFileTypes:true})
    .filter(entry=>entry.isFile()).map(entry=>resolve(entry.parentPath,entry.name).slice(root.length+1)))].sort();
for(const file of sourceFiles) fingerprint.update(file).update('\0').update(readFileSync(resolve(root,file))).update('\0');
const config={
  runId, profile, startedAt:at(), build:'production', command:`node scripts/campaign.mjs ${profile}`,
  os:readFileSync('/etc/os-release','utf8').split('\n').find(line=>line.startsWith('PRETTY_NAME=')),
  kernel:kernel(), cpu:cpus()[0].model, logicalProcessors:cpus().length,
  node:process.version,npm:execFileSync('npm',['--version'],{encoding:'utf8'}).trim(), versions,
  sourceSha256:fingerprint.digest('hex'), sourceFiles,
  protocol:{scenario:'L08-PAIRED',conditionOrder:['baseline','protected'],initialization:'separate empty browser contexts, each with one real setup GET for setup-seed',
    replacementPolicy:'Never replace individual measured observations. Keep censored trials. Retain any partial or invalid campaign; rerun the complete pair only after a documented operational correction.',
    timeBoundary:'Browser performance clock from logical invocation through React terminal DOM commit; no paint guarantee',
    offlineMethod:'CDP Network.emulateNetworkConditions on already-loaded Chrome pages',
    ...fixture}
};
json('fault-schedule.json',schedule);
json('run.json',config);
const errors=[];
let browser;
let backend;
const socketUrl={value:null};

function startBackend() {
  backend=spawn(process.execPath,['dist/backend/main.js'],{
    cwd:root,env:{...process.env,ENABLE_FAULT_FIXTURE:'1',LAB08_PORT:process.env.LAB08_PORT??'0'},
    stdio:['ignore','pipe','pipe'],
  });
  backend.stderr.on('data',chunk=>appendFileSync(resolve(raw,'backend.stderr.log'),chunk));
  createInterface({input:backend.stdout}).on('line',line=>{
    appendFileSync(resolve(raw,'backend.stdout.log'),line+'\n');
    if(line.startsWith('SERVER_ATTEMPT ')) log('server-attempts',JSON.parse(line.slice(15)));
    if(line.startsWith('LAB08_READY ')) {
      const ready=JSON.parse(line.slice(12));
      assert(ready.fixtureEnabled);
      socketUrl.value=ready.url;
    }
  });
  return backend;
}

const pageReady=async page=>{
  page.on('console',message=>{
    if(message.type()==='error'||message.type()==='warning') log('browser-console',{at:at(),type:message.type(),text:message.text()});
  });
  page.on('pageerror',error=>{
    log('browser-console',{at:at(),type:'pageerror',text:error.message});
    errors.push(error.message);
  });
  const response=await page.goto(socketUrl.value+'/?fixture=1');
  assert(response?.ok());
  await page.waitForFunction(()=>Boolean(window.lab08));
};

async function instrument(context,page,name) {
  const cdp=await context.newCDPSession(page);
  const req=new Map();
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
  cdp.on('Network.requestWillBeSent',event=>{
    const url=new URL(event.request.url);
    if(url.pathname!=='/api/snapshot') return;
    const identity=Object.fromEntries(url.searchParams);
    const record={networkId:event.requestId, identity, context:name};
    req.set(event.requestId,record);
    log('network',{...record,event:'request',wallTime:event.wallTime,timestamp:event.timestamp});
  });
  const register=(cdpName,kind,fields)=>cdp.on(cdpName,event=>{
    const record=req.get(event.requestId);
    if(record) log('network',{...record,event:kind,timestamp:event.timestamp,...fields(event)});
  });
  register('Network.responseReceived','response',e=>({status:e.response.status,protocol:e.response.protocol,
    diskCache:e.response.fromDiskCache,serviceWorker:e.response.fromServiceWorker}));
  register('Network.loadingFailed','failed',e=>({errorText:e.errorText,canceled:e.canceled??false}));
  register('Network.loadingFinished','finished',e=>({encodedDataLength:e.encodedDataLength}));
  return cdp;
}

async function client(name,viewport={width:1060,height:840}) {
  const context=await browser.newContext({viewport,serviceWorkers:'block'});
  let page,cdp;
  const open=async()=>{
    page=await context.newPage();
    cdp=await instrument(context,page,name);
    await pageReady(page);
  };
  await open();
  return {get page(){return page;}, get cdp(){return cdp;}, context,
    reset:async()=>{await page.close(); await open();}};
}

function runSpec(logicalId,condition,scenario) {
  return {runId,logicalId,condition,scenario};
}
async function invoke(session,spec,output) {
  let timer;
  const start=Date.now();
  const request=session.page.evaluate(specification=>window.lab08.run(specification),spec);
  const expired=Symbol('watchdog');
  const result=await Promise.race([request,new Promise(resolveTimeout=>{
    timer=setTimeout(()=>resolveTimeout(expired),fixture.watchdogMs);
  })]).finally(()=>clearTimeout(timer));
  if(result===expired) {
    const view=await session.page.evaluate(()=>window.lab08.view()).catch(()=>null);
    const censored={...spec,watchdogCensored:true,startedAtEpochMs:start,endedAtEpochMs:Date.now(),
      elapsedMs:fixture.watchdogMs,attempts:view?.progress?.attempts??[],freshSuccess:false,
      displayOutcome:'unavailable',finalCause:'external-watchdog',cached:null,cacheAgeMs:null};
    log(output,censored);
    await session.reset();
    return censored;
  }
  const row={...result,watchdogCensored:false};
  log(output,row);
  return row;
}
async function setup(session,condition,logicalId='setup-seed') {
  assert.equal(await session.page.evaluate(key=>localStorage.getItem(key),cacheKey),null);
  const result=await invoke(session,runSpec(logicalId,condition,'setup'),'setup');
  assert(result.freshSuccess && result.cachePersisted && result.attempts.length===1);
  return result.cached;
}

async function paired() {
  for(const condition of ['baseline','protected']) {
    const session=await client(condition);
    try {
      await setup(session,condition);
      for(const slot of schedule.slots) {
        await invoke(session,runSpec(slot.logicalId,condition,'paired'),'logical');
        await wait(fixture.spacingMs);
      }
    } finally {
      await session.context.close();
    }
  }
}

async function applyOffline(session,offline,label) {
  await session.cdp.send('Network.emulateNetworkConditions',{
    offline,latency:0,downloadThroughput:-1,uploadThroughput:-1,connectionType:offline?'none':'ethernet',
  });
  await session.page.waitForFunction(expected=>navigator.onLine===expected,!offline);
  log('offline-transitions',{label,transition:offline?'emulated-offline':'restored-online',at:at(),
    observedNavigatorOnline:await session.page.evaluate(()=>navigator.onLine)});
}

async function offlineScenario(seeded) {
  const label=seeded?'seeded':'empty';
  const session=await client(`offline-${label}`, seeded?{width:1060,height:840}:{width:390,height:844});
  const storage=()=>session.page.evaluate(key=>localStorage.getItem(key),cacheKey);
  try {
    const prior=seeded?await setup(session,'protected','setup-offline-seed'):null;
    const before=await storage();
    await applyOffline(session,true,label);
    const outcome=await invoke(session,runSpec(`offline-${label}`,'protected','offline'),'offline-transitions');
    const after=await storage();
    assert.equal(outcome.displayOutcome,seeded?'stale':'unavailable');
    assert(!outcome.freshSuccess && outcome.attempts.length===4);
    assert(outcome.attempts.every(attempt=>attempt.attemptOutcome==='network-error' && !attempt.abortTriggered));
    assert.deepEqual(outcome.cached,prior);
    assert.equal(after,before);
    const text=await session.page.locator('#outcome').innerText();
    assert.match(text,seeded?/STALE.*Last successful update/:/Snapshot unavailable/);
    assert.equal(await session.page.locator('#snapshot-id').count(),seeded?1:0);
    assert(await session.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    log('offline-transitions',{label,transition:'verified-display',at:at(),text,
      prior,current:outcome.cached,storageBytesUnchanged:before===after,attemptCount:outcome.attempts.length,
      viewport:session.page.viewportSize()});
    await session.page.screenshot({path:resolve(raw,`offline-${label}.png`),fullPage:true});
    await applyOffline(session,false,label);
    if(seeded) {
      const recovery=await invoke(session,runSpec('online-recovery','protected','recovery'),'offline-transitions');
      assert(recovery.freshSuccess && recovery.cachePersisted);
      assert.notEqual(recovery.cached.snapshot.snapshotId,prior.snapshot.snapshotId);
      assert.equal(await session.page.locator('#outcome').innerText(),'Fresh snapshot');
      assert.deepEqual(JSON.parse(await storage()),recovery.cached);
      await session.page.screenshot({path:resolve(raw,'online-recovery.png'),fullPage:true});
    }
  } finally {
    await session.context.close();
  }
}

async function functionalPilot() {
  const session=await client('functional');
  try {
    await setup(session,'protected');
    const delayed=schedule.slots.find(slot=>slot.attempts[0].action==='delay-1500').logicalId;
    const baseline=await invoke(session,runSpec(delayed,'baseline','paired'),'functional');
    assert(baseline.freshSuccess && baseline.attempts.length===1 && baseline.elapsedMs>=fixture.delayMs);
    const protectedResult=await invoke(session,runSpec(delayed,'protected','paired'),'functional');
    assert(protectedResult.attempts[0].abortTriggered);
    assert.equal(protectedResult.attempts[0].attemptOutcome,'timeout');
    assert(protectedResult.attempts.length>=2);
    const before=await session.page.evaluate(key=>localStorage.getItem(key),cacheKey);
    const exhausted=await invoke(session,runSpec('forced-terminal','protected','forced-error'),'functional');
    assert.equal(exhausted.attempts.length,4);
    assert.equal(new Set(exhausted.attempts.map(a=>a.requestId)).size,4);
    assert(exhausted.attempts.every(a=>a.httpStatus===503 && !a.abortTriggered));
    assert.equal(exhausted.displayOutcome,'stale');
    assert.deepEqual(exhausted.cached,JSON.parse(before));
    assert.equal(await session.page.evaluate(key=>localStorage.getItem(key),cacheKey),before);
    await session.page.screenshot({path:resolve(raw,'forced-terminal.png'),fullPage:true});
  } finally {
    await session.context.close();
  }
}

try {
  startBackend();
  for(let step=0;!socketUrl.value&&step<100;step++) {
    assert.equal(backend.exitCode,null,'Backend exited before readiness');
    await wait(100);
  }
  assert(socketUrl.value,'Backend readiness timed out');
  browser=await chromium.launch({channel:'chrome',headless:true});
  config.chrome=browser.version();
  config.endpoint=socketUrl.value+'/api/snapshot';
  json('run.json',config);
  if(profile==='benchmark') await paired();
  else await functionalPilot();
  await offlineScenario(true);
  await offlineScenario(false);
  assert.equal(errors.length,0,'Browser page errors observed');
  if(profile==='benchmark') summarize(raw,resolve(root,'..'));
  config.status='complete';
  console.log(`Completed ${runId}`);
} catch(error) {
  config.status='failed';
  config.failure=error.stack??String(error);
  console.error(error);
  process.exitCode=1;
} finally {
  await browser?.close();
  if(backend&&backend.exitCode===null&&backend.signalCode===null) {
    const exited=new Promise(resolveExit=>backend.once('exit',resolveExit));
    backend.kill('SIGTERM');
    const escalation=setTimeout(()=>backend.kill('SIGKILL'),4_000);
    await exited;
    clearTimeout(escalation);
  }
  config.finishedAt=at();
  config.backendExit={code:backend?.exitCode,signal:backend?.signalCode};
  json('run.json',config);
}
