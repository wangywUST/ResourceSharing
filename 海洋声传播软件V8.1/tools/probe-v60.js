/* tools/probe-v60.js —— V6.0 专项探针：声源面板重构 + 噪声谱编辑器交互实况验证 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' || /spe|Spec/i.test(t)) console.log('[console.' + m.type() + '] ' + t.slice(0, 300)); });
  page.on('pageerror', e => console.log('[pageerror] ' + e.message.slice(0, 400)));
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  // ① 打开谱编辑器并检查内部状态
  const r1 = await page.evaluate(() => {
    const ST = window.OAS_STATE, S = window.OAS.Source;
    const src = ST.sources[0];
    const spec = S.defaultSpec(src);
    const out = {
      srcName: src.name, sl: src.sl, type: src.type,
      totalSL: S.totalSL(spec), knots0: spec.knots[0], nLines: spec.lines.length,
      line0: spec.lines[0]
    };
    // 打开编辑器
    window.OAS.UI.A.editSpec();
    const root = document.getElementById('spe-root');
    out.opened = !!(root && root.classList.contains('show'));
    const slEl = document.getElementById('spe-sl');
    out.speSlText = slEl ? slEl.textContent : 'missing';
    return out;
  });
  console.log(JSON.stringify(r1, null, 1));

  // ② 若 SL 文本异常，检查编辑器内部状态与报错
  const r2 = await page.evaluate(() => {
    const SE = window.OAS.SpecEditor;
    const cv = document.getElementById('spe-cv');
    return {
      cvW: cv ? cv.width : -1, cvH: cv ? cv.height : -1,
      hasCtx: cv ? !!(cv.getContext && cv.getContext('2d')) : false,
      status: (document.getElementById('spe-status') || {}).textContent,
      cont: (document.getElementById('spe-cont') || {}).textContent,
      linesl: (document.getElementById('spe-linesl') || {}).textContent,
      nLines: (document.getElementById('spe-nl') || {}).textContent,
      band: (document.getElementById('spe-band') || {}).textContent
    };
  });
  console.log(JSON.stringify(r2, null, 1));

  // ③ 直接在页面里重算（定位 NaN 来源）
  const r3 = await page.evaluate(() => {
    const S = window.OAS.Source;
    const src = window.OAS_STATE.sources[0];
    const spec = S.defaultSpec(src);
    const pc = S.specContPower(spec.knots);
    const pl = S.specLinePower(spec);
    return { pc, pl, total: S.totalSL(spec), isFinite: isFinite(S.totalSL(spec)), srcSL: src.sl, lines: src.lines, lineLevel: src.lineLevel };
  });
  console.log(JSON.stringify(r3, null, 1));

  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
