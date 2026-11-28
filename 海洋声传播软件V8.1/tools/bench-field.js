#!/usr/bin/env node
/* ============================================================================
 * tools/bench-field.js —— 声场计算性能基准（V4.2 优化前后对比用）
 * 运行：node tools/bench-field.js
 * 深水（Munk，H≈3800）与浅水（H≈200）两种环境 × 四模型，
 * 单方位 computeSlice 计时，并细分 rayFluxProfile（标定锚）与模型本体。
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
(function () {
  const idx = (global.OAS.GebcoDB || {}).index || {};
  for (const f of ((idx.fine || {}).files || [])) load(f.file);
})();
['js/core-utils.js', 'js/env-module.js', 'js/geo-module.js', 'js/propagation.js',
  'js/source-module.js', 'js/array-module.js', 'js/signal-module.js', 'js/sonar-module.js'].forEach(load);
const OAS = global.OAS, U = OAS.util, E = OAS.Env, P = OAS.Prop;

function mkCfg(model, kind) {
  const env = E.defaultEnv();
  if (kind === 'deep') {
    E.applyTemplate(env, 'munk', { zMax: 4000, nz: 81 });
    return Object.assign(P.defaultConfig(), {
      model, freq: 300, srcDepth: 100, maxRange: 30000, zMax: 4000,
      nRange: 601, nDepth: 121, nAngles: 160, angleSpanDeg: 88, dt: 0.02,
      nzFFT: 512, nMode: 32, nAzimuth: 1, maxBounces: 60,
      coherence: false, spreading: 'cylindrical', env, calibDB: 0
    });
  }
  E.applyTemplate(env, 'shallow', { zMax: 200, nz: 41 });
  return Object.assign(P.defaultConfig(), {
    model, freq: 300, srcDepth: 50, maxRange: 20000, zMax: 200,
    nRange: 401, nDepth: 81, nAngles: 160, angleSpanDeg: 88, dt: 0.02,
    nzFFT: 256, nMode: 24, nAzimuth: 1, maxBounces: 60,
    coherence: false, spreading: 'cylindrical', env, calibDB: 0
  });
}
const H = kind => (kind === 'deep' ? 3800 : 200);

// --mid：按 UI「中精度（推荐）」预设规模测用户体感（单方位 × nAzimuth 折算全场）
function mkMidCfg(model) {
  const env = E.defaultEnv();
  E.applyTemplate(env, 'munk', { zMax: 4000, nz: 81 });
  const cfg = Object.assign(P.defaultConfig(), {
    model, freq: 300, srcDepth: 100, maxRange: 30000, zMax: 4000,
    angleSpanDeg: 88, maxBounces: 60, coherence: false, spreading: 'cylindrical', env, calibDB: 0
  });
  P.applyResolution(cfg, 'mid');
  cfg.maxRange = 30000; cfg.zMax = 4000;   // 预设不改距离/深度上限
  return cfg;
}

let total = 0;
const MID = process.argv.includes('--mid');
if (MID) {
  console.log('=== UI「中精度（推荐）」预设 · 深水 Munk 30 km · 单方位实测 × 24 方位折算 ===');
  for (const m of ['ray', 'nm', 'pe', 'ffp']) {
    const cfg = mkMidCfg(m);
    const grids = P.makeGrids(cfg);
    const bathyFn = () => 3800, typeFn = () => 'sand';
    P.computeSlice(cfg, bathyFn, typeFn, 0, 1, grids, null);   // JIT 预热
    const t1 = Date.now();
    P.computeSlice(cfg, bathyFn, typeFn, 0, 1, grids, null);
    const dt = Date.now() - t1;
    console.log(m.padEnd(4) + ' 单方位 ' + String(dt).padStart(5) + ' ms   ×' + cfg.nAzimuth + ' 方位 ≈ ' + (dt * cfg.nAzimuth / 1000).toFixed(1) + ' s');
  }
} else {
console.log('环境      模型   总耗时ms   标定锚ms   模型本体ms   TL(15km,mid)');
for (const kind of ['deep', 'shallow']) {
  for (const m of ['ray', 'nm', 'pe', 'ffp']) {
    const cfg = mkCfg(m, kind);
    const grids = P.makeGrids(cfg);
    const bathyFn = () => H(kind), typeFn = () => 'sand';
    // 预热（JIT）+ 计时
    let t0 = Date.now();
    let s = P.computeSlice(cfg, bathyFn, typeFn, 0, 1, grids, null);
    const t1 = Date.now();
    s = P.computeSlice(cfg, bathyFn, typeFn, 0, 1, grids, null);
    const tAll = Date.now() - t1;
    // 标定锚单独计时（非射线模型）
    let tRef = 0;
    if (m !== 'ray') {
      const t2 = Date.now();
      P.rayFluxProfile(cfg, bathyFn, typeFn, grids.rGrid, grids.depthGrid);
      tRef = Date.now() - t2;
    }
    const j15 = Math.round(15 / (cfg.maxRange / (cfg.nRange - 1)));
    const kMid = Math.floor(cfg.nDepth / 2);
    const tl15 = s.tl[j15 * cfg.nDepth + kMid];
    total += tAll;
    console.log(
      (kind === 'deep' ? '深水Munk ' : '浅水    ') + ' ' +
      String(m).padEnd(5) + String(tAll).padStart(8) + String(tRef).padStart(10) +
      String(Math.max(0, tAll - tRef)).padStart(11) + '    ' + tl15.toFixed(1));
    void t0; void s;
  }
}
console.log('合计 ' + total + ' ms');
}
