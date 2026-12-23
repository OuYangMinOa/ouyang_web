"""星穹討伐技能特效的素材：法陣、爆炸的逐格圖、煙團、立體的道具，寫成 src/games/raid/magic/*。

只在要改特效素材時手動跑（在 frontend/）：

    pip install bpy numpy pillow pycairo numba scipy    Blender 的 Python 版，要跟 Python 的版本對得上
    python scripts/raid-magic/build.py                  全部重做（爆炸要算十幾分鐘，算過的會留著）
    python scripts/raid-magic/build.py props circles    只做其中幾種

全部都是這裡的程式畫出來、算出來的，沒有用別人的素材。
爆炸的模擬結果留在 node_modules/.cache/raid-magic/，刪掉就會重算。
名字後面有 `-s` 的是手機用的，長寬各一半。
"""
import json
import os
import pathlib
import struct
import sys
import time
import zlib

import numpy as np
from PIL import Image

sys.dont_write_bytecode = True
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
ROOT = HERE.parent.parent
OUT = pathlib.Path(os.environ.get('RAID_MAGIC_OUT', ROOT / 'src/games/raid/magic'))
CACHE = pathlib.Path(os.environ.get('RAID_MAGIC_CACHE', ROOT / 'node_modules/.cache/raid-magic'))

#: 名字 → (模擬的參數, 一列幾格, 一格幾像素, 要留的範圍：左、上、右、下（0～1）)
SIMS = {
    'burst': (dict(n=224, seed=9), 6, 256, (0.12, 0.02, 0.92, 0.94)),
    'cloud': (dict(n=168, seed=3), 6, 256, (0.0, 0.0, 1.0, 1.0)),
    'puffs': (dict(n=128), 4, 192, (0.06, 0.06, 0.94, 0.94)),
}


def frames(name):
    file = CACHE / f'{name}.npy'
    if not file.exists():
        import smoke

        CACHE.mkdir(parents=True, exist_ok=True)
        t = time.time()
        shots = getattr(smoke, name)(**SIMS[name][0], say=lambda i, *_: print(f'  {name} 第 {i} 格 {time.time() - t:.0f} 秒', flush=True))
        np.save(file, np.stack(shots).astype(np.float16))
    return np.load(file).astype(np.float32)


def film(name):
    """一格一格排成一張大圖。光先乘上濃度再存：放大、縮小的時候邊緣才不會發黑"""
    _, cols, size, (x0, y0, x1, y1) = SIMS[name]
    a = frames(name)
    n, h, w, _ = a.shape
    a = a[:, int(y0 * h) : int(y1 * h), int(x0 * w) : int(x1 * w)]
    a = np.clip(a / [1.6, 1, 1, 1], 0, 1)
    a[..., 1:3] *= a[..., 3:]
    rows = -(-n // cols)
    out = np.zeros((rows * size, cols * size, 4), np.float32)
    for i, f in enumerate(a):
        r, c = divmod(i, cols)
        for k in range(4):
            q = Image.fromarray(f[..., k].astype(np.float32)).resize((size, size), Image.LANCZOS)
            out[r * size : (r + 1) * size, c * size : (c + 1) * size, k] = np.asarray(q)
    # 每一格最外圈留兩個空的像素，縮小時不會沾到隔壁那一格
    for k in (0, 1, -1, -2):
        out[np.arange(rows) * size + k] = 0
        out[:, np.arange(cols) * size + k] = 0
    im = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')
    file = OUT / f'{name}.webp'
    im.save(file, quality=84, method=6, alpha_quality=88, exact=True)
    if im.width > 1024:
        half(im).save(OUT / f'{name}-s.webp', quality=84, method=6, alpha_quality=88, exact=True)
    print(f'{name:8} {im.width}×{im.height} {file.stat().st_size // 1024} KB')


def half(im):
    """長寬各縮成一半；四個通道各存各的東西，分開算"""
    return Image.merge(im.mode, [c.reduce(2) for c in im.split()])


def circles():
    import circles as art

    im = art.sheet()
    file = OUT / 'circles.webp'
    im.save(file, quality=86, method=6)
    half(im).save(OUT / 'circles-s.webp', quality=88, method=6)
    print(f'{"circles":8} {im.width}×{im.height} {file.stat().st_size // 1024} KB')


def props():
    import props as shapes

    head, blob = [], b''
    for name, make in shapes.PROPS.items():
        info, data = shapes.bake(name, make())
        print(f'  {name:8} {info["tris"]:5} 個三角形 {info["verts"]:5} 個頂點 {len(data) // 1024:4} KB')
        head.append(info)
        blob += data
    h = json.dumps(dict(parts=head), separators=(',', ':')).encode()
    h += b' ' * (-len(h) % 4)
    data = struct.pack('<4sI', b'PROP', len(h)) + h + blob
    (OUT / 'props.bin').write_bytes(data)
    print(f'{"props":8} {len(data) // 1024} KB（壓縮後 {len(zlib.compress(data, 9)) // 1024} KB）')


JOBS = {'props': props, 'circles': circles, 'puffs': lambda: film('puffs'), 'burst': lambda: film('burst'), 'cloud': lambda: film('cloud')}

if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for job in sys.argv[1:] or JOBS:
        JOBS[job]()
