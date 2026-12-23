"""技能裡看得到形狀的東西：冰晶、冰槍、冰劍、隕石、聖槍、神槍、金剛杵、雷鼓、盾徽、光翼、蓮瓣、火龍。

座標跟遊戲一樣（y 往上、東西的尖端朝 +z）。每個頂點除了位置和法線還有：
- `s`：沿著東西的哪裡（0 在根部、1 在尖端），長出來、消失、流動都看它；龍的話是在路徑上的位置
- `look`：遮蔽（1 全亮）、哪一種零件（每個東西自己定）、多亮
- `edge`：離三條邊各多遠，只有真的是稜線的邊才算，遊戲裡用它畫出又細又利的亮邊
"""
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'raid-heroes'))

from kit import TAU, Mesh, grid, join, lerp, order, pack, quant, slab, smooth, spline, tube, turn, unit  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from scipy.spatial import SphericalVoronoi  # noqa: E402
from wardrobe import bead, lathe  # noqa: E402

UP = np.array([0.0, 1.0, 0.0])


# ───────────────────────── 工具 ─────────────────────────


def mark(m, part=0.0, glow=0.0, s=None):
    """這塊是哪一種零件、多亮（數字或每個頂點一個）、沿著東西的哪裡"""
    m.look[:, 0], m.look[:, 1], m.look[:, 2] = 1, part, glow
    if s is not None:
        m.uv[:, 0] = s
    return m


def flat(m, crease=20):
    """稜角分明：每個面自己的法線"""
    return m.normals(crease=crease)


def point(m):
    """把長在 +y 的東西轉成朝 +z"""
    return m.move([[1, 0, 0], [0, 0, -1], [0, 1, 0]])


def rise(m):
    """`point` 反過來：把朝 +z 的東西轉成長在 +y（之後才能用 `aim` 擺）"""
    return m.move([[1, 0, 0], [0, 0, 1], [0, -1, 0]])


def aim(m, at, way, roll=0.0, up=(0, 1, 0)):
    """把長在 +y 的東西擺到 `at`、朝 `way`"""
    d = unit(np.asarray(way, float))
    side = np.cross(d, up)
    if np.linalg.norm(side) < 1e-4:
        side = np.cross(d, [0, 0, 1])
    side = unit(side)
    b = np.stack([side, d, np.cross(side, d)], 1)
    return m.move(b @ turn([0, 1, 0], roll), at)


def quartz(r, h, sides=6, seed=0, foot=0.5, lean=0.12, rough=0.16):
    """一根天然的水晶柱：底部收窄，每一面的肩膀高低不同，尖端不在正中間。根部在原點、往 +y 長"""
    rnd = np.random.default_rng(seed)
    a = (np.arange(sides) + rnd.uniform(-0.22, 0.22, sides)) / sides * TAU
    rr = r * (1 + rnd.uniform(-rough, rough, sides))
    ring = lambda k, y: np.stack([np.sin(a) * rr * k, np.broadcast_to(y, (sides,)), np.cos(a) * rr * k], 1)
    shoulder = h * (0.66 + rnd.uniform(-0.17, 0.13, sides))
    rows = [ring(foot, 0.0), ring(1.0, h * 0.2), ring(0.86, shoulder)]
    top = np.array([[rnd.uniform(-lean, lean) * r, h, rnd.uniform(-lean, lean) * r]])
    p = np.concatenate([*rows, top])
    f = []
    for i in range(sides):
        j = (i + 1) % sides
        for k in range(2):
            o = k * sides
            f += [(o + i, o + j, o + sides + i), (o + j, o + sides + j, o + sides + i)]
        f.append((2 * sides + i, 2 * sides + j, 3 * sides))
    m = Mesh(p, np.array(f))
    m.uv[:, 0] = p[:, 1] / h
    m.look[:] = [1, 0, 0]
    return flat(m, 8)


def blade(outline, thick, ridge=1.0, waist=None):
    """兩面都有稜的刃：外形是 (x, y) 一點一點，厚度在中線最大、邊緣是零。`outline` 只畫右半邊，由下到上"""
    q = np.asarray(outline, float)
    n = len(q)
    k = np.zeros(n) if waist is None else np.asarray(waist, float)
    mid = np.column_stack([np.zeros(n), q[:, 1]])
    t = thick * np.minimum(1, q[:, 0] / max(q[:, 0].max() * 0.55, 1e-6)) ** 0.7 * ridge
    fronts = []
    for sx in (1, -1):
        for sz in (1, -1):
            rim = np.column_stack([q[:, 0] * sx, q[:, 1], np.zeros(n)])
            spine = np.column_stack([mid[:, 0] + k * sx, mid[:, 1], t * sz])
            m = grid(1, n - 1, lambda u, v: np.stack([spine, rim], 1), flip=sx * sz > 0)
            fronts.append(m)
    m = join(*fronts)
    m.uv[:, 0] = (m.p[:, 1] - q[:, 1].min()) / np.ptp(q[:, 1])
    m.look[:] = [1, 0, 0]
    return flat(m, 14)


def plume(length, width, bend=0.0, segs=6, thick=0.0, curl=0.0, tip=0.0):
    """一片羽毛／火舌／花瓣：根在原點、往 +y 長、正面朝 +z。`bend` 往側邊彎、`curl` 往正面翹"""
    v = np.linspace(0, 1, segs + 1)
    w = width * np.sin(np.pi * np.clip(v * 0.86 + 0.1, 0, 1)) ** 0.8 * (1 - smooth(0.72, 1.0, v) * (1 - tip))
    w[-1] = width * tip * 0.3
    x = bend * length * v**2
    y = length * v * (1 - 0.12 * abs(bend) * v)
    z = curl * length * v**2
    rows = np.stack([np.stack([x + k * w * 0.5, y, z + (thick if k == 0 else 0)], 1) for k in (-1, 0, 1)], 1)
    m = grid(2, segs, lambda a, b: rows, flip=True)
    # 根部收成一點的地方不要有重疊的面
    side = m.uv[:, 0].copy()
    m.uv[:, 0] = m.uv[:, 1]
    m.look[:] = [1, 0, 0]
    m.look[:, 2] = 1 - np.abs(side - 0.5) * 2
    return m.normals()


def occlude(m, far, rays=22, floor=0.3):
    """凹進去的地方暗一點"""
    tree = BVHTree.FromPolygons([Vector(p) for p in m.p], m.f.tolist())
    rnd = np.random.default_rng(2)
    d = unit(rnd.standard_normal((rays, 3)))
    seen = {}
    for i, (p, n) in enumerate(zip(m.p, m.n)):
        key = (tuple(np.round(p, 4)), tuple(np.round(n, 1)))
        if key not in seen:
            hit = total = 0
            o = Vector(p + n * far * 0.02)
            for q in d:
                c = q @ n
                if c < 0:
                    q, c = -q, -c
                total += c
                r = tree.ray_cast(o, Vector(q), far)
                if r[0] is not None:
                    hit += c * (1 - r[3] / far)
            seen[key] = 1 - min(1, hit / total * 1.5) * (1 - floor)
        m.look[i, 0] = seen[key]
    return m


# ───────────────────────── 冰 ─────────────────────────


def shard():
    """地上長出來的冰（同時上百根，所以很省）：一根主的、腳邊兩根小的。高 1、半徑大約 0.5"""
    a = quartz(0.36, 1.0, 6, 4, 0.62, 0.25)
    b = aim(quartz(0.2, 0.56, 5, 8, 0.7), (0.2, 0, 0.13), (0.42, 1, 0.24))
    c = aim(quartz(0.17, 0.4, 5, 5, 0.7), (-0.2, 0, -0.1), (-0.55, 1, -0.3))
    m = join(a, b, c)
    m.uv[:, 0] = np.clip(m.p[:, 1], 0, 1)
    return m


