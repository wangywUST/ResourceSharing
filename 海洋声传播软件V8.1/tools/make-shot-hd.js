/**
 * tools/make-shot-hd.js —— 生成 V5.0 各功能模块高清运行截图场景页
 * 运行：node tools/make-shot-hd.js
 * 产出：项目根目录 shot-hd.html（临时文件，测试后可删）
 *
 * 场景（每模块一张，shot=101..113）：
 *   101 世界地图 · 海区圈选与 15″ 精度金框
 *   102 三维地形 · 声源/接收布放
 *   103 声场分析 · 垂直切面与声线
 *   104 声场分析 · 水平切面热力图
 *   105 声场分析 · 多声源合成 SPL
 *   106 信号级仿真 · 时域波形（含冲激响应/到达结构辅助窗）
 *   107 信号处理 · 频谱分析（PSD + 1/3 倍频程）
 *   108 信号处理 · 时频分析（STFT）
 *   109 信号处理 · 多途到达结构
 *   110 波束形成 · 方位历程 BTR（拖曳线列阵）
 *   111 声呐评估 · SNR 覆盖与 DT 等值线（可探测区划分 + 三维叠加）
 *   112 环境参数 · WOA23 真实气候态剖面
 *   113 传播模型 · 四模型 TL 对比与选型指引
 *   114 海洋环境（V5.0 新板块）· 全球 SST 填色等值图 + 表层环流矢量 + 剖面/时序
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const HARNESS = `
<script>
(function () {
  var qs = new URLSearchParams(location.search);
  var shot = parseInt(qs.get('shot') || '103', 10);
  function wait(cond, cb, tries) {
    tries = tries || 900;
    (function poll() {
      var ok = false; try { ok = cond(); } catch (e) { }
      if (ok) { cb(true); return; }
      if (--tries <= 0) { cb(false); return; }
      setTimeout(poll, 50);
    })();
  }
  function openAux() {                     // 弹出辅助视图 A/B（悬停浮窗）
    var a = document.getElementById('btn-aux-a'), b = document.getElementById('btn-aux-b');
    if (a) a.click(); if (b) b.click();
  }
  window.addEventListener('error', function (e) {
    console.warn('[hd] error: ' + (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno);
  });
  setTimeout(function () {
    var OAS = window.OAS, ST = window.OAS_STATE, API = window.OAS_API;
    if (!OAS || !ST || !API) return;
    try {
      OAS.Examples.apply('submarine_shadow', ST);       // 算例3：拖曳阵+被动声呐，南海深海
      ST.cfg.env = ST.env;
      OAS.Prop.applyResolution(ST.cfg, 'low');
      ST.cfg.nAzimuth = 12; ST.cfg.nAngles = 160;
      var s1 = ST.sources[0];
      if (shot === 105) {                          // 仅「多声源合成 SPL」场景加第二声源
        ST.sources.push(OAS.Source.create('nuclear_sub', {
          lon: s1.lon + 0.16, lat: s1.lat + 0.10, depth: 80, sl: 150
        }));
      }
      if (shot === 111) {                          // 算例3 校准口径（窄带线谱检测）：
        // 算例预设 view.plotMode='coverage'，场算完 app 会自动算覆盖——
        // auto=true 时 syncSonarAuto 用声源 SL=145 覆盖校准值 115 → SNR 全场过高全绿。
        // 必须在 run 前固定参数（互易性 TL 中位 ~42dB，DT=18 落 SNR 过渡带(Q1=17.1,med=20.1) → 三色均衡）。
        ST.sonar.auto = false;
        ST.sonar.sl = 115; ST.sonar.nl = 65; ST.sonar.di = 12; ST.sonar.dt = 18;
      }
      OAS.UI._sel.srcIdx = 0; OAS.UI._sel.rxIdx = 0;
      if (shot !== 111) ST.view.plotMode = 'slice';   // 算例预设 plotMode='coverage' 会自动算出全绿覆盖图；
                                                      // 非声呐场景底部一律回 TL 切面剖面（111 保留 coverage）
      API.fitMapToRegion();
      API.run();
    } catch (e) { console.warn('[hd] setup: ' + e.message); }
    wait(function () { return !!(ST.fieldList && ST.fieldList.length); }, function (ok) {
      if (!ok) { console.warn('[hd] field 超时'); return; }
      try {
        var paneWant = 'core';
        if (shot === 101) {                       // 世界地图 · 中国近海金框
          paneWant = 'map';
          setTimeout(function () { try { API.setMapBBox([104, 2, 134, 44]); } catch (e) {} }, 350);
        }
        if (shot === 102) paneWant = 'terrain';   // 三维地形 大版面
        if (shot === 104) {                       // 水平切面 120 m
          ST.view.sliceDepth = 120;
          var hb = document.querySelector('#slice-ctrl [data-slicetype="horizontal"]');
          if (hb) hb.click();
          API.setSliceAz(20);
        } else if (shot === 105) {                // 多声源合成 SPL
          var mb = document.querySelector('#slice-ctrl [data-fm="multi"]');
          if (mb) mb.click();
          API.setSliceAz(40);
        } else if (shot === 103) {                // 垂直切面 + 声线
          API.setPlotMode('slice');
          ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0;
          ST.view.sliceType = 'vertical';
          API.setSliceAz(25); API.panSlice(0, true);
        }
        if (shot === 111) {                       // 声呐覆盖：SNR + DT 等值线 + 三维可探测区叠加
          paneWant = 'terrain';                   // 覆盖叠加（R3.setCoverage）只在三维地形视图渲染
          try { OAS.UI.A.drawSNRContours(); } catch (e) { console.warn('[hd111]: ' + e.message); }   // 用校准参数重算一遍（保险）
          setTimeout(openAux, 250);
        }
        if (shot === 113) {                       // 四模型对比弹窗
          setTimeout(function () {
            try { API.compareModels(); } catch (e) { console.warn('[hd113]: ' + e.message); }
          }, 400);
        }
        if (shot === 114) {                       // V5.0 海洋环境板块：全球 SST 填色等值图 + 矢量 + 右侧剖面/时序
          paneWant = 'ocean';
          setTimeout(function () {
            try {
              var s = document.getElementById('sel-oc-var');
              s.value = 'sst'; s.dispatchEvent(new Event('change'));
              var sm = document.getElementById('sel-oc-mode');
              sm.value = 'vec'; sm.dispatchEvent(new Event('change'));
              console.log('[hd114] 海洋环境就绪');
            } catch (e) { console.warn('[hd114]: ' + e.message); }
          }, 600);
        }
        if (shot >= 106 && shot <= 110) {         // 信号级系列
          API.run();
          wait(function () { return !!(ST.signalResults && ST.signalResults.length); }, function (ok2) {
            if (!ok2) { console.warn('[hd] signal 超时'); return; }
            try {
              var modes = { 106: 'wave', 107: 'spec', 108: 'tf', 109: 'arrival', 110: 'bearing' };
              ST.view.sigRx = (shot === 110) ? 0 : 1;   // 110=拖曳线列阵(波束形成需阵列)，其余=固定监测点
              var sel = document.getElementById('sel-sig-rx');
              if (sel) { sel.value = String(ST.view.sigRx); sel.dispatchEvent(new Event('change')); }
              if (shot === 106) {                // 框选放大：聚焦首发到达后的多途细节
                var r = ST.signalResults[ST.view.sigRx];
                if (r && r.tau1) {
                  ST.view.zoomByMode.wave = { x0: Math.max(0, r.tau1 - 0.05), x1: r.tau1 + Math.min(0.8, r.T || 0.5) };
                }
              }
              API.setPlotMode(modes[shot]);
              openAux();
              API.redrawPlots();
              API.setStagePane('core');
            } catch (e) { console.warn('[hd sig]: ' + e.message); }
          }, 1500);
        }
        if (shot === 112) {                       // WOA23 真实气候态剖面
          setTimeout(function () {
            try { OAS.UI.A.loadWoa(); } catch (e) { console.warn(e); }
            wait(function () { return ST.env.profileOrigin === 'woa23'; }, function (ok3) {
              if (!ok3) { console.warn('[hd112] WOA 未就绪'); return; }
              try {
                var tab = document.querySelector('#tabbar button[data-tab="env"]');
                if (tab) tab.click();
                API.setPlotMode('profile');
                openAux();                        // A=温度/盐度/密度剖面 B=Thorp 吸收系数
                var sv = document.getElementById('pane-panels') || document.querySelector('.panels');
                if (sv) sv.scrollTop = 0;
                API.redrawPlots();
                console.log('[hd112] WOA 剖面就绪：' + ST.env.ssp.length + ' 层');
              } catch (e) { console.warn('[hd112]: ' + e.message); }
            }, 400);
          }, 500);
        }
        API.redraw3D(); API.redrawPlots(); API.redrawMap();
        API.setStagePane(paneWant);
        setTimeout(function () {                  // 画布重建后摆相机
          try {
            var R3 = OAS.Render3D, RC = API.core();
            var t = R3.getViewState();
            t.orbit.radius = 1150; t.orbit.phi = 0.92; t.orbit.theta = 0.78;
            R3.setViewState(t); R3.render();
            var c = RC.getViewState();
            var closeup = (shot === 104 || shot === 105);
            c.orbit.radius = closeup ? 980 : 1250;
            c.orbit.phi = closeup ? 1.02 : 0.94;
            c.orbit.theta = closeup ? 1.05 : 0.82;
            RC.setViewState(c); RC.render();
          } catch (e) { console.warn('[hd] cam: ' + e.message); }
        }, 420);
      } catch (e) { console.warn('[hd] stage: ' + e.message); }
    }, 1200);
  }, 700);
})();
</script>
`;

const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
// fine 层分卷懒加载 —— 测试页需同步全量数据，注入分卷 script
const fineScripts = fs.readdirSync(path.join(ROOT, 'data'))
  .filter(f => /^(gebco-fine-g\d+|coastline-fine)\.js$/.test(f)).sort()
  .map(f => '<script src="data/' + f + '"></script>').join('\n');
if (src.indexOf('</body>') < 0) throw new Error('index.html 未找到 </body>');
const out = src.replace('</body>', fineScripts + '\n' + HARNESS + '\n</body>');
fs.writeFileSync(path.join(ROOT, 'shot-hd.html'), out, 'utf8');
console.log('[OK] shot-hd.html 已生成（' + out.length + ' 字节，14 个模块 HD 场景 101-114）');
