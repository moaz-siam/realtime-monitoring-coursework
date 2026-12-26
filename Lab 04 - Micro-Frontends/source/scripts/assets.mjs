import {createHash} from "node:crypto";
import {readdir,readFile} from "node:fs/promises";
import {join,extname} from "node:path";
import {apps,origin,project} from "./config.mjs";
export const hash = bytes => createHash("sha256").update(bytes).digest("hex");

export async function inventory(app) {
  const root=join(project,"dist",app);
  const files=(await readdir(root,{recursive:true,withFileTypes:true})).filter(file=>file.isFile());
  const rows=await Promise.all(files.map(async file=>{
    const path=join(file.parentPath,file.name);
    const relative=path.slice(root.length+1);
    const body=await readFile(path);
    return {app,path:relative,url:`${origin(app)}/${relative}`,type:extname(relative).slice(1),
      bytes:body.length,sha256:hash(body),sharedDependency:/react|share|runtime|utils|hostinit/i.test(relative)};
  }));
  return rows.sort((a,b)=>a.path.localeCompare(b.path));
}
export async function deployment() {
  const entries=await Promise.all(apps.map(async app=>{
    const assets=await inventory(app);
    return [app,{origin:origin(app),buildId:hash(JSON.stringify(assets.map(({path,sha256})=>[path,sha256]))),assets}];
  }));
  return Object.fromEntries(entries);
}
