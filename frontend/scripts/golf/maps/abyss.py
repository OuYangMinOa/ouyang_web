"""黑洞邊緣（月球基地的後五洞）：漂在太空裡的岩石和太空站殘骸，底下什麼都沒有，掉下去就回上一個地方。

  南（由西往東）：10 行星環　11 引力彈弓　12 顛倒艙
  北（由東往西）：13 蟲洞　14 事件視界
"""
import functools
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import abyss_models as m
import kit
import lane
import moon_models as moon
import rig
from abyss_models import GLOW, PALE, WHITE, Z, coat, g_, lay
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from lane import Hole
from moon import film, panel, sign_at
from park import bare, wall_only
from park_models import upward
from rig import Frame
from toys import flush, lip, refine
from world import World

TURF, NIGHT = '#4fb3a4', '#8a86dc'
HULL = g_('#8d97a8')
SUN = (-0.66, -0.44, 0.61)
HOLE_WAY = unit(V(0.30, 0.93, 0.20))      # 天上的大黑洞在哪個方向（跟 moods.ts 一樣）
SIZE = ((-46, -46), (46, 46))


# ── 共用 ──
def slabby(solid, shape, lo, hi, top='turf', side='stone'):
    """任意輪廓的厚板：上面一種表面、側面一種"""
    for q in shapely.get_parts(shape):
        q = shapely.geometry.polygon.orient(q)
        P, F = [], []
        for i, t in enumerate(shapely.get_parts(shapely.constrained_delaunay_triangles(q))):
            xy = np.array(shapely.geometry.polygon.orient(t).exterior.coords)[:3]
            P += [(*c, hi) for c in xy]
            F.append((3 * i, 3 * i + 1, 3 * i + 2))
        solid.add(np.array(P), np.array(F), top)
        for l in [q.exterior, *q.interiors]:
            c = np.array(l.coords)[:-1, :2]
            k = len(c)
            i, j = np.arange(k), (np.arange(k) + 1) % k
            solid.add(np.vstack([np.column_stack([c, np.full(k, lo)]), np.column_stack([c, np.full(k, hi)])]), np.column_stack([i, j, j + k, i + k]), side)


def lawn(shape, z, tint=TURF, grid=1.2):
    """會動的草皮（碰撞另外做）"""
    p, f, _ = rig.sheet(shape, z, grid, (0.3,), exact=True)
    return upward(kit.Part(p, f, None, p[:, :2] / kit.REPEAT['turf'], 'turf', hexa(tint)))


def wobble(shape, seed=0, k=0.22, step=0.5):
    """輪廓變得坑坑疤疤"""
    out = []
    for q in shapely.get_parts(shape):
        l = shapely.segmentize(shapely.geometry.polygon.orient(q).exterior, step)
        c = np.array(l.coords)[:-1, :2]
        t = np.roll(c, -1, 0) - np.roll(c, 1, 0)
        n = unit(np.column_stack([t[:, 1], -t[:, 0]]))
        out.append(Polygon(c + n * (k * (0.25 + 1.5 * kit.N0(c + seed * 7.7, 0.55, 3) + 0.5 * kit.N0(c + seed * 3.3, 1.7, 2)))[:, None]).buffer(0))
    return shapely.union_all(out)


def rocks(w, shape, z, deep=2.6, seed=0, room=0.42, cut=None, k=1.0, extra=()):
    """球道底下的浮石：比球道低一點、寬一點。`cut`：不能伸進去的地方；`extra`：另外多長出來的地方"""
    body = wobble(shapely.union_all([shape.buffer(room), *extra]).buffer(0.8).buffer(-0.8), seed)
    body = shapely.union(body, shape.buffer(0.20))
    if cut is not None:
        body = body.difference(cut)
    for i, q in enumerate(shapely.get_parts(body)):
        if q.area < 1:
            continue
        q = Polygon(q.exterior)
        w.add(m.under(q, deep, seed + i, k=k).move(0, 0, z - 0.10))
        rim = q.difference(shape.buffer(0.10))
        p, f, _ = rig.sheet(rim, 0.0, 0.8, (0.2,), exact=True)
        p[:, 2] = z - 0.11 + 0.05 * kit.N0(p[:, :2] + seed, 1.1, 2) * (shapely.distance(shapely.points(p[:, :2]), shape) > 0.25)
        top = upward(mesh(p, f, 'cliff', 40, m.ROCK * k * 1.12))
        w.add(top)
    return body


def floating(w, h, F, shape, z=0.0, **k):
    return rocks(w, F.shape(shape), F.o[2] + z, **k)


def well(h, at, r, limit):
    h.zones.append(dict(kind='well', shape='ball', at=np.asarray(at, float), half=(r, r, r), limit=limit))


def show_only(h, part, origin, light, **k):
    """只有樣子、沒有碰撞的東西也掛在這一洞底下，跟機關同一個時鐘"""
    s = lane.Solid()
    rig.cube(s, (-0.05, -0.05, -60.0), (0.05, 0.05, -59.9), 'rail')
    h.movers.append(dict(origin=np.asarray(origin, float), solid=rig.pack(s), show=[part], light=[np.asarray(q, float) for q in np.atleast_2d(light)], **k))


def flipped(w, h, F, make):
    """倒掛在天花板上的球道：照平常的樣子做好，再繞著往前的那條軸翻半圈。`make(g)` 裡的左右是反的、高度是負的"""
    g = Hole(w, h.name, h.par, TURF)
    g.guide = [F(0, 0), F(0, 1)]
    make(g)
    g.finish(w.styles)
    d = F.way(0, 1)
    R = 2 * np.outer(d, d) - np.eye(3)
    turn = lambda p: (p - F.o) @ R.T + F.o
    for p, f, mt in zip(g.solid.p, g.solid.f, g.solid.m):
        h.solid.p.append(turn(p)), h.solid.f.append(f - g_base(g, f) + h.solid.k), h.solid.m.append(mt)
        h.solid.k += len(p)
    for part in g.show:
        part.p, part.n = turn(part.p), part.n @ R.T
        h.show.append(part)
    for _, p, _ in g.outlines:
        q = turn(p)
        h.outlines.append((shapely.MultiPoint(q[:, :2]).convex_hull, q, False))


def g_base(g, f):
    """這一份面在 `g.solid` 裡從第幾個點開始"""
    i = next(i for i, q in enumerate(g.solid.f) if q is f)
    return sum(len(p) for p in g.solid.p[:i])


