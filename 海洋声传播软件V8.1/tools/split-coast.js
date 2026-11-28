/* tools/split-coast.js —— 海岸线数据拆分（启动性能）
 * 问题：data/coastline.js 8.3 MB 单文件，其中 1:10m 精细环（8620 个环 / 3 万+ 坐标对）
 *       占 ~98%，但只有在缩放视野 ≤30° 时才用得上；世界地图首屏只需 1:110m 粗环。
 * 做法：拆成
 *   data/coastline.js        —— 元数据 + coarse（128 环）+ fineLazy 标记（~120 KB）
 *   data/coastline-fine.js   —— 仅 fine（8.2 MB），按需 <script> 懒加载
 * 运行：node tools/split-coast.js
 * 说明：原文件备份为 data/coastline.full.js（确认无误后可删）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'coastline.js');
const FULL = path.join(ROOT, 'data', 'coastline.full.js');
const FINE = path.join(ROOT, 'data', 'coastline-fine.js');

global.window = global;
global.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ style: {} }) };
// 已拆分过时 SRC 只剩索引 → 优先读完整备份，保证脚本可重复运行
const loadPath = fs.existsSync(FULL) ? FULL : SRC;
const code = fs.readFileSync(loadPath, 'utf8');
vm.runInThisContext(code, { filename: path.basename(loadPath) });
const C = global.OAS && global.OAS.Coastline;
if (!C || !C.coarse || !C.fine || !C.fine.length) throw new Error('海岸线数据结构不符：缺少 coarse / fine（检查 ' + path.basename(loadPath) + '）');
if (!fs.existsSync(FULL)) fs.writeFileSync(FULL, code, 'utf8');

const coarseRings = C.coarse.length, fineRings = C.fine.length;
const cnt = a => a.reduce((s, r) => s + r.length / 2, 0);
const coarsePts = cnt(C.coarse), finePts = cnt(C.fine);

/* ---- 1) 索引 + 粗环 ---- */
const head = `/* Natural Earth 海岸线/陆地轮廓（公开数据，离线内置）
 * coarse = 1:110m（世界视图，启动即载） · fine = 1:10m（缩放 ≤30° 用，懒加载分卷）
 * V3.1：精细环拆到 data/coastline-fine.js，首屏只解析粗环（启动耗时）
 * 由 tools/build-coastline.py 生成，tools/split-coast.js 拆分，勿手改。
 */
window.OAS=window.OAS||{};
OAS.Coastline={"source":${JSON.stringify(C.source)},"crs":${JSON.stringify(C.crs)},"format":${JSON.stringify(C.format)},
"coarse":${JSON.stringify(C.coarse)},
"fine":[],"fineLazy":true,"fineFile":"data/coastline-fine.js","fineRings":${fineRings},"finePts":${finePts}};
`;
fs.writeFileSync(SRC, head, 'utf8');

/* ---- 2) 精细分卷 ---- */
const fine = `/* Natural Earth 1:10m 陆地精细环（${fineRings} 环 / ${finePts} 点）—— V3.1 懒加载分卷
 * 由 tools/split-coast.js 从 coastline.js 拆出，勿手改。
 */
window.OAS=window.OAS||{};
(function(){var C=OAS.Coastline||(OAS.Coastline={});C.fine=${JSON.stringify(C.fine)};C.fineLoaded=true;})();
`;
fs.writeFileSync(FINE, fine, 'utf8');

const kb = n => (n / 1024).toFixed(0) + ' KB';
console.log('[OK] coastline 拆分完成');
console.log('  索引+粗环 data/coastline.js      ' + kb(fs.statSync(SRC).size) +
  '（coarse ' + coarseRings + ' 环 / ' + coarsePts + ' 点）');
console.log('  精细分卷 data/coastline-fine.js  ' + kb(fs.statSync(FINE).size) +
  '（fine ' + fineRings + ' 环 / ' + finePts + ' 点）');
