// ブラウザのデモ（site/demos/gas-attendance/）を Playwright で動かして、スクリーンショットを撮る。
//   npm i --no-save playwright && npx playwright install chromium   # はじめの1回
//   npm run screenshots
// 出力先: docs/screenshots/*.png（README・ポートフォリオの画像に使う）
// デモの時計は 2026/11/28 15:55 に止めて撮る（毎回同じ画像になるように）
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(here, '../../../site');
const outDir = path.resolve(here, '../docs/screenshots');
await mkdir(outDir, { recursive: true });

// site/ をそのまま配る小さなサーバー（ES モジュールは file:// では読めないため）
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  try {
    const body = await readFile(path.join(siteDir, p));
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/demos/gas-attendance/`;

const browser = await chromium.launch({ args: ['--lang=ja-JP'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'ja-JP' });
await page.clock.setFixedTime(new Date(2026, 10, 28, 15, 55, 0));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(outDir, name) }); console.log('docs/screenshots/' + name); };
const open = async (sheet) => { await page.goto(url + '#/' + encodeURIComponent(sheet)); await page.waitForSelector('.sk-grid'); };

await open('月次集計');
await shot('01-summary.png');

await open('出勤簿');
await page.selectOption('.at-top select', '田中 直樹');
await shot('02-timesheet.png');

await page.getByRole('button', { name: 'この人の出勤簿を PDF にする' }).click();
await page.waitForSelector('.ts-page');
await page.waitForTimeout(600);
await shot('03-timesheet-pdf.png');
await page.keyboard.press('Escape');

// 打刻: さくら通り店の渡辺さん（16:00〜）が駅前店へ応援に出勤
await open('打刻');
await page.selectOption('.at-left select >> nth=0', '駅前店');
await page.selectOption('.at-left select >> nth=1', '渡辺 翔');
await page.getByRole('button', { name: '出勤', exact: true }).click();
await page.locator('.at-submit').click();
await page.waitForSelector('.at-result:not([hidden])');
await page.waitForTimeout(1200);
await page.getByRole('button', { name: 'いちばん下へ' }).click();
await shot('04-punch.png');

// 修正: 11/20 の佐藤さんの退勤の押し忘れ
await open('月次集計');
await page.locator('.at-problem', { hasText: '佐藤 美咲' }).getByRole('button', { name: '修正する' }).click();
await page.waitForSelector('.at-form');
await page.locator('.at-form input').fill('18:12');
await page.locator('.at-form textarea').fill('退勤の押し忘れ。本人とレジ締めの記録で 18:12 に上がったことを確認');
await shot('05-correction.png');

// 修正を保存すると、要確認が消えて出勤簿に「修正あり」が出る（撮らずに確かめる）
await page.getByRole('button', { name: '修正記録に残す' }).click();
await page.waitForSelector('.at-form', { state: 'detached' });
await page.waitForTimeout(500);
const row = await page.locator('.sk-grid tr', { hasText: '11/20' }).first().innerText();
if (!/18:12/.test(row) || !/修正あり/.test(row)) errors.push('修正が出勤簿に反映されていません: ' + row);
if (await page.locator('.at-problem', { hasText: '佐藤 美咲' }).count()) errors.push('修正したのに要確認が残っています');

// スタッフとして操作すると、修正のダイアログは開けない（撮らずに確かめる）
await page.locator('.sk-switch').click();
await page.getByRole('button', { name: '打刻を修正する', exact: true }).first().click();
if (!(await page.getByText('打刻を直せるのは、設定シートの「管理者のメール」').count())) errors.push('スタッフでも修正のダイアログが開いてしまいます');

await open('店舗別');
await shot('06-store.png');

await browser.close();
server.close();
if (errors.length) { console.error('ページのエラー:\n' + errors.join('\n')); process.exit(1); }
