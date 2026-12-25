"""海盜灣的主角：棕櫚樹、螃蟹、大章魚、鯨魚、海螺、大砲、茅草屋、海盜船、沉船、骷髏岩、寶藏。"""
import numpy as np

import kit
import lane
import rig
import sculpt as sc
import town
from kit import Part, V, beam, box, hexa, join, lathe, mesh, rock, smooth, spline, surface, tube, unit
from sculpt import ball, blend, block, carve, chain, cut, dye, limb, weld
from town import GOLD, sweep
from village import Wall, _box_walls

Z = V(0, 0, 1)
PLANK = '#b08a68'     # 曬舊的木頭
DRIFT = '#c9b79c'     # 漂流木
BRASS = '#c98f3a'
ROPE = '#c7a878'
STRAW = '#cfae6c'
SAIL = '#fff6e2'


def up_side(part):
    """薄片的正面朝上"""
    if part.n[:, 2].mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    return part


def both_sides(part, dark=0.62, thick=0.004):
    """薄片的正反兩面。兩面要離開一點點，不然算光的時候會被對方擋住"""
    a, b = part.copy(), part.copy()
    a.p = a.p + a.n * thick / 2
    b.p = b.p - b.n * thick / 2
    b.f, b.n = b.f[:, ::-1], -b.n
    b.tint = b.tint * dark
    return join([a, b])


def eyeball(at, way, r, white='#f4efe2', iris='#16130f', pupil=0.55, squash=(1.0, 1.0), glint=True):
    """眼睛：白色的球，朝 `way` 的那一面有瞳孔和一點反光"""
    way = unit(np.asarray(way, float))
    p, f = kit.ico(2)
    g = [mesh(p * r, f, 'gloss', 180, hexa(white))]
    a = np.linspace(0, 1, 5)
    t = np.linspace(0, 2 * np.pi, 21)
    x = unit(np.cross(way, Z))
    y = np.cross(x, way)
    e = a[:, None] * pupil
    q = (x * (np.cos(t) * squash[0])[None, :, None] + y * (np.sin(t) * squash[1])[None, :, None]) * e[..., None]
    d = unit(way + q)
    s = surface(d * r * 1.012, 'gloss', tint=hexa(iris))
    if (s.n * d.reshape(-1, 3)).sum() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    g.append(s)
    if glint:
        p2, f2 = kit.ico(1)
        g.append(mesh(p2 * r * 0.13 + unit(way + x * -0.22 * pupil / 0.55 + y * 0.30 * pupil / 0.55) * r * 0.99, f2, 'gloss', 180, hexa('#ffffff') * 1.4))
    return join(g).move(*at)


def lid(at, way, r, shut=0.42, tilt=0.0, tint=1.0):
    """眼皮：蓋住眼睛上面 `shut` 這麼多；`tilt` 讓內側或外側低一點"""
    way = unit(np.asarray(way, float))
    x = unit(np.cross(way, Z))
    y = unit(np.cross(x, way) + x * tilt)
    x = unit(np.cross(way, y))
    lo = np.arcsin(np.clip(1 - 2 * shut, -1, 1))
    a, b = np.linspace(-1.75, 1.75, 15), np.linspace(lo, np.pi / 2, 7)
    d = (way * np.cos(a)[:, None] + x * np.sin(a)[:, None])[:, None] * np.cos(b)[None, :, None] + y * np.sin(b)[None, :, None]
    out = surface(d * r, 'clay', tint=tint)
    if (out.n * out.p).sum() < 0:
        out.f, out.n = out.f[:, ::-1], -out.n
    edge = tube(d[:, 0] * r, r * 0.085, 6, 'clay', np.asarray(tint, float) * 0.8, caps=None)
    return join([out, edge]).move(*at)


# ── 棕櫚樹 ──
def frond(long, lift, bend, seed=0, tint='#7fae3e', pairs=14, wide=0.30, far=False):
    """一片棕櫚葉，往 +x 長：中間一根梗，兩邊一片一片往前斜的小葉，越外面越垂"""
    rng = np.random.default_rng(seed)
    k = 6 if far else 11
    t = np.linspace(0, 1, k)
    ang = lift - bend * t ** 1.25
    ds = long / (k - 1)
    rib = np.column_stack([np.r_[0, np.cumsum(np.cos(ang[:-1]) * ds)], np.zeros(k), np.r_[0, np.cumsum(np.sin(ang[:-1]) * ds)]])
    rib[:, 1] = 0.10 * long * rng.normal(0, 0.6) * t**2
    col = hexa(tint) * rng.uniform(0.82, 1.15)
    out = []
    if far:
        for sg in (-1, 1):
            w = long * wide * 0.92 * np.sin(np.pi * (0.08 + 0.90 * t)) ** 0.7
            zig = np.where(np.arange(k) % 2, 1.12, 0.72)
            edge = rib + V(0, sg, 0) * (w * zig)[:, None] - Z * (w * 0.62)[:, None] + V(1, 0, 0) * (w * 0.3)[:, None]
            s = up_side(surface(np.stack([rib, edge], 1), 'leaf', tint=col))
            s.n = unit(s.n + Z * 0.5)
            s.tint *= np.tile([0.66, 1.12], k)[:, None]
            out.append(both_sides(s, 0.5))
        return join(out)
    out.append(tube(rib, np.linspace(long * 0.016, long * 0.004, k), 3, 'leaf', col * [1.35, 1.12, 0.7], caps=None))
    q = np.linspace(0.13, 0.985, pairs)
    at = np.stack([np.interp(q, t, rib[:, i]) for i in range(3)], -1)
    d = unit(np.stack([np.interp(q, t, np.gradient(rib[:, i])) for i in range(3)], -1))
    for sg in (-1, 1):
        l = long * wide * np.sin(np.pi * (0.13 + 0.80 * q)) ** 0.7 * rng.uniform(0.86, 1.12, pairs)
        th = np.radians(64 - 40 * q)[:, None] + rng.normal(0, 0.05, (pairs, 1))
        side = unit(V(0, sg, 0) - d * (d @ V(0, sg, 0))[:, None])
        a = d * np.cos(th) + side * np.sin(th)
        w = (long * 0.034 * (1.12 - 0.45 * q))[:, None]
        l = l[:, None]
        mid, tip = at + a * l * 0.52 + Z * l * 0.05, at + a * l * 0.94 - Z * l * rng.uniform(0.20, 0.40, (pairs, 1))
        P = np.stack([at - d * w * 0.45, at + d * w * 0.45, mid - d * w * 0.62, mid + d * w * 0.62, tip], 1)
        b = np.arange(pairs)[:, None] * 5
        F = np.concatenate([b + [0, 1, 3], b + [0, 3, 2], b + [2, 3, 4]])
        n = unit(np.cross(a, d) * (-sg) + Z * 0.55)
        n = np.where(n[:, 2:3] < 0, -n, n)
        shade = np.array([0.55, 0.60, 1.0, 1.08, 1.30])
        T = np.repeat(col[None] * rng.uniform(0.85, 1.15, (pairs, 1)), 5, 0) * np.tile(shade, pairs)[:, None]
        T[4::5] *= [1.18, 1.06, 0.7]
        s = kit.fix(Part(P.reshape(-1, 3), F, np.repeat(n, 5, 0), np.tile([[0, 0.4], [0.12, 0.4], [0, 0.8], [0.12, 0.8], [0.06, 1.2]], (pairs, 1)) + np.repeat(rng.random((pairs, 2)), 5, 0), 'leaf', T, sway=np.repeat(0.25 + 0.75 * q, 5)))
        out.append(both_sides(s, 0.58))
    return join(out)


def palm(high=5.6, seed=0, lean=0.9, fronds=13, long=2.55, tint='#7fae3e', nuts=4, far=False):
    """棕櫚樹：一節一節、彎彎的樹幹，頂上一圈往下垂的葉子，中間還有幾片直的新葉"""
    rng = np.random.default_rng(seed)
    w = rng.uniform(0, 2 * np.pi)
    d = V(np.cos(w), np.sin(w), 0)
    base = np.array([(0, 0, -0.35), (0, 0, 0.1), *(d * lean * q**1.9 + Z * high * q for q in (0.3, 0.6, 0.85, 1.0))])
    n = 6 if far else int(high / 0.30)
    path = spline(base, n)
    s = np.linspace(0, 1, n)
    r = np.interp(s, [0, 0.08, 0.3, 1.0], [0.27, 0.19, 0.145, 0.105]) * high / 5.6
    if far:
        g = [tube(path, r, 5, 'bark', hexa('#b7a184'), caps=None)]
    else:
        # 每一節下面寬、上面窄
        p2 = np.stack([path[:-1], path[:-1] + (path[1:] - path[:-1]) * 0.96], 1).reshape(-1, 3)
        r2 = np.stack([r[:-1] * 1.10, r[:-1] * 0.90], 1).reshape(-1)
        trunk = tube(p2, r2, 10, 'bark', hexa('#b7a184'), caps=None, seed=seed, bulge=0.05)
        band = np.repeat(np.tile([0.70, 1.12], n - 1), 11)
        trunk.tint *= band[:, None]
        g = [trunk]
    top = path[-1]
    m = fronds if not far else 9
    for i in range(m):
        q = 2 * np.pi * (i * 0.381966) + rng.normal(0, 0.10)
        k = i / (m - 1)               # 0 最外圈、1 最中間
        lift = np.radians(6 + 62 * k ** 1.3) + rng.normal(0, 0.05)
        f = frond(long * high / 5.6 * (1.06 - 0.30 * k) * rng.uniform(0.92, 1.06), lift, np.radians(92 - 26 * k), seed * 57 + i, tint, far=far)
        f.tint *= 0.80 + 0.32 * k
        g.append(f.turn(q).move(*(top + Z * 0.05)))
    if not far:
        g.append(lathe([(0, -0.20), (r[-1] * 1.25, -0.16), (r[-1] * 1.5, 0.02), (r[-1] * 0.9, 0.22), (0, 0.30)], 8, 'bark', hexa('#8c7650')).move(*top))
        p, f = kit.ico(1)
        for i in range(nuts):
            q = 2 * np.pi * i / max(nuts, 1) + rng.uniform(0, 0.8)
            g.append(mesh(p * [0.125, 0.125, 0.15] * high / 5.6, f, 'bark', 180, hexa(('#6f8a35', '#8a6a3c')[i % 2])).move(*(top + V(np.cos(q) * 0.22, np.sin(q) * 0.22, -0.18) * high / 5.6)))
    return join(g).on_vertices()


# ── 螃蟹 ──
def crab(s=1.0, tint='#d2452a', seed=0, big=1):
    """大螃蟹：朝 -y，兩隻眼睛豎起來，一隻螯特別大。站在 z = 0"""
    top, low = hexa(tint), hexa('#f3c489')
    rng = np.random.default_rng(seed)

    def claw(p, sg, k):
        a, b = V(sg * 0.40, -0.16, 0.33), V(sg * 0.74, -0.28, 0.34)
        c = V(sg * 0.74, -0.46, 0.52)
        d = limb(p, a, b, 0.085, 0.080)
        d = weld(d, limb(p, b, c, 0.080, 0.095), 0.06)
        q = c + V(-sg * 0.03, -0.10, 0.13) * k
        d = weld(d, ball(p, q, V(0.17, 0.16, 0.20) * k), 0.06)
        # 往上張開的兩根指頭
        out = [q + V(sg * 0.07, 0, 0.12) * k, q + V(sg * 0.13, -0.05, 0.30) * k, q + V(sg * 0.04, -0.09, 0.45) * k]
        inn = [q + V(-sg * 0.08, 0, 0.12) * k, q + V(-sg * 0.17, -0.05, 0.24) * k, q + V(-sg * 0.13, -0.09, 0.38) * k]
        d = weld(d, chain(p, out, V(0.095, 0.080, 0.040) * k, 0.03), 0.04)
        return weld(d, chain(p, inn, V(0.080, 0.062, 0.036) * k, 0.03), 0.03)

    def body(p):
        d = ball(p, (0, 0.02, 0.36), (0.50, 0.37, 0.235))
        d = weld(d, ball(p, (0, 0.04, 0.27), (0.42, 0.33, 0.16)), 0.08)
        # 殼上的突起和前緣的齒
        for i, x in enumerate((-0.34, -0.17, 0.0, 0.17, 0.34)):
            d = weld(d, ball(p, (x, -0.31 + 0.55 * x * x, 0.40), 0.055), 0.05)
        for x, y in ((-0.2, 0.12), (0.2, 0.12), (0, -0.06), (-0.12, -0.10), (0.12, -0.10), (0, 0.22)):
            d = weld(d, ball(p, (x, y, 0.555), 0.055), 0.06)
        for sg in (-1, 1):
            d = weld(d, limb(p, (sg * 0.13, -0.24, 0.48), (sg * 0.16, -0.30, 0.70), 0.045, 0.040), 0.05)
            d = np.minimum(d, claw(p, sg, 1.42 if sg == big else 0.95))
            for i, y in enumerate((-0.02, 0.12, 0.25)):
                a, b, c = V(sg * 0.40, y, 0.30), V(sg * (0.72 - 0.03 * i), y * 1.7 + 0.03, 0.40), V(sg * (0.92 - 0.05 * i), y * 2.2 + 0.04, 0.03)
                d = weld(d, chain(p, [a, b, c], (0.062, 0.056, 0.036)), 0.03)
        return d

    g = carve(body, (-1.25, -1.05, -0.06), (1.25, 0.75, 1.30), 0.052, 'clay')

    def col(p, n):
        k = smooth(0.20, 0.46, p[:, 2] + 0.12 * n[:, 2])
        c = blend(k, low, top)
        spot = smooth(0.20, 0.34, kit.N0(p + seed * 9.1, 7.0, 2)) * smooth(0.2, 0.7, n[:, 2])
        c = c * (1 - 0.35 * spot)[:, None]
        far = np.abs(p[:, 0]) > 0.46
        tip = np.where(p[:, 0] * big > 0, smooth(0.98, 1.20, p[:, 2]), smooth(0.84, 1.00, p[:, 2])) * far
        c = blend(tip * 0.80, c, hexa('#f6ead2'))
        foot = smooth(0.14, 0.03, p[:, 2])
        return blend(foot * 0.7, c, hexa('#5e2418'))
    parts = [dye(g, col)]
    for sg in (-1, 1):
        parts.append(eyeball((sg * 0.165, -0.315, 0.74), (sg * 0.10, -1, 0.10), 0.088, pupil=0.62))
    return join(parts).on_vertices().scale(s)


def crab_solid(o, s=1.0):
    """身體加上六隻腳站的地方；兩隻螯舉得比球高，不算"""
    q = lane.Solid()
    foot = [(0.955, -0.06), (0.945, 0.10), (0.905, 0.36), (0.855, 0.64), (0.78, 0.66), (0.30, 0.44)]
    ring = np.array([*foot, *[(-x, y) for x, y in foot[::-1]], (-0.52, -0.24), (-0.30, -0.37), (0.0, -0.41), (0.30, -0.37), (0.52, -0.24)]) * s
    rig.prism(q, ring + np.asarray(o, float)[:2], o[2] - 0.1 * s, o[2] + 0.60 * s, 'rail')
    return rig.pack(q)


# ── 大章魚 ──
SQUID = '#a8324a'
BELLY = '#f0b8a0'


def _skin(p, n, k, seed=0):
    """章魚的皮：上面紫紅、下面粉色，散著淡色的斑點"""
    base = blend(smooth(-0.55, 0.35, k), hexa(BELLY), hexa(SQUID))
    spots = smooth(0.16, 0.30, kit.N0(p + seed * 5.3, 1.5, 2)) * smooth(-0.2, 0.3, k)
    base = blend(spots * 0.55, base, hexa('#d96a62'))
    dark = smooth(0.10, 0.45, kit.N0(p + 40 + seed, 0.7, 2)) * smooth(0, 0.5, k)
    return base * (1 - 0.38 * dark)[:, None]


