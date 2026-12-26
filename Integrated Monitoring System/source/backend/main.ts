import "reflect-metadata";
import {launchGateway} from "./gateway.js";
import {launchWorker} from "./workers.js";
try {
  const role=process.argv[2];
  if(role==="gateway") await launchGateway();
  else await launchWorker(role);
} catch (error) {
  console.error(error);
  console.error("Relay role failed to initialize or complete");
  process.exit(1);
}
