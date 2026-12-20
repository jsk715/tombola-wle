// Authentification admin : liste blanche d'e-mails + mot de passe (scrypt) + code à 6 chiffres (TOTP).
import crypto from "node:crypto";
import { CFG, db, HttpError, randomToken, sha256, safeEqual, clientIp } from "./core.mjs";

const COOKIE = "__Host-wle_admin";
const SESSION_HOURS = 8;

export function allowedAdmins() {
  const map = new Map();
  for (const part of CFG.adminEmails.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [email, role = "read"] = part.split(":");
    map.set(email.toLowerCase(), role === "draw" ? "draw" : "read");
  }
  return map;
}
export const cleanEmail = (v) => {
  const e = String(v || "").trim().toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/.test(e)) throw new HttpError(400, "email", "E-mail invalide.");
  return e;
};

// ---- Mot de passe ----
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}
export function checkPassword(pw, stored) {
  const fake = "scrypt$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(88);
  const [, s, k] = (stored || fake).split("$");
  const key = crypto.scryptSync(String(pw), Buffer.from(s, "base64"), 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return !!stored && crypto.timingSafeEqual(key, Buffer.from(k, "base64"));
}
export function validatePassword(pw) {
  pw = String(pw || "");
  if (pw.length < 12 || pw.length > 128) throw new HttpError(400, "password", "Mot de passe : 12 caractères minimum.");
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) throw new HttpError(400, "password", "Mot de passe : mélange majuscules, minuscules et chiffres.");
  return pw;
}

// ---- TOTP (RFC 6238, compatible Google Authenticator) ----
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function newTotpSecret() {
  const bytes = crypto.randomBytes(20); let bits = "", out = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s) {
  let bits = ""; for (const c of s.replace(/=+$/, "")) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totpAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", b32decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
export function checkTotp(secret, code) {
  code = String(code || "").replace(/\s/g, "");
  if (!secret || !/^\d{6}$/.test(code)) return false;
  const step = Math.floor(Date.now() / 30000);
  return [-1, 0, 1].some((d) => safeEqual(totpAt(secret, step + d), code));
}
export const otpauthUri = (email, secret) =>
  `otpauth://totp/${encodeURIComponent("Tombola WLE:" + email)}?secret=${secret}&issuer=${encodeURIComponent("Tombola WLE")}&period=30&digits=6`;

// ---- Sessions ----
export async function createSession(email, req, context) {
  const token = randomToken(32);
  await db().sql`INSERT INTO admin_sessions (token_hash, email, expires_at, created_ip)
    VALUES (${sha256(token)}, ${email}, NOW() + make_interval(hours => ${SESSION_HOURS}), ${clientIp(req, context)})`;
  await db().sql`DELETE FROM admin_sessions WHERE expires_at < NOW()`;
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

function readCookie(req) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

// À appeler en tête de chaque fonction admin. Refuse tout sans session valide.
export async function requireAdmin(req, { role } = {}) {
  const token = readCookie(req);
  if (!token || token.length < 30) throw new HttpError(401, "auth", "Connexion requise.");
  const rows = await db().sql`
    SELECT a.email, a.role, a.active FROM admin_sessions s JOIN admins a ON a.email = s.email
    WHERE s.token_hash = ${sha256(token)} AND s.expires_at > NOW()`;
  const a = rows[0];
  // L'e-mail doit toujours figurer dans ADMIN_EMAILS : le retirer coupe l'accès immédiatement.
  const allowed = allowedAdmins();
  if (!a || !a.active || !allowed.has(a.email)) throw new HttpError(401, "auth", "Session expirée. Reconnecte-toi.");
  const effRole = allowed.get(a.email);
  if (role === "draw" && effRole !== "draw") throw new HttpError(403, "role", "Seul le responsable du tirage peut faire ça.");
  return { email: a.email, role: effRole, token };
}
export async function destroySession(token) {
  await db().sql`DELETE FROM admin_sessions WHERE token_hash = ${sha256(token)}`;
}
