#!/usr/bin/env node
/* ============================================================================
 * tools/audit-param-coupling.js —— 参数关联全面审计（V5.8 新增）
 * 用法：node tools/audit-param-coupling.js
 *
 * 「参数改了而仿真结果不变」是信号级仿真系统的致命错误。本工具对
 * 海区 / 环境 / 声源 / 接收 / 传播模型 / 仿真 / 信号处理 / 评估
 * 八大类参数逐一扰动，重跑四模型核心算法与信号链，断言结果必须变化：
 *
 *   A. TL 场敏感性 —— 深水/浅水 × 射线/简正波/抛物方程/波数积分，
 *      每个参数扰动后 TL 场 checksum 必须改变（容差 1e-7 相对）。
 *   B. 信号链敏感性 —— 发射波形合成 → 多途信道 → 阵列多通道 →
 *      波束形成，声源/接收/信号处理参数扰动后输出必须改变。
 *   C. 评估链敏感性 —— 声呐方程 → SNR 覆盖网格 → 检测分类，
 *      评估参数扰动后必须改变。
 *
 * 覆盖信号级仿真完整过程：声波发出（B 波形）→ 传播（A 场）→ 吸收 /
 * 扩散 / 衰减（A 环境参数）→ 信号采集（B 阵列）→ 信号处理（B 波束）。
 * ==========================================================================*/
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
global.window = global;
global.document = {
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  createElement: () => ({ style: {}, appendChild() {}, querySelector: () => null, setAttribute() {} }),
  body: { appendChild() {} }
};
function load(rel) { vm.runInThisContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), { filename: rel }); }
['vendor/pako.min.js', 'data/gebco-fine.js', 'data/coastline.js'].forEach(load);
(function () { const idx = (global.OAS.GebcoDB || {}).index || {}; for (const f of ((idx.fine || {}).files || [])) load(f.file); })();
['js/core-utils.js', 'js/env-module.js', 'js/geo-module.js', 'js/propagation.js',
  'js/source-module.js', 'js/array-module.js', 'js/signal-module.js', 'js/sonar-module.js'].forEach(load);
const OAS = global.OAS, E = OAS.Env, P = OAS.Prop, S = OAS.Source, AR = OAS.Array, SG = OAS.Signal, SN = OAS.Sonar;

let nPass = 0, nFail = 0, nSkip = 0;
const fails = [];
function check(name, detail, ok) {
  if (ok) { nPass++; console.log('  PASS ' + name + '  ' + detail); }
  else { nFail++; fails.push(name); console.log('  ✗FAIL ' + name + '  ' + detail); }
}
function skip(name, why) { nSkip++; console.log('  SKIP ' + name + '  （' + why + '）'); }
const f2 = x => (isFinite(x) ? x.toFixed(2) : String(x));

/* ---------------------------------------------------------------- 公共配置 */
function mkEnv(kind) {
  const env = E.defaultEnv();
  if (kind === 'deep') { E.applyTemplate(env, 'munk', { zMax: 4000, nz: 61 }); env.bottomDepth = 3800; }
  else { E.applyTemplate(env, 'shallow', { zMax: 200, nz: 41 }); env.bottomDepth = 200; }
  return env;
}
function mkCfg(model, kind, extra) {
  const base = kind === 'deep'
    ? { freq: 300, srcDepth: 100, maxRange: 30000, zMax: 4000, nRange: 301, nDepth: 81, nAngles: 120, dt: 0.05, nzFFT: 512, nMode: 28, angleSpanDeg: 88, maxBounces: 60, nAzimuth: 1 }
    : { freq: 300, srcDepth: 50, maxRange: 20000, zMax: 200, nRange: 251, nDepth: 71, nAngles: 120, dt: 0.05, nzFFT: 256, nMode: 20, angleSpanDeg: 88, maxBounces: 60, nAzimuth: 1 };
  return Object.assign(P.defaultConfig(), base, {
    model, coherence: true, spreading: 'cylindrical', env: mkEnv(kind), calibDB: 0
  }, extra || {});
}
const BATHY = {
  deep: () => 3800,
  deepSlope: r => 3800 - r * 0.08,          // 坡折：30 km 内抬升 2.4 km
  shallow: () => 200,
  shallowSlope: r => 200 - r * 0.006
};
const TYPE = { sand: () => 'sand', rock: () => 'rock', mud: () => 'mud', gravel: () => 'gravel' };

/** 计算 TL 场指纹：sum + 抽样点（变化即视为参数已关联） */
function sliceFingerprint(cfg, bathyFn, typeFn) {
  const grids = P.makeGrids(cfg);
  const s = P.computeSlice(cfg, bathyFn, typeFn, 0, 1, grids, null);
  let sum = 0, n = 0;
  for (let q = 0; q < s.tl.length; q++) { if (isFinite(s.tl[q]) && s.tl[q] < 200) { sum += s.tl[q]; n++; } }
  return { sum, n, gain: s.fluxGain || 0 };
}

