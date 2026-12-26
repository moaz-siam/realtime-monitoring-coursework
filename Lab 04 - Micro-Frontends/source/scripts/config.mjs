import {fileURLToPath} from "node:url";
export const apps = ["shell", "monitoring", "analytics", "alerts", "monolith"];
export const remotes = apps.slice(1,4);
export const basePort = Number(process.env.LAB04_PORT ?? 4310);
if (!Number.isSafeInteger(basePort) || basePort < 1024 || basePort > 65531) throw new Error("Invalid LAB04_PORT");
export function origin(app) {
  if (!apps.includes(app)) throw new Error("Unknown application");
  return `http://127.0.0.1:${basePort+apps.indexOf(app)}`;
}
export const project = fileURLToPath(new URL("../", import.meta.url));
