// Connexion admin : /api/admin/setup, /api/admin/setup-confirm, /api/admin/login, /api/admin/logout, /api/admin/me
import { CFG, db, json, handler, readJson, clientIp, rateLimit, HttpError, safeEqual, audit } from "../../lib/core.mjs";
import { allowedAdmins, cleanEmail, hashPassword, checkPassword, validatePassword, newTotpSecret, checkTotp, otpauthUri,
  createSession, clearCookie, requireAdmin, destroySession } from "../../lib/admin-auth.mjs";

const GENERIC = "E-mail, mot de passe ou code incorrect.";

export default handler(["GET", "POST"], async (req, context) => {
  const action = new URL(req.url).pathname.split("/").pop();
  const ip = clientIp(req, context);

  if (action === "me" && req.method === "GET") {
    const a = await requireAdmin(req);
    return json({ email: a.email, role: a.role });
  }
  if (req.method !== "POST") throw new HttpError(405, "method", "Méthode non autorisée.");
  const body = await readJson(req);

  if (action === "setup") {
    // Première connexion : clé d'installation à usage limité + e-mail autorisé.
    await rateLimit(`setup:ip:${ip}`, 5, 3600);
    const email = cleanEmail(body.email);
    if (!CFG.adminSetupKey || CFG.adminSetupKey.length < 24 || !safeEqual(String(body.setupKey || ""), CFG.adminSetupKey) || !allowedAdmins().has(email)) {
      await audit(email, "setup_refused", {}, ip);
      throw new HttpError(403, "setup", "Installation refusée.");
    }
    const [existing] = await db().sql`SELECT active FROM admins WHERE email = ${email}`;
    if (existing?.active) throw new HttpError(409, "exists", "Ce compte est déjà activé.");
    const pw = validatePassword(body.password);
    const secret = newTotpSecret();
    await db().sql`INSERT INTO admins (email, role, pass_hash, totp_secret, active)
      VALUES (${email}, ${allowedAdmins().get(email)}, ${hashPassword(pw)}, ${secret}, FALSE)
      ON CONFLICT (email) DO UPDATE SET pass_hash = EXCLUDED.pass_hash, totp_secret = EXCLUDED.totp_secret, active = FALSE`;
    await audit(email, "setup_started", {}, ip);
    return json({ secret, uri: otpauthUri(email, secret) });
  }

  if (action === "setup-confirm") {
    await rateLimit(`setupc:ip:${ip}`, 10, 3600);
    const email = cleanEmail(body.email);
    const [a] = await db().sql`SELECT * FROM admins WHERE email = ${email} AND active = FALSE`;
    if (!a || !checkPassword(body.password, a.pass_hash) || !checkTotp(a.totp_secret, body.code)) throw new HttpError(403, "setup", "Code incorrect.");
    await db().sql`UPDATE admins SET active = TRUE WHERE email = ${email}`;
    await audit(email, "setup_done", {}, ip);
    return json({ ok: true }, 200, { "set-cookie": await createSession(email, req, context) });
  }

  if (action === "login") {
    await rateLimit(`login:ip:${ip}`, 10, 900);
    const email = cleanEmail(body.email);
    await rateLimit(`login:email:${email}`, 5, 900); // 5 essais / 15 min par compte
    const [a] = await db().sql`SELECT * FROM admins WHERE email = ${email} AND active = TRUE`;
    const pwOk = checkPassword(body.password, a?.pass_hash); // toujours calculé : même durée de réponse
    if (!a || !pwOk || !checkTotp(a.totp_secret, body.code) || !allowedAdmins().has(email)) {
      await audit(email, "login_failed", {}, ip);
      throw new HttpError(401, "login", GENERIC);
    }
    await audit(email, "login", {}, ip);
    return json({ ok: true, role: allowedAdmins().get(email) }, 200, { "set-cookie": await createSession(email, req, context) });
  }

  if (action === "logout") {
    try { const a = await requireAdmin(req); await destroySession(a.token); await audit(a.email, "logout", {}, ip); } catch {}
    return json({ ok: true }, 200, { "set-cookie": clearCookie() });
  }
  throw new HttpError(404, "notfound", "Introuvable.");
});
export const config = { path: ["/api/admin/setup", "/api/admin/setup-confirm", "/api/admin/login", "/api/admin/logout", "/api/admin/me"] };
