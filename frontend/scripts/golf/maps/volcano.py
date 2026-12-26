"""火山島：太陽快下山的火山，岩漿一路流進海裡。海盜灣的後半場（10～14 洞），比前九洞難一點。

  北（+y）
     13 間歇泉（往西打）
           14 火山口              12 恐龍骨（往北打）
   （岩漿流進西邊的海）
     10 石像陣      11 岩漿河（往東打）
  南：海
"""
import functools
import pathlib
import sys

import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point, Polygon, box as rect
from shapely.ops import nearest_points

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import curbs
import kit
import lane
import pirate_models as pm
import rig
import sculpt as sc
import town
import volcano_models as m
from kit import V, box, hexa, join, lathe, rock, smooth, spline, surface, tube, unit
from lane import Hole
from rig import Frame, pad, turn_to
from world import World

TURF = '#b9cf72'
Z = V(0, 0, 1)
SUN = (-0.82, -0.30, 0.40)
SIZE = ((-66, -74), (62, 70))
K = V(4, 22, 0)                                  # 火山口的中心
RIM, TOP, LAKE = 13.0, 21.0, 15.4
LAND = [(4, 20, 42), (-31, -36, 18), (8, -42, 16), (32, -34, 16), (44, -4, 15), (44, 22, 14), (26, 44, 14), (10, 55, 12), (-16, 49, 14), (-32, 36, 12), (-36, -8, 14)]
WOOD = pm.painted('#a5794f')
# 岩漿流：x、y、表面多高、多寬
FLOWS = [np.array([(6.9, 7.0, 18.2, 1.7), (8.2, 3.0, 15.0, 2.4), (9.6, -2.6, 11.2, 3.1), (11.0, -9, 8.0, 3.8), (12.6, -17, 5.0, 5.2), (14.6, -25, 2.75, 8.2), (16.4, -31, 2.2, 9.0), (18.4, -38, 2.15, 9.0), (20.6, -43.5, 2.0, 8.4), (22.6, -48.5, 0.95, 8.0), (25.6, -55, 0.15, 10.0), (28.0, -61, -0.15, 13.0)]),
         np.array([(-9.6, 16.6, 18.5, 1.6), (-14.2, 13.0, 14.0, 2.1), (-19.5, 6.0, 9.4, 2.6), (-29.0, 1.8, 5.4, 3.2), (-39.0, 0.4, 2.7, 3.8), (-48.0, 1.8, 0.7, 4.6), (-56.0, 3.4, -0.1, 6.5)])]
EYES = dict(blue='#35b8ff', green='#66ff62', red='#ff4a1e')


def _dense(f):
    p = spline(f[:, :3], step=0.4)
    s0 = np.r_[0, np.cumsum(np.linalg.norm(np.diff(f[:, :3], axis=0), axis=1))]
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    return p, np.interp(s / s[-1], s0 / s0[-1], f[:, 3])


FLOW = [_dense(f) for f in FLOWS]
TREES = [cKDTree(p[:, :2]) for p, _ in FLOW]


def inland(x, y):
    """離岸邊多遠：陸地上是正的"""
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    e = np.stack([r - np.hypot(x - a, y - b) for a, b, r in LAND])
    top = e.max(0)
    d = top + np.log(np.exp(0.7 * (e - top)).sum(0)) / 0.7
    return d + 1.4 * kit.N0(np.stack([x, y], -1), 0.055, 3)


def to_flow(x, y):
    """離最近的岩漿流的邊多遠"""
    q = np.column_stack([np.ravel(x), np.ravel(y)])
    out = np.full(len(q), 99.0)
    for t, (p, w) in zip(TREES, FLOW):
        d, i = t.query(q)
        out = np.minimum(out, d - w[i] / 2)
    return out.reshape(np.shape(x))


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    p = np.stack([x, y], -1)
    d = inland(x, y)
    base = np.interp(d, [-90, -30, -14, -6, -2, 0, 4, 10, 30], [-14, -8.5, -4.6, -2.3, -0.75, 0, 0.75, 2.4, 3.6]) + 0.5 * smooth(1.5, 11, d) * kit.N0(p, 0.07, 3)
    dx, dy = x - K[0], y - K[1]
    r, q = np.hypot(dx, dy), np.arctan2(dy, dx)
    # 一條一條順著坡往下的山脊
    rid = kit.N0(np.stack([np.cos(q) * 3.4, np.sin(q) * 3.4, r * 0.03], -1), 1.0, 3)
    up = TOP * np.exp(-(np.maximum(r - RIM, 0) / 16.5) ** 1.1) + (1.9 * rid * smooth(RIM, 25, r) + 0.7 * rid) * smooth(48, 32, r) - 0.5 * np.maximum(r - 35, 0) ** 1.2
    z = np.log(np.exp(0.9 * base) + np.exp(0.9 * up)) / 0.9 - 0.35 * smooth(60, 30, r)
    inner = LAKE - 1.8 + (TOP - LAKE + 1.8 + 0.7 * rid) * smooth(9.9, RIM, r) ** 0.8
    z = np.where(r < RIM, np.minimum(inner, z), z)
    for t, (f, w) in zip(TREES, FLOW):
        d, i = t.query(np.column_stack([x.ravel(), y.ravel()]))
        d, lv, h = d.reshape(x.shape), f[i, 2].reshape(x.shape), w[i].reshape(x.shape) / 2
        k = smooth(h + 0.1, h + 4.2, d + 0.8 * kit.N0(p, 0.35, 2))
        bank = lv + 0.45 + 0.35 * kit.N0(p, 0.5, 2)
        z = np.where(d < h - 0.2, np.minimum(z, lv - 1.0), np.where(r < RIM - 0.5, z, bank * (1 - k) + z * k))
    return z


def paint(part, p, kind):
    """火山灰、鏽紅色的岩石、火山口旁邊黃黃的硫磺"""
    xy = p[:, :2]
    n = kit.N0(xy, 0.11, 3)
    dx, dy = p[:, 0] - K[0], p[:, 1] - K[1]
    r, q = np.hypot(dx, dy), np.arctan2(dy, dx)
    near = to_flow(p[:, 0], p[:, 1])
    ash = np.maximum(smooth(6.0, 10.5, p[:, 2] + 1.8 * n), smooth(5.0, 1.8, near + 1.4 * n))
    rust = smooth(0.05, 0.40, kit.N0(np.column_stack([np.cos(q) * 5, np.sin(q) * 5, r * 0.05]), 1.0, 3)) * smooth(RIM + 1, 19, r) * smooth(5, 9, p[:, 2])
    c = m.blend(rust * 0.75, V(0.78, 0.70, 0.70), V(1.75, 0.82, 0.55))
    sulphur = smooth(0.22, 0.42, kit.N0(xy + 40, 0.30, 3)) * smooth(18, RIM + 1, r) * smooth(RIM - 3.5, RIM - 0.5, r)
    c = m.blend(sulphur * 0.7, c, V(3.0, 2.35, 0.55))
    c = c * (0.86 + 0.34 * kit.N0(xy, 0.8, 3))[:, None]
    if kind == 0:
        part.tint = m.blend(ash, part.tint, c)
        part.mix = part.mix * (1 - ash)
    dig = smooth(0.0, -1.2, shapely.distance(shapely.points(xy), DIG) - 1.2 + 0.9 * n) if DIG is not None else 0 * r
    if kind == 1:
        part.tint = m.blend(dig, part.tint, V(1.30, 1.18, 1.05))


DIG = None


def polar(q, r, z):
    q = np.radians(q)
    return V(K[0] + r * np.cos(q), K[1] + r * np.sin(q), z)


# ── 10 石像陣 ──
def stone_head(w, h, P, high, eyes, seed, wide=1.2, half=0.6, hat=False):
    """張著嘴的石像，臉朝 -v，嘴巴中間在 P 的原點"""
    s = high / 2
    w.add(P.put(m.moai(high, seed, half, eyes, hat, wide=wide)), P.put(box((-half * 1.25, 0.34 * s, -0.3), (half * 1.25, 0.38 * s, 0.70 * s), 'stone', 0.03, 0.0)))
    b = 0.46 * s * wide
    for lo, hi in (((-b, -0.40 * s, -0.4), (-half, 0.46 * s, 1.9 * s)), ((half, -0.40 * s, -0.4), (b, 0.46 * s, 1.9 * s)), ((-half, -0.40 * s, 0.60 * s), (half, 0.46 * s, 1.9 * s)), ((-half, 0.34 * s, -0.4), (half, 0.46 * s, 0.7 * s))):
        rig.cube(h.solid, lo, hi, 'curb', P.yaw, P.o)


def gnash(w, h, P, y, T, phase, hold, seed, half=0.58, high=0.98):
    """一排從地底升起來的石頭牙齒"""
    s = lane.Solid()
    rig.cube(s, (-half, y - 0.10, -0.45), (half, y + 0.10, high), 'curb', P.yaw, P.o)
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=P.o, **{'from': (0, 0, -high - 0.06)}, to=(0, 0, 0), period=T, phase=phase, hold=hold, solid=rig.pack(s), show=[P.put(m.teeth(half, high, seed), 0, y)], light=P(0, -1.6, 0.8)))
    w.marks.append(dict(kind='beat', at=P(0, y, 0.6), hole=0, beat=['gnash', T, round((phase - 0.5 + hold) % 1, 3), 0.55]))


