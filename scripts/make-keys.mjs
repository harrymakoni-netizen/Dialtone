// Makes the random secrets and writes them to .env.local, which git ignores. It prints names only.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
if (existsSync(".env.local")) throw new Error(".env.local already exists. Move it away first, so that no key is lost.");
const secret = () => randomBytes(32).toString("base64url");
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const keys = {
  LIVE_CALLS: "false", ADMIN_SECRET: secret(), VOICE_SECRET: secret(), SESSION_KEY: secret(), CRON_SECRET: secret(),
  PHONE_KEY: randomBytes(32).toString("base64"), RECEIPT_KEY: JSON.stringify(privateKey.export({ format: "jwk" })),
};
writeFileSync(".env.local", Object.entries(keys).map(([name, value]) => `${name}='${value}'\n`).join(""), { mode: 0o600 });
console.log(`Wrote .env.local with ${Object.keys(keys).join(", ")}. Copy the values into the hosting settings.`);
