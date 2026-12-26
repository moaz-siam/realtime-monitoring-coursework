import {isResult, type Update} from './events.js';
export const replayLimit=512;
export const snapshotLimit=120;
export const snapshotSchema='relay.snapshot.v1';

export type Transport='ws'|'sse'|'rest';
export type FaultProfile='healthy'|'transient'|'unavailable';
export type Position={streamId:string;cursor:number};
export type Reset={type:'reset';reason:'stream-changed'|'history-expired'|'invalid-cursor';position:Position};
export type Replay={type:'updates';position:Position;updates:Update[]}|Reset;
export type Snapshot=Position&{schemaVersion:typeof snapshotSchema;snapshotId:string;snapshotAtEpochMs:number;
  updates:Update[]; acknowledged:string[]};
export type Health={streamId:string;cursor:number;epochMs:number;pendingJoins:number;clients:{ws:number;sse:number};
  broker:'connected'|'unavailable';queues:Record<string,{ready:number;consumers:number}>|null;
  roles:Record<string,string>;acknowledged:string[]};

export function isUpdate(value:unknown):value is Update {
  if(!value||typeof value!=='object') return false;
  const u=value as Update;
  return Number.isSafeInteger(u.cursor)&&u.cursor>0&&typeof u.streamId==='string'&&
    isResult(u.event?.analytics)&&isResult(u.event?.alerts)&&u.event.analytics.consumerId==='analytics'&&
    u.event.alerts.consumerId==='alerts'&&u.event.analytics.eventId===u.event.alerts.eventId&&
    u.event.analytics.runId===u.streamId&&u.event.alerts.runId===u.streamId;
}
export function isSnapshot(value:unknown):value is Snapshot {
  if(!value||typeof value!=='object') return false;
  const s=value as Snapshot;
  return s.schemaVersion===snapshotSchema&&typeof s.streamId==='string'&&
    Number.isSafeInteger(s.cursor)&&s.cursor>=0&&Number.isSafeInteger(s.snapshotAtEpochMs)&&s.snapshotAtEpochMs>0&&
    s.snapshotId===`${s.streamId}:${s.cursor}:${s.snapshotAtEpochMs}`&&Array.isArray(s.updates)&&
    s.updates.length===Math.min(s.cursor,snapshotLimit)&&s.updates.every((u,i)=>isUpdate(u)&&u.streamId===s.streamId&&
      u.cursor===s.cursor-s.updates.length+i+1)&&Array.isArray(s.acknowledged)&&s.acknowledged.length<=replayLimit&&
    s.acknowledged.every(id=>typeof id==='string'&&id.startsWith(s.streamId+':'));
}
