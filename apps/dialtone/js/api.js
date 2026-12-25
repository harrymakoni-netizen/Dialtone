// Talks to Dialtone's own server. The visitor's AI key is never sent here.

const BASE = new URL("../api/", import.meta.url).href;

/** Returns the reply, or throws an Error whose message can be shown to the visitor. */
export async function api(method, path, { body, secret, headers = {} } = {}) {
  let response;
  try {
    response = await fetch(BASE + path, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(secret ? { authorization: `Bearer ${secret}` } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw Object.assign(new Error("We could not reach Dialtone. Check your connection and try again."), { code: "offline" });
  }
  const reply = await response.json().catch(() => null);
  if (!response.ok || !reply) {
    throw Object.assign(new Error(reply?.error?.message ?? "Dialtone did not answer properly. Try again in a minute."), { code: reply?.error?.code ?? "error" });
  }
  return reply;
}

/** Asks Dialtone to ring the owner. Call this only from a click. */
export async function ringOwner(request, headers = {}) {
  const { token } = await api("POST", "session", { body: {} });
  return keep(await api("POST", "tickets", { body: request, headers: { "x-dialtone-token": token, ...headers } }));
}
/** Starts a simulated ticket. No phone is involved. */
export const startPlay = async (request) => keep(await api("POST", "play", { body: request }));

// The ticket this browser tab holds, as "ID.secret". Agents never see it.
const KEY = "dialtone_ticket";
export const keyOf = (ticket) => `${ticket.ticketId}.${ticket.secret}`;
function keep(ticket) {
  hold(keyOf(ticket));
  return ticket;
}
export function hold(key) {
  try { sessionStorage.setItem(KEY, key); } catch { /* storage is off: the link still works */ }
}
export function held() {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}
export function readKey(key) {
  const [, id, secret] = /^([\w-]{22})\.([\w-]{22})$/.exec(key ?? "") ?? [];
  return id ? { id, secret } : null;
}
export const seeTicket = ({ id, secret }) => api("GET", `tickets/${id}`, { secret });

/** Checks a ticket every 3 seconds until it settles. Returns a function that stops it. */
export function follow(key, onChange, onProblem) {
  let timer;
  let stopped = false;
  const look = async () => {
    let wait = 3000;
    try {
      const ticket = await seeTicket(key);
      if (stopped) return;
      onChange(ticket);
      // A clear quote can still be taken back while he is on the phone, and it expires.
      if (!ticket.open) wait = ticket.state === "clear" ? 15000 : 0;
    } catch (error) {
      if (stopped) return;
      onProblem(error);
      if (error.code === "not_found") wait = 0;
    }
    if (wait) timer = setTimeout(look, wait);
  };
  look();
  return () => { stopped = true; clearTimeout(timer); };
}
