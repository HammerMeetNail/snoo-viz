/* check.js — Node script: runs snoo-core.js on a Snoo export and prints the
 * checksum lines, so they can be diffed against expected.txt:
 *
 *   node check.js ~/Downloads/personal-data | diff - expected.txt
 */
'use strict';
const fs = require('fs');
const path = require('path');
const SnooCore = require('./snoo-core.js');

const root = process.argv[2];
if (!root) {
  console.error('usage: node check.js <folder with the unzipped export>');
  process.exit(1);
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const paths = walk(root, []).sort();
const babyPath = paths.find((p) => path.basename(p) === 'baby-data.csv');
const journalPath = paths.find((p) => path.basename(p) === 'journals_data.csv');
const sleepPath = paths.find((p) =>
  p.toLowerCase().endsWith('.csv') && path.basename(path.dirname(p)) === 'sleep_data');

const model = SnooCore.buildModel({
  sleepText: sleepPath ? fs.readFileSync(sleepPath, 'utf8') : '',
  babyText: babyPath ? fs.readFileSync(babyPath, 'utf8') : '',
  journalText: journalPath ? fs.readFileSync(journalPath, 'utf8') : '',
});
process.stdout.write(SnooCore.checksumLines(model).join('\n') + '\n');
