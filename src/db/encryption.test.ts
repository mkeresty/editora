import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName, is, Table } from "drizzle-orm";

import * as schema from "./schema";
import {
  assertContentKey,
  decryptField,
  encryptField,
  lookupDigest,
  protectedColumns,
} from "./encryption";

describe("hosted storage", () => {
  beforeEach(() => {
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("requires a canonical key and refuses unconverted records", () => {
    for (const candidate of [
      "",
      "dev",
      randomBytes(31).toString("base64"),
      randomBytes(32).toString("base64") + " ",
    ]) {
      expect(() => assertContentKey(candidate)).toThrow();
    }
    expect(() => decryptField("document.content_md", "old")).toThrow();
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", undefined);
    expect(() => encryptField("document.content_md", "")).toThrow();
  });

  it("authenticates content, purpose and lookup data, and randomizes identical drafts", () => {
    const field = "document.content_md";
    const original = "# 港\n\nPrivate notes";
    const value = encryptField(field, original);
    expect(value).not.toContain(original);
    expect(encryptField(field, original)).not.toBe(value);
    expect(decryptField(field, value)).toBe(original);
    expect(() => decryptField("document_version.content_md", value)).toThrow();
    const changed =
      value.slice(0, 9) + (value[9] === "A" ? "B" : "A") + value.slice(10);
    expect(() => decryptField(field, changed)).toThrow();
    expect(() =>
      decryptField(field, value, randomBytes(32).toString("base64")),
    ).toThrow();
    const email = encryptField("user.email", "a@example.com");
    const digest = lookupDigest("user.email", "a@example.com");
    expect(email.split(":")[1]).toBe(digest);
    expect(() =>
      decryptField("user.email", email.replace(digest, "a".repeat(43))),
    ).toThrow();
  });

  it("applies authenticated codecs to every field in the migration inventory", () => {
    for (const [name, columns] of Object.entries(protectedColumns)) {
      const table = Object.values(schema).find(
        (item) => is(item, Table) && getTableName(item) === name,
      );
      if (!is(table, Table)) throw new Error("Missing table " + name);
      for (const columnName of columns) {
        const column = Object.values(getTableColumns(table)).find(
          (item) => item.name === columnName,
        );
        if (!column) throw new Error("Missing column " + columnName);
        for (const original of ["", "Sensitive text 🎨"]) {
          const encrypted = column.mapToDriverValue(original);
          expect(encrypted).toMatch(/^ed1:/);
          expect(decryptField(name + "." + columnName, String(encrypted))).toBe(
            original,
          );
          expect(column.mapFromDriverValue(encrypted)).toBe(original);
        }
      }
    }
  });
});
