export const consumers = ["analytics", "alerts"] as const;
export type Consumer = typeof consumers[number];
export type Status = "ok" | "degraded" | "error";
export interface Telemetry {
  schemaVersion: 1; runId: string; eventId: string; sequence: number; sourceId: string; producedAtEpochMs: number;
  payload: {cpuPct:number;memoryPct:number;responseTimeMs:number;status:Status};
}
export type Result = {
  schemaVersion:1;runId:string;eventId:string;sequence:number;sourceId:string;producedAtEpochMs:number;
  consumerId:Consumer;processedAtEpochMs:number;resultType:"metrics"|"severity";
  payload:{cpuPct?:number;memoryPct?:number;responseTimeMs:number;status:Status};
};
export interface Update {streamId:string;cursor:number;event:{analytics:Result;alerts:Result}}
const names = ["api","worker","store"];
const status = (value:unknown) => ["ok","degraded","error"].includes(String(value));
function identity(x:Partial<Telemetry>|undefined) {
  return x?.schemaVersion===1 && typeof x.runId==="string" && Number.isSafeInteger(x.sequence) && x.sequence!>0 &&
    x.eventId===`${x.runId}:${x.sequence}` && names.includes(x.sourceId ?? "") &&
    Number.isSafeInteger(x.producedAtEpochMs) && x.producedAtEpochMs!>0;
}
const between=(n:unknown,min:number,max:number)=>typeof n==="number" && Number.isFinite(n) && n>=min && n<=max;
export function isEvent(x:unknown): x is Telemetry {
  if (!x || typeof x!=="object") return false;
  const e=x as Telemetry, p=e.payload;
  return identity(e) && !!p && between(p.cpuPct,0,100) && between(p.memoryPct,0,100) &&
    between(p.responseTimeMs,5,500) && status(p.status);
}
export function isResult(x:unknown): x is Result {
  if (!x || typeof x!=="object") return false;
  const r=x as Result,p=r.payload;
  return identity({...r,payload:undefined}) && consumers.includes(r.consumerId) &&
    Number.isSafeInteger(r.processedAtEpochMs) && r.processedAtEpochMs>=r.producedAtEpochMs &&
    !!p && between(p.responseTimeMs,5,500) && status(p.status) &&
    (r.consumerId==="analytics"?r.resultType==="metrics" && between(p.cpuPct,0,100) && between(p.memoryPct,0,100):r.resultType==="severity");
}
export function makeFixture(runId:string, seed:number) {
  let state=seed>>>0, sequence=0;
  function next() {state=(Math.imul(state,1664525)+1013904223)>>>0; return state/2**32;}
  return (producedAtEpochMs:number):Telemetry=>{
    sequence++;
    const cpuPct=Math.floor(101*next()),memoryPct=Math.floor(101*next()),responseTimeMs=5+Math.floor(496*next());
    return {schemaVersion:1,runId,eventId:`${runId}:${sequence}`,sequence,sourceId:names[(sequence-1)%names.length],producedAtEpochMs,
      payload:{cpuPct,memoryPct,responseTimeMs,status:responseTimeMs>400?"error":cpuPct>75?"degraded":"ok"}};
  };
}
export function processEvent(event:Telemetry,consumerId:Consumer,processedAtEpochMs:number):Result {
  const {payload,...identity}=event;
  return {...identity,consumerId,processedAtEpochMs,resultType:consumerId==="analytics"?"metrics":"severity",
    payload:consumerId==="analytics"?{...payload}:{responseTimeMs:payload.responseTimeMs,
      status:payload.responseTimeMs>=400?"error":payload.cpuPct>=80 || payload.memoryPct>=85?"degraded":"ok"}};
}
