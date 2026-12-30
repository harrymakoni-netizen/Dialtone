// Creates or updates the tables in DATABASE_URL. Add --demo to list the demo businesses too.
// Every live build on Vercel runs it with --hosted. It runs each file once, so a repeat changes nothing.
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "../api/_src/db.ts";

const url = process.env.DATABASE_URL;
if (process.argv.includes("--hosted") && (process.env.VERCEL_ENV !== "production" || !url)) {
  console.log(url ? "Not a live build, so the database was left alone." : "DATABASE_URL is not set, so no tables were made.");
  process.exit(0);
}
if (!url) throw new Error("Set DATABASE_URL");
const db = connect(url);
await db.query("create table if not exists migrations (file text primary key, at timestamptz not null default now())");
const wanted = readdirSync("db").filter((file) => /^\d+_.*\.sql$/.test(file) || (file === "demo.sql" && process.argv.includes("--demo"))).sort();
for (const file of wanted) {
  await db.tx(async (query) => {
    if ((await query("select 1 from migrations where file = $1", [file])).length) return;
    await query(readFileSync(`db/${file}`, "utf8"));
    await query("insert into migrations (file) values ($1)", [file]);
    console.log(`Ran ${file}`);
  });
}
console.log("The database is up to date.");
await db.end();
