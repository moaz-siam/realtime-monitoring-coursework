import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtemp,rename,rm} from "node:fs/promises";
import {join} from "node:path";
import {deployment} from "./assets.mjs";
import {origin,remotes,project} from "./config.mjs";
import {navigate,start} from "./runtime.mjs";

export function verifyNavigation(trial, endpoints = Object.fromEntries([...remotes, "shell", "monolith"].map(app=>[app,origin(app)]))) {
  assert.equal(trial.failure,null);
  assert.ok(trial.timing.readyMs>0 && trial.timing.readyMs<15000);
  for (const role of remotes) assert.ok(trial.timing.marks[`module-${role}-ready`] <= trial.timing.readyMs);
  assert.deepEqual(trial.errors,[]);
  assert.ok(trial.requests.length);
  for (const request of trial.requests) {
    assert.ok(request.finish && request.status===200 && !request.failure && !request.cacheEvent &&
      !request.diskCache && !request.serviceWorker && !request.prefetchCache);
    assert.equal(request.protocol,"http/1.1");
    assert.equal(request.encoding,null);
  }
  assert.equal(trial.url,endpoints[trial.variant==="composed" ? "shell" : "monolith"]);
  if (trial.variant==="composed") {
    for (const role of remotes) assert.ok(trial.requests.some(request=>request.url===`${endpoints[role]}/remoteEntry.js`));
  } else assert.ok(trial.requests.every(request=>new URL(request.url).origin===endpoints.monolith));
}

export async function checkDeployment(chrome,servers,onWarm) {
  const before=await deployment();
  const initial={};
  const states={};
  for (const variant of ["composed","monolith"]) {
    const nav=await navigate(chrome,variant);
    try {
      await onWarm(nav.evidence);
      verifyNavigation(nav.evidence);
      const {page}=nav;
      initial[variant]=nav.evidence;
      const content=()=>page.locator("[data-role]").allTextContents();
      const all=await content();
      const chosen=await page.locator(".alerts li").first().locator("strong").textContent();
      await page.getByLabel("Service").selectOption(chosen.toLowerCase());
      const filtered=await content();
      assert.notDeepEqual(all,filtered);
      await page.getByRole("button",{name:"Acknowledge",exact:true}).first().click();
      await page.getByRole("button",{name:"Acknowledged",exact:true}).waitFor();
      assert.ok(await page.getByRole("button",{name:"Acknowledged",exact:true}).isDisabled());
      const acknowledged=await content();
      await page.setViewportSize({width:390,height:844});
      const narrow=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
      assert.ok(narrow);
      states[variant]={all,filtered,acknowledged,narrow,source:chosen};
    } finally { await nav.context.close(); }
  }
  assert.deepEqual(states.composed,states.monolith);
  const analytics=join(project,"dist","analytics");
  const staging=await mkdtemp(join(project,"dist","lab04-proof-"));
  const original=join(staging,"original");
  await rename(analytics,original);
  let changed, revised, unavailable;
  try {
    const log=execFileSync(process.execPath,["scripts/build.mjs","analytics","1.0.1"],{encoding:"utf8"});
    const nav=await navigate(chrome,"composed");
    try {
      revised=nav.evidence;
      verifyNavigation(revised);
      assert.deepEqual(revised.timing.revisions,{monitoring:"1.0.0",analytics:"1.0.1",alerts:"1.0.0"});
      assert.deepEqual(await nav.page.locator("[data-role]").allTextContents(),states.composed.all);
    } finally {await nav.context.close();}
    changed=await deployment();
    for (const app of ["shell","monitoring","alerts","monolith"]) assert.deepEqual(changed[app],before[app]);
    assert.notEqual(changed.analytics.buildId,before.analytics.buildId);
    await servers.running.get("analytics").stop();
    const failed=await navigate(chrome,"composed",{expectReady:false});
    try {
      await failed.page.getByRole("alert").filter({hasText:"Analytics is unavailable"}).waitFor({timeout:5000});
      assert.equal(failed.evidence.timing.readyMs,null);
      assert.ok(failed.evidence.timing.marks["module-monitoring-ready"]>=0);
      assert.ok(failed.evidence.timing.marks["module-alerts-ready"]>=0);
      unavailable=failed.evidence;
    } finally {
      await failed.context.close();
      servers.running.set("analytics",await start("analytics"));
    }
    return {before,after:changed,restoredBuildId:before.analytics.buildId,initial,revised,unavailable,
      featureParity:states,redeployment:{app:"analytics",command:"npm run build -- analytics 1.0.1",buildLog:log}};
  } finally {
    const revision=join(staging,"revision-1.0.1");
    try {await rename(analytics,revision);} catch(error) {if(error.code!=="ENOENT") throw error;}
    await rename(original,analytics);
    await rm(staging,{recursive:true});
    assert.deepEqual(await deployment(),before);
  }
}