def h1(w):
    """石像用嘴巴傳球：藍的一直開著、送到最遠的角落；綠的一開一關；紅的兩排牙齒，都放下來才進得去，直接送到洞口"""
    h = Hole(w, '石像陣', 4, TURF)
    F = Frame(-33.5, -48.5, 3.0, turn_to((-33.5, -48.5), (-26.5, -14)))
    w.heads = F
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 4.6)]), 2.6, left='ahu', right='ahu')
    pad(h, F, 0, 0, 2.6, 2.2, [a.start], edge='ahu')
    row, high = 12.4, 4.8
    front = 0.41 * high / 2
    gates = ((-4.3, 'blue'), (0.0, 'red'), (4.3, 'green'))
    court = Polygon([(-1.3, 4.6), (1.3, 4.6), (4.6, 5.9), (6.3, 8.0), (6.5, row - front), (-6.5, row - front), (-6.3, 8.0), (-4.6, 5.9)])
    mouths = shapely.unary_union([rect(u - 0.6, row - front - 0.1, u + 0.6, row + 0.85) for u, _ in gates])

    def wall(x, y):
        u, v = F.back(x, y)
        return 'bare' if v > row - front - 0.12 and min(abs(u - g) for g, _ in gates) < 1.45 else 'ahu'
    h.patch(F.shape(court.union(mouths)), F.o[2], gates=[a.end], edge=wall, fillet=0)
    # 中間兩顆矮石頭：旁邊的嘴巴不能直接打
    for i, (u, v, r) in enumerate(((0.0, 8.7, 0.50), (-2.7, 7.4, 0.40), (2.7, 7.4, 0.40), (-2.2, 10.3, 0.30), (2.2, 10.3, 0.30))):
        o = F(u, v)
        w.add(m.rounded(r, i).put(o, i * 1.3))
        h.round_solid(o, r * 0.98, 0.36, 'curb', 18, r * 0.7)
    # 果嶺：高一階，三個出口的石像圍在旁邊
    top = 1.7
    cup = (0.9, 22.0)
    lawn = lambda u, v: top + 0.10 * np.exp(-((u - 3.6) ** 2 / 1.6 + (v - 21.0) ** 2 / 5.0)) + 0.16 * smooth(24.6, 27.2, v) + 0.06 * kit.N0(np.stack([u, v], -1), 0.3, 2)
    h.patch(F.ring([(-6.2, 16.8), (-2.2, 15.8), (3.2, 15.8), (6.4, 17.0), (7.2, 20.6), (6.2, 25.4), (3.2, 27.6), (-2.0, 27.8), (-5.6, 26.6), (-7.3, 23.6), (-7.2, 20.0)]), F.height(lawn), cup=tuple(F(*cup)[:2]), edge='ahu', fillet=0.5, grid=0.6)
    exits = dict(red=(1.5, 27.2, 0.0), blue=(-6.6, 24.6, 1.05), green=(6.9, 21.4, -1.62))
    speed = dict(red=(2.3, 1.0), blue=(2.4, 1.0), green=(2.3, 1.0))
    T = 6.4
    for i, (u, eye) in enumerate(gates):
        P = Frame(*F(u, row), F.yaw)
        stone_head(w, h, P, high, EYES[eye], 20 + i, hat=eye == 'red')
        a_, b_, yaw = exits[eye]
        Q = Frame(*F(a_, b_, float(lawn(a_, b_))), F.yaw + yaw)          # 臉朝果嶺
        stone_head(w, h, Q, 3.7, EYES[eye], 30 + i, 1.28, 0.55)
        if eye == 'green':
            gnash(w, h, P, -0.62, T, 0.0, 0.40, 1)
        if eye == 'red':
            gnash(w, h, P, -0.66, T, 0.55, 0.40, 2)
            gnash(w, h, P, -0.18, T, 0.85, 0.40, 3)
        y = 0.42 if eye == 'red' else 0.24
        half = 0.36 if eye == 'red' else 0.54
        out, up = speed[eye]
        path = [P(0, y, -0.1), P(0, y, -1.3), Q(0, 0.5, -1.0), Q(0, 0.5, 0.45), Q(0, -1.05, 0.62)]
        h.zones.append(dict(kind='carry', shape='box', at=P(0, y, 0.4), half=(0.6, half, 0.6), yaw=P.yaw, path=[tuple(q) for q in path], speed=10.0, wait=0.55, exit=tuple(Q.way(0, -out, up))))
        for G, s in ((P, 0.30), (Q, 0.24)):
            rig.puff(w, G(0, -1.1, 0.35), 'Smoke', G.way(0, -0.35, 0.25), (0.5, 0.1, 0.1), 0.12, s, 2.2, (EYES[eye],), 0.7, 0.16, 0.0, 1.6)
    # 倒在果嶺上的石像：從藍色出來的球要繞過去
    o = F(-3.0, 22.6, top - 0.12)
    g = m.moai(3.5, 41, moss=0.9).turn(-np.pi / 2, 0).move(0, -1.7, 0.62).turn(0.25, 1)
    yaw = F.yaw + 0.35
    w.add(g.put(o, yaw))
    rig.hull(h.solid, g, 'curb', 60)
    h.guide = [h.tee, F(0, 5.0), F(0, row - 0.4), F(0.6, 17.5, top), h.cup]
    h.fly = [F(6.5, -7.0, 4.6), F(9.5, 5.0, 5.4), F(10.5, 17.0, 7.4), F(4.0, 31.5, 8.2), F(-9.0, 32.5, 7.0)]
    h.sign = F(-2.6, -0.2), 0.35
    # 沿路的石像，都看著海
    for i, (u, v, s, yaw, hat) in enumerate(((-10.5, 5.5, 3.4, 1.35, True), (-11.6, 10.6, 4.2, 1.25, False), (-12.2, 16.0, 3.0, 1.45, False), (-11.5, 21.5, 3.8, 1.2, True), (11.0, 7.0, 3.2, -0.7, False), (12.0, 26.0, 4.4, -0.35, True))):
        w.stood.append((m.moai(s, 50 + i, hat=hat, step=0.045), *F(u, v)[:2], F.yaw - yaw, 0.35))
    w.clear += [F.ring([(-7.5, 11), (7.5, 11), (8.5, 28.5), (-9, 28.5)])]
    return h


# ── 11 岩漿河 ──
def h2(w):
    """三塊會沉下去的石柱，或是旁邊沒有欄杆的天然石橋"""
    h = Hole(w, '岩漿河', 4, TURF)
    F = Frame(1.6, -38.0, 3.35, turn_to((1.6, -38.0), (34, -29.6)))
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.6), (0.5, 6.2)]), 2.6, left='basalt', right='basalt')
    pad(h, F, 0, 0, 2.6, 2.2, [a.start], edge='basalt')
    near, far = 11.3, 21.0
    open_ = lambda x, y: 'brink' if near - 0.15 < F.back(x, y)[1] < near + 0.1 or far - 0.1 < F.back(x, y)[1] < far + 0.15 else 'basalt'
    arch = h.strip(F.pts([(3.7, near, 0), (3.75, near + 2.2, 0.36), (3.85, (near + far) / 2, 0.55), (3.75, far - 2.2, 0.36), (3.6, far, 0)]), ((0, 1.35), (0.5, 1.05), (1, 1.35)), 'stone', left='bare', right='bare', ground=False, snow=0, tint=V(1.25, 1.12, 1.05), under=('stone', 0.34))
    h.patch(F.ring([(-0.8, 6.2), (1.8, 6.2), (4.2, 7.6), (5.0, 9.4), (5.0, near), (-3.4, near), (-3.4, 8.6), (-2.4, 7.0)]), F.o[2], gates=[a.end, arch.start], edge=open_, fillet=0)
    # 踏腳石：一塊接一塊浮上來
    T, hold, gap, wide = 7.6, 0.42, 0.07, 1.18
    step = (far - near - 0.1 - gap) / 3
    long, first = step - gap, near + 0.05 + gap + (step - gap) / 2
    slab = np.array([(-wide, -long / 2 + 0.4), (-wide + 0.4, -long / 2), (wide - 0.4, -long / 2), (wide, -long / 2 + 0.4), (wide, long / 2 - 0.4), (wide - 0.4, long / 2), (-wide + 0.4, long / 2), (-wide, long / 2 - 0.4)])
    for i in range(3):
        o = F(-0.2, first + step * i)
        g = m.paving(Polygon(slab), 0.50, 0.0, -2.0, i, m.BASALT * 1.5)
        s = lane.Solid()
        yaw = F.yaw
        rig.prism(s, slab @ kit.rot(yaw)[:2, :2].T + o[:2], o[2] - 1.9, o[2], 'stone')
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, -1.55)}, to=(0, 0, 0), period=T, phase=-0.045 * i, hold=hold, solid=rig.pack(s), show=[g.put(o, yaw)], light=o + Z * 0.8))
        rig.puff(w, F(-0.2, first + step * i, -1.0), 'Smoke', (0.1, 0.05, 0.9), (1.2, 1.2, 0.05), 0.25, 0.55, 1.8, ('#cfc4bc',), 0.8, 0.22, 0.0, 9, (T, 0.03 - 0.045 * i, 0.20))
    lava = F.ring([(-5.0, near + 0.05), (6.0, near + 0.05), (6.0, far - 0.05), (-5.0, far - 0.05)])
    h.patch(lava, F.o[2] - 1.15, 'water', edge=None, fillet=0, ground=1.0, snow=0)
    h.show.pop()
    # 對岸：階梯一樣的石柱圍著果嶺
    lawn = lambda u, v: 0.03 * np.clip(np.hypot(u + 1.8, v - 28.6) - 1.4, 0, 9) ** 1.3 * smooth(far + 0.6, far + 5.0, v)
    h.patch(F.ring([(-3.6, far), (4.9, far), (5.2, 23.6), (4.4, 27.4), (2.6, 30.6), (-0.6, 32.2), (-4.0, 31.6), (-6.0, 29.0), (-5.8, 25.4), (-4.4, 23.0)]), F.height(lawn), gates=[arch.end], cup=tuple(F(-2.2, 28.8)[:2]), edge=open_, fillet=0, grid=0.6)
    # 正對著踏腳石的地方不能放：過了河的球會被彈回岩漿裡
    for i, (u, v, n) in enumerate(((1.3, 24.9, 3), (3.6, 26.6, 1), (-3.3, 25.6, 1), (-0.1, 28.3, 1))):
        at = np.array([(0, 0), (0.86, 0.02), (0.44, 0.75)])[:n]
        high = np.array([0.52, 0.34, 0.66])[:n]
        o = F(u, v, float(lawn(u, v)))
        g = m.columns(at, high, -0.3, 0.49, 60 + i, m.BASALT * 1.45, moss=0.25)
        w.add(join(g).put(o, F.yaw))
        for q, t in zip(at, high):
            c = o + kit.rot(F.yaw) @ V(*q, 0)
            h.round_solid(c, 0.49, float(t), 'curb', 6)
    # 河岸：一排一排高高低低的石柱
    w.banks.append((F, near, far))
    h.guide = [h.tee, F(0.3, 5.0), F(0.1, near - 0.6), F(-0.2, far + 0.6), F(-1.9, 26.2), h.cup]
    h.fly = [F(-6.0, -5.5, 5.0), F(-8.5, 6.0, 5.6), F(-9.5, 17.0, 5.0), F(-9.5, 29.0, 5.4), F(-1.0, 37.5, 4.2)]
    h.sign = F(-2.5, -0.2), 0.35
    return h


