/* tools/probe-ocean.js —— V5.0 板块 ④「海洋环境」渲染探针（V5.3：展示方式缩减为 map / vec）
 * 前置：python -m http.server 8742（cwd = 版本根目录，run_in_background 起）
 * 运行：node tools/probe-ocean.js [--shot]
 * 做四件事：
 *   ① 打开 index.html，切到第 4 板块，确认 10 个环境要素逐个出图（画布像素方差 > 阈值）
 *   ② 遍历 2 种展示方式（map / vec）——V5.3 起「垂向剖面 / 三维切片」两种方式已移除
 *   ③ 播放 12 月动画 6 帧，确认月份推进、无脚本异常
 *   ④ --shot 时把各模式截图写到 docs/screenshots/probe/
 */
'use strict';
const fs = require('fs');
const path = require('path');
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots', 'probe');
const SHOT = process.argv.includes('--shot');
const VARS = ['sst', 'sss', 'mld', 'hc300', 'c0', 'sofar', 'thermo', 'speed', 'vort', 'eke'];

/** 画布有效内容判据：抽样像素的通道方差（空白画布 ≈ 0） */
const VARIANCE_FN = `(() => {
  const cv = document.getElementById('oceanCanvas');
  const g = cv.getContext('2d');
  const w = cv.width, h = cv.height;
  const d = g.getImageData(0, 0, w, h).data;
  let n = 0, s = 0, s2 = 0;
  for (let q = 0; q < d.length; q += 4 * 977) {
    const v = d[q] * 0.3 + d[q + 1] * 0.6 + d[q + 2] * 0.1;
    s += v; s2 += v * v; n++;
  }
  const m = s / n;
  return { n, sd: Math.sqrt(Math.max(0, s2 / n - m * m)), mean: m, w, h };
})()`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + String(e).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  const rep = { vars: {}, modes: {}, anim: null, errors };
  let fail = 0;

  const t0 = Date.now();
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction(() => !!(window.OAS && OAS.Ocean && document.querySelector('.stab[data-pane="ocean"]')), { timeout: 40000 });
  rep.bootMs = Date.now() - t0;

  // 切到第 4 板块
  await page.evaluate(() => document.querySelector('.stab[data-pane="ocean"]').click());
  await page.waitForTimeout(700);
  await page.waitForFunction(() => { const o = OAS.Ocean; return o && o.state && o.fieldInfo(); }, { timeout: 60000, polling: 300 });

  /** 依次设置要素并等待出图 */
  async function setVar(k) {
    await page.evaluate(v => {
      const s = document.getElementById('sel-oc-var');
      s.value = v; s.dispatchEvent(new Event('change'));
    }, k);
    await page.waitForFunction(() => { const f = OAS.Ocean.fieldInfo(); return !!f; }, { timeout: 90000, polling: 300 });
    await page.waitForTimeout(160);
  }

  for (const k of VARS) {
    try {
      await setVar(k);
      const info = await page.evaluate(() => OAS.Ocean.fieldInfo());
      const px = await page.evaluate(VARIANCE_FN);
      const ok = px.sd > 3;
      rep.vars[k] = { name: info && info.name, min: info && +info.min.toFixed(2), max: info && +info.max.toFixed(2), sd: +px.sd.toFixed(1), ok };
      if (!ok) { fail++; console.log('[FAIL] ' + k + ' 画布无内容 sd=' + px.sd.toFixed(2)); }
      else console.log('[OK]   ' + k.padEnd(7) + (info.name || '').padEnd(22) + ' ' + info.min.toFixed(2) + ' ~ ' + info.max.toFixed(2) + '  sd=' + px.sd.toFixed(1));
      if (SHOT) await page.screenshot({ path: path.join(OUT, 'var_' + k + '.png') });
    } catch (e) {
      fail++; rep.vars[k] = { err: String(e).slice(0, 160) };
      console.log('[ERR]  ' + k + ' ' + String(e).slice(0, 160));
    }
  }

  // 回到 SST
  await setVar('sst');

  // 两种展示方式（V5.3：section / 3d 已移除）
  for (const mode of ['map', 'vec']) {
    try {
      await page.evaluate(m => {
        const s = document.getElementById('sel-oc-mode');
        s.value = m; s.dispatchEvent(new Event('change'));
      }, mode);
      await page.waitForTimeout(900);
      const info = await page.evaluate(VARIANCE_FN);
      const ok = info.sd > 3;
      rep.modes[mode] = { ok, info };
      if (!ok) { fail++; console.log('[FAIL] mode ' + mode + ' ' + JSON.stringify(info)); }
      else console.log('[OK]   mode ' + mode.padEnd(8) + ' ' + JSON.stringify(info).slice(0, 110));
      if (SHOT) await page.screenshot({ path: path.join(OUT, 'mode_' + mode + '.png') });
    } catch (e) {
      fail++; rep.modes[mode] = { err: String(e).slice(0, 160) };
      console.log('[ERR]  mode ' + mode + ' ' + String(e).slice(0, 160));
    }
  }

  // 回到 map 模式测动画
  await page.evaluate(() => { const s = document.getElementById('sel-oc-mode'); s.value = 'map'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(600);
  const clickPlay = () => page.evaluate(() => document.getElementById('btn-oc-play').click());
  await clickPlay();
  const seq = [];
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(1200);
    const st = await page.evaluate(() => ({ m: OAS.Ocean.state.month, playing: OAS.Ocean.state.playing, info: OAS.Ocean.fieldInfo() }));
    seq.push(st.m);
    if (!st.info) { fail++; break; }
  }
  await clickPlay();
  const advanced = new Set(seq).size >= 4;
  rep.anim = { seq, advanced };
  if (!advanced) fail++;
  console.log((advanced ? '[OK]   ' : '[FAIL] ') + 'anim months=' + seq.join(','));

  // 右侧小图（剖面 / 时间序列）
  const side = await page.evaluate(() => {
    const chk = id => {
      const c = document.getElementById(id);
      if (!c || !c.width) return { id, ok: false };
      const g = c.getContext('2d');
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let n = 0, s = 0, s2 = 0;
      for (let q = 0; q < d.length; q += 4 * 37) { const v = d[q] * 0.3 + d[q + 1] * 0.6 + d[q + 2] * 0.1; s += v; s2 += v * v; n++; }
      const m = s / n;
      return { id, w: c.width, sd: +Math.sqrt(Math.max(0, s2 / n - m * m)).toFixed(1), ok: true };
    };
    return [chk('oc-prof'), chk('oc-ts')];
  });
  rep.side = side;
  side.forEach(s => { if (!s.ok || s.sd < 2) fail++; console.log((s.ok && s.sd >= 2 ? '[OK]   ' : '[FAIL] ') + s.id + ' ' + JSON.stringify(s)); });

  if (SHOT) await page.screenshot({ path: path.join(OUT, 'full.png') });

  await browser.close();
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'tools', 'probe-ocean.json'), JSON.stringify(rep, null, 1));
  console.log('\n=== ' + (fail ? 'FAIL ' + fail : 'ALL PASS') + ' ===');
  if (errors.length) { console.log('页面错误 ' + errors.length + ' 条：'); errors.slice(0, 12).forEach(e => console.log('  ' + e)); }
  process.exit(fail ? 1 : 0);
})();
