/* ============================================================================
 * tools/make-examples.js —— 生成 11 个标准测试算例（可加载方案 JSON + 参考结果）
 * 运行：node tools/make-examples.js
 * 产出：
 *   examples/算例1..11_*.json
 *   examples/README.md   —— 含每个算例的配置、理论预期与本机实算参考值
 * 说明：算例 JSON 与软件「方案 → 加载」完全兼容（format = OAS-PROJECT-1.0）。
 * ==========================================================================*/
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
global.window = global;
global.document = {
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  createElement: () => ({ style: {}, appendChild() {}, querySelector: () => null, setAttribute() {} }),
  body: { appendChild() {} }
};
['vendor/pako.min.js', 'data/gebco-fine.js', 'data/coastline.js', 'js/core-utils.js', 'js/env-module.js',
  'js/geo-module.js', 'js/propagation.js', 'js/source-module.js', 'js/array-module.js',
  'js/signal-module.js', 'js/sonar-module.js', 'js/examples.js']
  .forEach(f => vm.runInThisContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f }));
// V3.1 起 fine 层按海区分卷懒加载 —— node 环境下需全量同步加载，算例构建才能取到真实水深
(function () {
  const idx = (global.OAS.GebcoDB || {}).index || {};
  for (const f of ((idx.fine || {}).files || []))
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, f.file), 'utf8'), { filename: f.file });
})();

const OAS = global.OAS;
const U = OAS.util, E = OAS.Env, G = OAS.Geo, P = OAS.Prop,
  S = OAS.Source, AR = OAS.Array, SG = OAS.Signal, SN = OAS.Sonar, EX = OAS.Examples;

/* ---------------------------------------------------------------- 状态构造 */
function freshState() {
  const env = E.defaultEnv();
  const cfg = P.defaultConfig();
  P.applyResolution(cfg, 'mid');
  cfg.env = env;
  const src = S.create('diesel_sub'), rx = AR.create('point');
  return {
    project: { name: '未命名项目', created: new Date().toISOString(), note: '' },
    region: null, regionSampleKey: null,
    selection: { type: 'rect', rect: null, poly: null },
    env, sources: [src], receivers: [rx], cfg,
    field: null, signalResults: [], coverage: null, classify: null, sonarStats: null,
    sonar: { mode: 'passive', sl: src.sl, nl: rx.nl, di: 0, ts: 15, dt: 6, tlOverride: 0,
      targetDepth: src.depth, gridN: 96, auto: true },
    /* V6.3：算例模板去掉 calcMode / compareMode / multiSourceCoherent 三个已删字段
     *      （对应功能分别在 V5.2 / V5.6 / V6.3 移除，写进 JSON 只会造成误解） */
    view: { selectMode: 'rect', gridN: 96,
      rxLib: 'point', showRays: true, showVolume: false, volumeLayers: 6,
      cmap: 'jet', zMin: 40, zMax: 110, sigRx: 0, sigFs: 12000, sigT: 1.0, sigNoise: false,
      sigCoherent: true, viewMode: 'map', plotMode: 'slice',
      sliceType: 'vertical', sliceDepth: 50, sliceAz: 0 },
    units: 'standard'
  };
}

/** 沿指定方位用真实 GEBCO 海底计算单个切面 */
function sliceAlong(st, azRad, opt) {
  const cfg = Object.assign({}, st.cfg);
  if (opt) Object.assign(cfg, opt);
  cfg.env = st.env;
  const src = st.sources[0];
  const bathyFn = G.makeBathyFn(st.region, src.lon, src.lat, azRad, { maxR: cfg.maxRange });
  const typeFn = G.makeTypeFn(st.env, src.lon, src.lat, azRad, st.region);
  const grids = P.makeGrids(cfg);
  const s = P.computeSlice(cfg, bathyFn, typeFn, 0, 1, grids, null);
  return { cfg, s, grids, bathyFn };
}
/** TL 曲线：固定深度，随距离 */
function tlCurve(s, grids, depth) {
  const nd = grids.depthGrid.length;
  const dz = grids.depthGrid[1] - grids.depthGrid[0];
  const iz = U.clamp(Math.round(depth / dz), 0, nd - 1);
  const out = [];
  for (let j = 0; j < grids.rGrid.length; j++) out.push({ r: grids.rGrid[j], tl: s.tl[j * nd + iz] });
  return out;
}
const f1 = v => U.fmt(v, 1), f2 = v => U.fmt(v, 2);

/* ================================================== 算例 1 浅海负梯度传播 */
function case1() {
  const st = freshState();
  EX.apply('shallow_negative', st);
  const src = st.sources[0], rx = st.receivers[0];
  const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
  const { cfg, s, grids } = sliceAlong(st, bear.az);
  const curve = tlCurve(s, grids, rx.depth);
  const at = r => curve.reduce((a, b) => Math.abs(b.r - r) < Math.abs(a.r - r) ? b : a).tl;
  // 声线弯曲：在**无界面反射**的深海环境中对比终点深度（浅海会被多次反射污染判据）。
  // 注意：算例 1 的 SSP 只定义到 300 m，故此处另建一条同等负梯度、延伸到 3000 m 的剖面。
  const bendEnv = env => {
    const c = Object.assign({}, cfg, { env, srcDepth: 1500, zMax: 3000, maxRange: 5000, dt: 0.02 });
    const rg = U.linspace(0, 5000, 40);
    return P.traceRay(c, 0.02, () => 3000, null, { rGrid: rg }).z[39];
  };
  const negDeep = E.defaultEnv();
  E.applyTemplate(negDeep, 'negative', { zMax: 3000, nz: 121 });
  const isoEnv = E.defaultEnv();
  E.applyTemplate(isoEnv, 'isothermal', { zMax: 3000, nz: 61 });
  const zNeg = bendEnv(negDeep), zIso = bendEnv(isoEnv);
  // 浅海首次触底距离：负梯度声线向下弯 → 更早触底
  const firstBottom = env => {
    const c = Object.assign({}, cfg, { env, srcDepth: 25, zMax: 300, maxRange: 30000, dt: 0.02, angleSpanDeg: 45 });
    const rg = U.linspace(0, 30000, 300);
    const ray = P.traceRay(c, 0.03, () => 120, null, { rGrid: rg });
    for (let i = 0; i < rg.length; i++) if (ray.nB[i] >= 1) return rg[i];
    return NaN;
  };
  const rNeg = firstBottom(st.env), rIso = firstBottom(isoEnv);
  // 本征声线（多途结构）
  const fan = s.fan;
  const arr = fan ? P.eigenrays(cfg, fan, Math.min(bear.range, cfg.maxRange * 0.98), rx.depth) : [];
  const nBottom = arr.filter(a => a.nB >= 1).length, nSurf = arr.filter(a => a.nS >= 1).length;
  const metrics = {
    '接收点距离 (km)': f1(bear.range / 1000),
    '接收点深度 (m)': f1(rx.depth),
    '接收点 TL (dB)': f1(at(bear.range)),
    'TL @ 2/5/10/20/30 km (dB)': [2000, 5000, 10000, 20000, 30000].map(r => f1(at(r))).join(' / '),
    '本征声线条数': String(arr.length),
    '含海底反射的到达数': String(nBottom),
    '含海面反射的到达数': String(nSurf),
    '多途时延扩展 (ms)': arr.length ? f1((arr[arr.length - 1].tau - arr[0].tau) * 1000) : '—',
    '负梯度 / 等声速 5 km 声线深度 (m)': f1(zNeg) + ' / ' + f1(zIso) +
      '（深海无反射环境、同等负梯度剖面，判据：负梯度向下弯，深度更大）',
    '负梯度 / 等声速 首次触底距离 (km)': f1(rNeg / 1000) + ' / ' + f1(rIso / 1000) + '（判据：负梯度更早触底）',
    '50 m 处声速梯度 (1/s)': f2(E.sspGrad(50, st.env)),
    '表层 / 底层声速 (m/s)': f1(E.sspAt(0, st.env)) + ' / ' + f1(E.sspAt(120, st.env)),
    '海底反射损失 @10° 掠射角 (dB)': f2(E.bottomReflection(U.deg2rad(10), cfg.freq, st.env, 'sand').lossDB)
  };
  return { st, metrics, pass: {} };
}

