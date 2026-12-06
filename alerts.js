/* RalloPicks alerts: while the page is open, re-check the data every few
   minutes and flag (1) line moves and (2) key players newly ruled out.
   Shows a 🔔 button with a count, a short toast, and a list you can tap to
   open the player. Saved picks get a ⭐ when their line moves. */
(function () {
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const EVERY = 5 * 60 * 1000;
  const PICKS_KEY = 'rallopicks_pick_builder_v1';
  const alerts = [], watchers = {};
  let unseen = 0, toastTimer = null;

  // A move worth flagging: 1+ on small lines (receptions, TDs, rebounds),
  // 3%+ on big ones (yards, points).
  const bigMove = (from, to) => { const d = Math.abs(to - from); return from < 15 ? d >= 1 : d >= Math.max(1, from * 0.03); };
  const savedKeys = () => { try { return new Set(JSON.parse(localStorage.getItem(PICKS_KEY) || '[]').filter(p => !p.result).map(p => String(p.pid) + '|' + p.stat)); } catch (e) { return new Set(); } };

  function ensureUi() {
    if (document.getElementById('rrBell')) return;
    const bell = document.createElement('button');
    bell.id = 'rrBell'; bell.type = 'button'; bell.hidden = true; bell.setAttribute('aria-label', 'Alerts');
    const panel = document.createElement('div');
    panel.id = 'rrAlerts'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Alerts');
    const toast = document.createElement('div');
    toast.id = 'rrToast'; toast.hidden = true;
    document.body.append(bell, panel, toast);
    bell.addEventListener('click', () => { panel.hidden = !panel.hidden; if (!panel.hidden) { unseen = 0; toast.hidden = true; renderPanel(); } paintBell(); });
    panel.addEventListener('click', e => {
      if (e.target.closest('[data-rr-close]')) { panel.hidden = true; return; }
      if (e.target.closest('[data-rr-clear]')) { alerts.length = 0; unseen = 0; panel.hidden = true; paintBell(); return; }
      const it = e.target.closest('[data-rr-alert]'); if (!it) return;
      const a = alerts[Number(it.dataset.rrAlert)], w = a && watchers[a.sport];
      if (w && w.onOpen) { panel.hidden = true; w.onOpen(a); }
    });
  }
  function paintBell() {
    const bell = document.getElementById('rrBell'); if (!bell) return;
    bell.hidden = !alerts.length;
    bell.innerHTML = '🔔' + (unseen ? '<b>' + unseen + '</b>' : '');
  }
  function renderPanel() {
    const panel = document.getElementById('rrAlerts'); if (!panel) return;
    panel.innerHTML = '<div class="rr-al-head"><b>Alerts</b><span>since you opened the page</span><button data-rr-clear="1">Clear</button><button data-rr-close="1" aria-label="Close">✕</button></div>' +
      (alerts.length ? alerts.map((a, i) => '<button class="rr-al ' + a.kind + (a.saved ? ' saved' : '') + '" data-rr-alert="' + i + '">' +
        '<span class="rr-al-sport">' + esc(a.sport) + '</span><span class="rr-al-text">' + (a.saved ? '⭐ ' : '') + esc(a.text) + '</span>' +
        '<small>' + esc(new Date(a.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) + '</small></button>').join('')
        : '<p>Nothing new yet.</p>');
  }
  function toast(text) {
    const t = document.getElementById('rrToast'); if (!t) return;
    t.textContent = text; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
  }

  // Compare two snapshots of one sport's data.
  function diff(w, before, after) {
    const found = [], saved = savedKeys();
    const oldBy = new Map(w.players(before).map(p => [String(p.id), p]));
    w.players(after).forEach(p => {
      const old = oldBy.get(String(p.id)); if (!old) return;
      const was = w.lines(old), now = w.lines(p);
      Object.entries(now).forEach(([k, line]) => {
        const prev = was[k];
        if (prev == null || line == null || !bigMove(Number(prev), Number(line))) return;
        const [book, stat] = k.split('|');
        found.push({ kind: Number(line) > Number(prev) ? 'up' : 'down', pid: p.id, stat, book, saved: saved.has(String(p.id) + '|' + stat),
          text: p.name + ' ' + stat + ' ' + prev + ' → ' + line + ' (' + (book === 'Underdog' ? 'UD' : 'PP') + ')' });
      });
    });
    // Newly ruled-out teammates, once per injured player.
    const outBefore = new Set(w.players(before).flatMap(p => (p.teammates_out || []).map(t => t.id)));
    const told = new Set();
    w.players(after).forEach(p => (p.teammates_out || []).forEach(t => {
      if (outBefore.has(t.id) || told.has(t.id)) return;
      told.add(t.id);
      const mates = w.players(after).filter(x => x.team === p.team && (x.teammates_out || []).some(y => y.id === t.id) && Object.keys(w.lines(x)).length);
      const savedMate = mates.find(x => [...saved].some(k => k.startsWith(String(x.id) + '|')));
      const lead = savedMate || mates[0] || p;
      found.push({ kind: 'out', pid: lead.id, stat: null, team: p.team, saved: !!savedMate,
        text: t.name + ' (' + p.team + ') now ' + (t.status || 'out') + (mates.length ? ' · boost watch: ' + mates.slice(0, 3).map(x => x.name).join(', ') : '') });
    }));
    return found;
  }

  function watch(cfg) {
    ensureUi();
    const w = watchers[cfg.sport] = { ...cfg, data: cfg.initial };
    const tick = () => {
      if (document.hidden) return;
      fetch(cfg.url + '?d=' + Date.now(), { cache: 'no-store' })
        .then(r => r.ok ? r.json() : null)
        .then(d => {
          if (!d || d.updated_at === w.data?.updated_at) return;
          const found = diff(w, w.data, d).map(a => ({ ...a, sport: cfg.sport, at: Date.now() }));
          w.data = d;
          cfg.onData && cfg.onData(d);
          if (!found.length) return;
          alerts.unshift(...found); alerts.splice(60);
          unseen += found.length; paintBell(); renderPanel();
          const top = found.find(a => a.saved) || found[0];
          toast('🔔 ' + top.text + (found.length > 1 ? ' (+' + (found.length - 1) + ' more)' : ''));
        })
        .catch(() => {});
    };
    clearInterval(w.timer);
    w.timer = setInterval(tick, EVERY);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  }

  window.RalloAlerts = { watch, _diff: diff, _bigMove: bigMove };
})();
