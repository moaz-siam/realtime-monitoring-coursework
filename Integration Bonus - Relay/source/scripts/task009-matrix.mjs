export const configuration={
  seed:202609,client:'client-1',viewport:{width:1440,height:900},
  browser:'Google Chrome channel, headless, one foreground page, no CPU/network throttling',
  transport:'native WebSocket',httpCache:'Chrome CDP cache disabled; new context and broker project per run',
  warmSeconds:5,measurementSeconds:60,nominalDrainSeconds:10,faultDrainSeconds:30,
  faultStopSecond:20,faultRestartSecond:40,queueSampleMs:1000,
  cohort:'confirmed IDs whose actual generation and scheduled measured tick are in the scheduled 60 s window',
  timing:'Generation epoch to validated browser callback and React main cursor commit; same-host UTC epochs; browser performance.now for receipt-to-commit. Commit may coalesce events.',
  bounds:'[scheduled start, scheduled end) receipt window. Latency cohort includes receipts from the window and fixed drain through the marker. Exclude setup, warm-up, invalid records and document outside-window generation, missing IDs and anomalies.',
  percentile:'nearest rank ceil(0.95*n), median midpoint, arithmetic mean. Pool individual observations, not per-run percentiles.',
  replacements:'Replace only incomplete instrumentation, startup or cleanup attempts before publication. Preserve every raw attempt and link replacement. Retain measured losses and slower runs. Asset mode is frozen after pilot. Never pool mixed build or asset fingerprints.',
  safety:'Bounded readiness, 1.5/1.6 s health and broker API checks, 15 s producer overrun guard, capped attempts and rates; stop own processes/Compose resources on failure.',
  snapshotCases:['normal','timeout-503-fresh','all-503-cached','all-503-empty','refresh-cache','offline-cached','online-recovery','offline-empty','online-recovery-empty'],
};
const rates=[5,10,25,10,25,5,25,5,10];
export const matrix=rates.map((rate,i)=>({id:`N${String(i+1).padStart(2,'0')}`,rate,kind:'nominal',repetition:1+Math.floor(i/3)}))
  .concat([1,2].map(repetition=>({id:'F0'+repetition,rate:10,kind:'fault',repetition})));
export const pilotMatrix=[5,10,25].map((rate,i)=>({id:'P0'+(i+1),rate,kind:'pilot',repetition:1}));
