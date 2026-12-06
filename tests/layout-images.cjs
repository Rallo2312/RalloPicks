// Layout guard: open every sport tab (and a player chart) with all outside
// images replaced by big stand-ins, then fail if any photo or logo renders
// larger than it should. Catches the "huge UFC headshot" class of bug, which
// tests that block images can't see. Skips when Playwright isn't installed.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('SKIP: playwright not installed'); process.exit(0); }

const root = path.resolve(__dirname, '..');
const MAX = 140; // px: no thumbnail, headshot or logo should be bigger than this
const BIG = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="440"><rect width="600" height="440" fill="#a77"/><circle cx="300" cy="150" r="90" fill="#edc"/></svg>';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

async function oversized(page) {
  return page.evaluate(max => [...document.querySelectorAll('img')].filter(img => {
    const r = img.getBoundingClientRect(), s = getComputedStyle(img);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && (r.width > max || r.height > max);
  }).map(img => (img.closest('[id]')?.id || '?') + ' ' + Math.round(img.getBoundingClientRect().width) + 'x' + Math.round(img.getBoundingClientRect().height) + ' ' + img.src.slice(0, 60)), MAX);
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const base = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch();
  const problems = [];
  try {
    for (const [label, viewport] of [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
      for (const sport of ['MLB', 'NFL', 'NBA', 'UFC']) {
        const page = await browser.newPage({ viewport });
        await page.addInitScript(s => {
          localStorage.setItem('ralloSport', s);
          const a = () => new Proxy(function () {}, { get: (t, k) => k === 'then' ? (res => res({ data: { session: null, user: null, subscription: { unsubscribe() {} } }, error: null })) : k === 'data' ? { subscription: { unsubscribe() {} } } : a(), apply: () => a() });
          window.supabase = { createClient: () => a() };
        }, sport);
        await page.route(/^https?:\/\/(?!localhost)/, r => r.request().resourceType() === 'image' || /\.(png|jpe?g|webp|svg)(\?|$)/i.test(r.request().url())
          ? r.fulfill({ contentType: 'image/svg+xml', body: BIG }) : r.abort());
        await page.goto(base); await page.waitForTimeout(1500);
        const tab = await page.$('#sport' + sport); if (tab) { await tab.click(); await page.waitForTimeout(1200); }
        for (const o of await oversized(page)) problems.push(label + ' ' + sport + ': ' + o);
        // open a player chart where the sport has one
        const opener = sport === 'NFL' ? '#nflProjectionsView td.rpp-player' : sport === 'NBA' ? '#nbaLab [data-open]' : null;
        const target = opener && page.locator(opener).locator('visible=true').first();
        if (target && await target.count()) {
          await target.click(); await page.waitForTimeout(800);
          for (const o of await oversized(page)) problems.push(label + ' ' + sport + ' chart: ' + o);
        }
        await page.close();
      }
    }
  } finally { await browser.close(); server.close(); }
  if (problems.length) { console.error('FAIL: oversized images\n  ' + [...new Set(problems)].join('\n  ')); process.exitCode = 1; }
  else console.log('PASS: no oversized photos or logos on MLB, NFL, NBA, UFC (desktop + phone, player charts)');
})().catch(e => { console.error(e); process.exitCode = 1; server.close(); });
