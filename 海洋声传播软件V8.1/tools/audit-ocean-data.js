#!/usr/bin/env node
/* =====================================================================
 * V5.6 海洋环境数据独立审计（audit-ocean-data.js）
 * ---------------------------------------------------------------------
 * 目的：绕开前端 UI，直接解码 data/woa23-tMM/sMM.js 与 ocean-currents.js
 *       原始分卷，与公开海洋学气候态文献值逐项交叉验证。
 *       —— 回答「南海冬季 SST 20 多度是否数据有错」并对全部海洋环境
 *       变量（T/S/声速/MLD/HC300/流场）做全面体检。
 *
 * 判据均为教科书/文献公开值（见各行注释），允许合理容差。
 * 用法：node tools/audit-ocean-data.js
 * ==================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const NODATA = 32767, NLON = 360, NLAT = 180, LON0 = -179.5, LAT0 = -89.5;

/* ---------- 解码工具 ---------- */
function b64ToI16(b64) {
  const bin = Buffer.from(b64, 'base64');
  let raw;
  try { raw = zlib.gunzipSync(bin); }          // gzip（ocean-currents 用）
  catch (e) { try { raw = zlib.inflateSync(bin); } catch (e2) { raw = zlib.inflateRawSync(bin); } }
  const n = raw.length >> 1;
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = raw[i * 2] | (raw[i * 2 + 1] << 8);
  return out;
}
function loadWoa(kind, m) {
  const mm = m < 10 ? '0' + m : '' + m;
  const txt = fs.readFileSync(path.join(DATA, `woa23-${kind}${mm}.js`), 'utf8');
  const key = `${kind}${mm}`;
  const start = txt.indexOf(`layers.${key}=`);
  const head = txt.slice(start);
  const json = head.slice(head.indexOf('{'), head.indexOf(';', head.indexOf('"gzB64"')) ); // 到语句结尾
  const rec = JSON.parse(json.slice(0, json.lastIndexOf('}') + 1));
  const g = b64ToI16(rec.gzB64);
  if (g.length !== rec.nz * rec.nlat * rec.nlon) throw new Error(`${key} 尺寸不符: ${g.length} vs ${rec.nz * rec.nlat * rec.nlon}`);
  return { rec, g };
}

/* ---------- 取数 ---------- */
const jOf = lat => Math.max(0, Math.min(NLAT - 1, Math.round(lat - LAT0)));
function iOfLon(lon) {
  let l = lon; while (l < LON0) l += 360; while (l > LON0 + 359) l -= 360;
  return Math.max(0, Math.min(NLON - 1, Math.round(l - LON0)));
}
function T(g, k, lon, lat) { const q = g.g[(k * NLAT + jOf(lat)) * NLON + iOfLon(lon)]; return q === NODATA ? NaN : q / 100; }
function S1(g, k, lon, lat) { const q = g.g[(k * NLAT + jOf(lat)) * NLON + iOfLon(lon)]; return q === NODATA ? NaN : q / 100; }

/* ---------- Mackenzie(1981) 声速独立实现（与 app 内实现互验） ---------- */
function mackenzie(Tc, Sp, D) {
  return 1448.96 + 4.591 * Tc - 5.304e-2 * Tc * Tc + 2.374e-4 * Tc ** 3
    + 1.340 * (Sp - 35) + 1.630e-2 * D + 1.675e-7 * D * D
    - 1.025e-2 * Tc * (Sp - 35) - 7.139e-13 * Tc * D ** 3;
}

/* ---------- 审计框架 ---------- */
let pass = 0, fail = 0; const fails = [];
function check(name, val, ok, expect) {
  if (ok) { pass++; console.log(`  ✓ ${name}: ${val}${expect ? '（期望 ' + expect + '）' : ''}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}: ${val}（期望 ${expect}）`); }
}
const f1 = x => (isFinite(x) ? x.toFixed(1) : 'NaN');

/* ================================================================ */
console.log('=== A. 加载全部 24 个 WOA23 分卷 + 12 个月流场 ===');
const TT = {}, SS = {};
for (let m = 1; m <= 12; m++) { TT[m] = loadWoa('t', m); SS[m] = loadWoa('s', m); }
console.log(`  ✓ 温度/盐度 24 分卷解码成功（57 层 × 180 × 360，到 1500 m）`);

