// Every route. Only POST /api/tickets can lead to a call, and only from Dialtone's own window.

import { signReceipt } from "@dialtone/quote-engine/receipt";
import { visibleQuote } from "@dialtone/quote-engine";
import * as businesses from "./businesses.ts";
import type { Db } from "./db.ts";
import { bearer, readJson, readText, Refusal, text } from "./http.ts";
import * as play from "./play.ts";
import * as relay from "./relay.ts";
import { readConversation, speak, type Provider } from "./provider.ts";
import { checkToken, hash, makeToken, randomId, same } from "./secrets.ts";
import type { Settings } from "./settings.ts";
import { deleteOldWords } from "./store.ts";
import { askOwner, callsAreStopped, readJob, settleIfOld, TEST_SLUG } from "./tickets.ts";
import { loadWithSecret, view } from "./view.ts";
import * as voice from "./voice.ts";

export type Parts = { db: Db; settings: Settings; provider: Provider; now?: () => Date };
type Reply = object | Response;
type Context = { request: Request; id: string; now: Date };

const SESSION = "dialtone_session";
const sessionOf = (request: Request): string => /(?:^|;\s*)dialtone_session=([\w-]{22})(?:;|$)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "";

export function makeApp({ db, settings, provider, now: clock = () => new Date() }: Parts): (request: Request) => Promise<Response> {
  const { need, publicUrl, partners } = settings;

  const fromOurPage = (request: Request): void => {
    if (request.headers.get("origin") !== publicUrl) throw new Refusal(403, "wrong_page", "This only works from Dialtone's own page.");
  };
  const isAdmin = (request: Request): boolean => same(bearer(request), need("ADMIN_SECRET"));
  const adminOnly = (request: Request): void => { if (!isAdmin(request)) throw new Refusal(403, "not_allowed", "You are not allowed to do that."); };
  const callerOf = (body: Record<string, unknown>): string => {
    const origin = body.callerOrigin ?? publicUrl;
    if (typeof origin !== "string" || (origin !== publicUrl && !partners.includes(origin))) throw new Refusal(403, "not_a_partner", "That site is not one of Dialtone's partners.");
    return origin;
  };
  const cookie = (session: string) => ({ "set-cookie": `${SESSION}=${session}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=86400${publicUrl.startsWith("https:") ? "; Secure" : ""}` });
  const receiptKey = async () => {
    const jwk = JSON.parse(need("RECEIPT_KEY")) as JsonWebKey;
    const { d: _private, ...open } = jwk;
    const publicKey = { kty: open.kty!, crv: open.crv!, x: open.x!, y: open.y! };
    return { jwk, publicKey, keyId: hash(JSON.stringify(publicKey)).slice(0, 16) };
  };

  const routes: [string, RegExp, (context: Context) => Promise<Reply>][] = [
    ["GET", /^businesses$/, async () => ({ businesses: await businesses.list(db.query), callsOn: settings.liveCalls && !(await callsAreStopped(db.query)) })],
    ["GET", /^businesses\/([\w-]+)$/, async ({ id }) => businesses.get(db.query, id)],

    // Starts a browser session and gives it a token for one request. It changes nothing else.
    ["POST", /^session$/, async ({ request, now }) => {
      fromOurPage(request);
      const session = sessionOf(request) || randomId();
      return Response.json({ token: makeToken(session, need("SESSION_KEY"), now) }, { headers: cookie(session) });
    }],

    ["POST", /^tickets$/, async ({ request, now }) => {
      fromOurPage(request);
      const session = sessionOf(request);
      const token = request.headers.get("x-dialtone-token") ?? "";
      if (!checkToken(token, session, need("SESSION_KEY"), now)) throw new Refusal(403, "bad_session", "This page is out of date. Reload it and try again.");
      const body = await readJson(request);
      const slug = text(body, "business", 60);
      const isTest = slug === TEST_SLUG;
      if (isTest) {
        adminOnly(request);
        if (settings.liveCalls) {
          await db.query(`insert into businesses (slug, name, trade, area, call_hours, state) values ($1, 'the test business', 'Test', 'Test', '{"days":[1,2,3,4,5,6,7],"start":"00:00","end":"24:00"}', 'test')
            on conflict (slug) do update set state = 'test'`, [TEST_SLUG]);
        }
      }
      return askOwner(db, settings, provider, { slug, job: readJob(body), session, token, callerOrigin: callerOf(body), isTest }, now);
    }],
    ["GET", /^tickets\/([\w-]{22})$/, async ({ request, id, now }) => db.tx(async (query) => {
      const stored = await loadWithSecret(query, id, bearer(request), now);
      await settleIfOld(query, id, now);
      return view(stored.ticket.quote.channel !== "simulated" ? await loadWithSecret(query, id, bearer(request), now) : stored, now);
    })],
    ["POST", /^tickets\/([\w-]{22})\/decision$/, async ({ request, id, now }) => {
      fromOurPage(request);
      const { decision } = await readJson(request);
      if (decision !== "interested" && decision !== "declined") throw new Refusal(400, "bad_request", "The decision must be interested or declined.");
      return db.tx(async (query) => {
        const stored = await loadWithSecret(query, id, bearer(request), now, true);
        if (!same(hash(sessionOf(request)), stored.sessionHash)) throw new Refusal(403, "not_yours", "Only the browser that asked can decide.");
        if (!visibleQuote(stored.ticket, now)) throw new Refusal(409, "no_quote", "There is no current quote to decide on.");
        await query("update tickets set decision = $2, decided_at = $3 where id = $1", [id, decision, now]);
        return view({ ...stored, decision }, now);
      });
    }],

    ["POST", /^play$/, async ({ request, now }) => {
      fromOurPage(request);
      const body = await readJson(request);
      const session = sessionOf(request) || randomId();
      return Response.json(await play.start(db, text(body, "business", 60), readJob(body), session, callerOf(body), now), { headers: cookie(session) });
    }],
    ["POST", /^play\/([\w-]{22})\/answer$/, async ({ request, id, now }) => {
      fromOurPage(request);
      const body = await readJson(request);
      const hangUp = body.hangUp === true;
      return play.reply(db, id, bearer(request), sessionOf(request), { turn: Number(body.turn), words: hangUp ? "" : text(body, "words", 500), hangUp }, now);
    }],

    // Calls that a person makes and types in. Only Dialtone's admin can do either.
    ["POST", /^relay$/, async ({ request, now }) => {
      fromOurPage(request);
      adminOnly(request);
      const body = await readJson(request);
      return relay.start(db, text(body, "business", 60), readJob(body), callerOf(body), now);
    }],
    ["POST", /^relay\/([\w-]{22})\/answer$/, async ({ request, id, now }) => {
      fromOurPage(request);
      adminOnly(request);
      const body = await readJson(request);
      const hangUp = body.hangUp === true;
      return relay.reply(db, id, { turn: Number(body.turn), words: hangUp ? "" : text(body, "words", 500), hangUp }, now);
    }],

    // ElevenLabs adds /chat/completions to the address it is given.
    ["POST", /^voice\/answer(?:\/chat\/completions)?$/, async ({ request, now }) => {
      if (!same(bearer(request), need("VOICE_SECRET"))) throw new Refusal(403, "not_allowed", "You are not allowed to do that.");
      const { ticketId, turns, canHangUp } = readConversation(request, await readJson(request));
      const { line, hangUp } = await voice.answer(db, ticketId, turns, now);
      return speak(line, hangUp && canHangUp, now);
    }],
    ["POST", /^voice\/status$/, async ({ request, now }) => {
      await voice.update(db, provider.readUpdate(request, await readText(request)), now);
      return new Response(null, { status: 204 });
    }],

    ["GET", /^receipts\/key$/, async () => { const { keyId, publicKey } = await receiptKey(); return { keyId, publicKey }; }],
    ["GET", /^receipts\/([\w-]{22})$/, async ({ request, id, now }) => {
      const { ticket } = await db.tx((query) => loadWithSecret(query, id, bearer(request), now));
      const quote = visibleQuote(ticket, now);
      if (!quote) throw new Refusal(409, "no_quote", "Only a clear quote has a receipt.");
      const { jwk, keyId } = await receiptKey();
      return signReceipt(quote, keyId, await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]));
    }],

    ["POST", /^admin\/businesses$/, async ({ request, now }) => { adminOnly(request); return businesses.admin(db, settings, await readJson(request), now); }],
    ["POST", /^admin\/stop$/, async ({ request, now }) => { adminOnly(request); return businesses.stop(db, await readJson(request), now); }],
    // A daily timer calls this, so that the owner's words go after 30 days even when nobody visits.
    ["GET", /^admin\/clean$/, async ({ request, now }) => {
      if (!same(bearer(request), need("CRON_SECRET"))) throw new Refusal(403, "not_allowed", "You are not allowed to do that.");
      await db.tx((query) => deleteOldWords(query, now));
      return { ok: true };
    }],
  ];

  /** Any site may read the public profiles. Only partners may read a ticket, and they still need its secret. */
  const sharing = (request: Request, path: string): Record<string, string> => {
    const origin = request.headers.get("origin") ?? "";
    if (/^(?:businesses|receipts\/key)(?:\/|$)/.test(path)) return { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
    if (/^(?:tickets|receipts)\/[\w-]+$/.test(path) && partners.includes(origin)) {
      return { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization", vary: "origin" };
    }
    return {};
  };

  return async (request) => {
    const url = new URL(request.url);
    const path = (url.searchParams.get("route") ?? url.pathname.replace(/^\/api\/?/, "")).replace(/^\/|\/$/g, "");
    const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff", ...sharing(request, path) };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    let response: Response;
    try {
      const match = routes.map(([method, pattern, run]) => ({ method, run, found: pattern.exec(path) })).filter(({ found }) => found);
      const route = match.find(({ method }) => method === request.method);
      if (!route) throw match.length ? new Refusal(405, "wrong_method", "That address does not take this kind of request.") : new Refusal(404, "not_found", "There is nothing at that address.");
      const reply = await route.run({ request, id: route.found![1] ?? "", now: clock() });
      response = reply instanceof Response ? reply : Response.json(reply);
    } catch (error) {
      const refusal = error instanceof Refusal ? error : new Refusal(500, "error", "Something went wrong on our side.");
      // The kind of error and nothing else: a message could hold the owner's words or number.
      if (!(error instanceof Refusal)) console.error("Dialtone error", path.replace(/[\w-]{22}/g, ":id"), (error as { name?: string; code?: string }).name, (error as { code?: string }).code ?? "");
      response = Response.json({ error: { code: refusal.code, message: refusal.message } }, { status: refusal.status });
    }
    for (const [name, value] of Object.entries(headers)) if (!response.headers.has(name)) response.headers.set(name, value);
    return response;
  };
}
