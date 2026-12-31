import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  invitationToken,
  pendingInviteCookie,
  readPendingInvite,
} from "./pending-invite";

const secret = "A".repeat(22);
const origin = "https://example.com";

describe("workspace invitation handoff", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("accepts an exact token or a complete local invitation and rejects unrelated URLs", () => {
    expect(invitationToken(secret)).toBe(secret);
    expect(invitationToken(origin + "/join#" + secret, origin)).toBe(secret);
    for (const input of [
      null,
      "",
      "bad",
      "!" + secret,
      secret + "x",
      "https://elsewhere.example/join#" + secret,
      origin + "/other#" + secret,
    ]) {
      expect(invitationToken(input, origin)).toBeNull();
    }
  });

  it("seals short-lived, independently confirmed credentials and clears the correct cookie path", () => {
    vi.useFakeTimers();
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("NODE_ENV", "production");
    const first = pendingInviteCookie(secret);
    const second = pendingInviteCookie(secret);
    expect(first.value).not.toContain(secret);
    expect(first).toMatchObject({
      path: "/app/join",
      maxAge: 900,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
    const decoded = readPendingInvite(first.value);
    expect(decoded?.token).toBe(secret);
    expect(decoded?.id).not.toBe(readPendingInvite(second.value)?.id);
    expect(readPendingInvite("wrong")).toBeNull();
    vi.advanceTimersByTime(first.maxAge * 1000);
    expect(readPendingInvite(first.value)).toBeNull();
    expect(pendingInviteCookie(null)).toMatchObject({
      name: first.name,
      path: first.path,
      value: "",
      maxAge: 0,
    });
  });
});
