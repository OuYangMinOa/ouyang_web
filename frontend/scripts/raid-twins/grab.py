"""把 `grab.mjs` 拿出來的東西整理成 Blender 讀的樣子：六面的天空 → 全景、四塊地板 → 一張，再加上四個玩家角色。

    python scripts/raid-twins/grab.py            全部
    python scripts/raid-twins/grab.py sky         只做一種（sky、floor、heroes）
"""
import importlib
import os
import pathlib
import pickle
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image

sys.dont_write_bytecode = True
HERE = pathlib.Path(__file__).resolve().parent
DATA = pathlib.Path(os.environ.get('RAID_TWINS_STAGE', HERE.parents[1] / 'node_modules/.cache/raid-twins'))
Image.MAX_IMAGE_PIXELS = None
SIDE = 1536
#: 六面各朝哪、上面是哪（和 grab.mjs 一樣的順序，遊戲座標）
FACES = [((1, 0, 0), (0, 1, 0)), ((-1, 0, 0), (0, 1, 0)), ((0, 1, 0), (0, 0, 1)), ((0, -1, 0), (0, 0, -1)), ((0, 0, 1), (0, 1, 0)), ((0, 0, -1), (0, 1, 0))]


def panorama(job):
    folder, phase = job
    w, h, n = 4096, 2048, SIDE
    a, e = np.meshgrid(-((np.arange(w) + 0.5) / w - 0.5) * 2 * np.pi, ((np.arange(h) + 0.5) / h - 0.5) * np.pi)
    # Blender 的方向（z 往上）→ 遊戲的（y 往上）
    d = np.stack([np.cos(e) * np.cos(a), np.sin(e), -np.cos(e) * np.sin(a)], -1).astype(np.float32)
    out, total = np.zeros((h, w, 3), np.float32), np.zeros((h, w, 1), np.float32)
    # 每一面拍 100 度，邊邊互相淡過去才沒有接縫
    wide = np.tan(np.radians(50))
    for f, (ahead, up) in enumerate(FACES):
        q = np.fromfile(folder / f'sky{phase}-{f}.f16', np.float16).reshape(n, n, 4)[..., :3].astype(np.float32)
        ahead, up = np.array(ahead, float), np.array(up, float)
        z = d @ ahead
        x, y = (d @ np.cross(ahead, up)) / np.maximum(z, 1e-6) / wide, (d @ up) / np.maximum(z, 1e-6) / wide
        k = np.clip((1 - np.maximum(np.abs(x), np.abs(y))) / (1 - 1 / wide), 0, 1)
        k = np.where(z > 0.4, k * k * (3 - 2 * k), 0)
        m = k > 0
        px, py = (np.clip((v[m] * 0.5 + 0.5) * n - 0.5, 0, n - 1.001) for v in (x, y))
        i, j = px.astype(int), py.astype(int)
        u, v = (px - i)[:, None], (py - j)[:, None]
        out[m] += ((q[j, i] * (1 - u) + q[j, i + 1] * u) * (1 - v) + (q[j + 1, i] * (1 - u) + q[j + 1, i + 1] * u) * v) * k[m][:, None]
        total[m] += k[m][:, None]
    np.save(folder / f'pano{phase}.npy', (out / np.maximum(total, 1e-6)).astype(np.float16))


def floor(folder):
    for kind in ('albedo', 'surf', 'mask'):
        tiles = [Image.open(folder / f'floor-{kind}-{t}.png').convert('RGB') for t in range(4)]
        s = tiles[0].width
        im = Image.new('RGB', (s * 2, s * 2))
        for t, tile in enumerate(tiles):
            im.paste(tile, (t % 2 * s, t // 2 * s))
        im.save(folder / f'floor-{kind}.png')


def heroes(folder):
    """`raid-heroes/` 做的四個角色，存成還沒擺姿勢的網格和骨架"""
    sys.path.insert(0, str(HERE.parent / 'raid-heroes'))
    from kit import tidy
    for name in ('pyro', 'cryo', 'storm', 'lumen'):
        h = importlib.import_module(name).make()
        tidy(h['rig'], [m for _, m in h['parts']])
        r = h['rig']
        parts = [(k, m.p, m.f, m.uv, m.w[:, :len(r.names)], m.n, m.look) for k, m in h['parts']]
        a = h['atlas'].fill()
        a.base.save(folder / f'{name}.png')
        a.mask.resize((1024, 1024)).save(folder / f'{name}-m.png')
        with open(folder / f'{name}.pkl', 'wb') as f:
            pickle.dump(dict(names=r.names, parents=r.parents, heads=np.array(r.heads), springs=[dict(bones=s['bones']) for s in r.springs], extra=h['extra'], parts=parts), f)


if __name__ == '__main__':
    only = sys.argv[1:]
    if not only or 'sky' in only:
        with Pool(3) as pool:
            pool.map(panorama, [(DATA, p) for p in (1, 2, 3)])
    if not only or 'floor' in only:
        floor(DATA)
    if not only or 'heroes' in only:
        heroes(DATA)