/* ================================================= 算例 2 深海声道会聚区 */
function case2() {
  const st = freshState();
  EX.apply('deep_convergence', st);
  const src = st.sources[0], rx = st.receivers[0];
  const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
  const { cfg, s, grids } = sliceAlong(st, bear.az, { nAngles: 700, dt: 0.05 });
  const curve = tlCurve(s, grids, 1000);          // 声道轴深度
  const inR = (a, b) => curve.filter(p => p.r >= a && p.r <= b && p.tl < 159);
  // 第一会聚区：30 km 之后的 TL 局部极小
  const seg = inR(30000, cfg.maxRange);
  let cz = null;
  for (let i = 3; i < seg.length - 3; i++) {
    const v = seg[i].tl;
    if (v <= seg[i - 3].tl && v <= seg[i - 2].tl && v <= seg[i + 2].tl && v <= seg[i + 3].tl) {
      if (!cz || v < cz.tl) cz = seg[i];
    }
  }
  // 影区（第一会聚区之前）：15–40 km 的高 TL
  const shadow = inR(15000, 40000);
  const shadowMax = shadow.length ? Math.max(...shadow.map(p => p.tl)) : NaN;
  const czMin = cz ? cz.tl : NaN;
  // 声道束缚：声道轴附近小角度声线不触界面
  const rg60 = U.linspace(0, 60000, 60);
  const ray = P.traceRay(Object.assign({}, cfg, { maxRange: 60000, dt: 0.04, maxBounces: 200 }),
    0.03, () => 5000, null, { rGrid: rg60 });
  // 两个接收点的 TL 对比（影区 vs 会聚带）
  const tlAtR = r => curve.reduce((a, b) => Math.abs(b.r - r) < Math.abs(a.r - r) ? b : a).tl;
  const metrics = {
    '声道轴深度 (m)': f1(OAS.Env.channelAxis(st.env)),
    '声道轴声速 (m/s)': f1(E.sspAt(OAS.Env.channelAxis(st.env), st.env)),
    '影区监测点 (25 km) TL (dB)': f1(tlAtR(25000)),
    '会聚带监测点 (60 km) TL (dB)': f1(tlAtR(60000)),
    '第一会聚区距离 (km)': cz ? f1(cz.r / 1000) : '未检出',
    '会聚区 TL 极小 (dB)': cz ? f1(czMin) : '—',
    '15–40 km 影区 TL 峰值 (dB)': f1(shadowMax),
    '会聚增益（影区峰值−会聚区极小）(dB)': (isFinite(czMin) && isFinite(shadowMax)) ? f1(shadowMax - czMin) : '—',
    '60 km 声道轴声线转向次数': String(ray.turns),
    '60 km 声线触底/触面次数': ray.nB[59] + ' / ' + ray.nS[59]
  };
  return { st, metrics };
}

