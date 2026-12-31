import { describe, expect, it } from "vitest";
import { canEdit, isInviteRole, isUuid } from "./access";

describe("workspace permissions", () => {
  it("limits writes to editors and owners", () => {
    expect(canEdit("owner")).toBe(true);
    expect(canEdit("member")).toBe(true);
    expect(canEdit("viewer")).toBe(false);
  });

  it("never grants ownership through a link", () => {
    expect(isInviteRole("member")).toBe(true);
    expect(isInviteRole("viewer")).toBe(true);
    for (const value of ["owner", "admin", null, { role: "member" }, ["viewer"]]) {
      expect(isInviteRole(value)).toBe(false);
    }
  });

  it("rejects malformed route and action IDs before querying UUID columns", () => {
    const id = crypto.randomUUID();
    expect(isUuid(id)).toBe(true);
    expect(isUuid(id.toUpperCase())).toBe(true);
    for (const value of ["", "invalid", [id], null, id + "0", id.slice(1)]) {
      expect(isUuid(value)).toBe(false);
    }
  });
});
