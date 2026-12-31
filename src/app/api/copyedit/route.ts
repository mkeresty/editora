import { timingSafeEqual } from "node:crypto";

import { MAX_QUOTE_LENGTH } from "@/lib/comments/types";
import { proofread } from "@/lib/suggestions/proofread";
import { validText } from "@/lib/suggestions/provider";

const headers = { "cache-control": "no-store" };
const empty = (status: number) => new Response(null, { status, headers });
// Enough for 1,000 JSON-escaped UTF-16 units and the request envelope.
const limit = 8 * 1024;

async function readInput(request: Request) {
  if (!request.body || Number(request.headers.get("content-length")) > limit)
    return null;
  const data = new Uint8Array(limit);
  let offset = 0;
  await request.body.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        data.set(chunk, offset); // Reject overflow even for chunked requests.
        offset += chunk.byteLength;
      },
    }),
    { signal: AbortSignal.timeout(5000) },
  );
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, offset)),
  );
}

export async function POST(request: Request) {
  const token = process.env.COPYEDIT_ADAPTER_TOKEN;
  if (
    !token ||
    token.length < 32 ||
    token.length > 4096 ||
    !/^[a-zA-Z0-9._~+/-]+=*$/.test(token)
  )
    return empty(404);
  const value = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + token);
  if (value.length !== expected.length || !timingSafeEqual(value, expected))
    return empty(401);
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return empty(415);
  const input = await readInput(request).catch(() => null);
  if (
    !input ||
    input.task !== "copyedit" ||
    Object.keys(input).length !== 2 ||
    !validText(input.text, MAX_QUOTE_LENGTH)
  )
    return empty(400);

  const replacement = proofread(input.text);
  if (replacement === input.text) return empty(204);
  return Response.json({ replacement }, { headers });
}
