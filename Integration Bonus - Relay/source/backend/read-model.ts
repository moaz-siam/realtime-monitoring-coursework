import type {Result,Update} from '../contracts/events.js';
import {replayLimit,snapshotLimit,snapshotSchema,type Replay,type Snapshot} from '../contracts/relay.js';

export class ReadModel {
  private readonly pending=new Map<number,Partial<Update['event']>>();
  private readonly history:Update[]=[];
  private readonly acknowledgements=new Set<string>();
  cursor=0;
  constructor(readonly streamId:string){}
  get pendingCount(){return this.pending.size;}
  put(result:Result) {
    if(result.runId!==this.streamId) throw new Error('Foreign stream');
    if(result.sequence<=this.cursor) return {duplicate:true,updates:[]};
    if(result.sequence-this.cursor>replayLimit) throw new Error('Join window exceeded; inspect missing sequence before replay');
    const pair=this.pending.get(result.sequence)??{};
    if(pair[result.consumerId]) return {duplicate:true,updates:[]};
    pair[result.consumerId]=result;
    this.pending.set(result.sequence,pair);
    const updates:Update[]=[];
    for(let ready=this.pending.get(this.cursor+1);ready?.analytics&&ready.alerts;ready=this.pending.get(this.cursor+1)) {
      if(ready.analytics.sourceId!==ready.alerts.sourceId || ready.analytics.producedAtEpochMs!==ready.alerts.producedAtEpochMs ||
        ready.analytics.payload.responseTimeMs!==ready.alerts.payload.responseTimeMs) throw new Error('Consumer result mismatch');
      this.pending.delete(++this.cursor);
      const update={streamId:this.streamId,cursor:this.cursor,event:{analytics:ready.analytics,alerts:ready.alerts}};
      this.history.push(update);
      updates.push(update);
      if(this.history.length>replayLimit) {
        const old=this.history.shift()!;
        this.acknowledgements.delete(old.event.alerts.eventId);
      }
    }
    return {duplicate:false,updates};
  }
  replay(streamId:string|null,after:number):Replay {
    const position={streamId:this.streamId,cursor:this.cursor};
    if(streamId&&streamId!==this.streamId) return {type:'reset',reason:'stream-changed',position};
    if(!Number.isSafeInteger(after)||after<0||after>this.cursor) return {type:'reset',reason:'invalid-cursor',position};
    if(after<this.cursor-this.history.length) return {type:'reset',reason:'history-expired',position};
    return {type:'updates',position,updates:this.history.filter(u=>u.cursor>after)};
  }
  snapshot(timestamp=Date.now()):Snapshot {
    return {streamId:this.streamId,cursor:this.cursor,schemaVersion:snapshotSchema,
      snapshotId:`${this.streamId}:${this.cursor}:${timestamp}`,snapshotAtEpochMs:timestamp,
      updates:this.history.slice(-snapshotLimit),acknowledged:[...this.acknowledgements]};
  }
  acknowledge(id:string) {
    if(!this.history.some(u=>u.event.alerts.eventId===id&&u.event.alerts.payload.status!=='ok')) return false;
    this.acknowledgements.add(id);
    return true;
  }
}
