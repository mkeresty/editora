// Loopback-only test double for the hosted Neon Auth HTTP endpoints used by
// Playwright. The app still uses its normal proxy, cookies and session checks.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createServer as createHttpsServer } from "node:https";
import { readFileSync } from "node:fs";

// Refuse any context beyond the exact synthetic selections used in the test.
if (process.env.FIXTURE_CERT && process.env.FIXTURE_KEY && process.env.FIXTURE_TOKEN) {
  createHttpsServer({
    cert: readFileSync(process.env.FIXTURE_CERT),
    key: readFileSync(process.env.FIXTURE_KEY),
  }, async (request, response) => {
    if (request.url !== "/copyedit" || request.method !== "POST" ||
        request.headers.authorization !== "Bearer " + process.env.FIXTURE_TOKEN) {
      response.writeHead(403).end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body);
    if (Object.keys(input).sort().join() !== "task,text" ||
        input.task !== "copyedit" || input.text !== "This are clear") {
      response.writeHead(400).end();
      return;
    }
    // Keep the task active long enough to inspect it in a second browser.
    await new Promise((resolve) => setTimeout(resolve, 2500));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ replacement: "This is clear" }));
  }).listen(3199, "127.0.0.1");
}

const sessions = new Map();
const resetRequests = new Set();
const cookie = "__Secure-neon-auth.session_token";
createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  const send = (data, status = 200) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(data));
  };
  if (path === "/health") return send({ ok: true });
  const token = (request.headers.cookie || "")
    .split(/; */)
    .find((entry) => entry.startsWith(cookie + "="))
    ?.slice(cookie.length + 1);
  if (path === "/auth/get-session") return send(sessions.get(token) ?? null);

  if (path === "/auth/sign-up/email" && request.method === "POST") {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { name, email } = JSON.parse(body);
    if (!name || !email?.endsWith("@example.com"))
      return send({ message: "Test users only" }, 400);
    const now = new Date();
    const user = {
      id: randomUUID(),
      name,
      email,
      emailVerified: !email.startsWith("legacy-"),
      createdAt: now,
      updatedAt: now,
    };
    const session = {
      id: randomUUID(),
      userId: user.id,
      token: randomUUID(),
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    sessions.set(session.token, { user, session });
    response.setHeader(
      "set-cookie",
      `${cookie}=${session.token}; HttpOnly; Secure; SameSite=Lax; Path=/`,
    );
    return send({ user, token: session.token });
  }
  if (path === "/auth/send-verification-email" && request.method === "POST") {
    const identity = sessions.get(token);
    if (!identity) return send({ message: "Sign in first" }, 401);
    // No email is sent. Only the isolated fixture accepts this test code.
    identity.verificationRequested = true;
    return send({ status: true });
  }
  if (path === "/auth/email-otp/verify-email" && request.method === "POST") {
    const identity = sessions.get(token);
    let body = "";
    for await (const chunk of request) body += chunk;
    const { email, otp } = JSON.parse(body);
    if (
      !identity?.verificationRequested ||
      identity.user.email !== email ||
      otp !== "654321"
    ) {
      return send({ message: "Invalid code" }, 400);
    }
    identity.user.emailVerified = true;
    delete identity.verificationRequested;
    return send({ status: true, user: identity.user });
  }
  if (path === "/auth/forget-password/email-otp" && request.method === "POST") {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { email } = JSON.parse(body);
    if (email.endsWith("@example.com")) resetRequests.add(email);
    return send({ success: true });
  }
  if (path === "/auth/email-otp/reset-password" && request.method === "POST") {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { email, otp, password } = JSON.parse(body);
    if (otp !== "654321" || password.length < 8 || !resetRequests.delete(email))
      return send({ message: "Invalid code" }, 400);
    return send({ success: true });
  }
  if (path === "/auth/sign-out" && request.method === "POST") {
    sessions.delete(token);
    response.setHeader(
      "set-cookie",
      `${cookie}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
    );
    return send({ success: true });
  }
  send({ message: "Unsupported test request" }, 404);
}).listen(3198, "127.0.0.1");
