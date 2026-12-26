"""大廚房的東西：早餐吧檯上的食物（蔬菜、吐司、蛋、培根、鬆餅、生日蛋糕）、器具（刀、平底鍋、烤吐司機、打蛋器）和整間廚房。

一公尺大概是真的 3 公分：球像一顆珍珠糖，菜刀有十公尺長，天花板在五十公尺高的地方。
"""
import numpy as np
import shapely
from shapely.affinity import rotate, scale as grow, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

import kit
import rig
from kit import Part, V, box, hexa, join, lathe, mesh, smooth, surface, tube, unit
from sculpt import ball, blend, block, both, carve, chain, cut, limb, weld
from toys_models import coat, flat_on, lay, six, slab, two_sides, upward

Z = V(0, 0, 1)
CREAM, MINT, PINK, BERRY, BUTTER, CRUST, CRUMB, CHOCO, STEEL, INK = '#f6ead2', '#9fd0bf', '#f0a3b0', '#c4202f', '#f8d863', '#96551f', '#ecc07a', '#4b2a1a', '#b9c0c6', '#2c2724'
CARROT, LEAF, RIND, WHITE, SYRUP, YOLK = '#ee7a1e', '#6f9e3f', '#3f7a35', '#f8f4ea', '#8d3f10', '#f9a51a'


def orb(c, r, color, layer='clay', level=2, k=1.0):
    p, f = kit.ico(level)
    return mesh(p * np.broadcast_to(np.asarray(r, float), (3,)) + V(*c), f, layer, 180, coat(color, layer, k))


def disc(r, z=0.0, color=WHITE, layer='gloss', sides=28, rows=3):
    """平放的圓片"""
    g = lathe([(r * i / rows, z) for i in range(rows + 1)], sides, layer, coat(color, layer), up=None)
    return upward(kit.fix(g))


def film(part, lift=0.0):
    """貼在別的面上的圖案"""
    part.film[:] = 1
    return part.move(0, 0, lift)


def bar(a, b, r, color, layer='gloss', sides=10, caps=True):
    return tube(np.array([a, b], float), r, sides, layer, coat(color, layer), caps=layer if caps else None)


# ── 蔬菜（當邊的：從原點往 +x） ──
def carrot(l=2.4, r=0.17, seed=0):
    t = np.r_[0, 0.015, 0.045, np.linspace(0.09, 0.93, 13), 0.97, 0.99, 1.0]
    q = r * (1 - 0.60 * t**1.4) * np.interp(t, [0, 0.015, 0.045, 0.94, 0.985, 1], [0.45, 0.86, 1, 1, 0.62, 0.12]) * (1 + 0.035 * np.sin(t * 57 + seed))
    x = np.column_stack([0.07 + t * (l - 0.07), 0 * t, 0 * t])
    g = tube(x, q, 12, 'clay', coat(CARROT, 'clay'), caps='clay')
    g.tint = g.tint * (0.92 + 0.16 * np.sin(g.p[:, :1] * 21 + 3 * np.sin(g.p[:, :1] * 5 + seed)) * 0.5)
    return join([g, *(tube(np.array([(0.10, 0, 0), (0.0, s * 0.02, 0.01), (-0.05 - 0.04 * i, s * 0.05, 0.02)]), 0.028, 6, 'leaf', coat(LEAF, 'leaf'), caps='leaf') for i, s in enumerate((-1, 0.2, 1.2)))])


def asparagus(l=2.8, r=0.115, seed=0):
    t = np.r_[0, np.linspace(0.02, 0.78, 8), 0.84, 0.89, 0.94, 0.98, 1.0]
    q = r * np.interp(t, [0, 0.02, 0.6, 0.80, 0.89, 0.95, 1.0], [0.9, 1.0, 0.86, 0.95, 1.12, 0.80, 0.10])
    g = tube(np.column_stack([t * l, 0 * t, 0 * t]), q, 10, 'clay', 1.0, caps='clay')
    k = smooth(0.55, 0.95, g.p[:, 0] / l)
    g.tint = blend(k, coat('#9fbf62', 'clay'), coat('#5a7c46', 'clay')) * (0.94 + 0.1 * kit.N0(g.p, 4.0, 2))[:, None]
    out = [g]
    rng = np.random.default_rng(seed)
    for i in range(11):
        x = l * (0.16 + 0.16 * i if i < 4 else 0.76 + 0.033 * (i - 4))
        a = i * 2.4 + rng.uniform(-0.3, 0.3)
        rr = r * (0.95 if i < 4 else 1.0 - 0.05 * (i - 4))
        s = orb((0, 0, 0), (0.17, 0.055, 0.024), '#7f8f5c' if i < 4 else '#6d6a5e', 'clay', 1)
        out.append(s.turn(0.16, 1).move(0, 0, rr).turn(a, 0).move(x, 0, 0))
    return join(out)


def scallion(l=3.0, r=0.10, seed=0):
    t = np.linspace(0, 1, 9)
    out = []
    g = tube(np.column_stack([t * l, 0.03 * np.sin(t * 4 + seed), 0 * t]), r * np.interp(t, [0, 0.05, 0.12, 0.3, 1], [0.7, 1.25, 1.15, 0.95, 0.8]), 10, 'gloss', 1.0, caps='gloss')
    k = g.p[:, 0] / l
    g.tint = blend(smooth(0.22, 0.62, k), coat('#f4f3e4', 'gloss'), coat('#74a94b', 'gloss'))
    out.append(g)
    rng = np.random.default_rng(seed)
    for i in range(7):
        a = rng.uniform(0, 6.3)
        d = V(-1, 0.8 * np.cos(a), 0.8 * np.sin(a)) * rng.uniform(0.10, 0.16)
        out.append(tube(np.array([(0.01, 0, 0), d]), 0.011, 4, 'gloss', coat('#e9e4c9', 'gloss'), caps=None))
    return join(out)


def chili(l=1.7, r=0.15, seed=0):
    t = np.r_[0, 0.03, 0.08, np.linspace(0.16, 0.9, 7), 0.97, 1.0]
    y = 0.10 * l * np.sin(t * 2.6 + 0.3) - 0.03 * l
    g = tube(np.column_stack([0.22 + t * (l - 0.22), y, 0 * t]), r * np.interp(t, [0, 0.03, 0.10, 0.4, 0.9, 1], [0.5, 0.86, 1.0, 0.86, 0.34, 0.05]), 12, 'gloss', coat('#c81f1c', 'gloss'), caps='gloss')
    y0 = float(y[0])
    return join([g, lathe([(0, 0), (0.06, 0.0), (r * 0.72, 0.12), (r * 0.66, 0.15), (0, 0.15)], 10, 'leaf', coat('#5d8a37', 'leaf')).turn(np.pi / 2, 1).move(0.12, y0, 0), tube(np.array([(0.14, y0, 0), (0.05, y0, 0.0), (-0.01, y0 + 0.03, 0.05)]), 0.032, 7, 'leaf', coat('#5d8a37', 'leaf'), caps='leaf')])


def coin(r=0.7, t=0.26, kind='cucumber', seed=0):
    """切片：小黃瓜、紅蘿蔔、櫛瓜。底在 z=0"""
    rim, flesh, core = dict(cucumber=('#3d7a33', '#d8ecae', '#c3df95'), carrot=('#e2701a', '#f39a45', '#f7b566'), radish=('#cf2a55', '#fbf3f0', '#f8e9e6'))[kind]
    g = [lathe([(0, 0), (r * 0.96, 0), (r, 0.03), (r, t - 0.03), (r * 0.965, t)], 26, 'gloss', coat(rim, 'gloss'))]
    top = lathe([(0, t), (r * 0.22, t), (r * 0.45, t), (r * 0.70, t), (r * 0.9, t), (r * 0.965, t)], 26, 'clay', 1.0, up=None)
    d = np.hypot(top.p[:, 0], top.p[:, 1]) / r
    top.tint = blend(smooth(0.66, 0.50, d), coat(flesh, 'clay'), coat(core, 'clay'))
    g.append(upward(kit.fix(top)))
    if kind == 'cucumber':
        s = np.zeros(len(g[0].p))
        s = 0.5 + 0.5 * np.sin(np.arctan2(g[0].p[:, 1], g[0].p[:, 0]) * 13)
        g[0].tint = blend(s * 0.55, coat(rim, 'gloss'), coat('#7fae52', 'gloss'))
        for i in range(12):
            a = i * np.pi / 6 + 0.12 * np.sin(i * 5 + seed)
            g.append(orb((0, 0, 0), (0.10 * r / 0.7, 0.032, 0.012), '#f6f7dc', 'gloss', 1).move(r * (0.40 + 0.05 * (i % 2)), 0, t).turn(a))
    elif kind == 'carrot':
        for i in range(10):
            g.append(film(lay(rotate(Polygon([(r * 0.40, -0.012), (r * 0.86, -0.03), (r * 0.86, 0.03), (r * 0.40, 0.012)]), i * 36 + seed * 7, origin=(0, 0)), t, '#f9b765', 0.004, 'clay')))
    return join(g)


def lemon_half(r=1.1, seed=0):
    """切面朝上的半顆檸檬，坐在 z=0"""
    a = np.linspace(-np.pi / 2, 0, 9)
    h = r * 0.82
    g = [lathe([(max(1e-3, r * np.cos(q)), h + h * np.sin(q)) for q in a], 28, 'clay', coat('#f3cf2c', 'clay')), lathe([(0, h), (r * 0.4, h), (r, h)], 28, 'clay', coat('#fdf6d9', 'clay'), up=None)]
    upward(kit.fix(g[1]))
    p, n = g[0].p, g[0].n
    g[0].p = p + n * (0.012 * kit.N0(p * 6, 1, 2))[:, None]
    for i in range(9):
        q = rotate(Polygon([(r * 0.12, -0.03 * r), (r * 0.60, -0.23 * r), (r * 0.78, -0.235 * r), (r * 0.86, -0.12 * r), (r * 0.86, 0.12 * r), (r * 0.78, 0.235 * r), (r * 0.60, 0.23 * r), (r * 0.12, 0.03 * r)]).buffer(-0.012), i * 40, origin=(0, 0))
        g.append(lay(q, h, '#f8dc4a', 0.012, 'gloss'))
    return join(g)


def tomato(r=0.6, seed=0, color='#d32a1c'):
    p, f = kit.ico(3)
    a = np.arctan2(p[:, 1], p[:, 0])
    s = 1 + 0.035 * np.cos(a * 5 + seed) * smooth(0.1, 0.9, np.abs(p[:, 2]))
    q = p * [1, 1, 0.84] * s[:, None]
    q[:, 2] -= 0.20 * np.exp(-(np.hypot(p[:, 0], p[:, 1]) / 0.30) ** 2) * (p[:, 2] > 0)
    g = [mesh(q * r + V(0, 0, r * 0.82), f, 'gloss', 180, coat(color, 'gloss'))]
    for i in range(6):
        t = np.linspace(0, 1, 5)
        w = 0.10 * r * np.sin(np.pi * np.clip(t * 0.9 + 0.12, 0, 1))
        path = np.column_stack([t * 0.62 * r, 0 * t, r * (1.50 + 0.10 * np.sin(t * 3) - 0.22 * t * t)])
        g.append(two_sides(surface(np.stack([path + V(0, 1, 0) * w[:, None], path + V(0, 0, 0.02 * r), path - V(0, 1, 0) * w[:, None]], 1), 'leaf', tint=coat('#4f7f33', 'leaf'))).turn(i * np.pi / 3 + seed))
    g.append(tube(np.array([(0, 0, 1.46 * r), (0.02 * r, 0, 1.62 * r), (0.08 * r, 0.03 * r, 1.76 * r)]), 0.05 * r, 7, 'leaf', coat('#5d7f3a', 'leaf'), caps='leaf'))
    return join(g)


def broccoli(s=1.0, seed=0):
    """一朵花椰菜，像一棵樹"""
    rng = np.random.default_rng(seed)
    g = [tube(np.array([(0, 0, 0), (0.02, 0, 0.5), (0, 0.02, 1.0)]) * s, np.array([0.34, 0.27, 0.36]) * s, 10, 'clay', coat('#b9cf86', 'clay'), caps='clay')]
    tops = [(0, 0, 1.62, 0.62)] + [(0.62 * np.cos(a), 0.62 * np.sin(a), 1.28 + rng.uniform(-0.08, 0.12), rng.uniform(0.42, 0.52)) for a in np.arange(6) * np.pi / 3 + rng.uniform(0, 1)]
    for x, y, z, r in tops:
        g.append(tube(np.array([(0, 0, 0.75), (x * 0.6, y * 0.6, z - r * 0.6)]) * s, np.array([0.18, 0.15]) * s, 7, 'clay', coat('#a9c676', 'clay'), caps=None))
        p, f = kit.ico(3)
        off = rng.uniform(0, 50)
        n = kit.N0(p * 3.4 + off, 1.0, 2)
        q = p * (1 + 0.20 * np.abs(n))[:, None] * [1, 1, 0.80]
        q[:, 2] = np.maximum(q[:, 2], -0.35)
        b = mesh((q * r + V(x, y, z)) * s, f, 'leaf', 180, 1.0)
        c = unit((b.p / s - V(x, y, z)) / [1, 1, 0.8])
        b.tint = blend(np.clip(np.abs(kit.N0(c * 3.4 + off, 1.0, 2)) * 2.6, 0, 1) * smooth(-0.4, 0.5, c[:, 2]), coat('#33602a', 'leaf'), coat('#5f9440', 'leaf'))
        g.append(b)
    return join(g)


def garlic(s=1.0, seed=0):
    t = np.linspace(0, 1, 13)
    a = np.linspace(0, 2 * np.pi, 33)
    r = np.interp(t, [0, 0.06, 0.25, 0.45, 0.62, 0.74, 0.86, 1.0], [0.25, 0.55, 0.80, 0.74, 0.46, 0.20, 0.12, 0.10])
    rib = 1 + 0.09 * (np.abs(np.cos(a * 4)) - 0.5)[None] * np.interp(t, [0, 0.2, 0.7, 0.9], [0.6, 1, 1, 0.3])[:, None]
    g = surface(np.stack([r[:, None] * rib * np.cos(a), r[:, None] * rib * np.sin(a), np.broadcast_to(1.55 * t[:, None], rib.shape)], -1) * s, 'clay')
    if (g.n[:, :2] * g.p[:, :2]).sum(1).mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    k = np.abs(np.sin(np.arctan2(g.p[:, 1], g.p[:, 0]) * 4)) ** 6
    g.tint = blend(k * 0.5, coat('#f7f1e8', 'clay'), coat('#c9a3b8', 'clay'))
    return g


def onion(r, high, thick, spans, seed=0, skin='#8d2b66'):
    """一圈紅洋蔥，有缺口。`spans`：每一段從幾度到幾度。底在 z=0"""
    out = []
    e = min(0.07, thick * 0.3)
    prof = np.array([(-0.5, 0.0), (-0.5, 0.35), (-0.5, 0.8), (-0.5, 1.0), (-0.3, 1.0), (0.0, 1.0), (0.3, 1.0), (0.5, 1.0), (0.5, 0.8), (0.5, 0.35), (0.5, 0.0)])
    x, z = prof[:, 0] * thick, prof[:, 1] * high
    z[3], z[7], x[4], x[6] = high - e, high - e, -thick / 2 + e, thick / 2 - e
    tone = np.array([hexa(c) for c in ('#e6cfe0', '#ead6e4', '#eeddea', '#c98fb6', '#f7ecf4', '#fbf5f9', '#f3e2ee', skin, skin, '#9a3a74', '#a94d83')]) / np.array([.656, .617, .575])
    for a0, a1 in spans:
        n = max(3, int(np.ceil(np.radians(a1 - a0) * r / 0.22)))
        a = np.radians(np.linspace(a0, a1, n + 1))
        rr = r + x[None] + 0.02 * np.sin(a * 3 + seed)[:, None]
        zz = z[None] * (1 + 0.02 * np.sin(a * 5 + seed * 2))[:, None]
        p = np.stack([rr * np.cos(a)[:, None], rr * np.sin(a)[:, None], zz], -1)
        g = surface(p, 'clay')
        mid = np.stack([r * np.cos(a), r * np.sin(a), 0 * a + high * 0.5], -1)
        if ((g.p - np.repeat(mid, 11, 0)) * g.n).sum(-1).mean() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        g.tint = np.tile(tone, (n + 1, 1)) * (0.95 + 0.08 * kit.N0(g.p, 3.0, 2))[:, None]
        out.append(g)
        for i, s in ((0, -1), (n, 1)):
            q = p[i]
            c = mesh(np.vstack([q, q.mean(0)[None]]), np.array([[j, (j + 1) % 11, 11] for j in range(11)]), 'clay', 30, coat('#f6eaf2', 'clay'))
            way = V(-np.sin(a[i]), np.cos(a[i]), 0) * s
            if (c.n * way).sum(-1).mean() < 0:
                c.f, c.n = c.f[:, ::-1], -c.n
            out.append(c)
    return join(out)


