/* ============================================================================
 * kb-module.js —— V8.0 新增「基础知识」模块
 *
 * 定位：面向教学与自学的海洋声传播知识库，**完全独立于仿真参数**
 *   · 本模块只读 ST 之外的数据表（Env 底质库 / Wenz 噪声表 / Thorp 公式），
 *     自带一套"实验室"参数（KB.state.labs），改它不会动 ST 里的任何仿真量；
 *   · 也不被 ST 改动影响 —— 换个海区、跑一次仿真，知识曲线照旧。
 *
 * 版面：左侧章节树（TOC）+ 右侧滚动阅读区（正文 / 公式 / 互动实验室 / 图）
 *   互动实验室统一由 defLab() 声明：滑条 + 画布 + 实时读数，
 *   拖动滑条 → 只重画该画布（rAF 合并），不触发任何仿真计算。
 *
 * 章节：① 绪论与基本量  ② 海洋环境的影响  ③ 海洋地形的影响
 *       ④ 传播算法（含公式推导）  ⑤ 传播损失与声呐方程  ⑥ 附录
 * ==========================================================================*/
(function (OAS) {
  'use strict';

  var U = OAS.util, P = OAS.Plot;
  var KB = OAS.KB = { version: '1.0.0' };

  function T() { return OAS.Theme.tokens(); }
  var DEG = Math.PI / 180, R2D = 180 / Math.PI;
  function clamp(v, a, b) { return U.clamp(v, a, b); }

  /* ======================================================================
   * 零、排版与公式小工具
   *   本模块不引外部公式库（须能 file:// 双击离线运行），公式全部用
   *   HTML+CSS 直排：.kb-eq 块居中 + 右侧公式号；.fr 分数；<i> 斜体变量。
   * ====================================================================*/
  /** 分式：分子 / 分母 */
  function fr(a, b) { return '<span class="fr"><span class="nu">' + a + '</span><span class="de">' + b + '</span></span>'; }
  /** 公式块：eq('2-3', '<i>c</i> = …') */
  function eq(n, s) { return '<div class="kb-eq"><span class="eqb">' + s + '</span><span class="eqn">(' + n + ')</span></div>'; }
  /** 正文里的 **粗体**（写内容时比手写 <b> 省事；只在本模块内生效） */
  function md(s) { return String(s).replace(/\*\*([^*<]+?)\*\*/g, '<b>$1</b>'); }
  /** 行内公式（用于正文） */
  function im(s) { return '<span class="kb-ieq">' + s + '</span>'; }
  /** 二级 / 三级标题（自动编号显示，锚点由 mount 时补齐） */
  function h2(id, s) { return '<h2 class="kb-h2" id="kb-' + id + '">' + s + '</h2>'; }
  function h3(id, s) { return '<h3 class="kb-h3" id="kb-' + id + '">' + s + '</h3>'; }
  function p(s) { return '<p class="kb-p">' + s + '</p>'; }
  function note(s) { return '<div class="kb-note">' + s + '</div>'; }
  function warn(s) { return '<div class="kb-warn">' + s + '</div>'; }
  function fig(s) { return '<div class="kb-fig">' + s + '</div>'; }
  function cap(s) { return '<div class="kb-cap">' + s + '</div>'; }
  function ul(items) { return '<ul class="kb-ul">' + items.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'; }
  function table(head, rows, cls) {
    return '<table class="kb-table' + (cls ? ' ' + cls : '') + '"><thead><tr>' +
      head.map(function (h) { return '<th>' + h + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.map(function (r) {
        return '<tr>' + r.map(function (c, i) { return (i === 0 ? '<th>' : '<td>') + c + (i === 0 ? '</th>' : '</td>'); }).join('') + '</tr>';
      }).join('') + '</tbody></table>';
  }

  /* ======================================================================
   * 一、通用绘图小工具（只服务本模块，不影响 Plot 既有管线）
   * ====================================================================*/
  function niceTicks(min, max, n) {
    var span = max - min;
    if (!(span > 0)) return [min];
    var raw = span / Math.max(1, n);
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var norm = raw / mag, step;
    if (norm <= 1) step = 1; else if (norm <= 2) step = 2; else if (norm <= 2.5) step = 2.5;
    else if (norm <= 5) step = 5; else step = 10;
    step *= mag;
    var out = [], v = Math.ceil(min / step) * step;
    for (; v <= max + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    return out;
  }
  function tickFmt(v, step) {
    var d = step >= 1 ? 0 : (step >= 0.1 ? 1 : (step >= 0.01 ? 2 : 3));
    return v.toFixed(d);
  }
  /** 深度剖面风格坐标框（y 轴向下为正）：射线 / 声场 / 模态图共用 */
  function deepBox(cv, o) {
    var s = P.setup(cv), ctx = s.ctx, w = s.w, h = s.h, tk = T();
    var padL = 56, padR = 14, padT = 14, padB = 30;
    var box = { x: padL, y: padT, w: Math.max(40, w - padL - padR), h: Math.max(30, h - padT - padB) };
    var X = function (v) { return box.x + (v - o.xMin) / (o.xMax - o.xMin) * box.w; };
    var Y = function (v) { return box.y + (v - o.yMin) / (o.yMax - o.yMin) * box.h; };
    ctx.fillStyle = tk.canvasAlt; ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.font = '10px ' + (tk.mono || 'Consolas') ;
    // 网格 + 刻度
    var xt = niceTicks(o.xMin, o.xMax, 6), yt = niceTicks(o.yMin, o.yMax, 6);
    ctx.strokeStyle = tk.grid; ctx.lineWidth = 1; ctx.fillStyle = tk.text2;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    var xs = xt[1] - xt[0] || 1;
    xt.forEach(function (v) {
      var x = X(v); ctx.beginPath(); ctx.moveTo(x, box.y); ctx.lineTo(x, box.y + box.h); ctx.stroke();
      ctx.fillText(tickFmt(v, xs), x, box.y + box.h + 4);
    });
    var ys = (yt[1] - yt[0]) || 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    yt.forEach(function (v) {
      var y = Y(v); ctx.beginPath(); ctx.moveTo(box.x, y); ctx.lineTo(box.x + box.w, y); ctx.stroke();
      ctx.fillText(tickFmt(v, ys), box.x - 5, y);
    });
    ctx.strokeStyle = tk.axis; ctx.lineWidth = 1;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = tk.text; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(o.xLabel || '', box.x + box.w / 2, box.y + box.h + 16);
    if (o.yLabel) {
      ctx.save(); ctx.translate(11, box.y + box.h / 2); ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(o.yLabel, 0, 0); ctx.restore();
    }
    return { ctx: ctx, w: w, h: h, box: box, X: X, Y: Y };
  }
  /** 条形预算图（声呐方程用）：每行 from→to 的横条 */
  function hbar(cv, o) {
    var s = P.setup(cv), ctx = s.ctx, w = s.w, h = s.h, tk = T();
    var padL = 78, padR = 16, padT = 12, padB = 26;
    var box = { x: padL, y: padT, w: Math.max(40, w - padL - padR), h: Math.max(30, h - padT - padB) };
    var X = function (v) { return box.x + (v - o.xMin) / (o.xMax - o.xMin) * box.w; };
    var n = o.rows.length, rowH = box.h / n;
    ctx.font = '10px ' + (tk.mono || 'Consolas');
    ctx.strokeStyle = tk.grid; ctx.lineWidth = 1;
    var xs = niceTicks(o.xMin, o.xMax, 6), st = xs[1] - xs[0] || 1;
    xs.forEach(function (v) {
      var x = X(v); ctx.beginPath(); ctx.moveTo(x, box.y); ctx.lineTo(x, box.y + box.h); ctx.stroke();
      ctx.fillStyle = tk.text2; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(tickFmt(v, st), x, box.y + box.h + 4);
    });
    o.rows.forEach(function (r, i) {
      var y = box.y + rowH * i + rowH * 0.5, bh = Math.min(15, rowH * 0.52);
      var a = X(Math.min(r.a, r.b)), b = X(Math.max(r.a, r.b));
      ctx.fillStyle = r.color || tk.accent;
      ctx.fillRect(a, y - bh / 2, Math.max(1.5, b - a), bh);
      ctx.fillStyle = tk.text; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(r.label, box.x - 6, y);
      if (r.tag !== undefined) {
        ctx.textAlign = 'left'; ctx.fillStyle = tk.text2;
        ctx.fillText(r.tag, Math.min(b + 6, box.x + box.w - 4), y);
      }
    });
    if (o.vlines) o.vlines.forEach(function (v) {
      var x = X(v.x);
      ctx.save(); ctx.strokeStyle = v.color || tk.hi; ctx.setLineDash(v.dash || [4, 3]); ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(x, box.y); ctx.lineTo(x, box.y + box.h); ctx.stroke(); ctx.restore();
      if (v.label) {
        ctx.fillStyle = v.color || tk.hi; ctx.textAlign = x > box.x + box.w * 0.7 ? 'right' : 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(v.label, x + (x > box.x + box.w * 0.7 ? -4 : 4), box.y + 2);
      }
    });
    ctx.strokeStyle = tk.axis; ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = tk.text; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(o.xLabel || '', box.x + box.w / 2, box.y + box.h + 16);
    return { ctx: ctx, box: box, X: X };
  }

  /* ======================================================================
   * 二、互动实验室框架
   *   defLab(id, {title, sub, h, ctl:[…], draw(cv,p,api), note(p)})
   *   ctl 项：{k,label,min,max,step,val,unit,dp} 或 {k,label,opts:[[v,text],…],val}
   *   p 为一份独立参数对象（默认值来自 ctl.val），与 ST 无关。
   * ====================================================================*/
  var LAB = Object.create(null);
  var INST = Object.create(null);
  function defLab(id, d) { LAB[id] = d; return '<div class="kb-lab" data-lab="' + id + '"></div>'; }
  KB.labs = LAB;

  function ctlHtml(d) {
    return (d.ctl || []).map(function (c) {
      if (c.opts) {
        return '<label class="kb-ctl"><span class="kb-ctl-l">' + c.label + '</span>' +
          '<select data-k="' + c.k + '">' + c.opts.map(function (o) {
            return '<option value="' + o[0] + '"' + (String(o[0]) === String(c.val) ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select></label>';
      }
      return '<label class="kb-ctl"><span class="kb-ctl-l">' + c.label + '</span>' +
        '<input type="range" data-k="' + c.k + '" min="' + c.min + '" max="' + c.max + '" step="' + (c.step || 1) + '" value="' + c.val + '">' +
        '<b class="kb-ctl-v" data-v="' + c.k + '">—</b></label>';
    }).join('');
  }
  function fmtCtl(c, v) {
    if (c.opts) {
      for (var i = 0; i < c.opts.length; i++) if (String(c.opts[i][0]) === String(v)) return c.opts[i][1];
      return String(v);
    }
    var dp = c.dp === undefined ? (c.step && c.step < 1 ? (c.step < 0.01 ? 3 : (c.step < 0.1 ? 2 : 1)) : 0) : c.dp;
    return Number(v).toFixed(dp) + (c.unit ? ' ' + c.unit : '');
  }

  function buildLab(el) {
    var id = el.getAttribute('data-lab'), d = LAB[id];
    if (!d) return null;
    var p = {};
    (d.ctl || []).forEach(function (c) { p[c.k] = c.opts ? c.val : Number(c.val); });
    el.innerHTML = '<div class="kb-lab-hd"><b>' + d.title + '</b>' + (d.sub ? '<span>' + d.sub + '</span>' : '') + '</div>' +
      '<div class="kb-lab-cv" style="height:' + (d.h || 210) + 'px"><canvas></canvas></div>' +
      '<div class="kb-lab-ctl">' + ctlHtml(d) + '</div>' +
      '<div class="kb-lab-note">—</div>';
    var cv = el.querySelector('canvas');
    var noteEl = el.querySelector('.kb-lab-note');
    var inst = { id: id, def: d, el: el, cv: cv, p: p, noteEl: noteEl, pending: 0 };
    function syncLabels() {
      (d.ctl || []).forEach(function (c) {
        var b = el.querySelector('[data-v="' + c.k + '"]');
        if (b) b.textContent = fmtCtl(c, p[c.k]);
      });
    }
    function draw() {
      if (!cv.clientWidth) return;
      var api = { note: function (s) { noteEl.innerHTML = s; } };
      try { d.draw(cv, p, api); } catch (e) { api.note('<span class="kb-err">绘图出错：' + (e && e.message) + '</span>'); }
    }
    inst.redraw = function () { syncLabels(); draw(); };
    inst.quiet = function () { draw(); };            // 主题切换 / 面板显示时只重画
    el.addEventListener('input', function (e) {
      var k = e.target.getAttribute('data-k'); if (!k) return;
      p[k] = e.target.tagName === 'SELECT' ? e.target.value : Number(e.target.value);
      syncLabels();
      if (inst.pending) return;
      inst.pending = requestAnimationFrame(function () { inst.pending = 0; draw(); });
    });
    inst.redraw();
    return inst;
  }

  /* ======================================================================
   * 三、章节定义（内容见下；每章一个返回 HTML 的函数）
   * ====================================================================*/
  var CHAP = [];
  function chapter(id, name, cover, build) { CHAP.push({ id: id, name: name, cover: cover, build: build }); }

  /* ------------------------------------------------------------------ 第 1 章 */
  chapter('c1', '① 绪论 · 基本量', '为什么用水声、声压级、传播损失、声呐方程', function () {
    return '' +
      h2('c1-1', '1.1 为什么海洋里只能用声波') +
      p('海水是导电介质。电磁波在其中按 ' + im('e<sup>−αz</sup>') + ' 指数衰减，' +
        '10 kHz 的无线电波在海水里的穿透深度只有米级，蓝绿激光（约 480 nm）在清澈大洋水中也只能穿透约 100 m 量级；' +
        '因此**潜艇通信、远程探测、海底测绘几乎全部依赖声波**。声波在海水中的吸收系数比电磁波小 6～7 个数量级，' +
        '低频声波（几十 Hz）可以跨越整个大洋（SOFAR 声道，见 2.3 节）。') +
      p('这带来两个直接后果：① 海洋声场对**环境极其敏感**（温度 0.1 ℃、盐度 0.01、海面 1 m 的浪都能改变干涉结构）；' +
        '② 声场是**多途、频散、随机的**，必须用「传播模型 + 统计」而不是简单公式来描述。本系统的四大仿真模块正是围绕这两点设计。') +
      h2('c1-2', '1.2 声压、声强与声压级') +
      p('声波是介质的压缩—稀疏扰动。小振幅下声压 ' + im('p') + '（相对静水压的增量）、质点振速 ' + im('u') + '、' +
        '密度增量 ' + im('ρ′') + ' 满足线性化流体方程（推导见 4.1）。平面行波中三者同相，且') +
      eq('1-1', '<i>p</i> = ρ<i>c u</i>&nbsp;&nbsp;,&nbsp;&nbsp; <i>I</i> = ' + fr('<i>p</i><sup>2</sup>', 'ρ<i>c</i>') + ' = ' + fr('<i>p</i><sub>rms</sub><sup>2</sup>', 'ρ<i>c</i>')) +
      p('其中 ' + im('ρc') + ' 为介质特性声阻抗（海水约 1.5×10<sup>6</sup> Pa·s/m）。水声中习惯用**声压级**：') +
      eq('1-2', '<i>SPL</i> = 20 log<sub>10</sub> ' + fr('<i>p</i><sub>rms</sub>', '<i>p</i><sub>ref</sub>') + '&nbsp;&nbsp;[dB]，&nbsp;&nbsp; <i>p</i><sub>ref</sub> = 1 μPa（水声）') +
      warn('**水声的参考声压是 1 μPa，空气声学是 20 μPa**，两者相差 26 dB。看到 "120 dB" 时务必先问清参考值，' +
        '这是跨行交流最常见的错误来源。同理，声源级 SL 定义为「距声源 1 m 处的轴向声压级」。') +
      p('常用量级对照（可作为读图的"直觉标尺"）：') +
      table(['量', '典型值（dB re 1 μPa）', '说明'], [
        ['海洋环境噪声（海况 3）', '≈ 60～65（1 kHz 谱级）', '随海况、航运、风速变化可达 30 dB'],
        ['良好海况下的检测阈 DT', '6～12', '与虚警概率 P<sub>fa</sub> 强相关'],
        ['商船辐射噪声 SL', '160～180', '1/3 倍频程带内，几十 Hz 处更高'],
        ['潜艇辐射噪声 SL', '110～150', '低速时以辅机/螺旋桨唱音为主'],
        ['主动声呐发射 SL', '210～230', '低频大孔径发射阵'],
        ['海洋环境噪声谱级上限（暴雨）', '≈ 80～90', '10 kHz 附近，雨声是主要贡献']
      ]) +
      h2('c1-3', '1.3 传播损失与声呐方程') +
      p('传播损失 TL 定义为「1 m 处声强 ' + im('I<sub>1</sub>') + ' 与距离 r 处声强之比」的分贝值：') +
      eq('1-3', '<i>TL</i>(<i>r</i>) = 10 log<sub>10</sub> ' + fr('<i>I</i><sub>1</sub>', '<i>I</i>(<i>r</i>)') + ' = <i>SL</i> − <i>RL</i> + ⋯') +
      p('TL 由三部分构成：**几何扩展**（球面 20 lg r / 柱面 10 lg r）、**吸收**（Thorp 公式，见 4.6）、' +
        '以及**边界与折射造成的附加损失**（影区、海底反射、散射）。前两项可用解析式，第三项必须靠传播模型数值求解——' +
        '这就是本系统存在的意义。') +
      p('把 TL 代进**声呐方程**，就得到工程上真正关心的「检测余量」：') +
      eq('1-4', '被动：&nbsp; <i>SE</i> = <i>SL</i> − <i>TL</i> − (<i>NL</i> − <i>DI</i>) − <i>DT</i>') +
      eq('1-5', '主动：&nbsp; <i>SE</i> = <i>SL</i> − 2<i>TL</i> + <i>TS</i> − (<i>NL</i> − <i>DI</i>) − <i>DT</i>') +
      p('SE &gt; 0 才可能检测到。注意主动式的 2TL：去程与回程各损耗一次，因此主动声呐的距离优势远小于其发射级优势。') +
      fig(defLab('db', {
        title: '实验室 1 · 声呐方程电平预算',
        sub: '拖动任一滑条，看余量 SE 如何被"吃掉"',
        h: 210,
        ctl: [
          { k: 'SL', label: '声源级 SL', min: 100, max: 230, step: 1, val: 180, unit: 'dB', dp: 0 },
          { k: 'TL', label: '传播损失 TL', min: 20, max: 140, step: 1, val: 80, unit: 'dB', dp: 0 },
          { k: 'NL', label: '噪声级 NL', min: 30, max: 110, step: 1, val: 62, unit: 'dB', dp: 0 },
          { k: 'DI', label: '指向性 DI', min: 0, max: 30, step: 0.5, val: 15, unit: 'dB', dp: 1 },
          { k: 'DT', label: '检测阈 DT', min: 0, max: 25, step: 0.5, val: 10, unit: 'dB', dp: 1 }
        ],
        draw: function (cv, q, api) {
          var tk = T();
          var nEff = q.NL - q.DI, se = q.SL - q.TL - nEff - q.DT;
          hbar(cv, {
            xMin: 0, xMax: Math.max(240, q.SL + 12), xLabel: '声级 (dB re 1 μPa)',
            rows: [
              { label: '声源级 SL', a: 0, b: q.SL, color: tk.series[0], tag: q.SL.toFixed(0) + ' dB' },
              { label: '− 传播损失', a: q.SL - q.TL, b: q.SL, color: tk.series[1], tag: '−' + q.TL.toFixed(0) + ' dB' },
              { label: '剩余信号', a: nEff, b: q.SL - q.TL, color: tk.ok, tag: (q.SL - q.TL).toFixed(0) + ' dB' },
              { label: '噪声 NL−DI', a: 0, b: nEff, color: tk.series[3], tag: nEff.toFixed(1) + ' dB' }
            ],
            vlines: [{ x: nEff + q.DT, color: tk.hi, label: 'NL−DI+DT' }]
          });
          api.note(se >= 0
            ? '<b style="color:var(--ok)">检测余量 SE = ' + se.toFixed(1) + ' dB &gt; 0：可检测</b>（余量 ' + se.toFixed(1) + ' dB 相当于可容忍额外损失）'
            : '<b style="color:var(--danger)">检测余量 SE = ' + se.toFixed(1) + ' dB &lt; 0：不可检测</b>（还差 ' + (-se).toFixed(1) + ' dB）');
        }
      })) +
      cap('实验室 1：右侧虚线是"检测门限" NL−DI+DT，绿色条右端必须越过它才有余量。') +
      h2('c1-4', '1.4 本模块怎么用') +
      ul([
        '每一节都是「公式 → 物理图像 → 可拖动的实验室」。**实验室里的参数是独立的沙盒**，改动它们不会影响任何仿真结果，反之亦然；',
        '想深入某一条曲线背后的真实海洋，就把结论带回 ③ 声场分析板块做一次全仿真（本系统的模型实现与本章公式一一对应）；',
        '蓝色提示框是踩坑提醒 / 常见误解，值得一读。'
      ]);
  });

  /* ------------------------------------------------------------------ 第 2 章 */
  chapter('c2', '② 海洋环境的影响', '声速剖面是第一控制量：折射、声道、影区、噪声', function () {
    return '' +
      h2('c2-1', '2.1 声速：温度、盐度、压力的三元函数') +
      p('海水中声速 ' + im('c') + ' 主要由温度 T、盐度 S、静压（即深度 D）决定。工程上最常用的是 **Mackenzie (1981) 九项式**，' +
        '在 0～35 ℃、0～40 psu、0～8000 m 范围内误差优于 0.1 m/s：') +
      eq('2-1', '<i>c</i> = 1448.96 + 4.591<i>T</i> − 5.304×10<sup>−2</sup><i>T</i><sup>2</sup> + 2.374×10<sup>−4</sup><i>T</i><sup>3</sup><br>' +
        '+ 1.340(<i>S</i>−35) + 1.630×10<sup>−2</sup><i>D</i> + 1.675×10<sup>−7</sup><i>D</i><sup>2</sup><br>' +
        '− 1.025×10<sup>−2</sup><i>T</i>(<i>S</i>−35) − 7.139×10<sup>−13</sup><i>T D</i><sup>3</sup>') +
      p('对三个变量求偏导即可看出**谁说了算**：表层 ∂c/∂T ≈ 3～4.5 m/s/℃、∂c/∂S ≈ 1.2 m/s/psu、∂c/∂D ≈ 0.017 m/s/m。' +
        '也就是说，**1 ℃ 的温度误差 ≈ 100 m 的深度误差**；在深水（&gt;1000 m）温度趋于稳定后，压力项才成为主导，声速随深度缓慢回升。' +
        '这正是深海声道形成的根源（2.3）。') +
      fig(defLab('sound', {
        title: '实验室 2 · 声速三参数',
        sub: '纵轴：声速 c (m/s) —— 固定 S、D 时 c 随 T 变化，十字为当前工作点',
        h: 200,
        ctl: [
          { k: 'T', label: '温度 T', min: -2, max: 35, step: 0.2, val: 12, unit: '℃', dp: 1 },
          { k: 'S', label: '盐度 S', min: 0, max: 40, step: 0.2, val: 34.5, unit: 'psu', dp: 1 },
          { k: 'D', label: '深度 D', min: 0, max: 6000, step: 10, val: 100, unit: 'm', dp: 0 }
        ],
        draw: function (cv, q, api) {
          var tk = T(), M = OAS.Env.mackenzie;
          var Ts = [], cs = [];
          for (var t = -2; t <= 35.001; t += 0.5) { Ts.push(t); cs.push(M(t, q.S, q.D)); }
          var c0 = M(q.T, q.S, q.D);
          var dT = (M(q.T + 0.5, q.S, q.D) - M(q.T - 0.5, q.S, q.D));
          var dS = (M(q.T, q.S + 0.5, q.D) - M(q.T, q.S - 0.5, q.D));
          var dD = (M(q.T, q.S, q.D + 100) - M(q.T, q.S, q.D - 100)) / 200;
          var lo = Math.min.apply(null, cs), hi = Math.max.apply(null, cs);
          P.lines(cv, {
            series: [
              { x: Ts, y: cs, color: tk.series[0], width: 2, label: 'c(T)  S=' + q.S.toFixed(1) + ' psu, D=' + q.D.toFixed(0) + ' m' },
              { x: [q.T, q.T], y: [lo - 3, hi + 3], color: tk.hi, width: 1, dash: [4, 3] },
              { x: [-2, 35], y: [c0, c0], color: tk.hi, width: 1, dash: [4, 3] }
            ],
            xMin: -2, xMax: 35, yMin: lo - 4, yMax: hi + 4,
            xLabel: '温度 T (℃)', title: '', subtitle: ''
          });
          api.note('<b style="color:var(--accent2)">c = ' + c0.toFixed(1) + ' m/s</b>' +
            ' &nbsp;|&nbsp; ∂c/∂T = <b>' + dT.toFixed(2) + '</b> m/s/℃' +
            ' &nbsp; ∂c/∂S = <b>' + dS.toFixed(2) + '</b> m/s/psu' +
            ' &nbsp; ∂c/∂D = <b>' + dD.toFixed(4) + '</b> m/s/m' +
            '<br><span class="kb-mini">→ 1 ℃ 的温度误差相当于 ' + Math.abs(dT / Math.max(1e-9, dD)).toFixed(0) + ' m 深度误差</span>');
        }
      })) +
      h2('c2-2', '2.2 声速剖面（SSP）与折射定律') +
      p('把 ' + im('c') + ' 随深度的变化画出来，就是**声速剖面**，它是海洋声学的"第一控制量"。' +
        '声线在分层介质中遵循**斯涅尔定律**（由射线理论导出，见 4.2）：') +
      eq('2-2', fr('cos θ(<i>z</i>)', '<i>c</i>(<i>z</i>)') + ' = ' + fr('cos θ<sub>0</sub>', '<i>c</i><sub>0</sub>') + ' = <i>p</i>（射线参数，沿一条声线不变）') +
      p('注意水声界习惯用**掠射角** θ（相对水平面）而不是入射角：θ 越小越"平"。由 (2-2) 立刻得到声线的弯曲规律：') +
      ul([
        '声线总是向**声速小**的方向弯曲（因为 c 减小则 cosθ 必须减小？——不，是 c 减小 → cosθ 减小 → θ 增大 → 更"竖"，即被折向低速层）；',
        '当 c 随深度**增大**（正梯度，如等温层下、深海声道下支），声线向上弯，被海面反复反射 → **表面声道**；',
        '当 c 随深度**减小**（负梯度，如温跃层），声线向下弯，打海底 → 出现**影区**与**会聚区**；',
        '当 c 在某一深度取极小值，声线被该深度"捕获"，形成**声道轴**，可传播上千公里。'
      ]) +
      p('对线性梯度 ' + im('c(z) = c<sub>0</sub> + g z') + '，射线是**圆弧**，曲率半径 ' + im('R = c/(g cos θ)') + '（小角度时 R ≈ c/g）。' +
        '典型海洋 g ≈ 0.017 s<sup>−1</sup> → R ≈ 90 km，这就是"声线弯得很慢、会聚区往往在几十公里外"的原因。') +
      fig(defLab('munk', {
        title: '实验室 3 · Munk 深海声速剖面',
        sub: 'c(z) = c₁[1+ε(η+e<sup>−η</sup>−1)]，η = 2(z−z<sub>a</sub>)/B　·　纵轴：深度 (m)',
        h: 250,
        ctl: [
          { k: 'c1', label: '声道轴声速 c₁', min: 1470, max: 1530, step: 0.5, val: 1500, unit: 'm/s', dp: 1 },
          { k: 'B', label: '尺度 B', min: 400, max: 2400, step: 20, val: 1300, unit: 'm', dp: 0 },
          { k: 'za', label: '声道轴 z<sub>a</sub>', min: 100, max: 2200, step: 20, val: 1000, unit: 'm', dp: 0 },
          { k: 'eps', label: '幅度 ε', min: 0.001, max: 0.016, step: 0.0005, val: 0.00737, dp: 4 }
        ],
        draw: function (cv, q, api) {
          var tk = T(), Z = 5500, N = 160, zs = [], cs = [];
          for (var i = 0; i < N; i++) {
            var z = Z * i / (N - 1);
            var eta = 2 * (z - q.za) / q.B;
            zs.push(z); cs.push(q.c1 * (1 + q.eps * (eta + Math.exp(-eta) - 1)));
          }
          var cMin = Infinity, zMin = 0;
          cs.forEach(function (v, i) { if (v < cMin) { cMin = v; zMin = zs[i]; } });
          var info = P.profileChart(cv, {
            series: [{ z: zs, v: cs, color: tk.series[0], width: 2.2, label: 'Munk 剖面' }],
            zMax: Z, xLabel: '声速 c (m/s)', title: '', subtitle: ''
          });
          // 叠加声道轴（在 profileChart 已建立的坐标系上追加）
          var ctx = cv.getContext('2d');
          var yAx = info.box.y + q.za / Z * info.box.h;
          ctx.save();
          ctx.strokeStyle = tk.hi; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(info.box.x, yAx); ctx.lineTo(info.box.x + info.box.w, yAx); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = tk.hi; ctx.font = '10px Consolas,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
          ctx.fillText('声道轴 ' + q.za.toFixed(0) + ' m', info.box.x + 6, yAx - 2);
          ctx.restore();
          var cSurf = cs[0], dC = cSurf - cMin;
          api.note('表面声速 <b>' + cSurf.toFixed(1) + '</b> m/s &nbsp;|&nbsp; 最小声速 <b>' + cMin.toFixed(1) +
            '</b> m/s @ ' + zMin.toFixed(0) + ' m &nbsp;|&nbsp; 声道强度 Δc = <b>' + dC.toFixed(1) + '</b> m/s' +
            '<br><span class="kb-mini">Δc 越大，声道捕获越强、传播越远；ε 与 B 一起决定"V 形"的开口宽窄</span>');
        }
      })) +
      h3('c2-3', '2.3 深海声道、表面声道、影区与会聚区') +
      p('**深海声道（SOFAR 声道）**：约 1000 m 深处声速极小（温度已降到底、压力尚未抬升），声线在此上下振荡而不触底、不触面，' +
        '几乎没有边界损失，只有微弱吸收与内波散射。因此几十 Hz 的爆炸声可以传到数千公里外——这是 1940 年代 SOFAR 计划的物理基础。声道轴深度随纬度与季节变化，' +
        '高纬海域可上浮到 200～400 m。') +
      p('**表面声道**：冬季或高纬，风浪搅拌形成等温层（混合层），其下温度骤降 → 声速在混合层内近似常数或随深度略增（压力项），' +
        '下界是负梯度 → 声线在"海面—混合层底"之间往复，形成波导。混合层越深、风浪越大，捕获越强（但海面粗糙度散射也增强）。') +
      p('**影区（shadow zone）与会聚区（convergence zone）**：负梯度剖面上，从近海面声源发出的声线向下弯，' +
        '触底前就"折返"的声线在海面形成第一会聚区（CZZ，典型 50～65 km 一个周期），两带之间是**声强极低的影区**，TL 可比会聚区高 20～30 dB。' +
        '会聚区是远程被动探测最重要的利用对象。') +
      fig(defLab('ray', {
        title: '实验室 4 · 折射与影区：线性梯度声线族',
        sub: 'c(z) = 1500 + g·(z − 1000)，17 条声线（RK4 逐条积分）；海底可设平坦 / 上坡 / 下坡',
        h: 280,
        ctl: [
          { k: 'g', label: '声速梯度 g', min: -0.06, max: 0.06, step: 0.001, val: -0.017, unit: 's⁻¹', dp: 3 },
          { k: 'zs', label: '声源深度', min: 20, max: 900, step: 10, val: 100, unit: 'm', dp: 0 },
          { k: 'fan', label: '发射扇角 ±', min: 2, max: 22, step: 1, val: 12, unit: '°', dp: 0 },
          { k: 'slope', label: '海底坡度', opts: [[0, '平坦'], [3, '上坡 3°'], [-3, '下坡 3°']], val: 0 }
        ],
        draw: function (cv, q, api) {
          var H0 = 4000, Rmax = 60, Rm = Rmax * 1000, dr = 25, slp = Number(q.slope) * DEG;
          var cOf = function (z) { return 1500 + q.g * (z - 1000); };
          var dcdz = function () { return q.g; };
          var Hf = function (r) { return clamp(H0 - Math.tan(slp) * r, 500, 8000); };
          var nRay = 17, fanR = q.fan * DEG, rays = [];
          for (var i = 0; i < nRay; i++) {
            var th = -fanR + 2 * fanR * i / (nRay - 1);
            var r = 0, z = q.zs, pts = [[0, z]], nb = 0;
            while (r < Rm && pts.length < 4000) {
              var k1z = Math.tan(th), k1t = -dcdz() / cOf(z);
              var z2 = z + 0.5 * dr * k1z, t2 = th + 0.5 * dr * k1t;
              var k2z = Math.tan(t2), k2t = -dcdz() / cOf(z2);
              var z3 = z + 0.5 * dr * k2z, t3 = th + 0.5 * dr * k2t;
              var k3z = Math.tan(t3), k3t = -dcdz() / cOf(z3);
              var z4 = z + dr * k3z, t4 = th + dr * k3t;
              var k4z = Math.tan(t4), k4t = -dcdz() / cOf(z4);
              z += (dr / 6) * (k1z + 2 * k2z + 2 * k3z + k4z);
              th += (dr / 6) * (k1t + 2 * k2t + 2 * k3t + k4t);
              r += dr;
              if (z < 0) { z = -z; th = -th; nb++; }
              var Hb = Hf(r);
              if (z > Hb) { z = 2 * Hb - z; th = -th - 2 * slp; nb++; }
              pts.push([r, z]);
            }
            rays.push({ pts: pts, bounces: nb, t: i / (nRay - 1) });
          }
          var g = deepBox(cv, {
            xMin: 0, xMax: Rmax, yMin: 0, yMax: Math.max(H0, Hf(Rm)) * 1.055,
            xLabel: '水平距离 (km)', yLabel: '深度 (m)'
          });
          // 海底
          g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(g.box.x, g.box.y, g.box.w, g.box.h); g.ctx.clip();
          g.ctx.fillStyle = 'rgba(150,120,80,0.55)';
          g.ctx.beginPath(); g.ctx.moveTo(g.X(0), g.Y(Hf(0)));
          for (var rk = 0; rk <= Rmax; rk += 0.5) g.ctx.lineTo(g.X(rk), g.Y(Hf(rk * 1000)));
          g.ctx.lineTo(g.X(Rmax), g.box.y + g.box.h); g.ctx.lineTo(g.X(0), g.box.y + g.box.h);
          g.ctx.closePath(); g.ctx.fill(); g.ctx.restore();
          g.ctx.strokeStyle = '#8a7346'; g.ctx.lineWidth = 1.6;
          g.ctx.beginPath(); g.ctx.moveTo(g.X(0), g.Y(Hf(0)));
          for (rk = 0; rk <= Rmax; rk += 0.5) g.ctx.lineTo(g.X(rk), g.Y(Hf(rk * 1000)));
          g.ctx.stroke();
          // 声线
          g.ctx.save(); g.ctx.beginPath(); g.ctx.rect(g.box.x, g.box.y, g.box.w, g.box.h); g.ctx.clip();
          rays.forEach(function (ry) {
            g.ctx.strokeStyle = P.colorAt('turbo', 0.08 + 0.84 * ry.t);
            g.ctx.lineWidth = 1.1; g.ctx.globalAlpha = 0.92;
            g.ctx.beginPath();
            ry.pts.forEach(function (pt, j) { j ? g.ctx.lineTo(g.X(pt[0] / 1000), g.Y(pt[1])) : g.ctx.moveTo(g.X(0), g.Y(pt[1])); });
            g.ctx.stroke();
          });
          g.ctx.globalAlpha = 1;
          // 声源
          g.ctx.fillStyle = T().hi;
          g.ctx.beginPath(); g.ctx.arc(g.X(0), g.Y(q.zs), 4, 0, 2 * Math.PI); g.ctx.fill();
          g.ctx.restore();
          var surf = rays.filter(function (ry) { return ry.pts.some(function (pt) { return pt[1] < 6; }); }).length;
          var bot = rays.filter(function (ry) { return ry.bounces > 0; }).length;
          var trend = q.g > 0.001 ? '正梯度 → 声线向上弯，趋向<b>表面声道</b>' :
            (q.g < -0.001 ? '负梯度 → 声线向下弯，产生<b>影区 / 会聚区</b>' : '零梯度 → 近似直线传播');
          api.note(trend + ' &nbsp;|&nbsp; 触及海面声线 <b>' + surf + '</b>/' + nRay +
            '，发生反射声线 <b>' + bot + '</b>/' + nRay +
            '<br><span class="kb-mini">海面处声速 ' + cOf(0).toFixed(1) + ' m/s，海底（' + H0 + ' m）'
            + cOf(H0).toFixed(1) + ' m/s；坡度只改变反射几何，上坡使反射点间距变密（能量更集中）</span>');
        }
      })) +
      cap('实验室 4：把 g 拉到负值可看到"影区—会聚区"交替；拉到正值则声线被海面捕获。') +
      h2('c2-4', '2.4 时间与空间尺度：为什么同一个海区早晚不一样') +
      ul([
        '**季节**：中纬海区冬季混合层可达 100～200 m（强表面声道），夏季温跃层浅而强（<30 m），声传播差异可达 20 dB；',
        '**日变化**：表层日照形成日内温跃层，浅海尤为显著；',
        '**中尺度**：暖涡/冷涡把温跃层抬升或压低 100 m，等效于把整个声道"搬走"，是远程声场预报的最大不确定源；',
        '**内波**：非线性内波（孤子）使等密度面起伏几十米，造成声强 10 dB 量级的起伏与相干性损失；',
        '**微结构**：湍流与细结构引起小角度散射，对高频、长距离累积效应不可忽略。'
      ]) +
      h2('c2-5', '2.5 海面：风浪、气泡与散射') +
      p('海面在声学上是**压力释放边界**（p ≈ 0），因此反射系数接近 −1，几乎无损反射 —— 这是表面声道能长距离传播的前提。' +
        '但风浪同时带来三项损失：① 粗糙面**相干散射**（镜面反射分量按 ' + im('exp(−2k²σ²sin²θ)') + ' 衰减，σ 为均方根波高）；' +
        '② 海面下**气泡层**使声速降低、吸收增强（"气泡幕"）；③ 破碎波的宽带噪声成为高频主要噪声源，' +
        '可由风级经验估计：单极源谱级 ' + im('SL ∝ 50 + 7.5·w') + ' dB（w 为风速 m/s）量级。') +
      h2('c2-6', '2.6 海洋环境噪声：Wenz 谱') +
      p('环境噪声决定了"听不听得见"。经典的 **Wenz 谱**把 10 Hz～100 kHz 的噪声拆成几支：低频的**湍流/航运**、' +
        '中频的**风生海面噪声**（1 kHz 处随海况从 44.5 dB 增到 70 dB，斜率为 −17 dB/dec）、高频的**热噪声**（+20 dB/dec）。' +
        '各支按功率叠加。') +
      fig(defLab('noise', {
        title: '实验室 5 · 环境噪声谱（Wenz / Knudsen）',
        sub: '风生支 + 航运支 + 热噪声支，按功率叠加为总谱',
        h: 220,
        ctl: [
          { k: 'ss', label: '海况', min: 0, max: 6, step: 1, val: 3, unit: '级', dp: 0 },
          { k: 'ship', label: '航运', opts: [['none', '无航运'], ['light', '轻'], ['moderate', '中等'], ['heavy', '重']], val: 'moderate' },
          { k: 'f', label: '频率（对数）', min: 1, max: 5, step: 0.05, val: 3, unit: '', dp: 2 }
        ],
        draw: function (cv, q, api) {
          var tk = T(), E = OAS.Env;
          var fCur = Math.pow(10, q.f);
          var wind = [], ship = [], th = [], tot = [], x = [];
          for (var lg = 1; lg <= 5.001; lg += 0.05) {
            var f = Math.pow(10, lg);
            x.push(lg);
            var nl = E.noiseSeaStates[Math.round(q.ss)].nl1k;
            var w = f >= 100 ? nl - 17 * Math.log10(f / 1000) : nl + 17;
            wind.push(w);
            var sl = E.noiseShipping[q.ship] === undefined ? 72 : E.noiseShipping[q.ship];
            var sh = sl <= -20 ? -200 : (f <= 100 ? sl : sl - 20 * Math.log10(f / 100));
            ship.push(sh);
            var t2 = -15 + 20 * Math.log10(f / 1000);
            th.push(t2);
            var p1 = Math.pow(10, w / 10) + Math.pow(10, t2 / 10) + (sh > -100 ? Math.pow(10, sh / 10) : 0);
            tot.push(10 * Math.log10(p1));
          }
          var at = function (arr) {
            var i = Math.round((q.f - 1) / 0.05);
            return arr[clamp(i, 0, arr.length - 1)];
          };
          P.lines(cv, {
            series: [
              { x: x, y: wind, color: tk.series[0], width: 1.6, label: '风生支（海况 ' + Math.round(q.ss) + '）' },
              { x: x, y: ship, color: tk.series[2], width: 1.4, label: '航运支', dash: [4, 3] },
              { x: x, y: th, color: tk.series[3], width: 1.4, label: '热噪声支', dash: [2, 3] },
              { x: x, y: tot, color: tk.hi, width: 2.4, label: '总噪声谱' },
              { x: [q.f, q.f], y: [-10, 110], color: tk.muted, width: 1, dash: [3, 3] }
            ],
            xMin: 1, xMax: 5, yMin: 10, yMax: 100,
            xLabel: '频率 (Hz，对数轴)', yLabel: '谱级 (dB re 1 μPa²/Hz)', title: '', subtitle: '',
            fmtX: function (v) { var f = Math.pow(10, v); return f >= 1000 ? (f / 1000).toFixed(0) + 'k' : f.toFixed(0); }
          });
          api.note('f = <b>' + (fCur >= 1000 ? (fCur / 1000).toFixed(2) + ' kHz' : fCur.toFixed(0) + ' Hz') +
            '</b> 处：风生 <b>' + at(wind).toFixed(1) + '</b>，航运 <b>' + (at(ship) < -100 ? '—' : at(ship).toFixed(1)) +
            '</b>，热噪声 <b>' + at(th).toFixed(1) + '</b>，合计 <b style="color:var(--danger)">' + at(tot).toFixed(1) + ' dB</b>' +
            '<br><span class="kb-mini">海况每升 1 级约 +3～5 dB；低频段航运完全主导（这也是被动声呐工作在几十 Hz 的原因之一）</span>');
        }
      })) +
      cap('实验室 5：把"航运"设为无、海况拉到 0，可看到 100 Hz 以下噪声骤降 20 dB 以上 —— 深远海的"安静窗口"。');
  });

  /* ------------------------------------------------------------------ 第 3 章 */
  var ENV0 = null;
  function env0() {
    if (!ENV0) { ENV0 = OAS.Env.defaultEnv(); ENV0.bottomDepth = 4000; }
    return ENV0;
  }
  chapter('c3', '③ 海洋地形的影响', '海底是"第二边界"：反射、遮挡、滑跃与水平折射', function () {
    var BT = OAS.Env.bottomTypes;
    return '' +
      h2('c3-1', '3.1 海底为什么比海面重要得多') +
      p('海面近似为压力释放边界，反射系数 ≈ −1，几乎"免费"；海底则是**阻抗边界**：声波会透射进沉积物、被吸收、被粗糙面散射，' +
        '反射损失从 0 dB（小掠射角、砂底）到 20 dB 以上（大掠射角、泥底）不等。' +
        '浅海中声波与海底的相互作用可达几十次，因此**底质参数的一个小数位就可能改变 10 dB 的传播损失**——' +
        '这是浅海声场预报不确定度的首要来源。') +
      h2('c3-2', '3.2 海底地形单元') +
      table(['地形单元', '坡度 / 尺度', '声学后果'], [
        ['大陆架', '&lt; 0.5°，水深 0～200 m', '典型的浅海波导，多次底反射；冬季常伴强表面声道'],
        ['陆架坡折 / 陆坡', '2°～10°，宽度 10～100 km', '声线在此被"折向"深水或反射回浅水，形成强的水平折射与能量陷阱'],
        ['深海平原', '&lt; 0.1°，水深 4000～6000 m', '最接近"平坦海底"假设，会聚区结构最典型'],
        ['海山 / 海脊', '高数百～数千米', '形成几何声影区与绕射区，是远程传播中的"硬遮挡"'],
        ['海沟', '水深 &gt; 6000 m，坡陡', '声线深穿透后长时间不入底，形成异常的低 TL 通道'],
        ['海底峡谷', '深切数百米，走向多变', '把浅水声能"导"向深水，是陆架边缘能量泄漏的快速通道'],
        ['冷泉 / 气囱 / 泥火山', '局部，米级', '气泡与流体使局部声速骤降，产生强散射与"声学空白"']
      ]) +
      h2('c3-3', '3.3 沉积物声学参数与反射系数') +
      p('把海底看成半无限流体（密度 ρ₂、声速 c₂、吸收 α₂），由界面处**声压连续 + 法向振速连续**，' +
        '并代入斯涅尔定律 ' + im('cos θ₁/c₁ = cos θ₂/c₂') + '，可解出压力反射系数：') +
      eq('3-1', '<i>R</i>(θ<sub>1</sub>) = ' + fr('ρ<sub>2</sub> <i>k</i><sub>z1</sub> − ρ<sub>1</sub> <i>k</i><sub>z2</sub>', 'ρ<sub>2</sub> <i>k</i><sub>z1</sub> + ρ<sub>1</sub> <i>k</i><sub>z2</sub>') +
        '&nbsp;&nbsp;,&nbsp;&nbsp; <i>k</i><sub>z1</sub> = <i>k</i><sub>1</sub> sin θ<sub>1</sub>&nbsp;,&nbsp; <i>k</i><sub>z2</sub> = √(<i>k</i><sub>2</sub><sup>2</sup> − <i>k</i><sub>1</sub><sup>2</sup>cos<sup>2</sup>θ<sub>1</sub>)') +
      p('反射损失 ' + im('RL = −20 log|R|') + '（dB）。关键结论：') +
      ul([
        '当 c₂ &gt; c₁（常态），存在**临界角** ' + im('θ<sub>c</sub> = arccos(c<sub>1</sub>/c<sub>2</sub>)') + '：θ &lt; θ<sub>c</sub> 时发生**全内反射**，' +
          '|R| 接近 1，只有吸收与粗糙散射带来损失（砂底 θ<sub>c</sub> ≈ 28°）；',
        'θ &gt; θ<sub>c</sub> 后能量开始透射进底质，RL 迅速上升（砂底 60° 时可达 10 dB 以上）；',
        '吸收按**每波长**计（' + im('α<sub>λ</sub>') + ' dB/λ），等效到每米是 ' + im('α = α<sub>λ</sub> f/c<sub>2</sub>') + '，所以频率越高、掠射角越陡，损失越大；',
        '**粗糙散射**用瑞利相干因子 ' + im('exp(−2k²σ²sin²θ)') + ' 修正（σ 为均方根粗糙度），这也是高频声呐在砂底上"看不清"的原因。'
      ]) +
      table(['底质', '密度 ρ (g/cm³)', '声速 c (m/s)', '吸收 α<sub>λ</sub> (dB/λ)', '临界角 (相对 1500 m/s 水)'], [
        ['黏土 / 软泥', BT.clay.rho.toFixed(2), BT.clay.c, BT.clay.absDBperLambda.toFixed(2), (Math.acos(1500 / BT.clay.c) * R2D).toFixed(0) + '°（无）'],
        ['淤泥', BT.silt.rho.toFixed(2), BT.silt.c, BT.silt.absDBperLambda.toFixed(2), (Math.acos(1500 / BT.silt.c) * R2D).toFixed(0) + '°'],
        ['砂', BT.sand.rho.toFixed(2), BT.sand.c, BT.sand.absDBperLambda.toFixed(2), (Math.acos(1500 / BT.sand.c) * R2D).toFixed(0) + '°'],
        ['砂岩', BT.sandstone.rho.toFixed(2), BT.sandstone.c, BT.sandstone.absDBperLambda.toFixed(2), (Math.acos(1500 / BT.sandstone.c) * R2D).toFixed(0) + '°'],
        ['岩石', BT.rock.rho.toFixed(2), BT.rock.c, BT.rock.absDBperLambda.toFixed(2), (Math.acos(1500 / BT.rock.c) * R2D).toFixed(0) + '°'],
        ['珊瑚礁', BT.coral.rho.toFixed(2), BT.coral.c, BT.coral.absDBperLambda.toFixed(2), (Math.acos(1500 / BT.coral.c) * R2D).toFixed(0) + '°']
      ]) +
      cap('表 3-1：本系统内置的 Hamilton 型沉积物参数库（与 ③ 声场分析的"底质类型"共用同一张表）。黏土的 c 等于海水声速，临界角退化，几乎"透明"，实际损失主要来自吸收与粗糙度。') +
      fig(defLab('bottom', {
        title: '实验室 6 · 海底反射损失 vs 掠射角',
        sub: '六种底质对比（粗实线=选中，虚线=其余五种）　·　纵轴：单次反射损失 RL (dB)',
        h: 240,
        ctl: [
          { k: 'key', label: '底质', opts: [['clay', '黏土'], ['silt', '淤泥'], ['sand', '砂'], ['sandstone', '砂岩'], ['rock', '岩石'], ['coral', '珊瑚礁']], val: 'sand' },
          { k: 'f', label: '频率', min: 50, max: 3000, step: 50, val: 500, unit: 'Hz', dp: 0 }
        ],
        draw: function (cv, q, api) {
          var tk = T(), E = OAS.Env;
          var keys = ['clay', 'silt', 'sand', 'sandstone', 'rock', 'coral'];
          var cols = { clay: tk.series[0], silt: tk.series[5] || tk.series[0], sand: tk.ok, sandstone: tk.series[4] || tk.series[2], rock: tk.series[3], coral: tk.series[1] };
          var xs = [], series = [];
          for (var a = 2; a <= 88; a += 1) xs.push(a);
          var cur = null;
          keys.forEach(function (k) {
            var ys = xs.map(function (a) {
              var r = E.bottomReflection(a * DEG, q.f, env0(), k);
              return r.lossDB;
            });
            if (k === q.key) cur = ys;
            series.push({
              x: xs, y: ys, color: cols[k], width: k === q.key ? 2.6 : 1.1,
              label: k === q.key ? BT[k].name : '', dash: k === q.key ? null : [3, 3]
            });
          });
          var r0 = E.bottomReflection(20 * DEG, q.f, env0(), q.key);
          P.lines(cv, {
            series: series, xMin: 0, xMax: 90, yMin: 0, yMax: 40,
            xLabel: '掠射角 θ (°)  —— 0° 掠射（几乎平行）/ 90° 正入射',
            title: '', subtitle: ''
          });
          api.note('当前：<b>' + BT[q.key].name + '</b>，ρ=' + BT[q.key].rho.toFixed(2) + ' g/cm³，c=' + BT[q.key].c + ' m/s' +
            ' &nbsp;|&nbsp; 临界角 <b>' + r0.criticalDeg.toFixed(0) + '°</b>' +
            ' &nbsp;|&nbsp; 20° 处 RL = <b>' + r0.lossDB.toFixed(2) + ' dB</b>（|R|=' + r0.amp.toFixed(3) + '）' +
            '<br><span class="kb-mini">f = ' + q.f.toFixed(0) + ' Hz；θ &lt; 临界角时曲线贴近 0（全内反射），越过临界角后迅速上翘 —— 这就是"小掠射角能传得远"的定量解释</span>');
        }
      })) +
      h2('c3-4', '3.4 坡度、滑跃与陆架坡折') +
      p('**上坡**：反射点水平间距收缩，声能向浅水堆积；爬坡的声线角度变陡，单位长度反射次数增加 → 附加损失增大，' +
        '但局部声强升高（"斜坡增亮"）。**下坡**：反射点间距拉长，部分声线在下坡段"滑出"波导进入深水，形成能量泄漏。') +
      p('**滑跃（bottom bounce）**：深海平原上，声线触底后以相同掠射角弹起，两次反射之间水平距离 ' + im('Δr ≈ 2H/tanθ') + '。' +
        'θ = 5°、H = 4000 m 时 Δr ≈ 91 km——这就是深海"海底反射路径"能跨越上百公里的几何原因（也是深海声呐常年在 3～5 次底反射后仍能收到信号的原因）。') +
      p('**陆架坡折**：水深从 200 m 陡变到 1000 m，等效于一个**水平方向的声速突变**（因为模态的本征值取决于水深）。' +
        '声线在此发生全内反射（被"关"在浅水）或透射（耦合进深水模态），是三维声场最典型的"水平折射"现象，' +
        '必须用三维或耦合模态模型才能算准 —— 本系统的 2D 方位切片近似会低估这一效应。') +
      h2('c3-5', '3.5 海山、峡谷与几何声影区') +
      p('海山可看作一个"半无限障碍"。若海山顶部距水面 h、声源深 z<sub>s</sub>、水平距离 L，则几何声影区的角宽约为：') +
      eq('3-2', 'Δθ ≈ arctan' + fr('(<i>h</i> − <i>z</i><sub>s</sub>)', '<i>L</i>') + '&nbsp;&nbsp;（阴影区长度 ≈ <i>L</i>）') +
      p('影区内并非"零场"：绕射（Fresnel 绕射）与侧面绕射仍能送入能量，实用上影区边缘 TL 比几何光学高 5～15 dB。' +
        '**海底峡谷**相反，它把浅水声能沿峡谷轴"导"向深水，表现为峡谷轴向上的异常低声级扩展。') +
      h2('c3-6', '3.6 地形是怎么进入数值模型的') +
      ul([
        '本系统用 **GEBCO 2026（15″）** 高程网格生成地形，按仿真区域裁剪并插值到模型网格；',
        '射线模型逐条声线求与海底的交点（分段线性插值），反射按局部坡度修正；',
        '简正波 / 抛物方程要求**水平缓变**（绝热近似），坡度 &gt; 3° 时误差迅速增大；',
        '网格分辨率不足会产生"阶梯地形"，引入虚假散射 —— 这是浅海仿真最常见的数值污染，本系统在坡折处自动加密。'
      ]);
  });

  /* ------------------------------------------------------------------ 第 4 章 */
  chapter('c4', '④ 传播算法与推导', '从流体方程到 Helmholtz、射线、简正波、抛物方程、波数积分', function () {
    return '' +
      h2('c4-1', '4.1 从流体方程到 Helmholtz 方程') +
      p('无粘、无旋、绝热的理想流体，三个基本方程是：') +
      eq('4-1', '连续性：&nbsp;' + fr('∂ρ', '∂<i>t</i>') + ' + ∇·(ρ<b>u</b>) = 0') +
      eq('4-2', '动量（欧拉）：&nbsp; ρ' + fr('D<b>u</b>', 'D<i>t</i>') + ' = ρ( ' + fr('∂<b>u</b>', '∂<i>t</i>') + ' + <b>u</b>·∇<b>u</b> ) = −∇<i>p</i>') +
      eq('4-3', '状态：&nbsp; <i>p</i> = <i>p</i>(ρ, <i>S</i>)&nbsp;⟹&nbsp; d<i>p</i> = <i>c</i><sup>2</sup>dρ&nbsp;,&nbsp; <i>c</i><sup>2</sup> = (∂<i>p</i>/∂ρ)<sub><i>S</i></sub>') +
      p('令 ' + im('ρ = ρ<sub>0</sub> + ρ′') + '、' + im('p = p<sub>0</sub> + p′') + '，扰动远小于背景（' + im('|ρ′| ≪ ρ<sub>0</sub>') + '、' + im('|u| ≪ c') + '），' +
        '舍去二阶小量：') +
      eq('4-4', fr('∂ρ′', '∂<i>t</i>') + ' + ρ<sub>0</sub>∇·<b>u</b> = 0&nbsp;,&nbsp; ρ<sub>0</sub>' + fr('∂<b>u</b>', '∂<i>t</i>') + ' = −∇<i>p</i>′&nbsp;,&nbsp; <i>p</i>′ = <i>c</i><sup>2</sup>ρ′') +
      p('对第一式取时间偏导、把后两式代入消去 ' + im('<b>u</b>') + ' 与 ρ′，得到**三维波动方程**：') +
      eq('4-5', '∇<sup>2</sup><i>p</i>′ − ' + fr('1', '<i>c</i><sup>2</sup>(<b>r</b>)') + fr('∂<sup>2</sup><i>p</i>′', '∂<i>t</i><sup>2</sup>') + ' = 0') +
      p('注意 ' + im('c = c(<b>r</b>)') + ' 已放进算子内（分层介质），这是与均匀介质的唯一但本质的差别。' +
        '设单频解 ' + im('p′ = P(<b>r</b>) e<sup>−iωt</sup>') + '，得**Helmholtz 方程**：') +
      eq('4-6', '∇<sup>2</sup><i>P</i> + <i>k</i><sup>2</sup>(<b>r</b>)<i>P</i> = 0&nbsp;,&nbsp; <i>k</i> = ω/<i>c</i>') +
      p('在轴对称（与方位无关）情形下取柱坐标 ' + im('(r, z)') + '：') +
      eq('4-7', fr('1', '<i>r</i>') + fr('∂', '∂<i>r</i>') + '( <i>r</i>' + fr('∂<i>P</i>', '∂<i>r</i>') + ' ) + ' + fr('∂<sup>2</sup><i>P</i>', '∂<i>z</i><sup>2</sup>') + ' + <i>k</i><sup>2</sup>(<i>z</i>)<i>P</i> = 0') +
      p('**下面四条技术路线，就是把 (4-6)/(4-7) 用四种不同方式求解。** 它们的差别不在物理，而在"用哪种近似换取效率"。') +

      h2('c4-2', '4.2 射线理论：高频渐近解') +
      p('射线理论假设波长远小于介质变化尺度（' + im('k → ∞') + '）。设解为 ' + im('P = A(<b>r</b>) e<sup>iωτ(<b>r</b>)</sup>') + '，' +
        '其中 τ 是**程函（相位）**，A 是振幅。代入 (4-6) 并按 ω 的幂次分离：') +
      eq('4-8', '<i>O</i>(ω<sup>2</sup>)：&nbsp; (∇τ)<sup>2</sup> = ' + fr('1', '<i>c</i><sup>2</sup>') + '&nbsp;&nbsp;—— 程函方程') +
      eq('4-9', '<i>O</i>(ω)：&nbsp; 2∇τ·∇<i>A</i> + <i>A</i>∇<sup>2</sup>τ = 0&nbsp;&nbsp;—— 输运方程') +
      p('(4-8) 是**一阶非线性偏微分方程**，其特征线就是**声线**。用特征线法可得射线方程：') +
      eq('4-10', fr('d', 'd<i>s</i>') + '( ' + fr('1', '<i>c</i>') + fr('d<b>r</b>', 'd<i>s</i>') + ' ) = ∇( ' + fr('1', '<i>c</i>') + ' )') +
      p('**水平分层介质**（c 只随 z 变）时，方程退化为两个守恒律：') +
      eq('4-11', fr('d', 'd<i>s</i>') + '( ' + fr('cos θ', '<i>c</i>') + ' ) = 0&nbsp;⟹&nbsp; ' + fr('cos θ', '<i>c</i>') + ' = <i>p</i>（常数）&nbsp;—— 斯涅尔定律') +
      p('再结合 ' + im('dz/dr = tan θ') + ' 与 ' + im('dθ/dr = −c′(z)/c(z)') + '（对 r 求导的结果，本模块的实验室 4 直接积分这两个方程），就得到声线轨迹。' +
        '对线性梯度，解析解是圆弧：') +
      eq('4-12', '<i>r</i>(<i>z</i>) = <i>r</i><sub>0</sub> + ' + fr('1', '<i>p g</i>') + '[ √(1 − <i>p</i><sup>2</sup><i>c</i><sub>0</sub><sup>2</sup>) − √(1 − <i>p</i><sup>2</sup><i>c</i><sup>2</sup>(<i>z</i>)) ]') +
      p('由输运方程(4-9)可证：**声强沿射线管守恒**，' + im('I(s)·J(s) = const') + '（J 为射线管截面），故') +
      eq('4-13', '<i>I</i>(<i>s</i>) = <i>I</i><sub>0</sub> · ' + fr('<i>c</i>(<i>s</i>)', '<i>c</i><sub>0</sub>') + ' · ' + fr('|cos θ<sub>0</sub>|', '<i>J</i>(<i>s</i>)') + '&nbsp;,&nbsp; <i>TL</i> = −10 log<sub>10</sub>(<i>I</i>/<i>I</i><sub>1</sub>)') +
      p('**局限**：① 影区边界处 J → 0，声强发散（**焦散**），几何射线给出无穷大；② 无法处理绕射、低频、波长尺度结构；' +
        '③ 只能给出"能量"不能给出"相干相位"。工程上用 **高斯束（Gaussian beam）** 或 **焦散修正** 打补丁 —— 本系统的射线模型采用前者。') +

      h2('c4-3', '4.3 简正波：分离变量与本征值问题') +
      p('把 (4-7) 分离变量，令 ' + im('P(r,z) = φ(z)·R(r)') + '，两边同除 ' + im('φR') + '：') +
      eq('4-14', fr('1', '<i>R</i>') + '[ ' + fr('1', '<i>r</i>') + fr('d', 'd<i>r</i>') + '(<i>r</i>' + fr('d<i>R</i>', 'd<i>r</i>') + ') ] = −[ ' + fr('1', 'φ') + fr('d<sup>2</sup>φ', 'd<i>z</i><sup>2</sup>') + ' + <i>k</i><sup>2</sup>(<i>z</i>) ] = <i>k</i><sub>r</sub><sup>2</sup>') +
      p('左边只含 r、右边只含 z，故等于常数 ' + im('k<sub>r</sub><sup>2</sup>') + '。径向方程是 Bessel 方程（解为 ' + im('H<sub>0</sub><sup>(1)</sup>(k<sub>r</sub> r)') + '），' +
        '深度方程是本征值问题：') +
      eq('4-15', fr('d<sup>2</sup>φ<sub>m</sub>', 'd<i>z</i><sup>2</sup>') + ' + [ <i>k</i><sup>2</sup>(<i>z</i>) − <i>k</i><sub>rm</sub><sup>2</sup> ] φ<sub>m</sub> = 0') +
      p('边界条件：海面压力释放 ' + im('φ(0) = 0') + '；海底处声压与法向振速连续：') +
      eq('4-16', 'φ 连续&nbsp;,&nbsp; ' + fr('1', 'ρ<sub>1</sub>') + fr('dφ', 'd<i>z</i>') + ' 连续') +
      p('对**均匀水层 + 半无限流体海底（Pekeris 波导）**，可解出本征值方程：') +
      eq('4-17', 'tan(<i>k</i><sub>z1</sub><i>H</i>) = − ' + fr('ρ<sub>1</sub> <i>k</i><sub>z2</sub>', 'ρ<sub>2</sub> <i>k</i><sub>z1</sub>') + '&nbsp;,&nbsp; <i>k</i><sub>z1</sub> = √(<i>k</i><sub>1</sub><sup>2</sup>−<i>k</i><sub>rm</sub><sup>2</sup>)&nbsp;,&nbsp; <i>k</i><sub>z2</sub> = √(<i>k</i><sub>rm</sub><sup>2</sup>−<i>k</i><sub>2</sub><sup>2</sup>)') +
      p('当 ' + im('k<sub>rm</sub> &lt; k<sub>2</sub>') + '（即 ' + im('k<sub>z2</sub>') + ' 变虚）时波不再被束缚 —— 给出**截止频率**：') +
      eq('4-18', '<i>f</i><sub>c,m</sub> = ' + fr('(2<i>m</i>−1) <i>c</i><sub>1</sub> <i>c</i><sub>2</sub>', '4<i>H</i> √(<i>c</i><sub>2</sub><sup>2</sup> − <i>c</i><sub>1</sub><sup>2</sup>)') + '&nbsp;&nbsp;(<i>m</i> = 1, 2, …)') +
      p('总场是全部传播模态之和（每条模态是一个"水平传播的波导模式"，带自己的相速与群速）：') +
      eq('4-19', '<i>P</i>(<i>r</i>,<i>z</i>) ≈ ' + fr('i', '√(8π<i>r</i>)') + ' <i>e</i><sup>−iπ/4</sup> Σ<sub><i>m</i></sub> φ<sub><i>m</i></sub>(<i>z</i><sub>s</sub>) φ<sub><i>m</i></sub>(<i>z</i>) ' + fr('<i>e</i><sup><i>i k</i><sub>rm</sub><i>r</i></sup>', '√<i>k</i><sub>rm</sub>')) +
      p('**物理意义**：每条模态以不同相速传播 → 到达时间不同 → **多途结构**；模态间干涉 → 距离上的**周期性起伏**（拍长 ' + im('2π/|k<sub>rm</sub>−k<sub>rn</sub>|') + '）。' +
        '低频、浅海模态少（2～10 条），高频、深海模态可达数百条；模态越多，简正波法越慢 —— 这是它在中高频失效的原因。') +
      fig(defLab('mode', {
        title: '实验室 7 · Pekeris 波导的模态',
        sub: '水深 H、频率 f 改变模态数与形状（c₁=1500、c₂=1700 m/s、ρ₂/ρ₁=1.8）　·　纵轴：深度 (m)',
        h: 250,
        ctl: [
          { k: 'H', label: '水深 H', min: 20, max: 400, step: 2, val: 100, unit: 'm', dp: 0 },
          { k: 'f', label: '频率 f', min: 10, max: 600, step: 5, val: 150, unit: 'Hz', dp: 0 }
        ],
        draw: function (cv, q, api) {
          var tk = T(), c1 = 1500, c2 = 1700, rho1 = 1.0, rho2 = 1.8;
          var mods = pekeris(q.H, q.f, c1, c2, rho1, rho2);
          var zs = [], N = 120;
          for (var i = 0; i < N; i++) zs.push(q.H * i / (N - 1));
          var series = mods.slice(0, 6).map(function (m, i) {
            return {
              z: zs, v: zs.map(function (z) { return Math.sin(m.kz1 * z); }),
              color: tk.series[i % tk.series.length], width: 1.8, label: '模态 ' + (i + 1)
            };
          });
          if (!series.length) series = [{ z: [0, q.H], v: [0, 0], color: tk.muted, width: 1, label: '无传播模态' }];
          P.profileChart(cv, {
            series: series, zMax: q.H, xLabel: '模态函数 φ(z)（归一化，海面 φ=0）',
            title: '', subtitle: '', legend: false
          });
          var fc1 = (1 * c1 * c2) / (4 * q.H * Math.sqrt(c2 * c2 - c1 * c1));
          api.note('传播模态数 <b style="color:var(--accent2)">M = ' + mods.length + '</b>' +
            ' &nbsp;|&nbsp; 第 1 阶截止频率 f<sub>c1</sub> = <b>' + fc1.toFixed(1) + ' Hz</b>' +
            ' &nbsp;|&nbsp; 当前 f/f<sub>c1</sub> = ' + (q.f / fc1).toFixed(1) + '（≈ 模态数）' +
            '<br><span class="kb-mini">模态形状近似 sin(mπz/H)：海面为零（压力释放），海底为有限值（不是零！）。频率升高 → 模态变密、数量线性增加</span>');
        }
      })) +
      cap('实验室 7：把频率降到 f<sub>c1</sub> 以下，模态数归零 —— 波"漏"进海底，只剩连续谱（侧波）。') +

      h2('c4-4', '4.4 抛物方程：单向传播 + 分裂步进') +
      p('工程上最常用的"中频、距离相关环境"模型。核心想法：声能主要沿 +r 方向前进，把场写成**柱面扩展包络 × 慢变修正**：') +
      eq('4-20', '<i>P</i>(<i>r</i>,<i>z</i>) = ψ(<i>r</i>,<i>z</i>) ' + fr('<i>e</i><sup><i>i k</i><sub>0</sub><i>r</i></sup>', '√<i>r</i>')) +
      p('代入 (4-7)，保留 ∂ψ/∂r 的一阶项、丢掉 ∂²ψ/∂r²（**单向传播近似**，等价于忽略背向散射），得**标准抛物方程**：') +
      eq('4-21', fr('∂ψ', '∂<i>r</i>') + ' = ' + fr('<i>i</i>', '2<i>k</i><sub>0</sub>') + '[ ' + fr('∂<sup>2</sup>ψ', '∂<i>z</i><sup>2</sup>') + ' + ( <i>k</i><sup>2</sup>(<i>z</i>) − <i>k</i><sub>0</sub><sup>2</sup> ) ψ ]') +
      p('该式可形式积分，再用**分裂步傅里叶（SSFT）**数值推进：把"折射算子"与"绕射算子"分开处理（Strang 分裂，二阶精度）：') +
      eq('4-22', 'ψ(<i>r</i>+Δ<i>r</i>) = <i>e</i><sup><i>i</i>(<i>k</i><sup>2</sup>−<i>k</i><sub>0</sub><sup>2</sup>)Δ<i>r</i>/(2<i>k</i><sub>0</sub>)</sup> · ℱ<sup>−1</sup>{ <i>e</i><sup>−<i>i k</i><sub>z</sub><sup>2</sup>Δ<i>r</i>/(2<i>k</i><sub>0</sub>)</sup> · ℱ{ψ} }') +
      p('第一步在**空间域**乘相位屏（折射），第二步在**波数域**乘传播子（绕射），中间用 FFT 往返。' +
        '每步一次 FFT，复杂度 ' + im('O(N log N)') + '，可处理几万步、几万个深度格点。') +
      p('**关键实现细节**（也是本系统调过的坑）：') +
      ul([
        '**垂向网格必须伸进底质**（否则网格底=压力释放面，能量全反射，与真实海底不符）；',
        '网格步长须满足 ' + im('Δz ≤ λ/2') + ' 以分辨全部传播角谱（否则高角度分量混叠成"伪影"）；',
        '标准 PE 的相位误差随角度三次方增长，有效角约 ±15°～±30°；**宽角 PE**（有理近似 / Padé 展开）可到 ±45°～±70°；',
        '海底用**复声速**（虚部=吸收）自然实现透射与衰减；',
        '不能处理背向散射、陡坡（&gt; 10°）、以及大角度横向绕射。'
      ]) +
      fig(defLab('pe', {
        title: '实验室 8 · 抛物方程实算的 TL 场',
        sub: '直接调用系统内核 peSlice（等声速水层 + 流体海底），改频率 / 声源深度 / 底质立刻重算',
        h: 250,
        ctl: [
          { k: 'f', label: '频率', min: 80, max: 800, step: 20, val: 300, unit: 'Hz', dp: 0 },
          { k: 'zs', label: '声源深度', min: 10, max: 190, step: 5, val: 60, unit: 'm', dp: 0 },
          { k: 'key', label: '底质', opts: [['clay', '黏土'], ['sand', '砂'], ['rock', '岩石']], val: 'sand' },
          { k: 'H', label: '水深', min: 60, max: 300, step: 10, val: 200, unit: 'm', dp: 0 }
        ],
        draw: function (cv, q, api) {
          var E = OAS.Env, PR = OAS.Prop;
          var env = E.defaultEnv();
          env.bottomDepth = q.H; env.bottomType = q.key;
          var nz = 21, zA = [], sA = [];
          for (var i = 0; i < nz; i++) { var z = q.H * i / (nz - 1); zA.push(z); sA.push({ z: z, c: 1500 }); }
          env.z = zA; env.ssp = sA;
          var nR = 161, Rmax = 15000;
          var cfg = {
            env: env, freq: q.f, srcDepth: q.zs, zMax: q.H * 1.0, maxRange: Rmax,
            nRange: nR, nDepth: 101, coherence: true, spreading: 'sph', spreadN: 15, nAzimuth: 1
          };
          var res = PR.peSlice(cfg, function () { return q.H; }, function () { return q.key; },
            U.linspace(0, Rmax, nR), U.linspace(0, q.H, 101));
          var tl = res.tl, nZ = 101;
          // 绝对标定：以 r=Δr 处声源深度上的 TL ≈ 20lg(r) 为锚点
          var k0 = Math.round(q.zs / q.H * (nZ - 1));
          var dr = Rmax / (nR - 1);
          // 绝对标定：取约 1.8 km 处（PE 近场 1 个平滑窗内不可信）的水柱 TL 对齐 20lg r
          var jc = clamp(Math.round(nR * 0.12), 2, nR - 3);
          var off = tl[jc * nZ + k0] - 20 * Math.log10(Math.max(1, jc * dr));
          var mat = [], zmin = 1e9, zmax = -1e9;
          for (var j = 0; j < nR; j++) {
            var col = [];
            for (var k = 0; k < nZ; k++) {
              var v = clamp(tl[j * nZ + k] - off, 30, 150);
              col.push(v); if (v < zmin) zmin = v; if (v > zmax) zmax = v;
            }
            mat.push(col);
          }
          var data = new Float32Array(nR * nZ);
          for (j = 0; j < nR; j++) for (k = 0; k < nZ; k++) data[j * nZ + k] = mat[j][k];
          P.heatmap(cv, {
            data: data, nx: nR, ny: nZ, xMin: 0, xMax: Rmax / 1000, yMin: 0, yMax: q.H,
            yAxisDown: true, zMin: zmin, zMax: Math.min(zmax, zmin + 70), cmap: 'turbo',
            xLabel: '距离 (km)', yLabel: '深度 (m)', cbLabel: 'TL (dB)', title: '', subtitle: ''
          });
          api.note('TL 范围 <b>' + zmin.toFixed(0) + '～' + zmax.toFixed(0) + ' dB</b>' +
            ' &nbsp;|&nbsp; 标定锚点 r = ' + (jc * dr / 1000).toFixed(1) + ' km（对齐 20 lg r）' +
            '<br><span class="kb-mini">等声速 + 硬底 → 规则的海底反射条纹；频率升高使条纹更密（波长变短）。换成黏土底可见能量快速衰减</span>');
        }
      })) +
      cap('实验室 8 是"真算"而不是示意：内核 peSlice 与 ③ 声场分析的 PE 模型是同一份代码，只是喂进了独立参数。') +

      h2('c4-5', '4.5 波数积分（FFP）：把 Green 函数写成谱积分') +
      p('对水平分层介质，Helmholtz 方程可用**波数域**的深度 Green 函数表示（对 r 作 Hankel 变换）：') +
      eq('4-23', '<i>P</i>(<i>r</i>,<i>z</i>) = ' + fr('<i>i</i>', '2') + ' ∫<sub>−∞</sub><sup>∞</sup> ' + fr('<i>Z</i>(<i>k</i><sub>r</sub>,<i>z</i>) <i>Z</i>(<i>k</i><sub>r</sub>,<i>z</i><sub>s</sub>)', '<i>k</i><sub>z</sub>(0) <i>k</i><sub>r</sub>') +
        ' <i>H</i><sub>0</sub><sup>(1)</sup>(<i>k</i><sub>r</sub><i>r</i>) <i>k</i><sub>r</sub> d<i>k</i><sub>r</sub>') +
      p('被积函数在复 ' + im('k<sub>r</sub>') + ' 平面上的结构决定了一切：') +
      ul([
        '**极点**（分母为零）：位于 ' + im('k<sub>r</sub> = k<sub>rm</sub>') + '，其留数贡献正是**简正波**——所以 FFP 与简正波在数学上是同一件事的两种算法；',
        '**分支点** ' + im('k<sub>r</sub> = k<sub>2</sub>') + '（海底波数）与分支割线：割线积分给出**连续谱**，对应沿界面传播的**侧波 / 底波**（head wave），在影区与近场是主导项；',
        '**绕积分路径**：把实轴积分解析延拓、绕开极点（留数求和）或绕割线，就是各家的"快速场程序"。'
      ]) +
      p('数值实现：把积分变量换成 ' + im('k<sub>r</sub> = k<sub>0</sub> sin α') + '（α 为等效掠射角），用 FFT 一次算出**全部距离**的场（这正是 FFP "Fast Field" 的含义）：' +
        '计算量 ' + im('O(N log N)') + '，且天然给出**全相位（相干）**场。缺点是：距离相关环境（变水深）处理困难，需要分段耦合。') +
      p('三者的关系可以一句记住：**FFP 是母体**，把积分路径压到极点 = 简正波，把高频渐近展开 = 射线。') +

      h2('c4-6', '4.6 工程近似：吸收与几何扩展') +
      p('不管用哪个模型，TL 总可以粗略拆成「扩展 + 吸收 + 边界」三项。**Thorp 吸收公式**（f 单位 kHz，结果 dB/km）：') +
      eq('4-24', 'α(<i>f</i>) = ' + fr('0.11 <i>f</i><sup>2</sup>', '1 + <i>f</i><sup>2</sup>') + ' + ' + fr('44 <i>f</i><sup>2</sup>', '4100 + <i>f</i><sup>2</sup>') +
        ' + 2.75×10<sup>−4</sup><i>f</i><sup>2</sup> + 0.003') +
      p('四项依次对应：**硼酸 B(OH)₃ 弛豫**（低频，~1 kHz 附近）、**硫酸镁 MgSO₄ 弛豫**（~50 kHz）、' +
        '**纯水粘滞**（随 f² 增长）、残余项。低频（&lt;1 kHz）α 只有 0.06 dB/km 量级 → 声波能传上千公里；' +
        '100 kHz 时 α ≈ 30 dB/km → 只能传几百米。这就是"低频远程、高频高分辨"的物理根源。') +
      p('几何扩展：球面（点源、无边界）20 lg r；柱面（全反射波导、能量被困在水平面）10 lg r；' +
        '实际海洋介于两者之间，可用可调律 ' + im('TL = 10·(n/10)·lg r') + '（n = 10 为柱面、20 为球面）描述：') +
      eq('4-25', '<i>TL</i>(<i>r</i>) = ' + fr('<i>n</i>', '10') + '·10 lg <i>r</i> + ' + fr('α <i>r</i>', '1000') + '&nbsp;&nbsp;（<i>r</i> 单位 m，α 单位 dB/km）') +
      fig(defLab('alpha', {
        title: '实验室 9 · 吸收与几何扩展',
        sub: 'THORP 吸收 + 球面 / 柱面 / 可调扩展',
        h: 220,
        ctl: [
          { k: 'lf', label: '频率', min: -1, max: 2, step: 0.02, val: 0.7, unit: '', dp: 2 },
          { k: 'n', label: '可调扩展 n', min: 10, max: 20, step: 1, val: 15, unit: '', dp: 0 },
          { k: 'rMax', label: '最大距离', min: 1, max: 200, step: 1, val: 50, unit: 'km', dp: 0 }
        ],
        draw: function (cv, q, api) {
          var tk = T(), E = OAS.Env;
          var fK = Math.pow(10, q.lf), fHz = fK * 1000, al = E.thorpDBperKm(fHz);
          var xs = [], sph = [], cyl = [], cus = [];
          var N = 200;
          for (var i = 0; i <= N; i++) {
            var rkm = q.rMax * i / N, r = Math.max(1, rkm * 1000);
            xs.push(rkm);
            sph.push(20 * Math.log10(r) + al * r / 1000);
            cyl.push(10 * Math.log10(r) + al * r / 1000);
            cus.push((q.n / 10) * 10 * Math.log10(r) + al * r / 1000);
          }
          P.lines(cv, {
            series: [
              { x: xs, y: sph, color: tk.series[0], width: 1.6, label: '球面 20 lg r' },
              { x: xs, y: cyl, color: tk.series[2], width: 1.6, label: '柱面 10 lg r', dash: [5, 3] },
              { x: xs, y: cus, color: tk.hi, width: 2.4, label: '可调 n=' + q.n.toFixed(0) + '（10·n/10·lg r）' }
            ],
            xMin: 0, xMax: q.rMax, yMin: 0, yMax: 120,
            xLabel: '距离 (km)', yLabel: '传播损失 TL (dB)', title: '', subtitle: ''
          });
          api.note('f = <b>' + (fK >= 1 ? fK.toFixed(1) + ' kHz' : (fK * 1000).toFixed(0) + ' Hz') + '</b>' +
            ' &nbsp;|&nbsp; α = <b>' + al.toFixed(3) + ' dB/km</b>' +
            ' &nbsp;|&nbsp; ' + q.rMax.toFixed(0) + ' km 处吸收损失 <b>' + (al * q.rMax).toFixed(1) + ' dB</b>' +
            '<br><span class="kb-mini">低频时三条曲线几乎平行（纯扩展控制）；高频时吸收项主导，曲线向上翘 —— 远程必须用低频</span>');
        }
      })) +
      h2('c4-7', '4.7 模型选型：什么时候用哪个') +
      table(['模型', '适用频段', '适用环境', '能给出', '不能给出'], [
        ['射线（含高斯束）', '&gt; 500 Hz（λ 小）', '深海、大尺度、任意坡度', '声线路径、会聚区/影区、到达角', '影区边界附近强度、低频绕射、焦散处发散'],
        ['简正波', '10 Hz～1 kHz', '水平分层 / 缓变、浅海', '模态结构、频散、相干场', '陡坡、强距离相关（需耦合）'],
        ['抛物方程', '50 Hz～3 kHz', '距离相关（变水深、内波）', '全场 TL、宽带、快速', '背向散射、大角度（&gt;30°）、陡坡'],
        ['波数积分 FFP', '10 Hz～2 kHz', '水平分层、近场精确', '全相位场、侧波/底波', '距离相关环境、高频（N 太大）']
      ]) +
      note('**本系统的实现对应**：射线 = 高斯束 + 焦散修正；简正波 = 分层本征值 + 模态求和；PE = 宽角 SSFT；FFP = 自适应谱积分。' +
        '四者共用同一套环境与边界条件，所以可以"同图对比"（③ 声场分析的「模型对比」按钮）——这也是检验数值实现是否自洽的最好办法：' +
        '**在各自适用区间内，四条曲线应当重合**。');
  });

  /* ------------------------------------------------------------------ 第 5 章 */
  /** 互补误差函数（Numerical Recipes 有理近似，|误差| < 1.2e-7） */
  function erfc(x) {
    var z = Math.abs(x), t = 1 / (1 + z / 2);
    var r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
      t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 +
        t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }
  function Qf(x) { return 0.5 * erfc(x / Math.SQRT2); }
  function Qinv(p) {
    var lo = -40, hi = 40;
    for (var i = 0; i < 120; i++) { var m = (lo + hi) / 2; if (Qf(m) > p) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }

  chapter('c5', '⑤ 传播损失与检测', '声呐方程、ROC 曲线、检测阈到底怎么来的', function () {
    return '' +
      h2('c5-1', '5.1 传播损失的定义与三种扩展') +
      p('TL 的定义必须带上参考距离，否则数值没有意义。本系统统一采用「**声源等效 1 m 处声压级**」约定：') +
      eq('5-1', '<i>TL</i>(<i>r</i>) ≡ <i>SL</i> − <i>RL</i>&nbsp;&nbsp;其中 <i>SL</i> = 20 lg(<i>p</i><sub>1m</sub>/1 μPa)') +
      p('于是接收端的声压级 ' + im('RL = SL − TL') + '。三种理想扩展：') +
      table(['传播条件', 'TL 表达式', '物理图像', '例子'], [
        ['球面扩展', '20 lg r', '能量向三维空间发散', '无边界自由场、深海近场'],
        ['柱面扩展', '10 lg r', '能量被困在水平面内（波导）', '理想表面声道、均匀浅海'],
        ['实际海洋', '10(n/10) lg r，n ≈ 12～18', '部分能量被边界"回收"', '浅海 15 lg r、深海 17～20 lg r']
      ]) +
      p('注意：**TL 与几何扩展不是一回事**。TL 是"总损失"，包含扩展 + 吸收 + 边界损失；实际浅海中 TL 有时比 20 lg r 还大（边界损失），' +
        '有时比 10 lg r 还小（会聚区聚焦）。') +
      h2('c5-2', '5.2 声呐方程的完整形式') +
      p('**被动声呐**（只听不发射）：') +
      eq('5-2', '<i>SE</i> = <i>SL</i> − <i>TL</i> − ( <i>NL</i> − <i>DI</i> ) − <i>DT</i> ≥ 0') +
      p('**主动声呐**（发射—目标反射—接收）：') +
      eq('5-3', '<i>SE</i> = <i>SL</i> − 2<i>TL</i> + <i>TS</i> − ( <i>NL</i> − <i>DI</i> ) − <i>DT</i> ≥ 0') +
      p('其中**目标强度 TS** 是目标"把多少入射声能反射回声源方向"的度量：') +
      eq('5-4', '<i>TS</i> = 10 lg( <i>I</i><sub>散射,1m</sub> / <i>I</i><sub>入射</sub> )&nbsp;&nbsp;[dB]') +
      p('典型值：大型潜艇艇艏/艇侧 10～25 dB（镜面反射），小型潜艇 −5～10 dB，鱼雷 0～10 dB，' +
        '鱼群 −30～−20 dB，水面舰艇 15～25 dB。**TS 与姿态角强相关**：正横方向最大，艏艉方向可低 20 dB 以上——这是潜艇"静默规避"的几何基础。') +
      h2('c5-3', '5.3 检测阈 DT 从哪里来：ROC 曲线') +
      p('接收机在噪声中判决"有目标/无目标"。设噪声为高斯，采用**相干（已知信号波形）检测**，则检测概率：') +
      eq('5-5', '<i>P</i><sub>d</sub> = <i>Q</i>( <i>Q</i><sup>−1</sup>(<i>P</i><sub>fa</sub>) − √(2·<i>SNR</i>) )&nbsp;&nbsp;,&nbsp;&nbsp; <i>Q</i>(<i>x</i>) = ' +
        fr('1', '√(2π)') + '∫<sub><i>x</i></sub><sup>∞</sup> <i>e</i><sup>−<i>t</i><sup>2</sup>/2</sup> d<i>t</i>') +
      p('**检测阈 DT** 就是达到指定 (' + im('P<sub>fa</sub>, P<sub>d</sub>') + ') 所需的输入信噪比（输出端、判决前的 SNR），单位 dB。' +
        '经典的"**6 dB 法则**"来自 ' + im('P<sub>fa</sub> = 10<sup>−4</sup>、P<sub>d</sub> = 0.5') + ' 时的相干检测门限。' +
        '注意：非相干检测（随机相位、未知包络）要再差 3～5 dB，这就是"检测阈"在不同系统里取值不同的原因。') +
      fig(defLab('roc', {
        title: '实验室 10 · ROC 曲线与检测阈',
        sub: '相干检测、高斯噪声；曲线族为不同输入 SNR　·　纵轴：检测概率 P<sub>d</sub>',
        h: 230,
        ctl: [
          { k: 'lfa', label: '虚警率 lg Pfa', min: -6, max: -1, step: 0.05, val: -3, unit: '', dp: 2 },
          { k: 'snr', label: '输入 SNR', min: 0, max: 25, step: 0.5, val: 10, unit: 'dB', dp: 1 }
        ],
        draw: function (cv, q, api) {
          var tk = T();
          var pfa = Math.pow(10, q.lfa), xs = [], N = 160;
          for (var i = 0; i <= N; i++) xs.push(-6 + 5 * i / N);
          var snrs = [0, 5, 10, 15, 20], series = [];
          snrs.forEach(function (s, i) {
            var d = Math.sqrt(2 * Math.pow(10, s / 10));
            series.push({
              x: xs, y: xs.map(function (l) { return Qf(Qinv(Math.pow(10, l)) - d); }),
              color: tk.series[i % tk.series.length], width: 1.5, label: 'SNR ' + s + ' dB',
              dash: s === 10 ? null : [4, 3]
            });
          });
          var pd = Qf(Qinv(pfa) - Math.sqrt(2 * Math.pow(10, q.snr / 10)));
          P.lines(cv, {
            series: series, xMin: -6, xMax: -1, yMin: 0, yMax: 1,
            xLabel: '虚警概率 lg Pfa', title: '', subtitle: '',
            fmtX: function (v) { return Math.pow(10, v).toExponential(0); }
          });
          // 当前工作点
          var g = cv.getContext('2d');
          var bx = 46 + (q.lfa + 6) / 5 * (cv.clientWidth - 64);
          var by = 26 + (cv.clientHeight - 72) * (1 - pd);
          g.save(); g.fillStyle = tk.hi;
          g.beginPath(); g.arc(bx, by, 4.5, 0, 2 * Math.PI); g.fill(); g.restore();
          var need = 10 * Math.log10(Math.pow(Qinv(pfa) - Qinv(0.5), 2) / 2);
          api.note('工作点：P<sub>fa</sub> = <b>' + pfa.toExponential(1) + '</b>，SNR = <b>' + q.snr.toFixed(1) +
            ' dB</b> ⟹ P<sub>d</sub> = <b style="color:var(--danger)">' + pd.toFixed(3) + '</b>' +
            '<br><span class="kb-mini">要达到 Pd=0.5 需 SNR ≥ ' + need.toFixed(1) + ' dB —— 这就是该虚警率下的"检测阈" DT</span>');
        }
      })) +
      cap('实验室 10：竖着看，同一条 Pfa 上 SNR 越低 Pd 越差；横着看，Pfa 放宽 10 倍约能换回 1～2 dB 的 SNR。') +
      h2('c5-4', '5.4 参数量级速查') +
      table(['参数', '符号', '典型范围', '备注'], [
        ['声源级（被动目标）', 'SL', '110～180 dB', '潜艇低速 110～130；商船 160～180'],
        ['发射声源级（主动）', 'SL', '200～235 dB', '受空化限制，随深度增加可提高'],
        ['传播损失', 'TL', '40～120 dB', '深海 50 km 约 75～90 dB'],
        ['环境噪声级', 'NL', '40～90 dB', '1 Hz 带内谱级；与海况/航运强相关'],
        ['指向性指数', 'DI', '0～30 dB', '阵增益，孔径越大越高'],
        ['检测阈', 'DT', '5～20 dB', '与 Pfa、Pd、相干性有关'],
        ['目标强度', 'TS', '−40～+25 dB', '潜艇 10～25，鱼群 −30～−20'],
        ['吸收系数', 'α', '0.06～30 dB/km', '1 kHz 约 0.06；100 kHz 约 30']
      ]);
  });

  /* ------------------------------------------------------------------ 第 6 章 */
  chapter('c6', '⑥ 附录 · 符号与读物', '符号表、常数、推荐教材', function () {
    return '' +
      h2('c6-1', '6.1 符号表') +
      table(['符号', '含义', '单位'], [
        ['<i>c</i>', '声速', 'm/s'],
        ['ρ', '密度', 'kg/m³（沉积物常用 g/cm³）'],
        ['<i>p</i>, <i>p</i><sub>rms</sub>', '声压、有效值', 'Pa（1 μPa = 10⁻⁶ Pa）'],
        ['<i>I</i>', '声强', 'W/m²'],
        ['<i>k</i> = ω/<i>c</i>', '波数', 'rad/m'],
        ['λ', '波长', 'm'],
        ['θ', '掠射角（相对水平面）', '°'],
        ['<i>p</i> = cosθ/<i>c</i>', '射线参数（不变量）', 's/m'],
        ['φ<sub>m</sub>, <i>k</i><sub>rm</sub>', '第 m 阶模态函数与本征值', '—, rad/m'],
        ['ψ', '抛物方程的约化场', '—'],
        ['<i>R</i>, RL', '反射系数、反射损失', '—, dB'],
        ['α', '吸收系数', 'dB/km（或 dB/λ）'],
        ['TL, SL, NL, DI, DT, TS', '声呐方程六参数', 'dB'],
        ['SE', '检测余量', 'dB'],
        ['<i>P</i><sub>d</sub>, <i>P</i><sub>fa</sub>', '检测概率、虚警概率', '—']
      ]) +
      h2('c6-2', '6.2 常数与换算') +
      ul([
        '参考声压：水声 1 μPa；空气 20 μPa（差 26 dB）',
        '参考声强：1 μPa 平面波在 ρc = 1.5×10⁶ Pa·s/m 时约 6.67×10⁻¹⁹ W/m²',
        '海水典型 ρc ≈ 1.5×10⁶ Pa·s/m（ρ ≈ 1024 kg/m³，c ≈ 1500 m/s）',
        '1 节 = 0.514 m/s；1 海里 = 1852 m；1 度纬度 ≈ 111.3 km',
        '温度：T(℃) = T(K) − 273.15；盐度单位 psu ≈ ‰'
      ]) +
      h2('c6-3', '6.3 延伸阅读') +
      ul([
        'Jensen, Kuperman, Porter, Schmidt, <i>Computational Ocean Acoustics</i>, 2nd ed., Springer, 2011.（数值方法圣经，第 4 章 PE、第 5 章简正波、第 6 章波数积分）',
        'Urick, <i>Principles of Underwater Sound</i>, 3rd ed., 1983.（声呐方程与工程直觉的最佳入口）',
        '汪德昭、尚尔昌，《水声学》，科学出版社.（中文经典，射线与简正波推导最完整）',
        '栾桂冬、张金铎、王仁乾，《压电换能器和换能器阵》（修订版），北京大学出版社.（换能器与阵的工程实现）',
        'Mackenzie, K. V., "Nine-term equation for sound speed in the oceans", <i>JASA</i> 70(3), 1981.',
        'Munk, W. H., "Sound channel in an exponentially stratified ocean", <i>JASA</i> 55(1), 1974.',
        'Thorp, W. H., "Analytic description of the low-frequency attenuation coefficient", <i>JASA</i> 42(1), 1967.',
        'Hamilton, E. L., "Geoacoustic modeling of the sea floor", <i>JASA</i> 68(5), 1980.',
        'Wenz, G. M., "Acoustic ambient noise in the ocean: spectra and sources", <i>JASA</i> 34(12), 1962.'
      ]) +
      note('本模块的所有公式与曲线都在浏览器内实时计算，源码见 <code>js/kb-module.js</code>；' +
        '涉及环境与底质的数据表直接复用系统内核（<code>OAS.Env</code>），因此与 ③ 声场分析的数值口径完全一致。');
  });

  /* ======================================================================
   * 四、Pekeris 波导模态求解（实验室 7）
   *   求 F(k_r) = ρ₂k_z1 sin(k_z1 H) + ρ₁k_z2 cos(k_z1 H) 在 (k₂, k₁) 内的零点。
   *   乘上 cos 后 F 连续（无极点），可直接扫描变号 + 二分。
   * ====================================================================*/
  function pekeris(H, f, c1, c2, rho1, rho2) {
    var k1 = 2 * Math.PI * f / c1, k2 = 2 * Math.PI * f / c2;
    if (!(k1 > k2)) return [];
    var N = 2400, prevKr = 0, prevF = 0, out = [];
    function F(kr) {
      var a = k1 * k1 - kr * kr, b = kr * kr - k2 * k2;
      var kz1 = Math.sqrt(Math.max(0, a)), kz2 = Math.sqrt(Math.max(0, b));
      return rho2 * kz1 * Math.sin(kz1 * H) + rho1 * kz2 * Math.cos(kz1 * H);
    }
    for (var i = 0; i <= N; i++) {
      var kr = k2 + (k1 - k2) * i / N;
      var Fv = F(kr);
      if (i > 0 && prevF * Fv < 0) {
        var lo = prevKr, hi = kr;
        for (var it = 0; it < 50; it++) {
          var mid = (lo + hi) / 2;
          if (F(lo) * F(mid) <= 0) hi = mid; else lo = mid;
        }
        var krm = (lo + hi) / 2;
        out.push({ kr: krm, kz1: Math.sqrt(Math.max(0, k1 * k1 - krm * krm)) });
      }
      prevKr = kr; prevF = Fv;
    }
    out.sort(function (a, b) { return b.kr - a.kr; });
    return out;
  }

  /* ======================================================================
   * 五、挂载 / 章节切换 / 事件
   * ====================================================================*/
  var mounted = false, actChap = null, lastW = 0;

  function buildToc(chapEl) {
    var list = document.getElementById('kb-toc-list');
    if (!list) return;
    var hs = chapEl ? chapEl.querySelectorAll('h2.kb-h2, h3.kb-h3') : [];
    list.innerHTML = Array.prototype.map.call(hs, function (h) {
      return '<a class="' + (h.tagName === 'H3' ? 'lv3' : 'lv2') + '" data-t="' + h.id + '">' +
        h.textContent.replace(/^\s+/, '') + '</a>';
    }).join('');
    list.onclick = function (e) {
      var a = e.target.closest('a[data-t]'); if (!a) return;
      var el = document.getElementById(a.getAttribute('data-t'));
      var main = document.getElementById('kb-main');
      if (el && main) main.scrollTop = Math.max(0, el.offsetTop - 10);
      Array.prototype.forEach.call(list.children, function (x) { x.classList.remove('on'); });
      a.classList.add('on');
    };
  }
  function mountLabsIn(chapEl) {
    var els = chapEl.querySelectorAll('[data-lab]');
    for (var i = 0; i < els.length; i++) {
      var id = els[i].getAttribute('data-lab');
      if (INST[id] || els[i].getAttribute('data-built')) continue;
      els[i].setAttribute('data-built', '1');
      var inst = buildLab(els[i]);
      if (inst) INST[id] = inst;
    }
  }
  function redrawActive() {
    if (!actChap) return;
    var els = actChap.querySelectorAll('[data-lab]');
    for (var i = 0; i < els.length; i++) {
      var inst = INST[els[i].getAttribute('data-lab')];
      if (inst && inst.el.offsetParent !== null) inst.quiet();
    }
  }
  function setChapter(id, quiet) {
    if (!mounted) KB.mount();          // 程序入口可能早于板块首次显示
    var found = null;
    CHAP.forEach(function (c) { if (c.id === id) found = c; });
    if (!found) found = CHAP[0];
    actChap = null;
    U.$$('#kb-main > .kb-chap').forEach(function (el) {
      var on = el.getAttribute('data-ch') === found.id;
      el.classList.toggle('active', on);
      if (on) actChap = el;
    });
    U.$$('#kb-chaptabs button').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-ch') === found.id); });
    if (!actChap) return found.id;
    var main = document.getElementById('kb-main');
    if (main) main.scrollTop = 0;
    buildToc(actChap);
    mountLabsIn(actChap);
    if (!quiet) requestAnimationFrame(redrawActive);
    return found.id;
  }

  KB.mount = function () {
    if (mounted) return;
    var host = document.getElementById('kb-wrap');
    if (!host) return;
    mounted = true;
    host.innerHTML =
      '<aside class="kb-toc"><div class="kb-toc-h">本章目录</div><div class="kb-toc-list" id="kb-toc-list"></div>' +
      '<div class="kb-toc-foot">共 ' + CHAP.length + ' 章 · ' + Object.keys(LAB).length +
      ' 个互动实验室<br><b>参数独立</b> · 不影响任何仿真</div></aside>' +
      '<main class="kb-main" id="kb-main">' + CHAP.map(function (c) {
        return '<section class="kb-chap" data-ch="' + c.id + '"><h1 class="kb-h1">' + c.name +
          '<span class="kb-cover">' + c.cover + '</span></h1>' + md(c.build()) + '</section>';
      }).join('') + '</main>';
    var tabs = document.getElementById('kb-chaptabs');
    if (tabs) {
      tabs.innerHTML = CHAP.map(function (c, i) {
        return '<button data-ch="' + c.id + '"' + (i === 0 ? ' class="active"' : '') + '>' +
          c.name.split(' ')[0] + ' ' + c.name.split(' ').slice(1).join(' ') + '</button>';
      }).join('');
      tabs.onclick = function (e) {
        var b = e.target.closest('button[data-ch]');
        if (b) setChapter(b.getAttribute('data-ch'));
      };
    }
    var main = document.getElementById('kb-main');
    if (main) main.addEventListener('scroll', function () {
      var st = main.scrollTop + 14, cur = null;
      var list = document.getElementById('kb-toc-list');
      if (!list) return;
      U.$$('#kb-toc-list a').forEach(function (a) {
        var el = document.getElementById(a.getAttribute('data-t'));
        if (el && el.offsetTop <= st) cur = a;
      });
      if (cur) {
        U.$$('#kb-toc-list a').forEach(function (a) { a.classList.toggle('on', a === cur); });
      }
    }, { passive: true });
    setChapter(CHAP[0].id, true);
  };

  /** 面板显示时调用（app.js 在切到基础知识板块时） */
  KB.onShow = function () {
    KB.mount();
    var st = document.getElementById('stage');
    if (st) lastW = st.clientWidth;
    requestAnimationFrame(function () {
      redrawActive();
      setTimeout(redrawActive, 120);
    });
  };
  /** 尺寸变化（窗口 / 分隔条）—— 只在可见时重画 */
  KB.onResize = function () {
    var host = document.getElementById('kb-wrap');
    if (!host || host.offsetParent === null) return;
    if (Math.abs(host.clientWidth - lastW) < 2) return;
    lastW = host.clientWidth;
    redrawActive();
  };

  KB.setChapter = setChapter;
  KB.chapters = function () { return CHAP.map(function (c) { return { id: c.id, name: c.name }; }); };
  KB.chapter = function () { return actChap ? actChap.getAttribute('data-ch') : null; };
  KB.labIds = function () { return Object.keys(LAB); };
  KB.labVal = function (id, k) { return INST[id] ? INST[id].p[k] : undefined; };
  /** 程序入口：设定实验室参数并重画（自动挂载 / 切到所在章节） */
  KB.setLab = function (id, k, v) {
    var inst = INST[id];
    if (!inst) {
      var host = document.querySelector('[data-lab="' + id + '"]');
      if (!host) return false;
      var chap = host.closest('.kb-chap');
      if (chap) setChapter(chap.getAttribute('data-ch'), true);
      inst = INST[id];
      if (!inst) return false;
    }
    // 目标实验室若在其它章（画布宽度为 0，draw 会直接返回），先切到它所在的章
    if (inst && !inst.cv.clientWidth) {
      var owner = inst.el.closest('.kb-chap');
      if (owner) setChapter(owner.getAttribute('data-ch'), true);
    }
    inst.p[k] = (typeof v === 'string') ? v : Number(v);
    var inp = inst.el.querySelector('[data-k="' + k + '"]');
    if (inp) inp.value = v;
    inst.redraw();
    return true;
  };
  KB.redraw = function () { redrawActive(); };
  KB.info = function () {
    if (!mounted) KB.mount();          // 诊断钩子：未挂载时按需挂载，保证读数可用
    var host = document.getElementById('kb-wrap');
    var labs = Object.keys(INST).map(function (k) {
      var i = INST[k];
      return { id: k, w: i.cv.clientWidth, h: i.cv.clientHeight, note: (i.noteEl.textContent || '').slice(0, 60) };
    });
    return {
      mounted: mounted, chapter: KB.chapter(), chapters: CHAP.length,
      labs: Object.keys(LAB).length, built: labs.length,
      w: host ? host.clientWidth : 0, h: host ? host.clientHeight : 0,
      toc: (document.getElementById('kb-toc-list') || {}).children ? document.getElementById('kb-toc-list').children.length : 0,
      labInfo: labs
    };
  };

  if (OAS.Theme && OAS.Theme.onChange) OAS.Theme.onChange(function () { redrawActive(); });

})(window.OAS);
