"""環島：把台灣縮成兩百多公尺長的立體觀光地圖，從台北出發，逆時針打一圈。每一洞都很長，但是都不難；一洞一種玩法，
東西平常不動，球碰到了才有反應（`react`、`Hole.cue`），沒有載著球走的車船。

  西部由北往南：1 九宮格（台北的夜市）　2 麻將骨牌（新竹的海邊）　3 打水漂（日月潭）　4 趕羊（清境）　5 擲筊（台南的廟）
  南部、東部往北：6 步步生蓮（高雄的龍虎塔）　7 割稻（池上）　8 注意落石（太魯閣）　9 區間測速（雪隧→台北）
"""
import functools
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import rotate, scale, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import curbs
import kit
import lane
import pirate_models
import rig
import taiwan_models as m
import town
import toys_models
from kit import V, box, hexa, join, lathe, smooth, spline, surface, tube, unit
from lane import Hole
from moon import film
from park import bare, wall_only
from pirate_models import both_sides
from rig import Frame, pad, turn_to
from toys import flush, lip, swept
from toys_models import AVG, coat
from world import World, log as log_

Z = V(0, 0, 1)
TURF = '#a2d36a'
SIZE = ((-86, -158), (95, 158))
SUN = (-0.52, -0.46, 0.72)
WHITE, INK, YELLOW, RED, TEAL = '#f2eee4', '#2b2e33', '#f3b62b', '#c93a2b', '#2a8790'
ROAD, SLAB = '#5d6166', '#c9c6bd'


# ── 台灣 ──
def spot(lon, lat):
    """經緯度 → 地圖上的公尺"""
    return (lon - 120.97) * 76.5, (lat - 23.6) * 83.25


COAST = [spot(*q) for q in (
    (121.537, 25.298), (121.61, 25.265), (121.69, 25.215), (121.745, 25.155), (121.82, 25.135), (121.923, 25.13), (121.945, 25.07), (122.007, 25.01), (121.945, 24.995), (121.87, 24.93),
    (121.83, 24.86), (121.835, 24.715), (121.87, 24.59), (121.80, 24.45), (121.76, 24.31), (121.69, 24.21), (121.655, 24.13), (121.625, 23.98), (121.60, 23.83), (121.53, 23.60), (121.51, 23.49),
    (121.455, 23.32), (121.385, 23.10), (121.31, 22.97), (121.23, 22.87), (121.16, 22.75), (121.01, 22.61), (120.90, 22.34), (120.89, 22.19), (120.865, 21.99), (120.855, 21.90), (120.80, 21.945),
    (120.76, 21.955), (120.735, 21.92), (120.69, 22.04), (120.705, 22.09), (120.65, 22.19), (120.59, 22.36), (120.44, 22.465), (120.34, 22.53), (120.27, 22.60), (120.25, 22.68), (120.175, 22.90),
    (120.155, 23.00), (120.055, 23.11), (120.08, 23.22), (120.14, 23.45), (120.13, 23.57), (120.17, 23.80), (120.38, 24.05), (120.50, 24.26), (120.585, 24.39), (120.67, 24.49), (120.755, 24.62),
    (120.86, 24.69), (120.92, 24.85), (121.01, 24.99), (121.08, 25.05), (121.24, 25.12), (121.35, 25.155), (121.42, 25.18), (121.48, 25.26))]
LAND = Polygon(COAST).buffer(3, 6).buffer(-6, 6).buffer(3, 6)
# 花東海岸往外一點：第 7 洞兩旁的谷地才放得下稻田
LAND = LAND.union(LineString([(19, -76), (32, -40), (47, 6)]).buffer(13.5)).buffer(4, 6).buffer(-4, 6)
# 太平洋邊的小海灣（第 8 洞的果嶺旁邊）
CAPE = Point(-35.5, -101.5).buffer(6.0)          # 第 6 洞的龍虎塔
COVE = Polygon([(53.0, 70.8), (54.4, 74.0), (60, 75.0), (66, 71.5), (73, 65), (67.5, 60), (62.0, 64.5), (59.2, 69.0)]).buffer(-1.0).buffer(1.6, 6)
LAND = LAND.union(CAPE).union(LineString([(-19, -126), (-12.6, -136.5)]).buffer(6.2)).buffer(2, 6).buffer(-2, 6).difference(COVE)
shapely.prepare(LAND)
# 山脈：稜線上的點（x, y, 多高, 多寬）
RIDGES = [
    [(48, 84, 7.0, 8), (40, 72, 11, 11), (33, 62, 14, 13), (25, 48, 14.5, 13), (23, 32, 14, 12), (19, 14, 15, 12), (12, 0, 15.5, 11), (0, -11.5, 19, 10), (-1, -26, 14.5, 11), (-3, -44, 13, 12), (-9, -62, 12.5, 12), (-14, -80, 12, 10), (-17, -94, 7.5, 8), (-14, -108, 4.0, 6), (-13, -120, 2.2, 5)],
    [(33, 62, 14, 13), (20, 66, 15, 10), (18, 78, 9, 9), (30, 92, 5.0, 8), (46, 102, 4.6, 6), (56.6, 100.0, 7.2, 4.6)],
    [(55, 12, 1.2, 2.4), (51.5, 0, 3.2, 3.2), (45, -18, 3.9, 3.4), (38.5, -36, 3.6, 3.4), (31.5, -54, 3.0, 3.2), (27, -66, 1.2, 2.6)],
    [(-8, 74, 3.0, 8), (-9, 58, 4.2, 9), (-8, 44, 4.6, 9), (-14, 12, 4.5, 9), (-20, -4, 5.0, 9), (-26, -26, 3.2, 8), (-26, -48, 2.6, 8)],
]
VALLEY = Frame(13, -72.5, 0, turn_to((13, -72.5), (41, 8)))        # 第 7 洞的直路
CITY_Z = 0.72
TAIPEI = Polygon([(12, 109), (13, 118), (20, 127.5), (36, 129), (52, 128), (64, 126), (66, 118), (61, 105.5), (47, 105.5), (42.5, 108.0), (24, 106.8)])
shapely.prepare(TAIPEI)
YANG = (43.5, 131.5, 5.6, 6.5)        # 陽明山


def shore(x, y):
    """離海岸多遠：陸地上是正的"""
    q = shapely.points(np.asarray(x, float), np.asarray(y, float))
    d = shapely.distance(q, LAND.boundary)
    return np.where(shapely.contains(LAND, q), d, -d)


def ridge(x, y, line):
    """離稜線最近的地方：山有多高、離多遠（用山的寬度算）"""
    best = np.zeros(np.shape(x))
    for a, b in zip(line[:-1], line[1:]):
        a, b = np.array(a, float), np.array(b, float)
        d = b[:2] - a[:2]
        t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d @ d), 0, 1)
        far = np.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1])
        high, wide = a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t
        best = np.maximum(best, high * np.exp(-(far / wide) ** 2 * 1.15))
    return best


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    p = np.stack([x, y], -1)
    d = shore(x, y) + 0.7 * kit.N0(p, 0.09, 3)
    z = np.interp(d, [-90, -30, -14, -6, -2, 0, 3, 9, 25], [-14, -8.5, -4.6, -2.3, -0.75, 0, 0.55, 0.85, 1.3])
    top = np.maximum.reduce([ridge(x, y, q) for q in RIDGES])
    a, b, high, wide = YANG
    top = np.maximum(top, high * np.exp(-((x - a) ** 2 + (y - b) ** 2) / wide**2))
    # 稜線：山越高的地方起伏越大
    n = sum(np.abs(kit.N0(p + 40 * i, f, 2)) * s for i, (f, s) in enumerate(((0.045, 1.0), (0.10, 0.5), (0.22, 0.22))))
    rough = np.clip(1.28 - 1.15 * n, 0.35, 1.3)
    k = smooth(1.0, 6.0, top)
    top = top * (1 - k + k * rough)
    z = z + top * smooth(-0.5, 5.0, d)
    # 縱谷：谷底是平的
    u, v = VALLEY.back(x, y)
    k = smooth(17.0, 11.0, np.abs(u - 0.5)) * smooth(-9, -4, v) * smooth(98, 92, v) * smooth(1.0, 4.0, d)
    z = z * (1 - k) + (0.72 + 0.10 * kit.N0(p, 0.12, 2)) * k
    # 台北：整平
    q = shapely.points(x, y)
    k = smooth(0.0, 3.5, shapely.distance(q, TAIPEI.boundary) * np.where(shapely.contains_properly(TAIPEI, q), 1, -1) + 1.0) * smooth(0.5, 2.0, d)
    return z * (1 - k) + CITY_Z * k


# ── 路面、標線 ──
def tris(piece):
    p, f = piece[0], np.asarray(piece[1])
    return p, (np.vstack([f[:, [0, 1, 2]], f[:, [0, 2, 3]]]) if f.shape[1] == 4 else f)


def stencil(piece, shape, color, layer='painted', lift=0.005):
    """圖案照著路面自己的三角形切出來，貼在上面：上坡、彎道都貼得平"""
    p, f = tris(piece)
    tri = shapely.polygons(p[f][:, :, :2])
    shape = shape.buffer(0)
    shapely.prepare(shape)
    P, F, k = [], [], 0
    for i in np.flatnonzero(shapely.intersects(tri, shape)):
        a = p[f[i]]
        m = np.column_stack([a[:, :2], np.ones(3)])
        if abs(np.linalg.det(m)) < 1e-9:
            continue
        c = np.linalg.solve(m, a[:, 2])
        for q in shapely.get_parts(shapely.intersection(tri[i], shape)):
            if q.geom_type != 'Polygon' or q.area < 1e-6:
                continue
            for t in shapely.get_parts(shapely.constrained_delaunay_triangles(q)):
                xy = np.array(shapely.geometry.polygon.orient(t).exterior.coords)[:3]
                P.append(np.column_stack([xy, xy @ c[:2] + c[2] + lift]))
                F.append([k, k + 1, k + 2])
                k += 3
    P = np.vstack(P)
    return film(kit.Part(P, np.array(F), np.tile(Z, (len(P), 1)), P[:, :2] / kit.REPEAT[layer], layer, coat(color, layer) if isinstance(color, str) else color))


class Along:
    """沿著一段球道的座標：(離中線多遠, 走了幾公尺) → 世界"""

    def __init__(self, st):
        g = st.rings
        self.a, self.b = g[:, 0], g[:, -1]
        n = g.shape[1]
        mid = (g[:, (n - 1) // 2] + g[:, n // 2]) / 2          # 半管的中間是最低的地方
        self.s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=1))]
        self.long, self.mid = float(self.s[-1]), mid

    def __call__(self, u, s):
        a, b, c = (np.array([np.interp(s, self.s, e[:, i]) for i in range(3)]) for e in (self.a, self.b, self.mid))
        return c + unit((b - a) * [1, 1, 0]) * u

    def way(self, s):
        return unit(self(0, min(s + 0.15, self.long)) - self(0, max(s - 0.15, 0)))

    def shape(self, pts, step=0.4):
        """(u, s) 的輪廓 → 世界上的形狀"""
        q = shapely.segmentize(Polygon(pts), step)
        return Polygon([self(*c)[:2] for c in np.array(q.exterior.coords)]).buffer(0)

    def band(self, u0, u1, s0, s1):
        return self.shape([(u0, s0), (u1, s0), (u1, s1), (u0, s1)])


def piece_of(h, st):
    return next(p for p in h.pieces if len(p[0]) == st.rings.shape[0] * st.rings.shape[1] and np.allclose(p[0][0], st.rings[0, 0]))


def lines(h, st, edge=0.18, dash=(1.2, 1.4), mid=WHITE, side=WHITE, ends=(0.0, 0.0)):
    """馬路的標線：兩邊的白實線、中間的虛線（`dash`：畫多長、空多長；None 是雙黃線）"""
    al, piece = Along(st), piece_of(h, st)
    half = np.linalg.norm(st.rings[0, -1] - st.rings[0, 0]) / 2
    a, b = ends[0], al.long - ends[1]
    if side:
        h.show.append(stencil(piece, shapely.union_all([al.band(e * (half - edge) - 0.045, e * (half - edge) + 0.045, a, b) for e in (-1, 1)]), side))
    if dash is None:
        h.show.append(stencil(piece, shapely.union_all([al.band(e * 0.09 - 0.032, e * 0.09 + 0.032, a, b) for e in (-1, 1)]), YELLOW))
    elif dash:
        q = np.arange(a + 0.5, b - dash[0], sum(dash))
        h.show.append(stencil(piece, shapely.union_all([al.band(-0.045, 0.045, s, s + dash[0]) for s in q]), mid))


def road(h, pts, width, tint=ROAD, **k):
    """柏油路：滾起來像石板"""
    k.setdefault('left', 'kerb'), k.setdefault('right', 'kerb')
    return h.strip(pts, width, 'stone', look='clay', tint=coat(tint, 'clay'), **k)


def kicker(h, F, v0, long, high, width, z=0.0, u=0.0, mat='wood', **k):
    """跳台：往上彎的一小段，盡頭的坡度是 2 × high / long"""
    t = np.linspace(0, 1, 6)
    return h.strip(F.pts([(u, v0 + long * q, z + high * q * q) for q in t]), width, mat, ground=False, step=0.3, **k)


def scoop(c, R, gate=None, base=0.0, out=0.0, at=(0, 0), wide=(24, 52), stretch=1.0):
    """碗一樣的果嶺：越外面越高，球會往中間滾。`gate`：從哪個方向進來（局部座標的向量），那一邊是平的，到邊上的高度是 `out`"""
    def z(u, v):
        x, y = np.asarray(u, float) - at[0], (np.asarray(v, float) - at[1]) / stretch
        r2 = x * x + y * y
        up = c * r2
        if gate is not None:
            a = np.degrees(np.abs((np.arctan2(y, x) - np.arctan2(gate[1], gate[0]) + np.pi) % (2 * np.pi) - np.pi))
            m = smooth(wide[0], wide[1], a)
            up = up * m + (out - base) * r2 / R**2 * (1 - m)
        return base + up
    return z


def eased(bowl, top, v0, v1):
    """入口那一側的邊坡最高只到 `top`，從 `v0` 到 `v1` 才慢慢翹到碗原來那麼高。直接在中線切開的話，兩旁會有一道坎，球掉進牆邊的縫就出不來"""
    def z(u, v):
        h = bowl(u, v)
        low = np.minimum(h, top)
        return low + (h - low) * smooth(v0, v1, np.asarray(v, float))
    return z


def egg(a, b, n=40, k=0.0):
    """有一點歪的橢圓"""
    q = np.linspace(0, 2 * np.pi, n + 1)[:-1]
    r = 1 + k * (0.6 * np.sin(2 * q + 0.7) + 0.4 * np.sin(3 * q + 2.1))
    return Polygon(np.column_stack([a * r * np.cos(q), b * r * np.sin(q)]))


# ── 邊 ──
def prof_of(high, thick, skirt, r=0.05):
    r = min(r, thick * 0.35, high * 0.4)
    return np.array([(0, 0), (0, high - r), (r * 0.3, high - r * 0.3), (r, high), (thick - r, high), (thick - r * 0.3, high - r * 0.3), (thick, high - r), (thick, 0), (thick, -skirt)])


def kerb(hole, path, out, up, ring, high=0.24, thick=0.24, skirt=0.5, colors=(WHITE, INK), every=0.9, layer='clay', mat='curb', dense=0.9):
    """路緣石：一段一段輪流漆兩個顏色"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, mat)
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / every)))
    prof = prof_of(high, thick, skirt)
    for i in range(n):
        a, b = s[-1] * i / n, s[-1] * (i + 1) / n
        q = np.r_[a, s[(s > a + 0.02) & (s < b - 0.02)], b]
        p, o, u = at(q, path), at(q, out), unit(at(q, up))
        g = p[:, None] + o[:, None] * prof[None, :, :1] + np.where(prof[None, :, 1:] >= 0, u[:, None], Z[None, None]) * prof[None, :, 1:]
        part = surface(g, layer, tint=coat(colors[i % len(colors)], layer))
        curbs.fit(part, p, o, u, high)
        hole.show.append(curbs.lm(part, len(q), dense))
        if not ring and i in (0, n - 1):
            for e in ((0,) if i == 0 else ()) + ((-1,) if i == n - 1 else ()):
                way = p[0] - p[1] if e == 0 else p[-1] - p[-2]
                hole.show.append(curbs.lid(g[e], way, layer, coat(colors[i % len(colors)], layer)))


def parapet(hole, path, out, up, ring, high=0.36, thick=0.2, skirt=0.62, color=SLAB, line=None, mat='curb'):
    """水泥護欄（高架橋、山路）：一整條，`line`：上緣漆一條線"""
    swept(hole, path, out, up, ring, high, thick, skirt, color, 'clay', mat)
    if line:
        hole.show.append(tube(path + out * thick * 0.5 + up * (high + 0.002), 0.035, 6, 'gloss', coat(line, 'gloss'), caps='gloss').on_vertices())


def mouth(hole, path, out, up, ring, high=0.95, thick=0.3, skirt=0.9, color='#b9b6ac'):
    """雪隧出口的矮牆：彎起來的路面慢慢放平，牆就慢慢長高，上緣一路接到跳台的牆"""
    g = hole.tube.rings
    edge = np.stack([g[:, 0], g[:, -1]])
    near = np.argmin(((path[:, None, None] - edge[None]) ** 2).sum(-1).min(1), 1)
    rise = path[:, 2] - g[near, g.shape[1] // 2, 2]
    side = unit(out * [1, 1, 0])
    curl = smooth(0.45, 0.9, np.abs((up * side).sum(1)))[:, None]          # 還捲著的地方跟隧道裡一樣，只有薄薄一條邊
    tall = np.clip(high - rise, 0.10, high)[:, None] / high
    swept(hole, path, out * curl * 0.67 + side * (1 - curl), up * curl * 0.10 / high + Z * tall * (1 - curl), ring, high, thick, skirt, color, 'clay', 'curb')


def guard(hole, path, out, up, ring, high=0.44, thick=0.14, skirt=0.5, color='#c6cbd0', post='#8f969c', every=1.25):
    """鋼板護欄：柱子上一條有兩道浪的鐵板，底下一條矮矮的水泥"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    keep, hole.solid = hole.solid, lane.Solid()
    swept(hole, path, out, up, ring, 0.09, thick, skirt, SLAB, 'clay')
    hole.solid = keep
    z = np.array([0.18, 0.20, 0.25, 0.28, 0.31, 0.34, 0.39, 0.42, high])
    x = np.array([0.05, 0.02, 0.02, 0.055, 0.055, 0.02, 0.02, 0.05, 0.06])
    for a, b in curbs._pieces(path):
        for side in (0, 1):
            g = path[a:b, None] + out[a:b, None] * (x + side * 0.014)[None, :, None] + up[a:b, None] * z[None, :, None]
            part = surface(g, 'gloss', tint=coat(color, 'gloss', 1.0 if side == 0 else 0.8))
            o = np.repeat(out[a:b], len(z), 0) * (1 if side else -1)
            if (part.n * o).sum() < 0:
                part.f, part.n = part.f[:, ::-1], -part.n
            hole.show.append(part.on_vertices())
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / every)))
    q = (np.arange(n) + 0.5) * s[-1] / n
    for p, o in zip(at(q, path), at(q, out)):
        c = p + o * 0.105
        hole.show.append(box((-0.035, -0.035, 0.0), (0.035, 0.035, high - 0.02), 'gloss', coat(post, 'gloss'), 0.008).put(c, float(np.arctan2(o[1], o[0]))).on_vertices())


def bund(hole, path, out, up, ring, high=0.26, wide=0.7, skirt=0.5):
    """田埂：圓圓的一條土堤，上面長草；兩頭慢慢收進地裡"""
    s, at = curbs._walk(path)
    prof = np.array([(0, 0), (0.05, 0.5), (0.16, 0.86), (0.36, 1.0), (0.64, 0.97), (0.86, 0.72), (1.0, 0.2), (1.06, -skirt / high)])
    n = 1 + 0.12 * kit.N0(np.column_stack([path[:, :2] * 0.6, 0 * s]), 1, 2)
    solid = path[:, None] + out[:, None] * (prof[:, 0] * wide)[None, :, None] + Z * (prof[:, 1][None] * high * np.where(prof[:, 1] > 0, n[:, None], 1))[..., None]
    rig.skin(hole.solid, solid[:, :7], 'curb', path - out * 0.1 + Z * -0.5)
    g = solid
    if np.linalg.norm(path[0] - path[-1]) > 0.1:
        # 兩頭封起來：球不會從端面鑽進土堤裡；看得到的那一層各補一圈縮到地面的
        for e, way in ((0, path[0] - path[1]), (-1, path[-1] - path[-2])):
            ring_ = np.vstack([solid[e, :7], solid[e, 6] - Z * (skirt + 0.2 * high), path[e] - Z * skirt])
            fan = np.array([[8, i, i + 1] for i in range(7)])
            if np.cross(ring_[3] - ring_[8], ring_[4] - ring_[8]) @ way < 0:
                fan = fan[:, ::-1]
            hole.solid.add(ring_, fan, 'curb')
        cap = lambda k, q: g[k] * 0 + path[k] + out[k] * (prof[:, 0] * wide * 0.5 + wide * 0.25)[:, None] - Z * 0.40 + q
        way0, way1 = unit(path[0] - path[1]) * 0.12, unit(path[-1] - path[-2]) * 0.12
        g = np.concatenate([[cap(0, way0)], g, [cap(-1, way1)]])
        path = np.concatenate([[path[0] + way0], path, [path[-1] + way1]])
    for a, b in curbs._pieces(path):
        part = surface(g[a:b], 'grass', tint=V(0.95, 1.05, 0.62))
        if part.n[:, 2].mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        hole.show.append(curbs.lm(part, b - a, 0.8))


# ── 共用 ──
def sign_at(h, q, yaw=0.0, z=None):
    h.sign = (V(*q[:2]), yaw)
    if z is not None:
        h.sign_z = z




def react(h, cue, solid, show, origin, light=None, kind='slide', rise=0.3, stay=2.0, back=0.6, **k):
    """跟著開關 `cue` 動的機關：等 `delay` 秒，花 `rise` 秒過去、停 `stay` 秒、花 `back` 秒回來。`kind`：slide 平移到 `to`、
    swing 轉 `amount` 弧度、toss 平移加上拋高 `from` 的 z、再翻 `amount` 個半圈"""
    if isinstance(solid, lane.Solid):
        solid = rig.pack(solid)
    k.setdefault('hold', 2 if kind == 'toss' else 0)
    h.movers.append(dict(dict(axis=(0, 0, 1)), kind=kind, cue=cue, origin=np.asarray(origin, float), rise=rise, stay=stay, back=back, solid=solid, show=show,
                         light=[np.asarray(q, float) for q in np.atleast_2d(origin if light is None else light)], **k))


