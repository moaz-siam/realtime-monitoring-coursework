import {Controller,Get,Post,Param,Injectable,Module,Req,Res} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import type {NestExpressApplication} from '@nestjs/platform-express';
import {WsAdapter} from '@nestjs/platform-ws';
import {WebSocketGateway,type OnGatewayConnection} from '@nestjs/websockets';
import {readFileSync} from 'node:fs';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {join} from 'node:path';
import {WebSocket} from 'ws';
import {isResult,type Update} from '../contracts/events.js';
import type {Health} from '../contracts/relay.js';
import {audit,connect,names,requireSettings,runId,topology} from './broker.js';
import {ReadModel} from './read-model.js';

const localPort=Number(process.env.RELAY_PORT??4370);
const origin=`http://127.0.0.1:${localPort}`;
const query=(request:IncomingMessage)=>new URL(request.url??'/',origin).searchParams;
const exportFrame=(response:ServerResponse,u:Update)=>response.write(`id: ${u.cursor}\ndata: ${JSON.stringify(u)}\n\n`);
const send=(response:ServerResponse,status:number,data:unknown)=>{
  response.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
  response.end(JSON.stringify(data));
};
@Injectable()
class Live {
  readonly model=new ReadModel(runId);
  readonly ws=new Set<WebSocket>();
  readonly sse=new Set<ServerResponse>();
  queues:Health['queues']=null;
  broker:Health['broker']='unavailable';
  activeSnapshots=0;
  cursor(queryParams:URLSearchParams,last?:string|string[]) {
    const text=typeof last==='string'&&last?last:queryParams.get('after')??'0';
    return this.model.replay(queryParams.get('streamId'),/^\d+$/.test(text)?Number(text):NaN);
  }
  publish(update:Update){
    const body=JSON.stringify(update);
    for(const client of this.ws) {
      if(client.readyState!==WebSocket.OPEN) continue;
      if(client.bufferedAmount>65536) client.close(1013,'Client backpressure');
      else client.send(body);
    }
    for(const client of this.sse) if(!exportFrame(client,update)) client.end();
    audit('gateway.jsonl',{eventId:update.event.analytics.eventId,action:'paired',cursor:update.cursor,epochMs:Date.now()});
  }
  health():Health {
    let roles={};
    try {roles=JSON.parse(readFileSync(join(process.env.RELAY_EVIDENCE!,'roles.json'),'utf8'));}
    catch {/* The supervisor may still be starting. */}
    return {streamId:runId,cursor:this.model.cursor,epochMs:Date.now(),pendingJoins:this.model.pendingCount,
      clients:{ws:this.ws.size,sse:this.sse.size},broker:this.broker,queues:this.queues,roles,
      acknowledged:this.model.snapshot().acknowledged};
  }
}
@Controller()
class Routes {
  constructor(private readonly live:Live){}
  @Get('/health') health(){return this.live.health();}
  @Get('/api/updates')
  updates(@Req() request:IncomingMessage,@Res() response:ServerResponse){
    send(response,200,this.live.cursor(query(request)));
  }
  @Get('/api/updates/sse')
  sse(@Req() request:IncomingMessage,@Res() response:ServerResponse){
    if(this.live.sse.size+this.live.ws.size>=32) return send(response,503,{error:'Connection limit'});
    response.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store','connection':'keep-alive'});
    response.write(': relay\n\n');
    const replay=this.live.cursor(query(request),request.headers['last-event-id']);
    if(replay.type==='reset'){response.end(`event: reset\ndata: ${JSON.stringify(replay)}\n\n`);return;}
    for(const frame of replay.updates) if(!exportFrame(response,frame)){response.end();return;}
    this.live.sse.add(response);
    response.once('close',()=>this.live.sse.delete(response));
  }
  @Get('/api/snapshot')
  async snapshot(@Req() request:IncomingMessage,@Res() response:ServerResponse){
    const q=query(request),profile=q.get('profile')??'healthy',attempt=q.get('attempt')??'0';
    const requestId=q.get('requestId')??'manual';
    if(!['healthy','transient','unavailable'].includes(profile)||! /^[0-3]$/.test(attempt)||
      !/^[\w-]{1,80}$/.test(requestId)||(profile!=='healthy'&&process.env.RELAY_FAULTS!=='1')) {
      send(response,400,{error:'Invalid snapshot mode'}); return;
    }
    if(this.live.activeSnapshots>=16){send(response,503,{error:'Snapshot concurrency limit'});return;}
    this.live.activeSnapshots++;
    const start=Date.now();
    const log=(action:string,status:number|null)=>audit('snapshots.jsonl',{requestId,profile,attempt:Number(attempt),
      action,status,startEpochMs:start,endEpochMs:Date.now()});
    try {
      if(profile==='transient'&&attempt==='0'){
        log('delay-start',null);
        const connected=await new Promise<boolean>(resolve=>{
          const close=()=>{clearTimeout(timer);resolve(false);};
          const timer=setTimeout(()=>{response.off('close',close);resolve(true);},1500);
          response.once('close',close);
        });
        if(!connected||response.destroyed){log('delay-cancelled',null);return;}
      }
      if(profile==='unavailable'||(profile==='transient'&&attempt==='1')) {
        send(response,503,{error:'Controlled snapshot failure'});log('injected-503',503);return;
      }
      send(response,200,this.live.model.snapshot());log('fresh',200);
    } finally {this.live.activeSnapshots--;}
  }
  @Post('/api/alerts/:id/acknowledge')
  ack(@Req() req:IncomingMessage,@Res() res:ServerResponse,@Param('id') id:string) {
    if(req.headers.origin!==origin) return send(res,403,{error:'Same-origin request required'});
    if(!this.live.model.acknowledge(id)) return send(res,404,{error:'Alert no longer retained'});
    audit('gateway.jsonl',{action:'alert-acknowledged',eventId:id,epochMs:Date.now()});
    return send(res,200,{eventId:id});
  }
}
@WebSocketGateway({path:'/api/updates/ws',perMessageDeflate:false})
class NativeGateway implements OnGatewayConnection {
  constructor(private readonly live:Live){}
  handleConnection(socket:WebSocket,request:IncomingMessage){
    if(request.headers.origin!==origin||this.live.sse.size+this.live.ws.size>=32){socket.close(1008);return;}
    socket.on('error',()=>socket.terminate());
    const replay=this.live.cursor(query(request));
    if(replay.type==='reset'){socket.send(JSON.stringify(replay));socket.close(1008);return;}
    for(const frame of replay.updates) {
      if(socket.bufferedAmount>65536){socket.close(1013,'Replay backpressure');return;}
      socket.send(JSON.stringify(frame));
    }
    this.live.ws.add(socket);
    socket.once('close',()=>this.live.ws.delete(socket));
  }
}
@Module({controllers:[Routes],providers:[Live,NativeGateway]})
class GatewayModule {}
export async function launchGateway(){
  requireSettings();
  const app=await NestFactory.create<NestExpressApplication>(GatewayModule,{logger:['error']});
  const live=app.get(Live);
  const link=await connect();
  link.once('close',()=>{live.broker='unavailable';live.queues=null;});
  await topology(link);
  const queues=await link.createChannel();
  queues.on('error',()=>{live.queues=null;});
  let checking=false;
  const check=async()=>{
    if(checking||live.broker!=='connected') return;
    checking=true;
    try {
      live.queues=Object.fromEntries(await Promise.all((['analytics','alerts','results'] as const).map(async role=>{
        const info=await queues.checkQueue(names[role]);
        return [role,{ready:info.messageCount,consumers:info.consumerCount}];
      })));
    } catch {live.queues=null;}
    finally {checking=false;}
  };
  live.broker='connected';
  await check();
  const watch=setInterval(()=>void check(),1000);
  const channel=await link.createChannel();
  await channel.prefetch(16);
  await channel.consume(names.results,message=>{
    if(!message) return;
    try {
      const result:unknown=JSON.parse(message.content.toString());
      if(!isResult(result)||result.runId!==runId){channel.reject(message,false);throw new Error('Invalid result');}
      const {duplicate,updates}=live.model.put(result);
      audit('gateway.jsonl',{eventId:result.eventId,consumerId:result.consumerId,
        action:duplicate?'duplicate':'received',epochMs:Date.now()},true);
      for(const update of updates) live.publish(update);
      channel.ack(message);
    } catch(error){console.error(error);process.exit(1);}
  },{noAck:false});
  app.useStaticAssets(join(import.meta.dirname,'../shell'),{setHeaders:res=>res.setHeader('Cache-Control','no-store')});
  app.useWebSocketAdapter(new WsAdapter(app));
  const stop=async()=>{
    clearInterval(watch);
    for(const socket of live.ws) socket.terminate();
    for(const response of live.sse) response.end();
    try {await link.close();await app.close();process.exit(0);}
    catch {process.exit(1);}
  };
  process.once('SIGTERM',()=>void stop());
  process.once('SIGINT',()=>void stop());
  await app.listen(localPort,'127.0.0.1');
  console.log('RELAY_READY gateway');
}
