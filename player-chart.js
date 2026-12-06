/* RalloPicks Player Chart: per-player prop research for NFL and NBA.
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
    rush_rec: { label: 'Rush + Rec Yards', tab: 'RUSH+REC', market: 'Rush + Rec Yards', parts: [['rush_yards', 'Rush'], ['rec_yards', 'Rec']] },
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
  // ---------- NBA ----------
  // PrizePicks NBA fantasy: PTS 1, REB 1.2, AST 1.5, STL 3, BLK 3, TO -1.
  const nbaFantasy = g => (g.pts || 0) + (g.reb || 0) * 1.2 + (g.ast || 0) * 1.5 + (g.stl || 0) * 3 + (g.blk || 0) * 3 - (g.tov || 0);
  const NBA_STATS = {
    pts: { label: 'Points', tab: 'PTS', market: 'Points', parts: [['pts', 'Pts']] },
    reb: { label: 'Rebounds', tab: 'REB', market: 'Rebounds', parts: [['reb', 'Reb']] },
    ast: { label: 'Assists', tab: 'AST', market: 'Assists', parts: [['ast', 'Ast']] },
    pra: { label: 'Pts + Rebs + Asts', tab: 'PRA', market: 'Pts+Rebs+Asts', parts: [['pts', 'Pts'], ['reb', 'Reb'], ['ast', 'Ast']] },
    pr: { label: 'Pts + Rebs', tab: 'PR', market: 'Pts+Rebs', parts: [['pts', 'Pts'], ['reb', 'Reb']] },
    pa: { label: 'Pts + Asts', tab: 'PA', market: 'Pts+Asts', parts: [['pts', 'Pts'], ['ast', 'Ast']] },
    ra: { label: 'Rebs + Asts', tab: 'RA', market: 'Rebs+Asts', parts: [['reb', 'Reb'], ['ast', 'Ast']] },
    fg3m: { label: '3-Pointers Made', tab: '3PM', market: '3-PT Made', parts: [['fg3m', '3PM']] },
    blk: { label: 'Blocks', tab: 'BLK', market: 'Blocks', parts: [['blk', 'Blk']] },
    stl: { label: 'Steals', tab: 'STL', market: 'Steals', parts: [['stl', 'Stl']] },
    bs: { label: 'Blocks + Steals', tab: 'BLK+STL', market: 'Blks+Stls', parts: [['blk', 'Blk'], ['stl', 'Stl']] },
    tov: { label: 'Turnovers', tab: 'TO', market: 'Turnovers', parts: [['tov', 'TO']] },
    nbafantasy: { label: 'Fantasy Score', tab: 'FANTASY', market: 'Fantasy Score', parts: [['nbafantasy', 'Fantasy']] }
  };
  // Usage: workload numbers compared last 5 vs season. pct = shown with %.
  const USAGE = {
    QB: [['snap_pct', 'Snap %', 1], ['pass_attempts', 'Pass att'], ['rush_attempts', 'Carries']],
    RB: [['snap_pct', 'Snap %', 1], ['rush_attempts', 'Carries'], ['carry_share', 'Carry share', 1], ['targets', 'Targets'], ['target_share', 'Target share', 1]],
    WR: [['snap_pct', 'Snap %', 1], ['targets', 'Targets'], ['target_share', 'Target share', 1], ['receptions', 'Catches']],
    TE: [['snap_pct', 'Snap %', 1], ['targets', 'Targets'], ['target_share', 'Target share', 1], ['receptions', 'Catches']]
  };
  const NBA_USAGE = [['min', 'Minutes'], ['fga', 'FG att'], ['fg3a', '3PT att'], ['fta', 'FT att']];
  const NBA_SUPPORT = [['min', 'Minutes'], ['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists'], ['fg3m', '3PM']];
  const SMALL_STEP = new Set(['pass_tds', 'tds', 'receptions', 'fantasy', 'reb', 'ast', 'fg3m', 'blk', 'stl', 'bs', 'tov', 'ra', 'nbafantasy']);

  // Team logos from ESPN. NFL data uses nflverse codes; NBA data already uses ESPN codes.
  const NFL_LOGO = { LA: 'lar', WAS: 'wsh' };
  function logoUrl(sport, abbr) {
    if (!abbr) return '';
    const a = String(abbr).toUpperCase();
    return sport === 'NBA' ? 'https://a.espncdn.com/i/teamlogos/nba/500/' + a.toLowerCase() + '.png'
      : 'https://a.espncdn.com/i/teamlogos/nfl/500/' + (NFL_LOGO[a] || a.toLowerCase()) + '.png';
  }
  const logo = (sport, abbr, cls) => abbr ? '<img class="' + (cls || 'pc-logo') + '" src="' + esc(logoUrl(sport, abbr)) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
  // Which opponent defense numbers matter for each stat tab.
  const DEF = {
    NFL: { of: 32, unit: ' yds/g allowed', labels: { pass: 'Pass defense', rush: 'Run defense' }, fallback: ['rush', 'pass'],
      focus: { pass_yards: ['pass'], pass_tds: ['pass'], pass_rush: ['pass', 'rush'], rush_yards: ['rush'], rush_rec: ['rush', 'pass'],
        rec_yards: ['pass'], receptions: ['pass'], tds: ['rush', 'pass'], fantasy: ['rush', 'pass'] } },
    NBA: { of: 30, unit: ' allowed per game', labels: { pts: 'Points defense', reb: 'Rebounds defense', ast: 'Assists defense', fg3m: '3-PT defense' }, fallback: ['pts'],
      focus: { pts: ['pts'], reb: ['reb'], ast: ['ast'], pra: ['pts', 'reb', 'ast'], pr: ['pts', 'reb'], pa: ['pts', 'ast'], ra: ['reb', 'ast'],
        fg3m: ['fg3m'], nbafantasy: ['pts', 'reb', 'ast'] } }
  };

  const SPORTS = {
    NFL: {
      stats: STATS,
      keys: p => (BY_POS[p.position] || BY_POS.WR).slice(),
      books: p => ({ PrizePicks: p.lines?.PrizePicks || {}, Underdog: p.lines?.Underdog || {} }),
      pos: p => p.position,
      support: p => SUPPORT[p.position] || SUPPORT.WR,
      usage: p => USAGE[p.position] || USAGE.WR,
      // Game id used to match injured-teammate splits (this season only).
      gameKey: (g, ctx) => String(g.season) === String(ctx.season) ? 'w' + g.week : null,
      outKeys: t => (t.weeks || []).map(w => 'w' + w),
      logs: (p, ctx) => gameLogs(p, ctx.season),
      xLabel: g => '<b>W' + esc(g.week) + "<small> '" + String(g.season).slice(2) + '</small></b><span>' + logo('NFL', g.opponent, 'pc-xlogo') + esc(g.opponent || '') + '</span>',
      seasonLabel: ctx => String(ctx.season),
      second: { key: 'season', label: 'Season', options: ctx => [[String(ctx.season), String(ctx.season)], [String(ctx.season - 1), String(ctx.season - 1)]], test: (g, v) => String(g.season) === v }
    },
    NBA: {
      stats: NBA_STATS,
      keys: () => Object.keys(NBA_STATS),
      books: p => ({ PrizePicks: p.lines || {}, Underdog: p.ud_lines || {} }),
      pos: p => p.pos || '',
      support: () => NBA_SUPPORT,
      usage: () => NBA_USAGE,
      gameKey: g => g.g,
      outKeys: t => t.games || [],
      logs: (p, ctx) => (p.logs || []).map(g => ({ ...g, opponent: g.o, season: ctx.season })).sort((a, b) => String(b.d).localeCompare(String(a.d))),
      xLabel: g => '<b>' + esc(Number(g.d.slice(5, 7)) + '/' + Number(g.d.slice(8, 10))) + '</b><span>' + logo('NBA', g.o, 'pc-xlogo') + (g.h ? '' : '@') + esc(g.o || '') + '</span>',
      seasonLabel: ctx => String(ctx.season),
      second: { key: 'loc', label: 'Home/Away', options: () => [['home', 'Home'], ['away', 'Away']], test: (g, v) => (v === 'home') === !!g.h }
    }
  };
  let CUR = STATS;
  const partValue = (g, field) => field === 'fantasy' ? fantasy(g) : field === 'nbafantasy' ? nbaFantasy(g) : Number(g[field] || 0);
  const statValue = (g, key) => CUR[key].parts.reduce((sum, [f]) => sum + partValue(g, f), 0);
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
    const sp = SPORTS[ctx.sport] || SPORTS.NFL, STATS = sp.stats, p = ctx.player;
    CUR = STATS;
    const all = sp.logs(p, ctx);
    const keys = sp.keys(p);
    // Lines from each book. `lines` is the selected book's line for each market,
    // falling back to the other book when the selected one has none.
    const books = sp.books(p), BOOK_SHORT = { PrizePicks: 'PP', Underdog: 'UD' };
    let book = ctx.book && books[ctx.book] ? ctx.book : 'PrizePicks', lines = {};
    const otherBook = () => book === 'PrizePicks' ? 'Underdog' : 'PrizePicks';
    const setBook = b => { book = b; lines = { ...books[otherBook()], ...books[book] }; };
    const lineBook = m => books[book][m] != null ? book : books[otherBook()][m] != null ? otherBook() : null;
    setBook(book);
    const keyFromMarket = m => Object.keys(STATS).find(k => STATS[k].market === m || STATS[k].label === m);
    const firstWithLine = keys.find(k => lines[STATS[k].market] != null);
    const st = {
      key: (ctx.stat && (STATS[ctx.stat] ? ctx.stat : keyFromMarket(ctx.stat))) || firstWithLine || keys[0],
      range: 'l10', opp: 'ALL', second: 'ALL', line: null, without: null
    };
    const outList = (p.teammates_out || []).map(t => ({ ...t, keys: new Set(sp.outKeys(t)) })).filter(t => t.keys.size);
    const withoutTest = g => { if (!st.without) return true; const t = outList.find(x => x.id === st.without); return !!t && t.keys.has(sp.gameKey(g, ctx)); };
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
      return all.filter(g => (st.opp === 'ALL' || g.opponent === st.opp) && (st.second === 'ALL' || sp.second.test(g, st.second)) && withoutTest(g));
    }
    function rangeGames(range) {
      const base = pool();
      if (range === 'l5') return base.slice(0, 5);
      if (range === 'l10') return base.slice(0, 10);
      if (range === 'l15') return base.slice(0, 15);
      if (range === 'season') return all.filter(g => g.season === ctx.season && (st.opp === 'ALL' || g.opponent === st.opp) && withoutTest(g));
      if (range === 'h2h') return all.filter(g => g.opponent === ctx.opponent && withoutTest(g));
      return base;
    }

    const sport = SPORTS[ctx.sport] ? ctx.sport : 'NFL';
    function matchupHtml() {
      const m = String(ctx.matchup || p.team || '').match(/^(\S+) (vs|@) (\S+)$/);
      if (!m) return logo(sport, p.team) + esc(ctx.matchup || p.team);
      return '<span class="pc-team">' + logo(sport, m[1]) + esc(m[1]) + '</span> <span class="pc-vs">' + m[2] + '</span> <span class="pc-team">' + logo(sport, m[3]) + esc(m[3]) + '</span>';
    }
    // Opponent's run / pass defense for the selected tab. Rank 1 = fewest yards allowed.
    // What this defense allows to the player's position for the selected stat (NFL).
    const DVP_FIELD = { pass_yards: ['pass_yards', 'pass yds'], pass_tds: ['pass_tds', 'pass TDs'], rush_yards: ['rush_yards', 'rush yds'],
      rec_yards: ['rec_yards', 'rec yds'], receptions: ['receptions', 'catches'], rush_rec: ['rush_yards', 'rush yds'], tds: ['rush_tds', 'rush TDs'] };
    function dvpCell() {
      const f = DVP_FIELD[st.key], d = ctx.oppDvp && f && ctx.oppDvp[f[0]];
      if (!d || !d.rank) return '';
      const tone = d.rank <= 11 ? 'tough' : d.rank > 21 ? 'soft' : 'avg';
      const lg = ctx.dvpLeague && ctx.dvpLeague[f[0]];
      return '<div class="pc-def ' + tone + '"><span>vs ' + esc(p.position) + '</span><b>#' + d.rank + '<small> of 32</small></b>' +
        '<small>' + esc(d.pg) + ' ' + f[1] + '/g allowed' + (lg != null ? ' (avg ' + esc(lg) + ')' : '') + '</small></div>';
    }
    function wxCell() {
      const w = window.RalloRead && window.RalloRead.wxText(ctx.weather);
      return w ? '<div class="pc-def pc-wx ' + w.tone + '"><span>Weather</span><b>' + esc(w.big) + '</b><small>' + esc(w.small) + '</small></div>' : '';
    }
    // Rest before tonight for both teams (NBA): back-to-backs cost legs.
    function restCell() {
      const r = ctx.rest; if (!r || r.days == null) return '';
      const word = d => d == null ? '?' : d <= 0 ? 'B2B' : d + 'd rest';
      const tone = r.days <= 0 && !(r.oppDays <= 0) ? 'tough' : r.oppDays <= 0 && r.days > 0 ? 'soft' : 'avg';
      return '<div class="pc-def ' + tone + '"><span>Rest</span><b>' + esc(word(r.days)) + '</b><small>' + esc(r.team) + ' ' + esc(word(r.days)) + ' · ' + esc(r.opp) + ' ' + esc(word(r.oppDays)) + '</small></div>';
    }
    function defenseStrip() {
      const d = ctx.oppDef || {}, cfg = DEF[sport], game = gameCard() + dvpCell() + wxCell() + restCell();
      if (!cfg || !ctx.opponent) return game ? '<div class="pc-defs">' + game + '</div>' : '';
      const of = d.of || cfg.of;
      const cells = (cfg.focus[st.key] || cfg.fallback).map(kind => {
        const rank = d[kind], pg = d[kind + 'Pg'];
        if (!rank) return '';
        const tone = rank <= Math.round(of / 3) ? 'tough' : rank > of - Math.round(of / 3) ? 'soft' : 'avg';
        const word = tone === 'tough' ? 'Tough' : tone === 'soft' ? 'Weak' : 'Average';
        return '<div class="pc-def ' + tone + '"><span>' + esc(cfg.labels[kind]) + '</span>' +
          '<b>#' + rank + '<small> of ' + of + '</small></b><small>' + (pg != null ? pg + cfg.unit + ' · ' : '') + word + ' matchup</small></div>';
      }).join('');
      if (!cells) return game ? '<div class="pc-defs">' + game + '</div>' : '';
      return '<div class="pc-defs"><div class="pc-def-opp">' + logo(sport, ctx.opponent, 'pc-def-logo') + '<span>vs ' + esc(ctx.opponent) + '</span>' +
        (d.overall ? '<small>Points allowed #' + d.overall + '</small>' : '') + '</div>' + cells + game + '</div>';
    }

    // Rallo's lean for the posted line of the selected market and book.
    function ralloBox(meta, posted) {
      const b = lineBook(meta.market), x = b && p.rallo && p.rallo[b + '|' + meta.market];
      return x && posted != null && window.RalloRead ? window.RalloRead.box(x, posted) : '';
    }
    // PP / UD buttons when both books post this market (line shopping).
    function bookSwitch(market) {
      const pp = books.PrizePicks[market], ud = books.Underdog[market];
      if (pp == null || ud == null) return '';
      return '<div class="pc-books" role="group" aria-label="Sportsbook">' + [['PrizePicks', pp], ['Underdog', ud]].map(([b, v]) =>
        '<button data-book="' + b + '" class="' + (b === book ? 'on' : '') + '" title="' + b + ' line">' + BOOK_SHORT[b] + ' <b>' + esc(v) + '</b></button>').join('') + '</div>';
    }

    // Game total (over/under), spread and both teams' pace.
    function gameCard() {
      const g = ctx.game; if (!g || (g.total == null && !g.teamPace)) return '';
      const of = g.paceOf || (sport === 'NBA' ? 30 : 32);
      const paceTxt = (abbr, rank) => rank ? '<span>' + logo(sport, abbr, 'pc-mini-logo') + esc(abbr) + ' #' + rank + '</span>' : '';
      const fast = [g.teamPace, g.oppPace].filter(Boolean);
      const tone = g.total == null ? 'avg' : fast.length && fast.every(r => r <= of / 3) ? 'soft' : fast.length && fast.every(r => r > of * 2 / 3) ? 'tough' : 'avg';
      return '<div class="pc-def pc-game ' + tone + '"><span>Game</span><b>' + (g.total != null ? 'O/U ' + esc(g.total) : '—') + '</b>' +
        '<small>' + (g.spread ? esc(g.spread) + ' · ' : '') + (fast.length ? 'Pace ' + paceTxt(p.team, g.teamPace) + ' ' + paceTxt(ctx.opponent, g.oppPace) + ' of ' + of : '') + '</small></div>';
    }
    // Opening line vs now for the selected book.
    function moveHtml(market) {
      const b = lineBook(market); if (!b) return '';
      const pts = (p.line_moves || {})[b + '|' + market];
      if (!pts || pts.length < 2) return '';
      const open = Number(pts[0][1]), now = Number(pts[pts.length - 1][1]), diff = Math.round((now - open) * 10) / 10;
      if (!diff) return '';
      const when = new Date(pts[pts.length - 1][0]).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      return ' <span class="pc-move ' + (diff > 0 ? 'up' : 'down') + '" title="Moved at ' + esc(when) + '">' + (diff > 0 ? '▲' : '▼') + Math.abs(diff) + ' from ' + esc(open) + '</span>';
    }
    // Usage: last 5 vs season average, with an arrow when it moved 10%+.
    function usageHtml() {
      const season = all.filter(g => String(g.season) === String(ctx.season));
      if (!season.length) return '';
      const avg = (list, f) => { const v = list.map(g => g[f]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + Number(b), 0) / v.length : null; };
      const cells = sp.usage(p).map(([f, label, pct]) => {
        const l5 = avg(season.slice(0, 5), f), full = avg(season, f);
        if (l5 == null) return '';
        const ch = full ? (l5 - full) / full : 0, dir = ch >= .1 ? 'up' : ch <= -.1 ? 'down' : '';
        const fmtv = v => v == null ? '—' : round1(v) + (pct ? '%' : '');
        return '<div class="' + dir + '"><span>' + esc(label) + '</span><b>' + fmtv(l5) + (dir ? '<i>' + (dir === 'up' ? '▲' : '▼') + '</i>' : '') + '</b><small>Season ' + fmtv(full) + '</small></div>';
      }).join('');
      return cells ? '<div class="pc-support pc-usage"><h5>Usage trend <small>last 5 games vs season</small></h5><div class="pc-support-row">' + cells + '</div></div>' : '';
    }
    // Injury boost: this stat with vs without each injured key teammate.
    function boostHtml() {
      if (!outList.length) return '';
      const season = all.filter(g => sp.gameKey(g, ctx) != null);
      const rows = outList.slice(0, 3).map(t => {
        const wo = season.filter(g => t.keys.has(sp.gameKey(g, ctx))), w = season.filter(g => !t.keys.has(sp.gameKey(g, ctx)));
        if (!wo.length) return '';
        const sWo = summary(wo.map(g => statValue(g, st.key)), st.line), sW = summary(w.map(g => statValue(g, st.key)), st.line);
        const diff = sW ? sWo.avg - sW.avg : null, tone = diff == null ? '' : diff > 0 ? 'up' : diff < 0 ? 'down' : '';
        return '<div class="pc-boost-row"><div><b>Without ' + esc(t.name) + '</b> <span class="pc-boost-status">' + esc(t.status || 'Out') + '</span>' +
          '<small>' + wo.length + ' game' + (wo.length > 1 ? 's' : '') + ': avg <b>' + round1(sWo.avg) + '</b>, over ' + st.line + ' in ' + sWo.pct + '%' +
          (sW ? ' · with him: avg ' + round1(sW.avg) + ' (' + sW.n + 'g)' : '') + '</small></div>' +
          (diff != null ? '<em class="' + tone + '">' + (diff > 0 ? '+' : '') + round1(diff) + '</em>' : '') +
          '<button data-without="' + esc(t.id) + '" class="' + (st.without === t.id ? 'on' : '') + '">' + (st.without === t.id ? 'Show all games' : 'Show these games') + '</button></div>';
      }).join('');
      return rows ? '<div class="pc-boost"><h5>Injury boost <small>teammates out for this game</small></h5>' + rows + '</div>' : '';
    }

    function draw() {
      CUR = STATS;
      const meta = STATS[st.key], posted = lines[meta.market];
      const tiles = [['l5', 'L5'], ['l10', 'L10'], ['l15', 'L15'], ['season', sp.seasonLabel(ctx)], ['h2h', 'H2H']].map(([k, label]) => {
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
      const xLabels = games.map(g => '<div class="pc-col">' + sp.xLabel(g) + '</div>').join('');
      const chart = games.length
        ? '<div class="pc-plot"><div class="pc-guide" style="bottom:' + (st.line / max * 100).toFixed(1) + '%"><span>' + st.line + '</span></div><div class="pc-row">' + bars + '</div></div><div class="pc-row pc-x">' + xLabels + '</div>'
        : '<div class="pc-none">No games match these filters.</div>';

      const support = sp.support(p).map(([f, label]) => {
        const vals = games.map(g => Number(g[f] || 0));
        return '<div><span>' + esc(label) + '</span><b>' + (vals.length ? round1(vals.reduce((a, b) => a + b, 0) / vals.length) : '—') + '</b></div>';
      }).join('');

      const opps = [...new Set(all.map(g => g.opponent).filter(Boolean))].sort();
      host.innerHTML =
        '<div class="pc-wrap">' +
          '<div class="pc-head">' +
            '<span class="pc-face">' + (p.headshot ? '<img src="' + esc(p.headshot) + '" alt="" onerror="this.remove()">' : '') + '<b>' + esc((p.name || '').split(' ').map(s => s[0]).join('').slice(0, 2)) + '</b></span>' +
            '<div><h3>' + esc(p.name) + ' <small>' + esc(sp.pos(p)) + '</small></h3><p class="pc-matchup">' + matchupHtml() +
            (ctx.note ? ' · ' + esc(ctx.note) : '') +
            (ctx.gameDate ? ' · ' + esc(new Date(ctx.gameDate).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : '') + '</p></div>' +
          '</div>' +
          '<div class="pc-tabs">' + keys.map(k => '<button data-stat="' + k + '"' + (k === st.key ? ' class="on"' : '') + '>' + esc(STATS[k].tab) +
            (lines[STATS[k].market] != null ? '<span>' + esc(lines[STATS[k].market]) + '</span>' : '') + '</button>').join('') + '</div>' +
          '<div class="pc-title"><h4>' + esc(meta.label) + '</h4><span class="pc-src">' + (posted != null ? esc(lineBook(meta.market)) + ' line ' + esc(posted) + moveHtml(meta.market) : st.key === 'tds' ? 'Over 0.5 = scored at least one TD' : 'No posted line · using L10 average') + '</span></div>' + ralloBox(meta, posted) + defenseStrip() + boostHtml() +
          '<div class="pc-controls">' +
            '<div class="pc-line"><button data-step="-1" aria-label="Lower line">−</button><input id="pcLine" inputmode="decimal" value="' + st.line + '" aria-label="Line"><button data-step="1" aria-label="Raise line">+</button></div>' +
            bookSwitch(meta.market) +
            (posted != null && posted !== st.line ? '<button class="pc-reset" data-reset="1">Reset to ' + esc(posted) + '</button>' : '') +
            '<label><span>Opponent</span><select data-filter="opp"><option value="ALL">All</option>' + opps.map(o => '<option' + (o === st.opp ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select></label>' +
            '<label><span>' + esc(sp.second.label) + '</span><select data-filter="second"><option value="ALL">All</option>' + sp.second.options(ctx).map(([v, label]) => '<option value="' + esc(v) + '"' + (v === st.second ? ' selected' : '') + '>' + esc(label) + '</option>').join('') + '</select></label>' +
          '</div>' +
          '<div class="pc-tiles">' + tiles + '</div>' +
          '<div class="pc-chart">' + chart + '</div>' +
          usageHtml() +
          '<div class="pc-support"><h5>Supporting stats <small>average over the games shown</small></h5><div class="pc-support-row">' + support + '</div></div>' +
        '</div>';
    }

    host.onclick = e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.stat) { st.key = t.dataset.stat; st.line = defaultLine(st.key); }
      else if (t.dataset.without != null) { st.without = st.without === t.dataset.without ? null : t.dataset.without; }
      else if (t.dataset.book) { setBook(t.dataset.book); st.line = defaultLine(st.key); }
      else if (t.dataset.range) st.range = t.dataset.range;
      else if (t.dataset.step) { const step = SMALL_STEP.has(st.key) ? .5 : 1; st.line = Math.max(0, round1(st.line + Number(t.dataset.step) * step)); }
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

  window.RalloPlayerChart = { render, gameLogs, statValue, STATS, NBA_STATS, nbaFantasy };
})();
