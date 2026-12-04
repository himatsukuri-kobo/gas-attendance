'use strict';
// Google なしで、サンプルデータの月次集計・店舗別・要確認・1人の出勤簿を画面に出す。
//   node scripts/preview.js            # 全体
//   node scripts/preview.js 佐藤美咲    # その人の出勤簿も出す
const A = require('../src/Attendance.js');
const { generateSample } = require('./sample.js');

const s = generateSample();
const month = A.buildMonth({
  staffValues: s.staff, punchValues: s.punches, leaveValues: s.leaves,
  shiftValues: s.shifts, correctionValues: s.corrections, settingsValues: s.settings,
}, s.ym, { today: '2026-11-28' });

const table = (rows) => rows.map((r) => r.join(' | ')).join('\n');
console.log('■ 月次集計\n' + table(A.summaryRows(month)) + '\n');
console.log('■ 店舗別\n' + table(A.storeSummaryRows(month)) + '\n');
console.log('■ 要確認');
month.problems.forEach((p) => console.log('  ' + p.date + ' ' + p.name + ': ' + p.message));
console.log('\n■ 当てた修正 ' + month.corrections.applied.length + '件 / 集計に入れていない打刻 ' + month.skipped.length + '件');
const name = process.argv[2];
if (name) {
  const t = A.buildTimesheet(month, name);
  console.log('\n■ ' + t.title + '　' + t.info.map((kv) => kv.join(': ')).join('　'));
  console.log(table([t.header].concat(t.rows.filter((r) => r.some((v, i) => i > 1 && v)))));
  console.log(t.totals.map((kv) => kv.join(' ')).join('　'));
}
