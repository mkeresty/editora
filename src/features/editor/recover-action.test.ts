import { beforeEach, describe, expect, it, vi } from "vitest";
import { recoverDraftAction } from "./recover-action";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  id: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ getSession: mocks.session }),
}));
vi.mock("@/lib/auth/profile", () => ({ getApplicationUserId: mocks.id }));
vi.mock("@/lib/documents/server", () => ({
  getDocumentForUser: mocks.get,
  createDocument: mocks.create,
}));

const recover = () =>
  recoverDraftAction("author", "original", "Work", "Local draft");
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ data: { user: { id: "auth-user" } } });
  mocks.id.mockResolvedValue("author");
  mocks.get.mockResolvedValue({
    workspaceId: "source-workspace",
    role: "member",
  });
  mocks.create.mockResolvedValue({ id: "new-copy" });
});

describe("draft recovery action", () => {
  it("only creates a copy in the authorized source workspace", async () => {
    expect(await recover()).toBe("new-copy");
    expect(mocks.get).toHaveBeenCalledWith("author", "original");
    expect(mocks.create).toHaveBeenCalledWith({
      userId: "author",
      workspaceId: "source-workspace",
      title: "Work (recovered)",
      contentMd: "Local draft",
    });
  });
  it("rejects a signed-out or switched account before any document access", async () => {
    mocks.session.mockResolvedValueOnce({ data: null });
    expect(await recover()).toBeNull();
    mocks.id.mockResolvedValueOnce("someone-else");
    expect(await recover()).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("denies removed and downgraded authors", async () => {
    mocks.get
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        workspaceId: "source-workspace",
        role: "viewer",
      });
    expect(await recover()).toBeNull();
    expect(await recover()).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("bounds Markdown by encoded bytes before writing", async () => {
    expect(
      await recoverDraftAction(
        "author",
        "original",
        "Title",
        "ü".repeat(262145),
      ),
    ).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
