/* ============================================================================
 * tools/selfcheck.js —— 命令行物理自检（无需浏览器）
 * 运行：node tools/selfcheck.js
 * 覆盖：GEBCO 数据溯源、四种传播模型可执行性、SSP 折射、Thorp 吸收、
 *       海底反射、声呐方程探测区、Munk 会聚区、信号级合成、阵列波束形成。
 * ==========================================================================*/
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
global.window = global;
global.document = {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ style: {}, appendChild() {}, querySelector: () => null, setAttribute() {} }),
  body: { appendChild() {} }
};

function load(rel) {
  const p = path.join(ROOT, rel);
  vm.runInThisContext(fs.readFileSync(p, 'utf8'), { filename: p });
}
['vendor/pako.min.js', 'data/gebco-fine.js', 'data/coastline.js'].forEach(load);
// V3.1：fine 层改为按海区分卷（10 个）——node 环境下全量加载，保证 136 域结构校验与溯源抽验完整；
//       apac/global 均为分卷（12 + 24 个）——只加载 verify 溯源抽验点涉及的分卷
(function () {
  const idx = (global.OAS.GebcoDB || {}).index || {};
  for (const f of ((idx.fine || {}).files || [])) load(f.file);
  const pts = ((global.OAS.GebcoDB || {}).verify || {}).points || [];
  const need = {};
  for (const [tier, key] of pts) if (tier === 'apac' || tier === 'global') need[key] = 1;
  for (const key of Object.keys(need)) load('data/gebco-' + key.replace('_b', '-b') + '.js');
})();
[
  'js/core-utils.js', 'js/env-module.js', 'js/geo-module.js',
  'js/propagation.js', 'js/source-module.js', 'js/array-module.js',
  'js/signal-module.js', 'js/sonar-module.js', 'js/examples.js'
].forEach(load);

const OAS = global.OAS;
const U = OAS.util, E = OAS.Env, G = OAS.Geo, P = OAS.Prop,
  S = OAS.Source, AR = OAS.Array, SG = OAS.Signal, SN = OAS.Sonar, SC = OAS.SelfCheck;
const results = [];
const add = (name, pass, detail, expect) => results.push({ name, pass, detail, expect });

/* ---------------------------------------------------- 0. GEBCO 数据溯源（V3.0 三层数据库） */
try {
  const zlib = require('zlib');
  const db = OAS.GebcoDB;
  const meta = db.meta, layers = db.layers || {};
  const fineRegs = (layers.fine || {}).regions || {};
  const keys = Object.keys(fineRegs);
  const gunzipI16 = b64 => {
    const raw = zlib.inflateSync(Buffer.from(b64, 'base64'));   // zlib 格式（与 pako.inflate 一致）
    const a = new Int16Array(raw.length / 2);
    for (let k = 0; k < a.length; k++) a[k] = raw.readInt16LE(k * 2);
    return a;
  };
  let mismatch = 0;
  // 结构校验：fine 层全部区域可解压、尺寸一致
  for (const k of keys) {
    const reg = fineRegs[k];
    if (!(reg.nx >= 121 && reg.nx <= 2000 && reg.ny >= 121 && reg.ny <= 2000) || !reg.gzB64) { mismatch++; continue; }  // V3.0 15″ 全采样：483~723
    if (gunzipI16(reg.gzB64).length !== reg.nx * reg.ny) mismatch++;
  }
  // 溯源抽验：verify.points 记录的是构建时从 netCDF 原始网格直接读出的测点值；
  // 此处从各层数据库解码后按经纬度取值，必须逐点一致（零编造）。
  const pts = (db.verify && db.verify.points) || [];
  let checked = 0, vmis = 0;
  for (const [tier, key, lon, lat, v] of pts) {
    // V3.0：apac/global 分卷层名即卷 key（layers.apac_bNN = {regions:{apac_bNN:rec}}）
    const layer = tier === 'fine' ? 'fine' : key;
    const regs2 = (layers[layer] || {}).regions || {};
    const reg = regs2[key];
    if (!reg) { vmis++; continue; }
    const d = G.getSample(key, { lonMin: lon - 0.05, lonMax: lon + 0.05, latMin: lat - 0.05, latMax: lat + 0.05 });
    const e = G.elevationAt(d, lon, lat);
    if (!isFinite(e) || Math.abs(e - v) > 0.51) vmis++;
    checked++;
  }
  const nBands = Object.keys(layers).filter(k => k.indexOf('apac_b') === 0).length;
  const nGlobalBands = Object.keys(layers).filter(k => k.indexOf('global_b') === 0).length;
  const idx = db.index || {};
  const idxOk = ((idx.apac || {}).files || []).length === 12 && ((idx.global || {}).files || []).length === 24;
  add('GEBCO 真实水深溯源（V3.0 三层数据库 = 原始 netCDF 测点）',
    keys.length >= 130 && mismatch === 0 && vmis === 0 && idxOk &&
      /GEBCO_2026/.test(meta.source) && meta.rawSHA256 && meta.rawSHA256.length >= 32,
    'fine ' + keys.length + ' 域 @15″ 分卷 ' + ((idx.fine || {}).files || []).length + ' 个（结构不符 ' + mismatch + '）+ apac 30″ 分卷 12 个 + global 1′ 分卷 24 个（本进程实载 ' +
      nBands + '+' + nGlobalBands + ' 卷）' +
      '；溯源抽验 ' + checked + ' 点，不一致 ' + vmis + ' 个；原始 zip SHA256 ' + String(meta.rawSHA256 || '').slice(0, 16) + '…',
    '≥130 命名海域 15″ 原始精度 + 12 亚太 30″ 分卷 + 24 全球 1′ 分卷，全部抽点值与 GEBCO_2026 原始网格一致（零编造）');
} catch (e) { add('GEBCO 真实水深溯源', false, String(e.message || e), '—'); }

