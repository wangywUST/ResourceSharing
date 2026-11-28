/* tools/shot-v75.js —— V7.5 截图（Playwright/Edge，需先起 8745 服务指向 V7.5 目录）
 *   ① 板块③水平切面 · 不透明度 100%（默认不透明，与 V7.4 观感一致）
 *   ② 同一画面 · 不透明度 40%（透视出网格地形与模型）
 *   ③ 被探范围图 · 不透明度 30%（语义三色半透明，仍能看穿结构）
 *   ④ 下栏 2D 切面卡片 · 不透明度 100% 与 25% 对比（同一裁切区域的像素差）
 *   ⑤ 左下角「图幅不透明度」浮层特写（滑条 + 读数 + 标签随图切换）
 * 用法：python -m http.server 8745 & node tools/shot-v75.js
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-22/node_modules/@playwright/cli/node_modules/playwright-core';
const ALT = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(require('fs').existsSync(PW) ? PW : ALT);
const OUT = 'docs/screenshots/';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:8745/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  await page.evaluate(() => {
    const ST = window.OAS_STATE, O = window.OAS;
    O.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 8; ST.cfg.maxRange = 40000;
    ST.view.sigNoise = false; ST.view.sigCoherent = true; ST.view.sigT = 1;
    const s0 = ST.sources[0];
    s0.depth = 60; s0.freq = 250; s0.bandwidth = 900; s0.sl = 160; s0.directivity = 'omni';
    ST.sources.forEach((s, i) => { if (i > 0) s.enabled = false; });
    const rx = ST.receivers[0], G = window.OAS.Geo;
    rx.lon = +(((ST.region.lonMin + ST.region.lonMax) / 2)).toFixed(4);
    rx.lat = +(((ST.region.latMin + ST.region.latMax) / 2)).toFixed(4);
    rx.type = 'point'; rx.depth = 100;
    const pt = G.polarToLonLat(rx.lon, rx.lat, 135 * Math.PI / 180, 18000);
    s0.lon = +pt.lon.toFixed(5); s0.lat = +pt.lat.toFixed(5);
    window.OAS_API.run();
  });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.field), null, { timeout: 180000 });
  await page.waitForTimeout(800);

  // 板块③ + 水平切面 + 俯视 + 关海面图（水平切面铺满视野，最能看清"透不透"）
  await page.evaluate(() => {
    document.querySelector('.stab[data-pane="core"]').click();
    window.OAS_API.setPlotMode('slice');
  });
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    const hor = document.querySelector('[data-slicetype="horizontal"]');
    if (hor && !hor.classList.contains('on')) hor.click();
    const sea = document.getElementById('btn-sea-core');
    if (sea && sea.classList.contains('on')) sea.click();
    const top = document.querySelector('#pane-core [data-cam="top"]');
    if (top) top.click();
    window.OAS_API.setPlotAlpha(1);
  });
  await page.waitForTimeout(1100);
  const a0 = await page.evaluate(() => JSON.stringify(window.OAS_API.plotAlpha()));
  console.log('[①] 默认 = ' + a0);
  await page.screenshot({ path: OUT + 'V7.5_不透明度100_默认不透明.png' });

  // ---------- ② 40% ----------
  await page.evaluate(() => window.OAS_API.setPlotAlpha(0.4));
  await page.waitForTimeout(1000);
  console.log('[②] 40% = ' + await page.evaluate(() => JSON.stringify(window.OAS_API.plotAlpha())));
  await page.screenshot({ path: OUT + 'V7.5_不透明度40_透视地形.png' });

  // ---------- ⑤ 浮层特写（声场分布图标签） ----------
  await page.evaluate(() => window.OAS_API.setPlotAlpha(0.45));
  await page.waitForTimeout(600);
  const fb = await page.evaluate(() => {
    const r = document.getElementById('alpha-float').getBoundingClientRect();
    return { x: Math.round(r.x) - 12, y: Math.round(r.y) - 12, width: Math.round(r.width) + 24, height: Math.round(r.height) + 24 };
  });
  await page.screenshot({ path: OUT + 'V7.5_浮层滑条_声场分布图.png', clip: fb });

  // ---------- ③ 被探范围图 30% ----------
  await page.evaluate(() => window.OAS_API.coverageToggle(true));
  await page.waitForTimeout(1400);
  await page.evaluate(() => window.OAS_API.setPlotAlpha(0.3));
  await page.waitForTimeout(900);
  console.log('[③] 被探范围 30% = ' + await page.evaluate(() => JSON.stringify(window.OAS_API.plotAlpha())));
  await page.screenshot({ path: OUT + 'V7.5_被探范围图_不透明度30.png' });
  const fb2 = await page.evaluate(() => {
    const r = document.getElementById('alpha-float').getBoundingClientRect();
    return { x: Math.round(r.x) - 12, y: Math.round(r.y) - 12, width: Math.round(r.width) + 24, height: Math.round(r.height) + 24 };
  });
  await page.screenshot({ path: OUT + 'V7.5_浮层滑条_被探范围图.png', clip: fb2 });

  // ---------- ④ 2D 卡片 100% vs 25%（同区域裁切，像素差） ----------
  await page.evaluate(() => { window.OAS_API.coverageToggle(false); window.OAS_API.setPlotAlpha(1); });
  await page.waitForTimeout(1200);
  const cbx = await page.evaluate(() => {
    const r = document.getElementById('card-main').getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  });
  const s100 = await page.screenshot({ clip: cbx });
  await page.screenshot({ path: OUT + 'V7.5_2D切面_不透明度100.png', clip: cbx });
  await page.evaluate(() => window.OAS_API.setPlotAlpha(0.25));
  await page.waitForTimeout(1000);
  const s025 = await page.screenshot({ clip: cbx });
  await page.screenshot({ path: OUT + 'V7.5_2D切面_不透明度25.png', clip: cbx });
  const d = await page.evaluate(async ([a, b]) => {
    const load = src => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.src = 'data:image/png;base64,' + src; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const c1 = document.createElement('canvas'), c2 = document.createElement('canvas');
    c1.width = ia.width; c1.height = ia.height; c2.width = ia.width; c2.height = ia.height;
    const x1 = c1.getContext('2d'), x2 = c2.getContext('2d');
    x1.drawImage(ia, 0, 0); x2.drawImage(ib, 0, 0);
    const d1 = x1.getImageData(0, 0, ia.width, ia.height).data, d2 = x2.getImageData(0, 0, ia.width, ia.height).data;
    let n = 0, big = 0;
    for (let i = 0; i < d1.length; i += 4) {
      const dd = Math.abs(d1[i] - d2[i]) + Math.abs(d1[i + 1] - d2[i + 1]) + Math.abs(d1[i + 2] - d2[i + 2]);
      if (dd > 8) n++; if (dd > 40) big++;
    }
    return { total: ia.width * ia.height, changed: n, ratio: +(n / (ia.width * ia.height)).toFixed(3), big };
  }, [s100.toString('base64'), s025.toString('base64')]);
  console.log('[④] 2D 像素差 = ' + JSON.stringify(d));

  await page.evaluate(() => window.OAS_API.setPlotAlpha(1));
  await page.waitForTimeout(500);
  console.log('[done]');
  await browser.close();
})();
