// Reads "seven days", "until Friday", "month end" and dates, on the Harare calendar.
// Harare is two hours ahead of UTC all year.

import { readNumbers } from "./numbers.ts";

const DAY_MS = 86_400_000;
const HARARE_MS = 2 * 3_600_000;

/** UTC to the second, as the contract stores it. */
export const utc = (at: Date): string => at.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The calendar date in Harare, as YYYY-MM-DD. */
export const harareDate = (at: Date): string => new Date(at.getTime() + HARARE_MS).toISOString().slice(0, 10);

/** The last second of that day in Harare, in UTC. */
export const endOfDay = (date: string): string => `${date}T21:59:59Z`;

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The date, or null if the calendar has no such day. */
function realDate(year: number, month: number, day: number): string | null {
  const text = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const time = Date.parse(text);
  return Number.isNaN(time) || addDays(text, 0) !== text ? null : text;
}

const lastDayOf = (year: number, month: number): string => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

// The days of a month in words: "fifteen" and "fifteenth", up to "thirty first".
const CARDINALS = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth".split(" ");
const upTo31 = (names: string[], twenty: string, thirty: string): string[] =>
  [...names, twenty, ...names.slice(0, 9).map((n) => `twenty ${n}`), thirty, `thirty ${names[0]}`];
const CARDINAL_DAYS = upTo31(CARDINALS, "twenty", "thirty");
const ORDINAL_DAYS = upTo31(ORDINALS, "twentieth", "thirtieth");
const oneOf = (names: string[]): string =>
  [...names].sort((a, b) => b.length - a.length).join("|").replaceAll(" ", "[ -]");

function dayNumber(text: string): number {
  if (/^\d/.test(text)) return parseInt(text, 10);
  const name = text.toLowerCase().replace("-", " ");
  return Math.max(CARDINAL_DAYS.indexOf(name), ORDINAL_DAYS.indexOf(name)) + 1;
}

const MONTH = oneOf(MONTHS);
const DAY = `\\d{1,2}(?:st|nd|rd|th)?|${oneOf([...CARDINAL_DAYS, ...ORDINAL_DAYS])}`;

export type SpokenDate = { date: string; words: string };

/** Every date his words could mean, earliest first. */
export function readDates(said: string, at: Date): SpokenDate[] {
  const today = harareDate(at);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const weekday = new Date(Date.parse(today)).getUTCDay();
  const found: SpokenDate[] = [];
  let rest = said;

  // Longer phrases come first, and matched words are blanked so nothing is read twice.
  const read = (pattern: string, dates: (m: string[]) => (string | null)[]) => {
    rest = rest.replace(new RegExp(pattern, "gi"), (...args) => {
      const groups = args.slice(0, args.findIndex((a) => typeof a === "number")) as string[];
      for (const date of dates(groups)) if (date) found.push({ date, words: groups[0]!.trim() });
      return " ".repeat(groups[0]!.length);
    });
  };
  const monthNumber = (name: string) => MONTHS.findIndex((m) => m.toLowerCase() === name.toLowerCase()) + 1;
  const thisYearOrNext = (make: (y: number) => string | null) => {
    const date = make(year);
    return date !== null && date < today ? make(year + 1) : date;
  };
  const comingWeekday = (name: string) =>
    (WEEKDAYS.findIndex((d) => d.toLowerCase() === name.toLowerCase()) - weekday + 7) % 7 || 7;

  read(String.raw`\b(\d{4})-(\d\d)-(\d\d)\b`, ([, y, m, d]) => [realDate(Number(y), Number(m), Number(d))]);
  read(String.raw`\b(\d{1,2})/(\d{1,2})/(\d{4})\b`, ([, d, m, y]) => [realDate(Number(y), Number(m), Number(d))]);
  read(String.raw`\bend of (${MONTH})\b`, ([, m]) => [thisYearOrNext((y) => lastDayOf(y, monthNumber(m!)))]);
  read(String.raw`\b(?:the )?(${DAY})(?: of)? (${MONTH})\b`, ([, d, m]) => [
    thisYearOrNext((y) => realDate(y, monthNumber(m!), dayNumber(d!)))]);
  read(String.raw`\b(${MONTH}) (?:the )?(${DAY})\b`, ([, m, d]) => [
    thisYearOrNext((y) => realDate(y, monthNumber(m!), dayNumber(d!)))]);
  read(String.raw`\bthe (?:\d{1,2}(?:st|nd|rd|th)|${oneOf(ORDINAL_DAYS)})\b`, ([words]) => {
    const day = dayNumber(words!.slice(4));
    const date = realDate(year, month, day);
    return [date && date >= today ? date : realDate(month === 12 ? year + 1 : year, (month % 12) + 1, day)];
  });

  read(String.raw`\bday after tomorrow\b`, () => [addDays(today, 2)]);
  read(String.raw`\btomorrow\b`, () => [addDays(today, 1)]);
  read(String.raw`\btoday\b`, () => [today]);
  read(String.raw`\b(?:end of (?:the |this )?month|month[ -]?end|this month)\b`, () => [lastDayOf(year, month)]);
  read(String.raw`\b(?:end of (?:the |this )?year|year[ -]?end)\b`, () => [`${year}-12-31`]);
  const names = oneOf(WEEKDAYS);
  read(String.raw`\bnext week (?:on )?(${names})\b|\b(${names}) next week\b`, ([, a, b]) => {
    const monday = addDays(today, 7 - ((weekday + 6) % 7)); // weeks start on Monday
    return [addDays(monday, (WEEKDAYS.findIndex((d) => d.toLowerCase() === (a ?? b)!.toLowerCase()) + 6) % 7)];
  });
  read(String.raw`\bnext (${names})\b`, ([, d]) => [addDays(today, comingWeekday(d!)), addDays(today, comingWeekday(d!) + 7)]);
  read(String.raw`\b(?:end of (?:the |this )?week|(?:the |this )?weekend|this week)\b`, () =>
    ["Friday", "Saturday", "Sunday"].map((d) => addDays(today, comingWeekday(d))));
  read(String.raw`\b(?:this |coming )?(${names})\b`, ([, d]) => [addDays(today, comingWeekday(d!))]);
  read(String.raw`\bnext week\b`, () => [addDays(today, 7)]);

  // "Seven days", "2 weeks", "a month".
  const monthsOn = (count: number) => {
    const index = month - 1 + count;
    const [y, m] = [year + Math.floor(index / 12), (index % 12) + 1];
    return realDate(y, m, Number(today.slice(8))) ?? lastDayOf(y, m);
  };
  const later = (count: number, unit: string): string =>
    unit === "month" ? monthsOn(count) : addDays(today, count * (unit === "week" ? 7 : 1));
  read(String.raw`(?<!\b(?:every|each|twice|per) )\ba (day|week|month|fortnight)\b`, ([, unit]) => [
    unit!.toLowerCase() === "fortnight" ? addDays(today, 14) : later(1, unit!.toLowerCase())]);
  for (const spoken of readNumbers(rest)) {
    const unit = /^(day|week|month)s?$/.exec(spoken.unit ?? "")?.[1];
    const count = spoken.values[0]! / 100;
    if (!unit || !Number.isInteger(count) || count > 3650) continue;
    const words = rest.slice(spoken.start).match(/^.*?\b(?:day|week|month)s?\b/i)?.[0] ?? "";
    found.push({ date: later(count, unit), words });
  }
  return found.sort((a, b) => a.date.localeCompare(b.date));
}