def double(r, front, back, sides=6, seed=0, squash=1.0):
    """兩頭尖的水晶，尖端在 +z 的 `front`、尾巴在 −`back`；最粗的地方在原點附近"""
    rnd = np.random.default_rng(seed)
    a = (np.arange(sides) + rnd.uniform(-0.2, 0.2, sides)) / sides * TAU
    j1, j2 = rnd.uniform(-0.1, 0.1, sides), rnd.uniform(-0.12, 0.12, sides)
    ring = lambda k, z: np.stack([np.sin(a) * r * k, np.cos(a) * r * k * squash, np.broadcast_to(z, (sides,))], 1)
    rows = [ring(0.34, -back * 0.7 + j2 * back), ring(0.86, -back * 0.18 + j1 * back), ring(1.0, front * (0.2 + j1)), ring(0.5, front * (0.66 + j2))]
    p = np.concatenate([[[0, 0, -back]], *rows, [[0, 0, front]]])
    f = []
    for i in range(sides):
        j = (i + 1) % sides
        f.append((0, 1 + j, 1 + i))
        for k in range(3):
            o = 1 + k * sides
            f += [(o + i, o + j, o + sides + i), (o + j, o + sides + j, o + sides + i)]
        o = 1 + 3 * sides
        f.append((o + i, o + j, len(p) - 1))
    m = Mesh(p, np.array(f))
    m.uv[:, 0] = (p[:, 2] + back) / (front + back)
    m.look[:] = [1, 0, 0]
    return flat(m, 8)


def lance():
    """飛行的小冰槍：細長的主晶，三片往後掠的翼，尾巴拖兩根碎晶。長 2，尖端 z = 1"""
    parts = [double(0.115, 1.0, 0.95, 6, 3)]
    for i in range(3):
        a = i / 3 * TAU
        out = np.array([math.sin(a), math.cos(a), 0])
        q = blade([(0.02, 0), (0.085, 0.1), (0.06, 0.4), (0.0, 0.78)], 0.026)
        b = np.stack([np.cross(unit(out * 0.42 + [0, 0, -1]), np.cross(out, [0, 0, 1])), unit(out * 0.42 + [0, 0, -1]), np.cross(out, [0, 0, 1])], 1)
        parts.append(q.move(b, out * 0.07 + [0, 0, 0.22]))
        parts.append(double(0.04, 0.3, 0.3, 5, 20 + i).move(offset=np.array([math.sin(a + 1), math.cos(a + 1), 0]) * 0.17 + [0, 0, -0.5 - 0.1 * i]))
    m = join(*parts)
    m.uv[:, 0] = (m.p[:, 2] + 1) / 2
    return m


def spray(count, z, r, length, wide, back, seed=0, start=0.0, ring=0.0, sides=5):
    """繞著長柄長出來的一圈水晶，往外往後張開"""
    out = []
    rnd = np.random.default_rng(seed)
    for i in range(count):
        a = start + (i + rnd.uniform(-0.12, 0.12)) / count * TAU
        d = np.array([math.sin(a), math.cos(a), 0])
        k = rnd.uniform(0.82, 1.18)
        out.append(aim(quartz(wide * k, length * k, sides, seed * 31 + i, 0.55), d * ring + [0, 0, z], d * r + np.array([0, 0, back]), 0, (0, 0, 1)))
    return out


def glacier():
    """貫星冰槍：四面開刃的長槍頭、兩層往後張的倒鉤、一圈冰花的護手，扭轉的長柄。尖端 z = 14，尾端 z = −20"""
    parts = []
    # 槍頭：兩片互相垂直的刃，一片大一片小
    big = [(0.24, 0), (0.95, 1.2), (1.3, 2.9), (0.92, 4.4), (0.78, 7.5), (0.42, 11.6), (0.0, 14.0)]
    parts.append(point(blade(big, 0.42)))
    small = [(0.2, 0.4), (0.6, 1.5), (0.8, 2.8), (0.52, 4.2), (0.36, 8.0), (0.0, 11.4)]
    parts.append(point(blade(small, 0.3)).move(turn([0, 0, 1], math.pi / 2)))
    # 倒鉤
    for i in range(4):
        a = i / 4 * TAU
        out = np.array([math.cos(a), math.sin(a), 0])
        for z0, k in ((2.6, 1.0), (0.2, 0.74)):
            hook = blade(np.array([(0.14, 0), (0.42, 0.6), (0.3, 2.2), (0.0, 4.4)]) * k, 0.2 * k)
            d = unit(out * 0.62 + [0, 0, -1])
            parts.append(hook.move(np.stack([np.cross(d, np.cross(out, [0, 0, 1])), d, np.cross(out, [0, 0, 1])], 1), out * 0.7 * k + [0, 0, z0]))
    # 長柄：六角，慢慢扭
    z = np.linspace(-15.5, 0.8, 24)
    shaft = tube(np.column_stack([z * 0, z * 0, z]), np.interp(z, [-15.5, -9, -8.6, 0.8], [0.14, 0.2, 0.26, 0.3]), 6, twist=TAU * 0.9)
    parts.append(flat(mark(shaft), 20))
    # 護手：兩層冰花
    parts += spray(6, 0.3, 1.0, 2.5, 0.3, 0.34, 3, 0, 0.1)
    parts += spray(6, -0.2, 1.0, 1.7, 0.24, -0.6, 4, math.pi / 6, 0.1)
    parts += spray(5, -7.6, 1.0, 1.25, 0.2, -0.9, 6, 0.4, 0.1)
    parts += spray(6, -14.6, 0.36, 3.4, 0.27, -1.0, 7, 0, 0.06)
    parts.append(double(0.34, 2.6, 5.0, 6, 9).move(offset=[0, 0, -15.0]))
    m = join(*parts)
    m.uv[:, 0] = (m.p[:, 2] + 20) / 34
    return m


def sword():
    """永冬的巨劍：寬厚的冰刃，兩側各兩道往後的缺口，中間一道透光的血槽；一對張開的大冰晶當護手，柄尾一顆大水晶。
    遠看靠的是輪廓，所以每一樣都做得粗、不放細碎的東西。劍尖 z = 7.2，柄尾 z = −3.8"""
    side = [(0.46, 0.0), (0.84, 0.6), (0.7, 1.3), (0.74, 2.2), (0.96, 2.7), (0.76, 3.25), (0.78, 4.3), (0.94, 4.8), (0.7, 5.5), (0.4, 6.4), (0.0, 7.2)]
    parts = [point(blade(side, 0.32, waist=[0.1, 0.16, 0.18, 0.18, 0.18, 0.17, 0.16, 0.14, 0.1, 0.05, 0.0]))]
    # 血槽裡的一條亮線
    core = blade([(0.06, 0.5), (0.11, 1.4), (0.09, 4.7), (0.0, 6.0)], 0.345)
    parts.append(mark(point(core), 0.5, 1.0, core.uv[:, 0]))
    for sx in (-1, 1):
        parts.append(aim(rise(double(0.32, 1.9, 0.45, 6, 21 + sx)), (sx * 0.2, 0, -0.02), (sx, 0, 0.42)))
        parts.append(aim(rise(double(0.2, 1.05, 0.3, 6, 25 + sx)), (sx * 0.16, 0, -0.34), (sx, 0, -0.36)))
        # 前後也有：從側面看才不是一片
        parts.append(aim(quartz(0.24, 0.7, 6, 6 + sx, 0.8), (0, sx * 0.1, -0.05), (0, sx, 0.3), 0, (0, 0, 1)))
    # 握把：六角、慢慢扭，兩頭各一圈箍
    z = np.linspace(-2.6, -0.2, 9)
    parts.append(flat(mark(tube(np.column_stack([z * 0, z * 0, z]), 0.16, 6, twist=TAU * 0.4)), 20))
    parts += [double(0.29, 0.2, 0.2, 6, 30 + i).move(offset=[0, 0, z0]) for i, z0 in enumerate((-0.55, -2.2))]
    parts.append(double(0.46, 0.6, 0.95, 6, 12).move(offset=[0, 0, -2.85]))
    # 護手中間的寶石
    for sy in (-1, 1):
        parts.append(mark(aim(quartz(0.26, 0.36, 6, 2, 1.0, 0), (0, sy * 0.2, 0.25), (0, sy, 0), 0, (0, 0, 1)), 0.5, 0.8))
    m = join(*parts)
    m.uv[:, 0] = (m.p[:, 2] + 3.8) / 11
    return m


