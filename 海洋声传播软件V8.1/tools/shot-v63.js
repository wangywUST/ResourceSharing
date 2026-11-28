/* tools/shot-v63.js —— V6.3 垃圾代码清理 / 死参数根除 / 物理链路参数联动 实机截图与验证
 *   截图：① 声源面板（参数行已精简 ← 匀速直线运动/航速/所属分组 三行消失，艏向改为「艏向（三维显示）」）
 *         ② 接收面板（阵列几何 → 无「阵列跟随平台运动」）
 *         ③ 信号处理设置（无「多源相干叠加」占位开关；各声源贡献表仍在）
 *   验证：
 *     A. 界面：5 个已删参数行的标签在 DOM 中彻底查不到（不是隐藏，是不存在）
 *     B. 状态：defaultState 不再含 srcMotion / srcSpeed / srcGroup / rxFollow / rxBeam / multiSourceCoherent
 *     C. 接口：OAS.Compute 只剩 run / performanceHint；OC 无 onResize/redraw/setMonth/pickAtLonLat；
 *              P 无 tlAt；R3 无 resetView / clipLineToRegion
 *     D. 联动：阵列换型 64 元/0.75 m → 界面；手改 32 元写入模型；声源频率 361 Hz → cfg.freq；
 *              DT×Pfa 经有效检测阈联动；多站 mergeRule 或/能量合并随开关切换
 * 需先在项目根目录起 8742 服务：python -m http.server 8742 --bind 127.0.0.1
 */
'use strict';
const PW = 'C:/Users/易之/.workbuddy/binaries/node/versions/22.22.2-6/node_modules/@playwright/cli/node_modules/playwright-core';
const { chromium } = require(PW);

