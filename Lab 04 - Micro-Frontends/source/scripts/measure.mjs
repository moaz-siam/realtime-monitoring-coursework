import {randomUUID} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {arch,cpus,release,totalmem} from "node:os";
import {execFileSync} from "node:child_process";
import {lab,stack,openChrome,navigate,save,viewport} from "./runtime.mjs";
import {checkDeployment,verifyNavigation} from "./proof.mjs";
import {seed} from "../shared/fixture.mjs";

const id=`l04-${new Date().toISOString().replace(/[^0-9]/g,"").slice(0,14)}-${randomUUID().slice(0,8)}`;
const directory=new URL(`results/raw/${id}/`,lab);
await mkdir(directory);
console.log("Campaign",id);
const pf=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));
const run={id,scenario:"L04-BUILD",protocolVersion:"1.0",seed,viewport,startedAtUtc:new Date().toISOString(),
  status:"incomplete",command:"npm run benchmark",version:{node:process.version,npm:execFileSync("npm",["--version"],{encoding:"utf8"}).trim(),...pf.dependencies,...pf.devDependencies},
  environment:{os:(await readFile("/etc/os-release","utf8")).match(/^PRETTY_NAME=(.*)$/m)?.[1],release:release(),architecture:arch(),cpu:cpus()[0]?.model,memoryBytes:totalmem()},
  order:[],ports:{},cachePolicy:"fresh contexts, CDP cache disabled, service worker blocked and bypassed",
};
const write=(name,data)=>writeFile(new URL(name,directory),save(data));
let servers,chrome;
try {
  servers=await stack();
  run.ports=Object.fromEntries([...servers.running].map(([app,server])=>[app,{pid:server.pid}]));
  chrome=await openChrome();
  run.version.chrome=chrome.version();
  await write("run.json",run);
  const proof=await checkDeployment(chrome,servers,evidence=>write(`warmup-${evidence.variant}.json`,evidence));
  await write("deployment.json",proof);
  for (let pair=1;pair<=5;pair++) for (const variant of ["composed","monolith"]) {
    const trialId=`pair-${pair}-${variant}`;
    const nav=await navigate(chrome,variant);
    try {
      await write(`${trialId}.json`,{trialId,pair,...nav.evidence});
      run.order.push(trialId);
      verifyNavigation(nav.evidence);
      console.log(trialId,nav.evidence.timing.readyMs.toFixed(2),"ms");
    } finally {await nav.context.close();}
  }
  run.status="complete";
} catch(error) {
  run.error=error.stack??error.message;
  console.error(error);
  process.exitCode=1;
} finally {
  await chrome?.close();
  await servers?.close();
  run.finishedAtUtc=new Date().toISOString();
  await write("run.json",run);
}
