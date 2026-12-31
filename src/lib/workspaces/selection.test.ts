import { describe, expect, it } from "vitest";
import { selectWorkspace } from "./selection";

const invited = { id: "shared", role: "viewer" };
const personal = { id: "mine", role: "owner" };
const memberships = [invited, personal];

describe("workspace selection", () => {
  it("respects a saved membership and prefers an owned workspace by default", () => {
    expect(selectWorkspace(memberships, "shared")).toBe(invited);
    expect(selectWorkspace(memberships, undefined)).toBe(personal);
    expect(selectWorkspace(memberships, "forged")).toBe(personal);
    expect(selectWorkspace([invited], "revoked")).toBe(invited);
    expect(selectWorkspace([], "shared")).toBeUndefined();
  });

  it("gives a deep link priority without falling back on access failure", () => {
    expect(selectWorkspace(memberships, "mine", "shared")).toBe(invited);
    expect(selectWorkspace(memberships, "mine", "other")).toBeUndefined();
  });
});
