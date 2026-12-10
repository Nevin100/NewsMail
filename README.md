# NewsMail

NewsMail is a full-stack newsletter platform for collecting subscribers, sourcing tech-news articles, generating newsletter HTML with Groq, and dispatching campaigns from an admin dashboard.

**Live:** frontend at https://newsmail.nevinbali.me (also https://newsmail.pages.dev) · API at https://api.newsmail.nevinbali.me

The project runs entirely on Cloudflare's free tier — no card, no payment anywhere. The React frontend is served by Pages; the API is a Hono Worker backed by D1 (SQLite). The old AWS deployment (suspended 2026-10-23) is gone; `Backend/` and the Docker setup are kept only for local development, they are not deployed anywhere.

<br/>

<img width="1357" height="605" alt="image" src="https://github.com/user-attachments/assets/9e87aac3-7122-41cd-bfb6-c478efefd05b" />

## What it does

- Lets visitors subscribe to the newsletter and sends a welcome email through Resend.
- Provides an admin login backed by JWT cookies and hashed passwords.
- Lets an admin view and manage subscribers, export subscriber data as CSV, and dispatch a newsletter to selected BCC recipients.
- Scrapes an RSS feed or a supplied source URL, normalizes up to five articles, and stores them in D1.
- Uses Groq (`openai/gpt-oss-120b`) to generate responsive HTML newsletter content from saved articles.
- Provides desktop and mobile previews before a campaign is sent.

## Production architecture

```text
Browser
  |
  +-- Cloudflare: authoritative DNS, TLS, CDN and WAF
  |
  +-- newsmail.nevinbali.me  -> Pages -> React/Vite build (Frontend/)
  |
  +-- api.newsmail.nevinbali.me -> Worker (newsmail-cloudflare/workers/)
        |-- Hono API routes
        |-- D1 database (newsmail-db): admins, articles, mails, newsletters
        |-- Groq (newsletter generation) + Resend (email)
```

| Original (AWS, retired) | Current (Cloudflare) |
| --- | --- |
| React + Vite + Nginx on ECS | Cloudflare Pages |
| Express on ECS Fargate | Hono Worker |
| Mongoose + MongoDB | D1 (SQLite) |
| `jsonwebtoken` | `hono/jwt` (Web Crypto) |
| `bcryptjs` | PBKDF2 via WebCrypto (see below) |
| Resend SDK | Resend via `fetch` |
| `json2csv` | Plain-JS CSV builder |
| Render self-ping | Deleted — Workers don't sleep |
| ALB `/api` routing | Worker custom domain `api.newsmail.nevinbali.me` |
| AWS Secrets Manager | `wrangler secret put` |

The frontend receives its API base URL at build time through `VITE_API_URL=https://api.newsmail.nevinbali.me/api`. The Worker returns the same response shapes as the old Express API (`_id`, `createdAt`, `updatedAt`), so the frontend needed no code changes.

## Why PBKDF2, not bcryptjs

Workers free tier allows ~10 ms CPU per request; bcryptjs is pure JS and a cost-12 hash/compare burns ~200 ms, so every login would fail. PBKDF2 via WebCrypto runs natively in a few ms (100k iterations, SHA-256, 16-byte salt). Old MongoDB bcrypt hashes cannot be reused — the admin account is seeded fresh (see Deploy).

## Stack

| Area | Technologies |
| --- | --- |
| Frontend | React 19, Vite, React Router, Redux Toolkit, Tailwind CSS, DaisyUI |
| Backend | Hono, D1 (SQLite), `hono/jwt`, WebCrypto PBKDF2 |
| Data and integrations | Groq API, Resend, Cheerio, `fetch` |
| Delivery and cloud | Cloudflare Pages, Workers, D1, Wrangler |

## Repository layout

```text
.
├── Frontend/                  # React app (Vite) — deployed to Pages
│   └── src/                   # dashboard, pages, Redux API client
├── newsmail-cloudflare/
│   └── workers/               # Hono + D1 backend — deployed as Worker `newsmail-api`
│       ├── src/               # index, auth, db, lib/, routes/
│       ├── scripts/           # seed-admin, migrate-atlas-to-d1
│       ├── test/              # 20 tests (npm test)
│       ├── schema.sql         # D1 tables
│       └── wrangler.toml
├── Backend/                   # legacy Express + Mongoose — local dev only, NOT deployed
├── docker-compose.yml         # legacy local Docker setup
└── .github/workflows/         # deploy.yml (AWS) was deleted — dead credentials
```

