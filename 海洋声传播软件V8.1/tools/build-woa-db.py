# -*- coding: utf-8 -*-
"""
build-woa-db.py —— V3.0 水文数据库构建（NOAA WOA23 1° 月平均气候态 → 离线 JS 分卷）
输入：$WOA_DIR/t_an_MM.nc 与 s_an_MM.nc（12 个月 × 温度/盐度；THREDDS fileServer 完整
netCDF4 文件 ~55-62MB/个，含 t_an/s_an 客观分析场——NCSS 变量子集通道会被代理中途截断，
fileServer 支持 Range 断点续传，见 woa23_cache/dl-fix4.sh；只读 t_an/s_an 第 0 时间层。
源文件归档于 woa23_cache/src-netcdf/——因 netCDF4 打不开中文路径，构建前先复制到
纯 ASCII 临时目录（如 F:/gbtmp/woa23）再以 WOA_DIR 指向）
输出（data/ 下，共 24 个按月分卷，每卷 ~3-5 MB 懒加载）：
  woa23-t01.js .. woa23-t12.js   温度 t_an（57 标准深度层 × 180 纬 × 360 经，int16 = round(T×100)）
  woa23-s01.js .. woa23-s12.js   盐度 s_an（int16 = round(S×100)，×1000 会溢出 int16）
缺测格点统一编码 32767。声速不做预计算 —— 前端经 Mackenzie(1981) 由 T/S/D 现算，保证自洽。
数据源：World Ocean Atlas 2023 (NOAA NCEI), 1° grid, decav (1955-2022 平均), DOI 10.25921/va26-hv25。
用法：WOA_DIR="F:/gbtmp/woa23" python tools/build-woa-db.py（中文路径工作区必须用 ASCII 中转目录）
"""
import os, sys, json, zlib, base64
import numpy as np
import netCDF4

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# netCDF4/HDF5 在 Windows 打不开含非 ASCII 的路径：
# 缓存目录可用环境变量 WOA_DIR 指到纯 ASCII 路径（如 F:/gbtmp/woa23），默认 ../woa23_cache
CACHE = os.environ.get('WOA_DIR') or os.path.join(os.path.dirname(ROOT), 'woa23_cache')
NODATA = 32767


def load_field(kind, mm):
    """kind='t'|'s'，返回 (data[57,180,360] int16, depth[57], lats, lons)"""
    fn = os.path.join(CACHE, '%s_an_%s.nc' % (kind, mm))
    ds = netCDF4.Dataset(fn)
    var = ds.variables['%s_an' % kind]
    var.set_auto_mask(False)
    raw = np.asarray(var[0], dtype='f4')          # (depth, lat, lon)
    fill = getattr(var, '_FillValue', 9.96921e36)
    bad = ~np.isfinite(raw) | (np.abs(raw) > 1e30) | (raw == fill)
    # 盐度 ×1000 会溢出 int16（PSU>32.767 即越界）——统一 ×100（0.01 精度，海洋 S≤~41）
    scale = 100.0
    # 量化：先乘 scale 再取整（°C×100 / PSU×1000）；NaN 先置 0，随后按 bad 掩码覆写 NODATA
    safe = np.where(bad, 0.0, raw) * scale
    q = np.rint(np.clip(safe, -5.0 * scale if kind == 't' else 0, 45.0 * scale)).astype('i2')
    q[bad] = NODATA
    depth = np.asarray(ds.variables['depth'][:], dtype='f8')
    lats = np.asarray(ds.variables['lat'][:], dtype='f8')
    lons = np.asarray(ds.variables['lon'][:], dtype='f8')
    ds.close()
    return q, depth, lats, lons


def main():
    meta = {
        'title': 'WOA23 离线水文气候态数据库',
        'source': 'World Ocean Atlas 2023 (WOA23), objectively analyzed mean T/S, 1° grid, decav 1955-2022',
        'publisher': 'NOAA National Centers for Environmental Information (NCEI), Ocean Climate Laboratory',
        'doi': '10.25921/va26-hv25',
        'portal': 'https://www.ncei.noaa.gov/products/world-ocean-atlas',
        'fields': {'t': 'temperature t_an (°C, int16=×100)', 's': 'salinity s_an (PSU, int16=×100)'},
        'nodata': NODATA,
        'months': 12,
        'provenance': '每月每变量为 WOA23 客观分析气候态场的完整 1°×1°×57 层原值量化，未做任何空间平滑'
    }
    total = 0
    for mm in ['%02d' % m for m in range(1, 13)]:
        for kind, name in (('t', '温度'), ('s', '盐度')):
            q, depth, lats, lons = load_field(kind, mm)
            assert q.shape[0] == len(depth) and q.shape[1] == len(lats) and q.shape[2] == len(lons)
            gz = zlib.compress(q.tobytes(), 6)
            b64 = base64.b64encode(gz).decode('ascii')
            rec = {
                'kind': kind, 'month': int(mm),
                'nz': int(len(depth)), 'nlat': int(len(lats)), 'nlon': int(len(lons)),
                'depth': [round(float(z), 2) for z in depth],
                'latMin': float(lats[0]), 'latMax': float(lats[-1]),
                'lonMin': float(lons[0]), 'lonMax': float(lons[-1]),
                'gzB64': b64, 'bytesGz': len(gz)
            }
            body = ('window.OAS=window.OAS||{};\n'
                    'OAS.WoaDB=window.OAS.WoaDB||{};\n'
                    'OAS.WoaDB.layers=OAS.WoaDB.layers||{};\n'
                    'OAS.WoaDB.layers.%s%s=%s;\n') % (kind, mm, json.dumps(rec, ensure_ascii=False, separators=(',', ':')))
            fn = 'data/woa23-%s%s.js' % (kind, mm)
            with open(os.path.join(ROOT, fn), 'w', encoding='utf-8', newline='\n') as f:
                f.write('/* WOA23 %s %s 月 1° 气候态（自动生成，勿手改）*/\n' % (name, int(mm)))
                f.write(body)
            sz = os.path.getsize(os.path.join(ROOT, fn))
            total += sz
            valid = float((q != NODATA).sum()) / q.size
            print('%s  %6.2f MB  有效格点 %4.1f%%' % (fn, sz / 1048576.0, valid * 100))
    # 启动元数据（小文件：深度层表 + 月份清单 + 溯源）
    idx = {
        'meta': meta,
        'depth': [round(float(z), 2) for z in depth],
        'files': ['woa23-%s%02d' % (k, m) for m in range(1, 13) for k in ('t', 's')]
    }
    body = ('window.OAS=window.OAS||{};\nOAS.WoaDB=window.OAS.WoaDB||{};\n'
            'OAS.WoaDB.index=%s;\n') % json.dumps(idx, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(ROOT, 'data/woa23-index.js'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('/* WOA23 水文数据库索引（自动生成，勿手改）*/\n' + body)
    print('index 写出 · 24 分卷共 %.1f MB' % (total / 1048576.0))


if __name__ == '__main__':
    main()
