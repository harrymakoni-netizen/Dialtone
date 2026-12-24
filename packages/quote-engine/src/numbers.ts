// Finds numbers in speech, as digits or words, and works out which ones are a firm price.
// Amounts are whole hundredths, so no money ever passes through a fraction.

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, k: 1000, million: 1_000_000 };
const MONEY = /^(?:us|usd|dollars?|bucks|zig|\$)$/;

// A number followed by one of these is a size, a time or a count, not a price.
const UNIT =
  /^(?:met(?:re|er)s?|m|mm|cm|km|centimet(?:re|er)s?|millimet(?:re|er)s?|inch(?:es)?|foot|feet|ft|square|sq|sqm|days?|weeks?|months?|years?|hours?|minutes?|people|persons?|guests?|pieces?|percent|%|st|nd|rd|th|am|pm)$/;
const MONTH = /^(?:january|february|march|april|may|june|july|august|september|october|november|december)$/;

type Token = { text: string; start: number; end: number };

const tokenise = (said: string): Token[] =>
  [...said.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?|[a-z]+(?:'[a-z]+)?|\S/gi)].map((m) => ({
    text: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length,
  }));

/** "1,200.5" -> 120050. More than two decimals is not money, so null. */
const digits = (text: string): number | null => {
  const [whole = "", part = ""] = text.replaceAll(",", "").split(".");
  return part.length > 2 ? null : Number(whole) * 100 + Number(part.padEnd(2, "0"));
};

export type Spoken = {
  /** Every reading in hundredths. "Two fifty" can be 250 or 2.50. */
  values: number[];
  start: number;
  end: number;
  /** The word after it when that word is a unit, such as "days". */
  unit: string | null;
};

/** Reads one number starting at token i, such as "two hundred and fifty" or "1.5 thousand". */
function readOne(tokens: Token[], i: number): { value: number; next: number } | null {
  let total = 0;
  let current: number | null = null;
  let last: "start" | "ones" | "tens" | "digits" | "scale" | "half" = "start";
  let at = i;
  const word = (offset = 0): string => tokens[at + offset]?.text ?? "";
  const startsNumber = (text: string): boolean => /^\d/.test(text) || ONES.includes(text) || TENS.indexOf(text) > 1;

  for (;;) {
    const text = word();
    const one = ONES.indexOf(text);
    const ten = TENS.indexOf(text);
    if (/^\d/.test(text) && (last === "start" || last === "scale")) {
      const value = digits(text);
      if (value === null) return null;
      current = (current ?? 0) + value;
      last = "digits";
    } else if (one >= 0 && (last === "start" || last === "scale" || (last === "tens" && one > 0 && one < 10))) {
      current = (current ?? 0) + one * 100;
      last = "ones";
    } else if (ten > 1 && (last === "start" || last === "scale")) {
      current = (current ?? 0) + ten * 1000;
      last = "tens";
    } else if (text in SCALES && !(text === "k" && last !== "digits")) {
      const scale = SCALES[text]!;
      if (scale === 100) current = (current || 100) * 100;
      else [total, current] = [total + (current || 100) * scale, 0];
      last = "scale";
    } else if (text === "a" && last === "start" && word(1) in SCALES && word(1) !== "k") {
      // "a hundred"
    } else if (text === "-" && last === "tens" && ONES.indexOf(word(1)) > 0 && ONES.indexOf(word(1)) < 10) {
      // "eighty-five"
    } else if (text === "and" && last === "scale" && startsNumber(word(1))) {
      // "two hundred and fifty"
    } else if (text === "and" && current !== null && word(1) === "a" && word(2) === "half") {
      current += 50;
      last = "half";
      at += 2;
    } else if (text === "point" && current !== null && ONES.indexOf(word(1)) >= 0 && ONES.indexOf(word(1)) < 10) {
      current += ONES.indexOf(word(1)) * 10;
      at += 1;
      if (ONES.indexOf(word(1)) >= 0 && ONES.indexOf(word(1)) < 10) {
        current += ONES.indexOf(word(1));
        at += 1;
      }
      last = "half";
    } else break;
    at++;
  }
  return current === null ? null : { value: total + current, next: at };
}