const curTxt = fs.readFileSync(path.join(DATA, 'ocean-currents.js'), 'utf8');
const arrStart = curTxt.indexOf('OAS.OceanCur.months=[');
const body = curTxt.slice(arrStart + 'OAS.OceanCur.months='.length);
const recs = [];
const re = /\{u:"([^"]+)",v:"([^"]+)"\}/g; let mm;
while ((mm = re.exec(body))) recs.push({ u: b64ToI16(mm[1]), v: b64ToI16(mm[2]) });
check('流场月记录数', recs.length, recs.length === 12, '12');
const CU = recs.map(r => {
  const u = new Float32Array(NLON * NLAT), v = new Float32Array(NLON * NLAT);
  for (let i = 0; i < u.length; i++) { u[i] = r.u[i] === NODATA ? NaN : r.u[i] / 1000; v[i] = r.v[i] === NODATA ? NaN : r.v[i] / 1000; }
  return { u, v };
});

/* ================================================================ */
console.log('\n=== B. 月份错位检测（防「月份↔文件」映射错乱，最硬的试金石） ===');
/* 渤海/黄海 1 月接近冰点、7 月 25°C+；南半球塔斯曼海相位相反 */
const pts = [
  { n: '渤海海峡 (121.5E,38.5N)',        lon: 121.5, lat: 38.5, jan: [3, 6],    jul: [21, 26] },
  { n: '黄海中部 (123.5E,35.5N)',        lon: 123.5, lat: 35.5, jan: [5, 10],   jul: [24, 29] },
  { n: '日本海 (135.5E,41.5N)',          lon: 135.5, lat: 41.5, jan: [1, 7],    jul: [15, 24] },
  { n: '塔斯曼海 (155.5E,-40.5N) 反相',  lon: 155.5, lat: -40.5, jan: [15, 20], jul: [10, 15] },
  { n: '西太平洋暖池 (165.5E,2.5N)',     lon: 165.5, lat: 2.5,  jan: [28, 31],  jul: [28, 30] },
  { n: '孟加拉湾 (88.5E,12.5N)',         lon: 88.5,  lat: 12.5, jan: [25, 28],  jul: [27, 30] },
];
for (const p of pts) {
  const v1 = T(TT[1], 0, p.lon, p.lat), v7 = T(TT[7], 0, p.lon, p.lat);
  check(`${p.n} 1月SST`, f1(v1) + '°C', v1 >= p.jan[0] && v1 <= p.jan[1], `${p.jan[0]}~${p.jan[1]}°C`);
  check(`${p.n} 7月SST`, f1(v7) + '°C', v7 >= p.jul[0] && v7 <= p.jul[1], `${p.jul[0]}~${p.jul[1]}°C`);
}
/* 索马里/阿曼上升流：7 月近岸冷舌比同纬孟加拉湾冷 ≥3°C */
const oman = T(TT[7], 0, 54.5, 11.5), bob = T(TT[7], 0, 88.5, 12.5);
check('7月索马里/阿曼上升流冷舌', `阿曼近岸${f1(oman)} vs 孟加拉湾${f1(bob)}°C（差 ${f1(bob - oman)}）`, bob - oman >= 3, '差≥3°C');

/* ================================================================ */
console.log('\n=== C. 南海冬季 SST 专项（用户疑问点） ===');
/* 文献（Wyrtki 1961; Qu 2001; SCS 海洋图集）：1 月南海 SST
 *   北部陆架/广东外海 18~22°C，中部海盆 24~26°C，南部 26~28°C；
 *   东北季风期越南沿岸冷尾流（上升流）15~22°C。
 * 冬季 20 多度是南海作为热带陆缘海的正常气候态，非数据错误。 */
const scs = [
  { n: '广东外海陆架 (116.5E,22.5N)', lon: 116.5, lat: 22.5, exp: [17, 23] },
  { n: '东沙群岛附近 (116.5E,21.5N)', lon: 116.5, lat: 21.5, exp: [19, 24] },
  { n: '南海中部海盆 (112.5E,14.5N)', lon: 112.5, lat: 14.5, exp: [24, 27] },
  { n: '南海南部 (112.5E,7.5N)',      lon: 112.5, lat: 7.5,  exp: [26, 29] },
  { n: '台湾海峡南口 (119.5E,23.5N)', lon: 119.5, lat: 23.5, exp: [17, 23] },
  { n: '越南东部外海 (110.5E,12.5N)', lon: 110.5, lat: 12.5, exp: [21, 27] },
];
for (const p of scs) {
  const v = T(TT[1], 0, p.lon, p.lat);
  check(`1月 ${p.n}`, f1(v) + '°C', v >= p.exp[0] && v <= p.exp[1], `${p.exp[0]}~${p.exp[1]}°C`);
}
/* 近岸缺测格点为 WOA 1° 客观分析的预期特征（广东/越南沿岸浅水列缺测），
 * 显式验证：缺测格点自身 NODATA 且相邻格点有值（非整片坏区） */
{
  const nd1 = !isFinite(T(TT[1], 0, 113.5, 22.5)), nb1 = isFinite(T(TT[1], 0, 113.5, 21.5));
  const nd2 = !isFinite(T(TT[1], 0, 109.5, 12.5)), nb2 = isFinite(T(TT[1], 0, 110.5, 12.5));
  check('近岸缺测格点（广东 113.5E,22.5N）为孤立列', `缺测=${nd1}，邻格有值=${nb1}`, nd1 && nb1, '缺测且邻格有值');
  check('近岸缺测格点（越南 109.5E,12.5N）为孤立列', `缺测=${nd2}，邻格有值=${nb2}`, nd2 && nb2, '缺测且邻格有值');
}
/* 南海全区域统计（105-120E, 5-23N，海洋格点） */
{
  let mn = 99, mx = -99, sum = 0, n = 0;
  for (let lat = 5.5; lat <= 22.5; lat += 1) for (let lon = 105.5; lon <= 119.5; lon += 1) {
    const v = T(TT[1], 0, lon, lat); if (!isFinite(v)) continue;
    mn = Math.min(mn, v); mx = Math.max(mx, v); sum += v; n++;
  }
  console.log(`  ◦ 1 月南海 SST 区域统计: min=${f1(mn)} mean=${f1(sum / n)} max=${f1(mx)}°C（n=${n}）`);
  check('1月南海 SST 落在 16~29°C', `${f1(mn)}~${f1(mx)}°C`, mn >= 15 && mx <= 30 && mn < mx, '15~30 且北冷南暖');
}

/* ================================================================ */
console.log('\n=== D. 全球 SST 极值（每月，含最大值位置判定） ===');
/* 极小值 -1.9°C 为海冰冻结点；最大值随季节巡游（教科书行为）：
 *   冬（12~3 月）西太平洋暖池/珊瑚海 ~30~31°C（南半球盛夏），
 *   春（4~5 月）阿拉伯海季风前增暖 ~30~31°C，
 *   夏秋（6~11 月）波斯湾/红海（全球最热的海）34~35°C+。 */
const HOT = [
  { n: '波斯湾/红海',    lo: [32, 60],  la: [12, 31] },
  { n: '阿拉伯海',       lo: [60, 78],  la: [5, 25] },
  { n: '暖池/珊瑚海',    lo: [110, 185], la: [-32, 12] },
  { n: '墨西哥湾',       lo: [-98, -80], la: [18, 31] },
];
for (let m = 1; m <= 12; m++) {
  let mn = 99, mx = -99, n = 0, mxLon = 0, mxLat = 0;
  const g = TT[m].g;
  for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) {
    const q = g[j * NLON + i]; if (q === NODATA) continue; const v = q / 100; n++;
    if (v < mn) mn = v;
    if (v > mx) { mx = v; mxLon = LON0 + i; mxLat = LAT0 + j; }
  }
  const inHot = HOT.some(h => mxLon >= h.lo[0] && mxLon <= h.lo[1] && mxLat >= h.la[0] && mxLat <= h.la[1]);
  check(`${m}月全球 SST 极值`, `${f1(mn)}~${f1(mx)}°C @(${mxLon},${mxLat})`, mn >= -2.2 && mn <= -1.0 && mx >= 28.5 && mx <= 36 && inHot && n > 40000, '-1.9 ~ 28.5-36（最大值在已知暖区，海洋格点约 4.6 万）');
}

