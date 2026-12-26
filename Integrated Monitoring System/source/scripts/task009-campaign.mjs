import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {cpus,totalmem,freemem,release} from 'node:os';
import {project} from './config.mjs';
import {configuration,matrix,pilotMatrix} from './task009-matrix.mjs';
import {runProfile} from './task009-run.mjs';
import {jsonl} from './browser.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const fileSha=file=>hash(readFileSync(file));
function tree(root,sources=false){
  const names=[];
  function walk(path){
    for(const entry of readdirSync(resolve(root,path),{withFileTypes:true})){
      if(sources&&['node_modules','dist','.vite'].includes(entry.name))continue;
      const file=join(path,entry.name);
      if(entry.isDirectory())walk(file);
      else if(entry.isFile())names.push(file);
    }
  }
  walk('');
  return Object.fromEntries(names.sort().map(path=>[path,fileSha(resolve(root,path))]));
}
const data=resolve(project,'../results/raw');
const operation=process.argv[2];
assert(['pilot','run'].includes(operation),'Use pilot or run.');
const time=new Date().toISOString().replace(/\D/g,'').slice(0,14);
const id=operation==='pilot'?`task009-${time}-${randomUUID().slice(0,8)}`:process.argv[3];
assert(/^task009-\d{14}-[a-f0-9]{8}$/.test(id??''));
const root=resolve(data,id);
const hashMap=items=>hash(JSON.stringify(items));
const snapshot={
  source:tree(project,true),
  lockfile:fileSha(join(project,'package-lock.json')),
  build:Object.fromEntries(['backend','contracts','shared','shell','monitoring','analytics','alerts'].map(name=>[name,tree(join(project,'dist',name))])),
};
const sourceSha256=hashMap(snapshot.source),buildSha256=hashMap(snapshot.build);
const write=(name,value)=>writeFileSync(join(root,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const read=name=>JSON.parse(readFileSync(join(root,name),'utf8'));
function assertFingerprint(manifest){
  const current=Object.fromEntries(Object.keys(manifest.files.source).map(name=>[name,fileSha(join(project,name))]));
  assert.equal(hashMap(current),manifest.sourceSha256,'Frozen source differs');
  assert.equal(manifest.buildSha256,buildSha256,'Frozen production artifacts differ');
}
async function run(entry,manifestSha256,assetMode,attempt){
  const indexLog=(state,fields={})=>jsonl(root,'run-index',{entry:entry.id,kind:entry.kind,rate:entry.rate,
    repetition:entry.repetition,attempt,state,epochMs:Date.now(),...fields});
  const baseline=new Set(readdirSync(join(root,'runs')));
  indexLog('started');
  try{
    const output=await runProfile({entry,campaign:id,manifestSha256,sourceSha256,buildSha256,assetMode,
      announced:runId=>{indexLog('ready',{runId});console.log(entry.id,runId,'ready',new Date().toISOString());}});
    const state=output.status==='complete'?'complete':'incomplete';
    indexLog(state,{runId:output.runId,reason:output.failure??output.cleanupError??null});
    console.log(entry.id,output.runId,state,new Date().toISOString());
    return output;
  }catch(error){
    const added=readdirSync(join(root,'runs')).filter(name=>!baseline.has(name));
    indexLog('incomplete',{runId:added.length===1?added[0]:null,reason:error.message});
    console.error(entry.id,error.message);
    return {status:'incomplete',failure:error.message};
  }
}
if(operation==='pilot'){
  mkdirSync(root);
  mkdirSync(join(root,'runs'));
  console.log('CAMPAIGN',id);
  const software=Object.fromEntries(['@nestjs/core','react','vite','typescript','playwright','@module-federation/vite',
    'amqplib','ws'].map(name=>[name,JSON.parse(readFileSync(join(project,'node_modules',name,'package.json'),'utf8')).version]));
  const command=(name,args)=>execFileSync(name,args,{encoding:'utf8',timeout:10000}).trim();
  const preflight={
    id,version:'TASK-009-v1.0',startedAt:new Date().toISOString(),sourceSha256,buildSha256,files:snapshot,
    software:{...software,node:process.version,npm:command('npm',['--version']),chrome:command('google-chrome',['--version']),
      docker:command('docker',['version','--format','{{.Server.Version}}']),compose:command('docker',['compose','version','--short']),
      rabbitImage:command('docker',['image','inspect','rabbitmq:4.4.2-management-alpine','--format','{{json .RepoDigests}}'])},
    host:{os:readFileSync('/etc/os-release','utf8').match(/^PRETTY_NAME=.*$/m)?.[0],kernel:release(),cpu:cpus()[0].model,
      logicalCpus:cpus().length,totalMemoryBytes:totalmem(),freeMemoryBytes:freemem(),
      disk:command('df',['-Pk',project]),dockerContext:command('docker',['context','show']),
      runningLocalContainerCount:command('docker',['ps','-q']).split('\n').filter(Boolean).length,
      gitRevision:null,gitState:command('git',['status','--short','--branch'])},
    configuration,pilotMatrix,matrix,protocolDifferencesFromTask008:[
      'Three rates (5, 10, 25) with three repetitions each and counterbalanced order.',
      'One Chrome page at all rates to keep client fan-out fixed.',
      'Two worker-stop repeats at 10 events/s; prior 20–40 s schedule retained.',
      'Nominal and recovery warm-up, windows and drain stay at 5 s, 60 s and 10/30 s respectively.',
      'Added read-only management queue samples and separate case-level browser resilience trials after the pipeline window.',
    ],
    commands:['npm run typecheck','npm run build','npm test','npm run smoke',
      'node scripts/task009-campaign.mjs pilot',`node scripts/task009-campaign.mjs run ${id} --approved`],
  };
  write('preflight.json',preflight);
  const checked=[];
  let assetMode='auto';
  for(const entry of pilotMatrix){
    const got=await run(entry,fileSha(join(root,'preflight.json')),assetMode,1);
    checked.push({id:entry.id,runId:got.runId,status:got.status,cursor:got.final?.cursor,assetMode:got.observedAssetMode});
    if(got.status!=='complete')break;
    assetMode=got.observedAssetMode;
    if(got.final.cursor!==(2+7)*entry.rate||Object.values(got.final.queues).some(q=>q.ready!==0))break;
  }
  write('pilot-verification.json',{checked,assetMode});
  assert.equal(checked.length,pilotMatrix.length,'Pilot stopped early');
  assert(checked.every((event,i)=>event.status==='complete'&&event.cursor===9*pilotMatrix[i].rate));
  write('manifest.json',{...preflight,frozenAt:new Date().toISOString(),assetMode,pilotEvidence:checked});
  write('manifest-sha256.json',{sha256:fileSha(join(root,'manifest.json'))});
  console.log('FROZEN',id,assetMode);
}else{
  assert(process.argv[4]==='--approved');
  const manifest=read('manifest.json');
  const manifestSha256=fileSha(join(root,'manifest.json'));
  assert.equal(manifestSha256,read('manifest-sha256.json').sha256);
  assertFingerprint(manifest);
  const existing=readFileSync(join(root,'run-index.jsonl'),'utf8').trimEnd().split('\n').map(JSON.parse);
  assert(!existing.some(row=>row.kind!=='pilot'),'A formal sequence already exists; preserve it and review before another');
  for(const entry of manifest.matrix){
    assertFingerprint(manifest);
    const one=await run(entry,manifestSha256,manifest.assetMode,1);
    if(one.status==='complete') continue;
    const two=await run(entry,manifestSha256,manifest.assetMode,2);
    if(two.status!=='complete') {
      console.error('Formal sequence stopped after two incomplete attempts',entry.id);
      process.exitCode=1;break;
    }
  }
  write('execution.json',{id,finishedAt:new Date().toISOString(),manifestSha256,exit:process.exitCode??0});
}
