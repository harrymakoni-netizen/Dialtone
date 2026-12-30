// Public profiles, and the steps by which an owner joins (add, verify, publish).

import { randomInt } from "node:crypto";
import type { Db, Query, Row } from "./db.ts";
import { Refusal, text } from "./http.ts";
import { encryptPhone, hash, same } from "./secrets.ts";
import type { Settings } from "./settings.ts";
import { event } from "./store.ts";
import { withdrawBusiness } from "./tickets.ts";

/** The wording is on apps/dialtone/owners.html. Version 2 adds calls that a person makes. */
export const CONSENT_VERSION = 2;
const SCOPES = ["public_example", "study", "video", "other_directories"];
const CODE_MINUTES = 60;
const CODE_TRIES = 5;

/** Every column is named here, so that no phone number can slip into a public reply. */
const PUBLIC = "slug, name, trade, area, services, language, call_hours, is_demo";
const profile = (b: Row) => ({
  slug: b.slug, name: b.name, trade: b.trade, area: b.area, services: b.services, language: b.language, callHours: b.call_hours, isDemo: b.is_demo,
});

export const list = async (query: Query) =>
  (await query(`select ${PUBLIC} from businesses where state = 'listed' order by is_demo, name`)).map(profile);

export async function get(query: Query, slug: string) {
  const [business] = await query(`select ${PUBLIC} from businesses where slug = $1 and state = 'listed'`, [slug]);
  if (!business) throw new Refusal(404, "not_listed", "There is no listed business with that name.");
  return profile(business);
}

export async function admin(db: Db, settings: Settings, body: Record<string, unknown>, now: Date): Promise<object> {
  const slug = text(body, "slug", 60);
  const action = text(body, "action");
  return db.tx(async (query) => {
    if (action === "add") return add(query, settings, slug, body, now);
    const [business] = await query("select b.*, c.code_hash, c.code_expires_at, c.code_tries, c.verified_at from businesses b left join owner_contacts c on c.business_id = b.id where slug = $1 for update of b", [slug]);
    if (!business) throw new Refusal(404, "not_found", "There is no business with that slug.");
    switch (action) {
      case "verify": return verify(query, business, body, now);
      case "publish": {
        const [consent] = await query("select 1 from consents where business_id = $1 and scope = 'calls' and withdrawn_at is null", [business.id]);
        if (!business.verified_at || !consent) throw new Refusal(409, "not_verified", "Verify the number and record the owner's consent first.");
        if (body.ownerSawPage !== true) throw new Refusal(409, "owner_must_see", "Show the owner their page first, then send ownerSawPage: true.");
        return setState(query, business, "listed");
      }
      case "pause": return business.state === "listed" ? setState(query, business, "paused") : { state: business.state };
      case "preview": return { state: business.state, page: profile(business) };
      default: throw new Refusal(400, "bad_action", "Use add, verify, preview, publish or pause.");
    }
  });
}

async function setState(query: Query, business: Row, state: string) {
  await query("update businesses set state = $2 where id = $1", [business.id, state]);
  return { state, page: profile(business) };
}

async function add(query: Query, settings: Settings, slug: string, body: Record<string, unknown>, now: Date) {
  const phone = text(body, "phone", 16);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Refusal(400, "bad_phone", "Write the number with + and the country code, with no spaces.");
  const services = body.services;
  if (!Array.isArray(services) || services.length > 12 || services.some((s) => typeof s !== "string" || s.length > 60)) throw new Refusal(400, "bad_request", '"services" must be a list of up to 12 short names.');
  const hours = body.callHours as { days?: unknown; start?: unknown; end?: unknown } | undefined;
  const isTime = (t: unknown): t is string => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  if (!hours || !Array.isArray(hours.days) || !hours.days.length || hours.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7) || !isTime(hours.start) || !isTime(hours.end) || hours.start >= hours.end) {
    throw new Refusal(400, "bad_request", '"callHours" must look like {"days":[1,2,3,4,5],"start":"08:00","end":"17:00"}.');
  }
  const [business] = await query(
    `insert into businesses (slug, name, trade, area, services, language, call_hours, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (slug) do nothing returning *`,
    [slug, text(body, "name", 80), text(body, "trade", 60), text(body, "area", 80), services, text({ language: "English", ...body }, "language", 40),
      JSON.stringify({ days: hours.days, start: hours.start, end: hours.end }), now]);
  if (!business) throw new Refusal(409, "slug_taken", "A business with that slug already exists.");
  // Harry sends this code to the number himself, and the owner reads it back.
  const code = String(randomInt(100_000, 1_000_000));
  await query("insert into owner_contacts (business_id, phone_encrypted, code_hash, code_expires_at) values ($1, $2, $3, $4)",
    [business.id, encryptPhone(phone, slug, settings.need("PHONE_KEY")), hash(code), new Date(now.getTime() + CODE_MINUTES * 60_000)]);
  return { state: "draft", code, codeMinutes: CODE_MINUTES };
}

async function verify(query: Query, business: Row, body: Record<string, unknown>, now: Date) {
  if (business.code_tries >= CODE_TRIES || !business.code_hash || new Date(business.code_expires_at) <= now) throw new Refusal(409, "code_expired", "That code has expired.");
  if (!same(hash(text(body, "code", 6)), business.code_hash)) {
    // Returned, not thrown, so that the count of tries is saved.
    await query("update owner_contacts set code_tries = code_tries + 1 where business_id = $1", [business.id]);
    return { state: business.state, error: { code: "wrong_code", message: "That is not the code." } };
  }
  if (body.consentVersion !== CONSENT_VERSION || body.agreed !== true) throw new Refusal(409, "no_consent", `Read consent text version ${CONSENT_VERSION} to the owner and record their yes.`);
  const extras = Array.isArray(body.alsoAgreed) ? body.alsoAgreed : [];
  if (extras.some((scope) => !SCOPES.includes(scope))) throw new Refusal(400, "bad_request", `"alsoAgreed" can hold ${SCOPES.join(", ")}.`);
  const method = text(body, "method", 60);
  for (const scope of ["calls", ...new Set(extras)]) {
    await query("insert into consents (business_id, text_version, scope, method, given_at) values ($1, $2, $3, $4, $5)", [business.id, CONSENT_VERSION, scope, method, now]);
  }
  await query("update owner_contacts set verified_at = $2, code_hash = null where business_id = $1", [business.id, now]);
  return setState(query, business, "verified");
}

/** Withdraws one business, or stops (or allows) every call. */
export async function stop(db: Db, body: Record<string, unknown>, now: Date): Promise<object> {
  return db.tx(async (query) => {
    if (body.all === true || body.all === false) {
      await event(query, null, body.all ? "stopped" : "allowed", now);
      return { allCallsStopped: body.all };
    }
    const [business] = await query("select id from businesses where slug = $1", [text(body, "slug", 60)]);
    if (!business) throw new Refusal(404, "not_found", "There is no business with that slug.");
    await withdrawBusiness(query, business.id, now);
    return { state: "withdrawn" };
  });
}