def octopus():
    """章魚的頭：泡在水裡，水面在 z = 0，臉朝 -y"""
    def body(p):
        d = ball(p, (0, 0.75, 3.1), (1.95, 2.15, 2.15))
        d = weld(d, ball(p, (0, 0.1, 1.35), (1.62, 1.50, 1.45)), 0.7)
        d = weld(d, ball(p, (0, 1.6, 3.9), (1.2, 1.35, 1.3)), 0.7)
        for i in range(8):
            q = 2 * np.pi * (i + 0.5) / 8
            e = V(np.cos(q), np.sin(q), 0)
            d = weld(d, chain(p, [V(0, 0.1, 0.7) + e * 0.8, V(0, 0.1, 0.1) + e * 2.1, V(0, 0.1, -0.7) + e * 3.3], (0.72, 0.52, 0.40), 0.2), 0.5)
        for sg in (-1, 1):
            # 眼睛周圍鼓起來，上面一道眉骨
            d = weld(d, ball(p, (sg * 1.10, -0.92, 2.05), (0.66, 0.60, 0.62)), 0.30)
            d = weld(d, limb(p, (sg * 0.55, -1.22, 2.42), (sg * 1.45, -1.00, 2.66), 0.20, 0.18), 0.45)
        # 吸水管
        d = weld(d, limb(p, (1.45, 0.3, 0.95), (2.35, -0.55, 1.30), 0.46, 0.38), 0.25)
        d = cut(d, ball(p, (2.75, -0.95, 1.48), 0.40), 0.12)
        # 頭上的小疙瘩
        return d - 0.05 * smooth(0.10, 0.45, kit.N0(p, 1.5, 2)) - 0.03 * kit.N0(p, 0.5, 2)
    g = carve(body, (-4.0, -3.6, -0.5), (4.0, 4.2, 5.7), 0.19, 'clay')
    g = dye(g, lambda p, n: _skin(p, n, n[:, 2] * 0.5 + smooth(-0.2, 1.2, p[:, 2]) * 0.8 - 0.2))
    parts = [g]
    for sg in (-1, 1):
        at, way = (sg * 1.20, -1.24, 2.04), (sg * 0.30, -1, 0.02)
        parts.append(eyeball(at, way, 0.44, '#f2cf72', pupil=0.62, squash=(1.15, 0.50)))
        parts.append(lid(at, way, 0.475, 0.40, -sg * 0.34, hexa(SQUID) * 0.75))
        parts.append(lid(at, way, 0.470, 0.16, -sg * 0.2, hexa('#c4545c')).turn(np.pi, unit(np.asarray(way, float)), at))
    return join(parts).on_vertices()


def tentacle(path, r0=0.36, r1=0.06, under=(0, 0, -1), sides=14, seed=0, cups=0.30):
    """一條觸手：越來越細，`under` 那一側有兩排吸盤"""
    path = np.asarray(path, float)
    k = len(path)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    r = r0 + (r1 - r0) * (s / s[-1]) ** 0.85
    d = unit(np.gradient(path, axis=0))
    u = np.asarray(under, float) * np.ones((k, 3))
    u = unit(u - d * (u * d).sum(-1, keepdims=True))
    x = np.cross(d, u)
    a = np.linspace(0, 2 * np.pi, sides + 1)
    n = x[:, None] * np.sin(a)[None, :, None] - u[:, None] * np.cos(a)[None, :, None]          # a = 0 是背面
    flat = 1 - 0.14 * smooth(0.55, 1.0, -np.cos(a))                                               # 有吸盤的那面平一點
    wave = 1 + 0.035 * np.sin(s * 9)[:, None]
    p = path[:, None] + n * (r[:, None] * flat[None] * wave)[..., None]
    g = surface(p, 'clay')
    if (g.n * n.reshape(-1, 3)).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.tint = _skin(g.p, g.n, np.tile(np.cos(a), k) * 0.8, seed)
    out = [g]
    tip = kit.ico(1)
    out.append(mesh(tip[0] * r1 + path[-1], tip[1], 'clay', 180, hexa(SQUID)))
    q = cups * 0.5
    i = 0
    while q < s[-1] - 0.12:
        at = np.array([np.interp(q, s, path[:, j]) for j in range(3)])
        rr = float(np.interp(q, s, r))
        dd, uu, xx = (unit(np.array([np.interp(q, s, m[:, j]) for j in range(3)])) for m in (d, u, x))
        for sg in (-1, 1):
            e = unit(uu + xx * sg * 0.62)
            c = lathe([(rr * 0.30, 0.0), (rr * 0.33, rr * 0.13), (rr * 0.24, rr * 0.19), (rr * 0.12, rr * 0.08), (0.0, rr * 0.06)], 9, 'gloss', hexa('#f8d9c6'))
            c.tint[c.p[:, 2] < rr * 0.1] *= 0.72
            m = np.column_stack([unit(np.cross(dd, e)), dd, e])
            c.p, c.n = c.p @ m.T, c.n @ m.T
            out.append(kit.fix(c).move(*(at + e * rr * 0.90 + dd * sg * cups * 0.12)))
        q += max(rr * 0.92, 0.10)
        i += 1
    return join(out).on_vertices()


# ── 鯨魚 ──
WHALE = '#33678f'


def _whale(p):
    d = ball(p, (0, 4.6, 0.55), (3.45, 5.8, 2.95))
    d = weld(d, ball(p, (0, 1.6, 0.85), (3.35, 3.3, 2.75)), 0.8)
    d = weld(d, chain(p, [V(0, 8.0, 0.4), V(0, 11.2, 0.2), V(0, 13.4, 1.0), V(0, 14.6, 2.3)], (1.75, 0.95, 0.52, 0.40), 0.5), 1.0)
    for sg in (-1, 1):
        # 尾巴的兩片
        w = p - V(0, 14.9, 2.75)
        q = np.column_stack([w[:, 0] * sg, w[:, 1] - 0.28 * np.abs(w[:, 0]) ** 1.25 * 0.6, w[:, 2] - 0.20 * np.abs(w[:, 0])])
        d = weld(d, ball(q, (1.15, 0.05, 0.0), (1.55, 0.74, 0.27)), 0.35)
        # 胸鰭：貼著水面往後
        f = p - V(sg * 3.15, 4.0, 0.15)
        f = np.column_stack([f[:, 0] * sg, f[:, 1], f[:, 2] + 0.10 * f[:, 0]])
        d = weld(d, ball(f @ kit.rot(-0.55), (1.35, 0, 0), (1.85, 0.76, 0.31)), 0.35)
    # 嘴：往裡面挖一個大洞，嘴角往上翹
    lift = 0.10 * np.abs(p[:, 0]) ** 1.6
    m = np.column_stack([p[:, 0], p[:, 1], p[:, 2] - lift * smooth(3.0, -1.0, p[:, 1])])
    d = cut(d, ball(m, (0, -0.9, 1.32), (2.85, 3.9, 0.98)), 0.40)
    # 下巴的皺褶
    fold = smooth(0.75, 0.25, p[:, 2]) * smooth(6.5, 3.0, p[:, 1])
    d = d + 0.055 * fold * np.cos(p[:, 0] * 2 * np.pi / 0.52)
    # 噴水孔
    d = weld(d, ball(p, (0, 3.5, 3.42), (0.62, 0.72, 0.30)), 0.25)
    d = cut(d, ball(p, (0, 3.5, 3.85), (0.30, 0.38, 0.42)), 0.08)
    # 眼窩
    for sg in (-1, 1):
        d = weld(d, ball(p, (sg * 3.14, 0.85, 1.72), (0.36, 0.50, 0.44)), 0.22)
        d = cut(d, ball(p, (sg * 3.50, 0.70, 1.74), 0.27), 0.06)
    return d + 0.02 * kit.N0(p, 0.8, 2)


def whale_solid(step=0.5):
    """碰撞用：只要嘴巴附近"""
    return sc.nets(_whale, (-4.2, -3.4, -0.3), (4.2, 5.4, 4.6), step)


def whale():
    """浮在水面的鯨魚，嘴巴張開朝 -y、身體往 +y。水面在 z = 0，嘴巴裡的地板在 z = 0.55"""
    shape = _whale
    g = carve(shape, (-6.0, -3.2, -0.45), (6.0, 17.0, 4.4), 0.21, 'clay')

    def col(p, n):
        edge = 0.72 + 0.35 * kit.N0(p, 0.35, 2) + 0.06 * np.maximum(p[:, 1] - 4, 0)
        k = smooth(edge - 0.18, edge + 0.30, p[:, 2] + 0.45 * n[:, 2] * (p[:, 1] > 2.5))
        c = blend(k, hexa('#e6ebe6'), hexa(WHALE))
        fold = smooth(0.75, 0.25, p[:, 2]) * smooth(6.5, 3.0, p[:, 1])
        c = c * (1 - 0.34 * fold * smooth(0.55, 1.0, np.cos(p[:, 0] * 2 * np.pi / 0.52)))[:, None]
        spot = smooth(0.20, 0.32, kit.N0(p + 11, 1.6, 2)) * k
        c = blend(spot * 0.35, c, hexa('#6fa3c4'))
        c = c * (1 - 0.30 * smooth(0.0, 0.6, kit.N0(p + 70, 0.30, 2)) * k)[:, None]
        # 嘴巴裡面是粉紅色
        m = p - V(0, -0.9, 1.32)
        lift = 0.10 * np.abs(p[:, 0]) ** 1.6 * smooth(3.0, -1.0, p[:, 1])
        inside = np.linalg.norm(np.column_stack([m[:, 0], m[:, 1], m[:, 2] - lift]) / [2.85, 3.9, 0.98], axis=1) < 1.05
        deep = smooth(-1.6, 2.6, p[:, 1])
        return np.where(inside[:, None], blend(deep, hexa('#d9787c'), hexa('#4a1420')), c)
    g = dye(g, col)
    parts = [g]
    for sg in (-1, 1):
        parts.append(eyeball((sg * 3.27, 0.76, 1.74), (sg * 1.0, -0.75, 0.05), 0.25, pupil=0.66))
    # 鯨鬚：上顎一排梳子
    a = np.linspace(-0.92, 0.92, 30)
    for i, q in enumerate(a):
        x, y = 2.62 * np.sin(q), 1.60 - 2.72 * np.cos(q)
        top = 1.34 + 0.98 * np.sqrt(max(1 - (x / 2.85) ** 2 - ((y + 0.9) / 3.9) ** 2, 0)) + 0.10 * abs(x) ** 1.6 * float(smooth(3.0, -1.0, y))
        l = 0.56 + 0.06 * np.sin(i * 2.4)
        n = unit(V(np.sin(q) * 0.6, -np.cos(q), 0))
        t = V(-n[1], n[0], 0)
        c = V(x, y, top)
        pts = np.array([c - t * 0.075 + Z * 0.15, c + t * 0.075 + Z * 0.15, c + t * 0.03 - Z * l, c - t * 0.03 - Z * l])
        s = Part(pts, [[0, 1, 2, 3]], np.tile(n, (4, 1)), pts[:, [0, 2]], 'gloss', hexa('#e9dcb8'))
        s.tint[2:] *= 0.75
        parts.append(both_sides(kit.fix(s), 0.8))
    # 背上的藤壺
    rng = np.random.default_rng(3)
    for _ in range(26):
        x, y = rng.normal(0.9, 0.7), rng.uniform(0.2, 7.5)
        top = np.array([[x, y, z] for z in np.linspace(4.2, 1.5, 28)])
        dd = shape(top)
        if (dd < 0).any():
            z = top[np.argmax(dd < 0), 2]
            r = rng.uniform(0.05, 0.11)
            parts.append(lathe([(r, -0.02), (r * 0.62, r * 0.9), (r * 0.40, r * 0.85), (0, r * 0.3)], 7, 'clay', hexa('#e4ddcb') * rng.uniform(0.75, 1.0)).turn(rng.normal(0, 0.2), 0).move(x, y, z))
    return join(parts).on_vertices()


# ── 海螺 ──
def conch(s=1.0, turns=4.6, step=0.09, seed=0):
    """大海螺：側躺在沙灘上，塔尖朝 -x、開口朝 -y，開口的下緣在原點"""
    n = int(turns * 15)
    th = np.linspace(0, turns * 2 * np.pi, n)
    k = 1.74 ** (th / (2 * np.pi) - turns)
    q = th - th[-1] - 0.25                               # 最後一圈的管口在前面、偏下
    R, r = 0.46 * k, 0.60 * k
    mid = np.column_stack([-2.25 * (1 - k), -R * np.cos(q), R * np.sin(q)])
    out = np.column_stack([0 * q, -np.cos(q), np.sin(q)])
    ring = np.linspace(0, 2 * np.pi, 25)
    lip = np.column_stack([0.20 + 0.95 * np.cos(ring), -0.90 - 0.10 * np.sin(ring), -0.02 + 0.60 * np.sin(ring) + 0.10 * np.cos(ring)])
    hollow = lambda p: ball((p - V(0.20, -1.22, -0.02)) @ kit.rot(0.10, 1).T, (0, 0, 0), (0.86, 1.22, 0.50))

    def fn(p):
        d = None
        for i in range(n):
            e = np.linalg.norm(p - mid[i], axis=-1) - r[i]
            d = e if d is None else weld(d, e, 0.10 * max(k[i], 0.25))
        d = weld(d, limb(p, (0.45, 0.0, -0.05), (2.05, -0.20, -0.42), 0.72, 0.17), 0.35)
        # 開口往外張：身體長出一圈喇叭
        d = weld(d, np.maximum(ball(p, (0.20, -0.62, -0.02), (1.12, 0.95, 0.76)), -0.93 - p[:, 1]), 0.25)
        for i in range(n - 1, 14, -2):
            if k[i] < 0.55 or i % 4 != (n - 1) % 4:
                continue
            base = mid[i] + V(-0.20 * k[i], 0, 0)
            d = weld(d, limb(p, base + out[i] * r[i] * 0.72, base + out[i] * r[i] * 1.46 + V(-0.22 * k[i], 0, 0), 0.25 * k[i], 0.09 * k[i]), 0.16 * k[i])
        d = weld(d, chain(p, lip, 0.15), 0.18)
        return cut(d, hollow(p), 0.10)
    g = carve(fn, (-2.7, -1.6, -1.35), (2.4, 1.35, 1.45), step, 'gloss')

    def paint(p, nn):
        a = np.arctan2(p[:, 2], -p[:, 1])
        wave = 0.5 + 0.5 * np.sin(a * 7 + p[:, 0] * 3.4 + 2.2 * kit.N0(p + seed * 3.3, 1.1, 2))
        c = blend(0.75 * smooth(0.55, 0.85, wave), hexa('#f6e8cf'), hexa('#cf8f5c'))
        c = c * (0.86 + 0.14 * np.sin(p[:, 0] * 26 + 1.5 * kit.N0(p, 0.8, 2)))[:, None] ** 0.6
        near = smooth(0.16, 0.0, hollow(p))
        inner = blend(smooth(-1.05, -0.15, p[:, 1]), hexa('#f7b49c'), hexa('#8e3a44'))
        return c * (1 - near)[:, None] + inner * near[:, None]
    dye(g, paint)
    return g.move(-0.20, 1.02, 0.74).on_vertices().scale(s)


# ── 大砲 ──
def _bronze(part, seed=0, tint=BRASS):
    """銅：凹的地方發綠"""
    old = smooth(0.05, 0.40, kit.N0(part.p + seed * 3.1, 1.6, 3))
    part.tint = part.tint * blend(old * 0.75, hexa(tint) * 0.80, hexa('#5f9384') * 0.85)
    return part


BARREL = [(0.0, -0.62), (0.13, -0.60), (0.20, -0.50), (0.20, -0.38), (0.12, -0.28), (0.13, -0.20), (0.42, -0.16), (0.72, -0.06), (0.80, 0.06), (0.80, 0.18), (0.74, 0.22), (0.74, 1.05),
          (0.79, 1.08), (0.79, 1.22), (0.73, 1.26), (0.66, 2.35), (0.71, 2.38), (0.71, 2.50), (0.65, 2.54), (0.585, 3.72), (0.63, 3.76), (0.64, 3.84), (0.60, 3.90), (0.66, 4.10), (0.72, 4.22), (0.70, 4.30), (0.52, 4.32), (0.46, 4.26), (0.45, 2.6)]


