"""玩具房：下午的小孩房間，整個被放大。陽光從西邊和南邊的窗戶照進來。

  北（+y）：床（5 木琴在床上）　　　　　4 火車　門
  西：窗、8 手足球　　1 積木城堡（地毯）　2 書本樓梯　書架
  西：書桌（6 唱片機）　　9 火箭 → 書架前面的彈珠軌道
  南：窗、　　3 賽車軌道　　　　　　　　7 彈珠台
"""
import functools
import pathlib
import sys

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box as rect
from shapely.ops import linemerge

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import curbs
import kit
import lane
import rig
import toys_models as m
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from lane import Hole, gutter_section, pipe_section
from rig import Frame, pad
from toys_models import BEECH, BRIGHT, CORAL, CREAM, GREEN, MUSTARD, NAVY, OAK, PLUM, RED, SKY, TEAL, WALNUT, coat, flat_on, lay, slab, star
from world import World

TURF = '#a6cf63'
Z = V(0, 0, 1)
ORANGE = '#ef7a26'


# ── 邊 ──
def swept(hole, path, out, up, ring, high=0.26, thick=0.14, skirt=0.3, color=BEECH, layer='painted', mat='rail', loop=False, dense=1.0):
    """一整條沒有接縫的邊。`loop`：跟著軌道翻過來的，底下順著軌道的方向"""
    if loop:
        rows = [path, path + up * high, path + up * high + out * thick, path + out * thick - up * skirt]
        k, q = len(path), np.arange(len(path) - 1)
        hole.solid.add(np.concatenate(rows), np.concatenate([np.column_stack([q + k * r, q + k * (r + 1), q + 1 + k * (r + 1), q + 1 + k * r]) for r in range(3)]), mat)
    else:
        hole.curb_solid(path, out, up, ring, high, thick, skirt, mat)
    r = min(0.05, thick * 0.35, high * 0.4)
    prof = np.array([(0, 0), (0, high - r), (r * 0.3, high - r * 0.3), (r, high), (thick - r, high), (thick - r * 0.3, high - r * 0.3), (thick, high - r), (thick, 0), (thick, -skirt)])
    down = up if loop else np.broadcast_to(Z, up.shape)
    g = path[:, None] + out[:, None] * prof[None, :, :1] + np.where(prof[None, :, 1:] >= 0, up[:, None], down[:, None]) * prof[None, :, 1:]
    for a, b in curbs._pieces(path):
        part = surface(g[a:b], layer, tint=coat(color, layer))
        curbs.fit(part, path[a:b], out[a:b], up[a:b], high)
        hole.show.append(curbs.lm(part, b - a, dense))
    if not ring:
        for e in (0, -1):
            c = g[e]
            f = mesh(np.vstack([c, c.mean(0)[None]]), np.array([[i, (i + 1) % 9, 9] for i in range(9)]), layer, 40, coat(color, layer))
            way = unit(path[0] - path[1]) if e == 0 else unit(path[-1] - path[-2])
            if (f.n * way).sum(-1).mean() < 0:
                f.f, f.n = f.f[:, ::-1], -f.n
            hole.show.append(f.on_vertices())


def toy_blocks(hole, path, out, up, ring, high=0.30, thick=0.36, skirt=0.45, pal=BRIGHT, lo=0.42, hi=1.05, plain=0.35, mat=None):
    """一塊一塊的彩色積木"""
    k = len(hole.show)
    curbs.stone(hole, path, out, up, ring, high, thick, skirt, 0, '#ffffff', lo, hi, 'painted', cap=None, mortar=kit.hexa('#6b5a48') * 0.5)
    for part in hole.show[k:k + 1]:         # 後面那三片是縫
        n = len(part.p) // 24
        rng = np.random.default_rng(curbs._seed(path))
        c, last = np.zeros((n, 3)), -1
        for i in range(n):
            j = rng.integers(len(pal))
            while j == last:
                j = rng.integers(len(pal))
            last = j
            c[i] = coat(pal[j]) if rng.random() > plain else coat(BEECH)
        part.tint = np.repeat(c, 24, 0) * (0.35 + 0.65 * part.tint / np.maximum(part.tint.mean(), 1e-6))