# ───────────────────────── 隕石 ─────────────────────────


def meteor():
    """一塊一塊的岩殼浮在岩漿上：球面的沃羅諾伊格子，每一塊高低不同、邊緣削掉。半徑大約 1，往 +z 飛（前面比較尖）"""
    rnd = np.random.default_rng(11)
    pts = unit(rnd.standard_normal((74, 3)))
    for _ in range(3):
        v = SphericalVoronoi(pts)
        pts = unit(np.array([v.vertices[r].mean(0) for r in v.regions]) + rnd.normal(0, 0.035, pts.shape))
    v = SphericalVoronoi(pts)
    v.sort_vertices_of_regions()
    parts = []
    for c, reg in zip(pts, v.regions):
        q = v.vertices[reg]
        if np.dot(np.cross(q[1] - q[0], q[2] - q[1]), c) < 0:
            q = q[::-1]
        k = len(q)
        high = 1.0 + rnd.uniform(-0.05, 0.13)
        tilt = unit(c + rnd.normal(0, 0.16, 3))
        # 從裂縫底到頂面：底下的邊、削邊的下緣、頂面的邊、頂面中間
        rows = [(0.93, 0.82), (0.9, high - 0.07), (0.74, high)]
        p = [unit(c + (q - c) * a) * b for a, b in rows]
        p[2] = p[2] - ((p[2] - c * high) @ tilt)[:, None] * tilt * 0.6
        top = c * (high + rnd.uniform(0.0, 0.06))
        pp = np.concatenate([*p, [top]])
        f = []
        for i in range(k):
            j = (i + 1) % k
            for r in range(2):
                o = r * k
                f += [(o + i, o + j, o + k + i), (o + j, o + k + j, o + k + i)]
            f.append((2 * k + i, 2 * k + j, 3 * k))
        m = Mesh(pp, np.array(f))
        m.look[:] = [1, rnd.uniform(0.1, 0.4), 0]
        m.look[:, 2] = np.concatenate([np.full(k, 1.0), np.full(k, 0.42), np.full(k, 0.06), [0.0]])
        parts.append(flat(m, 6))
    core = bead((0, 0, 0), 0.86, 18)
    parts.append(mark(core.normals(), 1.0, 1.0))
    m = join(*parts)
    # 前面往前拉一點，像淚滴
    z = m.p[:, 2]
    m.p[:, :2] *= (1 - 0.13 * z)[:, None]
    m.p[:, 2] = z * np.where(z > 0, 1.12, 1.3)
    m.uv[:, 0] = np.clip(m.p[:, 2] / 2.4 + 0.5, 0, 1)
    return flat(m, 6)


# ───────────────────────── 光 ─────────────────────────


def feather(length, width, bend, segs=6, tip=0.0):
    """一片立體的羽毛：圓頭、微微往一邊彎，兩面都看得到，中間有羽軸"""
    v = np.array([0, 0.16, 0.42, 0.68, 0.86, 0.96, 1.0])
    w = width * np.array([0.34, 0.72, 1.0, 0.98, 0.72, 0.36, 0.02])
    x = bend * length * v**2
    y = length * v
    # 羽軸不在正中間：外側那一半窄一點
    rows = np.stack([np.stack([x + k * w, y - abs(k) * w * 0.35 * v, np.full(7, z)], 1) for k, z in ((-0.4, 0), (0, width * 0.12), (0.6, 0))], 1)
    m = grid(2, 6, lambda a, b: rows, flip=True, vs=v)
    side = m.uv[:, 0].copy()
    m.uv[:, 0] = m.uv[:, 1]
    m.look[:] = [1, 0, 0]
    m.look[:, 2] = 1 - np.abs(side - 0.5) * 2
    m.normals()
    if m.n[:, 2].mean() < 0:
        m.flip()
    back = m.copy()
    back.p[:, 2] *= -1
    back.n[:, 2] *= -1
    back.f = back.f[:, ::-1]
    return join(m, back)


def wing(count=(10, 9, 8), span=1.0):
    """一片展開的翅膀（右邊那片）：根部在原點，往 +x 和上面張開，正面朝 +z。三層羽毛，`part` 是第幾根（0～1，張開的先後）"""
    out = []
    # 翼骨：先往上再往外
    bone = spline([(0, 0, 0), (0.2, 0.42, 0.02), (0.56, 0.66, 0.0), (0.96, 0.62, -0.05), (1.16, 0.46, -0.07)], 40)
    layers = (
        (count[0], (0.1, 1.0), (0.72, 1.55), 0.25, (-2.95, -1.02), -0.02),
        (count[1], (0.05, 0.94), (0.5, 0.92), 0.22, (-3.0, -1.3), 0.035),
        (count[2], (0.02, 0.9), (0.27, 0.42), 0.18, (-3.05, -1.55), 0.085),
    )
    for n, (b0, b1), (l0, l1), w, (a0, a1), z in layers:
        for i in range(n):
            t = i / (n - 1)
            at = bone[int((b0 + (b1 - b0) * t) * 39)]
            a = lerp(a0, a1, t**0.85)
            l = lerp(l0, l1, smooth(0, 1, t)) * span
            m = feather(l, w * lerp(0.9, 1.1, t), 0.14 - 0.02 * t)
            m.look[:, 1] = t
            m.move(turn([0, 0, 1], a), at + [0, 0, z + 0.012 * (i % 2)])
            out.append(m)
    rod = tube(bone[::4], np.linspace(0.06, 0.025, 10), 6)
    out.append(mark(rod.normals(), 0.0, 1.0, 0.0))
    return join(*out)


