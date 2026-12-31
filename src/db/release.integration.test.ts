import { randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";
import { expect, it, vi } from "vitest";
import { prepareHostedStorage } from "./release";

const url = process.env.TEST_DATABASE_URL;
it.skipIf(!url)(
  "blocks an old populated schema before altering defaults or writing migrations",
  async () => {
    const endpoint = new URL(url!);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname))
      throw new Error("Local tests only");
    const name = "release_" + randomUUID().replaceAll("-", "");
    endpoint.searchParams.set("search_path", name);
    const sql = postgres(endpoint.toString(), { onnotice: () => {} });
    await sql`create schema ${sql(name)}`;
    try {
      vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
      await sql`create table "user" (id text primary key)`;
      await sql`insert into "user" values ('legacy')`;
      await expect(prepareHostedStorage(endpoint.toString())).rejects.toThrow(
        "Offline storage upgrade required",
      );
      expect(await sql`select id from "user"`).toMatchObject([
        { id: "legacy" },
      ]);
    } finally {
      vi.unstubAllEnvs();
      await sql`drop schema ${sql(name)} cascade`;
      await sql.end();
    }
  },
);
