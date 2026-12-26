import {Module} from "@nestjs/common";
import {NestFactory} from "@nestjs/core";
import {readFileSync,existsSync,truncateSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {isEvent,isResult,makeFixture,processEvent,type Consumer,type Result} from "../contracts/events.js";
import {audit,connect,journalPath,names,prefetch,Publisher,requireSettings,runId,topology} from "./broker.js";

@Module({})
class WorkerModule {}

async function producer() {
  const link=await connect();
  try {
    await topology(link);
    const publisher=new Publisher(await link.createConfirmChannel());
    const start=Number(process.env.RELAY_START);
    const count=Number(process.env.RELAY_COUNT);
    const interval=Number(process.env.RELAY_INTERVAL);
    const warm=Number(process.env.RELAY_WARMUP);
    const seed=Number(process.env.RELAY_SEED);
    if (![start,count,interval,warm,seed].every(Number.isSafeInteger) || count<1 || count>10000 || interval<40 || warm<0 || warm>=count) throw new Error("Invalid workload");
    const fixture=makeFixture(runId,seed);
    for(let index=0;index<count;index++){
      const scheduled=start+index*interval;
      await sleep(Math.max(0,scheduled-Date.now()));
      const event=fixture(Date.now());
      const phase=index<warm?"warmup":"measured";
      const record=(publishState:string)=>audit("producer.jsonl",{...event,phase,scheduledAtEpochMs:scheduled,
        publishAttempt:1,publishState,publishStateAtEpochMs:Date.now()});
      record("sent");
      try {
        await publisher.send(names.exchange,"",event.eventId,event);
        record("confirmed");
      } catch (error) {
        record(error instanceof Error && ["nacked","returned"].includes(error.message)?error.message:"unknown");
        throw error;
      }
    }
  } finally {await link.close();}
}

function recoverJournal(role:Consumer) {
  const committed=new Map<string,Result>();
  const path=journalPath(role);
  if(!existsSync(path)) return committed;
  const body=readFileSync(path);
  const end=body.lastIndexOf(10)+1;
  if (end!==body.length) {
    audit(`${role}-deliveries.jsonl`,{consumerId:role,action:"partial-journal-tail",bytes:body.length-end,epochMs:Date.now()});
    truncateSync(path,end);
  }
  for(const line of body.subarray(0,end).toString().split("\n").filter(Boolean)){
    const r=JSON.parse(line);
    if(!isResult(r)||r.runId!==runId||r.consumerId!==role) throw new Error("Invalid journal record");
    committed.set(r.eventId,r);
  }
  return committed;
}

async function consumer(role:Consumer) {
  const committed=recoverJournal(role);
  const link=await connect();
  await topology(link);
  const channel=await link.createChannel();
  const publisher=new Publisher(await link.createConfirmChannel());
  await channel.prefetch(prefetch);
  let pending=Promise.resolve();
  let deliveryAttempt=0;
  let stopping=false;
  const {consumerTag}=await channel.consume(names[role],message=>{
    if(!message) return;
    pending=pending.then(async()=>{
      if (stopping) return;
      deliveryAttempt++;
      const value=message.properties.messageId;
      const log=(action:string)=>audit(`${role}-deliveries.jsonl`,{eventId:value,consumerId:role,action,
        deliveryAttempt,pid:process.pid,redelivered:message.fields.redelivered,epochMs:Date.now()});
      log("delivered");
      let event:unknown;
      try {event=JSON.parse(message.content.toString());} catch {event=null;}
      if(!isEvent(event)||event.runId!==runId||event.eventId!==value){
        log("invalid");channel.reject(message,false);throw new Error("Invalid delivery");
      }
      let result=committed.get(event.eventId);
      if(!result){
        result=processEvent(event,role,Date.now());
        audit(`${role}-journal.jsonl`, result,true);
        committed.set(event.eventId,result);
        log("committed");
      } else log("duplicate");
      await publisher.send("",names.results,`${result.eventId}:${role}`,result);
      log("result-confirmed");
      channel.ack(message);
      log("acked");
    }).catch(()=>{
      stopping=true;
      console.error("Consumer stopped on processing error");
      void link.close().finally(()=>process.exit(1));
    });
  },{noAck:false});
  const stop=async()=>{
    if(stopping) return;
    stopping=true;
    try {await channel.cancel(consumerTag);await pending;await link.close();process.exit(0);}
    catch {process.exit(1);}
  };
  process.once("SIGTERM",()=>void stop());
  process.once("SIGINT",()=>void stop());
  console.log(`RELAY_READY ${role}`);
}

export async function launchWorker(role:string) {
  requireSettings();
  const app=await NestFactory.createApplicationContext(WorkerModule,{logger:["error"]});
  if(role==="producer") {
    try {await producer();} finally {await app.close();}
  } else if (role==="analytics"||role==="alerts") await consumer(role);
  else throw new Error("Invalid worker role");
}
