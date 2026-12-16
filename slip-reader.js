/* RalloPicks slip reader: upload a screenshot of a PrizePicks or Underdog slip,
   read it in the browser (Tesseract.js, nothing is uploaded), match each pick to
   tonight's board and show Rallo's take. NFL and NBA register their rows here. */
(function () {
  'use strict';
  const TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RR = () => window.RalloRead;
  const sports = {};   // sport -> { rows: () => [...], add: picks => void }
  let found = [];      // last read: [{ sport, row, side }]

  // ---------- parsing (pure, so it can be tested without OCR) ----------
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '').replace(/[^a-z0-9.+\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const SUFFIX = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);
  // Words a slip uses for each stat (both books), matched against the row's stat name.
  const STAT_WORDS = {
    'Points': ['points', 'pts'], 'Rebounds': ['rebounds', 'rebs', 'reb'], 'Assists': ['assists', 'asts', 'ast'],
    'Pts+Rebs+Asts': ['pts+rebs+asts', 'pra', 'pts rebs asts', 'points + rebounds + assists'],
    'Pts+Rebs': ['pts+rebs', 'points + rebounds'], 'Pts+Asts': ['pts+asts', 'points + assists'], 'Rebs+Asts': ['rebs+asts', 'rebounds + assists'],
    '3-PT Made': ['3-pt', '3pt', '3-pointers', 'three', 'threes', '3pm'], 'Steals': ['steals', 'stl'], 'Blocks': ['blocks', 'blk', 'blocked'],
    'Blks+Stls': ['blks+stls', 'blocks + steals'], 'Turnovers': ['turnovers', 'tov'], 'Fantasy Score': ['fantasy'],
    'Pass Yards': ['pass yards', 'passing yards', 'pass yds'], 'Pass TDs': ['pass tds', 'passing tds', 'passing touchdowns'],
    'Pass Attempts': ['pass attempts', 'passing attempts'], 'Rush Yards': ['rush yards', 'rushing yards', 'rush yds'],
    'Receiving Yards': ['receiving yards', 'rec yards', 'rec yds'], 'Receptions': ['receptions'],
    'Rush + Rec Yards': ['rush + rec', 'rush+rec', 'rushing + receiving'], 'Rush TDs': ['rush tds', 'rushing tds'], 'Anytime TD': ['touchdown', 'anytime td'],
  };
  const statScore = (stat, ctx) => {
    const words = STAT_WORDS[stat] || [norm(stat)];
    return Math.max(0, ...words.map(w => ctx.includes(w) ? w.length : 0));
  };
  const nameKey = name => {
    const t = norm(name).replace(/\./g, '').split(' ').filter(x => x && !SUFFIX.has(x));
    return { first: t[0] || '', last: t[t.length - 1] || '' };
  };
  const hasWord = (line, w) => new RegExp('(^|[^a-z])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z]|$)').test(line);

  // rowsBySport: { NFL: rows, NBA: rows }. Returns [{ sport, row, side, options }].
  function parse(text, rowsBySport) {
    const lines = String(text || '').split(/\n+/).map(norm).filter(Boolean);
    const all = norm(text);
    const book = /underdog|higher|lower/.test(all) ? 'Underdog' : /prizepicks|\bmore\b|\bless\b/.test(all) ? 'PrizePicks' : null;
    // 1) Find each player's name line.
    const players = new Map();
    Object.entries(rowsBySport).forEach(([sport, rows]) => (rows || []).forEach(r => {
      const k = sport + '|' + r.id;
      if (!players.has(k)) players.set(k, { sport, name: r.name, rows: [] });
      players.get(k).rows.push(r);
    }));
    const hits = [];
    players.forEach(p => {
      const { first, last } = nameKey(p.name);
      if (last.length < 3) return;
      lines.forEach((line, i) => {
        if (!hasWord(line.replace(/\./g, ''), last)) return;
        const near = [lines[i - 1] || '', line, lines[i + 1] || ''].join(' ').replace(/\./g, '');
        const firstOk = first && (hasWord(near, first) || hasWord(line, first[0]));
        if (firstOk) hits.push({ i, p });
      });
    });
    // Keep the best player per line (longest name wins: "Jalen Williams" vs "Williams").
    hits.sort((a, b) => a.i - b.i || b.p.name.length - a.p.name.length);
    const byLine = [];
    hits.forEach(h => { if (!byLine.some(x => x.i === h.i)) byLine.push(h); });
    // 2) Read each pick from its name line up to the next player's name line.
    const out = [];
    byLine.forEach((h, n) => {
      const end = n + 1 < byLine.length ? byLine[n + 1].i : Math.min(lines.length, h.i + 6);
      // From this player's name to the next one: the line above belongs to the previous pick.
      const ctxLines = lines.slice(h.i, Math.max(end, h.i + 1));
      const ctx = ctxLines.join(' ');
      const nums = (ctx.match(/\d+(?:\.\d)?/g) || []).map(Number);
      let options = h.p.rows.filter(r => nums.includes(Number(r.line)));
      if (!options.length) return;
      options.sort((a, b) => statScore(b.stat, ctx) - statScore(a.stat, ctx) || (b.book === book) - (a.book === book));
      const best = options[0];
      const sameStat = options.filter(r => r.stat === best.stat && Number(r.line) === Number(best.line));
      const row = sameStat.find(r => r.book === book) || best;
      const side = /\b(more|higher|over)\b/.test(ctx) && !/\b(less|lower|under)\b/.test(ctx) ? 'over'
        : /\b(less|lower|under)\b/.test(ctx) && !/\b(more|higher|over)\b/.test(ctx) ? 'under' : null;
      if (!out.some(o => o.row.key === row.key && o.sport === h.p.sport)) out.push({ sport: h.p.sport, row, side });
    });
    return out;
  }

  // ---------- OCR ----------
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = TESSERACT; s.async = true;
      s.onload = () => res(window.Tesseract); s.onerror = () => rej(new Error('Could not load the text reader. Check your connection and try again.'));
      document.head.appendChild(s);
    });
  }
  // Slips are white-on-dark: make it dark-on-white and bigger so the reader copes.
  function prepare(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.max(1, Math.min(2.5, 1600 / img.width));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
        const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
        const dark = sum / (px.length / 4) < 128;
        for (let i = 0; i < px.length; i += 4) {
          let y = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
          if (dark) y = 255 - y;
          px[i] = px[i + 1] = px[i + 2] = y;
        }
        g.putImageData(d, 0, 0);
        URL.revokeObjectURL(img.src);
        res(c);
      };
      img.onerror = () => rej(new Error('That file isn’t an image we can read.'));
      img.src = URL.createObjectURL(file);
    });
  }
  async function read(file, status) {
    status('Getting the reader ready…');
    const T = await loadTesseract();
    const canvas = await prepare(file);
    const worker = await T.createWorker('eng', 1, {
      logger: m => { if (m.status === 'recognizing text') status('Reading your slip… ' + Math.round(m.progress * 100) + '%'); },
    });
    try { return (await worker.recognize(canvas)).data.text; } finally { worker.terminate(); }
  }

  // ---------- UI ----------
  const pct = c => Math.round(c * 100) + '%';
  function verdict(f) {
    const x = f.row.rallo, RRx = RR();
    if (!x) return '<span class="rs-v na">No Rallo read for this prop</span>';
    const tier = x.strong ? '🔒 ' : RRx.isPlay(x) ? '⭐ ' : '';
    const lean = (x.lean === 'over' ? 'Over' : 'Under') + ' ' + pct(x.conf);
    if (!f.side) return '<span class="rs-v">' + tier + 'Rallo: ' + lean + '</span>';
    const agree = f.side === x.lean, edge = RRx.lineEdge(f.row);
    const other = f.row.book === 'PrizePicks' ? 'Underdog' : 'PrizePicks';
    return '<span class="rs-v ' + (agree ? 'good' : 'bad') + '">' + (agree ? '✓ Rallo agrees · ' : '✗ Rallo leans the other way · ') + tier + lean + '</span>' +
      (agree && edge === 'worse' ? '<small class="rs-tip">' + esc(other) + ' has ' + esc(f.row.otherLine) + ': a better line for this side</small>' : '') +
      (agree && edge === 'better' ? '<small class="rs-tip good">💰 You got the better line</small>' : '');
  }
  function resultsHtml(sport) {
    if (!found.length) {
      return '<div class="rs-msg">Couldn’t find any of tonight’s props on that picture. Try a clearer screenshot of the slip itself (not the payout screen). Only players on the board, with lines posted right now, can be matched.</div>';
    }
    const sided = found.filter(f => f.side && f.row.rallo);
    const agree = sided.filter(f => f.side === f.row.rallo.lean).length;
    const head = '<div class="rs-sum"><b>Found ' + found.length + ' pick' + (found.length > 1 ? 's' : '') + '</b>' +
      (sided.length ? ' · Rallo agrees with <b>' + agree + ' of ' + sided.length + '</b>' : '') + '</div>';
    const items = found.map((f, i) => '<div class="rs-item">' +
      '<div class="rs-pick"><b>' + esc(f.row.name) + '</b> <span>' + esc(f.row.stat) + ' ' + esc(f.row.line) + ' · ' + (f.row.book === 'PrizePicks' ? 'PP' : 'UD') + (f.sport !== sport ? ' · ' + f.sport : '') + '</span></div>' +
      '<div class="rs-side"><button type="button" data-rs-side="under" data-rs-i="' + i + '" class="' + (f.side === 'under' ? 'on' : '') + '">Under</button>' +
      '<button type="button" data-rs-side="over" data-rs-i="' + i + '" class="' + (f.side === 'over' ? 'on' : '') + '">Over</button></div>' +
      verdict(f) + '</div>').join('');
    const ready = found.filter(f => f.side).length;
    return head + items +
      '<button type="button" class="rs-add" data-rs-add' + (ready ? '' : ' disabled') + '>Add ' + (ready || '') + ' to Pick Builder</button>' +
      (ready < found.length ? '<small class="rs-note">Pick Over or Under for the ones the reader couldn’t tell.</small>' : '') +
      '<small class="rs-note">Missing a pick? It has to be on tonight’s board with the same line.</small>';
  }
  function panelHtml() {
    return '<div class="rs-box"><button type="button" class="rs-upload" data-rs-upload>📷 Upload a slip screenshot</button>' +
      '<input type="file" accept="image/*" data-rs-file hidden><div class="rs-out" aria-live="polite"></div>' +
      '<small class="rs-note">Read on your phone: the picture never leaves it.</small></div>';
  }

  function setup(host) {
    if (!host || host.dataset.rsReady) return;
    host.dataset.rsReady = '1';
    host.innerHTML = panelHtml();
    const sport = host.dataset.slipSport;
    const out = host.querySelector('.rs-out'), input = host.querySelector('[data-rs-file]');
    const status = t => { out.innerHTML = '<div class="rs-msg">' + esc(t) + '</div>'; };
    host.addEventListener('click', e => {
      if (e.target.closest('[data-rs-upload]')) { input.value = ''; input.click(); return; }
      if (e.target.closest('[data-rs-goto]')) {
        const b = host.closest('.rpp-shell')?.querySelector('.rpp-builder');
        if (b) window.scrollTo({ top: b.getBoundingClientRect().top + window.scrollY - 120, behavior: 'smooth' });
        return;
      }
      const b = e.target.closest('[data-rs-side]');
      if (b) { const f = found[Number(b.dataset.rsI)]; f.side = f.side === b.dataset.rsSide ? null : b.dataset.rsSide; out.innerHTML = resultsHtml(sport); return; }
      if (e.target.closest('[data-rs-add]')) {
        const bySport = {};
        found.filter(f => f.side).forEach(f => (bySport[f.sport] = bySport[f.sport] || []).push(f));
        Object.entries(bySport).forEach(([s, list]) => sports[s] && sports[s].add(list.map(f => ({ row: f.row, side: f.side }))));
        out.innerHTML = '<div class="rs-msg good">Added to your Pick Builder. <button type="button" class="rs-goto" data-rs-goto>See your entry odds →</button></div>';
        found = [];
      }
    });
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0]; if (!file) return;
      try {
        const text = await read(file, status);
        status('Matching picks to tonight’s board…');
        await Promise.all(Object.values(sports).map(x => x.load ? Promise.resolve(x.load()).catch(() => null) : null));
        const rows = Object.fromEntries(Object.entries(sports).map(([s, x]) => [s, x.rows()]));
        found = parse(text, rows);
        out.innerHTML = resultsHtml(sport);
      } catch (err) {
        status(err.message || 'Something went wrong reading that picture.');
      }
    });
  }

  function register(sport, api) {
    sports[sport] = api;
    document.querySelectorAll('[data-slip-sport="' + sport + '"]').forEach(setup);
  }

  window.RalloSlip = { register, parse, setup };
  if (typeof module !== 'undefined') module.exports = { parse };
})();
