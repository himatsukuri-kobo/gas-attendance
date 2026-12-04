/**
 * 入口（メニュー・フォーム送信トリガー・ダイアログ）
 *
 * - onOpen: スプレッドシートを開くと「勤怠」メニューが出る
 * - onPunchSubmit: Google フォームから打刻が届いたときに動く（フォーム送信トリガー）。確かめて「打刻」シートに1行足す
 * - menuUpdateSummary: 月次集計・店舗別のシートを作り直す
 * - menuTimesheetPdf / menuAllTimesheets: 出勤簿の PDF を作る（Report.js）
 * - menuCorrect: 打刻を直すダイアログ（管理者だけ）。直した内容は「修正記録」に理由つきで残り、打刻シートそのものは書きかえない
 */

var FORM_TRIGGER_HANDLER = 'onPunchSubmit';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('勤怠')
    .addItem('初期設定（コピーしたら最初に1回）', 'initialSetup')
    .addSeparator()
    .addItem('今月の集計を更新する', 'menuUpdateThisMonth')
    .addItem('先月の集計を更新する', 'menuUpdateLastMonth')
    .addItem('月を選んで集計を更新する…', 'menuUpdatePickMonth')
    .addSeparator()
    .addItem('出勤簿の PDF を作る（1人）…', 'menuTimesheetPdf')
    .addItem('先月の出勤簿を全員ぶん PDF にする', 'menuAllTimesheets')
    .addItem('月を選んで出勤簿を全員ぶん PDF にする…', 'menuAllTimesheetsPickMonth')
    .addSeparator()
    .addItem('打刻を修正する…（管理者）', 'menuCorrect')
    .addSeparator()
    .addItem('打刻フォームを作る', 'createPunchForm')
    .addItem('フォームの選択肢を更新する（スタッフ・店舗）', 'updateFormChoices')
    .addItem('フォーム送信時の取り込みをオンにする', 'installFormTrigger')
    .addItem('はじめの設定（シートを作る・保護する）', 'setupSheets')
    .addToUi();
}

/**
 * 初期設定（テンプレートをコピーした人が最初に1回だけ動かす）
 * シートをそろえて保護 → 打刻フォームを作る（まだ無いときだけ）→ フォーム送信時の取り込みをオンにする。
 * トリガーとフォームはスプレッドシートのコピーについてこないので、ここでまとめて作る。
 */
function initialSetup() {
  // Excel（.xlsx）から取り込んだシートは、タイムゾーンが日本以外（米国など）になっていることがある。
  // そのままだとフォームの打刻の時刻がずれるので、最初に日本時間・日本語にそろえる
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Tokyo');
  ss.setSpreadsheetLocale('ja_JP');
  setupSheets();
  var id = PropertiesService.getDocumentProperties().getProperty('FORM_ID');
  var hasForm = false;
  if (id) { try { FormApp.openById(id); hasForm = true; } catch (e) { hasForm = false; } }
  if (!hasForm) createPunchForm();
  installFormTrigger();
}

// ---------------------------------------------------------------------------
// フォームから届いた打刻
// ---------------------------------------------------------------------------

/**
 * フォーム送信トリガー（スプレッドシートの「フォーム送信時」）から呼ばれる。
 * e.namedValues: { 'タイムスタンプ': ['2026/11/05 9:03:12'], '店舗': ['駅前店'], '名前': ['佐藤 美咲'], '打刻の種類': ['出勤'] }
 */
function onPunchSubmit(e) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var v = function (k) { return (e.namedValues[k] || [''])[0]; };
  var staff = parseStaff(readValues_(ss, SHEET.STAFF));
  var r = checkPunch({ at: v('タイムスタンプ'), store: v('店舗'), name: v('名前'), type: v('打刻の種類') }, staff);
  appendPunch_(ss, r.punch.at != null ? r.punch : { at: parseDateTime(new Date()), store: v('店舗'), name: v('名前'), type: v('打刻の種類') }, r.message);
}

function installFormTrigger() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === FORM_TRIGGER_HANDLER) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger(FORM_TRIGGER_HANDLER).forSpreadsheet(ss).onFormSubmit().create();
  toast_('フォームから打刻が届くと、確かめて「打刻」シートに足すようにしました。');
}

/** 打刻フォームを作り、このスプレッドシートにつなぐ（回答は「フォームの回答」シートにも残る） */
function createPunchForm() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settings = loadSettings_(ss);
  var form = FormApp.create((settings.company || '勤怠') + ' 打刻フォーム');
  form.setDescription('お店の共用パソコン・タブレットから、出勤・退勤・休憩のたびに送ってください。送った時刻が打刻の時刻になります。')
    .setConfirmationMessage('打刻しました。おつかれさまです。')
    .setAllowResponseEdits(false)
    .setLimitOneResponsePerUser(false);
  form.addListItem().setTitle('店舗').setRequired(true);
  form.addListItem().setTitle('名前').setRequired(true);
  form.addMultipleChoiceItem().setTitle('打刻の種類').setChoiceValues(PUNCH_TYPES).setRequired(true);
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  PropertiesService.getDocumentProperties().setProperty('FORM_ID', form.getId());
  updateFormChoices();
  SpreadsheetApp.getUi().alert('打刻フォームを作りました',
    '回答用のリンク:\n' + form.getPublishedUrl() + '\n\nお店の共用パソコンのブックマークに入れてください。続けて「フォーム送信時の取り込みをオンにする」を動かしてください。',
    SpreadsheetApp.getUi().ButtonSet.OK);
}