# ── 12 恐龍骨 ──
def lay(part, at, way, roll=0.0):
    """把沿著 +y 做的零件轉到 `way` 的方向"""
    way = unit(np.asarray(way, float))
    side = unit(np.cross(way, Z))
    up = np.cross(side, way)
    side, up = side * np.cos(roll) + up * np.sin(roll), up * np.cos(roll) - side * np.sin(roll)
    M = np.column_stack([side, way, up])
    part.p, part.n = part.p @ M.T + np.asarray(at, float), part.n @ M.T
    return part


def backbone(path, sizes, seed=0, spike=1.0, wing=1.0, gap=0.80):
    """沿著一條線排的脊椎骨。`sizes`：從頭到尾多大"""
    path = np.asarray(path, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    out, d, i = [], 0.0, 0
    way = np.gradient(path, axis=0)
    while d < s[-1]:
        k = float(np.interp(d / s[-1], np.linspace(0, 1, len(sizes)), sizes))
        c = np.array([np.interp(d, s, path[:, j]) for j in range(3)])
        t = np.array([np.interp(d, s, way[:, j]) for j in range(3)])
        out.append(lay(m.spine_bone(k, seed + i, spike, wing), c, t))
        d += k * gap
        i += 1
    return out


def h3(w):
    """尾巴掃來掃去、從肋骨中間鑽過去、爬上脖子，等暴龍張開嘴巴"""
    global DIG
    h = Hole(w, '恐龍骨', 4, TURF)
    F = Frame(46.5, -21.5, 3.6, turn_to((46.5, -21.5), (43.5, 22)))
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.4)]), 2.6, left='sandy', right='sandy')
    pad(h, F, 0, 0, 2.6, 2.2, [a.start], edge='sandy')
    hip = 14.0
    wide = lambda v: 1.65 + (hip - v) * 0.20
    # 尾巴掃的地方：一塊扇形
    ribs = h.strip(F.pts([(0, hip + 0.4), (0, 18.0), (0, 21.8)]), 2.5, left='bare', right='bare')
    fan = [(-1.3, 3.4), (1.3, 3.4), (wide(4.9) - 0.5, 4.3), (wide(5.6), 5.6), (wide(hip - 0.6), hip - 0.6), (1.25, hip + 0.4), (-1.25, hip + 0.4), (-wide(hip - 0.6), hip - 0.6), (-wide(5.6), 5.6), (-wide(4.9) + 0.5, 4.3)]
    h.patch(F.ring(fan), F.o[2], gates=[a.end, ribs.start], edge='sandy', fillet=0.3)
    H = Frame(*F(0, hip), F.yaw)
    t = np.linspace(0, 8.0, 26)
    size = [1.12, 0.95, 0.72, 0.5, 0.34]
    curve = np.array([H(0.12 * np.sin(q * 0.9), -q, max(1.42 * (1 - smooth(0, 3.0, q)) + 0.02, 0) + 0.36 * np.interp(q / 8, np.linspace(0, 1, 5), size) * 0.92) for q in t])
    s = lane.Solid()
    out = np.array([(-0.30, -2.1), (0.30, -2.1), (0.12, -8.2), (-0.12, -8.2)])
    rig.prism(s, np.array([H(*q)[:2] for q in out]), F.o[2] - 0.02, F.o[2] + 0.62, 'rail')
    h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=H.o, period=5.6, phase=0.0, amount=0.262, solid=rig.pack(s), show=[join(backbone(curve, size, 3, 0.8, 0.8)).on_vertices()], light=[H(0, -4, 1.2), H(0, -7, 1.0)]))
    # 肋骨：空隙比球大一點，打歪了就從旁邊滾出去
    bones = []
    spine = [H(0, 0.3, 1.75), F(0, 16.0, 2.35), F(0, 18.5, 2.62), F(0, 21.0, 2.55), F(0, 23.4, 2.62), F(0, 25.4, 3.15), F(0, 26.8, 3.55)]
    bones += backbone(spline(np.array(spine), step=0.2), [1.18, 1.25, 1.2, 1.05, 0.95], 40, 1.15, 0.8)
    for i, v in enumerate(np.arange(15.0, 21.7, 0.60)):
        k = np.sin(np.clip((v - 13.6) / 8.8, 0, 1) * np.pi) ** 0.5
        zt = float(np.interp(v, [14.3, 16, 18.5, 21], [1.75, 2.35, 2.62, 2.55]))
        for sd in (-1, 1):
            bones.append(m.rib(F.pts([(sd * 0.22, v, zt), (sd * 0.95, v + 0.02, zt - 0.05), (sd * (1.50 + 0.22 * k), v + 0.05, zt * 0.66), (sd * (1.56 + 0.16 * k), v + 0.04, zt * 0.34), (sd * 1.42, v, -0.12)]), 0.13, 0.085, i * 2 + (sd > 0)))
            h.round_solid(F(sd * 1.42, v), 0.125, 1.5, 'rail', 12)
    # 骨盆、後腿、短短的手
    for sd in (-1, 1):
        q = [F(sd * u, v, z) for u, v, z in ((0.55, 13.2, 1.15), (0.72, 14.0, 1.75), (0.70, 14.9, 1.95), (0.5, 15.5, 1.7))]
        bones.append(m.bony(sc.carve(lambda p, q=q: sc.weld(sc.chain(p, np.array(q), [0.16, 0.24, 0.24, 0.13], 0.12), sc.limb(p, F(sd * 0.75, 14.2, 1.5), F(sd * 1.0, 14.3, 1.25), 0.20), 0.15), np.min(q, 0) - 0.6, np.max(q, 0) + 0.6, 0.085, 'plaster'), 9, 1.25).on_vertices())
        knee, heel = F(sd * 3.0, 16.6, 1.75), F(sd * 2.75, 14.2, 0.75)
        toe = F(sd * 2.85, 15.2, 0.05)
        bones += [m.long_bone(F(sd * 1.05, 14.3, 1.35), knee, 0.19, 5), m.long_bone(knee, heel, 0.14, 6), m.long_bone(heel, toe, 0.11, 7), m.foot(1.25, 3).put(toe, F.yaw + np.pi)]
        bones += [m.long_bone(F(sd * 1.62, 21.7, 1.5), F(sd * 1.95, 22.3, 0.95), 0.07, 8), m.long_bone(F(sd * 1.95, 22.3, 0.95), F(sd * 1.72, 22.95, 0.70), 0.055, 9)]
        for e in (-0.13, 0.13):
            bones.append(tube(np.array([F(sd * 1.72, 22.95, 0.70), F(sd * (1.70 + e), 23.2, 0.62), F(sd * (1.70 + e * 1.3), 23.36, 0.46)]), [0.035, 0.03, 0.008], 6, 'gloss', hexa(m.BONE)).on_vertices())
    # 考古隊搭的木棧道：從肋骨爬上去，走進頭骨裡面
    lift, throat = 1.05, 27.0
    ramp = h.strip(F.pts([(0, 21.8, 0), (0, 22.7, 0.10), (0, 24.6, lift - 0.12), (0, 25.6, lift), (0, throat, lift)]), ((0, 2.5), (0.2, 1.7), (0.6, 1.3), (1, 1.2)), 'wood', after=ribs, look='none', left='plank', right='plank', ground=False, snow=0)
    rig.planks(h, ramp, WOOD, 0.26, 0.05, seed=12)
    rig.trestle(w, ramp, 1.5, 0.2, WOOD * 0.8, 0.14, first=0.75)
    S = 2.35
    at = 29.4
    w.add(F.put(m.skull(S), 0, at, 2.12, np.pi))
    # 下巴：合起來的時候過不去，張開就一路滾下去
    J = Frame(*F(0, throat + 0.02, lift - 0.01), F.yaw)
    tip = 33.05 - throat
    half = lambda v: float(np.interp(v, [0, 4.5, 5.45, tip], [0.60, 0.56, 0.27, 0.27]))
    vs = [0.0, 1.5, 3.0, 4.5, 5.45, tip]
    s = lane.Solid()
    g = np.array([[J(-half(v), v), J(half(v), v)] for v in vs])
    rig.skin(s, g, 'wood', J(0, 3, -9))
    rig.skin(s, g - Z * 0.10, 'wood', J(0, 3, 9))
    for sd in (-1, 1):
        for v0, v1 in zip(vs[:-1], vs[1:]):
            q = np.array([J(sd * half(v0), v0), J(sd * half(v1), v1), J(sd * (half(v1) + 0.10), v1), J(sd * (half(v0) + 0.10), v0)])
            rig.prism(s, q[:, :2], J.o[2] - 0.05, J.o[2] + 0.62, 'rail')
    boards = []
    for i, v in enumerate(np.arange(0.03, tip - 0.1, 0.262)):
        r = half(v + 0.12) + 0.05
        c = WOOD * np.random.default_rng(i).uniform(0.85, 1.12)
        boards.append(J.put(box((-r, v, -0.09), (r, v + 0.25, 0.0), 'wood', c, 0.008, seed=i)))
    for sd in (-1, 1):
        boards.append(tube(np.array([J(sd * half(v) * 0.7, v, -0.13) for v in vs]), 0.045, 6, 'wood', WOOD * 0.8))
    jaw = F.put(m.jaw(S), 0, at, 0.96, np.pi)
    h.movers.append(dict(kind='swing', axis=tuple(-F.way(1, 0)), origin=J.o, period=5.4, phase=0.0, amount=0.19, hold=0.45, solid=rig.pack(s), show=[join([jaw, *boards]).on_vertices()], light=[J(0, 1.6, 0.5), J(0, 4.5, 0.6)]))
    w.marks.append(dict(kind='beat', at=J(0, 4.5, 0.6), hole=2, beat=['snap', 5.4, 0.55, 0.75]))
    # 上顎：兩側的牆，前面的門牙
    for sd in (-1, 1):
        q = [F(sd * (half(v) + 0.02), throat + v)[:2] for v in (0, 4.5, 5.4)] + [F(sd * (half(v) + 0.14), throat + v)[:2] for v in (0, 4.5, 5.4)]
        rig.prism(h.solid, np.array(q[:2] + q[3:5]), F.o[2] + lift + 0.05, F.o[2] + 2.5, 'rail')
        rig.prism(h.solid, np.array(q[1:3] + q[4:6]), F.o[2] + lift + 0.05, F.o[2] + 2.5, 'rail')
    rig.cube(h.solid, (-0.45, throat + 5.35, lift + 0.12), (0.45, throat + 6.0, 3.4), 'rail', F.yaw, F.o)
    w.add(join(bones).on_vertices())
    for sd in (-1, 1):
        rig.hull(h.solid, np.array([F(sd * e, v, z) for e in (0.95, 1.75) for v in (27.0, 32.0) for z in (2.0, 5.0)]), 'rail', 30)
    # 果嶺：頭骨前面，低一階；中間一窩恐龍蛋
    low = -0.72
    lawn = lambda u, v: low + 0.030 * np.clip(np.hypot(u, v - 38.6) - 1.8, 0, 9) ** 1.35
    h.patch(F.ring([(-2.4, 33.6), (2.4, 33.6), (4.4, 35.4), (5.0, 38.4), (4.2, 41.8), (1.8, 43.6), (-1.8, 43.6), (-4.2, 41.8), (-5.0, 38.4), (-4.4, 35.4)]), F.height(lawn), cup=tuple(F(-0.4, 41.0)[:2]), edge='sandy', fillet=0.6, grid=0.6)
    n = F(0.0, 38.3, low)
    w.add(m.nest(1.05, 4).put(n, F.yaw + 0.4))
    h.round_solid(n, 1.02, 0.42, 'rough', 22, 0.85)
    DIG = F.ring([(-7.0, 2.0), (6.5, 2.0), (8.5, 16.0), (7.5, 34.0), (6.0, 45.5), (-6.0, 45.5), (-7.5, 34.0), (-9.5, 16.0)])
    w.paths.append((DIG, 1.0))
    w.carve.append((F.ring([(-2.2, 26.6), (2.2, 26.6), (2.2, 33.4), (-2.2, 33.4)]), F.o[2] + low - 0.25))
    h.guide = [h.tee, F(0.8, 5.0), F(1.0, 12.5), F(0, 15.0), F(0, 21.6), F(0, 24.4, 0.9), F(0, throat, lift), F(0, 33.0, 0.4), F(1.35, 36.6, low), F(1.4, 39.6, low), h.cup]
    h.fly = [F(-6.5, -5.5, 4.8), F(-9.5, 7.0, 5.4), F(-10.0, 20.0, 4.6), F(-9.5, 33.0, 4.4), F(-2.0, 49.0, 4.0)]
    h.sign = F(2.6, -0.2), -0.35
    # 考古隊的營地
    for part, u, v, yaw, s in ((m.tent(3.4, 3.0, 2.1, 1), 11.0, 10.0, -1.9, 1.0), (m.tent(2.8, 2.6, 1.9, 2, '#b9c2a0'), 12.6, 15.8, -1.4, 1.0), (m.crate(0.85, 1), 8.6, 12.6, 0.3, 1.0), (m.crate(0.7, 2), 8.9, 13.7, 1.0, 1.0), (m.ammonite(0.8, 1), -6.4, 8.6, 0.5, 1.0), (m.ammonite(0.5, 3), -7.6, 27.5, 1.2, 1.0), (m.table(), 9.4, 19.5, 0.4, 1.0), (m.shovel(1), -5.3, 12.4, 0.7, 1.0), (m.shovel(2), 5.6, 25.4, 2.1, 1.0), (m.long_bone((-0.6, 0, 0.12), (0.6, 0, 0.14), 0.10, 3), 6.3, 29.0, 0.9, 1.0)):
        w.stood.append((part, *F(u, v)[:2], F.yaw + yaw, 0.03))
    w.ropes += [np.array([F(u, v)[:2] for u, v in q]) for q in ([(-5.6, 3.6), (-6.6, 8.0), (-7.0, 12.0), (-7.0, 16.0), (-6.6, 20.0), (-6.0, 24.0), (-5.6, 28.0), (-5.6, 32.0)], [(5.4, 4.0), (6.0, 8.0), (6.4, 12.0), (6.6, 16.0), (6.4, 20.0), (6.0, 24.0), (5.4, 28.0), (5.2, 32.0)])]
    w.clear += [F.ring([(-8.5, 1.0), (8.0, 1.0), (14.5, 8.0), (14.5, 18.0), (8.5, 34.0), (7.0, 46.0), (-7.0, 46.0), (-9.0, 34.0), (-9.5, 14.0)])]
    return h


