/* tools/shot-v80-mobile.js —— V8.0「基础知识」手机看图专用截图
 *   与 shot-v80.js 的区别：deviceScaleFactor=2（手机放大看字不糊），
 *   文件名统一前缀 V8.0_手机_，只拍知识板块的 7 个关键画面。
 * 用法：python -m http.server 8750 & node tools/shot-v80-mobile.js
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-22/node_modules/@playwright/cli/node_modules/playwright-core';
const ALT = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(require('fs').existsSync(PW) ? PW : ALT);
const OUT = 'docs/screenshots/';
const PORT = process.env.PORT || 8750;

async function shotLab(page, id, chap, file) {
  await page.evaluate(c => window.OAS_API.kbChapter(c), chap);
  await page.waitForTimeout(450);
  const el = await page.$('[data-lab="' + id + '"]');
  if (!el) throw new Error('缺实验室 ' + id);
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(520);
  const bb = await el.boundingBox();
  await page.screenshot({ path: OUT + file, clip: bb });
  console.log('  ok ' + file + '  ' + Math.round(bb.width) + 'x' + Math.round(bb.height));
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 }, deviceScaleFactor: 2 });
  const errs = [];
  page.on('pageerror', e => errs.push('[pageerror] ' + e.message));
  await page.goto('http://127.0.0.1:' + PORT + '/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 120000 });
  console.log('version=' + (await page.evaluate(() => window.OAS.version)));

  await page.evaluate(() => document.querySelector('.stab[data-pane="kb"]').click());
  await page.waitForTimeout(1200);

  // ① 全貌（第 2 章：海洋环境的影响，正文 + 实验室同屏）
  await page.evaluate(() => window.OAS_API.kbChapter('c2'));
  await page.waitForTimeout(800);
  await page.evaluate(() => { document.getElementById('kb-main').scrollTop = 0; });
  await page.waitForTimeout(350);
  await page.screenshot({ path: OUT + 'V8.0_手机_1_板块全貌.png' });
  console.log('  ok V8.0_手机_1_板块全貌.png');

  // ② 第 4 章：算法与公式推导（公式密度最高）
  await page.evaluate(() => window.OAS_API.kbChapter('c4'));
  await page.waitForTimeout(700);
  await page.evaluate(() => { document.getElementById('kb-main').scrollTop = 0; });
  await page.waitForTimeout(350);
  await page.screenshot({ path: OUT + 'V8.0_手机_2_第4章公式推导.png' });
  console.log('  ok V8.0_手机_2_第4章公式推导.png');

  // ③ 实验室 3：Munk 声道剖面（参数-曲线联动的典型）
  await shotLab(page, 'munk', 'c2', 'V8.0_手机_3_实验室_Munk深海声道.png');
  // ④ 实验室 4：折射声线族（影区 / 会聚区）
  await shotLab(page, 'ray', 'c2', 'V8.0_手机_4_实验室_折射声线与影区.png');
  // ⑤ 实验室 8：抛物方程实算 TL 场
  await shotLab(page, 'pe', 'c4', 'V8.0_手机_5_实验室_抛物方程TL场.png');
  // ⑥ 实验室 7：Pekeris 模态
  await shotLab(page, 'mode', 'c4', 'V8.0_手机_6_实验室_Pekeris模态.png');

  // ⑦ 亮色主题全貌
  await page.evaluate(() => {
    const b = document.querySelector('#theme-switch button[data-theme="light"]');
    if (b) b.click();
    window.OAS_API.kbChapter('c2');
  });
  await page.waitForTimeout(1100);
  await page.evaluate(() => { document.getElementById('kb-main').scrollTop = 0; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + 'V8.0_手机_7_亮色主题.png' });
  console.log('  ok V8.0_手机_7_亮色主题.png');
  await page.evaluate(() => { const b = document.querySelector('#theme-switch button[data-theme="dark"]'); if (b) b.click(); });

  const info = await page.evaluate(() => window.OAS_API.kbInfo());
  console.log('KB: ' + info.chapters + ' 章 / ' + info.labs + ' 实验室');
  console.log('ERRORS: ' + (errs.length ? errs.join('\n') : 'none'));
  await browser.close();
})();
