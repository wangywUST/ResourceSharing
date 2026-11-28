/* tools/deadparams.js —— V6.3 静态「死参数 / 死代码」普查
 *
 * 做的事（纯静态，不加载内核）：
 *   A. 界面参数普查：从 ui-panels.js 抽出所有 P_/Sel/Chk/physRow 声明的参数路径
 *      （view.* / env.* / cfg.* / sonar.*），统计该路径字符串在 js/ + index.html
 *      里**除声明处以外**的引用次数。0 次 = 界面能改但代码从不读 → 死参数嫌疑。
 *   B. 状态字段普查：从 app.js defaultState() 抽出 view/cfg/env/sonar 的叶子字段，
 *      同样统计引用次数，找「定义了但从没用过」的字段。
 *   C. CSS 类普查：app.css 里定义的类名 vs js/html 中的实际使用（含 className 拼接）。
 *   D. 无主 id：index.html 里的 id vs js 中 getElementById/querySelector('#..') 的引用。
 *
 * 用法：node tools/deadparams.js [--json]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
const jsFiles = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js'));
const JS = {};
for (const f of jsFiles) JS['js/' + f] = read('js/' + f);
const HTML = read('index.html');
const CSS = read('css/app.css');
const ALL = Object.entries(JS).map(([f, s]) => ({ f, s })).concat([{ f: 'index.html', s: HTML }]);

/* ---------------- A. 界面参数路径 ---------------- */
const panels = JS['js/ui-panels.js'];
const declared = new Map();   // path -> {file, count}
const reP = /\b(?:P_|Sel|Chk|physRow)\(\s*'([a-zA-Z][\w.]*)'/g;
const lines = panels.split('\n');
lines.forEach((ln, i) => {
  reP.lastIndex = 0;
  let m;
  while ((m = reP.exec(ln))) {
    const p = m[1];
    if (!declared.has(p)) declared.set(p, { line: i + 1 });
    else declared.get(p).line = i + 1;
  }
});

function countRefs(key) {
  // 同时统计「完整路径」（view.srcLon）与「叶子名」（srcLon）——代码里两种写法都有
  // （界面参数用 getPath('view.srcLon')，模型代理用 v.srcLon / ST.view.srcLon）
  const leaf = key.split('.').pop();
  const seen = new Set();
  let n = 0; const where = [];
  for (const { f, s } of ALL) {
    for (const k of (leaf === key ? [key] : [key, leaf])) {
      let idx = 0;
      while ((idx = s.indexOf(k, idx)) >= 0) {
        const prev = idx > 0 ? s[idx - 1] : ' ';
        const next = s[idx + k.length] || ' ';
        const boundary = !/[A-Za-z0-9_$]/.test(prev) && !/[A-Za-z0-9_$]/.test(next);
        if (boundary) {
          const lineStart = s.lastIndexOf('\n', idx) + 1;
          const lineEnd = s.indexOf('\n', idx) < 0 ? s.length : s.indexOf('\n', idx);
          const line = s.slice(lineStart, lineEnd);
          const isDecl = /(?:P_|Sel|Chk|physRow)\(\s*'$/.test(line.slice(0, idx - lineStart));
          const lineNo = s.slice(0, idx).split('\n').length;
          const tag = f + ':' + lineNo;
          if (!isDecl && !seen.has(tag)) { seen.add(tag); n++; if (where.length < 3) where.push(tag); }
        }
        idx += k.length;
      }
    }
  }
  return { n, where };
}

/* ---------------- B. 默认状态叶子字段 ---------------- */
const app = JS['js/app.js'];
function defaultStateBlock() {
  const i = app.indexOf('function defaultState');
  if (i < 0) return '';
  // 从函数开始到配对的 } 前（粗略：到 "\n  }" 且列 2）
  const rest = app.slice(i);
  const m = rest.match(/^[\s\S]*?\n  }\n/);
  return m ? m[0] : rest.slice(0, 8000);
}
const blk = defaultStateBlock();
const leaf = new Map();
function collectLeaves(block, prefix) {
  // 只处理形如  key: value 的行（含多键同行），忽略注释
  const txt = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const stack = [{ obj: null, depth: 0 }];
  let i = 0, depth = 0, buf = '', curKey = null;
  const tokens = [];
  for (; i < txt.length; i++) {
    const c = txt[i];
    if (c === '{') { depth++; tokens.push({ t: 'open', d: depth }); continue; }
    if (c === '}') { depth--; tokens.push({ t: 'close', d: depth }); continue; }
  }
  // 简化：按行 + 顶层键名拆
  for (const section of ['view', 'cfg', 'env', 'sonar']) {
    const m = block.match(new RegExp("\\b" + section + ":\\s*\\{"));
    if (!m) continue;
    let s = block.slice(m.index + m[0].length), d = 1, j = 0;
    while (j < s.length && d > 0) { if (s[j] === '{') d++; else if (s[j] === '}') d--; j++; }
    s = s.slice(0, j);
    const clean = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    // 找到所有 "key:" 位置（顶层与嵌套都算，但只取标量：后面不是 {）
    const re = /([A-Za-z_$][\w$]*)\s*:\s*([^,{}\n]+)/g;
    let mm;
    while ((mm = re.exec(clean))) leaf.set(section + '.' + mm[1], { def: mm[2].trim().slice(0, 30) });
  }
}
collectLeaves(blk, '');

/* ---------------- C. CSS 类 ---------------- */
const cssClasses = new Map();
CSS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\.(-?[_a-zA-Z][\w-]*)/g, (m, c) => {
  if (!cssClasses.has(c)) cssClasses.set(c, 0);
});
function cssUsed(c) {
  const needle = c;
  for (const { s } of ALL) if (s.indexOf(needle) >= 0) return true;
  return false;
}

