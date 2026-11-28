/* ============================================================================
 * env-module.js —— 海洋环境场模块
 * 声速剖面 SSP / 温度·盐度·密度剖面 / 季节模板 / Thorp 吸收
 * 海底底质分区与反射损失 / 海面风浪粗糙度与反射损失 / 环境方案导入导出
 *
 * 物理依据：
 *  - Mackenzie(1981) 9 项声速经验公式（由 T/S/D 计算 c，保证 T-S-c 自洽）
 *  - Munk(1974) 标准深海声道剖面
 *  - Thorp(1967) 海水吸收公式（硼酸弛豫 + 硫酸镁弛豫 + 纯水粘滞）
 *  - 流体-流体界面压力反射系数（含全内反射临界掠射角与相位）
 *  - Rayleigh 粗糙度相干反射因子 exp(-2 k_z² σ²)
 *  - Pierson-Moskowitz 充分成长风浪有效波高 Hs ≈ 0.0246 U²
 *
 * 数据诚实性声明：本模块生成的是「典型气候态 / 标准水声剖面模板」，属可编辑的
 * 工程典型值，非某次实测数据。用户可导入 WOA / Argo / CTD 实测剖面 CSV 覆盖。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  const E = {};

  /* --------------------------------------------------------- 声速 / 密度公式 */
  /** Mackenzie 1981: T(°C), S(PSU), D(m) -> c(m/s) */
  E.mackenzie = function (T, S, D) {
    return 1448.96 + 4.591 * T - 5.304e-2 * T * T + 2.374e-4 * T * T * T
      + 1.340 * (S - 35) + 1.630e-2 * D + 1.675e-7 * D * D
      - 1.025e-2 * T * (S - 35) - 7.139e-13 * T * D * D * D;
  };
  /** 海水密度近似（UNESCO 线性化，kg/m³），用于声阻抗 */
  E.density = function (T, S, D) {
    return 1024.5 + 0.76 * (S - 35) - 0.17 * (T - 10) + 4.5e-3 * D;
  };

  /* --------------------------------------------------------------- 底质参数库 */
  /* Hamilton 典型沉积物参数；rho 为 g/cm³，c 为 m/s，absDBperLambda 吸收 */
  E.bottomTypes = {
    clay:     { name: '黏土/软泥', rho: 1.50, c: 1500, absDBperLambda: 0.20, rough: 0.05, lossFloor: 1.0, scatter: 0.15 },
    silt:     { name: '淤泥',     rho: 1.60, c: 1580, absDBperLambda: 0.35, rough: 0.08, lossFloor: 1.8, scatter: 0.25 },
    sand:     { name: '砂',       rho: 1.90, c: 1700, absDBperLambda: 0.60, rough: 0.15, lossFloor: 3.0, scatter: 0.45 },
    sandstone:{ name: '砂岩',     rho: 2.20, c: 2400, absDBperLambda: 0.35, rough: 0.25, lossFloor: 4.5, scatter: 0.60 },
    rock:     { name: '岩石',     rho: 2.50, c: 3500, absDBperLambda: 0.20, rough: 0.35, lossFloor: 6.0, scatter: 0.80 },
    coral:    { name: '珊瑚礁',   rho: 2.40, c: 3000, absDBperLambda: 0.50, rough: 0.45, lossFloor: 5.0, scatter: 1.00 }
  };
  E.seawater = { rho: 1.024, cRef: 1500 };   // g/cm³, m/s

  /* ------------------------------------------------------------- Thorp 吸收 */
  /**
   * Thorp 公式，f 单位 kHz，返回 dB/km。
   * α = 0.11 f²/(1+f²) + 44 f²/(4100+f²) + 2.75e-4 f² + 0.003
   * 四项依次为：硼酸 B(OH)3 弛豫、MgSO4 弛豫、纯水粘滞、高频/其它残余项。
   */
  E.thorpDBperKm = function (fHz) {
    const f = fHz / 1000;
    const f2 = f * f;
    return 0.11 * f2 / (1 + f2) + 44 * f2 / (4100 + f2) + 2.75e-4 * f2 + 0.003;
  };
  /** 总吸收 dB/km（含用户倍率与体积散射附加） */
  E.absorptionDBperKm = function (fHz, env) {
    const base = E.thorpDBperKm(fHz) * (env.absorptionFactor === undefined ? 1 : env.absorptionFactor);
    const vol = (env.volumeScatter || 0) * (fHz / 1000);
    return base + vol;
  };
  /* --------------------------------------------------------------- SSP 模板 */
  /**
   * 由温盐深剖面生成等间隔 SSP。
   * zs: 深度数组(m)  Ts: 温度(°C)  Ss: 盐度(PSU)
   */
  E.profileFromTS = function (zs, Ts, Ss) {
    const ssp = [];
    const rho = [];
    for (let i = 0; i < zs.length; i++) {
      const T = U.interp1(zs, Ts, zs[i]);
      const S = U.interp1(zs, Ss, zs[i]);
      ssp.push({ z: zs[i], c: E.mackenzie(T, S, zs[i]) });
      rho.push(E.density(T, S, zs[i]));
    }
    return { ssp, T: Ts.slice(), S: Ss.slice(), rho, z: zs.slice() };
  };

  /**
   * 典型气候态温度剖面（按月份 + 纬度带）。
   * 返回 {z, T, S}； z 从 0 到 zMax。
   * 说明：温带/热带季节差异主要体现在混合层深度与温跃层强度。
   */
  E.climateTS = function (month, latDeg, zMax, nz) {
    month = U.clamp(Math.round(month), 1, 12);
    const absLat = Math.abs(latDeg);
    const tropical = absLat < 23.5;
    // 季节权重：北半球夏季 6-8 月最强，冬季 12-2 月最弱（南半球反相）
    const hemi = latDeg >= 0 ? 1 : -1;
    const season = Math.cos((month - (hemi > 0 ? 7 : 1)) * Math.PI / 6); // -1..1
    const summer = (season + 1) / 2;                                     // 0 冬 .. 1 夏
    const T0 = tropical ? (27.5 + 1.5 * summer) : (8 + 16 * summer);      // 表层温度
    const Tdeep = tropical ? 4.2 : 3.0;
    const mixed = tropical ? (30 + 25 * (1 - summer)) : (30 + 170 * (1 - summer)); // 混合层深度
    const thermo = tropical ? 220 : 420;                                   // 温跃层厚度
    const zs = U.linspace(0, zMax, nz || 101);
    const Ts = [], Ss = [];
    const S0 = 34.4, Sdeep = 34.9;
    for (let i = 0; i < zs.length; i++) {
      const z = zs[i];
      let T;
      if (z <= mixed) {
        T = T0 - 0.3 * (z / Math.max(mixed, 1));        // 混合层近似等温
      } else {
        const q = U.clamp((z - mixed) / thermo, 0, 1);
        T = Tdeep + (T0 - Tdeep) * Math.exp(-2.2 * q * q - 0.35 * q);
        T -= 0.0004 * (z - mixed);                        // 深层微弱递减
      }
      const Sq = U.clamp(z / 800, 0, 1);
      const S = S0 + (Sdeep - S0) * Sq + 0.15 * Math.exp(-Math.pow((z - 120) / 120, 2)); // 次表层盐度极大
      Ts.push(T); Ss.push(S);
    }
    return { z: Array.from(zs), T: Ts, S: Ss, meta: { month, latDeg, tropical, summer, mixed, T0, Tdeep } };
  };

  /** 由月份 + 纬度生成完整环境剖面（推荐入口） */
  E.seasonalProfile = function (month, latDeg, zMax, nz) {
    const ts = E.climateTS(month, latDeg, zMax, nz);
    const p = E.profileFromTS(ts.z, ts.T, ts.S);
    return { ssp: p.ssp, T: p.T, S: p.S, rho: p.rho, z: p.z, meta: ts.meta, origin: 'climate-template' };
  };

  /** Munk 标准深海声道剖面 c(z)=1500[1+ε(e^{-η}+η-1)], η=2(z-z_a)/B */
  E.munk = function (zMax, nz, opts) {
    opts = opts || {};
    const za = opts.axis || 1000, B = opts.B || 1000, eps = opts.eps || 0.0057;
    const cAxis = opts.cAxis || 1500;
    const zs = U.linspace(0, zMax, nz || 121), ssp = [];
    for (let i = 0; i < zs.length; i++) {
      const eta = 2 * (zs[i] - za) / B;
      ssp.push({ z: zs[i], c: cAxis * (1 + eps * (Math.exp(-eta) + eta - 1)) });
    }
    // 配套温度：由 c 反推近似温度（保持正压趋势），仅供显示
    const T = zs.map(z => U.clamp(20 - 0.018 * z, 2, 30));
    const S = zs.map(() => 34.7);
    const rho = zs.map((z, i) => E.density(T[i], S[i], z));
    return { ssp, T, S, rho, z: Array.from(zs), meta: { type: 'munk', axis: za }, origin: 'munk-standard' };
  };

  /** 典型解析剖面模板：等声速 / 负梯度 / 正梯度 / 表层声道 / 深海声道 / Munk */
  E.templates = {
    isothermal: { name: '等声速剖面 (c=1500 m/s)', desc: '无折射基准算例，声线为直线，用于检验反射与吸收实现。' },
    negative:   { name: '负梯度剖面 (浅海夏季)', desc: '声速随深度减小，声线向下弯曲、频繁触底，远处形成影区。' },
    positive:   { name: '正梯度剖面 (冬季表层)', desc: '声速随深度增大，声线向上弯曲，形成表面声道。' },
    surfaceDuct:{ name: '表层声道 (混合层声道)', desc: '等温混合层 + 强温跃层，声能量被束缚于表层，声道外为影区。' },
    deepChannel:{ name: '深海声道 (SOFAR)', desc: '声道轴处声速最小，声线绕轴折返，形成会聚区。' },
    munk:       { name: 'Munk 标准剖面', desc: 'Munk(1974) 解析深海声道，会聚区经典检验算例。' },
    climate:    { name: '季节气候态剖面', desc: '按月份与纬度生成的典型温盐剖面，经 Mackenzie 公式换算声速。' }
  };

  E.makeProfile = function (key, opts) {
    opts = opts || {};
    const zMax = opts.zMax || 5000, nz = opts.nz || 121;
    const zs = U.linspace(0, zMax, nz);
    const c0 = opts.c0 || 1500;
    const ssp = [], T = [], S = [], rho = [];
    if (key === 'munk') return E.munk(zMax, nz, opts);
    if (key === 'climate') return E.seasonalProfile(opts.month || 1, opts.lat || 20, zMax, nz);
    for (let i = 0; i < zs.length; i++) {
      const z = zs[i];
      let c;
      switch (key) {
        case 'isothermal': c = c0; break;
        case 'negative':   c = c0 - 0.05 * z; break;              // -0.05 s⁻¹
        case 'positive':   c = c0 + 0.025 * z; break;             // +0.025 s⁻¹
        case 'surfaceDuct': {
          const duct = opts.ductDepth || 60;
          c = z <= duct ? c0 + 0.016 * z : c0 + 0.016 * duct - 0.09 * (z - duct);
          break;
        }
        case 'deepChannel': {
          const axis = opts.axis || 1000;
          c = c0 - 22 * Math.exp(-Math.pow((z - 0) / 600, 2)) + 0.017 * Math.max(0, z - axis) + 0.010 * Math.max(0, axis - z) * 0;
          // 显式构造：上层负梯度 + 下层正梯度，声道轴最小
          c = c0 - 24 * Math.exp(-z / 700) + 0.017 * z;
          break;
        }
        default: c = c0;
      }
      c = Math.max(1400, Math.min(1650, c));
      const Tv = U.clamp(25 - 0.018 * z, 2, 30), Sv = 34.7;
      ssp.push({ z, c }); T.push(Tv); S.push(Sv); rho.push(E.density(Tv, Sv, z));
    }
    return { ssp, T, S, rho, z: Array.from(zs), meta: { type: key }, origin: 'analytic-template' };
  };

  /* --------------------------------------------------- SSP 插值与梯度 */
  /** 声速 c(z)，分段线性插值 */
  E.sspAt = function (z, env) {
    const s = env.ssp;
    if (!s || !s.length) return 1500;
    if (z <= s[0].z) return s[0].c;
    if (z >= s[s.length - 1].z) return s[s.length - 1].c;
    let lo = 0, hi = s.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m].z <= z) lo = m; else hi = m; }
    return U.lerp(s[lo].c, s[hi].c, (z - s[lo].z) / (s[hi].z - s[lo].z));
  };
  /** 声速梯度 dc/dz (s⁻¹)，取所在分段斜率；边界外取 0 */
  E.sspGrad = function (z, env) {
    const s = env.ssp;
    if (!s || s.length < 2) return 0;
    if (z <= s[0].z || z >= s[s.length - 1].z) return 0;
    let lo = 0, hi = s.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m].z <= z) lo = m; else hi = m; }
    return (s[hi].c - s[lo].c) / Math.max(1e-6, s[hi].z - s[lo].z);
  };
  /** 声道轴深度（声速最小处） */
  E.channelAxis = function (env) {
    let best = 0, bc = Infinity;
    for (const p of env.ssp) if (p.c < bc) { bc = p.c; best = p.z; }
    return best;
  };

  /* ----------------------------------------------------- 海面边界 */
  /** 海面 RMS 粗糙度(m)：Pierson-Moskowitz 充分成长风浪，σ ≈ Hs/4，Hs=0.0246U² */
  E.surfaceRoughness = function (windMS) { return 0.0246 * windMS * windMS / 4; };
  /**
   * 海面反射：压力释放面 R=-1，叠加速度无关的粗糙散射衰减。
   * theta 为掠射角(rad, 相对水平面)，fHz 频率。
   * 返回 {amp, phase, lossDB}
   */
  E.surfaceReflection = function (theta, fHz, env) {
    const U10 = env.windSpeed === undefined ? 5 : env.windSpeed;
    const sigma = env.surfaceCalm ? 0 : E.surfaceRoughness(U10);
    const k = 2 * Math.PI * fHz / Math.max(1, E.sspAt(0, env));
    const kz = k * Math.sin(theta);                 // 法向波数分量
    const coh = Math.exp(-2 * kz * kz * sigma * sigma);
    const amp = coh * (env.surfaceReflFactor === undefined ? 1 : env.surfaceReflFactor);
    return { amp: U.clamp(amp, 0, 1), phase: Math.PI, lossDB: -20 * Math.log10(Math.max(amp, 1e-6)) };
  };
  /* ----------------------------------------------------- 海底边界 */
  /**
   * 流体-流体界面压力反射系数（掠射角定义，含全内反射）。
   *   m = ρb/ρw, n = cw/cb
   *   R = (m·sinθ - sqrt(n² - cos²θ)) / (m·sinθ + sqrt(n² - cos²θ))
   * 当 cosθ > n（掠射角小于临界角）=> 根号为虚数，|R|=1，伴随相移。
   * 另叠加：底质吸收底线 lossFloor、Rayleigh 粗糙散射、频率相关吸收。
   */
  E.bottomReflection = function (theta, fHz, env, bottomKey) {
    const bt = E.bottomTypes[bottomKey || env.bottomType || 'sand'] || E.bottomTypes.sand;
    const cw = E.sspAt(Math.max(0, (env.bottomDepth || 1000)), env);
    const rhoW = E.seawater.rho;
    const m = bt.rho / rhoW;
    const n = cw / bt.c;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    const disc = n * n - cosT * cosT;
    let amp, phase;
    if (disc >= 0) {
      const q = Math.sqrt(disc);
      const den = m * sinT + q;
      const r = den > 1e-12 ? (m * sinT - q) / den : 1;
      amp = Math.abs(r); phase = r < 0 ? Math.PI : 0;
    } else {
      // 全内反射：|R|=1，相位 -2 atan(q/(m sinθ))
      const q = Math.sqrt(-disc);
      amp = 1;
      phase = -2 * Math.atan2(q, Math.max(1e-9, m * sinT));
    }
    // 海底吸收（dB/波长 -> 单次反射附加损失）
    const absDB = bt.absDBperLambda * (fHz / bt.c) * (env.bottomAbsFactor === undefined ? 1 : env.bottomAbsFactor);
    const floorDB = bt.lossFloor * (env.bottomLossFactor === undefined ? 1 : env.bottomLossFactor);
    // 粗糙散射（Rayleigh 相干因子）
    const k = 2 * Math.PI * fHz / Math.max(1, cw);
    const kz = k * sinT;
    const sig = bt.rough * (env.bottomRoughFactor === undefined ? 1 : env.bottomRoughFactor);
    const scat = Math.exp(-2 * kz * kz * sig * sig);
    const ampTotal = U.clamp(amp * scat * Math.pow(10, -(absDB + floorDB) / 20), 0, 1);
    const lossDB = -20 * Math.log10(Math.max(ampTotal, 1e-9));
    return { amp: ampTotal, phase, lossDB, bottom: bt, criticalDeg: U.rad2deg(Math.acos(U.clamp(n, -1, 1))) };
  };


  /* -------------------------------------------------- 底质分区 */
  /** 在底质分区列表中按归一化坐标 (u,v)∈[0,1] 查底质类型 */
  E.bottomZoneAt = function (u, v, env) {
    const zones = env.bottomZones || [];
    for (let i = zones.length - 1; i >= 0; i--) {
      const z = zones[i];
      if (u >= z.u0 && u <= z.u1 && v >= z.v0 && v <= z.v1) return z.type;
    }
    return env.bottomType || 'sand';
  };

  /* ======================================================================
   * V6.7：海洋环境噪声（接收点本地背景噪声场，不经传播 —— 噪声源在接收
   * 点周围海面/远处航运，到达接收点时已是环境背景场）。
   *
   * 谱模型（Wenz 1962 / Knudsen 经典曲线族的工程参数化）：
   *  - 风生噪声支（0.3~10 kHz 主导）：NSL_wind(f) = NL₁k − 17·log₁₀(f/1kHz)，
   *    NL₁k 按海况：SS0=44.5、SS1=55、SS2=61.5、SS3=64.5、SS4=66.5、
   *    SS5=68.5、SS6=70 dB re 1μPa²/Hz（Knudsen 模型系数表，水声设备
   *    设计通用值）；低频端（<100 Hz）按曲线族走势取平。
   *  - 航运噪声支（10~500 Hz 主导）：100 Hz 处 60~90 dB 视航运密度
   *    （Wenz 航运谱线），100 Hz 以上按 −20 dB/十倍距滚落；与风生支
   *    能量叠加（对数和 = 上包络，即经典 Wenz 复合谱形状）。
   *  - 热噪声（>30 kHz 才越过风噪声，Mellen −15+20log f_kHz）在编辑器
   *    频域上限 10 kHz 之内始终低于风生支，不单独建模。
   * 谱结构与声源噪声谱一致（knots 连续谱 + lines 线谱），可进同一
   * 「噪声谱编辑器」逐段调节；叠加进接收信号链见 app.js runSignal。
   * ==================================================================== */
  /** Knudsen 模型 1 kHz 处风生噪声谱级（dB re 1μPa²/Hz）按海况（Douglas 浪级） */
  E.noiseSeaStates = [
    { ss: 0, nl1k: 44.5, label: '海况 0 · 静如镜面（浪高 ~0 m）' },
    { ss: 1, nl1k: 55.0, label: '海况 1 · 微浪（0~0.1 m）' },
    { ss: 2, nl1k: 61.5, label: '海况 2 · 轻浪（0.1~0.5 m）' },
    { ss: 3, nl1k: 64.5, label: '海况 3 · 中浪（0.5~1.25 m）' },
    { ss: 4, nl1k: 66.5, label: '海况 4 · 大浪（1.25~2.5 m）' },
    { ss: 5, nl1k: 68.5, label: '海况 5 · 巨浪（2.5~4 m）' },
    { ss: 6, nl1k: 70.0, label: '海况 6 · 狂浪（4~6 m）' }
  ];
  /** 航运噪声支 100 Hz 处谱级（dB re 1μPa²/Hz，Wenz 航运谱线 60~90 dB 带内取值） */
  E.noiseShipping = { none: -20, light: 62, moderate: 72, heavy: 85 };
  E.noiseShippingLabel = { none: '无航运（深远海）', light: '轻航运', moderate: '中等航运（默认）', heavy: '重航运 / 航道' };

  /** 生成某海况 + 航运密度下的环境噪声谱（编辑器可直接继续调节）
   * 返回 { knots: [[f, 谱级dB], …], lines: [] }，knots 在 log f 上分段线性。 */
  E.noisePresetSpec = function (seaState, shipping) {
    const st = E.noiseSeaStates[Math.max(0, Math.min(6, Math.round(seaState || 0)))];
    const shipL = E.noiseShipping[shipping] !== undefined ? E.noiseShipping[shipping] : E.noiseShipping.moderate;
    const FGRID = [10, 20, 50, 100, 200, 400, 700, 1000, 2000, 5000, 10000];
    const dB = f => {
      // 风生支：1 kHz 以上 −17 dB/dec；100 Hz 以下走势取平（Wenz 曲线族低频端）
      let wind;
      if (f >= 100) wind = st.nl1k - 17 * Math.log10(f / 1000);
      else wind = st.nl1k - 17 * Math.log10(100 / 1000);      // = nl1k + 17
      // 航运支：10~100 Hz 平台；100 Hz 以上 −20 dB/dec
      let ship;
      if (f <= 100) ship = shipL;
      else ship = shipL - 20 * Math.log10(f / 100);
      if (shipL <= -20) return wind;                           // 无航运：纯风生谱
      return 10 * Math.log10(Math.pow(10, wind / 10) + Math.pow(10, ship / 10));
    };
    const knots = FGRID.map(f => [f, Math.round(dB(f) * 10) / 10]);
    return { knots: knots, lines: [] };
  };
  /** 环境噪声默认设置（挂 ST.env.noise；谱与海况/航运档同步，手动编辑后 custom=true） */
  E.defaultNoise = function () {
    return { on: false, seaState: 2, shipping: 'moderate', custom: false, spec: E.noisePresetSpec(2, 'moderate') };
  };
  /** 环境噪声总声级（dB re 1μPa，接收点处 10 Hz~10 kHz 编辑频带积分） */
  E.noiseTotalLevel = function (spec) {
    const S = OAS.Source;
    if (!spec || !spec.knots || !spec.knots.length) return 0;
    return 10 * Math.log10(S.specContPower(spec.knots) + S.specLinePower(spec) + 1e-30);
  };
  /** 由环境噪声谱生成接收点处的噪声波形（绝对声压 Pa，标定与编辑器积分一致）：
   * 白噪声 → FFT → 按连续谱 PSD 成形（带限到节点范围，与谱积分口径一致，
   * 边缘 5% 余弦滚降）→ 实测功率归一到目标功率（μPa²）→ 线谱叠加。
   * 与声源噪声 S.specNoiseWave 同一工艺，但不做「RMS=1」归一 —— 环境
   * 噪声的绝对声压就是谱积分本身（噪声在接收点，不经传播、无 SL 缩放）。 */
  E.ambientNoiseWave = function (spec, fs, N, seed) {
    const S = OAS.Source;
    N = Math.max(64, Math.round(N));
    const out = new Float64Array(N);
    if (!spec || !spec.knots || spec.knots.length < 2) return out;
    const rng = U.makeRNG((seed === undefined ? 4242 : seed) || 11);
    const nfft = U.nextPow2(N), fNyq = fs / 2 * 0.98;
    const kLo = Math.max(S.SPEC_FMIN, spec.knots[0][0]);
    const kHi = Math.min(spec.knots[spec.knots.length - 1][0], fNyq);
    const lo = Math.max(S.SPEC_FMIN, kLo);
    const target = S.specContPower(spec.knots, lo, Math.max(lo * 1.01, kHi));   // μPa²（连续谱）
    let pl = 0; const act = [];
    for (const l of spec.lines || []) {
      if (l.on === false || !(l.f > 0) || l.f >= fNyq) continue;
      act.push(l); pl += Math.pow(10, l.lvl / 10);
    }
    if (!(target + pl > 0)) return out;
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    for (let n = 0; n < N; n++) re[n] = U.gauss(rng);
    U.fft(re, im, false);
    const roll = Math.max(1, (kHi - lo) * 0.05);
    for (let k = 0; k <= nfft / 2; k++) {
      const f = k * fs / nfft;
      let g = Math.pow(10, S.specPSD(spec.knots, f) / 20);
      if (f < lo) g *= Math.max(0.01, 0.5 * (1 + Math.cos(Math.PI * Math.min(1, (lo - f) / roll))));
      else if (f > kHi) g *= Math.max(0.01, 0.5 * (1 + Math.cos(Math.PI * Math.min(1, (f - kHi) / roll))));
      if (k === 0) g = 0.01;                                     // 去直流
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < nfft / 2) { re[nfft - k] *= g; im[nfft - k] *= g; }
    }
    U.fft(re, im, true);
    let rc2 = 0; for (let n = 0; n < N; n++) rc2 += re[n] * re[n];
    const rc = Math.sqrt(rc2 / N) || 1;
    /* 谱功率单位是 μPa²（PSD re 1μPa²/Hz 对 Hz 积分）→ RMS = √target μPa
     * → 波形单位 Pa 需 ×1e-6（线谱同口径，见下） */
    const cScale = 1e-6 * Math.sqrt(target) / rc;
    for (let n = 0; n < N; n++) out[n] = re[n] * cScale;
    // 线谱：单音功率 10^(lvl/10) μPa² → 峰值幅度 sqrt(2·P) μPa → Pa ×1e-6
    for (const l of act) {
      const amp = 1e-6 * Math.sqrt(2 * Math.pow(10, l.lvl / 10));
      const ph = rng() * 2 * Math.PI;
      for (let n = 0; n < N; n++) out[n] += amp * Math.sin(2 * Math.PI * l.f * n / fs + ph);
    }
    return out;
  };

  /* -------------------------------------------------- 环境对象与方案 IO */
  E.defaultEnv = function () {
    const p = E.makeProfile('deepChannel', { zMax: 5000, nz: 101 });
    return {
      month: 7, lat: 20, lon: 114,
      autoWoa: true,                     // V5.0：随海域/月份自动加载 WOA23 剖面
      /* V6.3：删 profileMode（旧「模板/实测」二态标记，已被 profileOrigin 取代，无人读取） */
      template: 'climate',
      ssp: p.ssp, T: p.T, S: p.S, rho: p.rho, z: p.z,
      bottomType: 'sand', bottomZones: [],
      windSpeed: 6, surfaceCalm: false, surfaceReflFactor: 1,
      absorptionFactor: 1, volumeScatter: 0,
      bottomAbsFactor: 1, bottomLossFactor: 1, bottomRoughFactor: 1,
      bottomDepth: 3000,
      /* V6.7：海洋环境噪声（Wenz/Knudsen 谱 + 编辑器；默认不叠加，环境面板开启） */
      noise: E.defaultNoise(),
      note: '默认环境为典型气候态模板，可导入实测 CTD/Argo/WOA 剖面替换。'
    };
  };
  E.applyTemplate = function (env, key, opts) {
    const p = E.makeProfile(key, Object.assign({ month: env.month, lat: env.lat, zMax: opts.zMax || 5000, nz: 121 }, opts || {}));
    env.ssp = p.ssp; env.T = p.T; env.S = p.S; env.rho = p.rho; env.z = p.z;
    env.template = key; env.profileOrigin = p.origin;
    return env;
  };
  E.exportJSON = function (env) { return JSON.stringify({ format: 'OAS-ENV-1.0', env }, null, 2); };
  /** 导入实测剖面 CSV: depth,c[,temp,salinity] 或 depth,temp,salinity */
  E.importProfileCSV = function (txt, hasC) {
    const lines = txt.split(/\r?\n/).filter(l => l.trim() && !/^\s*[#/]/.test(l));
    const ssp = [], T = [], S = [], z = [], rho = [];
    for (const l of lines) {
      const p = l.split(/[,;\t]/).map(s => parseFloat(s.trim()));
      if (p.length < 2 || !isFinite(p[0]) || !isFinite(p[1])) continue;
      const d = p[0];
      if (hasC) {
        ssp.push({ z: d, c: p[1] });
        T.push(p[2] || 10); S.push(p[3] || 34.7);
      } else {
        const Tv = p[1], Sv = p[2] || 34.7;
        ssp.push({ z: d, c: E.mackenzie(Tv, Sv, d) });
        T.push(Tv); S.push(Sv);
      }
      z.push(d); rho.push(E.density(T[T.length - 1], S[S.length - 1], d));
    }
    if (ssp.length < 3) throw new Error('有效剖面点数不足（至少 3 个）');
    ssp.sort((a, b) => a.z - b.z);
    return { ssp, T, S, rho, z, origin: 'measured-import', meta: { points: ssp.length } };
  };

  /* ------------------------------------------------- WOA23 离线水文气候态 */
  /**
   * V3.0：NOAA World Ocean Atlas 2023（1° 网格，57 标准深度层，月平均 1955-2022 客观分析）
   * 离线分卷（data/woa23-tMM.js / woa23-sMM.js，按月懒加载）。
   * 剖面提取：经纬度双线性插值（缺测格点按有效邻格归一化权重），声速经 Mackenzie
   * 公式现算 —— 与实测 CTD 导入同一链路，保证 T–S–c 自洽。
   */
  const WOA_NODATA = 32767;
  const _woaLoaded = {};
  function woaLoadScript(src, cb) {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => { _woaLoaded[src] = 1; cb(true); };
    s.onerror = () => cb(false);
    (document.head || document.documentElement).appendChild(s);
  }
  E.woaEnsure = function (kind, month, cb) {
    const mm = month < 10 ? '0' + month : '' + month;
    const key = kind + mm;
    if (((OAS.WoaDB || {}).layers || {})[key]) { cb(true); return; }
    woaLoadScript('data/woa23-' + key + '.js', ok => cb(ok && !!(((OAS.WoaDB || {}).layers || {})[key])));
  };
  const _woaGridCache = {};
  function woaGrid(kind, month) {
    const mm = month < 10 ? '0' + month : '' + month;
    const key = kind + mm;
    if (_woaGridCache[key]) return _woaGridCache[key];
    const rec = ((OAS.WoaDB || {}).layers || {})[key];
    if (!rec) return null;
    const pako = (typeof window !== 'undefined' && window.pako) || (typeof OAS !== 'undefined' && OAS.pako);
    if (!pako) return null;
    const bin = atob(rec.gzB64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const raw = pako.inflate(bytes);
    const g = (raw.byteOffset % 2 === 0)
      ? new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1)
      : (() => { const o = new Int16Array(raw.length >> 1); for (let i = 0; i < o.length; i++) o[i] = raw[i * 2] | (raw[i * 2 + 1] << 8); return o; })();
    return _woaGridCache[key] = { rec, g };
  }
  /** V5.0：暴露解码后的整层网格（海洋环境模块用；调用前先 E.woaEnsure(kind, month)）
   *  返回 { rec:{nz,nlat,nlon,depth,...}, g:Int16Array } ；未加载返回 null */
  E.woaLayer = function (kind, month) { return woaGrid(kind, month); };
  /** 经纬度双线性插值出 T/S 剖面（57 层中有效层；z=0 由首层外推） */
  E.woaProfile = function (lon, lat, month, cb) {
    month = U.clamp(Math.round(month || 1), 1, 12);
    E.woaEnsure('t', month, ok1 => {
      if (!ok1) { cb(null, 'WOA23 温度分卷（' + month + ' 月）加载失败'); return; }
      E.woaEnsure('s', month, ok2 => {
        if (!ok2) { cb(null, 'WOA23 盐度分卷（' + month + ' 月）加载失败'); return; }
        let p;
        try { p = E.woaInterp(lon, lat, month); }
        catch (e) { cb(null, e.message); return; }
        if (!p) { cb(null, '该位置无 WOA23 有效数据（内陆或冰盖）'); return; }
        cb(p, null);
      });
    });
  };
  E.woaInterp = function (lon, lat, month) {
    const gt = woaGrid('t', month), gs = woaGrid('s', month);
    if (!gt || !gs) throw new Error('WOA23 分卷未加载');
    lon = ((lon + 180) % 360 + 360) % 360 - 180;
    lat = U.clamp(lat, -89.5, 89.5);
    const rt = gt.rec, nz = rt.nz, nlon = rt.nlon;
    const fi = U.clamp((lon - rt.lonMin) / (rt.lonMax - rt.lonMin) * (rt.nlon - 1), 0, rt.nlon - 1.001);
    const fj = U.clamp((lat - rt.latMin) / (rt.latMax - rt.latMin) * (rt.nlat - 1), 0, rt.nlat - 1.001);
    const i0 = Math.floor(fi), j0 = Math.floor(fj);
    const wx = fi - i0, wy = fj - j0;
    // 数据布局：numpy C 序 (depth, lat, lon) —— index = (k·nlat + j)·nlon + i
    const sample = (g, k, j, i) => { const v = g.g[(k * rt.nlat + j) * nlon + i]; return v === WOA_NODATA ? null : v; };
    const zs = [], Ts = [], Ss = [];
    for (let k = 0; k < nz; k++) {
      let wsum = 0, tacc = 0, sacc = 0;
      const corners = [[j0, i0, (1 - wx) * (1 - wy)], [j0, i0 + 1, wx * (1 - wy)],
                       [j0 + 1, i0, (1 - wx) * wy], [j0 + 1, i0 + 1, wx * wy]];
      for (const [j, i, w] of corners) {
        const tv = sample(gt, k, j, i), sv = sample(gs, k, j, i);
        if (tv === null || sv === null) continue;
        wsum += w; tacc += w * tv / 100; sacc += w * sv / 100;   // T/S 均 ×100 量化（S×1000 溢出 int16）
      }
      if (wsum < 0.25) continue;            // 该层邻域基本无数据（陆地/浅于该层）
      zs.push(rt.depth[k]);
      Ts.push(tacc / wsum);
      Ss.push(sacc / wsum);
    }
    if (zs.length < 3) return null;
    if (zs[0] > 0.01) { zs.unshift(0); Ts.unshift(Ts[0]); Ss.unshift(Ss[0]); }   // 表层外推到 z=0
    const p = E.profileFromTS(zs, Ts, Ss);
    return {
      ssp: p.ssp, T: p.T, S: p.S, rho: p.rho, z: zs,
      origin: 'woa23',
      meta: { type: 'woa23', month, lon, lat, layers: zs.length,
              depthMax: zs[zs.length - 1], note: 'WOA23 1° 月平均客观分析气候态（1955-2022）' }
    };
  };

  OAS.Env = E;
})(window.OAS);
