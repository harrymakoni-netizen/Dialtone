// Small helpers for requests and replies.

/** Something we will not do. The message is safe to show to a buyer. */
export class Refusal extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const LONGEST_BODY = 200_000;

export async function readText(request: Request): Promise<string> {
  const text = await request.text();
  if (text.length > LONGEST_BODY) throw new Refusal(413, "too_long", "That request is too long.");
  return text;
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = JSON.parse(await readText(request));
    if (body !== null && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Refusal) throw error;
  }
  throw new Refusal(400, "bad_request", "The request must be a JSON object.");
}

/** A required line of text. */
export function text(body: Record<string, unknown>, name: string, longest = 200): string {
  const value = body[name];
  if (typeof value !== "string" || value.trim() === "" || value.length > longest || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Refusal(400, "bad_request", `"${name}" must be 1 to ${longest} characters on one line.`);
  }
  return value.trim();
}

export const bearer = (request: Request): string => /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
