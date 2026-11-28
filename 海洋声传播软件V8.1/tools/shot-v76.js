/* tools/shot-v76.js —— V7.6 截图（Playwright/Edge，需先起 8745 服务指向 V7.6 目录）
 *   V7.6 只改被探范围图的配色（高饱和纯色锚点 + HSV 色相插值 + 切面贴图 sRGB 色彩空间），
 *   所以截图全部围绕"颜色对不对"：
 *     ① 垂直切面 · 被探范围（侧视，切面正对镜头）—— 主色应为纯正红 (255,30,30)
 *     ② 水平切面 · 被探范围（俯视，切面铺满视野）—— 大块纯色最容易看出"有没有蒙灰"
 *     ③ 下栏 2D 切面卡片 —— 与三维切面同源配色，两者应一致
 *     ④ 右侧颜色条 + 右下角图例特写 —— 三段语义色标与图上颜色逐字一致
 *     ⑤ 旧版（V7.5）同视角同参数一张，作前后对比（需另起 8747 服务指向 V7.5 目录）
 * 用法：python -m http.server 8745 & python -m http.server 8747 & node tools/shot-v76.js
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-22/node_modules/@playwright/cli/node_modules/playwright-core';
const ALT = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(require('fs').existsSync(PW) ? PW : ALT);
const OUT = 'docs/screenshots/';

/** 统一布景：低分辨率 + 单声源 + 接收站摆到 18 km 处，保证"近处可探、远处盲"三类分区齐全 */
async function setup(page) {
  await page.evaluate(() => {
    const ST = window.OAS_STATE, O = window.OAS;
    O.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 6; ST.cfg.maxRange = 30000;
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
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    const tab = document.querySelector('.stab[data-pane="core"]');
    if (tab) tab.click();
    window.OAS_API.setPlotMode('slice');
  });
  await page.waitForTimeout(900);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); process.exitCode = 1; });

  // ---------------- V7.6（8745） ----------------
  await page.goto('http://127.0.0.1:8745/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });
  await setup(page);

  // 开被探范围（第一次开启会按当前声源与评估参数重算覆盖）
  await page.evaluate(() => { if (!window.OAS_STATE.view.showCoverage) window.OAS_API.coverageToggle(true); });
  await page.waitForTimeout(1600);

  const stats = await page.evaluate(() => ({
    cov: window.OAS_API.covInfo(), alpha: window.OAS_API.plotAlpha(),
    colors: window.OAS_API.covColors().hex, tex: window.OAS_API.covTexInfo()
  }));
  const sc = (stats.cov.slice || {});
  console.log('[cov] dt=' + stats.cov.dt + ' 可探/临界/盲区 = ' + sc.nDetect + '/' + sc.nCrit + '/' + sc.nBlind +
    ' · 覆盖率 ' + (stats.cov.coverage === null ? '-' : (stats.cov.coverage * 100).toFixed(1) + '%') +
    ' · 锚点 ' + JSON.stringify(stats.colors) + ' · 贴图 ' + JSON.stringify(stats.tex));

  // ① 垂直切面 · 侧视（切面正对镜头）
  await page.evaluate(() => {
    const v = document.querySelector('[data-slicetype="vertical"]');
    if (v && !v.classList.contains('on')) v.click();
    const sea = document.getElementById('btn-sea-core');
    if (sea && sea.classList.contains('on')) sea.click();
    const side = document.querySelector('#pane-core [data-cam="side"]');
    if (side) side.click();
  });
  await page.waitForTimeout(1300);
  await page.screenshot({ path: OUT + 'V7.6_被探范围_垂直切面_高饱和新配色.png' });

  // ② 水平切面 · 俯视（铺满视野）
  await page.evaluate(() => {
    const hor = document.querySelector('[data-slicetype="horizontal"]');
    if (hor && !hor.classList.contains('on')) hor.click();
    const top = document.querySelector('#pane-core [data-cam="top"]');
    if (top) top.click();
  });
  await page.waitForTimeout(1300);
  await page.screenshot({ path: OUT + 'V7.6_被探范围_水平切面_高饱和新配色.png' });

  // ③ 下栏 2D 卡片（裁剪）
  const card = await page.$('#card-main');
  if (card) {
    const cb = await card.boundingBox();
    await page.screenshot({ path: OUT + 'V7.6_2D切面_同源新配色.png', clip: { x: Math.round(cb.x), y: Math.round(cb.y), width: Math.round(cb.width), height: Math.round(cb.height) } });
  }

  // ④ 颜色条 + 图例特写（右侧竖条 + 右下角图例）
  const cbar = await page.evaluate(() => {
    const c = document.getElementById('core-cbar');
    const l = document.getElementById('legend-float-core');
    const a = c ? c.getBoundingClientRect() : null, b = l ? l.getBoundingClientRect() : null;
    if (!a || !b) return null;
    return { x: Math.min(a.x, b.x) - 10, y: Math.min(a.y, b.y) - 26, width: Math.max(a.right, b.right) - Math.min(a.x, b.x) + 20, height: Math.max(a.bottom, b.bottom) - Math.min(a.y, b.y) + 34 };
  });
  if (cbar) await page.screenshot({ path: OUT + 'V7.6_颜色条与图例_三段语义.png', clip: { x: Math.round(cbar.x), y: Math.round(cbar.y), width: Math.round(cbar.width), height: Math.round(cbar.height) } });

  // ---------------- V7.5（8747）同视角对比 ----------------
  let oldShot = null;
  try {
    const p2 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await p2.goto('http://127.0.0.1:8747/index.html', { waitUntil: 'load', timeout: 120000 });
    await p2.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });
    await setup(p2);
    await p2.evaluate(() => { if (!window.OAS_STATE.view.showCoverage) window.OAS_API.coverageToggle(true); });
    await p2.waitForTimeout(1600);
    await p2.evaluate(() => {
      const hor = document.querySelector('[data-slicetype="horizontal"]');
      if (hor && !hor.classList.contains('on')) hor.click();
      const sea = document.getElementById('btn-sea-core');
      if (sea && sea.classList.contains('on')) sea.click();
      const top = document.querySelector('#pane-core [data-cam="top"]');
      if (top) top.click();
    });
    await p2.waitForTimeout(1300);
    const vp2 = await p2.$('#viewportCore');
    const vb2 = await vp2.boundingBox();
    oldShot = OUT + 'V7.6_对比_旧配色V75_同视角.png';
    await p2.screenshot({ path: oldShot, clip: { x: Math.round(vb2.x), y: Math.round(vb2.y), width: Math.round(vb2.width), height: Math.round(vb2.height) } });
    console.log('[⑤] V7.5 对比图已存 ' + oldShot);
    await p2.close();
  } catch (e) {
    console.log('[⑤] 跳过旧版对比（8747 未起或加载失败）：' + e.message);
  }

  // 新版同样裁一张同尺寸三维视图，供并排对比
  const vp = await page.$('#viewportCore');
  const vb = await vp.boundingBox();
  await page.screenshot({ path: OUT + '_v76_view.png', clip: { x: Math.round(vb.x), y: Math.round(vb.y), width: Math.round(vb.width), height: Math.round(vb.height) } });
  console.log('[done] 截图完成');
  await browser.close();
  process.exit(process.exitCode || 0);
})().catch(e => { console.log('ERR ' + (e && e.stack || e)); process.exit(1); });
