'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../src/Attendance.js');
const { generateSample } = require('../scripts/sample.js');

// ---------------------------------------------------------------------------
// テスト用のデータ
// ---------------------------------------------------------------------------

const STAFF = [
  ['名前', '所属店舗', '雇用区分', '状態', '始業', '終業', 'メール'],
  ['佐藤 美咲', '駅前店', '社員', '在籍', '9:00', '18:00', 'sato@example.com'],
  ['高橋 健太', '駅前店', 'パート', '在籍', '', '', ''],
  ['田中 直樹', '北口店', '社員', '在籍', '22:00', '6:00', ''],
  ['井上 誠', '駅前店', 'アルバイト', '退職', '', '', ''],
];
const SETTINGS = [['項目', '値', '説明'], ['会社名', 'テスト商店', ''], ['管理者のメール', 'Boss@example.com, sato@example.com', ''], ['1日の所定労働時間', 8, ''], ['遅刻・早退の猶予（分）', 0, '']];
const staff = A.parseStaff(STAFF);
const settings = A.resolveSettings(A.parseSettings(SETTINGS));
const P = (at, name, type, store) => [at, store || '駅前店', name, type, 'OK'];
const punchValues = (rows) => [['タイムスタンプ', '店舗', '名前', '打刻の種類', '確認']].concat(rows);
const month = (o) => A.buildMonth(Object.assign({
  staffValues: STAFF, punchValues: punchValues([]), leaveValues: [], shiftValues: [], correctionValues: [], settingsValues: SETTINGS,
}, o), '2026-11', { today: '2026-11-28' });
const personOf = (m, name) => m.people.find((p) => p.person.name === name);
const dayOf = (m, name, date) => personOf(m, name).days.find((d) => d.date === date);

// ---------------------------------------------------------------------------
// 文字・日時
// ---------------------------------------------------------------------------

test('名前の照合は空白・全角半角の違いを気にしない', () => {
  assert.equal(A.nameKey('佐藤　美咲'), A.nameKey('佐藤美咲'));
  assert.equal(A.nameKey(' 佐藤 美咲 '), '佐藤美咲');
  assert.equal(A.toHalfWidth('ＡＢＣ１２３'), 'ABC123');
});

test('日時の読み方（スラッシュ・ハイフン・秒あり・Date）と、ありえない日', () => {
  assert.equal(A.parseDateTime('2026/11/5 9:03'), Date.UTC(2026, 10, 5, 9, 3));
  assert.equal(A.parseDateTime('2026-11-05 09:03:12'), Date.UTC(2026, 10, 5, 9, 3, 12));
  assert.equal(A.parseDateTime(new Date(2026, 10, 5, 9, 3, 0)), Date.UTC(2026, 10, 5, 9, 3));
  assert.equal(A.parseDateTime('2026/02/30 9:00'), null);
  assert.equal(A.parseDateTime('2026/11/05 24:10'), null);
  assert.equal(A.parseDateTime('きのう'), null);
  assert.equal(A.toDateKey('2026/11/5 23:59'), '2026-11-05');
});

test('時刻の読み方: 9:00・09:00・全角・夜をまたぐ 25:30・シートの数値', () => {
  assert.equal(A.parseClock('9:00'), 540);
  assert.equal(A.parseClock('０９：３０'), 570);
  assert.equal(A.parseClock('25:30'), 1530);
  assert.equal(A.parseClock(0.375), 540);
  assert.equal(A.parseClock('9時'), null);
  assert.equal(A.formatClock(1530), '25:30');
  assert.equal(A.formatDuration(605), '10:05');
  assert.equal(A.formatDuration(0), '0:00');
});

test('時刻の秒は切り捨てる（9:00:59 の出勤は 9:00、遅刻にしない）', () => {
  assert.equal(A.minutesFrom('2026-11-05', A.parseDateTime('2026/11/05 09:00:59')), 540);
});

// ---------------------------------------------------------------------------
// 読み込み
// ---------------------------------------------------------------------------

test('スタッフ: 退職の人は active でない、店舗の一覧は出てきた順', () => {
  assert.deepEqual(staff.map((s) => s.active), [true, true, true, false]);
  assert.deepEqual(A.storesOf(staff), ['駅前店', '北口店']);
  assert.equal(staff[0].start, 540);
});

test('見出しの列の順番が違っても読める・必要な列がなければエラー', () => {
  const v = [['打刻の種類', '名前', 'タイムスタンプ', '確認', '店舗'], ['出勤', '佐藤 美咲', '2026/11/05 9:00', 'OK', '駅前店']];
  assert.equal(A.parsePunches(v).punches[0].type, '出勤');
  assert.throws(() => A.parsePunches([['名前', '店舗'], ['a', 'b']]), /タイムスタンプ/);
});