export function readNumbers(said: string): Spoken[] {
  const tokens = tokenise(said);
  const found: (Spoken & { from: number; to: number })[] = [];
  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i]!;
    const before = tokens[i - 1];
    const one = readOne(tokens, i);
    // The 2 in "m2" is part of the unit.
    if (!one || (before && before.end === token.start && /^(?:m|mm|cm|km)$/.test(before.text))) { i++; continue; }
    found.push({ values: [one.value], start: token.start, end: tokens[one.next - 1]!.end, unit: null, from: i, to: one.next });
    i = one.next;
  }

  // Join prices said in two parts: "two fifty", "eighty dollars fifty", "eighty dollars and fifty cents".
  for (let i = 0; i < found.length; i++) {
    const a = found[i]!;
    const b = found[i + 1];
    const cents = (n: { to: number }) => /^cents?$/.test(tokens[n.to]?.text ?? "");
    if (b && a.values.length === 1 && a.values[0]! % 100 === 0 && b.values[0]! < 10_000 && b.values[0]! % 100 === 0) {
      const between = tokens.slice(a.to, b.from).map((t) => t.text);
      const joined = between.length === 0;
      const money = between.length > 0 && between.every((t) => MONEY.test(t) || (t === "and" && cents(b)));
      if ((joined || money) && !UNIT.test(tokens[b.to]?.text ?? "")) {
        const [whole, part] = [a.values[0]!, b.values[0]! / 100];
        a.values = [whole + part];
        if (joined && whole < 2000 && !cents(b)) a.values.push(whole * 100 + part * 100);
        [a.end, a.to] = cents(b) ? [tokens[b.to]!.end, b.to + 1] : [b.end, b.to];
        found.splice(i + 1, 1);
        continue;
      }
    }
    if (cents(a)) [a.values, a.end] = [[a.values[0]! / 100], tokens[a.to]!.end];
  }

  return found.map(({ values, start, end, to }) => {
    const next = tokens[to]?.text === "-" ? to + 1 : to;
    const after = tokens[next]?.text ?? "";
    const isUnit = UNIT.test(after)
      || (MONTH.test(after) && values[0]! <= 3100) // "15 May", but not "eighty may change"
      || (/^(?:x|by)$/.test(after) && readOne(tokens, next + 1) !== null); // "3 by 2", but not "eighty by Friday"
    return { values, start, end, unit: isUnit ? after : null };
  });
}

const CURRENCY = String.raw`(?:us\s?\$|usd?|dollars?|bucks|zig|\$)`;
const SOFT_BEFORE = new RegExp(
  String.raw`(?:\b(?:about|around|roughly|approximately|approx|maybe|perhaps|probably|something like|almost|nearly|over|under|above|below|more than|less than|at least|at most|from|starting at|up to|minimum(?: of)?|maximum(?: of)?|plus minus|plus or minus|between)|[~±])\s*${CURRENCY}?\s*$`, "i");
const SOFT_AFTER = new RegExp(
  String.raw`^\s*(?:${CURRENCY}\s*)*(?:-?\s?ish\b|or so\b|upwards?\b|going up\b|and (?:up|above|more)\b|or (?:more|less|thereabouts)\b|something\b|minimum\b|plus\s*(?:[.,;!?]|$))`, "i");
// "Eighty to ninety", "eighty or a hundred", "80-90", "eighty, ninety".
const RANGE = new RegExp(String.raw`^(?:[\s,.\-–—/…]|\b(?:${CURRENCY}|and|to|or|maybe|perhaps|even|up)\b|\$)*$`, "i");
// "Eighty... no, ninety", "eighty, sorry, I mean ninety".
const CORRECTION = new RegExp(
  String.raw`\b(?:no|sorry|wait|actually|rather|correction|i mean|make (?:it|that))\b(?:[\s,.;:!?…\-–—]|\b(?:no|sorry|wait|actually|rather|i mean|make (?:it|that)|it's|its|it is|let me say|let's say|say|uh|um|er|ah|oh|${CURRENCY})\b|\$)*$`, "i");

export type Price = Spoken & { firm: boolean };

/** Every price he said. A range or an estimate is not firm. A price he took back is dropped. */
export function readPrices(said: string): Price[] {
  let prices = readNumbers(said).filter((n) => n.unit === null).map((n) => ({ ...n, firm: true }));
  const gap = (i: number) => said.slice(prices[i - 1]!.end, prices[i]!.start);
  for (let i = prices.length - 1; i > 0; i--) {
    if (CORRECTION.test(gap(i))) { prices = prices.slice(i); break; }
  }
  prices.forEach((price, i) => {
    if (SOFT_BEFORE.test(said.slice(0, price.start)) || SOFT_AFTER.test(said.slice(price.end))) price.firm = false;
    const before = prices[i - 1];
    if (before && RANGE.test(gap(i)) && !before.values.some((v) => price.values.includes(v))) before.firm = price.firm = false;
  });
  return prices;
}

/** He named a price, but not one price. */
export const isRange = (said: string): boolean => {
  const prices = readPrices(said);
  return prices.length > 0 && !prices.some((price) => price.firm);
};
