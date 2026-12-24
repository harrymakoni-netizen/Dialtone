// Which words support which values. The voice agent proposes; proofFor() accepts or refuses.

import assert from "node:assert/strict";
import test from "node:test";
import type { Question, QuoteField } from "../src/index.ts";
import { proofFor } from "../src/evidence.ts";

const at = new Date("2027-01-10T09:00:00Z"); // Sunday

type Case = [words: string, value: string | number | null, supporting: string | null];

function check(field: QuoteField, question: Question, cases: Case[], asked: QuoteField[] = ["materials", "fitting", "transport"]) {
  for (const [said, value, words] of cases) {
    const proof = proofFor(field, value, { said, question, asked: question === "inclusions" ? asked : [], at });
    assert.equal(proof?.words ?? null, words, `${field} = ${value} from "${said}"`);
  }
}

test("amount: the number must be in his words, and be one firm price", () => {
  check("amountMinor", "price", [
    ["Eighty US, per metre", 8000, "Eighty"],
    ["It's a hundred and twenty for the gate", 12000, "a hundred and twenty"],
    ["Eighty", 9000, null],
    ["Eighty", 80, null], // 80 cents
    ["A three metre gate, eh", 300, null],
    ["Eighty", 0, null],
    ["Eighty", -8000, null],
    ["Eighty", 8000.5, null],
    ["Eighty", "8000", null],
    ["Eighty", null, null],
    ["about eighty", 8000, null],
  ]);
});

test('currency: "dollars" alone is not enough', () => {
  check("currency", "price", [
    ["Eighty US", "USD", "US"],
    ["US$80", "USD", "US$"],
    ["80 USD", "USD", "USD"],
    ["eighty us dollars", "USD", "us dollars"],
    ["eighty us", "USD", "us"],
    ["eighty U.S. dollars", "USD", "U.S. dollars"],
    ["Two thousand ZiG", "ZWG", "ZiG"],
    ["two thousand zig", "ZWG", "zig"],
    ["Eighty dollars", "USD", null],
    ["$80", "USD", null],
    ["Give us eighty dollars", "USD", null],
    ["just give us dollars", "USD", null],
    ["Eighty US", "ZWG", null],
    ["Eighty US or 2000 ZiG", "USD", null], // he named both
    ["US dollars, not ZiG", "USD", "US dollars"],
    ["Not US, ZiG", "ZWG", "ZiG"],
    ["Eighty rand", "USD", null],
    ["Eighty US", "RAND", null],
  ]);
  check("currency", "currency", [
    ["US", "USD", "US"], ["us", "USD", "us"], ["it's us", "USD", "us"], ["No, US dollars", "USD", "US dollars"],
    ["ZiG", "ZWG", "ZiG"], ["Yes", "USD", null], ["Dollars", "USD", null], ["Either one", "USD", null], ["pay us in ZiG", "USD", null],
  ]);
});

test("basis", () => {
  check("basis", "cover", [
    ["That's per metre, with the steel", "per_metre", "per metre"],
    ["eighty a metre", "per_metre", "a metre"],
    ["80/m", "per_metre", "/m"],
    ["Eighty per square metre", "per_square_metre", "per square metre"],
    ["Eighty per square metre", "per_metre", null],
    ["80 per m2", "per_square_metre", "per m2"],
    ["80 per m2", "per_metre", null],
    ["The whole job", "whole_job", "whole job"],
    ["for the job", "whole_job", "for the job"],
    ["once-off", "whole_job", "once-off"],
    ["Eighty each", "each", "each"],
    ["five dollars per plate", "each", "per plate"],
    ["each metre is eighty", "each", null],
    ["per running metre", "each", null],
    ["per running metre", "per_metre", "per running metre"],
    ["not per metre, the whole job", "per_metre", null],
    ["not per metre, the whole job", "whole_job", "whole job"],
    ["A 3 metre gate", "per_metre", null],
    ["eighty per day", "each", null],
    ["per metre", "toString", null],
  ]);
  check("basis", "basis", [
    ["Metre", "per_metre", "Metre"], ["By the metre", "per_metre", "By the metre"], ["Everything", "whole_job", "Everything"],
    ["Yes", "whole_job", null], ["Yes", "per_metre", null], ["For the three metres", "per_metre", null], ["Square metres", "per_square_metre", "Square metres"],
  ]);
});

