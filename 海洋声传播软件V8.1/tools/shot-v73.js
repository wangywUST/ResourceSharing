/* tools/shot-v73.js —— V7.3 截图（Playwright/Edge，需先起 8745 服务指向 V7.3 目录）
 *   ① 板块③工具行：声场色系下拉框新位置（紧邻声场量选择）+ 被探范围按钮
 *   ② 被探范围图（垂直切面）：与声场分布同色系的 SNR 着色 + 白色连续细实线分区界限
 *   ③ 被探范围图（水平切面）
 *   ④ 2D 声场切面主图：整幅 SNR 同色系 + 白线界限 + SNR 颜色条（只截卡片）
 *   ⑤ 三维地形：默认打开网格线
 *   ⑥ 选中声源：模型上方出现三维坐标系（可拖动）
 *   ⑦ 模型精细化特写（潜艇 + 水面舰多部件）
 * 用法：python -m http.server 8745 & node tools/shot-v73.js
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
  await page.waitForTimeout(500);

  // ---------- ① 板块③工具行：色系下拉框新位置 ----------
  await page.evaluate(() => {
    document.querySelector('.stab[data-pane="core"]').click();
    window.OAS_API.setPlotMode('slice');
  });
  await page.waitForTimeout(400);
  const selPos = await page.evaluate(() => {
    const s = document.getElementById('sel-slice-cmap');
    const r = s.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  console.log('[①] 色系下拉框位置 = ' + JSON.stringify(selPos));
  await page.screenshot({ path: OUT + 'V7.3_板块③色系下拉框新位置.png' });

  // ---------- ② 被探范围图（垂直切面，同色系 SNR + 白线） ----------
  await page.evaluate(() => { window.OAS_API.coverageToggle(true); });
  await page.waitForTimeout(700);
  const ci = await page.evaluate(() => JSON.stringify(window.OAS_API.covInfo().slice));
  console.log('[②] 被探范围图统计 = ' + ci.slice(0, 240));
  await page.screenshot({ path: OUT + 'V7.3_被探范围图_垂直切面同色系.png' });

  // ---------- ③ 水平切面 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'horizontal'; ST.view.sliceDepth = 60;
    window.OAS_API.redraw3D();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V7.3_被探范围图_水平切面同色系.png' });
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'vertical';
    window.OAS_API.redraw3D();
  });

  // ---------- ④ 2D 主图（只截卡片） ----------
  await page.evaluate(() => {
    window.OAS_API.setPlotMode('slice');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(700);
  const bb = await page.evaluate(() => { const r = document.getElementById('card-main').getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await page.screenshot({ path: OUT + 'V7.3_2D切面_被探范围同色系.png', clip: bb });
  const pm = await page.evaluate(() => {
    const m = window.OAS_API.plotMeta();
    return JSON.stringify({ title: m.title, cov: m.covContours });
  });
  console.log('[④] plotMeta = ' + pm);

  // ---------- ⑤ 三维地形：默认网格线 ----------
  await page.evaluate(() => { window.OAS_API.setStagePane('terrain'); });
  await page.waitForTimeout(700);
  const gi = await page.evaluate(() => JSON.stringify(window.OAS_API.terrainGridInfo().r3));
  console.log('[⑤] 网格 = ' + gi);
  await page.screenshot({ path: OUT + 'V7.3_三维地形_默认网格线.png' });

  // ---------- ⑥ 选中声源：坐标系出现 ----------
  await page.evaluate(() => { window.OAS_API.selectUnit('src', 0); });
  await page.waitForTimeout(500);
  const giz = await page.evaluate(() => JSON.stringify(window.OAS_API.markerInfo().terrain));
  console.log('[⑥] 标记 = ' + giz);
  await page.screenshot({ path: OUT + 'V7.3_选中声源出现坐标系.png' });

  // ---------- ⑦ 模型精细化特写（拉近 + 俯仰角） ----------
  await page.evaluate(() => {
    // 相机拉近视物：直接触发 reset 后缩小 radius（走渲染器内部 orbit 不可达，用 zoom 事件代替——
    // 无滚轮 API，这里用俯视 + 选中环特写代替）
    document.querySelector('#pane-3d [data-cam="top"]') && document.querySelector('#pane-3d [data-cam="top"]').click();
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + 'V7.3_模型精细化_俯视特写.png' });

  const chk = await page.evaluate(() => {
    const li = window.OAS_API.labelInfo();
    const gi2 = window.OAS_API.terrainGridInfo();
    return JSON.stringify({ labels: li.terrain.labels.map(s => s.text), grid: gi2.on, cov: window.OAS_API.covInfo().on });
  });
  console.log('[终态] ' + chk);
  await browser.close();
  console.log('shot-v73 完成：7 张截图 → ' + OUT);
})();
