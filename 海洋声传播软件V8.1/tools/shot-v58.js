/* tools/shot-v58.js —— V5.8 截图：声源/接收面板参数选项动态显隐（4 场景）
 *   1 脉冲源：脉宽/PRI/信号形式 出现（声源类型 = 脉冲）
 *   2 连续噪声源：线谱相对级 + 线谱频率表 出现、脉宽消失（默认类型）
 *   3 指向扇面：扇面宽度 / 指向倾斜 出现（发射指向性 = 扇面）
 *   4 单点接收机：阵列几何与姿态整节 + 阵列增益 AG 隐藏
 * 需先在项目根目录起 8742 服务：python -m http.server 8742
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

async function visText(page, panelSel) {
  return page.evaluate((sel) => {
    const els = Array.from(document.querySelectorAll(sel + ' .dyn-group')).filter(g => g.style.display !== 'none');
    return els.map(g => g.textContent.replace(/\s+/g, ' ').trim()).join(' | ');
  }, panelSel);
}

async function pickSelect(page, panelSel, value) {
  return page.evaluate(([sel, val]) => {
    const sels = Array.from(document.querySelectorAll(sel + ' select'));
    const target = sels.find(x => x.options && Array.from(x.options).some(o => o.value === val));
    if (!target) throw new Error('未找到 value=' + val + ' 的下拉（' + sel + '）');
    target.value = val;
    target.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, [panelSel, value]);
}

async function scrollGroupIntoView(page, label) {
  await page.evaluate((lab) => {
    const gs = Array.from(document.querySelectorAll('.dyn-group')).filter(g => g.style.display !== 'none');
    const g = gs.find(x => x.textContent.indexOf(lab) >= 0);
    if (g) g.scrollIntoView({ block: 'center' });
  }, label);
  await page.waitForTimeout(400);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => {
    const st = window.OAS_STATE;
    return !!(st && st.region && st.region.nx >= 200);
  }, null, { timeout: 90000 });

  // —— 场景 1：脉冲源（脉宽 / PRI / 信号形式 出现；接收端保持拖曳阵，阵列参数节可见）——
  await page.evaluate(() => {
    document.querySelector('#tabbar button[data-tab="src"]').click();
    const items = Array.from(document.querySelectorAll('#panel-src .list .list-item'));
    if (items.length) items[0].click();          // 选中主声源 → 装载代理
  });
  await pickSelect(page, '#panel-src', 'pulse');
  await page.waitForTimeout(500);
  await scrollGroupIntoView(page, '脉宽');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'docs/screenshots/V5.8_脉冲源参数动态显隐.png' });
  console.log('[1] pulse  : ' + (await visText(page, '#panel-src')).slice(0, 120));

  // —— 场景 2：连续噪声源（线谱相对级 + 线谱频率表 出现、脉宽消失）——
  await pickSelect(page, '#panel-src', 'noise');
  await page.waitForTimeout(500);
  await scrollGroupIntoView(page, '线谱相对级');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'docs/screenshots/V5.8_噪声源参数动态显隐.png' });
  console.log('[2] noise  : ' + (await visText(page, '#panel-src')).slice(0, 120));

  // —— 场景 3：指向扇面（扇面宽度 / 指向倾斜 出现）——
  await pickSelect(page, '#panel-src', 'sector');
  await page.waitForTimeout(500);
  await scrollGroupIntoView(page, '扇面宽度');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'docs/screenshots/V5.8_指向扇面参数动态显隐.png' });
  console.log('[3] sector: ' + (await visText(page, '#panel-src')).slice(0, 120));

  // —— 场景 4：单点接收机（阵列几何与姿态整节 + 阵列增益隐藏）——
  await pickSelect(page, '#panel-src', 'omni');    // 恢复全向，避免残留
  await page.evaluate(() => document.querySelector('#tabbar button[data-tab="rx"]').click());
  await page.waitForTimeout(400);
  await pickSelect(page, '#panel-rx', 'point');
  await page.waitForTimeout(500);
  const rxTxt = await visText(page, '#panel-rx');
  if (rxTxt.indexOf('阵元数量') >= 0 || rxTxt.indexOf('阵列增益') >= 0)
    throw new Error('单点接收机仍显示阵列参数：' + rxTxt.slice(0, 120));
  await page.evaluate(() => {
    const p = document.getElementById('panel-rx');
    if (p) p.scrollIntoView({ block: 'start' });
    const sc = document.getElementById('pane-panels') || document.querySelector('.panels');
    if (sc) sc.scrollTop = 0;
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'docs/screenshots/V5.8_单点接收机隐藏阵列参数.png' });
  console.log('[4] point : ' + rxTxt.slice(0, 120));

  await browser.close();
  console.log('完成：4 张 V5.8 截图');
})().catch(e => { console.error(e); process.exit(1); });
