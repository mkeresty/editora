import postgres from "postgres";

import {
  assertContentKey,
  decryptField,
  encryptField,
  lookupDigest,
  protectedColumns,
} from "./encryption";

type Options = { apply?: boolean; oldKey?: string };
type StoredRow = { id: string } & Record<string, string | null>;

// Only messages created here are safe to print. Neither the database error
// nor the failed value (including its row id) belongs in deployment logs.
export class BackfillError extends Error {}

// The storage migrations add one generated, unique lookup column per table below.
const lookupColumns: Record<string, string> = {
  user: "email",
  workspace: "slug",
  workspace_invite: "token",
  github_source: "identity",
};

function duplicateLookup(table: string, column: string) {
  return new BackfillError(
    "Duplicate lookup for " +
      table +
      "." +
      column +
      ". Reconcile conflicting rows before running the migration again.",
  );
}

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
      const lookup = lookupColumns[table];
      let after: string | undefined;
      for (;;) {
        const rows: StoredRow[] = await tx<StoredRow[]>`
          select ${tx(["id", ...columns])} from ${tx(table)}
          ${after === undefined ? tx`` : tx`where id > ${after}`}
          order by id limit 64
        `;
        if (rows.length === 0) break;
        const probes: string[] = [];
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
            if (apply) {
              updates[column] = encryptField(field, stored.value);
            } else if (column === lookup) {
              // Equal raw values and equal same-key digests are already
              // unique. Detect collisions across representations without
              // holding the whole table or writing a dry-run scratch table.
              probes.push(lookupDigest(field, stored.value));
              if (oldKey && stored.state === "plaintext") {
                probes.push(lookupDigest(field, stored.value, oldKey));
              }
            }
          }
          if (Object.keys(updates).length) {
            const result = await tx`
              update ${tx(table)} set ${tx(updates)} where id = ${row.id}
            `.catch((error: unknown) => {
              if (
                error instanceof postgres.PostgresError &&
                error.code === "23505" &&
                lookup &&
                error.constraint_name ===
                  table + "_" + lookup + "_lookup_unique"
              ) {
                throw duplicateLookup(table, lookup);
              }
              throw error;
            });
            if (result.count !== 1) {
              throw new BackfillError("Incomplete update in " + table + ".");
            }
            report.rowsUpdated++;
          }
        }
        if (probes.length) {
          const [duplicate] = await tx`
            select 1 from ${tx(table)}
            where ${tx(lookup + "_lookup")} in ${tx(probes)} limit 1
          `;
          if (duplicate) throw duplicateLookup(table, lookup);
        }
        after = rows[rows.length - 1].id;
      }
    }
    return report;
  });
}
