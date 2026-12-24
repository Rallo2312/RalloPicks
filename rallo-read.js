// Shared bits for Rallo's prop leans (NFL + NBA): the table cell, the
// season-record strip and the weather chip.
(function () {
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PLAY = 0.58;
  const pct = c => Math.round(c * 100) + '%';
  // New rule (Dec 2026): the data job marks plays itself; older data falls back to 58%+.
  const isPlay = x => !!x && (x.play != null ? !!x.play : x.conf >= PLAY);
  // Is this book's line the better one for Rallo's side, compared with the other book?
  function lineEdge(r) {
    const x = r && r.rallo;
    if (!x || r.otherLine == null || Number(r.otherLine) === Number(r.line)) return null;
    const lower = Number(r.line) < Number(r.otherLine);
    return (x.lean === 'over') === lower ? 'better' : 'worse';
  }
  const booksAgree = x => !!(x && x.books && x.books.agree);
  const rank = (x, r) => !x ? -1 : (x.strong ? 0.5 : 0) + (isPlay(x) ? 1 : 0) + (booksAgree(x) ? 0.3 : 0) + x.conf + (r && lineEdge(r) === 'better' ? 0.2 : r && lineEdge(r) === 'worse' ? -0.2 : 0);

  // Table cell: "O 62%" + projection, green for over, red for under; ⭐ for plays.
  function cell(r) {
    const x = r && r.rallo;
    if (!x) return '<td class="rpp-rallo rpp-na" title="Not enough games in this role">—</td>';
    const play = isPlay(x), le = lineEdge(r), other = r.book === 'PrizePicks' ? 'UD' : 'PP';
    const tag = le === 'better' ? '<small class="rr-line good" title="' + esc(other) + ' has ' + esc(r.otherLine) + ': this line is the better one for the ' + x.lean + '">💰 better line</small>'
      : le === 'worse' ? '<small class="rr-line bad" title="Take it on ' + esc(other) + ' at ' + esc(r.otherLine) + ' instead">' + esc(other) + ' ' + esc(r.otherLine) + ' is better</small>' : '';
    const bk = x.books ? '<small class="rr-line ' + (x.books.agree ? 'good' : x.books.disagree ? 'bad' : '') + '" title="Sportsbooks (median of ' + x.books.n + ', vig removed) give the ' + x.lean + ' at this line ' + pct(x.books.ours) + '">' + (x.books.agree ? '📈 ' : '') + 'Books ' + pct(x.books.ours) + '</small>' : '';
    const mv = x.move ? '<small class="rr-line ' + (x.move.ours ? 'good' : 'bad') + '" title="PrizePicks moved this line from ' + esc(x.move.from) + ' to ' + esc(x.move.to) + (x.move.ours ? ': toward Rallo’s side' : ': against Rallo’s side') + '">' + (x.move.ours ? '↗ Moving our way' : '↘ Moving against') + '</small>' : '';
    return '<td class="rpp-rallo ' + x.lean + (play ? ' play' : '') + '" title="Rallo projects ' + esc(x.proj) + (x.reasons && x.reasons.length ? ' · ' + esc(x.reasons.join(' · ')) : '') + '">' +
      '<b>' + (x.strong ? '🔒 ' : play ? '⭐ ' : '') + (x.lean === 'over' ? 'O' : 'U') + ' ' + pct(x.conf) + '</b><small>proj ' + esc(x.proj) + (x.min ? ' · ' + Math.round(x.min) + 'm' : '') + '</small>' + tag + bk + mv + '</td>';
  }

  // Box inside the player chart for the selected market.
  function box(x, line) {
    if (!x) return '';
    const play = isPlay(x);
    return '<div class="rr-box ' + x.lean + '">' +
      '<div class="rr-main"><span>Rallo read</span><b>' + (x.lean === 'over' ? 'Over' : 'Under') + ' ' + esc(line) + '</b>' +
      '<small>' + pct(x.conf) + ' likely · projects <b>' + esc(x.proj) + '</b>' + (x.strong ? ' · 🔒 Strong play' : play ? ' · ⭐ Rallo play' : '') + '</small></div>' +
      (x.reasons && x.reasons.length ? '<ul>' + x.reasons.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '<ul><li>Recent form and season average, no big matchup or game-script edge.</li></ul>') +
      '</div>';
  }

  const wl = r => r && (r.wins + r.losses) ? r.wins + '-' + r.losses + ' <i>' + r.pct + '%</i>' : '—';
  const tone = r => !r || !(r.wins + r.losses) ? '' : r.pct >= 55 ? ' good' : r.pct < 50 ? ' bad' : '';

  // Season record strip. unit: 'week' (NFL) or 'day' (NBA).
  function recordHtml(rec, unit, recent) {
    if (!rec || !rec.all || !(rec.all.wins + rec.all.losses)) {
      return '<div class="rr-record rr-empty"><b>📈 Rallo record</b><span>Tracking every lean from now on. Results show up here once ' +
        (unit === 'week' ? 'this week’s games' : 'tonight’s games') + ' are graded.</span></div>';
    }
    const last = rec.last ? '<div class="rr-cell' + tone(rec.last) + '"><span>' + (unit === 'week' ? 'Last week' : 'Last night') + '</span><b>' + wl(rec.last) + '</b><small>⭐ plays ' + wl(rec.last.plays) + '</small></div>' : '';
    const stats = Object.entries(rec.by_stat || {}).filter(([, v]) => v.wins + v.losses >= 5)
      .sort((a, b) => b[1].pct - a[1].pct).map(([k, v]) => '<span class="rr-chip' + tone(v) + '">' + esc(k) + ' ' + wl(v) + '</span>').join('');
    const conf = Object.entries(rec.by_conf || {}).map(([k, v]) => '<span class="rr-chip' + tone(v) + '">' + esc(k) + '% ' + wl(v) + '</span>').join('');
    const plays = (recent || []).slice(0, 12).map(e => '<span class="rr-chip ' + (e.result === 'win' ? 'good' : e.result === 'loss' ? 'bad' : '') + '" title="Actual ' + esc(e.actual) + '">' +
      (e.result === 'win' ? '✓' : e.result === 'loss' ? '✗' : '–') + ' ' + esc(e.name) + ' ' + (e.lean === 'over' ? 'O' : 'U') + ' ' + esc(e.line) + ' ' + esc(e.stat) + '</span>').join('');
    return '<div class="rr-record">' +
      '<div class="rr-cells">' +
        '<div class="rr-cell' + tone(rec.plays) + '"><span>⭐ Rallo plays</span><b>' + wl(rec.plays) + '</b><small>season' + (rec.plays_new && (rec.plays_new.wins + rec.plays_new.losses) ? ' · new rule ' + wl(rec.plays_new) : ' · new rule from Dec 15') + '</small></div>' +
        '<div class="rr-cell' + tone(rec.all) + '"><span>Every lean</span><b>' + wl(rec.all) + '</b><small>overs ' + wl(rec.over) + ' · unders ' + wl(rec.under) + '</small></div>' +
        last +
        (rec.strong && (rec.strong.wins + rec.strong.losses) ? '<div class="rr-cell' + tone(rec.strong) + '"><span>🔒 Strong plays</span><b>' + wl(rec.strong) + '</b><small>since Dec 15</small></div>' : '') +
        '<div class="rr-cell' + tone(rec.books_agree) + '"><span>📈 Books agree</span><b>' + (rec.books_agree && rec.books_agree.wins + rec.books_agree.losses ? wl(rec.books_agree) : 'New') + '</b><small>' + (rec.books_disagree && rec.books_disagree.wins + rec.books_disagree.losses ? 'books disagree ' + wl(rec.books_disagree) : 'sportsbook odds from Dec 24') + (rec.moving_ours && rec.moving_ours.wins + rec.moving_ours.losses ? ' · line moving our way ' + wl(rec.moving_ours) : '') + '</small></div>' +
      '</div>' +
      '<details class="rr-more"><summary>Accuracy by stat and confidence</summary>' +
        (stats ? '<div class="rr-row"><span>By stat</span>' + stats + '</div>' : '') +
        '<div class="rr-row"><span>By confidence</span>' + conf + '</div>' +
        (plays ? '<div class="rr-row"><span>' + (unit === 'week' ? 'Last week’s plays' : 'Last night’s plays') + '</span>' + plays + '</div>' : '') +
        patternsHtml(rec.patterns) +
        '<p>⭐ plays (new rule from Dec 15): Rallo’s projection is at least 15% off the line, after correcting for how each stat has run this season, and that over/under side hasn’t been a loser this season. Breakeven on PrizePicks / Underdog pick’em is about 54–58% per pick depending on the entry, so plays need to stay above that line.</p>' +
      '</details></div>';
  }

  // Candidate edges being tracked; one becomes 🔒 once it has held up long enough.
  function patternsHtml(list) {
    if (!list || !list.length) return '';
    return '<div class="rr-patterns"><b>🔬 Patterns on watch</b><small>Each one turns into a 🔒 strong play automatically once it has 120+ props over 5+ weeks, wins 58%+, and holds 55%+ in both the early and recent weeks.</small>' +
      list.map(p => '<div class="rr-pat' + (p.active ? ' on' : '') + '"><span>' + esc(p.label) + '</span><b>' + (p.wins + p.losses ? p.wins + '-' + p.losses + ' <i>' + p.pct + '%</i>' : '—') + '</b><small>' +
        (p.active ? '🔒 Active' : 'Watching · ' + Math.min(p.groups, 5) + ' of 5 weeks · ' + (p.wins + p.losses >= 120 ? 'enough props' : (p.wins + p.losses) + ' of 120 props') + (p.pct != null && p.pct < 58 ? ' · not winning enough' : '')) + '</small></div>').join('') + '</div>';
  }

  // Weather chip for outdoor NFL games.
  function wxChip(w) {
    if (!w || w.roof !== 'open') return '';
    const bits = [];
    if (w.wind >= 15) bits.push('💨 ' + w.wind + ' mph');
    if (w.precip >= 50) bits.push((w.snow ? '❄️ ' : '🌧️ ') + w.precip + '%');
    if (w.temp <= 25) bits.push('🥶 ' + w.temp + '°');
    if (!bits.length) return '';
    return ' <span class="rr-wx" title="' + esc(w.text || '') + ' · ' + esc(w.temp) + '°F, wind ' + esc(w.wind) + ' mph, precip ' + esc(w.precip) + '%">' + bits.join(' ') + '</span>';
  }

  function wxText(w) {
    if (!w) return null;
    if (w.roof === 'dome') return { big: 'Dome', small: 'No weather impact', tone: 'avg' };
    if (w.roof === 'retractable') return { big: 'Roof', small: 'Retractable roof · usually closed in bad weather', tone: 'avg' };
    if (w.roof !== 'open') return null;
    const bad = w.wind >= 15 || w.precip >= 60 || w.temp <= 25;
    return { big: w.temp + '°F · ' + w.wind + ' mph', small: (w.text || '') + (w.precip ? ' · ' + w.precip + '% precip' : ''), tone: bad ? 'tough' : 'avg' };
  }

  // ---------- saved picks (pick builder) ----------
  // A pick is tied to one game (gid), so the same prop next week/night is a new pick.
  const pickId = p => p.key + '@' + (p.gid || '');
  function grade(p, actual) {
    if (actual === 'void') return { ...p, result: 'void' };
    if (actual == null) return p;
    const res = actual === Number(p.line) ? 'push' : (actual > Number(p.line)) === (p.side === 'over') ? 'win' : 'loss';
    return { ...p, result: res, actual: Math.round(actual * 10) / 10 };
  }
  function pickCard(p, short) {
    const id = esc(pickId(p)), started = p.gameDate && Date.parse(p.gameDate) < Date.now();
    const head = '<div class="rpp-pickhead"><b>' + esc(p.name) + '</b><button class="rpp-x" data-remove="' + id + '" aria-label="Remove">✕</button></div>' +
      '<div class="rpp-sub">' + (p.book ? '<span class="rpp-book">' + esc(short[p.book] || p.book) + '</span> ' : '') + esc(p.stat) + ': <b class="rpp-accent">' + esc(p.line) + '</b> · ' + esc(p.matchup) + '</div>';
    if (p.result) {
      const txt = { win: '✓ Hit', loss: '✗ Miss', push: '– Push', void: 'Void (did not play)' }[p.result];
      return '<div class="rpp-pickcard rr-graded ' + p.result + '">' + head + '<div class="rr-pickres"><b>' + txt + '</b><span>' + (p.side === 'over' ? 'Over' : 'Under') + ' ' + esc(p.line) +
        (p.actual != null ? ' · finished with ' + esc(p.actual) : '') + '</span></div></div>';
    }
    if (started) {
      return '<div class="rpp-pickcard">' + head + '<div class="rr-pickres pending"><b>⏳ ' + (p.side === 'over' ? 'Over' : 'Under') + '</b><span>Game started · result after the box score posts</span></div></div>';
    }
    return '<div class="rpp-pickcard">' + head + '<div class="rpp-ou"><button class="rpp-side' + (p.side === 'under' ? ' on' : '') + '" data-pick="' + esc(p.key) + '" data-gid="' + esc(p.gid || '') + '" data-side="under">Under</button>' +
      '<button class="rpp-side' + (p.side === 'over' ? ' on' : '') + '" data-pick="' + esc(p.key) + '" data-gid="' + esc(p.gid || '') + '" data-side="over">Over</button></div></div>';
  }
  function slipSummary(list) {
    const w = list.filter(p => p.result === 'win').length, l = list.filter(p => p.result === 'loss').length;
    return entryOdds(list) + (w + l ? '<div class="rr-slip-sum">Your graded picks: <b>' + w + '-' + l + '</b> (' + Math.round(w / (w + l) * 100) + '%)</div>' : '');
  }

  // ---------- entry odds ----------
  // What we save with a pick: Rallo's lean, whether it was a ⭐ play, and the line edge.
  const pickMeta = r => ({ lean: r.rallo ? r.rallo.lean : null, play: isPlay(r.rallo), strong: !!(r.rallo && r.rallo.strong), edge: lineEdge(r) });
  // Hit chance per pick, from how picks like it have actually done (backtest:
  // ⭐ plays ~57%, other Rallo leans ~51%, going against Rallo ~49%).
  function pickChance(p) {
    let c = !p.lean ? 0.5 : p.side !== p.lean ? 0.49 : p.strong ? 0.62 : p.play ? 0.57 : 0.51;
    if (p.lean && p.side === p.lean) c += p.edge === 'better' ? 0.02 : p.edge === 'worse' ? -0.02 : 0;
    return c;
  }
  // Standard PrizePicks payouts (they vary by state and promos: check the app).
  const POWER = { 2: 3, 3: 6, 4: 10, 5: 20, 6: 37.5 };
  const FLEX = { 3: { 3: 3, 2: 1 }, 4: { 4: 6, 3: 1.5 }, 5: { 5: 10, 4: 2, 3: 0.4 }, 6: { 6: 25, 5: 2, 4: 0.4 } };
  function hitDist(ps) {           // chance of exactly k hits
    let d = [1];
    ps.forEach(p => { const n = new Array(d.length + 1).fill(0); d.forEach((v, k) => { n[k] += v * (1 - p); n[k + 1] += v * p; }); d = n; });
    return d;
  }
  // ---------- correlated picks (NFL) ----------
  // How often two props go over together, measured on 2022-26 weekly stats
  // (each player vs his own season-to-date median). phi > 0: they hit together.
  const CORR = {"self|RB RRY|RB RY": 0.675, "self|TE REC|TE RECY": 0.525, "self|WR REC|WR RECY": 0.52, "self|RB REC|RB RECY": 0.508, "self|QB PA|QB PY": 0.413, "self|RB RECY|RB RRY": 0.309, "same|QB PY|WR RECY": 0.281, "same|QB PY|WR REC": 0.205, "same|QB PA|RB REC": 0.199, "same|QB PY|RB RECY": 0.197, "same|QB PA|TE REC": 0.192, "same|QB PY|TE RECY": 0.184, "same|QB PY|TE REC": 0.178, "same|QB PY|RB REC": 0.174, "same|QB PA|WR REC": 0.174, "same|QB PA|TE RECY": 0.166, "self|RB REC|RB RRY": 0.164, "same|QB PA|RB RY": -0.153, "same|QB PA|RB RECY": 0.143, "same|RB REC|RB REC": 0.14, "same|RB RY|RB RY": 0.138, "same|QB PA|WR RECY": 0.124, "opp|RB RY|RB RY": -0.106, "same|QB PY|RB RY": -0.102, "same|QB PA|RB RRY": -0.081, "same|RB REC|RB RY": -0.077, "same|RB RY|TE REC": -0.077, "opp|RB RRY|RB RY": -0.073, "opp|QB PY|QB PY": 0.07, "same|RB RRY|RB RY": 0.07, "same|RB REC|RB RECY": 0.068, "opp|QB PY|WR RECY": 0.066, "opp|QB PA|RB REC": -0.065, "opp|RB RRY|RB RRY": -0.064, "opp|QB PA|WR RECY": 0.062, "same|RB RRY|TE REC": -0.059, "opp|QB PY|WR REC": 0.055, "same|RB RECY|RB RY": -0.054, "opp|RB REC|TE RECY": -0.054, "self|RB REC|RB RY": -0.052, "opp|QB PY|QB RY": -0.05, "opp|RB REC|RB RY": 0.049, "same|RB RECY|RB RECY": 0.049, "opp|RB RY|WR RECY": -0.048, "same|RB RRY|WR REC": -0.048, "opp|TE RECY|TE RECY": 0.045, "opp|QB PA|WR REC": 0.043, "same|TE REC|WR REC": 0.043, "same|RB RRY|RB RRY": 0.042, "self|QB PA|QB RY": 0.04, "opp|QB RY|RB REC": 0.04};
  const STAT_CODE = { 'Pass Yards': 'PY', 'Pass Attempts': 'PA', 'Rush Yards': 'RY', 'Receiving Yards': 'RECY', 'Receptions': 'REC', 'Rush + Rec Yards': 'RRY' };
  function pairCorr(a, b) {
    if (a.sport !== 'NFL' || b.sport !== 'NFL' || !a.pos || !b.pos || !a.team || !b.team) return 0;
    const ca = STAT_CODE[a.stat], cb = STAT_CODE[b.stat]; if (!ca || !cb) return 0;
    const same = a.pid && a.pid === b.pid;
    const rel = same ? 'self' : a.team === b.team ? 'same' : (a.opp === b.team || b.opp === a.team) ? 'opp' : null;
    if (!rel) return 0;
    const ka = a.pos + ' ' + ca, kb = b.pos + ' ' + cb;
    const phi = CORR[rel + '|' + (ka < kb ? ka + '|' + kb : kb + '|' + ka)] || 0;
    return (a.side === b.side ? 1 : -1) * phi;
  }
  function corrMatrix(list) {
    return list.map((a, i) => list.map((b, j) => i === j ? 1 : Math.sin(Math.PI / 2 * pairCorr(a, b))));
  }
  function cholesky(R) {
    const n = R.length, L = R.map(() => new Array(n).fill(0));
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      let s = R[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) { if (s <= 1e-9) return null; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
    }
    return L;
  }
  const invNorm = p => { // Acklam's approximation
    const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924], b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857], c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878], d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
    if (p < 0.02425) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - 0.02425) return -invNorm(1 - p);
    const q = p - 0.5, r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  };
  function hitDistCorr(ps, R) {
    const n = ps.length, L = R && R.some((row, i) => row.some((v, j) => i !== j && v)) ? cholesky(R) : null;
    if (!L) return hitDist(ps);
    let seed = 12345; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296; };
    const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    const cut = ps.map(invNorm), d = new Array(n + 1).fill(0), N = 40000;
    for (let s = 0; s < N; s++) {
      const z = []; for (let i = 0; i < n; i++) z.push(gauss());
      let k = 0;
      for (let i = 0; i < n; i++) { let x = 0; for (let j = 0; j <= i; j++) x += L[i][j] * z[j]; if (x < cut[i]) k++; }
      d[k]++;
    }
    return d.map(v => v / N);
  }
  function entryValue(ps, R) {
    const n = ps.length, d = R ? hitDistCorr(ps, R) : hitDist(ps), out = { all: d[n] };
    if (POWER[n]) out.power = d[n] * POWER[n];
    if (FLEX[n]) out.flex = Object.entries(FLEX[n]).reduce((s, [k, m]) => s + d[k] * m, 0);
    return out;
  }
  function bestEntry(ps, R) {
    const order = ps.map((p, i) => i).sort((a, b) => ps[b] - ps[a]);
    let best = null;
    for (let n = 2; n <= Math.min(6, order.length); n++) {
      const idx = order.slice(0, n);
      const v = entryValue(idx.map(i => ps[i]), R ? idx.map(i => idx.map(j => R[i][j])) : null);
      [['Power', v.power], ['Flex', v.flex]].forEach(([type, ev]) => { if (ev != null && (!best || ev > best.ev)) best = { n, type, ev }; });
    }
    return best;
  }
  const money = v => '$' + v.toFixed(2);
  function entryOdds(list) {
    const open = list.filter(p => !p.result && !(p.gameDate && Date.parse(p.gameDate) < Date.now()));
    if (open.length < 2) return open.length ? '<div class="rr-entry"><b>🎯 Entry odds</b><span>Add at least one more pick to see your chances.</span></div>' : '';
    const ps = open.map(pickChance), n = ps.length, R = corrMatrix(open), v = entryValue(ps, R), best = bestEntry(ps, R);
    const indep = hitDist(ps)[n], links = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const c = pairCorr(open[i], open[j]); if (Math.abs(c) < 0.08) continue;
      const last = p => esc(p.name.split(' ').slice(-1)[0]);
      links.push('<span class="rr-chip ' + (c > 0 ? 'good' : 'bad') + '" title="Measured on 2022-26 games">' + (c > 0 ? '🔗 ' : '⚠ ') + last(open[i]) + ' ' + esc(open[i].side) + ' + ' + last(open[j]) + ' ' + esc(open[j].side) + (c > 0 ? ': tend to hit together' : ': work against each other') + '</span>');
    }
    const corrHtml = links.length ? '<div class="rr-pchips rr-links">' + links.join('') + '</div><small>With these pairs, your chance all hit is ' + (v.all >= indep ? 'higher' : 'lower') + ' than if the picks were unrelated (' + Math.round(indep * 1000) / 10 + '% → ' + Math.round(v.all * 1000) / 10 + '%).</small>' : '';
    const line = (label, ev) => ev == null ? '' : '<div class="rr-ev' + (ev >= 1 ? ' good' : ' bad') + '"><span>' + label + '</span><b>' + money(ev) + '</b><small>back per $1, on average</small></div>';
    const verdict = !best || best.ev < 1
      ? 'None of these entries is expected to make money. Swap your weakest picks for 🔒 or ⭐ plays with a 💰 better line.'
      : best.n === n ? 'Best entry: all ' + n + ' as a <b>' + best.type + '</b> play.'
      : 'Best entry: your strongest <b>' + best.n + '</b> as a <b>' + best.type + '</b> play (' + money(best.ev) + ' per $1). Each extra pick adds more risk than reward.';
    const chips = open.map((p, i) => '<span class="rr-chip' + (ps[i] >= 0.55 ? ' good' : ps[i] < 0.5 ? ' bad' : '') + '">' + esc(p.name.split(' ').slice(-1)[0]) + ' ' + Math.round(ps[i] * 100) + '%' + (p.lean && p.side === p.lean ? (p.strong ? ' 🔒' : p.play ? ' ⭐' : '') : '') + (p.edge === 'better' && p.side === p.lean ? ' 💰' : '') + '</span>').join('');
    return '<div class="rr-entry"><b>🎯 Entry odds · ' + n + ' picks</b>' +
      '<div class="rr-all">Chance all ' + n + ' hit: <b>' + (v.all * 100 < 1 ? (v.all * 100).toFixed(1) : Math.round(v.all * 100)) + '%</b></div>' +
      '<div class="rr-evs">' + line('Power · all must hit', v.power) + line('Flex · pays with a miss', v.flex) + '</div>' +
      (n > 6 ? '<small>PrizePicks entries max out at 6 picks.</small>' : '') +
      '<p>' + verdict + '</p><div class="rr-pchips">' + chips + '</div>' + corrHtml +
      '<small>Hit chances are from how picks like these have done: 🔒 strong plays about 62%, ⭐ plays about 57%, other Rallo leans about 51%, against Rallo about 49%; ±2% for a better or worse line. Standard PrizePicks payouts; promos and your state can change them.</small></div>';
  }

  // ---------- Rallo 6: the day's best 6-pick, built from the board ----------
  // 🔒 strong plays first, then ⭐ plays by confidence. Starters only, one prop per
  // player, at most 2 per game, games not started yet. NFL: skip pairs that work
  // against each other. Starts with the next game day and adds later days if short.
  function pickSix(rows, sport) {
    const now = Date.now(), dayOf = d => new Date(d).toLocaleDateString();
    const cands = rows.filter(r => r.book === 'PrizePicks' && r.rallo && isPlay(r.rallo) && r.gameDate && Date.parse(r.gameDate) > now
      && (sport === 'NBA' ? r.starter : !r.backup) && !(r.rest && r.rallo.lean === 'over'))
      .map(r => ({ r, s: (r.rallo.strong ? 1 : 0) + (booksAgree(r.rallo) ? 0.5 : 0) + (r.rallo.move && r.rallo.move.ours ? 0.01 : 0) + r.rallo.conf + (lineEdge(r) === 'better' ? 0.02 : lineEdge(r) === 'worse' ? -0.02 : 0) }))
      .sort((a, b) => b.s - a.s);
    const days = [...new Set(cands.map(c => c.r.gameDate).sort().map(dayOf))];
    const pick = [], players = new Set(), perGame = {};
    for (let d = 0; d < days.length && pick.length < 6; d++) {
      for (const { r } of cands) {
        if (pick.length >= 6) break;
        if (days.indexOf(dayOf(r.gameDate)) > d || players.has(r.id)) continue;
        const g = r.team && r.opp ? [r.team, r.opp].sort().join('-') : r.gid || r.gameLabel || r.matchup;
        if ((perGame[g] || 0) >= 2) continue;
        const asPick = { sport, pos: r.pos, team: r.team, opp: r.opp, stat: r.stat, side: r.rallo.lean, pid: r.id, name: r.name };
        if (sport === 'NFL' && pick.some(x => pairCorr(asPick, x.asPick) < -0.05)) continue;
        pick.push({ r, asPick }); players.add(r.id); perGame[g] = (perGame[g] || 0) + 1;
      }
    }
    return pick;
  }
  function sixHtml(rows, sport, record) {
    const six = pickSix(rows, sport);
    if (six.length < 2) return '';
    const metas = six.map(({ r }) => ({ ...pickMeta(r), side: r.rallo.lean, sport, pos: r.pos, team: r.team, opp: r.opp, stat: r.stat, pid: r.id, name: r.name }));
    const ps = metas.map(pickChance), R = sport === 'NFL' ? corrMatrix(metas) : null, v = entryValue(ps, R), n = ps.length;
    const fmtN = x => Number.isInteger(x) ? x : x.toFixed(1);
    const when = d => new Date(d).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const rec = record && record.strong && (record.strong.wins + record.strong.losses) ? ' · 🔒 plays are ' + record.strong.wins + '-' + record.strong.losses + ' this season' : '';
    const best = v.flex != null && v.power != null ? (v.flex >= v.power * 0.85 ? 'Flex' : 'Power') : v.power != null ? 'Power' : 'Flex';
    return '<div class="rr-six"><div class="rr-six-head"><b>🎯 Rallo ' + n + '</b><span>Today’s best ' + n + '-pick, built from the board' + esc(rec) + '</span></div>' +
      '<ol>' + six.map(({ r }, i) => '<li><span class="rr-six-tag">' + (r.rallo.strong ? '🔒' : '⭐') + '</span><div><b>' + esc(r.name) + '</b> <em class="' + (r.rallo.lean === 'over' ? 'up' : 'down') + '">' + (r.rallo.lean === 'over' ? 'Over' : 'Under') + ' ' + fmtN(r.line) + ' ' + esc(r.stat) + '</em>' + (booksAgree(r.rallo) ? ' <small class="rr-line good">📈 Books ' + pct(r.rallo.books.ours) + '</small>' : '') +
        '<small>' + esc(r.matchup || '') + ' · ' + esc(when(r.gameDate)) + ' · Rallo ' + r.rallo.proj + ' · ' + Math.round(ps[i] * 100) + '% hit rate for picks like this</small></div></li>').join('') + '</ol>' +
      '<div class="rr-six-odds"><span>All ' + n + ' hit: <b>' + Math.round(v.all * 1000) / 10 + '%</b></span>' +
        (v.power != null ? '<span>Power: <b>' + money(v.power) + '</b> back per $1</span>' : '') + (v.flex != null ? '<span>Flex: <b>' + money(v.flex) + '</b> back per $1</span>' : '') +
        '<span>Play it as <b>' + best + '</b></span></div>' +
      '<button type="button" class="rr-six-add" data-six-add="' + sport + '">➕ Add all ' + n + ' to my Pick Builder</button>' +
      '<small class="rr-six-note">Rebuilt every time the data updates (injuries, starters, lines). If PrizePicks doesn’t offer one of these sides, swap it for the next ⭐ play on the board. Research only, not a guarantee.</small></div>';
  }

  window.RalloRead = { pickSix, sixHtml, isPlay, rank, lineEdge, pickMeta, pickChance, entryValue, bestEntry, pairCorr, corrMatrix, hitDistCorr, cell, box, recordHtml, wxChip, wxText, PLAY, pickId, grade, pickCard, slipSummary };
})();
