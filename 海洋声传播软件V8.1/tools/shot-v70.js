/* tools/shot-v70.js —— V7.0 截图（Playwright/Edge，需先起 8742 服务指向 V7.0 目录）
 *   ① 板块③ 覆盖关闭：绘图区标签条无「探测覆盖」页签、板块③工具行有「覆盖」按钮
 *   ② 板块③ 覆盖开启（垂直切面）：海面三色分区 + 白线盲区轮廓 + 切面内叠罩
 *   ③ 板块③ 覆盖开启（水平切面）：水面切面探测分区与盲区轮廓
 *   ④ 2D 声场切面主图：盲区/探测边界等值线叠加（红实线/深色虚线）
 *   ⑤ 板块③ 覆盖开启 + DT 抬高：盲区明显扩大（DT 联动）
 *   ⑥ 评估面板：等值线与叠加小节（按钮口径更新）
 * 用法：python -m http.server 8742 & node tools/shot-v70.js
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);
const OUT = 'docs/screenshots/';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  // 场景：单源 + 中心接收（保证覆盖有近场可探测 / 远场盲区）
  await page.evaluate(() => {
    const ST = window.OAS_STATE, O = window.OAS;
    O.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 8; ST.cfg.maxRange = 40000;
    ST.view.sigNoise = false; ST.view.sigCoherent = true; ST.view.sigT = 1;
    const s0 = ST.sources[0];
    s0.depth = 60; s0.freq = 250; s0.bandwidth = 900; s0.sl = 145; s0.directivity = 'omni';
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

  // ---------- ① 板块③ 覆盖关闭（页签移除 + 按钮存在） ----------
  await page.evaluate(() => {
    window.OAS_API.coverageToggle(false);
    document.querySelector('.stab[data-pane="core"]').click();
    window.OAS_API.setPlotMode('slice');
  });
  await page.waitForTimeout(400);
  const noTab = await page.evaluate(() => !document.querySelector('#plot-tabs button[data-plot="coverage"]'));
  const hasBtn = await page.evaluate(() => !!document.getElementById('btn-core-cov'));
  console.log('[①] 页签移除=' + noTab + ' · 覆盖按钮=' + hasBtn);
  await page.screenshot({ path: OUT + 'V7.0_板块③覆盖关闭_页签已移除.png' });

  // ---------- ② 覆盖开启（垂直切面 + 海面分区 + 盲区白线） ----------
  await page.evaluate(() => { window.OAS_API.coverageToggle(true); });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.0_覆盖叠加_垂直切面与海面分区.png' });
  const ci = await page.evaluate(() => JSON.stringify(window.OAS_API.coreCoverageInfo()));
  console.log('[②] coverageInfo = ' + ci);

  // ---------- ③ 水平切面叠罩 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'horizontal';
    ST.view.sliceDepth = 80;
    window.OAS_API.redraw3D();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.0_覆盖叠加_水平切面.png' });
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'vertical';
    window.OAS_API.redraw3D();
  });

  // ---------- ④ 2D 声场切面主图等值线 ----------
  await page.evaluate(() => {
    window.OAS_API.setPlotMode('slice');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.0_2D切面_盲区等值线.png' });
  const pm = await page.evaluate(() => {
    const m = window.OAS_API.plotMeta();
    return m && m.covContours ? JSON.stringify(m.covContours) : 'MISSING';
  });
  console.log('[④] plotMeta.covContours = ' + pm);

  // ---------- ⑤ DT 抬高 → 盲区扩大 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.sonar.dt = 14;
    window.OAS_API.computeCoverage();
    document.querySelector('.stab[data-pane="core"]').click();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.0_覆盖叠加_DT抬高盲区扩大.png' });

  // ---------- ⑥ 评估面板小节口径 ----------
  await page.evaluate(() => {
    document.querySelector('#tabbar button[data-tab="sonar"]').click();
    const heads = Array.from(document.querySelectorAll('#panel-sonar h4'));
    const h = heads.find(x => x.textContent.indexOf('等值线与叠加') >= 0);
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
    await page.screenshot({ path: OUT + 'V7.0_评估面板_等值线与叠加.png', clip: box6 });
  } else {
    await page.screenshot({ path: OUT + 'V7.0_评估面板_等值线与叠加.png' });
  }

  // 断言：本套截图的关键状态
  const chk = await page.evaluate(() => {
    const ST = window.OAS_STATE;
    return {
      showCoverage: ST.view.showCoverage, dt: ST.sonar.dt,
      cov: !!ST.coverage, blindSegs: (window.OAS_API.coreCoverageInfo().stats || {}).blindSegs
    };
  });
  console.log('[终态] ' + JSON.stringify(chk));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
