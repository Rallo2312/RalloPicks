// Shared bits for Rallo's prop leans (NFL + NBA): the table cell, the
// season-record strip and the weather chip.
(function () {
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PLAY = 0.58;
  const pct = c => Math.round(c * 100) + '%';
  // New rule (Dec 2026): the data job marks plays itself; older data falls back to 58%+.
  const isPlay = x => !!x && (x.play != null ? !!x.play : x.conf >= PLAY);
  const rank = x => !x ? -1 : (isPlay(x) ? 1 : 0) + x.conf;

  // Table cell: "O 62%" + projection, green for over, red for under; ⭐ for plays.
  function cell(r) {
    const x = r && r.rallo;
    if (!x) return '<td class="rpp-rallo rpp-na" title="Not enough games in this role">—</td>';
    const play = isPlay(x);
    return '<td class="rpp-rallo ' + x.lean + (play ? ' play' : '') + '" title="Rallo projects ' + esc(x.proj) + (x.reasons && x.reasons.length ? ' · ' + esc(x.reasons.join(' · ')) : '') + '">' +
      '<b>' + (play ? '⭐ ' : '') + (x.lean === 'over' ? 'O' : 'U') + ' ' + pct(x.conf) + '</b><small>proj ' + esc(x.proj) + (x.min ? ' · ' + Math.round(x.min) + 'm' : '') + '</small></td>';
  }

  // Box inside the player chart for the selected market.
  function box(x, line) {
    if (!x) return '';
    const play = isPlay(x);
    return '<div class="rr-box ' + x.lean + '">' +
      '<div class="rr-main"><span>Rallo read</span><b>' + (x.lean === 'over' ? 'Over' : 'Under') + ' ' + esc(line) + '</b>' +
      '<small>' + pct(x.conf) + ' likely · projects <b>' + esc(x.proj) + '</b>' + (play ? ' · ⭐ Rallo play' : '') + '</small></div>' +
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
      '</div>' +
      '<details class="rr-more"><summary>Accuracy by stat and confidence</summary>' +
        (stats ? '<div class="rr-row"><span>By stat</span>' + stats + '</div>' : '') +
        '<div class="rr-row"><span>By confidence</span>' + conf + '</div>' +
        (plays ? '<div class="rr-row"><span>' + (unit === 'week' ? 'Last week’s plays' : 'Last night’s plays') + '</span>' + plays + '</div>' : '') +
        '<p>⭐ plays (new rule from Dec 15): Rallo’s projection is at least 15% off the line, after correcting for how each stat has run this season, and that over/under side hasn’t been a loser this season. Breakeven on PrizePicks / Underdog pick’em is about 54–58% per pick depending on the entry, so plays need to stay above that line.</p>' +
      '</details></div>';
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
    return w + l ? '<div class="rr-slip-sum">Your graded picks: <b>' + w + '-' + l + '</b> (' + Math.round(w / (w + l) * 100) + '%)</div>' : '';
  }

  window.RalloRead = { isPlay, rank, cell, box, recordHtml, wxChip, wxText, PLAY, pickId, grade, pickCard, slipSummary };
})();
