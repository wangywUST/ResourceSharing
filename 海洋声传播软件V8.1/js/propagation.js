/* ============================================================================
 * propagation.js —— 声传播核心算法引擎（物理内核）
 *
 * 四种模型各自独立物理机制，绝不以经验衰减公式代替：
 *   1) ray  射线声学 / BELLHOP 风格：Hamilton 射线方程数值积分 + Snell 折射 +
 *           海面/海底反射 + 射线管几何扩展 + 本征声线搜索（信号级基础）
 *   2) nm   简正波 / KRAKEN 风格：Sturm-Liouville 本征值（Sturm 序列二分 +
 *           反幂法求本征函数）+ 绝热模态叠加（V4.1：沿距离设站，随地换模，
 *           模态衰减 = 等效掠射角海底反射损失 / 循环距离，与射线同一套底反射物理）
 *   3) pe   抛物方程 / RAM 风格：分裂步傅里叶 (SSF) 解 —— V4.1 起绕射步用
 *           精确平方根传播子 exp{i·Δr·(sqrt(k0²−kz²)−k0)}（宽角，替代 Tappert
 *           窄角近似），海底之下用底质声速折射 + 底质体吸收
 *   4) ffp  波数积分 / FFP：水平波数域深度格林函数（复数三对角求解）+
 *           FFT 反变换到距离域（V4.1：修正距离轴映射 —— 谱零填充覆盖全距离
 *           后按距离栅格重采样，不再把谱下标直接当距离下标用）
 *
 * V4.1 统一绝对标定（「同一声源功率」约定）：nm/pe/ffp 的复场只有相对意义，
 *   各自按全场最大值归一化会让同一环境四个模型差出 20~50 dB。现对每个方位
 *   用同一套射线管能量通量 S_ref(r)=Σ I·am²·Δz 作为参考剖面，能量场模型按
 *   最小二乘对齐到该通量 —— 四模型平均声级一致（差异只剩传播结构），
 *   且与信号级闭环（RL = SL − TL）及射线模型 V4.0 自由场基准一致。
 *
 * 共同效应：几何扩展（球面/柱面）、Thorp 吸收、海面/海底反射损失与相移、
 *           粗糙散射、声速梯度折射、多途、相干/非相干叠加开关。
 *
 * 全场采用 N×2D 方位扇区近似（水平缓变假设）：每个方位独立计算距离-深度切面，
 * 由真实 GEBCO 海底沿该方位取样。此为声呐预报常规做法，见使用手册。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util, E = OAS.Env;
  const P = {};

  /* ------------------------------------------------------------ 模型元数据 */
  P.models = {
    ray: {
      name: '射线理论模型（BELLHOP / 高斯束）',
      short: '射线声学',
      band: '中高频（典型 500 Hz ~ 100 kHz，f·H 乘积较大时适用）',
      range: '近~中远距离（0.1 ~ 数百 km），浅海与深海均可',
      pros: '可给出声线轨迹、影区、会聚区、多途到达时延与相位；计算快；支持信号级输出',
      cons: '焦散处需正则化；低频 / 强绕射场景精度下降；不含波动干涉的全部细节',
      signalCapable: true
    },
    nm: {
      name: '简正波模型（KRAKEN，绝热近似）',
      short: '简正波',
      band: '低频（典型 10 ~ 500 Hz）',
      range: '远距离（数十 ~ 数百 km），水平缓变分层介质（V4.1 起随地换模，可跟随地形）',
      pros: '低频远距离精度高，天然含模态干涉、波导截止与深海声道效应',
      cons: '水平剧烈变化海况需耦合模态（本软件为绝热近似）；高频模态数骤增',
      signalCapable: true
    },
    pe: {
      name: '抛物方程模型（RAM / SSF-PE，宽角）',
      short: '抛物方程',
      band: '低中频（典型 50 Hz ~ 2 kHz）',
      range: '大范围、水平变化海况（浅海远距离）',
      pros: '可处理随距离变化的地形与声速剖面；含绕射；步进效率高；V4.1 宽角传播子对大掠射角能量无系统误差',
      cons: '单向传播（反向散射忽略）；近场精度有限',
      signalCapable: true
    },
    ffp: {
      name: '波数积分模型（FFP 快速场程序）',
      short: '波数积分',
      band: '低中频（典型 20 Hz ~ 2 kHz）',
      range: '水平不变分层介质，基准算例对照（按声源处水深求解，不随地换模）',
      pros: '严格全波解（水平不变），含全部模态与泄漏模态，常作基准解',
      cons: '仅适用于水平不变环境（地形起伏大时与实际有偏差）；计算量随频率×距离增大',
      signalCapable: true
    }
  };

  P.resolutionPresets = {
    low:  { label: '低精度（快速预览）', nRange: 120, nDepth: 90,  nAngles: 220, nAzimuth: 12, nzFFT: 256,  dt: 0.060, nMode: 20 },
    mid:  { label: '中精度（推荐）',     nRange: 200, nDepth: 130, nAngles: 460, nAzimuth: 24, nzFFT: 512,  dt: 0.035, nMode: 32 },
    high: { label: '高精度（耗时较长）', nRange: 320, nDepth: 190, nAngles: 880, nAzimuth: 36, nzFFT: 1024, dt: 0.020, nMode: 48 }
  };

  P.defaultConfig = function () {
    return {
      model: 'ray', freq: 1000, srcDepth: 50, maxRange: 60000,
      zMax: 5000, nRange: 200, nDepth: 130, nAzimuth: 24, nAngles: 460,
      // V4.0：发射角扇区半角默认 88°（近全向）—— ±35° 的窄扇在近源会留下
      // 「除声源所在深度外全部空白」的假影区，看起来像声源下方一块矩形高衰减区。
      angleSpanDeg: 88, dt: 0.035, nzFFT: 512, nMode: 32,
      // V8.1：几何扩展默认改为「可调 15·log r」——深浅水过渡的行业经验值，
      // 比纯柱面 10·log r 更接近实测（纯柱面只适合理想二维波导，会系统性低估远场损失）。
      coherence: true, spreading: 'custom',
      spreadN: 15,
      resolution: 'mid', maxBounces: 60,
      env: null
      /* V6.3：删除 5 个死字段 ——
       *   gaussianBeam     ：高斯束开关，V4.x 起射线模型恒走本征声线+TL 标定，无人读取；
       *   getBottomDepth / getBottomType：早期注入式底深/底型回调，现由 bathyFn / typeFn 显式传入；
       *   shouldStop / onProgress：进度/中断改为 computeField(cfg, onProgress, shouldStop) 形参，
       *                            配置对象上的同名空槽从未被读取。 */
    };
  };
  /* ------------------------------------------------------------- V6.7：几何扩展
   * 行业常用的「介于柱面与球面之间」的扩展规律：TL_spread = n·log₁₀(r)，
   * n=10 柱面（2D 切面）、n=20 球面（3D 点源）、n=15 为深浅水过渡的经验值
   * （浅海低频远距离实测介于两者之间，工程上常直接用 15log r）。
   * 射线管公式天然给出 I∝1/r（柱面）；要得到 I∝r^(-n/10)，需额外乘
   * r^(1-n/10)：n=10 → 1（与旧版柱面逐位一致）、n=15 → r^-0.5、
   * n=20 → 1/r（与旧版球面一致）。生效路径：fieldFromFan / eigenrays /
   * rayIntensityAt 三处射线强度公式；nm/pe/ffp 的绝对电平经
   * rayFluxProfile（内部走 fieldFromFan）标定，扩展随之作用于全部模型。 */
  P.spreadMul = function (cfg, r) {
    if (cfg.spreading === 'spherical') return 1 / Math.max(r, 1);
    if (cfg.spreading === 'custom') {
      const n = isFinite(cfg.spreadN) ? U.clamp(cfg.spreadN, 10, 20) : 15;
      return Math.pow(Math.max(r, 1), 1 - n / 10);
    }
    return 1;                                       // cylindrical
  };
  P.applyResolution = function (cfg, key) {
    const p = P.resolutionPresets[key] || P.resolutionPresets.mid;
    cfg.resolution = key;
    cfg.nRange = p.nRange; cfg.nDepth = p.nDepth; cfg.nAngles = p.nAngles;
    cfg.nAzimuth = p.nAzimuth; cfg.nzFFT = p.nzFFT; cfg.dt = p.dt; cfg.nMode = p.nMode;
    return cfg;
  };

  /* ======================================================================
   * 一、射线声学：Hamilton 射线方程
   *   p_r = cos(φ0)/c_s  （水平慢度，水平分层介质中守恒）
   *   dr/dt = c² p_r ;  dz/dt = c² p_z ;  dp_z/dt = -(1/c) dc/dz
   *   以传播时间 t 为自变量做 RK4 积分，天然保证 r 单调、转向点无奇点。
   * ====================================================================*/
  function traceRay(cfg, phi0, bathyFn, typeFn, opts) {
    opts = opts || {};
    const env = cfg.env, pr = Math.cos(phi0) / Math.max(1, E.sspAt(cfg.srcDepth, env));
    const dt = cfg.dt || 0.035;
    const maxR = cfg.maxRange;
    const rGrid = opts.rGrid;
    const nR = rGrid.length;
    const fHz = cfg.freq;
    const absAmpPerM = Math.LN10 * E.absorptionDBperKm(fHz, env) / (20 * 1000);

    let r = 0, z = cfg.srcDepth, pz = Math.sin(phi0) / Math.max(1, E.sspAt(cfg.srcDepth, env)), t = 0;
    let amp = 1, phase = 0, turns = 0, nS = 0, nB = 0;
    const zOut = new Float64Array(nR), tOut = new Float64Array(nR),
      ampOut = new Float64Array(nR), phOut = new Float64Array(nR),
      cosOut = new Float64Array(nR), nBOut = new Int16Array(nR), nSOut = new Int16Array(nR);
    zOut.fill(NaN); tOut.fill(NaN); ampOut.fill(0); phOut.fill(0);
    let idx = 0;

    // V4.2 性能：RK4 四级导数写入复用数组（旧版每次 return 新数组，
    // 160 声线 × 数千步 × 4 次/步 ≈ 数百万次小数组分配，GC 压力显著）。数值逐位等价。
    function derivAt(zz, pzz, out) {
      const c = E.sspAt(zz, env);
      const g = E.sspGrad(zz, env);
      out[0] = c * c * pr; out[1] = c * c * pzz; out[2] = -g / c;
    }
    const _d1 = [0, 0, 0], _d2 = [0, 0, 0], _d3 = [0, 0, 0], _d4 = [0, 0, 0];
    function record(rr, zz, tt, aa, pp, cc) {
      while (idx < nR && rGrid[idx] <= rr) {
        const target = rGrid[idx];
        // 用当前步线性插值（rr 为本步终点）
        zOut[idx] = zz; tOut[idx] = tt; ampOut[idx] = aa; phOut[idx] = pp;
        cosOut[idx] = cc; nBOut[idx] = nB; nSOut[idx] = nS;
        idx++;
      }
    }

    const tMax = maxR / 1400 * 4;
    let steps = 0, alive = true;
    const maxSteps = Math.ceil(tMax / dt) + 10;

    while (r < maxR && t < tMax && steps < maxSteps && amp > 1e-7) {
      steps++;
      derivAt(z, pz, _d1);
      derivAt(z + 0.5 * dt * _d1[1], pz + 0.5 * dt * _d1[2], _d2);
      derivAt(z + 0.5 * dt * _d2[1], pz + 0.5 * dt * _d2[2], _d3);
      derivAt(z + dt * _d3[1], pz + dt * _d3[2], _d4);
      const dr = dt / 6 * (_d1[0] + 2 * _d2[0] + 2 * _d3[0] + _d4[0]);
      const dz = dt / 6 * (_d1[1] + 2 * _d2[1] + 2 * _d3[1] + _d4[1]);
      const dpz = dt / 6 * (_d1[2] + 2 * _d2[2] + 2 * _d3[2] + _d4[2]);
      const rPrev = r, zPrev = z, pzPrev = pz, tPrev = t;
      let r1 = r + dr, z1 = z + dz, pz1 = pz + dpz, t1 = t + dt;

      // 折射转向点（非反射）：KMAH 相移 -π/2
      if (pzPrev * pz1 < 0 && z1 > 0 && z1 < bathyFn(r1)) { phase -= Math.PI / 2; turns++; }

      // 海面 / 海底边界：线性插值求交点后镜像反射
      let bounced = false;
      const Hs = bathyFn(r1);
      if (z1 < 0) {
        const a = U.clamp(zPrev / Math.max(1e-9, zPrev - z1), 0, 1);
        const rH = rPrev + a * (r1 - rPrev), tH = tPrev + a * dt;
        const pzH = pzPrev + a * (pz1 - pzPrev);
        const theta = Math.atan2(Math.abs(pzH), Math.abs(pr));
        const R = E.surfaceReflection(theta, fHz, env);
        amp *= R.amp; phase += R.phase; nS++;
        r = rH; z = 1e-6; t = tH; pz = Math.abs(pzH);
        bounced = true;
      } else if (z1 > Hs) {
        const a = U.clamp((Hs - zPrev) / Math.max(1e-9, z1 - zPrev), 0, 1);
        const rH = rPrev + a * (r1 - rPrev), tH = tPrev + a * dt;
        const pzH = pzPrev + a * (pz1 - pzPrev);
        const theta = Math.atan2(Math.abs(pzH), Math.abs(pr));
        const bkey = typeFn ? typeFn(rH) : (env.bottomType || 'sand');
        env.bottomDepth = Hs;
        const R = E.bottomReflection(theta, fHz, env, bkey);
        amp *= R.amp; phase += R.phase; nB++;
        r = rH; z = Hs - 1e-6; t = tH; pz = -Math.abs(pzH);
        bounced = true;
      }
      if (bounced) {
        if (nS + nB > cfg.maxBounces) { alive = false; break; }
        record(r, z, t, amp, phase, pr * E.sspAt(z, env));
        continue;
      }

      // 吸收（沿弧长 ds = c·dt）
      const ds = Math.sqrt(dr * dr + dz * dz);
      amp *= Math.exp(-absAmpPerM * ds);
      r = r1; z = z1; pz = pz1; t = t1;
      record(r, z, t, amp, phase, pr * E.sspAt(z, env));
    }
    // 未填满的网格用最后状态填充（保证后续差分不出现空洞）
    while (idx < nR) {
      zOut[idx] = r >= maxR ? NaN : z;
      tOut[idx] = t; ampOut[idx] = r >= maxR ? 0 : amp;
      phOut[idx] = phase; cosOut[idx] = pr * E.sspAt(z, env);
      nBOut[idx] = nB; nSOut[idx] = nS; idx++;
    }
    return { z: zOut, t: tOut, amp: ampOut, phase: phOut, cosR: cosOut, nB: nBOut, nS: nSOut, turns, alive };
  }

  /** 构建声线扇：返回按角度 × 距离网格排列的全部量 */
  function buildRayFan(cfg, bathyFn, typeFn, rGrid, onStep) {
    const nA = cfg.nAngles;
    // V4.0：扇区半角上限 89°（近全向），保证近源水柱上下都被声线覆盖；
    // 按 sinφ 均匀采样 —— 掠射声线密度高（远场精度所依赖），大角度只用少量声线补近场。
    const span = U.deg2rad(U.clamp(cfg.angleSpanDeg === undefined ? 88 : cfg.angleSpanDeg, 3, 89));
    const angles = new Float64Array(nA), rays = [];
    for (let i = 0; i < nA; i++) {
      const s = -1 + 2 * i / (nA - 1);
      angles[i] = Math.asin(s * Math.sin(span));
    }
    for (let i = 0; i < nA; i++) {
      rays.push(traceRay(cfg, angles[i], bathyFn, typeFn, { rGrid }));
      if (onStep && i % 20 === 0) onStep(i / nA);
    }
    return { angles, rays, rGrid, dphi: angles[1] - angles[0] };
  }

  /**
   * 由声线扇生成距离-深度传播损失场。
   *
   * 射线管能量：I = cosφ0·Δφ0 / Δn （柱面，Δn 为法向射线管宽度）
   *              I = cosφ0·Δφ0 / (r·Δn) （球面）
   * Δn = Δz·cosφ_r，cosφ_r = p_r·c(z)（由 Snell 常数给出）。
   * 等声速直线时 Δn = r·Δφ0/cosφ0 → I = cos²φ0/r → TL = 10log10 r（柱面），
   * 即 I 本身是「相对 1 m 处」的绝对强度，无需再拿全场最大值归一化。
   *
   * V3.2 及以前的两处缺陷（用户报告的「声源下方矩形高衰减区」根因）：
   *   ① 射线管能量被「平均分给跨越的全部深度单元」(w = 1/cnt)；近源斜射声线管横跨
   *      十几个单元时幅度被摊薄十余 dB —— 除声源所在深度外整片变成「巨大衰减」色块；
   *   ② 随后又做「全场最大值归一化 + 参考距离补偿」，把绝对量变成相对量：
   *      一处焦散点会整体压低其余所有区域，且与信号级本征声线幅度不自洽
   *      （同一点上「图上 TL」与「接收级 = SL − 20log₁₀A」对不上）。
   *
   * V4.0 做法：
   *   · 每个深度单元按「射线管覆盖该单元的厚度比例」w = Δz_管 / Δz_单元 加权，
   *     单元平均强度 = Σ I·w —— 无论管子粗细都不会重复计数或摊薄（能量守恒）；
   *   · TL 一律由该能量场给出（单元平均强度），不在显示层做「最大值归一化」；
   *     同一波前的多条相邻射线管因此不会被当成独立多途相干叠加，
   *     近源不会再出现虚假的增亮或「矩形高衰减块」；
   *   · 相干 / 非相干开关作用于信号级合成（本征声线之间是否保留相位关系），
   *     场级显示始终为平均强度意义下的 TL（与声呐显示惯例一致）。
   *   · TL = −10log₁₀(I) 为绝对传播损失，与 eigenrays() 幅度定义完全一致。
   */
  function fieldFromFan(cfg, fan, depthGrid) {
    const nR = fan.rGrid.length, nZ = depthGrid.length;
    const re = new Float64Array(nR * nZ), im = new Float64Array(nR * nZ);
    const energy = new Float64Array(nR * nZ);
    const dzGrid = nZ > 1 ? depthGrid[1] - depthGrid[0] : 1;
    const omega = 2 * Math.PI * cfg.freq;
    const rays = fan.rays, nRay = rays.length;
    const coh = !!cfg.coherence;
    for (let j = 0; j < nR; j++) {
      const rj = Math.max(fan.rGrid[j], 1);
      for (let i = 0; i < nRay - 1; i++) {
        const A = rays[i], B = rays[i + 1];
        const zA = A.z[j], zB = B.z[j];
        if (!isFinite(zA) || !isFinite(zB)) continue;
        if (A.amp[j] <= 0 && B.amp[j] <= 0) continue;
        const lo = Math.min(zA, zB), hi = Math.max(zA, zB);
        const cm = 0.5 * (A.cosR[j] + B.cosR[j]);
        const dn = Math.abs((zB - zA) * Math.max(Math.abs(cm), 1e-3));
        const phi0 = 0.5 * (fan.angles[i] + fan.angles[i + 1]);
        const cos0 = Math.cos(phi0);
        // V4.0：必须用「该射线管自身的角间隔」而不是全局首间隔 —— 按 sinφ 均匀采样时
        // 首间隔位于扇区边缘（Δφ 最大），用它会整体高估 20 dB 以上。
        const dphiL = Math.abs(fan.angles[i + 1] - fan.angles[i]);
        let I = cos0 * dphiL / Math.max(dn, dzGrid * 0.35);   // 焦散正则化（下限 = 半单元）
        I *= P.spreadMul(cfg, rj);   // V6.7：几何扩展（柱面/球面/可调 n·log r）
        const am = 0.5 * (A.amp[j] + B.amp[j]);
        const tau = 0.5 * (A.t[j] + B.t[j]);
        const psi = -omega * tau + 0.5 * (A.phase[j] + B.phase[j]);
        // 覆盖的单元：管厚与单元厚度的重叠比例即能量权重（Σ 权重 = 1，能量守恒）
        const thick = Math.max(hi - lo, dzGrid * 0.02);
        let k0 = U.clamp(Math.floor((lo + 0.5 * dzGrid) / dzGrid), 0, nZ - 1);
        let k1 = U.clamp(Math.floor((hi + 0.5 * dzGrid) / dzGrid), 0, nZ - 1);
        if (thick < dzGrid * 0.15) k1 = k0;                  // 极薄管：落到最近单元
        for (let k = k0; k <= k1; k++) {
          const cTop = (k - 0.5) * dzGrid, cBot = (k + 0.5) * dzGrid;
          const ov = Math.min(hi, cBot) - Math.max(lo, cTop);
          const w = U.clamp(ov > 0 ? ov / dzGrid : thick / dzGrid, 0, 1.5);
          if (!(w > 0)) continue;
          energy[j * nZ + k] += I * am * am * w;
          if (coh) {
            // 相干模式：同一单元内按能量权重取幅度（相位保留），仅作 re/im 输出
            const s = j * nZ + k;
            re[s] += Math.sqrt(Math.max(I, 0) * w) * am * Math.cos(psi);
            im[s] += Math.sqrt(Math.max(I, 0) * w) * am * Math.sin(psi);
          }
        }
      }
    }
    const tl = new Float32Array(nR * nZ);
    const calib = cfg.calibDB || 0;
    for (let q = 0; q < tl.length; q++) {
      // V4.0：TL 由能量场（单元平均强度）给出 —— 与信号级幅度同一参考，且不受
      // 「同一波前多条相邻射线管相干叠加」造成的近源虚假增亮影响。
      const I = energy[q];
      tl[q] = I > 1e-30 ? U.clamp(-10 * Math.log10(I) + calib, 0, 200) : 200;
    }
    // V4.0：r=0 是射线场的数学奇点（所有声线管从源点出发），该列的数值只反映
    // 分辨率而非物理 —— 用最近一个可分辨距离（j=1）的值填充，避免显示层在
    // 声源附近插值出一根「亮柱 / 暗柱」假象。
    for (let k = 0; k < nZ; k++) {
      if (nR > 1) {
        tl[k] = tl[nZ + k]; re[k] = re[nZ + k]; im[k] = im[nZ + k]; energy[k] = energy[nZ + k];
      }
    }
    return { tl, re, im, energy };
  }
  /**
   * 本征声线搜索：在指定距离 R、深度 zr 处，扫描发射角使 z(φ0;R)=zr。
   * 返回各本征声线的 {tau, amp, phase, nB, nS, angle}，为信号级合成的基础。
   */
  function eigenrays(cfg, fan, R, zr) {
    const rays = fan.rays, angles = fan.angles;
    const nR = fan.rGrid.length;
    let j = 0;
    while (j < nR - 1 && fan.rGrid[j] < R) j++;
    const j0 = Math.max(0, j - 1), j1 = Math.min(nR - 1, j);
    const w = (R - fan.rGrid[j0]) / Math.max(1e-9, fan.rGrid[j1] - fan.rGrid[j0]);
    const zAt = i => {
      const a = rays[i].z[j0], b = rays[i].z[j1];
      if (!isFinite(a) || !isFinite(b)) return NaN;
      return U.lerp(a, b, w);
    };
    const out = [];
    const dzGrid = cfg.zMax / Math.max(1, cfg.nDepth);
    for (let i = 0; i < rays.length - 1; i++) {
      const z0 = zAt(i), z1 = zAt(i + 1);
      if (!isFinite(z0) || !isFinite(z1)) continue;
      /* V6.5：贴底 / 贴面接收的"擦边"声线。接收深度恰好落在声线可达深度的边界上
       * （海底基阵、贴身拖曳阵、深度正好在转向点）时，(z0-zr)(z1-zr)>0 会把所有
       * 恰好擦过该深度的声线判掉 —— 实测深海 3800 m 海底上方 0.5 m 处，10~30 km
       * 全部区间只剩 0~2 条到达，时域波形基本是一条直线。这里给一个与深度网格
       * 尺度相称的容差：同侧但深度差在容差内的声线也算通过。 */
      const d0 = z0 - zr, d1 = z1 - zr;
      if (d0 * d1 > 0) {
        const tol = Math.max(0.2, 0.02 * dzGrid);
        if (Math.min(Math.abs(d0), Math.abs(d1)) > tol) continue;
      }
      let frac = (zr - z0) / (z1 - z0);
      frac = U.clamp(frac, 0, 1);
      const angle = U.lerp(angles[i], angles[i + 1], frac);
      const A = rays[i], B = rays[i + 1];
      const tA = U.lerp(A.t[j0], A.t[j1], w), tB = U.lerp(B.t[j0], B.t[j1], w);
      const tau = U.lerp(tA, tB, frac);
      const ampA = U.lerp(A.amp[j0], A.amp[j1], w), ampB = U.lerp(B.amp[j0], B.amp[j1], w);
      const rawAmp = U.lerp(ampA, ampB, frac);
      const phA = U.lerp(A.phase[j0], A.phase[j1], w), phB = U.lerp(B.phase[j0], B.phase[j1], w);
      const phase = U.lerp(phA, phB, frac);
      // 几何扩展：射线管法向宽度 Δn = |Δz|·cosφ_r
      //   Δz 为相邻两条声线在距离 R 处的垂直间距（已含 Δφ0），
      //   cosφ_r = p_r·c(z) 为 Snell 常数给出的方向余弦，把垂直间距投影到垂直于传播方向。
      //   等声速直线时 Δz = R·Δφ0/cos²φ0，Δn = R·Δφ0/cosφ0，
      //   柱面：I = cosφ0·Δφ0/Δn = cos²φ0/R → TL = 10log₁₀R（√R 幅度规律）
      const dphi = Math.abs(angles[i + 1] - angles[i]);
      const cosR = Math.abs(U.lerp(A.cosR[j0] + B.cosR[j0], A.cosR[j1] + B.cosR[j1], w) * 0.5);
      const dn = Math.abs((z1 - z0) * Math.max(cosR, 1e-3));
      const cos0 = Math.cos(angle);
      let I = cos0 * dphi / Math.max(dn, dzGrid * 0.35);
      I *= P.spreadMul(cfg, R);      // V6.7：几何扩展（柱面/球面/可调 n·log r）
      const amp = Math.sqrt(Math.max(I, 0)) * rawAmp;
      if (amp < 1e-9) continue;
      // 到达掠射角（rad->deg）：cosφ_r = p_r·c(z_r)，p_r 为 Snell 常数
      const prConst = Math.cos(angle) / Math.max(1, E.sspAt(cfg.srcDepth, cfg.env));
      const grazing = U.rad2deg(Math.acos(U.clamp(prConst * E.sspAt(zr, cfg.env), -1, 1)));
      out.push({
        tau, amp, phase, angle, grazingDeg: grazing,
        nB: Math.round(U.lerp(U.lerp(A.nB[j0], A.nB[j1], w), U.lerp(B.nB[j0], B.nB[j1], w), frac)),
        nS: Math.round(U.lerp(U.lerp(A.nS[j0], A.nS[j1], w), U.lerp(B.nS[j0], B.nS[j1], w), frac)),
        kind: 0
      });
    }
    // 归类：直达 / 海面反射 / 海底反射 / 多次反射
    for (const a of out) {
      if (a.nB === 0 && a.nS === 0) a.kind = 0;
      else if (a.nB === 0 && a.nS === 1) a.kind = 1;
      else if (a.nB === 1 && a.nS === 0) a.kind = 2;
      else a.kind = 3;
      a.label = ['直达波', '海面一次反射', '海底一次反射', '多次反射'][a.kind];
    }
    out.sort((a, b) => a.tau - b.tau);
    return out;
  }
  P.eigenrays = eigenrays;
  P.buildRayFan = buildRayFan;
  P.traceRay = traceRay;

  /**
   * V6.5：任意点 (R, zr) 的射线管局部平均强度（相对 1 m，量纲与 fieldFromFan 的 energy 一致）。
   *
   * 为什么需要它：本征声线的逐条幅度 = √(cosφ₀·Δφ/Δn)·amp，Δn 是相邻两条声线在接收
   * 距离处的垂向间距。Δn 由「声线角分辨率 × 该距离上的几何扩展」决定，不是物理量：
   *   · 贴底 / 贴面接收、焦散尖点附近、只有一两条声线擦过接收深度时，Δn 的相对误差
   *     直接变成幅度误差（同一波导里位置差几米的两源可差 10 dB 以上）；
   *   · 而 fieldFromFan 的 TL 是「射线管覆盖单元的平均强度」，本来就平滑得多。
   * 这里按场显示同一公式，但用**精确深度 zr**（不做网格取样）求出该点强度，
   * 供信号级把逐条到达的总功率锚定到正确的绝对电平（相对结构与相位保持不变）。
   */
  P.rayIntensityAt = function (cfg, fan, R, zr) {
    if (!fan || !fan.rays || !fan.rays.length) return 0;
    const rGrid = fan.rGrid, nR = rGrid.length;
    const dzGrid = Math.max(1e-6, cfg.zMax / Math.max(1, cfg.nDepth - 1));
    const rays = fan.rays, angles = fan.angles;
    const dr = nR > 1 ? Math.abs(rGrid[1] - rGrid[0]) : Math.max(1, cfg.maxRange / Math.max(1, cfg.nRange - 1));

    /* 单个距离处的严格取样：遍历相邻声线对，把夹住 zr 那些「射线管」的强度相加。
     * 邻域兜底 —— 声线是离散的，"正好有一对声线夹住 zr"并不总有保证：贴底 / 贴面
     * 接收点、只有稀疏几条大掠射角声线到达的远距离点，严格判据会得到 I=0，于是被
     * 误判成"射线影区"（波形一条直线）。场显示的 TL 走的是**网格单元平均**，垂向
     * 单元尺度就是一个 dzGrid，等价于允许 ±1 格的对齐误差 —— 这里留一条同样口径的
     * 兜底：记下垂向距离最近的射线管对的强度，偏离不超过 2 格就用它。 */
    function at(RR) {
      let j = 0; while (j < nR - 1 && rGrid[j] < RR) j++;
      const j0 = Math.max(0, j - 1), j1 = Math.min(nR - 1, j);
      const w = (RR - rGrid[j0]) / Math.max(1e-9, rGrid[j1] - rGrid[j0]);
      const rj = Math.max(RR, 1);
      let I = 0, Ibest = 0, dbest = Infinity;
      for (let i = 0; i < rays.length - 1; i++) {
        const A = rays[i], B = rays[i + 1];
        const zA = U.lerp(A.z[j0], A.z[j1], w), zB = U.lerp(B.z[j0], B.z[j1], w);
        if (!isFinite(zA) || !isFinite(zB)) continue;
        const lo = Math.min(zA, zB), hi = Math.max(zA, zB);
        const dn = Math.abs(hi - lo) * Math.max(0.25 * Math.abs(
          U.lerp(A.cosR[j0], A.cosR[j1], w) + U.lerp(B.cosR[j0], B.cosR[j1], w)), 1e-3);
        const phi0 = 0.5 * (angles[i] + angles[i + 1]);
        let II = Math.cos(phi0) * Math.abs(angles[i + 1] - angles[i]) / Math.max(dn, dzGrid * 0.35);
        II *= P.spreadMul(cfg, rj);   // V6.7：几何扩展（柱面/球面/可调 n·log r）
        const am = 0.5 * (U.lerp(A.amp[j0], A.amp[j1], w) + U.lerp(B.amp[j0], B.amp[j1], w));
        const val = II * am * am;
        if (zr >= lo && zr <= hi) { I += val; continue; }
        const dd = zr < lo ? (lo - zr) : (zr - hi);
        if (dd < dbest) { dbest = dd; Ibest = val; }
      }
      if (I > 0) return I;
      return (dbest <= 2 * dzGrid) ? Ibest : 0;
    }

    /* 距离向平滑（V6.5 第二道）：只有一对声线夹住 zr 时，接收点沿距离挪几十米，
     * 夹住它的射线管就会换成另一对（宽窄不同），强度随之跳变 —— 实测 70 km 处
     * 20 m 位移可换来 7 dB 的跳变，两个近邻声源因此"幅度差很多"。场显示的 TL 本来
     * 就是网格单元的平均值，这里按同一口径对 ±2 个距离格做三角加权平均（能量域）。 */
    let acc = 0, wsum = 0;
    for (let s = -2; s <= 2; s++) {
      const RR = R + s * dr;
      if (RR <= 0) continue;
      const wgt = 1 - Math.abs(s) / 3;
      acc += wgt * at(RR); wsum += wgt;
    }
    return wsum > 0 ? acc / wsum : 0;
  };

  /* ======================================================================
   * 二、简正波（KRAKEN 风格）：Sturm-Liouville 本征值问题
   *   ψ'' + (ω²/c²(z) - k²) ψ = 0,  ψ(0)=0, ψ(H)=0
   *   离散为对称三对角 B ψ = -k² ψ；用 Sturm 序列计数 + 二分求前 M 个本征值，
   *   反幂法求本征函数并归一化，再按 Hankel 远场近似做模态叠加。
   * ====================================================================*/
  function buildTriDiag(cfg, H, N) {
    const dz = H / (N - 1);
    const w = 2 * Math.PI * cfg.freq;
    const d = new Float64Array(N), e = new Float64Array(N - 1);
    for (let i = 1; i < N - 1; i++) {
      const z = i * dz, c = E.sspAt(z, cfg.env);
      d[i] = 2 / (dz * dz) - (w * w) / (c * c);
      e[i - 1] = -1 / (dz * dz);
    }
    // Dirichlet 边界：端点不参与（内部点 i=1..N-2）
    d[0] = 1e30; d[N - 1] = 1e30;
    return { d, e, dz, N };
  }
  /** Sturm 序列：返回 B - xI 的负惯性指数（即小于 x 的本征值个数） */
  function sturmCount(T, x) {
    let cnt = 0, prev = T.d[0] - x;
    if (prev < 0) cnt++;
    for (let i = 1; i < T.N; i++) {
      const den = Math.abs(prev) < 1e-300 ? 1e-300 : prev;
      const cur = (T.d[i] - x) - (i > 0 ? T.e[i - 1] * T.e[i - 1] / den : 0);
      if (cur < 0) cnt++;
      prev = cur;
    }
    return cnt;
  }
  /** 二分求第 m 个本征值（从小到大，索引 1 起） */
  function eigenValue(T, m, lo, hi) {
    for (let it = 0; it < 60; it++) {
      const mid = 0.5 * (lo + hi);
      if (sturmCount(T, mid) >= m) hi = mid; else lo = mid;
      if (hi - lo < 1e-7 * Math.max(1, Math.abs(mid))) break;
    }
    return 0.5 * (lo + hi);
  }
  /** 反幂法求本征向量（带位移） */
  function eigenVector(T, shift, N) {
    const re = new Float64Array(N), im = new Float64Array(N);
    const rng = U.makeRNG(12345);
    for (let i = 0; i < N; i++) re[i] = U.gauss(rng);
    const a = new Float64Array(N), b = new Float64Array(N), c = new Float64Array(N);
    for (let i = 0; i < N; i++) { a[i] = i > 0 ? T.e[i - 1] : 0; b[i] = T.d[i] - shift; c[i] = i < N - 1 ? T.e[i] : 0; }
    // Thomas 分解（实对称三对角，位移后近似）
    const cp = new Float64Array(N), dp = new Float64Array(N);
    cp[0] = c[0] / b[0]; dp[0] = re[0] / b[0];
    for (let i = 1; i < N; i++) {
      const m = b[i] - a[i] * cp[i - 1];
      cp[i] = i < N - 1 ? c[i] / m : 0;
      dp[i] = (re[i] - a[i] * dp[i - 1]) / m;
    }
    const x = new Float64Array(N); x[N - 1] = dp[N - 1];
    for (let i = N - 2; i >= 0; i--) x[i] = dp[i] - cp[i] * x[i + 1];
    let nrm = 0; for (let i = 0; i < N; i++) nrm += x[i] * x[i];
    nrm = Math.sqrt(nrm) || 1;
    const psi = new Float64Array(N);
    for (let i = 0; i < N; i++) psi[i] = x[i] / nrm;
    return psi;
  }
  /** V5.1：零阶第一类 Hankel 函数幅度 |H₀⁽¹⁾(x)|（精确，近截止模态必需）。
   *  远场近似 sqrt(2/πx) 只在 x>3 成立；近截止模态（k_m→0）在中小距离
   *  处于 x≪1 的近场区，|H₀|→(2/π)|ln(x/2)|，用远场公式会整体失真。 */
  function hankel0Mag(x) {
    if (x > 3) return Math.sqrt(2 / (Math.PI * x));
    const xr = x * x / 4;
    let j0 = 1, t = 1;
    for (let k = 1; k <= 10; k++) { t *= -xr / (k * k); j0 += t; if (Math.abs(t) < 1e-13) break; }
    if (x < 1e-8) return 1;                       // J₀(0)=1，Y₀ 发散由调用方截断（k>0 保证 x>0）
    const ln = Math.log(x / 2) + 0.5772156649015329;
    let ser = 0, hk = 0, tk = 1;
    for (let k = 1; k <= 10; k++) {
      hk += 1 / k;
      tk *= xr / (k * k);
      ser += (k % 2 === 1 ? 1 : -1) * hk * tk;
    }
    const y0 = (2 / Math.PI) * (ln * j0 + ser);
    return Math.sqrt(j0 * j0 + y0 * y0);
  }
  P.hankel0Mag = hankel0Mag;

  /** 在当地水深 H 处解前 M 个模态（k 降序），返回 {k, psi, dz, N} 数组。
   *  V4.1：按水深缓存（同一深度只解一次 —— 全场 24 个方位共用，
   *  地形起伏时也只按不同水深站数付一次本征解成本）。
   *  V5.3：垂向网格随模态数自适应加密 —— 旧版 N=max(220,H/8) 在高频时
   *  dz≫λ，网格只能分辨 N-2 个模态（1 kHz·H=1430 m 只解出 218 个，
   *  而波导实际有 ~1900 个传播模态）。现取 N≈4.5·M 并要求 kz·dz≤0.7
   *  （有限差分色散可控），高频深水站位的模态分辨率大幅提升。 */
  function nmStationModes(cfg, H, M, cache) {
    const key = Math.round(H / 5) + '/' + M;
    if (cache && cache[key]) return cache[key];
    const N = U.clamp(Math.ceil(4.5 * M) + 2, 220, 2600);
    const T = buildTriDiag(cfg, H, N);
    const w = 2 * Math.PI * cfg.freq;
    const kmax2 = (w * w) / (1400 * 1400);
    const lo = -kmax2 * 1.05, hi = 2 / (T.dz * T.dz) + 1;
    const modes = [];
    for (let m = 1; m <= M; m++) {
      const mu = eigenValue(T, m, lo, hi);
      const k2 = -mu;
      if (k2 <= 0) break;                             // 浅水站位模态数不足（截止）
      modes.push({ k: Math.sqrt(k2), psi: eigenVector(T, mu * 1.0000001, N), dz: T.dz, N });
    }
    if (cache) cache[key] = modes;
    return modes;
  }

  /**
   * V5.3 简正波切面：作用量守恒的绝热模态（adiabatic invariant J = 2∮kz·dz）。
   * 【根因记录】V4.1 沿距离设 K 个站位各按当地水深解本征模态、按「相同模态序号」
   * 跨站配对 —— 在强温跃层海区（南海夏季：表层 c≈1542 → 声道轴 ≈1484）会发生
   * 模态族错位：水深超过跃层以下可陷俘的模态数后，同一序号对应的已是「跃层下
   * 陷俘族」（在海面/源深处振幅≈0），浅水表面族的能量被错误配到这些模态上，
   * 陆架坡折后 TL 凭空跳升 30~40 dB。对照实验：同一坡折地形，等声速剖面只
   * 跳 ~4.5 dB，WOA 真实剖面跳 ~33 dB —— 放大器正是声速剖面。
   * 【正确物理】缓变波导绝热理论：
   *   · 守恒的是射线作用量 J = 2∮kz·dz（等声速 Dirichlet 波导退化为
   *     kz·H = mπ，即「模态序号守恒、射线沿下坡变平」）；
   *   · 浅水平坦模态沿坡下行时 k 增大（坡面反射使射线变平），上转折点脱离
   *     海面、被声道陷俘 —— 近表面接收深度出现真实的影区（shadow zone）；
   *   · 各站位的延续模态由 J 反解水平波数 k（一维二分），形状用 WKB 构造：
   *     ψ(z) = √(2/L_I)·kz(z)^(-1/2)·[sinΦ（表面族）或 cos(Φ−π/4)（陷俘族）]，
   *     L_I = ∫dz/kz；倏逝尾 ψ ≈ (A/2)·e^(−∫|kz|dz)；
   *   · 海底损失用真实海底掠射角 θ_b = arccos(k·c(H)/ω) 与水平循环距离
   *     L = 2k·L_I，与射线模型共用 E.bottomReflection；
   *   · 源站位仍用三对角本征解取精确激发系数，J 由本征值反算。
   */
  function normalModeSlice(cfg, bathyFn, typeFn, rGrid, depthGrid, onStep) {
    const env = cfg.env, nR = rGrid.length, nZ = depthGrid.length;
    const bkey = env.bottomType || 'sand';
    const MMAX = 512;                       // 模态数上限（本征解成本/内存平衡）
    const w = 2 * Math.PI * cfg.freq;
    const rMax = rGrid[nR - 1];
    const nmCache = (cfg._nmCache = cfg._nmCache || {});
    const H0 = Math.max(200, Math.min(cfg.zMax, bathyFn(0)));
    const aW = E.absorptionDBperKm(cfg.freq, env) / 1000;   // 水体吸收 dB/m

    // ---- 细声速网格：cg(z) = ω/c(z)（作用量积分与 WKB 构造的统一底座，全站位共用）----
    const NG = 400, zg = new Float64Array(NG), cg = new Float64Array(NG);
    for (let i = 0; i < NG; i++) { zg[i] = cfg.zMax * i / (NG - 1); cg[i] = w / E.sspAt(zg[i], env); }
    let cgMax = 0; for (let i = 0; i < NG; i++) if (cg[i] > cgMax) cgMax = cg[i];
    const dzG = cfg.zMax / (NG - 1);

    /** 振荡区间：{cg≥k} 自海面（或上转折点）向下的连通段，截断于水深 H。
     *  返回 {ia,ib,iH,bounce}；bounce=段越过海底（触底反弹），null=无振荡区。 */
    function oscInterval(k, H) {
      let ia = 0;
      if (cg[0] < k) { while (ia < NG && cg[ia] < k) ia++; if (ia >= NG) return null; }
      let ib = ia;
      while (ib + 1 < NG && cg[ib + 1] >= k) ib++;
      let iH = NG - 1; while (iH > 0 && zg[iH] > H) iH--;
      if (ia > iH) return null;
      const bounce = ib >= iH;
      if (ib > iH) ib = iH;
      return { ia, ib, iH, bounce };
    }
    /** 作用量 J(k,H) = 2∫_{zT}^{zB} kz dz —— k 的严格减函数（等声速退化为 2kzH） */
    function actionJ(k, H) {
      const iv = oscInterval(k, H);
      if (!iv) return 0;
      let s = 0;
      for (let i = iv.ia; i < iv.ib; i++) {
        const k1 = cg[i] * cg[i] - k * k, k2 = cg[i + 1] * cg[i + 1] - k * k;
        s += 0.5 * (Math.sqrt(k1 > 0 ? k1 : 0) + Math.sqrt(k2 > 0 ? k2 : 0)) * dzG;
      }
      return 2 * s;
    }
    /** 由目标作用量反解水平波数（J(k)=Jt 二分；null=该站位容不下此模态 → 截止） */
    function rootK(Jt, H) {
      if (!(Jt > 0) || actionJ(0, H) <= Jt) return null;
      let lo = 0, hi = cgMax * 1.000001;
      for (let it = 0; it < 40; it++) {
        const km = 0.5 * (lo + hi);
        if (actionJ(km, H) > Jt) lo = km; else hi = km;
      }
      return 0.5 * (lo + hi);
    }
    /** 由 k 与水深 H 构造 WKB 延续模态（形状/衰减所需全部量表） */
    function buildWKB(k, H) {
      const iv = oscInterval(k, H);
      if (!iv || iv.ib - iv.ia < 2) return null;
      const ia = iv.ia, ib = iv.ib, bounce = iv.bounce;
      const kzG = new Float64Array(NG);          // 振荡段内 kz>0；段外取负（倏逝 |kz| 之负值）
      for (let i = 0; i < NG; i++) {
        const d = cg[i] * cg[i] - k * k;
        kzG[i] = d > 0 ? Math.sqrt(d) : -Math.sqrt(-d);
      }
      let meanKz = 0;
      for (let i = ia; i <= ib; i++) meanKz += kzG[i];
      meanKz /= (ib - ia + 1);
      const kzFloor = Math.max(0.15 * meanKz, 1e-4);   // 转折点邻域 kz→0 的积分保护
      let L_I = 0;                               // 深度积分 ∫dz/kz（归一化/循环距离）
      for (let i = ia; i < ib; i++) L_I += dzG / Math.max(0.5 * (kzG[i] + kzG[i + 1]), kzFloor);
      if (!(L_I > 0) || !isFinite(L_I)) return null;
      const phiG = new Float64Array(NG), phiUp = new Float64Array(NG), phiDn = new Float64Array(NG);
      for (let i = ia + 1; i <= ib; i++) phiG[i] = phiG[i - 1] + 0.5 * (kzG[i - 1] + kzG[i]) * dzG;
      for (let i = ia - 1; i >= 0; i--) phiUp[i] = phiUp[i + 1] + 0.5 * (Math.max(0, -kzG[i]) + Math.max(0, -kzG[i + 1])) * dzG;
      for (let i = ib + 1; i < NG; i++) phiDn[i] = phiDn[i - 1] + 0.5 * (Math.max(0, -kzG[i - 1]) + Math.max(0, -kzG[i])) * dzG;
      let alpha = aW;
      if (bounce) {
        const fH = U.clamp((H - zg[iv.iH]) / dzG, 0, 1);
        const cgH = iv.iH + 1 < NG ? cg[iv.iH] * (1 - fH) + cg[iv.iH + 1] * fH : cg[iv.iH];
        const th = Math.acos(U.clamp(k / cgH, 0, 1));            // 海底掠射角（自水平）
        const envB = Object.assign({}, env, { bottomDepth: H });
        const BL = E.bottomReflection(th, cfg.freq, envB, bkey).lossDB;
        alpha = BL / Math.max(2 * k * L_I, 50) + aW;             // 循环距离 L = 2k·L_I
      }
      return { k, ia, ib, zT: zg[ia], zB: zg[ib], softTop: ia > 0, bounce, alpha,
               kzG, phiG, phiUp, phiDn, kzFloor, A: Math.sqrt(2 / L_I) };
    }
    /** WKB 模态形状在深度 z 处的取值 */
    function wkbPsi(m, z) {
      if (z <= m.zT) {
        if (m.ia === 0) return 0;                // 海面（Dirichlet）之上不存在
        const i = U.clamp(Math.round(z / dzG), 0, m.ia);
        return 0.5 * m.A * Math.exp(-m.phiUp[i]);
      }
      if (z >= m.zB) {
        if (m.bounce) return 0;                  // 海底之下
        const i = U.clamp(Math.round(z / dzG), m.ib, NG - 1);
        return 0.5 * m.A * Math.exp(-m.phiDn[i]);
      }
      const fi = z / dzG;
      let i = Math.floor(fi);
      if (i < m.ia) i = m.ia; if (i > m.ib - 1) i = m.ib - 1;
      const fr = U.clamp(fi - i, 0, 1);
      const phi = m.phiG[i] * (1 - fr) + m.phiG[i + 1] * fr;
      const kz = Math.max((1 - fr) * m.kzG[i] + fr * m.kzG[i + 1], m.kzFloor);
      const amp = m.A / Math.sqrt(kz);
      return m.softTop ? amp * Math.cos(phi - 0.7853981633974483) : amp * Math.sin(phi);
    }

    // ---- 源站位：三对角本征解（精确激发系数）+ 作用量身份 ----
    const kW0 = w / E.sspAt(Math.min(cfg.srcDepth, H0 * 0.5), env);
    const M0req = U.clamp(Math.max(cfg.nMode || 0, Math.ceil(1.02 * kW0 * H0 / Math.PI)), 8, MMAX);
    const modes0 = nmStationModes(cfg, H0, M0req, nmCache);
    const M0 = modes0.length;
    if (onStep) onStep(0.15, '模态本征解 ' + M0);
    const excite = new Float64Array(M0), Jid = new Float64Array(M0), kSrc = new Float64Array(M0);
    {
      const dz0 = modes0[0].dz, N00 = modes0[0].N;
      const srcI = U.clamp(Math.round(cfg.srcDepth / dz0), 0, N00 - 1);
      for (let i = 0; i < M0; i++) {
        kSrc[i] = modes0[i].k;
        excite[i] = modes0[i].psi[srcI];
        Jid[i] = Math.abs(excite[i]) < 1e-12 ? 0 : actionJ(modes0[i].k, H0);  // 未激发模态直接弃用
      }
    }

    // ---- 站位（含源站位）：各身份的延续模态（J 反解 k + WKB 构造）----
    const K = U.clamp(Math.round(rMax / 6000), 3, 12);
    const rsS = U.linspace(0, rMax, K);
    const stations = [];
    let prev = null;
    for (let s = 0; s < K; s++) {
      const H = Math.max(200, Math.min(cfg.zMax, bathyFn(rsS[s])));
      if (prev && Math.abs(H - prev.H) < 1e-9) { stations.push({ r: rsS[s], H, kI: prev.kI, alphaI: prev.alphaI, wb: prev.wb, psiS: prev.psiS }); continue; }
      const st = { r: rsS[s], H, kI: new Float64Array(M0), alphaI: new Float64Array(M0), wb: new Array(M0), psiS: new Float64Array(M0 * nZ) };
      for (let i = 0; i < M0; i++) {
        const k = s === 0 ? kSrc[i] : rootK(Jid[i], H);
        const m = (k > 0) ? buildWKB(k, H) : null;
        if (!m) { st.kI[i] = 0; st.alphaI[i] = 1e6; st.wb[i] = null; continue; }   // 截止：能量进入海底
        st.kI[i] = m.k; st.alphaI[i] = m.alpha; st.wb[i] = m;
        for (let kk = 0; kk < nZ; kk++) st.psiS[i * nZ + kk] = wkbPsi(m, depthGrid[kk]);
      }
      stations.push(st); prev = st;
      if (onStep) onStep(0.15 + 0.25 * (s + 1) / K, '绝热延续 ' + (s + 1) + '/' + K);
    }
    const st0 = stations[0];

    // ---- 沿站位的累积相位 / 累积衰减（梯形积分，作用量身份贯穿全程） ----
    const phCum = [], attCum = [];
    for (let s = 0; s < K; s++) {
      phCum.push(new Float64Array(M0)); attCum.push(new Float64Array(M0));
      if (s === 0) continue;
      const drS = rsS[s] - rsS[s - 1];
      for (let i = 0; i < M0; i++) {
        phCum[s][i] = phCum[s - 1][i] + 0.5 * (stations[s - 1].kI[i] + stations[s].kI[i]) * drS;
        attCum[s][i] = attCum[s - 1][i] + 0.5 * (stations[s - 1].alphaI[i] + stations[s].alphaI[i]) * drS;
      }
    }

    const tl = new Float32Array(nR * nZ);
    const re = new Float64Array(nR * nZ), im = new Float64Array(nR * nZ);
    const energy = new Float64Array(nR * nZ);
    const ampJ = new Float64Array(M0), cosJ = new Float64Array(M0), sinJ = new Float64Array(M0);
    const psiOff = new Int32Array(M0);
    let sCur = 0;
    for (let j = 0; j < nR; j++) {
      const r = Math.max(rGrid[j], 1);
      while (sCur < K - 1 && r > rsS[sCur + 1]) sCur++;
      const st = stations[sCur];
      // 段内相位/衰减：站位间梯形积分按段内比例线性插值
      const wSeg = sCur < K - 1 ? U.clamp((r - rsS[sCur]) / Math.max(1e-9, rsS[sCur + 1] - rsS[sCur]), 0, 1) : 0;
      const phC = phCum[sCur], atC = attCum[sCur];
      const phC1 = sCur < K - 1 ? phCum[sCur + 1] : null;
      const atC1 = sCur < K - 1 ? attCum[sCur + 1] : null;
      const psiS = st.psiS;
      let nAct = 0;
      for (let i = 0; i < M0; i++) {
        const kL = st.kI[i];
        if (!(kL > 0)) continue;
        const ex = excite[i];
        if (Math.abs(ex) < 1e-12) continue;
        const phS = phC[i] + (phC1 ? wSeg * (phC1[i] - phC[i]) : 0);
        const atS = atC[i] + (atC1 ? wSeg * (atC1[i] - atC[i]) : 0);
        // 绝热输运因子 √(k₀/k)：模态功率 ∝ |A|²·k 守恒
        ampJ[nAct] = ex * Math.sqrt(kSrc[i] / kL) * hankel0Mag(kL * r) * Math.pow(10, -Math.max(0, atS) / 20);
        const ph = phS - Math.PI / 4;
        cosJ[nAct] = Math.cos(ph); sinJ[nAct] = Math.sin(ph);
        psiOff[nAct] = i * nZ;
        nAct++;
      }
      for (let k = 0; k < nZ; k++) {
        let sr = 0, si = 0, en = 0;
        if (cfg.coherence) {
          for (let a = 0; a < nAct; a++) {
            const amp = ampJ[a] * psiS[psiOff[a] + k];
            sr += amp * cosJ[a]; si += amp * sinJ[a];
          }
        } else {
          for (let a = 0; a < nAct; a++) {
            const amp = ampJ[a] * psiS[psiOff[a] + k];
            en += amp * amp;
          }
        }
        const q = j * nZ + k;
        re[q] = sr; im[q] = si; energy[q] = en;
      }
      if (onStep && j % 16 === 0) onStep(0.4 + 0.6 * j / nR);
    }
    // V4.1：绝对标定由 computeSlice 统一做（对齐射线管能量通量），此处只给相对场
    for (let q = 0; q < tl.length; q++) tl[q] = 200;
    for (let j = 0; j < nR; j++) for (let k = 0; k < nZ; k++) {
      const q = j * nZ + k;
      const I = cfg.coherence ? (re[q] * re[q] + im[q] * im[q]) : energy[q];
      if (I > 1e-30) tl[q] = U.clamp(-10 * Math.log10(I), 0, 200);
    }
    // r=0 列用 j=1 填充（数学奇点，只反映分辨率）
    for (let k = 0; k < nZ; k++) {
      if (nR > 1) { tl[k] = tl[nZ + k]; re[k] = re[nZ + k]; im[k] = im[nZ + k]; energy[k] = energy[nZ + k]; }
    }
    return { tl, modes: M0, H: st0.H, stations: K, re, im, energy };
  }
  P.normalModeSlice = normalModeSlice;

  /* ======================================================================
   * 三、抛物方程（SSF-PE / RAM 风格）
   *   分裂步：绕射(FFT) -> 折射(相位屏) -> 吸收 -> 海底层
   *   海面压力释放边界用奇对称延拓实现（长度 2N 的 FFT，自动满足 u(0)=0）。
   *   V4.1 两处物理修正：
   *   ① 绕射传播子改用精确平方根 exp{i·Δr·(sqrt(k0²−kz²)−k0)}（宽角）。
   *      旧版 Tappert 窄角近似 exp(−ikz²Δr/2k0) 只在 |kz|≪k0（±15°）成立，
   *      对海底反射 / 大掠射角能量有系统性相位误差 —— 窄扇外能量被错误折射
   *      并泄漏进海底吸收层，中远距离整体衰减偏大（用户报告 PE 与其他模型
   *      差别大的主因之一）；倏逝分量（|kz|>k0）按指数衰减处理。
   *   ② 海底之下改用底质声速（折射进入底质的能量向下弯）+ 底质体吸收
   *      （β_b dB/m，穿透越深吸收越强）。旧版把水柱声速延伸到海底之下
   *      （无折射）+ 过强海绵层，底反射物理失真。
   * ====================================================================*/
  function peSlice(cfg, bathyFn, typeFn, rGrid, depthGrid, onStep) {
    const env = cfg.env, nR = rGrid.length, nZ = depthGrid.length;
    // V4.1：网格垂向必须延伸进底质（否则网格底=压力释放面，陡角度能量全反射永不泄漏，
    // 与真实海底「临界角外透射损失」不符）。延伸厚度与 FFP 一致：clamp(4λ_b, 80, 600)。
    const bt0 = (typeFn ? E.bottomTypes[typeFn(rGrid[rGrid.length - 1])] : null) || E.bottomTypes[env.bottomType || 'sand'] || E.bottomTypes.sand;
    const extB = U.clamp(4 * bt0.c / Math.max(1, cfg.freq), 80, 600);
    let Hmax = 0; for (let j = 0; j < nR; j += Math.max(1, Math.floor(nR / 64))) Hmax = Math.max(Hmax, bathyFn(rGrid[j]));
    Hmax = Math.max(Hmax, bathyFn(rGrid[nR - 1]));
    const zGridMax = Math.max(cfg.zMax, Hmax + extB);
    const cRef = E.sspAt(cfg.srcDepth, env);
    const k0 = 2 * Math.PI * cfg.freq / cRef;
    // V5.3：垂向网格自适应 —— 必须分辨启动场的全部传播谱（kz ≤ k0，即每半波长 ≥1 格）。
    // 旧版固定 N=512：1 kHz 深水 dz≈7m ≫ λ/2，掠角 >~6° 的启动场分量混叠进错误的
    // kz bin，深度分布完全失真（负梯度剖面能量伪聚集于海面、近表面影区消失 ——
    // 与 NM/射线矛盾的实测根因）。自适应 N = 2^k ≥ 1.05·zGridMax·k0/π（上限 8192，
    // 内存/耗时平衡）；超上限的甚高频情形启动场带限到 0.97·Nyquist，PE 退化为
    // 有限孔径模型（被截去的极端掠角能量本就在第一两次海底反射中被吸收）。
    let N = cfg.nzFFT || 0;
    const Nneed = Math.ceil(1.05 * zGridMax * k0 / Math.PI);
    if (N < Nneed) { N = 256; while (N < Nneed && N < 8192) N <<= 1; }
    N = U.clamp(N, 256, 8192);
    const dz = zGridMax / (N - 1);
    const Nf = 2 * N;                        // 奇延拓后的 FFT 长度
    const dr = rGrid[1] > rGrid[0] ? rGrid[1] - rGrid[0] : (cfg.maxRange / nR);
    const absNp = Math.LN10 * E.absorptionDBperKm(cfg.freq, env) / (20 * 1000);
    // V4.1：精确平方根绕射传播子（宽角）—— sqrt(k0²−kz²) 的精确相位
    const kz = new Float64Array(Nf);
    for (let i = 0; i < Nf; i++) {
      const kk = i <= Nf / 2 ? i : i - Nf;
      kz[i] = kk * (2 * Math.PI) / (Nf * dz);
    }
    const propR = new Float64Array(Nf), propI = new Float64Array(Nf);
    // V4.1：全向声源启动场 —— 谱域平坦激发（|kz| < k0 幅度恒定，全部为传播波），
    // 奇延拓下等价于「源 + 负镜像源」（压力释放海面），sin(kz·zs) 即奇对称谱系数。
    // 旧版 Greene 高斯束只有 ±20° 指向性，深水深层近场能量被系统性低估 30+ dB。
    // V5.3：带限 min(k0·0.999, 0.97·Nyquist) —— 网格分辨不了的角度不进谱（防混叠）。
    const kzMask = Math.min(k0 * 0.999, 0.97 * Math.PI / dz);
    const uR = new Float64Array(Nf), uI = new Float64Array(Nf);
    for (let i = 0; i < Nf; i++) {
      if (Math.abs(kz[i]) < kzMask) uR[i] = Math.sin(kz[i] * cfg.srcDepth);
    }
    // 逆变换到 z 域（带限 δ 对，主瓣宽 ~λ/2，无倏逝分量 → 无栅格振铃）
    U.fft(uR, uI, true);
    let norm = 0; for (let i = 0; i < Nf; i++) norm += uR[i] * uR[i] + uI[i] * uI[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < Nf; i++) { uR[i] /= norm; uI[i] /= norm; }

    const tmpR = new Float64Array(Nf), tmpI = new Float64Array(Nf);
    const re = new Float64Array(nR * nZ), im = new Float64Array(nR * nZ);
    const energy = new Float64Array(nR * nZ);
    const bkey = env.bottomType || 'sand';
    const bt = E.bottomTypes[bkey] || E.bottomTypes.sand;
    // V4.1：界面安全子步长 —— 相位屏在水/底渐变层内的每格相位跳变
    // k0·|慢度差|·drS·dz/Tt ≤ 0.5 rad。跳变过大会在谱域激发高 kz 分量被
    // 当倏逝阻尼掉 → 界面人为衰减 10+ dB（深水通量假衰减的根因）。
    // V5.3：过渡层厚度联合自适应 —— 旧版 Tt=max(λb,3dz) 在 1kHz 细网格下仅 ~2m，
    // drSafe 骤降至数米、被 NSUB_MAX 钳制后界面每格相位跳变可达 8 rad（谱混叠）。
    // 现按「nSub ≤ NSUB_MAX 时恰好满足 0.5 rad 判据」反解过渡层厚度：
    // Tt ≥ 2·k0·cRef·sSlow·dz·(dr/NSUB_MAX) —— 用界面渐变层加厚换子步数可控。
    const lamBt0 = bt0.c / Math.max(1, cfg.freq);
    const sSlow0 = Math.abs(1 / bt0.c - 1 / cRef);
    const NSUB_MAX = 24;
    const drT = Math.max(dr, 1) / NSUB_MAX;
    const Tt0 = Math.max(1.0 * lamBt0, 3 * dz, 2 * k0 * cRef * sSlow0 * dz * drT);
    const drSafe = sSlow0 > 1e-12 ? Math.max(dz, 0.5 * Tt0 / (k0 * cRef * sSlow0 * dz)) : dr;
    // V5.3：海底底损对齐（谱域施加）—— 分裂步 PE 的体积吸收路线已证伪：
    //   ① 层内吸收从 0 斜坡上升时，小掠角分量的倏逝尾（只穿透界面下 ~λ/2π）
    //      落在 β≈0 区间，底损打不上（β×10 柱斜率纹丝不动）；
    //   ② 界面即满 β 时，每子步 e^{−β·drS}≈e^{−3.4} 直接把层内场清零，
    //      等效刚性全反射，损失饱和（仍打不上）。
    // 故过渡层只承担折射连续化（层内 β=0，Tt 之下留深层吸收耗散透射能量），
    // 底损全部改在每个输出步的谱域按 E.bottomReflection 工程底损施加，使 PE
    // 与射线/简正波共用同一底损约定：
    //   D(θb) = max(0, BL_sharp(θb) − BL_trans(θb))，按 WKB 循环距离
    //   L = 2·k_r·∫_{z_t}^{H} dz/kz 折算每米衰减（与 NM 的 L=2k·L_I 同口径，
    //   上转折点 z_t 满足 c(z_t)=c(H)/cosθb 取最深解）；BL_trans 用与 marching
    //   完全一致的剖面数值积分 1D Helmholtz 方程测得（主要在大掠角非零——
    //   过渡层透射泄漏已被 marching 计入，不重复罚）；|kz|·c(H)/ω ≥ 1 的谱
    //   分量不触底，免罚。
    // 已知近似：① 深层声道（SOFAR）陷俘模态的 kz 谱会被误判为触底分量而多计
    // 底损 —— 适用于无深声道的剖面（默认海域为温跃层+等声速深层）；② 模态在
    // 温跃层内的 chirp 结构（kz 从转折点 0 扫到 kz_b）把各模态 ~45% 的谱能量
    // 摊到低 kz bin，按 bin 自身角度计罚会低估该部分（实测深水渐近柱衰减比
    // 射线低 ~0.06 dB/km）。曾试「物理最小掠角钳制 θb≥arccos(k_s/cgH)」修正，
    // 但陆架上近轴族循环距离短（转折点到海底仅数百米）导致过罚一个量级、
    // 全程衰减假死 —— 已证伪弃用。
    function transReflLoss(theta, freq, cWat, cbSpeed, betaB, Tt, lamBL) {
      const w0 = 2 * Math.PI * freq;
      const kr = w0 * Math.cos(theta) / cWat;
      const sW = 1 / cWat, sB = 1 / cbSpeed;
      const qOf = z => {
        let c, beta = 0;
        if (z <= 0) c = cWat;
        else {
          const w = U.clamp(z / Tt, 0, 1);
          c = 1 / (sW + w * (sB - sW));                    // 慢度插值（同 marching）
          // 吸收剖面同 marching：过渡层内 0，Tt 之下 1 个 λ_b 升至 1 再续增
          const zT2 = z - Tt;
          let wEff = 0;
          if (zT2 > 0) wEff = Math.min(1, zT2 / lamBL) + Math.max(0, zT2 - lamBL) / (2 * lamBL);
          beta = betaB * wEff;
        }
        return [w0 * w0 / (c * c) - kr * kr, 2 * beta * w0 / c];   // q = k² − kr²（复）
      };
      const csqrt = (a, b) => {
        const m = Math.sqrt(a * a + b * b);
        const rr = Math.sqrt(Math.max(0, (m + a) / 2)), ii = Math.sqrt(Math.max(0, (m - a) / 2));
        return b >= 0 ? [rr, ii] : [rr, -ii];
      };
      const zTop = -3 * cWat / freq, zBot = Tt + 3 * lamBL;
      const hMin = Math.min(Tt / 24, lamBL / 8, cWat / freq / 8);
      const nSt = U.clamp(Math.ceil((zBot - zTop) / hMin), 60, 4000);
      const hh = -(zBot - zTop) / nSt;                     // 自底向上积分
      const qb = qOf(zBot);
      const cs = csqrt(qb[0], qb[1]);
      let pr = 1, pi = 0, fr = -cs[1], fi = cs[0];         // ψ=1, ψ'=i·kz_b（下行波）
      const dstep = (z, a, b, c, d) => {                   // (ψr,ψi,φr,φi) → 导数
        const q = qOf(z);
        return [c, d, -(q[0] * a - q[1] * b), -(q[0] * b + q[1] * a)];
      };
      let z = zBot;
      for (let s = 0; s < nSt; s++) {
        const k1 = dstep(z, pr, pi, fr, fi);
        const k2 = dstep(z + hh / 2, pr + hh / 2 * k1[0], pi + hh / 2 * k1[1], fr + hh / 2 * k1[2], fi + hh / 2 * k1[3]);
        const k3 = dstep(z + hh / 2, pr + hh / 2 * k2[0], pi + hh / 2 * k2[1], fr + hh / 2 * k2[2], fi + hh / 2 * k2[3]);
        const k4 = dstep(z + hh, pr + hh * k3[0], pi + hh * k3[1], fr + hh * k3[2], fi + hh * k3[3]);
        pr += hh / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
        pi += hh / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
        fr += hh / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
        fi += hh / 6 * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]);
        z += hh;
      }
      const kzW = Math.sqrt(Math.max(1e-12, w0 * w0 / (cWat * cWat) - kr * kr));
      const ur = 0.5 * (pr + fi / kzW), ui = 0.5 * (pi - fr / kzW);   // 下行幅度
      const vr = 0.5 * (pr - fi / kzW), vi = 0.5 * (pi + fr / kzW);   // 上行（反射）幅度
      const den = ur * ur + ui * ui;
      const R2 = den > 1e-300 ? (vr * vr + vi * vi) / den : 1;
      return -10 * Math.log10(Math.max(R2, 1e-300));
    }
    // V4.2 性能：SSP 只依赖深度 —— 相位屏格点 z=i·dz 上的声速预计算成表
    // （旧版每子步每深度格调一次 E.sspAt 二分插值，深水 ~百万次/方位）。
    const zTab = new Float64Array(N);
    for (let i = 0; i < N; i++) zTab[i] = E.sspAt(i * dz, env);
    // V4.2 性能：传播子只依赖 drS 与 kz（恒定）——drS 不变时复用，
    // 避免每个输出步重算 Nf 次 sqrt/cos/sin（rGrid 均匀时全程只算一次）。
    let propDrS = -1;

    for (let j = 0; j < nR; j++) {
      const r = rGrid[j];
      if (j > 0) {
        const drJ = rGrid[j] - rGrid[j - 1];
        const nSub = U.clamp(Math.ceil(drJ / drSafe), 1, NSUB_MAX);
        const drS = drJ / nSub;
        // --- 子步长传播子（精确平方根，宽角；drS 未变则复用上一步的） ---
        if (Math.abs(drS - propDrS) > 1e-12 * Math.max(1, drS)) {
          propDrS = drS;
          for (let i = 0; i < Nf; i++) {
            const rad = k0 * k0 - kz[i] * kz[i];
            if (rad > 0) {
              const ph = drS * (Math.sqrt(rad) - k0);
              propR[i] = Math.cos(ph); propI[i] = Math.sin(ph);
            } else {
              propR[i] = Math.exp(-drS * Math.sqrt(-rad));   // 倏逝分量：指数衰减
              propI[i] = 0;
            }
          }
        }
        for (let s = 0; s < nSub; s++) {
          // --- 绕射步（FFT，宽角传播子） ---
          tmpR.set(uR); tmpI.set(uI);
          U.fft(tmpR, tmpI, false);
          for (let i = 0; i < Nf; i++) {
            const a = tmpR[i] * propR[i] - tmpI[i] * propI[i];
            const b = tmpR[i] * propI[i] + tmpI[i] * propR[i];
            tmpR[i] = a; tmpI[i] = b;
          }
          U.fft(tmpR, tmpI, true);
          uR.set(tmpR); uI.set(tmpI);
          // --- 折射 + 吸收 + 底质渐变层相位屏（子步中点取环境） ---
          const rM = rGrid[j - 1] + (s + 0.5) * drS;
          const H = bathyFn(rM);
          const cB = (typeFn ? E.bottomTypes[typeFn(rM)] : bt) || bt;   // 底质可沿距离变化
          const cbSpeed = cB.c, cbBeta = cB.absDBperLambda * cfg.freq / cB.c * Math.LN10 / 20;
          const lamBL = cB.c / Math.max(1, cfg.freq);
          const cWat = E.sspAt(Math.max(2, H), env);
          const sSlow = 1 / cbSpeed - 1 / cWat;
          // V4.1：水/底界面用慢度渐变层（厚 Tt），界面声速连续 ——
          // 替代旧版硬跳变（每步 k0·|Δn|·dr ≈ 5~10 rad 的相位台阶）
          // V5.3：Tt 联合自适应（同 drSafe 的 0.5 rad 判据，见函数头注释）
          const Tt = Math.max(1.0 * lamBL, 3 * dz, 2 * k0 * cRef * Math.abs(sSlow) * dz * drS);
          for (let i = 1; i < N; i++) {
            const z = i * dz;
            let c, abB = 0;
            if (z <= H) c = zTab[i];
            else {
              const w = U.clamp((z - H) / Tt, 0, 1);
              c = 1 / (1 / cWat + w * sSlow);              // 慢度插值 → 界面连续
              // V5.3：过渡层（H, H+Tt] 内 β=0 —— 只承担折射连续化。体积吸收
              // 路线已证伪：每子步 e^{−β·drS}≈e^{−3.4} 直接把层内场清零，
              // 等效刚性全反射（β×10 柱斜率纹丝不动，损失饱和）；小掠角倏逝
              // 尾只穿透 ~λ/2π，任何界面吸收剖面都打不准。底损全部改由
              // 输出步的谱域块按 E.bottomReflection 工程底损施加（见函数头）。
              // Tt 之下保留深层吸收：让穿入底质的陡角/透射能量就地耗散，
              // 防止其反射回水柱（1 个 λ_b 内升至 1.5×，其后每 2λ_b 一档）。
              const zT2 = z - H - Tt;
              let wEff = 0;
              if (zT2 > 0) wEff = Math.min(1, zT2 / lamBL) + Math.max(0, zT2 - lamBL) / (2 * lamBL);
              abB = cbBeta * wEff;
            }
            const ph = k0 * (cRef / c - 1) * drS;
            const atten = Math.exp(-(absNp + abB) * drS);
            const cr = Math.cos(ph) * atten, ci = Math.sin(ph) * atten;
            const ar = uR[i] * cr - uI[i] * ci, ai = uR[i] * ci + uI[i] * cr;
            uR[i] = ar; uI[i] = ai;
            uR[Nf - i] = -ar; uI[Nf - i] = -ai;
          }
        }
        // --- V5.3 谱域海底底损对齐（见函数头注释）：按当地 θb 施加 D=BL_sharp−BL_trans ---
        {
          const rEnd = rGrid[j];
          const Hc = Math.max(20, bathyFn(rEnd));
          const bkLocal = (typeFn ? typeFn(rEnd) : bkey) || bkey;
          const bC = E.bottomTypes[bkLocal] || bt;
          const cWatH = E.sspAt(Math.max(2, Hc), env);
          const lamBc = bC.c / Math.max(1, cfg.freq);
          const sSlowC = Math.abs(1 / bC.c - 1 / cWatH);
          const TtC = Math.max(1.0 * lamBc, 3 * dz, 2 * k0 * cRef * sSlowC * dz * drS);
          const betaBc = bC.absDBperLambda * cfg.freq / bC.c * Math.LN10 / 20;
          const envBC = Object.assign({}, env, { bottomDepth: Hc });
          const ANGS = [2, 4, 6, 9, 12, 16, 21, 28, 38, 50];
          const dTab = new Float64Array(ANGS.length);
          for (let a = 0; a < ANGS.length; a++) {
            const th = ANGS[a] * Math.PI / 180;
            const BLt = transReflLoss(th, cfg.freq, cWatH, bC.c, betaBc, TtC, lamBc);
            const BLs = E.bottomReflection(th, cfg.freq, envBC, bkLocal).lossDB;
            dTab[a] = Math.max(0, BLs - BLt);
          }
          // V5.3：循环距离按 WKB 积分 L = 2·k_r·∫_{z_t}^{H} dz/kz（与 NM 的 L=2k·L_I
          // 同口径）。上转折点 z_t 满足 c(z_t)=c(H)/cosθb（取最深解；海面声速
          // 不超过该阈值则无转折、循环到海面）—— 温跃层内小角度分量的循环
          // 距离比 2H/tanθb 短 ~1/3，折算衰减率相应提高。
          const w0 = 2 * Math.PI * cfg.freq;
          const cgH = w0 / cWatH;                   // ω/c(H)
          const NT = U.clamp(Math.round(Hc / 10), 32, 128);
          const cP = new Float64Array(NT + 1), kkP = new Float64Array(NT + 1);   // 声速与波数采样（表面→海底）
          for (let q = 0; q <= NT; q++) { cP[q] = E.sspAt(Hc * q / NT, env); kkP[q] = w0 / cP[q]; }
          const Ltab = new Float64Array(ANGS.length);
          for (let a = 0; a < ANGS.length; a++) {
            const th = ANGS[a] * Math.PI / 180;
            const krA = cgH * Math.cos(th);
            const cT = cWatH / Math.cos(th);
            let zt = 0;
            if (cP[0] > cT) {                       // c(0)>cT：近海面倏逝 → 存在上转折点
              for (let q = NT - 1; q >= 0; q--) if (cP[q] >= cT) {   // 最深满足者：z_t∈(z_q,z_{q+1})
                const fr = U.clamp((cP[q] - cT) / Math.max(cP[q] - cP[q + 1], 1e-9), 0, 1);
                zt = Hc * (q + fr) / NT; break;
              }
            }
            const kzOf = q => { const kk = kkP[q]; return Math.sqrt(Math.max(kk * kk - krA * krA, 0)); };
            const q0 = Math.min(NT, Math.ceil(zt * NT / Hc));
            let mKz = 0, nK = 0;
            for (let q = q0; q <= NT; q++) { const kv = kzOf(q); if (kv > 0) { mKz += kv; nK++; } }
            const kzFloor = Math.max(0.15 * (nK ? mKz / nK : 0), 1e-4);   // 转折点积分保护（同 NM）
            let LI = 0;
            for (let q = q0; q < NT; q++) LI += (Hc / NT) / Math.max(0.5 * (kzOf(q) + kzOf(q + 1)), kzFloor);
            Ltab[a] = Math.max(2 * krA * LI, 50);
          }
          tmpR.set(uR); tmpI.set(uI);
          U.fft(tmpR, tmpI, false);
          let wEn = 0;
          for (let i = 0; i < Nf; i++) {
            const en = tmpR[i] * tmpR[i] + tmpI[i] * tmpI[i];
            wEn += en;
            const sNb0 = Math.abs(kz[i]) / cgH;
            const sNb = sNb0;
            if (sNb >= 1) continue;                 // 温跃层内转折、不触底：免罚
            const thB = Math.asin(sNb);
            // D(thB)、L(thB) 角度线性插值（两端外推钳制）
            let dLoss, Lcyc;
            if (thB <= ANGS[0] * Math.PI / 180) { dLoss = dTab[0]; Lcyc = Ltab[0]; }
            else if (thB >= ANGS[ANGS.length - 1] * Math.PI / 180) { dLoss = dTab[ANGS.length - 1]; Lcyc = Ltab[ANGS.length - 1]; }
            else {
              const deg = thB * 180 / Math.PI;
              let a = 0; while (deg > ANGS[a + 1]) a++;
              const fr = (deg - ANGS[a]) / (ANGS[a + 1] - ANGS[a]);
              dLoss = dTab[a] * (1 - fr) + dTab[a + 1] * fr;
              Lcyc = Ltab[a] * (1 - fr) + Ltab[a + 1] * fr;
            }
            const rate = Math.min(dLoss / Lcyc, 1);          // dB/m
            if (rate <= 0) continue;
            const f = Math.pow(10, -rate * drJ / 20);
            tmpR[i] *= f; tmpI[i] *= f;
            if (i > 0) { tmpR[Nf - i] *= f; tmpI[Nf - i] *= f; }   // 偶对称（|kz|）
          }
          U.fft(tmpR, tmpI, true);
          uR.set(tmpR); uI.set(tmpI);
        }
      }
      // V4.1：PE 解的是约化场 u（几何扩展 1/√r 已抽出），物理声压 p = u/√r
      // （旧版用 10log10(r/rRef) 修正项补回，V4.0 重写时误删 —— 现直接在场上除）
      const fR = 1 / Math.sqrt(Math.max(r, 1));   // V4.2：外提到 k 循环（只依赖 j）
      const rSafe = Math.max(r, 1);
      for (let k = 0; k < nZ; k++) {
        const zi = U.clamp(Math.round(depthGrid[k] / dz), 0, N - 1);
        const q = j * nZ + k;
        re[q] = uR[zi] * fR; im[q] = uI[zi] * fR;
        energy[q] = (uR[zi] * uR[zi] + uI[zi] * uI[zi]) / rSafe;
      }
      if (onStep && j % 20 === 0) onStep(j / nR);
    }
    // V4.1：非相干 = |u|² 沿模态拍长平滑（等效模态功率和）；相干保留干涉条纹
    if (!cfg.coherence) {
      const sm = smoothIncoherent(energy, nR, nZ, rGrid, cfg);
      for (let q = 0; q < energy.length; q++) energy[q] = sm[q];
    }
    // V4.1：绝对标定由 computeSlice 统一做（对齐射线管能量通量），此处只给相对场
    const tl = new Float32Array(nR * nZ);
    for (let j = 0; j < nR; j++) for (let k = 0; k < nZ; k++) {
      const q = j * nZ + k;
      const I = cfg.coherence ? (re[q] * re[q] + im[q] * im[q]) : energy[q];
      tl[q] = I > 1e-30 ? U.clamp(-10 * Math.log10(I), 0, 200) : 200;
    }
    // r=0 是数学奇点（启动场只反映分辨率），用最近可分辨距离填充
    for (let k = 0; k < nZ; k++) {
      if (nR > 1) {
        tl[k] = tl[nZ + k]; re[k] = re[nZ + k]; im[k] = im[nZ + k]; energy[k] = energy[nZ + k];
      }
    }
    return { tl, re, im, energy };
  }
  P.peSlice = peSlice;

  /* ======================================================================
   * 四、波数积分（FFP 快速场程序）
   *   深度格林函数满足 d²G/dz² + (ω²/c²(z) - k_r²) G = -δ(z-z_s)
   *   对每个水平波数 k_r 用复数三对角 Thomas 求解，
   *   再以 p(r) ∝ Σ G(k_r)·sqrt(k_r)·exp(i k_r r) 做 FFT 反变换得到全部距离。
   * ====================================================================*/
  // V5.3：旧「复数三对角 Thomas 求解 triSolveComplex」随谱积分 FFP 一并弃用删除
  // （新 FFP 为盒式模态精确谱分解，实对称三对角用 Sturm + 反幂法，见 ffpSlice）。

  function ffpSlice(cfg, bathyFn, typeFn, rGrid, depthGrid, onStep) {
    const env = cfg.env, nR = rGrid.length, nZ = depthGrid.length;
    const bkey = env.bottomType || 'sand';
    const bt = E.bottomTypes[bkey] || E.bottomTypes.sand;
    const H0 = Math.max(200, Math.min(cfg.zMax, bathyFn(0)));
    // V5.3：模态基底站位取全航迹最深水深（网格须覆盖整个深度输出范围；
    //   浅水段按当地水深截断使用同一基底，衰减随当地 H(r) 分段折算 —— 见 ④）
    let H = H0;
    for (let j = 1; j < nR; j++) H = Math.max(H, Math.min(cfg.zMax, bathyFn(rGrid[j])));
    const w = 2 * Math.PI * cfg.freq;
    // V5.3 整体重写：盒式模态精确谱分解 —— 替代「粗谱求解 + 三次插值细谱」的
    // 谱积分方案（该方案已证伪：被积谱峰宽 2δ_m 由全程吸收决定，1 kHz·310 km
    // 时仅 ~1.6e-5 rad/m，粗谱步长 dkS≈π/H/12 无法分辨，插值把峰削平 —— FFP
    // 曲线远距「近乎平线」的根因之一；旧版 Nk≤65536 时 IFFT 距离周期还回绕）。
    // 谱积分的围道积分（留数展开）本就是模态求和 —— 直接对本征方程精确分解：
    //   · 本征问题：离散 Helmholtz 内部三对角 T0 = tridiag(−1, 2−ω²dz²/c², −1)
    //     （海面压力释放 + 底质延伸层底 Dirichlet），T0ψ = −k²dz²·ψ
    //     → k_m = √(−λ_m)/dz；Sturm 计数二分求全部 λ<0 本征值，反幂法求本征向量；
    //   · 底损接四模型统一约定（与 NM/PE 同口径）：θ_m = arccos(k_m·c(H)/ω)，
    //     BLs(θ_m) 按 WKB 循环距离 L = 2k·∫_{z_t}^{H} dz/kz 折算
    //     α_m = BLs/L + 水体吸收；距离相关地形用分段当地水深（见 ④）；
    //   · 场 = Σ_m ψ_m(z)·ψ_m(z_s)·H0⁽¹⁾(k_m r)·10^(−α_m r/20)（点源波导解的
    //     标准模态展开；|H0| 用精确 hankel0Mag —— 旧谱积分把 H0 拆成
    //     e^{ikr}·√(2/πr) 携带的 √k 权重，与完整 H0 一起会重复计入 k 依赖，
    //     模态权重不再带额外 √k 因子）；相干保留模态相位，非相干 = |amp|² 求和；
    //   · 绝对量级由 computeSlice 通量标定统一。
    // 网格：水体 + 底质延伸（V4.1 起的流体海底保留于本征结构中）；kzMax 限
    // 0.5·kW（触底掠角 ≤~30° 的模态全覆盖；更陡模态 BLs/L 大、数十 km 内耗尽，
    // 近场贡献占比小 —— 已知近似，与 PE 启动场带限同精神）。
    const lamB = bt.c / Math.max(1, cfg.freq);
    const ext = U.clamp(4 * lamB, 80, 600);
    const Htot = H + ext;
    const cWatH = E.sspAt(Math.max(2, H), env);              // 底水声速
    let cWmin = Math.min(E.sspAt(0, env), cWatH);            // 水柱最小声速
    for (let q = 1; q < 8; q++) cWmin = Math.min(cWmin, E.sspAt(H * q / 8, env));
    const kW = w / cWmin;
    const kzMax = 0.5 * kW;
    const N = U.clamp(Math.ceil(kzMax * Htot / Math.PI) + 2, 200, 1400);
    const dz = Htot / (N - 1);
    const srcI = U.clamp(Math.round(cfg.srcDepth / dz), 1, N - 2);
    const n = N - 2;                                        // 内部未知量（Dirichlet 两端）
    const zIdx = depthGrid.map(z => U.clamp(Math.round(z / dz), 0, N - 1));
    const gridToIn = gi => gi <= 0 || gi >= N - 1 ? -1 : gi - 1;   // 网格→内部下标（边界=Dirichlet 0）
    // ---- ① 三对角对角（实对称；底质吸收不进对角 —— 由 α_m 的 BLs 约定承担）----
    const dg = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const z = (i + 1) * dz;
      const c = z <= H ? E.sspAt(z, env) : bt.c;            // 海底之下用底质声速
      dg[i] = 2 - (w * w) / (c * c) * dz * dz;
    }
    // ---- ② Sturm 计数 + 二分求全部 λ<0 本征值（升序 → k_m 降序）----
    //   offdiag 恒 −1 → Sturm 递推 q_i = (d_i−x) − 1/q_{i−1}，负 q 个数 = #(λ<x)。
    const sturm = x => {
      let q = dg[0] - x, cnt = q < 0 ? 1 : 0;
      for (let i = 1; i < n; i++) {
        q = (dg[i] - x) - 1 / (q !== 0 ? q : 1e-300);
        if (q < 0) cnt++;
      }
      return cnt;
    };
    let dMin = Infinity;
    for (let i = 0; i < n; i++) dMin = Math.min(dMin, dg[i]);
    const lo0 = dMin - 2;                                   // Gershgorin 下界（count=0）
    const M = sturm(-1e-9);                                 // 传播模态数（λ<0）
    const kM = new Float64Array(M), lam = new Float64Array(M);
    for (let m = 0; m < M; m++) {
      let lo = lo0, hi = -1e-9;                             // count(lo)=0 < m+1 ≤ count(hi)=M
      for (let it = 0; it < 60; it++) {
        const mid = 0.5 * (lo + hi);
        if (sturm(mid) < m + 1) lo = mid; else hi = mid;
      }
      lam[m] = 0.5 * (lo + hi);
      kM[m] = Math.sqrt(Math.max(0, -lam[m])) / dz;
    }
    if (onStep) onStep(0.12);
    // ---- ③ 反幂法求本征向量 → 只留 ψ(srcI) 与 ψ(depthGrid) 投影 ----
    //   (T0 − σI)y = x，σ = λ_m·(1+1e-8)（避开奇异）；与近邻已解模态 Gram-Schmidt。
    const psiSrc = new Float64Array(M);
    const psiZ = new Float64Array(M * nZ);
    const yv = new Float64Array(n), yv2 = new Float64Array(n);
    const mm = new Float64Array(n);
    const solveTri = (sigma, rIn, rOut) => {                // Thomas（a=c=−1）
      let m0 = dg[0] - sigma;
      if (Math.abs(m0) < 1e-300) m0 = 1e-300;
      mm[0] = m0; rOut[0] = rIn[0] / m0;
      for (let i = 1; i < n; i++) {
        let mi = dg[i] - sigma - 1 / mm[i - 1];
        if (Math.abs(mi) < 1e-300) mi = 1e-300;
        mm[i] = mi;
        rOut[i] = (rIn[i] + rOut[i - 1]) / mi;
      }
      for (let i = n - 2; i >= 0; i--) rOut[i] += rOut[i + 1] / mm[i];
    };
    const nbKeep = 4;                                       // 近邻本征向量环存（正交化用）
    const nbV = new Float64Array(nbKeep * n), nbL = new Float64Array(nbKeep);
    for (let m = 0; m < M; m++) {
      const sig = lam[m] * (1 + 1e-8) + 1e-300;
      for (let i = 0; i < n; i++) yv[i] = Math.sin(i * 2.39996323 + m * 0.7 + 0.123);  // 确定性伪随机初值
      solveTri(sig, yv, yv2); solveTri(sig, yv2, yv);
      for (let jj = 0; jj < nbKeep; jj++) {                 // 邻近简并正交化
        if (nbL[jj] === 0 || Math.abs(nbL[jj] - lam[m]) > 1e-7 * (1 + Math.abs(lam[m]))) continue;
        let dot = 0;
        for (let i = 0; i < n; i++) dot += yv[i] * nbV[jj * n + i];
        if (dot !== 0) for (let i = 0; i < n; i++) yv[i] -= dot * nbV[jj * n + i];
      }
      let nn2 = 0;
      for (let i = 0; i < n; i++) nn2 += yv[i] * yv[i];
      nn2 = Math.sqrt(nn2) || 1;
      for (let i = 0; i < n; i++) yv[i] /= nn2;
      psiSrc[m] = yv[srcI - 1];
      for (let kk = 0; kk < nZ; kk++) {
        const ii = gridToIn(zIdx[kk]);
        psiZ[m * nZ + kk] = ii >= 0 ? yv[ii] : 0;
      }
      const slot = m % nbKeep;
      nbV.set(yv, slot * n); nbL[slot] = lam[m];
      if (onStep && m % 64 === 0) onStep(0.12 + 0.7 * m / Math.max(1, M));
    }
    // ---- ④ 模态衰减（V5.3 分段局部水深）：模态基底固定，α_m(r) 随当地 H(r) ----
    //   坡折地形下全程用单一站位波导会系统性偏差（用源站位则陆架短循环高损
    //   一路罚到深海 → 长距离过高）。模态身份（k_m/ψ_m）取全航迹最深站位的
    //   本征解（浅水段是该基底的截断使用）；每输出步按当地水深折算
    //   BLs(θ_m)/L_m(r)：θ 与循环距离都随当地柱长变化；当地容不下的模态
    //   （截止）判死；柱内陷俘（非单调剖面的中声道）不触底只计水吸收。
    const aW = E.absorptionDBperKm(cfg.freq, env) / 1000;   // dB/m
    const NT = U.clamp(Math.round(H / 10), 32, 128);
    const cP = new Float64Array(NT + 1), kkP = new Float64Array(NT + 1);   // 水柱采样（表面→最深海底）
    for (let q = 0; q <= NT; q++) { cP[q] = E.sspAt(H * q / NT, env); kkP[q] = w / cP[q]; }
    const envB = Object.assign({}, env, { bottomDepth: H });
    // BLs 角度表（插值；底型沿距离不变 —— 与旧版一致的约定）
    const ANGS = [2, 4, 6, 9, 12, 16, 21, 28, 38, 50];
    const BLtab = ANGS.map(d => E.bottomReflection(d * Math.PI / 180, cfg.freq, envB, bkey).lossDB);
    const blAt = th => {                                    // 角度线性插值（两端钳制）
      const deg = th * 180 / Math.PI;
      if (deg <= ANGS[0]) return BLtab[0];
      if (deg >= ANGS[ANGS.length - 1]) return BLtab[ANGS.length - 1];
      let a = 0; while (deg > ANGS[a + 1]) a++;
      const fr = (deg - ANGS[a]) / (ANGS[a + 1] - ANGS[a]);
      return BLtab[a] * (1 - fr) + BLtab[a + 1] * fr;
    };
    // 每输出步的当地量：Hj / cgHj / 采样列号 qj / 当地柱内最小声速
    const Hj = new Float64Array(nR), cgHj = new Float64Array(nR);
    const qj = new Int32Array(nR), cLocMin = new Float64Array(nR);
    for (let j = 0; j < nR; j++) {
      Hj[j] = Math.max(20, Math.min(H, bathyFn(rGrid[j])));
      cgHj[j] = w / E.sspAt(Math.max(2, Hj[j]), env);
      qj[j] = U.clamp(Math.round(Hj[j] / H * NT), 1, NT);
      let cm = cP[0];
      for (let q = 1; q <= qj[j]; q++) cm = Math.min(cm, cP[q]);
      cLocMin[j] = cm;
    }
    // 每模态的 WKB 循环前缀积分 S_m[q]（q 采样列上的 ∫dz/kz，自上转折点起算）
    const Sm = new Float64Array(M * (NT + 1));
    for (let m = 0; m < M; m++) {
      const k = kM[m];
      const kzOf = q => { const kk = kkP[q]; return Math.sqrt(Math.max(kk * kk - k * k, 0)); };
      const cT = w / k;
      let zt = 0;
      if (cP[0] > cT) {
        for (let q = NT - 1; q >= 0; q--) if (cP[q] >= cT) {
          const fr = U.clamp((cP[q] - cT) / Math.max(cP[q] - cP[q + 1], 1e-9), 0, 1);
          zt = H * (q + fr) / NT; break;
        }
      }
      const q0 = Math.min(NT, Math.ceil(zt * NT / H));
      let mKz = 0, nK = 0;
      for (let q = q0; q <= NT; q++) { const kv = kzOf(q); if (kv > 0) { mKz += kv; nK++; } }
      const kzFloor = Math.max(0.15 * (nK ? mKz / nK : 0), 1e-4);   // 转折点积分保护（同 NM/PE）
      let S = 0;
      for (let q = q0; q < NT; q++) {
        S += (H / NT) / Math.max(0.5 * (kzOf(q) + kzOf(q + 1)), kzFloor);
        Sm[m * (NT + 1) + q + 1] = S;
      }
      if (onStep && m % 128 === 0) onStep(0.82 + 0.03 * m / Math.max(1, M));
    }
    // 当地衰减率 α_m(r_j)（dB/m）
    const alphaJ = (m, j) => {
      const k = kM[m];
      const cosT = k / cgHj[j];
      if (cosT <= 1) {                                      // 触底：BLs(θ)/L(当地)
        const L = Math.max(2 * k * Sm[m * (NT + 1) + qj[j]], 50);
        return blAt(Math.acos(U.clamp(cosT, 0, 1))) / L + aW;
      }
      return w / k <= cLocMin[j] ? aW : 1e3;                // 柱内陷俘 / 当地截止判死
    };
    if (onStep) onStep(0.85);
    // ---- ⑤ 场评估：Hankel 幅度表 M×nR 预表 + 逐点模态求和 ----
    const re = new Float64Array(nR * nZ), im = new Float64Array(nR * nZ);
    const energy = new Float64Array(nR * nZ);
    const rJ = new Float64Array(nR);
    for (let j = 0; j < nR; j++) rJ[j] = Math.max(rGrid[j], 1);
    const useCoh = !!cfg.coherence;
    const hA = new Float64Array(M * nR);                     // |H0(k_m r)|·10^(−α_m r/20)
    const hC = useCoh ? new Float64Array(M * nR) : null;     // ×cos(k_m r−π/4)
    const hS = useCoh ? new Float64Array(M * nR) : null;     // ×sin(k_m r−π/4)
    for (let m = 0; m < M; m++) {
      let att = 1;                                           // 累积衰减（分段当地 α_m(r)）
      for (let j = 0; j < nR; j++) {
        if (j > 0) att *= Math.pow(10, -alphaJ(m, j) * (rGrid[j] - rGrid[j - 1]) / 20);
        const amp = hankel0Mag(kM[m] * rJ[j]) * att;
        hA[m * nR + j] = amp;
        if (useCoh) {
          const ph = kM[m] * rJ[j] - Math.PI / 4;
          hC[m * nR + j] = amp * Math.cos(ph);
          hS[m * nR + j] = amp * Math.sin(ph);
        }
      }
      if (onStep && m % 128 === 0) onStep(0.85 + 0.14 * m / Math.max(1, M));
    }
    const B2 = new Float64Array(M * nZ);                     // (ψ(src)·ψ(z))² 非相干权重
    for (let m = 0; m < M; m++) for (let kk = 0; kk < nZ; kk++) {
      const b = psiSrc[m] * psiZ[m * nZ + kk];
      B2[m * nZ + kk] = b * b;
    }
    for (let j = 0; j < nR; j++) {
      if (useCoh) {
        for (let kk = 0; kk < nZ; kk++) {
          let sr = 0, si = 0;
          for (let m = 0; m < M; m++) {
            const a = psiSrc[m] * psiZ[m * nZ + kk];
            sr += a * hC[m * nR + j]; si += a * hS[m * nR + j];
          }
          const q = j * nZ + kk; re[q] = sr; im[q] = si;
          energy[q] = sr * sr + si * si;
        }
      } else {
        for (let kk = 0; kk < nZ; kk++) {
          let e = 0;
          for (let m = 0; m < M; m++) {
            const a = hA[m * nR + j];
            e += B2[m * nZ + kk] * a * a;
          }
          energy[j * nZ + kk] = e;
        }
      }
    }
    // V4.1：绝对标定由 computeSlice 统一做（对齐射线管能量通量），此处只给相对场
    const tl = new Float32Array(nR * nZ);
    for (let j = 0; j < nR; j++) for (let kk = 0; kk < nZ; kk++) {
      const q = j * nZ + kk;
      const I = useCoh ? (re[q] * re[q] + im[q] * im[q]) : energy[q];
      tl[q] = I > 1e-30 ? U.clamp(-10 * Math.log10(I), 0, 200) : 200;
    }
    // r=0 列用 j=1 填充（数学奇点，只反映分辨率）
    for (let kk = 0; kk < nZ; kk++) {
      if (nR > 1) {
        tl[kk] = tl[nZ + kk]; re[kk] = re[nZ + kk]; im[kk] = im[nZ + kk]; energy[kk] = energy[nZ + kk];
      }
    }
    return { tl, re, im, energy };
  }

  P.ffpSlice = ffpSlice;

  /* ======================================================================
   * 五、V4.1 统一绝对标定：射线管能量通量参考 + 最小二乘对齐
   * ====================================================================*/
  /**
   * 射线管能量通量参考：S_ref(j) = 场级射线能量场（fieldFromFan 的 energy）
   * 沿深度积分 —— 与射线模型显示的 TL 完全同一积分（含焦散正则化、
   * 反射损失、水体吸收），保证「模型对齐到的参考 = 射线模型本身」。
   */
  function rayFluxProfile(cfg, bathyFn, typeFn, rGrid, depthGrid) {
    const fan = buildRayFan(cfg, bathyFn, typeFn, rGrid, null);
    const res = fieldFromFan(cfg, fan, depthGrid);
    const nR = rGrid.length, nZ = depthGrid.length;
    const dz = nZ > 1 ? depthGrid[1] - depthGrid[0] : 1;
    const S = new Float64Array(nR);
    for (let j = 0; j < nR; j++) {
      let s = 0;
      for (let k = 0; k < nZ; k++) s += res.energy[j * nZ + k];
      S[j] = s * dz;
    }
    return S;
  }
  P.rayFluxProfile = rayFluxProfile;

  /**
   * V4.1：非相干平滑 —— PE/FFP 的复场 |p|² 含模态干涉条纹（条纹周期 = 模态拍长
   * 2π/Δk ≈ 2H）。TL 显示惯例的「非相干」= 模态功率和（KRAKEN 非相干），
   * 对波动场即沿距离做拍长量级的滑动平均（±1 深度单元），把干涉平均掉。
   * NM 已按模态功率和直接计算，无需平滑。
   */
  function smoothIncoherent(energy, nR, nZ, rGrid, cfg) {
    const H = Math.min(cfg.zMax, cfg.env.bottomDepth || cfg.zMax);
    const lam = 1500 / Math.max(1, cfg.freq);
    const dr = rGrid.length > 1 ? rGrid[1] - rGrid[0] : 100;
    const win = U.clamp(Math.max(4 * lam, 1.2 * H), 100, 6000);   // 平滑窗 ≈ 模态拍长
    const wr = Math.max(1, Math.round(win / dr / 2));
    const out = new Float64Array(energy.length);
    // V4.1：对 energy·r（≈|u|²，沿 r 统计平稳且有界）做箱式平均，再除回 r_j。
    // 直接平均 energy 会被近场 r→0 的 1/r 奇点污染（窗口跨界 → 假衰减 10+ dB）。
    // V4.2 性能：距离向滑窗改为前缀和（旧版逐点累加 O(nR·nZ·wr)，
    // 深水 wr≈50 时千万次加法/方位；前缀和把距离向求和降为 O(1) 查询）。
    // 深度向仍为 ±1 三点（窗口固定 3，无需前缀和）。
    const pref = new Float64Array((nR + 1) * nZ);   // pref[(j+1)*nZ+k] = Σ_{jj≤j} energy[jj][k]·r_jj
    for (let j = 0; j < nR; j++) {
      const rj = Math.max(rGrid[j], 1);
      for (let k = 0; k < nZ; k++) pref[(j + 1) * nZ + k] = pref[j * nZ + k] + energy[j * nZ + k] * rj;
    }
    for (let j = 0; j < nR; j++) {
      const rj = Math.max(rGrid[j], 1);
      const j0 = Math.max(0, j - wr), j1 = Math.min(nR - 1, j + wr);
      for (let k = 0; k < nZ; k++) {
        const k0 = Math.max(0, k - 1), k1 = Math.min(nZ - 1, k + 1);
        let s = 0;
        for (let kk = k0; kk <= k1; kk++)
          s += pref[(j1 + 1) * nZ + kk] - pref[j0 * nZ + kk];
        const n = (j1 - j0 + 1) * (k1 - k0 + 1);
        out[j * nZ + k] = s / n / rj;
      }
    }
    return out;
  }
  P.smoothIncoherent = smoothIncoherent;

  /**
   * 能量场模型 → 射线通量对齐（V4.1 改对数域几何平均）：
   *   log₂γ² = mean_j( log S_ref − log S_mod )（r ≥ 两个距离栅格、双方非零处）
   * 线性 LS 会被近场大值主导（远场偏差 10+ dB）；TL 显示在对数域，
   * 对数域拟合让曲线与射线锚「居中穿越」，近/远场偏差对称分布。
   * 之后 energy×γ、re/im×√γ，TL = −10log₁₀(energy×γ)（绝对量，与射线/信号级同参考）。
   */
  function calibrateFluxToRay(cfg, res, Sref, rGrid, depthGrid) {
    const nR = rGrid.length, nZ = depthGrid.length;
    const dz = nZ > 1 ? depthGrid[1] - depthGrid[0] : 1;
    let sum = 0, n = 0;
    for (let j = 2; j < nR; j++) {
      if (Sref[j] <= 1e-12) continue;
      let s = 0;
      for (let k = 0; k < nZ; k++) {
        const q = j * nZ + k;
        s += cfg.coherence ? (res.re[q] * res.re[q] + res.im[q] * res.im[q]) : res.energy[q];
      }
      s *= dz;
      if (s > 1e-30) { sum += Math.log(Sref[j] / s); n++; }
    }
    const g = n > 0 ? Math.exp(sum / n) : 1;
    const sq = Math.sqrt(g);
    const calib = cfg.calibDB || 0;
    for (let j = 0; j < nR; j++) for (let k = 0; k < nZ; k++) {
      const q = j * nZ + k;
      res.re[q] *= sq; res.im[q] *= sq; res.energy[q] *= g;
      const I = cfg.coherence ? (res.re[q] * res.re[q] + res.im[q] * res.im[q]) : res.energy[q];
      res.tl[q] = I > 1e-30 ? U.clamp(-10 * Math.log10(I) + calib, 0, 200) : 200;
    }
    // r=0 列跟随 j=1
    for (let k = 0; k < nZ; k++) {
      if (nR > 1) { res.tl[k] = res.tl[nZ + k]; res.re[k] = res.re[nZ + k]; res.im[k] = res.im[nZ + k]; res.energy[k] = res.energy[nZ + k]; }
    }
    res.fluxGain = g;
    return res;
  }
  P.calibrateFluxToRay = calibrateFluxToRay;

  /* ======================================================================
   * 六、统一调度：多方位 N×2D 全场计算
   * ====================================================================*/
  P.makeGrids = function (cfg) {
    const rGrid = U.linspace(0, cfg.maxRange, cfg.nRange);
    const depthGrid = U.linspace(0, cfg.zMax, cfg.nDepth);
    return { rGrid, depthGrid };
  };

  /**
   * 计算一个方位切面的 TL 场。bathyFn(r) 由 GEO 按真实海底给出。
   * V4.1：nm/pe/ffp 的场先算相对复场，再对齐到射线管能量通量（绝对标定），
   * 与射线模型同一「声源功率」参考 —— 四模型结果可直接对比。
   * 返回 {tl, fan(仅射线), meta}
   */
  P.computeSlice = function (cfg, bathyFn, typeFn, azIdx, totalAz, grids, report) {
    const { rGrid, depthGrid } = grids;
    const onStep = p => report && report(p, '方位 ' + (azIdx + 1) + '/' + totalAz);
    let res;
    switch (cfg.model) {
      case 'nm': case 'pe': case 'ffp': {
        const Sref = rayFluxProfile(cfg, bathyFn, typeFn, rGrid, depthGrid);
        if (cfg.model === 'nm') res = normalModeSlice(cfg, bathyFn, typeFn, rGrid, depthGrid, onStep);
        else if (cfg.model === 'pe') res = peSlice(cfg, bathyFn, typeFn, rGrid, depthGrid, onStep);
        else res = ffpSlice(cfg, bathyFn, typeFn, rGrid, depthGrid, onStep);
        calibrateFluxToRay(cfg, res, Sref, rGrid, depthGrid);
        break;
      }
      default: {
        const fan = buildRayFan(cfg, bathyFn, typeFn, rGrid, onStep);
        res = fieldFromFan(cfg, fan, depthGrid);
        res.fan = fan;
      }
    }
    return res;
  };

  /**
   * 全场计算（供 UI 调用，主线程或 Worker 内均可）。
   * cfg.buildBathy(az) 返回 function(r)->depth；cfg.buildType(az) 返回 function(r)->key
   * 返回 { ranges, depths, azimuths, tl[az] (Float32Array), meta, fans }
   */
  P.computeField = function (cfg, onProgress, shouldStop) {
    const grids = P.makeGrids(cfg);
    const nAz = Math.max(1, cfg.nAzimuth || 1);
    const azimuths = U.linspace(0, 2 * Math.PI * (1 - 1 / nAz), nAz);
    const tl = [], fans = [];
    const t0 = Date.now();
    for (let a = 0; a < nAz; a++) {
      if (shouldStop && shouldStop()) return { cancelled: true };
      const bathyFn = cfg.buildBathy ? cfg.buildBathy(azimuths[a]) : (() => cfg.env.bottomDepth || 1000);
      const typeFn = cfg.buildType ? cfg.buildType(azimuths[a]) : (() => cfg.env.bottomType || 'sand');
      const s = P.computeSlice(cfg, bathyFn, typeFn, a, nAz, grids,
        (p, txt) => onProgress && onProgress((a + p) / nAz, txt + ' · ' + (P.models[cfg.model] || {}).short));
      tl.push(s.tl);
      fans.push(s.fan || null);
      if (onProgress) onProgress((a + 1) / nAz, '方位 ' + (a + 1) + '/' + nAz + ' 完成');
    }
    return {
      model: cfg.model, freq: cfg.freq, srcDepth: cfg.srcDepth,
      ranges: Array.from(grids.rGrid), depths: Array.from(grids.depthGrid),
      azimuths: Array.from(azimuths), tl, fans,
      coherence: cfg.coherence, spreading: cfg.spreading,
      meta: { elapsedMS: Date.now() - t0, nAz, nR: cfg.nRange, nZ: cfg.nDepth, resolution: cfg.resolution }
    };
  };

  /* V6.3：删除 P.tlAt —— 早期「最近邻取 TL」接口，现统一走 Sonar.tlFromField
   * （方位能量域插值 + 距离/深度双线性 + 域外不外推），全仓已无调用。 */

  OAS.Prop = P;
})(window.OAS);
