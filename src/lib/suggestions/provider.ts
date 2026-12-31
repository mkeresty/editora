import "server-only";

import { MAX_QUOTE_LENGTH, MAX_SUGGESTION_LENGTH } from "@/lib/comments/types";

// Accommodates even a fully JSON-escaped replacement, including its envelope.
const MAX_RESPONSE_BYTES = 16 * 1024;

function configuration() {
  const raw = process.env.SUGGESTION_URL;
  const token = process.env.SUGGESTION_TOKEN;
  if (
    !raw ||
    raw.length > 2048 ||
    !/^https:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/i.test(raw) ||
    /[\p{Cc}\p{Cs}]|%(?![\da-f]{2})/iu.test(raw) ||
    !token ||
    token.length < 16 ||
    token.length > 4096 ||
    !/^[a-zA-Z0-9._~+/-]+=*$/.test(token) ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  )
    return null;

  try {
    const url = new URL(raw);
    if (
      url.username ||
      url.password ||
      url.port === "0" ||
      url.hostname.length > 253 ||
      (!url.hostname.startsWith("[") &&
        !url.hostname
          .split(".")
          .every((label) =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
          )) ||
      url.href.toLowerCase().includes(token.toLowerCase())
    )
      return null;

    // Never send a credential used to protect our own data to the adapter.
    const database = process.env.DATABASE_URL;
    if (
      [
        process.env.CONTENT_ENCRYPTION_KEY,
        process.env.OLD_CONTENT_ENCRYPTION_KEY,
        process.env.NEON_AUTH_COOKIE_SECRET,
        process.env.COLLAB_API_SECRET,
        process.env.GITHUB_APP_CLIENT_SECRET,
        process.env.GITHUB_PUBLISH_CLIENT_SECRET,
        database && decodeURIComponent(new URL(database).password),
      ].includes(token)
    )
      return null;
    const rules = token === process.env.COPYEDIT_ADAPTER_TOKEN;
    if (rules && (token.length < 32 || url.pathname !== "/api/copyedit"))
      return null;
    return { url, token, rules };
  } catch {
    return null;
  }
}

export function suggestionHost(): string | null {
  const config = configuration();
  if (!config) return null;
  return config.rules
    ? config.url.host + " (rules-based proofreading)"
    : config.url.host;
}

export function validText(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= limit &&
    /[^\s\p{Cf}]/u.test(value) &&
    // Reject line separators, controls, lone surrogates and bidi overrides.
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value)
  );
}

async function readReplacement(response: Response, signal: AbortSignal) {
  if (
    response.status !== 200 ||
    response.redirected ||
    !response.body ||
    response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json" ||
    Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES
  ) {
    await response.body?.cancel();
    throw new Error();
  }

  // Count decompressed bytes even if the response omits or misreports length.
  // A sink error or timeout also cancels the underlying response stream.
  const bytes = new Uint8Array(MAX_RESPONSE_BYTES);
  let offset = 0;
  await response.body.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        if (offset + chunk.length > bytes.length) throw new Error();
        bytes.set(chunk, offset);
        offset += chunk.length;
      },
    }),
    { signal },
  );
  const data: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset)),
  );
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).length !== 1 ||
    !("replacement" in data) ||
    !validText(data.replacement, MAX_SUGGESTION_LENGTH)
  )
    throw new Error();
  return data.replacement;
}

export async function requestCopyedit(text: string): Promise<string | null> {
  const config = configuration();
  if (!config || !validText(text, MAX_QUOTE_LENGTH))
    throw new Error("Copyediting is unavailable for this selection.");

  try {
    const signal = AbortSignal.timeout(15_000);
    const response = await fetch(config.url.href, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify({ task: "copyedit", text }),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
    if (config.rules && response.status === 204) return null;
    const replacement = await readReplacement(response, signal);
    if (
      replacement.trim() === text.trim() ||
      replacement.includes(config.token) ||
      replacement.includes(config.url.href)
    )
      throw new Error();
    return replacement;
  } catch {
    // Fetch and parser errors can include credentials, draft text or a private URL.
    throw new Error(
      "The copyediting service did not return a usable suggestion.",
    );
  }
}
