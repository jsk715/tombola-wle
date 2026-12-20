// Étape 2 : le navigateur signale un paiement ; le serveur le vérifie auprès de KkiaPay.
import { json, handler, readJson, clientIp, rateLimit, HttpError } from "../../lib/core.mjs";
import { finalizePayment } from "../../lib/payments.mjs";
import { ticketView } from "../../lib/views.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default handler(["POST"], async (req, context) => {
  await rateLimit(`confirm:ip:${clientIp(req, context)}`, 20, 600);
  const { intentId, transactionId } = await readJson(req);
  if (!UUID.test(String(intentId))) throw new HttpError(400, "intent", "Inscription invalide.");
  const { ticket, accessToken } = await finalizePayment({ intentId, transactionId: String(transactionId || ""), source: "client" });
  return json({ accessToken, ticket: await ticketView(ticket) });
});
export const config = { path: "/api/confirm" };
