"""燈籠山城九個洞的主角：大茶壺、茶杯、礦車、大鼓、舞龍、天燈、銅錢、水道橋、屋頂上的貓。"""
import numpy as np

import kit
import lane
import rig
import town
from kit import V, beam, box, hexa, join, lathe, mesh, smooth, surface, tube, unit
from town import GOLD, PAPER, sweep

Z = V(0, 0, 1)
CLAY = '#9a5138'      # 紫砂
WHITE = '#eef1ec'     # 白瓷
BLUE = '#2f5f9e'      # 青花


def double(part, dark=0.7):
    """兩面都看得到的薄片"""
    b = part.copy()
    b.f, b.n = b.f[:, ::-1], -b.n
    b.tint = b.tint * dark
    return join([part, b])


def wrap(part, radius):
    """站在 x-z 平面的字、圖案，貼到一個繞 Z 軸的面上（朝 -y）；`radius(z)`"""
    q = kit.finer(part, 0.16)
    r = radius(q.p[:, 2])
    a = q.p[:, 0] / np.maximum(r, 1e-3) - np.pi / 2
    e = r - q.p[:, 1]
    q.n = np.column_stack([np.cos(a), np.sin(a), 0 * a])
    q.p = np.column_stack([e * np.cos(a), e * np.sin(a), q.p[:, 2]])
    return q


# ── 茶 ──
POT = [(1.25, 0.0), (1.36, 0.08), (1.32, 0.18), (1.70, 0.52), (1.98, 1.05), (1.98, 1.42), (1.74, 1.92), (1.34, 2.26), (1.08, 2.38), (1.08, 2.58), (0.95, 2.58), (0.95, 2.15), (0.0, 2.15)]


def pot_radius(z):
    q = np.array(POT[:9])
    return np.interp(z, q[:, 1], q[:, 0])


def teapot():
    """提樑壺：壺嘴朝 -x、提把跨在左右；壺口開著"""
    c = hexa(CLAY)
    g = [lathe(POT, 44, 'gloss', c, 40)]
    for z, r in ((0.36, 0.030), (2.02, 0.026)):
        a = np.linspace(0, 2 * np.pi, 45)
        q = pot_radius(z)
        g.append(tube(np.column_stack([np.cos(a) * q, np.sin(a) * q, np.full(45, z)]), r, 6, 'gloss', c * 0.8, caps=None))
    # 紅紙上寫一個茶字
    s = np.linspace(-0.62, 0.62, 9)
    d = np.array([[(x, -0.012, z) for x in s] for z in s])
    m = np.abs(d[..., 0]) + np.abs(d[..., 2])
    k = np.maximum(np.abs(d[..., 0]), np.abs(d[..., 2])) / np.maximum(m, 1e-6) * 1.25
    d[..., 0] *= k
    d[..., 2] *= k
    paper = surface(d, 'cloth', tint=hexa('#c0342a'))
    if paper.n[:, 1].mean() > 0:
        paper.f, paper.n = paper.f[:, ::-1], -paper.n
    g.append(wrap(paper, lambda z: pot_radius(z + 1.22)).move(0, 0, 1.22))
    g.append(wrap(rig.letters('茶', 0.80, 0.022, 0.012, '#241712'), lambda z: pot_radius(z + 1.22)).move(0, 0, 1.22))
    # 壺嘴
    path = kit.spline(np.array([(-1.62, 0, 0.72), (-2.25, 0, 1.02), (-2.72, 0, 1.72), (-3.05, 0, 2.38), (-3.36, 0, 2.74)]), 14)
    r = np.interp(np.linspace(0, 1, 14), [0, 0.35, 0.8, 1], [0.52, 0.36, 0.235, 0.22])
    g += [tube(path, r, 18, 'gloss', c, caps=None)]
    e = unit(path[-1] - path[-2])
    g += [tube(np.array([path[-1] - e * 0.02, path[-1] + e * 0.03]), 0.235, 18, 'gloss', c * 0.9, caps=None), tube(np.array([path[-1] - e * 0.05, path[-1] + e * 0.012]), 0.215, 18, 'cloth', 0.03, caps='cloth')]
    # 提把：竹子彎的，纏著藤
    a = np.linspace(0, np.pi, 19)
    arch = np.column_stack([np.cos(a) * 1.22, 0 * a, 2.42 + np.sin(a) ** 0.82 * 2.15])
    g.append(tube(arch, 0.115, 12, 'gloss', hexa('#b98d4e') * 0.8, up=(0, 1, 0), caps=None))
    for i in range(2, 17):
        n = unit(arch[min(i + 1, 18)] - arch[i - 1])
        for q in (-0.05, 0.0, 0.05) if 4 < i < 14 else (0.0,):
            g.append(tube(np.array([arch[i] + n * (q - 0.022), arch[i] + n * (q + 0.022)]), 0.132, 12, 'cloth', hexa('#6d4a2c'), caps=None))
    for s in (-1, 1):
        g.append(lathe([(0.0, -0.18), (0.20, -0.16), (0.23, 0.0), (0.17, 0.14), (0, 0.18)], 14, 'gloss', c * 0.95).move(s * 1.20, 0, 2.36))
    return join(g).on_vertices()


def pot_lid():
    """壺蓋，中心在原點，上面朝 +z"""
    c = hexa(CLAY)
    return lathe([(0.0, -0.12), (0.90, -0.12), (0.92, -0.02), (1.08, -0.02), (1.08, 0.06), (0.80, 0.20), (0.40, 0.32), (0.16, 0.36), (0.13, 0.46), (0.23, 0.58), (0.21, 0.72), (0.10, 0.80), (0, 0.81)], 36, 'gloss', c, 40).on_vertices()


