// Données et actions admin. Chaque appel exige une session valide.
import { db, json, handler, readJson, clientIp, HttpError, maskPhone, audit, randomToken, sha256, CFG, freezeAllowedAt, salesOpen } from "../../lib/core.mjs";
import { requireAdmin } from "../../lib/admin-auth.mjs";
import { freeze, draw, autoFreeze } from "../../lib/draw.mjs";
import { finalizePayment } from "../../lib/payments.mjs";

const CHANCES_SQL = (alias) => `1 + LEAST(${CFG.maxBonus}, (SELECT COUNT(*) FROM participants c WHERE c.referred_by = ${alias}.id AND c.status='paid' AND c.referral_void = FALSE) / ${CFG.perBonus})`;

export default handler(["GET", "POST"], async (req, context) => {
  const url = new URL(req.url);
  const action = url.pathname.split("/").pop();
  const ip = clientIp(req, context);
  // Seul le responsable (rôle "draw") peut modifier ou exporter ; les autres admins consultent.
  const admin = await requireAdmin(req, { role: req.method === "POST" || action === "export" ? "draw" : undefined });
  await autoFreeze();

  if (req.method === "GET" && action === "overview") {
    const [k] = await db().sql`SELECT
      COUNT(*) FILTER (WHERE status='paid')::int AS paid,
      COUNT(*) FILTER (WHERE status='paid' AND paid_at > NOW() - INTERVAL '24 hours')::int AS paid24,
      COALESCE(SUM(paid_amount) FILTER (WHERE status='paid'),0)::int AS revenue,
      COUNT(*) FILTER (WHERE status='pending')::int AS pending,
      COUNT(*) FILTER (WHERE status='late')::int AS late FROM participants`;
    const [{ chances }] = await db().sql.unsafe(`SELECT COALESCE(SUM(${CHANCES_SQL("p")}),0)::int AS chances FROM participants p WHERE p.status='paid'`, [], { rowMode: "object" }).then((r) => r.rows ?? r);
    const top = await db().sql`SELECT p.name, COUNT(c.id)::int AS refs FROM participants p JOIN participants c ON c.referred_by = p.id
      AND c.status='paid' AND c.referral_void = FALSE WHERE p.status='paid' GROUP BY p.id ORDER BY refs DESC LIMIT 5`;
    const [orph] = await db().sql`SELECT COUNT(*)::int AS n FROM orphan_payments WHERE resolved = FALSE`;
    const [st] = await db().sql`SELECT frozen_at, list_hash, drawn_at, drawn_by, result FROM draw_state WHERE id = 1`;
    return json({ me: admin, kpi: { ...k, chances, orphans: orph.n }, top,
      sales: { open: salesOpen() && !st.frozen_at, closeAt: CFG.closeAt, freezeAt: freezeAllowedAt() },
      draw: { frozenAt: st.frozen_at, listHash: st.list_hash, drawnAt: st.drawn_at, drawnBy: st.drawn_by, result: st.result } });
  }

  if (req.method === "GET" && action === "participants") {
    const q = (url.searchParams.get("q") || "").slice(0, 40);
    const status = ["paid", "pending", "late"].includes(url.searchParams.get("status")) ? url.searchParams.get("status") : "paid";
    const page = Math.max(0, Math.min(500, parseInt(url.searchParams.get("page") || "0", 10) || 0));
    const like = `%${q.replace(/[%_\\]/g, "")}%`;
    const rows = await db().sql.unsafe(
      `SELECT p.id, p.name, p.phone, p.ticket_no, p.code, p.ref_code, p.status, p.referral_void, p.paid_at, p.created_at, p.kkiapay_tx,
         r.name AS parrain, ${CHANCES_SQL("p")}::int AS chances,
         (SELECT COUNT(*) FROM participants c WHERE c.referred_by = p.id AND c.status='paid' AND c.referral_void=FALSE)::int AS refs
       FROM participants p LEFT JOIN participants r ON r.id = p.referred_by
       WHERE p.status = $1 AND ($2 = '%%' OR p.name ILIKE $2 OR p.ticket_no ILIKE $2 OR p.code ILIKE $2 OR p.phone LIKE $2)
       ORDER BY COALESCE(p.paid_at, p.created_at) DESC LIMIT 50 OFFSET $3`, [status, like, page * 50], { rowMode: "object" });
    const list = (rows.rows ?? rows).map((r) => ({ ...r, phone: maskPhone(r.phone) }));
    return json({ list, page });
  }

  if (req.method === "GET" && action === "orphans") {
    return json({ list: await db().sql`SELECT kkiapay_tx, amount, raw->>'reason' AS reason, received_at FROM orphan_payments WHERE resolved = FALSE ORDER BY received_at DESC LIMIT 100` });
  }

  if (req.method === "GET" && action === "export") {
    const rows = await db().sql`SELECT ticket_no, code, name, phone, paid_at FROM participants WHERE status='paid' ORDER BY ticket_seq`;
    await audit(admin.email, "export", { rows: rows.length }, ip);
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
    const csv = "\uFEFFN° ticket;Code;Nom;Téléphone;Payé le\n" + rows.map((r) => [r.ticket_no, r.code, r.name, r.phone, r.paid_at?.toISOString?.() ?? r.paid_at].map(esc).join(";")).join("\n");
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="participants-tombola-wle.csv"', "cache-control": "no-store" } });
  }

  if (req.method !== "POST") throw new HttpError(404, "notfound", "Introuvable.");
  const body = await readJson(req);

  if (action === "freeze") { await freeze(admin.email); return json({ ok: true }); }
  if (action === "draw") {
    if (body.confirm !== "TIRAGE") throw new HttpError(400, "confirm", "Tape TIRAGE pour confirmer.");
    return json({ ok: true, result: await draw(admin.email) });
  }
  if (action === "void-referral") {
    const id = parseInt(body.id, 10);
    const [st] = await db().sql`SELECT frozen_at FROM draw_state WHERE id = 1`;
    if (st.frozen_at) throw new HttpError(409, "frozen", "Liste figée : plus de modification possible.");
    await db().sql`UPDATE participants SET referral_void = ${!!body.void}, updated_at = NOW() WHERE id = ${id}`;
    await audit(admin.email, "void_referral", { id, void: !!body.void }, ip);
    return json({ ok: true });
  }
  if (action === "reissue-link") {
    // Nouveau lien de ticket (l'ancien cesse de fonctionner), à envoyer au participant sur WhatsApp.
    const id = parseInt(body.id, 10);
    const token = randomToken();
    const r = await db().sql`UPDATE participants SET access_hash = ${sha256(token)}, updated_at = NOW() WHERE id = ${id} AND status = 'paid' RETURNING ticket_no`;
    if (!r.length) throw new HttpError(404, "notfound", "Ticket introuvable.");
    await audit(admin.email, "reissue_link", { id, ticket: r[0].ticket_no }, ip);
    return json({ path: `/ticket#t=${token}` });
  }
  if (action === "attach-payment") {
    // Rattache un paiement réel (vérifié chez KkiaPay) à une inscription en attente.
    const [p] = await db().sql`SELECT intent_id FROM participants WHERE id = ${parseInt(body.id, 10)} AND status = 'pending'`;
    if (!p) throw new HttpError(404, "notfound", "Inscription en attente introuvable.");
    const { ticket } = await finalizePayment({ intentId: p.intent_id, transactionId: String(body.transactionId || ""), source: `admin:${admin.email}` });
    await db().sql`UPDATE orphan_payments SET resolved = TRUE WHERE kkiapay_tx = ${String(body.transactionId)}`;
    await audit(admin.email, "attach_payment", { ticket: ticket.ticket_no }, ip);
    return json({ ok: true, ticketNo: ticket.ticket_no });
  }
  throw new HttpError(404, "notfound", "Introuvable.");
});
export const config = { path: ["/api/admin/overview", "/api/admin/participants", "/api/admin/orphans", "/api/admin/export",
  "/api/admin/freeze", "/api/admin/draw", "/api/admin/void-referral", "/api/admin/reissue-link", "/api/admin/attach-payment"] };
