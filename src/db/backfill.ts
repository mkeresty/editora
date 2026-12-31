import type postgres from "postgres";

import {
  assertContentKey,
  decryptField,
  encryptField,
  protectedColumns,
} from "./encryption";

type Options = { apply?: boolean; oldKey?: string };
type StoredRow = { id: string } & Record<string, string | null>;

// Only messages created here are safe to print. Neither the database error
// nor the failed value (including its row id) belongs in deployment logs.
export class BackfillError extends Error {}

function validateKeys(oldKey?: string) {
  try {
    assertContentKey();
  } catch {
    throw new BackfillError("Missing or invalid CONTENT_ENCRYPTION_KEY.");
  }
  if (oldKey !== undefined) {
    try {
      assertContentKey(oldKey);
    } catch {
      throw new BackfillError("Missing or invalid OLD_CONTENT_ENCRYPTION_KEY.");
    }
    if (oldKey === process.env.CONTENT_ENCRYPTION_KEY) {
      throw new BackfillError("Rotation requires two different keys.");
    }
  }
}

function readStoredValue(field: string, value: string, oldKey?: string) {
  // Reserve all version prefixes. An unknown or malformed envelope must
  // abort the migration, never get hidden inside a fresh ciphertext.
  if (!/^ed\d+:/.test(value)) return { state: "plaintext", value } as const;
  if (!value.startsWith("ed1:")) {
    throw new BackfillError("Unsupported encryption version in " + field + ".");
  }
  try {
    decryptField(field, value);
    return { state: "current" } as const;
  } catch {
    if (oldKey !== undefined) {
      try {
        return {
          state: "rotate",
          value: decryptField(field, value, oldKey),
        } as const;
      } catch {
        // Report only the physical column name, even on a failed rotation.
      }
    }
    throw new BackfillError(
      "Could not authenticate encrypted data in " + field + ".",
    );
  }
}

/**
 * Run offline after migrations with app and collaboration writers stopped.
 * Dry runs take a consistent read-only snapshot. For writes, lock the full
 * set before reading anything so inserts cannot race a completed scan.
 */
export async function backfillContent(
  sql: postgres.Sql,
  { apply = false, oldKey }: Options = {},
) {
  validateKeys(oldKey);
  const mode = apply
    ? "read write"
    : "isolation level repeatable read, read only";
  return sql.begin(mode, async (tx) => {
    await tx`set local lock_timeout = '10s'`;
    // Fail instead of silently skipping records hidden by a row policy.
    await tx`set local row_security = off`;
    if (apply) {
      for (const table of Object.keys(protectedColumns)) {
        await tx`lock table ${tx(table)} in share row exclusive mode`;
      }
    }

    const report = {
      rowsScanned: 0,
      plaintextFields: 0,
      currentFields: 0,
      rotationFields: 0,
      rowsUpdated: 0,
    };

    for (const [table, columns] of Object.entries(protectedColumns)) {
      let after: string | undefined;
      for (;;) {
        const rows: StoredRow[] = await tx<StoredRow[]>`
          select ${tx(["id", ...columns])} from ${tx(table)}
          ${after === undefined ? tx`` : tx`where id > ${after}`}
          order by id limit 64
        `;
        if (rows.length === 0) break;
        for (const row of rows) {
          report.rowsScanned++;
          const updates: Record<string, string> = {};
          for (const column of columns) {
            const value = row[column];
            if (value === null) continue;
            const field = table + "." + column;
            const stored = readStoredValue(field, value, oldKey);
            if (stored.state === "current") {
              report.currentFields++;
              continue;
            }
            if (stored.state === "plaintext") report.plaintextFields++;
            else report.rotationFields++;
            if (apply) updates[column] = encryptField(field, stored.value);
          }
          if (Object.keys(updates).length) {
            const result = await tx`
              update ${tx(table)} set ${tx(updates)} where id = ${row.id}
            `;
            if (result.count !== 1) {
              throw new BackfillError("Incomplete update in " + table + ".");
            }
            report.rowsUpdated++;
          }
        }
        after = rows[rows.length - 1].id;
      }
    }
    return report;
  });
}
