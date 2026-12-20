// Gel de la liste et tirage au sort pondéré, atomiques et à usage unique.
import crypto from "node:crypto";
import { CFG, db, sha256, maskName, freezeAllowedAt, now, HttpError } from "./core.mjs";

export async function autoFreeze() {
  if (now() < freezeAllowedAt()) return;
  const [st] = await db().sql`SELECT frozen_at FROM draw_state WHERE id = 1`;
  if (!st.frozen_at) await freeze("system").catch((e) => { if (!/already_frozen/.test(e.message)) throw e; });
}

export async function freeze(actor) {
  if (now() < freezeAllowedAt()) throw new HttpError(409, "too_early", `Le gel n'est possible qu'à partir de ${freezeAllowedAt().toLocaleString("fr-FR", { timeZone: "Africa/Porto-Novo" })}.`);
  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    // Le verrou attend la fin des paiements en cours, puis bloque les suivants.
    const { rows: [st] } = await client.query("SELECT frozen_at FROM draw_state WHERE id = 1 FOR UPDATE");
    if (st.frozen_at) { await client.query("ROLLBACK"); return; }
    await client.query("UPDATE draw_state SET frozen_at = NOW() WHERE id = 1");
    const { rows } = await client.query(`
      SELECT p.id, p.ticket_no, p.code,
        (SELECT COUNT(*)::int FROM participants c WHERE c.referred_by = p.id AND c.status='paid' AND c.referral_void = FALSE) AS refs
      FROM participants p WHERE p.status = 'paid' ORDER BY p.ticket_seq`);
    const list = rows.map((r) => ({ t: r.ticket_no, c: r.code, w: 1 + Math.min(CFG.maxBonus, Math.floor(r.refs / CFG.perBonus)) }));
    const hash = sha256(JSON.stringify(list));
    await client.query("UPDATE draw_state SET list_hash = $1, snapshot = $2 WHERE id = 1", [hash, JSON.stringify(list)]);
    await client.query("INSERT INTO audit_log (actor, action, detail) VALUES ($1,'freeze',$2)", [actor, JSON.stringify({ hash, tickets: list.length })]);
    await client.query("COMMIT");
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; } finally { client.release(); }
}

const RANKS = ["Gagnant 1", "Gagnant 2", "Suppléant 1", "Suppléant 2"];
export async function draw(actor) {
  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [st] } = await client.query("SELECT * FROM draw_state WHERE id = 1 FOR UPDATE");
    if (!st.frozen_at) throw new HttpError(409, "not_frozen", "La liste doit d'abord être figée.");
    if (st.drawn_at) throw new HttpError(409, "already", "Le tirage a déjà eu lieu.");
    const pool = [...st.snapshot];
    if (pool.length < 1) throw new HttpError(409, "empty", "Aucun participant.");
    const picks = [];
    while (picks.length < RANKS.length && pool.length) {
      const total = pool.reduce((s, e) => s + e.w, 0);
      let r = crypto.randomInt(total);
      const i = pool.findIndex((e) => (r -= e.w) < 0);
      picks.push({ rank: RANKS[picks.length], ticket_no: pool[i].t, code: pool[i].c, weight: pool[i].w });
      pool.splice(i, 1);
    }
    const { rows: names } = await client.query("SELECT code, name FROM participants WHERE code = ANY($1)", [picks.map((p) => p.code)]);
    const nameOf = Object.fromEntries(names.map((n) => [n.code, n.name]));
    const result = {
      picks,
      public: picks.map((p) => ({ rank: p.rank, name: maskName(nameOf[p.code] || "?"), ticketNo: p.ticket_no, code: `${p.code.slice(0, 2)}••-••${p.code.slice(-2)}` })),
      totalTickets: st.snapshot.length, totalChances: st.snapshot.reduce((s, e) => s + e.w, 0), listHash: st.list_hash,
    };
    await client.query("UPDATE draw_state SET drawn_at = NOW(), drawn_by = $1, result = $2 WHERE id = 1", [actor, JSON.stringify(result)]);
    await client.query("INSERT INTO audit_log (actor, action, detail) VALUES ($1,'draw',$2)", [actor, JSON.stringify(picks)]);
    await client.query("COMMIT");
    return result;
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; } finally { client.release(); }
}
