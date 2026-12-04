/**
 * シートの読み書き（GAS の API を使う部分）
 */

var SHEET = {
  PUNCH: '打刻',
  STAFF: 'スタッフ',
  LEAVE: '休暇',
  SHIFT: 'シフト',
  CORRECTION: '修正記録',
  SETTINGS: '設定',
  SUMMARY: '月次集計',
  STORE: '店舗別',
};

/** 設定シートの初期値（項目, 値, 説明） */
var DEFAULT_SETTINGS_ROWS = [
  ['項目', '値', '説明'],
  ['会社名', '', '出勤簿の右上に出す名前'],
  ['管理者のメール', '', '修正記録・設定・スタッフ・打刻のシートを直せる人（カンマ区切り）。はじめの設定で、この人だけが直せるように保護します'],
  ['1日の所定労働時間', 8, 'これを超えた分を残業として数える（時間）'],
  ['遅刻・早退の猶予（分）', 0, 'この分数までの遅れ・早上がりは数えない'],
  ['PDF保存フォルダID', '', '出勤簿の PDF を置く Google ドライブのフォルダ ID。空ならマイドライブ直下'],
];

var HEADERS = {};
HEADERS[SHEET.PUNCH] = ['タイムスタンプ', '店舗', '名前', '打刻の種類', '確認'];
HEADERS[SHEET.STAFF] = ['名前', '所属店舗', '雇用区分', '状態', '始業', '終業', 'メール'];
HEADERS[SHEET.LEAVE] = ['日付', '名前', '区分', 'メモ'];
HEADERS[SHEET.SHIFT] = ['日付', '名前', '店舗', '開始', '終了'];
HEADERS[SHEET.CORRECTION] = ['記録日時', '修正した人', '名前', '日付', '打刻の種類', '修正前', '修正後', '理由'];

/** 管理者だけが直せるようにするシート */
var PROTECTED_SHEETS = [SHEET.PUNCH, SHEET.STAFF, SHEET.CORRECTION, SHEET.SETTINGS];

/**
 * はじめの設定: 足りないシートを作り、管理者だけが直せるように保護する。
 * すでにあるシートの中身はさわらない（お客さんが入れた内容を消さないため）。
 */
function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var made = [];
  Object.keys(HEADERS).forEach(function (name) {
    if (ss.getSheetByName(name)) return;
    var sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold').setBackground('#e8eaed');
    sh.setFrozenRows(1);
    made.push(name);
  });
  if (!ss.getSheetByName(SHEET.SETTINGS)) {
    var s = ss.insertSheet(SHEET.SETTINGS);
    s.getRange(1, 1, DEFAULT_SETTINGS_ROWS.length, 3).setValues(DEFAULT_SETTINGS_ROWS);
    s.getRange('A1:C1').setFontWeight('bold').setBackground('#e8eaed');
    s.getRange('C2:C').setFontColor('#5f6368');
    s.setColumnWidth(1, 170).setColumnWidth(2, 320).setColumnWidth(3, 460);
    s.setFrozenRows(1);
    made.push(SHEET.SETTINGS);
  }
  // 休暇の区分は選ぶだけにする（いま作ったシートだけ。列の並びが分かっているため）
  if (made.indexOf(SHEET.LEAVE) >= 0) ss.getSheetByName(SHEET.LEAVE).getRange('C2:C').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(LEAVE_TYPES), true).build());

  var settings = loadSettings_(ss);
  var protectedNames = protectSheets_(ss, settings);
  var msg = (made.length ? made.join('・') + ' のシートを作りました。' : '必要なシートはそろっています。') + '\n\n';
  msg += settings.managers.length
    ? protectedNames.join('・') + ' のシートは、管理者（' + settings.managers.join(', ') + '）だけが直せるようにしました。'
    : '設定シートの「管理者のメール」を入れてから、もう一度「はじめの設定」を動かすと、修正記録などのシートを管理者だけが直せるようにします。';
  SpreadsheetApp.getUi().alert('はじめの設定', msg, SpreadsheetApp.getUi().ButtonSet.OK);
}

/** 管理者だけが直せるように保護する（スプレッドシートの持ち主は外せない） */
function protectSheets_(ss, settings) {
  if (settings.managers.length === 0) return [];
  var done = [];
  PROTECTED_SHEETS.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) return;
    var p = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET)[0] || sh.protect();
    p.setDescription('勤怠: 管理者だけが直せる（' + name + '）');
    p.addEditors(settings.managers);
    var keep = settings.managers.concat([String(ss.getOwner() ? ss.getOwner().getEmail() : '').toLowerCase()]);
    var others = p.getEditors().filter(function (u) { return keep.indexOf(u.getEmail().toLowerCase()) < 0; });
    if (others.length) p.removeEditors(others);
    if (p.canDomainEdit()) p.setDomainEdit(false);
    done.push(name);
  });
  return done;
}

function readValues_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() === 0) return [];
  return sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
}

/** buildMonth に渡す形でシートを読む */
function loadInput_(ss) {
  return {
    staffValues: readValues_(ss, SHEET.STAFF),
    punchValues: readValues_(ss, SHEET.PUNCH),
    leaveValues: readValues_(ss, SHEET.LEAVE),
    shiftValues: readValues_(ss, SHEET.SHIFT),
    correctionValues: readValues_(ss, SHEET.CORRECTION),
    settingsValues: readValues_(ss, SHEET.SETTINGS),
  };
}

function loadSettings_(ss) {
  return resolveSettings(parseSettings(readValues_(ss, SHEET.SETTINGS)));
}

/** 今日（スクリプトのタイムゾーン = 日本時間）の 'yyyy-MM-dd' */
function todayKey_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
}

/**
 * 集計シートを書く。同じ年月の行は消してから書く（ほかの月の行は残す）
 */
function writeMonthRows_(ss, name, rows) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var label = rows.length > 1 ? rows[1][0] : null;
  var old = sh.getLastRow() > 0 ? sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues() : [];
  var keep = old.slice(1).filter(function (r) { return r[0] !== label; });
  var all = [rows[0]].concat(keep, rows.slice(1));
  sh.clearContents();
  sh.getRange(1, 1, all.length, rows[0].length).setValues(all);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold').setBackground('#e8eaed');
  sh.setFrozenRows(1);
  // 要確認（最後の列）が 1 以上の行を赤く
  var last = rows[0].length;
  sh.getRange(2, 1, Math.max(1, all.length - 1), last).setBackground(null);
  all.slice(1).forEach(function (r, i) {
    if (Number(r[last - 1]) > 0) sh.getRange(i + 2, 1, 1, last).setBackground('#fce8e6');
  });
}

/** 打刻を1行足す（フォームから・修正のダイアログから） */
function appendPunch_(ss, punch, check) {
  var sh = ss.getSheetByName(SHEET.PUNCH);
  sh.appendRow([formatDateTime(punch.at), punch.store, punch.name, punch.type, check]);
  if (check !== 'OK') sh.getRange(sh.getLastRow(), 1, 1, 5).setBackground('#fce8e6');
}
