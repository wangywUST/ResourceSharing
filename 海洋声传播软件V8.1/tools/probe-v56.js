/* tools/probe-v56.js —— V5.6 专项功能探针（Playwright/Edge 实时执行，需 8742 服务）
 * 验证：① DEM 网格 288×288 与海底精细网格线密度 ≥3×（约 144 条/方向，旧 48）；
 *       ② 海底图开关：隐藏后地形面 visible=false、网格仍在；两板块按钮状态同步；
 *       ③ 投影固定透视（无下拉、无 setProjection）；
 *       ④ 新建挽留弹窗（保存/不保存/取消 三按钮，取消后状态不变）；
 *       ⑤ 海洋环境垂向剖面：左侧深度刻度区有像素（不再被裁）、顶部图例区有彩色像素；
 *       ⑥ 方案对比 0 残留（DOM/API/状态）。
 */
'use strict';
const path = require('path');
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + String(e).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 200)); });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });

  // 等待启动完成（区域 288×288 就绪）
  await page.waitForFunction(() => {
    const st = window.OAS_STATE;
    return !!(st && st.region && st.region.nx >= 200);
  }, null, { timeout: 60000 });

  const R = await page.evaluate(async () => {
    const out = { errors: [] };
    const OAS = window.OAS, ST = window.OAS_STATE, API = window.OAS_API;
    const R3 = OAS.Render3D, RC = API.core();

    // ① DEM 分辨率 + 网格线密度
    out.regionN = [ST.region.nx, ST.region.ny];
    R3.setTerrainGrid(true);
    const gi = R3.terrainGridInfo();
    out.gridLines = [gi.nxLines, gi.nyLines, gi.verts];
    out.gridDensOK = gi.nxLines >= 140 && gi.nyLines >= 140;   // 旧版约 48 → ≥3×

    // ② 海底图开关（走按钮点击 = 应用层路径，按钮状态与渲染器状态须同步）
    R3.setTerrainGrid(true);
    document.getElementById('btn-terrain-3d').click();
    await new Promise(r => setTimeout(r, 80));
    out.surfBtnOff = document.getElementById('btn-terrain-3d').classList.contains('on') === false;
    out.coreBtnOff = document.getElementById('btn-terrain-core').classList.contains('on') === false;
    out.rendererSurfOff = R3.getTerrainSurface() === false && RC.getTerrainSurface() === false;
    out.gridStillOn = R3.terrainGridInfo().on === true;
    document.getElementById('btn-terrain-core').click();   // 从核心板块按钮切回（验证共用状态）
    out.surfBtnOn = document.getElementById('btn-terrain-3d').classList.contains('on') === true;
    out.rendererSurfOn = R3.getTerrainSurface() === true;
    R3.setTerrainGrid(false);

    // ③ 投影固定
    out.noProjSelect = !document.getElementById('sel-projection');
    out.noSetProjection = typeof R3.setProjection !== 'function';
    const tags = Array.from(document.querySelectorAll('#viewport3d .r3d-axis-tag')).map(t => t.textContent);
    out.overlayTags = tags;
    out.noCoordLine = tags.every(t => t.indexOf('坐标约定') < 0 && t.indexOf('投影') < 0);

    // ④ 新建挽留
    const stBefore = JSON.stringify({ k: ST.regionSampleKey, n: ST.sources.length });
    document.getElementById('btn-new').click();
    out.modalShown = document.getElementById('modal-mask').classList.contains('show');
    out.modalBtns = ['np-save', 'np-discard', 'np-cancel'].map(id => !!document.getElementById(id));
    document.getElementById('np-cancel').click();
    out.stateKept = JSON.stringify({ k: ST.regionSampleKey, n: ST.sources.length }) === stBefore;

    // ⑥ 方案对比残留
    out.noCompareBtn = !document.getElementById('btn-compare');
    out.noCompareAPI = typeof API.compare !== 'function' && typeof (window.OAS_APP || {}).compare !== 'function';
    out.noCompareMode = !('compareMode' in ST.view);

    // ⑦ 宣传语
    out.promo = document.getElementById('promo-text').textContent;

    // ⑤ 海洋环境垂向剖面
    API.setStagePane('ocean');
    await new Promise(r => setTimeout(r, 1500));   // 等 WOA 分卷
    const prof = document.getElementById('oc-prof');
    const w = prof.clientWidth, h = prof.clientHeight;
    const ctx = prof.getContext('2d');
    const leftImg = ctx.getImageData(0, 0, 46, h).data;        // 左侧 46px（深度刻度带）
    const topImg = ctx.getImageData(0, 0, w, 22).data;          // 顶部 22px（图例带）
    let leftInk = 0, topInk = 0, topRed = 0, topBlue = 0;
    for (let i = 0; i < leftImg.length; i += 4) {
      const a = leftImg[i + 3]; if (a > 40) leftInk++;
    }
    for (let i = 0; i < topImg.length; i += 4) {
      const r0 = topImg[i], g0 = topImg[i + 1], b0 = topImg[i + 2], a0 = topImg[i + 3];
      if (a0 > 40) {
        topInk++;
        if (r0 > 140 && r0 - g0 > 40 && r0 - b0 > 40) topRed++;      // 温度红系
        if (b0 > 140 && b0 - r0 > 40 && b0 - g0 > 20) topBlue++;     // 声速蓝系
      }
    }
    out.profSize = [w, h];
    out.profLeftInk = leftInk;
    out.profTopInk = topInk;
    out.profTopRed = topRed;
    out.profTopBlue = topBlue;

    API.setStagePane('map');
    return out;
  });

  R.pwErrors = errors;
  // 判定
  const fail = [];
  if (R.regionN[0] !== 288 || R.regionN[1] !== 288) fail.push('DEM 应为 288×288：' + R.regionN);
  if (!R.gridDensOK) fail.push('网格线密度不足 3×：' + R.gridLines);
  if (!R.surfBtnOff || !R.coreBtnOff || !R.surfBtnOn || !R.rendererSurfOff || !R.rendererSurfOn) fail.push('海底图按钮状态不同步');
  if (!R.gridStillOn) fail.push('隐藏海底图时网格不应被销毁');
  if (!R.noProjSelect || !R.noSetProjection) fail.push('投影选择残留');
  if (!R.noCoordLine) fail.push('坐标约定/投影标注残留：' + JSON.stringify(R.overlayTags));
  if (!R.modalShown || R.modalBtns.some(b => !b)) fail.push('新建挽留弹窗缺失');
  if (!R.stateKept) fail.push('取消挽留后状态改变');
  if (!R.noCompareBtn || !R.noCompareAPI || !R.noCompareMode) fail.push('方案对比残留');
  if (R.promo.indexOf('海疆智造公众抖音号') < 0 || R.promo.indexOf('老海微信') < 0) fail.push('宣传语错误：' + R.promo);
  if (R.profLeftInk < 200) fail.push('剖面左侧深度刻度区墨水不足（可能仍被裁）：' + R.profLeftInk);
  if (R.profTopRed < 30 || R.profTopBlue < 30) fail.push('剖面顶部双色图例缺失：red=' + R.profTopRed + ' blue=' + R.profTopBlue);
  if (R.pwErrors.length) fail.push('运行时错误：' + R.pwErrors.join(' | '));

  console.log(JSON.stringify(R, null, 1));
  console.log(fail.length ? '=== FAIL ===\n' + fail.join('\n') : '=== ALL PASS ===');
  await browser.close();
  process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
