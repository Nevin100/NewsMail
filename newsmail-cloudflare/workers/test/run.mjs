// End-to-end tests for the NewsMail Worker.
// Runs the real Hono app via app.request() against a D1 shim
// (node:sqlite in-memory) and a mocked global fetch for Groq, Resend
// and RSS feeds. No Cloudflare account needed: `npm test`.
//
// NOTE: beforeEach imports the app module fresh (cache-busting query)
// so the in-memory rate limiters start empty for every test.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createTestDb } from "./d1-shim.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const schemaSql = readFileSync(join(__dirname, "..", "schema.sql"), "utf8");
const rssFixture = readFileSync(join(__dirname, "fixtures", "rss.xml"), "utf8");

// ---- mocked fetch (Groq / Resend / RSS) ----
const calls = { resend: [], groq: [] };
let groqReply = "```html\n<h1>Hi</h1>\n```";
let groqFinishReason = "stop";
let resendShouldFail = false;

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("https://api.groq.com")) {
    calls.groq.push(JSON.parse(init.body));
    return Response.json({
      choices: [{ message: { content: groqReply }, finish_reason: groqFinishReason }],
    });
  }
  if (u.startsWith("https://api.resend.com")) {
    calls.resend.push(JSON.parse(init.body));
    if (resendShouldFail) {
      return Response.json(
        { error: { message: "Invalid API key" } },
        { status: 401 },
      );
    }
    return Response.json({ data: { id: "re_test123" } });
  }
  if (u === "https://example.com/feed") {
    return new Response("not found", { status: 404 });
  }
  if (u === "https://example.com/rss") {
    return new Response(rssFixture, {
      headers: { "content-type": "application/rss+xml" },
    });
  }
  if (u === "https://example.com/blog") {
    return new Response("<html><body>not rss</body></html>", {
      headers: { "content-type": "text/html" },
    });
  }
  if (u.startsWith("https://direct.example")) {
    // Feed variants 404; the URL itself IS the RSS feed.
    const isFeedVariant = /\/((feed|rss)(\.xml)?)$/.test(u);
    if (isFeedVariant) return new Response("not found", { status: 404 });
    return new Response(rssFixture, {
      headers: { "content-type": "application/rss+xml" },
    });
  }
  if (u.startsWith("https://dead.example")) {
    // Feed variants 404; the page itself is plain HTML, not RSS.
    const isFeedVariant = /\/((feed|rss)(\.xml)?)$/.test(u);
    return new Response("<html><body>not rss</body></html>", {
      status: isFeedVariant ? 404 : 200,
      headers: { "content-type": "text/html" },
    });
  }
  throw new Error("unexpected fetch in test: " + u);
};

let app = (await import("../src/index.js")).default;

// Fresh app instance per test (cache-busting import) so the in-memory
// rate limiters start empty for every test — otherwise login attempts
// accumulate across tests and trip the 10/15min login limiter.
let appCounter = 0;
beforeEach(async () => {
  appCounter += 1;
  app = (await import(`../src/index.js?instance=${appCounter}`)).default;
});

function makeEnv() {
  return {
    DB: createTestDb(schemaSql),
    JWT_SECRET: "test-jwt-secret-0123456789abcdef",
    GROQ_API_KEY: "test-groq-key",
    RESEND_API_KEY: "test-resend-key",
  };
}

const json = (obj) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(obj),
});

async function seedAdmin(env, email = "admin@newsmail.test", password = "password123") {
  const { hashPassword } = await import("../src/lib/password.js");
  const hash = await hashPassword(password);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO admins (id, email, password) VALUES (?, ?, ?)",
  )
    .bind(id, email, hash)
    .run();
  return { id, email, password };
}

async function loginCookie(env, email, password) {
  const res = await app.request(
    "/api/admin/admin-login",
    json({ email, password }),
    env,
  );
  assert.equal(res.status, 200, "login should succeed in helper");
  const setCookie = res.headers.get("set-cookie") || "";
  return setCookie.split(";")[0]; // "jwt=..."
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- tests ----

test("GET /api/health returns ok", async () => {
  const env = makeEnv();
  const res = await app.request("/api/health", {}, env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "ok");
  assert.ok(body.timestamp);
});

test("GET / returns the hello text", async () => {
  const env = makeEnv();
  const res = await app.request("/", {}, env);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "Hello From the backend");
});