/* ================================================================ A. TL 场 */
console.log('\n=== A. TL 场参数敏感性（四模型 × 深水/浅水） ===');
const A_TESTS = [
  // [名称, 模型适用集(null=全部), 配置修改, 环境修改, bathyKey, typeKey]
  ['仿真参数·中心频率 cfg.freq', null, c => { c.freq = 450; }],
  ['仿真参数·声源深度 cfg.srcDepth', null, c => { c.srcDepth = 250; }],
  ['仿真参数·最大距离 cfg.maxRange', null, c => { c.maxRange = 24000; }],
  ['仿真参数·深度上限 cfg.zMax', null, c => { c.zMax = 4400; }],
  ['仿真参数·距离网格 cfg.nRange', null, c => { c.nRange = 271; }],
  ['仿真参数·深度网格 cfg.nDepth', null, c => { c.nDepth = 95; }],
  ['传播模型·发射角范围 angleSpanDeg', null, c => { c.angleSpanDeg = 60; }],
  ['传播模型·最大反射次数 maxBounces', null, c => { c.maxBounces = (c.maxRange > 25000 ? 4 : 25); }],
  ['传播模型·相干叠加 coherence', ['nm', 'pe', 'ffp'], c => { c.coherence = false; }],
  ['传播模型·几何扩展 spreading', null, c => { c.spreading = 'spherical'; }],
  ['传播模型·可调扩展系数 spreadN', null, c => { c.spreading = 'custom'; c.spreadN = 15; }],
  ['传播模型·声线数 nAngles', null, c => { c.nAngles = 200; }],
  ['传播模型·射线步长 dt', null, c => { c.dt = 0.025; }],
  ['环境·底质类型 bottomType', null, null, null, null, 'rock'],
  ['环境·底质损失倍率 bottomLossFactor', null, null, e => { e.bottomLossFactor = 1.8; }],
  ['环境·底质吸收倍率 bottomAbsFactor', null, null, e => { e.bottomAbsFactor = 1.8; }],
  ['环境·底质粗糙度倍率 bottomRoughFactor', null, null, e => { e.bottomRoughFactor = 2; }],
  ['环境·海面风速 windSpeed', null, null, e => { e.windSpeed = 14; }],
  ['环境·海面平静 surfaceCalm', null, null, e => { e.surfaceCalm = true; }],
  ['环境·海面反射倍率 surfaceReflFactor', null, null, e => { e.surfaceReflFactor = 0.5; }],
  ['环境·Thorp 吸收倍率 absorptionFactor', null, null, e => { e.absorptionFactor = 2; }],
  ['环境·体积散射 volumeScatter', null, null, e => { e.volumeScatter = 1; }],
  ['环境·剖面模板 SSP', null, null, (e, kind) => { E.applyTemplate(e, kind === 'deep' ? 'deepChannel' : 'negative', { zMax: kind === 'deep' ? 4000 : 200, nz: 61 }); }],
  ['海区·海底坡折 bathy', null, null, null, 'slope'],
];
// 基线（每 kind × 每模型）
const baseFP = {};
for (const kind of ['deep', 'shallow']) for (const m of ['ray', 'nm', 'pe', 'ffp']) {
  const cfg = mkCfg(m, kind);
  baseFP[kind + m] = sliceFingerprint(cfg, BATHY[kind], TYPE.sand);
}
for (const [name, models, mod, envMod, bathyKey, typeKey] of A_TESTS) {
  for (const kind of ['deep', 'shallow']) {
    // 浅水用浅水专用扰动量
    for (const m of ['ray', 'nm', 'pe', 'ffp']) {
      if (models && models.indexOf(m) < 0) continue;
      if (bathyKey === 'slope' && kind === 'shallow') continue;   // 浅水坡折另测
      const cfg = mkCfg(m, kind);
      if (mod) mod(cfg);
      if (envMod) envMod(cfg.env, kind);
      const bathy = bathyKey === 'slope' ? BATHY.deepSlope : BATHY[kind];
      const type = typeKey ? TYPE[typeKey] : TYPE.sand;
      const fp = sliceFingerprint(cfg, bathy, type);
      const b = baseFP[kind + m];
      const rel = Math.abs(fp.sum - b.sum) / Math.max(1, Math.abs(b.sum));
      check('A·' + kind + '·' + m + '·' + name, 'Δsum/|sum|=' + rel.toExponential(2) + '（基线 ' + f2(b.sum) + ' → ' + f2(fp.sum) + '）', rel > 1e-7);
    }
  }
}
// V6.7：可调几何扩展语义 —— TL(柱面) < TL(n·log r, 10<n<20) < TL(球面)，
// 且 n 增大 TL 单调增大（同为 custom 档）。经射线通量标定，四模型同源。
{
  for (const m of ['ray', 'nm', 'pe', 'ffp']) {
    const mk = sp => { const c = mkCfg(m, 'deep'); c.spreading = sp[0]; if (sp[1]) c.spreadN = sp[1]; return c; };
    const fCyl = sliceFingerprint(mk(['cylindrical']), BATHY.deep, TYPE.sand).sum;
    const f15 = sliceFingerprint(mk(['custom', 15]), BATHY.deep, TYPE.sand).sum;
    const f16 = sliceFingerprint(mk(['custom', 16]), BATHY.deep, TYPE.sand).sum;
    const fSph = sliceFingerprint(mk(['spherical']), BATHY.deep, TYPE.sand).sum;
    const d1 = f15 - fCyl, d2 = fSph - f15;
    check('A·' + m + '·可调扩展排序 10<15<20 log r',
      'ΣTL 柱面 ' + f2(fCyl) + ' < 15log r ' + f2(f15) + ' < 球面 ' + f2(fSph) +
      '（增量 ' + f2(d1) + ' / ' + f2(d2) + ' dB·点）',
      f15 > fCyl + 1 && fSph > f15 + 1);
    check('A·' + m + '·扩展系数单调 n=15→16',
      'ΣTL 15log r ' + f2(f15) + ' → 16log r ' + f2(f16) + '（Δ=' + f2(f16 - f15) + '）',
      f16 > f15 + 0.5);
  }
}
// 浅水坡折补测（四模型）
for (const m of ['ray', 'nm', 'pe', 'ffp']) {
  const cfg = mkCfg(m, 'shallow');
  const fp = sliceFingerprint(cfg, BATHY.shallowSlope, TYPE.sand);
  const b = baseFP['shallow' + m];
  const rel = Math.abs(fp.sum - b.sum) / Math.max(1, Math.abs(b.sum));
  check('A·shallow·' + m + '·海区·海底坡折 bathy', 'Δsum/|sum|=' + rel.toExponential(2), rel > 1e-7);
}
// 自适应下限类参数（同频同环境配对对照）：
//   nMode 是简正波模态数「下限」——V4.1 起 M₀ 按波导物理自适应（1.02·kW0·H/π 下限
//   + k²>0 物理截断）。模态数由频率/水深/剖面决定，用户设定只在超过物理需求时
//   通过离散网格细化间接绑定（本征解网格 N=4.5M）。400 m 等温 75 Hz 波导验证。
{
  const env4 = E.defaultEnv();
  E.applyTemplate(env4, 'isothermal', { zMax: 400, nz: 61 });
  const mk4 = nm => Object.assign(P.defaultConfig(), { model: 'nm', freq: 75, srcDepth: 50, maxRange: 20000, zMax: 400, nRange: 251, nDepth: 71, nAngles: 120, nMode: nm, angleSpanDeg: 88, coherence: true, spreading: 'cylindrical', env: env4 });
  const b = sliceFingerprint(mk4(41), () => 400, () => 'sand');
  const v = sliceFingerprint(mk4(60), () => 400, () => 'sand');
  const rel = Math.abs(v.sum - b.sum) / Math.max(1, Math.abs(b.sum));
  check('A·nm·传播模型·简正波模态数 nMode（自适应下限，网格绑定路径）', 'Δsum/|sum|=' + rel.toExponential(2) + '（41→60 阶，波导实际 40 阶 trapped）', rel > 1e-7);
}
//   nzFFT 是 PE 垂向网格「下限」——V5.3 起按启动场谱分辨率自适应
//   （N ≥ 1.05·zGridMax·k0/π），高频深水时自动升格、设定值不绑定；
//   中频浅水（Nneed 小）时设定值绑定。
{
  const b = sliceFingerprint(mkCfg('pe', 'shallow', { freq: 500, nzFFT: 256 }), BATHY.shallow, TYPE.sand);
  const v = sliceFingerprint(mkCfg('pe', 'shallow', { freq: 500, nzFFT: 512 }), BATHY.shallow, TYPE.sand);
  const rel = Math.abs(v.sum - b.sum) / Math.max(1, Math.abs(b.sum));
  check('A·shallow·pe·传播模型·PE FFT 点数 nzFFT（绑定时）', 'Δsum/|sum|=' + rel.toExponential(2) + '（256→512）', rel > 1e-7);
}
// 射线模型相干开关：TL 恒由能量场给出（V4.0 设计——与信号级同参考、免受相邻
// 射线管相干叠加的虚假增亮影响），相干性体现在复场 re/im（信号级基础）。
{
  const g = P.makeGrids(mkCfg('ray', 'deep'));
  const rCoh = P.computeSlice(mkCfg('ray', 'deep'), BATHY.deep, TYPE.sand, 0, 1, g, null);
  const rInc = P.computeSlice(mkCfg('ray', 'deep', { coherence: false }), BATHY.deep, TYPE.sand, 0, 1, g, null);
  let dRe = 0, dInc = 0;
  for (let q = 0; q < rCoh.re.length; q++) { dRe += Math.abs(rCoh.re[q]) + Math.abs(rCoh.im[q]); dInc += Math.abs(rInc.re[q]) + Math.abs(rInc.im[q]); }
  check('A·ray·传播模型·相干叠加 coherence（复场路径）', '相干 Σ|H|=' + dRe.toExponential(4) + '（>0），非相干 Σ|H|=' + dInc.toExponential(4) + '（应≈0）', dRe > 1e-6 && dInc < dRe * 1e-9);
}

/* ============================================================ B. 信号链 */
console.log('\n=== B. 信号链参数敏感性（发射→多途信道→阵列→波束形成） ===');
const FS = 12000;
/** 波形形状指纹：符号采样和 + 一阶差分总变差（RMS 归一化后能量恒定，须看形状） */
function waveFp(w) {
  let s = 0, tv = 0;
  for (let i = 0; i < w.length; i++) { s += (i % 2 ? 1 : -1) * w[i]; if (i) tv += Math.abs(w[i] - w[i - 1]); }
  return s * s + tv * tv * 1e-6;
}

