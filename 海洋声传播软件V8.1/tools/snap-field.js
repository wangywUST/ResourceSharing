#!/usr/bin/env node
/* ============================================================================
 * tools/snap-field.js —— 声场数值快照（等价优化回归验证）
 * 用法：node tools/snap-field.js save|cmp [file.json]
 * 对深水/浅水 × 四模型 × 相干/非相干组合，保存 computeSlice 输出的抽样值
 * 与全场 checksum。优化改动后跑 cmp，逐点对比必须通过（容差 1e-9 相对 / 1e-4 dB）。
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
const OAS = global.OAS, E = OAS.Env, P = OAS.Prop;

function mkCfg(model, kind, coh) {
  const env = E.defaultEnv();
  if (kind === 'deep') {
    E.applyTemplate(env, 'munk', { zMax: 4000, nz: 81 });
    return Object.assign(P.defaultConfig(), {
      model, freq: 300, srcDepth: 100, maxRange: 30000, zMax: 4000,
      nRange: 401, nDepth: 101, nAngles: 120, angleSpanDeg: 88, dt: 0.04,
      nzFFT: 512, nMode: 32, nAzimuth: 1, maxBounces: 60,
      coherence: coh, spreading: 'cylindrical', env, calibDB: 0
    });
  }
  E.applyTemplate(env, 'shallow', { zMax: 200, nz: 41 });
  return Object.assign(P.defaultConfig(), {
    model, freq: 300, srcDepth: 50, maxRange: 20000, zMax: 200,
    nRange: 301, nDepth: 81, nAngles: 120, angleSpanDeg: 88, dt: 0.04,
    nzFFT: 256, nMode: 24, nAzimuth: 1, maxBounces: 60,
    coherence: coh, spreading: 'cylindrical', env, calibDB: 0
  });
}
const BATHY = { deep: () => 3800, shallow: () => 200 };

function snap() {
  const out = {};
  for (const kind of ['deep', 'shallow']) {
    for (const coh of [false, true]) {
      for (const m of ['ray', 'nm', 'pe', 'ffp']) {
        const cfg = mkCfg(m, kind, coh);
        const grids = P.makeGrids(cfg);
        const s = P.computeSlice(cfg, BATHY[kind], () => 'sand', 0, 1, grids, null);
        // 抽样：步长 13 取 tl/energy 点 + 全场 sum 做指纹
        let sum = 0, sumE = 0;
        for (let q = 0; q < s.tl.length; q++) { sum += s.tl[q]; sumE += s.energy ? s.energy[q] : 0; }
        const pts = [];
        for (let q = 0; q < s.tl.length; q += 13) pts.push(s.tl[q].toFixed(6));
        out[kind + '_' + (coh ? 'coh' : 'inc') + '_' + m] = {
          sum: sum.toFixed(6), sumE: sumE.toExponential(12), pts,
          fluxGain: s.fluxGain !== undefined ? s.fluxGain.toExponential(12) : null
        };
      }
    }
  }
  return out;
}

const mode = process.argv[2] || 'save';
const file = process.argv[3] || path.join(__dirname, 'field-snap.json');
if (mode === 'save') {
  fs.writeFileSync(file, JSON.stringify(snap()));
  console.log('快照已保存 → ' + file);
} else {
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  const now = snap();
  let bad = 0;
  for (const k of Object.keys(old)) {
    const a = old[k], b = now[k];
    if (!b) { console.log('MISSING ' + k); bad++; continue; }
    const dS = Math.abs(parseFloat(a.sum) - parseFloat(b.sum));
    const relS = dS / Math.max(1, Math.abs(parseFloat(a.sum)));
    let ptsBad = 0, maxD = 0;
    for (let i = 0; i < a.pts.length; i++) {
      const d = Math.abs(parseFloat(a.pts[i]) - parseFloat(b.pts[i]));
      if (d > 1e-4) ptsBad++;
      maxD = Math.max(maxD, d);
    }
    const gOK = a.fluxGain === b.fluxGain || (a.fluxGain && b.fluxGain &&
      Math.abs(Math.log(parseFloat(a.fluxGain) / parseFloat(b.fluxGain))) < 1e-9);
    const pass = relS < 1e-6 && ptsBad === 0 && gOK;
    if (!pass) bad++;
    console.log((pass ? 'PASS ' : 'FAIL ') + k + '  Δsum=' + dS.toFixed(6) +
      '  采样点超差=' + ptsBad + '/' + a.pts.length + '  最大ΔTL=' + maxD.toFixed(6) + ' dB' +
      '  fluxGain=' + (gOK ? 'OK' : 'CHANGED'));
  }
  console.log(bad === 0 ? '✅ 全部等价' : '❌ ' + bad + ' 项不等价');
  process.exit(bad === 0 ? 0 : 1);
}
