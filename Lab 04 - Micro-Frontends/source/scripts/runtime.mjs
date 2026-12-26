import {spawn} from "node:child_process";
import {once} from "node:events";
import {setTimeout as pause} from "node:timers/promises";
import {chromium} from "playwright";
import {apps,origin} from "./config.mjs";

export const lab = new URL("../../", import.meta.url);
export const save = (value) => JSON.stringify(value,null,2)+"\n";
export const viewport = {width:1440,height:900};
export const openChrome = () => chromium.launch({headless:true, executablePath:process.env.CHROME_PATH ?? "/usr/bin/google-chrome"});
export async function start(app) {
  const child = spawn(process.execPath,["scripts/serve.mjs",app],{stdio:["ignore","pipe","pipe"]});
  const exit = once(child,"exit");
  let output="";
  for (const stream of [child.stdout,child.stderr]) stream.on("data",value=>{output+=value;});
  const stop = async () => {
    if (child.exitCode===null && child.signalCode===null) child.kill("SIGTERM");
    await exit;
  };
  try {
    for (let i=0;i<150;i++) {
      if (output.includes(`LAB04_READY ${app} ${origin(app)}`)) return {stop,pid:child.pid};
      if (child.exitCode!==null || child.signalCode!==null) break;
      await pause(30);
    }
    throw new Error(`Server did not bind for ${app}: ${output}`);
  } catch (error) {
    await stop(); throw error;
  }
}
export async function stack() {
  const running=new Map();
  const close=()=>Promise.all([...running.values()].map(server=>server.stop()));
  try {
    for (const app of apps) running.set(app,await start(app));
    return {running,close};
  } catch (error) {
    await close(); throw error;
  }
}

export async function navigate(browser,variant,{size=viewport,expectReady=true}={}) {
  const context=await browser.newContext({viewport:size, serviceWorkers:"block"});
  try {
    const page=await context.newPage();
    const session=await context.newCDPSession(page);
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled",{cacheDisabled:true});
    await session.send("Network.setBypassServiceWorker",{bypass:true});
    const requests=new Map(), records=[], errors=[];
    const note=(kind,event)=>records.push({kind,...event});
    page.on("pageerror",error=>errors.push({kind:"pageerror",message:error.message}));
    page.on("console",msg=>{
      if (msg.type()==="error" || msg.type()==="warning") errors.push({kind:msg.type(),message:msg.text()});
    });
    session.on("Network.requestWillBeSent",e=>{
      if (!/^http/.test(e.request.url)) return;
      const row={requestId:e.requestId,url:e.request.url,start:e.timestamp,method:e.request.method,initial:true};
      requests.set(e.requestId,row);
      note("request",row);
    });
    session.on("Network.responseReceived",e=>{
      const row=requests.get(e.requestId);if (!row) return;
      const headers=Object.fromEntries(Object.entries(e.response.headers).map(([k,v])=>[k.toLowerCase(),v]));
      const fields={requestId:e.requestId,status:e.response.status,responseAt:e.timestamp,mime:e.response.mimeType,
        protocol:e.response.protocol,encoding:headers["content-encoding"]??null,connectionId:e.response.connectionId,
        connectionReused:e.response.connectionReused,diskCache:e.response.fromDiskCache??false,
        serviceWorker:e.response.fromServiceWorker??false,prefetchCache:e.response.fromPrefetchCache??false};
      Object.assign(row,fields);note("response",fields);
    });
    session.on("Network.requestServedFromCache",e=>{
      const row=requests.get(e.requestId);if (!row) return;
      row.cacheEvent=true;note("served-from-cache",{requestId:e.requestId});
    });
    session.on("Network.dataReceived",e=>{
      const row=requests.get(e.requestId);if (!row) return;
      row.decodedBodyBytes=(row.decodedBodyBytes??0)+e.dataLength;
      row.encodedBodyBytes=(row.encodedBodyBytes??0)+e.encodedDataLength;
      note("data",{requestId:e.requestId,timestamp:e.timestamp,dataLength:e.dataLength,encodedDataLength:e.encodedDataLength});
    });
    session.on("Network.loadingFinished",e=>{
      const row=requests.get(e.requestId);if (!row) return;
      row.finish=e.timestamp;row.transferBytes=e.encodedDataLength;
      note("finished",{requestId:e.requestId,timestamp:e.timestamp,encodedDataLength:e.encodedDataLength});
    });
    session.on("Network.loadingFailed",e=>{
      const row=requests.get(e.requestId);if (!row) return;
      row.failure=e.errorText;
      note("failed",{requestId:e.requestId,timestamp:e.timestamp,errorText:e.errorText});
    });
    const url=origin(variant==="composed"?"shell":"monolith");
    let failure=null;
    const startedAtUtc=new Date().toISOString();
    const deadline=Date.now()+15000;
    const remaining=()=>Math.max(1,deadline-Date.now());
    try {
      await page.goto(url,{waitUntil:"domcontentloaded",timeout:remaining()});
      if (expectReady) await page.waitForFunction(()=>document.documentElement.dataset.dashboardReady==="true",null,{timeout:remaining()});
      await page.waitForLoadState("networkidle",{timeout:remaining()});
    } catch (error) { failure=error.message; }
    const timing=await page.evaluate(()=>{
      const nav=performance.getEntriesByType("navigation")[0];
      const marks=Object.fromEntries(performance.getEntriesByType("mark").map(mark=>[mark.name,mark.startTime]));
      return {readyMs:marks["dashboard-ready"]??null, marks,navigationStartEpochMs:performance.timeOrigin,
        domContentLoadedMs:nav?.domContentLoadedEventEnd??null,loadEventMs:nav?.loadEventEnd??null,
        revisions:Object.fromEntries([...document.querySelectorAll("[data-role]")].map(node=>[node.dataset.role,node.querySelector("[data-revision]")?.dataset.revision??null])),
      };
    });
    return {page,context,evidence:{variant,url,startedAtUtc,viewport:size,cacheMode:"fresh context; CDP cache disabled; service workers bypassed",
      failure,timing,requests:[...requests.values()],records,errors}};
  } catch(error) {await context.close();throw error;}
}
