/* ============================================================================
 * tools/make-probe.js —— 生成 probe.html：切面几何 / 区域约束功能数值探针
 *   ① 载入算例 + 计算两个声源的声场；② 检查切面几何是否严格落在区域内；
 *   ③ 旋转 / 平移切面后再次检查；④ 地图缩放后检查视窗；⑤ 输出 JSON 供人工核对
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const HARNESS = `
<div id="probe-out" style="display:none">pending</div>
<script>
(function () {
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(String(e.message || e) + ' @@' + String(e.error && e.error.stack || '').split('\\n').slice(0, 6).join(' | ')); });
  function wait(cond, cb, tries) {
    tries = tries || 1200;
    (function poll() { var ok = false; try { ok = cond(); } catch (e) {} if (ok) return cb(true); if (--tries <= 0) return cb(false); setTimeout(poll, 50); })();
  }
  function inRegion(lon, lat, R, tol) {
    tol = tol || 1e-6;
    return lon >= R.lonMin - tol && lon <= R.lonMax + tol && lat >= R.latMin - tol && lat <= R.latMax + tol;
  }
  setTimeout(function () {
    var API = window.OAS_API, ST = window.OAS_STATE;
    var o = { errors: errors };
    try {
      OAS.Examples.apply('submarine_shadow', ST);
      ST.cfg.env = ST.env;
      OAS.Prop.applyResolution(ST.cfg, 'low');
      ST.cfg.maxRange = 40000;
      var s1 = ST.sources[0];
      ST.sources.push(OAS.Source.create('nuclear_sub', { lon: s1.lon + 0.12, lat: s1.lat + 0.08, depth: 80, sl: 150 }));
      API.run();
    } catch (e) { o.errSetup = String(e); }
    wait(function () { return !!(ST.fieldList && ST.fieldList.length === 2); }, function (ok) {
      o.fieldReady = ok;
      try {
        var R = API.region();
        o.region = R;
        o.nSrc = ST.sources.length;
        var g0 = API.sliceGeom();
        o.geom0 = g0;
        function endPt(r) {
          var az = g0.azDeg * Math.PI / 180;
          var kx = 111320 * Math.cos(g0.anchor.lat * Math.PI / 180);
          return { lon: g0.anchor.lon + Math.sin(az) * r / kx, lat: g0.anchor.lat + Math.cos(az) * r / 110540 };
        }
        var a0 = endPt(g0.rMin), b0 = endPt(g0.rMax);
        o.endA = a0; o.endB = b0;
        o.endIn = inRegion(a0.lon, a0.lat, R, 2e-3) && inRegion(b0.lon, b0.lat, R, 2e-3);
        o.core0 = API.coreDebug();
        o.terrain0 = API.terrainDebug();

        API.setSliceAz(45);
        var g1 = API.sliceGeom();
        o.geomRot = { az: g1.azDeg, rMin: Math.round(g1.rMin), rMax: Math.round(g1.rMax), valid: g1.valid };

        API.panSlice(6000);
        var g2 = API.sliceGeom();
        o.geomPan = { off: Math.round(g2.off), rMin: Math.round(g2.rMin), rMax: Math.round(g2.rMax), valid: g2.valid };
        o.offText = (document.getElementById('sc-off') || {}).textContent;
        o.hud = (document.getElementById('core-hud') || {}).textContent;

        for (var i = 0; i < 10; i++) API.panSlice(20000);
        var g3 = API.sliceGeom();
        o.geomEdge = { off: Math.round(g3.off), valid: g3.valid, rMin: Math.round(g3.rMin), rMax: Math.round(g3.rMax) };

        API.panSlice(0, true);                 // absolute=true → 回到声源正上方
        o.backOff = Math.round(API.sliceGeom().off);

        document.querySelector('#slice-ctrl [data-fm="multi"]').click();
        var gm = API.sliceGeom();
        o.geomMulti = { valid: gm.valid, rMin: Math.round(gm.rMin), rMax: Math.round(gm.rMax), az: gm.azDeg };
        o.multiHud = (document.getElementById('core-hud') || {}).textContent;

        var b0m = API.mapBBox();
        API.mapZoomAt(0.5, (b0m[0] + b0m[2]) / 2, (b0m[1] + b0m[3]) / 2);
        var b1m = API.mapBBox();
        o.mapZoom = { before: b0m.map(function (v) { return +v.toFixed(3); }), after: b1m.map(function (v) { return +v.toFixed(3); }) };
        API.setMapBBox([b1m[0] + 0.3, b1m[1], b1m[2] + 0.3, b1m[3]]);
        o.mapPanned = API.mapBBox().map(function (v) { return +v.toFixed(3); });
        API.fitMapToRegion();

        document.querySelector('#slice-ctrl [data-slicetype="horizontal"]').click();
        o.horiz = { type: ST.view.sliceType, valid: API.sliceGeom() && API.sliceGeom().valid };
        document.querySelector('#slice-ctrl [data-slicetype="vertical"]').click();

        var line = API.sliceLine();
        o.sliceLine = line ? { a: [+line.a.lon.toFixed(3), +line.a.lat.toFixed(3)], b: [+line.b.lon.toFixed(3), +line.b.lat.toFixed(3)] } : null;
        API.setPlotMode('slice');              // 算例自带 coverage，显式切回声场切面核对联动
        o.plotTitle = (document.getElementById('card-main-title') || {}).textContent;
        o.mainPlotCanvas = (function () { var c = document.getElementById('plot-main'); return c ? [c.width, c.height] : null; })();
      } catch (e) { o.err = String(e && e.stack || e); }
      document.getElementById('probe-out').textContent = JSON.stringify(o);
    });
  }, 900);
})();
</script>
`;

const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
// V3.1：fine 层按海区分卷懒加载 —— 测试页需要同步全量数据，生成时注入分卷 script
const fineScripts = fs.readdirSync(path.join(ROOT, 'data'))
  .filter(f => /^(gebco-fine-g\d+|coastline-fine)\.js$/.test(f)).sort()
  .map(f => '<script src="data/' + f + '"></script>').join('\n');
fs.writeFileSync(path.join(ROOT, 'probe.html'), src.replace('</body>', fineScripts + '\n' + HARNESS + '\n</body>'), 'utf8');
console.log('probe.html 已生成');
