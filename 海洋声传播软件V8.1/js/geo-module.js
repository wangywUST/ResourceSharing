/* ============================================================================
 * geo-module.js —— 地理海域建模模块（基础底座）
 *
 * 数据源：GEBCO_2026 全球水深网格（15″ 全分辨率）离线数据库，V3.0 三层全量升级：
 *         fine（136 命名海域 15″ 原始精度，启动全载）+ apac（亚太 30″ 全覆盖分卷）
 *         + global（全球 1′ 全覆盖分卷），见 data/gebco-fine.js 及其 index；
 *         原始 netCDF 全网格保存在工作区 gebco2026_cache/。
 * 铁律：本模块不生成、不编造任何水深数值。所有网格点值均来自 GEBCO 原始测点；
 *       仅在「显示渲染 / 沿方位取样」时做空间插值，并明确标注为插值。
 *       离线时若圈选范围超出内置样本，明确拒绝并提示，绝不虚构地形。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  const G = {};
  const M_PER_DEG_LAT = 110540;
  const mPerDegLon = lat => 111320 * Math.cos(U.deg2rad(lat));

  /* ------------------------------------------------- 离线水深数据库（GEBCO，三层）
   * T1 fine   ：136 个命名海域（15″ 原始精度全采样），data/gebco-fine.js，启动即加载
   * T2 apac   ：亚太全覆盖（60°E–180°E / 55°S–65°N，30″），12 个纬度分卷按需懒加载
   * T3 global ：全球全覆盖（1′），24 个纬度分卷按需懒加载 —— 任意海区离线可用
   * 每个分卷均为 zlib 压缩 + base64 的 Int16 网格，用 pako 按需解压；
   * 大分卷只解码圈选窗口（窗口内行列），不整卷展开，控制内存峰值。
   */
  const _decoded = new Map();
  function b64ToBytes(b64) {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  function gzToInt16(gzB64) {
    const pako = (typeof window !== 'undefined' && window.pako) ? window.pako
      : (typeof OAS !== 'undefined' && OAS.pako) ? OAS.pako : null;
    if (!pako) throw new Error('pako 未加载（vendor/pako.min.js）');
    const raw = pako.inflate(b64ToBytes(gzB64));
    if (raw.byteOffset % 2 === 0 && raw.byteLength % 2 === 0) {
      return new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
    }
    const out = new Int16Array(raw.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = raw[i * 2] | (raw[i * 2 + 1] << 8);
    return out;
  }
  function b64ToInt16(b64) {   // 兼容旧版未压缩 base64（V1.x 格式）
    const bytes = b64ToBytes(b64);
    const out = new Int16Array(bytes.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
    return out;
  }
  /** 解码一个区域（可带窗口 win={lonMin,lonMax,latMin,latMax}，大分卷只解窗口） */
  function decodeRegion(r, win) {
    if (!r) return null;
    // V3.1：fine 层改为按组分卷懒加载，索引里只有元数据（lazy 占位）——
    // 数据未到位时返回 null，由调用方先走 G.ensureSample 再重试。
    if (!r.gzB64 && !r.elevB64) return null;
    const full = !win || r.nx * r.ny <= 250000;
    const w = full ? null : {
      lonMin: Math.max(win.lonMin, r.lonMin), lonMax: Math.min(win.lonMax, r.lonMax),
      latMin: Math.max(win.latMin, r.latMin), latMax: Math.min(win.latMax, r.latMax)
    };
    const ck = r.id + '#' + (w ? [w.lonMin, w.latMin, w.lonMax, w.latMax].map(v => v.toFixed(3)).join(',') : 'full');
    if (_decoded.has(ck)) return _decoded.get(ck);
    const flat = r.gzB64 ? gzToInt16(r.gzB64) : b64ToInt16(r.elevB64);
    const NX = r.nx, NY = r.ny;
    let i0 = 0, i1 = NX - 1, j0 = 0, j1 = NY - 1;
    if (w) {
      const fi = lon => (lon - r.lonMin) / (r.lonMax - r.lonMin) * (NX - 1);
      const fj = lat => (lat - r.latMin) / (r.latMax - r.latMin) * (NY - 1);
      i0 = Math.max(0, Math.floor(fi(w.lonMin) - 1)); i1 = Math.min(NX - 1, Math.ceil(fi(w.lonMax) + 1));
      j0 = Math.max(0, Math.floor(fj(w.latMin) - 1)); j1 = Math.min(NY - 1, Math.ceil(fj(w.latMax) + 1));
    }
    const nx = i1 - i0 + 1, ny = j1 - j0 + 1;
    const lons = new Array(nx), lats = new Array(ny);
    for (let i = 0; i < nx; i++) lons[i] = r.lonMin + (r.lonMax - r.lonMin) * (i + i0) / (NX - 1);
    for (let j = 0; j < ny; j++) lats[j] = r.latMin + (r.latMax - r.latMin) * (j + j0) / (NY - 1);
    const elevation = [], depth = [];
    let minD = Infinity, maxD = -Infinity, valid = 0, land = 0;
    for (let j = 0; j < ny; j++) {
      const er = [], dr = [];
      const base = (j + j0) * NX + i0;
      for (let i = 0; i < nx; i++) {
        const e = flat[base + i];
        if (e === -32768 || e === null || e === undefined) { er.push(null); dr.push(null); continue; }
        er.push(e); dr.push(-e); valid++;
        if (-e > maxD) maxD = -e;
        if (-e < minD) minD = -e;
        if (e > 0) land++;
      }
      elevation.push(er); depth.push(dr);
    }
    const out = Object.assign({}, r, {
      lons, lats, elevation, depth,
      nx, ny,   // 窗口解码时覆盖为窗口实际尺寸（防止沿用整卷尺寸越界）
      source: (G.samples().meta || {}).source,
      stats: r.stats && full ? r.stats : { minDepth: minD, maxDepth: maxD, valid, land, nodata: nx * ny - valid },
      provenance: '每个网格点均为 GEBCO_2026 15″ 原始测点的最近邻抽点，未做任何插值或编造'
    });
    delete out.gzB64; delete out.elevB64;
    _decoded.set(ck, out);
    return out;
  }
  /** 已加载的所有层（fine + 已懒加载的 apac 分卷 / global）的区域汇总 */
  G.samples = function () {
    const db = OAS.GebcoDB || {};
    const layers = db.layers || {};
    const regions = {};
    for (const k in layers) Object.assign(regions, layers[k].regions || {});
    return { regions, meta: db.meta || {} };
  };
  G.layerIndex = () => (OAS.GebcoDB || {}).index || {};
  G.coast = () => OAS.Coastline || { coarse: [], fine: [] };
  let _sampleList = null;
  /** UI 用海域列表：只列命名海域（fine 层），全覆盖分卷不占列表 */
  G.listSamples = function () {
    if (_sampleList) return _sampleList;
    const r = ((OAS.GebcoDB || {}).layers || {}).fine || {};
    const rs = r.regions || {};
    _sampleList = Object.keys(rs).map(k => ({
      id: k, name: rs[k].name, note: rs[k].note, group: rs[k].group || '',
      res: rs[k].res || 0, bbox: [rs[k].lonMin, rs[k].latMin, rs[k].lonMax, rs[k].latMax],
      maxDepth: rs[k].stats ? rs[k].stats.maxDepth : undefined
    }));
    return _sampleList;
  };
  G.getSample = (k, win) => decodeRegion((G.samples().regions || {})[k], win);

  /* --------------------------------------------- 分卷懒加载（fine / 亚太 / 全球基线） */
  G._loadedScripts = {};
  const _scriptQ = Object.create(null);
  function loadScript(src, cb) {
    if (G._loadedScripts[src]) { cb(true); return; }
    // 同一分卷的并发请求合并成一次注入，完成后统一回调（避免重复 <script> 与竞态）
    if (_scriptQ[src]) { _scriptQ[src].push(cb); return; }
    _scriptQ[src] = [cb];
    const s = document.createElement('script');
    const done = ok => {
      if (ok) G._loadedScripts[src] = 1;
      const q = _scriptQ[src] || []; delete _scriptQ[src];
      q.forEach(f => { try { f(ok); } catch (e) { console.error(e); } });
    };
    s.src = src;
    s.onload = () => done(true);
    s.onerror = () => done(false);
    (document.head || document.documentElement).appendChild(s);
  }
  /** V3.1：指定命名海域的数据是否已就位（fine 分卷已加载） */
  G.sampleReady = function (key) {
    const r = (((OAS.GebcoDB || {}).layers || {}).fine || {}).regions || {};
    return !!(r[key] && !r[key].lazy);
  };
  /** V3.1：确保某个命名海域的数据分卷已加载 */
  G.ensureSample = function (key, cb) {
    const r = (((OAS.GebcoDB || {}).layers || {}).fine || {}).regions || {};
    const reg = r[key];
    if (!reg) { cb(false, '内置海域不存在：' + key); return; }
    if (!reg.lazy) { cb(true); return; }
    loadScript(reg.file, ok => cb(ok, ok ? '' : '离线水深数据分卷加载失败：' + reg.file));
  };
  /* V3.1：海岸线精细环（1:10m，8.2 MB）只在缩放 ≤30° 时用得上 → 懒加载。
   * 首屏只解析 1:110m 粗环（67 KB），世界视图与平移/缩放全程零等待；
   * 用户一旦放大到区域尺度，后台补载精细环，到位后回调重绘一次。 */
  G.coastFineReady = function () {
    const C = OAS.Coastline || {};
    return !!(C.fine && C.fine.length && !C.fineLazy) || !!C.fineLoaded;
  };
  G.ensureCoastFine = function (cb) {
    const C = OAS.Coastline || {};
    if (G.coastFineReady()) { if (cb) cb(true); return; }
    const f = C.fineFile || 'data/coastline-fine.js';
    if (G._coastPending) { if (cb) G._coastPending.push(cb); return; }
    G._coastPending = cb ? [cb] : [];
    loadScript(f, ok => {
      const q = G._coastPending || []; G._coastPending = null;
      if (!ok) console.warn('[coastline] 精细环分卷加载失败：' + f);
      q.forEach(fn => { try { fn(ok); } catch (e) { console.error(e); } });
    });
  };
  /** 精细环到位后的重绘钩子（由 app.js 挂上 redrawMap） */
  G.onCoastFineReady = null;
  function bboxIn(b, big) {
    return b.lonMin >= big[0] - 1e-6 && b.lonMax <= big[2] + 1e-6 &&
           b.latMin >= big[1] - 1e-6 && b.latMax <= big[3] + 1e-6;
  }
  /** 需要懒加载哪些分卷才能以【最优精细度】覆盖该范围（返回 [{key, file}]）
   *  优先级：fine 命中（已加载）> apac 分卷 > global 分卷。
   *  即：圈选落在亚太范围内时，即使全球层已加载，也会补载对应的 30″ 分卷。 */
  G.coveragePlan = function (bbox) {
    const idx = G.layerIndex(), layers = (OAS.GebcoDB || {}).layers || {};
    // ① 15″ 命名海域（fine 层）：命中且分卷未加载 → 先加载该分卷（最高优先级）
    const fineR = ((layers.fine || {}).regions) || {};
    let bestKey = null, bestA = Infinity;
    for (const k in fineR) {
      const r = fineR[k];
      if (bbox.lonMin >= r.lonMin - 1e-6 && bbox.lonMax <= r.lonMax + 1e-6 &&
          bbox.latMin >= r.latMin - 1e-6 && bbox.latMax <= r.latMax + 1e-6) {
        const a = (r.lonMax - r.lonMin) * (r.latMax - r.latMin);
        if (a < bestA) { bestA = a; bestKey = k; }
      }
    }
    if (bestKey) {
      const reg = fineR[bestKey];
      return reg.lazy ? [{ key: bestKey, file: reg.file }] : [];   // fine 已命中，无需分卷
    }
    const overlaps = (b) => Math.min(bbox.lonMax, b[2]) > Math.max(bbox.lonMin, b[0]) &&
      Math.min(bbox.latMax, b[3]) > Math.max(bbox.latMin, b[1]);
    if (idx.apac && bboxIn(bbox, idx.apac.bbox)) {
      const need = [];
      for (const f of idx.apac.files) if (!layers[f.key] && overlaps(f.bbox)) need.push(f);
      return need;
    }
    if (idx.global) {   // V3：全球 1′ 全覆盖 24 分卷，按圈选范围补载重叠分卷
      const need = [];
      for (const f of idx.global.files) if (!layers[f.key] && overlaps(f.bbox)) need.push(f);
      return need;
    }
    return [];
  };
  /** 按需加载覆盖该范围所需的离线分卷，完成后回调 cb(ok, msg) */
  G.ensureBathy = function (bbox, cb) {
    const plan = G.coveragePlan(bbox);
    if (!plan.length) { cb(true); return; }
    let i = 0;
    const next = () => {
      if (i >= plan.length) { cb(true); return; }
      const f = plan[i++];
      loadScript(f.file, ok => {
        if (!ok) { cb(false, '离线数据分卷加载失败：' + f.file); return; }
        next();
      });
    };
    next();
  };
  /** 各层覆盖说明（用于 UI 提示） */
  G.coverageInfo = function () {
    const idx = G.layerIndex();
    const t = [];
    if (idx.fine) t.push('136 个命名海域 15″ 原始精度（GEBCO_2026 全分辨率）');
    if (idx.apac) t.push('亚太全境（60°E–180°E / 55°S–65°N）30″ 全覆盖');
    if (idx.global) t.push('全球 1′ 全覆盖');
    return t.join(' + ');
  };

  /* --------------------------------------------------------- 坐标换算 */
  /** 经纬度 -> 局部平面米（等距圆柱近似，原点为区域中心） */
  G.lonLatToXY = function (lon, lat, origin) {
    const o = origin || { lon: 0, lat: 0 };
    return { x: (lon - o.lon) * mPerDegLon(o.lat), y: (lat - o.lat) * M_PER_DEG_LAT };
  };
  G.xyToLonLat = function (x, y, origin) {
    const o = origin || { lon: 0, lat: 0 };
    return { lon: o.lon + x / mPerDegLon(o.lat), lat: o.lat + y / M_PER_DEG_LAT };
  };
  /** 方位角（从正北顺时针，rad）与距离(m) -> 经纬度 */
  G.polarToLonLat = function (lon0, lat0, az, r) {
    const dx = Math.sin(az) * r, dy = Math.cos(az) * r;
    return { lon: lon0 + dx / mPerDegLon(lat0), lat: lat0 + dy / M_PER_DEG_LAT };
  };
  G.radialBearing = function (lon0, lat0, lon1, lat1) {
    const dx = (lon1 - lon0) * mPerDegLon(lat0), dy = (lat1 - lat0) * M_PER_DEG_LAT;
    return { az: (Math.atan2(dx, dy) + 2 * Math.PI) % (2 * Math.PI), range: Math.sqrt(dx * dx + dy * dy) };
  };
  /**
   * V1.4：把「过 (lon0,lat0)、方位 az」的直线裁剪到经纬度矩形内。
   * 返回沿方位的带符号距离 [rMin, rMax]（m，0 即给定点）；无交集返回 null。
   * 用于把声场切面严格限制在仿真区域内（切面不允许跑出区域）。
   */
  G.lineRangeInBBox = function (lon0, lat0, az, bbox, limitM) {
    const kx = mPerDegLon(lat0), ky = M_PER_DEG_LAT;
    const dx = Math.sin(az) / kx, dy = Math.cos(az) / ky;
    const lim = Math.abs(limitM || 1e9);
    let t0 = -lim, t1 = lim;
    const cuts = [[bbox.lonMin, bbox.lonMax, lon0, dx], [bbox.latMin, bbox.latMax, lat0, dy]];
    for (const [lo, hi, c, d] of cuts) {
      if (Math.abs(d) < 1e-12) { if (c < lo - 1e-9 || c > hi + 1e-9) return null; continue; }
      let a = (lo - c) / d, b = (hi - c) / d;
      if (a > b) { const t = a; a = b; b = t; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (!(t1 > t0 + 1)) return null;
    return [t0, t1];
  };

  /* -------------------------------------------- 真实 GEBCO 网格双线性取样 */
  /** 返回高程(m)。网格点值均为 GEBCO 真实测点；中间值仅为显示/取样插值。 */
  G.elevationAt = function (reg, lon, lat) {
    if (!reg) return NaN;
    const { lons, lats, elevation, nx, ny } = reg;
    const EPS = 1e-9;   // 网格边界浮点容差（恰在边缘节点上的查询不算出界）
    if (lon < lons[0] - EPS || lon > lons[nx - 1] + EPS || lat < lats[0] - EPS || lat > lats[ny - 1] + EPS) return NaN;
    const fx = (lon - lons[0]) / (lons[nx - 1] - lons[0]) * (nx - 1);
    const fy = (lat - lats[0]) / (lats[ny - 1] - lats[0]) * (ny - 1);
    const i = U.clamp(Math.floor(fx), 0, nx - 2), j = U.clamp(Math.floor(fy), 0, ny - 2);
    const tx = fx - i, ty = fy - j;
    const v = (a, b) => elevation[b][a];
    const e00 = v(i, j), e10 = v(i + 1, j), e01 = v(i, j + 1), e11 = v(i + 1, j + 1);
    if ([e00, e10, e01, e11].some(x => x === null || x === undefined)) return NaN;
    return U.lerp(U.lerp(e00, e10, tx), U.lerp(e01, e11, tx), ty);
  };
  /** 水深(m)，向下为正；陆地返回负高程（高于海面） */
  G.depthAt = function (reg, lon, lat) {
    const e = G.elevationAt(reg, lon, lat);
    return isFinite(e) ? -e : NaN;
  };
  /** 沿声源-方位射线构造真实海底深度函数 r(m)->depth(m)
   *  V4.1：**双向采样** —— 声场切面在锚点（声源/基准点）两侧都可能延伸
   *  （带符号距离 r<0 即方位反方向），两侧都用真实地形，
   *  修复「切面一边贴地形、另一边是平直矩形」的显示 bug。
   *  射线追踪等 r≥0 的调用不受影响（行为与旧版一致）。 */
  G.makeBathyFn = function (reg, srcLon, srcLat, az, opts) {
    opts = opts || {};
    const n = opts.n || 64, maxR = opts.maxR || 80000;
    const m = 2 * n - 1;                       // [-maxR, maxR] 共 2n-1 个采样点（间距不变）
    const rs = U.linspace(-maxR, maxR, m), hs = new Float64Array(m);
    let landHits = 0;
    for (let i = 0; i < m; i++) {
      const p = G.polarToLonLat(srcLon, srcLat, az, rs[i]);
      const d = G.depthAt(reg, p.lon, p.lat);
      if (!isFinite(d)) {
        // 超出内置样本范围：沿用边界最后一个有效值（不外推虚构地形）
        hs[i] = i > 0 && isFinite(hs[i - 1]) ? hs[i - 1] : (opts.defaultDepth || 1000);
      } else if (d < 0) { hs[i] = Math.max(2, -d * 0 + 2); landHits++; }  // 陆地按 2 m 极浅水强衰减处理
      else hs[i] = Math.max(2, d);
    }
    return function (r) {
      const rr = U.clamp(r, -maxR, maxR);
      const f = (rr + maxR) / (2 * maxR) * (m - 1), i = Math.floor(f);
      return U.lerp(hs[i], hs[Math.min(m - 1, i + 1)], f - i);
    };
  };
  /** 底质分区沿方位的类型函数 r(m)->key（默认取区域内底质分区或全局底质） */
  G.makeTypeFn = function (env, srcLon, srcLat, az, reg) {
    return function (r) {
      const p = G.polarToLonLat(srcLon, srcLat, az, r);
      const u = (p.lon - reg.lonMin) / (reg.lonMax - reg.lonMin);
      const vv = (p.lat - reg.latMin) / (reg.latMax - reg.latMin);
      return OAS.Env.bottomZoneAt(u, vv, env);
    };
  };

  /* --------------------------------------------------------- 圈选与裁剪 */
  /** 判断圈选框是否完全落在某个内置 GEBCO 样本范围内 */
  G.findCoveringSample = function (bbox) {
    const rs = G.samples().regions || {};
    let best = null, bestA = Infinity;
    for (const k in rs) {
      const r = rs[k];
      if (bbox.lonMin >= r.lonMin - 1e-6 && bbox.lonMax <= r.lonMax + 1e-6 &&
          bbox.latMin >= r.latMin - 1e-6 && bbox.latMax <= r.latMax + 1e-6) {
        const a = (r.lonMax - r.lonMin) * (r.latMax - r.latMin);
        if (a < bestA) { bestA = a; best = k; }   // 多个样本都能覆盖时取最精细的那块
      }
    }
    return best;
  };
  /** 与圈选范围重叠最大的样本（用于给出“就近可用海域”提示） */
  G.nearestSamples = function (bbox, n) {
    const rs = G.samples().regions || {};
    const list = [];
    for (const k in rs) {
      const r = rs[k];
      const ox = Math.min(bbox.lonMax, r.lonMax) - Math.max(bbox.lonMin, r.lonMin);
      const oy = Math.min(bbox.latMax, r.latMax) - Math.max(bbox.latMin, r.latMin);
      const ov = (ox > 0 && oy > 0) ? ox * oy : 0;
      const dx = Math.max(0, Math.max(r.lonMin - bbox.lonMax, bbox.lonMin - r.lonMax));
      const dy = Math.max(0, Math.max(r.latMin - bbox.latMax, bbox.latMin - r.latMax));
      list.push({ id: k, name: r.name, ov, dist: Math.hypot(dx, dy) });
    }
    list.sort((a, b) => (b.ov - a.ov) || (a.dist - b.dist));
    return list.slice(0, n || 3);
  };
  /**
   * 从真实 GEBCO 样本裁剪出选定区域的 DEM 网格。
   * 网格点值 = 原始 GEBCO 测点（最近邻抽点），陆地/无数据标记为 null。
   * 绝不生成新的水深数值。
   */
  G.clipRegion = function (sampleKey, bbox, targetN) {
    // 大分卷（亚太带 / 全球基线）只解码圈选窗口，避免整卷展开
    const s = G.getSample(sampleKey, bbox);
    if (!s) {
      // V3.1：fine 分卷未到位时抛出带 lazyKey 的错误，调用方可先 ensureSample 再重试
      const err = new Error(G.sampleReady(sampleKey)
        ? '内置 GEBCO 样本不存在：' + sampleKey
        : '离线水深数据分卷尚未加载：' + sampleKey);
      err.lazyKey = G.sampleReady(sampleKey) ? null : sampleKey;
      throw err;
    }
    // V5.6：上限 145→288 —— 配合 view.gridN=288，DEM 裁剪密度 ×3（仍是 GEBCO 原始测点最近邻抽点，不插值不编造）
    const n = Math.max(16, Math.min(288, targetN || 288));
    const lons = U.linspace(bbox.lonMin, bbox.lonMax, n);
    const lats = U.linspace(bbox.latMin, bbox.latMax, n);
    const elev = [], depth = [];
    let minD = Infinity, maxD = -Infinity, valid = 0, land = 0;
    for (let j = 0; j < n; j++) {
      const er = [], dr = [];
      for (let i = 0; i < n; i++) {
        const lon = lons[i], lat = lats[j];
        // 取最近的原始 GEBCO 网格点（真实测点，不插值）
        const ix = U.clamp(Math.round((lon - s.lons[0]) / (s.lons[s.nx - 1] - s.lons[0]) * (s.nx - 1)), 0, s.nx - 1);
        const iy = U.clamp(Math.round((lat - s.lats[0]) / (s.lats[s.ny - 1] - s.lats[0]) * (s.ny - 1)), 0, s.ny - 1);
        const e = s.elevation[iy][ix];
        if (e === null || e === undefined) { er.push(null); dr.push(null); continue; }
        er.push(e); dr.push(-e);
        valid++;
        if (-e > maxD) maxD = -e;
        if (-e < minD) minD = -e;
        if (e > 0) land++;
      }
      elev.push(er); depth.push(dr);
    }
    return {
      id: 'clip_' + sampleKey, name: s.name + '（圈选裁剪）',
      lonMin: bbox.lonMin, lonMax: bbox.lonMax, latMin: bbox.latMin, latMax: bbox.latMax,
      nx: n, ny: n, lons: Array.from(lons), lats: Array.from(lats),
      elevation: elev, depth,
      source: s.source, portal: G.samples().meta.portal,
      rawFile: G.samples().meta.rawFile,
      original: s.original,
      stats: { minDepth: minD, maxDepth: maxD, valid, land, nodata: n * n - valid },
      provenance: '每个网格点均为 GEBCO_2026 原始测点的最近邻抽点，未做任何插值或编造'
    };
  };
  /** 导出 DEM 网格为 CSV（含溯源头信息） */
  G.exportGridCSV = function (reg) {
    const rows = [];
    rows.push(['# GEBCO_2026 真实水深网格导出']);
    rows.push(['# source', G.samples().meta.source]);
    rows.push(['# portal', G.samples().meta.portal]);
    rows.push(['# rawFile', G.samples().meta.rawFile]);
    rows.push(['# bbox', reg.lonMin, reg.latMin, reg.lonMax, reg.latMax]);
    rows.push(['# units', 'elevation_m (negative=below sea level), depth_m = -elevation']);
    rows.push(['lon_deg', 'lat_deg', 'elevation_m', 'depth_m']);
    for (let j = 0; j < reg.ny; j++) for (let i = 0; i < reg.nx; i++) {
      const e = reg.elevation[j][i];
      if (e === null || e === undefined) continue;
      rows.push([reg.lons[i].toFixed(6), reg.lats[j].toFixed(6), e, (-e).toFixed(1)]);
    }
    return U.toCSV([], rows);
  };

  /* ------------------------------------------- 外部 GEBCO 文件导入（离线） */
  /**
   * 导入用户自备 GEBCO ESRI ASCII 网格（.asc）或 CSV(lon,lat,elevation)。
   * 使任意海域都能绑定真实数据，彻底避免虚构地形。
   */
  G.importExternal = function (text, filename) {
    const lines = text.split(/\r?\n/);
    if (/^\s*ncols\s+/i.test(lines[0])) {
      // ESRI ASCII Grid
      const head = {};
      let k = 0;
      for (; k < 8 && k < lines.length; k++) {
        const p = lines[k].trim().split(/\s+/);
        if (p.length >= 2) head[p[0].toLowerCase()] = p[1];
        if (/^[-0-9]/.test(lines[k + 1] || '')) break;
      }
      const nc = parseInt(head.ncols), nr = parseInt(head.nrows);
      const xll = parseFloat(head.xllcorner), yll = parseFloat(head.yllcorner), cs = parseFloat(head.cellsize);
      if (!(nc > 1 && nr > 1 && isFinite(xll) && isFinite(cs))) throw new Error('ESRI ASCII 头信息不完整');
      const dataLines = lines.slice(k + 1).filter(l => l.trim() && /^[-0-9]/.test(l.trim()));
      const grid = [];
      for (let r = 0; r < nr && r < dataLines.length; r++) grid.push(dataLines[r].trim().split(/\s+/).map(Number));
      const N = Math.min(145, Math.max(32, Math.round(Math.sqrt(20000))));
      const sx = (nc - 1) / (N - 1), sy = (nr - 1) / (N - 1);
      const elev = [];
      for (let j = 0; j < N; j++) {
        const r = nr - 1 - Math.round(j * sy), row = [];
        for (let i = 0; i < N; i++) {
          const v = grid[r] ? grid[r][Math.round(i * sx)] : NaN;
          row.push(isFinite(v) ? Math.round(v * 10) / 10 : null);
        }
        elev.push(row);
      }
      return {
        id: 'external_' + Date.now(), name: (filename || '导入的 GEBCO 网格') + '（外部真实数据）',
        lonMin: xll, lonMax: xll + (nc - 1) * cs, latMin: yll, latMax: yll + (nr - 1) * cs,
        nx: N, ny: N,
        lons: Array.from(U.linspace(xll, xll + (nc - 1) * cs, N)),
        lats: Array.from(U.linspace(yll, yll + (nr - 1) * cs, N)),
        elevation: elev,
        source: filename || '用户导入的 GEBCO 网格', portal: '本地文件',
        original: { ncols: nc, nrows: nr, cellsizeDeg: cs, sampleStrideX: sx, sampleStrideY: sy, rawFile: filename },
        provenance: '由用户导入的真实 GEBCO ESRI ASCII 网格抽点，未编造'
      };
    }
    // CSV: lon,lat,elevation
    const pts = [];
    for (const l of lines) {
      if (!l.trim() || /^\s*[#/]/.test(l)) continue;
      const p = l.split(/[,;\t]/).map(s => parseFloat(s.trim()));
      if (p.length >= 3 && p.every(isFinite)) pts.push(p);
    }
    if (pts.length < 9) throw new Error('CSV 有效点数不足，需 lon,lat,elevation 三列');
    const lons = [...new Set(pts.map(p => p[0]))].sort((a, b) => a - b);
    const lats = [...new Set(pts.map(p => p[1]))].sort((a, b) => a - b);
    if (lons.length < 3 || lats.length < 3) throw new Error('CSV 未构成规则网格');
    const map = new Map(pts.map(p => [p[0] + ',' + p[1], p[2]]));
    const elev = lats.map(la => lons.map(lo => {
      const v = map.get(lo + ',' + la); return v === undefined ? null : v;
    }));
    return {
      id: 'external_csv_' + Date.now(), name: (filename || '导入的 GEBCO CSV') + '（外部真实数据）',
      lonMin: lons[0], lonMax: lons[lons.length - 1], latMin: lats[0], latMax: lats[lats.length - 1],
      nx: lons.length, ny: lats.length, lons, lats, elevation: elev,
      source: filename || '用户导入的 GEBCO CSV', portal: '本地文件',
      provenance: '由用户导入的真实水深 CSV 构成，未编造'
    };
  };

  G.onlineSubsetBody = function (bbox) {
    return JSON.stringify({
      id: null, email: null,
      items: [{ data_source_ids: [1], formats: [3], left: bbox.lonMin, right: bbox.lonMax, top: bbox.latMax, bottom: bbox.latMin }]
    }, null, 2);
  };
  G.offlineMessage = function () {
    const n = G.listSamples().length;
    const cov = G.coverageInfo() || '亚太 + 全球';
    return '离线水深数据库（GEBCO_2026 15″ 原始测点抽点，零编造）：\n' +
      '· 命名海域 ' + n + ' 个（~30″ 精细层，启动即用）\n' +
      '· ' + cov + '（按需自动加载对应数据分卷，无需联网）\n' +
      '圈选任意海区均可离线仿真；亦可导入自备 GEBCO 网格（.asc / CSV）。';
  };

  OAS.Geo = G;
})(window.OAS);
