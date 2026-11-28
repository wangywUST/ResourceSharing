/* tools/shot-v67.js —— V6.7 截图（Playwright/Edge，需先起 8747 服务）
 *   ① 环境面板「海洋环境噪声」小节（海况 / 航运 / 总噪声级读数）
 *   ② 海洋噪声谱编辑器（ambient 模式弹窗）
 *   ③ 时域波形 · 未开环境噪声（信号底干净）
 *   ④ 时域波形 · 海况 5 环境噪声叠加（噪声底清晰可见）
 *   ⑤ 传播模型面板「可调扩展 n·log r」与系数行
 *   ⑥ 声场切面 · 15log r（可调扩展生效）
 * 用法：python -m http.server 8747 & node tools/shot-v67.js
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);
const OUT = 'docs/screenshots/';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:8747/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  // 场景：单脉冲源 + 中心接收，海况 5 环境噪声
  await page.evaluate(() => {
    const ST = window.OAS_STATE, O = window.OAS;
    O.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 4; ST.cfg.maxRange = 30000;
    ST.view.sigNoise = false; ST.view.sigCoherent = true; ST.view.sigT = 1;
    const s0 = ST.sources[0];
    s0.depth = 60; s0.freq = 250; s0.bandwidth = 900; s0.sl = 145; s0.directivity = 'omni';
    ST.sources.forEach((s, i) => { if (i > 0) s.enabled = false; });
    const rx = ST.receivers[0], G = window.OAS.Geo;
    rx.lon = +(((ST.region.lonMin + ST.region.lonMax) / 2)).toFixed(4);
    rx.lat = +(((ST.region.latMin + ST.region.latMax) / 2)).toFixed(4);
    rx.type = 'point'; rx.depth = 100;
    const pt = G.polarToLonLat(rx.lon, rx.lat, 45 * Math.PI / 180, 16000);
    s0.lon = +pt.lon.toFixed(5); s0.lat = +pt.lat.toFixed(5);
    window.OAS_API.run();
  });
  await page.waitForFunction(() => !!(window.OAS_STATE.field && (window.OAS_STATE.signalResults || []).length), null, { timeout: 120000 });
  await page.waitForTimeout(500);

  // ---------- ① 环境面板「海洋环境噪声」小节 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE, E = window.OAS.Env;
    document.querySelector('#tabbar button[data-tab="env"]').click();
    const n = ST.env.noise;
    n.on = true; n.seaState = 5; n.shipping = 'moderate'; n.custom = false;
    n.spec = E.noisePresetSpec(5, 'moderate');
    window.OAS_API.runSignal();
    window.OAS.UI.refresh();
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    // 滚动到噪声小节可见处（取「海洋环境噪声」标题锚）
    const heads = Array.from(document.querySelectorAll('#panel-env h4'));
    const h = heads.find(x => x.textContent.indexOf('海洋环境噪声') >= 0);
    if (h) h.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  const box1 = await page.evaluate(() => {
    const sb = document.querySelector('.sidebar');
    if (!sb) return null;
    const r = sb.getBoundingClientRect();
    return { x: r.x, y: 0, width: r.width, height: 900 };
  });
  console.log('[①] sidebar box = ' + JSON.stringify(box1));
  if (box1 && isFinite(box1.width) && box1.width > 50) {
    await page.screenshot({ path: OUT + 'V6.7_环境面板_海洋环境噪声小节.png', clip: box1 });
  } else {
    await page.screenshot({ path: OUT + 'V6.7_环境面板_海洋环境噪声小节.png' });
    console.log('[①] 未取到侧栏盒，改截整页');
  }

  // ---------- ② 谱编辑器（ambient 模式） ----------
  await page.evaluate(() => { window.OAS_API.editEnvNoise(); });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V6.7_海洋噪声谱编辑器_海况5.png' });
  await page.evaluate(() => { window.OAS.SpecEditor.close(); });

  // ---------- ③ 时域波形：未开噪声 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    document.querySelector('#tabbar button[data-tab="sig"]').click();
    ST.env.noise.on = false;
    window.OAS_API.runSignal();
    window.OAS_API.setPlotMode('wave');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + 'V6.7_波形_未叠加环境噪声.png' });

  // ---------- ④ 时域波形：海况 5 环境噪声叠加 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.env.noise.on = true;
    window.OAS_API.runSignal();
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + 'V6.7_波形_海况5环境噪声叠加.png' });

  // ---------- ⑤ 传播模型面板：可调扩展 ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    document.querySelector('#tabbar button[data-tab="model"]').click();
    ST.cfg.spreading = 'custom'; ST.cfg.spreadN = 15;
    window.OAS.UI.refresh();
    const heads = Array.from(document.querySelectorAll('#panel-model h4'));
    const h = heads.find(x => x.textContent.indexOf('叠加与扩展') >= 0);
    if (h) h.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  const box5 = await page.evaluate(() => {
    const sb = document.querySelector('.sidebar');
    if (!sb) return null;
    const r = sb.getBoundingClientRect();
    return { x: r.x, y: 0, width: r.width, height: 900 };
  });
  console.log('[⑤] sidebar box = ' + JSON.stringify(box5));
  if (box5 && isFinite(box5.width) && box5.width > 50) {
    await page.screenshot({ path: OUT + 'V6.7_传播模型_可调扩展15logr.png', clip: box5 });
  } else {
    await page.screenshot({ path: OUT + 'V6.7_传播模型_可调扩展15logr.png' });
    console.log('[⑤] 未取到侧栏盒，改截整页');
  }

  // ---------- ⑥ 声场切面：15log r 生效（重算场） ----------
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.env.noise.on = false;         // 截图场景不留噪声
    window.OAS_API.run();
  });
  await page.waitForFunction(() => !!(window.OAS_STATE.field && window.OAS_STATE.field.tl && (window.OAS_STATE.signalResults || []).length), null, { timeout: 120000 });
  await page.evaluate(() => {
    window.OAS_API.setViewMode('map');
    window.OAS_API.setPlotMode('slice');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: OUT + 'V6.7_声场切面_15logr扩展.png' });

  // 断言：本套截图的关键状态
  const chk = await page.evaluate(() => {
    const ST = window.OAS_STATE;
    return {
      spread: ST.cfg.spreading, spreadN: ST.cfg.spreadN,
      noiseOn: ST.env.noise.on, ss: ST.env.noise.seaState,
      tlPlot: !!(window.OAS_STATE.field && window.OAS_STATE.field.tl)
    };
  });
  console.log('[终态] ' + JSON.stringify(chk));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
