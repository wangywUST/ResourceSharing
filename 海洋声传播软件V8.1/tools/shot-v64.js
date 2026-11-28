/* tools/shot-v64.js —— V6.4 接收时域波形 · 标题栏曲线显示开关 实机截图与验证
 *   截图：① 波形页全曲线（标题栏开关组：各声源分源 + 合成总波形，色点两两互异）
 *         ② 关闭一个声源后的波形页（该分源曲线消失，开关呈划线置灰态）
 *         ③ 标题栏开关组特写（clip 到 .ph 行）
 *   验证：
 *     A. 开关组 DOM：多源 + wave 页签下显示；开关数 = 分源数 + 1；色点两两互异
 *     B. 开关行为：点击写入 ST.view.waveShow（srcs{名}/total），重绘后画布内容确实变化
 *        （canvas.toDataURL 前后比较，杜绝「开关只改状态不重绘」的假联动）
 *     C. 全关保护：全部分源 + 总波形均关闭 → 波形区出提示（plotMeta 置空，无 JS 错误）
 *     D. 场景还原：退出前 waveShow 复位、临时声源删除、信号重算
 * 需先在项目根目录起 8742 服务：python -m http.server 8742 --bind 127.0.0.1
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

let FAIL = 0;
const ck = (ok, msg) => { if (!ok) { FAIL++; console.error('!! ' + msg); } };

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); FAIL++; });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  /* ---------- 造多源场景：默认场景 + 追加一个不同类型声源，场级 → 信号级 ---------- */
  const nSrc0 = await page.evaluate(() => {
    const ST = window.OAS_STATE, API = window.OAS_API;
    window.OAS.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 8; ST.cfg.maxRange = 40000;
    const n0 = ST.sources.length;
    if (ST.sources.filter(s => s.enabled !== false).length < 2) {
      API.addSourceLib('cargo');               // 货轮：与默认潜艇类型不同、声源级更高（freeSpot 自动错位布放）
    }
    ST.view.sigNoise = false;           // 关噪声：分源之和严格等于总波形，曲线关系更清晰
    API.run();                          // runSignal 需先有场级结果（ST.field）
    return n0;
  });
  await page.waitForFunction(() => !!(window.OAS_STATE.field && window.OAS_STATE.field.tl && window.OAS_STATE.field.tl.length), null, { timeout: 120000 });
  await page.evaluate(() => {
    const API = window.OAS_API;
    API.runSignal();
    API.setPlotMode('wave');
  });
  await page.waitForTimeout(800);

  /* ---------- A. 开关组 DOM ---------- */
  const dom = await page.evaluate(() => {
    const ST = window.OAS_STATE;
    const r = ST.signalResults[ST.view.sigRx] || ST.signalResults[0];
    const box = document.getElementById('wave-toggles');
    const chips = box ? box.querySelectorAll('.wave-tgl') : [];
    const colors = Array.from(chips).map(c => c.querySelector('.dot').style.background);
    return {
      nParts: r && r.parts ? r.parts.length : 0,
      visible: !!box && box.style.display !== 'none',
      nChips: chips.length,
      colors,
      totalLabel: box && box.querySelector('[data-wtot]') ? box.querySelector('[data-wtot]').textContent : ''
    };
  });
  console.log('[1] 开关组：显示=' + dom.visible + ' 分源=' + dom.nParts + ' 开关数=' + dom.nChips + ' 色点=' + JSON.stringify(dom.colors));
  ck(dom.visible, '多源波形页下开关组未显示');
  ck(dom.nChips === dom.nParts + 1, '开关数 ' + dom.nChips + ' ≠ 分源 ' + dom.nParts + ' + 1');
  ck(new Set(dom.colors).size === dom.colors.length, '色点存在重复（分源与总波形须明显区分）');
  ck(dom.totalLabel.indexOf('合成总波形') >= 0, '总波形开关文案异常：' + dom.totalLabel);
  await page.screenshot({ path: 'docs/screenshots/V6.4_时域波形_全曲线与标题栏开关.png' });

  /* 标题栏开关组特写（clip 截取，元素截图的稳定性等待易超时） */
  const phBox = await page.evaluate(() => {
    const el = document.querySelector('#card-main .ph');
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  await page.screenshot({ path: 'docs/screenshots/V6.4_波形标题栏开关组特写.png', clip: phBox });

  /* ---------- B. 开关行为：状态写入 + 画布内容确实变化 ---------- */
  const behav = await page.evaluate(() => {
    const ST = window.OAS_STATE, API = window.OAS_API;
    const box = document.getElementById('wave-toggles');
    const cv = document.getElementById('plot-main');
    const out = { name: null };
    // 画布内容指纹：抽样散列（比较整串 dataURL 太大；长度相同内容不同的假联动要能查出来）
    const fp = () => {
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) >>> 0;
      return h;
    };
    out.full = fp();                                       // 全开时的画布指纹
    const r = ST.signalResults[ST.view.sigRx] || ST.signalResults[0];
    out.name = r.parts[0].name;
    box.querySelector('.wave-tgl:not([data-wtot])').click();   // 关第一个分源
    out.stateOff = ST.view.waveShow.srcs[out.name] === false;
    out.chipOff = box.querySelector('.wave-tgl:not([data-wtot])').classList.contains('off');
    out.oneOff = fp();
    out.metaOneOff = !!API.plotMeta();
    // 全关 → 提示
    box.querySelector('[data-wtot]').click();
    for (let k = 1; k < r.parts.length; k++) box.querySelectorAll('.wave-tgl:not([data-wtot])')[k].click();
    out.stateAllOff = (ST.view.waveShow.total === false) && r.parts.every(p => ST.view.waveShow.srcs[p.name] === false);
    out.allOff = fp();
    out.metaAllOff = API.plotMeta() === null;
    // 还原
    ST.view.waveShow = { total: true, srcs: {} };
    API.redrawPlots();
    out.restored = ST.view.waveShow.total === true && !box.querySelector('.wave-tgl.off');
    return out;
  });
  console.log('[2] 行为：关一源 state=' + behav.stateOff + ' chipOff=' + behav.chipOff
    + ' ｜ 画布指纹 全开=' + behav.full + ' 关一源=' + behav.oneOff + ' 全关=' + behav.allOff
    + ' ｜ 全关提示=' + behav.metaAllOff + ' 还原=' + behav.restored);
  ck(behav.stateOff && behav.chipOff, '分源开关未写入状态 / 未置灰');
  ck(behav.metaOneOff, '只关一个分源时图被意外清空（总波形仍在）');
  ck(behav.full !== behav.oneOff, '关闭分源后画布内容未变化（假联动）');
  ck(behav.stateAllOff && behav.metaAllOff, '全关后未出提示（plotMeta 未置空）');
  ck(behav.allOff !== behav.full, '全关后画布内容未变化');
  ck(behav.restored, 'waveShow 复位失败');

  /* ---------- C. 关闭一个声源后的界面截图（开关置灰 + 曲线减少） ---------- */
  await page.evaluate(() => {
    const box = document.getElementById('wave-toggles');
    box.querySelector('.wave-tgl:not([data-wtot])').click();   // 只关第一个分源，其余保持显示
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'docs/screenshots/V6.4_时域波形_关闭一源后.png' });

  /* ---------- D. 场景还原 ---------- */
  const restored = await page.evaluate((n0) => {
    const ST = window.OAS_STATE, API = window.OAS_API;
    ST.view.waveShow = { total: true, srcs: {} };
    const nBefore = ST.sources.length;
    while (ST.sources.length > n0) window.OAS.UI.A.delSource(ST.sources.length - 1);
    if (ST.sources.length !== nBefore) API.runSignal();     // 删过临时声源才需重算
    API.setPlotMode('wave');
    return { nSrc: ST.sources.length, total: ST.view.waveShow.total };
  }, nSrc0);
  console.log('[3] 还原：声源数=' + restored.nSrc + ' waveShow.total=' + restored.total);
  ck(restored.total === true, '还原后 waveShow 状态异常');

  await browser.close();
  if (FAIL) { console.error('!! V6.4 实机断言失败 ' + FAIL + ' 项'); process.exit(1); }
  console.log('✅ V6.4 全部实机断言通过，截图 3 张（docs/screenshots/V6.4_*）');
})().catch(e => { console.error(e); process.exit(1); });
