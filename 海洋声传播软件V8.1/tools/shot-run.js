/* tools/shot-run.js —— 用 Playwright(Edge) 实拍 V4.0 十二个场景截图
 * 前置：① node tools/make-shot.js 生成 shot.html
 *       ② python -m http.server 8742（项目根目录 = V4.0/）
 * 运行：node tools/shot-run.js
 * 产出：docs/screenshots/V5.0_*.png（1440×900）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

// shot 编号 → 文件名
const SHOTS = [
  [1,  'V5.0_声场分析_单声源切面与声线_大版面.png'],
  [2,  'V5.0_世界地图_整幅全球手掌漫游.png'],
  [3,  'V5.0_三维地形_大版面.png'],
  [4,  'V5.0_声场分析_切面平移8km方位60度.png'],
  [5,  'V5.0_声场分析_多声源合成SPL.png'],
  [6,  'V5.0_声场分析_三维水平切面120m.png'],
  [7,  'V5.0_时域波形_指定接收站.png'],
  [8,  'V5.0_世界地图_深海放大检查.png'],
  [9,  'V5.0_世界地图_海南岛海岸线放大检查.png'],
  [10, 'V5.0_世界地图_台湾海峡海岸线检查.png'],
  [11, 'V5.0_世界地图_15秒精度海域金框标识.png'],
  [12, 'V5.0_WOA23真实气候态剖面加载.png'],
  [13, 'V5.0_四模型对比_TL曲线与选型指引.png']
];

(async () => {
  const only = process.argv[2] ? parseInt(process.argv[2], 10) : 0;   // node tools/shot-run.js 12 → 只拍该张
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  let fail = 0;
  for (const [n, file] of SHOTS) {
    if (only && n !== only) continue;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e).slice(0, 160)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
    try {
      await page.goto('http://127.0.0.1:8742/shot.html?shot=' + n, { waitUntil: 'load', timeout: 60000 });
      // 场景就绪判据：声场（或信号）已算完
      const isSignal = (n === 7 || n === 12);
      if (n === 13) {
        await page.waitForFunction(() => {
          const cv = document.getElementById('cmp-cv');
          return !!(cv && cv.width > 100 && document.querySelector('#modal-mask.show, #modal-mask[style*="flex"], .modal-mask.show'));
        }, { timeout: 90000, polling: 400 });
        await page.waitForTimeout(1500);
        await page.screenshot({ path: path.join(OUT, file) });
        console.log('[OK] ' + file);
        continue;
      }
      await page.waitForFunction(({ sig, n12 }) => {
        const ST = window.OAS_STATE;
        if (!ST) return false;
        if (sig && n12) return !!(ST.env && ST.env.profileOrigin === 'woa23');
        return sig ? !!(ST.signalResults && ST.signalResults.length)
                   : !!(ST.fieldList && ST.fieldList.length);
      }, { sig: isSignal, n12: n === 12 }, { timeout: 90000, polling: 400 });
      // 相机/地图bbox在就绪后 ~0.4-0.7s 才设置，再留 2.2s 渲染缓冲（shot12 切页签+剖面图再多留 1.5s）
      await page.waitForTimeout(n === 12 ? 4200 : 2600);
      await page.screenshot({ path: path.join(OUT, file) });
      console.log('[OK] ' + file + (errors.length ? '  (console-errors: ' + errors.length + ')' : ''));
    } catch (e) {
      fail++;
      console.log('[FAIL] shot=' + n + ' ' + String(e).slice(0, 200) + (errors.length ? ' errors: ' + errors.join(' | ') : ''));
    }
    await page.close();
  }
  await browser.close();
  if (fail) { console.error(fail + ' 个场景失败'); process.exit(1); }
  console.log('完成：' + SHOTS.length + ' 张截图 → docs/screenshots/');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
