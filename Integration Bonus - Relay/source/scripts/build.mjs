import {build} from "vite";
import react from "@vitejs/plugin-react";
import {federation} from "@module-federation/vite";
import {join,resolve} from "node:path";
import {apps,remotes,project,origin} from "./config.mjs";

const [request, revision = "1.0.0"] = process.argv.slice(2);
const selected = request ? [request] : apps;
if (!selected.every(app => apps.includes(app)) || !/^\d+\.\d+\.\d+$/.test(revision)) throw new Error("Invalid build target or revision");
const shared = Object.fromEntries(["react","react-dom","react/jsx-runtime"].map(name => [name,{singleton:true,requiredVersion:"19.3.1"}]));
for (const app of selected) {
  const isRemote = remotes.includes(app);
  const root = join(project,"apps",app);
  const federationOptions = app === "shell"
    ? {name:"dashboard_shell",shared,dts:false,remotes:Object.fromEntries(remotes.map(name => [name,{name,type:"module",entry:`${origin(name)}/remoteEntry.js` }]))}
    : {name:app,filename:"remoteEntry.js",shared,dts:false,exposes:{"./panel":join(root,"entry.ts")}};
  await build({
    root,
    configFile:false,
    base:isRemote ? `${origin(app)}/` : "/",
    define:{__REMOTE_REVISION__:JSON.stringify(revision)},
    plugins:[react(),federation(federationOptions)],
    build:{
      outDir:resolve(process.env.RELAY_BUILD_ROOT ?? resolve(project,"dist"),app), emptyOutDir:true, target:"esnext", minify:true, sourcemap:false,
      ...(isRemote ? {rollupOptions:{input:join(root,"entry.ts")}} : {}),
    },
  });
}