CUP = [(0.98, 0.0), (0.98, 0.12), (1.36, 0.26), (1.78, 0.58), (2.06, 0.94), (2.13, 1.07), (2.10, 1.10), (2.03, 1.09), (1.99, 1.02)]


def cup_radius(z):
    q = np.array(CUP[:6])
    return np.interp(z, q[:, 1], q[:, 0])


def teacup(s=1.0, turf=False):
    """青花瓷杯；裡面是空的（大的那個裡面鋪草皮）"""
    prof = CUP if turf else [*CUP, (1.70, 0.55), (1.2, 0.24), (0, 0.18)]
    g = [lathe(prof, 48 if turf else 26, 'gloss', hexa(WHITE), 40)]
    n = 49 if turf else 27
    a = np.linspace(0, 2 * np.pi, n)
    for z, r in ((1.02, 0.020), (0.945, 0.010), (0.30, 0.016), (0.10, 0.014)):
        q = cup_radius(z) + 0.001
        g.append(tube(np.column_stack([np.cos(a) * q, np.sin(a) * q, np.full(n, z)]), r, 5, 'gloss', hexa(BLUE) * 0.8, caps=None))
    # 一圈海浪：半圓疊半圓
    m = 15
    t = np.linspace(0, np.pi, 9)
    for row, (z, off) in enumerate(((0.44, 0.0), (0.60, 0.5))):
        for i in range(m):
            c = 2 * np.pi * (i + off) / m
            for k in (1.0, 0.62, 0.26):
                h = z + np.sin(t) * 0.24 * k
                w = c + np.cos(t) * np.pi / m * k * 0.96
                r = cup_radius(h) + 0.004
                g.append(tube(np.column_stack([np.cos(w) * r, np.sin(w) * r, h]), 0.012, 4, 'gloss', hexa(BLUE) * (0.75 + 0.2 * row), caps=None))
    return join(g).on_vertices().scale(s)


# ── 礦車 ──
CART = dict(wide=1.06, long=2.00, wall=0.50)


def cart_solid(o):
    """車斗的碰撞：車頭朝 +y，左邊（-x）開著，地上鋪碎石"""
    a, b, h = CART['wide'] / 2, CART['long'] / 2, CART['wall']
    s = lane.Solid()
    s.add(np.array([(-a, -b, 0), (a, -b, 0), (a, b, 0), (-a, b, 0)]) + o, [[0, 1, 2, 3]], 'deep')
    s.add(np.array([(-a - 0.06, -b, -0.01), (-a - 0.06, b, -0.01), (-a + 0.05, b, 0.03), (-a + 0.05, -b, 0.03), (-a + 0.16, -b, 0), (-a + 0.16, b, 0)]) + o, [[1, 0, 3, 2], [3, 4, 5, 2]], 'wood')
    s.add(np.array([(-a - 0.06, -b, -0.01), (-a - 0.06, b, -0.01), (-a - 0.06, b, -0.3), (-a - 0.06, -b, -0.3)]) + o, [[0, 1, 2, 3]], 'wood')
    rig.cube(s, (a, -b - 0.06, -0.2), (a + 0.06, b + 0.06, h), 'rail', 0, o)
    for q in (-1, 1):
        lo, hi = sorted((q * b, q * (b + 0.06)))
        rig.cube(s, (-a - 0.06, lo, -0.2), (a + 0.06, hi, h), 'rail', 0, o)
    return rig.pack(s)


def cart(seed=0, tint='#7c5a44'):
    """礦車：木板車斗、鐵箍、四個輪子、車頭掛一盞燈"""
    a, b, h = CART['wide'] / 2, CART['long'] / 2, CART['wall']
    rng = np.random.default_rng(seed)
    c = hexa(tint)
    g = [box((-a - 0.05, -b - 0.05, -0.16), (a + 0.05, b + 0.05, -0.03), 'wood', c * 0.8, 0.015)]
    bed = np.array([[(x, y, 0.012 * kit.N0(V(x * 9, y * 9, seed))) for x in np.linspace(-a, a, 7)] for y in np.linspace(-b, b, 10)])
    g.append(surface(bed, 'stone', tint=0.62))
    if g[-1].n[:, 2].mean() < 0:
        g[-1].f, g[-1].n = g[-1].f[:, ::-1], -g[-1].n
    for i in range(3):
        z0, z1 = i * h / 3 - (0.14 if i == 0 else 0), (i + 1) * h / 3 - 0.008
        t = c * rng.uniform(0.85, 1.15)
        g.append(box((a, -b - 0.05, z0), (a + 0.055, b + 0.05, z1), 'wood', t, 0.008, seed=i, grain=1))
        for q in (-1, 1):
            lo, hi = sorted((q * b, q * (b + 0.055)))
            g.append(box((-a - 0.05, lo, z0), (a + 0.05, hi, z1), 'wood', t * rng.uniform(0.9, 1.1), 0.008, seed=i + 5))
    g.append(box((-a - 0.06, -b, -0.12), (-a + 0.02, b, 0.02), 'metal', 0.8, 0.01))
    # 鐵箍
    for y in (-b - 0.07, -b * 0.4, b * 0.4, b + 0.03):
        g.append(box((a + 0.045, y, -0.14), (a + 0.075, y + 0.05, h + 0.02), 'metal', 0.7, 0.005))
    for q in (-1, 1):
        for x in (-a * 0.75, a * 0.75):
            lo, hi = sorted((q * (b + 0.045), q * (b + 0.075)))
            g.append(box((x - 0.025, lo, -0.14), (x + 0.025, hi, h + 0.02), 'metal', 0.7, 0.005))
        g.append(box((-a - 0.06, q * (b + 0.028) - 0.04, h), (a + 0.08, q * (b + 0.028) + 0.04, h + 0.035), 'metal', 0.85, 0.006))
    g.append(box((a - 0.012, -b - 0.06, h), (a + 0.068, b + 0.06, h + 0.035), 'metal', 0.85, 0.006))
    # 底盤和輪子
    for x in (-0.36, 0.36):
        g.append(box((x - 0.05, -b + 0.02, -0.30), (x + 0.05, b - 0.02, -0.15), 'metal', 0.45, 0.01))
        for y in (-0.62, 0.62):
            s = 1 if x > 0 else -1
            g.append(lathe([(0, -0.05), (0.17, -0.05), (0.17, 0.0), (0.21, 0.01), (0.21, 0.04), (0.10, 0.045), (0.06, 0.02), (0, 0.02)], 16, 'metal', 0.75, 40).turn(-s * np.pi / 2, 1).move(x - s * 0.02, y, -0.36))
    for y in (-0.62, 0.62):
        g.append(tube(np.array([(-0.36, y, -0.36), (0.36, y, -0.36)]), 0.035, 8, 'metal', 0.5, caps=None))
    g += [tube(np.array([(a * 0.55, b + 0.05, h + 0.02), (a * 0.55, b + 0.10, h + 0.34), (a * 0.55, b + 0.22, h + 0.40)]), 0.014, 5, 'metal', 0.5, caps=None), town.lantern(0.10, PAPER * 1.4, seed, tassel=False).move(a * 0.55, b + 0.22, h + 0.40)]
    return join(g).on_vertices()