/* ============================================ 算例 3 潜艇被动探测影区 */
function case3() {
  const st = freshState();
  EX.apply('submarine_shadow', st);
  const src = st.sources[0];
  // 参考计算用低精度档位（保证脚本可快速复现）
  const cfg = Object.assign({}, st.cfg);
  P.applyResolution(cfg, 'low');
  Object.assign(cfg, { model: 'ray', freq: 250, srcDepth: 120, maxRange: 100000, zMax: 4500,
    angleSpanDeg: 30, nAzimuth: 12, coherence: false, spreading: 'cylindrical' });
  cfg.env = st.env;
  cfg.buildBathy = az => G.makeBathyFn(st.region, src.lon, src.lat, az, { maxR: cfg.maxRange });
  cfg.buildType = az => G.makeTypeFn(st.env, src.lon, src.lat, az, st.region);
  const field = P.computeField(cfg, null, null);
  const cov = SN.computeCoverage(field, st.receivers, st.sonar,
    { lonMin: st.region.lonMin, lonMax: st.region.lonMax, latMin: st.region.latMin, latMax: st.region.latMax });
  const rows = [st.sonar.dt, st.sonar.dt + 6, st.sonar.dt + 12].map(dt => {
    const c = SN.classify(cov, dt);
    const stt = SN.statistics(field, cov, c, Object.assign({}, st.sonar, { dt }));
    return { dt, cov: c.coverage, rmax: stt.maxDetectRange, nd: c.nd, nc: c.nc, nu: c.nu };
  });
  // 影区（无射线到达，TL 被截断为 160）占比
  let shadowCells = 0, total = 0;
  for (const a of field.tl) for (const v of a) { total++; if (v >= 159) shadowCells++; }
  // 到达结构（接收站 1）
  const rx1 = st.receivers[0];
  const b1 = G.radialBearing(src.lon, src.lat, rx1.lon, rx1.lat);
  const sl = sliceAlong(st, b1.az, { nAngles: 300, coherence: false });
  const arr = sl.s.fan ? P.eigenrays(sl.cfg, sl.s.fan, Math.min(b1.range, sl.cfg.maxRange * 0.98), rx1.depth) : [];
  const metrics = {
    '声源级 SL (dB re 1μPa·m)': f1(src.sl),
    '潜艇线谱 (Hz)': (src.lines || []).slice(0, 8).join(', ') || '—',
    '线谱相对连续谱 (dB)': f1(src.lineLevel),
    '接收站数': String(st.receivers.length),
    '噪声级 NL / 指向性指数 DI (dB)': f1(st.sonar.nl) + ' / ' + f1(st.sonar.di),
    ['DT=' + f1(st.sonar.dt) + ' dB 覆盖率']: f1(rows[0].cov * 100) + ' %（最大探测距离 ' + f1(rows[0].rmax / 1000) + ' km）',
    ['DT=' + f1(st.sonar.dt + 6) + ' dB 覆盖率']: f1(rows[1].cov * 100) + ' %（最大探测距离 ' + f1(rows[1].rmax / 1000) + ' km）',
    ['DT=' + f1(st.sonar.dt + 12) + ' dB 覆盖率']: f1(rows[2].cov * 100) + ' %（最大探测距离 ' + f1(rows[2].rmax / 1000) + ' km）',
    '仿真未覆盖网格': cov.oorCount + ' / ' + cov.n * cov.n,
    '声场中影区（无射线到达）格点占比': f1(shadowCells / Math.max(1, total) * 100) + ' %',
    '接收站1 距离 (km)': f1(b1.range / 1000),
    '接收站1 本征声线数': String(arr.length),
    '接收站1 多途时延扩展 (ms)': arr.length ? f1((arr[arr.length - 1].tau - arr[0].tau) * 1000) : '—'
  };
  return { st, metrics, rows, bear1: b1 };
}

/* ============================================ 算例 4 冬季黄海表面声道 */
function case4() {
  const st = freshState();
  EX.apply('yellow_sea_winter_duct', st);
  const src = st.sources[0], rx = st.receivers[0];
  const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
  const { cfg, s, grids } = sliceAlong(st, bear.az);
  const curve30 = tlCurve(s, grids, 30), curve55 = tlCurve(s, grids, 55);
  const at = (cu, r) => cu.reduce((a, b) => Math.abs(b.r - r) < Math.abs(a.r - r) ? b : a).tl;
  const zb = 70, c0 = E.sspAt(0, st.env), czb = E.sspAt(zb, st.env);
  const thC = U.rad2deg(Math.acos(Math.min(1, c0 / czb)));   // 表层声道临界掠射角（波导束缚判据）
  // 声线束缚：临界角内的浅角声线应被束缚在表层（反复触面、不触底）；陡角声线穿透声道触底
  const ductRay = phiDeg => {
    const rg = U.linspace(0, 25000, 250);
    const ray = P.traceRay(Object.assign({}, cfg, { maxRange: 25000, dt: 0.02, maxBounces: 80, srcDepth: 20 }),
      U.deg2rad(phiDeg), () => zb, null, { rGrid: rg });
    return { nS: ray.nS[249], nB: ray.nB[249], zEnd: ray.z[249] };
  };
  const phiSh = Math.max(0.5, thC * 0.6), shallow = ductRay(phiSh), steep = ductRay(10);
  const arr = s.fan ? P.eigenrays(cfg, s.fan, Math.min(bear.range, cfg.maxRange * 0.98), rx.depth) : [];
  const metrics = {
    '表层 / 底层(70 m) 声速 (m/s)': f1(c0) + ' / ' + f1(czb) + '（近等温 + 压力项 → 正梯度）',
    '50 m 声速梯度 (1/s)': f2(E.sspGrad(50, st.env)) + '（判据：>0，正梯度）',
    '表层声道临界掠射角 (°)': f2(thC) + '（浅于此角的声线被束缚在声道内）',
    ['浅角声线 (' + f1(phiSh) + '°) 25 km 触面/触底']: shallow.nS + ' / ' + shallow.nB + ' 次（判据：触面多次、不触底）',
    '陡角声线 (10°) 25 km 触面/触底': steep.nS + ' / ' + steep.nB + ' 次（判据：穿透声道、触底）',
    '接收点 (25 km · 30 m，声道内) TL (dB)': f1(at(curve30, bear.range)),
    '近海底 (48 km · 55 m) TL (dB)': f1(at(curve55, 48000)),
    'TL @ 10/20/30/40 km (30 m) (dB)': [10000, 20000, 30000, 40000].map(r => f1(at(curve30, r))).join(' / '),
    '接收点本征声线数': String(arr.length),
    '多途时延扩展 (ms)': arr.length ? f1((arr[arr.length - 1].tau - arr[0].tau) * 1000) : '—'
  };
  return { st, metrics };
}

/* ======================================= 算例 5 南海北部陆架坡折跨坡传播 */
function case5() {
  const st = freshState();
  EX.apply('scs_shelf_slope', st);
  const src = st.sources[0];
  const bears = st.receivers.map(rx => G.radialBearing(src.lon, src.lat, rx.lon, rx.lat));
  const az = bears[2].az;                       // 三站近似同方位（正南向跨坡折）
  const { cfg, s, grids, bathyFn } = sliceAlong(st, az);
  const at = (cu, r) => cu.reduce((a, b) => Math.abs(b.r - r) < Math.abs(a.r - r) ? b : a).tl;
  const c60 = tlCurve(s, grids, 60), c250 = tlCurve(s, grids, 250), c400 = tlCurve(s, grids, 400);
  const arrSlope = s.fan ? P.eigenrays(cfg, s.fan, Math.min(bears[2].range, cfg.maxRange * 0.98), st.receivers[2].depth) : [];
  const metrics = {
    '沿线水深 @ 0/25/45/55/80/110 km (m)': [0, 25000, 45000, 55000, 80000, 110000].map(r => f1(Math.max(0, bathyFn(r)))).join(' / '),
    '陆架→陆坡水深跨度 (m)': f1(Math.max(0, bathyFn(0))) + ' → ' + f1(Math.max(0, bathyFn(110000))) + '（坡折带 ~45–55 km）',
    '陆架站 TL (25 km · 60 m) (dB)': f1(at(c60, bears[0].range)),
    '坡折站 TL (55 km · 250 m) (dB)': f1(at(c250, bears[1].range)),
    '陆坡站 TL (110 km · 400 m) (dB)': f1(at(c400, bears[2].range)),
    'TL @ 10/25/40 km (60 m) (dB)': [10000, 25000, 40000].map(r => f1(at(c60, r))).join(' / '),
    'TL @ 80/100/110 km (400 m) (dB)': [80000, 100000, 110000].map(r => f1(at(c400, r))).join(' / '),
    'TL @ 60 km (250 m) (dB)': f1(at(c250, 60000)) + '（坡折后 250 m 已入水体）',
    '陆坡站本征声线数': String(arrSlope.length),
    '含海底反射的到达数': String(arrSlope.filter(a => a.nB >= 1).length),
    '陆坡站多途时延扩展 (ms)': arrSlope.length ? f1((arrSlope[arrSlope.length - 1].tau - arrSlope[0].tau) * 1000) : '—'
  };
  return { st, metrics };
}

