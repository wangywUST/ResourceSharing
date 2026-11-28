/* ============================================================================
 * theme.js —— 亮色 / 暗色双主题（V1.1 新增）
 *
 * 设计要点：
 *   1) CSS 侧：把全部界面颜色收敛为 :root 变量，暗色主题由 html[data-theme="dark"]
 *      覆盖同名变量，因此切换主题不需要逐条改样式，也不会残留硬编码浅色。
 *   2) Canvas 侧：2D 绘图与 WebGL 场景无法读 CSS 变量，故本模块同时提供一份
 *      「绘图 token」（canvasBg / grid / axis / text / series …），供 plot2d.js、
 *      render3d.js、app.js 的绘图函数取用，保证图表在两种主题下都可读。
 *   3) 变更广播：Theme.onChange(fn) 注册回调，切换时统一触发全量重绘
 *      （地图底图 / 三维场景 / 全部绘图卡片）。
 * ==========================================================================*/
(function (OAS) {
  'use strict';

  var KEY = 'oas.theme';

  /* 绘图与场景 token —— 与 css/app.css 的 CSS 变量保持同一套色板 */
  var TOKENS = {
    light: {
      mode: 'light',
      bg: '#f4f7fa', panel: '#ffffff', panel2: '#f8fafc', panel3: '#f2f6fa',
      line: '#d5dfe8', line2: '#e8eef4',
      ink: '#1e2d3d', ink2: '#4a5d70', muted: '#7a8b9c',
      accent: '#1b6ca8', accent2: '#1b4f72', accentFill: 'rgba(27,108,168,0.20)',
      canvasBg: '#ffffff', canvasAlt: '#f7fafc',
      grid: '#e8edf3', axis: '#8b9bad', text: '#26374a', text2: '#5a6b7c',
      // 地图
      sea: '#eaf3f9', land: '#e6e2d3', landLine: '#9aa88f', seaLine: '#d3e0ea',
      // 三维
      scene: '#eef4f9', grid3d: '#9fb3c6', axis3d: '#1b4f72', terrainTint: [1.0, 1.0, 1.0],
      seaOpacity: 0.22,
      // 叠加层
      overlayBg: 'rgba(255,255,255,0.88)', overlayBorder: '#d5dfe8',
      markerStroke: '#ffffff', contour: 'rgba(255,255,255,0.55)', bathy: '#2c3e50',
      // 曲线配色（多序列时按序取用）
      series: ['#1b6ca8', '#c0392b', '#1e8449', '#8e44ad', '#c47f16', '#0e7490'],
      wave: '#1b6ca8', hi: '#c0392b', ok: '#1e8449',
      shadow: 'rgba(20,40,60,0.28)'
    },
    dark: {
      mode: 'dark',
      bg: '#0e1620', panel: '#15202b', panel2: '#192531', panel3: '#1d2b38',
      line: '#2a3c4c', line2: '#213040',
      ink: '#dde7f0', ink2: '#a7bacb', muted: '#7c90a4',
      accent: '#4ea6e2', accent2: '#82c8f2', accentFill: 'rgba(78,166,226,0.22)',
      canvasBg: '#111b25', canvasAlt: '#16212c',
      grid: '#233648', axis: '#3d5770', text: '#cfdce9', text2: '#91a7bb',
      sea: '#0b1621', land: '#2a3540', landLine: '#475868', seaLine: '#1e3346',
      scene: '#080f16', grid3d: '#26445d', axis3d: '#5aaade', terrainTint: [0.74, 0.84, 0.95],
      seaOpacity: 0.30,
      overlayBg: 'rgba(21,32,43,0.90)', overlayBorder: '#2a3c4c',
      markerStroke: '#0b1219', contour: 'rgba(230,240,250,0.45)', bathy: '#c9d8e6',
      series: ['#4ea6e2', '#e8796a', '#5cc98d', '#b48ce0', '#e2ac66', '#45bcbc'],
      wave: '#4ea6e2', hi: '#e8796a', ok: '#5cc98d',
      shadow: 'rgba(0,0,0,0.55)'
    }
  };

  var Theme = {
    mode: 'dark',
    KEY: KEY,
    tokens: function () { return TOKENS[Theme.mode] || TOKENS.dark; },
    all: TOKENS,
    /**
     * V6.4：分源曲线配色 —— 从 series[1] 起取色（series[0] == wave 色，专留给
     * 「合成总波形」粗线），保证多源时每条分源曲线与总波形颜色明显区分。
     * 接收时域波形 / 信道冲激响应 / 分源谱 / 「各声源贡献」表色点统一走此函数。
     */
    srcColor: function (i) {
      var ser = (TOKENS[Theme.mode] || TOKENS.dark).series;
      return ser[(i % (ser.length - 1)) + 1];
    },
    _listeners: [],

    /**
     * 读取持久化偏好。
     * V1.2 起**默认暗色**（专业声学软件长时间使用更护眼，且三维声场对比度更好）；
     * 用户手动切到亮色后按 localStorage 记忆，下次启动保持其选择。
     */
    detect: function () {
      var m = null;
      try { m = window.localStorage.getItem(KEY); } catch (e) { /* file:// 下部分浏览器禁用存储 */ }
      if (m !== 'light' && m !== 'dark') m = 'dark';
      return m;
    },

    /** 应用主题（写 DOM 属性 + 广播）；silent=true 时不广播 */
    set: function (mode, silent) {
      mode = mode === 'dark' ? 'dark' : 'light';
      Theme.mode = mode;
      document.documentElement.setAttribute('data-theme', mode);
      document.documentElement.style.colorScheme = mode;
      try { window.localStorage.setItem(KEY, mode); } catch (e) { /* 忽略 */ }
      // 同步顶栏分段按钮的选中态
      var btns = document.querySelectorAll('#theme-switch button');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].getAttribute('data-theme') === mode);
      }
      if (!silent) {
        for (var k = 0; k < Theme._listeners.length; k++) {
          try { Theme._listeners[k](mode, Theme.tokens()); } catch (e) { console.error('主题切换回调失败', e); }
        }
      }
      return mode;
    },
    toggle: function () { return Theme.set(Theme.mode === 'dark' ? 'light' : 'dark'); },
    init: function () { return Theme.set(Theme.detect(), true); },
    /** 注册变更回调，返回取消函数 */
    onChange: function (fn) {
      Theme._listeners.push(fn);
      return function () {
        var i = Theme._listeners.indexOf(fn);
        if (i >= 0) Theme._listeners.splice(i, 1);
      };
    },
    /** 便捷取色：Theme.c('grid') */
    c: function (k) { return Theme.tokens()[k]; }
  };

  OAS.Theme = Theme;
})(window.OAS);
