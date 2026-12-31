import { hasCollabSecret } from "@/lib/collaboration/server";
import { runGithubSync } from "@/lib/github/sync";

export const maxDuration = 60;
export async function POST(request: Request) {
  if (!hasCollabSecret(request)) return new Response(null, { status: 403 });
  try {
    await runGithubSync();
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
