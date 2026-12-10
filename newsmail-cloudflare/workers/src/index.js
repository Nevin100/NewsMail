// NewsMail API — Hono + Cloudflare D1.
// Port of the original Express backend (Backend/src/index.js).
//
// What changed vs the original:
// - No server: no app.listen, no dotenv, no DB connect on boot.
//   D1 is bound as env.DB by Wrangler.
// - No self-ping: Workers don't sleep, so the 10-minute Render
//   keep-alive interval is deleted, not ported.
// - No json2csv / axios / express / mongoose: fetch + cheerio + plain JS.
// - CORS allowlist drops the dead Vercel deployment
//   (https://news-mail.vercel.app) — Pages origin is newsmail.nevinbali.me.
// - Rate limiting is the in-Worker limiter (see src/lib/rate-limit.js).

import { Hono } from "hono";
import { cors } from "hono/cors";
import { createLimiter } from "./lib/rate-limit.js";
import adminRoutes from "./routes/admin.js";
import articleRoutes from "./routes/articles.js";
import mailRoutes from "./routes/mail.js";

const app = new Hono();

app.use(
  "*",
  cors({
    origin: ["http://localhost:5173", "https://newsmail.nevinbali.me"],
    credentials: true,
    allowHeaders: ["Content-Type", "Authorization"],
    exposeHeaders: ["Content-Disposition"],
    maxAge: 86400,
  }),
);

// General limiter: 100 requests / 15 min (same as the original apiLimiter).
app.use(
  "*",
  createLimiter({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: { error: true, message: "Too Many requests, Please try again Later" },
  }),
);

// Login limiter: 10 attempts / 15 min (same as the original authLimiter).
// Applied inside the admin router file? No — Hono mounts the router as a
// whole, so the per-route limiter lives here, wrapping only /admin-login.
import { createLoginLimiter } from "./lib/rate-limit.js";
app.use("/api/admin/admin-login", createLoginLimiter());

app.route("/api/news-mail", mailRoutes);
app.route("/api/admin", adminRoutes);
app.route("/api/articles", articleRoutes);

app.get("/", (c) => c.text("Hello From the backend"));

// Health check endpoint
app.get("/api/health", (c) =>
  c.json({ status: "ok", timestamp: new Date().toISOString() }),
);

app.notFound((c) => c.json({ error: true, message: "Not found" }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: true, message: "Internal Server Error" }, 500);
});

export default app;