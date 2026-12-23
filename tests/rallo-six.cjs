// Rallo 6: strong plays first, one prop per player, max 2 per game, starters only, future games only.
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');
const ctx = { window: {}, document: { addEventListener() {} }, localStorage: { getItem() { return null; }, setItem() {} }, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'rallo-read.js'), 'utf8'), ctx);
const R = ctx.window.RalloRead, later = new Date(Date.now() + 3 * 3600e3).toISOString(), past = new Date(Date.now() - 3600e3).toISOString();
const row = (id, team, opp, conf, extra = {}) => ({ id, name: 'P' + id, team, opp, pos: 'WR', stat: 'Receiving Yards', line: 40.5, book: 'PrizePicks', gameDate: later, gid: 'W17', starter: true,
  rallo: { lean: 'over', conf, play: true, proj: 55, ...(extra.rallo || {}) }, ...extra });
const rows = [
  row(1, 'AAA', 'BBB', 0.60, { rallo: { strong: true } }), row(2, 'AAA', 'BBB', 0.59), row(3, 'BBB', 'AAA', 0.65),
  row(4, 'CCC', 'DDD', 0.58), row(5, 'DDD', 'CCC', 0.57), row(6, 'EEE', 'FFF', 0.56), row(7, 'FFF', 'EEE', 0.55), row(8, 'GGG', 'HHH', 0.54),
  row(9, 'GGG', 'HHH', 0.99, { gameDate: past }), row(10, 'GGG', 'HHH', 0.99, { backup: true }), row(1, 'AAA', 'BBB', 0.58, { stat: 'Receptions', line: 4.5 }),
];
const six = R.pickSix(rows, 'NFL').map(x => x.r);
assert.strictEqual(six.length, 6);
assert.strictEqual(six[0].id, 1, 'strong play first');
assert(!six.some(r => r.id === 9 || r.id === 10), 'no started games or backups');
assert.strictEqual(new Set(six.map(r => r.id)).size, 6, 'one prop per player');
const games = {}; six.forEach(r => { const g = [r.team, r.opp].sort().join(); games[g] = (games[g] || 0) + 1; });
assert(Object.values(games).every(n => n <= 2), 'max 2 per game');
assert(R.sixHtml(rows, 'NFL', null).includes('Rallo 6'));
console.log('rallo six ok');
