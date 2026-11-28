/* tools/shot-v56.js —— V5.6 实机截图（Playwright/Edge，需 8742 服务）
 * 产出 docs/screenshots/V5.6_*.png 4 张：
 *   1 三维地形 · 精细网格加密 3×（海底图 + 网格同开）
 *   2 三维地形 · 线框模式（海底图隐藏、只留网格）
 *   3 海洋环境 · 垂向剖面双色图例 + 完整深度刻度
 *   4 新建方案挽留弹窗
 */
'use strict';
const path = require('path');
const fs = require('fs');
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => {
    const st = window.OAS_STATE;
    return !!(st && st.region && st.region.nx >= 200);
  }, null, { timeout: 60000 });

  const dir = path.join(__dirname, '..', 'docs', 'screenshots');

  // 相机角度（等轴测俯视）
  async function cam() {
    await page.evaluate(() => {
      const R3 = window.OAS.Render3D;
      const t = R3.getViewState();
      t.orbit.radius = 1250; t.orbit.phi = 0.9; t.orbit.theta = 0.78;
      R3.setViewState(t); R3.render();
    });
    await page.waitForTimeout(400);
  }

  // ① 三维地形 · 网格加密（海底图 + 网格）
  await page.evaluate(() => {
    const OAS = window.OAS, ST = window.OAS_STATE, API = window.OAS_API;
    OAS.Examples.apply('submarine_shadow', ST);
    ST.cfg.env = ST.env;
    API.setStagePane('terrain');
    document.getElementById('btn-grid-3d').click();   // 开网格
  });
  await cam();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(dir, 'V5.6_三维地形_精细网格加密3倍.png') });

  // ② 线框模式（隐藏海底图，只留网格）
  await page.evaluate(() => { document.getElementById('btn-terrain-3d').click(); });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(dir, 'V5.6_三维地形_线框模式_海底图隐藏.png') });
  // 恢复
  await page.evaluate(() => { document.getElementById('btn-terrain-3d').click(); });

  // ③ 海洋环境 · 垂向剖面（取一个有数据的点：南海）
  await page.evaluate(() => {
    const API = window.OAS_API;
    API.setStagePane('ocean');
  });
  await page.waitForTimeout(2500);   // 等 WOA 分卷加载
  await page.evaluate(() => {
    const cv = document.getElementById('oceanCanvas');
    const r = cv.getBoundingClientRect();
    // 单击南海取点（地图等经纬度，点击画布相对坐标）——直接调用内部拾取
    const ev = new MouseEvent('click', { clientX: r.left + r.width * 0.62, clientY: r.top + r.height * 0.45, bubbles: true });
    cv.dispatchEvent(ev);
  });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(dir, 'V5.6_海洋环境_垂向剖面双色图例.png') });

  // ④ 新建挽留弹窗
  await page.evaluate(() => {
    window.OAS_API.setStagePane('core');
    document.getElementById('btn-new').click();
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(dir, 'V5.6_新建方案挽留弹窗.png') });
  await page.evaluate(() => { const b = document.getElementById('np-cancel'); if (b) b.click(); });

  await browser.close();
  const files = fs.readdirSync(dir).filter(f => f.startsWith('V5.6_'));
  console.log('[OK] V5.6 截图 ' + files.length + ' 张：' + files.join(' · '));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
