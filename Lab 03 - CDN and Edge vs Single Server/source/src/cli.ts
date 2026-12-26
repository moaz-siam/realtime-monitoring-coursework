import { campaign } from "./campaign.js";
import { summarize } from "./summary.js";

try {
  const [mode, arg] = process.argv.slice(2);
  if (mode === "summarize") await summarize(arg);
  else if (mode === "preflight") await campaign("preflight", arg === "--cdn-only");
  else if (mode === "benchmark" && arg === undefined) await campaign("benchmark", false);
  else throw new Error("Use preflight [--cdn-only], benchmark, or summarize <campaign-id>");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
