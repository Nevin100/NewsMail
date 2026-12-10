-- NewsMail D1 schema — mirrors the 4 Mongoose models from the original.
-- ids are UUID strings (D1 has no ObjectId) — createdAt/updatedAt are ISO
-- strings so JSON responses match the old Mongoose shape exactly.
-- The original Admin model had NO timestamps; admins has none here either.
-- Apply with:  wrangler d1 execute newsmail-db --remote --file=./schema.sql
-- (or --local for local dev)

CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  sourceUrl TEXT NOT NULL,
  title TEXT NOT NULL,
  link TEXT NOT NULL,
  summary TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_articles_createdAt ON articles (createdAt DESC);

CREATE TABLE IF NOT EXISTS mails (
  id TEXT PRIMARY KEY,
  mail TEXT NOT NULL UNIQUE,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mails_createdAt ON mails (createdAt DESC);

CREATE TABLE IF NOT EXISTS newsletters (
  id TEXT PRIMARY KEY,
  html TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_newsletters_createdAt ON newsletters (createdAt DESC);