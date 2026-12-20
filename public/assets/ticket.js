import { api, $, showMsg, reveal, ticketHtml, store } from "./common.js";

// Le jeton est dans le fragment (#t=…), jamais envoyé dans les journaux du serveur.
const fromHash = new URLSearchParams(location.hash.slice(1)).get("t");
if (fromHash) { store.set("wle_ticket_token", fromHash); history.replaceState(null, "", "/ticket"); }
const token = fromHash || store.get("wle_ticket_token");

async function load() {
  if (!token) return show("none");
  try {
    const { ticket: t } = await api("/api/my-ticket", { method: "POST", body: { token } });
    render(t);
  } catch (e) {
    if (e.status === 404 || e.status === 400) store.del("wle_ticket_token");
    show("none"); showMsg($("#msg"), e.message);
  }
}
function show(id) { ["loading", "none", "view"].forEach((x) => $("#" + x).classList.toggle("hidden", x !== id)); }

function render(t) {
  $("#tkHost").innerHTML = ticketHtml(t);
  $("#verifyLink").href = `/resultats?code=${encodeURIComponent(t.code)}`;
  $("#ch").textContent = `${t.chances} / ${t.maxChances}`;
  $("#chTxt").textContent = t.nextBonusIn === 0
    ? `${t.paidRefs} filleuls ont payé : tu as atteint le maximum de chances.`
    : `${t.paidRefs} filleul${t.paidRefs > 1 ? "s ont" : " a"} payé. Encore ${t.nextBonusIn} pour gagner +1 chance.`;
  requestAnimationFrame(() => ($("#barFill").style.width = `${Math.round(((t.chances - 1) / (t.maxChances - 1)) * 100)}%`));
  const link = `${location.origin}/?p=${encodeURIComponent(t.refCode)}`;
  $("#refLink").value = link;
  const text = `Tombola WE LOVE EYA : 500 FCFA pour tenter de gagner un ticket Standard du festival (26 et 27 déc., Place de l'Amazone). Participe avec mon lien : ${link}`;
  $("#wa").href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  show("view"); reveal();
}

$("#copyBtn").addEventListener("click", async () => {
  const v = $("#refLink").value;
  try { await navigator.clipboard.writeText(v); } catch { $("#refLink").select(); document.execCommand?.("copy"); }
  $("#copyBtn").textContent = "COPIÉ"; setTimeout(() => ($("#copyBtn").textContent = "COPIER"), 1800);
});

$("#dl").addEventListener("click", async () => {
  const el = $("#ticket"); const b = $("#dl"); b.disabled = true; b.textContent = "…";
  const prev = el.style.transform; el.style.transform = "none";
  try {
    const url = await window.htmlToImage.toPng(el, { pixelRatio: 3, cacheBust: true });
    const a = document.createElement("a"); a.href = url; a.download = "ticket-tombola-wle.png"; a.click();
  } catch { showMsg($("#msg"), "Téléchargement impossible : fais une capture d'écran de ton ticket."); }
  finally { el.style.transform = prev; b.disabled = false; b.textContent = "TÉLÉCHARGER"; }
});

load();