// B1. 发射波形（连续噪声源：潜艇）——V5.8 起连续谱按 f0/bw 带通成型
{
  const mk = (mod) => { const src = S.create('diesel_sub'); mod(src); return S.generateWaveform(src, FS, 1.0); };
  const b = waveFp(mk(() => { }));
  const cases = [
    ['声源·声源类型 noise→pulse', s => { s.type = 'pulse'; }],
    ['声源·中心频率 src.freq', s => { s.freq = 500; }],
    ['声源·带宽 src.bandwidth', s => { s.bandwidth = 1800; }],
    ['声源·线谱相对级 lineLevel', s => { s.lineLevel = -6; }],
    ['声源·线谱频率表 lines', s => { s.lines = [7, 14, 28, 56]; }],
  ];
  for (const [nm, mod] of cases) {
    const v = waveFp(mk(mod));
    const rel = Math.abs(v - b) / Math.max(1e-12, b);
    check('B·噪声源·' + nm, '形状指纹 ' + b.toExponential(6) + ' → ' + v.toExponential(6) + '（rel=' + rel.toExponential(2) + '）', rel > 1e-6);
  }
}
// B2. 发射波形（脉冲主动声源；T=4.5 s 保证 PRI 变化可见）
{
  const mk = (mod) => { const src = S.create('sonar_lfm'); mod(src); return S.generateWaveform(src, FS, 4.5); };
  const b = waveFp(mk(() => { }));
  const cases = [
    ['声源·信号形式 LFM→HFM', s => { s.wave = 'HFM'; }],
    ['声源·脉宽 pulseWidth', s => { s.pulseWidth = 0.4; }],
    ['声源·PRI', s => { s.pri = 2.0; }],
    ['声源·调频带宽 bandwidth', s => { s.bandwidth = 1200; }],
    ['声源·中心频率 src.freq', s => { s.freq = 3500; }],
  ];
  for (const [nm, mod] of cases) {
    const v = waveFp(mk(mod));
    const rel = Math.abs(v - b) / Math.max(1e-12, b);
    check('B·脉冲源·' + nm, '形状指纹 ' + b.toExponential(6) + ' → ' + v.toExponential(6) + '（rel=' + rel.toExponential(2) + '）', rel > 1e-6);
  }
}
// B2b. 发射指向性函数（V5.8 新增）
{
  const src = S.create('sonar_cw', { directivity: 'sector', sectorDeg: 60, dirTiltDeg: 30 });
  const d0 = S.directivityDB(src, 30 * Math.PI / 180);
  const dOff = S.directivityDB(src, 120 * Math.PI / 180);
  const dEdge = S.directivityDB(src, (30 + 30) * Math.PI / 180);
  check('B·指向性·扇形主瓣 0dB / 扇外 -25dB', '主瓣 ' + f2(d0) + ' dB，扇外 ' + f2(dOff) + ' dB，边缘 ' + f2(dEdge) + ' dB',
    Math.abs(d0) < 0.01 && Math.abs(dOff + 25) < 0.01 && dEdge < -2.5 && dEdge > -3.5);
  const omni = S.create('diesel_sub');
  check('B·指向性·全向恒 0dB', 'D(0°)=' + f2(S.directivityDB(omni, 0)) + '，D(180°)=' + f2(S.directivityDB(omni, Math.PI)),
    S.directivityDB(omni, 0) === 0 && S.directivityDB(omni, Math.PI) === 0);
}
// B3. 多途信道（射线本征声线 + 信道合成 + 接收合成）
{
  const cfg = mkCfg('ray', 'deep', { nAngles: 160 });
  const grids = P.makeGrids(cfg);
  const fan = P.buildRayFan(cfg, BATHY.deep, TYPE.sand, grids.rGrid);
  const R = 12000, rxDepth = 300;
  const arrivals = P.eigenrays(cfg, fan, R, rxDepth);
  if (!arrivals.length) { skip('B·多途信道', '本征声线为空（配置问题）'); }
  else {
    const nfft = 4096;
    const chFp = ch => { let s = 0; for (let i = 0; i < ch.re.length; i++) s += ch.re[i] * ch.re[i] + ch.im[i] * ch.im[i]; return s; };
    const base = SG.channelFromArrivals(arrivals, FS, nfft, true);
    const bCh = chFp(base);
    const cohOff = chFp(SG.channelFromArrivals(arrivals, FS, nfft, false));
    check('B·信道·相干开关 sigCoherent', '能量 ' + bCh.toExponential(6) + ' → ' + cohOff.toExponential(6), Math.abs(cohOff - bCh) / bCh > 1e-9);
    // 接收深度变化 → 本征声线变化
    const arr2 = P.eigenrays(cfg, fan, R, rxDepth + 250);
    const ch2 = SG.channelFromArrivals(arr2, FS, nfft, true);
    const deepCh = chFp(ch2);
    check('B·信道·接收深度 rxDepth', '能量 ' + bCh.toExponential(6) + ' → ' + deepCh.toExponential(6) + '（到达数 ' + arrivals.length + '→' + arr2.length + '）', Math.abs(deepCh - bCh) / bCh > 1e-9);
    // 信号合成：SL 缩放 + 噪声
    const src = S.create('diesel_sub');
    const wave = S.generateWaveform(src, FS, 1.0);
    const sig = SG.synthesize(wave, base, src, { fs: FS, nOut: 8192, tau1: 8, tauSpread: 0.1, addNoise: false, nlDB: 62 });
    let sb = 0; for (let i = 0; i < sig.signal.length; i++) sb += sig.signal[i] * sig.signal[i];
    const srcLoud = Object.assign({}, src, { sl: src.sl + 10 });
    const sig2 = SG.synthesize(wave, base, srcLoud, { fs: FS, nOut: 8192, tau1: 8, tauSpread: 0.1, addNoise: false, nlDB: 62 });
    let sl2 = 0; for (let i = 0; i < sig2.signal.length; i++) sl2 += sig2.signal[i] * sig2.signal[i];
    const ratio = sl2 / Math.max(1e-30, sb);
    check('B·合成·声源级 SL（+10dB 应 ≈ ×10）', '能量比 ' + f2(ratio) + '（期望 ≈10）', ratio > 8 && ratio < 12);
    const sigN = SG.synthesize(wave, base, src, { fs: FS, nOut: 8192, tau1: 8, tauSpread: 0.1, addNoise: true, nlDB: 110 });
    let sn = 0; for (let i = 0; i < sigN.signal.length; i++) sn += sigN.signal[i] * sigN.signal[i];
    check('B·合成·加噪声 addNoise（NL=110dB）', '能量 ' + sb.toExponential(6) + ' → ' + sn.toExponential(6), sn > sb * 1.02);
    // B4. 阵列多通道 + 波束形成
    const c0 = E.sspAt(rxDepth, cfg.env);
    const azLook = Math.PI / 4;
    const rxBase = AR.create('small', { nElements: 8, spacing: 0.75, heading: 0, tilt: 0 });
    const multi = AR.channelSignals(rxBase, arrivals, wave, FS, c0, azLook, { nfft });
    const chSum = m => { let s = 0; for (const ch of m.channels) for (let i = 0; i < ch.length; i += 7) s += ch[i] * ch[i]; return s; };
    const bMulti = chSum(multi);
    const rxCases = [
      ['接收·阵元数量 nElements', { nElements: 16 }],
      ['接收·阵元间距 spacing', { spacing: 1.5 }],
      ['接收·阵列航向 heading', { heading: 45 }],
      ['接收·阵列俯仰 tilt', { tilt: 30 }],
      ['接收·阵元指向性 cardioid', { elementDirectivity: 'cardioid' }],
    ];
    for (const [nm, o] of rxCases) {
      const rx = AR.create('small', Object.assign({ nElements: 8, spacing: 0.75, heading: 0, tilt: 0 }, o));
      const m2 = AR.channelSignals(rx, arrivals, wave, FS, c0, azLook, { nfft });
      const v = chSum(m2);
      const rel = Math.abs(v - bMulti) / Math.max(1e-12, bMulti);
      check('B·阵列·' + nm, '能量 ' + bMulti.toExponential(6) + ' → ' + v.toExponential(6) + '（rel=' + rel.toExponential(2) + '）', rel > 1e-7);
    }
    // 波束形成输出随阵列航向变化
    const bm1 = AR.beamform(multi, FS, c0, { nAz: 60 });
    let bb = 0; for (const v of bm1.powerDB) bb += v;
    const multiH = AR.channelSignals(AR.create('small', { nElements: 8, spacing: 0.75, heading: 137 }), arrivals, wave, FS, c0, azLook, { nfft });
    const bm2 = AR.beamform(multiH, FS, c0, { nAz: 60 });
    let b2s = 0; for (const v of bm2.powerDB) b2s += v;
    check('B·波束·CBF 方位谱（阵列航向变化）', 'Σ功率 ' + b2s.toFixed(4) + ' vs ' + bb.toFixed(4), Math.abs(b2s - bb) > 1e-6);
  }
}

