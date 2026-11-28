/* tools/shot-v80.js —— V8.0 截图（Playwright/Edge，需先起 8750 服务指向 V8.0 目录）
 *   V8.0 新增「基础知识」板块，截图围绕"内容是否立得住"：
 *     ① 板块全貌（左侧章节树 + 右侧正文 + 实验室），说明"独占主列、左侧参数栏保留"
 *     ② 第 4 章（算法与推导）—— 公式密度最高的一章
 *     ③ 实验室 4 · 折射声线族（影区 / 会聚区）
 *     ④ 实验室 8 · 抛物方程实算 TL 场（真算，与仿真内核同源）
 *     ⑤ 实验室 7 · Pekeris 模态
 *     ⑥ 实验室 6 · 海底反射损失
 *     ⑦ 亮色主题下的同一版块（配色是否仍可读）
 * 用法：python -m http.server 8750 & node tools/shot-v80.js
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
  await page.waitForTimeout(500);
  const bb = await el.boundingBox();
  await page.screenshot({ path: OUT + file, clip: bb });
  console.log('  ✓ ' + file + '  ' + Math.round(bb.width) + 'x' + Math.round(bb.height));
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 } });
  const errs = [];
  page.on('pageerror', e => errs.push('[pageerror] ' + e.message));
  await page.goto('http://127.0.0.1:' + PORT + '/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 120000 });
  console.log('version=' + (await page.evaluate(() => window.OAS.version)));

  await page.evaluate(() => document.querySelector('.stab[data-pane="kb"]').click());
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.OAS_API.kbChapter('c2'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: OUT + 'V8.0_基础知识板块_全貌.png' });
  console.log('  ✓ V8.0_基础知识板块_全貌.png');

  await page.evaluate(() => window.OAS_API.kbChapter('c4'));
  await page.waitForTimeout(700);
  await page.evaluate(() => { document.getElementById('kb-main').scrollTop = 0; });
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUT + 'V8.0_第4章_算法与公式推导.png' });
  console.log('  ✓ V8.0_第4章_算法与公式推导.png');

  await shotLab(page, 'ray', 'c2', 'V8.0_实验室4_折射声线族_影区与会聚区.png');
  await shotLab(page, 'pe', 'c4', 'V8.0_实验室8_抛物方程实算TL场.png');
  await shotLab(page, 'mode', 'c4', 'V8.0_实验室7_Pekeris模态.png');
  await shotLab(page, 'bottom', 'c3', 'V8.0_实验室6_海底反射损失.png');

  // 亮色主题
  await page.evaluate(() => {
    const b = document.querySelector('#theme-switch button[data-theme="light"]');
    if (b) b.click();
    window.OAS_API.kbChapter('c2');
  });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: OUT + 'V8.0_基础知识_亮色主题.png' });
  console.log('  ✓ V8.0_基础知识_亮色主题.png');
  await page.evaluate(() => { const b = document.querySelector('#theme-switch button[data-theme="dark"]'); if (b) b.click(); });

  const info = await page.evaluate(() => window.OAS_API.kbInfo());
  console.log('KB: ' + info.chapters + ' 章 / ' + info.labs + ' 实验室 / 已建 ' + info.built);
  console.log('ERRORS: ' + (errs.length ? errs.join('\n') : 'none'));
  await browser.close();
})();
