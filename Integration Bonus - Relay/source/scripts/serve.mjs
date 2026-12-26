import {createServer} from "node:http";
import {readFile,stat} from "node:fs/promises";
import {extname,join} from "node:path";
import {apps,origin,project,remotes} from "./config.mjs";
const app = process.argv[2];
if (!apps.includes(app)) throw new Error("Usage: npm start -- <application>");
const root=join(project,"dist",app);
await stat(root);
const endpoint=new URL(origin(app));
const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json"};
const server=createServer(async (req,res)=>{
  const path=req.url?.split("?")[0];
  const file=path==="/"?"index.html":path?.slice(1);
  if (!["GET","HEAD"].includes(req.method) || !file || !/^[\w./-]+$/.test(file) || file.split("/").some(part=>part.startsWith("."))) {
    res.writeHead(404).end(); return;
  }
  const type=types[extname(file)];
  if (!type) {res.writeHead(404).end();return;}
  try {
    const body=await readFile(join(root,file));
    const access=remotes.includes(app) && req.headers.origin===origin("shell") ? {"Access-Control-Allow-Origin":origin("shell"),"Vary":"Origin"} : {};
    res.writeHead(200,{"Content-Type":type,"Content-Length":body.length,"Cache-Control":"no-store",...access});
    res.end(req.method==="HEAD"?undefined:body);
  } catch {res.writeHead(404).end();}
});
server.listen(Number(endpoint.port),endpoint.hostname,()=>console.log(`RELAY_READY remote-${app} ${endpoint.origin}`));