test("subscribe: missing mail 400, valid 200 + welcome mail, duplicate 409", async () => {
  const env = makeEnv();
  calls.resend.length = 0;

  let res = await app.request("/api/news-mail/mails-newsletter", json({}), env);
  assert.equal(res.status, 400);

  res = await app.request(
    "/api/news-mail/mails-newsletter",
    json({ mail: "alice@example.com" }),
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.error, false);
  assert.equal(body.data.mail, "alice@example.com");
  assert.ok(body.data._id);

  await sleep(30); // welcome mail is non-blocking
  assert.equal(calls.resend.length, 1);
  assert.deepEqual(calls.resend[0].to, ["alice@example.com"]);
  assert.equal(calls.resend[0].subject, "Welcome to NewsMailer 🎉");
  assert.match(calls.resend[0].html, /alice@example.com/);

  res = await app.request(
    "/api/news-mail/mails-newsletter",
    json({ mail: "alice@example.com" }),
    env,
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).message, "Mail already subscribed");
});

test("CSV export: header + rows, and header-only when empty", async () => {
  const env = makeEnv();
  let res = await app.request("/api/news-mail/export-csv", {}, env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/csv/);
  assert.match(res.headers.get("content-disposition"), /data\.csv/);
  assert.equal((await res.text()).trim(), "_id,mail,createdAt,updatedAt");

  await app.request("/api/news-mail/mails-newsletter", json({ mail: "a@x.com" }), env);
  await app.request("/api/news-mail/mails-newsletter", json({ mail: "b@x.com" }), env);
  res = await app.request("/api/news-mail/export-csv", {}, env);
  const text = await res.text();
  const lines = text.trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "_id,mail,createdAt,updatedAt");
  assert.ok(text.includes("a@x.com"));
  assert.ok(text.includes("b@x.com"));
});

test("login: validation, unknown admin, wrong password, success", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);

  let res = await app.request(
    "/api/admin/admin-login",
    json({ email: "not-an-email", password: "password123" }),
    env,
  );
  assert.equal(res.status, 400);
  assert.ok(Array.isArray((await res.json()).errors));

  res = await app.request(
    "/api/admin/admin-login",
    json({ email: "admin@newsmail.test", password: "short" }),
    env,
  );
  assert.equal(res.status, 400);

  res = await app.request(
    "/api/admin/admin-login",
    json({ email: "nobody@newsmail.test", password: "password123" }),
    env,
  );
  assert.equal(res.status, 403);
  assert.equal((await res.json()).message, "No Admin matched");

  res = await app.request(
    "/api/admin/admin-login",
    json({ email: admin.email, password: "wrong-password" }),
    env,
  );
  assert.equal(res.status, 400);
  assert.equal((await res.json()).message, "Password Incorrect");

  res = await app.request(
    "/api/admin/admin-login",
    json({ email: admin.email, password: admin.password }),
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.message, "Admin Login SUccessfull");
  assert.equal(body.error, false);
  assert.ok(body.token);
  assert.equal(body.data.email, admin.email);
  assert.ok(body.data._id);
  assert.equal(body.data.password, undefined); // hash must NOT leak (original did)
  assert.match(res.headers.get("set-cookie") || "", /jwt=/);
  assert.match(res.headers.get("set-cookie") || "", /HttpOnly/i);
});

test("verify-token: no cookie 403, valid cookie 200", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);

  let res = await app.request("/api/admin/verify-token", {}, env);
  assert.equal(res.status, 403);

  const cookie = await loginCookie(env, admin.email, admin.password);
  res = await app.request(
    "/api/admin/verify-token",
    { headers: { Cookie: cookie } },
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.message, "Token valid");
  assert.equal(body.admin.email, admin.email);
  assert.equal(body.admin.password, undefined);

  res = await app.request(
    "/api/admin/verify-token",
    { headers: { Cookie: "jwt=garbage.token.here" } },
    env,
  );
  assert.equal(res.status, 401);
});

test("get-mails: protected, returns list", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  await app.request("/api/news-mail/mails-newsletter", json({ mail: "a@x.com" }), env);

  let res = await app.request("/api/admin/get-mails", {}, env);
  assert.equal(res.status, 403);

  const cookie = await loginCookie(env, admin.email, admin.password);
  res = await app.request("/api/admin/get-mails", { headers: { Cookie: cookie } }, env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].mail, "a@x.com");
});