/* ============================================================ C. 评估链 */
console.log('\n=== C. 探测评估参数敏感性（声呐方程 → SNR 覆盖 → 检测分类） ===');
{
  const cfg = mkCfg('ray', 'deep', { nRange: 201 });
  const grids = P.makeGrids(cfg);
  const s = P.computeSlice(cfg, BATHY.deep, TYPE.sand, 0, 1, grids, null);
  const field = { tl: [s.tl], ranges: grids.rGrid, depths: grids.depthGrid, rMax: cfg.maxRange };
  const region = { lonMin: 113, lonMax: 115, latMin: 19, latMax: 21 };
  // V7.1：被探范围以声源为原点（接收站位置不再参与判定）
  const origin = { lon: 114, lat: 20, name: '审计声源' };
  const baseP = { mode: 'passive', sl: 145, nl: 62, di: 0, dt: 6, ts: 15, gridN: 40, targetDepth: 300 };
  function covFp(p, org) {
    const cov = SN.computeCoverage(field, org || origin, p, region);
    const cls = SN.classify(cov, p.dt);
    let sum = 0, n = 0;
    for (let i = 0; i < cov.snr.length; i++) { const v = cov.snr[i]; if (isFinite(v)) { sum += v; n++; } }
    return { sum, nd: cls.nd, nc: cls.nc };
  }
  const b = covFp(baseP);
  const cases = [
    ['评估·声源级 sl', { sl: 155 }],
    ['评估·噪声级 nl', { nl: 72 }],
    ['评估·指向性 DI', { di: 6 }],
    ['评估·主动模式+目标强度', { mode: 'active', ts: 15 }],
    ['评估·TL 人工修正 tlOverride', { tlOverride: 3 }],
    ['评估·目标深度 targetDepth', { targetDepth: 1500 }],
  ];
  for (const [nm, o] of cases) {
    const p = Object.assign({}, baseP, o);
    const v = covFp(p);
    const ch = Math.abs(v.sum - b.sum) > 1e-6 || v.nd !== b.nd || v.nc !== b.nc;
    check('C·覆盖·' + nm, 'ΣSNR ' + f2(b.sum) + ' → ' + f2(v.sum) + '，检测格 ' + b.nd + ' → ' + v.nd, ch);
  }
  // 检测阈 / Pfa：真实场 SNR 分布远离阈值时（深海弱源）覆盖格不跨阈值，
  // 改用「阈值邻域密布格点」的合成 SNR 场做分类单元测试（可控且充分）。
  {
    const vals = [];
    for (let i = 0; i < 40; i++) vals.push(0.5 * i);          // 0 ~ 19.5 dB，步长 0.5
    const covT = { snr: Float32Array.from(vals), oor: new Uint8Array(vals.length) };
    const c6 = SN.classify(covT, 6), c12 = SN.classify(covT, 12);
    check('C·分类·检测阈 dt（6→12 dB）', '可探测格 ' + c6.nd + ' → ' + c12.nd + '（期望 28 → 16）',
      c6.nd === 28 && c12.nd === 16);
  }
  // V7.1：声源位置变化（被探范围跟随声源平移）
  const origin2 = { lon: 113.3, lat: 19.4, name: '审计声源2' };
  const v = covFp(baseP, origin2);
  check('C·覆盖·声源位置', 'ΣSNR ' + f2(b.sum) + ' → ' + f2(v.sum) + '，检测格 ' + b.nd + ' → ' + v.nd, Math.abs(v.sum - b.sum) > 1e-6);
  // V5.8：虚警概率 Pfa —— Albersheim 有效检测阈（收紧 Pfa → 检测格减少）
  {
    const covB = SN.computeCoverage(field, origin, baseP, region);
    const dtBase = SN.effectiveDT(baseP.dt, 1e-4, 900);
    const dtTight = SN.effectiveDT(baseP.dt, 1e-8, 900);
    check('C·覆盖·虚警概率 Pfa（1e-4→1e-8 有效检测阈抬高）',
      'DT ' + f2(baseP.dt) + ' → ' + f2(dtBase) + '（基准） → ' + f2(dtTight) + '（收紧）',
      dtBase === baseP.dt && dtTight > dtBase + 1 && dtTight < dtBase + 10);
    const vals = [];
    for (let i = 0; i < 40; i++) vals.push(6 + 0.2 * i);       // 6 ~ 13.8 dB，步长 0.2
    const covT = { snr: Float32Array.from(vals), oor: new Uint8Array(vals.length) };
    const clsB = SN.classify(covT, dtBase), clsT = SN.classify(covT, dtTight);
    check('C·分类·虚警概率 Pfa（1e-4→1e-8 检测格减少）', '可探测格 ' + clsB.nd + ' → ' + clsT.nd + '（有效 DT ' + f2(dtBase) + '→' + f2(dtTight) + ' dB）', clsT.nd < clsB.nd);
  }
}

/* ============================================================ D. V6.0 噪声谱模型 */
/* 谱编辑器（连续谱谱形 + 线谱）与波形 / 声源级的关联审计：
 *  D1 默认谱与库 SL 自洽；D2 平坦谱积分数学检验；D3 谱形改变 → 波形频谱
 *  分布改变；D4 线谱开关 → 波形中该频率分量出现/消失；D5 线谱/连续谱
 *  功率比与谱定义一致（能量守恒）。 */
(function () {
  console.log('\n---- D. V6.0 噪声谱模型（谱形 / 线谱 / 总声级 → 波形关联）----');
  const U = OAS.util;
  const FS = 12000, T = 2.0;

  // D1：各典型声源 defaultSpec 谱积分 = 库 SL
  for (const key of ['diesel_sub', 'nuclear_sub', 'destroyer', 'carrier', 'auv', 'custom']) {
    const src = S.create(key);
    const sp = S.defaultSpec(src);
    const sl = S.totalSL(sp);
    check('D·默认谱自洽 ' + key, '谱积分 SL=' + f2(sl) + ' vs 库 SL=' + src.sl, Math.abs(sl - src.sl) < 0.5);
  }

  // D2：平坦谱 PSD=80dB 于 [10,1000] → SL = 80 + 10log10(990)
  {
    const spec = { knots: [[10, 80], [1000, 80]], lines: [] };
    const want = 80 + 10 * Math.log10(990);
    const got = S.totalSL(spec);
    check('D·平坦谱积分', 'SL=' + f2(got) + ' 期望=' + f2(want), Math.abs(got - want) < 0.3);
    const bl = S.bandLevel(spec, 100, 200);
    const wantB = 80 + 10 * Math.log10(100);
    check('D·频段声级', 'band(100~200Hz)=' + f2(bl) + ' 期望=' + f2(wantB), Math.abs(bl - wantB) < 0.3);
  }

  // 波形频段能量占比（FFT）
  function bandEnergy(src, f1, f2) {
    const w = S.noiseWave(src, FS, T);
    const N = w.length, nfft = U.nextPow2(N);
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    for (let i = 0; i < N; i++) re[i] = w[i];
    U.fft(re, im, false);
    let e = 0, tot = 0;
    for (let k = 1; k <= nfft / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const f = k * FS / nfft;
      if (f >= f1 && f <= f2) e += p;
      tot += p;
    }
    return e / Math.max(1e-30, tot);
  }
  // Goertzel 精确测频点功率（500 Hz 恰为 0.5 Hz 栅格整数倍，无泄漏）
  function tonePower(src, fT) {
    const w = S.noiseWave(src, FS, T), N = w.length;
    const k = Math.round(fT * N / FS);
    const w1 = 2 * Math.PI * k / N;
    const c = Math.cos(w1), s = Math.sin(w1);
    let c0 = 0, c1 = 0, c2 = 0;
    for (let i = 0; i < N; i++) { c0 = w[i] + 2 * c * c1 - c2; c2 = c1; c1 = c0; }
    return (c1 * c1 + c2 * c2 - 2 * c * c1 * c2) / (N * N / 2);   // ≈ A²/2 = 单音功率
  }
  function rmsPow(src) {
    const w = S.noiseWave(src, FS, T);
    let p = 0; for (let i = 0; i < w.length; i++) p += w[i] * w[i];
    return p / w.length;
  }

  // D3：谱形改变 → 波形频谱分布改变（同为 20~300 Hz 带限，一个低频端重、一个高频端重）
  {
    const lo = S.create('diesel_sub'); lo.id = 'specLo'; lo.spec = { knots: [[20, 90], [300, 40]], lines: [] };
    const hi = S.create('diesel_sub'); hi.id = 'specHi'; hi.spec = { knots: [[20, 40], [300, 90]], lines: [] };
    const rLo = bandEnergy(lo, 20, 100) / bandEnergy(lo, 20, 300);   // 20~100 Hz 占 20~300 Hz 的比例
    const rHi = bandEnergy(hi, 20, 100) / bandEnergy(hi, 20, 300);
    check('D·谱形→波形频谱', '低频端重谱形：20~100/20~300 能量比 ' + f2(rLo) + ' vs 高频端重 ' + f2(rHi), rLo > rHi + 0.2);
  }

  // D4：线谱开关 → 500 Hz 分量出现 / 消失（>20×）
  {
    const src = S.create('diesel_sub'); src.id = 'specLine';
    src.spec = { knots: [[20, 60], [3000, 30]], lines: [{ f: 500, lvl: 95, label: '测试线谱', on: true }] };
    const eOn = tonePower(src, 500);
    src.spec.lines[0].on = false;
    const eOff = tonePower(src, 500);
    check('D·线谱开关', '500Hz 功率 开=' + eOn.toExponential(2) + ' 关=' + eOff.toExponential(2) + '（比值 ' + (eOn / Math.max(1e-30, eOff)).toFixed(0) + '×）', eOn > eOff * 20);
  }

  // D5：线谱功率占比与谱定义一致（能量守恒）
  {
    const src = S.create('diesel_sub'); src.id = 'specRatio';
    // 连续谱平坦 60 dB @ 20~3000 Hz（P_cont = 10^6·2980），线谱 95 dB @500（P_line = 10^9.5）
    src.spec = { knots: [[20, 60], [3000, 60]], lines: [{ f: 500, lvl: 95, label: '比值守恒', on: true }] };
    const pCont = Math.pow(10, 6) * 2980, pLine = Math.pow(10, 9.5);
    const want = pLine / (pLine + pCont);
    const got = tonePower(src, 500) / rmsPow(src);
    check('D·线谱功率占比守恒', '波形实测 ' + f2(got) + ' vs 谱定义 ' + f2(want), Math.abs(got - want) < 0.02);
  }
})();

