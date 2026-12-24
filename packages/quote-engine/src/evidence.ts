// Checks that the owner's words support a value (DIALTONE.md, section 3, "Evidence rules").
// The voice agent proposes a value. This file finds the few words that back it up, or refuses it.
// Reading too little is safe: the field stays empty. Reading too much is caught by the read-back.

import type { Question, QuoteField } from "./contract.ts";
import { addDays, endOfDay, harareDate, readDates, utc } from "./dates.ts";
import { readNumbers, readPrices } from "./numbers.ts";
import { agrees } from "./words.ts";

export type Heard = {
  /** What he said in this turn, tidied. */
  said: string;
  /** The question he was answering. */
  question: Question;
  /** The fields that question asked about. A plain yes or no can settle only these. */
  asked: QuoteField[];
  at: Date;
};

export type Proof = { value: string | number; words: string };

type Value = string | number | null;

const LONGEST_CONDITION = 140;

/** The first match that is not negated, as in "not per metre". */
function find(said: string, ...patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    for (const match of said.matchAll(new RegExp(pattern.source, pattern.flags.replace("g", "") + "g"))) {
      if (!/\b(?:not|isn't|never)\s+(?:(?:in|for|the|a)\s+)*$|\S\s+no\s+(?:in\s+)?$/i.test(said.slice(0, match.index))) return match[0];
    }
  }
  return null;
}

function amount(value: Value, { said }: Heard): Proof | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return null;
  const price = readPrices(said).find((p) => p.firm && p.values.includes(value));
  return price ? { value, words: said.slice(price.start, price.end) } : null;
}

/** "Dollars" alone proves nothing, and neither does "us" in "give us dollars". */
function currency(value: Value, { said, question }: Heard): Proof | null {
  const afterPrice = readPrices(said).map((p) => /^\s*us\b/i.exec(said.slice(p.end))?.[0].trim()).find(Boolean);
  const asAnswer = /^\W*(?:(?:it's|it is|that's|in|only|just|yes|the)\W+)*(us)\b/i.exec(said)?.[1];
  const usd = find(said, /\bUSD\b/i, /\bU\.?\s?S\.?(?:\s?(?:[Dd]ollars?\b|\$)|(?!\w))/, /(?<!\b(?:give|gives|giving|pay|pays|paying|bring|send|owe|owes) )\bus ?(?:dollars?\b|\$)/i)
    ?? afterPrice ?? (question === "currency" ? asAnswer : null);
  const zig = find(said, /\bzigs?\b/i);
  if (usd && zig) return null; // he named both
  if (value === "USD" && usd) return { value, words: usd };
  if (value === "ZWG" && zig) return { value, words: zig };
  return null;
}

const PER = String.raw`\b(?:per|a|an|each|every|one|by the|by)\s+(?:running\s+|linear\s+)?`;
const BASIS: Record<string, { anywhere: RegExp; asAnswer: RegExp }> = {
  per_square_metre: {
    anywhere: new RegExp(String.raw`${PER}(?:(?:square|sq)\.?\s*(?:met(?:re|er)s?|m)\b|sqm\b|m2\b|m²)|\/\s*(?:sqm|m2|m²)`, "i"),
    asAnswer: /\b(?:square|sq)\.?\s*(?:met(?:re|er)s?|m)\b|\bsqm\b|\bm2\b|m²/i,
  },
  per_metre: {
    anywhere: new RegExp(String.raw`${PER}(?:met(?:re|er)|m)\b(?!²)|\/\s*(?:met(?:re|er)|m)\b(?!²)`, "i"),
    asAnswer: /(?<!\b(?:square|sq)\.?\s*)\bmet(?:re|er)s?\b/i,
  },
  each: {
    anywhere: /\beach\b(?!\s+(?:met(?:re|er)|m\b|square|sq))|\bapiece\b|\ba piece\b|\bper (?!met(?:re|er)|m\b|m2|m²|sq|running|linear|day|hour|week|month|year|job|cent)[a-z]+/i,
    asAnswer: /\beach\b|\bfor one\b|\bone by one\b/i,
  },
  whole_job: {
    anywhere: /\b(?:whole|entire)(?: \w+)?|\b(?:for|per|the|this|complete|full) (?:the )?job\b|\btotal\b|\bfor everything\b|\baltogether\b|\bfor the lot\b|\blump ?sum\b|\bonce[- ]off\b/i,
    asAnswer: /\bjob\b|\beverything\b|\ball of it\b|\bcomplete\b|\bthe lot\b/i,
  },
};

function basis(value: Value, { said, question }: Heard): Proof | null {
  const known = typeof value === "string" && Object.hasOwn(BASIS, value) ? BASIS[value]! : null;
  if (!known) return null;
  // "For the three metres" is a size, so it does not mean "per metre".
  const size = readNumbers(said).some((n) => /^met(?:re|er)s?$/.test(n.unit ?? ""));
  const words = find(said, known.anywhere) ?? (question === "basis" && !size ? find(said, known.asAnswer) : null);
  return words ? { value: value!, words } : null;
}