# ── 13 間歇泉 ──
def h4(w):
    """滾進噴泉口，被水柱噴到上面的溫泉池邊；三個口落在不一樣的地方"""
    h = Hole(w, '間歇泉', 4, TURF)
    F = Frame(14.5, 58.5, 4.4, turn_to((14.5, 58.5), (-22.0, 46.5)))
    w.spring = F
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 4.4)]), 2.6, left='sinter', right='sinter')
    pad(h, F, 0, 0, 2.6, 2.2, [a.start], edge='sinter')
    # 下層：三個漏斗
    vents = ((-3.7, 10.6), (0.2, 12.6), (3.9, 10.2))
    dip = lambda u, v: sum(-0.42 * smooth(1.45, 0.34, np.hypot(u - p, v - q)) for p, q in vents) + 0.05 * kit.N0(np.stack([u, v], -1), 0.4, 2)
    lower = [(-1.3, 4.4), (1.3, 4.4), (3.6, 5.6), (5.6, 7.6), (6.2, 10.2), (5.2, 12.6), (2.6, 14.6), (-1.6, 14.8), (-4.6, 13.6), (-6.0, 11.0), (-5.6, 7.8), (-3.6, 5.6)]
    h.patch(F.ring(lower), F.height(dip), gates=[a.end], edge='sinter', fillet=0.5, grid=0.36, holes=[F.disc(*q, 0.34) for q in vents], hole_edge='vent')
    # 上層
    top = 2.9
    pool = shapely.affinity.scale(Point(0, 0).buffer(1, quad_segs=14), 2.55, 2.1)
    pool = shapely.affinity.translate(pool, 0.0, 22.6)
    cup = (0.4, 27.3)
    lawn = lambda u, v: top + 0.10 * smooth(1.35, 0.0, np.hypot(u / 2.55, (v - 22.6) / 2.1) - 1.0) * 0 - 0.09 * smooth(1.6, 0.1, (np.hypot(u / 2.55, (v - 22.6) / 2.1) - 1.0) * 2.3) + 0.05 * kit.N0(np.stack([u, v], -1), 0.33, 2)
    upper = [(-3.6, 17.2), (3.4, 17.0), (5.6, 18.8), (6.3, 22.2), (5.8, 26.0), (3.6, 29.0), (0.4, 30.0), (-3.0, 29.2), (-5.4, 26.4), (-6.2, 22.4), (-5.6, 18.9)]
    h.patch(F.ring(upper), F.height(lawn), cup=tuple(F(*cup)[:2]), edge='sinter', fillet=0.6, grid=0.5, holes=[F.shape(pool)], hole_edge='poolrim')
    h.patch(F.shape(pool.buffer(0.12)), F.o[2] + top - 0.20, 'water', edge=None, fillet=0, ground=0.9, snow=0)
    h.show.pop()
    q, f, d = rig.sheet(F.shape(pool.buffer(0.12)), F.o[2] + top - 0.20, 0.34)
    part = kit.Part(q, f, np.tile(Z, (len(q), 1)), np.full((len(q), 2), 0.5), 'water', m.rainbow(d + 0.16 * kit.N0(q, 0.9, 2), 1.45), sway=1.0)
    w.add(part.on_vertices())
    # 三個口：左邊落在水池左邊的窄路；中間最好打，落在水池前面，還要繞過去；右邊彈到洞口旁邊。
    # 落點是每一格都模擬過挑的：球落地之後還會往前彈兩三公尺，太靠近水池就一定掉進去
    land = ((-4.6, 21.0), (2.8, 17.6), (3.2, 20.0))
    for i, ((u, v), (p, q)) in enumerate(zip(vents, land)):
        o = F(u, v, -0.42)
        up = 11.4
        z1 = o[2] + 0.9
        goal = F(p, q, float(lawn(p, q)) + 0.12)
        t = (up + np.sqrt(up * up - 2 * 10.4 * (goal[2] - z1))) / 10.4
        go = (goal - V(o[0], o[1], z1)) / t
        h.zones.append(dict(kind='carry', shape='cylinder', at=o - Z * 0.22, half=(0.36, 0.36, 0.34), path=[tuple(o - Z * 0.3), tuple(o - Z * 0.9), tuple(o + Z * 0.9)], speed=6.5, wait=0.95, exit=(go[0], go[1], up)))
        w.marks.append(dict(kind='spout', at=o + Z * 0.5, size=1.25))
        rig.puff(w, o + Z * 0.15, 'Smoke', (0.1, 0.0, 0.9), (0.15, 0.15, 0.05), 0.18, 0.34, 2.4, ('#f4efe6',), 0.9, 0.28, -0.02, 3.5)
    # 會噴的小洞：球滾過去的時候剛好噴出來就飛走了
    for i, (u, v, T, ph, base) in enumerate(((-1.75, 7.4, 3.8, 0.0, 0.0), (1.75, 7.4, 3.8, 0.5, 0.0), (-1.7, 26.2, 4.4, 0.0, top), (2.6, 26.4, 4.4, 0.5, top))):
        o = F(u, v, base + float((dip if base == 0 else lambda a_, b_: lawn(a_, b_) - top)(u, v)))
        duty = 0.30
        h.zones.append(dict(kind='push', shape='cylinder', at=o + Z * 0.9, half=(0.40, 0.40, 1.1), push=(0, 0, 34.0), limit=5.2, period=T, phase=-ph, duty=duty))
        w.add(m.fumarole(0.36, i).move(*(o + Z * 0.004)))
        for look, way, size, life, alpha, fall, rate in (('Drop', 6.2, 0.10, 0.95, 0.85, 9.8, 60), ('Smoke', 3.0, 0.34, 1.1, 0.40, 0.4, 16)):
            rig.puff(w, o + Z * 0.05, look, (0, 0, way), (0.10, 0.10, 0.02), 0.45, size, life, ('#e6f6f6',), 1.0, alpha, fall, rate, (T, ph, duty))
    h.guide = [h.tee, F(0, 5.0), F(0.1, 9.0), F(*vents[1], -0.4), F(1.8, 15.6, top + 2.4), F(2.9, 18.0, top), F(4.0, 20.2, top), F(4.4, 23.4, top), F(3.0, 26.2, top), h.cup]
    h.fly = [F(6.5, -5.5, 4.8), F(9.5, 5.0, 6.4), F(10.0, 17.0, 8.0), F(5.5, 32.5, 7.6), F(-6.0, 34.5, 6.6)]
    h.sign = F(-2.5, -0.2), 0.35
    w.clear += [F.ring([(-10, 3), (8, 3), (11.5, 12), (11.5, 25), (10, 31), (-10, 31)])]
    # 兩塊果嶺中間和右邊的石階；底下的地形跟著挖低，一池一池才看得到。球掉進去算出界
    soften = lambda q: Polygon(q).buffer(0.5, quad_segs=6).buffer(-0.5, quad_segs=6)
    w.stairs = g, wet, pool, _ = terraces(soften(lower), soften(upper))
    for j in range(13):
        q = g[::4, pool == j]
        ring = Polygon(np.vstack([q[:, 0, :2], q[::-1, -1, :2]])).buffer(0.12)
        for e in getattr(ring, 'geoms', [ring]):
            if e.area > 0.05:
                w.carve.append((F.ring(np.array(e.exterior.coords)), F.o[2] + POOL - STAIR * j - 0.95))
    keep = np.flatnonzero(np.isin(np.arange(g.shape[1]) % 8, (0, 5)) | (np.arange(g.shape[1]) == g.shape[1] - 1))
    q = g[::3][:, keep]
    q = np.concatenate([np.einsum('ij,rcj->rci', F.m, q[..., :2]) + F.o[:2], q[..., 2:] + F.o[2]], -1)
    i, j = np.meshgrid(np.arange(q.shape[0] - 1), np.arange(q.shape[1] - 1), indexing='ij')
    b = i * q.shape[1] + j
    f = np.stack([b, b + 1, b + q.shape[1] + 1, b + q.shape[1]], -1).reshape(-1, 4)
    pt = q.reshape(-1, 3)
    if np.cross(pt[f[:, 1]] - pt[f[:, 0]], pt[f[:, 2]] - pt[f[:, 0]])[:, 2].sum() < 0:
        f = f[:, ::-1]
    h.solid.add(pt, f, 'out')
    return h


