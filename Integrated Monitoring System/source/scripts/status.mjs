import {origin} from './config.mjs';
const response=await fetch(origin('shell')+'/health',{signal:AbortSignal.timeout(1500)});
if(!response.ok) throw new Error('Gateway unavailable');
console.log(JSON.stringify(await response.json(),null,2));
