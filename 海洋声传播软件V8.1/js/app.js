/* ============================================================================
 * app.js —— 主控模块：状态、交互、计算调度、绘图、方案管理、导出
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util, E = OAS.Env, G = OAS.Geo, S = OAS.Source, AR = OAS.Array,
    P = OAS.Prop, SG = OAS.Signal, SN = OAS.Sonar, PL = OAS.Plot,
    R3 = OAS.Render3D, UI = OAS.UI, C = OAS.Compute, EX = OAS.Examples, SC = OAS.SelfCheck;
  /** 当前主题绘图色板（亮色 / 暗色） */
  const T = () => (OAS.Theme && OAS.Theme.tokens) ? OAS.Theme.tokens() : {
    hi: '#c0392b', ok: '#1e8449', wave: '#1b6ca8', accent: '#1b6ca8', accent2: '#1b4f72',
    text: '#26374a', text2: '#5a6b7c', axis: '#8b9bad', grid: '#e8edf3', canvasAlt: '#f7fafc',
    contour: 'rgba(255,255,255,0.55)', series: ['#1b6ca8', '#c0392b', '#1e8449', '#8e44ad']
  };

  let ST = null;
  let mapInfo = null, mapDrag = null, calcHandle = null, plotMeta = null;
  /** V3.1：三维中最近点选的声源 / 接收端（Delete 键删除目标）；
   *  lastSelKind 记录最近一次用户点选的是声源还是接收站列表（无三维点选时按它删除） */
  let lastPicked = null, lastSelKind = null;
  let lastSlices = {};
  /** V1.4：核心「切面 ⊗ 声线」视图专用渲染器（与三维地形视图并存、各自独立相机） */
  let RC = null;
  let lastCoreRef = null;

  /* ------------------------------------------------------------- 初始状态 */
  function defaultState() {
    const env = E.defaultEnv();
    const cfg = P.defaultConfig();
    P.applyResolution(cfg, 'mid');
    cfg.env = env;
    const src = S.create('diesel_sub');
    const rx = AR.create('point');
    return {
      project: { name: '未命名项目', created: new Date().toISOString(), note: '' },
      region: null, regionSampleKey: null,
      selection: { type: 'rect', rect: null },
      env, sources: [src], receivers: [rx], cfg,
      field: null, fieldList: null, signalResults: [], coverage: null, classify: null, sonarStats: null,
      sonar: { mode: 'passive', sl: src.sl, nl: rx.nl, di: 0, ts: 15, dt: 6, tlOverride: 0,
        targetDepth: src.depth, gridN: 96, auto: true },
      view: {
        selectMode: 'hand', lonMin: 111, lonMax: 114, latMin: 19, latMax: 22, gridN: 288,   // V5.6：DEM 裁剪网格 96→288（密度 ×3，地形更精细）
        mapBBox: [-180, -85, 180, 85],   // V3.1：启动即整幅世界地图（fitEqualAspect 自动配比）
        // V6.0：声源面板重构，删「分类/声源类型」两级下拉（改为声源库直添下拉，见 ui-panels.js buildSrc）
        // V6.3：删三个「死参数」——srcMotion / srcSpeed（无多普勒、无时变几何，改了不起作用）、
        //       srcGroup（从未实现的「分组管理」）；srcHeading 保留（只用于三维模型艏向显示）
        srcLon: src.lon, srcLat: src.lat, srcDepth: src.depth,
        srcHeading: src.heading || 0, srcSL: src.sl, srcType: src.type,
        srcFreq: src.freq, srcBW: src.bandwidth, srcPW: src.pulseWidth, srcPRI: src.pri,
        srcWave: src.wave, srcLineLevel: src.lineLevel, srcDir: src.directivity,
        srcSector: src.sectorDeg, srcDirTilt: 0,
        rxLib: 'point', rxLon: rx.lon, rxLat: rx.lat, rxDepth: rx.depth,
        rxN: rx.nElements, rxSpacing: rx.spacing, rxHeading: 0, rxTilt: 0,
        // V6.3：删 rxFollow（阵列跟随平台：平台不运动，从未实现）与 rxBeam（波束方法：只有 CBF 一种实现）
        rxElDir: 'omni', rxAG: 0,
        rxNL: rx.nl, rxDT: rx.dt, rxPfa: rx.pfa,
        // V5.2：计算模式取消 —— 运行仿真恒为「信号级精细计算」（全场声场 + 多途信道 + 接收波形）
        showRays: true, showVolume: false, volumeLayers: 6,
        // V5.2：海底精细网格叠加（三维地形 / 声场分析 两块共用同一开关状态）
        // V7.3：默认打开（打开软件即在三维地形上看到经纬网格线）
        terrainGrid: true,
        // V5.6：海底图（彩色海底地形面）可隐藏 —— 网格图模式下可只留线框地形（两板块共用）
        terrainSurface: true,
        // V7.2：海面图（半透明海平面）可隐藏 —— 与海底图同款开关（两板块共用）
        seaSurface: true,
        // V4.0：fieldQty —— 声场显示量：'tl' 传播损失 / 'spl' 接收声压级（= 声源级 − TL）
        fieldQty: 'tl',
        // V4.0：zoomByMode —— 各信号图形（wave/spec/tf/arrival）的鼠标框选放大状态 {x0,x1,y0,y1}
        zoomByMode: {},
        cmap: 'jet', zMin: 40, zMax: 110,
        sigRx: 0, sigFs: 12000, sigT: 1.0, sigNoise: false, sigCoherent: true,
        // V6.4：接收时域波形的曲线显示开关（多源时）—— total=合成总波形，
        // srcs{声源名:bool}=各分源曲线；缺省键 = 显示。存于 view 随工程保存。
        waveShow: { total: true, srcs: {} },
        /* V6.6：接收时域波形纵轴的量纲 ——
         *   'pa'   声压（μPa，瞬时，双极性）—— 默认，与物理内核同量纲；
         *   'spl'  声压级（±dB re 1 μPa，瞬时 |p| 取对数后带符号）—— 压缩动态范围，
         *          弱信号 / 多途尾巴同样看得见（与录音软件的对数视图同一语义）；
         *   'volt' 接收电压（按接收单元灵敏度 M[dB re 1 V/μPa] 换算：V = p·10^(M/20)），
         *          单位按峰值自动选 μV / mV / V。 */
        waveUnit: 'pa',
        /* V6.6：频谱 / 时频 / 多途到达 三张图的分源显示开关（与 waveShow 同构）。
         *   spec / arrival：多选（各源 + 合成），缺省全开；
         *   tf：单选（时频图是一张图，只能看一路）—— sel 为 'total' 或声源名。 */
        srcVis: {
          spec: { total: true, srcs: {} },
          tf: { total: true, srcs: {}, sel: 'total' },
          arrival: { total: true, srcs: {} }
        },
        // V6.6：接收单元灵敏度（dB re 1 V/μPa）的视图代理，真正的值存在接收单元上
        rxSens: -200,
        // V6.3：删 multiSourceCoherent —— 界面上有开关但 runSignal 从不读取（独立声源本就不相干），
        //       多源合成恒为时域逐点相加（与接收自噪声只加一次的口径一致）。
        viewMode: '3d', plotMode: 'slice', sliceType: 'vertical', sliceDepth: 50,
        // V7.2：被探范围（原「探测覆盖」）—— showCoverage 为板块③工具按钮开关，
        // 开启后垂直 / 水平声场切面**整幅切换**为被探范围图（与声场分布两张图互斥，
        // 不再叠加混色；三维海面不显示）。
        // V7.3：配色改为与声场分布**同一色系**（SNR 连续映射当前色系，全不透明，
        // 不再有不透明度滑杆；V7.4 起分区界限改用黑色细实线）。
        showCoverage: false,
        // V7.5：切面图不透明度（0.10~1.00，1 = 完全不透明，默认）——
        //   两张图互斥，各存一份设置：fieldAlpha = 声场分布图，covAlpha = 被探范围图；
        //   调低后可透过切面图看到三维模型 / 声线 / 海底地形（轮廓线、声线、标记不随之变淡）。
        fieldAlpha: 1, covAlpha: 1,
        sliceAz: 0,
        // V1.3：声场切面双模式 —— single=单声源辐射（切面恒过所选声源、可绕声源旋转），
        // multi=多声源共同作用（任意基准点 + 任意方位的垂直切面，显示合成总声压级 SPL）。
        fieldMode: 'single', fieldSrc: 0, multiBaseLon: 0, multiBaseLat: 0, multiAz: 0,
        // V1.4：切面可自由活动 —— sliceOff 为「沿切面法向相对声源」的平移量(m)，
        //       0 即过声源（保持 V1.3 的单声源语义）；coreTool 为核心板块工具（旋转/选择/平移）；
        //       mapTool 为地图左键行为（框选/平移漫游；V5.0 取消多边形）。
        sliceOff: 0, coreTool: 'orbit', mapTool: 'hand',   // V3.1：手掌漫游为默认（框选须显式进入）
        // V1.2：主列改为上下分栏 —— 视口占 2/3 高、满宽；绘图区在下方同宽、占 1/3。
        // splitV 为视口高度占主列的比例（可拖拽 0.42–0.86）；auxA/auxB 为辅助视图开关（默认不显示）。
        // V1.5：中央版面改为「单页大版面」——stagePane 指定当前独占显示的板块
        //       （map 世界地图 / terrain 三维地形 / core 声场切面⊗声线），一次只看一个。
        splitV: 0.72, auxA: false, auxB: false, stagePane: 'map'   // V3.1：默认显示世界地图板块
      },
      units: 'standard'
    };
  }
  const toast = m => UI.toast(m);

  /* ------------------------------------------------------------- 视图切换 */
  /**
   * V1.5：中央版面改为「单页大版面」—— 世界地图 / 三维地形 / 声场切面⊗声线
   * 三个板块不再并排，而是由顶部切换条（或 Alt+1/2/3）选中其一，独占整个中央版面。
   * 隐藏板块的容器尺寸为 0，切回时必须重建画布尺寸再重绘，否则 WebGL / Canvas 会画成空白。
   */
  const STAGE_PANES = ['map', 'terrain', 'core', 'ocean', 'kb'];
  const STAGE_HINTS = {
    map: '世界地图（选定仿真区域）—— 🖐 手掌漫游（左键拖动 · 东西环绕）/ 框选模式圈选海域 / ✔ 确认仿真区域',
    terrain: '三维地形（选择发射接收）—— 拖动声源 / 接收阵列布放（越界自动收回），四视角一键切换',
    core: '声场分析（声场切面声线轨迹）—— 全区域声场仿真的观察切面，「选择 / 平移」可让切面自由活动（严格限制在区域内）',
    ocean: '海洋环境（查看全球海洋环境）—— WOA23 温盐气候态 + GODAS 表层流：填色等值图 / 矢量箭头 · 滚轮缩放 / 拖动平移 / 双击复位 / 单击精确取点 · 取点联动右侧垂向剖面与 12 月时间序列',
    kb: '基础知识（海洋声传播原理）—— 六章图文 + 10 个互动实验室：海洋环境 / 地形对声传播的影响、射线·简正波·抛物方程·波数积分的公式与推导。左侧章节树可跳转，参数为独立沙盒（不影响仿真）'
  };
  /** 按当前板块重建画布尺寸并重绘（切换板块 / 窗口尺寸变化 / 分隔条拖动后调用） */
  function refreshStage() {
    const k = (ST.view && ST.view.stagePane) || 'core';
    if (k === 'map') { redrawMap(); return; }
    if (k === 'terrain') { R3.resize(); R3.render(); return; }
    if (k === 'ocean') { if (OAS.Ocean) OAS.Ocean.onShow(); return; }
    /* V8.0：基础知识板块 —— 画布按需挂载 / 按当前宽度重画（参数独立，不碰任何仿真态） */
    if (k === 'kb') { if (OAS.KB) OAS.KB.onShow(); return; }
    if (RC) { RC.resize(); RC.render(); }
    redrawCoreView();
  }
  /** 切换到指定板块（'map' | 'terrain' | 'core'）。quiet=true 只切显示、不重绘（启动时用） */
  function setStagePane(name, quiet) {
    const k = STAGE_PANES.indexOf(name) >= 0 ? name : 'core';
    if (ST.view) ST.view.stagePane = k;
    U.$$('#stage-tabs .stab').forEach(b => b.classList.toggle('active', b.dataset.pane === k));
    U.$$('#panes > .pane').forEach(p => p.classList.toggle('active', p.dataset.pane === k));
    const hint = document.getElementById('stage-hint');
    if (hint && STAGE_HINTS[k]) hint.textContent = STAGE_HINTS[k];
    /* V8.0：基础知识板块只占用中央版面（左侧八大参数栏保留），
     * 下方「分析绘图区」与上下分隔条整体隐藏 —— 那里画的是仿真结果，与知识无关。 */
    const mc = document.getElementById('main-col');
    if (mc) mc.classList.toggle('kb-mode', k === 'kb');
    if (quiet) return;
    // 等浏览器完成 display 切换（布局生效）后再量尺寸，避免拿到 0；
    // 再留一次 120ms 兜底：极少数情况下首帧 rAF 早于样式重算，画布会停在旧尺寸。
    const doRefresh = () => { refreshStage(); if (k === 'map') redrawPlots(); };
    const canvasOK = () => {
      /* V8.0：基础知识板块没有 WebGL/canvas 主体，只量板块容器 —— 有宽度即视为布局完成 */
      if (k === 'kb') { const p = document.getElementById('pane-kb'); return !!(p && p.clientWidth > 200); }
      const sel = k === 'core' ? '#viewportCore canvas' : (k === 'terrain' ? '#viewport3d canvas' : (k === 'ocean' ? '#oceanCanvas' : '#mapCanvas'));
      if (k === 'ocean') {
        const c = document.getElementById('oceanCanvas');
        const r = c && c.getBoundingClientRect();
        return !!(r && r.width > 120 && r.height > 80);
      }
      const c = document.querySelector(sel);
      const host = k === 'core' ? document.getElementById('viewportCore') : (k === 'terrain' ? document.getElementById('viewport3d') : document.getElementById('mapCanvas'));
      return !!(c && host && c.clientWidth >= host.clientWidth - 2 && c.clientWidth > 100);
    };
    requestAnimationFrame(() => {
      doRefresh();
      setTimeout(() => { if (!canvasOK()) doRefresh(); }, 120);
    });
    U.log('视图', '切换板块：' + ({ map: '①世界地图', terrain: '②三维地形', core: '③声场切面⊗声线', ocean: '④海洋环境', kb: '⑤基础知识' }[k]));
  }
  function currentStagePane() { return (ST && ST.view && ST.view.stagePane) || 'core'; }

  /**
   * 兼容入口（旧脚本 / 冒烟调用）：map → 板块①，3d / rays → 板块②。
   */
  function setViewMode(m) {
    ST.view.viewMode = m === 'map' ? 'map' : (m === 'rays' ? 'rays' : '3d');
    if (m === 'rays') ST.view.showRays = true;
    setStagePane(m === 'map' ? 'map' : 'terrain');
    redraw3D(); refreshSliceCtrl();
  }
  function setPlotMode(m) {
    ST.view.plotMode = m;
    U.$$('#plot-tabs button[data-plot]').forEach(b => b.classList.toggle('active', b.dataset.plot === m));
    redrawPlots();
    redraw3D();
  }

  /* --------------------------------------------------- 主题切换（V1.1） */
  /** 应用主题到三维场景并全量重绘（Canvas 无法继承 CSS 变量，必须显式重画） */
  function applyTheme() {
    if (!ST) return;
    R3.setTheme(T());
    if (RC) RC.setTheme(T());
    redrawMap();
    redraw3D();
    redrawPlots();
    updateLegend();
  }

  /* ------------------------------------------------ 上下分栏（V1.2 新布局） */
  /**
   * 设置视口高度占主列的比例：frac = 视口高度 / (视口 + 绘图区)，
   * 默认 2/3（即「上 2/3 视口 + 下 1/3 绘图」），可拖拽 0.42–0.86。
   */
  function applySplitV(frac, live) {
    const mc = document.getElementById('main-col');
    const stage = document.getElementById('stage');
    const sp = document.getElementById('hsplitter');
    if (!mc || !stage || !sp) return;
    const f = U.clamp(frac === undefined ? (ST.view.splitV || 0.667) : frac, 0.42, 0.86);
    ST.view.splitV = f;
    const avail = Math.max(220, mc.clientHeight - (sp.offsetHeight || 6));
    stage.style.flex = '0 0 ' + Math.round(avail * f) + 'px';
    if (!live) { refreshStage(); redrawPlots(); }
  }

  /* ------------------------ 辅助视图（V1.2：按钮弹出，默认不显示） ------------------------ */
  const AUX_TITLES = {
    slice: ['海洋环境剖面（SSP）', '多途到达结构'],
    wave: ['信道冲激响应 h(t)', '多途到达结构'],
    spec: ['功率谱密度 PSD', '1/3 倍频程谱'],
    tf: ['接收时域波形', '多途到达结构'],
    arrival: ['信道冲激响应 h(t)', '接收时域波形'],
    profile: ['温度 / 盐度 / 密度剖面', 'Thorp 吸收系数'],
    bearing: ['方位历程图 BTR', '峰值波束输出'],
    coverage: ['信噪比 SNR 分布', '等 SNR 线（含 DT 等值线）']
  };

  /** 显示 / 隐藏辅助视图窗口，并同步按钮状态与标题 */
  function setAux(which, on) {
    const key = which === 'a' ? 'auxA' : 'auxB';
    ST.view[key] = !!on;
    const win = document.getElementById('aux-' + which);
    const btn = document.getElementById('btn-aux-' + which);
    if (win) win.classList.toggle('show', !!on);
    if (btn) {
      btn.classList.toggle('active-aux', !!on);
      btn.textContent = (on ? '− ' : '＋ ') + '辅助视图 ' + which.toUpperCase();
    }
    if (on && win) {
      // 首次弹出时给一个不与另一个窗口重叠的位置
      if (!win.dataset.placed) {
        const mc = document.getElementById('main-col');
        const W = mc ? mc.clientWidth : 1200;
        win.style.left = (which === 'a' ? 18 : Math.max(18, W - win.offsetWidth - 18)) + 'px';
        win.style.top = (which === 'a' ? 16 : 72) + 'px';
        win.dataset.placed = '1';
      }
      setTimeout(redrawPlots, 20);
    }
  }

  /** 更新辅助窗口标题 */
  function refreshAuxTitles() {
    const t = AUX_TITLES[ST.view.plotMode] || ['辅助视图 A', '辅助视图 B'];
    const ea = document.getElementById('aux-a-title'), eb = document.getElementById('aux-b-title');
    if (ea) ea.textContent = t[0];
    if (eb) eb.textContent = t[1];
  }

  /** 让辅助窗口可拖动（按住标题栏），并限制在主列范围内 */
  function makeAuxDraggable(win, head) {
    if (!win || !head) return;
    head.addEventListener('mousedown', e => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      const mc = document.getElementById('main-col');
      const wr = win.getBoundingClientRect(), mr = mc.getBoundingClientRect();
      const off = { x: e.clientX - wr.left, y: e.clientY - wr.top };
      const move = ev => {
        const x = U.clamp(ev.clientX - mr.left - off.x, 0, Math.max(0, mr.width - win.offsetWidth));
        const y = U.clamp(ev.clientY - mr.top - off.y, 0, Math.max(0, mr.height - 36));
        win.style.left = x + 'px'; win.style.top = y + 'px';
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  }

  /* ------------------------------------------------------------- 区域 / 地图 */
  /* V3.2：默认海域与默认布放 —— 打开软件即载入「东沙群岛附近陆坡」，
   * 默认声源（常规潜艇）摆在区域中心偏西 1/3、默认接收（单点监测）居中偏东 1/3。 */
  const DEFAULT_SAMPLE_KEY = 'dongsha_area';
  /**
   * V4.0：区域变更后的统一布放 —— 首个（主）声源摆到区域中心偏西 1/3、
   * 首个接收单元摆到偏东 1/3，其余声源 / 接收站沿纬度向两侧均匀展开。
   * 深度按当地水柱钳制（留 15% 底距）。V3.2 及以前只做「越界收回边界」，
   * 结果是旧点位全部被挤到同一个角点上，且与声源的相对几何失真。
   */
  function placeUnitsInRegion() {
    const r = ST.region;
    if (!r) return;
    const w = r.lonMax - r.lonMin, h = r.latMax - r.latMin;
    const latC = (r.latMin + r.latMax) / 2;
    const lonW = r.lonMin + w / 3, lonE = r.lonMin + w * 2 / 3;
    const place = (o, lon, lat, want) => {
      const bed = G.depthAt(r, lon, lat);
      const lim = (isFinite(bed) && bed > 6) ? bed * 0.85 : want;
      Object.assign(o, {
        lon: +U.clamp(lon, r.lonMin + w * 0.02, r.lonMax - w * 0.02).toFixed(4),
        lat: +U.clamp(lat, r.latMin + h * 0.02, r.latMax - h * 0.02).toFixed(4),
        depth: +Math.max(3, Math.min(want, lim)).toFixed(1)
      });
    };
    const ns = ST.sources.length, nr = ST.receivers.length;
    ST.sources.forEach((s, i) => place(s, lonW, latC + (i - (ns - 1) / 2) * h * 0.12, s.depth || 120));
    ST.receivers.forEach((rx, j) => place(rx, lonE, latC + (j - (nr - 1) / 2) * h * 0.12, rx.depth || 150));
    const s0 = ST.sources[0], r0 = ST.receivers[0];
    if (s0 && r0) Object.assign(ST.view, {
      srcLon: s0.lon, srcLat: s0.lat, srcDepth: s0.depth,
      rxLon: r0.lon, rxLat: r0.lat, rxDepth: r0.depth
    });
    if (s0 && ST.sonar) { ST.sonar.targetDepth = s0.depth; ST.sonar.sl = s0.sl; }
    if (s0) ST.cfg.srcDepth = s0.depth;
    if (UI._sel) { UI._sel.srcIdx = -1; UI._sel.rxIdx = -1; }   // V7.4：默认不选中（不显示高亮环与坐标系）
    U.log('地形', '按新仿真区域重新布放：声源 → 西 1/3（' + (s0 ? s0.lon.toFixed(3) + '°E' : '—') +
      '），接收 → 东 1/3（' + (r0 ? r0.lon.toFixed(3) + '°E' : '—') + '）');
  }
  function autoLoadRegion() {
    const list = G.listSamples();
    if (!list.length) return;
    const key = list.some(x => x.id === DEFAULT_SAMPLE_KEY) ? DEFAULT_SAMPLE_KEY : list[0].id;
    // V3.1：fine 层 15″ 数据按组分卷懒加载 —— 启动时异步补载默认海域，不阻塞首屏
    if (!G.sampleReady(key)) {
      G.ensureSample(key, ok => {
        if (!ok) return;
        autoLoadRegion();
        UI.refresh(); redrawMap(); redraw3D(); refreshSliceCtrl(); redrawPlots();
      });
      return;
    }
    const sm = G.getSample(key);
    ST.regionSampleKey = key;
    ST.selection = { type: 'rect', rect: [sm.lonMin, sm.latMin, sm.lonMax, sm.latMax] };
    Object.assign(ST.view, { lonMin: sm.lonMin, lonMax: sm.lonMax, latMin: sm.latMin, latMax: sm.latMax });
    ST.region = G.clipRegion(key, { lonMin: sm.lonMin, lonMax: sm.lonMax, latMin: sm.latMin, latMax: sm.latMax }, ST.view.gridN);
    ST.env.bottomDepth = Math.max(50, ST.region.stats ? ST.region.stats.maxDepth : 1000);
    ST.cfg.zMax = U.clamp(Math.ceil(ST.env.bottomDepth / 100) * 100, 100, 11000);
    // 计算距离覆盖整个区域（切面要贯穿到区域边界，边缘不能出现“未计算”空白）
    const kx0 = 111320 * Math.cos(U.deg2rad((sm.latMin + sm.latMax) / 2));
    const diag0 = Math.hypot((sm.lonMax - sm.lonMin) * kx0, (sm.latMax - sm.latMin) * 110540);
    ST.cfg.maxRange = Math.max(20000, Math.min(400000, Math.ceil(diag0 / 5000) * 5000));
    placeUnitsInRegion();
    resetMultiBase();
    // V5.0：启动阶段延迟同步环境（避免与首屏渲染抢带宽，WOA 分卷 5.4MB 从本地盘加载）
    setTimeout(function () { autoEnvForRegion('启动默认海域'); }, 900);
    // V3.1：启动不缩放到默认海域 —— 主屏幕保持整幅世界地图（用户圈选/确认时才定位）
  }
  /** V1.3：多声源切面基准点复位到区域中心 */
  function resetMultiBase() {
    if (!ST.region) return;
    ST.view.multiBaseLon = +(((ST.region.lonMin + ST.region.lonMax) / 2).toFixed(3));
    ST.view.multiBaseLat = +(((ST.region.latMin + ST.region.latMax) / 2).toFixed(3));
  }
  /** V1.3：防御——基准点跑到区域外（换区/导入旧方案）时自动复位，避免切面采不到任何声场 */
  function ensureMultiBase() {
    if (!ST.region) return;
    const { multiBaseLon: lo, multiBaseLat: la } = ST.view;
    const pad = 0.5;   // 允许基准点略出界（半格余量）
    if (lo < ST.region.lonMin - pad || lo > ST.region.lonMax + pad ||
        la < ST.region.latMin - pad || la > ST.region.latMax + pad) {
      resetMultiBase();
    }
  }
  /** V1.4：任意经纬度夹紧到仿真区域内（留 0.2% 内边距，确保落在 DEM 网格上） */
  function clampLL(lon, lat) {
    if (!ST.region) return { lon, lat };
    const pl = (ST.region.lonMax - ST.region.lonMin) * 0.002;
    const pa = (ST.region.latMax - ST.region.latMin) * 0.002;
    return {
      lon: U.clamp(lon, ST.region.lonMin + pl, ST.region.lonMax - pl),
      lat: U.clamp(lat, ST.region.latMin + pa, ST.region.latMax - pa)
    };
  }
  /**
   * V1.4：把越界的声源 / 接收端收回仿真区域。
   * 放在区域变更、方案载入、算例载入之后调用 —— 落在区域外的点位读不到任何场数据。
   */
  function clampMarkersToRegion(silent) {
    if (!ST.region) return 0;
    let n = 0;
    const fix = (o) => {
      const c = clampLL(o.lon, o.lat);
      if (Math.abs(c.lon - o.lon) > 1e-9 || Math.abs(c.lat - o.lat) > 1e-9) {
        o.lon = +c.lon.toFixed(5); o.lat = +c.lat.toFixed(5); n++;
      }
    };
    (ST.sources || []).forEach(fix);
    (ST.receivers || []).forEach(fix);
    if (n && !silent) {
      toast(n + ' 个声源 / 接收端原在仿真区域外，已收回区域边界内');
      U.log('布放', n + ' 个点位越界，已收回仿真区域');
    }
    return n;
  }

  function redrawMap() {
    const cv = document.getElementById('mapCanvas');
    if (!cv) return;
    // V1.5：地图板块未显示时容器尺寸为 0，跳过绘制（表单值仍同步），切回时由 refreshStage() 重绘
    if (currentStagePane() !== 'map' || cv.clientWidth < 40 || cv.clientHeight < 40) { syncMapForm(); return; }
    mapInfo = PL.map(cv, {
      // V3.1：不强制 fine —— 由 plot2d 按视野跨度选档（>30° 用 1:110m 粗环，
      //        ≤30° 才用 1:10m 精细环；精细环分卷按需懒加载，到位后自动重绘）
      bbox: ST.view.mapBBox, samples: G.listSamples(),
      selection: ST.selection,
      sources: ST.sources, receivers: ST.receivers,
      sliceLine: sliceTrace(),
      title: '世界地图 · 仿真区域'
    });
    // 视口说明直接反映「实际绘制视窗」（等经纬度 1:1 投影会自动扩展视窗）
    const tip = document.getElementById('map-scale-tip');
    if (tip && mapInfo) {
      const b = mapInfo.bbox;
      tip.textContent = '视窗 ' + U.fmt(b[2] - b[0], 1) + '°×' + U.fmt(b[3] - b[1], 1) + '° · ' +
        ({ hand: '🖐 左键拖动平移（东西环绕）· 滚轮缩放', rect: '▭ 左键拖出框选' }[ST.view.mapTool] || '');
    }
    syncMapForm();
  }
  // V3.1：1:10m 海岸线精细环懒加载到位后，重绘一次地图（粗环 → 精细环无缝接续）
  G.onCoastFineReady = function () { try { redrawMap(); } catch (e) { } };
  /** 地图表单与状态同步（圈选经纬度边界） */
  function syncMapForm() {
    const set = (id, v) => { const el = document.getElementById(id); if (el && el.value !== String(v)) el.value = v; };
    set('map-lon-min', ST.view.lonMin.toFixed(2));
    set('map-lon-max', ST.view.lonMax.toFixed(2));
    set('map-lat-min', ST.view.latMin.toFixed(2));
    set('map-lat-max', ST.view.latMax.toFixed(2));
    // V5.5：原「区域 … 最大水深 …」浮层文字已删除（区域与水深见底部状态栏「区域」项）
  }
  function updateSelectionFromInputs() {
    ST.selection = { type: 'rect', rect: [ST.view.lonMin, ST.view.latMin, ST.view.lonMax, ST.view.latMax] };
  }
  /* ---------------- V1.4：地图缩放 / 平移 / 区域确认（全部在地图板块内完成） ---------------- */
  /** 设置地图视窗（保持等经纬度 1:1，纬度限制 ±85°，经度跨度 0.02°~360°） */
  function setMapBBox(b) {
    let [x0, y0, x1, y1] = b;
    if (x1 < x0) { const t = x0; x0 = x1; x1 = t; }
    if (y1 < y0) { const t = y0; y0 = y1; y1 = t; }
    const minSpan = 0.02;
    if (x1 - x0 < minSpan) { const c = (x0 + x1) / 2; x0 = c - minSpan / 2; x1 = c + minSpan / 2; }
    if (y1 - y0 < minSpan) { const c = (y0 + y1) / 2; y0 = c - minSpan / 2; y1 = c + minSpan / 2; }
    if (x1 - x0 > 360) { const c = (x0 + x1) / 2; x0 = c - 180; x1 = c + 180; }
    // V3.1：经度允许环绕（可越过 ±180°，绘制层按 ±360° 平移复制）；纬度硬限 ±85°（到极区即停）
    if (y0 < -85) { const d = -85 - y0; y0 += d; y1 += d; }
    if (y1 > 85) { const d = y1 - 85; y0 -= d; y1 -= d; }
    ST.view.mapBBox = [x0, y0, x1, y1];
    redrawMap();
  }
  /** 以屏幕某点为中心缩放（k>1 缩小，k<1 放大） */
  function mapZoomAt(k, lon, lat) {
    const b = (mapInfo && mapInfo.bbox) || ST.view.mapBBox;
    const c = (lon === undefined) ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : [lon, lat];
    setMapBBox([c[0] + (b[0] - c[0]) * k, c[1] + (b[1] - c[1]) * k, c[0] + (b[2] - c[0]) * k, c[1] + (b[3] - c[1]) * k]);
  }
  function mapZoomCenter(k) {
    const b = (mapInfo && mapInfo.bbox) || ST.view.mapBBox;
    mapZoomAt(k, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  }
  /** 地图视窗适配当前仿真区域（留 60% 余量，便于继续框选） */
  function fitMapToRegion() {
    const r = ST.region;
    if (!r) return;
    const cx = (r.lonMin + r.lonMax) / 2, cy = (r.latMin + r.latMax) / 2;
    const dx = Math.max(0.3, (r.lonMax - r.lonMin) * 1.7), dy = Math.max(0.3, (r.latMax - r.latMin) * 1.7);
    setMapBBox([cx - dx / 2, cy - dy / 2, cx + dx / 2, cy + dy / 2]);
  }
  /* ---------------- V3.1：地图鼠标模式（手掌漫游 / 框选；V5.0 取消多边形） ---------------- */
  const MAPTOOL_TIP = {
    hand: '🖐 漫游中 · 左键拖动平移（东西环绕）· 滚轮缩放',
    rect: '▭ 框选：左键拖出红框 → 按「✔ 确认仿真区域」生效'
  };
  /** 切换地图鼠标模式。quiet=true 只同步 UI 不重绘（启动时用） */
  function setMapTool(v, quiet) {
    if (!{ hand: 1, rect: 1 }[v]) v = 'hand';
    ST.view.mapTool = v; ST.view.selectMode = v;
    U.$$('#pane-map [data-maptool]').forEach(b => b.classList.toggle('active', b.dataset.maptool === v));
    const cv = document.getElementById('mapCanvas');
    if (cv) cv.style.cursor = v === 'hand' ? 'grab' : 'crosshair';
    const tip = document.getElementById('map-scale-tip');
    if (tip && mapInfo) {
      const b = mapInfo.bbox;
      tip.textContent = '视窗 ' + U.fmt(b[2] - b[0], 1) + '°×' + U.fmt(b[3] - b[1], 1) + '° · ' + MAPTOOL_TIP[v];
    } else if (tip) tip.textContent = MAPTOOL_TIP[v];
    if (!quiet) redrawMap();
  }
  /** V1.4：确认仿真区域 —— 用当前圈选范围裁剪 GEBCO 地形，并把越界点位收回区内 */
  function confirmRegion() {
    const b = { lonMin: ST.view.lonMin, lonMax: ST.view.lonMax, latMin: ST.view.latMin, latMax: ST.view.latMax };
    if (!(b.lonMax - b.lonMin > 0.01 && b.latMax - b.latMin > 0.01)) {
      toast('圈选范围过小（经纬度跨度需 > 0.01°）'); return;
    }
    A.clipRegion();
  }

  /* ------------------------------------------------------------- 三维视图 */
  let lastRegionRef = null;
  /** V1.3：当前所有可用声场（每个启用声源一个，run() 逐源计算） */
  function fieldEntries() {
    if (ST.fieldList && ST.fieldList.length) return ST.fieldList;
    if (ST.field) return [{ srcIdx: 0, src: ST.sources[0], field: ST.field }];
    return [];
  }
  /** V1.3：单声源模式当前选中的声场条目 */
  function activeEntry() {
    const es = fieldEntries();
    if (!es.length) return null;
    return es.find(x => x.srcIdx === ST.view.fieldSrc) || es[0];
  }
  /** V1.3：多声源共同作用 —— 任意点总声压级 SPL = 10log10 Σ 10^((SLi−TLi)/10)。
   *  V2.5：所有声源在该点都无声线解（TL 填充 160）时返回 NaN（影区），
   *  显示层不再把「无解填充值」当成真实声场渲染成色标端色（jet 下的大片红色）。 */
  function splAtLonLat(lon, lat, depth) {
    let acc = 1e-30, anyValid = false;
    for (const e of fieldEntries()) {
      const b = G.radialBearing(e.src.lon, e.src.lat, lon, lat);
      if (b.range > e.field.ranges[e.field.ranges.length - 1] * 1.000001) continue;
      const tl = SN.tlFromField(e.field, b.az, b.range, depth);
      if (!isFinite(tl) || tl >= 159.99) continue;   // 无声线解（影区填充值）
      acc += Math.pow(10, (e.src.sl + S.directivityDB(e.src, b.az) - tl) / 10);   // V5.8：发射指向性 D(az) 计入
      anyValid = true;
    }
    return anyValid ? 10 * Math.log10(acc) : NaN;
  }
  /** V1.3：多声源合成 SPL 的显示范围（粗采样估计） */
  function multiSplRange() {
    const L = ST.cfg.maxRange, base = { lon: ST.view.multiBaseLon, lat: ST.view.multiBaseLat };
    const az = U.deg2rad(ST.view.multiAz || 0);
    let mn = 1e9, mx = -1e9;
    for (let i = 0; i <= 12; i++) {
      const r = -L + 2 * L * i / 12;
      const p = G.polarToLonLat(base.lon, base.lat, az, r);
      for (let k = 0; k <= 6; k++) {
        const z = ST.cfg.zMax * k / 6;
        const v = splAtLonLat(p.lon, p.lat, z);
        if (!isFinite(v)) continue;
        mn = Math.min(mn, v); mx = Math.max(mx, v);
      }
    }
    if (mn > mx) { mn = 40; mx = 110; }
    return [Math.floor(mn), Math.ceil(mx)];
  }
  /**
   * V1.4：统一的切面几何 —— 「基准点 + 方位 + 区域内裁剪」
   *   · 单声源：基准点 = 声源（可沿切面法向平移 sliceOff，0 即严格过声源）；
   *   · 多声源：基准点 = 任意可选点（multiBaseLon/Lat），切面与声源无关；
   *   · 两者的显示范围都由「切面与仿真区域矩形的交集」决定，绝不跑出区域。
   * 返回 {anchor, azDeg, rMin, rMax, valid, single, src, entry}
   */
  function sliceGeom() {
    if (!ST.region) return null;
    const single = ST.view.fieldMode !== 'multi';
    let anchor, azDeg, src = null, entry = null, off = 0;
    if (single) {
      entry = activeEntry();
      if (!entry) return null;
      src = entry.src;
      azDeg = ((ST.view.sliceAz || 0) % 360 + 360) % 360;
      off = ST.view.sliceOff || 0;
      // 法向 = 方位 + 90°：正偏移把切面推向切面右侧，负偏移推向左侧
      anchor = off ? G.polarToLonLat(src.lon, src.lat, U.deg2rad(azDeg + 90), off) : { lon: src.lon, lat: src.lat };
    } else {
      ensureMultiBase();
      azDeg = ((ST.view.multiAz || 0) % 360 + 360) % 360;
      anchor = { lon: ST.view.multiBaseLon, lat: ST.view.multiBaseLat };
    }
    // 切面必须贯穿整个仿真区域：以区域对角线为上限，由矩形求交得到真实端点
    const kx = 111320 * Math.cos(U.deg2rad((ST.region.latMin + ST.region.latMax) / 2));
    const diag = Math.hypot((ST.region.lonMax - ST.region.lonMin) * kx,
      (ST.region.latMax - ST.region.latMin) * 110540);
    const limit = diag + Math.abs(off) * 2 + 2000;
    const rr = G.lineRangeInBBox(anchor.lon, anchor.lat, U.deg2rad(azDeg), ST.region, limit);
    return {
      single, entry, src, anchor, azDeg, off,
      rMin: rr ? rr[0] : 0, rMax: rr ? rr[1] : limit,
      valid: !!rr, limit,
      horizontal: ST.view.sliceType === 'horizontal'
    };
  }
  /** 某点在所有声源声场中是否至少有一个落在计算距离内（距离外一律不外推） */
  function anyInRange(lon, lat) {
    for (const e of fieldEntries()) {
      const b = G.radialBearing(e.src.lon, e.src.lat, lon, lat);
      if (b.range <= e.field.ranges[e.field.ranges.length - 1] * 1.000001) return true;
    }
    return false;
  }
  /** 切面采样器：(r, z) -> dB。按「地理点 -> 各声源方位/距离」取场，切面平移后仍然物理正确 */
  function sliceSampler(g, qty) {
    const q = qty || ST.view.fieldQty || 'tl';
    const az = U.deg2rad(g.azDeg);
    const rMaxField = g.single ? g.entry.field.ranges[g.entry.field.ranges.length - 1] : Infinity;
    // V2.3：超过声场计算深度的部分不采样（tlFromField 会钳位拍平，必须先挡掉）
    const dMaxField = g.single ? g.entry.field.depths[g.entry.field.depths.length - 1] : Infinity;
    return (a, r, z) => {
      const p = G.polarToLonLat(g.anchor.lon, g.anchor.lat, az, r);
      if (g.single) {
        if (Math.abs(r) > rMaxField * 1.000001 || z > dMaxField + 0.5) return NaN;  // V4.1：负 r（反方位一侧）同样有效
        const b = G.radialBearing(g.src.lon, g.src.lat, p.lon, p.lat);
        const v = SN.tlFromField(g.entry.field, b.az, b.range, z);
        // V2.5：无声线解（影区填充 160 dB）按无有效数据显示，
        // 不再渲染成色标端色（jet 大片红色 / ocean 大片近白）
        if (!(isFinite(v) && v < 159.99)) return NaN;
        // V4.0：显示量可选 —— 传播损失 TL（默认）或接收声压级 SPL = 声源级 + D(az) − TL
        // V5.8：发射指向性增益 D(az) 计入 SPL（扇形/圆柱指向性随方位变化）
        return q === 'spl' ? (g.src.sl + S.directivityDB(g.src, b.az) - v) : v;
      }
      if (z > dMaxField + 0.5) return NaN;
      if (!anyInRange(p.lon, p.lat)) return NaN;
      return splAtLonLat(p.lon, p.lat, z);
    };
  }
  /** 水平切面采样器：(lon,lat,z) -> dB
   *  V2.4：海底遮蔽掩膜——该深度上不是水体（海底之下 / 陆地）一律返回 NaN，
   *  水平声场分布只在海水部分显示；海底的反射与吸收在传播模型内已计入
   *  （射线海底反射损失 / 模态海底吸收微扰 / PE 海绵吸收层），显示层不再外推。 */
  function sliceSamplerLL(g, qty) {
    const q = qty || ST.view.fieldQty || 'tl';
    return (lon, lat, z) => {
      const bed = ST.region ? G.depthAt(ST.region, lon, lat) : NaN;
      if (!isFinite(bed) || bed < z) return NaN;   // 海底以下 / 陆地：不是海水，无声场
      if (g.single) {
        if (z > g.entry.field.depths[g.entry.field.depths.length - 1] + 0.5) return NaN;  // 超计算深度不外推
        const b = G.radialBearing(g.src.lon, g.src.lat, lon, lat);
        if (b.range > g.entry.field.ranges[g.entry.field.ranges.length - 1] * 1.000001) return NaN;
        const v = SN.tlFromField(g.entry.field, b.az, b.range, z);
        if (!(isFinite(v) && v < 159.99)) return NaN;   // V2.5：影区（无解填充）不显示
        // V5.8：发射指向性增益 D(az) 计入 SPL
        return q === 'spl' ? (g.src.sl + S.directivityDB(g.src, b.az) - v) : v;
      }
      if (!anyInRange(lon, lat)) return NaN;
      return splAtLonLat(lon, lat, z);
    };
  }
  /** 切面在水平面上的迹线（地图板块显示，联动） */
  function sliceTrace() {
    const g = sliceGeom();
    if (!g || !g.valid || g.horizontal) return null;
    const az = U.deg2rad(g.azDeg);
    return {
      a: G.polarToLonLat(g.anchor.lon, g.anchor.lat, az, g.rMin),
      b: G.polarToLonLat(g.anchor.lon, g.anchor.lat, az, g.rMax),
      anchor: g.anchor
    };
  }
  /** 两个三维视图的选中高亮同步 */
  function setSelBoth() {
    const sel = { srcIdx: UI.getSel().srcIdx, rxIdx: UI.getSel().rxIdx };
    R3.setSelection(sel); if (RC) RC.setSelection(sel);
  }
  function markers3D() {
    const sel = { srcIdx: UI.getSel().srcIdx, rxIdx: UI.getSel().rxIdx };
    R3.setMarkers(ST.sources, ST.receivers, sel);
    if (RC) RC.setMarkers(ST.sources, ST.receivers, sel);
  }
  /* ---------------- V3.1：垂直拉伸「自动 / 手动」双模式 ----------------
   * 自动：按区域尺寸与最大深度配比（render3d.autoVerticalScale），换区域自动跟随；
   * 手动：拖滑条后锁定（对数刻度 0.5–2000×），点「自动」按钮恢复。 */
  const VLOG_LO = Math.log10(0.5), VLOG_HI = Math.log10(2000);
  const v2t = v => Math.round(1000 * (Math.log10(Math.max(0.5, v)) - VLOG_LO) / (VLOG_HI - VLOG_LO));
  const t2v = t => Math.pow(10, VLOG_LO + (VLOG_HI - VLOG_LO) * U.clamp(t, 0, 1000) / 1000);
  function setVScaleBoth(v) {
    R3.setVerticalScale(v);
    if (RC) RC.setVerticalScale(v);
    const out = document.getElementById('vscale-out');
    if (out) out.textContent = U.fmt(v, 1);
    const rg = document.getElementById('rng-vscale');
    if (rg && Math.abs(parseFloat(rg.value) - v2t(v)) > 0.5) rg.value = v2t(v);
  }
  /** 应用自动垂直拉伸（区域变化 / 点「自动」按钮时调用） */
  function applyAutoV() {
    const av = R3.autoVerticalScale ? R3.autoVerticalScale() : 1;
    setVScaleBoth(av);
  }
  /* ---------------- V5.2：海底精细网格开关（三维地形 / 声场分析 共用同一状态） ----------------
   * 网格线沿 GEBCO 高程网格逐点贴附真实海底起伏（见 render3d.buildTerrainGrid），
   * 打开后地形轮廓、海山、陆坡细节被网线勾出，视觉上更精细；关闭时零几何开销。 */
  function applyTerrainGrid(on) {
    ST.view.terrainGrid = !!on;
    R3.setTerrainGrid(ST.view.terrainGrid);
    if (RC) RC.setTerrainGrid(ST.view.terrainGrid);
    updateGridBtns();
  }
  function updateGridBtns() {
    const on = !!ST.view.terrainGrid;
    ['btn-grid-3d', 'btn-grid-core'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  /* ---------------- V5.6：海底图（彩色海底地形面）显示开关（两板块共用） ----------------
   * 「海底图」与「网格」相互独立、都为可选择项；海底图隐藏 + 网格打开 = 线框地形。 */
  function applyTerrainSurface(on) {
    ST.view.terrainSurface = !!on;
    R3.setTerrainSurface(ST.view.terrainSurface);
    if (RC) RC.setTerrainSurface(ST.view.terrainSurface);
    updateTerrainBtns();
  }
  function updateTerrainBtns() {
    const on = ST.view.terrainSurface !== false;
    ['btn-terrain-3d', 'btn-terrain-core'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  /* ---------------- V7.2：海面图（半透明海平面）显示开关（两板块共用） ----------------
   * 与「海底图」同款交互：可选择项，再点一次恢复；隐藏后俯视可直视水体与海底地形。 */
  function applySeaSurface(on) {
    ST.view.seaSurface = !!on;
    R3.setSeaSurface(ST.view.seaSurface);
    if (RC) RC.setSeaSurface(ST.view.seaSurface);
    updateSeaBtns();
  }
  function updateSeaBtns() {
    const on = ST.view.seaSurface !== false;
    ['btn-sea-3d', 'btn-sea-core'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  /* ---------------- V7.5：切面图不透明度（声场分布图 / 被探范围图） ----------------
   * 需求：两张分析图都要能调透明度，默认不透明。
   * 实现要点：
   *   · 两张图互斥（同一时刻只显示一张），因此各存一份设置 —— fieldAlpha / covAlpha，
   *     切到哪张图，滑条就显示并作用于哪一张，互不干扰（不是同一个数被两图共用）；
   *   · 三维切面：只改贴图材质 opacity（RC.setSliceAlpha），**不重算声场、不重建纹理** → 拖动即时；
   *   · 下栏 2D 切面图：PL.heatmap 的 opt.alpha —— 仅热力图栅格与沉积层填充变透明，
   *     等值线 / 海底地形线 / 坐标刻度 / 图例恒为不透明，半透明时读数照样准；
   *   · 2D 重绘要重新采样（NX×ny 约 2.6 万点），用 rAF 节流合并连续拖动事件。
   * 为什么不直接调画布像素 alpha：那需要整幅重采样重绘，拖一次滑条要几十毫秒且三维重建纹理，
   * 用材质 opacity 才是真正的"零成本"调节，视觉等效。 */
  function alphaNow() {
    const k = ST.view.showCoverage ? 'covAlpha' : 'fieldAlpha';
    const v = ST.view[k];
    return isFinite(v) ? U.clamp(v, 0.1, 1) : 1;
  }
  let alphaRaf = 0;
  function schedulePlotRedraw() {
    if (alphaRaf) return;
    alphaRaf = requestAnimationFrame(() => {
      alphaRaf = 0;
      if (ST.field) redrawPlots();
    });
  }
  /** 刷新不透明度控件（存在计算结果才显示；数值 / 标签随当前图切换） */
  function refreshAlphaCtl() {
    const box = document.getElementById('alpha-float');
    if (!box) return;
    const show = !!ST.field;
    box.style.display = show ? 'block' : 'none';
    if (!show) return;
    const a = alphaNow();
    const rng = document.getElementById('rng-plot-alpha');
    const out = document.getElementById('plot-alpha-out');
    const lab = document.getElementById('alpha-lab');
    if (rng && document.activeElement !== rng) rng.value = String(a);
    if (out) out.textContent = Math.round(a * 100) + '%';
    if (lab) lab.textContent = ST.view.showCoverage ? '被探范围图' : '声场分布图';
  }
  /** 设置当前图的不透明度（量化到 5%，与滑条 step 对齐，避免数值读数与控件吸附互相打架） */
  function applyPlotAlpha(v, noRedraw) {
    const a = Math.round(U.clamp(isFinite(v) ? v : 1, 0.1, 1) * 20) / 20;
    ST.view[ST.view.showCoverage ? 'covAlpha' : 'fieldAlpha'] = a;
    if (RC) RC.setSliceAlpha(a);          // 三维切面：零成本即时生效
    refreshAlphaCtl();
    if (!noRedraw) schedulePlotRedraw();
    return a;
  }
  /** V1.4：三维地形视图 —— 地形 + 声源/接收模型（布放与拖拽） */
  function redrawTerrainView() {
    if (lastRegionRef !== ST.region) {
      R3.setRegion(ST.region);
      lastRegionRef = ST.region;
      applyAutoV();   // V3.1：换区域时按新区域尺寸/深度重新自动配比
    }
    // V7.1：被探范围只在声场切面（板块③）显示 —— 三维地形 / 海面不再叠加覆盖贴图
    if (ST.view.showVolume && ST.field && ST.view.fieldMode !== 'multi' && activeEntry()) {
      const ent = activeEntry(), f = ent.field;
      // V2.4：体渲染以声源为圆心 + 海底遮蔽掩膜（被海底挡住的深度层不显示声场颜色）
      R3.setVolumeField(f, { layers: ST.view.volumeLayers, cmap: ST.view.cmap, zMin: ST.view.zMin, zMax: ST.view.zMax, opacity: 0.16, srcLon: ent.src.lon, srcLat: ent.src.lat });
    } else R3.setVolumeField(null, { mode: 'none' });
  }
  /**
   * V1.4：核心板块 —— 声场切面 + 声线轨迹同屏
   *   切面范围严格取自 sliceGeom()（区域裁剪），并与底部 TL/SPL 剖面共用同一几何，
   *   因此在核心板块平移 / 旋转切面时，下方剖面图同步联动。
   *  V7.2：被探范围（原「探测覆盖」）开启时，切面纹理**整幅切换**为被探范围分区图
   *   （绿=可探测 / 黄=临界 / 红盲区 + 白色细线盲区边界 + 深色虚线可探测边界）——
   *   与声场分布图互斥，两张图分开看，不再叠加混色；关闭即恢复声场分布。
   *   口径 = 以**当前声源**为原点的声呐方程 SNR（近源可探测、远场超出检测阈即盲区）。
   */
  function covOn() { return !!ST.view.showCoverage && !!ST.field; }
  /** V7.1：被探范围所用的声场条目 —— 即切面当前查看的声源（多源时可用浮层按钮切换） */
  function covEntry() {
    const e = activeEntry();
    return e && e.field ? e : null;
  }
  /** V7.1：被探范围的评估参数 —— SL 取该声源自身声源级（多源切换即随之变化），
   *  NL / DI / DT / TS / 模式 / TL 修正取「探测评估」面板（同步主声源，可人工改） */
  function covParams() {
    const e = covEntry();
    const p = Object.assign({}, ST.sonar);
    if (e && isFinite(e.src.sl)) p.sl = e.src.sl;
    return p;
  }
  function redrawCoreView() {
    if (!RC) return;
    // V7.5：切面重建前先把材质 opacity 同步到「当前这张图」的设置（两张图各存一份 alpha）
    RC.setSliceAlpha(alphaNow());
    if (lastCoreRef !== ST.region) {
      RC.setRegion(ST.region);
      lastCoreRef = ST.region;
    }
    const g = ST.field ? sliceGeom() : null;
    if (!g) {
      RC.clearSlice(); RC.clearRays(); RC.setVolumeField(null, { mode: 'none' });
      updateCoreHud(null); updateCoreCbar(null); refreshCovPanel();
      return;
    }
    if (!g.valid) {
      // 切面完全移出区域：清空并提示（不允许显示区域外结果）
      RC.clearSlice(); RC.clearRays();
      updateCoreHud(null); updateCoreCbar(null); refreshCovPanel();
      return;
    }
    // V4.0：显示量（TL / SPL）决定色标范围与含义 —— SPL = 声源级 − TL，
    // 色彩与 TL 一一对应（同色同传播损失），只是刻度平移。
    let z0, z1, cbTitle;
    if (ST.view.fieldMode === 'multi') {
      [z0, z1] = multiSplRange();
      cbTitle = '总声压级 SPL (dB re 1μPa)';
    } else if (ST.view.fieldQty === 'spl') {
      // V4.1：SPL 色带上限锚定声源级 SL（= TL 0 dB，1 m 参考距离处的声压级）。
      // 物理闭环：色带顶 = SL；TL ≥ 0 恒成立 → SPL ≤ SL 恒成立。
      //（最近网格单元 SPL = SL − 10log₁₀(r₁) 略低于 SL 属网格分辨率效应，见色带标题提示）
      z0 = g.src.sl - ST.view.zMax; z1 = g.src.sl;
      cbTitle = '声压级 SPL (dB re 1μPa)';
    } else {
      z0 = ST.view.zMin; z1 = ST.view.zMax;
      cbTitle = '传播损失 TL (dB)';
    }
    // V7.2：被探范围（以当前声源为原点）—— 开启时切面整幅切换为分区图（covOnly），
    // 与声场分布两张图互斥；切面分区图与 2D 被探范围图共用同一声场条目与口径
    const ce = covEntry();
    const covOK = covOn() && !!ce && isFinite(effectiveDTNow());
    if (g.horizontal) {
      // V2.4：水平分布只在三维核心视图显示（下栏切面图只画垂直纵切面，画面比例才正确）；
      // 采样统一走 sliceSamplerLL —— 含海底遮蔽掩膜，被海底挡住的区域不显示声场颜色。
      const sLL = sliceSamplerLL(g);
      RC.setSlice({
        type: 'horizontal', center: { lon: (ST.region.lonMin + ST.region.lonMax) / 2, lat: (ST.region.latMin + ST.region.latMax) / 2 },
        depth: ST.view.sliceDepth,
        sample: (a, r, z) => sLL(g.anchor.lon, g.anchor.lat, z),
        sampleLL: sLL,
        zMin: z0, zMax: z1, cmap: ST.view.cmap,
        covOnly: covOK,
        covAtLL: covOK ? ((lon, lat) => covSNRAt(lon, lat, ST.view.sliceDepth, ce)) : undefined,
        covDT: covOK ? effectiveDTNow() : undefined
      });
      RC.clearRays();
    } else {
      const bathy = g.single
        ? G.makeBathyFn(ST.region, g.anchor.lon, g.anchor.lat, U.deg2rad(g.azDeg), { maxR: Math.max(Math.abs(g.rMin), Math.abs(g.rMax)) + 1000 })
        : (r => {
          const p = G.polarToLonLat(g.anchor.lon, g.anchor.lat, U.deg2rad(g.azDeg), r);
          const d = G.depthAt(ST.region, p.lon, p.lat);
          return isFinite(d) && d > 0 ? Math.min(d, ST.cfg.zMax) : ST.env.bottomDepth;
        });
      // 切面高度 = 该剖面实际最大水深（V2.3：与下方 2D 切面图纵轴一致，
      // 浅海切面不再被计算深度撑出一大片空白；超过计算深度的水层由采样器置 NaN）
      let seabedMax = 0;
      for (let i = 0; i <= 48; i++) seabedMax = Math.max(seabedMax, bathy(g.rMin + (g.rMax - g.rMin) * i / 48));
      RC.setSlice({
        type: 'vertical', center: g.anchor, azimuth: g.azDeg,
        rMin: g.rMin, rMax: g.rMax,
        zMaxPlot: Math.min(11000, Math.max(100, seabedMax * 1.05)),
        rValid: g.single ? g.entry.field.ranges[g.entry.field.ranges.length - 1] : ST.cfg.maxRange,
        sample: sliceSampler(g), zMin: z0, zMax: z1, cmap: ST.view.cmap,
        bathyFn: r => bathy(r),
        // 注意：covAt 按 (r, z) 两参调用（与 setSlice 的 sample(a,r,z) 不同，切面方位已由闭包绑定）
        covOnly: covOK,
        covAt: covOK ? ((r, z) => {
          const p = G.polarToLonLat(g.anchor.lon, g.anchor.lat, U.deg2rad(g.azDeg), r);
          return covSNRAt(p.lon, p.lat, z, ce);
        }) : undefined,
        covDT: covOK ? effectiveDTNow() : undefined
      });
      // 声线：单声源、且切面严格过声源时显示（切面平移后声线平面与切面不再重合）
      // V2.1：声线扇与切面方位同步（取最近计算方位的扇，不再固定 0° 方位）
      const azRad = U.deg2rad(g.azDeg);
      const fanIdx = g.single ? fanIndexForAz(g.entry.field, azRad) : -1;
      const fanOK = g.single && fanIdx >= 0 && ST.view.showRays && Math.abs(g.off) < 1 && g.entry.field.fans[fanIdx];
      if (fanOK) RC.setRays(raysFor3D(g.entry.field, azRad, g.src), g.azDeg, { lon: g.src.lon, lat: g.src.lat });
      else RC.clearRays();
    }
    // V7.1：海面不再画被探范围贴图（用户明确要求只在切面上显示，避免海面上一幅固定分区图）
    updateCoreHud(g);
    updateCoreCbar(g, z0, z1, cbTitle);
    refreshCovPanel();
  }
  /** V4.0：核心板块声场颜色条 —— 明确标注当前颜色是传播损失还是声压级
   *  V7.2：被探范围开启时切面换成独立分区图，颜色条必须跟着换，否则误导读图。
   *  V7.3：被探范围与声场分布**同一色系** —— 颜色条显示 SNR 色标（与切面 SNR 着色同范围、
   *  V7.3 同色系 SNR 连续着色，V7.4 改为语义三色（红可探/黄临界/绿盲区），
   *  分区界限（DT / DT−6）在图上以黑色细实线勾出。 */
  function updateCoreCbar(g, z0, z1, cbTitle) {
    const box = document.getElementById('core-cbar');
    if (!box) return;
    const raysBtn = document.getElementById('btn-core-rays');
    if (raysBtn) raysBtn.classList.toggle('on', !!ST.view.showRays);
    if (!g) { box.style.display = 'none'; return; }
    box.style.display = 'flex';
    const t = document.getElementById('cc-title'), bar = document.getElementById('cc-bar');
    const mx = document.getElementById('cc-max'), md = document.getElementById('cc-mid'), mn = document.getElementById('cc-min');
    // V7.4：被探范围模式 —— 语义三段图例（红可探 / 黄临界 / 绿盲区），并标注 DT 与 DT−6 的位置
    if (covOn() && covEntry()) {
      const dt = effectiveDTNow();
      if (t) {
        t.textContent = '被探范围 · 声源「' + covEntry().src.name + '」（DT = ' + U.fmt(dt, 1) + ' dB）';
        U.tip(t, '按声呐方程逐点计算该声源的接收信噪比：SNR = SL + D(az) − TL − NL + DI（主动再加 TS）。'
          + '<b style="color:#d64541">红 = 可探测</b>（SNR ≥ ' + U.fmt(dt, 1) + ' dB）、'
          + '<b style="color:#c79a2a">黄 = 临界</b>（' + U.fmt(dt - 6, 1) + ' ≤ SNR &lt; ' + U.fmt(dt, 1) + ' dB）、'
          + '<b style="color:#389e68">绿 = 盲区</b>（SNR &lt; ' + U.fmt(dt - 6, 1) + ' dB），三色之间平滑过渡；'
          + '<b>黑色细实线</b>为分区界限（SNR = ' + U.fmt(dt, 1) + ' / ' + U.fmt(dt - 6, 1) + ' dB）。'
          + '以声源为原点，与接收站摆放位置无关。可拖动本板块左上浮层的「检测阈 DT」滑条实时对比。');
      }
      if (bar) bar.style.background = SN.covGradientCSS();
      if (mx) mx.textContent = '可探 ≥ ' + U.fmt(dt, 1) + ' dB';
      if (md) md.textContent = '临界';
      if (mn) mn.textContent = '盲区 < ' + U.fmt(dt - 6, 1) + ' dB';
      return;
    }
    if (t) {
      t.textContent = cbTitle || '';
      // V4.1：SPL 模式下说明「色带顶 = 声源级」的物理含义与网格分辨率效应
      U.tip(t, ST.view.fieldMode !== 'multi' && ST.view.fieldQty === 'spl'
        ? '声压级 SPL = 声源级 SL − 传播损失 TL。<b>色带上限 = 声源级 SL</b>（TL = 0 dB，'
          + '即 1 m 参考距离处的声压级）。TL ≥ 0 恒成立，故 SPL ≤ SL 恒成立；'
          + '声源附近最近网格单元的 SPL = SL − 10·lg(r₁) 略低于 SL，是距离网格分辨率所致（非误差）。'
        : (cbTitle || ''));
    }
    if (bar) {
      // V5.3 修复：渐变必须「底→顶」从 colorAt(0)（蓝，zMin 色）排到 colorAt(1)（红，zMax 色），
      // 与场渲染（v=zMax→红）及标签（顶=cc-max 最大值）方向一致。旧版 stops 正序 + to bottom
      // 导致顶端是蓝却标最大值——颜色与数值反转。
      const stops = [];
      for (let i = 10; i >= 0; i--) stops.push(OAS.Plot.rgb(OAS.Plot.colorAt(ST.view.cmap, i / 10)));
      bar.style.background = 'linear-gradient(to bottom,' + stops.join(',') + ')';
    }
    const fmt = v => U.fmt(v, 0);
    if (mx) mx.textContent = fmt(z1);
    if (md) md.textContent = fmt((z0 + z1) / 2);
    if (mn) mn.textContent = fmt(z0);
  }
  function redraw3D() {
    if (!ST.region) return;
    redrawTerrainView();
    redrawCoreView();
    markers3D();
    updateLegend();
  }
  function updateCoreHud(g) {
    const el = document.getElementById('core-hud');
    if (!el) return;
    if (!g) { el.textContent = '尚未计算声场（运行仿真后显示切面与声线）'; return; }
    if (!g.valid) { el.textContent = '切面已移出仿真区域 —— 请点「选择」重设基准点或「平移」回撤'; return; }
    const offTxt = g.single ? ('切面距声源 ' + U.fmt(Math.abs(g.off) / 1000, 2) + ' km' + (Math.abs(g.off) < 1 ? '（过声源）' : '')) : ('基准 ' + g.anchor.lon.toFixed(2) + '°E ' + g.anchor.lat.toFixed(2) + '°N');
    const rayTxt = (!g.horizontal && g.single && ST.view.showRays && Math.abs(g.off) < 1) ? ' · 声线 ' + (raysFor3D(g.entry.field, U.deg2rad(g.azDeg), g.src).length) + ' 条' : '';
    el.textContent = (g.single ? '单声源辐射' : '多声源合成') + ' · 方位 ' + g.azDeg.toFixed(0) + '° · ' + offTxt +
      ' · 区内范围 ' + U.fmt(g.rMin / 1000, 1) + '~' + U.fmt(g.rMax / 1000, 1) + ' km' + rayTxt +
      (g.horizontal ? ' · 水平切面 ' + ST.view.sliceDepth + ' m' : '');
    // V7.3 起：被探范围独立成图 —— HUD 追加「哪个声源 · 分区格数 · 黑线界线段数 · 当前 DT」
    if (covOn() && ST.classify) {
      const e = covEntry();
      const si = RC.sliceMeshInfo();
      const cv = si && si.cov;
      el.textContent += ' ｜ 被探范围图：声源「' + (e ? e.src.name : '—') + '」' +
        (cv ? ' · 可探 ' + cv.nDetect + ' / 临界 ' + cv.nCrit + ' / 盲区 ' + cv.nBlind + ' 格 · 黑线界线 ' + (cv.blindSegs + cv.detectSegs) + ' 段' +
          ' · DT = ' + U.fmt(cv.dt, 1) + ' dB' : '');
    }
  }
  /** V7.2：核心板块「被探范围」浮层 —— 多声源切换按钮 + 检测阈 DT 滑条。
   *  只在被探范围开启时出现；声源列表与切面声源同源（切换即同步切面，两张图始终同一口径）。
   *  V7.5：不透明度滑条独立成左下浮层（两张图都要能调），此处顺带刷新其读数与标签。 */
  function refreshCovPanel() {
    refreshAlphaCtl();
    const box = document.getElementById('cov-float');
    if (!box) return;
    const on = !!ST.view.showCoverage && !!ST.field;
    box.style.display = on ? 'block' : 'none';
    if (!on) return;
    const es = fieldEntries(), ce = covEntry();
    // V7.4：检测阈 DT 滑条 —— 与评估参数（sonar.dt）同一变量，双向同步；
    // 拖动只重绘（SNR 场与 DT 无关），不必重算声呐方程，所以可以逐帧跟手
    const rngDT = document.getElementById('rng-cov-dt');
    const outDT = document.getElementById('cov-dt-out');
    const dtNow = effectiveDTNow();
    if (rngDT && document.activeElement !== rngDT && Math.abs(parseFloat(rngDT.value) - dtNow) > 1e-6) {
      rngDT.value = String(Math.round(dtNow * 2) / 2);
    }
    if (outDT) outDT.textContent = U.fmt(dtNow, 1) + ' dB';
    const host = document.getElementById('cov-src');
    if (host) {
      const sig = es.map(e => e.srcIdx + ':' + e.src.name).join('|') + '#' + (ce ? ce.srcIdx : -1);
      if (host._sig !== sig) {
        host._sig = sig;
        while (host.firstChild) host.removeChild(host.firstChild);
        if (es.length > 1) {
          const lab = document.createElement('span'); lab.className = 'clab'; lab.textContent = '被探声源';
          host.appendChild(lab);
          es.forEach(e => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'chip' + (ce && ce.srcIdx === e.srcIdx ? ' on' : '');
            b.textContent = (e.srcIdx + 1) + '. ' + e.src.name;
            b.title = '查看声源「' + e.src.name + '」的被探测范围（切面整幅切换到该声源的分区图）';
            b.onclick = () => { A.covSelectSource(e.srcIdx); refreshCovPanel(); };
            host.appendChild(b);
          });
        } else {
          const sp = document.createElement('span'); sp.className = 'clab';
          sp.textContent = '声源：' + (ce ? ce.src.name : '—') + '（单声源）';
          host.appendChild(sp);
        }
      }
    }
  }
  /**
   * V2.1：三维声线取「与切面方位最接近的计算方位扇」——
   *   全场按 nAz 个方位各自算完（fans[a] 即 azimuths[a] 方位的声线扇），
   *   切面旋转到任意方位时，声线必须取同一方位的扇，绝不能固定用 0° 方位的扇。
   *   平局（恰在两方位正中）取下标较小者，与最近邻定义一致。
   */
  function fanIndexForAz(field, azRad) {
    const azs = field && field.azimuths;
    const nAz = (field && field.fans || []).length;
    if (!nAz || !azs || azs.length !== nAz) return -1;
    const TAU = 2 * Math.PI;
    let a = ((azRad % TAU) + TAU) % TAU, best = 0, bd = Infinity;
    for (let k = 0; k < nAz; k++) {
      let d = Math.abs(azs[k] - a) % TAU;
      if (d > Math.PI) d = TAU - d;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  function raysFor3D(f, azRad, srcLL) {
    // V2.5：切面是贯穿区域的双向直线（声源居中时两侧都属切面），声线也必须双侧显示 ——
    // 同时取「切面方位」与「对侧方位(az+180°)」两个声线扇；对侧扇的距离取负值绘制，
    // 与切面负半轴一致。各自按所在方位裁剪到仿真区域内，绝不越界。
    const ai = fanIndexForAz(f, azRad === undefined ? 0 : azRad);
    const bi = fanIndexForAz(f, (azRad === undefined ? 0 : azRad) + Math.PI);
    const kx = 111320 * Math.cos(U.deg2rad((ST.region.latMin + ST.region.latMax) / 2));
    const diag = Math.hypot((ST.region.lonMax - ST.region.lonMin) * kx,
      (ST.region.latMax - ST.region.latMin) * 110540);
    function fanRays(ai2, sign) {
      const fan = ai2 >= 0 ? f.fans[ai2] : null;
      if (!fan) return [];
      let rHi = Infinity;
      if (ST.region && srcLL && f.azimuths && f.azimuths[ai2] !== undefined) {
        const rr = G.lineRangeInBBox(srcLL.lon, srcLL.lat, f.azimuths[ai2], ST.region, diag * 1.5 + 2000);
        if (rr && isFinite(rr[1]) && rr[1] > 0) rHi = rr[1];
      }
      const out = [], stride = Math.max(1, Math.floor(fan.rays.length / 70));
      for (let i = 0; i < fan.rays.length; i += stride) {
        const ray = fan.rays[i], pts = [];
        let lastR = -1, lastZ = 0;
        for (let j = 0; j < fan.rGrid.length; j += 2) {
          const r0 = fan.rGrid[j], z = ray.z[j];
          if (!isFinite(z) || !(ray.amp[j] > 1e-6)) { lastR = -1; continue; }
          if (r0 > rHi) {
            // 端点插值：在 rHi 处截断
            if (lastR >= 0 && r0 > lastR) {
              const t = (rHi - lastR) / (r0 - lastR);
              pts.push([sign * rHi, lastZ + (z - lastZ) * t]);
            }
            break;
          }
          pts.push([sign * r0, z]);
          lastR = r0; lastZ = z;
        }
        if (pts.length < 3) continue;
        const nB = ray.nB[fan.rGrid.length - 1], nS = ray.nS[fan.rGrid.length - 1];
        out.push({ points: pts, kind: (nB + nS) === 0 ? 0 : (nB > 0 && nS > 0 ? 3 : (nB > 0 ? 2 : 1)) });
      }
      return out;
    }
    const out = fanRays(ai, 1);
    if (bi !== ai) out.push(...fanRays(bi, -1));
    return out;
  }
  /** V7.4：图例 —— 三维地形（板块②）与声场分析（板块③）**同一套内容、同一位置**（右下角），
   *  两个板块各有一个 DOM 容器（#legend-float / #legend-float-core），内容一次生成两边同写。
   *  被探范围配色同步改为：红 = 可探测 / 黄 = 临界 / 绿 = 盲区，黑细实线 = 分区界限。 */
  function updateLegend() {
    const els = ['legend-float', 'legend-float-core'].map(id => document.getElementById(id)).filter(Boolean);
    if (!els.length) return;
    if (!ST.field) { els.forEach(el => { el.style.display = 'none'; }); return; }
    const cols = ['#1e88e5', '#f39c12', '#8e44ad', '#7f8c8d'];
    const names = ['直达声', '海面反射', '海底反射', '多次反射'];
    const dt = effectiveDTNow();
    const html = '<div style="font-weight:600;margin-bottom:3px">图例</div>' +
      (ST.view.showRays ? names.map((n, i) => '<div class="row"><span class="sw" style="background:' + cols[i] + '"></span>' + n + '</div>').join('') : '') +
      (covOn() && ST.classify
        ? '<div style="font-weight:600;margin:3px 0 2px">被探范围（声源「' + (covEntry() ? covEntry().src.name : '—') + '」· DT = ' + U.fmt(dt, 1) + ' dB）</div>' +
          // V7.6：色块直接取配色内核里的小写十六进制，保证图例与图上颜色逐字一致（不再手工抄色值）
          '<div class="row"><span class="sw" style="background:' + ((SN.COV_HEX || {}).detect || '#ff1e1e') + '"></span><b>红</b> · 可探测（SNR ≥ ' + U.fmt(dt, 1) + ' dB）</div>' +
          '<div class="row"><span class="sw" style="background:' + ((SN.COV_HEX || {}).crit || '#ffd400') + '"></span><b>黄</b> · 临界（' + U.fmt(dt - 6, 1) + ' ~ ' + U.fmt(dt, 1) + ' dB）</div>' +
          '<div class="row"><span class="sw" style="background:' + ((SN.COV_HEX || {}).blind || '#00d26a') + '"></span><b>绿</b> · 盲区（SNR &lt; ' + U.fmt(dt - 6, 1) + ' dB）</div>' +
          '<div class="row"><span class="sw" style="background:#0a0d12"></span>黑细实线：分区界限（DT / DT−6）</div>'
        : '') +
      '<div class="row"><span class="sw" style="background:#4d94c8"></span>海平面</div>' +
      '<div class="row"><span class="sw" style="background:#c0392b"></span>声源模型（可拖动）</div>' +
      '<div class="row"><span class="sw" style="background:#1e8449"></span>接收模型（可拖动）</div>' +
      '<div class="row"><span class="sw" style="background:#f39c12"></span>选中高亮环 + 拖拽坐标系</div>';
    els.forEach(el => { el.style.display = 'block'; el.innerHTML = html; });
  }

  /* ------------------------------------------------------------- 切面数据 */
  /* V1.4：切面数据直接在 sliceGeom() 给出的「基准点 + 方位 + 区域内范围」上按地理位置采样，
     不再按「方位索引」取预存场，因此切面可以任意旋转、任意平移而不失真。 */

  /* ------------------------------------------------------------- 绘图分发 */
  /**
   * 主图 = 当前标签对应图形；辅助视图 A/B 只在对应开关打开时绘制（默认关闭）。
   * 这样绘图区可以只留一张「满宽大图」，需要旁证时再按需弹出辅助窗口。
   */
  function redrawPlots() {
    const main = document.getElementById('plot-main');
    const a = document.getElementById('plot-a'), b = document.getElementById('plot-b');
    const m = ST.view.plotMode;
    const titles = {
      slice: '声场切面（传播损失 TL / 总声压级 SPL）', wave: '接收时域波形', spec: 'FFT 频谱 / PSD',
      tf: '短时傅里叶变换 STFT 时频图', arrival: '多途到达结构（时延—幅度）',
      profile: '海洋环境剖面（SSP / T / S / ρ）', bearing: 'CBF 方位谱 / 方位历程',
      coverage: '声呐探测覆盖分区'
    };
    document.getElementById('card-main-title').textContent = titles[m] || '分析结果';
    const info = document.getElementById('card-main-info');
    info.textContent = ST.field ? (P.models[ST.field.model] || {}).short + ' · ' + U.fmt(ST.field.freq, 0) + ' Hz' : '等待计算';
    // V1.3：信号类图形必须指定接收阵列 / 监测点（不再回退到第 0 路）
    const s = ST.signalResults[ST.view.sigRx] || null;
    refreshAuxTitles();
    refreshSigRxSel();
    refreshWaveUnit();       // V6.6：时域波形纵轴量纲开关（μPa / dB / V）
    refreshCurveToggles(s);  // V6.4/V6.6：曲线显示开关（波形 / 频谱 / 时频 / 多途到达）
    refreshSliceCtrl();
    refreshStaleBadge();     // V6.5：参数改动后的「结果已过期」提示
    try {
      let fa = null, fb = null;
      switch (m) {
        case 'slice': drawSliceMain(main); fa = () => drawProfile(a); fb = () => drawArrivals(b, s); break;
        case 'wave': drawWave(main, s); fa = () => drawImpulse(a, s); fb = () => drawArrivals(b, s); break;
        case 'spec': drawSpectrum(main, s); fa = () => drawPSD(a, s); fb = () => drawThird(b, s); break;
        case 'tf': drawSTFT(main, s); fa = () => drawWave(a, s); fb = () => drawArrivals(b, s); break;
        case 'arrival': drawArrivals(main, s); fa = () => drawImpulse(a, s); fb = () => drawWave(b, s); break;
        case 'profile': drawProfile(main); fa = () => drawTS(a); fb = () => drawAbsorption(b); break;
        case 'bearing': drawBearing(main, s); fa = () => drawBTR(a, s); fb = () => drawBeamSignal(b, s); break;
        case 'coverage': drawCoverage(main); fa = () => drawSNR(a); fb = () => drawSNRContours(b); break;
        default: drawSliceMain(main);
      }
      // 仅在辅助窗口可见时绘制（隐藏 canvas 宽度为 0，绘制无意义）
      if (ST.view.auxA && fa) fa();
      if (ST.view.auxB && fb) fb();
    } catch (err) {
      console.error('绘图失败', err);
      const ctx = main.getContext('2d'); ctx.fillStyle = T().canvasBg; ctx.fillRect(0, 0, main.width, main.height);
      ctx.fillStyle = T().hi; ctx.font = '13px sans-serif'; ctx.fillText('绘图错误：' + (err.message || err), 20, 40);
    }
  }

  /* --------------------------- V1.3：信号分析对象选择（接收阵列 / 监测点） --------------------------- */
  const SIG_PLOT_MODES = ['wave', 'spec', 'tf', 'arrival', 'bearing'];
  function rxName() {
    const r = ST.receivers[ST.view.sigRx];
    return r ? r.name : '未指定接收站';
  }
  function sigBlankMsg() {
    const r = ST.receivers[ST.view.sigRx];
    return '接收站「' + (r ? r.name : '?') + '」尚未合成信号——请先在「仿真参数设置」选择信号级模式运行，'
      + '或在「信号处理设置」点击「合成接收信号」';
  }
  function refreshSigRxSel() {
    const sel = document.getElementById('sel-sig-rx');
    if (!sel) return;
    const show = SIG_PLOT_MODES.indexOf(ST.view.plotMode) >= 0 && ST.receivers.length > 0;
    sel.style.display = show ? '' : 'none';
    if (!show) return;
    const cur = String(ST.view.sigRx);
    sel.innerHTML = ST.receivers.map((r, i) => '<option value="' + i + '">' + (i + 1) + '. ' + r.name + '</option>').join('');
    if (ST.receivers[ST.view.sigRx]) sel.value = cur;
    else { ST.view.sigRx = 0; sel.value = '0'; }
  }

  /* ------------- V6.4/V6.6：曲线显示开关 + 纵轴量纲开关（标题栏右侧） -------------
   * 【曲线开关】多源信号合成后，可为四张信号图分别选择要显示哪一路：
   *   · 时域波形（wave）/ 频谱（spec）/ 多途到达（arrival）：多选 —— 每个声源一个
   *     带色点的开关（色点 = 该源曲线颜色）+ 「合成」一个（主色），点击即显示 / 隐藏；
   *   · 时频图（tf）：单选 —— 时频图是一张二维图，只能看一路（合成 / 某声源）。
   * 状态：wave → ST.view.waveShow（V6.4 起随工程保存）；其余 → ST.view.srcVis[mode]。
   * 单源或未合成时不显示；只在本页签对应的主图上出现。
   * 【量纲开关】仅时域波形页：μPa 声压 / dB 声压级 / V 接收电压（V6.6）。
   */
  const CURVE_MODES = ['wave', 'spec', 'tf', 'arrival'];
  const UNIT_ITEMS = [
    ['pa', 'μPa', '声压（μPa，瞬时值）—— 看波形形状与正负半周'],
    ['spl', 'dB', '声压级（20log₁₀|p| re 1 μPa）—— 压缩动态范围，弱信号与多途尾巴同样可辨'],
    ['volt', 'V', '接收电压 —— 按接收单元灵敏度 M（dB re 1 V/μPa）换算：V = p·10^(M/20)，单位按峰值自动取 μV / mV / V']
  ];
  function refreshWaveUnit() {
    const box = document.getElementById('wave-unit');
    if (!box) return;
    if (ST.view.plotMode !== 'wave') { box.style.display = 'none'; box.innerHTML = ''; box._sig = ''; return; }
    box.style.display = '';
    const cur = ST.view.waveUnit || 'pa';
    if (box._sig === cur) return;        // 内容未变不重建（避免每次重绘都动 DOM）
    box._sig = cur;
    while (box.firstChild) box.removeChild(box.firstChild);
    const lab = document.createElement('span');
    lab.className = 'wu-lab'; lab.textContent = '纵轴';
    box.appendChild(lab);
    UNIT_ITEMS.forEach(it => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.wu = it[0]; b.textContent = it[1]; b.title = it[2];
      if (it[0] === cur) b.className = 'on';
      box.appendChild(b);
    });
  }
  function refreshCurveToggles(r) {
    const box = document.getElementById('wave-toggles');
    if (!box) return;
    const mode = ST.view.plotMode;
    const multi = r && r.parts && r.parts.length > 1;
    if (CURVE_MODES.indexOf(mode) < 0 || !multi) {
      box.style.display = 'none'; box.innerHTML = ''; box._sig = ''; return;
    }
    box.style.display = '';
    const VS = visOf(mode);
    const one = mode === 'tf';           // 时频图：单选
    const srcColor = i => (OAS.Theme && OAS.Theme.srcColor) ? OAS.Theme.srcColor(i) : T().series[i % T().series.length];
    const sig = mode + '|' + r.parts.map(p => p.name).join(',') + '|' + JSON.stringify([VS.total, VS.srcs, VS.sel]);
    if (box._sig === sig) return;
    box._sig = sig;
    while (box.firstChild) box.removeChild(box.firstChild);
    const TIP_SRC = {
      wave: '显示 / 隐藏「%」的分源接收波形（该源单独到达接收端）',
      spec: '显示 / 隐藏「%」单独到达的频谱曲线',
      arrival: '显示 / 隐藏「%」的本征声线到达（时延—幅度）',
      tf: '时频图切换到「%」单独到达的时频分布'
    }[mode] || '显示 / 隐藏「%」';
    const TIP_TOT = {
      wave: '显示 / 隐藏「合成总波形」（各源时域逐点相加 + 接收自噪声）',
      spec: '显示 / 隐藏「合成总谱」（各源叠加以后的总频谱）',
      arrival: '显示 / 隐藏全部源的到达（取消则只剩各源开关选中的部分）',
      tf: '时频图切换回合成总信号'
    }[mode] || '合成总曲线';
    const mk = (name, color, on, isTotal) => {
      const b = document.createElement('button');
      b.className = 'wave-tgl' + (one ? (on ? ' on' : '') : (on ? '' : ' off'));
      b.type = 'button';
      if (isTotal) b.dataset.wtot = '1'; else b.dataset.wname = name;
      if (one) b.dataset.wname = isTotal ? 'total' : name;   // 单选：data 直接放选中的键
      b.title = isTotal ? TIP_TOT : TIP_SRC.replace('%', name);
      const dot = document.createElement('span');
      dot.className = 'dot'; dot.style.background = color;
      const lb = document.createElement('span');
      lb.className = 'lb'; lb.textContent = isTotal ? (one ? '合成' : (mode === 'wave' ? '合成总波形' : (mode === 'spec' ? '合成总谱' : '全部到达'))) : name;
      b.appendChild(dot); b.appendChild(lb);
      box.appendChild(b);
    };
    r.parts.forEach((p, pi) => {
      if (mode === 'wave' && !p.sigP) return;
      if (mode === 'spec' && !p.an) return;
      if (mode === 'arrival' && !p.arrivals) return;
      if (one) mk(p.name, srcColor(pi), VS.sel === p.name, false);
      else mk(p.name, srcColor(pi), VS.srcs[p.name] !== false, false);
    });
    /* 多途到达的「全部到达」没有总曲线的概念（到达是离散事件）——它的点亮状态
     * 反映"是否当前全部源都开着"，点击 = 一键全选 / 全不选。 */
    const allOn = mode === 'arrival' && r.parts.length && r.parts.every(p => VS.srcs[p.name] !== false);
    mk('', T().wave, one ? (VS.sel === 'total') : (mode === 'arrival' ? allOn : (VS.total !== false)), true);
  }

  /* ---------------- V1.4：核心板块切面控制条（模式 / 声源 / 方位 / 平移 / 类型） ---------------- */
  // V5.2：live 更新（拖动方位 / 深度滑块）期间暂缓重建 —— redrawPlots 内部会调 refreshSliceCtrl，
  //       若不暂缓，滑块元素在拖动中被整条替换，拖拽即被打断（实测踩坑）。
  let scHold = 0;
  function refreshSliceCtrl() {
    if (scHold) return;
    const bar = document.getElementById('slice-ctrl');
    if (!bar) return;
    const single = ST.view.fieldMode !== 'multi';
    const az = ((single ? ST.view.sliceAz : ST.view.multiAz) || 0) % 360;
    const azDeg = (az + 360) % 360;
    let html = '<span class="sc-label">模式</span>' +
      '<button class="sc-btn' + (single ? ' on' : '') + '" data-fm="single" title="单个声源的辐射声场：切面可绕声源旋转、可沿法向平移（0 即过声源）">单声源</button>' +
      '<button class="sc-btn' + (!single ? ' on' : '') + '" data-fm="multi" title="多个声源共同作用后的合成声场：任意基准点 + 任意方位，显示总声压级 SPL">多声源</button>' +
      '<span class="sc-sep"></span>';
    if (single) {
      html += '<span class="sc-label">声源</span><select id="sc-src" title="选择用于单声源辐射分析的声源">' +
        ST.sources.map((s, i) => '<option value="' + i + '"' + (ST.view.fieldSrc === i ? ' selected' : '') + '>' +
          (i + 1) + '. ' + s.name + (s.enabled ? '' : '（停用）') + '</option>').join('') + '</select>' +
        '<span class="sc-sep"></span>';
    } else {
      html += '<span class="sc-label">基准</span>' +
        '<input type="number" id="sc-lon" step="0.01" min="-180" max="360" value="' + ST.view.multiBaseLon + '" title="切面基准点经度">' +
        '<input type="number" id="sc-lat" step="0.01" min="-90" max="90" value="' + ST.view.multiBaseLat + '" title="切面基准点纬度">' +
        '<button class="sc-btn" id="sc-center" title="基准点复位到区域中心">居中</button>' +
        '<span class="sc-sep"></span>';
    }
    const azInt = Math.round(azDeg) % 360;
    let azOpts = '';
    for (let a = 0; a < 360; a++) azOpts += '<option value="' + a + '"' + (a === azInt ? ' selected' : '') + '>' + String(a).padStart(3, '0') + '°</option>';
    // V5.2：并入工具行后压缩为「下拉（1° 全量）+ 滑块（连续扫掠）」，删除 1° 微调与 90° 粗调共四个按钮
    html += '<span class="sc-label">方位</span>' +
      '<select id="sc-az-sel" class="sc-az-sel" title="切面方位：0–359°（1° 一档，下拉直选任意方位）">' + azOpts + '</select>' +
      '<input type="range" id="sc-az-rng" class="sc-rng" min="0" max="359" step="1" value="' + azInt + '" title="拖动扫掠切面方位（1° 步进）">' +
      '<span class="sc-sep"></span><span class="sc-label">平移</span>' +
      '<button class="sc-btn" data-off="-500" title="沿切面法向平移 −500 m">◀</button>' +
      '<b class="sc-az" id="sc-off">' + (single ? U.fmt((ST.view.sliceOff || 0) / 1000, 2) + 'km' : '—') + '</b>' +
      '<button class="sc-btn" data-off="500" title="沿切面法向平移 +500 m">▶</button>' +
      (single ? '<button class="sc-btn" id="sc-onsrc" title="回源：切面回到严格过声源的位置（垂直切面偏移归零 / 水平切面回到声源深度）">回源</button>' : '') +
      '<span class="sc-sep"></span>' +
      '<button class="sc-btn' + (ST.view.sliceType !== 'horizontal' ? ' on' : '') + '" data-slicetype="vertical" title="三维核心视图显示垂直纵切面（下栏切面图恒为垂直分布）">垂直</button>' +
      '<button class="sc-btn' + (ST.view.sliceType === 'horizontal' ? ' on' : '') + '" data-slicetype="horizontal" title="三维核心视图显示水平深度层声场分布（可调深度；被海底遮蔽处不显示）">水平</button>';
    // V2.3：水平切面深度调节（不同深度平面的声场分布不同）
    if (ST.view.sliceType === 'horizontal') {
      const dMax = horizDepthMax();
      const dv = Math.min(ST.view.sliceDepth || 50, dMax);
      const step = dMax > 2000 ? 25 : (dMax > 400 ? 10 : 5);
      html += '<span class="sc-sep"></span><span class="sc-label">深度</span>' +
        '<button class="sc-btn" data-depth="-1" title="深度上移一档（向海面）">◀</button>' +
        '<input type="range" id="sc-depth-rng" class="sc-rng" min="' + step + '" max="' + dMax + '" step="' + step + '" value="' + dv + '" title="拖动调节水平切面深度">' +
        '<button class="sc-btn" data-depth="1" title="深度下移一档（向海底）">▶</button>' +
        '<b class="sc-az" id="sc-depth">' + dv + ' m</b>';
    }
    bar.innerHTML = html;
    updateGridBtns();
    updateTerrainBtns();
    updateSeaBtns();   // V7.2：海面图开关按钮状态同步
  }
  /** V2.3：水平切面深度的上限 = min(区域最大水深, 声场计算深度, 配置 zMax) */
  function horizDepthMax() {
    let d = ST.cfg.zMax || 1000;
    const md = ST.region && ST.region.stats && ST.region.stats.maxDepth;
    if (isFinite(md) && md > 0) d = Math.min(d, md);
    const fe = fieldEntries();
    if (fe.length) d = Math.min(d, fe[0].field.depths[fe[0].field.depths.length - 1]);
    return Math.max(25, Math.floor(d));
  }
  /** V2.3：设定水平切面深度（live=true 拖动中：只更新控件与图，不重建控制条） */
  function setSliceDepth(v, live) {
    const dMax = horizDepthMax();
    v = Math.max(5, Math.min(dMax, Math.round(v / 5) * 5));
    ST.view.sliceDepth = v;
    if (live) {
      scHold++;
      try { redrawPlots(); redraw3D(); } finally { scHold--; }
      const rng = document.getElementById('sc-depth-rng'); if (rng && +rng.value !== v) rng.value = v;
      const lab = document.getElementById('sc-depth'); if (lab) lab.textContent = v + ' m';
    } else {
      refreshSliceCtrl();
      redrawPlots(); redraw3D();
    }
  }
  /** 把切面方位设成指定角度（四舍五入到 1°，0–359）；live=true 时不重建控制条，保证滑块拖动连续 */
  function setAzimuth(a, live) {
    const v = ((Math.round(a) % 360) + 360) % 360;
    if (ST.view.fieldMode === 'multi') ST.view.multiAz = v; else ST.view.sliceAz = v;
    if (live) {
      scHold++;
      try { redrawPlots(); redraw3D(); redrawMap(); } finally { scHold--; }
      const sel = document.getElementById('sc-az-sel'); if (sel && +sel.value !== v) sel.value = v;
      const rng = document.getElementById('sc-az-rng'); if (rng && +rng.value !== v) rng.value = v;
    } else {
      refreshSliceCtrl();
      redrawPlots(); redraw3D(); redrawMap();
    }
  }
  /** 控制条事件（bindGlobal 中一次性委托绑定） */
  function bindSliceCtrl() {
    const bar = document.getElementById('slice-ctrl');
    if (!bar) return;
    bar.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.fm) {
        ST.view.fieldMode = b.dataset.fm;
        U.log('声场', '切面模式切换为「' + (ST.view.fieldMode === 'multi' ? '多声源共同作用' : '单声源辐射') + '」');
        refreshSliceCtrl(); redrawPlots(); redraw3D(); redrawMap();
      } else if (b.dataset.rot) {
        const cur = ST.view.fieldMode === 'multi' ? (ST.view.multiAz || 0) : (ST.view.sliceAz || 0);
        setAzimuth(cur + parseFloat(b.dataset.rot));
      } else if (b.dataset.off) {
        panSlice(parseFloat(b.dataset.off));
      } else if (b.id === 'sc-onsrc') {
        // V5.2 修复「回源」：旧实现 panSlice(-sliceOff, true) 把偏移量取反，
        // 切面被镜像到声源另一侧（越点越远），声场分布自然对不上声源位置。
        // 正确语义是「切面回到严格过声源」：
        //   垂直切面 → 法向偏移归零（sliceOff = 0）；
        //   水平切面 → 水平面抬/降到声源深度（该平面必然穿过声源）。
        if (ST.view.sliceType === 'horizontal') {
          const src = ST.sources[ST.view.fieldSrc] || ST.sources.find(x => x.enabled) || ST.sources[0];
          const dMax = horizDepthMax();
          const d = src ? U.clamp(Math.round((src.depth || 50) / 5) * 5, 5, dMax) : Math.min(50, dMax);
          ST.view.sliceOff = 0;
          setSliceDepth(d, false);
          toast('水平切面已回到声源深度 ' + d + ' m（切面过声源）');
        } else {
          panSlice(0, true);
          toast('垂直切面已回到过声源位置（偏移 0）');
        }
      } else if (b.id === 'sc-center') {
        resetMultiBase();
        refreshSliceCtrl(); redrawPlots(); redraw3D(); redrawMap();
        toast('多声源切面基准点已复位到区域中心');
      } else if (b.dataset.slicetype) {
        ST.view.sliceType = b.dataset.slicetype;
        if (ST.view.sliceType === 'horizontal') ST.view.sliceDepth = Math.min(ST.view.sliceDepth || 50, horizDepthMax());  // V2.3
        refreshSliceCtrl(); redrawPlots(); redraw3D();
        toast('切面类型：' + (ST.view.sliceType === 'horizontal' ? '水平切面（' + ST.view.sliceDepth + ' m 深度）' : '垂直纵切面'));
      } else if (b.dataset.depth) {
        // V2.3：水平切面深度档进/档退
        const dMax = horizDepthMax();
        const step = dMax > 2000 ? 25 : (dMax > 400 ? 10 : 5);
        setSliceDepth((ST.view.sliceDepth || 50) + parseFloat(b.dataset.depth) * step);
      }
    });
    bar.addEventListener('input', e => {
      if (e.target.id === 'sc-az-rng') setAzimuth(parseFloat(e.target.value), true);
      else if (e.target.id === 'sc-depth-rng') setSliceDepth(parseFloat(e.target.value), true);   // V2.3
    });
    bar.addEventListener('change', e => {
      const t = e.target;
      if (t.id === 'sc-az-sel') {
        setAzimuth(parseFloat(t.value), true);
      } else if (t.id === 'sc-src') {
        ST.view.fieldSrc = parseInt(t.value, 10) || 0;
        ST.view.sliceOff = 0;
        U.log('声场', '单声源辐射分析对象切换为：' + (ST.sources[ST.view.fieldSrc] || {}).name);
        refreshSliceCtrl(); redrawPlots(); redraw3D(); redrawMap();
      } else if (t.id === 'sc-lon' || t.id === 'sc-lat') {
        const v = parseFloat(t.value);
        if (isFinite(v)) {
          const c = clampLL(t.id === 'sc-lon' ? v : ST.view.multiBaseLon, t.id === 'sc-lat' ? v : ST.view.multiBaseLat);
          ST.view.multiBaseLon = +c.lon.toFixed(4); ST.view.multiBaseLat = +c.lat.toFixed(4);
          redrawPlots(); redraw3D(); redrawMap();
        }
      }
    });
  }
  /**
   * V1.4：切面平移（沿法向，米）。单声源模式改 sliceOff；多声源模式把基准点整体位移。
   * 平移后若切面与仿真区域不再相交，自动回退到上一个合法位置。
   */
  function panSlice(dMeters, absolute, quiet) {
    const before = { off: ST.view.sliceOff || 0, lon: ST.view.multiBaseLon, lat: ST.view.multiBaseLat };
    if (ST.view.fieldMode === 'multi') {
      const g0 = sliceGeom();
      if (!g0) return;
      if (absolute) {
        resetMultiBase();                 // absolute → 基准点回收到区域中心
      } else {
        const azN = U.deg2rad(g0.azDeg + 90);
        const p = G.polarToLonLat(ST.view.multiBaseLon, ST.view.multiBaseLat, azN, dMeters);
        const c = clampLL(p.lon, p.lat);
        ST.view.multiBaseLon = +c.lon.toFixed(4); ST.view.multiBaseLat = +c.lat.toFixed(4);
      }
    } else {
      const off = absolute ? dMeters : (ST.view.sliceOff || 0) + dMeters;
      ST.view.sliceOff = off;
    }
    const g = sliceGeom();
    const minLen = ST.region
      ? 0.05 * Math.hypot((ST.region.lonMax - ST.region.lonMin) * 111320 * Math.cos(U.deg2rad(g ? g.anchor.lat : 0)),
        (ST.region.latMax - ST.region.latMin) * 110540)
      : 1000;
    if (!g || !g.valid || (g.rMax - g.rMin) < minLen) {
      ST.view.sliceOff = before.off; ST.view.multiBaseLon = before.lon; ST.view.multiBaseLat = before.lat;
      if (!quiet) { refreshSliceCtrl(); toast('切面已到仿真区域边界，不能继续平移（区域外无有效声场）'); }
      return;
    }
    if (quiet) {
      const offEl = document.getElementById('sc-off');
      if (offEl && ST.view.fieldMode !== 'multi') offEl.textContent = U.fmt((ST.view.sliceOff || 0) / 1000, 2) + 'km';
      redrawCoreView(); redrawPlots(); redrawMap();
      return;
    }
    refreshSliceCtrl(); redrawPlots(); redraw3D(); redrawMap();
  }

  /**
   * V1.4 声场切面主图 —— 与板块③共用同一几何（sliceGeom）：
   *   垂直切面：x 为沿切面距离（0 = 声源在切面上的垂足 / 多声源基准点），范围严格限制在区域内。
   *   V2.4：下栏声场切面图只画垂直纵切面（距离-深度剖面）——水平分布的画面比例
   *   在此图幅下失真，水平方向的声场分布改由三维核心视图的水平切面呈现。
   * 单声源显示传播损失 TL，多声源显示合成总声压级 SPL（颜色条与拾取读数均按此标注）。
   */
  function drawSliceMain(cv) {
    if (!ST.field) return blank(cv, '尚无计算结果，请先运行仿真');
    let covContourInfo = null;   // V7.0：探测覆盖切面等值线统计（plotMeta 槽）
    const g = sliceGeom();
    if (!g) return blank(cv, '单声源辐射需要该声源的声场结果，请先运行仿真');
    if (!g.valid) return blank(cv, '切面已移出仿真区域 —— 请用「选择」重设基准点，或用「平移」回撤到区域内');
    const f = g.entry ? g.entry.field : null;
    const fMaxD = g.single ? f.depths[f.depths.length - 1] : ST.cfg.zMax;

    // 1) 先算沿切面的真实海底（GEBCO 逐点插值）：既是掩膜，也决定纵轴下界
    const NX = 220;
    const bathy = [], bathyAt = r => {
      const p = G.polarToLonLat(g.anchor.lon, g.anchor.lat, U.deg2rad(g.azDeg), r);
      const d = G.depthAt(ST.region, p.lon, p.lat);
      return isFinite(d) && d > 0 ? d : 0;
    };
    let seabedMax = 0;
    for (let ix = 0; ix < NX; ix++) {
      const r = g.rMin + (g.rMax - g.rMin) * ix / (NX - 1);
      const d = bathyAt(r);
      seabedMax = Math.max(seabedMax, d);
      bathy.push({ x: r / 1000, y: d });
    }
    // V2.3：纵轴下界 = 该剖面的实际最大水深（不再是全场计算深度）——
    // 浅海剖面声场才能占满整个图幅；超过声场计算深度的部分置 NaN（不外推、不拍平）。
    const zMaxPlot = Math.min(11000, Math.max(100, seabedMax * 1.05));
    const ny = Math.max(30, Math.min(120, Math.round(zMaxPlot / 20)));
    const data = new Float32Array(NX * ny);
    const sample = sliceSampler(g);
    const rValid = g.single ? f.ranges[f.ranges.length - 1] : Infinity;
    let mn = 1e9, mx = -1e9, masked = 0;
    // V7.2：被探范围开启 → 下栏切面图整幅切换为「被探范围分区图」（与声场分布两张图互斥，
    // 不再叠加混色）——数据即该声源的 SNR 分区网格（海底以下 NaN）
    const ce2 = covEntry();
    const zoneOK = covOn() && !!ce2 && isFinite(effectiveDTNow());
    const dtE2 = zoneOK ? effectiveDTNow() : 0;
    const zoneGrid = new Float32Array(NX * ny);
    if (zoneOK) {
      for (let ix = 0; ix < NX; ix++) {
        const r1 = g.rMin + (g.rMax - g.rMin) * ix / (NX - 1);
        const p1 = G.polarToLonLat(g.anchor.lon, g.anchor.lat, U.deg2rad(g.azDeg), r1);
        for (let iy = 0; iy < ny; iy++) {
          const z1 = zMaxPlot * iy / (ny - 1);
          if (z1 > bathy[ix].y + 0.5 || Math.abs(r1) > rValid) { zoneGrid[iy * NX + ix] = NaN; masked++; continue; }
          const v = covSNRAt(p1.lon, p1.lat, z1, ce2);
          zoneGrid[iy * NX + ix] = v; data[iy * NX + ix] = v;   // data = SNR（拾取读数同口径）
          if (isFinite(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
        }
      }
    } else {
      for (let ix = 0; ix < NX; ix++) {
        const r = g.rMin + (g.rMax - g.rMin) * ix / (NX - 1);
        const bz = bathy[ix].y;
        for (let iy = 0; iy < ny; iy++) {
          const z = zMaxPlot * iy / (ny - 1);
          // 海底以下不是水体、超过声场计算深度不显示（不外推）；超出计算距离亦不显示
          if (z > bz || z > fMaxD + 0.5 || Math.abs(r) > rValid) { data[iy * NX + ix] = NaN; masked++; continue; }  // V4.1：负 r 同样有效
          const v = sample(null, r, z);
          data[iy * NX + ix] = v;
          if (isFinite(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
        }
      }
    }
    if (!isFinite(mn)) { mn = g.single ? ST.view.zMin : 40; mx = g.single ? ST.view.zMax : 110; }

    // 2) 声源 / 接收端投影到切面（垂距 < 3 km 才投影）
    const ov = [];
    const proj = (lon, lat) => {
      const b = G.radialBearing(g.anchor.lon, g.anchor.lat, lon, lat);
      let da = (U.rad2deg(b.az) - g.azDeg) % 360; da = ((da + 540) % 360) - 180;
      return { x: Math.cos(U.deg2rad(da)) * b.range / 1000, off: Math.abs(Math.sin(U.deg2rad(da)) * b.range) };
    };
    for (const e of fieldEntries()) {
      const dd = proj(e.src.lon, e.src.lat);
      if (dd.x >= g.rMin / 1000 - 0.5 && dd.x <= g.rMax / 1000 + 0.5 && dd.off < 3000) {
        ov.push({ x: dd.x, y: e.src.depth, color: T().hi, label: e.src.name });
      }
    }
    for (const rx of ST.receivers) {
      const dd = proj(rx.lon, rx.lat);
      if (dd.x >= g.rMin / 1000 - 0.5 && dd.x <= g.rMax / 1000 + 0.5 && dd.off < 3000) {
        ov.push({ x: dd.x, y: rx.depth, color: T().ok, label: rx.name });
      }
    }
    const ct = [];
    const qtyNow = ST.view.fieldQty === 'spl' && g.single;
    if (!zoneOK && g.single && !qtyNow) {
      for (const lv of [60, 80, 100]) ct.push({ level: lv, segs: SN.contour(data, NX, lv, ny), color: T().contour, width: 1 });
    }
    // V7.4：2D 被探范围图语义三色（红可探 / 黄临界 / 绿盲区，与三维切面同源 Sonar.covColor，
    // 跨 12 dB 平滑过渡）；分区界限（SNR = DT 与 DT−6）用**黑色细实线**勾出（比白线醒目）；
    // NaN 按探测侧处理不产生假边界
    let covNote = '';
    if (zoneOK) {
      const g2 = new Float32Array(zoneGrid.length);
      for (let k = 0; k < zoneGrid.length; k++) g2[k] = isFinite(zoneGrid[k]) ? zoneGrid[k] : (dtE2 + 999);
      const segBlind = SN.contour(g2, NX, dtE2 - 6, ny);
      const segDet = SN.contour(g2, NX, dtE2, ny);
      if (segDet.length) ct.push({ level: dtE2, segs: segDet, color: '#0a0d12', width: 1.3 });
      if (segBlind.length) ct.push({ level: dtE2 - 6, segs: segBlind, color: '#0a0d12', width: 1.3 });
      covNote = ' · 红=可探测 / 黄=临界 / 绿=盲区 · 黑细线 = 分区界限（DT / DT−6）';
      covContourInfo = { dt: dtE2, blind: segBlind.length, detect: segDet.length, src: ce2.src.name,
        standalone: true, scheme: 'red-detect/yellow-crit/green-blind', lineColor: '#0a0d12' };
    }
    const offTxt = g.single
      ? (Math.abs(g.off) < 1 ? '过声源' : '距声源 ' + U.fmt(Math.abs(g.off) / 1000, 2) + ' km')
      : ('基准 ' + g.anchor.lon.toFixed(2) + '°E, ' + g.anchor.lat.toFixed(2) + '°N');
    const fullLen = Math.hypot((ST.region.lonMax - ST.region.lonMin) * 111320 * Math.cos(U.deg2rad(g.anchor.lat)),
      (ST.region.latMax - ST.region.latMin) * 110540);
    plotMeta = PL.heatmap(cv, {
      data, nx: NX, ny,
      xMin: g.rMin / 1000, xMax: g.rMax / 1000, yMin: 0, yMax: zMaxPlot,
      yAxisDown: true,
      zMin: zoneOK ? 0 : (g.single ? (qtyNow ? g.src.sl - ST.view.zMax : ST.view.zMin) : Math.floor(mn)),
      zMax: zoneOK ? 1 : (g.single ? (qtyNow ? g.src.sl : ST.view.zMax) : Math.ceil(mx)),   // V4.1：SPL 上限锚定 SL
      cmap: ST.view.cmap,   // V7.3：被探范围同样按当前色系着色（zone 分支接管 SNR→色系映射）
      title: zoneOK
        ? ('被探范围分区 · 声源「' + ce2.src.name + '」（DT = ' + U.fmt(dtE2, 1) + ' dB）')
        : (g.single ? '单声源辐射声场 · ' + g.src.name : '多声源共同作用声场（' + fieldEntries().length + ' 个声源合成）'),
      subtitle: (g.single ? ((P.models[f.model] || {}).short + ' · ' + U.fmt(f.freq, 0) + ' Hz · ')
        : '') + '方位 ' + g.azDeg.toFixed(1) + '° · ' + offTxt +
        ' · 区内 ' + U.fmt(g.rMin / 1000, 1) + '~' + U.fmt(g.rMax / 1000, 1) + ' km（全长 ' + U.fmt((g.rMax - g.rMin) / 1000, 1) + ' km）' + covNote,
      xLabel: '沿切面距离 (km，0 = ' + (g.single ? '声源垂足' : '基准点') + ')',
      yLabel: '深度 (m)',
      // V2.4/V4.0：颜色条含义必须准确——单声源可选 TL 或 SPL（= 声源级 − TL）；多声源 = 合成 SPL
      // V7.4：被探范围模式为语义三色（红可探 / 黄临界 / 绿盲区），连续色标不适用 ——
      // 关闭 2D 色标，语义由副标题「红=可探测…」与板块③右侧三段图例共同标注
      colorbar: !zoneOK,
      cbLabel: zoneOK ? undefined : (g.single ? (qtyNow ? '声压级 SPL (dB re 1μPa)' : '传播损失 TL (dB)') : '总声压级 SPL (dB re 1μPa)'),
      fmtX: (v, st) => U.fmt(v, st >= 1 ? 0 : 1), fmtY: v => U.fmt(v, 0),
      bathy, bathyBelow: true, overlay: ov, contours: ct.length ? ct : undefined,
      zone: zoneOK ? { grid: zoneGrid, dt: dtE2, only: true } : undefined,
      alpha: alphaNow()   // V7.5：下栏 2D 切面图与三维切面同一不透明度（栅格半透明，坐标/等值线不透明）
    });
    plotMeta.sliceInfo = { fullLen, span: g.rMax - g.rMin, masked };
    if (covContourInfo) plotMeta.covContours = covContourInfo;
    // V2.4：拾取读数明确标注物理量（单声源 = 传播损失 TL，多声源 = 总声压级 SPL；
    // V7.2：被探范围模式下读数 = 该声源在该点的 SNR）
    plotMeta.valueLabel = zoneOK ? 'SNR' : (g.single ? (qtyNow ? 'SPL' : 'TL') : 'SPL');
  }
  function drawCoverage(cv) {
    if (!ST.coverage || !ST.classify) return blank(cv, '尚未计算探测覆盖');
    const cov = ST.coverage;
    const data = new Float32Array(cov.n * cov.n);
    const mask = cov.oor && cov.oorCount ? new Uint8Array(cov.n * cov.n) : null;
    // V2.2 修复：cov.cls/snr 行序为 lat 升序（行 0 = 南），PL.heatmap 非 y 倒置模式
    // 要求行 0 在图底——之前误翻 (n-1-j) 行导致整图南北颠倒（接收站标记与探测区错位）。
    for (let j = 0; j < cov.n; j++) for (let i = 0; i < cov.n; i++) {
      data[j * cov.n + i] = ST.classify.cls[j * cov.n + i];
      if (mask) mask[j * cov.n + i] = cov.oor[j * cov.n + i];
    }
    plotMeta = PL.heatmap(cv, {
      data, nx: cov.n, ny: cov.n, xMin: cov.lons[0], xMax: cov.lons[cov.n - 1],
      yMin: cov.lats[0], yMax: cov.lats[cov.n - 1], zMin: 0, zMax: 2, mask,
      cmap: 'detect', title: '被探测范围分区（声源「' + ((cov.src && cov.src.name) || '—') + '」· DT = ' + U.fmt(ST.sonar.dt, 1) + ' dB）',
      subtitle: (cov.oorCount ? ('无有效数据 ' + cov.oorCount + ' 格（仿真域外 / 海底遮蔽）· 斜纹灰化') : '全部网格在仿真范围内') +
        ' · 目标深度 ' + U.fmt(ST.sonar.targetDepth === undefined ? 50 : ST.sonar.targetDepth, 0) + ' m',
      xLabel: '经度 (°E)', yLabel: '纬度 (°N)', cbLabel: '分区', colorbar: false,
      fmtX: (v, st) => U.fmt(v, st >= 0.1 ? 2 : 3), fmtY: (v, st) => U.fmt(v, st >= 0.1 ? 2 : 3),
      overlay: (cov.src ? [{ x: cov.src.lon, y: cov.src.lat, color: T().hi, label: '声源 ' + (cov.src.name || '') }] : [])
        .concat(ST.receivers.map(r => ({ x: r.lon, y: r.lat, color: T().ok, label: r.name })))
    });
  }
  function drawSNR(cv) {
    if (!ST.coverage) return blank(cv, '尚未计算探测覆盖');
    const cov = ST.coverage;
    const data = new Float32Array(cov.n * cov.n);
    // V2.2 修复：去掉错误的行翻转（同 drawCoverage，行 0 = 南应在图底）
    for (let j = 0; j < cov.n; j++) for (let i = 0; i < cov.n; i++) data[j * cov.n + i] = cov.snr[j * cov.n + i];
    PL.heatmap(cv, {
      data, nx: cov.n, ny: cov.n, xMin: cov.lons[0], xMax: cov.lons[cov.n - 1],
      yMin: cov.lats[0], yMax: cov.lats[cov.n - 1],
      cmap: 'turbo', title: '信噪比 SNR 分布 (dB)', xLabel: '经度 (°E)', yLabel: '纬度 (°N)', cbLabel: 'SNR (dB)'
    });
  }
  function drawSNRContours(cv) {
    if (!ST.coverage) return blank(cv, '尚未计算探测覆盖');
    const cov = ST.coverage;
    const data = new Float32Array(cov.n * cov.n);
    for (let j = 0; j < cov.n; j++) for (let i = 0; i < cov.n; i++) data[j * cov.n + i] = cov.snr[j * cov.n + i];
    const cts = [];
    for (const lv of [ST.sonar.dt - 10, ST.sonar.dt, ST.sonar.dt + 10]) cts.push({ level: lv, segs: SN.contour(data, cov.n, lv), color: T().contour, width: 1.2 });
    PL.heatmap(cv, {
      data, nx: cov.n, ny: cov.n, xMin: cov.lons[0], xMax: cov.lons[cov.n - 1],
      yMin: cov.lats[0], yMax: cov.lats[cov.n - 1],
      cmap: 'viridis', title: '等 SNR 线（含 DT 等值线）', xLabel: '经度 (°E)', yLabel: '纬度 (°N)',
      cbLabel: 'SNR (dB)', contours: cts
    });
  }
  function drawProfile(cv) {
    const env = ST.env;
    const zMax = env.z[env.z.length - 1];
    const c0 = env.ssp.length ? env.ssp[0].c : 0;
    const c1 = env.ssp.length ? env.ssp[env.ssp.length - 1].c : 0;
    // 专用剖面绘制：X=声速、Y=深度（向下为正），刻度/轴名各占独立区域
    plotMeta = PL.profileChart(cv, {
      series: [{ z: env.z, v: env.ssp.map(p => p.c), color: T().accent, label: 'SSP', width: 2.2 }],
      title: '声速剖面 SSP（深度向下为正）',
      subtitle: U.fmt(c0, 1) + ' → ' + U.fmt(c1, 1) + ' m/s',
      xLabel: '声速 (m/s)', yLabel: '深度 (m)', zMax, legend: false,
      fmtX: (v, st) => U.fmt(v, st >= 1 ? 0 : 1)
    });
  }
  function drawTS(cv) {
    const env = ST.env;
    const tmax = Math.max(...env.T), smax = Math.max(...env.S), rmax = Math.max(...env.rho);
    plotMeta = PL.lines(cv, {
      series: [
        { x: env.z, y: env.T.map(v => v / tmax * 100), color: T().series[1], label: '温度 T (归一化)', width: 1.6 },
        { x: env.z, y: env.S.map(v => v / smax * 100), color: T().series[2], label: '盐度 S (归一化)', width: 1.6 },
        { x: env.z, y: env.rho.map(v => v / rmax * 100), color: T().series[3], label: '密度 ρ (归一化)', width: 1.6 }
      ], title: '温度 / 盐度 / 密度剖面（归一化 %）', xLabel: '深度 (m)', yLabel: '相对值 (%)'
    });
  }
  function drawAbsorption(cv) {
    const fs = [], al = [];
    for (let f = 10; f <= 100000; f *= 1.25) { fs.push(f); al.push(E.thorpDBperKm(f)); }
    plotMeta = PL.lines(cv, {
      series: [{ x: fs, y: al, color: T().series[1], label: 'Thorp 吸收', width: 2 }],
      title: 'Thorp 海水吸收系数', xLabel: '频率 (Hz, 对数轴)', yLabel: 'α (dB/km)',
      fmtX: v => U.fmt(v, 0)
    });
  }
  /** V4.0：取当前图形的放大窗口（无则 null）；越界 / 倒置自动修正 */
  function zoomWin(mode) {
    const z = ST.view.zoomByMode && ST.view.zoomByMode[mode];
    if (!z || !(z.x1 > z.x0)) return null;
    return z;
  }
  /* ---------------- V6.6：时域波形纵轴量纲（声压 / 声压级 / 接收电压） ----------------
   * 物理内核一律输出声压 Pa（p_recv = 1μPa·10^(SL/20)·x(t)）。三种量纲都是它的
   * **逐点**变换，只影响显示，不改变任何仿真结果：
   *   声压   y = p × 10⁶                          [μPa]  双极性，看波形形状
   *   声压级 y = 20log₁₀(|p| / 1μPa)               [dB re 1 μPa]  单极性对数视图
   *          —— 逐点取 |p| 的声压级（全波整流的对数显示），动态范围被压缩，
   *             多途尾巴 / 弱源分量的细节在 dB 轴上看得见；下限 SPL_FLOOR 防 log 0。
   *   电压   y = p × 10⁶ × 10^(M/20)               [V]  M = 接收单元灵敏度（dB re 1 V/μPa）
   *          —— M = −200 dB 时 1 Pa → 100 μV；单位按峰值自动取 μV / mV / V。
   * 量纲切换会清掉该图的框选放大（纵轴刻度含义变了，旧的 y0/y1 不再对应）。
   */
  const SPL_FLOOR = -20;      // 显示地板 −20 dB re 1 μPa（≈0.1 μPa），静默段贴底
  function rxSensOf(rx) { return (rx && isFinite(rx.sens)) ? rx.sens : -200; }
  function waveUnitInfo(r) {
    const u = ST.view.waveUnit || 'pa';
    if (u === 'spl') {
      return {
        key: 'spl', yLabel: '声压级 (dB re 1 μPa)', fmtY: v => U.fmt(v, 0),
        map: v => {
          const a = Math.abs(v);
          if (!(a > 0)) return SPL_FLOOR;
          const db = 20 * Math.log10(a / 1e-6);
          return db > SPL_FLOOR ? db : SPL_FLOOR;
        },
        note: '逐点 |p| 的声压级 · 下限 ' + SPL_FLOOR + ' dB'
      };
    }
    if (u === 'volt') {
      const rx = ST.receivers[(r && r.rxIdx !== undefined && r.rxIdx >= 0) ? r.rxIdx : (ST.view.sigRx || 0)] || null;
      const M = rxSensOf(rx);
      const gPa = 1e6 * Math.pow(10, M / 20);      // V/Pa（灵敏度 V/μPa × 1e6 μPa/Pa）
      const s = r.sig.signal;
      const stride = Math.max(1, (s.length / 20000) | 0);
      let pk = 0;
      for (let i = 0; i < s.length; i += stride) { const a = Math.abs(s[i]); if (a > pk) pk = a; }
      const vPeak = pk * gPa;
      let sc = 1, unit = 'V';
      if (vPeak < 1e-3) { sc = 1e6; unit = 'μV'; } else if (vPeak < 1) { sc = 1e3; unit = 'mV'; }
      return {
        key: 'volt', yLabel: '接收电压 (' + unit + ')', fmtY: v => U.fmt(v, 2),
        map: v => v * gPa * sc,
        note: '按灵敏度 ' + U.fmt(M, 1) + ' dB re 1 V/μPa 换算（1 Pa → ' + U.fmt(1e6 * Math.pow(10, M / 20) * 1e6, 1) + ' μV）'
      };
    }
    return { key: 'pa', yLabel: '声压 (μPa)', fmtY: v => U.fmt(v, 1), map: v => v * 1e6, note: '' };
  }
  function drawWave(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    const UQ = waveUnitInfo(r);
    const x = r.sig.signal, t = [];
    const zw = zoomWin('wave');
    let i0 = 0, i1 = x.length - 1;
    if (zw) {
      i0 = U.clamp(Math.floor(zw.x0 * r.sig.fs), 0, x.length - 1);
      i1 = U.clamp(Math.ceil(zw.x1 * r.sig.fs), i0 + 1, x.length - 1);
    }
    for (let i = i0; i <= i1; i++) t.push(i / r.sig.fs);
    /** 按当前量纲逐点换算（i0..i1 段），与 t 一一对应 */
    const seg = arr => {
      const n = i1 - i0 + 1, o = new Array(n);
      for (let k = 0; k < n; k++) o[k] = UQ.map(arr[i0 + k]);
      return o;
    };
    // V2.5：t=0 与发射起步同步 —— 首发时延 τ₁ 即传播时间，d ≈ c̄·τ₁ 可反推距离
    let sub = 'fs ' + U.fmt(r.sig.fs, 0) + ' Hz · 记录 ' + U.fmt(r.Trec, 2) + ' s（t=0 = 发射起始）';
    if (r.nSrc > 1) sub += ' · ' + r.nSrc + ' 源时域叠加';
    if (r.arrivals && r.arrivals.length) {
      sub += ' · 首发 τ₁ ' + U.fmt(r.tau1, 3) + ' s ≈ 距离 ' + U.fmt(r.tau1 * r.cAvg / 1000, 2) + ' km';
    } else {
      sub += ' · 几何时延 ≈ ' + U.fmt(r.tau1, 3) + ' s（' + U.fmt(r.R / 1000, 1) + ' km）';
    }
    if (UQ.note) sub += ' · ' + UQ.note;
    /* V6.2：多源时把每个声源各自的接收波形画成细线（彩色）、合成总波形画粗线 ——
     * 接收信号本来就是多个声源在接收端时域相加，这里把「相加前 / 相加后」同时呈现，
     * 两源到达时刻不同时能直接看出波形是两个源的叠加。
     * V6.4：① 各分源曲线从 Theme.srcColor（series[1] 起）取色，series[0]==wave 色
     *        专留给合成总波形粗线，多条曲线颜色明显区分；
     *      ② 标题栏右侧新增曲线显示开关（每个声源一个 + 合成总波形一个），
     *        状态存 ST.view.waveShow，关闭的分源 / 总波形不绘制。
     * V6.6：纵轴量纲由标题栏左侧的 μPa / dB / V 分段按钮切换（只改显示，不改数据）。 */
    const srcColor = i => (OAS.Theme && OAS.Theme.srcColor) ? OAS.Theme.srcColor(i) : T().series[i % T().series.length];
    const WS = ST.view.waveShow || (ST.view.waveShow = { total: true, srcs: {} });
    let series;
    if (r.parts && r.parts.length > 1) {
      series = [];
      r.parts.forEach((p, pi) => {
        if (!p.sigP) return;
        if (WS.srcs[p.name] === false) return;   // 该分源开关已关
        series.push({ x: t, y: seg(p.sigP), color: srcColor(pi), label: p.name, width: 0.8 });
      });
      if (WS.total !== false) {
        series.push({ x: t, y: seg(x), color: T().wave, label: '合成总波形', width: 1.4 });
      }
      if (!series.length) return blank(cv, '接收波形的显示开关已全部关闭 —— 请点亮标题栏右侧的曲线开关（各声源 / 合成总波形）');
      sub += ' · 标题栏色块开关可分别显示 / 隐藏各源曲线与合成总波形';
    } else {
      series = [{ x: t, y: seg(x), color: T().wave, label: UQ.key === 'volt' ? '接收电压' : (UQ.key === 'spl' ? '接收声压级' : '接收声压'), width: 1 }];
    }
    plotMeta = PL.lines(cv, {
      series,
      title: '接收时域波形 · ' + r.name + (r.nSrc > 1 ? '（' + r.nSrc + ' 源合成）' : ''),
      subtitle: sub + (zw ? ' · ⤢ 已放大 ' + U.fmt(zw.x0, 3) + '~' + U.fmt(zw.x1, 3) + ' s' : ''),
      xLabel: '时间 (s，自发射起始)', yLabel: UQ.yLabel,
      xMin: zw ? zw.x0 : undefined, xMax: zw ? zw.x1 : undefined,
      yMin: zw && isFinite(zw.y0) ? zw.y0 : undefined, yMax: zw && isFinite(zw.y1) ? zw.y1 : undefined,
      fmtY: UQ.fmtY, legend: series.length > 1
    });
  }
  function drawImpulse(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    // V6.1：多源时逐源叠加展示各自信道冲激响应（颜色区分 + 图例标注声源名）
    // V6.4：分源配色统一走 Theme.srcColor（series[0] 留给合成总波形）
    const srcColor = i => (OAS.Theme && OAS.Theme.srcColor) ? OAS.Theme.srcColor(i) : T().series[i % T().series.length];
    const pw = (ST.sources.find(s => s.enabled) || ST.sources[0]).pulseWidth || 0.1;
    const n = Math.min(Math.max(1, Math.ceil((r.tauMax * 1.08 + pw * 2 + 0.05) * r.sig.fs)), 1e6);
    let series;
    if (r.parts && r.parts.length) {
      series = r.parts.map((p, pi) => {
        const h = SG.impulseResponse(p.channel, r.sig.fs);
        const nn = Math.min(h.h.length, n);
        return { x: Array.from(h.t.slice(0, nn)), y: Array.from(h.h.slice(0, nn)), color: srcColor(pi), label: p.name, width: 1 };
      });
    } else {
      const h = SG.impulseResponse(r.channel, r.sig.fs);
      const nn = Math.min(h.h.length, n);
      series = [{ x: Array.from(h.t.slice(0, nn)), y: Array.from(h.h.slice(0, nn)), color: cols[3], label: 'h(t)', width: 1.2 }];
    }
    // V2.5：窗口按最大到达时延自适应（原固定 0.4 s 会截掉远距离多途）
    plotMeta = PL.lines(cv, {
      series,
      title: '信道冲激响应 h(t)' + (r.parts && r.parts.length ? '（' + r.parts.length + ' 源）' : ''),
      subtitle: 't=0 = 发射起始 · 首条冲激即首发到达' + (r.parts && r.parts.length ? ' · 各源以其自身位置为圆心' : ''),
      xLabel: '时间 (s，自发射起始)', yLabel: '幅度', legend: series.length > 1
    });
  }
  /* ---------------- V6.6：分源显示开关的统一状态 ----------------
   * 四张信号图（时域 / 频谱 / 时频 / 多途到达）共用一套「显示哪个源」的语义：
   *   · wave / spec / arrival：多选 —— total=合成总曲线，srcs{声源名:false}=隐藏；
   *   · tf：单选 —— sel='total' 或某个声源名（时频图是一张二维图，只能看一路）。
   * wave 沿用 V6.4 的 ST.view.waveShow（旧方案文件可直接读），其余存 ST.view.srcVis。 */
  function visOf(mode) {
    let o;
    if (mode === 'wave') o = ST.view.waveShow || (ST.view.waveShow = { total: true, srcs: {} });
    else {
      const box = ST.view.srcVis || (ST.view.srcVis = {});
      o = box[mode] || (box[mode] = { total: true, srcs: {}, sel: 'total' });
    }
    if (!o.srcs) o.srcs = {};
    if (o.total === undefined) o.total = true;
    if (o.sel === undefined) o.sel = 'total';
    return o;
  }
  /** V6.6：逐源 STFT（分源时频图用）—— 参数与 SG.analyze 内完全一致，
   *  同一份结果只算一次（缓存在 part 对象上，不写入方案文件：pack() 不序列化信号结果） */
  function partStft(r, p) {
    if (!p._stft) {
      const win = Math.min(512, Math.max(64, Math.round(r.fs * 0.02 / 4) * 4));
      p._stft = U.stft(p.sigP, r.fs, win, Math.max(1, win >> 2), Math.min(2048, U.nextPow2(win)));
    }
    return p._stft;
  }
  function drawSpectrum(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    const zw = zoomWin('spec');
    /* V6.2：多源时叠加「分源谱」——每个声源单独到达的谱（虚线细线，颜色与左侧
     * 「各声源贡献」表一致）+ 合成总谱（粗实线）。强弱源相差几十 dB 时，弱源谱线
     * 在总谱上被掩盖，但在自己的分源曲线上仍清晰可见。
     * V6.4：分源配色统一走 Theme.srcColor（series[0]==wave 色留给合成总谱）。
     * V6.6：标题栏曲线开关同样作用于本图 —— 可单独看某几个源的谱、或只看合成总谱。 */
    const srcColor2 = i => (OAS.Theme && OAS.Theme.srcColor) ? OAS.Theme.srcColor(i) : T().series[i % T().series.length];
    const VS = visOf('spec');
    let series2;
    if (r.parts && r.parts.length > 1) {
      series2 = [];
      r.parts.forEach((p, pi) => {
        if (!p.an) return;
        if (VS.srcs[p.name] === false) return;
        series2.push({ x: p.an.freq, y: p.an.magDB, color: srcColor2(pi), label: p.name, width: 0.9, dash: [4, 2] });
      });
      if (VS.total !== false) series2.push({ x: r.an.freq, y: r.an.magDB, color: T().wave, label: '合成总谱', width: 1.6 });
      if (!series2.length) return blank(cv, '频谱的曲线开关已全部关闭 —— 请点亮标题栏右侧的曲线开关（各声源 / 合成总谱）');
    } else {
      series2 = [{ x: r.an.freq, y: r.an.magDB, color: T().wave, label: '幅度谱', width: 1.2 }];
    }
    const names2 = (r.srcNames || []).join(' + ');
    const showSub = (r.parts && r.parts.length > 1)
      ? ('虚细线 = 各源单独到达的谱（' + names2 + '）；粗线 = 合成总谱 · 标题栏开关可逐个显示 / 隐藏')
      : undefined;
    plotMeta = PL.lines(cv, {
      series: series2,
      title: 'FFT 幅度谱 · ' + r.name + (r.nSrc > 1 ? '（' + r.nSrc + ' 源合成）' : ''),
      xLabel: '频率 (Hz)', yLabel: '幅度 (dB)', legend: series2.length > 1,
      xMin: zw ? zw.x0 : undefined, xMax: zw ? zw.x1 : undefined,
      yMin: zw && isFinite(zw.y0) ? zw.y0 : undefined, yMax: zw && isFinite(zw.y1) ? zw.y1 : undefined,
      subtitle: showSub || (zw ? '⤢ 已放大 ' + U.fmt(zw.x0, 0) + '~' + U.fmt(zw.x1, 0) + ' Hz' : undefined)
    });
  }
  function drawPSD(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    const zw2 = zoomWin('spec');
    plotMeta = PL.lines(cv, {
      series: [{ x: r.an.freq, y: r.an.psdDB, color: T().series[4], label: 'PSD', width: 1.2, fill: T().accentFill }],
      title: '功率谱密度 PSD · ' + r.name, subtitle: 'dB re 1 μPa²/Hz', xLabel: '频率 (Hz)', yLabel: 'PSD (dB)', legend: false,
      xMin: zw2 ? zw2.x0 : undefined, xMax: zw2 ? zw2.x1 : undefined,
      yMin: zw2 && isFinite(zw2.y0) ? zw2.y0 : undefined, yMax: zw2 && isFinite(zw2.y1) ? zw2.y1 : undefined
    });
  }
  function drawThird(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    plotMeta = PL.stems(cv, {
      items: r.an.thirdOctave.map(o => ({ x: Math.log10(o.fc), y: o.level, color: T().ok, label: '' })),
      title: '1/3 倍频程谱 · ' + r.name, subtitle: '横轴 log₁₀ f', xLabel: 'log₁₀(中心频率/Hz)', yLabel: '谱级 (dB)', legend: false
    });
  }
  function drawSTFT(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    /* V6.6：时频图是「一张二维图」，无法像曲线那样叠加 —— 所以本图的源选择是
     * 单选：合成总信号（默认）/ 某个声源单独到达的时频分布。选到分源时用该源的
     * 时域波形现算 STFT（与合成图同一窗长 / 同一重叠 / 同一色标口径），
     * 这样「弱源被强源淹没」的问题在时频图上也能拆开看。 */
    const VS = visOf('tf');
    const multi = !!(r.parts && r.parts.length > 1);
    let stft = r.an.stft, who = '合成总信号', base = r.sig.signal;
    if (multi && VS.sel && VS.sel !== 'total') {
      const p = r.parts.find(x => x.name === VS.sel && x.sigP);
      if (p) { stft = partStft(r, p); who = p.name; base = p.sigP; }
    }
    let sub = 't=0 = 发射起始 · 显示：' + who;
    if (multi) {
      sub += ' · 标题栏开关可切换「合成 / 各声源」';
      if (who !== '合成总信号') {
        // 分源图重算 STFT：确认该源确实有信号到达（否则全图是一片色标底）
        let nz = 0;
        for (let i = 0; i < base.length; i++) if (Math.abs(base[i]) > 1e-12) { nz++; if (nz > 4000) break; }
        if (!nz) sub += ' · ⚠ 该源在此接收点无有效信号';
      }
    }
    plotMeta = PL.spectrogram(cv, { mat: stft.mat, times: Array.from(stft.times), freq: Array.from(stft.freq),
      title: 'STFT 时频图 · ' + r.name + '（' + who + '）', subtitle: sub }, 'turbo');
  }
  function drawArrivals(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    if (!r.arrivals || !r.arrivals.length) return blank(cv, '接收站「' + r.name + '」无本征声线到达（影区）或非射线模型');
    /* V6.6：多途到达结构同样按源过滤。多源同时显示时，stem 颜色改为「声源色」
     * （与波形 / 频谱 / 贡献表同色）—— 否则四类多途的固定配色会把不同源混在一起，
     * 看不出哪几条属于哪个源；只剩单个源时仍按多途类型（直达/海面/海底/多次）着色，
     * 保留这张图原本的物理语义。 */
    const cols = T().series;
    const srcColor3 = i => (OAS.Theme && OAS.Theme.srcColor) ? OAS.Theme.srcColor(i) : cols[i % cols.length];
    const VS = visOf('arrival');
    const multi = !!(r.parts && r.parts.length > 1);
    let arr = r.arrivals, nameOf = {};
    if (multi) {
      (r.parts || []).forEach((p, pi) => { nameOf[p.name] = pi; });
      arr = r.arrivals.filter(a => {
        const nm = a.src !== undefined ? a.src : null;
        if (nm === null) return true;                 // 兼容：未标记源的旧结果全部显示
        return VS.srcs[nm] !== false;
      });
      if (!arr.length) return blank(cv, '多途到达的曲线开关已全部关闭 —— 请点亮标题栏右侧的开关（各声源）');
    }
    const maxT = Math.max(...arr.map(a => a.tau)) * 1.15;
    const zw3 = zoomWin('arrival');
    const colorOf = a => {
      if (!multi || a.src === undefined) return cols[(a.kind || 0) % 4];
      const pi = nameOf[a.src];
      return pi === undefined ? cols[(a.kind || 0) % 4] : srcColor3(pi);
    };
    const nSrcShown = multi ? Object.keys(nameOf).filter(n => VS.srcs[n] !== false).length : 1;
    const sub = '首发 τ₁ ' + U.fmt(r.tau1, 3) + ' s ≈ 距离 ' + U.fmt(r.tau1 * r.cAvg / 1000, 2) + ' km（自发射起始计'
      + (multi ? '，τ₁ 为最近源首发' : '') + '）'
      + (multi ? ' · 颜色 = 声源（共 ' + nSrcShown + ' 源）· 标题栏开关可只看指定源' : ' · 颜色 = 多途类型（直达/海面/海底/多次）');
    plotMeta = PL.stems(cv, {
      items: arr.map(a => ({ x: a.tau, y: U.dBamp(Math.max(a.amp, 1e-12)), color: colorOf(a), label: '' })),
      xMin: zw3 ? zw3.x0 : 0, xMax: zw3 ? zw3.x1 : maxT,
      title: '多途到达结构（时延—幅度）' + (r.nSrc > 1 ? '（' + r.nSrc + ' 源）' : ''),
      subtitle: sub, xLabel: '到达时延 (s)', yLabel: '相对幅度 (dB)'
    });
  }
  function drawBearing(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    if (!r.beam) return blank(cv, '接收站「' + r.name + '」不是阵列，或尚无本征声线到达');
    plotMeta = PL.bearing(cv, { azimuths: r.beam.azimuths, powerDB: Array.from(r.beam.powerDB), title: 'CBF 方位谱 · ' + r.name });
  }
  function drawBTR(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    if (!r.btr) return blank(cv, '接收站「' + r.name + '」尚无方位历程数据');
    plotMeta = PL.heatmapMatrix(cv, r.btr.mat, { times: Array.from(r.btr.times), azimuths: r.btr.azimuths, title: '方位历程图 (BTR)' });
  }
  function drawBeamSignal(cv, r) {
    if (!r) return blank(cv, sigBlankMsg());
    if (!r.beam || !r.beam.beamSignals.length) return blank(cv, '接收站「' + r.name + '」尚无波束输出信号');
    const idx = r.beam.azimuths.indexOf(r.beam.azimuths.reduce((a, b) => r.beam.powerDB[r.beam.azimuths.indexOf(b)] > r.beam.powerDB[r.beam.azimuths.indexOf(a)] ? b : a));
    const y = r.beam.beamSignals[Math.max(0, idx)] || r.beam.beamSignals[0];
    const t = []; for (let i = 0; i < y.length; i++) t.push((r.beamT0 || 0) + i / r.sig.fs);
    plotMeta = PL.lines(cv, { series: [{ x: t, y: Array.from(y), color: T().wave, label: '峰值波束输出', width: 1 }], title: '波束输出时域信号', subtitle: 't=0 = 发射起始', xLabel: '时间 (s，自发射起始)', yLabel: '幅度', legend: false });
  }
  function blank(cv, msg) {
    const { ctx, w, h } = PL.setup(cv);
    ctx.fillStyle = T().canvasAlt; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = T().axis; ctx.font = '12px "Microsoft YaHei"'; ctx.textAlign = 'center';
    ctx.fillText(msg, w / 2, h / 2);
    plotMeta = null;
  }

  /* ------------------------------------------------------------- 计算 */
  /**
   * V3.1：计算范围按「声源位置 + 仿真区域」自适应。
   * 修复：算例 / 手动设定 maxRange 小于区域覆盖需求时，修改声源位置后
   * 声场只覆盖区域一角（用户报告的「只计算一小部分」）。
   * 规则：needR = 区域四角离声源最远距离 × 1.02；若 needR > maxRange，
   * 保持距离采样间隔 dr 不变（精度不受影响），增加距离采样点数 nRange。
   * cfg.rangeMode = 'fixed' 时可跳过（保留给特殊对比场景）。
   */
  function autoRangeFor(cfg, src) {
    if (cfg.rangeMode === 'fixed' || !ST.region) return cfg;
    const kx = 111320 * Math.cos(U.deg2rad((ST.region.latMin + ST.region.latMax) / 2));
    const corners = [
      [ST.region.lonMin, ST.region.latMin], [ST.region.lonMax, ST.region.latMin],
      [ST.region.lonMin, ST.region.latMax], [ST.region.lonMax, ST.region.latMax]
    ];
    let needR = 0;
    for (const c of corners) {
      const b = G.radialBearing(src.lon, src.lat, c[0], c[1]);
      if (b && isFinite(b.range)) needR = Math.max(needR, b.range);
    }
    needR *= 1.02;
    if (needR <= cfg.maxRange * 1.001 || needR > 600000) return cfg;
    const dr = cfg.maxRange / Math.max(1, cfg.nRange - 1);
    const nNew = Math.min(4000, Math.max(cfg.nRange, Math.ceil(needR / dr) + 1));
    U.log('计算', '计算范围自适应：' + U.fmt(cfg.maxRange / 1000, 1) + ' km → ' + U.fmt(needR / 1000, 1) +
      ' km（声源位置改变 / 区域变大；距离采样间隔保持 ' + U.fmt(dr, 0) + ' m，采样点 ' + nNew + '）');
    if (!autoRangeAnnounced) {
      toast('计算范围已按仿真区域自适应扩展到 ' + U.fmt(needR / 1000, 1) + ' km（覆盖整个区域）');
      autoRangeAnnounced = true;
    }
    cfg.maxRange = Math.ceil(needR / 100) * 100;
    cfg.nRange = nNew;
    return cfg;
  }
  function buildCfgFor(src) {
    const cfg = Object.assign({}, ST.cfg);
    cfg.env = ST.env;
    cfg.srcDepth = src.depth;
    /* V6.5：信号级信道必须按**该声源自己的**中心频率计算（吸收系数、混合信道的
     * TL 锚点与多频谱形、射线焦散全部随频率变化）。旧版所有源一律用 ST.cfg.freq
     * （= 主声源频率），多源且频率不同时，非主声源的信道是在别人的频段上算的，
     * 声源级与传播损失对不上号 —— 属于「参数改了而结果不对」的隐式断链。
     * 单源 / 同频多源时 cfg.freq === src.freq，结果与旧版逐位一致。 */
    if (isFinite(src.freq) && src.freq > 0) cfg.freq = src.freq;
    autoRangeFor(cfg, src);
    cfg.buildBathy = az => G.makeBathyFn(ST.region, src.lon, src.lat, az, { maxR: cfg.maxRange });
    cfg.buildType = az => G.makeTypeFn(ST.env, src.lon, src.lat, az, ST.region);
    return cfg;
  }

  /* ------------------------------------------------- V6.5：结果清空与时效戳
   * 需求（1）：每次运行前必须先清空上一次的仿真数据 —— 旧版只在**成功返回**时
   * 覆盖 ST.field / ST.signalResults，一旦中途出错、被终止、或某个声源算出 0 条
   * 本征声线，画面上就继续挂着上一次的曲线，与刚改的参数完全不对应。用户看到的
   * 「改了参数没起作用」「波形偶尔坏掉」有相当一部分正是这种残影。
   * 现在：run() 一进来先清空 → 绘图区立刻回到「请先运行」提示 → 再按点击那一刻
   * 的模型状态重算；结果里带一个参数指纹（resultStamp），参数改动后绘图区标题栏
   * 会挂出「参数已改动」徽标，杜绝「旧图当新图看」。
   */
  function clearResults(reason) {
    ST.field = null; ST.fieldList = null;
    ST.signalResults = []; ST.resultStamp = null;
    ST.coverage = null; ST.classify = null; ST.sonarStats = null;
    ST.view.zoomByMode = {};
    plotMeta = null;
    if (reason) U.log('计算', '已清空上一次的仿真结果（' + reason + '）');
  }
  /** 参数指纹：只取真正进入计算的量（模型 / 频率 / 声源 / 接收 / 环境 / 信号设置）。
   * 与环境数组解耦 —— 用剖面节点数 + 顶层声速 + 底深/底质做摘要即可判别改动。 */
  function paramStamp() {
    const round = v => (isFinite(v) ? Math.round(v * 1e4) / 1e4 : v);
    const c = ST.cfg || {}, v = ST.view || {}, e = ST.env || {};
    const envSig = [e.month, e.template, e.profileOrigin, (e.ssp || []).length,
      round((e.ssp && e.ssp[0]) ? e.ssp[0].c : 0), round(e.bottomDepth || 0), e.bottomType];
    const srcs = (ST.sources || []).map(s => [s.enabled ? 1 : 0, s.libKey, round(s.lon), round(s.lat),
      round(s.depth), round(s.sl), round(s.freq), round(s.bandwidth), s.type, s.wave,
      round(s.pulseWidth), round(s.pri), round(s.lineLevel), s.directivity, round(s.sectorDeg),
      round(s.dirTiltDeg), (s.lines || []).join('/'), s.spec ? (s.spec.knots || []).length : 0]);
    const rxs = (ST.receivers || []).map(r => [round(r.lon), round(r.lat), round(r.depth),
      r.type, r.nElements, round(r.spacing), round(r.heading), round(r.tilt), r.elementDirectivity,
      round(r.ag), round(r.nl), round(r.dt), r.pfa]);
    const reg = ST.region ? [round(ST.region.lonMin), round(ST.region.lonMax), round(ST.region.latMin), round(ST.region.latMax)] : null;
    return JSON.stringify([c.model, round(c.freq), round(c.srcDepth), round(c.maxRange), c.nRange,
      c.nDepth, c.nAzimuth, c.nAngles, c.angleSpanDeg, c.resolution, !!c.coherence, c.spreading, round(c.spreadN),
      c.zMax, c.maxBounces, envSig, srcs, rxs, reg,
      round(v.sigFs), round(v.sigT), !!v.sigCoherent, !!v.sigNoise,
      /* V6.7：海洋环境噪声（开关 / 海况 / 航运 / 谱节点数与首末谱级） */
      e.noise ? [e.noise.on ? 1 : 0, e.noise.seaState, e.noise.shipping, e.noise.custom ? 1 : 0,
        (e.noise.spec && e.noise.spec.knots || []).length,
        round((e.noise.spec && e.noise.spec.knots || [])[0] ? e.noise.spec.knots[0][1] : 0),
        round((e.noise.spec && e.noise.spec.knots || []).length ? e.noise.spec.knots[e.noise.spec.knots.length - 1][1] : 0),
        (e.noise.spec && e.noise.spec.lines || []).length] : 0]);
  }
  /** 绘图区标题栏的「参数已改动」徽标 */
  function refreshStaleBadge() {
    const el = document.getElementById('stale-badge');
    if (!el) return;
    const stale = !!(ST.resultStamp && ST.signalResults && ST.signalResults.length &&
      ST.resultStamp !== paramStamp());
    el.hidden = !stale;
    if (stale) el.title = '图上曲线是上一次运行的结果，此后参数已改动 —— 请重新点击「运行仿真」';
  }
  /* ---------------- V5.5：计算进度改为「运行按钮内圆环」 ----------------
   * 中央版面底部那条横向进度条已删除（让出 24 px 画面高度）。
   * 进度分三种状态：
   *   run  —— 圆环按比例扫过，环心显示百分数；
   *   done —— 满环 + ✓（保留到下一次运行，作为「上次计算已完成」的常驻标识）；
   *   stop —— 满环 + ✕（红色，用户终止 / 计算出错）。
   * 详细阶段文字（"声源 1/2：xx · 场计算 42%"）挂在按钮 title 上，鼠标悬停即见。
   * ------------------------------------------------------------------ */
  const RING_C = 91.1;              // 2πr，r = 14.5（与 CSS stroke-dasharray 一致）
  const RUN_TIP = '按当前海区 / 环境 / 声源 / 接收参数执行信号级精细仿真（全场声场 + 多途信道 + 接收波形）';
  function setProgress(r, txt, state) {
    const btn = document.getElementById('btn-run');
    const ring = document.getElementById('run-ring');
    const arc = document.getElementById('rr-arc');
    const num = document.getElementById('rr-txt');
    const p = U.clamp(r, 0, 1);
    if (btn) btn.title = txt ? (txt + (txt.indexOf('%') >= 0 ? '' : '（' + Math.round(p * 100) + '%）') + '\n' + RUN_TIP) : RUN_TIP;
    if (!ring || !arc || !num) return;
    ring.classList.add('show');
    ring.classList.remove('done', 'stop');
    if (state === 'done') {
      arc.style.strokeDashoffset = '0';
      num.textContent = '✓';
      ring.classList.add('done');
    } else if (state === 'stop') {
      arc.style.strokeDashoffset = '0';
      num.textContent = '✕';
      ring.classList.add('stop');
    } else {
      arc.style.strokeDashoffset = (RING_C * (1 - p)).toFixed(1);
      num.textContent = String(Math.round(p * 100));
    }
  }
  function setStatus(txt, busy) {
    // V5.1：顶栏「就绪 / 计算中」状态徽标已删除 —— 计算状态改体现在「▶ 运行仿真」按钮上
    // V5.5：按钮内含进度圆环，文字只写进 #run-lab，不能整块 textContent（会抹掉圆环）
    const run = document.getElementById('btn-run');
    if (!run) return;
    const lab = document.getElementById('run-lab');
    const s = busy ? ('⏳ ' + (txt || '计算中…')) : '▶ 运行仿真';
    run.disabled = !!busy;
    if (lab) lab.textContent = s; else run.textContent = s;
    if (!busy) run.title = RUN_TIP;
  }
  /**
   * V1.3 运行仿真：对每个「启用」的声源分别计算 N×2D 全场
   * （各自的 GEBCO 海底取样以该声源为圆心），得到 ST.fieldList；
   * ST.field 仍为主声源（第 1 个启用）结果，供信号级 / 探测评估 / 体渲染使用。
   * 声场切面「单声源模式」按所选声源取 fieldList 对应条目，
   * 「多声源模式」按能量合成总声压级 SPL。
   */
  let autoRangeAnnounced = false;
  function run() {
    if (!ST.region) { toast('请先圈选并载入真实 GEBCO 海域'); return; }
    autoRangeAnnounced = false;   // V3.1：每次仿真只提示一次范围自适应
    const enabled = ST.sources.map((s, i) => ({ s, i })).filter(o => o.s.enabled);
    if (!enabled.length) { toast('没有启用的声源'); return; }
    const N = enabled.length;
    /* V6.5：点击运行前，把「正在编辑的那个控件」提交到模型 —— 只对**当前焦点控件**
     * 调 blur()，由控件自己的 change 处理器写模型，一刀不多切。
     *
     * 为什么不直接 applySrcProxy()/applyRxProxy()（V6.5 开发中试过，已证伪并废弃）：
     * 面板 view 是「上一次同步时」的快照，只有选中的那一个源/站有效。载入算例、
     * 脚本改模型、从声源库新增声源之后 view 与模型并不同步 —— 此时 apply 一次就
     * 会把陈旧坐标写到当前声源上（实测：声源被搬到区域之外 3~6 km 甚至另一个海区），
     * 于是切面几何失效、核心色标不显示、剖面对不上、信号时延与几何矛盾……
     * 这条正是"改了参数反而更乱"的来源。控件 change 即写模型（V6.2 起的既定链路）
     * 已经保证"按点击那一刻的参数算"，这里只需补上"正在输入还没失焦"的那一个。 */
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === 'function' && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName || '')) ae.blur();
    /* V6.5：先清空上一次结果，再按「点击这一刻」的模型状态重算。
     * 必须放在 setStatus 之前 —— 绘图区要立刻回到空态，不能挂着旧曲线假装在算。 */
    clearResults('重新运行仿真');
    refreshStaleBadge();
    redrawPlots(); redraw3D(); redrawMap(); UI.refresh();
    setStatus('计算中…', true);
    document.getElementById('btn-stop').disabled = false;
    setProgress(0, '初始化 ' + (P.models[ST.cfg.model] || {}).short + ' …', 'run');
    U.log('计算', '启动仿真：' + N + ' 个启用声源 · ' + P.models[ST.cfg.model].name + ' @ ' + ST.cfg.freq + ' Hz, Rmax=' + ST.cfg.maxRange + ' m');
    const results = [];
    let k = 0;
    const finishAll = () => {
      document.getElementById('btn-stop').disabled = true;
      ST.fieldList = results;
      ST.field = results.length ? results[0].field : null;
      if (!ST.field) { setStatus('就绪', false); return; }
      if (!results.some(r => r.srcIdx === ST.view.fieldSrc)) ST.view.fieldSrc = results[0].srcIdx;
      setProgress(1, '完成 · ' + U.fmt(ST.field.meta.elapsedMS / 1000, 1) + ' s', 'done');
      setStatus('就绪', false);
      document.getElementById('st-last').textContent = '最近计算：' + new Date().toLocaleTimeString('zh-CN');
      U.log('计算', '完成：' + results.length + ' 个声源 × ' + ST.field.meta.nAz + ' 方位，耗时 ' + U.fmt(ST.field.meta.elapsedMS / 1000, 1) + ' s');
      // V5.2：不再区分「场级快速 / 信号级精细」—— 一律按信号级精细计算，
      // 场计算完成后立即合成各接收站的接收波形（无接收站时自动跳过）。
      runSignal();
      computeCoverage();
      UI.refresh(); redrawPlots(); redraw3D(); redrawMap();
      // V1.5：算完自动切到声场分析板块（声场切面声线轨迹）—— 计算结果就在这个板块里看
      if (currentStagePane() !== 'core') setStagePane('core');
      toast('计算完成：' + results.length + ' 个声源 · ' + (P.models[ST.field.model] || {}).short + '，' + U.fmt(ST.field.meta.elapsedMS / 1000, 1) + ' s');
    };
    const fail = res => {
      document.getElementById('btn-stop').disabled = true;
      if (res && res.cancelled) { setStatus('已终止', false); setProgress(0, '计算已终止', 'stop'); U.log('计算', '用户终止计算'); return; }
      setStatus('出错', false);
      setProgress(0, '计算出错：' + (res && res.error ? res.error : '未知错误'), 'stop');
      const msg = res && res.error ? res.error : '未知错误';
      UI.modal('计算错误', '<p>' + msg + '</p>', ''); U.log('错误', msg);
    };
    (function next() {
      if (k >= N) { finishAll(); return; }
      const { s, i } = enabled[k];
      const cfg = buildCfgFor(s);
      const base = k / N;
      calcHandle = C.run(cfg,
        (p, txt) => setProgress(base + p / N, '声源 ' + (k + 1) + '/' + N + '：' + s.name + ' · ' + txt, 'run'),
        res => {
          if (!res) return;
          if (res.cancelled || res.error) { fail(res); return; }
          results.push({ srcIdx: i, src: s, field: res });
          k++;
          next();
        });
    })();
  }
  function runSignal() {
    /* V6.5：信号级结果一律从零重建 —— 先清空再算，任何提前返回 / 异常都不会留下
     * 上一次的分源波形（那是"某个源看起来坏了"的另一层来源：残影与本次参数混在一起）。 */
    ST.signalResults = [];
    if (!ST.field) { refreshStaleBadge(); toast('请先完成场级计算'); return; }
    // V6.1 关键修复：信号级多源叠加。旧版只取第一个启用声源（find(enabled)||[0]），
    // 多声源场景下时域波形 / FFT 频谱 / PSD / STFT / 多途到达 / 信道冲激响应 /
    // 阵列 CBF 方位谱与 BTR 全部只含一个源的贡献 —— 与场级 splAtLonLat 的
    // 多源能量合成不一致（用户报告的严重 BUG）。信道（channelFromArrivals /
    // channelFromHybrid）与阵列阵元信号（channelSignals）对源信号均为**线性**，
    // 逐源计算后在接收端叠加即物理精确；接收自噪声只加一次（N 次叠加会人为
    // 抬高噪声 √N 倍）。单源时叠加退化为直通，与 V6.0 及以前逐位一致。
    const srcs = ST.sources.filter(s => s.enabled);
    if (!srcs.length) {
      ST.signalResults = []; UI.refresh();
      U.log('信号', '没有启用的声源，信号级结果已清空'); return;
    }
    const multi = srcs.length > 1;
    const src0 = srcs[0];
    const cfgs = srcs.map(s => buildCfgFor(s));
    ST.cfg.srcDepth = src0.depth;                 // 同步快照，保证面板 / 后续计算一致
    ST.cfg.maxRange = cfgs[0].maxRange;
    ST.cfg.nRange = cfgs[0].nRange;
    // 采样率须覆盖**所有源**的带宽上界（旧版只看单源，多源高频源会欠采样）
    const fTop = Math.max.apply(null, srcs.map(s => s.freq + s.bandwidth / 2));
    let fs = U.clamp(Math.max(ST.view.sigFs, 2.6 * fTop), 2000, 96000);
    let T = ST.view.sigT;
    while (fs * T > 32768 && T > 0.1) T = Math.round(T * 0.5 * 100) / 100;
    const sspArr = ST.env.ssp || [];
    let cAvg = 1500;
    if (sspArr.length) { let acc = 0; for (const p of sspArr) acc += p.c; cAvg = acc / sspArr.length; }
    // V2.5 时序修正：接收记录与发射起步严格同步（t=0 = 发射起始）。
    // 记录长度 = 发射时长 + 最大传播时延 + 余量；nfft 按整条记录补零，
    // 多途时延不再因循环卷积绕回记录开头 —— 信号在 t=τ₁（首发到达）处才出现，
    // 由首发时延即可反推声源-接收点距离（d ≈ c·τ₁）。
    // 记录必须完整覆盖「首发到达 + 发射窗」：样点超限时优先下调采样率
    // （下限 = max(2000, 2.6×fTop) 保采样定理），仍不够才截断并明确提示。
    const NMAX = 2097152;   // 记录样点上限（2^21 ≈ 174 s @12 kHz）
    const fsMin = Math.max(2000, Math.ceil(2.6 * fTop));
    const maxRangeAll = Math.max.apply(null, cfgs.map(c => c.maxRange));
    const tauWorst = maxRangeAll * 1.05 / Math.max(1400, cAvg * 0.97) + T + 0.5;
    if (fs * tauWorst > NMAX) {
      const fsNew = Math.max(fsMin, Math.floor(NMAX / tauWorst));
      if (fsNew < fs) {
        U.log('信号', '采样率自适应下调：' + fs + ' Hz → ' + fsNew + ' Hz（最长传播时延下保证接收记录完整覆盖首发到达；可在信号参数中手动调节）');
        fs = fsNew;
      }
    }
    const waves = srcs.map(s => S.generateWaveform(s, fs, T));
    const wLen = waves[0].length;   // generateWaveform 定长 max(256, round(T·fs))，各源一致
    if (!ST.receivers.length) { U.log('信号', '没有接收单元，信号级结果为空'); UI.refresh(); return; }
    for (let ri = 0; ri < ST.receivers.length; ri++) {
      const rx = ST.receivers[ri];
      // ---- 逐源：本征声线 + 信道（各自以其位置为圆心的海底 / 底质取样） ----
      const parts = [];
      for (let si = 0; si < srcs.length; si++) {
        const src = srcs[si], cfgS = cfgs[si];
        const bear = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
        let R = bear.range;
        if (R > cfgS.maxRange * 0.999) {
          U.log('信号', '「' + rx.name + '」距声源「' + src.name + '」' + U.fmt(R / 1000, 1) + ' km 超出声场计算范围 ' +
            U.fmt(cfgS.maxRange / 1000, 1) + ' km，按边界距离计算（请增大最大计算距离）');
          R = U.clamp(R, 100, cfgS.maxRange * 0.999);
        }
        R = Math.max(R, 100);
        const bathyFn = G.makeBathyFn(ST.region, src.lon, src.lat, bear.az, { maxR: cfgS.maxRange });
        const typeFn = G.makeTypeFn(ST.env, src.lon, src.lat, bear.az, ST.region);
        const grids = P.makeGrids(cfgS);
        /* V6.5：接收深度合法性 —— 旧版把 rx.depth 直接丢进本征声线搜索。只要该方位
         * 的海底比接收点还浅（接收点"埋在海底里"：斜坡、浅滩、把声源挪到岛礁另一侧时
         * 很容易出现），任何声线都不可能经过这个深度 → 本征声线 0 条 → 该源信道全零
         * → 时域波形是一条直线。这正是「某个声源偶尔完全不起作用」的主要成因之一。
         * 物理上接收点只能位于水中：超过海底按贴底处理，并把这件事写进日志。 */
        const zBed = Math.max(2, bathyFn(R));
        let zr = isFinite(rx.depth) ? rx.depth : 0;
        if (!(zr >= 0.2)) zr = 0.2;
        if (zr > zBed - 0.5) {
          const zc = Math.max(0.2, zBed - 0.5);
          U.log('信号', '「' + rx.name + '」深度 ' + U.fmt(rx.depth, 1) + ' m 已达/超过声源「' + src.name +
            '」在 ' + U.fmt(R / 1000, 1) + ' km 方位上的海底深度 ' + U.fmt(zBed, 1) +
            ' m（接收点不在水中），按贴底 ' + U.fmt(zc, 1) + ' m 计算');
          zr = zc;
        }
        const fan = P.buildRayFan(cfgS, bathyFn, typeFn, grids.rGrid);
        let arrivals = P.eigenrays(cfgS, fan, R, zr), channel = null;
        /* V6.5：绝对电平锚定到「该点的场强」，而不是逐条射线管宽度的抽签结果。
         * 本征声线的幅度 = √(cosφ₀·Δφ/Δn)·amp，Δn 是相邻声线在接收距离处的垂向间距：
         * 声线角分辨率不足时（贴底/贴面接收、焦散附近、只有一两条声线擦过），Δn 的
         * 相对误差就是幅度误差 —— 同一波导里位置差几米的两个源，一个抽到 Δn 很小
         * （幅度虚高）、一个抽到 Δn 很大（幅度虚低），接收级能差 10 dB 以上，
         * 这正是用户报告的「两个同型声源距离几乎相同、幅度却差很多」。
         * 现在把逐条到达的**总功率**归一到射线场在该点的局部平均强度 I(R,zr)
         * （与 fieldFromFan 同一公式，但按精确深度取值、不经网格取样），
         * 只保留各条到达的相对幅度关系与相位 —— 电平随位置连续变化，多途结构不变。 */
        let shadow = false, synthetic = false, Ipt = 0;
        if (cfgS.model === 'ray') {
          Ipt = P.rayIntensityAt(cfgS, fan, R, zr);
          if (arrivals.length) {
            let pAcc = 0; for (const a of arrivals) pAcc += a.amp * a.amp;
            if (Ipt > 0 && pAcc > 0) {
              /* 增益钳制 ±15 dB：点强度与到达功率出现更大的差距，说明射线管在
               * 该处已经失效（海底边界层——声线在海底成焦散、密集反射使 amp 衰减
               * 到 1e-6 量级；或声线角分辨率不足），此时以到达自身功率为准，
               * 不让一个不可靠的锚点把电平整体拉垮。 */
              let gDB = 10 * Math.log10(Ipt / pAcc);
              if (gDB > 15) gDB = 15; else if (gDB < -15) gDB = -15;
              const gN = Math.pow(10, gDB / 20);
              for (const a of arrivals) a.amp *= gN;
            }
          }
        }
        /* V6.5：一条本征声线都没有时，旧版一律把信道做成全零（时域波形是一条直线）：
         *   · 射线模型：声线管覆盖该点、却没有一条"正好"穿过（贴底基阵、贴身海面、
         *     焦散尖点附近都是这种情形）—— 波动意义上明显有能量。补一条虚抵达，
         *     时延取几何值 R/c̄，电平取 I(R,zr)，波形恢复且接收级正确。
         *   · nm/pe/ffp（混合信道）：模型在该点的 TL 明明有限（波动解没有真正的影区），
         *     零信道是把「射线几何找不到路径」错当成「没有声场」。同样补虚抵达，
         *     绝对功率由 channelFromHybrid 的模型 TL 标定。
         * 只有「射线模型 + 该点场强也为零」才是真影区：此时如实记 shadow，
         * 波形为零是模型内的真解，界面与日志会明确标注，不再让人以为软件坏了。 */
        if (!arrivals.length) {
          if (cfgS.model === 'ray' ? Ipt > 0 : true) {
            arrivals = [{
              tau: R / Math.max(1400, cAvg * 0.97), amp: cfgS.model === 'ray' ? Math.sqrt(Ipt) : 1,
              phase: 0, kind: 0, label: '虚抵达（无本征声线，按场强定标）',
              nB: 0, nS: 0, grazingDeg: 0, synthetic: true
            }];
            synthetic = true;
          } else {
            shadow = true;
          }
        }
        // 传播时延界：射线模型取本征声线实测；其他模型按几何估计 R/c̄
        let tau1 = R / cAvg, tauMax = R / cAvg;
        if (arrivals.length) {
          tau1 = Math.min(...arrivals.map(a => a.tau));
          tauMax = Math.max(...arrivals.map(a => a.tau));
        } else {
          tauMax = R / Math.max(1400, cAvg * 0.97);   // 略保守，保证不绕回
        }
        const nfft = U.nextPow2(Math.max(wLen, Math.ceil((tauMax + T) * fs)) + 1);
        /* V5.8/V6.5：发射指向性 D(az)。
         *   · 到达幅度上乘一次 → 阵列多通道（channelSignals 直接用 a.amp）与到达结构一致；
         *   · 混合信道内部会把 |H(f₀)| 重新归一到模型 TL，会把这一次增益"洗掉" ——
         *     旧版因此对 nm/pe/ffp 完全没有体现 D(az)（参数改了结果不变）。
         *     现在把 D 以 gainDB 传入，由内部计进锚定目标，两条路径物理一致。 */
        const dSrc = S.directivityDB(src, bear.az);
        if (dSrc !== 0) {
          const gDir = Math.pow(10, dSrc / 20);
          for (const a of arrivals) a.amp *= gDir;
        }
        if (cfgS.model === 'ray') {
          channel = SG.channelFromArrivals(arrivals, fs, nfft, ST.view.sigCoherent);
        } else {
          // V4.1：混合信道 —— 本征声线时延/相位 + 模型 TL 绝对功率 + 模型多频谱形。
          // 旧版多频复场直接做信道：k·r 相位按 Δf 采样混叠 → 到达时间全错（需求3根因）。
          // V6.5：把上面已算好的 arrivals / zr 传进去 —— 旧版在内部又追一次声线扇，
          // 既多花一倍时间，又可能与界面显示的到达结构不一致（两处网格/深度口径不同）。
          channel = SG.channelFromHybrid(cfgS, bathyFn, typeFn, grids, R, zr, fs, nfft,
            { arrivals: arrivals, coherent: ST.view.sigCoherent, gainDB: dSrc });
        }
        /* V6.6：给每条到达打上「属于哪个声源」的标记 —— 多途到达结构图按源过滤
         * （只看某个源的到达）与按源着色都要用；信道已经算完，加字段不影响数值。 */
        for (const a of arrivals) { a.src = src.name; a.si = si; }
        parts.push({ src, si, R, az: bear.az, arrivals, channel, tau1, tauMax, zr, shadow, synthetic,
          tlPoint: Ipt > 0 ? -10 * Math.log10(Ipt) : Infinity });      }
      // ---- 多源合成：总时延界 / 记录长度覆盖**所有源**的首发与发射窗 ----
      const tau1All = Math.min(...parts.map(p => p.tau1));
      const tauMaxAll = Math.max(...parts.map(p => p.tauMax));
      const margin = Math.max(0.05, Math.max.apply(null, parts.map(p => p.src.pulseWidth || 0.1)) * 2) + T * 0.05;
      let nOut = Math.ceil((tauMaxAll + T + margin) * fs);
      let truncated = false;
      if (nOut > NMAX) {
        // 截断保底：宁可舍弃晚到多途，也要完整覆盖「首发到达 + 发射窗」
        truncated = true; nOut = NMAX;
        const nNeed = Math.ceil((tau1All + T + margin) * fs);
        if (nNeed > NMAX) U.log('信号', '「' + rx.name + '」距离过远：记录样点上限（2²¹）仍无法覆盖首发到达（τ₁=' + U.fmt(tau1All, 2) + ' s，需 ' + U.fmt(nNeed / fs, 1) + ' s 记录）——请降低采样率或减小最大作用距离');
      }
      // 逐源合成（不加噪）→ 时域叠加；单源时与旧版（synthesize 内加噪）逐位一致
      /* V6.5：总波形缓冲区按**总记录长度 nOut** 开，不能拿第一个分源的信号长度定容。
       * 旧版 `out = Float64Array.from(sigP.signal)`：近源的 nfft 小（它的时延界短），
       * 于是总缓冲区被近源裁短，远源晚到的整段波形（往往还在近源记录之外）被
       * `i < out.length` 直接丢掉 —— 表现为"某个源在合成总波形里完全没出现"、
       * 分源曲线有而总曲线没有。缓冲区按 nOut 开、逐源按较短者相加即物理精确。 */
      const out = new Float64Array(nOut);
      let pRef = 1, nCut = 0;
      for (const p of parts) {
        const sigP = SG.synthesize(waves[p.si], p.channel, p.src, {
          fs, nOut, tau1: p.tau1, tauSpread: Math.max(0, p.tauMax - p.tau1),
          addNoise: false
        });
        pRef = sigP.pRef;
        p.sigP = sigP.signal;            // V6.2：逐源波形留档（分源谱 / 分源波形曲线用）
        const nn = Math.min(out.length, sigP.signal.length);
        for (let i = 0; i < nn; i++) out[i] += sigP.signal[i];
        if (sigP.signal.length < out.length) nCut++;
      }
      if (nCut) U.log('信号', '「' + rx.name + '」有 ' + nCut + ' 个声源的记录窗短于总记录（其自身传播时延界更短，窗外无内容，已按零延拓相加）');
      // 接收自噪声只加一次（公式与 SG.synthesize 内完全一致，种子沿用首源频率）
      if (ST.view.sigNoise) {
        const nl = rx.nl === undefined ? 62 : rx.nl;
        const sigma = 1e-6 * Math.pow(10, nl / 20);
        const rng = U.makeRNG(9871 + Math.round(src0.freq));
        for (let i = 0; i < out.length; i++) out[i] += sigma * U.gauss(rng) * 0.35;
      }
      /* V6.7：海洋环境噪声（Wenz/Knudsen 谱，接收点本地背景场，不经传播）。
       * 与接收自噪声（设备/平台 NL）相互独立地叠加：环境噪声由海况与航运
       * 密度决定谱形，可在「环境参数设置 → 海洋环境噪声」中选海况 / 编辑谱。
       * 种子含接收单元序号 —— 各接收单元噪声实现不同（同一环境噪声场的
       * 不同时空实现，单点统计特性一致）。 */
      const ambN = ST.env && ST.env.noise;
      let ambLvl = null;
      if (ambN && ambN.on && ambN.spec && ambN.spec.knots && ambN.spec.knots.length >= 2) {
        const w = E.ambientNoiseWave(ambN.spec, fs, out.length, 31337 + ri);
        for (let i = 0; i < out.length; i++) out[i] += w[i];
        ambLvl = E.noiseTotalLevel(ambN.spec);
        U.log('信号', '「' + rx.name + '」叠加海洋环境噪声：' + (ambN.custom ? '手动编辑谱' :
          '海况 ' + ambN.seaState + ' / ' + (E.noiseShippingLabel[ambN.shipping] || ambN.shipping)) +
          '，10 Hz~10 kHz 总噪声级 ' + U.fmt(ambLvl, 1) + ' dB re 1μPa');
      }
      // 有效窗：最早**有实际到达**的源首发 ~ 最晚发射窗结束（覆盖所有源）。
      // V6.1：无本征声线的源（影区，信道为零）其几何时延不应锚定窗起点 ——
      // 否则谱分析窗从静默段开始，后到源在频谱中被截掉。
      const anchorParts = parts.filter(p => p.arrivals.length);
      const tau1Sig = anchorParts.length ? Math.min(...anchorParts.map(p => p.tau1)) : tau1All;
      const i0 = Math.max(0, Math.floor(tau1Sig * fs) - 8);
      const i1 = Math.min(out.length, i0 + wLen + Math.ceil((tauMaxAll - tau1All) * fs) + 16);
      const sig = { signal: out, fs, T: out.length / fs, t0: 0, i0, i1, pRef, unit: 'Pa' };
      const an = SG.analyze(sig);
      /* V6.2：逐源频谱 —— 与总谱同一有效窗、同一口径（FFT 幅度谱 + 有效段 RMS 级）。
       * 多源时频谱图把各源的谱画成细线、合成总谱画成粗线：强弱源相差几十 dB 时，
       * 弱源谱线虽然被总谱掩盖，仍能在分源曲线上看清楚（用户反馈「频谱只体现一个源」）。 */
      let partAn = null;
      if (multi) {
        partAn = parts.map(p => {
          const sp = SG.quickSpectrum(p.sigP, fs, i0, i1);
          return { freq: sp.freq, magDB: sp.magDB, levelDB: sp.levelDB };
        });
      }
      let beam = null, btr = null, beamT0 = 0;
      if (rx.type === 'array' && parts.some(p => !p.synthetic && p.arrivals.length)) {
        const c = E.sspAt(parts[0].zr !== undefined ? parts[0].zr : rx.depth, ST.env);
        // 波束形成只处理「首发前 0.05 s ~ 记录尾」窗口（控计算量），时间轴仍为绝对时轴
        const wStart = Math.max(0, Math.floor((tau1All - 0.05) * fs));
        const wLenB = Math.min(nOut - wStart, 65536);
        // V6.1：多源阵列 —— 逐源生成阵元信号后叠加（声场线性，物理精确）。
        // 各源贡献按其声源级 SL 定相对权重（channelSignals 不含 SL 标定，
        // 单源显示靠功率谱归一化故无影响；多源必须显式加权，否则强弱源等权）。
        let multiCh = null;
        for (const p of parts) {
          if (!p.arrivals.length || p.synthetic) continue;
          // V3.0 方位约定：channelSignals 的 azRad 为**波达方向**（接收→声源）
          const azLook = G.radialBearing(rx.lon, rx.lat, p.src.lon, p.src.lat).az;
          const m = AR.channelSignals(rx, p.arrivals, waves[p.si], fs, c, azLook, {
            nfft: p.channel.nfft, recStart: wStart, recLen: wLenB
          });
          const scl = multi ? S.slToPa(p.src.sl) : 1;
          if (!multiCh) {
            multiCh = m;
            if (scl !== 1) for (const ch of multiCh.channels) for (let i = 0; i < ch.length; i++) ch[i] *= scl;
          } else {
            for (let mi = 0; mi < m.channels.length; mi++) {
              const a = multiCh.channels[mi], bch = m.channels[mi];
              for (let i = 0; i < a.length && i < bch.length; i++) a[i] += scl * bch[i];
            }
          }
        }
        if (multiCh) {
          beamT0 = multiCh.t0;
          beam = AR.beamform(multiCh, fs, c, { nAz: 120, returnBeams: true });
          btr = AR.bearingTimeRecord(multiCh, fs, c, { nAz: 90, segLen: Math.min(1024, Math.round(fs * 0.1)), t0: beamT0 });
        }
      }
      // 到达结构：多源拼接（drawArrivals 直接展示全部源的到达）；冲激响应 / 距离取最近源
      const near = parts.reduce((a, b) => (b.R < a.R ? b : a), parts[0]);
      // V6.5：逐源诊断标记 —— 影区（射线模型无本征声线）/ 虚抵达（波动模型补的锚点），
      // 供贡献表与曲线图例如实标注，不再让"一条直线"变成无解的悬案。
      const shadows = parts.filter(p => p.shadow).map(p => p.src.name);
      const synths = parts.filter(p => p.synthetic).map(p => p.src.name);
      ST.signalResults.push({
        name: rx.name, rxIdx: ri, sig, an, arrivals: multi ? [].concat(...parts.map(p => p.arrivals)) : parts[0].arrivals,
        channel: near.channel, beam, btr, beamT0,
        R: near.R, az: near.az, fs, T, Trec: sig.T, tau1: tau1All, tauMax: tauMaxAll, cAvg, truncated,
        nSrc: parts.length, srcNames: parts.map(p => p.src.name), shadows, synths,
        parts: multi ? parts.map((p, pi) => ({
          name: p.src.name, R: p.R, az: p.az, tau1: p.tau1, tauMax: p.tauMax,
          zr: p.zr, shadow: p.shadow, synthetic: p.synthetic, tlPoint: p.tlPoint,
          arrivals: p.arrivals, channel: p.channel, an: partAn ? partAn[pi] : null,
          sigP: p.sigP
        })) : undefined
      });
      if (truncated) U.log('信号', '「' + rx.name + '」距离较远：接收记录截断至 ' + U.fmt(nOut / fs, 1) + ' s（样点上限），晚于该时刻的多途未包含');
      if (shadows.length) {
        U.log('信号', '「' + rx.name + '」：' + shadows.join('、') + ' 在该接收点无本征声线（射线影区）' +
          (synths.length ? ' —— ' + synths.join('、') + ' 已按模型 TL 定标补入虚抵达，波形不再为零' : ' —— 射线模型下该源贡献为零（影区真解），可用 nm/pe/ffp 模型复核'));
      }
    }
    U.log('信号', '信号级合成完成：' + ST.signalResults.length + ' 路 × ' + srcs.length + ' 个启用声源'
      + (multi ? '（多源时域叠加，接收自噪声只加一次）' : '') + '，fs=' + fs + ' Hz，发射 T=' + T + ' s，记录含传播时延（t=0 与发射起步同步）');
    ST.view.zoomByMode = {};   // V4.0：新信号重置图形放大
    ST.resultStamp = paramStamp();   // V6.5：记录本批结果对应的参数指纹
    refreshStaleBadge();
    UI.refresh();
  }

  /* ------------------------------------------------------------- 探测评估 */
  /** V5.8：自动同步升级 —— 声呐方程各量与声源 / 接收参数全面联动：
   *  SL ← 主声源；NL/DT/Pfa ← 主接收站；DI ← 阵列几何自动估算，
   *  但接收面板人工设定的阵列增益 AG（>0）优先于自动 DI。 */
  function syncSonarAuto() {
    if (ST.sonar.auto === false) return;
    const src = ST.sources.find(s => s.enabled) || ST.sources[0];
    const rx = ST.receivers[0];
    ST.sonar.sl = src.sl;
    if (rx) {
      ST.sonar.nl = rx.nl;
      ST.sonar.dt = rx.dt;
      ST.sonar.pfa = rx.pfa;
      // AG 人工设定（>0）优先；否则阵列按几何自动估算 DI，单点接收机为 0
      if (rx.ag > 0) ST.sonar.di = rx.ag;
      else if (rx.type === 'array') ST.sonar.di = AR.directivityIndex(rx, ST.cfg.freq, E.sspAt(rx.depth, ST.env));
      else ST.sonar.di = 0;
    }
  }
  /** V5.8：有效检测阈 —— 虚警概率 Pfa 经 Albersheim 检测理论换算成
   *  检测阈修正量（Pfa=1e-4 基准 Δ=0，Pfa 收紧则 Δ>0），时宽带宽积
   *  取主声源带宽 × 信号记录时长。 */
  function effectiveDTNow() {
    const src = ST.sources.find(s => s.enabled) || ST.sources[0];
    const TW = Math.max(1, (src ? Math.max(1, src.bandwidth || 1) : 1) * (ST.view.sigT || 1));
    return SN.effectiveDT(ST.sonar.dt, ST.sonar.pfa, TW);
  }
  /* V7.1：任意点、任意深度的「被探测能力」SNR —— 以**声源为原点**。
   * 物理：把接收机放到该点，它收到该声源的 SNR = SL + D(az) − TL(源→点) − NL + DI（被动）。
   * 近源 TL 小 → SNR 高 → 可探测；远场 TL 增大 → 低于检测阈 → 盲区。
   * 与接收站摆在哪儿无关（V7.0 及以前按互易性以接收站为原点，得到的是绕接收站的圆环，语义相反）。
   * 数学口径唯一收敛在 SN.snrAtSource（底层），这里只负责挑声场条目与参数 —— 保证
   * 切面叠罩 / 2D 等值线 / 覆盖网格三处逐位一致。
   * @param e 声场条目（fieldEntries() 的一项），缺省取当前切面声源；
   *          多源时可传入别的条目做对比 / 逐源扫描。 */
  function covSNRAt(lon, lat, z, e) {
    const ent = e || covEntry();
    if (!ent || !ent.field) return NaN;
    return SN.snrAtSource(ent.field, ent.src, covParams(), lon, lat, z);
  }
  /** 兼容旧 API 名：snrAtPoint(lon,lat,z) = 当前声源在 (lon,lat,z) 处的被探测 SNR */
  function snrAtPoint(lon, lat, z) { return covSNRAt(lon, lat, z); }
  function computeCoverage() {
    if (!ST.field || !ST.region) { toast('请先运行仿真并选定海域'); return; }
    syncSonarAuto();
    const e = covEntry();
    if (!e) { toast('缺少声场结果，无法计算被探范围'); return; }
    const p = covParams();
    ST.coverage = SN.computeCoverage(e.field, e.src, p, ST.region);
    ST.classify = SN.classify(ST.coverage, effectiveDTNow());
    ST.sonarStats = SN.statistics(e.field, ST.coverage, ST.classify, p);
    U.log('评估', '声源「' + e.src.name + '」被探面积占比 ' + U.fmt(ST.sonarStats.coverage * 100, 1) +
      '%，最大探测距离 ' + U.fmt(ST.sonarStats.maxDetectRange / 1000, 1) + ' km');
    UI.refresh();
    // 被探范围开启（或旧 2D 覆盖模式）时三维 / 绘图联动重绘
    if (ST.view.plotMode === 'coverage' || ST.view.showCoverage) { redrawPlots(); redraw3D(); }
  }
  /* ------------------------------------------------------------- 代理同步 */
  function applySrcProxy() {
    const i = UI.getSel().srcIdx, s = ST.sources[i]; if (!s) return;
    const v = ST.view;
    s.lon = v.srcLon; s.lat = v.srcLat; s.depth = v.srcDepth;
    // V6.0：谱绑定的声源 SL 由噪声谱编辑器积分导出，此处不覆盖（面板上该栏已锁定只读）
    if (!s.spec) s.sl = v.srcSL;
    s.type = v.srcType; s.freq = v.srcFreq; s.bandwidth = v.srcBW;
    s.pulseWidth = v.srcPW; s.pri = v.srcPRI; s.wave = v.srcWave; s.lineLevel = v.srcLineLevel;
    s.directivity = v.srcDir; s.sectorDeg = v.srcSector; s.dirTiltDeg = v.srcDirTilt;
    s.heading = v.srcHeading;                      // V6.3：仅三维模型艏向显示用
    const ta = UI._lists.srcLines;
    if (ta && ta._dirty) {
      // V6.0：谱绑定声源的线谱由编辑器管理，textarea 不再回写
      if (!s.spec) s.lines = ta.value.split(/[,;\s]+/).filter(Boolean).map(Number).filter(isFinite);
      ta._dirty = false;
    }
    ST.cfg.srcDepth = v.srcDepth;
    // V5.8：主声源中心频率同步到全场计算频率 —— 旧版两处频率各自独立
    // （声源单元设置的 f0 只进信号波形、传播模型设置的 cfg.freq 只进 TL 场），
    // 用户改了声源频率重跑仿真 TL 场却不变（参数关联审计发现的 UI 层断链）。
    const primary = ST.sources.find(x => x.enabled) || ST.sources[0];
    if (primary === s && isFinite(v.srcFreq) && v.srcFreq > 0) ST.cfg.freq = v.srcFreq;
  }
  function applyRxProxy() {
    const i = UI.getSel().rxIdx, r = ST.receivers[i]; if (!r) return;
    const v = ST.view;
    r.lon = v.rxLon; r.lat = v.rxLat; r.depth = v.rxDepth;
    r.nElements = v.rxN; r.spacing = v.rxSpacing; r.heading = v.rxHeading; r.tilt = v.rxTilt;
    r.elementDirectivity = v.rxElDir; r.ag = v.rxAG;
    r.nl = v.rxNL; r.dt = v.rxDT; r.pfa = v.rxPfa;
    // V6.6：灵敏度只影响「声压 → 电压」的显示换算，不进入任何物理计算
    if (isFinite(v.rxSens)) r.sens = v.rxSens;
  }
  function loadSrcProxy() {
    const i = UI.getSel().srcIdx, s = ST.sources[i]; if (!s) return;
    Object.assign(ST.view, {
      srcLon: s.lon, srcLat: s.lat, srcDepth: s.depth,
      srcHeading: s.heading || 0, srcSL: s.sl, srcType: s.type,
      srcFreq: s.freq, srcBW: s.bandwidth, srcPW: s.pulseWidth, srcPRI: s.pri,
      srcWave: s.wave, srcLineLevel: s.lineLevel, srcDir: s.directivity,
      srcSector: s.sectorDeg, srcDirTilt: s.dirTiltDeg
    });
    if (UI._lists.srcLines) { UI._lists.srcLines.value = (s.lines || []).join(','); UI._lists.srcLines._dirty = false; }
    UI.refresh();
  }
  function loadRxProxy() {
    const i = UI.getSel().rxIdx, r = ST.receivers[i]; if (!r) return;
    Object.assign(ST.view, {
      rxLib: r.arrayKey, rxLon: r.lon, rxLat: r.lat, rxDepth: r.depth,
      rxN: r.nElements, rxSpacing: r.spacing, rxHeading: r.heading, rxTilt: r.tilt,
      rxElDir: r.elementDirectivity, rxAG: r.ag,
      rxNL: r.nl, rxDT: r.dt, rxPfa: r.pfa,
      // V6.6：接收灵敏度（声压→电压换算用；缺省 -200 dB re 1 V/μPa）
      rxSens: rxSensOf(r)
    });
    UI.refresh();
  }

  /* ------------------------------------------------------------- onChange */
  function onChange(key, v) {
    if (key === 'sample') { UI.refresh(); return; }
    if (key === 'selectSource') { lastSelKind = 'src'; loadSrcProxy(); setSelBoth(); return; }
    if (key === 'selectReceiver') { lastSelKind = 'rx'; loadRxProxy(); setSelBoth(); return; }
    if (key === 'cfg.resolution') { P.applyResolution(ST.cfg, v); UI.refresh(); return; }
    if (key === 'cfg.model') { UI.refresh(); return; }
    if (key === 'env.template') { A.applyProfile(); return; }
    if (key === 'env.month' || key === 'env.lat' || key === 'env.lon') {
      if (ST.env.template === 'climate') A.applyProfile(); else UI.refresh();
      if (key === 'env.month' && ST.env.autoWoa !== false) scheduleAutoWoa('月份改为 ' + v + ' 月');
      return;
    }
    if (key === 'env.autoWoa') {   // V5.0：勾选后立即补一次自动加载
      if (v && ST.env.autoWoa !== false) scheduleAutoWoa('开启自动加载');
      else UI.refresh();
      return;
    }
    if (key === 'sonar.dt') {
      // V7.4：DT 只改变分区阈值（SNR 场不变）—— 重分类 + 重绘即可，无需重算声呐方程；
      // 板块③浮层滑条与评估面板滑条是同一个状态，这里同步浮层显示
      if (ST.coverage) {
        ST.classify = SN.classify(ST.coverage, effectiveDTNow());   // V5.8：Pfa 修正后的有效检测阈
        ST.sonarStats = SN.statistics(ST.field, ST.coverage, ST.classify, ST.sonar);
      }
      UI.refresh();
      if (ST.field) { redrawPlots(); redraw3D(); updateLegend(); }
      refreshCovPanel();
      return;
    }
    // V7.1：声呐方程各项（SL/NL/DI/TS/目标深度/TL 修正/模式）改变 → 被探范围必须整片重算
    //（旧版只改 DT 时会重分类，其余各项改了却留着上一次的 SNR 网格 —— 结果看起来"改了没反应"）
    if (/^sonar\.(sl|nl|di|ts|targetDepth|tlOverride|mode)$/.test(key)) {
      if (ST.view.showCoverage && ST.field) computeCoverage();
      else if (ST.coverage) {
        ST.classify = SN.classify(ST.coverage, effectiveDTNow());
        ST.sonarStats = SN.statistics(ST.field, ST.coverage, ST.classify, ST.sonar);
        UI.refresh(); redrawPlots();
      }
      return;
    }
    if (/^view\.src/.test(key) && key !== 'view.srcLib') {
      // V5.8：声源类型 / 指向性图切换后立即重算参数选项显隐
      if (key === 'view.srcType' || key === 'view.srcDir') UI.refresh();
      applySrcProxy(); markers3D(); redrawMap(); return;
    }
    if (/^view\.rx/.test(key) && key !== 'view.rxLib') {
      applyRxProxy(); markers3D(); redrawMap();
      // V6.6：灵敏度只影响「声压 → 电压」的显示换算 —— 波形页正开着电压视图时即时重绘
      if (key === 'view.rxSens' && ST.view.plotMode === 'wave') redrawPlots();
      return;
    }
    if (/^view\.(lon|lat)/.test(key)) { updateSelectionFromInputs(); redrawMap(); return; }
    if (key === 'view.selectMode') { setMapTool(v); return; }
    if (/^view\.(zMin|zMax|cmap|slice|show|volume)/.test(key)) {
      if (key === 'view.cmap') {   // V2.3：左栏色标与主图色系选择器保持同步
        const sel = document.getElementById('sel-slice-cmap');
        if (sel && sel.value !== ST.view.cmap) sel.value = ST.view.cmap;
      }
      redrawPlots(); redraw3D(); return;
    }
    if (key === 'cfg.freq' || key === 'cfg.maxRange' || key === 'cfg.zMax') {
      // V5.8：全场计算频率 ↔ 主声源中心频率双向同步（applySrcProxy 反向同源）。
      // 只同步数据，不回写面板输入框（避免打字过程被覆盖；UI.refresh 只同步失焦值）。
      if (key === 'cfg.freq') {
        const primary = ST.sources.find(x => x.enabled) || ST.sources[0];
        if (primary && isFinite(v) && v > 0) { primary.freq = v; ST.view.srcFreq = v; }
      }
      UI.refresh(); return;
    }
    UI.refresh();
  }

  /* ------------------------------------------------------------- 动作集合 */
  const A = UI.A = {};

  A.onChange = onChange;
  A.setMapTool = setMapTool;   // V3.1：地图模式切换（冒烟 / 场景脚本可用）

  /* --- 海域 --- */
  A.loadSample = function () {
    const key = ST.regionSampleKey || G.listSamples()[0].id;
    // V3.1：fine 层 15″ 数据按海区分组懒加载，首次访问先载对应分卷再继续
    if (!G.sampleReady(key)) {
      toast('正在加载离线水深数据（' + key + '）…');
      G.ensureSample(key, (ok, msg) => { if (ok) A.loadSample(); else toast(msg || '离线数据加载失败'); });
      return;
    }
    const raw = (G.samples().regions || {})[key];
    if (!raw) { toast('内置样本不存在'); return; }
    // 全覆盖分卷（亚太带 / 全球基线）不做整卷解码：按当前圈选范围窗口重载
    let sm;
    if (raw.list === false) {
      const bb = (ST.selection && ST.selection.rect) ? ST.selection.rect
        : [ST.view.lonMin, ST.view.latMin, ST.view.lonMax, ST.view.latMax];
      sm = G.getSample(key, { lonMin: bb[0], latMin: bb[1], lonMax: bb[2], latMax: bb[3] });
      if (!sm) { toast('分卷解码失败'); return; }
      ST.selection = { type: 'rect', rect: [sm.lonMin, sm.latMin, sm.lonMax, sm.latMax] };
    } else {
      sm = G.getSample(key);
      if (!sm) { toast('内置样本不存在'); return; }
      ST.selection = { type: 'rect', rect: [sm.lonMin, sm.latMin, sm.lonMax, sm.latMax] };
    }
    Object.assign(ST.view, { lonMin: sm.lonMin, lonMax: sm.lonMax, latMin: sm.latMin, latMax: sm.latMax });
    ST.region = G.clipRegion(key, { lonMin: sm.lonMin, lonMax: sm.lonMax, latMin: sm.latMin, latMax: sm.latMax }, ST.view.gridN);
    ST.env.bottomDepth = Math.max(50, ST.region.stats ? ST.region.stats.maxDepth : 1000);
    ST.cfg.zMax = U.clamp(Math.ceil(ST.env.bottomDepth / 100) * 100, 100, 11000);
    // 计算距离覆盖整个区域，保证切面到达边界时仍有声场
    const kxc = 111320 * Math.cos(U.deg2rad((sm.latMin + sm.latMax) / 2));
    const diagc = Math.hypot((sm.lonMax - sm.lonMin) * kxc, (sm.latMax - sm.latMin) * 110540);
    ST.cfg.maxRange = Math.max(20000, Math.min(400000, Math.ceil(diagc / 5000) * 5000));
    lastRegionRef = null; lastCoreRef = null;
    resetMultiBase();
    ST.view.sliceOff = 0;
    // V5.7：载入内置海域后按「声源 → 西 1/3、接收 → 东 1/3」统一布放
    // （此前误用 clampMarkersToRegion 只做越界收回，旧点位被挤到左下角同一点）
    placeUnitsInRegion();
    U.log('地形', '载入内置海域：' + sm.name + '（真实水深 ' +
      U.fmt(ST.region.stats.minDepth, 0) + '~' + U.fmt(ST.region.stats.maxDepth, 0) + ' m）');
    autoEnvForRegion('载入内置海域：' + sm.name);   // V5.0：环境参数随海域自动调整
    UI.refresh(); redrawMap(); redraw3D();
    fitMapToRegion();
    toast('已载入真实 GEBCO 海域：' + sm.name);
  };
  A.clipRegion = function () {
    let bbox = { lonMin: ST.view.lonMin, lonMax: ST.view.lonMax, latMin: ST.view.latMin, latMax: ST.view.latMax };
    if (ST.selection.rect) bbox = { lonMin: ST.selection.rect[0], latMin: ST.selection.rect[1], lonMax: ST.selection.rect[2], latMax: ST.selection.rect[3] };
    if (bbox.lonMax <= bbox.lonMin || bbox.latMax <= bbox.latMin) { toast('圈选范围无效'); return; }
    // V2.0：三层离线库 —— 亚太分卷 / 全球基线按需懒加载（含「已可用粗层但可升级更精细层」的情形），完成后重试确认
    const plan = G.coveragePlan(bbox);
    if (plan.length) {
      const btn = document.getElementById('btn-confirm-region');
      if (btn) { btn.disabled = true; }
      toast('正在加载离线地形数据（' + plan.length + ' 个分卷）…');
      G.ensureBathy(bbox, (ok, msg) => {
        if (btn) { btn.disabled = false; }
        if (ok) { A.clipRegion(); }
        else { toast(msg || '离线数据加载失败'); }
      });
      return;
    }
    const key = G.findCoveringSample(bbox);
    if (!key) {
      const near = G.nearestSamples(bbox, 4);
      UI.modal('水深数据覆盖', '<h2>该范围不在离线水深数据库内</h2>' +
        '<p>圈选范围 ' + bbox.lonMin.toFixed(3) + '~' + bbox.lonMax.toFixed(3) + '°E / ' +
        bbox.latMin.toFixed(3) + '~' + bbox.latMax.toFixed(3) + '°N 没有可用的 GEBCO 网格。' +
        '系统不会为缺失区域生成虚构地形。</p>' +
        '<h3>相邻的可用海域</h3><ul>' +
        near.map(n => '<li><b>' + n.name + '</b>（' + n.id + '）</li>').join('') + '</ul>' +
        '<p>可在左侧「内置离线海域」中选用上述海域，或导入自备的 GEBCO .asc / CSV 网格。</p>', '');
      return;
    }
    ST.region = G.clipRegion(key, bbox, ST.view.gridN);
    ST.regionSampleKey = key;
    ST.env.bottomDepth = Math.max(50, ST.region.stats ? ST.region.stats.maxDepth : 1000);
    ST.cfg.zMax = U.clamp(Math.ceil(ST.env.bottomDepth / 100) * 100, 100, 11000);
    // V4.0：新区域的基准计算距离 = 区域对角线（保证切面能贯穿全区；单次 run 时
    // autoRangeFor 仍会按声源实际位置再校正），避免沿用上一区域的 maxRange。
    const kxN = 111320 * Math.cos(U.deg2rad((bbox.latMin + bbox.latMax) / 2));
    const diagN = Math.hypot((bbox.lonMax - bbox.lonMin) * kxN, (bbox.latMax - bbox.latMin) * 110540);
    ST.cfg.maxRange = Math.max(20000, Math.min(400000, Math.ceil(diagN / 5000) * 5000));
    lastRegionRef = null; lastCoreRef = null;
    resetMultiBase();
    ST.view.sliceOff = 0;                    // 换区后切面回撤到过声源
    // V4.0：声源 → 西 1/3、接收 → 东 1/3 重新布放（不再把旧点位挤到角点）
    placeUnitsInRegion();
    autoEnvForRegion('确认新仿真区域');       // V5.0：时空参数随区域同步 + 自动加载 WOA23
    U.log('地形', '裁剪真实 GEBCO 网格：' + ST.region.name + '，网格 ' + ST.region.nx + '×' + ST.region.ny);
    UI.refresh(); redraw3D(); refreshSliceCtrl();
    fitMapToRegion();
    setMapTool('hand', true);   // V3.1：确认区域后自动回到手掌漫游
    // V1.5：区域确认后自动进入板块②（三维地形布放），符合「选海域 → 布放 → 看切面」的工作流
    setStagePane('terrain');
    toast('仿真区域已确认：' + ST.region.name + ' —— 已切到三维地形板块，可拖动声源 / 接收阵布放');
  };
  A.fitMapRegion = function () { fitMapToRegion(); toast('地图已定位到当前仿真区域'); };
  A.exportGrid = function () {
    if (!ST.region) { toast('请先载入区域'); return; }
    U.download('GEBCO地形网格_' + ST.regionSampleKey + '.csv', G.exportGridCSV(ST.region), 'text/csv');
    U.log('导出', '地形网格 CSV');
  };
  A.importGebco = function () {
    UI.fileInput('.asc,.txt,.csv', (txt, name) => {
      try {
        const reg = G.importExternal(txt, name);
        ST.region = reg; ST.regionSampleKey = null; lastRegionRef = null; lastCoreRef = null;
        ST.view.mapBBox = [reg.lonMin, reg.latMin, reg.lonMax, reg.latMax];
        resetMultiBase();
        ST.view.sliceOff = 0;
        placeUnitsInRegion();   // V5.7：导入外部地形后同样按西/东 1/3 统一布放（与载入样本一致）
        ST.env.bottomDepth = 1000;
        autoEnvForRegion('导入外部地形：' + name);      // V5.0：按导入范围中心同步环境
        U.log('地形', '导入外部真实 GEBCO 网格：' + name);
        UI.refresh(); redrawMap(); redraw3D();
        toast('已导入真实地形：' + name);
      } catch (e) { UI.modal('导入失败', '<p>' + e.message + '</p>', ''); }
    });
  };
  A.onlineRequest = function () {
    const bbox = { lonMin: ST.view.lonMin, lonMax: ST.view.lonMax, latMin: ST.view.latMin, latMax: ST.view.latMax };
    const body = G.onlineSubsetBody(bbox);
    const py = `# GEBCO_2026 官方子集下载脚本（联网环境运行）
import json, urllib.request, time, zipfile
body = ${JSON.stringify(JSON.parse(body))}
req = urllib.request.Request("https://download.gebco.net/api/queue",
    data=json.dumps(body).encode(), headers={"Content-Type":"application/json"})
bid = json.load(urllib.request.urlopen(req))["basketId"]
for _ in range(120):
    st = json.load(urllib.request.urlopen("https://download.gebco.net/api/queue/status/"+bid))
    if st["status"]=="finished": break
    time.sleep(5)
urllib.request.urlretrieve("https://download.gebco.net/api/queue/download/"+bid, "gebco.zip")
print("downloaded", bid)`;
    UI.modal('联网获取 GEBCO 真实水深', '<h2>GEBCO 官方子集服务</h2>' +
      '<p>浏览器在 <code>file://</code> 下受 CORS 限制，不能直接在页面内完成异步队列下载。' +
      '请在联网环境运行以下脚本，得到 <code>gebco.zip</code> 后解压出 <code>.asc</code>，' +
      '再用左侧「导入 GEBCO 网格文件」载入。</p>' +
      '<h3>请求体</h3><pre>' + body + '</pre><h3>Python 下载脚本</h3><pre>' + py + '</pre>' +
      '<p class="mini">数据源：GEBCO_2026 Global Bathymetry (15″), Bathymetry layer, ' +
      'https://download.gebco.net/ 。系统在任何情况下都不会为缺失区域生成虚构地形。</p>', '');
  };

  /* --- 环境 --- */
  /** V3.0：按当前区域中心与月份加载 WOA23 真实气候态水文剖面 */
  /**
   * V5.0：WOA23 剖面加载（quiet=true 为自动模式：不弹成功 toast，位置无数据时静默回退典型气候态）
   * 自动模式的触发：换区确认 / 载入内置海域 / 导入地形 / 修改月份或纬度。
   */
  let autoWoaTimer = null;
  function loadWoa(quiet, why) {
    const env = ST.env;
    const lon = ST.region ? (ST.region.lonMin + ST.region.lonMax) / 2 : env.lon;
    const lat = ST.region ? (ST.region.latMin + ST.region.latMax) / 2 : env.lat;
    const month = U.clamp(Math.round(env.month || 7), 1, 12);
    if (!quiet) toast('正在加载 WOA23 ' + month + ' 月气候态（' + lat.toFixed(2) + '°N, ' + lon.toFixed(2) + '°E）…');
    E.woaProfile(lon, lat, month, (p, err) => {
      if (!p) {
        if (quiet) {   // 自动模式：内陆/冰盖位置无 WOA 数据，保留典型气候态并提示
          U.log('环境', 'WOA23 自动加载跳过（' + (err || '无数据') + '），沿用典型气候态模板');
          if (UI._lists.woaInfo) {
            UI._lists.woaInfo.innerHTML = '⚠ 该海域中心无 WOA23 有效格点（内陆/冰盖/浅于首层），已沿用 ' +
              ST.env.month + ' 月典型气候态剖面 —— 可手动点下方按钮换点或导入实测 CTD';
          }
          return;
        }
        toast(err || 'WOA23 加载失败'); U.log('环境', 'WOA23 加载失败：' + (err || '')); return;
      }
      env.ssp = p.ssp; env.T = p.T; env.S = p.S; env.rho = p.rho; env.z = p.z;
      env.profileOrigin = 'woa23'; env.template = 'woa23';
      env.lat = lat; env.lon = lon; env.month = month;
      if (UI._lists.sspEditor) { UI._lists.sspEditor.value = env.ssp.map(q => q.z.toFixed(1) + ',' + q.c.toFixed(2)).join('\n'); UI._lists.sspEditor._dirty = false; }
      if (UI._lists.woaInfo) {
        const w = UI._lists.woaInfo;
        w.innerHTML = '✓ WOA23 ' + month + ' 月 · ' + lat.toFixed(2) + '°N, ' + lon.toFixed(2) + '°E · ' +
          p.meta.layers + ' 层（至 ' + p.meta.depthMax.toFixed(0) + ' m）· 表层 T ' +
          p.T[0].toFixed(1) + '°C / S ' + p.S[0].toFixed(2) + ' · 声速 ' + p.ssp[0].c.toFixed(1) + '~' +
          p.ssp[p.ssp.length - 1].c.toFixed(1) + ' m/s';
      }
      U.log('环境', '已加载 WOA23 真实气候态：' + month + ' 月 @ ' + lat.toFixed(2) + '°N ' + lon.toFixed(2) + '°E，' +
        p.meta.layers + ' 层（至 ' + p.meta.depthMax.toFixed(0) + ' m），表层 T=' + p.T[0].toFixed(1) + '°C S=' + p.S[0].toFixed(2));
      UI.refresh(); redrawPlots();
      if (!quiet) toast('已加载 WOA23 真实气候态剖面（' + p.meta.layers + ' 层）');
      else if (why) U.log('环境', '自动同步 WOA23：' + why + ' → ' + month + ' 月 @ ' + lat.toFixed(2) + '°N ' + lon.toFixed(2) + '°E');
    });
  }
  A.loadWoa = function () { loadWoa(false); };

  /** V5.0：换区/参数变化时同步时空参数并按位置+月份自动加载 WOA23（防抖 260ms） */
  function autoEnvForRegion(why) {
    if (!ST.region || !ST.env) return;
    const lonC = (ST.region.lonMin + ST.region.lonMax) / 2;
    const latC = (ST.region.latMin + ST.region.latMax) / 2;
    ST.env.lat = +latC.toFixed(2);
    ST.env.lon = +U.clamp(((lonC + 540) % 360) - 180, -180, 180).toFixed(2);
    ST.env.month = U.clamp(Math.round(ST.env.month || 7), 1, 12);
    ST.env.bottomDepth = Math.max(50, ST.region.stats ? ST.region.stats.maxDepth : (ST.env.bottomDepth || 1000));
    // 先用「新纬度 + 月份」刷新典型气候态（WOA 到位前剖面也合理，且保证与位置自洽）
    if (ST.env.template === 'climate') {
      E.applyTemplate(ST.env, 'climate', { zMax: ST.cfg.zMax, nz: 121, month: ST.env.month, lat: ST.env.lat });
    }
    if (ST.env.autoWoa === false) { UI.refresh(); redrawPlots(); return; }
    scheduleAutoWoa(why);
  }
  function scheduleAutoWoa(why) {
    if (!ST.env || ST.env.autoWoa === false) return;
    clearTimeout(autoWoaTimer);
    autoWoaTimer = setTimeout(() => loadWoa(true, why), 260);
  }
  A.applyProfile = function () {
    const opts = { zMax: ST.cfg.zMax, nz: 121, month: ST.env.month, lat: ST.env.lat };
    E.applyTemplate(ST.env, ST.env.template, opts);
    ST.env.month = U.clamp(ST.env.month, 1, 12);
    U.log('环境', '应用剖面模板：' + (E.templates[ST.env.template] || {}).name + '，月份 ' + ST.env.month);
    if (UI._lists.sspEditor) { UI._lists.sspEditor.value = ST.env.ssp.map(p => p.z.toFixed(1) + ',' + p.c.toFixed(2)).join('\n'); UI._lists.sspEditor._dirty = false; }
    UI.refresh(); redrawPlots();
    toast('已生成典型剖面（非实测，可编辑/导入 CTD 替换）');
  };
  A.applyManualSSP = function () {
    const ta = UI._lists.sspEditor; if (!ta) return;
    try {
      const p = E.importProfileCSV(ta.value, true);
      ST.env.ssp = p.ssp; ST.env.T = p.T; ST.env.S = p.S; ST.env.rho = p.rho; ST.env.z = p.z;
      ST.env.profileOrigin = 'manual-edit'; ST.env.template = 'manual';
      ta._dirty = false;
      U.log('环境', '手动编辑 SSP：' + p.ssp.length + ' 个深度点');
      UI.refresh(); redrawPlots(); toast('SSP 已更新（' + p.ssp.length + ' 点）');
    } catch (e) { toast('SSP 解析失败：' + e.message); }
  };
  A.importProfile = function () {
    UI.fileInput('.csv,.txt', (txt, name) => {
      try {
        const first = txt.split(/\r?\n/).find(l => l.trim() && !/^\s*[#/]/.test(l)) || '';
        const hasC = first.split(/[,;\t]/).length === 2;
        const p = E.importProfileCSV(txt, hasC);
        ST.env.ssp = p.ssp; ST.env.T = p.T; ST.env.S = p.S; ST.env.rho = p.rho; ST.env.z = p.z;
        ST.env.profileOrigin = 'measured-import'; ST.env.template = 'measured';
        U.log('环境', '导入实测剖面：' + name + '（' + p.ssp.length + ' 点）');
        UI.refresh(); redrawPlots(); toast('已导入实测剖面');
      } catch (e) { UI.modal('导入失败', '<p>' + e.message + '</p>', ''); }
    });
  };
  A.exportEnv = function () { U.download('环境方案_' + Date.now() + '.json', E.exportJSON(ST.env), 'application/json'); U.log('导出', '环境配置文件'); };
  A.showProfile = function () { setPlotMode('profile'); };
  A.addZone = function () {
    const n = ST.env.bottomZones.length;
    ST.env.bottomZones.push({ u0: 0.1 * n, u1: 0.1 * n + 0.4, v0: 0.1 * n, v1: 0.1 * n + 0.4, type: ['silt', 'sand', 'rock', 'coral', 'clay', 'sandstone'][n % 6] });
    U.log('环境', '新增底质分区 ' + (n + 1));
    UI.refresh();
  };
  A.delZone = function () { ST.env.bottomZones.pop(); UI.refresh(); };

  /* --- 声源 --- */
  /** V6.2：新单元的默认布放点 —— 围绕区域中心按黄金角散开，
   *  避免多个声源 / 接收单元叠在同一点（叠加后看不出是多源合成，是用户长期反馈
   *  「多声源没生效」的直观原因之一）。仍可随后在三维场景中拖动。 */
  function freeSpot(n, fallback) {
    if (!ST.region) return fallback;
    const r = ST.region;
    const lon0 = (r.lonMin + r.lonMax) / 2, lat0 = (r.latMin + r.latMax) / 2;
    const kx = 111320 * Math.cos(U.deg2rad(lat0));
    const diag = Math.hypot((r.lonMax - r.lonMin) * kx, (r.latMax - r.latMin) * 110540);
    const rr = Math.min(diag * 0.22, 40000);
    const ang = (n * 137.5) * Math.PI / 180;
    const p = G.polarToLonLat(lon0, lat0, ang, rr * (n ? 1 : 0));
    return clampLL(p.lon, p.lat);
  }
  /** V6.2：按当前底质深度给一个合理的水中深度（留 25% 底距，不超过 200 m） */
  function spotDepth(lon, lat) {
    const bed = ST.region ? G.depthAt(ST.region, lon, lat) : NaN;
    const lim = (isFinite(bed) && bed > 10) ? bed * 0.75 : 500;
    return +Math.max(5, Math.min(200, ST.cfg.zMax * 0.35, lim)).toFixed(1);
  }
  /** V6.0：从声源库下拉直添（V6.2：自动编号 + 分散布放） */
  A.addSourceLib = function (libKey) {
    const lib = libKey || 'diesel_sub';
    const p = freeSpot(ST.sources.length, { lon: 114, lat: 15 });
    const s = S.create(lib, { lon: +p.lon.toFixed(4), lat: +p.lat.toFixed(4), depth: spotDepth(p.lon, p.lat) });
    ST.sources.push(s);
    S.renumber(ST.sources);                       // 同类型自动编号（潜艇1 / 潜艇2 …）
    UI.getSel().srcIdx = ST.sources.length - 1;
    U.log('声源', '添加声源：' + s.name + '（' + s.lon.toFixed(3) + '°E, ' + s.lat.toFixed(3) + '°N, ' + s.depth + ' m）');
    loadSrcProxy(); markers3D(); redrawMap();
    toast('已添加「' + s.name + '」，点击列表行可编辑其参数；多个声源在接收端时域叠加');
  };
  /** V6.0：兼容旧调用（保留 A.addSource 入口） */
  A.addSource = function () { A.addSourceLib('diesel_sub'); };
  /** V6.0：启用 / 停用声源（停用的声源不进入仿真） */
  A.toggleSource = function (i) {
    const s = ST.sources[i]; if (!s) return;
    s.enabled = !s.enabled;
    U.log('声源', (s.enabled ? '启用' : '停用') + '声源「' + s.name + '」');
    UI.refresh(); markers3D(); redrawMap();
  };
  /** V3.1：删除任意声源（允许删到 0 个；idx 缺省 = 当前选中）。V6.0：删空后取消选中（srcIdx=-1）
   *  V6.2：删除后同类型重新编号（潜艇1/潜艇2 → 只剩一个时恢复原名） */
  A.delSource = function (idx) {
    const i = (idx === undefined || idx === null) ? UI.getSel().srcIdx : idx;
    if (!ST.sources[i]) { toast('没有可删除的声源'); return; }
    const name = ST.sources[i].name;
    ST.sources.splice(i, 1);
    S.renumber(ST.sources);
    if (!ST.sources.length) UI.getSel().srcIdx = -1;      // V6.0：列表清空 → 参数表收起
    else UI.getSel().srcIdx = Math.max(0, Math.min(i, ST.sources.length - 1));
    lastPicked = null;
    loadSrcProxy(); UI.refresh(); markers3D(); redrawMap();
    U.log('声源', '删除声源「' + name + '」（剩余 ' + ST.sources.length + ' 个）');
    toast('已删除声源「' + name + '」');
  };
  /** V6.0：噪声谱编辑器 —— 连续谱声源的谱形 / 线谱 / 总声源级交互编辑 */
  A.editSpec = function () {
    const i = UI.getSel().srcIdx, s = ST.sources[i];
    if (!s) { toast('请先在声源列表中选中一个声源'); return; }
    if (s.type !== 'noise') { toast('噪声谱编辑器仅用于连续噪声源（脉冲源请直接编辑中心频率 / 带宽）'); return; }
    if (!OAS.SpecEditor) { toast('谱编辑器模块未加载'); return; }
    OAS.SpecEditor.open(s, (spec, sl) => {
      s.spec = spec;
      s.sl = sl;                                  // SL 由谱积分导出（面板该栏锁定只读）
      s.lines = spec.lines.filter(l => l.on !== false).map(l => l.f);   // 同步旧字段（CSV 导出等）
      ST.view.srcSL = sl;
      const primary = ST.sources.find(x => x.enabled) || ST.sources[0];
      if (primary === s && ST.sonar.auto !== false) ST.sonar.sl = sl;
      U.log('声源', '「' + s.name + '」噪声谱已应用：总声源级 ' + U.fmt(sl, 1) + ' dB · 线谱 ' +
        s.lines.length + ' 条 · 连续谱节点 ' + spec.knots.length + ' 个（发射波形按谱成形）');
      UI.refresh(); redrawMap();
      toast('噪声谱已应用，总声源级 SL = ' + U.fmt(sl, 1) + ' dB');
    });
  };
  /** V6.7：海洋环境噪声谱编辑器 —— Wenz/Knudsen 海况谱的交互编辑
   * （同一编辑器组件的 ambient 模式：连续谱逐段调节 / 线谱 / 总噪声级实时积分） */
  A.editEnvNoise = function () {
    if (!OAS.SpecEditor) { toast('谱编辑器模块未加载'); return; }
    const n = ST.env.noise || (ST.env.noise = E.defaultNoise());
    if (!n.spec || !n.spec.knots || n.spec.knots.length < 2) n.spec = E.noisePresetSpec(n.seaState, n.shipping);
    OAS.SpecEditor.open(
      { name: (n.custom ? '手动编辑谱' : '海况 ' + n.seaState) + ' · ' + (E.noiseShippingLabel[n.shipping] || n.shipping), spec: n.spec },
      (spec) => {
        n.spec = spec;
        n.custom = true;                        // 手动编辑后与海况档脱钩（重选海况会覆盖）
        const lvl = E.noiseTotalLevel(spec);
        U.log('环境', '海洋环境噪声谱已更新：总噪声级 ' + U.fmt(lvl, 1) + ' dB re 1μPa · 连续谱节点 ' +
          spec.knots.length + ' 个' + ((spec.lines || []).length ? ' · 线谱 ' + spec.lines.length + ' 条' : '') +
          (n.on ? '（已开启叠加，重算信号生效）' : '（未开启叠加）'));
        UI.refresh();
        toast('环境噪声谱已应用：NL = ' + U.fmt(lvl, 1) + ' dB re 1μPa');
      },
      { ambient: true, presetSpec: () => E.noisePresetSpec(n.seaState, n.shipping) });
  };

  /* V6.2 删除：复制此声源 / 应用参数修改 / 批量导入 CSV / 导出 CSV / 加载潜艇辐射噪声模板
   * （参数一改即写入模型；连续谱声源用「噪声谱编辑器」，不再需要 CSV 与模板中转）。 */

  /* --- 接收 --- */
  /** V6.2：从接收单元库下拉直添（与声源面板同一套交互；自动编号 + 分散布放） */
  A.addReceiverLib = function (key) {
    const lib = key || 'point';
    const p = freeSpot(ST.receivers.length + 1, { lon: 115, lat: 15 });
    const r = AR.create(lib, { lon: +p.lon.toFixed(4), lat: +p.lat.toFixed(4), depth: spotDepth(p.lon, p.lat) });
    ST.receivers.push(r);
    AR.renumber(ST.receivers);
    UI.getSel().rxIdx = ST.receivers.length - 1;
    ST.view.rxLib = lib;
    U.log('接收', '添加接收单元：' + r.name + '（' + r.lon.toFixed(3) + '°E, ' + r.lat.toFixed(3) + '°N, ' + r.depth + ' m）');
    loadRxProxy(); markers3D(); redrawMap();
    toast('已添加「' + r.name + '」，点击列表行可编辑其参数');
  };
  /** V3.1：删除任意接收单元（允许删到 0 个；idx 缺省 = 当前选中）
   *  V6.2：删除后同类型重新编号；删空后取消选中 */
  A.delReceiver = function (idx) {
    const i = (idx === undefined || idx === null) ? UI.getSel().rxIdx : idx;
    if (!ST.receivers[i]) { toast('没有可删除的接收单元'); return; }
    const name = ST.receivers[i].name;
    ST.receivers.splice(i, 1);
    AR.renumber(ST.receivers);
    if (!ST.receivers.length) UI.getSel().rxIdx = -1;
    else UI.getSel().rxIdx = Math.max(0, Math.min(i, ST.receivers.length - 1));
    if (ST.view.sigRx >= ST.receivers.length) ST.view.sigRx = Math.max(0, ST.receivers.length - 1);
    lastPicked = null;
    loadRxProxy(); UI.refresh(); markers3D(); redrawMap();
    U.log('接收', '删除接收单元「' + name + '」（剩余 ' + ST.receivers.length + ' 个）');
    toast('已删除接收单元「' + name + '」');
  };
  /* V6.2 删除：批量导入 CSV / 导出 CSV / 应用参数修改 / 计算 CBF 方位谱
   * （CBF 方位谱入口统一在「信号处理设置 · 分析工具箱 · 方位谱 / 历程」）。 */

  /* --- 计算 --- */
  A.run = run;
  A.stop = function () { if (calcHandle) calcHandle.cancel(); setStatus('终止中', true); };
  A.synthSignal = function () { if (!ST.field) { toast('请先运行场级计算'); return; } runSignal(); setPlotMode('wave'); toast('接收信号已合成（真实多途卷积）'); };
  A.selfCheck = function () {
    const res = SC.run();
    UI.modal('物理功能自检', SC.html(res), '');
    U.log('自检', res.filter(r => r.pass).length + '/' + res.length + ' 项通过');
    const el = UI._lists.selfCheck; if (el) el.textContent = '最近自检：' + res.filter(r => r.pass).length + '/' + res.length + ' 项通过';
  };
  A.selfCheckDoc = function () {
    UI.modal('功能自检说明', '<h2>自检项目与理论依据</h2>' +
      '<p>自检直接调用传播内核与环境模块，不依赖界面渲染，覆盖：</p>' +
      '<ol><li>等声速自由场柱面扩展 TL ≈ 10log₁₀(r)</li>' +
      '<li>SSP 梯度驱动声线弯曲方向（负梯度向下、正梯度向上）</li>' +
      '<li>Thorp 吸收公式解析值与频率单调性</li>' +
      '<li>海底反射损失随掠射角变化与全内反射临界角</li>' +
      '<li>被动声呐方程 SL−TL−NL+DI ≥ DT 的单调性</li>' +
      '<li>Munk 深海声道对声线的束缚（会聚区物理基础）</li>' +
      '<li>信号级合成：多途到达 + 非零时域波形 + 可分析时频图</li></ol>' +
      '<p>亦可在命令行运行 <code>node tools/selfcheck.js</code> 做无浏览器的内核自检。</p>', '');
  };
  A.clearResult = function () { ST.field = null; ST.fieldList = null; ST.signalResults = []; ST.coverage = null; ST.classify = null; ST.sonarStats = null; UI.refresh(); redrawPlots(); redraw3D(); toast('已清空计算结果'); };
  A.saveResult = function () { saveProject(true); };
  A.loadResult = function () { loadProject(); };

  /* --- 信号后处理 --- */
  A.showImpulse = () => setPlotMode('arrival');
  A.showWave = () => setPlotMode('wave');
  A.showSpectrum = () => setPlotMode('spec');
  A.showPSD = () => setPlotMode('spec');
  A.showThird = () => setPlotMode('spec');
  A.showSTFT = () => setPlotMode('tf');
  /**
   * V4.1：四种传播模型对比 —— 同一方位 / 同一参考深度下的 TL(r) 曲线同图，
   * 并给出适用条件与选型指引（用户核心疑问：「四种模型差别这么大，到底选哪个？」）。
   * 四模型已统一绝对标定（V4.1：能量通量对齐射线锚 + 对数域居中），
   * 中远场应一致到数 dB；残余差异是模型假设不同的真实体现（近场/影区尤甚）。
   */
  A.compareModels = function () {
    if (!ST.region) { toast('请先圈选并载入海域'); return; }
    const g = sliceGeom();
    const src = (g.single && g.src) || ST.sources.find(s => s.enabled) || ST.sources[0];
    if (!src) { toast('请先布放声源'); return; }
    const azDeg = g.single ? g.azDeg : ((ST.view.multiAz || 0) % 360 + 360) % 360;
    const cfg0 = buildCfgFor(src);
    const az = U.deg2rad(azDeg);
    const bathyFn = cfg0.buildBathy(az), typeFn = cfg0.buildType(az);
    const grids = P.makeGrids(cfg0);
    // 参考深度：取方位上最接近切面的接收机深度；无接收机则用声源深度
    let zRef = src.depth, rxName = null;
    if (ST.receivers.length) {
      let best = null, bd = 360;
      for (const rx of ST.receivers) {
        const b = G.radialBearing(src.lon, src.lat, rx.lon, rx.lat);
        let da = Math.abs(U.rad2deg(b.az) - azDeg) % 360; da = Math.min(da, 360 - da);
        if (da < bd) { bd = da; best = rx; }
      }
      if (best && bd <= 15) { zRef = best.depth; rxName = best.name; }
    }
    const iZ = U.clamp(Math.round(zRef / cfg0.zMax * (cfg0.nDepth - 1)), 0, cfg0.nDepth - 1);
    setStatus('四模型对比计算中…', true);
    setTimeout(() => {
      const names = { ray: '射线声学', nm: '简正波', pe: '抛物方程', ffp: '波数积分' };
      const colors = { ray: '#1b6ca8', nm: '#c0392b', pe: '#1e8449', ffp: '#8e44ad' };
      const series = [];
      try {
        // V5.3：对比一律用非相干（平滑）曲线 —— 相干场的模态拍/干涉条纹在
        // 切面采样间距（数百米）下混叠成噪声，掩盖四模型的趋势差异；
        // 趋势与量级对比看非相干（模态功率和）才是物理判据。
        for (const m of ['ray', 'nm', 'pe', 'ffp']) {
          const c = Object.assign({}, cfg0, { model: m, coherence: false });
          const s = P.computeSlice(c, bathyFn, typeFn, 0, 1, grids, null);
          const xs = [], ys = [];
          for (let j = 1; j < grids.rGrid.length; j++) {
            xs.push(grids.rGrid[j] / 1000);
            ys.push(s.tl[j * cfg0.nDepth + iZ]);
          }
          series.push({ x: xs, y: ys, color: colors[m], label: names[m], width: 1.5 });
        }
      } catch (err) {
        setStatus('就绪', false);
        UI.modal('计算错误', '<p>' + err.message + '</p>', '');
        return;
      }
      setStatus('就绪', false);
      const guide =
        '<div style="font-size:12.5px;line-height:1.75;margin-top:8px">' +
        '<b>选型指引（按优先级）</b><br>' +
        '· <b>射线声学</b>：高频近似（声波长 ≪ 海深，f·H/c ≳ 10）。速度快、传播路径直观，适合扫掠与定性分析；低频、衍射影区与近场精度下降。<br>' +
        '· <b>简正波</b>：低频远场基准（绝热近似）。海底 / 声速剖面水平缓变时与波数积分互为校核；强距离变化环境误差增大。<br>' +
        '· <b>抛物方程</b>：距离有关环境（起伏海底、变化声速剖面）首选。宽角分裂步近似，界面陡变处损耗略偏高（浅海远场可比波数积分高数 dB）。<br>' +
        '· <b>波数积分（FFP）</b>：水平不变环境的精确积分解，可作其它模型的校核基准；距离有关时不适用。<br>' +
        '<b>四模型的已知系统差（V5.3 物理核查结论，非缺陷）</b><br>' +
        '· 深水渐近段柱衰减斜率：射线 ≈ 简正波 ≈ 抛物方程 ±0.07 dB/km，波数积分略陡（+0.1~0.15 dB/km）—— 因其模态基底取全航迹最深站位、深水段底损略偏保守；绝对量级 150 km 处四模型差 ≤ 4 dB。<br>' +
        '· 影区边界：射线无衍射、影区按 160 dB 截断显示；简正波 / 抛物方程含衍射与模态泄漏，影区约 200 dB —— 图上「射线先黑、波动后黑」属真实物理差异。<br>' +
        '· 抛物方程近场（≤ 10 km）较其它模型偏热数 dB（宽角分裂步界面近似 + 通量标定残余），远场收敛一致。<br>' +
        '<b>如何读图</b>：四模型已统一绝对标定，采用<b>非相干（平滑）</b>曲线 —— 干涉条纹已平均，比较的是传播趋势与量级；中远场（≥ 5 km）应一致到数 dB。近场与声影区的差异反映模型假设不同（射线无衍射、波动模型含衍射），并非计算错误。<b>波数积分假定水平不变海洋</b>，海底沿程变化明显时其曲线只代表「等效水平不变」参考解。建议：先用射线快速定位，再用简正波 / 波数积分校核关键点位，海底起伏明显时用抛物方程。</div>';
      UI.modal('四种传播模型对比 · ' + src.name + ' · ' + U.fmt(cfg0.freq, 0) + ' Hz',
        '<canvas id="cmp-cv" width="880" height="420" style="width:100%;max-width:880px"></canvas>' +
        '<p style="font-size:12px;color:var(--tx2);margin:4px 0 0">方位 ' + azDeg.toFixed(0) + '° · 参考深度 ' +
        zRef.toFixed(0) + ' m' + (rxName ? '（接收机 ' + rxName + '）' : '（声源深度）') +
        ' · 最大距离 ' + U.fmt(cfg0.maxRange / 1000, 1) + ' km</p>' + guide, '');
      const cv2 = document.getElementById('cmp-cv');
      if (cv2) PL.lines(cv2, {
        series, title: '传播损失 TL(r) 四模型对比',
        subtitle: '同方位同深度 · 非相干（平滑）· V4.1 统一绝对标定（射线管能量通量为锚）',
        xLabel: '距离 (km)', yLabel: 'TL (dB)', legend: true
      });
      U.log('分析', '四模型对比：' + src.name + ' @ 方位 ' + azDeg.toFixed(0) + '°，深度 ' + zRef.toFixed(0) + ' m');
    }, 30);
  };

  A.showArrivals = () => setPlotMode('arrival');
  A.showBearing = () => setPlotMode('bearing');
  A.exportSignal = function () {
    const r = ST.signalResults[ST.view.sigRx] || ST.signalResults[0];
    if (!r) { toast('请先合成信号'); return; }
    /* V6.6：随灵敏度一并导出电压列（V = p·10^(M/20)），与波形页「接收电压」视图同口径 */
    const rx = ST.receivers[r.rxIdx !== undefined ? r.rxIdx : ST.view.sigRx] || null;
    const sens = rxSensOf(rx);
    U.download('接收时域信号_' + r.name + '.csv', SG.exportSignalCSV(r.sig, sens), 'text/csv');
    U.log('导出', '时域信号 CSV（含电压列，灵敏度 ' + U.fmt(sens, 1) + ' dB re 1 V/μPa）');
  };
  A.exportSpectrum = function () {
    const r = ST.signalResults[ST.view.sigRx] || ST.signalResults[0];
    if (!r) { toast('请先合成信号'); return; }
    U.download('频谱数据_' + r.name + '.csv', SG.exportSpectrumCSV(r.an), 'text/csv'); U.log('导出', '频谱 CSV');
  };
  A.exportArrivals = function () {
    const r = ST.signalResults[ST.view.sigRx] || ST.signalResults[0];
    if (!r) { toast('请先合成信号'); return; }
    U.download('多途到达结构.csv', SG.exportArrivalsCSV(SG.arrivalStructure(r.arrivals)), 'text/csv'); U.log('导出', '到达结构 CSV');
  };

  /* --- 探测评估 --- */
  A.computeCoverage = computeCoverage;
  A.computeDI = function () {
    const r = ST.receivers[UI.getSel().rxIdx] || ST.receivers[0];
    ST.sonar.di = AR.directivityIndex(r, ST.cfg.freq, E.sspAt(r.depth, ST.env));
    ST.sonar.auto = false;
    UI.refresh(); toast('DI 由阵列几何估算：' + U.fmt(ST.sonar.di, 1) + ' dB');
  };
  A.drawTLContours = function () {
    if (!ST.field) { toast('请先运行仿真'); return; }
    toast('等 TL 线（60 / 80 / 100 dB）已在声场切面图中叠加');
    setPlotMode('slice');
  };
  A.drawSNRContours = function () { computeCoverage(); setPlotMode('coverage'); };
  /* V7.1：评估面板 → 直接切到板块③并开启「被探范围」（与工具按钮同一开关） */
  A.overlayCoverage = function () {
    if (!ST.field) { toast('请先运行仿真'); return; }
    computeCoverage();
    ST.view.showCoverage = true;
    const b = document.getElementById('btn-core-cov'); if (b) b.classList.add('on');
    setStagePane('core');
    redraw3D(); redrawPlots(); updateLegend();
    toast('已切换到被探范围图（切面整幅显示分区，关闭「被探范围」即恢复声场分布）');
  };
  /* V7.1：切换被探范围所用的声源 —— 多声源时逐个查看「各声源能被探测到的范围」。
   * 与会切换面声源（view.fieldSrc）保持同步：叠罩与切面底色必须是同一声源的场。 */
  A.covSelectSource = function (idx) {
    const es = fieldEntries();
    if (!es.length) return false;
    const want = Number(idx);
    if (!es.some(e => e.srcIdx === want)) return false;
    ST.view.fieldSrc = want;
    if (ST.view.showCoverage) computeCoverage();
    redraw3D(); redrawPlots(); updateLegend(); UI.refresh();
    const e = covEntry();
    U.log('评估', '被探范围切换到声源「' + (e ? e.src.name : '') + '」');
    return true;
  };
  /* V7.4：板块③浮层的「检测阈 DT」滑条 —— 与评估参数面板的 sonar.dt 是同一个状态，
   * 任意一处改动两处同步（评估面板走 emit('sonar.dt')，这里直接改并同步控件）。
   * 拖动只影响分区阈值 → 只需重绘（SNR 场与 DT 无关），因此可以逐帧跟手不卡。 */
  A.setCovDT = function (v) {
    // 量化到 0.25 dB（与评估面板滑条 step 一致）—— 否则 range 控件会把 20.6566 吸附成 20.75，
    // 状态与控件读数各走各的（拖动后数值对不上）
    const dt = Math.round(U.clamp(Number(v), -10, 30) * 4) / 4;
    ST.sonar.dt = dt;
    ST.sonar.auto = false;         // 手动接管（与评估面板滑条行为一致）
    if (ST.coverage) {
      ST.classify = SN.classify(ST.coverage, effectiveDTNow());
      ST.sonarStats = SN.statistics(ST.field, ST.coverage, ST.classify, ST.sonar);
    }
    UI.syncRange('sonar.dt', dt);  // 评估面板滑条同步（不重建 DOM，拖动手感不丢）
    const out = document.getElementById('cov-dt-out');
    if (out) out.textContent = U.fmt(dt, 1) + ' dB';
    const rng = document.getElementById('rng-cov-dt');
    if (rng && document.activeElement !== rng && Math.abs(parseFloat(rng.value) - dt) > 1e-6) rng.value = String(dt);
    if (ST.field) { redraw3D(); redrawPlots(); }
    updateLegend();
    return dt;
  };
  /* V7.5：切面图不透明度 —— 面板 / 测试入口（applyPlotAlpha 定义见上方海面图开关之后） */
  A.setPlotAlpha = function (v) {
    // 程序入口同步重绘（滑条拖动仍走 rAF 节流）：保证 setPlotAlpha 返回时三维材质、2D 图、
    // plotInfo 三处已一致 —— 否则测试/脚本读到的是上一帧的 alpha。
    const a = applyPlotAlpha(v, true);
    if (ST.field) redrawPlots();
    U.log('显示', (ST.view.showCoverage ? '被探范围图' : '声场分布图') + '不透明度 → ' + Math.round(a * 100) + '%');
    return a;
  };
  A.plotAlpha = function () {
    const si = RC && RC.sliceAlphaInfo ? RC.sliceAlphaInfo() : null;
    return {
      alpha: alphaNow(), mode: ST.view.showCoverage ? 'cov' : 'field',
      fieldAlpha: ST.view.fieldAlpha, covAlpha: ST.view.covAlpha,
      meshOpacity: si ? (si.maps[0] ? si.maps[0].opacity : null) : null,
      meshes: si ? si.maps.length : 0
    };
  };
  /* V7.1：被探范围状态（测试 / 面板用）—— 当前声源、覆盖率、切面内分区格数、轮廓段数与 SNR 色标范围
   *  V7.3：同色系时期曾删除不透明度；V7.5 起不透明度按「图」分别保存（见 A.plotAlpha） */
  A.covInfo = function () {
    const e = covEntry();
    const si = RC ? RC.sliceMeshInfo() : null;
    return {
      on: !!ST.view.showCoverage,
      dt: ST.sonar.dt,
      scheme: 'red-detect/yellow-crit/green-blind',
      alpha: alphaNow(),
      srcIdx: e ? e.srcIdx : null, srcName: e ? e.src.name : null,
      nSrc: fieldEntries().length,
      coverage: ST.classify ? ST.classify.coverage : null,
      critical: ST.classify ? ST.classify.criticalRatio : null,
      nu: ST.classify ? ST.classify.nu : null,
      detectCells: ST.classify ? ST.classify.nd : null,
      grid: ST.coverage ? { n: ST.coverage.n, src: ST.coverage.src, oorCount: ST.coverage.oorCount } : null,
      slice: si && si.cov ? si.cov : null,
      stats: ST.sonarStats ? { maxDetectRange: ST.sonarStats.maxDetectRange } : null
    };
  };
  A.report = function () {
    if (!ST.field) { toast('请先运行仿真'); return; }
    const ctx = {
      project: ST.project, env: ST.env, sources: ST.sources, receivers: ST.receivers,
      cfg: ST.cfg, stats: ST.sonarStats || { tlMin: 0, tlMax: 0, tlMean: 0, maxDetectRange: 0, coverage: 0, criticalRatio: 0, detectCells: 0, criticalCells: 0, undetectCells: 0, nCells: 0 },
      cov: ST.coverage, cls: ST.classify, params: ST.sonar,
      modelInfo: P.models[ST.cfg.model]
    };
    const html = SN.reportHTML(ctx);
    UI.modal('仿真态势报告', '<div style="font-size:11px">' + html.replace(/^[\s\S]*?<body>/, '').replace(/<\/body>[\s\S]*$/, '') + '</div>',
      '<button class="btn primary" id="btn-dl-report">导出 HTML</button>');
    const b = document.getElementById('btn-dl-report');
    if (b) b.onclick = () => { U.download('仿真态势报告.html', html, 'text/html'); U.log('导出', '态势报告 HTML'); };
  };
  A.exportReport = A.report;

  /* ------------------------------------------------------------- 方案管理 */
  function pack(includeResult) {
    const o = {
      format: 'OAS-PROJECT-1.0', version: OAS.version, savedAt: new Date().toISOString(),
      project: ST.project, regionSampleKey: ST.regionSampleKey, selection: ST.selection,
      env: ST.env, sources: ST.sources, receivers: ST.receivers, sonar: ST.sonar,
      view: Object.assign({}, ST.view), units: ST.units,
      cfg: Object.keys(ST.cfg).reduce((acc, k) => { if (typeof ST.cfg[k] !== 'function') acc[k] = ST.cfg[k]; return acc; }, {})
    };
    delete o.cfg.env;
    if (includeResult && ST.field) {
      o.field = {
        model: ST.field.model, freq: ST.field.freq, srcDepth: ST.field.srcDepth,
        ranges: ST.field.ranges, depths: ST.field.depths, azimuths: ST.field.azimuths,
        coherence: ST.field.coherence, spreading: ST.field.spreading, meta: ST.field.meta,
        tl: ST.field.tl.map(a => Array.from(a).map(v => Math.round(v * 10) / 10))
      };
      // V7.1：一并保存被探范围所属声源（多源时恢复后仍指回同一个源）
      o.coverage = ST.coverage ? { n: ST.coverage.n, lons: ST.coverage.lons, lats: ST.coverage.lats,
        snr: Array.from(ST.coverage.snr), src: ST.coverage.src || null } : null;
      o.classify = ST.classify ? Array.from(ST.classify.cls) : null;
    }
    return JSON.stringify(o);
  }
  function unpack(txt) {
    const d = JSON.parse(txt);
    if (d.format !== 'OAS-PROJECT-1.0') throw new Error('方案格式不正确');
    ST.project = d.project || ST.project;
    ST.fieldList = null;
    ST.regionSampleKey = d.regionSampleKey;
    ST.selection = d.selection || ST.selection;
    ST.env = Object.assign(E.defaultEnv(), d.env || {});
    ST.sources = d.sources || ST.sources;
    ST.receivers = d.receivers || ST.receivers;
    ST.sonar = Object.assign(ST.sonar, d.sonar || {});
    Object.assign(ST.view, d.view || {});
    ST.units = d.units || 'standard';
    const c = Object.assign(P.defaultConfig(), d.cfg || {}); c.env = ST.env;
    ST.cfg = c;
    if (d.field) {
      ST.field = {
        model: d.field.model, freq: d.field.freq, srcDepth: d.field.srcDepth,
        ranges: d.field.ranges, depths: d.field.depths, azimuths: d.field.azimuths,
        coherence: d.field.coherence, spreading: d.field.spreading, meta: d.field.meta,
        tl: d.field.tl.map(a => Float32Array.from(a)), fans: d.field.tl.map(() => null)
      };
      if (d.coverage && d.classify) {
        ST.coverage = { n: d.coverage.n, lons: d.coverage.lons, lats: d.coverage.lats,
          snr: Float32Array.from(d.coverage.snr), tl: new Float32Array(d.coverage.snr.length),
          src: d.coverage.src || { lon: ST.sources[0].lon, lat: ST.sources[0].lat, name: ST.sources[0].name },
          params: ST.sonar };
        ST.classify = { cls: Uint8Array.from(d.classify), nd: 0, nc: 0, nu: 0, coverage: 0, criticalRatio: 0 };
        ST.sonarStats = SN.statistics(ST.field, ST.coverage, ST.classify, ST.sonar);
      }
    }
    // 恢复区域
    if (ST.regionSampleKey) {
      const sm = G.getSample(ST.regionSampleKey);
      if (sm) {
        ST.region = G.clipRegion(ST.regionSampleKey,
          { lonMin: sm.lonMin, lonMax: sm.lonMax, latMin: sm.latMin, latMax: sm.latMax }, ST.view.gridN);
        // V1.4：圈选框跟随恢复后的区域，避免地图红框留在旧位置
        ST.selection = { type: 'rect', rect: [ST.region.lonMin, ST.region.latMin, ST.region.lonMax, ST.region.latMax] };
        Object.assign(ST.view, { lonMin: ST.region.lonMin, lonMax: ST.region.lonMax, latMin: ST.region.latMin, latMax: ST.region.latMax });
      }
    }
    lastRegionRef = null; lastCoreRef = null;
    clampMarkersToRegion(true);
    resetMultiBase();
    UI.getSel().srcIdx = 0; UI.getSel().rxIdx = 0;
    loadSrcProxy(); loadRxProxy();
    // V1.2：恢复上下分栏比例与辅助视图开关
    applySplitV(ST.view.splitV, true);
    setAux('a', !!ST.view.auxA); setAux('b', !!ST.view.auxB);
    // V7.2：按工程文件恢复海底图 / 海面图开关（两个三维视图 + 按钮状态一次同步）
    applyTerrainSurface(ST.view.terrainSurface !== false);
    applySeaSurface(ST.view.seaSurface !== false);
    // V7.3：海底精细网格状态同样随工程恢复（旧工程未存该键时按默认「开」处理）
    applyTerrainGrid(ST.view.terrainGrid !== false);
    // V7.5：两张分析图的不透明度随工程恢复（旧工程无该键 → 默认 1 = 不透明）
    ST.view.fieldAlpha = U.clamp(isFinite(ST.view.fieldAlpha) ? ST.view.fieldAlpha : 1, 0.1, 1);
    ST.view.covAlpha = U.clamp(isFinite(ST.view.covAlpha) ? ST.view.covAlpha : 1, 0.1, 1);
    if (RC) RC.setSliceAlpha(alphaNow());
    refreshAlphaCtl();
    UI.refresh(); redrawMap(); redrawPlots(); redraw3D(); refreshSliceCtrl();
    fitMapToRegion();
  }
  function saveProject(withResult) {
    const name = (ST.project.name || '未命名项目').replace(/[\\/:*?"<>|]/g, '_');
    U.download('方案_' + name + '_' + Date.now() + '.json', pack(withResult !== false), 'application/json');
    U.log('方案', '保存方案：' + name + (withResult === false ? '（仅配置）' : '（含计算结果）'));
    toast('方案已保存为 JSON 文件');
  }
  function loadProject() {
    UI.fileInput('.json', (txt, name) => {
      try { unpack(txt); U.log('方案', '加载方案：' + name); toast('方案已加载：' + name); }
      catch (e) { UI.modal('加载失败', '<p>' + e.message + '</p>', ''); }
    });
  }
  /** V5.6：新建方案前挽留 —— 弹窗确认是否保存当前方案，防误点清空
   *  （三选一：保存方案并新建 / 不保存直接新建 / 取消；skipConfirm=true 供内部复位直接新建） */
  A.newProject = function (skipConfirm) {
    const doNew = function () {
      ST = defaultState(); OAS.state = ST; UI.st = ST; window.OAS_STATE = ST;
      autoLoadRegion(); lastRegionRef = null; lastCoreRef = null;
      clampMarkersToRegion(true);
      applySplitV(ST.view.splitV, true);
      setAux('a', false); setAux('b', false);
      UI.refresh(); redrawMap(); redrawPlots(); redraw3D(); refreshSliceCtrl(); fitMapToRegion();
      toast('已新建项目');
      U.log('方案', '新建项目（恢复默认方案）');
    };
    if (skipConfirm === true) { doNew(); return; }
    const foot = UI.modal('新建方案',
      '<h2>新建方案</h2>' +
      '<p>即将清空当前方案并恢复默认设置 —— 海域、声源 / 接收布放、环境参数与计算结果都会重置。</p>' +
      '<p style="color:var(--tx2)">当前方案如需保留，请先保存为 JSON 文件（「保存方案」含计算结果，可随时「加载方案」恢复）。</p>',
      '<button class="btn" id="np-cancel">取消</button>' +
      '<button class="btn" id="np-discard">不保存，直接新建</button>' +
      '<button class="btn primary" id="np-save">保存方案并新建</button>');
    const bSave = foot.querySelector('#np-save'),
          bDiscard = foot.querySelector('#np-discard'),
          bCancel = foot.querySelector('#np-cancel');
    if (bSave) bSave.onclick = () => { UI.closeModal(); saveProject(true); doNew(); };
    if (bDiscard) bDiscard.onclick = () => { UI.closeModal(); doNew(); };
    if (bCancel) bCancel.onclick = () => UI.closeModal();
  };
  A.saveProject = () => saveProject(false);
  A.loadProject = loadProject;
  A.loadExamples = function () {
    const cards = EX.list.map(e => '<div style="border:1px solid var(--line);border-radius:3px;padding:10px;margin:8px 0">' +
      '<h3 style="margin:0 0 5px;color:var(--accent2)">' + e.name + '</h3>' +
      '<p style="margin:3px 0"><b>目的</b>：' + e.purpose + '</p>' +
      '<p style="margin:3px 0"><b>配置</b>：' + e.physics + '</p>' +
      '<p style="margin:3px 0;color:var(--ink2)"><b>预期</b>：' + e.expect + '</p>' +
      '<button class="btn primary sm" data-ex="' + e.id + '">加载该算例</button></div>').join('');
    const foot = UI.modal('3 个标准测试算例',
      '<p>算例用于验证仿真结果的物理合理性。加载后可点击「▶ 运行仿真」复现，' +
      '并在「仿真参数设置」标签运行物理自检。</p>' + cards, '');
    U.$$('#modal-body [data-ex]').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.ex;
        const apply = (retried) => {
        try {
          const e = EX.apply(id, ST);
          ST.cfg.env = ST.env;
          lastRegionRef = null; lastCoreRef = null;
          resetMultiBase();   // V1.3：算例换区后，多声源切面基准点随新区域中心复位
          ST.view.sliceOff = 0;
          clampMarkersToRegion();   // V1.4：算例点位必须落在新区域内
          UI.getSel().srcIdx = 0; UI.getSel().rxIdx = 0;
          loadSrcProxy(); loadRxProxy();
          // 地图定位到算例海域（世界地图仍可用「全球」按钮一键回到全球视图）
          if (ST.region) {
            const cx = (ST.region.lonMin + ST.region.lonMax) / 2, cy = (ST.region.latMin + ST.region.latMax) / 2;
            const dx = (ST.region.lonMax - ST.region.lonMin) * 1.5, dy = (ST.region.latMax - ST.region.latMin) * 1.5;
            setMapBBox([cx - dx / 2, cy - dy / 2, cx + dx / 2, cy + dy / 2]);
          }
          UI.closeModal(); UI.refresh(); redrawMap(); redrawPlots(); redraw3D();
          U.log('算例', '加载标准算例：' + e.name);
          toast('已加载：' + e.name + '，点击「运行仿真」复现结果');
        } catch (err) {
          // V3.1：fine 层 15″ 数据分卷懒加载 —— 数据未到位时先载分卷再重试
          if (err && err.lazyKey && !retried) {
            toast('正在加载该算例的离线水深数据…');
            G.ensureSample(err.lazyKey, ok => { if (ok) apply(true); else toast('离线水深数据分卷加载失败：' + err.lazyKey); });
            return;
          }
          toast('算例加载失败：' + err.message);
        }
        };
        apply(false);
      };
    });
  };

  /* ------------------------------------------------------- V1.4：核心板块工具 */
  /** 旋转（默认）/ 选择（点海面定基准）/ 平移（拖动切面沿法向移动）/ 测距（V2.5，V5.1 起按钮移入右侧工具条） */
  function setCoreTool(t) {
    ST.view.coreTool = t;
    U.$$('#pane-core [data-core]').forEach(b => b.classList.toggle('on', b.dataset.core === t));
    const mb = document.getElementById('btn-core-measure');   // V5.1：测距按钮与「旋转/选择/平移」互斥高亮
    if (mb) mb.classList.toggle('on', t === 'measure');
    if (RC) RC.setClickMode(t === 'select' ? 'slice' : (t === 'pan' ? 'span' : (t === 'measure' ? 'measure' : 'orbit')));
    const el = document.getElementById('viewportCore');
    if (el) el.style.cursor = (t === 'select' || t === 'measure') ? 'crosshair' : (t === 'pan' ? 'ew-resize' : 'default');
  }
  /** V2.5 / V8.1：测距读数（板块② / 板块③共用文案）
   *  V8.1：读数从顶部工具行移入三维视口内的浮层（.measure-hud）。
   *  原先把多点多段的距离串直接写进 .pane-head，会把「海底图/海面图/网格/测距/导出」
   *  整排按钮挤出可视区（实测 1280 宽下工具行 1327 px > 板块 1018 px）。 */
  function measureHTML(info) {
    if (!info || !info.n) return '';
    const segs = info.segs.map(sg => 'P' + (sg.from + 1) + '→P' + (sg.to + 1) + ' ' +
      U.fmt(sg.rangeM / 1000, 2) + ' km / ' + U.fmt(sg.azDeg, 0) + '°');
    let h = '<span class="m-n">' + info.n + ' 点</span>';
    if (info.segs.length) h += '<span class="m-tot">总 ' + U.fmt(info.totalM / 1000, 2) + ' km</span>';
    if (segs.length) h += '<span class="m-seg">' + segs.join('　·　') + '</span>';
    return h;
  }
  function bindMeasure(which, btnId, clearBtnId, infoId, hudId) {
    const R = which === 'core' ? RC : R3;
    const btn = document.getElementById(btnId), clr = document.getElementById(clearBtnId);
    const info = document.getElementById(infoId), hud = document.getElementById(hudId);
    if (!R || !btn) return;
    const sync = (on) => {
      btn.classList.toggle('on', !!on);
      const html = measureHTML(R.measureInfo());
      if (info) info.innerHTML = html;
      if (hud) hud.style.display = html ? '' : 'none';
    };
    R.onMeasure(() => sync(true));
    btn.onclick = () => {
      const on = R.getClickMode() !== 'measure';
      if (which === 'core') setCoreTool(on ? 'measure' : 'orbit');   // V5.1：与「旋转/选择/平移」按钮互斥联动
      else {
        R.setClickMode(on ? 'measure' : 'orbit');
        const vp = document.getElementById('viewport3d');
        if (vp) vp.style.cursor = on ? 'crosshair' : 'default';
      }
      sync(on);
      if (on) toast('测距：在海面上依次点击测点（俯视图下即图上量距），双击清除');
    };
    if (clr) clr.onclick = () => { R.measureClear(); sync(false); };
  }

  /* ------------------------------------------------------------- 全局事件 */
  function bindGlobal() {
    document.getElementById('tabbar').onclick = e => {
      const b = e.target.closest('button[data-tab]'); if (b) UI.setTab(b.dataset.tab);
    };
    /* ---------- V1.5：板块切换条（中央版面一次只显示一个板块） ---------- */
    const stabs = document.getElementById('stage-tabs');
    if (stabs) stabs.onclick = e => {
      const b = e.target.closest('button[data-pane]');
      if (b) setStagePane(b.dataset.pane);
    };
    document.addEventListener('keydown', e => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = { Digit1: 'map', Digit2: 'terrain', Digit3: 'core', Digit4: 'ocean', Digit5: 'kb',
        Numpad1: 'map', Numpad2: 'terrain', Numpad3: 'core', Numpad4: 'ocean', Numpad5: 'kb' }[e.code];
      if (k) { e.preventDefault(); setStagePane(k); }
    });
    /* V3.1：三维板块中按 Delete / Backspace 删除选中的声源 / 接收站。
     * 目标优先级：① 三维中最近点选的模型 ② 声源列表当前选中项 ③ 接收列表当前选中项。
     * 焦点在输入框 / 文本域时不触发；仅在世界地图以外的板块生效。 */
    document.addEventListener('keydown', e => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      const pane = currentStagePane();
      if (pane === 'map' || pane === 'kb') return;      // 地图 / 基础知识板块无删除语义
      let kind = null, idx = -1;
      const si = UI.getSel().srcIdx, ri = UI.getSel().rxIdx;
      if (lastPicked && lastPicked.idx >= 0) { kind = lastPicked.kind; idx = lastPicked.idx; }
      else if (lastSelKind === 'src' && ST.sources[si]) { kind = 'src'; idx = si; }
      else if (lastSelKind === 'rx' && ST.receivers[ri]) { kind = 'rx'; idx = ri; }
      else if (ST.sources[si]) { kind = 'src'; idx = si; }
      else if (ST.receivers[ri]) { kind = 'rx'; idx = ri; }
      if (!kind) { toast('先在三维视图中点选要删除的声源 / 接收站，再按 Delete'); return; }
      e.preventDefault();
      if (kind === 'src') A.delSource(idx); else A.delReceiver(idx);
    });
    document.getElementById('plot-tabs').onclick = e => {
      const b = e.target.closest('button[data-plot]'); if (b) setPlotMode(b.dataset.plot);
    };
    document.getElementById('btn-run').onclick = run;
    document.getElementById('btn-new').onclick = A.newProject;
    document.getElementById('btn-save').onclick = A.saveProject;
    document.getElementById('btn-load').onclick = A.loadProject;
    document.getElementById('btn-examples').onclick = A.loadExamples;
    document.getElementById('btn-help').onclick = () => UI.modal('帮助文档', OAS.Help.html, '');
    document.getElementById('btn-log').onclick = () => {
      const rows = U.getLogs().slice(-300).map(l => '<div class="log-row"><span class="log-t">' + l.t.slice(11, 19) +
        '</span><span class="log-c">' + l.cat + '</span><span class="log-m"></span></div>').join('');
      UI.modal('用户操作日志', '<div class="log-list" id="log-list-modal">' + rows + '</div>' +
        '<p class="mini">日志用于科研溯源，记录参数修改、计算与导出操作。当前会话共 ' + U.getLogs().length + ' 条。</p>',
        '<button class="btn" id="btn-dl-log">导出日志 CSV</button>');
      // 填充文本（避免 XSS）
      const ml = document.getElementById('log-list-modal');
      if (ml) {
        const logs = U.getLogs().slice(-300);
        ml.innerHTML = '';
        logs.forEach(l => {
          const d = U.el('div', 'log-row');
          d.innerHTML = '<span class="log-t">' + l.t.slice(11, 19) + '</span><span class="log-c">' + l.cat + '</span><span class="log-m"></span>';
          d.querySelector('.log-m').textContent = l.msg; ml.appendChild(d);
        });
      }
      const dl = document.getElementById('btn-dl-log');
      if (dl) dl.onclick = () => U.download('操作日志.csv', U.toCSV(['time', 'category', 'message'], U.getLogs().map(l => [l.t, l.cat, l.msg])), 'text/csv');
    };
    document.getElementById('btn-stop').onclick = A.stop;
    /* V6.3：删除 #btn-reset-view 绑定 —— 该按钮 V5.x 已改为工具条 [data-cam="reset"]，
     *       这里只剩一个永远不会命中的空保护。 */
    document.getElementById('btn-snapshot').onclick = () => { R3.snapshot('三维地形快照.png'); U.log('导出', '三维地形快照 PNG'); };
    /* V5.6：投影固定透视 —— 正交投影与投影下拉已删除 */

    /* ---------- V1.4：三板块工具条 ---------- */
    // 板块②：俯视 / 正视 / 侧视 / 复位
    U.$$('#pane-3d [data-cam]').forEach(b => {
      b.onclick = () => {
        const m = b.dataset.cam;
        R3.setView(m);
        U.$$('#pane-3d [data-cam]').forEach(x => x.classList.toggle('on', x === b));
        U.log('视图', '三维地形视角：' + ({ top: '俯视', front: '正视', side: '侧视', reset: '复位' }[m] || m));
      };
    });
    // 板块③：核心视图俯视 / 正视 / 侧视 / 复位（V5.1：与三维地形同款按钮，同一组位置）
    U.$$('#pane-core [data-cam]').forEach(b => {
      b.onclick = () => {
        if (!RC) return;
        const m = b.dataset.cam;
        RC.setView(m);
        U.$$('#pane-core [data-cam]').forEach(x => x.classList.toggle('on', x === b));
        U.log('视图', '声场分析视角：' + ({ top: '俯视', front: '正视', side: '侧视', reset: '复位' }[m] || m));
      };
    });
    // 板块③：旋转 / 选择 / 平移 工具
    U.$$('#pane-core [data-core]').forEach(b => {
      b.onclick = () => setCoreTool(b.dataset.core);
    });
    // V2.5：测距工具（板块② 三维地形 / 板块③ 声场分析）
    bindMeasure('terrain', 'btn-measure', 'btn-measure-clear', 'measure-info', 'measure-hud');
    bindMeasure('core', 'btn-core-measure', 'btn-core-measure-clear', 'measure-info-core', 'measure-hud-core');
    // V5.1：板块③ 导出当前视图 PNG（与三维地形 ⤓ 同款）
    const coreSnap = document.getElementById('btn-core-snapshot');
    if (coreSnap) coreSnap.onclick = () => { RC.snapshot('声场分析快照.png'); U.log('导出', '声场分析快照 PNG'); };
    // V5.2：海底精细网格开关（板块② / 板块③ 两个按钮同一切换）
    ['btn-grid-3d', 'btn-grid-core'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.onclick = () => {
        applyTerrainGrid(!ST.view.terrainGrid);
        toast(ST.view.terrainGrid ? '海底精细网格：已叠加（跟随真实海底起伏）' : '海底精细网格：已关闭');
        U.log('视图', '海底精细网格' + (ST.view.terrainGrid ? '开启' : '关闭'));
      };
    });
    // V5.6：海底图开关（板块② / 板块③ 两个按钮同一切换；隐藏后可与网格叠加呈线框地形）
    ['btn-terrain-3d', 'btn-terrain-core'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.onclick = () => {
        applyTerrainSurface(!(ST.view.terrainSurface !== false));
        toast(ST.view.terrainSurface !== false ? '海底图：已显示彩色海底地形' : '海底图：已隐藏（配合「网格」呈线框地形）');
        U.log('视图', '海底图' + (ST.view.terrainSurface !== false ? '显示' : '隐藏'));
      };
    });
    // V7.2：海面图开关（板块② / 板块③ 两个按钮同一切换，与海底图同款交互）
    ['btn-sea-3d', 'btn-sea-core'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.onclick = () => {
        applySeaSurface(!(ST.view.seaSurface !== false));
        toast(ST.view.seaSurface !== false ? '海面图：已显示半透明海平面' : '海面图：已隐藏（俯视直视水体与海底）');
        U.log('视图', '海面图' + (ST.view.seaSurface !== false ? '显示' : '隐藏'));
      };
    });
    // 板块①：地图缩放 / 定位 / 全球
    document.getElementById('btn-map-world').onclick = () => {
      setMapBBox([-180, -85, 180, 85]);
      toast('世界地图：全球视图（等经纬度 1:1）');
    };
    document.getElementById('btn-map-zoom').onclick = () => {
      const b = (ST.selection && ST.selection.rect) || [ST.view.lonMin, ST.view.latMin, ST.view.lonMax, ST.view.latMax];
      const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      const dlon = Math.max(0.3, (b[2] - b[0]) * 1.5), dlat = Math.max(0.3, (b[3] - b[1]) * 1.5);
      setMapBBox([cx - dlon / 2, cy - dlat / 2, cx + dlon / 2, cy + dlat / 2]);
      toast('已定位到所选海域');
    };
    document.getElementById('btn-map-in').onclick = () => mapZoomCenter(0.7);
    document.getElementById('btn-map-out').onclick = () => mapZoomCenter(1.45);
    // V5.5：隐藏的「框选/漫游」下拉已随浮层删除 —— 模式只由上方 🖐 漫游 / ▭ 框选 两个按钮切换
    // V3.1：地图鼠标模式按钮（🖐 漫游 / ▭ 框选）
    U.$$('#pane-map [data-maptool]').forEach(b => {
      b.onclick = () => {
        setMapTool(b.dataset.maptool);
        U.log('地图', '切换到「' + ({ hand: '手掌漫游', rect: '矩形框选' }[b.dataset.maptool]) + '」模式');
      };
    });
    document.getElementById('btn-confirm-region').onclick = confirmRegion;
    document.getElementById('btn-map-clear').onclick = () => {
      ST.selection = { type: 'rect', rect: null };
      setMapTool('hand');
      UI.refresh();
      toast('已清除圈选，回到手掌漫游');
    };
    // 地图经纬度输入（圈选范围）
    ['map-lon-min', 'map-lon-max', 'map-lat-min', 'map-lat-max'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.onchange = () => {
        const v = parseFloat(el.value);
        if (!isFinite(v)) { syncMapForm(); return; }
        if (id === 'map-lon-min') ST.view.lonMin = v;
        else if (id === 'map-lon-max') ST.view.lonMax = v;
        else if (id === 'map-lat-min') ST.view.latMin = v;
        else ST.view.latMax = v;
        if (ST.view.lonMax <= ST.view.lonMin) ST.view.lonMax = ST.view.lonMin + 0.05;
        if (ST.view.latMax <= ST.view.latMin) ST.view.latMax = ST.view.latMin + 0.05;
        updateSelectionFromInputs();
        redrawMap();
      };
    });
    document.getElementById('rng-vscale').oninput = e => {   // V3.1：对数刻度，拖动即转手动模式
      setVScaleBoth(t2v(parseFloat(e.target.value)));
    };
    document.getElementById('btn-vauto').onclick = () => {
      applyAutoV();
      toast('已恢复自动垂直拉伸（按区域尺寸与最大深度配比）');
      U.log('视图', '垂直拉伸恢复自动模式');
    };
    document.getElementById('btn-export-plot').onclick = () => PL.toPNG(document.getElementById('plot-main'), '分析图.png');
    document.getElementById('btn-export-a').onclick = () => PL.toPNG(document.getElementById('plot-a'), '辅助视图A.png');
    document.getElementById('btn-export-b').onclick = () => PL.toPNG(document.getElementById('plot-b'), '辅助视图B.png');
    document.getElementById('btn-export-data').onclick = () => {
      if (!ST.field) { toast('请先运行仿真'); return; }
      const f = ST.field, nr = f.ranges.length, nd = f.depths.length;
      const rows = [['range_m', 'depth_m', 'TL_dB']];
      for (let j = 0; j < nr; j++) for (let k = 0; k < nd; k++) rows.push([f.ranges[j].toFixed(1), f.depths[k].toFixed(1), f.tl[0][j * nd + k].toFixed(2)]);
      U.download('声场切面数据.csv', U.toCSV(rows[0], rows.slice(1)), 'text/csv');
      U.log('导出', '声场切面 CSV');
    };
    /* ---------- 辅助视图按钮（V1.2：默认隐藏，点击弹出） ---------- */
    const auxA = document.getElementById('btn-aux-a'), auxB = document.getElementById('btn-aux-b');
    if (auxA) auxA.onclick = () => { setAux('a', !ST.view.auxA); toast(ST.view.auxA ? '已弹出辅助视图 A' : '已收起辅助视图 A'); };
    if (auxB) auxB.onclick = () => { setAux('b', !ST.view.auxB); toast(ST.view.auxB ? '已弹出辅助视图 B' : '已收起辅助视图 B'); };
    const cA = document.getElementById('aux-a-close'), cB = document.getElementById('aux-b-close');
    if (cA) cA.onclick = () => setAux('a', false);
    if (cB) cB.onclick = () => setAux('b', false);
    makeAuxDraggable(document.getElementById('aux-a'), document.getElementById('aux-a-head'));
    makeAuxDraggable(document.getElementById('aux-b'), document.getElementById('aux-b-head'));

    /* ---------- V1.3：声场切面模式控制条 ---------- */
    bindSliceCtrl();

    /* ---------- V1.3：信号分析对象（接收阵列 / 监测点）下拉 ---------- */
    const sigSel = document.getElementById('sel-sig-rx');
    if (sigSel) {
      sigSel.onchange = () => {
        ST.view.sigRx = parseInt(sigSel.value, 10) || 0;
        U.log('信号', '信号分析对象切换为：' + rxName());
        redrawPlots();
      };
    }

    /* ---------- V6.4/V6.6：标题栏 曲线显示开关 + 纵轴量纲开关 ---------- */
    const wtBox = document.getElementById('wave-toggles');
    if (wtBox) {
      wtBox.onclick = e => {
        const b = e.target.closest('.wave-tgl');
        if (!b) return;
        const mode = ST.view.plotMode;
        const VS = visOf(mode);
        if (mode === 'tf') {
          // 单选：点哪一路就切到哪一路（再点当前项无变化，保持选中）
          VS.sel = b.dataset.wtot ? 'total' : (b.dataset.wname || 'total');
          U.log('显示', '时频图切换到：' + (VS.sel === 'total' ? '合成总信号' : VS.sel));
        } else if (mode === 'arrival' && b.dataset.wtot) {
          /* 多途到达的「全部到达」是一键全选 / 全不选（各源分别开关的快捷方式）——
           * 它没有"总曲线"的概念（到达是离散事件，不是可相加的连续量）。 */
          const r0 = ST.signalResults[ST.view.sigRx];
          const names = (r0 && r0.parts) ? r0.parts.map(p => p.name) : [];
          const allOn = names.length && names.every(n => VS.srcs[n] !== false);
          names.forEach(n => { VS.srcs[n] = !allOn; });
        } else {
          if (b.dataset.wtot) VS.total = (VS.total === false);          // 缺省 true，点击取反
          else VS.srcs[b.dataset.wname] = (VS.srcs[b.dataset.wname] === false);
        }
        redrawPlots();                                                 // 重建开关组 + 重绘曲线
      };
    }
    const wuBox = document.getElementById('wave-unit');
    if (wuBox) {
      wuBox.onclick = e => {
        const b = e.target.closest('button[data-wu]');
        if (!b) return;
        const u = b.dataset.wu;
        if (ST.view.waveUnit === u) return;
        ST.view.waveUnit = u;
        // 纵轴含义变了，旧的框选放大窗口（y0/y1 是旧量纲的数值）必须作废
        if (ST.view.zoomByMode) delete ST.view.zoomByMode.wave;
        U.log('显示', '时域波形纵轴切换为：' + ({ pa: '声压 μPa', spl: '声压级 dB re 1μPa', volt: '接收电压' }[u] || u));
        redrawPlots();
      };
    }

    /* ---------- V1.3/V1.4：两个三维视图的模型拖拽（声源 / 接收端位置随动） ---------- */
    let lastDragSync = 0, lastMapSync = 0;
    const onMarkerPick = info => {
      // 按住模型即选中它（左侧列表同步）；V3.1：记录最近点选目标（Delete 键删除用）
      lastPicked = { kind: info.kind, idx: info.idx };
      lastSelKind = info.kind;
      if (info.kind === 'src') UI._sel.srcIdx = info.idx;
      else UI._sel.rxIdx = info.idx;
      if (info.kind === 'src') loadSrcProxy(); else loadRxProxy();
      const sel = { srcIdx: UI._sel.srcIdx, rxIdx: UI._sel.rxIdx };
      R3.setSelection(sel); if (RC) RC.setSelection(sel);
    };
    const onMarkerMove = (info, lon, lat, depth, ended) => {
      const arr = info.kind === 'src' ? ST.sources : ST.receivers;
      const o = arr[info.idx];
      if (!o) return;
      // V1.4：拖动过程中即夹紧到仿真区域内（渲染层已夹紧，这里再兜一次）
      const c = clampLL(lon, lat);
      o.lon = +c.lon.toFixed(5); o.lat = +c.lat.toFixed(5); o.depth = Math.round(depth * 10) / 10;
      const now = Date.now();
      if (ended || now - lastDragSync > 90) {
        lastDragSync = now;
        if (info.kind === 'src') loadSrcProxy(); else loadRxProxy();
      }
      if (ended) {
        U.log(info.kind === 'src' ? '声源' : '接收',
          '拖动「' + o.name + '」→ ' + o.lon.toFixed(3) + '°E, ' + o.lat.toFixed(3) + '°N, 深度 ' + o.depth.toFixed(0) + ' m');
        redrawMap(); redraw3D(); redrawPlots();
        toast('「' + o.name + '」已移动到 ' + o.lon.toFixed(3) + '°E, ' + o.lat.toFixed(3) + '°N，深度 ' + o.depth.toFixed(0) + ' m');
      } else if (now - lastMapSync > 150) {
        lastMapSync = now;
        redrawMap();
      }
    };
    R3.onMarkerPick(onMarkerPick); R3.onMarkerMove(onMarkerMove);
    if (RC) {
      RC.onMarkerPick(onMarkerPick); RC.onMarkerMove(onMarkerMove);
      // 核心板块「选择」：点海面 -> 移动切面基准点（切面平行于自身平移）
      RC.onSliceClick((lon, lat) => {
        const c = clampLL(lon, lat);
        if (ST.view.fieldMode === 'multi') {
          ST.view.multiBaseLon = +c.lon.toFixed(4); ST.view.multiBaseLat = +c.lat.toFixed(4);
        } else {
          // 单声源：把点击点投影到「过声源、沿法向」的直线上，换算成平移量
          const g = sliceGeom();
          if (!g) return;
          const nAz = U.deg2rad(g.azDeg + 90);
          const b = G.radialBearing(g.src.lon, g.src.lat, c.lon, c.lat);
          let da = U.rad2deg(b.az) - (g.azDeg + 90);
          da = ((da + 540) % 360) - 180;
          ST.view.sliceOff = Math.cos(U.deg2rad(da)) * b.range;
        }
        const g2 = sliceGeom();
        if (!g2 || !g2.valid) { ST.view.sliceOff = 0; toast('该点无法构成有效切面，已回撤到过声源位置'); }
        refreshSliceCtrl(); redrawPlots(); redraw3D(); redrawMap();
        toast('切面基准点已设为 ' + c.lon.toFixed(3) + '°E, ' + c.lat.toFixed(3) + '°N');
      });
      // 核心板块「平移」：拖动切面沿法向平移
      RC.onSlicePan((dM, ended) => {
        if (ended) {
          refreshSliceCtrl(); redrawPlots(); redrawCoreView(); redrawMap();
          U.log('声场', '切面平移至 ' + (ST.view.fieldMode === 'multi'
            ? ST.view.multiBaseLon.toFixed(3) + '°E, ' + ST.view.multiBaseLat.toFixed(3) + '°N'
            : '距声源 ' + U.fmt((ST.view.sliceOff || 0) / 1000, 2) + ' km'));
          return;
        }
        if (Math.abs(dM) < 1) return;
        panSlice(dM, false, true);
      });
    }

    /* ---------- 主题切换 ---------- */
    const themeBox = document.getElementById('theme-switch');
    if (themeBox) {
      themeBox.onclick = e => {
        const b = e.target.closest ? e.target.closest('button[data-theme]') : null;
        if (!b) return;
        OAS.Theme.set(b.getAttribute('data-theme'));
        U.log('界面', '主题切换为' + (OAS.Theme.mode === 'dark' ? '暗色' : '亮色'));
      };
    }
    OAS.Theme.onChange(() => applyTheme());

    /* ---------- 上下分栏拖拽（视口 / 绘图区，双击恢复 2:1） ---------- */
    const sp = document.getElementById('hsplitter');
    if (sp) {
      let rowDrag = null;
      sp.addEventListener('mousedown', e => {
        e.preventDefault();
        const mc = document.getElementById('main-col');
        const r = mc.getBoundingClientRect();
        rowDrag = { top: r.top, h: r.height - sp.offsetHeight };
        sp.classList.add('dragging'); document.body.classList.add('row-resizing');
      });
      sp.addEventListener('dblclick', () => {
        applySplitV(0.72, true); applySplitV(0.72, false);
        toast('已恢复中央大版面 : 绘图区 = 0.72 : 0.28');
      });
      window.addEventListener('mousemove', e => {
        if (!rowDrag) return;
        applySplitV((e.clientY - rowDrag.top) / Math.max(200, rowDrag.h), true);
      });
      window.addEventListener('mouseup', () => {
        if (!rowDrag) return;
        rowDrag = null;
        sp.classList.remove('dragging'); document.body.classList.remove('row-resizing');
        R3.resize(); redrawMap(); redrawPlots();
      });
    }
    // V2.4：下栏声场切面图恒为垂直纵切面（水平分布画面比例失真，改由三维核心视图呈现），
    // 原「垂直 / 水平」按钮移除；三维核心视图的切面类型仍由板块③控制条切换。
    // V2.3：色系选择器（下拉可选，替代原来的单按钮循环切换）
    const cmapSel = document.getElementById('sel-slice-cmap');
    if (cmapSel) {
      const CMAP_LABELS = { jet: 'Jet（经典声场）', turbo: 'Turbo（Google 改进）', viridis: 'Viridis（感知均匀）', inferno: 'Inferno（高对比）', parula: 'Parula（MATLAB）', ocean: 'Ocean（海洋蓝绿）', gray: 'Gray（黑白印刷）' };
      cmapSel.innerHTML = PL.colorMaps.filter(c => CMAP_LABELS[c]).map(c =>
        '<option value="' + c + '"' + (ST.view.cmap === c ? ' selected' : '') + '>' + CMAP_LABELS[c] + '</option>').join('');
      cmapSel.onchange = () => {
        ST.view.cmap = cmapSel.value;
        U.log('显示', '声场色系切换为：' + CMAP_LABELS[cmapSel.value]);
        UI.refresh(); redrawPlots(); redraw3D();
      };
    }
    // V4.0：声场显示量（传播损失 TL / 声压级 SPL）与声线叠加开关（板块③ 工具条）
    const qtySel = document.getElementById('sel-field-qty');
    if (qtySel) {
      qtySel.value = ST.view.fieldQty || 'tl';
      qtySel.onchange = () => {
        ST.view.fieldQty = qtySel.value;
        U.log('显示', '声场显示量切换为：' + (qtySel.value === 'spl' ? '声压级 SPL（= 声源级 − 传播损失）' : '传播损失 TL'));
        redrawPlots(); redraw3D();
      };
    }
    const cmpBtn = document.getElementById('btn-cmp-models');
    if (cmpBtn) cmpBtn.onclick = () => A.compareModels();
    const raysBtn = document.getElementById('btn-core-rays');
    if (raysBtn) {
      raysBtn.classList.toggle('on', !!ST.view.showRays);
      raysBtn.onclick = () => {
        ST.view.showRays = !ST.view.showRays;
        raysBtn.classList.toggle('on', ST.view.showRays);
        U.log('显示', (ST.view.showRays ? '显示' : '隐藏') + '声线轨迹叠加');
        redraw3D(); updateLegend();
      };
    }
    // V7.4：「被探范围」工具开关（板块③）+ 浮层（多声源切换 + 检测阈 DT 滑条）——
    // 开启 = 切面整幅切换为被探范围图（与声场分布互斥，红=可探 / 黄=临界 / 绿=盲区，黑细线为界限），
    // 关闭 = 恢复声场分布
    const covBtn = document.getElementById('btn-core-cov');
    if (covBtn) {
      covBtn.classList.toggle('on', !!ST.view.showCoverage);
      covBtn.onclick = () => {
        ST.view.showCoverage = !ST.view.showCoverage;
        covBtn.classList.toggle('on', ST.view.showCoverage);
        U.log('显示', (ST.view.showCoverage ? '切换到被探范围图（切面整幅分区）' : '恢复声场分布图'));
        // V7.5：两张图各存一份不透明度 —— 切换后把材质 opacity 换成新图自己的值，并刷新滑条读数
        if (RC) RC.setSliceAlpha(alphaNow());
        refreshAlphaCtl();
        if (ST.view.showCoverage && ST.field) computeCoverage();   // 开启即按当前声源与评估参数重算
        redraw3D(); redrawPlots(); updateLegend();
        if (ST.view.showCoverage) toast('已切换到被探范围图：红 = 可探测 / 黄 = 临界 / 绿 = 盲区（平滑过渡），黑细实线 = 分区界限；左上浮层可拖「检测阈 DT」实时对比');
      };
    }
    // V7.4：浮层「检测阈 DT」滑条 —— 与评估参数（sonar.dt）同一个状态，拖动即时重绘
    const covDtRng = document.getElementById('rng-cov-dt');
    if (covDtRng) {
      covDtRng.value = String(ST.sonar.dt);
      covDtRng.oninput = () => { A.setCovDT(parseFloat(covDtRng.value)); };
    }
    // V7.5：左下浮层「图幅不透明度」滑条 —— 作用对象 = 当前显示的那张图（声场分布 / 被探范围）
    const arng = document.getElementById('rng-plot-alpha');
    if (arng) {
      arng.value = String(alphaNow());
      arng.oninput = () => { applyPlotAlpha(parseFloat(arng.value)); };
      arng.onchange = () => { refreshAlphaCtl(); };
    }
    refreshAlphaCtl();
    document.getElementById('modal-x').onclick = UI.closeModal;
    document.getElementById('modal-mask').onclick = e => { if (e.target.id === 'modal-mask') UI.closeModal(); };

    // 声源/接收参数代理：文本域编辑标记
    const ta = UI._lists.sspEditor; if (ta) ta.oninput = () => { ta._dirty = true; };
    // V6.2：线谱文本框失焦即写入声源（不再需要「应用参数修改」按钮）
    const sl = UI._lists.srcLines;
    if (sl) {
      sl.oninput = () => { sl._dirty = true; };
      sl.onchange = () => {
        sl._dirty = true;
        applySrcProxy();
        U.log('声源', '线谱频率已更新为 ' + (ST.sources[UI.getSel().srcIdx] || {}).lines);
        UI.refresh();
      };
    }

    /* ---------- V1.4：世界地图交互（框选 / 平移漫游 / 滚轮缩放；V5.0 取消多边形） ---------- */
    const cv = document.getElementById('mapCanvas');
    let mapPan = null;
    const isPanDrag = e => e.button === 2 || e.button === 1 || ST.view.mapTool === 'hand';   // V3.1：手掌漫游左键拖动
    cv.onmousedown = e => {
      if (!mapInfo) return;
      const rect = cv.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
      const ll = PL.mapPick(mapInfo, x, y);
      // 右键 / 中键 / 「平移漫游」模式：拖拽平移地图
      if (isPanDrag(e)) {
        e.preventDefault();
        mapPan = { x0: x, y0: y, bbox: mapInfo.bbox.slice() };
        cv.style.cursor = 'grabbing';
        return;
      }
      if (e.shiftKey) {
        // Shift+点击放置声源（自动夹紧到仿真区域内）
        const i = UI.getSel().srcIdx;
        if (ST.sources[i]) {
          const c = clampLL(ll.lon, ll.lat);
          ST.sources[i].lon = +c.lon.toFixed(5); ST.sources[i].lat = +c.lat.toFixed(5);
          loadSrcProxy(); markers3D(); redrawMap();
          toast('声源已放置到 ' + c.lon.toFixed(3) + '°E, ' + c.lat.toFixed(3) + '°N');
        }
        return;
      }
      mapDrag = { x0: x, y0: y, lon0: ll.lon, lat0: ll.lat, lonRaw0: ll.lonRaw };
    };
    cv.onmousemove = e => {
      const rect = cv.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
      if (mapPan && mapInfo) {
        const b = mapPan.bbox;
        const kx = (b[2] - b[0]) / Math.max(1, mapInfo.w - 2 * mapInfo.pad);
        const ky = (b[3] - b[1]) / Math.max(1, mapInfo.h - 2 * mapInfo.pad);
        const dx = (x - mapPan.x0) * kx, dy = (y - mapPan.y0) * ky;
        setMapBBox([b[0] - dx, b[1] + dy, b[2] - dx, b[3] + dy]);
        mapPan.x0 = x; mapPan.y0 = y;
        mapPan.bbox = mapInfo.bbox.slice();
        return;
      }
      if (!mapDrag || !mapInfo) return;
      const ll = PL.mapPick(mapInfo, x, y);
      const r = [Math.min(mapDrag.lon0, ll.lon), Math.min(mapDrag.lat0, ll.lat), Math.max(mapDrag.lon0, ll.lon), Math.max(mapDrag.lat0, ll.lat)];
      if (r[2] - r[0] > 180) {   // V3.1：框选跨越 180° 经线（日界线）不支持，等待拖回
        const tip = document.getElementById('map-scale-tip');
        if (tip) tip.textContent = '⚠ 圈选范围跨越 180° 经线，请改在日界线一侧框选';
        return;
      }
      ST.selection = { type: 'rect', rect: r };
      Object.assign(ST.view, { lonMin: r[0], lonMax: r[2], latMin: r[1], latMax: r[3] });
      redrawMap();
    };
    window.addEventListener('mouseup', () => {
      if (mapPan) { mapPan = null; cv.style.cursor = ST.view.mapTool === 'hand' ? 'grab' : 'crosshair'; return; }
      if (mapDrag) {
        mapDrag = null;
        U.log('地形', '矩形圈选：' + U.fmt(ST.view.lonMin, 3) + '~' + U.fmt(ST.view.lonMax, 3) + '°E，' +
          U.fmt(ST.view.latMin, 3) + '~' + U.fmt(ST.view.latMax, 3) + '°N');
        UI.refresh();
        setMapTool(ST.view.mapTool, true);   // 恢复模式提示文案
      }
    });
    cv.addEventListener('wheel', e => {
      if (!mapInfo) return;
      e.preventDefault();
      const rect = cv.getBoundingClientRect();
      const ll = PL.mapPick(mapInfo, e.clientX - rect.left, e.clientY - rect.top);
      mapZoomAt(e.deltaY > 0 ? 1.18 : 0.85, ll.lonRaw, ll.lat);
    }, { passive: false });
    cv.oncontextmenu = e => { e.preventDefault(); };

    // 主绘图区拾取读数 + 与核心板块的联动光标
    const main = document.getElementById('plot-main');
    main.onmousemove = e => {
      const ro = document.getElementById('readout-main');
      if (!plotMeta || !plotMeta.data) { ro.style.display = 'none'; return; }
      const rect = main.getBoundingClientRect();
      const p = PL.pickHeat(plotMeta, plotMeta.data, e.clientX - rect.left, e.clientY - rect.top);
      if (!p) { ro.style.display = 'none'; if (RC) RC.clearCursor(); return; }
      ro.style.display = 'block';
      // V2.4：读数按图型标注物理量（声场切面 = TL / SPL + 沿切面距离 + 深度），不与颜色条含义混淆
      let txt;
      if (plotMeta.valueLabel) {
        txt = '距离 ' + U.fmt(p.x, 2) + ' km · 深度 ' + U.fmt(p.y, 1) + ' m · ' +
          plotMeta.valueLabel + ' ' + U.fmt(p.v, 1) + ' dB';
      } else {
        txt = 'X ' + U.fmt(p.x, 2) + ' · Y ' + U.fmt(p.y, 1) + ' · 值 ' + U.fmt(p.v, 2);
      }
      ro.textContent = txt;
      // 联动：把剖面读数点投回三维核心切面（垂直切面时）
      const g = ST.field ? sliceGeom() : null;
      if (RC && g && g.valid && !g.horizontal) {
        const pt = G.polarToLonLat(g.anchor.lon, g.anchor.lat, U.deg2rad(g.azDeg), p.x * 1000);
        RC.setCursor(pt.lon, pt.lat, p.y);
      }
    };
    main.onmouseleave = () => { document.getElementById('readout-main').style.display = 'none'; if (RC) RC.clearCursor(); };

    // ---- V4.0：鼠标框选放大（时域波形 / 频谱 / 多途到达）----
    // 左键拖出矩形 → 松开即放大到该窗口；双击或「⤢ 复位」恢复完整轴。
    const ZOOMABLE = ['wave', 'spec', 'arrival'];
    const zrect = document.getElementById('zoom-rect');
    let zdrag = null;
    const px2data = (meta, px, py) => {
      const b = meta.box;
      const x = meta.xMin + (px - b.x) / Math.max(1, b.w) * (meta.xMax - meta.xMin);
      const y = meta.yMax - (py - b.y) / Math.max(1, b.h) * (meta.yMax - meta.yMin);
      return { x, y };
    };
    const canvasXY = e => {
      const rect = main.getBoundingClientRect();
      const card = main.closest('.plot-card');
      const crect = card ? card.getBoundingClientRect() : rect;
      return {
        px: e.clientX - rect.left, py: e.clientY - rect.top, rect,
        // zoom-rect 以 .plot-card 为定位基准，需加上 canvas 在卡片内的偏移
        cx: e.clientX - crect.left, cy: e.clientY - crect.top,
        offX: rect.left - crect.left, offY: rect.top - crect.top
      };
    };
    main.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      const m = ST.view.plotMode;
      if (ZOOMABLE.indexOf(m) < 0 || !plotMeta || !plotMeta.box) return;
      const c = canvasXY(e);
      if (c.px < plotMeta.box.x || c.px > plotMeta.box.x + plotMeta.box.w ||
          c.py < plotMeta.box.y || c.py > plotMeta.box.y + plotMeta.box.h) return;
      zdrag = { px0: c.px, py0: c.py, cx0: c.cx, cy0: c.cy, offX: c.offX, offY: c.offY, mode: m };
      e.preventDefault();
    });
    window.addEventListener('mousemove', e => {
      if (!zdrag) return;
      const c = canvasXY(e);
      const x0 = Math.min(zdrag.cx0, c.cx), x1 = Math.max(zdrag.cx0, c.cx);
      const y0 = Math.min(zdrag.cy0, c.cy), y1 = Math.max(zdrag.cy0, c.cy);
      zrect.style.display = 'block';
      zrect.style.left = x0 + 'px';
      zrect.style.top = y0 + 'px';
      zrect.style.width = (x1 - x0) + 'px';
      zrect.style.height = (y1 - y0) + 'px';
    });
    window.addEventListener('mouseup', e => {
      if (!zdrag) return;
      const zd = zdrag; zdrag = null;
      zrect.style.display = 'none';
      const c = canvasXY(e);
      const xa = Math.min(zd.px0, c.px), xb = Math.max(zd.px0, c.px);
      const ya = Math.min(zd.py0, c.py), yb = Math.max(zd.py0, c.py);
      if (xb - xa < 8 || !plotMeta || !plotMeta.box) return;
      const A = px2data(plotMeta, xa, yb), B = px2data(plotMeta, xb, ya);
      const z = { x0: Math.min(A.x, B.x), x1: Math.max(A.x, B.x), y0: undefined, y1: undefined };
      if (yb - ya > 10) { z.y0 = Math.min(A.y, B.y); z.y1 = Math.max(A.y, B.y); }
      if (!(z.x1 > z.x0)) return;
      ST.view.zoomByMode[zd.mode] = z;
      U.log('显示', '图形放大：' + zd.mode + ' → ' + U.fmt(z.x0, 4) + ' ~ ' + U.fmt(z.x1, 4) + (z.y0 !== undefined ? '（纵向 ' + U.fmt(z.y0, 2) + '~' + U.fmt(z.y1, 2) + '）' : ''));
      redrawPlots();
    });
    main.ondblclick = () => {
      const m = ST.view.plotMode;
      if (ST.view.zoomByMode && ST.view.zoomByMode[m]) {
        delete ST.view.zoomByMode[m];
        toast('已恢复完整时间 / 频率轴');
        redrawPlots();
      }
    };
    const zreset = document.getElementById('btn-zoom-reset');
    if (zreset) zreset.onclick = () => {
      const m = ST.view.plotMode;
      if (ST.view.zoomByMode && ST.view.zoomByMode[m]) { delete ST.view.zoomByMode[m]; redrawPlots(); }
      else toast('当前图形未放大');
    };

    // 三维场景放置标记（Shift+左键，夹紧到区域内）
    R3.onPick(ll => {
      const i = UI.getSel().srcIdx;
      if (ST.sources[i]) {
        const c = clampLL(ll.lon, ll.lat);
        ST.sources[i].lon = +c.lon.toFixed(5); ST.sources[i].lat = +c.lat.toFixed(5);
        loadSrcProxy(); markers3D(); redrawMap();
        toast('声源已放置到 ' + c.lon.toFixed(3) + '°E');
      }
    });
    window.addEventListener('resize', () => {
      setTimeout(() => {
        applySplitV(ST.view.splitV, true); fitPromo(); refreshStage(); redrawPlots();
        if (OAS.KB && currentStagePane() === 'kb') OAS.KB.onResize();   // V8.0
      }, 80);
    });
  }

  /* ------------------------------------------------------------- 启动 */
  /** 宣传语过窄时启用跑马灯滚动，保证整句始终可见 */
  function fitPromo() {
    const bar = document.getElementById('promo-bar');
    const txt = document.getElementById('promo-text');
    if (!bar || !txt) return;
    bar.classList.remove('scroll');
    if (txt.scrollWidth > bar.clientWidth - 60) bar.classList.add('scroll');
  }

  function init() {
    OAS.Theme.init();                 // 尽早写入 data-theme，避免首帧闪白
    ST = defaultState();
    OAS.state = ST;
    UI.st = ST;
    autoLoadRegion();
    UI.build();
    // V1.4：两个独立三维视图 —— ② 三维地形（布放）  ③ 核心切面 / 声线
    R3.init(document.getElementById('viewport3d'));
    R3.setTheme(T());
    RC = OAS.Render3D.create();
    RC.init(document.getElementById('viewportCore'));
    RC.setTheme(T());
    if (ST.view.terrainGrid) RC.setTerrainGrid(true);   // V5.2：核心视图同步网格开关状态
    if (ST.view.terrainSurface === false) RC.setTerrainSurface(false);   // V5.6：核心视图同步海底图开关状态
    if (ST.view.seaSurface === false) { R3.setSeaSurface(false); RC.setSeaSurface(false); }   // V7.2：同步海面图开关状态
    setStagePane(ST.view.stagePane, true);   // V1.5：先定下独占显示的板块，后续按该板块量尺寸
    bindGlobal();
    setCoreTool('orbit');
    setMapTool(ST.view.mapTool, true);       // V3.1：同步地图模式按钮（默认手掌漫游）
    UI.setTab('geo');
    applySplitV(ST.view.splitV, true);       // 建立「中央大版面 0.72 + 绘图区 0.28」上下分栏
    setAux('a', false); setAux('b', false);  // 辅助视图默认关闭，按钮点击才弹出
    redraw3D(); redrawPlots();
    if (RC) RC.setView('reset');
    refreshStage();                          // 只重绘当前可见板块（其余等切回时再画）
    fitPromo();
    U.log('系统', '启动 ' + OAS.title + ' v' + OAS.version + '（离线 · GEBCO_2026 内置真实水深）');
    U.log('地形', '自动载入内置样本：' + (ST.region ? ST.region.name : '无'));
    // 控制台暴露调试入口
    window.OAS_STATE = ST;
    window.OAS_API = {
      run, runSignal, computeCoverage, redrawPlots, redraw3D, redrawMap, state: () => ST,
      /* V7.0：探测覆盖并入板块③（冒烟 / 断言用） */
      snrAtPoint,
      coverageToggle: on => {
        ST.view.showCoverage = !!on;
        const b = document.getElementById('btn-core-cov'); if (b) b.classList.toggle('on', !!on);
        if (on && ST.field) computeCoverage();   // V7.0：开启即按当前参数重算（上次运行的覆盖可能是旧站位/旧参数，避免陈旧叠罩）
        redraw3D(); redrawPlots(); updateLegend();
        return !!ST.view.showCoverage;
      },
      covInfo: () => A.covInfo(),
      /* V7.4：板块③浮层「检测阈 DT」滑条（与评估参数 sonar.dt 同一状态） */
      setCovDT: v => A.setCovDT(v),
      covDT: () => ({ dt: ST.sonar.dt, eff: effectiveDTNow(), auto: ST.sonar.auto,
        legend: SN.covGradientCSS(), scheme: 'red-detect/yellow-crit/green-blind' }),
      covSelectSource: i => A.covSelectSource(i),
      /* V7.6：被探范围配色内核（锚点色 / HSV 插值 / 渐变 / 切面贴图色彩空间）—— 冒烟与脚本断言用 */
      covColors: () => ({ hex: SN.COV_HEX, rgb: SN.COV_COLORS,
        sample: [-20, -12, -9, -6, 0, 4].map(d => ({ d: d, rgb: (SN.covColor(ST.sonar.dt + d, ST.sonar.dt) || []).map(Math.round) })),
        gradient: SN.covGradientCSS() }),
      covTexInfo: () => (RC && RC.sliceTexInfo ? RC.sliceTexInfo() : []),
      /* V7.5：图幅不透明度（声场分布图 / 被探范围图 各存一份，默认 1 = 不透明） */
      setPlotAlpha: v => A.setPlotAlpha(v),
      plotAlpha: () => A.plotAlpha(),
      alphaCtl: () => {
        const rng = document.getElementById('rng-plot-alpha');
        return { shown: !!document.getElementById('alpha-float') && document.getElementById('alpha-float').style.display !== 'none',
          value: rng ? parseFloat(rng.value) : null, step: rng ? parseFloat(rng.step) : null,
          min: rng ? parseFloat(rng.min) : null, max: rng ? parseFloat(rng.max) : null,
          out: (document.getElementById('plot-alpha-out') || {}).textContent || '',
          label: (document.getElementById('alpha-lab') || {}).textContent || '' };
      },
      /* V7.2：海面图 / 海底图显示开关（板块②③共用，冒烟断言用） */
      seaSurfaceToggle: on => { applySeaSurface(!!on); return ST.view.seaSurface !== false; },
      seaInfo: () => ({ sea: R3.getSeaSurface(), terrain: R3.getTerrainSurface(),
        seaCore: RC ? RC.getSeaSurface() : null, view: ST.view.seaSurface !== false }),
      /* V7.3：海底精细网格开关状态（默认打开；冒烟断言用） */
      terrainGridInfo: () => ({ on: ST.view.terrainGrid === true, r3: R3.terrainGridInfo(),
        btn: !!(document.getElementById('btn-grid-core') || {}).classList }),
      /* V7.3：选中单元（声源 / 接收）—— 选中即在模型上方出现坐标系（拖坐标系 = 拖模型），
       * 两板块同步；markerInfo 返回每个标记的选中 / 坐标系 / 位置状态（冒烟断言用） */
      selectUnit: (kind, idx) => {
        lastPicked = { kind, idx };
        lastSelKind = kind;
        if (kind === 'src') UI.getSel().srcIdx = idx; else UI.getSel().rxIdx = idx;
        if (kind === 'src') loadSrcProxy(); else loadRxProxy();
        setSelBoth();
        return { kind, idx };
      },
      markerInfo: () => ({ terrain: R3.markerInfo(), core: RC ? RC.markerInfo() : null }),
      markerScreen: (kind, idx) => ({ terrain: R3.markerScreen(kind, idx), core: RC ? RC.markerScreen(kind, idx) : null }),
      /* V7.4：拖拽坐标系某根轴箭头的屏幕坐标（轴向拖拽自动化测试用） */
      gizmoScreen: (kind, idx, axis) => ({ terrain: R3.gizmoScreen(kind, idx, axis), core: RC ? RC.gizmoScreen(kind, idx, axis) : null }),
      legendText: () => ({
        terrain: (document.getElementById('legend-float') || {}).textContent || '',
        core: (document.getElementById('legend-float-core') || {}).textContent || '',
        shown: { terrain: (document.getElementById('legend-float') || {}).style ? document.getElementById('legend-float').style.display : '',
          core: (document.getElementById('legend-float-core') || {}).style ? document.getElementById('legend-float-core').style.display : '' }
      }),
      /* V7.2：三维文字精灵清单（标识字与坐标轴刻度同大断言用） */
      labelInfo: () => ({ terrain: R3.labelInfo(), core: RC ? RC.labelInfo() : null }),
      coreCbar: () => ({
        title: (document.getElementById('cc-title') || {}).textContent || '',
        max: (document.getElementById('cc-max') || {}).textContent || '',
        mid: (document.getElementById('cc-mid') || {}).textContent || '',
        min: (document.getElementById('cc-min') || {}).textContent || '',
        gradient: ((document.getElementById('cc-bar') || {}).style || {}).background || ''
      }),
      /* V6.2：界面已无「应用参数修改」按钮 —— 参数行 change/input 即写入模型。
       * 下面两个是等价的即时同步钩子（只供冒烟 / 探针脚本主动刷新 view ⇄ 模型）。 */
      applySource: () => { applySrcProxy(); UI.refresh(); markers3D(); redrawMap(); },
      applyReceiver: () => { applyRxProxy(); UI.refresh(); markers3D(); redrawMap(); },
      /* V6.2：面板动作（冒烟断言用） */
      addSourceLib: key => A.addSourceLib(key),
      addReceiverLib: key => A.addReceiverLib(key),
      /* V6.7：海洋环境噪声谱编辑器（冒烟断言用） */
      editEnvNoise: () => A.editEnvNoise(),
      sel: () => UI.getSel(),
      /* V2.2：三维地形朝向自检（北 = 场景 −Z，与标记/轴标注一致） */
      checkOrientation: () => (R3 && R3.checkOrientation) ? R3.checkOrientation() : null,
      setViewMode: m => setViewMode(m), setPlotMode: m => setPlotMode(m),
      /* V6.6：当前主图的绘图元数据（自动化验证"纵轴量纲切换 / 分源开关"到底改了什么）
       * 只回传少量标量，避免把几十万点的数组搬进测试进程。 */
      plotInfo: () => {
        if (!plotMeta) return null;
        const ser = (plotMeta.series || []).map(s => {
          let pk = 0, mn = Infinity, mx = -Infinity;
          for (let i = 0; i < s.y.length; i++) {
            const v = s.y[i];
            if (!isFinite(v)) continue;
            const a = Math.abs(v); if (a > pk) pk = a;
            if (v < mn) mn = v; if (v > mx) mx = v;
          }
          return { label: s.label || '', color: s.color || '', n: s.y.length, peak: pk, min: mn, max: mx };
        });
        return { yLabel: plotMeta.yLabel || '', yMin: plotMeta.yMin, yMax: plotMeta.yMax,
          nSeries: plotMeta.nSeries || ser.length, nItems: plotMeta.nItems, series: ser,
          title: plotMeta.title || '', valueLabel: plotMeta.valueLabel || '',
          alpha: plotMeta.alpha,   // V7.5：2D 切面图不透明度（与三维切面同值）
          covContours: plotMeta.covContours || null };
      },
      /* ---------- V1.5：单页大版面（板块切换） ---------- */
      setStagePane: (n, q) => setStagePane(n, q),
      stagePane: () => currentStagePane(),
      /* ---------- V8.0：基础知识模块（独立沙盒；冒烟 / 自检用） ---------- */
      kbChapters: () => (OAS.KB ? OAS.KB.chapters() : []),
      kbChapter: id => (OAS.KB ? (id === undefined ? OAS.KB.chapter() : OAS.KB.setChapter(id)) : null),
      kbLabs: () => (OAS.KB ? OAS.KB.labIds() : []),
      kbSet: (id, k, v) => (OAS.KB ? OAS.KB.setLab(id, k, v) : false),
      kbVal: (id, k) => (OAS.KB ? OAS.KB.labVal(id, k) : null),
      kbInfo: () => (OAS.KB ? OAS.KB.info() : null),
      kbRedraw: () => { if (OAS.KB) OAS.KB.redraw(); return true; },
      refreshStage: () => refreshStage(),
      stageDebug: () => {
        const panes = U.$$('#panes > .pane').map(p => ({
          key: p.dataset.pane, active: p.classList.contains('active'),
          w: p.clientWidth, h: p.clientHeight, display: getComputedStyle(p).display
        }));
        const tabBox = document.getElementById('stage-tabs');
        return {
          pane: currentStagePane(), panes,
          tabs: U.$$('#stage-tabs .stab').map(b => b.textContent.replace(/\s+/g, '').trim()),
          tabH: tabBox ? tabBox.clientHeight : 0,
          mapCv: (() => { const c = document.getElementById('mapCanvas'); return c ? [c.clientWidth, c.clientHeight] : null; })(),
          v3d: (() => { const c = document.querySelector('#viewport3d canvas'); return c ? [c.clientWidth, c.clientHeight] : null; })(),
          vCore: (() => { const c = document.querySelector('#viewportCore canvas'); return c ? [c.clientWidth, c.clientHeight] : null; })()
        };
      },
      applySplitV: (f, live) => applySplitV(f, live), setAux,
      // V1.3：多声源合成声场 / 声场条目（冒烟与自检使用）
      splAtLonLat: (lon, lat, depth) => splAtLonLat(lon, lat, depth),
      fieldEntries: () => fieldEntries().map(e => ({ srcIdx: e.srcIdx, src: e.src, field: e.field })),
      /* V4.1：四模型对比（TL(r) 同图 + 选型指引） */
      compareModels: () => A.compareModels(),
      /* V5.0：环境自动同步（换区/改月自动加载 WOA23；冒烟与脚本用） */
      envAutoSync: why => { autoEnvForRegion(why || 'API 调用'); },
      loadWoa: quiet => loadWoa(!!quiet),
      envState: () => ({
        month: ST.env.month, lat: ST.env.lat, lon: ST.env.lon, autoWoa: ST.env.autoWoa !== false,
        origin: ST.env.profileOrigin || 'template', template: ST.env.template,
        layers: (ST.env.z || []).length,
        topC: ST.env.ssp && ST.env.ssp[0] ? ST.env.ssp[0].c : null
      }),
      /* ---------- V1.4：三板块 / 切面几何 / 地图缩放（冒烟与自检使用） ---------- */
      core: () => RC,
      coreDebug: () => RC ? RC.debugInfo() : null,
      /* V4.0：贴地形切面网格信息（128 段条带 + 海底深度沿程分布，冒烟断言用） */
      coreSliceInfo: () => (RC && RC.sliceMeshInfo) ? RC.sliceMeshInfo() : null,
      terrainDebug: () => R3.debugInfo(),
      setCoreTool: t => setCoreTool(t),
      setCam: (which, m) => { if (which === 'core') RC.setView(m); else R3.setView(m); },
      sliceGeom: () => { const g = sliceGeom(); return g ? { anchor: g.anchor, azDeg: g.azDeg, rMin: g.rMin, rMax: g.rMax, valid: g.valid, single: g.single, off: g.off } : null; },
      /* V2.1：切面声线信息（声线扇必须与切面方位同步 —— 切面只是观察，声线取自全区域场） */
      sliceRaysInfo: () => {
        const g = ST.field ? sliceGeom() : null;
        if (!g || !g.valid || g.horizontal || !g.single) return null;
        const f = g.entry.field, azRad = U.deg2rad(g.azDeg);
        const ai = fanIndexForAz(f, azRad);
        const rays = raysFor3D(f, azRad, g.src);
        // V2.3：暴露声线最远距离（供冒烟断言「声线不出仿真区域」）
        // V2.5：rMinRay = 对侧声线扇的最远可达（负值）——声源居中时两侧都有声线
        let rMaxRay = 0, rMinRay = 0;
        for (const ray of rays) for (const p of ray.points) {
          rMaxRay = Math.max(rMaxRay, p[0]);
          rMinRay = Math.min(rMinRay, p[0]);
        }
        return { azDeg: g.azDeg, fanIdx: ai, nFans: (f.fans || []).length, fanAzDeg: ai >= 0 ? U.rad2deg(f.azimuths[ai]) : null, nRays: rays.length, rMaxRay, rMinRay };
      },
      /* V2.5：垂直切面采样探针 —— 与绘图同一采样链路（影区填充 160 返回 NaN） */
      sliceSampleAt: (r, z) => {
        const g = ST.field ? sliceGeom() : null;
        if (!g || !g.valid || g.horizontal) return null;
        return sliceSampler(g)(U.deg2rad(g.azDeg), r, z);
      },
      plotMeta: () => plotMeta,
      /* V2.4：水平切面采样探针（含海底遮蔽掩膜）——非水体（海底之下 / 陆地）返回 NaN，
         供冒烟断言「被海底遮蔽的地方不显示声场」 */
      horizSampleAt: (lon, lat, depth) => {
        const g = ST.field ? sliceGeom() : null;
        if (!g || !g.valid) return null;
        return sliceSamplerLL(g)(lon, lat, depth);
      },
      /* V2.5：测距工具测试钩子 —— 添加测点 / 清除 / 读取（不依赖鼠标事件） */
      measureAdd: (which, lon, lat) => { const R = which === 'core' ? RC : R3; return R ? R.measureAdd(lon, lat) : null; },
      measureInfo: which => { const R = which === 'core' ? RC : R3; return R ? R.measureInfo() : null; },
      measureClear: which => { const R = which === 'core' ? RC : R3; if (R) R.measureClear(); },
      panSlice: (d, abs) => panSlice(d, abs),
      setSliceAz: a => {
        const v = ((a % 360) + 360) % 360;
        if (ST.view.fieldMode === 'multi') ST.view.multiAz = v; else ST.view.sliceAz = v;
        refreshSliceCtrl(); redrawPlots(); redraw3D(); redrawMap();
      },
      mapBBox: () => ST.view.mapBBox.slice(),
      setMapBBox: b => setMapBBox(b),
      mapZoomAt: (k, lon, lat) => mapZoomAt(k, lon, lat),
      fitMapToRegion: () => fitMapToRegion(),
      confirmRegion: () => confirmRegion(),
      loadSample: () => A.loadSample(),
      clampLL: (lon, lat) => clampLL(lon, lat),
      clampMarkers: () => clampMarkersToRegion(),
      region: () => ST.region && { lonMin: ST.region.lonMin, lonMax: ST.region.lonMax, latMin: ST.region.latMin, latMax: ST.region.latMax },
      sliceLine: () => sliceTrace()
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})(window.OAS);
