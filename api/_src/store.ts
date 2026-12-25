// Loads and saves tickets. The quote engine works on the whole ticket; this file spreads it over the tables.

import type { Answer, Quote, Ticket } from "@dialtone/quote-engine";
import type { Query, Row } from "./db.ts";

export type Stored = {
  ticket: Ticket;
  businessId: string;
  sessionHash: string;
  secretHash: string;
  decision: "interested" | "declined" | null;
  createdAt: Date;
};

const KEEP_WORDS_DAYS = 30;
const iso = (value: unknown): string | null => (value === null ? null : new Date(value as string).toISOString().replace(/\.\d{3}Z$/, "Z"));
const number = (value: unknown): number | null => (value === null ? null : Number(value));

/** Inside a transaction, lock the ticket so that two updates cannot cross. */
export async function load(query: Query, id: string, lock = false): Promise<Stored | null> {
  const [t] = await query(`select t.*, b.slug from tickets t join businesses b on b.id = t.business_id where t.id = $1${lock ? " for update of t" : ""}`, [id]);
  if (!t) return null;
  const [q] = await query("select * from quotes where ticket_id = $1", [id]) as [Row];
  const answers = await query("select * from answers where ticket_id = $1 order by position", [id]);
  const quote = {
    quoteId: q.quote_id, version: q.version, businessSlug: t.slug, channel: t.channel, job: t.job,
    amountMinor: number(q.amount_minor), currency: q.currency, basis: q.basis,
    materials: q.materials, fitting: q.fitting, transport: q.transport, tax: q.tax,
    conditions: q.conditions, leadTimeDays: q.lead_time_days, validUntil: iso(q.valid_until),
    subtotalMinor: number(q.subtotal_minor), totalStatus: q.total_status, evidence: q.evidence,
    confirmedAt: iso(q.confirmed_at), replaces: q.replaces,
  } as Quote;
  return {
    ticket: {
      ticketId: t.id, businessName: t.business_name, state: t.state, quote, asked: t.asked,
      answers: answers.map((a): Answer => ({ turnId: a.turn_id, field: a.field, value: a.value, words: a.words, at: iso(a.at)!, result: a.result })),
    },
    businessId: String(t.business_id), sessionHash: t.session_hash, secretHash: t.secret_hash, decision: t.decision,
    createdAt: new Date(t.created_at),
  };
}

export async function insert(query: Query, ticket: Ticket, more: {
  businessId: string; sessionHash: string; secretHash: string; requestHash: string; callerOrigin: string; now: Date;
}): Promise<void> {
  await query(
    `insert into tickets (id, secret_hash, session_hash, request_hash, business_id, business_name, job, state, channel, caller_origin, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [ticket.ticketId, more.secretHash, more.sessionHash, more.requestHash, more.businessId, ticket.businessName,
      JSON.stringify(ticket.quote.job), ticket.state, ticket.quote.channel, more.callerOrigin, more.now]);
  await query(
    "insert into quotes (ticket_id, quote_id, version, total_status, replaces, delete_words_after) values ($1, $2, 1, 'incomplete', $3, $4::timestamptz + make_interval(days => $5))",
    [ticket.ticketId, ticket.quote.quoteId, ticket.quote.replaces, more.now, KEEP_WORDS_DAYS]);
  await event(query, ticket.ticketId, ticket.state, more.now);
}

/** Saves what changed. The ticket must have been loaded with a lock. */
export async function save(query: Query, before: Ticket, after: Ticket, now: Date): Promise<void> {
  if (before === after) return;
  const id = after.ticketId;
  const q = after.quote;
  await query("update tickets set state = $2, asked = $3 where id = $1", [id, after.state, JSON.stringify(after.asked)]);
  await query(
    `update quotes set version = $2, amount_minor = $3, currency = $4, basis = $5, materials = $6, fitting = $7, transport = $8, tax = $9,
     conditions = $10, lead_time_days = $11, valid_until = $12, subtotal_minor = $13, total_status = $14, evidence = $15, confirmed_at = $16
     where ticket_id = $1`,
    [id, q.version, q.amountMinor, q.currency, q.basis, q.materials, q.fitting, q.transport, q.tax,
      q.conditions, q.leadTimeDays, q.validUntil, q.subtotalMinor, q.totalStatus, JSON.stringify(q.evidence), q.confirmedAt]);
  if (after.answers !== before.answers) {
    await query("delete from answers where ticket_id = $1", [id]);
    for (const [position, a] of after.answers.entries()) {
      await query(
        `insert into answers (ticket_id, position, turn_id, field, value, words, result, at, delete_after)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $8::timestamptz + make_interval(days => $9))`,
        [id, position, a.turnId, a.field, JSON.stringify(a.value), a.words, a.result, a.at, KEEP_WORDS_DAYS]);
    }
  }
  if (after.state !== before.state) await event(query, id, after.state, now);
  if (after.state === "clear" && before.state !== "clear" && q.replaces) {
    const [old] = await query("select ticket_id from quotes where quote_id = $1", [q.replaces]);
    if (old) await query("update tickets set state = 'replaced' where id = $1 and state = 'clear'", [old.ticket_id]);
  }
}

export const event = (query: Query, ticketId: string | null, type: string, at: Date): Promise<Row[]> =>
  query("insert into events (ticket_id, type, at) values ($1, $2, $3) on conflict do nothing", [ticketId, type, at]);

/** Deletes the owner's words after 30 days. The quote itself stays, without them. */
export async function deleteOldWords(query: Query, now: Date): Promise<void> {
  await query("delete from answers where delete_after <= $1", [now]);
  await query("update quotes set evidence = '{}' where delete_words_after <= $1 and evidence <> '{}'", [now]);
}
