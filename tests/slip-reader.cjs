// Slip reader: parse OCR text from PrizePicks / Underdog slips into picks on the board.
global.window = {};
global.document = { querySelectorAll: () => [] };
const assert = require('assert');
require('../slip-reader.js');
const { parse } = window.RalloSlip;
const row = (id, name, stat, line, book) => ({ id, name, stat, line, book, key: id + '|' + stat + (book === 'Underdog' ? '|UD' : '') });
const rows = {
  NBA: [row('1', 'Donovan Mitchell', 'Points', 24.5, 'PrizePicks'), row('1', 'Donovan Mitchell', 'Points', 24.5, 'Underdog'),
        row('1', 'Donovan Mitchell', 'Pts+Rebs+Asts', 35.5, 'PrizePicks'), row('2', 'Aaron Gordon', 'Rebounds', 4.5, 'PrizePicks'),
        row('3', 'Jalen Williams', 'Assists', 5.5, 'PrizePicks'), row('4', 'Jaylin Williams', 'Rebounds', 6.5, 'PrizePicks')],
  NFL: [row('9', 'Amon-Ra St. Brown', 'Receptions', 7.5, 'PrizePicks')],
};
// PrizePicks-style OCR text (with a little OCR noise)
let got = parse(`PrizePicks 5-Pick Flex Play
Donovan Mitchell
CLE - G vs OPP Tue 7:00pm
24.5 Points
More
Aaron Gordon
DEN - F
4.5 Rebounds
1 Less
Jalen Williams
OKC - G
5.5 Assists
More
Amon-Ra St. Brown
DET - WR
7.5 Receptions
Less`, rows);
assert.deepStrictEqual(got.map(f => [f.row.name, f.row.stat, f.row.line, f.side, f.row.book, f.sport]), [
  ['Donovan Mitchell', 'Points', 24.5, 'over', 'PrizePicks', 'NBA'],
  ['Aaron Gordon', 'Rebounds', 4.5, 'under', 'PrizePicks', 'NBA'],
  ['Jalen Williams', 'Assists', 5.5, 'over', 'PrizePicks', 'NBA'],
  ['Amon-Ra St. Brown', 'Receptions', 7.5, 'under', 'PrizePicks', 'NFL'],
]);
// Underdog-style: Higher/Lower on the same line as the number; picks the UD row
got = parse(`Underdog Pick'em
Donovan Mitchell
CLE vs OPP
Higher 24.5 Points`, rows);
assert.strictEqual(got.length, 1);
assert.strictEqual(got[0].row.book, 'Underdog');
assert.strictEqual(got[0].side, 'over');
// No side shown: found, side left for the user
got = parse('Aaron Gordon\n4.5 Rebounds', rows);
assert.strictEqual(got[0].side, null);
// Line not on the board: not matched
assert.strictEqual(parse('Aaron Gordon\n9.5 Rebounds\nMore', rows).length, 0);
console.log('slip reader parse: ok');
