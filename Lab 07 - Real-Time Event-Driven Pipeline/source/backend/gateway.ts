import {Controller,Get,Injectable,Module} from "@nestjs/common";
import {NestFactory} from "@nestjs/core";
import type {NestExpressApplication} from "@nestjs/platform-express";
import {WsAdapter} from "@nestjs/platform-ws";
import {WebSocketGateway,type OnGatewayConnection} from "@nestjs/websockets";
import {join} from "node:path";
import {WebSocket} from "ws";
import {isResult,type Result,type Update} from "../contracts/events.js";
import {audit,connect,names,requireSettings,runId,topology} from "./broker.js";

@Injectable()
class LiveUpdates {
  private readonly pending=new Map<string,Partial<Update["event"]>>();
  private readonly seen=new Set<string>();
  readonly clients=new Set<WebSocket>();
  private cursor=0;
  add(result:Result) {
    const key=`${result.eventId}:${result.consumerId}`;
    const duplicate=this.seen.has(key);
    audit("gateway.jsonl",{eventId:result.eventId,consumerId:result.consumerId,action:duplicate?"duplicate":"received",
      epochMs:Date.now(),producedAtEpochMs:result.producedAtEpochMs},true);
    if (duplicate) return;
    if(this.seen.size>=20000) throw new Error("Run result capacity exhausted");
    this.seen.add(key);
    const pair=this.pending.get(result.eventId) ?? {};
    pair[result.consumerId]=result;
    if(!pair.analytics||!pair.alerts) {this.pending.set(result.eventId,pair);return;}
    this.pending.delete(result.eventId);
    const update:Update={streamId:runId,cursor:++this.cursor,event:{analytics:pair.analytics,alerts:pair.alerts}};
    const body=JSON.stringify(update);
    for(const socket of this.clients) {
      if(socket.readyState!==WebSocket.OPEN) continue;
      if(socket.bufferedAmount>65536) {socket.close(1013,"Client backpressure");continue;}
      socket.send(body);
    }
    audit("gateway.jsonl",{eventId:result.eventId,action:"paired",cursor:update.cursor,epochMs:Date.now(),clients:this.clients.size});
  }
}
@Controller()
class Health {
  constructor(private readonly live:LiveUpdates){}
  @Get("/health")
  health(){return {runId,clients:this.live.clients.size,epochMs:Date.now()};}
}
@WebSocketGateway({path:"/api/updates/ws",perMessageDeflate:false})
class NativeGateway implements OnGatewayConnection {
  constructor(private readonly live:LiveUpdates){}
  handleConnection(socket:WebSocket){
    this.live.clients.add(socket);
    socket.on("close",()=>this.live.clients.delete(socket));
    socket.on("error",()=>socket.terminate());
  }
}
@Module({controllers:[Health],providers:[LiveUpdates,NativeGateway]})
class GatewayModule {}

export async function launchGateway(){
  requireSettings();
  const app=await NestFactory.create<NestExpressApplication>(GatewayModule,{logger:["error"]});
  const link=await connect();
  await topology(link);
  const channel=await link.createChannel();
  const live=app.get(LiveUpdates);
  await channel.prefetch(16);
  await channel.consume(names.results,message=>{
    if(!message) return;
    let data:unknown;
    try {data=JSON.parse(message.content.toString());} catch {data=null;}
    if(!isResult(data)||data.runId!==runId){
      audit("gateway.jsonl",{action:"invalid",epochMs:Date.now()});
      channel.reject(message,false);
      process.exit(1);
    }
    try {
      live.add(data);
      channel.ack(message);
    } catch {
      console.error("Gateway stopped before acknowledging a result");
      process.exit(1);
    }
  },{noAck:false});
  app.useStaticAssets(join(import.meta.dirname,"../frontend"));
  app.useWebSocketAdapter(new WsAdapter(app));
  const stop=async()=>{
    for(const socket of live.clients) socket.terminate();
    try {await link.close();await app.close();process.exit(0);}
    catch {process.exit(1);}
  };
  process.once("SIGTERM",()=>void stop());
  process.once("SIGINT",()=>void stop());
  await app.listen(Number(process.env.L07_PORT ?? 4320),"127.0.0.1");
  console.log("LAB07_READY gateway");
}
