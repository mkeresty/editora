import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { documentText, expect, signUp, test } from "./fixtures";
import { createDocument, invite, join, placeAtEnd } from "./room-fixture";

// No test-only routes or process management in either deployed service. The
// test can only stop the local child it launched itself, never an existing PID.
test("two writers merge offline changes after a room process crash and cold reload", async ({
  page: a,
  browser,
  baseURL,
}) => {
  test.setTimeout(150_000);
  const secret = process.env.EDITORIAL_TEST_ROOM_SECRET;
  if (
    process.env.E2E_RESTART !== "1" ||
    !secret ||
    !baseURL ||
    !/^http:\/\/localhost:\d+$/.test(baseURL)
  )
    throw new Error("Run with E2E_RESTART=1 on the local fixture stack.");

  let room: ChildProcess | undefined;
  async function start() {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "server/collab.ts"],
      {
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "test",
          PORT: "1999",
          APP_URL: baseURL,
          COLLAB_API_SECRET: secret,
        },
        stdio: ["ignore", "inherit", "inherit"],
      },
    );
    room = child;
    await expect
      .poll(
        async () => {
          const response = await fetch("http://127.0.0.1:1999/healthz", {
            signal: AbortSignal.timeout(6000),
          }).catch(() => null);
          return (
            !!response?.ok &&
            child.exitCode === null &&
            child.signalCode === null
          );
        },
        {
          timeout: 30000,
          message: "Fresh room process must authenticate to app storage",
        },
      )
      .toBe(true);
  }
  async function crash() {
    if (!room || room.exitCode !== null || room.signalCode !== null) return;
    const stopped = once(room, "exit");
    room.kill("SIGKILL");
    await stopped;
    room = undefined;
  }

  const b = await browser.newPage();
  const errors: string[] = [];
  b.on("pageerror", (error) => errors.push(error.message));
  const pages = [a, b];
  const editors = pages.map((page) => page.locator(".tiptap-prose"));
  try {
    await start();
    const url = await createDocument(a);
    await editors[0].pressSequentially("Durable baseline");
    await expect(a.getByText(/Saved \d/)).toBeVisible();
    const link = await invite(a);
    await signUp(b, "Bob Writer");
    await join(b, link);
    await b.goto(url);
    await expect(editors[1]).toContainText("Durable baseline");
    await expect(a.getByTitle("Bob Writer", { exact: true })).toBeVisible();

    await crash();
    await Promise.all(
      pages.map(async (page, index) => {
        await expect(
          page.getByRole("button", { name: "Retry connection" }),
        ).toBeVisible();
        await placeAtEnd(editors[index]);
        await page.keyboard.insertText(
          index === 0 ? " owner change" : " peer change",
        );
        await expect(
          page.getByText("Unsaved changes", { exact: true }),
        ).toBeVisible();
      }),
    );

    await start();
    for (const editor of editors) {
      await expect
        .poll(() => documentText(editor), { timeout: 35000 })
        .toContain("owner change");
      await expect
        .poll(() => documentText(editor), { timeout: 35000 })
        .toContain("peer change");
    }
    const merged = await documentText(editors[0]);
    expect(merged).toMatch(
      /^Durable baseline( owner change peer change| peer change owner change)$/,
    );
    await expect.poll(() => documentText(editors[1])).toBe(merged);
    for (const page of pages)
      await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 20000 });

    // Drop both client copies and all room memory to prove DB recovery.
    await Promise.all(pages.map((page) => page.goto("/app")));
    await crash();
    await start();
    await Promise.all(pages.map((page) => page.goto(url)));
    for (const editor of editors)
      await expect
        .poll(() => documentText(editor), { timeout: 25000 })
        .toBe(merged);
    expect(errors).toEqual([]);
  } finally {
    await crash();
    await b.close();
  }
});
