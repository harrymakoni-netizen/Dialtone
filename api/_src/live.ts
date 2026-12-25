// The real thing: real settings, the real database and the real phone provider.

import { makeApp } from "./app.ts";
import { connect } from "./db.ts";
import { provider } from "./provider.ts";
import { readSettings } from "./settings.ts";

export function liveApp(env: Record<string, string | undefined>): (request: Request) => Promise<Response> {
  let app: ReturnType<typeof makeApp> | null = null;
  return async (request) => {
    try {
      const settings = readSettings(env);
      app ??= makeApp({ db: connect(settings.need("DATABASE_URL")), settings, provider: provider(settings) });
    } catch {
      return Response.json({ error: { code: "not_set_up", message: "Dialtone's server is not set up yet." } }, { status: 503 });
    }
    return app(request);
  };
}
