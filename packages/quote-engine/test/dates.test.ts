// How the engine reads the last day a price holds.

import assert from "node:assert/strict";
import test from "node:test";
import { endOfDay, harareDate, readDates } from "../src/dates.ts";

const sunday = new Date("2027-01-10T09:00:00Z");
const dates = (words: string, at = sunday) => readDates(words, at).map((d) => d.date);

test("the day is the day in Harare, and it ends at 23:59:59 there", () => {
  assert.equal(harareDate(new Date("2027-01-10T21:59:59Z")), "2027-01-10");
  assert.equal(harareDate(new Date("2027-01-10T22:00:00Z")), "2027-01-11");
  assert.equal(endOfDay("2027-01-17"), "2027-01-17T21:59:59Z");
});

test("phrases on Sunday 10 January 2027", () => {
  const cases: [string, string[]][] = [
    ["seven days", ["2027-01-17"]],
    ["7 days", ["2027-01-17"]],
    ["two weeks", ["2027-01-24"]],
    ["a week", ["2027-01-17"]],
    ["a fortnight", ["2027-01-24"]],
    ["one month", ["2027-02-10"]],
    ["today only", ["2027-01-10"]],
    ["until tomorrow", ["2027-01-11"]],
    ["the day after tomorrow", ["2027-01-12"]],
    ["until Friday", ["2027-01-15"]],
    ["next Friday", ["2027-01-15", "2027-01-22"]],
    ["next week Friday", ["2027-01-15"]],
    ["end of the week", ["2027-01-15", "2027-01-16", "2027-01-17"]],
    ["next week", ["2027-01-17"]],
    ["month end", ["2027-01-31"]],
    ["end of the month", ["2027-01-31"]],
    ["end of February", ["2027-02-28"]],
    ["the end of the year", ["2027-12-31"]],
    ["the 15th", ["2027-01-15"]],
    ["the fifteenth", ["2027-01-15"]],
    ["the 5th", ["2027-02-05"]],
    ["15 January", ["2027-01-15"]],
    ["fifteenth of January", ["2027-01-15"]],
    ["the twenty first of January", ["2027-01-21"]],
    ["January 15th", ["2027-01-15"]],
    ["5 January", ["2028-01-05"]],
    ["2027-01-15", ["2027-01-15"]],
    ["15/01/2027", ["2027-01-15"]],
    ["No, five days", ["2027-01-15"]],
  ];
  for (const [words, expected] of cases) assert.deepEqual(dates(words), expected, words);
});

test("other days and other times of year", () => {
  const tuesday = new Date("2027-01-12T09:00:00Z");
  assert.deepEqual(dates("Friday", tuesday), ["2027-01-15"]);
  assert.deepEqual(dates("next week Friday", tuesday), ["2027-01-22"]);
  assert.deepEqual(dates("Friday next week", tuesday), ["2027-01-22"]);
  assert.deepEqual(dates("Tuesday", tuesday), ["2027-01-19"]);
  const newYearsEve = new Date("2026-12-31T09:00:00Z");
  assert.deepEqual(dates("seven days", newYearsEve), ["2027-01-07"]);
  assert.deepEqual(dates("the 5th", newYearsEve), ["2027-01-05"]);
  assert.deepEqual(dates("one month", newYearsEve), ["2027-01-31"]);
  assert.deepEqual(dates("one month", new Date("2027-01-31T09:00:00Z")), ["2027-02-28"]);
});

test("words with no date in them", () => {
  for (const words of ["We'll see", "prices change every week", "31 February", "2027-02-30", "Depends", "eighty", ""]) {
    assert.deepEqual(dates(words), [], words);
  }
});