/** スタッフシートから、フォームの「店舗」「名前」の選択肢を作り直す（在籍の人だけ） */
function updateFormChoices() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var id = PropertiesService.getDocumentProperties().getProperty('FORM_ID');
  if (!id) throw new Error('先に「打刻フォームを作る」を動かしてください。');
  var form = FormApp.openById(id);
  var staff = parseStaff(readValues_(ss, SHEET.STAFF)).filter(function (s) { return s.active; });
  var lists = form.getItems(FormApp.ItemType.LIST).map(function (it) { return it.asListItem(); });
  lists.forEach(function (it) {
    if (it.getTitle() === '店舗') it.setChoiceValues(storesOf(staff));
    if (it.getTitle() === '名前') it.setChoiceValues(staff.map(function (s) { return s.name; }));
  });
  toast_('フォームの選択肢を更新しました（' + staff.length + '人）。');
}

// ---------------------------------------------------------------------------
// 集計
// ---------------------------------------------------------------------------

function monthKeyOffset_(offset) {
  var p = todayKey_().split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1 + offset, 1));
  return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2);
}

function menuUpdateThisMonth() { updateSummary_(monthKeyOffset_(0)); }
function menuUpdateLastMonth() { updateSummary_(monthKeyOffset_(-1)); }
function menuUpdatePickMonth() { var ym = askMonth_(); if (ym) updateSummary_(ym); }

/** 年月を聞く（例: 2026-11）。キャンセルや形が違うときは null */
function askMonth_() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('年月を選ぶ', '年月を「2026-11」の形で入れてください。', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return null;
  var m = String(res.getResponseText()).trim().replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).match(/^(\d{4})[-\/年.](\d{1,2})月?$/);
  if (!m || +m[2] < 1 || +m[2] > 12) { ui.alert('「2026-11」の形で入れてください。'); return null; }
  return m[1] + '-' + ('0' + m[2]).slice(-2);
}

function updateSummary_(ym) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var month = buildMonth(loadInput_(ss), ym, { today: todayKey_() });
  writeMonthRows_(ss, SHEET.SUMMARY, summaryRows(month));
  writeMonthRows_(ss, SHEET.STORE, storeSummaryRows(month));
  var notes = [];
  if (month.problems.length) notes.push('要確認 ' + month.problems.length + ' 件（打刻漏れなど）');
  if (month.corrections.errors.length) notes.push('当てられなかった修正 ' + month.corrections.errors.length + ' 件');
  if (month.skipped.length) notes.push('エラーで集計に入れていない打刻 ' + month.skipped.length + ' 件');
  toast_(formatMonth(ym) + ' の集計を更新しました。' + (notes.length ? notes.join('、') : '気になる点はありません。'));
}

// ---------------------------------------------------------------------------
// 打刻の修正（管理者だけ）
// ---------------------------------------------------------------------------

function menuCorrect() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var me = Session.getActiveUser().getEmail();
  if (!isManager(me, loadSettings_(ss))) {
    SpreadsheetApp.getUi().alert('打刻の修正', '打刻を直せるのは、設定シートの「管理者のメール」に入っている人だけです。店長に頼んでください。', SpreadsheetApp.getUi().ButtonSet.OK);
    return;
  }
  var staff = parseStaff(readValues_(ss, SHEET.STAFF)).filter(function (s) { return s.active; });
  var t = HtmlService.createTemplateFromFile('CorrectionDialog');
  t.names = staff.map(function (s) { return s.name; });
  t.types = PUNCH_TYPES;
  t.today = todayKey_();
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(420).setHeight(520), '打刻を修正する');
}

/**
 * ダイアログから呼ばれる。修正記録に1行足す（理由は必須）。
 * form: { name, date: 'yyyy-MM-dd', type, before: 'H:MM' | '', after: 'H:MM' | '', reason }
 */
function saveCorrection(form) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var me = Session.getActiveUser().getEmail();
  if (!isManager(me, loadSettings_(ss))) throw new Error('打刻を直せるのは管理者だけです。');
  var c = {
    name: form.name, date: toDateKey(form.date), type: form.type,
    before: parseClock(form.before), after: parseClock(form.after), reason: toHalfWidth(form.reason),
  };
  var err = validateCorrection(c);
  if (err) throw new Error(err);
  // 当てられるか先に確かめる（修正前の打刻が見つからない修正は記録しない）
  var input = loadInput_(ss);
  var trial = applyCorrections(parsePunches(input.punchValues).punches,
    parseCorrections(input.correctionValues).corrections.concat([Object.assign({ key: nameKey(c.name), at: Date.now(), row: 0 }, c)]),
    parseStaff(input.staffValues));
  var mine = trial.errors.filter(function (e) { return e.row === 0; });
  if (mine.length) throw new Error(mine[0].message);
  ss.getSheetByName(SHEET.CORRECTION).appendRow([
    formatDateTime(parseDateTime(new Date())), me, c.name, c.date.replace(/-/g, '/'), c.type,
    form.before || '', form.after || '', c.reason,
  ]);
  return '修正記録に残しました。集計を更新すると反映されます。';
}

function toast_(msg) {
  SpreadsheetApp.getActiveSpreadsheet().toast(msg, '勤怠', 8);
}