test("delete-mail: unknown id 403, valid id 200 and gone", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const sub = await (
    await app.request("/api/news-mail/mails-newsletter", json({ mail: "del@x.com" }), env)
  ).json();
  const cookie = await loginCookie(env, admin.email, admin.password);

  let res = await app.request(
    "/api/admin/delete-mail/does-not-exist",
    { method: "DELETE", headers: { Cookie: cookie } },
    env,
  );
  assert.equal(res.status, 403);

  res = await app.request(
    `/api/admin/delete-mail/${sub.data._id}`,
    { method: "DELETE", headers: { Cookie: cookie } },
    env,
  );
  assert.equal(res.status, 200);

  res = await app.request("/api/admin/get-mails", { headers: { Cookie: cookie } }, env);
  assert.equal((await res.json()).data.length, 0);
});

test("delete-mails: wipes all subscribers", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  await app.request("/api/news-mail/mails-newsletter", json({ mail: "a@x.com" }), env);
  await app.request("/api/news-mail/mails-newsletter", json({ mail: "b@x.com" }), env);
  const cookie = await loginCookie(env, admin.email, admin.password);

  const res = await app.request(
    "/api/admin/delete-mails",
    { method: "DELETE", headers: { Cookie: cookie } },
    env,
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).error, false); // original wrongly said true

  const list = await app.request(
    "/api/admin/get-mails",
    { headers: { Cookie: cookie } },
    env,
  );
  assert.equal((await list.json()).data.length, 0);
});

test("logout: clears the jwt cookie", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);
  const res = await app.request(
    "/api/admin/admin-logout",
    { method: "POST", headers: { Cookie: cookie } },
    env,
  );
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie") || "", /Max-Age=0/i);
});

test("scrape: no url 400; RSS fixture via /feed fallback saves 5 of 7", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);

  let res = await app.request(
    "/api/articles/scrape",
    { ...json({}), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  assert.equal(res.status, 400);

  res = await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://example.com/blog" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.data.length, 5); // sliced to 5, link-less item skipped
  assert.equal(body.data[0].title, "First Article");
  assert.equal(body.data[0].link, "https://example.com/1");
  assert.ok(!body.data[0].summary.includes("<")); // tags stripped
  assert.equal(body.data[0].sourceUrl, "https://example.com/blog");

  const list = await app.request("/api/articles/total-articles", {}, env);
  assert.equal((await list.json()).data.length, 5);
});

test("scrape: a feed URL pasted directly is parsed (content sniffing)", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);
  // All /feed variants 404; the URL itself returns RSS. The original
  // returned "No articles found" here — the port detects feed by content.
  const res = await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://direct.example/only.xml" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.length, 5);
  assert.equal(body.data[0].title, "First Article");
});

test("scrape: non-RSS page returns 404, and scrape needs auth", async () => {
  const env = makeEnv();
  // No cookie at all -> 403 (protected, unlike the original)
  let res = await app.request(
    "/api/articles/scrape",
    json({ url: "https://dead.example/blog" }),
    env,
  );
  assert.equal(res.status, 403);

  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);
  // dead.example: every feed variant 404s, the page itself is HTML.
  // No articles found -> 404, same as the original.
  res = await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://dead.example/blog" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  assert.equal(res.status, 404);
  assert.equal((await res.json()).message, "No articles found");
});

test("generate-newsletter: no articles 404; with articles calls Groq and saves", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);
  calls.groq.length = 0;

  let res = await app.request(
    "/api/admin/generate-newsletter",
    { method: "POST", headers: { Cookie: cookie } },
    env,
  );
  assert.equal(res.status, 404);

  await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://example.com/blog" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );

  res = await app.request(
    "/api/admin/generate-newsletter",
    { method: "POST", headers: { Cookie: cookie } },
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.html, "<h1>Hi</h1>"); // ```html fences stripped
  assert.equal(body.data.html, "<h1>Hi</h1>");
  assert.equal(calls.groq.length, 1);
  assert.equal(calls.groq[0].model, "openai/gpt-oss-120b");
  assert.equal(calls.groq[0].temperature, 0.4);
  assert.equal(calls.groq[0].max_tokens, 8000);
  assert.match(JSON.stringify(calls.groq[0].messages), /First Article/);

  const list = await app.request("/api/articles/total-newsletter-formats", {}, env);
  const saved = await list.json();
  assert.equal(saved.data.length, 1);
  assert.equal(saved.data[0].html, "<h1>Hi</h1>");
});

