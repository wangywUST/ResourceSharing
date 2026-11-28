/* tools/shot-v74.js —— V7.4 截图（Playwright/Edge，需先起 8745 服务指向 V7.4 目录）
 *   ① 板块③被探范围图：红=可探 / 黄=临界 / 绿=盲区（平滑过渡）+ 黑色细实线界限 + 三段颜色条 + 左上 DT 滑条
 *   ② 同图 DT 调到 16 dB：可探区缩小、盲区扩大（滑条实时联动）
 *   ③ 水平切面被探范围图
 *   ④ 2D 声场切面主图（整幅语义三色 + 黑线，只截卡片）
 *   ⑤ 板块③右下角复用三维地形图例（与右侧颜色条并存不重叠）
 *   ⑥ 三维地形：未选中 → 无高亮环、无坐标系
 *   ⑦ 三维地形：选中声源 → 环 + 坐标系（原点落在单元上、轴更大）
 *   ⑧ 拖 X 轴 → 只沿东西方向移动（俯视观察）
 * 用法：python -m http.server 8745 & node tools/shot-v74.js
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
    const pt = G.polarToLonLat(rx.lon, rx.lat, 45 * Math.PI / 180, 18000);
    s0.lon = +pt.lon.toFixed(5); s0.lat = +pt.lat.toFixed(5);
    window.OAS_API.run();
  });
  // run() 是异步的：必须等声场结果就绪，否则首次 coverageToggle 会因「缺少声场结果」早退（截图空图）
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.field), null, { timeout: 180000 });
  await page.waitForTimeout(800);

  // ---------- ① 被探范围图（垂直切面） ----------
  // 先切到板块③并等画布完成尺寸重建（WebGL 画布在切换后异步 resize，过早重绘会拿到空纹理）
  await page.evaluate(() => { document.querySelector('.stab[data-pane="core"]').click(); window.OAS_API.setPlotMode('slice'); });
  await page.waitForTimeout(900);
  await page.evaluate(() => window.OAS_API.coverageToggle(true));
  await page.waitForTimeout(1100);
  const ci = await page.evaluate(() => JSON.stringify(window.OAS_API.covInfo().slice));
  console.log('[①] 分区统计 = ' + ci.slice(0, 260));
  const cb = await page.evaluate(() => JSON.stringify(window.OAS_API.coreCbar()));
  console.log('[①] 颜色条 = ' + cb.slice(0, 300));
  await page.screenshot({ path: OUT + 'V7.4_被探范围图_红可探黄临界绿盲区.png' });

  // ---------- ② DT 调到 16 dB ----------
  await page.evaluate(() => window.OAS_API.setCovDT(16));
  await page.waitForTimeout(700);
  const ci2 = await page.evaluate(() => JSON.stringify(window.OAS_API.covInfo().slice));
  console.log('[②] DT=16 分区 = ' + ci2.slice(0, 220));
  await page.screenshot({ path: OUT + 'V7.4_检测阈DT滑条_DT16对比.png' });
  await page.evaluate(() => window.OAS_API.setCovDT(6));
  await page.waitForTimeout(500);

  // ---------- ③ 水平切面 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'horizontal'; ST.view.sliceDepth = 60;
    window.OAS_API.redraw3D();
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: OUT + 'V7.4_被探范围图_水平切面.png' });
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.sliceType = 'vertical';
    window.OAS_API.redraw3D();
  });

  // ---------- ④ 2D 主图（只截卡片） ----------
  await page.evaluate(() => { window.OAS_API.setPlotMode('slice'); window.OAS_API.redrawPlots(); });
  await page.waitForTimeout(800);
  const bb = await page.evaluate(() => { const r = document.getElementById('card-main').getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await page.screenshot({ path: OUT + 'V7.4_2D切面_语义三色分区.png', clip: bb });
  const pm = await page.evaluate(() => {
    const m = window.OAS_API.plotMeta();
    return JSON.stringify({ title: m.title, cov: m.covContours });
  });
  console.log('[④] plotMeta = ' + pm);

  // ---------- ⑤ 板块③右下角图例（与颜色条并存） ----------
  await page.evaluate(() => { window.OAS_API.coverageToggle(true); window.OAS_API.redraw3D(); });
  await page.waitForTimeout(1000);
  const lg = await page.evaluate(() => {
    const c = document.getElementById('legend-float-core').getBoundingClientRect();
    const bar = document.getElementById('core-cbar').getBoundingClientRect();
    return JSON.stringify({ core: [Math.round(c.x), Math.round(c.y), Math.round(c.width), Math.round(c.height)],
      cbar: [Math.round(bar.x), Math.round(bar.y), Math.round(bar.width), Math.round(bar.height)],
      overlap: !(c.right < bar.left || c.left > bar.right) });
  });
  console.log('[⑤] 图例/颜色条几何 = ' + lg);
  await page.screenshot({ path: OUT + 'V7.4_声场分析板块图例复用.png' });

  // ---------- ⑥ 三维地形：未选中 ----------
  await page.evaluate(() => {
    window.OAS_API.coverageToggle(false);
    window.OAS_API.setStagePane('terrain');
    window.OAS_API.selectUnit('src', -1);
    window.OAS_API.selectUnit('rx', -1);
  });
  await page.waitForTimeout(800);
  const mi0 = await page.evaluate(() => JSON.stringify(window.OAS_API.markerInfo().terrain));
  console.log('[⑥] 未选中 = ' + mi0.slice(0, 200));
  await page.screenshot({ path: OUT + 'V7.4_未选中_无圆环无坐标系.png' });

  // ---------- ⑦ 选中声源：坐标系贴模型 ----------
  await page.evaluate(() => window.OAS_API.selectUnit('src', 0));
  await page.waitForTimeout(700);
  const mi1 = await page.evaluate(() => JSON.stringify(window.OAS_API.markerInfo().terrain.filter(m => m.kind === 'src')[0]));
  console.log('[⑦] 选中声源 = ' + mi1);
  await page.screenshot({ path: OUT + 'V7.4_选中_圆环与坐标系贴模型.png' });

  // ---------- ⑧ 拖 X 轴 → 只沿东西移动（俯视） ----------
  const drag = await page.evaluate(async () => {
    const API = window.OAS_API;
    document.querySelector('#pane-3d [data-cam="top"]').click();
    await new Promise(r => setTimeout(r, 500));
    const cv = document.querySelector('#viewport3d canvas');
    const rect = cv.getBoundingClientRect();
    const g = API.gizmoScreen('src', 0, 'x').terrain;
    const b = API.markerInfo().terrain.filter(m => m.kind === 'src')[0];
    cv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: rect.x + g.x, clientY: rect.y + g.y, button: 0 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rect.x + g.x + 90, clientY: rect.y + g.y }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect.x + g.x + 90, clientY: rect.y + g.y }));
    const a = API.markerInfo().terrain.filter(m => m.kind === 'src')[0];
    return JSON.stringify({ before: [b.lon, b.lat, b.depth], after: [a.lon, a.lat, a.depth] });
  });
  console.log('[⑧] X 轴拖拽 = ' + drag);
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + 'V7.4_拖X轴_只沿东西移动.png' });

  const chk = await page.evaluate(() => {
    const li = window.OAS_API.labelInfo();
    const names = li.terrain.axis.filter(a => /东向|北向|深度/.test(a.text));
    return JSON.stringify({ axisNames: names.map(a => a.text + ':' + a.sy.toFixed(4)),
      unitLabel: li.terrain.labels.map(s => s.text + ':' + s.sy.toFixed(4)) });
  });
  console.log('[终态] ' + chk);
  await browser.close();
  console.log('shot-v74 完成：8 张截图 → ' + OUT);
})();
