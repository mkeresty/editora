import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { decideSuggestionAction, requestSuggestionAction } from "./actions";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  profile: vi.fn(),
  document: vi.fn(),
  host: vi.fn(),
  provider: vi.fn(),
  create: vi.fn(),
  decide: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ getSession: mocks.session }),
}));
vi.mock("@/lib/auth/profile", () => ({ getApplicationUserId: mocks.profile }));
vi.mock("@/lib/documents/server", () => ({
  getDocumentForUser: mocks.document,
}));
vi.mock("@/lib/suggestions/provider", () => ({
  requestCopyedit: mocks.provider,
  suggestionHost: mocks.host,
}));
vi.mock("@/lib/comments/server", () => ({
  createSuggestionForOwner: mocks.create,
  decideSuggestionForUser: mocks.decide,
}));

const workspaceId = crypto.randomUUID();
const documentId = crypto.randomUUID();
const anchor = { quote: "This are clear", start: null, end: null };
const host = "private.example";
const request = () => requestSuggestionAction(documentId, anchor, host);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "");
  vi.stubEnv(
    "SUGGESTION_WORKSPACE_IDS",
    crypto.randomUUID() + ", " + workspaceId,
  );
  mocks.session.mockResolvedValue({ data: { user: { id: "auth-id" } } });
  mocks.profile.mockResolvedValue("profile-id");
  mocks.document.mockResolvedValue({
    workspaceId,
    role: "owner",
    contentMd: "Other private content",
  });
  mocks.host.mockReturnValue(host);
  mocks.provider.mockResolvedValue("This is clear");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("copyediting consent", () => {
  it("forwards just the chosen text and attributes the proposal to the authenticated profile", async () => {
    expect(await request()).toEqual({ ok: true });
    expect(mocks.document).toHaveBeenCalledExactlyOnceWith(
      "profile-id",
      documentId,
    );
    expect(mocks.provider).toHaveBeenCalledExactlyOnceWith(anchor.quote);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
      "profile-id",
      documentId,
      anchor,
      "This is clear",
    );
  });

  it("does not contact the adapter without a valid session or passage", async () => {
    expect(
      (
        await requestSuggestionAction(
          documentId,
          { ...anchor, quote: "" },
          host,
        )
      ).ok,
    ).toBe(false);
    mocks.session.mockResolvedValue({ data: null });
    expect((await request()).ok).toBe(false);
    expect(mocks.document).not.toHaveBeenCalled();
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it.each([null, "viewer", "member"])(
    "requires current ownership, received %s",
    async (role) => {
      mocks.document.mockResolvedValue(role && { workspaceId, role });
      expect((await request()).ok).toBe(false);
      expect(mocks.provider).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it.each(["", "*", crypto.randomUUID()])(
    "requires explicit workspace enablement, received %s",
    async (ids) => {
      vi.stubEnv("SUGGESTION_WORKSPACE_IDS", ids);
      expect((await request()).ok).toBe(false);
      expect(mocks.provider).not.toHaveBeenCalled();
    },
  );

  it.each([null, "changed.example"])(
    "fails closed if provider changed to %s",
    async (now) => {
      mocks.host.mockReturnValue(now);
      expect((await request()).ok).toBe(false);
      expect(mocks.provider).not.toHaveBeenCalled();
    },
  );

  it("does not expose provider errors or create partial proposals", async () => {
    mocks.provider.mockRejectedValue(new Error("sensitive"));
    const result = await request();
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("sensitive");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not report success if ownership changed while waiting", async () => {
    mocks.create.mockRejectedValue(new Error("lost membership"));
    expect((await request()).ok).toBe(false);
    expect(mocks.provider).toHaveBeenCalledOnce();
  });

  it.each([
    undefined,
    "http://rooms.example.com",
    "https://invalid.example.com/path",
    "https://adapter.example.com",
  ])(
    "withholds the provider request without a trusted task endpoint (%s)",
    async (url) => {
      vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "rooms.example.com");
      vi.stubEnv("COPYEDIT_ROOM_ORIGIN", url);
      vi.stubEnv("COLLAB_API_SECRET", "test-room-secret");
      const http = vi.fn();
      vi.stubGlobal("fetch", http);
      expect((await request()).ok).toBe(false);
      expect(http).not.toHaveBeenCalled();
      expect(mocks.provider).not.toHaveBeenCalled();
    },
  );

  it("drops a provider reply when the task was cancelled", async () => {
    vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "rooms.example.com");
    vi.stubEnv("COPYEDIT_ROOM_ORIGIN", "https://rooms.example.com");
    vi.stubEnv("COLLAB_API_SECRET", "test-room-secret");
    const http = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    vi.stubGlobal("fetch", http);
    expect((await request()).ok).toBe(false);
    expect(mocks.provider).toHaveBeenCalledExactlyOnceWith(anchor.quote);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(2);
    expect(JSON.parse(http.mock.calls[1][1].body)).toEqual({
      ...JSON.parse(http.mock.calls[0][1].body),
      anchor: null,
    });
  });

  it("reviews an existing suggestion without another provider call", async () => {
    vi.stubEnv("SUGGESTION_WORKSPACE_IDS", "");
    const thread = crypto.randomUUID();
    expect(
      await decideSuggestionAction(documentId, thread, "dismissed"),
    ).toEqual({ ok: true });
    expect(mocks.decide).toHaveBeenCalledExactlyOnceWith(
      "profile-id",
      documentId,
      thread,
      "dismissed",
    );
    expect(mocks.provider).not.toHaveBeenCalled();
  });
});