def cannon(lift=0.62):
    """大砲：砲口朝 +y、往上抬 `lift` 弧度；砲架站在 z = 0，轉軸在原點"""
    from shapely.geometry import Polygon
    b = lathe(BARREL, 30, 'metal', 1.0, 35)
    b = _bronze(b)
    b.tint[(b.p[:, 2] > 2.5) & (np.hypot(b.p[:, 0], b.p[:, 1]) < 0.47)] *= 0.10
    g = [b]
    for z in (1.15, 2.44):
        a = np.linspace(0, 2 * np.pi, 31)
        r = 0.80 if z < 2 else 0.72
        g.append(_bronze(tube(np.column_stack([np.cos(a) * r, np.sin(a) * r, np.full(31, z)]), 0.035, 6, 'metal', 1.35, caps=None), 2))
    # 砲耳、火門
    g.append(_bronze(tube(np.array([(-1.06, 0, 1.55), (1.06, 0, 1.55)]), 0.17, 14, 'metal', 1.1, caps='metal'), 3))
    g.append(tube(np.array([(0, 0.70, 0.45), (0, 0.86, 0.45)]), 0.05, 8, 'metal', 0.5))
    g.append(tube(spline(np.array([(0, 0.84, 0.45), (0.04, 0.98, 0.40), (-0.03, 1.10, 0.30), (0.05, 1.18, 0.34)]), 7), 0.022, 5, 'cloth', hexa(ROPE), caps='cloth'))
    barrel = join(g).move(0, 0, -1.55).turn(lift - np.pi / 2, 0).move(0, 0.05, 1.62)
    # 砲架：兩片階梯形的木板
    out = Polygon([(-2.05, 0.42), (-2.05, 0.86), (-1.55, 0.86), (-1.55, 1.14), (-1.05, 1.14), (-1.05, 1.42), (-0.52, 1.42), (-0.52, 1.62), (0.62, 1.62), (0.74, 1.50), (0.98, 0.42), (0.62, 0.42), (0.40, 0.60), (-0.9, 0.60), (-1.2, 0.42)])
    body = []
    c = '#a4492f'
    for sg in (-1, 1):
        p = kit.plate(out, -0.11, 0.11, 'wood', hexa(c)).turn(np.pi / 2).move(sg * 0.93, 0, 0)
        body.append(p)
        for y, z in ((-1.8, 0.64), (-0.8, 1.10), (0.3, 1.1), (0.72, 0.62)):
            body.append(lathe([(0.0, 0.0), (0.07, 0.0), (0.06, 0.04), (0, 0.055)], 9, 'metal', 0.5).turn(np.pi / 2 * sg, 1).move(sg * 1.04, y, z))
        body.append(sweep(np.array([(sg * 0.93, -0.52, 1.66), (sg * 0.93, -0.18, 1.67), (sg * 0.93, 0.05, 1.86), (sg * 0.93, 0.28, 1.67), (sg * 0.93, 0.62, 1.66)]), 0.26, 0.05, 'metal', 0.45))
        for y in (-1.55, 0.55):
            body.append(lathe([(0.0, -0.12), (0.44, -0.12), (0.47, -0.08), (0.47, 0.08), (0.44, 0.12), (0, 0.12)], 22, 'wood', hexa('#8a5a3a'), 40).turn(np.pi / 2, 1).move(sg * 1.26, y, 0.47))
            body.append(lathe([(0.0, 0.0), (0.15, 0.0), (0.13, 0.05), (0, 0.06)], 12, 'metal', 0.55).turn(np.pi / 2 * sg, 1).move(sg * 1.38, y, 0.47))
    for y in (-1.55, 0.55):
        body.append(beam((-1.35, y, 0.47), (1.35, y, 0.47), 0.20, 0.22, seed=int(y * 7) % 50, base='#8a5a3a'))
    body.append(box((-0.86, -1.9, 0.62), (0.86, 0.5, 0.74), 'wood', hexa('#8f5a3c'), 0.02))
    body.append(box((-0.34, -1.7, 0.74), (0.34, -0.75, 1.0), 'wood', hexa('#7a4a30'), 0.03))
    for sg in (-1, 1):
        body.append(coil((sg * 0.62, -1.35, 0.74), 0.17, 3, 0.035, int(sg + 5)))
    return join([barrel, *body]).on_vertices()


def muzzle(lift=0.62):
    """砲口的中心（砲架座標）"""
    return V(0, 0.05, 1.62) + V(0, np.cos(lift), np.sin(lift)) * (4.30 - 1.55)


def turntable(r=2.35):
    """砲底下會跟著轉的木盤"""
    g = [lathe([(r, -0.10), (r, 0.06), (r - 0.06, 0.10), (0, 0.10)], 40, 'wood', hexa('#9a6b48'), 40)]
    top = surface(np.array([[(np.cos(a) * q, np.sin(a) * q, 0.104) for a in np.linspace(0, 2 * np.pi, 41)] for q in np.linspace(0.02, r - 0.07, 4)]), 'wood')
    up_side(top).uv = top.p[:, :2] / kit.REPEAT['wood']
    top.tint = blend(np.abs(np.sin(top.p[:, 0] * 7.0)) * 0.3, hexa('#a87850'), hexa('#7d5436'))
    a = np.linspace(0, 2 * np.pi, 41)
    g += [top, tube(np.column_stack([np.cos(a) * (r - 0.03), np.sin(a) * (r - 0.03), np.full(41, 0.10)]), 0.045, 6, 'metal', 0.5, caps=None)]
    for i in range(12):
        q = i * np.pi / 6
        g.append(lathe([(0, 0), (0.05, 0), (0.04, 0.03), (0, 0.04)], 7, 'metal', 0.7).move(np.cos(q) * (r - 0.2), np.sin(q) * (r - 0.2), 0.104))
    return join(g).on_vertices()


def coil(at, r=0.3, rows=4, thick=0.05, seed=0):
    """一盤繩子"""
    a = np.linspace(0, rows * 2 * np.pi, rows * 16 + 1)
    q = r * (1 - 0.10 * np.sin(a * 0.31 + seed))
    p = np.column_stack([np.cos(a) * q, np.sin(a) * q, thick + a / (2 * np.pi) * thick * 1.7])
    return tube(p, thick, 6, 'cloth', hexa(ROPE), caps='cloth', twist=6).move(*at)


def shot_pile(r=0.24, n=3, seed=0):
    """砲彈堆成金字塔"""
    g = []
    p, f = kit.ico(2)
    for k in range(n):
        m = n - k
        for i in range(m):
            for j in range(m):
                g.append(mesh(p * r, f, 'metal', 180, 0.42 + 0.05 * ((i * 3 + j + k) % 3)).move((i - (m - 1) / 2) * r * 2, (j - (m - 1) / 2) * r * 2, r + k * r * 1.42))
    a = n * r + 0.02
    for x0, y0, x1, y1 in ((-a, -a, a, -a), (a, -a, a, a), (a, a, -a, a), (-a, a, -a, -a)):
        g.append(beam((x0, y0, 0.05), (x1, y1, 0.05), 0.09, 0.10, seed=seed + int(x0 * 3 + y0), base=PLANK))
    return join(g).on_vertices()


# ── 寶藏 ──
def coin(r=0.085):
    return lathe([(r, 0.0), (r, r * 0.20), (r * 0.80, r * 0.22), (r * 0.76, r * 0.16), (0, r * 0.16)], 10, 'gloss', hexa(GOLD) * [1.05, 0.95, 0.75], 30)


def mound(r=1.0, high=0.5, seed=0, layer='gloss'):
    """金幣堆底下的那一坨。回傳（零件, 坡度, 凹凸）"""
    t, a = np.linspace(0, 1, 9), np.linspace(0, 2 * np.pi, 25)
    lump = lambda x, y: 1 + 0.22 * kit.N0(np.stack([x, y], -1) / r + seed * 3.3, 1.3, 2)
    hill = lambda q: high * (1 - q**1.5) ** 1.1
    x, y = r * t[:, None] * np.cos(a), r * t[:, None] * np.sin(a)
    z = hill(np.minimum(np.hypot(x, y) / r, 1)) * lump(x, y) - 0.03
    return up_side(surface(np.stack([x, y, z], -1), layer, tint=hexa('#b57a22'))), hill, lump


def hoard(r=1.0, high=0.5, seed=0, n=70, gems=5, layer='gloss'):
    """一堆金幣，插著寶石、杯子"""
    rng = np.random.default_rng(seed)
    base, hill, lump = mound(r, high, seed, layer)
    base.tint *= (0.75 + 0.5 * kit.N0(base.p, 6, 2))[:, None]
    g = [base]
    c = coin()
    for i in range(n):
        q, b = np.sqrt(rng.random()) * 1.10, rng.uniform(0, 2 * np.pi)
        px, py = r * q * np.cos(b), r * q * np.sin(b)
        pz = (hill(min(q, 1.0)) * lump(np.array([px]), np.array([py]))[0]) if q < 1 else 0.0
        tilt = rng.normal(0, 0.35) + (0.5 * high / r if q < 1 else 0)
        k = c.copy().scale(rng.uniform(0.85, 1.2) * (1 if r > 0.5 else 0.8)).turn(tilt, V(-np.sin(b), np.cos(b), 0))
        k.tint *= rng.uniform(0.85, 1.25)
        g.append(k.move(px, py, pz - 0.015))
    for i in range(gems):
        q, b = rng.uniform(0.1, 0.85), rng.uniform(0, 2 * np.pi)
        s = rng.uniform(0.07, 0.12)
        px, py = r * q * np.cos(b), r * q * np.sin(b)
        z0 = hill(q) * lump(np.array([px]), np.array([py]))[0]
        g.append(town.facets([(0.0, -1.0), (0.95, 0.05), (0.62, 0.42), (0, 0.42)], 6, 'gloss', hexa(('#c3263c', '#1f9a62', '#2b62c8', '#8b36b0')[i % 4]) * 1.1).scale(s).turn(rng.normal(0, 0.5), 0).move(px, py, z0 + s * 0.4))
    return join(g).on_vertices()


def chest(s=1.0, open_=1.9, seed=0):
    """寶箱：弧形的蓋子往後掀開，裡面滿滿的金幣。正面朝 -y"""
    L, D, H, r = 1.25, 0.80, 0.52, 0.40
    g = []
    rng = np.random.default_rng(seed)
    c = hexa('#8a4f2e')
    for i in range(4):
        z0, z1 = H * i / 4 + 0.004, H * (i + 1) / 4 - 0.004
        for y in (-D / 2, D / 2 - 0.05):
            g.append(box((-L / 2, y, z0), (L / 2, y + 0.05, z1), 'wood', c * rng.uniform(0.85, 1.15), 0.008, seed=i))
        for x in (-L / 2, L / 2 - 0.05):
            g.append(box((x, -D / 2 + 0.03, z0), (x + 0.05, D / 2 - 0.03, z1), 'wood', c * rng.uniform(0.85, 1.15), 0.008, seed=i + 9))
    lidp = []
    a = np.linspace(0, np.pi, 8)
    for i in range(7):
        q = np.array([[(x, -np.cos(b) * D / 2, np.sin(b) * r) for b in (a[i] + 0.012, a[i + 1] - 0.012)] for x in (-L / 2, L / 2)])
        k = surface(q, 'wood', tint=c * rng.uniform(0.85, 1.15))
        if k.n[:, 2].mean() * 1.0 + (k.n[:, 1] * k.p[:, 1]).mean() < 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        lidp.append(both_sides(k, 0.45))
    for x in (-L / 2, L / 2):
        b = np.linspace(0, np.pi, 13)
        pts = np.vstack([[(x, 0, 0)], np.column_stack([np.full(13, x), -np.cos(b) * D / 2, np.sin(b) * r])])
        k = Part(pts, [[0, i + 1, i + 2] for i in range(12)], np.tile(V(np.sign(x), 0, 0), (14, 1)), pts[:, 1:] / 1.7, 'wood', c * 0.9)
        lidp.append(both_sides(kit.fix(k), 0.6))
    band = lambda x: tube(np.column_stack([np.full(13, x), -np.cos(np.linspace(0, np.pi, 13)) * (D / 2 + 0.008), np.sin(np.linspace(0, np.pi, 13)) * (r + 0.008)]), 0.03, 6, 'metal', hexa(BRASS) * 1.5, caps='metal')
    for x in (-L * 0.36, 0, L * 0.36):
        lidp.append(band(x))
        for y in (-D / 2 - 0.006, D / 2 + 0.006):
            g.append(box((x - 0.035, y - 0.012, 0), (x + 0.035, y + 0.012, H), 'metal', hexa(BRASS) * 1.4, 0.004))
    lidp = join(lidp).move(0, -D / 2, 0).turn(-open_, 0).move(0, D / 2, H)
    g += [lidp, box((-0.10, -D / 2 - 0.045, H - 0.20), (0.10, -D / 2 - 0.01, H - 0.02), 'metal', hexa(BRASS) * 1.7, 0.012), box((-0.018, -D / 2 - 0.055, H - 0.15), (0.018, -D / 2 - 0.044, H - 0.07), 'cloth', 0.05)]
    for x in (-L / 2 - 0.01, L / 2 + 0.01):
        for y in (-D / 2, D / 2):
            g.append(box((x - 0.018, y - 0.03, 0), (x + 0.018, y + 0.03, H), 'metal', hexa(BRASS) * 1.4, 0.004))
    g.append(hoard(0.62, 0.30, seed + 3, 34, 3).scale((0.92, 0.58, 1.0)).move(0, 0, H - 0.10))
    return join(g).on_vertices().scale(s)


# ── 茅草屋 ──
def thatch(o, x, y, long, deep, rise, seed=0, tint=STRAW, row=0.40, hip=(0.0, 0.0), over=0.16):
    """一面棕櫚葉屋頂：一撮一撮往下垂，一排蓋著一排。`o`：屋簷左端（從外面看），`x` 往右、`y` 往屋脊"""
    o, x, y = V(*o), unit(np.asarray(x, float)), unit(np.asarray(y, float))
    rng = np.random.default_rng(seed)
    up = unit(y * deep + Z * rise)
    n = unit(np.cross(x, up))
    n = n if n[2] > 0 else -n
    slope = np.hypot(deep, rise)
    rows = int(np.ceil(slope / row))
    row = slope / rows
    P, F, T, U, k = [], [], [], [], 0
    base = hexa(tint)
    for r in range(rows):
        s0, s1 = r * row - over * (1.5 if r == 0 else 1.0), min((r + 1.55) * row, slope + 0.04)
        f = (r * row) / slope
        a, b = hip[0] * f - 0.06, long - hip[1] * f + 0.06
        m = max(2, int((b - a) / 0.165))
        q = a + (np.arange(m) + rng.uniform(0.2, 0.8, m)) * (b - a) / m
        for u in q:
            w, l = rng.uniform(0.105, 0.15), rng.uniform(-0.10, 0.10)
            lean = rng.normal(0, 0.05)
            z0, z1 = rng.uniform(0.075, 0.13), 0.015
            c = lambda uu, ss, zz: o + x * uu + up * ss + n * zz
            P += [c(u - w * 0.8, s1, z1), c(u + w * 0.8, s1, z1), c(u + w + lean, s0 + 0.13 + l, z0), c(u + lean * 1.4, s0 + l, z0 - 0.025), c(u - w + lean, s0 + 0.13 + l, z0)]
            F += [[k, k + 4, k + 2], [k, k + 2, k + 1], [k + 4, k + 3, k + 2]]
            col = base * rng.uniform(0.72, 1.18) * (1 + rng.normal(0, 0.04, 3))
            T += [col * 0.50, col * 0.50, col * 1.08, col * 1.18, col * 1.08]
            v = rng.random(2)
            U += [v + [0, 0], v + [0, 0.3], v + [0.7, 0.3], v + [0.85, 0.15], v + [0.7, 0]]
            k += 5
    tufts = kit.fix(Part(np.array(P), F, np.tile(n, (k, 1)), np.array(U), 'leaf', np.array(T)))
    tufts.n = unit(tufts.n + 0.25 * np.random.default_rng(seed).normal(size=tufts.n.shape))
    a0, b0 = o, o + x * long
    a1, b1 = o + x * hip[0] + up * slope, o + x * (long - hip[1]) + up * slope
    under = surface(np.array([[a0, a0 + (b0 - a0) / 2, b0], [a1, a1 + (b1 - a1) / 2, b1]]), 'leaf', tint=base * 0.45)
    if (under.n @ n).mean() < 0:
        under.f, under.n = under.f[:, ::-1], -under.n
    return [tufts, both_sides(under, 0.7)]


