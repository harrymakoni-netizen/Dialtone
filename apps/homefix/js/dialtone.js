// How this site asks Dialtone without the chat. It opens the same Dialtone window as the agents do,
// through the bridge page that Dialtone publishes. scripts/set-sites.mjs changes the address.

export const DIALTONE = "https://ask-dialtone.vercel.app";
const PROTOCOL = "nsdeploy-actions-v1";

/** Opens Dialtone's window. Call it inside a click. Resolves with the ticket key, or null if the visitor cancels. */
export function askDialtone(request) {
  const popup = window.open(`${DIALTONE}/bridge/action-bridge.html`, "_blank", "popup,width=640,height=760");
  if (!popup) return Promise.reject(new Error("Allow pop-up windows for this page, then try again."));
  return new Promise((resolve, reject) => {
    let port = null;
    const finish = (done, value) => {
      clearInterval(watch);
      removeEventListener("message", ready);
      port?.close();
      done(value);
      popup.close();
    };
    const ready = (event) => {
      if (event.source !== popup || event.origin !== DIALTONE || event.data?.protocol !== PROTOCOL || event.data.type !== "ready" || port) return;
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = ({ data }) => {
        if (!data.ok) finish(reject, new Error(data.error));
        else if (data.value.ok) finish(resolve, data.value.sly_data.dialtone_ticket);
        else if (/cancelled/.test(data.value.reason)) finish(resolve, null);
        else finish(reject, new Error(data.value.reason));
      };
      popup.postMessage({ protocol: PROTOCOL, type: "connect" }, DIALTONE, [channel.port2]);
      port.postMessage({ id: 1, type: "execute", name: "open_call_window", args: request, requestId: crypto.randomUUID() });
    };
    const watch = setInterval(() => { if (popup.closed) finish(resolve, null); }, 500);
    addEventListener("message", ready);
  });
}

/** The ticket, with the secret in a header. Null for a key that is not one. */
export async function readTicket(key) {
  const [, id, secret] = /^([\w-]{22})\.([\w-]{22})$/.exec(key) ?? [];
  if (!id) return null;
  const response = await fetch(`${DIALTONE}/api/tickets/${id}`, { headers: { authorization: `Bearer ${secret}` } });
  if (!response.ok) throw new Error(response.status === 404 ? "Dialtone no longer has this request." : "Dialtone did not answer. Trying again.");
  return response.json();
}
export async function findWelder() {
  const response = await fetch(`${DIALTONE}/api/businesses`);
  const { businesses } = await response.json();
  return businesses.find((b) => /weld/i.test(b.trade)) ?? null;
}
