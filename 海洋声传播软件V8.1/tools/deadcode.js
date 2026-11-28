/* tools/deadcode.js —— V6.3 强口径死代码普查（比 deadscan.js 更严）
 *
 * deadscan.js 只统计「裸名出现次数」，把「已导出但从未被任何代码引用」的接口全部放过。
 * 本工具按**成员引用**统计：
 *   A. 模块接口 `X.fn = function/箭头函数` → 统计全仓（js/ 与 tools/ 分开）
 *      中 `.<fn>` 的引用数（排除定义行本身）。三种归属：
 *        A1 产品与测试都不引用  → 可真删
 *        A2 仅测试脚本引用      → 测试支撑，删前须同步改工具
 *        A3 仅以字符串形式出现  → 字符串派发（UI.A[act]），须人工确认
 *   B. 文件内私有 `function fn(` → 全仓裸调用 `fn(` 数量（排除定义行）
 *   C. 常量表 `X.KEY =` → `.<KEY>` 引用数（排除定义行）
 *
 * 说明：不同文件对同一模块用不同别名（OAS.Render3D / R / R3），所以只按成员名匹配，
 * 不按前缀 —— 否则会出现大量假阳性。
 *
 * 用法：node tools/deadcode.js [--json]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

function walk(dir, out) {
  for (const f of fs.readdirSync(path.join(ROOT, dir))) {
    const p = path.join(dir, f);
    if (fs.statSync(path.join(ROOT, p)).isDirectory()) walk(p, out);
    else if (f.endsWith('.js')) out.push(p);
  }
  return out;
}
const JS_FILES = walk('js', []);
const TOOL_FILES = fs.readdirSync(path.join(ROOT, 'tools'))
  .filter(f => f.endsWith('.js') && f !== 'deadcode.js' && f !== 'deadparams.js')
  .map(f => 'tools/' + f);
const SRC = {};
for (const f of JS_FILES.concat(TOOL_FILES)) SRC[f] = fs.readFileSync(path.join(ROOT, f), 'utf8');

/* 只认真正的模块命名空间，排除 btn.onclick / el.textContent 这类 DOM 属性赋值 */
const NS = ['U', 'G', 'E', 'P', 'S', 'AR', 'SG', 'SN', 'M', 'R', 'T', 'OC', 'RC', 'R3', 'API', 'A', 'SPE', 'WB', 'C'];

/** 统计 `.<member>` 的引用位置（排除给定定义位置） */
function refs(member, files, def) {
  let n = 0; const where = [];
  const re = new RegExp('\\.' + member + '(?![\\w$])', 'g');
  for (const f of files) {
    const s = SRC[f]; let m; re.lastIndex = 0;
    while ((m = re.exec(s))) {
      const line = s.slice(0, m.index).split('\n').length;
      if (def && def.file === f && def.line === line) continue;
      n++;
      if (where.length < 3) where.push(f + ':' + line);
    }
  }
  return { n, where };
}
function refsBare(name, files, def) {
  let n = 0; const where = [];
  const re = new RegExp('(?<![\\w$.])' + name + '(?![\\w$])', 'g');
  for (const f of files) {
    const s = SRC[f]; let m; re.lastIndex = 0;
    while ((m = re.exec(s))) {
      const line = s.slice(0, m.index).split('\n').length;
      if (def && def.file === f && def.line === line) continue;
      n++;
      if (where.length < 3) where.push(f + ':' + line);
    }
  }
  return { n, where };
}
function refsQuoted(name, files) {
  let n = 0; const where = [];
  for (const f of files) {
    const s = SRC[f];
    const re = new RegExp("['\"]" + name + "['\"]", 'g');
    let m;
    while ((m = re.exec(s))) { n++; if (where.length < 3) where.push(f + ':' + (s.slice(0, m.index).split('\n').length)); }
  }
  return { n, where };
}

const api = [], priv = [], consts = [];
for (const f of JS_FILES) {
  const s = SRC[f];
  s.split('\n').forEach((ln, i) => {
    let m;
    if ((m = ln.match(/^\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*=\s*(?:function|\(|async)/)) && NS.indexOf(m[1]) >= 0) {
      api.push({ file: f, line: i + 1, member: m[2], ns: m[1] });
    } else if ((m = ln.match(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/))) {
      priv.push({ file: f, line: i + 1, name: m[1] });
    }
  });
  const reC = /^\s*([A-Za-z_$][\w$]*)\.([A-Z_][A-Z0-9_]*)\s*=/gm;
  let mc;
  while ((mc = reC.exec(s))) consts.push({ file: f, line: s.slice(0, mc.index).split('\n').length, member: mc[2], ns: mc[1] });
}

const out = { apiDead: [], apiTestOnly: [], apiStr: [], privDead: [], constDead: [] };
for (const d of api) {
  const def = { file: d.file, line: d.line };
  const inJs = refs(d.member, JS_FILES, def);
  if (inJs.n > 0) continue;
  const inTool = refs(d.member, TOOL_FILES, null);
  const q = refsQuoted(d.member, JS_FILES);
  if (q.n > 0) { out.apiStr.push({ ...d, hits: q.where.join(','), tools: inTool.n ? inTool.where.join(',') : '' }); continue; }
  if (inTool.n > 0) out.apiTestOnly.push({ ...d, tools: inTool.where.join(',') });
  else out.apiDead.push(d);
}
for (const d of priv) {
  const r = refsBare(d.name, JS_FILES, { file: d.file, line: d.line });
  if (r.n === 0) out.privDead.push({ ...d });
}
for (const d of consts) {
  const r = refs(d.member, JS_FILES.concat(TOOL_FILES), { file: d.file, line: d.line });
  if (r.n === 0) out.constDead.push({ ...d });
}

if (process.argv.includes('--json')) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

const bar = s => console.log('\n' + '='.repeat(84) + '\n' + s + '\n' + '='.repeat(84));
console.log('定义统计：接口 ' + api.length + ' · 私有函数 ' + priv.length + ' · 常量表 ' + consts.length);
bar('A1. 接口：产品与测试均无引用 → 可真删（' + out.apiDead.length + '）');
out.apiDead.forEach(d => console.log('  ' + (d.file + ':' + d.line).padEnd(30) + (d.ns + '.' + d.member)));
bar('A2. 接口：仅测试脚本引用（删前须同步改工具）（' + out.apiTestOnly.length + '）');
out.apiTestOnly.forEach(d => console.log('  ' + (d.file + ':' + d.line).padEnd(30) + (d.ns + '.' + d.member).padEnd(28) + d.tools));
bar('A3. 接口：仅字符串出现（字符串派发，需人工确认）（' + out.apiStr.length + '）');
out.apiStr.forEach(d => console.log('  ' + (d.file + ':' + d.line).padEnd(30) + (d.ns + '.' + d.member).padEnd(28) + d.hits));
bar('B. 私有函数：全仓无裸调用（' + out.privDead.length + '）');
out.privDead.forEach(d => console.log('  ' + (d.file + ':' + d.line).padEnd(30) + d.name));
bar('C. 常量 / 表：定义外 0 引用（' + out.constDead.length + '）');
out.constDead.forEach(d => console.log('  ' + (d.file + ':' + d.line).padEnd(30) + (d.ns + '.' + d.member)));