def pencils(hole, path, out, up, ring, high=0.20, thick=0.22, skirt=0.1):
    """鉛筆一枝接一枝當邊"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    rng = np.random.default_rng(curbs._seed(path))
    _, at = curbs._walk(path)
    q = curbs.cuts(path, 1.5, 3.1, rng, 0.04, 0.35)
    for a, b in zip(q[:-1], q[1:]):
        x, y = at(np.array([a + 0.02, b - 0.02]), path) + at(np.array([a + 0.02, b - 0.02]), out) * 0.115 + at(np.array([a + 0.02, b - 0.02]), up) * 0.105
        if rng.random() < 0.5:
            x, y = y, x
        d = y - x
        l = float(np.linalg.norm(d))
        pick = BRIGHT[rng.integers(6)]
        g = m.pencil(l, 0.112, pick) if l > 1.1 else m.crayon(l, 0.108, pick) if l > 0.95 else slab((0, -0.11, -0.105), (l, 0.11, 0.105), pick, bevel=0.03).on_vertices()
        hole.show.append(g.turn(-np.arcsin(d[2] / l), 1).turn(np.arctan2(d[1], d[0])).move(*x))


def ledge(hole, path, out, up, ring, drop=0.64):
    """往下掉到下一階的邊：只有碰撞用的直立面"""
    k, q = len(path), np.arange(len(path) - 1)
    hole.solid.add(np.concatenate([path, path - Z * drop]), np.column_stack([q, q + k, q + k + 1, q + 1]), 'wood')


# ── 共用 ──
def art(h, F, shape, z, color, lift=0.010, grid=1.0, layer='painted'):
    """球道上畫的圖案：`z` 是局部座標的高度，或 (u, v) 的函數"""
    zf = F.height(z) if callable(z) else F.o[2] + z
    h.show.append(flat_on(lay(F.shape(shape), zf, color, lift, layer, grid), 1.0))


def stand(w, items):
    """站在地上的玩具：(零件, x, y, yaw[, 大小, 高])"""
    for part, x, y, yaw, *s in items:
        w.add(part.put((x, y, s[1] if len(s) > 1 else 0.0), yaw, s[0] if s else 1.0))


def tower(r=1.05, h=3.0, wall=CREAM, roof=RED, roof_h=2.2, flag=MUSTARD, seed=0):
    """城堡的圓塔：幾節圓柱疊起來，一圈城垛，尖屋頂"""
    g, z, i = [], 0.0, 0
    while z < h - 0.1:
        t = min(1.1, h - z)
        g.append(m.post(r * (1.0 if i % 2 else 0.985), t - 0.01, wall if i % 2 == 0 else BEECH).move(0, 0, z))
        z, i = z + t, i + 1
    g.append(m.post(r * 1.16, 0.34, wall).move(0, 0, h))
    for a in np.arange(8) * np.pi / 4:
        g.append(slab((-0.17, -0.12, 0), (0.17, 0.12, 0.34), wall, bevel=0.03).move(0, -r * 1.02, h + 0.34).turn(a))
    if roof:
        g += [m.cone(r * 1.0, roof_h, roof).move(0, 0, h + 0.34), tube(np.array([(0, 0, h + 0.3 + roof_h), (0, 0, h + 1.35 + roof_h)]), 0.035, 6, 'painted', coat(BEECH))]
        t = np.linspace(0, 1, 6)
        s = np.stack([np.stack([t * 0.95, 0.07 * np.sin(t * 5 + seed), np.full(6, z)], -1) * [1, 1, 1] + [0, 0, 0] for z in (0, 0.55)])
        s[1, :, 2] = 0.55 - 0.275 * t
        s[0, :, 2] = 0.275 * t
        g.append(m.two_sides(surface(s, 'cloth', tint=coat(flag, 'cloth')), 0.9).move(0.03, 0, h + 0.75 + roof_h))
    g += [m.pane(0.26, 0.55, (0, -r * 1.0, h * 0.62), -2)]
    return join(g).on_vertices()


def block_wall(l, h, d=0.62, seed=0, pal=(CREAM, BEECH, BEECH, CREAM), merlon=True, unit_=0.95):
    """一塊一塊疊起來的牆：沿著 x，從 0 到 l，中心在 y=0"""
    rng = np.random.default_rng(seed)
    rows = max(1, int(round(h / 0.62)))
    t = h / rows
    C, T = [], []
    for r in range(rows):
        x = 0.0 if r % 2 == 0 else -unit_ / 2
        while x < l - 0.02:
            a, b = max(x, 0), min(x + unit_ * (1 if rng.random() < 0.7 else 0.62), l)
            if l - b < 0.22:
                b = l
            C.append(kit.corners((a + 0.006, -d / 2 + rng.uniform(0, 0.03), r * t + 0.004), (b - 0.006, d / 2 - rng.uniform(0, 0.03), (r + 1) * t - 0.004)))
            T.append(coat(pal[rng.integers(len(pal))]) * rng.uniform(0.93, 1.05))
            x = b
    if merlon:
        n = max(2, int(l / 0.9))
        for i in range(n):
            x = (i + 0.5) * l / n
            C.append(kit.corners((x - 0.2, -d * 0.36, h), (x + 0.2, d * 0.36, h + 0.36)))
            T.append(coat(pal[i % 2]))
    return kit.blocks(np.array(C), 0.035, 'painted', np.array(T), seed=seed).on_vertices()


# ── 1 積木城堡 ──
def h1(w):
    """吊橋、城門，門口的衛兵走來走去"""
    h = Hole(w, '積木城堡', 2, TURF)
    F = Frame(-4.0, -11.6, 0.45, 0.0)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 8.4)]), ((0, 2.8), (0.72, 2.8), (1, 1.9)), left='blocks', right='blocks', ground=False)
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='blocks', ground=False)
    b = h.strip(F.pts([(0, 8.4), (0, 9.6, 0.20), (0, 10.8, 0.36)]), 1.9, 'wood', left='beech', right='beech', after=a, ground=False, look='none')
    rig.planks(h, b, m.coat(BEECH, 'wood'), wide=0.26, seed=3)
    U = 0.36
    zf = lambda u, v: U + 0.17 * np.exp(-((u + 1.2) ** 2 + (v - 15.0) ** 2) / 1.0) - 0.10 * smooth(16.4, 17.4, v) * (np.abs(u - 1.15) < 9)
    court = Polygon([(-0.95, 10.8), (0.95, 10.8), (0.95, 11.6), (4.1, 11.6), (4.1, 19.6), (-4.1, 19.6), (-4.1, 11.6), (-0.95, 11.6)])
    h.patch(F.shape(court), F.height(zf), gates=[b.end], cup=tuple(F(1.15, 17.9)[:2]), edge='blocks', fillet=0, grid=0.55, ground=False)
    # 衛兵
    o = F(0, 12.9, U)
    s = lane.Solid()
    rig.rod(s, o, o + Z * 1.5, 0.40, 'rail', 14)
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': tuple(F.way(-1.05, 0))}, to=tuple(F.way(1.05, 0)), period=3.6, phase=0.1, hold=0.06, solid=rig.pack(s), show=[guard().put(o, 0.0)], light=[o + Z * 0.8]))
    # 城牆
    arch = m.arch(4.0, 3.1, 0.9, 1.02, CREAM, 1.05)
    w.add(F.put(arch, 0, 11.2, U - 0.02), F.put(m.arch(4.4, 0.5, 1.0, 0.01, RED, 0.0), 0, 11.2, U + 3.08), F.put(m.wedge(4.2, 0.95, 1.15, RED), 0, 11.2, U + 3.59), F.put(m.clock(0.55), 0, 10.74, U + 2.62))
    for s_ in (-1, 1):
        w.add(F.put(tower(1.02, 3.6, CREAM, (TEAL, RED)[s_ > 0], 2.3, MUSTARD, s_), s_ * 5.0, 11.4, -0.42), F.put(tower(1.12, 4.4, BEECH, (RED, TEAL)[s_ > 0], 2.6, CORAL, s_ + 5), s_ * 5.0, 20.2, -0.42))
        w.add(F.put(block_wall(2.2, 2.3, seed=3 + s_), (1.95 if s_ > 0 else -4.15), 11.25, -0.02))
        rig.cube(h.solid, F(s_ * 3.05 - 1.1, 11.0, -0.1) - F.o, F(s_ * 3.05 + 1.1, 11.52, 2.3) - F.o, 'rail', 0, F.o)
        rig.cube(h.solid, (s_ * 1.5 - 0.48, 10.75, 0.2), (s_ * 1.5 + 0.48, 11.6, 3.4), 'rail', 0, F.o)
        # 兩側的矮牆、花
        w.add(F.put(block_wall(7.2, 1.15, 0.5, 11 + s_, merlon=True), s_ * 4.95, 12.6, -0.42, np.pi / 2))
    w.add(F.put(block_wall(8.0, 2.7, seed=21), -4.0, 20.55, -0.42))
    keep = join([slab((-1.5, -1.2, 0), (1.5, 1.2, 4.9), CREAM, bevel=0.06), slab((-1.7, -1.4, 4.9), (1.7, 1.4, 5.3), BEECH, bevel=0.06), m.wedge(3.6, 3.0, 1.9, RED).move(0, 0, 5.3), m.clock(0.85).move(0, -1.22, 3.9), m.pane(0.5, 0.9, (-0.7, -1.2, 2.3), -2), m.pane(0.5, 0.9, (0.7, -1.2, 2.3), -2)]).on_vertices()
    w.add(F.put(keep, 0, 22.0, -0.42))
    h.guide = [h.tee, F(0.25, 4.0), F(0.55, 8.4), F(0.72, 11.2, U), F(0.95, 14.6, U), h.cup]
    h.fly = [V(2.0, -16.1, 5.05), V(4.8, -7.0, 7.0), V(3.8, 1.6, 9.6), V(-0.6, 1.6, 5.6)]
    h.sign = F(-2.3, 0.2), 0.35
    for x, y, part, yaw in ((3.4, 2.2, m.abc('A', 1.5, RED, 1), 0.3), (4.6, 3.4, m.abc('B', 1.5, TEAL, 2), -0.2), (3.9, 2.8, m.abc('球', 1.4, MUSTARD, 3), 0.6), (-4.2, 5.0, m.post(0.6, 1.5, SKY), 0), (-5.2, 5.8, m.cube(1.3, RED, 2), 0.5), (-5.1, 5.7, m.wedge(1.3, 1.2, 0.9, GREEN), 0.5), (-3.9, 7.2, m.arch(2.4, 1.5, 0.8, 0.7, MUSTARD), 1.9), (4.6, 7.0, m.post(0.45, 2.1, CORAL), 0), (5.2, 8.0, m.cone(0.7, 1.4, TEAL), 0)):
        z = -0.30 + (1.5 if part.p[:, 2].max() < 1.0 and x < -5 else 0) + (1.5 if x == 3.9 else 0)
        w.add(F.put(part, x, y, z, yaw))
    disc = np.arange(28) * 2 * np.pi / 28
    c = V(m.RUG[0], m.RUG[1], 0.15)
    h.solid.add(np.vstack([np.column_stack([np.cos(disc), np.sin(disc), 0 * disc]) * m.RUG[2] + c, c[None]]), np.column_stack([np.arange(28), (np.arange(28) + 1) % 28, np.full(28, 28)]), 'out')
    return h


def guard():
    """熊皮帽的衛兵，臉朝 -y"""
    p, f = kit.ico(2)
    c = lambda q: coat(q)
    g = [lathe([(0, 0), (0.36, 0), (0.40, 0.06), (0.37, 0.30)], 20, 'painted', c('#23262d')), lathe([(0.37, 0.30), (0.355, 0.62), (0.27, 0.92), (0.16, 1.02), (0, 1.04)], 20, 'painted', c(RED)), mesh(p * 0.25 + V(0, 0, 1.18), f, 'painted', 180, c('#eebf95')),
         lathe([(0.27, 1.24), (0.33, 1.34), (0.335, 1.66), (0.25, 1.88), (0, 1.95)], 20, 'cloth', coat('#1f1d1f', 'cloth')), tube(np.column_stack([0.262 * np.cos(np.linspace(np.pi, 2 * np.pi, 11)), 0.262 * np.sin(np.linspace(np.pi, 2 * np.pi, 11)), 1.10 + 0.10 * np.abs(np.cos(np.linspace(np.pi, 2 * np.pi, 11)))]), 0.02, 5, 'gloss', coat(MUSTARD, 'gloss'), caps=None)]
    for x in (-0.085, 0.085):
        g += [mesh(p * [0.028, 0.016, 0.036] + V(x, -0.238, 1.20), f, 'gloss', 180, coat('#1b1817', 'gloss')), mesh(p * [0.045, 0.012, 0.03] + V(x * 1.8, -0.195, 1.11), f, 'painted', 180, c('#e58a72'))]
    for z in (0.46, 0.62, 0.78):
        g.append(mesh(p * 0.034 + V(0, -0.365 + (z - 0.46) * 0.13, z), f, 'gloss', 180, coat(MUSTARD, 'gloss')))
    g.append(tube(np.array([(-0.385, 0, 0.36), (0.0, 0, 0.36)]), 0.01, 4, 'painted', c(CREAM)))
    g.append(lathe([(0.382, 0.34), (0.386, 0.36), (0.386, 0.42), (0.380, 0.44)], 20, 'painted', c(CREAM)))
    return join(g).on_vertices()


# ── 2 書本樓梯 ──
STEP = 0.62


def h2(w):
    """從一疊書上面一階一階滾下來，最後掉到翻開的故事書上"""
    h = Hole(w, '書本樓梯', 3, '#8fc4a8')
    F = Frame(24.2, 12.6, 0.0, np.pi)
    top = 4.70
    B = [((-2.1, 2.1, -1.5, 3.0), NAVY, '海底兩萬里'), ((-2.35, 1.85, 3.0, 6.4), RED, '彈珠入門'), ((-1.75, 2.45, 6.4, 9.8), MUSTARD, '城堡的秘密'), ((-2.3, 2.7, 9.8, 14.4), TEAL, '小火車出發'), ((2.7, 6.1, 10.1, 13.9), CORAL, '恐龍圖鑑'), ((6.1, 9.3, 9.9, 13.6), '#5d7f52', '星星在哪裡')]
    cut = Polygon([(-2.31, 11.7), (0.7, 14.41), (-2.31, 14.41)])
    h.tee = F(0, 0, top)

    def meet(p, q):
        """兩本書相接的那一段：(哪一軸, 位置, 從, 到)"""
        if abs(p[3] - q[2]) < 1e-6:
            return 1, p[3], max(p[0], q[0]), min(p[1], q[1])
        return 0, p[1], max(p[2], q[2]), min(p[3], q[3])

    def on(j, u, v):
        k, at, a, b = j
        c, t = (v, u) if k else (u, v)
        return abs(c - at) < 0.03 and a - 0.05 < t < b + 0.05
    last = (9.3, 17.7, 8.3, 15.3)                    # 翻開的書
    joints = [meet(B[i][0], B[i + 1][0]) for i in range(5)] + [(0, 9.3, 9.9, 13.6)]
    for i, (q, color, title) in enumerate(B):
        z = top - i * STEP
        shape = rect(q[0], q[2], q[1], q[3])
        shape = shape.difference(cut) if i == 3 else shape

        def edge(x, y, i=i):
            u, v = F.back(x, y)
            return 'ledge' if on(joints[i], u, v) else 'bare' if i and on(joints[i - 1], u, v) else 'pencils'
        h.patch(F.shape(shape), z, 'turf' if i == 0 else 'wood', edge=edge, fillet=0, ground=False, look='none')
        pile(w, F, q, z, color, title, i)
        m.extrude(h.solid, shape, 0.0, z - 0.03, 'wood', lambda x, y, k: F(x, y, k))
    # 封面上的圖案
    art(h, F, rect(-1.75, -1.15, 1.75, 2.6).difference(rect(-1.6, -1.0, 1.6, 2.45)), top, MUSTARD, 0.014)
    art(h, F, Point(0, 0).buffer(0.62, 16).difference(Point(0, 0).buffer(0.52, 16)), top, CREAM, 0.014)
    art(h, F, shapely.affinity.translate(star(0.95), -0.25, 4.7), top - STEP, CREAM, 0.014)
    art(h, F, shapely.unary_union([rect(-1.2 + i * 0.75, 7.4, -0.75 + i * 0.75, 7.9 + 0.35 * (i % 2)) for i in range(5)] + [rect(-1.2, 7.9, 2.25, 8.9)]), top - 2 * STEP, CREAM, 0.014)
    art(h, F, shapely.unary_union([Point(1.2, 12.1).buffer(0.9, 16).difference(Point(1.2, 12.1).buffer(0.72, 16)), rect(1.14, 11.3, 1.26, 12.9), rect(0.4, 12.04, 2.0, 12.16)]), top - 3 * STEP, CREAM, 0.014)
    art(h, F, shapely.unary_union([Polygon([(3.4 + i * 0.6, 12.6), (4.0 + i * 0.6, 12.6), (3.7 + i * 0.6, 11.6)]) for i in range(3)] + [rect(3.3, 12.6, 5.4, 12.8)]), top - 4 * STEP, CREAM, 0.014)
    # 翻開的故事書：兩頁鼓起來，中間是書溝
    S0 = 13.5
    page = lambda u, v: 0.62 + 0.30 * (1 - np.exp(-np.abs(np.asarray(u) - S0) / 0.55)) * (1 - 0.40 * np.abs(np.asarray(u) - S0) / 4.2)
    shape = rect(*[last[i] for i in (0, 2, 1, 3)])
    back = lambda x, y: 'bare' if on(joints[5], *F.back(x, y)) else 'pencils'
    h.patch(F.shape(shape), F.height(page), 'stone', cup=tuple(F(15.9, 13.3)[:2]), edge=back, fillet=0, grid=0.42, ground=False, look='painted', tint=coat('#f8f1de'))
    story(w, h, F, page, S0, last)
    # 骰子和骨牌
    for u, v, s, yaw in ((1.15, 7.0 + 1.0, 0.62, 0.5),):
        w.add(F.put(m.dice(s, CREAM, RED), u, v, top - 2 * STEP, yaw))
        rig.cube(h.solid, (-s / 2, -s / 2, 0), (s / 2, s / 2, s), 'rail', F.yaw + yaw, F(u, v, top - 2 * STEP))
    for i, v in enumerate((10.75, 12.75)):
        w.add(F.put(m.domino(3 + i, 5 - i, 0.72), 7.6, v, top - 5 * STEP, np.pi / 2))
        rig.cube(h.solid, (-0.36, -0.11, 0), (0.36, 0.11, 1.44), 'rail', F.yaw + np.pi / 2, F(7.6, v, top - 5 * STEP))
    h.guide = [h.tee, F(-0.2, 3.0, top - 0.4), F(-0.25, 6.4, top - STEP), F(-0.3, 10.2, top - 2 * STEP), F(0.3, 12.3, top - 3 * STEP), F(4.4, 11.9, top - 4 * STEP), F(7.6, 11.75, top - 5 * STEP), F(10.5, 12.0, 0.95), h.cup]
    h.fly = [F(-1.0, -6.5, 8.0), F(6.5, 0.0, 8.0), F(9.0, 6.0, 6.0), F(17.0, 8.5, 4.0)]
    # 牌子站在旁邊的積木塔上
    z = 0.0
    for i, (s, c) in enumerate(((1.30, TEAL), (1.12, CORAL), (1.06, MUSTARD), (1.22, SKY))):
        w.add(F.put(m.cube(s, c, i + 20), 3.06, 0.9, z, (0.05, -0.10, 0.13, -0.35)[i]))
        z += s
    rig.cube(h.solid, (-0.62, -0.62, 0), (0.62, 0.62, top), 'rail', F.yaw, F(3.06, 0.9, 0))
    h.sign, h.sign_deck = (F(3.06, 0.9, top), -0.35), True
    return h


def pile(w, F, q, z, color, title, i):
    """一疊書，最上面那本就是球道；底下的大小、方向都差一點"""
    rng = np.random.default_rng(i + 40)
    a, b, c, d = q
    cu, cv = (a + b) / 2, (c + d) / 2
    w.add(F.put(m.book(b - a, d - c, STEP, color, title, i, MUSTARD if color not in (MUSTARD, CORAL) else CREAM, lane=True), cu, cv, z - STEP - 0.004, np.pi))
    names = ['夏天的故事', '怪獸來了', '會飛的船', '一千個為什麼', '廚房大冒險', '月亮掉下來', '小熊過冬', '動物搬家', '海邊的信', '三隻小貓', '森林音樂會', '雲上的學校', '機器人日記', '魔法麵包', '下雨天', '星期八']
    pal = [PLUM, SKY, CREAM, GREEN, '#a8552f', NAVY, CORAL, TEAL]
    # 同一疊的書名和顏色都不重複，相鄰兩疊也錯開
    order, shade = np.random.default_rng(3).permutation(16), rng.permutation(8)
    y, k = z - STEP, 0
    while y > 0.05:
        t = min(y, rng.uniform(0.5, 0.95))
        if y - t < 0.35:
            t = y
        # 歪一點、小一點，但是不能凸出最上面那本：球會從旁邊滾下來
        s, q = rng.uniform(0.90, 1.0, 2), rng.uniform(-0.06, 0.06)
        sc, ss = np.cos(q), abs(np.sin(q))
        bw, bd = min((b - a) * s[0], (b - a - (d - c) * ss) / sc - 0.16), min((d - c) * s[1], (d - c - (b - a) * ss) / sc - 0.06)
        room = np.array([(b - a - bw * sc - bd * ss) / 2 - 0.08, (d - c - bd * sc - bw * ss) / 2 - 0.02])
        off = rng.uniform(-1, 1, 2) * np.clip(room, 0, (0.12, 0.10))
        w.add(F.put(m.book(bw, bd, t - 0.008, pal[shade[k % 8]], names[order[(i * 5 + k) % 16]], int(rng.integers(99)), MUSTARD), cu + off[0], cv + off[1], y - t, np.pi + q))
        y, k = y - t, k + 1


def story(w, h, F, page, s0, q):
    """故事書的書頁和插圖"""
    u0, u1, v0, v1 = q
    rng = np.random.default_rng(5)
    words = []
    for i in range(13):
        if i == 5:
            continue
        x, end = u0 + 0.7, s0 - 0.75 - (1.5 if i in (4, 12) else 0.0)
        while x < end - 0.2:
            l = min(rng.uniform(0.22, 0.75), end - x)
            words.append(rect(x, v0 + 1.0 + i * 0.44, x + l, v0 + 1.055 + i * 0.44))
            x += l + 0.10
    art(h, F, shapely.unary_union(words), page, '#8a7a6b', 0.008, 0.6)
    # 右頁：小島、太陽、海，洞口在島上
    A = (s0 + 0.55, u1 - 0.45, v0 + 0.5, v1 - 0.5)
    frame = rect(A[0], A[2], A[1], A[3])
    art(h, F, frame, page, '#bfe0e2', 0.008, 0.4)
    art(h, F, shapely.unary_union([Point(15.9, 13.3).buffer(1.18, 12), Point(15.2, 13.5).buffer(0.9, 12), Point(16.5, 13.1).buffer(0.75, 12)]).intersection(frame).difference(Point(15.9, 13.3).buffer(lane.CUP_R + 0.02, 14)), page, '#f0d79a', 0.014, 0.35)
    art(h, F, Point(16.4, 9.9).buffer(0.62, 12), page, MUSTARD, 0.014, 0.4)
    art(h, F, shapely.unary_union([shapely.affinity.rotate(rect(17.15, 9.85, 17.5, 9.95), a, origin=(16.4, 9.9)) for a in range(0, 360, 36)]).intersection(frame), page, MUSTARD, 0.014, 0.4)
    wave = [Point(14.4 + i * 0.7, 11.2 + 0.45 * (i % 2)).buffer(0.24, 8).difference(Point(14.4 + i * 0.7, 11.32 + 0.45 * (i % 2)).buffer(0.25, 8)) for i in range(4)]
    art(h, F, shapely.unary_union(wave), page, TEAL, 0.014, 0.3)
    boat = shapely.unary_union([Polygon([(14.35, 9.6), (15.55, 9.6), (15.25, 10.0), (14.65, 10.0)]), rect(14.9, 8.95, 14.97, 9.6)])
    art(h, F, boat, page, RED, 0.014, 0.4)
    # 書的厚度和封面
    t = np.linspace(0, 1, 25)
    u = u0 + (u1 - u0) * t
    for v, s in ((v0, -1), (v1, 1)):
        g = np.stack([np.stack([F(x, v, z) for x, z in zip(u, zz)]) for zz in (page(u, 0) - 0.002, np.full(25, 0.26))])
        part = surface(g, 'painted', np.stack(np.broadcast_arrays(u[None] / 2.4, np.array([[0.0], [0.25]])), -1).reshape(-1, 2), coat('#e9dfc6'))
        if (part.n * F.way(0, s)).sum(-1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        w.add(part.on_vertices())
    for x, s in ((u0, -1), (u1, 1)):
        w.add(F.put(box((-0.02, v0, 0.26), (0.02, v1, float(page(x, 0)) - 0.01), 'painted', coat('#e9dfc6'), 0.004, grain=1), x, 0, 0))
    w.add(F.put(box((u0 - 0.22, v0 - 0.22, 0.0), (u1 + 0.22, v1 + 0.22, 0.26), 'cloth', coat(PLUM, 'cloth'), 0.04), 0, 0, 0))
    # 書籤帶
    p = spline(np.array([F(s0, v0 + 0.3, 0.70), F(s0 + 0.05, v0 - 0.15, 0.72), F(s0 + 0.15, v0 - 0.6, 0.30), F(s0 + 0.55, v0 - 1.6, 0.05), F(s0 + 1.5, v0 - 2.3, 0.04)]), step=0.2)
    d = unit(np.gradient(p, axis=0) * [1, 1, 0])
    side = np.column_stack([d[:, 1], -d[:, 0], 0 * d[:, 0]]) * 0.14
    w.add(m.two_sides(surface(np.stack([p - side, p + side], 1), 'cloth', tint=coat(RED, 'cloth')), 0.9).on_vertices())


# ── 3 賽車軌道 ──
def lip(hole, path, out, up, ring, r=0.045, color=ORANGE, grow=0.10, layer='gloss', snug=0.9):
    """軌道的邊：圓圓的一條，碰撞往外再長一點。`snug`：越小，圓條跟軌道疊得越多（才不會有縫）"""
    k, q = len(path), np.arange(len(path) - 1)
    hole.solid.add(np.vstack([path, path + out * grow]), np.column_stack([q, q + k, q + k + 1, q + 1]), 'rail')
    hole.show.append(tube(path + out * r * snug - up * r * 0.4, r, 7, layer, coat(color, layer), caps=layer).on_vertices())


def backing(h, rings, color=ORANGE, thick=0.05, layer='gloss', k=0.9):
    """軌道的背面：塑膠有厚度，從底下也看得到"""
    n = surface(rings, layer).n.reshape(rings.shape)
    low = surface(rings - n * thick, layer, tint=coat(color, layer, k), flip=True)
    for a, b in curbs._pieces(rings.mean(1)):
        one = surface((rings - n * thick)[a:b], layer, tint=coat(color, layer, k), flip=True)
        h.show.append(curbs.lm(one, b - a, 0.6))
    return low


def tyres(hole, path, out, up, ring, r=0.34, high=0.24):
    """一疊一疊的輪胎：球撞上去就停"""
    hole.curb_solid(path, out, up, ring, 0.72, 0.7, 0.3, 'deep')
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / (2 * r + 0.02))))
    q = (np.arange(n) + 0.5) * s[-1] / n
    tyre = lathe([(0.17, 0.02), (0.30, 0.0), (r, 0.05), (r, high - 0.05), (0.30, high), (0.17, high - 0.02), (0.17, 0.02)], 18, 'clay', coat('#2b2b30', 'clay'))
    for i, (p, o) in enumerate(zip(at(q, path), at(q, out))):
        for j in range(3):
            t = tyre.copy()
            if (i + j) % 3 == 0:
                t.tint = np.broadcast_to(coat(RED if i % 2 else CREAM, 'clay'), t.tint.shape).copy()
            hole.show.append(t.move(*(p + o * (r + 0.02 + 0.02 * ((i * 7 + j * 3) % 5 - 2)) + Z * (j * high - 0.02))).on_vertices())


def booster(color=NAVY, trim=RED):
    """加速站：軌道沿著 +y 從中間穿過去，兩個海綿輪把車夾著送出去"""
    g = []
    for s in (-1, 1):
        g += [slab((min(s * 0.72, s * 1.36), -0.9, -0.14), (max(s * 0.72, s * 1.36), 0.9, 0.86), color, 'gloss', 0.09), tube(np.array([(s * 0.86, 0, 0.10), (s * 0.86, 0, 0.36)]), 0.30, 20, 'clay', coat('#2a2a2d', 'clay'), caps='clay')]
        for y in (-0.45, 0.45):
            g.append(slab((min(s * 1.34, s * 1.40), y - 0.28, 0.16), (max(s * 1.34, s * 1.40), y + 0.28, 0.60), trim, 'gloss', 0.02))
    roof = kit.plate(Polygon([(-1.36, 0.84), (1.36, 0.84), (1.18, 1.30), (0.6, 1.46), (-0.6, 1.46), (-1.18, 1.30)]), -0.9, 0.9, 'gloss', coat(color, 'gloss'), 30)
    bolt = Polygon([(-0.02, 0.24), (0.14, 0.24), (0.05, 0.05), (0.17, 0.05), (-0.09, -0.26), (-0.01, -0.04), (-0.13, -0.04)])
    g += [roof, slab((-1.40, -0.94, 0.78), (1.40, 0.94, 0.88), trim, 'gloss', 0.03), rig.letters('加速', 0.40, 0.916, 0.010, coat(CREAM, 'clay')).move(0, 0, 1.13), rig.letters('加速', 0.40, 0.916, 0.010, coat(CREAM, 'clay')).turn(np.pi).move(0, 0, 1.13)]
    for x in (-0.82, 0.82):
        for t in (0, np.pi):
            g.append(kit.plate(bolt, -0.95, -0.90, 'gloss', coat(MUSTARD, 'gloss')).move(x, 0, 1.10).turn(t))
    return join(g).on_vertices()


def boost(h, w, F, u, v, yaw=0.0, z=0.0, push=46.0, limit=11.0, half=0.9, color=NAVY, trim=RED):
    """加速站：推的區域、房子、地上的箭頭。`yaw`：從 +v 轉幾弧度"""
    d = F.way(-np.sin(yaw), np.cos(yaw))
    h.zones.append(dict(kind='push', shape='box', at=F(u, v, z + 0.12), half=(0.62, half, 0.40), yaw=F.yaw + yaw, push=tuple(d * push), limit=limit))
    w.add(F.put(booster(color, trim), u, v, z, yaw))
    for s in (-1, 1):
        rig.cube(h.solid, (min(s * 0.70, s * 1.36), -0.9, -0.1), (max(s * 0.70, s * 1.36), 0.9, 0.9), 'rail', F.yaw + yaw, F(u, v, z))
    roof = np.array([(x, y, k) for x, k in ((-1.40, 0.80), (1.40, 0.80), (-1.36, 0.88), (1.36, 0.88), (-1.18, 1.30), (1.18, 1.30), (-0.6, 1.46), (0.6, 1.46)) for y in (-0.94, 0.94)])
    rig.hull(h.solid, roof @ kit.rot(F.yaw + yaw).T + F(u, v, z), 'rail')


def chevrons(h, F, u, v, z, n=3, yaw=0.0, color=CREAM, wide=0.26, gap=0.44, lift=0.006):
    """地上的箭頭"""
    one = Polygon([(-wide, -0.16), (0, 0.06), (wide, -0.16), (wide, 0.0), (0, 0.22), (-wide, 0.0)])
    shape = shapely.unary_union([shapely.affinity.translate(one, 0, i * gap) for i in range(n)])
    art(h, F, shapely.affinity.translate(shapely.affinity.rotate(shape, np.degrees(yaw), origin=(0, 0)), u, v), z, color, lift, layer='gloss')


def h3(w):
    """加速、翻一圈、傾斜的大彎，最後飛過停好的車"""
    h = Hole(w, '賽車軌道', 3, TURF)
    F = Frame(9.6, -20.0, 0.16, np.pi / 2)
    h.tee = F(0, 0)
    sec = lambda wide, t: gutter_section(wide, 0.24, 0.55, 5)
    first = lambda wide, t: gutter_section(wide, 0.04 + 0.20 * float(smooth(0, 0.32, t)), 0.55, 5)
    paint = dict(look='gloss', tint=coat(ORANGE, 'gloss'), left='lip', right='lip', ground=False)
    L, dx, r = 10.6, -1.55, 1.6
    a = h.strip(F.pts([(0, 1.1), (0, 4.2), (0, L)]), ((0, 2.1), (0.34, 1.2), (1, 1.2)), 'wood', section=first, **paint)
    pad(h, F, 0, 0, 2.7, 2.2, [a.start], edge='blocks', ground=False)
    boost(h, w, F, 0, 6.6, limit=11.4)
    chevrons(h, F, 0, 3.6, 0.0, 3)
    # 翻一圈，順便往旁邊讓一條軌道
    n = 46
    th = np.linspace(0, 2 * np.pi, n)
    sh = dx * (th - np.sin(th)) / (2 * np.pi)
    c = np.array([F(s, L + r * np.sin(t), r * (1 - np.cos(t))) for s, t in zip(sh, th)])
    d = unit(np.gradient(c, axis=0))
    d[[0, -1]] = F.way(0, 1)
    up = np.array([F.way(0, -np.sin(t), np.cos(t)) for t in th])
    right = unit(np.cross(d, up))
    up = np.cross(right, d)
    x, z = sec(1.2, 0)
    rings = c[:, None] + right[:, None] * x[None, :, None] + up[:, None] * z[None, :, None]
    rings[0] = a.end
    lo = lane.Strip(rings, 'wood', 'lip', 'lip', coat(ORANGE, 'gloss'), kit.chart(), 0)
    lo.look = 'gloss'
    h.add_strip(lo, False)
    R, vc = 5.0, 14.8
    p = np.linspace(0, np.pi, 11)
    arc = [(dx - R + R * np.cos(q), vc + R * np.sin(q), 0.85 * float(smooth(0, 1.2, q))) for q in p]
    b = h.strip(F.pts([(dx, L), (dx, L + 2.2), *arc]), 1.2, 'wood', bank=((0, 0), (0.18, 0), (0.42, -36), (0.80, -36), (1, 0)), section=sec, start=lo.end, **paint)
    ue = dx - 2 * R
    e = h.strip(F.pts([(ue, vc, 0.85), (ue, vc - 2.0, 0.85), (ue, vc - 4.0, 0.88), (ue, vc - 5.4, 1.12), (ue, vc - 6.6, 1.52)]), 1.2, 'wood', section=sec, start=b.end, **paint)
    boost(h, w, F, ue, vc - 1.9, np.pi, 0.85, limit=8.6, color=RED, trim=NAVY)
    for s_ in (a, lo, b, e):
        backing(h, s_.rings)
    # 支架：一根一根的積木
    for s_, first_, every in ((b, 5.2, 2.5), (e, 0.4, 2.1)):
        g = s_.rings
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g.mean(1), axis=0), axis=1))]
        for i, q in enumerate(np.arange(first_, s[-1] - 0.2, every)):
            k = int(np.searchsorted(s, q))
            z = float(g[k, :, 2].min()) - 0.05
            if z > 0.25:
                w.add(m.post(0.24, z, BRIGHT[i % 6], 18).move(*g[k, len(g[k]) // 2, :2], 0))
    # 翻圈的架子
    for s_ in (-1, 1):
        o = F(dx / 2 + s_ * 1.72, L, -0.16)
        w.add(tube(np.array([o + F.way(0, -1.5), o + F.way(-s_ * 0.55, 0) + Z * 3.55]), 0.09, 10, 'gloss', coat(NAVY, 'gloss')).on_vertices(), tube(np.array([o + F.way(0, 1.5), o + F.way(-s_ * 0.55, 0) + Z * 3.55]), 0.09, 10, 'gloss', coat(NAVY, 'gloss')).on_vertices())
    w.add(tube(np.array([F(dx / 2 - 1.3, L, 3.36), F(dx / 2 + 1.3, L, 3.36)]), 0.09, 10, 'gloss', coat(NAVY, 'gloss'), caps='gloss').on_vertices(), F.put(m.kit.plate(star(0.62), -0.08, 0.08, 'gloss', coat(MUSTARD, 'gloss')).on_vertices(), dx / 2, L, 4.05))
    # 停好的車
    v1 = vc - 6.6
    for i, (color, num) in enumerate(((TEAL, 4), (MUSTARD, 8), (RED, 1))):
        v = v1 - 0.72 - i * 1.04
        car = F.put(m.racer(color, num), ue, v, -0.16, np.pi / 2)
        w.add(car)
        for lo, hi in ((0.0, 0.50), (0.42, 1.2)):           # 車身和駕駛艙分開包，才貼得住
            rig.hull(h.solid, car.p[(car.p[:, 2] >= lo) & (car.p[:, 2] <= hi)], 'rail', 80)
    # 終點
    v2, G = v1 - 3.5, 0.34
    green = Polygon([(ue - 3.3, v2), (ue + 3.3, v2), (ue + 3.3, v2 - 8.6), (ue + 2.0, v2 - 9.8), (ue - 2.0, v2 - 9.8), (ue - 3.3, v2 - 8.6)])

    def edge(x, y):
        u, v = F.back(x, y)
        return 'flush' if v > v2 - 0.03 else 'tyres' if v < v2 - 8.7 else 'kerb'
    cup = (ue + 1.35, v2 - 7.9)
    h.patch(F.shape(green), F.o[2] + G, cup=tuple(F(*cup)[:2]), edge=edge, fillet=0, ground=False)
    k = 0.42
    row = [rect(ue - 3.25 + i * k, v2 - 1.9 - j * k, ue - 3.25 + (i + 1) * k, v2 - 1.9 - (j - 1) * k) for i in range(15) for j in range(3) if (i + j) % 2 == 0]
    band = rect(ue - 3.25, v2 - 1.9 - 2 * k, ue - 3.25 + 15 * k, v2 - 1.9 + k)
    art(h, F, band, G, CREAM, 0.010)
    art(h, F, shapely.unary_union([q.buffer(-0.002) for q in row]), G, '#26282d', 0.016)
    podium(w, F, ue - 1.6, v2 - 11.6, -0.16, 0.0)
    stands(w, F, ue - 5.4, v2 - 4.4, -0.16, np.pi / 2)
    h.guide = [h.tee, F(0, 4.0), F(0, 8.6), F(dx / 2, L + 1.5, 1.6), F(dx / 2, L, 3.1), F(dx / 2, L - 1.5, 1.6), F(dx, L + 1.2), *[F(*q) for q in arc[1::2]], F(ue, vc - 3.6, 0.9), F(ue, v1, 1.5), F(ue, v2 - 1.2, G), F(*cup, G)]
    h.fly = [F(3.4, -3.6, 3.6), F(4.4, 7.0, 4.2), F(-3.2, 8.4, 5.6), F(-5.6, 9.0, 5.0), F(ue + 4.6, v1 + 1.0, 4.2), F(ue - 2.6, v2 - 3.0, 3.4)]
    h.sign = F(2.2, 0.1), 0.35
    return h


def podium(w, F, u, v, z, yaw):
    """頒獎台：三個小人和獎盃"""
    g = []
    for x, h, n, c in ((0, 0.95, '1', MUSTARD), (-1.1, 0.68, '2', CREAM), (1.1, 0.45, '3', CORAL)):
        g += [slab((x - 0.54, -0.5, 0), (x + 0.54, 0.5, h), c, bevel=0.05), rig.letters(n, 0.36, 0.505, 0.014, coat(NAVY, 'clay')).move(x, 0, h * 0.52)]
    g += [m.peg(RED, 'cap').move(0, 0, 0.95), m.peg(TEAL, 'hair').move(-1.1, 0, 0.68), m.peg(SKY, 'cap', skin='#c98d62').move(1.1, 0, 0.45)]
    gold = coat('#e0b03c', 'gloss')
    g.append(join([lathe([(0, 0), (0.14, 0), (0.12, 0.05), (0.035, 0.09), (0.035, 0.17), (0.10, 0.24), (0.15, 0.36), (0.16, 0.46), (0.14, 0.46), (0.08, 0.28), (0, 0.24)], 18, 'gloss', gold)]).move(0.02, -0.34, 0.95))
    w.add(F.put(kit.finer(join(g), 1.2).on_vertices(), u, v, z, yaw))


def stands(w, F, u, v, z, yaw, long=6.4, rows=3, seed=4):
    """看台：小人坐成一排一排，朝 -y（局部）"""
    rng = np.random.default_rng(seed)
    g = []
    for r in range(rows):
        g.append(slab((-long / 2, r * 0.85, 0), (long / 2, (r + 1) * 0.85, 0.42 * (r + 1)), (NAVY, CREAM)[r % 2], bevel=0.04))
        for x in np.arange(-long / 2 + 0.45, long / 2 - 0.2, 0.78):
            if rng.random() < 0.72:
                g.append(m.peg(BRIGHT[rng.integers(6)], (None, 'cap', 'hair', MUSTARD)[rng.integers(4)], ('#eebf95', '#c98d62', '#8a5a3c')[rng.integers(3)], rng.uniform(0.82, 1.0), lite=True).turn(rng.uniform(-0.4, 0.4)).move(x + rng.uniform(-0.1, 0.1), r * 0.85 + 0.42, 0.42 * (r + 1)))
    w.add(F.put(kit.finer(join(g), 1.6).on_vertices(), u, v, z, yaw))


# ── 4 小火車 ──
def rail_ring(cx, cy, hx, hy, r, z, step=0.45):
    """圓角長方形的鐵軌，逆時針一圈"""
    q = shapely.geometry.polygon.orient(rect(cx - hx + r, cy - hy + r, cx + hx - r, cy + hy - r).buffer(r, quad_segs=14)).exterior
    n = int(q.length / step)
    p = np.array([q.interpolate(i / n, True).coords[0] for i in range(n)])
    return np.column_stack([p, np.full(n, z)]), q.length


def rail_board(path, wide=1.1, high=0.26, color=BEECH, seed=0):
    """木頭軌道：一片一片接起來，上面兩條溝。`path`：中心線（上緣）"""
    d = unit(np.gradient(path, axis=0) * [1, 1, 0])
    side = np.column_stack([d[:, 1], -d[:, 0], 0 * d[:, 0]])
    h = wide / 2
    prof = np.array([(-h, -high), (-h, -0.05), (-h + 0.03, 0), (-0.42, 0), (-0.42, -0.045), (-0.30, -0.045), (-0.30, 0), (0.30, 0), (0.30, -0.045), (0.42, -0.045), (0.42, 0), (h - 0.03, 0), (h, -0.05), (h, -high)])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    rng = np.random.default_rng(seed)
    out, a = [], 0.0
    while a < s[-1] - 0.05:
        b = min(a + 4.0, s[-1])
        b = s[-1] if s[-1] - b < 1.2 else b
        t = np.linspace(a + 0.006, b - 0.006, max(2, int((b - a) / 0.42) + 1))
        at = lambda g: np.stack([np.interp(t, s, g[:, i]) for i in range(3)], -1)
        c, sd = at(path), unit(at(side))
        tint = coat(color) * rng.uniform(0.93, 1.06)
        for i in range(len(prof) - 1):
            g = np.stack([c + sd * prof[j][0] + Z * prof[j][1] for j in (i, i + 1)], 1)
            deep = prof[i][1] < -0.04 and prof[i + 1][1] < -0.04 and abs(prof[i][0]) < h - 0.01
            uv = np.stack(np.broadcast_arrays((t / 2.6)[:, None], np.array([prof[i][0], prof[i + 1][0]])[None] / 1.3 + seed * 0.37), -1).reshape(-1, 2)
            part = surface(g, 'painted', uv, tint * (0.42 if deep else 1.0))
            if i in (2, 6, 10) and part.n[:, 2].mean() < 0 or i in (0, 1) and (part.n * sd.mean(0)).sum(-1).mean() > 0 or i in (11, 12) and (part.n * sd.mean(0)).sum(-1).mean() < 0 or deep and part.n[:, 2].mean() < 0:
                part.f, part.n = part.f[:, ::-1], -part.n
            out.append(part)
        # 接頭：一個圓榫
        if b < s[-1] - 0.05:
            q = c[-1]
            dd = d[min(int(np.searchsorted(s, b)), len(d) - 1)]
            out.append(lay(shapely.unary_union([Point(q[0] - dd[0] * 0.24, q[1] - dd[1] * 0.24).buffer(0.13, 6), LineString([q[:2], q[:2] - dd[:2] * 0.2]).buffer(0.05)]), float(q[2]), '#8a6238', 0.004))
        a = b
    return join(out).project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=1.0, fat=0.12)


def toy_tree(s=1.0, color=GREEN, kind=0):
    if kind == 0:
        return join([m.post(0.13, 0.6, OAK, 12), m.cone(0.62, 1.0, color, 20).move(0, 0, 0.5), m.cone(0.48, 0.85, color, 20).move(0, 0, 1.05), m.cone(0.33, 0.7, color, 20).move(0, 0, 1.55)]).scale(s).on_vertices()
    p, f = kit.ico(3)
    return join([m.post(0.12, 0.9, OAK, 12), mesh(p * [0.62, 0.62, 0.72] + V(0, 0, 1.45), f, 'painted', 180, coat(color))]).scale(s).on_vertices()


def toy_house(color=CREAM, roof=RED, w_=1.7, d=1.5, h=1.3, seed=0):
    g = [slab((-w_ / 2, -d / 2, 0), (w_ / 2, d / 2, h), color, bevel=0.05, seed=seed), m.wedge(w_ + 0.3, d + 0.3, 0.85, roof).move(0, 0, h), slab((0.3, 0.1, h + 0.3), (0.55, 0.35, h + 1.0), BEECH, bevel=0.03)]
    g += [slab((-0.20, -d / 2 - 0.03, 0), (0.20, -d / 2 + 0.05, 0.78), TEAL, bevel=0.02), m.pane(0.36, 0.36, (-0.55, -d / 2, 0.80), -2), m.pane(0.36, 0.36, (0.55, -d / 2, 0.80), -2)]
    return join(g).on_vertices()


def crossing_sign(h=2.2):
    """平交道的叉叉牌子，朝 -y"""
    g = [m.post(0.09, h, CREAM, 12), m.post(0.17, 0.16, NAVY, 14)]
    for a in (0.6, -0.6):
        g.append(kit.plate(rect(-0.72, -0.10, 0.72, 0.10), -0.05, 0.0, 'painted', coat(CREAM), 30).turn(a, 1).move(0, -0.10 - 0.05 * (a > 0), h - 0.2))
        g += [kit.plate(rect(s * 0.46 - 0.13, -0.10, s * 0.46 + 0.13, 0.10), -0.056, -0.05, 'painted', coat(RED), 30).turn(a, 1).move(0, -0.10 - 0.05 * (a > 0), h - 0.2) for s in (-1, 1)]
    g.append(slab((-0.42, -0.10, h - 1.05), (0.42, 0.02, h - 0.75), NAVY, bevel=0.03))
    for x in (-0.22, 0.22):
        g.append(lathe([(0, 0), (0.10, 0), (0.12, 0.03), (0.09, 0.05), (0, 0.06)], 14, 'gloss', coat(RED, 'gloss')).turn(np.pi / 2, 0).move(x, -0.10, h - 0.90))
    return join(g).on_vertices()


def station():
    """積木車站：月台、鐘、站牌；正面朝 -y"""
    g = [slab((-3.4, -1.9, 0), (3.4, 1.4, 0.30), BEECH, bevel=0.05), slab((-2.6, -0.5, 0.30), (2.6, 1.2, 2.2), CREAM, bevel=0.06), m.wedge(5.7, 2.2, 1.2, TEAL).move(0, 0.35, 2.2)]
    g += [slab((-0.75, -0.8, 0.30), (0.75, 0.3, 3.0), CORAL, bevel=0.05), m.wedge(1.9, 1.4, 0.9, NAVY).move(0, -0.25, 3.0), m.clock(0.42).move(0, -0.80, 2.45), m.arch(1.0, 1.3, 0.1, 0.36, NAVY, 0.80).move(0, -0.82, 0.30)]
    for x in (-1.95, -1.25, 1.25, 1.95):
        g.append(m.pane(0.42, 0.62, (x, -0.5, 1.25), -2))
    for x in (-3.0, 3.0):
        g += [m.post(0.11, 1.9, RED, 12).move(x, -1.5, 0.30)]
    g += [slab((-3.4, -1.9, 2.2), (-0.85, -0.45, 2.34), RED, bevel=0.03), slab((0.85, -1.9, 2.2), (3.4, -0.45, 2.34), RED, bevel=0.03)]
    g += [slab((1.35, -1.0, 1.60), (2.65, -0.9, 2.0), NAVY, bevel=0.02), rig.letters('彈珠站', 0.28, 1.005, 0.006, coat(CREAM, 'clay')).move(2.0, 0, 1.80)]
    g += [m.peg(SKY, 'cap').move(-1.6, -1.3, 0.30), m.peg(CORAL, 'hair').move(-2.2, -1.2, 0.30), m.peg(MUSTARD, NAVY, '#c98d62').move(2.6, -1.4, 0.30), m.cube(0.36, OAK, 1).move(-2.75, -1.2, 0.30)]
    return kit.finer(join(g), 1.6).on_vertices()


def h4(w):
    """小火車繞著圈跑，球道要穿過鐵軌兩次"""
    h = Hole(w, '小火車', 3, TURF)
    F = Frame(26.6, 17.6, 0.26, 0.0)
    h.tee = F(0, 0)
    track, long = rail_ring(24.0, 28.5, 9.0, 7.0, 4.5, 0.26)
    W, j = 2.6, 0.66
    y0, x0 = 21.5, 15.0
    v0 = y0 - F.o[1]
    a = h.strip(F.pts([(0, 1.1), (0, v0 - j)]), W, left='blocks', right='blocks', ground=False)
    pad(h, F, 0, 0, 2.9, 2.2, [a.start], edge='blocks', ground=False)
    plate = dict(mat='wood', look='wood', tint=coat(BEECH, 'wood') * 0.92, left='bare', right='bare', ground=False)
    x1 = h.strip(F.pts([(0, v0 - j), (0, v0 + j)]), W, after=a, **plate)
    ve = 28.5 - F.o[1]
    ue = x0 - F.o[0]
    b = h.strip(F.pts([(0, v0 + j), (0, v0 + 2.0), (-0.9, ve - 1.9), (-3.2, ve - 0.2), (-6.0, ve), (ue + j, ve)]), W, after=x1, left='blocks', right='blocks', ground=False)
    x2 = h.strip(F.pts([(ue + j, ve), (ue - j, ve)]), W, after=b, **plate)
    c = h.strip(F.pts([(ue - j, ve), (ue - 2.2, ve, 0.20)]), W, after=x2, left='blocks', right='blocks', ground=False)
    ug = ue - 2.2
    green = Polygon([(ug, ve - 1.3), (ug, ve - 2.4), (ug - 0.8, ve - 3.1), (ug - 4.6, ve - 3.1), (ug - 5.6, ve - 2.0), (ug - 5.6, ve + 1.6), (ug - 4.8, ve + 2.4), (ug - 0.8, ve + 2.4), (ug, ve + 1.7), (ug, ve + 1.3)])
    cup = (ug - 4.1, ve - 1.5)
    h.patch(F.shape(green), F.o[2] + 0.20, gates=[c.end], cup=tuple(F(*cup)[:2]), edge='blocks', fillet=0, ground=False)
    # 鐵軌：兩段，讓開球道
    p = np.vstack([track, track[:1]])
    ring = LineString(p[:, :2])
    lane_shape = shapely.unary_union([rect(F.o[0] - W / 2, y0 - 2, F.o[0] + W / 2, y0 + 2), rect(x0 - 2, 28.5 - W / 2, x0 + 2, 28.5 + W / 2)])
    left = ring.difference(lane_shape)
    parts = linemerge(left)
    for i, q in enumerate(getattr(parts, 'geoms', [parts])):
        n = max(3, int(q.length / 0.45))
        pts = np.array([q.interpolate(k / n, True).coords[0] for k in range(n + 1)])
        pts = np.column_stack([pts, np.full(n + 1, 0.26)])
        d = unit(np.gradient(pts, axis=0))
        s = np.column_stack([d[:, 1], -d[:, 0], 0 * d[:, 0]]) * 0.55
        st = lane.Strip(np.stack([pts - s, pts, pts + s], 1), 'wood', 'ledge', 'ledge', None, kit.chart(), 0)
        st.look = 'none'
        h.add_strip(st, False)
        h.show.append(rail_board(pts, seed=i))
    # 平交道上的兩條軌
    for o, way in ((V(F.o[0], y0, 0.26), V(1, 0, 0)), (V(x0, 28.5, 0.26), V(0, 1, 0))):
        n = V(-way[1], way[0], 0)
        for s in (-0.36, 0.36):
            q = o + n * s
            h.show.append(flat_on(lay(LineString([q[:2] - way[:2] * W / 2, q[:2] + way[:2] * W / 2]).buffer(0.06, cap_style='flat'), 0.26, '#6b4a2c', 0.006)))
    # 火車
    T = 15.0
    cars = [m.loco(RED, TEAL), m.wagon('people', MUSTARD), m.wagon('giraffe', SKY), m.wagon('logs', GREEN), m.wagon('blocks', CORAL), m.wagon('caboose', RED)]
    o = track[0]
    for i, car in enumerate(cars):
        s = lane.Solid()
        car = car.move(*o)
        z = car.p[:, 2] - o[2]
        # 照著車身的輪廓直直往上：底盤一層、車廂一層
        rig.prism(s, car.p[z < 0.60], o[2] + 0.03, o[2] + 0.60)
        rig.prism(s, car.p[z > 0.52], o[2] + 0.50, o[2] + min(1.35, float(z.max())))
        h.movers.append(dict(kind='track', axis=(0, 0, 1), origin=o, period=T, phase=-i * 2.13 / long, track=track, solid=rig.pack(s), show=[car], light=[V(24, 24, 1.2)]))
    w.marks.append(dict(kind='train', at=o, hole=3, mover=0, size=3.0, beat=('toot', 15.0, 0.55, 0.5)))
    # 小鎮
    items = [(crossing_sign(), 24.7, 20.2, 0.0), (crossing_sign(), 28.5, 22.9, np.pi), (crossing_sign(), 16.4, 26.5, np.pi / 2), (crossing_sign(), 13.6, 30.6, -np.pi / 2), (station(), 10.4, 34.4, 0.0), (kit.thin(m.dino(0.78), 0.5), 28.6, 28.8, 0.7), (toy_house(CREAM, RED), 19.0, 32.6, 0.2), (toy_house(CORAL, NAVY, seed=1), 21.6, 33.2, -0.1), (toy_house(SKY, MUSTARD, 1.5, 1.4, 1.6, 2), 23.8, 32.9, 0.1)]
    items += [(toy_tree(s, c, k), x, y, 0.0) for x, y, s, c, k in ((17.2, 31.6, 1.0, GREEN, 0), (18.0, 24.4, 1.1, '#5f8f4a', 0), (19.3, 23.6, 0.9, GREEN, 1), (20.8, 24.2, 1.0, '#8bb04e', 0), (24.6, 31.0, 0.9, GREEN, 1), (30.8, 32.6, 1.1, GREEN, 0), (31.0, 25.0, 1.0, '#5f8f4a', 1), (29.8, 23.6, 0.9, GREEN, 0), (13.0, 20.0, 1.1, GREEN, 0), (11.9, 21.2, 0.9, '#8bb04e', 1), (33.9, 36.6, 1.2, GREEN, 0), (14.0, 37.0, 1.1, '#5f8f4a', 0), (22.4, 24.6, 0.8, GREEN, 1))]
    items += [(m.giraffe(1.5), 21.0, 30.7, -2.4), (m.peg(TEAL, 'hair'), 22.9, 31.2, 0.5), (m.peg(CORAL, 'cap'), 20.3, 31.4, -0.4)]
    stand(w, items)
    h.guide = [h.tee, F(0, 3.4), F(0, 5.6), F(-0.9, ve - 1.9), F(-3.2, ve - 0.2), F(-6.0, ve), F(ue - 1.4, ve), F(*cup, 0.20)]
    h.fly = [F(5.4, -2.4, 4.0), F(5.0, 7.6, 5.2), F(-4.0, 6.0, 4.6), F(ue - 0.6, ve - 4.6, 3.4)]
    h.sign = F(-2.3, 0.2), 0.35
    return h


# ── 5 木琴 ──
def drum(r=3.6, high=2.2, a=RED, b=CREAM):
    """小鼓：鼓身、繩子、金色的箍"""
    g = [lathe([(r, z) for z in (0.12, 0.30, 0.55, high * 0.5, high - 0.55, high - 0.30, high - 0.12)], 56, 'gloss', coat(a, 'gloss'))]
    for z in (0.0, high - 0.26):
        g.append(lathe([(r - 0.10, z), (r + 0.10, z), (r + 0.13, z + 0.04), (r + 0.13, z + 0.22), (r + 0.10, z + 0.26), (r - 0.10, z + 0.26)], 56, 'gloss', coat(MUSTARD, 'gloss')))
    n = 14
    t = np.arange(2 * n + 1) * np.pi / n
    zz = np.where(np.arange(2 * n + 1) % 2 == 0, 0.24, high - 0.26)
    p = []
    for i in range(2 * n):
        k = np.linspace(0, 1, 6, endpoint=False)
        ang = t[i] + (t[i + 1] - t[i]) * k
        p.append(np.column_stack([np.cos(ang) * (r + 0.05), np.sin(ang) * (r + 0.05), zz[i] + (zz[i + 1] - zz[i]) * k]))
    g.append(tube(np.vstack([*p, p[0][:1]]), 0.045, 6, 'cloth', coat(b, 'cloth'), caps=None))
    for i in range(0, 2 * n, 2):
        g.append(slab((-0.10, -0.05, 0), (0.10, 0.05, 0.30), '#8c5f34', 'cloth', 0.02).move(0, -(r + 0.07), high * 0.5).turn(t[i] + np.pi / n / 2 + np.pi / 2))
    return join(g).on_vertices()


def h5(w):
    """在床上：球一格一格跳上木琴，每一格一個音，跳到鼓面上"""
    h = Hole(w, '木琴', 3, TURF)
    F = Frame(-24.2, 31.6, 7.36, -np.pi / 2)
    h.tee = F(0, 0, 0.45)
    N, P0, PITCH, D, UP, LOW = 8, 5.62, 1.15, 1.02, 0.19, 0.655
    a = h.strip(F.pts([(0, 1.1, 0.45), (0, 3.6, 0.45), (0, 4.5, 0.48), (0, 5.62, 0.69)]), 2.7, left='pencils', right='pencils', ground=False, under=('painted', 0.40))
    pad(h, F, 0, 0, 2.9, 2.2, [a.start], z=F.o[2] + 0.45, edge='pencils', ground=False)
    w.add(F.put(slab((-1.45, -1.1, 0.05), (1.45, 1.1, 0.444), CREAM, bevel=0.03), 0, 0, 0))
    rig.cube(h.solid, (-1.45, -1.1, -0.1), (1.45, 1.1, 0.42), 'rail', F.yaw, F.o)
    rig.slab(h.solid, a, 0.40)
    wide = lambda v: 3.9 - 1.2 * (v - P0) / (N * PITCH)
    tilt = np.radians(4)
    # 大調音階
    notes = (0, 2, 4, 5, 7, 9, 11, 12)
    for i in range(N):
        v = P0 + (i + 0.5) * PITCH
        z = LOW + i * UP
        W = wide(v)
        half = D / 2 * np.cos(tilt)
        q = np.array([F(-W / 2, v - half, z - np.sin(tilt) * D / 2), F(W / 2, v - half, z - np.sin(tilt) * D / 2), F(W / 2, v + half, z + np.sin(tilt) * D / 2), F(-W / 2, v + half, z + np.sin(tilt) * D / 2)])
        h.pieces.append((q, np.array([[0, 1, 2, 3]]), 'key', {}))
        h.outlines.append((Polygon(q[:, :2]), q, False))

        w.add(F.put(m.key(W, D, 0.26, m.RAINBOW[i], i + 1).turn(tilt, 0), 0, v, z))
        w.marks.append(dict(kind='note', at=F(0, v, z), size=notes[i]))
    v1 = P0 + N * PITCH
    z0, z1 = LOW - 0.30, LOW + (N - 1) * UP - 0.30
    for s in (-1, 1):
        p, q = F(s * (wide(P0) / 2 - 0.34), P0 - 0.25, z0 - UP * 0.7), F(s * (wide(v1) / 2 - 0.34), v1 + 0.10, z1 + UP * 0.6)
        w.add(kit.beam(p, q, 0.22, 0.30, 1, base=coat(BEECH, 'wood'), bevel=0.04, wobble=0))
        for i in range(N):
            v = P0 + (i + 0.5) * PITCH
            u = s * (wide(v) / 2 - 0.34)
            w.add(F.put(slab((-0.10, -0.12, 0), (0.10, 0.12, 0.10), RED, 'cloth', 0.02).on_vertices(), u, v, LOW + i * UP - 0.36))
        for v in (P0 + 1.4, P0 + 4.8, v1 - 0.4):
            top = z0 + (z1 - z0) * (v - P0) / (v1 - P0) - 0.10
            if top > 0.2:
                w.add(F.put(m.post(0.16, top + 0.12, (MUSTARD, TEAL)[s > 0], 16), s * (wide(v) / 2 - 0.34), v, -0.12))
    for v, l in ((P0 - 0.2, wide(P0) - 0.6), (v1 + 0.02, wide(v1) - 0.6)):
        top = z0 + (z1 - z0) * (v - P0) / (v1 - P0) - 0.12
        w.add(F.put(slab((-l / 2, -0.12, 0), (l / 2, 0.12, 0.24), BEECH, 'wood', 0.04), 0, v, top))
        rig.cube(h.solid, (-l / 2, -0.12, 0), (l / 2, 0.12, 0.24), 'rail', F.yaw, F(0, v, top))
    # 太慢的球不會在同一格一直跳：輕輕往前帶
    h.zones.append(dict(kind='push', shape='box', at=F(0, (P0 + v1) / 2, LOW + 1.6), half=(2.2, (v1 - P0) / 2, 1.9), yaw=F.yaw, push=tuple(F.way(0, 1.6, 0)), limit=2.2))
    # 扶手：彩色的柱子拉兩條繩子，球不會從旁邊掉下去
    for s in (-1, 1):
        at = lambda v, k: F(s * (wide(max(v, P0)) / 2 + 0.10), v, LOW + max(0.0, v - P0) / PITCH * UP - 0.10 + k)
        vs = [P0 - 1.9, *(P0 + i * PITCH for i in range(N + 1))]
        rows = np.array([[at(v, k) for v in vs] for k in (-0.2, 1.05)])
        n = len(vs)
        k = np.arange(n - 1)
        for f in (np.column_stack([k, k + 1, k + n + 1, k + n]), np.column_stack([k + n, k + n + 1, k + 1, k])):
            h.solid.add(rows.reshape(-1, 3), f, 'rail')
        off = F.way(s * 0.06, 0)          # 柱子站在碰撞的外面一點，球貼著繩子滾才不會陷進去
        for i, v in enumerate(vs):
            foot = at(v, -0.20) + off
            w.add(kit.finer(m.post(0.055, 1.22, BRIGHT[i % 6], 10, 'painted', 0.02), 0.3).move(*(at(v, -0.24) + off)), mesh(kit.ico(1)[0] * 0.09 + at(v, 1.02) + off, kit.ico(1)[1], 'painted', 180, coat(BRIGHT[(i + 3) % 6])).on_vertices(),
                  tube(np.array([foot, foot - F.way(s * 0.52, 0)]), 0.035, 7, 'painted', coat(BEECH)).on_vertices())
        for v in (vs[0], vs[-1]):
            rig.rod(h.solid, at(v, -0.24) + off, at(v, 1.10) + off, 0.075, 'rail', 8)
        for z in (0.42, 0.82):
            line = np.vstack([[at(a + (b - a) * t, z - 0.10 * np.sin(np.pi * t)) + off for t in np.linspace(0, 1, 6, endpoint=False)] for a, b in zip(vs[:-1], vs[1:])] + [[at(vs[-1], z) + off]])
            w.add(tube(line, 0.026, 6, 'cloth', coat(CREAM, 'cloth'), caps=None).on_vertices())
    # 鼓
    R, Zd = 3.6, LOW + N * UP + 0.02
    vd = v1 + R + 0.13                # 鼓的箍要整圈在木板後面，不能壓到最後一格琴鍵
    head = Point(0, 0).buffer(R, 24)
    # 鼓的前緣是圓的：接一塊直的木板，球從最後一格琴鍵過來才不會掉進縫裡
    disc = shapely.affinity.translate(head, 0, vd).union(rect(-1.4, v1 + 0.02, 1.4, v1 + 0.8)).intersection(rect(-9, v1 + 0.02, 9, 99))
    w.add(F.put(slab((-1.42, v1 + 0.01, -0.22), (1.42, v1 + 0.50, -0.012), OAK, 'wood', 0.03).on_vertices(), 0, 0, Zd))
    cup = (0.95, vd + 0.7)

    def edge(x, y):
        u, v = F.back(x, y)
        return 'ledge' if v < v1 + 0.6 else 'hoop'
    h.patch(F.shape(disc), F.o[2] + Zd, 'wood', cup=tuple(F(*cup)[:2]), edge=edge, fillet=0, ground=False, look='painted', tint=coat('#f3e6cb'))
    w.add(F.put(drum(R - 0.02, Zd + 0.16), 0, vd, -0.16))
    for r0, r1, c in ((2.62, 2.74, RED), (0.0, 0.0, RED)):
        if r1:
            art(h, F, Point(0, vd).buffer(r1, 32).difference(Point(0, vd).buffer(r0, 32)), Zd, c, 0.008)
    art(h, F, shapely.affinity.translate(star(1.5), -0.7, vd - 0.4).difference(Point(*cup).buffer(0.4)), Zd, TEAL, 0.008)
    # 後面一排靠墊：跳太遠會被接住
    s = h.solid
    ang = np.linspace(-1.35, 1.35, 9)
    arc = np.array([F(np.sin(q) * (R + 0.42), vd + np.cos(q) * (R + 0.42), -0.2) for q in ang])
    k = np.arange(8)
    s.add(np.vstack([arc, arc + Z * (Zd + 2.1)]), np.column_stack([k, k + 1, k + 10, k + 9]), 'deep')
    s.add(np.vstack([arc, arc + Z * (Zd + 2.1)]), np.column_stack([k + 9, k + 10, k + 1, k]), 'deep')
    for q, c, i in ((-1.12, SKY, 1), (-0.40, MUSTARD, 2), (0.36, CORAL, 3), (1.08, TEAL, 4)):
        pil = m.cushion(3.1, 3.7, 1.25, c, i).turn(np.pi / 2 - 0.10, 0)
        w.add(F.put(pil, np.sin(q) * (R + 1.05), vd + np.cos(q) * (R + 1.05), 1.72, -q))
    # 掉到床上就出界
    h.guide = [h.tee, F(0, 3.6, 0.45), F(0, 5.3, 0.64), *[F(0, P0 + (i + 0.5) * PITCH, LOW + i * UP) for i in (1, 3, 5, 7)], F(0.2, vd - 2.6, Zd), F(*cup, Zd)]
    h.fly = [F(4.2, -3.2, 3.4), F(5.4, 4.6, 4.4), F(4.6, 10.6, 4.8), F(3.0, vd - 4.4, Zd + 2.4)]
    h.sign, h.sign_deck = (F(-2.4, 0.3, 0.12), 0.35), True
    for x, y, part, yaw, z in ((3.4, 8.8, m.mallet(4.4, RED), 0.5, 0.52), (-3.6, 9.4, m.mallet(4.4, NAVY), 1.0, 0.52), (3.4, 2.0, m.cube(1.1, MUSTARD, 3), 0.4, 0.1), (-3.5, 3.6, m.marble(0.5, CORAL, 2), 0, 0.1), (4.4, 5.0, m.marble(0.42, TEAL, 5), 0, 0.1), (-4.6, 5.6, m.duck(0.55), -1.2, 0.1)):
        w.add(F.put(part, x, y, z, yaw))
    return h


# ── 6 唱片機 ──
def h6(w):
    """書桌上的唱片機：唱片一直轉，順著它轉出去最省力"""
    h = Hole(w, '唱片機', 3, '#9cc7a4')
    F = Frame(-29.4, -24.3, 11.5, 0.0)
    B, D, N = 0.75, 0.80, 0.52
    h.tee = F(0, 0, B)
    a = h.strip(F.pts([(0, 1.25, B), (0, 3.6, D)]), 1.35, 'wood', left='ledge', right='ledge', ground=False, look='none')
    pad(h, F, 0, 0, 3.5, 2.5, [a.start], z=F.o[2] + B, edge='pencils', ground=False)
    w.add(F.put(m.book(3.9, 2.7, B, NAVY, '音樂的一天', 5), 0, 0, -0.006, np.pi / 2))
    w.add(F.put(m.ruler(2.34, 1.35, 0.09, BEECH).turn(0.0214, 0), 0, 1.25, B))
    # 唱盤
    R = 2.6
    o = F(-0.1, 7.5, D)
    deck = Polygon([(-3.8, 3.6), (3.8, 3.6), (3.8, 11.4), (1.7, 11.4), (1.7, 11.64), (-3.8, 11.64)])

    def side(x, y):
        u, v = F.back(x, y)
        return 'ledge' if v > 11.6 and u < 1.7 else 'walnut'
    h.patch(F.shape(deck), o[2], 'wood', gates=[a.end], edge=side, hole_edge='steel', holes=[F.disc(-0.1, 7.5, R + 0.045, 20)], fillet=0, ground=False, look='wood', tint=coat('#9a6a44', 'wood'))
    # 唱盤底下：深色的凹槽
    w.add(F.put(m.upward(lathe([(0, -0.30), (R + 0.05, -0.30), (R + 0.05, -0.02)], 48, 'metal', 0.5)).on_vertices(), -0.1, 7.5, D))
    n = 48
    q = np.arange(n) * 2 * np.pi / n
    s = lane.Solid()
    rim = np.column_stack([np.cos(q) * R, np.sin(q) * R, 0 * q]) + o
    s.add(np.vstack([rim, o[None]]), np.column_stack([np.arange(n), (np.arange(n) + 1) % n, np.full(n, n)]), 'rough')
    rig.rod(s, o, o + Z * 0.20, 0.07, 'rail', 8)
    spin = join([m.record(R, 3).move(*o), lathe([(0.075, 0), (0.07, 0.17), (0.04, 0.21), (0, 0.22)], 12, 'gloss', coat('#d6d9dd', 'gloss')).move(*o)])
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=-6.4, solid=rig.pack(s), show=[spin], light=[o + Z * 0.4]))
    # 唱臂
    t = F(2.95, 9.85, D)
    yaw = 2.36
    s = lane.Solid()
    rig.cube(s, (-0.19, 2.75, 0.03), (0.19, 3.34, 0.60), 'rail', yaw, t)
    h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=t, period=9.0, amount=0.24, solid=rig.pack(s), show=[m.tonearm().turn(yaw).move(*t)], light=[o + V(1, 0, 0.5)]))
    w.add(m.tonearm_base().move(*t))
    h.round_solid(t, 0.44, 0.8, 'rail', 16)
    for u, v, r, k in ((3.0, 4.5, 0.30, 0.6), (3.0, 5.6, 0.30, 2.0), (-3.15, 4.55, 0.34, 1.1)):
        w.add(F.put(m.knob(r, 0.30 if r < 0.32 else 0.34, '#d9b45c', k), u, v, D))
        h.round_solid(F(u, v, D), r * 1.1, 0.32, 'rail', 14)
    for u in (1.7, 2.15, 2.6):
        w.add(F.put(slab((-0.13, -0.10, 0), (0.13, 0.10, 0.10), CORAL if u < 2 else CREAM, 'gloss', 0.03).on_vertices(), u, 3.95, D))
        rig.cube(h.solid, (-0.13, -0.10, -0.1), (0.13, 0.10, 0.10), 'rail', F.yaw, F(u, 3.95, D))
    # 機身
    body = [slab((-4.05, 3.36, 0.14), (4.05, 3.62, D - 0.02), WALNUT, 'wood', 0.04), slab((-4.05, 11.38, 0.14), (4.05, 11.64, D - 0.02), WALNUT, 'wood', 0.04), slab((-4.05, 3.36, 0.14), (-3.79, 11.64, D - 0.02), WALNUT, 'wood', 0.04, grain=1), slab((3.79, 3.36, 0.14), (4.05, 11.64, D - 0.02), WALNUT, 'wood', 0.04, grain=1)]
    w.add(F.put(kit.finer(join(body), 1.6).on_vertices(), 0, 0, 0), *[F.put(m.post(0.38, 0.16, '#2a2a2d', 18, 'clay'), x, y, 0) for x in (-3.4, 3.4) for y in (4.0, 11.0)])
    # 筆記本
    page = Polygon([(-5.3, 11.72), (-4.1, 11.72), (1.9, 11.72), (1.9, 18.8), (-5.3, 18.8)])
    cup = (-0.55, 16.9)
    h.patch(F.shape(page), F.o[2] + N, 'stone', cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'bare' if F.back(x, y)[1] < 11.75 and F.back(x, y)[0] > -4.1 else 'crayons', fillet=0, ground=False, look='painted', tint=coat('#f7f2e2'))
    notebook(w, h, F, page, N, cup)
    h.guide = [h.tee, F(0, 1.4, B), F(0, 3.7, D), F(-1.5, 6.0, D), F(-2.0, 8.6, D), F(-1.8, 11.2, D), F(-1.5, 12.6, N), F(*cup, N)]
    h.fly = [F(4.6, -3.0, 4.4), F(5.4, 5.0, 4.6), F(1.6, 10.0, 4.4), F(-3.4, 12.4, 3.2)]
    h.sign, h.sign_deck = (F(-2.5, 0.1, 0.12), 0.35), True
    desk_top(w, F)
    return h


def notebook(w, h, F, page, z, cup):
    """線圈筆記本：橫線、紅線、塗鴉"""
    u0, v0, u1, v1 = page.bounds
    art(h, F, shapely.unary_union([rect(u0 + 0.05, v, u1 - 0.05, v + 0.028) for v in np.arange(v0 + 1.1, v1 - 0.3, 0.52)]).difference(Point(*cup).buffer(0.32)), z, '#8fb4cf', 0.005)
    art(h, F, rect(u0 + 1.05, v0 + 0.05, u0 + 1.09, v1 - 0.05), z, '#d98a7c', 0.007)
    ink = lambda pts, k=0.05: LineString(pts).buffer(k, quad_segs=3)
    a = np.linspace(0, 2 * np.pi, 30)
    ring = lambda x, y, r: ink(np.column_stack([x + np.cos(a) * r, y + np.sin(a) * r]))
    # 塗鴉：太陽、小貓、箭頭指著洞
    low = lambda s: shapely.affinity.translate(s, 0, cup[1] - 18.6)
    art(h, F, low(shapely.unary_union([ring(-3.2, 15.4, 0.55)] + [ink([(-3.2 + np.cos(q) * 0.72, 15.4 + np.sin(q) * 0.72), (-3.2 + np.cos(q) * 1.0, 15.4 + np.sin(q) * 1.0)]) for q in np.arange(9) * 2 * np.pi / 9])), z, MUSTARD, 0.012)
    cat = [ring(-3.0, 18.5, 0.75), ink([(-3.62, 18.95), (-3.55, 19.55), (-3.15, 19.22)]), ink([(-2.38, 18.95), (-2.45, 19.55), (-2.85, 19.22)]), Point(-3.25, 18.65).buffer(0.08), Point(-2.75, 18.65).buffer(0.08), ink([(-3.12, 18.35), (-3.0, 18.27), (-2.88, 18.35)], 0.035)]
    cat += [ink([(-3.0 + s * 0.35, 18.38 + d), (-3.0 + s * 1.15, 18.38 + d * 2.2)], 0.025) for s in (-1, 1) for d in (-0.08, 0.0, 0.08)]
    art(h, F, low(shapely.unary_union(cat)), z, '#3d4c66', 0.012)
    art(h, F, shapely.unary_union([ring(*cup, 0.62), ring(cup[0] + 0.03, cup[1] - 0.02, 0.70)]), z, RED, 0.012)
    art(h, F, low(shapely.unary_union([ink([(1.2, 15.2), (1.0, 16.4), (0.4, 17.3), (-0.05, 17.8)], 0.055), ink([(0.34, 17.78), (-0.08, 17.84), (-0.02, 17.40)], 0.055)])), z, RED, 0.012)
    # 紙、封底、線圈
    w.add(F.put(slab((u0 + 0.02, v0 + 0.02, 0.06), (u1 - 0.02, v1 - 0.02, z - 0.012), '#efe7d2', bevel=0.02).on_vertices(), 0, 0, 0), F.put(slab((u0 - 0.10, v0 - 0.10, 0), (u1 + 0.10, v1 + 0.10, 0.07), TEAL, bevel=0.02).on_vertices(), 0, 0, 0))
    t = np.linspace(-0.3, np.pi + 0.3, 10)
    for u in np.arange(u0 + 0.3, u1 - 0.1, 0.34):
        w.add(tube(np.array([F(u, v1 + 0.16 + 0.30 * np.cos(q), z * 0.45 + 0.42 * np.sin(q)) for q in t]), 0.035, 6, 'gloss', coat('#c4c7cc', 'gloss'), up=(1, 0, 0)).on_vertices())


def desk_top(w, F):
    """書桌上的其他東西"""
    for part, u, v, yaw, s, z in ((m.lamp(MUSTARD), 4.2, 16.4, np.pi - 0.12, 1.0, 0), (m.mug(1.15, 2.5, TEAL, True, 3), 4.9, 13.6, 0.4, 1.0, 0), (kit.thin(m.globe(1.55), 0.5), 4.0, 19.4, 0.3, 1.0, 0), (m.eraser(1.0), 3.4, 1.6, 0.5, 1.0, 0), (m.marble(0.45, RED, 1), 4.4, 2.9, 0, 1.0, 0), (m.marble(0.38, SKY, 7), 3.6, 3.0, 0, 1.0, 0), (m.crayon(2.2, 0.16, SKY), 4.9, 6.6, 1.45, 1.0, 0.16), (m.crayon(2.0, 0.16, RED), 5.0, 9.6, 1.75, 1.0, 0.16), (m.pencil(3.0, 0.115, GREEN, 3), 2.9, 0.2, 0.25, 1.0, 0.11)):
        w.add(F.put(part, u, v, z, yaw, s))
    g = m.books_row(5.4, 8, 3.6)
    w.add(F.put(g, -3.2, 21.6, 0, 0))
    for i, c in enumerate((CORAL, TEAL, MUSTARD)):
        sl = slab((-1.45, -0.06, 0), (1.45, 0.06, 2.9), c, bevel=0.02)
        disc = kit.plate(Point(0, 1.45).buffer(0.9, 20), -0.07, -0.06, 'clay', coat('#1d1d20', 'clay'))
        w.add(F.put(join([sl, disc, kit.plate(Point(0, 1.45).buffer(0.32, 14), -0.078, -0.07, 'clay', coat(CREAM, 'clay'))]).turn(-np.pi / 2, 0).move(0, -1.45, 0.06 + 0.125 * i).on_vertices(), -4.62 + 0.08 * i, 1.75 - 0.06 * i, 0, 0.16 - 0.21 * i))


# ── 7 彈珠台 ──
def h7(w):
    """斜斜的彈珠台：撥桿會動，蘑菇會彈，打上去才進得了洞"""
    h = Hole(w, '彈珠台', 4, TURF)
    F = Frame(22.0, -20.6, 0.5, np.pi)
    h.tee = F(0, 0)
    q = np.linspace(-3, 20, 400)
    SL = 0.085
    sl = SL * (smooth(2.5, 3.7, q) - smooth(12.0, 13.2, q))
    zz = np.r_[0, np.cumsum((sl[1:] + sl[:-1]) / 2 * np.diff(q))]
    zf = lambda u, v: np.interp(v, q, zz) + 0 * np.asarray(u)
    top = float(zz[-1])
    body = Polygon([(-1.45, -1.2), (1.45, -1.2), (1.45, 0.9), (4.0, 2.7), (4.0, 14.2), (2.4, 16.2), (-2.4, 16.2), (-4.0, 14.2), (-4.0, 2.7), (-1.45, 0.9)])
    cup = (1.05, 14.9)
    h.patch(F.shape(body), F.height(zf), 'wood', cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'cabinet' if F.back(x, y)[1] > 1.6 else 'chrome', fillet=0, grid=0.5, ground=False, look='painted', tint=coat('#24566b'))
    # 檯面上的圖
    ins = body.buffer(-0.12)
    A = lambda s, c, l=0.010, g=0.8: art(h, F, s.intersection(ins).difference(Point(*cup).buffer(0.30, 14)), zf, c, l, g)
    A(Point(0, 9.0).buffer(3.1, 28).difference(Point(0, 9.0).buffer(2.95, 28)), MUSTARD, 0.012)
    A(shapely.unary_union([Polygon([(0, 9.0), (np.cos(t - 0.07) * 9, 9 + np.sin(t - 0.07) * 9), (np.cos(t + 0.07) * 9, 9 + np.sin(t + 0.07) * 9)]) for t in np.arange(16) * np.pi / 8 + 0.2]).difference(Point(0, 9.0).buffer(3.1, 28)), '#2f6f80', 0.008, 1.0)
    A(shapely.affinity.translate(star(1.5), 0, 9.0), CORAL, 0.014)
    A(shapely.unary_union([shapely.affinity.translate(star(0.30), u, v) for u, v in ((-2.9, 11.2), (2.9, 11.2), (-3.3, 7.4), (3.3, 7.4), (-1.6, 12.0), (1.6, 12.0))]), MUSTARD, 0.014)
    A(shapely.unary_union([Polygon([(s * 0.35 + u, 5.2), (u, 6.0), (u - s * 0.35, 5.2)]) for u, s in ((0, 1),)] + [Polygon([(-0.35, 6.2), (0, 7.0), (0.35, 6.2)])]), CREAM, 0.014)
    A(rect(-4, 12.95, 4, 13.05), CREAM, 0.012)
    A(Point(*cup).buffer(0.85, 24).difference(Point(*cup).buffer(0.62, 24)), RED, 0.012)
    A(Point(*cup).buffer(1.25, 24).difference(Point(*cup).buffer(1.05, 24)), CREAM, 0.012)
    # 蘑菇
    for u, v, c in ((0, 10.6, RED), (-1.8, 8.9, MUSTARD), (1.8, 8.9, TEAL)):
        at = F(u, v, float(zf(0, v)))
        w.add(m.bumper(0.46, 0.62, c).turn(np.pi).move(*(at - Z * 0.04)))
        h.round_solid(at, 0.48, 0.75, 'spring', 18)
    # 彈弓：兩塊三角
    for s in (-1, 1):
        tri = [(s * 3.0, 5.35), (s * 3.0, 7.2), (s * 2.0, 5.65)]
        z = float(zf(0, 6.1))
        m.extrude(h.solid, Polygon(tri).buffer(0.16, quad_segs=3), z - 0.4, z + 0.7, 'rail', lambda x, y, k: F(x, y, k))
        e, f = np.array(tri[1]), np.array(tri[2])
        d = unit(np.append(f - e, 0))[:2]
        out = np.array([-d[1], d[0]]) * (1 if (np.array([-d[1], d[0]]) @ (np.array([0, 6.1]) - (e + f) / 2)) > 0 else -1)
        e, f = e + d * 0.12 + out * 0.19, f - d * 0.12 + out * 0.19
        k = [F(*e, z - 0.4), F(*f, z - 0.4), F(*f, z + 0.6), F(*e, z + 0.6)]
        h.solid.add(k, [[0, 1, 2, 3]], 'spring'), h.solid.add(k, [[3, 2, 1, 0]], 'spring')
        shape = Polygon(tri).buffer(0.10, quad_segs=5)
        body_ = kit.plate(shape, 0.0, 0.16, 'gloss', coat(CREAM, 'gloss'), 30).turn(-np.pi / 2, 0)
        cap_ = kit.plate(shape.buffer(0.04), 0.0, 0.14, 'gloss', coat(CORAL, 'gloss'), 30).turn(-np.pi / 2, 0)
        slope = np.arctan(SL)

        def lean(p, up, z=z):
            return p.warp(lambda q: np.column_stack([q[:, 0], q[:, 1], q[:, 2] + (q[:, 1] - 6.1) * np.tan(slope) + z + up]))
        w.add(F.put(join([lean(body_, 0.06), lean(cap_, 0.34)]).on_vertices(), 0, 0, 0))
        ring = np.array(Polygon(tri).buffer(0.13, quad_segs=5).exterior.coords)
        w.add(F.put(tube(np.column_stack([ring, z + 0.20 + (ring[:, 1] - 6.1) * np.tan(slope)]), 0.045, 7, 'clay', coat('#2b2b30', 'clay'), caps=None).on_vertices(), 0, 0, 0))
    # 撥桿
    ax = unit(F.way(0, -SL, 1.0))
    for s in (-1, 1):
        z = float(zf(0, 4.7))
        o = F(s * 1.98, 4.7, z + 0.02)
        ang = np.pi if s > 0 else 0.0
        # 平常往下斜，撥的時候往上翹
        rest = s * 0.42
        long = 1.12
        q0 = F.yaw + ang + rest
        t = lane.Solid()
        lean = lambda x, y, k: o + V(np.cos(q0) * x - np.sin(q0) * y, np.sin(q0) * x + np.cos(q0) * y, k) + Z * SL * ((-(np.sin(q0) * x + np.cos(q0) * y)))
        m.extrude(t, m.bat_shape(long, 0.30, 0.19), 0.02, 0.52, 'rail', lean)
        g = m.bat(long, 0.26, 0.15, 0.34, CREAM, RED)
        g.p = np.array([lean(*r) for r in g.p])
        g.n = unit(g.n @ kit.rot(q0).T)
        h.movers.append(dict(kind='swing', axis=tuple(ax), origin=o, period=3.2, phase=0.0 if s > 0 else 0.5, amount=-s * 0.80, hold=0.28, solid=rig.pack(t), show=[g], light=[o + Z * 0.5]))
        w.marks.append(dict(kind='beat', at=o, beat=('flip', 3.2, 0.0 if s > 0 else 0.5, 0.45)))
        w.add(m.post(0.12, 0.44, MUSTARD, 14, 'gloss').move(*o))
    # 上面的分隔
    for u in (-2.0, 0.0, 2.0):
        z = float(zf(0, 12.6))
        rail = shapely.unary_union([Point(u, 12.1).buffer(0.13, 6), Point(u, 13.4).buffer(0.13, 6)]).convex_hull
        m.extrude(h.solid, rail, z - 0.4, z + 0.55, 'rail', lambda x, y, k: F(x, y, k))
        w.add(F.put(capsule(1.3, 0.13, 0.75, MUSTARD), u, 12.1, z - 0.30))
    at = F(-1.5, 14.6, top)
    w.add(m.bumper(0.40, 0.56, CORAL).turn(np.pi).move(*at))
    h.round_solid(at, 0.42, 0.7, 'spring', 16)
    # 計分板
    w.add(F.put(backbox(), 0, 17.4, -0.5))
    for s in (-1, 1):
        w.add(F.put(m.post(0.28, 0.9, CREAM, 18), s * 3.6, 3.4, -0.5))
        h.round_solid(F(s * 3.6, 3.4, -0.5), 0.28, 0.9, 'rail', 14)
    h.guide = [h.tee, F(0.25, 2.6, 0.05), F(0.45, 4.7, float(zf(0, 4.7))), F(0.90, 9.6, float(zf(0, 9.6))), F(1.0, 12.8, float(zf(0, 12.8))), F(*cup, top)]
    h.fly = [F(3.6, -4.6, 4.2), F(6.2, 3.0, 4.8), F(5.4, 10.0, 5.2), F(-0.4, 9.6, top + 3.4)]
    h.sign = F(-2.5, 0.0), 0.35
    return h


def capsule(l, r, high, color, layer='gloss'):
    """兩頭圓的矮牆：從原點往 +y"""
    a = np.linspace(0, np.pi, 9)
    ring = np.vstack([np.column_stack([np.cos(a) * r, l + np.sin(a) * r]), np.column_stack([-np.cos(a) * r, -np.sin(a) * r])])
    n = len(ring)
    p = np.vstack([np.column_stack([ring * k + [0, l / 2 * (1 - k)], np.full(n, z)]) for k, z in ((1, 0), (1, high - 0.03), (0.86, high))] + [[(0, l / 2, high)]])
    i = np.arange(n)
    j = (i + 1) % n
    f = [[a_ + n * k, b_ + n * k, b_ + n * (k + 1), a_ + n * (k + 1)] for k in range(2) for a_, b_ in zip(i, j)]
    tri = [[a_ + 2 * n, b_ + 2 * n, 3 * n] for a_, b_ in zip(i, j)]
    f = [[q[0], q[1], q[2]] for q in f] + [[q[0], q[2], q[3]] for q in f] + tri
    return mesh(p, np.array(f), layer, 40, coat(color, layer)).on_vertices()


def backbox():
    """彈珠台的計分板：正面朝 -y"""
    g = [slab((-4.4, -0.5, 1.2), (4.4, 0.8, 7.4), NAVY, 'gloss', 0.08), slab((-4.7, -0.7, 7.4), (4.7, 0.9, 7.8), RED, 'gloss', 0.10), slab((-4.0, -0.2, 0.0), (-3.2, 0.6, 1.4), NAVY, 'gloss', 0.05), slab((3.2, -0.2, 0.0), (4.0, 0.6, 1.4), NAVY, 'gloss', 0.05)]
    k = lambda s, c, y: kit.plate(s, -0.5 - y, -0.49, 'clay', coat(c, 'clay'))
    g.append(k(rect(-4.05, 1.55, 4.05, 7.05), '#f0c25a', 0.015))
    g += [k(Polygon([(0, 4.3), (np.cos(t - 0.11) * 9, 4.3 + np.sin(t - 0.11) * 9), (np.cos(t + 0.11) * 9, 4.3 + np.sin(t + 0.11) * 9)]).intersection(rect(-4.05, 1.55, 4.05, 7.05)), CORAL, 0.025) for t in np.arange(14) * np.pi / 7]
    g += [k(shapely.affinity.translate(star(1.9, 5, 0.62), 0, 4.35), CREAM, 0.045), rig.letters('彈珠王', 0.95, 0.565, 0.016, coat(RED, 'clay')).move(0, 0, 4.4)]
    for i, d in enumerate('08250'):
        x = -1.6 + i * 0.8
        g += [slab((x - 0.36, -0.60, 1.75), (x + 0.36, -0.5, 2.65), '#23262b', 'gloss', 0.03), rig.letters(d, 0.62, 0.615, 0.010, coat(CREAM, 'clay')).move(x, 0, 2.2)]
    for i, x in enumerate(np.linspace(-4.2, 4.2, 15)):
        g.append(mesh(kit.ico(1)[0] * 0.10 + V(x, -0.74, 7.6), kit.ico(1)[1], 'glow', 180, hexa('#ffe2a0' if i % 2 else '#ffb39a') * 0.8))
    g += [k(shapely.affinity.translate(star(0.42), x, z), NAVY, 0.03) for x, z in ((-3.4, 6.4), (3.4, 6.4), (-3.5, 2.6), (3.5, 2.6))]
    return kit.finer(join(g), 2.2).on_vertices()


# ── 8 手足球 ──
def h8(w):
    """四排球員左右移動，射進球門"""
    h = Hole(w, '手足球', 3, '#8fc05a')
    F = Frame(-21.3, 19.4, 0.62, -np.pi / 2)
    h.tee = F(0, 0)
    U, V1 = 2.6, 12.6
    a = h.strip(F.pts([(0, V1), (0, V1 + 1.9, -0.06)]), 2.2, left='oakwall', right='oakwall', ground=False)
    field = rect(-U, -1.3, U, V1)

    def edge(x, y):
        u, v = F.back(x, y)
        return 'beech' if v < -1.25 else 'tablewall'
    h.patch(F.shape(field), F.o[2], gates=[a.start], edge=edge, fillet=0, ground=False)
    line = lambda s: art(h, F, s, 0.0, CREAM, 0.008)
    arc = lambda v, r, s: Point(0, v).buffer(r, 20).difference(Point(0, v).buffer(r - 0.07, 20)).intersection(s)
    line(shapely.unary_union([rect(-U + 0.02, 5.6, U - 0.02, 5.67), arc(5.635, 1.15, rect(-9, 0, 9, 99)), Point(0, 5.635).buffer(0.10)]))
    line(shapely.unary_union([rect(-1.75, 10.6, 1.75, 10.67), rect(-1.75, 10.6, -1.68, V1 - 0.02), rect(1.68, 10.6, 1.75, V1 - 0.02), arc(10.6, 0.7, rect(-9, 0, 9, 10.6))]))
    line(shapely.unary_union([rect(-1.75, 0.9, 1.75, 0.97), rect(-1.75, -1.2, -1.68, 0.97), rect(1.68, -1.2, 1.75, 0.97)]))
    # 桿子
    H = 1.02
    for i, (v, xs, color, period, ph, amp) in enumerate(((3.0, (-1.55, 0, 1.55), RED, 3.6, 0.0, 0.62), (5.0, (-1.75, -0.58, 0.58, 1.75), NAVY, 4.4, 0.3, 0.46), (7.3, (-1.55, 0, 1.55), RED, 2.9, 0.55, 0.62), (9.5, (-0.95, 0.95), NAVY, 2.4, 0.15, 0.80))):
        o = F(0, v, H)
        s = lane.Solid()
        for x in xs:
            rig.cube(s, (x - 0.23, -0.19, -0.98), (x + 0.23, 0.19, 0.30), 'rail', F.yaw, o)
        face = 0.0 if color == RED else np.pi
        rod = m.foos_rod([x if face == 0 else -x for x in xs], U + 0.34, color, NAVY if color == NAVY else RED, 1 if color == RED else -1)
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': tuple(F.way(-amp, 0))}, to=tuple(F.way(amp, 0)), period=period, phase=ph, hold=0.04, solid=rig.pack(s), show=[F.put(rod, 0, v, H, face)], light=[F(0, v, 0.6)]))
        for s_ in (-1, 1):
            w.add(F.put(join([lathe([(0.07, 0), (0.17, 0), (0.17, 0.05), (0.10, 0.09), (0.07, 0.09)], 16, 'gloss', coat('#d5d8dc', 'gloss')).turn(s_ * np.pi / 2, 1).move(s_ * (U + 0.35), 0, 0)]).on_vertices(), 0, v, H))
    # 球門
    w.add(F.put(slab((-1.10, V1 + 0.01, 0.92), (1.10, V1 + 0.31, 1.30), OAK, 'wood', 0.03).on_vertices(), 0, 0, 0))
    rig.cube(h.solid, (-1.12, V1, 0.92), (1.12, V1 + 0.32, 1.30), 'rail', F.yaw, F.o)
    w.add(F.put(join([slab((-0.85, V1 - 0.03, 0.96), (0.85, V1 + 0.02, 1.26), RED, 'gloss', 0.02), rig.letters('球門', 0.24, 0.0, 0.006, coat(CREAM, 'clay')).move(0, V1 - 0.032, 1.11)]).on_vertices(), 0, 0, 0))
    net = []
    for u in np.linspace(-1.1, 1.1, 9):
        net.append(tube(np.array([F(u, V1 + 0.3, 1.24), F(u, V1 + 1.2, 1.18), F(u * 1.0, V1 + 1.95, 0.92)]), 0.014, 5, 'cloth', coat(CREAM, 'cloth'), caps=None))
    for t in np.linspace(0, 1, 7):
        v, z = V1 + 0.3 + 1.65 * t, 1.24 - 0.32 * t**2
        net.append(tube(np.array([F(-1.1, v, 0.24), F(-1.1, v, z), F(1.1, v, z), F(1.1, v, 0.24)]), 0.014, 5, 'cloth', coat(CREAM, 'cloth'), caps=None))
    for s_ in (-1, 1):
        for z in (0.45, 0.70, 0.95):
            net.append(tube(np.array([F(s_ * 1.1, V1 + 0.3, z), F(s_ * 1.1, V1 + 1.95, z)]), 0.014, 5, 'cloth', coat(CREAM, 'cloth'), caps=None))
    w.add(join(net).on_vertices())
    # 記分的珠子
    for s_, c, k in ((-1, RED, 3), (1, NAVY, 2)):
        g = [tube(np.array([(-1.15, 0, 0), (1.15, 0, 0)]), 0.03, 6, 'gloss', coat('#d5d8dc', 'gloss')), slab((-1.22, -0.06, -0.20), (-1.12, 0.06, 0.12), OAK, 'wood', 0.02), slab((1.12, -0.06, -0.20), (1.22, 0.06, 0.12), OAK, 'wood', 0.02)]
        g += [mesh(kit.ico(2)[0] * [0.10, 0.13, 0.13] + V((-1.0 + i * 0.2) if i < k else (1.0 - (6 - i) * 0.2), 0, 0), kit.ico(2)[1], 'painted', 180, coat(c)) for i in range(7)]
        w.add(F.put(join(g).on_vertices(), s_ * 1.32, V1 + 0.16, 1.50))
    # 果嶺：球場後面
    v2 = V1 + 1.9
    green = Polygon([(-1.1, v2), (-2.0, v2), (-2.8, v2 + 0.8), (-2.8, v2 + 3.9), (-1.9, v2 + 4.8), (1.9, v2 + 4.8), (2.8, v2 + 3.9), (2.8, v2 + 0.8), (2.0, v2), (1.1, v2)])
    cup = (-1.25, v2 + 3.2)
    h.patch(F.shape(green), F.o[2] - 0.06, gates=[a.end], cup=tuple(F(*cup)[:2]), edge='kerb2', fillet=0, ground=False)
    stands(w, F, 0.2, v2 + 5.9, -0.62, 0.0, 5.6, 3, 9)
    w.add(F.put(join([m.post(0.10, 3.0, CREAM, 12), m.two_sides(m.flat_on(lay(rect(0, 0, 1.3, 0.8), 0, RED, 0)).turn(np.pi / 2, 0)).move(0.05, 0, 2.1)]).on_vertices(), -3.3, v2 + 5.2, -0.62, 0.4))
    h.guide = [h.tee, F(0.3, 3.0), F(0.0, 6.2), F(0, 9.4), F(0, V1 + 0.2), F(0, v2 + 0.4), h.cup]
    h.fly = [F(0.2, -4.6, 3.2), F(-1.6, 3.4, 3.8), F(1.4, 9.0, 3.9), F(1.8, v2 - 1.6, 2.6)]
    h.sign = F(-3.6, -0.6), 0.35
    return h


# ── 9 火箭 ──
BOX = 4.2       # 果嶺在一個帽盒頂上：從地上彈不上去


def h9(w):
    """坐火箭飛上書架，再從彈珠軌道一路溜下來"""
    h = Hole(w, '火箭', 5, TURF)
    F = Frame(12.4, -12.6, 0.45, -np.pi / 2)
    h.tee = F(0, 0)
    R0 = 10.3
    a = h.strip(F.pts([(0, 1.1), (0, 7.6)]), 2.5, left='blocks', right='blocks', ground=False)
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='blocks', ground=False)
    base = Point(0, R0).buffer(3.0, 16)
    zp = lambda u, v: 0.32 * smooth(R0 - 2.5, R0 - 1.15, v) * (1 - smooth(R0 + 0.8, R0 + 2.2, v)) * (1 - smooth(0.62, 0.95, np.abs(u)))
    h.patch(F.shape(base), F.height(zp), 'wood', gates=[a.end], edge='steelrail', fillet=0, grid=0.30, ground=False, look='painted', tint=coat('#8d949c'))
    haz = shapely.unary_union([Polygon([(i * 0.5, 0), (i * 0.5 + 0.25, 0), (i * 0.5 + 0.55, 0.35), (i * 0.5 + 0.30, 0.35)]) for i in range(-14, 14)])
    ring = Point(0, R0).buffer(2.92, 28).difference(Point(0, R0).buffer(2.55, 28))
    art(h, F, ring, zp, MUSTARD, 0.012, 0.6)
    ticks = [Polygon([F0 for F0 in ((np.cos(t) * 2.56, R0 + np.sin(t) * 2.56), (np.cos(t + 0.07) * 2.56, R0 + np.sin(t + 0.07) * 2.56), (np.cos(t + 0.13) * 2.91, R0 + np.sin(t + 0.13) * 2.91), (np.cos(t + 0.06) * 2.91, R0 + np.sin(t + 0.06) * 2.91))]) for t in np.arange(36) * np.pi / 18]
    art(h, F, shapely.unary_union(ticks), zp, '#26282d', 0.018, 0.6)
    chevrons(h, F, 0, R0 - 2.45, zp, 3, 0.0, RED, 0.30, 0.34, 0.022)
    # 火箭：機身會自己飛（`game.ts` 讓它跟著球），所以做成一個不動的機關
    o = F(0, R0, -0.30)
    s = lane.Solid()
    rig.cube(s, (-0.01, -0.01, -3.0), (0.01, 0.01, -2.98), 'rail', 0, o)
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, 0), period=0.0, hold=0.1, solid=rig.pack(s), show=[F.put(m.rocket(RED, TEAL), 0, R0, -0.30)], light=[o + V(-2.2, -0.8, 3.0)]))
    w.marks.append(dict(kind='rocket', at=o, hole=8, mover=0))
    # 底座周圍的碰撞：留一個門
    n = 20
    t = np.linspace(-np.pi / 2 + 0.52, 1.5 * np.pi - 0.52, n)
    p = np.array([F(np.cos(q) * 1.10, R0 + np.sin(q) * 1.10, -0.1) for q in t])
    k = np.arange(n - 1)
    h.solid.add(np.vstack([p, p + Z * 3.0]), np.column_stack([k, k + 1, k + n + 1, k + n]), 'rail')
    for q in np.pi / 4 + np.arange(4) * np.pi / 2:
        rig.cube(h.solid, (0.7, -0.08, -0.3), (1.9, 0.08, 1.6), 'rail', F.yaw + q, F(0, R0, 0))
    # 登機坡道兩邊的欄杆：往艙門收，直直打過去就會進去
    for s in (-1, 1):
        a_, b_ = V(s * 1.27, 7.66, 0), V(s * 0.62, R0 - 0.96, 0)
        m.extrude(h.solid, LineString([a_[:2], b_[:2]]).buffer(0.06, cap_style='flat'), -0.1, 0.95, 'rail', lambda x, y, k: F(x, y, k))
        rise = lambda v: 0.32 * float(smooth(R0 - 2.5, R0 - 1.15, v))
        at_ = lambda t, z: F(*(a_ + (b_ - a_) * t)[:2], z + rise((a_ + (b_ - a_) * t)[1]))
        g = [kit.beam(at_(0, 0.10), at_(0.5, 0.10), 0.09, 0.24, 1, base=coat(CREAM, 'wood'), bevel=0.02, wobble=0), kit.beam(at_(0.5, 0.10), at_(1, 0.10), 0.09, 0.24, 1, base=coat(CREAM, 'wood'), bevel=0.02, wobble=0),
             tube(np.array([at_(t, 0.58) for t in np.linspace(0, 1, 7)]), 0.045, 8, 'gloss', coat(RED, 'gloss'))]
        g += [tube(np.array([at_(t, 0.0), at_(t, 0.58)]), 0.032, 7, 'gloss', coat(RED, 'gloss')) for t in (0.02, 0.34, 0.66, 0.98)]
        w.add(join(g).on_vertices())
    # 路線：直直往上、翻過書架的邊、落在書架上
    top = m.SHELF[4] + 0.55 + 0.28
    land = V(31.2, -5.4, top)
    c = F(0, R0, 0)
    line = np.array([V(c[0], c[1], 1.05), V(c[0], c[1], 9.0), V(c[0], c[1], 18.0), V(c[0] + 0.5, c[1] + 0.3, 24.0), V(c[0] + 2.8, c[1] + 2.1, 28.0), V(c[0] + 5.8, c[1] + 4.6, 28.6), V(land[0] - 0.5, land[1] - 0.6, 26.4), land + V(0, 0, 0.7)])
    path = spline(line, step=0.6)
    h.zones.append(dict(kind='carry', shape='cylinder', at=F(0, R0 - 0.86, 0.46), half=(0.56, 0.56, 0.42), path=path, speed=13.0, wait=1.3, exit=(0.0, 0.8, -1.0)))
    tower_(w, F, R0)
    rig.cube(h.solid, (-0.48, -0.48, -0.45), (0.48, 0.48, 7.3), 'rail', F.yaw, F(2.35, R0, 0))
    # 書架上
    X0, X1, Y0, Y1 = 27.35, 34.3, -8.6, 9.2
    gy, cx, Rc = 7.3, 25.95, 1.60
    run = marble_run(cx, gy, top - 0.92)
    first = h.strip(run[0][0], 1.15, 'turf', bank=run[0][1], square=True, section=lambda q, t: pipe_section(1.15, 0.12 + 0.40 * float(smooth(0, 0.28, t)), 13), left='trough', right='trough', ground=False, look='painted', tint=coat(BEECH))
    h.patch(rect(X0, Y0, X1, Y1).union(rect(26.95, gy - 1.05, X0 + 0.5, gy + 1.05)), top, edge=lambda x, y: 'ledge' if x < X0 - 0.02 or (x < X0 + 0.02 and abs(y - gy) < 1.1) else 'blocks', fillet=0, ground=False)
    # 接球的杯子：衝太快的球撞到杯子的牆就停，再從底下滾出去
    zc = lambda x, y: top - 0.92 + 0.30 * np.hypot(np.asarray(x) - cx, np.asarray(y) - (gy - Rc + 0.12))
    h.patch(Point(cx, gy).buffer(Rc, 14).intersection(rect(cx - 9, gy - Rc + 0.10, cx + 9, gy + 9)), zc, 'turf', gates=[first.start], edge='funnel', fillet=0, grid=0.5, ground=False, look='gloss', tint=coat(CORAL, 'gloss'))
    prev = first
    parts = [first]
    for i, (q, lean) in enumerate(run[1:]):
        last = i == len(run) - 2
        # 最後幾公尺墊了毛毯：衝下來的球在這裡慢下來
        prev = h.strip(q, 1.15, 'rough' if last else 'turf', bank=lean, section=lambda q_, t: pipe_section(1.15, 0.52, 13), start=prev.end, left='trough', right='trough', ground=False, look='cloth' if last else 'painted', tint=coat(RED, 'cloth') if last else coat(BEECH))
        parts.append(prev)
    for st in parts:
        backing(h, st.rings, BEECH, 0.07, 'painted', 0.95)
    # 最後的螺旋又急又陡：球順著軌道的中心線走，不會飛出去
    line = np.vstack([parts[-3].rings[-3:, 6], parts[-2].rings[1:, 6], parts[-1].rings[1:, 6]]) + Z * 0.105
    away = unit((line[-1] - line[-2]) * [1, 1, 0])
    h.zones.append(dict(kind='carry', shape='cylinder', at=line[0] + Z * 0.2, half=(0.62, 0.62, 0.55), path=line, speed=7.4, wait=0.0, exit=tuple(away * 3.0)))
    end = parts[-1].end
    # 盆地一樣的果嶺
    g0 = V(17.0, -7.2, 0)
    Rg = 3.1
    cup = (g0[0] - 0.3, g0[1] - 0.2)
    w.add(hatbox(Rg + 0.42, BOX + 0.42).put((g0[0], g0[1], 0), 0.12))
    bowl = lambda x, y: BOX + 0.50 + 0.52 * np.clip(np.hypot(x - cup[0], y - cup[1]) / 3.6, 0, 1.2) ** 2
    h.patch(Point(g0[0], g0[1]).buffer(Rg, 20), bowl, cup=cup, edge=lambda x, y: 'bare' if x > g0[0] + 2.2 and abs(y - end[:, 1].mean()) < 0.62 else 'blocks', fillet=0, grid=0.5, ground=False)
    hang(w, parts)
    shelf_deck(w, h, top)
    guide = [h.tee, F(0, 4.0), F(0, R0 - 1.6, 0.25), V(c[0], c[1], 12.0), V(c[0] + 2.8, c[1] + 2.1, 27.5), land, V(30.2, 1.6, top), V(28.6, gy, top), V(cx, gy, top - 0.5)]
    for st in parts:
        g = st.rings.mean(1)
        guide += [V(*q) for q in g[4:: 9]]
    h.guide = [*guide, V(*end.mean(0)), h.cup]
    h.fly = [F(3.6, -3.4, 3.2), F(6.2, 6.0, 5.4), V(12.0, -4.0, 16.0), V(18.0, 10.0, 27.0), V(15.0, 3.0, 18.0), V(12.2, -1.6, 10.4), V(11.6, -6.4, 7.6)]
    h.sign = F(-2.3, 0.2), 0.35
    return h


def hatbox(r, high):
    """條紋帽盒：盒身、蓋子、前面一塊圓牌子"""
    g = []
    n = 26
    for i in range(n):
        a = np.linspace(i, i + 1, 4) * 2 * np.pi / n
        z = np.array([0.0, 0.25, 0.8, 1.6, 2.4, 3.2, high - 0.62])
        A, Q = np.meshgrid(a, z)
        c = (CREAM, '#e2836b')[i % 2]
        part = surface(np.stack([np.cos(A) * r, np.sin(A) * r, Q], -1), 'painted', np.stack([A * r, Q], -1).reshape(-1, 2) / 2, coat(c))
        out = np.column_stack([np.cos(A.ravel()), np.sin(A.ravel()), 0 * A.ravel()])
        if (part.n * out).sum(-1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        g.append(part)
    g.append(lathe([(r - 0.02, high - 0.66), (r + 0.10, high - 0.66), (r + 0.13, high - 0.62), (r + 0.13, high - 0.34), (r + 0.13, high - 0.05), (r + 0.09, high), (r - 0.25, high)], 60, 'painted', coat(TEAL)))
    g.append(lathe([(r + 0.13, high - 0.46), (r + 0.165, high - 0.44), (r + 0.165, high - 0.24), (r + 0.13, high - 0.22)], 60, 'cloth', coat(MUSTARD, 'cloth')))
    # 牌子貼在朝著發球台的那一面
    tag = lambda s, c, d: kit.plate(s, -d - 0.01, -d + 0.03, 'painted', coat(c))
    disc = [tag(Point(0, 0).buffer(1.05, 20), CREAM, 0.02), tag(Point(0, 0).buffer(0.92, 20).difference(Point(0, 0).buffer(0.84, 20)), TEAL, 0.035), tag(star(0.66), RED, 0.035)]
    for q in disc:
        q = kit.finer(q, 0.5)
        # 捲到圓筒上
        ang, rad = q.p[:, 0] / r, r + 0.02 - q.p[:, 1]
        q.p = np.column_stack([np.sin(ang) * rad, -np.cos(ang) * rad, q.p[:, 2] + 1.95])
        q.n = np.column_stack([np.cos(ang) * q.n[:, 0] - np.sin(ang) * q.n[:, 1], np.sin(ang) * q.n[:, 0] + np.cos(ang) * q.n[:, 1], q.n[:, 2]])
        g.append(q.turn(-0.5))
    return join(g).on_vertices()


def funnel(hole, path, out, up, ring, color=CORAL):
    """接球的塑膠杯：靠書架那一側矮、其他三面高"""
    top = m.SHELF[4] + 0.55 + 0.28
    c = V(25.95, 7.3, 0)
    d = unit((path - c) * [1, 1, 0])
    high = np.where((d[:, 0] > 0.72), top - 0.05, top + 1.15 - 0.55 * smooth(0.1, 0.72, d[:, 0]))
    k, q = len(path), np.arange(len(path) - 1)
    lift = np.column_stack([path[:, :2] + d[:, :2] * 0.10, high])
    rows = np.vstack([path, lift])
    hole.solid.add(rows, np.column_stack([q, q + k, q + k + 1, q + 1]), 'deep')
    hole.solid.add(rows, np.column_stack([q + 1, q + k + 1, q + k, q]), 'deep')
    t = np.linspace(0, 1, 5)[:, None, None]
    inn = path[None] * (1 - t) + lift[None] * t
    a = surface(inn, 'gloss', tint=coat(color, 'gloss'))
    if (a.n * np.tile(d, (5, 1))).sum(-1).mean() > 0:
        a.f, a.n = a.f[:, ::-1], -a.n
    low = path - Z * 0.35 - d * 0.25
    b = surface(np.concatenate([(inn + d[None] * 0.07)[::-1], low[None]]), 'gloss', tint=coat(color, 'gloss'))
    if (b.n * np.tile(d, (6, 1))).sum(-1).mean() < 0:
        b.f, b.n = b.f[:, ::-1], -b.n
    hole.show += [a.on_vertices(), b.on_vertices(), tube(lift + d * 0.035, 0.075, 8, 'gloss', coat(CREAM, 'gloss'), caps='gloss').on_vertices()]


def tower_(w, F, v0):
    """發射塔：鐵架、輸油管、控制台"""
    g = []
    x0, y0 = 2.35, 0.0
    red = coat(RED, 'gloss')
    for a in (-0.42, 0.42):
        for b in (-0.42, 0.42):
            g.append(tube(np.array([(x0 + a, y0 + b, 0), (x0 + a, y0 + b, 7.6)]), 0.055, 8, 'gloss', red))
    for i in range(6):
        z = 0.2 + i * 1.25
        for p, q in (((-0.42, -0.42), (0.42, -0.42)), ((0.42, -0.42), (0.42, 0.42)), ((0.42, 0.42), (-0.42, 0.42)), ((-0.42, 0.42), (-0.42, -0.42))):
            g.append(tube(np.array([(x0 + p[0], y0 + p[1], z), (x0 + q[0], y0 + q[1], z)]), 0.035, 6, 'gloss', red))
            g.append(tube(np.array([(x0 + p[0], y0 + p[1], z), (x0 + q[0], y0 + q[1], z + 1.25)]), 0.028, 6, 'gloss', red))
    g += [slab((x0 - 0.6, y0 - 0.6, 7.6), (x0 + 0.6, y0 + 0.6, 7.75), CREAM, 'gloss', 0.03), slab((0.95, -0.12, 5.3), (x0 - 0.3, 0.12, 5.45), CREAM, 'gloss', 0.03), mesh(kit.ico(1)[0] * 0.13 + V(x0, y0, 7.95), kit.ico(1)[1], 'glow', 180, hexa('#ff7a5a') * 0.8)]
    hose = spline(np.array([(x0 - 0.4, 0.2, 3.4), (1.75, 0.3, 2.9), (1.35, 0.25, 2.7), (1.05, 0.15, 3.0)]), step=0.12)
    g.append(tube(hose, 0.07, 8, 'clay', coat('#2b2b30', 'clay')))
    w.add(F.put(join(g).on_vertices(), 0, v0, -0.45))
    desk = [slab((-0.7, -0.3, 0), (0.7, 0.3, 0.75), SKY, bevel=0.05), kit.plate(Polygon([(-0.7, 0.75), (0.7, 0.75), (0.7, 1.15), (-0.7, 1.15)]), -0.05, 0.3, 'painted', coat(SKY), 30), kit.plate(rect(-0.55, 0.83, 0.1, 1.08), -0.06, -0.05, 'gloss', coat('#24303c', 'gloss')), mesh(kit.ico(2)[0] * [0.13, 0.13, 0.09] + V(0.40, -0.05, 0.80), kit.ico(2)[1], 'gloss', 180, coat(RED, 'gloss')), m.peg(CREAM, 'hair').turn(np.pi).move(0.1, -0.75, 0), m.peg(NAVY, 'cap').turn(np.pi - 0.4).move(-0.55, -0.80, 0)]
    w.add(F.put(join(desk).on_vertices(), 3.3, v0 - 4.6, -0.45, -0.9))


def marble_run(x1, gy, top):
    """彈珠軌道的中心線（世界座標）：杯子底下 → 來回兩趟 → 轉一圈多 → 果嶺。每一段接著上一段"""
    r, ys, yn = 1.6, -4.6, gy - 1.6
    arc = lambda cx, cy, a0, a1, r_, n: [(cx + np.cos(a) * r_, cy + np.sin(a) * r_) for a in np.linspace(a0, a1, n)[1:]]
    P = [(x1, y) for y in np.linspace(gy - 1.48, ys, 9)]
    n1 = len(P)
    P += arc(x1 - r, ys, 0, -np.pi, r, 9)
    P += [(x1 - 2 * r, y) for y in np.linspace(ys, yn, 6)[1:]]
    n2 = len(P)
    P += arc(x1 - r, yn, np.pi, 0, r, 9)
    P += [(x1, y) for y in np.linspace(yn, ys + 0.6, 6)[1:]]
    n3 = len(P)
    r2 = 1.95
    P += arc(x1 - r2, ys + 0.6, 0, -2.5 * np.pi, r2, 21)
    P += [(x1 - r2 - 1.4, ys + 0.6 - r2), (20.0, ys + 0.6 - r2)]
    p = np.array(P)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    # 高度：一開始和最後平一點
    q = np.linspace(0, s[-1], 500)
    # 前面兩趟緩一點（真的用滾的，太快會飛出彎道），螺旋那段才陡
    k = (0.6 + 0.4 * smooth(0.2, 4.0, q)) * (1 + 0.6 * smooth(s[n3 - 1] - 2.0, s[n3 - 1] + 1.5, q)) * (1 - 0.8 * smooth(s[-1] - 5.0, s[-1], q))
    z = np.r_[0, np.cumsum((k[1:] + k[:-1]) / 2 * np.diff(q))]
    z = top - (top - BOX - 1.02) * z / z[-1]
    p = np.column_stack([p, np.interp(s, q, z)])
    # 最後 4 公尺自己一段
    n4 = int(np.searchsorted(s, s[-1] - 4.2))
    # 彎道外側翹起來：照轉彎的程度傾斜，進彎之前就先開始斜
    fine = np.arange(0, s[-1], 0.1)
    d = np.gradient(np.column_stack([np.interp(fine, s, p[:, i]) for i in (0, 1)]), axis=0)
    turn = -np.gradient(np.unwrap(np.arctan2(d[:, 1], d[:, 0]))) / 0.1
    lean = np.convolve(np.pad(np.clip(turn * 1.8, -1, 1), 13, mode='edge'), np.ones(27) / 27, 'valid') * 50 * (1 - smooth(s[-1] - 2.2, s[-1] - 0.6, fine))
    cutat = (0, 5, n1 - 1, n2 - 1, n3 - 1, n4, len(p) - 1)
    out = []
    for a, b in zip(cutat[:-1], cutat[1:]):
        t = np.linspace(0, 1, max(4, int((s[b] - s[a]) / 0.7)))
        out.append((p[a:b + 1], tuple(zip(t, np.interp(s[a] + (s[b] - s[a]) * t, fine, lean)))))
    return out


def hanger(parts, i, j, far=0.20, free=0.95):
    """第 `i` 段軌道的第 `j` 圈底下放一根橫桿：回傳兩端。往上的繩子會穿過上面的軌道就不行（None）"""
    g = parts[i].rings[j]
    a, b = g[0], g[-1]
    d = unit((b - a) * [1, 1, 0])
    half = np.linalg.norm((b - a)[:2]) / 2 + far
    c = (a + b) / 2
    c[2] = g[:, 2].min() - 0.13
    ends = np.array([c - d * half, c + d * half])
    if np.hypot(*(ends[:, :2] - [25.95, 7.3]).T).min() < 2.0:           # 上面是接球的杯子
        return None
    for st in parts:
        mid = st.rings.mean(1)
        above = mid[mid[:, 2] > c[2] + 0.8]
        if len(above) and np.linalg.norm(above[None, :, :2] - ends[:, None, :2], axis=-1).min() < free:
            return None
    return ends


def hang(w, parts):
    """軌道用繩子吊著，靠書架那一側有木頭的托架"""
    for i, st in enumerate(parts):
        g = st.rings
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g.mean(1), axis=0), axis=1))]
        for k, q in enumerate(np.arange(2.6, s[-1] - 1.0, 5.2)):
            j = int(np.searchsorted(s, q))
            a, b = g[j, 0], g[j, -1]
            low = g[j].min(0)[2] - 0.12
            if g[j, :, 0].mean() > 24.0 and abs(a[0] - b[0]) > 0.8 and low > 1.5:
                y = (a[1] + b[1]) / 2
                w.add(kit.beam((27.3, y, low - 0.06), (min(a[0], b[0]) - 0.05, y, low - 0.06), 0.24, 0.16, 1, base=coat(OAK, 'wood'), bevel=0.03, wobble=0), kit.beam((27.3, y, low - 1.7), (g[j, :, 0].mean() + 0.1, y, low - 0.16), 0.18, 0.14, 1, base=coat(OAK, 'wood'), bevel=0.03, wobble=0))
            elif low > 3.0:
                spot = next((q for q in (hanger(parts, i, n) for n in sorted(range(1, len(g) - 1), key=lambda n: abs(n - j)) if abs(n - j) < 8) if q is not None), None)
                if spot is None:
                    continue
                w.add(kit.beam(*spot, 0.10, 0.08, 1, base=coat(BEECH, 'wood'), bevel=0.02, wobble=0))
                for e in spot + unit(spot - spot[::-1]) * -0.05:
                    w.add(coarse(tube(np.array([e - Z * 0.10, V(e[0], e[1], m.HIGH)]), 0.022, 5, 'cloth', coat(CREAM, 'cloth'), caps=None).on_vertices(), 6.0))
                    w.add(mesh(kit.ico(1)[0] * 0.10 + e - Z * 0.12, kit.ico(1)[1], 'painted', 180, coat(BRIGHT[(i + k) % 6])).on_vertices())


def shelf_deck(w, h, top):
    """書架頂上的玩具：要繞過去"""
    base = top - 0.28
    for part, x, y, yaw in ((m.duck(0.62), 32.7, -1.6, -1.2), (m.cube(1.2, SKY, 4), 29.6, 1.0, 0.3), (m.rings_tower(0.55), 31.9, 3.4, 0)):
        part = part.put((x, y, top), yaw)
        w.add(part)
        rig.prism(h.solid, part.p[part.p[:, 2] < top + 0.45], top - 0.1, float(part.p[:, 2].max()))
    w.add(m.cube(0.9, CORAL, 7).put((29.65, 1.05, top + 1.2), 0.7), m.wedge(1.0, 0.9, 0.7, MUSTARD).put((29.65, 1.05, top + 2.1), 0.7))
    # 兩頭放不下球道的地方
    w.add(m.globe(1.5).put((31.4, 11.6, base), 0.4), m.top_toy(1.1).put((32.4, -11.0, base), 0.3), m.books_row(3.0, 4, 3.4).put((29.4, -9.6, base), -np.pi / 2))


HOLES = [h1, h2, h3, h4, h5, h6, h7, h8, h9]


# ── 房間裡的其他東西 ──
def dress(w):
    """不在球道上的玩具"""
    put = lambda part, x, y, z, yaw=0.0, s=1.0: w.add(part.put((x, y, z), yaw, s))
    # 床：枕頭、泰迪熊
    put(m.cushion(5.4, 6.6, 2.2, CREAM, 1), 3.0, 35.0, 8.3, 0.05), put(m.cushion(5.4, 6.6, 2.2, '#d9e6e2', 2), 3.1, 28.2, 8.3, -0.06)
    put(kit.thin(m.teddy(1.0, '#b0794a', RED), 0.5), 3.6, 31.8, 9.0, -np.pi / 2)
    # 書架：一排一排的書和玩具
    x0, x1, y0, y1, high, lv = m.SHELF
    for i, z in enumerate(lv):
        a = y1 - 0.8
        plan = ((8.6, 'books'), (3.6, 'toy'), (9.4, 'books'), (3.0, 'toy')) if i % 2 == 0 else ((3.4, 'toy'), (10.2, 'books'), (3.6, 'toy'), (7.4, 'books'))
        for j, (l, kind) in enumerate(plan):
            if kind == 'books':
                put(coarse(m.books_row(l, 10 + i * 5 + j, 5.0), 2.6), x0 + 2.9, a, z, -np.pi / 2)
            else:
                toy = (lambda: m.robot(0.62), lambda: m.dino(0.55, CORAL), lambda: m.rings_tower(0.8), lambda: m.mug(1.0, 2.2, CORAL, True, 4), lambda: m.teddy(0.62, '#d9b98a', TEAL), lambda: m.racer(SKY, 5).scale(1.4), lambda: m.top_toy(1.1), lambda: m.duck(0.7))[(i * 2 + (j > 1)) % 8]()
                put(kit.thin(toy, 0.3), x0 + 2.2, a - l / 2, z, -np.pi / 2 + (-0.3, 0.25)[j % 2])
            a -= l + 0.3
    # 牆上
    put(m.poster(8.5, 6.4, 0), 9.0, 39.86, 24.0), put(m.poster(6.6, 8.6, 1), -30.5, 39.86, 22.0), put(m.poster(8.0, 6.0, 2), 35.86, 24.0, 23.0, -np.pi / 2)
    put(m.clock(2.6), 35.8, -24.0, 27.0, -np.pi / 2)
    w.add(m.bunting(V(-35.4, 39.5, 34.5), V(12.0, 39.5, 34.0), 13, 2.6, 2.0, 2), m.bunting(V(35.5, 38.0, 34.0), V(35.5, -39.0, 34.5), 20, 3.0, 2.0, 5))
    put(kit.thin(m.mobile(9.5), 0.45), -12.0, 24.0, m.HIGH, 0.5)
    # 地上
    put(kit.thin(m.chest(10.0, 5.6, 5.0, SKY, 1), 0.5), -31.8, 33.4, 0, np.pi / 2), put(m.robot(1.15), -27.0, 13.2, 0, 1.0), put(kit.thin(m.dino(1.0), 0.45), -30.6, 6.4, 0, 0.8), put(kit.thin(m.duck(1.0), 0.5), -24.8, 3.2, 0, 1.4)
    put(m.rings_tower(1.2), -21.6, -6.2, 0, 0.0), put(m.top_toy(1.3), 14.6, 9.6, 0, 0.6), put(m.marble(0.9, SKY, 3), 11.6, 11.2, 0), put(m.marble(0.62, MUSTARD, 6), 13.0, 12.4, 0), put(m.marble(0.7, CORAL, 9), 17.4, 8.0, 0)
    for i, (x, y, yaw) in enumerate(((-20.6, 3.0, 0.2), (-21.0, 4.0, 0.35), (-21.3, 5.0, 0.55), (-21.8, 6.0, 0.7), (-22.5, 6.9, 0.9))):
        put(m.domino(1 + i, 6 - i, 1.0), x, y, 0, yaw + np.pi / 2)
    put(m.abc('C', 1.8, GREEN, 5), 15.4, -26.0, 0, 0.4), put(m.abc('彈', 1.8, RED, 6), 16.0, -28.2, 0, -0.3), put(m.abc('珠', 1.6, SKY, 7), 15.8, -27.2, 1.8, 0.2)
    put(m.pencil(6.5, 0.26, RED, 9), -20.0, -10.0, 0.26, 0.5), put(m.crayon(3.6, 0.28, TEAL), -22.8, -14.0, 0.28, 1.1)
    put(m.cube(2.0, TEAL, 11), -14.6, -36.6, 0, 0.3), put(m.cube(2.0, MUSTARD, 12), -12.4, -37.0, 0, -0.1), put(m.cube(1.8, RED, 13), -13.5, -36.8, 2.0, 0.5), put(m.cone(1.0, 1.7, GREEN), -13.5, -36.8, 3.8)
    put(m.dice(1.5), 1.6, -37.0, 0, 0.5), put(m.dice(1.2, RED, CREAM), 3.6, -37.6, 0, 1.1)


def garden(w):
    """窗外：遠遠的樹和天"""
    p, f = kit.ico(3)
    rng = np.random.default_rng(3)
    for i, (x, y, z, r) in enumerate(((-88, -44, 2, 17), (-96, -14, -2, 20), (-86, 12, 1, 15), (-98, 38, 4, 22), (-84, 60, -4, 15), (-60, -90, 0, 18), (-24, -98, 2, 21), (8, -92, -2, 16), (-110, -70, 6, 24), (44, -96, 2, 18))):
        q = p * [1.0, 1.0, 0.85]
        q = q * (1 + 0.13 * kit.N0(q * 2.2 + i * 7, 1, 3) + 0.05 * kit.N0(q * 7 + i, 1, 2))[:, None]
        g = mesh(q * r, f, 'leaf', 180, V(0.55, 0.92, 0.30) * rng.uniform(0.85, 1.1))
        g.tint = g.tint * (0.62 + 0.5 * smooth(-0.6, 0.9, g.p[:, 2] / r))[:, None]
        # 縮小、拉近：看起來一樣大，座標的範圍小才存得準
        w.add(g.move(x, y, z + 6).scale(0.62).on_vertices())
    for x0, y0, x1, y1 in ((-66, -66, -37.5, 60), (-37.5, -66, 40, -41.5)):
        w.add(m.upward(surface(np.stack([*np.meshgrid(np.linspace(x0, x1, 4), np.linspace(y0, y1, 6), indexing='ij'), np.full((4, 6), -6.0)], -1), 'leaf', tint=V(0.55, 0.95, 0.32))).on_vertices())


def build(pick=None):
    w = World('toys', None, ((-36, -40), (36, 40)))
    w.snowy, w.moss, w.cover, w.rough = False, 0.0, 'sand', 0.0
    w.tune = dict(glow=2.0, tree=True)
    w.lamps, w.clear, w.planted = [], [], []
    bare = lambda *a, **k: None
    w.styles.update(
        blocks=functools.partial(toy_blocks, high=0.28, thick=0.36, skirt=0.46), kerb=functools.partial(toy_blocks, high=0.24, thick=0.30, skirt=0.52, pal=(RED, CREAM), lo=0.60, hi=0.62, plain=0), kerb2=functools.partial(toy_blocks, high=0.24, thick=0.30, skirt=0.62, pal=(NAVY, CREAM), lo=0.60, hi=0.62, plain=0),
        pencils=pencils, crayons=functools.partial(pencils, high=0.22), ledge=ledge, bare=bare, lip=lip, trough=functools.partial(lip, r=0.055, color=BEECH, layer='painted'), flush=flush, tyres=tyres,
        funnel=funnel, beech=functools.partial(swept, high=0.24, thick=0.15, skirt=0.62, color=BEECH), hoop=functools.partial(swept, high=0.26, thick=0.16, skirt=0.20, color=MUSTARD, layer='gloss', mat='rough'), walnut=functools.partial(swept, high=0.18, thick=0.24, skirt=0.10, color=WALNUT, layer='wood'),
        steel=rim_ring, cabinet=functools.partial(swept, high=0.62, thick=0.30, skirt=2.4, color=RED, layer='gloss'), chrome=functools.partial(swept, high=0.26, thick=0.18, skirt=0.52, color=RED, layer='gloss'),
        tablewall=functools.partial(swept, high=1.30, thick=0.32, skirt=0.62, color=OAK, layer='wood'), oakwall=functools.partial(swept, high=0.24, thick=0.16, skirt=0.62, color=OAK, layer='wood'), steelrail=functools.partial(swept, high=0.24, thick=0.18, skirt=0.46, color=CREAM, layer='gloss'))
    w.sun = dict(toward=tuple(m.SUN), power=5.0, color=(1.0, 0.90, 0.74), angle=0.8)
    w.sun_flat = float(m.SUN[2])

    def light():
        import stage
        return m.room_light(stage)
    w.sky_light = light
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for h in w.holes:
        h.finish(w.styles)
    # 場外的地：地板、床面、桌面、書架頂
    (x0, y0), (x1, y1) = w.size
    w.X, w.Y = np.meshgrid(np.linspace(x0, x1, int(round((x1 - x0) / w.cell)) + 1), np.linspace(y0, y1, int(round((y1 - y0) / w.cell)) + 1))
    w.Z, w.far = np.zeros_like(w.X), np.zeros_like(w.X)
    w.blocks = [(*m.BED[:4], m.BED[4] + 0.16), (m.DESK[0] - 1, *m.DESK[1:5]), (*m.SHELF[:4], m.SHELF[4] + 0.55)]
    w.low = np.zeros_like(w.X)
    for a, b, c, d, z in w.blocks:
        w.Z[(w.X > a - 0.1) & (w.X < b + 0.1) & (w.Y > c - 0.1) & (w.Y < d + 0.1)] = z
    w.terrain = lambda: []
    w.settle()
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = pick[i] if pick else i + 1
        z = at[2] if getattr(h, 'sign_deck', False) else float(w.height(at[0], at[1])) + (0.15 if np.hypot(at[0] - m.RUG[0], at[1] - m.RUG[1]) < m.RUG[2] - 0.4 else 0.0)
        w.add(rig.tee_sign(n, h.name, h.par, base=coat(BEECH, 'wood'), plate=(RED, TEAL, NAVY)[i % 3], snow=False).put((at[0], at[1], z), h.yaw + yaw))
    dress(w)
    # 光存在頂點上的東西：太長的邊切短一點，明暗才不會糊成一大片
    tees = np.array([h.tee for h in w.holes])
    w.parts = refine(w.parts, 1.25, tees)
    for h in w.holes:
        h.show = refine(h.show, 1.25, tees)
    w.add(*m.shell())
    garden(w)
    return w


def coarse(part, size):
    """這一件最長的邊可以留到 `size` 公尺（其他的見 `refine`）"""
    part.coarse = size
    return part


def refine(parts, size, tees, close=5.0, small=0.42):
    """發球台旁邊的（離鏡頭最近）切得更細。一塊一塊的東西整塊一起切，接縫才不會裂開"""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    out = []
    for p in kit.flat(parts):
        if not (p.chart < 0).all():
            out.append(p)
            continue
        if hasattr(p, 'coarse'):
            out.append(kit.finer(p, p.coarse))
            continue
        _, same = np.unique(np.round(p.p / 2e-3).astype(np.int64), axis=0, return_inverse=True)
        g = same.reshape(-1)[p.f]
        n = int(g.max()) + 1 if len(g) else 0
        lab = connected_components(coo_matrix((np.ones(2 * len(g)), (np.r_[g[:, 0], g[:, 1]], np.r_[g[:, 1], g[:, 2]])), shape=(n, n)), directed=False)[1][g[:, 0]] if n else np.zeros(0, int)
        mid = p.p[p.f].mean(1)
        far = np.linalg.norm(mid[:, None] - tees[None], axis=-1).min(1)
        k = lab.max() + 1 if len(lab) else 0
        near = np.full(k, 1e9)
        np.minimum.at(near, lab, far)
        lo, hi = np.full((k, 3), 1e9), np.full((k, 3), -1e9)
        np.minimum.at(lo, lab, mid), np.maximum.at(hi, lab, mid)
        pick = ((near < close) & ((hi - lo).max(1) < 4.0))[lab] if k else np.zeros(0, bool)
        if pick.any():
            out.append(kit.finer(p.copy().only(pick), small))
        if not pick.all():
            out.append(kit.finer(p.copy().only(~pick), size))
    return out


def flush(hole, path, out, up, ring, skirt=0.52, color=CREAM):
    """沒有牆的邊，側面封起來"""
    k, q = len(path), np.arange(len(path) - 1)
    hole.solid.add(np.concatenate([path, path - Z * skirt]), np.column_stack([q, q + k, q + k + 1, q + 1]), 'wood')
    g = np.stack([path + out * 0.005, path + out * 0.03 - Z * 0.03, path + out * 0.03 - Z * skirt], 1)
    part = surface(g, 'painted', tint=coat(color))
    if (part.n * np.repeat(out, 3, 0)).sum(-1).mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    hole.show.append(part.on_vertices())


def rim_ring(hole, path, out, up, ring, r=0.02):
    """唱盤外面的一圈鐵邊"""
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    hole.show.append(tube(p + Z * 0.002, r, 6, 'gloss', coat('#d5d8dc', 'gloss'), caps=None).on_vertices())


if __name__ == '__main__':
    import bake
    import world
    quick = '--quick' in sys.argv
    pick = [int(x) for x in sys.argv[sys.argv.index('--only') + 1].split(',')] if '--only' in sys.argv else None
    w = build(pick)
    world.log('建好')
    w.physics()
    if '--physics' in sys.argv:
        sys.exit()
    w.gather()
    bake.bake(w, 2048 if quick else 3072, 24 if quick else 128)
    world.save(w)
