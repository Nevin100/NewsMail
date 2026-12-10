// Password hashing for the Worker.
//
// WHY NOT bcryptjs (the original used it):
// Cloudflare Workers free tier allows ~10 ms CPU time per request.
// bcryptjs is pure JS — a cost-12 hash/compare burns ~200 ms of CPU,
// so every login would die with "exceeded CPU time limit" (error 1102).
// PBKDF2 via WebCrypto runs natively (C++), ~a few ms for 100k iterations,
// and works identically in Workers and in Node (the seed script reuses
// this file). Format: pbkdf2-sha256$<iterations>$<base64url salt>$<base64url hash>
// If the Worker ever moves to a paid plan, bcrypt could come back —
// but there is no security reason to: PBKDF2-SHA256 at 100k iterations
// is a standard, OWASP-listed password KDF.

const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const ALGO = "PBKDF2";
const HASH = "SHA-256";

function toB64url(bytes) {
  const bin = String.fromCharCode(...new Uint8Array(bytes));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    { name: ALGO },
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: ALGO, salt, iterations, hash: HASH },
    key,
    KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

// Constant-time comparison (no crypto.timingSafeEqual in Workers).
function equal(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, ITERATIONS);
  return `pbkdf2-sha256$${ITERATIONS}$${toB64url(salt)}$${toB64url(hash)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const parts = stored.split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return false;
    const iterations = parseInt(parts[1], 10);
    if (!Number.isFinite(iterations) || iterations <= 0) return false;
    const salt = fromB64url(parts[2]);
    const expected = fromB64url(parts[3]);
    const actual = await derive(password, salt, iterations);
    return equal(actual, expected);
  } catch {
    return false;
  }
}