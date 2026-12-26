import {createInterface} from 'node:readline';
import {startRuntime} from './runtime.mjs';

let done;
let interrupted=false;
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{interrupted=true;void done?.();});
const runtime=await startRuntime({rate:Number(process.env.RELAY_RATE??10),count:Number(process.env.RELAY_COUNT??3600)});
const reader=createInterface({input:process.stdin});
let closing;
done=()=>closing??=(async()=>{
  reader.close();
  await runtime.cleanup();
  console.log('Relay stopped');
})();
if(interrupted) await done();
else runtime.startProducer();
console.log(`Relay ${runtime.url} · ${runtime.runId}`);
console.log('Terminal commands: status, stop analytics, start analytics, quit');
for await(const input of reader) {
  try {
    if(input==='quit') break;
    if(input==='status') console.log(await runtime.health());
    if(input==='stop analytics') await runtime.stopRole('analytics');
    if(input==='start analytics') await runtime.startWorker('analytics');
  } catch(error){console.error(error.message);}
}
await done();
