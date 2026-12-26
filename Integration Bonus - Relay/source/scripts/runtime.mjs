import {randomBytes,randomUUID} from 'node:crypto';
import amqp from 'amqplib';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {createWriteStream,mkdirSync,writeFileSync,renameSync,readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {origin,project,remotes,basePort} from './config.mjs';
const exec=promisify(execFile);

export async function until(check,ms=25000,label='readiness'){
  const deadline=Date.now()+ms;
  while(Date.now()<deadline) {
    const result=await check();
    if(result) return result;
    await pause(125);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function startRuntime({mode='demo',rate=10,count=3600,warm=0,seed=202609,campaign=null,faults=true}={}){
  if(![5,10,25].includes(rate)||!Number.isInteger(count)||count<1||count>10000||
    !Number.isInteger(warm)||warm<0||warm>=count||!Number.isSafeInteger(seed)) throw new Error('Invalid bounded profile');
  const runId=`relay-${mode}-${Date.now()}-${randomUUID().slice(0,8)}`;
  if(campaign!==null&&!/^task009-\d{14}-[a-f0-9]{8}$/.test(campaign)) throw new Error('Invalid campaign ID');
  const root=join(project,'../results/raw',...(campaign?[campaign,'runs']:[]),runId);
  mkdirSync(root,{recursive:true});
  const broker=Number(process.env.RELAY_AMQP_PORT??5688);
  const management=Number(process.env.RELAY_MANAGEMENT_PORT??15688);
  const ports=[basePort,basePort+1,basePort+2,basePort+3,broker,management];
  if(ports.some(port=>!Number.isSafeInteger(port)||port<1024||port>65535||port===18080)
    ||new Set(ports).size!==ports.length) throw new Error('Invalid or overlapping ports');
  for(const port of ports) await new Promise((resolve,reject)=>{
    const test=createServer();
    test.once('error',reject);
    test.listen(port,'127.0.0.1',()=>test.close(resolve));
  });
  const {stdout:context}=await exec('docker',['context','inspect','--format','{{(index .Endpoints "docker").Host}}'],{timeout:5000});
  if(!context.trim().startsWith('unix://')||(process.env.DOCKER_HOST&&!process.env.DOCKER_HOST.startsWith('unix://')))
    throw new Error('Require local Docker Unix socket');
  const pass=randomBytes(24).toString('hex');
  const cookie=randomBytes(24).toString('hex');
  const env={...process.env,RELAY_PORT:String(basePort),RELAY_PASS:pass,RELAY_COOKIE:cookie,RELAY_AMQP_PORT:String(broker),
    RELAY_MANAGEMENT_PORT:String(management),RELAY_AMQP:`amqp://relay:${pass}@127.0.0.1:${broker}`,RELAY_RUN_ID:runId,
    RELAY_EVIDENCE:root,RELAY_FAULTS:faults?'1':'0',RELAY_COUNT:String(count),RELAY_INTERVAL:String(1000/rate),
    RELAY_WARMUP:String(warm),RELAY_SEED:String(seed)};
  const compose=(args,timeout=40000)=>exec('docker',['compose','--project-name',runId,'--file',join(project,'compose.yaml'),...args],
    {cwd:project,env,timeout});
  const children=new Map();
  const states={};
  const save=()=>{
    writeFileSync(join(root,'roles.tmp'),JSON.stringify(states));
    renameSync(join(root,'roles.tmp'),join(root,'roles.json'));
  };
  const record=(name,data)=>writeFileSync(join(root,name),JSON.stringify(data,null,2)+'\n');
  record('run.json',{runId,mode,rate,count,warm,seed,ports,startedAt:new Date().toISOString(),
    shell:origin('shell'),remotes:Object.fromEntries(remotes.map(name=>[name,origin(name)])),node:process.version,
    os:readFileSync('/etc/os-release','utf8').match(/^PRETTY_NAME=.*$/m)?.[0],
    clock:'single Fedora host; epoch millisecond correlation and browser monotonic receipt-to-commit'});
  let composeAttempted=false;
  let cleaning;
  const cleanup=()=>cleaning??=(async()=>{
    await Promise.all([...children.keys()].map(name=>stopRole(name)));
    if(composeAttempted) await compose(['down','--volumes'],30000);
    record('cleanup.json',{at:new Date().toISOString(),states,composeProjectRemoved:composeAttempted});
  })();
  function spawnRole(name,script,args,overrides={}){
    if(children.has(name)) throw new Error(`Active role ${name}`);
    const out=createWriteStream(join(root,name+'.log'),{flags:'a'});
    const child=spawn(process.execPath,[script,...args],{cwd:project,env:{...env,...overrides},stdio:['ignore','pipe','pipe']});
    let output='';
    let status={ready:false,failed:false};
    child.stdout.on('data',data=>{
      out.write(data);
      output=(output+data.toString()).slice(-2048);
      status.ready=output.includes('RELAY_READY '+name);
    });
    child.stderr.on('data',data=>out.write(data));
    const exited=new Promise(resolveExit=>{
      child.once('error',()=>{status.failed=true;});
      child.once('close',(code,signal)=>{
        status.failed=!status.ready&&name!=='producer';
        states[name]=code===0||(signal==='SIGTERM'&&name!=='producer')?'stopped':'exited';
        children.delete(name);
        save();
        out.end();
        resolveExit({code,signal});
      });
    });
    children.set(name,{child,exited});
    states[name]='running';save();
    return {pid:child.pid,exited,status};
  }
  async function stopRole(name){
    const role=children.get(name);
    if(!role) return null;
    role.child.kill('SIGTERM');
    const timer=setTimeout(()=>role.child.kill('SIGKILL'),7000);
    try{return await role.exited;}finally{clearTimeout(timer);}
  }
  async function readyRole(name,script,args){
    const role=spawnRole(name,script,args);
    await until(()=>{
      if(role.status.failed) throw new Error(`Role ${name} exited; see ${root}`);
      return role.status.ready;
    },20000,name);
    return role;
  }
  async function startWorker(name){
    if(!['analytics','alerts'].includes(name)) throw new Error('Unknown worker');
    return readyRole(name,'dist/backend/main.js',[name]);
  }
  const startProducer=()=>spawnRole('producer','dist/backend/main.js',['producer'],{RELAY_START:String(Date.now()+500)});
  const sampleQueues=async()=>{
    const before=Date.now();
    const response=await fetch(`http://127.0.0.1:${management}/api/queues/%2F`,{
      headers:{authorization:'Basic '+Buffer.from('relay:'+pass).toString('base64')},
      signal:AbortSignal.timeout(1600),
    });
    if(!response.ok) throw new Error('Broker queue HTTP '+response.status);
    const rows=await response.json();
    const queues=Object.fromEntries(['analytics','alerts','results'].map(role=>{
      const row=rows.find(item=>item.name===runId+'.'+role);
      return [role,{ready:row?.messages_ready??null,unacked:row?.messages_unacknowledged??null,
        consumers:row?.consumers??null}];
    }));
    return {beforeEpochMs:before,epochMs:Date.now(),queues};
  };
  const health=async()=>await fetch(origin('shell')+'/health',{signal:AbortSignal.timeout(1500)}).then(r=>r.json());
  try {
    for(const name of remotes) if(!existsSync(join(project,'dist',name,'remoteEntry.js'))) throw new Error('Run npm run build');
    if(!existsSync(join(project,'dist/shell/index.html'))) throw new Error('Run npm run build');
    composeAttempted=true;
    await compose(['up','-d','--pull','never']);
    await until(async()=>{
      const status=await compose(['ps','--all','--format','json','rabbitmq'],4000);
      if(status.stdout.includes('"State":"exited"')) throw new Error('RabbitMQ exited during startup');
      try {
        const response=await fetch(`http://127.0.0.1:${management}/api/overview`,{
          headers:{authorization:'Basic '+Buffer.from('relay:'+pass).toString('base64')},
          signal:AbortSignal.timeout(2000),
        });
        if(!response.ok) return false;
        const overview=await response.json();
        if(overview.rabbitmq_version!=='4.4.2') throw new Error('Unexpected broker version');
        const connection=await amqp.connect(env.RELAY_AMQP,{timeout:2000});
        await connection.close();
        record('broker.json',{rabbitmq:overview.rabbitmq_version,erlang:overview.erlang_version,
          managementPort:management,amqpPort:broker,amqpHandshake:true,project:runId});
        return true;
      } catch {return false;}
    },35000,'RabbitMQ management and AMQP handshake');
    await readyRole('gateway','dist/backend/main.js',['gateway']);
    await Promise.all([startWorker('analytics'),startWorker('alerts'),
      ...remotes.map(name=>readyRole('remote-'+name,'scripts/serve.mjs',[name]))]);
    await until(()=>health().then(h=>h.broker==='connected'&&h.queues?.analytics?.consumers===1&&h.queues?.alerts?.consumers===1,
      ()=>false),15000,'durable queues and consumers');
    return {runId,root,health,sampleQueues,rolePid:name=>children.get(name)?.child.pid??null,startProducer,startWorker,stopRole,cleanup,url:origin('shell')};
  } catch(error){
    record('startup-failure.json',{message:error.message,at:new Date().toISOString()});
    if(composeAttempted){
      const logs=await compose(['logs','--no-color','rabbitmq'],8000).catch(()=>null);
      if(logs) writeFileSync(join(root,'rabbitmq-startup.log'),logs.stdout.replaceAll(pass,'[redacted]').replaceAll(cookie,'[redacted]'));
    }
    await cleanup();
    throw error;
  }
}