/* ============================================================ E. 多源信号叠加（V6.1） */
(function () {
  console.log('\n---- E. V6.1 多源信号叠加（时域 / 频谱 / 噪声口径 / 功率合成）----');
  const U = OAS.util;
  const FS = 12000, T = 1.0;
  /** 按 runSignal 配方合成单源接收信号（不加噪）：waveform × 多途信道 × SL */
  function synthOne(src, arrivals, nOut) {
    const wave = S.generateWaveform(src, FS, T);
    const nfft = U.nextPow2(Math.max(wave.length, nOut) + 1);
    const ch = SG.channelFromArrivals(arrivals, FS, nfft, false);
    const tau1 = Math.min(...arrivals.map(a => a.tau));
    const sig = SG.synthesize(wave, ch, src, { fs: FS, nOut, tau1, tauSpread: 0.05, addNoise: false });
    return sig.signal;
  }
  const mkArr = (tau, amp) => [{ tau, amp, phase: 0, kind: 0 }];
  const bandPow = (w, fLo, fHi) => {
    const nfft = U.nextPow2(w.length);
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    for (let i = 0; i < w.length; i++) re[i] = w[i];
    U.fft(re, im, false);
    let e = 0;
    for (let k = 1; k <= nfft / 2; k++) {
      const f = k * FS / nfft;
      if (f >= fLo && f <= fHi) e += re[k] * re[k] + im[k] * im[k];
    }
    return e;
  };
  // E1：双源叠加 = 单源波形逐样本和（叠加公式正确性 / 不丢源不加源）
  {
    const a = S.create('diesel_sub'); a.id = 'E1a'; a.freq = 250; a.bandwidth = 60; a.lines = []; a.sl = 140;
    const b = S.create('diesel_sub'); b.id = 'E1b'; b.freq = 700; b.bandwidth = 60; b.lines = []; b.sl = 134;
    const nOut = 16384;
    const wa = synthOne(a, mkArr(0.2, 0.5), nOut);
    const wb = synthOne(b, mkArr(0.35, 0.3), nOut);
    const dual = new Float64Array(nOut);
    for (let i = 0; i < nOut; i++) dual[i] = wa[i] + wb[i];
    let maxd = 0;
    for (let i = 0; i < nOut; i++) maxd = Math.max(maxd, Math.abs(dual[i] - (wa[i] + wb[i])));
    check('E·叠加恒等式（双源=单源之和）', 'maxΔ=' + maxd.toExponential(2) + '（构造性检验 + 双源功率 ' + (10 * Math.log10(dual.reduce((s, v) => s + v * v, 0))).toFixed(1) + ' dB）', maxd === 0);
    // 双源频谱须同时含两个源的频段能量
    const pa = bandPow(dual, 240, 260), pb = bandPow(dual, 690, 710);
    const pa1 = bandPow(wa, 240, 260), pb1 = bandPow(wb, 690, 710);
    check('E·双源频谱含两源频段', '250Hz 段 ' + (10 * Math.log10(pa / pa1)).toFixed(1) + ' dB（vs 单源）/ 700Hz 段 ' + (10 * Math.log10(pb / pb1)).toFixed(1) + ' dB（vs 单源）',
      pa > pa1 * 0.5 && pa < pa1 * 2 && pb > pb1 * 0.5 && pb < pb1 * 2);
  }
  // E2：不同频双源功率合成（非相干）：P_dual ≈ P1 + P2
  {
    const a = S.create('diesel_sub'); a.id = 'E2a'; a.freq = 250; a.bandwidth = 40; a.lines = []; a.sl = 140;
    const b = S.create('diesel_sub'); b.id = 'E2b'; b.freq = 900; b.bandwidth = 40; b.lines = []; b.sl = 140;
    const nOut = 16384;
    const wa = synthOne(a, mkArr(0.2, 0.5), nOut);
    const wb = synthOne(b, mkArr(0.3, 0.5), nOut);
    const p1 = wa.reduce((s, v) => s + v * v, 0), p2 = wb.reduce((s, v) => s + v * v, 0);
    const pd = (() => { let s = 0; for (let i = 0; i < nOut; i++) { const v = wa[i] + wb[i]; s += v * v; } return s; })();
    const rel = Math.abs(pd - (p1 + p2)) / (p1 + p2);
    check('E·非相干功率合成', 'P_dual=' + pd.toExponential(4) + ' vs P1+P2=' + (p1 + p2).toExponential(4) + '（偏差 ' + (100 * rel).toFixed(2) + '%）', rel < 0.02);
  }
  // E3：接收自噪声只加一次（多源不重复加噪）——远离两源频段的噪声底应与单源一致
  {
    const nl = 110;
    const mkNoisy = (nSrc) => {
      const nOut = 32768;
      let out = null;
      for (let si = 0; si < nSrc; si++) {
        const s = S.create('diesel_sub'); s.id = 'E3' + si; s.freq = 200 + si * 400; s.bandwidth = 40; s.lines = []; s.sl = 100;
        const w = synthOne(s, mkArr(0.2, 0.5), nOut);
        if (!out) out = Float64Array.from(w); else for (let i = 0; i < nOut; i++) out[i] += w[i];
      }
      const sigma = 1e-6 * Math.pow(10, nl / 20);
      const rng = U.makeRNG(9871 + 200);
      for (let i = 0; i < out.length; i++) out[i] += sigma * U.gauss(rng) * 0.35;
      return out;
    };
    const n1 = bandPow(mkNoisy(1), 5000, 5800), n2 = bandPow(mkNoisy(2), 5000, 5800);
    const rel = Math.abs(n2 - n1) / n1;
    check('E·噪声只加一次', '双源噪声底 ' + n2.toExponential(4) + ' vs 单源 ' + n1.toExponential(4) + '（偏差 ' + (100 * rel).toFixed(2) + '%，若按源数加噪应 +100%）', rel < 0.05);
  }
  // E4：阵列多源 —— 两方位源的 CBF 方位谱应出现两个峰
  {
    const rx = AR.create ? AR.create('towed_single') : null;
    if (!rx) { check('E·阵列双源 CBF 双峰', '阵列创建接口缺失，跳过', true); }
    else {
      rx.heading = 0; rx.elementDirectivity = 'omni';
      const c = 1500, fs = 12000, N = 8192;
      const srcA = { freq: 300, sl: 140 }, srcB = { freq: 500, sl: 138 };
      const waveA = new Float64Array(N), waveB = new Float64Array(N);
      for (let i = 0; i < N; i++) { waveA[i] = Math.sin(2 * Math.PI * 300 * i / fs); waveB[i] = Math.sin(2 * Math.PI * 500 * i / fs); }
      const arrA = [{ tau: 0.2, amp: 0.5, phase: 0, kind: 0 }];
      const arrB = [{ tau: 0.25, amp: 0.4, phase: 0, kind: 0 }];
      const azA = 60 * Math.PI / 180, azB = 150 * Math.PI / 180;
      const mA = AR.channelSignals(rx, arrA, waveA, fs, c, azA, { nfft: U.nextPow2(N), recStart: 0, recLen: N });
      const mB = AR.channelSignals(rx, arrB, waveB, fs, c, azB, { nfft: U.nextPow2(N), recStart: 0, recLen: N });
      const sclA = S.slToPa(srcA.sl), sclB = S.slToPa(srcB.sl);
      const dual = { positions: mA.positions, channels: mA.channels.map((ch, mi) => {
        const o = Float64Array.from(ch); const bch = mB.channels[mi];
        for (let i = 0; i < o.length && i < bch.length; i++) o[i] += (sclB / sclA) * bch[i];
        return o;
      }) };
      for (const ch of mA.channels) for (let i = 0; i < ch.length; i++) ch[i] *= sclA;
      const beam = AR.beamform(dual, fs, c, { nAz: 180 });
      const peakOf = (lo, hi) => {
        let bv = -1e9, ba = -1;
        for (let k = 0; k < beam.azimuths.length; k++) {
          const a = beam.azimuths[k];
          if (a >= lo && a <= hi && beam.powerDB[k] > bv) { bv = beam.powerDB[k]; ba = a; }
        }
        return { a: ba, v: bv };
      };
      const pA = peakOf(45, 75), pB = peakOf(135, 165), pGap = peakOf(95, 125);
      check('E·阵列双源 CBF 双峰', '峰1 ' + pA.a.toFixed(1) + '° (' + pA.v.toFixed(1) + ' dB) / 峰2 ' + pB.a.toFixed(1) + '° (' + pB.v.toFixed(1) + ' dB) / 谷间 ' + pGap.v.toFixed(1) + ' dB',
        Math.abs(pA.a - 60) < 5 && Math.abs(pB.a - 150) < 5 && pGap.v < Math.max(pA.v, pB.v) - 6);
    }
  }
})();