# ── 10 行星環 ──
def h1(w):
    """三圈碎石繞著行星轉，方向一圈順、一圈逆：看準空隙滾過去，或是一塊一塊跳。行星會拉球，洞口在它背後"""
    h = Hole(w, '行星環', 5, TURF)
    F = Frame(-29.0, -40.5, 0.0, 0.0)
    h.tee = F(0, 0)
    cv = 17.4
    C = F(0, cv)
    bands = ((12.0, 10.03, 9, 36.0, 1), (9.95, 7.98, 7, -31.0, 2), (7.90, 5.93, 5, 26.0, 3))
    R = lambda r: Point(0, cv).buffer(r, 96)
    dock = max(shapely.get_parts(shapely.union_all([rect(-1.5, -1.1, 1.5, 1.1), rect(-1.35, 0, 1.35, 9)]).difference(R(12.07))), key=lambda q: -q.centroid.y)
    far = lambda x, y: np.hypot(F.back(x, y)[0], F.back(x, y)[1] - cv)
    h.patch(F.shape(dock), F.o[2], edge=lambda x, y: 'flush' if abs(far(x, y) - 12.07) < 0.06 else 'led', fillet=0, ground=False)
    floating(w, h, F, dock, seed=1, deep=2.8, cut=F.shape(R(12.2)), extra=[F.shape(m.blob(2.7, 0.5, 1.0, 3)), F.shape(m.blob(-2.5, 0.2, 1.1, 5))])
    rng = np.random.default_rng(12)
    for r1, r0, n, T, s_ in bands:
        z = F.o[2] - 0.02 * s_
        s, show = lane.Solid(), []
        for i in range(n):
            a0 = (i + rng.uniform(-0.07, 0.07)) * 2 * np.pi / n
            half = rng.uniform(0.49, 0.57) * np.pi / n
            q = np.linspace(a0 - half, a0 + half, 14)
            jag = lambda k: 0.10 * rng.uniform(-1, 1, k)
            mid = np.linspace(r1, r0, 5)[1:-1]
            pts = [*[(r1 * np.sin(t), r1 * np.cos(t)) for t in q], *[((r + 0) * np.sin(q[-1] + e / r), r * np.cos(q[-1] + e / r)) for r, e in zip(mid, jag(3))], *[(r0 * np.sin(t), r0 * np.cos(t)) for t in q[::-1]], *[(r * np.sin(q[0] + e / r), r * np.cos(q[0] + e / r)) for r, e in zip(mid[::-1], jag(3))]]
            rock = F.shape(translate(Polygon(pts).buffer(-0.28).buffer(0.28, quad_segs=4), 0, cv))
            slabby(s, rock, z - 0.5, z)
            show += [lawn(rock, z, TURF), m.under(rock, rng.uniform(0.9, 1.5), i + 10 * s_, 0.26, 1.0).move(0, 0, z)]
        h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=C, period=T, phase=0.0, solid=rig.pack(s), show=[join(show).on_vertices()], light=[C + V(np.cos(t), np.sin(t), 0) * (r0 + r1) / 2 + Z * 0.5 for t in np.arange(8) * np.pi / 4]))
    # 行星和果嶺
    zi = -0.09
    cup = (0.5, cv + 3.75)
    isl = R(5.86)
    h.patch(F.shape(isl), F.o[2] + zi, cup=tuple(F(*cup)[:2]), edge='flush', fillet=0, ground=False)
    floating(w, h, F, isl, zi, seed=2, deep=4.4, room=0.30, cut=None)
    pr = 1.72
    h.round_solid(C + Z * zi, 1.36, 2.0, 'rail', 28)
    show_only(h, m.gas(pr, 3).move(*(C + Z * (zi + 1.15))).on_vertices(), C + Z * (zi + 1.15), [C + V(np.cos(t), np.sin(t), 0) * 2.6 + Z * 1.4 for t in np.arange(4) * np.pi / 2], kind='spin', axis=(0.16, 0.0, 0.987), period=26.0, phase=0.0)
    well(h, C + Z * 0.1, 5.4, 6.0)
    # 衛星：繞著行星轉，會把果嶺上的球掃開
    q = C + V(3.15, 0, zi + 0.42)
    s = lane.Solid()
    rig.hull(s, kit.ico(2)[0] * 0.42 + q, 'rail')
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=C, period=5.2, phase=0.0, solid=rig.pack(s), show=[m.moonlet(0.43).move(*q).on_vertices()], light=[C + V(np.cos(t), np.sin(t), 0) * 3.15 + Z * 1.1 for t in np.arange(4) * np.pi / 2]))
    h.guide = [h.tee, F(0, 5.2), F(-0.9, 11.9, zi), F(-2.5, cv - 1.4, zi), F(-2.7, cv + 1.0, zi), F(-1.5, cv + 3.2, zi), F(*cup, zi)]
    sign_at(h, F, 2.75, 0.5, -0.15, -0.12)
    h.fly = [F(3.6, cv + 7.2, 3.4), F(9.4, cv + 0.6, 5.0), F(7.0, 5.0, 4.6), F(0.5, -4.4, 2.4)]
    return h


# ── 11 引力彈弓 ──
BH = (3.6, 10.5)
PULL_R, PULL = 8.0, 34.0


def sling(v=8.3, aim=0.0, n=900):
    """球在黑洞旁邊怎麼彎（畫地上的箭頭用）"""
    p, u, out = np.zeros(2), v * np.array([np.sin(aim), np.cos(aim)]), []
    dt = 1 / 240
    for _ in range(n):
        to = np.array(BH) - p
        d = np.hypot(*to)
        u = u + (to / d * PULL * max(0, 1 - d / PULL_R) ** 2 * 5 / 7) * dt
        s = np.hypot(*u)
        roll, drag = (0.4, 0.08) if p[1] > 5 else (0.95, 0.21)
        u = u * max(0, 1 - (roll + drag * s) * dt / s)
        p = p + u * dt
        out.append(p.copy())
        if p[0] > 12:
            break
    return np.array(out)


