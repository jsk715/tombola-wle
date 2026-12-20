import { CFG, db, chancesFor } from "./core.mjs";

export async function paidRefsOf(id) {
  const [{ n }] = await db().sql`SELECT COUNT(*)::int AS n FROM participants
    WHERE referred_by = ${id} AND status = 'paid' AND referral_void = FALSE`;
  return n;
}
export const chancesOf = async (id) => chancesFor(await paidRefsOf(id));

export async function ticketView(p, { owner = false } = {}) {
  const refs = await paidRefsOf(p.id);
  const bonus = Math.min(CFG.maxBonus, Math.floor(refs / CFG.perBonus));
  return {
    name: p.name, ticketNo: p.ticket_no, code: p.code,
    paidRefs: refs, chances: 1 + bonus, maxChances: 1 + CFG.maxBonus,
    nextBonusIn: bonus >= CFG.maxBonus ? 0 : CFG.perBonus - (refs % CFG.perBonus),
    ...(owner ? { refCode: p.ref_code, phoneEnd: p.phone.slice(-2) } : {}),
  };
}