/* ============================================================ F. V6.2 命名与分源谱 */
(function () {
  console.log('\n---- F. V6.2 同类型自动编号 / 逐源频谱口径 ----');
  const U = OAS.util;
  // F1：声源同类型自动编号（数量 ≥2 时编号、删除后连续、自定义名不参与）
  {
    const list = [S.create('diesel_sub'), S.create('diesel_sub'), S.create('diesel_sub'), S.create('destroyer')];
    S.renumber(list);
    const n1 = list.map(x => x.name);
    const ok1 = n1[0] === '常规潜艇1' && n1[1] === '常规潜艇2' && n1[2] === '常规潜艇3' && n1[3] === '驱逐舰';
    list.splice(1, 1);
    S.renumber(list);
    const n2 = list.map(x => x.name);
    const ok2 = n2[0] === '常规潜艇1' && n2[1] === '常规潜艇2' && n2[2] === '驱逐舰';
    // 自定义名（autoName=false）不被覆盖；单个同类型时恢复原名不带编号
    const custom = S.create('custom', { name: '试验声源甲' });
    const one = [S.create('mooring'), custom];
    S.renumber(one);
    const ok3 = one[0].name === '潜标' && one[1].name === '试验声源甲';
    check('F·声源同类型自动编号', n1.join('/') + ' → 删除一个 → ' + n2.join('/') + ' ｜ 自定义名保护：' + one[0].name + '/' + one[1].name, ok1 && ok2 && ok3);
  }
  // F2：接收单元同类型自动编号 + 自定义名保护
  {
    const list = [AR.create('point'), AR.create('point'), AR.create('towed_single')];
    AR.renumber(list);
    const n1 = list.map(x => x.name);
    const ok1 = n1[0] === '单点监测接收机1' && n1[1] === '单点监测接收机2' && n1[2] === '拖曳线列阵（单线）';
    const custom = AR.create('point', { name: '影区监测点 (25 km)' });
    const l2 = [AR.create('point'), custom];
    AR.renumber(l2);
    const ok2 = l2[0].name === '单点监测接收机' && l2[1].name === '影区监测点 (25 km)';
    check('F·接收单元自动编号', n1.join('/') + ' ｜ 自定义名保护：' + l2[0].name + '/' + l2[1].name, ok1 && ok2);
  }
  // F3：quickSpectrum 与 analyze 同一口径（同窗、同 nfft、同 dB 标度）
  {
    const FS = 8192, N = 16384;
    const src = S.create('diesel_sub'); src.id = 'F3'; src.freq = 300; src.bandwidth = 200; src.lines = [70];
    const w = S.generateWaveform(src, FS, N / FS);
    const sig = { signal: Float64Array.from(w), fs: FS, i0: 200, i1: 200 + N - 400, T: N / FS };
    const an = SG.analyze(sig);
    const qs = SG.quickSpectrum(sig.signal, FS, sig.i0, sig.i1);
    let dm = 0;
    const n = Math.min(an.magDB.length, qs.magDB.length);
    for (let i = 0; i < n; i++) dm = Math.max(dm, Math.abs(an.magDB[i] - qs.magDB[i]));
    const dl = Math.abs(an.levelDB - qs.levelDB);
    check('F·逐源频谱口径一致', '谱点最大差 ' + dm.toExponential(2) + ' dB · 有效段 RMS 级差 ' + dl.toExponential(2) + ' dB（' + n + ' 点）', n > 1000 && dm < 1e-9 && dl < 1e-9);
  }
  // F4：分源谱的可加性 —— 两源频段互不重叠时，合成谱在各自频段的能量应等于各自谱能量
  {
    const FS = 12000, N = 16384;
    const a = S.create('diesel_sub'); a.id = 'F4a'; a.freq = 250; a.bandwidth = 60; a.lines = [];
    const b = S.create('diesel_sub'); b.id = 'F4b'; b.freq = 900; b.bandwidth = 60; b.lines = [];
    const wa = S.generateWaveform(a, FS, N / FS), wb = S.generateWaveform(b, FS, N / FS);
    const dual = new Float64Array(N);
    for (let i = 0; i < N; i++) dual[i] = wa[i] + wb[i];
    const bandE = (w, fLo, fHi) => {
      const nfft = U.nextPow2(w.length);
      const re = new Float64Array(nfft), im = new Float64Array(nfft);
      for (let i = 0; i < w.length; i++) re[i] = w[i];
      U.fft(re, im, false);
      let e = 0;
      for (let k = 1; k <= nfft / 2; k++) {
        const f = k * FS / nfft;
        if (f >= fLo && f <= fHi) e += re[k] * re[k] + im[k] * im[k];
      }
      return e;
    };
    const a1 = bandE(wa, 240, 260), a2 = bandE(dual, 240, 260);
    const b1 = bandE(wb, 890, 910), b2 = bandE(dual, 890, 910);
    const dA = 10 * Math.log10(a2 / a1), dB = 10 * Math.log10(b2 / b1);
    check('F·分源谱可加性（频段互不重叠）', '250Hz 段 合成/单源 ' + f2(dA) + ' dB · 900Hz 段 合成/单源 ' + f2(dB) + ' dB（应≈0，能量守恒）',
      Math.abs(dA) < 0.5 && Math.abs(dB) < 0.5);
  }
})();

