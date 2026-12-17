/* RalloPicks UFC Fight Lab: winner picks from a stats-only model, compared
   with the betting odds so value underdogs stand out. Data: data/ufc.json
   (scripts/update_ufc.py). Replaces the old static UFC board. */
(function () {
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
  const odds = v => v == null ? '—' : (v > 0 ? '+' : '') + Math.round(v);
  const initials = n => esc((n || '').split(' ').map(s => s[0]).join('').slice(0, 2));
  let data = null, filter = 'all';
  const open = new Set();

  const TAGS = {
    value_underdog: ['🐶 Upset pick', 'dog', 'The research is strong enough to pick the underdog even after weighing the odds.'],
    value_favorite: ['✓ Research agrees', 'fav', 'The fighter research backs the favorite even more than the odds do.'],
    fade_risk: ['⚠ Upset risk', 'risk', 'The favorite is the pick, but the research likes the underdog more than the price says.'],
    limited_data: ['📉 Limited UFC data', 'thin', 'One fighter has under 10 minutes of recent UFC fight time, so the model leans on averages. No value call.']
  };

  // KO/TKO -> KO, Submission -> SUB, any decision -> DEC
  const shortMethod = m => !m ? '' : /ko/i.test(m) ? 'KO' : /sub/i.test(m) ? 'SUB' : /dec|unanim|split|major/i.test(m) ? 'DEC' : m.split(' ')[0].slice(0, 4).toUpperCase();
  function ageOn(dob, day) {
    if (!dob) return null;
    return Math.floor((Date.parse(day) - Date.parse(dob)) / (365.25 * 864e5));
  }
  const fmtHeight = h => h ? Math.floor(h / 12) + "' " + Math.round(h % 12) + '"' : '—';

  // ---------- my picks (saved on this device, shared list with NFL/NBA) ----------
  const PICKS_KEY = 'rallopicks_pick_builder_v1';
  const getPicks = () => { try { return JSON.parse(localStorage.getItem(PICKS_KEY) || '[]'); } catch (e) { return []; } };
  const setPicks = l => localStorage.setItem(PICKS_KEY, JSON.stringify(l));
  function savePick(comp, side) {
    const f = (data.fights || []).find(x => x.comp === comp); if (!f) return;
    const list = getPicks(), key = 'UFC|' + comp, i = list.findIndex(p => p.key === key);
    const name = f[side].name;
    if (i >= 0 && list[i].name === name) list.splice(i, 1);
    else {
      const pick = { key, gid: data.event.id, sport: 'UFC', side, name, matchup: f.red.name + ' vs ' + f.blue.name, line: f[side].odds, event: data.event.name, gameDate: data.event.date };
      if (i >= 0) list[i] = pick; else list.push(pick);
    }
    setPicks(list); render();
  }
  function winnerOf(comp) {
    const now = (data.results || {})[comp];
    if (now) return now;
    for (const ev of data.recent_results || []) { const f = (ev.fights || []).find(x => x.comp === comp); if (f && f.winner) return f.winner; }
    return null;
  }
  function myPicksHtml() {
    const mine = getPicks().filter(p => p.sport === 'UFC');
    if (!mine.length) return '';
    const graded = mine.map(p => { const w = winnerOf(p.key.slice(4)); return { ...p, res: !w ? null : ['draw', 'nc'].includes(w) ? 'push' : w === p.name ? 'win' : 'loss' }; });
    const w = graded.filter(p => p.res === 'win').length, l = graded.filter(p => p.res === 'loss').length;
    return '<section class="ufl-mine"><h3>⭐ My picks' + (w + l ? ' <small>' + w + '-' + l + '</small>' : '') + '</h3><div>' +
      graded.map(p => '<span class="ufl-minepick ' + (p.res || '') + '">' + (p.res === 'win' ? '✓ ' : p.res === 'loss' ? '✗ ' : '') + esc(p.name) +
        (p.line != null ? ' <small>' + odds(p.line) + '</small>' : '') + '<button data-ufc-unsave="' + esc(p.key) + '" aria-label="Remove">✕</button></span>').join('') +
      '</div></section>';
  }

  function fighterRow(f, side, fight) {
    const isPick = fight.pick === side, isDog = fight.underdog === side;
    const rec = f.record ? f.record.w + '-' + f.record.l + (f.record.d ? '-' + f.record.d : '') : '';
    const st = f.streak > 1 ? '<span class="ufl-streak w">W' + f.streak + '</span>' : f.streak < -1 ? '<span class="ufl-streak l">L' + -f.streak + '</span>' : '';
    return '<div class="ufl-fighter' + (isPick ? ' pick' : '') + '">' +
      '<span class="rpp-face">' + (f.headshot ? '<img src="' + esc(f.headshot) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<b>' + initials(f.name) + '</b></span>' +
      '<div class="ufl-name"><b>' + esc(f.name) + (isPick ? ' <i class="ufl-pickmark">PICK</i>' : '') + '</b>' +
        '<small>' + esc(rec) + ' ' + st + (isDog ? ' <span class="ufl-dog">underdog</span>' : '') +
        (f.sample_minutes != null && f.sample_minutes < 15 ? ' <span class="ufl-thin" title="Under 15 minutes of recent UFC fight time, so stats are blended toward UFC averages">small sample</span>' : '') + '</small></div>' +
      '<div class="ufl-num"><span>Odds</span><b>' + odds(f.odds) + '</b><small>' + pct(f.market_prob) + '</small>' +
        (f.odds_open != null && f.odds != null && Math.round(f.odds_open) !== Math.round(f.odds) ? '<small class="ufl-open" title="Opening line">opened ' + odds(f.odds_open) + '</small>' : '') + '</div>' +
      '<div class="ufl-num ufl-model"><span>Rallo</span><b>' + pct(f.model_prob) + '</b></div>' +
    '</div>';
  }

  // Judges' scorecards from recent decisions, e.g. "W vs Smith · Split · 29-28, 28-29, 29-28".
  function cards(f) {
    const list = (f.last5 || []).filter(h => h.cards?.length);
    if (!list.length) return '';
    return '<span>Judges’ cards</span>' + list.map(h => '<p class="' + esc(h.result) + '"><b>' + esc((h.result || '?')[0].toUpperCase()) + '</b> vs ' + esc(h.opponent) +
      ' · ' + esc(/split/i.test(h.method) ? 'Split' : /major/i.test(h.method) ? 'Majority' : 'Unanimous') + '<small>' + h.cards.map(esc).join(' · ') + '</small></p>').join('');
  }
  // Flags the stats don't show: late changes, catchweights, layoffs, division moves, close decisions.
  const NOTE_ICON = { late: '⚠️', catchweight: '⚖️', layoff: '⏳', turnaround: '⚡', division: '↕️', close: '🎯' };
  function notesHtml(f) {
    const items = [...(f.notes || []).map(n => [n, '']), ...['red', 'blue'].flatMap(side => (f[side].notes || []).map(n => [n, f[side].name.split(' ').slice(-1)[0] + ': ']))];
    if (!items.length) return '';
    return '<div class="ufl-notes">' + items.map(([n, who]) => '<span class="ufl-note ' + esc(n.kind) + '">' + (NOTE_ICON[n.kind] || '•') + ' ' + esc(who + n.text) + '</span>').join('') + '</div>';
  }

  function tape(fight) {
    const r = fight.red, b = fight.blue, day = data.event.date;
    const rows = [
      ['Strikes landed / min', r.slpm, b.slpm, 1, v => v?.toFixed(2)],
      ['Strike accuracy', r.str_acc, b.str_acc, 1, pct],
      ['Strikes absorbed / min', r.sapm, b.sapm, -1, v => v?.toFixed(2)],
      ['Strike defense', r.str_def, b.str_def, 1, pct],
      ['Takedowns / 15 min', r.td_avg, b.td_avg, 1, v => v?.toFixed(2)],
      ['Takedown accuracy', r.td_acc, b.td_acc, 1, pct],
      ['Takedown defense', r.td_def, b.td_def, 1, pct],
      ['Submission attempts / 15', r.sub_avg, b.sub_avg, 1, v => v?.toFixed(1)],
      ['Reach', r.reach, b.reach, 1, v => v ? v + '"' : '—'],
      ['Height', r.height, b.height, 0, fmtHeight],
      ['Age', ageOn(r.dob, day), ageOn(b.dob, day), -1, v => v ?? '—'],
      ['Stance', r.stance, b.stance, 0, v => v || '—']
    ].map(([label, x, y, better, f]) => {
      const win = better && x != null && y != null && x !== y ? ((x - y) * better > 0 ? 'r' : 'b') : '';
      return '<tr><td class="' + (win === 'r' ? 'up' : '') + '">' + esc(f(x) ?? '—') + '</td><th>' + esc(label) + '</th><td class="' + (win === 'b' ? 'up' : '') + '">' + esc(f(y) ?? '—') + '</td></tr>';
    }).join('');
    const last = f => (f.last5 || []).map(h => '<i class="ufl-res ' + esc(h.result) + '" title="' + esc((h.result || '').toUpperCase() + ' vs ' + h.opponent + ' · ' + h.method + (h.cards?.length ? ' (' + h.cards.join(', ') + ')' : '') + ' · R' + h.round + ' · ' + (h.date || '') + (h.wc ? ' · ' + h.wc : '')) + '">' +
      esc((h.result || '?')[0].toUpperCase()) + '<small>' + esc(shortMethod(h.method)) + '</small></i>').join('') || '<small>No UFC history</small>';
    return '<div class="ufl-tape"><table><thead><tr><th>' + esc(r.name) + '</th><th></th><th>' + esc(b.name) + '</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="ufl-last"><div><span>Last 5</span>' + last(r) + '</div><div><span>Last 5</span>' + last(b) + '</div></div>' +
      '<div class="ufl-last ufl-cards"><div>' + cards(r) + '</div><div>' + cards(b) + '</div></div></div>';
  }

  function fightHtml(f) {
    const tag = TAGS[f.tag], pickF = f[f.pick];
    const edge = f.edge == null ? '' : '<span class="ufl-edge ' + (f.edge >= 0 ? 'up' : 'down') + '" title="Research-only win % minus the odds">Research ' + (f.edge >= 0 ? '+' : '') + Math.round(f.edge * 100) + ' pts vs odds</span>';
    const split = f.research == null ? '' : '<p class="ufl-split">Rallo ' + pct(f.confidence) + ' · Research alone ' + pct(f.research) + (f.market != null ? ' · Odds ' + pct(f.market) : '') + '</p>';
    const conf = f.confidence >= 0.65 ? 'Strong' : f.confidence >= 0.56 ? 'Lean' : 'Toss-up';
    const isOpen = open.has(f.order), winner = (data.results || {})[f.comp];
    const result = !winner ? '' : ['draw', 'nc'].includes(winner) ? '<b class="ufl-result">' + esc(winner.toUpperCase()) + '</b>'
      : '<b class="ufl-result ' + (winner === pickF.name ? 'hit' : 'miss') + '">' + (winner === pickF.name ? '✓ ' : '✗ ') + esc(winner) + ' won</b>';
    return '<article class="ufl-fight' + (f.tag === 'value_underdog' ? ' is-dog' : '') + '">' +
      '<div class="ufl-meta"><span>' + (f.order === 1 ? 'Main event' : esc(f.segment)) + ' · ' + esc(f.weight_class || '') + (f.five_rounds ? ' · 5 rds' : '') + '</span>' +
        (result || (tag ? '<b class="ufl-tag ' + tag[1] + '" title="' + esc(tag[2]) + '">' + tag[0] + '</b>' : '')) + '</div>' +
      fighterRow(f.red, 'red', f) + fighterRow(f.blue, 'blue', f) +
      '<div class="ufl-bar" title="Rallo model win chance"><i style="width:' + Math.round(f.red.model_prob * 100) + '%"></i>' +
        (f.red.market_prob != null ? '<u style="left:' + Math.round(f.red.market_prob * 100) + '%" title="Odds: ' + pct(f.red.market_prob) + '"></u>' : '') + '</div>' +
      '<div class="ufl-pick"><span>WHO WINS</span><b>' + esc(pickF.name) + '</b><em>' + pct(f.confidence) + ' · ' + conf + '</em>' + edge + '</div>' + split +
      (f.reasons?.length ? '<ul class="ufl-why">' + f.reasons.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul>' : '') +
      (f.risk ? '<p class="ufl-risk"><b>Risk:</b> ' + esc(f.risk) + '</p>' : '') +
      notesHtml(f) +
      methodHtml(f) +
      saveRow(f) +
      '<button class="ufl-more" data-tape="' + f.order + '">' + (isOpen ? 'Hide tale of the tape ▲' : 'Tale of the tape ▼') + '</button>' +
      (isOpen ? tape(f) : '') +
    '</article>';
  }

  function saveRow(f) {
    const saved = getPicks().find(p => p.key === 'UFC|' + f.comp);
    return '<div class="ufl-save"><span>My pick</span>' + ['red', 'blue'].map(side => '<button data-ufc-save="' + esc(f.comp) + '" data-side="' + side + '" class="' + (saved && saved.name === f[side].name ? 'on' : '') + '">' +
      (saved && saved.name === f[side].name ? '⭐ ' : '☆ ') + esc(f[side].name.split(' ').slice(-1)[0]) + '</button>').join('') + '</div>';
  }

  // Method of victory: six outcomes (each fighter by KO/TKO, submission or decision).
  const METHOD_LABEL = { KO: 'KO/TKO', SUB: 'Submission', DEC: 'Decision' };
  function methodHtml(f) {
    if (!f.methods?.length) return '';
    const mp = f.method_pick, mv = f.method_value;
    const cell = (side, m) => {
      const o = f.methods.find(x => x.side === side && x.method === m); if (!o) return '<td>—</td>';
      const isPick = mp && mp.side === side && mp.method === m, isValue = mv && mv.side === side && mv.method === m;
      return '<td class="' + (isPick ? 'pick ' : '') + (isValue ? 'value' : '') + '" title="Rallo ' + pct(o.prob) + (o.market != null ? ' · odds ' + pct(o.market) : '') + '">' +
        '<b>' + pct(o.prob) + '</b><small>' + (o.odds != null ? odds(o.odds) : '—') + '</small></td>';
    };
    const row = side => '<tr><th>' + esc(f[side].name.split(' ').slice(-1)[0]) + '</th>' + ['KO', 'SUB', 'DEC'].map(m => cell(side, m)).join('') + '</tr>';
    return '<div class="ufl-method">' +
      '<div class="ufl-method-head"><span>METHOD PICK</span><b>' + esc(mp.name) + ' by ' + METHOD_LABEL[mp.method] + '</b><em>' + pct(mp.prob) + '</em>' +
        '<small>Goes the distance: ' + pct(f.distance) + '</small></div>' +
      '<table><thead><tr><th></th><th>KO/TKO</th><th>Sub</th><th>Decision</th></tr></thead><tbody>' + row('red') + row('blue') + '</tbody></table>' +
      (mv ? '<p class="ufl-mvalue">💎 Method value: <b>' + esc(mv.name) + ' by ' + METHOD_LABEL[mv.method] + '</b>' + (mv.odds != null ? ' at ' + odds(mv.odds) : '') +
        ' · Rallo ' + pct(mv.prob) + ' vs odds ' + pct(mv.market) + '</p>' : '') +
    '</div>';
  }

  function recordHtml() {
    const r = data.record || {}, cell = (label, x, hint) => {
      const n = x ? x.wins + x.losses : 0;
      return '<div title="' + esc(hint) + '"><span>' + label + '</span><b>' + (n ? x.wins + '-' + x.losses : '—') + '</b><small>' + (n ? Math.round(x.wins / n * 100) + '% hit' : 'starts after this card') + '</small></div>';
    };
    return '<div class="ufl-record">' +
      cell('Who wins (new)', r.blended, 'Research + odds picks, from this card on.') +
      cell('Research only', r.research_only, 'Same fights, picking with fighter stats alone.') +
      cell('Old stats-only', r.all, 'Earlier picks made from fighter stats only.') +
      cell('Upset picks', r.value_underdogs, 'Underdogs Rallo picked to win.') +
      cell('Strong picks (65%+)', r.strong, 'Model picks at 65% or higher.') +
      cell('Odds favorites', r.market_favorites, 'How the betting favorite did in the same fights, for comparison.') +
      cell('Method picks', r.methods, 'Right fighter and right method (KO/TKO, submission or decision).') +
      cell('Method value', r.method_values, 'Method bets the model rated higher than the odds.') + '</div>';
  }

  function resultsHtml() {
    const ev = (data.recent_results || [])[0]; if (!ev) return '';
    const rows = ev.fights.filter(f => f.winner).map(f => {
      const hit = f.pick === f.winner, push = ['draw', 'nc'].includes(f.winner);
      return '<li class="' + (push ? '' : hit ? 'hit' : 'miss') + '"><b>' + (push ? '–' : hit ? '✓' : '✗') + '</b> ' + esc(f.red) + ' vs ' + esc(f.blue) +
        '<small>Pick: ' + esc(f.pick) + (f.tag === 'value_underdog' ? ' 🐶' : '') + ' · Winner: ' + esc(push ? f.winner.toUpperCase() : f.winner) + (f.method ? ' by ' + METHOD_LABEL[f.method] : '') +
        (f.method_pick ? ' · Method pick: ' + esc(f.method_pick.name) + ' by ' + METHOD_LABEL[f.method_pick.method] + (f.method && f.method_pick.name === f.winner && f.method_pick.method === f.method ? ' ✓' : '') : '') + '</small></li>';
    }).join('');
    return '<section class="ufl-results"><h3>Last card: ' + esc(ev.name) + '</h3><ul>' + rows + '</ul></section>';
  }

  function render() {
    const host = document.getElementById('uflRoot'); if (!host) return;
    if (!data) { host.innerHTML = '<div class="rpp-empty">Loading the next UFC card…</div>'; return; }
    const fights = data.fights || [];
    if (!data.event) {
      host.innerHTML = '<section class="ufl-hero"><small>🥊 UFC FIGHT LAB</small><h2>No UFC card this week</h2><p>The next card shows up here as soon as ESPN posts it. Last card’s results and Rallo’s record are below.</p></section>' +
        recordHtml() + resultsHtml();
      return;
    }
    const dogs = fights.filter(f => f.tag === 'value_underdog' || f.tag === 'fade_risk').length;
    const mvals = fights.filter(f => f.method_value).length;
    const list = fights.filter(f => filter === 'all' || (filter === 'dogs' && (f.tag === 'value_underdog' || f.tag === 'fade_risk')) || (filter === 'method' && f.method_value) || (filter === 'main' && f.order <= 5) || (filter === 'prelims' && f.order > 5));
    const when = new Date(data.event.date.length > 10 ? data.event.date : data.event.date + 'T12:00:00');
    const day = when.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + (data.event.date.length > 10 ? ' · ' + when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
    const mins = Math.round((Date.now() - Date.parse(data.updated_at)) / 60000);
    host.innerHTML =
      '<section class="ufl-hero"><small>🥊 UFC FIGHT LAB</small><h2>' + esc(data.event.name) + '</h2>' +
        '<p>' + esc(day) + (data.event.location ? ' · ' + esc(data.event.location) : '') + ' · ' + fights.length + ' fights' +
        (Number.isFinite(mins) ? ' · Updated ' + (mins < 60 ? mins + ' min' : Math.round(mins / 60) + ' hr') + ' ago' : '') + '</p>' +
        '<p class="ufl-how"><b>Who wins</b> = research + odds. Rallo studies each fight (striking and takedowns against this opponent, recent form, KO losses, reach, age, experience, cardio) and moves the betting odds toward what the research says. It doesn’t just take the favorite: when the research is strong enough it picks the underdog (<b class="ufl-tag dog">🐶 Upset pick</b>), and when it likes the dog but not enough, it warns you (<b class="ufl-tag risk">⚠ Upset risk</b>). Why both? On the first 2 cards, stats alone went 7/14 and the favorite went 9/14, so the odds carry real info too.</p></section>' +
      recordHtml() + myPicksHtml() +
      '<div class="ufl-filters">' + [['all', 'All fights'], ['dogs', '🐶 Upset watch (' + dogs + ')'], ['method', '💎 Method value (' + mvals + ')'], ['main', 'Main card'], ['prelims', 'Prelims']].map(([k, l]) =>
        '<button data-ufl-filter="' + k + '" class="' + (filter === k ? 'on' : '') + '">' + l + '</button>').join('') + '</div>' +
      (!data.odds_source ? '<p class="ufl-note">Odds aren’t posted for this card yet, so picks show without the odds comparison.</p>' : '') +
      '<div class="ufl-grid">' + (list.length ? list.map(fightHtml).join('') : '<div class="rpp-empty">No fights match this filter.</div>') + '</div>' +
      resultsHtml() +
      (data.next_events?.length ? '<p class="ufl-note">Next up: ' + data.next_events.map(e => esc(e.name) + ' (' + esc(new Date(e.date + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })) + ')').join(' · ') + '</p>' : '') +
      '<p class="rpp-foot">Rallo win % = the odds moved toward Rallo’s fighter research (research alone is shown under each pick). Odds show the consensus moneyline' + (data.odds_source ? ' (' + esc(data.odds_source) + ')' : '') + ' with the vig removed. Research only, not betting advice.</p>';
  }

  function mount() {
    const board = document.querySelector('#ufcResearchLayout .board');
    if (!board || document.getElementById('uflRoot')) return;
    board.innerHTML = '<div id="uflRoot"></div>';
    board.addEventListener('click', e => {
      const fb = e.target.closest('[data-ufl-filter]'); if (fb) { filter = fb.dataset.uflFilter; return render(); }
      const sv = e.target.closest('[data-ufc-save]'); if (sv) return savePick(sv.dataset.ufcSave, sv.dataset.side);
      const us = e.target.closest('[data-ufc-unsave]'); if (us) { setPicks(getPicks().filter(p => p.key !== us.dataset.ufcUnsave)); return render(); }
      const tb = e.target.closest('[data-tape]'); if (tb) { const n = Number(tb.dataset.tape); open.has(n) ? open.delete(n) : open.add(n); render(); }
    });
    render();
    fetch('data/ufc.json?d=' + Date.now(), { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(d => { data = d; render(); })
      .catch(() => { const host = document.getElementById('uflRoot'); if (host) host.innerHTML = '<div class="rpp-empty">The UFC card isn’t available right now. Check back soon.</div>'; });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  window.RalloUfc = { render: () => render() };
})();