def ghost():
    """只有樣子、不擋球的機關用的碰撞：一小塊藏在很深的地底下"""
    s = lane.Solid()
    rig.cube(s, (-0.05, -0.05, -60.0), (0.05, 0.05, -59.9), 'rail')
    return s


# ── 1 九宮格 ──
TOWER = V(38.6, 110.7)          # 101 站在哪裡
CELL, BOARD_Z = 1.2, 0.50          # 一格多大、最下面一排離地多高


def h1(w):
    """夜市的棒球九宮格：從跳台打進直立的九宮格，力道決定打到哪一排、方向決定哪一行；打中 5 號，球會沿著金色的滑道一路滾到洞口"""
    h = Hole(w, '九宮格', 3, TURF)
    h.tip = '飛進九宮格：力道選上下、方向選左右，打中 5 號直達洞口'
    h.pitch = 0.17          # 鏡頭一開始抬高一點，九格都看得到
    F = Frame(61.0, 123.5, 0.95, turn_to((61.0, 123.5), (18.5, 121.8)))
    h.F = F
    h.tee = F(0, 0)
    J, L, H = 5.6, 1.6, 0.8          # 跳台從哪裡開始、多長、多高
    B = h.board = J + L + 3.4
    a = h.strip(F.pts([(0, 1.1), (0, 3), (0, J)]), 3.2, 'wood', left='kerb', right='kerb', step=0.5)
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='kerb')
    r = kicker(h, F, J, L, H, 3.2, after=a, left='log', right='log')
    G = 38.0
    cup = (0.5, G + 0.5)
    hall = Polygon([(-2.7, J + L), (2.7, J + L), (2.7, B + 3), (3.7, B + 9), (3.7, G - 1), (-3.7, G - 1), (-3.7, B + 9), (-2.7, B + 3)])
    body = shapely.union_all([hall, translate(egg(5.6, 5.6, k=0.03), 0, G)])
    bowl = scoop(0.026, 1, None, 0.0, at=(0, G))
    zf = eased(bowl, 0.10, G - 5.5, G + 1.5)
    h.patch(F.shape(body), F.height(zf), cup=tuple(F(*cup)[:2]), edge='kerb', grid=0.6, fillet=0.4)
    # 跳台背面、兩旁的網子
    rig.cube(h.solid, (-2.7, J + L - 0.08, -0.4), (2.7, J + L, H - 0.14), 'rail', F.yaw, F.o)
    for e in (-1, 1):
        rig.cube(h.solid, (min(e * 2.72, e * 2.9), J + L - 0.1, -0.2), (max(e * 2.72, e * 2.9), B + 3.2, 5.0), 'deep', F.yaw, F.o)
    # 九宮格的框：細細的，直的四根、橫的四根
    half, bar = CELL * 1.5, 0.03
    top = BOARD_Z + 3 * CELL
    for i in range(4):
        u = (i - 1.5) * CELL
        rig.cube(h.solid, (u - bar, B - 0.06, -0.2 if i in (0, 3) else BOARD_Z), (u + bar, B + 0.06, top), 'rail', F.yaw, F.o)
        z = BOARD_Z + i * CELL
        rig.cube(h.solid, (-half, B - 0.06, z - bar), (half, B + 0.06, z + bar), 'rail', F.yaw, F.o)
    for e in (-1, 1):          # 框外面到網子
        rig.cube(h.solid, (min(e * half, e * 2.8), B - 0.05, BOARD_Z - 0.1), (max(e * half, e * 2.8), B + 0.05, top + 0.6), 'deep', F.yaw, F.o)
    for k in range(9):
        u, z = (k % 3 - 1) * CELL, BOARD_Z + (2.5 - k // 3) * CELL
        h.cue(f'n{k + 1}', F(u, B, z), (CELL / 2 - 0.03, 0.09, CELL / 2 - 0.03), F.yaw, least=1.0, fx='panel', size=k + 1)
        react(h, f'n{k + 1}', ghost(), m.number(k + 1, CELL - 0.12).put(F(u, B, z), F.yaw), F(u, B, z + CELL / 2 - 0.07), F(u, B - 1.2, z), kind='swing', axis=F.way(1, 0), amount=1.75, rise=0.13, stay=1e6, back=0.5)
    # 5 號後面的金色滑道：沿著左邊繞到洞口旁邊，球打到籃板、穿過籃網，直直掉進洞裡
    zg, ze = BOARD_Z + CELL + bar + 0.02, 1.32
    cu, cv = cup
    run = [(0, B + 0.1), (0, B + 2.5), (0, B + 5.0), (-0.7, B + 7.8), (-2.6, B + 11.4), (-4.1, B + 15.0), (-4.5, cv - 7.4), (-4.45, cv - 5.0), (-3.9, cv - 2.5), (-2.9, cv - 0.7), (cu - 1.6, cv), (cu - 0.34, cv)]
    d = np.r_[0, np.cumsum([np.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(run, run[1:])])]
    size = lambda t: (float(np.interp(t, (0, 0.88, 0.97), (1.08, 1.00, 0.56))), float(np.interp(t, (0, 0.6, 0.97), (0.53, 0.49, 0.30))))
    g = h.strip(F.pts([(u, v, zg + (ze - zg) * q / d[-1]) for (u, v), q in zip(run, d)]), 1.08, 'ice', section=lambda q, t: lane.pipe_section(*size(t), 9), look='gloss', tint=coat('#f0b93a', 'gloss') * 1.15, ground=False, left='gold', right='gold', step=0.4)
    al = Along(g)
    for q in (4.6, 6.8, 19.0):          # 慢慢滾的球也推得到最後
        h.zones.append(dict(kind='push', shape='box', at=al(0, q) + Z * 0.25, half=(0.6, 1.1, 0.45), yaw=turn_to((0, 0), al.way(q)), push=tuple(al.way(q) * 9.0), limit=4.2))
    rig.cube(h.solid, (cu + 0.40, cv - 0.62, 1.10), (cu + 0.46, cv + 0.62, 2.20), 'deep', F.yaw, F.o)
    q_ = np.linspace(0, 2 * np.pi, 13)
    net = np.stack([[F(cu + r * np.cos(q), cv + r * np.sin(q), z) for q in q_] for r, z in ((0.235, 0.30), (0.25, 0.62), (0.34, 0.90), (0.46, 1.24))])
    rig.skin(h.solid, net, 'deep')
    rig.skin(h.solid, net[::-1], 'deep')
    rig.prism(h.solid, np.array([F(cu + 0.53 + 0.06 * np.cos(q), cv + 0.06 * np.sin(q)) for q in np.arange(8) * np.pi / 4]), F.o[2] - 0.2, F.o[2] + 1.1, 'rail')          # 籃球架的柱子
    h.gutter, h.ramp, h.lane_, h.G = g, r, a, G
    h.guide = [h.tee, F(0, J), F(0, J + L, H + 0.1), F(0, B - 1.4, 2.0), F(0, B, BOARD_Z + 1.4 * CELL), F(0, B + 2.4, 0.5), F(0, B + 6), F(0, B + 12), F(0.2, G - 4), F(*cup)]
    h.fly = [F(3.5, -4, 3.0), F(7.5, B - 3, 4.6), F(6, B + 12, 4.0), F(3.5, G - 5, 1.8)]
    sign_at(h, F(-2.6, 1.5), 0.3)
    return h


# ── 2 麻將骨牌 ──
TILES = '東南西北中發白'
TALL, WIDE, DEEP = 3.0, 2.7, 0.56          # 站著的時候多高、多寬、多厚


def h2(w):
    """河上只有七張站著的麻將牌：球衝過來，牌就一張推一張往前倒，剛好在球的前面鋪成一座橋；另一頭是一張麻將桌"""
    h = Hole(w, '麻將骨牌', 3, TURF)
    h.tip = '放心往前打：牌會一張一張倒下來變成橋'
    F = Frame(13.5, 106.5, 3.5, turn_to((13.5, 106.5), (-31, 36)))
    h.F = F
    UP, V0 = 2.0, 14.0
    h.tee = F(0, 0, UP)
    look = dict(left='arch', right='arch', ground=False, under=('clay', 0.42), step=0.5)
    a = h.strip(F.pts([(0, 1.1, UP), (0, 2.2, UP - 0.04), (0, 4.0, UP - 0.46), (0, 6.6, 0.62), (0, 8.6, 0.13), (0, 10.4, 0), (0, V0 - DEEP - 0.10, 0)]), 3.0, 'turf', **look)
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], z=F.o[2] + UP, edge='arch', ground=False)
    # 七張牌：站在橋墩上，底邊往後滑、整張往前倒，牌面朝上
    end = V0 + len(TILES) * TALL - DEEP
    h.cue('push', F(0, (5.4 + V0 - DEEP) / 2, 0.8), (1.6, (V0 - DEEP - 5.4) / 2, 1.2), F.yaw, least=0.5, fx='domino', size=len(TILES),
          keep=dict(at=F(0, (5.4 + end + 0.6) / 2, 0.6), half=(1.7, (end + 0.6 - 5.4) / 2, 1.4), yaw=F.yaw))
    for i, word in enumerate(TILES):
        v = V0 + i * TALL
        s = lane.Solid()
        rig.cube(s, (-WIDE / 2, v - DEEP, -DEEP), (WIDE / 2, v, TALL - DEEP), 'stone', F.yaw, F.o)
        for e in (-1, 1):
            rig.cube(s, (min(e * (WIDE / 2 - 0.15), e * WIDE / 2), v - DEEP - 0.10, -DEEP), (max(e * (WIDE / 2 - 0.15), e * WIDE / 2), v - DEEP + 0.02, TALL - DEEP), 'rail', F.yaw, F.o)
        react(h, 'push', s, m.mahjong(word, WIDE, TALL, DEEP, 0.10).put(F(0, v - DEEP, -DEEP), F.yaw), F(0, v, -DEEP), F(0, v - 1.0, 1.4), kind='toss', axis=F.way(-1, 0), amount=0.5, to=tuple(F.way(0, -DEEP)), delay=0.30 * i, rise=0.5, stay=6.0, back=1.4, curve='fall', **{'from': (0, 0, 0)})
    # 麻將桌：四面牆各少一個角
    C = end + 12.4
    b = h.strip(F.pts([(0, end + 0.03), (0, end + 3), (0, C - 5.7)]), 3.6, 'turf', **look)
    cup = (-0.6, C + 1.2)
    table = rect(-5.7, C - 5.7, 5.7, C + 5.7).buffer(-0.7).buffer(0.7)
    h.patch(F.shape(table), F.height(scoop(0.006, 5.7, (0, -1), 0.0, 0.0, at=(0, C))), gates=[b.end], cup=tuple(F(*cup)[:2]), edge='table', grid=0.7, ground=False, tint='#6fae5a')
    h.walls = []
    for k, u0, u1 in ((0, -4.05, -1.75), (0, 1.75, 4.05), (1, -3.3, 3.3), (2, -3.3, 3.3), (3, -3.3, 3.3)):
        W = Frame(*F(0, C), F.yaw + k * np.pi / 2)
        lo, hi = (u0, -4.42, 0.0), (u1, -3.90, 0.56)
        rig.cube(h.solid, (lo[0], lo[1], -0.05), hi, 'wood', W.yaw, W.o)
        h.walls.append((W, lo, hi))
    h.deck_, h.table, h.end, h.C, h.UP = [a, b], table, end, C, UP
    h.guide = [h.tee, F(0, 4.0, UP - 0.4), F(0, 8.6, 0.16), F(0, 12.8), *[F(0, V0 + q * TALL - 0.3, 0.05) for q in range(1, 7)], F(0, end + 2), F(0, C - 6.4), F(0, C - 3), F(*cup)]
    h.fly = [F(4.5, -3, 5.0), F(8.5, 16, 4.6), F(7.0, end - 2, 4.4), F(5, C - 8, 3.4)]
    sign_at(h, F(-2.6, 1.5), 0.3, F.o[2] + UP)
    return h


# ── 3 打水漂 ──
LAKE = 3.0


def h3(w):
    """日月潭：球貼著湖面飛就會一跳一跳往前飄。先飄到拉魯島，再飄到對岸；夠大力、瞄得準，也可以一桿飄到對岸"""
    h = Hole(w, '打水漂', 4, TURF)
    h.tip = '大力往湖面打，球會打水漂；太小力就沉下去'
    F = Frame(-28.0, 19.0, LAKE + 0.62, turn_to((-28.0, 19.0), (16, 23)))
    W = LAKE - F.o[2]
    h.F = F
    UP = h.UP = 1.5          # 發球台高高的，順著船台溜下水
    h.tee = F(0, 0, UP)
    a = h.strip(F.pts([(0, 1.1, UP), (0, 1.9, UP - 0.07), (0, 3.4, UP - 0.52), (0, 5.0, 0.36), (0, 6.4, 0.04), (0, 7.4, -0.10)]), 4.0, 'wood', left='log', right='log', ground=False, step=0.4)
    pad(h, F, 0, 0, 4.0, 2.2, [a.start], z=F.o[2] + UP, edge='log', ground=False)
    # 拉魯島：外圈是伸進水裡的沙灘，中間是淺淺的草地
    I, R = 22.4, 5.6
    J = Frame(*F(0, I), F.yaw + np.radians(38))
    h.J = J
    dome = lambda r: np.interp(r, (0, 0.9, 2.0, 3.2, 3.7, 4.6, R), (W + 0.10, W + 0.115, W + 0.23, W + 0.47, W + 0.43, W + 0.12, W - 0.26))

    def zi(u, v):
        """淺淺的碗；靠著樹叢的那幾邊一路往上，球碰到樹叢會自己滾回中間，不會卡在樹叢前面"""
        r, q = np.hypot(u, v), np.degrees(np.arctan2(u, v))
        near = np.interp(q, (-180, -84, -74, -32, -18, 6, 22, 142, 154, 180), (0, 0, 1, 1, 0, 0, 1, 1, 0, 0))
        return dome(r) + 0.20 * near * np.interp(r, (2.9, 3.75, 4.0, 4.6), (0, 1, 1, 0))
    core, isle = Point(0, 0).buffer(3.6, 16), Point(0, 0).buffer(R, 16)
    h.patch(J.shape(core), J.height(zi), edge='bare', grid=0.55, fillet=0)
    h.patch(J.shape(isle), J.height(zi), 'stone', look='sand', holes=[J.shape(core)], edge='bare', grid=0.55, fillet=0)
    # 島的後面圍著一圈樹叢，打太大力也會被攔下來；左前方的缺口是下一段的出口
    h.hedge = [(q, 3.85) for q in np.arange(17, 142, 8.8)] + [(q, 3.85) for q in np.arange(-26, -70, -8.8)]
    for q, r in h.hedge:
        q = np.radians(q)
        c, t, n = V(np.sin(q) * r, np.cos(q) * r, 0), V(np.cos(q), -np.sin(q), 0) * 0.31, V(np.sin(q), np.cos(q), 0) * 0.26
        rig.hull(h.solid, np.array([J(*(c + t * i + n * k)[:2], z) for i in (-1, 1) for k in (-1, 1) for z in (W - 0.2, W + 1.7)]), 'deep')
    # 對岸：一樣是斜斜的沙灘接到果嶺
    S, G = 12.2, 22.4
    cup = (-0.9, G + 0.9)
    green = translate(egg(5.4, 6.2, k=0.03), 0, G)
    low = W + 0.22
    zg = eased(scoop(0.024, 1, None, low, at=(0, G), stretch=1.2), low + 0.5, G - 4.0, G + 2.0)
    beach = Polygon([(-6.4, S - 1.0), (6.4, S - 1.0), (6.0, S + 2.0), (4.6, G - 3), (-4.6, G - 3), (-6.0, S + 2.0)])

    def zf(u, v):
        up = np.interp(v, (S - 1.0, S + 0.2, S + 1.2, S + 2.4, S + 4.2), (W - 0.30, W + 0.04, W + 0.22, W + 0.30, W + 0.34))
        k = smooth(S + 3.0, G - 1.5, np.asarray(v, float))
        return up * (1 - k) + zg(u, v) * k
    sand = beach.intersection(rect(-9, S - 2, 9, S + 2.6))
    turf = shapely.union_all([green, beach.difference(rect(-9, S - 2, 9, S + 2.6))]).buffer(0.01)
    side = lambda x, y: 'bare' if J.back(x, y)[1] < S + 2.62 else 'stone'
    h.patch(J.shape(turf), J.height(zf), cup=tuple(J(*cup)[:2]), edge=side, grid=0.55, fillet=0)
    h.patch(J.shape(sand), J.height(zf), 'stone', look='sand', edge=lambda x, y: 'bare' if J.back(x, y)[1] > S + 2.5 or J.back(x, y)[1] < S + 0.9 else 'stone', grid=0.55, fillet=0)
    # 潭水
    lake = shapely.union_all([F.shape(translate(egg(11.0, 13.5, k=0.05), 0.0, 16.0)), J.shape(translate(egg(11.0, 11.5, k=0.05), 0.0, 5.6))]).buffer(3).buffer(-3)
    lake = lake.difference(J.shape(rect(-20, S + 0.35, 20, 40))).buffer(-0.6).buffer(0.6)
    lake = max(getattr(lake, 'geoms', [lake]), key=lambda q: q.area)
    h.lake = lake
    w.lakes.append((lake, LAKE))
    w.shores.append((lake, LAKE))
    h.patch(lake, LAKE, 'lake', look='none', edge='bare', fillet=0, ground=None)
    w.carve.append((lake.buffer(-0.4), LAKE - 1.3))
    h.guide = [h.tee, F(0, 3.4, UP - 0.4), F(0, 7.2), F(0, 12, W + 0.3), F(0, I - 4.2, W + 0.2), J(0, 0, W + 0.12), J(0, 3.4, W + 0.45), J(0, 8.0, W + 0.3), J(0, S + 1.6, W + 0.27), J(-0.2, G - 3.4, W + 0.34), J(*cup, low + 0.02)]
    h.fly = [F(1.5, -4.6, 2.6), F(-6.5, 13, 4.8), J(8.0, 10, 4.4), J(5, 20, 3.0)]
    sign_at(h, F(-3.0, 1.2), 0.3, F.o[2] + UP)
    return h


# ── 4 趕羊 ──
FLOCK = [(-2.5, 8.0, 1), (0.7, 8.8, -1), (3.1, 11.0, -1), (-0.8, 12.4, 1), (-3.4, 14.2, 1), (1.5, 15.6, 1), (-0.5, 18.2, -1), (3.3, 18.9, -1), (-2.9, 20.6, 1), (1.1, 22.0, 1), (-0.9, 24.6, -1), (2.0, 25.4, 1)]


def h4(w):
    """清境農場的大草坡，坡上一群羊：球慢慢滾過去，羊會自己跳開讓路；打得太快，羊來不及跳就撞成一團。草坡的盡頭是羊圈，洞在裡面"""
    h = Hole(w, '趕羊', 3, TURF)
    h.tip = '輕輕打，羊會跳開讓路；太快就會撞上羊'
    F = Frame(-15.5, -2.0, 7.7, turn_to((-15.5, -2.0), (-50, -10)))
    h.F = F
    h.tee = F(0, 0)
    G, low = 36.5, -4.86
    cup = (1.3, G + 1.6)
    hill = Polygon([(-1.7, 0.9), (1.7, 0.9), (4.3, 4.6), (4.9, 9), (5.0, 15), (4.7, 21), (3.4, 25.6), (1.7, 28.6), (1.7, 31), (-1.7, 31), (-1.7, 28.6), (-3.4, 25.6), (-4.7, 21), (-5.0, 15), (-4.9, 9), (-4.3, 4.6)]).buffer(0.8, 6).buffer(-0.8, 6)
    body = shapely.union_all([hill, translate(egg(5.6, 5.9, k=0.03), 0, G)])
    down = lambda v: np.interp(v, (-1, 1.2, 2.4, 26.4, 28.4, 30.5), (0, 0, -0.11, -4.70, -4.84, low))
    bowl = eased(scoop(0.018, 1, None, low, at=(0, G)), low + 0.35, G - 4.5, G + 1.5)
    side = lambda u, v: 0.012 * np.clip(np.abs(u) - 2.0, 0, 9) ** 2 * smooth(5, 9, np.asarray(v, float)) * (1 - smooth(26, 30, np.asarray(v, float)))          # 兩邊稍微翹起來，球會往中間靠

    def zf(u, v):
        k = smooth(30.0, 33.0, np.asarray(v, float))
        return (down(v) + side(u, v)) * (1 - k) + bowl(u, v) * k
    pad(h, F, 0, 0, 3.4, 2.0, [], edge=lambda x, y: 'bare' if F.back(x, y)[1] > 0.93 else 'fence')
    h.patch(F.shape(body.difference(rect(-3, -1, 3, 1.0))), F.height(zf), cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'bare' if F.back(x, y)[1] < 1.06 else 'fence', grid=0.6)
    h.flock = []
    for k, (u, v, e) in enumerate(FLOCK):
        z = float(zf(u, v))
        yaw = F.yaw + (0.9 + 0.5 * np.sin(k * 2.1)) * -e
        s = lane.Solid()
        c, x, y = F(u, v, z), V(np.cos(yaw), np.sin(yaw), 0), V(-np.sin(yaw), np.cos(yaw), 0)
        rig.hull(s, np.array([c + y * a + x * b + Z * q for a, b, q in ((-0.46, 0, 0.42), (0.46, 0, 0.42), (-0.36, 0.22, 0.2), (-0.36, -0.22, 0.2), (0.36, 0.22, 0.2), (0.36, -0.22, 0.2), (-0.34, 0.24, 0.62), (-0.34, -0.24, 0.62), (0.34, 0.24, 0.62), (0.34, -0.24, 0.62), (0, 0.30, 0.42), (0, -0.30, 0.42), (0.3, 0.16, 0.0), (0.3, -0.16, 0.0), (-0.3, 0.16, 0.0), (-0.3, -0.16, 0.0), (0, 0, 0.78))]), 'turf')
        h.cue(f'sheep{k}', F(u, v, z + 0.3), 2.1, shape='ball', least=0.4, fx='sheep', size=k % 4, keep=dict(at=F(u, v, z + 0.3), half=1.5, shape='ball'))
        uv = (u + e * 1.75, v + 0.5)
        react(h, f'sheep{k}', s, m.sheep(k).put(c, yaw), c, c + Z * 0.8, kind='toss', to=tuple(F(*uv, float(zf(*uv))) - c), rise=0.36, stay=2.6, back=0.8, **{'from': (0, 0, 0.55)})
        h.flock.append((c, yaw))
    h.zf = zf
    on_ = lambda u, v: F(u, v, float(zf(u, v)))
    h.guide = [h.tee, on_(0, 2.4), on_(0, 6), on_(-0.9, 10), on_(-0.6, 15), on_(0, 21), on_(0, 26), on_(0, 29.6), on_(0.3, 33), F(*cup, low)]
    h.fly = [F(3.5, -4, 3.4), F(7.5, 9, 1.5), F(6.5, 22, -1.0), F(4.5, 32, -2.2)]
    sign_at(h, F(-2.6, 0.6), 0.3)
    return h


