/* ============================================================================
 * signal-module.js —— 信号级仿真与后处理模块（本软件核心亮点）
 *
 * 接收波形 = 发射信号 与 信道冲激响应 的卷积（频域相乘后 IFFT）：
 *   H(f) = Σ_n A_n exp[-i 2πf τ_n + i Φ_n]     （射线模型：本征声线，精确保留相位/时延）
 *   X(f) = S(f) · H(f) ;  x(t) = IFFT{X(f)}
 *   p_recv(t) = p_1m · x(t),  p_1m = 1μPa·10^(SL/20)
 * 非射线模型以「多频场采样」构造 H(f)（同样保留复相位，非模板贴图）。
 * 所有频谱 / PSD / 1/3 oct / STFT / 到达结构均由此真实合成信号计算得到。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  const G = {};

  /* ------------------------------------------- 本征声线 -> 信道频率响应 */
  /**
   * 由到达结构构造 H(f)（长度为 nfft 的复数谱）。
   * 相干模式：H(f) = Σ A_n exp[-i 2πf τ_n + i Φ_n]（保留全部干涉）。
   * 非相干模式（V4.0 修复）：|H(f)| = sqrt(Σ A_n²)（功率叠加、无干涉起伏），
   *   相位取 0 —— 冲激响应即「功率和包络」，不再是被随机相位噪声化的假波形。
   *   （V3.2 的非相干分支先按复数求和再整体替换，结果等价于相干谱加噪声，已废弃。）
   */
  G.channelFromArrivals = function (arrivals, fs, nfft, coherence) {
    const hr = new Float64Array(nfft), hi = new Float64Array(nfft);
    if (coherence !== false) {
      for (const a of arrivals) {
        for (let k = 0; k < nfft; k++) {
          const f = k <= nfft / 2 ? k * fs / nfft : (k - nfft) * fs / nfft;
          const ph = -2 * Math.PI * f * a.tau + (a.phase || 0);
          hr[k] += a.amp * Math.cos(ph);
          hi[k] += a.amp * Math.sin(ph);
        }
      }
    } else {
      // V4.1：非相干 = 功率和包络，但保留 τ₁ 线性相位 —— 包络出现在首发到达时刻
      // （旧版零相位 → 脉冲出现在 t=0，与「t=τ₁ 才收到」的时序语义矛盾）
      let tau1 = Infinity;
      for (const a of arrivals) tau1 = Math.min(tau1, a.tau);
      if (!isFinite(tau1)) tau1 = 0;
      let e = 0;
      for (const a of arrivals) e += a.amp * a.amp;
      const ae = Math.sqrt(e);
      for (let k = 0; k < nfft; k++) {
        const f = k <= nfft / 2 ? k * fs / nfft : (k - nfft) * fs / nfft;
        hr[k] = ae * Math.cos(-2 * Math.PI * f * tau1);
        hi[k] = ae * Math.sin(-2 * Math.PI * f * tau1);
      }
    }
    return { re: hr, im: hi, nfft, fs };
  };


  /**
   * V4.1：混合信道（nm / pe / ffp 信号级输出）。
   *
   * 【为什么不能用多频复场直接做信道】复场相位 ≈ −k·r ~ 10⁵ rad，按 Δf≈80 Hz
   * 采样必然混叠（相位差 2π·Δf·τ 可达上千 rad），线性插值出的群时延随机
   * → 接收信号到达时间完全错误（V4.0 的核心 bug 之一）。
   *
   * 混合方案三要素：
   *  ① 时延/相位：本征声线几何到达结构（τ_n、Φ_n 精确保留 —— 与射线模型同一套物理）；
   *  ② 总功率：模型场级 TL 绝对标定（带内平均 |H|² = 10^(−TL/10)，接收级 = SL − TL）；
   *  ③ 谱形：模型多频幅度谱 |H_mod(f)|（只用幅度，归一到均值 1 —— 无相位混叠问题）。
   * H(f) = H_ray(f) · g · shape(f)，g² = 目标功率 / 带内平均(|H_ray|²·shape²)。
   */
  G.channelFromHybrid = function (cfg, bathyFn, typeFn, grids, R, zr, fs, nfft, opts, coherentOpt) {
    const P = OAS.Prop;
    /* V6.5：参数表改为 opts 对象（旧版是 (…, onProgress, coherentOpt) 两个散参数）。
     * 两种调用形式都支持：opts 为对象时取 {onProgress, coherent, arrivals}；
     * 为函数 / null 时按旧版语义解释 —— 冒烟与历史脚本无需改写。 */
    const o = (opts && typeof opts === 'object')
      ? opts
      : { onProgress: (typeof opts === 'function' ? opts : null), coherent: coherentOpt };
    const onProgress = o.onProgress || null;
    const hr = new Float64Array(nfft), hi = new Float64Array(nfft);
    // ① 本征声线到达结构（V6.5：优先用调用方已算好的 arrivals —— 同一套网格/同一深度，
    //    避免内部再追一遍声线扇：既省一半时间，也与界面上的到达结构严格一致）
    let arrivals = o.arrivals || null;
    if (!arrivals || !arrivals.length) {
      const fan = P.buildRayFan(cfg, bathyFn, typeFn, grids.rGrid);
      arrivals = P.eigenrays(cfg, fan, R, zr);
    }
    if (!arrivals.length) {
      /* V6.5：射线几何找不到路径（影区边缘 / 深度恰好落在声线可达边界上）时，
       * 旧版直接返回**全零信道** —— 波形是一条直线，而 nm/pe/ffp 的场在该点
       * 明明有有限 TL（波动解没有真正的影区）。这里补一条"虚抵达"：
       * 时延取几何值 R/c̄，幅度 1，绝对功率交给下面的模型 TL 标定。
       * 结果：波形存在、到达时刻正确、接收级 = SL − TL，不再凭空消失。 */
      const ssp = (cfg.env && cfg.env.ssp) || [];
      let cM = 1500;
      if (ssp.length) { let acc = 0; for (const p of ssp) acc += p.c; cM = acc / ssp.length; }
      arrivals = [{ tau: R / Math.max(1400, cM * 0.97), amp: 1, phase: 0, kind: 0, nB: 0, nS: 0,
        label: '虚抵达（射线几何无解，按模型 TL 定标）', synthetic: true, grazingDeg: 0 }];
    }
    /* ② 局部平均强度锚点（V6.5 关键修正）。
     * 旧版取「最近网格单元」的 TL：距离向网格步长 dr = maxRange/(nRange-1)
     * （中精度 60 km/200 ≈ 300 m），而 TL 的干涉条纹在米~几十米量级 —— 单格取值等于
     * 对条纹"抽签"，误差 ±10 dB（实测最大 11~15 dB）。两个同型声源只要距离差一格，
     * 接收幅度就会差 8~10 dB，完全没有物理依据（用户报告的"不符合物理规律"）。
     * 现在对邻域能量做三角加权平均，得到稳定的**局部平均强度**再取 -10log10：
     *   · 与场显示口径一致（场级 TL 本身就是平均强度意义下的量）；
     *   · 距离/深度微变时锚点连续，两个近邻声源的接收级自然一致；
     *   · 干涉细节仍由本征声线的相位求和给出（不被抹平）。 */
    function meanEnergy(s, cfg2, R2, z2) {
      const nR2 = cfg2.nRange, nZ2 = cfg2.nDepth;
      const fr = R2 / cfg2.maxRange * (nR2 - 1), fz = z2 / cfg2.zMax * (nZ2 - 1);
      const c0 = U.clamp(Math.round(fr), 0, nR2 - 1), k0 = U.clamp(Math.round(fz), 0, nZ2 - 1);
      const WR = 2, WZ = 1;                       // 距离 ±2 格、深度 ±1 格
      let acc = 0, wsum = 0;
      for (let di = -WR; di <= WR; di++) {
        const i = c0 + di; if (i < 0 || i >= nR2) continue;
        const wr = 1 - Math.abs(di) / (WR + 1);
        for (let dj = -WZ; dj <= WZ; dj++) {
          const j = k0 + dj; if (j < 0 || j >= nZ2) continue;
          const w = wr * (1 - Math.abs(dj) / (WZ + 1));
          acc += w * Math.pow(10, -s.tl[i * nZ2 + j] / 10); wsum += w;
        }
      }
      return wsum > 0 ? acc / wsum : Math.pow(10, -6);
    }
    // ③ 多频幅度谱形状（同一局部平均口径 —— 单格取值会让谱形变成随机尖峰）
    const f0 = cfg.freq, bw = Math.max(50, cfg.signalBandwidth || Math.min(f0 * 0.5, 400));
    let nF = Math.min(16, Math.max(6, cfg.nSignalFreq || 10));
    if (nF % 2 === 0) nF++;   // 奇数频点：f₀ 必为中心点（tlRef 锚定必须取到 f₀ 本身）
    const freqs = U.linspace(Math.max(10, f0 - bw / 2), f0 + bw / 2, nF);
    const magS = new Float64Array(nF);
    let eRef = Math.pow(10, -6);
    for (let i = 0; i < nF; i++) {
      const c2 = Object.assign({}, cfg, { freq: freqs[i] });
      const s = P.computeSlice(c2, bathyFn, typeFn, 0, 1, grids, null);
      magS[i] = s.energy ? meanEnergy(s, cfg, R, zr) : Math.pow(10, -6);
      if (Math.abs(freqs[i] - f0) < 1e-6) eRef = magS[i];
      if (onProgress) onProgress((i + 1) / nF, '混合信道多频采样 ' + (i + 1) + '/' + nF);
    }
    const tlRef = U.clamp(-10 * Math.log10(Math.max(eRef, 1e-20)), 0, 160);
    let mAvg = 0; for (let i = 0; i < nF; i++) mAvg += magS[i];
    mAvg = Math.max(mAvg / nF, 1e-300);
    const shapeAt = function (fa) {          // 带外钳位到端点（谱形只改形不改总功率）
      if (fa <= freqs[0]) return Math.sqrt(Math.max(magS[0], 0) / mAvg);
      if (fa >= freqs[nF - 1]) return Math.sqrt(Math.max(magS[nF - 1], 0) / mAvg);
      let i = 0; while (i < nF - 2 && freqs[i + 1] < fa) i++;
      const w = (fa - freqs[i]) / Math.max(1e-9, freqs[i + 1] - freqs[i]);
      return Math.sqrt(Math.max(U.lerp(magS[i], magS[i + 1], w), 0) / mAvg);
    };
    const coherent = (o.coherent !== undefined) ? !!o.coherent : (cfg.coherence !== false);
    const pInc = arrivals.reduce((s2, a) => s2 + a.amp * a.amp, 0);   // 非相干功率和
    let tau1H = Infinity;
    for (const a of arrivals) tau1H = Math.min(tau1H, a.tau);
    if (!isFinite(tau1H)) tau1H = 0;
    // 带内逐频点组装（带外置 0，与 channelFromMultiFreq 一致）
    /* V6.5：发射指向性 D(az) 以 gainDB 传入并计入锚定目标 —— 归一化会把外部对
     * arrivals.amp 的缩放"洗掉"，若不加进 target，扇形指向性对 nm/pe/ffp 信号级
     * 就完全不起作用（旧版的实际行为，与界面承诺不符）。 */
    const gainLin = Math.pow(10, (o.gainDB || 0) / 10);
    const target = Math.pow(10, -U.clamp(tlRef, 0, 160) / 10) * gainLin;
    let pRay = 0, nB = 0;
    for (let k = 0; k < nfft; k++) {
      const f = k <= nfft / 2 ? k * fs / nfft : (k - nfft) * fs / nfft;
      const fa = Math.abs(f);
      if (fa < freqs[0] || fa > freqs[nF - 1]) continue;
      const sh = shapeAt(fa);
      if (coherent) {
        let re = 0, im = 0;
        for (let n = 0; n < arrivals.length; n++) {
          const a = arrivals[n];
          const ph = -2 * Math.PI * f * a.tau + (a.phase || 0);
          re += a.amp * Math.cos(ph); im += a.amp * Math.sin(ph);
        }
        hr[k] = re * sh; hi[k] = im * sh;
        pRay += (re * re + im * im) * sh * sh;
      } else {
        const ph = -2 * Math.PI * f * tau1H;
        hr[k] = Math.sqrt(pInc) * sh * Math.cos(ph);
        hi[k] = Math.sqrt(pInc) * sh * Math.sin(ph);
        pRay += pInc * sh * sh;
      }
      nB++;
    }
    // V4.1：载频 f₀ 锚定（窄带信号物理语义 RL = SL − TL(f₀)）。
    // 带内平均锚定在载频处于干涉谷时电平可错 30 dB；f₀ 锚定使载频处
    // |H(f₀)| = 10^(−TL/20) 精确成立（TL 本身已含模型干涉结构，自洽）。
    // 干涉谷下限：|H(f₀)|² 不低于带内平均的 1%（≤20 dB 增益钳制，防数值发散）。
    if (nB > 0) {
      const df = fs / nfft;
      const k0 = U.clamp(Math.round(f0 / df), 0, nfft - 1);
      const h0 = hr[k0] * hr[k0] + hi[k0] * hi[k0];
      const floor = 0.01 * (pRay / nB);
      const g = Math.sqrt(target / Math.max(h0, floor));
      for (let k = 0; k < nfft; k++) { hr[k] *= g; hi[k] *= g; }
    }
    return { re: hr, im: hi, nfft, fs, freqs, method: 'hybrid', arrivals };
  };

  /* --------------------------------------------------------- 波形合成 */
  /**
   * 生成接收时域波形（声压，单位 Pa）。
   * V2.5 时序修正：接收记录与发射起步严格同步 —— t=0 即发射信号起始时刻，
   * 传播时延由信道相位保留，接收信号在 t=τ₁（首发到达）处才出现；
   * nfft 已按「发射时长 + 最大传播时延」补零，多途不再因循环卷积绕回记录开头。
   * opts: {fs, nOut(记录样点数，默认=发射波形长度), tau1, tauSpread, addNoise, nlDB}
   */
  G.synthesize = function (srcWave, channel, src, opts) {
    opts = opts || {};
    const fs = opts.fs || channel.fs, N = srcWave.length;
    const nfft = channel.nfft || U.nextPow2(N);
    const nOut = Math.min(nfft, Math.max(N, opts.nOut || N));
    const sr = new Float64Array(nfft), si = new Float64Array(nfft);
    sr.set(srcWave.subarray(0, Math.min(N, nfft)));
    U.fft(sr, si, false);
    const xr = new Float64Array(nfft), xi = new Float64Array(nfft);
    for (let k = 0; k < nfft; k++) {
      xr[k] = sr[k] * channel.re[k] - si[k] * channel.im[k];
      xi[k] = sr[k] * channel.im[k] + si[k] * channel.re[k];
    }
    // V2.5：DC / Nyquist bin 不做任何置零 —— 循环卷积恒等式下它们与其他 bin 协同
    // 产生纯时延移位（t<τ₁ 精确为 0）；人为置零反而把 -X[0]/nfft 常数注入全长，
    // 曾造成首发前 ~1e-5 的虚假底噪。发射波形谱的 DC/Nyquist 能量随信号一起在 τ₁ 后到达。
    U.fft(xr, xi, true);
    const p1m = OAS.Source.slToPa(src.sl);
    const out = new Float64Array(nOut);
    for (let i = 0; i < nOut; i++) out[i] = xr[i] * p1m;
    if (opts.addNoise) {
      // 接收自噪声：NL(dB re 1μPa) 在信号带宽内均匀分布的带限白噪声
      const nl = opts.nlDB === undefined ? 62 : opts.nlDB;
      const sigma = 1e-6 * Math.pow(10, nl / 20);
      const rng = U.makeRNG(9871 + Math.round(src.freq));
      for (let i = 0; i < nOut; i++) out[i] += sigma * U.gauss(rng) * 0.35;
    }
    // 接收信号有效窗（首发到达 ~ 发射窗结束），供 RMS / 谱分析聚焦有效段
    const i0 = Math.max(0, Math.floor((opts.tau1 || 0) * fs) - 8);
    const i1 = Math.min(nOut, i0 + N + Math.ceil((opts.tauSpread || 0) * fs) + 16);
    return { signal: out, fs, T: nOut / fs, t0: 0, i0, i1, pRef: p1m, unit: 'Pa' };
  };

  /** 冲激响应 h(t)（由 H(f) 的 IFFT 得到），用于观察多途时延结构 */
  G.impulseResponse = function (channel, fs) {
    const nfft = channel.nfft;
    const re = Float64Array.from(channel.re), im = Float64Array.from(channel.im);
    U.fft(re, im, true);
    return { h: Array.from(re), dt: 1 / fs, t: Array.from(U.linspace(0, (nfft - 1) / fs, nfft)) };
  };

  /* ------------------------------------------------------- 分析工具集 */
  /** opts.win: [i0, i1) 接收有效窗（RMS/峰值/声压级/频谱按该窗统计；STFT 仍用整段记录） */
  G.analyze = function (sig, opts) {
    opts = opts || {};
    const fs = sig.fs, x = sig.signal;
    // V2.5：RMS/峰值/声压级聚焦「首发到达 ~ 发射窗结束」有效段（同步时序后记录含前导静默）
    let i0 = 0, i1 = x.length;
    if (opts.win && opts.win.length === 2) { i0 = U.clamp(opts.win[0], 0, x.length); i1 = U.clamp(opts.win[1], i0, x.length); }
    else if (sig.i0 !== undefined && sig.i1 !== undefined) { i0 = sig.i0; i1 = Math.max(sig.i0 + 1, sig.i1); }
    // V4.0：频谱 / PSD / 1/3 倍频程同样只在有效段上计算 ——
    // V3.2 对整条记录（含首发前静默）做 FFT，脉冲能量被记录长度稀释，
    // 谱级绝对值随记录时长漂移，且静默段的窗损耗会污染谱形。
    // V6.1：FFT 窗上限 8192 → 524288。多源叠加时各源到达可相差数十秒，
    // 8192 点（~1 s）窗只能看到最早源 —— 频谱图「只有一个源」的第二层根因。
    // 全有效段入谱后所有源的线谱 / 连续谱均可见；单源场景分辨率同时提升。
    const seg = (i0 > 0 || i1 < x.length) ? x.slice(i0, i1) : x;
    const sp = U.spectrum(seg, fs, { nfft: Math.min(524288, U.nextPow2(Math.max(64, seg.length))) });
    const psdDB = new Float64Array(sp.psd.length);
    for (let k = 0; k < sp.psd.length; k++) psdDB[k] = 10 * Math.log10(Math.max(sp.psd[k], 1e-30)) + 120; // dB re 1 μPa²/Hz 近似
    const magDB = new Float64Array(sp.mag.length);
    for (let k = 0; k < sp.mag.length; k++) magDB[k] = U.dBamp(Math.max(sp.mag[k], 1e-12));
    const third = U.thirdOctave(seg, fs, 10, Math.min(fs / 2, 20000));
    const win = Math.min(512, Math.max(64, Math.round(fs * 0.02 / 4) * 4));
    const stft = U.stft(x, fs, win, Math.max(1, win >> 2), Math.min(2048, U.nextPow2(win)));
    let rms = 0, peak = 0, nAct = Math.max(1, i1 - i0);
    for (let i = i0; i < i1; i++) { rms += x[i] * x[i]; peak = Math.max(peak, Math.abs(x[i])); }
    rms = Math.sqrt(rms / nAct);
    return {
      freq: Array.from(sp.freq), magDB: Array.from(magDB), psdDB: Array.from(psdDB),
      thirdOctave: third, stft,
      rmsPa: rms, peakPa: peak,
      levelDB: 20 * Math.log10(Math.max(rms, 1e-12) / 1e-6),  // dB re 1 μPa
      win: [i0, i1],
      fs, n: x.length
    };
  };

  /** V6.2：单路信号的轻量频谱（多源「分源曲线」用）——
   * 与 analyze() 的 FFT 幅度谱 / 有效段 RMS 级完全同一口径（同一窗、同一 nfft 上限），
   * 但不做 STFT / 1-3 倍频程，避免多源时重复重算。
   * 返回 { freq:[], magdB:[], levelDB } */
  G.quickSpectrum = function (signal, fs, i0, i1) {
    const x = signal || [];
    const a = U.clamp(i0 === undefined ? 0 : i0, 0, x.length);
    const b = U.clamp(i1 === undefined ? x.length : i1, a + 1, x.length);
    const seg = (a > 0 || b < x.length) ? x.slice(a, b) : x;
    const sp = U.spectrum(seg, fs, { nfft: Math.min(262144, U.nextPow2(Math.max(64, seg.length))) });
    const freq = Array.from(sp.freq);
    const magDB = new Array(sp.mag.length);
    for (let k = 0; k < sp.mag.length; k++) magDB[k] = U.dBamp(Math.max(sp.mag[k], 1e-12));
    let rms = 0;
    for (let i = a; i < b; i++) rms += x[i] * x[i];
    rms = Math.sqrt(rms / Math.max(1, b - a));
    return { freq, magDB, levelDB: 20 * Math.log10(Math.max(rms, 1e-12) / 1e-6), win: [a, b] };
  };

  /** 多途到达结构（时延-幅度分布，按类型着色） */
  G.arrivalStructure = function (arrivals) {
    const out = (arrivals || []).map(a => ({
      tau: a.tau, amp: a.amp, levelDB: U.dBamp(Math.max(a.amp, 1e-12)),
      kind: a.kind || 0, label: a.label || '到达', nB: a.nB || 0, nS: a.nS || 0,
      angle: a.angle, grazingDeg: a.grazingDeg || 0
    }));
    return out;
  };

  /** 导出时域信号 CSV（时间 s, 声压 Pa, 声压级 dB re 1μPa；V6.6：可带电压列，
   *  sens = 接收灵敏度 dB re 1 V/μPa，V = p·10⁶·10^(sens/20)，与波形页电压视图同口径） */
  G.exportSignalCSV = function (sig, sens) {
    const hasV = isFinite(sens);
    const g = hasV ? 1e6 * Math.pow(10, sens / 20) : 0;
    const head = ['time_s', 'pressure_Pa', 'level_dB_re_1uPa'];
    if (hasV) head.push('voltage_V');
    const rows = [head];
    for (let i = 0; i < sig.signal.length; i++) {
      const p = sig.signal[i];
      const row = [(i / sig.fs).toFixed(8), p.toExponential(6),
        (20 * Math.log10(Math.max(Math.abs(p), 1e-12) / 1e-6)).toFixed(2)];
      if (hasV) row.push((p * g).toExponential(6));
      rows.push(row);
    }
    return U.toCSV(rows[0], rows.slice(1));
  };
  G.exportSpectrumCSV = function (an) {
    const rows = [['freq_Hz', 'magnitude_dB', 'PSD_dB_re_1uPa2_per_Hz']];
    for (let i = 0; i < an.freq.length; i++) rows.push([an.freq[i].toFixed(2), an.magDB[i].toFixed(2), an.psdDB[i].toFixed(2)]);
    return U.toCSV(rows[0], rows.slice(1));
  };
  G.exportArrivalsCSV = function (arr) {
    const rows = [['arrival_time_s', 'relative_amplitude', 'level_dB', 'type', 'n_surface_reflect', 'n_bottom_reflect', 'launch_angle_deg']];
    for (const a of arr) rows.push([a.tau.toFixed(6), a.amp.toExponential(5), a.levelDB.toFixed(2), a.label, a.nS, a.nB, U.rad2deg(a.angle || 0).toFixed(2)]);
    return U.toCSV(rows[0], rows.slice(1));
  };

  OAS.Signal = G;
})(window.OAS);
