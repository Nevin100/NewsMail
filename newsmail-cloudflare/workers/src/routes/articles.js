// Article routes — port of Backend/src/Routes/article.routes.js.
// scrape is now behind verifyToken (it was open in the original; the only
// frontend caller is the admin ScrapeWebsite page, so this is safe).
// total-articles / total-newsletter-formats stay public read endpoints,
// same as the original. One latent original bug fixed: the total-articles
// catch block logged `err` while the parameter was named `error`
// (ReferenceError on any DB failure).

import { Hono } from "hono";
import { dbAll, dbRun, newId, nowIso, toApiList } from "../db.js";
import { verifyToken } from "../auth.js";
import { scrapeTechNews } from "../lib/scrape.js";

const articles = new Hono();

// POST /api/articles/scrape
articles.post("/scrape", verifyToken, async (c) => {
  const { url } = await c.req.json().catch(() => ({}));
  if (!url) {
    return c.json({ error: true, message: "URL is required" }, 400);
  }

  try {
    const found = await scrapeTechNews(url);

    if (!found.length) {
      return c.json({ error: true, message: "No articles found" }, 404);
    }

    const now = nowIso();
    const saved = [];
    for (const a of found) {
      const id = newId();
      await dbRun(
        c.env.DB,
        "INSERT INTO articles (id, sourceUrl, title, link, summary, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        a.sourceUrl,
        a.title,
        a.link,
        a.summary ?? null,
        now,
        now,
      );
      saved.push({
        _id: id,
        sourceUrl: a.sourceUrl,
        title: a.title,
        link: a.link,
        summary: a.summary ?? null,
        createdAt: now,
        updatedAt: now,
      });
    }
    return c.json({
      success: true,
      message: "Scraped and saved successfully",
      data: saved,
    });
  } catch (err) {
    console.error("Scrape+Save Error:", err.message);
    return c.json({ error: true, message: "Scrape failed" }, 500);
  }
});

// GET /api/articles/total-articles
articles.get("/total-articles", async (c) => {
  try {
    const rows = await dbAll(
      c.env.DB,
      "SELECT id, sourceUrl, title, link, summary, createdAt, updatedAt FROM articles ORDER BY createdAt DESC",
    );
    return c.json({
      message: "Articles recieved",
      data: toApiList(rows),
      error: false,
    });
  } catch (error) {
    console.error("Error Occured:", error.message);
    return c.json({ error: true, message: "internal Server Issue" }, 500);
  }
});

// GET /api/articles/total-newsletter-formats
articles.get("/total-newsletter-formats", async (c) => {
  try {
    const rows = await dbAll(
      c.env.DB,
      "SELECT id, html, createdAt, updatedAt FROM newsletters ORDER BY createdAt DESC",
    );
    return c.json({
      message: "Newsletters recieved",
      data: toApiList(rows),
      error: false,
    });
  } catch (error) {
    console.error("Error Occured:", error.message);
    return c.json({ error: true, message: "internal Server Issue" }, 500);
  }
});

export default articles;