def spear():
    """聖裁的神槍：長長的葉形槍頭中間鏤空一道光，根部一對張開的翅膀和一圈光環，纏著金線的長柄。
    槍尖 z = 7，尾端 z = −7"""
    parts = []
    head = [(0.12, 0.2), (0.34, 0.7), (0.5, 1.5), (0.36, 2.4), (0.44, 3.2), (0.36, 4.6), (0.16, 6.1), (0.0, 7.0)]
    parts.append(mark(point(blade(head, 0.13, waist=[0.02, 0.08, 0.13, 0.12, 0.12, 0.09, 0.03, 0])), 0.25, 0.25))
    core = point(blade([(0.03, 0.5), (0.085, 1.5), (0.07, 3.8), (0.0, 5.6)], 0.15))
    parts.append(mark(core, 1.0, 1.0))
    cross = [(0.05, 0.0), (0.16, 0.35), (0.1, 1.0), (0.0, 1.9)]
    parts.append(mark(point(blade(cross, 0.07)).move(turn([0, 0, 1], math.pi / 2), (0, 0, 0.3)), 0.25, 0.3))
    # 一對翅膀：往後掠，每邊兩層、一根比一根短
    for sx in (-1, 1):
        for layer, (n, l0, w, y, z0) in enumerate(((6, 2.7, 0.3, 0.0, 0.5), (4, 1.6, 0.26, 0.055, 0.42))):
            for i in range(n):
                t = i / (n - 1)
                a = lerp(0.42, 1.32, t)  # 從往外到往後
                l = l0 * lerp(1.0, 0.5, t)
                m = feather(l, w * lerp(1.25, 1.0, t), -0.12)
                d = np.array([sx * math.cos(a), 0, -math.sin(a) * 1.0 + 0.55 * (1 - t)])
                nrm = np.array([0, 1.0, 0])
                b = np.stack([np.cross(unit(d), nrm) * -sx, unit(d), nrm], 1)
                if np.linalg.det(b) < 0:
                    b[:, 0] *= -1
                m.move(b, (sx * 0.1, y * (1 if layer else 0) - 0.01 * i, z0 - 0.09 * i))
                m.look[:, 1] = 0.5
                parts.append(m)
    # 光環：外圈細、裡面一圈光芒
    a = np.linspace(0, TAU, 41)[:-1]
    ring = tube(np.column_stack([np.cos(a), np.sin(a), a * 0]) * 1.12, 0.036, 5, closed=True, up=(0, 0, 1))
    parts.append(mark(ring.normals(), 0.75, 0.6).move(offset=(0, 0, -0.5)))
    for i in range(12):
        t = i / 12 * TAU
        d = np.array([math.cos(t), math.sin(t), 0])
        q = blade(np.array([(0.055, 0), (0.0, 0.62 if i % 3 == 0 else 0.3)]), 0.03)
        parts.append(mark(aim(q, d * 1.13 + [0, 0, -0.5], d, 0, (0, 0, 1)), 0.75, 0.7))
    # 柄和節
    z = np.linspace(-6.2, 0.3, 3)
    parts.append(mark(tube(np.column_stack([z * 0, z * 0, z]), 0.075, 8).normals(), 0.0, 0.1))
    t = np.linspace(0, 1, 64)
    parts.append(mark(tube(np.column_stack([np.cos(t * TAU * 6) * 0.085, np.sin(t * TAU * 6) * 0.085, lerp(-5.4, -0.9, t)]), 0.022, 4).normals(), 0.75, 0.7))
    for z0, r in ((0.25, 0.2), (-0.7, 0.15), (-5.6, 0.15)):
        parts.append(mark(point(lathe([(0.07, 0.12), (r, 0.05), (r * 1.15, 0.0), (r, -0.05), (0.07, -0.12)], 10)).move(offset=(0, 0, z0)).normals(crease=30), 0.75, 0.5))
    parts.append(mark(double(0.13, 0.5, 0.9, 6, 3).move(offset=(0, 0, -6.1)), 0.75, 0.6))
    m = join(*parts)
    m.uv[:, 0] = (m.p[:, 2] + 7) / 14
    return m


def fluted(z, r, flutes=8, deep=0.16, twist=0.0):
    """有稜的長柄：一圈 `flutes` 道凹槽，沿著 z 慢慢扭"""
    n = flutes * 2
    a = np.arange(n + 1) / n * TAU
    k = np.where(np.arange(n + 1) % 2, 1 - deep, 1.0)
    rows = np.stack([np.stack([np.sin(a + twist * i / (len(z) - 1)) * k * r[i], np.cos(a + twist * i / (len(z) - 1)) * k * r[i], np.full(n + 1, z[i])], 1) for i in range(len(z))])
    return flat(grid(n, len(z) - 1, lambda u, v: rows, flip=True), 12)


def pike():
    """聖裁的神槍（一格就是一公尺）：闊葉形的槍頭中間鏤空一道光，頸子上一圈日輪和一對往後掠的翅膀；
    有稜的象牙白槍桿，兩條金帶和一條光繞著它轉，三道金箍，槍尾四片羽翼夾著一顆長水晶。
    插進巨像之後看得到的只有後半支，所以後半支也要粗、也要有東西看。槍尖 z = 14，槍尾 z = −20"""
    parts = []
    head = [(0.5, 0.0), (1.35, 1.3), (2.0, 3.2), (1.42, 5.0), (1.7, 6.6), (1.4, 9.0), (0.7, 12.0), (0.0, 14.0)]
    parts.append(mark(point(blade(head, 0.55, waist=[0.1, 0.35, 0.5, 0.48, 0.48, 0.36, 0.14, 0])), 0.25, 0.25))
    parts.append(mark(point(blade([(0.12, 0.8), (0.36, 3.0), (0.3, 7.6), (0.0, 11.4)], 0.64)), 1.0, 1.0))
    cross = [(0.2, 0.0), (0.7, 0.9), (0.46, 2.4), (0.0, 5.0)]
    parts.append(mark(point(blade(cross, 0.3)).move(turn([0, 0, 1], math.pi / 2), (0, 0, 0.4)), 0.25, 0.3))
    # 一對翅膀：往後掠，每邊兩層、一根比一根短
    for sx in (-1, 1):
        for layer, (n, l0, w, z0) in enumerate(((6, 7.4, 1.15, 0.6), (4, 4.6, 1.0, 0.4))):
            for i in range(n):
                t = i / (n - 1)
                a = lerp(0.36, 1.26, t)
                m = feather(l0 * lerp(1.0, 0.55, t), w * lerp(1.25, 1.0, t), -0.12)
                d = unit(np.array([sx * math.cos(a), 0, 0.5 * (1 - t) - math.sin(a)]))
                b = np.stack([np.cross(d, UP) * -sx, d, UP], 1)
                if np.linalg.det(b) < 0:
                    b[:, 0] *= -1
                m.move(b, (sx * 0.5, 0.22 * layer - 0.04 * i, z0 - 0.3 * i))
                m.look[:, 1] = 0.5
                parts.append(m)
    # 日輪：一圈細的、外面一圈長短不一的光芒
    a = np.linspace(0, TAU, 49)[:-1]
    parts.append(mark(tube(np.column_stack([np.cos(a), np.sin(a), a * 0]) * 3.5, 0.13, 5, closed=True, up=(0, 0, 1)).normals(), 0.75, 0.7).move(offset=(0, 0, -1.4)))
    for i in range(16):
        t = i / 16 * TAU
        d = np.array([math.cos(t), math.sin(t), 0])
        parts.append(mark(aim(blade([(0.2, 0), (0.0, (2.2, 0.9, 1.3, 0.9)[i % 4])], 0.1), d * 3.55 + [0, 0, -1.4], d, 0, (0, 0, 1)), 0.75, 0.7))
    # 槍桿
    z = np.array([-18.2, -16.6, -15.0, -13.0, -11.0, -9.4, -7.0, -5.0, -3.4, -2.0, 0.3])
    wide = lambda q: np.interp(q, [-18.2, -16.6, -13.0, -6.0, -2.0, 0.3], [0.5, 0.74, 1.0, 0.94, 0.62, 0.5])
    parts.append(mark(fluted(z, wide(z), 8, 0.17, -1.3), 0.0, 0.12))
    t = np.linspace(0, 1, 64)
    for k, (part, glow, thick) in enumerate(((0.75, 0.35, 0.2), (1.0, 1.0, 0.1), (0.75, 0.35, 0.2), (1.0, 1.0, 0.1))):
        q, b = lerp(-16.4, -2.4, t), t * TAU * 2.4 + k * TAU / 4
        ribbon = tube(np.column_stack([np.sin(b), np.cos(b), b * 0]) * (wide(q)[:, None] + 0.02) + np.column_stack([q * 0, q * 0, q]), thick, 5)
        parts.append(mark(ribbon.normals(), part, glow))
    # 金箍：後面兩道帶一圈往後斜的光芒，中間那道外面再浮一圈光環
    for z0, rays in ((-2.1, 0), (-9.4, 10), (-16.6, 8)):
        r = float(wide(z0))
        parts.append(mark(point(lathe([(r * 0.9, 0.55), (r + 0.22, 0.34), (r + 0.42, 0.0), (r + 0.22, -0.34), (r * 0.9, -0.55)], 16)).move(offset=(0, 0, z0)).normals(crease=30), 0.75, 0.4))
        for i in range(rays):
            b = (i + 0.5) / rays * TAU
            d = np.array([math.sin(b), math.cos(b), 0])
            parts.append(mark(aim(blade([(0.26, 0), (0.16, 0.8), (0.0, 1.9 if i % 2 else 1.3)], 0.12), d * (r + 0.3) + [0, 0, z0], d + [0, 0, -0.75], 0, (0, 0, 1)), 0.75, 0.6))
    a = np.linspace(0, TAU, 41)[:-1]
    parts.append(mark(tube(np.column_stack([np.cos(a), np.sin(a), a * 0]) * 2.9, 0.1, 5, closed=True, up=(0, 0, 1)).normals(), 1.0, 0.9).move(offset=(0, 0, -9.4)))
    # 槍尾：四片羽翼、一顆長水晶
    for i in range(4):
        b = i * TAU / 4 + TAU / 8
        out, across = np.array([math.sin(b), math.cos(b), 0]), np.array([math.cos(b), -math.sin(b), 0])
        for l, w, c in ((4.4, 1.2, 0.72), (3.5, 1.0, 1.0), (2.7, 0.85, 1.28)):
            d = out * math.cos(c) + np.array([0, 0, -math.sin(c)])
            m = feather(l, w, -0.1).move(np.stack([np.cross(d, across), d, across], 1), out * 0.45 + [0, 0, -16.9])
            m.look[:, 1] = 0.5
            parts.append(m)
    parts.append(mark(double(0.6, 1.0, 2.6, 6, 3).move(offset=(0, 0, -17.3)), 1.0, 0.9))
    m = join(*parts)
    m.uv[:, 0] = np.clip((m.p[:, 2] + 20) / 34, 0, 1)
    return m


