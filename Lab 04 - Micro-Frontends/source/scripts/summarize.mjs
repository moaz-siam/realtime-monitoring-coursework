import assert from "node:assert/strict";
import {mkdir,readFile,writeFile,readdir} from "node:fs/promises";
import {lab} from "./runtime.mjs";
import {verifyNavigation} from "./proof.mjs";
import {statistics,javascriptTotals} from "./statistics.mjs";

const sort=(a,b)=>a.localeCompare(b);
const csv=rows=>{
  const columns=Object.keys(rows[0]);
  const format=value=>/[",\n]/.test(String(value??""))?'"'+String(value).replaceAll('"','""')+'"':String(value??"");
  return [columns.join(","),...rows.map(row=>columns.map(key=>format(row[key])).join(","))].join("\n")+"\n";
};
const directory=new URL("results/raw/",lab);
const id=process.argv[2] ?? (await readdir(directory)).filter(name=>/^l04-\d{14}-[a-f0-9]{8}$/.test(name)).sort(sort).at(-1);
assert.match(id??"",/^l04-\d{14}-[a-f0-9]{8}$/);
const raw=new URL(`${id}/`,directory);
const read=async name=>JSON.parse(await readFile(new URL(name,raw),"utf8"));
const [manifest,proof]=await Promise.all([read("run.json"),read("deployment.json")]);
assert.equal(manifest.status,"complete");
assert.deepEqual(manifest.order, Array.from({length:5},(_,i)=>[`pair-${i+1}-composed`,`pair-${i+1}-monolith`]).flat());
const deploymentAssets=Object.values(proof.before).flatMap(build=>build.assets.map(row=>({...row,buildId:build.buildId})));
const lookup=new Map(deploymentAssets.map(row=>[row.url,row]));
const endpoints=Object.fromEntries(Object.entries(proof.before).map(([app,build])=>[app,build.origin]));
const assets=[];
const perRun=[];
for (const key of manifest.order) {
  const evidence=await read(`${key}.json`);
  verifyNavigation(evidence,endpoints);
  assert.ok(Object.values(evidence.timing.revisions).every(version=>version==="1.0.0"));
  for (const request of evidence.requests) {
    const expected=lookup.get(request.url.endsWith("/") ? request.url+"index.html" : request.url);
    assert.ok(expected,request.url);
    if (expected.type==="js") assert.equal(request.decodedBodyBytes,expected.bytes);
    assets.push({trialId:key,variant:evidence.variant,app:expected.app,url:request.url,requestId:request.requestId,type:expected.type,
      artifactSha256:expected.sha256,artifactBytes:expected.bytes,decodedBodyBytes:request.decodedBodyBytes??null,
      encodedBodyBytes:request.encodedBodyBytes??null,transferBytes:request.transferBytes,protocol:request.protocol,encoding:request.encoding});
  }
  perRun.push({trialId:key,variant:evidence.variant,pair:evidence.pair,readyMs:evidence.timing.readyMs,
    navigationStartEpochMs:evidence.timing.navigationStartEpochMs,
    loadEventMs:evidence.timing.loadEventMs,domContentLoadedMs:evidence.timing.domContentLoadedMs,
    ...javascriptTotals(evidence.requests),allRequests:evidence.requests.length});
}
const summary=["composed","monolith"].map(variant=>{
  const runs=perRun.filter(row=>row.variant===variant);
  const stats=statistics(runs.map(row=>row.readyMs));
  const built=deploymentAssets.filter(row=>row.type==="js" && (variant==="composed"?row.app!=="monolith":row.app==="monolith"));
  const avg=key=>statistics(runs.map(row=>row[key])).mean;
  return {variant,count:stats.count,meanReadyMs:stats.mean,medianReadyMs:stats.median,minReadyMs:stats.min,maxReadyMs:stats.max,
    deploymentJsFiles:built.length,deploymentJsBytes:built.reduce((total,row)=>total+row.bytes,0),
    deploymentUniqueContentHashes:new Set(built.map(row=>row.sha256)).size,
    meanInitialJsUrls:avg("uniqueJsUrls"),meanInitialJsRequests:avg("jsRequests"),
    meanInitialJsEncodedBodyBytes:avg("encodedJsBodyBytes"),meanInitialJsTransferBytes:avg("jsTransferBytes")};
});
const breakdown=Object.keys(proof.before).map(app=>{
  const built=deploymentAssets.filter(row=>row.app===app && row.type==="js");
  const variant=app==="monolith"?"monolith":"composed";
  const subset=perRun.filter(run=>run.variant===variant);
  const perApp=subset.map(run=>assets.filter(a=>a.trialId===run.trialId && a.app===app && a.type==="js"));
  return {app,variant,origin:proof.before[app].origin,jsFiles:built.length,jsBuiltBytes:built.reduce((sum,a)=>sum+a.bytes,0),
    meanJsRequests:statistics(perApp.map(rows=>rows.length)).mean, meanJsTransferBytes:statistics(perApp.map(rows=>rows.reduce((sum,a)=>sum+a.transferBytes,0))).mean};
});
const chart=(rows)=>{
  const panels=[
    ["Deployment JS (KiB)","deploymentJsBytes",1024],
    ["Initial JS transfer (KiB)","meanInitialJsTransferBytes",1024],
    ["Median ready time (ms)","medianReadyMs",1],
  ];
  const draw=panels.map(([label,field,unit],i)=>{
    const y=90+i*107, max=Math.max(...rows.map(row=>row[field]/unit));
    return `<text x="24" y="${y}" font-weight="700">${label}</text>`+rows.map((row,j)=>{
      const value=row[field]/unit, offset=y+30+j*24;
      return `<rect x="168" y="${offset-13}" width="${(365*value/max).toFixed(2)}" height="14" fill="${j?"#107567":"#285a98"}"/><text x="24" y="${offset}">${row.variant==="composed"?"Composed":"Monolith"}</text><text x="550" y="${offset}">${value.toFixed(1)}</text>`;
    }).join("");
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 650 410" width="650" height="410" role="img" aria-labelledby="title description">
<title id="title">Micro-frontends versus monolith</title><desc id="description">Built uncompressed JavaScript size, average observed initial JavaScript transfer, and median navigation to readiness. Five runs per variant.</desc>
<rect width="650" height="410" fill="#f5f7fb"/><g font-family="system-ui,sans-serif" font-size="14" fill="#172c41">
<text x="24" y="36" font-size="24" font-weight="700">Micro-frontends versus monolith</text>
<text x="24" y="58">Chrome loopback · 5 cold-browser-cache navigations per variant</text>${draw}</g></svg>\n`;
};
const output=new URL("results/processed/",lab);
const figures=new URL("figures/",lab);
for(const path of [output,figures]) await mkdir(path,{recursive:true});
for(const [name,rows] of Object.entries({"build-load-comparison.csv":summary,"navigation.csv":perRun,
  "assets.csv":deploymentAssets,"initial-requests.csv":assets,"origin-breakdown.csv":breakdown})) await writeFile(new URL(name,output),csv(rows));
await writeFile(new URL("mfe-size-and-load.svg",figures),chart(summary));
console.table(summary);