# ── 5 擲筊 ──
def h5(w):
    """台南的大廟：每打一桿，廟埕上就擲一次筊。聖筊的話中門打開，紅地毯一路通到洞口；沒有聖筊就再擲一次，或從旁邊的龍門、虎門慢慢繞"""
    h = Hole(w, '擲筊', 3, TURF)
    h.tip = '每打一桿就擲一次筊，聖筊中門會打開；兩旁的門一直開著'
    F = Frame(-52.0, -20.5, 1.25, turn_to((-52.0, -20.5), (-49.5, -56)))
    h.F = F
    h.tee = F(0, 0)
    Y0, D, C1, G = 7.6, 19.0, 30.4, 36.0          # 廟埕從哪裡開始、門在哪裡、地毯到哪裡、果嶺中心
    B = h.half = 6.4
    cup = (0.0, G + 0.9)
    paving = dict(look='clay', tint=coat('#c9a58a', 'clay'))
    a = h.strip(F.pts([(0, 1.1), (0, 4), (0, Y0)]), 3.0, 'stone', left='brick', right='brick', step=0.6, **paving)
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='brick')
    yard = rect(-B, Y0, B, D + 0.3)
    seam = lambda x, y: abs(F.back(x, y)[1] - D - 0.3) < 0.04 or abs(F.back(x, y)[1] - C1) < 0.04 or (abs(abs(F.back(x, y)[0]) - 1.3) < 0.04 and D < F.back(x, y)[1] < C1 + 0.05)
    side = lambda x, y: 'bare' if seam(x, y) else 'temple'
    h.patch(F.shape(yard), F.o[2], 'stone', gates=[a.end], edge=side, grid=0.9, fillet=0, **paving)
    red = rect(-1.3, D + 0.3, 1.3, C1)
    h.patch(F.shape(red), F.o[2], 'wood', look='cloth', tint=coat('#b5302a', 'cloth'), edge='bare', grid=0.8, fillet=0)
    green = translate(egg(5.7, 5.7, k=0.02), 0, G)
    court = shapely.union_all([rect(-B, D + 0.3, B, C1 + 1.2), green, rect(-4.6, C1, 4.6, G)]).difference(red)
    zf = eased(scoop(0.022, 1, None, -0.06, at=(0, G)), 0.0, C1 + 0.8, G + 1.0)
    h.patch(F.shape(court), F.height(zf), cup=tuple(F(*cup)[:2]), edge=side, grid=0.6, fillet=0)
    # 山門：四段牆，中間三個門
    wall = lambda u0, u1, v0, v1, z0, z1, mat='rough': rig.cube(h.solid, (u0, v0, z0), (u1, v1, z1), mat, F.yaw, F.o)
    h.wall = [(-B - 0.3, -5.3), (-3.5, -1.15), (1.15, 3.5), (5.3, B + 0.3)]
    for u0, u1 in h.wall:
        wall(u0, u1, D - 0.35, D + 0.35, -0.3, 3.3)
    wall(-B - 0.3, B + 0.3, D - 0.35, D + 0.35, 2.35, 3.3)
    # 地毯兩旁的矮欄杆、兩側走道裡的柱子
    for e in (-1, 1):
        wall(min(e * 1.30, e * 1.48), max(e * 1.30, e * 1.48), D + 0.35, C1 - 0.2, -0.2, 0.42)
    h.posts = [(e * u, v) for e in (-1, 1) for u, v in ((4.55, 22.6), (3.2, 25.6), (5.3, 26.4), (4.1, 29.4))]
    for u, v in h.posts:
        rig.prism(h.solid, np.array([F(u + 0.24 * np.cos(q), v + 0.24 * np.sin(q)) for q in np.arange(8) * np.pi / 4 + np.pi / 8]), F.o[2] - 0.2, F.o[2] + 1.5, 'stone')
    # 擲筊：球在廟埕裡動起來就擲；兩個筊各看一種手氣，一正一反就是聖筊（1、2）
    zone = dict(at=F(0, (1.5 + D) / 2, 0.7), half=(B + 0.2, (D - 1.5) / 2 + 0.3, 1.2), yaw=F.yaw)
    h.cue('moon', zone['at'], zone['half'], F.yaw, least=0.6, fx='moon', size=1, keep=dict(at=F(0, D / 2 + 1.2, 0.7), half=(B + 0.2, D / 2 + 0.6, 1.2), yaw=F.yaw, luck=(1, 2)))
    h.blocks = [(-5.27, 9.6, 0.5), (5.27, 9.6, -0.5)]
    for k, (u, v, yaw) in enumerate(h.blocks):
        e = np.sign(u)
        wall(min(e * 4.14, e * B), max(e * 4.14, e * B), v - 1.15, v + 1.15, -0.2, 0.55)          # 拜墊的石臺
        c = F(u, v, 0.55)
        react(h, 'moon', ghost(), m.moon_block(1.9).put(c, F.yaw + yaw), c + Z * 0.32, c + Z * 1.5, kind='toss', axis=F.way(np.cos(yaw), np.sin(yaw)), amount=2.0, to=(0, 0, 0), hold=k, rise=1.05, stay=2.0, back=0.7, **{'from': (0, 0, 3.4)})
    # 門邊的柱子：貼著牆，凸出來一點
    h.pillars = [(e * u, D - 0.46) for e in (-1, 1) for u in (1.46, 3.18, 5.62)]
    for u, v in h.pillars:
        rig.prism(h.solid, np.array([F(u + 0.2 * np.cos(q), v + 0.2 * np.sin(q)) for q in np.arange(8) * np.pi / 4 + np.pi / 8]), F.o[2] - 0.2, F.o[2] + 2.4, 'stone')
    for e in (-1, 1):
        s = lane.Solid()
        rig.cube(s, (min(0.0, e * 1.13), D - 0.09, 0.02), (max(0.0, e * 1.13), D + 0.09, 2.32), 'rough', F.yaw, F.o)
        o = F(e * 1.15, D, 1.1)
        react(h, 'moon', s, m.temple_door(1.13, 2.3, e).put(F(e * 1.15, D), F.yaw), o, F(e * 0.6, D - 1.0, 1.2), kind='swing', amount=-e * 1.75, delay=1.05, rise=0.45, stay=9.0, back=0.9, luck=(1, 2))
    h.D, h.G, h.C1, h.Y0 = D, G, C1, Y0
    h.guide = [h.tee, F(0, 6), F(0, 12), F(0, D - 1.5), F(0, D + 2), F(0, 25), F(0, C1 + 0.5), F(0, G - 2.5, -0.05), F(*cup, -0.06)]
    h.fly = [F(4.5, -3, 3.4), F(7.5, 9, 4.2), F(9.0, 22, 5.0), F(5.5, 31, 3.2)]
    sign_at(h, F(-2.5, 1.2), 0.3)
    return h


# ── 6 步步生蓮 ──
POND = 0.35
LILY, GAP = 1.47, 2.5          # 荷葉的半徑、相鄰兩片離多遠（圓互相蓋住一點，中間才沒有縫）


def h6(w):
    """蓮池潭：池面是空的，球滾到哪裡，荷葉就從哪裡浮上來接住，球走了再沉下去。
    對岸的龍喉通往洞口，滾進虎口會被老虎一口吐回池子裡"""
    h = Hole(w, '步步生蓮', 3, TURF)
    h.tip = '池面空空的也放心打，荷葉會浮上來接；要進龍喉，別進虎口'
    F = Frame(-43.5, -66.5, POND + 0.30, turn_to((-43.5, -66.5), (-31.0, -99.5)))
    h.F = F
    h.tee = F(0, 0)
    E, B = 26.0, 4.7          # 對岸在哪裡、池子半邊多寬
    pad(h, F, 0, 0, 2 * B, 2.2, [], edge=lambda x, y: 'flush' if F.back(x, y)[1] > 1.02 else 'red')
    # 荷葉：平常沉在水裡
    rows = np.arange(2.1, E - 1.5, GAP * np.sqrt(3) / 2)
    h.lilies = []
    for r, v in enumerate(rows):
        for u in np.arange(-2, 3) * GAP + (GAP / 2 if r % 2 else 0.0):
            if abs(u) > B + 0.8:
                continue
            k = len(h.lilies)
            up = r < 2          # 岸邊的兩排一直浮著
            c = F(u, v, 0.0 if up else -0.62)
            a = np.arange(14) * 2 * np.pi / 14
            s = h.solid if up else lane.Solid()
            rig.prism(s, np.array([c[:2] + LILY * np.array([np.cos(q), np.sin(q)]) for q in a]), c[2] - 0.12, c[2], 'wood')
            h.lilies.append((u, v, up))
            if up:
                continue
            near = dict(at=F(u, v, 0.2), half=LILY + 3.3, shape='ball')
            h.cue(f'lily{k}', near['at'], near['half'], shape='ball', least=0.1, fx='lily', size=k % 8, keep=near)
            react(h, f'lily{k}', s, m.lily(LILY * 0.86, k).put(c, k * 2.4), c, F(u, v, 0.5), to=(0, 0, 0.62), rise=0.20, stay=0.7, back=1.1)
    # 兩旁的石欄杆、池子裡的三朵大蓮花
    wall = lambda pts, z1, mat='curb', z0=-0.9: rig.prism(h.solid, np.array([F(*q) for q in pts]), F.o[2] + z0, F.o[2] + z1, mat)
    for e in (-1, 1):
        wall([(e * B, 1.0), (e * (B + 0.3), 1.0), (e * (B + 0.3), E + 0.4), (e * B, E + 0.4)], 0.5)
    h.blooms = [(-1.7, 9.6), (3.6, 13.4), (-0.6, 17.2)]
    for u, v in h.blooms:
        wall([(u + 0.55 * np.cos(q), v + 0.55 * np.sin(q)) for q in np.arange(10) * np.pi / 5], 0.75)
    # 對岸：中間一個尖角把球分到兩邊，右邊龍、左邊虎
    X = h.mouth_u = 2.65
    wall([(0, E - 3.0), (X - 1.05, E), (X - 1.05, E + 2.6), (-X + 1.05, E + 2.6), (-X + 1.05, E)], 1.3)
    for e in (-1, 1):
        wall([(e * (B + 0.1), E - 2.4), (e * (X + 1.05), E), (e * (X + 1.05), E + 2.6), (e * (B + 0.3), E + 2.6)], 1.3)
    for e in (-1, 1):          # 嘴巴前面的石階
        h.patch(F.shape(Polygon([(e * 1.02, E - 1.05), (e * 4.22, E - 1.05), (e * (X + 1.07), E - 0.1), (e * (X - 1.07), E - 0.1)])), F.o[2], 'stone', look='clay', tint=coat('#d9cbb0', 'clay'), edge='bare', grid=0.5, fillet=0)
    a = h.strip(F.pts([(X, E - 0.12), (X, E + 1.2), (X, E + 2.7)]), 2.1, 'stone', left='bare', right='bare', step=0.5, look='clay', tint=coat('#c9b089', 'clay'))
    G = E + 8.9
    cup = (-0.3, G + 1.0)
    body = shapely.union_all([translate(egg(5.9, 5.6, k=0.03), 0.4, G), Polygon([(X - 1.05, E + 2.7), (X + 1.05, E + 2.7), (X + 2.0, G - 2), (X - 2.6, G - 2)])])
    zf = eased(scoop(0.022, 1, None, -0.10, at=(0.4, G)), 0.0, E + 3.4, G + 1.0)
    h.patch(F.shape(body), F.height(zf), gates=[a.end], cup=tuple(F(*cup)[:2]), edge='stone', grid=0.6)
    # 虎口：裡面是死路，過一下就把球吐回池子裡
    b = h.strip(F.pts([(-X, E - 0.12), (-X, E + 1.2), (-X, E + 2.3)]), 2.1, 'deep', left='bare', right='bare', step=0.5, look='clay', tint=coat('#7a3a34', 'clay'))
    wall([(-X - 1.1, E + 2.2), (-X + 1.1, E + 2.2), (-X + 1.1, E + 2.6), (-X - 1.1, E + 2.6)], 1.6, 'deep')
    h.cue('tiger', F(-X, E + 1.2, 0.5), (1.05, 0.95, 0.8), F.yaw, least=0.1, fx='tiger', size=1)
    h.zones.append(dict(kind='launch', shape='box', at=F(-X, E + 1.2, 0.5), half=(1.05, 1.1, 0.9), yaw=F.yaw, exit=tuple(F.way(0.9, -6.4, 4.2)), cue='tiger', when='only', since=0.85, until=1.0))
    for e in (-1, 1):
        for a, b in ((1.05, 1.95), (-1.95, -1.05)):
            wall([(e * X + a, E + 0.02), (e * X + b, E + 0.02), (e * X + b, E + 2.5), (e * X + a, E + 2.5)], 2.6, 'rail')
        rig.cube(h.solid, (e * X - 1.6, E + 0.02, 1.2), (e * X + 1.6, E + 2.4, 3.2), 'rail', F.yaw, F.o)
    pond = F.shape(rect(-10.5, 1.02, 10.5, E + 1.6)).buffer(-2.5).buffer(2.5)
    h.pond, h.E, h.G = pond, E, G
    w.lakes.append((pond, POND))
    h.patch(pond, POND, 'water', look='none', edge='bare', fillet=0)
    w.carve.append((pond.buffer(-0.4), POND - 1.2))
    h.guide = [h.tee, F(0.7, 6), F(1.45, 13), F(2.1, 19), F(X, E - 0.6), F(X, E + 2.4), F(1.6, E + 5.5, -0.02), F(*cup, -0.1)]
    h.fly = [F(4.5, -4, 3.4), F(8.5, 12, 4.4), F(6.5, 23, 3.4), F(5.5, G - 2, 3.0)]
    sign_at(h, F(-3.4, 1.7 - 3.0), 0.3)
    return h


# ── 7 割稻 ──
def h7(w):
    """池上的稻田：球滾過的地方，稻子就被割掉，留下一條順順的路，大家都可以走。沿著已經割好的彎路慢慢打，或是直接從稻子裡殺出一條直路"""
    h = Hole(w, '割稻', 4, TURF)
    h.tip = '球會把稻子割掉，割過的地方就好走了，後面的人也能走'
    F = Frame(13, -72.5, 0.95, turn_to((13, -72.5), (41, 8)))
    h.F = F
    h.tee = F(0, 0)
    A, E, B, G = 3.4, 30.6, 5.5, 37.0          # 田從哪裡到哪裡、半邊多寬、果嶺中心
    cup = (-0.9, G + 1.2)
    way = spline(np.array([(0, 1.0, 0), (0.1, 4.6, 0), (2.3, 9.6, 0), (2.5, 14.0, 0), (-0.6, 18.6, 0), (-2.7, 23.0, 0), (-1.8, 27.4, 0), (0, 31.4, 0)], float), step=0.4)[:, :2]
    swath = LineString(way).buffer(1.05, cap_style='flat')
    green = translate(egg(5.7, 5.9, k=0.03), 0, G)
    # 出口兩側直直地離開田邊（在田邊留一個頂點），兩條田埂才會剛好在角上接起來
    out = Polygon([(-2.0, E - 0.6), (2.0, E - 0.6), (2.012, E), (2.0, E + 1.0), (3.4, G - 3), (-3.4, G - 3), (-2.0, E + 1.0), (-2.012, E)])
    turf = shapely.union_all([swath, rect(-1.8, 1.0, 1.8, A + 0.5), out, green]).buffer(0.25, 6).buffer(-0.25, 6)
    field = rect(-B, A, B, E).buffer(-0.9).buffer(0.9, 6)
    rice = field.difference(turf)
    turf = turf.union(field.intersection(turf)).buffer(0)
    zf = eased(scoop(0.022, 1, None, -0.08, at=(0, G)), 0.0, E + 0.6, G + 1.0)
    rim = field.boundary
    near = lambda x, y, k=0.10: field.buffer(-k).contains(Point(*[float(q) for q in F.back(x, y)]))
    pad(h, F, 0, 0, 3.6, 2.0, [], edge=lambda x, y: 'bare' if F.back(x, y)[1] > 0.93 else 'bund')
    h.patch(F.shape(turf), F.height(zf), cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'bare' if F.back(x, y)[1] < 1.06 or near(x, y) or abs(rim.distance(Point(*[float(q) for q in F.back(x, y)]))) < 0.06 else 'bund', grid=0.55, fillet=0)
    parts = [q for q in getattr(rice, 'geoms', [rice]) if q.area > 0.4]
    for q in parts:
        h.patch(F.shape(q), F.o[2], 'rice', look='sand', tint=V(0.62, 0.47, 0.30), edge=lambda x, y: 'bare' if near(x, y, 0.06) else 'bund', grid=0.7, fillet=0)
    cell = 0.35
    cols, rows = int(np.ceil(2 * B / cell)), int(np.ceil((E - A) / cell))
    h.crop = dict(corner=F(-B, A), yaw=F.yaw, cols=cols, rows=rows, cell=cell, cost=0.5)
    h.field, h.rice, h.turf_, h.G = field, rice, turf, G
    h.guide = [h.tee, *[F(*way[k]) for k in np.linspace(6, len(way) - 1, 13).round().astype(int)], F(-0.2, G - 3), F(*cup, -0.08)]
    h.fly = [F(3.5, -4.4, 3.0), F(8.5, 10, 4.4), F(-8, 24, 4.8), F(5.0, G - 3, 2.8)]
    sign_at(h, F(-2.9, 0.55), 0.35)
    return h


# ── 8 注意落石 ──
def h8(w):
    """太魯閣：用力飛過峽谷，會被落石攔截網接住，再順著大理石峭壁一路叮叮咚咚彈下去；從哪裡掉下去，多少決定最後滾進哪一格"""
    h = Hole(w, '注意落石', 3, TURF)
    h.tip = '放心用力飛過去，網子會接住；偏左一點掉下去，最有機會滾進金色那格'
    F = Frame(21.0, 83.5, 11.2, turn_to((21.0, 83.5), (58.4, 60.2)))
    h.F = F
    h.tee = F(0, 0)
    HALF, TOP = 4.2, -0.95           # 峭壁半邊多寬、對面的平台比開球台低多少
    J0, J1, D, E = 6.4, 11.4, 19.6, 30.8          # 跳台盡頭、對面的平台從哪裡到哪裡、峭壁的腳
    S = 0.76                          # 峭壁多陡
    a = h.strip(F.pts([(0, 1.1), (0, 4.6)]), 3.0, 'wood', left='marble', right='marble')
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='marble')
    r = kicker(h, F, 4.6, 1.8, 0.34, 3.0, z=0.0, after=a, left='marble', right='marble')
    flat = lambda v: TOP - 0.03 * (np.asarray(v, float) - J1)
    brink = float(flat(D))

    def fall(v):
        """峭壁的側面：上緣和腳都是圓的"""
        v = np.asarray(v, float)
        a, b = D + 0.7, E - 1.5
        z = np.where(v < a, brink - 0.03 * (v - D) - (S - 0.03) * np.clip(v - D, 0, None) ** 2 / (2 * 0.7), 0.0)
        za = brink - 0.03 * 0.7 - (S - 0.03) * 0.35
        z = np.where((v >= a) & (v < b), za - S * (v - a), z)
        zb = za - S * (b - a)
        t = np.clip(v - b, 0, 1.5)
        return np.where(v >= b, zb - S * t + S * t * t / 3.0, z) - 0.05 * np.clip(v - E, 0, None)
    h.fall, h.half = fall, HALF
    low = float(fall(E + 1.1))
    h.patch(F.shape(rect(-HALF, J1, HALF, D)), F.height(lambda u, v: flat(v)), edge=lambda x, y: 'flush' if F.back(x, y)[1] < J1 + 0.05 else 'bare' if F.back(x, y)[1] > D - 0.05 else 'marble', grid=0.7, fillet=0)
    X = E + 1.1
    v = np.concatenate([np.linspace(D, D + 0.7, 5), np.arange(D + 1.2, E - 1.6, 0.8), np.linspace(E - 1.5, E, 7), [X]])
    b = h.strip(F.pts([(0, q, float(fall(q))) for q in v]), 2 * HALF, 'stone', left='bare', right='bare', step=0.3, look='clay', tint=coat('#d9d8d2', 'clay'))
    rng, face = np.random.default_rng(6), piece_of(h, b)
    for i in range(11):          # 大理石的紋路
        u0, q = rng.uniform(-HALF, HALF), np.linspace(D + 0.3, E - 1.2, 30)
        vein = LineString(np.column_stack([u0 + 0.10 * (q - D) * rng.uniform(-1.2, 1.2) + 0.45 * np.sin(q * rng.uniform(0.7, 1.3) + i) + 0.10 * np.sin(q * 3.1 + i * 2), q])).buffer(rng.uniform(0.025, 0.085))
        h.show.append(stencil(face, F.shape(vein.intersection(rect(-HALF + 0.02, D, HALF - 0.02, E - 1.2))), ('#aab4b8', '#c3b9a6', '#98a5ab')[i % 3], 'clay', 0.003))
    five = 2 * HALF / 5
    for i, c_ in enumerate(('#d8b878', '#eebb3c', '#7fb5a0', '#7fb5a0', '#d8b878')):
        h.show.append(stencil(face, F.shape(rect(-HALF + i * five + 0.10, E - 0.9, -HALF + (i + 1) * five - 0.10, E + 1.08)), c_, 'gloss', 0.004))
    star = Polygon([(-HALF + 1.5 * five + r_ * np.sin(q), E + 0.1 + r_ * np.cos(q)) for q, r_ in zip(np.arange(10) * np.pi / 5, [0.42, 0.18] * 5)])
    h.show.append(stencil(face, F.shape(star), '#fff6dc', 'gloss', 0.008))
    # 兩旁的岩壁
    solid = lambda pts, mat='curb': rig.hull(h.solid, np.array([F(*q) for q in pts]), mat, 40)
    for e in (-1, 1):
        for v0, v1 in zip(v[:-1], v[1:]):
            q = [(e * k, vv, float(fall(vv)) + z) for k in (HALF, HALF + 0.35) for vv in (v0, v1) for z in (-0.4, 2.6)]
            solid(q)
        solid([(e * (HALF + k), vv, low + z) for k in (0.0, 0.35) for vv in (X, X + 2.4) for z in (-0.4, 1.9)])
    # 落石攔截網：球撞上去就掉下來
    N = D + 1.05
    h.net = (N, float(fall(N)) + 0.36, TOP + 1.9)
    rig.cube(h.solid, (-HALF, N - 0.04, h.net[1]), (HALF, N + 0.04, h.net[2]), 'deep', F.yaw, F.o)
    # 一顆一顆的大理石樁
    n = unit(F.way(0, S, 1.0))
    h.pegs = []
    for k, vv in enumerate(np.arange(D + 2.4, E - 1.2, 1.5)):
        us = np.arange(-3, 4) * 1.24 if k % 2 == 0 else (np.arange(-3, 3) + 0.5) * 1.24
        for u in us:
            c = F(u, vv, float(fall(vv)))
            x = unit(np.cross(F.way(0, 1), n))
            y = np.cross(n, x)
            a_ = np.arange(10) * np.pi / 5
            ring = np.cos(a_)[:, None] * x * 0.17 + np.sin(a_)[:, None] * y * 0.17
            rig.hull(h.solid, np.vstack([c - n * 0.1 + ring, c + n * 0.5 + ring]), 'key', 40)
            h.pegs.append((c, n, k))
    # 山腳的五格
    w5 = 2 * HALF / 5
    for k in range(1, 5):
        u = -HALF + k * w5
        solid([(u + e * 0.09, vv, low + z) for e in (-1, 1) for vv in (E - 1.1, X) for z in (-0.2, 0.62)] + [(u, E - 1.35, low + 0.1), (u, E - 1.35, low + 0.7)])
    G = 38.4
    cup = (-2.1, G - 0.4)
    body = shapely.union_all([translate(egg(5.5, 5.4, k=0.03), 0, G), Polygon([(-HALF, X), (HALF, X), (HALF, X + 2.4), (4.6, G - 2.0), (-4.6, G - 2.0), (-HALF, X + 2.4)])])
    zf = eased(scoop(0.012, 1, None, low - 0.10, at=(-0.6, G)), low - 0.001, G - 4.0, G + 1.0)
    gold = rect(-w5 * 1.5, E, -w5 / 2, X)
    sand = [rect(-HALF - 2, X, -HALF + w5, X + 2.2), rect(HALF - w5, X, HALF + 2, X + 2.2)]
    turf = body.difference(shapely.union_all(sand))
    side = body.boundary
    edge = lambda x, y: 'bare' if F.back(x, y)[1] < X + 0.05 or side.distance(Point(*[float(q) for q in F.back(x, y)])) > 0.05 else 'cliff'
    h.patch(F.shape(turf), F.height(zf), cup=tuple(F(*cup)[:2]), edge=edge, grid=0.6, fillet=0)
    for q in sand:
        h.patch(F.shape(q.intersection(body)), F.height(zf), 'deep', look='sand', tint=V(1.05, 0.96, 0.74), edge=edge, grid=0.6, fillet=0)
    h.gorge = LineString([(-17.0, 6.5), (-9.0, 8.4), (0.0, 8.9), (6.0, 8.7), (11.5, 7.4)])
    h.patch(F.shape(h.gorge.buffer(2.2)), 3.4, 'water', look='none', edge='bare', fillet=0, ground=None)
    h.gold, h.X, h.G, h.J = gold, X, G, (J0, J1, D, E)
    h.guide = [h.tee, F(0, 4.6), F(0, 6.4, 0.42), F(0, 9.4, 1.0), F(0, 13.0, float(flat(13.0))), F(0, D, brink), F(-0.6, 24, float(fall(24))), F(-1.3, 27.5, float(fall(27.5))), F(-1.68, E, low + 0.05), F(-1.8, G - 3, low - 0.05), F(*cup, low - 0.08)]
    h.fly = [F(2.2, -4.8, 2.6), F(4.5, 9, 4.4), F(9.5, 24, 1.8), F(3.5, G + 3.5, low + 3.6)]
    sign_at(h, F(-2.6, 1.5), 0.3)
    return h