def h2(w):
    """黑洞會把球路彎過去：對準前面、力道剛好，球就甩進右邊的門；太小力會被吞掉，從白洞吐回來"""
    h = Hole(w, '引力彈弓', 5, TURF)
    F = Frame(-6.5, -41.0, 0.5, 0.0)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 5.0)]), 2.6, 'turf', left='led', right='led', ground=False)
    rig.pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='led', ground=False)
    g0, g1 = 10.9, 14.3
    field = Polygon([(-2.4, 5.0), (2.4, 5.0), (6.6, 3.7), (10.4, 5.4), (12.0, 8.8), (12.0, 16.4), (9.6, 19.6), (4.8, 21.0), (-0.4, 20.0), (-3.4, 16.8), (-3.4, 8.2)])
    gate = h.strip(F.pts([(12.0, (g0 + g1) / 2), (13.5, (g0 + g1) / 2)]), g1 - g0, 'turf', left='led', right='led', ground=False)
    hr = 0.92
    pit = Point(*BH).buffer(hr, 16)
    h.patch(F.shape(field), F.o[2], 'metal', gates=[a.end, gate.start], edge='led', holes=[F.shape(pit)], hole_edge='bare', fillet=0.8, ground=False, look='gloss', tint=g_('#1a2038'))
    green = Polygon([(13.5, g0), (13.5, g1), (15.4, 16.5), (19.0, 16.5), (21.0, 14.4), (21.0, 10.4), (18.8, 8.3), (15.4, 8.7)])
    cup = (19.0, 10.2)
    h.patch(F.shape(green), F.o[2], gates=[gate.end], cup=tuple(F(*cup)[:2]), edge='led', fillet=0.5, ground=False)
    whole = shapely.union_all([rect(-1.5, -1.1, 1.5, 1.1), rect(-1.3, 0, 1.3, 5.2), field, rect(11.8, g0, 13.7, g1), green])
    floating(w, h, F, whole, seed=7, deep=5.0, extra=[F.shape(m.blob(2.7, 0.5, 1.0, 3)), F.shape(m.blob(-2.5, 2.6, 1.3, 8))])
    B = F(*BH)
    # 時空的格子：越靠近黑洞彎得越厲害
    lines = []
    bend = lambda p: np.array(BH) + (p - np.array(BH)) * (1 - 0.62 * np.exp(-np.hypot(*(p - np.array(BH)).T) / 2.7))[:, None]
    for u in np.arange(-3.6, 12.6, 1.2):
        lines.append(bend(np.column_stack([np.full(80, u), np.linspace(3.0, 21.5, 80)])))
    for v in np.arange(3.9, 21.5, 1.2):
        lines.append(bend(np.column_stack([np.linspace(-4, 12.4, 80), np.full(80, v)])))
    inside = field.buffer(-0.06).difference(Point(*BH).buffer(1.05, 20))
    grid = shapely.union_all([LineString(l).simplify(0.004).buffer(0.016, cap_style='flat') for l in lines]).intersection(inside)
    q = lay(F.shape(grid), F.o[2], '#ffffff', 0.004, 'gloss')
    q.layer[:], q.tint[:] = kit.LAYER['glow'], GLOW['ice'] * 0.30
    h.show.append(film(q))
    path = sling()
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(path, axis=0).T))]
    marks = []
    for d in np.arange(5.9, s[-1] - 0.2, 1.05):
        i = int(np.searchsorted(s, d))
        t = path[min(i + 3, len(path) - 1)] - path[i - 3]
        yaw = np.degrees(np.arctan2(-t[0], t[1]))
        marks.append(translate(rotate(Polygon([(-0.17, -0.10), (0, 0.07), (0.17, -0.10), (0.17, 0.02), (0, 0.19), (-0.17, 0.02)]), yaw, origin=(0, 0)), *path[i]))
    q = lay(F.shape(shapely.union_all(marks)), F.o[2], '#ffffff', 0.008, 'gloss')
    q.layer[:], q.tint[:] = kit.LAYER['glow'], GLOW['ember'] * 0.62
    h.show.append(film(q))
    # 黑洞：吸積盤一直轉，中間是一個真的洞
    show_only(h, m.swirl(hr * 0.72, 2.35, m.fire, 2.4, 1, 15, 96, 0.95, 0.012).move(*B).on_vertices(), B, [B + Z], kind='spin', axis=(0, 0, 1), period=5.5, phase=0.0)
    h.show.append(join([m.singularity(0.56).move(*(B - Z * 0.20)), lathe([(hr + 0.05, 0.0), (hr, -0.02), (hr * 0.9, -0.5), (hr * 0.5, -1.4)], 30, 'glow', V(0, 0, 0), 60).move(*B)]).on_vertices())
    well(h, B + Z * 0.1, PULL_R, PULL)
    w.marks.append(dict(kind='motor', at=B, size=3.0))
    W = F(-2.35, 2.9, 0.95)
    h.zones.append(dict(kind='carry', shape='cylinder', at=B - Z * 0.55, half=(hr, hr, 0.50), path=[B - Z * 0.5, B - Z * 1.8, W - Z * 2.6, W], speed=13.0, wait=0.25, exit=tuple(F.way(2.6, 0.1, 0.9))))
    w.add(m.whitehole(0.42).turn(np.pi / 2, 1).move(*W), m.moor(0.62).move(*(W - Z * 1.05)))
    # 門後面的中子星：小小一顆，拉著推桿
    N = F(16.9, 13.2)
    h.round_solid(N, 0.40, 0.9, 'rail', 18)
    h.show.append(m.neutron(0.46).move(*(N + Z * 0.40)).on_vertices())
    well(h, N + Z * 0.1, 3.4, 5.0)
    h.guide = [h.tee, F(0, 5.0), *[F(*path[int(np.searchsorted(s, d))]) for d in np.linspace(7.0, s[-1] - 0.3, 6)], F(13.6, 12.6), F(16.6, 11.4), F(*cup)]
    sign_at(h, F, 2.75, 0.5, -0.15, -0.12)
    h.fly = [F(21.6, 7.4, 3.2), F(15.6, 5.2, 5.0), F(7.0, 1.4, 5.6), F(0.6, -4.4, 2.4)]
    return h


