// Which question comes next (DIALTONE.md, section 2). Every limit on the call is in this file.

import type { Question, QuoteField, Ticket } from "./contract.ts";
import { refuses } from "./words.ts";

const MOST_FOLLOW_UPS = 4;
const MOST_READ_BACKS = 2;
// One repeat in the whole call: see `repeat` below.

type FollowUp = { question: Question; fields: QuoteField[]; required: boolean };

/** In the order they are asked. A quote can be clear without the ones that are not required. */
const FOLLOW_UPS: FollowUp[] = [
  { question: "currency", fields: ["currency"], required: true },
  { question: "basis", fields: ["basis"], required: true },
  { question: "inclusions", fields: ["materials", "fitting", "transport"], required: false },
  { question: "expiry", fields: ["validUntil"], required: true },
];

export type Next = { question: Question; repeat: boolean };

/** Works only from what has been asked and answered, so asking twice gives the same line twice. */
export function decide(ticket: Ticket): Next | "no_price" {
  const { asked, answers, quote } = ticket;
  const times = (question: Question) => asked.filter((a) => a.question === question).length;
  const missing = (fields: QuoteField[]) => fields.some((field) => quote[field] === null);
  const ask = (question: Question): Next => ({ question, repeat: false });
  const repeatUsed = asked.some((a) => a.repeat);

  if (times("good_time") === 0) return ask("good_time");
  // Any way on from here would need a third read-back.
  if (times("read_back") >= MOST_READ_BACKS) return "no_price";

  if (quote.amountMinor === null) {
    if (times("price") === 0) return ask("price");
    return repeatUsed ? "no_price" : { question: "price", repeat: true };
  }

  // A "no" to the read-back that did not say what is wrong.
  const last = asked.at(-1)!;
  const reply = answers.filter((a) => a.turnId === last.turnId);
  if (last.question === "read_back" && reply.every((a) => a.result === "speech") && reply.some((a) => refuses(a.words))) {
    return ask("correction");
  }

  if (times("cover") === 0 && times("read_back") === 0 && missing(["materials", "fitting", "transport"])) return ask("cover");

  const followUps = asked.filter((a) => !a.repeat && FOLLOW_UPS.some((f) => f.question === a.question)).length;
  for (const { question, fields, required } of FOLLOW_UPS) {
    if (!missing(fields)) continue;
    const before = asked.findLast((a) => a.question === question || (question === "expiry" && a.question === "until_when"));
    const about = (from: Ticket["answers"], result: string) => from.some((a) => a.result === result && fields.includes(a.field as QuoteField));
    const since = before ? answers.slice(answers.findLastIndex((a) => a.turnId === before.turnId) + 1) : [];

    if (!before || about(since, "disputed")) {
      if (followUps < MOST_FOLLOW_UPS) return ask(question);
    } else {
      const replies = answers.filter((a) => a.turnId === before.turnId);
      const unclear = !about(replies, "saved");
      if (unclear && !repeatUsed) {
        const declined = question === "expiry" && replies.some((a) => refuses(a.words));
        return { question: declined ? "until_when" : question, repeat: true };
      }
    }
    if (required) return "no_price"; // it cannot be asked again, and the quote cannot be clear without it
  }
  return ask("read_back");
}