# ── 14 火山口 ──
def h5(w):
    """沿著山腰爬上火山口，順著裡面的石階滑下去，抓準時機打過會轉的石橋"""
    h = Hole(w, '火山口', 5, TURF)
    h.tee = polar(186, 17.2, 17.1)
    F = Frame(*h.tee, np.radians(6))
    a = h.strip([F(0, 1.1), polar(176, 17.1, 17.15), polar(165, 17.0, 17.55), polar(152, 16.6, 18.25), polar(139, 16.0, 18.98), polar(131, 15.4, 19.25), polar(126.5, 14.9, 19.30)], ((0, 2.6), (0.15, 2.4), (1, 2.6)), bank=((0, 0), (0.3, -3), (0.8, -3), (1, 0)), left='basalt', right='basalt')
    pad(h, F, 0, 0, 2.6, 2.2, [a.start], edge='basalt')
    # 火山口裡的石階
    b = h.strip([polar(107, 11.9, 19.30), polar(98, 11.25, 19.10), polar(86, 11.0, 18.65), polar(68, 11.0, 18.0), polar(50, 11.0, 17.35), polar(34, 11.0, 16.8), polar(20, 11.0, 16.48), polar(12, 11.0, 16.42)], ((0, 2.2), (0.2, 1.9), (0.9, 1.9), (1, 2.0)), bank=((0, 0), (0.15, -5), (0.85, -5), (1, 0)), left='basalt', right='kerb')
    # 缺口：可以停一下
    gap = Polygon([polar(q, r, 0)[:2] for q, r in ((128.5, 16.4), (126.5, 13.6), (118, 12.2), (107, 10.7), (106.5, 13.2), (113, 14.9), (120, 16.2))])
    h.patch(gap, 19.30, gates=[a.end, b.start], edge='basalt', fillet=0.25)
    level = 16.42
    inner = 8.95
    arc = lambda q0, q1, r, n: [polar(q, r, 0)[:2] for q in np.linspace(q0, q1, n)]
    shelf = Polygon(arc(12, -58, 12.05, 22) + arc(-58, 12, inner, 22))
    edge = lambda x, y: 'brink' if np.hypot(x - K[0], y - K[1]) < inner + 0.25 else 'basalt'
    h.patch(shelf, level, gates=[b.end], edge=edge, fillet=0)
    # 中間的小島
    R = 3.35
    ang = np.linspace(0, 2 * np.pi, 41)[:-1]
    isle = Polygon(np.column_stack([K[0] + np.cos(ang) * R, K[1] + np.sin(ang) * R]))
    def dish(x, y):
        r = np.hypot(x - K[0], y - K[1])
        return level - 0.02 + 0.07 * np.exp(-((r - 2.7) / 0.30) ** 2) - 0.04 * smooth(2.4, 1.0, r)          # 靠邊有一圈很低的坎，慢慢滾的球不會掉下去
    h.patch(isle, dish, cup=(K[0] - 0.9, K[1] + 0.8), edge='brink', fillet=0, grid=0.4, ground=False)
    # 會轉的石橋
    r0, r1, half = R + 0.10, inner - 0.10, 0.86
    s, show = lane.Solid(), []
    z0 = level - 0.01
    n = 3
    for k in range(n):
        a_ = 2 * np.pi * k / n
        g = m.bridge(r0, r1, half, k)
        show.append(g.turn(a_ - np.pi / 2).move(K[0], K[1], z0))
        D = Frame(K[0], K[1], z0, a_ - np.pi / 2)
        rig.cube(s, (-half, r0, -0.30), (half, r1, 0.0), 'stone', D.yaw, D.o)
        for sd in (-1, 1):
            rig.cube(s, (sd * (half - 0.06) - 0.07, r0, -0.1), (sd * (half - 0.06) + 0.07, r1, 0.13), 'curb', D.yaw, D.o)
    show.append(m.ring_stone(r0, 0.42).move(K[0], K[1], z0))
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=V(K[0], K[1], z0), period=36.0, phase=0.0, solid=rig.pack(s), show=[join(show).on_vertices()], light=[V(K[0], K[1], z0 + 1.5)]))
    h.patch(Polygon([polar(q, 9.9, 0)[:2] for q in np.linspace(0, 360, 49)[:-1]]), LAKE, 'water', edge=None, fillet=0, ground=False, snow=0)
    h.show.pop()
    w.carve.append((Point(K[0], K[1]).buffer(9.3), LAKE - 1.0))
    w.marks.append(dict(kind='crater', at=V(K[0], K[1], LAKE + 0.3), hole=4, size=5.5))
    h.guide = [h.tee, polar(172, 17.05, 17.25), polar(158, 16.8, 17.9), polar(144, 16.3, 18.7), polar(130, 15.2, 19.25), polar(117, 13.9, 19.3), polar(104, 11.7, 19.25), polar(84, 11.0, 18.6), polar(60, 11.0, 17.7), polar(36, 11.0, 16.9), polar(12, 10.9, level), polar(-18, 9.9, level), polar(-20, 6.0, level), polar(-25, 2.6, level), h.cup]
    h.fly = [polar(196, 25, 21.5), polar(168, 24.5, 23.0), polar(138, 20.0, 25.0), polar(100, 8.0, 25.5), polar(-60, 4.5, 23.5), polar(-120, 9.5, 21.5)]
    h.sign = F(-2.4, 0.4), 0.35
    return h


