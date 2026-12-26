import {test} from "node:test";
import {stack,openChrome} from "../scripts/runtime.mjs";
import {checkDeployment} from "../scripts/proof.mjs";
test("independent federation serves exact parity, isolates replacement and handles an offline remote", {timeout:60000}, async ()=>{
  const servers=await stack();
  try {
    const chrome=await openChrome();
    try {await checkDeployment(chrome,servers,async()=>{});}
    finally {await chrome.close();}
  } finally {await servers.close();}
});
