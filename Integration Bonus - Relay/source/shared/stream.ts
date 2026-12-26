import {isUpdate,type Position,type Replay,type Transport} from '../contracts/relay.js';
import type {Update} from '../contracts/events.js';
export type LinkState='Connecting'|'Connected'|'Reconnecting'|'Resynchronizing'|'Offline';

export function openStream(transport:Transport,position:()=>Position,accept:(frame:Update)=>boolean,
  setState:(state:LinkState)=>void,repair:()=>Promise<boolean>,
  trace:(kind:string,data?:object)=>void){
  const stop=new AbortController();
  let close=()=>{};
  let next:ReturnType<typeof setTimeout>|undefined;
  let repairPending=false;
  const schedule=(ms:number)=>{
    clearTimeout(next);
    if(!stop.signal.aborted) next=setTimeout(connect,ms);
  };
  function recover(){
    close();
    trace('gap');
    repairPending=true;
    setState('Resynchronizing');
    schedule(50);
  }
  function receive(body:unknown){
    if(stop.signal.aborted||repairPending) return;
    if(isUpdate(body)){if(!accept(body)) recover();}
    else if(body&&typeof body==='object'&&'type' in body&&body.type==='reset') recover();
    else recover();
  }
  function reconnect(){
    if(stop.signal.aborted||repairPending) return;
    close();
    setState(navigator.onLine?'Reconnecting':'Offline');
    schedule(900);
  }
  async function connect(){
    if(stop.signal.aborted) return;
    if(!navigator.onLine){setState('Offline');schedule(750);return;}
    if(repairPending){
      const ok=await repair();
      if(stop.signal.aborted) return;
      if(!ok){schedule(1250);return;}
      repairPending=false;
    }
    const cursor=position();
    const params=new URLSearchParams({after:String(cursor.cursor)});
    if(cursor.streamId) params.set('streamId',cursor.streamId);
    const connected=()=>{
      if(!stop.signal.aborted){setState('Connected');trace('open',{cursor});}
    };
    if(transport==='ws'){
      const ws=new WebSocket(`ws://${location.host}/api/updates/ws?${params}`);
      close=()=>{ws.onclose=null;ws.onerror=null;ws.onmessage=null;ws.onopen=null;ws.close();};
      ws.onopen=connected;
      ws.onmessage=event=>{try{receive(JSON.parse(event.data));}catch{recover();}};
      ws.onclose=reconnect;
      ws.onerror=reconnect;
    } else if(transport==='sse'){
      const sse=new EventSource('/api/updates/sse?'+params);
      close=()=>sse.close();
      sse.onopen=connected;
      sse.onmessage=event=>{try{receive(JSON.parse(event.data));}catch{recover();}};
      sse.addEventListener('reset',()=>recover(),{once:true});
      sse.onerror=reconnect;
    } else {
      close=()=>{};
      try {
        const response=await fetch('/api/updates?'+params,{cache:'no-store',signal:AbortSignal.any([stop.signal,AbortSignal.timeout(2500)])});
        if(!response.ok) throw new Error('REST '+response.status);
        const batch:Replay=await response.json();
        if(stop.signal.aborted) return;
        connected();
        if(batch.type==='reset'){recover();return;}
        for(const item of batch.updates){
          receive(item);
          if(repairPending) return;
        }
        schedule(500);
      } catch {reconnect();}
    }
  }
  const online=()=>{close();clearTimeout(next);void connect();};
  const offline=()=>{close();setState('Offline');schedule(750);};
  window.addEventListener('online',online);
  window.addEventListener('offline',offline);
  setState('Connecting');
  void connect();
  return ()=>{
    stop.abort();clearTimeout(next);close();
    window.removeEventListener('online',online);
    window.removeEventListener('offline',offline);
    trace('close');
  };
}
