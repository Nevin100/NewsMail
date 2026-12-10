# workers/ — NewsMail API on Cloudflare Workers (Hono + D1)

Port of the original Express + Mongoose backend. See the root
[`../README.md`](../README.md) for architecture, deploy steps, and
what still needs Nevin (keys, admin seed, MongoDB data question).

## Files

- `wrangler.toml` — Worker config, D1 binding, custom domain
  `api.newsmail.nevinbali.me`. Replace `database_id` after
  `wrangler d1 create newsmail-db`.
- `schema.sql` — D1 tables for the 4 original Mongoose models.
- `src/index.js` — Hono app: CORS, rate limiters, route mounts, health.
- `src/db.js` — D1 helpers; rows mapped to Mongoose-shaped JSON
  (`_id`, `createdAt`, `updatedAt`).
- `src/auth.js` — JWT (hono/jwt) + httpOnly cookie + verifyToken
  middleware + login-body validation.
- `src/lib/password.js` — PBKDF2 via WebCrypto (NOT bcryptjs — see note
  in the file: bcryptjs would blow the free-tier 10 ms CPU limit).
- `src/lib/rate-limit.js` — per-isolate limiter + login limiter.
- `src/lib/groq.js` — Groq `openai/gpt-oss-120b` call + newsletter
  prompt (verbatim from the original).
- `src/lib/mailer.js` — Resend via fetch + welcome template (CTA link
  updated from the dead Vercel URL to newsmail.nevinbali.me).
- `src/lib/scrape.js` — RSS scrape via fetch + cheerio.
- `src/routes/admin.js` — login/logout, mails, verify-token,
  generate-newsletter, send-newsletter.
- `src/routes/articles.js` — scrape, total-articles,
  total-newsletter-formats.
- `src/routes/mail.js` — subscribe + welcome mail, CSV export.
- `scripts/seed-admin.mjs` — prints the admin hash + insert command.
- `test/` — `node --test` harness (D1 shim over node:sqlite, mocked
  fetch for Groq/Resend/RSS). Run with `npm test`.

## Commands

```bash
npm install
npm test            # unit/integration tests (no Cloudflare account needed)
npm run dev         # wrangler dev --local (local D1 + Miniflare)
npm run db:setup    # apply schema.sql to remote D1
npm run deploy      # wrangler deploy
```
