import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { backfillContent } from "./backfill";
import {
  decryptField,
  encryptField,
  lookupDigest,
  protectedColumns,
} from "./encryption";

const localUrl = process.env.TEST_DATABASE_URL;
const schema = "backfill_" + randomUUID().replaceAll("-", "");
const current = randomBytes(32).toString("base64");
const old = randomBytes(32).toString("base64");

// Never put application tables in the migration's search path, even when
// another test or development server shares this local Postgres cluster.
describe.skipIf(!localUrl)("offline encryption backfill", () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  beforeAll(async () => {
    const url = new URL(localUrl!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      throw new Error("Backfill tests require a loopback PostgreSQL database.");
    }
    url.searchParams.set("search_path", schema);
    databaseUrl = url.toString();
    sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    await sql`create schema ${sql(schema)}`;
    const [path] = await sql`select current_schemas(false) as schemas`;
    expect(path.schemas).toEqual([schema]);
    for (const [table, columns] of Object.entries(protectedColumns)) {
      const idType = table === "user" ? sql`text` : sql`uuid`;
      await sql`create table ${sql(table)} (id ${idType} primary key)`;
      for (const column of columns) {
        await sql`alter table ${sql(table)} add column ${sql(column)} text`;
      }
    }
    for (const [table, column] of [
      ["user", "email"],
      ["workspace", "slug"],
      ["workspace_invite", "token"],
      ["github_source", "identity"],
    ]) {
      const lookup = column + "_lookup";
      await sql`alter table ${sql(table)} add column ${sql(lookup)} text generated always as
        (case when left(${sql(column)}, 4) = 'ed1:' then split_part(${sql(column)}, ':', 2) end) stored,
        add constraint ${sql(table + "_" + lookup + "_unique")} unique (${sql(lookup)})`;
    }
  });

  beforeEach(async () => {
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", current);
    for (const table of Object.keys(protectedColumns)) {
      await sql`truncate table ${sql(table)}`;
    }
  });

  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    if (!sql) return;
    try {
      await sql`drop schema ${sql(schema)} cascade`;
    } finally {
      await sql.end();
    }
  });

  it("dry-runs, encrypts all protected columns, authenticates and skips current ciphertext", async () => {
    let fields = 0;
    for (const [table, columns] of Object.entries(protectedColumns)) {
      const row = Object.fromEntries(
        columns.map((column) => [column, table + "." + column + " 雪"]),
      );
      fields += columns.length;
      await sql`insert into ${sql(table)} ${sql({ id: randomUUID(), ...row })}`;
    }
    const tables = Object.keys(protectedColumns).length;
    expect(await backfillContent(sql)).toMatchObject({
      plaintextFields: fields,
      rowsScanned: tables,
      rowsUpdated: 0,
    });
    const [original] = await sql`select title from document`;
    expect(original.title).toBe("document.title 雪");
    expect(await backfillContent(sql, { apply: true })).toMatchObject({
      plaintextFields: fields,
      rowsScanned: tables,
      rowsUpdated: tables,
    });
    for (const [table, columns] of Object.entries(protectedColumns)) {
      const [row] = await sql`select * from ${sql(table)}`;
      for (const column of columns) {
        const field = table + "." + column;
        expect(decryptField(field, row[column])).toBe(field + " 雪");
      }
    }
    const [before] = await sql`select * from document`;
    expect(await backfillContent(sql, { apply: true })).toEqual({
      currentFields: fields,
      rowsScanned: tables,
      rowsUpdated: 0,
      plaintextFields: 0,
      rotationFields: 0,
    });
    expect((await sql`select * from document`)[0]).toEqual(before);
  });

  it("pages past the batch boundary without skipping empty strings or modifying nulls", async () => {
    const rows = Array.from({ length: 130 }, (_, i) => ({
      id: randomUUID(),
      title: "Draft " + i,
      content_md: "",
    }));
    await sql`insert into document ${sql(rows)}`;
    expect(await backfillContent(sql, { apply: true })).toMatchObject({
      rowsScanned: rows.length,
      rowsUpdated: rows.length,
      plaintextFields: rows.length * 2,
    });
    const saved = await sql`select * from document`;
    expect(saved).toHaveLength(rows.length);
    for (const row of saved) {
      expect(row.ydoc_state).toBeNull();
      expect(decryptField("document.content_md", row.content_md)).toBe("");
      expect(decryptField("document.title", row.title)).toBe(
        rows.find((item) => item.id === row.id)?.title,
      );
    }
  });

  it("rotates every protected field and preserves lookup access to GitHub-backed drafts", async () => {
    const inventory = Object.entries(protectedColumns);
    let fields = 0;
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", old);
    for (const [table, columns] of inventory) {
      const row = Object.fromEntries(
        columns.map((column) => {
          const name = table + "." + column;
          return [column, encryptField(name, name + " 雪")];
        }),
      );
      fields += columns.length;
      await sql`insert into ${sql(table)} ${sql({ id: randomUUID(), ...row })}`;
    }
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", current);
    const report = await backfillContent(sql, { apply: true, oldKey: old });
    expect(report.rotationFields).toBe(fields);
    expect(report.rowsUpdated).toBe(inventory.length);
    for (const [table, columns] of inventory) {
      const [row] = await sql`select * from ${sql(table)}`;
      for (const column of columns) {
        const name = table + "." + column;
        expect(decryptField(name, row[column])).toBe(name + " 雪");
        expect(() => decryptField(name, row[column], old)).toThrow();
      }
    }
    const identity = "github_source.identity";
    const digest = lookupDigest(identity, identity + " 雪");
    const sources =
      await sql`select id from github_source where identity_lookup = ${digest}`;
    expect(sources).toHaveLength(1);
    expect(await backfillContent(sql)).toMatchObject({
      currentFields: fields,
      rotationFields: 0,
      plaintextFields: 0,
      rowsUpdated: 0,
    });
  });

  it("rotates a connected directory and preserves an ordinary collection's null mapping", async () => {
    const target = JSON.stringify({
      repository: "team/private",
      directory: "notes",
    });
    const connected = randomUUID();
    const ordinary = randomUUID();
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", old);
    const value = encryptField("folder.github_directory", target);
    await sql`insert into folder (id, github_directory) values (${connected}, ${value}), (${ordinary}, null)`;
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", current);
    expect(
      await backfillContent(sql, { apply: true, oldKey: old }),
    ).toMatchObject({
      rowsScanned: 2,
      rotationFields: 1,
      rowsUpdated: 1,
    });
    const [row] =
      await sql`select github_directory from folder where id = ${connected}`;
    expect(decryptField("folder.github_directory", row.github_directory)).toBe(
      target,
    );
    expect(
      (await sql`select github_directory from folder where id = ${ordinary}`)[0]
        .github_directory,
    ).toBeNull();
  });

  it("serializes simultaneous applies and only writes each row once", async () => {
    const other = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    try {
      await sql`insert into document (id, title) values (${randomUUID()}, 'Shared')`;
      const results = await Promise.all([
        backfillContent(sql, { apply: true }),
        backfillContent(other, { apply: true }),
      ]);
      expect(results.map((report) => report.rowsUpdated).sort()).toEqual([
        0, 1,
      ]);
      const [row] = await sql`select title from document`;
      expect(decryptField("document.title", row.title)).toBe("Shared");
    } finally {
      await other.end();
    }
  });

  it("requires the previous key to rotate, regenerates lookup digests and leaves current fields untouched", async () => {
    const name = encryptField("user.name", "Current name");
    const email = "person@example.test";
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", old);
    const previous = encryptField("user.email", email);
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", current);
    await sql`insert into "user" (id, name, email, image) values ('text id', ${name}, ${previous}, 'avatar')`;
    await expect(backfillContent(sql, { apply: true })).rejects.toThrow(
      /authenticate/,
    );
    await expect(
      backfillContent(sql, {
        oldKey: randomBytes(32).toString("base64"),
        apply: true,
      }),
    ).rejects.toThrow(/authenticate/);
    expect(await backfillContent(sql, { oldKey: old })).toMatchObject({
      rotationFields: 1,
      plaintextFields: 1,
      currentFields: 1,
      rowsUpdated: 0,
    });
    expect((await sql`select email from "user"`)[0].email).toBe(previous);
    expect(
      await backfillContent(sql, { apply: true, oldKey: old }),
    ).toMatchObject({
      rotationFields: 1,
      rowsUpdated: 1,
    });
    const [rotated] = await sql`select * from "user"`;
    expect(rotated.name).toBe(name);
    expect(decryptField("user.image", rotated.image)).toBe("avatar");
    expect(decryptField("user.email", rotated.email)).toBe(email);
    expect(rotated.email_lookup).toBe(lookupDigest("user.email", email));
    expect(
      await backfillContent(sql, { apply: true, oldKey: old }),
    ).toMatchObject({ rowsUpdated: 0 });
  });

  it.each(["ed1:malformed", "ed245:unknown"])(
    "rolls back earlier writes for reserved envelope %s",
    async (bad) => {
      await sql`insert into "user" (id, name) values ('test', 'Unchanged')`;
      await sql`insert into comment_message (id, body) values (${randomUUID()}, ${bad})`;
      await expect(
        backfillContent(sql, { apply: true, oldKey: old }),
      ).rejects.toThrow("comment_message.body");
      expect((await sql`select name from "user"`)[0].name).toBe("Unchanged");
      expect((await sql`select body from comment_message`)[0].body).toBe(bad);
    },
  );

  it.each(["plaintext and current", "plaintext and old", "old and current"])(
    "detects duplicate slugs in %s representations and rolls back without revealing the slug",
    async (scenario) => {
      const slug = "private-identity";
      const encrypted = encryptField("workspace.slug", slug);
      vi.stubEnv("CONTENT_ENCRYPTION_KEY", old);
      const previous = encryptField("workspace.slug", slug);
      vi.stubEnv("CONTENT_ENCRYPTION_KEY", current);
      const first = scenario.startsWith("plaintext") ? slug : previous;
      const last = scenario.endsWith("current") ? encrypted : previous;
      await sql`insert into "user" (id, name) values ('earlier', 'Unchanged')`;
      await sql`insert into workspace (id, slug) values (${randomUUID()}, ${first}), (${randomUUID()}, ${last})`;
      for (const apply of [false, true]) {
        await expect(
          backfillContent(sql, { apply, oldKey: old }),
        ).rejects.toThrow(
          /^Duplicate lookup for workspace\.slug\. Reconcile conflicting rows before running the migration again\.$/,
        );
        expect((await sql`select name from "user"`)[0].name).toBe("Unchanged");
        const values = (await sql`select slug from workspace`).map(
          (row) => row.slug,
        );
        expect(values.sort()).toEqual([first, last].sort());
      }
    },
  );

  it("validates both keys even with no existing rows", async () => {
    await expect(backfillContent(sql, { oldKey: "not a key" })).rejects.toThrow(
      "OLD_CONTENT_ENCRYPTION_KEY",
    );
    await expect(backfillContent(sql, { oldKey: current })).rejects.toThrow(
      /different/,
    );
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", "");
    await expect(backfillContent(sql)).rejects.toThrow(
      "CONTENT_ENCRYPTION_KEY",
    );
  });

  it("runs the CLI against the private schema, requires opt-in, and logs only counts and safe errors", async () => {
    function cli(...args: string[]) {
      const result = spawnSync("bun", ["scripts/encrypt.ts", ...args], {
        env: {
          ...process.env,
          DATABASE_URL: databaseUrl,
          VERCEL_ENV: "",
          CONTENT_ENCRYPTION_KEY: current,
          OLD_CONTENT_ENCRYPTION_KEY: "",
        },
        encoding: "utf8",
      });
      const output = result.stdout + result.stderr;
      expect(output).not.toContain("private draft");
      expect(output).not.toContain(current);
      expect(output).not.toContain(databaseUrl);
      return { status: result.status, output };
    }
    await sql`insert into document (id, title) values (${randomUUID()}, 'private draft')`;
    expect(cli()).toMatchObject({
      status: 0,
      output: expect.stringContaining("Dry run"),
    });
    expect(cli("--apply", "--rotate").status).toBe(1);
    expect(cli("--apply", "--unexpected").status).toBe(1);
    expect((await sql`select title from document`)[0].title).toBe(
      "private draft",
    );
    expect(cli("--apply").status).toBe(0);
    expect(
      decryptField(
        "document.title",
        (await sql`select title from document`)[0].title,
      ),
    ).toBe("private draft");
    await sql`update document set title = 'ed1:private draft'`;
    expect(cli("--apply")).toMatchObject({
      status: 1,
      output: expect.stringContaining("document.title"),
    });
  });
});
