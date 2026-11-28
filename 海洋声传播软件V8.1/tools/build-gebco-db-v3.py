# -*- coding: utf-8 -*-
"""
build-gebco-db-v3.py —— V3.0 离线水深数据库全量升级构建（从 GEBCO_2026 netCDF 全网格抽点）
输入：../gebco2026_cache/GEBCO_2026.nc（已从官方 zip 解压，全球 15″ 全分辨率）
输出（均在 data/ 下）：
  gebco-fine.js           启动元数据：136 命名海域清单 + index + verify（无网格数据，小文件）
  gebco-fine-bNN.js       T1 精细分卷（136 域全部 15″ 原始精度，按域分卷，懒加载）
  gebco-apac-bNN.js       T2 亚太全覆盖层（60E–180E / 55S–65°N，30″，12 纬度分卷，懒加载）
  gebco-global-bNN.js     T3 全球全覆盖层（1′，24 纬度分卷，懒加载；替代 V2 的 6′ 基线）
每个入库值 = GEBCO 15″ 原始测点最近邻抽点（未插值、未编造）。
用法：python tools/build-gebco-db-v3.py [--tier fine|apac|global|all] [--z 0..9]
"""
import os, sys, json, zlib, base64, hashlib
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(os.path.dirname(ROOT), 'gebco2026_cache')
NC = os.environ.get('GEBCO_NC', os.path.join(CACHE, 'GEBCO_2026.nc'))
ZIP = os.path.join(CACHE, 'GEBCO_2026.zip')

APAC_LON0, APAC_LON1 = 60.0, 180.0
APAC_LAT0, APAC_LAT1 = -55.0, 65.0
APAC_RES = 30          # 30″（V2 为 1′，V3 提升一倍线性分辨率）
APAC_BAND = 10         # 每分卷 10° 纬度带
GLOBAL_RES = 60        # 1′（V2 基线为 6′，V3 提升六倍线性分辨率）
GLOBAL_BAND = 7.5      # 24 个纬度分卷
RAW_CELL = 15          # 原始网格 15″
FINE_RES = 15          # 精细层直接用原始 15″ 测点
FINE_VOL_MB = 14       # 精细层每卷目标压缩体积（MB）

tier = 'all'
if '--tier' in sys.argv: tier = sys.argv[sys.argv.index('--tier') + 1]
ZLVL = 6
if '--z' in sys.argv: ZLVL = int(sys.argv[sys.argv.index('--z') + 1])


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        while True:
            b = f.read(1 << 22)
            if not b: break
            h.update(b)
    return h.hexdigest()


class Grid:
    """GEBCO netCDF 的高效索引读取（纬度统一为升序：第 0 行 = 最南）"""
    def __init__(self, ds):
        import netCDF4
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
        """边界最近邻对齐 + 等步长（res_arcsec）读取，返回 (int16[ny,nx] 升纬, lons, lats)。"""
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


def pack_region(rec, data, zlvl):
    """data: int16 (ny, nx)，第 0 行 = 最南"""
    data = clamp_i16(data)
    e = data.astype('i4')
    rec['stats'] = {
        'minDepth': float(-e.max()), 'maxDepth': float(-e.min()),
        'valid': int((e != -32768).sum()), 'land': int((e > 0).sum())
    }
    gz = zlib.compress(data.tobytes(), zlvl)
    rec['gzB64'] = base64.b64encode(gz).decode('ascii')
    rec['bytesGz'] = len(gz)
    return rec


def js_open():
    return ('window.OAS=window.OAS||{};\n'
            'OAS.GebcoDB=window.OAS.GebcoDB||{};\n'
            'OAS.GebcoDB.layers=OAS.GebcoDB.layers||{};\n')


def write_js(path, body, header):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(header + '\n' + js_open() + body + '\n')
    print('写出 %-40s %8.2f MB' % (os.path.basename(path), os.path.getsize(path) / 1048576.0))


def dumps(o, **kw):
    kw.setdefault('ensure_ascii', False)
    return json.dumps(o, separators=(',', ':'), **kw)