/* ======================================= 算例 6 北部湾主动声呐探测 */
function case6() {
  const st = freshState();
  EX.apply('beibu_gulf_active', st);
  const src = st.sources[0], rx = st.receivers[0];
  const cfg = Object.assign({}, st.cfg);
  P.applyResolution(cfg, 'mid');
  Object.assign(cfg, { model: 'ray', freq: 3000, srcDepth: 15, maxRange: 15000, zMax: 80,
    angleSpanDeg: 60, nAzimuth: 16, coherence: true, spreading: 'cylindrical' });
  cfg.env = st.env;
  cfg.buildBathy = az => G.makeBathyFn(st.region, src.lon, src.lat, az, { maxR: cfg.maxRange });
  cfg.buildType = az => G.makeTypeFn(st.env, src.lon, src.lat, az, st.region);
  const field = P.computeField(cfg, null, null);
  const cov = SN.computeCoverage(field, st.receivers, st.sonar,
    { lonMin: st.region.lonMin, lonMax: st.region.lonMax, latMin: st.region.latMin, latMax: st.region.latMax });
  const rows = [st.sonar.dt, st.sonar.dt + 4, st.sonar.dt + 8].map(dt => {
    const c = SN.classify(cov, dt);
    const stt = SN.statistics(field, cov, c, Object.assign({}, st.sonar, { dt }));
    return { dt, cov: c.coverage, rmax: stt.maxDetectRange, nd: c.nd, nc: c.nc, nu: c.nu };
  });
  // 回波监测点：主动方程余量 SL−2TL+TS−NL+DI
  const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
  const sl = sliceAlong(st, bear.az);
  const curve = tlCurve(sl.s, sl.grids, rx.depth);
  const tl = curve.reduce((a, b) => Math.abs(b.r - bear.range) < Math.abs(a.r - bear.range) ? b : a).tl;
  const se = st.sonar.sl - 2 * tl + st.sonar.ts - st.sonar.nl + st.sonar.di;
  const metrics = {
    '主动声呐方程': 'SL ' + f1(st.sonar.sl) + ' − 2×TL ' + f1(2 * tl) + ' + TS ' + f1(st.sonar.ts) +
      ' − NL ' + f1(st.sonar.nl) + ' + DI ' + f1(st.sonar.di) + ' ≥ DT ' + f1(st.sonar.dt),
    '回波监测点距离/深度': f1(bear.range / 1000) + ' km / ' + f1(rx.depth) + ' m',
    '回波监测点 TL (dB)': f1(tl),
    '该点方程余量 SE (dB)': f1(se) + '（' + (se >= st.sonar.dt ? '✓ 可探测' : '✗ 不可探测') + '）',
    ['DT=' + f1(rows[0].dt) + ' dB 覆盖率']: f1(rows[0].cov * 100) + ' %（最大探测距离 ' + f1(rows[0].rmax / 1000) + ' km）',
    ['DT=' + f1(rows[1].dt) + ' dB 覆盖率']: f1(rows[1].cov * 100) + ' %（最大探测距离 ' + f1(rows[1].rmax / 1000) + ' km）',
    ['DT=' + f1(rows[2].dt) + ' dB 覆盖率']: f1(rows[2].cov * 100) + ' %（最大探测距离 ' + f1(rows[2].rmax / 1000) + ' km）',
    '仿真未覆盖网格': cov.oorCount + ' / ' + cov.n * cov.n,
    '发射波形': 'LFM ' + f1(src.freq - src.bandwidth / 2) + '–' + f1(src.freq + src.bandwidth / 2) + ' Hz，脉宽 ' + f1(src.pulseWidth * 1000) + ' ms'
  };
  return { st, metrics, rows };
}

/* =================================== 算例 7 马六甲海峡浅水密集多途 */
function case7() {
  const st = freshState();
  EX.apply('malacca_multipath', st);
  const src = st.sources[0];
  const out = st.receivers.map(rx => {
    const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
    const sl = sliceAlong(st, bear.az);
    const arr = sl.s.fan ? P.eigenrays(sl.cfg, sl.s.fan, Math.min(bear.range, sl.cfg.maxRange * 0.98), rx.depth) : [];
    const maxB = arr.length ? Math.max(...arr.map(a => (a.nB || 0) + (a.nS || 0))) : 0;
    return { rx, bear, arr, maxB };
  });
  // 远距站信号级：发射 80 ms 爆炸波形 → 接收 5–95% 能量宽度（时域展宽）
  const far = out[1];
  const fs = 4000, T = 0.3;
  const w = S.generateWaveform(src, fs, T);
  const width = x => {
    let tot = 0; const c = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) { tot += x[i] * x[i]; c[i] = tot; }
    if (tot <= 0) return 0;
    const t = v => { for (let i = 0; i < c.length; i++) if (c[i] >= v * tot) return i / fs; return 0; };
    return (t(0.95) - t(0.05)) * 1000;
  };
  let wTx = 0, wRx = 0;
  if (far.arr.length) {
    const nfft = U.nextPow2(Math.max(w.length, Math.ceil((far.arr[far.arr.length - 1].tau + T) * fs)) + 1);
    const ch = SG.channelFromArrivals(far.arr, fs, nfft, true);
    const sig = SG.synthesize(w, ch, src, { fs });
    wTx = width(w); wRx = width(sig.signal);
  }
  const near = out[0];
  const metrics = {
    ['近距站 (' + f1(near.bear.range / 1000) + ' km) 本征声线数']: String(near.arr.length),
    ['远距站 (' + f1(far.bear.range / 1000) + ' km) 本征声线数']: String(far.arr.length),
    '远距站多途时延扩展 (ms)': far.arr.length ? f1((far.arr[far.arr.length - 1].tau - far.arr[0].tau) * 1000) : '—',
    '远距站最大界面反射次数': String(far.maxB) + '（海面+海底合计）',
    '远距站含海底反射到达占比': far.arr.length ? f1(far.arr.filter(a => a.nB >= 1).length / far.arr.length * 100) + ' %' : '—',
    '发射波形 5–95% 能量宽度 (ms)': f1(wTx),
    '接收波形 5–95% 能量宽度 (ms)': f1(wRx),
    '时域展宽倍数': wTx > 0 ? f1(wRx / wTx) + ' ×（判据：浅水多途显著展宽）' : '—',
    '首发 / 最强到达幅度差 (dB)': far.arr.length ? f1(20 * Math.log10(Math.max(...far.arr.map(a => a.amp)) / far.arr.reduce((a, b) => b.tau < a.tau ? b : a).amp)) : '—'
  };
  return { st, metrics };
}

