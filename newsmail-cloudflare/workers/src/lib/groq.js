// Groq newsletter generation — copied behaviour from the original
// Backend/src/index.js (callGroqForHTML) + Backend/src/Lib/generateNewsletter.js.
// Groq is already fetch-based in the original, so this ports as-is.

export const GROQ_MODEL = "openai/gpt-oss-120b";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

export async function callGroqForHTML(env, prompt) {
  const response = await fetch(GROQ_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [
        {
          role: "system",
          content:
            "You are an expert email marketer. Return ONLY clean, valid HTML. No markdown, no explanations.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.4,
      // FIX 2026-12-10 (empty-newsletter bug): was 2000. A full 5-card
      // newsletter (header + 5 inline-CSS cards + footer) needs ~3-5k
      // output tokens, and gpt-oss-120b also spends output tokens on
      // reasoning, so 2000 cut the HTML off mid-way — header rendered,
      // no cards, no footer. Groq caps this model at 65,536 output
      // tokens, so 8000 is safe headroom; cost is ~$0.006/newsletter.
      max_tokens: 8000,
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    console.error("Groq error:", err);
    throw new Error("Groq API failed");
  }

  const data = await response.json();
  const choice = data.choices?.[0];
  // Never save/send a truncated newsletter again: if Groq stopped
  // because it hit the token limit, fail here so generate-newsletter
  // returns 500 and nothing is stored — instead of silently saving
  // a header-only HTML that then gets emailed empty.
  if (choice?.finish_reason === "length") {
    console.error(
      "Groq output truncated at token limit:",
      JSON.stringify(data.usage ?? {}),
    );
    throw new Error("Groq output truncated at token limit");
  }
  return choice?.message?.content ?? "";
}

// Prompt builder — verbatim from the original generateNewsletter.js.
// `articles` are the D1 rows mapped to the old Mongoose shape
// ({ _id, sourceUrl, title, link, summary, createdAt, updatedAt }).
export function generateNewsletterPrompt(articles) {
  return `
You are an elite UI/UX designer and email marketing expert.

Your task is to create a **premium, modern, sexy, and visually stunning TECH NEWS newsletter** using **pure HTML with inline CSS only** (no external CSS, no JS).

The newsletter must feel:
- ✨ Clean
- 🚀 Slightly futuristic
- 💎 Premium & professional
- 😌 Easy on the eyes
- 📱 Perfectly responsive on mobile

This newsletter is called **NewsMail** and is created by **Nevin Bali**.  
This branding MUST be visible.

---

## 🧠 GLOBAL DESIGN VIBE

- Container width: **max-width: 600px**, centered
- Background: soft **tech-gradient** (examples: #f4faff → #e8f0fe, or subtle blue/purple gradient)
- Font-family: **Segoe UI, Helvetica, Arial, sans-serif**
- Rounded corners everywhere (cards, buttons)
- Subtle shadows for depth
- Smooth hover effects and soft transitions
- Looks premium on Gmail, Outlook, and mobile mail apps

---

## 🏷️ HEADER (VERY IMPORTANT)

At the top of the newsletter:
- Big bold title:  
  **📰 NewsMail**
- Subtitle (smaller, muted text):  
  *Curated tech updates you’ll love*
- Add a thin divider line below header
- Center aligned
- Clean, elegant spacing

---

## 📰 ARTICLE CARDS (FOR EACH ARTICLE)

Each article must be inside a **card-style block** with:

### Content:
- **Title**:
  - Bold
  - Dark color (#111 or black)
  - Slightly larger font
- **Summary**:
  - Softer gray color (#555)
  - Comfortable line height
- **Read More Button**:
  - Text: "Read More →"
  - Background: #007bff
  - Text color: white
  - Padding: 10px 22px
  - Border-radius: 6px
  - Display: inline-block
  - Hover effect:
    - Background becomes darker blue (#0056b3)
    - Slight scale-up or smooth transition
  - Opens in new tab:
    - target="_blank"
    - rel="noopener noreferrer"

### Card Styling:
- White background
- Border-radius: 12px
- Soft box-shadow
- Spacing between cards
- On hover: very subtle lift or shadow enhancement

---

## ✨ NO ANIMATIONS (EMAIL CLIENTS DO NOT SUPPORT THEM)

- Do NOT use CSS animations, transitions, @keyframes, opacity: 0, or any
  hidden-then-revealed effect. Gmail, Outlook and most mail apps strip
  animations, so anything that starts invisible STAYS invisible and the
  mail looks empty even though the text is in the HTML.
- Every card, title and button must be fully visible in the raw HTML with
  no animation dependency. A plain style tag for static styling is fine.

---

## 📱 RESPONSIVENESS

- Mobile-first friendly
- Stack everything vertically
- Maintain padding and readability on small screens
- Buttons should remain tap-friendly

---

## 🔻 FOOTER (MANDATORY BRANDING)

At the bottom of the newsletter:

- Center aligned footer
- Light background or divider line on top
- Text (small, muted gray):
  
  **“NewsMail — Created with ❤️ by Nevin Bali”**

- Optional line below:
  *You’re receiving this because you love tech.*

This footer MUST be visible and elegant.

---

## 📥 INPUT DATA

Render the following articles using the above design.
Each article contains:
- title
- summary
- url

Here is the JSON data:

${JSON.stringify(articles, null, 2)}

---

### OUTPUT RULES (STRICT)
- Return ONLY clean HTML
- Use inline CSS and <style> tag if needed
- NO markdown
- NO explanations
- NO code fences
- NO extra text outside HTML
`;
}
