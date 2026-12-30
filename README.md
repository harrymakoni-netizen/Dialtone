# Dialtone

Dialtone lets AI agents ask for a price from a business that has a phone but no website.

A visitor asks. The owner's phone rings. Dialtone finds out what the price means, reads the whole quote back, and shows it only after the owner says yes. If anything is missing, it says so.

It is an entry for the Open Agentic Web Challenge.

> **Where it stands.** The code and both websites run locally, and simulated calls work from start to finish. No real phone has been rung yet, and there are no study results.

## Try it

You need Node 22 or later.

```sh
npm ci
npm run dev
```

- Dialtone: <http://127.0.0.1:8080>
- HomeFix Planner, a demo partner site: <http://localhost:8081>

Open **Play the owner** and answer a price question yourself. It needs no phone and no AI key. Live calls are always off in this mode.

## How it works

- **Code decides, AI talks.** The quote engine in `packages/quote-engine` picks every question and reads every answer. Only it can mark a quote clear, and only after a yes to the full read-back. No AI writes the prices or the owner's lines.
- **A call is one careful act.** It needs a click in Dialtone's own window, a listed owner who agreed, calling hours, and free limits. The database notes the call before dialling, and nobody is rung again after an unclear result.
- **The agents run in the page**, on the visitor's own AI key, which never reaches our server.
- **Calls made by a person** use the same engine too. Someone on the team rings a real owner, reads out each line and types the exact answers. These quotes are always marked as made by a person.
- **Play mode** uses the same engine and has no code path to a phone.

| Folder | What is in it |
| --- | --- |
| `packages/quote-engine` | The rules for a clear quote, and receipts anyone can check |
| `api` | The server: tickets, limits, consent, and one file for the phone and voice companies |
| `apps/dialtone` | The main site, its agents and its call window |
| `apps/homefix` | The demo partner site, and its agent |
| `docs/connect-a-site.md` | How to connect your own site |
| `study` | The plan for the real-owner study |

## Checks

```sh
npm run check          # types
npm test               # engine, server and both sites
npm run test:browser   # both sites in a real browser (needs Playwright)
```

`apps/*/runtime` is the official Agentic Web runtime, copied unchanged. After you change a `.hocon` file, run the official build with `SKILL_DIR=<agentic-web>/skills/agentify-website npm run build:sites`.

## Put it online

1. Make a Neon database and connect it to the Dialtone project on Vercel, so that `DATABASE_URL` is set. Each live build creates any missing tables, and the demo businesses.
2. Make two Vercel projects from this repository. Dialtone uses the top folder, and HomeFix uses `apps/homefix`.
3. Run `npm run set-sites -- <Dialtone's address> <HomeFix's address>`, and then the official build.
4. Add the settings named in `.env.example`. Leave `LIVE_CALLS` as `false` until you are ready for a phone to ring.

## Licence

MIT. The runtime keeps its own licence, in `apps/*/runtime/LICENSE.txt`.