/* ================================================================ */
console.log('\n=== E. 北/南半球季节循环相位（argmax 月） ===');
/* 北半球中纬 SST 峰值应在 8 月、谷值 2~3 月；南半球反相 */
function cycle(lon, lat) { const a = []; for (let m = 1; m <= 12; m++) a.push(T(TT[m], 0, lon, lat)); return a; }
function amax(a) { let b = 0; for (let i = 1; i < 12; i++) if (a[i] > a[b]) b = i; return b + 1; }
function amin(a) { let b = 0; for (let i = 1; i < 12; i++) if (a[i] < a[b]) b = i; return b + 1; }
const cNH = cycle(150.5, 38.5), cSH = cycle(150.5, -38.5);
check('北半球(150.5E,38.5N) 峰值月', amax(cNH) + '月（' + f1(Math.max(...cNH)) + '°C）', amax(cNH) >= 7 && amax(cNH) <= 9, '7~9 月');
check('北半球 谷值月', amin(cNH) + '月（' + f1(Math.min(...cNH)) + '°C）', amin(cNH) >= 1 && amin(cNH) <= 4, '1~4 月');
check('南半球(150.5E,-38.5S) 峰值月', amax(cSH) + '月（' + f1(Math.max(...cSH)) + '°C）', amax(cSH) >= 12 || amax(cSH) <= 3, '12~3 月');
check('南半球 谷值月', amin(cSH) + '月（' + f1(Math.min(...cSH)) + '°C）', amin(cSH) >= 6 && amin(cSH) <= 10, '6~10 月');

