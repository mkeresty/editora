import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { config, proxy } from "@/proxy";

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => {
    throw new Error("OAuth must not redirect to login");
  },
}));

it("keeps the POST origin check intact and forwards callback sessions without login redirects", async () => {
  const app = "https://app.example.com";
  const url = app + "/api/github/callback?code=sensitive&state=random";
  expect(
    unstable_doesMiddlewareMatch({ config, url: app + "/api/github/connect" }),
  ).toBe(false);
  expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);

  const response = await proxy(
    new NextRequest(url, {
      headers: { referer: "https://github.com/", cookie: "session=test" },
    }),
  );
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("x-middleware-request-origin")).toBe(app);
  expect(response.headers.get("x-middleware-request-cookie")).toBe(
    "session=test",
  );
});