# ── 12 顛倒艙 ──
def h3(w):
    """重力反過來的艙：球會掉到天花板上，在倒掛的草皮上滾。第二間的重力忽上忽下，要趁朝上的時候衝到對面"""
    h = Hole(w, '顛倒艙', 5, TURF)
    F = Frame(24.0, -41.0, -0.3, 0.0)
    h.tee = F(0, 0)
    end = 6.3
    dock = shapely.union(rect(-1.5, -1.1, 1.5, 1.1), rect(-1.35, 0, 1.35, end))
    h.patch(F.shape(dock), F.o[2], edge=lambda x, y: 'flush' if F.back(x, y)[1] > end - 0.03 else 'led', fillet=0, ground=False)
    c0, c1, za, zs = 4.6, 17.9, 2.40, 0.128
    top = lambda v: za + zs * (v - c0)

    def lawn1(g):
        g.patch(F.shape(rect(-1.4, c0, 1.4, c1)), F.height(lambda u, v: -top(v)), edge=lambda x, y: 'pad' if F.back(x, y)[1] > c1 - 0.03 else 'rose', fillet=0, ground=False, grid=1.2)
    flipped(w, h, F, lawn1)
    z0, z1 = 5.2, 16.6
    h.zones.append(dict(kind='field', shape='box', at=F(0, (z0 + z1) / 2, 2.0), half=(2.0, (z1 - z0) / 2, 2.6), yaw=F.yaw, push=(0, 0, 20.8)))
    # 中間的平台
    mid = shapely.union(rect(-2.2, 14.6, 2.2, 19.6), rect(2.0, 15.7, 4.7, 18.5))
    h.patch(F.shape(mid), F.o[2], edge=lambda x, y: 'flush' if F.back(x, y)[0] > 4.67 else 'led', fillet=0, ground=False)
    # 第二間：重力忽上忽下
    T, up = 7.0, 0.5
    d0, d1, zb, zt = 3.4, 13.3, 2.45, 0.118
    top2 = lambda u: zb + zt * (u - d0)

    def lawn2(g):
        g.patch(F.shape(rect(-d1, 15.7, -d0, 18.5)), F.height(lambda u, v: -top2(-u)), edge=lambda x, y: 'stop' if F.back(x, y)[0] < -d1 + 0.03 else 'rose', fillet=0, ground=False, grid=1.2)
    flipped(w, h, F, lawn2)
    y0, y1 = 4.62, 13.2
    h.zones.append(dict(kind='field', shape='box', at=F((y0 + y1) / 2, 17.1, 2.0), half=((y1 - y0) / 2, 1.9, 2.6), yaw=F.yaw, push=(0, 0, 20.8), period=T, phase=0.0, duty=up))
    g0 = 10.7
    green = Polygon([(g0, 14.4), (g0, 19.8), (12.0, 21.0), (17.2, 21.0), (18.6, 19.6), (18.6, 14.0), (17.2, 12.6), (12.4, 12.6)])
    cup = (17.0, 14.2)
    tear = [m.blob(14.6, 15.0, 0.62, 2, 0.16), m.blob(15.9, 17.4, 0.70, 5, 0.16)]
    h.patch(F.shape(green), F.o[2], cup=tuple(F(*cup)[:2]), edge='led', holes=[F.shape(q.simplify(0.03)) for q in tear], hole_edge='flush', fillet=0, ground=False)
    # 太空站的殼：地板、骨架
    for q, k in ((dock, 0), (mid, 1), (green, 2)):
        w.add(m.deck(F.shape(q), F.o[2] - 0.05, [F.shape(t) for t in tear] if k == 2 else ()))
    for v in (5.6, 8.6, 11.6, 14.6):
        w.add(F.put(m.rib(2.15, 0.62, top(v) + 0.50), 0, v))
    for u in (5.2, 7.6, 10.0, 12.4):
        w.add(F.put(m.rib(2.15, 0.62, top2(u) + 0.50), u, 17.1, 0, -np.pi / 2))
    w.add(F.put(m.roof(3.3, c1 - c0 + 0.3, lambda y: top(y + c0 - 0.15) + 0.14, seed=1), 0, c0 - 0.15), F.put(m.roof(3.3, d1 - d0 + 0.3, lambda y: top2(y + d0 - 0.15) + 0.14, seed=2), d0 - 0.15, 17.1, 0, -np.pi / 2))
    lid = lambda a_, b_, zf: [(e, y, zf(y) + t) for e in (-1.65, 1.65) for y in (a_, b_) for t in (0.10, 0.30)]
    rig.hull(h.solid, np.array([F(u, v, z) for u, v, z in lid(c0 - 0.15, c1 + 0.15, top)]))
    rig.hull(h.solid, np.array([F(u, 17.1 + v, z) for v, u, z in lid(d0 - 0.15, d1 + 0.15, top2)]))
    # 倒站在天花板上的太空人
    b = F(2.24, 10.1, top(10.1) + 0.02)
    w.add(m.balcony().put(b, F.yaw), moon.astronaut('wave', m.ORANGE, 1.0, 0.2).turn(np.pi, 1).put(b, F.yaw + 0.35))
    w.add(F.put(m.wreck(5.2, 1.7, m.ORANGE, 1), -5.6, 9.4, 1.0, 0.4), F.put(m.wreck(3.8, 1.3, m.BLUE, 2), 7.4, 24.2, -0.6, 2.4))
    # 牌子：箭頭朝上就是重力朝上
    for u, v in ((6.0, 14.75), (9.0, 14.75), (6.0, 19.45), (9.0, 19.45)):
        o = F(u, v, 0.95)
        side = -1 if v < 17 else 1
        s = lane.Solid()
        rig.cube(s, o + V(-0.04, -0.04, 3.4), o + V(0.04, 0.04, 3.5), 'rail')
        h.movers.append(dict(kind='gate', axis=(0, 0, 1), origin=o, amount=np.pi, period=T, phase=0.05, hold=0.43, solid=rig.pack(s), show=[m.board().turn(0 if side < 0 else np.pi).put(o, F.yaw)], light=[o + V(0, -0.6, 0.3), o + V(0, 0.6, 0.3)]))
    w.marks += [dict(kind='beat', at=F(7.5, 17.1, 1.5), beat=b) for b in (['rise', T, 0.0, 0.8], ['fall', T, up, 0.8])]
    h.guide = [h.tee, F(0, 5.4), F(0, 9.4, 2.6), F(0, 16.4, 3.3), F(0.2, 17.3), F(4.4, 17.1), F(7.0, 17.1, 2.5), F(12.6, 17.1, 2.9), F(13.0, 16.6), F(15.6, 15.9), F(*cup)]
    sign_at(h, F, 2.75, 0.5, -0.15, -0.12)
    h.fly = [F(19.6, 11.6, 3.0), F(12.0, 9.0, 3.4), F(5.0, 9.0, 3.0), F(4.4, 2.0, 2.2), F(0.5, -4.4, 2.2)]
    return h


