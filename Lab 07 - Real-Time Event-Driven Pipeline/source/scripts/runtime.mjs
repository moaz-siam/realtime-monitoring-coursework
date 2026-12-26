import {spawn,execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {once} from "node:events";
import {open} from "node:fs/promises";
import {setTimeout as pause} from "node:timers/promises";
import {chromium} from "playwright";

export const root = new URL("../",import.meta.url);
export const lab = new URL("../../",import.meta.url);
export const ports={amqp:Number(process.env.L07_AMQP_PORT??5677),http:Number(process.env.L07_MANAGEMENT_PORT??15677),gateway:Number(process.env.L07_PORT??4320)};
if (new Set(Object.values(ports)).size!==3 || Object.values(ports).some(port=>!Number.isSafeInteger(port)||port<1024||port>65535)) throw new Error("Invalid loopback ports");
export const image="rabbitmq:4.4.2-management-alpine@sha256:6d46b6db6905068152b2930d3301ec7a8ab5ed4b287e2c8f57f23c86a338cd5a";
export const stringify=value=>JSON.stringify(value,null,2)+"\n";
export function chrome(headless=true){
  return chromium.launch({executablePath:process.env.CHROME_PATH??"/usr/bin/google-chrome",headless});
}
export async function broker(project){
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT && process.env.DOCKER_CONTEXT!=="default") throw new Error("Unexpected Docker endpoint override");
  const docker=(args,env=process.env)=>execFileSync("docker",["--context","default",...args],{cwd:root,env,encoding:"utf8",timeout:45000,stdio:["ignore","pipe","pipe"]}).trim();
  const socket=docker(["context","inspect","default","--format","{{.Endpoints.docker.Host}}"]);
  const daemon=docker(["info","--format","{{.OperatingSystem}}|{{.ServerVersion}}"]);
  if(socket!=="unix:///var/run/docker.sock"||!daemon.startsWith("Fedora Linux")) throw new Error("Expected the local Fedora Docker daemon");
  if(docker(["ps","-aq","--filter",`label=com.docker.compose.project=${project}`]) ||
     docker(["volume","ls","-q","--filter",`label=com.docker.compose.project=${project}`])) throw new Error("Task project already exists");
  const pass=randomBytes(24).toString("hex");
  const env={...process.env,L07_PASS:pass,L07_AMQP_PORT:String(ports.amqp),L07_MANAGEMENT_PORT:String(ports.http)};
  const compose=(...args)=>docker(["compose","--project-name",project,"--file","compose.yaml",...args],env);
  const auth="Basic "+Buffer.from("lab07:"+pass).toString("base64");
  const api=async path=>{
    const result=await fetch(`http://127.0.0.1:${ports.http}/api/${path}`,{headers:{authorization:auth},signal:AbortSignal.timeout(4000)});
    if(!result.ok) throw new Error(`RabbitMQ API HTTP ${result.status}`);
    return result.json();
  };
  const stop=()=>{
    compose("down","--volumes");
    return {
      containers:docker(["ps","-aq","--filter",`label=com.docker.compose.project=${project}`]),
      volumes:docker(["volume","ls","-q","--filter",`label=com.docker.compose.project=${project}`]),
      networks:docker(["network","ls","-q","--filter",`label=com.docker.compose.project=${project}`]),
    };
  };
  try {
    compose("up","--detach","--no-build","--pull","never");
    const end=Date.now()+45000;
    while (Date.now()<end){
      try {
        const info=await api("overview");
        const id=compose("ps","-q","rabbitmq");
        const version=docker(["version","--format","{{.Server.Version}}"]);
        return {api,stop,env:{L07_AMQP:`amqp://lab07:${pass}@127.0.0.1:${ports.amqp}`,L07_PORT:String(ports.gateway)},
          evidence:{project,socket,daemon,version,composeVersion:docker(["compose","version","--short"]),id,image,rabbitmq:info.rabbitmq_version,erlang:info.erlang_version,ports}};
      } catch {await pause(400);}
    }
    throw new Error("RabbitMQ management did not become ready");
  } catch(error) {
    stop();
    throw new Error("Dedicated RabbitMQ setup failed",{cause:error});
  }
}

export async function launch(role,env,folder){
  const log=await open(new URL(`${role}-process.log`,folder),"a",0o600);
  const child=spawn(process.execPath,["dist/backend/main.js",role],{cwd:root,env:{...process.env,...env},stdio:["ignore","pipe","pipe"]});
  let ready=false;
  const exit=once(child,"exit");
  let output=Promise.resolve();
  for(const stream of [child.stdout,child.stderr]) stream.on("data",buf=>{
    if(buf.toString().includes(`LAB07_READY ${role}`)) ready=true;
    output=output.then(()=>log.write(buf));
  });
  child.once("close",()=>{void output.finally(()=>log.close());});
  const stop=async()=>{
    if(child.exitCode!==null||child.signalCode!==null) return exit;
    child.kill("SIGTERM");
    const first=await Promise.race([exit,pause(3500,null,{ref:false})]);
    if(first) return first;
    child.kill("SIGKILL");
    return exit;
  };
  const proc={role,pid:child.pid,stop,exit,active:()=>child.exitCode===null&&child.signalCode===null};
  if(role==="producer") return proc;
  try {
    await until(()=>ready,8000,()=>`Role ${role} did not become ready`);
    return proc;
  } catch(error) {await stop();throw error;}
}

export async function until(predicate,budget,message){
  const end=Date.now()+budget;
  do {
    if(await predicate()) return;
    await pause(50);
  } while(Date.now()<end);
  throw new Error(message());
}
