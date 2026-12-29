"""每張地圖共用的東西：局部座標、棧架、會動的機關、告示牌、遠山、水面。"""
import pathlib

import numpy as np
import shapely
from shapely.affinity import affine_transform
from shapely.geometry import LineString, Point, Polygon

import kit
import lane
from kit import V, beam, blocks, box, hexa, join, lathe, pillow, smooth, tube, unit


class Frame:
    """局部座標：u 往右、v 往前、w 往上；`yaw` 是從 +y 往左轉幾弧度"""

    def __init__(self, x, y, z=0.0, yaw=0.0):
        self.o, self.yaw = V(x, y, z), yaw
        c, s = np.cos(yaw), np.sin(yaw)
        self.m = np.array([[c, -s], [s, c]])

    def __call__(self, u, v, w=0.0):
        q = self.m @ np.array([u, v], float)
        return V(q[0] + self.o[0], q[1] + self.o[1], w + self.o[2])

    def pts(self, rows):
        return [self(*r) for r in rows]

    def way(self, u, v, w=0.0):
        return np.append(self.m @ np.array([u, v], float), w)

    def back(self, x, y):
        """世界座標 → 局部 (u, v)；可以整批算"""
        dx, dy = np.asarray(x, float) - self.o[0], np.asarray(y, float) - self.o[1]
        return dx * self.m[0, 0] + dy * self.m[1, 0], dx * self.m[0, 1] + dy * self.m[1, 1]

    def shape(self, poly):
        return affine_transform(poly, [*self.m[0], *self.m[1], self.o[0], self.o[1]])

    def ring(self, pts):
        return self.shape(Polygon(pts))

    def disc(self, u, v, r, quad=12):
        return self.shape(Point(u, v).buffer(r, quad_segs=quad))

    def put(self, part, u=0.0, v=0.0, w=0.0, yaw=0.0, s=1.0):
        return part.put(self(u, v, w), self.yaw + yaw, s)

    def height(self, fn):
        """(u, v) 的高度函數 → patch 要的 (x, y) 函數"""
        return lambda x, y: fn(*self.back(x, y)) + self.o[2]


def turn_to(a, b):
    return float(np.arctan2(-(b[0] - a[0]), b[1] - a[1]))


def pad(h, F, u, v, wide=3.0, deep=2.2, gates=(), z=None, **k):
    """發球台：一塊方的，中心在 (u, v)"""
    return h.patch(F.ring([(u - wide / 2, v - deep / 2), (u + wide / 2, v - deep / 2), (u + wide / 2, v + deep / 2), (u - wide / 2, v + deep / 2)]), F.o[2] if z is None else z, gates=gates, **k)


def pack(solid):
    """`lane.Solid` → 機關要的 (點, 面, 材質)"""
    return np.concatenate(solid.p), np.concatenate(solid.f), np.concatenate(solid.m)


def cube(solid, lo, hi, mat='wood', yaw=0.0, at=(0, 0, 0)):
    c = kit.corners(lo, hi) @ kit.rot(yaw).T + np.asarray(at, float)
    solid.add(c, np.array([[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]), mat)


def hull(solid, p, mat='rail', n=60):
    """一堆點（或一件模型）的凸包當碰撞，跟看得到的形狀貼在一起。`n`：最多往幾個方向取點，愈多愈貼"""
    from scipy.spatial import ConvexHull
    p = np.asarray(getattr(p, 'p', p), float)
    i = np.arange(n) + 0.5
    a, z = i * np.pi * (3 - np.sqrt(5)), 1 - 2 * i / n
    far = np.column_stack([np.sqrt(1 - z * z) * np.cos(a), np.sqrt(1 - z * z) * np.sin(a), z])
    far = np.vstack([far, np.eye(3), -np.eye(3)])
    size = np.maximum(np.ptp(p, axis=0), 1e-6)          # 扁的、長的東西也要取得均勻
    q = np.unique(((p / size) @ far.T).argmax(0))
    p = p[q]
    h = ConvexHull(p)
    f, c = h.simplices.copy(), p.mean(0)
    t = p[f]
    turned = (np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]) * (t[:, 0] - c)).sum(-1) < 0
    f[turned] = f[turned][:, ::-1]
    solid.add(p, f, mat)


def prism(solid, p, lo, hi, mat='rail'):
    """從上面看的凸輪廓，直直往上拉：`p` 是平面上的點（或一件模型），高度從 `lo` 到 `hi`"""
    ring = np.array(shapely.MultiPoint(np.asarray(getattr(p, 'p', p), float)[:, :2]).convex_hull.simplify(0.01).exterior.coords)[:-1]
    ring = ring if shapely.Polygon(ring).exterior.is_ccw else ring[::-1]
    k = len(ring)
    q, n = np.arange(k), (np.arange(k) + 1) % k
    solid.add(np.vstack([np.column_stack([ring, np.full(k, lo)]), np.column_stack([ring, np.full(k, hi)]), [(*ring.mean(0), hi)]]),
              np.concatenate([np.column_stack([q, n, n + k]), np.column_stack([q, n + k, q + k]), np.column_stack([q + k, n + k, np.full(k, 2 * k)])]), mat)


def skin(solid, grid, mat='rail', away=None):
    """一片格子（列 × 行 × 3）當碰撞，朝外的那一面會擋球。`away`：從哪裡往外（一點，或每一列一點），沒給就照格子的方向"""
    g = np.asarray(grid, float)
    r, c = g.shape[:2]
    i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
    q = (i * c + j).ravel()
    f = np.column_stack([q, q + 1, q + c + 1, q + c])
    p = g.reshape(-1, 3)
    if away is not None:
        o = np.broadcast_to(np.asarray(away, float).reshape(-1, 1, 3), (r, c, 3)).reshape(-1, 3)
        t = p[f]
        if (np.cross(t[:, 1] - t[:, 0], t[:, 3] - t[:, 0]) * (t.mean(1) - o[f].mean(1))).sum() < 0:
            f = f[:, ::-1]
    solid.add(p, f, mat)


def boxed(solid, strip, thick, floor, mat='rail'):
    """架高的跳板底下封起來：兩側和尾端的牆一路到 `floor`，球才不會鑽進去卡住。`thick`：旁邊矮牆的厚度"""
    g = strip.rings
    left, right = (g[:, e] + unit((g[:, e] - g.mean(1)) * [1, 1, 0]) * thick for e in (0, -1))
    rim = np.vstack([left, right[::-1]]) - V(0, 0, 0.04)
    k = len(rim)
    q = np.arange(k - 1)
    solid.add(np.vstack([rim, rim * [1, 1, 0] + V(0, 0, floor)]), np.column_stack([q, q + 1, q + k + 1, q + k]), mat)