def straw_ridge(a, b, seed=0, tint=STRAW):
    """屋脊：捆起來的一束草"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    n = max(3, int(np.linalg.norm(b - a) / 0.5))
    p = a + (b - a) * np.linspace(0, 1, n)[:, None]
    g = [tube(p, 0.13, 8, 'leaf', hexa(tint) * 0.85, caps='leaf', seed=seed, bulge=0.12)]
    d = unit(b - a)
    for i in range(1, n - 1):
        g.append(tube(np.array([p[i] - d * 0.03, p[i] + d * 0.03]), 0.145, 8, 'cloth', hexa(ROPE) * 0.8, caps=None))
    return g


def hut(L=4.6, D=3.8, high=2.3, stilts=1.0, seed=0, paint='#6aa39a', sign=None, tint=STRAW, porch=1.1, pitch=44):
    """茅草屋：立在木樁上，木板牆漆過又褪色，前面（-y）有平台。地板在 z = stilts"""
    rng = np.random.default_rng(seed)
    g = []
    z0 = stilts
    a, b = L / 2, D / 2
    wood = '#a98566'
    # 地板和木樁
    for i, y in enumerate(np.arange(-b - porch, b, 0.30)):
        g.append(beam((-a - 0.25, y + 0.15, z0 - 0.04), (a + 0.25, y + 0.15, z0 - 0.04), 0.28, 0.07, seed=seed * 7 + i, base=wood, cuts=2))
    for x in (-a - 0.05, 0, a + 0.05):
        for y in (-b - porch + 0.15, -b + 0.1, b - 0.1):
            g.append(tube(np.array([(x + rng.normal(0, 0.05), y, -2.2), (x, y, z0 - 0.06)]), 0.12, 8, 'bark', hexa(DRIFT) * 0.85))
        g.append(beam((x, -b - porch, z0 - 0.17), (x, b, z0 - 0.17), 0.14, 0.17, seed=seed + int(x * 3) % 40, base=wood, cuts=2))
    # 牆
    rise = (b + 0.15) * np.tan(np.radians(pitch))
    for i, (o, x, n) in enumerate(_box_walls(L, D, z0)):
        w = Wall(o, x, n, 0.5)
        wide = L if i % 2 == 0 else D
        m = int(wide / 0.24)
        q = np.linspace(0, wide, m + 1)
        for j in range(m):
            u = (q[j] + q[j + 1]) / 2
            top = high + (0 if i % 2 == 0 else (1 - abs(u / wide * 2 - 1)) * rise * 0.92)
            old = rng.random()
            col = hexa(paint) * rng.uniform(0.78, 1.15) if old > 0.13 else hexa(wood) * rng.uniform(0.8, 1.1)
            g.append(box((0, 0, 0), (q[j + 1] - q[j] - 0.012, 0.05, top - rng.uniform(0, 0.03)), 'wood', col, 0.006, seed=j).turn(np.arctan2(x[1], x[0])).move(*(w.at(q[j] + 0.006, 0, 0))))
        for u in (0, wide):
            g.append(tube(np.array([w.at(u, -0.1), w.at(u, high + 0.05)]), 0.10, 8, 'bark', hexa(DRIFT)))
        if i == 0:
            g += _hatch(w, wide * 0.30, 0, 0.95, 1.85, rng, door=True)
            g += _hatch(w, wide * 0.72, 0.85, 0.95, 0.8, rng)
        elif i == 2 or wide > 3:
            g += _hatch(w, wide * 0.5, 0.85, 0.9, 0.8, rng)
    # 屋頂
    e = 0.55
    zr = z0 + high - e * np.tan(np.radians(pitch)) + 0.10
    for sg in (-1, 1):
        o = V(-a - 0.45, -b - e, zr) if sg < 0 else V(a + 0.45, b + e, zr)
        g += thatch(o, (-sg, 0, 0) if sg > 0 else (1, 0, 0), (0, -sg, 0), L + 0.9, b + e, (b + e) * np.tan(np.radians(pitch)), seed * 3 + sg + 1, tint)
    top = zr + (b + e) * np.tan(np.radians(pitch))
    g += straw_ridge((-a - 0.6, 0, top + 0.03), (a + 0.6, 0, top + 0.03), seed, tint)
    for sg in (-1, 1):
        for t in (-1, 1):
            g.append(tube(np.array([(sg * (a + 0.36), t * (b + e + 0.05), zr - 0.08), (sg * (a + 0.36), -t * 0.35, top + 0.28)]), 0.055, 7, 'bark', hexa(DRIFT)))
    # 平台的欄杆：繩子
    y = -b - porch + 0.12
    for x in (-a - 0.1, a + 0.1):
        g.append(tube(np.array([(x, y, z0 - 0.1), (x, y, z0 + 0.95)]), 0.07, 8, 'bark', hexa(DRIFT)))
        g += [slack((x, y, z0 + h), (x, -b, z0 + h + 0.02), 0.08) for h in (0.48, 0.86)]
    if sign:
        g.append(tube(np.array([(-a - 0.3, y - 0.02, z0 + high + 0.02), (a + 0.3, y - 0.02, z0 + high + 0.02)]), 0.055, 7, 'bark', hexa(DRIFT)))
        for x in (-a - 0.1, a + 0.1):
            g.append(tube(np.array([(x, y, z0 + 0.9), (x, y, z0 + high + 0.1)]), 0.06, 8, 'bark', hexa(DRIFT)))
        k = town.signboard(sign, 0.34, '#4a3324', '#f0d9a0')
        half = 0.34 * (len(sign) * 1.08 + 0.75) / 2
        g.append(k.move(0, y - 0.03, z0 + high - 0.36))
        g += [tube(np.array([(x, y - 0.02, z0 + high), (x, y - 0.02, z0 + high - 0.12)]), 0.015, 5, 'cloth', hexa(ROPE), caps=None) for x in (-half * 0.8, half * 0.8)]
    return join(g).on_vertices()


def _hatch(w, u, v, wide, high, rng, door=False):
    """窗洞或門洞：裡面是暗的，外面木框；窗板往上撐開"""
    g = []
    s = np.array([[w.at(u + sx * wide / 2, v + zz * high, 0.062) for zz in (0, 0.5, 1)] for sx in (-1, 0, 1)])
    k = surface(s, 'cloth', tint=hexa('#1a1512'))
    if (k.n @ w.n).mean() < 0:
        k.f, k.n = k.f[:, ::-1], -k.n
    g.append(k)
    c = '#c7ab88'
    for q0, q1 in (((u - wide / 2 - 0.04, v - 0.03), (u - wide / 2 - 0.04, v + high + 0.05)), ((u + wide / 2 + 0.04, v - 0.03), (u + wide / 2 + 0.04, v + high + 0.05)), ((u - wide / 2 - 0.12, v + high + 0.04), (u + wide / 2 + 0.12, v + high + 0.04))) + (() if door else (((u - wide / 2 - 0.12, v - 0.05), (u + wide / 2 + 0.12, v - 0.05)),)):
        g.append(beam(w.at(*q0, 0.09), w.at(*q1, 0.09), 0.10, 0.09, seed=int(rng.integers(99)), base=c, up=w.n, cuts=1))
    if door:
        # 布簾
        for i in range(5):
            x0, x1 = u - wide / 2 + wide * i / 5, u - wide / 2 + wide * (i + 1) / 5
            col = hexa(('#c8553a', '#e9d9b4')[i % 2])
            p = np.array([[w.at(x, v + z, 0.085 + 0.03 * np.sin(x * 21) * (high - z)) for z in np.linspace(high * 0.18, high, 5)] for x in np.linspace(x0, x1, 4)])
            q = surface(p, 'cloth', tint=col)
            if (q.n @ w.n).mean() < 0:
                q.f, q.n = q.f[:, ::-1], -q.n
            g.append(q)
    else:
        n = 4
        for i in range(n):
            x0 = u - wide / 2 + wide * i / n
            b = box((0.006, -0.02, -high * 0.96), (wide / n - 0.006, 0.02, 0), 'wood', hexa('#d9a14b') * rng.uniform(0.75, 1.1), 0.005, seed=i)
            g.append(b.turn(-0.95, 0).turn(np.arctan2(w.x[1], w.x[0])).move(*w.at(x0, v + high + 0.02, 0.12)))
        g.append(tube(np.array([w.at(u + wide * 0.38, v + 0.02, 0.1), w.at(u + wide * 0.38, v + high * 0.46, 0.1 + high * 0.74)]), 0.018, 5, 'bark', hexa(DRIFT)))
    return g


def slack(a, b, sag=0.15, r=0.028, n=7, tint=ROPE):
    """垂下來的繩子"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.linspace(0, 1, n)
    return tube(a + (b - a) * t[:, None] - Z * (sag * 4 * t * (1 - t))[:, None], r, 6, 'cloth', hexa(tint), caps=None, twist=9)


# ── 沙堡 ──
def sandcastle(gate=0.52):
    """沙堡：中間的拱門可以打過去，兩邊是桶子倒扣的塔。門朝 -y，中心在原點"""
    c = hexa('#dcb87c')
    wet = lambda g: g.dark(0.0, 0.5, 0.28)
    g = []

    def tower(x, y, r, h, seed, flag=None):
        k = [lathe([(r * 1.10, -0.1), (r * 1.06, 0.04), (r * 0.98, h * 0.5), (r * 0.92, h * 0.92), (r * 1.10, h), (r * 1.10, h + 0.10), (0, h + 0.10)], 22, 'sand', c, 35)]
        n = 8
        for i in range(n):
            q = 2 * np.pi * (i + 0.5) / n
            k.append(box((-r * 0.20, -0.07, 0), (r * 0.20, 0.07, 0.17), 'sand', c * 1.04, 0.03, rough=0.01, seed=i).turn(q + np.pi / 2).move(np.cos(q) * r * 0.98, np.sin(q) * r * 0.98, h + 0.09))
        for z in (h * 0.42, h * 0.60):
            for i in range(9):
                q = 2 * np.pi * i / 9 + seed
                k.append(kit.rock((0.045, 0.045, 0.035), i, 1, 4, 'gloss', ('#f1e6d4', '#e8a58f', '#c9d6d2')[i % 3], 0).move(np.cos(q) * r * 0.99, np.sin(q) * r * 0.99, z))
        if flag:
            k.append(tube(np.array([(0, 0, h), (0, 0, h + 0.85)]), 0.014, 5, 'wood', 1.0))
            t = np.linspace(0, 1, 5)
            p = np.stack([np.column_stack([0.012 + t * 0.42, 0.05 * np.sin(t * 5), h + 0.80 - 0.05 * t]), np.column_stack([0.012 + t * 0.42, 0.05 * np.sin(t * 5), h + 0.50 + 0.16 * t])], 1)
            k.append(both_sides(surface(p, 'cloth', tint=hexa(flag)), 0.8))
        return [q.move(x, y, 0) for q in k]
    a = gate + 0.50
    for sg, f in ((-1, '#c8452e'), (1, '#2f7fa0')):
        g += tower(sg * a, 0, 0.46, 1.25, sg + 1, f)
    # 拱門
    from shapely.geometry import Point, Polygon, box as rect
    wall = rect(-a, 0, a, 1.12).difference(Polygon([(-gate, -1), (gate, -1), (gate, 0.36), *[(gate * np.cos(q), 0.36 + gate * 0.80 * np.sin(q)) for q in np.linspace(0, np.pi, 13)], (-gate, 0.36)]))
    g.append(kit.plate(wall, -0.26, 0.26, 'sand', c))
    for x in np.linspace(-gate * 0.9, gate * 0.9, 4):
        g.append(box((x - 0.10, -0.27, 1.10), (x + 0.10, 0.27, 1.27), 'sand', c * 1.04, 0.03))
    for q in np.linspace(0.12, np.pi - 0.12, 9):
        r = gate + 0.10
        g.append(kit.rock((0.055, 0.03, 0.055), int(q * 10), 1, 4, 'gloss', ('#f1e6d4', '#e8a58f')[int(q * 5) % 2], 0).move(r * np.cos(q), -0.26, 0.36 + r * 0.86 * np.sin(q)))
    # 兩側的矮牆
    for sg in (-1, 1):
        x0, x1 = sorted((sg * (a + 0.35), sg * (a + 1.05)))
        g.append(box((x0, -0.18, -0.1), (x1, 0.18, 0.72), 'sand', c, 0.05, rough=0.012, seed=5 + sg))
        for x in np.linspace(x0 + 0.12, x1 - 0.12, 3):
            g.append(box((x - 0.08, -0.18, 0.71), (x + 0.08, 0.18, 0.86), 'sand', c * 1.04, 0.03))
        g += tower(sg * (a + 1.22), 0.05, 0.33, 0.85, sg + 3)
    out = join(g)
    return wet(out).on_vertices()


def castle_solid(h, F, u, v, z, gate=0.52):
    """沙堡的碰撞"""
    a = gate + 0.50
    for sg in (-1, 1):
        h.round_solid(F(u + sg * a, v, z), 0.47, 1.3, 'curb', 16)
        h.round_solid(F(u + sg * (a + 1.22), v + 0.05, z), 0.35, 0.95, 'curb', 14)
        lo, hi = sorted((sg * (a + 0.35), sg * (a + 1.05)))
        rig.cube(h.solid, (lo, -0.18, -0.2), (hi, 0.18, 0.8), 'curb', F.yaw, F(u, v, z))
        lo, hi = sorted((sg * gate, sg * (gate + 0.2)))
        rig.cube(h.solid, (lo, -0.26, -0.2), (hi, 0.26, 1.2), 'curb', F.yaw, F(u, v, z))
    rig.cube(h.solid, (-gate, -0.26, 0.66), (gate, 0.26, 1.2), 'curb', F.yaw, F(u, v, z))


def bucket(s=1.0, tint='#2f86b0'):
    """玩沙的桶子和鏟子"""
    c = hexa(tint)
    g = [lathe([(0.0, 0.0), (0.20, 0.0), (0.27, 0.42), (0.30, 0.42), (0.30, 0.46), (0.265, 0.46), (0.255, 0.42), (0.19, 0.03), (0, 0.03)], 20, 'gloss', c, 40)]
    a = np.linspace(0, np.pi, 13)
    g.append(tube(np.column_stack([np.cos(a) * 0.29, -np.sin(a) * 0.20, 0.43 + np.sin(a) * 0.16]), 0.014, 6, 'gloss', hexa('#f0ead8'), caps=None))
    g.append(lathe([(0.272, 0.20), (0.262, 0.20), (0.268, 0.26), (0.276, 0.26)], 20, 'gloss', hexa('#f0ead8')))
    return join(g).on_vertices().scale(s)


# ── 船 ──
def painted(c, k=1.0):
    """漆在木頭上的顏色：把木紋本身的橘色除掉"""
    return np.minimum(hexa(c) / V(0.515, 0.27, 0.12) * 0.66 * k, 2.9)


