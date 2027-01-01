import { conn } from "@/db";

// Bound anonymous writes per warm instance without storing IPs or cookies.
// This is a best-effort traffic counter, not an authentication mechanism.
let minute = 0;
let writes = 0;

export async function POST(request: Request) {
  const { headers } = request;
  // Next can reconstruct request.url with an internal hostname.
  const origin = headers.get("origin");
  if (
    (process.env.VERCEL_ENV &&
      (process.env.VERCEL_ENV !== "production" ||
        origin !== "https://editora.sh")) ||
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).host !== headers.get("host") ||
    headers.get("sec-fetch-site") !== "same-origin" ||
    headers.get("x-demo-edit") !== "1" ||
    headers.has("transfer-encoding") ||
    (headers.get("content-length") ?? "0") !== "0" ||
    headers.get("dnt") === "1" ||
    headers.get("sec-gpc") === "1"
  ) {
    return new Response(null, { status: 403 });
  }

  const now = Math.floor(Date.now() / 60_000);
  if (minute !== now) {
    minute = now;
    writes = 0;
  }
  if (++writes > 120) return new Response(null, { status: 429 });

  try {
    await conn`
      insert into demo_edits (day, visits)
      values ((now() at time zone 'UTC')::date, 1)
      on conflict (day) do update set visits = demo_edits.visits + 1
    `;
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
