// Resend email sending + welcome template.
// The original used the `resend` npm SDK; this uses raw fetch to the same
// Resend API (https://api.resend.com/emails) — one less dependency, and
// fetch is native in Workers. Behaviour (from, to/bcc fallback, error
// handling) matches Backend/src/index.js sendNewsLetter exactly.
//
// The welcome template is copied verbatim from the original
// Backend/src/Controller/mail.controller.js, except the CTA link:
// the original pointed at the stale Vercel deployment
// (https://news-mail.vercel.app) — it now points at newsmail.nevinbali.me.

export async function sendEmail(env, { to, subject, html, bcc = [] }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "NewsMail <newsletter@nevinbali.me>",
      to: to ? [to] : ["newsletter@nevinbali.me"],
      bcc: bcc && bcc.length > 0 ? bcc : undefined,
      subject,
      html,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const message = data?.error?.message || `Resend failed: ${response.status}`;
    console.error("Resend error:", data?.error || response.status);
    throw new Error(message);
  }
  return data;
}

export const welcomeTemplate = (email) => `
<!DOCTYPE html>
<html>
  <body style="margin:0; padding:0; background:#f4f7fb;">
    <div style="
      max-width:600px;
      margin:40px auto;
      background:#ffffff;
      border-radius:16px;
      overflow:hidden;
      box-shadow:0 20px 40px rgba(0,0,0,0.08);
      font-family:'Segoe UI', Helvetica, Arial, sans-serif;
    ">

      <!-- HEADER -->
      <div style="
        background:linear-gradient(135deg,#4f46e5,#6366f1);
        padding:32px 24px;
        text-align:center;
        color:#ffffff;
      ">
        <h1 style="margin:0; font-size:30px; font-weight:700;">
          Welcome to <span style="color:#fde68a;">NewsMail</span> 🚀
        </h1>
        <p style="margin-top:10px; font-size:15px; opacity:0.9;">
          Curated tech updates. Delivered with style.
        </p>
      </div>

      <!-- BODY -->
      <div style="padding:36px 30px; color:#1f2937;">
        <p style="font-size:16px; margin-top:0;">
          Hey <strong>${email}</strong>,
        </p>

        <p style="font-size:16px; line-height:1.7;">
          You’re officially in 🎉  
          Welcome to <strong>NewsMail</strong> — a premium newsletter where
          <strong>AI, tech breakthroughs, startups, and dev tools</strong>
          land straight in your inbox.
        </p>

        <!-- FEATURE BOX -->
        <div style="
          margin:28px 0;
          padding:22px;
          border-radius:12px;
          background:#f8fafc;
          border:1px solid #e5e7eb;
        ">
          <h3 style="margin-top:0; font-size:18px;">
            ✨ What you’ll get
          </h3>
          <ul style="padding-left:18px; margin:12px 0; color:#374151;">
            <li>Weekly AI & tech news summaries</li>
            <li>Hand-picked articles & tools</li>
            <li>Zero spam. Only value.</li>
          </ul>
        </div>

        <!-- CTA -->
        <div style="text-align:center; margin:36px 0;">
          <a href="https://newsmail.nevinbali.me"
            style="
              display:inline-block;
              padding:14px 28px;
              background:#4f46e5;
              color:#ffffff;
              text-decoration:none;
              border-radius:10px;
              font-size:16px;
              font-weight:600;
              box-shadow:0 10px 20px rgba(79,70,229,0.35);
            ">
            Explore NewsMail →
          </a>
        </div>

        <p style="font-size:15px; color:#374151; line-height:1.6;">
          If you ever have feedback, ideas, or just want to say hi —  
          reach out at
          <a href="mailto:nevinbali10@gmail.com"
             style="color:#4f46e5; text-decoration:none; font-weight:500;">
            nevinbali10@gmail.com
          </a>
        </p>

        <p style="margin-top:30px; font-size:15px;">
          Stay curious, <br />
          <strong>— Nevin Bali</strong> ✨
        </p>
      </div>

      <!-- FOOTER -->
      <div style="
        background:#f1f5f9;
        padding:18px;
        text-align:center;
        font-size:13px;
        color:#64748b;
      ">
        <p style="margin:0;">
          You received this email because you subscribed to <strong>NewsMail</strong>.
        </p>
        <p style="margin:6px 0 0;">
          © ${new Date().getFullYear()} NewsMail · Created with ❤️ by Nevin Bali
        </p>
      </div>

    </div>
  </body>
</html>
`;