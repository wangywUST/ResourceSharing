/* ============================================================================
 * sonar-module.js —— 声呐探测效能评估模块
 *  被动声呐方程：SL - TL - NL + DI ≥ DT
 *  主动声呐方程：SL - 2TL + TS - NL + DI ≥ DT
 *  所有量由仿真环境自动代入，同时允许人工修正（manual override）。
 *  全场 TL -> SNR 极坐标/经纬网格 -> 可探测 / 临界 / 不可探测分区；
 *  等 TL、等 SNR 等值线（marching squares）；多接收站联合警戒区；态势报告。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  const S = {};

  /** 单项声呐方程计算（返回各项与裕量） */
  S.equation = function (p) {
    const mode = p.mode || 'passive';
    const sl = p.sl, tl = p.tl, nl = p.nl, di = p.di, dt = p.dt, ts = p.ts || 0;
    const signal = mode === 'active' ? sl - 2 * tl + ts : sl - tl;
    const noise = nl - di;
    const snr = signal - noise;
    return { mode, sl, tl, nl, di, dt, ts, signal, noise, snr, excess: snr - dt, detect: snr >= dt };
  };

  /**
   * V5.8：Albersheim 有效检测阈换算 —— 让虚警概率 Pfa 真实参与检测判定。
   * 经典检测理论（雷达/声呐通用，Albersheim 1981 经验式，误差 <0.2 dB）：
   * 单次驻留所需 SNR(dB) = -5·log10(n) + [6.2 + 4.54/√(n+0.44)]·log10(A+0.12A·B+1.7B)
   *   A = ln(0.62/Pfa)，B = ln(Pd/(1-Pd))，n = 时宽带宽积 T·BW（平方检波非相干积累）。
   * 以 Pfa=1e-4、Pd=0.5 为基准：Pfa 每收紧一档，检测阈相应抬高 ΔdB ——
   * dtEff = dt + [SNR_req(Pfa) − SNR_req(1e-4)]。
   * 基准点 Δ=0，保证默认行为与历史版本一致（回归不破坏）；
   * Pfa → 1e-8（约收紧 4 个量级）时 Δ ≈ +4 dB，物理量级正确。
   * pfa 缺省 / 等于基准时返回原 dt。
   */
  S.albersheimSNR = function (pfa, pd, n) {
    const A = Math.log(0.62 / Math.max(1e-12, pfa));
    const B = Math.log(Math.max(1e-6, pd) / Math.max(1e-6, 1 - pd));
    const nn = Math.max(1, n || 1);
    return -5 * Math.log10(nn) + (6.2 + 4.54 / Math.sqrt(nn + 0.44)) * Math.log10(A + 0.12 * A * B + 1.7 * B);
  };
  S.effectiveDT = function (dt, pfa, TW) {
    if (!isFinite(pfa) || pfa <= 0 || pfa >= 1) return dt;
    const base = S.albersheimSNR(1e-4, 0.5, TW);
    const req = S.albersheimSNR(pfa, 0.5, TW);
    return dt + (req - base);
  };

  /**
   * 从全场结果按 (az, range, depth) 插值 TL。
   * V2.1：方位向由「取最近方位」升级为「相邻两方位能量域线性插值」——
   *   仿真先在整个区域按 nAz 个方位全算完（每个方位用各自的真实海底），
   *   切面 / 覆盖 / 信号取数只是对已算好的场做观察取样；方位角落在两个
   *   计算方位之间时，按声功率 10^(−TL/10) 加权过渡（dB 域直接平均会
   *   把影区/亮区边界抹得过平），使 1° 步进旋转切面时画面连续过渡，
   *   而不是在方位间隔（如 30°）处整片跳变。
   */
  S.tlFromField = function (field, az, range, depth) {
    if (!field || !field.tl || !field.tl.length) return 160;
    const nAz = field.tl.length;
    const TAU = 2 * Math.PI;
    const azN = (((az % TAU) + TAU) % TAU) / TAU;   // 归一化到 [0, 1)
    const fa = azN * nAz;                            // 连续方位索引
    const a0 = Math.floor(fa) % nAz, a1 = (a0 + 1) % nAz;
    const ta = fa - Math.floor(fa);                  // 两方位间权重（0 = 恰在计算方位上）
    const rs = field.ranges, ds = field.depths;
    const rMax = rs[rs.length - 1] || 1, dMax = ds[ds.length - 1] || 1;
    // 超出仿真覆盖距离：不做外推（外推会把边界处最有利的 TL 铺满外圈，
    // 造成「整片海域都可探测」的假象）。按工程保守原则记为无解（160 dB）。
    if (range > rMax * 1.000001) return 160;
    const fx = U.clamp(range / rMax, 0, 1) * (rs.length - 1);
    const fy = U.clamp(depth / dMax, 0, 1) * (ds.length - 1);
    const i0 = Math.floor(fx), j0 = Math.floor(fy);
    const i1 = Math.min(rs.length - 1, i0 + 1), j1 = Math.min(ds.length - 1, j0 + 1);
    const tx = fx - i0, ty = fy - j0;
    const nd = ds.length;
    const tlAt = arr => U.lerp(U.lerp(arr[i0 * nd + j0], arr[i1 * nd + j0], tx),
      U.lerp(arr[i0 * nd + j1], arr[i1 * nd + j1], tx), ty);
    if (nAz === 1 || ta < 1e-9) return tlAt(field.tl[a0]);
    // 相邻方位能量域插值：p = lerp(10^(−TL0/10), 10^(−TL1/10))
    const p0 = Math.pow(10, -tlAt(field.tl[a0]) / 10);
    const p1 = Math.pow(10, -tlAt(field.tl[a1]) / 10);
    const p = p0 + (p1 - p0) * ta;
    return p > 1e-16 ? Math.min(160, -10 * Math.log10(p)) : 160;
  };

  /**
   * V7.1：以**声源为原点**的单点「被探测能力」—— 全场被探范围的唯一底层口径。
   *
   * 物理含义：把一部接收机放到 (lon, lat, z) 这个位置，它收到该声源的 SNR 由声呐方程给出
   *   被动：SNR = SL + D(az) − TL(源→点) − NL + DI        （SL − TL − NL + DI）
   *   主动：SNR = SL + D(az) − 2·TL + TS − NL + DI
   * 近源处 TL 小 → SNR 大 → 可探测；远场 TL 增大（几何扩展 + 吸收 + 海底反射）→ 低于检测阈即盲区。
   * **与接收站摆放位置无关**（接收机就在被判断的那个点上）。
   *
   * V7.0 及以前按互易性「以各接收站为原点取 TL」，等价于问「接收站能听到哪些位置的目标」，
   * 画出来是围绕接收站的圆环 —— 与「声源发出的声波在哪些地方能被探测到」是反方向的问题。
   * V7.1 起从算法底层改为声源原点，界面上的「被探范围」= 该声源在切面上的可探测区域。
   *
   * @param field 该声源的传播损失场（run 时逐源计算，含 azimuths / ranges / depths）
   * @param src   声源对象（取 lon/lat；指向性 D(az) 若存在则计入）
   * @param p     评估参数（sl 缺省时回退 src.sl；nl/di/dt/ts/mode/tlOverride 同评估面板）
   * @returns SNR(dB)；域外（超出仿真距离）/ 非有限输入 → NaN（无数据，不外推）
   */
  S.snrAtSource = function (field, src, p, lon, lat, z) {
    if (!field || !field.tl || !field.tl.length || !src) return NaN;
    if (!isFinite(lon) || !isFinite(lat) || !isFinite(z)) return NaN;
    const rMax = (field.ranges && field.ranges[field.ranges.length - 1]) || 0;
    const b = OAS.Geo.radialBearing(src.lon, src.lat, lon, lat);
    // 超出仿真覆盖距离：不做外推（外推会把边界处最有利的 TL 铺满外圈，造成「远处也能探测」的假象）
    if (!(b.range <= rMax * 1.000001)) return NaN;
    let tl = S.tlFromField(field, b.az, b.range, z);
    if (p.tlOverride !== undefined && p.tlOverride !== null && p.tlOverride !== '') tl += Number(p.tlOverride);
    const sl0 = (p.sl === undefined || p.sl === null) ? (src.sl === undefined ? 145 : src.sl) : p.sl;
    // 发射指向性 D(az)：与切面 SPL 显示同口径（全向源为 0 dB）
    const daz = (OAS.Source && OAS.Source.directivityDB) ? OAS.Source.directivityDB(src, b.az) : 0;
    const eq = S.equation({
      mode: p.mode, sl: sl0 + (isFinite(daz) ? daz : 0), tl,
      nl: p.nl === undefined ? 62 : p.nl,
      di: p.di === undefined ? 0 : p.di,
      dt: p.dt === undefined ? 6 : p.dt,
      ts: p.ts === undefined ? 15 : p.ts
    });
    return eq.snr;
  };

  /**
   * 计算被探范围网格（经纬矩形网格，以声源为原点）。
   * V7.1：origin 为**声源**（{lon, lat, sl?, directivity?}），逐格按 snrAtSource 求 SNR；
   * 多接收站合并规则 / 接收站位置不再参与 —— 探测能力只取决于声源、环境与检测参数。
   *
   * @param field  所选声源的 TL 场
   * @param origin 声源对象（lon/lat 必需）
   * @param params 评估参数（gridN / targetDepth / sl / nl / di / dt / ts / mode / tlOverride）
   * @param region 仿真区域（用于海底遮蔽与经纬范围）
   */
  S.computeCoverage = function (field, origin, params, region) {
    const n = params.gridN || 96;
    const lons = U.linspace(region.lonMin, region.lonMax, n);
    const lats = U.linspace(region.latMin, region.latMax, n);
    const snr = new Float32Array(n * n), tlMap = new Float32Array(n * n);
    const oor = new Uint8Array(n * n);          // 无数据格（域外 / 海底之下 / 无声线解）
    const rMaxField = (field.ranges && field.ranges[field.ranges.length - 1]) || 0;
    const zTarget = params.targetDepth === undefined ? (params.sourceDepth || 50) : params.targetDepth;
    const src = origin || { lon: region.lonMin + (region.lonMax - region.lonMin) / 2, lat: region.latMin + (region.latMax - region.latMin) / 2 };
    const hasBathy = !!(region && region.elevation && region.elevation.length);
    let oorCount = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        // 目标深度在海底之下（或陆地）不是海水：无有效声场，灰化且不参与统计
        const bed = hasBathy ? OAS.Geo.depthAt(region, lons[i], lats[j]) : 1e9;
        if (!isFinite(bed) || bed < zTarget) {
          snr[k] = NaN; tlMap[k] = NaN; oor[k] = 1; oorCount++;
          continue;
        }
        const v = S.snrAtSource(field, src, params, lons[i], lats[j], zTarget);
        if (!isFinite(v)) { snr[k] = NaN; tlMap[k] = NaN; oor[k] = 1; oorCount++; continue; }
        const b = OAS.Geo.radialBearing(src.lon, src.lat, lons[i], lats[j]);
        snr[k] = v;
        tlMap[k] = S.tlFromField(field, b.az, b.range, zTarget);
      }
    }
    return { lons: Array.from(lons), lats: Array.from(lats), n, snr, tl: tlMap, oor, oorCount,
      rangeMax: rMaxField, dt: params.dt, src: { lon: src.lon, lat: src.lat, name: src.name || '' },
      params: Object.assign({}, params) };
  };


  /** 按检测阈值分区：2 可探测 / 1 临界 / 0 不可探测
   *  V2.4：域外 / 海底遮蔽格（oor）不计入统计——覆盖率按「有效水域格点」计算 */
  S.classify = function (cov, dt, marginDB) {
    const m = marginDB === undefined ? 6 : marginDB;
    const cls = new Uint8Array(cov.snr.length);
    let nd = 0, nc = 0, nu = 0, nValid = 0;
    for (let i = 0; i < cov.snr.length; i++) {
      if (cov.oor && cov.oor[i]) { cls[i] = 0; continue; }   // 无效格：灰化显示，不参与统计
      const v = cov.snr[i];
      if (v >= dt) { cls[i] = 2; nd++; }
      else if (v >= dt - m) { cls[i] = 1; nc++; }
      else { cls[i] = 0; nu++; }
      nValid++;
    }
    const total = Math.max(1, nValid);
    return { cls, nd, nc, nu, coverage: nd / total, criticalRatio: nc / total, nValid, nInvalid: cov.snr.length - nValid };
  };

  /** marching squares 等值线提取，返回线段数组（网格索引坐标）。n=列数, m=行数（默认方阵） */
  S.contour = function (grid, n, level, m) {
    m = m || n;
    const segs = [];
    const at = (i, j) => grid[j * n + i];
    for (let j = 0; j < m - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const v = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
        const idx = v.map(x => x >= level ? 1 : 0).join('');
        if (idx === '0000' || idx === '1111') continue;
        const e = [];
        const inter = (a, b, pa, pb) => {
          const t = U.clamp((level - a) / (b - a || 1e-9), 0, 1);
          return [U.lerp(pa[0], pb[0], t), U.lerp(pa[1], pb[1], t)];
        };
        const P = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
        for (let k = 0; k < 4; k++) {
          const k2 = (k + 1) % 4;
          if ((v[k] >= level) !== (v[k2] >= level)) e.push(inter(v[k], v[k2], P[k], P[k2]));
        }
        if (e.length >= 2) segs.push({ x1: e[0][0], y1: e[0][1], x2: e[1][0], y2: e[1][1] });
        if (e.length === 4) segs.push({ x1: e[2][0], y1: e[2][1], x2: e[3][0], y2: e[3][1] });
      }
    }
    return segs;
  };

  /** V7.3：被探范围 SNR 色标范围 —— 有效值取 p2~p98 分位（抗离群、远近场都留层次），
   *  再保证 DT 与 DT−6 两条分区界限一定落在色带内（界限两侧颜色可辨）。
   *  vals 里的「域外哨兵值」（= dt+999，见 drawCovMap）按 > dt+500 剔除。
   *  返回 {lo, hi}（整数 dB）。 */
  /* V7.4：被探范围配色（三维切面与 2D 切面共用同一套，口径唯一）
   *   红 = 可探测（SNR ≥ DT）、黄 = 临界（DT−6 ≤ SNR < DT）、绿 = 盲区（SNR < DT−6）。
   *   三色之间**平滑过渡**（不是三块硬色块）：把 SNR 归一化到 u ∈ [0,1]，
   *     u = 0  ↔ SNR = DT−12（纯绿，深盲区）
   *     u = 0.5 ↔ SNR = DT−6 （纯黄，临界线 / 盲区边界）
   *     u = 1  ↔ SNR = DT   （纯红，可探测线）
   *   即跨 12 dB 的绿→黄→红连续渐变，两侧端点外保持纯色；
   *   两条分区界限（DT−6 / DT）恰好落在纯黄与纯红上，与黑细线一一对应。 */
  /* V7.6：配色重做 —— 修掉两处让画面"发灰、红不像红"的根因
   *   ① 锚点色本身不够饱和：旧红 (214,69,65) 饱和度仅 70%、亮度 84%（砖红/暗红），
   *      旧绿 (56,158,104) 是灰绿、旧黄 (244,190,74) 是土黄；
   *      → 改用高饱和纯色：正红 (255,30,30) / 鲜黄 (255,212,0) / 鲜绿 (0,210,106)。
   *   ② 旧实现是 **RGB 通道线性插值**：绿↔黄的直线中点是橄榄色、黄↔红的中点是褐色，
   *      大片中间调因此天然低饱和 —— 这是"蒙了一层灰"的第二个来源；
   *      → 改为 **HSV 色相环最短路径插值**，中间色始终是高饱和的黄绿 / 橙，
   *      整幅图从绿到红是"亮绿→黄绿→鲜黄→橙→正红"的连续鲜艳过渡。
   *   语义锚点位置**不变**（u=0 纯绿 / u=0.5 纯黄 / u=1 纯红），
   *   两条黑色分区界限仍恰好落在纯黄与纯红上。 */
  const COV_G = [0, 210, 106], COV_Y = [255, 212, 0], COV_R = [255, 30, 30];
  S.COV_COLORS = { blind: COV_G, crit: COV_Y, detect: COV_R };
  S.COV_HEX = { blind: '#00d26a', crit: '#ffd400', detect: '#ff1e1e' };   // 图例色块 / 文档用
  const rgb2hsv = function (c) {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 1e-9) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, mx <= 1e-9 ? 0 : d / mx, mx];
  };
  const hsv2rgb = function (h, sat, v) {
    h = ((h % 360) + 360) % 360;
    const c = v * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return [U.clamp((r + m) * 255, 0, 255), U.clamp((g + m) * 255, 0, 255), U.clamp((b + m) * 255, 0, 255)];
  };
  /* HSV 插值：色相走最短弧，饱和度/明度各自线性 —— 中间色不会掉进灰调 */
  S.covMix = function (a, b, t) {
    const A = rgb2hsv(a), B = rgb2hsv(b);
    let dh = B[0] - A[0];
    if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
    return hsv2rgb(A[0] + dh * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  };
  S.covColor = function (v, dt) {
    if (!isFinite(v)) return null;
    const u = U.clamp((v - (dt - 12)) / 12, 0, 1);
    return u <= 0.5 ? S.covMix(COV_G, COV_Y, u / 0.5) : S.covMix(COV_Y, COV_R, (u - 0.5) / 0.5);
  };
  /* 颜色条（语义图例）用的 CSS 渐变：底=盲区绿 → 中=临界黄 → 顶=可探红。
   * V7.6：色标从 3 点加密到 11 点，按同一条 HSV 曲线采样 —— 浏览器在 sRGB 里线性插值，
   * 只有 3 个停靠点时色条中间又会变浑，与图上颜色对不上；11 点后逐段逼近曲线，视觉一致。 */
  S.covGradientCSS = function () {
    const c = a => 'rgb(' + Math.round(a[0]) + ',' + Math.round(a[1]) + ',' + Math.round(a[2]) + ')';
    const parts = [];
    const N = 10;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const col = u <= 0.5 ? S.covMix(COV_G, COV_Y, u / 0.5) : S.covMix(COV_Y, COV_R, (u - 0.5) / 0.5);
      parts.push(c(col) + ' ' + (u * 100).toFixed(0) + '%');
    }
    return 'linear-gradient(to top,' + parts.join(',') + ')';
  };


  /** 统计：TL 分布、最大探测距离、覆盖率 */
  S.statistics = function (field, cov, cls, params) {
    const tl = field.tl[0];
    let mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
    for (let i = 0; i < tl.length; i++) { if (!isFinite(tl[i])) continue; mn = Math.min(mn, tl[i]); mx = Math.max(mx, tl[i]); sum += tl[i]; cnt++; }
    // 沿主方位求 DT 对应的最大探测距离
    let maxDetectRange = 0;
    const rs = field.ranges, nd = field.depths.length;
    const iz = U.clamp(Math.round((params.targetDepth || 50) / (field.depths[nd - 1] || 1) * (nd - 1)), 0, nd - 1);
    const eqParams = params;
    for (let j = 0; j < rs.length; j++) {
      const tlv = field.tl[0][j * nd + iz];
      const eq = S.equation({ mode: params.mode, sl: params.sl, tl: tlv, nl: params.nl, di: params.di, dt: params.dt, ts: params.ts });
      if (eq.detect) maxDetectRange = rs[j];
    }
    return {
      tlMin: mn, tlMax: mx, tlMean: sum / Math.max(1, cnt),
      maxDetectRange, coverage: cls.coverage, criticalRatio: cls.criticalRatio,
      detectCells: cls.nd, criticalCells: cls.nc, undetectCells: cls.nu,
      outOfRangeCells: cov.oorCount || 0,
      nCells: cov.n * cov.n
    };
  };

  /** 生成态势输出报告（HTML 字符串，含图表占位与全部参数） */
  S.reportHTML = function (ctx) {
    const { project, env, sources, receivers, cfg, cov, cls, modelInfo } = ctx;
    // params（声呐方程各项）与 stats 允许缺省，报告在仅有场级结果时也能生成
    const params = ctx.params || {};
    const stats = ctx.stats || { tlMin: 0, tlMax: 0, tlMean: 0, maxDetectRange: 0, coverage: 0,
      criticalRatio: 0, detectCells: 0, criticalCells: 0, undetectCells: 0, outOfRangeCells: 0, nCells: 0 };
    const f2 = v => U.fmt(v, 1);
    const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const srcRows = sources.map(s => `<tr><td>${esc(s.name)}</td><td>${f2(s.lon)}</td><td>${f2(s.lat)}</td><td>${f2(s.depth)}</td><td>${f2(s.sl)}</td><td>${f2(s.freq)}</td></tr>`).join('');
    const rxRows = receivers.map(r => `<tr><td>${esc(r.name)}</td><td>${f2(r.lon)}</td><td>${f2(r.lat)}</td><td>${f2(r.depth)}</td><td>${esc(r.type)}</td><td>${f2(r.dt)}</td></tr>`).join('');
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>海洋声传播信号级仿真系统 — 态势报告</title>
<style>body{font-family:"Microsoft YaHei",sans-serif;margin:36px;color:#1a2330;line-height:1.6}h1{font-size:22px;border-bottom:2px solid #1b4f72;padding-bottom:8px}h2{font-size:16px;margin-top:26px;color:#1b4f72;border-left:4px solid #1b4f72;padding-left:9px}table{border-collapse:collapse;width:100%;font-size:13px;margin-top:8px}th,td{border:1px solid #ccd6e0;padding:6px 9px;text-align:left}th{background:#eef3f8}.kv{display:grid;grid-template-columns:180px 1fr;gap:4px 14px;font-size:13px}.kv b{color:#1b4f72}small{color:#5a6b7c}.foot{margin-top:30px;font-size:11px;color:#7a8898;border-top:1px solid #ddd;padding-top:10px}</style></head><body>
<h1>海洋声传播信号级仿真系统 — 仿真态势报告</h1>
<p><small>项目：${esc(project.name)} ｜ 生成时间：${new Date().toLocaleString('zh-CN')} ｜ 软件版本 ${OAS.version}</small></p>
<h2>一、仿真区域与地形数据源</h2>
<div class="kv"><b>区域名称</b><span>${esc(project.region && project.region.name)}</span>
<b>经纬度范围</b><span>${f2(project.region && project.region.lonMin)}°E ~ ${f2(project.region && project.region.lonMax)}°E，${f2(project.region && project.region.latMin)}°N ~ ${f2(project.region && project.region.latMax)}°N</span>
<b>水深数据源</b><span>GEBCO_2026 全球水深网格（15″）真实子集，离线内置</span>
<b>数据溯源</b><span>basketId ${esc((OAS.GebcoSamples || {}).meta && OAS.GebcoSamples.meta.basketId)} ｜ ${esc((OAS.GebcoSamples || {}).meta && OAS.GebcoSamples.meta.portal)}</span>
<b>水深范围</b><span>${f2(project.region && project.region.stats && project.region.stats.minDepth)} ~ ${f2(project.region && project.region.stats && project.region.stats.maxDepth)} m</span></div>
<h2>二、海洋环境参数</h2>
<div class="kv"><b>月份 / 剖面</b><span>${env.month} 月 ｜ ${esc(env.template)}（${esc(env.profileOrigin || '气候态模板')}）</span>
<b>声道轴深度</b><span>${f2(OAS.Env.channelAxis(env))} m</span>
<b>表层 / 底层声速</b><span>${f2(env.ssp[0].c)} / ${f2(env.ssp[env.ssp.length - 1].c)} m/s</span>
<b>海底底质</b><span>${esc((OAS.Env.bottomTypes[env.bottomType] || {}).name)} ｜ 底质分区 ${env.bottomZones.length} 块</span>
<b>海面风速</b><span>${f2(env.windSpeed)} m/s ｜ 海面 RMS 粗糙度 ${f2(OAS.Env.surfaceRoughness(env.windSpeed))} m</span>
<b>吸收系数 @${f2(cfg.freq)}Hz</b><span>${f2(OAS.Env.thorpDBperKm(cfg.freq))} dB/km（Thorp）× ${f2(env.absorptionFactor)}</span></div>
<h2>三、声源配置</h2><table><tr><th>名称</th><th>经度(°E)</th><th>纬度(°N)</th><th>深度(m)</th><th>SL(dB re 1μPa·m)</th><th>中心频率(Hz)</th></tr>${srcRows}</table>
<h2>四、接收阵列 / 监测点</h2><table><tr><th>名称</th><th>经度</th><th>纬度</th><th>深度(m)</th><th>类型</th><th>DT(dB)</th></tr>${rxRows}</table>
<h2>五、传播模型与计算设置</h2>
<div class="kv"><b>模型</b><span>${esc(modelInfo.name)}</span><b>适用频段</b><span>${esc(modelInfo.band)}</span>
<b>适用距离</b><span>${esc(modelInfo.range)}</span><b>中心频率</b><span>${f2(cfg.freq)} Hz</span>
<b>声源深度 / 最大距离</b><span>${f2(cfg.srcDepth)} m / ${f2(cfg.maxRange / 1000)} km</span>
<b>叠加方式</b><span>${cfg.coherence ? '相干（保留相位）' : '非相干（能量叠加）'} ｜ ${cfg.spreading === 'spherical' ? '球面扩展 20log r' : (cfg.spreading === 'custom' ? '可调扩展 ' + (isFinite(cfg.spreadN) ? cfg.spreadN : 15) + 'log r' : '柱面扩展 10log r')}</span>
<b>网格精度</b><span>${esc(cfg.resolution)} ｜ ${cfg.nAzimuth} 方位 × ${cfg.nRange} 距离 × ${cfg.nDepth} 深度</span></div>
<h2>六、传播损失与探测效能统计</h2>
<div class="kv"><b>声呐方程</b><span>${ctx.params.mode === 'active' ? 'SL − 2TL + TS − NL + DI ≥ DT' : 'SL − TL − NL + DI ≥ DT'}</span>
<b>TL 最小 / 最大 / 平均</b><span>${f2(stats.tlMin)} / ${f2(stats.tlMax)} / ${f2(stats.tlMean)} dB</span>
<b>最大探测距离</b><span>${f2(stats.maxDetectRange / 1000)} km</span>
<b>探测覆盖率</b><span>${f2(stats.coverage * 100)} %（可探测网格 ${stats.detectCells} / ${stats.nCells}）</span>
<b>临界区占比</b><span>${f2(stats.criticalRatio * 100)} %</span>
<b>检测阈 DT</b><span>${f2(ctx.params.dt)} dB ｜ NL ${f2(ctx.params.nl)} dB ｜ DI ${f2(ctx.params.di)} dB ｜ TS ${f2(ctx.params.ts)} dB</span></div>
<h2>七、结论</h2><p>在给定环境与声源/接收配置下，${ctx.params.mode === 'active' ? '主动' : '被动'}声呐可探测区域覆盖 ${f2(stats.coverage * 100)}%，
最大探测距离约 ${f2(stats.maxDetectRange / 1000)} km。影区（不可探测区）主要由声速剖面折射、
海面/海底反射损失与介质吸收共同形成；临界区随检测阈 DT 变化敏感。详细切面与信号波形见软件绘图面板。</p>
<div class="foot">声明：本报告地形数据全部溯源 GEBCO_2026 公开数据集，未生成任何虚构水深；环境剖面为可编辑的典型气候态模板；
所有传播损失由物理传播模型计算，信号波形由本征声线/多频信道与发射信号卷积合成。本报告仅供科研仿真使用。</div>
</body></html>`;
  };

  OAS.Sonar = S;
})(window.OAS);
