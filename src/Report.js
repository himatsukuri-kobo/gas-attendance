/**
 * 出勤簿の PDF（GAS の API を使う部分）
 *
 * 一時的なシート「_出勤簿出力」に表を書き、そのシートだけを A4 縦の PDF にして Google ドライブに置く。
 * 一時シートは最後に消す。表の中身は Attendance.js の buildTimesheet が作る。
 */

var OUTPUT_SHEET_NAME = '_出勤簿出力';

/** メニュー: 名前と年月を聞いて、1人ぶんの出勤簿を作る */
function menuTimesheetPdf() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('出勤簿の PDF を作る', '名前を入れてください（例: 佐藤 美咲）。先月ぶんを作ります。', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ym = monthKeyOffset_(-1);
  var month = buildMonth(loadInput_(ss), ym, { today: todayKey_() });
  var file = saveTimesheetPdf_(ss, month, res.getResponseText());
  ui.alert('出勤簿を作りました', file.getName() + '\n' + file.getUrl(), ui.ButtonSet.OK);
}

/** メニュー: 先月の出勤簿を、出勤のあった全員ぶん作る */
function menuAllTimesheets() { allTimesheets_(monthKeyOffset_(-1)); }

/** メニュー: 年月を聞いて、その月の出勤簿を全員ぶん作る */
function menuAllTimesheetsPickMonth() { var ym = askMonth_(); if (ym) allTimesheets_(ym); }

function allTimesheets_(ym) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var month = buildMonth(loadInput_(ss), ym, { today: todayKey_() });
  var made = [];
  month.people.forEach(function (pp) {
    if (pp.totals.workDays === 0 && pp.totals.paidDays === 0) return;
    made.push(saveTimesheetPdf_(ss, month, pp.person.name).getName());
  });
  SpreadsheetApp.getUi().alert('出勤簿を作りました', formatMonth(ym) + ' の出勤簿 ' + made.length + ' 人ぶん:\n' + made.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}

function saveTimesheetPdf_(ss, month, name) {
  var sheet = buildTimesheet(month, name);
  var blob = createTimesheetPdf_(ss, sheet).setName(sheet.fileName);
  var folder = month.settings.folderId ? DriveApp.getFolderById(month.settings.folderId) : DriveApp.getRootFolder();
  return folder.createFile(blob);
}

/** 出勤簿の表を一時シートに書いて、PDF にする */
function createTimesheetPdf_(ss, t) {
  var old = ss.getSheetByName(OUTPUT_SHEET_NAME);
  if (old) ss.deleteSheet(old);
  var sh = ss.insertSheet(OUTPUT_SHEET_NAME);
  try {
    var cols = t.header.length;
    sh.getRange(1, 1).setValue(t.title).setFontSize(16).setFontWeight('bold');
    sh.getRange(1, cols - 2, 1, 3).merge().setValue(t.company).setHorizontalAlignment('right');
    var info = t.info.map(function (kv) { return kv[0] + ': ' + kv[1]; }).join('　　');
    sh.getRange(2, 1, 1, cols).merge().setValue(info);
    var top = 4;
    sh.getRange(top, 1, 1, cols).setValues([t.header]).setFontWeight('bold').setBackground('#1a73e8').setFontColor('#ffffff');
    sh.getRange(top + 1, 1, t.rows.length, cols).setValues(t.rows).setNumberFormat('@');
    var table = sh.getRange(top, 1, t.rows.length + 1, cols);
    table.setBorder(true, true, true, true, true, true, '#dadce0', SpreadsheetApp.BorderStyle.SOLID).setFontSize(9);
    sh.getRange(top + 1, 4, t.rows.length, 6).setHorizontalAlignment('right');
    // 区分・メモ（要確認の理由など）は折り返して、右で切れないようにする
    sh.getRange(top + 1, cols, t.rows.length, 1).setWrap(true);
    t.rows.forEach(function (r, i) {
      if (r[1] === '土' || r[1] === '日') sh.getRange(top + 1 + i, 1, 1, cols).setBackground('#f8f9fa');
      if (r[9].indexOf('要確認') >= 0) sh.getRange(top + 1 + i, 10).setFontColor('#c5221f');
    });
    var sumRow = top + t.rows.length + 2;
    // 合計は1行に1つの結合セルで並べる（列ごとに分けると、細い列で数字が切れるため）
    var line = function (kvs) { return kvs.map(function (kv) { return kv[0] + ' ' + kv[1]; }).join('　　'); };
    sh.getRange(sumRow, 1, 1, cols).merge().setValue(line(t.totals.slice(0, 5))).setFontWeight('bold');
    sh.getRange(sumRow + 1, 1, 1, cols).merge().setValue(line(t.totals.slice(5))).setFontWeight('bold');
    sh.getRange(sumRow + 3, 7, 1, 4).setValues([['本人の確認', '', '店長の確認', '']]);
    sh.getRange(sumRow + 3, 7, 2, 4).setBorder(true, true, true, true, true, true);
    [70, 34, 90, 90, 50, 50, 50, 50, 50, 200].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
    SpreadsheetApp.flush();
    return exportSheetAsPdf_(ss, sh);
  } finally {
    ss.deleteSheet(sh);
  }
}

/** シート1枚を A4 縦・幅に合わせて PDF にする */
function exportSheetAsPdf_(ss, sh) {
  var params = {
    format: 'pdf', gid: sh.getSheetId(), size: 'A4', portrait: 'true', fitw: 'true', gridlines: 'false',
    printtitle: 'false', sheetnames: 'false', pagenum: 'UNDEFINED', fzr: 'false',
    top_margin: '0.5', bottom_margin: '0.5', left_margin: '0.5', right_margin: '0.5',
    r1: 0, c1: 0, r2: sh.getLastRow(), c2: sh.getLastColumn(),
  };
  var query = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
  var url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?' + query;
  var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('PDF を作れませんでした（HTTP ' + res.getResponseCode() + '）');
  return res.getBlob().setContentType('application/pdf');
}