# ── 13 蟲洞 ──
def h4(w):
    """星門通到三個地方，箭頭指到哪一個顏色就通到哪：藍的直接到果嶺，橘的、紫的要繞路"""
    h = Hole(w, '蟲洞', 5, NIGHT)
    F = Frame(22.0, -11.0, 1.4, 0.0)
    h.tee = F(0, 0)
    P, r = 5.9, 0.82
    zc = 0.66
    dock = shapely.union(rect(-1.5, -1.1, 1.5, 1.1), rect(-1.35, 0, 1.35, P + 0.62))
    h.patch(F.shape(dock), F.o[2], edge='led2', fillet=0, ground=False)
    floating(w, h, F, dock, seed=21, deep=2.8, extra=[F.shape(m.blob(2.7, 0.5, 1.0, 3)), F.shape(m.blob(-2.4, 4.6, 1.0, 4))])
    T = 9.0
    ring = lambda u, v, z, col, yaw=0.0, mark=None, seed=0: [F.put(m.portal(r, col, mark), u, v, z + zc, yaw), F.put(m.veil(r, col, seed), u, v, z + zc, yaw)]
    frame, film_ = ring(0, P, 0, 'white', 0.0, ('ice', 'ember', 'violet'))
    w.add(frame, film_)
    doorway(h, F, 0, P, 0, r, zc, 1.35)
    # 指針
    o = F(0, P, zc)
    show_only(h, F.put(m.pointer(r + 0.12), 0, P, zc), o, [o + V(0, -0.8, 0.6), o + V(0, 0.8, 0.6)], kind='spin', axis=F.way(0, 1), period=T, phase=-1 / 6)
    G = Polygon([(-3.4, 14.2), (1.2, 13.6), (4.2, 15.4), (4.6, 19.4), (3.0, 22.9), (-1.4, 23.3), (-3.8, 21.0), (-4.4, 17.4)]).buffer(-0.7).buffer(0.7, quad_segs=5)
    zg, zk = 0.9, 1.9
    exits = dict(ice=(-1.7, 14.9, zg, 0.0, 3.4), ember=(9.2, 10.4, 0.3, 0.0, 3.0), violet=(-9.4, 9.8, 0.6, 0.0, 3.0))
    last = (0.6, 28.3, zk, 0.0, 2.4)
    for k, (col, (u, v, z, yaw, sp)) in enumerate([*exits.items(), ('ice', last)]):
        w.add(*ring(u, v, z, col, yaw, None, k + 1))
        doorway(h, F, u, v, z, r, zc, r, yaw)

    def jump(at, to, **k):
        (u0, v0, w0), (u, v, z, yaw, sp) = at, to
        h.zones.append(dict(kind='carry', shape='box', at=F(u0, v0, w0 + zc), half=(r * 0.92, 0.10, r * 0.95), yaw=F.yaw, path=[F(u0, v0, w0 + 0.30), F(u0, v0 + 0.10, w0 + 0.30), F(u, v, z) + kit.rot(F.yaw + yaw) @ V(0, -0.10, 0.30), F(u, v, z) + kit.rot(F.yaw + yaw) @ V(0, 0.25, 0.16)], speed=26.0, wait=0.10, exit=tuple(kit.rot(F.yaw + yaw) @ V(0, sp, 0)), **k))
    for k, to in enumerate(exits.values()):
        jump((0, P, 0), to, period=T, phase=-k / 3, duty=0.3334)
    # 果嶺上的第二道星門：藍的通到洞口的小島，選錯顏色就去繞路
    P2, T2 = (0.4, 21.8, zg), 8.0
    w.add(*ring(*P2, 'white', 0.0, ('ice', 'ember', 'violet'), 9))
    doorway(h, F, *P2, r, zc, r + 0.55)
    o2 = F(P2[0], P2[1], zg + zc)
    show_only(h, F.put(m.pointer(r + 0.12), P2[0], P2[1], zg + zc), o2, [o2 + V(0, -0.8, 0.6), o2 + V(0, 0.8, 0.6)], kind='spin', axis=F.way(0, 1), period=T2, phase=-1 / 6)
    for k, to in enumerate((last, exits['ember'], exits['violet'])):
        jump(P2, to, period=T2, phase=-k / 3, duty=0.3334)
    h.patch(F.shape(G), F.o[2] + zg, edge=lambda x, y: 'flush' if F.back(x, y)[0] < -3.3 and 14.0 < F.back(x, y)[1] < 17.6 else 'led2', fillet=0, ground=False)
    floating(w, h, F, G, zg, seed=22, deep=3.6)
    # 洞口的小島：一顆小石頭繞著洞口轉
    K, cup = m.blob(0.6, 30.7, 2.9, 6, 0.045), (1.5, 31.8)
    h.patch(F.shape(K), F.o[2] + zk, cup=tuple(F(*cup)[:2]), edge='led', fillet=0, ground=False)
    floating(w, h, F, K, zk, seed=25, deep=3.4)
    c = F(*cup, zk)
    s = lane.Solid()
    q = c + V(1.02, 0, 0.24)
    rig.hull(s, kit.ico(2)[0] * 0.24 + q, 'rail')
    h.movers.append(dict(kind='wheel', axis=(0, 0, 1), origin=c, **{'from': tuple(q - c)}, period=3.6, phase=0.0, solid=rig.pack(s), show=[m.meteor(0.25, 11, 2, 1.2).move(*q).on_vertices()], light=[c + Z * 1.2]))
    # 左邊的小島：一條沒有邊的窄橋接到果嶺
    X = m.blob(-9.4, 12.2, 2.5, 3, 0.05)
    h.guide = [h.tee, F(0, P - 0.3), F(-1.7, 15.0, zg), F(-1.2, 18.4, zg), F(P2[0], P2[1] - 0.4, zg), F(0.6, 28.6, zk), F(*cup, zk)]
    sign_at(h, F, 2.75, 0.5, -0.15, -0.12)
    h.fly = [F(5.6, 33.6, 5.4), F(9.0, 24.0, 6.6), F(5.6, 7.0, 5.4), F(0.5, -4.4, 2.4)]
    side_isles(w, h, F, X, zg, exits, ring, jump, r, zc)
    return h


def doorway(h, F, u, v, z, r, zc, wide, yaw=0.0):
    """星門的碰撞：門洞兩邊和上面是實心的，門檻是平的"""
    G = Frame(*F(u, v, z), F.yaw + yaw)
    a = np.linspace(-0.82, np.pi + 0.82, 17)
    inner = np.array([(r * np.cos(t), zc + r * np.sin(t)) for t in a])
    outer = np.array([((r + 0.33) * np.cos(t), max(-0.05, zc + (r + 0.33) * np.sin(t))) for t in a])
    for i in range(len(a) - 1):
        q = [inner[i], outer[i], outer[i + 1], inner[i + 1]]
        rig.hull(h.solid, np.array([G(x, y, w_) for x, w_ in q for y in (-0.17, 0.17)]), 'rail')
    for e in (-1, 1):
        x = sorted((e * (r * np.cos(0.82) + 0.02), e * wide))
        if x[1] - x[0] > 0.1:
            rig.cube(h.solid, (x[0], -0.17, -0.05), (x[1], 0.17, 0.32), 'rail', G.yaw, G.o)


