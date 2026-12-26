import {isSnapshot,type Snapshot,type FaultProfile} from '../contracts/relay.js';

export const snapshotKey='relay.snapshot.v1.last-success';
export type Attempt={index:number;outcome:string;status:number|null;elapsedMs:number};
export type SnapshotResult={state:'fresh'|'stale'|'unavailable';snapshot:Snapshot|null;attempts:Attempt[];elapsedMs:number};
const delays=[100,200,400];

export function readSnapshot(storage:Pick<Storage,'getItem'>):Snapshot|null {
  try {const item:unknown=JSON.parse(storage.getItem(snapshotKey)??'null');return isSnapshot(item)?item:null;}
  catch {return null;}
}
function wait(ms:number,signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    if(signal.aborted){reject(signal.reason);return;}
    const stop=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
    signal.addEventListener('abort',stop,{once:true});
  });
}
export async function fetchSnapshot(profile:FaultProfile,signal:AbortSignal,storage:Storage,
  onAttempt:(attempt:Attempt)=>void=()=>{}):Promise<SnapshotResult> {
  const requestId=crypto.randomUUID();
  const start=performance.now();
  const attempts:Attempt[]=[];
  for(let index=0;index<4;index++){
    signal.throwIfAborted();
    if(index) await wait(delays[index-1],signal);
    const attemptStart=performance.now();
    const controller=new AbortController();
    let timedOut=false;
    const abort=()=>controller.abort(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},1000);
    let status:number|null=null;
    let outcome='network-error';
    let retry=true;
    let snapshot:Snapshot|null=null;
    try {
      const response=await fetch(`/api/snapshot?${new URLSearchParams({profile,attempt:String(index),requestId})}`,
        {signal:controller.signal,cache:'no-store'});
      status=response.status;
      if(!response.ok){
        outcome='http-error';retry=status>=500;
        await response.body?.cancel();
      } else {
        const body=await response.text();
        try {const value:unknown=JSON.parse(body);if(isSnapshot(value)) snapshot=value;}
        catch {/* reject invalid body */}
        outcome=snapshot?'fresh':'invalid-snapshot';
        retry=false;
      }
    } catch {
      outcome=timedOut?'timeout':'network-error';
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
    }
    signal.throwIfAborted();
    const attempt={index,outcome,status,elapsedMs:performance.now()-attemptStart};
    attempts.push(attempt);
    onAttempt(attempt);
    if(snapshot){
      try {storage.setItem(snapshotKey,JSON.stringify(snapshot));} catch {/* Storage unavailable. */}
      return {state:'fresh',snapshot,attempts,elapsedMs:performance.now()-start};
    }
    if(!retry) break;
  }
  const snapshot=readSnapshot(storage);
  return {state:snapshot?'stale':'unavailable',snapshot,attempts,elapsedMs:performance.now()-start};
}
