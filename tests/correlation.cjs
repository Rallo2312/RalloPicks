// Correlated NFL picks: QB + his WR overs hit together; entry odds account for it.
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');
const ctx = { window: {}, document: { addEventListener() {} }, localStorage: { getItem() { return null; }, setItem() {} }, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'rallo-read.js'), 'utf8'), ctx);
const R = ctx.window.RalloRead;
const qb = { sport: 'NFL', pos: 'QB', team: 'BUF', opp: 'CHI', stat: 'Pass Yards', side: 'over', pid: 'a', name: 'Josh Allen' };
const wr = { sport: 'NFL', pos: 'WR', team: 'BUF', opp: 'CHI', stat: 'Receiving Yards', side: 'over', pid: 'b', name: 'Khalil Shakir' };
const rb = { sport: 'NFL', pos: 'RB', team: 'BUF', opp: 'CHI', stat: 'Rush Yards', side: 'over', pid: 'c', name: 'James Cook' };
assert(R.pairCorr(qb, wr) > 0.2, 'QB + WR overs correlate');
assert(R.pairCorr(qb, { ...wr, side: 'under' }) < -0.2, 'opposite sides work against each other');
assert(R.pairCorr(qb, rb) < 0, 'QB pass yards and his RB rush yards pull apart');
assert.strictEqual(R.pairCorr(qb, { ...wr, team: 'KC', opp: 'DEN' }), 0, 'different games are unrelated');
const both = R.entryValue([0.55, 0.55], R.corrMatrix([qb, wr])).all;
assert(both > 0.34 && both < 0.39, 'correlated 2-pick all-hit ~37%, got ' + both);
assert(Math.abs(R.entryValue([0.55, 0.55]).all - 0.3025) < 1e-9);
console.log('correlation ok');
