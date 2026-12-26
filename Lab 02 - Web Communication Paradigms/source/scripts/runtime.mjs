import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

export const sourceDirectory = new URL("../", import.meta.url);
export const rawDirectory = new URL("../../results/raw/", import.meta.url);

export async function server(benchmark = true) {
  const child = spawn(process.execPath, ["dist/backend/main.js"], {
    cwd: sourceDirectory, env: { ...process.env, PORT: "0", LAB2_BENCHMARK: benchmark ? "1" : "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stderr.on("data", (chunk) => { log += chunk; });
  child.stdout.on("data", (chunk) => { log += chunk; });
  const exited = once(child, "exit");
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    await Promise.race([exited, sleep(3000, undefined, { ref: false })]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await exited;
    }
  }
  try {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const origin = log.match(/LAB2_READY (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (origin) return { origin, stop, log: () => log };
      if (child.exitCode !== null || child.signalCode !== null) break;
      await sleep(50);
    }
    throw new Error(`NestJS did not become ready\n${log}`);
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function json(origin, path, body) {
  const response = await fetch(origin + path, {
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
    ...(body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  return response.json();
}

export async function browser() {
  return chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
}