class Hull:
    """船身的形狀。船頭朝 +x、左舷 +y、吃水線在 z = 0。`t`：船尾 -1 到船頭 1；`s`：龍骨 0 到船舷 1"""

    def __init__(self, long, wide, keel, rail, sheer=(1.6, 0.9), rake=(0.9, 1.6), stern=0.72, tumble=0.10, bow=2.5):
        self.long, self.wide, self.keel, self.rail, self.sheer, self.rake, self.stern, self.tumble, self.bow = long, wide, keel, rail, sheer, rake, stern, tumble, bow

    def beam(self, t):
        t = np.asarray(t, float)
        return self.wide * np.where(t < 0, 1 - (1 - self.stern) * np.abs(t) ** 2.4, np.clip(1 - np.clip(t, 0, 1) ** self.bow, 0, 1) ** 0.62)

    def rim(self, t):
        t = np.asarray(t, float)
        return self.rail + self.sheer[0] * np.clip(-t, 0, 1) ** 2.2 + self.sheer[1] * np.clip(t, 0, 1) ** 2.2

    def at(self, t, s, side=1, out=0.0):
        t, s = np.broadcast_arrays(np.asarray(t, float), np.asarray(s, float))
        e = 0.30 + 0.55 * np.clip(t, 0, 1) ** 2 + 0.12 * np.clip(-t, 0, 1) ** 2
        w = np.clip(s, 0, 1) ** e * (1 - self.tumble * smooth(0.62, 1.0, s))
        rise = 0.75 * smooth(0.72, 1.0, t) + 0.45 * smooth(0.75, 1.0, -t)
        lo = -self.keel * (1 - rise)
        z = lo + (self.rim(t) - lo) * s
        x = self.long / 2 * t + self.rake[1] * s * np.clip(t, 0, 1) ** 3 - self.rake[0] * s * np.clip(-t, 0, 1) ** 4
        return np.stack([x, side * (self.beam(t) * w + out), z], -1)

    def s_of(self, t, z):
        """這個高度是 s 的多少"""
        rise = 0.75 * smooth(0.72, 1.0, t) + 0.45 * smooth(0.75, 1.0, -np.asarray(t, float))
        lo = -self.keel * (1 - rise)
        return np.clip((z - lo) / (self.rim(t) - lo), 0, 1)

    def strakes(self, rows=14, tint=None, seed=0, t0=-1.0, t1=1.0, s0=0.0, s1=1.0, piece=3.0, keep=None, step=0.7, layer='wood', rag=(0.0, 0.0), inner=0.0, back=False, gate=None):
        """一條一條的外板，每一條又接成好幾段。`tint(row, rng)` 回傳顏色；`keep(t, s, side)`：這一片在不在；
        `rag`：船尾、船頭那一端參差不齊多少（斷掉的船）；`inner`：板子多厚，大於 0 就連裡面那一側一起做；`back`：板縫後面墊一片暗的；
        `gate`：(哪一側, t 從, 到, 高度)，這個高度以上開一個口"""
        rng = np.random.default_rng(seed)
        out = []
        dt = piece / (self.long / 2)
        for side in (-1, 1):
            if back:
                q = self.at(np.linspace(t0, t1, 60)[:, None], np.linspace(s0, s1, 14)[None], side, -0.09) * [0.99, 1, 1]
                g = surface(q, layer, tint=hexa('#2c1f17'))
                if (g.n[:, 1] * side).mean() < 0:
                    g.f, g.n = g.f[:, ::-1], -g.n
                if keep:
                    c = g.p[g.f].mean(1)
                    t_ = c[:, 0] / 0.99 / (self.long / 2)
                    g.only(np.array([keep(a, float(self.s_of(np.array(a), np.array(z))), side) for a, z in zip(t_, c[:, 2])]))
                if gate and side == gate[0]:
                    q = g.p[g.f]
                    x = q[..., 0] / 0.99 / (self.long / 2)
                    g.only((x.max(1) < gate[1]) | (x.min(1) > gate[2]) | (q[..., 2].max(1) < gate[3]))
                out.append(g)
            for r in range(rows):
                a, b = s0 + (s1 - s0) * r / rows, s0 + (s1 - s0) * (r + 1) / rows
                lo, hi = t0 + rng.uniform(0, 1) ** 1.5 * rag[0], t1 - rng.uniform(0, 1) ** 1.5 * rag[1]
                t = lo - rng.uniform(0, 0.8) * dt
                while t < hi:
                    e = t + dt * rng.uniform(0.75, 1.25)
                    u, v = max(t, lo), min(e, hi)
                    t = e
                    if v - u < 0.02 or (keep and not keep((u + v) / 2, (a + b) / 2, side)):
                        continue
                    lift = np.array([[-0.035, 0.0, 0.0, -0.035]]) + rng.uniform(0, 0.012)
                    c = tint(r / (rows - 1), rng) if tint else hexa(PLANK) * rng.uniform(0.75, 1.2)
                    cut = [(u, v, a, b)]
                    if gate and side == gate[0] and u < gate[2] and v > gate[1]:
                        top = float(self.s_of(np.array((gate[1] + gate[2]) / 2), np.array(gate[3])))
                        if b > top:
                            cut = [k for k in ((u, gate[1], a, b), (max(u, gate[1]), min(v, gate[2]), a, top), (gate[2], v, a, b)) if k[1] - k[0] > 0.004 and k[3] - k[2] > 0.004]
                    for u, v, lo_, hi_ in cut:
                        n = max(2, int((v - u) * self.long / 2 / step) + 1)
                        q = np.linspace(u + 0.0012, v - 0.0012, n)[:, None]
                        w = np.array([[lo_ + (hi_ - lo_) * k for k in (0.0, 0.10, 0.90, 1.0)]])
                        p = self.at(q, w, side, lift)
                        g = surface(p, layer, tint=c)
                        if (g.n[:, 1] * side).mean() < 0:
                            g.f, g.n = g.f[:, ::-1], -g.n
                        g.tint *= np.tile([0.55, 1.0, 1.0, 0.72], n)[:, None]
                        out.append(g)
                    if inner:
                        p2 = self.at(q, w, side, np.array([[-inner + 0.03, -inner, -inner, -inner + 0.03]]))
                        k = surface(p2, layer, tint=hexa('#a07c5c') * rng.uniform(0.75, 1.15))
                        if (k.n[:, 1] * side).mean() > 0:
                            k.f, k.n = k.f[:, ::-1], -k.n
                        k.tint *= np.tile([0.5, 1.0, 1.0, 0.7], n)[:, None]
                        out.append(k)
                        # 兩端和上下的斷面
                        for x0, x1 in ((p[0], p2[0]), (p[-1], p2[-1]), (p[:, 0], p2[:, 0]), (p[:, -1], p2[:, -1])):
                            out.append(both_sides(surface(np.stack([x0, x1], 1), layer, tint=hexa('#8a6a4e') * 0.8), 1.0))
        return out

    def rail_path(self, t0, t1, n=30, s=1.0, side=1, out=0.0, lift=0.0):
        t = np.linspace(t0, t1, n)
        return self.at(t, np.full(n, s), side, out) + V(0, 0, lift)

    def floor(self, z, t0, t1, n=16, cols=7, inset=0.08, fall=0.0):
        """這個高度的甲板：(r, c, 3)"""
        t = np.linspace(t0, t1, n)
        zz = z(t) if callable(z) else np.full(n, float(z))
        edge = self.at(t, self.s_of(t, zz), 1)
        q = np.linspace(-1, 1, cols)
        return np.stack([np.repeat(edge[:, :1], cols, 1), np.maximum(edge[:, 1:2] - inset, 0.01) * q[None], zz[:, None] + 0 * q[None]], -1)


def deck(p, tint='#c79f74', seed=0, wide=0.26, layer='wood'):
    """甲板：木板順著船身"""
    g = up_side(surface(p, layer, tint=hexa(tint)))
    g.uv = g.p[:, :2] / kit.REPEAT['wood']
    return g


def skull_shape(s=1.0):
    """骷髏頭的圖案（shapely）"""
    from shapely.geometry import Point, Polygon, box as rect
    from shapely.affinity import scale as sc_, rotate, translate
    head = sc_(Point(0, 0.18).buffer(0.5, quad_segs=10), 1.0, 0.90).union(rect(-0.27, -0.46, 0.27, 0.0).buffer(0.05))
    head = head.buffer(0.06).buffer(-0.06)
    for x in (-1, 1):
        head = head.difference(rotate(sc_(Point(x * 0.205, 0.10).buffer(0.145, quad_segs=6), 1.05, 0.95), x * 12))
        head = head.difference(rect(x * 0.09 - 0.016, -0.52, x * 0.09 + 0.016, -0.30))
    head = head.difference(Polygon([(0, -0.04), (-0.07, -0.18), (0.07, -0.18)])).difference(rect(-0.016, -0.52, 0.016, -0.30))
    bones = None
    for q in (-28, 28):
        b = rect(-0.82, -0.055, 0.82, 0.055)
        for x in (-0.82, 0.82):
            for y in (-0.075, 0.075):
                b = b.union(Point(x, y).buffer(0.095, quad_segs=5))
        b = translate(rotate(b, q, origin=(0, 0)), 0, -0.52)
        bones = b if bones is None else bones.union(b)
    return sc_(head.union(bones.difference(head.buffer(0.06))), s, s, origin=(0, 0))


def flatten(shape, tint, layer='cloth', y=0.0):
    """圖案變成站在 x-z 平面、朝 -y 的薄片"""
    p, f, _ = rig.sheet(shape, 0.0, 0.35, (0.03,))
    g = Part(np.column_stack([p[:, 0], np.full(len(p), y), p[:, 1]]), f, np.tile(V(0, -1, 0), (len(p), 1)), p[:, :2], layer, hexa(tint))
    return kit.fix(g)


def sail(wide, high, belly=1.0, top=0.92, emblem=None, seed=0, tint=SAIL, foot=0.10):
    """鼓起來的帆，迎風面朝 +x（風從後面吹）。上緣中心在原點"""
    rng = np.random.default_rng(seed)
    n, m = max(13, int(high / 0.22)), max(17, int(wide / 0.24))
    v, u = np.linspace(0, 1, n), np.linspace(-1, 1, m)

    def spot(u, v):
        w = wide / 2 * (top + (1 - top) * v)
        arch = foot * high * (1 - u**2) * smooth(0.55, 1.0, v)
        x = belly * (1 - np.abs(u) ** 2.4) * np.sin(np.pi * np.clip(v, 0, 1) ** 0.85) ** 0.8 + 0.12 * belly * v
        return np.stack([x, u * w, -v * high + arch], -1)
    U, W = np.meshgrid(u, v)
    p = spot(U, W)
    g = surface(p, 'cloth', np.stack([U * wide / 2, W * high], -1).reshape(-1, 2) * 0.7, hexa(tint))
    if g.n[:, 0].mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    # 一幅一幅縫起來的布、髒污
    seam = 0.86 + 0.14 * np.abs(np.sin(U.ravel() * np.pi * 3.5)) ** 0.3
    g.tint *= (seam * (1.0 + 0.09 * kit.N0(g.p + seed * 7, 0.35, 2)))[:, None]
    g.tint *= 1 - V(0.10, 0.16, 0.26) * smooth(0.70, 1.0, W.ravel())[:, None]
    out = [both_sides(g, 0.86)]
    if emblem is not None:
        e = kit.finer(emblem, 0.45)
        for sg in (1, -1):
            k = e.copy()
            uu, vv = k.p[:, 0] / (wide / 2) * sg, 0.52 - k.p[:, 2] / high
            q = spot(uu, vv)
            h = 1e-3
            nn = unit(np.cross(spot(uu + h, vv) - q, spot(uu, vv + h) - q))
            nn = np.where(nn[:, :1] * sg < 0, -nn, nn)
            k.p, k.n = q + nn * 0.02, nn
            out.append(kit.fix(k))
    # 邊上的繩子、補丁
    for path in (spot(np.full(n, -1.0), v), spot(np.full(n, 1.0), v), spot(u, np.full(m, 1.0))):
        out.append(tube(path, 0.03, 5, 'cloth', hexa(ROPE), caps=None))
    for _ in range(2):
        a, b, w = rng.uniform(-0.75, 0.75), rng.uniform(0.2, 0.85), rng.uniform(0.10, 0.16)
        q = spot(*np.meshgrid(np.linspace(a - w, a + w, 4), np.linspace(b - w * 0.6, b + w * 0.6, 4)))
        k = surface(q + V(0.015, 0, 0), 'cloth', tint=hexa('#cdb68d') * rng.uniform(0.8, 1.05))
        if k.n[:, 0].mean() < 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        out.append(k)
    return join(out)


def furled(wide, r=0.30, seed=0):
    """捲起來綁在橫桿上的帆"""
    y = np.linspace(-wide / 2, wide / 2, 25)
    lump = r * (0.75 + 0.35 * np.abs(np.sin(y * 2.4 + seed)) ** 0.7) * np.clip(1.15 - np.abs(y) / (wide / 2) * 0.7, 0.3, 1)
    g = [tube(np.column_stack([0.06 + 0 * y, y, -lump * 0.75]), lump, 9, 'cloth', hexa(SAIL), caps='cloth', seed=seed, bulge=0.14)]
    for q in np.linspace(-wide * 0.42, wide * 0.42, 7):
        k = float(np.interp(q, y, lump))
        g.append(tube(np.array([(0.06, q - 0.03, -k * 0.75), (0.06, q + 0.03, -k * 0.75)]), k * 1.04, 9, 'cloth', hexa(ROPE) * 0.7, caps=None))
    return join(g)


def flag(wide=2.0, high=1.3, seed=0, tint='#1d1c20', emblem=True, wave=0.22):
    """旗子，旗桿在 x = 0、往 -x 飄"""
    u, v = np.linspace(0, 1, 15), np.linspace(0, 1, 7)

    def spot(u, v):
        return np.stack([-u * wide, wave * np.sin(u * 7.5 + seed) * u ** 0.6, -v * high - 0.10 * wide * u**1.5 + 0.07 * np.sin(u * 6 + 1 + seed) * u], -1)
    U, W = np.meshgrid(u, v)
    g = surface(spot(U, W), 'cloth', np.stack([U * wide, W * high], -1).reshape(-1, 2), hexa(tint))
    out = [both_sides(g, 0.95)]
    if emblem:
        e = kit.finer(flatten(skull_shape(high * 0.60), '#efe9da'), 0.3)
        for sg in (1, -1):
            k = e.copy()
            uu, vv = 0.48 - k.p[:, 0] / wide * sg, 0.44 - k.p[:, 2] / high
            q = spot(uu, vv)
            h = 1e-3
            nn = unit(np.cross(spot(uu + h, vv) - q, spot(uu, vv + h) - q))
            nn = np.where(nn[:, 1:2] * sg > 0, -nn, nn)
            k.p, k.n = q + nn * 0.02, nn
            out.append(kit.fix(k))
    return join(out)


def mast(high, r=0.30, base='#b98e66', hoops=True):
    z = np.linspace(-0.5, high, 14)
    g = [tube(np.column_stack([0 * z, 0 * z, z]), np.interp(z, [0, high], [r, r * 0.55]), 12, 'wood', hexa(base), caps='wood')]
    if hoops:
        for q in np.arange(0.8, high * 0.9, 1.5):
            k = float(np.interp(q, [0, high], [r, r * 0.55])) + 0.012
            g.append(tube(np.array([(0, 0, q - 0.05), (0, 0, q + 0.05)]), k, 12, 'metal', 0.45, caps=None))
    return join(g)


def yard(wide, r=0.13, base='#a57a54'):
    y = np.linspace(-wide / 2, wide / 2, 9)
    return tube(np.column_stack([0 * y, y, 0 * y]), r * (1 - 0.5 * np.abs(y / (wide / 2)) ** 1.5), 8, 'wood', hexa(base), caps='wood')


def shrouds(top, feet, rungs=11, r=0.026):
    """側支索：幾條粗繩從桅杆拉到船舷，中間一格一格的繩梯"""
    top, feet = np.asarray(top, float), np.asarray(feet, float)
    c = hexa('#4c3b2c')
    g = [tube(np.array([f, top + (f - top) * [0.02, 0.05, 0]]), r, 5, 'cloth', c, caps=None) for f in feet]
    for i in range(1, rungs + 1):
        q = i / (rungs + 1.6)
        p = feet + (top - feet) * q
        g.append(tube(p + V(0, 0, 1) * (-0.02 * np.sin(np.linspace(0, np.pi, len(p))))[:, None], r * 0.7, 4, 'cloth', c * 1.2, caps=None))
    return join(g)


def line(a, b, r=0.02, sag=0.0):
    return slack(a, b, sag, r, 6 if sag else 2, '#4c3b2c')


def bulwark(hull, t0, t1, side, z0, seed=0, high=None, tint='#c9a070', every=1.0):
    """船舷上緣：扶手和一根一根的短柱"""
    k = max(4, int((t1 - t0) * hull.long / 2 / 0.6))
    p = hull.rail_path(t0, t1, k, 1.0, side, -0.05)
    return [sweep(p + V(0, 0, 0.05), 0.24, 0.10, 'wood', painted(tint))]


SHIP = Hull(24.0, 3.75, 1.3, 3.75, sheer=(2.6, 1.15), rake=(1.3, 2.4), stern=0.74, tumble=0.12)
DECK_Z, QUARTER_Z, POOP_T, FORE_T = 2.95, 5.05, -0.44, 0.60