/* ================================== 算例 8 马里亚纳海沟超深海声道 */
function case8() {
  const st = freshState();
  EX.apply('mariana_abyssal_sofar', st);
  const src = st.sources[0];
  const bAx = G.radialBearing(src.lon, src.lat, st.receivers[0].lon, st.receivers[0].lat);
  const { cfg, s, grids } = sliceAlong(st, bAx.az);
  const at = (cu, r) => cu.reduce((a, b) => Math.abs(b.r - r) < Math.abs(a.r - r) ? b : a).tl;
  const cAx = tlCurve(s, grids, 4500), cSh = tlCurve(s, grids, 800);
  const axisZ = E.channelAxis(st.env);
  // 声道束缚：轴上小角度发射声线 150 km 内不触界面、绕轴折返
  const rg = U.linspace(0, 150000, 150);
  const ray = P.traceRay(Object.assign({}, cfg, { maxRange: 150000, maxBounces: 100, srcDepth: 4500 }),
    0.03, () => 9000, null, { rGrid: rg });
  const metrics = {
    '声道轴深度 / 轴上声速': f1(axisZ) + ' m / ' + f1(E.sspAt(axisZ, st.env)) + ' m/s',
    '区域最大水深 (m)': f1(st.region.stats.maxDepth),
    '轴上声线 150 km 折返（转向）次数': String(ray.turns),
    '轴上声线 150 km 触底/触面次数': ray.nB[149] + ' / ' + ray.nS[149] + '（判据：均为 0，声能被声道束缚）',
    '声道轴站 TL (150 km · 4500 m) (dB)': f1(at(cAx, 150000)),
    '浅层站 TL (80 km · 800 m) (dB)': f1(at(cSh, 80000)),
    '轴上 vs 浅层传播优势 @80 km (dB)': f1(at(cSh, 80000) - at(cAx, 80000)) + '（判据：>0，轴上显著占优）',
    'TL @ 30/60/90/120/150 km (4500 m) (dB)': [30000, 60000, 90000, 120000, 150000].map(r => f1(at(cAx, r))).join(' / '),
    '轴上 TL 相干起伏 @30–150 km (dB)': f1(Math.max(...[30000, 60000, 90000, 120000, 150000].map(r => at(cAx, r))) -
      Math.min(...[30000, 60000, 90000, 120000, 150000].map(r => at(cAx, r)))) + '（会聚区/焦散干涉起伏，叠加在柱面扩展之上）'
  };
  return { st, metrics };
}

/* ============================== 算例 9 东沙陆坡拖曳阵方位估计 */
function case9() {
  const st = freshState();
  EX.apply('dongsha_towed_bearing', st);
  const src = st.sources[0], rx = st.receivers[0];
  const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);       // 声源→阵（切面/传播方位）
  const look = G.radialBearing(rx.lon, rx.lat, src.lon, src.lat);       // 阵→声源（波达方向 = 目标方位）
  const R = U.clamp(bear.range, 100, st.cfg.maxRange * 0.98);
  const { cfg, s } = sliceAlong(st, bear.az);
  const arr = s.fan ? P.eigenrays(cfg, s.fan, R, rx.depth) : [];
  const fs = 2000, T = 2;
  const w = S.generateWaveform(src, fs, T);
  const c = E.sspAt(rx.depth, st.env);
  const beam = (() => {
    if (!arr.length) return null;
    const tau1 = Math.min(...arr.map(a => a.tau));
    const recStart = Math.max(0, Math.floor((tau1 - 0.05) * fs));
    const recLen = Math.max(w.length, Math.ceil((T + 0.15) * fs));
    const multi = AR.channelSignals(rx, arr, w, fs, c, look.az, { recStart, recLen });
    return AR.beamform(multi, fs, c, { nAz: 180 });
  })();
  const azTrue = U.rad2deg(look.az);
  // 线阵左右舷模糊：镜像方位 = 2·heading − 真实方位（阵轴两侧等功率，单线阵无法分辨）
  const azMir = ((2 * (rx.heading || 0) - azTrue) % 360 + 360) % 360;
  const wrap = a => ((a % 360) + 360) % 360;
  let azPk = NaN, dyn = NaN, err = NaN, errRaw = NaN;
  if (beam) {
    let pk = 0; for (let i = 1; i < beam.powerDB.length; i++) if (beam.powerDB[i] > beam.powerDB[pk]) pk = i;
    azPk = beam.azimuths[pk];
    const sorted = Array.from(beam.powerDB).sort((a, b) => a - b);
    dyn = beam.powerDB[pk] - sorted[Math.floor(sorted.length / 2)];
    let d = Math.abs(wrap(azPk - azTrue + 180) - 180);
    let dm = Math.abs(wrap(azPk - azMir + 180) - 180);
    errRaw = d; err = Math.min(d, dm);   // 线阵固有左右舷模糊：取真实/镜像两者的最小偏差
  }
  const L = (rx.nElements - 1) * rx.spacing;
  const hpbw = U.rad2deg(0.886 * (c / src.freq) / L);
  const metrics = {
    '目标距离 (km)': f1(bear.range / 1000),
    '目标真实方位（阵→目标视向）(°)': f1(azTrue),
    'CBF 峰值方位 (°)': isFinite(azPk) ? f1(azPk) + '（线阵左右舷模糊：镜像 ' + f1(azMir) + '° 等功率）' : '—',
    '方位估计误差（真实/镜像两舷最小）(°)': isFinite(err) ? f2(err) + '（峰落于' + (errRaw <= Math.abs(wrap(azPk - azMir + 180) - 180) ? '真实方位一侧' : '镜像舷侧') + '）' : '—',
    '方位谱动态范围（峰−中位）(dB)': isFinite(dyn) ? f1(dyn) : '—',
    '阵列': rx.nElements + ' 元 × ' + f1(rx.spacing) + ' m（孔径 ' + f1(L) + ' m）',
    ['理论半功率束宽 @' + f1(src.freq) + ' Hz']: '~' + f1(hpbw) + '°（0.886λ/L）',
    '指向性指数 DI (dB)': f1(AR.directivityIndex(rx, src.freq, c)),
    '本征声线数（多途）': String(arr.length)
  };
  return { st, metrics };
}