def onion_solid(solid, at, r, high, thick, spans, mat='rail'):
    """洋蔥圈的碰撞"""
    for a0, a1 in spans:
        n = max(2, int(np.ceil((a1 - a0) / 9.0)))
        a = np.radians(np.linspace(a0, a1, n + 1))
        ring = lambda q: np.column_stack([q * np.cos(a), q * np.sin(a)])
        i, o = ring(r - thick / 2), ring(r + thick / 2)
        rows = [np.column_stack([i, 0 * a]), np.column_stack([i, 0 * a + high]), np.column_stack([o, 0 * a + high]), np.column_stack([o, 0 * a])]
        k = n + 1
        p = np.concatenate(rows) + np.asarray(at, float)
        q = np.arange(n)
        f = np.concatenate([np.column_stack([q + k * s, q + k * (s + 1), q + 1 + k * (s + 1), q + 1 + k * s]) for s in range(3)])
        caps = np.array([[0, 3 * k, 2 * k, k], [k - 1, 2 * k - 1, 3 * k - 1, 4 * k - 1]])
        f = np.vstack([f, caps])
        # 每一面朝外
        c = np.array([0.0, 0.0, 0.0])
        g = p[f]
        nn = np.cross(g[:, 1] - g[:, 0], g[:, 2] - g[:, 0])
        mid = g.mean(1)
        am = np.arctan2(mid[:, 1] - at[1], mid[:, 0] - at[0])
        core = np.column_stack([at[0] + r * np.cos(am), at[1] + r * np.sin(am), np.full(len(f), at[2] + high / 2)])
        aim = mid - core
        am2 = np.radians((a0 + a1) / 2)
        aim[-2:] = mid[-2:] - np.array([at[0] + r * np.cos(am2), at[1] + r * np.sin(am2), at[2] + high / 2])
        flip = (nn * aim).sum(1) < 0
        f[flip] = f[flip][:, ::-1]
        solid.add(p + c, f, mat)


# ── 刀 ──
def blade(x, lo, hi, thick=0.13, edge=0.012, layer='gloss', color=STEEL):
    """刀身：在 x-z 平面上，`lo`／`hi` 是每個 x 的刀刃和刀背多高；刀刃薄、刀背厚"""
    x, lo, hi = (np.asarray(q, float) for q in (x, lo, hi))
    t = np.array([0.0, 0.10, 0.16, 0.6, 1.0])
    half = np.array([edge, thick * 0.32, thick * 0.36, thick * 0.45, thick * 0.5])
    z = lo[:, None] + (hi - lo)[:, None] * t
    g = []
    for s in (-1, 1):
        p = np.stack([np.repeat(x[:, None], 5, 1), np.broadcast_to(s * half, z.shape), z], -1)
        q = surface(p, layer, tint=coat(color, layer))
        if (q.n[:, 1] * s).mean() < 0:
            q.f, q.n = q.f[:, ::-1], -q.n
        k = np.tile(t, len(x))
        q.tint = q.tint * np.where(k < 0.12, 1.18, 0.94 + 0.10 * (k > 0.5))[:, None] * (1 + 0.05 * np.sin(q.p[:, 0] * 23 + 5 * kit.N0(q.p, 0.8, 2)))[:, None]
        g.append(q)
    n = len(x)
    ring = np.vstack([np.column_stack([x, np.full(n, thick / 2), hi]), np.column_stack([x, np.full(n, -thick / 2), hi])])
    q = np.arange(n - 1)
    back = mesh(ring, np.column_stack([q, q + n, q + n + 1, q + 1]), layer, 30, coat(color, layer, 0.95))
    if back.n[:, 2].mean() < 0:
        back.f, back.n = back.f[:, ::-1], -back.n
    g.append(back)
    for i, s in ((0, -1), (n - 1, 1)):
        if hi[i] - lo[i] > 0.05:
            c = np.vstack([np.column_stack([np.full(5, x[i]), half, z[i]]), np.column_stack([np.full(5, x[i]), -half, z[i]])[::-1]])
            e = mesh(np.vstack([c, c.mean(0)[None]]), np.array([[j, (j + 1) % 10, 10] for j in range(10)]), layer, 30, coat(color, layer, 0.9))
            if (e.n[:, 0] * s).mean() < 0:
                e.f, e.n = e.f[:, ::-1], -e.n
            g.append(e)
    return join(g)


def blade_hull(x, lo, hi, thick=0.13, edge=0.012):
    """刀身的碰撞點"""
    x, lo, hi = (np.asarray(q, float) for q in (x, lo, hi))
    return np.vstack([np.column_stack([x, 0 * x + s * h, z]) for s in (-1, 1) for h, z in ((edge, lo), (thick / 2, hi))])


CHEF = (np.r_[0.0, 1.0, 3.0, 5.0, 6.6, 7.8, 8.8, 9.6, 10.2, 10.6], np.r_[0.0, 0, 0, 0, 0.02, 0.09, 0.22, 0.42, 0.66, 0.92], np.r_[1.85, 1.86, 1.84, 1.78, 1.68, 1.55, 1.40, 1.24, 1.10, 0.96])


def chef_knife():
    """主廚刀：刀刃在 z=0，刀尖朝 +x，刀跟在原點；刀柄往 -x"""
    grip = tube(np.array([(-0.55, 0, 1.52), (-1.2, 0, 1.50), (-2.6, 0, 1.44), (-4.0, 0, 1.40), (-4.9, 0, 1.28), (-5.15, 0, 1.2)]), np.array([0.42, 0.40, 0.42, 0.40, 0.46, 0.30]), 14, 'gloss', coat(INK, 'gloss'), caps='gloss', squash=0.62)
    grip.p[:, 2] = 1.42 + (grip.p[:, 2] - 1.42) * 1.35
    g = [blade(*CHEF), box((-0.62, -0.22, 0.72), (0.02, 0.22, 1.86), 'gloss', coat('#b9bfc4', 'gloss'), 0.06), grip]
    for x in (-1.4, -2.7, -4.0):
        for s in (-1, 1):
            g.append(lathe([(0, 0), (0.13, 0), (0.12, 0.03), (0, 0.04)], 12, 'gloss', coat(STEEL, 'gloss')).turn(-s * np.pi / 2, 0).move(x, s * 0.385, 1.43))
    return join(g)


CLEAVER = (np.r_[0.0, 1.5, 3.0, 4.5, 5.8, 6.4], np.r_[0.05, 0, 0, 0, 0.03, 0.10], np.r_[3.1, 3.14, 3.18, 3.22, 3.24, 3.20])


def cleaver():
    """中式菜刀：刀刃在 z=0、從 x=0 到 6.4，木柄往 -x"""
    g = [blade(*CLEAVER, thick=0.15, color='#b9c0c4'), box((-0.75, -0.11, 2.35), (0.03, 0.11, 2.85), 'gloss', coat('#a9b0b5', 'gloss'), 0.04),
         tube(np.array([(-0.7, 0, 2.6), (-0.95, 0, 2.6), (-2.2, 0, 2.6), (-3.6, 0, 2.6), (-3.8, 0, 2.6)]), np.array([0.26, 0.33, 0.37, 0.33, 0.24]), 14, 'wood', coat('#a5693a', 'wood'), caps='wood'), tube(np.array([(-0.72, 0, 2.6), (-1.0, 0, 2.6)]), 0.345, 14, 'gloss', coat('#d5b56a', 'gloss'), caps=None)]
    g.append(film(lay(rect(-0.62, -0.62, 0.62, 0.62).difference(rect(-0.52, -0.52, 0.52, 0.52)), 0, '#7d878d', 0.0, 'gloss').turn(np.pi / 2, 0).move(4.9, -0.082, 1.95)))
    g.append(rig.letters('廚', 0.78, 0.012, 0.012, coat('#7d878d', 'gloss')).move(4.9, -0.082, 1.95))
    return join(g)


def butter_knife(l=5.6, handle=3.4, color=CREAM):
    """抹刀：平放在 z=0 上面，刀柄的尾端在原點，刀尖朝 +x；刀身直立（像雨刷一樣掃）"""
    t = np.linspace(0, 1, 12)
    x = handle + t * (l - handle + 1.6)
    hi = np.interp(t, [0, 0.12, 0.35, 0.7, 0.9, 0.97, 1], [0.34, 0.42, 0.72, 0.78, 0.66, 0.50, 0.36])
    lo = np.interp(t, [0, 0.12, 0.8, 0.93, 1], [0.12, 0.03, 0.03, 0.07, 0.22])
    grip = tube(np.array([(-0.35, 0, 0.23), (-0.2, 0, 0.23), (0.8, 0, 0.24), (2.2, 0, 0.23), (handle, 0, 0.23), (handle + 0.12, 0, 0.23)]), np.array([0.14, 0.24, 0.27, 0.22, 0.19, 0.12]), 12, 'gloss', coat(color, 'gloss'), caps='gloss')
    return join([blade(x, lo, hi, 0.11, 0.03), grip, tube(np.array([(handle - 0.12, 0, 0.23), (handle + 0.1, 0, 0.23)]), 0.205, 12, 'gloss', coat('#d9b45c', 'gloss'), caps='gloss')])


def turner(long=8.5, tilt=0.42):
    """鍋鏟：鏟面平放在 z=0（中心在原點，往 -y 開口），柄往 +y 斜斜上去"""
    r = Polygon([(-1.25, -1.5), (1.25, -1.5), (1.42, 1.0), (0.8, 1.55), (-0.8, 1.55), (-1.42, 1.0)]).buffer(0.16)
    holes = shapely.unary_union([rect(x - 0.12, -0.85, x + 0.12, 0.75).buffer(0.09) for x in (-0.78, 0, 0.78)])
    p = kit.plate(r.difference(holes), -0.05, 0.05, 'gloss', coat('#30343a', 'gloss')).turn(-np.pi / 2, 0)
    d = V(0, np.cos(tilt), np.sin(tilt))
    a = V(0, 1.45, 0.02)
    return join([p, tube(np.array([V(0, 1.1, 0.04), a, a + d * 0.5, a + d * 2.8]), np.array([0.16, 0.14, 0.13, 0.13]), 10, 'gloss', coat(STEEL, 'gloss'), caps='gloss'),
                 tube(np.array([a + d * 2.6, a + d * 2.9, a + d * (long * 0.55), a + d * (long - 0.3), a + d * long]), np.array([0.20, 0.25, 0.30, 0.27, 0.16]), 14, 'wood', coat('#8a4f2a', 'wood'), caps='wood')])


def beater(R=1.35, high=2.6, shaft=5.2):
    """打蛋器的頭：四片鐵圈，軸在原點，直直站著"""
    g = []
    t = np.linspace(0, 1, 6)
    for k in range(4):
        c = [(0.06, 0.09), (R - 0.35, 0.09)] + [(R - 0.35 + 0.35 * np.sin(q), 0.44 - 0.35 * np.cos(q)) for q in t[1:] * np.pi / 2] + [(R, 1.4)] + [(R - 0.9 + 0.9 * np.cos(q), high - 0.9 + 0.9 * np.sin(q)) for q in t * np.pi / 2] + [(0.06, high + 0.12)]
        p = np.array([(x, 0, z) for x, z in c])
        g.append(tube(p, 0.055, 7, 'gloss', coat(STEEL, 'gloss'), caps=None, up=(0, 1, 0)).turn(k * np.pi / 2))
    g += [bar((0, 0, 0.02), (0, 0, shaft), 0.085, STEEL), lathe([(0, high), (0.20, high), (0.22, high + 0.12), (0.12, high + 0.3), (0, high + 0.32)], 14, 'gloss', coat(STEEL, 'gloss'))]
    return join(g)


def mixer(color=PINK):
    """手持攪拌機：架在上面，軸從底下 (0,0,0) 伸出來"""
    f = lambda p: weld(weld(block(p, (0, 0.9, 0.95), (1.15, 2.5, 0.85), 0.75), ball(p, (0, -1.3, 0.8), (1.05, 1.1, 0.8)), 0.4), 1e9, 0.1)
    body = kit.thin(carve(f, (-1.7, -3.0, -0.3), (1.7, 4.0, 2.3), 0.13, 'gloss', coat(color, 'gloss')), 0.4)
    h = tube(np.array([(0, 3.0, 1.5), (0, 2.9, 2.6), (0, 2.2, 3.05), (0, 0.2, 3.1), (0, -0.7, 2.7), (0, -0.95, 1.6)]), 0.34, 14, 'gloss', coat(CREAM, 'gloss'), caps=None, up=(1, 0, 0))
    g = [body, h, lathe([(0, -0.35), (0.42, -0.35), (0.5, -0.2), (0.5, 0.35)], 18, 'gloss', coat(STEEL, 'gloss')), lathe([(0, 0), (0.3, 0), (0.28, 0.16), (0, 0.2)], 16, 'gloss', coat(CREAM, 'gloss')).move(0, -0.2, 3.38)]
    for s in (-1, 1):
        g.append(rig.letters('打', 0.7, 0.03, 0.02, coat(CREAM, 'gloss')).turn(s * np.pi / 2).move(s * 1.16, 1.0, 0.95))
    return join(g)


def pin(l=8.0, r=0.72):
    """桿麵棍：躺著，軸是 x，中心在原點"""
    g = lathe([(0, 0), (r * 0.9, 0), (r, 0.08), (r, l * 0.5), (r, l - 0.08), (r * 0.9, l), (0, l)], 24, 'wood', coat('#d9a566', 'wood')).move(0, 0, -l / 2)
    out = [g]
    for s in (-1, 1):
        h = lathe([(0, 0), (0.16, 0), (0.16, 0.16), (0.30, 0.34), (0.34, 1.0), (0.26, 1.7), (0.30, 1.9), (0.20, 2.12), (0, 2.16)], 16, 'wood', coat('#b5743c', 'wood'))
        out.append((h if s > 0 else h.turn(np.pi, 0)).move(0, 0, s * l / 2))
    return join(out).turn(np.pi / 2, 1)


# ── 吐司 ──
def loaf(w=10.0, h=10.0):
    """一片吐司的輪廓：中心在原點，圓圓的吐司頭朝 +y"""
    q = shapely.unary_union([rect(-0.445 * w, -0.5 * h, 0.445 * w, 0.24 * h), *(grow(Point(s * 0.235 * w, 0.27 * h).buffer(1, 24), 0.265 * w, 0.23 * h) for s in (-1, 1)), rect(-0.24 * w, 0.1 * h, 0.24 * w, 0.475 * h)])
    q = q.buffer(0.05 * w, 10).buffer(-0.10 * w, 10).buffer(0.05 * w, 10)
    return q.simplify(0.004 * w)


def toasted(p, d, w=10.0, burn=0.0):
    """吐司表面的顏色：中間淡、靠邊深，一塊一塊烤得不一樣。`d`：離邊多遠"""
    n = kit.N0(p * (7.0 / w), 0.55, 3)
    k = np.clip(smooth(0.17 * w, 0.01 * w, d) * 0.85 + 0.55 * n + 0.10 + burn, 0, 1)
    a = blend(smooth(0.0, 0.55, k), coat('#f3d69b', 'plaster'), coat('#d79a4c', 'plaster'))
    return blend(smooth(0.5, 1.0, k), a, coat('#8f4f1e', 'plaster')) * (0.93 + 0.14 * kit.N0(p * (7.0 / w), 3.2, 2))[:, None]


def crust(shape, z0, z1, fat=0.16, grid=0.35, seed=0, over=0.0):
    """吐司邊：繞著輪廓一圈，中間鼓起來"""
    l = shapely.geometry.polygon.orient(shape).exterior
    n = max(24, int(l.length / grid))
    c = np.array([l.interpolate(i / n, True).coords[0] for i in range(n)] + [l.coords[0]])
    d = unit(np.roll(c[:-1], -1, 0) - np.roll(c[:-1], 1, 0))
    o = np.column_stack([d[:, 1], -d[:, 0]])
    o = np.vstack([o, o[:1]])
    t = np.linspace(0, 1, 8)
    b = fat * np.sin(np.pi * t) ** 0.7 + over * 0
    g = np.stack([np.repeat(c[:, None, 0], 8, 1) + o[:, None, 0] * b, np.repeat(c[:, None, 1], 8, 1) + o[:, None, 1] * b, np.broadcast_to(z0 + (z1 - z0) * t, (n + 1, 8))], -1)
    s = surface(g, 'plaster')
    s.p[:, 2] += 0.02 * kit.N0(s.p + seed, 0.8, 2)
    mid = np.array(shape.centroid.coords[0])
    if ((s.p[:, :2] - mid) * s.n[:, :2]).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    k = (s.p[:, 2] - z0) / (z1 - z0)
    s.tint = blend(np.clip(0.25 + 0.9 * np.abs(k - 0.5) + 0.8 * kit.N0(s.p + seed, 0.9, 3), 0, 1), coat('#8a4a1c', 'plaster'), coat('#c98a45', 'plaster'))
    return s