test("what the price covers, when he brings it up himself", () => {
  const section2 = "That's per metre, with the steel, but fitting is separate.";
  check("materials", "cover", [
    [section2, "included", "with the steel"], [section2, "extra", null],
    ["Steel and paint", "included", "Steel"],
    ["eighty, but you buy the steel", "extra", "you buy the steel"],
    ["Labour only", "extra", "Labour only"], ["Labour only", "included", null],
    ["Everything", "included", "Everything"], ["Everything except transport", "included", "Everything except transport"],
    ["with the mukwa", "included", "with the mukwa"],
    ["Just the gate", "included", null], ["I don't know", "included", null], ["I don't know", "not_offered", null],
    ["With VAT", "included", null],
  ]);
  check("fitting", "cover", [
    [section2, "extra", "fitting is separate"], [section2, "included", null],
    ["Fitting and transport are extra", "extra", "Fitting and transport are extra"], ["Fitting and transport are extra", "included", null],
    ["We don't do fitting", "not_offered", "We don't do fitting"], ["We don't do fitting", "included", null],
    ["No fitting", "not_offered", null], ["No fitting", "extra", "No fitting"], // it is not in the price, but he may still do it
    ["Fitting is not included", "extra", "Fitting is not included"], ["Fitting is not included", "included", null],
    ["Fitting, I'm not sure", "included", null], ["Maybe fitting", "included", null], ["Maybe fitting is included", "included", null],
    ["I think fitting is extra", "extra", null],
    ["no extra charge for installation", "included", "no extra charge for installation"],
    ["The steel", "included", null], ["The steel", "extra", null],
  ]);
  check("transport", "cover", [
    ["Everything except transport", "extra", "Everything except transport"], ["Everything except transport", "included", null],
    ["Free delivery", "included", "Free delivery"], ["Transport is on you", "extra", "Transport is on you"],
    ["With steel and fitting, but transport is extra", "extra", "transport is extra"],
    ["We deliver", "included", "We deliver"], ["We don't deliver", "not_offered", "We don't deliver"],
  ]);
  check("tax", "cover", [
    ["VAT included", "included", "VAT included"], ["plus VAT", "excluded", "plus VAT"], ["Everything", "included", null], ["plus VAT", "included", null],
  ]);
  // Naming the steel along with the price does not say who pays for it.
  check("materials", "price", [["Eighty for a steel gate", "included", null], ["Eighty, steel included", "included", "steel included"]]);
});

test('a plain yes or no counts only for the question just asked', () => {
  for (const field of ["materials", "fitting", "transport"] as const) {
    check(field, "inclusions", [
      ["Yes", "included", "Yes"], ["Yes it does", "included", "Yes it does"], ["It's included", "included", "It's included"],
      ["No", "extra", "No"], ["No", "not_offered", null], ["No", "included", null], ["That's separate", "extra", "That's separate"],
      ["I don't know", "extra", null], ["Not sure", "extra", null], ["Depends", "included", null], ["Eh?", "included", null],
    ]);
    check(field, "cover", [["Yes", "included", null], ["No", "extra", null]]);
    check(field, "currency", [["Yes", "included", null]]);
  }
  check("materials", "inclusions", [["Yes", "included", null]], ["fitting", "transport"]); // materials were not asked about
  check("fitting", "inclusions", [
    ["Yes, but transport is extra", "included", "Yes"], ["No, transport is separate", "included", null], ["No, transport is separate", "extra", null],
    ["Materials only", "extra", "Materials only"], ["Materials yes, transport no, fitting yes", "included", "fitting yes"],
    ["Materials yes, fitting and transport are extra", "included", null],
  ]);
  check("transport", "inclusions", [["Yes, but transport is extra", "extra", "transport is extra"], ["Yes, but transport is extra", "included", null]]);
});

test("the last day the price holds", () => {
  check("validUntil", "expiry", [
    ["Yes", "yes", "Yes"], ["Yes", "seven days", "Yes"], ["Yes", 7, "Yes"], ["Yes", "2027-01-17", "Yes"], ["No problem", "yes", "No problem"],
    ["Yes", "2027-01-31", null], ["Yes", "Friday", null], ["Yes", null, null],
    ["No, two weeks", "two weeks", "two weeks"], ["Only until Friday", "2027-01-15", "Friday"], ["Only until Friday", "2027-01-22", null],
    ["Yes, but only until Friday", "yes", null], ["Yes, but only until Friday", "Friday", "Friday"],
    ["Prices change every week", "2027-01-17", null], ["No", "2027-01-17", null],
  ]);
  check("validUntil", "until_when", [["Month end", "month end", "Month end"], ["Yes", "yes", null], ["Today", "today", "Today"]]);
  const proof = proofFor("validUntil", "yes", { said: "Yes", question: "expiry", asked: [], at });
  assert.equal(proof?.value, "2027-01-17T21:59:59Z");
});

test("things he may mention but is never asked", () => {
  check("conditions", "cover", [
    ["You pay half deposit first", "half deposit first", "half deposit first"], ["You pay half deposit first", "full payment first", null],
    ["ok", "", null], ["x".repeat(200), "x".repeat(141), null],
  ]);
  check("leadTimeDays", "cover", [
    ["Ready in five days", 5, "five days"], ["about two weeks", 14, "two weeks"], ["Ready in five days", 7, null], ["Same day", 0, "Same day"], ["five metres", 5, null],
  ]);
});