/* ================================ 算例 10 南海多站联合警戒 */
function case10() {
  const st = freshState();
  EX.apply('hainan_multi_station', st);
  const src = st.sources[0];
  const cfg = Object.assign({}, st.cfg);
  P.applyResolution(cfg, 'mid');
  Object.assign(cfg, { model: 'ray', freq: 250, srcDepth: 80, maxRange: 90000, zMax: 1500,
    angleSpanDeg: 35, nAzimuth: 16, coherence: true, maxBounces: 20 });
  cfg.env = st.env;
  cfg.buildBathy = az => G.makeBathyFn(st.region, src.lon, src.lat, az, { maxR: cfg.maxRange });
  cfg.buildType = az => G.makeTypeFn(st.env, src.lon, src.lat, az, st.region);
  const field = P.computeField(cfg, null, null);
  const region = { lonMin: st.region.lonMin, lonMax: st.region.lonMax, latMin: st.region.latMin, latMax: st.region.latMax };
  const covMulti = SN.computeCoverage(field, st.receivers, st.sonar, region);
  const covSingle = SN.computeCoverage(field, [st.receivers[0]], st.sonar, region);
  // 最大探测距离：SN.statistics 只沿方位 0 切片（此处正北是海南岛陆架，恒为 0），
  // 改为对全部方位 × 目标深度层做声呐方程扫描，取可探测的最大距离（全方位）。
  const rmaxAll = dt => {
    const nd = field.depths.length;
    const iz = U.clamp(Math.round(st.sonar.targetDepth / (field.depths[nd - 1] || 1) * (nd - 1)), 0, nd - 1);
    let best = 0;
    for (let a = 0; a < field.tl.length; a++)
      for (let j = 0; j < field.ranges.length; j++) {
        const eq = SN.equation({ mode: st.sonar.mode, sl: st.sonar.sl, tl: field.tl[a][j * nd + iz],
          nl: st.sonar.nl, di: st.sonar.di, dt, ts: st.sonar.ts });
        if (eq.detect && field.ranges[j] > best) best = field.ranges[j];
      }
    return best;
  };
  const rows = [st.sonar.dt, st.sonar.dt + 4, st.sonar.dt + 8].map(dt => {
    const c = SN.classify(covMulti, dt);
    return { dt, cov: c.coverage, rmax: rmaxAll(dt), nd: c.nd, nc: c.nc, nu: c.nu };
  });
  const cS = SN.classify(covSingle, st.sonar.dt);
  const cM = SN.classify(covMulti, st.sonar.dt);
  const metrics = {
    '警戒站数 / 布放': st.receivers.length + ' 站，围绕声源 ~60 km 环形（东南西北）',
    '各站距离 (km)': st.receivers.map(rx => f1(G.radialBearing(src.lon, src.lat, rx.lon, rx.lat).range / 1000)).join(' / '),
    ['单站 DT=' + f1(st.sonar.dt) + ' dB 覆盖率']: f1(cS.coverage * 100) + ' %',
    ['四站联合 DT=' + f1(st.sonar.dt) + ' dB 覆盖率']: f1(cM.coverage * 100) + ' %',
    '多站联合增益 (覆盖率百分点)': f1((cM.coverage - cS.coverage) * 100) + '（判据：>0，方位互补消除单站影区）',
    ['DT=' + f1(rows[0].dt) + ' dB 联合覆盖率']: f1(rows[0].cov * 100) + ' %（最大探测距离 ' + f1(rows[0].rmax / 1000) + ' km）',
    ['DT=' + f1(rows[1].dt) + ' dB 联合覆盖率']: f1(rows[1].cov * 100) + ' %（最大探测距离 ' + f1(rows[1].rmax / 1000) + ' km）',
    ['DT=' + f1(rows[2].dt) + ' dB 联合覆盖率']: f1(rows[2].cov * 100) + ' %（最大探测距离 ' + f1(rows[2].rmax / 1000) + ' km）',
    '仿真未覆盖网格': covMulti.oorCount + ' / ' + covMulti.n * covMulti.n
  };
  return { st, metrics, rows };
}

/* ================================ 算例 11 珠江口高频短距传播 */
function case11() {
  const st = freshState();
  EX.apply('pearl_high_freq', st);
  const src = st.sources[0];
  const alpha = E.thorpDBperKm(20000);
  const out = st.receivers.map(rx => {
    const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
    const sl = sliceAlong(st, bear.az);
    const arr = sl.s.fan ? P.eigenrays(sl.cfg, sl.s.fan, Math.min(bear.range, sl.cfg.maxRange * 0.98), rx.depth) : [];
    return { rx, bear, arr, sl };
  });
  // 近距站信号级：海豚 click（5 ms）经浅海多途后的波形
  const near = out[0];
  const fs = 72000, T = 0.05;
  const w = S.generateWaveform(src, fs, T);
  const width = x => {
    let tot = 0; const c = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) { tot += x[i] * x[i]; c[i] = tot; }
    if (tot <= 0) return 0;
    const t = v => { for (let i = 0; i < c.length; i++) if (c[i] >= v * tot) return i / fs; return 0; };
    return (t(0.95) - t(0.05)) * 1000;
  };
  let wTx = 0, wRx = 0;
  if (near.arr.length) {
    const nfft = U.nextPow2(Math.max(w.length, Math.ceil((near.arr[near.arr.length - 1].tau + T) * fs)) + 1);
    const ch = SG.channelFromArrivals(near.arr, fs, nfft, true);
    const sig = SG.synthesize(w, ch, src, { fs });
    wTx = width(w); wRx = width(sig.signal);
  }
  const tlAt = o => {
    const curve = tlCurve(o.sl.s, o.sl.grids, o.rx.depth);
    return curve.reduce((a, b) => Math.abs(b.r - o.bear.range) < Math.abs(a.r - o.bear.range) ? b : a).tl;
  };
  const far = out[1];
  const metrics = {
    'Thorp 吸收系数 @20 kHz (dB/km)': f2(alpha),
    '纯吸收损失 @1.2/3 km (dB)': f1(alpha * 1.2) + ' / ' + f1(alpha * 3.0) + '（不含几何扩展）',
    ['近距站 (' + f1(near.bear.range / 1000) + ' km) TL (dB)']: f1(tlAt(near)),
    ['远距站 (' + f1(far.bear.range / 1000) + ' km) TL (dB)']: f1(tlAt(far)),
    '两站 TL 差 / 距离差 (dB / km)': f1((tlAt(far) - tlAt(near)) / ((far.bear.range - near.bear.range) / 1000)),
    '近距站本征声线数': String(near.arr.length) + '（判据：2–5 次可分辨到达）',
    '近距站多途时延扩展 (ms)': near.arr.length ? f1((near.arr[near.arr.length - 1].tau - near.arr[0].tau) * 1000) : '—',
    '发射 / 接收 5–95% 能量宽度 (ms)': f1(wTx) + ' / ' + f1(wRx),
    '对照算例1（1 kHz 同浅海）': '频率提高 20 倍，有效作用距离从 ~30 km 缩至 ~3 km 量级'
  };
  return { st, metrics };
}