test('フォームの打刻を確かめる: 一覧にない名前・退職者・種類・店舗', () => {
  const ok = A.checkPunch({ at: '2026/11/05 9:00', store: '駅前店', name: '佐藤美咲', type: '出勤' }, staff);
  assert.equal(ok.ok, true);
  assert.equal(ok.punch.name, '佐藤 美咲'); // 一覧の書き方にそろえる
  assert.match(A.checkPunch({ at: '2026/11/05 9:00', store: '駅前店', name: 'さとう', type: '出勤' }, staff).message, /一覧にない/);
  assert.match(A.checkPunch({ at: '2026/11/05 9:00', store: '駅前店', name: '井上 誠', type: '出勤' }, staff).message, /退職/);
  assert.match(A.checkPunch({ at: '2026/11/05 9:00', store: '駅前店', name: '佐藤 美咲', type: '早退' }, staff).message, /種類/);
  assert.match(A.checkPunch({ at: '2026/11/05 9:00', store: '南口店', name: '佐藤 美咲', type: '出勤' }, staff).message, /店舗/);
});

test('確認欄がエラーの打刻は集計に入れない', () => {
  const r = A.parsePunches(punchValues([P('2026/11/05 9:00', '佐藤 美咲', '出勤'), ['2026/11/05 9:01', '駅前店', 'さとう', '出勤', 'スタッフの一覧にない名前です']]));
  assert.equal(r.punches.length, 1);
  assert.deepEqual(r.skipped, [{ row: 3, message: 'スタッフの一覧にない名前です' }]);
});

test('休暇: 区分のかっこは全角・半角どちらでもよい、読めない区分はエラー', () => {
  const r = A.parseLeaves([['日付', '名前', '区分'], ['2026/11/06', '高橋 健太', '有給(全日)'], ['2026/11/07', '高橋 健太', '特別休暇']]);
  assert.equal(r.leaves[0].type, '有給（全日）');
  assert.equal(r.errors.length, 1);
});

test('設定: 既定値・管理者のメール（大文字小文字）・範囲外の値', () => {
  assert.equal(settings.standardMinutes, 480);
  assert.deepEqual(settings.managers, ['boss@example.com', 'sato@example.com']);
  assert.equal(A.isManager('BOSS@example.com', settings), true);
  assert.equal(A.isManager('staff@example.com', settings), false);
  assert.equal(A.isManager('', settings), false);
  const bad = A.resolveSettings({ '1日の所定労働時間': 30 });
  assert.equal(bad.standardMinutes, 480);
  assert.equal(bad.errors.length, 1);
});

// ---------------------------------------------------------------------------
// 勤務のまとめ方
// ---------------------------------------------------------------------------

const parse = (rows) => A.parsePunches(punchValues(rows)).punches;

test('出勤・休憩・退勤 → 休憩と実働の分', () => {
  const [d] = A.buildWorkdays(parse([
    P('2026/11/05 8:55:10', '佐藤 美咲', '出勤'), P('2026/11/05 12:00', '佐藤 美咲', '休憩開始'),
    P('2026/11/05 12:45', '佐藤 美咲', '休憩終了'), P('2026/11/05 18:10', '佐藤 美咲', '退勤'),
  ]));
  assert.equal(d.breakMin, 45);
  assert.equal(d.workMin, 9 * 60 + 15 - 45 - 0); // 8:55:10〜18:10 は 554.8 分 → 555、休憩 45
  assert.deepEqual(d.issues, []);
});

test('休憩が2回あれば足す', () => {
  const [d] = A.buildWorkdays(parse([
    P('2026/11/05 9:00', '佐藤 美咲', '出勤'), P('2026/11/05 11:00', '佐藤 美咲', '休憩開始'), P('2026/11/05 11:15', '佐藤 美咲', '休憩終了'),
    P('2026/11/05 13:00', '佐藤 美咲', '休憩開始'), P('2026/11/05 13:30', '佐藤 美咲', '休憩終了'), P('2026/11/05 18:00', '佐藤 美咲', '退勤'),
  ]));
  assert.equal(d.breakMin, 45);
  assert.equal(d.workMin, 495);
});

test('夜をまたぐ勤務は、出勤した日の勤務になる', () => {
  const [d] = A.buildWorkdays(parse([P('2026/11/05 21:58', '田中 直樹', '出勤'), P('2026/11/06 06:05', '田中 直樹', '退勤')]));
  assert.equal(d.date, '2026-11-05');
  assert.equal(d.workMin, 487);
});

