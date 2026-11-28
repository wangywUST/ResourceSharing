# -*- coding: utf-8 -*-
"""
build-gebco-db.py —— V2.0 离线水深数据库构建（从 GEBCO_2026 netCDF 全网格抽点）
输入：../gebco2026_cache/GEBCO_2026.zip（4.25 GB，CEDA 官方直链下载，全球 15″ 全分辨率）
输出（均在 data/ 下）：
  gebco-fine.js       T1 命名海域精细层（136 域 ~30″，启动加载，含 index 与 verify 溯源记录）
  gebco-apac-bNN.js   T2 亚太全覆盖层（60E–180E / 55S–65°N，1′，12 纬度分卷，懒加载）
  gebco-global.js     T3 全球基线层（6′，懒加载）
每个入库值 = GEBCO 15″ 原始测点最近邻抽点（未插值、未编造）。
用法：python tools/build-gebco-db.py [--tier fine|apac|global|all]
"""
import os, sys, json, zlib, base64, hashlib, zipfile, io
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(os.path.dirname(ROOT), 'gebco2026_cache')
ZIP = os.path.join(CACHE, 'GEBCO_2026.zip')
# netCDF4/HDF5 在 Windows 打不开含非 ASCII 字符的路径 —— 允许用环境变量指到纯 ASCII 路径
NC = os.environ.get('GEBCO_NC', os.path.join(CACHE, 'GEBCO_2026.nc'))

APAC_LON0, APAC_LON1 = 60.0, 180.0
APAC_LAT0, APAC_LAT1 = -55.0, 65.0
APAC_RES = 60          # 1′（角秒）
APAC_BAND = 10         # 每分卷 10° 纬度带
GLOBAL_RES = 360       # 6′（角秒）
RAW_CELL = 15          # 原始网格 15″

tier = 'all'
if '--tier' in sys.argv: tier = sys.argv[sys.argv.index('--tier') + 1]


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        while True:
            b = f.read(1 << 22)
            if not b: break
            h.update(b)
    return h.hexdigest()


def open_nc():
    import netCDF4
    if not os.path.exists(NC):
        assert os.path.exists(ZIP), 'GEBCO_2026.zip 不存在：' + ZIP
        print('解压 netCDF ...')
        with zipfile.ZipFile(ZIP) as z:
            names = [n for n in z.namelist() if n.endswith('.nc')]
            assert names, 'zip 内无 .nc 文件'
            z.extract(names[0], CACHE)
            got = os.path.join(CACHE, names[0])
            if os.path.abspath(got) != os.path.abspath(NC):
                os.replace(got, NC)
    ds = netCDF4.Dataset(NC)
    return ds


