/* ============================================================================
 * spectrum-editor.js —— V6.0 噪声谱编辑器（连续谱声源的谱形/线谱交互编辑）
 *
 * 设计要点（声学依据）：
 *  - 舰船 / 潜艇辐射噪声 = 连续谱（螺旋桨空化 + 机械宽带）+ 线谱（轴频、
 *    叶频及其谐波、柴油机发火频率、汽轮机 / 减速齿轮啮合频率、辅机泵叶频）；
 *  - 连续谱以「谱级 dB re 1μPa²/Hz」编辑，log f 轴分段线性（水声通用画法）；
 *  - 线谱以「单音声级 dB re 1μPa」编辑（离散音，功率直接叠加）；
 *  - 总声源级 SL = 10·log10(∫10^(PSD/10)df + Σ10^(L/10))，实时积分显示；
 *  - 编辑结果写入 src.spec，noiseWave 按 FFT 域谱成形（谱真实进入信号链）。
 *
 * 交互：
 *  - 拖拽节点（●）：调整该频率处谱级（横轴亦可移动频率）；
 *  - 拖拽谱段（曲线上两节点之间）：整段抬升 / 压低；
 *  - 拖拽线谱（◆）：调该线谱声级；
 *  - 双击节点 / 线谱：删除；工具行「✚节点 / ✚线谱」模式下单击空白处添加；
 *  - 右栏物理模板一键生成线谱族：螺旋桨（轴频+叶频谐波）、主机（发火频率
 *    及谐波）、汽轮机减速齿轮（啮合频率及谐波）、辅机泵（叶频及谐波）。
 * ==========================================================================*/