def slice_(w=3.6, h=3.8, t=0.85, seed=0, burn=0.1):
    """站著的吐司：底在 z=0，正面朝 -y"""
    q = loaf(w, h)
    g = [crust(q, -t / 2, t / 2, 0.06, 0.3, seed)]
    for s in (-1, 1):
        p, f, d = rig.sheet(q, 0.0, 0.42)
        p = p + V(0, 0, s * t / 2)
        part = upward(Part(p, f, None, p[:, :2] / kit.REPEAT['plaster'], 'plaster', toasted(p + seed * 5, d, w, burn)))
        if s < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        g.append(part)
    return join(g).turn(np.pi / 2, 0).move(0, 0, h / 2)


TOASTER = dict(w=9.8, d=5.6, h=6.1, x=2.3, mouth=0.86, tall=1.42)


def toaster(color=MINT):
    """復古的烤吐司機：正面朝 -y，底在 z=0。正面底下兩個洞、上面兩條縫"""
    T = TOASTER
    a, b = T['w'] / 2, T['d'] / 2

    def f(p):
        q = p * [1, 1 + 0.045 * 0, 1]
        s = block(q, (0, 0, 0.35 + (T['h'] - 0.35) / 2), (a, b, (T['h'] - 0.35) / 2), 1.25)
        for x in (-T['x'], T['x']):
            s = cut(s, block(p, (x, 0.35, 5.0), (1.98, 0.62, 4.0), 0.08), 0.10)
            arch = weld(block(p, (x, -2.0, 0.2), (T['mouth'], 2.4, T['tall'] - 0.2 - 0.0), 0.0), limb(p, (x, -4.4, T['tall'] - T['mouth'] * 0.55), (x, 0.4, T['tall'] - T['mouth'] * 0.55), T['mouth'] * 0.98), 0.02)
            s = cut(s, arch, 0.05)
        return s
    body = carve(f, (-a - 0.2, -b - 0.2, 0.1), (a + 0.2, b + 0.2, T['h'] + 0.2), 0.16, 'gloss')
    inside = lambda p: (np.abs(np.abs(p[:, 0]) - T['x']) < 2.02) & (np.abs(p[:, 1] - 0.35) < 0.66) & (p[:, 2] < T['h'] - 0.12) | ((np.abs(np.abs(p[:, 0]) - T['x']) < T['mouth'] + 0.03) & (p[:, 1] > -b + 0.10) & (p[:, 1] < 0.5) & (p[:, 2] < T['tall'] + 0.62))
    body = kit.thin(body, 0.26)
    k = inside(body.p)
    body.tint = np.where(k[:, None], coat('#3a2a22', 'gloss'), coat(color, 'gloss'))
    chrome = coat('#d5dade', 'gloss')
    # 底座：兩個洞的地方讓開，球才看得到
    x, k = T['x'], T['mouth'] + 0.06
    g = [body, *(box((p, q, 0.0), (r, b - 0.3, 0.42), 'gloss', coat(INK, 'gloss'), 0.1) for p, r, q in ((-a + 0.5, -x - k, -b + 0.3), (-x + k, x - k, -b + 0.3), (x + k, a - 0.5, -b + 0.3), (-x - k, -x + k, 1.0), (x - k, x + k, 1.0)))]
    # 底下一圈鉻條
    r = rect(-a + 0.02, -b + 0.02, a - 0.02, b - 0.02).buffer(0).buffer(-1.2).buffer(1.23, 10)
    c = np.array(r.exterior.coords)
    keep = []
    for i in range(len(c) - 1):
        q = c[i] + (c[i + 1] - c[i]) * np.linspace(0, 1, max(2, int(np.linalg.norm(c[i + 1] - c[i]) / 0.25)))[:, None]
        keep.append(q[:-1])
    c = np.vstack([*keep, c[:1]])
    gap = [(np.abs(c[:, 0] - x) < T['mouth'] + 0.05) & (c[:, 1] < 0) for x in (-T['x'], T['x'])]
    ok = ~(gap[0] | gap[1])
    start = int(np.flatnonzero(~ok)[0])
    c, ok = np.roll(c[:-1], -start, 0), np.roll(ok[:-1], -start)
    run = []
    for q, o in zip(c, ok):
        if o:
            run.append(q)
        elif len(run) > 1:
            g.append(tube(np.column_stack([run, np.full(len(run), 0.62)]), 0.11, 8, 'gloss', chrome, caps='gloss'))
            run = []
    if len(run) > 1:
        g.append(tube(np.column_stack([run, np.full(len(run), 0.62)]), 0.11, 8, 'gloss', chrome, caps='gloss'))
    t = np.linspace(np.pi, 0, 13)
    for x in (-T['x'], T['x']):
        m0, zc = T['mouth'] + 0.05, T['tall'] - T['mouth'] * 0.55
        path = np.vstack([[(-m0, 0, 0.05)], np.column_stack([m0 * np.cos(t), 0 * t, zc + m0 * np.sin(t)]), [(m0, 0, 0.05)]])
        g.append(tube(path + V(x, -b - 0.02, 0), 0.13, 9, 'gloss', chrome, caps='gloss', up=(0, 1, 0)))
        s = np.array(rect(-2.0, -0.64, 2.0, 0.64).buffer(0.10).exterior.coords)
        g.append(tube(np.column_stack([s[:, 0] + x, s[:, 1] + 0.35, np.full(len(s), T['h'] - 0.02)]), 0.10, 7, 'gloss', chrome, caps=None))
        # 燒紅的電熱絲
        for y in (-0.14, 0.84):
            for z in np.arange(1.7, 5.0, 0.62):
                g.append(tube(np.array([(x - 1.75, y, z), (x + 1.75, y, z)]), 0.045, 6, 'glow', V(1.6, 0.42, 0.08), caps=None))
    # 刻度盤、拉桿、字
    g += [lathe([(0, 0), (0.92, 0), (0.92, 0.08), (0.84, 0.12), (0, 0.12)], 30, 'gloss', chrome).turn(np.pi / 2, 0).move(0, -b, 2.2), lathe([(0, 0.1), (0.52, 0.1), (0.48, 0.46), (0.40, 0.50), (0, 0.50)], 24, 'gloss', coat(CREAM, 'gloss')).turn(np.pi / 2, 0).move(0, -b, 2.2),
          slab((-0.045, -0.53, 0.08), (0.045, -0.49, 0.44), '#c4402c', 'gloss', 0.01).turn(0.5, 1).move(0, -b, 2.2)]
    for i in range(6):
        q = np.radians(-130 + 52 * i)
        g.append(orb((0.70 * np.sin(q), -b - 0.13, 2.2 + 0.70 * np.cos(q)), 0.045 + 0.008 * i, INK, 'gloss', 1))
    g += [rig.letters('早安', 1.25, 0.07, 0.006, chrome).move(0, -b - 0.03, 4.4), slab((a - 0.05, -0.22, 1.6), (a + 0.04, 0.22, 4.9), INK, 'gloss', 0.02), slab((a, -0.75, 3.9), (a + 0.75, 0.75, 4.25), INK, 'gloss', 0.12)]
    return join(g)


def butter(w=2.2, d=2.2, h=0.62, seed=0):
    """一塊快要融化的奶油：底在 z=0"""
    f = lambda p: weld(block(p, (0, 0, h / 2), (w / 2, d / 2, h / 2), 0.16), block(p, (0, 0, -0.03), (w / 2 + 0.10, d / 2 + 0.10, 0.06), 0.05), 0.16)
    g = carve(f, (-w / 2 - 0.5, -d / 2 - 0.5, -0.15), (w / 2 + 0.5, d / 2 + 0.5, h + 0.2), 0.085, 'gloss', coat(BUTTER, 'gloss'))
    return kit.thin(g.only(g.p[g.f].mean(1)[:, 2] > -0.06), 0.35)


def blot(r, seed=0, wild=0.22, n=9, squash=1.0):
    """一灘東西的輪廓（果醬、融化的奶油、油）"""
    a = np.linspace(0, 2 * np.pi, 72, endpoint=False)
    q = r * (1 + wild * (0.6 * np.sin(2 * a + seed) + 0.5 * np.sin(3 * a + seed * 2.3) + 0.35 * np.sin(5 * a + seed * 4.1)))
    return Polygon(np.column_stack([q * np.cos(a), q * np.sin(a) * squash])).buffer(-0.04 * r).buffer(0.04 * r)


def puddle(shape, z, color, high=0.03, grid=0.3, edge=0.18, layer='gloss'):
    """鼓起來一點的一灘：`z` 是底下的高度，或 (x, y) 的函數"""
    p, f, d = rig.sheet(shape, 0.0, grid, (0.06, 0.18))
    base = z(p[:, 0], p[:, 1]) if callable(z) else z
    p[:, 2] = base + 0.006 + high * np.sqrt(np.clip(d / edge, 0, 1) * (2 - np.clip(d / edge, 0, 1)))
    g = upward(mesh(p, f, layer, 180, coat(color, layer)))
    g.film[:] = 1
    return g


def berry(s=1.0, seed=0, leaves=True, cut_=False):
    """草莓：尖端朝下在原點，高 1.25"""
    t = np.r_[0, 0.04, 0.12, 0.25, 0.42, 0.60, 0.76, 0.88, 0.96, 1.0]
    r = np.interp(t, [0, 0.04, 0.12, 0.25, 0.42, 0.60, 0.76, 0.88, 0.96, 1.0], [0.0, 0.10, 0.22, 0.34, 0.45, 0.52, 0.53, 0.46, 0.30, 0.0])
    g = [lathe(np.column_stack([r, 1.18 * t]), 16, 'gloss', coat('#d2202a', 'gloss'), 80)]
    k = g[0].p[:, 2] / 1.18
    g[0].tint = blend(smooth(0.80, 1.0, k), g[0].tint, coat('#f08a6a', 'gloss'))
    for i in range(7):
        z = 0.16 + 0.105 * i
        rr = np.interp(z, t, r)
        n = max(3, int(rr * 13))
        for j in range(n):
            a = 2 * np.pi * (j + 0.5 * (i % 2)) / n + seed
            q = orb((0, 0, 0), (0.016, 0.026, 0.042), '#f2cf6b', 'gloss', 0)
            g.append(q.move(rr + 0.002, 0, z * 1.18).turn(a))
    if leaves:
        for i in range(7):
            x = np.linspace(0, 1, 4)
            w = 0.12 * np.sin(np.pi * np.clip(x * 0.85 + 0.15, 0, 1))
            c = np.column_stack([0.04 + 0.46 * x, 0 * x, 1.17 + 0.09 * np.sin(x * 2.6) - 0.10 * x**2])
            g.append(two_sides(surface(np.stack([c + V(0, 1, 0) * w[:, None], c + V(0, 0, 0.012), c - V(0, 1, 0) * w[:, None]], 1), 'leaf', tint=coat('#4f8a35', 'leaf'))).turn(i * 2 * np.pi / 7 + seed))
        g.append(tube(np.array([(0, 0, 1.16), (0.03, 0, 1.30), (0.10, 0.02, 1.40)]), 0.035, 6, 'leaf', coat('#6f9e4a', 'leaf'), caps='leaf'))
    return join(g).scale(s)


# ── 蛋 ──
def egg(high=1.95, color=WHITE, seed=0, sides=18, speck=0.0):
    """站著的蛋：底在 z=0，尖的朝上"""
    q = np.linspace(-np.pi / 2, np.pi / 2, 13)
    z = 0.5 + 0.5 * np.sin(q)
    r = 0.385 * np.cos(q) * (1 - 0.17 * np.sin(q)) * 1.02
    g = lathe(np.column_stack([np.maximum(r, 0) * high, z * high]), sides, 'clay', coat(color, 'clay'), 180)
    if speck:
        n = kit.N0(g.p * 5 + seed * 7, 1, 2)
        g.tint = blend(smooth(0.16, 0.34, n) * speck, g.tint, coat('#8a5a3c', 'clay'))
    return g


def chick(s=1.0):
    """破殼的小雞，臉朝 -y"""
    a = np.linspace(0, 2 * np.pi, 31)
    q = np.linspace(-np.pi / 2, 0.10, 7)
    rows = []
    for i, w in enumerate(q):
        jag = 0.16 * (np.abs(((np.arange(31) * 7 / 30 * 1.0) % 1) - 0.5) * 2 - 0.5) if i == 6 else 0 * a
        r = 0.80 * np.cos(w) * (1 - 0.1 * np.sin(w))
        rows.append(np.column_stack([r * np.cos(a), r * np.sin(a), 0.98 + 0.98 * np.sin(w) + jag]))
    sh = surface(np.array(rows), 'clay', tint=coat('#f3e6d3', 'clay'))
    if (sh.n[:, :2] * sh.p[:, :2]).sum(1).mean() < 0:
        sh.f, sh.n = sh.f[:, ::-1], -sh.n
    Y = '#ffd23f'
    g = [two_sides(sh, 0.95, 0.05), orb((0, 0, 1.0), (0.66, 0.64, 0.62), Y, 'cloth', 3), orb((0, -0.04, 1.62), (0.52, 0.50, 0.48), Y, 'cloth', 3),
         lathe([(0.13, 0), (0.10, 0.08), (0, 0.26)], 8, 'gloss', coat('#f08a24', 'gloss')).turn(np.pi / 2, 0).move(0, -0.50, 1.60)]
    for x in (-1, 1):
        g += [orb((x * 0.20, -0.46, 1.74), 0.065, '#1d1714', 'gloss', 2), orb((x * 0.18, -0.515, 1.765), 0.02, '#ffffff', 'gloss', 1), orb((x * 0.32, -0.40, 1.58), (0.08, 0.04, 0.05), '#f7a08a', 'clay', 1), orb((x * 0.62, 0.02, 1.12), (0.14, 0.34, 0.22), '#f7c132', 'cloth', 2)]
    for i, x in enumerate((-0.07, 0.02, 0.10)):
        g.append(tube(np.array([(x, 0, 2.06), (x * 1.6, -0.02, 2.18), (x * 2.8, -0.06, 2.24)]), 0.02, 5, 'cloth', coat(Y, 'cloth'), caps='cloth'))
    # 頭上還頂著一小片蛋殼
    t = np.linspace(np.pi / 2, 0.55, 4)
    cap = surface(np.array([np.column_stack([0.56 * np.cos(w) * np.cos(a), 0.56 * np.cos(w) * np.sin(a), 1.58 + 0.60 * np.sin(w) + 0.07 * (np.arange(31) % 2) * (i == 3)]) for i, w in enumerate(t)]), 'clay', tint=coat('#f3e6d3', 'clay'))
    if cap.n[:, 2].mean() < 0:
        cap.f, cap.n = cap.f[:, ::-1], -cap.n
    g.append(two_sides(cap, 0.95, 0.05))
    return join(g).scale(s)


# ── 平底鍋 ──
PAN = [(0, 0.0), (1.2, 0.0), (2.4, 0.0), (3.6, 0.0), (4.45, 0.0), (4.85, 0.06), (5.12, 0.24), (5.30, 0.52), (5.44, 0.84), (5.52, 1.02)]


def pan_shell(notch=None):
    """平底鍋：裡面的鍋底是 z=0。只有樣子。`notch`：某個方向的鍋邊要壓低幾成（鍋柄接進來的地方）"""
    r = np.array(PAN)
    inner = lathe(r, 168, 'gloss', coat('#33373c', 'gloss'), 70, up=None)
    if (inner.n[:, 2]).mean() < 0:
        inner.f, inner.n = inner.f[:, ::-1], -inner.n
    outer = lathe([(0, -0.22), (4.6, -0.22), (4.98, -0.14), (5.28, 0.12), (5.48, 0.48), (5.62, 0.86), (5.70, 1.03), (5.62, 1.09), (5.52, 1.02)], 168, 'gloss', coat('#25282c', 'gloss'), 60)
    if notch is not None:
        for g in (inner, outer):
            g.p[:, 2] = np.minimum(g.p[:, 2], pan_rim(notch(np.arctan2(g.p[:, 1], g.p[:, 0]))) - 0.008)
    return [inner, outer]


def pan_rim(k):
    """鍋邊最高到哪：平常 1.09，缺口最低的地方 0.82"""
    return 1.10 - 0.28 * k


def flame_ring(r=3.2, n=22):
    """瓦斯爐的火：一圈藍色的小火舌"""
    g = []
    for i in range(n):
        a = i * 2 * np.pi / n
        h = 0.50 + 0.07 * np.sin(i * 2.7)
        q = lathe([(0.0, 0), (0.11, 0.04), (0.14, 0.15), (0.08, 0.34), (0.0, h)], 7, 'glow', 1.0)
        q.tint = blend(smooth(0.05, 0.45, q.p[:, 2]), V(0.10, 0.36, 1.6), V(0.55, 0.85, 1.5))
        g.append(q.turn(0.35, 1).move(r, 0, 0).turn(a))
    return join(g)


