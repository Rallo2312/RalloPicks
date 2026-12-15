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
  const rank = (x, r) => !x ? -1 : (x.strong ? 0.5 : 0) + (isPlay(x) ? 1 : 0) + x.conf + (r && lineEdge(r) === 'better' ? 0.2 : r && lineEdge(r) === 'worse' ? -0.2 : 0);

  // Table cell: "O 62%" + projection, green for over, red for under; ⭐ for plays.
  function cell(r) {
    const x = r && r.rallo;
    if (!x) return '<td class="rpp-rallo rpp-na" title="Not enough games in this role">—</td>';
    const play = isPlay(x), le = lineEdge(r), other = r.book === 'PrizePicks' ? 'UD' : 'PP';
    const tag = le === 'better' ? '<small class="rr-line good" title="' + esc(other) + ' has ' + esc(r.otherLine) + ': this line is the better one for the ' + x.lean + '">💰 better line</small>'
      : le === 'worse' ? '<small class="rr-line bad" title="Take it on ' + esc(other) + ' at ' + esc(r.otherLine) + ' instead">' + esc(other) + ' ' + esc(r.otherLine) + ' is better</small>' : '';
    return '<td class="rpp-rallo ' + x.lean + (play ? ' play' : '') + '" title="Rallo projects ' + esc(x.proj) + (x.reasons && x.reasons.length ? ' · ' + esc(x.reasons.join(' · ')) : '') + '">' +
      '<b>' + (x.strong ? '🔒 ' : play ? '⭐ ' : '') + (x.lean === 'over' ? 'O' : 'U') + ' ' + pct(x.conf) + '</b><small>proj ' + esc(x.proj) + (x.min ? ' · ' + Math.round(x.min) + 'm' : '') + '</small>' + tag + '</td>';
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
  function entryValue(ps) {
    const n = ps.length, d = hitDist(ps), out = { all: d[n] };
    if (POWER[n]) out.power = d[n] * POWER[n];
    if (FLEX[n]) out.flex = Object.entries(FLEX[n]).reduce((s, [k, m]) => s + d[k] * m, 0);
    return out;
  }
  function bestEntry(ps) {
    const sorted = ps.slice().sort((a, b) => b - a);
    let best = null;
    for (let n = 2; n <= Math.min(6, sorted.length); n++) {
      const v = entryValue(sorted.slice(0, n));
      [['Power', v.power], ['Flex', v.flex]].forEach(([type, ev]) => { if (ev != null && (!best || ev > best.ev)) best = { n, type, ev }; });
    }
    return best;
  }
  const money = v => '$' + v.toFixed(2);
  function entryOdds(list) {
    const open = list.filter(p => !p.result && !(p.gameDate && Date.parse(p.gameDate) < Date.now()));
    if (open.length < 2) return open.length ? '<div class="rr-entry"><b>🎯 Entry odds</b><span>Add at least one more pick to see your chances.</span></div>' : '';
    const ps = open.map(pickChance), n = ps.length, v = entryValue(ps), best = bestEntry(ps);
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
      '<p>' + verdict + '</p><div class="rr-pchips">' + chips + '</div>' +
      '<small>Hit chances are from how picks like these have done: 🔒 strong plays about 62%, ⭐ plays about 57%, other Rallo leans about 51%, against Rallo about 49%; ±2% for a better or worse line. Standard PrizePicks payouts; promos and your state can change them.</small></div>';
  }

  window.RalloRead = { isPlay, rank, lineEdge, pickMeta, pickChance, entryValue, bestEntry, cell, box, recordHtml, wxChip, wxText, PLAY, pickId, grade, pickCard, slipSummary };
})();
