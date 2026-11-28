# -*- coding: utf-8 -*-
"""
build-coastline.py —— 生成 V2.0 版 data/coastline.js
  coarse：沿用旧文件中的 Natural Earth 1:110m 环（世界视图级）
  fine  ：Natural Earth 1:10m ne_10m_land（缩放视图级，约 5 倍于旧 1:50m 的细节）
输入：../gebco2026_cache/ne_10m_land.geojson（工作区缓存）+ 旧 data/coastline.js 的 coarse 段
输出：data/coastline.js
"""
import io, json, re, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(os.path.dirname(ROOT), 'gebco2026_cache')
SRC = os.path.join(CACHE, 'ne_10m_land.geojson')
SRC2 = os.path.join(CACHE, 'ne_10m_minor_islands.geojson')
DST = os.path.join(ROOT, 'data', 'coastline.js')
OLD = os.path.join(ROOT, 'data', 'coastline.js')


def collinear_drop(pts, eps=1e-7):
    """去掉共线中间点（对显示无影响，缩 10~15% 体积）"""
    out = []
    n = len(pts) // 2
    for i in range(n):
        x0, y0 = pts[2 * (i - 1) % (2 * n)], pts[2 * (i - 1) % (2 * n) + 1]
        x1, y1 = pts[2 * i], pts[2 * i + 1]
        x2, y2 = pts[2 * (i + 1) % (2 * n)], pts[2 * (i + 1) % (2 * n) + 1]
        cross = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
        if abs(cross) > eps:
            out.append(x1); out.append(y1)
    return out


def main():
    # 1) 旧文件的 coarse 环原样保留
    old = io.open(OLD, encoding='utf-8').read()
    m = re.search(r'("coarse"\s*:\s*)(\[.*?\])\s*,\s*"fine"', old, re.S)
    assert m, '旧 coastline.js 中未找到 coarse 段'
    coarse_json = m.group(2)

    # 2) 解析 10m GeoJSON -> fine 环（land + minor islands）
    gj = json.load(io.open(SRC, encoding='utf-8'))
    if os.path.exists(SRC2):
        gj2 = json.load(io.open(SRC2, encoding='utf-8'))
        gj['features'] = (gj.get('features') or []) + (gj2.get('features') or [])
    rings = []
    npts = 0
    for feat in gj.get('features', []):
        g = feat.get('geometry') or {}
        if g.get('type') == 'Polygon':
            polys = [g.get('coordinates') or []]
        elif g.get('type') == 'MultiPolygon':
            polys = g.get('coordinates') or []
        else:
            continue
        for poly in polys:
            for ring in poly:
                if not ring or len(ring) < 4:
                    continue
                flat = []
                for p in ring:
                    x, y = p[0], p[1]
                    # 归一到 [-180,180]
                    if x > 180: x -= 360
                    flat.append(round(x, 5)); flat.append(round(y, 5))
                if len(flat) < 8:
                    continue
                flat = collinear_drop(flat)
                if len(flat) >= 8:
                    rings.append(flat); npts += len(flat) // 2

    print('10m 环数:', len(rings), ' 总点数:', npts)

    def dumps_rings(rs):
        parts = []
        for r in rs:
            parts.append('[' + ','.join(('%.5f' % v).rstrip('0').rstrip('.') if v != int(v) else str(int(v)) for v in r) + ']')
        return '[' + ','.join(parts) + ']'

    js = ('/* Natural Earth 海岸线/陆地轮廓（公开数据，离线内置）\n'
          ' * coarse = 1:110m（世界视图） · fine = 1:10m ne_10m_land（缩放视图，V2.0 升级）\n'
          ' * 由 tools/build-coastline.py 生成，勿手改。\n'
          ' */\n'
          'window.OAS=window.OAS||{};\n'
          'OAS.Coastline={"source":"Natural Earth 1:110m + 1:10m Land, public domain (naturalearthdata.com), '
          'via nvkelso/natural-earth-vector","crs":"WGS84 lon/lat degrees",'
          '"format":"flat ring arrays [lon,lat,lon,lat,...]","coarse":' + coarse_json + ',' +
          '"fine":' + dumps_rings(rings) + '};\n')
    io.open(DST, 'w', encoding='utf-8', newline='\n').write(js)
    print('written:', DST, '%.1f MB' % (os.path.getsize(DST) / 1048576.0))


if __name__ == '__main__':
    main()