def stove(high=1.55, half=(6.3, 5.6)):
    """卡式爐：上面放鍋子。底在 z=0，旋鈕在 -y 那一面"""
    a, b = half
    g = [box((-a, -b, 0.12), (a, b, high - 0.25), 'gloss', coat('#e4e0d4', 'gloss'), 0.30), box((-a + 0.35, -b + 0.35, high - 0.35), (a - 0.35, b - 0.35, high - 0.12), 'gloss', coat('#b9bec2', 'gloss'), 0.12), box((-a + 0.6, -b + 0.6, 0), (a - 0.6, b - 0.6, 0.2), 'gloss', coat(INK, 'gloss'), 0.08),
         lathe([(0, high - 0.2), (2.6, high - 0.2), (2.75, high - 0.08), (2.6, high + 0.06), (1.9, high + 0.10), (0, high + 0.02)], 30, 'gloss', coat('#3a3d42', 'gloss'))]
    for i in range(4):
        q = i * np.pi / 2 + np.pi / 4
        d = V(np.cos(q), np.sin(q), 0)
        g.append(tube(np.array([d * 6.6 + V(0, 0, high - 0.15), d * 6.3 + V(0, 0, high + 0.30), d * 5.6 + V(0, 0, high + 0.36), d * 2.9 + V(0, 0, high + 0.36), d * 2.6 + V(0, 0, high + 0.12)]), 0.13, 8, 'gloss', coat('#2c2e31', 'gloss'), caps='gloss'))
    for x in (-4.3,):
        g += [lathe([(0, 0), (0.75, 0), (0.70, 0.5), (0.6, 0.56), (0, 0.56)], 24, 'gloss', coat('#c23b2a', 'gloss')).turn(np.pi / 2, 0).move(x, -b, high * 0.48), slab((-0.08, -0.70, -0.55), (0.08, -0.5, 0.55), CREAM, 'gloss', 0.03).move(x, -b, high * 0.48)]
    g.append(rig.letters('卡式爐', 0.72, 0.02, 0.006, coat('#c23b2a', 'gloss')).move(1.6, -b - 0.01, high * 0.46))
    return join(g)


def fried(shape, z, yolk=(0.0, 0.0), r=0.85, high=0.10, seed=0):
    """荷包蛋：蛋白照輪廓鼓起來、邊邊焦焦的；蛋黃是半顆球"""
    p, f, d = rig.sheet(shape, 0.0, 0.26, (0.05, 0.16))
    k = np.clip(d / 0.45, 0, 1)
    p[:, 2] = z + 0.006 + high * np.sqrt(k * (2 - k)) * (1 + 0.5 * kit.N0(p + seed, 0.9, 2))
    w = upward(mesh(p, f, 'gloss', 180, 1.0))
    e = shapely.distance(shapely.points(w.p[:, :2]), shape.exterior) + 0.07 * kit.N0(w.p, 2.6, 2)
    w.tint = blend(smooth(0.16, 0.0, e), coat('#fdfbf3', 'gloss'), coat('#b8772f', 'gloss'))
    q = np.linspace(0, np.pi / 2, 9)
    y = lathe(np.column_stack([r * np.cos(q), 0.62 * r * np.sin(q) + high * 0.6]), 26, 'gloss', coat(YOLK, 'gloss'), 180).move(yolk[0], yolk[1], z)
    return join([w, y])


def bacon(path, width=1.9, thick=0.09, seed=0):
    """一條波浪形的培根。回傳（零件, 上面那一片的點）"""
    path = np.asarray(path, float)
    n = len(path)
    _, r, u = kit.frames(path)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    c = np.linspace(-1, 1, 15)
    wig = 0.05 * np.sin(s * 2.1 + seed) + 0.04 * np.sin(s * 5.3 + seed * 2)
    x = c[None] * (width / 2) + (np.abs(c) ** 3)[None] * wig[:, None]
    top = path[:, None] + r[:, None] * x[..., None]
    g = surface(top, 'gloss')
    if g.n[:, 2].mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    C, S = np.tile(c, n), np.repeat(s, 15)
    k = np.sin(C * 6.2 + 0.9 * np.sin(S * 0.55 + seed) + 0.5 * np.sin(S * 1.7)) + 0.35 * kit.N0(np.column_stack([C * 2, S * 0.7, 0 * S]), 1.2, 2)
    a = blend(smooth(-0.25, 0.35, k), coat('#f0c9a4', 'gloss'), coat('#a8321f', 'gloss'))
    g.tint = blend(smooth(0.86, 1.0, np.abs(C)) * 0.6, a, coat('#7a2a17', 'gloss'))
    under = g.copy()
    under.p = under.p - np.repeat(u, 15, 0) * thick
    under.f, under.n, under.tint = under.f[:, ::-1], -under.n, under.tint * 0.7
    ring = np.concatenate([top[:, 0], top[::-1, -1], top[:1, 0]])
    ups = np.concatenate([u, u[::-1], u[:1]])
    side = surface(np.stack([ring, ring - ups * thick], 1), 'gloss', tint=coat('#8a2f1a', 'gloss'))
    mid = np.concatenate([path, path[::-1], path[:1]])
    if ((side.p - np.repeat(mid, 2, 0)) * side.n).sum(1).mean() < 0:
        side.f, side.n = side.f[:, ::-1], -side.n
    return g, join([under, side]), top


def pancake(r=3.2, t=0.62, seed=0, top=True):
    """一片厚鬆餅：底在 z=0"""
    q = np.linspace(-np.pi / 2, np.pi / 2, 7)
    prof = [(0, 0), (r * 0.5, 0), *[(r - t / 2 + t / 2 * np.cos(w), t / 2 + t / 2 * np.sin(w)) for w in q]] + ([(r * 0.80, t), (r * 0.62, t), (r * 0.4, t), (r * 0.2, t), (0, t)] if top else [])
    g = lathe(prof, 40, 'plaster', 1.0, 70)
    wob = 1 + 0.025 * np.sin(np.arctan2(g.p[:, 1], g.p[:, 0]) * 3 + seed) + 0.015 * np.sin(np.arctan2(g.p[:, 1], g.p[:, 0]) * 7 + seed * 2)
    g.p[:, :2] *= wob[:, None]
    g.tint = browned(g.p, r, t)
    return g


def browned(p, r, t):
    """鬆餅的顏色：上下兩面煎得金黃，側面是淡的"""
    d = np.hypot(p[:, 0], p[:, 1]) / r
    k = np.clip(smooth(0.30, 0.0, np.minimum(p[:, 2], t - p[:, 2]) / t) * smooth(1.02, 0.90, d) + 0.35 * kit.N0(p, 0.8, 3) * (d < 0.93), 0, 1)
    return blend(k, coat('#f2d391', 'plaster'), coat('#b06a26', 'plaster')) * (0.95 + 0.12 * kit.N0(p, 3, 2))[:, None]


def syrup(r, t, z, seed=0, drips=13, color=SYRUP):
    """糖漿：從鬆餅邊上流下來的一圈。`z`：上面多高、`t`：往下流多少"""
    a = np.linspace(0, 2 * np.pi, 97)
    rng = np.random.default_rng(seed)
    low = np.zeros(97)
    for i in range(drips):
        c, w, l = rng.uniform(0, 2 * np.pi), rng.uniform(0.07, 0.15), rng.uniform(0.35, 1.0)
        d = np.abs((a - c + np.pi) % (2 * np.pi) - np.pi)
        low = np.maximum(low, l * np.clip(1 - (d / w) ** 2, 0, 1) ** 0.5)
    low[-1] = low[0]
    q = np.linspace(0, 1, 9)
    rows = []
    for v in q:
        if v < 0.4:
            k = v / 0.4
            rows.append(np.column_stack([(r - 0.55 + 0.55 * np.sin(k * np.pi / 2)) * np.cos(a), (r - 0.55 + 0.55 * np.sin(k * np.pi / 2)) * np.sin(a), 0 * a + z + 0.05 - 0.20 * (1 - np.cos(k * np.pi / 2))]))
        else:
            k = (v - 0.4) / 0.6
            rr = r + 0.06 * np.sin(np.pi * min(1, k * 0.9 + 0.35))
            rows.append(np.column_stack([rr * np.cos(a), rr * np.sin(a), z - 0.15 - k * (0.05 + low * t)]))
    g = surface(np.array(rows), 'gloss', tint=coat(color, 'gloss'))
    if (g.n[:, :2] * g.p[:, :2]).sum(1).mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    return g


# ── 生日蛋糕 ──
def swirl(r=0.30, h=0.42, color=WHITE, seed=0, rows=6, sides=25):
    """擠出來的一朵奶油，底在 z=0"""
    a = np.linspace(0, 2 * np.pi, sides + 1)
    t = np.linspace(0, 1, rows)
    R = r * np.interp(t, [0, 0.2, 0.4, 0.6, 0.8, 1.0], [0.94, 1.05, 0.96, 0.72, 0.38, 0.004])
    rib = 1 + 0.14 * np.cos((a[None] - 1.9 * t[:, None] + seed) * 5) * np.interp(t, [0, 0.8, 1], [1, 1, 0.2])[:, None]
    g = surface(np.stack([R[:, None] * rib * np.cos(a), R[:, None] * rib * np.sin(a), np.broadcast_to(h * t[:, None], rib.shape)], -1), 'clay', tint=coat(color, 'clay'))
    if (g.n[:, :2] * g.p[:, :2]).sum(1).mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    return g


def glaze(r, z, drop=0.95, color=PINK, seed=0, inner=0.5, n=17, cut=None, way=0.0):
    """淋在蛋糕邊上的糖霜，一條一條往下流。`r`：蛋糕的半徑、`z`：上面多高、`inner`：往裡面蓋多少（可以是角度的函數）、`cut`：`way` 度那個方向的缺口（形狀，圓心在原點），裡面不要有糖霜"""
    k = max(96, int(r * 40))
    a = np.linspace(0, 2 * np.pi, k + 1)
    rng = np.random.default_rng(seed)
    low = np.zeros(k + 1)
    m_ = int(round(n * r / 6))
    for i in range(m_):
        c, w, l = (i + rng.uniform(-0.25, 0.25)) * 2 * np.pi / m_, rng.uniform(0.42, 0.62) * np.pi / m_, rng.uniform(0.35, 1.0)
        d = np.abs((a - c + np.pi) % (2 * np.pi) - np.pi)
        low = np.maximum(low, l * np.clip(1 - (d / w) ** 2, 0, 1) ** 0.45)
    low = np.convolve(np.r_[low[-4:-1], low[:-1], low[:4]], [0.1, 0.2, 0.4, 0.2, 0.1], 'same')[3:3 + k]
    low = np.r_[low, low[0]]
    e = 0.10
    rows = [(r + e * np.sin(q), z + e * np.cos(q) - 0.02, 0.0) for q in np.linspace(0, np.pi / 2, 4)]          # (離中心多遠, 多高, 跟著流下去多少)
    rows[:0] = [(None, z - 0.07, 0.0), (None, z + e * 0.6 - 0.02, 0.0), (-0.05, z + e - 0.02, 0.0)]          # 裡面的邊往下收進蛋糕，才不會像一張懸空的紙
    rows += [(r + e, z - 0.12 - q * 0.10, q) for q in (0.3, 0.6, 0.85, 0.96)] + [(r + e * 0.4, z - 0.26, 1.0), (r - 0.02, z - 0.24, 1.0)]
    fine = np.radians(way) + np.linspace(-np.pi, np.pi, 7201)[:-1]

    def spread(R):
        """離中心 `R` 的這一圈，糖霜從哪個角度到哪個角度：剛好停在缺口的邊上"""
        if cut is None:
            return a
        free = np.flatnonzero(~shapely.contains_xy(cut, R * np.cos(fine), R * np.sin(fine)))
        lo, hi = free[free < 3600].max(), free[free >= 3600].min()          # 從缺口中間往兩邊找到第一個沒被佔走的地方
        return np.linspace(fine[hi], fine[lo] + 2 * np.pi, k + 1)
    out = []
    for R, H, q in rows:
        edge = R is None or R < 0
        t = spread(r - 0.4 if edge else r + e if q else R)          # 流下來的那一片，背面跟正面停在同一個地方
        R = r - (inner(np.degrees(t) % 360) if callable(inner) else inner) - (R or 0.0) if edge else R
        g = np.column_stack([R * np.cos(t), R * np.sin(t), H - q * drop * np.interp(t % (2 * np.pi), a, low)])
        if cut is not None:
            # 兩頭也封起來：上面的往下收，側面的往蛋糕裡收
            tip = g[[0, -1]].copy()
            if edge or H > z:
                tip[:, 2] = np.minimum(tip[:, 2], z - 0.35)
            else:
                tip[:, :2] *= ((r - 0.03) / np.hypot(tip[:, 0], tip[:, 1]))[:, None]
            g = np.vstack([tip[:1], g, tip[1:]])
        out.append(g)
    g = surface(np.array(out), 'gloss', tint=coat(color, 'gloss'))
    if (g.n[:, :2] * g.p[:, :2]).sum(1).mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    return g


def candle(h=1.9, r=0.15, a='#f7f2e6', b='#e2566a', n=6, rows=11):
    """蠟燭：斜斜的條紋順著格子扭上去，邊界才乾淨。燭芯在 z=h"""
    t = np.linspace(0, 1, rows)
    g = []
    for i in range(n):
        q = (i + np.linspace(0, 1, 4)) * 2 * np.pi / n + 4.4 * t[:, None] * h / 1.9
        s = surface(np.stack([r * np.cos(q), r * np.sin(q), np.repeat(t[:, None] * h, 4, 1)], -1), 'gloss', tint=coat((a, b)[i % 2], 'gloss'))
        s.n = unit(s.p * [1, 1, 0])
        g.append(kit.fix(s))
    return join([*g, disc(r, h, a, 'gloss', 12, 1), bar((0, 0, h - 0.02), (0.02, 0, h + 0.20), 0.018, '#2a2320', 'clay', 5)])


FIGURE = {'1': Polygon([(-0.12, 0), (0.36, 0), (0.36, 2.3), (0.0, 2.3), (-0.42, 1.95), (-0.42, 1.52), (-0.12, 1.70)]),
          '4': Polygon([(0.22, 0), (0.66, 0), (0.66, 0.52), (0.96, 0.52), (0.96, 0.94), (0.66, 0.94), (0.66, 2.3), (0.16, 2.3), (-0.80, 0.96), (-0.80, 0.52), (0.22, 0.52)], [[(0.22, 0.94), (-0.24, 0.94), (0.22, 1.62)]])}


def numeral(ch, color=BERRY, s=1.0):
    """數字蠟燭：站著、朝 -y，底在 z=0，高 2.3"""
    q = FIGURE[ch].buffer(0.05, 4)
    g = [kit.plate(q.buffer(0.10, 5), -0.17, 0.17, 'gloss', coat(WHITE, 'gloss'), 40), kit.plate(q, -0.24, 0.24, 'gloss', coat(color, 'gloss'), 40), bar((0.1 if ch == '1' else 0.4, 0, 2.3), (0.12 if ch == '1' else 0.42, 0, 2.56), 0.03, '#2a2320', 'clay', 6)]
    return join(g).move(0, 0, 0.12).scale(s)


def ginger(s=1.0, seed=0, bow=BERRY):
    """薑餅人：站著、臉朝 -y，高 2.4"""
    q = shapely.unary_union([Point(0, 1.92).buffer(0.46), LineString([(0, 1.3), (0, 0.95)]).buffer(0.42), LineString([(-0.78, 1.42), (0.78, 1.42)]).buffer(0.21), LineString([(0, 1.0), (-0.42, 0.24)]).buffer(0.24), LineString([(0, 1.0), (0.42, 0.24)]).buffer(0.24)]).buffer(0.10).buffer(-0.10)
    body = kit.plate(q, -0.17, 0.17, 'plaster', coat('#a9612a', 'plaster'), 50)
    rim = kit.plate(q.buffer(0.03), -0.10, 0.10, 'plaster', coat('#8a4a1e', 'plaster'), 50)
    ice = lambda pts, r=0.032: tube(np.column_stack([np.array(pts, float)[:, 0], np.full(len(pts), -0.18), np.array(pts, float)[:, 1]]), r, 6, 'gloss', coat(WHITE, 'gloss'), caps='gloss', up=(0, 1, 0))
    w = np.linspace(0, 1, 9)
    zig = lambda a, b, n=2.5, h=0.05: [(a[0] + (b[0] - a[0]) * t + h * np.sin(t * np.pi * 2 * n) * -(b[1] - a[1]) / np.hypot(b[0] - a[0], b[1] - a[1]), a[1] + (b[1] - a[1]) * t + h * np.sin(t * np.pi * 2 * n) * (b[0] - a[0]) / np.hypot(b[0] - a[0], b[1] - a[1])) for t in w]
    g = [body, rim, ice([(0.24 * np.sin(t), 1.84 - 0.14 * np.cos(t)) for t in np.linspace(-1.2, 1.2, 9)], 0.036), ice(zig((-0.88, 1.26), (-0.88, 1.58))), ice(zig((0.88, 1.26), (0.88, 1.58))), ice(zig((-0.60, 0.26), (-0.24, 0.08))), ice(zig((0.24, 0.08), (0.60, 0.26)))]
    for x in (-0.17, 0.17):
        g += [orb((x, -0.19, 2.02), (0.055, 0.03, 0.07), INK, 'gloss', 1), orb((x * 1.9, -0.18, 1.86), (0.07, 0.02, 0.05), '#e58a72', 'clay', 1)]
    for i, z in enumerate((1.34, 1.08)):
        g.append(orb((0, -0.19, z), 0.075, ('#c4202f', '#4f8a35')[i], 'gloss', 1))
    for s_ in (-1, 1):
        g.append(orb((s_ * 0.15, -0.20, 1.52), (0.14, 0.06, 0.09), bow, 'gloss', 1))
    g.append(orb((0, -0.23, 1.52), 0.055, bow, 'gloss', 1))
    return join(g).scale(s)


