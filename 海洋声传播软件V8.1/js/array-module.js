/* ============================================================================
 * array-module.js —— 监测点与接收声呐阵列模块（接收端）
 * 内置典型水声阵列几何；按各本征声线的到达角生成阵元级多通道信号；
 * 常规波束形成 CBF（频域加权延时求和）+ 方位谱 / 方位历程图。
 * V6.3：自适应波束形成（MVDR/Capon）的预留开关已删除——只有 CBF 一条实现路径。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  const A = {};

  /* -------------------------------------------------------------- 阵列库 */
  A.library = {
    point:        { cat: '监测点',     name: '单点监测接收机', n: 1,   spacing: 0,    note: '记录时域波形、传播损失、多途到达结构' },
    towed_single: { cat: '拖曳阵',     name: '拖曳线列阵（单线）', n: 64, spacing: 0.75, note: '单根长线列， tow depth 可设' },
    towed_multi:  { cat: '拖曳阵',     name: '拖曳多线阵', n: 96, spacing: 0.75, note: '三根平行线列，抑制左右舷模糊' },
    towed_body:   { cat: '拖曳阵',     name: '拖体阵', n: 24, spacing: 0.25, note: '短基线拖体，紧凑型' },
    bow:          { cat: '平台阵',     name: '球鼻艏阵（舰首阵）', n: 32, spacing: 0.35, note: '半球/共形曲面阵，主瓣指向舰首' },
    flank:        { cat: '平台阵',     name: '舷侧阵（共形阵）', n: 48, spacing: 0.5,  note: '沿舷侧长线列，低频远距离' },
    planar:       { cat: '平台阵',     name: '面阵', n: 64, spacing: 0.4,  note: '8×8 矩形平面阵' },
    cylindrical:  { cat: '平台阵',     name: '圆柱阵', n: 48, spacing: 0.3,  note: '圆周 24×2 层' },
    seabed_fixed: { cat: '海底固定阵', name: '海底固定观测阵', n: 16, spacing: 2.0,  note: '坐底水平线列' },
    seabed_net:   { cat: '海底固定阵', name: '海底阵网', n: 64, spacing: 5.0,  note: '网格状分布式海底阵' },
    small:        { cat: '小型阵',     name: '小型换能器阵', n: 8,  spacing: 0.2,  note: '短基元线阵' }
  };
  /* V6.2：接收单元库下拉顺序（与声源面板同一套交互：点击即添加，右侧带「＋ 新增」标志） */
  A.addOrder = ['point', 'towed_single', 'towed_multi', 'towed_body',
    'bow', 'flank', 'planar', 'cylindrical',
    'seabed_fixed', 'seabed_net', 'small'];

  /* ----------------------------------------------------- 接收对象构造 */
  A.create = function (key, opts) {
    const L = A.library[key] || A.library.point;
    return Object.assign({}, {
      id: 'rx_' + Math.random().toString(36).slice(2, 9),
      type: key === 'point' ? 'point' : 'array',
      arrayKey: key, name: L.name,
      cat: L.cat,
      /* V6.2：自动编号标记（单点监测接收机1 / 2）—— 自定义名称不参与重编号 */
      autoName: !(opts && opts.name),
      lon: 114.5, lat: 14.5, depth: 80,
      nElements: L.n, spacing: L.spacing,
      heading: 0, tilt: 0,                 // deg，航向（正北顺时针）、俯仰
      elementDirectivity: 'omni',
      ag: 0, nl: 62, dt: 6, pfa: 1e-4,  // 阵列增益AG(dB)、自噪声级NL(dB re 1μPa)、检测阈DT(dB)、虚警概率
      /* V6.6：接收灵敏度 M（dB re 1 V/μPa）—— 只用于把接收声压换算成电压显示，
       * 不进入传播 / 信道 / 声呐方程。取 −200 dB（典型压电陶瓷水听器：1 Pa → 100 μV）；
       * 实际设备的标定值（含前放增益折算）应在本面板改成真实值。 */
      sens: -200,
      /* V6.3：删 beamMethod / followPlatform —— 波束形成只有 CBF 一种实现（MVDR 于 V5.8 删除），
       *       平台不运动（无时变几何），两个字段从未参与任何计算。 */
      enabled: true,
      note: L.note
    }, opts || {});
  };
  /* ------------------------------------------------- 阵元几何（局部米） */
  /** 返回局部坐标 [x(东), y(北), z(向下)]；随后按 heading/tilt 旋转 */
  A.elementPositions = function (rx) {
    const n = Math.max(1, rx.nElements | 0), d = rx.spacing, out = [];
    switch (rx.arrayKey) {
      case 'point': out.push([0, 0, 0]); break;
      case 'flank': case 'towed_single': case 'seabed_fixed': case 'small': {
        for (let i = 0; i < n; i++) out.push([0, (i - (n - 1) / 2) * d, 0]);
        break;
      }
      case 'towed_multi': {
        const lines = 3, per = Math.max(2, Math.round(n / lines));
        for (let l = 0; l < lines; l++) for (let i = 0; i < per; i++)
          out.push([(l - 1) * d * 2, (i - (per - 1) / 2) * d, 0]);
        break;
      }
      case 'towed_body': {
        const cols = 4, rows = Math.max(2, Math.round(n / cols));
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
          out.push([(c - (cols - 1) / 2) * d, (r - (rows - 1) / 2) * d, 0]);
        break;
      }
      case 'seabed_net': {
        const side = Math.max(2, Math.round(Math.sqrt(n)));
        for (let r = 0; r < side; r++) for (let c = 0; c < side; c++)
          out.push([(c - (side - 1) / 2) * d, (r - (side - 1) / 2) * d, 0]);
        break;
      }
      case 'planar': {
        const side = Math.max(2, Math.round(Math.sqrt(n)));
        for (let r = 0; r < side; r++) for (let c = 0; c < side; c++)
          out.push([(c - (side - 1) / 2) * d, 0, (r - (side - 1) / 2) * d]);
        break;
      }
      case 'cylindrical': {
        const per = Math.max(4, Math.round(n / 2)), R = Math.max(0.2, per * d / (2 * Math.PI));
        for (let l = 0; l < 2; l++) for (let i = 0; i < per; i++) {
          const th = 2 * Math.PI * i / per;
          out.push([R * Math.cos(th), R * Math.sin(th), (l - 0.5) * d]);
        }
        break;
      }
      case 'bow': {
        const R = Math.max(0.3, n * d / 12);
        for (let i = 0; i < n; i++) {
          const th = 2 * Math.PI * i / n, ph = Math.PI * (0.25 + 0.5 * (i % 3) / 3);
          out.push([R * Math.sin(ph) * Math.cos(th), R * Math.sin(ph) * Math.sin(th), -R * Math.cos(ph)]);
        }
        break;
      }
      default:
        for (let i = 0; i < n; i++) out.push([0, (i - (n - 1) / 2) * d, 0]);
    }
    // 旋转：heading 绕竖直轴（z），tilt 绕 x 轴
    const h = U.deg2rad(rx.heading || 0), t = U.deg2rad(rx.tilt || 0);
    const ch = Math.cos(h), sh = Math.sin(h), ct = Math.cos(t), st = Math.sin(t);
    return out.map(([x, y, z]) => {
      const x1 = x * ch + y * sh, y1 = -x * sh + y * ch;      // 水平旋转
      const y2 = y1 * ct - z * st, z2 = y1 * st + z * ct;      // 俯仰
      return [x1, y2, z2];
    });
  };

  /** 阵列指向性指数 DI（线阵宽带近似 10log10(2L/λ)，面阵按孔径面积） */
  A.directivityIndex = function (rx, freq, c) {
    if (rx.type === 'point') return 0;
    const lambda = c / Math.max(1, freq);
    const L = Math.max(rx.spacing, (rx.nElements - 1) * rx.spacing);
    let di = 10 * Math.log10(Math.max(1, 2 * L / lambda));
    if (rx.arrayKey === 'planar' || rx.arrayKey === 'seabed_net' || rx.arrayKey === 'cylindrical' || rx.arrayKey === 'bow') di += 3;
    return di;
  };

  /* -------------------------------------------- 本征声线到达方向单位向量 */
  /** 由掠射角与源->接收水平方位得到三维到达方向（z 向下为正） */
  function arrivalDirection(grazingDeg, azRad) {
    const g = U.deg2rad(grazingDeg);
    return [Math.cos(g) * Math.sin(azRad), Math.cos(g) * Math.cos(azRad), Math.sin(g)];
  }

  /**
   * 由本征声线到达结构生成多通道时域信号。
   * H_m(f) = Σ_n A_n exp[-i2πf(τ_n + Δτ_{n,m})] exp(iΦ_n)
   * Δτ_{n,m} = -(r_m · u_n)/c，u_n 为该本征声线的**波达方向**单位向量
   * （从阵指向声源的目标方位，即 radialBearing(接收→声源).az；沿 u_n 的阵元离声源更近、
   * 到达更早，故 Δτ 取负）。V3.0 修正：app 端须传「接收→声源」方位（旧版误传
   * 「声源→接收」传播方位导致阵元时延镜像，显示端靠扫描反向抵消掩盖）。
   * V2.5 时序修正：opts.nfft 按整条接收记录补零（与主信道一致，t=0 = 发射起始，
   * 多途不再绕回）；opts.recStart/recLen 只截取记录中的一段做波束形成（控计算量），
   * 返回的 t0 为该段在整条记录中的起始时刻（s），时间轴仍为绝对时轴。
   * V5.8：阵元指向性 elementDirectivity 真实参与——cardioid（心形）阵元按
   * 波达方向与阵轴向（heading）夹角加权 g = 0.5(1+cosθ)；旧版只存不算
   * （参数关联审计 B 项发现）。
   * 返回 {channels: Float64Array[], fs, T, t0, positions, arrivals}
   */
  A.channelSignals = function (rx, arrivals, srcWave, fs, c, azRad, opts) {
    opts = opts || {};
    const pos = A.elementPositions(rx);
    const M = pos.length, N = srcWave.length;
    const recStart = Math.max(0, opts.recStart || 0);
    const recLen = Math.max(N, opts.recLen || N);
    const nfft = opts.nfft || U.nextPow2(Math.max(N, recStart + recLen));
    // V5.8：阵轴向单位向量（heading 从正北顺时针 → 东-北-下坐标系）
    const hRad = U.deg2rad(rx.heading || 0);
    const axis = rx.elementDirectivity === 'cardioid' ? [Math.sin(hRad), Math.cos(hRad), 0] : null;
    // 源信号频谱
    const sr = new Float64Array(nfft), si = new Float64Array(nfft);
    sr.set(srcWave.subarray(0, Math.min(N, nfft)));
    U.fft(sr, si, false);
    const channels = [];
    for (let m = 0; m < M; m++) {
      const hr = new Float64Array(nfft), hi = new Float64Array(nfft);
      const r = pos[m];
      for (const a of arrivals) {
        const g = a.grazingDeg === undefined ? 0 : a.grazingDeg;
        const u = arrivalDirection(g, azRad || 0);
        const dtau = -(r[0] * u[0] + r[1] * u[1] + r[2] * u[2]) / c;
        // V5.8：心形阵元灵敏度 0.5(1+cosθ)，θ = 波达方向与阵轴向夹角
        const elGain = axis ? 0.5 * (1 + (axis[0] * u[0] + axis[1] * u[1] + axis[2] * u[2])) : 1;
        const amp = a.amp * elGain;
        const tau = a.tau + dtau;
        for (let k = 0; k < nfft; k++) {
          const f = k < nfft / 2 ? k * fs / nfft : (k - nfft) * fs / nfft;
          const ph = -2 * Math.PI * f * tau + (a.phase || 0);
          hr[k] += amp * Math.cos(ph);
          hi[k] += amp * Math.sin(ph);
        }
      }
      const xr = new Float64Array(nfft), xi = new Float64Array(nfft);
      for (let k = 0; k < nfft; k++) {
        xr[k] = sr[k] * hr[k] - si[k] * hi[k];
        xi[k] = sr[k] * hi[k] + si[k] * hr[k];
      }
      U.fft(xr, xi, true);
      const end = Math.min(nfft, recStart + recLen);
      channels.push(Float64Array.from(xr.subarray(recStart, end)));
    }
    return { channels, fs, T: channels[0].length / fs, t0: recStart / fs, positions: pos, arrivals };
  };

  /* --------------------------------------------------------- 波束形成 */
  /**
   * 常规波束形成 CBF：对扫描方位 az（**波达方向** = 从阵指向声源的目标方位）做延时求和，
   * 频域加权（Hamming）延时求和，返回各方位输出功率(dB)与波束时域；峰值方位即目标方位估计。
   * V6.3：删 opts.method 与返回的 method 字段 —— 'mvdr' 是 V5.8 起就不再实现的预留位，
   *       留下只会让调用方以为「可以切波束方法」，而实际只有 CBF 一条路径。
   */
  A.beamform = function (multi, fs, c, opts) {
    opts = opts || {};
    const nAz = opts.nAz || 180, pos = multi.positions, M = pos.length, N = multi.channels[0].length;
    const nfft = U.nextPow2(N);
    // 各通道 FFT
    const CR = [], CI = [];
    for (let m = 0; m < M; m++) {
      const re = new Float64Array(nfft), im = new Float64Array(nfft);
      re.set(multi.channels[m].subarray(0, Math.min(N, nfft)));
      U.fft(re, im, false); CR.push(re); CI.push(im);
    }
    const azs = U.linspace(0, 360, nAz), power = new Float64Array(nAz);
    const beamSignals = [];
    const w = opts.window === 'rect' ? null : 'hamming';
    const wm = new Float64Array(M);
    for (let m = 0; m < M; m++) wm[m] = w === 'hamming' ? 0.54 - 0.46 * Math.cos(2 * Math.PI * m / Math.max(1, M - 1)) : 1;
    let wsum = 0; for (let m = 0; m < M; m++) wsum += wm[m];
    for (let a = 0; a < nAz; a++) {
      const az = U.deg2rad(azs[a]);
      const u = [Math.sin(az), Math.cos(az), 0];
      const yr = new Float64Array(nfft), yi = new Float64Array(nfft);
      for (let m = 0; m < M; m++) {
        // V3.0 方位约定修正：扫描方位 az 为**波达方向**（从阵指向声源的目标方位）。
        // 阵元 m 相对波达方向 u 的投影为正（更靠近声源）→ 应更早收到 → 导前 +pos·u/c；
        // 与 channelSignals 的 azRad（波达方向）定义配套，峰值直接落在目标方位上。
        const dtau = (pos[m][0] * u[0] + pos[m][1] * u[1] + pos[m][2] * u[2]) / c;
        for (let k = 0; k < nfft; k++) {
          const f = k < nfft / 2 ? k * fs / nfft : (k - nfft) * fs / nfft;
          const ph = -2 * Math.PI * f * dtau;
          const cr = Math.cos(ph), ci = Math.sin(ph);
          yr[k] += wm[m] * (CR[m][k] * cr - CI[m][k] * ci);
          yi[k] += wm[m] * (CR[m][k] * ci + CI[m][k] * cr);
        }
      }
      let e = 0;
      for (let k = 0; k < nfft; k++) e += yr[k] * yr[k] + yi[k] * yi[k];
      power[a] = e / (wsum * wsum);
      if (opts.returnBeams) {
        U.fft(yr, yi, true);
        beamSignals.push(Float64Array.from(yr.subarray(0, N)));
      }
    }
    let mx = 0; for (let a = 0; a < nAz; a++) mx = Math.max(mx, power[a]);
    const db = new Float64Array(nAz);
    for (let a = 0; a < nAz; a++) db[a] = 10 * Math.log10(Math.max(power[a], 1e-30) / Math.max(mx, 1e-30));
    return { azimuths: Array.from(azs), powerDB: db, beamSignals, nElements: M };
  };

  /** 方位历程图：把时间序列分段做 CBF，得到 [时间][方位] 矩阵。opts.t0 = 窗口起始绝对时刻 */
  A.bearingTimeRecord = function (multi, fs, c, opts) {
    opts = opts || {};
    const seg = opts.segLen || Math.max(256, Math.round(fs * 0.2));
    const hop = opts.hop || Math.floor(seg / 2);
    const N = multi.channels[0].length, nSeg = Math.max(1, Math.floor((N - seg) / hop) + 1);
    const t0 = opts.t0 || multi.t0 || 0;
    const mat = [], times = new Float64Array(nSeg);
    for (let s = 0; s < nSeg; s++) {
      const off = s * hop;
      const sub = { positions: multi.positions, channels: multi.channels.map(ch => ch.subarray(off, Math.min(N, off + seg))) };
      const b = A.beamform(sub, fs, c, { nAz: opts.nAz || 120 });
      mat.push(b.powerDB); times[s] = t0 + (off + seg / 2) / fs;
    }
    return { mat, times, azimuths: Array.from(U.linspace(0, 360, opts.nAz || 120)) };
  };

  /* V6.2：删除「批量导入 CSV / 导出 CSV」按钮，导出函数一并移除
   * （接收单元参数在界面直接编辑，方案级保存用「保存结果方案」JSON）。 */

  /* V6.2：同类型接收单元自动编号 —— 与声源面板规则一致：
   * 基础名 = 接收单元库名称；同类型 ≥ 2 个时才编号；autoName=false 的自定义名不改。 */
  A.baseName = function (r) {
    const L = A.library[r && r.arrayKey];
    if (L) return L.name;
    return String((r && r.name) || '接收单元').replace(/\d+$/, '');
  };
  A.renumber = function (list) {
    const arr = list || [];
    const cnt = {};
    for (const r of arr) if (r && r.autoName !== false) {
      const b = A.baseName(r); cnt[b] = (cnt[b] || 0) + 1;
    }
    const k = {};
    for (const r of arr) {
      if (!r || r.autoName === false) continue;
      const b = A.baseName(r);
      if (cnt[b] > 1) { k[b] = (k[b] || 0) + 1; r.name = b + k[b]; }
      else r.name = b;
    }
    return arr;
  };

  OAS.Array = A;
})(window.OAS);
