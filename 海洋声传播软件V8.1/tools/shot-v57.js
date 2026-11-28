/* tools/shot-v57.js —— V5.7 截图：载入内置海域样本后的声源/接收机西/东 1/3 布放 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => {
    const st = window.OAS_STATE;
    return !!(st && st.region && st.region.nx >= 200);
  }, null, { timeout: 90000 });

  // 载入「北黄海」样本
  await page.evaluate(async () => {
    const ST = window.OAS_STATE;
    const items = Array.from(document.querySelectorAll('.list .list-item')).filter(d => d.querySelector('.nm'));
    const target = items.find(d => d.querySelector('.nm').textContent.indexOf('北黄海') >= 0) ||
      items.filter(d => !d.classList.contains('sel'))[1];
    target.click();
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('载入所选样本') >= 0);
    btn.click();
    for (let i = 0; i < 600; i++) {
      await new Promise(r => setTimeout(r, 100));
      if (ST.region && ST.region.name.indexOf('北黄海') >= 0) break;
      // 若懒加载递归导致按钮失效则再点
      if (i % 20 === 19 && btn.isConnected) btn.click();
    }
    await new Promise(r => setTimeout(r, 1500));
    // 切到三维地形板块
    window.OAS_API.setStagePane('terrain');
    await new Promise(r => setTimeout(r, 1200));
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'docs/screenshots/V5.7_载入海域样本后声源接收西东三分之一布放.png' });
  const st = await page.evaluate(() => {
    const s = window.OAS_STATE, r = s.region;
    return { region: r.name, src: [s.sources[0].lon, s.sources[0].lat, s.sources[0].depth], rx: [s.receivers[0].lon, s.receivers[0].lat, s.receivers[0].depth], box: [r.lonMin, r.lonMax, r.latMin, r.latMax] };
  });
  console.log(JSON.stringify(st));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
