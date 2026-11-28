/* js/ocean-module.js —— V5.0 海洋环境（全球海洋环境展示模块）
 *
 * 数据底座（全部离线内置，无需联网）：
 *   · WOA23 1°×57 层×12 月 温度/盐度 客观分析气候态（data/woa23-*.js，按月懒加载）
 *   · GODAS 1° 表层流 u/v 月度场（data/ocean-currents.js，2020 年 12 个月）
 *
 * 展示方式：
 *   ① 全球填色等值图 / 栅格云图（含等值线）
 *   ② 矢量箭头图（表层环流）
 *   ③ 垂向剖面（纬向 / 经向，经度-深度 / 纬度-深度）
 *   ④ 三维切片 + 等值面（three.js：多层水平/垂直切片 + T 等值面）
 *   ⑤ 12 月逐帧动画（可平滑插值显示，季节演变）
 *   变量：SST / SSS / 混合层深度 / 0–300m 平均温度 / 表层声速 / 声道轴深度 /
 *         温跃层深度 / 表层流速 / 相对涡度 / 涡动能
 *   联动：点击全球图取点 → 右侧「垂向剖面」与「12 月时间序列」实时更新；
 *         若已确认仿真区域，地图上叠加区域框，「定位仿真海域」一键缩放。
 */
