// Settings, read once from the environment. Nothing here is ever logged or sent to a page.

import { Refusal } from "./http.ts";

type Env = Record<string, string | undefined>;

export type Settings = ReturnType<typeof readSettings>;

export function readSettings(env: Env) {
  const need = (name: string): string => {
    const value = env[name];
    if (!value) throw new Refusal(503, "not_set_up", `This server is missing the setting ${name}.`);
    return value;
  };
  return {
    /** Only the exact word "true" turns calling on. */
    liveCalls: env.LIVE_CALLS === "true",
    publicUrl: new URL(env.PUBLIC_URL ?? "http://localhost:8080").origin,
    partners: (env.PARTNER_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean),
    need,
  };
}