/* ---------------- D. id 引用 ---------------- */
const ids = [];
HTML.replace(/\bid="([^"]+)"/g, (m, id) => { ids.push(id); });
function idUsed(id) {
  for (const [f, s] of Object.entries(JS)) if (s.indexOf("'" + id + "'") >= 0 || s.indexOf('"' + id + '"') >= 0 || s.indexOf('#' + id) >= 0) return true;
  return false;
}

/* ---------------- 输出 ---------------- */
const json = process.argv.includes('--json');
const out = { deadParams: [], weakParams: [], deadFields: [], deadCss: [], deadIds: [] };

for (const [p] of declared) {
  const r = countRefs(p);
  if (r.n === 0) out.deadParams.push({ path: p, declLine: declared.get(p).line });
  else if (r.n === 1) out.weakParams.push({ path: p, refs: r.where.join(',') });
}
for (const [f] of leaf) {
  if (['view', 'cfg', 'env', 'sonar'].indexOf(f.split('.')[0]) < 0) continue;
  const r = countRefs(f);
  if (r.n <= 1) out.deadFields.push({ field: f, def: leaf.get(f).def, refs: r.n, where: r.where.join(',') });
}
for (const [c] of cssClasses) if (!cssUsed('.' + c) && !cssUsed(c)) out.deadCss.push(c);
// 上面的 cssUsed 对类名本身太宽松，重做：在 js/html 里找 className 字符串里的类名
out.deadCss = [];
for (const [c] of cssClasses) {
  const re = new RegExp('(^|[\\s\'"`])' + c.replace(/[-]/g, '\\-') + '($|[\\s\'"`])');
  let used = false;
  for (const { s } of ALL) if (re.test(s)) { used = true; break; }
  if (!used) out.deadCss.push(c);
}
for (const id of ids) if (!idUsed(id)) out.deadIds.push(id);

if (json) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

const bar = s => console.log('\n' + '='.repeat(78) + '\n' + s + '\n' + '='.repeat(78));
bar('A. 界面参数路径：' + declared.size + ' 个（死参数 = 除声明外 0 引用）');
if (!out.deadParams.length) console.log('  无');
out.deadParams.forEach(x => console.log('  DEAD  ' + x.path + '   (ui-panels.js:' + x.declLine + ')'));
if (out.weakParams.length) {
  console.log('\n  仅 1 处引用（写入端之外只被读/写一次，需人工确认）：');
  out.weakParams.forEach(x => console.log('  WEAK  ' + x.path + '   @ ' + x.refs));
}
bar('B. 状态字段：' + leaf.size + ' 个（死字段 = 全文 ≤1 引用）');
if (!out.deadFields.length) console.log('  无');
out.deadFields.forEach(x => console.log('  DEAD  ' + x.field + ' = ' + x.def + '   refs=' + x.refs + ' ' + x.where));
bar('C. CSS 类：' + cssClasses.size + ' 个 · 未使用 ' + out.deadCss.length);
out.deadCss.forEach(c => console.log('  DEAD  .' + c));
bar('D. index.html id：' + ids.length + ' 个 · js 中无引用 ' + out.deadIds.length);
out.deadIds.forEach(id => console.log('  UNREF #' + id));