class Grid:
    """GEBCO netCDF 的高效索引读取（纬度统一为升序：第 0 行 = 最南）"""
    def __init__(self, ds):
        var = ds.variables['elevation']
        var.set_auto_mask(False)
        self.var = var
        self.lat = np.asarray(ds.variables['lat'][:], dtype='f8')
        self.lon = np.asarray(ds.variables['lon'][:], dtype='f8')
        self.flip = bool(self.lat[0] > self.lat[-1])
        if self.flip: self.lat = self.lat[::-1]
        assert self.lon[0] < self.lon[-1], '经度应升序'
        self.dlat = float(np.median(np.diff(self.lat)))
        self.dlon = float(np.median(np.diff(self.lon)))
        print('网格: elevation %s, lon %g..%g 步长 %g, lat %g..%g 步长 %g, 存储纬度%s'
              % (var.shape, self.lon[0], self.lon[-1], self.dlon,
                 self.lat[0], self.lat[-1], self.dlat, '降序(需翻转)' if self.flip else '升序'))

    def idx_lon(self, x):
        return int(np.clip(np.searchsorted(self.lon, x), 0, len(self.lon) - 1))

    def idx_lat(self, y):
        return int(np.clip(np.searchsorted(self.lat, y), 0, len(self.lat) - 1))

    def read_block(self, lon0, lon1, lat0, lat1, res_arcsec):
        """边界最近邻对齐 + 等步长（res_arcsec）读取，返回 (int16[ny,nx] 升纬, lons, lats)。
        端点对齐：起 index 回退到使 (i1-i0) 能被 step 整除，保证采样恰好在 i1/j1 收尾
        （否则边缘格会被截掉，留下未覆盖窄条）。"""
        step = max(1, int(round(res_arcsec / RAW_CELL)))
        i0 = self.idx_lon(lon0 - self.dlon); i1 = self.idx_lon(lon1 + self.dlon)
        j0 = self.idx_lat(lat0 - self.dlat); j1 = self.idx_lat(lat1 + self.dlat)
        i0s = i1 - ((i1 - i0) // step) * step
        j0s = j1 - ((j1 - j0) // step) * step
        ii = np.arange(i0s, i1 + 1, step)
        jj = np.arange(j0s, j1 + 1, step)
        sl_lon = slice(int(ii[0]), int(ii[-1]) + 1, step)
        if not self.flip:
            sl_lat = slice(int(jj[0]), int(jj[-1]) + 1, step)
            data = np.asarray(self.var[sl_lat, sl_lon], dtype='i2')
        else:
            n = len(self.lat)
            a, b = int(jj[0]), int(jj[-1])
            sl_lat = slice(n - 1 - b, n - a, step)
            data = np.asarray(self.var[sl_lat, sl_lon], dtype='i2')[::-1, :]
        return data, self.lon[ii], self.lat[jj]


def clamp_i16(v):
    return np.clip(v, -12000, 9000).astype('i2')


def pack_region(rec, data):
    """data: int16 (ny, nx)，第 0 行 = 最南"""
    data = clamp_i16(data)
    e = data.astype('i4')
    rec['stats'] = {
        'minDepth': float(-e.max()), 'maxDepth': float(-e.min()),
        'valid': int((e != -32768).sum()), 'land': int((e > 0).sum())
    }
    gz = zlib.compress(data.tobytes(), 9)
    rec['gzB64'] = base64.b64encode(gz).decode('ascii')
    rec['bytesGz'] = len(gz)
    return rec


def js_open():
    return ('window.OAS=window.OAS||{};\n'
            'OAS.GebcoDB=window.OAS.GebcoDB||{};\n'
            'OAS.GebcoDB.layers=OAS.GebcoDB.layers||{};\n')


def write_js(path, body, header):
    with io.open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(header + '\n' + js_open() + body + '\n')
    print('写出 %-40s %8.2f MB' % (os.path.basename(path), os.path.getsize(path) / 1048576.0))


def build_fine(g, cat, verify_pts):
    regs = {}
    for r in cat['regions']:
        lo0, la0, lo1, la1 = r['bbox']
        span = max(lo1 - lo0, la1 - la0)
        nT = max(121, min(481, int(round(span * 120)) + 1))   # ~30″ 目标间距
        data, lons, lats = g.read_block(lo0, lo1, la0, la1, RAW_CELL)
        # 精确对齐到目录 bbox 的最近网格单元，再按【整数步长均匀】抽点：
        # 保证存储网格在经纬方向严格等间距 —— 解码端按 lonMin/lonMax 均匀重建的
        # 坐标与真实测点坐标完全一致（节点零错位）。
        def snap_idx(arr, v, lo):
            i = int(np.clip(np.searchsorted(arr, v), 0, len(arr) - 1))
            cands = [max(0, i - 1), i, min(len(arr) - 1, i + 1)]
            return min(cands, key=lambda k: abs(arr[k] - v))
        i_lo, i_hi = snap_idx(lons, lo0, 0), snap_idx(lons, lo1, 1)
        j_lo, j_hi = snap_idx(lats, la0, 0), snap_idx(lats, la1, 1)
        cx, cy = i_hi - i_lo, j_hi - j_lo
        sx = max(1, cx // (nT - 1)); sy = max(1, cy // (nT - 1))
        ix = i_lo + np.arange(0, cx - (cx % sx) + 1, sx)
        iy = j_lo + np.arange(0, cy - (cy % sy) + 1, sy)
        sub = data[np.ix_(iy, ix)]
        rec = {
            'id': r['id'], 'name': r['name'], 'group': r['group'], 'note': r['note'],
            'lonMin': float(lons[ix[0]]), 'lonMax': float(lons[ix[-1]]),
            'latMin': float(lats[iy[0]]), 'latMax': float(lats[iy[-1]]),
            'nx': int(len(ix)), 'ny': int(len(iy)), 'res': 30, 'list': True
        }
        pack_region(rec, sub)
        regs[r['id']] = rec
        if (len(regs) % 3) == 1:
            jj = np.random.randint(0, rec['ny']); ii = np.random.randint(0, rec['nx'])
            verify_pts.append(['fine', r['id'], float(lons[ix[ii]]), float(lats[iy[jj]]), int(sub[jj, ii])])
    body = 'OAS.GebcoDB.layers.fine=' + json.dumps({'regions': regs}, ensure_ascii=False, separators=(',', ':')) + ';\n'
    return body, regs


def build_apac(g):
    files, total = [], 0
    nB = int(np.ceil((APAC_LAT1 - APAC_LAT0) / APAC_BAND))
    for b in range(nB):
        la0 = APAC_LAT0 + b * APAC_BAND
        la1 = min(la0 + APAC_BAND, APAC_LAT1)
        data, lons, lats = g.read_block(APAC_LON0, APAC_LON1, la0, la1, APAC_RES)
        rec = {
            'id': 'apac_b%02d' % b, 'name': '亚太全覆盖 · 纬度带 %g°~%g°（1′）' % (la0, la1),
            'group': None, 'note': '离线全覆盖分卷（自动加载）',
            'lonMin': float(lons[0]), 'lonMax': float(lons[-1]),
            'latMin': float(lats[0]), 'latMax': float(lats[-1]),
            'nx': int(len(lons)), 'ny': int(len(lats)), 'res': APAC_RES, 'list': False
        }
        pack_region(rec, data)
        key = 'apac_b%02d' % b
        fn = 'data/gebco-apac-b%02d.js' % b
        body = 'OAS.GebcoDB.layers.%s=%s;\n' % (key, json.dumps({'regions': {key: rec}}, ensure_ascii=False, separators=(',', ':')))
        write_js(os.path.join(ROOT, fn), body, '/* GEBCO 2026 亚太全覆盖分卷（自动生成，勿手改） */')
        files.append({'key': key, 'file': fn, 'bbox': [rec['lonMin'], rec['latMin'], rec['lonMax'], rec['latMax']]})
        total += rec['bytesGz']
    print('apac 层：分卷 %d 个，压缩共 %.1f MB' % (len(files), total / 1048576.0))
    return files


def build_global(g):
    data, lons, lats = g.read_block(-180, 180, -90, 90, GLOBAL_RES)
    rec = {
        'id': 'global_baseline', 'name': '全球基线（6′）',
        'group': None, 'note': '全球离线兜底层（自动加载）',
        'lonMin': float(lons[0]), 'lonMax': float(lons[-1]),
        'latMin': float(lats[0]), 'latMax': float(lats[-1]),
        'nx': int(len(lons)), 'ny': int(len(lats)), 'res': GLOBAL_RES, 'list': False
    }
    pack_region(rec, data)
    body = 'OAS.GebcoDB.layers.global=' + json.dumps({'regions': {'global_baseline': rec}}, ensure_ascii=False, separators=(',', ':')) + ';\n'
    write_js(os.path.join(ROOT, 'data/gebco-global.js'), body, '/* GEBCO 2026 全球基线层（自动生成，勿手改） */')
    return {'key': 'global', 'file': 'data/gebco-global.js', 'bbox': [rec['lonMin'], rec['latMin'], rec['lonMax'], rec['latMax']]}


def main():
    np.random.seed(20261105)
    cat = json.load(io.open(os.path.join(ROOT, 'tools', 'gebco-regions.json'), encoding='utf-8'))
    ds = open_nc()
    g = Grid(ds)

    verify_pts = []
    fine_body = fine_regs = None
    apac_files = global_file = None

    if tier in ('fine', 'all'):
        fine_body, fine_regs = build_fine(g, cat, verify_pts)
        print('fine 层：%d 域，压缩共 %.1f MB' % (len(fine_regs), sum(r['bytesGz'] for r in fine_regs.values()) / 1048576.0))
    if tier in ('apac', 'all'):
        apac_files = build_apac(g)
    if tier in ('global', 'all'):
        global_file = build_global(g)

    assert fine_body is not None and apac_files and global_file, '必须先构建全部三层（index 需要完整分卷清单）'

    # apac / global 抽验点
    for b in (2, 7):
        la0 = APAC_LAT0 + b * APAC_BAND; la1 = la0 + APAC_BAND
        data, lons, lats = g.read_block(APAC_LON0, APAC_LON1, la0, la1, APAC_RES)
        for _ in range(25):
            jj = np.random.randint(0, len(lats)); ii = np.random.randint(0, len(lons))
            verify_pts.append(['apac', 'apac_b%02d' % b, float(lons[ii]), float(lats[jj]), int(data[jj, ii])])
    data, lons, lats = g.read_block(-180, 180, -90, 90, GLOBAL_RES)
    for _ in range(50):
        jj = np.random.randint(0, len(lats)); ii = np.random.randint(0, len(lons))
        verify_pts.append(['global', 'global_baseline', float(lons[ii]), float(lats[jj]), int(data[jj, ii])])

    meta = {
        'title': 'GEBCO 2026 离线水深数据库',
        'source': 'GEBCO_2026 Global Bathymetry, 15 arc-second grid, Bathymetry layer (full global grid)',
        'publisher': 'GEBCO / IHO-IOC, British Oceanographic Data Centre (BODC)',
        'portal': 'https://download.gebco.net/',
        'rawFile': 'GEBCO_2026.zip（netCDF 全网格 4.25 GB，CEDA dap 直链下载）',
        'rawSHA256': sha256_of(ZIP) if os.path.exists(ZIP) else '(zip 不在缓存)',
        'license': 'public domain，条款见 data/gebco/GEBCO_Grid_terms_of_use.pdf',
        'tiers': 'fine（%d 命名海域 ~30″）+ apac（亚太 1′ 全覆盖，%d 分卷懒加载）+ global（全球 6′ 基线，懒加载）'
                 % (len(fine_regs), len(apac_files)),
        'provenance': '每个入库值均为 GEBCO 15″ 原始测点最近邻抽点，未插值、未编造'
    }
    index = {
        'apac': {'bbox': [APAC_LON0, APAC_LAT0, APAC_LON1, APAC_LAT1], 'res': APAC_RES, 'files': apac_files},
        'global': {'bbox': [-180, -90, 180, 90], 'res': GLOBAL_RES, 'files': [global_file]}
    }
    header = ('/* GEBCO 2026 离线水深数据库 · 精细层（自动生成，勿手改）\n'
              ' * 生成工具：tools/build-gebco-db.py；海域目录：tools/gebco-regions.json\n'
              ' * 原始数据：GEBCO_2026 netCDF 全网格（工作区 gebco2026_cache/，SHA256 见 meta）\n'
              ' * 每个值均为 GEBCO 15″ 原始测点的最近邻抽点，未插值、未编造。\n'
              ' */')
    body = ('OAS.GebcoDB.meta=' + json.dumps(meta, ensure_ascii=False, separators=(',', ':')) + ';\n' +
            fine_body +
            'OAS.GebcoDB.index=' + json.dumps(index, ensure_ascii=False, separators=(',', ':')) + ';\n' +
            'OAS.GebcoDB.verify=' + json.dumps(
                {'points': [[t, k, round(lo, 6), round(la, 6), v] for t, k, lo, la, v in verify_pts]},
                ensure_ascii=False, separators=(',', ':')) + ';\n')
    write_js(os.path.join(ROOT, 'data/gebco-fine.js'), body, header)
    ds.close()
    print('verify 抽验点:', len(verify_pts), '个')


if __name__ == '__main__':
    main()