def crest():
    """聖盾正面的徽：鳶形盾、中間一顆十字星、兩側一對小翅膀、上面一圈光環。高大約 2，正面朝 +z"""
    parts = []
    half = [(0.0, -1.0), (0.3, -0.62), (0.52, -0.1), (0.58, 0.36), (0.55, 0.6), (0.3, 0.54), (0.0, 0.74)]
    shape = np.array(half + [(-x, y) for x, y in half[-2:0:-1]])
    parts.append(mark(slab(shape, 0.12, 0.045, 0.05), 0.25, 0.1))
    parts.append(mark(slab(shape * 0.8 + [0, -0.01], 0.1, 0.03, 0.05).move(offset=(0, 0, 0.05)), 0.0, 0.3))
    for a, l, w in ((0, 0.6, 0.12), (math.pi / 2, 0.42, 0.12), (math.pi, 0.76, 0.12), (-math.pi / 2, 0.42, 0.12)):
        parts.append(mark(blade([(w * 0.5, 0), (w * 0.85, 0.1), (0.0, l)], 0.06).move(turn([0, 0, 1], a), (0, 0.03, 0.15)), 1.0, 1.0))
    for i in range(4):
        parts.append(mark(blade([(0.04, 0), (0.0, 0.26)], 0.03).move(turn([0, 0, 1], (i + 0.5) * math.pi / 2), (0, 0.03, 0.14)), 1.0, 0.8))
    for sx in (-1, 1):
        w = wing((8, 6, 5), 0.86)
        w.p *= [0.82, 0.82, 1]
        if sx < 0:
            w.p[:, 0] *= -1
            w.f = w.f[:, ::-1]
            w.n = w.n * [-1, 1, 1]
        w.look[:, 1] = 0.5
        parts.append(w.move(offset=(sx * 0.42, -0.02, -0.1)))
    a = np.linspace(0, TAU, 33)[:-1]
    parts.append(mark(tube(np.column_stack([np.cos(a) * 0.36, a * 0 + 1.0, np.sin(a) * 0.14 + 0.0]), 0.03, 5, closed=True).normals(), 0.75, 0.9))
    m = join(*parts)
    m.uv[:, 0] = np.clip((m.p[:, 1] + 1) / 2.4, 0, 1)
    return m


def petal():
    """一片蓮花瓣：根在原點、往 +y 長、微微往裡（+z）包，寬的地方在中間偏上、尖端翹起來"""
    def fn(u, v):
        t = v
        w = 0.27 * np.sin(np.pi * np.clip(t * 0.8 + 0.12, 0, 1)) ** 0.9 * (1 - smooth(0.62, 1.0, t)) ** 0.62
        x = (u - 0.5) * 2 * w
        cup = 0.28 * (1 - (2 * u - 1) ** 2) * np.sin(np.pi * np.clip(t, 0, 1)) * 0.55
        z = 0.34 * np.sin(t * math.pi * 0.62) - 0.2 * smooth(0.6, 1.0, t) - cup
        return np.stack([x, t * 0.98, z], -1)

    m = grid(6, 9, fn)
    side, along = m.uv[:, 0].copy(), m.uv[:, 1].copy()
    m.uv[:, 0] = along
    m.look[:] = [1, 0, 0]
    m.look[:, 1] = np.abs(side - 0.5) * 2
    m.look[:, 2] = along
    return m.normals()


# ───────────────────────── 雷 ─────────────────────────


def curl(r, turn_=0.0, n=16):
    """勾玉的外形（xy 平面）：圓頭離中心遠一點，尾巴貼著外圈甩出去、越來越細"""
    hr, hd = r * 0.27, r * 0.56
    sweep = 1.72
    t = np.linspace(0, 1, n)
    a = -0.1 - sweep * t
    outer = np.stack([np.sin(a), np.cos(a)], 1) * (hd + hr)
    inner = np.stack([np.sin(a), np.cos(a)], 1) * (hd + hr - 2 * hr * (1 - t) ** 0.85 * 0.98)[:, None]
    # 頭：從外圈繞過右邊到內側
    q = np.linspace(0, math.pi, 11)[1:-1]
    round_ = np.stack([np.sin(q) * hr, hd + np.cos(q) * hr], 1)
    pts = np.concatenate([outer, inner[::-1][1:], round_[::-1]])
    c, s = math.cos(turn_), math.sin(turn_)
    return pts @ np.array([[c, s], [-s, c]])


