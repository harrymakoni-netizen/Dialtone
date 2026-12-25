// Copies the browser-safe part of the quote engine (the receipt check and the job in words) into the public site.
import { cpSync, existsSync, mkdirSync } from "node:fs";
if (existsSync("apps/dialtone")) {
  mkdirSync("apps/dialtone/shared", { recursive: true });
  for (const file of ["receipt.js", "canonical.js", "job.js"]) cpSync(`packages/quote-engine/dist/${file}`, `apps/dialtone/shared/${file}`);
}
