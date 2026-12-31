import { decryptField, encryptField } from "@/db/encryption";
import { isUuid } from "./access";

const FIELD = "invite_handoff.token";
export const GUEST_COOKIE = "pending_guest";
const LIFETIME_SECONDS = 15 * 60;
const TOKEN = /^[a-zA-Z0-9_-]{22}$/;

export const INVITE_COOKIE = "pending_invite";

export function invitationToken(value: unknown, origin?: string) {
  if (typeof value !== "string") return null;
  if (TOKEN.test(value)) return value;
  // The manual fallback accepts the complete fragment link pasted by a user.
  if (!origin || value.length > 512 || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.origin === origin &&
    url.pathname === "/join" &&
    TOKEN.test(url.hash.slice(1))
    ? url.hash.slice(1)
    : null;
}

export function pendingInviteCookie(token: string | null, guest = false) {
  const value = token
    ? encryptField(
        guest ? "guest_handoff.token" : FIELD,
        JSON.stringify({
          id: crypto.randomUUID(),
          token,
          expires: Date.now() + LIFETIME_SECONDS * 1000,
        }),
      )
    : "";
  return {
    name: guest ? GUEST_COOKIE : INVITE_COOKIE,
    value,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: guest ? "/guest/accept" : "/app/join",
    maxAge: token ? LIFETIME_SECONDS : 0,
  };
}

export function readPendingInvite(
  value?: string,
  guest = false,
): { id: string; token: string } | null {
  if (!value || value.length > 512) return null;
  try {
    const data = JSON.parse(decryptField(guest ? "guest_handoff.token" : FIELD, value));
    if (
      !isUuid(data.id) ||
      typeof data.expires !== "number" ||
      data.expires <= Date.now()
    ) {
      return null;
    }
    const token = invitationToken(data.token);
    return token ? { id: data.id, token } : null;
  } catch {
    // Expired, damaged, or issued under an old storage key. Never log the value.
    return null;
  }
}