def drum():
    """雷神背後的鼓：半徑 1，鼓面朝 +z，上面三個浮起來的勾玉，邊上一圈釘子和一條飄帶"""
    parts = []
    body = point(lathe([(0.8, 0.34), (0.97, 0.3), (1.0, 0.22), (0.9, 0.17), (0.99, 0.0), (0.9, -0.17), (1.0, -0.22), (0.97, -0.3), (0.0, -0.34)], 26))
    parts.append(mark(body.normals(crease=30), 0.25, 0.0))
    skin = grid(26, 2, lambda u, v: np.stack([np.sin(u * TAU) * v * 0.82, np.cos(u * TAU) * v * 0.82, 0.33 + 0.03 * (1 - v * v)], -1), flip=False)
    if skin.normals().n[:, 2].mean() < 0:
        skin.flip()
    parts.append(mark(skin, 0.0, 0.12))
    for i in range(3):
        m = slab(curl(0.7, i / 3 * TAU), 0.05, 0.012)
        parts.append(mark(m.move(offset=(0, 0, 0.375)), 1.0, 1.0))
    a = np.linspace(0, TAU, 31)[:-1]
    parts.append(mark(tube(np.column_stack([np.cos(a), np.sin(a), a * 0]) * 0.72 + [0, 0, 0.36], 0.018, 4, closed=True, up=(0, 0, 1)).normals(), 1.0, 0.7))
    for i in range(16):
        t = i / 16 * TAU
        parts.append(mark(bead((math.cos(t) * 0.91, math.sin(t) * 0.91, 0.32), 0.045, 5).normals(), 0.75, 0.5))
    # 上下兩個鐶
    for s in (-1, 1):
        q = np.linspace(0, TAU, 13)[:-1]
        parts.append(mark(tube(np.column_stack([np.cos(q) * 0.13, s * 1.1 + np.sin(q) * 0.13, q * 0]), 0.032, 4, closed=True, up=(0, 0, 1)).normals(), 0.75, 0.4))
    m = join(*parts)
    m.uv[:, 0] = np.clip(np.hypot(m.p[:, 0], m.p[:, 1]), 0, 1)
    return m


def vajra():
    """最後一道雷砸下來的金剛杵：上下各五根爪、中間一朵蓮花的握把。尖端 z = 5，另一頭 z = −5"""
    parts = []
    grip = [(0.0, 1.35), (0.3, 1.3), (0.52, 1.12), (0.44, 0.96), (0.62, 0.86), (0.66, 0.74), (0.4, 0.62), (0.33, 0.45), (0.5, 0.3), (0.58, 0.0)]
    prof = grip + [(r, -y) for r, y in grip[-2::-1]]
    parts.append(mark(point(lathe(prof, 14)).normals(crease=36), 0.25, 0.0))
    for s in (1, -1):
        # 中間那根最長：四角的刺
        spike = point(blade([(0.2, 1.1), (0.27, 1.9), (0.2, 3.4), (0.0, 5.0)], 0.2))
        parts.append(mark(spike.move(turn([0, 1, 0], 0 if s > 0 else math.pi)), 0.75, 0.5))
        spike = point(blade([(0.2, 1.1), (0.27, 1.9), (0.2, 3.4), (0.0, 5.0)], 0.2)).move(turn([0, 0, 1], math.pi / 2))
        parts.append(mark(spike.move(turn([0, 1, 0], 0 if s > 0 else math.pi)), 0.75, 0.5))
        for k in range(4):
            a = k * math.pi / 2 + math.pi / 4
            r = np.array([0.36, 0.95, 1.2, 1.02, 0.62, 0.24])
            z = np.array([1.05, 1.35, 2.1, 3.0, 3.7, 4.25]) * s
            path = spline(np.stack([np.sin(a) * r, np.cos(a) * r, z], 1), 14)
            claw = tube(path, np.interp(np.linspace(0, 1, 14), [0, 0.3, 0.75, 1], [0.13, 0.19, 0.14, 0.01]), 5, flat=0.8, up=(np.sin(a), np.cos(a), 0))
            parts.append(mark(flat(claw, 40), 0.75, np.clip(np.abs(claw.p[:, 2]) / 4.4 - 0.25, 0, 1)))
            # 爪背上的火焰形凸起
            barb = blade([(0.1, 0), (0.13, 0.18), (0.0, 0.62)], 0.06)
            out = np.array([np.sin(a), np.cos(a), 0])
            parts.append(mark(aim(barb, out * 1.24 + [0, 0, 2.05 * s], out + [0, 0, -0.9 * s], 0, (0, 0, 1)), 0.75, 0.6))
        # 蓮花瓣
        for i in range(8):
            a = i / 8 * TAU
            out = np.array([math.sin(a), math.cos(a), 0])
            q = blade([(0.09, 0), (0.17, 0.2), (0.0, 0.6)], 0.05)
            parts.append(mark(aim(q, out * 0.4 + [0, 0, 0.62 * s], out * 0.75 + [0, 0, 1.0 * s], 0, out), 0.5, 0.35))
    a = np.linspace(0, TAU, 25)[:-1]
    parts.append(mark(tube(np.column_stack([np.cos(a) * 0.6, np.sin(a) * 0.6, a * 0]), 0.05, 5, closed=True, up=(0, 0, 1)).normals(), 1.0, 1.0))
    m = join(*parts)
    m.uv[:, 0] = (m.p[:, 2] + 5) / 10
    return m


# ───────────────────────── 火龍 ─────────────────────────

SKIN, FLAME, HORN, LIGHT = 0.0, 0.5, 0.75, 1.0
#: 身體多長（身體的半徑當作 1）
LONG = 30.0


def tongue(at, way, length, width, out=(0, 1, 0), bend=0.25, segs=5):
    """一條火舌（鬃毛、背鰭、尾巴）：扁的、往後甩的刃"""
    way, out = unit(np.asarray(way, float)), np.asarray(out, float)
    out = unit(out - way * (out @ way))
    t = np.linspace(0, 1, segs + 1)
    path = np.asarray(at, float) + way * length * t[:, None] + out * length * bend * (np.sin(t * math.pi * 0.9) * 0.6 + t**2 * 0.5)[:, None]
    r = width * np.interp(t, [0, 0.25, 0.7, 1], [0.6, 1.0, 0.55, 0.02])
    m = tube(path, r, 4, flat=0.32, up=np.cross(way, out), caps=False)
    m.look[:] = [1, FLAME, 0]
    m.look[:, 2] = m.uv[:, 1]
    return m.normals(crease=70)


def loft(rows, sides=12):
    """一節一節的截面：(z, 半寬, 上緣, 下緣, 方正程度)"""
    r = np.asarray(rows, float)
    a = np.linspace(0, TAU, sides + 1)
    z, w, hi, lo, sq = r.T
    c, s = np.cos(a)[None], np.sin(a)[None]
    k = (np.abs(c) ** (2 / sq[:, None])) * np.sign(c), (np.abs(s) ** (2 / sq[:, None])) * np.sign(s)
    mid, half = (hi + lo) / 2, (hi - lo) / 2
    p = np.stack([k[0] * w[:, None], mid[:, None] + k[1] * half[:, None], np.broadcast_to(z[:, None], k[0].shape)], -1)
    m = grid(sides, len(r) - 1, lambda u, v: p)
    out = m.normals().n
    if ((m.p - [0, float(mid.mean()), float(z.mean())]) * out).sum(1).mean() < 0:
        m.flip()
    m.look[:] = [1, SKIN, 0]
    return m