(function (window) {
  'use strict';
  const OAS = window.OAS = window.OAS || {};
  const OC = {};
  const U = () => OAS.util;
  const E = () => OAS.Env;
  const PL = () => OAS.Plot;

  /* ------------------------------------------------------------ 网格常量 */
  // 与 WOA23 1° 网格一致：lat -89.5..89.5，lon -179.5..179.5（C 序 index=(k*NLAT+j)*NLON+i）
  const NLON = 360, NLAT = 180, LON0 = -179.5, LAT0 = -89.5, NODATA = 32767;
  const NLAND = 32767;

  /* ------------------------------------------------------------ 变量定义 */
  const VARS = {
    sst:    { name: '海表温度 SST', unit: '°C', cmap: 'turbo', dec: 1, need: 'ts', kind: 'scalar' },
    sss:    { name: '海表盐度 SSS', unit: 'PSU', cmap: 'viridis', dec: 2, need: 'ts', kind: 'scalar' },
    mld:    { name: '混合层深度 MLD', unit: 'm', cmap: 'parula', dec: 0, need: 'ts', kind: 'scalar' },
    hc300:  { name: '0–300 m 平均温度', unit: '°C', cmap: 'inferno', dec: 1, need: 'ts', kind: 'scalar' },
    c0:     { name: '表层声速 c₀', unit: 'm/s', cmap: 'ocean', dec: 0, need: 'ts', kind: 'scalar' },
    sofar:  { name: '声道轴深度（SOFAR）', unit: 'm', cmap: 'ocean', dec: 0, need: 'ts', kind: 'scalar' },
    thermo: { name: '温跃层深度', unit: 'm', cmap: 'jet', dec: 0, need: 'ts', kind: 'scalar' },
    speed:  { name: '表层流速 |V|', unit: 'm/s', cmap: 'turbo', dec: 2, need: 'cur', kind: 'vector' },
    vort:   { name: '相对涡度 ζ', unit: '10⁻⁶ s⁻¹', cmap: 'jet', dec: 1, need: 'cur', kind: 'vector' },
    eke:    { name: '涡动能 EKE', unit: 'cm²/s²', cmap: 'inferno', dec: 1, need: 'cur12', kind: 'vector' }
  };
  const MONTH_NAMES = ['1 月', '2 月', '3 月', '4 月', '5 月', '6 月', '7 月', '8 月', '9 月', '10 月', '11 月', '12 月'];
  /* 显示色带范围（数据超出部分饱和着色；鼠标读数仍是真值）——按行业习惯取常用区间 */
  const DISP = {
    sst: [-2, 32], sss: [30, 38.5], mld: [0, 800], hc300: [-2, 28],
    c0: [1420, 1555], sofar: [0, 1400], thermo: [0, 600],
    speed: [0, 1.2], vort: [-5, 5], eke: [0, 1000]
  };

  /* ------------------------------------------------------------ 状态 */
  const S = {
    inited: false, ready: false,
    varKey: 'sst', month: 7, mode: 'map', contour: true,   // V5.3：方式只剩 map / vec（垂向剖面与三维切片已移除）
    pick: { lon: 114, lat: 18 },
    view: null,                          // V5.3：视图窗口 {lon0,lon1,lat0,lat1}，null = 全球（滚轮缩放 / 拖动平移 / 双击复位）
    vectors: true,
    playing: false, timer: null,
    loading: 0,                          // 正在加载的月数
    msg: ''
  };
  OC.state = S;

  /* ------------------------------------------------------------ 数据缓存 */
  const fieldCache = new Map();         // "var|month" → {d:Float32Array,min,max,unit,name,cmap}
  const curCache = {};                  // month → {u:Float32Array, v:Float32Array}（1° 全球）
  const monthLoaded = { t: {}, s: {} };
  let ekeCache = null;

  const idx = (j, i) => j * NLON + i;   // 2D 场索引
  /** 全局状态（app.js 里的 ST，别名为 window.OAS_STATE）——用于叠加仿真区域框 */
  function st() { return window.OAS_STATE || OAS.state || null; }
  const latOf = j => LAT0 + j;
  const lonOf = i => LON0 + i;
  const jOf = lat => U().clamp(Math.round(lat - LAT0), 0, NLAT - 1);
  function iOfLon(lon) {                // -179.5..179.5 网格
    let l = lon;
    while (l < LON0) l += 360;
    while (l > LON0 + 359) l -= 360;
    return U().clamp(Math.round(l - LON0), 0, NLON - 1);
  }

  /* ------------------------------------------------------------ WOA / 流场加载 */
  function needMonths(v, m) {
    const spec = VARS[v];
    if (spec.need === 'cur') return { t: false, s: false, cur: [m] };
    if (spec.need === 'cur12') return { t: false, s: false, cur: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] };
    return { t: true, s: true, cur: [] };
  }
  function ensureMonth(v, m, cb) {
    const nd = needMonths(v, m);
    let pend = 0;
    const done = () => { if (--pend <= 0) cb(true); };
    if (nd.t && !monthLoaded.t[m]) { pend++; E().woaEnsure('t', m, ok => { monthLoaded.t[m] = !!ok; done(); }); }
    if (nd.s && !monthLoaded.s[m]) { pend++; E().woaEnsure('s', m, ok => { monthLoaded.s[m] = !!ok; done(); }); }
    if (nd.cur.length) { for (const mm of nd.cur) if (!curCache[mm]) { pend++; ensureCur(mm, done); } }
    if (pend === 0) cb(true);
  }
  function monthHas(v, m) {
    const nd = needMonths(v, m);
    if (nd.t && !monthLoaded.t[m]) return false;
    if (nd.s && !monthLoaded.s[m]) return false;
    for (const mm of nd.cur) if (!curCache[mm]) return false;
    return true;
  }
  function ensureCur(m, cb) {
    const src = (OAS.OceanCur || {}).months || [];
    const rec = src[m - 1];
    const pako = window.pako || (OAS.pako);
    if (!rec) { cb(false); return; }
    const dec = b64 => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const raw = pako.inflate(bytes);
      const i16 = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
      const f = new Float32Array(NLON * NLAT);
      for (let i = 0; i < f.length; i++) f[i] = i16[i] === NODATA ? NaN : i16[i] / 1000;
      return f;
    };
    try { curCache[m] = { u: dec(rec.u), v: dec(rec.v) }; cb(true); }
    catch (e) { console.warn('[ocean] 流场解码失败：' + e.message); cb(false); }
  }

  /* ------------------------------------------------------------ 场构建（含派生量） */
  function tLayer(m) { return E().woaLayer('t', m); }
  function sLayer(m) { return E().woaLayer('s', m); }

  function buildScalar(v, m) {
    const vt = tLayer(m), vs = sLayer(m);
    if (!vt || !vs) return null;
    const rec = vt.rec, nz = rec.nz, gT = vt.g, gS = vs.g;
    const dep = rec.depth;
    const out = new Float32Array(NLON * NLAT).fill(NaN);
    const T = (k, j, i) => { const q = gT[(k * NLAT + j) * NLON + i]; return q === NODATA ? NaN : q / 100; };
    const Sf = (k, j, i) => { const q = gS[(k * NLAT + j) * NLON + i]; return q === NODATA ? NaN : q / 100; };
    for (let j = 0; j < NLAT; j++) {
      for (let i = 0; i < NLON; i++) {
        const o = idx(j, i);
        if (v === 'sst') { out[o] = T(0, j, i); continue; }
        if (v === 'sss') { out[o] = Sf(0, j, i); continue; }
        if (v === 'c0') {
          const t0 = T(0, j, i), s0 = Sf(0, j, i);
          out[o] = (isFinite(t0) && isFinite(s0)) ? E().mackenzie(t0, s0, 0) : NaN;
          continue;
        }
        if (v === 'mld') {
          const t0 = T(1, j, i);               // 5 m 参考
          if (!isFinite(t0)) { out[o] = NaN; continue; }
          let found = NaN;
          for (let k = 2; k < nz && dep[k] <= 1500; k++) {
            const tk = T(k, j, i);
            if (!isFinite(tk)) break;
            if (tk < t0 - 0.5) {
              const tp = T(k - 1, j, i);
              const w = (tp - (t0 - 0.5)) / Math.max(1e-6, tp - tk);
              found = dep[k - 1] + w * (dep[k] - dep[k - 1]);
              break;
            }
          }
          out[o] = found;
          continue;
        }
        if (v === 'hc300') {                   // 0–300 m 平均温度（∫T dz / 300）
          let acc = 0, zPrev = 0, tPrev = T(0, j, i);
          if (!isFinite(tPrev)) { out[o] = NaN; continue; }
          let ok = true;
          for (let k = 1; k < nz; k++) {
            const z = dep[k], tk = T(k, j, i);
            if (!isFinite(tk)) { ok = false; break; }
            if (z >= 300) {
              const w = (300 - zPrev) / Math.max(1e-6, z - zPrev);
              acc += 0.5 * (tPrev + (tPrev + w * (tk - tPrev))) * (300 - zPrev);
              zPrev = 300; tPrev = tPrev + w * (tk - tPrev);
              break;
            }
            acc += 0.5 * (tPrev + tk) * (z - zPrev);
            zPrev = z; tPrev = tk;
          }
          out[o] = ok ? acc / Math.max(1, zPrev) : NaN;
          continue;
        }
        if (v === 'sofar') {                   // 声道轴：c(z) 最小值所在深度（0–2000 m）
          let cMin = Infinity, zMin = NaN;
          for (let k = 0; k < nz && dep[k] <= 1500; k++) {
            const tk = T(k, j, i), sk = Sf(k, j, i);
            if (!isFinite(tk) || !isFinite(sk)) break;
            const c = E().mackenzie(tk, sk, dep[k]);
            if (c < cMin) { cMin = c; zMin = dep[k]; }
          }
          out[o] = (zMin > 15 && zMin < 1500) ? zMin : NaN;   // 表层即最小 / 越界 → 无声道轴
          continue;
        }
        if (v === 'thermo') {                  // 温跃层：N² 最大值深度（10–1000 m）
          let n2max = -1, zMax = NaN, prevRho = null, prevZ = 0;
          for (let k = 0; k < nz && dep[k] <= 1000; k++) {
            const tk = T(k, j, i), sk = Sf(k, j, i);
            if (!isFinite(tk) || !isFinite(sk)) break;
            const rho = E().density(tk, sk, dep[k]);
            if (prevRho !== null && dep[k] > 10) {
              const dz = Math.max(1e-6, dep[k] - prevZ);
              const n2 = 9.81 / 1025 * (rho - prevRho) / dz;
              if (n2 > n2max) { n2max = n2; zMax = 0.5 * (dep[k] + prevZ); }
            }
            prevRho = rho; prevZ = dep[k];
          }
          out[o] = n2max > 0 ? zMax : NaN;
          continue;
        }
      }
    }
    return out;
  }

  function buildCurrentField(v, m) {
    if (v === 'eke') return ekeField();
    const c = curCache[m];
    if (!c) return null;
    const out = new Float32Array(NLON * NLAT).fill(NaN);
    if (v === 'speed') {
      for (let q = 0; q < out.length; q++) {
        const u = c.u[q], vv = c.v[q];
        out[q] = (isFinite(u) && isFinite(vv)) ? Math.hypot(u, vv) : NaN;
      }
      return out;
    }
    // 相对涡度 ζ = ∂v/∂x − ∂u/∂y（中心差分，经向周期，纬向单边）
    for (let j = 0; j < NLAT; j++) {
      const lat = latOf(j), dy = 110540;
      for (let i = 0; i < NLON; i++) {
        const im = (i - 1 + NLON) % NLON, ip = (i + 1) % NLON;
        const jm = Math.max(0, j - 1), jp = Math.min(NLAT - 1, j + 1);
        const dx = 111320 * Math.max(0.05, Math.cos(U().deg2rad(lat)));
        const vE = c.v[idx(j, ip)], vW = c.v[idx(j, im)];
        const uN = c.u[idx(jp, i)], uS = c.u[idx(jm, i)];
        if (![vE, vW, uN, uS].every(isFinite)) continue;
        out[idx(j, i)] = ((vE - vW) / (2 * dx) - (uN - uS) / (2 * dy)) * 1e6;   // → 10⁻⁶ s⁻¹
      }
    }
    return out;
  }

  function ekeField() {                    // 涡动能 = 12 个月 (σu²+σv²)/2（cm²/s²）
    if (ekeCache) return ekeCache;
    for (let m = 1; m <= 12; m++) if (!curCache[m]) return null;
    const out = new Float32Array(NLON * NLAT).fill(NaN);
    const inv = 1 / 12;
    for (let q = 0; q < out.length; q++) {
      let su = 0, sv = 0, su2 = 0, sv2 = 0, n = 0;
      for (let m = 1; m <= 12; m++) {
        const u = curCache[m].u[q], v = curCache[m].v[q];
        if (!isFinite(u) || !isFinite(v)) continue;
        su += u; sv += v; su2 += u * u; sv2 += v * v; n++;
      }
      if (n < 10) continue;
      const vu = su2 / n - (su / n) * (su / n);
      const vv = sv2 / n - (sv / n) * (sv / n);
      out[q] = Math.max(0, (vu + vv) / 2) * 1e4;
    }
    ekeCache = out;
    return out;
  }

  function field(v, m) {
    const key = v + '|' + m;
    if (fieldCache.has(key)) return fieldCache.get(key);
    const spec = VARS[v];
    let d = null;
    if (spec.need === 'cur' || spec.need === 'cur12') d = buildCurrentField(v, m);
    else d = buildScalar(v, m);
    if (!d) return null;
    let mn = Infinity, mx = -Infinity;
    for (let q = 0; q < d.length; q++) {
      const x = d[q];
      if (!isFinite(x)) continue;
      if (x < mn) mn = x;
      if (x > mx) mx = x;
    }
    if (!isFinite(mn)) { mn = 0; mx = 1; }
    // 色带区间：DISP 给定则取交集（超出者饱和）
    let lo = mn, hi = mx;
    const rng = DISP[v];
    if (rng) { lo = Math.max(mn, rng[0]); hi = Math.min(mx, rng[1]); }
    if (!(hi > lo)) { lo = mn; hi = mx; }
    const rec = {
      d, min: lo, max: hi, rawMin: mn, rawMax: mx,
      clipLo: rng ? mn < lo - 1e-9 : false, clipHi: rng ? mx > hi + 1e-9 : false,
      name: spec.name, unit: spec.unit, cmap: spec.cmap, dec: spec.dec
    };
    fieldCache.set(key, rec);
    return rec;
  }

  /* ------------------------------------------------------------ DOM / 画布 */
  const el = {};
  let cv = null, ctx = null, dpr = 1, W = 0, H = 0;
  let off = null, offCtx = null;         // 360×180 栅格缓存
  const mapRect = { x: 0, y: 0, w: 0, h: 0 };

  function init() {
    if (S.inited) return;
    el.pane = document.getElementById('pane-ocean');
    if (!el.pane) return;
    cv = document.getElementById('oceanCanvas');
    ctx = cv.getContext('2d');
    off = document.createElement('canvas'); off.width = NLON; off.height = NLAT;
    offCtx = off.getContext('2d');
    el.var = document.getElementById('sel-oc-var');
    el.mode = document.getElementById('sel-oc-mode');
    el.month = document.getElementById('oc-month');
    el.monthOut = document.getElementById('oc-month-out');
    el.play = document.getElementById('btn-oc-play');
    el.contour = document.getElementById('btn-oc-contour');
    el.hud = document.getElementById('ocean-hud');
    el.cbarTitle = document.getElementById('oc-cbar-title');
    el.cbarBar = document.getElementById('oc-cbar-bar');
    el.cbarMax = document.getElementById('oc-cbar-max');
    el.cbarMin = document.getElementById('oc-cbar-min');
    el.prof = document.getElementById('oc-prof');
    el.profTitle = document.getElementById('oc-prof-title');
    el.ts = document.getElementById('oc-ts');
    el.tsTitle = document.getElementById('oc-ts-title');

    // ---- 下拉项由 VARS 自动生成（避免 HTML 与 JS 两处维护） ----
    if (el.var && el.var.options.length === 0) {
      Object.keys(VARS).forEach(k => {
        const o = document.createElement('option');
        o.value = k; o.textContent = VARS[k].name + '（' + VARS[k].unit + '）';
        el.var.appendChild(o);
      });
      el.var.value = S.varKey;
    }

    if (el.var) el.var.onchange = () => { S.varKey = el.var.value; ensureAndDraw(); };
    if (el.mode) el.mode.onchange = () => {
      S.mode = el.mode.value;
      // V5.3：矢量模式需要 GODAS 表层流——当前要素若只载了温盐（如 SST），先补载当月流场再重绘
      if (S.mode === 'vec' && !curCache[S.month]) ensureCur(S.month, () => { syncButtons(); redraw(); });
      ensureAndDraw();
    };
    if (el.month) el.month.oninput = () => {
      S.month = U().clamp(+el.month.value, 1, 12);
      if (el.monthOut) el.monthOut.textContent = MONTH_NAMES[S.month - 1];
      ensureAndDraw();
    };
    if (el.play) el.play.onclick = togglePlay;
    if (el.contour) el.contour.onclick = () => { S.contour = !S.contour; syncButtons(); redraw(); };

    // 工具条：定位仿真海域 / 导出 PNG
    const bLoc = document.getElementById('btn-oc-locate');
    if (bLoc) bLoc.onclick = () => {
      const ST = st(), R = ST && ST.region;
      if (!R) { if (U().log) U().log('海洋环境', '尚未确认仿真区域，无法定位'); return; }
      S.pick = { lon: +(0.5 * (R.lonMin + R.lonMax)).toFixed(2), lat: +(0.5 * (R.latMin + R.latMax)).toFixed(2) };
      drawSidePanels(); redraw();
      if (U().log) U().log('海洋环境', '取点定位到仿真区域中心 ' + S.pick.lon + '°E ' + S.pick.lat + '°N');
    };
    /* V6.3：#btn-oc-reset 已随 V5.3 三维切片一并从 HTML 删除，这里不再需要运行期移除壳。 */
    const bSnap = document.getElementById('btn-oc-snap');
    if (bSnap) bSnap.onclick = () => {
      const name = 'ocean-env_' + S.varKey + '_' + S.month + 'M.png';
      U().download(name, cv.toDataURL('image/png').split(',')[1]);
      if (U().log) U().log('海洋环境', '导出视图 ' + name);
    };

    // 地图交互：滚轮缩放 / 拖动平移 / 双击复位 / 单击取点（V5.3）+ 悬停读数
    const WORLD = { lon0: -180, lon1: 180, lat0: -90, lat1: 90 };
    const MIN_SPAN = 2;                    // 最小视图窗口（度）——数据为 1° 格，再深取数无意义
    const clampWin = (a0, a1, lo, hi) => {
      if (a1 - a0 > hi - lo) return [lo, hi];
      if (a0 < lo) { a1 += lo - a0; a0 = lo; }
      if (a1 > hi) { a0 -= a1 - hi; a1 = hi; }
      return [a0, a1];
    };
    let pan = null;                        // {cx, cy, view, moved}
    cv.style.cursor = 'grab';
    cv.title = '滚轮缩放（以光标为中心）· 拖动平移 · 双击复位 · 单击取点';
    cv.addEventListener('wheel', ev => {
      ev.preventDefault();
      const p = pickAt(ev);
      if (!p) return;
      const k = ev.deltaY > 0 ? 1.3 : 1 / 1.3;
      const V0 = S.view || WORLD;
      let w0 = clampWin(p.lon - (p.lon - V0.lon0) * k, p.lon + (V0.lon1 - p.lon) * k, WORLD.lon0, WORLD.lon1);
      let w1 = clampWin(p.lat - (p.lat - V0.lat0) * k, p.lat + (V0.lat1 - p.lat) * k, WORLD.lat0, WORLD.lat1);
      if (w0[1] - w0[0] < MIN_SPAN || w1[1] - w1[0] < MIN_SPAN) return;   // 已到最小窗口，不再放大
      S.view = { lon0: w0[0], lon1: w0[1], lat0: w1[0], lat1: w1[1] };
      redraw();
    }, { passive: false });
    cv.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 || !pickAt(ev)) return;
      pan = { cx: ev.clientX, cy: ev.clientY, view: S.view ? Object.assign({}, S.view) : null, moved: false };
      cv.style.cursor = 'grabbing';
    });
    window.addEventListener('pointermove', ev => {
      if (!pan) return;
      const dx = ev.clientX - pan.cx, dy = ev.clientY - pan.cy;
      if (!pan.moved && Math.hypot(dx, dy) < 4) return;                   // 位移小于阈值不算拖动
      pan.moved = true;
      const m = mapRect;
      const V0 = pan.view || WORLD;
      const wl = clampWin(V0.lon0 - dx * (V0.lon1 - V0.lon0) / m.w, V0.lon1 - dx * (V0.lon1 - V0.lon0) / m.w, WORLD.lon0, WORLD.lon1);
      const wa = clampWin(V0.lat0 + dy * (V0.lat1 - V0.lat0) / m.h, V0.lat1 + dy * (V0.lat1 - V0.lat0) / m.h, WORLD.lat0, WORLD.lat1);
      S.view = { lon0: wl[0], lon1: wl[1], lat0: wa[0], lat1: wa[1] };
      redraw();
    });
    window.addEventListener('pointerup', ev => {
      if (!pan) return;
      const moved = pan.moved;
      pan = null;
      cv.style.cursor = 'grab';
      if (moved) return;                     // 拖动平移结束不触发取点
      const p = pickAt(ev);
      if (!p) return;
      S.pick = p;
      drawSidePanels();
      redraw();
      if (OAS.UI && U().log) U().log('海洋环境', '取点 ' + p.lon.toFixed(2) + '°E ' + p.lat.toFixed(2) + '°N');
    });
    cv.addEventListener('dblclick', () => {
      if (S.view) { S.view = null; redraw(); if (U().log) U().log('海洋环境', '视图复位到全球'); }
    });
    cv.addEventListener('mousemove', ev => {
      const p = pickAt(ev);
      if (!p || !el.hud) return;
      const f = field(S.varKey, S.month);
      let txt = p.lon.toFixed(2) + '°E ' + p.lat.toFixed(2) + '°N';
      if (f) {
        const q = f.d[idx(jOf(p.lat), iOfLon(p.lon))];
        txt += ' · ' + (isFinite(q) ? q.toFixed(VARS[S.varKey].dec) + ' ' + f.unit : '陆地 / 无数据');
      }
      if (S.mode === 'vec' || VARS[S.varKey].kind === 'vector') {
        const c = curCache[S.month];
        if (c) {
          const u = c.u[idx(jOf(p.lat), iOfLon(p.lon))], v = c.v[idx(jOf(p.lat), iOfLon(p.lon))];
          if (isFinite(u) && isFinite(v)) {
            const dirs = ['东', '东北', '北', '西北', '西', '西南', '南', '东南'];
            const deg = (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;
            txt += ' · 流 ' + Math.hypot(u, v).toFixed(2) + ' m/s 向' + dirs[Math.round(deg / 45) % 8];
          }
        }
      }
      el.hud.textContent = txt;
    });
    S.inited = true;
    syncButtons();
    if (el.month) { el.month.value = S.month; }
    if (el.monthOut) el.monthOut.textContent = MONTH_NAMES[S.month - 1];
  }

  /** 画布事件坐标 → 当前视图窗口下的经纬度（V5.3：支持缩放 / 平移） */
  function pickAt(ev) {
    const r = cv.getBoundingClientRect();
    const x = (ev.clientX - r.left) * (W / Math.max(1, r.width));
    const y = (ev.clientY - r.top) * (H / Math.max(1, r.height));
    const m = mapRect;
    if (x < m.x || x > m.x + m.w || y < m.y || y > m.y + m.h) return null;
    const V = S.view || { lon0: -180, lon1: 180, lat0: -90, lat1: 90 };
    const lon = V.lon0 + (x - m.x) / m.w * (V.lon1 - V.lon0);
    const lat = V.lat1 - (y - m.y) / m.h * (V.lat1 - V.lat0);
    return { lon: +lon.toFixed(2), lat: +lat.toFixed(2) };
  }

  function syncButtons() {
    if (el.contour) el.contour.classList.toggle('on', S.contour);
    if (el.play) { el.play.classList.toggle('on', S.playing); el.play.textContent = S.playing ? '⏸ 暂停' : '▶ 播放'; }
  }

  /* ------------------------------------------------------------ 尺寸 */
  function resize() {
    init();
    if (!cv) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(320, cv.clientWidth), h = Math.max(220, cv.clientHeight);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    W = w; H = h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* ------------------------------------------------------------ 主入口 */
  function ensureAndDraw() {
    init();
    const want = S.varKey, m = S.month;
    const spec = VARS[want];
    if (!spec) return;
    S.msg = '正在加载 ' + MONTH_NAMES[m - 1] + ' 数据…';
    if (el.hud) el.hud.textContent = S.msg;
    ensureMonth(want, m, ok => {
      if (!ok) { S.msg = '数据加载失败'; if (el.hud) el.hud.textContent = S.msg; return; }
      S.msg = '';
      redraw();
    });
  }

  function redraw() {
    init();
    if (!cv) return;
    resize();
    drawMap();
    drawSidePanels();
    updateCbar();
  }

  /* ------------------------------------------------------------ 色带 */
  function colorFor(f, v) {
    const t = (v - f.min) / Math.max(1e-9, f.max - f.min);
    return PL().colorAt(f.cmap, t);
  }
  function updateCbar() {
    const f = field(S.varKey, S.month);
    if (!f || !el.cbarBar) return;
    const cmap = f.cmap;
    const lo = f.min, hi = f.max;
    const dec = f.dec;
    const stops = [];
    for (let i = 0; i <= 10; i++) stops.push(PL().rgb(PL().colorAt(cmap, i / 10)));
    el.cbarBar.style.background = 'linear-gradient(90deg,' + stops.join(',') + ')';
    if (el.cbarTitle) {
      el.cbarTitle.textContent = f.name + '（' + f.unit + '） · ' + MONTH_NAMES[S.month - 1];
    }
    if (el.cbarMax) el.cbarMax.textContent = (f.clipHi ? '≥' : '') + hi.toFixed(dec);
    if (el.cbarMin) el.cbarMin.textContent = (f.clipLo ? '≤' : '') + lo.toFixed(dec);
  }

  /* ------------------------------------------------------------ 全球填色图 + 等值线 + 矢量 */
  const themeColors = () => {
    const dark = document.documentElement.getAttribute('data-theme') !== 'light';
    return {
      dark,
      oceanBg: dark ? '#0a1420' : '#dceaf5',
      land: dark ? '#1b2a36' : '#e8eef2',
      coast: dark ? 'rgba(150,180,205,0.75)' : 'rgba(90,120,145,0.85)',
      grid: dark ? 'rgba(120,150,175,0.16)' : 'rgba(90,120,145,0.18)',
      text: dark ? '#9fb4c6' : '#4a5d70',
      contour: dark ? 'rgba(240,248,255,0.55)' : 'rgba(20,40,60,0.45)',
      vec: dark ? '#f2f7fb' : '#102a3c',
      pick: dark ? '#ffb86b' : '#c05621',
      region: dark ? '#ffd166' : '#b8860b'
    };
  };

  function drawMap() {
    const T = themeColors();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = T.oceanBg; ctx.fillRect(0, 0, W, H);
    const w = Math.min(W, H * 2), h = w / 2;
    mapRect.x = (W - w) / 2; mapRect.y = (H - h) / 2; mapRect.w = w; mapRect.h = h;
    if (w < 10) return;

    const f = field(S.varKey, S.month);
    // V5.3：视图窗口（S.view = null 时为全球）——滚轮缩放 / 拖动平移后所有图层按窗口映射
    const V = S.view || { lon0: -180, lon1: 180, lat0: -90, lat1: 90 };
    const spanLon = V.lon1 - V.lon0, spanLat = V.lat1 - V.lat0;
    const X = lon => mapRect.x + (lon - V.lon0) / spanLon * mapRect.w;
    const Y = lat => mapRect.y + (V.lat1 - lat) / spanLat * mapRect.h;

    // ① 栅格（ImageData 360×180 → 平滑放大；缩放时只取样窗口对应的源子矩形）
    if (f) {
      const img = offCtx.createImageData(NLON, NLAT);
      const px = img.data;
      for (let j = 0; j < NLAT; j++) {
        const row = NLAT - 1 - j;                  // 图像行 0 = 北
        for (let i = 0; i < NLON; i++) {
          const v = f.d[idx(j, i)];
          const o = (row * NLON + i) * 4;
          if (!isFinite(v)) { px[o + 3] = 0; continue; }
          const c = colorFor(f, v);
          px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 235;
        }
      }
      offCtx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      const sx = (V.lon0 + 180) / 360 * NLON, sw = spanLon / 360 * NLON;
      const sy = (90 - V.lat1) / 180 * NLAT, sh = spanLat / 180 * NLAT;
      ctx.drawImage(off, sx, sy, sw, sh, mapRect.x, mapRect.y, mapRect.w, mapRect.h);
    }

    // ② 陆地底衬（无数据格 → 陆地色；缩放后只遍历可见格、格宽按映射实测）
    ctx.save();
    ctx.globalAlpha = 0.55; ctx.fillStyle = T.land;
    const i0 = Math.max(0, Math.floor(V.lon0 - LON0 + 0.5)), i1 = Math.min(NLON - 1, Math.ceil(V.lon1 - LON0 - 0.5));
    const j0 = Math.max(0, Math.floor(V.lat0 - LAT0 + 0.5)), j1 = Math.min(NLAT - 1, Math.ceil(V.lat1 - LAT0 - 0.5));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const v = f ? f.d[idx(j, i)] : NaN;
        if (isFinite(v)) continue;
        const x = X(lonOf(i) - 0.5), y = Y(latOf(j) + 0.5);
        ctx.fillRect(x, y, X(lonOf(i) + 0.5) - x + 1, Y(latOf(j) - 0.5) - y + 1);
      }
    }
    ctx.restore();

    // ③ 等值线（marching squares）
    if (f && S.contour) drawContours(f, X, Y, T);

    // ④ 海岸线
    drawCoast(X, Y, T);

    // ⑤ 经纬网（V5.3：步距随缩放级别自适应；细步距时标注带小数）
    const stepLon = niceStep(spanLon / 8), stepLat = niceStep(spanLat / 5);
    const lonFmt = v => {
      if (Math.abs(v) < stepLon / 2) return '0°';
      return Math.abs(v).toFixed(stepLon < 1 ? 1 : 0) + (v > 0 ? 'E' : 'W');
    };
    const latFmt = v => Math.abs(v).toFixed(stepLat < 1 ? 1 : 0) + (v >= 0 ? 'N' : 'S');
    ctx.strokeStyle = T.grid; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let lon = Math.ceil(V.lon0 / stepLon) * stepLon; lon <= V.lon1; lon += stepLon) { ctx.moveTo(X(lon), mapRect.y); ctx.lineTo(X(lon), mapRect.y + mapRect.h); }
    for (let lat = Math.ceil(V.lat0 / stepLat) * stepLat; lat <= V.lat1; lat += stepLat) { ctx.moveTo(mapRect.x, Y(lat)); ctx.lineTo(mapRect.x + mapRect.w, Y(lat)); }
    ctx.stroke();
    ctx.fillStyle = T.text; ctx.font = '11px "Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center';
    for (let lon = Math.ceil(V.lon0 / stepLon) * stepLon; lon <= V.lon1; lon += stepLon) ctx.fillText(lonFmt(lon), X(lon), mapRect.y + mapRect.h - 5);
    ctx.textAlign = 'right';
    for (let lat = Math.ceil(V.lat0 / stepLat) * stepLat; lat <= V.lat1; lat += stepLat) ctx.fillText(latFmt(lat), mapRect.x - 4, Y(lat) + 4);

    // ⑥ 矢量箭头（流速 / 涡度 / EKE 或强制箭头图）
    if ((S.mode === 'vec' || VARS[S.varKey].kind === 'vector') && curCache[S.month]) drawVectors(f, X, Y, T);

    // ⑦ 仿真区域框 + 取点
    const ST = st();
    if (ST && ST.region) {
      const R = ST.region;
      ctx.setLineDash([5, 4]); ctx.strokeStyle = T.region; ctx.lineWidth = 1.6;
      ctx.strokeRect(X(R.lonMin), Y(R.latMax), X(R.lonMax) - X(R.lonMin), Y(R.latMin) - Y(R.latMax));
      ctx.setLineDash([]);
      ctx.fillStyle = T.region; ctx.font = '11px "Microsoft YaHei"'; ctx.textAlign = 'left';
      ctx.fillText('仿真区域', X(R.lonMin) + 4, Y(R.latMax) - 4);
    }
    const px = X(S.pick.lon), py = Y(S.pick.lat);
    ctx.strokeStyle = T.pick; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px - 9, py); ctx.lineTo(px + 9, py); ctx.moveTo(px, py - 9); ctx.lineTo(px, py + 9); ctx.stroke();

    ctx.fillStyle = T.text; ctx.font = '11px "Microsoft YaHei"'; ctx.textAlign = 'left';
    ctx.fillText('取点 ' + S.pick.lon.toFixed(2) + '°E ' + S.pick.lat.toFixed(2) + '°N' +
      (S.view ? ' · ⤢ ' + V.lon0.toFixed(1) + '~' + V.lon1.toFixed(1) + '°E，' + V.lat0.toFixed(1) + '~' + V.lat1.toFixed(1) + '°N · 双击复位'
              : ' · 滚轮缩放 / 拖动平移 / 双击复位'), mapRect.x + 6, mapRect.y + 14);
  }

  function drawContours(f, X, Y, T) {
    const nLev = 6;
    const lo = f.min, hi = f.max;
    if (!(hi > lo)) return;
    const levels = [];
    const step = niceStep((hi - lo) / nLev);
    for (let v = Math.ceil(lo / step) * step; v < hi; v += step) levels.push(v);
    const V = S.view || { lon0: -180, lon1: 180, lat0: -90, lat1: 90 };   // 视口裁剪用
    ctx.strokeStyle = T.contour; ctx.lineWidth = 0.9;
    const d = f.d;
    // V5.3：格点索引 → 经纬度 → 视图映射（旧版按满幅比例 cw/ch，缩放后等值线错位）
    const GX = gx => X(LON0 + gx), GY = gy => Y(LAT0 + gy);
    for (const lev of levels) {
      ctx.beginPath();
      for (let j = 0; j < NLAT - 1; j++) {
        if (LAT0 + j + 1 < V.lat0 || LAT0 + j > V.lat1) continue;     // 视口外整行跳过
        for (let i = 0; i < NLON - 1; i++) {
          if (LON0 + i + 1 < V.lon0 || LON0 + i > V.lon1) continue;
          const v00 = d[idx(j, i)], v10 = d[idx(j, i + 1)], v01 = d[idx(j + 1, i)], v11 = d[idx(j + 1, i + 1)];
          if (![v00, v10, v01, v11].every(isFinite)) continue;
          const seg = [];
          if ((v00 - lev) * (v10 - lev) < 0) seg.push([i + (lev - v00) / (v10 - v00), j]);
          if ((v10 - lev) * (v11 - lev) < 0) seg.push([i + 1, j + (lev - v10) / (v11 - v10)]);
          if ((v11 - lev) * (v01 - lev) < 0) seg.push([i + 1 - (lev - v11) / (v01 - v11), j + 1]);
          if ((v01 - lev) * (v00 - lev) < 0) seg.push([i, j + 1 - (lev - v01) / (v00 - v01)]);
          if (seg.length < 2) continue;
          const x0 = GX(seg[0][0]), y0 = GY(seg[0][1]);
          const x1 = GX(seg[1][0]), y1 = GY(seg[1][1]);
          ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
        }
      }
      ctx.stroke();
    }
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, raw))));
    const r = raw / p;
    const m = r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10;
    return m * p;
  }

  function drawCoast(X, Y, T) {
    const C = OAS.Coastline || {};
    const rings = C.coarse || [];
    ctx.strokeStyle = T.coast; ctx.lineWidth = 1;
    ctx.beginPath();
    for (const ring of rings) {
      if (!ring || ring.length < 4) continue;
      for (let k = 0; k < ring.length; k += 2) {
        const lon = ring[k], lat = ring[k + 1];
        const x = X(lon), y = Y(lat);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  function drawVectors(f, X, Y, T) {
    const c = curCache[S.month];
    if (!c) return;
    // V5.3：随视图缩放自适应加密（全球每 6° 一支 → 深缩放时 0.25° 一支），只画可见范围
    const V = S.view || { lon0: -180, lon1: 180, lat0: -90, lat1: 90 };
    const sLon = V.lon1 - V.lon0, sLat = V.lat1 - V.lat0;
    const stp = sLon > 120 ? 6 : sLon > 60 ? 3 : sLon > 25 ? 1.5 : sLon > 10 ? 0.5 : 0.25;
    let vmax = 0.05;
    for (let q = 0; q < c.u.length; q++) { const s = Math.hypot(c.u[q], c.v[q]); if (isFinite(s) && s > vmax) vmax = s; }
    const cellW = mapRect.w * stp / sLon, cellH = mapRect.h * stp / sLat;
    const len = Math.min(cellW, cellH) * 0.95;
    ctx.strokeStyle = T.vec; ctx.fillStyle = T.vec; ctx.lineWidth = 1.1;
    for (let lat = Math.ceil(V.lat0 / stp) * stp; lat <= V.lat1; lat += stp) {
      for (let lon = Math.ceil(V.lon0 / stp) * stp; lon <= V.lon1; lon += stp) {
        const j = jOf(lat), i = iOfLon(lon);
        const u = c.u[idx(j, i)], v = c.v[idx(j, i)];
        if (!isFinite(u) || !isFinite(v)) continue;
        const sp = Math.hypot(u, v);
        if (sp < 0.008) continue;
        const k = Math.min(1, sp / vmax * 1.35);
        const L = Math.max(2.5, len * k);
        const x = X(lon), y = Y(lat);
        const dx = (u / sp) * L, dy = -(v / sp) * L;      // 屏幕 y 向下
        ctx.beginPath();
        ctx.moveTo(x - dx / 2, y - dy / 2);
        ctx.lineTo(x + dx / 2, y + dy / 2);
        ctx.stroke();
        const ah = Math.max(2, L * 0.35), ang = Math.atan2(dy, dx);
        ctx.beginPath();
        ctx.moveTo(x + dx / 2, y + dy / 2);
        ctx.lineTo(x + dx / 2 - ah * Math.cos(ang - 0.42), y + dy / 2 - ah * Math.sin(ang - 0.42));
        ctx.lineTo(x + dx / 2 - ah * Math.cos(ang + 0.42), y + dy / 2 - ah * Math.sin(ang + 0.42));
        ctx.closePath(); ctx.fill();
      }
    }
  }

  /* ------------------------------------------------------------ 右侧小图：剖面 + 时间序列 */
  function drawSidePanels() {
    drawProfile();
    drawTimeSeries();
  }

  function prepCanvas(c) {
    if (!c) return null;
    const d2 = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(120, c.clientWidth), h = Math.max(90, c.clientHeight);
    if (c.width !== Math.round(w * d2) || c.height !== Math.round(h * d2)) { c.width = Math.round(w * d2); c.height = Math.round(h * d2); }
    const g = c.getContext('2d');
    g.setTransform(d2, 0, 0, d2, 0, 0);
    return { ctx: g, w, h };
  }

  function drawProfile() {
    const T = themeColors();
    const p = prepCanvas(el.prof);
    if (!p) return;
    const { ctx: g, w, h } = p;
    g.clearRect(0, 0, w, h);
    const vt = tLayer(S.month), vs = sLayer(S.month);
    if (el.profTitle) el.profTitle.textContent = S.pick.lon.toFixed(1) + '°E ' + S.pick.lat.toFixed(1) + '°N · ' + MONTH_NAMES[S.month - 1];
    if (!vt || !vs) { g.fillStyle = T.text; g.font = '11px "Microsoft YaHei"'; g.fillText('数据加载中…', 8, 18); return; }
    let prof = null;
    try { prof = E().woaInterp(S.pick.lon, S.pick.lat, S.month); } catch (e) { prof = null; }
    if (!prof) { g.fillStyle = T.text; g.font = '11px "Microsoft YaHei"'; g.fillText('该点无 WOA23 数据（陆地/冰盖）', 8, 18); return; }
    const zMax = 1500;
    // V5.6：padL 30→48（「1500 m」深度刻度不再被左缘裁掉）；padT 12→24（顶部加双色图例说明两条曲线含义）
    const padL = 48, padR = 30, padT = 24, padB = 20;
    const gw = w - padL - padR, gh = h - padT - padB;
    // T 轴（左内）与 c 轴（右）
    let tMin = Infinity, tMax = -Infinity, cMin = Infinity, cMax = -Infinity;
    for (let i = 0; i < prof.z.length; i++) {
      const z = prof.z[i];
      if (z > zMax) break;
      tMin = Math.min(tMin, prof.T[i]); tMax = Math.max(tMax, prof.T[i]);
      cMin = Math.min(cMin, prof.ssp[i].c); cMax = Math.max(cMax, prof.ssp[i].c);
    }
    if (!isFinite(tMin)) { tMin = 0; tMax = 30; cMin = 1450; cMax = 1550; }
    if (tMax - tMin < 1e-6) tMax = tMin + 1;
    if (cMax - cMin < 1e-6) cMax = cMin + 1;
    const XT = v => padL + (v - tMin) / (tMax - tMin) * gw * 0.5;
    const XC = v => padL + gw * 0.5 + (v - cMin) / (cMax - cMin) * gw * 0.5;
    const YZ = z => padT + z / zMax * gh;
    g.strokeStyle = T.grid; g.lineWidth = 1;
    g.beginPath(); g.moveTo(XT(tMin), padT); g.lineTo(XT(tMin), padT + gh); g.moveTo(XC(cMax), padT); g.lineTo(XC(cMax), padT + gh); g.stroke();
    // V5.3：背景网格 —— 深度每 250 m 一条横线；T / c 各按 nice 步距画竖线；深度轴刻度补全
    g.save();
    g.strokeStyle = T.grid; g.lineWidth = 0.7; g.globalAlpha = 0.75;
    g.beginPath();
    for (let z = 250; z < zMax; z += 250) { const y = YZ(z); g.moveTo(padL, y); g.lineTo(w - padR, y); }
    const tStep = niceStep((tMax - tMin) / 4);
    for (let v = Math.ceil(tMin / tStep) * tStep + tStep; v < tMax; v += tStep) {
      const x = XT(v);
      if (x > padL + 2 && x < padL + gw * 0.5 - 2) { g.moveTo(x, padT); g.lineTo(x, padT + gh); }
    }
    const cStep = niceStep((cMax - cMin) / 4);
    for (let v = Math.ceil(cMin / cStep) * cStep + cStep; v < cMax; v += cStep) {
      const x = XC(v);
      if (x > padL + gw * 0.5 + 2 && x < w - padR - 2) { g.moveTo(x, padT); g.lineTo(x, padT + gh); }
    }
    g.stroke();
    g.restore();
    // 温度曲线（红）与声速曲线（蓝）—— 双横轴：左半区温度、右半区声速，共用深度纵轴
    const cT = T.dark ? '#ff9f6e' : '#c0392b';
    const cC = T.dark ? '#6fd0ff' : '#1b6ca8';
    g.strokeStyle = cT; g.lineWidth = 1.8;
    g.beginPath();
    let started = false;
    for (let i = 0; i < prof.z.length; i++) {
      const z = prof.z[i];
      if (z > zMax) break;
      const x = XT(prof.T[i]), y = YZ(z);
      if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
    }
    g.stroke();
    // 声速曲线
    g.strokeStyle = cC; g.lineWidth = 1.8;
    g.beginPath(); started = false;
    for (let i = 0; i < prof.z.length; i++) {
      const z = prof.z[i];
      if (z > zMax) break;
      const x = XC(prof.ssp[i].c), y = YZ(z);
      if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
    }
    g.stroke();
    // V5.6：顶部双色图例 —— 明确「红线=温度（左轴）、蓝线=声速（右轴）」
    g.font = '10px "Microsoft YaHei"';
    g.strokeStyle = cT; g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(padL + 1, 9); g.lineTo(padL + 15, 9); g.stroke();
    g.fillStyle = cT; g.textAlign = 'left';
    g.fillText('温度 T (°C) · 左轴', padL + 19, 12);
    const legR = '声速 c (m/s) · 右轴';
    const legRW = g.measureText(legR).width;
    g.strokeStyle = cC;
    g.beginPath(); g.moveTo(w - padR - legRW - 22, 9); g.lineTo(w - padR - legRW - 8, 9); g.stroke();
    g.fillStyle = cC; g.textAlign = 'right';
    g.fillText(legR, w - padR, 12);
    // 底部量程标注（与曲线同色，看色即知含义）
    g.font = '10px "Microsoft YaHei"';
    g.fillStyle = cT; g.textAlign = 'left';
    g.fillText('温度 ' + tMin.toFixed(0) + '~' + tMax.toFixed(0) + '°C', padL, h - 6);
    g.fillStyle = cC; g.textAlign = 'right';
    g.fillText('声速 ' + cMin.toFixed(0) + '~' + cMax.toFixed(0) + ' m/s', w - padR, h - 6);
    // V5.3：深度轴刻度（500 m 间隔）；V5.6：padL 加宽后完整显示，不再被裁
    g.fillStyle = T.text; g.font = '10px "Microsoft YaHei"';
    g.textAlign = 'right';
    for (let z = 0; z <= zMax; z += 500) g.fillText(z + ' m', padL - 4, YZ(z) + 3);
  }

  function drawTimeSeries() {
    const T = themeColors();
    const p = prepCanvas(el.ts);
    if (!p) return;
    const { ctx: g, w, h } = p;
    g.clearRect(0, 0, w, h);
    const spec = VARS[S.varKey];
    // 12 个月逐月后台补载（首看只有当前月，其余月份加载完逐个补上曲线）
    let pendTs = 0;
    for (let m = 1; m <= 12; m++) {
      if (!monthHas(S.varKey, m)) {
        pendTs++;
        ensureMonth(S.varKey, m, () => { if (el.ts && S.inited) drawTimeSeries(); });
      }
    }
    if (el.tsTitle) {
      el.tsTitle.textContent = spec.name + ' @ 取点' + (pendTs ? '（其余月份后台补载中 ' + (12 - pendTs) + '/12）' : ' · 全年');
    }
    const j = jOf(S.pick.lat), i = iOfLon(S.pick.lon);
    const ys = [];
    for (let m = 1; m <= 12; m++) {
      const f = monthHas(S.varKey, m) ? field(S.varKey, m) : null;
      ys.push(f ? f.d[idx(j, i)] : NaN);
    }
    const finite = ys.filter(isFinite);
    if (!finite.length) {
      g.fillStyle = T.text; g.font = '11px "Microsoft YaHei"';
      g.fillText(pendTs ? '时间序列补载中…（' + (12 - pendTs) + '/12 月就绪）'
        : (spec.need === 'cur12' ? '涡动能需 12 个月流场（首次计算稍慢）' : '该点无数据（陆地 / 冰盖）'), 8, 18);
      return;
    }
    const mn = Math.min.apply(null, finite), mx = Math.max.apply(null, finite);
    const padL = 34, padR = 10, padT = 14, padB = 18;
    const gw = w - padL - padR, gh = h - padT - padB;
    const X = m => padL + (m - 1) / 11 * gw;
    const Y = v => padT + (1 - (v - mn) / Math.max(1e-9, mx - mn)) * gh;
    g.strokeStyle = T.grid; g.lineWidth = 1;
    g.beginPath(); g.moveTo(padL, padT); g.lineTo(padL, padT + gh); g.lineTo(padL + gw, padT + gh); g.stroke();
    // V5.3：背景网格 —— 每月一条竖线 + 数值 nice 步距横线，并带左轴刻度标注
    g.save();
    g.strokeStyle = T.grid; g.lineWidth = 0.7; g.globalAlpha = 0.75;
    g.beginPath();
    const vStep = niceStep((mx - mn) / 4);
    for (let v = Math.ceil(mn / vStep) * vStep + vStep; v < mx; v += vStep) { const y = Y(v); g.moveTo(padL, y); g.lineTo(padL + gw, y); }
    for (let m = 2; m <= 12; m++) { const x = X(m); g.moveTo(x, padT); g.lineTo(x, padT + gh); }
    g.stroke();
    g.restore();
    g.strokeStyle = T.dark ? '#7fd6a3' : '#1e8449'; g.lineWidth = 1.8;
    g.beginPath(); let started = false;
    for (let m = 1; m <= 12; m++) {
      const v = ys[m - 1];
      if (!isFinite(v)) { started = false; continue; }
      const x = X(m), y = Y(v);
      if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
    }
    g.stroke();
    for (let m = 1; m <= 12; m++) {
      const v = ys[m - 1];
      if (!isFinite(v)) continue;
      g.fillStyle = m === S.month ? (T.dark ? '#ffcf70' : '#c47f16') : (T.dark ? '#7fd6a3' : '#1e8449');
      g.beginPath(); g.arc(X(m), Y(v), m === S.month ? 3.6 : 2.2, 0, Math.PI * 2); g.fill();
    }
    // V5.3：左轴数值刻度（按 nice 步距，替代原先只有最大 / 最小两个数）
    g.fillStyle = T.text; g.font = '9px "Microsoft YaHei"'; g.textAlign = 'right';
    for (let v = Math.ceil(mn / vStep) * vStep; v <= mx + 1e-9; v += vStep) g.fillText(v.toFixed(spec.dec), padL - 3, Y(v) + 3);
    g.textAlign = 'center';
    for (const m of [1, 4, 7, 10]) g.fillText(m + '月', X(m), h - 5);
    g.textAlign = 'right'; g.fillText(spec.unit, w - 2, padT + 8);
  }

  /* ------------------------------------------------------------ 动画 */
  function togglePlay() {
    S.playing = !S.playing;
    syncButtons();
    if (S.playing) {
      // 预载 12 个月（避免动画中卡顿）
      let pend = 12;
      for (let m = 1; m <= 12; m++) {
        ensureMonth(S.varKey, m, () => { if (--pend === 0) {} });
      }
      S.timer = setInterval(() => {
        S.month = S.month % 12 + 1;
        if (el.month) el.month.value = S.month;
        if (el.monthOut) el.monthOut.textContent = MONTH_NAMES[S.month - 1];
        ensureAndDraw();
      }, 1100);
    } else if (S.timer) {
      clearInterval(S.timer); S.timer = null;
    }
  }

  /* ------------------------------------------------------------ 对外接口 */
  /* V6.3：对外只保留 onShow（板块切换时调用）与测试探针 fieldInfo。
   * 删 onResize / redraw / setMonth / pickAtLonLat 四个无人调用的导出壳
   * （内部 resize() / redraw() / drawSidePanels() 由本模块自己的控件驱动）。 */
  OC.onShow = function () {
    init();
    resize();
    ensureAndDraw();
  };
  OC.state = S;
  OC.vars = VARS;
  OC.fieldInfo = function () {
    const f = field(S.varKey, S.month);
    return f ? { name: f.name, unit: f.unit, min: f.min, max: f.max, n: f.d.length } : null;
  };
  OAS.Ocean = OC;
})(window);