def side_isles(w, h, F, X, zg, exits, ring, jump, r, zc):
    zx, zy = exits['violet'][2], exits['ember'][2]
    # 左島：窄橋
    a, b = np.array([-7.7, 14.3]), np.array([-3.9, 16.6])
    d = unit(b - a)
    n = np.array([-d[1], d[0]])
    wide = 0.62
    plank = Polygon([a + n * wide, a - n * wide, b - n * wide, b + n * wide])
    mouth = LineString([a - d * 0.2, a + d * 0.4]).buffer(wide + 0.05, cap_style='flat')
    X = X.union(LineString([a - d * 1.6, a + d * 0.02]).buffer(wide, cap_style='flat')).buffer(0.3).buffer(-0.3)
    h.patch(F.shape(X), F.o[2] + zx, edge=lambda x, y: 'flush' if mouth.contains(Point(*F.back(x, y))) else 'led3', fillet=0, ground=False)
    floating(w, h, F, X, zx, seed=23, deep=3.0, cut=F.shape(plank))
    L = np.linalg.norm(b - a)
    slope = lambda u, v: zx + (zg - zx) * np.clip(((u - a[0]) * d[0] + (v - a[1]) * d[1]) / L, 0, 1)
    h.patch(F.shape(plank), F.height(slope), 'wood', edge='flush', fillet=0, ground=False, look='gloss', tint=HULL, grid=0.6)
    # 右島：第二道星門，門口有一顆小衛星繞圈
    Y = Polygon([(7.0, 9.6), (11.4, 9.6), (11.6, 13.0), (10.6, 15.0), (10.6, 18.2), (7.8, 18.2), (7.8, 15.0), (6.8, 13.0)])
    h.patch(F.shape(Y), F.o[2] + zy, edge='led4', fillet=0.4, ground=False)
    floating(w, h, F, Y, zy, seed=24, deep=3.2)
    pu, pv = 9.2, 17.5
    w.add(*ring(pu, pv, zy, 'ember', 0.0, None, 7))
    doorway(h, F, pu, pv, zy, r, zc, 1.4)
    out = (3.7, 17.2, zg, np.pi / 2, 3.0)
    w.add(*ring(*out[:3], 'ember', out[3], None, 8))
    doorway(h, F, *out[:3], r, zc, r, out[3])
    jump((pu, pv, zy), out)
    c = F(pu, 14.6, zy)
    s = lane.Solid()
    q = F(pu + 1.0, 14.6, zy + 0.34)
    p, f = kit.ico(2)
    rig.hull(s, p * 0.40 + q, 'rail')
    h.movers.append(dict(kind='wheel', axis=(0, 0, 1), origin=c, **{'from': tuple(q - c)}, period=4.2, phase=0.0, solid=rig.pack(s), show=[m.meteor(0.42, 5, 2, 1.2).move(*q).on_vertices()], light=[c + Z * 1.2]))


# ── 14 事件視界 ──
def h5(w):
    """掉進吸積盤：盤面上的重力波一直往外推，瞄準正中央；洞口就在黑洞裡面"""
    h = Hole(w, '事件視界', 5, TURF)
    F = Frame(-10.0, -1.0, 2.6, 0.0)
    h.tee = F(0, 0)
    c, R0, R1 = (5.0, 17.0), 1.75, 7.3
    C = F(*c)
    disc = lambda q: Point(*c).buffer(q, 72)
    lane_ = shapely.union(rect(-1.5, -1.1, 1.5, 1.1), rect(-1.3, 0, 1.3, 16.0)).difference(disc(R1 + 0.06))
    dock = max(shapely.get_parts(lane_), key=lambda q: -q.centroid.y)
    far = lambda x, y: np.hypot(F.back(x, y)[0] - c[0], F.back(x, y)[1] - c[1])
    h.patch(F.shape(dock), F.o[2], edge=lambda x, y: 'flush' if far(x, y) < R1 + 0.12 else 'hot', fillet=0, ground=False)
    floating(w, h, F, dock, seed=31, deep=2.8, cut=F.shape(disc(R1 + 0.3)), extra=[F.shape(m.blob(2.7, 0.5, 1.0, 3))])
    # 轉動的盤面：一圈一圈往外傳的波
    T, arms, wave, A = 15.0, 2, 1.85, 0.20
    rows, cols = 34, 168
    r = np.linspace(R0, R1, rows)
    t = np.linspace(0, 2 * np.pi, cols + 1)
    TH, RR = np.meshgrid(t, r)
    env = smooth(R0, R0 + 0.9, RR) * (1 - smooth(R1 - 1.0, R1 - 0.1, RR))
    ph = arms * TH + 2 * np.pi * (RR - R0) / wave
    H = A * env * (0.5 - 0.5 * np.cos(ph)) - 0.02
    g = np.stack([C[0] + RR * np.cos(TH), C[1] + RR * np.sin(TH), C[2] + H], -1)
    s = lane.Solid()
    q = (np.arange(rows - 1)[:, None] * (cols + 1) + np.arange(cols)[None]).ravel()
    s.add(g.reshape(-1, 3), np.column_stack([q, q + cols + 1, q + cols + 2, q + 1]), 'wood')
    show = surface(g, 'gloss', tint=1.0)
    if show.n[:, 2].mean() < 0:
        show.f, show.n = show.f[:, ::-1], -show.n
    show.tint = g_('#20202c')[None] * (0.8 + 0.5 * (H.reshape(-1, 1) / A))
    lift = lambda q, a: A * smooth(R0, R0 + 0.9, q) * (1 - smooth(R1 - 1.0, R1 - 0.1, q)) * (0.5 - 0.5 * np.cos(arms * a + 2 * np.pi * (q - R0) / wave)) - 0.02
    glow = m.arms_of_fire(R0, R1, wave, arms, lift, 3).move(*C)
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=C, period=T, phase=0.0, solid=rig.pack(s), show=[show.on_vertices(), glow], light=[C + V(np.cos(a), np.sin(a), 0) * 4.4 + Z * 0.8 for a in np.arange(6) * np.pi / 3]))
    # 正中央：掉進去就是洞口
    dish = lambda u, v: -0.05 - 0.42 * (1 - smooth(0.25, R0, np.hypot(u - c[0], v - c[1])))
    h.patch(F.shape(disc(R0 - 0.03)), F.height(dish), 'wood', cup=tuple(C[:2]), edge='bare', fillet=0, grid=0.35, ground=False, look='gloss', tint=g_('#0b0b10'))
    well(h, C + Z * 0.05, 3.2, 9.0)
    w.marks.append(dict(kind='motor', at=C, size=5.0))
    for r_, gaps, open_, T_, col in ((4.75, 3, 1.75, 21.0, 'ember'), (2.45, 2, 1.45, -13.0, 'white')):
        s, show = lane.Solid(), []
        for k in range(gaps):
            a0 = k * 2 * np.pi / gaps + open_ / 2 / r_
            a1 = (k + 1) * 2 * np.pi / gaps - open_ / 2 / r_
            m.arcsolid(s, r_, a0, a1, 0.50, 0.16)
            show.append(m.arcwall(r_, a0, a1, 0.50, 0.16, GLOW[col]))
        s.p = [q + C for q in s.p]
        h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=C, period=T_, phase=0.0, solid=rig.pack(s), show=[join(show).move(*C).on_vertices()], light=[C + V(np.cos(a), np.sin(a), 0) * r_ + Z * 0.9 for a in np.arange(6) * np.pi / 3]))
    # 外圈
    h.guide = [h.tee, F(0, 10.0), F(1.2, 13.4), F(2.6, 16.0), F(*c, -0.4)]
    w.add(m.swirl(R1 * 0.4, 13.0, m.fire, 2.6, 5, 22, 150, 0.55, 0.0, 4).move(*(C - Z * 2.4)))
    a0, a1 = [np.arctan2(p[1] - c[1], p[0] - c[0]) for p in ((-1.62, 0), (1.62, 0))][0], 0
    hit = lambda u: np.arctan2(c[1] - np.sqrt((R1 + 0.2) ** 2 - (u - c[0]) ** 2) - c[1], u - c[0])
    b0, b1 = hit(1.62), hit(-1.62) + 2 * np.pi
    m.arcsolid_at(h.solid, C - Z * 0.02, R1 + 0.14, b0, b1, 0.42, 0.2)
    w.add(m.arcwall(R1 + 0.14, b0, b1, 0.42, 0.2, GLOW['ember']).move(*(C - Z * 0.02)))
    sign_at(h, F, 2.75, 0.5, -0.15, -0.12)
    h.fly = [F(10.0, 25.0, 6.0), F(14.0, 14.0, 6.0), F(7.0, 5.0, 5.0), F(0.5, -4.4, 2.4)]
    return h


