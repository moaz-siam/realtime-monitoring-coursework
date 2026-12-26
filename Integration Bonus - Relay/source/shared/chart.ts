export const cdnUrl='https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js';
export const localUrl='/vendor/chart.umd.min.js';
export const integrity='sha256-SERKgtTty1vsDxll+qzd4Y2cF9swY9BCq62i9wXJ9Uo=';
export type ChartInstance={data:{labels:string[];datasets:{data:number[]}[]};update:(mode:'none')=>void;destroy:()=>void};
export type ChartConstructor={
  new(canvas:HTMLCanvasElement,config:object):ChartInstance;
  version:string;
};
export type ChartResult={source:'CDN'|'Local fallback';Chart:ChartConstructor}|{source:'Unavailable';Chart:null};
declare global {interface Window {Chart?:ChartConstructor}}

function script(url:string,timeout:number):Promise<ChartConstructor>{
  return new Promise((resolve,reject)=>{
    const element=document.createElement('script');
    element.src=url;
    element.integrity=integrity;
    element.crossOrigin='anonymous';
    const finish=(ok:boolean)=>{
      clearTimeout(timer);
      element.onload=null;
      element.onerror=null;
      if(ok&&window.Chart?.version==='4.5.1') resolve(window.Chart);
      else {element.remove();reject(new Error('Chart asset did not initialize'));}
    };
    const timer=setTimeout(()=>finish(false),timeout);
    element.onload=()=>finish(true);
    element.onerror=()=>finish(false);
    document.head.append(element);
  });
}
let pending:Promise<ChartResult>|undefined;
export function loadChart():Promise<ChartResult>{
  return pending??=(async()=>{
    try {return {source:'CDN',Chart:await script(cdnUrl,3500)};}
    catch {
      try {return {source:'Local fallback',Chart:await script(localUrl,2000)};}
      catch {return {source:'Unavailable',Chart:null};}
    }
  })();
}
