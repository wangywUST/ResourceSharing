/* ============================================================================
 * core-utils.js —— 全局命名空间、数学工具、FFT、随机数、单位、日志、导出
 * 海洋声传播信号级仿真系统 (Ocean Acoustic Signal-level Simulation System)
 * 说明：全部脚本采用传统 <script> 加载（非 ES Module），以保证 file:// 双击可运行。
 * ==========================================================================*/
window.OAS = window.OAS || {};

(function (OAS) {
  'use strict';

  /* ---------------------------------------------------------------- 基础数学 */
  const U = {};
  U.clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
  U.lerp = (a, b, t) => a + (b - a) * t;
  U.deg2rad = d => d * Math.PI / 180;
  U.rad2deg = r => r * 180 / Math.PI;
  U.dB = p => 10 * Math.log10(Math.max(p, 1e-300));     // 功率 -> dB
  U.dBamp = a => 20 * Math.log10(Math.max(a, 1e-300));  // 幅度 -> dB
  U.fromdB = d => Math.pow(10, d / 10);
  U.fromdBamp = d => Math.pow(10, d / 20);
  U.hypot = (x, y) => Math.sqrt(x * x + y * y);

  /** 一维线性插值表：xs 升序，返回 ys 在 x 处的值 */
  U.interp1 = function (xs, ys, x) {
    const n = xs.length;
    if (n === 0) return NaN;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    const t = (x - xs[lo]) / (xs[hi] - xs[lo]);
    return U.lerp(ys[lo], ys[hi], t);
  };

  /** 生成 [a,b] 的 n 点等间隔数组 */
  U.linspace = function (a, b, n) {
    const r = new Float64Array(n);
    if (n === 1) { r[0] = a; return r; }
    for (let i = 0; i < n; i++) r[i] = a + (b - a) * i / (n - 1);
    return r;
  };

  /* ------------------------------------------------------------------- FFT */
  /** 原位基 2 复数 FFT。re/im 为长度 2^k 的 Float64Array。inverse=true 为 IFFT。
   * V2.5 精度修正：旋转因子由逐级递推改为**查表**（每个 twiddle 独立三角函数精确计算）。
   * 递推实现的相位误差按步数线性累积（nfft=2^19 时绝对误差已达 1e-6 量级），
   * 曾使信号级合成的首发到达前出现 -80 dB 底噪；查表后往返误差回到 4·eps 理论极限。 */
  const TW_CACHE = {};
  function twiddles(n) {
    let t = TW_CACHE[n];
    if (!t) {
      const c = new Float64Array(n >> 1), s = new Float64Array(n >> 1);
      for (let k = 0; k < (n >> 1); k++) { const a = -2 * Math.PI * k / n; c[k] = Math.cos(a); s[k] = Math.sin(a); }
      const keys = Object.keys(TW_CACHE);
      if (keys.length >= 4) delete TW_CACHE[keys[0]];   // 最多缓存 4 个尺寸（大表 2^21 亦仅 16 MB）
      TW_CACHE[n] = t = { c, s };
    }
    return t;
  }
  // V4.2 性能：位反转表按长度缓存（旧版每次调用重算 O(n)；
  // PE 深水单方位 ~万次 FFT，位反转占 ~10%）。逆变换归一化用乘 1/n
  //（FFT 长度恒为 2 的幂，1/n 精确，与逐点除法逐位等价）。
  const BITREV_CACHE = {};
  function bitrevTable(n) {
    let t = BITREV_CACHE[n];
    if (t) return t;
    t = new Int32Array(n);
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      t[i] = j;
    }
    return (BITREV_CACHE[n] = t);
  }
  function fft(re, im, inverse) {
    const n = re.length;
    const rev = bitrevTable(n);
    for (let i = 1; i < n; i++) {
      const j = rev[i];
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const tw = twiddles(n), tc = tw.c, ts = tw.s;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half, w = k * step;
          const cr = tc[w], ci = inverse ? -ts[w] : ts[w];
          const vr = re[b] * cr - im[b] * ci;
          const vi = re[b] * ci + im[b] * cr;
          const ur = re[a], ui = im[a];
          re[a] = ur + vr; im[a] = ui + vi;
          re[b] = ur - vr; im[b] = ui - vi;
        }
      }
    }
    if (inverse) { const inv = 1 / n; for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; } }
  }
  U.fft = fft;


  U.nextPow2 = function (n) { let p = 1; while (p < n) p <<= 1; return p; };

  /** 单边幅度谱 / 功率谱密度（Welch 单段，加 Hann 窗） */
  U.spectrum = function (x, fs, opts) {
    opts = opts || {};
    const N = x.length, nfft = opts.nfft || U.nextPow2(N);
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    const win = opts.window === 'rect' ? null : 'hann';
    let wsum = 0;
    for (let i = 0; i < N && i < nfft; i++) {
      const w = win === 'hann' ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)) : 1;
      re[i] = x[i] * w; wsum += w * w;
    }
    fft(re, im, false);
    const half = nfft >> 1;
    const freq = new Float64Array(half), mag = new Float64Array(half), psd = new Float64Array(half);
    const df = fs / nfft;
    const scale = wsum > 0 ? wsum : N;
    for (let k = 0; k < half; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]);
      freq[k] = k * df;
      mag[k] = Math.sqrt(p) / (N / 2);          // 单边幅度（已做窗修正近似）
      psd[k] = p / (fs * scale);                // dB re 1 μPa²/Hz 前的线性 PSD
    }
    return { freq, mag, psd, df, nfft };
  };

  /** 短时傅里叶变换，返回时频矩阵 [nTime][nFreq]（dB） */
  U.stft = function (x, fs, winLen, hop, nfft) {
    winLen = winLen || 256; hop = hop || Math.max(1, winLen >> 2);
    nfft = nfft || U.nextPow2(winLen);
    const nT = Math.max(1, Math.floor((x.length - winLen) / hop) + 1);
    const half = nfft >> 1;
    const mat = [], times = new Float64Array(nT);
    const re = new Float64Array(nfft), im = new Float64Array(nfft);
    for (let t = 0; t < nT; t++) {
      const off = t * hop;
      re.fill(0); im.fill(0);
      for (let i = 0; i < winLen; i++) {
        const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (winLen - 1));
        if (off + i < x.length) re[i] = x[off + i] * w;
      }
      fft(re, im, false);
      const row = new Float64Array(half);
      for (let k = 0; k < half; k++) row[k] = U.dBamp(Math.sqrt(re[k] * re[k] + im[k] * im[k]) + 1e-12);
      mat.push(row); times[t] = (off + winLen / 2) / fs;
    }
    return { mat, times, freq: U.linspace(0, fs / 2, half), nfft, fs };
  };

  /** 1/3 倍频程谱（IEC 61260 中心频率序列，基于 FFT 能量合并） */
  U.thirdOctave = function (x, fs, fmin, fmax) {
    const centers = [];
    // 1/3 oct 标称中心频率，从 1 Hz 起按 2^(1/3) 递推
    for (let f = 1; f < fs / 2; f *= Math.pow(2, 1 / 3)) centers.push(f);
    const sp = U.spectrum(x, fs);
    const out = [];
    const bw = Math.pow(2, 1 / 6);
    for (const fc of centers) {
      if (fc < (fmin || 1) || fc > (fmax || fs / 2)) continue;
      const lo = fc / bw, hi = fc * bw;
      let e = 0, cnt = 0;
      for (let k = 1; k < sp.freq.length; k++) {
        if (sp.freq[k] < lo) continue;
        if (sp.freq[k] > hi) break;
        e += sp.mag[k] * sp.mag[k]; cnt++;
      }
      out.push({ fc, level: U.dBamp(Math.sqrt(e) + 1e-12) });
    }
    return out;
  };

  /* ------------------------------------------------------- 可复现随机数 (PRNG) */
  U.makeRNG = function (seed) {
    let s = (seed >>> 0) || 123456789;
    return function () {
      s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  };
  /** Box-Muller 高斯白噪声 */
  U.gauss = function (rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  /* ------------------------------------------------------------------ 单位制 */
  U.units = {
    systems: {
      standard: { name: '水声标准单位', length: 'm', distance: 'km', speed: 'm/s', freq: 'Hz', sl: 'dB re 1 μPa·m', temp: '°C' },
      imperial: { name: '英制（辅助）', length: 'ft', distance: 'n mile', speed: 'kn', freq: 'Hz', sl: 'dB re 1 μPa·yd', temp: '°F' }
    },
    // 内部一律使用 SI；显示层按当前单位制换算
    fmtDistance(m, sys) {
      if (sys === 'imperial') return (m / 1852).toFixed(2) + ' n mile';
      return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m.toFixed(1) + ' m';
    },
    fmtDepth(m, sys) {
      if (sys === 'imperial') return (m * 3.28084).toFixed(1) + ' ft';
      return m.toFixed(1) + ' m';
    }
  };

  /* -------------------------------------------------------------- 下载 / 导出 */
  U.download = function (filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
  };
  U.toCSV = function (header, rows) {
    const esc = v => (v === null || v === undefined) ? '' : (typeof v === 'number' ? (isFinite(v) ? v : '') : String(v));
    return [header.map(esc).join(',')].concat(rows.map(r => r.map(esc).join(','))).join('\r\n');
  };
  U.fmt = (v, d) => (v === null || v === undefined || !isFinite(v)) ? '--' : Number(v).toFixed(d === undefined ? 2 : d);

  /* ------------------------------------------------------------------- 日志 */
  const logs = [];
  U.log = function (cat, msg, data) {
    const rec = { t: new Date().toISOString(), cat, msg, data: data || null };
    logs.push(rec);
    if (logs.length > 2000) logs.shift();
    try {
      const el = document.getElementById('log-list');
      if (el) {
        const d = document.createElement('div');
        d.className = 'log-row';
        d.innerHTML = '<span class="log-t">' + rec.t.slice(11, 19) + '</span><span class="log-c">' + cat + '</span><span class="log-m"></span>';
        d.querySelector('.log-m').textContent = msg;
        el.appendChild(d); el.scrollTop = el.scrollHeight;
      }
    } catch (e) { /* 日志不影响主流程 */ }
    return rec;
  };
  U.getLogs = () => logs.slice();

  /* -------------------------------------------------------------- DOM 小工具 */
  U.el = function (tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  };
  U.$ = sel => document.querySelector(sel);
  U.$$ = sel => Array.prototype.slice.call(document.querySelectorAll(sel));

  /**
   * 生成带单位与说明的参数输入行。
   * spec: {key,label,value,unit,min,max,step,type,options,tip,onchange}
   */
  U.paramRow = function (spec) {
    const row = U.el('div', 'param-row');
    const lab = U.el('label', 'param-label');
    lab.textContent = spec.label;
    if (spec.tip) { lab.title = spec.tip; lab.classList.add('has-tip'); }
    row.appendChild(lab);
    const wrap = U.el('div', 'param-input-wrap');
    let input;
    if (spec.type === 'select') {
      input = document.createElement('select');
      (spec.options || []).forEach(o => {
        const op = document.createElement('option');
        op.value = (typeof o === 'object' ? o.v : o);
        op.textContent = (typeof o === 'object' ? o.t : o);
        input.appendChild(op);
      });
      input.value = spec.value;
    } else if (spec.type === 'checkbox') {
      input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!spec.value;
      input.classList.add('param-check');
    } else if (spec.type === 'range') {
      input = document.createElement('input'); input.type = 'range';
      input.min = spec.min; input.max = spec.max; input.step = spec.step || 1; input.value = spec.value;
      input.classList.add('param-range');
      const out = U.el('span', 'range-out'); out.textContent = spec.value;
      input.addEventListener('input', () => { out.textContent = input.value; });
      wrap.appendChild(out);
    } else {
      input = document.createElement('input'); input.type = spec.type || 'number';
      if (spec.min !== undefined) input.min = spec.min;
      if (spec.max !== undefined) input.max = spec.max;
      if (spec.step !== undefined) input.step = spec.step;
      input.value = spec.value;
    }
    input.className = 'param-input' + (spec.type === 'checkbox' ? ' cb' : '');
    if (spec.tip) input.title = spec.tip;
    if (spec.unit && spec.type !== 'checkbox') {
      const u = U.el('span', 'param-unit'); u.textContent = spec.unit; wrap.appendChild(u);
    }
    wrap.insertBefore(input, wrap.firstChild);
    row.appendChild(wrap);
    row._input = input;
    row._spec = spec;
    if (spec.onchange) {
      input.addEventListener('change', () => spec.onchange(U.readParam(row), row));
      if (spec.type === 'range') input.addEventListener('input', () => spec.onchange(U.readParam(row), row));
      /* V6.2：「参数改了应立即生效」—— 数字 / 文本输入在键入过程中也会生效（防抖 400 ms），
       * 不必等输入框失焦，更不需要「应用参数修改」按钮。失焦 / 回车仍走 change 立即生效；
       * UI.refresh 会跳过正在聚焦的输入框，避免把用户正在输入的内容回写覆盖。 */
      if (spec.type !== 'checkbox' && spec.type !== 'select') {
        input.addEventListener('input', () => {
          clearTimeout(row._liveT);
          row._liveT = setTimeout(() => {
            if (!document.body.contains(input)) return;
            spec.onchange(U.readParam(row), row);
          }, 400);
        });
      }
    }
    return row;
  };
  U.readParam = function (row) {
    const i = row._input, s = row._spec;
    if (s.type === 'checkbox') return i.checked;
    if (s.type === 'select') return isNaN(Number(i.value)) || i.value === '' ? i.value : Number(i.value);
    if (s.type === 'text') return i.value;
    const v = parseFloat(i.value);
    return isFinite(v) ? v : s.value;
  };
  U.setParam = function (row, v) {
    const i = row._input, s = row._spec;
    if (s.type === 'checkbox') i.checked = !!v; else i.value = v;
    const o = row.querySelector('.range-out'); if (o) o.textContent = v;
  };

  /* ==========================================================================
   * V3.2：统一悬浮提示（说明性文字不再常驻面板 —— 悬停显示、移开消失）
   *   U.tip(el, html)   给任意元素挂提示（HTML 允许，支持换行 <br> 与加粗）
   *   U.tipDot(el)      追加「ⓘ」角标作为视觉提示
   * 任何带 title 属性的元素（参数标签 / 输入框）也自动升级为同一套浮窗样式，
   * 鼠标移入即取走 title（屏蔽浏览器原生慢速提示），移出还原。
   * ========================================================================== */
  let _tipBox = null, _tipCur = null, _tipTitleSaved = null, _tipHtml = '';
  function tipBox() {
    if (_tipBox && document.body.contains(_tipBox)) return _tipBox;
    _tipBox = document.createElement('div');
    _tipBox.className = 'oas-tip';
    _tipBox.setAttribute('role', 'tooltip');
    document.body.appendChild(_tipBox);
    return _tipBox;
  }
  function tipHide() {
    if (_tipBox) _tipBox.classList.remove('on');
    if (_tipCur && _tipTitleSaved !== null) {
      _tipCur.setAttribute('title', _tipTitleSaved);
      _tipTitleSaved = null;
    }
    _tipCur = null; _tipHtml = '';
  }
  function tipShow(el, html, x, y) {
    const b = tipBox();
    b.innerHTML = html;
    b.classList.add('on');
    const r = b.getBoundingClientRect();
    const pad = 12;
    let left = x + 14, top = y + 16;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, x - r.width - 14);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, y - r.height - 14);
    b.style.left = Math.round(left) + 'px';
    b.style.top = Math.round(top) + 'px';
  }
  U.tip = function (el, html) {
    if (!el) return el;
    if (html) el.setAttribute('data-tip', html); else el.removeAttribute('data-tip');
    el.classList.add('has-tip');
    return el;
  };
  U.tipDot = function (el) {
    if (!el || el.querySelector('.tip-dot')) return el;
    const d = U.el('span', 'tip-dot', 'ⓘ');
    d.setAttribute('aria-hidden', 'true');
    el.appendChild(d);
    return el;
  };
  function tipTarget(t) {
    if (!t || !t.closest) return null;
    return t.closest('[data-tip]') || t.closest('[title]');
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('mouseover', e => {
      if (e.target === _tipBox) return;
      const el = tipTarget(e.target);
      if (!el) { tipHide(); return; }
      if (el === _tipCur) return;
      tipHide();
      const html = el.getAttribute('data-tip') || el.getAttribute('title') || '';
      if (!html) return;
      if (el.hasAttribute('title')) {
        _tipTitleSaved = el.getAttribute('title');
        el.removeAttribute('title');
      }
      _tipCur = el; _tipHtml = html;
      tipShow(el, html, e.clientX, e.clientY);
    });
    document.addEventListener('mousemove', e => {
      if (_tipCur) tipShow(_tipCur, _tipHtml, e.clientX, e.clientY);
    });
    document.addEventListener('mouseout', e => {
      if (!_tipCur) return;
      if (e.relatedTarget && _tipCur.contains(e.relatedTarget)) return;
      tipHide();
    });
    document.addEventListener('mousedown', tipHide, true);
    window.addEventListener('scroll', tipHide, true);
    window.addEventListener('blur', tipHide);
  }

  OAS.util = U;
  OAS.version = '8.1.0';
  OAS.title = '海洋声传播信号级仿真系统';

})(window.OAS);