HOLES = [h1, h2, h3, h4, h5]


def night():
    """太空的光：四面八方一點點深藍，黑洞那個方向透過來橘色的光"""
    import bpy
    import stage
    w = stage.sky((0.10, 0.12, 0.24), (0.07, 0.06, 0.13), 1.0)
    nt = w.node_tree
    bg = nt.nodes['Background']
    base = nt.links[[l.to_socket == bg.inputs[0] for l in nt.links].index(True)].from_socket
    co = nt.nodes.new('ShaderNodeTexCoord')
    norm = nt.nodes.new('ShaderNodeVectorMath')
    norm.operation = 'NORMALIZE'
    dot = nt.nodes.new('ShaderNodeVectorMath')
    dot.operation = 'DOT_PRODUCT'
    dot.inputs[1].default_value = tuple(HOLE_WAY)
    up = nt.nodes.new('ShaderNodeMath')
    up.operation = 'MAXIMUM'
    up.inputs[1].default_value = 0.0
    pw = nt.nodes.new('ShaderNodeMath')
    pw.operation = 'POWER'
    pw.inputs[1].default_value = 7.0
    mul = nt.nodes.new('ShaderNodeVectorMath')
    mul.operation = 'SCALE'
    mul.inputs[0].default_value = (3.4, 1.7, 0.70)
    add = nt.nodes.new('ShaderNodeVectorMath')
    add.operation = 'ADD'
    nt.links.new(co.outputs['Generated'], norm.inputs[0])
    nt.links.new(norm.outputs[0], dot.inputs[0])
    nt.links.new(dot.outputs['Value'], up.inputs[0])
    nt.links.new(up.outputs[0], pw.inputs[0])
    nt.links.new(pw.outputs[0], mul.inputs['Scale'])
    nt.links.new(base, add.inputs[0])
    nt.links.new(mul.outputs[0], add.inputs[1])
    nt.links.new(add.outputs[0], bg.inputs[0])
    return w


def build(pick=None):
    w = World('abyss', None, SIZE)
    w.void = True
    w.snowy, w.moss, w.cover, w.rough = False, 0.0, 'cliff', 0.0
    w.tune = dict(glow=2.8, tree=True)
    w.lamps, w.clear, w.planted = [], [], []
    f = functools.partial
    led = lambda c, k=0.8: f(panel, color='#2a2f3e', glow=GLOW[c] * k)
    w.styles.update(led=led('ice'), led2=led('violet', 0.9), led3=led('violet', 0.9), led4=led('ember'), hot=led('ember'), rose=led('rose'), stop=f(panel, high=0.85, color='#2a2f3e', glow=GLOW['rose'] * 0.8), pad=f(panel, high=0.85, color='#6d4a68', glow=GLOW['rose'] * 0.8, mat='deep'), bare=bare, wall=f(wall_only, high=0.50, thick=0.12, skirt=0.3),
                    flush=f(flush, skirt=0.30, color='#5b6374'), lip=lip)
    w.sun = dict(toward=SUN, power=3.6, color=(0.86, 0.93, 1.0), angle=0.8)
    w.sun_flat = unit(V(*SUN))[2]
    w.sky_light = night
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for h in w.holes:
        h.finish(w.styles)
    (x0, y0), (x1, y1) = w.size
    w.X, w.Y = np.meshgrid(np.linspace(x0, x1, int(round((x1 - x0) / w.cell)) + 1), np.linspace(y0, y1, int(round((y1 - y0) / w.cell)) + 1))
    w.Z = np.zeros_like(w.X)
    w.far, w.low = np.zeros_like(w.X), w.Z.copy()
    w.terrain = lambda: []
    w.settle()
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = (pick[i] if pick else i + 1) + 9
        w.add(moon.moonsign(rig.tee_sign(n, h.name, h.par, plate=('#24406f', '#8a3a24', '#5a3f8a')[i % 3], snow=False)).put((at[0], at[1], h.sign_z), h.yaw + yaw))
    dress(w, w.holes)
    tees = np.array([h.tee for h in w.holes])
    w.parts = refine(w.parts, 1.4, tees)
    for h in w.holes:
        h.show = refine(h.show, 1.4, tees)
    return w


