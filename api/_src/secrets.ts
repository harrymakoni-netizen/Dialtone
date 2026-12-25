// Random IDs, hashes, the one-use session token and phone encryption.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** 128 random bits. */
export const randomId = (): string => randomBytes(16).toString("base64url");
export const hash = (value: string): string => createHash("sha256").update(value).digest("hex");

/** Compares without leaking how much matched. */
export const same = (a: string, b: string): boolean =>
  a !== "" && b !== "" && timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

const TOKEN_MINUTES = 15;
const sign = (text: string, key: string): string => createHmac("sha256", key).update(text).digest("base64url");

/** A token for one request from one session. The unique tickets.request_hash makes it one-use. */
export function makeToken(session: string, key: string, now: Date): string {
  const body = `${randomId()}.${now.getTime() + TOKEN_MINUTES * 60_000}`;
  return `${body}.${sign(`${body}.${session}`, key)}`;
}
export function checkToken(token: string, session: string, key: string, now: Date): boolean {
  const [id, until, signature = ""] = token.split(".");
  return session !== "" && Number(until) > now.getTime() && same(signature, sign(`${id}.${until}.${session}`, key));
}

/** AES-256-GCM, tied to the business so that a number cannot be moved to another row. */
export function encryptPhone(phone: string, slug: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv).setAAD(Buffer.from(slug));
  const body = Buffer.concat([cipher.update(phone, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}
export function decryptPhone(stored: string, slug: string, key: string): string {
  const bytes = Buffer.from(stored, "base64");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), bytes.subarray(0, 12)).setAAD(Buffer.from(slug));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return decipher.update(bytes.subarray(28), undefined, "utf8") + decipher.final("utf8");
}
