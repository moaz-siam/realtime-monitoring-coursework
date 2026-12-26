import amqp, {type ConfirmChannel, type ChannelModel} from "amqplib";
import type {Consumer} from "../contracts/events.js";
import {closeSync,fsyncSync,openSync,writeFileSync} from "node:fs";
import {join} from "node:path";

export const runId=process.env.RELAY_RUN_ID ?? "";
const evidence=process.env.RELAY_EVIDENCE ?? "";
export const names={exchange:`${runId}.events`,results:`${runId}.results`,
  analytics:`${runId}.analytics`,alerts:`${runId}.alerts`};
export const prefetch=16;
export function requireSettings() {
  if (!/^[a-z0-9-]{5,90}$/.test(runId) || !evidence || !process.env.RELAY_AMQP) throw new Error("Invalid run settings");
}
export function audit(file:string,data:object,durable=false) {
  const fd=openSync(join(evidence,file),"a",0o600);
  try {writeFileSync(fd,JSON.stringify(data)+"\n");if(durable) fsyncSync(fd);}
  finally {closeSync(fd);}
}
export function journalPath(consumer:Consumer) { return join(evidence,`${consumer}-journal.jsonl`); }
export async function connect():Promise<ChannelModel> {
  const link=await amqp.connect(process.env.RELAY_AMQP!);
  link.on("error",()=>console.error("AMQP connection error"));
  return link;
}
export async function topology(link:ChannelModel) {
  const channel=await link.createChannel();
  try {
    await channel.assertExchange(names.exchange,"fanout",{durable:true});
    for (const queue of [names.analytics,names.alerts]) {
      await channel.assertQueue(queue,{durable:true});
      await channel.bindQueue(queue,names.exchange,"");
    }
    await channel.assertQueue(names.results,{durable:true});
  } finally {await channel.close();}
}
export class Publisher {
  private readonly returns=new Set<string>();
  private readonly channel:ConfirmChannel;
  constructor(channel:ConfirmChannel) {
    this.channel=channel;
    channel.on("return",m=>{if(m.properties.messageId) this.returns.add(m.properties.messageId);});
    channel.on("error",()=>console.error("AMQP confirm channel error"));
  }
  async send(exchange:string,key:string,id:string,data:object) {
    // Each role awaits its current confirmation before sending another message.
    // Honor the write-buffer signal independently of the broker confirmation.
    let drain:Promise<void>|undefined;
    const confirm=new Promise<void>((resolve,reject)=>{
      const writable=this.channel.publish(exchange,key,Buffer.from(JSON.stringify(data)),
        {persistent:true,mandatory:true,contentType:"application/json",messageId:id},
        error=>error?reject(new Error("nacked",{cause:error})):resolve());
      if(!writable) drain=new Promise<void>((resolve,reject)=>{
        const finish=(error?:Error)=>{this.channel.off("drain",onDrain);this.channel.off("close",onClose);error?reject(error):resolve();};
        const onDrain=()=>finish(),onClose=()=>finish(new Error("channel closed before drain"));
        this.channel.once("drain",onDrain);this.channel.once("close",onClose);
      });
    });
    await Promise.all([confirm,drain]);
    if(this.returns.delete(id)) throw new Error("returned");
  }
}
