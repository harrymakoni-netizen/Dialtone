// Signs a clear quote so that anyone can check it was not edited (DIALTONE.md, section 7, "Receipt").
// It proves that Dialtone recorded this quote. It does not prove that the owner's words were true.
// Uses only Web Crypto, so the check also runs in a browser.

import { canonical } from "./canonical.ts";
import type { Quote } from "./contract.ts";

const TYPE = "dialtone.receipt.v1";
const ALGORITHM = { name: "ECDSA", hash: "SHA-256" };

export type Receipt = {
  type: typeof TYPE;
  keyId: string;
  /** Without the owner's words: those are private and are deleted after 30 days. */
  quote: Omit<Quote, "evidence">;
  /** ECDSA P-256 over the canonical JSON of the three fields above, in hex. */
  signature: string;
};

const bytesToSign = (receipt: Omit<Receipt, "signature">) => new TextEncoder().encode(canonical(receipt));
const toHex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Signs a confirmed quote. Throws for anything the owner has not said yes to. */
export async function signReceipt(quote: Quote, keyId: string, privateKey: CryptoKey): Promise<Receipt> {
  if (quote.confirmedAt === null) throw new Error("Only a confirmed quote can have a receipt");
  const { evidence: _private, ...shared } = quote;
  const receipt = { type: TYPE, keyId, quote: shared } as const;
  return { ...receipt, signature: toHex(await crypto.subtle.sign(ALGORITHM, privateKey, bytesToSign(receipt))) };
}

/** True only if every character is as it was signed. Anything unreadable is false, never an error. */
export async function checkReceipt(receipt: unknown, publicKey: CryptoKey): Promise<boolean> {
  if (receipt === null || typeof receipt !== "object") return false;
  const { signature, ...signed } = receipt as Receipt;
  if (signed.type !== TYPE || typeof signature !== "string" || !/^[0-9a-f]{128}$/.test(signature)) return false;
  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16));
  return crypto.subtle.verify(ALGORITHM, publicKey, bytes, bytesToSign(signed));
}
