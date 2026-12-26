import {appendFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
export const cdn='https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js';
export const expectedChart='48444a82d4edcb5bec0f1965faacdde18d9c17db3063d042abada2f705c9f54a';
export const jsonl=(directory,name,row)=>appendFileSync(join(directory,name+'.jsonl'),JSON.stringify(row)+'\n');

export async function observe(browser,runtime,clientId,viewport={width:1440,height:900},{blockCdn=false}={}){
  const context=await browser.newContext({viewport,serviceWorkers:'block'});
  try {
    await context.exposeBinding('relayEvidence',(_,row)=>jsonl(runtime.root,'browser',{runId:runtime.runId,clientId,...row}));
    if(blockCdn) await context.route(cdn,route=>route.abort('failed'));
    const page=await context.newPage();
    const cdp=await context.newCDPSession(page);
    const log=(kind,fields={})=>jsonl(runtime.root,'network',{runId:runtime.runId,clientId,kind,epochMs:Date.now(),...fields});
    const errors=[];
    page.on('pageerror',error=>{errors.push(error.message);log('page-error',{message:error.message});});
    page.on('console',message=>{
      if(['error','warning'].includes(message.type()))log('console',{level:message.type(),text:message.text()});
    });
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
    const byId=new Map();
    const assets=[];
    function relevant(url){
      return url===cdn||/\/remoteEntry\.js(?:$|\?)|\/vendor\/chart\.umd\.min\.js(?:$|\?)|\/api\//.test(url);
    }
    cdp.on('Network.requestWillBeSent',event=>{
      if(!relevant(event.request.url)) return;
      byId.set(event.requestId,{url:event.request.url});
      log('request',{networkId:event.requestId,url:event.request.url,method:event.request.method,wallTime:event.wallTime});
    });
    cdp.on('Network.responseReceived',event=>{
      const row=byId.get(event.requestId);
      if(!row)return;
      row.status=event.response.status;
      row.protocol=event.response.protocol;
      const headers=Object.fromEntries(Object.entries(event.response.headers).map(([k,v])=>[k.toLowerCase(),v]));
      row.headers=Object.fromEntries(['cache-control','age','x-cache','cf-cache-status','content-encoding','content-type']
        .map(key=>[key,headers[key]??null]));
      log('response',{networkId:event.requestId,...row,fromDiskCache:event.response.fromDiskCache,fromServiceWorker:event.response.fromServiceWorker});
    });
    cdp.on('Network.loadingFinished',async event=>{
      const row=byId.get(event.requestId);
      if(!row)return;
      log('finished',{networkId:event.requestId,url:row.url,encodedDataLength:event.encodedDataLength});
      if(row.url===cdn||row.url.endsWith('/vendor/chart.umd.min.js')){
        try {
          const body=await cdp.send('Network.getResponseBody',{requestId:event.requestId});
          const bytes=Buffer.from(body.body,body.base64Encoded?'base64':'utf8');
          const proof={...row,decodedBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
          assets.push(proof);log('chart-body',proof);
        } catch(error){log('chart-body-unavailable',{url:row.url,reason:error.message});}
      }
    });
    cdp.on('Network.loadingFailed',event=>{
      const row=byId.get(event.requestId);
      if(row)log('failed',{networkId:event.requestId,url:row.url,errorText:event.errorText,canceled:event.canceled??false});
    });
    page.on('websocket',socket=>{
      if(!socket.url().includes('/api/updates/ws')) return;
      log('ws-created',{url:socket.url()});
      socket.on('framereceived',frame=>log('ws-frame',{bytes:Buffer.byteLength(frame.payload)}));
      socket.on('close',()=>log('ws-closed',{url:socket.url()}));
    });
    await page.goto(runtime.url,{waitUntil:'domcontentloaded'});
    return {context,page,cdp,assets,errors,log};
  } catch(error){await context.close();throw error;}
}
export async function setOffline(session,offline){
  await session.cdp.send('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:-1,
    uploadThroughput:-1,connectionType:offline?'none':'ethernet'});
  await session.page.waitForFunction(state=>navigator.onLine===state,!offline);
  session.log('cdp-offline',{offline});
}
