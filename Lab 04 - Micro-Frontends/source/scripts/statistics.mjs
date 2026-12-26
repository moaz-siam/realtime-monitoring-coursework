export function statistics(values) {
  if (!values.length || values.some(value=>!Number.isFinite(value)||value<0)) throw new Error("Missing or invalid measured sample");
  const sorted=[...values].sort((a,b)=>a-b), n=sorted.length;
  return {count:n,mean:sorted.reduce((a,b)=>a+b,0)/n,median:(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2,min:sorted[0],max:sorted.at(-1)};
}
export function javascriptTotals(requests) {
  const rows=requests.filter(row=>row.mime==="text/javascript" || row.mime==="application/javascript");
  if (!rows.length || rows.some(row=>row.failure || !Number.isFinite(row.transferBytes) || !Number.isFinite(row.encodedBodyBytes))) throw new Error("Missing or failed JavaScript request");
  if (new Set(rows.map(row=>row.requestId)).size!==rows.length) throw new Error("Duplicate CDP request ID");
  const sum=field=>rows.reduce((total,row)=>total+row[field],0);
  return {jsRequests:rows.length,uniqueJsUrls:new Set(rows.map(row=>row.url)).size,
    encodedJsBodyBytes:sum("encodedBodyBytes"),jsTransferBytes:sum("transferBytes")};
}