# ── 9 區間測速 ──
KMH = 13.0                        # 畫面上的時速是球速的幾倍


def h9(w):
    """雪隧口的測速照相：速度剛剛好，柵欄就升起來，一路滾到台北；太快、太慢都要吃罰單，改走濱海公路繞過去"""
    h = Hole(w, '區間測速', 3, TURF)
    h.tip = '時速 70 到 99 才能進雪隧，大約一半多一點的力道；超速或龜速就去繞濱海公路'
    F = Frame(68.0, 81.6, 2.9, turn_to((68.0, 81.6), (51.5, 108.8)))
    h.F = F
    h.tee = F(0, 0)
    W = 1.7                          # 路半邊多寬
    asphalt = dict(look='clay', tint=coat(ROAD, 'clay'))
    a = h.strip(F.pts([(0, 1.1), (0, 5), (0, 9.8)]), 2 * W, 'stone', left='guard', right='guard', step=0.5, **asphalt)
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], edge='kerb')
    # 岔路口：柵欄斜斜擋著，把球撥到右邊的濱海公路
    B = Frame(*F(3.3, 14.3), F.yaw - np.pi / 4)
    shape = Polygon([(-W, 9.8), (W, 9.8), (1.95, 10.5), (4.43, 13.17), (2.17, 15.43), (W, 15.6), (-W, 15.6)])
    low = 1.0 - F.o[2]
    t = np.linspace(0, 1, 12)
    b = h.strip(F.pts([(0, 15.6 + 11.0 * q, low * (q - np.sin(2 * np.pi * q) / (2 * np.pi)) * 0.96) for q in t]), 2 * W, 'stone', left='wall', right='wall', step=0.5, **asphalt)
    c = h.strip([B(0, 0), B(0.1, 2.0, -0.15), (64.35, 99.3, 2.35), (64.6, 101.4, 2.05), (63.9, 103.7, 1.7)], 3.2, 'rough', left='guard', right='guard', step=0.5, look='sand', tint=V(0.95, 0.88, 0.78))
    d = h.strip([(63.9, 103.7, 1.7), (62.9, 105.4, 1.42), (61.0, 107.0, 1.2), (58.0, 108.3, 1.05), (56.2, 108.75, 1.0)], 3.2, 'stone', left='guard', right='guard', step=0.5, after=c, **asphalt)
    h.patch(F.shape(shape), F.o[2], 'stone', gates=[a.end, b.start, c.start], edge='guard', grid=0.8, fillet=0, **asphalt)
    G = 31.7
    cup = (-0.3, G - 0.9)
    q = d.end
    body = shapely.union_all([F.shape(translate(egg(4.8, 4.7, k=0.02), 0, G)), F.shape(rect(-W, 26.6, W, G)), Polygon([q[0][:2], q[-1][:2], F(0, G - 2.2)[:2], F(0, G + 2.2)[:2]]).convex_hull])
    bowl = scoop(0.02, 1, None, low - 0.05, at=(0, G - 0.6))
    ends = [np.mean(b.end, 0), np.mean(q, 0)]

    def zf(x, y):
        """碗形的果嶺，兩個入口是平的"""
        z = F.o[2] + np.minimum(bowl(*F.back(x, y)), low + 0.6)
        for e in ends:
            k = smooth(1.6, 3.6, np.hypot(np.asarray(x) - e[0], np.asarray(y) - e[1]))
            z = z * k + e[2] * (1 - k)
        return z
    h.patch(body, zf, gates=[b.end, d.end], cup=tuple(F(*cup)[:2]), edge='kerb', grid=0.6)
    # 測速照相：剛好、太快、太慢各一個開關
    SENSE = 6.6
    zone = (F(0, SENSE, 0.4), (W, 0.12, 0.5), F.yaw)
    lo, hi = 70 / KMH, 99.9 / KMH
    P, Q = np.array([-W + 0.02, 11.0]), np.array([1.95, 15.5])      # 柵欄從哪裡到哪裡
    mid, way = (P + Q) / 2, Q - P
    long = float(np.hypot(*way))
    yaw = F.yaw - np.arctan2(way[0], way[1])
    h.cue('pass', *zone, fx='pass', size=1, least=lo, most=hi, keep=dict(at=F(0, 13.2, 0.4), half=(W + 0.3, 3.0, 0.8), yaw=F.yaw))
    h.cue('fast', *zone, fx='speeding', size=1, least=hi, again=1.2)
    h.cue('slow', *zone, fx='speeding', size=0, least=0.6, most=lo, again=1.2)
    s = lane.Solid()
    rig.cube(s, (-0.08, 0.0, 0.10), (0.08, long, 0.62), 'rough', yaw, F(*P))
    x = V(np.cos(yaw), np.sin(yaw), 0)
    react(h, 'pass', s, m.boom(long).put(F(*P), yaw), F(*P, 0.36), F(*mid, 2.0), kind='swing', axis=x, amount=1.32, rise=0.34, stay=2.4, back=0.9)
    h.sense, h.gate, h.W, h.G, h.roads = SENSE, (P, Q, yaw, long), W, G, (a, b, c, d)
    h.pitch = 0.22          # 視角低一點，一開始就看得到測速看板
    h.guide = [h.tee, F(0, 5), F(0, 11), F(0, 15.6), F(0, 21, low * 0.48), F(0, 26.4, low * 0.96 + 0.03), F(*cup, low - 0.03)]
    h.fly = [F(1.6, -4.6, 2.4), F(3.4, 6, 3.6), V(68, 100, 6.5), V(58.5, 112.5, 3.2)]
    sign_at(h, F(-2.7, 0.2), 0.35)
    return h


def show_only(h, part, origin, light, **k):
    """只有樣子、不會擋球的東西（火車、計程車、風車的葉子），跟機關同一個時鐘"""
    s = lane.Solid()
    rig.cube(s, (-0.05, -0.05, -60.0), (0.05, 0.05, -59.9), 'rail')
    k = dict(dict(axis=(0, 0, 1), phase=0.0, hold=0.0), **k)
    h.movers.append(dict(origin=np.asarray(origin, float), solid=rig.pack(s), show=[part], light=[np.asarray(q, float) for q in np.atleast_2d(light)], **k))


def shuttle(h, part, a, b, period, hold=0.06, phase=0.0, light=None):
    """在兩點之間來回：`part` 已經放在 `a`"""
    a, b = V(*a), V(*b)
    show_only(h, part, a, light if light is not None else [(a + b) / 2 + Z * 2.5], kind='slide', **{'from': (0, 0, 0)}, to=tuple(b - a), period=period, phase=phase, hold=hold)


def street(w, pts, wide=1.9, closed=False, mark=True):
    """貼著地面的馬路：要在地形算好之前先登記。回傳路上的點（地形算好之後 z 才對）"""
    c = spline(np.array([(x, y, 0) for x, y in pts], float), step=0.6, closed=closed)
    z = ground(c[:, 0], c[:, 1])
    k = 13
    pad_ = np.r_[z[-k:], z, z[:k]] if closed else np.r_[np.full(k, z[0]), z, np.full(k, z[-1])]
    z = np.convolve(pad_, np.ones(2 * k + 1) / (2 * k + 1), 'valid')
    c[:, 2] = np.maximum(z, 0.72)
    line = Polygon(c[:, :2]).exterior if closed else LineString(c[:, :2])
    w.beds.append((line.buffer(wide / 2 + 0.55), c))
    w.clear.append(line.buffer(wide / 2 + 0.25))
    w.streets.append(line.buffer(wide / 2))

    def make():
        p = np.vstack([c, c[:1]]) if closed else c
        d = unit(np.gradient(p, axis=0) * [1, 1, 0])
        if closed:
            d[0] = d[-1] = unit(d[0] + d[-1])
        x = np.column_stack([d[:, 1], -d[:, 0], 0 * d[:, 0]])
        z = np.max([w.height(p[:, 0] + x[:, 0] * u, p[:, 1] + x[:, 1] * u) for u in np.linspace(-0.5, 0.5, 5) * wide], 0) + 0.05
        p = np.column_stack([p[:, :2], z])
        c[:, 2] = z[:len(c)]
        for u0, u1, lift, col in ((-wide / 2 - 0.16, wide / 2 + 0.16, 0.0, '#b9b5aa'), (-wide / 2, wide / 2, 0.012, '#565a5e')):
            g = surface(np.stack([p + x * u + Z * lift for u in np.linspace(u0, u1, 3)], 1), 'clay', tint=coat(col, 'clay'))
            if g.n[:, 2].mean() < 0:
                g.f, g.n = g.f[:, ::-1], -g.n
            w.add(g.on_vertices())
        if mark:
            s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
            at = lambda q, u: np.array([np.interp(q, s, p[:, i]) + np.interp(q, s, x[:, i]) * u for i in range(3)]) + Z * 0.02
            w.add(quads([[at(a, -0.025), at(a, 0.025), at(a + 0.5, 0.025), at(a + 0.5, -0.025)] for a in np.arange(0.3, s[-1] - 0.6, 1.1)], '#f1ede2').on_vertices())
    w.later.append(make)
    return c


def quads(*a):
    return m.quads(*a)


def built(w, shape, room=0.12):
    """這塊地還空著嗎"""
    return not any(shape.buffer(room).intersects(q) for q in w.taken)


def block(w, x, y, yaw, L, D, floors, seed, plain=False, keep=1.0, sure=False, **k):
    """放一棟公寓：不能碰到球道、馬路和別棟"""
    foot = translate(rotate(rect(-L / 2, -D / 2, L / 2, D / 2), np.degrees(yaw), origin=(0, 0)), x, y)
    if not sure and (w.lanes.distance(foot) < keep or not built(w, foot) or any(foot.distance(q) < 0.12 for q in w.streets) or shore(np.array([x]), np.array([y]))[0] < 1.8 or any(foot.intersects(q) for q in w.sky)):
        return False
    w.taken.append(foot)
    q = np.array(foot.exterior.coords)
    z = float(np.min(w.height(q[:, 0], q[:, 1])))
    far = w.lanes.distance(foot)
    if far > 22:          # 遠到看不清楚招牌上的字
        k['signed'] = False
    part, top = m.flat(L, D, floors, seed, plain=plain or far > 13, **k)
    w.add(part.put((x, y, z + 0.04), yaw))
    if w.lanes.distance(foot) < 7:
        w.bodies.append(np.array([(a, b, c) for c in (z - 1, z + top + 0.2) for a, b in q[:4]] + [((q[0] + q[3]) / 2)[:2].tolist() + [z + top + 0.21], ((q[1] + q[2]) / 2)[:2].tolist() + [z + top + 0.21]]))
    return True


# ── 第 1 洞的佈景 ──


STALLS = (('food', RED, '蚵仔煎'), ('juice', TEAL, '珍珠奶茶'), ('balloon', '#e2622a', '射氣球'), ('corn', '#8a5a3c', '烤玉米'), ('food', '#2f7d4f', '臭豆腐'), ('ring', '#2f6fa8', '套圈圈'), ('juice', '#d9527a', '木瓜牛奶'), ('food', '#e2622a', '大雞排'),
          ('fish', '#2f6fa8', '撈金魚'), ('food', RED, '車輪餅'), ('toy', '#d9527a', '娃娃機'), ('corn', RED, '烤香腸'), ('juice', '#2f7d4f', '青草茶'), ('food', '#8a5a3c', '胡椒餅'), ('ring', '#7b2f5a', '彈珠檯'), ('food', TEAL, '潤餅捲'), ('juice', RED, '剉冰'), ('food', '#e2622a', '藥燉排骨'))


def town1(w, h):
    """台北：一條夜市，兩旁都是攤子，中間擺著棒球九宮格；後面是 101"""
    F, B, G = h.F, h.board, h.G
    w.taken.append(Point(TOWER[0], TOWER[1]).buffer(3.6))
    loop = street(w, [(18.4, 112.4), (24.0, 113.6), (30.6, 113.3), (32.8, 111.6), (32.9, 108.6), (31.0, 106.9), (25.0, 106.6), (19.4, 107.6), (17.4, 109.8)], 1.7, True)
    wide = lambda v: float(np.interp(v, (0, B + 3, B + 9, G - 1), (2.7, 2.7, 3.7, 3.7)))
    ground_ = lambda q: float(w.height(q[0], q[1]))
    # 攤子：兩旁各一排，正面朝著球道
    spots, k = [], 0
    for v in np.arange(16.0, 34.6, 2.06):
        for e in (1, -1):
            u = e * (max(wide(v), 4.92 if e < 0 and v > 22.2 else 0) + 1.22)
            q = F(u, v)
            foot = F.shape(translate(rect(-0.62, -1.0, 0.72, 1.0), u, v))
            w.taken.append(foot)
            spots.append((q, F.yaw - e * np.pi / 2, STALLS[k % len(STALLS)], k))
            k += 1
    al = Along(h.gutter)

    def make():
        w.add(m.tower101().put((TOWER[0], TOWER[1], CITY_Z), F.yaw))
        # 九宮格、兩旁的網子
        w.add(m.nine_frame(CELL, BOARD_Z).put(F(0, B), F.yaw))
        post = lambda u, v, top: w.add(m.rod(F(u, v, -0.4), F(u, v, top), 0.045, '#24599a', 'gloss', 8).on_vertices(), m.ball(F(u, v, top), 0.06, '#f0b93a').on_vertices())
        for e in (-1, 1):
            x = e * 2.81
            for v in (7.1, 10.5, 13.8):
                post(x, v, 5.0)
            for a, b in ((7.1, 10.5), (10.5, 13.8)):
                w.add(m.net(F(x, a, 0.02), F(x, b, 0.02), 4.94, 0.27))
            w.add(m.rod(F(x, 7.1, 5.0), F(x, 13.8, 5.0), 0.022, '#24599a', 'gloss').on_vertices())
            w.add(m.net(F(e * 1.84, B, 0.42), F(x, B, 0.42), 4.25, 0.24))
        # 金色滑道的架子、籃框
        for q in np.arange(1.3, al.long - 2.0, 2.45):
            c, d = al(0, q), al.way(q)
            x = unit(np.cross(d, Z))
            t = np.linspace(-1.9, 1.9, 13)
            r = float(np.interp(q / al.long, (0, 0.6, 0.97), (0.585, 0.545, 0.35)))
            arc = c + Z * (r - 0.04) + x * np.sin(t)[:, None] * r - Z * np.cos(t)[:, None] * r
            w.add(tube(arc, 0.030, 6, 'gloss', coat('#8a5a1e', 'gloss'), caps='gloss').on_vertices())
            u, v, _ = F.back(c[0], c[1]) if len(F.back(c[0], c[1])) == 3 else (*F.back(c[0], c[1]), 0)
            far = wide(v) + 0.42
            if u < -far + 0.2:          # 已經在球道外面：直接站在地上
                w.add(m.rod((c[0], c[1], ground_(c) - 0.3), c - Z * 0.05, 0.045, '#8a5a1e', 'gloss', 8).on_vertices())
                continue
            if v > G - 6:               # 果嶺上：從旁邊伸一支手臂出來托著
                continue
            # 還在球道上面：兩邊立柱子、上面一根橫樑，把滑道吊起來，地上不會多一根柱子擋球
            if round((q - 1.3) / 2.45) % 2:
                continue
            high = 3.05
            for e in (-1, 1):
                p = F(e * far, v)
                w.add(m.rod((p[0], p[1], ground_(p) - 0.3), F(e * far, v, high), 0.05, '#8a5a1e', 'gloss', 8).on_vertices(), m.ball(F(e * far, v, high + 0.06), 0.075, '#f0b93a').on_vertices())
                w.add(m.rod(F(e * far, v, high - 0.55), F(e * (far - 0.55), v, high), 0.022, '#8a5a1e', 'gloss').on_vertices())
                w.add(m.rod(c + x * r * np.sin(1.9) * e + Z * (r - 0.04 - r * np.cos(1.9)), F(u + r * 0.95 * e, v, high), 0.018, '#8a5a1e', 'gloss').on_vertices())
            w.add(m.rod(F(-far, v, high), F(far, v, high), 0.042, '#8a5a1e', 'gloss', 8).on_vertices())
        w.add(m.hoop().put(F(0.5, G + 0.5), F.yaw))
        # 攤子
        for q, yaw, (kind, color, word), i in spots:
            w.add(m.booth(kind, color, word, i).put((q[0], q[1], ground_(q) + 0.03), yaw))
        w.add(m.market_arch('快樂夜市', 9.1, 5.7).put(F(0, 15.2, ground_(F(0, 15.2)) - F.o[2]), F.yaw))
        # 一串一串的燈泡，從這一排攤子拉到對面
        for i, v in enumerate(np.arange(18.1, 34.0, 4.12)):
            a, b = F(wide(v) + 1.9, v, 3.7), F(-7.2 if v > 21 else -wide(v) - 1.9, v + 0.6, 3.7)
            for p in (a, b):
                w.add(m.rod((p[0], p[1], ground_(p) - 0.3), p + Z * 0.05, 0.035, '#8d979b', 'gloss', 7).on_vertices())
            w.add(m.festoon(a, b, 0.42, 0.46, ('#ffdf9a', '#ff9a6a', '#ffdf9a', '#8fd0c8')))
        # 街屋：一樓都是店面，朝著夜市
        pack(w, [F(6.9, 34.0)[:2], F(6.9, 1.0)[:2]], 1, 5, (2, 4), 0.0, keep=0.5)
        pack(w, [F(-7.9, 15.0)[:2], F(-7.9, 33.0)[:2]], 1, 6, (2, 4), 0.0, keep=0.5)
        pack(w, [F(9.7, 32.0)[:2], F(9.7, 2.0)[:2]], 1, 16, (4, 6), 0.0, True)
        pack(w, loop, side_of(loop, (25, 110)), 7, (2, 4), 1.10, closed=True, deep=(1.9, 1.6))
        pack(w, loop, -side_of(loop, (25, 110)), 8, (3, 5), 1.15, True, closed=True, deep=(2.2, 1.9))
        pack(w, [(56.6, 115.2), (66.0, 115.6)], 1, 9, (2, 4), 0.0)
        pack(w, [(66.0, 115.0), (57.6, 114.6)], 1, 10, (3, 5), 0.0, True)
        for x, y, a, b, q, s in ((36.0, 131.0, 1.1, 0.9, 6.6, 4), (43.6, 105.6, 1.25, 1.1, 8.2, 1), (35.0, 104.6, 1.35, 1.1, 9.4, 2), (62.4, 118.2, 1.1, 1.1, 6.6, 3), (45.6, 116.4, 1.0, 1.0, 5.4, 6), (28.4, 104.0, 1.1, 1.1, 7.4, 5)):
            foot = Point(x, y).buffer(1.6)
            if built(w, foot, 0) and w.lanes.distance(foot) > 0.7 and all(foot.distance(q) > 0 for q in w.streets):
                w.taken.append(foot)
                w.add(m.highrise(a, b, q, s, ('#8fb0b8', '#a9b8a4', '#c2a98f', '#93a5c0', '#a3bcb2', '#c9b08a')[s - 1]).put((x, y, float(w.height(x, y)) - 0.1), 0.2 * s))
        # 街上的車：計程車、機車、放著少女的祈禱的垃圾車
        for i, c in enumerate((YELLOW, '#e9e6dc', YELLOW, None)):
            show_only(h, (m.car(c, 'TAXI' if c == YELLOW else None) if c else m.garbage_truck()).turn(np.pi / 2).move(0.40, 0, 0.02), (0, 0, 0), [(25, 113.4, 1.8)], kind='track', track=np.array(loop)[::2], period=26.0, phase=i / 4 + 0.03 * (i % 2))
            if not c:
                w.marks.append(dict(kind='beat', at=V(0.40, 0, 1.0), hole=0, mover=len(h.movers) - 1, size=4.0, beat=('elise', 21.0, 0.7, 0.6)))
        for i, (c, r) in enumerate(((RED, TEAL), ('#e9e6dc', '#d98a3a'), ('#2f6fa8', '#c8372b'))):
            show_only(h, m.scooter(c, r).turn(np.pi / 2).move(-0.40, 0, 0.02), (0, 0, 0), [(25, 113.4, 1.8)], kind='track', track=np.array(loop)[::-2], period=20.0, phase=i / 3)
        # 地面：夜市的石板、101 的廣場
        paved = shapely.union_all([F.shape(rect(-7.9, 14.2, 6.9, 35.0)), Point(TOWER[0], TOWER[1]).buffer(6.6), rect(33.6, 112.0, 47.5, 116.0), LineString([p[:2] for p in loop] + [loop[0][:2]]).buffer(1.5)])
        pave(w, paved.difference(shapely.union_all(w.streets).buffer(0.17)).difference(w.lanes.buffer(-0.05)).intersection(LAND.buffer(-1.0)), '#d6cfc1', lift=0.05, grid=0.5)
        for i, u in enumerate(np.arange(0, 5.6, 0.42)):
            if i % 6 != 4:
                q = F(-7.2, 15.4 + u)
                if built(w, Point(q[0], q[1]).buffer(0.2), 0):
                    w.add(m.scooter(('#e9e6dc', RED, '#2b3036', TEAL, '#d9a03a', '#8fa7b5')[(i * 5) % 6]).put((q[0], q[1], ground_(q) + 0.04), F.yaw + 0.12 * np.sin(i * 3)))
        for a in np.radians([35, 80, 125, 215, 260, 305]):
            q = (TOWER[0] + 5.9 * np.cos(a), TOWER[1] + 5.9 * np.sin(a))
            if built(w, Point(*q).buffer(0.4), 0) and w.lanes.distance(Point(*q)) > 1.0 and all(Point(*q).distance(e) > 0.4 for e in w.streets):
                w.planted.append(('oak1', *q, a * 3, 0.55))
        for x in (20.4, 25.0, 29.6):
            w.add(m.lamp_(2.6, 0.7).put((x, 114.75, float(w.height(x, 114.75)))))
    w.later.append(make)


