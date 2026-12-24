/* Panel admin : affiché seulement pour CONFIG.FEE_WALLET */
(function () {
  "use strict";
  const isAdmin = () => !!owner && owner.toBase58() === CONFIG.FEE_WALLET;
  const num = (n) => Number(n || 0).toLocaleString("fr-FR");
  const day = (ts) => (ts ? new Date(ts * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "—");
  const link = (a) => '<a href="https://solscan.io/account/' + esc(a) + '" target="_blank" rel="noopener" title="' + esc(a) + '">' + esc(short(a)) + "</a>";
  const stat = (k, v, s) => '<div class="stat"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="s">' + (s || "") + "</div></div>";
  const table = (heads, rows) => '<div class="card flush" style="overflow-x:auto"><table><thead><tr>' + heads.map((h) => "<th>" + h + "</th>").join("") +
    "</tr></thead><tbody>" + (rows.length ? rows.map((r) => "<tr>" + r.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("")
    : '<tr><td colspan="' + heads.length + '" class="muted">Rien à afficher.</td></tr>') + "</tbody></table></div>";

  const section = document.createElement("section");
  section.dataset.section = "admin";
  section.className = "hidden";
  section.innerHTML = '<h1>Admin</h1><div id="admLocked" class="card muted">Accès réservé au wallet de frais.</div>' +
    '<div id="admBody" class="hidden"><p class="sub" id="admState"></p><div class="grid" id="admStats"></div>' +
    '<div class="actions"><button class="btn ghost small" id="admRefresh">Actualiser</button><button class="btn ghost small" id="admCsv">Exporter les utilisateurs (CSV)</button></div>' +
    '<h2>Utilisateurs</h2><input id="admSearch" placeholder="Chercher une adresse ou un code" autocomplete="off" style="margin-bottom:12px"><div id="admUsers"></div>' +
    '<h2>Parrains</h2><div id="admRefs"></div><h2>Codes réservés</h2><div id="admCodes"></div><h2>Dernières opérations</h2><div id="admOps"></div></div>';
  document.querySelector("main.content").appendChild(section);

  const nav = document.createElement("a");
  nav.href = "#admin";
  nav.dataset.view = "admin";
  nav.className = "hidden";
  nav.innerHTML = '<svg class="i"><use href="#ic-shield"/></svg><span>Admin</span>';
  document.querySelector(".dnav").appendChild(nav);

  const codeOf = (a) => regCache?.byWallet[a] || "";
  const users = () => Object.entries(ledger.users).map(([a, u]) => ({ a, ops: u[0], total: u[1], last: u[2] })).sort((x, y) => y.total - x.total);

  function drawUsers() {
    const q = $("admSearch").value.trim().toLowerCase();
    const list = users().filter((u) => !q || u.a.toLowerCase().includes(q) || codeOf(u.a).includes(q));
    $("admUsers").innerHTML = table(["Wallet", "Code", "Opérations", "Récupéré", "Dernière activité"],
      list.slice(0, 200).map((u) => [link(u.a), esc(codeOf(u.a) || "—"), num(u.ops), fmt(u.total, 4), day(u.last)])) +
      '<p class="muted">' + num(list.length) + " wallet(s)" + (list.length > 200 ? ", 200 affichés. Le CSV contient tout." : "") + "</p>";
  }

  async function draw(force) {
    const ok = isAdmin();
    $("admLocked").classList.toggle("hidden", ok);
    $("admBody").classList.toggle("hidden", !ok);
    if (!ok) return;
    $("admState").textContent = "Chargement…";
    try {
      await loadServiceData(force);
      await loadRegistry(force).catch(() => {});
      const balance = await connection.getBalance(feeWallet).catch(() => null);
      if (!isAdmin()) return;
      const L = ledger, all = users(), now = Date.now() / 1000;
      const active = (d) => all.filter((u) => now - u.last < d * 86400).length;
      const paid = Object.values(L.refs).reduce((s, r) => s + r.e, 0);
      const fees = Math.max(0, L.total * CONFIG.FEE_PERCENT / 100 - paid);
      $("admState").textContent = (ledgerComplete(L) ? "Historique complet. " : "Historique encore en lecture. ") +
        "Dernière mise à jour : " + (L.at ? day(L.at / 1000) : "—");
      $("admStats").innerHTML =
        stat("Solde du wallet de frais", balance == null ? "—" : fmt(balance, 4), balance == null ? "" : usd(balance)) +
        stat("Frais gagnés (estimation)", fmt(fees, 4), "maximum, hors part des parrains") +
        stat("Versé aux parrains", fmt(paid, 4), usd(paid)) +
        stat("SOL récupérés", fmt(L.total, 3), usd(L.total)) +
        stat("Utilisateurs", num(all.length), num(active(1)) + " actifs sur 24 h, " + num(active(7)) + " sur 7 j") +
        stat("Opérations", num(L.ops), "depuis le " + day(L.first));
      drawUsers();
      $("admRefs").innerHTML = table(["Parrain", "Code", "Filleuls", "Opérations", "Gagné"],
        Object.entries(L.refs).sort((a, b) => b[1].e - a[1].e).slice(0, 100)
          .map(([a, r]) => [link(a), esc(codeOf(a) || "—"), num(Object.keys(r.f).length), num(r.n), fmt(r.e, 6)]));
      $("admCodes").innerHTML = table(["Code", "Wallet"],
        Object.entries(regCache?.codes || {}).map(([c, a]) => [esc(c), link(a)]));
      $("admOps").innerHTML = table(["Date", "Wallet", "Reçu", "Transaction"],
        L.recent.map(([a, net, ts, sig]) => [day(ts), link(a), fmt(net, 4), '<a href="https://solscan.io/tx/' + esc(sig) + '" target="_blank" rel="noopener">Solscan</a>']));
    } catch (e) {
      console.error("[RentBack] admin", e);
      $("admState").textContent = "Lecture impossible pour le moment. Cliquez sur Actualiser.";
    }
  }

  $("admSearch").oninput = () => { if (isAdmin() && ledger) drawUsers(); };
  $("admRefresh").onclick = async () => { $("admRefresh").disabled = true; await draw(true); $("admRefresh").disabled = false; };
  $("admCsv").onclick = () => {
    if (!isAdmin() || !ledger) return;
    const rows = [["wallet", "code", "operations", "sol_recuperes", "derniere_activite"],
      ...users().map((u) => [u.a, codeOf(u.a), u.ops, (u.total / 1e9).toFixed(9), u.last ? new Date(u.last * 1000).toISOString() : ""])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" }));
    a.download = "rentback-utilisateurs.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  VIEWS.push("admin");
  const baseView = onView, baseIdentity = renderIdentity;
  onView = function (v) { baseView(v); if (v === "admin") draw(); };
  renderIdentity = function () {
    baseIdentity();
    nav.classList.toggle("hidden", !isAdmin());
    if (!isAdmin()) { $("admBody").classList.add("hidden"); $("admLocked").classList.remove("hidden"); }
  };
  renderIdentity();
  if (location.hash === "#admin") route();
})();