def build_fine(g, cat, verify_pts):
    """T1：136 命名海域全部 15″ 原始精度，单文件启动全载（40 MB 量级）。
    所有命名海域（含标准算例海域）即时可用，无需任何懒加载协调。"""
    regs = {}
    for r in cat['regions']:
        lo0, la0, lo1, la1 = r['bbox']
        data, lons, lats = g.read_block(lo0, lo1, la0, la1, FINE_RES)
        rec = {
            'id': r['id'], 'name': r['name'], 'group': r['group'], 'note': r['note'],
            'lonMin': float(lons[0]), 'lonMax': float(lons[-1]),
            'latMin': float(lats[0]), 'latMax': float(lats[-1]),
            'nx': int(len(lons)), 'ny': int(len(lats)), 'res': FINE_RES, 'list': True
        }
        pack_region(rec, data, ZLVL)
        regs[r['id']] = rec
        del data
    fine_body = 'OAS.GebcoDB.layers.fine=%s;\n' % dumps({'regions': regs})
    print('fine 层：%d 域 15″ 原始精度，单文件' % len(regs))
    return fine_body, [], regs


def build_apac(g):
    files, total = [], 0
    nB = int(np.ceil((APAC_LAT1 - APAC_LAT0) / APAC_BAND))
    for b in range(nB):
        la0 = APAC_LAT0 + b * APAC_BAND
        la1 = min(la0 + APAC_BAND, APAC_LAT1)
        data, lons, lats = g.read_block(APAC_LON0, APAC_LON1, la0, la1, APAC_RES)
        rec = {
            'id': 'apac_b%02d' % b, 'name': '亚太全覆盖 · 纬度带 %g°~%g°（30″）' % (la0, la1),
            'group': None, 'note': '离线全覆盖分卷（自动加载）',
            'lonMin': float(lons[0]), 'lonMax': float(lons[-1]),
            'latMin': float(lats[0]), 'latMax': float(lats[-1]),
            'nx': int(len(lons)), 'ny': int(len(lats)), 'res': APAC_RES, 'list': False
        }
        pack_region(rec, data, ZLVL)
        key = 'apac_b%02d' % b
        fn = 'data/gebco-apac-b%02d.js' % b
        body = 'OAS.GebcoDB.layers.%s=%s;\n' % (key, dumps({'regions': {key: rec}}))
        write_js(os.path.join(ROOT, fn), body, '/* GEBCO 2026 亚太全覆盖分卷（自动生成，勿手改） */')
        files.append({'key': key, 'file': fn, 'bbox': [rec['lonMin'], rec['latMin'], rec['lonMax'], rec['latMax']]})
        total += rec['bytesGz']
        del data
    print('apac 层：分卷 %d 个（30″），压缩共 %.1f MB' % (len(files), total / 1048576.0))
    return files


def build_global(g):
    files, total = [], 0
    nB = int(np.ceil(180.0 / GLOBAL_BAND))
    for b in range(nB):
        la0 = -90.0 + b * GLOBAL_BAND
        la1 = min(la0 + GLOBAL_BAND, 90.0)
        data, lons, lats = g.read_block(-180, 180, la0, la1, GLOBAL_RES)
        rec = {
            'id': 'global_b%02d' % b, 'name': '全球全覆盖 · 纬度带 %g°~%g°（1′）' % (la0, la1),
            'group': None, 'note': '全球离线分卷（自动加载）',
            'lonMin': float(lons[0]), 'lonMax': float(lons[-1]),
            'latMin': float(lats[0]), 'latMax': float(lats[-1]),
            'nx': int(len(lons)), 'ny': int(len(lats)), 'res': GLOBAL_RES, 'list': False
        }
        pack_region(rec, data, ZLVL)
        key = 'global_b%02d' % b
        fn = 'data/gebco-global-b%02d.js' % b
        body = 'OAS.GebcoDB.layers.%s=%s;\n' % (key, dumps({'regions': {key: rec}}))
        write_js(os.path.join(ROOT, fn), body, '/* GEBCO 2026 全球全覆盖分卷（自动生成，勿手改） */')
        files.append({'key': key, 'file': fn, 'bbox': [rec['lonMin'], rec['latMin'], rec['lonMax'], rec['latMax']]})
        total += rec['bytesGz']
        del data
        print('  global 卷 %d/%d 累计 %.1f MB' % (b + 1, nB, total / 1048576.0))
    print('global 层：分卷 %d 个（1′），压缩共 %.1f MB' % (len(files), total / 1048576.0))
    return files


