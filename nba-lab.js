/* RalloPicks NBA: Projections table (starters only) and Player Lab with the
   player chart. Data comes from data/nba.json (scripts/update_nba.py). */
(function () {
  'use strict';
  const PICKS_KEY = 'rallopicks_pick_builder_v1';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const el = id => document.getElementById(id);
  const fmt = v => v == null ? '—' : String(Math.round(v * 10) / 10);
  const initials = n => esc(String(n || '').split(' ').map(s => s[0]).join('').slice(0, 2));

  let data = null, rows = [], loading = null, error = null, view = 'projections';
  const ui = { book: 'PrizePicks', stat: 'ALL', game: 'ALL', q: '', sort: 'rallo', dir: -1, labQ: '', labOnlyStarters: true, plays: false };
  const RR = () => window.RalloRead;
  // Days of rest before tonight: 0 = second night of a back-to-back.
  const restOf = (g, team) => g && g.rest ? g.rest[team] : null;
  const restChip = days => days == null ? '' : days <= 0 ? ' <span class="rr-rest b2b" title="Second night of a back-to-back">B2B</span>' : days >= 3 ? ' <span class="rr-rest fresh" title="' + days + ' days of rest">' + days + 'd rest</span>' : '';

  // ---------- data ----------
  function stats() { return window.RalloPlayerChart?.NBA_STATS || {}; }
  function value(g, key) {
    const def = stats()[key]; if (!def) return 0;
    return def.parts.reduce((sum, [f]) => sum + (f === 'nbafantasy' ? window.RalloPlayerChart.nbaFantasy(g) : Number(g[f] || 0)), 0);
  }
  function gameFor(team) {
    return (data?.games || []).find(g => g.state !== 'post' && (g.home?.abbr === team || g.away?.abbr === team));
  }
  function matchup(team, g) {
    if (!g) return team;
    const home = g.home?.abbr === team;
    return home ? team + ' vs ' + g.away?.abbr : team + ' @ ' + g.home?.abbr;
  }
  function opponent(team, g) { return !g ? null : g.home?.abbr === team ? g.away?.abbr : g.home?.abbr; }
  function rate(vals, line, n) {
    const v = vals.slice(0, n); if (!v.length) return null;
    return { pct: Math.round(v.filter(x => x > line).length / v.length * 100), n: v.length };
  }
  function lineMove(p, book, market) {
    const pts = p.line_moves?.[book + '|' + market];
    if (!pts || pts.length < 2) return { move: 0, open: null };
    const open = Number(pts[0][1]);
    return { move: Math.round((Number(pts[pts.length - 1][1]) - open) * 10) / 10, open };
  }
  const moveTag = r => r.move ? '<small class="rpp-move ' + (r.move > 0 ? 'up' : 'down') + '" title="Opened at ' + esc(r.open) + '">' + (r.move > 0 ? '▲' : '▼') + Math.abs(r.move) + '</small>' : '';
  function buildRows() {
    const byMarket = Object.fromEntries(Object.entries(stats()).map(([k, d]) => [d.market, k]));
    const out = [];
    // Starters plus anyone else with a posted line who isn't ruled out.
    const ruledOut = /\b(out|doubtful)\b/i;
    (data?.players || []).filter(p => p.starter_today || ((Object.keys(p.lines || {}).length || Object.keys(p.ud_lines || {}).length) && !ruledOut.test(p.injury || ''))).forEach(p => {
      const g = gameFor(p.team); if (!g) return;
      const opp = opponent(p.team, g), logs = p.logs || [];
      [['PrizePicks', p.lines || {}, p.ud_lines || {}], ['Underdog', p.ud_lines || {}, p.lines || {}]].forEach(([book, lines, other]) => Object.entries(lines).forEach(([market, line]) => {
        const key = byMarket[market]; if (!key) return;
        const vals = logs.map(x => value(x, key));
        const l10 = vals.slice(0, 10), avg = l10.length ? l10.reduce((a, b) => a + b, 0) / l10.length : null;
        let streak = 0;
        for (const v of vals) { const over = v > line; if (!streak) streak = over ? 1 : -1; else if ((streak > 0) === over) streak += over ? 1 : -1; else break; }
        out.push({
          key: 'NBA|' + p.id + '|' + market + (book === 'PrizePicks' ? '' : '|UD'), book, otherLine: other[market] ?? null, ...lineMove(p, book, market), id: p.id, name: p.name, pos: p.pos, team: p.team, headshot: p.headshot,
          confirmed: p.starter_confirmed, starter: !!p.starter_today, matchup: matchup(p.team, g), gameLabel: matchup(g.away?.abbr, g), gameDate: g.date, gid: g.id,
          stat: market, statKey: key, line: Number(line), rallo: p.rallo?.[book + '|' + market] || null, rest: restOf(g, p.team), oppRest: restOf(g, opp), avg, diff: avg == null ? null : avg - line,
          l5: rate(vals, line, 5), l10: rate(vals, line, 10), l15: rate(vals, line, 15),
          h2h: rate(logs.filter(x => x.o === opp).map(x => value(x, key)), line, 99), streak
        });
      }));
    });
    return out;
  }
  function load() {
    if (data || loading) return loading || Promise.resolve();
    loading = fetch('data/nba.json?d=' + Date.now(), { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(d => {
        data = d; rows = buildRows(); gradePicks(); error = null;
        window.RalloAlerts?.watch({ sport: 'NBA', url: 'data/nba.json', initial: d, onData: nd => { data = nd; rows = buildRows(); gradePicks(); renderAll(); },
          players: x => x.players || [], lines: p => ({ ...Object.fromEntries(Object.entries(p.lines || {}).map(([m, v]) => ['PrizePicks|' + m, v])), ...Object.fromEntries(Object.entries(p.ud_lines || {}).map(([m, v]) => ['Underdog|' + m, v])) }),
          onOpen: a => { const key = a.stat ? Object.entries(stats()).find(([, s]) => s.market === a.stat)?.[0] : undefined; openPlayer(a.pid, key, a.book); } });
      })
      .catch(() => { error = 'NBA data has not been published yet. It updates every two hours.'; })
      .finally(() => { loading = null; renderAll(); });
    return loading;
  }

  // ---------- picks (shared with NFL) ----------
  const getPicks = () => { try { return JSON.parse(localStorage.getItem(PICKS_KEY) || '[]'); } catch (e) { return []; } };
  const setPicks = list => { localStorage.setItem(PICKS_KEY, JSON.stringify(list)); renderPicks(); renderTable(); };
  function pickFromRow(r, side) {
    return { key: r.key, gid: r.gid, side, name: r.name, stat: r.stat, statKey: r.statKey, line: r.line, matchup: r.matchup, sport: 'NBA', book: r.book, pid: r.id, gameDate: r.gameDate, ...RR().pickMeta(r) };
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
    const b = e.target.closest && e.target.closest('[data-six-add="NBA"]'); if (!b || !RR()) return;
    addPicks(RR().pickSix(rows, 'NBA').map(({ r }) => ({ row: r, side: r.rallo.lean })));
    b.textContent = '✓ Added to your Pick Builder'; el('nbaRppPicks')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  });
  function togglePick(key, side, gid) {
    const r = rows.find(x => x.key === key && (!gid || x.gid === gid)), list = getPicks();
    const i = list.findIndex(x => x.key === key && (x.gid || '') === (gid || r?.gid || ''));
    if (i >= 0 && list[i].side === side) list.splice(i, 1);
    else if (i >= 0) list[i].side = side;
    else if (r) list.push(pickFromRow(r, side));
    setPicks(list);
  }
  // Grade saved picks from the box scores (logs carry the game id).
  function gradePicks() {
    const RRx = RR(); if (!RRx || !data) return;
    let changed = false;
    const list = getPicks().map(p => {
      if (p.sport !== 'NBA' || p.result || !p.gid || !p.pid || !p.statKey) return p;
      const pl = (data.players || []).find(x => String(x.id) === String(p.pid)); if (!pl) return p;
      const log = (pl.logs || []).find(g => g.g === p.gid);
      let out = p;
      if (log) out = RRx.grade(p, value(log, p.statKey));
      else if (p.gameDate && Date.parse(p.gameDate) < Date.now() - 36 * 3600e3 && (pl.logs || []).some(g => g.d > p.gameDate.slice(0, 10))) out = RRx.grade(p, 'void');
      if (out !== p) changed = true;
      return out;
    });
    if (changed) localStorage.setItem(PICKS_KEY, JSON.stringify(list));
  }

  // ---------- rendering ----------
  function heat(r) {
    if (!r) return '<td class="rpp-heat rpp-na">—</td>';
    const tone = r.pct >= 60 ? 'good' : r.pct <= 40 ? 'bad' : 'mid', s = tone === 'mid' ? 0 : Math.min(1, Math.abs(r.pct - 50) / 50);
    return '<td class="rpp-heat rpp-' + tone + '" style="--rpp-s:' + s.toFixed(2) + '" title="' + r.n + ' games">' + r.pct + '%</td>';
  }
  function streakCell(s) {
    if (!s) return '<td class="rpp-heat rpp-na">—</td>';
    return '<td class="rpp-heat rpp-' + (s > 0 ? 'good' : 'bad') + '" style="--rpp-s:' + Math.min(1, Math.abs(s) / 6).toFixed(2) + '">' + (s > 0 ? '' : '−') + Math.abs(s) + '</td>';
  }
  const sortVal = (r, k) => ({ rallo: r.rallo ? RR().rank(r.rallo, r) : null, name: r.name, line: r.line, avg: r.avg, diff: r.diff, l5: r.l5?.pct, l10: r.l10?.pct, l15: r.l15?.pct, h2h: r.h2h?.pct, streak: r.streak }[k]);
  function otherLineHtml(r) {
    if (r.otherLine == null) return '';
    const diff = Number(r.otherLine) - r.line;
    return ' · <span class="rpp-alt' + (diff ? ' rpp-alt-diff' : '') + '" title="' + (r.book === 'PrizePicks' ? 'Underdog' : 'PrizePicks') + ' line">' + (r.book === 'PrizePicks' ? 'UD' : 'PP') + ' ' + esc(fmt(Number(r.otherLine))) + '</span>';
  }
  let leaders = null;
  function renderTable() {
    const body = el('nbaRppBody'); if (!body) return;
    leaders?.refresh();
    if (error) { body.innerHTML = '<tr><td colspan="11" class="rpp-empty">' + esc(error) + '</td></tr>'; return; }
    if (!data) { body.innerHTML = '<tr><td colspan="11" class="rpp-empty">Loading projections…</td></tr>'; return; }
    const q = ui.q.trim().toLowerCase(), picks = new Map(getPicks().map(p => [p.key + '@' + (p.gid || ''), p.side]));
    const list = rows.filter(r => r.book === ui.book && (ui.stat === 'ALL' || r.stat === ui.stat) && (ui.game === 'ALL' || r.gameLabel === ui.game) && (!ui.plays || RR().isPlay(r.rallo)) && (!q || (r.name + ' ' + r.team).toLowerCase().includes(q)))
      .sort((a, b) => { const x = sortVal(a, ui.sort), y = sortVal(b, ui.sort); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * ui.dir; });
    el('nbaRppCount').textContent = list.length + ' props';
    const empty = !(data.games || []).some(g => g.state !== 'post') ? 'No NBA games left today.'
      : !rows.some(r => r.book === ui.book) ? 'Starters and ' + ui.book + ' lines for today aren’t posted yet. Check back closer to tip-off.' : 'No starter props match these filters.';
    body.innerHTML = list.length ? list.map(r => {
      const side = picks.get(r.key + '@' + r.gid);
      return '<tr><td class="rpp-player" data-open="' + esc(r.id) + '" data-stat="' + esc(r.statKey) + '" data-book="' + esc(r.book) + '"><div class="rpp-player-in"><span class="rpp-face">' + (r.headshot ? '<img src="' + esc(r.headshot) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<b>' + initials(r.name) + '</b></span>' +
        '<div><div class="rpp-name">' + esc(r.name) + ' <span class="rpp-pos">(' + esc(r.pos || '') + ')</span> <span class="rpp-match">' + esc(r.matchup) + '</span>' + restChip(r.rest) + '</div>' +
        '<div class="rpp-sub">' + esc(fmt(r.line)) + ' ' + esc(r.stat) + otherLineHtml(r) + ' · ' + (!r.starter ? '🪑 Bench' : r.confirmed ? '✓ Confirmed starter' : '◷ Projected starter') + '</div></div></div></td>' +
        '<td class="rpp-num rpp-line">' + esc(fmt(r.line)) + moveTag(r) + '</td><td class="rpp-num">' + fmt(r.avg) + '</td>' +
        '<td class="rpp-num ' + (r.diff == null ? '' : r.diff > 0 ? 'rpp-pos-diff' : 'rpp-neg-diff') + '">' + (r.diff == null ? '—' : (r.diff > 0 ? '+' : '') + fmt(r.diff)) + '</td>' +
        (RR() ? RR().cell(r) : '<td></td>') +
        heat(r.l5) + heat(r.l10) + heat(r.l15) + heat(r.h2h) + streakCell(r.streak) +
        '<td class="rpp-pick"><button class="rpp-side' + (side === 'under' ? ' on' : '') + '" data-pick="' + esc(r.key) + '" data-gid="' + esc(r.gid) + '" data-side="under">Under</button><button class="rpp-side' + (side === 'over' ? ' on' : '') + '" data-pick="' + esc(r.key) + '" data-gid="' + esc(r.gid) + '" data-side="over">Over</button></td></tr>';
    }).join('') : '<tr><td colspan="11" class="rpp-empty">' + esc(empty) + '</td></tr>';
    document.querySelectorAll('#nbaProjectionsView th[data-sort]').forEach(th => { th.classList.toggle('on', th.dataset.sort === ui.sort); th.dataset.dir = th.dataset.sort === ui.sort ? (ui.dir > 0 ? 'asc' : 'desc') : ''; });
  }
  function renderPicks() {
    const host = el('nbaRppPicks'); if (!host) return;
    const list = getPicks().filter(p => p.sport === 'NBA');
    el('nbaRppPickCount').textContent = list.length;
    host.innerHTML = list.length ? RR().slipSummary(list) + list.map(p => RR().pickCard(p, { PrizePicks: 'PP', Underdog: 'UD' })).join('') +
      (list.some(p => p.result) ? '<button class="rpp-clear" data-clear-done="1">Clear graded picks</button>' : '') + '<button class="rpp-clear" data-clear="1">Clear all</button>' : '<div class="rpp-sub rpp-hint">Tap Over or Under on any prop to add it here.</div>';
  }
  function renderFilters() {
    if (!data) return;
    const statsList = [...new Set(rows.filter(r => r.book === ui.book).map(r => r.stat))].sort(), games = [...new Map(rows.map(r => [r.gameLabel, r.gameDate])).entries()].sort((a, b) => Date.parse(a[1]) - Date.parse(b[1])).map(x => x[0]);
    const opt = (v, l, c) => '<option value="' + esc(v) + '"' + (v === c ? ' selected' : '') + '>' + esc(l) + '</option>';
    el('nbaRppBook').innerHTML = ['PrizePicks', 'Underdog'].map(b => opt(b, b + ' (' + rows.filter(r => r.book === b).length + ')', ui.book)).join('');
    el('nbaRppStat').innerHTML = opt('ALL', 'All Stats', ui.stat) + statsList.map(s => opt(s, s, ui.stat)).join('');
    el('nbaRppGame').innerHTML = opt('ALL', 'All Games', ui.game) + games.map(g => opt(g, g, ui.game)).join('');
    const m = Math.round((Date.now() - Date.parse(data.updated_at)) / 60000);
    const rec = el('nbaRppRecord'); if (rec && RR()) rec.innerHTML = RR().recordHtml(data?.prop_record, 'day', data?.recent_plays);
    const six = el('nbaSix'); if (six && RR()) six.innerHTML = RR().sixHtml(rows, 'NBA', data?.prop_record);
    el('nbaRppUpdated').textContent = Number.isFinite(m) ? 'Updated ' + (m < 60 ? m + ' min ago' : Math.round(m / 60) + ' hr ago') : '';
  }
  function renderLabList() {
    const host = el('nbaLabList'); if (!host) return;
    if (error) { host.innerHTML = '<div class="rpp-empty">' + esc(error) + '</div>'; return; }
    if (!data) { host.innerHTML = '<div class="rpp-empty">Loading players…</div>'; return; }
    const q = ui.labQ.trim().toLowerCase();
    const list = (data.players || []).filter(p => (!ui.labOnlyStarters || p.starter_today) && (!q || (p.name + ' ' + p.team + ' ' + (p.pos || '')).toLowerCase().includes(q))).slice(0, 60);
    el('nbaLabCount').textContent = (data.players || []).filter(p => p.starter_today).length + ' starting today';
    host.innerHTML = list.length ? list.map(p => {
      const g = gameFor(p.team), last = (p.logs || []).slice(0, 10);
      const avg = k => last.length ? fmt(last.reduce((a, x) => a + Number(x[k] || 0), 0) / last.length) : '—';
      return '<button class="nba-lab-card" data-open="' + esc(p.id) + '"><span class="rpp-face">' + (p.headshot ? '<img src="' + esc(p.headshot) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<b>' + initials(p.name) + '</b></span>' +
        '<span class="nba-lab-main"><strong>' + esc(p.name) + '</strong><small>' + esc(p.pos || '') + ' · ' + esc(g ? matchup(p.team, g) : p.team) + (p.starter_today ? ' · <em class="' + (p.starter_confirmed ? 'ok' : 'proj') + '">' + (p.starter_confirmed ? 'Starting' : 'Projected starter') + '</em>' : '') + (p.injury ? ' · <em class="inj">' + esc(p.injury) + '</em>' : '') + '</small>' +
        '<small>L10: ' + avg('pts') + ' PTS · ' + avg('reb') + ' REB · ' + avg('ast') + ' AST</small></span><span class="open-cue">OPEN ›</span></button>';
    }).join('') : '<div class="rpp-empty">' + (ui.labOnlyStarters && !q ? 'No starters posted for today yet. Turn off “Starting today” to search every player.' : 'No players match that search.') + '</div>';
  }
  function renderAll() { renderFilters(); renderTable(); renderPicks(); renderLabList(); renderSlate(); renderFb(); }

  // ---------- first basket ----------
  const odds = v => v == null ? '—' : (v > 0 ? '+' : '') + v;
  function renderFb() {
    const host = el('nbaFb'); if (!host) return;
    if (error) { host.innerHTML = '<div class="rpp-empty">' + esc(error) + '</div>'; return; }
    if (!data) { host.innerHTML = '<div class="rpp-empty">Loading…</div>'; return; }
    const fb = data.first_basket || {}, games = fb.games || [];
    const cal = (fb.calibration || []).map(c => '<span class="rr-chip">' + esc(c.label) + ': said ' + c.said + '% · scored ' + c.scored + '% (' + c.n + ')</span>').join('');
    const intro = '<div class="nfb-intro"><p>Rallo’s chance for each starter to score the <b>first field goal</b>, and the <b>fair odds</b> for that chance. ' +
      'Only bet it when your book pays <b>more</b> than the fair odds (e.g. fair +800, book +1000). Every first basket this season came from a starter, and the team that wins the tip scored first ' +
      Math.round((fb.tip_scores_first || 0.6) * 100) + '% of the time.</p>' +
      '<p class="nfb-warn">First basket is a long shot: even the top pick lands about 1 time in 7. Keep the stakes small.</p>' +
      (cal ? '<div class="rr-pchips"><b>How Rallo first-basket % has held up:</b> ' + cal + '</div>' : '<small>Results tracking starts tonight.</small>') + '</div>';
    if (!games.length) { host.innerHTML = intro + '<div class="rpp-empty">No games with confirmed starters yet. Starters firm up closer to tip-off.</div>'; return; }
    host.innerHTML = intro + '<div class="nsl-grid">' + games.map(g => {
      const t = g.teams || {}, a = t[g.away] || {}, h = t[g.home] || {};
      const time = new Date(g.date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const tip = '<div class="nfb-tip"><span>🏀 Tip</span><b>' + esc(a.jumper || '?') + '</b> <small>(' + esc(a.jumper_record || '0-0') + ')</small> vs <b>' + esc(h.jumper || '?') + '</b> <small>(' + esc(h.jumper_record || '0-0') + ')</small>' +
        '<div class="nfb-bars"><span style="width:' + Math.round((a.first || 0.5) * 100) + '%">' + esc(g.away) + ' ' + Math.round((a.first || 0.5) * 100) + '%</span><span>' + esc(g.home) + ' ' + Math.round((h.first || 0.5) * 100) + '%</span></div><small>chance each team scores first</small></div>';
      const best = (g.players || [])[0];
      const rows = (g.players || []).map(p => '<tr' + (p === best ? ' class="top"' : '') + '><td><button type="button" data-open="' + esc(p.id) + '">' + esc(p.name) + '</button> <small>' + esc(p.team) + '</small></td><td><b>' + (p.prob * 100).toFixed(1) + '%</b></td><td>' + odds(p.fair) + '</td><td>' + esc(p.fga) + '</td></tr>').join('');
      return '<article class="nsl-game"><header><b>' + esc(g.label) + '</b><span>' + time + '</span></header>' + tip +
        '<table class="nfb-table"><thead><tr><th>Starter</th><th>Rallo %</th><th>Fair odds</th><th>FGA</th></tr></thead><tbody>' + rows + '</tbody></table></article>';
    }).join('') + '</div>';
  }

  // ---------- tonight's slate ----------
  const spreadSize = s => { const n = parseFloat(String(s || '').split(' ').pop()); return isFinite(n) ? Math.abs(n) : null; };
  function outsFor(team) {
    const seen = new Map();
    (data?.players || []).forEach(p => {
      if (p.team !== team) return;
      (p.teammates_out || []).forEach(t => { if (!seen.has(t.id)) seen.set(t.id, { name: t.name, status: t.status || 'Out' }); });
      if (p.injury && /out|doubt/i.test(p.injury)) seen.set(p.id, { name: p.name, status: p.injury });
    });
    return [...seen.values()];
  }
  function renderSlate() {
    const host = el('nbaSlate'); if (!host) return;
    if (error) { host.innerHTML = '<div class="rpp-empty">' + esc(error) + '</div>'; return; }
    if (!data) { host.innerHTML = '<div class="rpp-empty">Loading tonight’s games…</div>'; return; }
    const games = (data.games || []).filter(g => g.state !== 'post');
    if (!games.length) { host.innerHTML = '<div class="rpp-empty">No games left today. The next slate shows up in the morning.</div>'; return; }
    const lg = data.league_def || {};
    host.innerHTML = games.map(g => {
      const a = g.away?.abbr, h = g.home?.abbr, label = matchup(a, g);
      const time = g.state === 'in' ? '<b class="nsl-live">● Live</b>' : new Date(g.date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const sp = spreadSize(g.spread), tot = Number(g.total);
      const tags = [];
      if (sp != null && sp >= 10) tags.push('<span class="nsl-tag warn" title="Starters may sit late if it gets out of hand">Blowout risk</span>');
      else if (sp != null && sp <= 3) tags.push('<span class="nsl-tag good" title="Close game: starters should play full minutes">Close game</span>');
      if (tot >= 236) tags.push('<span class="nsl-tag good">High total</span>'); else if (tot && tot <= 218) tags.push('<span class="nsl-tag cold">Low total</span>');
      const team = t => {
        const d = data.defense?.[t] || {}, outs = outsFor(t);
        return '<div class="nsl-team"><div class="nsl-name"><b>' + esc(t) + '</b>' + restChip(restOf(g, t)) + '</div>' +
          '<small>Pace #' + esc(d.pace_rank || '—') + ' · allows ' + esc(d.pts?.pg ?? '—') + ' pts' + (d.pts && lg.pts ? ' (#' + esc(d.pts.rank) + ' D)' : '') + '</small>' +
          '<div class="nsl-outs">' + (outs.length ? outs.slice(0, 6).map(o => '<span title="' + esc(o.status) + '">' + esc(o.name) + (/doubt/i.test(o.status) ? ' (D)' : '') + '</span>').join('') : '<em>No one listed out</em>') + '</div></div>';
      };
      const seen = new Set();
      const plays = rows.filter(r => r.gid === g.id && RR().isPlay(r.rallo)).sort((x, y) => RR().rank(y.rallo, y) - RR().rank(x.rallo, x))
        .filter(r => { const k = r.id + '|' + r.stat; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
      return '<article class="nsl-game">' +
        '<header><b>' + esc(a) + ' @ ' + esc(h) + '</b><span>' + time + '</span></header>' +
        '<div class="nsl-lines"><span>Spread <b>' + esc(g.spread || '—') + '</b></span><span>Total <b>' + esc(g.total ?? '—') + '</b></span>' + tags.join('') + '</div>' +
        '<div class="nsl-teams">' + team(a) + team(h) + '</div>' +
        '<div class="nsl-plays"><span>🔒 / ⭐ Rallo plays</span>' + (plays.length ? plays.map(r => '<button type="button" data-open="' + esc(r.id) + '" data-stat="' + esc(r.statKey) + '" data-book="' + esc(r.book) + '">' + (r.rallo.strong ? '🔒 ' : '') + esc(r.name) + ' <b class="' + r.rallo.lean + '">' + (r.rallo.lean === 'over' ? 'O' : 'U') + ' ' + esc(r.line) + '</b> ' + esc(r.stat) + ' <small>' + (r.book === 'PrizePicks' ? 'PP' : 'UD') + '</small></button>').join('') : '<em>None in this game</em>') + '</div>' +
        '<button type="button" class="nsl-all" data-slate-game="' + esc(label) + '">See every prop in this game →</button>' +
        '</article>';
    }).join('');
  }

  // Opponent's per-game allowed stats and ranks (1 = fewest allowed) from data.defense.
  function defenseFor(team) {
    const d = team && data?.defense?.[team]; if (!d) return null;
    const out = { of: data.teams_ranked || Object.keys(data.defense).length };
    for (const k of ['pts', 'reb', 'ast', 'fg3m']) if (d[k]) { out[k] = d[k].rank; out[k + 'Pg'] = d[k].pg; }
    return out;
  }
  function contextFor(id, statKey, book) {
    const p = (data?.players || []).find(x => String(x.id) === String(id)); if (!p) return null;
    const g = gameFor(p.team);
    return { sport: 'NBA', player: p, season: data.season, opponent: opponent(p.team, g), oppDef: defenseFor(opponent(p.team, g)), matchup: matchup(p.team, g), gameDate: g?.date, stat: statKey, book,
      game: g ? { total: g.total ?? null, spread: g.spread || '', teamPace: data.defense?.[p.team]?.pace_rank || null, oppPace: data.defense?.[opponent(p.team, g)]?.pace_rank || null, paceOf: data.teams_ranked || 30 } : null,
      rest: g ? { team: p.team, days: restOf(g, p.team), opp: opponent(p.team, g), oppDays: restOf(g, opponent(p.team, g)) } : null,
      note: p.injury ? p.injury : p.starter_today ? (p.starter_confirmed ? 'Starting' : 'Projected starter') : '' };
  }
  function openPlayer(id, statKey, book) {
    const ctx = contextFor(id, statKey, book); if (!ctx) return;
    showView('players');
    el('nbaPlayersView').classList.add('pc-player-open');
    window.RalloPlayerChart.render(el('nbaLabChart'), ctx);
    const top = el('nbaLab').getBoundingClientRect().top + window.scrollY - 140;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }

  function showView(name) {
    view = name;
    el('nbaProjectionsView').hidden = name !== 'projections';
    el('nbaPlayersView').hidden = name !== 'players';
    el('nbaSlateView').hidden = name !== 'slate';
    el('nbaFbView').hidden = name !== 'fb';
    document.querySelectorAll('#nbaLabNav button').forEach(b => b.classList.toggle('active', b.dataset.nbaView === name));
    if (name === 'players' && !el('nbaLabChart').innerHTML) el('nbaPlayersView').classList.remove('pc-player-open');
  }

  function mount() {
    const root = el('ralloNbaProps');
    if (!root) return false;
    if (el('nbaLab')) return true;
    const lab = document.createElement('section');
    lab.id = 'nbaLab';
    lab.innerHTML =
      '<nav class="nav app-main-nav" id="nbaLabNav"><button class="active" data-nba-view="projections">📋 Projections</button><button data-nba-view="slate">🗓 Tonight</button><button data-nba-view="fb">🎯 First Basket</button><button data-nba-view="players">🔎 Player Lab</button></nav>' +
      '<div id="nbaProjectionsView"><div class="rpp-shell">' +
        '<aside class="rpp-side-col"><div class="rpp-builder"><div class="rpp-builder-title">Pick Builder <span class="rpp-badge" id="nbaRppPickCount">0</span></div><div class="rs-host rs-side" data-slip-sport="NBA"></div><div id="nbaRppPicks"></div></div></aside>' +
        '<div class="rpp-main"><div class="rpp-top"><h2>Projections</h2><span class="rpp-chip">🏀 NBA · Everyone with a line</span><span class="rpp-updated" id="nbaRppUpdated"></span><span class="rpp-count" id="nbaRppCount"></span></div>' +
          '<div id="nbaSix"></div><div id="nbaRppRecord"></div><div class="rs-host rs-top" data-slip-sport="NBA"></div><div class="rpp-filters"><input id="nbaRppSearch" type="search" placeholder="Search for a player or team…" autocomplete="off"><select id="nbaRppBook" aria-label="Sportsbook"></select><select id="nbaRppGame" aria-label="Game"></select><select id="nbaRppStat" aria-label="Stat"></select><button type="button" class="rpp-plays-btn" id="nbaRppPlays" aria-pressed="false">⭐ Rallo plays</button></div>' +
          '<div class="rpp-table-wrap"><table class="rpp-table"><thead><tr><th data-sort="name" class="rpp-left">Player</th><th data-sort="line">Line</th><th data-sort="avg">Avg L10</th><th data-sort="diff">Diff</th><th data-sort="rallo" title="Rallo lean and how likely it is">Rallo</th><th data-sort="l5">L5</th><th data-sort="l10">L10</th><th data-sort="l15">L15</th><th data-sort="h2h">H2H</th><th data-sort="streak">Streak</th><th>Pick</th></tr></thead><tbody id="nbaRppBody"></tbody></table></div>' +
          '<p class="rpp-foot">Every player with a posted line who isn’t ruled out; starters are marked. Starters are confirmed from the box score once a game tips off, otherwise projected from who started the team’s last game minus players listed out or doubtful. Hit rates show how often the player went <b>over</b> this line in his last 5, 10 and 15 games. H2H counts games against tonight’s opponent this season. <b>Rallo</b> is our lean for the posted line: per-minute production times expected minutes, adjusted for the opponent’s defense, the game total, rest (B2B = second night of a back-to-back) and injured teammates, plus blowout risk when the spread is 10+. ⭐ Rallo plays: the projection is at least 15% off the line and that over/under side has held up this season. 🔒 Strong plays: steals, threes and blocks unders where the player’s season average is 10%+ below the line. Those hit 61–67% in every stretch of this season. Tap a player for his chart. Research only, not betting advice.</p>' +
        '</div></div></div>' +
      '<div id="nbaSlateView" hidden><div class="rpp-top"><h2>Tonight’s games</h2><span class="rpp-updated">Spread, total, rest, who’s out and the best Rallo plays for each game</span></div><div id="nbaSlate" class="nsl-grid"></div></div>' +
      '<div id="nbaFbView" hidden><div class="rpp-top"><h2>First Basket</h2><span class="rpp-updated">Who scores the first field goal of each game</span></div><div id="nbaFb"></div></div>' +
      '<div id="nbaPlayersView" hidden>' +
        '<div class="nba-lab-tools"><div class="rpp-top"><h2>NBA Player Lab</h2><span class="rpp-updated" id="nbaLabCount"></span></div>' +
          '<div class="nba-lab-search"><input id="nbaLabSearch" type="search" placeholder="Search a player or team — e.g. Wembanyama" autocomplete="off"><label class="nba-lab-toggle"><input type="checkbox" id="nbaLabStarters" checked> Starting today</label></div>' +
          '<div id="nbaLabList" class="nba-lab-list"></div></div>' +
        '<div class="nba-lab-detail"><button type="button" class="pc-back" id="nbaLabBack">← All players</button><div id="nbaLabChart" class="pc-lab-panel"></div></div>' +
      '</div>';
    root.prepend(lab);
    window.RalloSlip?.register('NBA', { rows: () => rows, add: addPicks, load: () => load() });
    leaders = window.RalloLeaderboard?.attach({ view: el('nbaProjectionsView'), rows: () => rows, onOpen: r => openPlayer(r.id, r.statKey, r.book) });

    lab.addEventListener('click', e => {
      const nav = e.target.closest('[data-nba-view]'); if (nav) return showView(nav.dataset.nbaView);
      const sg = e.target.closest('[data-slate-game]'); if (sg) { ui.game = sg.dataset.slateGame; renderFilters(); renderTable(); showView('projections'); el('nbaRppGame').value = ui.game; return; }
      const pick = e.target.closest('[data-pick]'); if (pick) return togglePick(pick.dataset.pick, pick.dataset.side, pick.dataset.gid);
      const rm = e.target.closest('[data-remove]'); if (rm) return setPicks(getPicks().filter(p => RR().pickId(p) !== rm.dataset.remove && p.key !== rm.dataset.remove));
      if (e.target.closest('[data-clear-done]')) return setPicks(getPicks().filter(p => p.sport !== 'NBA' || !p.result));
      if (e.target.closest('[data-clear]')) return setPicks(getPicks().filter(p => p.sport !== 'NBA'));
      if (e.target.id === 'nbaLabBack') { el('nbaPlayersView').classList.remove('pc-player-open'); el('nbaLabChart').innerHTML = ''; return; }
      const open = e.target.closest('[data-open]'); if (open) return openPlayer(open.dataset.open, open.dataset.stat, open.dataset.book);
      const th = e.target.closest('th[data-sort]');
      if (th) { const k = th.dataset.sort; ui.dir = ui.sort === k ? -ui.dir : (k === 'name' ? 1 : -1); ui.sort = k; renderTable(); }
    });
    el('nbaRppSearch').addEventListener('input', e => { ui.q = e.target.value; renderTable(); });
    el('nbaRppGame').addEventListener('change', e => { ui.game = e.target.value; renderTable(); });
    el('nbaRppPlays').addEventListener('click', e => { ui.plays = !ui.plays; e.currentTarget.classList.toggle('on', ui.plays); e.currentTarget.setAttribute('aria-pressed', ui.plays); renderTable(); });
    el('nbaRppBook').addEventListener('change', e => { ui.book = e.target.value; ui.stat = 'ALL'; renderFilters(); renderTable(); });
    el('nbaRppStat').addEventListener('change', e => { ui.stat = e.target.value; renderTable(); });
    el('nbaLabSearch').addEventListener('input', e => { ui.labQ = e.target.value; renderLabList(); });
    el('nbaLabStarters').addEventListener('change', e => { ui.labOnlyStarters = e.target.checked; renderLabList(); });
    renderAll();
    if (!root.hidden || document.body.dataset.sport === 'nba') load();
    // Load when the NBA tab is opened.
    document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#sportNBA')) load(); }, true);
    return true;
  }

  function start() {
    if (mount()) return;
    let tries = 0;
    const timer = setInterval(() => { if (mount() || ++tries > 40) clearInterval(timer); }, 250);
  }
  window.RalloNBA = { load, buildRows: () => rows, openPlayer };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
