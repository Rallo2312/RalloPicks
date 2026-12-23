/* RalloPicks Projections: a sortable table of today's starter prop lines
   with hit-rate heat cells (L5 / L10 / L15 / H2H / streak) and a pick builder.
   NFL is fed by data/nfl.json (PrizePicks lines + nflverse game logs). */
(function () {
  'use strict';
  const VIEW_ID = 'nflProjectionsView';
  const PICKS_KEY = 'rallopicks_pick_builder_v1';
  const STAT_FIELDS = {
    'Pass Yards': 'pass_yards', 'Pass TDs': 'pass_tds', 'Rush Yards': 'rush_yards',
    'Rush TDs': 'rush_tds', 'Receiving Yards': 'rec_yards', 'Receptions': 'receptions',
    'Fantasy Score': 'fantasy', 'Rush + Rec Yards': ['rush_yards', 'rec_yards']
  };
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const el = id => document.getElementById(id);

  const ui = { book: 'PrizePicks', stat: 'ALL', game: 'ALL', pos: 'ALL', q: '', sort: 'rallo', dir: -1, plays: false };
  const RR = () => window.RalloRead;
  const BOOKS = ['PrizePicks', 'Underdog'], SHORT = { PrizePicks: 'PP', Underdog: 'UD' };
  let leaders = null;
  let rows = [], meta = { updated: null, ready: false, error: null }, rawData = null, gamesByTeam = new Map();

  // PPR-style fantasy points, used when a game log has no fantasy total.
  function fantasyOf(g) {
    if (g.fantasy != null && Number.isFinite(Number(g.fantasy))) return Number(g.fantasy);
    return (g.pass_yards || 0) * .04 + (g.pass_tds || 0) * 4 + (g.rush_yards || 0) * .1 + (g.rush_tds || 0) * 6 +
      (g.receptions || 0) + (g.rec_yards || 0) * .1 + (g.rec_tds || 0) * 6;
  }
  const valueOf = (g, field) => Array.isArray(field) ? field.reduce((sum, f) => sum + valueOf(g, f), 0) : field === 'fantasy' ? fantasyOf(g) : Number(g[field] || 0);

  function nextGames(data) {
    const now = Date.now(), byTeam = new Map();
    const all = [...(data.games || []), ...(data.remaining_weeks || []).flatMap(w => w.games || [])];
    all.filter(g => g.status !== 'Final' && Date.parse(g.date) > now - 4 * 3600e3)
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
      .forEach(g => {
        [['home', 'away'], ['away', 'home']].forEach(([me, them]) => {
          const team = g[me]?.abbr || g[me]?.id;
          if (team && !byTeam.has(team)) byTeam.set(team, { opp: g[them]?.abbr || g[them]?.id, label: g.short_name, date: g.date, home: me === 'home', weather: g.weather || null, week: g.week });
        });
      });
    return byTeam;
  }

  function hitRate(values, line, n) {
    const games = values.slice(0, n);
    if (!games.length) return null;
    return { pct: Math.round(games.filter(v => v > line).length / games.length * 100), n: games.length };
  }

  // Opening line vs current, from the updater's line history.
  function lineMove(p, book, stat) {
    const pts = p.line_moves?.[book + '|' + stat];
    if (!pts || pts.length < 2) return { move: 0, open: null };
    const open = Number(pts[0][1]);
    return { move: Math.round((Number(pts[pts.length - 1][1]) - open) * 10) / 10, open };
  }
  // Backups stay on the board when PrizePicks or Underdog has a line on them.
  const hasLine = p => Object.values(p.lines || {}).some(l => l && Object.keys(l).length);
  function buildRows(data) {
    const games = nextGames(data), out = [];
    const starters = (data.players || []).filter(p => data.depth_chart?.status !== 'available' || p.starter || hasLine(p));
    starters.forEach(p => {
      const game = games.get(p.team);
      if (!game) return; // no upcoming game this week (bye or already played)
      BOOKS.forEach(book => Object.entries(p.lines?.[book] || {}).forEach(([stat, line]) => {
        const field = STAT_FIELDS[stat];
        if (!field || line == null) return;
        const logs = (p.recent || []).slice().sort((a, b) => b.week - a.week);
        const values = logs.map(g => valueOf(g, field));
        const l10 = values.slice(0, 10);
        const avg = l10.length ? l10.reduce((a, b) => a + b, 0) / l10.length : null;
        const h2hGames = [...logs, ...((p.previous_season?.recent) || [])].filter(g => g.opponent === game.opp);
        let streak = 0;
        for (const v of values) {
          const over = v > line;
          if (streak === 0) streak = over ? 1 : -1;
          else if ((streak > 0) === over) streak += over ? 1 : -1;
          else break;
        }
        out.push({
          key: p.id + '|' + stat + (book === 'PrizePicks' ? '' : '|UD'), book, otherLine: p.lines?.[book === 'PrizePicks' ? 'Underdog' : 'PrizePicks']?.[stat] ?? null, ...lineMove(p, book, stat), id: p.id, name: p.name, pos: p.position, team: p.team, headshot: p.headshot, rest: p.rest || null,
          opp: game.opp, matchup: game.home ? p.team + ' vs ' + game.opp : p.team + ' @ ' + game.opp,
          gameLabel: game.label, gameDate: game.date, weather: game.weather, week: game.week, gid: 'W' + game.week, promoted: p.promoted_for || null, backup: p.starter === false, stat, line: Number(line), rallo: p.rallo?.[book + '|' + stat] || null,
          avg, diff: avg == null ? null : avg - line,
          l5: hitRate(values, line, 5), l10: hitRate(values, line, 10), l15: hitRate(values, line, 15),
          h2h: hitRate(h2hGames.map(g => valueOf(g, field)), line, 99), streak, games: values.length
        });
      }));
    });
    return out;
  }

  // ---------- pick builder ----------
  const getPicks = () => { try { return JSON.parse(localStorage.getItem(PICKS_KEY) || '[]'); } catch (e) { return []; } };
  const setPicks = list => { localStorage.setItem(PICKS_KEY, JSON.stringify(list)); renderPicks(); renderTable(); };
  function pickFromRow(r, side) {
    return { key: r.key, gid: r.gid, side, name: r.name, stat: r.stat, line: r.line, matchup: r.matchup, sport: 'NFL', pos: r.pos, team: r.team, opp: r.opp, book: r.book, pid: r.id, week: r.week, gameDate: r.gameDate, ...RR().pickMeta(r) };
  }
  // Picks read from an uploaded slip: add new ones, set the side on ones already there.
  function addPicks(found) {
    const list = getPicks();
    found.forEach(({ row, side }) => {
      const i = list.findIndex(x => x.key === row.key && (x.gid || '') === (row.gid || ''));
      if (i >= 0) list[i].side = side; else list.push(pickFromRow(row, side));
    });
    setPicks(list);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-six-add="NFL"]'); if (!b || !RR()) return;
    addPicks(RR().pickSix(rows, 'NFL').map(({ r }) => ({ row: r, side: r.rallo.lean })));
    b.textContent = '✓ Added to your Pick Builder';
  });
  function togglePick(key, side, gid) {
    const r = rows.find(x => x.key === key && (!gid || x.gid === gid));
    const list = getPicks(), i = list.findIndex(x => x.key === key && (x.gid || '') === (gid || r?.gid || ''));
    if (i >= 0 && list[i].side === side) list.splice(i, 1);
    else if (i >= 0) list[i].side = side;
    else if (r) list.push(pickFromRow(r, side));
    setPicks(list);
  }
  // Grade saved picks from the box scores once the week's stats are in.
  function gradePicks(data) {
    const RRx = RR(); if (!RRx) return;
    let changed = false;
    const list = getPicks().map(p => {
      if (p.sport !== 'NFL' || p.result || !p.week || !p.pid) return p;
      const pl = (data.players || []).find(x => String(x.id) === String(p.pid)); if (!pl) return p;
      const log = (pl.recent || []).find(g => g.week === p.week);
      const field = STAT_FIELDS[p.stat];
      let out = p;
      if (log && field) out = RRx.grade(p, valueOf(log, field));
      else if ((pl.recent || []).some(g => g.week > p.week)) out = RRx.grade(p, 'void');
      if (out !== p) changed = true;
      return out;
    });
    if (changed) localStorage.setItem(PICKS_KEY, JSON.stringify(list));
  }

  // ---------- rendering ----------
  // The other book's line for the same prop, highlighted when it differs.
  function otherLineHtml(r) {
    if (r.otherLine == null) return '';
    const other = r.book === 'PrizePicks' ? 'UD' : 'PP', diff = Number(r.otherLine) - r.line;
    return ' · <span class="rpp-alt' + (diff ? ' rpp-alt-diff' : '') + '" title="' + (r.book === 'PrizePicks' ? 'Underdog' : 'PrizePicks') + ' line">' + other + ' ' + esc(fmt(Number(r.otherLine))) + '</span>';
  }
  const moveTag = r => r.move ? '<small class="rpp-move ' + (r.move > 0 ? 'up' : 'down') + '" title="Opened at ' + esc(r.open) + '">' + (r.move > 0 ? '▲' : '▼') + Math.abs(r.move) + '</small>' : '';
  function heat(rate) {
    if (!rate) return '<td class="rpp-heat rpp-na">—</td>';
    const p = rate.pct, tone = p >= 60 ? 'good' : p <= 40 ? 'bad' : 'mid';
    const strength = tone === 'mid' ? 0 : Math.min(1, Math.abs(p - 50) / 50);
    return '<td class="rpp-heat rpp-' + tone + '" style="--rpp-s:' + strength.toFixed(2) + '" title="' + rate.n + ' games">' + p + '%</td>';
  }
  function streakCell(s) {
    if (!s) return '<td class="rpp-heat rpp-na">—</td>';
    const tone = s > 0 ? 'good' : 'bad', strength = Math.min(1, Math.abs(s) / 6);
    return '<td class="rpp-heat rpp-' + tone + '" style="--rpp-s:' + strength.toFixed(2) + '" title="' + Math.abs(s) + ' straight ' + (s > 0 ? 'overs' : 'unders') + '">' + (s > 0 ? '' : '−') + Math.abs(s) + '</td>';
  }
  const fmt = (v, d = 1) => v == null ? '—' : (Math.round(v * 10 ** d) / 10 ** d).toString();
  const sortVal = (r, k) => ({ rallo: r.rallo ? RR().rank(r.rallo, r) : null, name: r.name, move: Math.abs(r.move || 0) || null, line: r.line, avg: r.avg, diff: r.diff, l5: r.l5?.pct, l10: r.l10?.pct, l15: r.l15?.pct, h2h: r.h2h?.pct, streak: r.streak }[k]);

  function filtered() {
    const q = ui.q.trim().toLowerCase();
    return rows.filter(r => r.book === ui.book && (ui.stat === 'ALL' || r.stat === ui.stat) && (ui.game === 'ALL' || r.gameLabel === ui.game) &&
      (ui.pos === 'ALL' || r.pos === ui.pos) && (!ui.plays || RR().isPlay(r.rallo)) && (!q || (r.name + ' ' + r.team + ' ' + r.opp).toLowerCase().includes(q)))
      .sort((a, b) => {
        const x = sortVal(a, ui.sort), y = sortVal(b, ui.sort);
        if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
        return (typeof x === 'string' ? x.localeCompare(y) : x - y) * ui.dir;
      });
  }

  function renderTable() {
    const body = el('rppBody'); if (!body) return;
    leaders?.refresh();
    if (meta.error) { body.innerHTML = '<tr><td colspan="12" class="rpp-empty">' + esc(meta.error) + '</td></tr>'; return; }
    if (!meta.ready) { body.innerHTML = '<tr><td colspan="12" class="rpp-empty">Loading projections…</td></tr>'; return; }
    const list = filtered(), picks = new Map(getPicks().map(p => [p.key + '@' + (p.gid || ''), p.side]));
    el('rppCount').textContent = list.length + ' props';
    body.innerHTML = list.length ? list.map(r => {
      const side = picks.get(r.key + '@' + r.gid);
      return '<tr>' +
        '<td class="rpp-player" data-key="' + esc(r.key) + '" title="Open player chart"><div class="rpp-player-in">' +
          '<span class="rpp-face">' + (r.headshot ? '<img src="' + esc(r.headshot) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<b>' + esc(r.name.split(' ').map(s => s[0]).join('').slice(0, 2)) + '</b></span>' +
          '<div><div class="rpp-name">' + esc(r.name) + ' <span class="rpp-pos">(' + esc(r.pos) + ')</span> <span class="rpp-match">' + esc(r.matchup) + '</span>' + (RR()?.wxChip(r.weather) || '') + '</div>' +
          '<div class="rpp-sub">' + esc(fmt(r.line)) + ' ' + esc(r.stat) + otherLineHtml(r) + '</div>' + (r.backup ? '<div class="rpp-sub" title="Not a starter on the depth chart: role and snaps can swing">🪑 Backup</div>' : '') + (r.rest ? '<div class="rpp-sub rr-rest" title="' + (r.rest === 'likely' ? 'Final week and the odds rate his team far below its results. Since 2015, starters in this spot put up about 24% of their usual numbers.' : 'The odds rate his team below its results this late in the season. Starters may play less.') + '">' + (r.rest === 'likely' ? '🛑 Likely resting' : '⚠ Rest risk') + '</div>' : '') + (r.promoted ? '<div class="rpp-sub rr-up" title="Ruled out on the latest injury report or inactives list">⬆ Starting for ' + esc(r.promoted.join(', ')) + '</div>' : '') + '</div></div></td>' +
        '<td class="rpp-num rpp-line">' + esc(fmt(r.line)) + moveTag(r) + '</td>' +
        '<td class="rpp-num">' + fmt(r.avg) + '</td>' +
        '<td class="rpp-num ' + (r.diff == null ? '' : r.diff > 0 ? 'rpp-pos-diff' : 'rpp-neg-diff') + '">' + (r.diff == null ? '—' : (r.diff > 0 ? '+' : '') + fmt(r.diff)) + '</td>' +
        (RR() ? RR().cell(r) : '<td></td>') +
        heat(r.l5) + heat(r.l10) + heat(r.l15) + heat(r.h2h) + streakCell(r.streak) +
        '<td class="rpp-pick"><button class="rpp-side' + (side === 'under' ? ' on' : '') + '" data-pick="' + esc(r.key) + '" data-gid="' + esc(r.gid) + '" data-side="under">Under</button>' +
        '<button class="rpp-side' + (side === 'over' ? ' on' : '') + '" data-pick="' + esc(r.key) + '" data-gid="' + esc(r.gid) + '" data-side="over">Over</button></td>' +
      '</tr>';
    }).join('') : '<tr><td colspan="12" class="rpp-empty">' + (rows.some(r => r.book === ui.book) ? 'No props match these filters.' : 'No ' + esc(ui.book) + ' lines posted for this week yet.') + '</td></tr>';
    document.querySelectorAll('#' + VIEW_ID + ' th[data-sort]').forEach(th => {
      th.classList.toggle('on', th.dataset.sort === ui.sort);
      th.dataset.dir = th.dataset.sort === ui.sort ? (ui.dir > 0 ? 'asc' : 'desc') : '';
    });
  }

  function renderPicks() {
    const host = el('rppPicks'); if (!host) return;
    const list = getPicks().filter(p => p.sport === 'NFL');
    el('rppPickCount').textContent = list.length;
    host.innerHTML = list.length ? RR().slipSummary(list) + list.map(p => RR().pickCard(p, SHORT)).join('') +
      (list.some(p => p.result) ? '<button class="rpp-clear" id="rppClearDone">Clear graded picks</button>' : '') + '<button class="rpp-clear" id="rppClear">Clear all</button>'
      : '<div class="rpp-sub rpp-hint">Tap Over or Under on any prop to add it here.</div>';
  }

  function renderFilters() {
    const counts = Object.fromEntries(BOOKS.map(b => [b, rows.filter(r => r.book === b).length]));
    el('rppBook').innerHTML = BOOKS.map(b => '<option value="' + b + '"' + (b === ui.book ? ' selected' : '') + '>' + b + ' (' + counts[b] + ')</option>').join('');
    const stats = [...new Set(rows.filter(r => r.book === ui.book).map(r => r.stat))].sort();
    const games = [...new Map(rows.map(r => [r.gameLabel, r.gameDate])).entries()].sort((a, b) => Date.parse(a[1]) - Date.parse(b[1])).map(x => x[0]);
    const opt = (v, label, cur) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>';
    el('rppStat').innerHTML = opt('ALL', 'All Stats', ui.stat) + stats.map(s => opt(s, s, ui.stat)).join('');
    el('rppGame').innerHTML = opt('ALL', 'All Games', ui.game) + games.map(g => opt(g, g, ui.game)).join('');
    el('rppUpdated').textContent = meta.updated ? 'Updated ' + ago(meta.updated) : '';
    const rec = el('rppRecord'); if (rec && RR()) rec.innerHTML = RR().recordHtml(rawData?.prop_record, 'week', rawData?.recent_plays);
    const six = el('rppSix'); if (six && RR()) six.innerHTML = RR().sixHtml(rows, 'NFL', rawData?.prop_record);
  }
  function ago(iso) {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (!Number.isFinite(m)) return '';
    return m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : Math.round(m / 1440) + ' days ago';
  }

  function mount() {
    if (el(VIEW_ID)) return;
    const home = el('nflHomeView'), nav = el('nflNav');
    if (!home || !nav) return;
    const view = document.createElement('div');
    view.id = VIEW_ID; view.className = 'board'; view.style.display = 'none';
    view.innerHTML =
      '<div class="rpp-shell">' +
        '<aside class="rpp-side-col"><div class="rpp-builder"><div class="rpp-builder-title">Pick Builder <span class="rpp-badge" id="rppPickCount">0</span></div><div class="rs-host rs-side" data-slip-sport="NFL"></div><div id="rppPicks"></div></div></aside>' +
        '<div class="rpp-main">' +
          '<div class="rpp-top"><h2>Projections</h2><span class="rpp-chip">🏈 NFL · Everyone with a line</span><span class="rpp-updated" id="rppUpdated"></span><span class="rpp-count" id="rppCount"></span></div>' +
          '<div id="rppSix"></div><div id="rppRecord"></div>' +
          '<div class="rs-host rs-top" data-slip-sport="NFL"></div>' +
          '<div class="rpp-filters">' +
            '<input id="rppSearch" type="search" placeholder="Search for a player or team…" autocomplete="off">' +
            '<select id="rppBook" aria-label="Sportsbook"></select>' +
            '<select id="rppGame" aria-label="Game"></select><select id="rppStat" aria-label="Stat"></select>' +
            '<select id="rppPos" aria-label="Position"><option value="ALL">All Positions</option><option>QB</option><option>RB</option><option>WR</option><option>TE</option></select>' +
            '<button type="button" class="rpp-plays-btn" id="rppPlays" aria-pressed="false">⭐ Rallo plays</button>' +
          '</div>' +
          '<div class="rpp-table-wrap"><table class="rpp-table"><thead><tr>' +
            '<th data-sort="name" class="rpp-left">Player</th><th data-sort="line">Line</th><th data-sort="avg">Avg L10</th><th data-sort="diff">Diff</th><th data-sort="rallo" title="Rallo lean and how likely it is">Rallo</th>' +
            '<th data-sort="l5">L5</th><th data-sort="l10">L10</th><th data-sort="l15">L15</th><th data-sort="h2h">H2H</th><th data-sort="streak">Streak</th><th>Pick</th>' +
          '</tr></thead><tbody id="rppBody"></tbody></table></div>' +
          '<p class="rpp-foot">Hit rates show how often the player went <b>over</b> this line in their last 5, 10 and 15 games this season. H2H counts games against this week’s opponent (this season and last). Streak is consecutive overs (green) or unders (red). <b>Rallo</b> is our lean for the posted line, from recent form in games with a real role, the matchup against this position, the game total and spread, weather and injured teammates. ⭐ Rallo plays: the projection is at least 15% off the line and that over/under side has held up this season. 🔒 Strong plays come from patterns that have proven themselves over 5+ weeks (see Patterns on watch in the record above). Research only, not betting advice.</p>' +
        '</div>' +
      '</div>';
    home.parentNode.insertBefore(view, home);
    leaders = window.RalloLeaderboard?.attach({ view, rows: () => rows, onOpen: r => openDrawer(r.id, r.stat, r.book) });

    const btn = document.createElement('button');
    btn.dataset.nflView = 'projections'; btn.textContent = '📋 Projections';
    nav.insertBefore(btn, nav.firstChild);
    // NFL keeps three tabs: Projections, Player Lab and Anytime TD (the old Research tab).
    nav.querySelectorAll('button[data-nfl-view]').forEach(b => {
      if (REMOVED_VIEWS.includes(b.dataset.nflView)) b.remove();
      if (b.dataset.nflView === 'research') b.textContent = '🏈 TD Picks';
      if (b.dataset.nflView === 'moneyline') b.textContent = '🏆 Who Wins';
    });
    const wins = nav.querySelector('[data-nfl-view="moneyline"]');
    if (wins) nav.insertBefore(wins, nav.querySelector('[data-nfl-view="players"]'));
    const players = nav.querySelector('[data-nfl-view="players"]'), research = nav.querySelector('[data-nfl-view="research"]');
    if (players && research) nav.insertBefore(players, research);
    mountTdBoard(); mountWinBoard();

    view.addEventListener('click', e => {
      const pick = e.target.closest('[data-pick]'); if (pick) return togglePick(pick.dataset.pick, pick.dataset.side, pick.dataset.gid);
      const who = e.target.closest('td.rpp-player'); if (who) { const r = rows.find(x => x.key === who.dataset.key); if (r) openDrawer(r.id, r.stat, r.book); return; }
      const rm = e.target.closest('[data-remove]'); if (rm) return setPicks(getPicks().filter(p => RR().pickId(p) !== rm.dataset.remove && p.key !== rm.dataset.remove));
      if (e.target.id === 'rppClearDone') return setPicks(getPicks().filter(p => p.sport !== 'NFL' || !p.result));
      if (e.target.id === 'rppClear') return setPicks(getPicks().filter(p => p.sport !== 'NFL'));
      const th = e.target.closest('th[data-sort]');
      if (th) { const k = th.dataset.sort; ui.dir = ui.sort === k ? -ui.dir : (k === 'name' ? 1 : -1); ui.sort = k; renderTable(); }
    });
    el('rppSearch').addEventListener('input', e => { ui.q = e.target.value; renderTable(); });
    el('rppGame').addEventListener('change', e => { ui.game = e.target.value; renderTable(); });
    el('rppBook').addEventListener('change', e => { ui.book = e.target.value; ui.stat = 'ALL'; renderFilters(); renderTable(); });
    el('rppStat').addEventListener('change', e => { ui.stat = e.target.value; renderTable(); });
    el('rppPos').addEventListener('change', e => { ui.pos = e.target.value; renderTable(); });
    window.RalloSlip?.register('NFL', { rows: () => rows, add: addPicks, load: () => load() });
    el('rppPlays').addEventListener('click', e => { ui.plays = !ui.plays; e.currentTarget.classList.toggle('on', ui.plays); e.currentTarget.setAttribute('aria-pressed', ui.plays); renderTable(); });

    // The page has several older nav routers (one grabs clicks on desktop in the
    // capture phase), so this listens on window, which runs before all of them.
    window.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('#nflNav button');
      if (!b) return;
      userPicked = true;
      if (b.dataset.nflView === 'projections') { e.preventDefault(); e.stopImmediatePropagation(); showProjections(); }
      else { hideProjections(); if (b.dataset.nflView === 'research') setTimeout(renderTdBoard, 0); if (b.dataset.nflView === 'moneyline') setTimeout(renderWinBoard, 0); }
    }, true);

    const original = window.switchNflView;
    if (typeof original === 'function') {
      window.switchNflView = function (name) {
        if (name === 'projections' || REMOVED_VIEWS.includes(name)) return showProjections();
        hideProjections();
        const r = original.apply(this, arguments);
        if (name === 'research') setTimeout(renderTdBoard, 0);
        if (name === 'moneyline') setTimeout(renderWinBoard, 0);
        return r;
      };
    }
    const sport = window.setSport;
    if (typeof sport === 'function') {
      window.setSport = function (name) {
        const r = sport.apply(this, arguments);
        if (name === 'NFL') setTimeout(showProjections, 0); // after the other sport handlers finish
        else hideProjections();
        return r;
      };
    }
    renderPicks(); renderTable(); hookPlayerLab();
    // Other start-up scripts open NFL Home on load; reopen Projections after them
    // unless the visitor has already picked a tab.
    if (localStorage.getItem('ralloSport') === 'NFL') [0, 500, 1500].forEach(ms => setTimeout(() => {
      if (!userPicked && localStorage.getItem('ralloSport') === 'NFL') showProjections();
    }, ms));
  }

  const NFL_VIEWS = ['nflHomeView', 'nflBoardView', 'nflResearchView', 'nflPlayersView', 'nflRanksView', 'nflMoneylineView', 'nflStandingsView'];
  function showProjections() {
    NFL_VIEWS.forEach(id => { const v = el(id); if (v) v.style.setProperty('display', 'none', 'important'); });
    const v = el(VIEW_ID); if (v) v.style.setProperty('display', 'block', 'important');
    document.querySelectorAll('#nflNav button').forEach(b => b.classList.toggle('active', b.dataset.nflView === 'projections'));
    load();
  }
  function hideProjections() {
    const v = el(VIEW_ID); if (v) v.style.setProperty('display', 'none', 'important');
  }

  // ---------- Anytime TD board: the top TD candidate on each team ----------
  const REMOVED_VIEWS = ['home', 'ranks', 'board', 'standings'];
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function tdScore(p, game, teams) {
    const opp = teams.find(t => t.abbr === game.opp || t.id === game.opp);
    const def = Number(opp?.defense_rank) || 16.5;
    const recent = (p.recent || []).slice().sort((a, b) => b.week - a.week).slice(0, 10);
    const tdGames = recent.filter(g => Number(g.rush_tds || 0) + Number(g.rec_tds || 0) > 0).length;
    const tdRate = recent.length ? tdGames / recent.length : 0;
    const touches = recent.length ? recent.reduce((a, g) => a + Number(g.rush_attempts || 0) + Number(g.targets || 0), 0) / recent.length : 0;
    const season = p.season || {}, seasonTds = Number(season.rush_tds || 0) + Number(season.rec_tds || 0);
    const games = Math.max(1, Number(season.games || recent.length || 1));
    // Same weights as the site's original TD ranking: matchup, role, recent TD rate, season TD rate.
    const score = clampN(18 + clampN((def - 8) / 24 * 22, 0, 22) + clampN(touches * 1.35, 0, 25) + clampN(tdRate * 24, 0, 24) + clampN(seasonTds / games * 18, 0, 18), 10, 99);
    return { score, tdGames, recentGames: recent.length, touches, seasonTds, games: season.games || 0, defRank: opp?.defense_rank || null };
  }
  function tdRows() {
    if (!rawData) return [];
    const teams = rawData.teams || [], soon = Date.now() + 8 * 864e5, best = new Map(), all = [];
    // Rallo TD % when the data has it; otherwise the older relative score.
    const val = r => r.p.td ? r.p.td.prob * 100 : r.score;
    (rawData.players || []).filter(p => rawData.depth_chart?.status !== 'available' || p.starter || hasLine(p)).forEach(p => {
      const game = gamesByTeam.get(p.team);
      if (!game || Date.parse(game.date) > soon) return;
      const t = tdScore(p, game, teams);
      const row = { p, game, ...t };
      all.push(row);
      const cur = best.get(p.team);
      if (!cur || val(row) > val(cur)) best.set(p.team, row);
    });
    return (tdUi.all ? all.filter(r => r.p.td) : [...best.values()]).sort((a, b) => val(b) - val(a)).slice(0, 60);
  }
  // ---------- Who Wins: odds + team research for every game this week ----------
  const WIN_TAGS = {
    upset_watch: ['⚠ Upset watch', 'risk', 'Rallo’s team research likes the underdog a lot more than the odds do.'],
    research_agrees: ['✓ Research agrees', 'fav', 'The team research backs this pick even more than the odds do.'],
    safe: ['🔒 Safest', 'safe', 'Big favorite and the research doesn’t disagree.']
  };
  const winUi = { filter: 'all' };
  function mountWinBoard() {
    const view = el('nflMoneylineView'); if (!view || el('rpWinBoard')) return;
    [...view.children].forEach(c => c.style.setProperty('display', 'none', 'important'));
    const board = document.createElement('div');
    board.id = 'rpWinBoard';
    view.prepend(board);
    board.addEventListener('click', e => { const b = e.target.closest('[data-win-filter]'); if (b) { winUi.filter = b.dataset.winFilter; renderWinBoard(); } });
  }
  function winRec(x) { const n = x ? x.wins + x.losses : 0; return n ? x.wins + '-' + x.losses + ' <small>(' + Math.round(x.wins / n * 100) + '%)</small>' : '—'; }
  function renderWinBoard() {
    const board = el('rpWinBoard'); if (!board) return;
    if (!meta.ready) { board.innerHTML = '<div class="rpp-empty">Loading…</div>'; load().then(renderWinBoard); return; }
    const all = (rawData.games || []).filter(g => g.winner);
    const list = all.filter(g => winUi.filter === 'all' || g.winner.tag === winUi.filter).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const wr = rawData.win_record || {}, hs = wr.history || {}, ss = wr.season || {};
    const ups = hs.upset_watch || {}, roi = ups.roi == null ? '' : ' · ' + (ups.roi >= 0 ? '+' : '') + Math.round(ups.roi * 100) + '% return on the moneyline';
    const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
    const nameOf = (g, t) => (g.home.abbr === t ? g.home : g.away).name || t;
    const card = g => {
      const w = g.winner, tag = WIN_TAGS[w.tag], dog = nameOf(g, w.dog);
      const homeW = Math.round(w.home_prob * 100);
      const when = g.date ? new Date(g.date).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
      return '<article class="rpw-card' + (w.tag === 'upset_watch' ? ' is-upset' : '') + '">' +
        '<div class="rpw-meta"><span>' + esc(g.short_name) + ' · ' + esc(when) + '</span>' + (tag ? '<b class="rpw-tag ' + tag[1] + '" title="' + esc(tag[2]) + '">' + tag[0] + '</b>' : '') + '</div>' +
        '<div class="rpw-bar"><span>' + esc(g.away.abbr) + ' ' + (100 - homeW) + '%</span><i><u style="width:' + (100 - homeW) + '%"></u></i><span>' + homeW + '% ' + esc(g.home.abbr) + '</span></div>' +
        '<div class="rpw-pick"><span>WHO WINS</span><b>' + esc(nameOf(g, w.pick)) + '</b><em>' + pct(w.prob) + ' · fair ' + fairOdds(w.fair) + '</em></div>' +
        '<p class="rpw-split">Research alone ' + pct(w.research) + (w.market != null ? ' · Odds ' + pct(w.market) : '') + '</p>' +
        (g.rest && Object.keys(g.rest).length ? '<p class="rpw-risk">' + Object.entries(g.rest).map(([t, l]) => (l === 'likely' ? '🛑 ' + esc(t) + ' likely resting starters' : '⚠ ' + esc(t) + ' rest risk')).join(' · ') + ': player overs on them are traps.</p>' : '') +
        (w.reasons.length ? '<ul class="rpw-why">' + w.reasons.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul>' : '') +
        (w.tag === 'upset_watch' ? '<p class="rpw-risk"><b>Upset case for ' + esc(dog) + ':</b> ' + esc(w.risks.join(' · ') || 'the research rates them higher than the odds do') + '</p>'
          : w.risks.length ? '<p class="rpw-risk"><b>Risk:</b> ' + esc(w.risks.join(' · ')) + '</p>' : '') +
        '</article>';
    };
    const n = k => all.filter(g => g.winner.tag === k).length;
    board.innerHTML = '<div class="rpp-top"><h2>🏆 Who Wins</h2><span class="rpp-updated">' + all.length + ' games</span></div>' +
      '<p class="rpw-how"><b>How Rallo picks:</b> we tested a team-research model (power ratings from every result, last-3 form, QB changes, rest, home field) on ' + ((hs.picks?.wins || 0) + (hs.picks?.losses || 0)).toLocaleString() + ' games since ' + esc(wr.since || '2012') + '. The betting odds beat it on their own, so the win % starts from the odds (vig removed, plus small edges that held up: road and late-season favorites). The research then explains each game and flags <b class="rpw-tag risk">⚠ Upset watch</b> when it strongly likes the underdog.</p>' +
      '<div class="rpw-record">' +
        '<div><span>Favorites since ' + esc(wr.since || '2012') + '</span><b>' + winRec(hs.picks) + '</b></div>' +
        '<div><span>Rallo picks this season</span><b>' + winRec(ss.picks) + '</b></div>' +
        '<div title="Underdogs the research liked 10+ points more than the odds"><span>Upset watch dogs (history)</span><b>' + winRec(ups) + '</b><small>' + esc(roi.replace(' · ', '')) + '</small></div>' +
        '<div><span>Upset watch this season</span><b>' + winRec(ss.upset_watch) + '</b></div></div>' +
      '<div class="rlb-mode rpw-filters">' + [['all', 'All games'], ['upset_watch', '⚠ Upset watch (' + n('upset_watch') + ')'], ['safe', '🔒 Safest (' + n('safe') + ')'], ['research_agrees', '✓ Research agrees (' + n('research_agrees') + ')']]
        .map(([k, l]) => '<button data-win-filter="' + k + '" class="' + (winUi.filter === k ? 'on' : '') + '">' + l + '</button>').join('') + '</div>' +
      '<div class="rpw-grid">' + (list.length ? list.map(card).join('') : '<div class="rpp-empty">' + (all.length ? 'No games match this filter.' : 'No games on the board yet this week.') + '</div>') + '</div>' +
      '<p class="rpp-foot">Upset-watch dogs win about as often as their payout needs, roughly break-even over time, so they’re a heads-up, not a lock. <b>Fair</b> = the odds that match Rallo’s win %. Research only, not betting advice.</p>';
  }
  const tdUi = { all: false, first: false };
  const fairOdds = v => v == null ? '—' : (v > 0 ? '+' : '') + v;
  function tdCalibration() {
    const c = rawData?.td_calibration || [];
    if (!c.length) return '<span>Tracking starts this week: we’ll show how often players scored at each Rallo TD % once games are graded.</span>';
    return '<span>How Rallo TD % has held up:</span>' + c.map(b => '<span class="rr-chip">' + esc(b.label) + ': said ' + b.said + '% · scored ' + b.scored + '% <i>(' + b.n + ')</i></span>').join('');
  }
  function mountTdBoard() {
    const view = el('nflResearchView'); if (!view || el('rpTdBoard')) return;
    const board = document.createElement('div');
    board.id = 'rpTdBoard';
    board.innerHTML = '<div class="rpp-top"><h2>TD Picks</h2><div class="rlb-mode"><button data-td-mode="best" class="on">Best on each team</button><button data-td-mode="all">All players</button><button data-td-mode="first">🥇 First TD</button></div><span class="rpp-updated" id="rptdUpdated"></span></div>' +
      '<div class="rr-row rptd-cal" id="rptdCal"></div>' +
      '<div class="rpp-table-wrap"><table class="rpp-table rptd-table"><thead><tr><th>#</th><th class="rpp-left">Player</th><th>Game</th><th title="Rallo’s chance he scores a rushing or receiving TD">Rallo TD %</th><th title="Odds that match Rallo’s chance. A book paying more than this is value.">Fair odds</th><th>TD games L10</th><th>Season TDs</th><th>Touches / game</th></tr></thead><tbody id="rptdBody"><tr><td colspan="8" class="rpp-empty">Loading…</td></tr></tbody></table></div>' +
      '<p class="rpp-foot"><b>Rallo TD %</b> = the chance he scores a rushing or receiving TD in his next game. It starts from how many TDs his team should score (from the game total and spread), times his share of the team’s carries and targets (recent games count more) and of its TDs, adjusted for what this defense allows to his position. <b>Fair odds</b> are the odds that match that chance: if your book pays more (e.g. +200 when fair is +150), it’s a value bet. Tested on weeks 5–12: players we’d rate around 40% scored 38% of the time. Tap a player to see his TD history.</p>';
    board.addEventListener('click', e => { const b = e.target.closest('[data-td-mode]'); if (!b) return; tdUi.all = b.dataset.tdMode === 'all'; tdUi.first = b.dataset.tdMode === 'first'; board.querySelectorAll('[data-td-mode]').forEach(x => x.classList.toggle('on', x === b)); renderTdBoard(); });
    const ftd = document.createElement('div'); ftd.id = 'rpFtd'; ftd.hidden = true; board.appendChild(ftd);
    view.prepend(board);
    board.addEventListener('click', e => { const r = e.target.closest('[data-td-player]'); if (r) openDrawer(r.dataset.tdPlayer, 'tds'); });
  }
  function renderFirstTd() {
    const host = el('rpFtd'), ft = rawData.first_td || {}, games = ft.games || [], cal = ft.calibration || {};
    const pct = v => (Math.round(v * 1000) / 10) + '%';
    const when = d => new Date(d).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const top = cal.top_pick || {}, topN = (top.wins || 0) + (top.losses || 0);
    const calHtml = (cal.buckets || []).length
      ? '<span>How Rallo First TD % has held up:</span>' + cal.buckets.map(b => '<span class="rr-chip">' + esc(b.label) + ': said ' + b.said + '% · scored ' + b.scored + '% <i>(' + b.n + ')</i></span>').join('') + (topN ? '<span class="rr-chip">Top pick: ' + top.wins + '-' + top.losses + '</span>' : '')
      : '<span>Tested on 775 games (2024–26): players we rated ~11% scored first 11.2% of the time; ~20% → 23%. Live tracking starts with this week’s games.</span>';
    el('rptdUpdated').textContent = games.length + ' games';
    host.innerHTML = '<div class="rr-row rptd-cal">' + calHtml + '</div>' +
      (games.length ? '<div class="rpw-grid">' + games.slice().sort((a, b) => a.date.localeCompare(b.date)).map(g => {
        const ph = g.teams[g.home] || 0.5, hw = Math.round(ph * 100);
        return '<article class="rpw-card"><div class="rpw-meta"><span>' + esc(g.short_name) + ' · ' + esc(when(g.date)) + '</span></div>' +
          '<div class="rpw-bar" title="Chance each team scores the first TD"><span>' + esc(g.away) + ' ' + (100 - hw) + '%</span><i><u style="width:' + (100 - hw) + '%"></u></i><span>' + hw + '% ' + esc(g.home) + '</span></div>' +
          '<table class="rpftd-table"><thead><tr><th class="rpp-left">Player</th><th>Rallo</th><th title="Odds that match Rallo’s chance. A book paying more is value.">Fair</th><th title="Red-zone touches (inside the 10) and TDs over his team’s last 6 games">RZ / TD L6</th></tr></thead><tbody>' +
          g.players.slice(0, 8).map(p => '<tr data-td-player="' + esc(p.id) + '"><td class="rpp-left"><b>' + esc(p.name) + '</b> <span class="rpp-sub">' + esc(p.team) + '</span></td><td><b>' + pct(p.prob) + '</b></td><td class="rptd-fair">' + fairOdds(p.fair) + '</td><td>' + p.rz + ' / ' + p.tds + '</td></tr>').join('') +
          '</tbody></table></article>';
      }).join('') + '</div>' : '<div class="rpp-empty">First TD picks show up once this week’s games are in the data.</div>') +
      '<p class="rpp-foot"><b>Rallo First TD %</b> = chance his team scores the game’s first TD (from the odds: the team expected to score more is more likely to score first) × his share of the team’s scoring chances over its last 6 games (red-zone carries and targets inside the 10, TDs, and all touches). Players ruled out are removed and their share goes to teammates. Defense and special-teams TDs take about 4%. <b>Fair</b> odds: if your book pays more (e.g. +900 when fair is +650), it’s a value bet. Long shots: even the top pick only scores first about 1 game in 7.</p>';
  }
  function renderTdBoard() {
    const body = el('rptdBody'); if (!body) return;
    if (!meta.ready) { load().then(renderTdBoard); return; }
    const ftdHost = el('rpFtd'), wrap = body.closest('.rpp-table-wrap'), cal0 = el('rptdCal'), foot = wrap?.nextElementSibling;
    [wrap, cal0, foot].forEach(x => { if (x) x.hidden = !!tdUi.first; });
    if (ftdHost) ftdHost.hidden = !tdUi.first;
    if (tdUi.first) return renderFirstTd();
    const rows = tdRows();
    el('rptdUpdated').textContent = rows.length + (tdUi.all ? ' players' : ' teams');
    el('rptdCal').innerHTML = tdCalibration();
    const when = d => new Date(d).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    body.innerHTML = rows.length ? rows.map((r, i) => {
      const p = r.p, rate = r.recentGames ? r.tdGames / r.recentGames : 0;
      const tone = rate >= .5 ? 'good' : rate <= .2 ? 'bad' : 'mid';
      return '<tr data-td-player="' + esc(p.id) + '">' +
        '<td class="rptd-rank">' + (i + 1) + '</td>' +
        '<td class="rpp-player"><div class="rpp-player-in"><span class="rpp-face">' + (p.headshot ? '<img src="' + esc(p.headshot) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<b>' + esc(p.name.split(' ').map(x => x[0]).join('').slice(0, 2)) + '</b></span>' +
          '<div><div class="rpp-name">' + esc(p.name) + ' <span class="rpp-pos">(' + esc(p.position) + ')</span></div><div class="rpp-sub">' + esc(p.team) + '</div></div></div></td>' +
        '<td><div class="rpp-name">' + esc(r.game.home ? p.team + ' vs ' + r.game.opp : p.team + ' @ ' + r.game.opp) + '</div><div class="rpp-sub">' + esc(when(r.game.date)) + '</div></td>' +
        (p.td ? '<td title="' + esc((p.td.reasons || []).join(' · ')) + '"><div class="rptd-score"><b>' + Math.round(p.td.prob * 100) + '%</b><i style="width:' + Math.round(p.td.prob * 100) + '%"></i></div></td>' +
          '<td class="rpp-num rptd-fair">' + fairOdds(p.td.fair) + '</td>'
          : '<td><div class="rptd-score"><b>' + Math.round(r.score) + '</b><i style="width:' + Math.round(r.score) + '%"></i></div><small class="rpp-sub">score</small></td><td class="rpp-num">—</td>') +
        '<td class="rpp-heat rpp-' + tone + '" style="--rpp-s:' + Math.min(1, Math.abs(rate - .35) / .5).toFixed(2) + '">' + r.tdGames + ' / ' + r.recentGames + '</td>' +
        '<td class="rpp-num">' + r.seasonTds + ' <span class="rpp-sub">in ' + r.games + 'g</span></td>' +
        '<td class="rpp-num">' + (Math.round(r.touches * 10) / 10) + '</td>' +
      '</tr>';
    }).join('') : '<tr><td colspan="8" class="rpp-empty">No upcoming NFL games found in the data.</td></tr>';
  }

  // ---------- player chart (drawer + Player Lab) ----------
  // Over/under, spread and both teams' pace rank (plays per game) for the chart.
  function gameInfo(team, opp) {
    if (!opp) return null;
    const game = (rawData.games || []).find(x => [x.home?.abbr, x.away?.abbr].includes(team) && [x.home?.abbr, x.away?.abbr].includes(opp));
    const o = game?.odds || {}, hs = Number(o.home_spread);
    const spread = Number.isFinite(hs) && hs ? (hs < 0 ? game.home.abbr : game.away.abbr) + ' -' + Math.abs(hs) : '';
    const rank = abbr => (rawData.teams || []).find(t => t.abbr === abbr)?.pace_rank || null;
    return { total: o.total ?? null, spread, teamPace: rank(team), oppPace: rank(opp), paceOf: 32 };
  }
  function chartContext(id, stat, book) {
    const p = (rawData?.players || []).find(x => String(x.id) === String(id));
    if (!p || !window.RalloPlayerChart) return null;
    const g = gamesByTeam.get(p.team);
    const oppTeam = g ? (rawData.teams || []).find(t => t.abbr === g.opp || t.id === g.opp) : null;
    return { player: p, season: rawData.season, opponent: g?.opp, oppDefRank: oppTeam?.defense_rank || null, oppDef: oppTeam ? { pass: oppTeam.pass_def_rank, rush: oppTeam.rush_def_rank, passPg: oppTeam.pass_yds_allowed_pg, rushPg: oppTeam.rush_yds_allowed_pg, overall: oppTeam.defense_rank } : null, matchup: g ? (g.home ? p.team + ' vs ' + g.opp : p.team + ' @ ' + g.opp) : p.team, gameDate: g?.date, stat, book, game: gameInfo(p.team, g?.opp), weather: g?.weather || null, oppDvp: oppTeam?.dvp?.[p.position] || null, dvpLeague: rawData.dvp_league?.[p.position] || null };
  }
  function openDrawer(id, stat, book) {
    const ctx = chartContext(id, stat, book); if (!ctx) return;
    closeDrawer();
    const bg = document.createElement('div');
    bg.className = 'pc-drawer-bg'; bg.id = 'pcDrawer';
    bg.innerHTML = '<div class="pc-drawer" role="dialog" aria-label="Player chart"><div class="pc-drawer-top"><b>Player chart</b><button type="button" data-close="1">Close ✕</button></div><div id="pcDrawerBody"></div></div>';
    bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) closeDrawer(); });
    document.body.appendChild(bg);
    document.body.style.overflow = 'hidden';
    window.RalloPlayerChart.render(el('pcDrawerBody'), ctx);
  }
  function closeDrawer() { const d = el('pcDrawer'); if (d) d.remove(); document.body.style.overflow = ''; }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

  function labPanel(id) {
    const detail = el('nflPlayerDetail'); if (!detail) return;
    const draw = () => {
      const ctx = chartContext(id); if (!ctx) return;
      let wrap = el('pcLabWrap');
      if (!wrap) {
        wrap = document.createElement('div'); wrap.id = 'pcLabWrap';
        wrap.innerHTML = '<button type="button" class="pc-back" id="pcLabBack">← All players</button><div id="pcLabPanel" class="pc-lab-panel"></div>';
      }
      detail.prepend(wrap);
      // Show just the chart: hide the search list and the older research blocks.
      el('nflPlayersView')?.classList.add('pc-player-open');
      el('pcLabBack').onclick = () => {
        el('nflPlayersView')?.classList.remove('pc-player-open');
        wrap.remove();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
      window.RalloPlayerChart.render(el('pcLabPanel'), ctx);
      const view = el('nflPlayersView');
      if (view) window.scrollTo({ top: Math.max(0, view.getBoundingClientRect().top + window.scrollY - 140), behavior: 'smooth' });
    };
    if (meta.ready) draw(); else load().then(draw);
  }
  function hookPlayerLab() {
    const original = window.openNFLPlayer;
    if (typeof original !== 'function' || original.__chart) return;
    const wrapped = function (id) {
      const r = original.apply(this, arguments);
      labPanel(id);
      return r;
    };
    wrapped.__chart = true;
    window.openNFLPlayer = wrapped;
  }

  let loading = null, userPicked = false;
  function load() {
    if (meta.ready || loading) return loading;
    loading = fetch('data/nfl.json?d=' + Date.now(), { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(data => {
        const apply = d => { rawData = d; gamesByTeam = nextGames(d); rows = buildRows(d); gradePicks(d); renderPicks(); meta = { updated: d.updated_at, ready: true, error: null }; renderFilters(); renderTable(); };
        apply(data);
        window.RalloAlerts?.watch({ sport: 'NFL', url: 'data/nfl.json', initial: data, onData: apply,
          players: d => d.players || [], lines: p => Object.fromEntries(Object.entries(p.lines || {}).flatMap(([b, ls]) => Object.entries(ls).map(([m, v]) => [b + '|' + m, v]))),
          onOpen: a => { showProjections(); openDrawer(a.pid, a.stat || undefined, a.book); } });
      })
      .catch(() => { meta.error = 'NFL projections could not load. Please refresh in a minute.'; renderTable(); })
      .finally(() => { loading = null; });
    return loading;
  }

  window.RalloProjections = { buildRows, hitRate, openDrawer, tdRows, renderTdBoard, renderWinBoard }; // exposed for tests
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