def rails(track, gauge=0.72, every=0.62, drop=0.57, seed=0):
    """鐵軌和枕木。`track` 是車斗底的路線（一圈，不重複第一點）"""
    p = np.asarray(track, float)
    k = len(p)
    d = unit((np.roll(p, -1, 0) - np.roll(p, 1, 0)))
    side = unit(np.column_stack([d[:, 1], -d[:, 0], 0 * d[:, 0]]))
    g = []
    q = p - Z * drop
    ids = np.r_[np.arange(k), 0]
    for s in (-1, 1):
        line = (q + side * s * gauge / 2)[ids]
        for a in range(0, k, 24):
            b = min(a + 24, k)
            g.append(sweep(line[a:b + 1], 0.05, 0.075, 'metal', 0.95, caps=False))
    rng = np.random.default_rng(seed)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q[ids], axis=0), axis=1))]
    for t in np.arange(0, s[-1], every):
        i = min(int(np.searchsorted(s, t, 'right')) - 1, k - 1)
        c = q[i] - Z * 0.09
        e = side[i] * 0.58
        g.append(beam(c - e, c + e, 0.17, 0.11, seed=int(rng.integers(9999)), base='#a88a70', cuts=1))
    return join(g).on_vertices()


def crystal(size=0.5, seed=0, tint=(0.25, 1.15, 1.35), n=6):
    """發光的水晶簇"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(n):
        long, r = size * rng.uniform(0.55, 1.25), size * rng.uniform(0.10, 0.19)
        c = town.facets([(r * 0.8, -0.1), (r, long * 0.25), (r * 0.92, long * 0.75), (0.0, long)], 6, 'glow', 1.0, 20)
        k = np.clip(c.p[:, 2] / long, 0, 1)
        c.tint = np.asarray(tint, float) * (0.25 + 0.9 * k**1.5)[:, None] * rng.uniform(0.75, 1.15)
        q, e = rng.uniform(0, 6.28), rng.uniform(0.05, 0.75)
        g.append(c.turn(rng.uniform(0, 1)).turn(e, 0).turn(q))
    return join(g).on_vertices()


# ── 鼓 ──
def drum(r=1.0, high=1.1, seed=0, word=None):
    """大鼓：紅色鼓身、兩圈鼓釘、牛皮鼓面。底在 z = 0"""
    c = hexa('#a92a1f')
    bulge = [(r * 0.94, 0.05), (r * 1.06, high * 0.28), (r * 1.10, high * 0.5), (r * 1.06, high * 0.72), (r * 0.94, high - 0.05)]
    n = 40
    g = [lathe(bulge, n, 'gloss', c, 60)]
    skin = lathe([(r * 0.965, high - 0.19), (r * 0.985, high - 0.17), (r * 0.97, high - 0.05), (r * 0.90, high), (r * 0.5, high + 0.010), (0.0, high + 0.012)], n, 'plaster', hexa('#e8d3a4'), 40)
    ring = np.hypot(skin.p[:, 0], skin.p[:, 1]) / r
    skin.tint = skin.tint * (1 - 0.30 * smooth(0.55, 0.95, ring))[:, None]
    g += [kit.fix(skin), kit.fix(lathe([(0.0, 0.0), (r * 0.90, 0.0), (r * 0.97, 0.05), (r * 0.985, 0.17), (r * 0.965, 0.19)], n, 'plaster', hexa('#cdb888'), 40))]
    a = np.linspace(0, 2 * np.pi, n + 1)
    g += [tube(np.column_stack([np.cos(a) * r * 0.62, np.sin(a) * r * 0.62, np.full(n + 1, high + 0.010)]), 0.018, 4, 'gloss', hexa('#7d1f16'), caps=None)]
    for z in (0.13, high - 0.13):
        m = int(r * 22)
        for i in range(m):
            q = 2 * np.pi * i / m
            g.append(lathe([(0.036, 0.0), (0.026, 0.022), (0, 0.032)], 6, 'gloss', hexa(GOLD) * 0.9, 80).turn(np.pi / 2, 1).move(r * 0.985, 0, 0).turn(q).move(0, 0, z))
    for i in range(4):
        q = i * np.pi / 2 + 0.4
        t = np.linspace(0, 2 * np.pi, 13)
        hoop = np.column_stack([np.cos(t) * 0.11, 0.05 * np.abs(np.cos(t)) - 0.0, np.sin(t) * 0.11 - 0.05])
        g.append(tube(hoop, 0.018, 6, 'gloss', hexa(GOLD) * 0.8, caps=None).turn(-np.pi / 2).move(r * 1.13, 0, high * 0.55).turn(q))
    if word:
        L = rig.letters(word, r * 0.95, 0.0, 0.02, '#7d1f16').turn(-np.pi / 2, 0)
        g.append(L.move(0, 0, high + 0.018))
    return join(g).on_vertices()


# ── 龍 ──
SCALE = V(0.98, 0.15, 0.03)
GILD = V(0.98, 0.46, 0.08)


def dragon_body(rings):
    """龍身：上面開口的紙燈籠長筒（外皮），一節一節的竹箍、背鰭、金色的邊。`rings` 是滾道的一圈一圈，外皮就貼著它的兩邊。→（畫面, 外皮的格子）"""
    g = np.asarray(rings, float)
    path = (g[:, 0] + g[:, -1]) / 2
    half = (g[:, -1] - g[:, 0]) / 2
    hw = np.linalg.norm(half, axis=1, keepdims=True)
    d = unit(np.gradient(path, axis=0))
    u = unit(np.cross(half, d))
    r = half / hw
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    ang = np.linspace(0, np.pi, 17)          # 從右邊的口沿，繞過底下，到左邊的口沿
    x, z = np.cos(ang), -np.sin(ang) ** 0.75
    deep = ((path[:, None] - g) * u[:, None]).sum(-1).max(1) + 0.10
    k = len(path)
    p = path[:, None] + r[:, None] * (x[None] * (hw + 0.055))[..., None] + u[:, None] * (z[None] * deep[:, None])[..., None]
    skin_ = p
    g = surface(p, 'glow')
    c = path + u * 0.1
    if ((g.p - np.repeat(c, 17, 0)) * g.n).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    # 鱗片：交錯的深淺；肚子是金色
    i, j = np.meshgrid(np.arange(k), np.arange(17), indexing='ij')
    belly = np.exp(-((ang - np.pi / 2) / 0.62) ** 2)
    rib = 0.72 + 0.34 * np.abs(np.sin(s * np.pi / 0.62))
    check = np.where((i + j) % 2, 1.12, 0.72)
    t = SCALE * (1 - belly[None, :, None]) + GILD * 0.8 * belly[None, :, None]
    g.tint = (t * (rib[:, None] * check * (0.72 + 0.28 * (1 - np.abs(z))[None]))[..., None]).reshape(-1, 3)
    out = [g]
    for m in (0, 16):
        out.append(tube(p[:, m] + u * 0.015, 0.05, 8, 'gloss', hexa(GOLD) * 0.85, caps='gloss'))
    # 兩邊的火焰鰭
    n = int(s[-1] / 0.46)
    for q in range(n):
        a = (q + 0.5) / n * s[-1]
        e = [np.interp(a, s, path[:, m]) for m in range(3)]
        w = int(np.argmin(np.abs(s - a)))
        for side in (-1, 1):
            m = 0 if side > 0 else 16
            o = p[w, m]
            f, l = d[w], 0.34 + 0.10 * np.sin(a * 2.2)
            tip = o + r[w] * side * 0.16 + u[w] * l - f * 0.20
            pts = np.array([o - f * 0.17, o + f * 0.17, o + f * 0.02 + u[w] * l * 0.55 + r[w] * side * 0.10, tip])
            fin = kit.Part(pts, [[0, 1, 2], [0, 2, 3]], np.tile(r[w] * side, (4, 1)), pts[:, :2], 'glow', np.array([GILD * 0.95, GILD * 0.95, V(1.08, 0.27, 0.04), V(0.95, 0.10, 0.02)]))
            out.append(double(kit.fix(fin), 0.8))
    return join(out).on_vertices(), skin_


def blob(at, size, layer, tint, level=2, bump=0.0, seed=0):
    p, f = kit.ico(level)
    if bump:
        p = p * (1 + bump * kit.N0(p * 1.6 + seed))[:, None]
    return mesh(p * np.asarray(size, float) + np.asarray(at, float), f, layer, 90, tint)


def horn(path, r, tint=GOLD, sides=9):
    path = kit.spline(np.asarray(path, float), 10)
    return tube(path, np.linspace(r, r * 0.12, 10), sides, 'gloss', hexa(tint) * 0.9, caps='gloss')


def flames(at, way, side, count, long, wide, seed=0, layer='glow'):
    """一撮火焰形的毛"""
    rng = np.random.default_rng(seed)
    g = []
    at, way, side = V(*at), unit(way), unit(side)
    up = np.cross(side, way)
    for i in range(count):
        q = (i + 0.5) / count * 2 - 1
        l = long * rng.uniform(0.75, 1.15) * (1 - 0.35 * q * q)
        d = unit(way + side * q * 0.75 + up * rng.uniform(-0.2, 0.3))
        t = np.linspace(0, 1, 6)
        curl = up * (0.22 * l * np.sin(t * 3.0))[:, None]
        mid = at + side * q * wide * 0.5 + d * (l * t)[:, None] + curl
        w = side * (wide / count * 0.95 * np.array([0.7, 1.0, 0.95, 0.7, 0.38, 0.02]))[:, None]
        p = np.stack([mid - w, mid + w], 1)
        c = np.array([GILD * 0.7, GILD, V(1.10, 0.36, 0.05), V(1.08, 0.25, 0.035), V(0.98, 0.14, 0.025), V(0.82, 0.07, 0.02)])
        part = surface(p, layer)
        part.tint = np.repeat(c if layer == 'glow' else c * 0.5, 2, 0)
        g.append(double(part, 0.85))
    return join(g)


def dragon_top():
    """龍頭的上半部（會開合），嘴朝 -y，轉軸在原點；門牙尖在 (0, -2.15, -0.62)"""
    g = []
    # 上顎：從後腦往前、越往前越窄，鼻子翹起來
    t = np.linspace(0, 1, 15)
    y = 0.35 - 2.65 * t
    w = np.interp(t, [0, 0.25, 0.5, 0.75, 0.92, 1], [0.95, 1.12, 1.02, 0.86, 0.80, 0.55])
    h = np.interp(t, [0, 0.2, 0.42, 0.62, 0.85, 0.95, 1], [0.55, 0.98, 0.92, 0.56, 0.62, 0.52, 0.22])
    base = np.interp(t, [0, 0.3, 0.7, 1], [-0.28, -0.24, -0.22, -0.16])
    a = np.linspace(-0.12, np.pi + 0.12, 19)
    p = np.stack([w[:, None] * np.cos(a) * (1 - 0.10 * np.sin(a) ** 2), np.repeat(y[:, None], 19, 1), base[:, None] + h[:, None] * np.sin(a)], -1)
    skin = surface(p, 'glow')
    if (skin.n * (skin.p - np.repeat(np.stack([0 * y, y, base], -1), 19, 0))).sum() < 0:
        skin.f, skin.n = skin.f[:, ::-1], -skin.n
    i, j = np.meshgrid(np.arange(15), np.arange(19), indexing='ij')
    mid = np.exp(-((a - np.pi / 2) / 0.35) ** 2)
    skin.tint = ((SCALE * (1 - 0.75 * mid[None, :, None]) + GILD * 0.75 * mid[None, :, None]) * (np.where((i + j) % 2, 1.08, 0.74) * (0.75 + 0.35 * np.sin(a)[None]))[..., None]).reshape(-1, 3)
    g.append(skin)
    cap = np.stack([p[-1], np.repeat((p[-1].mean(0))[None], 19, 0)], 0)
    nose = surface(cap, 'glow', tint=SCALE * 0.8)
    if nose.n[:, 1].mean() > 0:
        nose.f, nose.n = nose.f[:, ::-1], -nose.n
    g.append(nose)
    # 上顎的底（嘴巴裡面）
    pal = surface(np.stack([np.stack([-w * 0.95, y, base + 0.02], -1), np.stack([w * 0.95, y, base + 0.02], -1)], 1), 'cloth', tint=hexa('#7c1420'))
    if pal.n[:, 2].mean() > 0:
        pal.f, pal.n = pal.f[:, ::-1], -pal.n
    g.append(pal)
    # 嘴唇的金邊
    lip = np.vstack([p[:, 0], [[0, y[-1] - 0.16, base[-1] + 0.02]], p[::-1, -1]])
    g.append(tube(kit.resample(lip, step=0.22), 0.055, 7, 'gloss', hexa(GOLD) * 0.9))
    # 鼻孔、鼻頭
    for s in (-1, 1):
        g += [blob((s * 0.30, y[-2] - 0.02, 0.24), (0.24, 0.26, 0.21), 'glow', GILD * 0.85), blob((s * 0.31, y[-2] - 0.24, 0.25), (0.10, 0.06, 0.09), 'cloth', 0.03, 1)]
        # 眼睛：大大圓圓的
        c = V(s * 0.60, -0.62, 0.66)
        g += [blob(c, (0.34, 0.34, 0.36), 'glow', V(0.95, 0.86, 0.68)), blob(c + V(s * 0.10, -0.26, 0.03), (0.17, 0.13, 0.19), 'gloss', 0.03), blob(c + V(s * 0.06, -0.385, 0.11), (0.045, 0.03, 0.045), 'glow', 1.6, 1)]
        a2 = np.linspace(0, np.pi, 11)
        lid = np.column_stack([np.cos(a2) * 0.37, 0 * a2 - 0.06, np.sin(a2) * 0.39])
        g.append(tube(c + lid, 0.05, 7, 'gloss', hexa(GOLD) * 0.9))
        g.append(flames(c + V(s * 0.05, 0.05, 0.36), V(s * 0.35, 0.35, 0.9), V(0.3 * s, 1, 0), 5, 0.62, 0.62, 4 + s))
        # 角、耳朵、鬍鬚
        g += [horn([(s * 0.48, 0.05, 0.72), (s * 0.66, 0.45, 1.22), (s * 0.60, 1.05, 1.55), (s * 0.82, 1.55, 1.98)], 0.115), horn([(s * 0.63, 0.62, 1.32), (s * 0.95, 0.80, 1.55), (s * 1.08, 0.82, 1.92)], 0.065)]
        g.append(flames((s * 1.02, 0.02, 0.25), V(s * 0.75, 0.85, 0.35), V(0, 0.3, 1), 4, 0.72, 0.5, 9 + s))
        g.append(tube(kit.spline(np.array([(s * 0.62, y[-3], 0.02), (s * 1.15, y[-1] - 0.25, 0.10), (s * 1.55, y[-1] + 0.10, 0.65), (s * 1.85, y[-1] + 0.95, 0.55), (s * 2.10, y[-1] + 1.55, 1.05)]), 18), np.linspace(0.05, 0.010, 18), 6, 'glow', GILD * 0.9, caps='glow'))
    g.append(flames((0, 0.42, 0.62), V(0, 0.95, 0.55), V(1, 0, 0), 9, 1.05, 1.7, 21))
    # 牙齒
    for x, l in ((-0.66, 0.30), (-0.40, 0.44), (-0.14, 0.26), (0.14, 0.26), (0.40, 0.44), (0.66, 0.30)):
        yy = -2.30 + 0.30 * abs(x) ** 1.6
        g.append(lathe([(0.0, -l), (0.055, -l * 0.55), (0.095, 0.0), (0.09, 0.06)], 9, 'gloss', hexa('#fff6e2'), 80).move(x, yy + 0.12, -0.17))
    return join(g).on_vertices()


def jaw_solid(o):
    """龍頭上顎的碰撞：一排牙齒（下緣是尖的，不會把球壓死）加上顎"""
    s = lane.Solid()
    a = 0.86
    p = np.array([(-a, -2.24, 0.35), (a, -2.24, 0.35), (-a, -2.13, -0.60), (a, -2.13, -0.60), (-a, -1.96, 0.35), (a, -1.96, 0.35)]) + o
    s.add(p, [[0, 2, 3, 1], [4, 5, 3, 2]], 'rail')
    s.add(p, [[0, 4, 2], [1, 3, 5]], 'rail')
    q = np.array([(-a, -2.0, -0.10), (a, -2.0, -0.10), (a, 0.2, 0.02), (-a, 0.2, 0.02)]) + o
    s.add(q, [[0, 1, 2, 3]], 'rail')
    return rig.pack(s)


def dragon_jaw():
    """下顎：開口朝 -y，中間讓出滾道（|x| < 0.78），z = 0 是滾道的高度"""
    g = []
    t = np.linspace(0, 1, 9)
    for s in (-1, 1):
        edge = np.column_stack([s * np.interp(t, [0, 0.5, 1], [1.02, 0.98, 0.84]), 0.35 - 2.35 * t, 0.16 + 0.10 * np.sin(t * np.pi)])
        inn = np.column_stack([s * np.full(9, 0.80), edge[:, 1], np.full(9, 0.02)])
        low = np.column_stack([s * np.interp(t, [0, 0.5, 1], [0.95, 0.92, 0.78]), edge[:, 1], np.full(9, -0.55)])
        g1 = surface(np.stack([inn, edge], 1), 'cloth', tint=hexa('#8c1a24'))
        g2 = surface(np.stack([edge, low], 1), 'glow', tint=SCALE * 0.8)
        for q, w in ((g1, V(-s, 0, 0.6)), (g2, V(s, 0, 0))):
            if (q.n @ w).mean() < 0:
                q.f, q.n = q.f[:, ::-1], -q.n
            g.append(q)
        g.append(tube(edge, 0.05, 7, 'gloss', hexa(GOLD) * 0.9))
        for i in (2, 4, 6, 8):
            g.append(lathe([(0.075, -0.03), (0.06, 0.08), (0.0, 0.26)], 8, 'gloss', hexa('#fff6e2'), 80).move(edge[i, 0] * 0.97, edge[i, 1], edge[i, 2] + 0.02))
        g.append(flames((s * 0.85, -0.6, -0.35), V(s * 0.6, 0.5, -0.9), V(0, 1, 0), 6, 0.55, 1.5, 31 + s))
    chin = surface(np.array([[(x, -2.0, z) for z in (-0.55, -0.03)] for x in np.linspace(-0.82, 0.82, 5)]), 'glow', tint=SCALE * 0.8)
    if chin.n[:, 1].mean() > 0:
        chin.f, chin.n = chin.f[:, ::-1], -chin.n
    g += [chin, flames((0, -1.95, -0.42), V(0, -0.55, -0.8), V(1, 0, 0), 7, 0.62, 1.2, 41)]
    return join(g).on_vertices()


def pearl(r=0.7):
    """龍珠：發光的球，周圍一圈火焰"""
    p, f = kit.ico(3)
    g = mesh(p * r, f, 'glow', 90, 1.0)
    k = kit.N0(p * 2.2, 1.0, 3)[: len(g.p)] if len(g.p) == len(p) else kit.N0(g.p / r * 2.2, 1.0, 3)
    g.tint = V(1.7, 1.25, 0.62) * (0.72 + 0.34 * k)[:, None]
    out = [g]
    for i in range(7):
        q = 2 * np.pi * i / 7
        d = V(np.cos(q), np.sin(q), 0)
        out.append(flames(d * r * 0.95 - Z * r * 0.25, d * 0.5 + Z, V(-d[1], d[0], 0), 2, r * 1.0, r * 0.6, i))
    return join(out).on_vertices()


# ── 天燈 ──
def sky_lantern(r=1.02, high=2.5, basket=(1.5, 2.2), word='福', tint=(1.75, 0.62, 0.14)):
    """大天燈吊著竹籃。籃子底面中心在原點，籃子的前後（±y）開著"""
    a, b = basket[0] / 2, basket[1] / 2
    g = []
    top = 2.1
    prof = [(0.60, 0.0), (0.80, 0.25), (0.97, 0.85), (1.02, 1.45), (0.92, 2.05), (0.62, 2.42), (0.24, 2.56), (0.0, 2.60)]
    n = 24
    bag = lathe([(q * r, z * high / 2.6) for q, z in prof], n, 'glow', 1.0, 80)
    k = bag.p[:, 2] / high
    seam = np.abs(((np.arctan2(bag.p[:, 1], bag.p[:, 0]) / (2 * np.pi) * 6 + 0.25) % 1) - 0.5) * 2
    bag.tint = np.asarray(tint, float) * (0.42 + 0.85 * np.exp(-((k - 0.10) / 0.52) ** 2))[:, None] * (0.80 + 0.25 * np.minimum(seam * 3, 1))[:, None]
    bag.tint[:, 1] *= 0.75 + 0.6 * np.exp(-((k - 0.05) / 0.32) ** 2)
    g.append(bag.move(0, 0, top))
    if word:
        L = rig.letters(word, 1.05, 0.012, 0.014, '#2a0f08')
        L.layer[:] = kit.LAYER['glow']
        L.tint[:] = V(0.10, 0.02, 0.01)
        rr = np.array([(q * r, z * high / 2.6) for q, z in prof])
        for s in (0, np.pi):
            g.append(wrap(L, lambda z: np.interp(z + 1.2, rr[:, 1], rr[:, 0])).turn(s).move(0, 0, top + 1.2))
    t = np.linspace(0, 2 * np.pi, n + 1)
    g.append(tube(np.column_stack([np.cos(t) * 0.61 * r, np.sin(t) * 0.61 * r, np.full(n + 1, top)]), 0.03, 6, 'wood', hexa('#c9a56a'), caps=None))
    g.append(blob((0, 0, top - 0.10), (0.16, 0.16, 0.13), 'glow', V(2.2, 1.3, 0.4), 1))
    g.append(tube(np.array([(-0.61 * r, 0, top), (0.61 * r, 0, top)]), 0.018, 5, 'metal', 0.6, caps=None))
    # 籃子
    c = hexa('#c79a5c')
    g.append(box((-a - 0.04, -b, -0.16), (a + 0.04, b, -0.02), 'wood', c * 0.8, 0.02))
    bed = np.array([[(x, y, 0.006 * kit.N0(V(x * 8, y * 8, 1))) for x in np.linspace(-a, a, 7)] for y in np.linspace(-b + 0.02, b - 0.02, 10)])
    m = surface(bed, 'cloth', tint=hexa('#b03a2a'))
    if m.n[:, 2].mean() < 0:
        m.f, m.n = m.f[:, ::-1], -m.n
    g.append(m)
    for s in (-1, 1):
        for z in np.arange(0.05, 0.62, 0.11):
            y = np.linspace(-b, b, 13)
            g.append(tube(np.column_stack([s * a + 0.022 * np.sin(np.arange(13) * np.pi + (z * 9.1 // 1) * np.pi), y, np.full(13, z)]), 0.050, 6, 'wood', c * (0.85 + 0.25 * ((z * 9.1) // 1 % 2)), caps='wood'))
        for y in np.linspace(-b + 0.05, b - 0.05, 6):
            g.append(tube(np.array([(s * a, y, -0.05), (s * a, y, 0.68)]), 0.028, 6, 'wood', c * 0.7))
        g.append(tube(np.array([(s * a, -b, 0.68), (s * a, b, 0.68)]), 0.055, 8, 'wood', c * 1.05))
        for y in (-b + 0.1, b - 0.1):
            g.append(tube(np.array([(s * a, y, 0.68), (s * 0.44 * r, y * 0.42, top)]), 0.016, 5, 'cloth', hexa('#c9b48a'), caps=None))
    return join(g).on_vertices()


# ── 銅錢 ──
def coin_marks(r, z=0.0, text='山城通寶', tint='#8a5f2a'):
    """銅錢上的四個字（上下右左）"""
    g = []
    for ch, (x, y) in zip(text, ((0, 1), (0, -1), (1, 0), (-1, 0))):
        L = rig.letters(ch, r * 0.46, 0.0, 0.02, tint).turn(-np.pi / 2, 0)
        L.layer[:] = kit.LAYER['metal']
        L.tint = L.tint * 1.4
        g.append(L.move(x * r * 0.62, y * r * 0.62, z + 0.012))
    return join(g).on_vertices()


# ── 水道橋 ──
def aqueduct(F, u, spans, z_top, foot, wide=2.3, seed=0, tint=1.0):
    """石拱橋：`spans` 是橋墩中心的 v；`z_top(v)` 橋面底下的高度、`foot(v)` 地面高度（都是 F 的高度）"""
    rng = np.random.default_rng(seed)
    g = []
    pier = 1.05
    a = wide / 2

    def stones(c, lay=(0.84, 1.14)):
        c = np.asarray(c)
        t = np.asarray(tint, float) * rng.uniform(*lay, (len(c), 1)) * (1 + rng.normal(0, 0.03, (len(c), 3)))
        return kit.blocks(c, 0.03, 'stone', t, seed=int(rng.integers(9999)))

    quads = []
    for v in spans:
        lo, hi = foot(v) - 1.2, z_top(v) - 0.30
        n = max(1, int(round((hi - lo) / 0.52)))
        zs = np.linspace(lo, hi, n + 1)
        for i in range(n):
            k = 1 + 0.16 * (1 - (i + 0.5) / n)
            p, w = pier / 2 * k, a * (1 + 0.05 * (1 - i / n))
            cut = rng.uniform(-0.35, 0.35)
            for x0, x1 in ((-w, cut), (cut, w)):
                e = rng.uniform(-0.02, 0.02, 4)
                c = kit.corners((x0 + 0.008, v - p + e[0], zs[i] + 0.006), (x1 - 0.008, v + p + e[1], zs[i + 1] - 0.006))
                quads.append(c + [u, 0, 0])
    for v0, v1 in zip(spans[:-1], spans[1:]):
        s0, s1 = v0 + pier / 2, v1 - pier / 2
        r = (s1 - s0) / 2
        c = (s0 + s1) / 2
        crown = z_top(c) - 0.37 - r * 0.04       # 拱石的頂面剛好在橋面底下
        spring = crown - r * 0.86
        m = 11
        for i in range(m):
            t0, t1 = np.pi * i / m, np.pi * (i + 1) / m
            for x0, x1 in ((-a - 0.03, -0.05), (0.05, a + 0.03)):
                q = np.zeros((8, 3))
                for j in range(8):
                    t = t1 if j >> 1 & 1 else t0
                    rr = r + (0.36 if j >> 2 & 1 else 0.0)
                    q[j] = (x1 if j & 1 else x0, c - np.cos(t) * rr, spring + np.sin(t) * rr * (0.86 if not j >> 2 & 1 else 0.90))
                quads.append(q + [u, 0, 0])
        # 拱上面填平
        for z0 in np.arange(spring, z_top(c) - 0.3, 0.44):
            z1 = min(z0 + 0.44, z_top(c) - 0.02)
            for side in (-1, 1):
                h = np.clip((z0 + 0.1 - spring) / (r * 0.90 + 0.30), 0, 1)
                half = (r + 0.30) * np.sqrt(max(1 - h * h, 0))
                y0, y1 = (s0 - 0.05, c - half) if side < 0 else (c + half, s1 + 0.05)
                if z0 > crown + 0.22:
                    y0, y1 = (s0, c) if side < 0 else (c, s1)
                x = y0
                while y1 - x > 0.12:
                    l = min(rng.uniform(0.6, 1.2), y1 - x)
                    # 橋面是斜的：頂面照自己那一段的高度，不能凸出來
                    top = min(z1, z_top(x) - 0.03, z_top(x + l) - 0.03)
                    if top - z0 > 0.05:
                        quads.append(kit.corners((-a + 0.06 + rng.uniform(-0.02, 0.02), x + 0.006, z0 + 0.006), (a - 0.06 + rng.uniform(-0.02, 0.02), x + l - 0.006, top - 0.006)) + [u, 0, 0])
                    x += l
    g.append(stones(quads))
    return F.put(join(g).dust(0.5, 0.75, 1.15, seed, 'grass').on_vertices())


# ── 貓 ──
def cat(tint='#d98b45', seed=0):
    """睡在屋頂上的貓，捲成一團"""
    c, w = hexa(tint), hexa('#f4e6d2')
    a = np.linspace(-0.35, 4.3, 22)
    path = np.column_stack([np.cos(a) * 0.30, np.sin(a) * 0.24, np.interp(np.arange(22), [0, 10, 21], [0.20, 0.24, 0.19])])
    r = np.interp(np.arange(22), [0, 3, 9, 15, 21], [0.13, 0.20, 0.24, 0.21, 0.13])
    body = tube(path, r, 14, 'cloth', c, caps='cloth')
    ang = np.arctan2(body.p[:, 1], body.p[:, 0])
    body.tint = c * (0.72 + 0.42 * (np.sin(ang * 11) > 0.1))[:, None]
    body.tint[body.p[:, 2] < 0.09] = w
    g = [body]
    h = V(0.37, -0.20, 0.20)
    g += [blob(h, (0.185, 0.165, 0.155), 'cloth', c), blob(h + V(0.05, -0.12, -0.045), (0.085, 0.06, 0.055), 'cloth', w, 1)]
    for s in (-1, 1):
        g.append(mesh(np.array([(-0.06, 0.02, 0), (0.06, 0.02, 0), (0, -0.03, 0), (0, 0.01, 0.13)]) + h + V(s * 0.10, 0.02, 0.115), [[0, 1, 3], [1, 2, 3], [2, 0, 3]], 'cloth', 20, c * 0.85))
        t = np.linspace(0.15, np.pi - 0.15, 7)
        g.append(tube(h + np.column_stack([s * 0.075 + 0.035 * np.cos(t), np.full(7, -0.158), 0.010 - 0.022 * np.sin(t)]), 0.007, 4, 'cloth', 0.03, caps=None))
    g.append(blob(h + V(0.0, -0.172, -0.03), (0.018, 0.012, 0.012), 'cloth', hexa('#d77f7a'), 1))
    q = np.linspace(4.0, 6.6, 12)
    g.append(tube(np.column_stack([np.cos(q) * 0.44, np.sin(q) * 0.36, np.full(12, 0.075)]), np.interp(np.arange(12), [0, 8, 11], [0.075, 0.06, 0.035]), 9, 'cloth', c * 0.8, caps='cloth'))
    return join(g).on_vertices()


# ── 荷花 ──
def lotus(r=0.42, seed=0, tint='#f2a9bd', lit=0.0):
    """荷花；`lit`：花心點了蠟燭（水燈）"""
    rng = np.random.default_rng(seed)
    g = []
    c = hexa(tint)
    for ring, (n, tilt, l) in enumerate(((8, 0.25, 1.0), (8, 0.72, 0.92), (6, 1.12, 0.74))):
        for i in range(n):
            q = 2 * np.pi * (i + 0.5 * ring) / n + rng.normal(0, 0.05)
            t = np.linspace(0, 1, 6)
            out = r * l * (np.cos(tilt) * t + 0.10)
            up = r * l * (np.sin(tilt) * t + 0.22 * t**2)
            w = r * 0.30 * l * np.sin(np.pi * np.clip(t * 0.86 + 0.14, 0, 1)) ** 0.75
            d, s = V(np.cos(q), np.sin(q), 0), V(-np.sin(q), np.cos(q), 0)
            mid = d * out[:, None] + Z * up[:, None]
            p = np.stack([mid - s * w[:, None] + Z * (w * 0.35)[:, None], mid, mid + s * w[:, None] + Z * (w * 0.35)[:, None]], 1)
            part = surface(p, 'glow' if lit else 'cloth')
            if part.n[:, 2].mean() < 0:
                part.f, part.n = part.f[:, ::-1], -part.n
            k = np.repeat(t, 3)[:, None]
            part.tint = (V(1.5, 0.55, 0.45) * (1.15 - 0.75 * k) * lit) if lit else (hexa('#fff1ea') * (1 - k) + c * k)
            g.append(double(part, 0.8))
    g.append(lathe([(0, 0.02), (r * 0.16, 0.04), (r * 0.20, r * 0.34), (0, r * 0.36)], 10, 'glow' if lit else 'cloth', V(2.0, 1.2, 0.4) if lit else hexa('#e0b54a')))
    return join(g).on_vertices()
