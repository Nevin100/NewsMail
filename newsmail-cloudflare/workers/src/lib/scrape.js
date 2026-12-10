// RSS scraping — port of Backend/src/Lib/scrape.js.
// Same behaviour: try /feed, /rss, /feed.xml, /rss.xml, then the URL itself,
// 10 s timeout, UA header, parse items/entries, max 5 articles.
// Uses fetch (native in Workers) + cheerio (pure JS — verified working
// under the Workers runtime in the test run; see ../README.md).
// NOTE: like the original, a plain HTML page (not RSS) yields no articles.

import * as cheerio from "cheerio";

export async function scrapeTechNews(siteUrl) {
  try {
    const base = new URL(siteUrl);
    const rssVariants = [
      `${base.origin}/feed`,
      `${base.origin}/rss`,
      `${base.origin}/feed.xml`,
      `${base.origin}/rss.xml`,
      siteUrl,
    ];

    let data = null;
    let isRSS = false;

    for (const feedUrl of rssVariants) {
      try {
        const res = await fetch(feedUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) continue;
        data = await res.text();
        // FIX vs the original: the original decided RSS-ness by URL only
        // (isRSS = feedUrl !== siteUrl), so pasting a feed URL directly
        // returned nothing — the feed body was fetched but never parsed.
        // Detect by content as well: an XML/RSS/Atom body is a feed
        // whichever variant matched.
        isRSS =
          feedUrl !== siteUrl ||
          /^\s*(<\?xml|<rss[\s>]|<feed[\s>])/.test(data);
        break;
      } catch {
        continue;
      }
    }

    if (!data) return [];

    const $ = cheerio.load(data, { xmlMode: isRSS });
    const articles = [];

    if (isRSS) {
      $("item, entry").each((i, el) => {
        const title = $(el).find("title").first().text().trim();
        const link =
          $(el).find("link").first().text().trim() ||
          $(el).find("link").first().attr("href");
        const summary =
          $(el).find("description, summary, content").first().text().trim() ||
          "No summary available.";

        if (title && link) {
          articles.push({
            title,
            link: link.replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
            summary: summary
              .replace(/<[^>]*>/g, "")
              .slice(0, 200)
              .trim(),
            sourceUrl: siteUrl,
          });
        }
      });
    }

    return articles.slice(0, 5);
  } catch (error) {
    console.error("Scraping failed:", error.message);
    return [];
  }
}