test('打刻漏れを見つける: 退勤なし・出勤なし・休憩終了なし', () => {
  const days = A.buildWorkdays(parse([
    P('2026/11/05 9:00', '佐藤 美咲', '出勤'),
    P('2026/11/06 9:00', '佐藤 美咲', '出勤'), P('2026/11/06 12:00', '佐藤 美咲', '休憩開始'), P('2026/11/06 18:00', '佐藤 美咲', '退勤'),
    P('2026/11/07 18:00', '佐藤 美咲', '退勤'),
  ]));
  assert.equal(days.length, 3);
  assert.deepEqual(days[0].issues, ['退勤の打刻がありません']);
  assert.equal(days[0].workMin, null);
  assert.match(days[1].issues[0], /休憩終了の打刻がありません（12:00/);
  assert.equal(days[1].breakMin, 0);
  assert.match(days[2].issues[0], /出勤の打刻がありません/);
});

// ---------------------------------------------------------------------------
// 修正記録
// ---------------------------------------------------------------------------

const CORR_HEAD = ['記録日時', '修正した人', '名前', '日付', '打刻の種類', '修正前', '修正後', '理由'];

test('修正: 時刻を直す・押し忘れを足す・間違いを消す（打刻のシートは書きかえない）', () => {
  const punches = parse([
    P('2026/11/05 11:58:20', '佐藤 美咲', '出勤'), P('2026/11/05 18:00', '佐藤 美咲', '退勤'), P('2026/11/05 18:01', '佐藤 美咲', '退勤'),
    P('2026/11/06 9:00', '佐藤 美咲', '出勤'),
  ]);
  const corr = A.parseCorrections([CORR_HEAD,
    ['2026/11/07 10:00', 'boss', '佐藤 美咲', '2026/11/05', '出勤', '11:58', '8:58', 'シフト表で確認'],
    ['2026/11/07 10:01', 'boss', '佐藤 美咲', '2026/11/05', '退勤', '18:01', '', '2回押した'],
    ['2026/11/07 10:02', 'boss', '佐藤美咲', '2026/11/06', '退勤', '', '17:30', '押し忘れ'],
  ]).corrections;
  const r = A.applyCorrections(punches, corr, staff);
  assert.equal(r.errors.length, 0);
  assert.equal(r.applied.length, 3);
  assert.equal(r.punches.length, 4);
  assert.equal(A.formatDateTime(r.punches[0].at), '2026/11/05 08:58:00');
  assert.equal(r.punches[3].type, '退勤');
  assert.equal(r.punches[3].store, '駅前店'); // 足した打刻は所属店舗
  assert.equal(punches[0].type, '出勤'); // もとの配列は変えない
  assert.equal(A.formatDateTime(punches[0].at), '2026/11/05 11:58:20');
});

test('修正: 理由がない・時刻がない行は使わない、修正前の打刻が見つからなければエラー', () => {
  const read = A.parseCorrections([CORR_HEAD,
    ['', '', '佐藤 美咲', '2026/11/05', '出勤', '9:00', '8:30', ''],
    ['', '', '佐藤 美咲', '2026/11/05', '出勤', '', '', '押し忘れ'],
    ['', '', '佐藤 美咲', '2026/11/05', '出勤', '7:00', '8:30', '間違い'],
  ]);
  assert.match(read.errors[0].message, /理由/);
  assert.match(read.errors[1].message, /どちらか/);
  const r = A.applyCorrections(parse([P('2026/11/05 9:00', '佐藤 美咲', '出勤')]), read.corrections, staff);
  assert.match(r.errors[0].message, /7:00）の打刻が見つかりません/);
});

// ---------------------------------------------------------------------------
// 遅刻・早退・残業・応援・休暇
// ---------------------------------------------------------------------------

