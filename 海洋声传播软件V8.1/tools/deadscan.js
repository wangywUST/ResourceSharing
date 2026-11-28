#!/usr/bin/env node
/**
 * tools/deadscan.js —— 死代码交叉引用扫描（一次性工具）
 * 提取每个 js 模块导出的符号（G./SG./R./A./U./E./UI./ST./OAS./PL./S./M3. 等命名空间成员
 * 以及 module.exports 挂载项），统计其在全部 js/html/tools 中的引用次数。
 * 引用次数 == 1（仅定义处）的导出成员 = 疑似死代码。
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');

const jsFiles = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js'));
const toolFiles = fs.readdirSync(path.join(ROOT, 'tools')).filter(f => f.endsWith('.js'));
const allText = {};
for (const f of jsFiles) allText['js/' + f] = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
for (const f of toolFiles) allText['tools/' + f] = fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8');
allText['index.html'] = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
try { allText['smoke.html'] = fs.readFileSync(path.join(ROOT, 'smoke.html'), 'utf8'); } catch (e) {}
try { allText['check.html'] = fs.readFileSync(path.join(ROOT, 'check.html'), 'utf8'); } catch (e) {}
try { allText['probe.html'] = fs.readFileSync(path.join(ROOT, 'probe.html'), 'utf8'); } catch (e) {}

// 命名空间成员定义模式：NS.name = function / NS.name = (...) => / NS.name = {  (数据也查)
// 以及内部局部函数 function name(
const NS = ['G', 'SG', 'R', 'A', 'U', 'E', 'UI', 'ST', 'OAS', 'PL', 'S', 'M3', 'GE', 'EX', 'SON'];
const defs = []; // {file, ns, name, line}
for (const [file, text] of Object.entries(allText)) {
  if (!file.startsWith('js/')) continue;
  const lines = text.split('\n');
  lines.forEach((ln, i) => {
    // 命名空间挂载
    let m = ln.match(/^\s*([A-Z][A-Za-z0-9_]*)\.([A-Za-z_$][\w$]*)\s*=\s*(?:function|\(|async|[\d"'{\[])/);
    if (m && NS.includes(m[1])) defs.push({ file, ns: m[1], name: m[2], line: i + 1, ln: ln.trim().slice(0, 90) });
    // 局部顶层 function
    m = ln.match(/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (m) defs.push({ file, ns: null, name: m[1], line: i + 1, ln: ln.trim().slice(0, 90) });
    // const xxx = function / =>
    m = ln.match(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/);
    if (m) defs.push({ file, ns: null, name: m[1], line: i + 1, ln: ln.trim().slice(0, 90) });
  });
}

function countRefs(sym) {
  // 全局统计 "sym" 出现的标识符次数（词边界）
  const re = new RegExp('\\b' + sym.replace(/\$/g, '\\$') + '\\b', 'g');
  let total = 0; const byFile = [];
  for (const [file, text] of Object.entries(allText)) {
    const n = (text.match(re) || []).length;
    if (n) { byFile.push(file + ':' + n); total += n; }
  }
  return { total, byFile };
}

const out = [];
for (const d of defs) {
  const sym = d.ns ? d.ns + '.' + d.name : d.name;
  const { total, byFile } = countRefs(sym);
  if (total <= 1) {
    // 二次确认：裸名字（无前缀）是否出现 —— UI 按钮常用字符串动态调用 A['xxx']()
    const bare = countRefs(d.name).total;
    const tag = bare > 1 ? 'DYNAMIC' : 'DEAD? ';
    out.push(tag + '  ' + sym + '  @ ' + d.file + ':' + d.line + '  refs=' + total + ' bare=' + bare + '  | ' + d.ln);
  }
}
// 汇总输出
console.log('=== 引用次数 <=1 的定义（疑似死代码）===');
console.log(out.sort().join('\n'));
console.log('\n共 ' + out.length + ' 项 / 定义总数 ' + defs.length);
console.log('其中真 DEAD（裸名也只出现 1 次）=' + out.filter(s => s.startsWith('DEAD')).length);