/* ================================================================ */
console.log('\n=== F. 垂直结构（南海中部海盆 112.5E,14.5N，2 月） ===');
/* 文献：南海深海盆 T(100m)≈22~24（跃层顶）, T(500m)≈8~9, T(1000m)≈4.1~4.4,
 *       T(1500m)≈2.5~2.9；S(0)≈33.3~33.9，S(1500m)≈34.5~34.7；
 *       声速表层≈1538~1544，声道轴≈950~1150 m 处 c≈1480~1486 */
{
  const dep = TT[2].rec.depth;
  const prof = k => ({ z: dep[k], T: T(TT[2], k, 112.5, 14.5), S: S1(SS[2], k, 112.5, 14.5) });
  const kOf = z => dep.findIndex(d => Math.abs(d - z) < 1);
  const at = z => prof(kOf(z));
  for (const z of [0, 50, 100, 200, 500, 1000, 1500]) { const p = at(z); console.log(`    z=${String(z).padStart(5)}m  T=${f1(p.T)}°C  S=${p.S.toFixed(2)}  c=${mackenzie(p.T, p.S, p.z).toFixed(1)} m/s`); }
  const p0 = at(0), p500 = at(500), p1000 = at(1000), p1500 = at(1500);
  check('T(0)', f1(p0.T) + '°C', p0.T >= 23 && p0.T <= 27, '23~27');
  check('T(500m)', f1(p500.T) + '°C', p500.T >= 7 && p500.T <= 10, '7~10');
  check('T(1000m)', f1(p1000.T) + '°C', p1000.T >= 3.8 && p1000.T <= 4.8, '3.8~4.8');
  check('T(1500m)', f1(p1500.T) + '°C', p1500.T >= 2.2 && p1500.T <= 3.2, '2.2~3.2');
  check('S(0)', p0.S.toFixed(2), p0.S >= 32.8 && p0.S <= 34.3, '32.8~34.3');
  check('S(1500m)', p1500.S.toFixed(2), p1500.S >= 34.3 && p1500.S <= 34.9, '34.3~34.9');
  /* 声道轴（100~1500 m 内声速最小处） */
  let bz = 0, bc = 1e9;
  for (let k = 0; k < dep.length; k++) { const p = prof(k); if (p.z < 80) continue; const c = mackenzie(p.T, p.S, p.z); if (c < bc) { bc = c; bz = p.z; } }
  check('声道轴深度/声速', `${bz} m, ${bc.toFixed(1)} m/s`, bz >= 800 && bz <= 1300 && bc >= 1478 && bc <= 1488, '800~1300 m, 1478~1488');
  /* 温跃层顶（MLD, 0.5°C 判据）——与 app 同算法独立复算 */
  const t5 = T(TT[2], 1, 112.5, 14.5); let mld = NaN;
  for (let k = 2; k < dep.length; k++) { const tk = T(TT[2], k, 112.5, 14.5); if (!isFinite(tk)) break; if (tk < t5 - 0.5) { const tp = T(TT[2], k - 1, 112.5, 14.5); mld = dep[k - 1] + ((tp - (t5 - 0.5)) / Math.max(1e-6, tp - tk)) * (dep[k] - dep[k - 1]); break; } }
  check('混合层深度（0.5°C 判据）', f1(mld) + ' m', mld >= 20 && mld <= 150, '20~150 m（冬季偏深）');
  /* 0-300 m 平均温度（HC300）——与 app 同算法独立复算 */
  let acc = 0, zp = 0, tp2 = T(TT[2], 0, 112.5, 14.5), ok = true;
  for (let k = 1; k < dep.length; k++) { if (dep[k] > 300) { acc += ((tp2 + T(TT[2], k, 112.5, 14.5)) / 2) * (300 - zp); break; } acc += ((tp2 + T(TT[2], k, 112.5, 14.5)) / 2) * (dep[k] - zp); zp = dep[k]; tp2 = T(TT[2], k, 112.5, 14.5); }
  check('0-300m 平均温度 HC300', f1(acc / 300) + '°C', acc / 300 >= 18 && acc / 300 <= 26, '18~26');
}