HOLES = [h1, h2, h3, h4, h5]


# ── 這張地圖自己的邊 ──
def _sweep(path, out, ring, prof, layer='clay', wobble=0.12, seed=0):
    """沿著邊掃出一圈：`prof` 是 (往外, 往上)"""
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    o = np.vstack([out[:-1], out[:1]]) if ring else out
    o = unit(o * [1, 1, 0])
    k = 1 + wobble * kit.N0(p * [1, 1, 0] + seed, 0.9, 2)[:, None]
    u, z = np.asarray(prof, float).T
    g = p[:, None] + o[:, None] * (u[None] * k)[..., None] + Z * (z[None] * k)[..., None]
    s = surface(g, layer)
    i = len(prof) // 2
    mid = len(p) // 2 * len(prof) + i
    if s.n[mid] @ Z < 0 and prof[i][1] >= max(prof[0][1], prof[-1][1]) - 1e-6:
        s.f, s.n = s.f[:, ::-1], -s.n
    return s


def sinter_rim(hole, path, out, up, ring, high=0.21, thick=0.30):
    """泉華堆出來的邊：圓圓的、一層一層流下來的樣子"""
    hole.curb_solid(path, out, up, ring, high, thick, 0.55, 'curb')
    s = _sweep(path, out, ring, [(0.0, -0.03), (0.005, high * 0.55), (0.05, high * 0.90), (thick * 0.45, high * 1.04), (thick * 0.85, high * 0.84), (thick * 1.04, high * 0.40), (thick * 1.00, -0.10), (thick * 1.18, -0.26), (thick * 1.08, -0.60)], wobble=0.14)
    s.tint = m.sinter(s.p, 2)
    hole.show.append(s.on_vertices())