# ── 第 2 洞的佈景 ──


def town2(w, h):
    """苗栗到台中：龍騰斷橋的紅磚橋墩站在大安溪裡，麻將牌就站在橋墩上；對岸是一張大麻將桌，旁邊是彩虹眷村"""
    F, C, V0 = h.F, h.C, 14.0
    river = LineString([F(-9, 26.0)[:2], F(-3, 23.0)[:2], F(4, 24.0)[:2], F(12, 22.5)[:2], F(26, 24.5)[:2]])
    w.carve.append((river.buffer(2.9), -0.75))
    w.clear += [river.buffer(3.4), F.shape(rect(-4.2, 2, 4.2, h.end + 7)), F.shape(rect(-9.6, C - 9.6, 9.6, C + 9.6)), F.shape(Polygon([(-8, C + 9), (8, C + 9), (14.5, C + 4), (14.5, C + 15.5), (-14.5, C + 15.5), (-14.5, C + 5)]))]
    village = 1.25
    q = F(0, C + 1)
    w.pads.append((q[0], q[1], 13.0, village))
    ground_ = lambda q: float(w.height(q[0], q[1]))

    def make():
        # 引道：完整的紅磚拱橋；中間只剩下一根一根的橋墩
        z0 = F.o[2]
        low = -z0 - 1.0
        prof = [(1.0, h.UP - 0.30), (2.2, h.UP - 0.36), (4.0, h.UP - 0.86), (6.6, 0.22), (8.6, -0.27), (10.4, -0.40), (13.32, -0.40)]
        body = Polygon([(-1.05, low), (-1.05, h.UP - 0.30), *prof, (13.32, low)])
        holes = [shapely.union_all([Point(c, t - r).buffer(r, 20), rect(c - r, low - 1, c + r, t - r)]) for c, r, t in ((4.0, 1.05, h.UP - 1.40), (7.4, 1.05, -0.75), (10.8, 1.05, -0.95))]
        w.add(m.brickwork(body.difference(shapely.union_all(holes)), 1.62).put(F(0, 0), F.yaw))
        w.add(m.ruin(low, -DEEP, 1.40, 40, (0, 0.8)).put(F(0, V0 - DEEP / 2 - 0.02), F.yaw))
        for i in range(1, len(TILES)):
            w.add(m.ruin(low, -DEEP - 0.01, 1.40, 40 + i, ((0.9, 0.5), (0.5, 1.0), (1.0, 0.7), (0.6, 0.6), (0.8, 1.0), (1.0, 0.6))[i - 1]).put(F(0, V0 + i * TALL - DEEP / 2), F.yaw))
        a, b = h.end + 0.06, C - 5.9
        body = Polygon([(a, low), (a, -0.40), (b, -0.40), (b, low)])
        holes = [shapely.union_all([Point(c, -0.95 - 0.95).buffer(0.95, 20), rect(c - 0.95, low - 1, c + 0.95, -1.9)]) for c in (a + 1.7, a + 4.5)]
        w.add(m.brickwork(body.difference(shapely.union_all(holes)), 1.92).put(F(0, 0), F.yaw))
        # 橋墩上長出來的草
        rng = np.random.default_rng(3)
        for i in range(1, len(TILES)):
            for e in (-1, 1):
                if rng.random() < 0.75:
                    w.add(town.fern(0.42, i * 3 + e, '#6a9a44').put(F(e * 1.42, V0 + i * TALL - DEEP / 2 + rng.uniform(-0.3, 0.3), -DEEP - rng.uniform(0.05, 1.0)), rng.uniform(0, 6)))
        # 河裡的石頭
        for i in range(46):
            q = river.interpolate(rng.uniform(2, river.length - 6))
            x, y = q.x + rng.normal(0, 1.5), q.y + rng.normal(0, 1.5)
            s = rng.uniform(0.12, 0.55) ** 1.0
            u, v = F.back(x, y)
            if abs(u) < 1.9 and abs((v - V0 + DEEP / 2 + 1.5) % TALL - 1.5) < 1.1:
                continue
            stone = kit.rock((s * 1.25, s, s * 0.75), 70 + i % 12, 1, 9, snow=0)
            stone.tint = stone.tint * V(1.75, 1.68, 1.55)
            w.add(stone.put((x, y, max(ground_((x, y)), -0.12) + s * 0.10), rng.uniform(0, 6.3)))
        # 麻將桌：木頭的桌身、四支粗粗的桌腳
        T = Frame(*F(0, C), F.yaw)
        ring = np.array(h.table.buffer(0.36, 6).exterior.coords)[:-1]
        ring = ring - [0, C]
        ring = ring if Polygon(ring).exterior.is_ccw else ring[::-1]
        deep = ring * 0.93
        g = [m.loft([m.at_z(deep, -0.98), m.at_z(ring, -0.86), m.at_z(ring, -0.05)], '#8a5a3c', 'wood', 40), m.cap(m.at_z(deep, -0.98), '#6a4430', 'wood', True)]
        w.add(join(g).put(T(0, 0), T.yaw).on_vertices())
        for x in (-1, 1):
            for y in (-1, 1):
                q = T(x * 4.7, y * 4.7)
                high = q[2] - ground_(q) + 0.3
                w.add(lathe([(0.0, -high), (0.26, -high), (0.30, -high + 0.35), (0.22, -high * 0.72), (0.30, -high * 0.5), (0.36, -0.95), (0.0, -0.95)], 14, 'wood', coat('#8a5a3c', 'wood'), 40).put(q).on_vertices())
        # 桌上：四面牆、立在桌邊的手牌、骰子
        for W, lo, hi in h.walls:
            w.add(m.tile_wall(hi[0] - lo[0], hi[1] - lo[1], hi[2]).put(W((lo[0] + hi[0]) / 2, lo[1]), W.yaw))
        hands = ('一二三四五六東東南南中中中發發發', '一一二三三三五五七八九九九北北北', '東東東西西西二二四四六六八八白白')
        for k in (1, 2, 3):
            W = Frame(*F(0, C), F.yaw + k * np.pi / 2)
            w.add(m.tile_hand(hands[k - 1].replace('白', '萬')).put(W(0, -5.93, 0.30), W.yaw))
        for x, y, a, s in ((-5.95, -3.2, 0.3, 1), (-5.9, -3.72, 1.1, 2)):
            w.add(m.dice(0.36, s).put(T(x, y, 0.30), a))
        # 四張紅色塑膠椅
        for k, (u, v) in enumerate(((0.4, 8.3), (8.3, -0.6), (-8.3, 0.5))):
            q = T(u, v)
            w.add(m.stool(1.72, 0.66).put((q[0], q[1], ground_(q) + 0.02), F.yaw + 0.25 * k - 0.2))
            w.taken.append(Point(q[0], q[1]).buffer(1.2))
        # 彩虹眷村
        for i, (u, v, a, L, D) in enumerate(((-6.8, 12.0, 0.35, 3.2, 2.2), (-2.6, 13.6, 0.12, 3.4, 2.3), (2.0, 13.2, -0.08, 3.0, 2.2), (6.2, 11.6, -0.42, 3.2, 2.2), (11.6, 5.6, -1.35, 3.2, 2.2), (-11.7, 6.4, 1.30, 3.2, 2.2), (12.0, 1.2, -1.62, 2.8, 2.2))):
            q = T(u, v)
            foot = translate(rotate(rect(-L / 2, -D / 2, L / 2, D / 2), np.degrees(F.yaw + a), origin=(0, 0)), q[0], q[1])
            if w.lanes.distance(foot) < 1.0 or shore(np.array([q[0]]), np.array([q[1]]))[0] < 1.6:
                continue
            w.taken.append(foot)
            w.add(m.rainbow(L, D, 1.40, i + 2).put((q[0], q[1], ground_(q) + 0.02), F.yaw + a))
        q = T(-6.6, 8.6)
        w.add(m.highway(['彩虹眷村'], 1.8, '#e2622a', arrow=False, post=1.3).put((q[0], q[1], ground_(q)), F.yaw + 0.35))
        pave(w, F.shape(rect(-9.4, C - 9.0, 9.4, C + 10.6).buffer(-1.5).buffer(1.5)).difference(w.lanes.buffer(-0.05)), '#cfc4b0', lift=0.045, grid=0.6)
        # 海邊的風車
        for i, (u, v) in enumerate(((21.0, 10), (24.5, 27), (19.5, 43), (24.0, 60))):
            p = F(u, v)
            high = (7.4, 8.4, 7.0, 8.8)[i]
            yaw = F.yaw + np.pi / 2 + 0.25
            w.add(m.turbine(high).put((p[0], p[1], 0.0), yaw))
            hub = V(p[0], p[1], high) + V(np.sin(yaw), -np.cos(yaw), 0) * 0.62
            show_only(h, m.blades(3.1).turn(0.7 * i, 1).put(hub, yaw), hub, [hub + V(np.sin(yaw), -np.cos(yaw), 0) * 1.6], kind='spin', axis=(np.sin(yaw), -np.cos(yaw), 0), period=(5.2, 6.1, 4.8, 5.7)[i])
            w.marks.append(dict(kind='wheel', at=hub - Z * 2.5, size=6.0))
        for p in (F(3.6, 5.5), F(-3.8, 9.0)):
            w.planted.append(('oak0', p[0], p[1], p[0], 0.6))
        w.marks.append(dict(kind='stream', at=F(0, 24.5, -3.3), size=7.0))
    w.later.append(make)


# ── 第 3 洞的佈景 ──


def town3(w, h):
    """日月潭：船台、拉魯島上的白鹿、四手網、泳渡的人、遊艇和慈恩塔"""
    F, J = h.F, h.J
    w.paths.append((h.lake.buffer(0.2).difference(h.lake.buffer(-0.8)), 1.0))
    w.clear.append(F.shape(rect(-4.6, -1.5, 4.6, 7.5)))
    W = LAKE - F.o[2]

    def make():
        w.add(rig.pool(h.lake.buffer(0.9), LAKE, '#2f8f86', 1.6, 0.9, foam=0.55))
        for v, z in ((-0.85, h.UP - 0.10), (0.8, h.UP - 0.10), (2.4, h.UP - 0.42), (4.0, 0.72), (5.4, 0.18)):
            rig.piles(w, [F(u, v)[:2] for u in (-1.85, 1.85)], F.o[2] + z, 0.12, '#a08868')
        # 島上：一圈開花的矮樹、後面一頭白鹿
        for i, (q, r) in enumerate(h.hedge):
            a = np.radians(q)
            o = J(np.sin(a) * (r + 0.05), np.cos(a) * (r + 0.05), W + 0.28)
            w.herd.append((f'hedge{i % 3}', *o, i * 1.3, 1.0))
        a = np.radians(80)
        o = J(np.sin(a) * 4.95, np.cos(a) * 4.95, W + 0.50)
        w.add(m.deer(1.0).put(o, J.yaw + 1.9))
        for i, (q, r) in enumerate(((112, 5.0), (52, 5.05), (-48, 5.0))):
            a = np.radians(q)
            w.add(m.cairn(i).put(J(np.sin(a) * r, np.cos(a) * r, W + 0.0), i))
        for i, (u, v) in enumerate(((-2.5, 0.2), (-2.7, 0.75), (2.75, 0.4))):
            q = F(u, v)
            w.add(m.cairn(i + 4).scale(1.25).put((q[0], q[1], max(float(w.height(q[0], q[1])), LAKE - 0.1)), i))
        # 遊艇、四手網
        inside = lambda q, k: h.lake.buffer(-k).contains(Point(q[0], q[1]))
        for i, (u, v, a, c) in enumerate(((-7.6, 7.0, 0.5, '#f4f1e8'), (-8.6, 11.0, 0.2, '#c8372b'))):
            q = F(u, v)
            if inside(q, 1.2):
                w.add(launch(c).put((q[0], q[1], LAKE + 0.02), F.yaw + a))
        for u, v, a in ((9.6, 14.0, 1.5), (-9.0, 19.5, -1.2)):
            q = F(u, v)
            if inside(q, 0.4):
                w.add(m.dip_net(1.7).put((q[0], q[1], LAKE), F.yaw + a))
        # 泳渡的人：一邊游一邊慢慢往前
        for i, (u, v) in enumerate(((5.6, 7.6), (6.6, 8.9), (5.4, 10.2), (7.2, 10.9), (6.1, 12.2), (7.9, 13.0), (5.9, 14.3), (7.4, 15.6))):
            a, b = F(u, v), F(u + 0.5, v + 2.2)
            if inside(a, 0.6) and inside(b, 0.6):
                shuttle(h, m.swimmer(i).put((a[0], a[1], LAKE), F.yaw - 0.2), (a[0], a[1], LAKE), (b[0], b[1], LAKE), 26.0 + 2 * i, 0.02, 0.13 * i, [(a[0], a[1], LAKE + 0.8)])
        # 慈恩塔
        q = J(9.4, 26.5)
        w.add(m.tower7(1.15, 8, 7, '#c9542f', '#efe3cc').put((q[0], q[1], float(w.height(q[0], q[1])) + 0.05), 0.2))
        w.taken.append(Point(q[0], q[1]).buffer(2.4))
        rig.puff(w, F(0, 16, 0.1), 'Smoke', (0.10, 0.05, 0.05), (9, 9, 0.1), 0.06, 1.7, 7.0, ('#f4fbfa',), 0.9, 0.08, 0.0, 5)
    w.later.append(make)


def launch(color=WHITE):
    """潭上的遊艇：船頭朝 +x"""
    t = np.linspace(0, 1, 11)
    wide = 0.50 * np.interp(t, [0, 0.1, 0.55, 0.85, 1], [0.85, 0.95, 1, 0.6, 0.04])
    x = (t - 0.5) * 3.2
    rows = np.stack([np.stack([x + np.where(t > 0.8, (t - 0.8) * z * 1.5, 0), s * wide * k, np.full(11, z)], -1) for s, k, z in ((-1, 0.55, -0.22), (-1, 0.9, 0.05), (-1, 1.0, 0.36), (1, 1.0, 0.36), (1, 0.9, 0.05), (1, 0.55, -0.22))], 1)
    hull = m.shell(rows[:, ::-1], lambda i, j: {0: color, 1: '#2b3a4a', 2: None, 3: '#2b3a4a', 4: color}.get(j), 'gloss')
    if (hull.n * (hull.p * [0, 1, 0])).sum() < 0:
        m.flip(hull)
    g = [hull, m.up_side(surface(np.stack([rows[:, 2] - Z * 0.05, rows[:, 3] - Z * 0.05], 1), 'gloss', tint=coat('#c9a77a', 'gloss')))]
    g += [box((-1.15, -0.40, 0.30), (0.45, 0.40, 0.92), 'gloss', coat(WHITE, 'gloss'), 0.04), box((-1.28, -0.47, 0.92), (0.62, 0.47, 0.98), 'gloss', coat(color, 'gloss'), 0.025)]
    g.append(m.bricks([((-1.05 + 0.38 * i, s * 0.402 - 0.004, 0.55), (-0.77 + 0.38 * i, s * 0.402 + 0.004, 0.83)) for i in range(4) for s in (-1, 1)], '#26343c', 'gloss'))
    g.append(m.bricks([((0.447, -0.32, 0.55), (0.455, 0.32, 0.83))], '#26343c', 'gloss'))
    return join(g).on_vertices()


def rails_on(w, pts, every=1.7, high=0.82):
    """牧場的木圍籬：柱子插在地上，兩根橫木跟著地形走"""
    line = LineString([p[:2] for p in pts])
    n = max(1, int(round(line.length / every)))
    at = [line.interpolate(i / n, True).coords[0] for i in range(n + 1)]
    at = [V(x, y, float(w.height(x, y))) for x, y in at]
    back = rig.behind_tees(w).buffer(0.5)
    ok = [w.lanes.distance(Point(*p[:2])) > 0.35 and p[2] > 0.3 and not back.contains(Point(*p[:2])) for p in at]
    for i, p in enumerate(at):
        if ok[i]:
            w.add(tube(np.array([p - Z * 0.4, p + Z * high]), 0.062, 7, 'bark', V(2.0, 1.7, 1.4)).on_vertices())
        if i and ok[i] and ok[i - 1]:
            for k in (0.40, 0.72):
                w.add(tube(np.array([at[i - 1] + Z * (k + 0.02 * (i % 2)), p + Z * (k + 0.02 * ((i + 1) % 2))]), 0.040, 6, 'bark', V(2.0, 1.7, 1.4), seed=i).on_vertices())


def town4(w, h):
    """清境：一大片草坡，坡上的羊、牧羊犬、圍籬，坡底是羊圈和紅色的穀倉"""
    F, zf = h.F, h.zf
    meadow = F.shape(Polygon([(-9.5, -3.5), (9.5, -3.5), (12.0, 8), (12.0, 26), (10, 48), (-10, 48), (-12.0, 26), (-12.0, 8)]))
    w.clear.append(meadow)
    q = F(3.2, 46.0)
    w.pads.append((q[0], q[1], 3.6, 2.7))
    q = F(-9.6, 5.5)
    w.pads.append((q[0], q[1], 2.0, F.o[2] - 0.6))
    ground_ = lambda q: float(w.height(q[0], q[1]))

    def make():
        put = lambda part, u, v, a=0.0, dz=0.0, r=0.0: (lambda q: (w.add(part.put((q[0], q[1], ground_(q) + dz), F.yaw + a)), w.taken.append(Point(q[0], q[1]).buffer(r)) if r else None))(F(u, v))
        put(m.barn(), 3.2, 46.0, 0.0, 0.02, 3.6)
        for i, (u, v, a) in enumerate(((-0.6, 44.2, 0.3), (-1.9, 44.9, 1.2), (-1.1, 45.4, 0.7), (7.6, 43.0, -0.5), (-8.2, 18.0, 0.4), (7.4, 25.0, 1.0))):
            put(m.bale(0.55, i), u, v, a, -0.03, 0.8)
        # 風車
        q = F(-9.6, 5.5)
        a = F.yaw - 0.75
        w.add(m.mill().put((q[0], q[1], ground_(q)), a))
        w.taken.append(Point(q[0], q[1]).buffer(2.2))
        hub = V(q[0], q[1], ground_(q) + 4.4) + V(np.sin(a), -np.cos(a), 0) * 1.05
        way = V(np.sin(a), -np.cos(a), 0)
        show_only(h, m.sails().put(hub, a), hub, [hub + way * 1.5], kind='spin', axis=tuple(way), period=9.0)
        # 牧場的門、牧羊犬
        c = F(0, 29.8, float(zf(0, 29.8)))
        w.add(m.ranch_gate('青青草原', 4.7, 2.9).put(c - Z * 0.1, F.yaw))
        put(m.collie(), 2.95, 1.6, 0.5, 0.02)
        put(m.collie(), -3.4, 32.0, -0.5, 0.02)
        # 草坡上其他的羊
        for i, (u, v, a) in enumerate(((7.6, 5.0, 1.0), (8.9, 7.2, 2.2), (7.9, 13.6, -0.6), (-7.6, 11.8, 0.4), (-8.6, 14.6, 1.7), (8.6, 19.2, 0.2), (-7.4, 24.0, -1.2), (7.0, 31.0, 2.8), (-8.0, 34.0, 0.9))):
            q = F(u, v)
            w.herd.append((f'ewe{(i * 3 + 1) % 4}', q[0], q[1], ground_(q) - 0.02, F.yaw + a, 1.0))
            w.taken.append(Point(q[0], q[1]).buffer(0.6))
        for e in (-1, 1):
            rails_on(w, [F(e * 6.0, -3.0), F(e * 9.8, 3.0), F(e * 10.6, 14.0), F(e * 10.2, 26.0), F(e * 8.4, 36.0), F(e * 7.6, 42.0)])
        # 波斯菊
        rng = np.random.default_rng(14)
        done = 0
        for _ in range(500):
            u, v = rng.uniform((-11, -3), (11, 44))
            q = F(u, v)
            pt = Point(q[0], q[1])
            if w.lanes.distance(pt) < 0.5 or not built(w, pt.buffer(0.3), 0) or kit.N0(np.array([[u, v]]), 0.22, 2)[0] < 0.05:
                continue
            w.herd.append((f'daisy{rng.integers(8)}', q[0], q[1], ground_(q) - 0.02, rng.uniform(0, 6.3), rng.uniform(0.8, 1.2)))
            done += 1
            if done > 90:
                break
    w.later.append(make)


