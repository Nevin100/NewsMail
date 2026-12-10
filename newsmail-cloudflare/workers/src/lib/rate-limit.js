// Best-effort in-Worker rate limiter.
//
// A Worker isolate only sees a slice of all traffic, so this map is
// per-isolate, not global. It stops casual abuse and keeps the exact
// limits the original had (100/15min general, 10/15min login).
// REAL enforcement: add a Cloudflare WAF rate-limiting rule on
// api.newsmail.nevinbali.me (free plan: 1 rule) — see ../README.md.

export function createLimiter({ windowMs, max, message }) {
  const hits = new Map(); // ip -> { count, resetAt }

  return async (c, next) => {
    const ip =
      c.req.header("cf-connecting-ip") ||
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;

    // Opportunistic cleanup so the map can't grow forever.
    if (hits.size > 10_000) {
      for (const [key, value] of hits) {
        if (now > value.resetAt) hits.delete(key);
      }
    }

    const remaining = Math.max(0, max - entry.count);
    c.header("RateLimit-Limit", String(max));
    c.header("RateLimit-Remaining", String(remaining));
    c.header(
      "RateLimit-Reset",
      String(Math.ceil((entry.resetAt - now) / 1000)),
    );

    if (entry.count > max) {
      c.header(
        "Retry-After",
        String(Math.ceil((entry.resetAt - now) / 1000)),
      );
      return c.json(message, 429);
    }
    await next();
  };
}

// Login limiter: 10 attempts / 15 min (same as the original authLimiter).
export function createLoginLimiter() {
  return createLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: {
      error: true,
      message: "Too many auth attempt requests, Please Try Again Later",
    },
  });
}