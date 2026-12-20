// Étape 1 : inscription (nom, numéro, parrain). Aucun ticket n'est créé ici.
import crypto from "node:crypto";
import { CFG, db, json, handler, readJson, cleanName, cleanPhone, clientIp, rateLimit, HttpError, salesOpen, newRefCode } from "../../lib/core.mjs";

export default handler(["POST"], async (req, context) => {
  const ip = clientIp(req, context);
  await rateLimit(`intent:ip:${ip}`, 12, 600);
  const body = await readJson(req);
  if (body.website) throw new HttpError(400, "bot", "Requête refusée."); // piège à robots
  if (!salesOpen()) throw new HttpError(410, "closed", "Les ventes sont closes.");
  const [st] = await db().sql`SELECT frozen_at FROM draw_state WHERE id = 1`;
  if (st.frozen_at) throw new HttpError(410, "closed", "Les ventes sont closes.");

  const name = cleanName(body.name);
  const phone = cleanPhone(body.phone);
  await rateLimit(`intent:phone:${phone}`, 6, 3600);
  if (body.consent !== true) throw new HttpError(400, "consent", "Tu dois accepter le règlement.");

  let referredBy = null;
  if (body.ref) {
    const ref = String(body.ref).toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12);
    const [r] = await db().sql`SELECT id, phone FROM participants WHERE ref_code = ${ref} AND status = 'paid'`;
    if (r && r.phone !== phone) referredBy = r.id; // code inconnu ou auto-parrainage : ignoré
  }

  const [existing] = await db().sql`SELECT id, status FROM participants WHERE phone = ${phone}`;
  if (existing && existing.status !== "pending") throw new HttpError(409, "has_ticket", "Ce numéro a déjà un ticket. Un seul ticket par personne.");

  const intentId = crypto.randomUUID();
  if (existing) {
    // Inscription abandonnée : on la remplace (nouvel identifiant, l'ancien devient inutilisable).
    await db().sql`UPDATE participants SET intent_id = ${intentId}, name = ${name}, referred_by = ${referredBy},
      created_ip = ${ip}, updated_at = NOW() WHERE id = ${existing.id} AND status = 'pending'`;
  } else {
    let refCode;
    for (let i = 0; i < 5; i++) {
      refCode = newRefCode(name);
      const r = await db().sql`SELECT 1 FROM participants WHERE ref_code = ${refCode}`;
      if (!r.length) break;
    }
    await db().sql`INSERT INTO participants (intent_id, name, phone, ref_code, referred_by, created_ip)
      VALUES (${intentId}, ${name}, ${phone}, ${refCode}, ${referredBy}, ${ip})`;
  }
  return json({ intentId, amount: CFG.price, name, phone, referred: !!referredBy });
});
export const config = { path: "/api/intent" };