def head():
    """龍頭：脖子接在原點、朝 +z。嘴張開，角往後，鬃毛和鬍鬚是火"""
    parts = []
    top = loft(
        [(-0.9, 0.8, 0.82, -0.78, 2.0), (-0.2, 0.95, 1.0, -0.62, 2.2), (0.5, 1.1, 1.16, -0.32, 2.4), (1.0, 1.08, 1.14, -0.2, 2.6), (1.5, 0.82, 0.92, -0.14, 2.6), (2.2, 0.62, 0.7, -0.12, 2.8), (2.9, 0.6, 0.66, -0.1, 2.6), (3.35, 0.52, 0.6, -0.02, 2.4), (3.62, 0.3, 0.42, 0.1, 2.0), (3.7, 0.02, 0.26, 0.24, 2.0)]
    )
    top.look[:, 2] = 0
    # 上顎的內側是亮的（嘴裡有火）
    inside = (top.p[:, 1] < 0.0) & (top.p[:, 2] > 0.7)
    top.look[inside, 2] = 0.9
    parts.append(top)
    jaw = loft([(0.0, 0.5, 0.16, -0.36, 2.0), (0.5, 0.74, 0.1, -0.34, 2.4), (1.2, 0.62, 0.02, -0.32, 2.6), (2.0, 0.48, 0.0, -0.28, 2.6), (2.6, 0.4, 0.04, -0.24, 2.4), (2.95, 0.22, 0.06, -0.1, 2.0), (3.0, 0.02, 0.0, -0.02, 2.0)], 10)
    jaw.look[jaw.p[:, 1] > -0.02, 2] = 0.9
    hinge = lambda m: m.move(turn([1, 0, 0], 0.5), (0, -0.42, 0.32))
    parts.append(hinge(jaw))
    # 舌頭
    parts.append(hinge(mark(tube(spline([(0, 0.05, 0.6), (0, 0.2, 1.6), (0, 0.12, 2.5), (0, 0.46, 3.2)], 9), np.linspace(0.26, 0.03, 9), 6, flat=0.35).normals(), LIGHT, 1.0)))
    for sx in (-1, 1):
        # 牙
        for z, h in ((3.2, 0.62), (2.75, 0.3), (2.35, 0.34), (1.95, 0.3), (1.5, 0.26)):
            w = np.interp(z, [1.5, 2.2, 2.9, 3.35], [0.74, 0.54, 0.52, 0.4])
            parts.append(mark(tube([(sx * w, 0.02, z), (sx * w * 1.02, -h * 0.6, z - 0.02), (sx * w * 0.98, -h, z - 0.1)], [0.095, 0.06, 0.005], 5, caps=False).normals(), HORN, 1.0))
        for z, h in ((2.72, 0.5), (2.3, 0.26), (1.85, 0.28), (1.4, 0.24)):
            w = np.interp(z, [1.2, 2.0, 2.6], [0.56, 0.42, 0.33])
            parts.append(hinge(mark(tube([(sx * w, -0.02, z), (sx * w * 1.04, h * 0.6, z), (sx * w, h, z - 0.08)], [0.08, 0.055, 0.005], 5, caps=False).normals(), HORN, 1.0)))
        # 鼻孔、眉骨、眼睛
        parts.append(mark(bead((sx * 0.3, 0.64, 3.2), 0.2, 8, 0.8).normals(), SKIN, 0.1))
        parts.append(mark(bead((sx * 0.33, 0.68, 3.37), 0.075, 6).normals(), LIGHT, 1.0))
        parts.append(mark(bead((sx * 0.86, 0.72, 1.36), 0.17, 8, 0.8).normals(), LIGHT, 1.0))
        brow = tube(spline([(sx * 0.42, 0.98, 2.0), (sx * 0.82, 1.06, 1.5), (sx * 1.06, 1.1, 0.95), (sx * 1.3, 1.42, 0.2)], 9), np.interp(np.linspace(0, 1, 9), [0, 0.4, 1], [0.07, 0.2, 0.01]), 6, flat=0.7, caps=False)
        parts.append(mark(brow.normals(), HORN, 0.35))
        for i in range(3):
            parts.append(tongue((sx * (0.95 + 0.06 * i), 0.95 - 0.16 * i, 1.0 - 0.14 * i), (sx * 0.75, 0.9 - 0.5 * i, -1), 1.0 - 0.12 * i, 0.16, (sx, 0.4, 0), 0.2))
        # 角：往後彎、分兩叉
        horn = spline([(sx * 0.46, 0.98, 0.5), (sx * 0.72, 1.62, 0.0), (sx * 1.02, 2.05, -1.0), (sx * 1.0, 2.5, -2.1), (sx * 0.78, 3.2, -2.9)], 15)
        m = tube(horn, np.interp(np.linspace(0, 1, 15), [0, 0.1, 0.6, 1], [0.24, 0.2, 0.13, 0.015]), 6, caps=False)
        parts.append(mark(m.normals(), HORN, m.uv[:, 1]))
        for i, d, l in ((4, (sx * 0.35, 1.0, 0.35), 0.8), (8, (sx * 0.7, 0.75, 0.1), 0.75)):
            q = np.array(horn[i])
            d = unit(np.array(d))
            m = tube([q, q + d * l * 0.55 + [0, 0, -0.06], q + d * l + [0, 0, -0.24]], [0.12, 0.085, 0.01], 5, caps=False)
            parts.append(mark(m.normals(), HORN, 0.4 + 0.6 * m.uv[:, 1]))
        # 長鬚
        beard = spline([(sx * 0.46, 0.36, 3.2), (sx * 1.0, 0.1, 3.5), (sx * 1.75, 0.0, 2.7), (sx * 2.1, 0.45, 1.2), (sx * 2.6, 0.2, -0.6), (sx * 2.5, 0.7, -2.4), (sx * 3.0, 0.7, -4.0)], 24)
        m = tube(beard, np.interp(np.linspace(0, 1, 24), [0, 0.15, 1], [0.1, 0.075, 0.012]), 4, caps=False)
        parts.append(mark(m.normals(), FLAME, m.uv[:, 1]))
        # 兩頰的火
        for i in range(5):
            y = 0.5 - 0.32 * i
            parts.append(tongue((sx * (0.98 - 0.05 * i), y, 0.25 - 0.1 * i), (sx * 0.72, y * 0.55 + 0.1, -1), 1.75 - 0.12 * i, 0.27, (sx, 0, 0), 0.16))
            parts.append(tongue((sx * (0.86 - 0.05 * i), y, -0.4 - 0.1 * i), (sx * 0.42, y * 0.6 + 0.1, -1), 2.1 - 0.14 * i, 0.29, (sx, 0, 0), 0.14))
    # 頭頂到脖子的鬃毛
    for i in range(7):
        x = (i - 3) / 3
        parts.append(tongue((x * 0.62, 1.02 - 0.12 * x * x, 0.15), (x * 0.5, 0.75, -1), 1.9 - 0.35 * abs(x), 0.27, (x * 0.4, 1, 0), 0.2))
        parts.append(tongue((x * 0.7, 0.9 - 0.14 * x * x, -0.55), (x * 0.4, 0.45, -1), 2.3 - 0.4 * abs(x), 0.29, (x * 0.4, 1, 0), 0.18))
    # 下巴的鬍子
    for i in range(5):
        x = (i - 2) / 2
        parts.append(tongue((x * 0.4, -0.95 - 0.16 * (1 - abs(x)), 1.25 - 0.3 * abs(x)), (x * 0.4, -0.75, -0.9), 1.25 - 0.3 * abs(x), 0.2, (0, -1, 0), -0.2))
    m = join(*parts)
    m.uv[:, 0] = 0.0
    return m


