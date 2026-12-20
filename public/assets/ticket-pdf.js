// Génère le ticket en PDF vectoriel (net à toute taille, QR code lisible, rien de coupé).
// Dessiné directement avec jsPDF : aucune capture d'écran de la page.

const C = {
  deep: [6, 66, 44], green: [11, 94, 63], gold: [233, 185, 73], goldSoft: [243, 210, 122],
  cream: [251, 241, 199], creamLabel: [233, 221, 178], white: [255, 255, 255], ink: [12, 43, 30], brown: [107, 90, 34],
};

async function toDataUrl(url) {
  const blob = await fetch(url).then((r) => r.blob());
  return await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
}

// Les polices standard du PDF ne connaissent que l'alphabet latin courant.
const latin = (s) => String(s ?? "").normalize("NFC").replace(/[^\u0020-\u00FF]/g, (ch) => ch.normalize("NFD").replace(/[^\u0020-\u00FF]/g, "") || "?");

export async function downloadTicketPdf(t) {
  const { jsPDF } = window.jspdf;
  const W = 220, H = 109, X = 5, Y = 5, TW = 210, TH = 99, R = 5, CUT = 150; // mm
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: [W, H], compress: true });
  doc.setProperties({ title: `Ticket ${t.ticketNo} · Tombola WE LOVE EYA`, author: "Tombola WE LOVE EYA" });

  // Fond de page blanc + forme du ticket (coins arrondis), tout le dessin est découpé dedans.
  doc.saveGraphicsState();
  doc.roundedRect(X, Y, TW, TH, R, R, null); doc.clip(); doc.discardPath();

  // Partie principale : vert profond + feuillage en transparence
  doc.setFillColor(...C.deep); doc.rect(X, Y, CUT, TH, "F");
  try {
    const bg = await toDataUrl("/assets/bg-mobile.jpg");
    const p = doc.getImageProperties(bg);
    const h = CUT * (p.height / p.width);
    doc.saveGraphicsState(); doc.setGState(new doc.GState({ opacity: 0.22 }));
    doc.addImage(bg, "JPEG", X, Y - (h - TH) * 0.35, CUT, h, undefined, "FAST");
    doc.restoreGraphicsState();
  } catch { /* le ticket reste valable sans l'image de fond */ }

  // Talon crème
  doc.setFillColor(...C.cream); doc.rect(X + CUT, Y, TW - CUT, TH, "F");
  doc.restoreGraphicsState();

  // Encoches et perforation
  doc.setFillColor(...C.white);
  doc.circle(X, Y + TH / 2, 4.5, "F"); doc.circle(X + TW, Y + TH / 2, 4.5, "F");
  doc.setFillColor(...C.white);
  for (let y = Y + 4; y < Y + TH - 2; y += 4) doc.circle(X + CUT, y, 0.9, "F");

  const mx = X + 10; // marge intérieure
  // Titre
  doc.setFont("helvetica", "bolditalic"); doc.setFontSize(40); doc.setTextColor(...C.gold);
  doc.text("TOMBOLA", mx, Y + 21);
  doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(...C.cream);
  doc.setCharSpace(0.6);
  doc.text("WE LOVE EYA  ·  26 & 27 DÉC  ·  PLACE DE L'AMAZONE", mx, Y + 28);
  doc.setCharSpace(0);
  doc.setDrawColor(...C.goldSoft); doc.setLineWidth(0.3); doc.line(mx, Y + 32, X + CUT - 10, Y + 32);

  // Champs
  const field = (x, y, w, label, value, mono) => {
    doc.setDrawColor(...C.goldSoft); doc.setLineWidth(0.35); doc.roundedRect(x, y, w, 17, 3, 3, "S");
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...C.creamLabel);
    doc.text(label, x + 4, y + 6);
    doc.setFont(mono ? "courier" : "helvetica", "bold"); doc.setTextColor(...C.white);
    let size = mono ? 14 : 15; doc.setFontSize(size);
    const v = latin(value);
    while (doc.getTextWidth(v) > w - 8 && size > 8) { size -= 0.5; doc.setFontSize(size); }
    doc.text(v, x + 4, y + 13.5);
  };
  field(mx, Y + 36, CUT - 20, "Nom du participant", t.name, false);
  const half = (CUT - 24) / 2;
  field(mx, Y + 56, half, "N° Ticket", t.ticketNo, true);
  field(mx + half + 4, Y + 56, half, "Code unique", t.code, true);

  doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(...C.goldSoft); doc.setCharSpace(2.2);
  doc.text("TENTE TA CHANCE", X + CUT / 2, Y + 88, { align: "center" }); doc.setCharSpace(0);

  // QR code vectoriel
  const q = window.qrcode(0, "Q"); q.addData(`${location.origin}/resultats?code=${encodeURIComponent(t.code)}`); q.make();
  const n = q.getModuleCount(), box = 42, sx = X + CUT + (TW - CUT - box) / 2, sy = Y + 12;
  doc.setFillColor(...C.white); doc.setDrawColor(...C.green); doc.setLineWidth(0.8);
  doc.roundedRect(sx - 2, sy - 2, box + 4, box + 4, 2.5, 2.5, "FD");
  const cell = box / n; doc.setFillColor(...C.ink);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) doc.rect(sx + c * cell, sy + r * cell, cell + 0.02, cell + 0.02, "F");

  const sc = X + CUT + (TW - CUT) / 2;
  doc.setFillColor(...C.green); doc.roundedRect(sc - 24, Y + 62, 48, 8, 4, 4, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(6.8); doc.setTextColor(...C.cream);
  doc.text("SCANNEZ POUR VÉRIFIER", sc, Y + 67.3, { align: "center" });
  doc.setFontSize(7); doc.setTextColor(...C.brown); doc.setCharSpace(0.4);
  doc.text("TICKET · 500 FCFA", sc, Y + 78, { align: "center" }); doc.setCharSpace(0);

  doc.save(`ticket-${t.ticketNo}.pdf`);
}
