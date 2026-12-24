/* Graphiques du panel admin */
(function () {
  "use strict";
  const DAY = 86400000;
  const isAdmin = () => !!owner && owner.toBase58() === CONFIG.FEE_WALLET;
  const label = (ms) => new Date(ms).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
  const box = document.createElement("div");
  document.getElementById("admStats").after(box);

  function bars(title, total, color, items) {
    const max = Math.max(...items.map((x) => x.value), 0) || 1;
    return '<div class="card"><h3>' + title + '</h3><p class="muted" style="margin-top:0">Total : ' + total + "</p>" +
      '<div style="display:flex;align-items:flex-end;gap:3px;height:120px;border-bottom:1px solid var(--line)">' +
      items.map((x) => '<div title="' + x.label + " : " + x.text + '" style="flex:1;background:' + color + ";height:" +
        (x.value > 0 ? Math.max(3, x.value / max * 100) : 0) + '%"></div>').join("") +
      '</div><div class="pop-foot"><span>' + items[0].label + "</span><span>" + items[items.length - 1].label + "</span></div></div>";
  }

  async function draw() {
    if (!isAdmin()) { box.innerHTML = ""; return; }
    try {
      const res = await fetch(CONFIG.LEDGER_URL, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const L = await res.json();
      if (!isAdmin()) return;
      if (!L.days || !L.firsts) { box.innerHTML = '<p class="muted">Graphiques en préparation. Revenez après le prochain passage du robot.</p>'; return; }

      const today = Math.floor(Date.now() / DAY) * DAY, days = [], weeks = [];
      for (let i = 29; i >= 0; i--) {
        const ms = today - i * DAY;
        days.push({ label: label(ms), d: L.days[new Date(ms).toISOString().slice(0, 10)] || [0, 0, 0] });
      }
      const firsts = Object.values(L.firsts).map((s) => s * 1000);
      for (let i = 11; i >= 0; i--) {
        const end = today + DAY - i * 7 * DAY, start = end - 7 * DAY;
        const n = firsts.filter((x) => x >= start && x < end).length;
        weeks.push({ label: "Semaine du " + label(start), value: n, text: String(n) });
      }
      const serie = (k, dec) => days.map((x) => ({ label: x.label, value: x.d[k], text: fmt(x.d[k], dec) }));
      const sum = (list) => list.reduce((a, x) => a + x.value, 0);
      const sol = serie(1, 4), fees = serie(2, 6);
      box.innerHTML =
        bars("SOL récupérés par jour (30 jours)", fmt(sum(sol), 4), "var(--sol)", sol) +
        bars("Vos frais par jour (30 jours)", fmt(sum(fees), 6), "var(--mint)", fees) +
        bars("Nouveaux utilisateurs par semaine (12 semaines)", sum(weeks), "var(--amber)", weeks);
    } catch (e) {
      console.error("[RentBack] graphiques", e);
      box.innerHTML = '<p class="muted">Graphiques indisponibles pour le moment.</p>';
    }
  }

  const baseView = onView;
  onView = function (v) { baseView(v); if (v === "admin") draw(); };
  document.getElementById("admRefresh").addEventListener("click", draw);
  if (curView === "admin") draw();
})();
