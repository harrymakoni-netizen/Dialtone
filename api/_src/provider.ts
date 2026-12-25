// The only file that knows about Twilio and ElevenLabs. Nothing else can make a phone ring.
//
// How a call works: ElevenLabs gives us the instructions that connect a call to its voice agent (no phone
// rings yet), then Twilio dials once with them. During the call ElevenLabs sends us the owner's words and
// speaks the exact line we send back. No AI model chooses what is said.

import { createHmac } from "node:crypto";
import { Refusal } from "./http.ts";
import { same } from "./secrets.ts";
import type { Settings } from "./settings.ts";

export type Dial = { ticketId: string; phone: string; opening: string };
/** "unclear" covers every reply that is not a definite yes. We never dial again after either. */
export type DialResult = { placed: true; callId: string } | { placed: false };

export type CallUpdate = {
  ticketId: string;
  callId: string;
  kind: "ringing" | "answered" | "ended" | "not_answered" | "failed" | "other";
  seconds: number | null;
};

export type Provider = {
  dial: (call: Dial) => Promise<DialResult>;
  /** Checks the signature and reads a call update. Throws a Refusal if it is not from Twilio. */
  readUpdate: (request: Request, body: string) => CallUpdate;
};

export const CALL_SECONDS = 180;
const RING_SECONDS = 25;
const WAIT_MS = 10_000;
const STATUS_PATH = "/api/voice/status";

const KINDS: Record<string, CallUpdate["kind"]> = {
  ringing: "ringing", "in-progress": "answered", completed: "ended",
  busy: "not_answered", "no-answer": "not_answered", canceled: "not_answered", failed: "failed",
};

export const isPhone = (phone: string): boolean => /^\+[1-9]\d{7,14}$/.test(phone);

