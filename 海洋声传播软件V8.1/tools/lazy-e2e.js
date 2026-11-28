/* tools/lazy-e2e.js —— 用 Playwright(Edge) 实时执行 lazytest.html（离线分卷懒加载端到端）
 * 前置：python -m http.server 8736（项目根目录）
 */
const path = require('path');
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  await page.goto('http://127.0.0.1:8742/lazytest.html', { waitUntil: 'load', timeout: 120000 });

  // 等 harness 完成（done:true 或超时 120 s 实时；超时也转储当前状态）
  let done = false;
  try {
    await page.waitForFunction(() => {
      const t = document.getElementById('lazy-out') && document.getElementById('lazy-out').textContent;
      return !!(t && t.indexOf('"done"') >= 0);
    }, null, { timeout: 120000, polling: 500 });
    done = true;
  } catch (e) { errors.push('WAIT-TIMEOUT: ' + String(e).slice(0, 120)); }

  let R = null;
  try { R = await page.evaluate(() => JSON.parse(document.getElementById('lazy-out').textContent)); }
  catch (e) { console.error('STATE-PARSE-FAIL', String(e).slice(0, 200)); }
  if (R) { R.pwDone = done; R.pwErrors = errors; console.log(JSON.stringify(R, null, 1)); }
  else console.log(JSON.stringify({ pwDone: done, pwErrors: errors }, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
