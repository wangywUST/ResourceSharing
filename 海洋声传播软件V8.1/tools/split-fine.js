/* tools/split-fine.js —— 把 42MB 的 gebco-fine.js（fine 层 136 海域全量内联）
 * 拆成「常驻索引 + 按组分卷」，改为按需懒加载，解决启动 3.3 s 的首屏瓶颈。
 *
 * 输入：data/gebco-fine.js（V3.0 生成的全量文件）
 * 输出：data/gebco-fine.js        常驻索引（meta + 每海域元数据 + 溯源点，~120 KB）
 *       data/gebco-fine-g00.js…   按海区分组的数据分卷（每卷 ≤ 7 MB，懒加载）
 * 用法：node tools/split-fine.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'gebco-fine.js');
const BACKUP = path.join(ROOT, 'data', 'gebco-fine.full.js');
const LIMIT = 7 * 1024 * 1024;   // 单卷上限（base64 字符数）

if (!fs.existsSync(BACKUP)) fs.copyFileSync(SRC, BACKUP);   // 原文件备份，可重复运行
const src = fs.readFileSync(BACKUP, 'utf8');
const ctx = {}; vm.createContext(ctx); ctx.window = ctx;
vm.runInContext(src, ctx);
const db = ctx.OAS.GebcoDB;
const fine = db.layers.fine || {};
const regions = fine.regions || {};
const keys = Object.keys(regions);

// ---------- 按 group 聚合，超限再切 ----------
const byGroup = new Map();
for (const k of keys) {
  const g = regions[k].group || '其它';
  if (!byGroup.has(g)) byGroup.set(g, []);
  byGroup.get(g).push(k);
}
const vols = [];        // [{name, keys[], bytes}]
for (const [g, ks] of byGroup) {
  let cur = { name: g, keys: [], bytes: 0 };
  for (const k of ks) {
    const b = (regions[k].gzB64 || '').length;
    if (cur.bytes + b > LIMIT && cur.keys.length) { vols.push(cur); cur = { name: g, keys: [], bytes: 0 }; }
    cur.keys.push(k); cur.bytes += b;
  }
  if (cur.keys.length) vols.push(cur);
}

// ---------- 写分卷 ----------
const fileOf = {};
vols.forEach((v, i) => {
  const fname = 'gebco-fine-g' + String(i).padStart(2, '0') + '.js';
  v.file = 'data/' + fname;
  for (const k of v.keys) fileOf[k] = v.file;
  const head = '/* GEBCO 2026 离线水深数据库 · fine 层分卷 ' + String(i).padStart(2, '0') +
    '（' + v.name + '，' + v.keys.length + ' 个海域，' + (v.bytes / 1048576).toFixed(1) + ' MB）\n' +
    ' * V3.1：由 tools/split-fine.js 从 gebco-fine.js 拆分，按需懒加载；勿手改。 */\n' +
    '(function(){var g=window.OAS=window.OAS||{};g.GebcoDB=g.GebcoDB||{};g.GebcoDB.layers=g.GebcoDB.layers||{};\n' +
    'var L=g.GebcoDB.layers.fine=g.GebcoDB.layers.fine||{regions:{}};var R=L.regions;\n';
  const body = v.keys.map(k => 'R[' + JSON.stringify(k) + ']=' + JSON.stringify(regions[k]) + ';').join('\n');
  fs.writeFileSync(path.join(ROOT, 'data', fname), head + body + '\n})();\n', 'utf8');
  console.log('[vol] ' + fname + '  ' + (v.bytes / 1048576).toFixed(2) + ' MB  ' + v.name + '  ' + v.keys.length + ' 海域');
});

// ---------- 写索引（保留全部元数据，数据字段换成 lazy 标记） ----------
const idxRegions = {};
for (const k of keys) {
  const r = Object.assign({}, regions[k]);
  delete r.gzB64; delete r.elevB64;
  r.lazy = true;
  r.file = fileOf[k];
  idxRegions[k] = r;
}
const metaTxt = JSON.stringify(db.meta);
const idxObj = JSON.parse(JSON.stringify(db.index || {}));
idxObj.fine = {
  label: '136 个命名海域 15″ 原始精度（按海区分组懒加载）',
  bbox: [-180, -85, 180, 85],
  files: vols.map(v => ({ key: 'fine_' + v.file.match(/g(\d\d)\.js$/)[1], file: v.file, group: v.name, bytes: v.bytes }))
};
const idxTxt = JSON.stringify(idxObj);
const verTxt = JSON.stringify(db.verify || []);
const out = '/* GEBCO 2026 离线水深数据库 · 启动索引（V3.1：fine 层改为按组分卷懒加载）\n' +
  ' * 生成工具：tools/build-gebco-db-v3.py（数据）+ tools/split-fine.js（拆分）\n' +
  ' * 本文件只含元数据与海域目录（~120 KB，首屏即载）；\n' +
  ' * fine 层 15″ 网格数据在 data/gebco-fine-g00..gNN.js，按圈选/选海区分卷懒加载。\n' +
  ' */\n' +
  'window.OAS=window.OAS||{};\n' +
  'OAS.GebcoDB=window.OAS.GebcoDB||{};\n' +
  'OAS.GebcoDB.layers=OAS.GebcoDB.layers||{};\n' +
  'OAS.GebcoDB.meta=' + metaTxt + ';\n' +
  'OAS.GebcoDB.layers.fine={regions:' + JSON.stringify(idxRegions) + '};\n' +
  'OAS.GebcoDB.index=' + idxTxt + ';\n' +
  'OAS.GebcoDB.verify=' + verTxt + ';\n';
fs.writeFileSync(SRC, out, 'utf8');
const kb = (fs.statSync(SRC).size / 1024).toFixed(0);
console.log('[index] data/gebco-fine.js  ' + kb + ' KB   ' + keys.length + ' 海域（全部 lazy）');
console.log('[ok] 共 ' + vols.length + ' 个数据分卷');
