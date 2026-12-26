export const groups = ["analytics","alerts","gateway","browser"];
export function distribution(values) {
  if (!values.length) return {samples:0,meanMs:null,medianMs:null,p95Ms:null,minMs:null,maxMs:null};
  if(values.some(n=>!Number.isFinite(n)||n<0)) throw new Error("Invalid latency sample");
  const items=[...values].sort((a,b)=>a-b),count=items.length;
  return {samples:count,meanMs:items.reduce((a,b)=>a+b,0)/count,medianMs:(items[Math.floor((count-1)/2)]+items[Math.floor(count/2)])/2,
    p95Ms:items[Math.ceil(count*.95)-1],minMs:items[0],maxMs:items.at(-1)};
}
export function firstById(rows) {
  const first=new Map(),duplicates=new Set();
  let duplicateCount=0;
  for(const row of rows){
    if(first.has(row.eventId)){duplicates.add(row.eventId);duplicateCount++;}
    else first.set(row.eventId,row);
  }
  return {first,duplicates:[...duplicates],duplicateCount};
}
export function reconcile(expected,observed) {
  const {first,duplicates,duplicateCount}=firstById(observed);
  const expectedIds=new Set(expected.map(row=>row.eventId));
  return {received:expected.filter(row=>first.has(row.eventId)).length,missing:expected.filter(row=>!first.has(row.eventId)).map(row=>row.eventId),
    extra:[...first.keys()].filter(id=>!expectedIds.has(id)),duplicates,duplicateCount};
}
export function inside(epoch,start,end){return Number.isFinite(epoch)&&epoch>=start&&epoch<end;}