def dress(w, holes):
    """四周：隕石帶、有環的行星、太空站的殘骸、水母、水晶、牌子"""
    who = {h.name: h for h in holes}
    lanes = shapely.union_all([o[0] for h in holes for o in h.outlines])
    host = holes[-1]
    # 行星和它的小月亮
    w.add(m.planet(15.0, 1, 0.36).move(-104, 62, -12))
    far = m.moonlet(2.6).move(-74, 38, 9)
    far.coarse = 30.0
    w.add(far.on_vertices())
    # 隕石帶：大的疏、小的密，沿著一條大弧線從旁邊繞過去
    rng = np.random.default_rng(77)
    big, mid, small = [m.meteor(1.0, k, 2, 0.9 + 0.06 * k) for k in range(5)], [m.meteor(1.0, k + 20, 1, 1.0) for k in range(5)], [m.meteor(1.0, k + 40, 1, 1.05) for k in range(4)]
    room = lanes.buffer(3.4)

    def scatter(kinds, count, lo, hi, band):
        n = 0
        while n < count:
            if rng.random() < band:
                a = rng.uniform(np.radians(196), np.radians(344))
                r = 92 + rng.normal(0, 7.5)
                x, y, z = 6 + r * np.cos(a) * 0.92, 52 + r * np.sin(a), -9 + 5.5 * np.cos(a) + rng.normal(0, 3.0)
            else:
                x, y, z = rng.uniform(-58, 58), rng.uniform(-60, 62), rng.uniform(-20, 13)
            s_ = lo + (hi - lo) * rng.random() ** 2.2
            if shapely.contains_xy(room, x, y) and z > -9 - s_ or y < -47 and abs(x) < 34 and z > -4:
                continue
            q = kinds[rng.integers(len(kinds))].copy().scale(s_ * rng.uniform(0.75, 1.25, 3)).turn(rng.uniform(0, 6.3), 0).turn(rng.uniform(0, 6.3))
            w.add(q.move(x, y, z))
            n += 1
    scatter(big, 46, 0.9, 3.4, 0.6)
    scatter(mid, 90, 0.35, 0.9, 0.6)
    scatter(small, 150, 0.10, 0.34, 0.55)
    # 太空站的殘骸
    w.add(moon.station(2.4, 5.4).turn(0.62, 0).turn(0.35, 1).move(41, 1, -7.5), m.wreck(6.2, 1.9, m.RED, 4).turn(0.5, 1).turn(1.2).move(39, -8.5, -4.6), moon.pod(3.0, 0.9, m.BLUE).turn(0.7, 1).turn(0.6).move(-15.5, -8.0, -2.6),
          moon.truss((33.0, -2.0, -6.0), (28.6, 1.4, -4.4), 0.7, 1.0, 0.05, WHITE).on_vertices(), moon.truss((12.6, -15.0, -4.5), (17.6, -13.0, -3.2), 0.6, 0.9, 0.045, WHITE).on_vertices())
    for x, y, z, a, t in ((-17.0, -27.5, 4.6, 0.6, 0.5), (45.5, -34.0, 2.2, -0.7, 0.8), (6.0, 6.0, -3.4, 1.4, 0.4), (-38.0, 4.0, 3.0, 0.4, 0.6)):
        w.add(join([moon.cells(1.7, 2.6, 3, 4).turn(t, 0), moon.cells(1.7, 2.6, 3, 4).turn(t, 0).move(2.1, 0, 0), moon.cone((-0.9, 1.0, 0.45), (3.0, 1.0, 0.45), 0.05, 0.05, PALE, 7)]).turn(a).move(x, y, z).on_vertices())
    # 水晶
    for k, (x, y, z, s_, col) in enumerate(((-33.2, -40.2, -0.15, 0.95, 'ice'), (-9.4, -38.6, 0.35, 0.8, 'ember'), (4.6, -39.4, 0.35, 1.0, 'violet'), (-3.4, -18.8, 0.35, 0.9, 'violet'), (18.9, -6.6, 1.25, 1.0, 'violet'), (18.8, 13.8, 2.2, 0.9, 'ice'), (26.6, 21.6, 3.2, 0.8, 'ice'), (10.0, 2.8, 1.9, 0.8, 'violet'), (-12.4, 4.6, 2.5, 0.8, 'ember'))):
        w.add(m.shard(s_, k + 3, dict(ice=m.ICE, ember=m.EMBER, violet=m.VIOLET)[col]).move(x, y, z))
    # 牌子、太空人、釣星星的月兔
    if '行星環' in who:
        w.add(m.fisher().put((-32.0, -41.3, -0.10), -0.9))
        w.add(moon.flagpole(m.ORANGE, 2.2, 2).put((-26.9, -41.6, -0.10), 0.2).on_vertices())
    if '引力彈弓' in who:
        w.add(m.warning().put((-3.4, -38.2, 0.38), -0.12), moon.astronaut('cheer', m.BLUE, 1.0, 0.0).put((13.6, -20.0 + -3.9, 0.36), 2.4))
    if '蟲洞' in who:
        w.add(moon.astronaut('wave', m.YELLOW, 1.0, 0.3).put((19.3, -7.7, 1.26), -0.7), moon.golf_bag(m.BLUE).put((24.9, -11.6, 1.28), 0.4).on_vertices())
    if '事件視界' in who:
        w.add(m.limit().put((-12.0, 2.4, 2.46), 0.12))
    # 飄在太空裡、綁著一條繩子的太空人
    a, b = V(33.6, -30.6, 5.6), V(28.2, -27.2, 3.9)
    w.add(moon.astronaut('cheer', m.RED, 1.1, 0.0).turn(0.9, 0).turn(0.5, 1).put(a, 2.0), tube(spline(np.array([a + V(0, 0, 0.6), (a + b) / 2 + V(0.4, 0.8, 0.9), (a + b) / 2 + V(-0.6, 0.2, -0.3), b])), 0.030, 6, 'gloss', g_('#e9edf4'), caps='gloss').on_vertices())
    # 水母慢慢飄上飄下
    for k, (x, y, z, r, col, T) in enumerate(((-14.6, -33.0, 4.2, 0.80, 'ice', 8.6), (15.4, -31.0, 5.2, 0.66, 'rose', 7.4), (12.0, -8.0, 4.8, 0.95, 'violet', 9.4), (-22.6, -4.0, 6.4, 0.85, 'ice', 8.0), (31.0, 25.0, 7.4, 0.80, 'rose', 9.0), (4.4, 30.5, 8.6, 1.10, 'ice', 10.2), (36.6, -41.0, 3.6, 0.62, 'violet', 7.0), (-40.6, -6.6, 3.0, 0.70, 'rose', 8.2))):
        show_only(host, m.jelly(r, col, k).move(x, y, z), (x, y, z), (x, y, z + 1.4), kind='slide', axis=(0, 0, 1), **{'from': (0, 0, 0)}, to=(0.35 * np.cos(k), 0.35 * np.sin(k), 1.1), period=T, phase=0.17 * k % 1, hold=0.0)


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
