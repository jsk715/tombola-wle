// Vérification publique d'un code (QR code ou saisie). Limitée pour empêcher les essais en masse.
import { db, json, handler, normalizeCode, codeSignatureOk, clientIp, rateLimit, maskName } from "../../lib/core.mjs";
import { chancesOf } from "../../lib/views.mjs";

export default handler(["GET"], async (req, context) => {
  await rateLimit(`verify:ip:${clientIp(req, context)}`, 30, 600);
  const code = normalizeCode(new URL(req.url).searchParams.get("code"));
  if (!code || !codeSignatureOk(code)) return json({ valid: false });
  const [p] = await db().sql`SELECT id, name, ticket_no, code FROM participants WHERE code = ${code} AND status = 'paid'`;
  if (!p) return json({ valid: false });
  const [st] = await db().sql`SELECT result FROM draw_state WHERE id = 1`;
  const win = st.result?.picks?.find((x) => x.code === code);
  return json({ valid: true, ticketNo: p.ticket_no, name: maskName(p.name), chances: await chancesOf(p.id),
    drawn: !!st.result, outcome: win ? win.rank : null });
});
export const config = { path: "/api/verify" };