(function (OAS) {
  'use strict';
  const U = OAS.util, S = OAS.Source;
  const SE = {};
  let root = null;          // 弹窗根节点
  let cv = null, ctx = null;
  let st = null;            // 编辑状态 {knots, lines, mode, hover, drag, hist}
  let cb = null;            // 应用回调
  let curSrc = null;
  let fMax = 10000;
  /* V6.7：环境噪声（ambient）模式 —— 同一编辑器服务海洋环境噪声谱：
   * 文案改「总噪声级 NL（dB re 1μPa，接收点处）」、隐藏舰船线谱物理模板、
   * 「重置谱形」回到当前海况/航运预设（opts.presetSpec()）。 */
  let amb = false;
  let ambPreset = null;

  /* ---------- 坐标变换（log f 轴） ---------- */
  const PAD = { l: 52, r: 14, t: 30, b: 34 };
  let yLo = 0, yHi = 100;
  const xOf = f => PAD.l + (Math.log(f / S.SPEC_FMIN) / Math.log(fMax / S.SPEC_FMIN)) * (cv.width - PAD.l - PAD.r);
  const fOf = x => S.SPEC_FMIN * Math.pow(fMax / S.SPEC_FMIN, (x - PAD.l) / (cv.width - PAD.l - PAD.r));
  const yOf = db => PAD.t + (1 - (db - yLo) / (yHi - yLo)) * (cv.height - PAD.t - PAD.b);
  const dbOf = y => yLo + (1 - (y - PAD.t) / (cv.height - PAD.t - PAD.b)) * (yHi - yLo);

  function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }

  /* ---------- 主入口 ----------
   * src：声源对象（旧口径）或 { name, spec } 伪对象（环境噪声）；
   * opts.ambient：环境噪声模式；opts.presetSpec()：返回该模式的预设谱。 */
  SE.open = function (src, onApply, opts) {
    if (!src) return;
    curSrc = src; cb = onApply;
    amb = !!(opts && opts.ambient);
    ambPreset = (amb && opts && opts.presetSpec) ? opts.presetSpec : null;
    const base = src.spec ? { knots: src.spec.knots, lines: src.spec.lines }
      : (amb && ambPreset ? ambPreset() : S.defaultSpec(src));
    // 无谱 → 由既有参数生成默认谱（与当前 SL / 线谱结构自洽）
    st = {
      knots: base.knots.map(p => [p[0], p[1]]),
      lines: (base.lines || []).map(l => Object.assign({}, l)),
      mode: 'drag', hover: null, drag: null, hist: []
    };
    fMax = Math.max(10000, Math.max(100, ...st.lines.map(l => l.f)) * 1.2, st.knots[st.knots.length - 1][0] * 1.2);
    build();
    document.getElementById('spe-root') && document.getElementById('spe-root').remove();
    document.body.appendChild(root);
    root.classList.add('show');
    update();                                    // 读数同步填充（不依赖布局 / rAF）
    requestAnimationFrame(() => { fit(); draw(); update(); });
  };
  SE.close = function () { if (root) root.classList.remove('show'); };
  SE.isOpen = () => !!(root && root.classList.contains('show'));
  SE.state = () => st;                 // 只读调试口（探针/截图工具用）
  SE.geom = () => ({ fMax: fMax, yLo: yLo, yHi: yHi, PAD: PAD,
    xOf: f => xOf(f), yOf: db => yOf(db) });   // 坐标换算（canvas 内部坐标）

  /* ---------- 弹窗骨架 ---------- */
  function build() {
    root = document.createElement('div');
    root.id = 'spe-root'; root.className = 'spe-mask';
    root.innerHTML =
      '<div class="spe-box">' +
      ' <div class="spe-head"><span class="spe-title">噪声谱编辑器 · <b id="spe-name"></b></span>' +
      '  <span class="sub">连续谱 dB re 1μPa²/Hz ｜ 线谱 dB re 1μPa ｜ log f</span>' +
      '  <button class="spe-x" title="关闭">×</button></div>' +
      ' <div class="spe-main">' +
      '  <div class="spe-left">' +
      '   <div class="spe-tools">' +
      '    <button class="spe-mode active" data-m="drag">↕ 拖拽编辑</button>' +
      '    <button class="spe-mode" data-m="knot">✚ 连续谱节点</button>' +
      '    <button class="spe-mode" data-m="line">✚ 线谱</button>' +
      '    <span class="sep"></span>' +
      '    <button class="spe-act" id="spe-undo">撤销</button>' +
      '    <button class="spe-act" id="spe-reset">重置谱形</button>' +
      '    <span class="spe-hint">拖节点/谱段调连续谱 · 拖◆调线谱 · 双击删除</span>' +
      '   </div>' +
      '   <canvas id="spe-cv"></canvas>' +
      '   <div class="spe-status" id="spe-status">—</div>' +
      '  </div>' +
      '  <div class="spe-right">' +
      '   <div class="spe-card big"><div class="k">总声源级 SL</div><div class="v" id="spe-sl">—</div><div class="k2">dB re 1μPa·m（应用后写入声源）</div></div>' +
      '   <div class="spe-card"><div class="row"><span>连续谱总级</span><b id="spe-cont">—</b></div>' +
      '    <div class="row"><span>线谱总级</span><b id="spe-linesl">—</b></div>' +
      '    <div class="row"><span>线谱功率占比</span><b id="spe-ratio">—</b></div>' +
      '    <div class="row"><span>线谱条数</span><b id="spe-nl">—</b></div></div>' +
      '   <div class="spe-card"><div class="k">频段声级（dB）</div>' +
      '    <div class="band"><input id="spe-f1" type="number" value="10"><span>~</span>' +
      '    <input id="spe-f2" type="number" value="1000"><span>Hz</span><b id="spe-band">—</b></div></div>' +
      '   <div class="spe-card"><div class="k">线谱物理模板</div>' +
      '    <button class="spe-tpl" data-t="prop">螺旋桨（轴频 + 叶频谐波）</button>' +
      '    <div class="tpl-form" id="tpl-prop" style="display:none"></div>' +
      '    <button class="spe-tpl" data-t="engine">主机柴油机（发火频率）</button>' +
      '    <div class="tpl-form" id="tpl-engine" style="display:none"></div>' +
      '    <button class="spe-tpl" data-t="gear">汽轮机 / 减速齿轮（啮合频率）</button>' +
      '    <div class="tpl-form" id="tpl-gear" style="display:none"></div>' +
      '    <button class="spe-tpl" data-t="pump">辅机泵（叶频）</button>' +
      '    <div class="tpl-form" id="tpl-pump" style="display:none"></div>' +
      '   </div>' +
      '   <div class="spe-card grow"><div class="k">线谱列表</div><div class="spe-linelist" id="spe-lines"></div></div>' +
      '  </div>' +
      ' </div>' +
      ' <div class="spe-foot"><span class="note">应用后：SL 由谱积分锁定 · 发射波形按此谱成形</span>' +
      '  <button class="btn" id="spe-cancel">取 消</button>' +
      '  <button class="btn primary" id="spe-ok">应用到声源</button></div>' +
      '</div>';
    root.querySelector('#spe-name').textContent = curSrc.name;
    root.querySelector('.spe-x').onclick = SE.close;
    root.querySelector('#spe-cancel').onclick = SE.close;
    root.querySelector('#spe-ok').onclick = apply;
    root.addEventListener('mousedown', e => { if (e.target === root) SE.close(); });
    cv = root.querySelector('#spe-cv'); ctx = cv.getContext('2d');
    // 模式按钮
    root.querySelectorAll('.spe-mode').forEach(b => {
      b.onclick = () => {
        st.mode = b.dataset.m;
        root.querySelectorAll('.spe-mode').forEach(x => x.classList.toggle('active', x === b));
        cv.style.cursor = st.mode === 'drag' ? 'crosshair' : 'copy';
      };
    });
    if (amb) {
      // 环境噪声模式：标题 / 读数卡 / 页脚文案 + 隐藏舰船线谱物理模板
      const tt = root.querySelector('.spe-title');
      tt.childNodes[0].textContent = '海洋环境噪声谱编辑器 · ';
      const card = root.querySelector('#spe-sl').closest('.spe-card');
      card.querySelector('.k').textContent = '总噪声级 NL';
      card.querySelector('.k2').textContent = 'dB re 1μPa（接收点处，10 Hz~10 kHz 积分）';
      const tplCard = root.querySelector('.spe-tpl') && root.querySelector('.spe-tpl').closest('.spe-card');
      if (tplCard) tplCard.style.display = 'none';
      root.querySelector('.spe-foot .note').textContent = '应用后：接收信号按此谱叠加海洋环境噪声（重选海况 / 航运将重置为预设谱）';
      root.querySelector('.sub').textContent = '连续谱 dB re 1μPa²/Hz ｜ Wenz/Knudsen 海洋环境噪声 ｜ log f';
    }
    root.querySelector('#spe-undo').onclick = undo;
    root.querySelector('#spe-reset').onclick = () => { pushHist(); reset(); draw(); update(); };
    root.querySelector('#spe-f1').oninput = root.querySelector('#spe-f2').oninput = update;
    // 模板
    root.querySelectorAll('.spe-tpl').forEach(b => {
      b.onclick = () => {
        const f = root.querySelector('#tpl-' + b.dataset.t);
        const open = f.style.display !== 'none';
        root.querySelectorAll('.tpl-form').forEach(x => x.style.display = 'none');
        if (!open) { f.style.display = ''; f.innerHTML || fillTpl(b.dataset.t, f); }
      };
    });
    bindCanvas();
  }

  function fit() {
    /* 用 canvas 自身的 CSS 尺寸设 attr（不用父容器 —— 父容器含 padding，
     * 会使 attr > CSS，绘制坐标与鼠标坐标错位、拖拽命中失败） */
    const r = cv.getBoundingClientRect();
    cv.width = Math.max(420, Math.floor(r.width));
    cv.height = Math.max(300, Math.floor(r.height));
    autoY();
  }
  function autoY() {
    let lo = Infinity, hi = -Infinity;
    for (const k of st.knots) { lo = Math.min(lo, k[1]); hi = Math.max(hi, k[1]); }
    for (const l of st.lines) { if (l.on === false) continue; lo = Math.min(lo, l.lvl); hi = Math.max(hi, l.lvl); }
    if (!isFinite(lo)) { lo = 30; hi = 90; }
    const pad = Math.max(10, (hi - lo) * 0.18);
    yLo = Math.floor((lo - pad) / 10) * 10;
    yHi = Math.ceil((hi + pad) / 10) * 10;
    if (yHi - yLo < 30) { yHi = yLo + 30; }
  }

  /* ---------- 绘制 ---------- */
  function draw() {
    const W = cv.width, H = cv.height;
    const ink = css('--ink') || '#dde7f0', muted = css('--muted') || '#7c90a4',
      grid = css('--line') || '#2a3a4a', panel = css('--panel') || '#15202b';
    const accent = '#4da3ff', lineC = '#ff7043';
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = panel; ctx.fillRect(0, 0, W, H);
    // 网格
    ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.fillStyle = muted; ctx.font = '10px sans-serif';
    const ticks = [];
    for (let d = 1; d <= 10000; d *= 10) for (const m of [1, 2, 5]) { const f = d * m; if (f >= S.SPEC_FMIN && f <= fMax) ticks.push(f); }
    ctx.textAlign = 'center';
    for (const f of ticks) {
      const x = xOf(f);
      ctx.globalAlpha = (Math.log10(f) % 1 === 0) ? 0.55 : 0.25;
      ctx.beginPath(); ctx.moveTo(x, PAD.t); ctx.lineTo(x, H - PAD.b); ctx.stroke();
      ctx.globalAlpha = 1;
      if (Math.log10(f) % 1 === 0 || f === 5) ctx.fillText(f >= 1000 ? (f / 1000) + 'k' : f, x, H - PAD.b + 14);
    }
    ctx.textAlign = 'right';
    for (let db = Math.ceil(yLo / 10) * 10; db <= yHi; db += 10) {
      const y = yOf(db);
      ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(W - PAD.r, y); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillText(db, PAD.l - 6, y + 3);
    }
    // 轴标签
    ctx.save(); ctx.fillStyle = muted; ctx.textAlign = 'center'; ctx.font = '10.5px sans-serif';
    ctx.fillText('频率 Hz（对数刻度）', (PAD.l + W - PAD.r) / 2, H - 4);
    ctx.translate(11, (PAD.t + H - PAD.b) / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillText('谱级 dB re 1μPa²/Hz', 0, 0); ctx.restore();
    // 连续谱曲线 + 填充
    ctx.beginPath();
    st.knots.forEach((k, i) => { const x = xOf(k[0]), y = yOf(k[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.lineTo(xOf(st.knots[st.knots.length - 1][0]), H - PAD.b);
    ctx.lineTo(xOf(st.knots[0][0]), H - PAD.b);
    ctx.closePath();
    ctx.fillStyle = 'rgba(77,163,255,0.13)'; ctx.fill();
    ctx.beginPath();
    st.knots.forEach((k, i) => { const x = xOf(k[0]), y = yOf(k[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.strokeStyle = accent; ctx.lineWidth = 2; ctx.stroke();
    // 节点
    st.knots.forEach((k, i) => {
      ctx.beginPath(); ctx.arc(xOf(k[0]), yOf(k[1]), 5, 0, 7);
      ctx.fillStyle = (st.hover && st.hover.t === 'knot' && st.hover.i === i) ? '#fff' : accent;
      ctx.fill(); ctx.strokeStyle = panel; ctx.lineWidth = 1.5; ctx.stroke();
    });
    // 线谱
    for (let i = 0; i < st.lines.length; i++) {
      const l = st.lines[i];
      if (l.on === false) continue;
      const x = xOf(Math.max(S.SPEC_FMIN, Math.min(fMax, l.f))), y = yOf(l.lvl);
      ctx.strokeStyle = lineC; ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, H - PAD.b); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 6, y); ctx.closePath();
      ctx.fillStyle = (st.hover && st.hover.t === 'line' && st.hover.i === i) ? '#fff' : lineC; ctx.fill();
    }
    // 拖拽段高亮
    if (st.drag && st.drag.t === 'seg') {
      const a = st.knots[st.drag.i], b = st.knots[st.drag.i + 1];
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(xOf(a[0]), yOf(a[1])); ctx.lineTo(xOf(b[0]), yOf(b[1])); ctx.stroke();
    }
    // 悬停十字线
    if (st.hover && st.hover.px) {
      ctx.strokeStyle = 'rgba(160,180,200,0.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(st.hover.px, PAD.t); ctx.lineTo(st.hover.px, H - PAD.b);
      ctx.moveTo(PAD.l, st.hover.py); ctx.lineTo(W - PAD.r, st.hover.py); ctx.stroke();
    }
  }

  /* ---------- 命中检测 ---------- */
  function hit(px, py) {
    for (let i = 0; i < st.lines.length; i++) {
      const l = st.lines[i]; if (l.on === false) continue;
      const x = xOf(Math.max(S.SPEC_FMIN, Math.min(fMax, l.f))), y = yOf(l.lvl);
      if (Math.hypot(px - x, py - y) < 9) return { t: 'line', i };
    }
    for (let i = 0; i < st.knots.length; i++) {
      if (Math.hypot(px - xOf(st.knots[i][0]), py - yOf(st.knots[i][1])) < 9) return { t: 'knot', i };
    }
    // 谱段（点到线段距离）
    for (let i = 0; i < st.knots.length - 1; i++) {
      const x1 = xOf(st.knots[i][0]), y1 = yOf(st.knots[i][1]);
      const x2 = xOf(st.knots[i + 1][0]), y2 = yOf(st.knots[i + 1][1]);
      const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L2)) : 0;
      if (Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)) < 7) return { t: 'seg', i };
    }
    return null;
  }

  function bindCanvas() {
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.onmousemove = e => {
      const { x, y } = pos(e);
      st.hover = Object.assign(hit(x, y) || {}, { px: x, py: y });
      const f = fOf(x), db = dbOf(y);
      let txt = 'f = ' + f.toFixed(f < 100 ? 2 : 0) + ' Hz ｜ 谱级 ' + db.toFixed(1) + ' dB re 1μPa²/Hz' +
        ' ｜ 连续谱此处 ' + S.specPSD(st.knots, f).toFixed(1) + ' dB';
      if (st.hover.t === 'line') { const l = st.lines[st.hover.i]; txt = '线谱：' + l.f.toFixed(1) + ' Hz · ' + l.lvl.toFixed(1) + ' dB re 1μPa · ' + (l.label || ''); }
      if (st.hover.t === 'knot') txt = '节点：' + st.knots[st.hover.i][0].toFixed(1) + ' Hz · ' + st.knots[st.hover.i][1].toFixed(1) + ' dB（双击删除）';
      if (st.hover.t === 'seg') txt = '谱段：拖拽整段抬升 / 压低（' + st.knots[st.hover.i][0].toFixed(0) + '~' + st.knots[st.hover.i + 1][0].toFixed(0) + ' Hz）';
      root.querySelector('#spe-status').textContent = txt;
      // 拖拽处理
      if (st.drag) {
        const db = dbOf(y);
        if (st.drag.t === 'knot') {
          const k = st.knots[st.drag.i];
          k[1] = Math.round(db * 10) / 10;
          const fMin = st.drag.i === 0 ? S.SPEC_FMIN : st.knots[st.drag.i - 1][0] * 1.05;
          const fMaxL = st.drag.i === st.knots.length - 1 ? fMax : st.knots[st.drag.i + 1][0] * 0.95;
          k[0] = Math.round(Math.max(fMin, Math.min(fMaxL, f)) * 100) / 100;
        } else if (st.drag.t === 'seg') {
          const d = db - st.drag.db0;
          st.knots[st.drag.i][1] = Math.round((st.drag.a0 + d) * 10) / 10;
          st.knots[st.drag.i + 1][1] = Math.round((st.drag.b0 + d) * 10) / 10;
        } else if (st.drag.t === 'line') {
          st.lines[st.drag.i].lvl = Math.round(db * 10) / 10;
        }
        draw(); update();
      } else {
        draw();
      }
    };
    cv.onmouseleave = () => { st.hover = null; if (!st.drag) draw(); };
    cv.onmousedown = e => {
      const { x, y } = pos(e);
      const h = hit(x, y);
      if (st.mode === 'knot' && (!h || h.t === 'seg')) {
        pushHist();
        const f = fOf(x), db = dbOf(y);
        let at = st.knots.findIndex(k => k[0] > f);
        if (at < 0) at = st.knots.length - 1;
        st.knots.splice(at, 0, [Math.round(f * 100) / 100, Math.round(db * 10) / 10]);
        draw(); update(); return;
      }
      if (st.mode === 'line' && !h) {
        pushHist();
        st.lines.push({ f: Math.round(fOf(x) * 100) / 100, lvl: Math.round(dbOf(y) * 10) / 10, label: '手添线谱', on: true });
        draw(); update(); return;
      }
      if (!h) return;
      pushHist();
      if (h.t === 'knot') st.drag = { t: 'knot', i: h.i };
      else if (h.t === 'line') st.drag = { t: 'line', i: h.i };
      else st.drag = { t: 'seg', i: h.i, db0: dbOf(y), a0: st.knots[h.i][1], b0: st.knots[h.i + 1][1] };
    };
    window.addEventListener('mouseup', () => { if (st && st.drag && root && root.classList.contains('show')) { st.drag = null; autoY(); draw(); } });
    cv.ondblclick = e => {
      const { x, y } = pos(e);
      const h = hit(x, y);
      if (!h) return;
      pushHist();
      if (h.t === 'knot' && st.knots.length > 2) st.knots.splice(h.i, 1);
      else if (h.t === 'line') st.lines.splice(h.i, 1);
      draw(); update();
    };
  }

  /* ---------- 线谱物理模板 ---------- */
  const TPL = {
    prop: { name: '螺旋桨', paras: [['轴转速', 'rpm', 90], ['桨叶数', '叶', 5], ['谐波数', '个', 6]],
      gen(p) {
        const fs = p[0] / 60, fb = fs * p[1], out = [];
        out.push({ f: fs, tag: '轴频' });
        for (let h = 1; h <= p[2]; h++) out.push({ f: fb * h, tag: '叶频' + (h > 1 ? '×' + h : '') });
        return out;
      } },
    engine: { name: '主机柴油机（四冲程）', paras: [['转速', 'rpm', 900], ['气缸数', '缸', 6], ['谐波数', '个', 4]],
      gen(p) {
        const ff = p[0] / 60 * p[1] / 2, out = [];
        for (let h = 1; h <= p[2]; h++) out.push({ f: ff * h, tag: '发火频率' + (h > 1 ? '×' + h : '') });
        return out;
      } },
    gear: { name: '汽轮机减速齿轮', paras: [['高速轴转速', 'rpm', 3600], ['齿轮齿数', '齿', 14], ['谐波数', '个', 3]],
      gen(p) {
        const fm = p[0] / 60 * p[1], out = [];
        for (let h = 1; h <= p[2]; h++) out.push({ f: fm * h, tag: '啮合频率' + (h > 1 ? '×' + h : '') });
        return out;
      } },
    pump: { name: '辅机泵', paras: [['转速', 'rpm', 1800], ['叶轮叶片数', '片', 5], ['谐波数', '个', 2]],
      gen(p) {
        const fp = p[0] / 60 * p[1], out = [];
        for (let h = 1; h <= p[2]; h++) out.push({ f: fp * h, tag: '泵叶频' + (h > 1 ? '×' + h : '') });
        return out;
      } }
  };
  function fillTpl(key, host_) {
    const t = TPL[key];
    const box = document.createElement('div'); box.className = 'tpl-body';
    t.paras.forEach((p, i) => {
      const r = document.createElement('label'); r.className = 'tpl-par';
      r.innerHTML = '<span>' + p[0] + ' (' + p[1] + ')</span>';
      const inp = document.createElement('input'); inp.type = 'number'; inp.value = p[2]; inp.min = 1; inp.step = 1;
      r.appendChild(inp); box.appendChild(r); box['p' + i] = inp;
    });
    const go = document.createElement('button'); go.className = 'spe-tpl-go'; go.textContent = '生成线谱';
    const hint = document.createElement('div'); hint.className = 'tpl-hint';
    hint.textContent = '频率 = ' + freqFormula(key);
    go.onclick = () => {
      pushHist();
      const items = t.gen(t.paras.map((_, i) => Math.max(1, parseFloat(box['p' + i].value) || 1)));
      let added = 0;
      for (const it of items) {
        if (it.f < S.SPEC_FMIN || it.f > fMax) continue;
        if (st.lines.some(l => Math.abs(l.f - it.f) / it.f < 0.01)) continue;
        // 默认声级：高出该处连续谱 12 dB，谐波逐个 -3 dB
        const hIdx = it.tag.indexOf('×') > 0 ? parseInt(it.tag.split('×')[1]) - 1 : 0;
        st.lines.push({ f: Math.round(it.f * 100) / 100, lvl: Math.round((S.specPSD(st.knots, it.f) + 12 - 3 * hIdx) * 10) / 10, label: t.name + '·' + it.tag, on: true });
        added++;
      }
      fMax = Math.max(fMax, Math.max(100, ...st.lines.map(l => l.f)) * 1.2);
      autoY(); draw(); update(); renderLineList();
      toastBox('已添加 ' + added + ' 条线谱（可拖拽 ◆ 调声级，双击删除）');
    };
    box.appendChild(go); box.appendChild(hint);
    host_.appendChild(box);
  }
  function freqFormula(key) {
    return { prop: '轴频=转速/60 · 叶频=轴频×叶数', engine: '发火频率=转速/60×缸数/2（四冲程）',
      gear: '啮合频率=转速/60×齿数', pump: '泵叶频=转速/60×叶片数' }[key];
  }
  function toastBox(msg) {
    const el = root.querySelector('.spe-hint');
    if (!el) return;
    const old = el.textContent; el.textContent = msg; el.classList.add('ok');
    setTimeout(() => { el.textContent = old; el.classList.remove('ok'); }, 2600);
  }

  /* ---------- 读数 / 列表 ---------- */
  function update() {
    const spec = { knots: st.knots, lines: st.lines };
    const sl = S.totalSL(spec);
    const pc = S.specContPower(st.knots), pl = S.specLinePower(spec);
    const cont = 10 * Math.log10(pc + 1e-30), lsl = 10 * Math.log10(pl + 1e-30);
    root.querySelector('#spe-sl').textContent = sl.toFixed(1);
    root.querySelector('#spe-cont').textContent = cont.toFixed(1) + ' dB';
    root.querySelector('#spe-linesl').textContent = lsl.toFixed(1) + ' dB';
    root.querySelector('#spe-ratio').textContent = (100 * pl / Math.max(1e-30, pc + pl)).toFixed(1) + ' %';
    root.querySelector('#spe-nl').textContent = String(st.lines.filter(l => l.on !== false).length);
    const f1 = Math.max(1e-3, parseFloat(root.querySelector('#spe-f1').value) || 10);
    const f2 = Math.max(f1, parseFloat(root.querySelector('#spe-f2').value) || 1000);
    root.querySelector('#spe-band').textContent = S.bandLevel(spec, f1, f2).toFixed(1) + ' dB';
    renderLineList();
  }
  function renderLineList() {
    const el = root.querySelector('#spe-lines');
    el.innerHTML = '';
    if (!st.lines.length) { el.innerHTML = '<div class="empty">无线谱 —— 用左侧模板或「✚ 线谱」模式添加</div>'; return; }
    st.lines.slice().sort((a, b) => a.f - b.f).forEach(l => {
      const i = st.lines.indexOf(l);
      const d = document.createElement('div'); d.className = 'spe-line' + (l.on === false ? ' off' : '');
      const tg = document.createElement('span'); tg.className = 'tgl'; tg.textContent = l.on === false ? '○' : '●';
      tg.title = '启用 / 停用该线谱'; tg.onclick = () => { pushHist(); l.on = l.on === false; draw(); update(); };
      d.appendChild(tg);
      const nm = document.createElement('span'); nm.className = 'nm';
      nm.textContent = l.f.toFixed(1) + ' Hz · ' + l.lvl.toFixed(1) + ' dB';
      d.appendChild(nm);
      const lb = document.createElement('span'); lb.className = 'lb'; lb.textContent = l.label || '';
      d.appendChild(lb);
      const xd = document.createElement('span'); xd.className = 'del'; xd.textContent = '×'; xd.title = '删除';
      xd.onclick = () => { pushHist(); st.lines.splice(i, 1); draw(); update(); };
      d.appendChild(xd);
      el.appendChild(d);
    });
  }

  /* ---------- 撤销 / 重置 ---------- */
  function pushHist() {
    st.hist.push(JSON.stringify({ knots: st.knots, lines: st.lines }));
    if (st.hist.length > 60) st.hist.shift();
  }
  function undo() {
    if (!st.hist.length) { toastBox('没有可撤销的操作'); return; }
    const s = JSON.parse(st.hist.pop());
    st.knots = s.knots; st.lines = s.lines;
    autoY(); draw(); update();
  }
  function reset() {
    const d = (amb && ambPreset) ? ambPreset() : S.defaultSpec(curSrc);
    st.knots = d.knots.map(p => [p[0], p[1]]);
    st.lines = (d.lines || []).map(l => Object.assign({}, l));
    fMax = Math.max(10000, Math.max(100, ...st.lines.map(l => l.f)) * 1.2);
    autoY();
  }

  /* ---------- 应用 ---------- */
  function apply() {
    const spec = {
      knots: st.knots.map(p => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]),
      lines: st.lines.map(l => ({ f: Math.round(l.f * 100) / 100, lvl: Math.round(l.lvl * 10) / 10, label: l.label || '', on: l.on !== false }))
    };
    if (cb) cb(spec, S.totalSL(spec));
    SE.close();
  }

  window.addEventListener('resize', () => { if (SE.isOpen()) { fit(); draw(); } });
  OAS.SpecEditor = SE;
})(window.OAS);
