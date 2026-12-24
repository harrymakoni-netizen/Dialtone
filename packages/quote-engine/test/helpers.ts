import { applyAnswer, confirm, createTicket, moveTo, nextLine } from "../src/index.ts";
import type { Job, Line, Question, QuoteField, Ticket } from "../src/index.ts";

// Everything here is invented. No phone number appears anywhere in this package.
export const gate: Job = { item: "Sliding gate", lengthMm: 3000, areaMm2: null, quantity: 1 };

export const details = {
  ticketId: "demo_ticket_001",
  quoteId: "demo_quote_001",
  businessSlug: "demo-welding-mbare",
  businessName: "Demo Welding",
  channel: "simulated",
} as const;

/** Freezes a ticket all the way down, so a function that changes its input fails the test. */
export function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

type Fields = Partial<Record<QuoteField | "goodTime", string | number | null>>;

/** Plays one call. Each say() is one thing the owner says, with what the voice agent made of it. */
export class Call {
  ticket: Ticket;
  now = new Date("2027-01-10T09:00:00Z"); // 11:00 in Harare
  turn = 0;
  heard: Line[] = [];

  constructor(job: Job = gate) {
    this.ticket = freeze(createTicket(job, details));
    this.ticket = freeze(moveTo(this.ticket, "placing"));
    this.ticket = freeze(moveTo(this.ticket, "ringing"));
  }

  /** What Dialtone says next. */
  get line(): Line {
    const line = nextLine(this.ticket);
    if (!line) throw new Error("Nothing left to say");
    return line;
  }

  /** Every question put to him so far, in order. */
  get questions(): (Question | null)[] {
    return this.heard.map((line) => line.question);
  }

  say(words: string, fields: Fields = {}): this {
    const line = this.line;
    const turnId = `t${++this.turn}`;
    this.heard.push(line);
    this.now = new Date(this.now.getTime() + 5_000);
    const entries = Object.entries(fields);
    if (entries.length === 0 && line.digest) {
      this.ticket = freeze(confirm(this.ticket, line.digest, words, turnId, this.now));
    } else if (entries.length === 0) {
      this.ticket = freeze(applyAnswer(this.ticket, null, null, words, turnId, this.now));
    }
    for (const [field, value] of entries) {
      this.ticket = freeze(applyAnswer(this.ticket, field, value ?? null, words, turnId, this.now));
    }
    return this;
  }
}

/** A call where he has picked up and said it is a good time. */
export const answered = (job?: Job) => new Call(job).say("Yes, go ahead");

/** A call that has just reached the read-back, with all four follow-ups asked on the way. */
export const atReadBack = (job?: Job) =>
  answered(job)
    .say("Eighty", { amountMinor: 8000 })
    .say("Just the gate")
    .say("US dollars", { currency: "USD" })
    .say("Per metre", { basis: "per_metre" })
    .say("Materials yes, fitting and transport are extra", { materials: "included", fitting: "extra", transport: "extra" })
    .say("Yes", { validUntil: "seven days" });