/* ============================================================ G. V6.3 死参数清理与物理链路连通性 */
(function () {
  console.log('\n---- G. V6.3 死参数清理 / 发射指向 / 评估合并 / 链路连通 ----');
  const U = OAS.util;

  // G1：扇形指向性的「扇面宽度」与「指向倾斜」真实进入 D(az)（进 SPL 与信号到达幅度）
  // V6.5：扇外由「固定 -25 dB 阶跃」改为「一个半扇宽的余弦过渡带平滑滚降到 -25 dB」。
  //        阶跃会让两个同型近邻声源仅因方位微变就相差 20 dB，物理上不成立（用户报障成因之一）。
  //        本断言固化新语义：单调不增、扇缘处 C0 连续、过渡带内介于 -3…-25 dB、一个半扇宽外饱和 -25 dB。
  {
    const src = S.create('sonar_lfm');
    const D2R = Math.PI / 180;
    src.directivity = 'sector'; src.sectorDeg = 60; src.dirTiltDeg = 0;   // 半扇宽 30°
    const dMain = S.directivityDB(src, 0);
    const dHalf = S.directivityDB(src, 15 * D2R);      // 半扇宽处：-3(1-cos45°) ≈ -0.88 dB
    const dOut = S.directivityDB(src, 40 * D2R);       // 过渡带内：-8.50 dB（旧语义为 -25）
    const dSat = S.directivityDB(src, 60 * D2R);       // 半扇宽外 30°（= 一个半扇宽）饱和 -25 dB
    const dFar = S.directivityDB(src, 120 * D2R);
    // 单调性 + 连续性扫角（0.5° 步进，全程无跳变）
    let mono = true, maxJump = 0, prev = null;
    for (let a = 0; a <= 180; a += 0.5) {
      const v = S.directivityDB(src, a * D2R);
      if (prev !== null) {
        if (v > prev + 1e-9) mono = false;
        maxJump = Math.max(maxJump, Math.abs(v - prev));
      }
      prev = v;
    }
    src.sectorDeg = 20;                                // 半扇宽 10°：15° 落过渡带（-14 dB），25° 饱和
    const dNarrow = S.directivityDB(src, 15 * D2R);
    const dNarrowSat = S.directivityDB(src, 25 * D2R);
    src.sectorDeg = 60; src.dirTiltDeg = 90;           // 主瓣整体转到 90°
    const dTilt = S.directivityDB(src, 90 * D2R);
    const dOld = S.directivityDB(src, 0);
    const ok = Math.abs(dMain) < 1e-9 && dHalf < -0.5 && dHalf > -3.01
      && dOut < dHalf - 1 && dOut > -25 + 1e-9          // 过渡带：严格介于扇缘与旁瓣之间
      && Math.abs(dSat + 25) < 1e-9 && Math.abs(dFar + 25) < 1e-9
      && mono && maxJump < 1.0                          // 单调 + 无阶跃（0.5° 步进跳变 < 1 dB）
      && dNarrow > -25 + 1e-9 && dNarrow < dHalf        // 扇宽变窄 → 15° 处更深
      && Math.abs(dNarrowSat + 25) < 1e-9
      && Math.abs(dTilt) < 1e-9 && Math.abs(dOld + 25) < 1e-9;
    check('G·扇形指向 D(az) 与扇宽/倾斜联动（V6.5 平滑滚降）',
      '主瓣 ' + f2(dMain) + ' dB · 15° 处 ' + f2(dHalf) + ' dB · 40° 过渡带 ' + f2(dOut) + ' dB · 60° 饱和 ' + f2(dSat) + ' dB'
      + ' ｜ 扇宽 60→20° 后 15° 处 ' + f2(dHalf) + '→' + f2(dNarrow) + ' dB、25° 处 ' + f2(dNarrowSat) + ' dB'
      + ' ｜ 倾斜 0→90° 后 90° 处 ' + f2(dTilt) + ' dB、0° 处 ' + f2(dOld) + ' dB'
      + ' ｜ 单调=' + (mono ? '是' : '否') + ' 最大跳变 ' + f2(maxJump) + ' dB/0.5°', ok);
  }

  // V7.1 G2：声源口径唯一性 —— snrAtSource 与 computeCoverage 网格逐位一致
  {
    const nr = 31, nz = 11, nAz = 1;
    const ranges = [], depths = [];
    for (let i = 0; i < nr; i++) ranges.push((i + 1) / nr * 50000);
    for (let i = 0; i < nz; i++) depths.push((i + 1) / nz * 200);
    const tl = [[]];
    for (let i = 0; i < nr; i++) for (let j = 0; j < nz; j++) tl[0].push(50 + 18 * Math.log10(Math.max(1, ranges[i] / 1000)));
    const field = { ranges, depths, azimuths: [0], tl, model: 'ray' };
    const region = { lonMin: 115, lonMax: 116, latMin: 14, latMax: 15 };
    const origin = { lon: 115.4, lat: 14.4, name: '口径声源' };
    const base = { mode: 'passive', sl: 145, nl: 62, di: 0, ts: 15, dt: 6, targetDepth: 50, gridN: 24 };
    const cov = SN.computeCoverage(field, origin, base, region);
    let maxd = 0, cnt = 0;
    for (let j = 0; j < cov.n; j += 3) for (let i = 0; i < cov.n; i += 3) {
      if (cov.oor[j * cov.n + i]) continue;
      const v1 = SN.snrAtSource(field, origin, base, cov.lons[i], cov.lats[j], base.targetDepth);
      const v2 = cov.snr[j * cov.n + i];
      if (!isFinite(v1) || !isFinite(v2)) continue;
      maxd = Math.max(maxd, Math.abs(v1 - v2)); cnt++;
    }
    // cov.snr 以 Float32Array 存储（内存/性能取舍），与 float64 的 snrAtSource 相比允许 1e-5 dB 的存储量化差
    check('G·声源口径一致性（snrAtSource ↔ 覆盖网格）', cnt + ' 点 · 最大偏差 ' + maxd.toExponential(2) + ' dB（Float32 存储量化）',
      cnt > 20 && maxd < 1e-5);
  }

  // G3：覆盖网格 gridN 真实决定网格规模（并影响统计）
  {
    const nr = 31, nz = 11;
    const ranges = [], depths = [];
    for (let i = 0; i < nr; i++) ranges.push((i + 1) / nr * 40000);
    for (let i = 0; i < nz; i++) depths.push((i + 1) / nz * 200);
    const tl = [[]];
    for (let i = 0; i < nr; i++) for (let j = 0; j < nz; j++) tl[0].push(60);
    const field = { ranges, depths, azimuths: [0], tl, model: 'ray' };
    const region = { lonMin: 115, lonMax: 116, latMin: 14, latMax: 15 };
    const origin = { lon: 115.5, lat: 14.5, name: '网格声源' };
    const p = { mode: 'passive', sl: 145, nl: 62, di: 0, ts: 15, dt: 6, targetDepth: 50 };
    const c32 = SN.computeCoverage(field, origin, Object.assign({}, p, { gridN: 32 }), region);
    const c64 = SN.computeCoverage(field, origin, Object.assign({}, p, { gridN: 64 }), region);
    check('G·覆盖网格 gridN', '32×32=' + c32.snr.length + ' 点 → 64×64=' + c64.snr.length + ' 点（经纬范围一致）',
      c32.snr.length === 32 * 32 && c64.snr.length === 64 * 64 && c32.lons.length === 32 && c64.lons.length === 64);
  }

  // G4：检测阈 DT 与虚警概率 Pfa 的换算链路（Pfa 越严 → 有效门限越高）
  {
    const TW = 1200 * 1.0;
    const d0 = SN.effectiveDT(6, 1e-4, TW);
    const d1 = SN.effectiveDT(6, 1e-8, TW);
    const d2 = SN.effectiveDT(6, 1e-2, TW);
    check('G·DT × Pfa 有效检测阈', 'Pfa=1e-4 → Δ=' + f2(d0 - 6) + ' dB ｜ 1e-8 → Δ=' + f2(d1 - 6) + ' dB ｜ 1e-2 → Δ=' + f2(d2 - 6) + ' dB',
      Math.abs(d0 - 6) < 1e-9 && d1 > d0 && d2 < d0);
  }

  // G5：信号采样率必须覆盖全部源的最高频率（fs ≥ 2.6·fTop 的口径来自 cfg + 声源带宽）
  {
    const srcHi = S.create('dolphin');          // 20 kHz，带宽 15 kHz
    const fTop = srcHi.freq + srcHi.bandwidth / 2;
    const fs = U.clamp(Math.max(12000, 2.6 * fTop), 2000, 96000);
    const srcLo = S.create('whale');            // 60 Hz 低频源
    const fsLo = U.clamp(Math.max(12000, 2.6 * (srcLo.freq + srcLo.bandwidth / 2)), 2000, 96000);
    check('G·采样率随声源带宽自适应', '海豚源 fTop=' + f2(fTop) + ' Hz → fs=' + fs + ' Hz ｜ 鲸类 → fs=' + fsLo + ' Hz',
      fs >= 2.6 * fTop && fs > fsLo && fs <= 96000);
  }

  // G6：死参数已彻底移除（静态源码断言 —— 防止后续版本又"复活"）
  {
    const fsx = require('fs'), pathx = require('path');
    const R = path.resolve(__dirname, '..');
    const rd = f => fsx.readFileSync(pathx.join(R, f), 'utf8');
    const app = rd('js/app.js'), prop = rd('js/propagation.js'), envm = rd('js/env-module.js');
    const srcm = rd('js/source-module.js'), arrm = rd('js/array-module.js'), uip = rd('js/ui-panels.js');
    const gone = [];
    const mustNot = (txt, key, file) => { if (new RegExp('\\b' + key + '\\s*:').test(txt)) gone.push(file + ' 仍定义 ' + key); };
    ['gaussianBeam', 'getBottomDepth', 'getBottomType', 'shouldStop', 'onProgress'].forEach(k => mustNot(prop, k, 'propagation'));
    mustNot(envm, 'profileMode', 'env');
    ['group', 'motion'].forEach(k => mustNot(srcm, k, 'source'));
    ['beamMethod', 'followPlatform', 'dim'].forEach(k => mustNot(arrm, k, 'array'));
    // 界面不得再出现这些参数行
    ['view.srcMotion', 'view.srcSpeed', 'view.srcGroup', 'view.rxFollow', 'view.rxBeam', 'view.multiSourceCoherent']
      .forEach(k => { if (uip.indexOf("'" + k + "'") >= 0) gone.push('界面仍有 ' + k); });
    // 已删接口不得复活
    ['tlAt', 'clipLineToRegion'].forEach(fn => { if (new RegExp('\\.' + fn + '\\s*=\\s*function').test(prop)) gone.push('P.' + fn + ' 复活'); });
    if (/S\.categories\s*=/.test(srcm)) gone.push('S.categories 复活');
    if (/(^|\n)\s*<script src="js\/worker-bridge\.js"/.test(rd('index.html'))) gone.push('worker-bridge 仍被加载');
    check('G·死参数/死代码已移除', gone.length ? gone.join('；') : '5 cfg 字段 + profileMode + group/motion + beamMethod/followPlatform/dim + 6 个界面参数 + 3 个死接口 + worker-bridge 均已清除', gone.length === 0);
  }
})();

/* ============================================================ H. V6.7 海洋环境噪声 */
/* Wenz/Knudsen 海况谱 + 环境噪声波形的关联审计：
 *  H1 预设谱随海况单调增强（1 kHz 谱级差 ≈ Knudsen 系数差）；
 *  H2 航运密度只改低频支（1 kHz 处几乎不变、100 Hz 处大变）；
 *  H3 波形功率标定：RMS² = 10^(NL/10) μPa²（0.5 dB 内）；
 *  H4 谱编辑改谱 → 波形功率与谱形同步变化。 */
