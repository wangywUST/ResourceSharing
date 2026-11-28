/* tools/shot-v71.js —— V7.1 截图（Playwright/Edge，需先起 8743 服务指向 V7.1 目录）
 *   ① 板块③ 被探范围关闭：工具按钮为「被探范围」（原「覆盖」改名），浮层隐藏
 *   ② 板块③ 被探范围开启（垂直切面）：声场去饱和 + 三色分区 + 白线盲区圈（切面内，海面无贴图）
 *   ③ 板块③ 水平切面：以声源为中心的近探远盲分区
 *   ④ 2D 声场切面主图：分区色罩 + 白线盲区圈 + 深色虚线可探测边界
 *   ⑤ 色罩透明度 90%：分区完全盖过声场（滑杆联动）
 *   ⑥ 评估面板：被探范围判定小节（按钮口径更新）
 * 用法：python -m http.server 8743 & node tools/shot-v71.js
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
  await page.goto('http://127.0.0.1:8743/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  // 场景：单源（浅海陆架区，近探远盲形态清晰）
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
    const pt = G.polarToLonLat(rx.lon, rx.lat, 45 * Math.PI / 180, 18000);
    s0.lon = +pt.lon.toFixed(5); s0.lat = +pt.lat.toFixed(5);
    window.OAS_API.run();
  });
  await page.waitForFunction(() => !!(window.OAS_STATE.field && (window.OAS_STATE.signalResults || []).length), null, { timeout: 120000 });
  await page.waitForTimeout(500);

  // ---------- ① 被探范围关闭 ----------
  await page.evaluate(() => {
    window.OAS_API.coverageToggle(false);
    document.querySelector('.stab[data-pane="core"]').click();
    window.OAS_API.setPlotMode('slice');
  });
  await page.waitForTimeout(400);
  const lbl = await page.evaluate(() => (document.getElementById('btn-core-cov') || {}).textContent || '');
  console.log('[①] 按钮文案 = ' + lbl);
  await page.screenshot({ path: OUT + 'V7.1_板块③被探范围关闭.png' });

  // ---------- ② 开启（垂直切面：去饱和 + 分区 + 白线圈盲区） ----------
  await page.evaluate(() => { window.OAS_API.coverageToggle(true); });
  await page.waitForTimeout(700);
  const ci = await page.evaluate(() => JSON.stringify(window.OAS_API.covInfo()));
  console.log('[②] covInfo = ' + ci.slice(0, 220));
  await page.screenshot({ path: OUT + 'V7.1_被探范围_垂直切面.png' });

  // ---------- ③ 水平切面 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'horizontal';
    ST.view.sliceDepth = 60;
    window.OAS_API.redraw3D();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.1_被探范围_水平切面.png' });
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'vertical';
    window.OAS_API.redraw3D();
  });

  // ---------- ④ 2D 切面（分区色罩 + 白线圈） ----------
  await page.evaluate(() => {
    window.OAS_API.setPlotMode('slice');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.1_2D切面_分区色罩与盲区圈.png' });
  const pm = await page.evaluate(() => {
    const m = window.OAS_API.plotMeta();
    return m && m.covContours ? JSON.stringify(m.covContours) : 'MISSING';
  });
  console.log('[④] plotMeta.covContours = ' + pm);

  // ---------- ⑤ 透明度 90% ----------
  await page.evaluate(() => {
    document.querySelector('.stab[data-pane="core"]').click();
    window.OAS_API.setCovAlpha(0.9);
    window.OAS_API.redraw3D();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.1_被探范围_色罩90%.png' });
  await page.evaluate(() => { window.OAS_API.setCovAlpha(0.45); });

  // ---------- ⑥ 评估面板小节 ----------
  await page.evaluate(() => {
    document.querySelector('#tabbar button[data-tab="sonar"]').click();
    const heads = Array.from(document.querySelectorAll('#panel-sonar h4'));
    const h = heads.find(x => x.textContent.indexOf('被探范围判定') >= 0 || x.textContent.indexOf('等值线与叠加') >= 0);
    if (h) h.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  const box6 = await page.evaluate(() => {
    const sb = document.querySelector('.sidebar');
    if (!sb) return null;
    const r = sb.getBoundingClientRect();
    return { x: r.x, y: 0, width: r.width, height: 900 };
  });
  if (box6 && isFinite(box6.width) && box6.width > 50) {
    await page.screenshot({ path: OUT + 'V7.1_评估面板_被探范围判定.png', clip: box6 });
  } else {
    await page.screenshot({ path: OUT + 'V7.1_评估面板_被探范围判定.png' });
  }

  const chk = await page.evaluate(() => {
    const ST = window.OAS_STATE;
    return {
      showCoverage: ST.view.showCoverage, dt: ST.sonar.dt, alpha: ST.view.covAlpha,
      cov: !!ST.coverage, src: ST.coverage && ST.coverage.src,
      slice: (window.OAS_API.covInfo().slice || {})
    };
  });
  console.log('[终态] ' + JSON.stringify(chk));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