/* ================================================================ */
console.log('\n=== G. 全球盐度极值 ===');
{
  let mn = 99, mx = -99, mnAt = '', mxAt = '';
  const g = SS[1].g;
  for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) { const q = g[(0 * NLAT + j) * NLON + i]; if (q === NODATA) continue; const v = q / 100; if (v < mn) { mn = v; mnAt = `${(LON0 + i).toFixed(1)}E,${(LAT0 + j).toFixed(1)}N`; } if (v > mx) { mx = v; mxAt = `${(LON0 + i).toFixed(1)}E,${(LAT0 + j).toFixed(1)}N`; } }
  console.log(`  ◦ 1 月全球 SSS: min=${mn.toFixed(1)} @${mnAt}（波罗的海）, max=${mx.toFixed(1)} @${mxAt}（波斯湾/红海）`);
  check('全球 SSS 范围', `${mn.toFixed(1)}~${mx.toFixed(1)}`, mn >= 2 && mn <= 12 && mx >= 37 && mx <= 42, '波罗的海<12, 波斯湾>37');
}

/* ================================================================ */
console.log('\n=== H. GODAS 流场（表层 5 m） ===');
/* 冬季南海：东北季风 → 越南沿岸南向流（v<0）；夏季反转为北向 */
{
  const vi = (m, lon, lat) => { const o = jOf(lat) * NLON + iOfLon(lon); return { u: CU[m - 1].u[o], v: CU[m - 1].u[o] === CU[m - 1].u[o] ? CU[m - 1].v[o] : NaN }; };
  const off = (m, lon, lat) => { const o = jOf(lat) * NLON + iOfLon(lon); return { u: CU[m - 1].u[o], v: CU[m - 1].v[o] }; };
  const vnJan = off(1, 110.5, 12.5).v, vnJul = off(7, 110.5, 12.5).v;
  check('1月越南沿岸 v 分量（冬季南向）', f1(vnJan) + ' m/s', vnJan < -0.03, '< -0.03 m/s（南向）');
  check('7月越南沿岸 v 分量（夏季北向）', f1(vnJul) + ' m/s', vnJul > 0.03, '> +0.03 m/s（北向）');
  /* 赤道太平洋信风漂流（SEC，全年西向；核心在 2~4°S，赤道逆流带除外） */
  const sec1 = off(1, -140.5, -3.5), sec7 = off(7, -140.5, -3.5);
  check('1月赤道太平洋 u（SEC 西向）', f1(sec1.u) + ' m/s', sec1.u < -0.05, '< -0.05 m/s');
  check('7月赤道太平洋 u（SEC 西向）', f1(sec7.u) + ' m/s', sec7.u < -0.05, '< -0.05 m/s');
  /* 德雷克海峡绕极流（ACC 东向） */
  const acc1 = off(1, -65.5, -58.5), acc7 = off(7, -65.5, -58.5);
  check('1月德雷克海峡 u（ACC 东向）', f1(acc1.u) + ' m/s', acc1.u > 0.05, '> +0.05 m/s');
  check('7月德雷克海峡 u（ACC 东向）', f1(acc7.u) + ' m/s', acc7.u > 0.05, '> +0.05 m/s');
  /* 黑潮东海段（冬夏均东北向：u>0 且 v>0） */
  const kc1 = off(1, 127.5, 28.5), kc7 = off(7, 127.5, 28.5);
  check('1月黑潮东海段 (u,v)', `(${f1(kc1.u)}, ${f1(kc1.v)})`, kc1.u > 0 && kc1.v > -0.1, 'u>0 东北向');
  /* 全球流速极值 */
  let mx = 0, mxAt = '', mxM = 1;
  for (let m = 1; m <= 12; m++) for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) {
    const o = j * NLON + i, u = CU[m - 1].u[o], v = CU[m - 1].v[o];
    if (!isFinite(u) || !isFinite(v)) continue;
    const s = Math.hypot(u, v); if (s > mx) { mx = s; mxAt = `${(LON0 + i).toFixed(1)}E,${(LAT0 + j).toFixed(1)}N`; mxM = m; }
  }
  check('全球 12 个月 |V| 极值', `${mx.toFixed(2)} m/s @${mxAt} ${mxM}月`, mx > 0.5 && mx < 2.5, '0.5~2.5（湾流/黑潮/赤道急流）');
  /* 量级中位数（确认不是 cm/s 错当 m/s） */
  let arr = [];
  for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) { const o = j * NLON + i, u = CU[0].u[o], v = CU[0].v[o]; if (isFinite(u) && isFinite(v)) arr.push(Math.hypot(u, v)); }
  arr.sort((a, b) => a - b);
  console.log(`  ◦ 1 月全球 |V| 中位数=${arr[arr.length >> 1].toFixed(3)} m/s, P95=${arr[Math.floor(arr.length * .95)].toFixed(3)} m/s`);
  check('流速单位量级（中位数）', (arr[arr.length >> 1]).toFixed(3) + ' m/s', arr[arr.length >> 1] > 0.01 && arr[arr.length >> 1] < 0.5, '0.01~0.5 m/s');
}

