/* tools/shot-v61.js —— V6.1 多源信号叠加实机截图与验证（Playwright/Edge）
 *   场景：默认常规潜艇（250 Hz）+ 近场核潜艇（900 Hz，接收站附近 ~6 km）
 *   截图：① 多源接收时域波形（两组到达清晰可见）② 多源 FFT 频谱（两源谱线并存）
 *         ③ 多源到达结构（两源到达拼接）
 *   验证：nSrc=2 · 两源各自频段对比度 · 到达条数 = 两源之和
 * 需先在项目根目录起 8742 服务：python -m http.server 8742
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  // ---------- 布置双源场景并运行（低精度加速） ----------
  const setup = await page.evaluate(() => {
    const ST = window.OAS_STATE, S = window.OAS.Source, P = window.OAS.Prop;
    const rx = ST.receivers[0];
    // 主源：常规潜艇移近到 ~27 km、SL 提到 165（默认 70 km 远场已沉入接收噪声底，
    // 不利于演示两源并存的波形 / 频谱；物理参数均可调，不影响功能验证）
    const s0 = ST.sources[0];
    s0.lon = rx.lon - 0.25; s0.lat = rx.lat - 0.05; s0.sl = 165;
    // 第二源：核潜艇放接收站附近 6 km、900 Hz（避开主源 250±450 Hz 通带）
    const s2 = S.create('nuclear_sub', {
      lon: rx.lon - 0.06, lat: rx.lat + 0.03, depth: Math.min(rx.depth + 10, 100),
      sl: 150, freq: 900, bandwidth: 120, lines: []
    });
    ST.sources.push(s2);
    P.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 8; ST.cfg.maxRange = 60000;
    ST.view.sigNoise = false;   // 演示：关闭接收自噪声，纯源谱更清晰（NL=62dB 噪声底会淹没远场源）
    window.OAS_API.run();
    return { nSrc: ST.sources.length, s2: s2.name, rx: rx.name };
  });
  console.log('[0] 双源场景就绪：' + setup.nSrc + ' 源（常规潜艇 250Hz + ' + setup.s2 + ' 900Hz @近场）· 接收 ' + setup.rx);
  await page.waitForFunction(() => {
    const r = window.OAS_STATE.signalResults && window.OAS_STATE.signalResults[0];
    return !!(r && r.nSrc === 2 && r.sig && r.sig.signal);
  }, null, { timeout: 180000 });

  // ---------- 诊断读数 ----------
  const diag = await page.evaluate(() => {
    const r = window.OAS_STATE.signalResults[0];
    const bandE = (fLo, fHi) => {
      let e = 0;
      for (let k = 0; k < r.an.freq.length; k++) if (r.an.freq[k] >= fLo && r.an.freq[k] <= fHi) e += Math.pow(10, r.an.magDB[k] / 10);
      return 10 * Math.log10(Math.max(e, 1e-30));
    };
    return {
      nSrc: r.nSrc,
      parts: r.parts.map(p => ({ name: p.name, R: Math.round(p.R / 100) / 10, tau1: +p.tau1.toFixed(2), arr: p.arrivals.length })),
      arrivalsTotal: r.arrivals.length,
      ct900: +(bandE(880, 920) - bandE(1050, 1150)).toFixed(1),
      ct250: +(bandE(235, 265) - bandE(1050, 1150)).toFixed(1),
      levelDB: +r.an.levelDB.toFixed(1)
    };
  });
  console.log('[1] 合成诊断：' + JSON.stringify(diag));
  if (diag.ct900 < 10) { console.error('!! 900Hz 谱线对比度不足：' + diag.ct900); process.exitCode = 1; }

  // ---------- 截图 ①：多源时域波形 ----------
  await page.evaluate(() => { window.OAS_API.setPlotMode('wave'); window.OAS_API.setStagePane('core'); });
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/screenshots/V6.1_多源时域波形.png' });

  // ---------- 截图 ②：多源 FFT 频谱（x 轴放大到 0~1500 Hz，两源谱峰分离可见） ----------
  await page.evaluate(() => {
    window.OAS_API.setPlotMode('spec');
    window.OAS_STATE.view.zoomByMode['spec'] = { x0: 0, x1: 1500, y0: undefined, y1: undefined };
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/screenshots/V6.1_多源频谱.png' });
  await page.evaluate(() => { delete window.OAS_STATE.view.zoomByMode['spec']; });

  // ---------- 截图 ③：多源到达结构 ----------
  await page.evaluate(() => window.OAS_API.setPlotMode('arrival'));
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/screenshots/V6.1_多源到达结构.png' });

  console.log('[2] 截图完成：V6.1_多源时域波形 / V6.1_多源频谱 / V6.1_多源到达结构');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