def slab(solid, strip, thick, mat='rail'):
    """架空的坡道底面和兩側的碰撞（正面就是球道自己），形狀跟 `lane.Hole.underside` 畫的底板一樣"""
    g = strip.rings
    lo = g[:, [0, -1]].copy()
    lo[..., 2] = g[..., 2].min(1)[:, None] - thick
    skin(solid, lo, mat, g.mean(1) + V(0, 0, 1))
    for e in (0, 1):
        skin(solid, np.stack([g[:, -e], lo[:, e]], 1), mat, g.mean(1))


def rod(solid, a, b, r, mat='wood', sides=10):
    """圓木的碰撞"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    x = unit(np.cross(d, V(0, 0, 1) if abs(d[2]) < 0.9 else V(1, 0, 0)))
    y = np.cross(d, x)
    t = np.arange(sides) / sides * 2 * np.pi
    ring = (np.cos(t)[:, None] * x + np.sin(t)[:, None] * y) * r
    q, n = np.arange(sides), (np.arange(sides) + 1) % sides
    p = np.vstack([a + ring, b + ring, a[None], b[None]])
    solid.add(p, np.concatenate([np.column_stack([q, n, n + sides]), np.column_stack([q, n + sides, q + sides]),
                                 np.column_stack([n, q, np.full(sides, 2 * sides)]), np.column_stack([q + sides, n + sides, np.full(sides, 2 * sides + 1)])]), mat)


# ── 架子 ──
def trestle(w, st, every=2.5, thick=0.24, base='#ffffff', size=0.2, inset=0.12, first=0.5, brace=True, low=0.7, sink=0.35, over=False):
    """架高的球道：每隔一段兩根柱子加斜撐，一路立到地上（等地形算好才知道多長）。底下有別的球道就不立；`over`：柱子往外站，做成門架跨過去"""
    def make():
        g = st.rings
        mid = g.mean(1)
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=1))]
        at = np.arange(first, s[-1] - 0.2, every)
        prev = None
        for i, q in enumerate(at):
            k = min(int(np.searchsorted(s, q)), len(g) - 1)
            a, b = g[k, 0].copy(), g[k, -1].copy()
            side = unit((b - a) * [1, 1, 0])
            a, b = a + side * inset, b - side * inset
            run = mid[min(k + 1, len(g) - 1)] - mid[max(k - 1, 0)]
            steep = abs(run[2]) / max(np.hypot(*run[:2]), 1e-6)
            top = min(a[2], b[2], g[k][:, 2].min()) - thick - steep * size * 0.6          # 陡的地方橫木要再低一點，不然角會從球道冒出來
            span = np.hypot(*(b - a)[:2])
            for _ in range(10 if over else 0):
                if w.blocked(a, top):
                    a = a - side * 0.3
                if w.blocked(b, top):
                    b = b + side * 0.3
            astride = np.hypot(*(b - a)[:2]) > span + 0.1
            za, zb = (float(w.height(*e[:2])) for e in (a, b))
            if top - max(za, zb) < low or w.blocked(a, top) or w.blocked(b, top):
                prev = None
                continue
            seed = int(abs(a[0] * 31 + a[1] * 17) * 10) % 9973
            spread = min(0.09 * (top - min(za, zb)), 0.7)
            fa, fb = V(*(a - side * spread)[:2], za - sink), V(*(b + side * spread)[:2], zb - sink)
            ta, tb = V(*a[:2], top), V(*b[:2], top)
            cap = thick * 0.5
            parts = [beam(fa, ta, size, size, seed=seed, base=base, up=side), beam(fb, tb, size, size, seed=seed + 1, base=base, up=side),
                     beam(ta - side * 0.26 - V(0, 0, cap * 0.4), tb + side * 0.26 - V(0, 0, cap * 0.4), size * 1.05, size * 0.95, seed=seed + 2, base=base)]
            high = top - max(za, zb)
            if astride:
                for t, f, o in ((ta, fa, tb), (tb, fb, ta)):
                    parts.append(beam(t + unit(f - t) * 0.75, t + unit(o - t) * 0.75, 0.08, 0.15, seed=seed + 5, base=base))
            elif brace and high > 1.6:
                rows = max(1, int(high / 2.6))
                for r in range(rows):
                    f0, f1 = 0.08 + 0.86 * r / rows, 0.08 + 0.86 * (r + 1) / rows
                    pa, pb = ta + (fa - ta) * f0, tb + (fb - tb) * f1
                    qa, qb = ta + (fa - ta) * f1, tb + (fb - tb) * f0
                    n = unit(np.cross(side, V(0, 0, 1))) * size * 0.62
                    parts += [beam(pa + n, pb + n, 0.07, 0.15, seed=seed + 5 + r, base=base), beam(qa - n, qb - n, 0.07, 0.15, seed=seed + 15 + r, base=base)]
                    if r:
                        parts.append(beam(ta + (fa - ta) * f0, tb + (fb - tb) * f0, 0.1, 0.15, seed=seed + 25 + r, base=base))
            if brace and prev is not None and high > 2.2 and i % 2 and not astride:
                parts += [beam(prev[0] + (prev[2] - prev[0]) * 0.1, ta + (fa - ta) * 0.62, 0.08, 0.14, seed=seed + 40, base=base),
                          beam(prev[1] + (prev[3] - prev[1]) * 0.1, tb + (fb - tb) * 0.62, 0.08, 0.14, seed=seed + 41, base=base)]
            prev = None if astride else (ta, tb, fa, fb)
            for p in parts:
                w.add(p.dust(0.55, 0.75, 1.0, seed) if w.snowy else p)
    w.later.append(make)


def post(w, at, top, size=0.24, base='#ffffff', sink=0.4):
    """從 `top` 這個高度立到地上的一根柱子"""
    def make():
        x, y = at[:2]
        w.add(beam((x, y, float(w.height(x, y)) - sink), (x, y, top), size, size, seed=int(abs(x * 13 + y * 7)), base=base))
    w.later.append(make)


def deck(w, h, F, u0, u1, q0, q1, z, thick=0.22):
    """架高的發球台底下：地板的側面和四根柱子"""
    w.add(F.put(box((u0 - 0.3, q0 - 0.3, -thick), (u1 + 0.3, q1 + 0.1, -0.03), 'wood', 0.85, 0.02), 0, 0, z))
    for u in (u0, u1):
        for q in (q0, q1 - 0.3):
            post(w, F(u, q), F.o[2] + z - thick, 0.24)


# ── 機關 ──
def spinner(h, at, r=1.5, arms=2, period=5.0, high=0.17, thick=0.2, phase=0.0, base='#ffffff', tip='#c4473b'):
    """繞著柱子轉的橫木：把球掃開。`at` 是地面上的中心"""
    at = np.asarray(at, float)
    s, show = lane.Solid(), []
    for i in range(arms):
        a = np.pi * i / arms
        d = V(np.cos(a), np.sin(a), 0)
        lo, hi = at - d * r + V(0, 0, high), at + d * r + V(0, 0, high)
        rod(s, lo, hi, thick / 2, 'rail', 8)
        show.append(tube(np.array([lo, at + V(0, 0, high), hi]), thick / 2, 10, 'wood', hexa(base), seed=i))
        for e, q in ((lo, -d), (hi, d)):
            show.append(tube(np.array([e - q * 0.34, e - q * 0.02]), thick / 2 + 0.012, 10, 'clay', hexa(tip), caps='clay'))
            show.append(tube(np.array([e - q * 0.60, e - q * 0.50]), thick / 2 + 0.010, 10, 'clay', hexa('#ece6d8'), caps=None))
    # 車過的木柱，上面一顆漆亮的圓頭
    knob = [(0.14 * np.cos(k), high + 0.33 + 0.14 * np.sin(k)) for k in np.linspace(-0.95, np.pi / 2, 10)]
    show += [q.move(*at) for q in (
        lathe([(0, 0.0), (0.21, 0.0), (0.21, 0.03), (0.17, 0.055)], 20, 'painted', hexa('#4b5058')),
        lathe([(0.15, 0.04), (0.15, high + 0.1), (0.175, high + 0.13), (0.175, high + 0.17), (0.1, high + 0.21), (0.07, high + 0.24)], 20, 'wood', hexa(base)),
        lathe(knob, 20, 'gloss', hexa(tip)))]
    rod(s, at, at + V(0, 0, high + 0.3), 0.16, 'rail', 12)
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=at, period=period, phase=phase, solid=pack(s), show=show, light=at + V(0, 0, 0.5)))


def pendulum(h, at, way, high=3.0, long=1.5, r=0.28, amount=0.85, period=3.2, phase=0.0, gap=0.06, frame=True, wide=2.3, base='#ffffff', w=None, rope='#b9a27a'):
    """吊在架子上左右擺的大圓木。`way`：球道的方向；圓木跟球道平行、橫著擺過去"""
    at, d = np.asarray(at, float), unit(np.asarray(way, float))
    side = V(d[1], -d[0], 0)
    top = at + V(0, 0, high)
    c = at + V(0, 0, r + gap)
    s = lane.Solid()
    rod(s, c - d * long / 2, c + d * long / 2, r, 'rail', 12)
    show = [tube(np.array([c - d * long / 2, c, c + d * long / 2]), r, 14, 'bark', 1.0, seed=int(phase * 100) + 3)]
    for e in (-0.32, 0.32):
        q = c + d * long * e
        t = np.linspace(0, 2 * np.pi, 13)
        show += [tube(np.array([q + V(0, 0, r), top + d * long * e * 0.8]), 0.022, 6, 'cloth', hexa(rope), caps=None),
                 tube(np.array([q + (side * np.cos(k) + V(0, 0, 1) * np.sin(k)) * (r + 0.015) for k in t]), 0.026, 6, 'cloth', hexa(rope), caps=None)]
    h.movers.append(dict(kind='swing', axis=tuple(d), origin=top, period=period, phase=phase, amount=amount, solid=pack(s), show=show, light=at + V(0, 0, 1.0)))
    if frame and w is not None:
        def make():
            for e in (-0.42, 0.42):
                q = top + d * long * e
                for k in (-1, 1):
                    foot = q + side * k * wide * 1.12
                    z = float(w.height(*foot[:2]))
                    leg = beam(V(foot[0], foot[1], z - 0.3), q + side * k * 0.16 + V(0, 0, 0.12), 0.2, 0.2, seed=int(abs(foot[0]) * 7) + k, base=base)
                    w.add(leg.dust(0.4, 0.8, 1.0) if w.snowy else leg)
            bar = beam(top - d * long * 0.62, top + d * long * 0.62, 0.22, 0.22, seed=9, base=base)
            w.add(bar.dust(0.9, 0.5, 0.9) if w.snowy else bar)
            w.add(pillow(top - d * long * 0.6 + V(0, 0, 0.11), top + d * long * 0.6 + V(0, 0, 0.11), 0.2, 0.08, 3) if w.snowy else [])
        w.later.append(make)


# 到站把球推出車廂的力：車廂裡鋪的東西很黏，會動的地板又會再拉住球，要比兩個加起來大才推得動
UNLOAD = 27.0


def carriage(o, yaw, wide, long, wall=1.1):
    """載球的車廂（纜車、天燈的籃子）的碰撞：前後開口有一點點門檻，兩側有欄杆；底面中心在 `o`"""
    a, b = wide / 2, long / 2
    s = lane.Solid()
    m = kit.rot(yaw).T
    put = lambda p: np.asarray(p, float) @ m + o
    s.add(put([(-a, -b, 0), (a, -b, 0), (a, b, 0), (-a, b, 0)]), [[0, 1, 2, 3]], 'deep')
    for q in (-b, b):
        s.add(put([(-a, q - 0.05, 0), (a, q - 0.05, 0), (a, q, 0.035), (-a, q, 0.035), (a, q + 0.05, 0), (-a, q + 0.05, 0)]), [[0, 1, 2, 3], [3, 2, 4, 5]], 'wood')
        s.add(put([(-a, q, 0), (a, q, 0), (a, q, -0.25), (-a, q, -0.25)]), [[0, 1, 2, 3]], 'wood')
    for u in (-a, a):
        cube(s, (u - 0.05, -b, -0.2), (u + 0.05, b, wall), 'rail', yaw, o)
    return pack(s)


def paddles(R=2.3, wide=0.9, n=14, base='#ffffff', seed=0):
    """水車的輪子：軸是 x，中心在原點"""
    g = []
    for x in (-wide / 2, wide / 2):
        for r, t in ((R * 0.97, 0.16), (R * 0.70, 0.12)):
            a = np.linspace(0, 2 * np.pi, n * 2 + 1)
            ring = np.column_stack([np.full(len(a), x), np.cos(a) * r, np.sin(a) * r])
            for i in range(n):
                g.append(beam(ring[i * 2], ring[i * 2 + 2], 0.07, t, seed=seed + i, up=unit(ring[i * 2 + 1] * [0, 1, 1]), base=base, cuts=1))
        for i in range(n // 2):
            a = i / (n // 2) * 2 * np.pi
            d = V(0, np.cos(a), np.sin(a))
            g.append(beam(V(x, 0, 0) + d * 0.12, V(x, 0, 0) + d * R * 0.96, 0.08, 0.13, seed=seed + 40 + i, up=(1, 0, 0), base=base, cuts=2))
    for i in range(n):
        a = i / n * 2 * np.pi + 0.05
        d, t = V(0, np.cos(a), np.sin(a)), V(0, -np.sin(a), np.cos(a))
        lo = d * R * 0.72
        c = np.array([V((-1, 1)[k & 1] * (wide / 2 - 0.045), 0, 0) + lo + d * (0, R * 0.30)[k >> 1 & 1] + t * ((-1, 1)[k >> 2 & 1] * 0.022) for k in range(8)])
        g.append(blocks(c[None], 0.008, 'wood', kit.wood_tint(np.random.default_rng(seed + i), 1, base)[0], grain=0, seed=seed + i))
    g.append(tube(np.array([V(-wide / 2 - 0.5, 0, 0), V(wide / 2 + 0.5, 0, 0)]), 0.15, 12, 'wood', hexa(base), seed=seed))
    for x in (-wide / 2, wide / 2):
        g.append(tube(np.array([V(x - 0.06, 0, 0), V(x + 0.06, 0, 0)]), 0.24, 14, 'metal', 1.0, caps='metal'))
    return join(g)


def bell(s=1.0, tint='#a8793a'):
    """銅鐘，上面吊環在原點"""
    q = [(0.0, -0.10), (0.14, -0.11), (0.26, -0.18), (0.33, -0.32), (0.36, -0.55), (0.42, -0.80), (0.54, -0.98), (0.62, -1.06), (0.62, -1.11), (0.56, -1.12), (0.47, -0.98), (0.36, -0.80), (0.30, -0.55), (0.26, -0.34), (0.0, -0.26)]
    g = [lathe([(r, z) for r, z in q], 28, 'clay', hexa(tint) * 1.5, 60)]
    for z, r in ((-0.36, 0.345), (-0.92, 0.515), (-1.02, 0.60)):
        a = np.linspace(0, 2 * np.pi, 29)
        g.append(tube(np.column_stack([np.cos(a) * r, np.sin(a) * r, np.full(29, z)]), 0.016, 6, 'clay', hexa(tint) * 2.2, caps=None))
    g += [box((-0.08, -0.16, -0.12), (0.08, 0.16, 0.06), 'metal', 1.2, 0.02), tube(np.array([V(0, 0, -0.24), V(0, 0, -0.88)]), 0.025, 8, 'metal'), lathe([(0, -1.0), (0.08, -0.97), (0.10, -0.92), (0.05, -0.84), (0, -0.84)], 12, 'metal')]
    return join(g).scale(s)


# ── 字和牌子 ──
_font = []


def _glyphs(text, bold, fine=3):
    """一行字的平面網格：(點, 三角形)，中心在原點。`fine`：彎的地方切多細"""
    import bpy
    c = bpy.data.curves.new('t', 'FONT')
    c.body, c.font, c.size, c.extrude, c.resolution_u = text, _font[0], 1.0, 0.0, fine
    c.align_x, c.align_y = 'CENTER', 'CENTER'
    c.offset = bold
    o = bpy.data.objects.new('t', c)
    m = o.to_mesh()
    m.calc_loop_triangles()
    p = np.array([v.co[:] for v in m.vertices], float).reshape(-1, 3)
    f = np.array([t.vertices[:] for t in m.loop_triangles], int).reshape(-1, 3)
    o.to_mesh_clear()
    bpy.data.objects.remove(o), bpy.data.curves.remove(c)
    return p - (p.min(0) + p.max(0)) / 2, f


def letters(text, high=0.3, deep=0.012, bold=0.004, tint='#f7efdc', fine=3):
    """字的網格：站在 x-z 平面上、朝 -y，中心在原點；`high` 是一個國字多高"""
    import bpy
    if not _font:
        root = pathlib.Path(bpy.utils.resource_path('LOCAL'))
        file = next(p for p in root.rglob('*CJK*') if p.suffix in ('.woff2', '.ttf', '.otf', '.ttc'))
        _font.append(bpy.data.fonts.load(str(file)))
        q = _glyphs('國', 0.0)[0]
        _font.append(float(np.ptp(q[:, 1])))
    p, f = _glyphs(text, bold, fine)
    p = np.column_stack([p[:, 0], np.full(len(p), -deep), p[:, 1]]) * [high / _font[1], 1, high / _font[1]]
    q = kit.Part(p, f, np.tile(V(0, -1, 0), (len(p), 1)), p[:, [0, 2]], 'clay', hexa(tint))
    a = p[f]
    flip = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0])[:, 1] > 0
    q.f[flip] = q.f[flip][:, ::-1]
    q.film[:] = 1           # 不擋光：不然字的周圍會黑一團
    return q


def behind_tees(w):
    """開球的時候鏡頭在的地方：這裡長了樹叢，鏡頭就會卡在葉子裡"""
    def spot(h):
        d = unit((np.asarray(h.guide[1], float) - h.tee) * [1, 1, 0])
        return LineString([(h.tee - d * 4.2)[:2], (h.tee - d * 1.7)[:2]]).buffer(1.35)
    return shapely.union_all([spot(h) for h in w.holes])


def tee_sign(number, name, par, base='#ffffff', plate='#20503f', snow=True, deep=0.4):
    """發球台旁邊的牌子：搪瓷牌釘在木樁上，跟畫面左上角那張一樣。`deep`：木樁往下伸多長"""
    g = [beam((-0.52, 0.05, -deep), (-0.52, 0.05, 1.32), 0.1, 0.1, seed=number, base=base), beam((0.52, 0.05, -deep), (0.52, 0.05, 1.32), 0.1, 0.1, seed=number + 20, base=base),
         box((-0.72, -0.03, 0.62), (0.72, 0.0, 1.24), 'clay', hexa('#f3ead4'), 0.008), box((-0.695, -0.042, 0.645), (0.695, -0.02, 1.215), 'clay', hexa(plate), 0.006),
         beam((-0.86, 0.02, 1.33), (0.86, 0.02, 1.33), 0.24, 0.07, seed=number + 40, base=base)]
    g += [box((-0.66, -0.052, 0.68), (-0.24, -0.03, 1.18), 'clay', hexa('#f3ead4'), 0.006)]
    # 背面：三片木板
    rng = np.random.default_rng(number + 60)
    g += [box((-0.714, 0.0, 0.624 + k * 0.206), (0.714, 0.026, 0.824 + k * 0.206), 'wood', kit.wood_tint(rng, 1, base)[0], 0.007, seed=number * 3 + k) for k in range(3)]
    size = {1: 0.30, 2: 0.27, 3: 0.235, 4: 0.19}.get(len(name), 0.15)
    # 字要離開板子一點，不然烘光的時候會吃到板子的影子
    g += [letters(str(number), 0.36, bold=0.012, tint=plate).move(-0.45, -0.066, 0.93), letters(name, size, bold=0.007).move(0.235, -0.056, 1.03), letters(f'標準桿 {par}', 0.115, bold=0.004).move(0.235, -0.056, 0.755)]
    if snow:
        g.append(pillow((-0.86, 0.02, 1.365), (0.86, 0.02, 1.365), 0.23, 0.08, number, rows=5, step=0.14))
    return join(g).on_vertices()


def scatter(w, makers, count, keep, seed=0, scale=(0.7, 1.3), near=None, clump=0.0, sink=0.06, tilt=0.0, bare=None):
    """把小東西隨機撒在地形上。`makers`：零件的清單；`keep`：不能放的範圍；`near`：只放在這個範圍裡；`bare`：撒完再把碰到這裡的拿掉（別的不會跟著換位置）"""
    reach = [float(np.hypot(q.p[:, 0], q.p[:, 1]).max()) for q in makers]
    rng = np.random.default_rng(seed)
    shapely.prepare(keep)
    x0, y0, x1, y1 = near.bounds if near is not None else (*(w.size[0] + 2), *(w.size[1] - 2))
    done = 0
    for _ in range(count * 40):
        if done >= count:
            break
        x, y = rng.uniform(x0, x1), rng.uniform(y0, y1)
        q = Point(x, y)
        if keep.contains(q) or (near is not None and not near.contains(q)) or kit.N0(V(x + 40, y), 0.12, 2) < clump:
            continue
        i = int(rng.integers(len(makers)))
        k = rng.uniform(*scale)
        # 大的要離遠一點，不能壓到球道的邊
        if keep.distance(q) < reach[i] * k - 0.55:
            continue
        part = makers[i].copy()
        if tilt:
            part.turn(rng.normal(0, tilt), 0)
        part.put((x, y, float(w.height(x, y)) - sink * k), rng.uniform(0, 6.28), k)
        if bare is None or bare.distance(q) > reach[i] * k:
            w.add(part)
        done += 1


# ── 遠景 ──
def mountains(w, high=95.0, reach=430.0, seed=0, layer='cliff', mix=0.0, rings=34, sides=190, rough=1.0, start=10.0, near=0.0, tint=1.0, gaps=(), floor=None):
    """地形外面接著的山：越遠越高的稜線。`gaps`：(方位, 多寬, 剩幾成)，留一個看得到天際線的缺口；`floor`：山谷最低到哪（河在地形邊上就被雪蓋住）"""
    (x0, y0), (x1, y1) = w.size
    c = (w.size[0] + w.size[1]) / 2
    half = (w.size[1] - w.size[0]) / 2
    a = np.linspace(0, 2 * np.pi, sides + 1)
    d = np.column_stack([np.cos(a), np.sin(a)])
    edge = np.minimum(half[0] / np.maximum(np.abs(d[:, 0]), 1e-6), half[1] / np.maximum(np.abs(d[:, 1]), 1e-6)) - 1.2
    t = np.linspace(0, 1, rings)
    r = edge[None] + (reach - edge[None]) * (t**1.7)[:, None]
    r[1] = edge + 1.25
    x, y = c[0] + d[None, :, 0] * r, c[1] + d[None, :, 1] * r
    out = r - edge[None]
    p2 = np.stack([x, y], -1)
    n = kit.Noise(seed + 90)
    ridge = sum(np.abs(1 - np.abs(n(p2 + 311 * k, f, 1) * 2.2)) * s for k, (f, s) in enumerate(((0.0065, 1.0), (0.014, 0.5), (0.031, 0.23), (0.07, 0.10))))
    grow = smooth(start, 210, out) ** 1.15
    for way, wide, left in gaps:
        off = np.abs((a - way + np.pi) % (2 * np.pi) - np.pi)
        grow = grow * (left + (1 - left) * smooth(wide * 0.5, wide * 1.2, off))[None]
    z = w.base(x, y) + near * smooth(0, 40, out) + grow * high * np.maximum(ridge * rough - 0.35, 0.02)
    # 跟地形的邊緣接起來：地形在邊上實際多高，往外慢慢回到原本的
    ex, ey = c[0] + d[:, 0] * (edge + 1.2), c[1] + d[:, 1] * (edge + 1.2)
    z += (w.height(ex, ey) - w.base(ex, ey))[None] * np.exp(-np.maximum(out - 1.2, 0) / 9)
    if floor is not None:
        z = np.maximum(z, floor)
    z[0] = w.height(x[0], y[0]) - 0.25
    p = np.stack([x, y, z], -1)
    part = kit.surface(p, layer, tint=tint)
    if part.n[:, 2].mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    part.uv = part.p[:, :2] / 46.0
    steep = 1 - smooth(0.52, 0.80, part.n[:, 2] + 0.10 * kit.N0(part.p, 0.05, 3))
    if w.snowy:
        part.mix = np.clip(1 - steep, 0, 1)
    elif mix:
        part.mix = np.clip(mix * (1 - steep), 0, 1)
        part.layer2[:] = kit.LAYER[w.cover]
    return part.on_vertices()


def canopy(w, area, hills, seed=0, tints=('#5f8248', '#6e8c48', '#547a45'), cell=1.9, every=4.3, r=(2.2, 3.7), bare=-0.25, dark=0.40):
    """遠處的樹林：一團一團的樹冠連成一片，只看得到上面。`hills`：地形外面的那片山"""
    from scipy.spatial import cKDTree
    rng = np.random.default_rng(seed)
    x0, y0, x1, y1 = area.bounds
    X, Y = np.meshgrid(np.arange(x0, x1, cell), np.arange(y0, y1, cell))
    X, Y = X + rng.uniform(-0.3, 0.3, X.shape) * cell, Y + rng.uniform(-0.3, 0.3, X.shape) * cell
    q = hills.p[:, :2]
    look = cKDTree(q)

    def ground(x, y):
        d, i = look.query(np.column_stack([x, y]), k=4)
        k = 1 / (d + 0.2) ** 2
        return (hills.p[i, 2] * k).sum(1) / k.sum(1)
    gx, gy = np.meshgrid(np.arange(x0, x1, every), np.arange(y0, y1, every))
    at = np.column_stack([gx.ravel(), gy.ravel()]) + rng.uniform(-0.42, 0.42, (gx.size, 2)) * every
    at = at[shapely.contains_xy(area, at[:, 0], at[:, 1])]
    at = at[kit.N0(at, 0.03, 2) > bare]
    size, up = rng.uniform(*r, len(at)), rng.uniform(1.4, 3.4, len(at))
    foot = ground(at[:, 0], at[:, 1])
    tone = np.stack([hexa(t) for t in tints])[rng.integers(0, len(tints), len(at))] * rng.uniform(0.75, 1.25, (len(at), 1))
    p2 = np.column_stack([X.ravel(), Y.ravel()])
    d, i = cKDTree(at).query(p2, k=6)
    rr = size[i]
    lump = np.sqrt(np.clip(1 - (d / rr) ** 2, 0, None)) * rr * (1 + 0.16 * kit.N0(p2, 0.5, 2))[:, None]
    z = np.where(d < rr, foot[i] + up[i] + lump, -1e9)
    best = z.argmax(1)
    row = np.arange(len(p2))
    top = z[row, best]
    bare_ = top < -1e8
    g = ground(p2[:, 0], p2[:, 1])
    z = np.where(bare_, g - 1.5, np.maximum(top, g - 1.5))
    part = kit.surface(np.column_stack([p2, z]).reshape(*X.shape, 3), 'leaf')
    if part.n[:, 2].mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    k = np.where(bare_, 0, lump[row, best] / size[i[row, best]])
    part.tint = tone[i[row, best]] * (dark + (1.15 - dark) * k)[:, None]
    part.uv = part.p[:, :2] / 3.1
    f = part.f
    keep = shapely.contains_xy(area, *part.p[f].mean(1)[:, :2].T) & ~bare_[f].all(1)
    return part.only(keep).on_vertices()


def sheet(shape, z, grid=1.1, rims=(0.25, 0.7), exact=False):
    """一片平的多邊形，切成大小差不多的三角形：回傳 (點, 面, 離邊多遠)。`exact`：輪廓照原樣（小圓、尖角），只把太長的邊切短"""
    import mathutils.geometry as mg
    from mathutils import Vector
    P, F, D, k = [], [], [], 0
    for poly in getattr(shape, 'geoms', [shape]):
        pts, cons = [], []
        for l in [poly.exterior, *poly.interiors]:
            m = max(8, int(l.length / (grid * 0.5)))
            base = len(pts)
            if exact:
                line = shapely.segmentize(l, grid * 0.5).coords[:-1]
                m = len(line)
                pts += [q[:2] for q in line]
            else:
                pts += [l.interpolate(i / m, True).coords[0] for i in range(m)]
            cons += [(base + i, base + (i + 1) % m) for i in range(m)]
        x0, y0, x1, y1 = poly.bounds
        for off in rims:
            q = poly.buffer(-off)
            for g in getattr(q, 'geoms', [q]):
                if not g.is_empty:
                    m = max(6, int(g.exterior.length / (grid * 0.65)))
                    pts += [g.exterior.interpolate(i / m, True).coords[0] for i in range(m)]
        gx, gy = np.meshgrid(np.arange(x0, x1, grid), np.arange(y0, y1, grid))
        gx = gx + (np.arange(gx.shape[0]) % 2)[:, None] * grid / 2
        keep = shapely.contains_xy(poly.buffer(-max(rims) - 0.4 * grid), gx, gy)
        pts += list(zip(gx[keep], gy[keep]))
        co, _, faces, _, _, _ = mg.delaunay_2d_cdt([Vector(q) for q in pts], cons, [], 0, 1e-5)
        co = np.array([tuple(q) for q in co])
        f = np.array([q for q in faces if len(q) == 3], int)
        mid = co[f].mean(1)
        f = f[shapely.contains_xy(poly, mid[:, 0], mid[:, 1])]
        a = co[f]
        area = (a[:, 1, 0] - a[:, 0, 0]) * (a[:, 2, 1] - a[:, 0, 1]) - (a[:, 1, 1] - a[:, 0, 1]) * (a[:, 2, 0] - a[:, 0, 0])
        f[area < 0] = f[area < 0][:, ::-1]
        P.append(np.column_stack([co, np.full(len(co), float(z))])), F.append(f + k), D.append(shapely.distance(shapely.points(co), poly.boundary))
        k += len(co)
    return np.concatenate(P), np.concatenate(F), np.concatenate(D)


def stream(way):
    """水往哪個方向流 → 水面的貼圖座標（遊戲的著色器照這個方向捲動）"""
    d = unit(np.asarray(way, float)[..., :2]) * [1, -1]
    return 0.5 + 0.49 * d


def pool(shape, z, tint='#2c6f7d', edge=0.9, grid=1.1, flow=0.0, foam=1.0):
    """水面（只有樣子）。靠岸的地方 mix 接近 `foam`：顏色淡、有泡沫。`flow`：流多快（0～1）"""
    p, f, d = sheet(shape, z, grid)
    part = kit.Part(p, f, np.tile(V(0, 0, 1), (len(p), 1)), np.full((len(p), 2), 0.5), 'water', hexa(tint), mix=foam * (1 - smooth(0, edge, d)))
    part.sway[:] = flow
    return part.on_vertices()


def frozen(shape, z, tint='#ffffff', dense=0.5, snow=1.0, ends=None):
    """結冰的水面，靠岸和一塊一塊的地方蓋著雪"""
    p, f, d = sheet(shape, z, 1.6, (0.5, 1.4))
    part = kit.Part(p, f, np.tile(V(0, 0, 1), (len(p), 1)), p[:, :2] / kit.REPEAT['ice'], 'ice', hexa(tint), lm=p[:, :2], chart_id=kit.chart(), dense=dense)
    n = kit.N0(p, 0.16, 3)
    part.mix = np.clip(snow * (1 - smooth(0.3, 2.4, d + 1.5 * n) + 0.75 * smooth(0.12, 0.42, n)), 0, 1)
    if ends is not None:
        # 靠近地形邊緣的地方整片蓋著雪，跟外面的雪原接起來
        (x0, y0), (x1, y1) = ends
        out = np.minimum.reduce([p[:, 0] - x0, x1 - p[:, 0], p[:, 1] - y0, y1 - p[:, 1]])
        part.mix = np.maximum(part.mix, 1 - smooth(3, 14, out + 4 * n))
    return part


def bar_gate(w, h, F, u, v, z, wide, period, phase, hold, tint='#b9382f', pole='#8d6e58', snow=0.0):
    """月台邊的橫桿：車子不在就擋著球，停好才升起來。升到頂的那段時間（`hold`）加前後不到一秒是開的"""
    o = F(u, v, z)
    a = wide / 2
    s = lane.Solid()
    rod(s, F(u - a, v, z + 0.092), F(u + a, v, z + 0.092), 0.052, 'deep', 10)
    g = []
    n = max(5, int(wide / 0.24) | 1)
    x = np.linspace(-a, a, n + 1)
    for i in range(n):
        g.append(tube(np.array([(x[i], 0, 0.092), (x[i + 1], 0, 0.092)]), 0.05, 10, 'gloss', hexa(tint) if i % 2 == 0 else hexa('#efe7d6'), caps='gloss' if i in (0, n - 1) else None))
    g += [tube(np.array([(q * (a + 0.04), 0, 0.02), (q * (a + 0.04), 0, 0.17)]), 0.075, 12, 'metal', 0.6) for q in (-1, 1)]
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, 0.185), period=period, phase=float(phase) % 1.0, hold=hold, solid=pack(s), show=[F.put(join(g), u, v, z)], light=o + V(0, 0, 0.6)))
    g = []
    for q in (-1, 1):
        g += [tube(np.array([(q * (a + 0.04), 0, -0.35), (q * (a + 0.04), 0, 0.52)]), 0.05, 10, 'wood', hexa(pole), caps='wood'), lathe([(0, 0.52), (0.075, 0.52), (0.08, 0.56), (0.05, 0.61), (0, 0.62)], 10, 'metal', 0.6).move(q * (a + 0.04), 0, 0)]
        h.round_solid(F(u + q * (a + 0.04), v, z - 0.1), 0.06, 0.7, 'rail', 8)
        if snow:
            g.append(lathe([(0.075, 0.60), (0.07, 0.66), (0.035, 0.69), (0, 0.695)], 10, 'snow').move(q * (a + 0.04), 0, 0))
    w.add(F.put(join(g).on_vertices(), u, v, z))


# ── 海 ──
# 熱帶的海：（水深, 顏色）
SEA = ((0.0, '#c9efdd'), (0.4, '#8fe0d0'), (1.2, '#3fc3c4'), (2.6, '#1b9bb4'), (5.0, '#10709a'), (12.0, '#0c4f80'))


def ocean(w, level=0.0, tints=SEA, step=1.25, reach=520, reef=0.0, foam=0.42, cut=None):
    """熱帶的海：照水深上色，淺的地方透出沙子，靠岸有泡沫。`reef`：海底的珊瑚讓顏色一塊一塊變深。`cut`：這塊地方不要鋪水面（會分開的海、看得到底的潟湖）"""
    (x0, y0), (x1, y1) = w.size
    at, col = np.array([t[0] for t in tints]), np.array([hexa(t[1]) for t in tints])

    def shade(X, Y):
        """這一點的海是什麼顏色、多少泡沫、多深"""
        near = (X >= x0) & (X <= x1) & (Y >= y0) & (Y <= y1)
        depth = level - np.where(near, w.height(X, Y), w.base(X, Y))
        p2 = np.stack([X, Y], -1)
        d = np.maximum(depth + 0.35 * kit.N0(p2, 0.11, 2) * smooth(0.3, 2, depth), 0)
        c = np.stack([np.interp(d, at, col[:, i]) for i in range(3)], -1)
        if reef:
            k = reef * smooth(0.10, 0.34, kit.N0(p2 + 31, 0.14, 3)) * smooth(0.7, 1.6, depth) * (1 - smooth(4, 8, depth))
            c = c * (1 - k[..., None] * V(0.45, 0.42, 0.30))
        return c.reshape(-1, 3), (1 - smooth(0.0, foam, depth)).ravel(), depth
    w.sea_shade = shade

    def grid(xs, ys, keep):
        X, Y = np.meshgrid(xs, ys)
        g = kit.surface(np.stack([X, Y, np.full(X.shape, float(level))], -1), 'water', np.full((X.size, 2), 0.5))
        if g.n[:, 2].mean() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        g.tint, g.mix, depth = shade(X, Y)
        mid = g.p[g.f].mean(1)
        return g.only((depth.ravel()[g.f].max(1) > -0.05) & keep(mid[:, 0], mid[:, 1])).on_vertices()
    xs, ys = np.linspace(x0, x1, int((x1 - x0) / step) + 1), np.linspace(y0, y1, int((y1 - y0) / step) + 1)
    hole = shapely.union_all(cut) if cut else None
    if hole is None:
        w.add(grid(xs, ys, lambda x, y: x > -9e9))
    else:
        # 碰到缺口的那幾格拿掉，照著缺口的形狀重新鋪；格子的頂點對齊，中間才沒有縫
        dx, dy = xs[1] - xs[0], ys[1] - ys[0]
        i, j = np.meshgrid(np.arange(len(xs) - 1), np.arange(len(ys) - 1))
        cells = shapely.box(xs[i], ys[j], xs[i + 1], ys[j + 1])
        hit = shapely.intersects(cells, hole)
        w.add(grid(xs, ys, lambda x, y: ~hit[np.clip(((y - y0) / dy).astype(int), 0, len(ys) - 2), np.clip(((x - x0) / dx).astype(int), 0, len(xs) - 2)]))
        p, f, _ = sheet(shapely.union_all(cells[hit]).difference(hole), level, 2.001 * max(dx, dy), (0.35,), True)
        g = kit.Part(p, f, np.tile(V(0, 0, 1), (len(p), 1)), np.full((len(p), 2), 0.5), 'water', 1.0)
        g.tint, g.mix, depth = shade(p[:, 0], p[:, 1])
        w.add(g.only(depth[g.f].max(1) > -0.05).on_vertices())
    far = lambda a, b: np.unique(np.r_[a - (np.geomspace(4, reach, 15) - 4)[::-1], np.linspace(a, b, 13), b + np.geomspace(4, reach, 15) - 4])
    w.add(grid(far(x0, x1), far(y0, y1), lambda x, y: ~((x > x0) & (x < x1) & (y > y0) & (y < y1))))


# ── 碼頭的木板 ──
def planks(h, st, base='#c9b08f', wide=0.30, over=0.08, thick=0.08, gap=0.012, seed=0, drop=0.004, rough=0.010, run=6.0, dense=1.25):
    """用真的木板鋪在長條球道上（球道自己用 `look='none'`）：一片一片橫著，深淺、高低都差一點"""
    g = np.asarray(st.rings if hasattr(st, 'rings') else st, float)
    a, b = g[:, 0], g[:, -1]
    mid = (a + b) / 2
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=1))]
    n = max(1, int(round(s[-1] / wide)))
    q = np.linspace(0, s[-1], n + 1)
    at = lambda t, e: np.stack([np.interp(t, s, e[:, i]) for i in range(3)], -1)
    rng = np.random.default_rng(seed)
    side = unit(b - a)
    t0, t1 = q[:-1] + gap / 2, q[1:] - gap / 2
    ex = (over + rng.uniform(-0.03, 0.03, (n, 2)))
    c = np.zeros((n, 8, 3))
    low = drop + rng.uniform(0, rough, n)
    for i in range(8):
        t = t1 if i >> 1 & 1 else t0
        e = at(t, b) + at(t, side) * ex[:, 1:] if i & 1 else at(t, a) - at(t, side) * ex[:, :1]
        c[:, i] = e - V(0, 0, 1) * (low + (0 if i >> 2 & 1 else thick) + rng.uniform(-0.002, 0.002, n))[:, None]
    return h.show.append(board(c, (t0 + t1) / 2, base, seed, run, dense, rng))


def board(c, t, base, seed, run, dense, rng):
    """一排木板 → 零件：每 `run` 公尺一塊光照貼圖，從上面投影"""
    out = []
    tint = kit.wood_tint(rng, len(c), base, 0.11)
    for k in range(int(t.max() / run) + 1):
        sel = np.flatnonzero((t >= k * run) & (t < (k + 1) * run))
        if not len(sel):
            continue
        p = blocks(c[sel], 0.012, 'wood', tint[sel], seed=seed + k, skip=(4,))
        x = unit((c[sel[0], 1] - c[sel[0], 0]) * [1, 1, 0])
        out.append(p.project(c[sel[0], 0], x, np.cross(V(0, 0, 1), x), rank=1, dense=dense))
    return join(out)


def plank_floor(h, F, shape, z, base='#c9b08f', along='u', wide=0.30, thick=0.08, gap=0.012, seed=0, drop=0.004, dense=1.25, over=0.06):
    """一塊平台的木板：`shape` 是局部座標的輪廓（shapely），木板順著 `along` 的方向"""
    rng = np.random.default_rng(seed)
    x0, y0, x1, y1 = shape.bounds
    lo, hi = (y0, y1) if along == 'u' else (x0, x1)
    n = max(1, int(round((hi - lo) / wide)))
    q = np.linspace(lo, hi, n + 1)
    C = []
    big = shape.buffer(over, join_style='mitre')
    for i in range(n):
        a, b = q[i] + gap / 2, q[i + 1] - gap / 2
        band = shapely.box(x0 - 1, a, x1 + 1, b) if along == 'u' else shapely.box(a, y0 - 1, b, y1 + 1)
        cut = big.intersection(band)
        for piece in getattr(cut, 'geoms', [cut]):
            if piece.is_empty or piece.area < 0.004:
                continue
            e = np.array(piece.exterior.coords)[:-1]
            k = 0 if along == 'u' else 1
            low, top = e[np.abs(e[:, 1 - k] - a) < 0.02], e[np.abs(e[:, 1 - k] - b) < 0.02]
            if len(low) < 2 or len(top) < 2:
                continue
            l0, l1, t0, t1 = low[:, k].min(), low[:, k].max(), top[:, k].min(), top[:, k].max()
            lift = drop + rng.uniform(0, 0.010)
            row = []
            for j in range(8):
                m = (t1 if j & 1 else t0) if j >> 1 & 1 else (l1 if j & 1 else l0)
                v = b if j >> 1 & 1 else a
                row.append(F(*((m, v) if k == 0 else (v, m)), z - lift - (0 if j >> 2 & 1 else thick)))
            C.append(row)
    c = np.array(C)
    if along != 'u':
        c = c[:, [1, 0, 3, 2, 5, 4, 7, 6]]
    h.show.append(board(c, np.zeros(len(c)), base, seed, 1.0, dense, rng))


def piles(w, pts, top, size=0.13, base='#8f7a63', deep=2.5, head=0.0, rope=False):
    """碼頭的木樁：從水底立起來。`top`：頂端多高"""
    for i, q in enumerate(pts):
        z = top if np.ndim(top) == 0 else top[i]
        rng = np.random.default_rng(int(abs(q[0] * 31 + q[1] * 17) * 10) % 9973)
        lo = V(q[0] + rng.normal(0, 0.05), q[1] + rng.normal(0, 0.05), min(float(w.base(np.array([q[0]]), np.array([q[1]]))[0]), z - 0.6) - deep * 0.3)
        r = size * rng.uniform(0.9, 1.15)
        g = [tube(np.array([lo, (lo + V(q[0], q[1], z)) / 2, V(q[0], q[1], z + head)]), r, 9, 'bark', hexa(base) * 3.4 * rng.uniform(0.85, 1.1), seed=i, bulge=0.05)]
        if rope:
            for k in range(3):
                g.append(tube(np.array([(q[0], q[1], z + head - 0.22 - 0.05 * k), (q[0], q[1], z + head - 0.18 - 0.05 * k)]), r + 0.02, 9, 'cloth', hexa('#c7a878'), caps=None))
        w.add(join(g).on_vertices())


def puff(w, at, look='Smoke', way=(0, 0, 0.6), box=(0, 0, 0), wild=0.15, size=0.4, life=2.0, color=('#ffffff',), power=1.0, alpha=0.4, fall=0.0, rate=6.0, clock=None):
    """一直冒東西的地方（風、蒸氣、火、火花），遊戲會照這個設定放粒子。`clock`：(幾秒一輪, 從哪裡開始, 一輪裡多少時間在冒)，跟機關同一個時鐘"""
    line = lambda c: [round(float((int(c[i:i + 2], 16) / 255) ** 2.2 * power), 4) for i in (1, 3, 5)]
    x, y, z = way
    a, b, c = box
    w.marks.append(dict(kind='puff', at=at, puff=dict(look=look, way=[round(float(q), 3) for q in (x, z, -y)], wild=wild, box=[round(float(abs(q)), 3) for q in (a, c, b)], size=size, life=life,
                                                     color=[line(q) for q in color], alpha=alpha, fall=fall, rate=rate, **({'clock': [float(q) for q in clock]} if clock else {}))))