def bank(w, lake, z, wide=1.3):
    """水池的岸：沿著邊邊的地至少跟水面一樣高"""
    ring = lake.buffer(0.7).exterior
    w.beds.append((lake.buffer(wide).difference(lake.buffer(0.10)), np.array([(*q, z + 0.16) for q in shapely.segmentize(ring, 1.0).coords])))


def kerbed(lake, z, wide=0.42, high=0.17):
    """水池邊一圈石頭砌的岸：水面的邊緣藏在它下面"""
    ring = shapely.segmentize(lake.buffer(0.10 + wide).difference(lake.buffer(0.10)), 0.9)
    return kit.plate(ring, -(z + high), -(z - 1.1), 'clay', coat('#d9d1bf', 'clay'), scale=1.0).turn(-np.pi / 2, 0).on_vertices()


def town5(w, h):
    """台南：三川殿、兩旁的護龍、廟口的七爺八爺、一串一串的燈籠，外面是老街"""
    F, D, C1, G, B = h.F, h.D, h.C1, h.G, h.half
    for e in (-1, 1):
        w.taken += [F.shape(rect(min(e * 6.9, e * 9.2), 8.2, max(e * 6.9, e * 9.2), 18.2)), F.shape(rect(min(e * 6.9, e * 9.2), 20.2, max(e * 6.9, e * 9.2), 30.4))]
    w.clear.append(F.shape(rect(-9.4, -3.0, 9.4, 31.5)))
    ground_ = lambda q: float(w.height(q[0], q[1]))

    def make():
        w.add(m.temple_front(h.wall).put(F(0, D), F.yaw))
        for u, v in h.pillars:
            w.add((m.dragon_pillar(2.42) if abs(u) < 2 else join([m.drum((0, 0, 0), 0.24, 0.2, '#cfc6b2', 'clay', 14, 0.20), m.drum((0, 0, 0.2), 0.16, 2.24, '#a3231c', 'gloss', 14)]).on_vertices()).put(F(u, v), F.yaw + (0.3 if u > 0 else -0.3)))
        for u, v, _ in h.blocks:
            w.add(m.cushion().put(F(u, v), F.yaw))
        # 紅地毯兩旁的矮欄杆、石燈
        for e in (-1, 1):
            a, b = min(e * 1.30, e * 1.48), max(e * 1.30, e * 1.48)
            w.add(join([box((a, D + 0.35, -0.2), (b, C1 - 0.2, 0.34), 'gloss', coat('#a3231c', 'gloss'), 0.015), box((a - 0.02, D + 0.35, 0.34), (b + 0.02, C1 - 0.2, 0.42), 'gloss', coat('#f0b93a', 'gloss'), 0.012)]).put(F(0, 0), F.yaw).on_vertices())
        for i, (u, v) in enumerate(h.posts):
            w.add(m.stone_light().put(F(u, v), F.yaw + 0.2 * i))
        # 護龍
        for e in (-1, 1):
            for v0, v1, n in ((8.2, 18.2, 3), (20.2, 30.4, 3)):
                q = F(e * 8.05, (v0 + v1) / 2)
                w.add(m.wing(v1 - v0 - 0.4, doors=n).put((q[0], q[1], F.o[2] + 0.02), F.yaw - e * np.pi / 2))
        # 七爺八爺、天公爐
        for k, (u, v, a) in enumerate(((-6.5, 5.3, 0.45), (6.5, 5.3, -0.45))):
            q = F(u, v)
            w.add(m.general(k).put((q[0], q[1], ground_(q)), F.yaw + a))
        q = F(7.3, 34.6)
        w.add(m.censer(1.15).put((q[0], q[1], ground_(q)), F.yaw - np.pi / 2))
        w.taken.append(Point(q[0], q[1]).buffer(1.1))
        rig.puff(w, V(q[0], q[1], ground_(q) + 1.7), 'Smoke', (0.05, 0.02, 0.55), (0.35, 0.35, 0.05), 0.18, 0.42, 3.0, ('#f0ece4',), 1.0, 0.24, 0.0, 7)
        # 燈籠
        for v in (8.4, 13.2):
            w.add(town.string(F(-7.2, v, 5.1), F(7.2, v, 5.1), 0.45, 1.05, 0.20, int(v)))
            for e in (-1, 1):
                w.add(m.rod(F(e * 7.2, v, 1.6), F(e * 7.2, v, 5.15), 0.040, '#a3231c', 'gloss').on_vertices())
        for v in (22.4, 26.4):
            w.add(town.string(F(-7.2, v, 3.4), F(7.2, v, 3.4), 0.50, 1.05, 0.20, int(v)))
            for e in (-1, 1):
                w.add(m.rod(F(e * 7.2, v, 1.6), F(e * 7.2, v, 3.45), 0.035, '#a3231c', 'gloss').on_vertices())
        # 老街、鹽田
        pack(w, [F(-10.0, 31.0)[:2], F(-10.0, 6.0)[:2]], -1, 51, (2, 3), 0.0)
        pack(w, [F(10.0, 6.0)[:2], F(10.0, 26.0)[:2]], -1, 52, (2, 3), 0.0)
        pack(w, [F(-13.6, 30.0)[:2], F(-13.6, 4.0)[:2]], -1, 53, (3, 5), 0.0, True)
        for i, (x, y, r, q) in enumerate(((-66.0, -36.0, 2.3, 2.5), (-64.6, -43.0, 1.7, 1.8))):
            if shore(np.array([x]), np.array([y]))[0] > r * 0.6 and built(w, Point(x, y).buffer(r)):
                w.add(m.salt(r, q, i).put((x, y, float(w.height(x, y)))))
                w.taken.append(Point(x, y).buffer(r + 0.3))
        q = (-37.4, -33.0)
        foot = Point(*q).buffer(3.9)
        if built(w, foot) and w.lanes.distance(foot) > 0.8:
            z = float(np.min(w.height(q[0] + np.array([-2, 2, 2, -2]), q[1] + np.array([-2, -2, 2, 2]))))
            w.add(m.fort().put((q[0], q[1], z + 0.05), -np.pi / 2))
            w.taken.append(foot)
    w.later.append(make)


def slab_of(pts, z0, z1, color, layer='clay', lid=None):
    """照著輪廓立起來的一塊牆或花臺"""
    q = np.asarray(pts, float)
    q = q if Polygon(q).exterior.is_ccw else q[::-1]
    return m.loft([m.at_z(q, z0), m.at_z(q, z1)], color, layer, 20, lid or color).on_vertices()


def town6(w, h):
    """蓮池潭：龍虎塔、荷花、九曲橋，遠一點是高雄港"""
    F, E, X, B = h.F, h.E, h.mouth_u, 4.7
    bank(w, h.pond, POND, 2.3)
    for e in (-1, 1):
        q = F(e * 9.0, E + 4.8)
        w.taken.append(Point(q[0], q[1]).buffer(2.9))
        w.pads.append((q[0], q[1], 2.8, POND + 0.25))
    inside = lambda q, k: h.pond.buffer(-k).contains(Point(q[0], q[1]))

    def make():
        w.add(rig.pool(h.pond.buffer(0.25), POND, '#3f8f7c', 0.5, 0.8, foam=0.55), kerbed(h.pond, POND))
        # 岸邊兩排一直浮著的荷葉、三朵大蓮花
        for k, (u, v, up) in enumerate(h.lilies):
            if up:
                w.add(m.lily(LILY * 0.86, k).put(F(u, v, 0.0), k * 2.4))
        for i, (u, v) in enumerate(h.blooms):
            w.add(m.lotus(0.62, i).put(F(u, v, 0.0), i))
        # 石欄杆：一根一根的柱子，中間是石板
        for e in (-1, 1):
            n = 18
            for i in range(n):
                a, b = 1.0 + (E - 0.6) * i / n, 1.0 + (E - 0.6) * (i + 1) / n
                x0, x1 = min(e * (B + 0.02), e * (B + 0.28)), max(e * (B + 0.02), e * (B + 0.28))
                w.add(join([box((x0 + 0.06, a + 0.08, -0.5), (x1 - 0.06, b - 0.08, 0.36), 'clay', coat('#efe8d8', 'clay'), 0.02), box((x0, a, 0.38), (x1, b, 0.50), 'clay', coat('#e2d9c4', 'clay'), 0.03),
                            box((e * (B + 0.15) - 0.11, a - 0.11, -0.9), (e * (B + 0.15) + 0.11, a + 0.11, 0.62), 'clay', coat('#efe8d8', 'clay'), 0.03), m.ball((e * (B + 0.15), a, 0.70), 0.10, '#c8432f', 'gloss', 1)]).put(F(0, 0), F.yaw).on_vertices())
        # 對岸的花臺：中間的尖角、兩旁的斜牆
        for pts in ([(0, E - 3.0), (X - 1.05, E), (X - 1.05, E + 2.6), (-X + 1.05, E + 2.6), (-X + 1.05, E)], [(B + 0.1, E - 2.4), (X + 1.05, E), (X + 1.05, E + 2.6), (B + 0.3, E + 2.6)], [(-B - 0.1, E - 2.4), (-X - 1.05, E), (-X - 1.05, E + 2.6), (-B - 0.3, E + 2.6)]):
            q = Polygon(pts)
            w.add(slab_of(pts, -1.2, 1.16, '#e6dcc6').put(F(0, 0), F.yaw), slab_of(np.array(q.buffer(0.07, join_style='mitre').exterior.coords)[:-1], 1.12, 1.30, '#c8432f', 'gloss').put(F(0, 0), F.yaw))
        for i, (u, v) in enumerate(((0, E - 1.9), (0, E - 1.0), (B - 0.1, E - 0.9), (-B + 0.1, E - 0.9))):
            w.add(m.hedge(i + 2, 0.9).put(F(u, v, 1.26), i))
        # 龍喉、虎口，身體一路通到塔下
        for e, head, kind in ((1, m.dragon(), 'dragon'), (-1, m.tiger(), 'tiger')):
            w.add(head.put(F(e * X, E + 1.16, -0.02), F.yaw, 0.70))
            pts = [F(e * (X + 1.75), E + 2.5, 1.25), F(e * (X + 2.7), E + 2.7, 1.15), F(e * 7.2, E + 3.5, 1.0), F(e * 8.8, E + 4.6, 1.0)]
            w.add(m.beast(pts, (0.72, 0.98, 0.95, 0.9), kind))
            t = F(e * 9.0, E + 4.8)
            pts = [F(e * 9.4, E + 5.6, 0.8), F(e * 10.6, E + 7.8, 0.8), F(e * 12.2, E + 8.0, 1.5), F(e * 12.8, E + 6.9, 2.8), F(e * 12.0, E + 6.3, 3.9)]
            w.add(m.beast(pts, (0.85, 0.70, 0.50, 0.32, 0.10), kind))
            w.add(m.tower7(1.55, 8, 3 + e).put((t[0], t[1], POND + 0.30), F.yaw + np.pi / 8))
        # 虎口裡面是死路：深紅色的喉嚨、舌頭、懸壅垂
        w.add(join([box((-X - 1.12, E + 2.12, -0.05), (-X + 1.12, E + 2.5, 1.62), 'gloss', coat('#5a1218', 'gloss'), 0.02), m.ball((-X, E + 2.02, 1.18), 0.13, '#d8505a', 'gloss', 2), m.rod((-X, E + 2.06, 1.2), (-X, E + 2.10, 1.55), 0.06, '#d8505a', 'gloss'),
                    box((-X - 0.55, E + 0.1, -0.05), (-X + 0.55, E + 2.1, 0.012), 'gloss', coat('#c8505a', 'gloss'), 0.01)]).put(F(0, 0), F.yaw).on_vertices())
        # 九曲橋：從岸邊一折一折走到塔下
        for e in (1, -1):
            way = [(e * 9.3, 0.4), (e * 9.3, 4.2), (e * 6.7, 4.2), (e * 6.7, 8.6), (e * 9.1, 8.6), (e * 9.1, 13.0), (e * 6.7, 13.0), (e * 6.7, 17.4), (e * 9.1, 17.4), (e * 9.1, 21.8), (e * 7.6, 21.8), (e * 7.6, E + 2.4)]
            line = LineString(way)
            deck = line.buffer(0.55, cap_style='flat', join_style='mitre')
            w.add(join([m.loft([m.at_z(np.array(q.exterior.coords)[:-1][::1 if q.exterior.is_ccw else -1], z) for z in (0.16, 0.30)], '#d9cbb0', 'clay', 20, '#d9cbb0') for q in [deck]]).put(F(0, 0, POND - F.o[2] + 0.12), F.yaw).on_vertices())
            for ring in [deck.buffer(-0.05, join_style='mitre')]:
                c = np.array(ring.exterior.coords)[:-1]
                far = [i for i in range(len(c)) if not (min(np.hypot(*(c[i] - way[0])), np.hypot(*(c[i] - way[-1]))) < 0.8 and min(np.hypot(*(c[(i + 1) % len(c)] - way[0])), np.hypot(*(c[(i + 1) % len(c)] - way[-1]))) < 0.8)]
                for i in far:
                    a, b = c[i], c[(i + 1) % len(c)]
                    z = POND - F.o[2] + 0.42
                    w.add(town.railing(np.array([F(*a, z), F(*b, z)]), 0.42, '#c8432f', 0.9, i, False, 0.045))
            for p in np.linspace(0.02, 0.98, 14):
                q = line.interpolate(p, True)
                o = F(q.x, q.y)
                w.add(m.rod((o[0], o[1], POND - 1.2), (o[0], o[1], POND + 0.3), 0.10, '#cfc3ad', 'clay', 7).on_vertices())
        # 外圈的荷葉和小花
        rng = np.random.default_rng(4)
        done = []
        for i in range(700):
            u, v = rng.choice((-1, 1)) * rng.uniform(6.5, 10.0), rng.uniform(1.6, E + 0.6)
            q = F(u, v)
            if inside(q, 0.7) and all(np.hypot(*(np.array((u, v)) - e)) > 1.9 for e in done) and all(LineString([(s * 9.3, 0.4), (s * 9.3, 4.2), (s * 6.7, 4.2), (s * 6.7, 8.6), (s * 9.1, 8.6), (s * 9.1, 13.0), (s * 6.7, 13.0), (s * 6.7, 17.4), (s * 9.1, 17.4), (s * 9.1, 21.8), (s * 7.6, 21.8), (s * 7.6, E + 2.4)]).distance(Point(u, v)) > 1.0 for s in (-1, 1)):
                done.append(np.array((u, v)))
                w.add(m.pads(6, (0.26, 0.50), i, 0.9).put((q[0], q[1], POND + 0.02), rng.uniform(0, 6)))
            if len(done) > 26:
                break
        # 左營、高雄港
        pack(w, [(-35.6, -44.0), (-33.4, -58.0)], side_of([(-35.6, -44.0), (-34.5, -51), (-33.4, -58.0)], (-30, -50)), 51, (3, 5), 0.0)
        pack(w, [(-32.0, -43.0), (-29.6, -60.0)], side_of([(-32.0, -43.0), (-31, -51), (-29.6, -60.0)], (-25, -50)), 52, (3, 6), 0.4, True)
        for i, (x, y, q) in enumerate(((-25.4, -61.0, 8.4), (-22.6, -66.6, 10.4), (-20.4, -73.0, 7.4))):
            foot = Point(x, y).buffer(1.9)
            if built(w, foot) and w.lanes.distance(foot) > 1:
                w.taken.append(foot)
                w.add(m.highrise(1.25, 1.15, q, 60 + i, ('#93a5c0', '#8fb0b8', '#c2a98f')[i]).put((x, y, float(w.height(x, y)) - 0.1), 0.3 * i))
        w.add(m.ship(8.0, '#b5402c', 1).put((-72.0, -80.0, 0.0), 1.9), m.ship(6.6, '#2f6fa8', 5).put((-80.0, -64.0, 0.0), 1.4))
    w.later.append(make)


def herds(w):
    """同一個模型放很多次的小東西：`w.herd` 是（種類, x, y, z, 轉, 大小）"""
    make = {'ewe': m.sheep, 'daisy': m.daisies, 'hedge': lambda i: m.hedge(i, 1.55)}
    for k in sorted({q[0] for q in w.herd}):
        w.kinds[k] = make[k.rstrip('0123456789')](int(k[-1]))
    w.trees += [list(q) for q in w.herd]


def crops(w):
    """會被球割掉的稻子：一格一叢，遊戲才知道割了哪一叢"""
    rng = np.random.default_rng(77)
    for h in w.holes:
        c = h.crop
        if not c:
            continue
        w.kinds |= {f'crop{i}': m.clump(i) for i in range(3)}
        inside = h.rice.buffer(-0.03)
        shapely.prepare(inside)
        o = V(*h.F.back(*c['corner'][:2]))
        n = 0
        for j in range(c['rows']):
            for i in range(c['cols']):
                u, v = o[0] + (i + 0.5) * c['cell'], o[1] + (j + 0.5) * c['cell']
                if not inside.contains(Point(u, v)):
                    continue
                q = h.F(u + rng.uniform(-0.05, 0.05), v + rng.uniform(-0.05, 0.05))
                w.trees.append([f'crop{(i * 7 + j * 5) % 3}', q[0], q[1], q[2] - 0.01, rng.uniform(0, 6.28), rng.uniform(0.92, 1.12)])
                n += 1
        log_('會被割的稻子', n, '叢')


def town7(w, h):
    """池上：金黃的稻田一直鋪到大樹下，伯朗大道、奉茶、熱氣球，田邊站著白鷺鷥；最南邊是鵝鑾鼻燈塔"""
    F, G = h.F, h.G
    road = LineString([(8.4, -2.0), (8.4, 30.0), (8.1, 44.0), (8.6, 66.0)])
    w.fields.append((F.shape(shapely.union_all([rect(-14.5, -1.0, -6.3, 82.0), rect(-6.3, G + 7.0, 7.2, 82.0), rect(9.7, -1.0, 14.5, 82.0), rect(6.2, -1.0, 7.3, 82.0)])), F.yaw, 'gold'))
    w.taken.append(F.shape(road.buffer(1.0, cap_style='flat')))
    tree = F(-1.4, G + 10.4)
    w.pads.append((tree[0], tree[1], 2.6, 0.9))
    w.taken.append(Point(tree[0], tree[1]).buffer(3.0))
    ground_ = lambda q: float(w.height(q[0], q[1]))

    def make():
        put = lambda part, u, v, a=0.0, dz=0.0: (lambda q: w.add(part.put((q[0], q[1], ground_(q) + dz), F.yaw + a)))(F(u, v))
        # 伯朗大道
        pave(w, F.shape(road.buffer(0.85, cap_style='flat')), ROAD, 'clay', 0.05, 0.5)
        for e in (-1, 1):
            pave(w, F.shape(road.parallel_offset(0.78, 'left' if e < 0 else 'right').buffer(0.045, cap_style='flat')), WHITE, 'gloss', 0.062, 0.4)
        put(m.highway(['伯朗大道', '前方連續起伏'], 2.4, '#7a4f2a', arrow=False), 6.6, 4.6, -0.35)
        w.add(m.big_tree().put((tree[0], tree[1], ground_(tree))))
        put(m.tea_stand(), 2.0, G + 8.4, 0.0, 0.02)
        for i, (u, v, a) in enumerate(((-7.2, 9.5, 1.2), (-7.0, 21.0, 1.7), (6.75, 15.5, -1.4), (6.8, 26.0, -1.7))):
            put(m.scarecrow(i), u, v, a, 0.30)
        put(m.tractor(), 8.4, 20.5, -np.pi / 2, 0.06)
        for i, (u, v) in enumerate(((-7.6, 31.8), (-8.7, 33.2), (-6.9, 34.4), (-8.3, 35.4), (6.9, 32.6), (7.1, 34.6))):
            put(m.straw(i), u, v, i, 0.0)
        for i, (u, v, a) in enumerate(((-6.35, 14.2, 0.4), (-6.5, 16.0, 2.4), (6.2, 8.4, 3.0), (6.4, 21.2, 0.9), (-3.6, G + 6.9, 1.2), (4.3, G + 6.6, 2.2))):
            put(m.egret(i), u, v, a, 0.02)
        for i, (u, v, z0, up, c, s) in enumerate(((-15, 34, 8.0, 2.2, RED, 1.5), (15, 52, 9.5, 2.6, '#f3b62b', 1.7), (-11, 60, 12.0, 2.0, '#2f7d4f', 1.4), (4, 74, 9.0, 2.4, '#2f6fa8', 1.35), (18, 26, 12.5, 1.8, '#e2622a', 1.2))):
            o = F(u, v, z0)
            show_only(h, toys_models.balloon(c, s, i).put(o, i), o, [o - Z * 3.5 * s], kind='slide', **{'from': (0, 0, 0)}, to=(0.8 * np.cos(i), 0.8 * np.sin(i), up), period=19.0 + 3 * i, phase=0.23 * i)
        # 墾丁：燈塔、船帆石、風浪板
        q = V(-10.5, -139.5)
        z = max(ground_(q), 0.7)
        w.add(m.lighthouse(6.4).put((q[0], q[1], z), F.yaw), m.rampart(2.9, 0.85, (-0.5, 0.5)).put((q[0], q[1], z), F.yaw))
        w.taken.append(Point(q[0], q[1]).buffer(3.4))
        for x, y, k, a in ((-27.0, -121.0, 1.0, 0.6), (-31.5, -124.5, 0.45, 2.1)):
            w.add(m.sail_rock(5 if k == 1 else 9).scale(k).put((x, y, 0.0), a))
        for i, (x, y, c) in enumerate(((-30, -112, RED), (-35, -116, YELLOW), (-27, -131, TEAL), (4, -128, '#e2622a'))):
            if shore(np.array([x]), np.array([y]))[0] < -1.2:
                shuttle(h, m.sailboard(c, i).put((x, y, 0.02), 0.6 * i), (x, y, 0.02), (x + 2.4 * np.cos(i), y + 2.4 * np.sin(i), 0.02), 17.0 + 2 * i, 0.02, 0.2 * i, [(x, y, 1.6)])
        q = V(-14.5, -131.0)
        if shore(np.array([q[0]]), np.array([q[1]]))[0] > 0.8:
            w.add(m.highway(['鵝鑾鼻', '台灣最南點'], 2.2, '#2a5f98', arrow=False).put((q[0], q[1], max(ground_(q), 0.3)), 0.3))
    w.later.append(make)