def pool_rim(hole, path, out, up, ring):
    """溫泉的岸：橘色、鐵鏽色的一圈，斜斜地伸進水裡"""
    s = _sweep(path, out, ring, [(-0.16, 0.006), (0.0, 0.004), (0.07, -0.07), (0.13, -0.30)], wobble=0.0)
    if s.n[:, 2].mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    k = np.tile([0.0, 0.5, 1.0, 1.0], len(s.p) // 4)
    s.tint = m.blend(k, V(1.75, 1.35, 0.80), V(1.70, 0.72, 0.22))
    hole.show.append(s.on_vertices())
    hole.curb_solid(path, out, up, ring, -0.02, 0.05, 0.4, 'curb')


def vent_rim(hole, path, out, up, ring):
    """噴泉口：一圈泉華，往下是黑的管子"""
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    c = p.mean(0)
    r = np.hypot(*(p[:, :2] - c[:2]).T).mean()
    a = np.linspace(0, 2 * np.pi, 29)
    t = tube(np.column_stack([c[0] + np.cos(a) * (r + 0.03), c[1] + np.sin(a) * (r + 0.03), np.full(29, c[2] - 0.012)]), 0.045, 7, 'clay', caps=None)
    t.tint = m.sinter(t.p, 5) * V(1.0, 0.86, 0.62)
    hole.show.append(t.on_vertices())
    q = np.stack([np.column_stack([c[0] + np.cos(a) * r, c[1] + np.sin(a) * r, np.full(29, z)]) for z in (c[2], c[2] - 0.5, c[2] - 1.1)])
    wall = surface(q, 'clay')
    d = wall.p - c
    if (wall.n[:, :2] * d[:, :2]).sum() > 0:
        wall.f, wall.n = wall.f[:, ::-1], -wall.n
    wall.tint = V(1.3, 0.85, 0.42) * np.repeat([0.8, 0.22, 0.04], 29)[:, None]
    hole.show += [wall.on_vertices(), pm.up_side(lathe([(0.0, c[2] - 1.1), (r + 0.02, c[2] - 1.1)], 28, 'clay', 0.03, up=None)).move(c[0], c[1], 0).on_vertices()]


# ── 岩漿、石柱、煙 ──
def lava(w):
    """兩條岩漿流、火口裡的湖，還有流進海裡冒的煙"""
    for i, (p, wd) in enumerate(FLOW):
        q = kit.resample(np.column_stack([p, wd]), step=0.55)
        w.add(m.flow(q[:, :3], q[:, 3] + 0.9, hot=0.12 + 0.40 * np.exp(-np.linspace(0, 5, len(q))).repeat(11), cols=11, bulge=0.12))
        a = p[0]
        w.add(m.spatter(1.15, i).move(a[0], a[1], a[2] + 0.1))
        rig.puff(w, a + Z * 0.8, 'Star', (0, 0, 3.4), (0.4, 0.4, 0.1), 1.3, 0.13, 1.3, ('#ffb060', '#ff7a2a'), 2.0, 0.95, 6.0, 9)
        rig.puff(w, a + Z * 1.2, 'Smoke', (0.4, 0.1, 1.3), (0.5, 0.5, 0.2), 0.25, 1.5, 5.0, ('#6a5a58',), 0.7, 0.35, -0.02, 2.4)
    w.add(m.lake(Point(K[0], K[1]).buffer(10.6, quad_segs=16), LAKE, 0.75, 0.20, 0.35))
    for x, y, s in ((27.4, -59.5, 1.0), (-55.0, 3.2, 0.7)):
        rig.puff(w, V(x, y, 0.4), 'Smoke', (0.35, 0.25, 1.5), (5.0 * s, 1.6, 0.2), 0.30, 3.2 * s, 6.5, ('#d9cdc6', '#b9a8a4'), 0.9, 0.32, 0.0, 5.5)
    # 火口上面的煙柱
    rig.puff(w, V(K[0], K[1], LAKE + 3.0), 'Smoke', (0.55, 0.35, 2.3), (5.0, 5.0, 1.0), 0.35, 6.5, 12.0, ('#5b4c50', '#7a6460', '#8f6a5a'), 0.75, 0.40, -0.03, 4.2)
    rig.puff(w, V(K[0], K[1], LAKE + 0.2), 'Star', (0.1, 0.0, 2.2), (7.5, 7.5, 0.1), 0.9, 0.09, 3.0, ('#ffb060', '#ff6a1e'), 2.2, 0.9, 0.3, 16)
    # 湖面不時噴一下
    for i, (q, r) in enumerate(((150, 7.6), (235, 6.2), (75, 6.8), (300, 5.4))):
        o = polar(q, r, LAKE + 0.05)
        clock = (7.0 + i * 1.3, i * 0.27, 0.16)
        rig.puff(w, o, 'Drop', (0, 0, 5.6), (0.25, 0.25, 0.05), 1.1, 0.16, 1.2, ('#ffa030', '#ff6418'), 2.6, 0.95, 9.8, 55, clock)
        rig.puff(w, o, 'Smoke', (0.1, 0, 1.4), (0.3, 0.3, 0.05), 0.3, 0.9, 1.8, ('#4a3c3a',), 0.8, 0.35, 0.0, 7, clock)


def basalt(w):
    """玄武岩石柱：岩漿河的兩岸、火口裡面、東南邊的海岸"""
    foot = lambda q: w.height(q[:, 0], q[:, 1])
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    for F, near, far in w.banks:
        for v0, v1, back in ((near - 1.7, near + 0.25, 1), (far - 0.25, far + 1.7, -1)):
            q = m.hexes(rect(-15, v0, 15, v1), 0.52, int(v0 * 10))
            c = np.array([F(*e)[:2] for e in q])
            d = (q[:, 1] - near if back == 1 else far - q[:, 1])
            on = shapely.contains_xy(lanes.buffer(0.1), c[:, 0], c[:, 1])
            clear = shapely.distance(shapely.points(c), lanes) > 0.62
            n = kit.N0(q, 0.35, 3)
            wild = foot(c) + 0.15 + 0.75 * np.clip(n + 0.25, -0.2, 1) - 0.55 * smooth(-1.0, 0.3, d)
            top = np.where(on, F.o[2] - 0.20, wild)
            keep = np.where(on, d < -0.42, clear)
            w.add(*m.columns(c[keep], top[keep], F.o[2] - 2.6, 0.52, int(v0), moss=0.25))
    # 火口：石階、平台、小島底下
    for lo, hi, top, r0, r1 in ((-58, 12, 16.42, 9.42, 10.4), (12, 108, None, 10.5, 11.2), (0, 360, 16.40, 0.0, 2.92)):
        ring = Point(K[0], K[1]).buffer(r1, quad_segs=24).difference(Point(K[0], K[1]).buffer(r0) if r0 else Polygon())
        q = m.hexes(ring, 0.46, int(lo) + 90)
        a = np.degrees(np.arctan2(q[:, 1] - K[1], q[:, 0] - K[0]))
        q = q[(a > lo) & (a < hi)] if hi < 360 else q
        a = np.degrees(np.arctan2(q[:, 1] - K[1], q[:, 0] - K[0]))
        z = np.full(len(q), top) if top else np.interp(a, [12, 20, 34, 50, 68, 86, 98, 107], [16.42, 16.48, 16.8, 17.35, 18.0, 18.65, 19.10, 19.30])
        w.add(*m.columns(q, z - 0.24, LAKE - 0.8, 0.46, int(lo) + 91, m.BASALT * 1.2))
    # 巨人堤道：一階一階走進海裡
    area = Polygon([(33, -52), (39, -56.5), (47, -51), (49, -43), (45, -38), (39, -41)])
    q = m.hexes(area, 0.62, 5)
    d = inland(q[:, 0], q[:, 1])
    z = np.maximum(foot(q), -0.6) + 0.35 + 0.55 * kit.N0(q, 0.16, 3) + 0.9 * smooth(-1.5, 3.5, d) * (0.4 + kit.N0(q + 9, 0.10, 2)) - 0.3 * smooth(1.0, -4.0, d)
    w.add(*m.columns(q, z, -2.2, 0.62, 6, m.BASALT * 1.15, moss=0.2))
    w.clear.append(area.buffer(0.5))


def forest(w):
    """棕櫚樹、大葉子、灌木；靠近岩漿的都燒焦了"""
    rng = np.random.default_rng(11)
    w.kinds = {f'palm{i}': pm.palm(5.4 + 0.5 * i, i * 3 + 2, (0.8, 1.3, 0.5)[i], tint=('#7f9c3e', '#8a9f43', '#6f973c')[i]) for i in range(3)}
    w.kinds |= {f'far{i}': pm.palm(5.6, i * 5 + 41, (0.6, 1.2)[i], tint=('#7f9c3e', '#86983f')[i], far=True) for i in range(2)}
    w.kinds |= {'leaf0': pm.bigleaf(1.0, 1), 'leaf1': pm.bigleaf(1.0, 2, '#74a040', 7, 0.5), 'bush': pm.hibiscus(1.0, 3), 'bush1': pm.hibiscus(1.0, 5, '#f0a63a'), 'jungle0': town.tree(5.8, 31, '#4f8038', far=True), 'jungle1': town.tree(6.4, 35, '#5f8d3e', far=True), 'burnt0': m.stump(2.4, 1), 'burnt1': m.stump(3.2, 4), 'burnt2': m.stump(1.6, 8)}
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    air = shapely.unary_union([LineString(kit.spline(np.array(h.fly), step=0.5)[:, :2]).buffer(2.4) for h in w.holes])
    no = shapely.unary_union([lanes.buffer(1.5), air, *[Point(x, y).buffer(r + 0.5) for x, y, r, _ in w.pads], *[Point(x, y).buffer(1.2) for _, x, y, *_ in w.stood], *w.clear])
    shapely.prepare(no), shapely.prepare(lanes)
    (x0, y0), (x1, y1) = w.size
    at, trees = [], []

    def grow(tries, most, room, lo, hi, kinds, clump=-9.0, scale=(0.75, 1.15), near=(1.5, 999), sink=0.1, heat=(4.0, 999)):
        done = 0
        xs, ys = rng.uniform(x0 + 1, x1 - 1, tries), rng.uniform(y0 + 1, y1 - 1, tries)
        hot, zs, wood = to_flow(xs, ys), w.height(xs, ys), kit.N0(np.stack([xs, ys], -1), 0.07, 2)
        for x, y, t, z, c in zip(xs, ys, hot, zs, wood):
            if not lo < z < hi or c < clump or not heat[0] < t < heat[1]:
                continue
            q = Point(x, y)
            if no.contains(q):
                continue
            gap = lanes.distance(q)
            if not near[0] < gap < near[1]:
                continue
            s = rng.uniform(*scale)
            if any((x - a) ** 2 + (y - b) ** 2 < (room * (s + e) / 2 + 0.35 * r2) ** 2 for a, b, e, r2 in at):
                continue
            at.append((x, y, s, room))
            trees.append([kinds(gap, rng), float(x), float(y), float(z) - sink, rng.uniform(0, 6.28), s])
            done += 1
            if done >= most:
                break
    grow(9000, 110, 2.6, 0.75, 7.0, lambda g, r: f'palm{r.integers(3)}' if g < 9 else f'far{r.integers(2)}', -0.30, near=(2.0, 999))
    grow(9000, 130, 2.4, 2.4, 8.5, lambda g, r: f'jungle{r.integers(2)}', -0.15, (0.6, 1.1), near=(5.0, 999))
    grow(9000, 130, 1.3, 1.1, 8.0, lambda g, r: f'leaf{r.integers(2)}', -0.2, (0.6, 1.3), near=(1.0, 10), sink=0.04)
    grow(6000, 46, 1.5, 1.2, 8.0, lambda g, r: ('bush', 'bush1')[r.integers(2)], -0.1, (0.7, 1.3), near=(1.0, 9), sink=0.06)
    grow(9000, 60, 2.2, 1.5, 13.0, lambda g, r: f'burnt{r.integers(3)}', -9, (0.7, 1.4), near=(1.4, 999), heat=(1.2, 5.0))
    w.trees = trees
    keep = shapely.unary_union([lanes.buffer(0.7), *[Point(t[1], t[2]).buffer(0.4) for t in trees], *[Point(x, y).buffer(1.0) for _, x, y, *_ in w.stood]])
    hot = shapely.unary_union([shapely.union_all([Point(p[i, 0], p[i, 1]).buffer(wd[i] / 2 + 0.4) for i in range(0, len(p), 2)]) for p, wd in FLOW])
    land = shapely.unary_union([Point(a, b).buffer(r + 1.0) for a, b, r in LAND])
    dry = land.buffer(-4).intersection(lanes.buffer(10)).difference(Point(K[0], K[1]).buffer(26))
    dark = [rock((0.8, 0.65, 0.55), i, 1, 10, 'cliff', V(0.85, 0.74, 0.72), snow=0).on_vertices() for i in range(5)]
    slopes = Point(K[0], K[1]).buffer(33).difference(Point(K[0], K[1]).buffer(RIM + 0.6))
    rig.scatter(w, dark, 150, shapely.unary_union([keep, hot]), 21, (0.4, 2.0), slopes, -0.2, 0.15)
    rig.scatter(w, [rock((1.3, 1.0, 1.5), i + 8, 2, 16, 'cliff', V(1.0, 0.78, 0.70), snow=0).on_vertices() for i in range(4)], 34, shapely.unary_union([lanes.buffer(1.6), hot]), 22, (0.6, 1.5), Point(K[0], K[1]).buffer(RIM + 2.2).difference(Point(K[0], K[1]).buffer(RIM - 0.9)), -9, 0.5)
    edge = shapely.unary_union([hot.buffer(2.6).difference(hot)])
    rig.scatter(w, dark, 190, shapely.unary_union([keep, hot]), 23, (0.35, 1.3), edge, -9, 0.12)
    rig.scatter(w, [m.bomb(0.42, i) for i in range(3)], 26, shapely.unary_union([keep, hot]), 24, (0.6, 1.3), slopes.union(edge), -0.1, 0.16)
    rig.scatter(w, [rock((0.8, 0.65, 0.5), i, 1, 9, 'cliff', V(1.15, 1.0, 0.86), snow=0).dust(0.5, 0.7, 1.05, i, 'grass').on_vertices() for i in range(5)], 60, keep, 11, (0.35, 1.4), dry, -0.1, 0.15)
    rig.scatter(w, [town.tuft(0.42, i, '#a9a75a') for i in range(5)], 300, shapely.unary_union([keep, hot.buffer(1.5), DIG.buffer(0.3) if DIG is not None else Polygon()]), 12, (0.6, 1.5), dry, -0.25, 0.02)
    rig.scatter(w, [town.fern(0.6, i) for i in range(3)], 70, shapely.unary_union([keep, hot.buffer(1.5), DIG.buffer(0.3) if DIG is not None else Polygon()]), 13, (0.7, 1.4), dry, -0.1, 0.02)


# 石灰華的台階：外圍（下面）的點、裡面（上面）的點、外圍的地多高、有幾階。左邊接山坡、中間在兩塊果嶺之間、右邊一路流到山坡下
TERRACE = np.array([
    (-10.5, 13.9, -10.3, 18.7, -0.8, 6.0), (-8.3, 13.7, -8.4, 18.8, -0.8, 6.0), (-6.5, 13.6, -6.7, 18.75, -0.7, 6.0), (-4.85, 13.95, -5.2, 18.25, -0.6, 6.0),
    (-3.2, 14.55, -3.6, 16.9, -0.6, 6.0), (-1.6, 15.10, -1.7, 16.9, -0.6, 6.0), (0.5, 15.02, 0.5, 16.85, -0.6, 6.0), (2.6, 14.92, 2.7, 16.8, -0.6, 6.0), (4.0, 13.90, 4.1, 17.3, -0.6, 6.1),
    (5.45, 12.90, 5.0, 18.0, -0.8, 6.3), (6.1, 11.7, 5.6, 18.7, -1.1, 7.0), (7.6, 11.7, 5.95, 19.3, -1.9, 8.6), (9.1, 13.0, 6.2, 20.1, -2.7, 10.4), (10.1, 15.3, 6.4, 21.0, -3.1, 11.6), (10.5, 17.8, 6.52, 22.0, -2.9, 11.4),
    (10.4, 20.2, 6.55, 23.0, -2.5, 10.2), (9.8, 22.4, 6.5, 24.0, -1.7, 8.6), (9.2, 24.3, 6.35, 25.1, -1.4, 7.6)])
POOL, STAIR = 2.62, 0.46          # 最上面那一池的水面、一階多高


def terraces(low, high, step=0.12):
    """每一欄從上層果嶺的邊往外往下走，每一池的邊在同一列上，邊緣才乾淨。回傳 u-v-高的格子、每一列是不是水面、第幾池"""
    from scipy.interpolate import PchipInterpolator
    mid = (TERRACE[:, :2] + TERRACE[:, 2:4]) / 2
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=1))]
    S = np.linspace(0, s[-1], int(s[-1] / step))
    q = PchipInterpolator(s, TERRACE)(S)
    outer, inner = q[:, :2], q[:, 2:4]

    def hug(p, line, a, b):
        """這一段貼著果嶺的矮牆"""
        near = np.array([nearest_points(line, Point(*k))[0].coords[0] for k in p])
        k = (smooth(a - 0.8, a + 0.4, S) * smooth(b + 0.8, b - 0.4, S))[:, None]
        return p * (1 - k) + near * k
    outer = hug(outer, low.buffer(0.33, quad_segs=6).exterior, s[3], s[10])
    inner = hug(inner, high.buffer(0.16, quad_segs=6).exterior, s[3], s[-1] + 3)
    ground, count = q[:, 4], q[:, 5]
    run = np.linalg.norm(outer - inner, axis=1)
    rng = np.random.default_rng(5)
    rows, wet, pool = [], [], []
    last = np.zeros(len(S))
    for j in range(13):
        # 池子的邊是一段一段往外鼓的圓弧
        long, turn = rng.uniform(1.2, 2.3), rng.uniform(0, 9)
        arc = np.abs(np.sin(np.pi * (S / long + turn + 0.35 * np.sin(S * 0.8 + j * 1.9)))) ** 0.6
        edge = np.clip((j + 1 + 0.56 * (arc - 0.72) + 0.30 * kit.N0(np.column_stack([S * 0.45, 0 * S + j * 7.7, 0 * S]), 1.0, 2)) / count, 0, 1)
        z = POOL - STAIR * j
        foot = np.minimum(last + 0.03 / run * (j > 0), 1)
        for f, up, w_ in ((0, 0, 1), (0.40, 0, 1), (0.70, 0, 1), (0.79, 0.030, 0), (0.88, 0.052, 0), (0.95, 0.030, 0), (1.0, -0.06, 0), (None, -0.24, 0)):
            x = foot + (edge - foot) * f if f is not None else np.minimum(edge + 0.02 / run, 1)
            h = np.maximum(np.where(x >= 1, np.where(foot >= 1, ground, z + up), z + up), ground)
            rows.append(np.column_stack([inner + (outer - inner) * x[:, None], h]))
            wet.append(w_)
            pool.append(j)
        last = edge
    # 最外面往下延伸到地底；頭尾沉進山坡裡
    rows += [np.column_stack([outer, ground]), np.column_stack([outer, ground - 1.8])]
    g = np.stack(rows, 1)
    g[..., 2] -= (1.7 * smooth(1.5, 0.0, np.minimum(S, S[-1] - S)) ** 1.5)[:, None]
    return g, np.array(wet + [0, 0]), np.array(pool + [13, 13]), S


