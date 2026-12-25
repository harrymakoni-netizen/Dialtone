// Reads yes, no, "stop calling me" and phone numbers from what the owner said. English only.

const MAX_CHARACTERS = 1000;

const ZERO = "zero|nought|oh|o";
const DIGIT = String.raw`(?:\d|\b(?:${ZERO}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|double|triple|treble)\b)`;
// Seven or more digits after a leading 0 or +, as in "0700 000 000" and "oh seven oh oh, triple zero, triple zero".
// Without one it must be nine digits with no commas, so that "80, 90, 100" and "1,200,000" stay prices.
const PHONE = new RegExp(
  String.raw`\(?(?:\+|(?<![\d.,])0|\b(?:${ZERO})\b)(?:[\s().,-]{0,3}(?:${DIGIT}|\bhundred\b)){6,}|(?<![\d.,])${DIGIT}(?:[ -]?${DIGIT}){8,}`, "gi",
);

export const hasPhoneNumber = (text: string): boolean => text.search(PHONE) >= 0;

const straighten = (words: string): string => words.replace(/[\u2018\u2019]/g, "'").replace(/[\u0000-\u001f\u007f]/g, " ");

/** The only form in which his words are kept: straight apostrophes, no control characters, and no phone numbers. */
export const tidy = (words: string): string => straighten(words).replace(PHONE, "[phone number]").slice(0, MAX_CHARACTERS);

const STOP = new RegExp([
  /\b(?:stop|quit) (?:(?:all|the|these|those|this|your) )*(?:calls?|calling|phoning|ringing|bothering)\b/,
  /\b(?:do not|don't|never) (?:ever )?(?:call|phone|ring)(?: (?:me|us|here|this number))?(?: (?:again|any ?more|ever))?\s*(?:[.!,?]|$)/,
  /\b(?:remove|delete) (?:me|us|my number|our number)\b|\btake (?:me|us|my number|our number) off\b/,
  /\bno more calls\b|\bdon't want (?:(?:any|more|these|those|your) )*calls\b/,
].map((pattern) => pattern.source).join("|"), "i");

/** "Stop calling me" works at any point, so check every single thing he says, in full. */
export const asksToStop = (words: string): boolean => STOP.test(straighten(words));

// "No problem" is a yes. "All right" is not the same as "right".
const plain = (words: string): string =>
  tidy(words).toLowerCase()
    .replace(/\bno (?:problem|worries|issue)s?\b|\bnot a problem\b/g, "okay")
    .replace(/\ball right\b/g, "alright");

const NO = /\b(?:no|nope|nah|not|never|wrong|incorrect|isn't|aren't|doesn't|don't|can't|cannot|won't)\b/;

export const refuses = (words: string): boolean => NO.test(plain(words));

/** A reply to "Is now a good time?" that means no, including someone else answering. */
export const isBadTime = (words: string): boolean =>
  /\b(?:no|nope|nah|not now|not really|not a good|not here|not around|not available|busy|later|driving|wrong number|can't talk|bad time|voice ?mail|leave (?:a|your) message|after the (?:tone|beep))\b/
    .test(plain(words).replace(/\bnot (?:too |very |so |that )?busy\b/g, ""));

const FIRM_YES =
  /\b(?:yes|yeah|yep|yup|yah|ya|correct|right|exactly|sure|absolutely|definitely|perfect|confirmed|agreed|of course|i agree|i confirm)\b|\b(?:that|it)(?:'s| is) (?:okay|ok|fine|good|alright)\b|^\W*it (?:is|does)\W*$/;
const SOFT_YES = /\b(?:okay|ok|fine|alright|good|he can|she can|they can|it can|go ahead)\b/;
const YES_ONLY = new Set(
  ("yes yeah yep yup yah ya correct right exactly sure absolutely definitely perfect confirmed agreed of course i agree " +
    "confirm that that's it it's is does he she they can okay ok fine alright good go ahead so and very please sir madam " +
    "boss my friend brother sister thank thanks you oh ah uh um mm well the price quote").split(" "),
);

/** True when he said yes and nothing else. "Yes, but..." and "Yes, ninety" are not plain. */
const nothingElse = (words: string): boolean =>
  (plain(words).match(/[a-z']+|\d+/g) ?? []).every((word) => YES_ONLY.has(word));

/** Good enough for a follow-up question, because the read-back still comes after it. */
export const agrees = (words: string): boolean =>
  nothingElse(words) && (FIRM_YES.test(plain(words)) || SOFT_YES.test(plain(words)));

/** Good enough to confirm a quote. A bare "okay" may only mean "I hear you", so it is not. */
export const confirms = (words: string): boolean => nothingElse(words) && FIRM_YES.test(plain(words));