def _ship_tint(f, rng):
    k = rng.uniform(0.82, 1.18)
    if f < 0.30:
        return painted('#6f6a4c') * k * [0.9, 1.0, 0.85]          # 水線附近長青苔
    if 0.62 < f < 0.72:
        return painted('#d6a63f', 0.95) * k
    if f > 0.86:
        return painted('#8f2f28', 0.9) * k
    return painted('#a4764f') * k


def ship(gate=(3.0, 4.0)):
    """海盜船：兩層甲板、三根桅杆、紅黑色的船身、船尾一排窗戶。主桅在 x = 0.6。`gate`：左舷（+y）的舷牆開一個口，從 x 多少到多少"""
    h = SHIP
    rng = np.random.default_rng(12)
    g0, g1 = gate[0] / (h.long / 2), gate[1] / (h.long / 2)
    g = h.strakes(16, _ship_tint, 3, s0=0.16, back=True, piece=2.0, gate=(1, g0, g1, DECK_Z - 0.04))
    # 裡面那一側（舷牆）
    for side in (-1, 1):
        waist = ((POOP_T, FORE_T, DECK_Z),) if side < 0 else ((POOP_T, g0, DECK_Z), (g1, FORE_T, DECK_Z))
        for a, b, z in (*waist, (-1.0, POOP_T, QUARTER_Z), (FORE_T, 0.985, DECK_Z + 1.0)):
            t = np.linspace(a, b, 14)
            s = h.s_of(t, np.full(14, z - 0.1))
            q = np.stack([h.at(t, s, side, -0.10), h.at(t, np.ones(14), side, -0.10)], 1)
            k = surface(q, 'wood', tint=painted('#c08d63'))
            if (k.n[:, 1] * side).mean() > 0:
                k.f, k.n = k.f[:, ::-1], -k.n
            g.append(k)
        # 腰線
        for s, w, c in ((0.60, 0.20, '#4a3426'), (0.735, 0.16, '#4a3426'), (0.865, 0.16, '#e0b050')):
            for a, b in (((-1.0, 0.99),) if side < 0 or s < 0.8 else ((-1.0, g0), (g1, 0.99))):
                g.append(sweep(h.rail_path(a, b, 34, s, side, 0.04), 0.16, w, 'wood', painted(c)))
        for a, b in (((-1.0, 0.99),) if side < 0 else ((-1.0, g0), (g1, 0.99))):
            g += bulwark(h, a, b, side, DECK_Z)
        # 砲門
        for x in (-6.6, -4.0, -1.4, 1.2, 3.8):
            t = x / (h.long / 2)
            s = float(h.s_of(np.array(t), np.array(1.75)))
            c = h.at(t, s, side, 0.0)
            tan = unit(h.at(t + 0.01, s, side) - h.at(t - 0.01, s, side))
            out = unit(V(0, side, 0) - tan * (V(0, side, 0) @ tan))
            yaw = np.arctan2(tan[1], tan[0])
            face = []
            face.append(box((-0.42, -0.02, -0.40), (0.42, 0.06, 0.40), 'cloth', hexa('#120e0c'), 0.005))
            for u0, u1, v0, v1 in ((-0.50, 0.50, 0.40, 0.50), (-0.50, 0.50, -0.50, -0.40), (-0.50, -0.40, -0.42, 0.42), (0.40, 0.50, -0.42, 0.42)):
                face.append(box((u0, -0.02, v0), (u1, 0.12, v1), 'wood', painted('#e0b050'), 0.012))
            cover = box((-0.44, -0.03, 0.0), (0.44, 0.03, 0.82), 'wood', painted('#9c332a'), 0.012)
            cover = join([cover, box((-0.30, 0.03, 0.05), (-0.22, 0.045, 0.75), 'metal', 0.5, 0.004), box((0.22, 0.03, 0.05), (0.30, 0.045, 0.75), 'metal', 0.5, 0.004)])
            face.append(cover.turn(-1.9, 0).move(0, 0.10, 0.50))
            gun = lathe([(0.24, 0.0), (0.22, 0.85), (0.27, 0.92), (0.27, 1.02), (0.15, 1.04), (0.14, 0.7)], 14, 'metal', 0.5, 35).turn(-np.pi / 2, 0)
            face.append(gun.move(0, -0.1, -0.05))
            k = join(face)
            if side < 0:
                k.turn(np.pi)
            g.append(k.turn(yaw).move(*(c + out * 0.02)))
    # 船尾：平的一面，兩排窗戶
    s = np.linspace(0.16, 1.0, 9)
    a, b = h.at(-1.0, s, -1), h.at(-1.0, s, 1)
    p = np.stack([a + (b - a) * q for q in np.linspace(0, 1, 9)], 1)
    top = p[-1:] + V(-0.25, 0, 0) + Z * (0.95 * (1 - np.linspace(-1, 1, 9) ** 2))[None, :, None]
    k = surface(np.concatenate([p, top]), 'wood', tint=painted('#8f2f28'))
    if k.n[:, 0].mean() > 0:
        k.f, k.n = k.f[:, ::-1], -k.n
    g.append(both_sides(k, 0.7))
    gx = lambda z: float(np.interp(z, a[:, 2], a[:, 0])) - 0.03
    for z0, n, w, hh in ((4.55, 5, 0.70, 0.95), (3.0, 4, 0.62, 0.70)):
        for i in range(n):
            y = (i - (n - 1) / 2) * (w + 0.30)
            q = np.array([(gx(z0), y - w / 2, z0), (gx(z0), y + w / 2, z0), (gx(z0 + hh), y + w / 2, z0 + hh), (gx(z0 + hh), y - w / 2, z0 + hh)]) - V(0.02, 0, 0)
            e = Part(q, [[0, 1, 2, 3]], np.tile(V(-1, 0, 0), (4, 1)), q[:, 1:], 'glow', V(1.1, 0.72, 0.30) * 0.75)
            g.append(kit.fix(e))
            for c0, c1 in ((0, 1), (1, 2), (2, 3), (3, 0)):
                g.append(sweep(np.array([q[c0], q[c1]]) - V(0.03, 0, 0), 0.10, 0.09, 'gloss', hexa(GOLD) * 0.85, up=(-1, 0, 0)))
            m = (q[0] + q[1]) / 2, (q[2] + q[3]) / 2
            g.append(sweep(np.array(m) - V(0.03, 0, 0), 0.05, 0.05, 'gloss', hexa(GOLD) * 0.8, up=(-1, 0, 0)))
            m = (q[0] + q[3]) / 2, (q[1] + q[2]) / 2
            g.append(sweep(np.array(m) - V(0.03, 0, 0), 0.05, 0.05, 'gloss', hexa(GOLD) * 0.8, up=(-1, 0, 0)))
    for z in (2.78, 4.10, 5.80):
        g.append(sweep(np.array([(gx(z) - 0.02, -h.beam(-1.0) * 0.98, z), (gx(z) - 0.02, h.beam(-1.0) * 0.98, z)]), 0.16, 0.16, 'gloss', hexa(GOLD) * 0.85))
    r = p[-1][:, 1]
    g.append(sweep(top[0] + V(-0.03, 0, 0.02), 0.22, 0.18, 'gloss', hexa(GOLD) * 0.85, up=(0, 0, 1)))
    em = flatten(skull_shape(0.62), '#e9b94d', 'gloss')
    em = kit.plate(skull_shape(0.60), -0.04, 0.02, 'gloss', hexa(GOLD))
    g.append(em.turn(-np.pi / 2).move(gx(6.2) - 0.22, 0, 6.42))
    # 船尾的三盞大燈
    for y in (-2.0, 0.0, 2.0):
        zz = 7.6 if y == 0 else 7.0
        g += [tube(np.array([(gx(6) + 0.2, y, zz - 1.0), (gx(6) - 0.35, y, zz - 0.35), (gx(6) - 0.35, y, zz)]), 0.05, 7, 'metal', 0.5)]
        g.append(ship_lamp().move(gx(6) - 0.35, y, zz))
    # 甲板
    g.append(deck(h.floor(QUARTER_Z, -1.0, POOP_T, 12), '#c9a27a'))
    g.append(deck(h.floor(DECK_Z + 1.0, FORE_T, 0.975, 10), '#c9a27a'))
    # 兩道艙壁
    for t, z0, z1, way in ((POOP_T, DECK_Z, QUARTER_Z, 1), (FORE_T, DECK_Z, DECK_Z + 1.0, -1)):
        x = t * h.long / 2
        w = float(h.at(t, h.s_of(np.array(t), np.array(z0 + 0.6)), 1)[1]) - 0.1
        n = int(2 * w / 0.26)
        g.append(box((x - 0.02, -w, z0), (x + 0.02, w, z1 - 0.01), 'wood', painted('#2e2018'), 0.004))      # 木板的縫後面是暗的，不會看到海
        for i in range(n):
            y0 = -w + 2 * w * i / n
            g.append(box((x - 0.05, y0 + 0.005, z0), (x + 0.05, y0 + 2 * w / n - 0.005, z1), 'wood', painted('#9b6a45') * rng.uniform(0.8, 1.15), 0.008, seed=i))
        g.append(sweep(np.array([(x + way * 0.08, -w, z1 + 0.02), (x + way * 0.08, w, z1 + 0.02)]), 0.26, 0.14, 'wood', painted('#e0b050')))
        # 欄杆
        for y in np.linspace(-w + 0.1, w - 0.1, int(2 * w / 0.42)):
            if way > 0:
                g.append(lathe([(0.055, 0.0), (0.03, 0.10), (0.065, 0.32), (0.03, 0.55), (0.05, 0.66)], 7, 'wood', painted('#e6d3ad')).move(x, y, z1 + 0.08))
        if way > 0:
            g.append(sweep(np.array([(x, -w, z1 + 0.78), (x, w, z1 + 0.78)]), 0.15, 0.09, 'wood', painted('#c9a070')))
    # 船首斜桅、船首像
    tip = h.at(1.0, 1.0, 1) * [1, 0, 1]
    a, b = V(tip[0] - 3.0, 0, tip[2] - 0.35), V(tip[0] + 6.0, 0, tip[2] + 2.6)
    g.append(tube(np.linspace(a, b, 9), np.linspace(0.26, 0.11, 9), 11, 'wood', hexa('#b98e66'), caps='wood'))
    stem = h.at(1.0, np.linspace(0.1, 1, 9), 1) * [1, 0, 1]
    g.append(sweep(stem + V(0.06, 0, 0), 0.26, 0.24, 'wood', hexa('#5a4030'), up=(0, 1, 0)))
    g.append(figurehead().move(tip[0] + 0.15, 0, tip[2] - 1.35))
    # 錨
    for side in (-1, 1):
        c = h.at(0.82, 0.78, side, 0.10)
        g.append(anchor(0.95).turn(np.pi / 2 + side * 0.9).move(c[0], c[1], c[2] - 1.5))
        g.append(tube(np.array([c, h.at(0.80, 0.93, side, 0.05)]), 0.04, 6, 'cloth', hexa(ROPE), caps=None))
    # 前桅、後桅
    for x, z0, high, yards in ((6.6, DECK_Z, 13.6, ((9.4, 8.2, 4.0, 1.15), (13.2, 6.6, 3.4, 0.95))), (-8.2, QUARTER_Z, 10.6, ((9.0, 6.4, 3.4, 0.9),))):
        g.append(mast(high, 0.28).move(x, 0, z0))
        for i, (z, w, hh, belly) in enumerate(yards):
            z = z + (z0 - DECK_Z) * 0.6
            g.append(yard(w + 0.7).move(x + 0.30, 0, z))
            em = flatten(skull_shape(2.1), '#2a2420') if x > 0 and i == 0 else None
            g.append(sail(w, hh, belly, 0.90, em, i + int(abs(x) * 3)).move(x + 0.34, 0, z - 0.06))
            for sg in (-1, 1):
                g.append(line((x, 0, z + 1.6), (x + 0.30, sg * (w / 2 + 0.2), z + 0.06)))
        t = x / (h.long / 2)
        for side in (-1, 1):
            feet = [h.at(t + q, 1.0, side, 0.10) for q in (-0.16, -0.105, -0.05, 0.005)]
            g.append(shrouds((x, side * 0.2, z0 + high * 0.80), feet))
        g.append(flag(1.9, 0.75, int(abs(x)), '#8f2f28', False, 0.16).move(x, 0, z0 + high + 0.1))
    g += [line((6.6, 0, DECK_Z + 13.0), tuple(b), 0.028), line((6.6, 0, DECK_Z + 9.0), tuple(a + (b - a) * 0.72), 0.028), line((-8.2, 0, QUARTER_Z + 10.0), (0.6, 0, DECK_Z + 11.0), 0.028), line((6.6, 0, DECK_Z + 12.6), (0.6, 0, DECK_Z + 13.4), 0.028)]
    # 三角帆
    A, B, C = V(6.9, 0, DECK_Z + 11.0), a + (b - a) * 0.93, V(7.6, 0, DECK_Z + 3.4)
    u = np.linspace(0, 1, 9)
    p = np.stack([[A * (1 - v) + (B * (1 - w) + C * w) * v + V(0, 0.75 * np.sin(np.pi * w) * np.sin(np.pi * v**0.8), 0) for w in u] for v in np.linspace(0.02, 1, 10)])
    k = surface(p, 'cloth', tint=hexa(SAIL))
    k.tint *= (0.98 + 0.09 * kit.N0(k.p, 0.35, 2))[:, None]
    g.append(both_sides(k, 0.9))
    return join(g).on_vertices()


def ship_lamp(s=1.0):
    """船燈：六角的玻璃燈籠"""
    g = [lathe([(0.0, 0.0), (0.16, 0.02), (0.20, 0.10), (0.24, 0.14)], 6, 'gloss', hexa(GOLD) * 0.8), lathe([(0.21, 0.14), (0.27, 0.62)], 6, 'glow', V(1.35, 0.72, 0.24)), lathe([(0.31, 0.62), (0.29, 0.68), (0.14, 0.86), (0.05, 0.90), (0.06, 0.98), (0, 1.02)], 6, 'gloss', hexa(GOLD) * 0.8)]
    for i in range(6):
        q = i * np.pi / 3
        d = V(np.cos(q), np.sin(q), 0)
        g.append(tube(np.array([d * 0.215 + Z * 0.13, d * 0.278 + Z * 0.64]), 0.018, 5, 'gloss', hexa(GOLD) * 0.8, caps=None))
    return join(g).scale(s)


def anchor(s=1.0):
    """鐵錨，站在 x-z 平面上，環在上面"""
    c = 0.42
    a = np.linspace(-1.15, 1.15, 13)
    arm = np.column_stack([np.sin(a) * 0.62, 0 * a, 0.62 - np.cos(a) * 0.62])
    t = np.linspace(0, 2 * np.pi, 15)
    g = [tube(np.array([(0, 0, 0.02), (0, 0, 1.45)]), 0.065, 8, 'metal', c, caps='metal'), tube(arm, np.interp(np.abs(a), [0, 1.15], [0.085, 0.045]), 8, 'metal', c, caps='metal'),
         tube(np.array([(-0.48, 0, 1.28), (0.48, 0, 1.28)]), 0.055, 8, 'wood', hexa('#8d6a4c'), caps='wood'), tube(np.column_stack([np.cos(t) * 0.14, 0 * t, 1.58 + np.sin(t) * 0.14]), 0.030, 6, 'metal', c, caps=None)]
    for sg in (-1, 1):
        q = np.array([(sg * 0.40, 0, 0.42), (sg * 0.62, 0, 0.20), (sg * 0.70, 0, 0.60)])
        from shapely.geometry import Polygon
        g.append(kit.plate(Polygon(q[:, [0, 2]]), -0.09, 0.09, 'metal', c))
    return join(g).on_vertices().scale(s)


