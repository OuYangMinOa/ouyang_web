"""每張地圖都用得到的小東西：旗桿、旗子、推桿，和球面的凹痕。輸出到 `src/games/minigolf/`：

  props.bin   跟 world.bin 一樣的網格（`GLP1`，JSON 的 parts 是 名字 → 檔頭）
  ball.webp   球面的法線（經緯度展開，球自己的座標）
"""
import json
import struct

import numpy as np
from PIL import Image

import bake
import kit
import world
from kit import V, blocks, hexa, join, lathe, surface, tube, unit


def pole():
    """旗桿：紅白相間，原點在洞底"""
    g = []
    r, high, step = 0.024, 2.15, 0.27
    k = int(high / step)
    for i in range(k + 1):
        z0, z1 = -0.36 if i == 0 else i * step, min((i + 1) * step, high)
        if z1 - z0 > 0.01:
            g.append(lathe([(r, z0), (r, z1)], 10, 'clay', hexa('#f3f1ea') if i % 2 else hexa('#c2281f')))
    g.append(lathe([(0.0, high - 0.004), (0.034, high + 0.004), (0.046, high + 0.034), (0.034, high + 0.066), (0.0, high + 0.076)], 12, 'metal', hexa('#e2b65c') * 2.4))
    g.append(lathe([(r + 0.012, 0.0), (r + 0.014, 0.012), (r, 0.022)], 10, 'metal', 1.4))
    return join(g).on_vertices()


def cloth():
    """旗子：三角旗，掛在旗桿上；sway 是離旗桿多遠"""
    m, k = 15, 6
    u, v = np.meshgrid(np.linspace(0, 1, m), np.linspace(-1, 1, k), indexing='ij')
    long, high, top = 0.72, 0.40, 1.90
    half = high / 2 * (1 - 0.80 * u)
    p = np.stack([0.026 + u * long, 0 * u, top + v * half], -1)
    front = surface(p, 'cloth', np.stack([u * long, v * half], -1).reshape(-1, 2) * 2.2, hexa('#d3261c'))
    front.sway = u.reshape(-1).copy()
    edge = (np.abs(v) > 0.7).reshape(-1)
    front.tint[edge] *= 0.86
    if front.n[:, 1].mean() > 0:
        front.f, front.n = front.f[:, ::-1], -front.n
    back = front.copy()
    back.f, back.n = back.f[:, ::-1], -back.n
    ties = [tube(np.array([[0, 0, z - 0.012], [0, 0, z + 0.012]]), 0.031, 8, 'cloth', hexa('#e9e2d0'), caps=None) for z in (1.74, 1.90, 2.06)]
    return join([front, back, *ties]).on_vertices()


def putter():
    """推桿：原點在桿頭正上方跟握把一樣高的地方（甩桿的轉軸通過這裡），桿頭朝 +y 打，桿頭的面在 y = 0。

    桿身往左斜，球和瞄準的箭頭才不會被擋住"""
    grip, bottom = V(-0.46, 0.05, 0), V(-0.015, -0.03, -1.02)
    path = np.linspace(grip, bottom, 12)
    g = [tube(path[2:], np.linspace(0.0095, 0.0075, 10), 9, 'metal', hexa('#dfe4ea') * 2.2, caps=None),
         tube(path[:4], [0.0175, 0.018, 0.0165, 0.0135], 9, 'cloth', hexa('#2c2f36'), caps='cloth')]
    # 握把上的縫線
    for i in range(7):
        c = path[0] + (path[3] - path[0]) * (i + 0.6) / 8
        w = kit.unit(path[1] - path[0]) * 0.0025
        g.append(tube(np.array([c - w, c + w]), 0.0190 - i * 0.0005, 9, 'cloth', hexa('#c9a45c'), caps=None))
    # 桿頸和桿頭
    g.append(tube(np.array([bottom + V(0, 0, 0.09), bottom + V(0, 0, 0.0), bottom + V(-0.012, 0.0, -0.05)]), [0.010, 0.011, 0.011], 9, 'metal', hexa('#d8a955') * 2.4, caps=None))
    z0, z1 = -1.150, -1.062
    c = np.array([[(-0.115, 0.115)[i & 1], (-0.062, 0.0)[i >> 1 & 1], (z0, z1)[i >> 2 & 1]] for i in range(8)], float)
    g.append(blocks(c[None], 0.012, 'metal', hexa('#c9ced6') * 2.0))
    face = c.copy()
    face[:, 0] *= 0.72
    face[:, 1] = np.where(face[:, 1] < -0.01, -0.008, 0.006)
    face[:, 2] = np.where(face[:, 2] < -1.1, z0 + 0.012, z1 - 0.012)
    g.append(blocks(face[None], 0.003, 'metal', hexa('#d8a955') * 2.4))
    g.append(blocks(np.array([[(-0.006, 0.006)[i & 1], (-0.055, -0.008)[i >> 1 & 1], (z1 - 0.004, z1 + 0.003)[i >> 2 & 1]] for i in range(8)], float)[None], 0.002, 'clay', hexa('#ffffff')))
    return join(g).on_vertices()


def ball(w=1024, h=512, n=332):
    """高爾夫球面的凹痕：費氏螺旋排列"""
    i = np.arange(n) + 0.5
    lat, lon = np.arccos(1 - 2 * i / n), np.pi * (1 + 5**0.5) * i
    c = np.column_stack([np.sin(lat) * np.cos(lon), np.cos(lat), np.sin(lat) * np.sin(lon)])
    v, u = np.meshgrid((np.arange(h) + 0.5) / h * np.pi, (np.arange(w) + 0.5) / w * 2 * np.pi, indexing='ij')
    # 跟 three.js 的 SphereGeometry 一樣的展開方向
    p = np.stack([-np.cos(u) * np.sin(v), np.cos(v), np.sin(u) * np.sin(v)], -1)
    from scipy.spatial import cKDTree
    d, k = cKDTree(c).query(p.reshape(-1, 3))
    d, k = d.reshape(h, w), k.reshape(h, w)
    r = 0.079
    t = np.clip(d / r, 0, 1)
    # 碟形的凹痕：裡面平、邊緣陡
    slope = np.where(t < 1, np.sin(np.clip((t - 0.25) / 0.75, 0, 1) * np.pi) * 0.42, 0)
    out = p - c[k]
    out -= p * (out * p).sum(-1, keepdims=True)
    m = unit(p - unit(out) * slope[..., None])
    im = Image.fromarray((m * 127.5 + 127.5 + 0.5).clip(0, 255).astype(np.uint8))
    im.save(world.MAPS.parent / 'ball.webp', quality=92, method=6)


if __name__ == '__main__':
    blob, head = world.Blob(), dict(parts={})
    for name, part in (('pole', pole()), ('cloth', cloth()), ('putter', putter())):
        sky = bake.solo(part) if name != 'cloth' else np.ones(len(part.p))
        head['parts'][name] = world.write_mesh(blob, part, None, [(sky * 255, 8)])
    text = json.dumps(head, separators=(',', ':')).encode()
    data = b'GLP1' + struct.pack('<I', len(text)) + text + b''.join(blob.out)
    (world.MAPS.parent / 'props.bin').write_bytes(data)
    ball()
    print('props', len(data) // 1024, 'KB', {k: v['count'] for k, v in head['parts'].items()}, 'ball', (world.MAPS.parent / 'ball.webp').stat().st_size // 1024, 'KB')
