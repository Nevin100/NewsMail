// Mail routes — port of Backend/src/Routes/mail.Route.js +
// Backend/src/Controller/mail.controller.js.
//
// - Subscribe: same behaviour (presence check only, 409 on duplicate,
//   non-blocking welcome email). The original did no email-format
//   validation here; none added.
// - CSV export: plain-JS CSV builder, no json2csv dependency.
//   The original crashed on an empty subscriber list
//   (Object.keys(data[0]) on []) — here an empty list returns a
//   header-only CSV with 200.

import { Hono } from "hono";
import { dbAll, dbFirst, dbRun, newId, nowIso, toApi } from "../db.js";
import { sendEmail, welcomeTemplate } from "../lib/mailer.js";
import { waitUntilSafe } from "../lib/wait-until.js";

const mail = new Hono();

// POST /api/news-mail/mails-newsletter
mail.post("/mails-newsletter", async (c) => {
  const { mail: address } = await c.req.json().catch(() => ({}));

  try {
    if (!address) {
      return c.json({ message: "Mail field is empty", error: true }, 400);
    }

    const existing = await dbFirst(
      c.env.DB,
      "SELECT id FROM mails WHERE mail = ?",
      address,
    );
    if (existing) {
      return c.json({ message: "Mail already subscribed", error: true }, 409);
    }

    const id = newId();
    const now = nowIso();
    await dbRun(
      c.env.DB,
      "INSERT INTO mails (id, mail, createdAt, updatedAt) VALUES (?, ?, ?, ?)",
      id,
      address,
      now,
      now,
    );
    const newMail = { _id: id, mail: address, createdAt: now, updatedAt: now };

    // NON-BLOCKING welcome email (same as original).
    const send = sendEmail(c.env, {
      to: address,
      subject: "Welcome to NewsMailer 🎉",
      html: welcomeTemplate(address),
    });
    waitUntilSafe(c, send);
    send.catch(console.error);

    return c.json({
      message: "Mail registered successfully",
      error: false,
      data: newMail,
    });
  } catch (error) {
    console.error(error);
    return c.json({ message: "Internal Server Error", error: true }, 500);
  }
});

// GET /api/news-mail/export-csv
mail.get("/export-csv", async (c) => {
  try {
    const rows = await dbAll(
      c.env.DB,
      "SELECT id, mail, createdAt, updatedAt FROM mails ORDER BY createdAt DESC",
    );
    const fields = ["_id", "mail", "createdAt", "updatedAt"];
    const lines = [fields.join(",")];
    for (const row of rows) {
      const api = toApi(row);
      lines.push(fields.map((f) => csvCell(api[f])).join(","));
    }
    const csv = lines.join("\r\n");
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="data.csv"',
      },
    });
  } catch (error) {
    console.error(error);
    return c.text("Error exporting data", 500);
  }
});

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default mail;
