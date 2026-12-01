// Token Launch Radar dashboard. Reads window.RADAR (written beside this
// page by main.ts) and renders the ranked board, a filterable table, and a
// per-protocol detail view with the model's own inputs and the farm plan.
// No network: every byte shown comes from the data file beside the page.
(function () {
  "use strict";

  var DATA = window.RADAR || { rows: [], as_of: "", floor_usd: 0, model: {} };
  var rows = DATA.rows || [];
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });
  var watchlist = {};
  (DATA.watchlist || []).forEach(function (s) { watchlist[s] = true; });

  var state = { q: "", cat: "", sort: "rank", dir: 1 };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  function money(n) {
    if (n === null || n === undefined) return "—";
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    return "$" + Math.round(n);
  }

  function moneyFull(n) {
    if (n === null || n === undefined) return "—";
    return "$" + Math.round(n).toLocaleString("en-US");
  }

  function pct(n) {
    if (n === null || n === undefined) return "—";
    var s = (n > 0 ? "+" : "") + n.toFixed(2) + "%";
    return s;
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function categories() {
    var seen = {};
    rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if (state.cat && r.category !== state.cat) return false;
      if (!q) return true;
      var hay = (r.name + " " + r.slug + " " + (r.category || "")).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var key = state.sort;
    list.sort(function (a, b) {
      var d = 0;
      if (key === "rank") d = a.rank - b.rank;
      else if (key === "value") d = b.implied_value_usd - a.implied_value_usd;
      else if (key === "tvl") d = b.tvl_usd - a.tvl_usd;
      else if (key === "age") d = b.age_days - a.age_days;
      else if (key === "name") d = a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      else if (key === "growth") d = (b.change_7d || 0) - (a.change_7d || 0);
      return key === "rank" ? d : d * state.dir;
    });
    return list;
  }

  function renderMasthead(app) {
    var head = el("header", "masthead");
    var h1 = el("h1", null, "Token Launch Radar");
    var lede = el("p", "lede",
      "Which pre-token protocol is worth farming next, and what to do about it. " +
      "Every protocol below records no token yet; each is ranked by what its " +
      "launch would be worth, with the steps to farm it.");
    var meta = el("p", "meta-line");
    meta.innerHTML =
      "Snapshot <b>" + esc(DATA.as_of || "") + "</b> · " +
      "<b>" + rows.length + "</b> protocols ranked · " +
      "<b>" + (DATA.watchlist_size || 0) + "</b> on the watchlist · " +
      "floor <b>" + money(DATA.floor_usd) + "</b> TVL · " +
      "values are the radar's own claim, not a price.";
    head.appendChild(h1);
    head.appendChild(lede);
    head.appendChild(meta);
    app.appendChild(head);

    var note = el("section", "model-note");
    var nh = el("h2", null, "How the implied value is worked out");
    var np = el("p");
    var m = DATA.model || {};
    np.innerHTML =
      "Implied value = TVL × <code>" + (m.base_multiple || 0.25) + "</code> " +
      "(base) × growth (7-day TVL change, halved, clamped) × maturity " +
      "(0.6 rising to 1.0 over three years) × chain reach " +
      "(+4% per extra chain, up to five). A protocol's value follows from the " +
      "snapshot's own figures — its TVL, its growth, how long it has run with " +
      "no token, and how many chains it runs on — never from a hand-kept list.";
    note.appendChild(nh);
    note.appendChild(np);
    app.appendChild(note);
  }

  function renderSpotlight(app) {
    var sec = el("section", "spotlight");
    sec.appendChild(el("h2", null, "Top five to farm first"));
    var grid = el("div", "spot-grid");
    rows.slice(0, 5).forEach(function (r) {
      var b = el("button", "spot");
      b.setAttribute("type", "button");
      b.addEventListener("click", function () { location.hash = "#detail/" + r.slug; });
      b.appendChild(el("div", "spot-rank", "#" + r.rank + " · " + (r.category || "Uncategorised")));
      b.appendChild(el("div", "spot-name", r.name));
      b.appendChild(el("div", "spot-value", money(r.implied_value_usd)));
      b.appendChild(el("div", "spot-sub",
        "TVL " + money(r.tvl_usd) + " · " + r.chains.length +
        (r.chains.length === 1 ? " chain" : " chains") + " · " + r.age_days + " days old"));
      grid.appendChild(b);
    });
    sec.appendChild(grid);
    app.appendChild(sec);
  }

  function renderControls(app, onChange) {
    var box = el("div", "controls");
    var search = el("input");
    search.setAttribute("type", "search");
    search.setAttribute("placeholder", "Search a protocol, slug or category…");
    search.setAttribute("aria-label", "Search protocols");
    search.value = state.q;
    search.addEventListener("input", function () {
      state.q = search.value;
      onChange();
    });
    var cat = el("select");
    cat.setAttribute("aria-label", "Filter by category");
    var optAll = el("option", null, "All categories");
    optAll.value = "";
    cat.appendChild(optAll);
    categories().forEach(function (c) {
      var o = el("option", null, c);
      o.value = c;
      if (state.cat === c) o.selected = true;
      cat.appendChild(o);
    });
    cat.addEventListener("change", function () {
      state.cat = cat.value;
      onChange();
    });
    var sort = el("select");
    sort.setAttribute("aria-label", "Sort the board");
    [["rank", "Sort: rank"], ["value", "Sort: implied value"], ["tvl", "Sort: TVL"],
     ["growth", "Sort: 7-day growth"], ["age", "Sort: age"], ["name", "Sort: name"]]
      .forEach(function (pair) {
        var o = el("option", null, pair[1]);
        o.value = pair[0];
        if (state.sort === pair[0]) o.selected = true;
        sort.appendChild(o);
      });
    sort.addEventListener("change", function () {
      state.sort = sort.value;
      onChange();
    });
    var count = el("span", "count");
    box.appendChild(search);
    box.appendChild(cat);
    box.appendChild(sort);
    box.appendChild(count);
    app.appendChild(box);
    return count;
  }

  function renderBoard(app, countEl) {
    var wrap = el("div", "board-wrap");
    var list = filteredRows();
    countEl.textContent = list.length + " of " + rows.length + " shown";
    if (list.length === 0) {
      wrap.appendChild(el("div", "empty", "Nothing matches that filter. Clear the search or pick another category."));
      app.appendChild(wrap);
      return;
    }
    var table = el("table", "board");
    var thead = el("thead");
    var hr = el("tr");
    ["Rank", "Protocol", "Category", "Chains", "TVL", "7d", "Age", "Implied value"].forEach(function (h) {
      var th = el("th", null, h);
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = el("tbody");
    list.forEach(function (r) {
      var tr = el("tr");
      tr.addEventListener("click", function () { location.hash = "#detail/" + r.slug; });
      var rank = el("td", "num rank", "#" + r.rank);
      var name = el("td", "name");
      name.innerHTML = esc(r.name) + (watchlist[r.slug] ? '<span class="watch">WATCHLIST</span>' : "");
      var cat = el("td", "cat", r.category || "—");
      var chains = el("td", "chains", r.chains.slice(0, 3).join(", ") + (r.chains.length > 3 ? " +" + (r.chains.length - 3) : ""));
      var tvl = el("td", "num", money(r.tvl_usd));
      var chg = el("td", "num " + (r.change_7d === null ? "" : r.change_7d >= 0 ? "up" : "down"), pct(r.change_7d));
      var age = el("td", "num", r.age_days + "d");
      var val = el("td", "num value", money(r.implied_value_usd));
      [rank, name, cat, chains, tvl, chg, age, val].forEach(function (c) { tr.appendChild(c); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    app.appendChild(wrap);
  }

  function renderDetail(app, slug) {
    var r = bySlug[slug];
    var det = el("article", "detail");
    var back = el("button", "back", "← Back to the board");
    back.setAttribute("type", "button");
    back.addEventListener("click", function () { location.hash = ""; });
    det.appendChild(back);
    if (!r) {
      det.appendChild(el("h2", null, "Protocol not found"));
      det.appendChild(el("p", "sub", "No protocol with that slug is on this board."));
      app.appendChild(det);
      return;
    }
    det.appendChild(el("h2", null, "#" + r.rank + " · " + r.name));
    var sub = el("p", "sub",
      (r.category || "Uncategorised") + " · " + r.chains.join(", ") +
      " · records no token · listed " + (r.listed_at || "date unknown"));
    if (watchlist[r.slug]) {
      var wb = el("span", "watch", "WATCHLIST");
      sub.appendChild(wb);
    }
    det.appendChild(sub);
    var grid = el("div", "stat-grid");
    var stats = [
      ["Implied value", moneyFull(r.implied_value_usd), false],
      ["TVL", moneyFull(r.tvl_usd), false],
      ["7-day change", pct(r.change_7d), false],
      ["Age", r.age_days + " days", false],
    ];
    stats.forEach(function (s) {
      var st = el("div", "stat");
      st.appendChild(el("div", "k", s[0]));
      st.appendChild(el("div", "v", s[1]));
      grid.appendChild(st);
    });
    det.appendChild(grid);

    det.appendChild(el("h3", null, "How the value is built"));
    var mt = el("table", "model-table");
    var mo = r.model || {};
    var mrows = [
      ["TVL × base multiple (" + (mo.base_multiple || 0.25) + ")", moneyFull(r.tvl_usd * (mo.base_multiple || 0.25))],
      ["Growth multiplier (" + (mo.growth_pct === null ? "no change reported" : mo.growth_pct + "%") + ")", String(mo.growth_multiplier)],
      ["Maturity multiplier (" + mo.age_days + " days)", String(mo.maturity_multiplier)],
      ["Chain multiplier (" + r.chains.length + (r.chains.length === 1 ? " chain" : " chains") + ")", String(mo.chain_multiplier)],
    ];
    mrows.forEach(function (pair) {
      var tr = el("tr");
      tr.appendChild(el("td", null, pair[0]));
      tr.appendChild(el("td", null, pair[1]));
      mt.appendChild(tr);
    });
    var trT = el("tr", "total");
    trT.appendChild(el("td", null, "Implied value"));
    trT.appendChild(el("td", null, moneyFull(r.implied_value_usd)));
    mt.appendChild(trT);
    det.appendChild(mt);

    det.appendChild(el("h3", null, "How to farm it — seven steps"));
    var ol = el("ol", "steps");
    (r.farm_steps || []).forEach(function (s) {
      ol.appendChild(el("li", null, s));
    });
    det.appendChild(ol);
    det.appendChild(el("p", "note",
      "A protocol that records no token may still have one its record does not " +
      "carry. Never pay to claim, and claim only from the link the protocol " +
      "itself publishes."));
    app.appendChild(det);
  }

  function renderFoot(app) {
    var f = el("p", "foot",
      "Source: " + (DATA.source || "") + " · Model " + (DATA.model_version || "") +
      " · " + (DATA.board_size || rows.length) + " rows: " + (DATA.watchlist_size || 0) +
      " watchlist + " + (DATA.early_size || 0) + " early, " + (DATA.live_size || 0) +
      " set aside. Values are this radar's own claim.");
    app.appendChild(f);
  }

  function render() {
    var app = document.getElementById("app");
    app.textContent = "";
    var hash = (location.hash || "").replace(/^#/, "");
    renderMasthead(app);
    if (hash.indexOf("detail/") === 0) {
      renderDetail(app, decodeURIComponent(hash.slice(7)));
      renderFoot(app);
      return;
    }
    if (hash.indexOf("cat/") === 0) {
      state.cat = decodeURIComponent(hash.slice(4));
      state.q = "";
    } else if (hash.indexOf("q/") === 0) {
      state.q = decodeURIComponent(hash.slice(2));
      state.cat = "";
    }
    renderSpotlight(app);
    var countEl = renderControls(app, render);
    renderBoard(app, countEl);
    renderFoot(app);
  }

  window.addEventListener("hashchange", render);
  render();
})();