def waterfall(w, o, x, n, z0, z1, wide=0.9):
    """從 `o` 往 `n` 的方向掉下去的瀑布：`z0` 上面、`z1` 水面，加上水花和聲音"""
    o, k_ = V(o[0], o[1], 0), wide / 0.92
    t, side = np.linspace(0, 1, 18), np.linspace(-1, 1, 33)
    wave = kit.N0(np.stack([np.tile(side * 3.0, 18), np.repeat(t * 1.4, 33), np.full(18 * 33, 5.0)], -1), 1.0, 2).reshape(18, 33)
    c = o + n * 0.95 + Z * z1
    fall = np.array([[o + x * u * (0.50 + 0.42 * k) * k_ + n * (0.75 * np.sqrt(k) + 0.16 * (1 - u * u) + 0.14 * wave[i, j] * k) + Z * (z0 - (z0 - z1) * k * (0.35 + 0.65 * k)) for j, u in enumerate(side)] for i, k in enumerate(t)])
    g = surface(fall, 'water', tint=hexa('#a9d3cf'))
    if (g.n @ n).mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.uv = np.tile(rig.stream(n), (len(g.p), 1))
    strand = np.clip(0.5 + 0.9 * kit.N0(np.stack([np.tile(side, 18) * 6.0, np.repeat(t, 33) * 1.1, np.zeros(18 * 33)], -1), 1.0, 3), 0, 1)
    g.mix = np.clip((0.18 + 0.55 * np.repeat(smooth(0.0, 0.9, t), 33)) * (0.35 + 1.1 * strand), 0, 0.95)
    g.sway[:] = 1.0
    w.add(g.on_vertices())
    # 落到水面：一圈往外散的泡沫
    p, f, d = rig.sheet(Point(c[0], c[1]).buffer(1.3 * k_), 0.0, 0.25)
    p[:, 2] = z1 + np.interp(d, [0, 0.35], [-0.04, 0.02])
    g = kit.Part(p, f, np.tile(Z, (len(p), 1)), rig.stream(p[:, :2] - c[:2] + 1e-6), 'water', hexa('#7fb8b4'), mix=0.95 * smooth(0.0, 0.85, d))
    g.sway[:] = 0.8
    w.add(g.on_vertices())
    rig.puff(w, c + Z * 0.1, 'Star', tuple(n * 0.5 + Z * 1.4), (0.7, 0.4, 0.1), 0.8, 0.09, 0.8, ('#eaf8f6',), 0.9, 0.5, 5.0, 9)
    rig.puff(w, c + Z * 0.5, 'Smoke', (0, 0, 0.35), (0.6, 0.4, 0.1), 0.25, 0.5, 1.6, ('#eef8f8',), 1.0, 0.25, 0.0, 9)
    w.marks.append(dict(kind='stream', at=c + Z * 0.8, size=4.5))


def town8(w, h):
    """太魯閣：立霧溪切出來的峽谷、長春祠的瀑布、大理石峭壁，還有丟石頭的獼猴"""
    F, HALF, fall = h.F, h.half, h.fall
    J0, J1, D, E = h.J
    X, G = h.X, h.G
    at = lambda u, v, up=0.0: F(u, v, float(fall(v)) + up)
    RIVER = 3.4
    gorge = h.gorge
    river = F.shape(gorge.buffer(2.2))
    w.carve.append((F.shape(gorge.buffer(1.75)), RIVER - 0.7))
    w.shores.append((river, RIVER))
    w.lakes.append((river, RIVER))
    w.paths.append((river.buffer(0.2).difference(river.buffer(-0.8)), 1.0))
    w.clear += [F.shape(gorge.buffer(3.2)), F.shape(rect(-HALF - 2.6, J1 - 0.6, HALF + 2.6, G - 4.0)), F.shape(rect(-3.4, -4.0, 3.4, J0))]
    w.clear.append(F.shape(rect(4.5, 9.5, 13.0, 17.0)))
    w.sky.append(F.shape(rect(-7.5, -5.0, 7.5, G + 6)))
    ground_ = lambda q: float(w.height(q[0], q[1]))

    def make():
        w.add(rig.pool(river.buffer(0.7), RIVER, '#79b6b0', 1.2, 0.7, flow=0.7, foam=0.8))
        rng = np.random.default_rng(8)
        for i in range(9):
            q = gorge.interpolate(rng.uniform(0.1, 0.9), True)
            o, s_ = F(q.x + rng.uniform(-0.4, 0.4), q.y + (-1, 1)[i % 2] * rng.uniform(0.9, 1.7)), rng.uniform(0.3, 0.75)
            w.add(m.veined(kit.rock((s_ * 1.3, s_, s_ * 0.9), 40 + i, tint=V(2.2, 2.15, 2.1), snow=0), i, False).put((o[0], o[1], RIVER + 0.05 - s_ * 0.12), rng.uniform(0, 6.3)))
        # 峽谷兩岸的岩壁
        for i, (u, v, a, c, up, yaw) in enumerate(((-6.9, 5.2, 1.6, 2.0, -0.6, 0.2), (-10.6, 5.0, 2.2, 1.8, 0.8, -0.1), (-7.4, 12.2, 1.9, 1.9, -0.4, 0.1), (-11.4, 11.8, 2.2, 2.0, 1.6, 0.3), (5.6, 5.2, 1.7, 1.9, -0.3, 0.1), (9.4, 4.0, 2.2, 1.9, 1.2, 0.2), (13.0, 8.2, 2.2, 2.6, 2.4, 0.0), (-15.4, 9.6, 2.0, 2.6, 1.0, 0.1), (0.0, 12.9, 4.1, 0.9, -1.95, 0.0))):
            o = F(u, v)
            z = RIVER - 0.4
            w.add(m.marble((a, c, F.o[2] + up - z), i + 1).put((o[0], o[1], z), F.yaw + yaw))
            w.taken.append(Point(o[0], o[1]).buffer(max(a, c) * 0.9))
        # 長春祠和瀑布
        o = F(8.3, 13.0)
        top = F.o[2] - 0.15
        w.add(m.marble((3.1, 2.4, top - RIVER - 0.3), 31).put((o[0], o[1], RIVER), F.yaw))
        w.add(m.shrine().scale(1.05).put((o[0], o[1], top), F.yaw + 0.25))
        x, n = F.way(1, 0), F.way(0, -1)
        c = F(7.7, 11.35)
        waterfall(w, c, x, n, top - 0.55, RIVER + 0.02, 1.15)
        # 球道兩旁的岩壁：靠球的那一面是平的，外面高低起伏
        for e in (-1, 1):
            vs = np.concatenate([[D - 0.55], np.arange(D, X + 2.3, 0.55), [X + 2.45]])
            line = []
            for i, v in enumerate(vs):
                z = float(fall(min(v, X)))
                tall = np.interp(v, [D - 0.55, D + 0.3, E - 1.0, X + 0.4, X + 2.45], [1.3, 2.62, 2.62, 1.95, 1.25])
                q = F(e * (HALF + 2.3), v)
                line.append((F(e * HALF, v, z), F.way(e, 0), F.o[2] + z + tall, min(ground_(q), F.o[2] + z + 0.6)))
            w.add(m.crag(line, 3 + e))
        w.marks.append(dict(kind='rocks', at=at(0, (D + E) / 2, 0.6), size=5.0))
        # 大理石樁：每一根是一個音
        scale_ = (0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26)
        for i, (c, n, k) in enumerate(h.pegs):
            x = unit(np.cross(F.way(0, 1), n))
            R = np.stack([x, np.cross(n, x), n], 1)
            g = m.peg(k)
            g.p, g.n = g.p @ R.T + c, g.n @ R.T
            w.add(g)
            w.marks.append(dict(kind='note', at=c + n * 0.35, size=scale_[max(0, 7 - k) + i % 4] - 5, reach=1.0))
        # 五格
        w5 = 2 * HALF / 5
        low = float(fall(X))
        for k in range(1, 5):
            u = -HALF + k * w5
            q = [(E - 1.35, 0.72), (E - 1.02, 0.66), (X, 0.62), (X, -0.3), (E - 1.35, -0.3)]
            g = kit.plate(Polygon(q), -0.09, 0.09, 'clay', coat('#ece8de', 'clay')).turn(np.pi / 2)          # 平面從 x-z 轉成 y-z
            w.add(join([g.put((u, 0, low)), box((u - 0.10, E - 1.30, low + 0.62), (u + 0.10, X, low + 0.68), 'gloss', coat('#e0a83a', 'gloss'), 0.015)]).put(F(0, 0), F.yaw).on_vertices())
        # 落石攔截網
        N, z0, z1 = h.net
        for u0, u1 in ((-HALF, 0.0), (0.0, HALF)):
            w.add(m.net(F(u0, N, z0), F(u1, N, z0), z1 - z0, 0.26, '#9aa3a8', 0.011, 0.06))
        for z in (z0, z1):
            w.add(m.rod(F(-HALF - 0.3, N, z), F(HALF + 0.3, N, z), 0.022, '#7f878c', 'gloss').on_vertices())
        for e in (-1, 1):
            w.add(m.rod(F(e * (HALF + 0.12), N, float(fall(N)) - 0.4), F(e * (HALF + 0.12), N, z1 + 0.25), 0.075, '#c8432f', 'gloss', 12).on_vertices(), m.rod(F(e * (HALF + 0.12), N, z1 + 0.2), F(e * (HALF + 1.5), N - 2.2, -0.95), 0.016, '#7f878c', 'gloss').on_vertices())
        # 路牌、安全帽
        q = F(-4.9, 13.0)
        w.add(m.warn_sign().put((q[0], q[1], max(ground_(q), F.o[2] - 1.0)), F.yaw - 0.05))
        q = F(3.0, 4.6)
        w.add(m.helmets().put((q[0], q[1], ground_(q)), F.yaw - 0.35))
        q = F(-5.6, 16.6)
        w.add(m.highway(['太魯閣'], 1.9, '#7a4f2a', arrow=False, post=1.5).put((q[0], q[1], ground_(q)), F.yaw + 0.05))
        # 獼猴：石頭就是牠們丟的
        for u, v, up, a, k in ((HALF + 0.75, D + 2.6, 2.72, 1.1, 1), (-HALF - 0.8, D + 5.0, 2.70, -0.9, 0), (HALF + 0.8, E - 2.0, 2.62, 1.3, 0), (-HALF - 0.7, D + 0.9, 2.62, -0.5, 1)):
            w.add(m.monkey(k).put(at(u, v, up - 0.05), F.yaw + a))
        # 清水斷崖
        for i, (u, v, a, c, q_, yaw) in enumerate(((-12.0, 30.0, 2.6, 2.2, 6.0, 0.2), (-15.5, 26.0, 2.6, 2.4, 8.0, 0.4), (11.5, 27.0, 2.4, 2.2, 6.5, 0.1), (13.0, 32.0, 2.4, 2.0, 5.0, 0.3))):
            o = F(u, v)
            if w.lanes.distance(Point(o[0], o[1])) > max(a, c) + 0.6 and built(w, Point(o[0], o[1]).buffer(max(a, c) * 0.8)):
                w.add(m.marble((a, c, q_), 20 + i).put((o[0], o[1], max(ground_(o), 0) - 0.4), F.yaw + yaw))
                w.taken.append(Point(o[0], o[1]).buffer(max(a, c)))
    w.later.append(make)


def town9(w, h):
    """區間測速：門架上的 LED 看板、警車、雪隧；右邊是看得到龜山島的濱海公路，終點在台北街頭"""
    F, W, G = h.F, h.W, h.G
    a, b, c, d = h.roads
    P, Q, turn, long = h.gate
    tube_ = Along(b)
    w.clear.append(F.shape(rect(-5.0, -4.0, 5.0, 16.0)))
    w.sky.append(F.shape(rect(-3.0, -5.0, 3.0, 15.0)))
    w.sights.append(F.shape(Polygon([(-0.5, -2.0), (0.5, -2.0), (6.4, 11.6), (2.6, 11.6)]).buffer(1.3)))          # 開球的時候看得到右邊那塊路牌
    ground_ = lambda q: float(w.height(q[0], q[1]))

    def make():
        lines(h, a, ends=(0.2, 0.0), mid=WHITE)
        lines(h, d, ends=(0.4, 0.2))
        w.add(m.gantry().put(F(0, h.sense), F.yaw))
        w.marks.append(dict(kind='led', at=F(0, h.sense - 0.262, 2.78), face=F.way(0, -1), size=2.5, hole=8))
        for u, v, k in ((2.75, 2.7, -0.18),):
            q = F(u, v)
            w.add(m.limits().put((q[0], q[1], F.o[2] - 0.05), F.yaw + k))
        # 感應線：路面上兩條白色的粗線
        face = piece_of(h, a)
        h.show.append(stencil(face, F.shape(shapely.union_all([rect(-W + 0.1, h.sense - 0.16, W - 0.1, h.sense - 0.06), rect(-W + 0.1, h.sense + 0.06, W - 0.1, h.sense + 0.16)])), YELLOW, 'gloss', 0.007))
        # 柵欄的機箱、警車和警察
        w.add(m.boom_box().put(F(*P), turn))
        q = F(-3.3, 9.0)
        w.add(m.police().put((q[0], q[1], ground_(q) + 0.02), F.yaw - np.pi / 2 + 0.35), m.officer().put((*F(-2.55, 7.7)[:2], ground_(F(-2.55, 7.7))), F.yaw + 0.55))
        w.taken.append(Point(q[0], q[1]).buffer(1.2))
        # 雪隧
        n = int(tube_.long / 2.2)
        for s_ in np.linspace(1.4, tube_.long - 1.4, n):
            o, t = tube_(0, s_), tube_.way(s_)
            w.add(m.rib(2.05, 2.95).put((o[0], o[1], o[2] - 0.02), turn_to((0, 0), t)))
        for s_, back in ((0.55, 0), (tube_.long - 0.55, 1)):
            o, t = tube_(0, s_), tube_.way(s_)
            w.add(m.portal('雪山隧道', 2.15, 3.0, 4.0, 4.3).put((o[0], o[1], o[2] - 0.02), turn_to((0, 0), t) + (np.pi if back else 0)))
            w.taken.append(Point(o[0], o[1]).buffer(4.4))
        w.marks.append(dict(kind='motor', at=tube_(0, tube_.long * 0.5) + Z * 1.6, size=4.0))
        # 路牌
        q = F(3.0, 11.0)
        w.add(m.highway(['濱海公路', '超速、龜速走這邊'], 2.7, arrow=False, post=1.7, deep=1.8).put((q[0] + 1.95 * F.way(1, 0)[0], q[1] + 1.95 * F.way(1, 0)[1], F.o[2] - 0.1), F.yaw - 0.25))
        q = F(-2.75, 13.6)
        w.add(m.highway(['台北'], 1.7, shield='5', arrow=False, post=2.0).put((q[0], q[1], ground_(q)), F.yaw + 0.1))
        q = F(-5.4, G - 1.2)
        if w.lanes.distance(Point(q[0], q[1])) > 0.35:
            w.add(m.highway(['歡迎光臨台北'], 2.6, arrow=False, post=1.9).put((q[0], q[1], ground_(q)), F.yaw + 0.3))
        # 濱海公路旁的消波塊、釣魚的人看的燈
        rng = np.random.default_rng(19)
        for i in range(26):
            q = V(66.6 + 0.5 * np.sin(i), 98.5 + i * 0.42, 0) + V(*rng.uniform(-0.8, 0.8, 2), 0)
            if w.lanes.distance(Point(q[0], q[1])) > 0.9 and shore(np.array([q[0]]), np.array([q[1]]))[0] < 1.6:
                w.add(m.tetrapod(0.42, i).put((q[0], q[1], max(ground_(q), -0.4) + 0.1), rng.uniform(0, 6)))
        # 進洞撒彩帶
        w.marks.append(dict(kind='party', at=h.cup + Z * 0.4, hole=8, size=1.6))
        for i, t in enumerate(np.linspace(0, 2 * np.pi, 9)[:-1]):
            q = F(6.0 * np.cos(t), G + 6.0 * np.sin(t))
            if built(w, Point(q[0], q[1]).buffer(0.3)) and w.lanes.distance(Point(q[0], q[1])) > 0.7:
                w.add(m.lamp_(2.3, 0.6).put((q[0], q[1], ground_(q)), turn_to(q, F(0, G)) + np.pi))
    w.later.append(make)


# ── 整座島 ──


def paint(w):
    """地形的顏色：玉山頂上有雪，花蓮的岩石是大理石，森林底下深一點"""
    def f(part, p, kind):
        if kind == 0:
            n = part.n[:, 2]
            snow = smooth(14.6, 16.6, p[:, 2] + 1.4 * kit.N0(p[:, :2], 0.35, 3)) * smooth(0.45, 0.72, n)
            part.mix = part.mix * (1 - snow)
            part.tint = part.tint * (1 - snow[:, None]) + V(3.0, 3.0, 3.0) * snow[:, None]
            east = smooth(33, 42, p[:, 0]) * smooth(14, 24, p[:, 1]) * (1 - smooth(84, 92, p[:, 1])) * (1 - part.mix)
            band = smooth(-0.7, 0.1, np.sin(p[:, 2] * 2.6 + 6.0 * kit.N0(p * 0.16, 1, 3) + p[:, 0] * 0.7))
            part.tint = part.tint * (1 - east[:, None]) + (V(0.8, 0.88, 0.92) + V(1.9, 1.85, 1.75) * band[:, None]) * east[:, None]
            wood = smooth(2.4, 4.5, p[:, 2]) * part.mix
            part.tint = part.tint * (1 - 0.32 * wood[:, None])
    return f


def farms(w):
    """田：一塊一塊的稻子、菜園、剛插秧的水田"""
    rng = np.random.default_rng(12)
    no = shapely.union_all([w.lanes.buffer(1.0), *[q.buffer(0.35) for q in w.taken], *w.streets, *w.clear, *[q.buffer(1.2) for q, _ in w.lakes]])
    shapely.prepare(no)
    land = LAND.buffer(-2.2)
    done = 0
    for area, yaw, kind in w.fields:
        c = area.centroid
        F = Frame(c.x, c.y, 0, yaw)
        q = np.array([F.back(*e) for e in shapely.get_coordinates(area)])
        (u0, v0), (u1, v1) = q[:, :2].min(0), q[:, :2].max(0)
        U, Vv = (3.9, 5.6) if kind == 'gold' else (4.6, 3.3)
        for i in range(int(np.ceil((u1 - u0) / U))):
            off = rng.uniform(-0.5, 0.5) * (kind != 'gold')
            for j in range(-1, int(np.ceil((v1 - v0) / Vv)) + 1):
                a, b = u0 + i * U, v0 + (j + off) * Vv
                s = F.shape(rect(a + 0.17, b + 0.17, a + U - 0.17, b + Vv - 0.17)).intersection(area).intersection(land)
                if s.is_empty or s.area < 3.0:
                    continue
                s = s.difference(no)
                for s in getattr(s, 'geoms', [s]):
                    # 太細的邊角不要
                    s = s.buffer(-0.35, join_style='mitre').buffer(0.35, join_style='mitre')
                    s = max(getattr(s, 'geoms', [s]), key=lambda e: e.area)
                    if s.geom_type != 'Polygon' or s.area < 2.6:
                        continue
                    s = Polygon(s.exterior)
                    e = shapely.get_coordinates(shapely.segmentize(s.exterior, 1.0))
                    hz = w.height(e[:, 0], e[:, 1])
                    if np.ptp(hz) > 1.5 or hz.max() > 4.4 or hz.min() < 0.22:
                        continue
                    k = rng.random()
                    gap = w.lanes.distance(s)
                    cell = 0.34 if gap < 6 else 0.50
                    near = gap < (5.5 if kind == 'gold' else 3.5)
                    if kind == 'gold':
                        w.add(m.rice(s, w.height, 0.38, cell, 1.0 if k < 0.8 else 0.6, done, yaw + np.pi / 2, near))
                    elif k < 0.13:
                        if np.ptp(hz) < 0.4:
                            w.add(paddy(s, float(np.max(hz)) + 0.05, done))
                    elif k < 0.32:
                        w.add(m.greens(s, w.height, yaw, done))
                    else:
                        w.add(m.rice(s, w.height, 0.22 + 0.14 * rng.random(), cell, (0.02, 0.10, 0.35, 0.75, 1.0)[rng.integers(5)], done, yaw + np.pi / 2 * rng.integers(2), near))
                    w.taken.append(s)
                    done += 1
    log_('田', done, '塊')


def paddy(shape, z, seed):
    """剛插秧的水田：像鏡子一樣，一排一排短短的秧苗"""
    p, f, d = rig.sheet(shape, z, 1.2)
    g = [kit.Part(p, f, np.tile(Z, (len(p), 1)), np.full((len(p), 2), 0.5), 'water', hexa('#6f9a96'), mix=0.35 * (1 - smooth(0, 0.3, d)))]
    x0, y0, x1, y1 = shape.bounds
    X, Y = np.meshgrid(np.arange(x0, x1, 0.42), np.arange(y0, y1, 0.42))
    q = np.column_stack([X.ravel(), Y.ravel()])
    q = q[shapely.contains_xy(shape.buffer(-0.22), q[:, 0], q[:, 1])]
    if len(q):
        a = np.repeat(np.array([0.3, 1.9, 4.2])[None], len(q), 0) + np.arange(len(q))[:, None]
        w_ = np.stack([np.cos(a), np.sin(a), 0 * a], -1) * 0.07
        b = np.column_stack([q, np.full(len(q), z)])[:, None]
        tri = np.stack([b + w_ * [0.25, 0.25, 1], b - w_ * [0.25, 0.25, 1], b + w_ + Z * 0.20], 2).reshape(-1, 3, 3)
        t = tri.reshape(-1, 3)
        g.append(kit.Part(t, np.arange(len(t)).reshape(-1, 3), np.tile(Z, (len(t), 1)), t[:, :2], 'leaf', hexa('#8fc048') * 1.8))
    return join(g).on_vertices()


