/* tools/probe-v57.js —— V5.7 专项探针（Playwright/Edge，需 8742 服务）
 * 验证：载入「内置离线海域」样本后，声源/接收机按「西 1/3 / 东 1/3」统一布放，
 *       不再堆在新区域左下角同一点（V5.6 及以前 A.loadSample 误用 clampMarkersToRegion 的回归）。
 * 覆盖三条路径：① 启动默认海域（既有）② 载入所选样本（本次修复）③ 载入后再次换海域。
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + String(e).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 200)); });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });

  await page.waitForFunction(() => {
    const st = window.OAS_STATE;
    return !!(st && st.region && st.region.nx >= 200 && st.sources && st.sources.length);
  }, null, { timeout: 90000 });

  const R = await page.evaluate(async () => {
    const out = { errors: [] };
    const ST = window.OAS_STATE;
    const frac = (lon, r) => (lon - r.lonMin) / (r.lonMax - r.lonMin);
    const latFrac = (lat, r) => (lat - r.latMin) / (r.latMax - r.latMin);

    // ① 启动默认海域：西/东 1/3（既有行为，防退化）
    {
      const r = ST.region, s = ST.sources[0], x = ST.receivers[0];
      out.startup = {
        region: r.name,
        srcFrac: +frac(s.lon, r).toFixed(3), srcLatFrac: +latFrac(s.lat, r).toFixed(3),
        rxFrac: +frac(x.lon, r).toFixed(3), rxLatFrac: +latFrac(x.lat, r).toFixed(3),
      };
      out.startupOK = Math.abs(frac(s.lon, r) - 1 / 3) < 0.05 && Math.abs(frac(x.lon, r) - 2 / 3) < 0.05
        && Math.abs(latFrac(s.lat, r) - 0.5) < 0.08 && Math.abs(latFrac(x.lat, r) - 0.5) < 0.08;
    }

    // ② 载入所选样本：点列表里另一个命名海域 → 点「载入所选样本」按钮
    const pickOther = () => {
      const items = Array.from(document.querySelectorAll('.list .list-item')).filter(d => d.querySelector('.nm'));
      const others = items.filter(d => !d.classList.contains('sel'));
      if (!others.length) return null;
      others[Math.min(1, others.length - 1)].click();   // 第 2 个非选中项
      return others[Math.min(1, others.length - 1)].querySelector('.nm').textContent;
    };
    const name1 = pickOther();
    out.pickedSample = name1;
    const btnLoad = Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('载入所选样本') >= 0);
    if (!btnLoad) { out.errors.push('未找到「载入所选样本」按钮'); return out; }
    const regionNameBefore = ST.region.name;
    btnLoad.click();
    // 等待：可能触发离线分卷懒加载（递归重入），区域名/范围变化且完成布放
    for (let i = 0; i < 600; i++) {
      await new Promise(r => setTimeout(r, 100));
      if (ST.region && ST.region.name !== regionNameBefore) break;
    }
    await new Promise(r => setTimeout(r, 1200));   // 等布放/重绘稳定
    {
      const r = ST.region, s = ST.sources[0], x = ST.receivers[0];
      out.afterLoad = {
        region: r.name,
        src: [s.lon.toFixed(3), s.lat.toFixed(3), s.depth],
        rx: [x.lon.toFixed(3), x.lat.toFixed(3), x.depth],
        srcFrac: +frac(s.lon, r).toFixed(3), srcLatFrac: +latFrac(s.lat, r).toFixed(3),
        rxFrac: +frac(x.lon, r).toFixed(3), rxLatFrac: +latFrac(x.lat, r).toFixed(3),
        viewSync: ST.view.srcLon === s.lon && ST.view.rxLon === x.lon,
      };
      out.afterLoadOK = Math.abs(frac(s.lon, r) - 1 / 3) < 0.05 && Math.abs(frac(x.lon, r) - 2 / 3) < 0.05
        && Math.abs(latFrac(s.lat, r) - 0.5) < 0.08 && Math.abs(latFrac(x.lat, r) - 0.5) < 0.08
        && out.afterLoad.viewSync;
      // 旧 bug 特征：两点几乎重合且都在左下角（srcFrac 与 rxFrac 均 < 0.1 且差 < 0.05）
      out.oldBugGone = !(Math.abs(frac(s.lon, r) - frac(x.lon, r)) < 0.05 && frac(s.lon, r) < 0.15);
    }

    // ③ 再换一个海域载入（连续两次，验证状态不残留）
    const name2 = pickOther();
    out.pickedSample2 = name2;
    const before2 = ST.region.name;
    btnLoad.click();
    for (let i = 0; i < 600; i++) {
      await new Promise(r => setTimeout(r, 100));
      if (ST.region && ST.region.name !== before2) break;
    }
    await new Promise(r => setTimeout(r, 1200));
    {
      const r = ST.region, s = ST.sources[0], x = ST.receivers[0];
      out.afterLoad2 = {
        region: r.name,
        srcFrac: +frac(s.lon, r).toFixed(3), rxFrac: +frac(x.lon, r).toFixed(3),
        srcLatFrac: +latFrac(s.lat, r).toFixed(3), rxLatFrac: +latFrac(x.lat, r).toFixed(3),
      };
      out.afterLoad2OK = Math.abs(frac(s.lon, r) - 1 / 3) < 0.05 && Math.abs(frac(x.lon, r) - 2 / 3) < 0.05
        && Math.abs(latFrac(s.lat, r) - 0.5) < 0.08;
    }
    return out;
  });

  const all = [R.startupOK, R.afterLoadOK, R.oldBugGone, R.afterLoad2OK];
  console.log(JSON.stringify({ ...R, errors }, null, 1));
  console.log(all.every(Boolean) && !errors.length && !R.errors.length
    ? 'PROBE V5.7 ALL PASS'
    : 'PROBE V5.7 FAIL: ' + JSON.stringify({ startupOK: R.startupOK, afterLoadOK: R.afterLoadOK, oldBugGone: R.oldBugGone, afterLoad2OK: R.afterLoad2OK, errors }));
  await browser.close();
  process.exit(all.every(Boolean) && !errors.length && !R.errors.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