def leg(sx, flip=1):
    """一條腿：肩、肘、腕，四根爪子，肘後一撮火"""
    parts = []
    path = spline([(sx * 0.55, -0.35, 0.0), (sx * 1.35, -0.75, -0.55 * flip), (sx * 1.75, -1.25, -0.2 * flip), (sx * 1.85, -1.5, 0.55)], 9)
    m = tube(path, np.interp(np.linspace(0, 1, 9), [0, 0.45, 0.8, 1], [0.44, 0.3, 0.2, 0.24]), 7)
    parts.append(mark(m.normals(), SKIN, 0.0))
    for i in range(4):
        a = (i - 1.2) * 0.42 if i < 3 else 2.6
        d = np.array([math.sin(a) * sx, 0, math.cos(a)])
        o = np.array([sx * 1.85, -1.5, 0.6])
        m = tube([o, o + d * 0.42 + [0, 0.06, 0], o + d * 0.72 + [0, -0.12, 0], o + d * 0.86 + [0, -0.36, 0]], [0.13, 0.11, 0.08, 0.005], 5, caps=False)
        parts.append(mark(m.normals(), HORN, m.uv[:, 1]))
    for i in range(3):
        parts.append(tongue((sx * (1.2 + 0.12 * i), -0.62 - 0.14 * i, -0.5 * flip), (sx * 0.35, 0.35 - 0.3 * i, -1), 1.25 - 0.15 * i, 0.2, (sx, 0, 0), 0.2))
    return join(*parts)


def dragon():
    """火龍。身體沿著路徑彎：`s` 是在路徑上的哪裡（0 是脖子、1 是尾巴），位置是在那一點上的偏移（x 旁邊、y 上面、z 往頭的方向）。
    單位是身體的半徑，全長 `LONG`"""
    thick = lambda s: np.interp(s, [0, 0.03, 0.12, 0.42, 0.75, 1.0], [0.82, 0.86, 1.04, 1.0, 0.55, 0.09])
    # 身體：背面拱、肚子平
    segs = 76
    sv = np.linspace(0, 1, segs + 1)

    def fn(u, v):
        a = u * TAU
        r = thick(v)
        x, y = np.sin(a), np.cos(a)
        return np.stack([x * r * 0.94, np.where(y < 0, y * 0.86, y * 1.04) * r, 0 * r], -1)

    q = grid(12, segs, lambda u, v: fn(u, v) + np.stack([0 * u, 0 * u, -v * LONG], -1), vs=sv)
    q.normals()
    if (q.n[:, :2] * q.p[:, :2]).sum(1).mean() < 0:
        q.flip()
    q.look[:] = [1, SKIN, 0]
    # 肚子亮一點
    q.look[:, 2] = np.clip(-q.p[:, 1] / np.maximum(thick(q.uv[:, 1]), 0.05) - 0.45, 0, 1) * 1.2
    q.uv[:, 0] = q.uv[:, 1]
    q.p[:, 2] = 0
    parts = [q]
    solid = []

    def put(m, s):
        m.uv[:, 0] = s
        solid.append(m)

    # 背鰭：一片接一片往後甩的火
    n = 30
    for i in range(n):
        s = 0.035 + 0.93 * (i / (n - 1)) ** 0.96
        r = float(thick(s))
        put(tongue((0, r * 0.86, 0.3), (0, 0.72, -1), (1.55 if i % 2 else 1.95) * (0.35 + 0.65 * r), 0.34 * (0.4 + 0.6 * r), (0, 1, 0), 0.16, 4), s)
    # 尾巴的一撮火
    for i in range(7):
        a = (i - 3) * 0.36
        put(tongue((0, 0, 0.2), (math.sin(a) * 0.5, math.sin(a) * 0.86, -math.cos(a) * 1.3), 2.6 - 0.36 * abs(i - 3), 0.3, (math.cos(a) * 0.5, math.cos(a), 0), 0.22 * np.sign(i - 3 + 0.01), 5), 0.995)
    for s, f in ((0.16, 1), (0.5, 1)):
        for sx in (-1, 1):
            put(leg(sx, f).move(scale=float(thick(s)) * 0.98), s)
    skull = head()
    solid.append(skull)
    # 遮蔽要在一條直的龍身上算
    whole = join(*parts, *solid)
    line = whole.copy()
    line.p[:, 2] -= whole.uv[:, 0] * LONG
    whole.look[:, 0] = occlude(line, 1.6, 16, 0.35).look[:, 0]
    return whole


PROPS = dict(shard=shard, lance=lance, glacier=glacier, sword=sword, meteor=meteor, spear=spear, pike=pike, wing=wing, crest=crest, petal=petal, drum=drum, vajra=vajra, dragon=dragon)
#: 算遮蔽時多遠以內的東西才算擋到（沒列的不算）
SHADE = dict(glacier=1.4, sword=0.8, spear=0.8, pike=2.2, crest=0.4, drum=0.4, vajra=1.2, meteor=0.3)


def ridges(m, crease=24):
    """拆成一個一個角：每個角多三個數字，內插之後就是離三條稜線多遠（不是稜線的邊永遠是 1）"""
    a, b, c = (m.p[m.f[:, i]] for i in range(3))
    fn = unit(np.cross(b - a, c - a))
    straight = m.p.copy()
    straight[:, 2] -= m.uv[:, 0] * 1000 if np.ptp(m.uv[:, 0]) and 'path' in m.__dict__ else 0
    _, key = np.unique(np.round(straight * 20000).astype(np.int64), axis=0, return_inverse=True)
    tri = key.ravel()[m.f]
    links = {}
    for i in range(3):
        for t, (p, q) in enumerate(zip(tri[:, (i + 1) % 3], tri[:, (i + 2) % 3])):
            links.setdefault((min(p, q), max(p, q)), []).append((t, i))
    sharp = np.zeros((len(m.f), 3), bool)
    lim = math.cos(math.radians(crease))
    for lst in links.values():
        if len(lst) == 1 or min(fn[x[0]] @ fn[y[0]] for x in lst for y in lst) < lim:
            for t, i in lst:
                sharp[t, i] = True
    e = np.ones((len(m.f), 3, 3))
    for i in range(3):
        e[sharp[:, i], (i + 1) % 3, i] = 0
        e[sharp[:, i], (i + 2) % 3, i] = 0
    return e


def bake(name, m):
    """整理成一個東西的陣列；回傳（描述, 資料）"""
    if m.n is None:
        m.normals()
    if name in SHADE:
        occlude(m, SHADE[name])
    e = ridges(m).reshape(-1, 3)
    i = m.f.ravel()
    lo, hi = m.p.min(0), m.p.max(0)
    row = np.concatenate([quant(m.p[i], lo, hi, 16), quant(unit(m.n[i]), -1, 1, 8), quant(m.uv[i, :1], 0, 1, 16), quant(m.look[i], 0, 1, 8), quant(e, 0, 1, 8)], 1).astype(np.int64)
    row, f = np.unique(row, axis=0, return_inverse=True)
    f, keep = order(f.reshape(-1, 3), len(row))
    row = row[keep]
    assert len(row) < 65536
    info = dict(name=name, verts=len(row), tris=len(f), lo=[round(float(x), 5) for x in lo], hi=[round(float(x), 5) for x in hi])
    return info, pack(row[:, :3], 16) + pack(row[:, 3:6], 8) + pack(row[:, 6:7], 16) + pack(row[:, 7:10], 8) + pack(row[:, 10:13], 8) + pack(f, 16)
