/* tools/shot-v66.js —— V6.6 截图（Playwright/Edge，需先起 8746 服务）
 *   ① 时域波形 · 声压 μPa（多源分源 + 合成）
 *   ② 时域波形 · 声压级 dB（纵轴量纲切换按钮在标题栏）
 *   ③ 时域波形 · 接收电压 μV（按接收单元灵敏度换算）
 *   ④ 频谱 · 只显示一个源（分源开关）
 *   ⑤ 时频图 · 切换到某个源（单选）
 *   ⑥ 多途到达 · 按源着色 + 关闭一个源
 * 用法：python -m http.server 8746 & node tools/shot-v66.js
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);
const OUT = 'docs/screenshots/';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:8746/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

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
    const rx = ST.receivers[0], G = window.OAS.Geo;
    rx.lon = +(((ST.region.lonMin + ST.region.lonMax) / 2)).toFixed(4);
    rx.lat = +(((ST.region.latMin + ST.region.latMax) / 2)).toFixed(4);
    rx.type = 'point'; rx.depth = 100; rx.sens = -200;
    const az = 45 * Math.PI / 180;
    const pa = G.polarToLonLat(rx.lon, rx.lat, az, 20000), pb = G.polarToLonLat(rx.lon, rx.lat, az, 22000);
    s0.lon = +pa.lon.toFixed(5); s0.lat = +pa.lat.toFixed(5);
    s1.lon = +pb.lon.toFixed(5); s1.lat = +pb.lat.toFixed(5);
    window.OAS_API.run();
  });
  await page.waitForFunction(() => !!(window.OAS_STATE.field && (window.OAS_STATE.signalResults || []).length), null, { timeout: 120000 });
  await page.waitForTimeout(600);

  /** 只截主图卡片（含标题栏按钮组），比整页更适合看细节 */
  const shotCard = async (file) => {
    const box = await page.evaluate(() => {
      const el = document.getElementById('card-main');
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    });
    await page.screenshot({ path: OUT + file, clip: box });
  };

  const setUnit = async (u) => {
    await page.evaluate(uu => {
      window.OAS_API.setPlotMode('wave');
      window.OAS_API.redrawPlots();
      const b = document.querySelector('#wave-unit button[data-wu="' + uu + '"]');
      if (b) b.click();
      window.OAS_API.redrawPlots();
    }, u);
    await page.waitForTimeout(500);
  };

  await setUnit('pa'); await shotCard('V6.6_波形_纵轴声压.png');
  await setUnit('spl'); await shotCard('V6.6_波形_纵轴声压级.png');
  await setUnit('volt'); await shotCard('V6.6_波形_纵轴接收电压.png');

  // ④ 频谱：只看源B
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.srcVis.spec = { total: false, srcs: { '潜艇A': false, '潜艇B': true } };
    window.OAS_API.setPlotMode('spec');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(500); await shotCard('V6.6_频谱_只显示源B.png');

  // ⑤ 时频图：切到源B
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.srcVis.tf = { total: true, srcs: {}, sel: '潜艇B' };
    window.OAS_API.setPlotMode('tf');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(900); await shotCard('V6.6_时频图_切到源B.png');

  // ⑥ 多途到达：只显示源A
  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    ST.view.srcVis.arrival = { total: true, srcs: { '潜艇A': true, '潜艇B': false } };
    window.OAS_API.setPlotMode('arrival');
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(500); await shotCard('V6.6_多途到达_只显示源A.png');

  // 打印关键读数
  const info = await page.evaluate(() => {
    const ST = window.OAS_STATE, r = ST.signalResults[ST.view.sigRx];
    let pk = 0;
    for (let i = 0; i < r.sig.signal.length; i++) pk = Math.max(pk, Math.abs(r.sig.signal[i]));
    return { pkPa: pk, sens: ST.receivers[r.rxIdx].sens, nArr: r.arrivals.length, nParts: r.parts.length };
  });
  console.log('[读数] 峰值 ' + info.pkPa.toExponential(3) + ' Pa · 灵敏度 ' + info.sens + ' dB · 到达 ' + info.nArr + ' 条 · 分源 ' + info.nParts + ' 路');
  console.log('DONE');
  await browser.close();
})().catch(e => { console.error('FAIL ' + (e && e.stack || e)); process.exit(1); });
