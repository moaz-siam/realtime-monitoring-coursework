import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,processEvent,isEvent} from '../dist/contracts/events.js';
import {isSnapshot,isUpdate,replayLimit} from '../dist/contracts/relay.js';
import {ReadModel} from '../dist/backend/read-model.js';
import {fetchSnapshot,readSnapshot,snapshotKey} from '../dist/shared/snapshot-client.js';

const sample=(position=1)=>{
  const next=makeFixture('relay-unit',202609);
  let event;
  for(let i=0;i<position;i++) event=next(10000+i);
  return event;
};
const parts=(event)=>['analytics','alerts'].map(role=>processEvent(event,role,11000));
test('verified event schema and deterministic telemetry fixture',()=>{
  const event=sample();
  assert(isEvent(event));
  assert.deepEqual(event,sample());
  assert(!isEvent({...event,eventId:'invalid'}));
});
test('joins a pair in sequence, detects duplicates and exposes bounded replay',()=>{
  const model=new ReadModel('relay-unit');
  const [a2,b2]=parts(sample(2));
  assert.deepEqual(model.put(a2).updates,[]);
  assert.equal(model.put(a2).duplicate,true);
  assert.deepEqual(model.put(b2).updates,[]);
  const [a,b]=parts(sample());
  model.put(b);
  const paired=model.put(a).updates;
  assert.deepEqual(paired.map(u=>u.cursor),[1,2]);
  assert(paired.every(isUpdate));
  assert.equal(model.put(a).duplicate,true);
  assert.deepEqual(model.replay('relay-unit',1).updates,paired.slice(1));
  assert.equal(model.replay('other',0).reason,'stream-changed');
  assert.equal(model.replay('relay-unit',-1).reason,'invalid-cursor');
  assert.throws(()=>model.put(parts(sample(replayLimit+4))[0]),/Join window exceeded/);
  assert(isSnapshot(model.snapshot(13000)));
  assert(!isSnapshot({...model.snapshot(13000),cursor:4}));
});
test('expired cursor produces explicit reset and snapshot stays bounded',()=>{
  const model=new ReadModel('relay-unit');
  const next=makeFixture('relay-unit',202609);
  for(let i=0;i<replayLimit+1;i++) for(const part of parts(next(10000+i))) model.put(part);
  assert.equal(model.replay('relay-unit',0).reason,'history-expired');
  assert.equal(model.replay('relay-unit',1).updates.length,replayLimit);
  assert.equal(model.snapshot(13000).updates.length,120);
});
function storage(){
  const entries=new Map();
  return {getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,value)};
}
test('protected retry uses fresh controllers and handles actual timeout signal before recovery',async t=>{
  const signals=[];
  const data=new ReadModel('relay-unit').snapshot(13000);
  t.mock.method(globalThis,'fetch',(_,options)=>{
    signals.push(options.signal);
    if(signals.length===1) return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
    if(signals.length===2)return Promise.resolve(new Response('controlled',{status:503}));
    return Promise.resolve(Response.json(data));
  });
  const cache=storage();
  const result=await fetchSnapshot('transient',new AbortController().signal,cache);
  assert.equal(result.state,'fresh');
  assert.deepEqual(result.attempts.map(a=>a.outcome),['timeout','http-error','fresh']);
  assert.equal(new Set(signals).size,3);
  assert.deepEqual(readSnapshot(cache),data);
});
test('exhaustion uses the same cached bytes; permanent errors do not retry',async t=>{
  const cache=storage(),model=new ReadModel('relay-unit');
  const original=JSON.stringify(model.snapshot(14000));
  cache.setItem(snapshotKey,original);
  const request=t.mock.method(globalThis,'fetch',async()=>new Response('fault',{status:503}));
  const result=await fetchSnapshot('unavailable',new AbortController().signal,cache);
  assert.equal(result.state,'stale');
  assert.equal(request.mock.callCount(),4);
  assert.equal(cache.getItem(snapshotKey),original);
  request.mock.mockImplementation(async()=>new Response('permanent',{status:400}));
  const empty=await fetchSnapshot('healthy',new AbortController().signal,storage());
  assert.equal(empty.state,'unavailable');
  assert.equal(empty.attempts.length,1);
});
test('chart loader is single-flight and uses pinned fallback after CDN failure',async t=>{
  const scripts=[];
  const globalWindow={};
  globalThis.window=globalWindow;
  globalThis.document={
    createElement:()=>({remove(){}}),head:{append(script){
      scripts.push(script);
      queueMicrotask(()=>{
        if(script.src.includes('jsdelivr'))script.onerror();
        else {globalWindow.Chart={version:'4.5.1'};script.onload();}
      });
    }},
  };
  t.after(()=>{delete globalThis.window;delete globalThis.document;});
  const chart=await import('../dist/shared/chart.js');
  const one=chart.loadChart(),two=chart.loadChart();
  assert.equal(one,two);
  assert.equal((await one).source,'Local fallback');
  assert.equal(scripts.length,2);
  assert(scripts.every(script=>script.integrity===chart.integrity&&script.crossOrigin==='anonymous'));
});