test('予定はシフトがあればシフト、なければスタッフの始業・終業。猶予の分は数えない', () => {
  const m = month({
    punchValues: punchValues([
      P('2026/11/05 9:05', '佐藤 美咲', '出勤'), P('2026/11/05 17:50', '佐藤 美咲', '退勤'),
      P('2026/11/06 10:05', '佐藤 美咲', '出勤'), P('2026/11/06 19:00', '佐藤 美咲', '退勤'),
    ]),
    shiftValues: [['日付', '名前', '店舗', '開始', '終了'], ['2026/11/06', '佐藤 美咲', '駅前店', '10:00', '19:00']],
  });
  const d5 = dayOf(m, '佐藤 美咲', '2026-11-05').entries[0];
  assert.equal(d5.lateMin, 5);
  assert.equal(d5.earlyMin, 10);
  assert.equal(dayOf(m, '佐藤 美咲', '2026-11-06').entries[0].lateMin, 5);
  const lenient = month({
    punchValues: punchValues([P('2026/11/05 9:05', '佐藤 美咲', '出勤'), P('2026/11/05 18:00', '佐藤 美咲', '退勤')]),
    settingsValues: [['項目', '値', '説明'], ['遅刻・早退の猶予（分）', 5, '']],
  });
  assert.equal(dayOf(lenient, '佐藤 美咲', '2026-11-05').entries[0].lateMin, 0);
});

test('始業・終業もシフトもない人（パート）は遅刻・早退を見ない', () => {
  const m = month({ punchValues: punchValues([P('2026/11/05 13:00', '高橋 健太', '出勤'), P('2026/11/05 14:00', '高橋 健太', '退勤')]) });
  const e = dayOf(m, '高橋 健太', '2026-11-05').entries[0];
  assert.equal(e.lateMin, 0);
  assert.equal(e.earlyMin, 0);
});

test('残業は1日の所定（8時間）を超えた分', () => {
  const m = month({ punchValues: punchValues([P('2026/11/05 9:00', '佐藤 美咲', '出勤'), P('2026/11/05 12:00', '佐藤 美咲', '休憩開始'), P('2026/11/05 13:00', '佐藤 美咲', '休憩終了'), P('2026/11/05 19:30', '佐藤 美咲', '退勤')]) });
  const e = dayOf(m, '佐藤 美咲', '2026-11-05').entries[0];
  assert.equal(e.workMin, 570);
  assert.equal(e.overtimeMin, 90);
});

test('所属と違う店舗での勤務は「応援」', () => {
  const m = month({ punchValues: punchValues([P('2026/11/05 9:00', '佐藤 美咲', '出勤', '北口店'), P('2026/11/05 18:00', '佐藤 美咲', '退勤', '北口店')]) });
  assert.equal(dayOf(m, '佐藤 美咲', '2026-11-05').entries[0].support, true);
  assert.equal(personOf(m, '佐藤 美咲').totals.supportDays, 1);
  const kita = m.storeRows.find((s) => s.store === '北口店');
  assert.equal(kita.supportDays, 1);
  assert.equal(kita.workDays, 1);
});

test('休暇: 有給は全日1日・半休0.5日、午前半休は遅刻にしない、欠勤を数える', () => {
  const m = month({
    punchValues: punchValues([P('2026/11/05 14:00', '佐藤 美咲', '出勤'), P('2026/11/05 18:00', '佐藤 美咲', '退勤')]),
    leaveValues: [['日付', '名前', '区分'], ['2026/11/05', '佐藤 美咲', '有給（午前半休）'], ['2026/11/06', '佐藤 美咲', '有給（全日）'], ['2026/11/09', '佐藤 美咲', '欠勤']],
  });
  const t = personOf(m, '佐藤 美咲').totals;
  assert.equal(dayOf(m, '佐藤 美咲', '2026-11-05').entries[0].lateMin, 0);
  assert.equal(t.paidDays, 1.5);
  assert.equal(t.absentDays, 1);
  assert.equal(t.workDays, 1);
});

test('シフトがあるのに打刻がない日は「要確認」。休暇がある日・今日から先は見ない', () => {
  const m = month({
    shiftValues: [['日付', '名前', '店舗', '開始', '終了'], ['2026/11/05', '佐藤 美咲', '駅前店', '9:00', '18:00'], ['2026/11/06', '佐藤 美咲', '駅前店', '9:00', '18:00'], ['2026/11/28', '佐藤 美咲', '駅前店', '9:00', '18:00']],
    leaveValues: [['日付', '名前', '区分'], ['2026/11/06', '佐藤 美咲', '有給（全日）']],
  });
  assert.deepEqual(m.problems.map((p) => p.date), ['2026-11-05']);
});

test('今日のまだ退勤していない勤務は「勤務中」で、打刻漏れにしない', () => {
  const m = month({ punchValues: punchValues([P('2026/11/27 9:00', '佐藤 美咲', '出勤'), P('2026/11/28 9:00', '佐藤 美咲', '出勤'), P('2026/11/28 12:00', '佐藤 美咲', '休憩開始')]) });
  assert.deepEqual(m.problems.map((p) => p.date), ['2026-11-27']);
  assert.equal(dayOf(m, '佐藤 美咲', '2026-11-28').entries[0].working, true);
  assert.match(A.buildTimesheet(m, '佐藤 美咲').rows[27][9], /勤務中/);
});

