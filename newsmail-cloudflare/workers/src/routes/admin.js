// Admin routes — port of Backend/src/Routes/admin.routes.js,
// Backend/src/Controller/admin.controller.js and the two AI routes
// from Backend/src/index.js (generate-newsletter, send-newsletter).
//
// SECURITY CHANGES vs the original (all flagged in ../README.md):
// 1. get-mails / delete-mail / delete-mails / generate-newsletter were
//    UNPROTECTED in the original (anyone could list or wipe subscribers).
//    They now require verifyToken. Safe: every frontend caller is an
//    admin page behind ProtectedRoute, which sends the cookie.
// 2. Login no longer returns the admin row with its password hash —
//    the original sent `data: isAdmin` including the hash. Now it
//    returns only { _id, email }.
// 3. Delete-all now returns error: false on success (original said
//    error: true even when it worked).
// Response messages and status codes are otherwise identical.

import { Hono } from "hono";
import { dbAll, dbFirst, dbRun, newId, nowIso, toApi, toApiList } from "../db.js";
import {
  createSession,
  clearSession,
  validateLoginBody,
  verifyToken,
} from "../auth.js";
import { verifyPassword } from "../lib/password.js";
import { callGroqForHTML, generateNewsletterPrompt } from "../lib/groq.js";
import { sendEmail } from "../lib/mailer.js";
import { waitUntilSafe } from "../lib/wait-until.js";

const admin = new Hono();

// POST /api/admin/admin-login
admin.post("/admin-login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { errors, email, password } = validateLoginBody(body);
  if (errors.length) {
    return c.json({ errors }, 400);
  }

  if (!email || !password) {
    return c.json({ message: "Fields cant be empty", error: true }, 403);
  }
  if (typeof email !== "string" || typeof password !== "string") {
    return c.json({ message: "Invalid input", error: true }, 400);
  }

  const row = await dbFirst(
    c.env.DB,
    "SELECT id, email, password FROM admins WHERE email = ?",
    email,
  );
  if (!row) {
    return c.json({ message: "No Admin matched" }, 403);
  }

  const ok = await verifyPassword(password, row.password);
  if (!ok) {
    return c.json({ message: "Password Incorrect", error: true }, 400);
  }

  const token = await createSession(c, row.id);
  return c.json({
    message: "Admin Login SUccessfull",
    error: false,
    token,
    data: { _id: row.id, email: row.email },
  });
});

// POST /api/admin/admin-logout
admin.post("/admin-logout", (c) => {
  clearSession(c);
  return c.json({ message: "Admin Logout Successful", error: false });
});

// GET /api/admin/get-mails
admin.get("/get-mails", verifyToken, async (c) => {
  const rows = await dbAll(
    c.env.DB,
    "SELECT id, mail, createdAt, updatedAt FROM mails ORDER BY createdAt DESC",
  );
  return c.json({
    message: "All Mails retrieved Successfully",
    error: false,
    data: toApiList(rows),
  });
});

// DELETE /api/admin/delete-mail/:id
admin.delete("/delete-mail/:id", verifyToken, async (c) => {
  const id = c.req.param("id");
  const row = await dbFirst(c.env.DB, "SELECT id FROM mails WHERE id = ?", id);
  if (!row) {
    return c.json({ message: "No Mail retrived", error: true }, 403);
  }
  await dbRun(c.env.DB, "DELETE FROM mails WHERE id = ?", id);
  return c.json({ message: "Mail Deleted Successfully", error: false });
});

// DELETE /api/admin/delete-mails
admin.delete("/delete-mails", verifyToken, async (c) => {
  await dbRun(c.env.DB, "DELETE FROM mails");
  return c.json({ message: "All Mails deleted Successfully", error: false });
});

// GET /api/admin/verify-token
admin.get("/verify-token", verifyToken, (c) => {
  return c.json({ message: "Token valid", admin: c.get("admin") });
});

// POST /api/admin/generate-newsletter
admin.post("/generate-newsletter", verifyToken, async (c) => {
  try {
    const rows = await dbAll(
      c.env.DB,
      "SELECT id, sourceUrl, title, link, summary, createdAt, updatedAt FROM articles ORDER BY createdAt DESC LIMIT 5",
    );
    if (!rows.length) {
      return c.json({ message: "No articles found.", error: true }, 404);
    }

    const articles = toApiList(rows);
    const prompt = generateNewsletterPrompt(articles);
    const rawHtml = await callGroqForHTML(c.env, prompt);
    const cleanHtml = rawHtml.replace(/```html|```/gi, "").trim();

    if (!cleanHtml) {
      return c.json({ error: true, message: "Empty response from AI" }, 500);
    }

    const id = newId();
    const now = nowIso();
    await dbRun(
      c.env.DB,
      "INSERT INTO newsletters (id, html, createdAt, updatedAt) VALUES (?, ?, ?, ?)",
      id,
      cleanHtml,
      now,
      now,
    );
    const saved = { _id: id, html: cleanHtml, createdAt: now, updatedAt: now };

    return c.json({
      message: "Generated and saved successfully",
      success: true,
      data: saved,
      html: cleanHtml,
    });
  } catch (error) {
    console.error("Error during newsletter generation:", error);
    return c.json({ success: false, message: "Generation failed." }, 500);
  }
});

// POST /api/admin/send-newsletter
admin.post("/send-newsletter", verifyToken, async (c) => {
  const { to, bcc, subject, html } = await c.req.json().catch(() => ({}));

  if ((!to && (!bcc || bcc.length === 0)) || !subject) {
    return c.json({
      message: "Missing fields: Provide either 'to' or 'bcc' and 'subject'",
      error: true,
    }, 400);
  }

  try {
    const htmlToSend =
      html ||
      (await dbFirst(
        c.env.DB,
        "SELECT html FROM newsletters ORDER BY createdAt DESC LIMIT 1",
      ))?.html;

    if (!htmlToSend) {
      return c.json({
        message: "No newsletter HTML found to send",
        error: true,
      }, 400);
    }

    // NON-BLOCKING EMAIL SEND (same as original) — waitUntil keeps the
    // Worker alive for the send; plain fire-and-forget outside Workers.
    const send = sendEmail(c.env, { to, subject, html: htmlToSend, bcc });
    waitUntilSafe(c, send);
    send
      .then(() => console.log("Newsletter sent"))
      .catch((err) => console.error("Newsletter error:", err));

    // INSTANT RESPONSE
    return c.json({ error: false, message: "Newsletter dispatch started" });
  } catch (err) {
    console.error("Error sending newsletter:", err);
    return c.json({ error: true, message: "Failed to start newsletter dispatch" }, 500);
  }
});

export default admin;