def server(l=6.5, w=2.6):
    """蛋糕鏟的柄：接在坡道後面，往 -y、斜斜往上"""
    d = V(0, -0.94, 0.34)
    g = [tube(np.array([(0, 0.3, 0.05), (0, 0, 0.08), d * 0.6 + V(0, 0, 0.05), d * 1.6]), np.array([0.30, 0.26, 0.17, 0.15]), 12, 'gloss', coat('#d9b45c', 'gloss'), caps='gloss'),
         tube(np.array([d * 1.4, d * 1.8, d * 3.2, d * (l - 0.5), d * l]), np.array([0.20, 0.30, 0.34, 0.40, 0.20]), 14, 'gloss', coat(CREAM, 'gloss'), caps='gloss')]
    return join(g)


# ── 檯面上的小東西 ──
def dish(r=5.0, high=0.55, color=WHITE, band='#6fa3bd', foot=0.62, dots=0):
    """盤子：底在 z=0，中間平的地方高 0.16"""
    f = r * foot
    g = [lathe([(0, 0.0), (f, 0.0), (f + 0.1, 0.05), (r * 0.80, high * 0.42), (r, high * 0.90), (r + 0.05, high), (r - 0.03, high + 0.03), (r * 0.80, high * 0.62), (f + 0.25, 0.18), (f, 0.15), (f * 0.66, 0.15), (f * 0.33, 0.15), (0, 0.15)], 56, 'gloss', coat(color, 'gloss'), 60)]
    if band:
        g.append(film(upward(kit.fix(lathe([(r - 0.14, high * 0.98 + 0.012), (r - 0.36, high * 0.90 + 0.012)], 56, 'gloss', coat(band, 'gloss'), up=None)))))
    return join(g)


def cup(r=1.55, h=2.5, color=CREAM, inside='#6d3b1c', heart=True, saucer=True):
    """咖啡杯，奶泡上面有一顆愛心；把手在 +x"""
    c = coat(color, 'gloss')
    g = [lathe([(0, 0.0), (r * 0.62, 0.0), (r * 0.66, 0.08), (r * 0.80, h * 0.35), (r * 0.95, h * 0.72), (r, h - 0.05), (r - 0.04, h), (r - 0.13, h - 0.03), (r - 0.16, h * 0.78), (0, h * 0.76)], 34, 'gloss', c, 50)]
    a = np.linspace(-1.35, 1.35, 11)
    g.append(tube(np.column_stack([r * 0.80 + 0.86 * np.cos(a), 0 * a, h * 0.52 + 0.72 * np.sin(a)]), 0.15, 9, 'gloss', c, caps=None, up=(0, 1, 0)))
    top = h * 0.86
    s = lathe([(0, top), (r * 0.45, top), (r * 0.7, top), (r * 0.965, top)], 34, 'gloss', 1.0, up=None)
    s.tint = blend(smooth(0.95, 0.72, np.hypot(s.p[:, 0], s.p[:, 1]) / r), coat('#8a5128', 'gloss'), coat(inside, 'gloss'))
    g.append(upward(kit.fix(s)))
    if heart:
        t = np.linspace(0, 2 * np.pi, 40, endpoint=False)
        q = Polygon(np.column_stack([16 * np.sin(t) ** 3, 13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)]) * 0.048 * r)
        g.append(lay(q, top, '#f6e7cf', 0.012, 'gloss'))
    if saucer:
        g = [q.move(0, 0, 0.18) for q in g] + [dish(r * 1.75, 0.36, color, None, 0.5)]
    return join(g)


def jar(r=1.9, h=4.6, fill='#d9a45c', lid='wood', label='', seed=0, bits=None, full=0.8):
    """玻璃罐：看得到裡面裝的東西。蓋子是木頭或格子布"""
    g = [lathe([(0, 0.02), (r * 0.94, 0.02), (r * 0.98, 0.14), (r * 0.98, h * full * 0.5), (r * 0.98, h * full), (0, h * full + 0.10)], 26, bits or 'clay', coat(fill, bits or 'clay'), 40)]
    n = kit.N0(g[0].p * 2.2 + seed, 1.0, 2)
    g[0].tint = g[0].tint * (1 + 0.35 * n)[:, None]
    rim = coat('#dfeae6', 'gloss')
    for z, rr, t in ((0.06, r, 0.07), (h * full + 0.32, r * 1.0, 0.03), (h * 0.95, r * 0.86, 0.06), (h, r * 0.86, 0.07)):
        a = np.linspace(0, 2 * np.pi, 27)
        g.append(tube(np.column_stack([rr * np.cos(a), rr * np.sin(a), 0 * a + z]), t, 6, 'gloss', rim, caps=None))
    for i in range(3):
        a = 0.5 + i * 2.2
        g.append(tube(np.array([(r * np.cos(a), r * np.sin(a), 0.3), (r * np.cos(a), r * np.sin(a), h * 0.84), (r * 0.87 * np.cos(a), r * 0.87 * np.sin(a), h * 0.95)]), 0.03, 5, 'gloss', rim, caps=None))
    if lid == 'wood':
        g.append(lathe([(0, h), (r * 0.95, h), (r * 0.98, h + 0.08), (r * 0.98, h + 0.48), (r * 0.93, h + 0.56), (0, h + 0.56)], 26, 'wood', coat('#d2a064', 'wood')))
    else:
        g.append(lathe([(0, h + 0.42), (r * 0.8, h + 0.40), (r * 0.96, h + 0.20), (r * 1.0, h - 0.1), (r * 1.16, h - 0.5)], 26, 'cloth', coat(lid, 'cloth')))
        a = np.linspace(0, 2 * np.pi, 27)
        g.append(tube(np.column_stack([r * 1.0 * np.cos(a), r * 1.0 * np.sin(a), 0 * a + h - 0.08]), 0.07, 6, 'cloth', coat(BERRY, 'cloth'), caps=None))
    if label:
        w = 0.62 * len(label) + 0.5
        a = np.linspace(-w / 2 / r, w / 2 / r, 9) - np.pi / 2
        z0, z1 = h * 0.30, h * 0.30 + 1.3
        s = surface(np.stack([np.stack([(r + 0.03) * np.cos(a), (r + 0.03) * np.sin(a), 0 * a + z], -1) for z in (z0, z1)]), 'painted', tint=coat('#f6efdc'))
        if (s.n[:, 1]).mean() > 0:
            s.f, s.n = s.f[:, ::-1], -s.n
        g += [s, rig.letters(label, 0.60, 0.0, 0.006, coat(INK, 'clay')).move(0, -r - 0.06 - 0.05, (z0 + z1) / 2)]
    return join(g)


def carton(color='#3f86b8', name='鮮乳', s=1.0):
    """屋頂型的牛奶盒：正面朝 -y，高 8"""
    a, h = 1.45, 5.9
    white = '#f7f5ee'
    g = [box((-a, -a, 0), (a, a, h), 'painted', coat(white), 0.05)]
    roof = kit.plate(Polygon([(-a, 0), (a, 0), (0.05, 1.35), (0.05, 1.95), (-0.05, 1.95), (-0.05, 1.35)]), -a, a, 'painted', coat(color), 20).turn(np.pi / 2).move(0, 0, h)
    g += [roof, slab((-a - 0.012, -a - 0.012, h * 0.70), (a + 0.012, a + 0.012, h - 0.02), color, bevel=0.03), slab((-a - 0.012, -a - 0.012, 0.0), (a + 0.012, a + 0.012, h * 0.10), color, bevel=0.03)]
    g += [rig.letters(name, 1.15, 0.0, 0.012, coat(color, 'clay')).move(0, -a - 0.04, h * 0.42), rig.letters('100%', 0.5, 0.0, 0.012, coat(white, 'clay')).move(0, -a - 0.05, h * 0.84)]
    rng = np.random.default_rng(3)
    for k in range(4):
        for i in range(3):
            q = translate(blot(rng.uniform(0.28, 0.5), rng.uniform(0, 9)), rng.uniform(-0.85, 0.85), rng.uniform(0.9, 3.9)).intersection(rect(-a + 0.05, 0.62, a - 0.05, 4.05))
            if k == 0 and q.distance(rect(-1.1, 1.9, 1.1, 3.1)) < 0.05:
                continue
            f = kit.plate(q, -a - 0.012, -a, 'painted', coat('#2f2f33'))
            g.append(f.only(f.n[f.f].mean(1)[:, 1] < -0.5).turn(k * np.pi / 2))
    return join(g).scale(s)


def cereal(color=BERRY, name='玉米片', seed=0, w=5.6, h=8.6, d=1.7):
    """早餐穀片的盒子：正面朝 -y"""
    g = [box((-w / 2, -d / 2, 0), (w / 2, d / 2, h), 'painted', coat(color), 0.05)]
    face = lambda q, c, lift=0.0, layer='painted': (lambda f: f.only(f.n[f.f].mean(1)[:, 1] < -0.5))(kit.plate(q, -d / 2 - 0.012 - lift, 0, layer, coat(c, layer)))
    a = np.linspace(0, 2 * np.pi, 24, endpoint=False)
    burst = Polygon(np.column_stack([np.where(np.arange(24) % 2, 2.55, 2.1) * np.cos(a), 3.0 + np.where(np.arange(24) % 2, 2.15, 1.75) * np.sin(a)]))
    g += [face(burst, BUTTER), face(translate(grow(Point(0, 0).buffer(1, 24), 1.75, 1.05, origin=(0, 0)), 0, 2.35), WHITE, 0.01), face(translate(grow(Point(0, 0).buffer(1, 24), 1.55, 0.55, origin=(0, 0)), 0, 2.75), '#e9e4d6', 0.02)]
    rng = np.random.default_rng(seed)
    for i in range(16):
        g.append(face(translate(blot(0.24, rng.uniform(0, 9), 0.3), rng.uniform(-1.2, 1.2), 2.75 + rng.uniform(-0.28, 0.36)), ('#e59a2c', '#d8841f', '#f0b24a')[i % 3], 0.03 + 0.002 * i))
    g += [rig.letters(name, 1.45, 0.0, 0.03, coat(WHITE, 'clay')).move(0, -d / 2 - 0.03, 6.7), rig.letters('香脆原味', 0.55, 0.0, 0.008, coat(BUTTER, 'clay')).move(0, -d / 2 - 0.03, 5.55)]
    return join(g)


def shaker(color=WHITE, name='鹽', s=1.0):
    """胡椒罐、鹽罐"""
    g = [lathe([(0, 0), (0.62, 0), (0.68, 0.06), (0.62, 0.7), (0.50, 1.5), (0.47, 1.62)], 22, 'gloss', coat(color, 'gloss')), lathe([(0.50, 1.60), (0.53, 1.66), (0.53, 1.92), (0.40, 2.18), (0.18, 2.30), (0, 2.32)], 22, 'gloss', coat(STEEL, 'gloss')), rig.letters(name, 0.62, 0.0, 0.012, coat(INK if color != INK else WHITE, 'clay')).move(0, -0.67, 0.82)]
    for i in range(6):
        g.append(orb((0.20 * np.cos(i * 1.05), 0.20 * np.sin(i * 1.05), 2.27), 0.028, INK, 'gloss', 0))
    return join(g).scale(s)


def moka(s=1.0):
    """摩卡壺：八角形的"""
    c = coat('#a9b0b5', 'gloss')
    g = [lathe([(0, 0), (1.45, 0), (1.5, 0.08), (1.12, 2.0), (1.12, 2.08)], 8, 'gloss', c, 20), lathe([(1.12, 2.08), (1.2, 2.16), (1.2, 2.44), (1.05, 2.52)], 16, 'gloss', c * 0.9, 30), lathe([(1.0, 2.5), (1.5, 4.7), (1.52, 4.8)], 8, 'gloss', c, 20), lathe([(1.54, 4.78), (1.5, 4.9), (0.5, 5.35), (0, 5.4)], 8, 'gloss', c, 20),
         lathe([(0, 5.36), (0.16, 5.36), (0.12, 5.5), (0.26, 5.72), (0.2, 5.92), (0, 5.96)], 12, 'gloss', coat(INK, 'gloss')), tube(np.array([(1.45, 0, 4.6), (2.3, 0, 4.75), (2.55, 0, 4.3), (2.2, 0, 2.9), (2.1, 0, 2.5)]), np.array([0.13, 0.17, 0.2, 0.18, 0.12]), 10, 'gloss', coat(INK, 'gloss'), caps='gloss', up=(0, 1, 0)),
         tube(np.array([(-1.2, 0, 3.7), (-1.75, 0, 4.6), (-1.95, 0, 4.86)]), np.array([0.42, 0.26, 0.16]), 8, 'gloss', c, caps='gloss', up=(0, 1, 0))]
    return join(g).scale(s)


def apple(r=1.25, color='#c8261f', seed=0):
    p, f = kit.ico(3)
    q = p.copy()
    d = np.hypot(p[:, 0], p[:, 1])
    q[:, 2] = p[:, 2] * 0.92 - 0.34 * np.exp(-(d / 0.30) ** 2) * np.sign(p[:, 2]) * (np.abs(p[:, 2]) > 0.3)
    q[:, :2] *= (1 + 0.06 * p[:, 2:3])
    g = mesh(q * r + V(0, 0, r * 0.80), f, 'gloss', 180, 1.0)
    n = kit.N0(g.p * [2.2, 2.2, 0.6] / r + seed * 3, 1, 3)
    g.tint = blend(np.clip(smooth(0.15, 0.55, n) * 0.6 + smooth(0.55, 0.0, np.hypot(g.p[:, 0], g.p[:, 1]) / r) * (g.p[:, 2] > r) * 0.7, 0, 1), coat(color, 'gloss'), coat('#eebb4e', 'gloss'))
    return join([g, tube(np.array([(0, 0, r * 1.32), (0.04, 0, r * 1.6), (0.16, 0, r * 1.88)]), 0.055, 6, 'bark', 0.6, caps=None), two_sides(surface(np.array([[(0.05, -0.01, r * 1.62), (0.05, 0.01, r * 1.62)], [(0.35, -0.22, r * 1.78), (0.35, 0.22, r * 1.78)], [(0.72, -0.18, r * 1.80), (0.72, 0.18, r * 1.80)], [(1.0, -0.01, r * 1.66), (1.0, 0.01, r * 1.66)]]), 'leaf', tint=coat('#5d8f3a', 'leaf')))])


def banana(l=6.0, seed=0):
    """一根香蕉，躺著彎彎的"""
    t = np.linspace(-1, 1, 15)
    c = np.column_stack([t * l / 2, 0.30 * l * (1 - np.cos(t * 1.15)), 0.55 + 0 * t])
    r = 0.62 * np.interp(np.abs(t), [0, 0.7, 0.88, 0.96, 1.0], [1.0, 0.86, 0.50, 0.26, 0.22])
    g = tube(c, r, 6, 'clay', coat('#f5cb30', 'clay'), caps='clay')
    k = np.abs(g.p[:, 0]) / (l / 2)
    g.tint = blend(smooth(0.86, 0.98, k), g.tint, coat('#5b4a24', 'clay')) * (1 - 0.35 * smooth(0.22, 0.4, kit.N0(g.p * [1, 3, 3] + seed, 1.6, 2)))[:, None]
    return g


def macaron(r=0.85, color=PINK, seed=0):
    """馬卡龍：底在 z=0，高 0.95"""
    c = coat(color, 'painted')
    half = [(0, 0.40), (r * 0.6, 0.38), (r * 0.88, 0.27), (r, 0.10), (r * 0.98, 0.05), (r * 1.03, 0.0), (0, 0.0)]
    up = lathe(half[::-1], 24, 'painted', c, 60)
    dn = up.copy()
    dn.p[:, 2], dn.n[:, 2] = -dn.p[:, 2], -dn.n[:, 2]
    dn.f = dn.f[:, ::-1]
    return join([up.move(0, 0, 0.54), dn.move(0, 0, 0.40), lathe([(r * 0.9, 0.38), (r * 0.94, 0.47), (r * 0.9, 0.56)], 24, 'painted', coat(WHITE))])