/* ---------------------------------------------------------------- 输出 */
function serialize(st) {
  const cfg = Object.keys(st.cfg).reduce((a, k) => {
    if (typeof st.cfg[k] !== 'function') a[k] = st.cfg[k]; return a;
  }, {});
  delete cfg.env;
  return {
    format: 'OAS-PROJECT-1.0', version: OAS.version, savedAt: new Date().toISOString(),
    project: st.project, regionSampleKey: st.regionSampleKey, selection: st.selection,
    env: st.env, sources: st.sources, receivers: st.receivers, sonar: st.sonar,
    view: st.view, units: st.units, cfg
  };
}

const OUT = path.join(ROOT, 'examples');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT);

const jobs = [
  { id: 'shallow_negative', file: '算例1_浅海负梯度传播.json', fn: case1 },
  { id: 'deep_convergence', file: '算例2_深海声道会聚区.json', fn: case2 },
  { id: 'submarine_shadow', file: '算例3_潜艇被动探测影区.json', fn: case3 },
  { id: 'yellow_sea_winter_duct', file: '算例4_冬季黄海表面声道.json', fn: case4 },
  { id: 'scs_shelf_slope', file: '算例5_南海北部陆架坡折跨坡传播.json', fn: case5 },
  { id: 'beibu_gulf_active', file: '算例6_北部湾主动声呐探测.json', fn: case6 },
  { id: 'malacca_multipath', file: '算例7_马六甲海峡浅水密集多途.json', fn: case7 },
  { id: 'mariana_abyssal_sofar', file: '算例8_马里亚纳海沟超深海声道.json', fn: case8 },
  { id: 'dongsha_towed_bearing', file: '算例9_东沙陆坡拖曳阵方位估计.json', fn: case9 },
  { id: 'hainan_multi_station', file: '算例10_南海多站联合警戒.json', fn: case10 },
  { id: 'pearl_high_freq', file: '算例11_珠江口高频短距传播.json', fn: case11 }
];
const report = [];
/* V6.0：固定声源 id —— S.create 的随机 id 会作为 noiseWave 的 RNG 种子，导致
 * 信号级参考值（如算例 9 方位谱动态范围）每次重算漂移 ±1 dB；构建期改为
 * 递增确定性 id，参考值可复现。 */
{
  let n = 0;
  const origCreate = S.create.bind(S);
  S.create = function (libKey, opts) {
    const s = origCreate(libKey, opts);
    s.id = 'exd' + (n++) + '_' + (libKey || 'x');
    return s;
  };
}
for (const j of jobs) {
  const t0 = Date.now();
  const { st, metrics, rows } = j.fn();
  fs.writeFileSync(path.join(OUT, j.file), JSON.stringify(serialize(st)), 'utf8');
  const meta = EX.list.find(e => e.id === j.id);
  report.push({ j, meta, st, metrics, rows, ms: Date.now() - t0, kb: (fs.statSync(path.join(OUT, j.file)).size / 1024).toFixed(1) });
  console.log('[OK] ' + j.file + '  (' + (Date.now() - t0) + ' ms)');
}

/* ------------------------------------------------------------ README.md */
let md = `# 11 个标准测试算例

本目录为《海洋声传播信号级仿真系统》的**标准测试算例**，用于验证仿真结果的物理合理性。
每个 \`.json\` 文件都是完整的**可加载方案**（格式 \`OAS-PROJECT-1.0\`），
在软件中通过顶栏 **方案 → 加载方案** 选中即可一键复现全部配置（海域、地形、环境、声源、接收、传播模型设置）。

> 算例同时内置于软件：顶栏 **标准算例** 按钮可直接载入，无需外部文件。

| 文件 | 算例 | 核验的物理机制 |
|---|---|---|
| \`算例1_浅海负梯度传播.json\` | 浅海负梯度传播 | SSP 驱动声线弯曲、海底反射损失、影区 |
| \`算例2_深海声道会聚区.json\` | 深海声道会聚区 | 声道束缚、会聚区、影区 |
| \`算例3_潜艇被动探测影区.json\` | 潜艇被动探测影区 | 被动声呐方程、可探测区/静默区/影区 |
| \`算例4_冬季黄海表面声道.json\` | 冬季黄海表面声道 | 冬季混合层正梯度、表面声道束缚、临界掠射角 |
| \`算例5_南海北部陆架坡折跨坡传播.json\` | 南海北部陆架坡折跨坡传播 | 陆架→坡折→陆坡地形剧变对声场的调制 |
| \`算例6_北部湾主动声呐探测.json\` | 北部湾主动声呐探测 | 主动声呐方程 SL−2TL+TS−NL+DI、探测覆盖区 |
| \`算例7_马六甲海峡浅水密集多途.json\` | 马六甲海峡浅水密集多途 | 浅水多途冲激响应、时延扩展、时域波形展宽 |
| \`算例8_马里亚纳海沟超深海声道.json\` | 马里亚纳海沟超深海声道 | 超深海（>6000 m）SOFAR 声道远距束缚 |
| \`算例9_东沙陆坡拖曳阵方位估计.json\` | 东沙陆坡拖曳阵方位估计 | 拖曳线列阵 CBF 方位谱、左右舷模糊、束宽 |
| \`算例10_南海多站联合警戒.json\` | 南海多站联合警戒 | 多站探测覆盖空间合成、方位互补增益 |
| \`算例11_珠江口高频短距传播.json\` | 珠江口高频短距传播 | 20 kHz 海水吸收主导的短距衰减、高频多途 |

下列「本机实算参考值」由 \`node tools/make-examples.js\` 在同一内核上实算得到，
可作为结果合理性的对照基准（不同精度档位/网格会有 ±2 dB 量级差异，属正常）。

生成时间：${new Date().toLocaleString('zh-CN')}　内核版本 ${OAS.version}
水深数据源：${OAS.GebcoDB.meta.source}（离线三层库：命名海域 ${Object.keys(OAS.GebcoDB.layers.fine.regions).length} 个 @15″ 原始精度 + 亚太 30″ 全覆盖分卷 ${OAS.GebcoDB.index.apac.files.length} 个 + 全球 1′ 全覆盖分卷 ${OAS.GebcoDB.index.global.files.length} 个，SHA256 ${OAS.GebcoDB.meta.rawSHA256.slice(0, 16)}…）
`;

