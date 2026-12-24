# @dialtone/quote-engine

Decides what Dialtone says next on a price call, and when a spoken price counts as a clear quote.
Pure functions: no network, no AI, no database, no clock. The rules are in `DIALTONE.md`, sections 2 to 4.

```ts
import { applyAnswer, buildReadBack, confirm, createTicket, moveTo, nextLine } from "@dialtone/quote-engine";

let ticket = createTicket(job, details);                 // "requested"
ticket = moveTo(moveTo(ticket, "placing"), "ringing");   // from the phone provider
nextLine(ticket);                                        // { question, text, digest }

// For each thing the owner says. The voice agent proposes a field and a value; the engine checks them against his words.
ticket = applyAnswer(ticket, "amountMinor", 8000, "Eighty", "t2", new Date());

// When nextLine(ticket).question is "read_back":
const { digest } = buildReadBack(ticket)!;
ticket = confirm(ticket, digest, "Yes", "t9", new Date()); // the only way to "clear"
```

- `words` must be the owner's own words from the transcript, not the voice agent's version of them.
- One turn has one `turnId`. If a sentence fills several fields, call `applyAnswer` once for each.
- Show a buyer only what `visibleQuote(ticket, now)` returns. If it is null, show no price.
- If a ticket becomes `withdrawn`, he said "stop calling me": withdraw the business too.
- `ticket.answers` and `quote.evidence` hold the owner's words. Keep them private and delete them after 30 days.
- `@dialtone/quote-engine/receipt` signs a clear quote and checks a signed one.

```
npm install
npm test        # needs Node 22.18 or later
npm run check   # types
npm run build   # writes dist/
```