def cookie(r=1.4, seed=0):
    rng = np.random.default_rng(seed)
    g = lathe([(0, 0), (r * 0.94, 0), (r, 0.12), (r * 0.94, 0.26), (r * 0.7, 0.34), (r * 0.35, 0.36), (0, 0.36)], 22, 'plaster', coat('#c98a4a', 'plaster'), 70)
    a = np.arctan2(g.p[:, 1], g.p[:, 0])
    g.p[:, :2] *= (1 + 0.03 * np.sin(a * 5 + seed) + 0.02 * np.sin(a * 9))[:, None]
    g.tint = g.tint * (0.9 + 0.3 * kit.N0(g.p, 1.8, 3))[:, None]
    out = [g]
    for i in range(9):
        q, d = rng.uniform(0, 6.3), r * np.sqrt(rng.uniform(0, 0.66))
        out.append(kit.rock(rng.uniform(0.13, 0.22), int(rng.integers(99)), 1, 6, 'gloss', '#4a2a1c', 0).move(d * np.cos(q), d * np.sin(q), 0.36))
    return join(out)


def cheese(s=1.0):
    """一塊有洞的起司"""
    q = kit.plate(Polygon([(0, 0), (4.2, 0), (4.2, 2.1)]).buffer(0.06), 0, 2.6, 'clay', coat('#f3bf3c', 'clay'), 30)
    f = lambda p: cut(both(both(block(p, (0, 0, 1.05), (2.4, 1.5, 1.05), 0.10), (p @ unit(V(-1.3, 2.4, 0))) - 0.62, 0.08), (p @ unit(V(-1.3, -2.4, 0))) - 0.62, 0.08), np.minimum.reduce([ball(p, c, r) for c, r in (((1.0, -1.35, 0.9), 0.34), ((2.3, -0.5, 1.3), 0.42), ((2.4, 0.6, 0.55), 0.30), ((0.6, 0.95, 1.2), 0.32), ((1.3, 0.2, 2.1), 0.38), ((-0.2, -0.85, 1.6), 0.22), ((1.9, -1.0, 2.1), 0.22), ((2.4, 0.35, 1.75), 0.18), ((-0.9, 0.1, 2.1), 0.2))]), 0.04)
    return kit.thin(carve(f, (-2.6, -1.7, -0.1), (2.6, 1.7, 2.3), 0.11, 'clay', coat('#f3bf3c', 'clay')), 0.3).scale(s)


def herb(color='#c96f4a', seed=0, kind=0, s=1.0):
    """窗台上的一盆香草"""
    rng = np.random.default_rng(seed)
    g = [lathe([(0, 0), (1.25, 0), (1.3, 0.08), (1.62, 2.1), (1.78, 2.1), (1.82, 2.2), (1.82, 2.75), (1.70, 2.82), (1.55, 2.75), (1.5, 2.45), (0, 2.45)], 24, 'clay', coat(color, 'clay'), 40)]
    g.append(disc(1.52, 2.52, '#4a3426', 'clay', 20, 2))
    leaf = lambda l, w: two_sides(surface(np.stack([np.stack([np.linspace(0, l, 5), s_ * w * np.sin(np.pi * np.clip(np.linspace(0, 1, 5) * 0.86 + 0.10, 0, 1)), 0.10 * l * np.sin(np.linspace(0, 1, 5) * 3) + 0.05 * abs(s_)], -1) for s_ in (-1, 0, 1)], 1), 'leaf', tint=coat(('#5f9a3c', '#7aa65a', '#4f8a45')[kind], 'leaf') * rng.uniform(0.85, 1.15)))
    for i in range(11):
        a, d = rng.uniform(0, 6.3), rng.uniform(0.1, 1.0)
        h = rng.uniform(1.4, 3.2)
        b, t = V(d * np.cos(a), d * np.sin(a), 2.5), V(d * 1.7 * np.cos(a), d * 1.7 * np.sin(a), 2.5 + h)
        g.append(tube(np.array([b, (b + t) / 2 + V(0, 0, 0.1), t]), 0.045, 5, 'leaf', coat('#6f8f45', 'leaf'), caps=None))
        for j in range(5 if kind != 1 else 9):
            k = 0.35 + 0.65 * j / (4 if kind != 1 else 8)
            l = (0.85, 0.42, 0.62)[kind] * rng.uniform(0.8, 1.15)
            for sd in (0, np.pi):
                g.append(leaf(l, l * (0.34, 0.12, 0.42)[kind]).turn(-rng.uniform(0.1, 0.6), 1).turn(sd + j * 1.57 + a).move(*(b + (t - b) * k)))
    return join(g).scale(s)


def crock(seed=0):
    """插著湯杓、木匙、打蛋器的陶罐"""
    g = [lathe([(0, 0), (1.75, 0), (1.85, 0.12), (1.95, 2.4), (1.9, 4.3), (2.02, 4.5), (1.98, 4.66), (1.78, 4.6), (1.72, 4.2), (0, 4.0)], 28, 'gloss', coat('#4f86a0', 'gloss'), 45), film(lathe([(1.975, 2.0), (1.985, 2.6)], 28, 'gloss', coat(CREAM, 'gloss')))]
    rng = np.random.default_rng(seed)
    for i, (a, tilt, l) in enumerate(((0.3, 0.16, 8.6), (1.7, 0.22, 7.8), (3.0, 0.18, 8.2), (4.2, 0.24, 7.4), (5.3, 0.15, 8.8))):
        d = V(np.sin(tilt) * np.cos(a), np.sin(tilt) * np.sin(a), np.cos(tilt))
        b = V(0.6 * np.cos(a), 0.6 * np.sin(a), 1.0)
        c = coat(('#c58a4e', '#a86a38', '#d8ab6e')[i % 3], 'wood')
        g.append(tube(np.array([b, b + d * l * 0.5, b + d * l]), np.array([0.16, 0.15, 0.19]), 9, 'wood' if i != 1 else 'gloss', c if i != 1 else coat(STEEL, 'gloss'), caps='wood' if i != 1 else 'gloss'))
        e = b + d * (l + 0.8)
        if i in (0, 3):
            q = orb((0, 0, 0), (0.72, 0.20, 1.05), '#c58a4e', 'wood', 2)
            g.append(q.turn(a).move(*e))
        elif i == 1:
            for k in range(6):
                t = np.linspace(0, np.pi, 11)
                g.append(tube(np.column_stack([0.78 * np.sin(t), 0 * t, -1.0 * np.cos(t)]), 0.03, 5, 'gloss', coat(STEEL, 'gloss'), caps=None, up=(0, 1, 0)).turn(k * np.pi / 3).move(*(b + d * (l + 0.9))))
        else:
            g.append(kit.plate(Polygon([(-0.55, -0.9), (0.55, -0.9), (0.72, 0.95), (-0.72, 0.95)]).buffer(0.12), -0.07, 0.07, 'wood', c).turn(a + 1.2).move(*e))
    return join(g)


def honey(s=1.0):
    """蜂蜜罐和攪拌棒"""
    q = [(0, 0), (1.5, 0), (1.75, 0.25), (1.95, 1.2), (1.85, 2.2), (1.45, 2.8), (1.4, 3.0), (1.5, 3.05), (1.5, 3.3), (1.38, 3.32), (1.3, 3.0), (0, 2.9)]
    g = [lathe(q, 28, 'gloss', coat('#e09a1c', 'gloss'), 45), lathe([(1.41, 2.86), (1.53, 2.92), (1.53, 3.34), (1.40, 3.38)], 28, 'gloss', coat(CREAM, 'gloss'))]
    d = unit(V(0.42, 0.1, 1.0))
    b = V(-0.4, 0, 1.6)
    g.append(tube(np.array([b, b + d * 6.2]), 0.12, 8, 'wood', coat('#c58a4e', 'wood'), caps='wood'))
    for i in range(5):
        c = b + d * (5.0 + i * 0.26)
        g.append(tube(np.array([c - d * 0.09, c + d * 0.09]), 0.42 - 0.05 * abs(i - 2), 12, 'wood', coat('#c58a4e', 'wood'), caps='wood'))
    g.append(rig.letters('蜂蜜', 0.85, 0.0, 0.01, coat('#6b3d10', 'clay')).move(0, -1.98, 1.4))
    return join(g).scale(s)


def bowl(r=3.4, h=2.1, color='#7fb0a0', milk=True, seed=0):
    """牛奶泡穀片的碗"""
    g = [lathe([(0, 0), (r * 0.42, 0), (r * 0.45, 0.12), (r * 0.72, h * 0.32), (r * 0.94, h * 0.75), (r, h), (r - 0.05, h + 0.05), (r - 0.13, h), (r * 0.88, h * 0.75), (0, h * 0.5)], 40, 'gloss', coat(color, 'gloss'), 50), disc(r * 0.905, h * 0.80, '#fbf8ef', 'gloss', 40, 3)]
    rng = np.random.default_rng(seed)
    for i in range(46):
        a, d = rng.uniform(0, 6.3), r * 0.78 * np.sqrt(rng.uniform(0, 1))
        t = np.linspace(0, 2 * np.pi, 11)
        c = ('#e2a04a', '#d98a35', '#e8b665', '#c9762c')[i % 4]
        ring = tube(np.column_stack([0.26 * np.cos(t), 0.26 * np.sin(t), 0 * t]), 0.115, 6, 'plaster', coat(c, 'plaster'), caps=None)
        g.append(ring.turn(rng.uniform(-0.35, 0.35), 0).move(d * np.cos(a), d * np.sin(a), h * 0.80 + rng.uniform(0.02, 0.12)))
    for i in range(6):
        a, d = rng.uniform(0, 6.3), r * 0.7 * np.sqrt(rng.uniform(0, 1))
        g.append(orb((d * np.cos(a), d * np.sin(a), h * 0.80 + 0.14), 0.26, '#3f4f8a', 'clay', 2))
    return join(g)


def napkin(w=12.0, d=9.0, a='#c9473c', b='#f6efe2', cell=0.8, seed=0, wave=0.10):
    """格子布：鋪在桌上，邊邊有一點皺。中心在原點"""
    nx, ny = int(round(w / cell)), int(round(d / cell))
    x, y = np.linspace(-w / 2, w / 2, nx * 2 + 1), np.linspace(-d / 2, d / 2, ny * 2 + 1)
    X, Y = np.meshgrid(x, y, indexing='ij')
    e = np.minimum(w / 2 - np.abs(X), d / 2 - np.abs(Y))
    H = 0.05 + wave * smooth(1.6, 0.0, e) * (0.6 + 1.6 * kit.N0(np.stack([X, Y], -1) + seed * 9, 0.35, 2))
    X2, Y2 = X + 0.12 * kit.N0(np.stack([X, Y], -1) + 40, 0.3, 2), Y + 0.12 * kit.N0(np.stack([X, Y], -1) + 80, 0.3, 2)
    P = np.stack([X2, Y2, np.maximum(H, 0.03)], -1)
    A, B = hexa(a), hexa(b)
    out = []
    n = kit.surface(P, 'cloth')
    flip = n.n[:, 2].mean() < 0
    N = n.n.reshape(*X.shape, 3) * (-1 if flip else 1) if len(n.p) == X.size else np.broadcast_to(Z, P.shape)
    p, f, t, nn = [], [], [], []
    k = 0
    for i in range(nx):
        for j in range(ny):
            q = P[2 * i:2 * i + 3, 2 * j:2 * j + 3].reshape(-1, 3)
            c = (A if i % 2 == 0 and j % 2 == 0 else (A + B) / 2 if i % 2 == 0 or j % 2 == 0 else B) / np.array([.615, .578, .533])
            p.append(q), nn.append(N[2 * i:2 * i + 3, 2 * j:2 * j + 3].reshape(-1, 3)), t.append(np.tile(c, (9, 1)))
            f += [[k + r * 3 + s, k + (r + 1) * 3 + s, k + (r + 1) * 3 + s + 1, k + r * 3 + s + 1] for r in range(2) for s in range(2)]
            k += 9
    p = np.concatenate(p)
    g = Part(p, np.array(f), np.concatenate(nn), p[:, :2] / kit.REPEAT['cloth'], 'cloth', np.concatenate(t))
    return kit.fix(g)


# ── 整間廚房 ──
ROOM = (-62.0, -72.0, 62.0, 34.0)
FLOOR, HIGH = -30.0, 50.0
BAR = (-62.0, 42.0, -28.0, 34.0)               # 檯面：x 從哪到哪、y 從哪到哪，上面是 z=0
SINK = (-59.0, -47.0, -4.0, 14.0)
WINDOW = (-31.0, 31.0, 12.5, 45.0)             # 北牆的大窗：x 從哪到哪、z 從哪到哪
SUN = unit(V(-0.30, 0.70, 0.46))
TILE = 3.4


def pantry():
    """檯面：一塊一塊的奶油色磁磚，零零星星有幾塊藍色花磚；前緣是一圈木頭"""
    x0, x1, y0, y1 = BAR
    rng = np.random.default_rng(4)
    nx, ny = int(round((x1 - x0) / TILE)), int(round((y1 - y0) / TILE))
    tx, ty = (x1 - x0) / nx, (y1 - y0) / ny
    hole = rect(SINK[0], SINK[2], SINK[1], SINK[3])
    C, T, g, art = [], [], [], []
    for i in range(nx):
        for j in range(ny):
            a = rect(x0 + i * tx, y0 + j * ty, x0 + (i + 1) * tx, y0 + (j + 1) * ty)
            left = a.difference(hole)
            if left.area < 0.2 * a.area:
                continue
            b = left.bounds
            C.append(kit.corners((b[0] + 0.05, b[1] + 0.05, -0.5), (b[2] - 0.05, b[3] - 0.05, 0.0)))
            k = 1 + rng.normal(0, 0.035)
            T.append(coat('#efe4cd', 'gloss') * k * (1 + rng.normal(0, 0.012, 3)))
            if (i * 5 + j * 3) % 11 == 0 and left.area > 0.95 * a.area:
                art.append(flower(TILE * 0.5 - 0.10, (i + j) % 2).move((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 0))
    top = kit.blocks(np.array(C), 0.05, 'gloss', np.array(T), 0, seed=2, skip=(4,))
    g.append(top.project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=0.55, fat=0.12))
    g.append(flat_on(join(art), 0.55))
    base = lay(rect(x0, y0, x1, y1).difference(hole), -0.09, '#a99a82', 0.0, 'clay')
    base.film[:] = 0
    g.append(flat_on(base, 0.12))
    oak = lambda lo, hi, grain: six(box(lo, hi, 'wood', coat('#b9804a', 'wood'), 0.18, grain=grain), 0.30)
    g += [oak((x0, y0 - 1.1, -2.0), (x1 + 1.1, y0, 0.06), 0), oak((x1, y0, -2.0), (x1 + 1.1, y1, 0.06), 1)]
    return g


def flower(r, kind=0):
    """花磚上的圖案"""
    B = ('#3f6f9f', '#5b8fb5')[kind]
    q = [rotate(translate(grow(Point(0, 0).buffer(1, 10), 0.20 * r, 0.44 * r, origin=(0, 0)), 0, 0.50 * r), i * 45 * (2 if kind else 1), origin=(0, 0)) for i in range(4 if kind else 8)]
    c = [rect(-r, -r, r, r).difference(rect(-0.93 * r, -0.93 * r, 0.93 * r, 0.93 * r)), *[Point(sx * r, sy * r).buffer(0.42 * r, 8).intersection(rect(-r, -r, r, r)) for sx in (-1, 1) for sy in (-1, 1)]]
    return join([lay(shapely.unary_union(q), 0, B, 0.010, 'gloss'), lay(shapely.unary_union(c), 0, B, 0.010, 'gloss'), lay(Point(0, 0).buffer(0.17 * r, 8), 0, '#e2a93b', 0.016, 'gloss')])


def basin():
    """水槽和水龍頭"""
    a, b, c, d = SINK
    steel = coat('#a4acb2', 'gloss')
    r = np.array(rect(a, c, b, d).buffer(-0.6).buffer(0.6, 6).exterior.coords)
    rows = []
    mid = np.array([(a + b) / 2, (c + d) / 2])
    for k, z in ((1.05, 0.05), (1.0, 0.06), (0.985, -0.12), (0.97, -5.2), (0.90, -6.2), (0.5, -6.35), (0.02, -6.4)):
        rows.append(np.column_stack([mid + (r - mid) * k, np.full(len(r), z)]))
    s = surface(np.array(rows), 'gloss', tint=steel)
    if s.n[:, 2].mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    g = [s, lathe([(0, 0), (0.95, 0), (0.95, 0.06), (0.7, 0.08), (0, 0.02)], 18, 'gloss', coat(INK, 'gloss')).move(*mid, -6.34)]
    x, y = b + 1.9, (c + d) / 2 + 2.0
    shiny = coat('#c3cacf', 'gloss')
    t = np.linspace(0, np.pi, 13)
    pipe = np.vstack([[(0, 0, 0.3), (0, 0, 5.5), (0, 0, 9.0)], np.column_stack([-2.6 + 2.6 * np.cos(t[1:]), 0 * t[1:], 9.0 + 2.6 * np.sin(t[1:])]), [(-5.2, 0, 7.4)]])
    g += [tube(pipe + V(x, y, 0), np.r_[0.62, 0.5, 0.46, np.full(12, 0.46), 0.46], 14, 'gloss', shiny, caps='gloss', up=(0, 1, 0)), lathe([(0, 0), (1.25, 0), (1.25, 0.18), (0.85, 0.42), (0.68, 1.2), (0.62, 1.4)], 22, 'gloss', shiny).move(x, y, 0), lathe([(0.5, 0), (0.62, 0.06), (0.62, 0.7), (0.5, 0.76)], 16, 'gloss', shiny).move(x - 5.2, y, 7.0)]
    for s_, col in ((-1, '#3a78b5'), (1, '#c4402c')):
        q = V(x, y + s_ * 3.0, 0)
        g += [lathe([(0, 0), (0.95, 0), (0.95, 0.15), (0.5, 0.4), (0.42, 1.5), (0.6, 1.6), (0.6, 1.95), (0, 2.05)], 18, 'gloss', shiny).move(*q), bar(q + V(-1.15, 0, 1.78), q + V(1.15, 0, 1.78), 0.17, '#c3cacf'), bar(q + V(0, -1.15, 1.78), q + V(0, 1.15, 1.78), 0.17, '#c3cacf'), lathe([(0, 2.0), (0.36, 2.0), (0.32, 2.12), (0, 2.14)], 14, 'gloss', coat(col, 'gloss')).move(*q)]
    return [six(q, 0.3) if len(q.f) < 60 else q.on_vertices() for q in g]


