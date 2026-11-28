#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tools/fetch-currents.py —— 抓取 NOAA PSL GODAS 月平均表层流 (5 m)，生成 data/ocean-currents.js

数据源：NOAA NCEP Global Ocean Data Assimilation System (GODAS)
        https://psl.noaa.gov/thredds/dodsC/Datasets/godas/  (OPeNDAP, 公开)
        变量 ucur / vcur（m/s），取 2020 年 12 个月、第 1 层（5 m）
        原网格 lon 1..360（1°）、lat -74..65（1/3°），本脚本最近邻重采样到
        WOA23 同款 1° 网格（lat -89.5..89.5, lon -179.5..179.5），域外置 NODATA。

输出：data/ocean-currents.js
      OAS.OceanCur = { meta, nlat, nlon, latMin, latMax, lonMin, lonMax,
                       months: [ {u:"<gz+b64 int16 mm/s>", v:"..."} × 12 ] }
"""
import base64, gzip, io, math, re, ssl, sys, urllib.request

BASE = 'https://psl.noaa.gov/thredds/dodsC/Datasets/godas'
YEAR = 2020
NODATA = 32767

TARGET_LAT0, TARGET_LON0 = -89.5, -179.5   # WOA23 同款网格
NLAT, NLON = 180, 360

def fetch(url, timeout=300):
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    req = urllib.request.Request(url, headers={'User-Agent': 'oas-fetch/1.0'})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
        return r.read().decode('utf-8', 'replace')

def parse_grid(text, var):
    """解析 DAP ascii 分块格式：
         ucur.ucur[t][l][j][i]        ← 块头（各维长度）
         [0][0][0], v1, v2, ...       ← 一行 = 一个 (t,l,j) 的整条经向剖面（索引为块内相对值）
       → {(t_rel, j_rel): [v...]}；缺测 -9.96921E36 记为 NaN。"""
    rows = {}
    in_block = False
    head = re.compile(r'^' + var + r'\.' + var + r'\[(\d+)\]\[(\d+)\]\[(\d+)\]\[(\d+)\]$')
    rowp = re.compile(r'^\[(\d+)\]\[(\d+)\]\[(\d+)\],(.*)$')   # 行索引 = [t][l][j]，行内容 = 整条经向向量
    for line in text.splitlines():
        line = line.strip()
        if head.match(line):
            in_block = True
            continue
        if not in_block:
            continue
        if not line:
            in_block = False
            continue
        m = rowp.match(line)
        if not m:
            in_block = False
            continue
        t, l, j, body = int(m.group(1)), int(m.group(2)), int(m.group(3)), m.group(4)
        vals = []
        for tok in body.split(','):
            tok = tok.strip()
            if not tok:
                continue
            try:
                v = float(tok)
            except ValueError:
                v = float('nan')
            if v < -1e30:          # DAP 缺测填充
                v = float('nan')
            vals.append(v)
        rows.setdefault((t, j), []).extend(vals)
    return rows

def main():
    # 时间[0..11] × level[0] × lat[0..417 step 3] × lon[0..359]
    dims = '[0:1:11][0:1:0][0:3:417][0:1:359]'
    grids = {}
    for var in ('ucur', 'vcur'):
        url = f'{BASE}/{var}.{YEAR}.nc.ascii?{var}{dims}'
        print('[fetch]', url, flush=True)
        txt = fetch(url)
        grids[var] = parse_grid(txt, var)
        print('  rows:', len(grids[var]), 'one row len:', len(next(iter(grids[var].values()))), flush=True)

    # GODAS 坐标：lat = -74 + j*1/3（j 为原始索引，stride 3 → j0=0,3,6...）；lon = 1..360
    src_lat = [(-74.0 + j / 3.0) for j in range(0, 418, 3)]
    src_lon = [float(i + 1) for i in range(360)]

    def nearest(vals, x):
        lo, hi = 0, len(vals) - 1
        if x <= vals[0]: return 0
        if x >= vals[-1]: return hi
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if vals[mid] <= x: lo = mid
            else: hi = mid
        return lo if abs(vals[lo] - x) <= abs(vals[hi] - x) else hi

    # 目标网格 → 源索引映射（域外 None）
    lat_idx, lon_idx = [], []
    for j in range(NLAT):
        lat = TARGET_LAT0 + j
        lat_idx.append(nearest(src_lat, lat) if src_lat[0] <= lat <= src_lat[-1] else None)
    for i in range(NLON):
        lon = TARGET_LON0 + i
        lon_idx.append(nearest(src_lon, lon if lon > 0 else lon + 360))

    months = []
    q = lambda v: NODATA if (v is None or math.isnan(v)) else int(max(-32000, min(32000, round(v * 1000))))
    for t in range(12):
        out = {}
        for var, key in (('ucur', 'u'), ('vcur', 'v')):
            rows = grids[var]
            buf = [NODATA] * (NLAT * NLON)
            for j in range(NLAT):
                sj = lat_idx[j]
                if sj is None:
                    continue
                row = rows.get((t, sj))
                if not row:
                    continue
                base = j * NLON
                for i in range(NLON):
                    v = row[lon_idx[i]]
                    buf[base + i] = q(None if (isinstance(v, float) and math.isnan(v)) else v)
            arr = bytearray()
            for v in buf:
                arr += int(v).to_bytes(2, 'little', signed=True)
            out[key] = base64.b64encode(gzip.compress(bytes(arr), 9)).decode('ascii')
        months.append(out)
        print('  month %d encoded: u %.0f KB / v %.0f KB' % (t + 1, len(out['u']) / 1024, len(out['v']) / 1024), flush=True)

    meta = {
        'title': '全球表层海流月度场（GODAS 2020）',
        'source': 'NOAA NCEP Global Ocean Data Assimilation System (GODAS) monthly mean, 5 m depth',
        'publisher': 'NOAA Physical Sciences Laboratory (PSL)',
        'portal': 'https://psl.noaa.gov/data/gridded/data.godas.html',
        'year': YEAR, 'level_m': 5.0, 'months': 12,
        'fields': {'u': 'zonal current (m/s, int16=×1000 mm/s)', 'v': 'meridional current (m/s, int16=×1000 mm/s)'},
        'nodata': NODATA,
        'domain': {'latMin': src_lat[0], 'latMax': src_lat[-1], 'note': 'GODAS 海洋模式域 -74~65°N，域外置缺测'},
        'provenance': 'OPeNDAP 原始月平均场，最近邻重采样到 WOA23 同款 1° 网格（lat -89.5~89.5, lon -179.5~179.5），未做空间平滑'
    }
    js = io.StringIO()
    js.write('/* 全球表层海流 1° 月度场（scripts/tools/fetch-currents.py 自动生成，勿手改）\n')
    js.write(' * 数据源：NOAA PSL GODAS 月平均（2020 年，5 m 层），OPeNDAP 直取后重采样到 WOA23 网格。*/\n')
    js.write('window.OAS=window.OAS||{};\n')
    js.write('OAS.OceanCur=' + repr_json(meta) + ';\n')
    js.write('OAS.OceanCur.nlat=%d;OAS.OceanCur.nlon=%d;OAS.OceanCur.latMin=%s;OAS.OceanCur.latMax=%s;'
             'OAS.OceanCur.lonMin=%s;OAS.OceanCur.lonMax=%s;\n'
             % (NLAT, NLON, TARGET_LAT0, TARGET_LAT0 + NLAT - 1, TARGET_LON0, TARGET_LON0 + NLON - 1))
    js.write('OAS.OceanCur.months=[')
    js.write(',\n'.join('{u:"%s",v:"%s"}' % (m['u'], m['v']) for m in months))
    js.write('];\n')
    out = js.getvalue()
    with io.open('data/ocean-currents.js', 'w', encoding='utf-8', newline='\n') as f:
        f.write(out)
    print('[OK] data/ocean-currents.js  %.2f MB' % (len(out.encode('utf-8')) / 1048576))

def repr_json(d):
    import json
    # JSON 与 JS 字面量兼容（纯 ASCII 键值 + 中文串原样）
    return json.dumps(d, ensure_ascii=False)

if __name__ == '__main__':
    main()
