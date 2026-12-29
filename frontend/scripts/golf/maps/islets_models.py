"""「跳島」的模型：花瓶岩、海龜、拼板舟、飛魚、風獅爺、閩南厝、莒光樓、坑道、浪管、芹壁的石頭屋、彩虹橋、小管船。"""
import pathlib
import sys

import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely.affinity import scale, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
import sculpt as sc
import town
from kit import V, box, hexa, join, lathe, mesh, rot, smooth, spline, surface, tube, unit
from pirate_models import both_sides, eyeball, up_side
from taiwan_models import ball, bricks, coat, drum, flip, quads, rod, shell

Z = V(0, 0, 1)
WHITE, INK, RED, GOLD = '#f4f1e8', '#23262b', '#c8372b', '#e9b83a'
CORAL = V(2.5, 2.1, 1.62)


def near(p, count, seed, stretch=(1, 1, 1)):
    """皮膚、龜殼上一格一格的花紋：離最近的兩個點差多少（0 是在交界線上）"""
    q = p * np.asarray(stretch, float)
    rng = np.random.default_rng(seed)
    pts = q[rng.choice(len(q), min(len(q), count * 14), replace=False)]
    keep = [pts[0]]
    d = np.linalg.norm(pts - keep[0], axis=1)
    for _ in range(count - 1):            # 盡量散開
        i = int(np.argmax(d))
        keep.append(pts[i])
        d = np.minimum(d, np.linalg.norm(pts - pts[i], axis=1))
    e, _ = cKDTree(np.array(keep)).query(q, k=2)
    return e[:, 1] - e[:, 0]


def ringed(rim, stages, layer, tint, seed=0, noise=0.0, rows=3, uv=5.0):
    """從一圈邊線往下長出來的岩石：`stages`：(縮放, 高度 或 None, 往外多少)。高度 None 就是邊線自己的高度"""
    rim = np.asarray(rim, float)
    c = rim[:, :2].mean(0)
    way = unit(rim[:, :2] - c)
    keys = []
    for s, z, out in stages:
        xy = c + (rim[:, :2] - c) * s + way * out
        keys.append(np.column_stack([xy, rim[:, 2] + z[0] if isinstance(z, tuple) else np.full(len(rim), z)]))
    keys = np.array(keys)
    t = np.linspace(0, len(keys) - 1, (len(keys) - 1) * rows + 1)
    from scipy.interpolate import PchipInterpolator
    g = PchipInterpolator(np.arange(len(keys)), keys, axis=0)(t)
    if noise:
        n = kit.N0(g.reshape(-1, 3) * [0.55, 0.55, 0.9] + seed * 9, 1, 3).reshape(g.shape[:2]) + 0.4 * kit.N0(g.reshape(-1, 3) * 1.7 + seed, 1, 2).reshape(g.shape[:2])
        fade = smooth(0.0, 1.3, t)[:, None]
        g[..., :2] += np.broadcast_to(way, g[..., :2].shape) * (n * fade * noise)[..., None]
    g = np.concatenate([g, g[:, :1]], 1)
    part = surface(g, layer, tint=tint)
    if (part.n[:, :2] * (part.p[:, :2] - c)).sum() < 0:
        flip(part)
    part.uv = part.uv * (kit.REPEAT[layer] / uv) if uv else part.uv
    return part


# ── 小琉球 ──
def vase(rim, foot=-1.7, seed=0):
    """花瓶岩：上面很大、底下被海水磨得細細的珊瑚礁岩。`rim`：頂上那一圈"""
    g = ringed(rim, [(1.0, (0.10,), 0.0), (1.0, (-0.05,), 0.45), (1.0, (-0.45,), 0.75), (0.96, (-1.2,), 0.45), (0.80, (-2.1,), 0.1), (0.56, 1.75, 0.0), (0.43, 0.85, 0.0), (0.42, 0.10, 0.0), (0.52, -0.6, 0.0), (0.66, foot, 0.0)], 'cliff', CORAL, seed, 0.55, 4)
    z = g.p[:, 2]
    dark = 0.52 + 0.48 * smooth(-0.75, 0.25, g.n[:, 2])
    wet = 1 - 0.45 * smooth(0.45, 0.10, z)
    g.tint = g.tint * (dark * wet)[:, None]
    top = smooth(0.35, 0.75, g.n[:, 2]) * smooth(1.6, 2.4, z)
    g.tint = g.tint * (1 - 0.7 * top)[:, None] + V(0.30, 0.44, 0.17) * (0.7 * top)[:, None]
    return g.on_vertices()


SKIN, PALE, OLIVE = '#64834f', '#d3c890', '#7a6a34'


