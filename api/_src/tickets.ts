// Creating a ticket and placing its one call.

import { createTicket, moveTo, nextLine, type Job } from "@dialtone/quote-engine";
import type { Db, Query, Row } from "./db.ts";
import { Refusal, text } from "./http.ts";
import type { Provider } from "./provider.ts";
import { decryptPhone, hash, randomId } from "./secrets.ts";
import type { Settings } from "./settings.ts";
import { deleteOldWords, event, insert, load, save } from "./store.ts";
import { OPEN, view } from "./view.ts";

export const LIMITS = { ownerPerDay: 3, systemPerDay: 15 };
export const TEST_SLUG = "test-phone";
/** 25 seconds of ringing and 3 minutes of talking, with room to spare. */
const LONGEST_CALL_MS = { phone: 5 * 60_000, relayed: 20 * 60_000 }; // a person types more slowly
const HARARE_MS = 2 * 60 * 60 * 1000;

export function readJob(body: Record<string, unknown>): Job {
  const size = (name: string): number | null => (body[name] === undefined || body[name] === null ? null : body[name] as number);
  return { item: text(body, "item", 140), lengthMm: size("lengthMm"), areaMm2: size("areaMm2"), quantity: (body.quantity ?? 1) as number };
}

/** The engine checks the job. Its message is about the buyer's own words, so it is safe to show. */
export function newTicket(...args: Parameters<typeof createTicket>): ReturnType<typeof createTicket> {
  try {
    return createTicket(...args);
  } catch (error) {
    throw error instanceof RangeError ? new Refusal(400, "bad_job", error.message.replace(/^job\./, "")) : error;
  }
}

type Hours = { days: number[]; start: string; end: string };
export function isWithinHours({ days, start, end }: Hours, now: Date): boolean {
  const harare = new Date(now.getTime() + HARARE_MS);
  const time = harare.toISOString().slice(11, 16);
  return days.includes(harare.getUTCDay() || 7) && time >= start && time < end;
}
export const startOfDay = (now: Date): Date => {
  const harare = new Date(now.getTime() + HARARE_MS);
  return new Date(Date.UTC(harare.getUTCFullYear(), harare.getUTCMonth(), harare.getUTCDate()) - HARARE_MS);
};

export async function callsAreStopped(query: Query): Promise<boolean> {
  const [last] = await query("select type from events where ticket_id is null and type in ('stopped', 'allowed') order by id desc limit 1");
  return last?.type === "stopped";
}

/** Calls that never sent an ending. We cannot know what happened, so they are "unknown". */
export async function settleOldCalls(query: Query, now: Date): Promise<void> {
  const old = await query("select id from tickets where channel <> 'simulated' and state = any($1) and created_at < $2", [OPEN, new Date(now.getTime() - LONGEST_CALL_MS.phone)]);
  for (const { id } of old) await settleIfOld(query, id, now);
}
export async function settleIfOld(query: Query, id: string, now: Date): Promise<void> {
  const stored = await load(query, id, true);
  const longest = LONGEST_CALL_MS[stored?.ticket.quote.channel as "phone" | "relayed"];
  if (!stored || !longest || now.getTime() - stored.createdAt.getTime() <= longest) return;
  await save(query, stored.ticket, moveTo(stored.ticket, "unknown"), now);
}

export type Request = { slug: string; job: Job; session: string; token: string; callerOrigin: string; isTest: boolean };

