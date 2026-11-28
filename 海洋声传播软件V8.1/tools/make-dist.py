"""tools/make-dist.py —— V8.0 打包：完整版（含 data/ 地形分卷）+ 源码轻量包

资料库单文件上限 100 MB，因此完整版按 95 MB 切卷：OAS_V8.0_完整版.zip.001 / .002 …
  · 有 7-Zip：右键 001 → 提取（自动续卷）；
  · 只有系统自带解压：先合并 ——  Windows: copy /b *.001+*.002+... out.zip ；
    macOS/Linux: cat *.0?? > out.zip

用法：python tools/make-dist.py
"""
import os, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.dirname(ROOT), '_dist_v80')
PART = 95 * 1024 * 1024
SKIP_DIRS = {'.playwright-cli', '.tmp', '.git', 'node_modules', '_dist_v80'}
SKIP_FILES = {'smoke.html', 'smoke-out.html', 'smoke-err.txt',
              'check.html', 'probe.html', 'lazytest.html'}


def collect(with_data=True, shots='all'):
    out = []
    for r, ds, fs in os.walk(ROOT):
        ds[:] = sorted(d for d in ds if d not in SKIP_DIRS)
        rel_dir = os.path.relpath(r, ROOT).replace('\\', '/')
        if rel_dir == '.':
            rel_dir = ''
        if not with_data and rel_dir.split('/')[0] == 'data':
            continue
        for f in sorted(fs):
            if f in SKIP_FILES:
                continue
            rel = (rel_dir + '/' + f) if rel_dir else f
            if shots == 'v80' and rel.startswith('docs/screenshots/') and not f.startswith('V8.0_'):
                continue
            out.append((os.path.join(r, f), rel))
    return out


def zipit(target, items):
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for i, (abs_p, rel) in enumerate(items):
            z.write(abs_p, rel)
            if i % 40 == 0:
                sys.stdout.write('  %d/%d\r' % (i + 1, len(items)))
                sys.stdout.flush()
    return os.path.getsize(target)


def split(path, base):
    size = os.path.getsize(path)
    n = (size + PART - 1) // PART
    with open(path, 'rb') as f:
        for i in range(n):
            chunk = f.read(PART)
            with open('%s.%03d' % (base, i + 1), 'wb') as o:
                o.write(chunk)
            print('    -> %s.%03d  %.0f MB' % (os.path.basename(base), i + 1, len(chunk) / 1048576))
    os.remove(path)
    return n


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        os.remove(os.path.join(OUT, f))

    items = collect(True, 'all')
    raw = sum(os.path.getsize(a) for a, _ in items)
    print('完整版：%d 文件 / %.0f MB' % (len(items), raw / 1048576))
    big = os.path.join(OUT, 'OAS_V8.0_完整版.zip')
    sz = zipit(big, items)
    print('\n  压缩后 %.0f MB' % (sz / 1048576))
    split(big, big)

    items = collect(False, 'v80')
    raw = sum(os.path.getsize(a) for a, _ in items)
    small = os.path.join(OUT, 'OAS_V8.0_源码包.zip')
    sz = zipit(small, items)
    print('\n源码包：%d 文件 / 原始 %.1f MB → %.1f MB' % (len(items), raw / 1048576, sz / 1048576))