test("generate-newsletter: empty Groq reply is a 500", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);
  await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://example.com/blog" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  groqReply = "   ";
  try {
    const res = await app.request(
      "/api/admin/generate-newsletter",
      { method: "POST", headers: { Cookie: cookie } },
      env,
    );
    assert.equal(res.status, 500);
  } finally {
    groqReply = "```html\n<h1>Hi</h1>\n```";
  }
});

test("generate-newsletter: truncated Groq reply (finish_reason=length) is a 500 and saves nothing", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);
  await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://example.com/blog" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  groqFinishReason = "length";
  try {
    const res = await app.request(
      "/api/admin/generate-newsletter",
      { method: "POST", headers: { Cookie: cookie } },
      env,
    );
    assert.equal(res.status, 500);
    const list = await app.request("/api/articles/total-newsletter-formats", {}, env);
    assert.equal((await list.json()).data.length, 0);
  } finally {
    groqFinishReason = "stop";
  }
});

test("send-newsletter: auth, validation, dispatch with latest HTML", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  calls.resend.length = 0;

  let res = await app.request(
    "/api/admin/send-newsletter",
    json({ bcc: ["a@x.com"], subject: "Hi" }),
    env,
  );
  assert.equal(res.status, 403); // no cookie

  const cookie = await loginCookie(env, admin.email, admin.password);
  res = await app.request(
    "/api/admin/send-newsletter",
    { ...json({}), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  assert.equal(res.status, 400); // missing to/bcc + subject

  res = await app.request(
    "/api/admin/send-newsletter",
    { ...json({ bcc: ["a@x.com"], subject: "Hi" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  assert.equal(res.status, 400); // no newsletter HTML saved yet

  // Generate one, then send without explicit html -> uses latest saved.
  await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://example.com/blog" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  await app.request(
    "/api/admin/generate-newsletter",
    { method: "POST", headers: { Cookie: cookie } },
    env,
  );
  res = await app.request(
    "/api/admin/send-newsletter",
    { ...json({ bcc: ["a@x.com", "b@x.com"], subject: "Daily" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).message, "Newsletter dispatch started");

  await sleep(30);
  const send = calls.resend[calls.resend.length - 1];
  assert.deepEqual(send.bcc, ["a@x.com", "b@x.com"]);
  assert.equal(send.subject, "Daily");
  assert.equal(send.html, "<h1>Hi</h1>");
});

test("send-newsletter: Resend failure still returns 200 (non-blocking, like original)", async () => {
  const env = makeEnv();
  const admin = await seedAdmin(env);
  const cookie = await loginCookie(env, admin.email, admin.password);
  await app.request(
    "/api/articles/scrape",
    { ...json({ url: "https://example.com/blog" }), headers: { Cookie: cookie, "content-type": "application/json" } },
    env,
  );
  await app.request(
    "/api/admin/generate-newsletter",
    { method: "POST", headers: { Cookie: cookie } },
    env,
  );
  resendShouldFail = true;
  try {
    const res = await app.request(
      "/api/admin/send-newsletter",
      { ...json({ to: "solo@x.com", subject: "Hi", html: "<p>x</p>" }), headers: { Cookie: cookie, "content-type": "application/json" } },
      env,
    );
    assert.equal(res.status, 200);
  } finally {
    resendShouldFail = false;
  }
});

test("CORS: allowed origin reflected with credentials, other origin not", async () => {
  const env = makeEnv();
  let res = await app.request(
    "/api/health",
    { headers: { Origin: "https://newsmail.nevinbali.me" } },
    env,
  );
  assert.equal(res.headers.get("access-control-allow-origin"), "https://newsmail.nevinbali.me");
  assert.equal(res.headers.get("access-control-allow-credentials"), "true");

  res = await app.request("/api/health", { headers: { Origin: "https://evil.example" } }, env);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("unknown route is 404", async () => {
  const env = makeEnv();
  const res = await app.request("/api/nope", {}, env);
  assert.equal(res.status, 404);
});

test("rate limit: 11th login attempt in 15 min is 429 (fresh app instance)", async () => {
  const env = makeEnv();
  await seedAdmin(env);
  let lastStatus = 0;
  for (let i = 0; i < 11; i++) {
    const res = await app.request(
      "/api/admin/admin-login",
      json({ email: "admin@newsmail.test", password: "wrong-password" }),
      env,
    );
    lastStatus = res.status;
    await res.text(); // drain body
  }
  assert.equal(lastStatus, 429);
});