/* ---------------------------------------------------- 1. 内核自检套件 */
for (const r of SC.run()) add(r.name, r.pass, r.detail, r.expect);

/* ---------------------------------------------------- 2. 四模型可执行性 */
function smallCfg(model) {
  const env = E.defaultEnv();
  E.applyTemplate(env, 'deepChannel', { zMax: 1000, nz: 41 });
  const cfg = P.defaultConfig();
  Object.assign(cfg, {
    model, freq: 300, srcDepth: 100, maxRange: 12000, zMax: 1000,
    nRange: 60, nDepth: 50, nAngles: 140, angleSpanDeg: 25, dt: 0.04,
    nzFFT: 256, nMode: 12, nAzimuth: 1, maxBounces: 30,
    coherence: true, spreading: 'cylindrical', env,
    calibDB: 0
  });
  return cfg;
}
for (const m of ['ray', 'nm', 'pe', 'ffp']) {
  try {
    const cfg = smallCfg(m), grids = P.makeGrids(cfg);
    const t0 = Date.now();
    const s = P.computeSlice(cfg, () => 400, () => 'sand', 0, 1, grids, null);
    let mn = Infinity, mx = -Infinity, bad = 0, flat = 0;
    for (let i = 0; i < s.tl.length; i++) {
      const v = s.tl[i];
      if (!isFinite(v)) bad++;
      else { mn = Math.min(mn, v); mx = Math.max(mx, v); if (Math.abs(v - 160) < 1e-6) flat++; }
    }
    const pass = bad === 0 && mx - mn > 3 && flat < s.tl.length * 0.98;
    add('传播模型可执行性 · ' + P.models[m].short, pass,
      'TL 范围 ' + U.fmt(mn, 1) + '~' + U.fmt(mx, 1) + ' dB，无效值 ' + bad + '，截断格点 ' + flat + '/' + s.tl.length +
      '，耗时 ' + (Date.now() - t0) + ' ms',
      '四种模型物理机制独立、输出有限且随距离/深度变化的 TL 场');
  } catch (e) { add('传播模型可执行性 · ' + P.models[m].short, false, String(e.message || e), '—'); }
}