def scutes(rim, seed=0):
    """大海龜的背甲：果嶺外面那一圈一片一片的緣盾，往外斜到水裡"""
    n = len(rim)
    rim = np.asarray(rim, float)
    c = rim[:, :2].mean(0)
    way = unit(rim[:, :2] - c)
    low = rim[:, 2].min()
    prof = [(0.0, 0.02), (0.22, 0.06), (0.62, -0.12), (1.05, -0.50), (1.38, -1.00), (1.46, -1.22), (1.20, -1.42), (0.4, -1.75), (-1.0, -2.1)]
    g = np.stack([np.column_stack([rim[:, :2] + way * a, np.where(k < 3, rim[:, 2], low) + b if k < 3 else np.minimum(rim[:, 2], low + 0.2) + b]) for k, (a, b) in enumerate(prof)])
    # 每一片中間鼓一點、交界有一條淺色的縫
    per = 6
    u = (np.arange(n) % per) / per
    lift = np.sin(np.pi * u) ** 0.5 * 0.10
    for k in (2, 3, 4):
        g[k, :, :2] += way * lift[:, None] * 0.9
        g[k, :, 2] += lift * 0.7

    def color(i, j):
        if i >= 5:
            return '#d9cf9a'
        if i == 4:
            return '#c9b878'
        if j % per == 0:
            return '#d8c78a'
        return ('#5f7a3a', '#6b8540', '#56703a')[(j // per) % 3] if i > 0 else '#8a9a55'
    part = shell(g, color, 'gloss', True)
    m = part.p[:, :2] - c
    if (part.n[:, :2] * m).sum() < 0:
        flip(part)
    return part.on_vertices()


def _reptile(p, count, seed, stretch=(1, 1, 1), line=0.05):
    """海龜的皮：深色的大塊鱗片，中間是淺色的線"""
    k = smooth(line * 0.4, line * 2.6, near(p, count, seed, stretch))
    base = coat(SKIN, 'gloss') * (0.80 + 0.35 * smooth(-0.5, 1.0, kit.N0(p * 0.9 + seed, 1, 2)))[:, None]
    return sc.blend(k, np.broadcast_to(coat(PALE, 'gloss'), p.shape), base)


def turtle_head():
    """大海龜的頭：臉朝 -y，脖子根部在原點、水面在 z = 0"""
    def fn(p):
        m = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        d = sc.limb(m, (0, 0.8, -0.10), (0, -1.6, 0.62), 0.92, 0.80)
        d = sc.weld(d, sc.ball(m, (0, -2.55, 1.02), (1.12, 1.35, 0.98)), 0.5)
        d = sc.weld(d, sc.ball(m, (0.42, -2.75, 0.80), (0.75, 0.95, 0.68)), 0.3)       # 臉頰
        d = sc.weld(d, sc.limb(m, (0, -3.35, 1.05), (0, -3.86, 0.62), 0.50, 0.24), 0.30)  # 喙
        d = sc.weld(d, sc.ball(m, (0.62, -2.98, 1.58), (0.42, 0.44, 0.30)), 0.18)       # 眼皮
        # 嘴巴：一條往上翹的線
        z0 = 0.56 + 0.10 * np.abs(p[:, 0]) + 0.16 * smooth(-3.3, -2.3, p[:, 1])
        return sc.cut(d, np.maximum(np.abs(p[:, 2] - z0) - 0.035, p[:, 1] + 2.35), 0.05)

    def color(p, n):
        c = _reptile(p, 46, 5, line=0.075)
        x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        beak = smooth(-3.42, -3.62, y)
        c = sc.blend(beak * 0.9, c, np.broadcast_to(coat('#c9b87e', 'gloss'), p.shape))
        under = smooth(0.42, 0.10, z + 0.10 * kit.N0(p, 1, 2))
        c = sc.blend(under, c, np.broadcast_to(coat('#e6dcb4', 'gloss'), p.shape))
        z0 = 0.56 + 0.10 * x + 0.16 * smooth(-3.3, -2.3, y)
        mouth = (np.abs(z - z0) < 0.05) & (y < -2.3)
        return np.where(mouth[:, None], coat('#4a3a2a', 'gloss'), c)
    g = [sc.dye(sc.carve(fn, (-1.6, -4.3, -1.2), (1.6, 1.8, 2.3), 0.09, 'gloss'), color)]
    for s in (-1, 1):
        g.append(eyeball((s * 0.80, -3.08, 1.42), (s * 0.80, -0.62, 0.10), 0.33, '#f3ecd2', '#14110e', 0.74))
        g.append(ball((s * 0.13, -3.86, 0.82), 0.045, '#3a2d20', 'gloss', 1))
    return join(g).on_vertices()


def flipper(long=4.6, wide=1.35, seed=0, side=1):
    """鰭足：根部在原點，往 +x 伸、尾端往 +y 彎"""
    t = np.linspace(0, 1, 15)
    c = np.column_stack([long * (t - 0.10 * t**3), 0.30 * long * t**2.1, 0.10 * np.sin(t * 2.6)])
    w = wide * np.interp(t, [0, 0.12, 0.38, 0.65, 0.88, 1.0], [0.42, 0.62, 0.62, 0.46, 0.24, 0.03])
    h = 0.24 * np.interp(t, [0, 0.2, 0.6, 1.0], [1.35, 1.0, 0.55, 0.06])
    d = unit(np.gradient(c, axis=0))
    n = unit(np.cross(Z, d))
    a = np.linspace(0, 2 * np.pi, 19)[:-1]
    p = c[:, None] + n[:, None] * (w[:, None] * np.cos(a))[..., None] + Z * (h[:, None] * np.sin(a))[..., None]
    p = np.concatenate([p, p[:, :1]], 1)
    q = p.reshape(-1, 3) if side > 0 else p.reshape(-1, 3) * [-1, 1, 1]
    g = surface(q.reshape(p.shape), 'gloss')
    if (g.n * (g.p - np.repeat(c * [side, 1, 1], p.shape[1], 0))).sum() < 0:
        flip(g)
    g = kit.finer(g, 0.13)
    g.tint = np.where((g.n[:, 2] > -0.25)[:, None], _reptile(g.p, 40, seed + 3, line=0.075), coat('#e6dcb4', 'gloss'))
    return g.on_vertices()


def turtle(seed=0, s=1.0, tint=OLIVE):
    """游水的小海龜：頭朝 +x，水面大約在 z = 0.1"""
    t, a = np.linspace(0, 1, 8), np.linspace(0, 2 * np.pi, 25)
    x, y = np.cos(a) * 0.62 * t[:, None] * (1 + 0.10 * np.cos(a)), np.sin(a) * 0.50 * t[:, None]
    z = 0.30 * np.sqrt(np.maximum(1 - t[:, None] ** 2.4, 0)) + 0.02 * np.cos(a * 6) * t[:, None]
    p = np.stack([x, y, z], -1)
    line = lambda i, j: (i == 6) or (j % 4 == 0 and i > 1) or i == 2
    g = [up_side(shell(p, lambda i, j: '#cdb87a' if line(i, j) else ('#6a5a2c', '#7d6a34', '#5c5230')[(j // 4 + i // 3) % 3], 'gloss'))]
    g.append(flip(up_side(shell(p * [0.98, 0.98, -0.35], lambda i, j: '#e2d6a4', 'gloss'))))
    g.append(ball((0.80, 0, 0.12), 0.15, SKIN, 'gloss', 1)), g.append(rod((0.5, 0, 0.05), (0.78, 0, 0.11), 0.10, SKIN, 'gloss', 7))
    for k in (-1, 1):
        g.append(ball((0.87, k * 0.09, 0.17), 0.035, INK, 'gloss', 1))
        for c0, c1, c2, wide in (((0.42, k * 0.36, 0.04), (0.48, k * 0.82, 0.10), (0.10, k * 1.12, 0.02), 0.13), ((-0.45, k * 0.28, 0.02), (-0.66, k * 0.46, 0.02), (-0.84, k * 0.48, 0.0), 0.09)):
            q = spline([c0, c1, c2], 7)
            u = np.linspace(-1, 1, 5)
            d = unit(np.gradient(q, axis=0))
            n = unit(np.cross(Z, d))
            w = wide * np.sin(np.linspace(0.55, 3.0, 7))
            f = up_side(surface(q[:, None] + n[:, None] * (w[:, None] * u)[..., None] + Z * (0.03 * (1 - u**2))[None, :, None], 'gloss', tint=coat(SKIN, 'gloss')))
            g.append(both_sides(f, 0.9, 0.012))
    return join(g).scale(s).on_vertices()


def painted_on(F, g, zf, tint, layer='glow', lift=0.014, cell=0.5):
    """平面上的圖案貼在有高低的果嶺上"""
    x0, y0, x1, y1 = g.bounds
    tri = []
    xs, ys = np.arange(x0, x1 + cell, cell), np.arange(y0, y1 + cell, cell)
    for a, b in zip(xs, xs[1:]):
        for c, d in zip(ys, ys[1:]):
            for q in shapely.get_parts(g.intersection(rect(a, c, b, d))):
                if q.geom_type == 'Polygon' and q.area > 1e-5:
                    tri += [np.array(shapely.geometry.polygon.orient(t).exterior.coords)[:3] for t in shapely.get_parts(shapely.constrained_delaunay_triangles(q))]
    q = np.array(tri).reshape(-1, 2)
    p = np.array([F(u, v, h + lift) for (u, v), h in zip(q, zf(q[:, 0], q[:, 1]))])
    return kit.Part(p, np.arange(len(p)).reshape(-1, 3), np.tile(Z, (len(p), 1)), q / 2, layer, tint).on_vertices()


def lay_lines(F, shape, zf):
    """果嶺上龜殼的紋路：草皮上顏色深一點的線，中間一排六角形、兩邊往外分"""
    x0, y0, x1, y1 = shape.bounds
    cy, r = (y0 + y1) / 2, (y1 - y0) / 6.4
    line = []
    for k in range(-2, 3):
        c = cy + k * r * 1.5
        hexa_ = [(np.cos(a) * r * 0.98, c + np.sin(a) * r * 0.86) for a in np.arange(6) * np.pi / 3]
        line.append(LineString(hexa_ + hexa_[:1]))
        for s in (-1, 1):
            line.append(LineString([(s * r * 0.98, c), (s * 9, c + (c - cy) * 0.35)]))
    return painted_on(F, shapely.union_all(line).buffer(0.055).intersection(shape), zf, V(0.52, 0.60, 0.36), 'turf', 0.012)


# ── 蘭嶼 ──
def _lay(shapes, at, seed=0, lift=0.014, layer='painted', cell=0.34):
    """把平面圖案貼到彎彎的船殼上。`shapes`：[(圖案, 顏色)]，座標是（船身方向, 高低 0～1）；`at(s, h)` → 位置、法線"""
    g = []
    for shape, color in shapes:
        tri = []
        x0, y0, x1, y1 = shape.bounds
        n = max(1, int(np.ceil((x1 - x0) / cell)))
        m = max(1, int(np.ceil((y1 - y0) / 0.25)))
        xs, ys = np.linspace(x0, x1, n + 1), np.linspace(y0, y1, m + 1)
        for i in range(n):
            for j in range(m):
                c = shape.intersection(rect(xs[i], ys[j], xs[i + 1], ys[j + 1]))
                for q in shapely.get_parts(c):
                    if q.geom_type == 'Polygon' and q.area > 1e-6:
                        for t in shapely.get_parts(shapely.constrained_delaunay_triangles(q)):
                            tri.append(np.array(shapely.geometry.polygon.orient(t).exterior.coords)[:3])
        if not tri:
            continue
        q = np.array(tri).reshape(-1, 2)
        p, nrm = at(q[:, 0], q[:, 1])
        f = np.arange(len(p)).reshape(-1, 3)
        if np.einsum('ij,ij->i', np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]), nrm[f[:, 0]]).sum() < 0:
            f = f[:, ::-1]
        g.append(kit.Part(p + nrm * lift, f, nrm, q / 2, layer, coat(color, layer)))
    return join(g)


def sun_eye(x, y, r, k):
    """船眼：同心圓加上一圈尖尖的光芒。`k`：高低方向要縮多少（圖案座標的高低是 0～1）"""
    star = Polygon([(np.cos(q) * r * (1.0 if i % 2 else 0.72), np.sin(q) * r * (1.0 if i % 2 else 0.72)) for i, q in enumerate(np.linspace(0, 2 * np.pi, 25)[:-1])])
    disc = lambda q: Point(0, 0).buffer(r * q, 12)
    put = lambda s: translate(scale(s, 1, k, origin=(0, 0)), x, y)
    return [(put(star), INK), (put(disc(0.68).difference(disc(0.52))), WHITE), (put(disc(0.52).difference(disc(0.34))), RED), (put(disc(0.34).difference(disc(0.18))), WHITE), (put(disc(0.18)), INK)]


def tatala(y, half, top, keel, prow=None, stern=None, seed=0, lid=None):
    """拼板舟的外殼：紅、白、黑三色。`y` 船身方向每一站，`half` 船舷離中線多遠，`top` 船舷多高，`keel` 船底多深（都跟 `y` 一樣長）；
    `prow`、`stern`：尖端 (y, 多高)，不給就是切平的；切平的船頭用一塊板子封到 `lid` 這麼高"""
    y, half, top, keel = (np.asarray(q, float) for q in (y, half, top, keel))
    ends = []
    if stern:
        t = np.linspace(0, 1, 9)[:-1]
        k = t**0.62
        y = np.r_[stern[0] + (y[0] - stern[0]) * t, y]
        ends.append(8)
        half, top, keel = np.r_[half[0] * k + 0.03, half], np.r_[stern[1] + (top[0] - stern[1]) * (1 - (1 - t) ** 1.7), top], np.r_[stern[1] - 0.25 + (keel[0] - stern[1] + 0.25) * (1 - (1 - t) ** 2.4), keel]
    if prow:
        t = np.linspace(0, 1, 9)[1:]
        k = (1 - t) ** 0.62
        y = np.r_[y, y[-1] + (prow[0] - y[-1]) * t]
        half, top, keel = np.r_[half, half[-1] * k + 0.03], np.r_[top, top[-1] + (prow[1] - top[-1]) * t**1.7], np.r_[keel, keel[-1] + (prow[1] - 0.25 - keel[-1]) * t**2.4]
    h = np.array([0.0, 0.12, 0.30, 0.52, 0.76, 1.0])       # 0 船底、1 船舷
    w = np.array([0.03, 0.36, 0.66, 0.87, 0.97, 1.0])
    s = np.r_[0, np.cumsum(np.hypot(np.diff(y), np.diff(half)))]
    g = []
    long = s[-1]
    for side in (-1, 1):
        P = np.stack([np.column_stack([side * half * b, y, keel + (top - keel) * a]) for a, b in zip(h, w)], 1)
        du, dv = np.gradient(P, axis=0), np.gradient(P, axis=1)
        N = unit(np.cross(du, dv))
        if (N[..., 0] * side).sum() < 0:
            N = -N

        def at(a, b, P=P, N=N):
            i = np.clip(np.searchsorted(s, a, 'right') - 1, 0, len(s) - 2)
            j = np.clip(np.searchsorted(h, b, 'right') - 1, 0, len(h) - 2)
            u, v = np.clip((a - s[i]) / np.maximum(s[i + 1] - s[i], 1e-9), 0, 1)[:, None], np.clip((b - h[j]) / (h[j + 1] - h[j]), 0, 1)[:, None]
            mix = lambda q: q[i, j] * (1 - u) * (1 - v) + q[i + 1, j] * u * (1 - v) + q[i, j + 1] * (1 - u) * v + q[i + 1, j + 1] * u * v
            return mix(P), unit(mix(N))
        base = surface(P, 'painted', tint=coat(WHITE))
        if (base.n[:, 0] * side).sum() < 0:
            flip(base)
        g.append(base)
        band = [(rect(0, 0, long, 0.30), RED), (rect(0, 0.93, long, 1.0), RED), (rect(0, 0.30, long, 0.34), INK), (rect(0, 0.88, long, 0.93), INK)]
        n = int(long / 0.42)
        zig = [Polygon([((i + 0.02) * long / n, 0.70), ((i + 0.98) * long / n, 0.70), ((i + 0.5) * long / n, 0.86)]) for i in range(n)]
        dia = [Polygon([((i + 0.5) * long / n, 0.385), ((i + 0.92) * long / n, 0.42), ((i + 0.5) * long / n, 0.455), ((i + 0.08) * long / n, 0.42)]) for i in range(n)]
        band += [(shapely.union_all(zig[::2]), INK), (shapely.union_all(zig[1::2]), RED), (rect(0, 0.665, long, 0.69), INK), (shapely.union_all(dia), INK), (rect(0, 0.475, long, 0.495), RED)]
        tall = float(np.median(top - keel))
        spots = [2.2] * bool(stern) + [long - 2.4] * bool(prow)
        band = [(b.difference(shapely.union_all([scale(Point(q, 0.60).buffer(0.62, 12), 1, 1 / tall) for q in spots])) if spots and i > 3 else b, c) for i, (b, c) in enumerate(band)]
        for q in spots:
            band += sun_eye(q, 0.60, 0.52, 1 / tall)
        g.append(_lay(band, at, seed))
    if lid is not None and not prow:
        side = np.column_stack([half[-1] * w, keel[-1] + (top[-1] - keel[-1]) * h])
        end = Polygon(np.vstack([side, side[::-1] * [-1, 1]])).buffer(-0.01).intersection(rect(-9, -9, 9, lid))
        g.append(kit.plate(end, y[-1] - 0.06, y[-1] - 0.01, 'painted', coat(RED)))
    rail = [np.column_stack([k * half, y, top]) for k in (-1, 1)]
    g += [tube(q, 0.055, 6, 'painted', coat(INK), caps='painted') for q in rail]
    g.append(tube(np.column_stack([0 * y, y, keel - 0.02]), 0.06, 6, 'painted', coat(INK), caps='painted'))
    for e in (prow, stern):
        if e:                    # 船頭船尾插的羽毛飾
            d = 1 if e is prow else -1
            g.append(rod((0, e[0] - 0.05 * d, e[1] - 0.1), (0, e[0] + 0.10 * d, e[1] + 0.62), 0.022, '#8a6a4a', 'wood', 5))
            for i in range(9):
                a = i * 2.4
                q = V(0, e[0] + 0.10 * d, e[1] + 0.30 + i * 0.04)
                g.append(tube(np.array([q, q + V(np.cos(a) * 0.16, np.sin(a) * 0.16, 0.10), q + V(np.cos(a) * 0.26, np.sin(a) * 0.26, -0.02)]), np.array([0.018, 0.03, 0.004]), 4, 'cloth', coat(('#2b2420', '#c8372b', '#f0e6d2')[i % 3], 'cloth'), caps=None))
    return join(g).on_vertices()


SEA, SILVER, WING = '#2f6f9f', '#dfe9ee', '#5fb0d8'


def flyfish(long=1.0, gape=0.0, spread=1.0, fine=1):
    """飛魚：頭朝 +y，中心在原點，長 `long`。胸鰭張開像翅膀。`gape`：嘴巴張多大（長度的幾倍）"""
    y = np.array([-0.40, -0.30, -0.12, 0.08, 0.24, 0.36, 0.44, 0.485])
    rx = np.array([0.018, 0.042, 0.078, 0.092, 0.088, 0.070, 0.044, 0.018])
    rz = np.array([0.030, 0.055, 0.088, 0.100, 0.094, 0.074, 0.046, 0.016])
    if gape:
        y, rx, rz = np.r_[y[:6], 0.455], np.r_[0.018, 0.048, np.array([0.52, 0.74, 0.90, 0.98, 1.0]) * gape], np.r_[0.030, 0.060, np.array([0.60, 0.80, 0.94, 0.99, 1.0]) * gape * 0.86]
    n = 9 * fine + 3
    k = 12 * fine
    yy = np.interp(np.linspace(0, len(y) - 1, n), np.arange(len(y)), y)
    X, Zr = np.interp(yy, y, rx), np.interp(yy, y, rz)
    a = np.linspace(0, 2 * np.pi, k + 1)
    p = np.stack([np.cos(a) * X[:, None], np.broadcast_to(yy[:, None], (n, k + 1)), np.sin(a) * Zr[:, None]], -1)
    g = surface(p, 'gloss')
    if (g.n * (g.p * [1, 0, 1])).sum() < 0:
        flip(g)
    up = g.p[:, 2] / np.maximum(np.repeat(Zr, k + 1), 1e-6)
    side = smooth(0.18, 0.42, up)
    g.tint = sc.blend(side, np.broadcast_to(coat(SILVER, 'gloss'), g.p.shape), np.broadcast_to(coat(SEA, 'gloss', 0.8), g.p.shape))
    line = smooth(0.10, 0.04, np.abs(up - 0.26))
    g.tint = sc.blend(line * 0.7, g.tint, np.broadcast_to(coat('#9fd8ee', 'gloss'), g.p.shape))
    out = [g]
    if gape:
        t = np.linspace(0, 1, 6)
        r = gape * (0.97 - 0.50 * t**1.5)
        q = np.stack([np.cos(a) * r[:, None], np.broadcast_to((0.455 - 0.30 * t)[:, None], (6, k + 1)), np.sin(a) * 0.86 * r[:, None]], -1)
        m = surface(q, 'gloss', tint=coat('#b5413f', 'gloss'))
        if (m.n * (m.p * [1, 0, 1])).sum() > 0:
            flip(m)
        m.tint = m.tint * (1 - 0.75 * np.repeat(t, k + 1))[:, None]
        out.append(m)
        e = q[-1]
        out.append(mesh(np.vstack([e[:-1], e.mean(0)]), [(i, k, (i + 1) % k) for i in range(k)], 'gloss', 90, coat('#3a1418', 'gloss')))
        if out[-1].n[:, 1].mean() < 0:
            flip(out[-1])
        lip = np.column_stack([np.cos(a) * gape, np.full(k + 1, 0.455), np.sin(a) * gape * 0.86])
        out.append(tube(lip, 0.016, 7, 'gloss', coat('#f2b9a0', 'gloss'), caps=None))
    ex, ey, ez = (float(np.interp(0.36, y, rx)) * 0.93, 0.36, float(np.interp(0.36, y, rz)) * 0.30) if not gape else (gape * 0.74, 0.345, gape * 0.62)
    er = 0.030 if not gape else 0.046
    for s in (-1, 1):
        if fine > 1:
            out.append(eyeball((s * ex, ey, ez), (s, 0.28, 0.22), er, '#fff6d8', '#14120f', 0.62))
        else:
            out += [ball((s * ex, ey, ez), er * 0.95, '#fff6d8', 'gloss', 1), ball((s * (ex + er * 0.35), ey + 0.005, ez), er * 0.70, INK, 'gloss', 1)]

    def fan(root, tip, m, rows, color, thick=0.0035):
        """一片鰭：骨架一根一根深淺相間，邊緣一齒一齒"""
        c = 2 * m + 1
        root, tip = kit.resample(np.asarray(root, float), n=c), kit.resample(spline(np.asarray(tip, float), 25), n=c)
        t = np.linspace(0, 1, rows)[:, None, None]
        q = root[None] * (1 - t) + tip[None] * t
        q[-1] += unit(tip - root) * (0.012 * np.cos(np.arange(c) * np.pi))[:, None]
        side = unit(np.cross(tip[-1] - tip[0], tip.mean(0) - root.mean(0)))
        q = q + side * (0.012 * np.sin(np.pi * t))
        f = surface(q, 'gloss', tint=coat(color, 'gloss'))
        f.tint = f.tint * (np.tile(np.where(np.arange(c) % 2, 0.66, 1.18), rows) * np.repeat(np.linspace(0.75, 1.2, rows), c))[:, None]
        return both_sides(f, 0.85, thick)
    m, rows = (6, 5) if fine > 1 else (4, 3)
    for s in (-1, 1):
        r0 = 0.085 if not gape else gape * 0.84
        out.append(fan([(s * r0, 0.27, 0.030), (s * r0, 0.20, 0.028), (s * r0, 0.14, 0.024)], [(s * (r0 + 0.21), 0.30, 0.10 * spread), (s * (r0 + 0.52), 0.12, 0.17 * spread), (s * (r0 + 0.44), -0.06, 0.13 * spread), (s * (r0 + 0.15), -0.02, 0.05 * spread)], m, rows, WING))
        out.append(fan([(s * 0.065, -0.10, -0.02), (s * 0.060, -0.16, -0.022)], [(s * 0.24, -0.14, 0.02), (s * 0.26, -0.27, 0.02), (s * 0.12, -0.27, -0.01)], m - 2, 3, WING))
    out.append(fan([(0, -0.10, 0.08 + gape * 0.12), (0, -0.24, 0.062)], [(0, -0.16, 0.155 + gape * 0.12), (0, -0.28, 0.12), (0, -0.31, 0.07)], m - 2, 2, SEA))
    out.append(fan([(0, -0.385, 0.026), (0, -0.40, 0.0)], [(0, -0.55, 0.15), (0, -0.50, 0.05), (0, -0.46, 0.005)], 2, 2, SEA))
    out.append(fan([(0, -0.40, 0.0), (0, -0.385, -0.026)], [(0, -0.46, -0.005), (0, -0.55, -0.09), (0, -0.62, -0.20)], 2, 2, SEA))
    return join(out).scale(long).on_vertices()


def fish_rack(n=9, long=3.2, seed=0):
    """曬飛魚的架子：木頭架、兩排剖開的飛魚乾"""
    rng = np.random.default_rng(seed)
    g = []
    for x in (-long / 2, long / 2):
        for s in (-1, 1):
            g.append(rod((x, s * 0.42, -0.2), (x, -s * 0.05, 1.62), 0.035, '#a9875c', 'wood', 6))
    for z in (1.50, 0.92):
        g.append(rod((-long / 2 - 0.22, 0, z), (long / 2 + 0.22, 0, z), 0.028, '#b9966a', 'wood', 6))
    body = Polygon([(0, 0), (0.06, -0.03), (0.075, -0.16), (0.045, -0.34), (0.02, -0.40), (0.07, -0.52), (0, -0.46), (-0.07, -0.52), (-0.02, -0.40), (-0.045, -0.34), (-0.075, -0.16), (-0.06, -0.03)])
    wing = Polygon([(0.06, -0.08), (0.19, -0.18), (0.17, -0.28), (0.07, -0.18)])
    for z in (1.50, 0.92):
        for i in range(n):
            x = (i + 0.5) / n * long - long / 2 + rng.uniform(-0.03, 0.03)
            t = rng.uniform(-0.10, 0.10)
            for sh, c in ((body, '#d9b98c'), (wing, '#8fa3a8'), (scale(wing, -1, 1, origin=(0, 0)), '#8fa3a8'), (LineString([(0, -0.04), (0, -0.38)]).buffer(0.012), '#a8483a')):
                tri = [np.array(shapely.geometry.polygon.orient(q).exterior.coords)[:3] for q in shapely.get_parts(shapely.constrained_delaunay_triangles(sh))]
                q = np.array(tri).reshape(-1, 2)
                d = -0.004 if c == '#a8483a' else 0.0
                p = np.column_stack([x + q[:, 0], d + q[:, 1] * -t, z + q[:, 1]])
                for k in (1, -1):
                    f = np.arange(len(p)).reshape(-1, 3)
                    g.append(kit.Part(p + [0, -k * 0.003 + (0 if k > 0 else -2 * d), 0], f if k > 0 else f[:, ::-1], np.tile(V(0, -k, 0), (len(p), 1)), q, 'cloth', coat(c, 'cloth')))
    return join(g).on_vertices()


# ── 金門 ──
LAYER = 'plaster'


def lion(tilt=0.0, step=0.12, cape=RED, stand=True, fur='#c9b08a', mane='#8c6a45'):
    """風獅爺：站得直直的石獅，圓臉、大嘴、一圈卷卷的鬃毛、背後一件紅披風。臉朝 -y，腳底在 z = 0，高大約 5.4。`tilt`：頭往後仰多少"""
    up = 3.55
    m3 = rot(-tilt, 0)

    def head(p):
        """頭自己的座標：臉朝 -y"""
        return (p - V(0, 0.05, up)) @ m3

    a = np.linspace(0, 2 * np.pi, 14)[:-1]
    curls = [(np.cos(q) * 1.36, 0.28 + 0.10 * np.cos(3 * q), 0.42 + np.sin(q) * 1.34, 0.36) for q in a]
    curls += [(np.cos(q) * 1.02, 0.95, 0.42 + np.sin(q) * 1.0, 0.40) for q in a[::2]]

    def fn(p):
        h = head(p)
        x = np.abs(h[:, 0])
        m = np.column_stack([x, h[:, 1], h[:, 2]])
        d = sc.ball(m, (0, 0.35, 0.42), (1.32, 1.02, 1.28))
        d = sc.weld(d, sc.ball(m, (0, -0.42, 0.10), (1.02, 0.62, 0.82)), 0.25)          # 嘴巴一圈
        d = sc.weld(d, sc.ball(m, (0.50, -0.50, 1.02), (0.44, 0.36, 0.38)), 0.14)        # 眼睛
        d = sc.weld(d, sc.ball(m, (0.17, -0.90, 0.70), (0.27, 0.17, 0.17)), 0.08)       # 鼻子：寬寬扁扁的
        d = sc.weld(d, sc.limb(m, (0, -0.86, 0.80), (0, -0.62, 1.22), 0.15, 0.10), 0.12)
        d = sc.weld(d, sc.chain(m, [(0.10, -0.66, 1.34), (0.42, -0.62, 1.56), (0.86, -0.32, 1.46), (1.02, -0.16, 1.24)], [0.13, 0.16, 0.13, 0.08], 0.05), 0.08)  # 眉毛
        for cx, cy, cz, r in curls:
            d = sc.weld(d, sc.ball(h, (cx, cy, cz), r), 0.10)
        hole = sc.ball(m, (0, -0.95, -0.02), (0.74, 0.95, 0.56))
        d = sc.cut(d, hole, 0.07)
        b = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        t = sc.limb(b, (0, 0.25, 0.9), (0, 0.15, 2.7), 0.98, 0.86)
        t = sc.weld(t, sc.limb(b, (0.52, 0.0, 0.2), (0.50, 0.12, 1.1), 0.42, 0.52), 0.25)
        t = sc.weld(t, sc.limb(b, (0.92, 0.0, 2.40), (1.06, -0.42, 1.72), 0.30, 0.25), 0.12)      # 兩隻前腳收在胸前
        t = sc.weld(t, sc.limb(b, (1.06, -0.42, 1.72), (0.44, -0.98, 1.94), 0.24, 0.20), 0.08)
        t = sc.weld(t, sc.ball(b, (0.36, -1.02, 1.98), (0.24, 0.22, 0.26)), 0.06)
        d = sc.weld(d, t, 0.22)
        return np.maximum(d, -p[:, 2] + 0.02)

    ho = np.array([c[:3] for c in curls])
    hr = np.array([c[3] for c in curls])

    def color(p, n):
        h = head(p)
        x = np.abs(h[:, 0])
        base = np.broadcast_to(coat(fur, LAYER), p.shape) * (0.78 + 0.26 * smooth(0.0, 3.5, p[:, 2]))[:, None]
        grain = 0.90 + 0.16 * kit.N0(p * 2.4, 1, 2)
        k = np.min(np.linalg.norm(h[:, None] - ho, axis=2) / hr, 1)
        hair = smooth(1.16, 1.04, k) * (h[:, 2] > -1.6)
        swirl = 0.78 + 0.30 * np.sin(np.min(np.linalg.norm(h[:, None] - ho - V(0, -0.3, 0), axis=2), 1) * 24)
        c = sc.blend(hair, base, coat(mane, LAYER) * swirl[:, None])
        front = h[:, 1] < -0.10
        e = np.sqrt((h[:, 0] / 0.74) ** 2 + ((h[:, 1] + 0.95) / 0.95) ** 2 + ((h[:, 2] + 0.02) / 0.56) ** 2)
        c = np.where(((e < 1.06) & (h[:, 1] > -1.3))[:, None], coat('#8f1f22', 'gloss'), c)
        nostril = smooth(0.09, 0.05, np.hypot(x - 0.17, h[:, 2] - 0.62)) * (h[:, 1] < -0.90)
        c = sc.blend(nostril, c, np.broadcast_to(coat('#3a2a20', LAYER), p.shape))
        brow = np.min([np.hypot(x - a, h[:, 2] - b) for a, b in ((0.10, 1.34), (0.26, 1.46), (0.42, 1.56), (0.64, 1.53), (0.86, 1.46), (1.02, 1.24))], 0)
        c = sc.blend(smooth(0.19, 0.14, brow) * front * (1 - hair), c, np.broadcast_to(coat(mane, LAYER), p.shape))
        # 肚子上一條一條的毛
        fold = smooth(0.60, 0.50, np.abs(p[:, 0])) * (p[:, 1] < -0.4) * (p[:, 2] < 1.55) * (p[:, 2] > 0.35) * (0.5 + 0.5 * np.sin(p[:, 2] * 17 + 3 * np.abs(p[:, 0])))
        c = c * (1 - 0.30 * fold)[:, None]
        # 縫裡面積了灰
        return c * grain[:, None] * (0.72 + 0.28 * smooth(-0.6, 0.2, n[:, 2]))[:, None]
    g = [sc.dye(sc.carve(fn, (-2.0, -1.75, -0.05), (2.0, 2.2, up + 2.5), step, LAYER), color)]
    q = rot(-tilt, 0)
    for s in (-1, 1):
        g.append(eyeball(V(s * 0.50, -0.60, 1.02) @ q.T + V(0, 0.05, up), V(s * 0.06, -1, 0.04) @ q.T, 0.33, '#fbf4e0', '#17130f', 0.52))
    # 牙齒、舌頭
    inv = lambda q: np.asarray(q, float) @ m3.T + V(0, 0.05, up)
    for s in (-1, 1):
        for i, (q, l, r) in enumerate((((s * 0.50, -0.80, 0.36), 0.34, 0.10), ((s * 0.22, -0.92, 0.44), 0.18, 0.09))):
            t = lathe([(0.0, 0.0), (r * 0.6, 0.45 * l), (r, l), (r * 0.9, l + 0.06)], 8, 'gloss', coat('#fff6e2', 'gloss'), 80).put((0, 0, -l))
            g.append(kit.Part(inv(t.p + q), t.f, t.n @ m3.T, t.uv, 'gloss', t.tint))
        t = lathe([(0.0, 0.32), (0.07, 0.16), (0.10, 0.0), (0.08, -0.06)], 8, 'gloss', coat('#fff6e2', 'gloss'), 80)
        if t.n[:, 2].mean() < 0:
            flip(t)
        g.append(kit.Part(inv(t.p + V(s * 0.46, -0.78, -0.46)), t.f, t.n @ m3.T, t.uv, 'gloss', t.tint))
    # 披風：從肩膀披到腳跟，下襬有波浪
    if cape:
        u, v = np.linspace(-1, 1, 25), np.linspace(0, 1, 9)
        ang = np.pi / 2 + u[None, :] * (1.45 + 0.25 * v[:, None])
        r = 1.05 + 0.75 * v[:, None] ** 0.8 + 0.10 * np.sin(u[None, :] * 11) * v[:, None]
        p = np.stack([np.cos(ang) * r, 0.12 + np.sin(ang) * r * 1.02, np.broadcast_to(2.95 - 2.55 * v[:, None], ang.shape)], -1)
        c = shell(p, lambda i, j: GOLD if i == 7 else cape, 'cloth')
        if (c.n[:, 1]).mean() < 0:
            flip(c)
        g.append(both_sides(c, 0.8, 0.03))
        e = np.linspace(0, 2 * np.pi, 21)
        g.append(tube(np.column_stack([np.cos(e) * 1.02, 0.14 + np.sin(e) * 0.98, 2.90 + 0 * e]), 0.10, 8, 'cloth', coat(GOLD, 'cloth'), caps=None))
        g.append(ball((0, -0.90, 2.78), 0.17, RED, 'gloss', 2))
    if stand:
        g.append(box((-1.25, -1.15, -0.5), (1.25, 1.45, 0.06), 'stone', V(1.3, 1.2, 1.05), 0.06, seed=3))
    return join(g).on_vertices()


def mound(r=2.4, foot=-1.8, seed=0):
    """海裡的礁石座：頂上平的，在 z = 0"""
    a = np.linspace(0, 2 * np.pi, 29)[:-1]
    k = 1 + 0.12 * kit.N0(np.column_stack([np.cos(a), np.sin(a), 0 * a]) * 1.4 + seed * 3, 1, 2)
    rim = np.column_stack([np.cos(a) * r * k, np.sin(a) * r * k, 0 * a])
    g = [ringed(rim, [(1.0, (0.0,), 0.0), (1.0, (-0.22,), 0.18), (1.0, -0.8, 0.35), (1.0, foot, 0.7)], 'cliff', V(1.35, 1.18, 0.95), seed, 0.35, 3)]
    t = up_side(mesh(np.vstack([rim, rim.mean(0)]), [(i, (i + 1) % 28, 28) for i in range(28)], 'cliff', 60, V(1.35, 1.18, 0.95)))
    t.uv = t.p[:, :2] / 5
    return join([*g, t]).on_vertices()


TILE_RED = '#b4533a'


def minnan(L=4.4, D=3.2, high=1.9, seed=0, lit=1.0, coarse=False):
    """閩南古厝：花崗石的牆腳、紅磚牆、兩頭翹起來的燕尾脊。正面朝 -y"""
    rng = np.random.default_rng(seed)
    a, b = L / 2, D / 2
    z = 0.62
    g = [box((-a - 0.04, -b - 0.04, -0.6), (a + 0.04, b + 0.04, z), 'stone', V(1.45, 1.36, 1.22), 0.02, seed=seed)]
    door = 0.46
    wall = [((-a, -b, z), (-door, b, high)), ((door, -b, z), (a, b, high)), ((-door, -b + 0.35, z), (door, b, high))]
    g += [box(p, q, 'brick', V(1.05, 0.98, 0.95), 0.0, seed=seed + i) for i, (p, q) in enumerate(wall)]
    # 門廊往裡面凹一格：石頭門框、紅木門、門聯
    g += [box((-door - 0.10, -b - 0.03, -0.1), (-door + 0.02, -b + 0.12, high), 'stone', V(1.6, 1.5, 1.35), 0.01), box((door - 0.02, -b - 0.03, -0.1), (door + 0.10, -b + 0.12, high), 'stone', V(1.6, 1.5, 1.35), 0.01)]
    g += [bricks([((-door, -b + 0.10, 0.0), (door, -b + 0.36, 0.12))], '#cfc4b2', 'plaster'), bricks([((-0.30, -b + 0.30, 0.12), (0.30, -b + 0.36, 1.45))], '#7a2a22'), bricks([((-0.012, -b + 0.285, 0.12), (0.012, -b + 0.30, 1.45))], INK)]
    g += [bricks([((s * 0.38 - 0.06, -b + 0.325, 0.45), (s * 0.38 + 0.06, -b + 0.345, 1.35)) for s in (-1, 1)], '#c8372b'), bricks([((-0.32, -b + 0.30, 1.50), (0.32, -b + 0.345, 1.68))], '#2b2420')]
    # 窗：石條窗，裡面透出燈光
    for x in (-(a + door) / 2, (a + door) / 2):
        w = 0.36
        g += [box((x - w - 0.09, -b - 0.035, 0.86), (x + w + 0.09, -b + 0.05, 1.50), 'stone', V(1.6, 1.5, 1.35), 0.01), quads([[(x - w, -b - 0.045, 0.94), (x + w, -b - 0.045, 0.94), (x + w, -b - 0.045, 1.42), (x - w, -b - 0.045, 1.42)]], '#ffb45a', 'glow')]
        g[-1].tint = g[-1].tint * (0.55 * lit * rng.uniform(0.7, 1.2))
        g.append(bricks([((x - w + 0.04 + i * 0.137, -b - 0.075, 0.94), (x - w + 0.085 + i * 0.137, -b - 0.045, 1.42)) for i in range(6)], '#cfc4b2', 'plaster'))
    top, up = town.gable(L, D, high, 26, over=0.22, eave=0.38, tint=TILE_RED, seed=seed, lift=0.10, curve=0.30, up=0.62, fascia='#e6dcc8', coarse=coarse)
    g.append(top)
    # 馬背：兩邊的山牆
    for s in (-1, 1):
        y = np.linspace(-b, b, 13)
        rim = np.column_stack([y, [max(float(up(q)), high) for q in y]])
        ring = np.vstack([rim, [(b, high - 0.02), (-b, high - 0.02)]])
        t = shapely.constrained_delaunay_triangles(Polygon(ring).buffer(0))
        q = np.vstack([np.array(shapely.geometry.polygon.orient(e).exterior.coords)[:3] for e in shapely.get_parts(t)])
        f = np.arange(len(q)).reshape(-1, 3)
        g.append(kit.Part(np.column_stack([np.full(len(q), s * a), q]), f if s > 0 else f[:, ::-1], np.tile(V(s, 0, 0), (len(q), 1)), q / kit.REPEAT['brick'], 'brick', V(1.05, 0.98, 0.95)))
        g.append(lathe([(0.0, 0.0), (0.20, 0.0), (0.20, 0.03), (0.0, 0.03)], 12, 'painted', coat('#e6dcc8'), 40).turn(np.pi / 2 * s, 1).put((s * (a + 0.0), 0, high + (float(up(0)) - high) * 0.5)))
    return join(list(kit.flat(g))).on_vertices()


def juguang():
    """莒光樓：方正的白色石臺上一座三層的宮殿式樓閣，黃綠色的瓦、紅柱子。正面朝 -y，高大約 8"""
    g = [box((-3.0, -2.6, -1.0), (3.0, 2.6, 1.3), 'stone', V(1.6, 1.52, 1.36), 0.03), bricks([((-3.12, -2.72, 1.3), (3.12, 2.72, 1.42))], '#e8e0cc', 'plaster')]
    g += [bricks([((-0.62, -2.63, -0.2), (0.62, -2.58, 1.05))], '#3a2a24'), bricks([((-0.74, -2.66, 1.02), (0.74, -2.58, 1.16))], '#cfc4b2', 'plaster')]
    z, a, b = 1.42, 2.3, 1.9
    for k in range(3):
        h = (1.55, 1.25, 1.10)[k]
        g.append(bricks([((-a, -b, z), (a, b, z + h))], '#f3ead6', 'plaster', ('z-', 'z+')))
        n = 5 - k
        for s, (p, q, o) in enumerate(((V(-a, -b, 0), V(a, -b, 0), V(0, -1, 0)), (V(a, -b, 0), V(a, b, 0), V(1, 0, 0)), (V(a, b, 0), V(-a, b, 0), V(0, 1, 0)), (V(-a, b, 0), V(-a, -b, 0), V(-1, 0, 0)))):
            for i in range(n + 1):
                c = p + (q - p) * i / n + o * 0.20
                g.append(lathe([(0.075, 0), (0.075, h)], 7, 'painted', coat('#b5382a'), 60).put(c + Z * z))
            for i in range(n):
                c, d = p + (q - p) * (i + 0.5) / n + o * 0.012, unit(q - p)
                w = np.linalg.norm(q - p) / n * 0.28
                e = [c - d * w + Z * (z + 0.30), c + d * w + Z * (z + 0.30), c + d * w + Z * (z + h - 0.35), c - d * w + Z * (z + h - 0.35)]
                t = quads([e], '#ffb45a', 'glow')
                t.tint = t.tint * 0.62
                g.append(t)
                g.append(bricks([(np.minimum(c, c + o * 0.02) - np.abs(d) * 0.015 + Z * (z + 0.30), np.maximum(c, c + o * 0.02) + np.abs(d) * 0.015 + Z * (z + h - 0.35))], '#7a2a22'))
        g += town_rail(a + 0.55, b + 0.55, z) if k else []
        z += h
        if k < 2:
            g.append(town.skirt(2 * a, 2 * b, z - 0.05, out=0.75, drop=0.34, tint=('#d9a53a', '#d9a53a')[k], seed=k, lift=0.26, coarse=True, fascia='#2f7d5a'))
        else:
            g.append(town.hipped(2 * a, 2 * b, z, 34, eave=0.70, tint='#d9a53a', seed=5, lift=0.34, coarse=True, fascia='#2f7d5a')[0])
        a, b = a * 0.72, b * 0.70
        z += 0.22 if k < 2 else 0
    for s in (-1, 1):
        g.append(town.lantern(0.20, seed=s + 2).put((s * 1.5, -2.8, 1.30)))
    return join(list(kit.flat(g))).on_vertices()


def town_rail(a, b, z, high=0.26):
    r = [V(-a, -b, z), V(a, -b, z), V(a, b, z), V(-a, b, z)]
    g = []
    for p, q in zip(r, r[1:] + r[:1]):
        g.append(rod(p + Z * high, q + Z * high, 0.03, '#e8e0cc', 'painted', 5))
        n = int(np.linalg.norm(q - p) / 0.4)
        g += [rod(p + (q - p) * i / n, p + (q - p) * i / n + Z * high, 0.02, '#e8e0cc', 'painted', 4) for i in range(n)]
    return g


def rails_beach(n=6, seed=0, every=1.25):
    """軌條砦：水泥墩上插著一根一根斜斜的鐵軌，沿著 x 排"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(n):
        x = (i - (n - 1) / 2) * every
        g.append(box((x - 0.20, -0.22, -0.5), (x + 0.20, 0.22, 0.10), 'stone', V(1.0, 0.98, 0.92), 0.03, seed=seed + i))
        t = rng.uniform(-0.06, 0.06)
        g.append(tube(np.array([(x, 0.10, 0.02), (x + t, -0.92, 0.98)]), 0.055, 5, 'metal', V(0.42, 0.26, 0.17), caps='metal'))
    return join(g).on_vertices()


def sorghum(seed=0, high=1.25):
    """一叢高粱：綠葉子、頂上紅褐色的穗"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(4):
        x, y = rng.uniform(-0.28, 0.28, 2)
        h = high * rng.uniform(0.85, 1.1)
        lean = rng.uniform(-0.10, 0.10, 2)
        top = V(x + lean[0], y + lean[1], h)
        g.append(tube(np.array([(x, y, -0.05), top]), 0.016, 4, 'leaf', V(0.40, 0.50, 0.20), caps=None))
        for k in range(4):
            a = rng.uniform(0, 6.3)
            c = V(x, y, h * (0.25 + 0.17 * k)) + V(lean[0], lean[1], 0) * (0.25 + 0.17 * k)
            d = V(np.cos(a), np.sin(a), 0)
            n = V(-d[1], d[0], 0) * 0.030
            p = np.array([[c - n, c + n], [c + d * 0.22 + Z * 0.16 - n, c + d * 0.22 + Z * 0.16 + n], [c + d * 0.44 + Z * 0.02, c + d * 0.44 + Z * 0.02 + n * 0.1]])
            g.append(both_sides(up_side(surface(p, 'leaf', tint=V(0.42, 0.62, 0.22))), 0.8, 0.003))
        g.append(lathe([(0.02, 0.0), (0.062, 0.07), (0.066, 0.15), (0.0, 0.30)], 6, 'leaf', V(0.72, 0.26, 0.14), 80).put(top - Z * 0.04))
    return join(g).on_vertices()


# ── 馬祖 ──
GRANITE = V(2.2, 1.72, 1.20)


def qinbi(L=3.0, D=2.6, floors=2, seed=0):
    """芹壁的石頭屋：黃灰色的花崗岩砌的方盒子，小小的窗，紅瓦上壓著石頭。正面朝 -y"""
    rng = np.random.default_rng(seed)
    a, b, h = L / 2, D / 2, 1.05 * floors + 0.2
    g = [box((-a, -b, -1.2), (a, b, h), 'stone', GRANITE * rng.uniform(0.85, 1.08), 0.03, seed=seed)]
    for f in range(floors):
        for k, (o, x, wide) in enumerate((((-a, -b), (1, 0), L), ((a, -b), (0, 1), D), ((-a, b), (0, -1), D))):
            n = max(1, int(wide / 1.15))
            for i in range(n):
                door = f == 0 and k == 0 and i == n // 2
                u = (i + 0.5) / n * wide
                c = V(o[0] + x[0] * u, o[1] + x[1] * u, 1.05 * f + (0.40 if door else 0.58))
                d, nrm = V(x[0], x[1], 0), V(x[1], -x[0], 0)
                w, t = (0.24, 0.45) if door else (0.15, 0.20)
                on = rng.random() < 0.72
                fr = [(c - d * (w + 0.07) - Z * (t + 0.07), c + d * (w + 0.07) + nrm * 0.03 + Z * (t + 0.09))]
                g.append(bricks([(np.minimum(*fr[0]), np.maximum(*fr[0]))], '#cbb994', 'plaster'))
                e = [c - d * w - Z * t + nrm * 0.036, c + d * w - Z * t + nrm * 0.036, c + d * w + Z * t + nrm * 0.036, c - d * w + Z * t + nrm * 0.036]
                q = quads([e], '#ffb256' if on and not door else ('#5b3a26' if door else '#1c2a33'), 'glow' if on and not door else 'painted')
                if on and not door:
                    q.tint = q.tint * rng.uniform(0.5, 0.95)
                    g.append(bricks([(np.minimum(c - d * 0.012 - Z * t + nrm * 0.03, c + d * 0.012 + Z * t + nrm * 0.05), np.maximum(c - d * 0.012 - Z * t + nrm * 0.03, c + d * 0.012 + Z * t + nrm * 0.05))], '#5b4636'))
                g.append(q)
    roof, up = town.gable(L, D, h, 20, over=0.10, eave=0.12, tint='#a8553c' if seed % 3 else '#6b6e70', seed=seed, lift=0.0, curve=0.1, up=0.04, fascia='#8a7a62', coarse=True)
    g.append(roof)
    for s in (-1, 1):
        y = np.linspace(-b, b, 9)
        ring = np.column_stack([np.r_[y, b, -b], np.r_[[max(float(up(q)), h) for q in y], h - 0.02, h - 0.02]])
        t = shapely.get_parts(shapely.constrained_delaunay_triangles(Polygon(ring).buffer(0)))
        q = np.vstack([np.array(shapely.geometry.polygon.orient(e).exterior.coords)[:3] for e in t])
        f = np.arange(len(q)).reshape(-1, 3)
        g.append(kit.Part(np.column_stack([np.full(len(q), s * a), q]), f if s > 0 else f[:, ::-1], np.tile(V(s, 0, 0), (len(q), 1)), q / kit.REPEAT['stone'], 'stone', GRANITE))
    for i in range(8):
        x, y = rng.uniform(-a * 0.75, a * 0.75), rng.choice([-1, 1]) * rng.uniform(0.3, b * 0.8)
        z = h + (b - abs(y)) * np.tan(np.radians(20)) + 0.10
        g.append(kit.rock((0.09, 0.07, 0.05), seed * 9 + i, 0, 5, tint=GRANITE * 0.8, snow=0).put((x, y, min(z, h + 0.62))))
    return join(list(kit.flat(g))).on_vertices()


def granite_tunnel(T0, T1, floor, half=1.98, high=2.7, seed=0, step=0.27):
    """花崗岩鑿出來的坑道：沿著 y，從 T0 到 T1；`floor(y)` 是地板多高。外面是一座石頭山"""
    m = (T0 + T1) / 2
    L = (T1 - T0) / 2

    def fn(p):
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        f = floor(y)
        n = kit.N0(p * [0.34, 0.34, 0.40] + seed * 5, 1, 3)
        k = (y - m) / L
        side = half + 2.1 + 1.0 * np.sqrt(np.clip(1 - k * k, 0, 1))
        roof = high + 1.3 + 2.0 * np.clip(1 - np.abs(k) ** 2.2, 0, 1)
        out = np.maximum((np.hypot(x / side, np.maximum(z - f, 0) / roof) - 1) * 2.4, (np.abs(y - m) - L) * 0.9) + 0.85 * n
        a = np.hypot(x / half, np.maximum(z - f - high * 0.52, 0) / (high * 0.48)) - 1
        # 鑿痕
        rough = 0.16 * kit.N0(p * [1.3, 1.3, 1.6] + 9, 1, 2) + 0.05 * np.sin(y * 7 + 3 * kit.N0(p * 0.7, 1, 2))
        return sc.cut(out, a * half * 0.8 + rough + 0.05, 0.12)
    s = half + 4.0
    g = sc.carve(fn, (-s, T0 - 1.6, -5.2), (s, T1 + 1.6, high + 4.0), step, 'cliff', 1.0, 40, 1.0)
    x, z = np.abs(g.p[:, 0]), g.p[:, 2] - floor(g.p[:, 1])
    inside = (x < half + 0.32) & (z < high + 0.25) & (g.p[:, 1] > T0 + 0.1) & (g.p[:, 1] < T1 - 0.1)
    vein = 0.86 + 0.22 * kit.N0(g.p * [0.8, 0.8, 1.5] + 3, 1, 3)
    g.tint = GRANITE * 1.25 * vein[:, None]
    top = smooth(0.50, 0.85, g.n[:, 2] + 0.25 * kit.N0(g.p * 0.5, 1, 2)) * ~inside * smooth(high * 0.8, high + 0.8, z)
    g.tint = g.tint * (1 - top[:, None]) + V(0.36, 0.52, 0.22) * top[:, None]
    return g.on_vertices()


def billow(rings, seed=0):
    """浪的背面：`rings` 是浪管外側的邊、往外的方向、每一點伸多遠（0～1），從浪頭翻到後面、斜斜滑進海裡"""
    crest, way, k = rings
    n = len(crest)
    s = np.r_[0, np.linspace(0, 1, 11)[1:]]
    out = np.interp(s, [0, 0.08, 0.2, 0.45, 0.75, 1.0], [0.0, 0.32, 0.95, 2.5, 4.6, 7.0])
    fall = np.interp(s, [0, 0.08, 0.2, 0.45, 0.75, 1.0], [0.16, 0.24, 0.10, 0.52, 0.86, 1.04])
    p = np.zeros((n, 11, 3))
    for i in range(n):
        top, low = crest[i][2], -0.10
        h = np.where(s < 0.12, top + fall * 0.6, top - (top - low) * np.clip((fall - 0.10) / 0.94, 0, 1.0))
        h[0] = top                                   # 從球道的邊開始，中間才不會有縫
        p[i, :, :2] = crest[i][:2] + way[i][None, :2] * (out * (0.35 + 0.65 * k[i]))[:, None]
        p[i, :, 2] = h
    p[..., 2] += 0.10 * kit.N0(p.reshape(-1, 3) * 0.6 + seed, 1, 3).reshape(n, 11) * np.sin(np.pi * s)
    g = up_side(surface(p, 'gloss'))
    q = np.tile(s, n)
    c0, c1, c2 = coat('#e8f8ff', 'gloss'), coat('#49b7dd', 'gloss'), coat('#14507f', 'gloss')
    a = smooth(0.0, 0.22, q + 0.10 * kit.N0(g.p * 1.3, 1, 2))[:, None]
    b = smooth(0.20, 0.75, q)[:, None]
    fleck = smooth(0.25, 0.5, kit.N0(g.p * [1.1, 1.1, 2.0] + 5, 1, 3))[:, None] * (1 - b)
    g.tint = (c0 * (1 - a) + c1 * a) * (1 - b) + c2 * b
    g.tint = g.tint * (1 - fleck * 0.6) + c0 * fleck * 0.6
    return g.on_vertices()


def froth(path, way, r=0.13, seed=0, every=0.10):
    """浪頭的泡沫：大大小小擠成一條，兩頭慢慢變小"""
    rng = np.random.default_rng(seed)
    g = []
    s, at = _walk(path)
    for q in np.arange(0, s[-1], every):
        c = at(np.array([q]), path)[0] + way
        end = float(smooth(0, 2.4, min(q, s[-1] - q)))            # 離兩頭多遠
        big = r * rng.uniform(0.7, 1.35) * (0.25 + 0.75 * end)
        c = c + rng.normal(0, 0.035, 3)
        for size, far, fine in ((1.0, 0.0, 1), (rng.uniform(0.45, 0.7), 0.75, 1), (rng.uniform(0.25, 0.5), 0.95, 0), (rng.uniform(0.2, 0.4), 1.05, 0)):
            # 小的貼在大的旁邊，不會自己飄在空中
            p, f = kit.ico(fine)
            g.append(mesh(p * big * size + c + unit(rng.normal(0, 1, 3)) * big * far, f, 'snow', 90, V(0.90, 0.97, 1.0)))
    return join(g).on_vertices()


def _walk(path):
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    return s, lambda q, v: np.stack([np.interp(q, s, v[:, i]) for i in range(3)], -1)


def squid(L=5.2, seed=0, bulbs=9):
    """小管船：兩排集魚燈掛在架子上，亮得整片海都是。船頭朝 +x、水線在 z = 0"""
    t = np.linspace(0, 1, 13)
    w = 0.62 * np.interp(t, [0, 0.05, 0.2, 0.7, 0.9, 1], [0.78, 0.95, 1, 0.95, 0.5, 0.04])
    x = (t - 0.5) * L
    top = 0.50 + 0.42 * smooth(0.6, 1.0, t)
    P = lambda s, k, z: np.stack([x + np.where(t > 0.8, (t - 0.8) * 1.2 * z, 0), s * w * k, z], -1)
    rows = np.stack([P(-1, 0.6, np.full(13, -0.4)), P(-1, 0.88, np.full(13, 0.0)), P(-1, 1.0, top - 0.14), P(-1, 1.02, top), P(1, 1.02, top), P(1, 1.0, top - 0.14), P(1, 0.88, np.full(13, 0.0)), P(1, 0.6, np.full(13, -0.4))], 1)
    main = ('#2f6fa8', '#3f8a5a', '#c8372b')[seed % 3]
    g = [shell(rows, lambda i, j: {0: '#a83a2c', 1: WHITE, 2: main, 3: None, 4: main, 5: WHITE, 6: '#a83a2c'}[j], 'gloss')]
    if (g[0].n * (g[0].p * [0, 1, 0])).sum() < 0:
        flip(g[0])
    g.append(up_side(surface(np.stack([rows[:, 2] + Z * 0.02, rows[:, 5] + Z * 0.02], 1), 'wood', tint=V(0.9, 0.85, 0.75))))
    g += [box((-0.30 * L, -0.42, 0.45), (-0.06 * L, 0.42, 1.30), 'gloss', coat(WHITE, 'gloss'), 0.03), box((-0.32 * L, -0.50, 1.30), (-0.03 * L, 0.50, 1.38), 'gloss', coat(main, 'gloss'), 0.02)]
    e = quads([[(-0.06 * L + 0.005, -0.34, 0.92), (-0.06 * L + 0.005, 0.34, 0.92), (-0.06 * L + 0.005, 0.34, 1.20), (-0.06 * L + 0.005, -0.34, 1.20)]], '#ffcf7a', 'glow')
    e.tint = e.tint * 0.8
    g.append(e)
    for s in (-1, 1):
        g += [rod((-0.34 * L, s * 0.56, 1.72), (0.36 * L, s * 0.44, 1.80), 0.02, '#8f979b'), rod((-0.34 * L, s * 0.55, 0.45), (-0.34 * L, s * 0.56, 1.74), 0.022, '#8f979b'), rod((0.34 * L, s * 0.26, 0.75), (0.36 * L, s * 0.44, 1.80), 0.022, '#8f979b')]
        for i in range(bulbs):
            q = (i + 0.5) / bulbs
            c = V(-0.34 * L + 0.70 * L * q, s * (0.56 - 0.12 * q), 1.60 + 0.08 * q)
            b = ball(c, 0.082, '#fff3c8', 'glow', 1)
            b.tint = np.tile(V(1.0, 0.94, 0.72) * 3.2, (len(b.p), 1))
            g += [b, bricks([(c + V(-0.03, -0.03, 0.06), c + V(0.03, 0.03, 0.14))], '#4a4f55')]
    return join(g).on_vertices()


# ── 澎湖 ──
NEON = ('#ff3b3b', '#ff8a2a', '#ffd92e', '#4be06a', '#35c4ff', '#5a6cff', '#c45bff')


def rainbow(y0, y1, half=2.35, high=8.2, base=0.0, seed=0):
    """西瀛虹橋的拱：兩道白色的鋼拱，外側是七條彩虹色的霓虹燈，中間用吊索吊著橋面。沿著 y"""
    t = np.linspace(0, 1, 61)
    y = y0 + (y1 - y0) * t
    z = base + high * (1 - (2 * t - 1) ** 2)
    g = []
    for s in (-1, 1):
        lean = 0.55 * np.sin(np.pi * t)
        c = np.column_stack([s * (half + 0.25 - lean), y, z])
        g.append(tube(c, 0.20, 9, 'gloss', coat('#eef1f3', 'gloss'), caps='gloss', up=(1, 0, 0)))
        d = unit(np.gradient(c, axis=0))
        out = unit(np.cross(d, V(s, 0, 0)))
        out = out * np.sign(out[:, 2:3] + 1e-9)
        for i, col in enumerate(NEON):
            a = np.radians(-10 + 27 * i)
            q = c + (V(s, 0, 0) * np.cos(a) + out * np.sin(a)) * 0.235
            n = tube(q, 0.028, 5, 'glow', hexa(col) * 2.1, caps=None, up=(1, 0, 0))
            g.append(n)
    for i in range(4, 57, 4):          # 橫樑
        if z[i] - base > 5.2:
            g.append(rod((-(half + 0.25 - 0.55 * np.sin(np.pi * t[i])), y[i], z[i]), (half + 0.25 - 0.55 * np.sin(np.pi * t[i]), y[i], z[i]), 0.07, '#eef1f3', 'gloss', 7))
    return join(g).on_vertices()


def cables(y0, y1, deck, half=2.35, high=8.2, base=0.0, n=15):
    """吊索：從拱上垂到橋面邊上"""
    g = []
    for i in range(1, n):
        t = i / n
        y, z = y0 + (y1 - y0) * t, base + high * (1 - (2 * t - 1) ** 2)
        d = float(deck(y))
        if z - d > 0.9:
            x = half + 0.25 - 0.55 * np.sin(np.pi * t)
            g += [rod((s * x, y, z), (s * (half - 0.28), y, d + 0.1), 0.016, '#cfd6da', 'gloss', 4) for s in (-1, 1)]
    return join(g).on_vertices()


def buoy(color=RED, s=1.0, lamp=True):
    """浮標，頂上有一盞燈"""
    g = [lathe([(0.0, -0.35), (0.34, -0.20), (0.40, 0.06), (0.30, 0.22), (0.10, 0.62), (0.0, 0.62)], 12, 'gloss', coat(color, 'gloss'), 50), lathe([(0.405, 0.0), (0.385, 0.10)], 12, 'gloss', coat(WHITE, 'gloss'), 80)]
    if lamp:
        b = ball((0, 0, 0.70), 0.085, '#fff3c8', 'glow', 1)
        b.tint = np.tile((V(1.0, 0.25, 0.12) if color == RED else V(0.25, 1.0, 0.45)) * 2.6, (len(b.p), 1))
        g.append(b)
    return join(g).scale(s).on_vertices()


def bulbs(a, b, n=9, sag=0.55, colors=('#ffd38a',), r=0.055, power=2.2):
    """一串小燈泡"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.linspace(0, 1, 15)
    p = a + (b - a) * t[:, None] - Z * (sag * 4 * t * (1 - t))[:, None]
    g = [tube(p, 0.010, 4, 'painted', coat(INK), caps=None)]
    for i in range(n):
        q = (i + 0.5) / n
        c = a + (b - a) * q - Z * (sag * 4 * q * (1 - q) + 0.07)
        e = ball(c, r, '#ffffff', 'glow', 1)
        e.tint = np.broadcast_to(hexa(colors[i % len(colors)]) * power, e.p.shape).copy()
        g.append(e)
    return join(g).on_vertices()


def barge(seed=0):
    """放煙火的平臺船：甲板上一排一排的砲筒"""
    g = [box((-2.2, -1.3, -0.4), (2.2, 1.3, 0.34), 'gloss', coat('#2b3a4a', 'gloss'), 0.05), box((-2.25, -1.35, 0.30), (2.25, 1.35, 0.40), 'wood', V(0.8, 0.72, 0.6), 0.02)]
    for i in range(6):
        for j in range(3):
            g.append(drum((-1.7 + i * 0.68, -0.8 + j * 0.8, 0.38), 0.16, 0.62, ('#c8372b', '#e9b83a', '#2f6fa8')[(i + j) % 3], 'gloss', 9))
    return join(g).on_vertices()
