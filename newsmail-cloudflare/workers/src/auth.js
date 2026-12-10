// Auth: JWT (hono/jwt, Web Crypto) + httpOnly cookie, mirroring the
// original Backend/src/Lib/generateToken.js + Middleware/verifyToken.js.
//
// Original behaviour preserved:
// - JWT payload { userId }, 7-day expiry
// - Cookie "jwt", httpOnly, secure, sameSite None, 7-day maxAge
// - No token -> 403 "No Token Reccieved ", admin not found -> 403
// Deliberate fix: the original caught a bad/expired token as a 500
// ("Internal Server Middleware Issue") because jwt.verify throws.
// Here a bad/expired token is a 401 with the original's (previously
// unreachable) 401 message.

import { sign, verify } from "hono/jwt";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { dbFirst } from "./db.js";

export const COOKIE_NAME = "jwt";
export const SEVEN_DAYS_S = 7 * 24 * 60 * 60;

const COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: "None",
  maxAge: SEVEN_DAYS_S,
  path: "/",
};

export async function createSession(c, userId) {
  const exp = Math.floor(Date.now() / 1000) + SEVEN_DAYS_S;
  const token = await sign({ userId, exp }, c.env.JWT_SECRET);
  setCookie(c, COOKIE_NAME, token, COOKIE_OPTS);
  return token;
}

export function clearSession(c) {
  deleteCookie(c, COOKIE_NAME, COOKIE_OPTS);
}

export async function verifyToken(c, next) {
  const token = getCookie(c, COOKIE_NAME);

  if (!token) {
    return c.json({ message: "No Token Reccieved ", error: true }, 403);
  }

  try {
    const decoded = await verify(token, c.env.JWT_SECRET, "HS256");
    if (!decoded?.userId) {
      return c.json({ message: "Unauthorized Invalid Token Recieved" }, 401);
    }

    const admin = await dbFirst(
      c.env.DB,
      "SELECT id, email FROM admins WHERE id = ?",
      decoded.userId,
    );
    if (!admin) {
      return c.json({ message: "No Admin Credentials Matched", error: true }, 403);
    }

    c.set("admin", { _id: admin.id, email: admin.email });
    await next();
  } catch {
    return c.json({ message: "Unauthorized Invalid Token Recieved" }, 401);
  }
}

// Port of Middleware/validateBody.js (express-validator):
// email must be a valid email (lowercased), password min 6 chars (trimmed).
// Returns express-validator-shaped { errors } plus the sanitised values.
// NOTE: the original also HTML-escaped the password before comparing it.
// That is dropped on purpose — escaping a password is wrong, and the
// admin is seeded fresh, so login and seed apply the same rule (trim only).
export function validateLoginBody(body) {
  const errors = [];
  const email =
    typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password =
    typeof body?.password === "string" ? body.password.trim() : "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push({
      type: "field",
      msg: "Invalid value",
      path: "email",
      location: "body",
    });
  }
  if (password.length < 6) {
    errors.push({
      type: "field",
      msg: "Invalid value",
      path: "password",
      location: "body",
    });
  }
  return { errors, email, password };
}