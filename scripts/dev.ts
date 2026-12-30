// Runs both sites on this computer with a throwaway database. Live calls stay off, whatever the settings say.
//   npm run dev                                Dialtone on 127.0.0.1:8080, HomeFix on localhost:8081
//   npm run dev -- http://localhost:8080       Dialtone at another local address
import { PGlite } from "@electric-sql/pglite";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { extname, join, normalize } from "node:path";
import { makeApp } from "../api/_src/app.ts";
import type { Db, Query } from "../api/_src/db.ts";
import { provider, type Provider } from "../api/_src/provider.ts";
import { readSettings } from "../api/_src/settings.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".hocon": "text/plain; charset=utf-8",
};

/** The live addresses, as scripts/set-sites.mjs wrote them. Here every file is served with the local ones instead. */
const LIVE = {
  dialtone: /DIALTONE = "([^"]+)"/.exec(readFileSync("apps/homefix/js/dialtone.js", "utf8"))![1]!,
  homefix: /PARTNERS = \["([^"]+)"/.exec(readFileSync("apps/dialtone/js/sites.js", "utf8"))![1]!,
};
type Local = { dialtone: string; homefix: string };
const toLocal = (text: string, local: Local): string => text.replaceAll(LIVE.dialtone, local.dialtone).replaceAll(LIVE.homefix, local.homefix);

/** Sends the same headers as vercel.json, so that a policy problem shows up here first. */
function headersFor(config: string, path: string, local: Local): Record<string, string> {
  const { headers } = JSON.parse(toLocal(readFileSync(config, "utf8"), local)) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  return Object.fromEntries(headers.filter(({ source }) => new RegExp(`^${source}$`).test(path)).flatMap((h) => h.headers.map(({ key, value }) => [key, value]))
    .filter(([key]) => key !== "Strict-Transport-Security"));
}

function files(folder: string, config: string, local: Local, api?: (request: Request) => Promise<Response>) {
  return createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host}`);
    if (api && url.pathname.startsWith("/api/")) {
      const response = await api(new Request(url, { method: incoming.method!, headers: incoming.headers as Record<string, string>, ...(incoming.method === "POST" ? { body: await bodyOf(incoming) } : {}) }));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    let path = normalize(decodeURIComponent(url.pathname));
    if (path.endsWith("/")) path += "index.html";
    const file = join(folder, path);
    if (!file.startsWith(folder) || !statSync(file, { throwIfNoEntry: false })?.isFile()) return void outgoing.writeHead(404).end("Not found");
    outgoing.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...headersFor(config, url.pathname, local) });
    outgoing.end(path.startsWith("/runtime/") ? readFileSync(file) : toLocal(readFileSync(file, "utf8"), local));
  });
}
const bodyOf = async (request: IncomingMessage): Promise<string> => {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
};

export async function startDev({ dialtone = "http://127.0.0.1:8080", homefix = "http://localhost:8081", pretend }: { dialtone?: string; homefix?: string; pretend?: Provider } = {}) {
  const lite = new PGlite();
  for (const file of [...readdirSync("db").filter((name) => /^\d+_.*\.sql$/.test(name)).sort(), "demo.sql"]) await lite.exec(readFileSync(`db/${file}`, "utf8"));
  const db: Db = {
    query: async (sql, values) => (await lite.query(sql, values)).rows as Record<string, unknown>[],
    tx: (work) => lite.transaction((t) => work((async (sql, values) => (await t.query(sql, values)).rows) as Query)),
  };
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const secret = () => randomBytes(16).toString("hex");
  // Only a test that brings its own pretend phone company can switch calls on here.
  const settings = readSettings({
    LIVE_CALLS: pretend ? "true" : "false", PUBLIC_URL: dialtone, PARTNER_ORIGINS: homefix, ADMIN_SECRET: secret(), SESSION_KEY: secret(), VOICE_SECRET: "voice", CRON_SECRET: secret(),
    PHONE_KEY: randomBytes(32).toString("base64"), RECEIPT_KEY: JSON.stringify(privateKey.export({ format: "jwk" })),
  });
  const app = makeApp({ db, settings, provider: pretend ?? provider(settings) });
  const servers = [files(`${process.cwd()}/apps/dialtone`, "vercel.json", { dialtone, homefix }, app), files(`${process.cwd()}/apps/homefix`, "apps/homefix/vercel.json", { dialtone, homefix })];
  await Promise.all([dialtone, homefix].map((address, i) => new Promise<void>((done) => {
    const { hostname, port } = new URL(address);
    servers[i]!.listen(Number(port), hostname, done);
  })));
  return { db, settings, app, stop: async () => { for (const server of servers) { server.closeAllConnections(); server.close(); } await lite.close(); } };
}

if (import.meta.filename === process.argv[1]) {
  const dialtone = process.argv[2] ?? "http://127.0.0.1:8080";
  const { db } = await startDev({ dialtone });
  console.log(`Dialtone: ${dialtone}\nHomeFix:  http://localhost:8081\nLive calls are off.`);
  // "npm run dev" prints how many tickets and calls exist when it is asked to stop.
  process.on("SIGTERM", async () => {
    for (const table of ["tickets", "calls"]) console.log(table, Number((await db.query(`select count(*) as n from ${table}`))[0]!.n));
    process.exit(0);
  });
}
