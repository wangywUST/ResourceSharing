/* ============================================================================
 * tools/make-lazytest.js —— 生成 lazytest.html：验证 V2.x 离线数据库分卷懒加载
 * 运行：node tools/make-lazytest.js && node tools/lazy-e2e.js（Playwright 实时执行）
 * 场景：
 *   1) 大西洋中部圈选（fine/apac 均不覆盖）→ 应自动加载全球基线层并成功建区
 *   2) 爪哇以南太平洋圈选（apac 覆盖）→ 应自动升级加载对应亚太分卷（1′ 优先于全球 6′）
 *   3) 换回命名海域（fine 层同步路径回归）
 * ==========================================================================*/
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const HARNESS = `
<!-- ===== LAZY LOAD TEST HARNESS ===== -->
<div id="lazy-out" style="display:none">pending</div>
<script>
(function () {
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(String(e.message || e)); });
  var origErr = console.error;
  console.error = function () { errors.push(Array.prototype.join.call(arguments, ' ')); origErr.apply(console, arguments); };

  function out(o) { document.getElementById('lazy-out').textContent = JSON.stringify(o); }
  function layersLoaded() { return Object.keys((window.OAS.GebcoDB || {}).layers || {}); }

  var R = { errors: errors, steps: [], marks: [] };
  var phase = 0, polls = 0;
  var API, ST, G;

  function mark(m) { R.marks.push(m); out(R); }

  function record(name, fn) {
    var s = { name: name };
    try { fn(s); s.ok = true; }
    catch (e) { s.ok = false; s.info = String(e.message || e); }
    R.steps.push(s);
  }

  var master = setInterval(function () {
    try {
      if (phase === 0) {                     // 等应用就绪
        API = window.OAS_API; ST = window.OAS_STATE; G = window.OAS.Geo;
        if (!API || !ST || !G) return;
        R.layersAtStart = layersLoaded();
        mark('ready');
        phase = 1; polls = 0;
      } else if (phase === 1) {              // 场景 1：大西洋圈选
        ST.selection = { type: 'rect', rect: [-40, 20, -38, 22], poly: null };
        API.confirmRegion();
        mark('s1-confirm key=' + ST.regionSampleKey);
        phase = 2; polls = 0;
      } else if (phase === 2) {              // 等全球基线建区
        polls++;
        if (ST.region && String(ST.regionSampleKey).indexOf('global_b') === 0 && ST.region.lonMin <= -39.9) {
          record('大西洋圈选 → 全球基线懒加载', function (s) {
            if (layersLoaded().join(',').indexOf('global_b') < 0) throw new Error('global 分卷未加载');
            var d = G.depthAt(ST.region, (ST.region.lonMin + ST.region.lonMax) / 2, (ST.region.latMin + ST.region.latMax) / 2);
            if (!isFinite(d) || d < 2000) throw new Error('大西洋中心水深异常：' + d);
            s.info = 'key=' + ST.regionSampleKey + ' · 中心水深 ' + Math.round(d) + ' m · 最大 ' + Math.round(ST.region.stats.maxDepth) + ' m';
          });
          mark('s1-done');
          phase = 3; polls = 0;
        } else if (polls > 120) {
          record('大西洋圈选 → 全球基线懒加载', function () { throw new Error('60 秒未建区（key=' + ST.regionSampleKey + '）'); });
          R.done = true; R.layersAtEnd = layersLoaded(); clearInterval(master); out(R); phase = 9;
        }
      } else if (phase === 3) {              // 场景 2：爪哇以南（此时 global 已加载，应升级 apac 分卷）
        ST.selection = { type: 'rect', rect: [100, -10, 102, -8], poly: null };
        API.confirmRegion();
        mark('s2-confirm key=' + ST.regionSampleKey + ' plan=' + JSON.stringify((G.coveragePlan({ lonMin: 100, latMin: -10, lonMax: 102, latMax: -8 }) || []).map(function (x) { return x.key; })));
        phase = 4; polls = 0;
      } else if (phase === 4) {              // 等 apac 分卷建区
        polls++;
        if (ST.region && ST.region.latMin <= -9.9 && String(ST.regionSampleKey || '').indexOf('apac') === 0) {
          record('爪哇以南圈选 → 亚太分卷自动升级（1′ 优先于全球 6′）', function (s) {
            if (ST.regionSampleKey !== 'apac_b04') throw new Error('应加载 apac_b04（-15~-5N）：' + ST.regionSampleKey);
            var d = G.depthAt(ST.region, (ST.region.lonMin + ST.region.lonMax) / 2, (ST.region.latMin + ST.region.latMax) / 2);
            if (!isFinite(d) || d < 500) throw new Error('爪哇以南水深异常：' + d);
            s.info = 'key=' + ST.regionSampleKey + ' · 中心水深 ' + Math.round(d) + ' m · 最大 ' + Math.round(ST.region.stats.maxDepth) + ' m';
          });
          mark('s2-done');
          phase = 5; polls = 0;
        } else if (polls > 120) {
          record('爪哇以南圈选 → 亚太分卷自动升级', function () { throw new Error('60 秒未升级（key=' + ST.regionSampleKey + '）'); });
          R.done = true; R.layersAtEnd = layersLoaded(); clearInterval(master); out(R); phase = 9;
        }
      } else if (phase === 5) {              // 场景 3：命名海域同步路径
        ST.regionSampleKey = 'south_china_sea_basin';
        API.loadSample();
        record('命名海域同步路径回归', function (s) {
          if (!ST.region || ST.region.nx < 60) throw new Error('载入失败');
          s.info = ST.region.name + ' · ' + ST.region.nx + '×' + ST.region.ny + ' · 最大水深 ' + Math.round(ST.region.stats.maxDepth) + ' m';
        });
        R.layersAtEnd = layersLoaded();
        R.done = true;
        clearInterval(master);
        out(R);
        phase = 9;
      }
    } catch (e) {
      R.fatal = String(e && e.stack || e).split('\\n').slice(0, 3).join(' | ');
      R.done = true;
      clearInterval(master);
      out(R);
    }
  }, 500);
})();
</script>
<!-- ===== /LAZY LOAD TEST HARNESS ===== -->
`;

const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
// V3.1：fine 层按海区分卷懒加载 —— 测试页需要同步全量数据，生成时注入分卷 script
const fineScripts = fs.readdirSync(path.join(ROOT, 'data'))
  .filter(f => /^gebco-fine-g\d+\.js$/.test(f)).sort()
  .map(f => '<script src="data/' + f + '"></script>').join('\n');
if (src.indexOf('</body>') < 0) throw new Error('index.html 未找到 </body>');
fs.writeFileSync(path.join(ROOT, 'lazytest.html'), src.replace('</body>', fineScripts + '\n' + HARNESS + '\n</body>'), 'utf8');
console.log('lazytest.html 已生成（离线分卷懒加载端到端测试 · 主循环状态机版）');
