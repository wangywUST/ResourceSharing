/* tools/probe-signal-v65.js —— V6.5 实机信号链一致性探针
 *
 *   复现并量化用户报告的两个现象：
 *     A. 多次移动声源后「某个源的接收波形是一条直线」—— 统计逐源 RMS，
 *        找出任何 -inf / 极低值的源（贴底接收、影区、零到达）。
 *     B. 两个完全同型、到接收点距离几乎相同的声源，接收幅度差很多 ——
 *        扫描两个源的距离（同方位近邻 / 等距不同方位），记录逐源接收级差。
 *   还会顺带核验：
 *     C. 接收深度超过该方位海底时，不再出现零信道（贴底自动钳制）。
 *     D. 每次重跑都从零重建（不存在上一批的残留分源）。
 *
 * 需先起服务：python -m http.server 8742 --bind 127.0.0.1
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

let FAIL = 0;
const ck = (ok, msg) => { if (!ok) { FAIL++; console.error('!! ' + msg); } };

const MEASURE = `(function () {
  const ST = window.OAS_STATE;
  function rms(arr, i0, i1) {
    let s = 0, n = 0;
    const a = Math.max(0, i0 | 0), b = Math.min(arr.length, i1 | 0);
    for (let i = a; i < b; i++) s += arr[i] * arr[i];
    n = Math.max(1, b - a);
    const v = Math.sqrt(s / n);
    return v > 0 ? 20 * Math.log10(v / 1e-6) : -999;
  }
  return ST.signalResults.map(r => ({
    rx: r.name, level: r.an ? r.an.levelDB : null,
    parts: (r.parts || []).map(p => ({
      name: p.name, R: p.R, nArr: p.arrivals.length,
      rms: p.sigP ? rms(p.sigP, r.sig.i0, r.sig.i1) : null,
      peak: p.sigP ? (() => { let mx = 0; for (let i = r.sig.i0; i < r.sig.i1 && i < p.sigP.length; i++) mx = Math.max(mx, Math.abs(p.sigP[i])); return mx > 0 ? 20 * Math.log10(mx / 1e-6) : -999; })() : null,
      shadow: !!p.shadow, synthetic: !!p.synthetic
    }))
  }));
})()`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); FAIL++; });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });
  await page.waitForFunction(() => !!(window.OAS_STATE.env && window.OAS_STATE.env.ssp && window.OAS_STATE.env.ssp.length > 2), null, { timeout: 60000 });

  /* ---------- 基础布置：低精度 + 4 方位（快），两个同型潜艇 ---------- */
  const base = await page.evaluate(() => {
    const ST = window.OAS_STATE, O = window.OAS, API = window.OAS_API;
    O.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 4; ST.cfg.maxRange = 30000;
    ST.view.sigNoise = false; ST.view.sigCoherent = true;
    while (ST.sources.length > 1) window.OAS.UI.A.delSource(ST.sources.length - 1);
    while (ST.receivers.length > 1) window.OAS.UI.A.delReceiver(ST.receivers.length - 1);
    const s0 = ST.sources[0];
    s0.libKey = 'diesel_sub'; s0.name = '潜艇A'; s0.autoName = false;
    s0.depth = 60; s0.sl = 145; s0.freq = 250; s0.bandwidth = 900; s0.lines = [5, 10, 20, 50];
    s0.directivity = 'omni';
    // 第二个源：完全同型
    API.addSourceLib('diesel_sub');
    const s1 = ST.sources[ST.sources.length - 1];
    s1.name = '潜艇B'; s1.autoName = false;
    s1.depth = 60; s1.sl = 145; s1.freq = 250; s1.bandwidth = 900; s1.lines = [5, 10, 20, 50];
    s1.directivity = 'omni';
    const rx = ST.receivers[0];
    /* 接收点放到区域中心（水深较深、四周都是水体）—— 默认布放在陆坡上，
     * 一圈方位里有浅滩/岛礁，会把"方位差异"和"水深差异"混在一起 */
    rx.lon = +(((ST.region.lonMin + ST.region.lonMax) / 2)).toFixed(4);
    rx.lat = +(((ST.region.latMin + ST.region.latMax) / 2)).toFixed(4);
    const bed = window.OAS.Geo.depthAt(ST.region, rx.lon, rx.lat);
    rx.type = 'point'; rx.depth = 100;
    // 挑出 8 个"源位置水深 > 200 m"的方位（避开岛礁/浅滩）
    const azs = [];
    for (let k = 0; k < 24 && azs.length < 8; k++) {
      const az = k * 15 * Math.PI / 180;
      const p = window.OAS.Geo.polarToLonLat(rx.lon, rx.lat, az, 12000);
      const d = window.OAS.Geo.depthAt(ST.region, p.lon, p.lat);
      if (isFinite(d) && d > 200) azs.push(az);
    }
    return { rxLon: rx.lon, rxLat: rx.lat, rxDepth: rx.depth, bed: bed, azs: azs,
             region: [ST.region.lonMin, ST.region.lonMax, ST.region.latMin, ST.region.latMax] };
  });
  console.log('基准：接收 ' + base.rxLon.toFixed(4) + '°E ' + base.rxLat.toFixed(4) + '°N 深 ' + base.rxDepth.toFixed(1) +
    ' m，海底 ' + (isFinite(base.bed) ? base.bed.toFixed(1) : '?') + ' m');

  /** 把两个源摆到等距 R、方位 az0 / az1，跑一次，返回逐源电平 */
  async function layoutAndRun(R, az0, az1, rOff, rxDepth) {
    await page.evaluate(([R, az0, az1, rOff, rxDepth]) => {
      const ST = window.OAS_STATE, G = window.OAS.Geo;
      const rx = ST.receivers[0];
      if (rxDepth !== undefined) rx.depth = rxDepth;
      const a = G.polarToLonLat(rx.lon, rx.lat, az0, R);
      const b = G.polarToLonLat(rx.lon, rx.lat, az1, R + (rOff || 0));
      const s0 = ST.sources[0], s1 = ST.sources[1];
      s0.lon = +a.lon.toFixed(5); s0.lat = +a.lat.toFixed(5);
      s1.lon = +b.lon.toFixed(5); s1.lat = +b.lat.toFixed(5);
      Object.assign(ST.view, { srcLon: s0.lon, srcLat: s0.lat, srcDepth: s0.depth });
      window.OAS_API.run();
    }, [R, az0, az1, rOff, rxDepth]);
    await page.waitForFunction(() => {
      const b = document.getElementById('btn-run');
      return b && !b.disabled && window.OAS_STATE.signalResults.length > 0;
    }, null, { timeout: 240000 });
    return await page.evaluate(MEASURE);
  }

  const D2R = Math.PI / 180;
  const rows = [];
  const AZS = base.azs.length >= 2 ? base.azs : [45 * D2R];
  console.log('可用方位（源位置水深 > 200 m）：' + AZS.map(a => Math.round(a / D2R) + '°').join(' '));
  /* A/B：同一方位、距离差从 0 到 600 m（远小于 1 dB 的几何差）
   * 判据分两层（V6.5 定标时实测确认）：
   *   · **非相干功率**差 < 2 dB —— 检验"幅度取自声场还是取自几何抽签"，是模型正确性判据；
   *   · **相干波形**差 < 6 dB —— 250 Hz、30~40 条多途的相干求和本来就随位置起伏几 dB
   *     （实测 ΔR=300 m 时非相干仅差 0.9 dB，相干差 4.1 dB，属真实多途干涉，不该抹平）。 */
  console.log('\n=== A. 同方位近邻两源（应当几乎等幅）===');
  for (const off of [0, 25, 60, 150, 300, 600]) {
    const res = await layoutAndRun(12000, AZS[0], AZS[0], off);
    const p = res[0].parts;
    const d = p.length >= 2 ? (p[0].rms - p[1].rms) : NaN;
    // 同一布局再跑一次「非相干叠加」（只重算信号，不重算场，很快）
    const nc = await page.evaluate(async (MEAS) => {
      const ST = window.OAS_STATE, A = window.OAS_API;
      const keep = ST.view.sigCoherent;
      ST.view.sigCoherent = false;
      A.runSignal();
      const m = eval(MEAS);
      ST.view.sigCoherent = keep;
      A.runSignal();
      return m;
    }, MEASURE);
    const np = nc[0].parts;
    const dn = np.length >= 2 ? Math.abs(np[0].rms - np[1].rms) : NaN;
    rows.push({ kind: 'same-az', off, d, dn, p });
    console.log('  ΔR=' + String(off).padStart(3) + ' m  A(' + p[0].nArr + '条) ' + p[0].rms.toFixed(2) +
      ' dB   B(' + p[1].nArr + '条) ' + p[1].rms.toFixed(2) + ' dB   相干差 ' + d.toFixed(2) +
      ' dB ｜ 非相干差 ' + dn.toFixed(2) + ' dB');
    ck(Math.abs(dn) < 2, '同方位 ΔR=' + off + ' m 时两源非相干功率差 ' + dn.toFixed(2) + ' dB（应 < 2 dB）');
    ck(Math.abs(d) < 6, '同方位 ΔR=' + off + ' m 时两源相干波形差 ' + d.toFixed(2) + ' dB（应 < 6 dB）');
  }

  /* A2：等距、不同方位（12000 m 圆上均布 8 个方位，看电平方位离散度） */
  console.log('\n=== B. 等距不同方位（12 km 圆，方位 0~315°）===');
  const azLevels = [];
  for (const az of AZS) {
    const res = await layoutAndRun(12000, az, az, 0);
    const p = res[0].parts;
    azLevels.push(p[0].rms);
    console.log('  方位 ' + String(Math.round(az / D2R)).padStart(3) + '°  ' + p[0].nArr + ' 条到达，' + p[0].rms.toFixed(2) + ' dB  (TL ' + (isFinite(p[0].tlPoint) ? p[0].tlPoint.toFixed(1) : '—') + ')');
    ck(p[0].rms > -100, '方位 ' + Math.round(az / D2R) + '° 的源波形为直线（RMS=' + p[0].rms.toFixed(0) + '）');
  }
  const spread = Math.max.apply(null, azLevels) - Math.min.apply(null, azLevels);
  console.log('  方位离散度 ' + spread.toFixed(2) + ' dB（含真实地形/声道方位差异，允许 ≤ 15 dB）');
  ck(spread < 15, '等距不同方位的接收级离散 ' + spread.toFixed(1) + ' dB 过大');

  /* C：贴底接收（深度 = 海底 - 0.5 m）—— 旧版这里几乎必然是直线 */
  console.log('\n=== C. 贴底接收（rx.depth ≈ 海底 - 0.5 m）===');
  const resC = await layoutAndRun(12000, AZS[0], AZS[AZS.length - 1], 0, Math.max(2, base.bed - 0.5));
  resC[0].parts.forEach(p => {
    console.log('  ' + p.name + '：' + p.nArr + ' 条到达，RMS ' + p.rms.toFixed(2) + ' dB' +
      (p.synthetic ? '（虚抵达）' : '') + (p.shadow ? '（影区）' : ''));
    ck(p.rms > -100, '贴底接收时 ' + p.name + ' 的波形是直线');
  });

  /* D：反复移动后重跑，结果不得残留上一次的分源 */
  console.log('\n=== D. 连续 6 次改位置重跑（检查残留 / 直线）===');
  for (let k = 0; k < 6; k++) {
    const res = await layoutAndRun(8000 + k * 2000, AZS[k % AZS.length], AZS[(k + 1) % AZS.length], k * 40, 100);
    const p = res[0].parts;
    const bad = p.filter(x => !(x.rms > -100));
    console.log('  #' + (k + 1) + ' R=' + (8000 + k * 2500) + ' m  ' +
      p.map(x => x.name + ' ' + x.rms.toFixed(1) + 'dB/' + x.nArr + '条').join('  |  ') +
      '  合计 ' + res[0].level.toFixed(2) + ' dB');
    ck(res.length === 1, '第 ' + (k + 1) + ' 次重跑出现了 ' + res.length + ' 个接收结果（应为 1，说明有残留）');
    ck(p.length === 2, '第 ' + (k + 1) + ' 次重跑的分源数 = ' + p.length + '（应为 2）');
    ck(bad.length === 0, '第 ' + (k + 1) + ' 次重跑中有 ' + bad.length + ' 个源的波形是直线');
  }

  /* E：指向性连续性 —— 同型扇形源、方位跨过扇缘时不得出现 20 dB 阶跃 */
  console.log('\n=== E. 扇形指向性跨扇缘的连续性（同型源，方位 25°→45°）===');
  const dirs = await page.evaluate(() => {
    const S = window.OAS.Source, out = [];
    for (let a = 0; a <= 60; a += 5) out.push([a, S.directivityDB({ directivity: 'sector', sectorDeg: 60, dirTiltDeg: 0 }, a * Math.PI / 180)]);
    return out;
  });
  let maxStep = 0;
  for (let i = 1; i < dirs.length; i++) maxStep = Math.max(maxStep, Math.abs(dirs[i][1] - dirs[i - 1][1]));
  console.log('  D(az)：' + dirs.map(d => d[0] + '°=' + d[1].toFixed(1)).join(' '));
  console.log('  相邻 5° 最大跳变 ' + maxStep.toFixed(2) + ' dB');
  ck(maxStep < 6, '指向性在扇缘仍有 ' + maxStep.toFixed(1) + ' dB 的跳变');

  console.log('\n' + (FAIL ? '✗ 失败 ' + FAIL + ' 项' : '✓ 全部通过'));
  await browser.close();
  process.exit(FAIL ? 1 : 0);
})();