test('退職した人は、その月に打刻がなければ集計に出さない', () => {
  const m = month({});
  assert.equal(personOf(m, '井上 誠'), undefined);
  const m2 = month({ punchValues: punchValues([P('2026/11/02 10:00', '井上 誠', '出勤'), P('2026/11/02 15:00', '井上 誠', '退勤')]) });
  assert.equal(personOf(m2, '井上 誠').totals.workDays, 1);
});

// ---------------------------------------------------------------------------
// シートに書く表・出勤簿
// ---------------------------------------------------------------------------

test('月次集計・店舗別の表の形', () => {
  const m = month({ punchValues: punchValues([P('2026/11/05 9:00', '佐藤 美咲', '出勤'), P('2026/11/05 18:30', '佐藤 美咲', '退勤')]) });
  const rows = A.summaryRows(m);
  assert.equal(rows[0].length, A.SUMMARY_HEADER.length);
  assert.deepEqual(rows[1].slice(0, 8), ['2026年11月', '佐藤 美咲', '駅前店', '社員', 1, '9:30', '0:00', '1:30']);
  assert.deepEqual(A.storeSummaryRows(m)[1].slice(1, 6), ['駅前店', 1, 1, '9:30', '1:30']);
});

test('出勤簿: 月の全部の日が並び、予定・メモ・合計が入る', () => {
  const m = month({
    punchValues: punchValues([P('2026/11/05 9:10', '佐藤 美咲', '出勤', '北口店'), P('2026/11/05 18:00', '佐藤 美咲', '退勤', '北口店')]),
    shiftValues: [['日付', '名前', '店舗', '開始', '終了'], ['2026/11/05', '佐藤 美咲', '北口店', '9:00', '18:00']],
  });
  const t = A.buildTimesheet(m, '佐藤美咲');
  assert.equal(t.rows.length, 30);
  assert.deepEqual(t.rows[4], ['11/5', '木', '北口店', '9:00〜18:00', '9:10', '18:00', '', '8:50', '0:50', '応援・遅刻10分']);
  assert.equal(t.fileName, '出勤簿_2026-11_佐藤美咲.pdf');
  assert.deepEqual(t.totals[0], ['出勤日数', '1日']);
  assert.throws(() => A.buildTimesheet(m, 'だれか'), /いません/);
});

// ---------------------------------------------------------------------------
// 同梱のサンプルデータ
// ---------------------------------------------------------------------------

test('サンプル: CSV が generateSample と同じ中身', () => {
  const s = generateSample();
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'sample-data', f), 'utf8').trim().split('\n').length;
  assert.equal(read('punches.csv'), s.punches.length);
  assert.equal(read('staff.csv'), s.staff.length);
  assert.equal(read('shifts.csv'), s.shifts.length);
});

test('サンプル: わざと入れた出来事がそのとおりに集計される', () => {
  const s = generateSample();
  const m = A.buildMonth({ staffValues: s.staff, punchValues: s.punches, leaveValues: s.leaves, shiftValues: s.shifts, correctionValues: s.corrections, settingsValues: s.settings }, s.ym, { today: '2026-11-28' });
  assert.equal(m.people.length, 12); // 退職の1人は出ない
  assert.equal(m.stores.length, 4);
  assert.deepEqual(m.problems.map((p) => p.name + ' ' + p.date).sort(), ['小林 陽菜 2026-11-22', '佐藤 美咲 2026-11-20', '山本 由紀 2026-11-18'].sort());
  assert.equal(m.corrections.applied.length, 2);
  assert.equal(m.corrections.errors.length, 0);
  assert.equal(m.skipped.length, 1);
  const t = (n) => personOf(m, n).totals;
  assert.equal(t('高橋 健太').paidDays, 1);
  assert.equal(t('山本 由紀').paidDays, 0.5);
  assert.equal(t('山本 由紀').late, 0); // 午前半休の日は遅刻にしない
  assert.equal(t('松本 杏').absentDays, 1);
  assert.equal(t('渡辺 翔').late, 1);
  assert.equal(t('伊藤 さくら').supportDays, 1);
  assert.equal(t('田中 直樹').supportDays, 1);
  assert.equal(dayOf(m, '中村 大輔', '2026-11-10').entries[0].lateMin, 0); // 11:58 → 10:58 に直した
  assert.equal(dayOf(m, '渡辺 翔', '2026-11-14').entries[0].workMin != null, true); // 押し忘れた退勤を足した
});
