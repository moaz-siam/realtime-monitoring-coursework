import {useLayoutEffect, type ReactNode} from "react";
export function Panel({title, onReady, children}: {title:string; onReady:()=>void; children:ReactNode}) {
  useLayoutEffect(onReady, [onReady]);
  return <section className="panel" aria-label={title}><h2>{title}</h2>{children}</section>;
}
