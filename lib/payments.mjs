// Vérification KkiaPay côté serveur et création du ticket (seul endroit où un ticket naît).
import { CFG, db, HttpError, newTicketCode, ticketNumber, randomToken, sha256, freezeAllowedAt, now } from "./core.mjs";

// Interroge KkiaPay : seule source de vérité sur un paiement.
export async function kkVerify(transactionId) {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(String(transactionId || ""))) throw new HttpError(400, "tx", "Référence de paiement invalide.");
  if (CFG.kkMock) {
    // Simulation locale : "MOCK-OK-<intent>" réussit, tout le reste échoue.
    const ok = transactionId.startsWith("MOCK-OK");
    return { status: ok ? "SUCCESS" : "FAILED", amount: ok ? (transactionId.includes("-AMT1-") ? 1 : CFG.price) : 0,
      transactionId, partnerId: transactionId.split("_")[1] || "", state: null };
  }
  if (!CFG.kkPublic || !CFG.kkPrivate || !CFG.kkSecret) throw new HttpError(503, "kk_config", "Paiement pas encore configuré.");
  const base = CFG.kkSandbox ? "https://api-sandbox.kkiapay.me" : "https://api.kkiapay.me";
  const ctrl = AbortSignal.timeout(12000);
  const r = await fetch(`${base}/api/v1/transactions/status`, {
    method: "POST", signal: ctrl,
    headers: { "content-type": "application/json", "x-api-key": CFG.kkPublic, "x-private-key": CFG.kkPrivate, "x-secret-key": CFG.kkSecret },
    body: JSON.stringify({ transactionId }),
  });
  if (r.status === 404 || r.status === 400) return { status: "NOT_FOUND" };
  if (!r.ok) throw new HttpError(502, "kk_down", "Le service de paiement ne répond pas. Ton paiement sera vérifié automatiquement.");
  return await r.json();
}

const stateMatches = (v, intentId) => {
  if (!v) return false;
  try { return (typeof v === "string" ? v : JSON.stringify(v)).includes(intentId); } catch { return false; }
};

/**
 * Transforme une inscription en ticket payé, de façon atomique et idempotente.
 * Retourne { ticket, accessToken } ou lève une erreur explicite.
 */
export async function finalizePayment({ intentId, transactionId, source }) {
  const tx = await kkVerify(transactionId);
  if (tx.status !== "SUCCESS") throw new HttpError(402, "not_paid", "Paiement non confirmé par l'opérateur.");
  if (Number(tx.amount) !== CFG.price) {
    await recordOrphan(transactionId, tx, "montant_incorrect");
    throw new HttpError(402, "amount", "Montant reçu incorrect. Contacte l'organisation.");
  }
  // Si KkiaPay renvoie l'identifiant d'inscription, il doit correspondre.
  const echoed = tx.partnerId || tx.state || tx.stateData;
  if (echoed && intentId && !stateMatches(tx.partnerId, intentId) && !stateMatches(tx.state ?? tx.stateData, intentId)) {
    await recordOrphan(transactionId, tx, "inscription_differente");
    throw new HttpError(409, "mismatch", "Ce paiement ne correspond pas à cette inscription.");
  }

  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [p] } = await client.query("SELECT * FROM participants WHERE intent_id = $1 FOR UPDATE", [intentId]);
    if (!p) throw new HttpError(404, "intent", "Inscription introuvable.");

    // Idempotence : même transaction déjà traitée -> on renvoie le même ticket (nouveau lien d'accès).
    if (p.status === "paid") {
      if (p.kkiapay_tx !== transactionId) throw new HttpError(409, "already_paid", "Ce numéro a déjà un ticket.");
      const accessToken = randomToken();
      await client.query("UPDATE participants SET access_hash = $1, updated_at = NOW() WHERE id = $2", [sha256(accessToken), p.id]);
      await client.query("COMMIT");
      return { ticket: { ...p }, accessToken };
    }
    const { rows: used } = await client.query("SELECT id FROM participants WHERE kkiapay_tx = $1", [transactionId]);
    if (used.length) throw new HttpError(409, "tx_used", "Ce paiement a déjà servi.");

    const { rows: [st] } = await client.query("SELECT frozen_at FROM draw_state WHERE id = 1 FOR SHARE");
    if (st.frozen_at || now() > freezeAllowedAt()) {
      // Payé trop tard : on garde la trace pour remboursement, sans ticket.
      await client.query("UPDATE participants SET status = 'late', kkiapay_tx = $1, paid_amount = $2, paid_at = NOW(), updated_at = NOW() WHERE id = $3",
        [transactionId, tx.amount, p.id]);
      await client.query("INSERT INTO audit_log (actor, action, detail) VALUES ('system','late_payment',$1)", [JSON.stringify({ intentId, transactionId })]);
      await client.query("COMMIT");
      throw new HttpError(410, "late", "Les ventes sont closes : ton paiement sera remboursé par l'organisation.");
    }

    const { rows: [{ seq }] } = await client.query("SELECT nextval('ticket_seq')::int AS seq");
    let code, ok = false;
    for (let i = 0; i < 5 && !ok; i++) {
      code = newTicketCode();
      const { rows } = await client.query("SELECT 1 FROM participants WHERE code = $1", [code]);
      ok = rows.length === 0;
    }
    if (!ok) throw new Error("code_collision");
    const accessToken = randomToken();
    const { rows: [paid] } = await client.query(
      `UPDATE participants SET status='paid', ticket_seq=$1, ticket_no=$2, code=$3, kkiapay_tx=$4, paid_amount=$5,
         access_hash=$6, paid_at=NOW(), updated_at=NOW() WHERE id=$7 RETURNING *`,
      [seq, ticketNumber(seq), code, transactionId, tx.amount, sha256(accessToken), p.id]);
    await client.query("INSERT INTO audit_log (actor, action, detail) VALUES ($1,'ticket_issued',$2)",
      [source, JSON.stringify({ ticket: paid.ticket_no, tx: transactionId })]);
    await client.query("COMMIT");
    return { ticket: paid, accessToken };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if (e?.message?.includes("list_frozen")) throw new HttpError(410, "late", "Les ventes sont closes.");
    if (e?.code === "23505") throw new HttpError(409, "conflict", "Ce paiement a déjà été utilisé.");
    throw e;
  } finally {
    client.release();
  }
}

export async function recordOrphan(transactionId, raw, reason) {
  await db().sql`INSERT INTO orphan_payments (kkiapay_tx, amount, raw)
    VALUES (${transactionId}, ${Number(raw?.amount) || null}, ${JSON.stringify({ reason, ...raw })}::jsonb)
    ON CONFLICT (kkiapay_tx) DO NOTHING`;
}