def figurehead():
    """船首像：張著嘴的海龍，漆成暗金色"""
    path = spline(np.array([(-0.9, 0, -0.55), (0.05, 0, -0.25), (0.62, 0, 0.35), (0.72, 0, 1.0), (0.62, 0, 1.55), (0.82, 0, 1.98)]), 12)

    def body(p):
        d = chain(p, path, np.linspace(0.30, 0.17, 12), 0.05)
        d = weld(d, ball(p, (1.02, 0, 2.12), (0.36, 0.22, 0.21)), 0.10)
        d = weld(d, limb(p, (1.15, 0, 2.12), (1.66, 0, 2.02), 0.155, 0.085), 0.06)       # 上顎
        d = weld(d, limb(p, (1.02, 0, 1.92), (1.50, 0, 1.68), 0.105, 0.055), 0.05)       # 下顎
        for sg in (-1, 1):
            d = weld(d, limb(p, (0.92, sg * 0.14, 2.26), (0.42, sg * 0.30, 2.66), 0.080, 0.035), 0.04)
            d = weld(d, limb(p, (0.90, sg * 0.18, 2.10), (0.50, sg * 0.42, 2.16), 0.075, 0.030), 0.04)
            d = weld(d, ball(p, (1.18, sg * 0.15, 2.26), (0.12, 0.07, 0.08)), 0.03)
            d = weld(d, ball(p, (1.64, sg * 0.05, 2.10), 0.045), 0.02)
        return d
    g = carve(body, (-1.4, -0.6, -1.0), (1.9, 0.6, 2.9), 0.062, 'clay')
    # 脖子前面是一節一節的橫紋，凹處發黑
    rib = smooth(0.35, 0.75, 0.5 + 0.5 * np.sin(g.p[:, 2] * 17 + g.p[:, 0] * 6)) * smooth(0.0, 0.5, g.n[:, 0])
    g.tint = blend(0.55 * (1 - rib) * smooth(1.95, 1.7, g.p[:, 2]) + 0.12, hexa('#d99a2b'), hexa('#6b3f12'))
    out = [g]
    # 背上的鰭
    from shapely.geometry import Polygon
    for i in range(1, 11):
        c, d = path[i], unit(path[min(i + 1, 11)] - path[i - 1])
        n = V(-d[2], 0, d[0])
        r = 0.30 - 0.0118 * i
        a, b, t = c + n * (r - 0.05) - d * 0.16, c + n * (r - 0.05) + d * 0.12, c + n * (r + 0.22) - d * 0.13
        out.append(kit.plate(Polygon([(q[0], q[2]) for q in (a, b, t)]), -0.03, 0.03, 'clay', hexa('#a8342a')))
    for sg in (-1, 1):
        out.append(eyeball((1.20, sg * 0.185, 2.25), (0.5, sg, 0.1), 0.055, '#f7e9b8', '#5a0f0a', 0.6, glint=False))
        for x, z, h2 in ((1.60, 1.95, -0.12), (1.48, 1.975, -0.09), (1.42, 1.74, 0.09)):
            out.append(lathe([(0.030, 0.0), (0.0, abs(h2))], 6, 'gloss', hexa('#fbf3dc')).turn(0 if h2 > 0 else np.pi, 0).move(x, sg * 0.055, z))
    return join(out)


# ── 沉船 ──
WRECK = Hull(21.0, 3.5, 1.5, 3.3, sheer=(2.0, 1.2), rake=(0.9, 1.8), stern=0.76, tumble=0.08)
WRECK_FLOOR = 0.55            # 船艙地板比吃水線高多少


def _wreck_tint(f, rng):
    k = rng.uniform(0.78, 1.15)
    if f < 0.34:
        return hexa('#6d6a4c') * k
    if f > 0.88:
        return painted('#7f8f86', 0.8) * k
    return hexa(('#a58c72', '#94795f', '#b09a80')[int(rng.integers(3))]) * k


def wreck(t0, t1, seed=0, rag=(0.0, 0.0), gaps=(), beams=(), lean=0.0):
    """斷掉的半艘船：外板、肋骨、甲板的橫樑。`gaps`：((t, s, side, 半徑 t, 半徑 s)…) 破洞；`beams`：甲板橫樑的 t"""
    h = WRECK
    rng = np.random.default_rng(seed)

    def keep(t, s, side):
        for gt, gs, sd, rt, rs in gaps:
            if side == sd and ((t - gt) / rt) ** 2 + ((s - gs) / rs) ** 2 < 1:
                return False
        return True
    g = h.strakes(13, _wreck_tint, seed, t0, t1, 0.05, 1.0, 2.1, keep, 0.6, rag=rag, inner=0.10)
    # 肋骨：有幾根斷在半空中
    for i, t in enumerate(np.arange(t0 + 0.03, t1 - 0.01, 0.075)):
        for side in (-1, 1):
            hi = 1.0 + (rng.uniform(0.02, 0.13) if rng.random() < 0.4 else 0.0)
            if (t > t1 - rag[1] * 0.8 or t < t0 + rag[0] * 0.8) and rng.random() < 0.7:
                hi = rng.uniform(0.55, 1.0)
            for gt, gs, sd, rt, rs in gaps:
                if sd == side and abs(t - gt) < rt * 1.15:
                    hi = min(hi, gs - rs * 0.96)
            s = np.linspace(0.06, min(hi, 1.0), 9)
            p = h.at(np.full(9, t), s, side, -0.19)
            if hi > 1:
                p = np.vstack([p, p[-1] + unit(p[-1] - p[-2]) * (hi - 1) * 5])
            g.append(sweep(p, 0.17, 0.17, 'wood', hexa('#8b735b') * rng.uniform(0.8, 1.1), up=(1, 0, 0)))
    # 甲板橫樑
    for i, t in enumerate(beams):
        z = 2.75
        w = float(h.at(t, h.s_of(np.array(t), np.array(z)), 1)[1]) - 0.12
        x = t * h.long / 2
        if rng.random() < 0.22:
            k = rng.uniform(0.2, 0.6)
            sg = 1 if rng.random() < 0.5 else -1
            g.append(beam((x, sg * w, z), (x + 0.1, sg * w * (1 - k * 1.6), z - 0.25), 0.18, 0.22, seed=seed + i, base='#9a8068'))
        else:
            g.append(beam((x, -w, z), (x, w, z), 0.18, 0.22, seed=seed + i, base='#9a8068'))
    # 剩下的甲板木板
    b = sorted(beams)
    for a, c in zip(b[:-1], b[1:]):
        w = float(h.at((a + c) / 2, h.s_of(np.array((a + c) / 2), np.array(2.75)), 1)[1]) - 0.2
        for y in np.arange(-w + 0.15, w - 0.1, 0.30):
            if rng.random() < 0.34 + 0.3 * (abs(y) > w - 0.9):
                g.append(beam((a * h.long / 2 - 0.1, y, 2.90), (c * h.long / 2 + 0.1, y, 2.90 + rng.normal(0, 0.03)), 0.27, 0.06, seed=int(rng.integers(999)), base='#b39c82', cuts=1))
    for side in (-1, 1):
        for s in (0.62, 0.99):
            a, c = t0 + rag[0] * 0.6, t1 - rag[1] * 0.6
            p = h.rail_path(a, c, 16, s, side, 0.03)
            g.append(sweep(p, 0.14, 0.18, 'wood', hexa('#7d654f')))
    # 龍骨
    t = np.linspace(t0, t1, 12)
    k = h.at(t, np.full(12, 0.02), 1) * [1, 0, 1]
    g.append(sweep(k - V(0, 0, 0.05), 0.3, 0.34, 'wood', hexa('#6a5644')))
    out = join(g)
    return out.on_vertices()


# ── 岩石 ──
def _craggy(p, seed=0, big=0.55, small=0.22):
    """岩壁的凹凸：大的裂縫加上小的稜角"""
    a = np.abs(kit.N0(p * [1, 1, 0.55] + seed * 13.7, 0.20, 3))
    b = np.abs(kit.N0(p * [1, 1, 0.7] + seed * 5.1 + 50, 0.62, 2))
    return big * (0.30 - a) + small * (0.30 - b)


BONE = '#d9c8a2'
EYE = (1.95, 3.18)            # 眼窩的中心：左右多遠、多高


def _cranium(p):
    """頭骨：額頭、顴骨、上顎、下巴，挖掉眼窩和鼻孔"""
    q = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
    d = ball(p, (0, 4.1, 6.1), (4.45, 4.9, 3.95))
    d = weld(d, block(p, (0, 3.35, 3.35), (3.75, 3.25, 1.75), 1.2), 0.7)         # 臉
    d = weld(d, ball(q, (2.85, 0.75, 2.20), (1.15, 1.20, 0.72)), 0.6)            # 顴骨
    d = weld(d, block(p, (0, 1.7, 1.90), (1.75, 1.95, 0.80), 0.5), 0.6)          # 上顎
    d = weld(d, limb(q, (0.80, -0.10, 4.50), (3.05, 0.55, 4.42), 0.44, 0.36), 0.7)      # 眉骨
    d = weld(d, block(p, (0, 0.90, -0.70), (2.30, 1.70, 0.62), 0.4), 0.4)        # 下巴
    d = weld(d, limb(q, (2.75, 1.0, -0.6), (3.25, 2.6, 1.9), 0.62, 0.70), 0.5)   # 下顎骨往上接到耳朵
    d = weld(d, block(p, (0, 5.6, 0.3), (3.7, 3.0, 1.8), 0.9), 0.5)              # 後面接到山
    m = kit.rot(0.20, 1)
    e = (q - V(EYE[0], -0.15, EYE[1])) @ m
    d = cut(d, ball(e, (0, 0, 0), (1.30, 1.75, 1.12)), 0.22)
    d = cut(d, limb(q, (0.10, -0.12, 2.62), (0.42, -0.12, 1.98), 0.20, 0.33), 0.12)
    d = cut(d, ball(q, (4.95, 1.9, 4.7), (0.95, 2.0, 1.5)), 0.6)                 # 太陽穴
    return d - 0.42 * _craggy(p, 4, 0.55, 0.30)


def _mount(p):
    """頭骨後面的山"""
    d = ball(p, (0, 13.2, 0.2), (10.6, 8.6, 8.4))
    d = weld(d, ball(p, (-7.6, 11.0, -0.6), (6.0, 6.2, 5.6)), 2.0)
    d = weld(d, ball(p, (8.4, 12.0, -0.6), (6.2, 6.6, 6.8)), 2.0)
    d = weld(d, ball(p, (2.0, 18.0, 0), (9.0, 5.5, 6.5)), 2.0)
    return d - _craggy(p, 1, 1.7, 0.5)


def _cave(p):
    """山洞、眼睛和嘴巴通進去的路、屋頂上透光的洞"""
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    r = ball(p, (0, 11.4, 1.3), (6.5, 6.6, 4.6))
    r = weld(r, ball(p, (3.0, 9.0, 1.0), (3.4, 4.0, 3.4)), 1.2)
    for sg in (-1, 1):
        r = weld(r, limb(p, (sg * EYE[0], 0.6, 3.14), (sg * 2.0, 6.4, 2.5), 1.14, 1.6), 0.5)
    r = weld(r, limb(np.column_stack([x * 0.60, y, z]), (0, -1.5, 0.42), (0, 8.0, 0.9), 0.86, 1.4), 0.3)
    r = weld(r, limb(p, (-1.2, 10.4, 2.0), (-6.4, 4.2, 11.4), 1.25, 1.55), 0.8)            # 太陽從這裡照進來
    r = r + 0.5 * _craggy(p, 9, 0.9, 0.4)
    return np.maximum(r, -(z + 1.0))


def skull_rock(p):
    """骷髏岩：臉朝 -y、在 y = 0，嘴巴的地板在 z = 0，裡面是一個大山洞。`p` 是局部座標"""
    return cut(weld(_mount(p), _cranium(p), 0.5), _cave(p), 0.26)


def skull(step=0.27, lo=(-15.5, -2.6, -1.0), hi=(16.0, 24.0, 10.6)):
    """看得到的骷髏岩：頭骨是風化的石灰岩，後面的山是長了草的岩石"""
    rock_ = carve(skull_rock, lo, hi, step, 'cliff', V(1.22, 1.06, 0.86), 50)
    mid = rock_.p[rock_.f].mean(1)
    bone = _cranium(mid) - _mount(mid) < 0.25
    bone &= (mid[:, 1] < 6.5)
    a = carve(skull_rock, lo, hi, step, 'clay', hexa(BONE), 62, scale=2.0)
    if len(a.f) != len(bone):                   # 兩種材質切開的稜線不同，面的順序還是一樣
        raise ValueError('骷髏岩的面數不一樣')
    a.only(bone)
    n0 = kit.N0(a.p * [1, 1, 0.4], 0.8, 3)
    streak = smooth(0.12, 0.55, kit.N0(a.p * [1, 1, 0.12] + 9, 1.3, 2))
    a.tint *= (1.0 + 0.16 * n0 - 0.30 * streak)[:, None]
    deep = smooth(0.35, -0.25, _cranium(a.p + a.n * 0.55) - 0.55)               # 凹進去的地方髒
    a.tint *= (1 - 0.45 * deep)[:, None]
    a.dark(-1.0, 0.8, 0.30)
    a.dust(0.7, 0.86, 1.10, 3, 'grass')
    rock_.only(~bone)
    rock_.dust(1.0, 0.50, 0.80, 1, 'grass')
    # 洞裡面沒有草
    for g in (a, rock_):
        g.mix *= smooth(-0.6, 0.8, _cave(g.p) - 0.4 + 2.0 * (g.p[:, 2] > 6.5))
    return join([a, rock_]).on_vertices()


def skull_solid(step=0.32, lo=(-15.5, -2.6, -1.0), hi=(16.0, 24.0, 10.6)):
    """碰撞用：球會碰到的臉和洞壁跟看得到的是同一份網格，山的外面和洞頂用粗的"""
    def near(q):
        return ((q[:, 1] < 2.4) & (q[:, 2] < 4.6)) | ((np.abs(_cave(q)) < 0.40) & (q[:, 2] < 3.2))
    out, base = [], 0
    for size, fine in ((step, True), (0.8, False)):
        p, f = sc.tight(skull_rock, lo, hi, size)
        q = p[f].mean(1)
        f = f[(near(q) == fine) & (np.abs(q[:, 0]) < 7.3) & (q[:, 1] > -2.5) & (q[:, 1] < 18.8) & (q[:, 2] < 6.2)]
        used = np.unique(f)
        new = np.zeros(len(p), int)
        new[used] = np.arange(len(used)) + base
        base += len(used)
        out.append((p[used], new[f]))
    return tuple(np.concatenate(k) for k in zip(*out))


def skull_teeth():
    """骷髏岩的上排牙齒（下面空著讓球過）"""
    from shapely.geometry import Polygon
    g = []
    for i in range(6):
        x = (i - 2.5) * 0.54
        w, h2 = 0.235, 0.62 + 0.07 * (i % 2)
        t = Polygon([(-w * 0.9, 0.2), (-w, -h2 * 0.55), (-w * 0.6, -h2), (w * 0.6, -h2), (w, -h2 * 0.55), (w * 0.9, 0.2)])
        k = kit.plate(t, -0.20, 0.20, 'clay', hexa('#fbf0d6') * (0.95 + 0.05 * (i * 7 % 4)), 50)
        k.dark(-h2 - 0.3, 0.1, -0.15)
        g.append(k.turn(x * 0.20).move(x, -0.20 + 0.10 * x * x, 1.52))
    return join(g).on_vertices()


def crag(size, seed=0, step=0.45, grass=0.9, tint=V(1.22, 1.06, 0.86), pillar=0.0, flat=None):
    """海上的岩柱：陡的側面、上面長草。底在 z = -1.5。`flat`：頂端削平在多高"""
    a, b, h = size

    def fn(p):
        w = 1 - pillar * smooth(0, h, p[:, 2]) + 0.12 * smooth(1.2, -0.5, p[:, 2])
        q = np.column_stack([p[:, 0] / w, p[:, 1] / w, p[:, 2]])
        d = block(q, (0, 0, h / 2 - 1.5), (a, b, h / 2 + 1.5), min(a, b) * 0.55) - _craggy(p, seed, 1.0, 0.5)
        return d if flat is None else np.maximum(d, p[:, 2] - flat)
    g = carve(fn, (-a - 1.5, -b - 1.5, -1.6), (a + 1.5, b + 1.5, h + 1.4), step, 'cliff', tint, 55)
    g.dark(-0.4, 0.9, 0.35)
    return g.dust(grass, 0.55, 0.85, seed, 'grass').on_vertices() if grass else g.on_vertices()