def cascade(w):
    """間歇泉的石階：一層一層的小水池，熱水從上面流下來"""
    F = w.spring
    g, wet, pool, S = w.stairs
    k, r = g.shape[:2]
    p = np.concatenate([np.einsum('ij,rcj->rci', F.m, g[..., :2]) + F.o[:2], g[..., 2:] + F.o[2]], -1)
    down = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g, axis=1), axis=2).mean(0))]
    uv = np.stack(np.broadcast_arrays(S[:, None], down[None]), -1) / kit.REPEAT['clay']
    part = pm.up_side(surface(p, 'clay', uv))
    c = m.sinter(part.p, 3)
    # 熱水流過的牆是鐵鏽橘，愈靠池子的邊愈白
    drop = np.tile(np.isin(np.arange(r) % 8, (0, 7)), k)
    c = m.blend(drop * (0.35 + 0.35 * kit.N0(part.p, 0.7, 2)), c, V(1.70, 0.92, 0.38))
    k_ = np.tile(wet, k).astype(float)
    part.tint = m.blend(k_, c, V(0.62, 1.12, 1.18))
    part.layer2[:] = kit.LAYER['gloss']
    part.mix = k_ * 0.6
    t = part.p[part.f]
    part = part.only(np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1) > 1e-6)
    w.add(part.on_vertices())
    w.marks.append(dict(kind='stream', at=F(0, 16.0, 1.4), size=5.0))
    rig.puff(w, F(0, 16.5, 2.4), 'Smoke', (0.15, 0.1, 0.55), (7.0, 1.2, 0.4), 0.12, 1.5, 4.0, ('#f3ebe2',), 0.8, 0.16, -0.02, 5)
    rig.puff(w, F(0, 22.6, 3.0), 'Smoke', (0.15, 0.1, 0.45), (2.0, 1.6, 0.1), 0.12, 1.3, 4.2, ('#f3ebe2',), 0.85, 0.20, -0.02, 4)


def camp(w):
    """營地的繩子和火把"""
    foot = lambda q: float(w.height(q[0], q[1]))
    for r in w.ropes:
        w.add(m.dig(np.array([(*q, foot(q)) for q in r])))
    for part, x, y, yaw, sink in w.stood:
        w.add(part.copy().put((x, y, foot((x, y)) - sink), yaw))


def dusk():
    """太陽快下山的天光：頭上是藍紫色，天邊是橘色"""
    import stage
    sky = stage.sky((0.19, 0.22, 0.44), (1.0, 0.50, 0.27), 1.0)
    r = next(n for n in sky.node_tree.nodes if n.type == 'VALTORGB').color_ramp
    r.elements[1].position = 0.62
    e = r.elements.new(0.22)
    e.color = (0.86, 0.48, 0.40, 1)
    return sky


def build(pick=None):
    from pirate import isles
    w = World('volcano', ground, SIZE)
    w.snowy, w.cover, w.rough, w.moss = False, 'grass', 0.16, 0.0
    w.shore, w.sea, w.ground_layers = (1.05, 1.75), 0.0, ('cliff', 'sand')
    w.sand, w.paint, w.cling = V(0.26, 0.26, 0.32), paint, 0.56
    w.tune = dict(glow=2.0, tree=True, cover=(0.62, 0.70, 0.30))
    w.lamps, w.clear, w.planted, w.stood, w.banks, w.ropes, w.spring = [], [], [], [], [], [], None
    bare = lambda *a, **k: None
    dark, warm = V(0.80, 0.70, 0.68), V(1.95, 1.60, 1.16)
    w.styles.update(
        ahu=functools.partial(curbs.stone, high=0.30, thick=0.40, snow=0, lo=0.5, hi=1.0, tint=V(1.42, 1.24, 1.06), cap=None), basalt=functools.partial(curbs.stone, high=0.28, thick=0.36, snow=0, lo=0.35, hi=0.8, tint=dark, cap=None),
        sandy=functools.partial(curbs.stone, high=0.26, thick=0.34, snow=0, lo=0.45, hi=0.95, tint=warm, cap=None), brink=functools.partial(curbs.stone, high=-0.012, thick=0.05, skirt=0.5, snow=0, lo=0.4, hi=0.9, tint=dark * 1.15, cap=None),
        kerb=functools.partial(curbs.stone, high=0.10, thick=0.16, skirt=0.5, snow=0, lo=0.35, hi=0.7, tint=dark, cap=None), plank=functools.partial(curbs.timber, high=0.24, thick=0.08, skirt=0.20, snow=0, base=WOOD),
        sinter=sinter_rim, vent=vent_rim, poolrim=pool_rim, bare=bare)
    w.sun = dict(toward=SUN, power=4.4, color=(1.0, 0.60, 0.33), angle=1.6)
    w.sun_flat = unit(V(*SUN))[2]
    w.sky_light = dusk
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for h in w.holes:
        h.finish(w.styles)
    w.solve()
    w.settle()
    lava(w)
    rig.ocean(w, 0.0, tints=((0.0, '#9fb9b0'), (0.4, '#5f9a9a'), (1.2, '#2f7f90'), (2.6, '#1d6680'), (5.0, '#17506e'), (12.0, '#143f5c')), reef=0.5)
    isles(w)
    basalt(w)
    if w.spring is not None:
        cascade(w)
    camp(w)
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = (pick[i] if pick else i + 1) + 9
        w.add(rig.tee_sign(n, h.name, h.par, base=WOOD, plate='#5a2f22', snow=False).put((at[0], at[1], float(w.height(at[0], at[1])) + 0.05), h.yaw + yaw))
    forest(w)
    return w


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
