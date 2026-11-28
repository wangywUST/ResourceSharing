/* tools/shot-v72.js —— V7.2 截图（Playwright/Edge，需先起 8743 服务指向 V7.2 目录）
 *   ① 板块③ 被探范围关闭：声场分布图（TL 色条）+ 工具行含「海面图」按钮
 *   ② 板块③ 被探范围开启（垂直切面）：整幅分区图（独立成图，无线圈模糊）+ 分区图例色条 + 细分割线
 *   ③ 板块③ 水平切面：独立分区图（以声源为中心）
 *   ④ 2D 声场切面主图：整幅分区图 + 白细线盲区圈 + 深虚线可探测边界（标题「被探范围分区」）
 *   ⑤ 分区色不透明度 100%：纯分区色块
 *   ⑥ 海面图关闭：俯视直视水体与海底（与海底图开关同款交互）
 *   ⑦ 声源/接收标识字缩小：与坐标轴刻度同大（放大目检用整幅截图）
 * 用法：python -m http.server 8743 & node tools/shot-v72.js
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

  // ---------- ① 被探范围关闭：声场分布图 + 海面图按钮 ----------
  await page.evaluate(() => {
    window.OAS_API.coverageToggle(false);
    document.querySelector('.stab[data-pane="core"]').click();
    window.OAS_API.setPlotMode('slice');
  });
  await page.waitForTimeout(400);
  const lbl = await page.evaluate(() => (document.getElementById('btn-core-cov') || {}).textContent + ' / ' + (document.getElementById('btn-sea-core') || {}).textContent);
  console.log('[①] 按钮 = ' + lbl);
  await page.screenshot({ path: OUT + 'V7.2_板块③声场分布图与海面图按钮.png' });

  // ---------- ② 开启：独立分区图（垂直切面）+ 分区图例色条 ----------
  await page.evaluate(() => { window.OAS_API.coverageToggle(true); });
  await page.waitForTimeout(700);
  const ci = await page.evaluate(() => JSON.stringify(window.OAS_API.covInfo().slice));
  console.log('[②] 分区图统计 = ' + ci.slice(0, 220));
  await page.screenshot({ path: OUT + 'V7.2_被探范围图_垂直切面独立成图.png' });

  // ---------- ③ 水平切面独立分区图 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'horizontal';
    ST.view.sliceDepth = 60;
    window.OAS_API.redraw3D();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.2_被探范围图_水平切面独立成图.png' });
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'vertical';
    window.OAS_API.redraw3D();
  });

  // ---------- ④ 2D 分区图（白细线圈盲区 + 深虚线） ----------
  await page.evaluate(() => {
    window.OAS_API.setPlotMode('slice');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(700);
  // 只截 2D 主图卡片（全屏截图与②重复：①已把绘图区切到 slice，②里 2D 分区图就已同步出现）
  // 注：旧版 Edge 注入脚本缺 element.checkVisibility，locator.screenshot 不可用，改 boundingBox + clip
  const bb = await page.evaluate(() => { const r = document.getElementById('card-main').getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await page.screenshot({ path: OUT + 'V7.2_2D切面_被探范围分区图.png', clip: bb });
  const pm = await page.evaluate(() => {
    const m = window.OAS_API.plotMeta();
    return JSON.stringify({ title: m.title, cov: m.covContours });
  });
  console.log('[④] plotMeta = ' + pm);

  // ---------- ⑤ 分区色不透明度 100% ----------
  await page.evaluate(() => {
    document.querySelector('.stab[data-pane="core"]').click();
    window.OAS_API.setCovAlpha(1.0);
    window.OAS_API.redraw3D();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.2_被探范围图_不透明度100%.png' });
  await page.evaluate(() => { window.OAS_API.setCovAlpha(0.85); });

  // ---------- ⑥ 海面图关闭（俯视直视水体） ----------
  await page.evaluate(() => {
    window.OAS_API.seaSurfaceToggle(false);
    document.querySelector('[data-cam="top"]') && document.querySelector('#pane-core [data-cam="top"]').click();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.2_海面图关闭_俯视水体.png' });
  await page.evaluate(() => {
    window.OAS_API.seaSurfaceToggle(true);
    document.querySelector('#pane-core [data-cam="reset"]').click();
  });
  await page.waitForTimeout(400);

  // ---------- ⑦ 标识字缩小目检（等轴测全景） ----------
  await page.screenshot({ path: OUT + 'V7.2_标识字与坐标轴同大.png' });
  const chk = await page.evaluate(() => {
    const li = window.OAS_API.labelInfo();
    return {
      labels: li.terrain.labels.map(s => s.text + ':' + s.sy),
      sea: window.OAS_API.seaInfo().sea,
      showCoverage: window.OAS_STATE.view.showCoverage
    };
  });
  console.log('[终态] ' + JSON.stringify(chk));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