/* ---------------------------------------------------- 3. 声呐方程探测覆盖 */
try {
  // 区域尺度必须与 TL 场最大距离匹配（≈18 km vs maxRange 20 km），否则覆盖率退化为常数
  const cfg = smallCfg('ray');
  Object.assign(cfg, { maxRange: 20000, nRange: 80, nAngles: 160 });
  const grids = P.makeGrids(cfg);
  const s = P.computeSlice(cfg, () => 400, () => 'sand', 0, 1, grids, null);
  const field = { tl: [s.tl], ranges: Array.from(grids.rGrid), depths: Array.from(grids.depthGrid),
    azimuths: [0], model: 'ray', freq: cfg.freq };
  // 区域略大于仿真距离（半对角 ≈23 km > maxRange 20 km），用于验证四角不被外推
  const reg = { lonMin: 112.36, lonMax: 112.66, latMin: 20.36, latMax: 20.66 };
  // V7.1：被探范围以声源为原点（origin 即声源位置，接收站不参与判定）
  const origin = { lon: 112.51, lat: 20.51, name: '自检声源' };
  // V4.0：TL 已改为物理绝对量（20 km 柱面扩展仅 ~43 dB，V3.2 归一化虚高 20+ dB 已除），
  //       检测阈组合须落在目标深度 TL 过渡带（≈27~35 dB）内才有区分度：
  //       极安静潜艇 SL=105 dB re 1μPa·m @300Hz，航运繁忙海区 NL=72，DI=8 → FOM=41 dB；
  //       DT 取 10/12/14（识别差典型量级），阈值 31/29/27 dB 恰好横跨过渡带。
  const base = { mode: 'passive', sl: 105, nl: 72, di: 8, dt: 10, ts: 15, targetDepth: 100, gridN: 96 };
  const cov = SN.computeCoverage(field, origin, base, reg);
  const mk = dt => {
    const c = SN.classify(cov, dt);
    const st = SN.statistics(field, cov, c, Object.assign({}, base, { dt }));
    return { dt, cov: c.coverage, rmax: st.maxDetectRange, st };
  };
  const A = mk(10), B = mk(12), C = mk(14);
  const mono = A.cov > B.cov && B.cov > C.cov && A.rmax >= C.rmax;
  const discriminating = A.cov - C.cov > 0.10;      // 覆盖率须有实质区分度
  const inRange = cov.oorCount > 0 && cov.oorCount < cov.n * cov.n;  // 四角超出仿真距离被标记
  add('被动声呐方程探测覆盖与 DT 单调性',
    mono && discriminating && inRange && A.cov > 0 && A.cov < 1,
    '覆盖率：DT=' + A.dt + ' → ' + U.fmt(A.cov * 100, 1) + '%，DT=' + B.dt + ' → ' + U.fmt(B.cov * 100, 1) +
    '%，DT=' + C.dt + ' → ' + U.fmt(C.cov * 100, 1) + '%；最大探测距离 ' + U.fmt(A.rmax / 1000, 1) +
    ' → ' + U.fmt(C.rmax / 1000, 1) + ' km；域外网格（仿真未覆盖）' + cov.oorCount + '/' + cov.n * cov.n,
    '提高检测阈 DT，可探测区（SNR ≥ DT）严格收缩，且仿真距离外的网格不得外推为可探测');
} catch (e) { add('被动声呐方程探测覆盖', false, String(e.message || e), '—'); }

/* ---------------------------------------------------- 4. 阵列波束形成 */
try {
  const fs = 8000, N = 2048;
  const t = Array.from(U.linspace(0, N / fs, N));
  const wave = t.map(x => Math.sin(2 * Math.PI * 800 * x));
  const rx = AR.create('towed_single', { nElements: 16, spacing: 0.9, heading: 0 });
  const arrivals = [
    { tau: 0.02, amp: 0.8, phase: 0, grazingDeg: 0, kind: 0, nB: 0, nS: 0 },
    { tau: 0.031, amp: 0.35, phase: 1.2, grazingDeg: 12, kind: 1, nB: 0, nS: 1 },
    { tau: 0.045, amp: 0.2, phase: 2.1, grazingDeg: -10, kind: 2, nB: 1, nS: 0 }
  ];
  const multi = AR.channelSignals(rx, arrivals, Float64Array.from(wave), fs, 1500, 0);
  const beam = AR.beamform(multi, fs, 1500, { nAz: 180 });
  const mx = Math.max(...beam.powerDB), mn = Math.min(...beam.powerDB);
  add('阵列多通道信号与 CBF 波束形成',
    multi.channels.length === 16 && beam.powerDB.length === 180 && (mx - mn) > 3,
    '阵元 ' + multi.channels.length + ' 路，方位谱动态范围 ' + U.fmt(mx - mn, 1) + ' dB',
    '按本征声线到达角生成阵元级波形，CBF 输出有明显方向性主瓣');
} catch (e) { add('阵列波束形成', false, String(e.message || e), '—'); }

/* ---------------------------------------------------- 5. 输出 */
const pass = results.filter(r => r.pass).length;
console.log('================================================================================');
console.log(' 海洋声传播信号级仿真系统 · 命令行物理自检');
console.log('================================================================================');
for (const r of results) {
  console.log((r.pass ? ' [PASS] ' : ' [FAIL] ') + r.name);
  console.log('         实测: ' + r.detail);
  if (!r.pass) console.log('         预期: ' + r.expect);
}
console.log('--------------------------------------------------------------------------------');
console.log(' 结果: ' + pass + '/' + results.length + ' 项通过');
console.log('================================================================================');
process.exit(pass === results.length ? 0 : 1);
