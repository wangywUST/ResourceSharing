/* tools/probe-perf.js —— 启动性能探针：量化 index.html 首屏耗时构成
 * 用法：node tools/probe-perf.js [V3.0|V3.1]
 * 只读，不改任何文件。
 */
'use strict';
const path = require('path');
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

const VER = process.argv[2] || 'V3.1';
const ROOT = path.resolve(__dirname, '..', '..', VER);
const URL = 'file:///' + ROOT.replace(/\\/g, '/') + '/index.html';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  const loadMs = Date.now() - t0;
  // 切到世界地图板块后，量「单次地图重绘」成本（拖动/缩放时每帧都要付这个钱）
  await page.evaluate(() => { const b = document.querySelector('#stage-tabs .stab[data-pane="map"]'); if (b) b.click(); });
  await page.waitForTimeout(1200);
  const r = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const res = performance.getEntriesByType('resource').map(e => ({
      n: e.name.split('/').pop(), d: Math.round(e.duration), size: e.transferSize || e.decodedBodySize || 0
    })).sort((a, b) => b.d - a.d).slice(0, 8);
    let mapMs = null, mapMsZoom = {};
    try {
      const cv = document.getElementById('mapCanvas');
      if (cv && cv.clientWidth > 10 && OAS && OAS.Plot) {
        const run = (bb) => {
          const t = performance.now();
          OAS.Plot.map(cv, { bbox: bb, samples: OAS.Geo.listSamples(), selection: null, drawing: [],
            sources: [], receivers: [], title: 'perf' });
          return Math.round(performance.now() - t);
        };
        mapMs = run([-180, -60, 180, 80]);                 // 全球
        mapMsZoom['30°'] = run([110, 15, 140, 35]);        // 区域
        mapMsZoom['3°'] = run([113, 19, 116, 22]);         // 近景
        mapMsZoom['0.3°'] = run([113.9, 20.4, 114.2, 20.7]);
      }
    } catch (e) { mapMs = 'ERR ' + e.message; }
    return {
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
      loadEvent: Math.round(nav.loadEventEnd || 0),
      resources: res, mapMs, mapMsZoom,
      fineRegions: Object.keys(((OAS.GebcoDB || {}).layers || {}).fine || {}).length,
      coastPts: (function () {
        let n = 0;
        const c = (window.OAS && OAS.Coastline) || {};
        const walk = o => {
          if (!o) return;
          if (Array.isArray(o)) { for (const v of o) walk(v); return; }
          if (o.pts && o.pts.length) { n += o.pts.length; return; }
          if (typeof o === 'object') for (const k in o) walk(o[k]);
        };
        walk(c);
        return n;
      })()
    };
  });
  console.log('== ' + VER + ' 启动 ==');
  console.log('goto+load 总耗时:', loadMs, 'ms');
  console.log('DOMContentLoaded:', r.domContentLoaded, 'ms   load:', r.loadEvent, 'ms');
  console.log('单次地图重绘：全球 ' + r.mapMs + ' ms · ' + JSON.stringify(r.mapMsZoom));
  console.log('最重资源:');
  r.resources.forEach(x => console.log('  ', (x.size / 1048576).toFixed(1) + 'MB', x.d + 'ms', x.n));
  if (errs.length) { console.log('页面错误:'); errs.slice(0, 6).forEach(e => console.log('  ', e)); }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
