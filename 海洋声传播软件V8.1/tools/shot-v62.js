/* tools/shot-v62.js —— V6.2 面板精简 / 同类型自动编号 / 多源多接收可视化 实机截图与验证
 *   场景：声源 2 个（常规潜艇1 250 Hz + 常规潜艇2 900 Hz，黄金角分散布放）
 *         接收单元 2 个（默认单点监测接收机1 + 新增一个拖曳线列阵/单点）
 *   截图：① 声源面板（无复制/应用/CSV/模板按钮，潜艇1/潜艇2 自动编号）
 *         ② 接收面板（「从接收单元库添加接收单元」下拉展开 + 接收单元列表 + 选中式参数表）
 *         ③ 多源时域波形（分源细线 + 合成粗线 + 图例）
 *         ④ 多源频谱（分源虚线谱 + 合成粗谱）
 *         ⑤ 信号处理设置 · 各声源贡献表
 *   验证：每路接收结果 nSrc = 启用声源数 · 逐源谱齐全 · Σ分源 = 合成波形（逐位）
 * 需先在项目根目录起 8742 服务：python -m http.server 8742
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  // ---------- 布置：2 声源 + 2 接收单元 ----------
  const setup = await page.evaluate(() => {
    const ST = window.OAS_STATE, P = window.OAS.Prop;
    P.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 8; ST.cfg.maxRange = 60000;
    ST.view.sigNoise = false;                 // 演示：关接收自噪声，源谱更清晰
    // 第二艘潜艇：走与界面「＋ 新增」完全一致的入口（自动编号 + 分散布放 + 自动选中）
    window.OAS_API.addSourceLib('diesel_sub');
    // 第二源改成 900 Hz（与主源 250±450 Hz 通带分离，分源谱可分辨）
    const s1 = ST.sources[1];
    s1.freq = 900; s1.bandwidth = 120; s1.lines = []; s1.sl = 150;
    // 第二个接收单元：同样走「＋ 新增」入口
    window.OAS_API.addReceiverLib('point');
    return {
      srcs: ST.sources.map(s => s.name + '@' + s.freq + 'Hz'),
      rxs: ST.receivers.map(r => r.name),
      selSrc: window.OAS_API.sel().srcIdx, selRx: window.OAS_API.sel().rxIdx
    };
  });
  console.log('[0] 场景就绪：声源 ' + setup.srcs.join(' / ') + ' ｜ 接收 ' + setup.rxs.join(' / ')
    + ' ｜ 选中 src=' + setup.selSrc + ' rx=' + setup.selRx);

  // ---------- 截图 ①：声源面板 ----------
  await page.evaluate(() => { window.OAS_API.setStagePane('core'); document.querySelector('#tabbar button[data-tab="src"]').click(); });
  await page.waitForTimeout(700);
  const srcPanel = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('#panel-src .btn')).map(b => b.textContent.trim());
    const join = btns.join('|');
    return {
      btns,
      list: Array.from(document.querySelectorAll('#panel-src .list .list-item')).map(x => x.textContent.replace(/\s+/g, ' ').trim().slice(0, 40)),
      banned: ['复制此声源', '应用参数修改', '批量导入', '导出 CSV', '辐射噪声模板'].filter(t => join.includes(t))
    };
  });
  console.log('[1] 声源面板：按钮 ' + JSON.stringify(srcPanel.btns) + ' ｜ 残留已删按钮 ' + JSON.stringify(srcPanel.banned));
  if (srcPanel.banned.length) { console.error('!! 仍有已删按钮：' + srcPanel.banned.join(',')); process.exitCode = 1; }
  if (!srcPanel.list.join(' ').includes('常规潜艇1') || !srcPanel.list.join(' ').includes('常规潜艇2')) {
    console.error('!! 同类型自动编号缺失：' + srcPanel.list.join(' / ')); process.exitCode = 1;
  }
  await page.screenshot({ path: 'docs/screenshots/V6.2_声源面板精简与自动编号.png' });

  // ---------- 截图 ②：接收面板（下拉展开 + 列表 + 参数表） ----------
  await page.evaluate(() => {
    document.querySelector('#tabbar button[data-tab="rx"]').click();
    const b = document.querySelector('#panel-rx .src-add-btn'); if (b) b.click();
  });
  await page.waitForTimeout(600);
  const rxPanel = await page.evaluate(() => {
    const pop = document.querySelector('#panel-rx .src-add-pop');
    const items = Array.from(document.querySelectorAll('#panel-rx .src-add-item .nm')).map(x => x.textContent);
    const rows = Array.from(document.querySelectorAll('#panel-rx .list .list-item')).map(x => x.textContent.replace(/\s+/g, ' ').trim().slice(0, 40));
    const form = document.getElementById('rx-form'), empty = document.getElementById('rx-empty');
    return {
      popOpen: !!pop && pop.style.display !== 'none', items, rows,
      formShown: !!form && form.style.display !== 'none',
      emptyShown: !!empty && empty.style.display !== 'none',
      hasCbf: (document.querySelector('#panel-rx') || { textContent: '' }).textContent.includes('计算 CBF')
    };
  });
  console.log('[2] 接收面板：库项 ' + rxPanel.items.length + ' 个 · 列表 ' + JSON.stringify(rxPanel.rows)
    + ' · 参数表显示 ' + rxPanel.formShown + ' · 占位 ' + rxPanel.emptyShown + ' · CBF 按钮残留 ' + rxPanel.hasCbf);
  if (rxPanel.items.length !== 11) { console.error('!! 接收单元库项数异常 ' + rxPanel.items.length); process.exitCode = 1; }
  if (rxPanel.hasCbf) { console.error('!! 「计算 CBF 方位谱」按钮仍存在'); process.exitCode = 1; }
  if (!rxPanel.formShown) { console.error('!! 选中接收单元后参数表未展开'); process.exitCode = 1; }
  await page.screenshot({ path: 'docs/screenshots/V6.2_接收单元面板重构.png' });

  // 收起下拉，补一张「列表 + 选中式参数表」的干净截图
  await page.evaluate(() => {
    const b = document.querySelector('#panel-rx .src-add-btn'); if (b) b.click();
    const list = document.querySelector('#panel-rx .list'); if (list) list.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'docs/screenshots/V6.2_接收单元列表与参数表.png' });

  // ---------- 运行场级 + 信号级仿真（多源 × 多接收） ----------
  // 注意：runSignal 依赖场级结果（无 ST.field 会直接 toast 返回），故先跑 run()
  await page.evaluate(() => window.OAS_API.run());
  await page.waitForFunction(() => !!window.OAS_STATE.field, null, { timeout: 300000 });
  await page.evaluate(() => window.OAS_API.runSignal());
  await page.waitForFunction(() => {
    const ST = window.OAS_STATE;
    return ST.signalResults && ST.signalResults.length >= 2 && ST.signalResults.every(r => r.sig && r.sig.signal && r.parts);
  }, null, { timeout: 420000 });

  const diag = await page.evaluate(() => {
    const ST = window.OAS_STATE;
    const nEn = ST.sources.filter(s => s.enabled !== false).length;
    return {
      nEn, nRx: ST.receivers.length,
      res: ST.signalResults.map(r => {
        let acc = new Float64Array(r.sig.signal.length), mx = 0, amp = 0;
        r.parts.forEach(p => { const a = p.sigP || []; for (let i = 0; i < acc.length; i++) acc[i] += (a[i] || 0); });
        for (let i = 0; i < acc.length; i++) { mx = Math.max(mx, Math.abs(r.sig.signal[i] - acc[i])); amp = Math.max(amp, Math.abs(r.sig.signal[i])); }
        const bandE = (fLo, fHi) => {
          let e = 0; const f = r.an.freq, m = r.an.magDB;
          for (let k = 0; k < f.length; k++) if (f[k] >= fLo && f[k] <= fHi) e += Math.pow(10, m[k] / 10);
          return 10 * Math.log10(Math.max(e, 1e-30));
        };
        return {
          name: r.name, nSrc: r.nSrc, nParts: r.parts.length,
          partsHaveSpectrum: r.parts.every(p => p.an && p.an.freq.length > 1),
          addResidual: amp > 0 ? +(mx / amp).toExponential(2) : 0,
          ct250: +(bandE(235, 265) - bandE(1050, 1150)).toFixed(1),
          ct900: +(bandE(880, 920) - bandE(1050, 1150)).toFixed(1)
        };
      })
    };
  });
  console.log('[3] 多源 × 多接收诊断：' + JSON.stringify(diag));
  diag.res.forEach(r => {
    if (r.nSrc !== diag.nEn) { console.error('!! 「' + r.name + '」nSrc=' + r.nSrc + ' ≠ 启用声源 ' + diag.nEn); process.exitCode = 1; }
    if (!r.partsHaveSpectrum) { console.error('!! 「' + r.name + '」分源谱缺失'); process.exitCode = 1; }
    if (+r.addResidual > 1e-9) { console.error('!! 「' + r.name + '」Σ分源 ≠ 合成波形：' + r.addResidual); process.exitCode = 1; }
  });

  // ---------- 截图 ③：多源时域波形 ----------
  await page.evaluate(() => {
    window.OAS_API.setPlotMode('wave');
    window.OAS_STATE.view.zoomByMode['wave'] = null;
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/screenshots/V6.2_多源时域波形_分源与合成.png' });

  // ---------- 截图 ④：多源频谱（放大 0~1500 Hz） ----------
  await page.evaluate(() => {
    window.OAS_API.setPlotMode('spec');
    window.OAS_STATE.view.zoomByMode['spec'] = { x0: 0, x1: 1500, y0: undefined, y1: undefined };
    window.OAS_API.redrawPlots();
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/screenshots/V6.2_多源频谱_分源与合成.png' });
  await page.evaluate(() => { delete window.OAS_STATE.view.zoomByMode['spec']; });

  // ---------- 截图 ⑤：信号处理设置 · 各声源贡献表 ----------
  await page.evaluate(() => {
    document.querySelector('#tabbar button[data-tab="sig"]').click();
    const box = document.querySelector('#panel-sig .sig-srcs');
    if (box && box.scrollIntoView) box.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(700);
  const sigBox = await page.evaluate(() => {
    const b = document.querySelector('#panel-sig .sig-srcs');
    return b ? { lines: b.querySelectorAll('.kv-line').length, text: b.textContent.replace(/\s+/g, ' ').slice(0, 160) } : null;
  });
  console.log('[4] 各声源贡献表：' + JSON.stringify(sigBox));
  if (!sigBox || sigBox.lines !== diag.nEn) { console.error('!! 各声源贡献表条目数异常'); process.exitCode = 1; }
  await page.screenshot({ path: 'docs/screenshots/V6.2_各声源贡献表.png' });

  console.log('[5] 截图完成：6 张（docs/screenshots/V6.2_*）');
  await browser.close();
  if (process.exitCode) console.error('!! 存在失败断言，见上');
  else console.log('✅ V6.2 全部实机断言通过');
})().catch(e => { console.error(e); process.exit(1); });
