/* RalloPicks Player Chart: per-player prop research for NFL.
   Stat tabs, adjustable line, opponent/season filters, hit-rate tiles and a
   game-by-game bar chart (green = over the line, red = under).
   Used by the NFL Player Lab and by tapping a player in Projections. */
(function () {
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fantasy = g => g.fantasy != null && Number.isFinite(Number(g.fantasy)) ? Number(g.fantasy)
    : (g.pass_yards || 0) * .04 + (g.pass_tds || 0) * 4 + (g.rush_yards || 0) * .1 + (g.rush_tds || 0) * 6 + (g.receptions || 0) + (g.rec_yards || 0) * .1 + (g.rec_tds || 0) * 6;

  // Each stat: label, short tab name, PrizePicks market name, and the parts that add up to it.
  const STATS = {
    pass_yards: { label: 'Pass Yards', tab: 'PASS YDS', market: 'Pass Yards', parts: [['pass_yards', 'Pass']] },
    pass_tds: { label: 'Pass TDs', tab: 'PASS TD', market: 'Pass TDs', parts: [['pass_tds', 'Pass TD']] },
    pass_rush: { label: 'Pass + Rush Yards', tab: 'PASS+RUSH', market: 'Pass+Rush Yds', parts: [['pass_yards', 'Pass'], ['rush_yards', 'Rush']] },
    rush_yards: { label: 'Rush Yards', tab: 'RUSH YDS', market: 'Rush Yards', parts: [['rush_yards', 'Rush']] },
    rush_rec: { label: 'Rush + Rec Yards', tab: 'RUSH+REC', market: 'Rush+Rec Yds', parts: [['rush_yards', 'Rush'], ['rec_yards', 'Rec']] },
    rec_yards: { label: 'Receiving Yards', tab: 'REC YDS', market: 'Receiving Yards', parts: [['rec_yards', 'Rec']] },
    receptions: { label: 'Receptions', tab: 'REC', market: 'Receptions', parts: [['receptions', 'Rec']] },
    tds: { label: 'Rush + Rec TDs (Anytime TD)', tab: 'TDs', market: 'Anytime TD', parts: [['rush_tds', 'Rush TD'], ['rec_tds', 'Rec TD']] },
    fantasy: { label: 'Fantasy Score', tab: 'FANTASY', market: 'Fantasy Score', parts: [['fantasy', 'Fantasy']] }
  };
  const BY_POS = {
    QB: ['pass_yards', 'pass_tds', 'pass_rush', 'rush_yards', 'tds', 'fantasy'],
    RB: ['rush_yards', 'rush_rec', 'rec_yards', 'receptions', 'tds', 'fantasy'],
    WR: ['rec_yards', 'receptions', 'rush_rec', 'tds', 'fantasy'],
    TE: ['rec_yards', 'receptions', 'tds', 'fantasy']
  };
  const SUPPORT = {
    QB: [['pass_attempts', 'Pass Att'], ['pass_yards', 'Pass Yds'], ['pass_tds', 'Pass TD'], ['rush_attempts', 'Rush Att'], ['rush_yards', 'Rush Yds']],
    RB: [['rush_attempts', 'Carries'], ['rush_yards', 'Rush Yds'], ['targets', 'Targets'], ['receptions', 'Rec'], ['rec_yards', 'Rec Yds']],
    WR: [['targets', 'Targets'], ['receptions', 'Rec'], ['rec_yards', 'Rec Yds'], ['rec_tds', 'Rec TD']],
    TE: [['targets', 'Targets'], ['receptions', 'Rec'], ['rec_yards', 'Rec Yds'], ['rec_tds', 'Rec TD']]
  };
  const partValue = (g, field) => field === 'fantasy' ? fantasy(g) : Number(g[field] || 0);
  const statValue = (g, key) => STATS[key].parts.reduce((sum, [f]) => sum + partValue(g, f), 0);
  const round1 = v => Math.round(v * 10) / 10;
  const roundHalf = v => Math.max(.5, Math.floor(v * 2) / 2 + (Number.isInteger(Math.floor(v * 2) / 2) ? .5 : 0));

  // All game logs, newest first, tagged with their season.
  function gameLogs(p, season) {
    const cur = (p.recent || []).map(g => ({ ...g, season }));
    const prevSeason = p.previous_season || {};
    const prevList = Array.isArray(prevSeason.game_log) && prevSeason.game_log.length ? prevSeason.game_log : (prevSeason.recent || []);
    const prev = prevList.map(g => ({ ...g, season: prevSeason.season || season - 1 }));
    return [...cur, ...prev].sort((a, b) => b.season - a.season || b.week - a.week);
  }

  function summary(values, line) {
    if (!values.length) return null;
    const hits = values.filter(v => v > line).length;
    return { pct: Math.round(hits / values.length * 100), avg: values.reduce((a, b) => a + b, 0) / values.length, n: values.length };
  }

  /**
   * Render into host. ctx: { player, season, opponent, matchup, gameDate, stat (market name or key) }
   */
  function render(host, ctx) {
    const p = ctx.player, pos = BY_POS[p.position] ? p.position : 'WR';
    const all = gameLogs(p, ctx.season);
    const keys = BY_POS[pos];
    const lines = p.lines?.PrizePicks || {};
    const keyFromMarket = m => Object.keys(STATS).find(k => STATS[k].market === m || STATS[k].label === m);
    const firstWithLine = keys.find(k => lines[STATS[k].market] != null);
    const st = {
      key: (ctx.stat && (STATS[ctx.stat] ? ctx.stat : keyFromMarket(ctx.stat))) || firstWithLine || keys[0],
      range: 'l10', opp: 'ALL', season: 'ALL', line: null
    };
    if (!keys.includes(st.key)) keys.push(st.key);

    function defaultLine(key) {
      const posted = lines[STATS[key].market];
      if (posted != null) return Number(posted);
      if (key === 'tds') return .5;
      const vals = all.slice(0, 10).map(g => statValue(g, key));
      return vals.length ? roundHalf(vals.reduce((a, b) => a + b, 0) / vals.length) : .5;
    }
    st.line = defaultLine(st.key);

    function pool() {
      return all.filter(g => (st.opp === 'ALL' || g.opponent === st.opp) && (st.season === 'ALL' || String(g.season) === st.season));
    }
    function rangeGames(range) {
      const base = pool();
      if (range === 'l5') return base.slice(0, 5);
      if (range === 'l10') return base.slice(0, 10);
      if (range === 'l15') return base.slice(0, 15);
      if (range === 'season') return all.filter(g => g.season === ctx.season && (st.opp === 'ALL' || g.opponent === st.opp));
      if (range === 'h2h') return all.filter(g => g.opponent === ctx.opponent);
      return base;
    }

    function draw() {
      const meta = STATS[st.key], posted = lines[meta.market];
      const tiles = [['l5', 'L5'], ['l10', 'L10'], ['l15', 'L15'], ['season', String(ctx.season)], ['h2h', 'H2H']].map(([k, label]) => {
        const s = summary(rangeGames(k).map(g => statValue(g, st.key)), st.line);
        const tone = !s ? '' : s.pct >= 60 ? 'good' : s.pct <= 40 ? 'bad' : 'mid';
        return '<button class="pc-tile ' + tone + (st.range === k ? ' on' : '') + '" data-range="' + k + '"' + (s ? '' : ' disabled') + '><span>' + esc(label) + (k === 'h2h' && s ? ' · ' + s.n + 'G' : '') + '</span>' +
          '<b>HR ' + (s ? s.pct + '%' : '—') + '</b><small>Avg ' + (s ? round1(s.avg) : '—') + '</small></button>';
      }).join('');

      const games = rangeGames(st.range).slice().reverse(); // oldest on the left
      const totals = games.map(g => statValue(g, st.key));
      const max = Math.max(st.line * 1.25, ...totals, 1);
      const bars = games.map((g, i) => {
        const total = totals[i], over = total > st.line;
        const segs = meta.parts.length > 1 ? meta.parts.map(([f, name]) => {
          const v = partValue(g, f); if (v <= 0) return '';
          return '<i style="flex:' + v + '" title="' + esc(name) + ' ' + round1(v) + '">' + (v / max > .12 ? round1(v) : '') + '</i>';
        }).join('') : '';
        return '<div class="pc-col"><div class="pc-bar ' + (over ? 'over' : 'under') + '" style="height:' + Math.max(1.5, total / max * 100).toFixed(1) + '%">' +
          '<em>' + round1(total) + '</em>' + (segs ? '<div class="pc-segs">' + segs + '</div>' : '') + '</div></div>';
      }).join('');
      const xLabels = games.map(g => '<div class="pc-col"><b>W' + esc(g.week) + "<small> '" + String(g.season).slice(2) + '</small></b><span>' + esc(g.opponent || '') + '</span></div>').join('');
      const chart = games.length
        ? '<div class="pc-plot"><div class="pc-guide" style="bottom:' + (st.line / max * 100).toFixed(1) + '%"><span>' + st.line + '</span></div><div class="pc-row">' + bars + '</div></div><div class="pc-row pc-x">' + xLabels + '</div>'
        : '<div class="pc-none">No games match these filters.</div>';

      const support = (SUPPORT[pos] || SUPPORT.WR).map(([f, label]) => {
        const vals = games.map(g => Number(g[f] || 0));
        return '<div><span>' + esc(label) + '</span><b>' + (vals.length ? round1(vals.reduce((a, b) => a + b, 0) / vals.length) : '—') + '</b></div>';
      }).join('');

      const opps = [...new Set(all.map(g => g.opponent).filter(Boolean))].sort();
      host.innerHTML =
        '<div class="pc-wrap">' +
          '<div class="pc-head">' +
            '<span class="pc-face">' + (p.headshot ? '<img src="' + esc(p.headshot) + '" alt="" onerror="this.remove()">' : '') + '<b>' + esc((p.name || '').split(' ').map(s => s[0]).join('').slice(0, 2)) + '</b></span>' +
            '<div><h3>' + esc(p.name) + ' <small>' + esc(p.position) + '</small></h3><p>' + esc(ctx.matchup || p.team) +
            (ctx.oppDefRank ? ' · ' + esc(ctx.opponent) + ' defense #' + esc(ctx.oppDefRank) + ' of 32' : '') +
            (ctx.gameDate ? ' · ' + esc(new Date(ctx.gameDate).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : '') + '</p></div>' +
          '</div>' +
          '<div class="pc-tabs">' + keys.map(k => '<button data-stat="' + k + '"' + (k === st.key ? ' class="on"' : '') + '>' + esc(STATS[k].tab) +
            (lines[STATS[k].market] != null ? '<span>' + esc(lines[STATS[k].market]) + '</span>' : '') + '</button>').join('') + '</div>' +
          '<div class="pc-title"><h4>' + esc(meta.label) + '</h4><span class="pc-src">' + (posted != null ? 'PrizePicks line ' + esc(posted) : st.key === 'tds' ? 'Over 0.5 = scored at least one TD' : 'No posted line · using L10 average') + '</span></div>' +
          '<div class="pc-controls">' +
            '<div class="pc-line"><button data-step="-1" aria-label="Lower line">−</button><input id="pcLine" inputmode="decimal" value="' + st.line + '" aria-label="Line"><button data-step="1" aria-label="Raise line">+</button></div>' +
            (posted != null && posted !== st.line ? '<button class="pc-reset" data-reset="1">Reset to ' + esc(posted) + '</button>' : '') +
            '<label><span>Opponent</span><select data-filter="opp"><option value="ALL">All</option>' + opps.map(o => '<option' + (o === st.opp ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select></label>' +
            '<label><span>Season</span><select data-filter="season"><option value="ALL">All</option>' + [ctx.season, ctx.season - 1].map(s => '<option' + (String(s) === st.season ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></label>' +
          '</div>' +
          '<div class="pc-tiles">' + tiles + '</div>' +
          '<div class="pc-chart">' + chart + '</div>' +
          '<div class="pc-support"><h5>Supporting stats <small>average over the games shown</small></h5><div class="pc-support-row">' + support + '</div></div>' +
        '</div>';
    }

    host.onclick = e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.stat) { st.key = t.dataset.stat; st.line = defaultLine(st.key); }
      else if (t.dataset.range) st.range = t.dataset.range;
      else if (t.dataset.step) { const step = st.key.includes('td') || st.key === 'receptions' ? .5 : (st.key === 'fantasy' ? .5 : 1); st.line = Math.max(0, round1(st.line + Number(t.dataset.step) * step)); }
      else if (t.dataset.reset) st.line = Number(lines[STATS[st.key].market]);
      else return;
      draw();
    };
    host.onchange = e => {
      const f = e.target.dataset.filter;
      if (f) { st[f] = e.target.value; draw(); }
      else if (e.target.id === 'pcLine') { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0) st.line = v; draw(); }
    };
    draw();
  }

  window.RalloPlayerChart = { render, gameLogs, statValue, STATS };
})();
