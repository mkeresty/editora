import type { Page } from "@playwright/test";
import postgres from "postgres";
import { encryptField, lookupDigest } from "../src/db/encryption";
import { documentText, expect, signUp, test } from "./fixtures";

const original = "This are clear";
const replacement = "This is clear";
const context = "Context stays private.";

async function openSelection(page: Page) {
  await page.bringToFront();
  const editor = page.locator(".tiptap-prose");
  await expect(editor).toBeEditable();
  const paragraph = editor.locator("p").first();
  await expect(paragraph).toContainText(original);
  // Peer cursor widgets can consume arrow keys without extending the text.
  // Select until the requested passage is highlighted, including when a
  // presence update lands between focus and the first keystroke.
  await expect(async () => {
    await paragraph.click({ position: { x: 1, y: 10 }, timeout: 2000 });
    for (let i = 0; i < original.length + 6; i++) {
      await page.keyboard.press("Shift+ArrowRight");
      const selected = await page.evaluate(
        () => window.getSelection()?.toString() ?? "",
      );
      if (selected === original) break;
      if (!original.startsWith(selected))
        throw new Error("Selection left the passage");
    }
    await expect(
      page.getByRole("button", { name: "Add comment", exact: true }),
    ).toBeVisible({ timeout: 1500 });
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      original,
    );
  }).toPass({ timeout: 10000 });
  await page.getByRole("button", { name: "Comments", exact: true }).click();
  return page.getByRole("dialog", { name: "Comments" });
}

for (const stale of [false, true]) {
  test(
    stale
      ? "a peer edit blocks approval and the reviewer can dismiss the proposal"
      : "a workspace owner requests a scoped copyedit and a second editor reviews it",
    async ({ page, browser }) => {
      test.skip(
        process.env.E2E_HOSTED_AUTH === "1" ||
          process.env.E2E_EXTERNAL_SERVER === "1",
        "Requires the isolated HTTPS adapter and database",
      );
      const database = process.env.TEST_DATABASE_URL;
      const workspace = process.env.EDITORIAL_TEST_WORKSPACE;
      if (
        !workspace ||
        !database ||
        !["127.0.0.1", "localhost", "[::1]"].includes(
          new URL(database).hostname,
        )
      )
        throw new Error("Suggestions require the loopback test setup");

      const sql = postgres(database, { max: 1, prepare: false });
      const reviewer = await browser.newPage();
      const documentId = crypto.randomUUID();
      let created = false;
      try {
        const first = await signUp(page, "Sam Owner");
        const second = await signUp(reviewer, "Rose Editor");
        const [owner] =
          await sql`select id from "user" where email_lookup = ${lookupDigest("user.email", first)}`;
        const [member] =
          await sql`select id from "user" where email_lookup = ${lookupDigest("user.email", second)}`;
        await sql`insert into workspace (id, name, slug, created_by) values (
      ${workspace}, ${encryptField("workspace.name", "Copy desk")},
      ${encryptField("workspace.slug", workspace)}, ${owner.id})`;
        created = true;
        await sql`insert into workspace_member (workspace_id, user_id, role) values
      (${workspace}, ${owner.id}, 'owner'), (${workspace}, ${member.id}, 'member')`;
        await sql`insert into document (id, workspace_id, title, content_md, created_by, updated_by) values (
      ${documentId}, ${workspace}, ${encryptField("document.title", "Review draft")},
      ${encryptField("document.content_md", original + "\n\n" + context)}, ${owner.id}, ${owner.id})`;

        const path = "/app/doc/" + documentId;
        await Promise.all([page.goto(path), reviewer.goto(path)]);
        await expect(reviewer.locator(".tiptap-prose")).toBeEditable();
        const sheet = await openSelection(page);
        await expect(sheet).toContainText("127.0.0.1:3199");
        const request = sheet.getByRole("button", { name: "Request copyedit" });
        const badge = reviewer.getByRole("button", {
          name: "Copyeditor",
          exact: true,
        });
        if (!stale) {
          await request.click();
          await expect(badge).toBeVisible();
          await badge.click();
          const active = reviewer.getByRole("region", {
            name: "Active copyedit",
          });
          await expect(active).toContainText(original);
          await expect(active).not.toContainText(context);
          await expect(active.getByText("Cancel copyedit")).toHaveCount(0);
          await active.getByText("Show passage").click();
          await expect
            .poll(() =>
              reviewer.evaluate(() => window.getSelection()?.toString()),
            )
            .toBe(original);
          await sheet.getByRole("button", { name: "Cancel copyedit" }).click();
          await expect(badge).toHaveCount(0);
          await expect(request).toBeEnabled();
          await expect(sheet.getByRole("article")).toHaveCount(0);
        }
        await request.click();
        await expect(badge).toBeVisible();
        await expect(sheet.getByRole("article")).toContainText(replacement);
        await expect(page.locator(".tiptap-prose")).toContainText(original);
        await page.keyboard.press("Escape");

        await expect(badge).toHaveCount(0);
        const review = await openSelection(reviewer);
        await expect(
          review.getByRole("button", { name: "Request copyedit" }),
        ).toHaveCount(0);
        await expect(review.getByRole("article")).toContainText(
          "Copyedit suggestion",
        );
        await expect(review.getByRole("article")).toContainText("Sam Owner");
        const approve = review.getByRole("button", {
          name: "Approve and apply",
        });
        const editor = page.locator(".tiptap-prose");
        const peerEditor = reviewer.locator(".tiptap-prose");
        const expected = stale
          ? "Superseded by a peer"
          : replacement + "\n" + context;
        if (stale) {
          await editor.fill(expected);
          await expect.poll(() => documentText(peerEditor)).toBe(expected);
          await approve.click();
          await expect(
            reviewer.getByText(/The original passage changed/),
          ).toBeVisible();
          await expect(approve).toBeEnabled();
          await review
            .getByRole("button", { name: "Dismiss", exact: true })
            .click();
        } else {
          await approve.click();
        }
        await expect(review.getByRole("article")).toContainText(
          stale ? "Dismissed" : "Approved",
        );
        await expect(review.getByRole("article")).toContainText("Rose Editor");
        await expect.poll(() => documentText(editor)).toBe(expected);
        await expect.poll(() => documentText(peerEditor)).toBe(expected);
        await expect(
          (stale ? page : reviewer).getByText(/Saved \d/),
        ).toBeVisible({
          timeout: 15_000,
        });
        await page.reload();
        await expect.poll(() => documentText(editor)).toBe(expected);
        const [saved] =
          await sql`select decision, suggestion from comment_thread where document_id = ${documentId}`;
        expect(saved.decision).toBe(stale ? "dismissed" : "approved");
        expect(saved.suggestion).toMatch(/^ed1:/);
        expect(saved.suggestion).not.toContain(replacement);
      } finally {
        await reviewer.close();
        await page.goto("/app");
        if (created) await sql`delete from workspace where id = ${workspace}`;
        await sql.end();
      }
    },
  );
}
