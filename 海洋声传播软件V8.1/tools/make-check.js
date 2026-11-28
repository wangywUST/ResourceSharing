/* ============================================================================
 * tools/make-check.js —— 生成 check.html：装载主程序并输出单页大版面结构自检信息
 *   重点核对「单页大版面」：三个板块只能有一个可见、每个板块独占整个中央版面、
 *   切回时 WebGL / Canvas 画布尺寸正确重建（不是 0×0 空白）。
 * 用法：node tools/make-check.js && 用无头浏览器打开 check.html，读取 #check-out
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const HARNESS = `
<div id="check-out" style="display:none">pending</div>
<script>
(function () {
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(String(e.message || e)); });
  var origErr = console.error;
  console.error = function () { errors.push(Array.prototype.join.call(arguments, ' ')); origErr.apply(console, arguments); };

  function out(o) {
    var d = document.getElementById('check-out');
    d.textContent = JSON.stringify(o);
  }
  function box(id) {
    var el = document.getElementById(id); if (!el) return null;
    var r = el.getBoundingClientRect();
    return [Math.round(r.width), Math.round(r.height), getComputedStyle(el).display];
  }
  function cv(id) {
    var c = id === 'mapCanvas' ? document.querySelector('#mapCanvas') : document.querySelector('#' + id + ' canvas');
    if (!c) return null;
    var r = c.getBoundingClientRect();
    return { css: [Math.round(r.width), Math.round(r.height)], buf: [c.width, c.height] };
  }
  var API = null, ST = null;   // 主程序在 DOMContentLoaded 里启动，必须等 init 完成后再取
  var o = { errors: errors };
  o.version = (document.getElementById('ver-badge') || {}).textContent;
  o.titleRow = (function () {
    var lg = document.querySelector('.topbar .logo'), pr = document.querySelector('.promo-text');
    if (!lg || !pr) return null;
    var a = lg.getBoundingClientRect(), b = pr.getBoundingClientRect();
    return { logoMid: Math.round(a.top + a.height / 2), promoMid: Math.round(b.top + b.height / 2), promoW: Math.round(b.width) };
  })();
  o.stage = box('stage');
  o.tabs = Array.prototype.map.call(document.querySelectorAll('#stage-tabs .stab'), function (b) {
    return b.textContent.replace(/\\s+/g, ' ').trim();
  });
  o.coreTools = Array.prototype.map.call(document.querySelectorAll('#pane-core [data-core]'), function (b) { return b.textContent.trim(); });
  o.camBtns = Array.prototype.map.call(document.querySelectorAll('#pane-3d [data-cam]'), function (b) { return b.textContent.trim(); });

  // ---- 逐板块切换并测量 ----
  var snaps = {};
  function snap(tag) {
    var d = API.stageDebug();
    snaps[tag] = {
      pane: d.pane,
      visible: d.panes.filter(function (p) { return p.display !== 'none'; }).map(function (p) { return p.key; }),
      sizes: d.panes.reduce(function (m, p) { m[p.key] = [p.w, p.h]; return m; }, {}),
      mapCv: d.mapCv, v3d: d.v3d, vCore: d.vCore,
      mapBuf: cv('mapCanvas'), t3dBuf: cv('viewport3d'), coreBuf: cv('viewportCore')
    };
  }
  var seq = ['map', 'terrain', 'core'];
  var i = 0;
  function boot() {
    API = window.OAS_API; ST = window.OAS_STATE;
    try {
      if (!API) throw new Error('OAS_API 未定义（主程序初始化失败）');
      snap('init');
      o.initPane = API.stagePane();
    } catch (e) {
      o.fatal = 'snap: ' + String(e && e.stack || e);
      out(o); return;
    }
    next();
  }

  function next() {
    if (i >= seq.length) {
      // 额外诊断：再切回地形板块，分别测「切回自动重绘」与「手动 refreshStage」后的画布尺寸
      API.setStagePane('terrain');
      setTimeout(function () {
        snap('terrain2');
        API.refreshStage();
        setTimeout(function () { snap('terrain3'); finish(); }, 400);
      }, 400);
      return;
    }
    var k = seq[i++];
    API.setStagePane(k);
    setTimeout(function () { snap(k); next(); }, 320);
  }
  function finish() {
    o.snaps = snaps;
    try {
      o.terrainDbg = API.terrainDebug();
      o.coreDbg = API.coreDebug();
      o.sliceGeom = API.sliceGeom();
      o.mapBBox = API.mapBBox();
      o.region = API.region();
      o.markOut = API.clampLL(o.region.lonMin - 5, o.region.latMin - 5);
      o.sliceCtrlBtns = Array.prototype.map.call(document.querySelectorAll('#slice-ctrl button'), function (b) { return b.textContent.trim(); });
      o.legend = !!document.getElementById('legend-float');
    } catch (e) { o.fatal = String(e && e.stack || e); }
    out(o);
  }
  setTimeout(boot, 1800);
})();
</script>
`;

const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
fs.writeFileSync(path.join(ROOT, 'check.html'), src.replace('</body>', HARNESS + '\n</body>'), 'utf8');
console.log('check.html 已生成（单页大版面结构自检）');
