import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdir,readFile,readdir,writeFile,appendFile} from "node:fs/promises";
import {arch,cpus,release,totalmem} from "node:os";
import {setTimeout as sleep} from "node:timers/promises";
import {broker,chrome,lab,launch,ports,root,stringify,until} from "./runtime.mjs";

const mode=process.argv[2]??"benchmark";
if(!["benchmark","pilot","demo"].includes(mode)) throw new Error("Unknown run mode");
const full=mode!=="pilot";
const plan={seed:202607,rate:10,intervalMs:100,warmupSeconds:full?5:1,measuredSeconds:full?60:5,
  stopSecond:full?20:1,restartSecond:full?40:3,drainSeconds:30,sampleMs:1000};
const kinds=mode==="benchmark"?["base","base","base","recovery","recovery"]:["recovery"];
const id=`l07-${new Date().toISOString().replace(/[^0-9]/g,"").slice(0,14)}-${randomUUID().slice(0,8)}`;
const base=new URL(`results/${mode==="benchmark"?"raw":"pilots"}/${id}/`,lab);
await mkdir(base,{recursive:true});
console.log("Campaign",id);
const write=(folder,file,value)=>writeFile(new URL(file,folder),stringify(value));
const line=(folder,file,value)=>appendFile(new URL(file,folder),JSON.stringify(value)+"\n");
const logCount=async(folder,filename,action)=>{
  try {
    return (await readFile(new URL(filename,folder),"utf8")).trim().split("\n").filter(Boolean).reduce((total,line)=>{
      try {return total+(JSON.parse(line).action===action?1:0);} catch {return total;}
    },0);
  } catch(error) {if(error.code==="ENOENT") return 0;throw error;}
};
const modeArguments={benchmark:"benchmark:lab7",pilot:"pilot",demo:"demo"};
let interrupted=false;
for(const signal of ["SIGINT","SIGTERM"]) process.on(signal,()=>{interrupted=true;});
function checkInterrupt(){if(interrupted) throw new Error("Campaign interrupted");}
const health=async()=>{
  const res=await fetch(`http://127.0.0.1:${ports.gateway}/health`,{signal:AbortSignal.timeout(3000)});
  return res.json();
};
async function fingerprint(dir){
  const md=createHash("sha256");
  const visit=async(path,relative)=>{
    for(const name of (await readdir(path,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      if(["node_modules","dist",".git"].includes(name.name)) continue;
      const rel=relative+name.name;
      const sub=new URL(name.name+(name.isDirectory()?"/":""),path);
      if(name.isDirectory()) await visit(sub,rel+"/");
      else if(name.isFile()) md.update(rel+"\0").update(createHash("sha256").update(await readFile(sub)).digest("hex"));
    }
  };
  await visit(dir,"");
  return md.digest("hex");
}

async function trial(number,kind,stack,browser){
  const runId=`${id}-${String(number).padStart(2,"0")}`;
  const folder=new URL(`${runId}/`,base);
  await mkdir(folder);
  const vhost="%2F";
  const queue=role=>`${runId}.${role}`;
  const getQueue=role=>stack.api(`queues/${vhost}/${encodeURIComponent(queue(role))}`);
  const env={...stack.env,L07_RUN_ID:runId,L07_EVIDENCE:decodeURIComponent(folder.pathname)};
  const manifest={runId,kind,plan,status:"incomplete",startedAtUtc:new Date().toISOString(),clock:{},schedule:null,received:null};
  const save=()=>write(folder,"run.json",manifest);
  const browserContext=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:"block"});
  const roles=new Map();
  const transitions=[];
  const mark=async (role,transition,info={})=>{
    const value={consumerId:role,transition,epochMs:Date.now(),...info};
    transitions.push(value);
    await line(folder,"process-transitions.jsonl",value);
    return value;
  };
  const start=async(role,extra={})=>{
    const proc=await launch(role,{...env,...extra},folder);
    roles.set(role,proc);
    await mark(role,role==="producer"?"spawned":"ready",{pid:proc.pid});
    return proc;
  };
  const snapshot=async(reason)=>{
    await Promise.all(["analytics","alerts","results"].map(async role=>{
      const state=await getQueue(role);
      const {messages_ready:readyCount,messages_unacknowledged:unackedCount,consumers:consumerCount}=state;
      await line(folder,"queue-depth.jsonl",{role,queueId:queue(role),reason,sampleEpochMs:Date.now(),
        readyCount:readyCount??null,unackedCount:unackedCount??null,consumerCount:consumerCount??null});
    }));
  };
  const errors=[],handshakes=[];
  let page, producer, failure, sampling, samplePending=Promise.resolve();
  await save();
  try {
    await start("gateway");
    await start("analytics");
    await start("alerts");
    const exchange=`${runId}.events`;
    const [observed,...queues]=await Promise.all([stack.api(`exchanges/${vhost}/${exchange}/bindings/source`),...["analytics","alerts","results"].map(getQueue)]);
    assert.deepEqual(observed.map(item=>item.destination).sort(),[queue("alerts"),queue("analytics")].sort());
    for(const item of queues) assert.equal(item.durable,true);
    const declared=await stack.api(`exchanges/${vhost}/${exchange}`);
    assert.equal(declared.durable,true);assert.equal(declared.type,"fanout");
    await write(folder,"broker-topology.json",{exchange,exType:declared.type,durable:declared.durable,
      expectedBindings:[queue("analytics"),queue("alerts")],observedBindings:observed.map(row=>({source:row.source,destination:row.destination,routingKey:row.routing_key})),
      queues:queues.map(row=>({name:row.name,durable:row.durable,type:row.type})),prefetch:16,manualAck:true,checkedEpochMs:Date.now()});
    page=await browserContext.newPage();
    page.on("pageerror",error=>errors.push(error.message));
    page.on("console",message=>{if(message.type()==="error") errors.push(message.text());});
    const session=await browserContext.newCDPSession(page);
    await session.send("Network.enable");
    session.on("Network.webSocketHandshakeResponseReceived",event=>handshakes.push({requestId:event.requestId,responseStatus:event.response.status,timestamp:event.timestamp}));
    await page.goto(`http://127.0.0.1:${ports.gateway}/?capture`,{timeout:8000});
    await page.getByRole("status").filter({hasText:"Connected"}).waitFor({timeout:5000});
    assert.equal(await page.evaluate(()=>document.visibilityState),"visible");
    assert.equal((await health()).clients,1);
    assert.ok(handshakes.some(row=>row.responseStatus===101));
    const clock=async()=>{
      const before=Date.now(),browser=await page.evaluate(()=>Date.now()),gateway=(await health()).epochMs,after=Date.now();
      return {before,browser,gateway,after,valid:browser>=before-1&&browser<=after+1&&gateway>=before-1&&gateway<=after+1};
    };
    manifest.clock.before=await clock();
    assert.ok(manifest.clock.before.valid);
    await snapshot("pre-production");
    const startAt=Date.now()+1200;
    const measuredStart=startAt+1000*plan.warmupSeconds;
    const measuredEnd=measuredStart+1000*plan.measuredSeconds;
    manifest.schedule={warmupStart:startAt,measuredStart,measuredEnd,drainLimit:measuredEnd+1000*plan.drainSeconds};
    const total=(plan.warmupSeconds+plan.measuredSeconds)*plan.rate;
    await save();
    producer=await start("producer",{L07_START:String(startAt),L07_SEED:String(plan.seed),L07_INTERVAL:String(plan.intervalMs),
      L07_WARMUP:String(plan.warmupSeconds*plan.rate),L07_COUNT:String(total)});
    sampling=setInterval(()=>{
      samplePending=samplePending.then(()=>snapshot("periodic")).catch(error=>errors.push("queue sample: "+error.message));
    },plan.sampleMs);
    const at=async when=>{
      while(Date.now()<when){
        checkInterrupt();
        for(const [role,proc] of roles) if(role!=="producer"&&!proc.active()) throw new Error(`${role} exited unexpectedly`);
        await sleep(Math.min(100,when-Date.now()));
      }
    };
    if(kind==="recovery"){
      await at(measuredStart+1000*plan.stopSecond);
      const old=roles.get("analytics");
      await mark("analytics","stop-requested",{pid:old.pid});
      const [code,signal]=await old.stop();
      await mark("analytics","stopped",{pid:old.pid,code,signal});
      assert.equal(code,0,"Analytics must stop gracefully");
      roles.delete("analytics");
      await until(async()=> (await getQueue("analytics")).consumers===0,5000,()=>"Broker still reports an Analytics consumer");
      await snapshot("confirmed-stopped");
      await at(measuredStart+1000*plan.restartSecond);
      await snapshot("before-restart");
      await mark("analytics","restart-requested");
      const replacement=await start("analytics");
      assert.notEqual(replacement.pid,old.pid);
      await until(async()=> (await getQueue("analytics")).consumers===1,5000,()=>"Broker did not reconnect Analytics");
      await mark("analytics","broker-reconnected",{pid:replacement.pid});
    }
    await at(measuredEnd);
    await until(()=>!producer.active(),5000,()=>"Producer did not complete");
    assert.deepEqual(await producer.exit,[0,null]);
    await mark("producer","completed",{pid:producer.pid});
    const deadline=manifest.schedule.drainLimit;
    await until(async()=>{
      checkInterrupt();
      const receiptCount=await page.evaluate(()=>window.lab07.receipts.length);
      return receiptCount>=total && await logCount(folder,"analytics-deliveries.jsonl","acked")>=total &&
        await logCount(folder,"alerts-deliveries.jsonl","acked")>=total;
    },Math.max(1,deadline-Date.now()),()=>"Measured pipeline did not drain");
    await until(async()=>{
      const states=await Promise.all(["analytics","alerts","results"].map(getQueue));
      return states.every(state=>state.messages_ready===0&&state.messages_unacknowledged===0);
    },Math.max(1,deadline-Date.now()),()=>"Broker depth did not settle to zero");
    await snapshot("drained");
    manifest.clock.after=await clock();
    assert.ok(manifest.clock.after.valid);
    if(mode==="pilot"){
      assert.ok(Number(await page.getByTestId("received").textContent())>=total);
      await page.setViewportSize({width:390,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.equal(await page.locator(".cards article").count(),3);
    }
    assert.deepEqual(errors,[]);
    manifest.status="complete";
  } catch(error){failure=error;manifest.status="incomplete";manifest.error=error.stack??error.message;}
  finally {
    clearInterval(sampling);
    await samplePending;
    if(page && !page.isClosed()){
      const client=await page.evaluate(()=>window.lab07??null).catch(()=>null);
      if(client){
        manifest.received=client.receipts.length;
        if(client.invalid) {manifest.status="incomplete";failure??=new Error("Invalid browser update");}
        await write(folder,"browser.json",{...client,handshakes,errors});
        const fields=["eventId","clientId","streamId","cursor","receivedAtEpochMs","producedAtEpochMs","duplicate"];
        await writeFile(new URL("dashboard.csv",folder),fields.join(",")+"\n"+client.receipts.map(row=>fields.map(field=>field==="clientId"?"chrome-1":row[field]).join(",")).join("\n")+"\n");
      }
    }
    const depth=await readFile(new URL("queue-depth.jsonl",folder),"utf8").catch(error=>{if(error.code==="ENOENT")return "";throw error;});
    if(depth){
      const fields=["role","queueId","reason","sampleEpochMs","readyCount","unackedCount","consumerCount"];
      await writeFile(new URL("queue-depth.csv",folder),fields.join(",")+"\n"+depth.trim().split("\n").map(line=>{const row=JSON.parse(line);return fields.map(f=>row[f]??"").join(",");}).join("\n")+"\n");
    }
    await browserContext.close();
    await Promise.all([...roles.values()].map(proc=>proc.stop()));
    manifest.finishedAtUtc=new Date().toISOString();
    await save();
  }
  if(failure) throw failure;
  console.log(runId,kind,"complete",manifest.received,"browser receipts including warm-up");
  return runId;
}

const version=JSON.parse(await readFile(new URL("package.json",root),"utf8"));
const campaign={id,mode,plan,kinds,order:[],status:"incomplete",startedAtUtc:new Date().toISOString(),
  command:`npm run ${modeArguments[mode]}`,sourceFingerprint:await fingerprint(root),fingerprintMethod:"Sorted relative paths and SHA-256, excluding installed and generated output",
  versions:{node:process.version,npm:execFileSync("npm",["--version"],{encoding:"utf8"}).trim(),...version.dependencies,...version.devDependencies},
  environment:{os:(await readFile("/etc/os-release","utf8")).match(/^PRETTY_NAME=(.*)$/m)?.[1],release:release(),arch:arch(),cpu:cpus()[0]?.model,ramBytes:totalmem()},
};
let stack,browser;
try {
  stack=await broker(id);
  campaign.broker=stack.evidence;
  browser=await chrome(mode!=="demo");
  campaign.versions.chrome=browser.version();
  await write(base,"campaign.json",campaign);
  for(const [index,kind] of kinds.entries()){
    checkInterrupt();
    campaign.order.push(await trial(index+1,kind,stack,browser));
    await write(base,"campaign.json",campaign);
  }
  campaign.status="complete";
} catch(error){
  campaign.error=error.message;
  console.error(error);
  process.exitCode=1;
} finally {
  await browser?.close();
  if(stack) {
    try {
      campaign.cleanup=stack.stop();
      if(Object.values(campaign.cleanup).some(Boolean)) throw new Error("Task resources remain");
    } catch(error) {campaign.cleanupError=error.message;console.error(error);process.exitCode=1;}
  }
  campaign.finishedAtUtc=new Date().toISOString();
  await write(base,"campaign.json",campaign);
}
