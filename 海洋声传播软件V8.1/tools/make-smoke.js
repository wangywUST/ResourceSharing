/* ============================================================================
 * tools/make-smoke.js —— 生成浏览器冒烟测试页
 * 运行：node tools/make-smoke.js
 * 产出：项目根目录 smoke.html（index.html + 注入的冒烟脚本，临时文件，可在测试后删除）
 *
 * 冒烟执行（无头 Edge / Chrome）：
 *   msedge --headless=new --disable-gpu --no-sandbox --allow-file-access-from-files \
 *          --window-size=1440,900 --virtual-time-budget=45000 \
 *          --dump-dom "file:///.../smoke.html" > out.html
 * 然后在 out.html 中查找 <div id="smoke-out">{JSON}</div>。
 *
 * 覆盖：模块加载、三维初始化、区域载入、8 个面板构建、地图绘制、算例载入、
 *       场级计算、信号级计算（真实多途波形）、8 种绘图模式、探测覆盖、
 *       三种三维视图、内核物理自检、方案序列化往返，并全程收集控制台错误。
 * V1.3 新增：象形模型与坐标尺寸标注、模型三维拖拽（水平/Alt 垂直）、
 *       逐源声场列表、声场切面双模式（单声源旋转 / 多声源合成 SPL 数值复算）、
 *       信号图接收站指定下拉。
 * V1.4 新增：宣传语并入标题栏同高、地图缩放/平移/区域内确认仿真区域、
 *       三维地形四视角（俯/正/侧/复位）、核心三工具（旋转/选择/平移）、
 *       切面严格区域裁剪（端点 in-region）、平移 15% 边界守卫与回源、
 *       核心切面与下方剖面图联动（HUD/像素双校验）、点位越界自动收回。
 * V1.5 新增：单页大版面 —— 三个板块（地图/三维地形/核心）改为顶部按钮切换、
 *       一次只显示一个板块并独占整个中央版面；切换后 WebGL / Canvas 画布
 *       尺寸正确重建（非 0×0 空白）；上下分栏默认 0.72:0.28。
 * V2.4 新增：下栏切面图恒为垂直分布（水平分布只在三维核心视图）、
 *       水平声场海底遮蔽（海底之下 / 陆地采样一律 NaN）、颜色条物理量标注（TL / SPL）、
 *       探测覆盖目标深度海底遮蔽格按无效处理且统计守恒。
 * V4.0 新增：换区后声源/接收自动重布放（西 1/3 · 东 1/3）、近源物理量级
 *       （射线管按厚度比例分配能量，无「巨大衰减矩形」）、TL/SPL 显示量切换 +
 *       核心颜色条含义标注、声线轨迹叠加开关、三维切面下缘贴地形（128 段条带网格）、
 *       信号时延与声源-接收几何一致（陈旧配置回归）、波形框选放大与复位。
 * ==========================================================================*/
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HARNESS = `
<!-- ===== SMOKE TEST HARNESS ===== -->
<script>
(function () {
  var R = { errors: [], steps: [], done: false };
  window.__SMOKE__ = R;
  window.addEventListener('error', function (e) {
    R.errors.push('error: ' + (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno);
  });
  window.addEventListener('unhandledrejection', function (e) { R.errors.push('reject: ' + (e.reason && e.reason.message || e.reason)); });
  var ce = console.error;
  console.error = function () { R.errors.push('console.error: ' + Array.prototype.map.call(arguments, String).join(' ')); ce.apply(console, arguments); };

  function step(name, fn) {
    try { var v = fn(); R.steps.push({ n: name, ok: true, i: String(v === undefined ? 'ok' : v) }); }
    catch (e) { R.steps.push({ n: name, ok: false, i: String((e && e.message) || e) }); }
  }
  function finish() {
    R.done = true;
    var d = document.createElement('div');
    d.id = 'smoke-out';
    d.textContent = JSON.stringify(R);
    document.body.appendChild(d);
  }
  function wait(cond, cb, tries) {
    tries = tries || 300;
    (function poll() {
      var ok = false; try { ok = cond(); } catch (e) { }
      if (ok) { cb(true); return; }
      if (--tries <= 0) { cb(false); return; }
      setTimeout(poll, 100);
    })();
  }

  setTimeout(function () {
    var OAS = window.OAS, ST = window.OAS_STATE, API = window.OAS_API;
    step('模块加载', function () {
      var miss = ['util', 'Theme', 'Env', 'Geo', 'Prop', 'Source', 'Array', 'Signal', 'Sonar', 'Plot', 'Render3D', 'Compute', 'Examples', 'UI', 'Help', 'SelfCheck'].filter(function (k) { return !OAS[k]; });
      if (miss.length) throw new Error('缺失模块: ' + miss.join(','));
      return '全部模块就绪';
    });
    step('三维渲染初始化', function () {
      var c = document.getElementById('viewport3d');
      var cv = (c.tagName === 'CANVAS') ? c : (c.querySelector('canvas') || c);
      if (!cv) throw new Error('未找到三维画布');
      return 'canvas ' + cv.width + 'x' + cv.height;
    });
    step('区域自动载入', function () {
      if (!ST || !ST.region) throw new Error('未载入区域');
      return ST.region.name + ' (' + ST.region.nx + 'x' + ST.region.ny + ', ' + ST.region.stats.valid + ' 有效格)';
    });
    step('8 个面板构建', function () {
      return ['geo', 'env', 'src', 'rx', 'model', 'calc', 'sig', 'sonar'].map(function (t) {
        var h = document.getElementById('panel-' + t);
        return t + ':' + (h && h.children.length > 2 ? 'ok' : 'EMPTY');
      }).join(' ');
    });
    step('地图画布就绪（V1.5：板块①隐藏时延迟绘制）', function () {
      var cv = document.getElementById('mapCanvas');
      if (!cv) throw new Error('地图画布缺失');
      if (window.OAS_API.stagePane() === 'map' && !cv.width) throw new Error('地图板块可见但未绘制');
      return 'canvas 元素就绪 · 当前板块 ' + window.OAS_API.stagePane() + '（单页大版面下非当前板块延迟绘制）';
    });

    /* ---------------- V1.2 新增：标题栏 / 默认暗色 / 上下分栏 / 1:1 地图 / 辅助视图 ---------------- */
    step('V1.2 默认暗色主题', function () {
      var mode = document.documentElement.getAttribute('data-theme');
      if (mode !== 'dark') throw new Error('首帧主题不是暗色：' + mode);
      var bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      if (bg !== '#0e1620') throw new Error('--bg 不是暗色板：' + bg);
      var d = document.getElementById('plot-main').getContext('2d').getImageData(3, 3, 1, 1).data;
      if (d[0] > 60) throw new Error('主图画布不是暗色：rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')');
      return 'data-theme=dark · --bg=' + bg + ' · 画布 rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')';
    });
    step('标题栏：徽标版本 + 宣传语同行同高', function () {
      var badge = document.getElementById('ver-badge');
      var txt = document.getElementById('promo-text');
          var vtxt = badge ? badge.textContent.trim() : '';
          if (vtxt !== 'V8.1') throw new Error('版本号徽标应为 V8.1：' + vtxt);
      if (!txt || txt.textContent.indexOf('老海出手必是精品') < 0 || txt.textContent.indexOf('海疆智造公众抖音号') < 0) throw new Error('宣传语缺失');
      var ts = getComputedStyle(txt);
      if (parseFloat(ts.fontSize) < 14) throw new Error('宣传语字号过小：' + ts.fontSize);
      var nums = (ts.color.match(/[0-9]+/g) || []).map(Number);
      if (nums.length < 3 || !(nums[0] >= 190 && nums[0] - nums[1] >= 40 && nums[1] > nums[2])) throw new Error('宣传语不是橙色：' + ts.color);
      var logo = document.querySelector('.brand .logo').getBoundingClientRect();
      var bar = document.getElementById('promo-bar').getBoundingClientRect();
      var logoMid = logo.top + logo.height / 2, promoMid = bar.top + bar.height / 2;
      if (Math.abs(logoMid - promoMid) > 4) throw new Error('宣传语与系统名不同高：' + Math.round(logoMid) + ' vs ' + Math.round(promoMid));
      return '徽标 ' + vtxt + ' · 系统名中线 ' + Math.round(logoMid) + 'px = 宣传语中线 ' + Math.round(promoMid) + 'px · ' + ts.fontSize + ' ' + ts.color;
    });
    step('V5.2 顶栏精简：只留方案类按钮；运行/终止/日志/帮助下移到左下角（2×2）', function () {
      ['net-status', 'calc-status', 'proj-name'].forEach(function (id) {
        if (document.getElementById(id)) throw new Error('应删除的顶栏元素仍存在：#' + id);
      });
      var rows = document.querySelectorAll('.topbar .tb-row');
      if (rows.length !== 1) throw new Error('标题栏应为单行，实际 ' + rows.length + ' 行');
      var tb = document.querySelector('.topbar').getBoundingClientRect();
      var ids = ['btn-new', 'btn-save', 'btn-load', 'btn-examples', 'theme-switch'];
      ids.forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) throw new Error('顶栏按钮缺失：#' + id);
        var r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) throw new Error('顶栏按钮不可见：#' + id);
        if (Math.abs((r.top + r.height / 2) - (tb.top + tb.height / 2)) > 8) throw new Error('按钮未与系统名同行：#' + id);
      });
      ['btn-run', 'btn-stop', 'btn-log', 'btn-help'].forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) throw new Error('左下角按钮缺失：#' + id);
        if (el.closest('.topbar')) throw new Error('#' + id + ' 应已从顶栏移除');
        if (!el.closest('.sidebar-foot')) throw new Error('#' + id + ' 应位于左侧面板底部');
      });
      var bs = Array.prototype.map.call(document.querySelectorAll('.sidebar-foot .sf-btn'), function (b) { return b.getBoundingClientRect(); });
      if (bs.length !== 4) throw new Error('左下角按钮应为 4 个，实际 ' + bs.length);
      if (Math.abs(bs[0].top - bs[1].top) > 2 || Math.abs(bs[2].top - bs[3].top) > 2 || (bs[2].top - bs[0].top) < 10)
        throw new Error('左下角按钮未排成两排两列');
      var panels = document.getElementById('panels').getBoundingClientRect();
      var foot = document.querySelector('.sidebar-foot').getBoundingClientRect();
      if (foot.top < panels.bottom - 2) throw new Error('按钮区未贴在左侧面板底部');
      return '顶栏 5 组（方案类）+ 左下 4 按钮（运行/终止/日志/帮助，两排两列）· 顶栏高 ' + Math.round(tb.height) + 'px';
    });
    step('V5.5 地图工具行合并（浮层删除）+ 运行按钮圆环进度', function () {
      // ① 世界地图：「🖐 漫游…」提示行与坐标浮层删除，W/E/S/N + 确认/清除并入工具行
      if (document.querySelector('#pane-map .pane-note')) throw new Error('「🖐 漫游…」提示行仍存在');
      if (document.querySelector('#pane-map .map-form')) throw new Error('地图坐标浮层（.map-form）仍存在');
      if (document.getElementById('map-select-mode')) throw new Error('隐藏的框选/漫游下拉仍存在');
      var head = document.querySelector('#pane-map .pane-head');
      if (!head) throw new Error('地图工具行缺失');
      ['map-lon-min', 'map-lon-max', 'map-lat-min', 'map-lat-max', 'btn-confirm-region', 'btn-map-clear']
        .forEach(function (id) {
          var el = document.getElementById(id);
          if (!el) throw new Error('地图控件缺失：#' + id);
          if (!head.contains(el)) throw new Error('#' + id + ' 未并入地图工具行');
        });
      var tops = ['map-lon-min', 'btn-confirm-region'].map(function (id) {
        return document.getElementById(id).getBoundingClientRect().top;
      });
      if (Math.abs(tops[0] - tops[1]) > 3) throw new Error('经纬度输入与确认按钮不在同一行');
      // ② 横向进度条删除，运行按钮内嵌 SVG 圆环
      if (document.getElementById('progress-bar') || document.getElementById('progress-text'))
        throw new Error('旧横向进度条仍存在');
      var ring = document.getElementById('run-ring'), arc = document.getElementById('rr-arc');
      if (!ring || !arc || !document.getElementById('rr-txt') || !document.getElementById('run-lab'))
        throw new Error('运行按钮缺少圆环进度标识');
      if (!ring.querySelector('circle')) throw new Error('圆环内无 SVG circle');
      return '地图工具行单行（高 ' + Math.round(head.getBoundingClientRect().height) + 'px，浮层 0 残留）· 运行按钮内嵌 SVG 圆环进度';
    });
    step('V5.6 投影固定透视 + 海底图/网格可选 + 删方案对比 + 删坐标约定行 + 新建挽留', function () {
      // ① 投影下拉与正交投影彻底删除
      if (document.getElementById('sel-projection')) throw new Error('投影下拉仍存在');
      // ② 海底图开关（两个板块各一个），与「网格」并列且相互独立
      ['btn-terrain-3d', 'btn-terrain-core', 'btn-grid-3d', 'btn-grid-core'].forEach(function (id) {
        if (!document.getElementById(id)) throw new Error('海底图/网格开关缺失：#' + id);
      });
      var tBtn = document.getElementById('btn-terrain-3d');
      if (!tBtn.classList.contains('on')) throw new Error('海底图默认应为开启（.on）');
      // ③ 方案对比按钮与 API 全部删除
      if (document.getElementById('btn-compare')) throw new Error('「方案对比」按钮仍存在');
      if (typeof window.OAS_API.compare === 'function') throw new Error('API.compare 仍导出');
      var st = window.OAS_API.state();
      if ('compareMode' in st.view) throw new Error('view.compareMode 残留');
      // ④ 三维画面内「坐标约定」标注行删除
      var tags = document.querySelectorAll('#viewport3d .r3d-axis-tag, #viewportCore .r3d-axis-tag');
      for (var i = 0; i < tags.length; i++) {
        if (tags[i].textContent.indexOf('坐标约定') >= 0) throw new Error('「坐标约定」标注行仍存在');
        if (tags[i].textContent.indexOf('投影') >= 0) throw new Error('投影说明标注仍存在');
      }
      // ⑤ 新建挽留：点「新建」弹确认框（不直接清空）
      document.getElementById('btn-new').click();
      var mask = document.getElementById('modal-mask');
      var shown = mask && mask.classList.contains('show');
      var bodyTxt = shown ? document.getElementById('modal-body').textContent : '';
      var hasBtns = !!(document.getElementById('np-save') && document.getElementById('np-discard') && document.getElementById('np-cancel'));
      document.getElementById('np-cancel').click();   // 取消，不动当前方案
      if (!shown || !hasBtns || bodyTxt.indexOf('新建') < 0) throw new Error('新建未弹挽留确认框');
      if (window.OAS_API.state() !== st) throw new Error('取消挽留后状态不应改变');
      return '投影无下拉（固定透视）· 海底图/网格 4 开关齐备 · 方案对比 0 残留 · 坐标约定行已删 · 新建有挽留弹窗';
    });
    step('V5.1 声场分析复用三维地形工具条 + 画面内鼠标提示清零', function () {
      var cams = Array.prototype.map.call(document.querySelectorAll('#pane-core [data-cam]'), function (b) { return b.dataset.cam; });
      if (cams.join('|') !== 'top|front|side|reset') throw new Error('声场分析视角按钮应为 俯视/正视/侧视/复位：' + cams.join('|'));
      ['btn-core-measure', 'btn-core-measure-clear', 'btn-core-snapshot'].forEach(function (id) {
        if (!document.getElementById(id)) throw new Error('声场分析工具按钮缺失：#' + id);
      });
      var tools = Array.prototype.map.call(document.querySelectorAll('#pane-core [data-core]'), function (b) { return b.dataset.core; });
      if (tools.join('|') !== 'orbit|select|pan') throw new Error('声场分析残留工具按钮异常（测距应移入右侧工具条）：' + tools.join('|'));
      var t3 = Array.prototype.map.call(document.querySelectorAll('#pane-3d [data-cam]'), function (b) { return b.dataset.cam; });
      if (t3.join('|') !== 'top|front|side|reset') throw new Error('三维地形视角按钮异常：' + t3.join('|'));
      var tips = document.querySelectorAll('#viewport3d .r3d-tip, #viewportCore .r3d-tip');
      if (tips.length) throw new Error('三维画面内仍有鼠标操作常驻提示：' + tips.length + ' 处');
      return '声场分析 7 按钮与三维地形同款同位 · 两三维画面鼠标提示已移入帮助文档';
    });
    step('V5.2 切面控制条并入工具行 + 删除 90° 粗调 + 海底网格开关', function () {
      var head = document.querySelector('#pane-core .pane-head');
      var bar = document.getElementById('slice-ctrl');
      if (!head || !bar) throw new Error('切面控制条或工具行缺失');
      if (!head.contains(bar)) throw new Error('切面控制条应与 旋转/选择/平移 同一行（现仍在独立横条）');
      if (document.querySelector('#pane-core .pane-sub')) throw new Error('旧的独立切面横条仍存在');
      // 90° 粗调按钮必须删除
      var rotBtns = Array.prototype.slice.call(document.querySelectorAll('#slice-ctrl [data-rot]'));
      var deg90 = rotBtns.filter(function (b) { return Math.abs(parseFloat(b.dataset.rot)) >= 90; });
      if (deg90.length) throw new Error('逆时针 / 顺时针 90° 按钮应已删除：' + deg90.length + ' 个');
      // 关键控件仍在：模式 / 声源 / 方位 / 平移 / 垂直水平
      ['[data-fm="single"]', '[data-fm="multi"]', '#sc-az-sel', '#sc-onsrc', '[data-slicetype="vertical"]', '[data-slicetype="horizontal"]'].forEach(function (sel) {
        if (!document.querySelector('#slice-ctrl ' + sel)) throw new Error('切面控件缺失：' + sel);
      });
      // 海底精细网格开关（两个板块各一个）
      ['btn-grid-3d', 'btn-grid-core'].forEach(function (id) {
        if (!document.getElementById(id)) throw new Error('海底网格开关缺失：#' + id);
      });
      // 计算模式下拉 / 运行终止按钮已从仿真参数设置中清除
      var calcTxt = document.getElementById('panel-calc').textContent;
      if (/场级快速|快速计算|计算模式/.test(calcTxt)) throw new Error('仿真参数设置中仍有「计算模式 / 场级快速计算」残留');
      var leftover = Array.prototype.filter.call(document.querySelectorAll('#panel-calc button'), function (b) {
        return /运行仿真|终止计算/.test(b.textContent);
      });
      if (leftover.length) throw new Error('仿真参数设置中仍有运行 / 终止按钮：' + leftover.length + ' 个');
      var headRect = head.getBoundingClientRect();
      return '切面控制条并入工具行（头高 ' + Math.round(headRect.height) + 'px）· 90° 粗调已删 · 网格开关 2 处 · 计算模式已移除';
    });
    function visibleKeys() {
      return ['map', 'terrain', 'core', 'ocean', 'kb'].filter(function (k) {
        var p = document.getElementById(k === 'terrain' ? 'pane-3d' : 'pane-' + k);
        return p && getComputedStyle(p).display !== 'none';
      });
    }
    step('V2.1 板块与面板命名（去序号 + 新名称）', function () {
      var names = Array.prototype.map.call(document.querySelectorAll('#stage-tabs .st-name'), function (el) { return el.textContent.trim(); });
      var want = ['世界地图（选定仿真区域）', '三维地形（选择发射接收）', '声场分析（声场切面声线轨迹）', '海洋环境（查看全球海洋环境）', '基础知识（海洋声传播原理）'];
      if (names.join('|') !== want.join('|')) throw new Error('板块名称错误：' + names.join(' | '));
      if (document.querySelector('#stage-tabs .stab i')) throw new Error('板块名前仍有数字序号');
      var tabs = Array.prototype.map.call(document.querySelectorAll('#tabbar [data-tab]'), function (b) { return b.textContent.replace(/\s+/g, ''); });
      var want2 = ['海区参数设置', '环境参数设置', '声源单元设置', '接收单元设置', '传播模型设置', '仿真参数设置', '信号处理设置', '评估参数设置'];
      if (tabs.join('|') !== want2.join('|')) throw new Error('左栏面板名称错误：' + tabs.join(' | '));
      return '板块：' + names.join(' / ') + '；左栏 8 面板名称已更新';
    });
    step('V1.5 单页大版面：默认只显示一个板块（V3.1 默认世界地图）', function () {
      var tabs = document.querySelectorAll('#stage-tabs .stab');
      if (tabs.length !== 5) throw new Error('切换按钮应为 5 个：' + tabs.length);
      if (window.OAS_API.stagePane() !== 'map') throw new Error('V3.1 默认板块应为世界地图：' + window.OAS_API.stagePane());
      var vis = visibleKeys();
      if (vis.join() !== 'map') throw new Error('默认可见板块异常：' + vis.join(','));
      var p = document.getElementById('pane-map').getBoundingClientRect();
      var stage = document.getElementById('stage').getBoundingClientRect();
      if (p.width < stage.width - 4) throw new Error('板块未占满中央版面：' + Math.round(p.width) + ' vs ' + Math.round(stage.width));
      if (!document.querySelector('#viewport3d canvas') || !document.querySelector('#viewportCore canvas')) throw new Error('两个三维画布缺失');
      var tabRect = document.getElementById('stage-tabs').getBoundingClientRect();
      if (!window.OAS.Ocean) throw new Error('V5.0 海洋环境模块未挂载（OAS.Ocean 缺失）');
      if (!document.getElementById('oceanCanvas')) throw new Error('海洋环境画布缺失');
      return '五按钮切换（V8.0 新增基础知识板块）· V5.0 新增海洋环境板块 · 声场分析板块独占 ' + Math.round(p.width) + '×' + Math.round(p.height) +
        '（版面 ' + Math.round(stage.width) + '×' + Math.round(stage.height) + ' · 切换条高 ' + Math.round(tabRect.height) + 'px）';
    });
    step('V5.3 海洋板块：展示方式精简为 map/vec + 三维/剖面控件零残留', function () {
      var sel = document.getElementById('sel-oc-mode');
      if (!sel) throw new Error('sel-oc-mode 缺失');
      var opts = Array.prototype.map.call(sel.options, function (o) { return o.value; });
      if (opts.join(',') !== 'map,vec') throw new Error('展示方式应为 map/vec：' + opts.join(','));
      ['sel-oc-depth', 'sel-oc-section', 'sel-oc-iso', 'btn-oc-reset', 'ocean-3d'].forEach(function (id) {
        if (document.getElementById(id)) throw new Error('三维/剖面控件未移除：' + id);
      });
      if (!('view' in window.OAS.Ocean.state)) throw new Error('Ocean.state.view 缺失（缩放视图窗口）');
      undefined
      return '方式=' + opts.join('/') + ' · 旧三维/剖面控件 0 残留 · state.view 视图窗口就绪';
    });
    step('V3.2 面板零说明贴纸：说明文字全部改为悬停提示', function () {
      var blocks = document.querySelectorAll('.panel .hint');
      if (blocks.length) throw new Error('仍有常驻说明块 ' + blocks.length + ' 个：' + blocks[0].textContent.slice(0, 30));
      var tipped = document.querySelectorAll('.panel h3[data-tip], .panel h4[data-tip]');
      if (tipped.length < 8) throw new Error('带悬浮提示的标题过少：' + tipped.length);
      var dot = document.querySelector('#panel-geo h3 .tip-dot');
      if (!dot) throw new Error('海区参数标题缺少 ⓘ 角标');
      return '常驻说明块 0 个 · 带提示标题 ' + tipped.length + ' 个 · ⓘ 角标正常';
    });
    step('V3.2 默认海域与默认布放（东沙 · 西 1/3 声源 · 东 1/3 接收）', function () {
      var S = window.OAS_STATE;
      if (S.regionSampleKey !== 'dongsha_area') throw new Error('默认海域应为东沙群岛附近陆坡：' + S.regionSampleKey);
      var r = S.region, w = r.lonMax - r.lonMin, latC = (r.latMin + r.latMax) / 2;
      var s = S.sources[0], rc = S.receivers[0];
      var lonW = r.lonMin + w / 3, lonE = r.lonMin + w * 2 / 3;
      if (Math.abs(s.lon - lonW) > 0.01) throw new Error('声源应在区域偏西 1/3：' + s.lon + ' vs ' + lonW);
      if (Math.abs(rc.lon - lonE) > 0.01) throw new Error('接收应在区域偏东 1/3：' + rc.lon + ' vs ' + lonE);
      if (Math.abs(s.lat - latC) > 0.01 || Math.abs(rc.lat - latC) > 0.01) throw new Error('声源/接收纬度应居中');
      if (s.name.indexOf('常规潜艇') < 0) throw new Error('默认声源应为常规潜艇：' + s.name);
      if (rc.name.indexOf('单点') < 0) throw new Error('默认接收应为单点监测：' + rc.name);
      var inR = function (p) { return p.lon >= r.lonMin && p.lon <= r.lonMax && p.lat >= r.latMin && p.lat <= r.latMax; };
      if (!inR(s) || !inR(rc)) throw new Error('默认点位不在区域内');
      return '海域 东沙群岛附近陆坡 · 声源 ' + s.lon + '°E/' + s.depth + ' m · 接收 ' + rc.lon + '°E/' + rc.depth + ' m';
    });
    step('V1.4 地图缩放与平移', function () {
      var b0 = API.mapBBox();
      API.mapZoomAt(0.5, (b0[0] + b0[2]) / 2, (b0[1] + b0[3]) / 2);
      var b1 = API.mapBBox();
      if (!((b1[2] - b1[0]) < (b0[2] - b0[0]) * 0.6)) throw new Error('缩放未生效：' + (b0[2] - b0[0]).toFixed(2) + '→' + (b1[2] - b1[0]).toFixed(2));
      API.setMapBBox([b1[0] + 0.3, b1[1], b1[2] + 0.3, b1[3]]);
      var b2 = API.mapBBox();
      if (Math.abs(b2[0] - b1[0] - 0.3) > 1e-6) throw new Error('平移未生效');
      API.fitMapToRegion();
      return (b0[2] - b0[0]).toFixed(2) + '° → ' + (b1[2] - b1[0]).toFixed(2) + '° · 平移 +0.3° 生效';
    });
    step('V1.4 地图板块内确认仿真区域', function () {
      var old = ST.region;
      ST.selection = { type: 'rect', rect: [old.lonMin + 0.1, old.latMin + 0.1, old.lonMax - 0.1, old.latMax - 0.1], poly: null };
      API.confirmRegion();
      var r = ST.region;
      if (Math.abs(r.lonMin - (old.lonMin + 0.1)) > 1e-6) throw new Error('确认区域未生效：' + r.lonMin);
      if (r.lonMin >= r.lonMax || r.latMin >= r.latMax) throw new Error('区域非法');
      return '区域 ' + old.lonMin.toFixed(2) + '~' + old.lonMax.toFixed(2) + '°E → ' + r.lonMin.toFixed(2) + '~' + r.lonMax.toFixed(2) + '°E（红框即区域）';
    });
    step('V4.0 换区后声源/接收自动重布放（西 1/3 · 东 1/3，不再挤角点）', function () {
      var r = ST.region, w = r.lonMax - r.lonMin, latC = (r.latMin + r.latMax) / 2;
      var s = ST.sources[0], rc = ST.receivers[0];
      var lonW = r.lonMin + w / 3, lonE = r.lonMin + w * 2 / 3;
      if (Math.abs(s.lon - lonW) > 0.01) throw new Error('换区后声源应在新区偏西 1/3：' + s.lon.toFixed(4) + ' vs ' + lonW.toFixed(4));
      if (Math.abs(rc.lon - lonE) > 0.01) throw new Error('换区后接收应在新区偏东 1/3：' + rc.lon.toFixed(4) + ' vs ' + lonE.toFixed(4));
      if (Math.abs(s.lat - latC) > 0.02 || Math.abs(rc.lat - latC) > 0.02) throw new Error('换区后纬度未居中：' + s.lat.toFixed(3) + '/' + rc.lat.toFixed(3));
      return '新区域 ' + r.lonMin.toFixed(2) + '~' + r.lonMax.toFixed(2) + '°E → 声源 ' + s.lon.toFixed(4) + '°E（西1/3）· 接收 ' + rc.lon.toFixed(4) + '°E（东1/3）';
    });
    step('V1.4 点位越界自动收回区域内', function () {
      var r = ST.region;
      var c = API.clampLL(r.lonMin - 5, r.latMin - 5);
      if (c.lon < r.lonMin - 1e-6 || c.lat < r.latMin - 1e-6) throw new Error('clampLL 未夹紧：' + c.lon + ',' + c.lat);
      var s = ST.sources[0], lon0 = s.lon, lat0 = s.lat;
      s.lon = r.lonMax + 2; s.lat = r.latMax + 2;
      API.clampMarkers();
      if (s.lon > r.lonMax + 1e-6 || s.lat > r.latMax + 1e-6) throw new Error('声源未收回区域内');
      s.lon = lon0; s.lat = lat0;
      API.clampMarkers();
      return 'clampLL 角外点 → (' + c.lon.toFixed(3) + ',' + c.lat.toFixed(3) + ') · 越界声源已收回区域边界';
    });
    step('V1.4 三维地形四视角 + 核心三工具', function () {
      var cams = document.querySelectorAll('#pane-3d [data-cam]');
      if (cams.length < 4) throw new Error('三维地形视角按钮不足 4 个：' + cams.length);
      ['top', 'front', 'side', 'reset'].forEach(function (m) { API.setCam('terrain', m); });
      var tools = document.querySelectorAll('#pane-core [data-core]');
      if (tools.length < 3) throw new Error('核心工具按钮不足 3 个：' + tools.length);
      ['orbit', 'select', 'pan'].forEach(function (t) { API.setCoreTool(t); });
      if (API.coreDebug().clickMode !== 'span') throw new Error('核心工具切换未生效：' + API.coreDebug().clickMode);
      API.setCoreTool('orbit');
      return '俯/正/侧/复位 · 旋转/选择/平移 均生效';
    });
    step('V1.2 视口满宽 + 绘图区同宽居下（高 ≈ 2:1）', function () {
      var stage = document.getElementById('stage').getBoundingClientRect();
      var plot = document.getElementById('plot-panel').getBoundingClientRect();
      var mc = document.getElementById('main-col').getBoundingClientRect();
      if (Math.abs(stage.width - mc.width) > 2) throw new Error('视口未占满主列宽：' + Math.round(stage.width) + ' vs ' + Math.round(mc.width));
      if (Math.abs(plot.width - stage.width) > 2) throw new Error('绘图区与视口不同宽：' + Math.round(plot.width) + ' vs ' + Math.round(stage.width));
      if (plot.top < stage.bottom - 8) throw new Error('绘图区不在视口下方');
      var ratio = stage.height / plot.height;
      if (ratio < 2.2 || ratio > 3.2) throw new Error('上下高度比 ' + ratio.toFixed(2) + '（期望 0.72:0.28 ≈ 2.57）');
      return '版面 ' + Math.round(stage.width) + '×' + Math.round(stage.height) +
        ' · 绘图 ' + Math.round(plot.width) + '×' + Math.round(plot.height) + '（高比 ' + ratio.toFixed(2) + '）';
    });
    step('V1.2 世界地图为 1:1 等经纬度投影', function () {
      var cv = document.createElement('canvas');
      cv.style.cssText = 'position:absolute;left:-9999px;width:900px;height:260px';
      document.body.appendChild(cv);
      var info = OAS.Plot.map(cv, { bbox: [-180, -48, 180, 48], level: 'coarse', samples: [], sources: [], receivers: [] });
      var dLon = info.X(info.bbox[0] + 10) - info.X(info.bbox[0]);
      var dLat = info.Y(info.bbox[1]) - info.Y(info.bbox[1] + 10);
      var err = Math.abs(Math.abs(dLon / dLat) - 1);
      document.body.removeChild(cv);
      if (err > 0.02) throw new Error('1° 经差 ' + dLon.toFixed(2) + 'px vs 1° 纬差 ' + dLat.toFixed(2) + 'px（非 1:1）');
      return '1°经差 ' + dLon.toFixed(2) + 'px = 1°纬差 ' + dLat.toFixed(2) + 'px · 视窗 ' +
        (info.bbox[2] - info.bbox[0]).toFixed(1) + '°×' + (info.bbox[3] - info.bbox[1]).toFixed(1) + '°';
    });
    step('V1.2 辅助视图默认隐藏', function () {
      var a = document.getElementById('aux-a'), b = document.getElementById('aux-b');
      if (getComputedStyle(a).display !== 'none') throw new Error('辅助视图 A 默认可见');
      if (getComputedStyle(b).display !== 'none') throw new Error('辅助视图 B 默认可见');
      return 'A / B 均隐藏（display:none）';
    });
    step('V1.2 辅助视图按钮弹出 / 关闭', function () {
      var a = document.getElementById('aux-a');
      document.getElementById('btn-aux-a').click();
      if (getComputedStyle(a).display === 'none') throw new Error('点击后 A 未弹出');
      OAS_API.redrawPlots();
      var cv = document.getElementById('plot-a');
      if (cv.clientWidth < 200 || cv.clientHeight < 120) throw new Error('A 画布尺寸异常 ' + cv.clientWidth + '×' + cv.clientHeight);
      var d = cv.getContext('2d').getImageData(3, 3, 1, 1).data;
      if (d[3] === 0) throw new Error('A 画布未绘制');
      document.getElementById('btn-aux-b').click();
      if (getComputedStyle(document.getElementById('aux-b')).display === 'none') throw new Error('点击后 B 未弹出');
      OAS_API.redrawPlots();
      document.getElementById('aux-a-close').click();
      if (getComputedStyle(a).display !== 'none') throw new Error('关闭按钮无效');
      document.getElementById('aux-b-close').click();
      return 'A 画布 ' + cv.clientWidth + '×' + cv.clientHeight + '，可弹出/可关闭';
    });
    step('V1.2 上下分隔条拖拽与双击复位', function () {
      var sp = document.getElementById('hsplitter');
      var stage = document.getElementById('stage');
      var h0 = stage.getBoundingClientRect().height;
      var r = sp.getBoundingClientRect(), x = r.left + 300;
      function fire(type, y, target) {
        var ev = document.createEvent('MouseEvents');
        ev.initMouseEvent(type, true, true, window, 0, x, y, x, y, false, false, false, false, 0, null);
        target.dispatchEvent(ev);
      }
      fire('mousedown', r.top + 3, sp);
      fire('mousemove', r.top - 90, window);
      fire('mouseup', r.top - 90, window);
      var h1 = stage.getBoundingClientRect().height;
      if (h1 > h0 - 40) throw new Error('拖拽后视口未变矮：' + Math.round(h0) + '→' + Math.round(h1));
      sp.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      var h2 = stage.getBoundingClientRect().height;
      if (Math.abs(h2 - h0) > 16) throw new Error('双击未复位：' + Math.round(h2) + ' vs ' + Math.round(h0));
      return Math.round(h0) + 'px → ' + Math.round(h1) + 'px → ' + Math.round(h2) + 'px';
    });
    step('V1.2 绘图刻度稀疏且不压盖', function () {
      var cv = document.createElement('canvas');
      cv.style.cssText = 'position:absolute;left:-9999px;width:1200px;height:240px';
      document.body.appendChild(cv);
      var data = new Float32Array(80 * 40);
      for (var j = 0; j < 40; j++) for (var i = 0; i < 80; i++) data[j * 80 + i] = 40 + 80 * (i / 79);
      var meta = OAS.Plot.heatmap(cv, {
        data: data, nx: 80, ny: 40, xMin: 0, xMax: 40, yMin: 0, yMax: 2000, yAxisDown: true,
        zMin: 40, zMax: 120, cmap: 'jet', title: '刻度密度校验', xLabel: '距离 (km)',
        yLabel: '深度 (m)', cbLabel: 'TL (dB)', fmtY: function (v) { return String(Math.round(v)); }
      });
      var w = cv.clientWidth || 1200, h = cv.clientHeight || 240;
      if (meta.box.x < 44) throw new Error('左边距过小，Y 轴刻度会被裁切：' + Math.round(meta.box.x));
      if (meta.box.y < 22) throw new Error('上边距过小，标题会压住坐标框：' + Math.round(meta.box.y));
      if (meta.box.x + meta.box.w > w - 70) throw new Error('右边距不足，色标文字会溢出');
      if (meta.ticks.x.list.length > 9 || meta.ticks.x.list.length < 2) throw new Error('X 刻度数异常：' + meta.ticks.x.list.length);
      if (meta.ticks.y.list.length > 7) throw new Error('Y 刻度过密：' + meta.ticks.y.list.length);
      var gx = (meta.ticks.x.list[1] - meta.ticks.x.list[0]) / (meta.xMax - meta.xMin) * meta.box.w;
      var gy = (meta.ticks.y.list[1] - meta.ticks.y.list[0]) / (meta.yMax - meta.yMin) * meta.box.h;
      document.body.removeChild(cv);
      if (gx < 70) throw new Error('X 刻度间距仅 ' + gx.toFixed(0) + 'px，文字会重叠');
      if (gy < 30) throw new Error('Y 刻度间距仅 ' + gy.toFixed(0) + 'px，文字会重叠');
      return '边距 ' + Math.round(meta.box.x) + '/' + Math.round(meta.box.y) + ' · X ' + meta.ticks.x.list.length +
        ' 刻度（间距 ' + gx.toFixed(0) + 'px）· Y ' + meta.ticks.y.list.length + ' 刻度（间距 ' + gy.toFixed(0) + 'px）';
    });
    step('V1.5 工具条不横向溢出', function () {
      var tb = document.querySelector('.topbar');
      if (tb.scrollWidth > tb.clientWidth + 2) throw new Error('标题栏溢出 ' + tb.scrollWidth + '>' + tb.clientWidth);
      var over = ['pane-map', 'pane-3d', 'pane-core'].filter(function (id) {
        var h = document.getElementById(id).querySelector('.pane-head');
        return h && h.clientWidth > 0 && h.scrollWidth > h.clientWidth + 2;
      });
      if (over.length) throw new Error('板块工具条溢出：' + over.join(','));
      var ph = document.getElementById('plot-tabs');
      if (ph.scrollWidth > ph.clientWidth + 2) throw new Error('绘图标签条溢出 ' + ph.scrollWidth + '>' + ph.clientWidth);
      return '标题栏 ' + tb.clientWidth + 'px · 板块工具条（可见板块实测）· 绘图条 ' + ph.clientWidth + 'px 均无溢出';
    });
    step('V1.2 主题切到亮色再切回暗色', function () {
      document.querySelector('#theme-switch button[data-theme="light"]').click();
      var lbg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      if (lbg !== '#f4f7fa') throw new Error('未切到亮色：' + lbg);
      var d1 = document.getElementById('plot-main').getContext('2d').getImageData(3, 3, 1, 1).data;
      if (d1[0] < 150) throw new Error('亮色下画布未重绘：rgb(' + d1[0] + ',' + d1[1] + ',' + d1[2] + ')');
      document.querySelector('#theme-switch button[data-theme="dark"]').click();
      var dbg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      if (dbg !== '#0e1620') throw new Error('未切回暗色：' + dbg);
      return '亮色 ' + lbg + ' → 暗色 ' + dbg;
    });
    step('载入标准算例', function () {
      OAS.Examples.apply('submarine_shadow', ST);
      ST.cfg.env = ST.env;
      var r = ST.region, s = ST.selection;
      if (!s.rect || Math.abs(s.rect[0] - r.lonMin) > 1e-6 || Math.abs(s.rect[2] - r.lonMax) > 1e-6) throw new Error('地图圈选框未跟随算例海域');
      return ST.project.name + ' / ' + ST.region.name + '（圈选框已跟随）';
    });
    step('场级计算（低精度·V1.3 双声源）', function () {
      OAS.Prop.applyResolution(ST.cfg, 'low');
      ST.cfg.nAzimuth = 4; ST.cfg.nAngles = 120; ST.cfg.maxRange = 60000;
      // V1.3：加入第二个启用声源，验证「每个启用声源逐源计算全场」
      var s1 = ST.sources[0];
      ST.sources.push(OAS.Source.create('nuclear_sub', {
        lon: s1.lon + 0.22, lat: s1.lat + 0.14, depth: 80, sl: 150
      }));
      API.run();
      return 'started（2 个启用声源）';
    });
    wait(function () { return !!(window.OAS_STATE.field && window.OAS_STATE.field.tl && window.OAS_STATE.field.tl.length); }, function (ok) {
      step('场级计算结果', function () {
        if (!ok) throw new Error('超时未完成');
        var f = window.OAS_STATE.field;
        var mn = Infinity, mx = -Infinity, bad = 0;
        for (var a = 0; a < f.tl.length; a++) for (var i = 0; i < f.tl[a].length; i++) {
          var v = f.tl[a][i];
          if (!isFinite(v)) bad++; else { mn = Math.min(mn, v); mx = Math.max(mx, v); }
        }
        if (bad) throw new Error('无效值 ' + bad);
        return 'TL ' + mn.toFixed(1) + '~' + mx.toFixed(1) + ' dB, ' + f.tl.length + ' 方位';
      });
      step('V1.3 逐源声场列表 fieldList', function () {
        var es = window.OAS_STATE.fieldList || [];
        if (es.length !== 2) throw new Error('fieldList 应含 2 个声源场，实际 ' + es.length);
        if (!es[0].field.tl || !es[1].field.tl) throw new Error('场数据缺失');
        return 'fieldList=' + es.length + '（' + es[0].src.name + ' + ' + es[1].src.name + '）';
      });
      step('V4.0 物理量级：近源无「巨大衰减矩形」（射线管按厚度比例分配能量）', function () {
        var e = API.fieldEntries()[0], f = e.field, src = e.src;
        var bad = [], vals = [];
        function med(arr) {
          var a = arr.filter(function (x) { return isFinite(x) && x < 159; }).sort(function (x, y) { return x - y; });
          return a.length ? a[Math.floor(a.length / 2)] : NaN;
        }
        [500, 2000, 5000].forEach(function (r) {
          if (r > f.ranges[f.ranges.length - 1]) return;
          var row = [], dv = [];
          for (var a = 0; a < f.azimuths.length; a++) {
            var v0 = OAS.Sonar.tlFromField(f, f.azimuths[a], r, src.depth);
            row.push(v0);
            [src.depth - 150, src.depth + 150].forEach(function (z) {
              if (z < 5) return;
              var v = OAS.Sonar.tlFromField(f, f.azimuths[a], r, z);
              if (isFinite(v) && isFinite(v0)) dv.push(v - v0);
            });
          }
          var m = med(row);
          vals.push(r + 'm:' + (isFinite(m) ? m.toFixed(1) : '影区'));
          // 断言只针对近源（≤2 km）——原缺陷表现为近源整片被摊薄十余 dB；
          // 远处单方位被地形遮蔽出影区属真实物理，不作为回归判据
          if (r <= 2000) {
            if (!isFinite(m)) throw new Error('r=' + r + ' 全方位近源无效');
            if (m > 75) bad.push('r=' + r + ' 中位 TL=' + m.toFixed(1) + ' dB（近源衰减异常）');
            if (m < 10) bad.push('r=' + r + ' 中位 TL=' + m.toFixed(1) + ' dB（低于 10log₁₀r 物理下限）');
            var md = med(dv);
            if (isFinite(md) && md > 15) bad.push('r=' + r + ' 上下 ±150 m 中位高出声源深度 ' + md.toFixed(1) + ' dB（摊薄带回归）');
          }
        });
        if (bad.length) throw new Error(bad.join('; '));
        if (vals.length < 2) throw new Error('近源采样点过少（maxRange 配置异常）');
        return '声源深度 TL 中位（跨方位）：' + vals.join(' · ') + ' dB · 上下 ±150 m 差 <15 dB';
      });
      step('V4.0 声场显示量 TL/SPL 切换 + 核心颜色条含义标注', function () {
        API.setPlotMode('slice');
        ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0; ST.view.sliceType = 'vertical'; ST.view.sliceOff = 0;
        ST.view.fieldQty = 'spl';
        API.redrawPlots(); API.redraw3D();
        var box = document.getElementById('core-cbar');
        if (!box || getComputedStyle(box).display === 'none') throw new Error('核心颜色条未显示');
        var title = (document.getElementById('cc-title') || {}).textContent || '';
        if (title.indexOf('SPL') < 0 || title.indexOf('声压级') < 0) throw new Error('SPL 模式颜色条标题错误：' + title);
        var mx = (document.getElementById('cc-max') || {}).textContent || '';
        if (!/^[0-9]+$/.test(mx.trim())) throw new Error('颜色条上限数值缺失：' + mx);
        // V4.1：SPL 色带上限锚定声源级 SL（TL=0，1 m 参考）—— 与声源设置闭环
        var slNow = (API.fieldEntries()[0] || {}).src ? API.fieldEntries()[0].src.sl : null;
        if (slNow !== null && Math.abs(parseFloat(mx) - slNow) > 0.5)
          throw new Error('SPL 色带上限应等于声源级 SL=' + slNow + '：' + mx);
        var pm = API.plotMeta();
        if (!pm || pm.valueLabel !== 'SPL') throw new Error('2D 读数未标注 SPL：' + (pm && pm.valueLabel));
        ST.view.fieldQty = 'tl';
        API.redrawPlots(); API.redraw3D();
        var title2 = (document.getElementById('cc-title') || {}).textContent || '';
        if (title2.indexOf('TL') < 0 || title2.indexOf('传播损失') < 0) throw new Error('TL 模式颜色条标题错误：' + title2);
        var pm2 = API.plotMeta();
        if (!pm2 || pm2.valueLabel !== 'TL') throw new Error('2D 读数未标注 TL：' + (pm2 && pm2.valueLabel));
        return '颜色条「' + title + '」⇄「' + title2 + '」· 2D 读数标签同步切换';
      });
      step('V5.3 核心色带方向：顶端 = 最大值色（与场渲染 colorAt 映射一致）', function () {
        var bar = document.getElementById('cc-bar');
        if (!bar) throw new Error('cc-bar 缺失');
        var bg = getComputedStyle(bar).backgroundImage;
        // 注意：make-smoke 生成 smoke.html 时会吞掉源码中的反斜杠，此处禁止用 \d \s 等正则转义
        var cols = bg.split('rgb(').slice(1).map(function (s) {
          return ('rgb(' + s.split(')')[0] + ')').split(' ').join('');
        });
        if (cols.length < 2) throw new Error('色带渐变解析失败：' + bg.slice(0, 60));
        var cmap = ST.view.cmap;
        var c0 = OAS.Plot.rgb(OAS.Plot.colorAt(cmap, 0));
        var c1 = OAS.Plot.rgb(OAS.Plot.colorAt(cmap, 1));
        if (cols[0] !== c1) throw new Error('色带顶端应为最大值色 ' + c1 + '：' + cols[0]);
        if (cols[cols.length - 1] !== c0) throw new Error('色带底端应为最小值色 ' + c0 + '：' + cols[cols.length - 1]);
        return '顶端=' + cols[0] + '（cc-max=' + (document.getElementById('cc-max') || {}).textContent + '）· 底端=' + cols[cols.length - 1];
      });
      step('V4.0 声线轨迹叠加开关（板块③ 工具条）', function () {
        var btn = document.getElementById('btn-core-rays');
        if (!btn) throw new Error('声线叠加按钮缺失');
        var v0 = !!ST.view.showRays;
        btn.click();
        if (!!ST.view.showRays === v0) throw new Error('点击后 showRays 未翻转');
        if (btn.classList.contains('on') !== !!ST.view.showRays) throw new Error('按钮 on 态与 showRays 不同步');
        var info = API.sliceRaysInfo();
        if (!info || !info.nRays) throw new Error('开启叠加后切面无声线');
        btn.click();
        if (!!ST.view.showRays !== v0) throw new Error('再次点击未恢复（showRays 应回到 ' + v0 + '）');
        return '开关两态翻转正常 · 开启时声线 ' + info.nRays + ' 条（随切面方位同步）';
      });
      step('V4.0 三维切面下缘贴地形（条带网格 + 海底沿程深度）', function () {
        var mi = API.coreSliceInfo();
        if (!mi) throw new Error('切面网格信息缺失（未运行仿真？）');
        if (mi.nSeg !== 128) throw new Error('条带网格列数异常：' + mi.nSeg);
        if (!(mi.zbMax > 10)) throw new Error('海底深度上限异常：' + mi.zbMax);
        // 中点海底深度须与地形数据库一致（±60 m）
        var g = API.sliceGeom(), rMid = (mi.rMin + mi.rMax) / 2;
        var azr = g.azDeg * Math.PI / 180;
        var kx = 111320 * Math.cos(g.anchor.lat * Math.PI / 180);
        var lon = g.anchor.lon + Math.sin(azr) * rMid / kx, lat = g.anchor.lat + Math.cos(azr) * rMid / 110540;
        var bed = OAS.Geo.depthAt(ST.region, lon, lat);
        if (isFinite(bed) && Math.abs(bed - mi.zbMid) > 60) throw new Error('中点海底 ' + mi.zbMid.toFixed(0) + ' m ≠ 地形 ' + bed.toFixed(0) + ' m');
        var vary = mi.zbMax - mi.zbMin;
        return '128 段条带 · 海底 ' + mi.zbMin.toFixed(0) + '~' + mi.zbMax.toFixed(0) + ' m（起伏 ' + vary.toFixed(0) + ' m）· 中点 ' + mi.zbMid.toFixed(0) + ' m 与地形库吻合';
      });
      step('V4.1 模型对比入口（板块③ 工具条「模型对比」按钮）', function () {
        var btn = document.getElementById('btn-cmp-models');
        if (!btn) throw new Error('模型对比按钮缺失');
        if (typeof API.compareModels !== 'function') throw new Error('API.compareModels 未导出');
        return '按钮与 API 就绪（四模型 TL(r) 同图 + 选型指引弹窗）';
      });
      step('V4.1 混合信道时延正确（nm/pe/ffp 信号级 = 本征声线几何时延）', function () {
        // 内核级验证：等声速 3500 m 平底、20 km / 100 m 接收 —— 首达时延应 ≈ 13.33 s
        var O = window.OAS, cfg = {
          model: 'nm', freq: 300, srcDepth: 50, maxRange: 25000, zMax: 3500,
          nRange: 120, nDepth: 60, nAngles: 160, angleSpanDeg: 88, nMode: 40,
          coherence: false, signalBandwidth: 200,
          env: { bottomDepth: 3500, bottomType: 'sand', ssp: [{ z: 0, c: 1500 }, { z: 3500, c: 1500 }] }
        };
        var grids = O.Prop.makeGrids(cfg);
        // nfft 必须覆盖 τ_max+T（16384@4096Hz=4 s < τ₁≈13.3 s 会循环回绕）
        var ch = O.Signal.channelFromHybrid(cfg, function () { return 3500; }, function () { return 'sand'; },
          grids, 20000, 100, 4096, 131072, null, true);
        if (ch.method !== 'hybrid') throw new Error('信道方法标记错误：' + ch.method);
        if (!ch.arrivals || !ch.arrivals.length) throw new Error('混合信道无到达结构');
        var tau1 = Math.min.apply(null, ch.arrivals.map(function (a) { return a.tau; }));
        var tauGeo = 20000 / 1500;
        if (Math.abs(tau1 - tauGeo) > 0.05) throw new Error('首达时延 ' + tau1.toFixed(3) + ' s ≠ 几何值 ' + tauGeo.toFixed(3) + ' s');
        // 冲激响应首峰位置（IFFT 后非零区起点 ≈ τ₁）
        var re = Float64Array.from(ch.re), im = Float64Array.from(ch.im);
        O.util.fft(re, im, true);
        var pk = 0; for (var i = 0; i < re.length; i++) pk = Math.max(pk, Math.abs(re[i]));
        var t0 = -1; for (var i2 = 0; i2 < re.length; i2++) { if (Math.abs(re[i2]) > pk * 0.25) { t0 = i2 / 4096; break; } }
        if (Math.abs(t0 - tau1) > 0.05) throw new Error('冲激响应首峰 ' + t0.toFixed(3) + ' s ≠ τ₁ ' + tau1.toFixed(3) + ' s');
        return 'τ₁=' + tau1.toFixed(3) + ' s ≈ R/c̄=' + tauGeo.toFixed(3) + ' s · 冲激响应首峰 ' + t0.toFixed(3) + ' s 一致';
      });
      step('V1.3 多声源合成 SPL 数值复算', function () {
        var P = { lon: window.OAS_STATE.view.multiBaseLon, lat: window.OAS_STATE.view.multiBaseLat };
        var got = API.splAtLonLat(P.lon, P.lat, 120);
        var acc = 1e-30;
        API.fieldEntries().forEach(function (e) {
          var b = OAS.Geo.radialBearing(e.src.lon, e.src.lat, P.lon, P.lat);
          var tl = OAS.Sonar.tlFromField(e.field, b.az, b.range, 120);
          acc += Math.pow(10, (e.src.sl - tl) / 10);
        });
        var exp = 10 * Math.log10(acc);
        if (Math.abs(got - exp) > 0.5) throw new Error('SPL 与独立复算不一致：' + got.toFixed(2) + ' vs ' + exp.toFixed(2));
        return 'SPL=' + got.toFixed(1) + ' dB re 1μPa（复算一致，10log₁₀Σ 能量合成）';
      });
      step('V1.3 切面控制条（单声源·绕声源旋转，V5.2 并入工具行）', function () {
        API.setPlotMode('slice');
        window.OAS_STATE.view.fieldMode = 'single';
        API.redrawPlots();
        var bar = document.getElementById('slice-ctrl');
        if (getComputedStyle(bar).display === 'none') throw new Error('切片模式控制条未显示');
        if (!document.querySelector('#pane-core .pane-head').contains(bar)) throw new Error('切面控制条应并入工具行');
        var az0 = window.OAS_STATE.view.sliceAz;
        // V5.2：1° 微调按钮改为「下拉（1° 全量）+ 滑块」，旋转能力由两者承担
        var azSel = document.getElementById('sc-az-sel');
        if (!azSel || azSel.options.length !== 360) throw new Error('方位 1° 下拉缺失（' + (azSel ? azSel.options.length : 0) + ' 档）');
        azSel.value = '137'; azSel.dispatchEvent(new Event('change', { bubbles: true }));
        if (window.OAS_STATE.view.sliceAz !== 137) throw new Error('方位下拉未生效：' + window.OAS_STATE.view.sliceAz);
        var rng = document.getElementById('sc-az-rng');
        if (!rng || rng.step !== '1' || rng.max !== '359') throw new Error('方位滑块不是 1° 步进');
        rng.value = '201'; rng.dispatchEvent(new Event('input', { bubbles: true }));
        if (window.OAS_STATE.view.sliceAz !== 201) throw new Error('方位滑块未生效：' + window.OAS_STATE.view.sliceAz);
        azSel.value = String((az0 + 1) % 360); azSel.dispatchEvent(new Event('change', { bubbles: true }));
        var az1 = window.OAS_STATE.view.sliceAz;
        if (Math.abs(az1 - ((az0 + 1) % 360)) > 0.01) throw new Error('1° 旋转无效：' + az0 + '→' + az1);
        var sel = document.getElementById('sc-src');
        if (!sel || sel.options.length < 2) throw new Error('声源下拉缺失（' + (sel ? sel.options.length : 0) + ' 项）');
        return '方位 1° 级旋转/扫掠正常（' + az0 + '°→' + az1 + '°），声源可选 ' + sel.options.length + ' 个';
      });
      step('V1.3 多声源共同作用切面', function () {
        var bar = document.getElementById('slice-ctrl');
        bar.querySelector('[data-fm="multi"]').click();
        if (window.OAS_STATE.view.fieldMode !== 'multi') throw new Error('未切入多声源模式');
        if (!document.getElementById('sc-lon')) throw new Error('缺少基准经度输入');
        if (!document.getElementById('sc-lat')) throw new Error('缺少基准纬度输入');
        return '基准 ' + window.OAS_STATE.view.multiBaseLon.toFixed(2) + '°E, ' +
          window.OAS_STATE.view.multiBaseLat.toFixed(2) + '°N · 任意垂直切面';
      });
      step('V1.3 多声源切面主图已绘制', function () {
        var cv = document.getElementById('plot-main');
        var ctx = cv.getContext('2d');
        var colorful = 0;
        for (var i = 0; i < 24; i++) {
          var d = ctx.getImageData(Math.floor(cv.width * (0.08 + 0.84 * i / 23)), Math.floor(cv.height * 0.42), 1, 1).data;
          var mx = Math.max(d[0], d[1], d[2]), mn = Math.min(d[0], d[1], d[2]);
          if (d[3] === 255 && mx - mn > 28) colorful++;
        }
        if (colorful < 6) throw new Error('多声源切面未绘制（彩色像素 ' + colorful + '/24）');
        return '合成 SPL 热力图已绘制（彩色像素 ' + colorful + '/24）';
      });
      step('V1.4 切面严格限制在仿真区域内', function () {
        API.setPlotMode('slice');
        ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0; ST.view.sliceOff = 0;
        API.setSliceAz(0);
        API.redrawPlots(); API.redraw3D();
        var R = API.region();
        function endPt(g, r) {
          var az = g.azDeg * Math.PI / 180, kx = 111320 * Math.cos(g.anchor.lat * Math.PI / 180);
          return { lon: g.anchor.lon + Math.sin(az) * r / kx, lat: g.anchor.lat + Math.cos(az) * r / 110540 };
        }
        function inR(p) { return p.lon >= R.lonMin - 2e-3 && p.lon <= R.lonMax + 2e-3 && p.lat >= R.latMin - 2e-3 && p.lat <= R.latMax + 2e-3; }
        var g0 = API.sliceGeom();
        if (!g0 || !g0.valid) throw new Error('切面几何无效');
        if (!inR(endPt(g0, g0.rMin)) || !inR(endPt(g0, g0.rMax))) throw new Error('方位 0° 端点越界');
        API.setSliceAz(45);
        var g1 = API.sliceGeom();
        if (!g1 || !g1.valid) throw new Error('旋转后切面无效');
        if (!inR(endPt(g1, g1.rMin)) || !inR(endPt(g1, g1.rMax))) throw new Error('旋转 45° 后端点越界');
        API.setSliceAz(0);
        return '方位 0° / 45° 两档端点均 in-region（' + Math.round(g1.rMin / 1000) + '~' + Math.round(g1.rMax / 1000) + ' km）';
      });
      step('切面贯穿整个仿真区域（贴边）', function () {
        API.setPlotMode('slice');
        ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0; ST.view.sliceOff = 0;
        var R = API.region();
        function endPt(g, r) {
          var az = g.azDeg * Math.PI / 180, kx = 111320 * Math.cos(g.anchor.lat * Math.PI / 180);
          return { lon: g.anchor.lon + Math.sin(az) * r / kx, lat: g.anchor.lat + Math.cos(az) * r / 110540 };
        }
        function onEdge(p) { /* 端点须落在区域四条边界之一上（容差 ~3 km） */
          var t = 0.03;
          return Math.abs(p.lon - R.lonMin) < t || Math.abs(p.lon - R.lonMax) < t ||
                 Math.abs(p.lat - R.latMin) < t || Math.abs(p.lat - R.latMax) < t;
        }
        var azs = [0, 45, 90], okMsg = [];
        for (var i = 0; i < azs.length; i++) {
          API.setSliceAz(azs[i]);
          var g = API.sliceGeom();
          if (!g || !g.valid) throw new Error('方位 ' + azs[i] + '° 切面几何无效');
          var a = endPt(g, g.rMin), b = endPt(g, g.rMax);
          if (!onEdge(a) || !onEdge(b)) throw new Error('方位 ' + azs[i] + '° 切面端点未贴区域边界');
          okMsg.push(azs[i] + '°:' + Math.round((g.rMax - g.rMin) / 1000) + 'km');
        }
        API.setSliceAz(0);
        return '0°/45°/90° 三档切面两端均贴区域边界（全长 ' + okMsg.join(' / ') + '）';
      });
      step('V2.1 声线扇与切面方位同步（切面仅观察全场）', function () {
        ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0; ST.view.sliceOff = 0;
        ST.view.showRays = true;
        API.setPlotMode('slice');
        var f = API.fieldEntries()[0].field;
        if (!f.azimuths || f.azimuths.length !== f.tl.length) throw new Error('全场方位表缺失');
        function nearestFan(azDeg) {   /* 独立复算：最接近方位的下标 */
          var best = -1, bd = 1e9;
          for (var k = 0; k < f.azimuths.length; k++) {
            var d = Math.abs(((f.azimuths[k] * 180 / Math.PI - azDeg) % 360 + 540) % 360 - 180);
            if (d < bd) { bd = d; best = k; }
          }
          return best;
        }
        var azs = [0, 17, 45, 90, 137, 201, 270, 359], bad = [];
        for (var i = 0; i < azs.length; i++) {
          API.setSliceAz(azs[i]);
          var info = API.sliceRaysInfo();
          if (!info) throw new Error('方位 ' + azs[i] + '° sliceRaysInfo 缺失');
          var want = nearestFan(azs[i]);
          if (info.fanIdx !== want) bad.push(azs[i] + '°→扇' + info.fanIdx + '(应 ' + want + ')');
          if (Math.abs(info.fanAzDeg - want * 360 / f.azimuths.length) > 0.01) bad.push(azs[i] + '° fanAzDeg 异常');
        }
        if (bad.length) throw new Error('声线扇未随切面方位同步：' + bad.join('; '));
        var nR = API.sliceRaysInfo().nRays;
        if (!nR) throw new Error('声线数为 0');
        API.setSliceAz(0);
        return 'nAz=' + f.azimuths.length + ' · 8 个抽查方位声线扇全部一致 · ' + nR + ' 条声线';
      });
      step('V2.1 切面取样方位插值（能量域·连续过渡）', function () {
        var f = API.fieldEntries()[0].field;
        var nd = f.depths.length;
        var k = Math.floor(f.ranges.length / 2), m = Math.floor(nd / 2);
        var r = f.ranges[k], z = f.depths[m];
        var az1 = f.azimuths[1];
        var vExact = OAS.Sonar.tlFromField(f, az1, r, z);
        var raw1 = f.tl[1][k * nd + m];
        if (Math.abs(vExact - raw1) > 1e-6) throw new Error('恰在计算方位上应为精确值：' + vExact.toFixed(4) + ' vs ' + raw1.toFixed(4));
        var a2 = f.azimuths[2];
        var azMid = (az1 + a2) / 2;
        var p = 0.5 * Math.pow(10, -f.tl[1][k * nd + m] / 10) + 0.5 * Math.pow(10, -f.tl[2][k * nd + m] / 10);
        var want = Math.min(160, -10 * Math.log10(Math.max(p, 1e-16)));
        var got = OAS.Sonar.tlFromField(f, azMid, r, z);
        if (Math.abs(got - want) > 1e-4) throw new Error('中间方位应能量域插值：' + got.toFixed(3) + ' vs ' + want.toFixed(3));
        var prev = vExact, maxJump = 0, dAz = a2 - az1;
        for (var i = 1; i <= 10; i++) {
          var vv = OAS.Sonar.tlFromField(f, az1 + dAz * i / 10, r, z);
          maxJump = Math.max(maxJump, Math.abs(vv - prev)); prev = vv;
        }
        if (maxJump > 5) throw new Error('方位扫描出现整片跳变：' + maxJump.toFixed(2) + ' dB');  // V3.0：15″ 地形更精细，相邻计算方位间真实跳变更大，阈值 3→5
        return '计算方位精确(Δ<1e-6) · 中点能量域插值一致 · 1° 级扫描最大跳变 ' + maxJump.toFixed(2) + ' dB';
      });
      step('V2.3 声线严格裁剪在仿真区域内', function () {
        ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0; ST.view.sliceOff = 0; ST.view.showRays = true;
        var st = API.state(), src = st.sources[0], R = API.region();
        var azs = [0, 23, 45, 90, 156, 233, 318], checked = 0;
        for (var i = 0; i < azs.length; i++) {
          API.setSliceAz(azs[i]);
          var info = API.sliceRaysInfo();
          if (!info || !info.nRays) throw new Error('方位 ' + azs[i] + '° 无声线');
          if (!(info.rMaxRay > 0)) throw new Error('方位 ' + azs[i] + '° 声线距离异常');
          // 声线沿「最近计算方位扇」方向：允许上界 = 沿该扇方位到区域边界的正向距离
          var rr = OAS.Geo.lineRangeInBBox(src.lon, src.lat, info.fanAzDeg * Math.PI / 180, R, 5e5);
          var allow = (rr && rr[1] > 0 ? rr[1] : 5e5) * 1.001 + 200;
          if (info.rMaxRay > allow) throw new Error('方位 ' + azs[i] + '° 声线越界：' + Math.round(info.rMaxRay / 1000) + ' km > 沿扇方位边界 ' + Math.round(allow / 1000) + ' km');
          checked++;
        }
        API.setSliceAz(0);
        return checked + ' 个方位声线最远距离全部 ≤ 沿扇方位的区域边界距离';
      });
      step('V2.3 水平图叠加层不镜像（heatmap 翻转变换回归）', function () {
        var cv = document.createElement('canvas'); cv.width = 500; cv.height = 340;
        var meta = OAS.Plot.heatmap(cv, { data: new Float32Array([50, 50, 50, 50]), nx: 2, ny: 2,
          xMin: 0, xMax: 1, yMin: 0, yMax: 1, zMin: 40, zMax: 60, cmap: 'viridis',
          overlay: [{ x: 0.5, y: 0.75, color: '#ff8000', label: '' }] });
        var box = meta.box;
        var c2 = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        var ys = [];
        for (var y = 0; y < cv.height; y++) for (var x = 0; x < cv.width; x++) {
          var i = (y * cv.width + x) * 4;
          if (c2[i] > 220 && c2[i + 1] > 90 && c2[i + 1] < 170 && c2[i + 2] < 60) ys.push(y);
        }
        if (!ys.length) throw new Error('overlay 标记点未绘制');
        var meanY = ys.reduce(function (a, b) { return a + b; }, 0) / ys.length;
        var want = box.y + box.h * (1 - 0.75);          // 值 0.75 北朝上应画在偏上位置
        if (Math.abs(meanY - want) > 4) throw new Error('overlay y 映射错误：画在 ' + meanY.toFixed(0) + '，应在 ' + want.toFixed(0) + '（镜像回归）');
        return '标记值 0.75 → 像素 y=' + meanY.toFixed(0) + '（期望 ' + want.toFixed(0) + '），未镜像';
      });
      step('V2.3 水平切面深度可调 + 色系选择器', function () {
        // 深度滑杆：切到水平后控制条出现深度控件，拖动能改变 sliceDepth 与图形标题
        var bH = document.querySelector('#slice-ctrl [data-slicetype="horizontal"]');
        if (!bH) throw new Error('水平切面按钮缺失');
        bH.click();
        var rng = document.getElementById('sc-depth-rng');
        if (!rng) throw new Error('水平切面深度滑杆缺失');
        var d0 = ST.view.sliceDepth;
        var dNew = +rng.value >= (+rng.max - 5) ? +rng.min + 5 : +rng.max - 5;
        dNew = Math.max(+rng.min, Math.min(+rng.max, dNew));   // 浏览器会把超界值钳到 max
        rng.value = dNew;
        rng.dispatchEvent(new Event('input', { bubbles: true }));
        var dEff = ST.view.sliceDepth;                          // 滑杆按 step 吸附后的实际深度
        if (Math.abs(dEff - dNew) > 26) throw new Error('深度滑杆未生效：' + dEff + ' ≠ ' + dNew);
        if (document.getElementById('sc-depth').textContent.indexOf(String(dEff)) < 0) throw new Error('深度读数未更新');
        // 色系选择器：7 个科学色标，切换后 view.cmap 生效
        var sel = document.getElementById('sel-slice-cmap');
        if (!sel || sel.options.length < 7) throw new Error('色系选择器缺失或选项不足');
        sel.value = 'viridis';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        if (ST.view.cmap !== 'viridis') throw new Error('色系切换未生效：' + ST.view.cmap);
        // 复位：垂直 + jet + 原深度
        document.querySelector('#slice-ctrl [data-slicetype="vertical"]').click();
        sel.value = 'jet'; sel.dispatchEvent(new Event('change', { bubbles: true }));
        ST.view.sliceDepth = d0;
        return '深度 ' + d0 + '→' + dNew + ' m 生效 · 色系 7 选一切换生效（已复位）';
      });
      step('V2.4 下栏切面图恒为垂直分布（水平分布只在三维核心视图）', function () {
        // 原「垂直 / 水平」按钮已从下栏绘图卡移除
        if (document.getElementById('btn-slice-type')) throw new Error('下栏仍存在垂直/水平切换按钮');
        ST.view.fieldMode = 'single'; ST.view.fieldSrc = 0; ST.view.sliceOff = 0;
        var bH = document.querySelector('#slice-ctrl [data-slicetype="horizontal"]');
        if (!bH) throw new Error('板块③水平切面按钮缺失');
        bH.click();                       // 三维核心视图切到水平深度层
        API.redrawPlots();
        var pm = API.plotMeta();
        if (!pm) throw new Error('plotMeta 缺失');
        if (!pm.yAxisDown) throw new Error('下栏应为距离-深度剖面（yAxisDown）');
        if (!(pm.yMax > 50 && pm.yMax < 12000)) throw new Error('纵轴应为深度（m），实测 ' + pm.yMax);
        if (pm.valueLabel !== 'TL') throw new Error('单声源读数应标注 TL：' + pm.valueLabel);
        // 多声源模式读数标注 SPL
        document.querySelector('#slice-ctrl [data-fm="multi"]').click();
        API.redrawPlots();
        var pm2 = API.plotMeta();
        if (pm2.valueLabel !== 'SPL') throw new Error('多声源读数应标注 SPL：' + pm2.valueLabel);
        document.querySelector('#slice-ctrl [data-fm="single"]').click();
        document.querySelector('#slice-ctrl [data-slicetype="vertical"]').click();
        return '三维水平模式下下栏仍为距离-深度剖面（纵轴 ' + Math.round(pm.yMax) + ' m）· 读数标注 TL/SPL 正确';
      });
      step('V2.4 水平声场海底遮蔽（被海底挡住的地方不显示声场）', function () {
        var R = API.region();
        var bedMask = 0, bedOK = 0;
        for (var i = 0; i < 24; i++) {
          var lon = R.lonMin + (R.lonMax - R.lonMin) * (i + 0.5) / 24;
          for (var j = 0; j < 16; j++) {
            var lat = R.latMin + (R.latMax - R.latMin) * (j + 0.5) / 16;
            var bed = OAS.Geo.depthAt(ST.region, lon, lat);
            if (!isFinite(bed)) continue;
            var vDeep = API.horizSampleAt(lon, lat, Math.max(5, bed + 30));        // 海底之下 30 m
            if (vDeep === null) continue;                                          // 无场结果点跳过
            if (!isFinite(vDeep)) bedMask++;
            var zShallow = Math.max(2, Math.min(20, bed * 0.5));                    // 水层内（若为水域）
            if (bed >= zShallow) {
              var vSh = API.horizSampleAt(lon, lat, zShallow);
              if (isFinite(vSh)) bedOK++;
            }
          }
        }
        if (!(bedMask >= 20)) throw new Error('海底之下的采样未全部遮蔽：仅 ' + bedMask + ' 点 NaN');
        if (!(bedOK >= 20)) throw new Error('水层内有效采样过少（掩膜过严）：' + bedOK);
        // V3.0：影区（无声线解）改按无数据显示后，浅层会新增影区遮蔽（近海面折射影区），
        // 「深层 ≥ 浅层」计数比较不再成立；改为校验深层遮蔽能力仍然存在
        var dMax = ST.region.stats.maxDepth || 1000;
        var deepMask = 0;
        for (var k = 0; k < 48; k++) {
          var lon2 = R.lonMin + (R.lonMax - R.lonMin) * (k + 0.5) / 48;
          var lat2 = R.latMin + (R.latMax - R.latMin) * 0.5;
          var vd = API.horizSampleAt(lon2, lat2, Math.max(50, dMax * 0.9));
          if (vd !== null && !isFinite(vd)) deepMask++;
        }
        if (deepMask < 3) throw new Error('深层遮蔽能力缺失：仅 ' + deepMask + '/48');
        return '海底之下 ' + bedMask + ' 点全部 NaN · 水层内 ' + bedOK + ' 点有效 · 深层遮蔽 ' + deepMask + '/48（影区按无数据显示属 V3.0 正常行为）';
      });
      step('V3.0 声线双侧：声源两侧（对侧扇）同时显示且不出区域', function () {
        ST.view.fieldMode = 'single'; ST.view.sliceType = 'vertical'; ST.view.sliceOff = 0;
        API.setSliceAz(0); API.panSlice(0, true);
        var info = API.sliceRaysInfo();
        if (!info || !info.nRays) throw new Error('无声线');
        if (!(info.rMinRay < -1000 && info.rMaxRay > 1000)) throw new Error('声线未覆盖两侧：rMin=' + info.rMinRay.toFixed(0) + ' rMax=' + info.rMaxRay.toFixed(0));
        var st = API.state(), src = st.sources[0], R = API.region();
        var azOpp = (info.fanAzDeg + 180) % 360;
        var rr = OAS.Geo.lineRangeInBBox(src.lon, src.lat, azOpp * Math.PI / 180, R, 5e5);
        var allow = (rr && rr[1] > 0 ? rr[1] : 5e5) * 1.001 + 200;
        if (-info.rMinRay > allow) throw new Error('对侧声线越界：' + (-info.rMinRay / 1000).toFixed(1) + ' km > ' + (allow / 1000).toFixed(1) + ' km');
        return '正侧最远 ' + (info.rMaxRay / 1000).toFixed(1) + ' km · 对侧（扇 ' + azOpp.toFixed(0) + '°）最远 ' + (-info.rMinRay / 1000).toFixed(1) + ' km · 均在区域内';
      });
      step('V3.0 影区（无声线解填充 160 dB）显示层按无数据处理', function () {
        ST.view.fieldMode = 'single'; ST.view.sliceType = 'vertical'; ST.view.sliceOff = 0;
        API.setSliceAz(0); API.panSlice(0, true);
        var f = API.fieldEntries()[0].field, nd = f.depths.length;
        var filler = 0, nanOk = 0, valid = 0;
        for (var ir = 0; ir < f.ranges.length; ir += 5) {
          for (var jd = 0; jd < nd; jd += 11) {
            var raw = f.tl[0][ir * nd + jd];
            var v = API.sliceSampleAt(f.ranges[ir], f.depths[jd]);
            if (raw >= 159.99) { filler++; if (v === null || !isFinite(v)) nanOk++; }
            else if (isFinite(raw)) { valid++; if (v === null || !isFinite(v)) throw new Error('有效值 ' + raw + ' 被误判为 NaN @ r=' + f.ranges[ir] + ' z=' + f.depths[jd]); }
          }
        }
        if (!filler) throw new Error('该算例无影区填充（探针失效）');
        if (nanOk !== filler) throw new Error('影区填充未按 NaN 显示：' + nanOk + '/' + filler);
        return '影区填充 ' + filler + ' 点全部按无数据显示 · 有效值 ' + valid + ' 点全部保留';
      });
      step('V3.0 测距工具：两点距离/方位/清除', function () {
        var st = API.state();
        var p0 = { lon: st.region.lonMin + (st.region.lonMax - st.region.lonMin) * 0.3, lat: st.region.latMin + (st.region.latMax - st.region.latMin) * 0.4 };
        API.measureAdd('terrain', p0.lon, p0.lat);
        var info = API.measureAdd('terrain', p0.lon + 0.05, p0.lat);
        if (!info || info.n !== 2 || info.segs.length !== 1) throw new Error('测点/分段计数异常');
        var midLat = p0.lat;
        var want = 0.05 * 111320 * Math.cos(midLat * Math.PI / 180);
        if (Math.abs(info.segs[0].rangeM - want) / want > 0.01) throw new Error('距离误差超 1%：' + info.segs[0].rangeM.toFixed(0) + ' vs ' + want.toFixed(0));
        if (Math.abs(info.segs[0].azDeg - 90) > 0.5) throw new Error('方位应≈90°（正东）：' + info.segs[0].azDeg.toFixed(2));
        if (Math.abs(info.totalM - info.segs[0].rangeM) > 1e-6) throw new Error('总距离与分段不一致');
        API.measureClear('terrain');
        if (API.measureInfo('terrain').n !== 0) throw new Error('清除失败');
        return '0.05° 经向 = ' + (info.segs[0].rangeM / 1000).toFixed(3) + ' km（理论 ' + (want / 1000).toFixed(3) + '）· 方位 ' + info.segs[0].azDeg.toFixed(1) + '° · 清除生效';
      });
      step('V3.0 标准算例：声源/接收布放深度与当地水柱匹配', function () {
        var bad = [];
        OAS.Examples.list.forEach(function (ex) {
          var tmp = { sonar: {}, view: {}, project: {}, cfg: OAS.Prop.defaultConfig() };
          OAS.Examples.apply(ex.id, tmp);
          tmp.sources.forEach(function (s, i) {
            var bed = OAS.Geo.depthAt(tmp.region, s.lon, s.lat);
            if (isFinite(bed) && bed > 2 && s.depth > bed * 0.95) bad.push(ex.id + ' 声源' + i + ' ' + s.depth + 'm>bed' + Math.round(bed) + 'm');
          });
          tmp.receivers.forEach(function (r, i) {
            var bed = OAS.Geo.depthAt(tmp.region, r.lon, r.lat);
            if (isFinite(bed) && bed > 2 && r.depth > bed * 0.95) bad.push(ex.id + ' 接收' + i + ' ' + r.depth + 'm>bed' + Math.round(bed) + 'm');
          });
        });
        if (bad.length) throw new Error(bad.join('; '));
        return '3 个标准算例的声源 / 接收单元全部落在当地水柱内（≤95% 当地水深）';
      });
      step('剖面图海底地形线与海底以下掩膜', function () {
        API.redrawPlots();
        var pm = window.OAS_API.plotMeta();
        if (!pm || !pm.sliceInfo) throw new Error('剖面 plotMeta 缺少 sliceInfo');
        if (!(pm.sliceInfo.masked > 0)) throw new Error('海底以下未做掩膜（masked=0）');
        /* 期望跨度 = 过基准点、按当前方位的直线与区域矩形的交线全长 */
        var R = API.region(), g = API.sliceGeom();
        var kx = 111320 * Math.cos(g.anchor.lat * Math.PI / 180);
        var X0 = (R.lonMin - g.anchor.lon) * kx, X1 = (R.lonMax - g.anchor.lon) * kx;
        var Y0 = (R.latMin - g.anchor.lat) * 110540, Y1 = (R.latMax - g.anchor.lat) * 110540;
        var azr = g.azDeg * Math.PI / 180, dx = Math.sin(azr), dy = Math.cos(azr);
        var tlo = -1e9, thi = 1e9;
        [[X0, X1, dx], [Y0, Y1, dy]].forEach(function (c) {
          if (Math.abs(c[2]) < 1e-9) return;
          var a = c[0] / c[2], b = c[1] / c[2], t;
          if (a > b) { t = a; a = b; b = t; }
          tlo = Math.max(tlo, a); thi = Math.min(thi, b);
        });
        var chord = thi - tlo;
        if (!(pm.sliceInfo.span >= chord * 0.98)) throw new Error('剖面横向未覆盖全区：' +
          Math.round(pm.sliceInfo.span / 1000) + ' km < 0.98×' + Math.round(chord / 1000) + ' km');
        return '剖面横向 ' + Math.round(pm.sliceInfo.span / 1000) + ' km 覆盖切面与区域交线全长 · 海底以下掩膜像素 ' + pm.sliceInfo.masked;
      });
      step('离线水深数据库（三层架构：精细 / 亚太全覆盖 / 全球基线）', function () {
        var list = OAS.Geo.listSamples();
        if (list.length < 130) throw new Error('命名海域不足：' + list.length);
        var sm = OAS.Geo.getSample(list[0].id);
        if (!sm || !sm.elevation || sm.elevation.length !== sm.ny || sm.elevation[0].length !== sm.nx) throw new Error('样本解码失败');
        var groups = {};
        for (var i = 0; i < list.length; i++) groups[list[i].group || ''] = 1;
        var ng = Object.keys(groups).length;
        if (ng < 10) throw new Error('海区分组不足：' + ng);
        // 分卷懒加载计划：亚太点 → apac 分卷；大西洋点 → global 基线（若该层已加载则计划为空，同样算通过）
        var p1 = OAS.Geo.coveragePlan({ lonMin: 100, lonMax: 102, latMin: -10, latMax: -8 });
        if (!(p1.length === 0 || p1[0].file.indexOf('apac') >= 0)) throw new Error('亚太分卷计划错误：' + JSON.stringify(p1));
        var p2 = OAS.Geo.coveragePlan({ lonMin: -40, lonMax: -38, latMin: 20, latMax: 22 });
        if (!(p2.length === 0 || p2[0].file.indexOf('global') >= 0)) throw new Error('全球基线计划错误：' + JSON.stringify(p2));
        var v = (window.OAS.GebcoDB || {}).verify;
        if (!v || !v.points || v.points.length < 140) throw new Error('溯源抽验记录缺失');
        return list.length + ' 个命名海域 / ' + ng + ' 个海区分组 · 亚太/全球分卷计划正常 · 溯源抽验点 ' + v.points.length + ' 个';
      });
      step('V1.4 切面平移边界守卫与回源', function () {
        for (var i = 0; i < 12; i++) API.panSlice(20000);
        var g = API.sliceGeom();
        if (!g || !g.valid) throw new Error('平移后切面无效');
        var R = API.region();
        var minLen = 0.05 * Math.hypot((R.lonMax - R.lonMin) * 111320 * Math.cos(g.anchor.lat * Math.PI / 180), (R.latMax - R.latMin) * 110540);
        if (g.rMax - g.rMin < minLen - 1) throw new Error('切面被压成细条：' + Math.round((g.rMax - g.rMin) / 1000) + ' km < ' + Math.round(minLen / 1000) + ' km');
        API.panSlice(0, true);
        var off = API.sliceGeom().off;
        if (Math.abs(off) > 1) throw new Error('回源未生效：off=' + off);
        return '连推 12×20 km 被拦，可见长度 ' + Math.round((g.rMax - g.rMin) / 1000) + ' km（≥5% 对角线）· 回源 off=0';
      });
      step('V1.4 核心切面与下方剖面图联动', function () {
        API.setPlotMode('slice');
        API.setSliceAz(30);
        var hud = (document.getElementById('core-hud') || {}).textContent || '';
        if (hud.indexOf('30°') < 0) throw new Error('核心 HUD 方位未同步：' + hud);
        var m = hud.match(/区内范围 (-?[0-9.]+)~(-?[0-9.]+)/);
        if (!m) throw new Error('HUD 缺少区内范围：' + hud);
        var g = API.sliceGeom();
        if (Math.abs(parseFloat(m[1]) - Math.round(g.rMin / 100) / 10) > 0.11) throw new Error('HUD rMin 与 sliceGeom 不一致');
        var cv = document.getElementById('plot-main');
        function sig() {
          var ctx = cv.getContext('2d'), s = 0;
          for (var i = 0; i < 8; i++) {
            var d = ctx.getImageData(Math.floor(cv.width * (0.12 + 0.1 * i)), Math.floor(cv.height * 0.5), 1, 1).data;
            s += d[0] + d[1] + d[2];
          }
          return s;
        }
        var s0 = sig();
        API.panSlice(3000);
        var s1 = sig();
        if (s0 === s1) throw new Error('平移切面后下方剖面图未重绘');
        API.panSlice(0, true);
        API.setSliceAz(0);
        return 'HUD「区内范围 ' + m[1] + '~' + m[2] + ' km」= sliceGeom · 平移 3 km 后剖面图像素和 ' + s0 + '→' + s1 + '（联动重绘）';
      });
      step('V1.4 剖面读数联动三维光标', function () {
        var RC = API.core();
        var g = API.sliceGeom();
        RC.setCursor(g.anchor.lon, g.anchor.lat, 100);
        if (!RC.getCursorVisible()) throw new Error('三维光标未显示');
        RC.clearCursor();
        if (RC.getCursorVisible()) throw new Error('三维光标未清除');
        return 'setCursor / clearCursor 生效（剖面鼠标读数 → 核心视图黄色光标球）';
      });
      step('信号级计算', function () {
        API.run();
        return 'started';
      });
      wait(function () { return !!(window.OAS_STATE.signalResults && window.OAS_STATE.signalResults.length); }, function (ok2) {
        step('信号级结果', function () {
          if (!ok2) throw new Error('无信号级结果');
          var r = window.OAS_STATE.signalResults[0];
          var w = r.sig && r.sig.signal;
          if (!w) throw new Error('结果无 sig.signal: ' + Object.keys(r).join(','));
          var nz = 0; for (var i = 0; i < w.length; i++) if (Math.abs(w[i]) > 1e-12) nz++;
          if (!nz) throw new Error('波形全零');
          return '路数 ' + window.OAS_STATE.signalResults.length + ', 本征声线 ' + (r.arrivals ? r.arrivals.length : '?') +
            ', 非零样点 ' + nz + ', 接收级 ' + (r.an && r.an.levelDB ? r.an.levelDB.toFixed(1) : '?') + ' dB';
        });
        step('V3.0 信号时序：接收记录与发射起步同步（t=0 = 发射起始）', function () {
          var r = window.OAS_STATE.signalResults[0];
          var w = r.sig.signal, fs = r.sig.fs;
          if (!(r.Trec > r.T * 1.5)) throw new Error('记录长度应含传播时延：Trec=' + r.Trec + 's vs 发射 ' + r.T + 's');
          if (!r.arrivals || !r.arrivals.length) throw new Error('无本征声线（本步需射线模型算例）');
          // 首发到达（τ₁）之前应为静默：无解循环卷积绕回 / 起步不同步都会在此暴露
          var iEnd = Math.min(w.length, Math.max(1, Math.floor(0.8 * r.tau1 * fs)));
          var mPre = 0, pk = 0;
          for (var i = 0; i < iEnd; i++) mPre = Math.max(mPre, Math.abs(w[i]));
          for (var i2 = 0; i2 < w.length; i2++) pk = Math.max(pk, Math.abs(w[i2]));
          if (r.Trec < r.tau1 + r.T * 0.9) throw new Error('记录未覆盖首发到达：Trec=' + r.Trec.toFixed(2) + 's < τ₁+0.9T=' + (r.tau1 + r.T * 0.9).toFixed(2) + 's（接收点无法测得传播时延）');
          if (mPre > pk * 0.05) throw new Error('首发到达前波形不为静默：pre=' + mPre.toExponential(2) + ' pk=' + pk.toExponential(2));
          return '记录 ' + r.Trec.toFixed(2) + ' s = 发射 ' + r.T.toFixed(2) + ' s + 传播时延（τ₁=' + r.tau1.toFixed(3) + ' s ≈ ' + (r.tau1 * r.cAvg / 1000).toFixed(1) + ' km）· 首发前静默 ' + (100 * mPre / pk).toFixed(2) + '% 峰值';
        });
        step('V4.0 信号时延与声源-接收几何一致（读取最新位置）', function () {
          var r = window.OAS_STATE.signalResults[0];
          var st = API.state(), rx = st.receivers[0];
          var srcs = st.sources.filter(function (s) { return s.enabled; });
          if (!srcs.length) srcs = [st.sources[0]];
          // V6.1：多源叠加后 r.R / r.tau1 为**最近源**口径 —— 几何对照取最近启用源
          var nearest = srcs.reduce(function (a, b) {
            return OAS.Geo.radialBearing(b.lon, b.lat, rx.lon, rx.lat).range < OAS.Geo.radialBearing(a.lon, a.lat, rx.lon, rx.lat).range ? b : a;
          }, srcs[0]);
          var src = nearest;
          var bear = OAS.Geo.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
          // 使用的距离 R 须来自当前声源/接收位置（V3.2 缺陷：沿用旧 cfg 快照）
          if (Math.abs(r.R - bear.range) > Math.max(500, bear.range * 0.01)) throw new Error('信号距离 ' + (r.R / 1000).toFixed(1) + ' km ≠ 当前几何 ' + (bear.range / 1000).toFixed(1) + ' km（陈旧配置回归）');
          // τ₁·c̄ 应落在 [0.98R, 1.3R]：本征声线路径略长于直线，但不得大幅偏离
          var dTau = r.tau1 * r.cAvg;
          if (dTau < r.R * 0.98 || dTau > r.R * 1.3) throw new Error('τ₁·c̄=' + (dTau / 1000).toFixed(1) + ' km 偏离几何距离 ' + (r.R / 1000).toFixed(1) + ' km');
          return '几何 ' + (bear.range / 1000).toFixed(2) + ' km（最近源 ' + src.name + '）· τ₁·c̄=' + (dTau / 1000).toFixed(2) + ' km（偏差 ' + (100 * (dTau / r.R - 1)).toFixed(1) + '%，多途绕射）';
        });
        step('V6.1 多源信号叠加（时域波形 / 频谱 / 确定性）', function () {
          var STs = window.OAS_STATE;
          var r0 = STs.signalResults[0];
          if (r0.nSrc !== 2) throw new Error('双启用声源下信号应含 2 源叠加，实际 nSrc=' + r0.nSrc);
          if (!r0.parts || r0.parts.length !== 2) throw new Error('多源 parts 明细缺失');
          var s0 = STs.sources[0], s1 = STs.sources[1], rx = STs.receivers[0];
          // 保留第二源原始状态（异常时恢复，避免污染后续步骤）
          var keep = { lon: s1.lon, lat: s1.lat, depth: s1.depth, freq: s1.freq, bw: s1.bandwidth, lines: s1.lines, en: s1.enabled };
          var restore = function () {
            s1.lon = keep.lon; s1.lat = keep.lat; s1.depth = keep.depth; s1.freq = keep.freq;
            s1.bandwidth = keep.bw; s1.lines = keep.lines; s1.enabled = keep.en;
            try { API.runSignal(); } catch (e) { }
          };
          try {
            // 构造保证有本征声线的第二源：接收站附近 ~6 km、同深度、独立频点 900 Hz
            // （原 nuclear_sub 布放可能处于影区 —— 无到达、零信道，无法验证叠加抬升；
            //   900 Hz 在主源 250±450 Hz 通带之外，频段对比不受主源连续谱干扰）
            s1.lon = rx.lon - 0.06; s1.lat = rx.lat; s1.depth = Math.min(rx.depth + 10, 100);
            s1.freq = 900; s1.bandwidth = 120; s1.lines = []; s1.enabled = true;
            API.runSignal();
            var rd = STs.signalResults[0];
            if (rd.nSrc !== 2) throw new Error('双源重算后 nSrc=' + rd.nSrc);
            var p1 = rd.parts[1];
            if (!p1.arrivals || !p1.arrivals.length) throw new Error('近场第二源无本征声线到达（布放失败）');
            // 频段能量（dB）：多源长窗内短突发有幅度稀释，用「源频段 − 邻近静带」对比度判定
            var bandE = function (an, fLo, fHi) {
              var e = 0;
              for (var k = 0; k < an.freq.length; k++) if (an.freq[k] >= fLo && an.freq[k] <= fHi) e += Math.pow(10, an.magDB[k] / 10);
              return 10 * Math.log10(Math.max(e, 1e-30));
            };
            var ctDual = bandE(rd.an, 880, 920) - bandE(rd.an, 1050, 1150);
            // 停用第二源 → 单源重算
            s1.enabled = false;
            API.runSignal();
            var rs = STs.signalResults[0];
            if (rs.nSrc !== 1) throw new Error('停用后应为单源，实际 nSrc=' + rs.nSrc);
            var ctSolo = bandE(rs.an, 880, 920) - bandE(rs.an, 1050, 1150);
            if (!(ctDual > 10)) throw new Error('双源频谱未见第二源 900Hz 谱线：对比度 ' + ctDual.toFixed(1) + ' dB（应 >10）');
            if (!(ctSolo < 6)) throw new Error('单源频谱不应出现 900Hz 谱线：对比度 ' + ctSolo.toFixed(1) + ' dB（应 <6）');
            // 波形指纹：单/双源必须不同
            var fp = function (w) { var s = 0, tv = 0; for (var i = 1; i < w.length; i++) { s += (i % 2 ? 1 : -1) * w[i]; tv += Math.abs(w[i] - w[i - 1]); } return s * s + tv * tv * 1e-6; };
            if (Math.abs(fp(rd.sig.signal) - fp(rs.sig.signal)) < 1e-9 * Math.max(1, Math.abs(fp(rs.sig.signal)))) throw new Error('单/双源波形指纹不应相同');
            // 恢复第二源 → 同配置重算应逐位一致（确定性：噪声种子与源序无关）
            s1.enabled = true;
            API.runSignal();
            var rd2 = STs.signalResults[0];
            var wA = rd.sig.signal, wB = rd2.sig.signal;
            if (wA.length !== wB.length) throw new Error('同配置两次合成记录长度不一致');
            var maxd = 0; for (var i2 = 0; i2 < wA.length; i2++) maxd = Math.max(maxd, Math.abs(wA[i2] - wB[i2]));
            if (maxd > 0) throw new Error('同配置两次多源合成应逐位一致，maxΔ=' + maxd.toExponential(2));
            restore();
            return 'nSrc 2→1→2 ✓ · 900Hz 谱线对比度 单源 ' + ctSolo.toFixed(1) + ' → 双源 ' + ctDual.toFixed(1) + ' dB（谱线出现 ✓）· 重复合成逐位一致 ✓';
          } catch (e) {
            restore();
            throw e;
          }
        });
        // V6.2：声源/接收面板精简、同类型自动编号、选中式接收参数表、多源分源谱
        step('V6.2 面板精简 + 自动编号 + 多源分源谱', function () {
          var STx = window.OAS_STATE, Sx = OAS.Source, ARx = OAS.Array, UIx = OAS.UI;
          var nS0 = STx.sources.length, nR0 = STx.receivers.length;
          // 无论断言是否失败，都把临时添加的声源 / 接收单元删回原数量（避免污染后续步骤）
          var cleanup = function () {
            try {
              while (STx.receivers.length > nR0) UIx.A.delReceiver(STx.receivers.length - 1);
              while (STx.sources.length > nS0) UIx.A.delSource(STx.sources.length - 1);
              if (STx.sources.length) UIx.A.delSource.length;   // no-op：保持选中态由 delSource 处理
              API.runSignal();
            } catch (e2) { }
          };
          try {
            // —— ① 五个按钮已删除（复制声源 / 应用参数修改 / 批量导入 / 导出 CSV / 潜艇噪声模板）——
            var srcTxt = Array.prototype.map.call(document.querySelectorAll('#panel-src button'), function (b) { return b.textContent; }).join('|');
            ['复制此声源', '应用参数修改', '批量导入', '导出 CSV', '辐射噪声模板'].forEach(function (k) {
              if (srcTxt.indexOf(k) >= 0) throw new Error('声源面板仍存在「' + k + '」按钮：' + srcTxt);
            });
            var rxTxt = Array.prototype.map.call(document.querySelectorAll('#panel-rx button'), function (b) { return b.textContent; }).join('|');
            ['批量导入', '导出 CSV', '应用参数修改', '计算 CBF'].forEach(function (k) {
              if (rxTxt.indexOf(k) >= 0) throw new Error('接收面板仍存在「' + k + '」按钮：' + rxTxt);
            });
            // —— ② 接收单元库下拉（11 项，排序：监测点 → 拖曳阵 → 平台阵 → 海底阵 → 小型阵）——
            var rxAdd = document.querySelector('#panel-rx .src-add-btn');
            if (!rxAdd) throw new Error('「从接收单元库添加接收单元」下拉缺失');
            rxAdd.click();
            var rpop = document.querySelector('#panel-rx .src-add-pop');
            if (!rpop || rpop.style.display === 'none') throw new Error('接收单元库下拉未展开');
            var ritems = rpop.querySelectorAll('.src-add-item');
            if (ritems.length !== 11) throw new Error('接收单元库应为 11 项，实际 ' + ritems.length);
            var rnames = Array.prototype.map.call(ritems, function (d) { return d.querySelector('.nm').textContent; });
            if (rnames[0] !== '单点监测接收机') throw new Error('接收单元库首项应为单点监测接收机：' + rnames[0]);
            if (!(rnames.indexOf('拖曳线列阵（单线）') < rnames.indexOf('面阵') && rnames.indexOf('面阵') < rnames.indexOf('海底固定观测阵')))
              throw new Error('接收单元库排序不符：' + rnames.join('/'));
            rpop.style.display = 'none';
            // —— ③ 旧的「接收端类型（阵列库）」分类下拉已删除 ——
            var rxTypeSel = Array.prototype.filter.call(document.querySelectorAll('#panel-rx select'), function (x) {
              return Array.prototype.some.call(x.options, function (o) { return o.value === 'point'; });
            });
            if (rxTypeSel.length) throw new Error('接收端类型（阵列库）下拉仍存在');
            // —— ④ 同类型声源自动编号 + 删除后重排 ——
            API.addSourceLib('diesel_sub'); API.addSourceLib('diesel_sub');
            var same = STx.sources.filter(function (x) { return Sx.baseName(x) === '常规潜艇' && x.autoName !== false; });
            if (same.length < 2) throw new Error('自动命名的常规潜艇应 ≥2 个，实际 ' + same.length);
            same.forEach(function (x, i) { if (x.name !== '常规潜艇' + (i + 1)) throw new Error('同类型编号不连续：' + same.map(function (q) { return q.name; }).join('/')); });
            UIx.A.delSource(STx.sources.indexOf(same[same.length - 1]));
            var same2 = STx.sources.filter(function (x) { return Sx.baseName(x) === '常规潜艇' && x.autoName !== false; });
            same2.forEach(function (x, i) { if (x.name !== '常规潜艇' + (i + 1)) throw new Error('删除后重编号失败：' + same2.map(function (q) { return q.name; }).join('/')); });
            // —— ⑤ 接收单元自动编号 + 选中式参数表 ——
            API.addReceiverLib('point'); API.addReceiverLib('point');
            var rpSame = STx.receivers.filter(function (x) { return ARx.baseName(x) === '单点监测接收机' && x.autoName !== false; });
            if (rpSame.length < 2) throw new Error('自动命名的单点接收机应 ≥2 个，实际 ' + rpSame.length);
            rpSame.forEach(function (x, i) { if (x.name !== '单点监测接收机' + (i + 1)) throw new Error('接收单元编号失败：' + rpSame.map(function (q) { return q.name; }).join('/')); });
            var form = document.getElementById('rx-form'), empty = document.getElementById('rx-empty');
            if (!form || form.style.display === 'none') throw new Error('添加接收单元后应自动选中并显示参数表');
            var rows = document.querySelectorAll('#panel-rx .list .list-item');
            rows[rows.length - 1].click();
            if (form.style.display !== 'none') throw new Error('取消选中后接收参数表应收起');
            if (!empty || empty.style.display === 'none') throw new Error('未选中时应显示接收单元占位说明');
            rows[rows.length - 1].click();
            if (form.style.display === 'none') throw new Error('重新选中后接收参数表未显示');
            // —— ⑥ 参数即时生效（无「应用参数修改」按钮）——
            var selIdx = UIx.getSel().rxIdx;
            var nlRow = null, prs = document.querySelectorAll('#panel-rx .param-row');
            for (var q = 0; q < prs.length; q++) {
              var lab = prs[q].querySelector('.param-label');
              if (lab && lab.textContent.indexOf('接收自噪声级') >= 0) { nlRow = prs[q]; break; }
            }
            if (!nlRow) throw new Error('接收自噪声级参数行缺失');
            var nlInp = nlRow.querySelector('.param-input');
            var nl0 = STx.receivers[selIdx].nl;
            nlInp.value = String(nl0 + 3);
            nlInp.dispatchEvent(new Event('change', { bubbles: true }));
            if (Math.abs(STx.receivers[selIdx].nl - (nl0 + 3)) > 1e-6) throw new Error('修改接收自噪声级未即时写入模型：' + STx.receivers[selIdx].nl);
            nlInp.value = String(nl0);
            nlInp.dispatchEvent(new Event('change', { bubbles: true }));
            // —— ⑦ 多接收单元 + 多源：每路都是多源合成；分源谱齐全；波形严格可加 ——
            // 关闭接收自噪声以做**精确**可加性检验（开噪声时 合成 = Σ分源 + 噪声，逐位比较无意义），
            // 检验完恢复原设置并重算，保证不给后续步骤留下被改动的状态。
            var sn0 = STx.view.sigNoise;
            STx.view.sigNoise = false;
            API.runSignal();
            var nR1 = STx.receivers.length;
            if (STx.signalResults.length !== nR1) throw new Error('接收结果路数 ' + STx.signalResults.length + ' ≠ 接收单元 ' + nR1);
            // 当前启用声源数（场景里可能已由前序步骤追加过多艘潜艇，不可硬编码 2）
            var nEn = STx.sources.filter(function (x) { return x.enabled !== false; }).length;
            if (nEn < 2) throw new Error('本步应至少有 2 个启用声源，实际 ' + nEn);
            STx.signalResults.forEach(function (r) { if (r.nSrc !== nEn) throw new Error('「' + r.name + '」应含 ' + nEn + ' 源，实际 nSrc=' + r.nSrc); });
            // 可加性检验选**峰值最大**的一路（影区接收机可能全零）；各分源 sigP 长度可不同
            // （受各自信道 nfft 限制），只在公共重叠区逐位比较
            var r0x = STx.signalResults.reduce(function (a, b) {
              var pa = 0, pb = 0;
              (a.sig.signal || []).forEach(function (v) { pa = Math.max(pa, Math.abs(v)); });
              (b.sig.signal || []).forEach(function (v) { pb = Math.max(pb, Math.abs(v)); });
              return pb > pa ? b : a;
            }, STx.signalResults[0]);
            if (!r0x.parts || !r0x.parts.every(function (p) { return p.an && p.an.freq.length > 1; })) throw new Error('逐源频谱（分源谱）缺失');
            var L = r0x.sig.signal.length;
            r0x.parts.forEach(function (p) { if (p.sigP) L = Math.min(L, p.sigP.length); });
            var acc = new Float64Array(L), mx = 0, amp = 0;
            r0x.parts.forEach(function (p) { if (p.sigP) for (var i = 0; i < L; i++) acc[i] += p.sigP[i]; });
            for (var i3 = 0; i3 < L; i3++) { mx = Math.max(mx, Math.abs(r0x.sig.signal[i3] - acc[i3])); amp = Math.max(amp, Math.abs(r0x.sig.signal[i3])); }
            if (!(amp > 0)) throw new Error('可加性检验所选接收机波形全零（' + r0x.name + '）');
            if (!(mx >= 0) || mx > amp * 1e-9) throw new Error('接收波形 ≠ 各源波形之和（' + r0x.name + '，maxΔ/amp=' + mx / amp + '，出现 NaN 说明 sigP 长度/内容异常）');
            STx.view.sigNoise = sn0;
            API.runSignal();
            // 多源明细表（右侧「信号处理设置」）
            var box = document.querySelector('#panel-sig .sig-srcs');
            if (!box || box.textContent.indexOf('各声源贡献') < 0) throw new Error('多源贡献明细表未渲染');
            if (box.querySelectorAll('.kv-line').length !== nEn) throw new Error('多源明细表条目数异常：' + box.querySelectorAll('.kv-line').length + ' ≠ ' + nEn);
            var msg = '按钮精简 ✓ · 接收库 ' + rnames.length + ' 项 ✓ · 编号连续 ✓ · 接收 ' + nR1 + ' 路 × ' + nEn + ' 源 ✓ · 「' + r0x.name + '」Σ分源=总波形（maxΔ/amp=' + (mx / amp).toExponential(1) + '）✓';
            cleanup();
            return msg;
          } catch (e) {
            cleanup();
            throw e;
          }
        });
        /* V6.3：死参数清理 + 物理链路联动
         * ① 五个「改了不起作用」的界面参数必须彻底消失（DOM + 状态）；
         * ② worker 桥接文件已删，不得再挂到 window.OAS 上；
         * ③ 联动：接收单元换型 → 阵元数 / 间距 / 阵型同步（模型 ⇄ 界面双向）；
         * ④ 联动：声源频率 → 全场计算频率（cfg.freq）单向同步。 */
        step('V6.3 死参数清理 + 参数联动（阵型/频率）', function () {
          var STx = window.OAS_STATE, UIx = OAS.UI;
          var srcPanel = document.getElementById('panel-src');
          var rxPanel = document.getElementById('panel-rx');
          var sigPanel = document.getElementById('panel-sig');
          /* 只比对「参数行标签」，不比对整段 textContent —— 声源库说明里本来就有「高航速宽带噪声强」
           * 这类物理描述，整段文本匹配会把它误判成死参数。 */
          var labelsOf = function (panel) {
            if (!panel) return [];
            return Array.prototype.map.call(panel.querySelectorAll('label.param-label'), function (l) {
              return l.textContent.replace(/\s+/g, '');
            });
          };
          var banned = [
            [srcPanel, '匀速直线运动'], [srcPanel, '航速'], [srcPanel, '所属分组'],
            [rxPanel, '阵列跟随平台运动'], [sigPanel, '多源相干叠加']
          ];
          banned.forEach(function (p) {
            var ls = labelsOf(p[0]);
            if (ls.indexOf(p[1]) >= 0) throw new Error('界面仍有死参数「' + p[1] + '」');
          });
          ['srcMotion', 'srcSpeed', 'srcGroup', 'rxFollow', 'rxBeam', 'multiSourceCoherent'].forEach(function (k) {
            if (k in STx.view) throw new Error('状态里仍有死参数 view.' + k);
          });
          // 调度层已精简：只留 chunked 主线程分片（C.run / C.performanceHint），WebWorker 预留通道全部删除
          if (!window.OAS.Compute || typeof window.OAS.Compute.run !== 'function') throw new Error('分片调度层 OAS.Compute.run 缺失');
          ['createBlobWorker', 'attachWorker', 'detachWorker', 'cancelAll', 'workerSupported'].forEach(function (k) {
            if (k in window.OAS.Compute) throw new Error('死接口 OAS.Compute.' + k + ' 仍存在');
          });
          if ('gaussianBeam' in STx.cfg) throw new Error('cfg.gaussianBeam 死字段仍存在');
          if ('profileMode' in STx.env) throw new Error('env.profileMode 死字段仍存在');
          // ③ 接收单元换型联动：拖曳线列阵 64 元 / 0.75 m
          var nRx0 = STx.receivers.length;
          API.addReceiverLib('towed_single');
          try {
            var rIdx = API.sel().rxIdx, rx = STx.receivers[rIdx];
            if (!rx || rx.arrayKey !== 'towed_single') throw new Error('接收单元换型失败：' + (rx && rx.arrayKey));
            if (rx.nElements !== 64 || Math.abs(rx.spacing - 0.75) > 1e-9) throw new Error('换型后阵元参数未跟随库定义：' + rx.nElements + ' 元 / ' + rx.spacing + ' m');
            if (STx.view.rxN !== 64 || Math.abs(STx.view.rxSpacing - 0.75) > 1e-9) throw new Error('界面参数未随换型同步：N=' + STx.view.rxN + ' d=' + STx.view.rxSpacing);
            // 手工改阵元数 → 模型跟随（双向）
            STx.view.rxN = 32;
            API.applyReceiver();
            if (rx.nElements !== 32) throw new Error('手改阵元数未写入模型：' + rx.nElements);
          } finally {
            // 清理：删掉本步新增的接收单元（无论断言成败都要删，否则后续步骤会带着一个空结果接收单元跑）
            UIx.A.delReceiver(STx.receivers.length - 1);
            UIx.getSel().rxIdx = 0;
            if (STx.receivers.length !== nRx0) throw new Error('接收单元清理失败');
          }
          // ④ 声源频率 ⇄ 全场计算频率：走真实 UI 路径（点列表行选中 → 改参数 → applySource）
          var f0 = STx.cfg.freq;
          var prevSel = UIx.getSel().srcIdx;
          var primIdx = STx.sources.findIndex(function (x) { return x.enabled !== false; });
          if (primIdx < 0) primIdx = 0;
          var clickSrc = function (i) {
            var its = document.querySelectorAll('#panel-src .list .list-item');
            if (!its[i]) throw new Error('声源列表行缺失：i=' + i + ' / ' + its.length);
            its[i].click();
          };
          try {
            if (UIx.getSel().srcIdx !== primIdx) clickSrc(primIdx);      // 选中主声源（首行才能带动 cfg.freq）
            if (UIx.getSel().srcIdx !== primIdx) throw new Error('无法选中主声源 idx=' + primIdx);
            STx.view.srcFreq = 361;                                       // = 面板数值框输入 361 后 change 的效果
            API.applySource();
            if (Math.abs(STx.cfg.freq - 361) > 1e-9) throw new Error('主声源频率未联到 cfg.freq：' + STx.cfg.freq);
            if (Math.abs(STx.sources[primIdx].freq - 361) > 1e-9) throw new Error('主声源频率未写入模型：' + STx.sources[primIdx].freq);
            // 反向：传播模型设置改频率 → 主声源频率跟随
            UIx.A.onChange('cfg.freq', 425);
            if (Math.abs(STx.view.srcFreq - 425) > 1e-9) throw new Error('cfg.freq 未反向同步到声源面板：' + STx.view.srcFreq);
            if (Math.abs(STx.sources[primIdx].freq - 425) > 1e-9) throw new Error('cfg.freq 未反向同步到声源模型：' + STx.sources[primIdx].freq);
          } finally {
            UIx.A.onChange('cfg.freq', f0);
            if (prevSel !== primIdx) { if (prevSel < 0) clickSrc(primIdx); else clickSrc(prevSel); }
          }
          return '5 个死参数已删（DOM+状态）✓ · worker 桥接已移除 ✓ · 阵型联动 64 元/0.75 m ⇄ 界面 ✓ · 手改 32 元写入模型 ✓ · 频率 361 Hz → cfg.freq 且 425 Hz 反向同源 ✓';
        });
        /* V6.4：接收时域波形 · 标题栏曲线显示开关（各声源 + 合成总波形）
         * 前置：V6.2 步已合成多源信号（≥2 启用声源 → signalResults[].parts 齐全）。
         * ① 开关组出现在「接收时域波形」标题栏，分源 N 个 + 总波形 1 个；
         * ② 色点颜色两两互异（分源之间 + 与总波形，含与 wave 主色的区分）；
         * ③ 点击写入 ST.view.waveShow（分源 srcs{名:false} / 总波形 total:false）并触发重绘；
         * ④ 全部关闭时波形区给出明确提示（plotMeta 置空且无 JS 错误）；
         * ⑤ 单源 / 非波形页签时开关组隐藏。 */
        step('V6.4 时域波形分源显示开关', function () {
          var STx = window.OAS_STATE;
          API.setPlotMode('wave');
          var r = STx.signalResults[STx.view.sigRx] || STx.signalResults[0];
          if (!r || !r.parts || r.parts.length < 2) throw new Error('本步需多源信号结果（≥2 源），请检查前序步骤');
          var box = document.getElementById('wave-toggles');
          if (!box) throw new Error('标题栏缺少 #wave-toggles 开关容器');
          if (box.style.display === 'none') throw new Error('多源时域波形下开关组未显示');
          var chips = box.querySelectorAll('.wave-tgl');
          if (chips.length !== r.parts.length + 1) throw new Error('开关数应为 分源 ' + r.parts.length + ' + 总波形 1，实际 ' + chips.length);
          // ② 色点两两互异
          var colors = Array.prototype.map.call(chips, function (c) { return c.querySelector('.dot').style.background; });
          var uniq = {}; colors.forEach(function (c) { uniq[c] = (uniq[c] || 0) + 1; });
          var dups = Object.keys(uniq).filter(function (k) { return uniq[k] > 1; });
          if (dups.length) throw new Error('开关色点存在重复颜色（分源曲线与总波形须明显区分）：' + colors.join(' | '));
          var totChip = box.querySelector('[data-wtot]');
          if (!totChip) throw new Error('合成总波形开关缺失');
          if (totChip.textContent.indexOf('合成总波形') < 0) throw new Error('总波形开关文案异常：' + totChip.textContent);
          if (STx.view.waveShow.total !== true) throw new Error('waveShow.total 默认应为 true');
          try {
            // ③ 关第一个分源 → 状态 + 样式 + 重绘
            //    注意：每次 click 都会重建开关组，旧的 NodeList 立即失效，必须逐次重查
            var p0 = r.parts[0].name;
            box.querySelector('.wave-tgl:not([data-wtot])').click();
            if (STx.view.waveShow.srcs[p0] !== false) throw new Error('分源开关点击未写入 waveShow.srcs');
            var c2 = box.querySelectorAll('.wave-tgl');
            if (!c2[0].classList.contains('off')) throw new Error('关闭的分源开关未标记 off');
            if (API.plotMeta() === null) throw new Error('只关一个分源不应清空图（总波形仍在）');
            // ④ 关总波形 → 仅剩分源仍可绘；再逐个关其余分源 → 全关提示（plotMeta 置空）
            box.querySelector('[data-wtot]').click();
            if (STx.view.waveShow.total !== false) throw new Error('总波形开关点击未写入 waveShow.total');
            if (!box.querySelector('[data-wtot]').classList.contains('off')) throw new Error('关闭的总波形开关未标记 off');
            for (var k = 1; k < r.parts.length; k++) {
              box.querySelectorAll('.wave-tgl:not([data-wtot])')[k].click();
            }
            if (API.plotMeta() !== null) throw new Error('全部开关关闭后 plotMeta 应为空（波形区应为提示文案）');
          } finally {
            // ⑤ 恢复：直接复位 waveShow 并重绘（开关组随重绘重建为全开状态），避免污染后续绘图步骤
            STx.view.waveShow = { total: true, srcs: {} };
            API.redrawPlots();
            if (STx.view.waveShow.total !== true) throw new Error('恢复失败：waveShow 未复位');
            var anyOff = box.querySelector('.wave-tgl.off');
            if (anyOff) throw new Error('恢复后仍有开关处于关闭态');
          }
          // ⑤ 非信号页签 → 开关组隐藏；V6.6 起频谱 / 时频 / 多途到达页签也显示
          //   （分源开关从时域波形推广到四张信号图 —— 见 V6.6 断言步）
          API.setPlotMode('slice');
          if (box.style.display !== 'none') throw new Error('声场切面页签下开关组应隐藏');
          API.setPlotMode('spec');
          if (box.style.display === 'none') throw new Error('频谱页签下分源开关应显示（V6.6 起推广到四张信号图）');
          API.setPlotMode('wave');
          if (box.style.display === 'none') throw new Error('切回时域波形页签后开关组未恢复显示');
          return '开关 ' + chips.length + ' 个（' + r.parts.length + ' 分源 + 总波形）✓ · 色点两两互异 ✓ · 分源/总波形开关写入状态并重绘 ✓ · 全关出提示 ✓ · 切面页签隐藏、频谱页签显示（V6.6）✓';
        });
        /* ================= V6.5：重跑清空 / 逐源守护 / 近邻等幅 / 指向连续 / 深度钳制 =================
         * 用户在 V6.4 上报告两条硬伤：
         *  ① 多次改声源位置后，某些声源的接收时域波形变成一条直线（偶尔、莫名）；
         *  ② 两个设置相同、位置很近（到接收单元距离极接近）的声源，接收幅度差很大。
         * 四条断言分别把「每批结果从零重建」「逐源波形非零且随参数变化」「指向上游的
         * 不可靠幅度锚点已被场强锚定顶替」「指向性扇缘阶跃已改为平滑滚降」固化下来。 */
        step('V6.5 重跑清空旧结果 + 改动参数即时生效（无残影 / 无直线）', function () {
          var STx = window.OAS_STATE;
          var srcs = STx.sources.filter(function (s) { return s.enabled; });
          if (srcs.length < 2) throw new Error('本步需 ≥2 启用声源（前置步骤应已有多源设置）');
          var rxIdx = (STx.view.sigRx >= 0 && STx.view.sigRx < STx.receivers.length) ? STx.view.sigRx : 0;
          STx.view.sigRx = rxIdx;
          var old = STx.signalResults;
          if (!old || !old.length) throw new Error('前置步骤应已产生信号结果');
          var oldCopy = old.slice();
          var s0 = srcs[0], d0 = s0.depth;
          // ① 改一个声源深度：徽标必须立刻提示"图上仍是上次结果"
          s0.depth = d0 + 6;
          API.redrawPlots();
          var bg = document.getElementById('stale-badge');
          if (!bg) throw new Error('标题栏缺少 #stale-badge（参数过期提示）');
          if (bg.hidden) throw new Error('声源深度改动后未出现参数过期徽标');
          var badgeTxt = bg.textContent.trim();
          // ② 重跑：结果数组必须重建（不是往旧数组里 push/覆盖）
          API.runSignal();
          if (STx.signalResults === old) throw new Error('runSignal 未重建结果数组（旧批次残影）');
          if (!STx.signalResults.length) throw new Error('重跑后无信号结果');
          for (var i = 0; i < STx.signalResults.length; i++) {
            if (oldCopy.indexOf(STx.signalResults[i]) >= 0) throw new Error('结果数组仍含上一批次对象（第 ' + i + ' 路）');
          }
          // ③ 参数确实进了本次计算：cfg 快照取到最新声源深度、徽标复位
          if (Math.abs(STx.cfg.srcDepth - srcs[0].depth) > 1e-6) throw new Error('cfg.srcDepth 未取最新声源深度：' + STx.cfg.srcDepth + ' vs ' + srcs[0].depth);
          if (!bg.hidden) throw new Error('重跑后参数过期徽标未消失');
          // ④ 逐源守护：每个分源的波形都不得是"一条直线"，且各路都有实际到达
          var r = STx.signalResults[rxIdx];
          if (!r || !r.parts || r.parts.length < 2) throw new Error('多源下分批明细缺失');
          var mm = [];
          for (var q = 0; q < r.parts.length; q++) {
            var p = r.parts[q];
            if (!p.sigP) throw new Error('声源「' + p.name + '」分源波形缺失');
            var nz = 0, pk = 0;
            for (var k = 0; k < p.sigP.length; k++) { var v = Math.abs(p.sigP[k]); if (v > 1e-12) nz++; if (v > pk) pk = v; }
            if (!p.arrivals || !p.arrivals.length) throw new Error('声源「' + p.name + '」无到达（直线波形）：zr=' + p.zr + ' shadow=' + p.shadow);
            if (!nz || !(pk > 0)) throw new Error('声源「' + p.name + '」分源波形全零（直线）：到达 ' + p.arrivals.length + ' 条、zr=' + p.zr);
            mm.push(p.name + ' ' + nz + ' 点/' + p.arrivals.length + ' 到达');
          }
          s0.depth = d0;   // 恢复现场
          return '改深度 → 徽标「' + badgeTxt + '」· 重跑：数组重建 ' + oldCopy.length + '→' + STx.signalResults.length + ' 路、徽标复位 · 逐源非零：' + mm.join(' · ');
        });
        step('V6.5 同型近邻声源等幅（ΔR=20 m，接收级差 < 3 dB）', function () {
          var STx = window.OAS_STATE, G = OAS.Geo;
          var srcs = STx.sources.filter(function (s) { return s.enabled; });
          if (srcs.length < 2) throw new Error('本步需 ≥2 启用声源');
          var rxIdx = (STx.view.sigRx >= 0 && STx.view.sigRx < STx.receivers.length) ? STx.view.sigRx : 0;
          STx.view.sigRx = rxIdx;
          var rx = STx.receivers[rxIdx];
          var a = srcs[0], b = srcs[1];
          var keepB = JSON.parse(JSON.stringify({
            lon: b.lon, lat: b.lat, depth: b.depth, type: b.type, wave: b.wave, sl: b.sl,
            freq: b.freq, bandwidth: b.bandwidth, pulseWidth: b.pulseWidth, pri: b.pri,
            directivity: b.directivity, sectorDeg: b.sectorDeg, dirTiltDeg: b.dirTiltDeg,
            lineLevel: b.lineLevel, lines: b.lines, spec: b.spec === undefined ? null : b.spec
          }));
          var cohOld = STx.view.sigCoherent;
          try {
            // b 完全照抄 a 的发射设置（同型号同设置），位置放到 a 的同一方位、距离 +20 m
            ['type', 'wave', 'sl', 'freq', 'bandwidth', 'pulseWidth', 'pri', 'depth',
              'directivity', 'sectorDeg', 'dirTiltDeg', 'lineLevel'].forEach(function (k) { b[k] = a[k]; });
            b.lines = JSON.parse(JSON.stringify(a.lines || []));
            if (a.spec) b.spec = JSON.parse(JSON.stringify(a.spec)); else delete b.spec;
            var bear = G.radialBearing(a.lon, a.lat, rx.lon, rx.lat);   // a→rx 的方位与距离
            var back = bear.az + Math.PI;                                 // rx→a 的方向
            var want = bear.range + 20;
            var pt = G.polarToLonLat(rx.lon, rx.lat, back, want);
            // polarToLonLat 的米/度按 rx 纬度换算，与 radialBearing 有 0.1% 量级的球面差 →
            // 按实测距离做一次比例修正（线性映射，一次即收敛到 1 m 内）
            var got0 = G.radialBearing(pt.lon, pt.lat, rx.lon, rx.lat).range;
            if (Math.abs(got0 - want) > 1) pt = G.polarToLonLat(rx.lon, rx.lat, back, want * want / got0);
            b.lon = pt.lon; b.lat = pt.lat;
            var chk = G.radialBearing(b.lon, b.lat, rx.lon, rx.lat);
            if (Math.abs(chk.range - want) > 1.5) throw new Error('近邻源布放误差过大：' + chk.range.toFixed(1) + ' m（目标 ' + want.toFixed(1) + ' m）');
            API.runSignal();
            var r = STx.signalResults[rxIdx];
            if (!r || !r.parts || r.parts.length < 2) throw new Error('近邻源结果缺失');
            var pa = null, pb = null;
            for (var i = 0; i < r.parts.length; i++) {
              if (r.parts[i].name === a.name) pa = r.parts[i];
              if (r.parts[i].name === b.name) pb = r.parts[i];
            }
            if (!pa || !pb) throw new Error('近邻源分批明细未对上：' + r.parts.map(function (p) { return p.name; }).join('/'));
            if (!pa.an || !pb.an) throw new Error('逐源谱级缺失');
            var la = pa.an.levelDB, lb = pb.an.levelDB, dc = Math.abs(la - lb);
            var tlA = pa.tlPoint, tlB = pb.tlPoint;
            if (!isFinite(la) || !isFinite(lb)) throw new Error('接收级异常：' + la + ' / ' + lb);
            /* 相干模式下几 dB 的残差是**真实的多途干涉**：两条同功率的信号相位分布不同，
             * 相干相加后的 RMS 本来就会起伏 —— 这一项不该被抹平（抹平等于丢物理）。
             * 但量级必须收敛：旧版（Δn 抽签 + 单格取 TL）在 ΔR=20 m 时能差 10 dB 以上。 */
            if (dc > 6) throw new Error('相干模式下同型近邻源幅度差 ' + dc.toFixed(2) + ' dB（ΔR=20 m，应 < 6 dB，旧版残留为 10 dB 以上）：' + la.toFixed(2) + ' vs ' + lb.toFixed(2) + ' dB ｜ TL ' + (isFinite(tlA) ? tlA.toFixed(2) : '—') + '/' + (isFinite(tlB) ? tlB.toFixed(2) : '—') + ' dB ｜ 到达 ' + pa.arrivals.length + '/' + pb.arrivals.length + ' 条');
            /* 真正检验"幅度取自声场还是取自几何抽签"的是**非相干功率**：关掉相干叠加，
             * 逐源功率只由 TL 决定 → 两个近邻源应几乎相等（< 1.5 dB）。 */
            STx.view.sigCoherent = false;
            API.runSignal();
            var r2 = STx.signalResults[rxIdx], qa = null, qb = null;
            for (var j = 0; j < r2.parts.length; j++) {
              if (r2.parts[j].name === a.name) qa = r2.parts[j];
              if (r2.parts[j].name === b.name) qb = r2.parts[j];
            }
            var lq = qa.an.levelDB, lr = qb.an.levelDB, dp = Math.abs(lq - lr);
            if (dp > 1.5) throw new Error('非相干功率下同型近邻源仍差 ' + dp.toFixed(2) + ' dB（ΔR=20 m，应 < 1.5 dB）：' + lq.toFixed(2) + ' vs ' + lr.toFixed(2) + ' dB');
            return 'A/B 到接收 ' + bear.range.toFixed(1) + ' / ' + (bear.range + 20).toFixed(1) + ' m'
              + ' · 非相干功率 ' + lq.toFixed(2) + ' / ' + lr.toFixed(2) + ' dB（差 ' + dp.toFixed(2) + ' dB）'
              + ' · 相干叠加 ' + la.toFixed(2) + ' / ' + lb.toFixed(2) + ' dB（差 ' + dc.toFixed(2) + ' dB，多途干涉）'
              + ' · TL ' + (isFinite(tlA) ? tlA.toFixed(2) : '—') + '/' + (isFinite(tlB) ? tlB.toFixed(2) : '—') + ' dB';
          } finally {
            // 恢复 b 的设置与位置、恢复相干开关，并重跑一次回到一致状态
            STx.view.sigCoherent = cohOld;
            Object.keys(keepB).forEach(function (k) {
              if (k === 'spec') { if (keepB.spec === null) delete b.spec; else b.spec = keepB.spec; }
              else b[k] = keepB[k];
            });
            API.runSignal();
          }
        });
        step('V6.5 发射指向性：扇缘平滑滚降（无阶跃）+ 近邻源方位微变不跳变', function () {
          var O = OAS.Source;
          var s = ST.sources[0];
          var keep = { d: s.directivity, w: s.sectorDeg, t: s.dirTiltDeg };
          try {
            s.directivity = 'sector'; s.sectorDeg = 60; s.dirTiltDeg = 0;
            var D2R = Math.PI / 180;
            var d0 = O.directivityDB(s, 0), dEdge = O.directivityDB(s, 29.5 * D2R), dEdge2 = O.directivityDB(s, 30.5 * D2R);
            var dIn = O.directivityDB(s, 40 * D2R), dFar = O.directivityDB(s, 62 * D2R);
            // 扇缘 30° 处 C0 连续：跨缘 1° 的跳变必须 < 1 dB（旧版是 -3 → -25 dB 阶跃）
            var jump = Math.abs(dEdge2 - dEdge);
            if (!(jump < 1)) throw new Error('扇缘 30° 处仍有阶跃：29.5° ' + dEdge.toFixed(2) + ' → 30.5° ' + dEdge2.toFixed(2) + ' dB（Δ=' + jump.toFixed(2) + ' dB）');
            // 过渡带内单调下降，一个半扇宽外饱和 -25 dB
            if (!(dIn < dEdge && dIn > -25)) throw new Error('过渡带 40° 处不在 (-25,-3) 之间：' + dIn.toFixed(2) + ' dB');
            if (Math.abs(dFar + 25) > 1e-6) throw new Error('62° 外应饱和 -25 dB：' + dFar.toFixed(2));
            // 两个近邻源方位差 1°（远小于过渡带宽度）→ 增益差 < 1.5 dB
            var dAz1 = O.directivityDB(s, 34 * D2R), dAz2 = O.directivityDB(s, 35 * D2R);
            if (Math.abs(dAz1 - dAz2) > 1.5) throw new Error('方位 1° 变化导致指向增益跳变 ' + Math.abs(dAz1 - dAz2).toFixed(2) + ' dB');
            return '主瓣 ' + d0.toFixed(2) + ' dB · 29.5°/30.5° 跨缘跳变 ' + jump.toFixed(3) + ' dB · 40° ' + dIn.toFixed(2) + ' dB · 62° ' + dFar.toFixed(2) + ' dB · 34°/35° 差 ' + Math.abs(dAz1 - dAz2).toFixed(3) + ' dB';
          } finally {
            s.directivity = keep.d; s.sectorDeg = keep.w; s.dirTiltDeg = keep.t;
          }
        });
        step('V6.5 接收深度越界（埋在海底里）按贴底钳制，波形不归零', function () {
          var STx = window.OAS_STATE, G = OAS.Geo;
          var rxIdx = (STx.view.sigRx >= 0 && STx.view.sigRx < STx.receivers.length) ? STx.view.sigRx : 0;
          STx.view.sigRx = rxIdx;
          var rx = STx.receivers[rxIdx], keepD = rx.depth;
          try {
            rx.depth = 9999;                 // 一定比该区海底深 → 旧版必然 0 条本征声线 → 直线
            API.runSignal();
            var r = STx.signalResults[rxIdx];
            if (!r || !r.parts) throw new Error('越界深度下无结果');
            var detail = [], atBed = 0;
            for (var i = 0; i < r.parts.length; i++) {
              var p = r.parts[i];
              var src = null;
              for (var j = 0; j < STx.sources.length; j++) if (STx.sources[j].name === p.name) src = STx.sources[j];
              if (!src) throw new Error('分源「' + p.name + '」在声源列表中找不到');
              if (!(p.zr < 9999)) throw new Error('声源「' + p.name + '」接收深度未钳制：zr=' + p.zr);
              var bf = G.makeBathyFn(STx.region, src.lon, src.lat, p.az, { maxR: STx.cfg.maxRange });
              var zBed = bf(p.R);
              // 钳制目标 = 海底上方 0.5 m。容差 5 m：这里重算的海底深度与本步内部用的
              // 各源 cfg（maxR 可能不同）存在米级取样差异，只要求"贴在海底附近"。
              if (Math.abs(p.zr - (zBed - 0.5)) <= 5) atBed++;
              var nz = 0;
              if (p.sigP) for (var k = 0; k < p.sigP.length; k++) if (Math.abs(p.sigP[k]) > 1e-12) nz++;
              if (!p.arrivals.length || !nz) throw new Error('声源「' + p.name + '」贴底后波形仍为零（直线）：到达 ' + p.arrivals.length + ' 条、非零样点 ' + nz + '、zr=' + p.zr.toFixed(1) + ' m、海底 ' + zBed.toFixed(1) + ' m');
              detail.push(p.name + ' zr=' + p.zr.toFixed(1) + '/海底 ' + zBed.toFixed(1) + ' m·' + p.arrivals.length + ' 到达·' + nz + ' 点');
            }
            if (!atBed) throw new Error('没有一路被钳制到海底上方 0.5 m（9999 m 应全部越界）：' + detail.join(' · '));
            return '越界 9999 m → ' + detail.join(' · ') + '（贴底接收，波形仍非零）';
          } finally {
            rx.depth = keepD;
            API.runSignal();
          }
        });
        /* ================= V6.6：纵轴量纲切换 + 分源开关推广到四张信号图 =================
         * 需求（1）：时域波形纵轴要能在「声压 μPa / 声压级 dB / 接收电压 V」之间切换；
         *   电压换算要求接收单元带灵敏度 M（dB re 1 V/μPa）。
         * 需求（2）：频谱 / 时频 / 多途到达也要有与时域波形一样的分源显示开关。 */
        step('V6.6 时域波形纵轴量纲切换（μPa / dB / V，电压按接收灵敏度换算）', function () {
          var STx = window.OAS_STATE;
          API.setPlotMode('wave');
          var r = STx.signalResults[STx.view.sigRx] || STx.signalResults[0];
          if (!r) throw new Error('前置步骤应已产生信号结果');
          var ub = document.getElementById('wave-unit');
          if (!ub || ub.style.display === 'none') throw new Error('波形页签下纵轴量纲开关未显示');
          var btns = ub.querySelectorAll('button[data-wu]');
          if (btns.length !== 3) throw new Error('量纲按钮应为 3 个（μPa/dB/V），实际 ' + btns.length);
          // 逐档断言：纵轴标签 + 每条可见曲线的峰值/极值 = 该路信号按当前量纲的精确换算
          // （三种量纲都是逐点单调变换：max 对应 max|p|、min 对应 -max|p| 或 dB 的最小值）
          var rx = STx.receivers[r.rxIdx !== undefined ? r.rxIdx : STx.view.sigRx] || STx.receivers[0];
          var M = (rx && isFinite(rx.sens)) ? rx.sens : -200;
          var gPa = 1e6 * Math.pow(10, M / 20);                 // V/Pa
          var vPkAll = 0, pks = [];
          for (var i = 0; i < (r.parts || [ { sigP: r.sig.signal } ]).length; i++) {
            var sig = (r.parts ? r.parts[i].sigP : r.sig.signal);
            var pk = 0;
            for (var k = 0; k < sig.length; k++) pk = Math.max(pk, Math.abs(sig[k]));
            pks.push(pk);
            vPkAll = Math.max(vPkAll, pk * gPa);
          }
          var sc = vPkAll < 1e-3 ? 1e6 : (vPkAll < 1 ? 1e3 : 1);
          var unit = sc === 1e6 ? 'μV' : (sc === 1e3 ? 'mV' : 'V');
          var cases = [
            ['pa', '声压 (μPa)', 1e6, 1e6],
            ['spl', '声压级 (dB re 1 μPa)', 0, null],
            ['volt', '接收电压 (' + unit + ')', gPa * sc, null]
          ];
          var out = [];
          var oldZoom = STx.view.zoomByMode && STx.view.zoomByMode.wave;
          // 先从默认档切走、埋一个放大窗，再切回 —— 保证这次点击是真正的「变档」
          ub.querySelector('button[data-wu="spl"]').click();
          STx.view.zoomByMode.wave = { x0: 0, x1: 0.1 };
          ub.querySelector('button[data-wu="pa"]').click();
          if (STx.view.zoomByMode.wave) throw new Error('切换量纲后旧的纵轴放大窗未作废');
          try {
            for (var ci = 0; ci < cases.length; ci++) {
              var bb = ub.querySelector('button[data-wu="' + cases[ci][0] + '"]');
              if (!bb) throw new Error('缺少 ' + cases[ci][0] + ' 按钮');
              bb.click();
              var pm = API.plotInfo();
              if (!pm || !pm.series || !pm.series.length) throw new Error(cases[ci][0] + ' 档下波形未绘制');
              if (pm.yLabel !== cases[ci][1]) throw new Error(cases[ci][0] + ' 纵轴标签应为「' + cases[ci][1] + '」，实际「' + pm.yLabel + '」');
              if (cases[ci][0] === 'pa' || cases[ci][0] === 'volt') {
                var fac = cases[ci][2];
                for (var si = 0; si < pm.series.length; si++) {
                  var s = pm.series[si];
                  var nm = s.label, want = NaN;
                  for (var q = 0; q < (r.parts || []).length; q++) if (r.parts[q].name === nm) want = pks[q] * fac;
                  if (isNaN(want)) continue;   // 合成总波形 = 各源相干叠加，峰值不可先验预言，只校验分源
                  var got = Math.max(Math.abs(s.min || 0), Math.abs(s.max || 0));
                  if (!(got > 0) || Math.abs(got - want) / want > 0.01) {
                    throw new Error(cases[ci][0] + ' 档曲线「' + nm + '」峰值 ' + got + ' 与期望 ' + want + ' 偏差超过 1%（换算系数错）');
                  }
                }
              } else {
                // spl 档：所有曲线 ≤ 130 dB 且 ≥ 显示下限 −20 dB
                var FLOOR = -20;
                for (var si2 = 0; si2 < pm.series.length; si2++) {
                  var s2 = pm.series[si2];
                  if (s2.max > 130) throw new Error('spl 档出现异常大值 ' + s2.max);
                  if (s2.min < FLOOR - 1e-6) throw new Error('spl 档低于显示下限：' + s2.min);
                }
              }
              out.push(cases[ci][0] + '→' + pm.yLabel);
            }
          } finally {
            STx.view.zoomByMode.wave = oldZoom;
            var bpa = ub.querySelector('button[data-wu="pa"]');
            if (bpa) bpa.click();
            API.redrawPlots();
          }
          // 灵敏度即时联动：走面板链路改 view.rxSens → applyReceiver → 模型 → 电压峰值精确 ×2（6 dB）
          var before = (function () {
            ub.querySelector('button[data-wu="volt"]').click();
            return API.plotInfo().series[0].max;
          })();
          var keepS = (rx && isFinite(rx.sens)) ? rx.sens : -200;
          STx.view.rxSens = keepS + 6;
          API.applyReceiver();
          API.redrawPlots();
          if (rx.sens !== keepS + 6) throw new Error('view.rxSens 未写入接收单元（applyReceiver 链路断）');
          var after = API.plotInfo().series[0].max;
          STx.view.rxSens = keepS;
          API.applyReceiver();
          API.redrawPlots();
          ub.querySelector('button[data-wu="pa"]').click();
          if (Math.abs(after / before - 2) > 0.01) throw new Error('灵敏度 +6 dB 后电压峰值应 ×2：' + before + ' → ' + after);
          return '三档 ' + out.join(' · ') + ' ✓ · 切档作废旧放大窗 ✓ · 灵敏度 +6 dB → 电压峰值 ×2（' + before.toFixed(2) + '→' + after.toFixed(2) + ' ' + unit + '）✓';
        });
        step('V6.6 分源开关推广：频谱（多选）/ 时频（单选）/ 多途到达（按源过滤+着色）', function () {
          var STx = window.OAS_STATE;
          var r = STx.signalResults[STx.view.sigRx] || STx.signalResults[0];
          if (!r || !r.parts || r.parts.length < 2) throw new Error('本步需 ≥2 源的信号结果');
          // ① 到达必须带源标记（多途按源过滤 / 着色的数据基础）
          for (var i = 0; i < r.arrivals.length; i++) {
            if (!r.arrivals[i].src) throw new Error('第 ' + i + ' 条到达未标记所属声源');
          }
          var box = document.getElementById('wave-toggles');
          // ② spec：关掉一个源 → 曲线数 −1
          API.setPlotMode('spec'); API.redrawPlots();
          var n0 = API.plotMeta().nSeries;
          box.querySelector('.wave-tgl[data-wname]').click();
          var n1 = API.plotMeta().nSeries;
          if (n1 !== n0 - 1) throw new Error('频谱关掉一个源后曲线数应 ' + (n0 - 1) + '，实际 ' + n1);
          box.querySelector('.wave-tgl[data-wname]').click();   // 恢复
          // ③ arrival：关掉一个源 → 到达条数减少；颜色 = 源色
          API.setPlotMode('arrival'); API.redrawPlots();
          var a0 = API.plotMeta().nItems;
          box.querySelector('.wave-tgl[data-wname]').click();
          var a1 = API.plotMeta().nItems;
          if (!(a1 < a0)) throw new Error('多途关掉一个源后到达条数未减少：' + a0 + ' → ' + a1);
          box.querySelector('.wave-tgl[data-wname]').click();
          // ④ tf：单选 —— 点第一个源 → sel 记住它、按钮高亮；点「合成」→ 回到 total
          API.setPlotMode('tf'); API.redrawPlots();
          var chips = box.querySelectorAll('.wave-tgl');
          if (chips.length !== r.parts.length + 1) throw new Error('tf 开关数应为 ' + (r.parts.length + 1) + '，实际 ' + chips.length);
          var srcChips = box.querySelectorAll('.wave-tgl:not([data-wtot])');
          srcChips[0].click();
          var sel = (STx.view.srcVis.tf || {}).sel;
          if (sel !== r.parts[0].name) throw new Error('tf 单选未写入 srcVis.tf.sel：' + sel + '（期望 ' + r.parts[0].name + '）');
          var hi = box.querySelectorAll('.wave-tgl.on');
          if (hi.length !== 1 || hi[0].textContent.indexOf(r.parts[0].name) < 0) throw new Error('tf 选中项未高亮');
          box.querySelector('[data-wtot]').click();
          if ((STx.view.srcVis.tf || {}).sel !== 'total') throw new Error('tf 点「合成」未回到 total');
          // ⑤ 状态互不串扰：wave 关掉源A 不影响 spec
          STx.view.waveShow = { total: true, srcs: {} };
          STx.view.srcVis = { spec: { total: true, srcs: {} }, tf: { total: true, srcs: {}, sel: 'total' }, arrival: { total: true, srcs: {} } };
          API.redrawPlots();
          return '到达标记源 ✓ · spec 曲线 ' + n0 + '→' + n1 + ' ✓ · arrival 到达 ' + a0 + '→' + a1 + ' ✓ · tf 单选「' + r.parts[0].name + '」→合成 ✓';
        });
        /* ================= V6.7：海洋环境噪声（Wenz/Knudsen 谱）+ 可调几何扩展 n·log r ================= */
        step('V6.7 海洋环境噪声：海况谱选择 / 编辑器 / 叠加功率标定', function () {
          var STx = window.OAS_STATE, E = window.OAS.Env, SE = window.OAS.SpecEditor;
          var n = STx.env.noise;
          if (!n || !n.spec || !n.spec.knots || n.spec.knots.length < 5) throw new Error('env.noise 默认谱缺失');
          // ① 面板：海况下拉 + 航运下拉 + 编辑器按钮都在环境面板
          var envPanel = document.getElementById('panel-env');
          var sels = Array.prototype.slice.call(envPanel.querySelectorAll('select'));
          var ssSel = sels.find(function (x) { return Array.prototype.some.call(x.options, function (o) { return o.textContent.indexOf('海况') >= 0; }); });
          if (!ssSel) throw new Error('环境面板缺少「海况（风生噪声）」下拉');
          var shipSel = sels.find(function (x) { return Array.prototype.some.call(x.options, function (o) { return o.textContent.indexOf('航运') >= 0; }); });
          if (!shipSel) throw new Error('环境面板缺少「航运密度」下拉');
          var edBtn = Array.prototype.some.call(envPanel.querySelectorAll('button'), function (b) { return b.textContent.indexOf('海洋噪声谱编辑器') >= 0; });
          if (!edBtn) throw new Error('环境面板缺少「海洋噪声谱编辑器」按钮');
          // ② 面板联动：选海况 5 → 谱重置为该档预设（1 kHz 处 ≈ 68.5+复合，68~69 dB）
          ssSel.value = '5';
          ssSel.dispatchEvent(new Event('change'));
          if (n.seaState !== 5) throw new Error('海况下拉未写入 env.noise.seaState：' + n.seaState);
          if (n.custom) throw new Error('重选海况后 custom 应复位');
          var k1k = null;
          for (var q = 0; q < n.spec.knots.length; q++) if (n.spec.knots[q][0] === 1000) k1k = n.spec.knots[q][1];
          if (!(k1k > 68 && k1k < 69)) throw new Error('海况 5 预设 1 kHz 谱级异常：' + k1k);
          // ③ 编辑器（ambient 模式）：标题 / NL 卡 / 线谱模板隐藏
          API.editEnvNoise();
          if (!SE.isOpen()) throw new Error('环境噪声谱编辑器未打开');
          var title = document.querySelector('#spe-root .spe-title').textContent.trim();
          if (title.indexOf('海洋环境噪声谱编辑器') < 0) throw new Error('编辑器标题不对：' + title);
          var nlK = document.querySelector('#spe-root #spe-sl').closest('.spe-card').querySelector('.k').textContent;
          if (nlK.indexOf('总噪声级') < 0) throw new Error('NL 卡文案不对：' + nlK);
          var tplCard = document.querySelector('#spe-root .spe-tpl').closest('.spe-card');
          if (tplCard.style.display !== 'none') throw new Error('环境噪声模式应隐藏舰船线谱物理模板');
          SE.close();
          // ④ 叠加功率标定：开噪声前后功率差 = 谱积分（±0.5 dB）
          var keepSigNoise = STx.view.sigNoise;
          STx.view.sigNoise = false;
          n.on = false;
          API.runSignal();
          var r0 = STx.signalResults[0];
          var p0 = 0; for (var i0 = 0; i0 < r0.sig.signal.length; i0++) p0 += r0.sig.signal[i0] * r0.sig.signal[i0];
          p0 /= r0.sig.signal.length;
          n.on = true;
          API.runSignal();
          var r1 = STx.signalResults[0];
          var p1 = 0; for (var i1 = 0; i1 < r1.sig.signal.length; i1++) p1 += r1.sig.signal[i1] * r1.sig.signal[i1];
          p1 /= r1.sig.signal.length;
          var target = Math.pow(10, E.noiseTotalLevel(n.spec) / 10) * 1e-12;
          var dBE = 10 * Math.log10((p1 - p0) / target);
          if (Math.abs(dBE) > 0.5) throw new Error('环境噪声叠加功率偏差 ' + dBE.toFixed(2) + ' dB（应 ±0.5）');
          // 恢复现场
          n.on = false; n.seaState = 2; n.shipping = 'moderate';
          n.spec = E.noisePresetSpec(2, 'moderate');
          STx.view.sigNoise = keepSigNoise;
          API.runSignal();
          return '海况下拉联动 ✓ · 编辑器 ambient 模式 ✓ · 叠加功率偏差 ' + dBE.toFixed(2) + ' dB（NL=' + E.noiseTotalLevel(n.spec).toFixed(1) + ' dB 档）';
        });
        step('V6.7 可调几何扩展 n·log r（15log r 介于柱面与球面之间，系数可调）', function () {
          var STx = window.OAS_STATE, P = window.OAS.Prop;
          // ① 单元：换算系数数学正确
          var mCyl = P.spreadMul({ spreading: 'cylindrical' }, 1000);
          var mSph = P.spreadMul({ spreading: 'spherical' }, 1000);
          var m15 = P.spreadMul({ spreading: 'custom', spreadN: 15 }, 1000);
          var mWant = Math.pow(1000, -0.5);
          if (Math.abs(mCyl - 1) > 1e-12) throw new Error('柱面系数应为 1：' + mCyl);
          if (Math.abs(mSph - 0.001) > 1e-12) throw new Error('球面系数应为 1e-3：' + mSph);
          if (Math.abs(m15 - mWant) / mWant > 1e-9) throw new Error('15log r 系数应为 1000^-0.5：' + m15);
          // ② 面板：切到「可调扩展」后扩展系数行显示、柱面档隐藏
          var grp = document.querySelector('#panel-model .dyn-group');
          if (!grp) throw new Error('传播面板缺少扩展系数参数组');
          var keepSp = STx.cfg.spreading, keepN = STx.cfg.spreadN;
          window.OAS.UI.refresh();
          if (grp.style.display !== 'none') throw new Error('柱面档下扩展系数行应隐藏');
          STx.cfg.spreading = 'custom'; STx.cfg.spreadN = 15;
          window.OAS.UI.refresh();
          if (grp.style.display === 'none') throw new Error('可调扩展档下扩展系数行未显示');
          // ③ 信号级 TL 排序：柱面 < 15log r < 球面（多源 parts 的逐源 TL）
          var r2 = STx.signalResults[0];
          if (!r2 || !r2.parts || r2.parts.length < 2) throw new Error('本步需 ≥2 源的信号结果（前置步骤应有多源）');
          var tlOf = function () { return STx.signalResults[0].parts[0].tlPoint; };
          var t15 = null;
          var tlCyl, tlSph;
          STx.cfg.spreading = 'cylindrical';
          API.runSignal(); tlCyl = tlOf();
          STx.cfg.spreading = 'custom'; STx.cfg.spreadN = 15;
          API.runSignal(); t15 = tlOf();
          STx.cfg.spreading = 'spherical';
          API.runSignal(); tlSph = tlOf();
          if (!(tlCyl < t15 && t15 < tlSph)) throw new Error('TL 排序异常：柱面 ' + tlCyl.toFixed(1) + ' / 15log r ' + t15.toFixed(1) + ' / 球面 ' + tlSph.toFixed(1));
          var dMid = t15 - tlCyl, dTop = tlSph - t15;
          if (!(dMid > 2 && dTop > 2)) throw new Error('扩展档间距过小：' + dMid.toFixed(1) + ' / ' + dTop.toFixed(1) + ' dB');
          // 恢复现场
          STx.cfg.spreading = keepSp; STx.cfg.spreadN = keepN;
          API.runSignal();
          return 'spreadMul 数学 ✓ · 系数行动态显隐 ✓ · TL 柱面 ' + tlCyl.toFixed(1) + ' < 15log r ' + t15.toFixed(1) + ' < 球面 ' + tlSph.toFixed(1) + ' dB（+' + dMid.toFixed(1) + '/+' + dTop.toFixed(1) + '）';
        });
        /* ================= V7.1：被探范围（以声源为原点的声呐方程判定） ================= */
        step('V7.4 被探范围：独立成图（512×256 红可探/黄临界/绿盲区 + 平滑过渡 + 黑细线 + 2D 同步）+ 声源原点', function () {
          var STx = window.OAS_STATE, G = window.OAS.Geo;
          // ① 绘图区标签条不再有「探测覆盖」页签；板块③按钮改名为「被探范围」
          var tab = document.querySelector('#plot-tabs button[data-plot="coverage"]');
          if (tab) throw new Error('绘图区仍残留「探测覆盖」页签');
          var covBtn = document.getElementById('btn-core-cov');
          if (!covBtn) throw new Error('板块③（声场分析）缺少「被探范围」工具按钮');
          if (covBtn.textContent.indexOf('被探范围') < 0) throw new Error('按钮未改名为「被探范围」：' + covBtn.textContent);
          if (STx.view.showCoverage) throw new Error('showCoverage 默认应为关闭');
          // V7.3：旧的「色罩不透明度」滑杆与 API 已整体删除（分区色恒为全不透明同色系着色）；
          // V7.5：以「图幅不透明度」形式重新引入（covAlpha / fieldAlpha 两份，默认 1），
          //       但控件是新的 #rng-plot-alpha，旧的 #rng-cov-alpha / setCovAlpha 仍必须不存在
          if (document.getElementById('rng-cov-alpha')) throw new Error('旧的不透明度滑杆应已删除（V7.3）');
          if (typeof API.setCovAlpha !== 'undefined') throw new Error('setCovAlpha API 应已删除（V7.3）');
          if (!('covAlpha' in STx.view) || STx.view.covAlpha !== 1) throw new Error('V7.5 应有 view.covAlpha 且默认 1：' + STx.view.covAlpha);
          // ② 显式接管声呐方程参数（前序步骤可能改过），打开被探范围
          var keep = { sdt: STx.sonar.dt, ssl: STx.sonar.sl, snl: STx.sonar.nl, sdi: STx.sonar.di, auto: STx.sonar.auto };
          STx.sonar.auto = false;
          STx.sonar.sl = 160; STx.sonar.nl = 55; STx.sonar.di = 0; STx.sonar.dt = 20;
          API.coverageToggle(true);
          if (!STx.view.showCoverage || !covBtn.classList.contains('on')) throw new Error('被探范围开关状态异常');
          if (!STx.coverage || !STx.classify) throw new Error('开启后未自动计算被探范围');
          var ci = API.covInfo();
          if (!ci || !ci.grid || !ci.grid.src) throw new Error('被探范围缺少声源归属（cov.src）');
          var ent = STx.fieldList[STx.view.fieldSrc] || STx.fieldList[0];
          if (ci.grid.src.name !== ent.src.name) throw new Error('覆盖声源与切面声源不一致');
          // ③ 声源原点语义（用户需求核心，两道决定性判据）：
          //    a. 接收站无关性：V7.0 的互易性口径以接收站为原点（接收站一动，圆环图案跟着变）；
          //       V7.1 被探范围只取决于声源 + 环境 + 检测参数 —— 把接收站挪到 30 km 外重算，
          //       逐格 SNR 与分区必须**逐位不变**。
          //    b. 近探远盲（对影区 / 会聚区物理鲁棒）：近源环带（2~4 km、8 方位）最优 SNR ≥ 有效 DT，
          //       且近源最优显著高于远场最差（≥12 dB 对比度）；再以近/远中点 DT 验证分区
          //       —— 近源环带大面积可探、远场存在盲格。不用质心 / 距离单调断言 —— 真实深海
          //       声场沿单方位有影区与会聚区，可探格呈环带分布会把质心拉远（物理正确，非口径错误）。
          var rx0 = STx.receivers[0];
          var keepRx = { lon: rx0.lon, lat: rx0.lat };
          var src = ent.src; // 中心性判定用的声源（=当前被探声源）
          var TWd = Math.max(1, (src.bandwidth || 1) * (STx.view.sigT || 1));
          var dtEff = OAS.Sonar.effectiveDT(STx.sonar.dt, STx.sonar.pfa, TWd);
          var cls0 = Array.from(STx.classify.cls);
          var snr0 = Array.from(STx.coverage.snr);
          var srcFar = G.polarToLonLat(src.lon, src.lat, 100 * Math.PI / 180, 30000);
          rx0.lon = +srcFar.lon.toFixed(5); rx0.lat = +srcFar.lat.toFixed(5);
          API.computeCoverage();
          var covB = STx.coverage, clsB = STx.classify;
          if (!covB || !clsB) throw new Error('接收站无关性前置：覆盖结果缺失');
          if (covB.snr.length !== snr0.length) throw new Error('被探范围网格规模随接收站移动而改变');
          for (var k2 = 0; k2 < snr0.length; k2++) {
            if ((clsB.cls[k2] | 0) !== (cls0[k2] | 0)) throw new Error('分区随接收站移动而改变（第 ' + k2 + ' 格 ' + cls0[k2] + '→' + clsB.cls[k2] + '，V7.0 互易性口径残留？）');
            var a2 = snr0[k2], b2 = covB.snr[k2];
            if (isFinite(a2) || isFinite(b2)) {
              if (a2 !== b2) throw new Error('SNR 随接收站移动而变化（第 ' + k2 + ' 格 ' + a2 + ' → ' + b2 + '）');
            }
          }
          var nearBest = -Infinity, nearCnt = 0;
          for (var az2 = 0; az2 < 8; az2++) for (var ri = 0; ri < 2; ri++) {
            var pp = G.polarToLonLat(src.lon, src.lat, az2 * Math.PI / 4, 2000 + ri * 2000);
            var bedP = OAS.Geo.depthAt(STx.region, pp.lon, pp.lat);
            if (!isFinite(bedP) || bedP < STx.sonar.targetDepth) continue;
            var vv = API.snrAtPoint(pp.lon, pp.lat, STx.sonar.targetDepth);
            if (isFinite(vv)) { nearCnt++; if (vv > nearBest) nearBest = vv; }
          }
          if (nearCnt < 4) throw new Error('近源环带（2~4 km）有效采样点过少：' + nearCnt);
          if (nearBest < dtEff) throw new Error('近源环带最优 SNR ' + nearBest.toFixed(1) + ' < 有效 DT ' + dtEff.toFixed(1) + ' —— 近探被破坏');
          // 远场对比度：多环带采样（24~42 km）取最差 SNR——近源最优必须显著高于远场最差
          //（不用「固定 DT 下远场必盲」断言：深海良好传播场景在低 DT 下全域可探属物理正确；
          //  近探远盲的本质是 SNR 随距离衰减，用对比度刻画才对任意场景鲁棒）
          var farWorst = Infinity, farCnt = 0;
          for (var rf = 0; rf < 4; rf++) for (var az3 = 0; az3 < 12; az3++) {
            var pf = G.polarToLonLat(src.lon, src.lat, az3 * Math.PI / 6, 24000 + rf * 6000);
            var bedF = OAS.Geo.depthAt(STx.region, pf.lon, pf.lat);
            if (!isFinite(bedF) || bedF < STx.sonar.targetDepth) continue;
            var vf = API.snrAtPoint(pf.lon, pf.lat, STx.sonar.targetDepth);
            if (isFinite(vf)) { farCnt++; if (vf < farWorst) farWorst = vf; }
          }
          if (farCnt < 6) throw new Error('远场环带（24~42 km）有效采样点过少：' + farCnt);
          if (!(nearBest > farWorst + 12)) throw new Error('近探远盲对比度不足：近源最优 ' + nearBest.toFixed(1) + ' dB，远场最差 ' + farWorst.toFixed(1) + ' dB（差 < 12 dB）');
          // 用近/远中点作为「近可探、远有盲」的 DT 证据：分类结果必须同时含近源可探格与远场盲格
          STx.sonar.dt = Math.round((nearBest + farWorst) / 2);
          API.computeCoverage();
          var covM = STx.coverage, clsM = STx.classify;
          var nearDet = 0, farBld = 0;
          for (var az4 = 0; az4 < 8; az4++) {
            var pn = G.polarToLonLat(src.lon, src.lat, az4 * Math.PI / 4, 3000);
            var gi = covM.lons.reduce(function (bI, lo, iI) { return Math.abs(lo - pn.lon) < Math.abs(covM.lons[bI] - pn.lon) ? iI : bI; }, 0);
            var gj = covM.lats.reduce(function (bJ, la, jJ) { return Math.abs(la - pn.lat) < Math.abs(covM.lats[bJ] - pn.lat) ? jJ : bJ; }, 0);
            if (!covM.oor[gj * covM.n + gi] && clsM.cls[gj * covM.n + gi] === 2) nearDet++;
          }
          for (var rf2 = 0; rf2 < 4; rf2++) for (var az5 = 0; az5 < 12; az5++) {
            var pbl = G.polarToLonLat(src.lon, src.lat, az5 * Math.PI / 6, 24000 + rf2 * 6000);
            var gj2 = covM.lats.reduce(function (bJ, la, jJ) { return Math.abs(la - pbl.lat) < Math.abs(covM.lats[bJ] - pbl.lat) ? jJ : bJ; }, 0);
            var gi2 = covM.lons.reduce(function (bI, lo, iI) { return Math.abs(lo - pbl.lon) < Math.abs(covM.lons[bI] - pbl.lon) ? iI : bI; }, 0);
            if (!covM.oor[gj2 * covM.n + gi2] && clsM.cls[gj2 * covM.n + gi2] === 0) farBld++;
          }
          if (nearDet < 4) throw new Error('中点 DT 下近源环带应大面积可探：' + nearDet + '/8');
          if (farBld < 1) throw new Error('中点 DT 下远场应存在盲格');
          rx0.lon = keepRx.lon; rx0.lat = keepRx.lat;
          API.computeCoverage();
          // ④ 自适应 DT（切面抽样 75% 分位）：三区齐全 + DT 抬高盲区单调扩大
          function snrRangeAt(fn, n1, n2) {
            var a = Infinity, b = -Infinity;
            for (var i1 = 0; i1 < n1; i1++) for (var j1 = 0; j1 < n2; j1++) {
              var v2 = fn(i1, j1);
              if (isFinite(v2)) { if (v2 < a) a = v2; if (v2 > b) b = v2; }
            }
            return [a, b];
          }
          var g0 = API.sliceGeom();
          if (!g0 || !g0.valid) throw new Error('切面几何无效');
          var zTopS = STx.field.depths[STx.field.depths.length - 1];
          var rMaxF = STx.field.ranges[STx.field.ranges.length - 1];
          var azr2 = g0.azDeg * Math.PI / 180;
          var rgL = snrRangeAt(function (i1, j1) {
            var r1 = g0.rMin + (g0.rMax - g0.rMin) * i1 / 23;
            if (Math.abs(r1) > rMaxF * 1.000001) return NaN;
            var p2 = G.polarToLonLat(g0.anchor.lon, g0.anchor.lat, azr2, r1);
            var z1 = zTopS * j1 / 11;
            var bed2 = OAS.Geo.depthAt(STx.region, p2.lon, p2.lat);
            if (!isFinite(bed2) || z1 > bed2) return NaN;
            return API.snrAtPoint(p2.lon, p2.lat, z1);
          }, 24, 12);
          if (!isFinite(rgL[0]) || !(rgL[1] > rgL[0] + 12)) throw new Error('切面 SNR 动态范围不足：' + rgL);
          STx.sonar.dt = rgL[0] + (rgL[1] - rgL[0]) * 0.75;
          API.computeCoverage();
          var si = API.coreSliceInfo();
          if (!si || !si.cov) throw new Error('垂直切面纹理缺少被探范围图');
          if (!si.cov.standalone) throw new Error('被探范围图缺 standalone 标记（独立成图）');
          if (!(si.cov.nBlind > 0 && si.cov.nDetect > 0)) throw new Error('切面内分区不完整：' + JSON.stringify(si.cov));
          if (!(si.cov.blindSegs > 0 && si.cov.detectSegs > 0)) throw new Error('切面内缺少分区界线（DT / DT−6）');
          if (si.cov.nx !== 512 || si.cov.ny !== 256) throw new Error('被探范围图应为 512×256 逐像素（独立成图）：' + si.cov.nx + '×' + si.cov.ny);
          // V7.4：语义三色（红可探 / 黄临界 / 绿盲区）+ 跨 12 dB 平滑过渡 + 黑色细实线界限
          if (si.cov.scheme !== 'red-detect/yellow-crit/green-blind') throw new Error('配色方案不是 V7.4 语义三色：' + si.cov.scheme);
          if (si.cov.smooth !== true) throw new Error('分区色缺平滑过渡标记');
          if (si.cov.lineColor !== '#0a0d12') throw new Error('分区界限不是黑色细实线：' + si.cov.lineColor);
          if (!(si.cov.nCrit > 0)) throw new Error('三类分区不齐（临界区为空）：' + JSON.stringify(si.cov));
          // 三色配色的数值正确性：Sonar.covColor 必须在 DT−12..DT 上单调由绿经黄过渡到红
          var cG = OAS.Sonar.covColor(si.cov.dt - 20, si.cov.dt), cY = OAS.Sonar.covColor(si.cov.dt - 6, si.cov.dt), cR = OAS.Sonar.covColor(si.cov.dt + 2, si.cov.dt);
          if (!(cG[1] > cG[0] && cG[1] > cG[2])) throw new Error('盲区端应为绿色：' + cG);
          if (!(cY[0] > 200 && cY[1] > 150 && cY[2] < 120)) throw new Error('临界线应为黄色：' + cY);
          if (!(cR[0] > 190 && cR[1] < 110 && cR[2] < 110)) throw new Error('可探端应为红色：' + cR);
          // V7.6：插值改 HSV 色相环后，中间色恒为高饱和黄绿/橙，不再是 RGB 直线中点（橄榄色）。
          // 判据改为「绿占优 + 高饱和」，不再依赖 R 通道单调（绿→黄段 R 恒为 0~255 的平台）
          var cM = OAS.Sonar.covColor(si.cov.dt - 9, si.cov.dt);
          var satOf = function (c) { var mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]); return mx <= 0 ? 0 : (mx - mn) / mx; };
          if (!(cM[1] > 150 && cM[1] > cM[0] && cM[1] > cM[2])) throw new Error('绿→黄过渡不是连续渐变：' + cM);
          if (!(satOf(cM) > 0.75)) throw new Error('绿→黄中间色饱和度偏低（发灰）：' + cM + ' S=' + satOf(cM).toFixed(2));
          // V7.4：颜色条换成三段语义图例（红可探 / 黄临界 / 绿盲区，明确标注）
          var cbL = API.coreCbar();
          if (cbL.title.indexOf('被探范围') < 0) throw new Error('颜色条未切换为被探范围图例：' + cbL.title);
          if (cbL.max.indexOf('可探') < 0 || cbL.mid !== '临界' || cbL.min.indexOf('盲区') < 0)
            throw new Error('颜色条三段标注错误：' + cbL.max + ' | ' + cbL.mid + ' | ' + cbL.min);
          var gradFlat = cbL.gradient.split(' ').join('');   // 'rgb(0, 210, 106)' -> 'rgb(0,210,106)'
          // V7.6：三段锚点改高饱和纯色（正红/鲜黄/鲜绿），且色标加密到 11 点跟随 HSV 曲线
          if (gradFlat.indexOf('0,210,106') < 0 || gradFlat.indexOf('255,212,0') < 0 || gradFlat.indexOf('255,30,30') < 0)
            throw new Error('颜色条渐变不是绿→黄→红（V7.6 锚点色）：' + cbL.gradient);
          if (cbL.gradient.split('rgb(').length - 1 < 11)
            throw new Error('颜色条色标未加密（应 ≥ 11 个，否则中间段又按 sRGB 直线插值而发浑）：' + cbL.gradient);
          if (cbL.max.indexOf(si.cov.dt.toFixed(1)) < 0) throw new Error('颜色条未标出当前 DT：' + cbL.max + '（DT=' + si.cov.dt + '）');
          // V7.4：下栏 2D 主图同步切换（标题 + SNR 读数 + 黑线等值线）
          API.setPlotMode('slice');
          API.redrawPlots();
          var pm1 = API.plotInfo();
          if (pm1.title.indexOf('被探范围分区') < 0) throw new Error('2D 主图标题未切换为被探范围图：' + pm1.title);
          if (pm1.valueLabel !== 'SNR') throw new Error('2D 读数标签应为 SNR：' + pm1.valueLabel);
          if (!pm1.covContours || pm1.covContours.lineColor !== '#0a0d12') throw new Error('2D 分区界限不是黑线：' + JSON.stringify(pm1.covContours));
          var b0 = si.cov.nBlind;
          STx.sonar.dt = STx.sonar.dt + 6;
          API.computeCoverage();
          var si2 = API.coreSliceInfo();
          if (!(si2.cov.nBlind > b0)) throw new Error('DT 抬高后切面内盲区应扩大：' + b0 + ' → ' + si2.cov.nBlind);
          // ⑤ 浮层：被探范围面板出现 + V7.4 检测阈 DT 滑条（与评估参数双向同步）
          var flt = document.getElementById('cov-float');
          if (!flt || flt.style.display === 'none') throw new Error('被探范围浮层未显示');
          var rngDT = document.getElementById('rng-cov-dt');
          if (!rngDT) throw new Error('浮层缺少「检测阈 DT」滑条');
          // 注意：以**当前** sonar.dt 为基准（si.cov.dt 是 ④ 步抬高 6 dB 之前的旧值，
          // 用它当基准会把 DT 调低，断言方向就反了）
          var dtNow = STx.sonar.dt;
          var blindBefore = API.covInfo().slice.nBlind;
          var dtTarget = Math.round((dtNow + 4) * 4) / 4;   // setCovDT 量化到 0.25 dB
          API.setCovDT(dtTarget);
          if (Math.abs(STx.sonar.dt - dtTarget) > 1e-6) throw new Error('DT 滑条未写入 sonar.dt：' + STx.sonar.dt + ' vs ' + dtTarget);
          var panelDT = window.OAS.UI._rows.filter(function (r) { return r.path === 'sonar.dt'; })[0];
          if (panelDT && Math.abs(parseFloat(panelDT.r._input.value) - STx.sonar.dt) > 1e-6)
            throw new Error('评估面板 DT 未同步：' + panelDT.r._input.value + ' vs ' + STx.sonar.dt);
          if (!(API.covInfo().slice.nBlind > blindBefore)) throw new Error('DT 抬高后盲区未扩大：' + blindBefore + ' → ' + API.covInfo().slice.nBlind);
          API.setCovDT(si.cov.dt);
          // 恢复现场
          STx.sonar.auto = keep.auto; STx.sonar.dt = keep.sdt; STx.sonar.sl = keep.ssl; STx.sonar.nl = keep.snl; STx.sonar.di = keep.sdi;
          API.computeCoverage();
          return '声源原点（接收站挪 30 km 逐位不变）✓ · 近探远盲（近源最优 ' + nearBest.toFixed(1) + ' / 远场最差 ' + farWorst.toFixed(1) + ' dB；中点 DT 下近环可探 ' + nearDet + '/8、远场盲格 ' + farBld + '）✓ · 独立成图 512×256 可探' + si.cov.nDetect + '/临界' + si.cov.nCrit + '/盲区' + si.cov.nBlind + ' ✓ · 红黄绿语义三色+平滑过渡 ✓ · 黑细线界线 ' + (si.cov.blindSegs + si.cov.detectSegs) + ' 段 ✓ · 颜色条三段图例（' + cbL.max + '｜' + cbL.mid + '｜' + cbL.min + '）✓ · 2D 同步+SNR 读数 ✓ · DT+6 → ' + si2.cov.nBlind + ' 单调 ✓ · 浮层 DT 滑条双向同步 ✓';
        });
        step('V7.4 被探范围：互斥恢复 + 口径一致 + 水平语义三色图 + 2D 同步 + 多源切换', function () {
          var STx = window.OAS_STATE;
          if (!STx.view.showCoverage) API.coverageToggle(true);
          // ① 三维海面不再有覆盖贴图：旧 coreCoverageInfo 接口已删除，新口径经 covInfo 暴露
          if (typeof API.coreCoverageInfo !== 'undefined') throw new Error('旧海面覆盖贴图接口应已删除');
          if (typeof API.covInfo !== 'function') throw new Error('缺少 covInfo API');
          // ② snrAtPoint 与覆盖网格逐点一致（同一声呐方程口径，插值路径相同）
          var cov = STx.coverage;
          if (!cov) throw new Error('本步前置：被探范围结果缺失');
          var n = cov.n, maxd = 0, checked = 0;
          for (var t = 0; t < 6; t++) {
            var i = Math.floor(n * (0.15 + 0.14 * t)), j = Math.floor(n / 2);
            var v1 = API.snrAtPoint(cov.lons[i], cov.lats[j], STx.sonar.targetDepth);
            var v2 = cov.snr[j * n + i];
            if (isFinite(v1) && isFinite(v2)) { var d = Math.abs(v1 - v2); if (d > maxd) maxd = d; checked++; }
          }
          if (checked < 3) throw new Error('有效比对点不足：' + checked);
          if (maxd > 0.01) throw new Error('snrAtPoint 与被探范围网格口径不一致：Δ=' + maxd);
          // ③ 水平切面同样独立成图（standalone 512×256，同色系 SNR 范围）
          STx.view.sliceType = 'horizontal';
          API.redraw3D();
          var siH = API.coreSliceInfo();
          if (!siH || !siH.cov) throw new Error('水平切面缺少被探范围图');
          if (!siH.cov.standalone) throw new Error('水平被探范围图缺 standalone 标记');
          if (siH.cov.nx !== 512 || siH.cov.ny !== 256) throw new Error('水平被探范围图应为 512×256：' + siH.cov.nx + '×' + siH.cov.ny);
          if (!(siH.cov.nBlind + siH.cov.nCrit + siH.cov.nDetect > 0)) throw new Error('水平切面分区全空');
          if (siH.cov.scheme !== 'red-detect/yellow-crit/green-blind' || siH.cov.lineColor !== '#0a0d12') throw new Error('水平切面配色/界线不符合 V7.4：' + JSON.stringify(siH.cov));
          STx.view.sliceType = 'vertical';
          API.redraw3D();
          // ④ 2D 声场切面：整幅被探范围图 + 白色分区界线等值线（plotMeta.covContours）
          API.setPlotMode('slice');
          API.redrawPlots();
          var pm = API.plotInfo();
          if (!pm.covContours) throw new Error('2D 声场切面缺少被探范围等值线（plotMeta.covContours）');
          if (!(pm.covContours.blind > 0)) throw new Error('2D 切面缺少盲区轮廓段');
          if (!pm.covContours.standalone) throw new Error('2D 被探范围图缺 standalone 标记');
          if (pm.title.indexOf('被探范围分区') < 0) throw new Error('2D 主图标题未切换为被探范围图：' + pm.title);
          // ⑤ 多源切换：浮层逐源查看（切换声源后覆盖归属与切面声场同步换源）
          var ci0 = API.covInfo();
          if (ci0.nSrc > 1) {
            var other = -1;
            STx.fieldList.forEach(function (e) { if (e.srcIdx !== ci0.srcIdx) other = e.srcIdx; });
            if (other >= 0 && API.covSelectSource(other)) {
              var ci1 = API.covInfo();
              if (ci1.srcIdx !== other) throw new Error('声源切换未生效');
              if (!STx.coverage.src || STx.coverage.src.name !== ci1.srcName) throw new Error('切换后覆盖声源未更新');
              API.covSelectSource(ci0.srcIdx);
            }
          }
          // ⑥ 关闭 → 分区图整幅撤下、恢复 TL/SPL 声场（两张图互斥）；再开启供后续步骤
          API.coverageToggle(false);
          if (STx.view.showCoverage) throw new Error('被探范围开关未关闭');
          var siOff = API.coreSliceInfo();
          if (siOff.cov) throw new Error('关闭后被探范围图应撤下');
          var cbOff = API.coreCbar();
          if (cbOff.title.indexOf('被探范围') >= 0) throw new Error('关闭后颜色条仍是 SNR 色标：' + cbOff.title);
          if (cbOff.title.indexOf('TL') < 0 && cbOff.title.indexOf('SPL') < 0 && cbOff.title.indexOf('声压级') < 0) throw new Error('关闭后颜色条未恢复声场色标：' + cbOff.title);
          var pmOff = API.plotInfo();
          if (pmOff.title.indexOf('被探范围') >= 0) throw new Error('关闭后 2D 标题仍是被探范围图');
          if (pmOff.valueLabel === 'SNR') throw new Error('关闭后 2D 读数仍是 SNR');
          API.coverageToggle(true);
          return '互斥恢复 ✓（TL 色条「' + cbOff.title + '」）· 口径一致 Δ=' + maxd.toFixed(4) + ' dB（' + checked + ' 点）· 水平语义三色图 512×256（可探' + siH.cov.nDetect + '/临界' + siH.cov.nCrit + '/盲区' + siH.cov.nBlind + '）✓ · 2D 同步 盲' + pm.covContours.blind + ' 段 ✓ · 多源切换 ✓';
        });
        step('V7.2 海面图开关（与海底图同款交互，两板块共用）', function () {
          var STx = window.OAS_STATE;
          var btn3 = document.getElementById('btn-sea-3d'), btnC = document.getElementById('btn-sea-core');
          if (!btn3 || !btnC) throw new Error('两板块缺「海面图」按钮');
          if (btn3.textContent.indexOf('海面') < 0) throw new Error('按钮文案错误：' + btn3.textContent);
          var si = API.seaInfo();
          if (si.sea !== true || si.seaCore !== true || si.view !== true) throw new Error('海面默认应显示：' + JSON.stringify(si));
          if (!btn3.classList.contains('on') || !btnC.classList.contains('on')) throw new Error('默认按钮未点亮');
          // API 关闭 → 两渲染器同步隐藏、按钮同步熄灭
          if (API.seaSurfaceToggle(false) !== false) throw new Error('关闭返回值异常');
          si = API.seaInfo();
          if (si.sea !== false || si.seaCore !== false || si.view !== false) throw new Error('两视图海面未隐藏：' + JSON.stringify(si));
          if (btn3.classList.contains('on') || btnC.classList.contains('on')) throw new Error('按钮状态未同步');
          // 按钮点击路径（与海底图同款：可选择项，再点恢复）
          btnC.click();
          si = API.seaInfo();
          if (si.seaCore !== true) throw new Error('核心板块按钮点击未恢复海面');
          btn3.click();
          si = API.seaInfo();
          if (si.sea !== false) throw new Error('地形板块按钮点击未隐藏海面');
          btn3.click();
          si = API.seaInfo();
          if (si.sea !== true || si.seaCore !== true) throw new Error('再点未恢复');
          // 随方案保存：view.seaSurface 进 pack（unpack 恢复由方案往返步骤覆盖）
          var packed = JSON.stringify({ v: STx.view.seaSurface });
          if (packed.indexOf('true') < 0) throw new Error('view.seaSurface 未序列化');
          return '两按钮 + 两渲染器 + API 联动 ✓ · 默认显示 / 可隐藏可恢复 ✓';
        });
        step('V7.2 声源/接收机标识字缩小至坐标轴字号', function () {
          var li = API.labelInfo();
          if (!li.terrain || !li.terrain.labels) throw new Error('labelInfo 缺失');
          var mk = li.terrain.labels, ax = li.terrain.axis;
          if (mk.length < 2) throw new Error('标识字精灵过少：' + mk.length);
          var mkMax = Math.max.apply(null, mk.map(function (s) { return s.sy; }));
          var axTicks = ax.map(function (s) { return s.sy; });
          var axMin = Math.min.apply(null, axTicks), axMax = Math.max.apply(null, axTicks);
          if (!(mkMax <= axMax + 1e-4)) throw new Error('标识字大于坐标轴最大字：' + mkMax + ' vs ' + axMax);
          if (!(mkMax < 0.021)) throw new Error('标识字未缩小（V7.1 及以前为 0.0300）：' + mkMax);
          var same = axTicks.filter(function (v) { return Math.abs(v - mkMax) < 5e-4; }).length;
          if (same < 1) throw new Error('标识字与轴刻度字号无一档一致：' + mkMax + '（轴 ' + axMin + '~' + axMax + '）');
          return '标识字 ' + mkMax.toFixed(4) + ' = 轴刻度档（轴范围 ' + axMin.toFixed(4) + '~' + axMax.toFixed(4) + '）· ' + mk.length + ' 个标识 ✓';
        });
        /* ================= V7.3：三项交互改动 ================= */
        step('V7.3 声场色系下拉框移至声场分析工具行（紧邻声场量选择）', function () {
          var sel = document.getElementById('sel-slice-cmap');
          if (!sel) throw new Error('色系下拉框缺失');
          // 在板块③（声场分析）工具行内；已从下栏 2D 绘图卡头部移走
          if (!sel.closest('#pane-core')) throw new Error('色系下拉框不在声场分析板块工具行');
          if (sel.closest('#card-main')) throw new Error('色系下拉框仍在 2D 绘图卡头部（应移至板块③）');
          var inTools = !!sel.closest('.pane-tools');
          if (!inTools) throw new Error('色系下拉框不在 .pane-tools 工具行内');
          if (sel.options.length < 7) throw new Error('色系选项不足：' + sel.options.length);
          // 切换仍生效（view.cmap 同步 → 三维切面 / 被探范围图 / 2D 全部同色系）
          var c0 = ST.view.cmap;
          var other = Array.prototype.find.call(sel.options, function (o) { return o.value !== c0; });
          sel.value = other.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          if (ST.view.cmap !== other.value) throw new Error('色系切换未生效：' + ST.view.cmap);
          sel.value = c0; sel.dispatchEvent(new Event('change', { bubbles: true }));
          return '位置 = 板块③工具行 ✓ · 已移出 2D 卡头 ✓ · 7 色系切换生效 ✓';
        });
        step('V7.3 三维地形默认打开网格线（随工程保存 / 恢复）', function () {
          var STx = window.OAS_STATE;
          // 默认开：全新打开软件 view.terrainGrid = true（本冒烟自启动至今无人动过该开关）
          if (STx.view.terrainGrid !== true) throw new Error('网格默认应为打开（V7.3）：' + STx.view.terrainGrid);
          var gi = API.terrainGridInfo();
          if (!gi.on) throw new Error('API 网格状态应为开');
          if (!(gi.r3 && gi.r3.on && gi.r3.verts > 0)) throw new Error('三维网格线未生成：' + JSON.stringify(gi.r3));
          if (!document.getElementById('btn-grid-core').classList.contains('on') ||
              !document.getElementById('btn-grid-3d').classList.contains('on')) throw new Error('网格按钮未点亮');
          // 关闭 / 恢复（与 V5.2 交互一致）
          document.getElementById('btn-grid-core').click();
          if (STx.view.terrainGrid === true) throw new Error('点击未关闭网格');
          var gi2 = API.terrainGridInfo();
          if (gi2.r3.on) throw new Error('关闭后网格线仍在');
          document.getElementById('btn-grid-3d').click();
          gi2 = API.terrainGridInfo();
          if (!gi2.on || !gi2.r3.on) throw new Error('另一板块按钮未恢复网格');
          // 随工程序列化（view 整体打包）
          var packed = JSON.stringify({ g: STx.view.terrainGrid });
          if (packed.indexOf('true') < 0) throw new Error('terrainGrid 未随工程序列化');
          return '默认开 ✓（网格 ' + gi.r3.nxLines + '×' + gi.r3.nyLines + ' 线，' + gi.r3.verts + ' 顶点）· 两按钮开/关/恢复 ✓ · 序列化 ✓';
        });
        step('V7.4 选中才显示环/坐标系 + 原点贴模型 + 轴向拖拽 + 越界钳制 + 模型缓存', function () {
          var STx = window.OAS_STATE;
          if (typeof API.markerInfo !== 'function' || typeof API.selectUnit !== 'function') throw new Error('缺少 markerInfo / selectUnit API');
          // ① 未选中：环与坐标系都不出现
          API.selectUnit('src', -1);
          API.selectUnit('rx', -1);
          var mi0 = API.markerInfo().terrain;
          if (!mi0.length) throw new Error('标记缺失');
          if (mi0.some(function (m) { return m.sel || m.gizmo; })) throw new Error('未选中时仍显示高亮环 / 坐标系：' + JSON.stringify(mi0));
          // ② 选中 → 环 + 三轴坐标系，原点落在模型上（不是悬空）
          API.selectUnit('src', 0);
          var s0 = API.markerInfo().terrain.filter(function (m) { return m.kind === 'src' && m.idx === 0; })[0];
          if (!s0 || s0.gizmo !== true || s0.sel !== true) throw new Error('选中声源后坐标系未出现：' + JSON.stringify(s0));
          if (s0.axes.join(',') !== 'x,y,z') throw new Error('坐标系轴不全：' + s0.axes.join(','));
          if (!s0.gizmoOrigin || s0.gizmoOrigin.some(function (v) { return Math.abs(v) > 1e-6; }))
            throw new Error('坐标系原点未落在单元上：' + JSON.stringify(s0.gizmoOrigin));
          if (!(s0.labelAbove > 0.3)) throw new Error('标识字不在单元上方：' + s0.labelAbove);
          var r0c = (API.markerInfo().core || []).filter(function (m) { return m.kind === 'src' && m.idx === 0; })[0];
          if (!r0c || r0c.gizmo !== true) throw new Error('坐标系未同步到声场分析板块');
          // ③ 轴向拖拽：拖 X 轴只变经度、拖 Y(北) 轴只变纬度、拖 Z(深度) 轴只变深度
          API.setStagePane('terrain');
          API.redraw3D();
          var cv = document.querySelector('#viewport3d canvas');
          if (!cv) throw new Error('三维地形画布缺失');
          function M() { return API.markerInfo().terrain.filter(function (m) { return m.kind === 'src' && m.idx === 0; })[0]; }
          function axisDrag(axis, dx, dy) {
            var rect = cv.getBoundingClientRect();
            var g = API.gizmoScreen('src', 0, axis).terrain;
            if (!g || !g.visible) throw new Error('坐标系 ' + axis + ' 轴不可见');
            var b = M();
            cv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: rect.x + g.x, clientY: rect.y + g.y, button: 0 }));
            window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rect.x + g.x + dx, clientY: rect.y + g.y + dy }));
            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect.x + g.x + dx, clientY: rect.y + g.y + dy }));
            var a = M();
            return { b: b, a: a };
          }
          var bx = axisDrag('x', 70, 0);
          if (!(Math.abs(bx.a.lon - bx.b.lon) > 1e-4)) throw new Error('拖 X 轴未改变经度：' + bx.b.lon + ' → ' + bx.a.lon);
          if (Math.abs(bx.a.lat - bx.b.lat) > 1e-6 || Math.abs(bx.a.depth - bx.b.depth) > 0.05)
            throw new Error('拖 X 轴串到了别的坐标：lat ' + bx.a.lat + ' depth ' + bx.a.depth);
          var bz = axisDrag('z', 0, 70);
          if (!(Math.abs(bz.a.lat - bz.b.lat) > 1e-4)) throw new Error('拖 Y(北) 轴未改变纬度：' + bz.b.lat + ' → ' + bz.a.lat);
          if (Math.abs(bz.a.lon - bz.b.lon) > 1e-6) throw new Error('拖 Y(北) 轴串到了经度：' + bz.a.lon);
          var by = axisDrag('y', 0, -60);
          if (!(Math.abs(by.a.depth - by.b.depth) > 0.5)) throw new Error('拖 Z(深度) 轴未改变深度：' + by.b.depth + ' → ' + by.a.depth);
          if (Math.abs(by.a.lon - by.b.lon) > 1e-6 || Math.abs(by.a.lat - by.b.lat) > 1e-6) throw new Error('拖深度轴串到了水平坐标');
          // ④ 模型本体拖拽（原方式保留）+ 越界钳回区域
          var rect2 = cv.getBoundingClientRect();
          var sc2 = API.markerScreen('src', 0).terrain;
          var before = M();
          cv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: rect2.x + sc2.x, clientY: rect2.y + sc2.y, button: 0 }));
          window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rect2.x + sc2.x + 900, clientY: rect2.y + sc2.y }));
          window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect2.x + sc2.x + 900, clientY: rect2.y + sc2.y }));
          var after = M();
          var R = STx.region;
          if (!(after.lon >= R.lonMin && after.lon <= R.lonMax && after.lat >= R.latMin && after.lat <= R.latMax))
            throw new Error('越界拖拽未被钳回：' + after.lon + ',' + after.lat);
          // ⑤ 模型原型缓存：100 次构建（首次建模 + 99 次克隆）必须远快于重复建模
          var M3 = window.OAS.Models3D;
          var sub = M3.buildSource('diesel_sub').group;
          var nMesh = 0;
          sub.traverse(function (o) { if (o.isMesh) nMesh++; });
          if (nMesh < 20) throw new Error('潜艇模型部件过少：' + nMesh);
          var t0 = performance.now();
          for (var i = 0; i < 100; i++) M3.buildSource('nuclear_sub');
          var dtBuild = performance.now() - t0;
          if (dtBuild > 400) throw new Error('100 次构建过慢（缓存未生效？）：' + dtBuild.toFixed(0) + ' ms');
          // 恢复现场：先写 view 代理再 applySource（applySource 是面板→sources 的反向覆盖）
          STx.view.srcLon = before.lon; STx.view.srcLat = before.lat; STx.view.srcDepth = before.depth;
          API.applySource();
          API.setStagePane('terrain');
          return '未选中无环/坐标系 ✓ · 选中后三轴齐全且原点在单元上 ' + JSON.stringify(s0.gizmoOrigin) + ' ✓ · 拖 X 轴仅改经度（' + bx.b.lon.toFixed(3) + '→' + bx.a.lon.toFixed(3) + '）✓ · 拖 Y 轴仅改纬度 ✓ · 拖 Z 轴仅改深度（' + by.b.depth.toFixed(0) + '→' + by.a.depth.toFixed(0) + ' m）✓ · 本体拖拽+越界钳回 ✓ · 模型 ' + nMesh + ' 部件 · 100 次构建 ' + dtBuild.toFixed(0) + ' ms';
        });
        step('V7.4 图例复用（两板块同内容）+ 轴名与单元标识同大 + 默认不选中', function () {
          var STx = window.OAS_STATE;
          // ① 声场分析板块有图例容器，内容与三维地形完全一致（同一套生成逻辑）
          var lgT = document.getElementById('legend-float'), lgC = document.getElementById('legend-float-core');
          if (!lgT || !lgC) throw new Error('缺图例容器（legend-float / legend-float-core）');
          if (lgC.style.display === 'none') throw new Error('声场分析板块图例未显示');
          var tT = lgT.textContent, tC = lgC.textContent;
          if (tT !== tC) throw new Error('两板块图例内容不一致：[' + tT + '] vs [' + tC + ']');
          if (tC.indexOf('图例') < 0 || tC.indexOf('海平面') < 0) throw new Error('图例内容异常：' + tC);
          // 同一位置（右下角）：都用绝对定位、底边偏移相同；声场板块因右侧颜色条整体左移。
          // 用 computedStyle 判断（切到别的板块时该板块 display:none，getBoundingClientRect 全 0 不可用）
          var styleT = getComputedStyle(lgT), styleCore = getComputedStyle(lgC);
          if (styleT.position !== 'absolute' || styleCore.position !== 'absolute') throw new Error('图例不是画布内绝对定位');
          if (parseFloat(styleT.bottom) !== parseFloat(styleCore.bottom)) throw new Error('两板块图例底边偏移不同：' + styleT.bottom + ' vs ' + styleCore.bottom);
          if (!(parseFloat(styleCore.right) > parseFloat(styleT.right))) throw new Error('声场分析板块图例应左移避开颜色条：' + styleCore.right + ' vs ' + styleT.right);
          // ② 轴名（X 东向 / Y 北向 / Z 深度）字号 = 单元标识字（0.62 档）
          var li = API.labelInfo().terrain;
          var names = li.axis.filter(function (a) { return /东向|北向|深度/.test(a.text); });
          if (names.length !== 3) throw new Error('轴名标注不全：' + names.map(function (a) { return a.text; }).join('|'));
          var nmax = Math.max.apply(null, names.map(function (a) { return a.sy; }));
          var mmax = Math.max.apply(null, li.labels.map(function (a) { return a.sy; }));
          if (Math.abs(nmax - mmax) > 1e-4) throw new Error('轴名字号 ' + nmax.toFixed(4) + ' ≠ 单元标识字 ' + mmax.toFixed(4));
          // ③ 默认不选中（打开软件看不到任何高亮环 / 坐标系）
          if (typeof API.selectUnit === 'function') { API.selectUnit('src', -1); API.selectUnit('rx', -1); }
          var mi = API.markerInfo().terrain;
          if (mi.some(function (m) { return m.sel || m.gizmo; })) throw new Error('取消选中后仍残留环 / 坐标系');
          return '两板块图例同内容（' + tC.length + ' 字）· 同处右下角（bottom ' + styleT.bottom + ' / ' + styleCore.bottom + '，声场 right ' + styleCore.right + ' 左移避开颜色条 right ' + styleT.right + '）· 轴名 ' + nmax.toFixed(4) + ' = 标识字 ' + mmax.toFixed(4) + ' ✓ · 默认无选中 ✓';
        });
        step('V7.6 被探范围配色：高饱和纯色锚点 + HSV 色相插值 + 切面贴图 sRGB 色彩空间（不再发灰）', function () {
          var STx = window.OAS_STATE;
          API.setPlotMode('slice');
          if (!STx.view.showCoverage) API.coverageToggle(true);   // 需要被探范围图在场（切面贴图才有 cov 配色）
          if (STx.field && !STx.coverage) API.coverageToggle(true);
          var cc = API.covColors();
          var satOf = function (c) { var mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]); return mx <= 0 ? 0 : (mx - mn) / mx; };
          var find = function (d) { for (var i = 0; i < cc.sample.length; i++) if (cc.sample[i].d === d) return cc.sample[i].rgb; return null; };
          // ① 三锚点色值：正红 / 鲜黄 / 鲜绿（旧值 214,69,65 · 244,190,74 · 56,158,104 是砖红/土黄/灰绿）
          var gG = find(-12), gY = find(-6), gR = find(0);
          if (!gG || Math.abs(gG[0] - 0) > 1 || Math.abs(gG[1] - 210) > 1 || Math.abs(gG[2] - 106) > 1) throw new Error('盲区端不是鲜绿 (0,210,106)：' + gG);
          if (!gY || Math.abs(gY[0] - 255) > 1 || Math.abs(gY[1] - 212) > 1 || Math.abs(gY[2] - 0) > 1) throw new Error('临界端不是鲜黄 (255,212,0)：' + gY);
          if (!gR || Math.abs(gR[0] - 255) > 1 || Math.abs(gR[1] - 30) > 1 || Math.abs(gR[2] - 30) > 1) throw new Error('可探端不是正红 (255,30,30)：' + gR);
          // ② 全线高饱和：HSV 插值保证中间色不掉进灰调（旧 RGB 插值中点饱和度只有 0.5~0.7）
          var minSat = 1, worst = null;
          for (var i = 0; i < cc.sample.length; i++) {
            var sp = satOf(cc.sample[i].rgb);
            if (cc.sample[i].d >= -12 && cc.sample[i].d <= 0 && sp < minSat) { minSat = sp; worst = cc.sample[i]; }
          }
          if (!(minSat > 0.75)) throw new Error('过渡带出现低饱和（发灰）色：' + JSON.stringify(worst) + ' S=' + minSat.toFixed(2));
          // ③ 由绿→黄→红：R 通道单调不降、G 通道先升后降（色相单调递减）
          var prevR = -1, prevG = -1, gPeak = 0;
          for (var k = -12; k <= 0; k += 1) {
            var c = OAS.Sonar.covColor(STx.sonar.dt + k, STx.sonar.dt);
            if (c[0] < prevR - 1) throw new Error('R 通道非单调（绿→红不连续）：k=' + k + ' ' + c);
            prevR = c[0]; gPeak = Math.max(gPeak, c[1]);
          }
          if (!(gPeak > 200 && gR[1] < 60)) throw new Error('G 通道未呈现「中间黄段最高、两端低」：峰值 ' + gPeak);
          // ④ 图例色块必须与内核色值逐字一致（原来图例手工抄色值，改配色后会脱节）
          var sws = Array.prototype.slice.call(document.querySelectorAll('#legend-float-core .sw'));
          var hexOf = function (el) { return (getComputedStyle(el).backgroundColor || '').split(' ').join(''); };
          var hexFlat = function (h) {   // '#ff1e1e' -> 'rgb(255,30,30)'
            var n = parseInt(h.slice(1), 16); return 'rgb(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ')';
          };
          var body = document.getElementById('legend-float-core').innerHTML;
          if (body.indexOf(cc.hex.detect) < 0 || body.indexOf(cc.hex.crit) < 0 || body.indexOf(cc.hex.blind) < 0)
            throw new Error('图例色块未使用内核色值（V7.6 应为 ' + cc.hex.detect + '/' + cc.hex.crit + '/' + cc.hex.blind + '）：' + body.slice(0, 160));
          // ⑤ 切面贴图的色彩空间必须声明为 sRGB，否则 three 会二次编码（0.84 → 0.93）→ 整幅发白
          var ti = API.covTexInfo();
          if (!ti.length) throw new Error('没有找到切面贴图');
          for (var m = 0; m < ti.length; m++) {
            if (ti[m].colorSpace !== 'srgb') throw new Error('切面贴图色彩空间未声明为 sRGB：' + JSON.stringify(ti[m]));
            if (Math.abs(ti[m].opacity - 1) > 1e-6) throw new Error('切面贴图不透明度不是 1（会叠一层底色）：' + ti[m].opacity);
          }
          // ⑥ 颜色条渐变：锚点新色 + 11 个色标（3 点时浏览器按 sRGB 直线插值，中段又发浑）
          var cb = API.coreCbar();
          var gf = cb.gradient.split(' ').join('');
          var nStop = cb.gradient.split('rgb(').length - 1;
          if (gf.indexOf('0,210,106') < 0 || gf.indexOf('255,212,0') < 0 || gf.indexOf('255,30,30') < 0) throw new Error('颜色条锚点色未更新：' + cb.gradient);
          if (nStop < 11) throw new Error('颜色条色标不足 11 个：' + nStop);
          API.coverageToggle(false);
          return '锚点 正红(255,30,30)/鲜黄(255,212,0)/鲜绿(0,210,106) ✓ · 过渡带最低饱和 ' + minSat.toFixed(2) + '（无灰调）✓ · R 单调 / G 中段峰值 ' + gPeak + ' ✓ · 图例色块与内核同值 ✓ · 切面贴图 ' + ti.map(function (t) { return t.w + '×' + t.h + ' ' + t.colorSpace; }).join(',') + ' ✓ · 颜色条 ' + nStop + ' 色标 ✓';
        });
        step('V7.5 图幅不透明度：声场分布图 / 被探范围图 各自可调 · 默认不透明 · 三维与 2D 同步', function () {
          var STx = window.OAS_STATE;
          API.setPlotMode('slice');
          // 前序 V7.4 步骤可能停在「被探范围」状态 —— 先回到声场分布图，否则滑条作用在另一张图上
          if (STx.view.showCoverage) API.coverageToggle(false);
          // 两张图都回到出厂默认（默认不透明）
          STx.view.fieldAlpha = 1; STx.view.covAlpha = 1;
          API.setPlotAlpha(1);
          // ① 控件：存在、可见、范围与步长、默认 100%
          var ctl = API.alphaCtl();
          if (!ctl.shown) throw new Error('不透明度浮层未显示');
          if (ctl.min !== 0.1 || ctl.max !== 1 || ctl.step !== 0.05) throw new Error('滑条范围/步长不符：' + JSON.stringify(ctl));
          if (ctl.value !== 1 || ctl.out !== '100%') throw new Error('默认不是不透明：' + ctl.value + ' / ' + ctl.out);
          // ② 默认三处口径一致：材质 opacity=1、2D alpha=1、状态 field/cov 均为 1
          var pa0 = API.plotAlpha();
          if (pa0.mode !== 'field') throw new Error('应处于声场分布图模式：' + pa0.mode);
          if (pa0.alpha !== 1 || pa0.fieldAlpha !== 1 || pa0.covAlpha !== 1) throw new Error('默认不透明度状态异常：' + JSON.stringify(pa0));
          if (ctl.label !== '声场分布图') throw new Error('滑条标签应为声场分布图：' + ctl.label);
          if (!(pa0.meshes >= 1)) throw new Error('三维切面贴图网格缺失');
          if (Math.abs(pa0.meshOpacity - 1) > 1e-6) throw new Error('切面材质 opacity 应为 1：' + pa0.meshOpacity);
          var pi0 = API.plotInfo();
          if (!pi0 || pi0.alpha !== 1) throw new Error('2D 切面 alpha 应为 1：' + (pi0 && pi0.alpha));
          // ③ 调到 20%：材质与 2D 同步，读数跟着走
          API.setPlotAlpha(0.2);
          var pa1 = API.plotAlpha(), pi1 = API.plotInfo(), ctl1 = API.alphaCtl();
          if (Math.abs(pa1.meshOpacity - 0.2) > 1e-6) throw new Error('三维材质未随动：' + pa1.meshOpacity);
          if (Math.abs(pi1.alpha - 0.2) > 1e-6) throw new Error('2D alpha 未随动：' + pi1.alpha);
          if (ctl1.out !== '20%') throw new Error('读数未随动：' + ctl1.out);
          // ④ 越界钳制 + 5% 量化
          if (API.setPlotAlpha(3) !== 1) throw new Error('上限未钳制到 1');
          if (API.setPlotAlpha(0.01) !== 0.1) throw new Error('下限未钳制到 0.1');
          if (API.setPlotAlpha(0.37) !== 0.35) throw new Error('未量化到 5% 档：' + API.setPlotAlpha(0.37));
          API.setPlotAlpha(0.2);
          // ⑤ 两张图各存一份：被探范围仍是自己的默认 1（不透明），切过去不被声场图的 0.2 污染
          API.coverageToggle(true);
          var pv = API.plotAlpha();
          if (pv.mode !== 'cov') throw new Error('未切到被探范围图');
          if (pv.alpha !== 1 || Math.abs(pv.meshOpacity - 1) > 1e-6) throw new Error('被探范围图应用自己的 covAlpha=1：' + JSON.stringify(pv));
          if (API.alphaCtl().label !== '被探范围图') throw new Error('滑条标签未切为被探范围图：' + API.alphaCtl().label);
          API.setPlotAlpha(0.3);
          var pc = API.plotAlpha();
          if (pc.covAlpha !== 0.3 || pc.fieldAlpha !== 0.2) throw new Error('两图设置互相污染：' + JSON.stringify(pc));
          if (Math.abs(API.plotInfo().alpha - 0.3) > 1e-6) throw new Error('2D 被探范围图未随动：' + API.plotInfo().alpha);
          // ⑥ 切回：恢复声场分布图自己的 0.2
          API.coverageToggle(false);
          var pb = API.plotAlpha();
          if (pb.mode !== 'field' || Math.abs(pb.meshOpacity - 0.2) > 1e-6 || Math.abs(API.alphaCtl().value - 0.2) > 1e-9) throw new Error('切回后未恢复 0.2：' + JSON.stringify(pb));
          // ⑦ 复位到 1（后续步骤按不透明基准走；两张图的键一起复位，避免残留在被探范围那份上）
          API.setPlotAlpha(1);
          STx.view.covAlpha = 1;
          if (Math.abs(API.plotAlpha().meshOpacity - 1) > 1e-6) throw new Error('复位失败');
          return '默认 100%（材质 1 / 2D 1）✓ · 20% 同步（材质 0.2 / 2D 0.2 / 读数 20%）✓ · 钳制 1↔0.1 + 5% 量化 ✓ · 两图各存一份（声场 0.2 / 被探 0.3 互不干扰）✓ · 标签随图切换 ✓';
        });
        step('V4.0 波形框选放大与复位（时域/频谱共用机制）', function () {
          API.setPlotMode('wave');
          var full = API.plotMeta();
          if (!full || !full.box) throw new Error('波形 plotMeta 缺失');
          var fx0 = full.xMin, fx1 = full.xMax;
          if (!(fx1 > fx0)) throw new Error('波形横轴异常：' + fx0 + '~' + fx1);
          var zx0 = fx0 + (fx1 - fx0) * 0.2, zx1 = fx0 + (fx1 - fx0) * 0.5;
          ST.view.zoomByMode.wave = { x0: zx0, x1: zx1 };
          API.redrawPlots();
          var zm = API.plotMeta();
          if (Math.abs(zm.xMin - zx0) > (fx1 - fx0) * 0.01 || Math.abs(zm.xMax - zx1) > (fx1 - fx0) * 0.01) throw new Error('放大窗口未生效：' + zm.xMin.toFixed(3) + '~' + zm.xMax.toFixed(3));
          if (!(zm.xMax - zm.xMin < (fx1 - fx0) * 0.4)) throw new Error('放大后窗口未收窄');
          var btn = document.getElementById('btn-zoom-reset');
          if (!btn) throw new Error('复位按钮缺失');
          btn.click();
          if (ST.view.zoomByMode.wave) throw new Error('复位后放大状态未清除');
          var rm = API.plotMeta();
          if (Math.abs(rm.xMin - fx0) > 1e-9 || Math.abs(rm.xMax - fx1) > 1e-9) throw new Error('复位后横轴未恢复：' + rm.xMin + '~' + rm.xMax);
          return '框选 ' + zx0.toFixed(2) + '~' + zx1.toFixed(2) + ' s 生效 · 复位恢复 ' + fx0.toFixed(2) + '~' + fx1.toFixed(2) + ' s';
        });
        ['slice', 'wave', 'spec', 'tf', 'arrival', 'profile', 'bearing', 'coverage'].forEach(function (m) {
          step('绘图:' + m, function () {
            window.OAS_STATE.view.plotMode = m;
            API.redrawPlots();
            return 'ok';
          });
        });
        step('V1.3 信号图指定接收阵列/监测点', function () {
          API.setPlotMode('wave');
          var sel = document.getElementById('sel-sig-rx');
          if (!sel || sel.style.display === 'none') throw new Error('信号图未显示接收站下拉');
          if (sel.options.length !== ST.receivers.length) throw new Error('下拉项 ' + sel.options.length + ' != 接收站 ' + ST.receivers.length);
          var last = ST.receivers.length - 1;
          sel.value = String(last);
          sel.dispatchEvent(new Event('change'));
          if (ST.view.sigRx !== last) throw new Error('切换接收站未生效（sigRx=' + ST.view.sigRx + '）');
          var r = window.OAS_STATE.signalResults[last];
          if (!r) throw new Error('接收站「' + ST.receivers[last].name + '」无信号结果');
          return '可选 ' + sel.options.length + ' 站，当前：' + ST.receivers[last].name;
        });
        step('V1.3 未合成信号的接收站明确提示', function () {
          window.OAS_STATE.view.sigRx = 99;
          API.redrawPlots();
          if (window.OAS_STATE.view.sigRx === 99) throw new Error('越界接收站索引未被纠正');
          API.setPlotMode('slice');
          var bar = document.getElementById('slice-ctrl');
          bar.querySelector('[data-fm="multi"]').click();   // V1.4 联动测试后处于单声源模式，先切回多声源
          if (getComputedStyle(bar).display === 'none' || window.OAS_STATE.view.fieldMode !== 'multi') throw new Error('切面控制条状态异常');
          return '越界索引已重置；切面控制条在 slice 标签下保持可见';
        });
        step('探测覆盖计算', function () {
          API.computeCoverage();
          var c = window.OAS_STATE.coverage;
          if (!c) throw new Error('未产生覆盖');
          return '覆盖率 ' + (window.OAS_STATE.classify.coverage * 100).toFixed(1) + '%, 域外 ' + (c.oorCount || 0);
        });
        step('V2.4 探测覆盖：目标深度在海底之下/陆地的格点按无效处理', function () {
          var cov = window.OAS_STATE.coverage, cls = window.OAS_STATE.classify;
          if (!cov || !cls) throw new Error('覆盖结果缺失');
          var zT = window.OAS_STATE.sonar.targetDepth || 50;
          var nMasked = 0, nBad = 0;
          for (var i = 0; i < cov.n; i++) for (var j = 0; j < cov.n; j++) {
            var bed = OAS.Geo.depthAt(ST.region, cov.lons[i], cov.lats[j]);
            if (isFinite(bed) && bed < zT) {
              nMasked++;
              if (!cov.oor[j * cov.n + i]) nBad++;
            }
          }
          if (nBad) throw new Error(nBad + ' 个海底之下/陆地格点未被标记无效');
          if (cls.nValid + cls.nInvalid !== cov.n * cov.n) throw new Error('有效格统计不守恒');
          return '目标深度 ' + zT + ' m：海底遮蔽 ' + nMasked + ' 格全部无效 · 有效格 ' + cls.nValid + '/' + (cov.n * cov.n) + ' · 覆盖率按有效水域格计';
        });
        ['3d', 'field', 'rays'].forEach(function (m) {
          step('三维视图:' + m, function () {
            window.OAS_STATE.view.viewMode = m;
            window.OAS_STATE.view.showRays = (m === 'rays');
            API.redraw3D();
            return 'ok';
          });
        });
        step('V1.3 象形模型与坐标尺寸标注', function () {
          API.setViewMode('3d');
          API.redraw3D();
          var info = OAS.Render3D.debugInfo();
          if (info.markers < 3) throw new Error('模型标记不足（声源+接收应 ≥3）：' + JSON.stringify(info));
          if (info.srcMarkers < 2) throw new Error('声源模型不足 2 个');
          if (info.rxMarkers < 1) throw new Error('接收模型不足 1 个');
          if (info.axisSprites < 10) throw new Error('坐标轴尺寸标注不足：' + info.axisSprites);
          if (info.labels < 3) throw new Error('模型名称标签不足：' + info.labels);
          return '模型 ' + info.markers + ' 个（声源 ' + info.srcMarkers + ' + 接收 ' + info.rxMarkers +
            '）· 坐标标注精灵 ' + info.axisSprites + ' · 名称标签 ' + info.labels;
        });
        step('V1.3 模型三维拖拽（水平·前后左右）', function () {
          var s0 = ST.sources[0];
          var lon0 = s0.lon, lat0 = s0.lat;
          var pt = OAS.Render3D.projectToScreen(s0.lon, s0.lat, s0.depth);
          if (!pt || !pt.inFront) throw new Error('声源模型不在视锥内，无法拖拽测试');
          var cv = document.querySelector('#viewport3d canvas');
          if (!cv) throw new Error('未找到三维画布');
          function fire(type, x, y, alt, target) {
            var ev = document.createEvent('MouseEvents');
            ev.initMouseEvent(type, true, true, window, 0, x, y, x, y, false, !!alt, false, false, 0, null);
            (target || cv).dispatchEvent(ev);
          }
          fire('mousedown', pt.x, pt.y, false);
          fire('mousemove', pt.x + 70, pt.y + 12, false, window);
          fire('mouseup', pt.x + 70, pt.y + 12, false, window);
          var s1 = ST.sources[0];
          if (Math.abs(s1.lon - lon0) < 1e-6 && Math.abs(s1.lat - lat0) < 1e-6) throw new Error('水平拖拽未改变声源位置');
          if (Math.abs(ST.view.srcLon - s1.lon) > 1e-9 || Math.abs(ST.view.srcLat - s1.lat) > 1e-9) throw new Error('面板位置参数未随动');
          return '经度 ' + lon0.toFixed(4) + '→' + s1.lon.toFixed(4) + '，纬度 ' + lat0.toFixed(4) + '→' + s1.lat.toFixed(4) + '（参数随动）';
        });
        step('V1.3 模型三维拖拽（Alt·上下深度）', function () {
          var s0 = ST.sources[0];
          var d0 = s0.depth;
          var pt = OAS.Render3D.projectToScreen(s0.lon, s0.lat, s0.depth);
          if (!pt || !pt.inFront) throw new Error('声源模型不在视锥内');
          var cv = document.querySelector('#viewport3d canvas');
          function fire(type, x, y, alt, target) {
            var ev = document.createEvent('MouseEvents');
            ev.initMouseEvent(type, true, true, window, 0, x, y, x, y, false, !!alt, false, false, 0, null);
            (target || cv).dispatchEvent(ev);
          }
          fire('mousedown', pt.x, pt.y, true);
          fire('mousemove', pt.x, pt.y + 90, true, window);
          fire('mouseup', pt.x, pt.y + 90, true, window);
          var s1 = ST.sources[0];
          if (Math.abs(s1.depth - d0) < 0.5) throw new Error('Alt 拖拽未改变深度：' + d0 + '→' + s1.depth);
          return '深度 ' + d0.toFixed(1) + '→' + s1.depth.toFixed(1) + ' m（参数随动）';
        });
        step('内核物理自检', function () {
          var rs = OAS.SelfCheck.run();
          var p = rs.filter(function (x) { return x.pass; }).length;
          if (p !== rs.length) throw new Error(p + '/' + rs.length + ' 通过: ' + rs.filter(function (x) { return !x.pass; }).map(function (x) { return x.name; }).join('; '));
          return p + '/' + rs.length + ' 通过';
        });
        step('方案保存/加载往返', function () {
          var o = {}; for (var k in ST.cfg) if (typeof ST.cfg[k] !== 'function') o[k] = ST.cfg[k]; delete o.env;
          var txt = JSON.stringify({ format: 'OAS-PROJECT-1.0', version: OAS.version, project: ST.project,
            regionSampleKey: ST.regionSampleKey, selection: ST.selection, env: ST.env, sources: ST.sources,
            receivers: ST.receivers, sonar: ST.sonar, view: ST.view, units: ST.units, cfg: o });
          var d = JSON.parse(txt);
          if (d.format !== 'OAS-PROJECT-1.0' || !d.env.ssp.length) throw new Error('序列化异常');
          return txt.length + ' 字节';
        });
        /* ---------- V1.5：单页大版面切换链（异步等待画布重建） ---------- */
        API.setStagePane('map');
        wait(function () { var c = document.querySelector('#mapCanvas'); return c && c.clientWidth > 400; }, function (okM) {
          step('V1.5 世界地图（选定仿真区域）大版面 + 画布重建', function () {
            if (!okM) throw new Error('切到世界地图后地图画布未重建');
            if (window.OAS_API.stagePane() !== 'map') throw new Error('stagePane 状态错误');
            if (visibleKeys().join() !== 'map') throw new Error('世界地图显示时其他板块仍可见：' + visibleKeys().join(','));
            var p = document.getElementById('pane-map').getBoundingClientRect();
            if (p.width < 800 || p.height < 300) throw new Error('世界地图板块尺寸异常：' + Math.round(p.width) + '×' + Math.round(p.height));
            var cv = document.getElementById('mapCanvas');
            return '地图画布重建 ' + cv.clientWidth + '×' + cv.clientHeight + ' · 板块独占 ' + Math.round(p.width) + '×' + Math.round(p.height);
          });
          API.setStagePane('terrain');
          wait(function () { var c = document.querySelector('#viewport3d canvas'); return c && c.clientWidth > 400; }, function (okT) {
              step('V1.5 三维地形（选择发射接收）大版面 + 画布重建', function () {
                if (!okT) throw new Error('切到三维地形后三维画布未重建');
                if (visibleKeys().join() !== 'terrain') throw new Error('三维地形显示时其他板块仍可见：' + visibleKeys().join(','));
              var cv = document.querySelector('#viewport3d canvas');
              return '地形画布重建 ' + cv.clientWidth + '×' + cv.clientHeight;
            });
            step('V2.2 三维地形南北朝向（北 = 场景 −Z，与标记/轴标注一致）', function () {
              var o = API.checkOrientation();
              if (!o) throw new Error('地形朝向钩子未返回结果（区域未确认？）');
              if (!o.northAtMinusZ) throw new Error('地形北仍落在 +Z（南北颠倒回归）');
              if (!o.depthMatch) throw new Error('几何行 0 深度 ' + o.depthRow0.toFixed(1) + ' m ≠ 北边缘数据深度 ' + o.depthNorthRow.toFixed(1) + ' m');
              return '北在 −Z ✓ · 北边缘深度 ' + o.depthNorthRow.toFixed(1) + ' m 与几何行 0 吻合（误差 < 2 m）';
            });
            API.setStagePane('core');
            wait(function () { var c = document.querySelector('#viewportCore canvas'); return c && c.clientWidth > 400; }, function (okC) {
              step('V1.5 声场分析（声场切面声线轨迹）大版面 + 画布重建', function () {
                if (!okC) throw new Error('切回声场分析板块后画布未重建');
                if (visibleKeys().join() !== 'core') throw new Error('声场分析板块显示时其他板块仍可见：' + visibleKeys().join(','));
                var cv = document.querySelector('#viewportCore canvas');
                return '核心画布重建 ' + cv.clientWidth + '×' + cv.clientHeight;
              });
              // V5.7：载入内置海域样本后，声源 → 西 1/3、接收 → 东 1/3（不再堆在左下角同一点）
              step('V5.7 载入内置海域样本后声源/接收机按西/东 1/3 布放', function () {
                var st0 = API.state();
                var before = st0.region && st0.region.name;
                var items = Array.prototype.filter.call(document.querySelectorAll('.list .list-item'), function (d) { return d.querySelector('.nm'); });
                var others = items.filter(function (d) { return d.className.indexOf('sel') < 0; });
                if (!others.length) throw new Error('内置海域列表无可选样本');
                others[Math.min(1, others.length - 1)].click();   // 选第二个命名海域
                var btns = Array.prototype.filter.call(document.querySelectorAll('button'), function (b) { return b.textContent.indexOf('载入所选样本') >= 0; });
                if (!btns.length) throw new Error('未找到「载入所选样本」按钮');
                btns[0].click();
                var st = API.state(), r = st.region;
                if (!r || r.name === before) throw new Error('载入样本后区域未变化（仍为 ' + before + '）');
                var w = r.lonMax - r.lonMin, h = r.latMax - r.latMin;
                var s = st.sources[0], x = st.receivers[0];
                var sf = (s.lon - r.lonMin) / w, xf = (x.lon - r.lonMin) / w;
                var sfl = (s.lat - r.latMin) / h, xfl = (x.lat - r.latMin) / h;
                if (Math.abs(sf - 1 / 3) > 0.05 || Math.abs(xf - 2 / 3) > 0.05) throw new Error('声源/接收机不在西/东 1/3：' + sf.toFixed(3) + ' / ' + xf.toFixed(3));
                if (Math.abs(sfl - 0.5) > 0.08 || Math.abs(xfl - 0.5) > 0.08) throw new Error('纬度未居中：' + sfl.toFixed(3) + ' / ' + xfl.toFixed(3));
                if (st.view.srcLon !== s.lon || st.view.rxLon !== x.lon) throw new Error('view 声源/接收点位未同步');
                if (Math.abs(sf - xf) < 0.05) throw new Error('声源与接收机仍在同一点（旧角点堆积回归）');
                return '载入「' + r.name + '」后 声源@西1/3（' + sf.toFixed(3) + '）· 接收@东1/3（' + xf.toFixed(3) + '）· 纬度居中';
              });
              // V5.8：① 左栏参数选项按声源/接收类型动态显隐；② 全场频率与主声源频率双向同步；
              //       ③ 发射指向性 / 阵元指向性 / Pfa 真实参与计算（API 存在性 + UI 行为验证）
              step('V5.8 参数选项动态显隐 + 频率双向同步 + 指向性/Pfa 关联', function () {
                // API 已由 harness 顶部定义为 window.OAS_API
                var st = API.state(), v = st.view;
                // —— 声源面板：噪声源（默认潜艇）——
                var vis = function (label) {
                  var els = Array.prototype.filter.call(document.querySelectorAll('#panel-src .dyn-group'), function (g) { return g.style.display !== 'none'; });
                  var txt = els.map(function (g) { return g.textContent; }).join('|');
                  return txt.indexOf(label) >= 0;
                };
                if (v.srcType !== 'noise') throw new Error('默认声源类型应为连续噪声源');
                if (vis('脉宽')) throw new Error('噪声源不应显示「脉宽」（动态显隐失效）');
                if (!vis('线谱相对级')) throw new Error('噪声源应显示「线谱相对级」');
                // 切到脉冲源 → 脉宽出现、线谱消失
                var sel = document.querySelector('#panel-src select');
                var typeSel = Array.prototype.find.call(document.querySelectorAll('#panel-src select'), function (x) { return x.options && Array.prototype.some.call(x.options, function (o) { return o.value === 'pulse'; }); });
                if (!typeSel) throw new Error('未找到声源类型下拉');
                typeSel.value = 'pulse';
                typeSel.dispatchEvent(new Event('change', { bubbles: true }));
                if (!vis('脉宽')) throw new Error('脉冲源应显示「脉宽」');
                if (vis('线谱相对级')) throw new Error('脉冲源不应显示「线谱相对级」');
                // 切回噪声源
                typeSel.value = 'noise';
                typeSel.dispatchEvent(new Event('change', { bubbles: true }));
                if (vis('脉宽')) throw new Error('切回噪声源后「脉宽」应隐藏');
                // —— 接收面板：切到单点监测接收机后阵列参数隐藏，切回阵列后恢复 ——
                var rxVis = function (label) {
                  var els = Array.prototype.filter.call(document.querySelectorAll('#panel-rx .dyn-group'), function (g) { return g.style.display !== 'none'; });
                  var txt = els.map(function (g) { return g.textContent; }).join('|');
                  return txt.indexOf(label) >= 0;
                };
                // V6.2：接收端类型分类下拉已删除 —— 改为「从接收单元库添加」，此处按添加路径验证动态显隐
                var nRx0 = API.state().receivers.length;
                API.addReceiverLib('point');
                if (v.rxLib !== 'point') throw new Error('添加单点接收单元后 view.rxLib 未同步：' + v.rxLib);
                if (rxVis('阵元数量')) throw new Error('单点接收机不应显示「阵元数量」');
                if (rxVis('阵列增益')) throw new Error('单点接收机不应显示「阵列增益 AG」');
                API.addReceiverLib('towed_single');
                if (!rxVis('阵元数量')) throw new Error('阵列接收单元应显示「阵元数量」');
                if (!rxVis('阵列增益')) throw new Error('阵列接收单元应显示「阵列增益 AG」');
                OAS.UI.A.delReceiver(nRx0 + 1);
                OAS.UI.A.delReceiver(nRx0);
                // —— 频率双向同步（先选中首个声源 = 主声源，再改频率应用） ——
                var srcItems = Array.prototype.filter.call(document.querySelectorAll('#panel-src .list .list-item'), function (d) { return true; });
                // V6.0：列表行点击是「选中/取消」开关 —— 仅在未选中时点击
                if (srcItems.length && srcItems[0].classList.contains('sel') === false) srcItems[0].click();   // selectSource → loadSrcProxy 同步 view
                var f0 = API.state().cfg.freq;
                v.srcFreq = f0 + 111;
                API.applySource();
                var st2 = API.state();
                if (Math.abs(st2.cfg.freq - (f0 + 111)) > 1e-6) throw new Error('主声源频率未同步到 cfg.freq：' + st2.cfg.freq);
                // —— 新 API 存在性（参数关联修复的载体）——
                if (typeof OAS.Source.directivityDB !== 'function') throw new Error('S.directivityDB 缺失');
                if (typeof OAS.Sonar.effectiveDT !== 'function') throw new Error('SN.effectiveDT 缺失');
                var dSec = OAS.Source.directivityDB({ directivity: 'sector', sectorDeg: 60, dirTiltDeg: 0 }, 0);
                var dOff = OAS.Source.directivityDB({ directivity: 'sector', sectorDeg: 60, dirTiltDeg: 0 }, Math.PI / 2);
                if (Math.abs(dSec) > 0.01 || Math.abs(dOff + 25) > 0.01) throw new Error('directivityDB 数值异常：' + dSec + '/' + dOff);
                var dtEff = OAS.Sonar.effectiveDT(6, 1e-8, 900);
                if (!(dtEff > 6 && dtEff < 16)) throw new Error('effectiveDT 数值异常：' + dtEff);
                // 恢复频率
                v.srcFreq = f0; if (API.applySource) API.applySource();
                return '动态显隐 ✓ · 频率同步 ' + f0 + '→' + (f0 + 111) + '→' + f0 + ' Hz · D(az) ' + dSec.toFixed(1) + '/' + dOff.toFixed(1) + ' dB · DT_eff(Pfa=1e-8)=' + dtEff.toFixed(2) + ' dB';
              });
              // V6.0：① 声源面板重构（直添下拉/排序/自定义声源/启停/选中式参数表）；
              //       ② 环境参数物理化（倍率 → 绝对物理量，内部换算）；
              //       ③ 噪声谱编辑器（默认谱自洽/SL 积分/绑定后 SL 锁定）
              step('V6.0 声源面板重构 + 环境物理量 + 噪声谱编辑器', function () {
                var OAS = window.OAS, ST = window.OAS_STATE;
                // —— ① 旧「声源类型」下拉删除；「从声源库添加」下拉存在，含自定义，排序正确 ——
                var oldSel = Array.prototype.filter.call(document.querySelectorAll('#panel-src select'), function (x) {
                  return Array.prototype.some.call(x.options, function (o) { return o.value === 'diesel_sub'; });
                });
                if (oldSel.length) throw new Error('旧「声源类型」下拉仍存在');
                var addBtn = document.querySelector('#panel-src .src-add-btn');
                if (!addBtn) throw new Error('「从声源库添加声源」下拉缺失');
                addBtn.click();
                var pop = document.querySelector('#panel-src .src-add-pop');
                if (!pop || pop.style.display === 'none') throw new Error('声源库下拉未展开');
                var items = pop.querySelectorAll('.src-add-item');
                var names = Array.prototype.map.call(items, function (d) { return d.querySelector('.nm').textContent; });
                if (names.length !== 20) throw new Error('声源库应为 20 项（19 库 + 自定义），实际 ' + names.length);
                if (names.indexOf('常规潜艇') !== 0) throw new Error('排序首位应为常规潜艇：' + names[0]);
                var iDes = names.indexOf('驱逐舰'), iSonar = names.indexOf('主动声呐 CW 脉冲'), iBio = names.indexOf('鲸类鸣叫'), iCus = names.indexOf('自定义声源');
                if (!(iDes > 0 && iSonar > iDes && iBio > iSonar && iCus === names.length - 1))
                  throw new Error('排序不符（水下→水面→人工→生物→自定义）：' + names.join('/'));
                // —— ② 点击下拉行 → 添加进列表并自动选中 ——
                var n0 = ST.sources.length;
                items[iCus].click();
                if (ST.sources.length !== n0 + 1) throw new Error('点击下拉行未添加声源');
                if (ST.sources[n0].name !== '自定义声源') throw new Error('添加的不是自定义声源');
                if (pop.style.display !== 'none') throw new Error('添加后下拉未收起');
                // —— ③ 启用/停用开关 ——
                var row = document.querySelectorAll('#panel-src .list .list-item')[n0];
                row.querySelector('.item-tgl').click();
                if (ST.sources[n0].enabled !== false) throw new Error('停用开关未生效');
                document.querySelectorAll('#panel-src .list .list-item')[n0].querySelector('.item-tgl').click();
                if (ST.sources[n0].enabled !== true) throw new Error('恢复启用未生效');
                // —— ④ 选中式参数表（再点已选行 = 收起；再点 = 展开） ——
                var form = document.getElementById('src-form');
                if (!form || form.style.display === 'none') throw new Error('添加后应自动选中并显示参数表');
                document.querySelectorAll('#panel-src .list .list-item')[n0].click();
                if (form.style.display !== 'none') throw new Error('取消选中后参数表应收起');
                if (!document.querySelector('#panel-src .src-empty') || document.querySelector('#panel-src .src-empty').style.display === 'none')
                  throw new Error('未选中时应显示占位说明');
                document.querySelectorAll('#panel-src .list .list-item')[n0].click();
                if (form.style.display === 'none') throw new Error('重新选中后参数表未显示');
                // —— ⑤ 删除新增声源（恢复现场，选中回到首个声源） ——
                document.querySelectorAll('#panel-src .list .list-item')[n0].querySelector('.item-del').click();
                if (ST.sources.length !== n0) throw new Error('删除未生效');
                // —— ⑥ 环境参数物理化：砂质基底反射损失默认 3.0 dB；改为 6.0 → 倍率×2 ——
                document.querySelector('#tabbar button[data-tab="env"]').click();
                var blRow = null, rows = document.querySelectorAll('#panel-env .param-row');
                for (var rI = 0; rI < rows.length; rI++) {
                  var lab = rows[rI].querySelector('.param-label');
                  if (lab && lab.textContent.indexOf('海底反射损失') >= 0) { blRow = rows[rI]; break; }
                }
                if (!blRow) throw new Error('「海底反射损失」物理量行缺失');
                var blInp = blRow.querySelector('.param-input');
                var btCur = OAS.Env.bottomTypes[ST.env.bottomType] || OAS.Env.bottomTypes.sand;
                var fCur = (ST.env.bottomLossFactor === undefined ? 1 : ST.env.bottomLossFactor);
                var wantV = btCur.lossFloor * fCur;
                if (Math.abs(parseFloat(blInp.value) - wantV) > 0.02) throw new Error('反射损失物理量应显示 ' + wantV.toFixed(2) + ' dB（' + btCur.name + '×' + fCur + '），实际 ' + blInp.value);
                blInp.value = String(Math.round((wantV + 3.0) * 100) / 100);
                blInp.dispatchEvent(new Event('change', { bubbles: true }));
                if (Math.abs(ST.env.bottomLossFactor - (wantV + 3.0) / btCur.lossFloor) > 0.02) throw new Error('物理量→倍率换算错误：' + ST.env.bottomLossFactor);
                blInp.value = String(Math.round(wantV * 100) / 100);
                blInp.dispatchEvent(new Event('change', { bubbles: true }));
                if (Math.abs(ST.env.bottomLossFactor - fCur) > 0.02) throw new Error('恢复倍率失败：' + ST.env.bottomLossFactor);
                // —— ⑦ 噪声谱编辑器：默认谱自洽 + SL 积分 + 绑定后 SL 锁定 ——
                document.querySelector('#tabbar button[data-tab="src"]').click();
                var O = OAS.Source;
                if (!OAS.SpecEditor) throw new Error('谱编辑器模块未加载');
                // 前序步骤可能增删过声源：先选中首个声源，编辑它
                var rows3 = document.querySelectorAll('#panel-src .list .list-item');
                if (rows3[0] && rows3[0].classList.contains('sel') === false) rows3[0].click();
                var dsl = ST.sources[0];
                var spec0 = O.defaultSpec(dsl);
                if (Math.abs(O.totalSL(spec0) - dsl.sl) > 0.5) throw new Error('默认谱积分不等于声源 SL');
                OAS.UI.A.editSpec();
                var mroot = document.getElementById('spe-root');
                if (!mroot || !mroot.classList.contains('show')) throw new Error('谱编辑器未打开');
                if (!document.getElementById('spe-cv') || !document.getElementById('spe-sl')) throw new Error('谱编辑器结构缺失');
                var slShown = parseFloat(document.getElementById('spe-sl').textContent);
                if (!(slShown > 100 && slShown < 200)) throw new Error('谱编辑器总声源级异常：' + slShown);
                document.getElementById('spe-ok').click();
                if (!dsl.spec || !dsl.spec.knots) throw new Error('应用后声源未绑定谱（selIdx=' + OAS.UI.getSel().srcIdx + '）');
                if (dsl.spec.lines.length !== 6) throw new Error('默认谱应含 6 条线谱，实际 ' + dsl.spec.lines.length);
                var slRow2 = null, rows2 = document.querySelectorAll('#panel-src .param-row');
                for (var rJ = 0; rJ < rows2.length; rJ++) {
                  var lab2 = rows2[rJ].querySelector('.param-label');
                  if (lab2 && lab2.textContent.indexOf('声源级') >= 0) { slRow2 = rows2[rJ]; break; }
                }
                if (!slRow2 || slRow2.querySelector('.param-input').disabled !== true) throw new Error('谱绑定后 SL 输入未锁定');
                // 清除谱绑定，恢复现场（手动 SL 语义）
                delete dsl.spec;
                OAS.UI.refresh();
                return '直添下拉 20 项（排序 ✓ 自定义末位 ✓）· 启停 ✓ · 选中式参数表 ✓ · 反射损失物理量↔倍率换算 ✓ · 谱编辑器 SL=' + slShown.toFixed(1) + ' dB · 绑定锁定 ✓';
              });
              setTimeout(function () {
                step('V8.0 基础知识板块：五板块切换 · 独占主列（隐藏仿真绘图区）· 左侧八组参数保留', function () {
                  if (!window.OAS.KB) throw new Error('kb-module.js 未加载（OAS.KB 缺失）');
                  API.setStagePane('kb');
                  var info = API.kbInfo();
                  if (!info) throw new Error('kbInfo 返回空');
                  if (info.chapters !== 6) throw new Error('章节数应为 6：' + info.chapters);
                  if (info.labs !== 10) throw new Error('互动实验室应为 10 个：' + info.labs);
                  if (!info.mounted) throw new Error('知识版面未挂载');
                  var tabs = document.querySelectorAll('#stage-tabs .stab');
                  if (tabs.length !== 5) throw new Error('中央板块切换条应为 5 个：' + tabs.length);
                  var kbPane = document.getElementById('pane-kb');
                  if (getComputedStyle(kbPane).display !== 'flex') throw new Error('知识板块未显示');
                  if (kbPane.clientWidth < 600) throw new Error('知识板块宽度异常：' + kbPane.clientWidth);
                  var others = document.querySelectorAll('#panes > .pane:not(#pane-kb)');
                  for (var i = 0; i < others.length; i++)
                    if (getComputedStyle(others[i]).display !== 'none') throw new Error('其它板块未隐藏：' + others[i].id);
                  // 仿真版面必须消失
                  if (getComputedStyle(document.getElementById('plot-panel')).display !== 'none') throw new Error('分析绘图区未隐藏');
                  if (getComputedStyle(document.getElementById('hsplitter')).display !== 'none') throw new Error('上下分隔条未隐藏');
                  if (getComputedStyle(document.getElementById('stage')).flex.indexOf('1 1 auto') !== 0) throw new Error('知识板块未独占主列高度');
                  // 左侧八大参数栏保留
                  var sbTabs = document.querySelectorAll('#tabbar button[data-tab]');
                  if (sbTabs.length !== 8) throw new Error('左侧参数页签应为 8 组：' + sbTabs.length);
                  if (document.getElementById('tabbar').offsetParent === null) throw new Error('左侧参数栏被隐藏了');
                  if (document.getElementById('btn-run').offsetParent === null) throw new Error('运行按钮被隐藏了');
                  var chb = document.querySelectorAll('#kb-chaptabs button');
                  if (chb.length !== 6) throw new Error('章节切换按钮应为 6 个：' + chb.length);
                  return '五板块（Alt+5）· 知识版面 ' + kbPane.clientWidth + 'x' + kbPane.clientHeight +
                    ' · 绘图区/分隔条已隐藏 · 左侧 8 组参数与运行按钮保留 · 6 章 ' + info.labs + ' 实验室';
                });
                setTimeout(function () {
                  step('V8.0 六章内容 + 10 个实验室全部渲染 · 目录树同步 · 无绘图报错', function () {
                    var expect = { c1: 1, c2: 4, c3: 1, c4: 3, c5: 1, c6: 0 };
                    var ids = API.kbChapters().map(function (c) { return c.id; });
                    if (ids.join(',') !== 'c1,c2,c3,c4,c5,c6') throw new Error('章节 id 异常：' + ids.join(','));
                    var drawn = [];
                    for (var ci = 0; ci < ids.length; ci++) {
                      var id = ids[ci];
                      API.kbChapter(id);
                      if (API.kbChapter() !== id) throw new Error('章节切换失败：' + id);
                      var on = document.querySelectorAll('#kb-main > .kb-chap.active');
                      if (on.length !== 1) throw new Error(id + ' 激活章节数应为 1：' + on.length);
                      var errs = on[0].querySelectorAll('.kb-err');
                      if (errs.length) throw new Error(id + ' 绘图报错：' + errs[0].textContent);
                      var cvs = on[0].querySelectorAll('[data-lab] canvas');
                      if (cvs.length !== expect[id]) throw new Error(id + ' 实验室数应为 ' + expect[id] + '：' + cvs.length);
                      for (var k = 0; k < cvs.length; k++) {
                        if (cvs[k].clientWidth < 200) throw new Error(id + ' 画布宽度异常：' + cvs[k].clientWidth);
                        var px = cvs[k].getContext('2d').getImageData(Math.round(cvs[k].width * 0.5), Math.round(cvs[k].height * 0.4), 1, 1).data;
                        if (px[3] === 0) throw new Error(id + ' 画布第 ' + k + ' 个未绘制（透明）');
                      }
                      var notes = on[0].querySelectorAll('.kb-lab-note');
                      for (var n = 0; n < notes.length; n++) {
                        var txt = (notes[n].textContent || '').trim();
                        if (txt.length < 8 || txt === '—') throw new Error(id + ' 第 ' + n + ' 个实验室无实时读数');
                      }
                      var toc = document.querySelectorAll('#kb-toc-list a');
                      if (toc.length < 3) throw new Error(id + ' 目录条目过少：' + toc.length);
                      var eqs = on[0].querySelectorAll('.kb-eq');
                      drawn.push(id + ':' + cvs.length + '图/' + eqs.length + '式/' + toc.length + '目');
                    }
                    return drawn.join(' · ');
                  });
                  setTimeout(function () {
                    step('V8.0 实验室参数独立：改知识参数不改任何仿真态；回板块③ 版面完整恢复', function () {
                      var STx = window.OAS_STATE;
                      var snap = function () {
                        return JSON.stringify({
                          freq: STx.cfg.freq, maxRange: STx.cfg.maxRange, nAz: STx.cfg.nAzimuth,
                          srcN: STx.sources.length, srcFreq: STx.sources[0].freq, srcDepth: STx.sources[0].depth,
                          rxN: STx.receivers.length, bottom: STx.env.bottomType, wind: STx.env.windSpeed,
                          dt: STx.sonar.dt, sl: STx.sonar.sl, pane: STx.view.stagePane
                        });
                      };
                      var before = snap();
                      // ① 知识实验室读数随参数改变（同步重画）
                      API.kbChapter('c2');
                      var n0 = document.querySelector('[data-lab="sound"] .kb-lab-note').textContent;
                      if (!API.kbSet('sound', 'T', 30)) throw new Error('kbSet(sound,T) 失败');
                      var n1 = document.querySelector('[data-lab="sound"] .kb-lab-note').textContent;
                      if (n0 === n1) throw new Error('声速实验室读数未随温度变化');
                      if (Math.abs(API.kbVal('sound', 'T') - 30) > 1e-6) throw new Error('kbVal 未记录新值');
                      var c30 = parseFloat((n1.match(/c = ([0-9.]+)/) || [])[1]);
                      if (!(c30 > 1540 && c30 < 1555)) throw new Error('T=30℃ 时海水声速异常：' + c30);
                      // ② 换底质 / 改梯度 / 改频率 均生效
                      API.kbSet('bottom', 'key', 'rock');
                      var nb = document.querySelector('[data-lab="bottom"] .kb-lab-note').textContent;
                      if (nb.indexOf('岩石') < 0) throw new Error('海底反射实验室未切到岩石：' + nb.slice(0, 40));
                      API.kbSet('ray', 'g', 0.03);
                      var nr = document.querySelector('[data-lab="ray"] .kb-lab-note').textContent;
                      if (nr.indexOf('正梯度') < 0) throw new Error('射线实验室未响应梯度符号：' + nr.slice(0, 40));
                      API.kbSet('mode', 'f', 400);
                      var nm = document.querySelector('[data-lab="mode"] .kb-lab-note').textContent;
                      if (nm.indexOf('M = ') < 0) throw new Error('模态实验室无模态数读数');
                      // ③ 独立性：仿真态一字未动
                      var after = snap();
                      after = after.replace('"pane":"kb"', '"pane":"kb"');
                      var b2 = JSON.parse(before), a2 = JSON.parse(after);
                      for (var k in b2) {
                        if (k === 'pane') continue;
                        if (JSON.stringify(b2[k]) !== JSON.stringify(a2[k])) throw new Error('知识实验室污染了仿真参数 ' + k + '：' + b2[k] + ' -> ' + a2[k]);
                      }
                      // ④ 回板块③：绘图区与分隔条恢复、知识态保留
                      API.setStagePane('core');
                      if (getComputedStyle(document.getElementById('plot-panel')).display === 'none') throw new Error('回板块③ 绘图区未恢复');
                      if (getComputedStyle(document.getElementById('hsplitter')).display === 'none') throw new Error('回板块③ 分隔条未恢复');
                      if (document.getElementById('main-col').classList.contains('kb-mode')) throw new Error('kb-mode 未移除');
                      if (Math.abs(API.kbVal('sound', 'T') - 30) > 1e-6) throw new Error('切回后知识参数丢失');
                      API.setStagePane('kb');
                      return 'T=30℃ → c=' + c30.toFixed(1) + ' m/s ✓ · 底质/梯度/频率均生效 ✓ · 仿真态 10 项逐位不变 ✓ · 回板块③ 版面恢复、知识参数保留 ✓';
                    });
                    setTimeout(function () {
                      step('V8.1 测距读数移入视口浮层：工具行不被撑宽，海底图/海面图/网格/测距/✕/导出按钮全部可见', function () {
                        var out = [];
                        ['terrain', 'core'].forEach(function (pane) {
                          API.setStagePane(pane);
                          var which = pane === 'terrain' ? 'terrain' : 'core';
                          API.measureClear(which);
                          var r = window.OAS_STATE.region;
                          var w = r.lonMax - r.lonMin, h = r.latMax - r.latMin;
                          [[0.10, 0.15], [0.35, 0.30], [0.62, 0.48], [0.40, 0.72], [0.80, 0.80]]
                            .forEach(function (p) { API.measureAdd(which, r.lonMin + w * p[0], r.latMin + h * p[1]); });
                          if (API.measureInfo(which).n !== 5) throw new Error(which + ' 测点未加够');
                          var sel = pane === 'terrain' ? 'pane-3d' : 'pane-core';
                          var el = document.getElementById(sel);
                          var head = el.querySelector('.pane-head');
                          var tools = head.querySelector('.pane-tools');
                          var pr = el.getBoundingClientRect(), tr = tools.getBoundingClientRect();
                          if (tr.width > pr.width + 1)
                            throw new Error(which + ' 工具行仍宽于板块：' + Math.round(tr.width) + ' > ' + Math.round(pr.width));
                          if (tr.right > pr.right + 1)
                            throw new Error(which + ' 工具行右侧溢出 ' + Math.round(tr.right - pr.right) + ' px');
                          var ids = pane === 'terrain'
                            ? ['btn-terrain-3d', 'btn-sea-3d', 'btn-grid-3d', 'btn-measure', 'btn-measure-clear', 'btn-snapshot']
                            : ['btn-terrain-core', 'btn-sea-core', 'btn-grid-core', 'btn-core-measure', 'btn-core-measure-clear', 'btn-core-snapshot'];
                          ids.forEach(function (id) {
                            var b = document.getElementById(id);
                            if (!b) throw new Error('缺按钮 ' + id);
                            var br = b.getBoundingClientRect();
                            if (br.width < 1) throw new Error(id + ' 宽 0');
                            if (br.right > pr.right + 1 || br.left < pr.left - 1)
                              throw new Error(id + ' 被挤出板块：x=' + Math.round(br.left) + ' 右=' + Math.round(br.right) + ' 板块右=' + Math.round(pr.right));
                          });
                          // 读数必须已离开工具行，改落在视口浮层里
                          var mi = document.getElementById(pane === 'terrain' ? 'measure-info' : 'measure-info-core');
                          if (mi.closest('.pane-head')) throw new Error(which + ' 读数仍在工具行内');
                          var hud = mi.closest('.measure-hud');
                          if (!hud) throw new Error(which + ' 缺测距浮层');
                          if (getComputedStyle(hud).display === 'none') throw new Error(which + ' 测距浮层未显示');
                          var mtxt = mi.textContent || '';
                          var iTot = mtxt.indexOf('总'), iKm = mtxt.indexOf('km');
                          if (iTot < 0 || iKm < 0 || iKm < iTot) throw new Error(which + ' 浮层无总距离：' + mtxt);
                          var totKm = parseFloat(mtxt.slice(iTot + 1, iKm));
                          if (!(totKm > 0 && totKm < 2000)) throw new Error(which + ' 总距离异常：' + totKm);
                          var hr = hud.getBoundingClientRect();
                          if (hr.width > pr.width * 0.55 + 2) throw new Error(which + ' 浮层过宽 ' + Math.round(hr.width));
                          if (hr.right > pr.right + 1 || hr.bottom > pr.bottom + 1) throw new Error(which + ' 浮层超出视口');
                          out.push(which + ' 行宽 ' + Math.round(tr.width) + '/板块 ' + Math.round(pr.width) +
                            ' · 浮层 ' + Math.round(hr.width) + 'x' + Math.round(hr.height) + ' · 6 按钮可见');
                        });
                        API.measureClear('terrain'); API.measureClear('core');
                        API.setStagePane('core');
                        return out.join('  |  ');
                      });
                      setTimeout(function () {
                        step('V8.1 几何扩展默认 15·log r（可调档 spreadN=15）：UI 选中「可调扩展」且系数行可见', function () {
                          var d = window.OAS.Prop.defaultConfig();
                          if (d.spreading !== 'custom') throw new Error('默认 spreading 应为 custom：' + d.spreading);
                          if (d.spreadN !== 15) throw new Error('默认 spreadN 应为 15：' + d.spreadN);
                          // 注意：前序 V6.7 步骤会临时改写 ST.cfg.spreading（并在该步末尾还原），
                          // 因此运行态只校验系数 n，默认档以 defaultConfig() + 参数面板下拉框为准。
                          var STx = window.OAS_STATE;
                          if (STx.cfg.spreadN !== 15) throw new Error('运行态 spreadN 不是 15：' + STx.cfg.spreadN);
                          // 参数行没有 data-* 标识，按标签文字定位「几何扩展」下拉框
                          var sel = null, rows = document.querySelectorAll('.param-row');
                          for (var ri = 0; ri < rows.length; ri++) {
                            var lb = rows[ri].querySelector('.param-label');
                            if (lb && lb.textContent.replace(/ /g, '') === '几何扩展') { sel = rows[ri].querySelector('select'); break; }
                          }
                          if (!sel) throw new Error('参数面板里找不到「几何扩展」下拉框');
                          // 面板须如实反映当前状态（前序步骤载入的算例可能存着 cylindrical）
                          if (sel.value !== STx.cfg.spreading) throw new Error('下拉框与状态不同步：' + sel.value + ' vs ' + STx.cfg.spreading);
                          // 模拟用户切到「可调扩展」：状态、下拉框、「扩展系数 n」行三处都要跟上
                          sel.value = 'custom';
                          sel.dispatchEvent(new Event('change', { bubbles: true }));
                          if (STx.cfg.spreading !== 'custom') throw new Error('切档后状态未更新：' + STx.cfg.spreading);
                          var nRow = null, rows2 = document.querySelectorAll('.param-row');
                          for (var rj = 0; rj < rows2.length; rj++) {
                            var lb2 = rows2[rj].querySelector('.param-label');
                            if (lb2 && lb2.textContent.replace(/ /g, '').indexOf('扩展系数') === 0) { nRow = rows2[rj]; break; }
                          }
                          if (!nRow) throw new Error('「扩展系数 n」行未随档位出现');
                          var nInp = nRow.querySelector('input');
                          if (nInp && Math.abs(Number(nInp.value) - 15) > 1e-9) throw new Error('系数行未显示 15：' + nInp.value);
                          var selTxt = sel.options[sel.selectedIndex].textContent;
                          // spreadMul 是「相对柱面」的强度倍率 r^(1-n/10)；额外损失 = -10·log10(mul) = (n-10)·log10(r)
                          // 一个十倍距（1 km → 10 km）上：柱面 0 dB、可调 15 应 5 dB、球面 10 dB，
                          // 即叠加柱面本身的 10·log r 后总量为 10 / 15 / 20 dB。
                          var R0 = 1000, R1 = 10000;
                          var ex = function (cfg) { return -10 * Math.log10(window.OAS.Prop.spreadMul(cfg, R1) / window.OAS.Prop.spreadMul(cfg, R0)); };
                          var e15 = ex({ spreading: 'custom', spreadN: 15 });
                          var e10 = ex({ spreading: 'cylindrical' });
                          var e20 = ex({ spreading: 'spherical' });
                          if (!(Math.abs(e15 - 5) < 0.01)) throw new Error('15log r 每十倍距应比柱面多 5 dB：' + e15.toFixed(2));
                          if (!(Math.abs(e10) < 0.01)) throw new Error('柱面扩展应为相对基准 0 dB：' + e10.toFixed(2));
                          if (!(Math.abs(e20 - 10) < 0.01)) throw new Error('球面扩展每十倍距应多 10 dB：' + e20.toFixed(2));
                          var abs15 = 10 * Math.log10(R1 / R0) + e15;      // 柱面 10·log r + 额外 5 → 15·log r
                          if (!(Math.abs(abs15 - 15) < 0.01)) throw new Error('等效总扩展应为 15·log r：' + abs15.toFixed(2));
                          return '默认值 custom/n=15 · 面板切档后 ' + (selTxt || '') + ' · 每十倍距总扩展 ' + abs15.toFixed(1) +
                            ' dB（柱面 ' + (10 + e10).toFixed(1) + ' / 球面 ' + (10 + e20).toFixed(1) + '）';
                        });
                        setTimeout(finish, 300);
                      }, 500);
                    }, 400);
                  }, 500);
                }, 600);
              }, 400);
            });
          });
        });
      });
    });
  }, 600);
  setTimeout(function () { if (!R.done) { R.errors.push('冒烟超时'); finish(); } }, 90000);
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
fs.writeFileSync(path.join(ROOT, 'smoke.html'), out, 'utf8');
console.log('[OK] smoke.html 已生成（' + out.length + ' 字节）');
console.log('运行冒烟（示例，按本机浏览器路径调整）：');
console.log('  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu \\');
console.log('    --no-sandbox --allow-file-access-from-files --window-size=1440,900 \\');
console.log('    --virtual-time-budget=45000 --dump-dom "file:///<项目路径>/smoke.html" > smoke-out.html');
