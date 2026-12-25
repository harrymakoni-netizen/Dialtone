// Says a job in words. It imports nothing that needs a server, so web pages use it too.

import type { Job } from "./contract.ts";

export const list = (names: string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** 1200 thousandths -> "1.2". Exact, with no rounding. */
function decimal(value: number, places: number): string {
  const text = String(value).padStart(places + 1, "0");
  return `${text.slice(0, -places)}.${text.slice(-places)}`.replace(/\.?0+$/, "");
}

/** "one sliding gate, 3 metres". */
export function describeJob({ item, lengthMm, areaMm2, quantity }: Job): string {
  const name = /^[A-Z][a-z]/.test(item) ? item.charAt(0).toLowerCase() + item.slice(1) : item;
  const plural = (size: string, unit: string) => `${size} ${unit}${size === "1" ? "" : "s"}`;
  const sizes = [
    lengthMm === null ? "" : plural(decimal(lengthMm, 3), "metre"),
    areaMm2 === null ? "" : plural(decimal(areaMm2, 6), "square metre"),
  ].filter(Boolean);
  const size = sizes.length ? `, ${list(sizes)}${quantity > 1 ? " each" : ""}` : "";
  return `${quantity === 1 ? "one" : quantity} ${name}${size}`;
}

/** The exact question the owner hears. */
export const jobQuestion = (job: Job): string => `A buyer wants ${describeJob(job)}. How much would you charge?`;
