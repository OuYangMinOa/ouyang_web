"""環島：把台灣縮成兩百多公尺長的立體觀光地圖，從台北出發，逆時針打一圈。每一洞都很長，很多地方要用飛的，但是都不難。

  西部由北往南：1 台北101（滑下來往桃園）　2 高鐵（桃園→台中）　3 日月潭　4 阿里山（→台南）　5 龍虎塔（高雄）
  東部由南往北：6 落山風（墾丁）　7 伯朗大道（台東→花蓮）　8 太魯閣　9 雪隧（宜蘭→台北）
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
from lane import Hole, gutter_section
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
# 太平洋邊的小海灣（第 8 洞要飛過去）
CAPE = Point(-35.5, -101.5).buffer(6.0)          # 第 6 洞的起跳台
COVE = Polygon([(53.0, 70.8), (54.4, 74.0), (60, 75.0), (66, 71.5), (73, 65), (67.5, 60), (62.0, 64.5), (59.2, 69.0)]).buffer(-1.0).buffer(1.6, 6)
LAND = LAND.union(CAPE).union(LineString([(-19, -126), (-12.6, -136.5)]).buffer(6.2)).buffer(2, 6).buffer(-2, 6).difference(COVE)
shapely.prepare(LAND)
# 山脈：稜線上的點（x, y, 多高, 多寬）
RIDGES = [
    [(48, 84, 7.0, 8), (40, 72, 11, 11), (33, 62, 14, 13), (25, 48, 14.5, 13), (23, 32, 14, 12), (19, 14, 15, 12), (12, 0, 15.5, 11), (0, -11.5, 19, 10), (-1, -26, 14.5, 11), (-3, -44, 13, 12), (-9, -62, 12.5, 12), (-14, -80, 12, 10), (-17, -94, 7.5, 8), (-14, -108, 4.0, 6), (-13, -120, 2.2, 5)],
    [(33, 62, 14, 13), (20, 66, 15, 10), (18, 78, 9, 9), (30, 92, 5.0, 8), (46, 103, 3.4, 6), (60, 112, 5.0, 7), (70, 119, 3.2, 5)],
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


def boost(w, h, st, s, limit=11.0, long=2.2, wide=None, push=58.0, color=YELLOW, n=3, high=0.55):
    """加速帶：地上三個發亮的箭頭，球壓過去至少會到 `limit` 這麼快。同一洞的聲音一個比一個高"""
    al = Along(st)
    half = np.linalg.norm(st.rings[0, -1] - st.rings[0, 0]) / 2
    wide = wide or half * 0.95
    mid = al(0, s)
    d = al.way(s)
    h.zones.append(dict(kind='push', shape='box', at=mid + Z * 0.25, half=(wide + 0.1, long / 2, high), yaw=turn_to((0, 0), d), push=tuple(d * push), limit=limit))
    c = min(wide * 0.62, 0.95)
    t = long / n
    arrows = [al.shape([(-c, a), (0, a + 0.42), (c, a), (c, a + t * 0.5), (0, a + 0.42 + t * 0.5), (-c, a + t * 0.5)]) for a in s - long / 2 - 0.1 + np.arange(n) * t]
    h.show.append(stencil(piece_of(h, st), shapely.union_all(arrows), hexa(color) * 1.5, 'glow', 0.007))
    h.boosts = getattr(h, 'boosts', 0) + 1
    w.marks.append(dict(kind='coil', at=mid + Z * 0.2, size=(0, 2, 4, 7, 9, 12, 14, 16)[min(h.boosts, 8) - 1], reach=round(max(0.72, wide + 0.15), 2)))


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
        # 兩頭各補一圈縮到地面的，端面才不會是空的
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




# ── 1 台北 101 ──
TOWER = V(46.0, 119.0)
ROOF_X = 39.1                 # 發球台在哪裡：公寓再往東就會被滑道穿過去


def h1(w):
    """從 101 的觀景台沿著螺旋滑梯溜一圈半下來，衝上往桃園的林蔭大道"""
    h = Hole(w, '台北101', 3, TURF)
    R, top, low, N = 4.85, 10.4, 1.0, 21
    y0, y1 = TOWER[1] + R, TOWER[1] - R
    F = Frame(ROOF_X, y0, top, -np.pi / 2)          # 往東
    h.F = F
    h.tee = F(0, 0)
    # 直的一段、順時針一圈半、再直的一段。點取得很密，高低才不會多彎一下（快的球會跳起來）
    lead, tail, turn = TOWER[0] - ROOF_X - 1.1, 4.0, 3 * np.pi
    arc = R * turn
    L = lead + arc + tail
    t = np.linspace(0, 1, 400)
    rate = np.minimum.reduce([smooth(0.02, 0.20, t), 1 - smooth(0.86, 1.0, t)])
    fall = np.r_[0, np.cumsum((rate[1:] + rate[:-1]) / 2)]
    fall /= fall[-1]
    pts = []
    for d in np.arange(0, L + 0.01, 0.4):
        if d <= lead:
            pts.append((ROOF_X + 1.1 + d, y0, top))
        elif d < lead + arc:
            e = (d - lead) / arc
            q = np.pi / 2 - e * turn
            pts.append((TOWER[0] + R * np.cos(q), TOWER[1] + R * np.sin(q), top - (top - low) * float(np.interp(e, t, fall))))
        else:
            pts.append((TOWER[0] - (d - lead - arc), y1, low))
    # 剖面：外側一路捲到頭上，再快的球都甩不出去
    r, ang = 0.95, np.radians(np.r_[np.linspace(-142, 60, N)])
    px, pz = r * np.sin(ang), r * (1 - np.cos(ang))
    k = lambda e: smooth(0.6 / L, 3.6 / L, e) * (1 - smooth((L - 3.8) / L, (L - 0.5) / L, e))
    wide = lambda e: 2.4 + (3.8 - 2.4) * smooth((L - 3.6) / L, 1.0, e)

    def section(_, e):
        m = k(e)
        return px * m + np.linspace(-0.5, 0.5, N) * wide(e) * (1 - m), pz * m
    s = h.strip(pts, 2.4, 'metal', section=section, step=0.3, look='gloss', tint=coat('#e9e4d6', 'gloss'), ground=False, left=lambda e: 'steel' if k(e) < 0.5 else 'lip', right=lambda e: 'steel' if k(e) < 0.6 else 'lip')
    h.slide = s
    pad(h, F, 0, 0, 3.2, 2.2, [s.start], edge='steel', ground=False)
    flat = lambda q, e: (np.linspace(-q / 2, q / 2, N), np.zeros(N))
    b = h.strip([(TOWER[0] - tail, y1, low), (36, y1, 0.95), (27.0, y1 - 0.5, 0.85)], 3.8, 'turf', section=flat, after=s, step=0.6, left='kerb', right='kerb')
    # 桃園的果嶺
    G = Frame(20.4, 113.3, 0.75, turn_to((27, y1 - 0.5), (20.4, 113.3)))
    bowl = scoop(0.030, 6.0, (0, -1), 0.0, 0.10)
    cup = (-0.8, 0.9)
    h.patch(G.shape(egg(5.4, 6.2, k=0.03)), G.height(bowl), gates=[b.end], cup=tuple(G(*cup)[:2]), edge='kerb', grid=0.55)
    h.G, h.road = G, b
    c = [q + Z * 0.05 for q in Along(s).mid]
    h.guide = [h.tee, *[c[i] for i in np.linspace(12, len(c) - 1, 17).round().astype(int)], V(34, y1, 1.0), V(28, y1 - 0.4, 0.95), G(*cup)]
    h.fly = [V(33.5, y0 - 2.0, 14.0), V(38, y1 - 9, 11.5), V(33, y1 - 8, 8.6), G(4, -5, 3.2)]
    sign_at(h, F(-2.1, 0.75), 0.9, top)
    return h


# ── 2 高鐵 ──
def h2(w):
    """高架橋上衝刺，飛過大安溪；落在另一頭的橋上再打一桿，從橋的盡頭飛進台中"""
    h = Hole(w, '高鐵', 3, TURF)
    F = Frame(13.5, 106.5, 3.5, turn_to((13.5, 106.5), (-31, 36)))
    h.F = F
    h.tee = F(0, 0)
    look = dict(left='bridge', right='bridge', ground=False, under=('clay', 0.42), step=0.6)
    a = road(h, F.pts([(0, 1.1), (0, 8), (0, 16.4)]), 3.0, tint=SLAB, **look)
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], edge='bridge', ground=False)
    boost(w, h, a, 13.0, 11.4)
    ramp = dict(left='bridge', right='bridge', look='gloss', tint=coat('#d9dde0', 'gloss'), under=('clay', 0.42))
    r = kicker(h, F, 16.4, 3.4, 0.72, 3.0, after=a, **ramp)
    b = h.strip(F.pts([(0, 27.4), (0, 40), (0, 56.4, -0.2)]), 4.0, 'turf', **look)
    r2 = kicker(h, F, 56.4, 3.0, 0.45, 4.0, z=-0.2, after=b, **ramp)
    low = 0.75 - F.o[2]
    C = 79.0
    cup = (0.7, C + 0.6)
    body = shapely.union_all([translate(egg(5.6, 7.6, k=0.02), 0, C), Polygon([(-3.4, 60.4), (3.4, 60.4), (5.2, C - 3), (-5.2, C - 3)])])
    bowl = scoop(0.024, 1, None, low, at=(0, C), stretch=1.35)
    zf = lambda u, v: np.where(np.asarray(v) < C, np.minimum(bowl(u, v), low + 0.55 + 0.02 * np.asarray(u) ** 2), bowl(u, v))
    h.patch(F.shape(body), F.height(zf), cup=tuple(F(*cup)[:2]), edge='kerb', grid=0.6)
    h.ramps, h.decks = [r, r2], [a, b]
    h.guide = [h.tee, F(0, 8), F(0, 16.4), F(0, 19.8, 0.8), F(0, 25, 1.75), F(0, 30.8, 0.4), F(0, 38, 0.05), F(0, 47, -0.1), F(0, 56.4, -0.1), F(0, 59.4, 0.4), F(0, 64, 0.8), F(0, 69, low + 0.9), F(0.3, 74.5, low + 0.3), F(*cup, low)]
    h.fly = [F(4.5, 6, 3.4), F(7.5, 27, 5.0), F(8, 60, 4.5), F(5, 73, 1.5)]
    sign_at(h, F(-2.6, 1.5), 0.3, F.o[2])
    return h


# ── 3 日月潭 ──
LAKE = 3.0


def h3(w):
    """從碼頭飛到拉魯島；在島上換個方向，再跳到對岸"""
    h = Hole(w, '日月潭', 3, TURF)
    F = Frame(-28.0, 19.0, LAKE + 0.55, turn_to((-28.0, 19.0), (16, 23)))
    h.F = F
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 4), (0, 7.0)]), 2.8, 'wood', left='log', right='log', ground=False)
    pad(h, F, 0, 0, 3.2, 2.2, [a.start], edge='log', ground=False)
    boost(w, h, a, 4.4, 11.7)
    r = kicker(h, F, 7.0, 3.2, 0.72, 2.8, after=a, left='log', right='log')
    # 拉魯島：碗一樣的草地，正前方有牆擋著；往左前方的木跳台出去
    I = 22.4
    J = Frame(*F(0, I), F.yaw + np.radians(38))
    h.J = J
    zi = scoop(0.022, 1, None, -0.12)
    isle = shapely.union_all([egg(5.6, 5.8, k=0.03), rect(-1.4, 3, 1.4, 5.6)])
    r2 = kicker(h, J, 5.4, 2.8, 0.62, 2.8, z=float(zi(0, 5.4)), left='log', right='log')
    boost(w, h, r2, 0.9, 8.6, long=1.7, n=2)
    back = lambda x, y: F.back(x, y)[1] - I

    def side(x, y):
        return 'shore' if back(x, y) < -3.0 else 'hedge' if back(x, y) > 1.0 else 'stone'
    h.patch(J.shape(isle), J.height(zi), gates=[r2.start], edge=side, grid=0.55)
    # 對岸
    G = 23.0
    cup = (-0.9, G + 0.9)
    body = shapely.union_all([translate(egg(5.2, 6.4, k=0.03), 0, G), rect(-3.2, 12.6, 3.2, G)])
    zg = scoop(0.026, 1, None, -0.15, at=(0, G), stretch=1.25)
    zf = lambda u, v: np.where(np.asarray(v) < G, np.minimum(zg(u, v), 0.25 + 0.02 * np.asarray(u) ** 2), zg(u, v))
    h.patch(J.shape(body), J.height(zf), cup=tuple(J(*cup)[:2]), edge=lambda x, y: 'shore' if J.back(x, y)[1] < 13.0 else 'stone', grid=0.55)
    h.ramps = [r, r2]
    # 潭水
    lake = shapely.union_all([F.shape(translate(egg(10.5, 13.0, k=0.05), 0.5, 16.0)), J.shape(translate(egg(10.0, 10.5, k=0.05), 0.0, 6.0))]).buffer(3).buffer(-3)
    lake = lake.difference(J.shape(rect(-3.8, 12.9, 3.8, 40))).buffer(-0.5).buffer(0.5)
    lake = max(getattr(lake, 'geoms', [lake]), key=lambda q: q.area)
    h.lake = lake
    w.lakes.append((lake, LAKE))
    h.patch(lake, LAKE, 'water', look='none', edge='bare', fillet=0)
    land = J.shape(isle).buffer(1.15)
    w.carve.append((lake.buffer(-0.4).difference(land), LAKE - 1.3))
    w.beds.append((land.difference(J.shape(isle).buffer(0.45)), np.array([(*q, LAKE + 0.34) for q in J.shape(isle).buffer(0.5).exterior.coords[::3]] + [(*q, LAKE - 0.10) for q in J.shape(isle).buffer(1.15).exterior.coords[::3]])))
    h.guide = [h.tee, F(0, 6.9), F(0, 10.2, 0.8), F(0, 14.6, 1.6), F(0, 19.0, 0.2), J(0, 0.6), J(0, 5.4, 0.45), J(0, 8.2, 1.1), J(0, 11.4, 1.3), J(0, 15.4, 0.4), J(-0.3, 19.8), J(*cup)]
    h.fly = [F(1.5, -4.6, 2.6), F(-6.5, 13, 4.8), J(8.0, 10, 4.4), J(5, 20, 3.0)]
    sign_at(h, F(-2.5, 1.5), 0.3, F.o[2])
    return h


# ── 4 阿里山 ──
def h4(w):
    """從祝山車站溜下山，在神木前面停一下；穿過樹洞、過木橋，最後從山腳跳進台南"""
    h = Hole(w, '阿里山', 4, TURF)
    F = Frame(2.4, 3.05, 15.2, turn_to((2.4, 3.05), (-2.5, 3.9)))
    h.F = F
    h.tee = F(0, 0)
    N = 6
    sec = lambda lo, hi: (lambda q, t: gutter_section(q, 0.62 * smooth(lo[0], lo[1], t) * (1 - smooth(hi[0], hi[1], t)), 0.42, N))
    # 上半段：四個彎，盡頭是一片平台
    up = [F(0, 1.1), (-2.5, 3.9, 14.9), (-8, 2.4, 13.6), (-12.6, -2.0, 12.2), (-16.0, -6.4, 11.1), (-18.6, -8.7, 10.55)]
    a = h.strip(up, 3.2, 'wood', section=sec((0.0, 0.10), (0.88, 1.0)), left='log', right='log', step=0.45)
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='log')
    M = Frame(*up[-1], turn_to(up[-2], up[-1]))
    h.M = M
    # 下半段：從樹洞出來
    down = [(-28.4, -12.6, 9.85), (-33.0, -11.6, 8.7), (-37.6, -9.8, 7.6), (-42.6, -11.0, 6.45), (-46.3, -16.0, 5.4), (-48.6, -22.5, 4.35), (-50.0, -28.5, 3.5)]
    b = h.strip(down, 3.2, 'wood', section=sec((0.0, 0.08), (0.94, 1.0)), left='log', right='log', step=0.45)
    # 平台：往樹洞越來越窄的漏斗
    gate = b.start
    mid = shapely.union_all([M.shape(translate(egg(4.4, 4.2, k=0.03), 0.2, 4.4)), Polygon([gate[0][:2], gate[-1][:2], M(4.4, 5.2)[:2], M(2.0, 1.5)[:2], M(-3.6, 5.4)[:2]]).convex_hull])
    q0, q1 = V(*up[-1]), V(*down[0])
    along = lambda x, y: np.clip(((x - q0[0]) * (q1 - q0)[0] + (y - q0[1]) * (q1 - q0)[1]) / ((q1 - q0)[:2] @ (q1 - q0)[:2]), 0, 1)
    h.patch(mid, lambda x, y: q0[2] + (q1[2] - q0[2]) * along(x, y), gates=[a.end, b.start], edge='log', grid=0.6)
    E = Frame(*down[-1], turn_to(down[-2], down[-1]))
    r = kicker(h, E, 0.0, 3.0, 0.50, 3.2, section=lambda q, t: gutter_section(q, 0.0, 0.42, N), after=b, left='log', right='log')
    low = 0.85 - E.o[2]
    C = 17.0
    cup = (0.8, C + 0.4)
    body = shapely.union_all([translate(egg(5.6, 7.0, k=0.03), 0, C), Polygon([(-3.2, 4.0), (3.2, 4.0), (5.0, C - 2), (-5.0, C - 2)])])
    bowl = scoop(0.026, 1, None, low, at=(0, C), stretch=1.3)
    zf = lambda u, v: np.where(np.asarray(v) < C, np.minimum(bowl(u, v), low + 0.45 + 0.02 * np.asarray(u) ** 2), bowl(u, v))
    h.patch(E.shape(body), E.height(zf), cup=tuple(E(*cup)[:2]), edge='brick', grid=0.6)
    h.E, h.ramps, h.runs = E, [r], [a, b]
    m, n = ([q + Z * 0.05 for q in Along(e).mid] for e in (a, b))
    pick = lambda l, k: [l[i] for i in np.linspace(3, len(l) - 1, k).round().astype(int)]
    h.guide = [h.tee, *pick(m, 9), M(0, 4.0, -0.3), n[0], *pick(n, 14), E(0, 3.0, 0.6), E(0, 7.0, 0.5), E(0, 11.5, low + 0.6), E(*cup, low)]
    h.fly = [V(0, 6.5, 18.6), V(-9, -3, 18.8), V(-18, -14, 19.5), V(-27, -19, 19.0), V(-37, -18.5, 16.5), V(-47, -19, 12.0), V(-54, -30, 6.5)]
    sign_at(h, F(-2.6, 1.5), 0.3)
    return h


# ── 5 龍虎塔 ──
POND = 0.35


def h5(w):
    """入龍喉、出虎口：打進龍的嘴裡，老虎會把球一口噴過蓮池潭"""
    h = Hole(w, '龍虎塔', 3, TURF)
    F = Frame(-53.5, -55.0, POND + 0.55, turn_to((-53.5, -55.0), (-43, -76.5)))
    h.F = F
    D = h.D = 3.5
    h.mouth_v = 20.6
    h.tee = F(D, 0)
    look = dict(look='clay', tint=coat('#d8b9a0', 'clay'), left='red', right='red', ground=False)
    # 九曲橋：左彎右拐
    a = h.strip(F.pts([(D, 1.1), (D, 4.4)]), 2.8, 'turf', left='red', right='red')
    pad(h, Frame(*F(D, 0), F.yaw), 0, 0, 3.4, 2.2, [a.start], edge='red')
    b = h.strip(F.pts([(D, 15.6), (D, 18.9)]), 2.8, 'stone', step=0.6, **look)
    zig = LineString([(D, 4.4), (D, 6.6), (D + 1.5, 9.0), (D - 0.9, 12.4), (D, 14.4), (D, 15.6)]).buffer(1.45, cap_style='flat', join_style='mitre')
    h.patch(F.shape(zig), F.o[2], 'stone', gates=[a.end, b.start], edge='red', fillet=0.3, look='clay', tint=look['tint'], ground=False)
    # 龍口進、虎口出：噴到池子對岸
    G = h.green = (-11.0, 3.6)
    mouth = F(-D, 19.3, 0.55)
    goal = F(G[0] + 0.6, G[1] + 1.6, -0.1)
    up = 6.6
    t = (up + np.sqrt(up * up - 2 * 10.4 * (goal[2] - mouth[2]))) / 10.4
    out = (goal - mouth) / t
    ride = [(D, 20.0, 0.25), (D, 22.6, 0.6), (D, 25.5, 1.3), (D * 0.72, 28.3, 1.8), (0, 29.4, 2.0), (-D * 0.72, 28.3, 1.8), (-D, 25.5, 1.3), (-D, 22.6, 0.6)]
    h.zones.append(dict(kind='carry', shape='box', at=F(D, 20.2, 0.6), half=(1.45, 0.7, 0.9), yaw=F.yaw, path=[*[tuple(F(*q)) for q in ride], tuple(mouth)], speed=7.5, wait=0.05, exit=(out[0], out[1], up)))
    cup = (G[0] - 0.9, G[1] - 1.0)
    low = -0.15
    body = translate(egg(5.6, 5.2, k=0.03), *G)
    h.patch(F.shape(body), F.height(scoop(0.030, 1, None, low, at=G)), cup=tuple(F(*cup)[:2]), edge='stone', grid=0.55)
    pond = F.shape(translate(egg(14.5, 13.0, k=0.04), -4.5, 18.5)).difference(F.shape(shapely.union_all([rect(-1.5, -9, 12, 5.0), body.buffer(1.2)]))).buffer(-0.8).buffer(0.8)
    pond = max(getattr(pond, 'geoms', [pond]), key=lambda q: q.area)
    h.pond, h.bridge = pond, zig
    w.lakes.append((pond, POND))
    h.patch(pond, POND, 'water', look='none', edge='bare', fillet=0)
    w.carve.append((pond.buffer(-0.4), POND - 1.2))
    top = max(q[2] for q in (mouth, goal)) + up * up / 20.8
    h.guide = [h.tee, F(D, 4.4), F(D + 0.9, 8.9), F(D - 0.4, 12.4), F(D, 15.6), F(D, 19.4, 0.2), mouth, (mouth + goal) / 2 + Z * (top - (mouth[2] + goal[2]) / 2), goal + Z * 0.2, F(*cup, low)]
    h.fly = [F(D + 1.8, -4.8, 2.6), F(0, 10, 4.6), F(-9, 12, 5.0), F(G[0] - 5.5, G[1] + 3, 3.0)]
    sign_at(h, F(D + 2.8, 1.5), -0.3)
    return h





# ── 6 落山風 ──
def h6(w):
    """從海邊的草坡助跑起跳，落山風托著球飛過整個海灣，落在沙灘上；再打過沙丘，就是燈塔下的果嶺"""
    h = Hole(w, '落山風', 3, TURF)
    F = Frame(-43.5, -88.5, 2.9, turn_to((-43.5, -88.5), (-12.5, -137)))
    h.F = F
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 8), (0, 15.6)]), 3.4, 'turf', left='stone', right='stone', step=0.6)
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], edge='stone')
    boost(w, h, a, 12.9, 12.4)
    r = kicker(h, F, 15.6, 3.6, 0.86, 3.4, after=a, left='log', right='log')
    h.zones.append(dict(kind='field', shape='box', at=F(0, 28.0, 5.0), half=(7.5, 10.0, 8.0), yaw=F.yaw, push=(0, 0, 5.8)))
    low = 0.95 - F.o[2]
    G, S = 60.0, 54.0
    cup = (-0.7, G + 0.6)
    # 沙灘接著沙丘，過了沙丘才是草地
    dune = lambda v: 0.55 * np.exp(-((np.asarray(v, float) - 51.4) / 1.7) ** 2)
    beach = Polygon([(-4.9, 40.0), (4.9, 40.0), (5.0, 48), (4.9, S), (-4.9, S), (-5.0, 48)])
    base = lambda u, v: low + 0.25 + 0.016 * np.asarray(u, float) ** 2 + dune(v)
    q = np.linspace(-4.9, 4.9, 15)
    seam = np.array([F(u, S, base(u, S)) for u in q])
    h.patch(F.shape(beach), F.height(base), 'rough', gates=[seam], edge='stone', fillet=0, grid=0.55, tint=V(1.15, 1.25, 1.65), reach=0.2)
    body = shapely.union_all([translate(egg(5.0, 6.0, k=0.03), 0, G), rect(-4.9, S, 4.9, G - 1)])
    bowl = scoop(0.028, 1, None, low, at=(0, G), stretch=1.25)
    zf = lambda u, v: np.where(np.asarray(v) < G, np.minimum(bowl(u, v), base(u, v)), bowl(u, v))
    h.patch(F.shape(body), F.height(zf), gates=[seam], cup=tuple(F(*cup)[:2]), edge='stone', fillet=0, grid=0.55, reach=0.2)
    h.ramps = [r]
    h.guide = [h.tee, F(0, 8), F(0, 15.6), F(0, 19.2, 0.95), F(0, 24, 2.9), F(0, 30, 4.0), F(0, 36, 3.4), F(0, 41.5, 1.2), F(0, 45, low + 0.4), F(0, 51.4, low + 0.9), F(-0.2, 55, low + 0.3), F(*cup, low)]
    h.fly = [F(1.8, -4.8, 2.4), F(9, 20, 5.4), F(9, 42, 4.6), F(5, 55, 1.4)]
    sign_at(h, F(-2.8, 1.5), 0.3)
    return h


# ── 7 伯朗大道 ──
def h7(w):
    """縱谷裡八十公尺長的直路，兩旁是稻田；中間跳過一條大圳"""
    h = Hole(w, '伯朗大道', 4, TURF)
    F = Frame(13, -72.5, 0.95, turn_to((13, -72.5), (41, 8)))
    h.F = F
    h.tee = F(0, 0)
    wide, verge = 3.6, 2.4
    C0, C1 = 37.0, 40.4                    # 大圳

    def wave(v):
        """路面高高低低：幾個緩緩的坡"""
        return 0.32 * np.exp(-((v - 13) / 3.2) ** 2) + 0.42 * np.exp(-((v - 25) / 3.4) ** 2) + 0.38 * np.exp(-((v - 53) / 3.6) ** 2) + 0.30 * np.exp(-((v - 66) / 3.2) ** 2)

    def three(v0, v1, kick=0.0, long=2.4):
        v = np.linspace(v0, v1, int((v1 - v0) / 0.5) + 1)
        z = wave(v)
        if kick:
            z = z + kick * np.clip((v - (v1 - long)) / long, 0, 1) ** 2
        c = np.array([F(0, q, e) for q, e in zip(v, z)])
        flat = np.array([F(0, q, e) for q, e in zip(v, wave(v))])
        x = unit(F.way(1, 0))
        d, _ = lane.flat_section(wide)
        mid = c[:, None] + x * d[None, :, None]
        col = np.linspace(0, 1, 4)
        L = np.stack([flat - x * (wide / 2 + verge * (1 - q)) - Z * 0.10 * smooth(0, 1, 1 - q) for q in col], 1)
        Rr = np.stack([flat + x * (wide / 2 + verge * q) - Z * 0.10 * smooth(0, 1, q) for q in col], 1)
        if not kick:
            L[:, -1], Rr[:, 0] = mid[:, 0], mid[:, -1]
        return v, mid, L, Rr

    def lay_all(v0, v1, kick, start):
        v, mid, L, Rr = three(v0, v1)
        st = lane.Strip(mid, 'stone', 'bare', 'bare', coat(ROAD, 'clay'), kit.chart(), 0)
        st.look = 'clay'
        h.add_strip(st)
        for g, lf, rt in ((L, 'bund', 'bare'), (Rr, 'bare', 'bund')):
            q = lane.Strip(g, 'rough', lf, rt, V(0.80, 0.74, 0.40), kit.chart(), 0)
            q.look = 'grass'
            h.add_strip(q)
            if start:
                far = g[0][0] + F.way(-0.9, 0.35) - Z * 0.30 if lf == 'bund' else g[0][-1] + F.way(0.9, 0.35) - Z * 0.30     # 連旁邊的田埂一起蓋住
                top = np.vstack([far[None], g[0]] if lf == 'bund' else [g[0], far[None]])
                bank = surface(np.stack([top, top - F.way(0, 0.55) - Z * 0.42]), 'grass', tint=V(0.80, 0.74, 0.40))
                if bank.n[:, 2].mean() < 0:
                    bank.f, bank.n = bank.f[:, ::-1], -bank.n
                h.show.append(bank.on_vertices())
        return st, L, Rr
    a, La, Ra = lay_all(1.1, 34.6, 0, True)
    b, Lb, Rb = lay_all(C1 + 0.2, 77.5, 0, False)
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], edge='kerb')
    r = kicker(h, F, 34.6, 2.4, 0.42, 3.0, z=float(wave(34.6)), left='kerb', right='kerb')
    boost(w, h, a, 31.0, 9.5)
    G = 83.6
    cup = (0.9, G + 0.7)
    body = shapely.union_all([translate(egg(5.6, 6.2, k=0.03), 0, G), rect(-wide / 2, 77.5, wide / 2, G)])
    zg = scoop(0.026, 6.2, (0, -1), -0.10, 0.0, at=(0, G))
    h.patch(F.shape(body), F.height(zg), gates=[b.end], cup=tuple(F(*cup)[:2]), edge='bund', grid=0.55)
    for st in (a, b):
        lines(h, st, dash=None)
    h.ramps, h.canal, h.wave = [r], (C0, C1), wave
    water = F.shape(rect(-7.5, C0 + 0.15, 7.5, C1 - 0.0))
    h.patch(water, F.o[2] - 0.85, 'water', look='none', edge='bare', fillet=0)
    w.lakes.append((water, F.o[2] - 0.85))
    w.carve.append((water, F.o[2] - 1.7))
    h.guide = [h.tee, F(0, 8, wave(8)), F(0, 13, wave(13)), F(0, 19, wave(19)), F(0, 25, wave(25)), F(0, 31, wave(31)), F(0, 34.6, 0.05), F(0, 37.0, 0.5), F(0, 39.4, 0.6), F(0, 43, 0.1), F(0, 48, wave(48)), F(0, 53, wave(53)), F(0, 60, wave(60)), F(0, 66, wave(66)), F(0, 73, wave(73)), F(0.3, 79), F(*cup, -0.1)]
    h.fly = [F(1.8, -4.6, 2.2), F(-4.5, 12, 3.4), F(-6.5, 36, 5.0), F(7.5, 62, 4.6), F(4.5, 78, 2.2)]
    sign_at(h, F(-2.75, 0.55), 0.35)
    return h


# ── 8 太魯閣 ──
def h8(w):
    """貼著懸崖的山路：飛過立霧溪的峽谷，落在台地上；往右鑽過岩洞，再飛過清水斷崖下的海灣"""
    h = Hole(w, '太魯閣', 4, TURF)
    F = Frame(45.0, 20.5, 2.4, turn_to((45.0, 20.5), (46.6, 38)))
    h.F = F
    h.tee = F(0, 0)
    a = road(h, F.pts([(0, 1.1), (0, 4, 0.3), (0, 9, 1.2), (0, 12.6, 1.6)]), 3.0, left='marble', right='marble')
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='marble')
    boost(w, h, a, 9.9, 12.0)
    slope = dict(left='marble', right='marble', look='clay', tint=coat(ROAD, 'clay'), under=('cliff', 0.3))
    r = kicker(h, F, 12.6, 3.4, 0.72, 3.0, z=1.6, after=a, **slope)
    # 對岸的台地：正前方是岩壁，出口在右前方
    T = 31.0
    top = 1.55
    way = [(52.3, 56.0, F.o[2] + top + 0.05), (54.2, 59.2, 3.85), (55.4, 62.6, 3.7), (56.2, 66.2, 3.6)]
    b = road(h, way, 3.4, left='marble', right='marble', step=0.45)
    q = b.start
    yard = shapely.union_all([F.shape(translate(egg(4.9, 7.4, k=0.03), 0, T)), F.shape(rect(-3.4, 22.8, 3.4, T)), Polygon([q[0][:2], q[-1][:2], F(4.6, T - 2)[:2], F(-1.0, T + 6.0)[:2], F(0, T)[:2]]).convex_hull])
    dish = lambda u, v: top + 0.012 * (np.asarray(u, float) ** 2 * 1.2 + (np.asarray(v, float) - T) ** 2 * 0.55)
    gz = np.mean(q[:, 2]) - F.o[2]

    def zy(x, y):
        """往出口的地方慢慢變平"""
        u, v = F.back(x, y)
        d = np.hypot(np.asarray(x) - q[len(q) // 2][0], np.asarray(y) - q[len(q) // 2][1])
        k = smooth(1.8, 4.6, d)
        return F.o[2] + dish(u, v) * k + gz * (1 - k)
    h.patch(yard, zy, gates=[b.start], edge=lambda x, y: 'flush' if F.back(x, y)[1] < 23.4 else 'cliff' if F.back(x, y)[1] > T + 2.5 else 'marble', grid=0.6)
    E = Frame(*way[-1], turn_to(way[-2], way[-1]))
    boost(w, h, b, Along(b).long - 1.5, 10.6)
    r2 = kicker(h, E, 0.0, 3.0, 0.62, 3.4, after=b, **slope)
    low = 1.05 - E.o[2]
    C = 17.6
    cup = (-0.7, C + 0.6)
    body = shapely.union_all([translate(egg(5.2, 6.4, k=0.03), 0, C), Polygon([(-3.8, 7.6), (3.8, 7.6), (4.8, C - 2), (-4.8, C - 2)])])
    bowl = scoop(0.027, 1, None, low, at=(0, C), stretch=1.2)
    zf = lambda u, v: np.where(np.asarray(v) < C, np.minimum(bowl(u, v), low + 0.40 + 0.02 * np.asarray(u) ** 2), bowl(u, v))
    h.patch(E.shape(body), E.height(zf), cup=tuple(E(*cup)[:2]), edge='marble', grid=0.6)
    h.E, h.ramps, h.bend, h.yard = E, [r, r2], b, yard
    mid = [e + Z * 0.05 for e in Along(b).mid]
    h.guide = [h.tee, F(0, 7, 0.9), F(0, 12.6, 1.6), F(0, 16, 2.4), F(0, 20.5, 3.1), F(0, 26.0, 1.9), F(0.4, T, top), *[mid[i] for i in np.linspace(0, len(mid) - 1, 7).round().astype(int)], E(0, 3.0, 0.65), E(0, 7, 1.0), E(0, 12.0, low + 0.5), E(*cup, low)]
    h.fly = [F(1.8, -4.8, 2.6), F(1.5, 12, 5.4), V(61, 50, 9.0), E(8.5, 2, 4.4), E(4.5, 11, 1.6)]
    sign_at(h, F(-2.6, 1.5), 0.3)
    return h


# ── 9 雪隧 ──
def h9(w):
    """從宜蘭鑽進雪山隧道，出來就是跳台：飛過台北的屋頂，回到 101 腳下"""
    h = Hole(w, '雪隧', 3, TURF)
    F = Frame(66.2, 87.0, 0.95, turn_to((66.2, 87.0), (65.4, 92)))
    h.F = F
    h.tee = F(0, 0)
    C, R = V(38.5, 99.8), 4.4
    out = unit(V(52.4, 110.4) - (C + V(-2.2, 4.0)))
    a0, a1 = -np.pi / 2, -np.pi / 2 - (np.pi - np.arctan2(out[1], out[0]))
    turn = [(C[0] + R * np.cos(q), C[1] + R * np.sin(q)) for q in np.linspace(a0, a1, 9)]
    way = [F(0, 1.1), (65.2, 91.6, 0.95), (63.2, 94.6, 1.0), (59.0, 95.7, 1.15), (53, 95.6, 1.7), (47, 95.4, 2.3), (42, 95.4, 2.8)]
    zs = np.linspace(3.0, 3.7, 9)
    way += [(x, y, z) for (x, y), z in zip(turn, zs)]
    end = V(*turn[-1], 3.7) + V(*out, 0) * 2.0
    way.append(tuple(end))
    al = None
    N = 13
    ang = np.radians(np.linspace(-78, 78, N))
    r_ = 1.75

    def section(_, t):
        """路面慢慢變成圓的隧道底，出口前再變平"""
        k = smooth(0.10, 0.20, t) * (1 - smooth(0.925, 0.99, t))
        return r_ * np.sin(ang) * k + np.linspace(-1.6, 1.6, N) * (1 - k), r_ * (1 - np.cos(ang)) * k * 0.92
    a = h.strip(way, 3.2, 'stone', section=section, look='clay', tint=coat(ROAD, 'clay'), left=lambda t: 'kerb' if t < 0.17 else 'bore' if t < 0.93 else 'mouth', right=lambda t: 'kerb' if t < 0.17 else 'bore' if t < 0.93 else 'mouth', step=0.5)
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='kerb')
    al = Along(a)
    for f, lim in ((0.215, 11.0), (0.46, 10.6), (0.66, 10.0), (0.955, 10.5)):
        boost(w, h, a, al.long * f, lim, wide=1.75, high=1.7)
    E = Frame(*end, turn_to((0, 0), out))
    h.E, h.tube = E, a
    r = kicker(h, E, 0.0, 3.2, 0.62, 3.2, section=lambda q, t: (np.linspace(-1.6, 1.6, N), np.zeros(N)), after=a, left='cut', right='cut', look='clay', tint=coat(ROAD, 'clay'), under=('clay', 0.3))
    low = 1.0 - E.o[2]
    G = 17.4
    cup = (0.6, G + 0.4)
    body = shapely.union_all([translate(egg(5.2, 5.8, k=0.0), 0, G), Polygon([(-3.8, 9.0), (3.8, 9.0), (4.8, 15.6), (-4.8, 15.6)])])
    bowl = scoop(0.03, 1, None, low, at=(0, G), stretch=1.05)
    zf = lambda u, v: np.where(np.asarray(v) < G, np.minimum(bowl(u, v), low + 0.40 + 0.02 * np.asarray(u) ** 2), bowl(u, v))
    h.patch(E.shape(body), E.height(zf), cup=tuple(E(*cup)[:2]), edge=lambda x, y: 'planter' if E.back(x, y)[1] > G + 1 else 'kerb', grid=0.6)
    h.ramps = [r]
    mid = [q + Z * 0.05 for q in al.mid]
    h.guide = [h.tee, *[mid[i] for i in np.linspace(3, len(mid) - 1, 18).round().astype(int)], E(0, 3.2, 0.7), E(0, 7.5, 1.0), E(0, 12.4, low + 0.7), E(*cup, low)]
    h.fly = [F(1.6, -4.6, 2.4), V(61, 85.5, 8.0), V(48, 89, 10), E(7, 2, 4.0), E(4.5, 12, 1.2)]
    sign_at(h, F(2.75, 2.2), -0.35)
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
    part, top = m.flat(L, D, floors, seed, plain=plain, **k)
    w.add(part.put((x, y, z + 0.04), yaw))
    if w.lanes.distance(foot) < 7:
        w.bodies.append(np.array([(a, b, c) for c in (z - 1, z + top + 0.2) for a, b in q[:4]] + [((q[0] + q[3]) / 2)[:2].tolist() + [z + top + 0.21], ((q[1] + q[2]) / 2)[:2].tolist() + [z + top + 0.21]]))
    return True


# ── 第 1 洞的佈景 ──


def town1(w, h):
    """台北：101、公寓、機車和計程車，旁邊是夜市和桃園機場"""
    w.taken.append(Point(TOWER[0], TOWER[1]).buffer(3.6))
    loop = street(w, [(22.6, 119.6), (25.6, 117.75), (30.0, 117.62), (34.4, 117.62), (36.0, 119.0), (36.05, 122.0), (35.9, 125.4), (33.8, 127.2), (28.6, 126.8), (24.2, 125.2), (22.2, 122.4)], 1.7, True)
    ring = street(w, [(35.0, 127.0), (38.4, 127.75), (43.0, 126.9), (48.4, 126.5), (52.0, 124.4), (53.3, 121.0), (54.4, 118.3), (58.0, 118.0), (61.5, 118.6), (62.6, 120.8), (61.6, 124.0), (57.6, 125.0), (53.4, 123.8)], 1.5, mark=False)
    al = Along(h.slide)

    def make():
        w.add(m.tower101().put((TOWER[0], TOWER[1], CITY_Z)))
        # 滑梯的支架：從塔身伸出來托著
        for s in np.arange(6.0, al.long - 6.5, 2.55):
            c = al(0, s) - Z * 0.10
            o = V(TOWER[0], TOWER[1], c[2])
            if np.hypot(*(c - o)[:2]) > 5.4:
                continue
            d = unit((o - c) * [1, 1, 0])
            i = o - d * 2.0 - Z * 0.75
            w.add(tube(np.array([i, c + d * 0.55 - Z * 0.32, c]), [0.10, 0.085, 0.06], 7, 'gloss', coat('#c9cfd1', 'gloss'), caps='gloss').on_vertices())
            t = al.way(s)
            a = np.linspace(-2.3, 1.0, 13)
            x = unit(np.cross(t, Z))
            arc = c + Z * 1.0 + x * np.sin(a)[:, None] * 1.0 - Z * np.cos(a)[:, None] * 1.0
            w.add(tube(arc, 0.045, 6, 'gloss', coat('#c9cfd1', 'gloss'), caps='gloss').on_vertices())
        # 發球台在頂樓
        base = CITY_Z + 0.02
        roof, top = m.flat(4.1, 4.9, 10, 11, H=1.012, wall='#d9b79a', roof='none', open_=('x+',), signed=True)
        w.add(roof.put((ROOF_X - 0.8, h.tee[1], h.tee[2] - 0.17 - top)))
        foot = rect(ROOF_X - 3.0, h.tee[1] - 2.6, ROOF_X + 1.4, h.tee[1] + 2.6)
        w.taken.append(foot)
        if h.tee[2] - 0.17 - top > base:
            w.add(box((ROOF_X - 2.9, h.tee[1] - 2.5, base - 0.6), (ROOF_X + 1.3, h.tee[1] + 2.5, h.tee[2] - 0.17 - top + 0.01), 'clay', coat('#b9b2a4', 'clay'), 0.03))
        for x, y, s in ((-2.35, 1.9, 1.0), (-1.75, 1.95, 1.0), (-2.35, -1.95, 0.9)):
            w.add(m.tank(s).put((ROOF_X + x, h.tee[1] + y, h.tee[2] - 0.17)))
        for i, (x, y) in enumerate(((-1.6, -2.05), (-1.1, -2.1), (-0.5, -2.05), (-0.75, 2.1), (-0.3, 2.12))):
            w.add(town.pot(0.55, i, ('#a5523a', '#3f6f8a', '#c9b89a')[i % 3]).on_vertices().put((ROOF_X + x, h.tee[1] + y, h.tee[2] - 0.17), i))
        lines_ = [V(ROOF_X + q, h.tee[1] - 2.22, h.tee[2] + 1.15) for q in (-1.9, 1.0)]      # 在旁邊，不擋鏡頭
        w.add(m.rod(lines_[0] - Z * 1.3, lines_[0] + Z * 0.05, 0.02, '#8d979b').on_vertices(), m.rod(lines_[1] - Z * 1.3, lines_[1] + Z * 0.05, 0.02, '#8d979b').on_vertices(), tube(np.linspace(*lines_, 9) - Z * 0.06 * np.sin(np.linspace(0, np.pi, 9))[:, None], 0.008, 4, 'painted', coat(INK), caps=None).on_vertices())
        for i, c in enumerate(('#f4f1e8', '#6fa3c4', '#d98a8a', '#e8c86a', '#f4f1e8', '#5f8f72')):
            o = lines_[0] + (lines_[1] - lines_[0]) * (0.12 + 0.15 * i) - Z * 0.05
            q = np.array([[(u, 0.03 * np.sin(j + i) * k, -k * (0.5 if i % 2 else 0.38)) for j, u in enumerate(np.linspace(-0.16, 0.16, 4))] for k in np.linspace(0, 1, 4)]) + o
            w.add(both_sides(surface(q, 'cloth', tint=coat(c, 'cloth')), 0.85, 0.004).on_vertices())
        # 夜市：第一洞的果嶺旁邊
        G = h.G
        for i, (a, c, t) in enumerate(((-150, RED, '蚵仔煎'), (-128, TEAL, '珍珠奶茶'), (-106, '#e2622a', '雞排'), (-84, '#2f6fa8', '臭豆腐'), (-62, RED, '刨冰'))):
            a = np.radians(a)
            q = G(0, 0) + V(np.cos(a) * 7.35, np.sin(a) * 6.75, 0)
            foot = Point(q[0], q[1]).buffer(0.9)
            if built(w, foot, 0) and w.lanes.distance(Point(q[0], q[1])) > 0.65:
                w.taken.append(foot)
                w.add(stall(c, t, i).put((q[0], q[1], float(w.height(q[0], q[1])) + 0.02), turn_to(q, G(0, 0)) + np.pi))
        a, b = G(-6.9, -3.4, 2.7), G(6.4, -4.4, 2.7)
        w.taken.append(LineString([a[:2], b[:2]]).buffer(0.1))
        # 街屋
        pack(w, [(40.0, 111.55), (24.6, 111.35)], 1, 5, (2, 3), 0.0, keep=0.45)
        pack(w, [(24.6, 108.4), (33.0, 108.6)], -1, 6, (3, 4), 0.0, True, keep=0.8)
        pack(w, loop, side_of(loop, (29, 122)), 7, (2, 5), 1.15, closed=True, deep=(2.3, 1.9, 1.5))
        pack(w, loop, -side_of(loop, (29, 122)), 8, (3, 6), 1.15, True, closed=True, deep=(2.4, 2.0))
        pack(w, ring, side_of(ring, (46, 131)), 9, (3, 6), 1.05, True)
        pack(w, ring, -side_of(ring, (46, 131)), 10, (2, 5), 1.05, True)
        for x, y, a, b, q, s in ((33.0, 129.9, 1.1, 0.9, 6.6, 4), (39.6, 130.6, 1.2, 1.1, 8.0, 1), (45.2, 129.6, 1.35, 1.1, 9.6, 2), (50.6, 129.2, 1.1, 1.2, 7.0, 3), (65.2, 121.8, 1.2, 1.2, 6.4, 5), (57.8, 121.6, 1.1, 1.1, 8.4, 6)):
            foot = Point(x, y).buffer(1.65)
            if built(w, foot, 0) and w.lanes.distance(foot) > 1 and all(foot.distance(q) > 0 for q in w.streets):
                w.taken.append(foot)
                w.add(m.highrise(a, b, q, s, ('#8fb0b8', '#a9b8a4', '#c2a98f', '#93a5c0', '#a3bcb2', '#c9b08a')[s - 1]).put((x, y, float(w.height(x, y)) - 0.1), 0.2 * s))
        for i, c in enumerate((YELLOW, YELLOW, '#e9e6dc', YELLOW, None)):
            show_only(h, (m.car(c, 'TAXI' if c == YELLOW else None) if c else m.garbage_truck()).turn(np.pi / 2).move(0.40, 0, 0.02), (0, 0, 0), [(28.5, 122, 1.8)], kind='track', track=np.array(loop)[::2], period=30.0, phase=i / 5 + 0.03 * (i % 2))
            if not c:
                w.marks.append(dict(kind='beat', at=V(0.40, 0, 1.0), hole=0, mover=len(h.movers) - 1, size=4.0, beat=('elise', 21.0, 0.7, 0.6)))
        for i, (c, r) in enumerate(((RED, TEAL), ('#e9e6dc', '#d98a3a'), ('#2f6fa8', '#c8372b'))):
            show_only(h, m.scooter(c, r).turn(np.pi / 2).move(-0.40, 0, 0.02), (0, 0, 0), [(28.5, 122, 1.8)], kind='track', track=np.array(loop)[::-2], period=23.0, phase=i / 3)
        # 人行道：大道兩旁、101 的廣場；停一排機車
        road = shapely.union_all(w.streets)
        walk = shapely.union_all([LineString([(41.5, 114.15), (27, 113.7)]).buffer(3.4, cap_style='flat'), Point(TOWER[0], TOWER[1]).buffer(6.9), LineString([p[:2] for p in loop] + [loop[0][:2]]).buffer(1.5), LineString([p[:2] for p in ring]).buffer(1.3)])
        pave(w, walk.difference(road.buffer(0.17)).difference(w.lanes.buffer(-0.05)).intersection(LAND.buffer(-1.5)), '#d6cfc1')
        for i, x in enumerate(np.arange(27.4, 34.2, 0.42)):
            if i % 7 != 5:
                w.add(m.scooter(('#e9e6dc', RED, '#2b3036', TEAL, '#d9a03a', '#8fa7b5')[(i * 5) % 6]).put((x, 116.33, CITY_Z + 0.04), np.pi / 2 + 0.12 * np.sin(i * 3)))
        # 機場：跑道、塔臺、停著的飛機
        a, b = V(12.0, 118.6, 0), V(19.4, 125.4, 0)
        d = unit(b - a)
        x = V(d[1], -d[0], 0)
        p = np.linspace(a - d * 1.0, b + d * 1.0, 18)
        zz = np.max([w.height(p[:, 0] + x[0] * u, p[:, 1] + x[1] * u) for u in (-1.5, -0.7, 0, 0.7, 1.5)], 0) + 0.06
        p[:, 2] = np.maximum.reduce([zz, np.r_[zz[1:], zz[-1]], np.r_[zz[0], zz[:-1]]])
        s = surface(np.stack([p + x * u for u in (-1.6, 0, 1.6)], 1), 'clay', tint=coat('#6b7074', 'clay'))
        if s.n[:, 2].mean() < 0:
            s.f, s.n = s.f[:, ::-1], -s.n
        w.add(s.on_vertices())
        q = [(p[i] + (p[i + 1] - p[i]) * 0.2, p[i] + (p[i + 1] - p[i]) * 0.8) for i in range(len(p) - 1)]
        w.add(quads([[e - x * 0.06 + Z * 0.015, e + x * 0.06 + Z * 0.015, f + x * 0.06 + Z * 0.015, f - x * 0.06 + Z * 0.015] for e, f in q], WHITE).on_vertices())
        w.taken.append(LineString([a[:2], b[:2]]).buffer(2.0))
        w.add(m.plane().turn(np.arctan2(d[1], d[0])).put(p[4] + Z * 0.86))
        tw = V(20.4, 122.6)
        if shore(tw[:1], tw[1:2])[0] > 1.0:
            tz = float(w.height(*tw))
            w.add(lathe([(0.42, -0.5), (0.36, 2.4), (0.78, 2.7), (0.78, 2.78)], 12, 'gloss', coat('#e9e6dc', 'gloss'), 30).put((*tw, tz)).on_vertices(), lathe([(0.70, 2.78), (0.84, 3.25)], 12, 'gloss', coat('#2f4652', 'gloss'), 30).put((*tw, tz)).on_vertices(), lathe([(0.92, 3.25), (0.92, 3.36), (0.3, 3.5), (0.05, 3.55), (0.03, 4.1), (0, 4.1)], 12, 'gloss', coat('#e9e6dc', 'gloss'), 30).put((*tw, tz)).on_vertices())
            w.taken.append(Point(*tw).buffer(1.0))
        for x in (25.6, 30.2, 34.8):
            w.add(m.lamp_(2.6, 0.7).put((x, 116.45, float(w.height(x, 116.45)))))
        for a in np.radians([20, 60, 100, 140, 165, 330, 355]):
            q = (TOWER[0] + 6.5 * np.cos(a), TOWER[1] + 6.5 * np.sin(a))
            if built(w, Point(*q).buffer(0.4), 0) and w.lanes.distance(Point(*q)) > 1.2:
                w.planted.append(('oak1', *q, a * 3, 0.55))
    w.later.append(make)


# ── 第 2 洞的佈景 ──


def town2(w, h):
    """高鐵：橋墩、旁邊並行的高架軌道、海上的風車、台中的街"""
    F = h.F
    U = 8.1                      # 鐵軌在右手邊（海的那一側）
    V0, V1 = -5.0, 86.0
    line = np.array([F(U, v, 0.25) for v in np.arange(V0, V1 + 0.1, 1.5)])
    river = LineString([F(-9, 26.0)[:2], F(-3, 23.0)[:2], F(4, 24.0)[:2], F(12, 22.5)[:2], F(26, 24.5)[:2]])
    w.carve.append((river.buffer(2.5), -0.75))
    w.clear.append(river.buffer(3.2))
    way = LineString([line[0][:2], line[-1][:2]])
    w.sky.append(way.buffer(2.2))
    w.clear.append(way.buffer(1.9))

    def make():
        w.add(m.viaduct(line))
        near = lambda p: float(w.height(p[0], p[1]))
        for v in np.arange(V0 + 2.0, V1, 6.0):
            p = F(U, v)
            w.add(m.pier(max(F.o[2] - 0.55 - min(near(p), 0.2) + 0.5, 1.6), 2.2).put((p[0], p[1], F.o[2] + 0.25 - 0.81), F.yaw))
            if V0 + 12 < v < V1 - 14:
                w.add(m.mast(2.45, 1.2).turn(np.pi).put(F(U + 1.15, v + 3.0, 0.45), F.yaw))
        for z, u in ((2.42, 0.02), (1.96, 0.0)):
            w.add(tube(np.array([F(U + u, v, 0.25 + z) for v in np.arange(V0 + 10, V1 - 9, 3.0)]), 0.011, 4, 'painted', coat(INK), caps=None).on_vertices())
        for v, back, word in ((V0, 0, '高鐵台北站'), (V1, 1, '高鐵左營站')):
            w.add(m.station(word, 11.0).put(F(U, v, 0.25), F.yaw + np.pi * back))
        for vs, wide in (((0.2, 6.5, 12.6, 18.6), 3.0), ((28.4, 34.4, 40.4, 46.4, 52.4, 57.6), 3.9)):
            for v in vs:
                p = F(0, v)
                w.add(m.pier(max(F.o[2] - 0.5 - min(near(p), 0.2) + 0.5, 1.6), wide).put((p[0], p[1], F.o[2] - (0.62 if v > 55 else 0.44)), F.yaw))
        train = m.bullet(3).turn(np.pi / 2)
        a, b = F(U, V0 + 7.5, 0.25), F(U, V1 - 7.5, 0.25)
        shuttle(h, train.put(a, F.yaw), a, b, 34.0, 0.06, 0.12, [F(U, v, 2.2) for v in (10, 40, 70)])
        w.marks.append(dict(kind='train', at=V(*a) + Z * 0.6, hole=1, mover=len(h.movers) - 1, size=5.0))
        # 風車
        for i, (u, v) in enumerate(((18.5, 8), (21.5, 22), (17.5, 37), (22.0, 52), (17.0, 66))):
            p = F(u, v)
            high = (7.4, 8.4, 7.0, 8.8, 7.6)[i]
            yaw = F.yaw + np.pi / 2 + 0.25
            w.add(m.turbine(high).put((p[0], p[1], 0.0), yaw))
            hub = V(p[0], p[1], high) + V(np.sin(yaw), -np.cos(yaw), 0) * 0.62
            show_only(h, m.blades(3.1).turn(0.7 * i, 1).put(hub, yaw), hub, [hub + V(np.sin(yaw), -np.cos(yaw), 0) * 1.6], kind='spin', axis=(np.sin(yaw), -np.cos(yaw), 0), period=(5.2, 6.1, 4.8, 5.7, 5.4)[i])
            w.marks.append(dict(kind='wheel', at=hub - Z * 2.5, size=6.0))
        # 台中
        pack(w, [F(-6.9, 66)[:2], F(-6.9, 84)[:2]], 1, 21, (3, 5), 0.0)
        pack(w, [F(-11.4, 58)[:2], F(-11.4, 86)[:2]], 1, 22, (4, 6), 0.0, True)
        pack(w, [F(-5.5, 88.0)[:2], F(5.6, 88.0)[:2]], 1, 23, (2, 4), 0.0, True)
        for i, (u, v, q) in enumerate(((-17.6, 64, 7.4), (-17.9, 71, 9.6), (-17.2, 78, 6.6), (-17.5, 84.5, 8.4))):
            p = F(u, v)
            foot = Point(p[0], p[1]).buffer(1.7)
            if built(w, foot, 0) and w.lanes.distance(foot) > 1:
                w.taken.append(foot)
                w.add(m.highrise(1.2, 1.1, q, 30 + i, ('#a3bcb2', '#93a5c0', '#c9b08a', '#8fb0b8')[i]).put((p[0], p[1], near(p) - 0.1), F.yaw + 0.15 * i))
        w.add(m.highway(['台中', '時速 300'], 2.1, '#2a5f98', arrow=False).put(F(-3.4, 30.0, -F.o[2] + near(F(-3.4, 30.0))), F.yaw + 0.25))
        q = F(3.4, 9.5)
        w.add(m.highway(['桃園 12', '台中 137'], 2.2).put((q[0], q[1], near(q)), F.yaw - 0.25))
    w.later.append(make)


# ── 第 3 洞的佈景 ──


def town3(w, h):
    """日月潭：碼頭、遊艇、島上的大樹和小廟、山上的塔"""
    F, J = h.F, h.J
    bank(w, h.lake, LAKE, 1.1)

    def make():
        w.add(rig.pool(h.lake.buffer(0.25), LAKE + 0.0, '#2f8f86', 0.55, 0.9, foam=0.55))
        rig.piles(w, [F(u, v)[:2] for v in (0.6, 3.6, 6.6, 9.4) for u in (-1.35, 1.35)], F.o[2] - 0.08, 0.11, '#a08868')
        rig.piles(w, [J(u, v)[:2] for v in (6.4, 7.9) for u in (-1.35, 1.35)], F.o[2] + 0.12, 0.10, '#a08868')
        # 島上：靠邊的大樹和小廟，不擋路
        p = J(3.9, 1.6)
        w.add(town.tree(3.9, 12, '#7fa84a', 1.0, 8).put((p[0], p[1], F.o[2] + 0.02)))
        rig.hull(h.solid, np.array([(p[0] + 0.24 * np.cos(a), p[1] + 0.24 * np.sin(a), F.o[2] + z) for a in np.arange(8) * np.pi / 4 for z in (-0.2, 1.4)]), 'wood')
        # 遊艇
        for i, (u, v, a, c) in enumerate(((-7.5, 6.0, 0.4, '#f4f1e8'), (6.6, 12.5, 1.1, '#c8372b'))):
            q = F(u, v)
            if h.lake.buffer(-1.6).contains(Point(q[0], q[1])):
                w.add(launch(c).put((q[0], q[1], LAKE + 0.02), F.yaw + a))
        a, b = J(-7.2, 2.0), F(-7.8, 12.5)
        boat = launch('#2f6fa8')
        if h.lake.buffer(-1.0).contains(LineString([a[:2], b[:2]])):
            shuttle(h, boat.put((a[0], a[1], LAKE + 0.02), turn_to(a, b) + np.pi / 2), (a[0], a[1], LAKE + 0.02), (b[0], b[1], LAKE + 0.02), 38.0, 0.12, 0.3)
        # 慈恩塔
        q = J(8.6, 25.5)
        w.add(m.tower7(1.15, 8, 7, '#c9542f', '#efe3cc').put((q[0], q[1], float(w.height(q[0], q[1])) + 0.05), 0.2))
        w.taken.append(Point(q[0], q[1]).buffer(2.4))
        rig.puff(w, F(0, 16, 0.1), 'Smoke', (0.10, 0.05, 0.05), (9, 9, 0.1), 0.06, 1.7, 7.0, ('#f4fbfa',), 0.9, 0.10, 0.0, 5)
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


def town4(w, h):
    """阿里山：神木、柳杉林、小火車、雲海；山腳下是台南的赤崁樓"""
    M, E = h.M, h.E
    a, b = h.runs
    gate = b.start
    mid = gate.mean(0)
    d = unit((b.rings[2].mean(0) - b.rings[0].mean(0)) * [1, 1, 0])
    yaw = turn_to((0, 0), d)
    tree = mid + d * 1.9
    # 樹洞兩邊的樹腳：球撞得到
    T = Frame(tree[0], tree[1], mid[2] - 0.12, yaw)
    for s in (-1, 1):
        rig.prism(h.solid, np.array([T(s * q[0], q[1]) for q in ((1.95, -2.3), (3.6, -1.9), (3.7, 1.9), (1.95, 2.3))]), T.o[2] - 0.5, T.o[2] + 3.4, 'wood')
    rig.prism(h.solid, np.array([T(u, v) for u, v in ((-3.2, -2.4), (3.2, -2.4), (3.2, 2.4), (-3.2, 2.4))]), T.o[2] + 2.35, T.o[2] + 4.4, 'wood')
    h.T = T
    w.pad(h.tee[0] + 3.0, h.tee[1] + 1.7, 5.0, 14.7)
    # 小火車：一座木橋橫過上半段的球道，兩頭都鑽進山裡
    al = Along(a)
    c = al(0, al.long * 0.44)
    x = unit(np.cross(al.way(al.long * 0.44), Z))
    high = c[2] + 2.65
    h.rail_z = high
    p0, p1 = c - x * 13.0, c + x * 13.0
    p0[2] = p1[2] = high
    if p0[1] > p1[1]:
        p0, p1 = p1, p0
    w.sky.append(LineString([p0[:2], p1[:2]]).buffer(1.6))
    w.clear.append(LineString([p0[:2], p1[:2]]).buffer(1.1))

    def make():
        w.add(kit.thin(m.hollow_tree(), 0.62).put((tree[0], tree[1], T.o[2] + 0.02), yaw))
        w.taken.append(Point(tree[0], tree[1]).buffer(4.2))
        w.add(m.track_(p0, p1))
        k = Frame(*p0, turn_to(p0, p1))
        long = np.linalg.norm(p1 - p0)
        g = [m.bricks([((s * 0.34 - 0.09, 0, -0.40), (s * 0.34 + 0.09, long, -0.13)) for s in (-1, 1)], '#8f6f55', 'wood')]
        g.append(m.bricks([((s * 0.72 - 0.03, 0, 0.36), (s * 0.72 + 0.03, long, 0.42)) for s in (-1, 1)], '#8f6f55', 'wood'))
        for v in np.arange(0.4, long, 1.3):
            for s in (-1, 1):
                g.append(m.bricks([((s * 0.72 - 0.035, v - 0.035, -0.16), (s * 0.72 + 0.035, v + 0.035, 0.40))], '#8f6f55', 'wood'))
        w.add(join(g).turn(k.yaw).move(*p0).on_vertices())
        for v in np.arange(1.2, long, 2.6):
            q = k(0, v, -0.40)
            z = float(w.height(q[0], q[1]))
            if z > q[2] - 0.5 or w.lanes.distance(Point(q[0], q[1])) < 0.75:
                continue
            for s in (-1, 1):
                w.add(kit.beam(k(s * 0.42, v, -0.40), k(s * (0.42 + 0.10 * (q[2] - z)), v, z - F0(h) - 0.4), 0.15, 0.15, base='#8f6f55', seed=int(v * 7), up=(1, 0, 0)).on_vertices())
            w.add(kit.beam(k(-0.55, v, -0.40 - 0.5 * (q[2] - z)), k(0.55, v, -0.40 - 0.5 * (q[2] - z)), 0.10, 0.12, base='#8f6f55', seed=3).on_vertices())
        t = m.little_train(2).turn(np.pi / 2)
        shuttle(h, t.put(k(0, 1.0), k.yaw), k(0, 1.0), k(0, long - 1.0), 26.0, 0.14, 0.0, [k(0, v, 1.8) for v in (4, 13, 22)])
        w.marks.append(dict(kind='train', at=k(0, 1.0, 0.6), hole=3, mover=len(h.movers) - 1, size=2.4, beat=('toot', 13.0, 0.03, 0.55)))
        # 祝山車站
        q = h.F(3.6, 3.0)
        z = float(w.height(q[0], q[1]))
        if w.lanes.distance(Point(q[0], q[1])) > 2.4:
            w.add(town.house(4.0, 2.4, (1.55,), 9, 'gable', '#6f7f6a', 'plaster', '#c9a77a', '#6d5140', '#8a5a3c', 0.35, lanterns=0).on_vertices().put((q[0], q[1], z), h.F.yaw + np.pi))
        w.taken.append(Point(q[0], q[1]).buffer(2.8))
        # 台南
        q = (-43.6, -42.6)
        z = float(np.min(w.height(q[0] + np.array([-2, 2, 2, -2]), q[1] + np.array([-2, -2, 2, 2]))))
        w.add(m.fort().put((q[0], q[1], z + 0.05), -np.pi / 2 - 0.2))
        w.taken.append(Point(*q).buffer(4.3))
        pack(w, [E(7.0, 27.0)[:2], E(7.0, 9.0)[:2]], side_of([E(7.0, 27.0), E(7.0, 20.0), E(7.0, 9.0)], E(12, 18)[:2]), 41, (2, 3), 0.0)
        pack(w, [E(-7.4, 6.0)[:2], E(-7.4, 24.0)[:2]], side_of([E(-7.4, 6.0), E(-7.4, 12.0), E(-7.4, 24.0)], E(-12, 14)[:2]), 42, (2, 4), 0.0, True)
        for i, (x, y, r, q) in enumerate(((-66.0, -36.0, 2.3, 2.5), (-63.0, -31.6, 1.7, 1.8), (-66.4, -30.6, 1.3, 1.3))):
            if shore(np.array([x]), np.array([y]))[0] > r * 0.6:
                w.add(m.salt(r, q, i).put((x, y, float(w.height(x, y)))))
                w.taken.append(Point(x, y).buffer(r + 0.3))
    w.later.append(make)


def F0(h):
    """軌道座標的高度原點（柱子要立到地上）"""
    return h.rail_z


def bank(w, lake, z, wide=1.3):
    """水池的岸：沿著邊邊的地至少跟水面一樣高"""
    ring = lake.buffer(0.7).exterior
    w.beds.append((lake.buffer(wide).difference(lake.buffer(0.10)), np.array([(*q, z + 0.16) for q in shapely.segmentize(ring, 1.0).coords])))


def town5(w, h):
    """龍虎塔：龍喉、虎口、兩座七層塔、荷花，遠一點是高雄港"""
    F = h.F
    bank(w, h.pond, POND)
    v0 = h.mouth_v
    # 頭的兩側和上面擋得住球
    for s, _ in ((1, 'd'), (-1, 't')):
        for a, b in ((-2.6, -1.56), (1.56, 2.6)):
            rig.prism(h.solid, np.array([F(s * h.D + a, v0 - 1.3), F(s * h.D + b, v0 - 1.3), F(s * h.D + b, v0 + 1.5), F(s * h.D + a, v0 + 1.5)]), F.o[2] - 0.4, F.o[2] + 3.6, 'rail')
        rig.prism(h.solid, np.array([F(s * h.D - 2.4, v0 + 1.2), F(s * h.D + 2.4, v0 + 1.2), F(s * h.D + 2.4, v0 + 1.6), F(s * h.D - 2.4, v0 + 1.6)]), F.o[2] - 0.4, F.o[2] + 3.6, 'rail')
        rig.prism(h.solid, np.array([F(s * h.D - 1.9, v0 - 1.6), F(s * h.D + 1.9, v0 - 1.6), F(s * h.D + 1.9, v0 + 1.6), F(s * h.D - 1.9, v0 + 1.6)]), F.o[2] + 1.75, F.o[2] + 3.6, 'rail')

    def make():
        w.add(rig.pool(h.pond.buffer(0.25), POND, '#3f8f7c', 0.5, 0.8, foam=0.55))
        for s, head, kind in ((1, m.dragon(), 'dragon'), (-1, m.tiger(), 'tiger')):
            o = F(s * h.D, v0)
            w.add(head.put((o[0], o[1], F.o[2] - 0.02), F.yaw))
            t = F(s * (h.D + 0.5), v0 + 7.2)
            pts = [F(s * h.D, v0 + 1.7, 1.35), F(s * h.D, v0 + 3.4, 1.25), F(s * (h.D + 0.2), v0 + 5.2, 1.15), F(s * (h.D + 0.5), v0 + 6.6, 1.15)]
            w.add(m.beast(pts, (1.55, 1.42, 1.25, 1.15), kind))
            # 尾巴從塔後面翹起來
            pts = [F(s * (h.D + 0.7), v0 + 8.4, 0.9), F(s * (h.D + 1.8), v0 + 10.4, 0.9), F(s * (h.D + 3.4), v0 + 10.6, 1.7), F(s * (h.D + 4.0), v0 + 9.4, 3.0), F(s * (h.D + 3.3), v0 + 8.8, 4.1)]
            w.add(m.beast(pts, (0.95, 0.75, 0.52, 0.34, 0.10), kind))
            w.add(m.tower7(1.62, 8, 3 + s).put((t[0], t[1], POND + 0.35), F.yaw + np.pi / 8))
        # 橋墩
        for u, v in ((h.D, 5.6), (h.D + 1.2, 9.0), (h.D - 0.7, 12.4), (h.D, 16.4)):
            for e in (-1.1, 1.1):
                q = F(u + e, v)
                w.add(m.rod((q[0], q[1], POND - 1.3), (q[0], q[1], F.o[2] - 0.05), 0.14, '#cfc3ad', 'clay', 9).on_vertices())
        inner = h.pond.buffer(-2.6).difference(F.shape(shapely.union_all([rect(-7, 16, 7, 40), rect(1.0, 0, 8, 20)])))
        rng = np.random.default_rng(4)
        x0, y0, x1, y1 = inner.bounds
        done = []
        for i in range(400):
            q = rng.uniform((x0, y0), (x1, y1))
            if inner.contains(Point(*q)) and all(np.hypot(*(q - e)) > 4.2 for e in done):
                done.append(q)
                w.add(m.pads(9, (0.32, 0.60), i, 1.8).put((*q, POND + 0.02), rng.uniform(0, 6)))
            if len(done) > 6:
                break
        q = F(-11.5, 14.8)
        if h.pond.contains(Point(q[0], q[1])):
            w.add(town.pavilion(1.0, 1.5, 6, '#e08a2e', 4, False, False).put((q[0], q[1], POND + 0.4), 0.3), m.drum((q[0], q[1], POND - 1.2), 1.35, 1.62, '#d9d2c2', 'clay', 20).on_vertices())
        pack(w, [(-35.6, -44.0), (-33.4, -58.0)], side_of([(-35.6, -44.0), (-34.5, -51), (-33.4, -58.0)], (-30, -50)), 51, (3, 5), 0.0)
        pack(w, [(-32.0, -43.0), (-29.6, -60.0)], side_of([(-32.0, -43.0), (-31, -51), (-29.6, -60.0)], (-25, -50)), 52, (3, 6), 0.4, True)
        for i, (x, y, q) in enumerate(((-26.0, -62.0, 8.4), (-25.2, -67.6, 10.4), (-25.6, -73.6, 7.4))):
            foot = Point(x, y).buffer(1.9)
            if built(w, foot) and w.lanes.distance(foot) > 1:
                w.taken.append(foot)
                w.add(m.highrise(1.25, 1.15, q, 60 + i, ('#93a5c0', '#8fb0b8', '#c2a98f')[i]).put((x, y, float(w.height(x, y)) - 0.1), 0.3 * i))
        w.add(m.ship(8.0, '#b5402c', 1).put((-72.0, -80.0, 0.0), 1.9), m.ship(6.6, '#2f6fa8', 5).put((-80.0, -64.0, 0.0), 1.4))
    w.later.append(make)


def town6(w, h):
    """墾丁：落山風、船帆石、燈塔、沙灘傘和椰子樹"""
    F = h.F

    def make():
        q = F(3.6, 70.0)
        q = F(0.4, 69.2)
        z = max(float(w.height(q[0], q[1])), 0.7)
        w.add(m.lighthouse(6.4).put((q[0], q[1], z), F.yaw), m.rampart(2.9, 0.85, (-0.5, 0.5)).put((q[0], q[1], z), F.yaw))
        w.taken.append(Point(q[0], q[1]).buffer(3.4))
        w.marks.append(dict(kind='motor', at=F(0, 28.0, 2.4), size=6.0))     # 托著球的那陣風
        r = F(-9.5, 29.0)
        w.add(m.sail_rock().put((r[0], r[1], 0.0), 0.6))
        r = F(-13.2, 34.5)
        w.add(m.sail_rock(9).scale(0.45).put((r[0], r[1], 0.0), 2.1))
        for i, (u, v, c) in enumerate(((8.6, 26, RED), (10.8, 31, YELLOW), (-15.0, 24, TEAL), (13.5, 24, '#e2622a'), (7.6, 34, '#2f6fa8'))):
            s = F(u, v)
            if shore(np.array([s[0]]), np.array([s[1]]))[0] < -1.2:
                b = m.sailboard(c, i).put((s[0], s[1], 0.02), 0.6 * i)
                shuttle(h, b, (s[0], s[1], 0.02), (s[0] + 2.4 * np.cos(i), s[1] + 2.4 * np.sin(i), 0.02), 17.0 + 2 * i, 0.02, 0.2 * i, [(s[0], s[1], 1.6)])
        for i, (u, v, c) in enumerate(((-6.4, 41.5, RED), (-6.6, 45.0, '#2f6fa8'), (6.6, 44.0, YELLOW))):
            s = F(u, v)
            if float(w.height(s[0], s[1])) > 0.12:
                w.add(m.parasol(c).put((s[0], s[1], float(w.height(s[0], s[1]))), F.yaw + 0.5 * i))
        # 風
        way = F.way(0, 3.4, 2.4)
        for v in (20.0, 26.0, 32.0):
            rig.puff(w, F(0, v, 1.2), 'Streak', tuple(way * 1.6), (3.6, 2.4, 2.4), 0.35, 1.7, 1.1, ('#ffffff', '#e6f5fb'), 1.0, 0.42, 0.0, 15)
        for i, (u, v) in enumerate(((3.6, 1.6), (-3.4, 6.0), (3.4, 11.5), (-3.3, 13.8))):
            s = F(u, v)
            z = float(w.height(s[0], s[1]))
            if z > 0.5:
                w.add(windsock(('#e2622a', '#c8372b')[i % 2]).put((s[0], s[1], z), F.yaw))
        x, y = F(-7.2, 50.5)[:2]
        if shore(np.array([x]), np.array([y]))[0] > 0.8:
            w.add(m.highway(['鵝鑾鼻', '台灣最南點'], 2.2, '#2a5f98', arrow=False).put((x, y, max(float(w.height(x, y)), 0.3)), F.yaw + 0.3))
    w.later.append(make)


def windsock(color):
    """風向袋：往 +y 飄"""
    g = [m.rod((0, 0, -0.3), (0, 0, 1.9), 0.024, '#e9e6dc', 'gloss')]
    a = np.linspace(0, 2 * np.pi, 13)
    c = np.array([(0, 0.05, 1.82), (0, 0.35, 1.84), (0, 0.65, 1.80), (0, 0.95, 1.72), (0, 1.2, 1.62)])
    r = (0.15, 0.135, 0.115, 0.09, 0.065)
    p = np.stack([np.column_stack([np.cos(a) * q, np.full(13, o[1]), o[2] + np.sin(a) * q]) for o, q in zip(c, r)])
    g.append(both_sides(m.shell(p, lambda i, j: color if i % 2 == 0 else WHITE, 'cloth'), 0.8, 0.004))
    return join(g).on_vertices()


def town7(w, h):
    """縱谷：兩旁都是金黃的稻子，路的盡頭一棵大樹，天上有熱氣球"""
    F = h.F
    C0, C1 = h.canal
    w.fields.append((F.shape(shapely.union_all([rect(-13.5, -3.0, 13.5, C0 - 0.6), rect(-13.5, C1 + 0.6, 13.5, 92.0)])), F.yaw, 'gold'))

    def make():
        zc = F.o[2] - 0.85
        E1 = 15.0 + max(0.0, F.shape(LineString([(15, C0 + 1.7), (40, C0 + 1.7)])).intersection(LAND).length) + 0.4
        water = F.shape(rect(-15.0, C0 + 0.12, E1, C1 - 0.02))
        w.add(rig.pool(water, zc, '#4f9a94', 0.5, 0.8, flow=0.35))
        # 水圳的兩岸
        for v, s in ((C0 + 0.12, -1), (C1 - 0.02, 1)):
            p = np.array([F(u, v) for u in np.linspace(-15, E1, 34)])
            g = surface(np.stack([p + Z * (zc - F.o[2] - 0.5), p + Z * -0.12], 1), 'cobble', tint=V(1.5, 1.45, 1.35))
            if (g.n @ F.way(0, -s)).mean() < 0:
                g.f, g.n = g.f[:, ::-1], -g.n
            w.add(g.on_vertices())
            q = np.array([F(u, v) for u in np.linspace(-15, E1, 34)]) + Z * -0.06
            w.add(m.up_side(surface(np.stack([q - F.way(0, 0.02), q + F.way(0, 0.34 * s)], 1), 'cobble', tint=V(1.7, 1.65, 1.5))).on_vertices())
        u = np.linspace(-4.3, 4.3, 24)
        top = -0.10 * smooth(0, 1, (np.abs(u) - 1.8) / 2.4) - 0.004
        g = surface(np.array([[F(a, C1 + 0.195, e), F(a, C1 + 0.195, -0.6)] for a, e in zip(u, top)]), 'cobble', tint=V(1.6, 1.55, 1.42))
        if (g.n @ F.way(0, -1)).mean() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        w.add(g.on_vertices())
        q = F(-0.6, 92.4)
        z = float(w.height(q[0], q[1]))
        w.add(m.big_tree().put((q[0], q[1], z)))
        w.taken.append(Point(q[0], q[1]).buffer(3.0))
        for i, (u, v, z0, up, c, s) in enumerate(((-15, 22, 8.5, 2.2, RED, 1.5), (17, 44, 10.5, 2.6, '#f3b62b', 1.7), (-19, 58, 12.0, 2.0, '#2f7d4f', 1.4), (19, 70, 9.0, 2.4, '#2f6fa8', 1.35), (12, 12, 12.5, 1.8, '#e2622a', 1.2))):
            o = F(u, v, z0)
            show_only(h, toys_models.balloon(c, s, i).put(o, i), o, [o - Z * 3.5 * s], kind='slide', **{'from': (0, 0, 0)}, to=(0.8 * np.cos(i), 0.8 * np.sin(i), up), period=19.0 + 3 * i, phase=0.23 * i)
        for i, (u, v, e) in enumerate(((5.4, 20.0, 1), (-5.3, 49.0, -1), (5.3, 61.0, 1), (-5.4, 11.0, -1))):
            o = F(u, v)
            w.add(m.scarecrow(i).put((o[0], o[1], float(w.height(o[0], o[1])) + 0.05), F.yaw + e * 1.4))
        o = F(-5.6, 28.0)
        w.add(m.tractor().put((o[0], o[1], float(w.height(o[0], o[1])) + 0.05), F.yaw + np.pi / 2))
        w.taken.append(Point(o[0], o[1]).buffer(1.0))
        q = F(-5.5, 8.5)
        w.add(m.highway(['伯朗大道', '前方連續起伏'], 2.4, '#7a4f2a', arrow=False).put((q[0], q[1], float(w.height(q[0], q[1]))), F.yaw + 0.25))
    w.later.append(make)


def town8(w, h):
    """太魯閣：大理石峽谷、立霧溪、長春祠的瀑布、岩洞、清水斷崖"""
    F, E = h.F, h.E
    river = LineString([(70, 36.5), (62, 38.0), (55, 40.5), (47, 40.6), (40, 42.5), (34, 46.0)])
    h.river = river
    w.carve.append((river.buffer(2.7, cap_style='flat'), -0.45))
    w.clear.append(river.buffer(3.6))
    al = Along(h.bend)

    def make():
        shape = river.buffer(3.0, cap_style='flat').intersection(LAND.buffer(0.4))
        g = rig.pool(shape, 0.0, '#7fb8b4', 0.45, 0.7, flow=0.6, foam=0.6)
        beach = LAND.buffer(0.4)
        level = lambda far: np.interp(far, [0, 1.2, 4, 14], [-0.03, 0.012, 0.07, 0.55])          # 離海邊越遠，溪水越高；最外面沉到海面下，才看不到邊
        coast = beach.boundary.distance(shapely.points(g.p[:, :2]))
        g.p[:, 2] = level(coast)
        # 出海口的顏色慢慢換成海水的，接起來才沒有一條線
        deep, k = np.maximum(-w.height(g.p[:, 0], g.p[:, 1]), 0), smooth(1.0, 10.0, coast)
        sea = np.stack([np.interp(deep, [q for q, _ in rig.SEA], [hexa(c)[i] for _, c in rig.SEA]) for i in range(3)], -1)
        g.tint = sea * (1 - k[:, None]) + g.tint * k[:, None]
        g.mix = (1 - smooth(0.0, 0.42, deep)) * (1 - k) + g.mix * k
        g.sway = g.sway * k
        w.add(g)
        # 被水沖下來的大石頭
        rng = np.random.default_rng(8)
        mouth = min(river.project(Point(q)) for q in river.intersection(beach).coords)
        for i in range(10):
            q = river.interpolate(mouth + rng.uniform(-0.8, 4.5))
            x, y, s = q.x + rng.uniform(-0.5, 0.5), q.y + (-1, 1)[i % 2] * rng.uniform(1.2, 3.0), rng.uniform(0.25, 0.7)
            w.add(kit.rock((s * 1.3, s, s * 0.9), 40 + i, tint=V(2.2, 2.15, 2.1), snow=0).put((x, y, 0.05 - s * 0.12), rng.uniform(0, 6.3)))
        w.lakes.append((shape, 0.55))
        ground_ = lambda x, y: float(w.height(x, y))
        # 峽谷兩岸的岩壁
        crags = [(39.6, 35.2, 2.6, 1.9, 6.0, 0.3), (39.4, 48.4, 2.8, 2.0, 7.0, -0.2), (52.6, 34.0, 2.1, 1.7, 3.8, 0.4), (55.6, 46.0, 2.0, 2.0, 4.6, 0.1), (35.4, 39.4, 2.4, 2.4, 8.0, 0.5), (41.5, 54.4, 2.6, 2.6, 6.6, 0.9),
                 (44.8, 61.8, 2.6, 2.4, 6.8, 0.2), (49.5, 65.6, 2.4, 2.2, 6.4, 0.6), (51.6, 70.6, 2.0, 2.4, 6.0, 0.1), (52.4, 78.6, 2.2, 2.6, 6.6, 0.0), (54.6, 85.6, 2.0, 2.2, 5.2, 0.4), (58.8, 54.4, 1.6, 1.8, 3.2, 0.7), (37.0, 40.7, 1.7, 1.3, 4.2, 0.6), (38.5, 39.8, 1.3, 1.1, 2.6, 0.2), (42.2, 38.6, 1.5, 1.0, 2.2, 0.1),
                 (44.6, 37.95, 1.4, 0.9, 2.0, 0.05), (46.7, 37.85, 1.4, 0.95, 2.1, -0.15), (48.8, 37.8, 1.4, 0.9, 2.0, 0.15)]
        for i, (x, y, a, b, q, yaw) in enumerate(crags):
            foot = Point(x, y).buffer(max(a, b) * 1.08)
            if w.lanes.distance(foot) < 0.25:
                k = max(0.0, (w.lanes.distance(Point(x, y)) - 0.3) / (max(a, b) * 1.08))
                if k < 0.45:
                    continue
                a, b = a * min(k, 1), b * min(k, 1)
            z = ground_(x, y)
            w.add(m.marble((a, b, max(q, 2.0)), i + 1).put((x, y, z - 0.3), yaw))
            w.taken.append(Point(x, y).buffer(max(a, b)))
        # 岩洞
        s = al.long * 0.42
        o, d = al(0, s), al.way(s)
        w.add(m.frame_arch(2.25, 2.7, 1.9, 2).put((o[0], o[1], o[2] - 0.05), turn_to((0, 0), d)))
        w.taken.append(Point(o[0], o[1]).buffer(4.0))
        # 長春祠和瀑布
        q = V(37.6, 44.6)
        z = 4.0
        yaw = turn_to(q, (46, 41)) + np.pi
        w.add(m.marble((3.0, 1.9, 4.6), 31).put((36.2, 45.8, -0.4), yaw))
        w.add(m.shrine().scale(0.95).put((37.3, 45.0, z), yaw))
        x = V(np.cos(yaw), np.sin(yaw), 0)
        n = V(np.sin(yaw), -np.cos(yaw), 0)
        o = V(37.3, 45.0, 0) + n * 1.35 + x * 0.3
        t, side = np.linspace(0, 1, 18), np.linspace(-1, 1, 33)
        wave = kit.N0(np.stack([np.tile(side * 3.0, 18), np.repeat(t * 1.4, 33), np.full(18 * 33, 5.0)], -1), 1.0, 2).reshape(18, 33)
        c = o + n * 0.95
        c[2] = level(beach.boundary.distance(Point(c[0], c[1])))
        fall = np.array([[o + x * u * (0.50 + 0.42 * k) + n * (0.75 * np.sqrt(k) + 0.16 * (1 - u * u) + 0.14 * wave[i, j] * k) + Z * (z - 0.35 - (z - 0.30 - c[2]) * k * (0.35 + 0.65 * k)) for j, u in enumerate(side)] for i, k in enumerate(t)])
        g = surface(fall, 'water', tint=hexa('#a9d3cf'))
        if (g.n @ n).mean() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        g.uv = np.tile(rig.stream(n), (len(g.p), 1))
        strand = np.clip(0.5 + 0.9 * kit.N0(np.stack([np.tile(side, 18) * 6.0, np.repeat(t, 33) * 1.1, np.zeros(18 * 33)], -1), 1.0, 3), 0, 1)
        g.mix = np.clip((0.18 + 0.55 * np.repeat(smooth(0.0, 0.9, t), 33)) * (0.35 + 1.1 * strand), 0, 0.95)
        g.sway[:] = 1.0
        w.add(g.on_vertices())
        # 落到水面：一圈往外散的泡沫
        p, f, d = rig.sheet(Point(c[0], c[1]).buffer(1.3), 0.0, 0.25)
        p[:, 2] = level(beach.boundary.distance(shapely.points(p[:, :2]))) + np.interp(d, [0, 0.35], [-0.04, 0.02])          # 貼著斜斜的水面，邊緣沉下去
        g = kit.Part(p, f, np.tile(Z, (len(p), 1)), rig.stream(p[:, :2] - c[:2] + 1e-6), 'water', hexa('#7fb8b4'), mix=0.95 * smooth(0.0, 0.85, d))
        g.sway[:] = 0.8
        w.add(g.on_vertices())
        rig.puff(w, c + Z * 0.1, 'Star', tuple(n * 0.5 + Z * 1.4), (0.7, 0.4, 0.1), 0.8, 0.09, 0.8, ('#eaf8f6',), 0.9, 0.5, 5.0, 9)
        rig.puff(w, o + n * 0.8 + Z * 0.7, 'Smoke', (0, 0, 0.35), (0.6, 0.4, 0.1), 0.25, 0.5, 1.6, ('#eef8f8',), 1.0, 0.25, 0.0, 9)
        w.marks.append(dict(kind='stream', at=o + n * 0.8 + Z * 0.8, size=4.5))
        # 路牌
        q = F(3.3, 6.0)
        w.add(m.highway(['太魯閣', '注意落石'], 2.2, '#7a4f2a', arrow=False).put((q[0], q[1], ground_(q[0], q[1])), F.yaw - 0.3))
    w.later.append(make)


def town9(w, h):
    """雪隧：鋼拱、壁燈、洞口、出口的路牌；底下是台北的屋頂，終點在 101 前面的廣場"""
    F, E = h.F, h.E
    al = Along(h.tube)

    def make():
        a, b = al.long * 0.175, al.long * 0.895
        n = int((b - a) / 2.3)
        for i, s in enumerate(np.linspace(a, b, n + 1)):
            o, d = al(0, s), al.way(s)
            w.add(m.rib(2.05, 2.95).put((o[0], o[1], o[2] - 0.02), turn_to((0, 0), d)))
        for s, back, word in ((a - 0.9, 0, '雪山隧道'), (b + 0.9, 1, '雪山隧道')):
            o, d = al(0, s), al.way(s)
            w.add(m.portal(word, 2.15, 3.0, 4.0, 4.3).put((o[0], o[1], o[2] - 0.02), turn_to((0, 0), d) + (np.pi if back else 0)))
            w.taken.append(Point(o[0], o[1]).buffer(4.4))
        # 隧道裡抽風機的聲音
        w.marks += [dict(kind='motor', at=al(0, al.long * f) + Z * 1.6, size=4.0) for f in (0.27, 0.50, 0.73)]
        # 兩側的線燈
        for e in (-1, 1):
            p = np.array([al(e * 1.68, s) + Z * 1.55 for s in np.linspace(a, b, 60)])
            w.add(tube(p, 0.035, 5, 'glow', hexa('#ffcf8a') * 1.6, caps=None).on_vertices())
        q = F(-3.6, 3.6)
        w.add(m.highway(['台北 58', '宜蘭 0'], 2.3, shield='5').put((q[0], q[1], float(w.height(q[0], q[1]))), F.yaw + 0.2))
        q = E(-3.4, -0.2)
        w.add(m.highway(['台北', '前方飛行 800 公尺'], 3.2, arrow=True).put((q[0], q[1], float(w.height(q[0], q[1]))), E.yaw + 0.15))
        # 飛過去的屋頂：矮房子
        for i, (u, v, L, D, k) in enumerate(((-1.5, 6.4, 2.3, 1.5, 1), (1.6, 6.5, 2.4, 1.6, 2), (-4.6, 6.2, 2.4, 1.6, 2), (4.9, 6.6, 2.4, 1.7, 2), (-7.0, 10.0, 2.2, 1.8, 3), (7.4, 10.6, 2.2, 1.8, 3))):
            q = E(u, v)
            block(w, q[0], q[1], E.yaw, L, D, k, 90 + i, keep=0.9 if u > 0 else 0.35, signed=False, roof='shed' if k < 3 else None)
        # 進洞撒彩帶
        w.marks.append(dict(kind='party', at=h.cup + Z * 0.4, hole=8, size=1.6))
        for i, t in enumerate(np.linspace(0, 2 * np.pi, 9)[:-1]):
            q = E(6.6 * np.cos(t), 17.4 + 7.0 * np.sin(t))
            if built(w, Point(q[0], q[1]).buffer(0.3)) and w.lanes.distance(Point(q[0], q[1])) > 0.7:
                w.add(m.lamp_(2.3, 0.6).put((q[0], q[1], float(w.height(q[0], q[1]))), turn_to(q, E(0, 17.4)) + np.pi))
        for i, (u, v) in enumerate(((-6.6, 14), (6.9, 15), (-6.5, 21), (6.4, 22))):
            q = E(u, v)
            if built(w, Point(q[0], q[1]).buffer(0.8)):
                w.planted.append(('oak0', q[0], q[1], 0.7 * i, 0.55))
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
    back = rig.behind_tees(w)
    w.trees = [t for t in trees + [[k, x, y, float(w.height(x, y)) - 0.1, a, s] for k, x, y, a, s in w.planted] if not back.contains(Point(t[1], t[2]))]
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
    w.lamps, w.clear, w.planted, w.lakes = [], [], [], []
    w.streets, w.taken, w.sky, w.fields = [], [], [], [(Polygon(q), a, 'mix') for q, a in FARMS]
    w.styles.update(
        kerb=kerb, bridge=functools.partial(parapet, high=0.40, color='#d9d6cc'), log=functools.partial(curbs.timber, high=0.26, thick=0.20, skirt=0.26, snow=0, base='#b08a62'), stone=functools.partial(curbs.stone, high=0.28, thick=0.34, snow=0, lo=0.4, hi=0.9, tint=V(1.7, 1.55, 1.25), cap=None),
        brick=functools.partial(curbs.stone, high=0.28, thick=0.32, snow=0, lo=0.45, hi=0.75, tint='#ffffff', layer='brick', cap=None), red=functools.partial(swept, high=0.34, thick=0.16, skirt=0.5, color='#c8432f', layer='painted'),
        marble=functools.partial(curbs.stone, high=0.32, thick=0.36, snow=0, lo=0.6, hi=1.2, tint=V(2.2, 2.15, 2.1), cap=None), steel=functools.partial(swept, high=0.34, thick=0.12, skirt=0.4, color='#cfd3d6', layer='gloss'),
        lip=functools.partial(lip, color='#d9dcdf'), flush=functools.partial(flush, skirt=0.5, color='#b59a78'), shore=functools.partial(flush, skirt=0.5, color='#86a35a'), bund=bund, guard=guard, cut=functools.partial(parapet, high=0.95, thick=0.3, color='#b9b6ac'), planter=functools.partial(parapet, high=0.55, thick=0.6, color='#d9d3c4'), hedge=functools.partial(curbs.stone, high=0.55, thick=0.5, snow=0, lo=0.5, hi=1.0, tint=V(1.6, 1.5, 1.2), cap=None), cliff=functools.partial(curbs.stone, high=0.7, thick=0.55, snow=0, lo=0.7, hi=1.4, tint=V(2.2, 2.15, 2.1), cap=None), bore=functools.partial(swept, high=0.10, thick=0.2, skirt=0.9, color='#c9c6bd', layer='clay'), bare=bare, wall=wall_only, mouth=mouth)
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
