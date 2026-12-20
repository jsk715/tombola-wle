// Affiche le ticket à son propriétaire uniquement (lien secret reçu après paiement).
import { db, json, handler, readJson, sha256, clientIp, rateLimit, HttpError } from "../../lib/core.mjs";
import { ticketView } from "../../lib/views.mjs";

export default handler(["POST"], async (req, context) => {
  await rateLimit(`myticket:ip:${clientIp(req, context)}`, 60, 600);
  const { token } = await readJson(req);
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(String(token || ""))) throw new HttpError(400, "token", "Lien de ticket invalide.");
  const [p] = await db().sql`SELECT * FROM participants WHERE access_hash = ${sha256(token)} AND status = 'paid'`;
  if (!p) throw new HttpError(404, "notfound", "Ticket introuvable. Le lien a peut-être été renouvelé par l'organisation.");
  return json({ ticket: await ticketView(p, { owner: true }) });
});
export const config = { path: "/api/my-ticket" };
