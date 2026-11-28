/* tools/shot-hd-run.js —— 用 Playwright(Edge) 实拍 V5.0 十三个功能模块高清截图
 * 前置：① node tools/make-shot-hd.js 生成 shot-hd.html
 *       ② python -m http.server 8742（项目根目录 = V5.0/，run_in_background 起）
 * 运行：node tools/shot-hd-run.js [只拍的编号]
 * 产出：docs/screenshots/V5.0_HD_*.png（1920×1080 CSS × deviceScaleFactor 2 = 3840×2160 4K）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

// 模块编号 → 文件名（101-113）
const SHOTS = [
  [101, 'V5.0_HD_世界地图_海区圈选与15秒精度金框.png'],
  [102, 'V5.0_HD_三维地形_声源接收布放.png'],
  [103, 'V5.0_HD_声场分析_垂直切面与声线.png'],
  [104, 'V5.0_HD_声场分析_水平切面120m热力图.png'],
  [105, 'V5.0_HD_声场分析_多声源合成SPL.png'],
  [106, 'V5.0_HD_信号级仿真_时域波形.png'],
  [107, 'V5.0_HD_信号处理_频谱分析.png'],
  [108, 'V5.0_HD_信号处理_时频分析.png'],
  [109, 'V5.0_HD_信号处理_多途到达结构.png'],
  [110, 'V5.0_HD_波束形成_方位历程BTR.png'],
  [111, 'V5.0_HD_声呐评估_SNR覆盖与DT等值线.png'],
  [112, 'V5.0_HD_环境参数_WOA23真实气候态剖面.png'],
  [113, 'V5.0_HD_传播模型_四模型对比.png'],
  [114, 'V5.0_HD_海洋环境_全球SST填色等值图与环流矢量.png']
];

(async () => {
  const only = process.argv[2] ? parseInt(process.argv[2], 10) : 0;   // node tools/shot-hd-run.js 110 → 只拍该张
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  let fail = 0;
  for (const [n, file] of SHOTS) {
    if (only && n !== only) continue;
    // 4K 物理：1920×1080 CSS × dsf 2（3D setPixelRatio(≤2) 与 plot2d 均按 dpr 放大画布）
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e).slice(0, 160)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
    try {
      await page.goto('http://127.0.0.1:8742/shot-hd.html?shot=' + n, { waitUntil: 'load', timeout: 60000 });
      // 就绪判据（4K 渲染更慢，超时放宽）
      if (n === 113) {
        await page.waitForFunction(() => {
          const cv = document.getElementById('cmp-cv');
          return !!(cv && cv.width > 100 && document.querySelector('#modal-mask.show, #modal-mask[style*="flex"], .modal-mask.show'));
        }, { timeout: 120000, polling: 400 });
        await page.waitForTimeout(2000);
        await page.screenshot({ path: path.join(OUT, file) });
        console.log('[OK] ' + file);
        await page.close(); continue;
      }
      if (n === 112) {
        await page.waitForFunction(() => {
          const ST = window.OAS_STATE;
          return !!(ST && ST.env && ST.env.profileOrigin === 'woa23');
        }, { timeout: 120000, polling: 400 });
        await page.waitForTimeout(4500);
        await page.screenshot({ path: path.join(OUT, file) });
        console.log('[OK] ' + file);
        await page.close(); continue;
      }
      if (n >= 106 && n <= 110) {
        // 信号级：等待所选接收站的信号结果；110 波束形成还需 r.beam 就绪
        await page.waitForFunction((n110) => {
          const ST = window.OAS_STATE;
          if (!ST || !ST.signalResults || !ST.signalResults.length) return false;
          if (!n110) return true;
          const r = ST.signalResults[ST.view.sigRx || 0];
          return !!(r && r.beam && r.beam.nElements > 0);
        }, n === 110, { timeout: 120000, polling: 400 });
        await page.waitForTimeout(4500);
        await page.screenshot({ path: path.join(OUT, file) });
        console.log('[OK] ' + file + (errors.length ? '  (console-errors: ' + errors.length + ')' : ''));
        await page.close(); continue;
      }
      if (n === 111) {
        await page.waitForFunction(() => {
          const ST = window.OAS_STATE;
          return !!(ST && ST.coverage && ST.classify && ST.view.plotMode === 'coverage');
        }, { timeout: 120000, polling: 400 });
        await page.waitForTimeout(4500);
        await page.screenshot({ path: path.join(OUT, file) });
        console.log('[OK] ' + file);
        await page.close(); continue;
      }
      if (n === 114) {                          // V5.0 海洋环境板块
        await page.waitForFunction(() => {
          const O = window.OAS && window.OAS.Ocean;
          return !!(O && O.state && O.state.mode === 'vec' && O.fieldInfo());
        }, { timeout: 120000, polling: 400 });
        await page.waitForTimeout(2500);        // 等 12 月时间序列补载 + 矢量绘制
        await page.screenshot({ path: path.join(OUT, file) });
        console.log('[OK] ' + file + (errors.length ? '  (console-errors: ' + errors.length + ')' : ''));
        await page.close(); continue;
      }
      // 场级（101-105）
      await page.waitForFunction(() => {
        const ST = window.OAS_STATE;
        return !!(ST && ST.fieldList && ST.fieldList.length);
      }, { timeout: 120000, polling: 400 });
      await page.waitForTimeout(5200);   // 4K 水平切面重栅格化较慢，多留缓冲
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
  console.log('完成：' + SHOTS.length + ' 张 HD 截图（3840×2160）→ docs/screenshots/');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