def splash(x0, x1, z0, z1, gap=None, seed=0, color='#7fb8a9'):
    """牆上一塊一塊的長方形磁磚，朝 -y。`gap`：窗戶 (x0, x1, z0, z1)"""
    rng = np.random.default_rng(seed)
    w, h = 3.4, 1.7
    C, T = [], []
    n = int(round((z1 - z0) / h))
    for j in range(n):
        x = x0 - (w / 2 if j % 2 else 0)
        while x < x1 - 0.05:
            a, b = max(x, x0), min(x + w, x1)
            if b - a > 0.3:
                C.append(kit.corners((a + 0.04, -0.28, z0 + j * h + 0.04), (b - 0.04, 0, z0 + (j + 1) * h - 0.04)))
                T.append(coat(color, 'gloss') * (1 + rng.normal(0, 0.06)))
            x += w
    t = kit.blocks(np.array(C), 0.07, 'gloss', np.array(T), 0, seed=seed, skip=(3,))
    back = kit.plate(rect(x0, z0, x1, z1), -0.06, 0.2, 'clay', coat('#d9d2c0', 'clay'))
    return [t.project((0, 0, 0), (1, 0, 0), (0, 0, 1), dense=0.30, fat=0.2), back.only(back.n[back.f].mean(1)[:, 1] < -0.5).on_vertices()]


def sash():
    """大窗：窗框、窗台、上面一截格子布的短窗簾。朝 -y，牆的內側是 y=0"""
    a, b, z0, z1 = WINDOW
    w = '#f7f3e8'
    g = [slab((a - 0.9, -0.5, z0 - 0.3), (a + 0.5, 2.6, z1 + 0.9), w, bevel=0.12), slab((b - 0.5, -0.5, z0 - 0.3), (b + 0.9, 2.6, z1 + 0.9), w, bevel=0.12), slab((a - 1.3, -0.6, z1 - 0.4), (b + 1.3, 2.6, z1 + 1.4), w, bevel=0.14), slab((a - 1.8, -4.4, z0 - 0.9), (b + 1.8, 2.6, z0), w, bevel=0.20)]
    n = 4
    for i in range(1, n):
        x = a + (b - a) * i / n
        g.append(slab((x - (0.55 if i == 2 else 0.24), 1.0, z0), (x + (0.55 if i == 2 else 0.24), 1.7, z1), w, bevel=0.07))
    for k in (0.36, 0.70):
        z = z0 + (z1 - z0) * k
        g.append(slab((a, 1.05, z - 0.22), (b, 1.6, z + 0.22), w, bevel=0.06))
    out = [six(q, 0.30) for q in g]
    rod = z1 - 1.6
    out.append(tube(np.array([(a - 1.0, -1.6, rod), (b + 1.0, -1.6, rod)]), 0.20, 10, 'gloss', coat('#d9b45c', 'gloss'), caps='gloss').on_vertices())
    # 短簾：紅白格子
    nx = 78
    u, t = np.linspace(0, 1, nx * 2 + 1), np.linspace(0, 1, 9)
    U, S = np.meshgrid(u, t, indexing='ij')
    x = a + 0.3 + U * (b - a - 0.6)
    y = -1.6 + (0.10 + 0.42 * S) * np.sin(U * 2 * np.pi * 26) - 0.06
    z = rod + 0.45 - S * (7.2 + 0.5 * np.sin(U * 2 * np.pi * 26 + 1) * S)
    P = np.stack([x, y, z], -1)
    A, B = hexa('#c9473c'), hexa('#f7efe0')
    p, f, col, k = [], [], [], 0
    for i in range(nx):
        for j in range(4):
            q = P[2 * i:2 * i + 3, 2 * j:2 * j + 3].reshape(-1, 3)
            c = (A if i % 2 == 0 and j % 2 == 0 else (A + B) / 2 if i % 2 == 0 or j % 2 == 0 else B) / np.array([.615, .578, .533])
            p.append(q), col.append(np.tile(c, (9, 1)))
            f += [[k + r * 3 + s, k + (r + 1) * 3 + s, k + (r + 1) * 3 + s + 1, k + r * 3 + s + 1] for r in range(2) for s in range(2)]
            k += 9
    p = np.concatenate(p)
    c = mesh(p, np.array(f), 'cloth', 180, 1.0)
    if len(c.p) == len(p):
        c.tint = np.concatenate(col)
    if c.n[:, 1].mean() > 0:
        c.f, c.n = c.f[:, ::-1], -c.n
    out.append(two_sides(c, 0.95, 0.05).on_vertices())
    return out


def cupboard(w, h, d=12.0, color='#efe9da', rows=1, seed=0, knob='#c99a45'):
    """櫥櫃：一扇一扇有框的門，正面朝 -y、背後在 y=0；底在 z=0"""
    n = max(1, int(round(w / 9.0)))
    g = [box((-w / 2, -d, 0), (w / 2, 0, h), 'painted', coat(color, k=0.90), 0.08, skip=(3,))]
    for i in range(n):
        for j in range(rows):
            x0, x1 = -w / 2 + w * i / n + 0.22, -w / 2 + w * (i + 1) / n - 0.22
            z0, z1 = h * j / rows + 0.25, h * (j + 1) / rows - 0.25
            g.append(box((x0, -d - 0.42, z0), (x1, -d, z1), 'painted', coat(color), 0.10, skip=(3,)))
            m_ = 1.05
            if x1 - x0 > 3.2 and z1 - z0 > 3.2:
                for lo, hi in (((x0, z0), (x0 + m_, z1)), ((x1 - m_, z0), (x1, z1)), ((x0, z0), (x1, z0 + m_)), ((x0, z1 - m_), (x1, z1))):
                    g.append(box((lo[0] + 0.02, -d - 0.72, lo[1] + 0.02), (hi[0] - 0.02, -d - 0.40, hi[1] - 0.02), 'painted', coat(color), 0.08, skip=(3,)))
            side = x1 - 0.55 if i % 2 == 0 else x0 + 0.55
            g.append(lathe([(0, 0), (0.22, 0), (0.18, 0.3), (0.42, 0.5), (0.38, 0.8), (0, 0.9)], 12, 'gloss', coat(knob, 'gloss')).turn(np.pi / 2, 0).move(side, -d - 0.70, (z0 + z1) / 2 if rows > 1 else z1 - 3.2 if h > 20 else z0 + 2.4))
    return [six(q, 0.22) if len(q.f) < 60 else q.on_vertices() for q in g]


def fridge(color='#c5443a'):
    """圓圓的復古冰箱：正面朝 -y，底在 z=0。寬 22、高 62、深 19"""
    f = lambda p: block(p, (0, -9.5, 31.5), (11.0, 9.5, 30.0), 3.2)
    body = kit.thin(carve(f, (-11.8, -19.8, 1.0), (11.8, 0.6, 62.4), 0.62, 'gloss', coat(color, 'gloss')), 0.35)
    door = lambda lo, hi: kit.thin(carve(lambda p: block(p, (0, -19.4, (lo + hi) / 2), (10.6, 1.4, (hi - lo) / 2), 1.2), (-11.4, -21.4, lo - 0.6), (11.4, -17.4, hi + 0.6), 0.42, 'gloss', coat(color, 'gloss')), 0.35)
    g = [body, door(3.0, 41.5), door(42.6, 60.4), slab((-10, -18, 0), (10, -1, 2.2), INK, 'gloss', 0.1)]
    chrome = '#d9dee2'
    for z0, z1 in ((26.0, 38.5), (44.2, 51.5)):
        g.append(tube(np.array([(-8.6, -20.7, z0), (-8.6, -22.0, z0 + 0.6), (-8.6, -22.2, (z0 + z1) / 2), (-8.6, -22.0, z1 - 0.6), (-8.6, -20.7, z1)]), 0.46, 10, 'gloss', coat(chrome, 'gloss'), caps='gloss'))
    g.append(rig.letters('涼涼', 2.6, 0.2, 0.012, coat(chrome, 'gloss')).move(4.6, -20.9, 55.0))
    # 磁鐵壓著的紙條和小孩的畫
    note = lambda x, z, w, h, c, q: slab((-w / 2, 0, -h / 2), (w / 2, 0.06, h / 2), c, bevel=0.01).turn(q, 1).move(x, -20.95, z)
    g += [note(2.4, 32.0, 6.2, 7.6, '#fbf6e8', 0.05), note(-2.8, 21.0, 5.0, 5.0, '#f8e27a', -0.08), note(5.4, 20.0, 4.4, 5.6, '#cfe3ee', 0.10)]
    for x, z, c in ((2.4, 35.2, MINT), (-2.8, 23.0, BERRY), (5.4, 22.4, BUTTER)):
        g.append(orb((x, -21.1, z), (0.55, 0.3, 0.55), c, 'gloss', 2))
    g += [rig.letters('要買', 1.2, 0.0, 0.006, coat(INK, 'clay')).move(-2.8, -21.05, 21.7), rig.letters('蛋、牛奶', 0.95, 0.0, 0.004, coat(INK, 'clay')).move(-2.8, -21.05, 20.0)]
    for i in range(5):
        a = i * 2 * np.pi / 5
        g.append(orb((2.4 + 1.1 * np.cos(a), -21.03, 32.4 + 1.1 * np.sin(a)), (0.62, 0.05, 0.62), PINK, 'painted', 2))
    g.append(orb((2.4, -21.06, 32.4), (0.55, 0.06, 0.55), BUTTER, 'painted', 2))
    return [*(six(q, 0.24) for q in g[:3]), *(q.on_vertices() for q in g[3:])]


def lamp(long=22.0, color='#3f8f86'):
    """吊燈：燈罩口在 z=0，電線往上 `long`"""
    g = [lathe([(4.2, 0.0), (4.3, 0.1), (3.9, 1.3), (2.6, 2.9), (1.1, 3.6), (0.8, 4.3), (0.5, 4.5), (0, 4.5)], 30, 'gloss', coat(color, 'gloss'), 50)]
    inner = lathe([(4.15, 0.02), (3.75, 1.25), (2.5, 2.75), (0.9, 3.4), (0, 3.45)], 30, 'gloss', coat(CREAM, 'gloss'), up=None)
    if (inner.n[:, 2]).mean() > 0:
        inner.f, inner.n = inner.f[:, ::-1], -inner.n
    g += [inner, orb((0, 0, 1.7), 1.0, '#fff3d6', 'gloss', 2), bar((0, 0, 4.4), (0, 0, long), 0.10, INK, 'clay', 6)]
    return join(g)


def shelf(l=26.0, seed=0, deep=5.4):
    """牆上的層板，上面擺滿東西：正面朝 -y，背後在 y=0，板子上面是 z=0"""
    rng = np.random.default_rng(seed)
    g = [six(box((-l / 2, -deep, -0.8), (l / 2, 0, 0), 'wood', coat('#c08a52', 'wood'), 0.10, seed=seed), 0.4)]
    for s in (-1, 1):
        g.append(join([slab((-0.25, -deep + 0.8, -1.3), (0.25, 0, -0.8), INK, 'gloss', 0.05), bar((0, -deep + 1.2, -1.1), (0, -0.2, -4.6), 0.2, INK), slab((-0.25, -0.35, -5.0), (0.25, 0, -0.9), INK, 'gloss', 0.05)]).move(s * (l / 2 - 3.0), 0, 0).on_vertices())
    items = (lambda: jar(1.7, 4.4, '#e8c98a', 'wood', '麵粉', 1), lambda: jar(1.9, 5.2, '#4a2a1c', 'wood', '咖啡', 2), lambda: jar(1.6, 4.0, '#a3101f', '#c9473c', '果醬', 3), lambda: jar(1.8, 4.8, '#d9822b', 'wood', '餅乾', 4), lambda: jar(1.6, 3.8, '#7da04a', '#4f86a0', '醃瓜', 5), lambda: stack(seed), lambda: join([cup(1.3, 2.1, ('#e07a5f', '#5fa3a0', '#f2c14e')[k], '#efe4cd', False, False).move(k * 2.9 - 2.9, 0, 0) for k in range(3)]), lambda: tin('#3f7f78', '茶葉'), lambda: tin('#c9773a', '可可'))
    x = -l / 2 + 2.4
    i = seed * 4
    while x < l / 2 - 2.0:
        q = items[i % len(items)]()
        a, b = q.p[:, 0].min(), q.p[:, 0].max()
        if x + (b - a) > l / 2 - 0.4:
            break
        g.append(q.turn(rng.uniform(-0.12, 0.12)).move(x - a, -deep / 2, 0).on_vertices())
        x += b - a + rng.uniform(0.4, 0.9)
        i += 1
    return g


def stack(seed=0):
    """一疊盤子"""
    return join([dish(2.5 - 0.02 * i, 0.42, ('#f4efe2', '#dfeae6', '#f1d9c9')[(i + seed) % 3], None, 0.6).move(0.03 * np.sin(i * 2), 0.02 * np.cos(i), i * 0.30) for i in range(7)])


def tin(color, name):
    """鐵罐"""
    g = [lathe([(0, 0), (1.5, 0), (1.55, 0.08), (1.55, 3.6), (1.5, 3.7)], 26, 'gloss', coat(color, 'gloss')), lathe([(1.62, 3.5), (1.62, 4.3), (1.5, 4.45), (0, 4.5)], 26, 'gloss', coat('#d9b45c', 'gloss')), rig.letters(name, 1.0, 0.0, 0.008, coat(CREAM, 'clay')).move(0, -1.62, 1.8)]
    return join(g)


def cat(s=1.0):
    return join(cat_parts(s)[:3])