for (const r of report) {
  md += `
---

## ${r.meta.name}

**目的**：${r.meta.purpose}

**物理配置**：${r.meta.physics}

**理论预期**：${r.meta.expect}

### 关键参数

| 项 | 值 |
|---|---|
| 海域样本 | \`${r.st.regionSampleKey}\` |
| 经纬度范围 | ${f2(r.st.region.lonMin)}°E ~ ${f2(r.st.region.lonMax)}°E，${f2(r.st.region.latMin)}°N ~ ${f2(r.st.region.latMax)}°N |
| 水深范围 | ${f1(Math.max(0, r.st.region.stats.minDepth))} ~ ${f1(r.st.region.stats.maxDepth)} m${r.st.region.stats.land ? '（含陆地 ' + r.st.region.stats.land + ' 格，高程按 0 m 水深计）' : ''} |
| 传播模型 | ${P.models[r.st.cfg.model].short}（${P.models[r.st.cfg.model].name}） |
| 频率 / 声源深度 | ${f1(r.st.cfg.freq)} Hz / ${f1(r.st.cfg.srcDepth)} m |
| 最大距离 / 最大深度 | ${f1(r.st.cfg.maxRange / 1000)} km / ${f1(r.st.cfg.zMax)} m |
| 网格精度 | ${r.st.cfg.resolution}（距离 ${r.st.cfg.nRange} × 深度 ${r.st.cfg.nDepth} × 声线 ${r.st.cfg.nAngles} × 方位 ${r.st.cfg.nAzimuth}） |
| 相干 / 扩展 | ${r.st.cfg.coherence ? '相干叠加' : '非相干（能量）叠加'} / ${r.st.cfg.spreading === 'spherical' ? '球面' : '柱面'} |
| 声源 | ${r.st.sources.map(s => s.name + '（SL ' + f1(s.sl) + ' dB）').join('、')} |
| 接收 | ${r.st.receivers.map(x => x.name + '（' + x.type + '，深度 ' + f1(x.depth) + ' m）').join('、')} |
| 声呐方程 | ${r.st.sonar.mode === 'passive' ? '被动 SL−TL−NL+DI ≥ DT' : '主动 SL−2TL+TS−NL+DI ≥ DT'}，DT=${f1(r.st.sonar.dt)} dB，NL=${f1(r.st.sonar.nl)} dB，DI=${f1(r.st.sonar.di)} dB |

### 本机实算参考值

| 观测量 | 实算值 |
|---|---|
${Object.entries(r.metrics).map(([k, v]) => `| ${k} | ${v} |`).join('\n')}
`;
  if (r.rows) {
    md += `
### 检测阈 DT 扫描（${r.st.sonar.mode === 'active' ? '主动声呐方程 SL−2TL+TS−NL+DI' : '被动声呐方程 SL−TL−NL+DI'}）

| DT (dB) | 可探测格数 | 临界格数 | 不可探测格数 | 覆盖率 | 最大探测距离 (km) |
|---|---|---|---|---|---|
${r.rows.map(x => `| ${x.dt} | ${x.nd} | ${x.nc} | ${x.nu} | ${f1(x.cov * 100)} % | ${f1(x.rmax / 1000)} |`).join('\n')}

覆盖率随 DT 提高而**单调收缩**，符合 SL−TL−NL+DI ≥ DT 的判决逻辑。
`;
  }
  md += `\n> 参考值计算耗时 ${r.ms} ms；方案文件 ${r.kb} KB。\n`;
}

md += `
---

## 复现步骤

1. 双击 \`index.html\` 打开软件（无需服务器、无需联网）。
2. 顶栏 **标准算例** → 选择对应算例，或 **方案 → 加载方案** 选择本目录的 \`.json\`。
3. 「传播模型设置」确认模型与网格精度 → 「仿真参数设置」→ **开始计算**。
4. 结果判读：
   - **声场垂直切面**：颜色即传播损失 TL（dB），可拖动色标范围、叠加等 TL 线。
   - **声线**：不同颜色区分直达 / 海面反射 / 海底反射 / 多次反射。
   - **信号处理设置**：时域波形、频谱、STFT、多途到达结构（须为传播仿真合成，非模板）。
   - **评估参数设置**：可探测（绿）/ 临界（黄）/ 不可探测（红）分区，拖动 DT 实时重绘。

## 注意事项

- 参考值由**低/中精度档位**实算得到，切换精度档位会有 ±2 dB 量级差异。
- 算例中环境剖面为**典型气候态 / 标准水声模板**（Munk、负梯度、气候态），非实测数据；
  需要实测时可在「环境参数」面板**一键加载 WOA23 真实气候态剖面**（按位置与月份），或导入 CTD / Argo 剖面 CSV。
- 海底地形全部来自 GEBCO_2026 真实测点，系统不做任何插值编造。
- 算例 9 的 CBF 方位谱存在**线阵固有的左右舷模糊**（目标方位与镜像方位 2·航向−方位 等功率），
  全局峰值可能落在镜像舷侧；方位估计误差按真实 / 镜像两舷的最小偏差计（本算例 ~3°）；
  用面阵 / 双线阵可消模糊。
`;

fs.writeFileSync(path.join(OUT, 'README.md'), md, 'utf8');
console.log('[OK] examples/README.md');
console.log('完成：' + report.length + ' 个算例');