export function provider(settings: Settings, send: typeof fetch = fetch): Provider {
  const { need, publicUrl } = settings;
  return {
    async dial({ ticketId, phone, opening }) {
      // The last check before anything leaves this server.
      if (!settings.liveCalls) throw new Refusal(503, "calls_off", "Live calls are switched off.");
      if (!isPhone(phone)) return { placed: false };
      const [account, token, from] = [need("TWILIO_ACCOUNT_SID"), need("TWILIO_AUTH_TOKEN"), need("TWILIO_FROM_NUMBER")];
      try {
        const connect = await send("https://api.elevenlabs.io/v1/convai/twilio/register-call", {
          method: "POST",
          headers: { "content-type": "application/json", "xi-api-key": need("ELEVENLABS_API_KEY") },
          body: JSON.stringify({
            agent_id: need("ELEVENLABS_AGENT_ID"), from_number: from, to_number: phone, direction: "outbound",
            // "secret__" keeps a value out of what the voice service shows a model.
            conversation_initiation_client_data: { dynamic_variables: { opening, secret__ticket: ticketId } },
          }),
          signal: AbortSignal.timeout(WAIT_MS),
        });
        const twiml = connect.ok ? await connect.text() : "";
        if (!twiml.includes("<Response")) return { placed: false };

        const form = new URLSearchParams({
          To: phone, From: from, Twiml: twiml,
          Timeout: String(RING_SECONDS), TimeLimit: String(CALL_SECONDS), Record: "false",
          StatusCallback: `${publicUrl}${STATUS_PATH}?ticket=${ticketId}`, StatusCallbackMethod: "POST",
        });
        for (const wanted of ["initiated", "ringing", "answered", "completed"]) form.append("StatusCallbackEvent", wanted);
        const call = await send(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Calls.json`, {
          method: "POST",
          headers: { authorization: `Basic ${Buffer.from(`${account}:${token}`).toString("base64")}` },
          body: form,
          signal: AbortSignal.timeout(WAIT_MS),
        });
        const reply = call.ok ? await call.json() as { sid?: unknown } : {};
        return typeof reply.sid === "string" ? { placed: true, callId: reply.sid } : { placed: false };
      } catch {
        // A timeout can mean the phone is already ringing. The error can hold the number, so it is not logged.
        return { placed: false };
      }
    },

    readUpdate(request, body) {
      const ticketId = new URL(request.url).searchParams.get("ticket") ?? "";
      const form = [...new URLSearchParams(body)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      // Twilio signs the public address and every field, in order of name.
      const signed = `${publicUrl}${STATUS_PATH}?ticket=${ticketId}${form.map(([name, value]) => name + value).join("")}`;
      const expected = createHmac("sha1", need("TWILIO_AUTH_TOKEN")).update(signed).digest("base64");
      if (!same(request.headers.get("x-twilio-signature") ?? "", expected)) {
        throw new Refusal(403, "bad_signature", "That update is not signed by the phone provider.");
      }
      const field = Object.fromEntries(form);
      return {
        ticketId, callId: field.CallSid ?? "", kind: KINDS[field.CallStatus ?? ""] ?? "other",
        seconds: /^\d+$/.test(field.CallDuration ?? "") ? Number(field.CallDuration) : null,
      };
    },
  };
}

// ---- During the call -------------------------------------------------------------------------------------

/** What the owner said in one turn, and the line he had just been told. */
export type Turn = { before: string; words: string };

/** Reads the conversation from ElevenLabs' custom LLM request, which has the OpenAI chat format. */
export function readConversation(request: Request, body: Record<string, unknown>): { ticketId: string; turns: Turn[]; canHangUp: boolean } {
  const turns: Turn[] = [];
  let spoken = "";
  let open = false;
  for (const message of Array.isArray(body.messages) ? body.messages as { role?: unknown; content?: unknown }[] : []) {
    const words = contentOf(message?.content);
    if (message?.role === "assistant") {
      if (words) { spoken = open ? words : `${spoken} ${words}`.trim(); open = false; }
    } else if (message?.role === "user" && /[\p{L}\p{N}]/u.test(words)) { // silence arrives as "..."
      const last = turns.at(-1);
      if (open && last) last.words += ` ${words}`;
      else turns.push({ before: spoken, words });
      open = true;
    }
  }
  const tools = Array.isArray(body.tools) ? body.tools as { function?: { name?: unknown } }[] : [];
  return { ticketId: request.headers.get("x-dialtone-ticket") ?? "", turns, canHangUp: tools.some((tool) => tool?.function?.name === "end_call") };
}

const contentOf = (content: unknown): string =>
  typeof content === "string" ? content.trim()
    : Array.isArray(content) ? content.map((part: { text?: unknown }) => (typeof part?.text === "string" ? part.text : "")).join(" ").trim() : "";

/** The line to speak, as the event stream that ElevenLabs expects. */
export function speak(line: string, hangUp: boolean, now: Date): Response {
  const event = (delta: object, finish: string | null) => `data: ${JSON.stringify({
    id: "chatcmpl-dialtone", object: "chat.completion.chunk", created: Math.floor(now.getTime() / 1000), model: "dialtone",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;
  const call = { index: 0, id: "end", type: "function", function: { name: "end_call", arguments: JSON.stringify({ reason: "The call is finished." }) } };
  const stream = event({ role: "assistant", content: line }, null)
    + (hangUp ? event({ tool_calls: [call] }, null) : "")
    + event({}, hangUp ? "tool_calls" : "stop") + "data: [DONE]\n\n";
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" } });
}

/** The voice agent's settings, for scripts/voice-setup.ts. It speaks our lines and keeps as little as it can. */
export const voiceAgent = (publicUrl: string, secretId: string) => ({
  name: "Dialtone",
  conversation_config: {
    asr: { user_input_audio_format: "ulaw_8000" },
    tts: { agent_output_audio_format: "ulaw_8000" },
    // Wait for him to finish, and never answer half a sentence early.
    turn: { turn_eagerness: "patient", speculative_turn: false, silence_end_call_timeout: 25, transcribe_on_disabled_interruptions: true },
    // "interruption" is left out, so that he hears each read-back to the end.
    conversation: { max_duration_seconds: CALL_SECONDS, client_events: ["audio"] },
    agent: {
      first_message: "{{opening}}",
      language: "en",
      prompt: {
        prompt: "",
        llm: "custom-llm",
        custom_llm: {
          url: `${publicUrl}/api/voice/answer`, model_id: "dialtone", api_type: "chat_completions",
          api_key: { secret_id: secretId }, request_headers: { "x-dialtone-ticket": { variable_name: "secret__ticket" } },
        },
        // Without this, an AI model would take over the call if our server were slow.
        backup_llm_config: { preference: "disabled" },
        built_in_tools: { end_call: { type: "system", name: "end_call", params: { system_tool_type: "end_call" } } },
      },
    },
  },
  platform_settings: {
    auth: { enable_auth: true },
    privacy: { record_voice: false, retention_days: 0, delete_transcript_and_pii: true, delete_audio: true },
  },
});
