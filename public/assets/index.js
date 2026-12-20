import { api, $, showMsg, hideMsg, reveal, countdown, store } from "./common.js";

const form = $("#form"), btn = $("#pay"), msg = $("#msg");
let cfg = null;
reveal();

// Code parrain depuis le lien partagé (?p=XXX-XXXX)
const p = new URLSearchParams(location.search).get("p");
if (p) { store.set("wle_ref", p); history.replaceState(null, "", "/"); }
$("#ref").value = (store.get("wle_ref") || "").toString().toUpperCase().slice(0, 12);

// Si un ticket existe déjà sur ce téléphone, on le propose.
if (store.get("wle_ticket_token")) {
  const a = document.createElement("a"); a.href = "/ticket"; a.className = "btn ghost"; a.textContent = "VOIR MON TICKET";
  form.append(a);
}

async function loadConfig() {
  cfg = await api("/api/config");
  $("#nb").textContent = cfg.participants.toLocaleString("fr-FR");
  $("#closeTxt").textContent = new Date(cfg.closeAt).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Porto-Novo" });
  countdown($("#count"), cfg.closeAt, { onEnd: closed });
  if (cfg.kkiapay.sandbox) {
    const demo = document.createElement("div");
    demo.className = "glass"; demo.style.cssText = "padding:12px 14px;margin-top:14px;font-size:13px;border-color:rgba(247,194,30,.9)";
    demo.innerHTML = "<b>Version d'essai.</b> Aucun vrai paiement : pour tester, utilise le numéro <b>97000000</b> dans la fenêtre de paiement. Les tickets d'essai seront effacés avant l'ouverture officielle.";
    document.querySelector(".nav").after(demo);
  }
  if (!cfg.open) closed();
  else if (!cfg.kkiapay.ready) { btn.disabled = true; showMsg(msg, "Le paiement est en cours de configuration. Reviens très bientôt.", "info"); }
}
function closed() {
  btn.disabled = true; btn.textContent = "VENTES CLOSES";
  showMsg(msg, "Les ventes sont closes. Rendez-vous sur la page Résultats.", "info");
}
loadConfig().catch((e) => showMsg(msg, e.message));

// Reprise d'un paiement interrompu (réseau coupé après paiement)
const pendingPay = store.get("wle_pending_pay");
if (pendingPay?.transactionId) confirmPayment(pendingPay.intentId, pendingPay.transactionId, true);

form.addEventListener("submit", async (e) => {
  e.preventDefault(); hideMsg(msg);
  if (!$("#consent").checked) return showMsg(msg, "Coche la case pour accepter le règlement.");
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span> PRÉPARATION…';
  try {
    const intent = await api("/api/intent", { method: "POST", body: {
      name: $("#name").value, phone: $("#phone").value, ref: $("#ref").value.trim(), website: $("#website").value, consent: true } });
    store.set("wle_intent", intent.intentId);
    openPayment(intent);
  } catch (err) {
    showMsg(msg, err.message);
    resetBtn();
  }
});
const resetBtn = () => { btn.disabled = false; btn.textContent = "PAYER 500 FCFA"; };

let current = null, listenersSet = false;
function setListeners() {
  if (listenersSet) return; listenersSet = true;
  window.addSuccessListener?.((res) => { if (!current) return; const it = current; current = null; confirmPayment(it.intentId, res.transactionId); });
  window.addFailedListener?.(() => { current = null; showMsg(msg, "Paiement échoué ou annulé. Tu n'as pas été débité, réessaie."); resetBtn(); });
  window.addKkiapayCloseListener?.(() => { if (current) { current = null; resetBtn(); } });
}
function openPayment(intent) {
  if (cfg.kkiapay.key === "mock") return confirmPayment(intent.intentId, `MOCK-OK_${intent.intentId}`); // test local uniquement
  if (typeof window.openKkiapayWidget !== "function") { showMsg(msg, "Le module de paiement n'a pas pu se charger. Recharge la page."); return resetBtn(); }
  setListeners();
  current = intent;
  window.openKkiapayWidget({ amount: intent.amount, position: "center", sandbox: cfg.kkiapay.sandbox, key: cfg.kkiapay.key,
    name: intent.name, phone: intent.phone, partnerId: intent.intentId, data: intent.intentId, theme: "#0B5E3F" });
}

async function confirmPayment(intentId, transactionId, resumed = false) {
  store.set("wle_pending_pay", { intentId, transactionId });
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span> VÉRIFICATION DU PAIEMENT…';
  showMsg(msg, "Paiement reçu. Vérification auprès de l'opérateur, ne ferme pas la page…", "info");
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await api("/api/confirm", { method: "POST", body: { intentId, transactionId } });
      store.set("wle_ticket_token", r.accessToken);
      store.del("wle_pending_pay"); store.del("wle_intent");
      location.href = `/ticket#t=${r.accessToken}`;
      return;
    } catch (err) {
      if (err.code === "network" || err.status >= 500) { await new Promise((r) => setTimeout(r, 2500 * (attempt + 1))); continue; }
      store.del("wle_pending_pay");
      showMsg(msg, err.message); resetBtn(); return;
    }
  }
  showMsg(msg, "Ton paiement est bien enregistré mais la vérification prend du temps. Recharge cette page dans une minute : ton ticket apparaîtra.", "info");
  resetBtn();
}