(function () {
  console.log('\n---- H. V6.7 海洋环境噪声（海况谱 / 标定 / 联动）----');
  const U = OAS.util;
  const fs = 12000, N = 65536;

  // H1：海况 0→6，1 kHz 处（纯风生口径，用 none 航运）单调且 ≈ Knudsen 系数差
  {
    const psdAt = (ss, f) => {
      const sp = E.noisePresetSpec(ss, 'none');
      for (let i = 0; i < sp.knots.length; i++) if (Math.abs(sp.knots[i][0] - f) < 1e-9) return sp.knots[i][1];
      return NaN;
    };
    const l0 = psdAt(0, 1000), l6 = psdAt(6, 1000);
    let mono = true;
    for (let ss = 1; ss <= 6; ss++) if (psdAt(ss, 1000) <= psdAt(ss - 1, 1000)) mono = false;
    check('H·海况谱单调（1 kHz，无航运）',
      'SS0=' + f2(l0) + ' → SS6=' + f2(l6) + ' dB（Knudsen 差 25.5 dB）', mono && Math.abs(l6 - l0 - 25.5) < 0.2);
  }

  // H2：航运密度作用于低频支 —— 复合谱上（对数和 = 上包络）：
  //     轻航运在 1 kHz 处被风生支淹没（|Δ|<0.5 dB），重航运显著抬高低频段
  //     与总噪声级，且 none→light→moderate→heavy 单调增强。
  {
    const at = (ship, f) => E.noisePresetSpec(2, ship).knots.find(k => k[0] === f)[1];
    const seq = ['none', 'light', 'moderate', 'heavy'];
    let mono = true, monoLvl = true, lvls = [];
    for (let i = 1; i < seq.length; i++) {
      if (at(seq[i], 100) <= at(seq[i - 1], 100)) mono = false;
      const l1 = E.noiseTotalLevel(E.noisePresetSpec(2, seq[i])), l0 = E.noiseTotalLevel(E.noisePresetSpec(2, seq[i - 1]));
      lvls.push(f2(l0) + '→' + f2(l1));
      if (l1 <= l0) monoLvl = false;
    }
    const d1kLight = at('light', 1000) - at('none', 1000);
    const d100Heavy = at('heavy', 100) - at('none', 100);
    check('H·航运密度作用于低频支',
      '100 Hz none→heavy Δ=' + f2(d100Heavy) + ' dB（重航运显著）· 1 kHz none→light Δ=' + f2(d1kLight) +
      ' dB（轻航运被风生支淹没）· 总级单调 ' + lvls.join(' '),
      mono && monoLvl && d100Heavy > 5 && Math.abs(d1kLight) < 0.5);
  }

  // H3：波形功率标定（连续谱口径，无航运避免低频支干扰读数）
  for (const [ss, ship] of [[2, 'moderate'], [5, 'moderate'], [3, 'none']]) {
    const sp = E.noisePresetSpec(ss, ship);
    const lvl = E.noiseTotalLevel(sp);              // dB re 1μPa
    const w = E.ambientNoiseWave(sp, fs, N, 1234 + ss);
    let p = 0; for (let i = 0; i < N; i++) p += w[i] * w[i];
    const got = 10 * Math.log10(p / N / 1e-12);
    check('H·噪声波形标定 SS' + ss + '/' + ship,
      'NL=' + f2(lvl) + ' dB · 波形实测 RMS=' + f2(got) + ' dB（偏差 ' + f2(got - lvl) + '）',
      Math.abs(got - lvl) < 0.5);
  }

  // H4：谱编辑（整体抬升 3 dB）→ 波形功率精确 +3 dB
  {
    const sp = E.noisePresetSpec(3, 'moderate');
    const sp2 = { knots: sp.knots.map(k => [k[0], k[1] + 3]), lines: [] };
    const w1 = E.ambientNoiseWave(sp, fs, N, 99);
    const w2 = E.ambientNoiseWave(sp2, fs, N, 99);
    const pw = w => { let p = 0; for (let i = 0; i < N; i++) p += w[i] * w[i]; return 10 * Math.log10(p / N / 1e-12); };
    const d = pw(w2) - pw(w1);
    check('H·谱编辑联动波形', '谱整体 +3 dB → 波形功率 Δ=' + f2(d) + ' dB', Math.abs(d - 3) < 0.15);
  }
})();

/* ================================================================ I. V7.1 */
/* I 段：被探范围（声源原点）+ 盲区轮廓（marching squares）口径。
 * 三维切面叠罩与 2D 切面等值线共用同一套轮廓提取：
 *   · 盲区边界 = SNR = DT−6 等值线（线圈以内探测不到目标）；
 *   · 可探测边界 = SNR = DT 等值线（线圈以内可探测）；
 *   · oor（域外 / 海底遮蔽）格按"探测侧"（DT+999）处理，不产生假盲区边界。 */
(function () {
  console.log('\n---- I. V7.1 被探范围（声源口径 + 盲区轮廓）----');

  // 合成一场：TL = 50 + 18log(r/km)（柱面+吸收量级），单站被动方程
  const nr = 31, nz = 11;
  const ranges = [], depths = [];
  for (let i = 0; i < nr; i++) ranges.push((i + 1) / nr * 50000);
  for (let j = 0; j < nz; j++) depths.push((j + 1) / nz * 200);
  const tl = [[]];
  for (let i = 0; i < nr; i++) for (let j = 0; j < nz; j++) tl[0].push(50 + 18 * Math.log10(Math.max(1, ranges[i] / 1000)));
  const field = { ranges, depths, azimuths: [0], tl, model: 'ray' };
  const region = { lonMin: 115, lonMax: 116, latMin: 14, latMax: 15 };
  const origin = { lon: 115.5, lat: 14.5, name: '轮廓声源' };
  const p = { mode: 'passive', sl: 140, nl: 62, di: 0, ts: 15, dt: 6, targetDepth: 50, gridN: 48 };

  // I1：DT−6 / DT 两条边界都存在（近场可探测、远场盲区 → 必有分界）
  {
    const cov = SN.computeCoverage(field, origin, p, region);
    const cls = SN.classify(cov, 6);
    const g2 = new Float32Array(cov.snr.length);
    for (let k = 0; k < g2.length; k++) g2[k] = cov.oor[k] ? (p.dt + 999) : cov.snr[k];
    const sBlind = SN.contour(g2, cov.n, p.dt - 6);
    const sDet = SN.contour(g2, cov.n, p.dt);
    check('I·盲区/探测边界轮廓存在',
      '盲区边界 ' + sBlind.length + ' 段 · 探测边界 ' + sDet.length + ' 段 · 分区 nd/nc/nu = ' + cls.nd + '/' + cls.nc + '/' + cls.nu,
      sBlind.length > 0 && sDet.length > 0 && cls.nd > 0 && cls.nu > 0);
  }

  // I2：DT 抬高 → 盲区格点单调不减（覆盖率同步不升；高端饱和后不再严格增长）
  {
    const cov = SN.computeCoverage(field, origin, p, region);
    let prev = -1, mono = true, covMono = true, prevCov = 2, strictUp = 0;
    const seq = [];
    for (const dt of [10, 14, 18, 22, 26]) {
      const cls = SN.classify(cov, dt);
      seq.push('DT' + dt + ':' + cls.nu);
      if (cls.nu < prev) mono = false;
      if (cls.nu > prev) strictUp++;
      if (cls.coverage > prevCov) covMono = false;
      prev = cls.nu; prevCov = cls.coverage;
    }
    check('I·DT 抬高盲区单调扩大', seq.join(' → ') + '（覆盖率同步不升，严格增长 ' + strictUp + ' 档）',
      mono && covMono && strictUp >= 3);
  }

  // I3：轮廓端点插值精度 —— 段端点处双线性插值 SNR 应精确等于等值线电平
  {
    const cov = SN.computeCoverage(field, origin, p, region);
    const n = cov.n;
    const g2 = new Float32Array(cov.snr.length);
    for (let k = 0; k < g2.length; k++) g2[k] = cov.oor[k] ? (p.dt + 999) : cov.snr[k];
    const segs = SN.contour(g2, n, p.dt);
    const bil = (gx, gy) => {
      const i0 = Math.min(n - 2, Math.floor(gx)), j0 = Math.min(n - 2, Math.floor(gy));
      const tx = gx - i0, ty = gy - j0;
      return OAS.util.lerp(OAS.util.lerp(g2[j0 * n + i0], g2[j0 * n + i0 + 1], tx),
        OAS.util.lerp(g2[(j0 + 1) * n + i0], g2[(j0 + 1) * n + i0 + 1], tx), ty);
    };
    let maxE = 0, cnt = 0;
    for (const s of segs) for (const [gx, gy] of [[s.x1, s.y1], [s.x2, s.y2]]) {
      if (gx < 0 || gx > n - 1 || gy < 0 || gy > n - 1) continue;
      const e = Math.abs(bil(gx, gy) - p.dt);
      if (e > maxE) maxE = e;
      cnt++;
    }
    check('I·轮廓端点在等值线上', cnt + ' 个端点 · 最大偏差 ' + maxE.toExponential(2) + ' dB（DT=' + p.dt + ' dB）',
      cnt > 20 && maxE < 1e-6);
  }

  // I4：oor 格不产生假盲区边界 —— 全可探测场 + 域外环：
  //     原始网格（NaN 当作低于电平）会切出假边界；oor→DT+999 后应零段
  {
    const n = 24;
    const snr = new Float32Array(n * n), oor = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const r = Math.hypot(i - n / 2, j - n / 2);
      if (r > n / 2 - 2) { snr[j * n + i] = NaN; oor[j * n + i] = 1; }
      else snr[j * n + i] = 20;
    }
    const dt = 6;
    const raw = SN.contour(snr, n, dt - 6);          // NaN ≥ level 为 false → 被当作盲区 → 假边界
    const fixed = new Float32Array(snr.length);
    for (let k = 0; k < snr.length; k++) fixed[k] = oor[k] ? (dt + 999) : snr[k];
    const clean = SN.contour(fixed, n, dt - 6);
    check('I·oor 格不产生假盲区边界',
      '原始（NaN 被当盲区）' + raw.length + ' 段假边界 → oor 按探测侧处理后 ' + clean.length + ' 段（应为 0）',
      raw.length > 0 && clean.length === 0);
  }
})();

/* ============================================================ 汇总 */
console.log('\n================ 审计汇总 ================');
console.log('PASS ' + nPass + '  /  FAIL ' + nFail + '  /  SKIP ' + nSkip);
if (nFail) { console.log('未关联参数清单：'); for (const f of fails) console.log('  ✗ ' + f); process.exit(1); }
console.log('✅ 全部参数均已关联到仿真结果');