def cat_parts(s=1.0):
    """蹲坐著看球的橘貓，臉朝 -y，高大約 10。回傳（身體, 頭, 尾巴, 脖子在哪, 尾巴根在哪）"""
    def torso(p):
        x = p
        ax = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        body = weld(ball(x, (0, 1.0, 2.7), (2.5, 2.9, 2.8)), ball(x, (0, -0.1, 4.8), (1.75, 1.75, 2.4)), 1.2)
        body = weld(body, limb(ax, (0.95, -1.35, 4.0), (0.95, -1.85, 0.55), 0.72, 0.60), 0.55)
        body = weld(body, ball(ax, (0.98, -2.25, 0.42), (0.66, 0.95, 0.46)), 0.25)
        body = weld(body, ball(ax, (1.95, 0.1, 1.6), (1.15, 1.9, 1.6)), 0.5)
        body = weld(body, ball(ax, (2.05, -1.35, 0.42), (0.70, 1.05, 0.46)), 0.35)
        return weld(body, ball(x, (0, -0.45, 6.2), (1.45, 1.35, 1.0)), 0.6)

    def skull(p):
        ax = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        head = weld(ball(p, (0, -0.75, 7.7), (1.95, 1.70, 1.62)), ball(ax, (0.55, -2.05, 7.22), (0.66, 0.60, 0.50)), 0.45)
        ear = both(ball(ax, (1.18, -0.55, 8.75), (0.80, 0.42, 1.35)), -(p[:, 2] - 8.0), 0.15)
        return weld(head, ear, 0.25)

    def brush(p):
        t = np.linspace(0, 1, 9)
        return chain(p, np.column_stack([1.6 + 2.0 * np.sin(t * 2.6), 2.9 - 5.4 * t, 0.55 + 0.25 * np.sin(t * 6)]), np.interp(t, [0, 1], [0.72, 0.48]), 0.3)

    def fur(g):
        g.tint = stripes(g.p)
        return g
    body = fur(kit.thin(carve(torso, (-4.0, -4.2, -0.2), (4.0, 4.6, 7.6), 0.17, 'cloth'), 0.5))
    head = [fur(kit.thin(carve(skull, (-2.6, -3.2, 5.7), (2.6, 1.4, 10.6), 0.15, 'cloth'), 0.55))]
    tail = fur(kit.thin(carve(brush, (0.6, -3.6, -0.4), (4.8, 4.0, 1.7), 0.15, 'cloth'), 0.5))
    for x in (-1, 1):
        head += [orb((0, 0, 0), (0.44, 0.20, 0.44), '#8fbf4a', 'gloss', 3).move(x * 0.80, -2.18, 7.95), orb((x * 0.80, -2.36, 7.95), (0.15, 0.08, 0.36), '#14110f', 'gloss', 2), orb((x * 0.74, -2.42, 8.12), 0.07, '#ffffff', 'gloss', 1), two_sides(surface(np.array([[(x * 0.92, -1.12, 8.75), (x * 1.50, -1.06, 8.75)], [(x * 1.00, -1.02, 9.25), (x * 1.42, -0.99, 9.25)], [(x * 1.16, -0.86, 9.78), (x * 1.24, -0.86, 9.78)]]), 'cloth', tint=coat('#eda9a0', 'cloth')))]
        for i, (dz, up) in enumerate(((0.12, 0.35), (0.0, 0.02), (-0.12, -0.32))):
            head.append(tube(np.array([(x * 0.72, -2.52, 7.22 + dz), (x * 1.9, -2.62, 7.25 + dz + up * 0.6), (x * 3.0, -2.30, 7.10 + dz + up)]), np.array([0.024, 0.02, 0.006]), 4, 'gloss', coat('#ffffff', 'gloss'), caps=None))
    t = np.linspace(-1, 1, 9)
    head += [orb((0, -2.60, 7.52), (0.21, 0.13, 0.15), '#d9736b', 'gloss', 2)] + [tube(np.column_stack([s_ * 0.24 + 0.24 * t, -2.60 + 0.08 * t * t, 7.16 + 0.12 * t * t]), 0.03, 5, 'clay', coat('#5b3322', 'clay'), caps='clay') for s_ in (-1, 1)]
    # 紅項圈和鈴鐺：正好蓋住頭和身體的接縫
    a = np.linspace(0, 2 * np.pi, 33)
    body = join([body, tube(np.column_stack([1.62 * np.cos(a), -0.42 + 1.55 * np.sin(a), 6.12 + 0.22 * np.sin(a)]), 0.20, 8, 'cloth', coat(BERRY, 'cloth'), caps=None), orb((0, -2.12, 5.62), 0.36, '#e2ad3c', 'gloss', 2)])
    return body.scale(s), join(head).scale(s), tail.scale(s), V(0, -0.42, 6.12) * s, V(1.6, 2.9, 0.55) * s


def stripes(p):
    """橘貓的毛色：背上深的條紋，胸口、腳和嘴巴是白的"""
    ORG, DARK, WHT = coat('#e08a35', 'cloth'), coat('#a9551a', 'cloth'), coat('#fbf3e6', 'cloth')
    n = kit.N0(p * 0.8, 1.0, 2)
    st = np.sin(p[:, 2] * 3.6 + 2.2 * np.abs(p[:, 0]) * 0.4 + 2.0 * n) * smooth(-1.2, 0.6, p[:, 1] + 0.12 * np.abs(p[:, 0]))
    top = (p[:, 2] > 7.9) * np.sin(p[:, 0] * 6.5) * smooth(7.9, 8.6, p[:, 2])
    k = np.clip(smooth(0.30, 0.65, st) + smooth(0.35, 0.7, top), 0, 1)
    w = np.maximum.reduce([smooth(1.15, 0.75, np.hypot(p[:, 0], (p[:, 2] - 4.3) * 0.52)) * (p[:, 1] < -0.9), smooth(1.05, 0.80, p[:, 2]) * (p[:, 1] < -1.0) * (np.abs(p[:, 0]) < 2.9), smooth(1.15, 0.85, np.hypot(p[:, 0] * 0.9, (p[:, 2] - 7.05) * 1.35)) * (p[:, 1] < -1.7)])
    return blend(np.clip(w, 0, 1), blend(k * 0.75, ORG, DARK), WHT) * (0.94 + 0.16 * n)[:, None]


def clock_(r=5.0):
    """牆上的圓鐘：朝 -y，九點十分"""
    face = lambda R, y, c, layer='gloss': lathe([(0, 0), (R, 0), (R, 0.3), (R * 0.97, 0.36), (0, 0.36)], 44, layer, coat(c, layer)).turn(np.pi / 2, 0).move(0, y, 0)
    g = [face(r, 0.0, '#c9473c'), face(r * 0.88, -0.10, '#fbf6e8')]
    for i in range(12):
        a = i * np.pi / 6
        g.append(slab((-0.10 * r / 5, -0.05, -0.34 * r / 5 * (1.6 if i % 3 == 0 else 1)), (0.10 * r / 5, 0, 0.34 * r / 5 * (1.6 if i % 3 == 0 else 1)), INK, 'gloss', 0.01).move(0, 0, r * 0.74).turn(a, 1).move(0, -0.47, 0))
    for a, l, t in ((np.radians(275), 0.46, 0.17), (np.radians(60), 0.68, 0.12)):
        g.append(slab((-t, -0.05, -0.5), (t, 0, l * r), INK, 'gloss', 0.02).turn(a, 1).move(0, -0.52, 0))
    g.append(orb((0, -0.58, 0), (0.34, 0.12, 0.34), '#d9b45c', 'gloss', 2))
    return join(g).on_vertices()


def board(w=17.0, h=13.0):
    """小黑板：今天的菜單。朝 -y"""
    g = [six(slab((-w / 2, -0.25, -h / 2), (w / 2, 0, h / 2), '#2f3f3a', 'clay', 0.02), 0.3)]
    for lo, hi in (((-w / 2 - 0.7, h / 2 - 0.1), (w / 2 + 0.7, h / 2 + 0.8)), ((-w / 2 - 0.7, -h / 2 - 0.8), (w / 2 + 0.7, -h / 2 + 0.1)), ((-w / 2 - 0.7, -h / 2), (-w / 2 + 0.1, h / 2)), ((w / 2 - 0.1, -h / 2), (w / 2 + 0.7, h / 2))):
        g.append(six(slab((lo[0], -0.7, lo[1]), (hi[0], 0, hi[1]), '#c08a52', 'wood', 0.12), 0.3))
    chalk = coat('#f3efe2', 'clay')
    g += [rig.letters(t, size, 0.0, 0.006, chalk).move(0, -0.30, z).on_vertices() for t, size, z in (('今日早餐', 2.5, 3.9), ('吐司　荷包蛋　鬆餅', 1.45, 0.9), ('壽星加送一塊蛋糕', 1.45, -1.6))]
    g.append(tube(np.array([(x, -0.31, -4.0 + 0.35 * np.sin(x * 1.9)) for x in np.linspace(-6, 6, 25)]), 0.07, 5, 'clay', coat('#f2b5bf', 'clay'), caps='clay', up=(0, 1, 0)).on_vertices())
    return g


def rail(l=26.0):
    """吊櫃底下掛鍋鏟、湯杓、平底鍋的橫桿。朝 -y"""
    g = [bar((-l / 2, -1.0, 0), (l / 2, -1.0, 0), 0.22, '#d9b45c'), *(bar((x, -1.0, 0), (x, 0, 0), 0.2, '#d9b45c') for x in (-l / 2 + 1, 0, l / 2 - 1))]
    hook = lambda x: tube(np.array([(x, -1.0, 0.3), (x, -1.4, 0.1), (x, -1.4, -0.5), (x, -1.1, -0.8)]), 0.08, 6, 'gloss', coat('#d9b45c', 'gloss'), caps='gloss', up=(1, 0, 0))
    for i, x in enumerate(np.linspace(-l / 2 + 2.4, l / 2 - 2.4, 6)):
        g.append(hook(x))
        if i % 3 == 0:
            r = 2.3 - 0.2 * i
            pan = lathe([(0, 0), (r * 0.84, 0), (r, 0.9), (r * 0.95, 0.9), (r * 0.80, 0.14), (0, 0.14)], 30, 'gloss', coat(('#c9773a', '#2f3338')[i > 0], 'gloss'), 40).turn(np.pi / 2, 0)
            g += [pan.move(x, -1.0, -6.4 - r), bar((x, -1.2, -0.7), (x, -1.2, -6.3), 0.24, '#2c2e31')]
        elif i % 3 == 1:
            g += [bar((x, -1.2, -0.7), (x, -1.2, -7.4), 0.20, '#b9804a', 'wood'), orb((x, -1.5, -8.3), (1.0, 0.7, 1.0), '#b9c0c6', 'gloss', 3)]
        else:
            g += [bar((x, -1.2, -0.7), (x, -1.2, -6.4), 0.20, '#b9804a', 'wood'), slab((-1.0, -0.12, -3.0), (1.0, 0.12, 0), '#3a3d42', 'gloss', 0.08).move(x, -1.2, -6.2)]
    return [q.on_vertices() for q in g]


def tidy(g):
    return [q if (q.chart >= 0).any() else q.on_vertices() for q in kit.flat(g)]


def kitchen():
    """整個房間和大件傢俱（不含檯面上的東西）"""
    x0, y0, x1, y1 = ROOM
    a, b, z0, z1 = WINDOW
    g = [*pantry(), *basin()]
    cream = coat('#f3e4bf', 'plaster')

    def wall(long, holes, at, yaw, seed):
        q = rect(0, FLOOR, long, HIGH)
        for h in holes:
            q = q.difference(rect(h[0], h[2], h[1], h[3]))
        w = kit.plate(q, 0, 0.6, 'plaster', cream, scale=3.0)
        w.only(w.n[w.f].mean(1)[:, 1] < -0.5)
        g.append(kit.finer(w, 9.0).project((0, 0, 0), (1, 0, 0), (0, 0, 1), dense=0.16).put(at, yaw))
    wall(x1 - x0, [(a - x0, b - x0, z0, z1)], (x0, y1, 0), 0.0, 1)
    wall(y1 - y0, [], (x0, y0, 0), np.pi / 2, 2)
    wall(y1 - y0, [], (x1, y1, 0), -np.pi / 2, 3)
    wall(x1 - x0, [(24.0, 44.0, FLOOR, 36.0)], (x1, y0, 0), np.pi, 4)
    # 磁磚：窗戶底下和兩旁
    g += [q.put((0, y1, 0)) for q in splash(x0, x1, 0.0, 11.9, seed=5)]
    g += [q.put((x0, 0, 0), np.pi / 2) for q in splash(BAR[2], y1, 0.0, 11.9, seed=6)]
    g += [q.put((0, y1, 0)) for q in sash()]
    # 層板
    for i, (x, z) in enumerate(((-46.5, 17.5), (-46.5, 29.5), (46.5, 17.5), (46.5, 29.5))):
        g += [q.put((x, y1 - 0.05, z)) for q in shelf(25.0, i)]
    # 檯面下面的櫃子（正面朝南、朝東）
    g += [q.put(((BAR[0] + BAR[1]) / 2, BAR[2] + 12.5, FLOOR + 1.6)) for q in cupboard(BAR[1] - BAR[0], -FLOOR - 3.6, 12.0, '#7fb0a5', 1, 1)]
    g += [q.put((BAR[1] - 12.5, (BAR[2] + BAR[3]) / 2, FLOOR + 1.6), np.pi / 2) for q in cupboard(BAR[3] - BAR[2], -FLOOR - 3.6, 12.0, '#7fb0a5', 1, 2)]
    # 對面：一排下櫃和吊櫃、門洞
    for x, w in ((-36.0, 50.0), (50.5, 22.0)):
        g += [q.put((x, y0, FLOOR), np.pi) for q in cupboard(w, 29.0, 18.0, '#f0e3c4', 1, 3)]
        g.append(six(slab((-w / 2 - 0.4, -19.2, 0), (w / 2 + 0.4, 0, 1.4), '#c08a52', 'wood', 0.12), 0.25).put((x, y0, FLOOR + 29.0), np.pi))
        g += [q.put((x, y0, 16.0), np.pi) for q in cupboard(w, 24.0, 11.0, '#7fb0a5', 1, 4)]
        g += [q.put((x + w / 2, y0, 0), np.pi) for q in splash(0.0, w, FLOOR + 30.6, 15.9, seed=8 + int(w), color='#e8c9a0')]
    g += [q.put((x1, 6.0, FLOOR), -np.pi / 2) for q in fridge()]
    g += [clock_(5.2).put((3.0, y0 + 0.4, 27.0), np.pi), *(q.put((3.0, y0 + 0.3, 6.5), np.pi) for q in board()), *(q.put((-36.0, y0 + 0.4, 12.6), np.pi) for q in rail(26.0))]
    g += [stack(3).scale(2.0).move(-54.0, y0 + 10, FLOOR + 30.4), jar(1.9, 5.0, '#d9822b', 'wood', '餅乾', 4).scale(1.7).put((-46.0, y0 + 9, FLOOR + 30.4), np.pi), crock(4).scale(1.5).put((-18.0, y0 + 9, FLOOR + 30.4), np.pi), moka(1.7).put((-27.0, y0 + 9, FLOOR + 30.4), 2.4), bowl(3.4, 2.1, '#c9473c', False).scale(1.6).move(47.0, y0 + 10, FLOOR + 30.4)]
    # 門框
    g += [six(slab((-10.0 - 1.6, -0.7, FLOOR), (-10.0, 0.8, 37.6), '#f7f3e8', bevel=0.15), 0.2).put((28.0, y0, 0), np.pi), six(slab((10.0, -0.7, FLOOR), (11.6, 0.8, 37.6), '#f7f3e8', bevel=0.15), 0.2).put((28.0, y0, 0), np.pi), six(slab((-10.0, -0.7, 36.0), (10.0, 0.8, 37.6), '#f7f3e8', bevel=0.15), 0.2).put((28.0, y0, 0), np.pi)]
    hall = upward(surface(np.stack([*np.meshgrid(np.linspace(16, 40, 3), np.linspace(y0 - 14, y0, 3), indexing='ij'), np.full((3, 3), FLOOR)], -1), 'wood', tint=coat('#a8703f', 'wood')))
    g += [hall.on_vertices(), six(slab((14, y0 - 15, FLOOR), (42, y0 - 14, 40), '#d9c69a', 'plaster', 0.05), 0.15), six(slab((14, y0 - 14, 36.2), (42, y0 - 0.7, 37.5), '#efe6d2', 'plaster', 0.05), 0.15), six(slab((13.6, y0 - 14, FLOOR), (16.2, y0 - 0.7, 37), '#d9c69a', 'plaster', 0.05), 0.15), six(slab((39.8, y0 - 14, FLOOR), (42.4, y0 - 0.7, 37), '#d9c69a', 'plaster', 0.05), 0.15)]
    # 地板：黑白格子
    n = 10.0
    C = [[], []]
    for i in range(int((x1 - x0) / n) + 1):
        for j in range(int((y1 - y0) / n) + 1):
            q = rect(x0 + i * n, y0 + j * n, x0 + (i + 1) * n, y0 + (j + 1) * n).intersection(rect(x0, y0, x1, y1))
            if q.area > 0.5:
                b_ = q.bounds
                C[(i + j) % 2].append(kit.corners((b_[0] + 0.03, b_[1] + 0.03, FLOOR - 0.4), (b_[2] - 0.03, b_[3] - 0.03, FLOOR)))
    for q, c in zip(C, ('#efe6d4', '#5a7a78')):
        g.append(kit.blocks(np.array(q), 0.05, 'gloss', coat(c, 'gloss'), 0, seed=1, skip=(4,)).project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=0.12, fat=0.1))
    top = upward(surface(np.stack([*np.meshgrid(np.linspace(x0, x1, 5), np.linspace(y0, y1, 5), indexing='ij'), np.full((5, 5), HIGH)], -1), 'plaster', tint=coat('#f7f0dd', 'plaster')))
    top.f, top.n = top.f[:, ::-1], -top.n
    g.append(top.on_vertices())
    return tidy(g)


def room_light(stage):
    """大窗透進來的天光、門口的光，加上天花板反射下來的一點點"""
    import bpy
    w = stage.sky((0.42, 0.62, 1.0), (0.92, 0.90, 0.84), 0.9)

    def area(at, turn, size, color, power):
        l = bpy.data.lights.new('area', 'AREA')
        l.shape, l.size, l.size_y, l.color, l.energy = 'RECTANGLE', size[0], size[1], color, power
        o = bpy.data.objects.new('area', l)
        o.location, o.rotation_euler = at, turn
        o.visible_camera = False
        bpy.context.scene.collection.objects.link(o)
    a, b, z0, z1 = WINDOW
    area(((a + b) / 2, ROOM[3] + 0.3, (z0 + z1) / 2), (-np.pi / 2, 0, 0), (b - a, z1 - z0), (0.82, 0.90, 1.0), np.pi * (b - a) * (z1 - z0) * 2.1)
    area((0, -14, HIGH - 0.4), (0, 0, 0), (104, 84), (1.0, 0.94, 0.82), np.pi * 104 * 84 * 0.55)
    return w