# ── 小東西 ──
def cask(s=1.0, seed=0, tint='#a9764a', lie=False):
    """木桶：沒有雪的。`lie`：橫躺著"""
    n = 14
    rng = np.random.default_rng(seed)
    z = np.linspace(0, 1.0, 7)
    r = 0.30 + 0.085 * np.sin(np.pi * z)
    a = np.linspace(0, 2 * np.pi, n * 2 + 1)
    out = []
    for i in range(n):
        q = np.array([a[2 * i] + 0.018, a[2 * i + 1], a[2 * i + 2] - 0.018])
        p = np.stack([np.stack([np.cos(q) * k, np.sin(q) * k, np.full(3, h)], -1) for k, h in zip(r, z)])
        g = surface(p, 'wood', tint=painted(tint) * rng.uniform(0.78, 1.18))
        if (g.n * g.p * [1, 1, 0]).sum() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        out.append(g)
    out.append(lathe([(0.285, 0.0), (0.292, 0.5), (0.285, 1.0)], n, 'wood', hexa('#2a1c12')))
    for h in (0.10, 0.30, 0.70, 0.90):
        k = float(np.interp(h, z, r)) + 0.010
        out.append(lathe([(k - 0.004, h - 0.028), (k + 0.004, h), (k - 0.004, h + 0.028)], n * 2, 'metal', 0.55))
    for h, up in ((0.955, 1), (0.045, -1)):
        d = lathe([(0.0, 0.0), (0.285, 0.0)], n, 'wood', painted(tint) * 0.85, up=False)
        d.n = np.tile(V(0, 0, up), (len(d.p), 1))
        d.uv = d.p[:, :2] / 1.7
        out.append(kit.fix(d).move(0, 0, h))
        rim = [(0.30, h + 0.045 * up), (0.272, h + 0.045 * up), (0.272, h - 0.045 * up)][::up]          # 桶口的木板比蓋子高一點
        out.append(kit.fix(lathe(rim, n, 'wood', painted(tint) * 0.9, up=None)))
    g = join(out)
    if lie:
        g.turn(np.pi / 2, 0).move(0, 0.5, 0.385)
    return g.on_vertices().scale(s)


def crate(s=1.0, seed=0, tint='#b98f62', mark=None):
    """木箱：板子釘的，邊上有框、斜撐"""
    rng = np.random.default_rng(seed)
    g = [box((-0.44, -0.44, 0.04), (0.44, 0.44, 0.96), 'wood', painted(tint) * 0.55, 0.01)]
    for yaw in range(4):
        side = []
        for i in range(4):
            z0 = 0.06 + i * 0.22
            side.append(box((-0.45, -0.475, z0 + 0.006), (0.45, -0.44, z0 + 0.214), 'wood', painted(tint) * rng.uniform(0.80, 1.15), 0.006, seed=i))
        for x in (-0.44, 0.44):
            side.append(box((x - 0.07, -0.51, 0.0), (x + 0.07, -0.47, 1.0), 'wood', painted(tint) * rng.uniform(0.9, 1.1), 0.008))
        for z in (0.07, 0.93):
            side.append(box((-0.37, -0.505, z - 0.07), (0.37, -0.47, z + 0.07), 'wood', painted(tint) * rng.uniform(0.9, 1.1), 0.008, seed=3))
        # 角落被框擋住是黑的：板子切細一點，中間才亮得起來
        g.append(kit.finer(join(side), 0.34).turn(yaw * np.pi / 2))
    for i in range(4):
        x = -0.375 + i * 0.25
        g.append(kit.finer(box((x - 0.12, -0.5, 0.955), (x + 0.12, 0.5, 0.995), 'wood', painted(tint) * rng.uniform(0.85, 1.15), 0.006, seed=i + 9), 0.4))
    if mark:
        g.append(rig.letters(mark, 0.24, 0.0, 0.008, '#3a2418').move(0, -0.482, 0.5))
    return join(g).on_vertices().scale(s)


def torch(high=2.1, seed=0):
    """竹竿火把"""
    rng = np.random.default_rng(seed)
    z = np.linspace(-0.3, high, 8)
    g = [tube(np.column_stack([0.02 * np.sin(z * 2 + seed), 0 * z, z]), 0.045, 8, 'gloss', hexa('#c2a35e'), caps='wood')]
    for q in np.arange(0.2, high, 0.38):
        g.append(tube(np.array([(0.02 * np.sin(q * 2 + seed), 0, q - 0.012), (0.02 * np.sin(q * 2 + seed), 0, q + 0.012)]), 0.052, 8, 'gloss', hexa('#8c6f3a'), caps=None))
    g.append(lathe([(0.05, high - 0.28), (0.10, high - 0.10), (0.13, high + 0.10), (0.10, high + 0.10), (0.0, high + 0.02)], 10, 'bark', hexa('#b98a52') * 2.4))
    for k in range(3):
        g.append(tube(np.array([(0, 0, high - 0.20 + 0.10 * k), (0, 0, high - 0.17 + 0.10 * k)]), 0.085 + 0.022 * k, 10, 'cloth', hexa(ROPE), caps=None))
    f = lathe([(0.0, 0.0), (0.075, 0.05), (0.085, 0.12), (0.05, 0.24), (0.018, 0.34), (0.0, 0.40)], 8, 'glow', V(1.7, 0.62, 0.12))
    f.tint *= (0.75 + 0.9 * smooth(0.35, 0.05, f.p[:, 2]))[:, None] * V(1, 1, 1)
    g.append(f.turn(rng.uniform(0, 6)).move(0, 0, high + 0.06))
    return join(g).on_vertices()


def candles(n=4, seed=0, top=0.30):
    """幾根燒到一半的蠟燭，蠟流了一地。`top`：最高的一根多高"""
    rng = np.random.default_rng(seed)
    wax = hexa('#efe2c0')
    g = [lathe([(0.0, 0.03), (0.13, 0.028), (0.21, 0.014), (0.25, -0.02)][::-1], 14, 'gloss', wax * 0.9)]
    a0 = rng.uniform(0, 6)
    for i in range(n):
        a = a0 + i * 2 * np.pi / max(n - 1, 1)
        d = 0.0 if i == 0 else rng.uniform(0.11, 0.15)
        high, r = top * (1.0 if i == 0 else rng.uniform(0.35, 0.75)), rng.uniform(0.036, 0.046)
        one = [lathe([(r * 1.7, 0.0), (r * 1.15, 0.03), (r, 0.07), (r * 0.98, high - 0.02), (r * 1.06, high), (r * 0.72, high + 0.004), (0.0, high - 0.014)], 10, 'gloss', wax)]
        for k in range(3):                                                      # 流下來的蠟
            q, long = rng.uniform(0, 6.28), rng.uniform(0.3, 0.75) * high
            x, y = np.cos(q) * r * 0.98, np.sin(q) * r * 0.98
            one.append(tube(np.array([(x, y, high - 0.003), (x * 1.08, y * 1.08, high - long * 0.6), (x * 1.1, y * 1.1, high - long)]), np.array([0.006, 0.008, 0.012]), 6, 'gloss', wax * 1.05, caps='gloss'))
        one.append(tube(np.array([(0, 0, high - 0.015), (0.003, 0, high + 0.028)]), 0.004, 5, 'cloth', hexa('#2a211a'), caps=None))
        f = lathe([(0.0, 0.0), (0.014, 0.012), (0.017, 0.030), (0.010, 0.062), (0.004, 0.088), (0.0, 0.104)], 7, 'glow', V(1.9, 0.86, 0.24))
        f.tint *= (0.8 + 0.8 * smooth(0.09, 0.01, f.p[:, 2]))[:, None]
        one.append(f.move(0, 0, high + 0.018))
        g.append(join(one).move(np.cos(a) * d, np.sin(a) * d, 0))
    return join(g).on_vertices()


def starfish(r=0.17, tint='#e2703a', seed=0):
    a = np.linspace(0, 2 * np.pi, 11)
    rr = np.where(np.arange(11) % 2, 0.36, 1.0) * r
    ring = np.column_stack([np.cos(a) * rr, np.sin(a) * rr, 0 * a + 0.004])
    mid = np.column_stack([np.cos(a) * rr * 0.5, np.sin(a) * rr * 0.5, np.where(np.arange(11) % 2, 0.022, 0.040) * r / 0.17])
    p = np.stack([ring, mid, np.tile([0, 0, 0.055 * r / 0.17], (11, 1))])
    g = up_side(surface(p, 'clay', tint=hexa(tint)))
    return g.turn(seed).on_vertices()


def shell(r=0.10, tint='#f2d9c4', seed=0):
    """扇貝"""
    a = np.linspace(-1.15, 1.15, 13)
    t = np.linspace(0, 1, 5)
    rib = 1 + 0.10 * np.cos(np.arange(13) * np.pi)
    p = np.stack([np.column_stack([np.sin(a) * r * q * rib, np.cos(a) * r * q * rib - r * 0.4, 0.45 * r * np.sin(np.pi * min(q * 0.80 + 0.15, 1.0)) * (0.85 + 0.15 * rib)]) for q in t])
    g = up_side(surface(p, 'gloss', tint=hexa(tint)))
    g.tint *= np.tile(np.where(np.arange(13) % 2, 0.80, 1.08), 5)[:, None]
    return g.turn(seed).on_vertices()


def coral(s=0.5, tint='#e0584a', seed=0):
    """樹枝狀的珊瑚"""
    rng = np.random.default_rng(seed)
    g = []

    def grow(p, d, r, k):
        e = p + d * s * rng.uniform(0.28, 0.42)
        g.append(tube(np.array([p, (p + e) / 2 + rng.normal(0, 0.02, 3) * s, e]), np.array([r, r * 0.9, r * 0.78]), 6, 'clay', hexa(tint) * rng.uniform(0.8, 1.2), caps='clay'))
        if k:
            for _ in range(2 if k < 3 else 3):
                grow(e, unit(d + rng.normal(0, 0.55, 3) + Z * 0.25), r * 0.76, k - 1)
    grow(V(0, 0, -0.03), Z, 0.085 * s, 3)
    return join(g).on_vertices()


def driftlog(long=2.4, r=0.17, seed=0):
    """沖上岸的漂流木"""
    rng = np.random.default_rng(seed)
    x = np.linspace(-long / 2, long / 2, 9)
    p = np.column_stack([x, 0.14 * np.sin(x * 1.3 + seed), r * 0.75 + 0.05 * np.sin(x * 2 + seed)])
    g = [tube(p, r * (1 - 0.35 * np.linspace(0, 1, 9) ** 1.5), 10, 'bark', hexa('#d9cbb2') * 4.2, caps='wood', seed=seed, bulge=0.12)]
    for i in range(3):
        k = int(rng.integers(2, 7))
        d = unit(V(rng.normal(0.4, 0.3), rng.choice([-1, 1]) * 0.8, rng.uniform(0.3, 0.9)))
        g.append(tube(np.array([p[k], p[k] + d * r * 2.0, p[k] + d * r * 3.4 + Z * 0.05]), np.array([r * 0.42, r * 0.30, r * 0.12]), 7, 'bark', hexa('#d9cbb2') * 4.0, seed=i))
    return join(g).on_vertices()


def bigleaf(s=1.0, seed=0, tint='#5f9e3a', n=9, stem=0.35):
    """大葉子的熱帶植物：一叢寬寬的葉子往外彎"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(n):
        k = i / max(n - 1, 1)
        q = 2.399963 * i + rng.normal(0, 0.2)
        long, lift, bend = (1.0 + 0.25 * k) * rng.uniform(0.85, 1.1), 0.75 + 0.55 * k, 1.55 - 0.6 * k
        t = np.linspace(0, 1, 9)
        ang = lift - bend * t**1.3
        rib = np.column_stack([np.cumsum(np.cos(ang)) / 9 * long, 0 * t, stem * (0.4 + 0.6 * k) + np.cumsum(np.sin(ang)) / 9 * long])
        w = 0.27 * np.sin(np.pi * np.clip(t * 0.93 + 0.06, 0, 1)) ** 0.75
        fold = 0.32 * w
        p = np.stack([rib + V(0, -1, 0) * w[:, None] + Z * fold[:, None], rib + V(0, -0.5, 0) * w[:, None] + Z * fold[:, None] * 0.62, rib, rib + V(0, 0.5, 0) * w[:, None] + Z * fold[:, None] * 0.62, rib + V(0, 1, 0) * w[:, None] + Z * fold[:, None]], 1)
        c = hexa(tint) * rng.uniform(0.75, 1.2)
        f = up_side(surface(p, 'leaf', tint=c))
        f.n = unit(f.n + Z * 0.3)
        f.tint *= np.tile([1.10, 0.92, 1.35, 0.92, 1.10], 9)[:, None] * (0.55 + 0.55 * np.repeat(t, 5))[:, None]
        f.sway[:] = np.repeat(t, 5) * 0.7
        both = both_sides(f, 0.55)
        stalk = tube(np.array([(0, 0, 0), rib[0] * [0.5, 1, 0.75], rib[0]]), 0.018, 4, 'leaf', c * 0.8, caps=None)
        g.append(join([both, stalk]).turn(q))
    return join(g).on_vertices().scale(s)


def hibiscus(s=1.0, seed=0, tint='#d8344f'):
    """開紅花的灌木"""
    rng = np.random.default_rng(seed)
    g = [town.crown((0, 0, 0.42), 0.55, 90, '#4f8a3c', seed)]
    for i in range(9):
        q, b = rng.uniform(0, 2 * np.pi), rng.uniform(0.15, 1.35)
        d = V(np.cos(q) * np.cos(b), np.sin(q) * np.cos(b), np.sin(b))
        at = V(0, 0, 0.42) + d * 0.57
        x = unit(np.cross(d, Z + 0.01))
        y = np.cross(d, x)
        for k in range(5):
            e = x * np.cos(k * 1.2566) + y * np.sin(k * 1.2566)
            f = np.cross(d, e)
            pts = np.array([at, at + e * 0.075 + f * 0.05 + d * 0.03, at + e * 0.12 + d * 0.035, at + e * 0.075 - f * 0.05 + d * 0.03])
            pet = kit.fix(Part(pts, [[0, 1, 2], [0, 2, 3]], np.tile(d, (4, 1)), pts[:, :2], 'cloth', hexa(tint) * [1.2, 1, 1]))
            pet.tint[0] *= 0.35
            g.append(both_sides(pet, 0.7))
        g.append(tube(np.array([at, at + d * 0.10]), 0.010, 4, 'clay', hexa('#f4cf4a')))
    return join(g).on_vertices().scale(s)


def rowboat(long=4.2, wide=0.95, seed=0, tint='#2f7f8c', inside='#c9a477'):
    """小船：船頭朝 +x，船底在 z = 0"""
    h = Hull(long, wide, 0.30, 0.52, sheer=(0.18, 0.30), rake=(0.10, 0.35), stern=0.80, tumble=0.0, bow=2.2)
    rng = np.random.default_rng(seed)
    g = h.strakes(6, lambda f, r: (painted(tint) if f < 0.75 else painted('#efe3c6')) * r.uniform(0.85, 1.12), seed, s0=0.05, piece=9, step=0.42, keep=lambda *a: True)
    t = np.linspace(-0.995, 0.985, 18)
    for side in (-1, 1):
        s = np.linspace(0.06, 1.0, 8)
        k = surface(np.stack([h.at(q * np.ones(8), s, side, -0.045) for q in t]), 'wood', tint=painted(inside))
        if (k.n[:, 1] * side).mean() > 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        g += [k, sweep(h.rail_path(-1.0, 0.99, 20, 1.0, side, -0.02), 0.09, 0.06, 'wood', painted('#8a5a3a'))]
    a, b = h.at(-1.0 * np.ones(6), np.linspace(0.05, 1, 6), -1), h.at(-1.0 * np.ones(6), np.linspace(0.05, 1, 6), 1)
    for x, c, way in ((-0.02, tint, 1), (0.02, inside, -1)):
        k = surface(np.stack([a, (a + b) / 2, b], 1) + V(x, 0, 0), 'wood', tint=painted(c))
        if k.n[:, 0].mean() * way > 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        g.append(k)
    return h, join(g).on_vertices().move(0, 0, 0.30)


