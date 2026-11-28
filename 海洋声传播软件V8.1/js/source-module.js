/* ============================================================================
 * source-module.js —— 声源模块（发射端，信号级声源）
 *
 * 所有波形均为按声源参数实时合成的时域信号，传播后由信道冲激响应卷积得到接收波形；
 * 频谱/线谱不是预设模板贴图，而是真实合成信号经 FFT 后的结果。
 * 声源级 SL 单位：dB re 1 μPa·m（国内水声行业通用）。
 * 库内 SL / 线谱为典型工程参考值（可编辑），非某型装备实测数据。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  const S = {};

  /* -------------------------------------------------------------- 声源库 */
  /* sl: 典型声源级 dB re 1 μPa·m；type: noise 连续噪声 / pulse 脉冲主动声源 */
  S.library = {
    cruise:      { cat: '水面平台类', name: '民用游轮',       sl: 178, type: 'noise', f0: 120,  bw: 400,  lines: [7, 14, 28, 56],   dir: 'omni',   note: '低速大吨位，低频机械线谱为主' },
    cargo:       { cat: '水面平台类', name: '货轮',           sl: 180, type: 'noise', f0: 150,  bw: 500,  lines: [8, 16, 32, 64, 96], dir: 'omni', note: '螺旋桨空化宽带 + 轴频线谱' },
    research:    { cat: '水面平台类', name: '科考船',         sl: 168, type: 'noise', f0: 200,  bw: 600,  lines: [10, 20, 40],       dir: 'omni',   note: '低噪声设计，中等声源级' },
    destroyer:   { cat: '水面平台类', name: '驱逐舰',         sl: 192, type: 'noise', f0: 180,  bw: 800,  lines: [12, 24, 48, 96],   dir: 'cylinder', note: '高航速宽带噪声强' },
    carrier:     { cat: '水面平台类', name: '航母',           sl: 198, type: 'noise', f0: 120,  bw: 700,  lines: [6, 12, 24, 48],    dir: 'cylinder', note: '大功率机械噪声' },
    diesel_sub:  { cat: '水下平台类', name: '常规潜艇',       sl: 145, type: 'noise', f0: 250,  bw: 900,  lines: [5, 10, 20, 50, 100, 200], dir: 'omni', note: '重点仿真对象：低声源级 + 强线谱' },
    nuclear_sub: { cat: '水下平台类', name: '核潜艇',         sl: 155, type: 'noise', f0: 200,  bw: 1000, lines: [8, 16, 32, 64, 128], dir: 'omni', note: '反应堆/齿轮箱线谱' },
    auv:         { cat: '水下平台类', name: 'AUV',            sl: 132, type: 'noise', f0: 400,  bw: 1200, lines: [25, 50, 100],      dir: 'omni',   note: '小型低噪声平台' },
    rov:         { cat: '水下平台类', name: 'ROV',            sl: 138, type: 'noise', f0: 350,  bw: 1000, lines: [30, 60],           dir: 'omni',   note: '推进器噪声' },
    mooring:     { cat: '水下平台类', name: '潜标',           sl: 120, type: 'noise', f0: 300,  bw: 500,  lines: [],                 dir: 'omni',   note: '低噪声固定平台' },
    sonar_cw:    { cat: '人工声呐声源', name: '主动声呐 CW 脉冲', sl: 215, type: 'pulse', wave: 'CW',   f0: 3500, bw: 0,    pw: 0.10, pri: 4.0, dir: 'sector', note: '等幅脉冲，测距基准' },
    sonar_lfm:   { cat: '人工声呐声源', name: '主动声呐 LFM',     sl: 218, type: 'pulse', wave: 'LFM',  f0: 3000, bw: 800,  pw: 0.20, pri: 5.0, dir: 'sector', note: '线性调频，脉冲压缩增益高' },
    sonar_hfm:   { cat: '人工声呐声源', name: '主动声呐 HFM',     sl: 216, type: 'pulse', wave: 'HFM',  f0: 2500, bw: 900,  pw: 0.20, pri: 5.0, dir: 'sector', note: '双曲调频，多普勒容限好' },
    sonar_bpsk:  { cat: '人工声呐声源', name: '伪随机编码 BPSK',   sl: 212, type: 'pulse', wave: 'BPSK', f0: 2000, bw: 500,  pw: 0.30, pri: 6.0, dir: 'sector', note: 'm 序列相位编码' },
    explosive:   { cat: '人工声呐声源', name: '爆炸声源',         sl: 250, type: 'pulse', wave: 'EXP',  f0: 200,  bw: 2000, pw: 0.08, pri: 0,   dir: 'omni',   note: '宽带瞬态，冲击+气泡脉动' },
    transducer:  { cat: '人工声呐声源', name: '换能器基元',       sl: 200, type: 'pulse', wave: 'CW',   f0: 8000, bw: 0,    pw: 0.02, pri: 1.0, dir: 'sector', note: '高频单基元' },
    whale:       { cat: '生物声源',   name: '鲸类鸣叫',         sl: 175, type: 'pulse', wave: 'LFM',  f0: 60,   bw: 40,   pw: 1.5,  pri: 20,  dir: 'omni',   note: '低频调频鸣叫' },
    dolphin:     { cat: '生物声源',   name: '海豚哨声/click',   sl: 165, type: 'pulse', wave: 'HFM',  f0: 20000,bw: 15000,pw: 0.005,pri: 0.1, dir: 'sector', note: '高频宽带 click' },
    fish:        { cat: '生物声源',   name: '鱼群噪声',         sl: 130, type: 'noise', f0: 500,  bw: 1500, lines: [],                 dir: 'omni',   note: '群体宽带生物噪声' },
    /* V6.0：自定义声源（声源库下拉最后一项，全部参数自由编辑） */
    custom:      { cat: '自定义',     name: '自定义声源',       sl: 150, type: 'noise', f0: 500,  bw: 2000, lines: [],                 dir: 'omni',   note: '全部参数自由编辑的空白声源' }
  };
  /* V6.3：删除 S.categories —— 唯一的用途是 V6.2 已删除的 CSV 导入导出；
   * 下拉排序用 ui-panels.js 的 S.addOrder，分类标签直接取 library[key].cat。 */

  /* ------------------------------------------------------- 声源对象构造 */
  S.create = function (libKey, opts) {
    const L = S.library[libKey] || S.library.diesel_sub;
    const s = Object.assign({}, {
      id: 'src_' + Math.random().toString(36).slice(2, 9),
      libKey, name: L.name, cat: L.cat, type: L.type,
      /* V6.2：autoName —— 名称由系统按「同类型自动编号」生成（潜艇1 / 潜艇2）；
       * 显式指定名字（算例自定义名称）时置 false，重编号不会覆盖。 */
      autoName: !(opts && opts.name),
      lon: 114, lat: 15, depth: 50,
      sl: L.sl, freq: L.f0, bandwidth: L.bw, pulseWidth: L.pw || 0.1, pri: L.pri || 0,
      wave: L.wave || 'CW', lines: (L.lines || []).slice(), lineLevel: -12,
      directivity: L.dir, sectorDeg: 60, dirTiltDeg: 0,
      enabled: true,
      heading: 0,                        // V6.3：仅三维模型艏向显示（运动/航速已删——仿真不含多普勒与时变几何）
      note: L.note
    }, opts || {});
    return s;
  };

  /* --------------------------------------------- V6.2：同类型自动编号
   * 需求：选择同类型声源后，在其名字后自动编号（两个常规潜艇 → 潜艇1、潜艇2）。
   * 规则：
   *   ① 基础名 = 声源库名称（潜艇 / 驱逐舰 …），与位置、参数无关；
   *   ② 同基础名的数量 ≥ 2 时才编号，单个时保持原名（避免「驱逐舰1」这种孤零零的编号）；
   *   ③ autoName === false 的自定义名称不参与编号、也不被改名；
   *   ④ 增删后统一重排，序号始终连续（1..n），与列表顺序一致。
   */
  S.baseName = function (s) {
    const L = S.library[s && s.libKey];
    if (L) return L.name;
    return String((s && s.name) || '声源').replace(/\d+$/, '');
  };
  S.renumber = function (list) {
    const arr = list || [];
    const cnt = {};
    for (const s of arr) if (s && s.autoName !== false) {
      const b = S.baseName(s); cnt[b] = (cnt[b] || 0) + 1;
    }
    const k = {};
    for (const s of arr) {
      if (!s || s.autoName === false) continue;
      const b = S.baseName(s);
      if (cnt[b] > 1) { k[b] = (k[b] || 0) + 1; s.name = b + k[b]; }
      else s.name = b;
    }
    return arr;
  };
  /* ---------------------------------------------------------- 指向性图 */
  /* ------------------------------------------------------- 波形合成 */
  /** 伪随机 m 序列（BPSK 码） */
  function mseq(n, seed) {
    const rng = U.makeRNG(seed || 7);
    const a = [];
    for (let i = 0; i < n; i++) a.push(rng() > 0.5 ? 1 : -1);
    return a;
  }
  /** 生成单脉冲基带波形（实信号，幅度归一化到 ~1） */
  S.pulseWave = function (src, fs, T) {
    const N = Math.max(16, Math.round(T * fs)), out = new Float64Array(N);
    const f0 = src.freq, B = Math.max(0, src.bandwidth), pw = Math.max(1 / fs, src.pulseWidth || 0.05);
    const nP = Math.min(N, Math.round(pw * fs));
    const codes = mseq(Math.max(8, Math.round(B * pw / 2)), 13);
    for (let n = 0; n < nP; n++) {
      const t = n / fs;
      const env = 0.5 - 0.5 * Math.cos(2 * Math.PI * n / Math.max(1, nP - 1)); // Hann 包络
      let v = 0;
      switch (src.wave) {
        case 'CW': v = Math.sin(2 * Math.PI * f0 * t); break;
        case 'LFM': {
          const mu = B / pw;
          v = Math.sin(2 * Math.PI * (f0 - B / 2) * t + Math.PI * mu * t * t); break;
        }
        case 'HFM': {
          // 双曲调频：瞬时频率 f(t)=f0/(1 - k t)，k=B/(f0·pw)
          const k = U.clamp(B / Math.max(1, f0) / pw, -0.9 / pw, 0.9 / pw);
          const ph = k !== 0 ? (-2 * Math.PI * f0 / k) * Math.log(1 - k * t) : 2 * Math.PI * f0 * t;
          v = Math.sin(ph); break;
        }
        case 'BPSK': {
          const ci = Math.floor(n / Math.max(1, Math.floor(nP / codes.length))) % codes.length;
          v = codes[ci] * Math.sin(2 * Math.PI * f0 * t); break;
        }
        case 'EXP': {
          const tau = pw / 4;
          v = Math.exp(-t / tau) * Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.exp(-t / (tau * 2)) * Math.sin(2 * Math.PI * 0.35 * f0 * t);
          break;
        }
        default: v = Math.sin(2 * Math.PI * f0 * t);
      }
      out[n] = env * v;
    }
    // 归一化
    let mx = 0; for (let i = 0; i < N; i++) mx = Math.max(mx, Math.abs(out[i]));
    if (mx > 0) for (let i = 0; i < N; i++) out[i] /= mx;
    return out;
  };

  /** 连续辐射噪声：宽带空化噪声 + 离散线谱（潜艇重点特征）
   * V5.8：连续谱改为「以 f0 为中心、带宽 bw 的带通成型」——
   * 旧版为一阶低通（截止 bw/2），中心频率 f0 完全不参与波形，
   * 属于「参数改了而结果不变」的断链（参数关联审计 B 项发现）。
   * 成型在频域做：白噪声 → FFT → 带通掩模（通带 [f0-bw/2, f0+bw/2]，
   * 过渡沿 10% 带宽余弦滚降，低频端截到 0）→ IFFT，再叠加线谱。
   */
  S.noiseWave = function (src, fs, T) {
    /* V6.0：绑定噪声谱的声源（src.spec）走谱成形路径 —— 谱形真实进入波形；
     * 未绑定谱的声源维持 V5.8 带通成型行为（回归兼容）。 */
    if (src.spec && src.spec.knots && src.spec.knots.length >= 2) return S.specNoiseWave(src, fs, T);
    const N = Math.max(64, Math.round(T * fs)), out = new Float64Array(N);
    const rng = U.makeRNG((src.id || 'x').split('').reduce((a, c) => a + c.charCodeAt(0), 0) || 11 + Math.floor(src.freq));
    const nfft = U.nextPow2(N);
    const f0 = Math.max(0, src.freq || 0), bw = Math.max(1, src.bandwidth || 1);
    const fLo = Math.max(0, f0 - bw / 2), fHi = Math.min(fs / 2 * 0.98, f0 + bw / 2);
    const roll = Math.max(1, (fHi - fLo) * 0.1);   // 过渡带 10% 带宽
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    for (let n = 0; n < N; n++) re[n] = U.gauss(rng);
    U.fft(re, im, false);
    for (let k = 0; k <= nfft / 2; k++) {
      const f = k * fs / nfft;
      // 带通响应（dB 级幅度即可，最后整体 RMS 归一）
      let g = 1;
      if (f < fLo - roll || f > fHi + roll) g = 0.01;             // 阻带残留 -40dB
      else if (f < fLo) g = 0.01 + 0.99 * 0.5 * (1 - Math.cos(Math.PI * (f - (fLo - roll)) / roll));
      else if (f > fHi) g = 0.01 + 0.99 * 0.5 * (1 + Math.cos(Math.PI * (f - fHi) / roll));
      if (k === 0) g = Math.min(g, 0.01);                          // 去直流
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < nfft / 2) { re[nfft - k] *= g; im[nfft - k] *= g; }
    }
    U.fft(re, im, true);
    for (let n = 0; n < N; n++) out[n] = re[n];
    // 线谱：轴频/叶频/机械谐波（绝对频率，叠加在带通连续谱上）
    const lines = src.lines || [];
    const lineAmp = Math.pow(10, (src.lineLevel === undefined ? -12 : src.lineLevel) / 20);
    for (const f of lines) {
      if (f >= fs / 2) continue;
      const ph = rng() * 2 * Math.PI;
      for (let n = 0; n < N; n++) out[n] += lineAmp * 2.0 * Math.sin(2 * Math.PI * f * n / fs + ph);
    }
    let rms = 0; for (let i = 0; i < N; i++) rms += out[i] * out[i];
    rms = Math.sqrt(rms / N) || 1;
    for (let i = 0; i < N; i++) out[i] /= rms;
    return out;
  };

  /** 生成完整发射时间序列（含脉冲重复周期 PRI） */
  S.generateWaveform = function (src, fs, T) {
    T = T || 2.0;
    const N = Math.max(256, Math.round(T * fs));
    const out = new Float64Array(N);
    if (src.type === 'pulse') {
      const pw = Math.max(1 / fs, src.pulseWidth || 0.05);
      const pri = src.pri > 0 ? src.pri : T + 1;
      const pulse = S.pulseWave(src, fs, Math.min(T, pw * 1.2 + 2 / src.freq));
      const pN = Math.min(pulse.length, N);
      for (let rep = 0; ; rep++) {
        const off = Math.round(rep * pri * fs);
        if (off >= N) break;
        for (let i = 0; i < pN && off + i < N; i++) out[off + i] += pulse[i];
      }
    } else {
      const w = S.noiseWave(src, fs, T);
      out.set(w.subarray(0, N));
    }
    let mx = 0; for (let i = 0; i < N; i++) mx = Math.max(mx, Math.abs(out[i]));
    if (mx > 0 && src.type === 'pulse') for (let i = 0; i < N; i++) out[i] /= mx;
    return out;
  };

  /** 声源级 -> 1 m 处参考声压(Pa)。SL 定义 dB re 1 μPa·m */
  S.slToPa = function (slDB) { return 1e-6 * Math.pow(10, slDB / 20); };

  /* --------------------------------------------------- 发射指向性（V5.8） */
  /**
   * 发射指向性增益 D(az)（dB）。az 为**传播方位角**（rad，从声源指向观察点，
   * 与全场 / 地形 / 切面统一的约定：0 = 正北，顺时针为正）。
   * V5.8 之前 directivity / sectorDeg / dirTiltDeg 只存不算——「参数改了
   * 结果不变」断链之一。现按如下物理模型给出各向异性：
   *   omni     —— 全向 0 dB；
   *   cylinder —— 圆柱（轴竖直）指向性：水平面内全向 0 dB（竖直指向性
   *               在 N×2D 场中不显式表示，主瓣轴与水平面重合）；
   *   sector   —— 扇形：主瓣方位 = dirTiltDeg（deg，自正北顺时针），
   *               -3dB 扇宽 = sectorDeg，扇外平滑过渡到旁瓣级 -25 dB；
   *   custom   —— 暂按扇形处理（自定义指向性表导入后可扩展）。
   * 该增益计入：SPL 显示（SL + D(az) − TL）、信号级信道幅度（射线模型乘在到达幅度上，
   * 混合信道以 gainDB 计入锚定目标）、探测评估（多方位合成用主瓣 SL）。
   *
   * V6.5：扇外由「-25 dB 阶跃」改为**平滑滚降**（一个半扇宽的余弦过渡带）。
   * 旧版在扇缘外侧一步跳 22 dB（-3 → -25）：两个设置完全相同、位置只差几十米的声源，
   * 只要「声源→接收」方位分别落在扇内/扇外，接收波形幅度就相差 20 dB 以上，
   * 且随声源位置轻微改动在 0 / -25 dB 之间跳变 —— 用户报告的「完全不符合物理规律」
   * 正是这种不连续。真实换能器的指向性图是连续的（主瓣 -3 dB → 第一旁瓣 ~-13 dB →
   * 远旁瓣 -20 dB 以下），不存在阶跃。
   */
  S.directivityDB = function (src, azRad) {
    if (!src) return 0;
    const d = src.directivity || 'omni';
    if (d === 'omni' || d === 'cylinder') return 0;
    const sector = Math.max(5, src.sectorDeg === undefined ? 60 : src.sectorDeg);
    const tilt = (src.dirTiltDeg || 0) * Math.PI / 180;
    let dAz = azRad - tilt;
    while (dAz > Math.PI) dAz -= 2 * Math.PI;
    while (dAz < -Math.PI) dAz += 2 * Math.PI;
    const half = sector / 2 * Math.PI / 180;
    const ad = Math.abs(dAz);
    if (ad <= half) {
      // 主瓣内：余弦滚降，主瓣中心 0 dB、扇缘 -3 dB
      const x = ad / Math.max(1e-9, half);
      return -3 * (1 - Math.cos(Math.PI * x / 2));
    }
    // 过渡带：扇缘外再一个半扇宽内，从 -3 dB 平滑降到旁瓣 -25 dB（无阶跃）
    const s = U.clamp((ad - half) / Math.max(1e-9, half), 0, 1);
    return -3 - 22 * (0.5 - 0.5 * Math.cos(Math.PI * s));
  };


  /* ====================================================================
   * V6.0：噪声谱模型（连续谱 + 线谱，谱编辑器的数据与计算内核）
   *
   * 数据结构（挂在声源对象 src.spec 上）：
   *   spec = {
   *     knots: [[f, dB], ...]        连续谱节点：f Hz、谱级 dB re 1μPa²/Hz，
   *                                 在 log f 上分段线性；
   *     lines: [{f, lvl, label, on}] 线谱：频率 Hz、单音声级 dB re 1μPa、
   *                                 标签（螺旋桨轴频/叶频谐波…）、开关
   *   }
   * 总声源级由谱积分导出：
   *   SL = 10·log10( ∫10^(PSD(f)/10) df + Σ 10^(L_line/10) )  dB re 1μPa·m
   * 绑定谱后 src.sl 只读（UI 锁定），修改一律经「噪声谱编辑器」。
   * 发射波形（noiseWave）按此谱 FFT 域成形 —— 谱形真实进入信号链。
   * ==================================================================== */
  S.SPEC_FMIN = 5, S.SPEC_FMAX = 10000;   // 编辑器频域（Hz，log 刻度）

  /** 各声源类别的典型连续谱形状（相对 dB，仅形状，整体归一到声源级）。
   * 物理依据：潜艇 / 舰船辐射噪声连续谱在低频段（几十~几百 Hz）最强，
   * 高频按约 -5~-7 dB/倍频程滚落（螺旋桨空化 + 机械宽带的经典谱形）。 */
  S.specShapes = {
    sub:   [[10, 52], [30, 58], [80, 60], [150, 55], [400, 47], [1000, 39], [3000, 29], [10000, 16]],
    ship:  [[10, 45], [50, 60], [150, 64], [400, 59], [1000, 49], [3000, 37], [10000, 22]],
    small: [[10, 38], [100, 50], [500, 55], [1500, 48], [5000, 36], [10000, 25]]
  };
  S.specShapeKey = function (src) {
    const k = src.libKey || '';
    if (k === 'diesel_sub' || k === 'nuclear_sub' || k === 'custom') return 'sub';
    if (k === 'cruise' || k === 'cargo' || k === 'research' || k === 'destroyer' || k === 'carrier') return 'ship';
    return 'small';
  };

  /** 连续谱 PSD（dB）在 log f 上分段线性插值；越界取端点值 */
  S.specPSD = function (knots, f) {
    if (!knots || !knots.length) return 0;
    if (f <= knots[0][0]) return knots[0][1];
    const last = knots[knots.length - 1];
    if (f >= last[0]) return last[1];
    const lf = Math.log(f);
    for (let i = 1; i < knots.length; i++) {
      if (f <= knots[i][0]) {
        const t = (lf - Math.log(knots[i - 1][0])) / Math.log(knots[i][0] / knots[i - 1][0]);
        return knots[i - 1][1] + t * (knots[i][1] - knots[i - 1][1]);
      }
    }
    return last[1];
  };

  /** 连续谱功率积分（μPa²）：log 网格密采样 + 线性 f 梯形。
   * f1/f2 缺省 = 节点频率范围。 */
  S.specContPower = function (knots, f1, f2) {
    if (!knots || knots.length < 2) return 0;
    const lo = Math.max(S.SPEC_FMIN, f1 === undefined ? knots[0][0] : f1);
    const hi = Math.min(f2 === undefined ? knots[knots.length - 1][0] : f2, knots[knots.length - 1][0]);
    if (hi <= lo) return 0;
    const n = 600, llo = Math.log(lo), lhi = Math.log(hi);
    let p = 0, pf = 0;
    for (let i = 0; i <= n; i++) {
      const f = Math.exp(llo + (lhi - llo) * i / n);
      const pw = Math.pow(10, S.specPSD(knots, f) / 10);
      if (i > 0) p += 0.5 * (pf + pw) * (f - fPrev);
      pf = pw; var fPrev = f;
    }
    return p;
  };

  /** 线谱总功率（μPa²，仅统计 on 的线） */
  S.specLinePower = function (spec, f1, f2) {
    let p = 0;
    for (const l of (spec && spec.lines) || []) {
      if (l.on === false) continue;
      if (f1 !== undefined && (l.f < f1 || l.f > f2)) continue;
      p += Math.pow(10, l.lvl / 10);
    }
    return p;
  };

  /** 总声源级（dB re 1μPa·m）：连续谱积分 + 线谱功率 */
  S.totalSL = function (spec) {
    if (!spec) return 0;
    return 10 * Math.log10(S.specContPower(spec.knots) + S.specLinePower(spec) + 1e-30);
  };

  /** 频段声级（dB）：[f1, f2] 内连续谱积分 + 落入频段的线谱 */
  S.bandLevel = function (spec, f1, f2) {
    if (!spec) return 0;
    const lo = Math.min(f1, f2), hi = Math.max(f1, f2);
    return 10 * Math.log10(S.specContPower(spec.knots, lo, hi) + S.specLinePower(spec, lo, hi) + 1e-30);
  };

  /** 由既有声源参数（sl / lines / lineLevel）生成默认谱 —— 打开编辑器且
   * 声源尚无谱时调用；谱形与声源级、线谱结构自洽（连续谱功率占比与
   * 旧版波形中线谱 / 连续谱功率比一致：每线 2·10^(rel/10)，连续谱 1）。 */
  S.defaultSpec = function (src) {
    const shapeKey = S.specShapeKey(src);
    const shape = S.specShapes[shapeKey].map(p => [p[0], p[1]]);
    const N = (src.lines || []).length;
    const rel = src.lineLevel === undefined ? -12 : src.lineLevel;
    const ratio = N ? Math.min(0.9, 2 * N * Math.pow(10, rel / 10)) : 0;
    const pTotal = Math.pow(10, (src.sl || 140) / 10);
    const P0 = S.specContPower(shape);
    const dScale = 10 * Math.log10(Math.max(1e-30, pTotal * (1 - ratio)) / Math.max(1e-30, P0));
    const knots = shape.map(p => [p[0], Math.round((p[1] + dScale) * 100) / 100]);
    const lvl = N ? 10 * Math.log10(pTotal * ratio / N) : 0;
    const lines = (src.lines || []).map(f => ({
      f: f, lvl: Math.round(lvl * 10) / 10,
      label: f < 30 ? '螺旋桨 / 低频机械' : '机械谐波', on: true
    }));
    return { knots: knots, lines: lines };
  };

  /** 谱绑定声源的发射波形：白噪声 → FFT → 按连续谱 PSD 成形 → 线谱叠加
   * （线谱 / 连续谱功率比与编辑器一致）→ 总功率归一（RMS=1，绝对声压由
   * SL 缩放，见 signal-module）。 */
  S.specNoiseWave = function (src, fs, T) {
    const spec = src.spec, N = Math.max(64, Math.round(T * fs)), out = new Float64Array(N);
    const rng = U.makeRNG((src.id || 'x').split('').reduce((a, c) => a + c.charCodeAt(0), 0) || 11);
    const nfft = U.nextPow2(N), fNyq = fs / 2 * 0.98;
    const pc = S.specContPower(spec.knots, S.SPEC_FMIN, Math.min(S.SPEC_FMAX, fNyq));
    let pl = 0; const act = [];
    for (const l of spec.lines || []) {
      if (l.on === false || !(l.f > 0) || l.f >= fNyq) continue;
      act.push(l); pl += Math.pow(10, l.lvl / 10);
    }
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    for (let n = 0; n < N; n++) re[n] = U.gauss(rng);
    U.fft(re, im, false);
    /* 带限到节点频率范围 [kLo, kHi]（与谱积分口径一致 —— 积分只在节点
     * 范围内进行，节点外 PSD 不定义；若按端点值无限延伸会使波形出现
     * 积分之外的能量，导致线谱/连续谱功率比失真）。边缘 5% 余弦滚降。 */
    const kLo = Math.max(S.SPEC_FMIN, spec.knots[0][0]);
    const kHi = spec.knots[spec.knots.length - 1][0];
    const roll = Math.max(1, (kHi - kLo) * 0.05);
    for (let k = 0; k <= nfft / 2; k++) {
      const f = k * fs / nfft;
      let g = Math.pow(10, S.specPSD(spec.knots, f) / 20);
      if (f < kLo) g *= Math.max(0.01, 0.5 * (1 + Math.cos(Math.PI * Math.min(1, (kLo - f) / roll))));
      else if (f > kHi) g *= Math.max(0.01, 0.5 * (1 + Math.cos(Math.PI * Math.min(1, (f - kHi) / roll))));
      if (k === 0) g = 0.01;                                     // 去直流
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < nfft / 2) { re[nfft - k] *= g; im[nfft - k] *= g; }
    }
    U.fft(re, im, true);
    // 连续谱实测功率 → 归一到目标 pc
    let rc2 = 0; for (let n = 0; n < N; n++) rc2 += re[n] * re[n];
    const rc = Math.sqrt(rc2 / N) || 1;
    const cScale = Math.sqrt(pc) / rc;
    for (let n = 0; n < N; n++) out[n] = re[n] * cScale;
    // 线谱：单音功率 10^(lvl/10) → 峰值幅度 sqrt(2·P)
    for (const l of act) {
      const amp = Math.sqrt(2 * Math.pow(10, l.lvl / 10));
      const ph = rng() * 2 * Math.PI;
      for (let n = 0; n < N; n++) out[n] += amp * Math.sin(2 * Math.PI * l.f * n / fs + ph);
    }
    // 总功率（连续 pc + 线谱 pl）归一
    const sc = 1 / Math.sqrt(Math.max(1e-30, pc + pl));
    for (let n = 0; n < N; n++) out[n] *= sc;
    return out;
  };
  /* 注：V6.2 删除「批量导入 CSV / 导出 CSV / 加载潜艇辐射噪声模板」三个按钮，
   *     对应的 S.exportCSV / S.importCSV 一并删除（声源参数由界面直接编辑，
   *     连续谱声源用「噪声谱编辑器」调节谱形，无需模板与 CSV 中转）。 */

  OAS.Source = S;
})(window.OAS);