## Local development

### 1. API (Worker)

```bash
cd newsmail-cloudflare/workers
npm install
npx wrangler dev          # local Worker + local D1
```

Secrets for local dev go in `workers/.dev.vars` (never commit it). See `workers/.dev.vars.example`.

### 2. Frontend

```bash
cd Frontend
npm install
npm run dev
```

Set `VITE_API_URL=http://localhost:8787/api` for local development against `wrangler dev`.

### 3. Legacy Express backend (optional)

```bash
cd Backend
npm install
npm run dev
```

Needs `Backend/.env` with `MONGO_URI`, `JWT_SECRET`, `GROQ_API_KEY`, `RESEND_API_KEY`. This backend is not deployed; it exists so the original stack can still run locally.

## Deploy

### Worker (API)

```bash
cd newsmail-cloudflare/workers
npm install
npx wrangler login

npx wrangler d1 create newsmail-db   # copy the id into wrangler.toml
npm run db:setup                     # apply schema.sql to remote D1

npm run secret:jwt                   # JWT_SECRET
npm run secret:groq                 # GROQ_API_KEY
npm run secret:resend               # RESEND_API_KEY

node scripts/seed-admin.mjs you@example.com 'your-password' --remote
# run the printed wrangler d1 execute command to insert the admin row

npm run deploy
curl https://api.newsmail.nevinbali.me/api/health
```

### Frontend (Pages)

```bash
cd Frontend
npm install
$env:VITE_API_URL='https://api.newsmail.nevinbali.me/api'   # PowerShell; export on macOS/Linux
npm run build
npx wrangler pages deploy dist --project-name newsmail --branch main
```

`--branch main` matters: deploying from any other branch creates a Preview deployment, not Production. Then add the custom domain in the dashboard: Pages project `newsmail` → Custom domains → `newsmail.nevinbali.me`.

`VITE_API_URL` is baked at build time — changing it needs a rebuild and redeploy.

## Data migration (MongoDB Atlas → D1)

The old data lived in MongoDB Atlas (cluster `newsletter`), not on the dead AWS account, so it survived. `workers/scripts/migrate-atlas-to-d1.mjs` reads `mails`, `articles` and `newsletters` from Atlas and writes `migration.sql` (`INSERT OR IGNORE`); apply it with `npx wrangler d1 execute newsmail-db --remote --file=./migration.sql`. Admins are not migrated (bcrypt vs PBKDF2) — seed fresh instead. Never commit `migration.sql`: it contains subscriber emails.

## API overview

All API routes are mounted below `/api`.

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `POST` | `/api/news-mail/mails-newsletter` | Create a subscription and initiate a welcome email |
| `GET` | `/api/news-mail/export-csv` | Export subscriber data as CSV |
| `POST` | `/api/admin/admin-login` | Authenticate an admin |
| `POST` | `/api/admin/admin-logout` | Clear the admin session cookie |
| `GET` | `/api/admin/get-mails` | List subscribers |
| `DELETE` | `/api/admin/delete-mail/:id` | Delete one subscriber |
| `DELETE` | `/api/admin/delete-mails` | Delete all subscribers |
| `GET` | `/api/admin/verify-token` | Validate the admin session |
| `POST` | `/api/articles/scrape` | Scrape and persist articles from a URL or feed |
| `GET` | `/api/articles/total-articles` | List saved articles |
| `GET` | `/api/articles/total-newsletter-formats` | List saved newsletter HTML documents |
| `POST` | `/api/admin/generate-newsletter` | Generate and save newsletter HTML from recent articles |
| `POST` | `/api/admin/send-newsletter` | Start newsletter dispatch to a recipient or BCC list |

## Security notes

- `get-mails`, `delete-mail`, `delete-mails`, `scrape` and `generate-newsletter` were unauthenticated in the original Express app — they now require the admin JWT.
- Login no longer returns the admin password hash; bad/expired tokens return 401, not 500.
- The API limiter allows 100 requests per 15-minute window; login allows 10 attempts per 15 minutes (per-isolate — a Cloudflare WAF rate rule on `api.newsmail.nevinbali.me` is recommended for real enforcement).
- CORS is credential-enabled with an explicit allowlist. Keep it in sync with production domains.
- Secrets live in `wrangler secret` / local `.dev.vars` only — never in code, never in chat.
- The Worker test suite (`workers/`, `npm test`) covers every route — 20/20 pass.