def forest(w):
    """樹：山上一叢一叢連成一片，球道旁邊一棵一棵的"""
    rng = np.random.default_rng(7)
    w.kinds = {f'oak{i}': town.tree(3.0 + 0.4 * i, 31 + i, ('#7fae4a', '#93b552', '#6f9f44')[i], far=True, bark='#a89484') for i in range(3)}
    w.kinds |= {f'fir{i}': m.fir(5.4 + 0.9 * i, 1.0 + 0.12 * i, 5 + i, ('#7fb074', '#6fa26c', '#8fba76')[i]) for i in range(3)}
    w.kinds |= {'giant': m.cypress(9.5, 0.62, 2, '#5b8a56', far=True), 'cherry': town.tree(2.6, 44, '#f3b3c4', far=True, bark='#8a6a60'), 'betel0': m.betel(4.2, 1), 'betel1': m.betel(3.6, 4)}
    w.kinds |= {f'palm{i}': pirate_models.palm(4.0 + 0.4 * i, i * 5 + 40, (0.6, 1.2)[i], tint=('#7fae3e', '#8fb545')[i], far=True) for i in range(2)}
    w.kinds |= {'bush0': town.crown((0, 0, 0.32), 0.52, 60, '#7fae4a', 3, 1.0, 0.3, 0.8, 0).on_vertices(), 'bush1': town.crown((0, 0, 0.26), 0.42, 50, '#96b84e', 8, 1.0, 0.3, 0.8, 0).on_vertices(), 'azalea': town.crown((0, 0, 0.26), 0.42, 60, '#e0608a', 5, 0.8, 0.3, 0.8, 0).on_vertices()}
    lanes = w.lanes
    no = shapely.union_all([lanes.buffer(0.9), *w.taken, *w.streets, *w.clear, *[q.buffer(0.4) for q, _ in w.lakes]])
    sky = shapely.union_all([*w.sky, Point(0, 0).buffer(0.01)])
    shapely.prepare(no), shapely.prepare(lanes), shapely.prepare(sky)
    (x0, y0), (x1, y1) = w.size
    grid, trees = {}, []

    def grow(tries, most, room, lo, hi, kinds, clump=-9.0, scale=(0.75, 1.2), near=(1.0, 999), sink=0.1, box=None, steep=9.0):
        a, b, c, d = box or (x0 + 2, y0 + 2, x1 - 2, y1 - 2)
        q = rng.uniform((a, b), (c, d), (tries, 2))
        z = w.height(q[:, 0], q[:, 1])
        ok = (z > lo) & (z < hi) & (kit.N0(q, 0.07, 2) > clump)
        dz = np.hypot(w.height(q[:, 0] + 0.5, q[:, 1]) - w.height(q[:, 0] - 0.5, q[:, 1]), w.height(q[:, 0], q[:, 1] + 0.5) - w.height(q[:, 0], q[:, 1] - 0.5))
        ok &= dz < steep
        q, z = q[ok], z[ok]
        pt = shapely.points(q)
        ok = ~shapely.contains(no, pt)
        gap = shapely.distance(pt, lanes)
        ok &= (gap > near[0]) & (gap < near[1])
        done = 0
        for (x, y), h_, g in zip(q[ok], z[ok], gap[ok]):
            s = rng.uniform(*scale)
            i, j = int(x // 2), int(y // 2)
            if any((x - e[0]) ** 2 + (y - e[1]) ** 2 < (room * (s + e[2]) / 2 * 0.5 + 0.5 * e[3] * e[2]) ** 2 for u in range(i - 1, i + 2) for v in range(j - 1, j + 2) for e in grid.get((u, v), ())):
                continue
            k = kinds(g, rng, h_)
            if sky.contains(Point(x, y)) and not k.startswith(('bush', 'azalea')):
                continue
            grid.setdefault((i, j), []).append((x, y, s, room))
            trees.append([k, x, y, h_ - sink, rng.uniform(0, 6.28), s])
            done += 1
            if done >= most:
                break
        return done
    ali = (-56, -36, 12, 16)
    n = [grow(6000, 16, 2.6, 6.5, 16.2, lambda g, r, z: 'giant', near=(1.9, 7), scale=(0.75, 1.1), box=ali, steep=1.6)]
    n.append(grow(14000, 330, 1.4, 4.5, 16.0, lambda g, r, z: f'fir{r.integers(3)}', near=(1.2, 13), scale=(0.65, 1.25), box=ali, steep=2.0))
    n.append(grow(5000, 22, 1.8, 6.0, 15.8, lambda g, r, z: 'cherry', near=(0.9, 4.0), scale=(0.8, 1.2), box=ali, steep=1.3))
    n.append(grow(9000, 120, 1.6, 0.9, 7.0, lambda g, r, z: f'oak{r.integers(3)}', -0.20, near=(1.3, 11), scale=(0.65, 1.15), steep=1.4))
    n.append(grow(5000, 46, 1.4, 0.8, 3.2, lambda g, r, z: f'betel{r.integers(2)}', -0.1, near=(1.4, 16), box=(-70, -72, 6, 104)))
    n.append(grow(5000, 34, 1.5, 0.35, 3.0, lambda g, r, z: f'palm{r.integers(2)}', near=(1.2, 14), box=(-60, -146, 6, -76)))
    n.append(grow(5000, 14, 1.5, 0.35, 2.6, lambda g, r, z: f'palm{r.integers(2)}', near=(1.4, 14), box=(14, -76, 60, 30)))
    n.append(grow(9000, 200, 0.7, 0.8, 14, lambda g, r, z: ('bush0', 'bush1', 'azalea')[r.choice(3, p=(0.45, 0.40, 0.15))], -0.35, near=(0.75, 5), scale=(0.6, 1.3), sink=0.02, steep=1.3))
    back, seen = rig.behind_tees(w), shapely.union_all(w.sights)
    w.trees = [t for t in trees + [[k, x, y, float(w.height(x, y)) - 0.1, a, s] for k, x, y, a, s in w.planted] if not back.contains(Point(t[1], t[2])) and (t[0].startswith(('bush', 'azalea')) or not seen.contains(Point(t[1], t[2])))]
    log_('樹', n)
    # 山上連成一片的樹林：六角形的格子，每一格一叢
    s = 1.24
    X, Y = np.meshgrid(np.arange(x0 + 1, x1 - 1, s), np.arange(y0 + 1, y1 - 1, s * 0.866))
    X = X + (np.arange(X.shape[0]) % 2)[:, None] * s / 2
    q = np.column_stack([X.ravel(), Y.ravel()]) + rng.uniform(-0.27, 0.27, (X.size, 2))
    z = w.height(q[:, 0], q[:, 1])
    dz = np.hypot(w.height(q[:, 0] + 0.6, q[:, 1]) - w.height(q[:, 0] - 0.6, q[:, 1]), w.height(q[:, 0], q[:, 1] + 0.6) - w.height(q[:, 0], q[:, 1] - 0.6)) / 1.2
    top = 13.4 + 1.8 * kit.N0(q, 0.10, 2)
    ok = (z > 2.0 + 1.1 * kit.N0(q + 30, 0.12, 2)) & (z < top) & (dz < 2.0 + 0.5 * kit.N0(q + 70, 0.2, 2)) & (kit.N0(q + 11, 0.11, 2) > -0.62)
    q, z = q[ok], z[ok]
    keep = ~shapely.contains(shapely.union_all([lanes.buffer(2.2), *[e.buffer(0.7) for e in w.taken], *w.streets, *w.clear]), shapely.points(q))
    q, z = q[keep], z[keep]
    # 已經有樹的地方留空
    if trees:
        from scipy.spatial import cKDTree
        d, i = cKDTree(np.array([t[1:3] for t in trees])).query(q)
        room = np.array([0.45 if t[0].startswith(('bush', 'azalea')) else 0.62 for t in trees])[i]
        q, z = q[d > room], z[d > room]
    gap = shapely.distance(shapely.points(q), lanes)
    high = z + 1.6 * kit.N0(q + 5, 0.09, 2) > 8.4
    kind = np.where(high, 2, 0) + (gap < 5.5)
    r = rng.uniform(0.72, 1.00, len(q)) * np.where(high, 0.92, 1.0)
    broad = np.stack([hexa(c) for c in ('#7aa24c', '#6b9446', '#8db155', '#5f8a4a', '#9ab958', '#84a64a')])
    needle = np.stack([hexa(c) for c in ('#6a9a68', '#5f8f62', '#78a86c', '#6d9760')])
    tint = np.where(high[:, None], needle[rng.integers(0, len(needle), len(q))], broad[rng.integers(0, len(broad), len(q))]) * rng.uniform(0.82, 1.18, (len(q), 1)) * 1.5
    at = np.column_stack([q, z + r * np.where(high, 0.42, 0.50) + rng.uniform(0, 0.28, len(q))])
    g = m.crowns(at, r, tint, kind, 5)
    log_('樹林', len(q), '叢', len(g.p), '點')
    w.add(g)


def seaside(w):
    """海上：龜山島、綠島、蘭嶼、澎湖，漁船和貨輪"""
    for x, y, r, q, s, k in ((92, 116, 5.0, 4.2, 1, True), (66, -62, 5.4, 3.0, 2, False), (74, -116, 7.0, 4.4, 3, False), (-104, 0, 7.5, 0.9, 4, False), (-112, -14, 5.0, 0.7, 5, False), (-98, -16, 4.0, 0.8, 6, False), (-60, -112, 3.6, 0.9, 7, False),
                             (130, 60, 9, 6, 8, False), (-150, 90, 12, 5, 9, False), (-60, 190, 10, 6, 10, False), (80, 200, 12, 7, 11, False)):
        w.add(m.island(r, q, s, turtle=k).put((x, y, 0), 0.6 * s if not k else 2.4))
    rng = np.random.default_rng(5)
    for i, (x, y) in enumerate(((78, 60), (72, 12), (62, -30), (-72, 18), (-70, 48), (-56, 74), (-34, 108), (30, 146), (62, 140), (-52, -100), (12, -128), (88, 92))):
        if shore(np.array([float(x)]), np.array([float(y)]))[0] < -4:
            w.add(town.boat(3.2, i, ('#4a7f86', '#c8542e', '#3f6f9a', '#d9a03a')[i % 4], False).on_vertices().put((x, y, -0.12), rng.uniform(0, 6.28)))
    w.add(m.ship(9.0, '#2f7d4f', 9).put((-92, 40, 0), 1.2), m.ship(8.0, '#2a5f98', 12).put((104, 8, 0), 1.7))


def lanterns_up(w, h):
    """平溪的天燈：一盞一盞慢慢升上去"""
    for i, (x, y, z, up, T, s) in enumerate(((66, 108, 5.0, 7.0, 31, 1.2), (69, 104, 8.0, 6.0, 37, 1.0), (63, 113, 9.5, 6.5, 41, 1.1), (71, 111, 6.5, 8.0, 35, 0.9), (74, 106, 11.0, 5.0, 43, 1.0), (67, 116, 12.5, 5.0, 39, 0.8))):
        o = V(x, y, z)
        show_only(h, m.sky_lamp(s, ((1.30, 0.40, 0.07), (1.35, 0.55, 0.12), (1.25, 0.28, 0.08))[i % 3]).put(o), o, [o + Z * 1.5], kind='slide', **{'from': (0, 0, 0)}, to=(1.2 * np.cos(i * 2), 1.2 * np.sin(i * 2), up), period=T, phase=i / 6)


def plane_up(w, h):
    """繞著島飛的客機"""
    t = np.linspace(0, 2 * np.pi, 97)[:-1]
    path = np.column_stack([4 + 62 * np.cos(t), 8 + 128 * np.sin(t), 25 + 3 * np.sin(2 * t)])
    show_only(h, m.plane().turn(np.pi / 2), (0, 0, 0), [(4 + 62 * np.cos(q), 8 + 128 * np.sin(q), 24) for q in (0, 1.6, 3.1, 4.7)], kind='track', track=path, period=70.0, phase=0.1)


def pack(w, pts, side, seed, floors=(2, 5), off=0.15, plain=False, keep=0.6, signed=True, skip=0.0, deep=(2.5, 2.1, 1.7, 1.4), gap=0.08, closed=False):
    """沿著一條線把房子排滿，正面朝著線：放得下多大就蓋多大。`side`：1 在左邊、-1 在右邊；`off`：正面至少離線多遠"""
    rng = np.random.default_rng(seed)
    q = LineString([p[:2] for p in pts] + ([pts[0][:2]] if closed else []))
    s, end, done = 0.0, q.length, 0
    while s < end - 1.4:
        ok = False
        if rng.random() < skip:
            s += rng.uniform(1.0, 2.2)
            continue
        for L in sorted(rng.uniform(1.7, 3.7, 4), reverse=True):
            if s + L > end:
                continue
            a, b = (np.array(q.interpolate(e).coords[0]) for e in (s, s + L))
            d = unit(b - a)
            n = np.array([-d[1], d[0]]) * side
            yaw = float(np.arctan2(n[1], n[0]) - np.pi / 2)
            for D in deep:
                D = D * rng.uniform(0.92, 1.08)
                for o in (off, off + 0.35, off + 0.75):
                    c = (a + b) / 2 + n * (o + D / 2)
                    # 隔壁貼著的牆沒有窗
                    faces = (0, 2) if plain or rng.random() < 0.5 else (0, 2, 1 if rng.random() < 0.5 else 3)
                    if block(w, c[0], c[1], yaw, float(np.linalg.norm(b - a)), D, int(rng.integers(floors[0], floors[1] + 1)), int(rng.integers(9999)), plain, keep, signed=signed, sides=faces):
                        ok = True
                        break
                if ok:
                    break
            if ok:
                s += L + gap
                done += 1
                break
        if not ok:
            s += 0.5
    return done


def pave(w, shape, color='#cfc8ba', layer='cobble', lift=0.035, grid=1.0, k=1.0):
    """人行道、廣場：貼著地面鋪一層"""
    shape = shape.buffer(0)
    for q in getattr(shape, 'geoms', [shape]):
        if q.geom_type != 'Polygon' or q.area < 0.3:
            continue
        p, f, d = rig.sheet(q, 0, grid, (0.3,), True)
        p[:, 2] = w.height(p[:, 0], p[:, 1]) + lift
        w.add(kit.Part(p, f, np.tile(Z, (len(p), 1)), p[:, :2] / kit.REPEAT[layer], layer, (coat(color, layer) if layer in AVG else hexa(color) * 2.0) * k).on_vertices())


def stall(color, word, seed=0):
    """夜市的攤子：正面朝 -y"""
    g = [m.bricks([((-0.62, -0.30, 0.10), (0.62, 0.22, 0.62)), ((-0.68, -0.36, 0.62), (0.68, 0.26, 0.67))], '#d9d2c2', 'gloss')]
    g.append(m.bricks([((-0.625, -0.306, 0.14), (0.625, -0.300, 0.58))], color, 'gloss'))
    g += [m.rod((x, y, 0), (x, y, 1.42), 0.018, '#c9cfd1', 'gloss') for x in (-0.64, 0.64) for y in (-0.32, 0.24)]
    n = 8
    x = np.linspace(-0.80, 0.80, n + 1)
    roof = np.stack([np.stack([x, np.full(n + 1, y), np.full(n + 1, z)], -1) for y, z in ((0.40, 1.50), (0.0, 1.62), (-0.52, 1.38), (-0.53, 1.26))])
    g.append(both_sides(m.shell(roof, lambda i, j: color if j % 2 == 0 else '#f6f1e6', 'cloth'), 0.8, 0.004))
    for i in range(7):
        c = V(-0.50 + 0.17 * i, -0.10 + 0.05 * (i % 2), 0.71)
        g.append(m.ball(c, 0.055, ('#e2622a', '#f3b62b', '#c8372b', '#8a5a3c')[(i + seed) % 4], 'gloss', 1))
    g.append(m.bricks([((-0.46, -0.545, 1.62), (0.46, -0.515, 1.92))], '#b5241e', 'gloss'))
    g.append(m.text(word, 0.21, '#fff3c8').put((0, -0.550, 1.77)))
    g += [m.ball((x, -0.36, 1.27), 0.045, '#ffd98a', 'glow', 1) for x in (-0.4, 0.0, 0.4)]
    return join(g).on_vertices()


def side_of(line, p):
    """這一點在線的哪一邊：1 左、-1 右（看最近的那一段）"""
    q = np.asarray(line)[:, :2]
    i = int(np.argmin(np.hypot(*(q - np.asarray(p)).T)))
    i = min(max(i, 1), len(q) - 2)
    d, e = q[i + 1] - q[i - 1], np.asarray(p) - q[i]
    return 1 if d[0] * e[1] - d[1] * e[0] > 0 else -1


HOLES = [h1, h2, h3, h4, h5, h6, h7, h8, h9]
DRESS = [town1, town2, town3, town4, town5, town6, town7, town8, town9]
# 田：西部平原、蘭陽平原、屏東
FARMS = [([(-30, 104), (2, 104), (2, 92), (-26, 56), (-20, 30), (-30, 22), (-34, 0), (-54, -18), (-70, -20), (-72, 10), (-62, 36), (-44, 62)], 0.45), ([(-68, -22), (-40, -22), (-34, -50), (-40, -60), (-62, -50)], 0.2), ([(-44, -58), (-26, -46), (-24, -88), (-32, -100), (-42, -90)], 0.45),
         ([(60, 76), (72, 80), (74, 104), (58, 104)], 0.1), ([(-4, 116), (12, 126), (22, 130), (24, 128), (10, 108), (-2, 104)], -0.7), ([(46, 14), (54, 18), (54, 36), (48, 34)], 0.1)]


def noon():
    import stage
    return stage.sky((0.20, 0.42, 0.82), (0.66, 0.84, 0.95), 1.05)


def build(pick=None, bare_only=False):
    w = World('taiwan', ground, SIZE, 0.9)
    w.snowy, w.cover, w.rough, w.moss = False, 'grass', 0.10, 0.0
    w.shore, w.sea, w.ground_layers, w.cling = (0.30, 0.75), 0.0, ('cliff', 'sand'), 0.80
    w.bank = (3.4, 1.0, 1.1)
    w.tune = dict(glow=2.2, tree=True, cover=(0.62, 0.86, 0.34))
    w.lamps, w.clear, w.planted, w.lakes, w.herd = [], [], [], [], []
    w.streets, w.taken, w.sky, w.sights, w.fields = [], [], [], [], [(Polygon(q), a, 'mix') for q, a in FARMS]
    w.styles.update(
        gold=functools.partial(lip, color='#f0b93a', snug=0.45), temple=functools.partial(parapet, high=0.42, thick=0.26, color='#b5432e'), fence=functools.partial(curbs.timber, high=0.30, thick=0.16, skirt=0.26, snow=0, base='#c8a67c'), table=functools.partial(swept, high=0.30, thick=0.42, skirt=0.5, color='#8a5a3c', layer='wood'), kerb=kerb, bridge=functools.partial(parapet, high=0.40, color='#d9d6cc'), arch=functools.partial(swept, high=0.40, thick=0.2, skirt=0.62, color='#b8664c', layer='brick', mat='curb'), log=functools.partial(curbs.timber, high=0.26, thick=0.20, skirt=0.26, snow=0, base='#b08a62'), stone=functools.partial(curbs.stone, high=0.28, thick=0.34, snow=0, lo=0.4, hi=0.9, tint=V(1.7, 1.55, 1.25), cap=None),
        brick=functools.partial(curbs.stone, high=0.28, thick=0.32, snow=0, lo=0.45, hi=0.75, tint='#ffffff', layer='brick', cap=None), red=functools.partial(swept, high=0.34, thick=0.16, skirt=0.5, color='#c8432f', layer='painted'),
        marble=functools.partial(curbs.stone, high=0.32, thick=0.36, snow=0, lo=0.6, hi=1.2, tint=V(2.2, 2.15, 2.1), cap=None), steel=functools.partial(swept, high=0.34, thick=0.12, skirt=0.4, color='#cfd3d6', layer='gloss'),
        lip=functools.partial(lip, color='#d9dcdf', snug=0.45), flush=functools.partial(flush, skirt=0.5, color='#b59a78'), shore=functools.partial(flush, skirt=0.5, color='#86a35a'), bund=bund, guard=guard, cut=functools.partial(parapet, high=0.95, thick=0.3, color='#b9b6ac'), planter=functools.partial(parapet, high=0.55, thick=0.6, color='#d9d3c4'), hedge=functools.partial(curbs.stone, high=0.55, thick=0.5, snow=0, lo=0.5, hi=1.0, tint=V(1.6, 1.5, 1.2), cap=None), cliff=functools.partial(curbs.stone, high=0.7, thick=0.55, snow=0, lo=0.7, hi=1.4, tint=V(2.2, 2.15, 2.1), cap=None), bore=functools.partial(swept, high=0.10, thick=0.2, skirt=0.9, color='#c9c6bd', layer='clay'), bare=bare, wall=wall_only, mouth=mouth)
    w.sun = dict(toward=SUN, power=4.3, color=(1.0, 0.95, 0.84), angle=1.0)
    w.sun_flat = unit(V(*SUN))[2]
    w.sky_light = noon
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for i, h in enumerate(w.holes):
        DRESS[pick[i] - 1 if pick else i](w, h)
        h.finish(w.styles)
    w.lanes = shapely.union_all([p for h in w.holes for p, _, _ in h.outlines])
    for h in w.holes:
        d = unit((np.asarray(h.guide[1], float) - h.tee) * [1, 1, 0])
        w.sky.append(LineString([(h.tee - d * 7.5)[:2], (h.tee + d * 5)[:2]]).buffer(3.3))
    shapely.prepare(w.lanes)
    w.paint = paint(w)
    w.solve()
    w.settle()
    rig.ocean(w, 0.0, reef=0.5)
    if not bare_only:
        farms(w)
        forest(w)
        herds(w)
        crops(w)
        seaside(w)
    lanterns_up(w, w.holes[-1])
    plane_up(w, w.holes[0])
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = pick[i] if pick else i + 1
        z = getattr(h, 'sign_z', None)
        z = float(w.height(at[0], at[1])) + 0.05 if z is None else z
        w.add(rig.tee_sign(n, h.name, h.par, base='#c9b08f', plate='#1f6a4a', snow=False).put((at[0], at[1], z), h.yaw + yaw))
    return w


if __name__ == '__main__':
    import bake
    import world
    quick = '--quick' in sys.argv
    pick = [int(x) for x in sys.argv[sys.argv.index('--only') + 1].split(',')] if '--only' in sys.argv else None
    w = build(pick, '--physics' in sys.argv)
    world.log('建好')
    w.physics()
    if '--physics' in sys.argv:
        sys.exit()
    w.gather()
    bake.bake(w, 2048 if quick else 3072, 24 if quick else 128)
    world.save(w)
