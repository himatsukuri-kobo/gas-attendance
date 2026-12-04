'use strict';
// サンプルデータ（sample-data/*.csv）を作り直す。乱数の種を固定しているので、何度動かしても同じ中身になる。
//   node scripts/generate-sample-data.js
const fs = require('node:fs');
const path = require('node:path');
const { generateSample } = require('./sample.js');

const out = path.join(__dirname, '..', 'sample-data');
const s = generateSample();
const csv = (rows) => rows.map((r) => r.map((v) => {
  const t = String(v == null ? '' : v);
  return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}).join(',')).join('\n') + '\n';

const files = { 'staff.csv': s.staff, 'punches.csv': s.punches, 'leaves.csv': s.leaves, 'shifts.csv': s.shifts, 'corrections.csv': s.corrections, 'settings.csv': s.settings };
fs.mkdirSync(out, { recursive: true });
Object.entries(files).forEach(([name, rows]) => {
  fs.writeFileSync(path.join(out, name), csv(rows));
  console.log('sample-data/' + name + '  ' + (rows.length - 1) + '行');
});