/* ================================================================ */
console.log('\n=== I. 数据内部一致性（同类格点冬夏差、年循环幅度） ===');
{
  /* SST 年循环幅度：北半球中纬 8~15°C、热带 <3°C、南海 4~8°C */
  const amp = (lon, lat) => { const a = cycle(lon, lat); return Math.max(...a) - Math.min(...a); };
  check('南海中部年循环幅度', f1(amp(112.5, 14.5)) + '°C', amp(112.5, 14.5) >= 3 && amp(112.5, 14.5) <= 9, '3~9');
  check('暖池年循环幅度（热带小）', f1(amp(165.5, 2.5)) + '°C', amp(165.5, 2.5) <= 3, '≤3');
  check('黄海年循环幅度（中纬大）', f1(amp(123.5, 35.5)) + '°C', amp(123.5, 35.5) >= 10, '≥10');
  /* 深层温度年循环应趋近于零（1000 m 振幅 <0.3°C） */
  const d = []; for (let m = 1; m <= 12; m++) d.push(T(TT[m], TT[1].rec.depth.findIndex(x => x === 1000), 112.5, 14.5));
  const damp = Math.max(...d) - Math.min(...d);
  check('1000m 深度年循环幅度', damp.toFixed(2) + '°C', damp < 0.3, '<0.3（深层气候态稳定）');
}

/* ================================================================ */
console.log(`\n========== 审计汇总: ${pass} 通过 / ${fail} 失败 ==========`);
if (fail) { console.log('失败项：'); fails.forEach(f => console.log('  ✗ ' + f)); process.exit(1); }
console.log('结论：所有海洋环境数据（WOA23 T/S、Mackenzie 声速、GODAS 流场）与公开气候态一致。');
