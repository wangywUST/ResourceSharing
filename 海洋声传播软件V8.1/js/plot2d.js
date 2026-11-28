/* ============================================================================
 * plot2d.js —— 二维绘图引擎（Canvas 2D，无第三方依赖）· V1.2 重写
 *
 * 本版重点解决「字被盖住、坐标值看不清、刻度过密」三类可读性问题：
 *   1) 刻度用 1/2/2.5/5×10^k 规则步长，并按键位像素宽度自动稀疏化，
 *      保证相邻刻度文字永不重叠；
 *   2) 边距由刻度的实际文字宽度反算（左边距、下边距、色标右边距），
 *      标题/轴名/色标各占独立区域，不互相压盖；
 *   3) 文字统一 11.5–13 px（随画布尺寸自适应），叠加标注（声源/接收、
 *      等值线、海底线）带描边光晕，压在任何底色上都清晰；
 *   4) 地图改为**等经纬度 1:1 投影**（1° 经差与 1° 纬差像素相等，地理
 *      形状不拉伸），并自动按画布纵横比扩展视窗。
 *
 * 对外接口：heatmap / lines / stems / spectrogram / profileChart / map /
 *          bearing / heatmapMatrix / pickHeat / mapPick / setup / toPNG
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util;
  const P = {};

  /** 当前主题的绘图色板（theme.js 未加载时退回浅色，保证模块可独立运行） */
  const FALLBACK = {
    mode: 'light', canvasBg: '#ffffff', canvasAlt: '#f7fafc', panel: '#ffffff',
    grid: '#e8edf3', axis: '#8b9bad', text: '#26374a', text2: '#5a6b7c',
    ink: '#1e2d3d', ink2: '#4a5d70', muted: '#7a8b9c',
    accent: '#1b6ca8', accent2: '#1b4f72', accentFill: 'rgba(27,108,168,0.20)',
    sea: '#eaf3f9', land: '#e6e2d3', landLine: '#9aa88f', seaLine: '#d3e0ea',
    markerStroke: '#ffffff', contour: 'rgba(255,255,255,0.55)', bathy: '#2c3e50',
    series: ['#1b6ca8', '#c0392b', '#1e8449', '#8e44ad', '#c47f16', '#0e7490'],
    wave: '#1b6ca8', hi: '#c0392b', ok: '#1e8449'
  };
  function T() {
    return (OAS.Theme && OAS.Theme.tokens) ? OAS.Theme.tokens() : FALLBACK;
  }
  const isDark = () => T().mode === 'dark';

  /* ------------------------------------------------------------- 色标 */
  function lerpColor(a, b, t) {
    return [Math.round(U.lerp(a[0], b[0], t)), Math.round(U.lerp(a[1], b[1], t)), Math.round(U.lerp(a[2], b[2], t))];
  }
  const STOPS = {
    viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
    jet:     [[0, 0, 131], [0, 90, 255], [0, 255, 220], [255, 255, 0], [255, 60, 0], [128, 0, 0]],
    turbo:   [[48, 18, 59], [62, 130, 240], [40, 220, 180], [220, 230, 40], [250, 100, 20], [122, 4, 3]],
    inferno: [[0, 0, 4], [87, 16, 110], [188, 55, 84], [249, 142, 8], [252, 255, 164]],
    parula:  [[53, 42, 135], [35, 111, 223], [42, 178, 222], [137, 223, 129], [250, 250, 60]],
    ocean:   [[8, 48, 92], [18, 96, 156], [38, 158, 196], [110, 205, 220], [210, 238, 246]],
    gray:    [[245, 247, 250], [160, 172, 186], [70, 84, 100], [24, 34, 46]],
    detect:  [[214, 69, 65], [244, 190, 74], [56, 158, 104]]   // 不可探测/临界/可探测
  };
  P.colorMaps = Object.keys(STOPS);
  P.colorAt = function (cmap, t) {
    t = U.clamp(isFinite(t) ? t : 0, 0, 1);   // NaN/∞ 兜底为色带端点，避免越界索引
    const s = STOPS[cmap] || STOPS.viridis;
    const x = t * (s.length - 1), i = Math.min(s.length - 2, Math.floor(x));
    return lerpColor(s[i], s[i + 1], x - i);
  };
  P.rgb = c => 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';

  /* ---------------------------------------------------------- 画布基础 */
  P.setup = function (canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 600, h = canvas.clientHeight || 320;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = T().canvasBg; ctx.fillRect(0, 0, w, h);
    return { ctx, w, h, dpr };
  };
  P.toPNG = function (canvas, filename) {
    canvas.toBlob(b => { if (b) U.download(filename || 'plot.png', b); }, 'image/png');
  };

  /* ------------------------------------------------- 字体 / 刻度 / 格式化 */
  /** 按画布宽度自适应字号：236px 高的图用 11.5px，大图用 12.5px */
  function baseFont(w, h) {
    const m = Math.min(w, h * 2);
    if (m >= 1100) return 12.5;
    if (m >= 760) return 12;
    return 11.5;
  }
  const SANS = px => px + 'px "Microsoft YaHei","Segoe UI",sans-serif';
  const BOLD = px => 'bold ' + px + 'px "Microsoft YaHei","Segoe UI",sans-serif';
  const MONO = px => px + 'px "Consolas","Microsoft YaHei",monospace';

  /* ---------------- 海岸线几何预处理（逐环裁剪，杜绝缩放后的乱纹） ----------------
   * 旧实现把所有环塞进同一条 path，并按经度逐点丢弃越界点；环被截断后
   * fill() 会自动把断开的子路径首尾相连，于是在放大视图里出现大量斜线、
   * 自交三角形与密集条纹（即“乱纹”）。这里改为：
   *   1) 预处理：拆成独立环，记录每环包围盒；跨 ±180° 的环先切开；
   *   2) 视窗外的环直接跳过（快速剔除）；
   *   3) 与视窗相交的环做 Sutherland–Hodgman 矩形裁剪，得到闭合多边形；
   *   4) 所有裁剪结果合成一条 path，用 even-odd 填充（保留湖泊孔洞）。
   * 这样无论放大到 0.01° 还是缩小到全球，都不会产生伪线条。
   */
  const _ringCache = new Map();
  /** 1/2/2.5/5 × 10^k 的“整齐”步长 */
  function niceStep(range, count) {
    if (!(range > 0)) return 1;
    const raw = range / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    const mul = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return mul * mag;
  }
  function stepDecimals(step) {
    for (let d = 0; d <= 4; d++) {
      const s = step * Math.pow(10, d);
      if (Math.abs(s - Math.round(s)) < 1e-6 * Math.max(1, Math.abs(s))) return d;
    }
    return 4;
  }
  /** 数值 → 刻度文字（自动取舍小数位、万位缩写） */
  function fmtTick(v, step) {
    if (!isFinite(v)) return '';
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e4 && step >= 100) return (v / 1e3).toFixed(0) + 'k';
    if (a < 1e-3) return v.toExponential(0);
    const d = Math.max(0, Math.min(3, stepDecimals(step)));
    return v.toFixed(d);
  }
  function tickList(min, max, count) {
    if (!isFinite(min) || !isFinite(max) || max <= min) return { list: [min || 0], step: 1 };
    const step = niceStep(max - min, Math.max(2, count));
    const out = [];
    const start = Math.ceil(min / step - 1e-9) * step;
    for (let v = start; v <= max + step * 1e-6; v += step) {
      // 消除浮点尾差（0.30000000000004 → 0.3）
      out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
      if (out.length > 60) break;
    }
    return { list: out, step };
  }
  /** X 轴刻度：按可用像素宽度与文字实测宽度自动稀疏 */
  function xTicks(ctx, x0, x1, pxw, fmt) {
    const maxN = U.clamp(Math.floor(pxw / 96), 2, 9);
    let best = null;
    for (let n = maxN; n >= 2; n--) {
      const t = tickList(x0, x1, n);
      if (!t.list.length) continue;
      const labels = t.list.map(v => fmt ? fmt(v, t.step) : fmtTick(v, t.step));
      const widest = labels.reduce((m, s) => Math.max(m, ctx.measureText(s).width), 0);
      best = { list: t.list, labels, step: t.step };
      if (t.list.length * (widest + 26) <= pxw) return best;
    }
    return best || { list: [x0, x1], labels: ['', ''], step: x1 - x0 };
  }
  /** Y 轴刻度：按行高（≥34px）稀疏 */
  function yTicks(ctx, y0, y1, pxh, fmt) {
    const maxN = U.clamp(Math.floor(pxh / 34), 2, 7);
    for (let n = maxN; n >= 2; n--) {
      const t = tickList(y0, y1, n);
      if (!t.list.length) continue;
      const labels = t.list.map(v => fmt ? fmt(v, t.step) : fmtTick(v, t.step));
      const widest = labels.reduce((m, s) => Math.max(m, ctx.measureText(s).width), 0);
      if (t.list.length * 26 <= pxh && widest <= 78) return { list: t.list, labels, step: t.step };
    }
    return { list: [], labels: [], step: 1 };
  }

  /** 带背景光晕的文字（保证压在任何热力色/曲线上都可读） */
  function haloText(ctx, s, x, y, fill, halo, align) {
    if (!s) return;
    ctx.save();
    ctx.textAlign = align || 'left';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = halo || T().canvasBg;
    ctx.lineWidth = 3.2;
    ctx.strokeText(s, x, y);
    ctx.fillStyle = fill || T().text;
    ctx.fillText(s, x, y);
    ctx.restore();
  }

  /* ------------------------------------------------------------ 坐标系 */
  /**
   * 绘制坐标框、刻度、网格、标题与轴名。
   * opt: {xMin,xMax,yMin,yMax,yAxisDown,nx,ny,fmtX,fmtY,title,subtitle,xLabel,yLabel,grid}
   * 返回各刻度位置，供调用方复用。
   */
  function axes(ctx, box, opt) {
    const t = T();
    const { x, y, w, h } = box;
    const fs = opt.fs || 11.5;
    ctx.font = MONO(fs);
    const xt = xTicks(ctx, opt.xMin, opt.xMax, w, opt.fmtX);
    const yt = yTicks(ctx, opt.yMin, opt.yMax, h, opt.fmtY);

    // 网格 + 刻度线
    ctx.lineWidth = 1;
    for (const v of xt.list) {
      const px = x + (v - opt.xMin) / Math.max(1e-9, opt.xMax - opt.xMin) * w;
      if (opt.grid !== false) { ctx.strokeStyle = t.grid; ctx.beginPath(); ctx.moveTo(px, y + 0.5); ctx.lineTo(px, y + h - 0.5); ctx.stroke(); }
    }
    for (const v of yt.list) {
      const py = opt.yAxisDown
        ? y + (v - opt.yMin) / Math.max(1e-9, opt.yMax - opt.yMin) * h
        : y + h - (v - opt.yMin) / Math.max(1e-9, opt.yMax - opt.yMin) * h;
      if (opt.grid !== false) { ctx.strokeStyle = t.grid; ctx.beginPath(); ctx.moveTo(x + 0.5, py); ctx.lineTo(x + w - 0.5, py); ctx.stroke(); }
    }
    // 边框
    ctx.strokeStyle = t.axis; ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

    // X 刻度文字（下移 15px，与轴名分行）
    ctx.font = MONO(fs); ctx.fillStyle = t.text;
    ctx.textBaseline = 'alphabetic';
    xt.list.forEach((v, i) => {
      const px = x + (v - opt.xMin) / Math.max(1e-9, opt.xMax - opt.xMin) * w;
      ctx.textAlign = i === 0 ? 'left' : (i === xt.list.length - 1 ? 'right' : 'center');
      ctx.fillText(xt.labels[i], px, y + h + 15);
    });
    // Y 刻度文字（右对齐，左移 7px）
    ctx.textAlign = 'right';
    yt.list.forEach((v, i) => {
      const py = opt.yAxisDown
        ? y + (v - opt.yMin) / Math.max(1e-9, opt.yMax - opt.yMin) * h
        : y + h - (v - opt.yMin) / Math.max(1e-9, opt.yMax - opt.yMin) * h;
      ctx.fillStyle = t.text;
      ctx.fillText(yt.labels[i], x - 7, py + 4);
    });

    // 标题（左上，独立一行，不与刻度争位）
    if (opt.title) {
      ctx.font = BOLD(fs + 1.5); ctx.textAlign = 'left'; ctx.fillStyle = t.accent2;
      ctx.fillText(opt.title, x, y - 9);
    }
    if (opt.subtitle) {
      ctx.font = MONO(fs - 0.5); ctx.textAlign = 'right'; ctx.fillStyle = t.muted;
      ctx.fillText(opt.subtitle, x + w, y - 9);
    }
    // 轴名
    ctx.font = SANS(fs); ctx.fillStyle = t.text2;
    if (opt.xLabel) { ctx.textAlign = 'center'; ctx.fillText(opt.xLabel, x + w / 2, y + h + 32); }
    if (opt.yLabel) {
      ctx.save(); ctx.translate(x - (opt.leftPad || 56) + 12, y + h / 2); ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center'; ctx.fillText(opt.yLabel, 0, 0); ctx.restore();
    }
    return { xt, yt };
  }

  /** 依据 Y 刻度文字宽度计算左边距（不小于 46） */
  function leftMarginFor(ctx, yMin, yMax, h, fmt, fs) {
    ctx.font = MONO(fs || 11.5);
    const yt = yTicks(ctx, yMin, yMax, h, fmt);
    const widest = yt.labels.reduce((m, s) => Math.max(m, ctx.measureText(s).width), 0);
    return U.clamp(Math.round(widest + 22), 46, 86);
  }

  /* ------------------------------------------------------------ 热力图 */
  /**
   * opt: {data(Float32Array nx*ny, 行优先 j*nx+i), nx, ny, xMin,xMax,yMin,yMax,
   *       zMin,zMax, cmap, yAxisDown, mask, title, subtitle, xLabel,yLabel,
   *       colorbar, cbLabel, cbDec, contours:[{level,segs,color}],
   *       overlay:[{x,y,color,label}], bathy:[{x,y}] }
   */
  P.heatmap = function (canvas, opt) {
    const t = T();
    const { ctx, w, h } = P.setup(canvas);
    const fs = baseFont(w, h);
    const showCB = opt.colorbar !== false;

    // 1) 先算 z 范围与刻度（左/右边距依赖刻度文字宽度）
    let zMin = opt.zMin, zMax = opt.zMax;
    if (zMin === undefined || zMax === undefined) {
      zMin = Infinity; zMax = -Infinity;
      for (let i = 0; i < opt.data.length; i++) if (isFinite(opt.data[i])) { zMin = Math.min(zMin, opt.data[i]); zMax = Math.max(zMax, opt.data[i]); }
      if (!isFinite(zMin)) { zMin = 0; zMax = 1; }
    }
    const top = 26, bottom = 46;
    const boxH = Math.max(30, h - top - bottom);
    const left = leftMarginFor(ctx, opt.yMin, opt.yMax, boxH, opt.fmtY, fs);
    // 色标：12px 条 + 刻度文字 + 竖排轴名
    let right = 18;
    if (showCB) {
      ctx.font = MONO(fs);
      let widest = 0;
      for (let k = 0; k <= 4; k++) {
        const v = U.lerp(zMax, zMin, k / 4);
        widest = Math.max(widest, ctx.measureText(fmtTick(v, (zMax - zMin) / 4)).width);
      }
      right = Math.round(12 + 10 + widest + 30 + 16);
    }
    const box = { x: left, y: top, w: Math.max(40, w - left - right), h: boxH };
    const { nx, ny, data } = opt;

    // 2) 逐像素着色到离屏画布（双线性插值）
    const iw = Math.max(1, Math.round(box.w)), ih = Math.max(1, Math.round(box.h));
    const off = document.createElement('canvas'); off.width = iw; off.height = ih;
    const oc = off.getContext('2d'), img = oc.createImageData(iw, ih);
    const cmap = opt.cmap || 'viridis';
    const yAxisDown = !!opt.yAxisDown;
    // V7.5：图幅不透明度（默认 1 = 不透明）—— 只作用于**热力图栅格本身**与海底以下沉积层填充，
    // 等值线 / 海底地形线 / 坐标 / 标记恒为不透明，半透明时仍能准确读数。
    const alpha = opt.alpha === undefined ? 1 : U.clamp(opt.alpha, 0, 1);
    const Yof = val => yAxisDown
      ? box.y + (val - opt.yMin) / Math.max(1e-9, opt.yMax - opt.yMin) * box.h
      : box.y + box.h - (val - opt.yMin) / Math.max(1e-9, opt.yMax - opt.yMin) * box.h;
    const Ygrid = gy => Yof(U.lerp(opt.yMin, opt.yMax, gy / Math.max(1, ny - 1)));
    const nanRGB = isDark() ? [22, 33, 44] : [245, 247, 250];
    const hatchA = isDark() ? 46 : 196, hatchB = isDark() ? 68 : 224;
    for (let py = 0; py < ih; py++) {
      for (let px = 0; px < iw; px++) {
        const fx = px / Math.max(1, iw - 1) * (nx - 1), fy = py / Math.max(1, ih - 1) * (ny - 1);
        const i0 = Math.floor(fx), j0 = Math.floor(fy), i1 = Math.min(nx - 1, i0 + 1), j1 = Math.min(ny - 1, j0 + 1);
        const tx = fx - i0, ty = fy - j0;
        const v = U.lerp(U.lerp(data[j0 * nx + i0], data[j0 * nx + i1], tx), U.lerp(data[j1 * nx + i0], data[j1 * nx + i1], tx), ty);
        const q = (py * iw + px) * 4;
        if (opt.mask) {
          const ic = Math.min(nx - 1, Math.round(fx)), jc = Math.min(ny - 1, Math.round(fy));
          if (opt.mask[jc * nx + ic]) {
            const hatch = ((px + py) % 10 < 3) ? hatchA : hatchB;
            img.data[q] = hatch; img.data[q + 1] = hatch; img.data[q + 2] = hatch + (isDark() ? 6 : 4); img.data[q + 3] = 255;
            continue;
          }
        }
        if (!isFinite(v)) {
          img.data[q] = nanRGB[0]; img.data[q + 1] = nanRGB[1]; img.data[q + 2] = nanRGB[2]; img.data[q + 3] = 255; continue;
        }
        let c = P.colorAt(cmap, (v - zMin) / Math.max(1e-9, zMax - zMin));
        // V7.4：被探范围独立成图（opt.zone = {grid, dt, only}）—— 语义三色：
        // 红 = 可探测（SNR ≥ DT）、黄 = 临界（DT−6 ≤ SNR < DT）、绿 = 盲区（SNR < DT−6），
        // 与三维切面共用 Sonar.covColor 的跨 12 dB 平滑过渡；分区界限（DT / DT−6）由黑细线勾出；
        // 无数据格（域外 / 海底之下 / 无解）保持底色。
        if (opt.zone && opt.zone.only) {
          const zv = U.lerp(U.lerp(opt.zone.grid[j0 * nx + i0], opt.zone.grid[j0 * nx + i1], tx),
            U.lerp(opt.zone.grid[j1 * nx + i0], opt.zone.grid[j1 * nx + i1], tx), ty);
          const SNm = OAS.Sonar;
          if (isFinite(zv) && zv < opt.zone.dt + 500 && SNm && SNm.covColor) {
            const zc = SNm.covColor(zv, opt.zone.dt);
            c = zc ? [zc[0], zc[1], zc[2]] : nanRGB;
          } else {
            c = nanRGB;   // 无数据（域外 / 海底之下 / 无解）：底色
          }
        }
        img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; img.data[q + 3] = 255;
      }
    }
    oc.putImageData(img, 0, 0);
    // V2.3 关键修复：图像翻转只用于 drawImage 本身，画完立即 restore——
    // 之前翻转变换泄漏到后续矢量绘制（等值线/地形线/overlay 标记），
    // 导致北朝上的水平声场图上所有叠加元素上下镜像（声源标记偏离图案中心的根源）。
    ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    ctx.globalAlpha = alpha;   // V7.5：不透明度只作用于热力图栅格
    if (yAxisDown) ctx.drawImage(off, box.x, box.y);
    else { ctx.translate(0, box.y + box.h); ctx.scale(1, -1); ctx.drawImage(off, box.x, 0); }
    ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    // 等值线（V7.0：ct.dash 可选虚线 —— 探测覆盖边界用）
    if (opt.contours) for (const ct of opt.contours) {
      ctx.strokeStyle = ct.color || t.contour; ctx.lineWidth = ct.width || 1;
      if (ct.dash) ctx.setLineDash(ct.dash);
      for (const s of ct.segs) {
        const X = gx => box.x + gx / Math.max(1, nx - 1) * box.w;
        ctx.beginPath(); ctx.moveTo(X(s.x1), Ygrid(s.y1)); ctx.lineTo(X(s.x2), Ygrid(s.y2)); ctx.stroke();
      }
      if (ct.dash) ctx.setLineDash([]);
    }
    // 海底地形线：先铺「海底以下」的沉积层底色（覆盖掉水下声场），再描地形线
    if (opt.bathy && opt.bathy.length) {
      const XP = p => box.x + (p.x - opt.xMin) / Math.max(1e-9, opt.xMax - opt.xMin) * box.w;
      const YP = p => Yof(p.y);
      if (opt.bathyBelow) {
        const b0 = opt.bathy[0], b1 = opt.bathy[opt.bathy.length - 1];
        ctx.beginPath();
        ctx.moveTo(XP(b0), YP(b0));
        for (let i = 1; i < opt.bathy.length; i++) ctx.lineTo(XP(opt.bathy[i]), YP(opt.bathy[i]));
        ctx.lineTo(XP(b1), box.y + box.h);
        ctx.lineTo(XP(b0), box.y + box.h);
        ctx.closePath();
        ctx.fillStyle = isDark() ? '#241d16' : '#ded6c6';
        if (alpha < 1) ctx.globalAlpha = alpha;   // V7.5：沉积层填充随图幅一起变透明（否则半透明图上留一块实心底）
        ctx.fill();
        ctx.globalAlpha = 1;
        // 沉积层斜纹（表示海底以下不是水体，不参与声场）
        ctx.save(); ctx.clip();
        if (alpha < 1) ctx.globalAlpha = alpha;   // V7.5：沉积层斜纹同样随图幅变淡（否则填充淡了、斜纹还是满强度）
        ctx.strokeStyle = isDark() ? 'rgba(200,170,120,0.14)' : 'rgba(120,100,70,0.16)';
        ctx.lineWidth = 1;
        for (let x = box.x - box.h; x < box.x + box.w + box.h; x += 9) {
          ctx.beginPath(); ctx.moveTo(x, box.y + box.h); ctx.lineTo(x + box.h, box.y); ctx.stroke();
        }
        ctx.restore();
      }
      ctx.beginPath();
      opt.bathy.forEach((p, i) => {
        const X = XP(p), Y = YP(p);
        i === 0 ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y);
      });
      ctx.strokeStyle = t.canvasBg; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = isDark() ? '#f0d9a8' : '#6b5535'; ctx.lineWidth = 1.8; ctx.stroke();
    }
    // 叠加标记（光晕文字，避免被热力色盖住）
    if (opt.overlay) for (const o of opt.overlay) {
      const X = box.x + (o.x - opt.xMin) / Math.max(1e-9, opt.xMax - opt.xMin) * box.w;
      const Y = Yof(o.y);
      ctx.fillStyle = o.color || t.hi; ctx.strokeStyle = t.markerStroke; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(X, Y, 4.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
      if (o.label) {
        ctx.font = SANS(fs - 0.5);
        const right = X + 9 + ctx.measureText(o.label).width > box.x + box.w;
        haloText(ctx, o.label, right ? X - 9 : X + 9, Y + 4, t.text, t.canvasBg, right ? 'right' : 'left');
      }
    }
    ctx.restore();

    const ax = axes(ctx, box, Object.assign({}, opt, { fs, yAxisDown, leftPad: left }));
    const meta = { box, zMin, zMax, xMin: opt.xMin, xMax: opt.xMax, yMin: opt.yMin, yMax: opt.yMax, nx, ny, yAxisDown, data,
      yLabel: opt.yLabel || '', title: opt.title || '',   // V7.2：plotInfo 暴露标题/轴名（分区图与声场图切换断言用）
      alpha,                                              // V7.5：图幅不透明度（冒烟断言 / plotInfo 暴露）
      ticks: { x: ax.xt, y: ax.yt } };

    // 3) 色标（独立右边距，刻度文字左对齐于色条右侧，不与轴名重叠）
    if (showCB) {
      const bx = box.x + box.w + 12, by = box.y, bw = 12, bh = box.h;
      for (let y = 0; y < bh; y++) {
        const c = P.colorAt(cmap, 1 - y / bh);
        ctx.fillStyle = P.rgb(c); ctx.fillRect(bx, by + y, bw, 1);
      }
      ctx.strokeStyle = t.axis; ctx.strokeRect(bx + 0.5, by + 0.5, bw, bh);
      ctx.font = MONO(fs); ctx.fillStyle = t.text; ctx.textAlign = 'left';
      const step = (zMax - zMin) / 4;
      for (let k = 0; k <= 4; k++) {
        const v = U.lerp(zMax, zMin, k / 4);
        const py = by + bh * k / 4;
        ctx.strokeStyle = t.axis; ctx.beginPath(); ctx.moveTo(bx + bw, py); ctx.lineTo(bx + bw + 4, py); ctx.stroke();
        ctx.fillText(fmtTick(v, step), bx + bw + 7, U.clamp(py + 4, by + 10, by + bh - 2));
      }
      if (opt.cbLabel) {
        ctx.save(); ctx.translate(bx + bw + 46, by + bh / 2); ctx.rotate(Math.PI / 2);
        ctx.textAlign = 'center'; ctx.fillStyle = t.text2; ctx.font = SANS(fs);
        ctx.fillText(opt.cbLabel, 0, 0); ctx.restore();
      }
    }
    return meta;
  };
  /** 由热力图元数据反算鼠标处的数据坐标与值（拾取读数） */
  P.pickHeat = function (meta, data, px, py) {
    const { box, nx, ny, yAxisDown } = meta;
    if (px < box.x || px > box.x + box.w || py < box.y || py > box.y + box.h) return null;
    const i = Math.round((px - box.x) / box.w * (nx - 1));
    const jRaw = Math.round((py - box.y) / box.h * (ny - 1));
    const j = yAxisDown ? jRaw : (ny - 1 - jRaw);
    const x = U.lerp(meta.xMin, meta.xMax, i / (nx - 1));
    const y = U.lerp(meta.yMin, meta.yMax, j / (ny - 1));
    return { x, y, v: data[j * nx + i], i, j };
  };

  /* ------------------------------------------------------------ 折线图 */
  /** opt.series: [{x:[],y:[],color,label,width,dash,fill}] */
  P.lines = function (canvas, opt) {
    const t = T();
    const { ctx, w, h } = P.setup(canvas);
    const fs = baseFont(w, h);
    let xMin = opt.xMin, xMax = opt.xMax, yMin = opt.yMin, yMax = opt.yMax;
    if (xMin === undefined || xMax === undefined) {
      xMin = Infinity; xMax = -Infinity;
      for (const s of opt.series) for (const v of s.x) if (isFinite(v)) { xMin = Math.min(xMin, v); xMax = Math.max(xMax, v); }
    }
    if (yMin === undefined || yMax === undefined) {
      yMin = Infinity; yMax = -Infinity;
      for (const s of opt.series) for (const v of s.y) if (isFinite(v)) { yMin = Math.min(yMin, v); yMax = Math.max(yMax, v); }
      const pad = (yMax - yMin) * 0.1 || 1; yMin -= pad; yMax += pad;
    }
    if (!isFinite(xMin) || !isFinite(yMin)) { xMin = 0; xMax = 1; yMin = 0; yMax = 1; }
    if (xMax === xMin) xMax = xMin + 1;
    if (yMax === yMin) yMax = yMin + 1;

    const top = 26, bottom = 46;
    const boxH = Math.max(30, h - top - bottom);
    const left = leftMarginFor(ctx, yMin, yMax, boxH, opt.fmtY, fs);
    const box = { x: left, y: top, w: Math.max(40, w - left - 18), h: boxH };
    axes(ctx, box, { xMin, xMax, yMin, yMax, fs, title: opt.title, subtitle: opt.subtitle, xLabel: opt.xLabel, yLabel: opt.yLabel, fmtX: opt.fmtX, fmtY: opt.fmtY, leftPad: left });

    ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    for (const s of opt.series) {
      ctx.strokeStyle = s.color || t.wave; ctx.lineWidth = s.width || 1.6;
      ctx.lineJoin = 'round';
      if (s.dash) ctx.setLineDash(s.dash); else ctx.setLineDash([]);
      ctx.beginPath();
      const n = Math.min(s.x.length, s.y.length);
      // V2.5：长记录（信号级接收波形可达数十万样点）按桶 min/max 降采样 ——
      // 每桶保留首点与极值对，既防 canvas 卡顿，又保证峰值不因欠采样丢失。
      const maxPts = Math.max(600, box.w * 3);
      if (n > maxPts) {
        const bucket = Math.ceil(n / maxPts);
        for (let i = 0; i < n; i += bucket) {
          const e = Math.min(n, i + bucket);
          let mn = s.y[i], mx = s.y[i], mnAt = i, mxAt = i;
          for (let j = i + 1; j < e; j++) { const v = s.y[j]; if (v < mn) { mn = v; mnAt = j; } if (v > mx) { mx = v; mxAt = j; } }
          const X0 = box.x + (s.x[i] - xMin) / Math.max(1e-9, xMax - xMin) * box.w;
          const Y = v => box.y + box.h - (v - yMin) / Math.max(1e-9, yMax - yMin) * box.h;
          i === 0 ? ctx.moveTo(X0, Y(s.y[i])) : ctx.lineTo(X0, Y(s.y[i]));
          const a = Math.min(mnAt, mxAt), b = Math.max(mnAt, mxAt);
          ctx.lineTo(box.x + (s.x[a] - xMin) / Math.max(1e-9, xMax - xMin) * box.w, Y(s.y[a]));
          if (b !== a) ctx.lineTo(box.x + (s.x[b] - xMin) / Math.max(1e-9, xMax - xMin) * box.w, Y(s.y[b]));
          const last = e - 1;
          if (last !== a && last !== b) ctx.lineTo(box.x + (s.x[last] - xMin) / Math.max(1e-9, xMax - xMin) * box.w, Y(s.y[last]));
        }
      } else {
        for (let i = 0; i < n; i++) {
          const X = box.x + (s.x[i] - xMin) / Math.max(1e-9, xMax - xMin) * box.w;
          const Y = box.y + box.h - (s.y[i] - yMin) / Math.max(1e-9, yMax - yMin) * box.h;
          i === 0 ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y);
        }
      }
      ctx.stroke();
      if (s.fill && n > 1) {
        ctx.lineTo(box.x + (s.x[n - 1] - xMin) / Math.max(1e-9, xMax - xMin) * box.w, box.y + box.h);
        ctx.lineTo(box.x, box.y + box.h); ctx.closePath();
        ctx.fillStyle = s.fill; ctx.fill();
      }
    }
    ctx.setLineDash([]); ctx.restore();

    // 图例：右上角半透明底衬，避免压住曲线看不清
    if (opt.legend !== false) {
      const items = opt.series.filter(s => s.label);
      if (items.length) {
        ctx.font = SANS(fs - 0.5);
        const padX = 8, rowH = 17;
        const tw = items.reduce((m, s) => Math.max(m, ctx.measureText(s.label).width), 0);
        const bw = Math.min(box.w - 12, tw + 34), bh = items.length * rowH + 8;
        const bx = box.x + box.w - bw - 8, by = box.y + 8;
        ctx.fillStyle = isDark() ? 'rgba(17,27,37,0.86)' : 'rgba(255,255,255,0.90)';
        ctx.strokeStyle = t.line; ctx.lineWidth = 1;
        ctx.beginPath();
        if (ctx.roundRect) { ctx.roundRect(bx, by, bw, bh, 3); ctx.fill(); ctx.stroke(); }
        else { ctx.rect(bx, by, bw, bh); ctx.fill(); ctx.stroke(); }
        items.forEach((s, i) => {
          const ly = by + 14 + i * rowH;
          ctx.strokeStyle = s.color || t.wave; ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.moveTo(bx + padX, ly - 4); ctx.lineTo(bx + padX + 14, ly - 4); ctx.stroke();
          ctx.fillStyle = t.text; ctx.textAlign = 'left'; ctx.fillText(s.label, bx + padX + 19, ly);
        });
      }
    }
    return { box, xMin, xMax, yMin, yMax, yLabel: opt.yLabel || '', nSeries: opt.series.length, series: opt.series };
  };

  /* --------------------------------------------------- 离散杆图（到达结构） */
  P.stems = function (canvas, opt) {
    const t = T();
    const { ctx, w, h } = P.setup(canvas);
    const fs = baseFont(w, h);
    const items = opt.items || [];
    const xMin = opt.xMin !== undefined ? opt.xMin : 0;
    const xMax = opt.xMax !== undefined ? opt.xMax : Math.max(0.01, ...items.map(i => i.x)) * 1.15;
    const yMin = opt.yMin !== undefined ? opt.yMin : Math.min(0, ...items.map(i => i.y)) - 3;
    const yMax = opt.yMax !== undefined ? opt.yMax : Math.max(...items.map(i => i.y), 0) + 5;
    const top = 26, bottom = 46;
    const boxH = Math.max(30, h - top - bottom);
    const left = leftMarginFor(ctx, yMin, yMax, boxH, opt.fmtY, fs);
    const box = { x: left, y: top, w: Math.max(40, w - left - 18), h: boxH };
    axes(ctx, box, { xMin, xMax, yMin, yMax, fs, title: opt.title, subtitle: opt.subtitle, xLabel: opt.xLabel, yLabel: opt.yLabel, fmtX: opt.fmtX, fmtY: opt.fmtY, leftPad: left });

    ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    const Y0 = box.y + box.h - (0 - yMin) / Math.max(1e-9, yMax - yMin) * box.h;
    // 标注只给最强的若干条，避免文字糊成一片
    const ranked = items.map((it, i) => ({ it, i })).sort((a, b) => b.it.y - a.it.y).slice(0, 6).map(o => o.i);
    items.forEach((it, idx) => {
      const X = box.x + (it.x - xMin) / Math.max(1e-9, xMax - xMin) * box.w;
      const Y = box.y + box.h - (it.y - yMin) / Math.max(1e-9, yMax - yMin) * box.h;
      ctx.strokeStyle = it.color || t.wave; ctx.lineWidth = 1.8; ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.moveTo(X, Y0); ctx.lineTo(X, Y); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = it.color || t.wave; ctx.beginPath(); ctx.arc(X, Y, 3, 0, 2 * Math.PI); ctx.fill();
      if (it.label && ranked.indexOf(idx) >= 0) {
        ctx.font = MONO(fs - 1);
        haloText(ctx, it.label, X, Y - 9, t.text, t.canvasBg, 'center');
      }
    });
    ctx.restore();
    return { box, xMin, xMax, yMin, yMax, yLabel: opt.yLabel || '', nItems: items.length };
  };

  /* ----------------------------------------------------------- 时频图 */
  P.spectrogram = function (canvas, opt, cmap) {
    const { mat, times, freq } = opt;
    const nT = mat.length, nF = mat[0] ? mat[0].length : 1;
    let zMin = Infinity, zMax = -Infinity;
    for (const row of mat) for (const v of row) if (isFinite(v)) { zMin = Math.min(zMin, v); zMax = Math.max(zMax, v); }
    if (!isFinite(zMin)) { zMin = 0; zMax = 1; }
    if (zMax - zMin < 1) zMax = zMin + 1;
    const data = new Float32Array(nT * nF);
    for (let t = 0; t < nT; t++) for (let f = 0; f < nF; f++) data[t * nF + f] = mat[t][f];
    return P.heatmap(canvas, {
      data, nx: nT, ny: nF,
      xMin: times[0] || 0, xMax: times[nT - 1] || 1,
      yMin: freq[0] || 0, yMax: freq[nF - 1] || 1,
      zMin: zMin, zMax: zMax, cmap: cmap || 'turbo',
      title: opt.title || '短时傅里叶变换 STFT 时频图',
      subtitle: opt.subtitle,                       // V6.6：显示的是哪一路（合成 / 某声源）
      xLabel: '时间 (s)', yLabel: '频率 (Hz)', cbLabel: '幅度 (dB)'
    });
  };

  /* -------------------------------------------------------- 剖面图（深度向下） */
  /** opt: {series:[{z:[],v:[],color,label,width}], title, xLabel, yLabel, zMax} */
  P.profileChart = function (canvas, opt) {
    const t = T();
    const { ctx, w, h } = P.setup(canvas);
    const fs = baseFont(w, h);
    const zMax = opt.zMax || Math.max(...opt.series.map(s => s.z[s.z.length - 1])) || 1;
    let vMin = Infinity, vMax = -Infinity;
    for (const s of opt.series) for (const v of s.v) if (isFinite(v)) { vMin = Math.min(vMin, v); vMax = Math.max(vMax, v); }
    if (!isFinite(vMin)) { vMin = 0; vMax = 1; }
    const pad = (vMax - vMin) * 0.12 || 1; vMin -= pad; vMax += pad;

    const top = 26, bottom = 46;
    const boxH = Math.max(30, h - top - bottom);
    const left = leftMarginFor(ctx, 0, zMax, boxH, v => U.fmt(v, 0), fs);
    const box = { x: left, y: top, w: Math.max(40, w - left - 20), h: boxH };
    axes(ctx, box, {
      xMin: vMin, xMax: vMax, yMin: 0, yMax: zMax, yAxisDown: true, fs,
      title: opt.title, subtitle: opt.subtitle, xLabel: opt.xLabel || '声速 (m/s)',
      yLabel: opt.yLabel || '深度 (m)', leftPad: left,
      fmtX: opt.fmtX || ((v, st) => fmtTick(v, st)), fmtY: v => U.fmt(v, 0)
    });
    ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    for (const s of opt.series) {
      ctx.strokeStyle = s.color || t.accent; ctx.lineWidth = s.width || 2;
      ctx.beginPath();
      s.z.forEach((zz, i) => {
        const X = box.x + (s.v[i] - vMin) / Math.max(1e-9, vMax - vMin) * box.w;
        const Y = box.y + zz / Math.max(1e-9, zMax) * box.h;
        i === 0 ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y);
      });
      ctx.stroke();
    }
    ctx.restore();
    // 图例（底部左侧，独立于曲线）
    if (opt.legend !== false && opt.series.length > 1) {
      ctx.font = SANS(fs - 0.5);
      let lx = box.x + 10;
      const ly = box.y + box.h - 10;
      for (const s of opt.series) {
        if (!s.label) continue;
        ctx.strokeStyle = s.color; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(lx, ly - 4); ctx.lineTo(lx + 14, ly - 4); ctx.stroke();
        ctx.fillStyle = t.text; ctx.textAlign = 'left'; ctx.fillText(s.label, lx + 19, ly);
        lx += 26 + ctx.measureText(s.label).width + 12;
        if (lx > box.x + box.w - 60) break;
      }
    }
    return { box, vMin, vMax, zMax };
  };

  /* ------------------------------------------------------------ 地图底图 */
  /**
   * 等经纬度 1:1 投影：1° 经差 == 1° 纬差 的像素长度（不拉伸地理形状）。
   * 传入 bbox 若与画布纵横比不符，则围绕中心扩展视窗（必要时扩展纬度/经度），
   * 扩展结果写入返回的 info.bbox，拾取坐标必须使用该有效 bbox。
   * opt: {bbox, level, samples, selection, sources, receivers, drawing, title}
   */
  /* V3.1：纬度硬边界（极区无有效海区，且上下不允许无限滑动） */
  const POLAR_LAT = 85;
  /**
   * V3.1 改动：经度**不再夹在 ±180**——地图可东西向环绕（地球是圆的），
   * 视窗经度允许越界（如 [150°E, 510°E]），绘制时把同一份地理数据按 ±360° 平移复制。
   * 纬度仍严格夹在 ±POLAR_LAT，且夹紧后重新配平经度以维持 1:1。
   */
  function fitEqualAspect(bb, w, h, pad) {
    const aw = Math.max(40, w - 2 * pad), ah = Math.max(40, h - 2 * pad);
    const target = aw / ah;
    let lonSpan = Math.max(0.5, bb[2] - bb[0]), latSpan = Math.max(0.5, bb[3] - bb[1]);
    // 扩较小的一维到目标纵横比（等经纬度 1:1，地理形状不拉伸）
    if (lonSpan / latSpan < target) lonSpan = latSpan * target; else latSpan = lonSpan / target;
    if (lonSpan > 360) { lonSpan = 360; latSpan = lonSpan / target; }
    if (latSpan > 2 * POLAR_LAT) { latSpan = 2 * POLAR_LAT; lonSpan = latSpan * target; }
    if (lonSpan > 360) lonSpan = 360;
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    let x0 = cx - lonSpan / 2, x1 = cx + lonSpan / 2;
    let y0 = cy - latSpan / 2, y1 = cy + latSpan / 2;
    if (y0 < -POLAR_LAT) { y1 += -POLAR_LAT - y0; y0 = -POLAR_LAT; }
    if (y1 > POLAR_LAT) { y0 -= y1 - POLAR_LAT; y1 = POLAR_LAT; }
    return [x0, y0, x1, y1];
  }

  /* ---------- V3.1：海岸线 Path2D 缓存（度坐标，绘制时一次性仿射变换） ----------
   * 原实现每帧对每个环逐点 clip + lineTo（数万点 × 每次拖动），单帧 ~240 ms。
   * 改为：首次把整个 level 的海岸线编译成一条 Path2D（坐标为经纬度「度」），
   * 之后每帧只做 save → transform → fill/stroke → restore，光栅化交给浏览器内部缓存。
   */
  const _pathCache = Object.create(null);
  function coastPath(level) {
    // V3.1：精细环（1:10m，8.2 MB）懒加载。未到位时先按粗环画，避免脏缓存；
    //       分卷到位后由 G.onCoastFineReady 触发一次重绘，精细环自然接上。
    if (level === 'fine' && OAS.Geo && OAS.Geo.coastFineReady && !OAS.Geo.coastFineReady()) level = 'coarse';
    if (_pathCache[level]) return _pathCache[level];
    const src = ((OAS.Geo && OAS.Geo.coast()) || {})[level] || [];
    const path = new Path2D();
    for (const flat of src) {
      let prevLon = null, open = false;
      for (let i = 0; i + 1 < flat.length; i += 2) {
        const lon = flat[i], lat = flat[i + 1];
        // 原始环在日界线处被切开，此处仍按跳变分段，避免横贯全球的假边
        if (prevLon !== null && Math.abs(lon - prevLon) > 180) open = false;
        if (!open) { path.moveTo(lon, lat); open = true; } else { path.lineTo(lon, lat); }
        prevLon = lon;
      }
      path.closePath();
    }
    _pathCache[level] = path;
    return path;
  }
  /** 视野跨度 → 海岸线精度档（30° 内用 1:10m，更远用 1:110m）
   *  V3.1：需要精细档但分卷未到位时，先返回粗档并触发后台加载（到位后重绘一次） */
  function pickCoastLevel(span) {
    if (span > 30) return 'coarse';
    if (OAS.Geo && OAS.Geo.coastFineReady && !OAS.Geo.coastFineReady()) {
      OAS.Geo.ensureCoastFine(function (ok) {
        if (ok && OAS.Geo.onCoastFineReady) { try { OAS.Geo.onCoastFineReady(); } catch (e) { } }
      });
      return 'coarse';
    }
    return 'fine';
  }
  /** V3.1：经度环绕 —— 返回使 [x0,x1] 的副本与视窗相交的所有 ±360k 偏移量 */
  function wrapOffsets(x0, x1, bb) {
    const out = [];
    const kmin = Math.floor((bb[0] - 180) / 360) - 1, kmax = Math.ceil((bb[2] + 180) / 360) + 1;
    for (let k = kmin; k <= kmax; k++) {
      const d = k * 360;
      if (x1 + d < bb[0] || x0 + d > bb[2]) continue;
      out.push(d);
    }
    return out.length ? out : [0];
  }

  P.map = function (canvas, opt) {
    const t = T();
    const { ctx, w, h } = P.setup(canvas);
    const fs = baseFont(w, h);
    const pad = Math.max(14, Math.round(Math.min(w, h) * 0.045));
    const bb = fitEqualAspect(opt.bbox || [-180, -60, 180, 80], w, h, pad);
    // 海洋底色
    ctx.fillStyle = t.sea; ctx.fillRect(0, 0, w, h);

    const X = lon => pad + (lon - bb[0]) / (bb[2] - bb[0]) * (w - 2 * pad);
    const Y = lat => h - pad - (lat - bb[1]) / (bb[3] - bb[1]) * (h - 2 * pad);

    // 经纬网：步长按视野自适应（全球到 0.005° 共 16 级），约 6–8 条
    const spanLon = bb[2] - bb[0], spanLat = bb[3] - bb[1];
    const cands = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90];
    const pickStep = span => {
      for (const s of cands) if (span / s <= 8) return s;
      return 90;
    };
    const stepLon = pickStep(spanLon), stepLat = pickStep(spanLat);
    const dec = st => st >= 1 ? 0 : st >= 0.1 ? 1 : st >= 0.02 ? 2 : 3;
    const fmtDeg = (v, st) => {
      const d = dec(st);
      const s = v.toFixed(d);
      return (s === '-' + (0).toFixed(d) ? (0).toFixed(d) : s) + '°';
    };
    ctx.strokeStyle = t.seaLine; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    ctx.font = MONO(fs - 1); ctx.fillStyle = t.text2;
    for (let lon = Math.ceil(bb[0] / stepLon) * stepLon; lon <= bb[2]; lon += stepLon) {
      const px = X(lon);
      ctx.beginPath(); ctx.moveTo(px, pad); ctx.lineTo(px, h - pad); ctx.stroke();
      // V3.1：标注取环绕归一化经度（视窗越过 ±180° 时 300° 显示为 -60°）
      const lonN = ((lon + 180) % 360 + 360) % 360 - 180;
      ctx.textAlign = 'center'; ctx.fillText(fmtDeg(lonN, stepLon), px, pad - 6 > 10 ? pad - 6 : 12);
    }
    for (let lat = Math.ceil(bb[1] / stepLat) * stepLat; lat <= bb[3]; lat += stepLat) {
      const py = Y(lat);
      ctx.beginPath(); ctx.moveTo(pad, py); ctx.lineTo(w - pad, py); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillText(fmtDeg(lat, stepLat), 5, py - 4);
    }
    ctx.setLineDash([]);
    // 赤道
    if (bb[1] < 0 && bb[3] > 0) { ctx.strokeStyle = t.axis; ctx.setLineDash([2, 5]); ctx.beginPath(); ctx.moveTo(pad, Y(0)); ctx.lineTo(w - pad, Y(0)); ctx.stroke(); ctx.setLineDash([]); }

    // 陆地轮廓（V3.1）：Path2D 度坐标 + 仿射变换，按 ±360° 平移复制实现经度环绕
    const kx = (w - 2 * pad) / (bb[2] - bb[0]), ky = (h - 2 * pad) / (bb[3] - bb[1]);
    let coastLv = opt.level === 'coarse' || opt.level === 'fine' ? opt.level : pickCoastLevel(bb[2] - bb[0]);
    if (coastLv === 'fine' && OAS.Geo && OAS.Geo.coastFineReady && !OAS.Geo.coastFineReady()) {
      OAS.Geo.ensureCoastFine(function (ok) {
        if (ok && OAS.Geo.onCoastFineReady) { try { OAS.Geo.onCoastFineReady(); } catch (e) { } }
      });
      coastLv = 'coarse';
    }
    const pathLand = coastPath(coastLv);
    const reps = Math.ceil((bb[2] - bb[0]) / 360) + 1;
    ctx.save();
    ctx.beginPath(); ctx.rect(pad, pad, w - 2 * pad, h - 2 * pad); ctx.clip();
    ctx.fillStyle = t.land; ctx.strokeStyle = t.landLine; ctx.lineJoin = 'round';
    for (let r = -1; r <= reps; r++) {
      const off = r * 360;
      if (-180 + off > bb[2] || 180 + off < bb[0]) continue;   // 该周期不与视窗相交
      ctx.save();
      ctx.transform(kx, 0, 0, -ky, pad + (off - bb[0]) * kx, h - pad + bb[1] * ky);
      ctx.lineWidth = 0.9 / kx;
      ctx.fill(pathLand, 'evenodd');
      ctx.stroke(pathLand);
      ctx.restore();
    }
    ctx.restore();

    // 内置 GEBCO 样本框：只画视窗内的、够大的；标签做避让，避免放大后糊成一片
    // V3.0：15″ 原始精度海域（fine 层全分辨率）用金色实线粗框显眼标识，
    //       其余（30″/1′ 全覆盖分卷）保持细虚线；图例标注最高精度数据范围
    const labelBoxes = [];
    const hiColor = isDark() ? '#ffd166' : '#a06a00';
    ctx.save();
    ctx.beginPath(); ctx.rect(pad, pad, w - 2 * pad, h - 2 * pad); ctx.clip();
    for (const s of opt.samples || []) {
      const b = s.bbox;
      if (b[3] < bb[1] || b[1] > bb[3]) continue;
      for (const off of wrapOffsets(b[0], b[2], bb)) {
        const x0 = X(b[0] + off), x1 = X(b[2] + off), y0 = Y(b[3]), y1 = Y(b[1]);
        const bw = x1 - x0, bh = y1 - y0;
        if (bw < 6 || bh < 4) continue;
        const hiRes = (s.res || 0) <= 15;   // 15″ 原始精度（最高精度层）
        if (hiRes) {
          ctx.strokeStyle = hiColor; ctx.lineWidth = 2; ctx.setLineDash([]);
          ctx.strokeRect(x0, y0, bw, bh);
          ctx.fillStyle = isDark() ? 'rgba(255,209,102,0.10)' : 'rgba(160,106,0,0.08)';
          ctx.fillRect(x0, y0, bw, bh);
        } else {
          ctx.strokeStyle = t.accent; ctx.lineWidth = 1.2; ctx.setLineDash([5, 3]);
          ctx.strokeRect(x0, y0, bw, bh);
          ctx.setLineDash([]);
          if (bw > 26 && bh > 16) { ctx.fillStyle = t.accentFill; ctx.fillRect(x0, y0, bw, bh); }
        }
        if (bw < 52 || bh < 14) continue;               // 太小则不标名，避免文字堆叠
        const label = hiRes ? '15″ ' + s.name : s.name;
        ctx.font = SANS(fs - 1.5);
        const tw = ctx.measureText(label).width;
        const lx = (x0 + x1) / 2, ly = Math.max(pad + 12, y0 - 4);
        const rect = { x: lx - tw / 2 - 4, y: ly - 11, w: tw + 8, h: 14 };
        if (labelBoxes.some(o => !(rect.x > o.x + o.w || rect.x + rect.w < o.x || rect.y > o.y + o.h || rect.y + rect.h < o.y))) continue;
        labelBoxes.push(rect);
        ctx.fillStyle = isDark() ? 'rgba(17,27,37,0.78)' : 'rgba(255,255,255,0.82)';
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.textAlign = 'center'; ctx.fillStyle = hiRes ? hiColor : t.accent2; ctx.fillText(label, lx, ly);
      }
    }
    ctx.restore();
    // V3.0：最高精度数据图例（左上，投影说明下方）
    ctx.font = MONO(fs - 1.5);
    {
      const legend = '□ 金色实线框 = 15″ 原始精度海域（GEBCO_2026 全分辨率）';
      const tw2 = ctx.measureText(legend).width;
      const lx2 = pad + 2, ly2 = pad + 36;
      ctx.fillStyle = isDark() ? 'rgba(17,27,37,0.72)' : 'rgba(255,255,255,0.78)';
      ctx.fillRect(lx2 - 3, ly2 - 11, tw2 + 8, 15);
      ctx.strokeStyle = hiColor; ctx.lineWidth = 2;
      ctx.strokeRect(lx2, ly2 - 8, 11, 8);
      ctx.textAlign = 'left'; ctx.fillStyle = t.text2;
      ctx.fillText(legend, lx2 + 17, ly2);
    }
    // 当前选中区域
    if (opt.selection) {
      const sel = opt.selection;
      ctx.strokeStyle = t.hi; ctx.fillStyle = isDark() ? 'rgba(232,121,106,0.22)' : 'rgba(192,57,43,0.14)'; ctx.lineWidth = 2;
      if (sel.type === 'rect' && sel.rect) {
        const b = sel.rect;
        for (const off of wrapOffsets(b[0], b[2], bb)) {
          const rx0 = X(b[0] + off), rx1 = X(b[2] + off), ry0 = Y(b[3]), ry1 = Y(b[1]);
          ctx.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
          ctx.strokeRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
        }
      }
    }
    // V1.4：当前声场切面在地图上的平面迹线（与核心板块的切面联动）
    if (opt.sliceLine && opt.sliceLine.a && opt.sliceLine.b) {
      const P0 = opt.sliceLine.a, P1 = opt.sliceLine.b, an = opt.sliceLine.anchor;
      const px = p => (p && p.lon !== undefined) ? [p.lon, p.lat] : p;   // 兼容 {lon,lat} 与 [lon,lat]
      const a = px(P0), b = px(P1), anc = px(an);
      ctx.strokeStyle = '#e056c1'; ctx.lineWidth = 2; ctx.setLineDash([7, 4]);
      ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.stroke();
      ctx.setLineDash([]);
      // 两端点
      ctx.fillStyle = '#e056c1';
      for (const p of [a, b]) { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), 3, 0, 7); ctx.fill(); }
      if (anc) {
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#e056c1'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(X(anc[0]), Y(anc[1]), 4.5, 0, 7); ctx.fill(); ctx.stroke();
        ctx.font = SANS(fs - 1.5); ctx.textAlign = 'left';
        haloText(ctx, '切面', X(anc[0]) + 7, Y(anc[1]) - 6, '#e056c1', t.sea);
      }
    }
    // 声源 / 接收标记（V3.1：按 ±360° 副本绘制，环绕视图下两侧都可见）
    for (const s of opt.sources || []) {
      if (s.enabled === false) continue;
      for (const off of wrapOffsets(s.lon, s.lon, bb)) {
        const px = X(s.lon + off), py = Y(s.lat);
        ctx.fillStyle = t.hi; ctx.strokeStyle = t.markerStroke; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(px, py, 5.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
        ctx.font = SANS(fs - 1);
        haloText(ctx, s.name, px + 9, py + 4, t.ink, t.sea);
      }
    }
    for (const r of opt.receivers || []) {
      for (const off of wrapOffsets(r.lon, r.lon, bb)) {
        const px = X(r.lon + off), py = Y(r.lat);
        ctx.fillStyle = t.ok; ctx.strokeStyle = t.markerStroke; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.rect(px - 4.5, py - 4.5, 9, 9); ctx.fill(); ctx.stroke();
        ctx.font = SANS(fs - 1);
        haloText(ctx, r.name, px + 9, py + 4, t.ink, t.sea);
      }
    }

    // 比例尺（按视窗中心纬度校正经度方向的真实距离）
    const midLat = Math.abs((bb[1] + bb[3]) / 2);
    const kmPerDegLon = 111.32 * Math.cos(U.deg2rad(midLat));
    const pxPerKm = (w - 2 * pad) / ((bb[2] - bb[0]) * kmPerDegLon);
    let scaleKm = 1000;
    for (const c of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]) {
      if (c * pxPerKm <= 190) scaleKm = c;
    }
    const sx = pad + 4, sy = h - pad - 8;
    ctx.strokeStyle = t.ink; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + scaleKm * pxPerKm, sy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(sx, sy - 5); ctx.lineTo(sx, sy + 5);
    ctx.moveTo(sx + scaleKm * pxPerKm, sy - 5); ctx.lineTo(sx + scaleKm * pxPerKm, sy + 5); ctx.stroke();
    ctx.font = MONO(fs - 1); ctx.fillStyle = t.text; ctx.textAlign = 'left';
    haloText(ctx, '≈ ' + (scaleKm >= 1 ? scaleKm + ' km' : scaleKm * 1000 + ' m'), sx, sy - 10, t.text, t.sea);

    // 左上角图名 + 投影说明（板面加宽加高后需要明确的“我在看什么”）
    ctx.textAlign = 'left';
    ctx.font = BOLD(fs + 1.5); ctx.fillStyle = t.accent2;
    haloText(ctx, opt.title || '世界地图', pad + 2, pad + 4, t.accent2, t.sea);
    ctx.font = MONO(fs - 1.5); ctx.fillStyle = t.text2;
    haloText(ctx, '等经纬度 1:1 投影 · ' + U.fmt(bb[0], 2) + '~' + U.fmt(bb[2], 2) + '°E / ' +
      U.fmt(bb[1], 2) + '~' + U.fmt(bb[3], 2) + '°N', pad + 2, pad + 20, t.text2, t.sea);

    // 指北针（右下）
    const nx0 = w - pad - 18, ny0 = pad + 26;
    ctx.strokeStyle = t.text2; ctx.lineWidth = 1.4; ctx.fillStyle = t.text2;
    ctx.beginPath(); ctx.moveTo(nx0, ny0 - 16); ctx.lineTo(nx0 - 6, ny0 + 2); ctx.lineTo(nx0, ny0 - 2); ctx.lineTo(nx0 + 6, ny0 + 2); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.font = MONO(fs - 2); ctx.textAlign = 'center'; ctx.fillText('N', nx0, ny0 - 20);

    return { X, Y, bbox: bb, w, h, pad };
  };
  P.mapPick = function (mapInfo, px, py) {
    const { bbox, w, h, pad } = mapInfo;
    const lonRaw = bbox[0] + (px - pad) / Math.max(1, w - 2 * pad) * (bbox[2] - bbox[0]);
    // V3.1：视窗可跨 ±180°，拾取时归一化到 [-180,180)；lonRaw 保留连续值供拖动/框选判跨线
    const lon = ((lonRaw + 180) % 360 + 360) % 360 - 180;
    return { lon,
             lonRaw,
             lat: bbox[1] + (h - pad - py) / Math.max(1, h - 2 * pad) * (bbox[3] - bbox[1]) };
  };

  /* ---------------------------------------------------------- 方位谱 */
  P.bearing = function (canvas, opt) {
    const t = T();
    const { ctx, w, h } = P.setup(canvas);
    const fs = baseFont(w, h);
    const cx = w / 2, cy = h / 2 + 8, R = Math.min(w, h) / 2 - 42;
    ctx.font = MONO(fs - 1.5);
    for (let a = 0; a < 360; a += 30) {
      const th = U.deg2rad(a - 90);
      ctx.strokeStyle = t.grid; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + R * Math.cos(th), cy + R * Math.sin(th)); ctx.stroke();
      ctx.fillStyle = t.text2; ctx.textAlign = 'center';
      ctx.fillText(a + '°', cx + (R + 20) * Math.cos(th), cy + (R + 20) * Math.sin(th) + 4);
    }
    ctx.strokeStyle = t.grid;
    for (let rr = 0.33; rr <= 1.001; rr += 0.33) { ctx.beginPath(); ctx.arc(cx, cy, R * rr, 0, 2 * Math.PI); ctx.stroke(); }
    const az = opt.azimuths, p = opt.powerDB;
    let mn = Math.min(...p), mx = Math.max(...p);
    if (!isFinite(mn)) mn = -40; if (mx - mn < 1) mx = mn + 1;
    ctx.beginPath();
    for (let i = 0; i < az.length; i++) {
      const th = U.deg2rad(az[i] - 90);
      const v = 0.12 + 0.88 * U.clamp((p[i] - mn) / (mx - mn), 0, 1);
      const px = cx + R * v * Math.cos(th), py = cy + R * v * Math.sin(th);
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fillStyle = t.accentFill; ctx.fill();
    ctx.strokeStyle = t.accent; ctx.lineWidth = 2; ctx.stroke();
    // 峰值方向标注
    let imax = 0; for (let i = 1; i < p.length; i++) if (p[i] > p[imax]) imax = i;
    const thm = U.deg2rad(az[imax] - 90);
    ctx.setLineDash([4, 3]); ctx.strokeStyle = t.ok; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + R * Math.cos(thm), cy + R * Math.sin(thm)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = BOLD(fs + 1); ctx.textAlign = 'left';
    ctx.fillStyle = t.text; ctx.fillText(opt.title || 'CBF 方位谱', 12, 22);
    ctx.font = MONO(fs - 1); ctx.fillStyle = t.text2;
    ctx.fillText('峰值 ' + U.fmt(mx, 1) + ' dB @ ' + U.fmt(az[imax], 0) + '°', 12, 40);
    return { cx, cy, R };
  };

  P.heatmapMatrix = function (canvas, mat, opt) {
    const nT = mat.length, nF = mat[0] ? mat[0].length : 1;
    const data = new Float32Array(nT * nF);
    let zMin = Infinity, zMax = -Infinity;
    for (let t = 0; t < nT; t++) for (let f = 0; f < nF; f++) { const v = mat[t][f]; data[t * nF + f] = v; if (isFinite(v)) { zMin = Math.min(zMin, v); zMax = Math.max(zMax, v); } }
    return P.heatmap(canvas, Object.assign({
      data, nx: nT, ny: nF, zMin, zMax,
      xMin: opt.times ? opt.times[0] : 0, xMax: opt.times ? opt.times[nT - 1] : nT,
      yMin: opt.azimuths ? opt.azimuths[0] : 0, yMax: opt.azimuths ? opt.azimuths[nF - 1] : nF,
      cmap: 'turbo', xLabel: '时间 (s)', yLabel: '方位 (°)', cbLabel: '相对功率 (dB)'
    }, opt));
  };

  OAS.Plot = P;
})(window.OAS);
