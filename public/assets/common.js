// Outils communs aux pages publiques (aucun secret ici).
export async function api(path, { method = "GET", body } = {}) {
  let r;
  try {
    r = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  } catch {
    throw Object.assign(new Error("Connexion impossible. Vérifie ton internet et réessaie."), { code: "network" });
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.message || "Erreur inattendue."), { code: data.error, status: r.status });
  return data;
}

export const $ = (s, el = document) => el.querySelector(s);
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export function showMsg(el, text, kind = "err") {
  el.className = `msg show ${kind}`;
  el.textContent = text;
}
export const hideMsg = (el) => (el.className = "msg");

// Apparition des blocs au défilement
export function reveal() {
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("on"), io.unobserve(e.target))), { threshold: 0.12 });
  document.querySelectorAll(".rv").forEach((el) => io.observe(el));
}

export function countdown(el, target, { onEnd } = {}) {
  const pad = (n) => String(n).padStart(2, "0");
  const tick = () => {
    const ms = Math.max(0, new Date(target) - Date.now());
    const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60, s = Math.floor(ms / 1e3) % 60;
    el.innerHTML = [[pad(d), "JOURS"], [pad(h), "HEURES"], [pad(m), "MIN"], [pad(s), "SEC"]].map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join("");
    if (ms <= 0) { clearInterval(t); onEnd?.(); }
  };
  const t = setInterval(tick, 1000); tick();
}

// QR code en SVG (bibliothèque chargée globalement : qrcode)
export function qrSvg(text) {
  const q = window.qrcode(0, "Q"); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

export function ticketHtml(t) {
  const verifyUrl = `${location.origin}/resultats?code=${encodeURIComponent(t.code)}`;
  return `<div class="tk" id="ticket">
    <div class="tk-main">
      <h4>TOMBOLA</h4>
      <div class="tk-ev">WE LOVE EYA · <b>26 &amp; 27 DÉC</b> · PLACE DE L'AMAZONE</div>
      <div class="tk-f"><small>Nom du participant</small><b>${esc(t.name)}</b></div>
      <div class="tk-row">
        <div class="tk-f"><small>N° Ticket</small><b class="mono">${esc(t.ticketNo)}</b></div>
        <div class="tk-f"><small>Code unique</small><b class="mono">${esc(t.code)}</b></div>
      </div>
      <div class="tk-slogan">TENTE TA CHANCE</div>
    </div>
    <div class="tk-stub">
      <div class="tk-qr">${qrSvg(verifyUrl)}</div>
      <div class="tk-meta"><div class="tk-scan">SCANNEZ POUR VÉRIFIER</div>
      <div class="tk-price">TICKET · 500 FCFA</div></div>
    </div>
  </div>`;
}

export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
