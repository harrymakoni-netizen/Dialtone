// Puts the real addresses of both sites everywhere they are needed.
//   npm run set-sites -- https://dialtone.example https://homefix.example
// Then run the official build again: npm run build:sites
import { readFileSync, writeFileSync } from "node:fs";
const [dialtone, homefix] = process.argv.slice(2).map((address) => {
  const url = new URL(address);
  if (url.origin !== address.replace(/\/$/, "")) throw new Error(`${address} must be an address with nothing after it`);
  return url.origin;
});
if (!homefix || dialtone === homefix) throw new Error("Give two different addresses: Dialtone's, then HomeFix's");
const now = {
  dialtone: /DIALTONE = "([^"]+)"/.exec(readFileSync("apps/homefix/js/dialtone.js", "utf8"))[1],
  homefix: /PARTNERS = \["([^"]+)"/.exec(readFileSync("apps/dialtone/js/sites.js", "utf8"))[1],
};
const change = (file, from, to) => {
  const text = readFileSync(file, "utf8");
  if (!text.includes(from)) throw new Error(`${file} does not mention ${from}`);
  writeFileSync(file, text.replaceAll(from, to));
};
for (const file of ["js/dialtone.js", "homefix_planner.hocon", "agent-manifest.json", "vercel.json", "index.html"]) change(`apps/homefix/${file}`, now.dialtone, dialtone);
change("apps/dialtone/js/sites.js", now.homefix, homefix);
console.log(`Dialtone is ${dialtone} and HomeFix is ${homefix}. Now run: npm run build:sites`);
