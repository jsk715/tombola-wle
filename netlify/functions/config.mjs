// Données publiques : état des ventes, compteur, empreinte de la liste, résultats.
import { CFG, db, json, handler, salesOpen, freezeAllowedAt, now } from "../../lib/core.mjs";
import { autoFreeze } from "../../lib/draw.mjs";

export default handler(["GET"], async () => {
  await autoFreeze();
  const [{ n }] = await db().sql`SELECT COUNT(*)::int AS n FROM participants WHERE status = 'paid'`;
  const [st] = await db().sql`SELECT frozen_at, list_hash, drawn_at, result FROM draw_state WHERE id = 1`;
  return json({
    price: CFG.price,
    closeAt: CFG.closeAt.toISOString(),
    open: salesOpen() && !st.frozen_at,
    participants: n,
    kkiapay: { key: CFG.kkMock ? "mock" : CFG.kkPublic, sandbox: CFG.kkSandbox, ready: CFG.kkMock || !!CFG.kkPublic },
    frozenAt: st.frozen_at, listHash: st.list_hash, freezeAt: freezeAllowedAt().toISOString(),
    drawnAt: st.drawn_at,
    result: st.result ? { public: st.result.public, totalTickets: st.result.totalTickets, totalChances: st.result.totalChances, listHash: st.result.listHash } : null,
    serverTime: now().toISOString(),
  }, 200, { "cache-control": "public, max-age=10" });
});
export const config = { path: "/api/config" };