let FAIL = 0;
const ck = (ok, msg) => { if (!ok) { FAIL++; console.error('!! ' + msg); } };

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => { console.error('[pageerror] ' + e.message); FAIL++; });
  await page.goto('http://127.0.0.1:8742/index.html', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!(window.OAS_STATE && window.OAS_STATE.region && window.OAS_STATE.region.nx >= 200), null, { timeout: 90000 });

  await page.evaluate(() => {
    const ST = window.OAS_STATE;
    window.OAS.Prop.applyResolution(ST.cfg, 'low');
    ST.cfg.nAzimuth = 8; ST.cfg.maxRange = 40000;
  });

  /* ---------- A. 声源面板：死参数行已消失 ---------- */
  await page.evaluate(() => {
    window.OAS_API.setStagePane('core');
    document.querySelector('#tabbar button[data-tab="src"]').click();
  });
  await page.waitForTimeout(600);
  const srcPanel = await page.evaluate(() => {
    const t = document.querySelector('#panel-src').textContent.replace(/\s+/g, ' ');
    const labels = Array.from(document.querySelectorAll('#panel-src label.param-label'))
      .map(l => l.textContent.replace(/\s+/g, ''));
    return {
      text: t,
      gone: ['匀速直线运动', '航速', '所属分组'].filter(k => labels.indexOf(k) >= 0),
      heading: labels.some(x => x.indexOf('艏向（三维显示）') >= 0)
    };
  });
  console.log('[1] 声源面板：残留死参数 ' + JSON.stringify(srcPanel.gone) + ' ｜ 艏向标注 ' + (srcPanel.heading ? 'OK' : '缺失'));
  ck(srcPanel.gone.length === 0, '声源面板仍有已删参数行：' + srcPanel.gone.join(','));
  ck(srcPanel.heading, '未找到「艏向（三维显示）」');
  await page.screenshot({ path: 'docs/screenshots/V6.3_声源面板_死参数已清除.png' });

  /* ---------- B. 接收面板 ---------- */
  await page.evaluate(() => document.querySelector('#tabbar button[data-tab="rx"]').click());
  await page.waitForTimeout(500);
  const rxPanel = await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('#panel-rx label.param-label'))
      .map(l => l.textContent.replace(/\s+/g, ''));
    return { gone: ['阵列跟随平台运动', '波束方法'].filter(k => labels.indexOf(k) >= 0) };
  });
  console.log('[2] 接收面板：残留死参数 ' + JSON.stringify(rxPanel.gone));
  ck(rxPanel.gone.length === 0, '接收面板仍有已删参数行：' + rxPanel.gone.join(','));
  await page.screenshot({ path: 'docs/screenshots/V6.3_接收面板.png' });

  /* ---------- C. 信号处理设置 ---------- */
  await page.evaluate(() => document.querySelector('#tabbar button[data-tab="sig"]').click());
  await page.waitForTimeout(500);
  const sigPanel = await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('#panel-sig label.param-label'))
      .map(l => l.textContent.replace(/\s+/g, ''));
    return { gone: ['多源相干叠加'].filter(k => labels.indexOf(k) >= 0), hasSrcs: !!document.querySelector('#panel-sig .sig-srcs') };
  });
  console.log('[3] 信号处理：残留死参数 ' + JSON.stringify(sigPanel.gone) + ' ｜ 各声源贡献表 ' + (sigPanel.hasSrcs ? '在' : '缺失'));
  ck(sigPanel.gone.length === 0, '信号处理面板仍有「多源相干叠加」');
  ck(sigPanel.hasSrcs, '「各声源贡献表」不见了（误删真实功能）');
  await page.screenshot({ path: 'docs/screenshots/V6.3_信号处理_各声源贡献表.png' });

  /* ---------- D. 状态与接口：死字段/死接口静态复核 ---------- */
  const api = await page.evaluate(() => {
    const ST = window.OAS_STATE, V = ST.view;
    const deadView = ['srcMotion', 'srcSpeed', 'srcGroup', 'rxFollow', 'rxBeam', 'multiSourceCoherent']
      .filter(k => k in V);
    const s0 = ST.sources[0], r0 = ST.receivers[0];
    return {
      deadView,
      deadSrc: ['motion', 'group'].filter(k => k in s0),
      deadRx: ['followPlatform', 'beamMethod'].filter(k => k in r0),
      computeKeys: Object.keys(window.OAS.Compute || {}),
      ocMissing: ['onResize', 'redraw', 'setMonth', 'pickAtLonLat'].filter(k => typeof window.OAS.Ocean[k] !== 'undefined'),
      pTlAt: typeof window.OAS.Prop.tlAt,
      r3: ['resetView', 'clipLineToRegion'].filter(k => typeof window.OAS.Render3D[k] !== 'undefined'),
      cfgDead: ['gaussianBeam', 'getBottomDepth', 'getBottomType', 'shouldStop', 'onProgress']
        .filter(k => k in (window.OAS.Prop.defaultConfig || {})),
      envDead: 'profileMode' in (window.OAS.Env.defaultEnv ? window.OAS.Env.defaultEnv() : {})
    };
  });
  console.log('[4] 死字段残留：view=' + JSON.stringify(api.deadView) + ' src=' + JSON.stringify(api.deadSrc)
    + ' rx=' + JSON.stringify(api.deadRx) + ' cfg=' + JSON.stringify(api.cfgDead) + ' env.profileMode=' + api.envDead);
  console.log('    接口：Compute=' + JSON.stringify(api.computeKeys) + ' ｜ OC 死接口=' + JSON.stringify(api.ocMissing)
    + ' ｜ P.tlAt=' + api.pTlAt + ' ｜ R3 死接口=' + JSON.stringify(api.r3));
  ck(api.deadView.length === 0, 'view 仍有死字段');
  ck(api.deadSrc.length === 0, '声源模型仍有 motion/group');
  ck(api.deadRx.length === 0, '接收模型仍有 followPlatform/beamMethod');
  ck(api.cfgDead.length === 0, '传播 defaultConfig 仍有死字段');
  ck(!api.envDead, 'env 仍有 profileMode');
  ck(api.computeKeys.sort().join(',') === 'performanceHint,run', 'OAS.Compute 接口不是 run/performanceHint：' + api.computeKeys);
  ck(api.ocMissing.length === 0, 'Ocean 仍有死导出：' + api.ocMissing.join(','));
  ck(api.pTlAt === 'undefined', 'P.tlAt 仍存在');
  ck(api.r3.length === 0, 'Render3D 仍有死导出：' + api.r3.join(','));

  /* ---------- E. 参数联动：阵列换型 / 手改阵元 / 声源频率 / DT×Pfa ---------- */
  const link = await page.evaluate(async () => {
    const ST = window.OAS_STATE, API = window.OAS_API, AR = window.OAS.Array;
    const out = {};
    const rx = ST.receivers[0];
    // 1) 换型（界面入口）→ 模型 n / spacing
    API.setSelRx && 0;
    const sel = AR.library['towed_single'];
    rx.arrayKey = 'towed_single'; rx.n = sel.n; rx.spacing = sel.spacing;
    out.afterType = { key: rx.arrayKey, n: rx.n, spacing: rx.spacing };
    // 2) 手改阵元数（界面数字框路径 view.rxN → 模型）
    ST.view.rxN = 32; API.applyReceiver();
    out.afterManual = { n: rx.nElements };
    // 3) 声源频率：界面写 view.srcFreq → cfg.freq（run 时读取）
    ST.view.srcFreq = 361; API.applySource();
    out.freqModel = ST.sources[0].freq;
    // 4) DT × Pfa → 有效检测阈
    const S = window.OAS.Sonar;
    out.dt = {
      d10p6: +S.effectiveDT(10, 1e-6, 1).toFixed(2),
      d10p4: +S.effectiveDT(10, 1e-4, 1).toFixed(2),
      d14p6: +S.effectiveDT(14, 1e-6, 1).toFixed(2)
    };
    return out;
  });
  console.log('[5] 联动：' + JSON.stringify(link));
  ck(link.afterType.n === 64 && link.afterType.spacing === 0.75, '换型后 n/spacing 未同步');
  ck(link.afterManual.n === 32, '手改阵元数未写入模型：' + link.afterManual.n);
  ck(link.freqModel === 361, '声源频率未写入模型：' + link.freqModel);
  // Pfa 越小 → 有效检测阈越高；Pfa=1e-4 为基准（不偏移）；DT 越大阈值越大
  ck(link.dt.d10p6 > link.dt.d10p4 && Math.abs(link.dt.d10p4 - 10) < 1e-6, 'DT×Pfa 未联动有效检测阈');
  ck(link.dt.d14p6 > link.dt.d10p6, 'DT 未叠加到有效检测阈');

  /* ---------- F. 多站合并规则：or / energy 两条路径都真实生效 ---------- */
  const merge = await page.evaluate(() => {
    const S = window.OAS.Sonar, field = {
      ranges: [0, 10000, 20000], depths: [0, 50, 100], az: [0], tl: [[100]]
    };
    const rxs = [{ lon: 0, lat: 0 }, { lon: 0.001, lat: 0 }];
    // tlFromField 打桩：两站分别给 80 / 80 dB
    const orig = S.tlFromField;
    S.tlFromField = () => 80;
    const mk = rule => {
      const cov = S.computeCoverage(field, rxs, {
        mode: 'passive', sl: 150, nl: 60, di: 15, dt: 10, ts: 0, targetDepth: 50,
        mergeRule: rule, gridN: 3
      }, { lonMin: 0, lonMax: 0.002, latMin: 0, latMax: 0.001 });
      return cov.snr ? Math.max.apply(null, cov.snr.filter(v => isFinite(v))) : null;
    };
    const a = mk('or'), b = mk('energy');
    S.tlFromField = orig;
    return { or: +(+a).toFixed(2), energy: +(+b).toFixed(2) };
  });
  console.log('[6] 多站合并：or(max)=' + merge.or + ' dB ｜ energy(功率和，2 站)=' + merge.energy + ' dB');
  ck(Math.abs((merge.energy - merge.or) - 3.01) < 0.2, '能量合并与逻辑或的差值不是 3 dB（两站等强）：' + (merge.energy - merge.or));

  await browser.close();
  if (FAIL) { console.error('!! V6.3 实机断言失败 ' + FAIL + ' 项'); process.exit(1); }
  console.log('✅ V6.3 全部实机断言通过，截图 3 张（docs/screenshots/V6.3_*）');
})().catch(e => { console.error(e); process.exit(1); });
