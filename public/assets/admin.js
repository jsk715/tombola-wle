import { api, $, esc, showMsg, hideMsg, qrSvg } from "./common.js";

const authMsg = $("#authMsg"), dashMsg = $("#dashMsg");
let me = null, page = 0, timer = null;

// ---------- Connexion ----------
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === t));
  $("#loginForm").classList.toggle("hidden", t.dataset.tab !== "login");
  $("#setupForm").classList.toggle("hidden", t.dataset.tab !== "setup");
  $("#setupQr").classList.add("hidden"); hideMsg(authMsg);
}));

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault(); hideMsg(authMsg);
  try {
    await api("/api/admin/login", { method: "POST", body: { email: $("#lEmail").value, password: $("#lPass").value, code: $("#lCode").value } });
    $("#lPass").value = ""; $("#lCode").value = "";
    start();
  } catch (err) { showMsg(authMsg, err.message); }
});

$("#setupForm").addEventListener("submit", async (e) => {
  e.preventDefault(); hideMsg(authMsg);
  try {
    const r = await api("/api/admin/setup", { method: "POST", body: { email: $("#sEmail").value, setupKey: $("#sKey").value, password: $("#sPass").value } });
    $("#qrBox").innerHTML = qrSvg(r.uri);
    $("#secretTxt").textContent = r.secret.replace(/(.{4})/g, "$1 ").trim();
    $("#setupForm").classList.add("hidden"); $("#setupQr").classList.remove("hidden");
  } catch (err) { showMsg(authMsg, err.message); }
});
$("#setupConfirm").addEventListener("click", async () => {
  hideMsg(authMsg);
  try {
    await api("/api/admin/setup-confirm", { method: "POST", body: { email: $("#sEmail").value, password: $("#sPass").value, code: $("#sCode").value } });
    $("#sKey").value = ""; $("#sPass").value = "";
    start();
  } catch (err) { showMsg(authMsg, err.message); }
});

$("#logout").addEventListener("click", async () => { await api("/api/admin/logout", { method: "POST", body: {} }).catch(() => {}); location.reload(); });

async function start() {
  try { me = await api("/api/admin/me"); } catch { me = null; }
  $("#auth").classList.toggle("hidden", !!me);
  $("#dash").classList.toggle("hidden", !me);
  if (!me) return;
  $("#who").textContent = `${me.email} · ${me.role === "draw" ? "responsable (tous les droits)" : "consultation"}`;
  document.body.classList.toggle("readonly", me.role !== "draw");
  await refresh();
  clearInterval(timer); timer = setInterval(() => refresh().catch(() => {}), 20000);
}

// ---------- Tableau de bord ----------
const fcfa = (n) => Number(n || 0).toLocaleString("fr-FR");
const dt = (d) => d ? new Date(d).toLocaleString("fr-FR", { timeZone: "Africa/Porto-Novo", dateStyle: "short", timeStyle: "short" }) : "–";

async function refresh() {
  let o;
  try { o = await api("/api/admin/overview"); }
  catch (e) { if (e.status === 401) return location.reload(); throw e; }
  $("#kPaid").textContent = fcfa(o.kpi.paid); $("#kPaid24").textContent = `+${o.kpi.paid24} sur 24 h`;
  $("#kRev").textContent = fcfa(o.kpi.revenue); $("#kCh").textContent = fcfa(o.kpi.chances);
  $("#kPend").textContent = `${o.kpi.pending} inscriptions non payées`;
  $("#kSales").textContent = o.sales.open ? "OUVERTES" : "CLOSES"; $("#kClose").textContent = `Fermeture ${dt(o.sales.closeAt)}`;
  $("#top").innerHTML = o.top.length ? o.top.map((t) => `<div class="row2"><span>${esc(t.name)}</span><b>${t.refs} filleuls</b></div>`).join("") : "Aucun parrainage pour l'instant.";
  renderDraw(o);
  await loadOrphans(o.kpi.orphans, o.kpi.late);
  await loadRows();
}

