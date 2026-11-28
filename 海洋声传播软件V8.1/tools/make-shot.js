/**
 * tools/make-shot.js —— 生成 V5.0 实机截图场景页
 * 运行：node tools/make-shot.js
 * 产出：项目根目录 shot.html（index.html + 注入的场景脚本，临时文件，测试后可删）
 *
 * 场景（单页大版面 —— 每张图一个板块独占中央版面）：
 *   1 声场分析板块：单声源声场切面 + 声线叠加（V4.0：切面贴地形 + 颜色条）
 *   2 世界地图板块：整幅世界地图手掌漫游 + 红框仿真区域
 *   3 三维地形板块：大版面地形 + 声源 / 接收阵列布放
 *   4 声场分析板块：切面平移 8 km、方位 60°
 *   5 声场分析板块：多声源合成 SPL
 *   6 声场分析板块：水平切面（区域平面热力图）
 *   7 时域波形（指定接收站 · V4.0 框选放大窗口）
 *   8 世界地图深度放大（1° 视野，检查海岸线是否出现乱纹）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const HARNESS = `
<script>
(function () {
  var qs = new URLSearchParams(location.search);
  var shot = qs.get('shot') || '1';
  function wait(cond, cb, tries) {
    tries = tries || 700;
    (function poll() {
      var ok = false; try { ok = cond(); } catch (e) { }
      if (ok) { cb(true); return; }
      if (--tries <= 0) { cb(false); return; }
      setTimeout(poll, 50);
    })();
  }
  window.addEventListener('error', function (e) {
    console.warn('[shot] error: ' + (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno);
  });
  setTimeout(function () {
    var OAS = window.OAS, ST = window.OAS_STATE, API = window.OAS_API;
    if (!OAS || !ST || !API) return;
    try {
      OAS.Examples.apply('submarine_shadow', ST);
      ST.cfg.env = ST.env;
      OAS.Prop.applyResolution(ST.cfg, 'low');
      ST.cfg.nAzimuth = 12; ST.cfg.nAngles = 160;
      var s1 = ST.sources[0];
      ST.sources.push(OAS.Source.create('nuclear_sub', {
        lon: s1.lon + 0.16, lat: s1.lat + 0.10, depth: 80, sl: 150
      }));
      OAS.UI._sel.srcIdx = 0; OAS.UI._sel.rxIdx = 0;
      API.fitMapToRegion();                // 地图定位到算例海域
      API.run();
    } catch (e) { console.warn('[shot] setup: ' + e.message); }
    wait(function () { return !!(ST.fieldList && ST.fieldList.length); }, function (ok) {
      if (!ok) return;
      try {
        API.setPlotMode('slice');
        ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0;
        ST.view.sliceType = 'vertical';
        var paneWant = (shot === '8' || shot === '9' || shot === '10' || shot === '11') ? 'map' : 'core';
        if (shot === '2') {              // V3.1：整幅世界地图 · 手掌漫游默认首屏（含红框选区与金框）
          paneWant = 'map';
          setTimeout(function () { try { API.setMapBBox([-180, -85, 180, 85]); } catch (e) {} }, 350);
        }
        if (shot === '3') paneWant = 'terrain';      // 三维地形 大版面
        if (shot === '4') { API.setSliceAz(60); API.panSlice(8000, true); }
        else if (shot === '5') {
          var mb = document.querySelector('#slice-ctrl [data-fm="multi"]');
          if (mb) mb.click();
          API.setSliceAz(40);
        } else if (shot === '6') {
          ST.view.sliceDepth = 120;
          var hb = document.querySelector('#slice-ctrl [data-slicetype="horizontal"]');
          if (hb) hb.click();
          API.setSliceAz(20);
        } else if (shot === '1') {
          API.setSliceAz(25); API.panSlice(0, true);
        }
        if (shot === '8') {
          API.setStagePane('map');
          setTimeout(function () { API.mapZoomAt(0.06, ST.region.lonMin + 0.35, ST.region.latMin + 0.3); }, 300);
        }
        if (shot === '9') {           // 海南岛东南海岸：放大到 0.8° 视野，检查海岸线裁剪
          API.setStagePane('map');
          setTimeout(function () {
            API.setMapBBox([109.6, 17.9, 110.4, 18.5]);
          }, 300);
        }
        if (shot === '10') {          // 台湾海峡：中等视野海岸线
          API.setStagePane('map');
          setTimeout(function () { API.setMapBBox([117.6, 23.4, 120.4, 25.6]); }, 300);
        }
        if (shot === '11') {          // V3.0：中国近海—西太平洋视野，展示 136 个 15″ 精度海域的金色实线框与图例
          API.setStagePane('map');
          setTimeout(function () { API.setMapBBox([104, 2, 134, 44]); }, 300);
        }
        if (shot === '13') {          // V5.0：四模型对比弹窗（TL(r) 同图 + 选型指引）
          setTimeout(function () {
            try { API.compareModels(); } catch (e) { console.warn('[shot13]: ' + e.message); }
          }, 400);
        }
        if (shot === '12') {          // V3.0：加载 WOA23 真实气候态剖面（左侧环境页签 + 底部环境剖面图）
          setTimeout(function () {
            try { OAS.UI.A.loadWoa(); } catch (e) { console.warn(e); }
            wait(function () { return ST.env.profileOrigin === 'woa23'; }, function (ok3) {
              if (!ok3) { console.warn('[shot12] WOA 未就绪'); return; }
              try {
                var tab = document.querySelector('#tabbar button[data-tab="env"]');
                if (tab) tab.click();                 // 切到「环境参数设置」页签（露出 ✓ WOA23 信息行）
                API.setPlotMode('profile');           // 底部绘图区切「环境剖面」（T/S/声速曲线）
                var sv = document.getElementById('pane-panels') || document.querySelector('.panels');
                if (sv) sv.scrollTop = 0;
                var pv = document.querySelector('.plot-area') || document.getElementById('plot-area');
                if (pv) pv.scrollTop = 0;
                API.redrawPlots();
                console.log('[shot12] WOA 剖面就绪：' + ST.env.ssp.length + ' 层');
              } catch (e) { console.warn('[shot12]: ' + e.message); }
            }, 400);
          }, 500);
        }
        if (shot === '7') {
          API.run();
          wait(function () { return !!(ST.signalResults && ST.signalResults.length); }, function (ok2) {
            if (!ok2) return;
            API.setPlotMode('wave');
            var sel = document.getElementById('sel-sig-rx');
            if (sel && sel.options.length > 1) { sel.selectedIndex = sel.options.length - 1; sel.dispatchEvent(new Event('change')); }
            // V4.0：演示框选放大 —— 聚焦首发到达后的多途细节（副标题标注「⤢ 已放大」）
            var r = ST.signalResults[ST.view.sigRx || 0];
            if (r && r.tau1) {
              ST.view.zoomByMode.wave = { x0: Math.max(0, r.tau1 - 0.05), x1: r.tau1 + Math.min(0.8, r.T || 0.5) };
            }
            API.redrawPlots();
            API.setStagePane('core');
          }, 1200);
        }
        API.redraw3D(); API.redrawPlots(); API.redrawMap();
        // V1.5：切到目标板块（大版面），等画布重建后再摆相机
        API.setStagePane(paneWant);
        setTimeout(function () {
          try {
            var R3 = OAS.Render3D, RC = API.core();
            var t = R3.getViewState();
            t.orbit.radius = 1150; t.orbit.phi = 0.92; t.orbit.theta = 0.78;
            R3.setViewState(t); R3.render();
            var c = RC.getViewState();
            var closeup = (shot === '4' || shot === '5' || shot === '6');
            c.orbit.radius = closeup ? 980 : 1250;
            c.orbit.phi = closeup ? 1.02 : 0.94;
            c.orbit.theta = closeup ? 1.05 : 0.82;
            RC.setViewState(c); RC.render();
          } catch (e) { console.warn('[shot] cam: ' + e.message); }
        }, 420);
      } catch (e) { console.warn('[shot] stage: ' + e.message); }
    }, 1200);
  }, 700);
})();
</script>
`;

const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
// V3.1：fine 层按海区分卷懒加载 —— 测试页需要同步全量数据，生成时注入分卷 script
const fineScripts = fs.readdirSync(path.join(ROOT, 'data'))
  .filter(f => /^(gebco-fine-g\d+|coastline-fine)\.js$/.test(f)).sort()
  .map(f => '<script src="data/' + f + '"></script>').join('\n');
if (src.indexOf('</body>') < 0) throw new Error('index.html 未找到 </body>');
const out = src.replace('</body>', fineScripts + '\n' + HARNESS + '\n</body>');
fs.writeFileSync(path.join(ROOT, 'shot.html'), out, 'utf8');
console.log('[OK] shot.html 已生成（' + out.length + ' 字节，V4.0 十二场景（含 15″ 金框 / WOA23 / 波形放大））');
