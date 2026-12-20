// Secours : KkiaPay prévient le serveur même si le participant a fermé la page.
import { CFG, json, handler, readJson, safeEqual, HttpError } from "../../lib/core.mjs";
import { finalizePayment, recordOrphan } from "../../lib/payments.mjs";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const fn = async (req) => {
  if (!CFG.kkWebhookSecret || !safeEqual(req.headers.get("x-kkiapay-secret") || "", CFG.kkWebhookSecret))
    throw new HttpError(401, "sig", "Signature invalide.");
  const ev = await readJson(req, 16384);
  if (ev.event !== "transaction.success" || !ev.isPaymentSucces) return json({ ok: true, ignored: true });
  const tx = String(ev.transactionId || "");
  const m = (String(ev.partnerId || "") + " " + JSON.stringify(ev.stateData ?? "")).match(UUID);
  if (!m) { await recordOrphan(tx, ev, "sans_inscription"); return json({ ok: true, orphan: true }); }
  try {
    await finalizePayment({ intentId: m[0], transactionId: tx, source: "webhook" });
  } catch (e) {
    if (!(e instanceof HttpError) || e.status >= 500) throw e; // KkiaPay réessaiera
    if (!["already_paid", "tx_used", "conflict"].includes(e.code) && e.code !== "late") await recordOrphan(tx, ev, e.code);
  }
  return json({ ok: true });
};
fn.allowCrossOrigin = true;
export default handler(["POST"], fn);
export const config = { path: "/api/kkiapay-webhook" };
