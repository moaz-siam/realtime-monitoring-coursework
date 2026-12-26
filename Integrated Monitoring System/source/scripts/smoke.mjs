import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync,renameSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {chromium} from 'playwright';
import {startRuntime,until} from './runtime.mjs';
import {observe,cdn,expectedChart,setOffline,jsonl} from './browser.mjs';
import {apps,origin,project} from './config.mjs';

const runtime=await startRuntime({mode:'smoke',count:320});
const proof={runId:runtime.runId,scope:'Functional smoke, separate from TASK-009',checks:{},startedAt:new Date().toISOString()};
const write=(name,value)=>writeFileSync(join(runtime.root,name),JSON.stringify(value,null,2)+'\n');
const rows=name=>readFileSync(join(runtime.root,name+'.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const transition=(event,details={})=>jsonl(runtime.root,'transitions',{event,epochMs:Date.now(),...details});
const screenshot=(page,name)=>page.screenshot({path:join(runtime.root,name+'.png'),fullPage:true});
const health=(label)=>runtime.health().then(data=>{
  jsonl(runtime.root,'health',{label,...data});
  return data;
});
const revisions=async page=>Object.fromEntries(await page.locator('[data-role] [data-revision]').evaluateAll(nodes=>
  nodes.map(node=>[node.closest('[data-role]').getAttribute('data-role'),node.getAttribute('data-revision')])));
const everyPanel=async page=>{
  for(const role of ['monitoring','analytics','alerts']) await page.locator(`[data-role="${role}"] [data-revision]`).waitFor();
};
const chartReady=async page=>{
  await page.waitForFunction(()=>Boolean(window.Chart?.getChart(document.querySelector('canvas'))),null,{timeout:10000});
  return page.evaluate(()=>{
    const canvas=document.querySelector('canvas'),chart=window.Chart.getChart(canvas);
    return {version:window.Chart.version,points:chart.data.datasets[0].data.filter(Number.isFinite).length,
      pixels:canvas.width*canvas.height};
  });
};
const cursor=page=>page.locator('main').getAttribute('data-cursor').then(Number);
const settled=async(page,state)=>{
  await page.waitForFunction(value=>document.querySelector('[data-testid="snapshot-state"]')?.textContent?.includes(value),
    state,{timeout:10000});
};
const openExperiment=async page=>{
  const button=page.getByRole('button',{name:'Refresh snapshot'});
  if(!await button.isVisible()) await page.getByText('Experiment controls',{exact:true}).click();
};
const switchMode=async(page,mode)=>{
  const pre=await cursor(page);
  await page.getByLabel('Transport').selectOption(mode);
  await until(async()=>{
    const h=await health('switch-'+mode);
    if(mode==='ws') return h.clients.ws===1&&h.clients.sse===0;
    if(mode==='sse') return h.clients.ws===0&&h.clients.sse===1;
    return h.clients.ws===0&&h.clients.sse===0;
  },6000,mode+' exclusive connection');
  await until(async()=>await cursor(page)>pre,6000,mode+' live data');
  const post=await cursor(page);
  transition('transport-switch',{mode,pre,post});
  return {pre,post};
};
const digestBuilds=()=>Object.fromEntries(apps.map(name=>{
  const root=join(project,'dist',name);
  const files=readdirSync(root,{recursive:true,withFileTypes:true}).filter(d=>d.isFile())
    .map(d=>resolve(d.parentPath,d.name).slice(root.length+1)).sort();
  const digest=createHash('sha256');
  for(const f of files)digest.update(f).update('\0').update(readFileSync(join(root,f))).update('\0');
  return [name,{digest:digest.digest('hex'),files:files.length}];
}));

let browser;
try {
  console.log(runtime.runId);
  browser=await chromium.launch({channel:'chrome',headless:true});
  proof.chrome=browser.version();
  const primary=await observe(browser,runtime,'primary');
  const page=primary.page;
  await everyPanel(page);
  await settled(page,'fresh');
  await health('ready');
  const producer=runtime.startProducer();
  await until(async()=>await cursor(page)>=15,8000,'live events');
  const asset=await until(()=>primary.assets.find(a=>a.url===cdn&&a.status===200),10000,'CDN body');
  assert.equal(asset.sha256,expectedChart);
  assert.equal(asset.decodedBytes,208522);
  assert.equal(await page.getByTestId('asset-source').textContent(),'CDN');
  const chart=await chartReady(page);
  assert(chart.points>0&&chart.version==='4.5.1');
  const common=await page.waitForFunction(()=>{
    const mark=document.querySelector('[data-role="analytics"] [data-event-id]')?.getAttribute('data-event-id');
    return mark&&['monitoring','alerts'].every(role=>Boolean(document.querySelector(`[data-role="${role}"] [data-event-id="${CSS.escape(mark)}"]`)))?mark:false;
  },null,{timeout:10000}).then(value=>value.jsonValue());
  assert.deepEqual(primary.errors,[]);
  proof.checks.simultaneous={asset,chart,common,revisions:await revisions(page),cursor:await cursor(page),health:await health('simultaneous')};
  await screenshot(page,'desktop-1440');
  const selectedAlert=await page.locator('[data-role="alerts"] li').first().getAttribute('data-event-id');
  await page.locator(`[data-role="alerts"] li[data-event-id="${selectedAlert}"]`).getByRole('button',{name:'Acknowledge'}).click();
  await page.locator(`[data-role="alerts"] li[data-event-id="${selectedAlert}"]`).getByText('Acknowledged').waitFor({timeout:5000});
  proof.checks.acknowledged=selectedAlert;

  proof.checks.transports={};
  for(const mode of ['rest','sse','ws']) proof.checks.transports[mode]=await switchMode(page,mode);
  const firstStop=Date.now();
  const stopped=await runtime.stopRole('analytics');
  assert.equal(stopped.code,0);
  const absent=Date.now();
  transition('analytics-stopped',{firstStop,absent});
  const degraded=await until(async()=>{
    const h=await health('analytics-stopped');
    return h.roles.analytics==='stopped'&&h.queues?.analytics.ready>=12&&h.queues?.analytics.consumers===0?h:null;
  },9000,'real Analytics backlog');
  await screenshot(page,'analytics-degraded');
  const restartRequested=Date.now();
  const replacement=await runtime.startWorker('analytics');
  const restartReady=Date.now();
  transition('analytics-restarted',{restartRequested,restartReady,replacementPid:replacement.pid});
  const recovered=await until(async()=>{
    const h=await health('analytics-recovering');
    return h.queues?.analytics.ready===0&&h.queues?.analytics.consumers===1&&h.cursor>degraded.cursor+8?h:null;
  },10000,'Analytics drain');
  const confirmed=rows('producer').filter(r=>r.publishState==='confirmed'&&r.publishStateAtEpochMs>=absent&&r.publishStateAtEpochMs<restartRequested);
  assert(confirmed.length>=12);
  const alerts=new Map(rows('alerts-journal').map(r=>[r.eventId,r]));
  const analytics=new Map(rows('analytics-journal').map(r=>[r.eventId,r]));
  assert(confirmed.every(r=>alerts.has(r.eventId)&&analytics.has(r.eventId)));
  assert(confirmed.some(r=>alerts.get(r.eventId).processedAtEpochMs<restartRequested));
  assert(confirmed.every(r=>analytics.get(r.eventId).processedAtEpochMs>=restartRequested));
  proof.checks.analyticsRecovery={firstStop,absent,restartRequested,restartReady,replacementPid:replacement.pid,
    absentConfirmedIds:confirmed.map(r=>r.eventId),absentAlertsCommittedBeforeRestart:confirmed.filter(r=>alerts.get(r.eventId).processedAtEpochMs<restartRequested).length,degraded,recovered};

  const producerExit=await producer.exited;
  assert.equal(producerExit.code,0);
  await until(async()=>await cursor(page)===320,12000,'complete browser drain');
  const required=rows('producer').filter(r=>r.publishState==='confirmed').map(r=>r.eventId);
  const matched=(name,predicate)=>new Set(rows(name).filter(predicate).map(r=>r.eventId));
  assert.equal(required.length,320);
  const sets={
    analytics:matched('analytics-journal',()=>true),alerts:matched('alerts-journal',()=>true),
    gateway:matched('gateway',r=>r.action==='paired'),reached:matched('browser',r=>r.clientId==='primary'&&r.kind==='receipt'),
    committed:matched('browser',r=>r.clientId==='primary'&&r.kind==='commit'),
  };
  for(const [key,ids] of Object.entries(sets))assert(required.every(id=>ids.has(id)),key+' has missing IDs');
  const delivery=rows('browser').filter(r=>r.clientId==='primary'&&r.kind==='receipt');
  assert.equal(delivery.length,320);
  proof.checks.reconciliation={confirmed:320,...Object.fromEntries(Object.entries(sets).map(([key,ids])=>[key,ids.size])),
    observedDuplicateFrames:rows('browser').filter(r=>r.clientId==='primary'&&r.kind==='duplicate').length};

  for(const [width,height] of [[1280,800],[768,1024],[390,844]]){
    await page.setViewportSize({width,height});
    await pause(150);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Overflow at ${width}`);
    await screenshot(page,'viewport-'+width);
  }
  await page.keyboard.press('Tab');
  assert(await page.evaluate(()=>['A','BUTTON','SELECT','SUMMARY','DIV'].includes(document.activeElement.tagName)));
  await page.getByRole('link',{name:'Live Monitoring'}).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading',{name:'Live Monitoring',exact:true}).waitFor();
  await page.getByRole('link',{name:'System Health'}).click();
  await openExperiment(page);
  await page.getByLabel('Snapshot fault profile').selectOption('transient');
  await page.getByRole('button',{name:'Refresh snapshot'}).click();
  await settled(page,'fresh');
  const trace=await page.getByTestId('snapshot-attempts').textContent();
  assert.match(trace,/#1 timeout.*#2 http-error \(503\).*#3 fresh \(200\)/);
  const seedId=await page.getByTestId('snapshot-id').textContent();
  const storage=()=>page.evaluate(()=>localStorage.getItem('relay.snapshot.v1.last-success'));
  const before=await storage();
  await page.getByLabel('Snapshot fault profile').selectOption('unavailable');
  await page.getByRole('button',{name:'Refresh snapshot'}).click();
  await settled(page,'STALE');
  assert.equal(await storage(),before);
  assert.match(await page.getByTestId('stream-link').textContent(),/Connected/);
  assert.equal((await page.getByTestId('snapshot-attempts').textContent()).match(/503/g).length,4);
  await screenshot(page,'snapshot-stale-online');
  await page.getByLabel('Snapshot fault profile').selectOption('healthy');
  await setOffline(primary,true);
  await page.getByRole('button',{name:'Refresh snapshot'}).click();
  await settled(page,'STALE');
  assert.equal(await storage(),before);
  await screenshot(page,'snapshot-stale-offline');
  await setOffline(primary,false);
  await settled(page,'fresh');
  assert.notEqual(await storage(),before);
  await page.getByTestId('stream-link').getByText('Connected',{exact:true}).waitFor({timeout:10000});
  proof.checks.snapshots={transient:trace,seedId,record:JSON.parse(before),recovered:JSON.parse(await storage())};

  const fallback=await observe(browser,runtime,'cdn-blocked',{width:390,height:844},{blockCdn:true});
  try {
    const p=fallback.page;
    await everyPanel(p);
    await settled(p,'fresh');
    const local=await until(()=>fallback.assets.find(a=>a.url.endsWith('/vendor/chart.umd.min.js')),8000,'verified fallback asset');
    assert.equal(local.sha256,expectedChart);assert.equal(local.decodedBytes,208522);
    assert.equal(await p.getByTestId('asset-source').textContent(),'Local fallback');
    const drawn=await chartReady(p);
    assert(drawn.points>0);
    await screenshot(p,'cdn-fallback');
    await p.getByRole('link',{name:'System Health'}).click();
    await openExperiment(p);
    await p.evaluate(()=>localStorage.removeItem('relay.snapshot.v1.last-success'));
    await setOffline(fallback,true);
    await p.getByRole('button',{name:'Refresh snapshot'}).click();
    await settled(p,'unavailable');
    assert.equal(await p.getByTestId('snapshot-id').count(),0);
    await screenshot(p,'snapshot-empty-offline');
    await setOffline(fallback,false);
    await settled(p,'fresh');
    proof.checks.fallback={local,chart:drawn,offlineEmpty:'unavailable',restored:'fresh'};
  } finally {await fallback.context.close();}

  const old=digestBuilds();
  const staging=mkdtempSync(join(project,'dist','analytics-update-'));
  const active=join(project,'dist','analytics');
  const original=join(staging,'original');
  execFileSync(process.execPath,['scripts/build.mjs','analytics','1.0.1'],{cwd:project,
    env:{...process.env,RELAY_BUILD_ROOT:staging},stdio:['ignore','pipe','pipe']});
  renameSync(active,original);
  try{
    renameSync(join(staging,'analytics'),active);
    const after=digestBuilds();
    for(const app of ['shell','monitoring','alerts']) assert.deepEqual(after[app],old[app]);
    assert.notEqual(after.analytics.digest,old.analytics.digest);
    const revised=await observe(browser,runtime,'analytics-revision');
    try{
      await everyPanel(revised.page);
      assert.deepEqual(await revisions(revised.page),{analytics:'1.0.1',monitoring:'1.0.0',alerts:'1.0.0'});
      await chartReady(revised.page);
      await screenshot(revised.page,'independent-analytics-revision');
      proof.checks.redeployment={before:old,after,revisions:await revisions(revised.page),remoteUrl:origin('analytics')+'/remoteEntry.js'};
    } finally {await revised.context.close();}
  } finally {
    if(readdirSync(join(project,'dist')).includes('analytics')) renameSync(active,join(staging,'revision-1.0.1'));
    renameSync(original,active);
  }
  assert.deepEqual(digestBuilds(),old);
  await runtime.stopRole('remote-analytics');
  const missing=await observe(browser,runtime,'remote-analytics-unavailable');
  try{
    await missing.page.getByRole('heading',{name:'Analytics unavailable'}).waitFor({timeout:8000});
    for(const role of ['monitoring','alerts']) await missing.page.locator(`[data-role="${role}"] [data-revision]`).waitFor();
    assert(await missing.page.getByRole('button',{name:'Reload console to retry'}).isVisible());
    await screenshot(missing.page,'remote-analytics-unavailable');
    proof.checks.remoteIsolation={failed:'analytics',available:['monitoring','alerts'],retry:'full reload'};
  } finally {await missing.context.close();}
  assert.deepEqual(primary.errors,[]);
  proof.status='complete';
} catch(error){
  proof.status='incomplete';proof.failure=error.stack??error.message;
  console.error(error);
  process.exitCode=1;
} finally {
  await browser?.close();
  try {await runtime.cleanup();}catch(error){proof.status='incomplete';proof.cleanupError=error.message;process.exitCode=1;}
  proof.finishedAt=new Date().toISOString();
  write('smoke.json',proof);
  console.log(JSON.stringify({runId:runtime.runId,status:proof.status,checks:Object.keys(proof.checks)}));
}