def main():
    np.random.seed(20261106)
    cat = json.load(open(os.path.join(ROOT, 'tools', 'gebco-regions.json'), encoding='utf-8'))
    import netCDF4
    ds = netCDF4.Dataset(NC)
    g = Grid(ds)

    verify_pts = []
    fine_body = fine_files = meta_regs = None
    apac_files = global_files = None

    if tier in ('fine', 'all'):
        fine_body, fine_files, meta_regs = build_fine(g, cat, verify_pts)
    if tier in ('apac', 'all'):
        apac_files = build_apac(g)
    if tier in ('global', 'all'):
        global_files = build_global(g)

    assert fine_body is not None and apac_files and global_files, '必须先构建全部三层（index 需要完整分卷清单）'

    # apac / global 抽验点
    for b in (2, 7):
        la0 = APAC_LAT0 + b * APAC_BAND; la1 = la0 + APAC_BAND
        data, lons, lats = g.read_block(APAC_LON0, APAC_LON1, la0, la1, APAC_RES)
        for _ in range(40):
            jj = np.random.randint(0, len(lats)); ii = np.random.randint(0, len(lons))
            verify_pts.append(['apac', 'apac_b%02d' % b, round(float(lons[ii]), 6), round(float(lats[jj]), 6), int(data[jj, ii])])
        del data
    for b in (4, 15):
        la0 = -90.0 + b * GLOBAL_BAND; la1 = la0 + GLOBAL_BAND
        data, lons, lats = g.read_block(-180, 180, la0, la1, GLOBAL_RES)
        for _ in range(40):
            jj = np.random.randint(0, len(lats)); ii = np.random.randint(0, len(lons))
            verify_pts.append(['global', 'global_b%02d' % b, round(float(lons[ii]), 6), round(float(lats[jj]), 6), int(data[jj, ii])])
        del data
    # fine 抽验点（重读 3 个域验证）
    for ri in (0, 20, 40, 60, 80, 100, 120, 135):
        r = cat['regions'][ri]; rid = r['id']
        data, lons, lats = g.read_block(r['bbox'][0], r['bbox'][2], r['bbox'][1], r['bbox'][3], FINE_RES)
        for _ in range(10):
            jj = np.random.randint(0, len(lats)); ii = np.random.randint(0, len(lons))
            verify_pts.append(['fine', rid, round(float(lons[ii]), 6), round(float(lats[jj]), 6), int(data[jj, ii])])

    meta = {
        'title': 'GEBCO 2026 离线水深数据库（V3.0 全量升级）',
        'source': 'GEBCO_2026 Global Bathymetry, 15 arc-second grid, Bathymetry layer (full global grid)',
        'publisher': 'GEBCO / IHO-IOC, British Oceanographic Data Centre (BODC)',
        'portal': 'https://download.gebco.net/',
        'rawFile': 'GEBCO_2026.zip（netCDF 全网格 4.25 GB，CEDA dap 直链下载）',
        'rawSHA256': sha256_of(ZIP) if os.path.exists(ZIP) else '(zip 不在缓存)',
        'license': 'public domain，条款见 data/gebco/GEBCO_Grid_terms_of_use.pdf',
        'tiers': ('fine（%d 命名海域 15″ 原始精度，单文件启动加载）+ '
                  'apac（亚太 30″ 全覆盖，%d 分卷懒加载）+ global（全球 1′ 全覆盖，%d 分卷懒加载）')
                 % (len(meta_regs), len(apac_files), len(global_files)),
        'provenance': '每个入库值均为 GEBCO 15″ 原始测点最近邻抽点，未插值、未编造；fine 层直接使用 15″ 原始网格全采样'
    }
    index = {
        'fine': {'res': FINE_RES, 'files': []},
        'apac': {'bbox': [APAC_LON0, APAC_LAT0, APAC_LON1, APAC_LAT1], 'res': APAC_RES, 'files': apac_files},
        'global': {'bbox': [-180, -90, 180, 90], 'res': GLOBAL_RES, 'files': global_files}
    }
    header = ('/* GEBCO 2026 离线水深数据库 · 启动元数据与索引（自动生成，勿手改）\n'
              ' * 生成工具：tools/build-gebco-db-v3.py；海域目录：tools/gebco-regions.json\n'
              ' * 原始数据：GEBCO_2026 netCDF 全网格（工作区 gebco2026_cache/，SHA256 见 meta）\n'
              ' * fine 层（136 海域 15″ 原始精度）启动全载；apac（30″）/global（1′）分卷按需懒加载。\n'
              ' */')
    body = ('OAS.GebcoDB.meta=' + dumps(meta) + ';\n' +
            fine_body +
            'OAS.GebcoDB.index=' + dumps(index) + ';\n' +
            'OAS.GebcoDB.verify=' + dumps(
                {'points': [[t, k, lo, la, v] for t, k, lo, la, v in verify_pts]}) + ';\n')
    write_js(os.path.join(ROOT, 'data/gebco-fine.js'), body, header)
    ds.close()
    print('verify 抽验点:', len(verify_pts), '个')


if __name__ == '__main__':
    main()
