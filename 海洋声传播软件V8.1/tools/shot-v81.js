/* tools/shot-v81.js —— V8.1 交付截图
 *   ① 声场分析板块：5 点测距，读数落在视口浮层，工具行按钮齐全
 *   ② 三维地形板块：同上
 *   ③ 参数面板：几何扩展默认「可调扩展 15·log r」
 *   ④ 1280 窄屏对比图（旧 vs 新）：由 _measure_before_core.png / _measure_after_core.png 拼
 * 用法：python -m http.server 8761 & node tools/shot-v81.js
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-22/node_modules/@playwright/cli/node_modules/playwright-core';
const ALT = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(require('fs').existsSync(PW) ? PW : ALT);
const OUT = 'docs/screenshots/';
const PORT = process.env.PORT || 8761;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://127.0.0.1:' + PORT + '/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 120000 });
  console.log('version=' + (await page.evaluate(() => window.OAS.version)));

  const pts = () => {
    const r = window.OAS_STATE.region, w = r.lonMax - r.lonMin, h = r.latMax - r.latMin;
    return [[0.12, 0.18], [0.38, 0.32], [0.66, 0.50], [0.42, 0.74], [0.82, 0.78]]
      .map(p => [r.lonMin + w * p[0], r.latMin + h * p[1]]);
  };

  for (const [pane, which, file] of [['core', 'core', 'V8.1_测距读数_声场分析板块.png'],
                                     ['terrain', 'terrain', 'V8.1_测距读数_三维地形板块.png']]) {
    await page.evaluate(p => window.OAS_API.setStagePane(p), pane);
    await page.waitForTimeout(1000);
    await page.evaluate(w => {
      window.OAS_API.measureClear(w);
      const r = window.OAS_STATE.region, ww = r.lonMax - r.lonMin, hh = r.latMax - r.latMin;
      [[0.12, 0.18], [0.38, 0.32], [0.66, 0.50], [0.42, 0.74], [0.82, 0.78]]
        .forEach(p => window.OAS_API.measureAdd(w, r.lonMin + ww * p[0], r.latMin + hh * p[1]));
    }, which);
    await page.waitForTimeout(800);
    await page.screenshot({ path: OUT + file });
    console.log('  ok ' + file);
  }

  // 参数面板：几何扩展行
  await page.evaluate(() => {
    window.OAS_API.setStagePane('core');
    const tab = document.querySelector('#tabbar button[data-tab]');
    const t2 = Array.prototype.slice.call(document.querySelectorAll('#tabbar button[data-tab]'))
      .find(b => /传播模型/.test(b.textContent));
    if (t2) t2.click();
  });
  await page.waitForTimeout(700);
  const clip = await page.evaluate(() => {
    const rows = Array.prototype.slice.call(document.querySelectorAll('.param-row'));
    const row = rows.find(r => {
      const lb = r.querySelector('.param-label');
      return lb && lb.textContent.replace(/\s/g, '') === '几何扩展';
    });
    if (!row) return null;
    row.scrollIntoView({ block: 'center' });
    return true;
  });
  if (clip) {
    await page.waitForTimeout(600);
    const b2 = await page.evaluate(() => {
      const rows = Array.prototype.slice.call(document.querySelectorAll('.param-row'));
      const i = rows.findIndex(r => {
        const lb = r.querySelector('.param-label');
        return lb && lb.textContent.replace(/\s/g, '') === '几何扩展';
      });
      if (i < 0) return null;
      const r0 = rows[i].getBoundingClientRect();
      // 连带下一行（扩展系数 n）+ 上面一行做上下文
      const rPrev = rows[i - 1] ? rows[i - 1].getBoundingClientRect() : r0;
      const rNext = rows[i + 1] ? rows[i + 1].getBoundingClientRect() : r0;
      const panel = rows[i].closest('#side-body, .side-body, .param-panel, #sidebar') || rows[i].parentElement;
      const pr = panel.getBoundingClientRect();
      const top = Math.min(rPrev.top, r0.top) - 34;
      const bottom = Math.max(rNext.bottom, r0.bottom) + 12;
      return {
        x: Math.max(0, pr.left),
        y: Math.max(0, top),
        width: pr.width,
        height: Math.min(bottom - top, 400)
      };
    });
    if (b2) {
      await page.screenshot({ path: OUT + 'V8.1_参数面板_几何扩展默认15logr.png', clip: b2 });
      console.log('  ok V8.1_参数面板_几何扩展默认15logr.png ' + Math.round(b2.width) + 'x' + Math.round(b2.height));
    } else console.log('  !! 定位失败');
  } else console.log('  !! 未找到几何扩展行');

  console.log('ERRORS: ' + (errs.length ? errs.join(' | ') : 'none'));
  await browser.close();
})();
