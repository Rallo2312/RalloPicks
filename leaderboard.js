/* RalloPicks Hit-rate Leaderboard: the strongest overs, unders and biggest line
   moves across every prop on one screen. Attached to a Projections view as a
   "Table | Leaderboard" switch; rows come from that view's table rows. */
(function () {
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const SHORT = { PrizePicks: 'PP', Underdog: 'UD' };
  const MIN_GAMES = 5, TOP = 12;

  function item(r, rank, kind) {
    const pct = kind === 'under' ? 100 - r.l10.pct : r.l10?.pct;
    const l5 = r.l5 ? (kind === 'under' ? 100 - r.l5.pct : r.l5.pct) : null;
    const x = r.rallo;
    if (kind === 'rallo') kind = x.lean;
    const main = kind === 'moves'
      ? '<b class="rlb-big ' + (r.move > 0 ? 'up' : 'down') + '">' + (r.move > 0 ? '▲' : '▼') + Math.abs(r.move) + '</b><small>from ' + esc(r.open) + '</small>'
      : x && arguments[2] === 'rallo' ? '<b class="rlb-big">' + Math.round(x.conf * 100) + '%</b><small>proj ' + esc(x.proj) + '</small>'
      : '<b class="rlb-big">' + pct + '%</b><small>L10 ' + (kind === 'under' ? 'unders' : 'overs') + (l5 != null ? ' · L5 ' + l5 + '%' : '') + '</small>';
    return '<button class="rlb-item" data-lb="' + esc(r.key) + '"><span class="rlb-rank">' + rank + '</span>' +
      '<span class="rpp-face">' + (r.headshot ? '<img src="' + esc(r.headshot) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<b>' + esc((r.name || '').split(' ').map(s => s[0]).join('').slice(0, 2)) + '</b></span>' +
      '<span class="rlb-who"><b>' + esc(r.name) + '</b><small><span class="rpp-book">' + esc(SHORT[r.book] || r.book) + '</span> ' +
      (kind === 'under' ? 'U ' : kind === 'over' ? 'O ' : '') + esc(r.line) + ' ' + esc(r.stat) + ' · ' + esc(r.matchup) + '</small></span>' +
      '<span class="rlb-val">' + main + '</span></button>';
  }

  function attach({ view, rows, onOpen }) {
    const top = view.querySelector('.rpp-top'), main = view.querySelector('.rpp-main');
    if (!top || !main || view.querySelector('.rlb-mode')) return null;
    const state = { mode: 'table', book: 'ALL' };
    const mode = document.createElement('div');
    mode.className = 'rlb-mode';
    mode.innerHTML = '<button data-mode="table" class="on">Table</button><button data-mode="leaders">🔥 Leaderboard</button>';
    top.querySelector('h2').after(mode);
    const host = document.createElement('div');
    host.className = 'rlb'; host.hidden = true;
    main.appendChild(host);

    function render() {
      if (state.mode !== 'leaders') return;
      const all = rows().filter(r => state.book === 'ALL' || r.book === state.book);
      const rated = all.filter(r => r.l10 && r.l10.n >= MIN_GAMES);
      const tie = (a, b) => (b.l5?.pct ?? 0) - (a.l5?.pct ?? 0) || (b.diff ?? 0) - (a.diff ?? 0);
      // With both books, keep each player's stat once (its best line for that list).
      const once = list => { const seen = new Set(); return list.filter(r => { const k = r.id + '|' + r.stat; if (seen.has(k)) return false; seen.add(k); return true; }); };
      const overs = once(rated.slice().sort((a, b) => b.l10.pct - a.l10.pct || tie(a, b))).slice(0, TOP);
      const unders = once(rated.slice().sort((a, b) => a.l10.pct - b.l10.pct || -tie(a, b))).slice(0, TOP);
      const plays = once(all.filter(r => window.RalloRead ? RalloRead.isPlay(r.rallo) : (r.rallo && r.rallo.conf >= 0.58)).sort((a, b) => b.rallo.conf - a.rallo.conf)).slice(0, TOP);
      const moves = all.filter(r => r.move).sort((a, b) => Math.abs(b.move) - Math.abs(a.move)).slice(0, TOP);
      const col = (title, hint, list, kind, empty) => '<section class="rlb-col"><h3>' + title + '</h3><p>' + hint + '</p>' +
        (list.length ? list.map((r, i) => item(r, i + 1, kind)).join('') : '<div class="rpp-empty">' + empty + '</div>') + '</section>';
      host.innerHTML =
        '<div class="rlb-books">' + [['ALL', 'Both books'], ['PrizePicks', 'PrizePicks'], ['Underdog', 'Underdog']].map(([v, l]) =>
          '<button data-lbbook="' + v + '" class="' + (state.book === v ? 'on' : '') + '">' + l + '</button>').join('') + '</div>' +
        '<div class="rlb-grid">' +
          col('⭐ Rallo plays', 'Our strongest leans for the posted line (58%+).', plays, 'rallo', 'No 58%+ leans right now.') +
          col('🔥 Best overs', 'Highest over rate in the last 10 games (5+ games played).', overs, 'over', 'No props with enough games yet.') +
          col('🧊 Best unders', 'Lowest over rate in the last 10 games.', unders, 'under', 'No props with enough games yet.') +
          col('📈 Line moves', 'Biggest change since the line opened.', moves, 'moves', 'No line has moved yet. Moves show up after the next data update.') +
        '</div><p class="rpp-foot">Hit rates use each book’s current line. Research only, not betting advice.</p>';
    }
    function setMode(m) {
      state.mode = m;
      mode.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
      main.querySelectorAll(':scope > .rpp-filters, :scope > .rpp-table-wrap, :scope > .rpp-foot').forEach(x => { x.style.display = m === 'leaders' ? 'none' : ''; });
      host.hidden = m !== 'leaders';
      render();
    }
    mode.addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
    host.addEventListener('click', e => {
      const b = e.target.closest('[data-lbbook]'); if (b) { state.book = b.dataset.lbbook; return render(); }
      const it = e.target.closest('[data-lb]'); if (it) { const r = rows().find(x => x.key === it.dataset.lb); if (r) onOpen(r); }
    });
    return { refresh: render };
  }

  window.RalloLeaderboard = { attach };
})();