function renderDraw(o) {
  const d = o.draw, box = $("#drawBox");
  if (d.result) {
    box.innerHTML = `Tirage fait le ${dt(d.drawnAt)} par ${esc(d.drawnBy)}.` + d.result.picks.map((p) =>
      `<div class="row2"><span>${esc(p.rank)}</span><b>${esc(p.ticket_no)} · ${esc(p.code)}</b></div>`).join("") +
      `<p class="hint">Vérifie le code et la pièce d'identité du gagnant avant de remettre le ticket Standard.</p>`;
    return;
  }
  if (!d.frozenAt) {
    if (me.role !== "draw") { box.innerHTML = `Liste non figée. Gel automatique le ${dt(o.sales.freezeAt)}.`; return; }
    box.innerHTML = `Liste non figée. Gel possible à partir du ${dt(o.sales.freezeAt)} (15 min après la fermeture, pour les paiements en cours). Il se fait aussi automatiquement.
      <button class="btn sm" id="freezeBtn" style="margin-top:10px;width:100%">FIGER LA LISTE</button>`;
    $("#freezeBtn").onclick = () => act("/api/admin/freeze", {}, "Liste figée.");
    return;
  }
  box.innerHTML = `Liste figée le ${dt(d.frozenAt)}.<div class="hash">${esc(d.listHash)}</div>` + (me.role === "draw"
    ? `<label class="l">Tape TIRAGE pour confirmer</label><input class="in" id="drawConfirm" autocomplete="off"><button class="btn o" id="drawBtn">LANCER LE TIRAGE (UNE SEULE FOIS)</button>`
    : `<p class="hint" style="margin-top:8px">Seul le responsable du tirage peut le lancer.</p>`);
  $("#drawBtn")?.addEventListener("click", () => act("/api/admin/draw", { confirm: $("#drawConfirm").value.trim().toUpperCase() }, "Tirage effectué. Résultats publiés."));
}

async function loadOrphans(n, late) {
  const box = $("#orph");
  if (!n && !late) { box.textContent = "Rien à régulariser."; return; }
  const { list } = await api("/api/admin/orphans");
  box.innerHTML = (late ? `<p>${late} paiement(s) reçu(s) après la fermeture : à rembourser (filtre « Payés trop tard »).</p>` : "") +
    list.map((x) => `<div class="row2"><span class="mono">${esc(x.kkiapay_tx)}</span><span>${esc(x.amount ?? "?")} F · ${esc(x.reason)}</span></div>`).join("") +
    (list.length ? `<p class="hint">Pour rattacher un paiement : filtre « En attente », trouve la personne, bouton « Rattacher ».</p>` : "");
}

async function loadRows() {
  const status = $("#fStatus").value, q = $("#fQ").value.trim();
  const { list } = await api(`/api/admin/participants?status=${status}&q=${encodeURIComponent(q)}&page=${page}`);
  $("#rows").innerHTML = list.length ? list.map((p) => `<tr>
    <td class="mono">${esc(p.ticket_no || "–")}</td><td class="mono">${esc(p.code || "–")}</td><td>${esc(p.name)}</td><td class="mono">${esc(p.phone)}</td>
    <td>${esc(p.parrain || "–")}</td><td>${p.refs}</td><td><b>${p.status === "paid" ? p.chances : "–"}</b></td>
    <td>${p.status === "paid"
      ? `<button class="mini" data-a="link" data-id="${p.id}">Lien ticket</button><button class="mini ${p.referral_void ? "" : "warn"}" data-a="void" data-v="${!p.referral_void}" data-id="${p.id}">${p.referral_void ? "Rétablir parrainage" : "Annuler parrainage"}</button>`
      : p.status === "pending" ? `<button class="mini" data-a="attach" data-id="${p.id}">Rattacher</button>` : `<span class="hint" style="color:#a3361b">${esc(p.kkiapay_tx || "")}</span>`}</td></tr>`).join("")
    : `<tr><td colspan="8" style="text-align:center;padding:18px">Aucun résultat.</td></tr>`;
}

$("#rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const id = Number(b.dataset.id);
  if (b.dataset.a === "link") {
    if (!confirm("Créer un nouveau lien de ticket ? L'ancien lien ne marchera plus.")) return;
    try {
      const r = await api("/api/admin/reissue-link", { method: "POST", body: { id } });
      const url = location.origin + r.path;
      await navigator.clipboard.writeText(url).catch(() => {});
      prompt("Nouveau lien copié. Envoie-le au participant sur WhatsApp :", url);
    } catch (err) { showMsg(dashMsg, err.message); }
  } else if (b.dataset.a === "void") {
    act("/api/admin/void-referral", { id, void: b.dataset.v === "true" }, "Parrainage mis à jour.");
  } else if (b.dataset.a === "attach") {
    const tx = prompt("Référence de la transaction KkiaPay (vérifiée auprès de KkiaPay avant validation) :");
    if (tx) act("/api/admin/attach-payment", { id, transactionId: tx.trim() }, "Paiement rattaché, ticket créé.");
  }
});

async function act(path, body, okText) {
  hideMsg(dashMsg);
  try { await api(path, { method: "POST", body }); showMsg(dashMsg, okText, "ok"); await refresh(); }
  catch (err) { showMsg(dashMsg, err.message); }
}

let deb;
$("#fQ").addEventListener("input", () => { clearTimeout(deb); deb = setTimeout(() => { page = 0; loadRows(); }, 350); });
$("#fStatus").addEventListener("change", () => { page = 0; loadRows(); });
$("#prev").addEventListener("click", () => { if (page > 0) { page--; loadRows(); } });
$("#next").addEventListener("click", () => { page++; loadRows(); });

start();