// Materials, fitting, transport and tax: find the part of the sentence about each one, then what he says of it.

type Topic = "materials" | "fitting" | "transport" | "tax";
type Says = "included" | "extra" | "not_offered";

const TOPICS: Record<Topic, RegExp> = {
  materials:
    /\b(?:materials?|steel|metal|iron|tub(?:e|es|ing)|sheets?|wood|timber|boards?|planks?|cloth|fabric|thread|zips?|buttons?|paint|cement|bricks?|sand|stones?|tiles?|glass|wires?|cables?|pipes?|parts|hinges?|motor|rollers?|ingredients?|food|leather|supplies|grout|glue|nails|screws|rods?|mesh)\b/i,
  fitting: /\b(?:fit|fits|fitted|fittings?|install\w*|mount\w*|erect\w*|assembl\w*|put(?:ting)? (?:it |them )?(?:up|in))\b/i,
  transport: /\b(?:transport\w*|deliver\w*|bring(?:ing)? it|carry(?:ing)?|ferry(?:ing)?|truck|fuel|drop(?:ping)? (?:it )?off)\b/i,
  tax: /\b(?:tax|taxes|taxed|vat|v\.a\.t)\b/i,
};
const EVERYTHING = /\beverything\b|\ball (?:in\b|of (?:it|them|that)\b|three\b|included\b|inclusive\b|covered\b)|\b(?:full|complete|whole) package\b|\bthe lot\b/i;
const NOTHING_EXTRA = /\b(?:not|no|isn't|without) (?:extra|additional|separate)\b(?: (?:charge|cost|fee))?|\bno charge\b|\bfor free\b/gi;
const NOT_INCLUDED = /\b(?:not|isn't|aren't|doesn't|don't|without)\b.*\b(?:includ\w*|with|cover\w*|inside|in the price)\b/i;
// "Not offered" can make a total complete, so it needs him to say he does not do it.
const NOT_OFFERED =
  /\b(?:don't|do not|doesn't|can't|cannot|can not|won't|never) (?:do|offer|provide|fit|install|deliver|transport|have|bring|carry|supply|erect|mount|handle|arrange)\b/i;
const DOUBT = /\b(?:not sure|don't know|do not know|no idea|maybe|perhaps|probably|depends?|depending|might|could be|i think|we'll see|we will see)\b/i;
const EXTRA =
  /\b(?:extra|separate(?:ly)?|on top|additional|exclud\w*|except|without|plus|aside|apart|besides|not|no|isn't|own|your (?:side|problem|responsibility|cost|account)|you (?:buy|bring|supply|provide|pay|get|arrange|find)|(?:buyer|customer|client|he|she|they) (?:buys?|brings?|suppl(?:y|ies)|provides?|pays?|gets?|arranges?)|on (?:you|him|her|them)|on the (?:buyer|customer|client))\b/i;
const INCLUDED = /\b(?:includ(?:ed|es|ing|e|ive)|inclusive|with|inside|cover(?:s|ed|ing)?|free|in the price|yes|yeah|yep|only|just|also|too)\b/i;
const LABOUR_ONLY = /\blabou?r only\b|\b(?:only|just)(?: the| my)? (?:labou?r|workmanship)\b|\bworkmanship only\b/i;

const mentions = (text: string): Topic[] => (Object.keys(TOPICS) as Topic[]).filter((t) => TOPICS[t].test(text));

/** What this part of the sentence says about the things in it. */
function saysOf(text: string): Set<Says> {
  if (DOUBT.test(text)) return new Set();
  const part = text.replace(NOTHING_EXTRA, "included");
  if (NOT_INCLUDED.test(part)) return new Set(["extra"]);
  if (NOT_OFFERED.test(part)) return new Set(["not_offered"]);
  const says = new Set<Says>();
  if (EXTRA.test(part)) says.add("extra");
  if (INCLUDED.test(part)) says.add("included");
  return says;
}

/** What he said about one topic, with the words that say it. Empty if he did not say. */
function coverage(topic: Topic, { said, question, asked }: Heard): { says: Set<Says>; words: string } {
  const nothing = { says: new Set<Says>(), words: "" };
  if (topic === "materials" && LABOUR_ONLY.test(said)) return { says: new Set(["extra"]), words: said.trim() };

  // "With steel and fitting, but transport is extra" -> [["With steel", "fitting"], ["transport is extra"]]
  const groups = said.split(/[,.;:!?]+|\b(?:but|while)\b/i)
    .map((group) => group.split(/\band\b/i).map((part) => part.trim()).filter(Boolean)).filter((group) => group.length > 0);
  const sure = !DOUBT.test(said);
  const aboutCover = sure && (question === "cover" || question === "inclusions");

  for (const [g, group] of groups.entries()) {
    const p = group.findIndex((part) => TOPICS[topic].test(part));
    if (p < 0) continue;
    const own = saysOf(group[p]!);
    if (own.size > 0) return { says: own, words: group[p]! };
    // "Fitting and transport are extra": look along the list, forwards first.
    const inList = [...group.slice(p + 1), ...group.slice(0, p).reverse()].find((part) => saysOf(part).size > 0);
    if (inList) return { says: saysOf(inList), words: group.join(" and ") };
    // "Steel, fitting included": the parts on either side. Naming a thing when asked what is covered also counts.
    const beside = [groups[g + 1]?.[0], groups[g - 1]?.at(-1)].filter((part) => part !== undefined);
    const says = new Set(beside.flatMap((part) => [...saysOf(part)]));
    if (aboutCover) says.add("included");
    return { says, words: group[p]! };
  }

  if (!sure) return nothing;
  const others = mentions(said);
  const all = groups.flat().find((part) => EVERYTHING.test(part));
  if (all && topic !== "tax" && !/\bnot (?:everything|all)\b/i.test(all)) {
    const extra = saysOf(all).has("extra") && mentions(all).length === 0; // "everything is extra", not "everything except transport"
    return { says: new Set([extra ? "extra" : "included"]), words: all };
  }
  if (question === "inclusions" && asked.includes(topic as QuoteField)) {
    // "Yes, but transport is extra" says yes to the rest.
    if (agrees(groups[0]?.join(" ") ?? "")) return { says: new Set(["included"]), words: groups[0]!.join(" and ") };
    // "Materials only" says no to the rest.
    if (others.length > 0) return /\b(?:only|just)\b/i.test(said) ? { says: new Set(["extra"]), words: said.trim() } : nothing;
    // "It's included", "no", "that's separate".
    const says = saysOf(said);
    if (says.size === 1) return { says, words: said.trim() };
  }
  // "With the mukwa": something this list does not know, so it can only be a material.
  const unknown = groups.flat().find((part) => mentions(part).length === 0 && /\b(?:with the|includ\w+|you (?:buy|bring|supply))\s+\w+/i.test(part));
  if (topic === "materials" && unknown) return { says: saysOf(unknown), words: unknown };
  return nothing;
}

function inclusion(topic: Topic, value: Value, heard: Heard): Proof | null {
  const wanted = topic === "tax" ? ({ included: "included", excluded: "extra" } as const)[String(value)] : value;
  const { says, words } = coverage(topic, heard);
  return typeof value === "string" && wanted && says.has(wanted as Says) ? { value, words } : null;
}

/** A condition is kept in his own words, so it must be a piece of what he said. */
function condition(value: Value, { said }: Heard): Proof | null {
  if (typeof value !== "string") return null;
  const flat = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
  const words = value.trim();
  return words.length > 1 && words.length <= LONGEST_CONDITION && flat(said).includes(flat(words)) ? { value: words, words } : null;
}

function leadTime(value: Value, { said }: Heard): Proof | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  for (const spoken of readNumbers(said)) {
    const week = /^weeks?$/.test(spoken.unit ?? "");
    if (!week && !/^days?$/.test(spoken.unit ?? "")) continue;
    if ((spoken.values[0]! / 100) * (week ? 7 : 1) === value) {
      return { value, words: /^.*?\b(?:day|week)s?\b/i.exec(said.slice(spoken.start))?.[0] ?? said };
    }
  }
  const named = value === 0 ? find(said, /\btoday\b|\bsame day\b/i) : value === 1 ? find(said, /\btomorrow\b/i) : null;
  return named ? { value, words: named } : null;
}

/** The value may be a date or his phrase, such as "Friday". Code works out the date either way. */
function expiry(value: Value, { said, question, at }: Heard): Proof | null {
  if (value === null) return null;
  const sevenDays = addDays(harareDate(at), 7);
  const plainYes = question === "expiry" && agrees(said);
  const spoken = plainYes ? [{ date: sevenDays, words: said.trim() }] : readDates(said, at);
  const phrase = typeof value === "number" ? `${value} days` : value;
  const wanted = plainYes && agrees(phrase) ? [sevenDays] : readDates(phrase, at).map((d) => d.date);
  const match = spoken.find((d) => wanted.includes(d.date) && endOfDay(d.date) > utc(at));
  return match ? { value: endOfDay(match.date), words: match.words } : null;
}

/** The words that support this value, or null. Null means the field must stay as it is. */
export function proofFor(field: QuoteField, value: Value, heard: Heard): Proof | null {
  switch (field) {
    case "amountMinor": return amount(value, heard);
    case "currency": return currency(value, heard);
    case "basis": return basis(value, heard);
    case "materials":
    case "fitting":
    case "transport":
    case "tax": return inclusion(field, value, heard);
    case "conditions": return condition(value, heard);
    case "leadTimeDays": return leadTime(value, heard);
    case "validUntil": return expiry(value, heard);
  }
}
