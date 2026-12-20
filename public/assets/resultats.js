import { api, $, esc, showMsg, reveal, countdown } from "./common.js";
reveal();

async function load() {
  const c = await api("/api/config");
  const box = $("#results");
  if (c.result) {
    $("#title").innerHTML = "LES GAGNANTS<br>SONT <span>CONNUS</span>";
    $("#sub").textContent = `Tirage du ${new Date(c.drawnAt).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Porto-Novo" })} · ${c.result.totalTickets} tickets · ${c.result.totalChances} chances`;
    $("#count").classList.add("hidden");
    box.innerHTML = c.result.public.map((w, i) => `<div class="win ${i > 1 ? "sup" : ""}"><div class="n">${i < 2 ? i + 1 : "S" + (i - 1)}</div>
      <div style="flex:1"><b>${esc(w.name)}</b><div class="hint" style="color:#4c6457">${esc(w.rank)} · ${esc(w.ticketNo)} · ${esc(w.code)}</div></div></div>`).join("")
      + `<p class="hint" style="margin-top:10px">Empreinte de la liste figée :</p><div class="hash">${esc(c.result.listHash)}</div>`;
  } else {
    const target = c.open ? c.closeAt : null;
    if (target) { countdown($("#count"), target); $("#sub").textContent = "Ventes ouvertes. Fermeture puis tirage le 25 décembre (18h puis 20h)."; }
    else $("#count").classList.add("hidden");
    box.innerHTML = c.listHash
      ? `<b>Liste figée</b> le ${esc(new Date(c.frozenAt).toLocaleString("fr-FR", { timeZone: "Africa/Porto-Novo" }))} avec ${c.participants} tickets.<p class="hint" style="margin-top:6px">Empreinte publiée avant le tirage :</p><div class="hash">${esc(c.listHash)}</div>`
      : `<b>${c.participants.toLocaleString("fr-FR")}</b> tickets pour l'instant. L'empreinte de la liste sera publiée à la fermeture des ventes.`;
  }
}

async function verify(code) {
  const m = $("#vmsg");
  if (!code.trim()) return showMsg(m, "Entre un code.");
  try {
    const r = await api(`/api/verify?code=${encodeURIComponent(code)}`);
    if (!r.valid) return showMsg(m, "Code inconnu : ce ticket n'existe pas ou a été mal recopié.");
    const status = r.drawn ? (r.outcome ? `${r.outcome} !` : "Non tiré au sort") : "En attente du tirage";
    showMsg(m, `Ticket authentique · ${r.ticketNo} · ${r.name} · ${r.chances} chance${r.chances > 1 ? "s" : ""} · ${status}`, "ok");
  } catch (e) { showMsg(m, e.message); }
}
$("#vform").addEventListener("submit", (e) => { e.preventDefault(); verify($("#code").value); });
const pre = new URLSearchParams(location.search).get("code");
if (pre) { $("#code").value = pre.toUpperCase().slice(0, 9); verify(pre); }
load().catch((e) => ($("#results").textContent = e.message));
