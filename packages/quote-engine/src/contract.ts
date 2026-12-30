// The quote contract (DIALTONE.md, sections 3 and 4). Types only.

export type Inclusion = "included" | "extra" | "not_offered" | null;

export type Evidence = { words: string; turnId: string; at: string };

export type Job = {
  item: string;
  lengthMm: number | null;
  areaMm2: number | null;
  quantity: number;
};

export type Quote = {
  quoteId: string;
  version: number;
  businessSlug: string;
  channel: "phone" | "relayed" | "voice_note" | "simulated";
  job: Job;
  amountMinor: number | null;
  currency: "USD" | "ZWG" | null;
  basis: "whole_job" | "each" | "per_metre" | "per_square_metre" | null;
  materials: Inclusion;
  fitting: Inclusion;
  transport: Inclusion;
  tax: "included" | "excluded" | null;
  conditions: string | null;
  leadTimeDays: number | null;
  validUntil: string | null; // UTC
  subtotalMinor: number | null;
  totalStatus: "complete" | "incomplete";
  evidence: Record<string, Evidence>;
  confirmedAt: string | null;
  replaces: string | null;
};

/** The fields an owner's words can fill. Nothing else can be written from a call. */
export type QuoteField =
  | "amountMinor"
  | "currency"
  | "basis"
  | "materials"
  | "fitting"
  | "transport"
  | "tax"
  | "conditions"
  | "leadTimeDays"
  | "validUntil";

export type TicketState =
  | "requested"
  | "placing"
  | "ringing"
  | "talking"
  | "awaiting_yes"
  | "clear"
  | "no_answer"
  | "no_price"
  | "unknown"
  | "expired"
  | "replaced"
  | "withdrawn"
  | "cancelled";

/** Everything Dialtone can ask during a call (section 2). */
export type Question =
  | "good_time"
  | "price"
  | "cover"
  | "currency" // the four follow-ups start here
  | "basis"
  | "inclusions"
  | "expiry"
  | "until_when" // only if he declines seven days; counts as the repeat
  | "read_back"
  | "correction"; // only after a "no" to a read-back

/** One line the owner has replied to. */
export type Asked = { question: Question; repeat: boolean; turnId: string };

/** One thing the owner said, kept as data. It is never read as an instruction. */
export type Answer = {
  turnId: string;
  field: string | null;
  value: string | number | null;
  words: string;
  at: string;
  /** saved: filled the field. disputed: emptied it. speech: changed nothing. */
  result: "saved" | "disputed" | "speech";
};

export type Ticket = {
  ticketId: string;
  businessName: string;
  state: TicketState;
  /** A draft until the state is "clear". Show buyers visibleQuote(), never this. */
  quote: Quote;
  asked: Asked[];
  answers: Answer[];
};

export type Line = {
  /** null means: say this, then hang up. */
  question: Question | null;
  text: string;
  /** Only on a read-back. Hand it to confirm() with his reply. */
  digest: string | null;
};