/** Checks every rule, saves the ticket and its call, then dials once. */
export async function askOwner(db: Db, settings: Settings, provider: Provider, request: Request, now: Date) {
  if (!settings.liveCalls) throw new Refusal(503, "calls_off", "Live calls are switched off, so no phone will ring. You can play the owner instead.");
  const id = randomId();
  const secret = randomId();
  const sessionHash = hash(request.session);

  const { ticket, phone } = await db.tx(async (query) => {
    // One request at a time, so that two at once cannot both be "the last call of the day".
    await query("select pg_advisory_xact_lock(4051)");
    await deleteOldWords(query, now);
    await settleOldCalls(query, now);
    if (await callsAreStopped(query)) throw new Refusal(503, "calls_stopped", "All calls are stopped for now.");

    const [used] = await query("select 1 from tickets where request_hash = $1", [hash(request.token)]);
    if (used) throw new Refusal(409, "already_sent", "That request was already sent. The owner will not be rung twice.");

    const [business] = await query("select b.*, c.phone_encrypted, c.verified_at from businesses b left join owner_contacts c on c.business_id = b.id where b.slug = $1", [request.slug]);
    const phone = await phoneFor(query, settings, business, request.isTest, now);

    const [mine] = await query("select 1 from tickets where session_hash = $1 and channel = 'phone' and state = any($2)", [sessionHash, OPEN]);
    if (mine) throw new Refusal(409, "one_at_a_time", "You already have a request open. Wait for that one to finish.");
    const [busy] = await query("select 1 from tickets where business_id = $1 and channel <> 'simulated' and state = any($2)", [business!.id, OPEN]);
    if (busy) throw new Refusal(409, "owner_busy", "This owner is on a call with Dialtone now. Try again in a few minutes.");

    const [today] = await query(
      "select count(*) filter (where channel = 'phone') as all, count(*) filter (where business_id = $2) as owner from tickets where channel <> 'simulated' and created_at >= $1",
      [startOfDay(now), business!.id]);
    if (Number(today!.owner) >= LIMITS.ownerPerDay) throw new Refusal(429, "owner_limit", "This owner has had the most calls we allow in a day. Try again tomorrow.");
    if (Number(today!.all) >= LIMITS.systemPerDay) throw new Refusal(429, "daily_limit", "Dialtone has made the most calls it allows in a day. Try again tomorrow.");

    // The same buyer asking the same owner about the same job again gets a quote that replaces the old one.
    const [older] = await query(
      `select q.quote_id from tickets t join quotes q on q.ticket_id = t.id
       where t.session_hash = $1 and t.business_id = $2 and t.state = 'clear' and t.channel = 'phone' and t.job = $3::jsonb order by t.created_at desc limit 1`,
      [sessionHash, business!.id, JSON.stringify(request.job)]);

    const asked = newTicket(request.job, {
      ticketId: id, quoteId: randomId(), businessSlug: business!.slug, businessName: business!.name, channel: "phone", replaces: older?.quote_id ?? null,
    });
    await insert(query, asked, {
      businessId: business!.id, sessionHash, secretHash: hash(secret), requestHash: hash(request.token), callerOrigin: request.callerOrigin, now,
    });
    const placing = moveTo(asked, "placing");
    await save(query, asked, placing, now);
    // The unique ticket_id is what makes a second call for this ticket impossible.
    await query("insert into calls (ticket_id, started_at) values ($1, $2)", [id, now]);
    return { ticket: placing, phone };
  });

  // Only now, with the calls row saved, may a phone ring.
  const result = await provider.dial({ ticketId: id, phone, opening: nextLine(ticket)!.text }).catch(() => ({ placed: false }) as const);

  const stored = await db.tx(async (query) => {
    const latest = (await load(query, id, true))!;
    if (result.placed) {
      await query("update calls set provider_call_id = coalesce(provider_call_id, $2) where ticket_id = $1", [id, result.callId]);
      return latest;
    }
    await query("update calls set outcome = coalesce(outcome, 'unclear') where ticket_id = $1", [id]);
    const after = moveTo(latest.ticket, "unknown");
    await save(query, latest.ticket, after, now);
    return { ...latest, ticket: after };
  });
  return { ...view(stored, now), secret };
}

/** The owner's number, but only if every rule about who may be rung is met. */
async function phoneFor(query: Query, settings: Settings, business: Row | undefined, isTest: boolean, now: Date): Promise<string> {
  if (isTest && business?.state === "test") return settings.need("TEST_PHONE");
  if (!business || business.state !== "listed") throw new Refusal(404, "not_listed", "That business is not taking requests.");
  if (business.is_demo) throw new Refusal(409, "demo_business", "This is a demo business with no phone. You can play the owner instead.");
  const [consent] = await query("select 1 from consents where business_id = $1 and scope = 'calls' and withdrawn_at is null", [business.id]);
  if (!consent || !business.verified_at || !business.phone_encrypted) throw new Refusal(409, "no_consent", "This owner has not agreed to take calls.");
  if (!isWithinHours(business.call_hours, now)) {
    throw new Refusal(409, "outside_hours", `This owner takes calls from ${business.call_hours.start} to ${business.call_hours.end}, Harare time, on the days they chose.`);
  }
  return decryptPhone(business.phone_encrypted, business.slug, settings.need("PHONE_KEY"));
}

/** Stops everything for one business: no listing, no calls, nothing left waiting. */
export async function withdrawBusiness(query: Query, businessId: string, now: Date): Promise<void> {
  await query("update businesses set state = 'withdrawn' where id = $1", [businessId]);
  await query("update consents set withdrawn_at = $2 where business_id = $1 and withdrawn_at is null", [businessId, now]);
  const waiting = await query("select id from tickets where business_id = $1 and state = 'requested'", [businessId]);
  for (const { id } of waiting) {
    const stored = (await load(query, id, true))!;
    await save(query, stored.ticket, moveTo(stored.ticket, "cancelled"), now);
  }
  await event(query, null, "business_withdrawn", now);
}
