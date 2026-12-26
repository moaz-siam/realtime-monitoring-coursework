import {useEffect,useMemo,useRef} from 'react';
import type {PanelProps} from '../../shared/contract';
import type {ChartInstance} from '../../shared/chart';
export default function Analytics({updates,chart,assetSource}:PanelProps){
  const canvas=useRef<HTMLCanvasElement>(null);
  const instance=useRef<ChartInstance|null>(null);
  const series=useMemo(()=>{
    const ending=updates.at(-1)?.event.analytics.producedAtEpochMs??0;
    const aligned=Math.floor(ending/1000);
    const counts=new Map<number,number[]>();
    for(const {event:{analytics}} of updates){
      const time=Math.floor(analytics.producedAtEpochMs/1000);
      const values=counts.get(time)??[];
      values.push(analytics.payload.responseTimeMs);
      counts.set(time,values);
    }
    const seconds=Array.from({length:15},(_,i)=>aligned-14+i);
    return {counts:seconds.map(sec=>counts.get(sec)?.length??0),
      means:seconds.map(sec=>{
        const bucket=counts.get(sec);
        return bucket?Math.round(bucket.reduce((sum,x)=>sum+x,0)/bucket.length):NaN;
      }),labels:seconds.map(sec=>ending?new Date(sec*1000).toISOString().slice(11,19):'')};
  },[updates]);
  useEffect(()=>{
    if(!chart||!canvas.current) return;
    instance.current=new chart(canvas.current,{type:'line',data:{labels:[],datasets:[
      {label:'Mean response (ms)',data:[],borderColor:'#245CC2',pointRadius:2,spanGaps:false,yAxisID:'latency'},
      {label:'Events/s',data:[],borderColor:'#117A6C',pointRadius:2,yAxisID:'rate'},
    ]},options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{position:'bottom'}},
      scales:{x:{ticks:{maxTicksLimit:5}},latency:{position:'left',title:{display:true,text:'Milliseconds'},beginAtZero:true},
        rate:{position:'right',title:{display:true,text:'Events/s'},beginAtZero:true,grid:{drawOnChartArea:false}}}}});
    return ()=>{instance.current?.destroy();instance.current=null;};
  },[chart]);
  useEffect(()=>{
    if(!instance.current) return;
    instance.current.data.labels=series.labels;
    instance.current.data.datasets[0].data=series.means;
    instance.current.data.datasets[1].data=series.counts;
    instance.current.update('none');
  },[chart,series]);
  return <><div className="panel-heading"><h2>Response time and throughput</h2><span className="muted">{assetSource}</span></div>
    <p className="muted">One-second buckets · newest bucket may be incomplete</p>
    {chart?<div className="chart"><canvas ref={canvas} data-test="relay-chart" aria-label="Per-second mean response time and event volume" role="img"/></div>
      :<p className="empty">{assetSource==='Loading'?'Loading chart runtime…':'Chart runtime unavailable.'}</p>}
    <p className="muted">Latest event <code data-event-id={updates.at(-1)?.event.analytics.eventId}>
      {updates.at(-1)?.event.analytics.eventId??'—'}</code> · Latest bucket {series.counts.at(-1)} events</p></>;
}
