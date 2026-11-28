/* tools/shot-v65.js —— V6.5 截图（Playwright/Edge，需先起 8742 服务）
 *   ① 接收时域波形：多源分源曲线 + 合成总波形（逐源都非零，无"直线"）
 *   ② 参数改动后的「结果已过期」徽标（改了声源深度、尚未重跑）
 *   ③ 各声源贡献表：新增 TL 列 + 影区/虚抵达标注（贴底接收场景）
 *   ④ 指向性扇缘平滑滚降：D(az) 曲线（由页面 API 逐角度取值后画在画布外的文本里核对）
 * 用法：python -m http.server 8742 & node tools/shot-v65.js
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

  // 基础布置：低精度、双源、无噪、相干
  await page.evaluate(() => {
    const ST = window.OAS_STATE, O = window.OAS;
    O.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 4; ST.cfg.maxRange = 40000;
    ST.view.sigNoise = false; ST.view.sigCoherent = true; ST.view.sigT = 1;
    const s0 = ST.sources[0];
    s0.depth = 60; s0.freq = 250; s0.bandwidth = 900; s0.sl = 145;
    s0.name = '潜艇A'; s0.autoName = false; s0.directivity = 'omni';
    if (ST.sources.length < 2) window.OAS_API.addSourceLib('diesel_sub');
    const s1 = ST.sources[1];
    s1.enabled = true; s1.depth = 60; s1.freq = 250; s1.bandwidth = 900; s1.sl = 145;
    s1.name = '潜艇B'; s1.autoName = false; s1.directivity = 'omni';
    // 接收点放到区域中心、深度 100 m；两源摆在 45° 方位上 20 km / 22 km 处
    const rx = ST.receivers[0], G = window.OAS.Geo;
    rx.lon = +(((ST.region.lonMin + ST.region.lonMax) / 2)).toFixed(4);
    rx.lat = +(((ST.region.latMin + ST.region.latMax) / 2)).toFixed(4);
    rx.type = 'point'; rx.depth = 100;
    const az = 45 * Math.PI / 180;
    const pa = G.polarToLonLat(rx.lon, rx.lat, az, 20000), pb = G.polarToLonLat(rx.lon, rx.lat, az, 22000);
    s0.lon = +pa.lon.toFixed(5); s0.lat = +pa.lat.toFixed(5);
    s1.lon = +pb.lon.toFixed(5); s1.lat = +pb.lat.toFixed(5);
    window.OAS_API.run();
  });
  await page.waitForFunction(() => !!(window.OAS_STATE.field && (window.OAS_STATE.signalResults || []).length), null, { timeout: 120000 });
  await page.waitForTimeout(800);

  // ① 时域波形（多源 + 总波形）
  await page.evaluate(() => { window.OAS_API.setPlotMode('wave'); window.OAS_API.redrawPlots(); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + 'V6.5_时域波形_多源分源与总波形.png' });

  // ② 参数过期徽标：改声源深度，不重跑
  const badge = await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.sources[0].depth = ST.sources[0].depth + 40;
    window.OAS_API.redrawPlots();
    const b = document.getElementById('stale-badge');
    return { hidden: b ? b.hidden : 'missing', txt: b ? b.textContent.trim() : '' };
  });
  console.log('[②] 过期徽标 hidden=' + badge.hidden + ' 文案=' + badge.txt);
  await page.screenshot({ path: OUT + 'V6.5_参数改动过期徽标.png' });

  // ③ 贡献表（含 TL / 影区 / 虚抵达）：接收深度越界 → 贴底钳制
  const contrib = await page.evaluate(() => {
    const ST = window.OAS_STATE, API = window.OAS_API;
    ST.sources[0].depth = ST.sources[0].depth - 40;
    const rx = ST.receivers[0];
    API.runSignal();
    document.querySelector('#tabbar button[data-tab="sig"]').click();
    // 截图前临时加宽侧栏，保证「… ｜ TL 42.4 dB」完整可见（仅本截图会话，不落盘）
    const sb = document.querySelector('.sidebar');
    sb.style.width = '430px'; sb.style.flexBasis = '430px';
    const el = document.querySelector('.sig-srcs');
    return { text: el ? el.textContent.replace(/\s+/g, ' ').slice(0, 300) : 'missing', n: (ST.signalResults[0] || {}).nSrc };
  });
  console.log('[③] 贡献表：' + contrib.text);
  await page.waitForTimeout(500);
  const box = await page.evaluate(() => {
    const el = document.querySelector('.sig-srcs');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    // 行内容（TL / 影区标注）可能超出元素盒宽，向右扩到侧栏边界
    const panel = el.closest('.card') || el.parentElement;
    const pr = panel ? panel.getBoundingClientRect() : r;
    return { x: Math.max(0, pr.x - 4), y: Math.max(0, r.y - 26), w: Math.min(1440, Math.max(r.width + 16, pr.width - 8)), h: r.height + 34 };
  });
  if (box) await page.screenshot({ path: OUT + 'V6.5_各声源贡献表_TL与影区标注.png', clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
  else { await page.screenshot({ path: OUT + 'V6.5_各声源贡献表_TL与影区标注.png' }); console.log('[③] 未取到贡献表外框，改截整页'); }

  // ④ 指向性跨扇缘连续性（数值核对，供文档引用）
  const dir = await page.evaluate(() => {
    const O = window.OAS.Source, s = window.OAS_STATE.sources[0];
    const keep = { d: s.directivity, w: s.sectorDeg, t: s.dirTiltDeg };
    s.directivity = 'sector'; s.sectorDeg = 60; s.dirTiltDeg = 0;
    const D2R = Math.PI / 180;
    const out = { 0: +O.directivityDB(s, 0).toFixed(2), 15: +O.directivityDB(s, 15 * D2R).toFixed(2), 29.5: +O.directivityDB(s, 29.5 * D2R).toFixed(2), 30.5: +O.directivityDB(s, 30.5 * D2R).toFixed(2), 40: +O.directivityDB(s, 40 * D2R).toFixed(2), 60: +O.directivityDB(s, 60 * D2R).toFixed(2) };
    s.directivity = keep.d; s.sectorDeg = keep.w; s.dirTiltDeg = keep.t;
    return out;
  });
  console.log('[④] D(az) 采样：' + JSON.stringify(dir));

  await browser.close();
  console.log('[OK] 截图 3 张已写入 ' + OUT);
})();
