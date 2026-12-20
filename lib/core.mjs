// Noyau serveur partagé : configuration, base, crypto, validation, limites de débit, réponses HTTP.
import crypto from "node:crypto";
import { getDatabase } from "@netlify/database";

// ---------- Configuration (tout vient des variables d'environnement Netlify) ----------
const env = (k, d) => (process.env[k] ?? d);
export const CFG = {
  price: 500,
  closeAt: new Date(env("CLOSE_AT", "2026-12-25T18:00:00+01:00")),
  graceMin: Number(env("FREEZE_GRACE_MIN", "15")), // délai après la fermeture pour les paiements commencés avant
  maxBonus: 4,
  perBonus: 3,
  ticketSecret: env("TICKET_SECRET", ""),
  kkPublic: env("KKIAPAY_PUBLIC_KEY", ""),
  kkPrivate: env("KKIAPAY_PRIVATE_KEY", ""),
  kkSecret: env("KKIAPAY_SECRET_KEY", ""),
  kkWebhookSecret: env("KKIAPAY_WEBHOOK_SECRET", ""),
  kkSandbox: env("KKIAPAY_SANDBOX", "true") === "true",
  // Simulation des paiements : uniquement en local, jamais en production.
  kkMock: env("KKIAPAY_MOCK", "") === "1" && env("CONTEXT", "dev") === "dev",
  adminEmails: env("ADMIN_EMAILS", ""), // "a@x.com:draw,b@y.com:read"
  adminSetupKey: env("ADMIN_SETUP_KEY", ""),
};

let _db;
export const db = () => (_db ??= getDatabase());

// ---------- HTTP ----------
const SEC_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};
export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { ...SEC_HEADERS, ...extra } });
export const fail = (status, error, message) => json({ error, message }, status);

export const clientIp = (req, context) =>
  context?.ip || req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "0.0.0.0";

export async function readJson(req, maxBytes = 4096) {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "too_large", "Requête trop volumineuse.");
  try { return text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, "bad_json", "Requête invalide."); }
}

export class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// Toutes les fonctions passent par ici : méthode autorisée, origine vérifiée, erreurs propres.
export function handler(methods, fn) {
  return async (req, context) => {
    try {
      if (!methods.includes(req.method)) return fail(405, "method", "Méthode non autorisée.");
      if (req.method !== "GET") {
        // Protection CSRF : un POST doit venir du site lui-même.
        const origin = req.headers.get("origin");
        const host = req.headers.get("host");
        if (origin && host && new URL(origin).host !== host && !fn.allowCrossOrigin)
          return fail(403, "origin", "Origine refusée.");
      }
      return await fn(req, context);
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.code, e.message);
      console.error("[erreur]", e?.message, e?.stack);
      return fail(500, "server", "Erreur serveur. Réessaie dans un instant.");
    }
  };
}

// ---------- Crypto ----------
export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Alphabet sans caractères ambigus (pas de 0/O, 1/I/L, U)
export const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const randChars = (n) => Array.from({ length: n }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");

function requireTicketSecret() {
  if (!CFG.ticketSecret || CFG.ticketSecret.length < 32) throw new Error("TICKET_SECRET manquant ou trop court");
  return CFG.ticketSecret;
}
function checkChar(body) {
  const mac = crypto.createHmac("sha256", requireTicketSecret()).update(`WLE|${body}`).digest();
  return ALPHABET[mac.readUInt32BE(0) % ALPHABET.length] + ALPHABET[mac.readUInt32BE(4) % ALPHABET.length];
}
// Code unique : 6 caractères aléatoires + 2 caractères de signature -> XXXX-XXXX
export function newTicketCode() {
  const body = randChars(6);
  const c = body + checkChar(body);
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
export function normalizeCode(input) {
  const c = String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (c.length !== 8 || [...c].some((ch) => !ALPHABET.includes(ch))) return null;
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
// Vérification hors base : un code inventé est rejeté sans même interroger la base.
export function codeSignatureOk(code) {
  const c = code.replace("-", "");
  return safeEqual(c.slice(6), checkChar(c.slice(0, 6)));
}
export const ticketNumber = (seq) => `WLE-26-${String(seq).padStart(4, "0")}`;
export const newRefCode = (name) => {
  const base = String(name).normalize("NFD").replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 3).padEnd(3, "X");
  return `${base}-${randChars(4)}`;
};

// ---------- Validation ----------
export function cleanName(v) {
  const raw = String(v ?? "");
  if (/[<>"`{}\\]/.test(raw)) throw new HttpError(400, "name", "Le nom ne doit contenir que des lettres.");
  const s = raw.normalize("NFC").replace(/[\u0000-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim();
  if (s.length < 2 || s.length > 60) throw new HttpError(400, "name", "Le nom doit faire entre 2 et 60 caractères.");
  if (!/^[\p{L}][\p{L}\p{M}' .-]*$/u.test(s)) throw new HttpError(400, "name", "Le nom ne doit contenir que des lettres.");
  return s;
}
// Numéros béninois à 10 chiffres (01XXXXXXXX), avec ou sans +229
export function cleanPhone(v) {
  let d = String(v ?? "").replace(/[^\d+]/g, "");
  if (d.startsWith("+229")) d = d.slice(4); else if (d.startsWith("00229")) d = d.slice(5); else if (d.startsWith("229") && d.length === 13) d = d.slice(3);
  d = d.replace(/\D/g, "");
  if (!/^01\d{8}$/.test(d)) throw new HttpError(400, "phone", "Numéro invalide : 10 chiffres commençant par 01 (ex. 01 97 00 00 00).");
  return d;
}
export const maskPhone = (p) => `${p.slice(0, 2)} •• •• •• ${p.slice(8)}`;
export const maskName = (n) => {
  const parts = n.split(" ");
  return [parts[0], ...parts.slice(1).map((p) => p[0] + ".")].join(" ");
};

// ---------- Limitation de débit (fenêtre fixe, stockée en base) ----------
export async function rateLimit(bucket, max, windowSec) {
  const rows = await db().sql`
    INSERT INTO rate_limits (bucket, window_start, hits) VALUES (${bucket}, NOW(), 1)
    ON CONFLICT (bucket) DO UPDATE SET
      hits = CASE WHEN rate_limits.window_start < NOW() - make_interval(secs => ${windowSec}) THEN 1 ELSE rate_limits.hits + 1 END,
      window_start = CASE WHEN rate_limits.window_start < NOW() - make_interval(secs => ${windowSec}) THEN NOW() ELSE rate_limits.window_start END
    RETURNING hits`;
  if (rows[0].hits > max) throw new HttpError(429, "rate", "Trop de tentatives. Réessaie dans quelques minutes.");
}

export async function audit(actor, action, detail, ip) {
  await db().sql`INSERT INTO audit_log (actor, action, detail, ip) VALUES (${actor}, ${action}, ${JSON.stringify(detail ?? {})}::jsonb, ${ip ?? null})`;
}

// ---------- Calendrier ----------
export const now = () => new Date();
export const salesOpen = () => now() < CFG.closeAt;
export const freezeAllowedAt = () => new Date(CFG.closeAt.getTime() + CFG.graceMin * 60000);

export const chancesFor = (paidRefs) => 1 + Math.min(CFG.maxBonus, Math.floor(paidRefs / CFG.perBonus));
