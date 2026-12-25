"""霜嶺村：下雪的山村，下午的太陽。九洞從村口一路打到鐘樓。

  北（+y）
        5 半管        4 滑雪跳台
  6 屋頂      9 鐘樓      ╲
        1 村口            ╱ 冰河
  8 纜車        2 冰河  3 水車
                      7 木材場
"""
import functools
import pathlib
import sys

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import curbs
import kit
import lane
import rig
import village as v
from kit import V, beam, box, hexa, join, lathe, pillow, rock, smooth, spline, tube, unit
from lane import Hole, gutter_section, pipe_section
from rig import Frame, deck, pad, turn_to
from world import World

TURF = '#aedba9'
RIVER = spline(np.array([(230, 120, 0), (120, 58, 0), (84, 40, 0), (56, 25, 0), (40, 12, 0), (27, -3, 0), (17, -16, 0), (4, -27, 0), (-12, -36, 0), (-30, -42, 0), (-48, -46, 0), (-84, -54, 0), (-130, -72, 0), (-230, -120, 0)], float), step=1.0)[:, :2]
FLOW = LineString(RIVER)
WATER = -2.2


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    d = shapely.distance(shapely.points(x, y), FLOW)
    north = y > np.interp(x, RIVER[::-1, 0], RIVER[::-1, 1])
    p = np.stack([x, y], -1)
    bump = lambda a, b, r, h: h * np.exp(-((x - a) ** 2 + (y - b) ** 2) / r**2)
    z = np.where(north, 0.3 + 6.0 * smooth(12, 64, -0.62 * x + 0.78 * y), 0.45 + 4.5 * smooth(16, 60, d))
    z = z + 12.5 * smooth(0, 1, 1 - np.hypot(x - 54, y - 58) / 42) + bump(-29, -7, 10, 4.2) + bump(-31, -60, 13, 4.4)
    z = z + 0.9 * smooth(14, 40, np.hypot(x, y)) * kit.N0(p, 0.05, 3)
    return -3.0 + (z + 3.0) * smooth(3.8, 9.0, d + 1.1 * kit.N0(p, 0.16, 2))


# ── 1 村口 ──
def h1(w):
    """穿過村門，繞過水井"""
    h = Hole(w, '村口', 2, TURF)
    o = Frame(-6, -12, 0.4)
    h.tee = o(0, 0.9)
    a = h.strip(o.pts([(0, 1.8), (0, 5), (0, 8.5, 0.12)]), 3.2)
    b = h.strip(o.pts([(0.4, 11.4, 0.3), (2.6, 14.2, 0.55), (6.0, 15.4, 0.7), (9.0, 15.2, 0.7)]), ((0, 3.2), (0.5, 3.7), (1, 3.0)), after=a, bank=((0, 0), (0.45, -7), (1, 0)))
    h.patch(o.ring([(-1.6, 0), (1.6, 0), (1.6, 1.9), (-1.6, 1.9)]), o.o[2], gates=[a.start])
    c = o(11.6, 15.0)
    h.patch(Point(c[0], c[1]).buffer(2.7), 1.1, gates=[b.end], cup=(c[0] + 0.5, c[1] + 0.4))
    h.guide = [h.tee, a.end.mean(0), b.rings[len(b.rings) // 2].mean(0), b.end.mean(0), h.cup]
    h.sign = o(-2.5, 1.2), 0.35
    # 村門：兩根柱子、橫樑、小屋頂、招牌
    g = [beam((x, 0, -0.4), (x, 0, 3.3), 0.34, 0.34, seed=i) for i, x in enumerate((-2.25, 2.25))]
    g += [beam((-3.0, 0, 3.3), (3.0, 0, 3.3), 0.3, 0.34, seed=4), beam((-2.6, 0, 2.6), (2.6, 0, 2.6), 0.2, 0.22, seed=5)]
    g += [beam((s * 2.25, 0, 2.2), (s * 1.3, 0, 3.2), 0.14, 0.16, seed=6 + s) for s in (-1, 1)]
    g += kit.flat(v.gable_roof(6.6, 0.9, 3.45, 42, 0.25, 0.28, '#8d5a55', 3)[0])
    g += [box((-1.25, -0.10, 2.66), (1.25, -0.04, 3.12), 'wood', hexa('#d8b98c'), 0.012), rig.letters('霜嶺村', 0.42).move(0, -0.10, 2.89)]
    g += [beam((x, -0.05, 3.12), (x, -0.05, 3.3), 0.03, 0.03, 1.0, layer='metal') for x in (-0.9, 0.9)]
    for s in (-1, 1):
        g.append(v.lantern(1.0, 1.0).move(s * 1.75, -0.02, 2.46))
    w.add(o.put(join(g).on_vertices(), 0, 5.4, -0.15))
    return h


# ── 2 冰河 ──
def h2(w):
    """沿著結冰的河滑下去，跳過破掉的冰面，或慢慢走獨木橋"""
    h = Hole(w, '冰河', 4, TURF)
    t = Frame(12.0, -7.0, 0.35, np.pi)
    h.tee = t(0, 0)
    a = h.strip([t(0, 1.1), t(0.2, 3.4, -0.25), V(11.9, -13.6, -1.0), V(9.6, -19.0, -1.98)], ((0, 2.8), (1, 4.2)), right='timber', left='timber')
    b = h.strip([V(5.8, -24.6, -2.0), V(0.4, -27.4, -2.0), V(-4.8, -31.4, -2.0)], 4.2, 'ice', after=a, left='ice', right='ice', snow=0.5,
                bank=((0, 0), (0.3, 8), (0.62, -8), (1, 0)))
    pad(h, t, 0, 0.0, 2.8, 2.2, [a.start], edge='timber')
    e = b.end.mean(0)
    D = Frame(*e, turn_to(e, (-12.6, -36.0)))
    lip = lambda u, q: 0.46 * smooth(-0.75, 0.05, u) * np.clip((q - 0.3) / 2.5, 0, 1) ** 1.7
    bridge = h.strip(D.pts([(-1.5, 2.8, 0.0), (-1.5, 3.5, 0.12), (-1.35, 4.8, 0.10)]), 0.95, 'wood', left='trim', right='trim', ground=0.5, snow=0.2, tint='#c9a97c')
    front = lambda x, y: 'edge' if D.back(x, y)[1] > 2.6 else 'ice'
    h.patch(D.ring([(-2.1, 0), (2.1, 0), (2.1, 2.8), (-2.1, 2.8)]), D.height(lip), 'ice', gates=[b.end, bridge.start], edge=front, fillet=0, grid=0.42, snow=0.3, ground=0.5)
    w.bare.append(D.ring([(-3.2, 0.2), (3.2, 0.2), (3.2, 3.4), (-3.2, 3.4)]))          # 從果嶺回頭看得到跳台底下
    isle = lambda x, y: 'flush' if D.back(x, y)[1] < 6.4 and abs(D.back(x, y)[0]) < 2.3 else 'stone'
    h.patch(D.disc(0.2, 7.8, 3.1), D.o[2] + 0.1, gates=[bridge.end], cup=tuple(D(0.9, 8.9)[:2]), edge=isle, ground=0.7)
    w.marks.append(dict(kind='stream', at=D(-2.5, 6.0, -0.2), size=2.2))
    # 破冰的地方是水
    band = FLOW.buffer(5.4)
    hole = band.intersection(D.disc(0.2, 8.0, 6.6, 9).union(D.ring([(-4.6, 1.6), (4.6, 1.6), (5.4, 9), (-5.4, 9)])))
    w.open = hole
    h.patch(hole, WATER - 0.12, 'water', edge=None, fillet=0, ground=0.7, tint='#1f5663', snow=0)
    # 冰道有一邊壓得比河面低：出界的平面要讓開
    under = shapely.unary_union([Polygon(np.vstack([q.rings[:, 0, :2], q.rings[::-1, -1, :2]])).buffer(0.45) for q in (a, b)])
    near = band.difference(hole).difference(under).intersection(rect(-26, -50, 28, 2))
    p, f, _ = rig.sheet(near, WATER, 2.4)
    h.solid.add(p, f, 'out')
    for i, (at, size) in enumerate((((4.9, -24.7), (0.70, 0.62, 0.65)), ((0.35, -27.0), (0.52, 0.58, 0.55)), ((-3.2, -29.2), (0.5, 0.52, 0.5)))):
        r = rock(size, i + 5, 2, 12).move(at[0], at[1], -1.92)
        h.show.append(r)
        h.solid.add(r.p, r.f, 'curb')
    # 浮冰
    rng = np.random.default_rng(3)
    for i in range(11):
        u, q = rng.uniform(-5, 5), rng.uniform(3, 14)
        if np.hypot(u - 0.2, q - 7.8) < 3.9 or (abs(u) < 2.6 and q < 6) or not hole.buffer(-0.7).contains(Point(*D(u, q)[:2])):
            continue
        n, r = rng.integers(5, 8), rng.uniform(0.35, 0.75)
        prof = lathe([(0, 0.02), (r * 0.9, 0.02), (r, -0.03), (r * 0.96, -0.2)], int(n), 'ice', 1.1, 30).put(D(u, q, -0.13), rng.uniform(0, 6))
        w.add(prof.dust(0.9, 0.5, 0.9, i).on_vertices())
    h.guide = [h.tee, V(11.9, -13.6, -1.0), a.end.mean(0), b.rings[len(b.rings) // 2].mean(0), b.end.mean(0), D(0.6, 2.8, 0.4), D(0.3, 5.6, 0.2), h.cup]
    h.sign = t(-2.2, -0.2), 0.3
    return h


# ── 3 水車 ──
def h3(w):
    """推進水車底下的水槽，輪子會把球舀到四公尺高，再從木槽滑下來"""
    h = Hole(w, '水車', 4, TURF)
    F = Frame(26, -18, -0.55)
    R, T = 2.3, 7.0
    h.tee = F(-2.6, -16.6, 0.75)
    pre = h.strip(F.pts([(-2.6, -15.5, 0.75), (-2.5, -12.5, 0.75), (-1.6, -9.8, 0.62), (-0.2, -7.6, 0.5)]), ((0, 2.8), (1, 3.2)), left='stone', right='stone')
    pad(h, F, -2.6, -16.6, 2.8, 2.2, [pre.start], z=F.o[2] + 0.75)
    trough = h.strip(F.pts([(0, -3.0, 0.02), (0, -1.6, 0.0), (0, 0.9, 0.02)]), 1.05, 'wood', left='board', right='board', snow=0, ground=0.35, tint='#c9a97c')
    bowl = lambda u, q: 0.5 - 0.48 * smooth(-7.0, -3.1, q) + 0.22 * np.maximum(np.abs(u) - 0.45, 0) ** 1.4 * smooth(-7.2, -4.4, q)
    h.patch(F.ring([(-1.9, -7.4), (1.6, -7.4), (1.9, -5.6), (0.55, -3.0), (-0.55, -3.0), (-1.9, -5.6)]), F.height(bowl), gates=[pre.end, trough.start], grid=0.45, fillet=0.35)
    rig.spinner(h, F(-1.75, -10.6, 0.68), 1.08, 2, 5.6, 0.17)
    # 輪子
    axle = F(0, 0, R + 0.10)
    h.movers.append(dict(kind='spin', axis=(1, 0, 0), origin=axle, period=T, solid=wheel_solid(axle, R), show=[rig.paddles(R, 1.0, 14, seed=4).move(*axle)], light=[F(0, 1.0, 1.0)]))
    a = np.linspace(-np.pi / 2, np.pi / 2 + 0.30, 26)
    ride = [F(0, -0.9, 0.12)] + [axle + V(0, np.cos(q) * 2.0, np.sin(q) * 2.0) for q in a]
    h.zones.append(dict(kind='carry', shape='box', at=F(0, -0.55, 0.2), half=(0.5, 0.45, 0.28), path=ride, speed=2 * np.pi * 2.0 / T, wait=0.0, exit=(0, -1.6, 0.0)))
    h.solid.add(F(0, 0.95, 0) + np.array([[-0.6, 0, -0.2], [0.6, 0, -0.2], [0.6, 0, 0.9], [-0.6, 0, 0.9]]), [[0, 1, 2, 3]], 'rail')
    # 衝過頭、停在木槽最裡面的球一樣舀得起來
    h.zones.append(dict(kind='carry', shape='box', at=F(0, 0.42, 0.2), half=(0.5, 0.52, 0.28), path=[F(0, 0.5, 0.12)] + [axle + V(0, np.cos(q) * 2.0, np.sin(q) * 2.0) for q in a if q > -1.15], speed=2 * np.pi * 2.0 / T, wait=0.0, exit=(0, -1.6, 0.0)))
    top = R + 0.10 + 2.0
    fl = h.strip(F.pts([(0, -0.1, top - 0.32), (0, -1.6, top - 0.46), (0.1, -4.4, top - 0.75), (2.0, -7.6, top - 1.12), (6.2, -7.9, top - 1.6), (9.0, -4.6, top - 2.05), (9.2, 0.6, top - 2.6), (8.0, 5.0, top - 3.05)]), 1.15, 'metal', look='wood',
                 section=lambda a, t: gutter_section(a, 0.42, 0.34), left='rim', right='rim', ground=False, snow=0.15, tint='#c9a97c', under=('wood', 0.14))
    h.solid.add(F(0, 0, 0) + np.array([[-0.6, 0.3, top - 0.5], [0.6, 0.3, top - 0.5], [0.6, 0.3, top + 0.5], [-0.6, 0.3, top + 0.5]]), [[0, 1, 2, 3]], 'rail')
    rig.trestle(w, fl, 2.3, 0.2, size=0.16, first=2.2)
    slope = lambda u, q: 0.75 + 0.05 * (q - 9.0)
    h.patch(F.disc(6.2, 9.0, 3.3), F.height(slope), cup=tuple(F(4.6, 10.4)[:2]), grid=0.6)
    h.guide = [h.tee, F(-2.4, -12, 0.75), F(-0.2, -7.6, 0.5), F(0, -3.0, 0.05), F(0, 0, 0.1), axle + V(0, 2.0, 0), axle + V(0, 0, 2.0), *[q.mean(0) for q in fl.rings[6::9]], F(7.0, 7.6, 0.7), h.cup]
    h.fly = [V(24.5, -41, 4.4), V(18.5, -31, 5.6), V(18, -21, 6.6), V(21, -10, 6.4), V(26, -2.5, 4.8)]
    h.sign = F(-4.7, -16.4, 0.75), 0.35
    # 磨坊：輪子的軸插進牆裡
    house, smoke = v.house(5.0, 4.6, 1.0, 2.5, 1.9, seed=12, roof='#6f7f86', shutter='#b0603f', doors=((0, 2),), wall='#f1dcc0')
    w.add(F.put(house, 3.55, 0.2, 0.35))
    w.body(F(3.55, 0.2, 0.35), F.yaw, 5.1, 4.7, 5.4, 2.9)
    w.pad(*F(3.55, 0.2)[:2], 3.6, F.o[2] + 0.35)
    w.marks.append(dict(kind='smoke', at=F(3.55, 0.2, 0.35) + smoke))
    for s in (-0.95, 0.75):
        rig.post(w, F(s, 0), R + F.o[2] - 0.05, 0.26)
    w.marks += [dict(kind='wheel', at=F(0, 0, 1.2), size=3.2), dict(kind='stream', at=F(-0.6, 1.0, -0.4), size=3.0)]
    # 輪子底下的水：從河裡引一條水溝
    race = F.ring([(-2.4, -2.6), (1.0, -2.6), (1.0, 3.2), (-2.4, 3.2)]).union(LineString([F(-0.8, 2.0)[:2], F(-3.6, 6.0)[:2], (17.8, -7.5)]).buffer(1.5)).buffer(0.4).buffer(-0.4)
    w.race = race
    w.add(rig.pool(race, -1.75, '#2b6b78', 0.7, 0.8, 0.5))
    w.carve.append((race.buffer(0.25), -2.6))
    return h


def wheel_solid(axle, R):
    """水車的碰撞：每一片槳是尖的，不會把球夾死"""
    s = lane.Solid()
    for i in range(14):
        a = i / 14 * 2 * np.pi + 0.05
        d, t = V(0, np.cos(a), np.sin(a)), V(0, -np.sin(a), np.cos(a))
        lo, hi = axle + d * R * 0.74, axle + d * (R * 1.0)
        p = np.array([lo + t * 0.06 + V(-0.45, 0, 0), lo + t * 0.06 + V(0.45, 0, 0), lo - t * 0.06 + V(-0.45, 0, 0), lo - t * 0.06 + V(0.45, 0, 0), hi + V(-0.45, 0, 0), hi + V(0.45, 0, 0)])
        s.add(p, [[0, 1, 5, 4], [2, 4, 5, 3], [0, 2, 3, 1]], 'rail')
    return rig.pack(s)


# ── 4 滑雪跳台 ──
def h4(w):
    """從山頂的跳台衝下去，飛過山溝"""
    h = Hole(w, '滑雪跳台', 3, TURF)
    F = Frame(39, 37, 7.6, turn_to((39, 37), (26, 20)))
    h.tee = F(0, -23.4, 9.7)
    run = h.strip(F.pts([(0, -22.2, 9.7), (0, -20.6, 9.55), (0, -16.5, 7.6), (0, -10.5, 3.5), (0, -6.2, 1.05), (0, -3.0, 0.12), (0, -1.2, 0.05), (0, 0, 0.20)]), ((0, 2.0), (0.2, 2.2), (1, 2.4)), 'ice',
                  section=lambda a, t: gutter_section(a, 0.02 + 0.28 * smooth(0.0, 0.10, t), 0.5), left='timber', right='timber', ground=False, snow=0.35, under=('wood', 0.22), square=True)
    pad(h, F, 0, -23.4, 3.2, 2.4, [run.start], z=F.o[2] + 9.7, edge='timber', ground=False)
    rig.trestle(w, run, 2.8, 0.22, size=0.24)
    deck(w, h, F, -1.6, 1.6, -24.6, -22.2, 9.7)
    bank = lambda u, q: 0.9 * np.clip((np.abs(u) - 1.7) / 1.9, 0, 1.4) ** 1.8 * (1 - smooth(15, 19, q))
    mound = lambda u, q, a, b, r, k: k * np.exp(-((u - a) ** 2 + (q - b) ** 2) / r**2)
    fall = lambda u, q: -5.9 + 3.2 * (1 - smooth(3.5, 19.5, q)) + bank(u, q) + mound(u, q, -0.8, 12.2, 1.0, 0.42) + mound(u, q, 1.2, 15.0, 1.0, 0.40) - 0.02 * np.minimum(u, 0) * smooth(18, 22, q)
    land = F.ring([(-3.3, 5.0), (3.3, 5.0), (3.2, 15), (2.7, 18), (2.6, 23.0), (0.6, 24.6), (-5.2, 24.4), (-6.6, 21.8), (-5.2, 19.2), (-2.8, 18), (-3.2, 15)])
    brow = lambda x, y: 'flush' if F.back(x, y)[1] < 5.4 else 'stone'
    h.patch(land, F.height(fall), cup=tuple(F(-4.7, 21.9)[:2]), grid=0.6, edge=brow, fillet=0.8)
    # 後面擋球的乾草捆
    for i, (u, q) in enumerate(((-0.4, 25.5), (1.4, 24.9), (2.9, 23.5), (3.3, 21.8), (3.4, 20.0))):
        for k in range(2):
            yaw = -np.arctan2(u - 0.2, q - 19) + 0.05 * (i % 3 - 1)
            w.add(F.put(hay(i * 3 + k), u, q, -5.95 + k * 0.72, yaw))
        rig.cube(h.solid, (-0.95, -0.42, 0), (0.95, 0.42, 1.7), 'rough', F.yaw - np.arctan2(u - 0.2, q - 19), F(u, q, -6.0))
    h.guide = [h.tee, F(0, -16.5, 7.6), F(0, -6.2, 1.1), F(0, 0, 0.2), F(0, 9.5, -3.6), F(0.0, 18.5, -5.8), F(-1.8, 21.0, -5.85), h.cup]
    h.fly = [F(2.5, -27.5, 12.6), F(5.5, -14, 8.5), F(6.5, 0, 4.0), F(5.5, 12, 0.5), F(1.5, 17, -2.6)]
    h.sign = F(-2.2, -23.6, 9.7), 0.4
    h.sign_deck = True
    for s in (-1, 1):
        for q, z in ((-0.4, 0.4), (-21.6, 9.9)):
            w.add(flag(F(s * 1.55, q, z), F.yaw, '#c23b34', 2.0))
    return h


def hay(seed=0):
    """乾草捆"""
    rng = np.random.default_rng(seed)
    c = kit.corners((-0.95, -0.42, 0.0), (0.95, 0.42, 0.70)) + rng.uniform(-0.03, 0.03, (8, 3))
    g = [kit.blocks(c[None], 0.07, 'cloth', hexa('#c9a559') * rng.uniform(0.9, 1.08), seed=seed)]
    for x in (-0.5, 0.5):
        g.append(box((x - 0.02, -0.435, -0.01), (x + 0.02, 0.435, 0.715), 'cloth', hexa('#7c5a34'), 0.004))
    return join(g).dust(0.8, 0.6, 0.95, seed).on_vertices()


def flag(at, yaw, tint, high=1.8):
    """插在雪裡的小三角旗（不會動）"""
    t = np.linspace(0, 1, 7)
    p = np.array([[(x * 0.75, 0.05 * np.sin(x * 7), high - 0.05 - 0.21 + (0.21 * (1 - x)) * s - 0.06 * x) for s in (-1, 1)] for x in t])
    cloth = kit.surface(p, 'cloth', tint=hexa(tint))
    back = cloth.copy()
    back.f, back.n = back.f[:, ::-1], -back.n
    return join([tube(np.array([(0, 0, -0.5), (0, 0, high)]), 0.022, 6, 'wood', hexa('#d9c9b8')), cloth, back]).put(at, yaw).on_vertices()


# ── 5 半管 ──
def h5(w):
    """在半管裡左右擺盪，最後衝上果嶺"""
    h = Hole(w, '半管', 3, TURF)
    F = Frame(27, 57, 9.4, np.pi / 2 + 0.38)
    h.tee = F(0, 0, 0)
    top = ((0, 0.0), (0.12, 1.25), (0.86, 1.25), (1, 0.0))

    def half(a, t):
        high = float(lane.keyed(top, np.array([t]))[0])
        if high < 0.02:
            return np.linspace(-a / 2, a / 2, 17), np.zeros(17)
        return pipe_section(a, high, 17)
    pipe = h.strip(F.pts([(0, 1.1, 0), (0, 4.0, -0.35), (-2.0, 10.0, -1.0), (2.6, 17.5, -1.9), (-1.8, 25.0, -2.8), (0.6, 31.0, -3.1), (0.8, 33.2, -2.55)]), ((0, 3.0), (0.14, 5.0), (0.86, 4.8), (1, 3.0)), 'ice',
                   section=half, left='drift', right='drift', snow=0.7, step=0.42)
    pad(h, F, 0, 0, 3.0, 2.2, [pipe.start])
    h.patch(F.ring([(-0.7, 33.4), (2.3, 33.4), (3.4, 36.5), (1.8, 39.4), (-2.6, 39.6), (-4.4, 37.2), (-3.2, 34.6)]), F.o[2] - 2.55, gates=[pipe.end], cup=tuple(F(-2.6, 37.6)[:2]), fillet=0.9)
    # 迴轉旗門
    for i, (k, side) in enumerate(((0.24, 0.35), (0.36, -0.4), (0.48, 0.35), (0.60, -0.35), (0.73, 0.3))):
        r = pipe.rings[int(k * len(pipe.rings))]
        c = r[8] + (r[16] - r[0]) * side * 0.35
        c[2] = np.interp(side * 0.35, np.linspace(-0.5, 0.5, 17), r[:, 2])
        col = ('#c23b34', '#2d62b3')[i % 2]
        h.round_solid(c, 0.07, 1.3, 'spring', 8)
        h.show.append(tube(np.array([c - V(0, 0, 0.3), c + V(0, 0, 1.5)]), 0.05, 8, 'clay', hexa(col)).on_vertices())
        h.show.append(tube(np.array([c - V(0, 0, 0.02), c + V(0, 0, 0.10)]), 0.09, 10, 'cloth', hexa('#22252b')).on_vertices())
        way = unit(r[16] - r[0])
        quad = np.array([[c + way * a + V(0, 0, z) for z in (0.75, 1.25)] for a in (0.04, 0.34, 0.62)])
        cl = kit.surface(quad, 'cloth', tint=hexa(col))
        back = cl.copy()
        back.f, back.n = back.f[:, ::-1], -back.n
        h.show += [cl.on_vertices(), back.on_vertices()]
    h.guide = [h.tee, F(0, 4.0, -0.3), *[q[8] for q in pipe.rings[16::11]], pipe.end.mean(0), h.cup]
    h.sign = F(-2.3, 0.2, 0), 0.3
    return h


# ── 6 屋頂 ──
def h6(w):
    """在屋頂上打：跳過巷子，再繞下去；煙囪是捷徑"""
    h = Hole(w, '屋頂', 4, TURF)
    F = Frame(-15.5, 11.5, 2.2, 0.62)
    Z = 7.15
    up = Z + 0.5
    h.tee = F(0, -4.6, up)
    a = h.strip(F.pts([(0, -3.5, up), (0, -2.3, Z + 0.42), (0, 0.4, Z + 0.06), (0, 2.8, Z + 0.02), (0, 4.6, Z + 0.34)]), ((0, 2.6), (1, 2.4)), left='timber', right='timber', ground=False, under=('wood', 0.2))
    pad(h, F, 0, -4.6, 2.6, 2.2, [a.start], z=F.o[2] + up, edge='timber', ground=False)
    deck(w, h, F, -1.3, 1.3, -5.7, -3.5, up)
    # 第二間：平台，右邊接到第三間；左後角是煙囪
    zb = Z - 0.35
    ch = F.disc(-1.35, 13.6, 0.30, 6)
    r2 = h.strip(F.pts([(2.2, 11.6, zb), (4.6, 11.6, zb - 0.1), (8.6, 10.4, zb - 0.75), (11.2, 7.2, zb - 1.5), (11.0, 3.2, zb - 2.35), (8.4, 1.0, zb - 3.0), (5.8, 1.9, zb - 3.55)]), ((0, 2.2), (0.3, 1.9), (1, 1.9)),
                 left='timber', right='timber', ground=False, under=('wood', 0.2), bank=((0, 0), (0.45, 9), (0.8, 9), (1, 0)))
    open_ = lambda x, y: 'trim' if F.back(x, y)[1] < 7.3 else 'timber'
    h.patch(F.ring([(-2.3, 6.5), (2.2, 6.5), (2.2, 14.4), (-2.3, 14.4)]), F.height(lambda u, q: zb + 0.11 * smooth(7.9, 6.7, q)), gates=[r2.start], edge=open_, fillet=0, holes=[ch], hole_edge='flush', grid=0.45, ground=False)
    rig.trestle(w, r2, 2.4, 0.2, size=0.18, first=4.6)
    zg = zb - 3.75
    h.patch(F.ring([(5.9, 0.3), (5.9, 4.2), (4.6, 5.6), (3.2, 4.4), (3.2, 0.3)]), F.o[2] + zg + 0.2, gates=[r2.end], cup=tuple(F(4.2, 4.0)[:2]), ground=False, fillet=0.4, edge='timber')
    deck(w, h, F, 3.4, 5.7, 0.5, 4.2, zg + 0.2)
    # 煙囪：掉進去從第三間的爐子出來
    c = F(-1.35, 13.6, zb)
    shaft = lathe([(0.30, 0.0), (0.30, -1.4), (0.0, -1.4)], 20, 'stone', 0.10, 40, up=None).move(*c)
    w.add(kit.fix(shaft))
    w.add(box((-0.62, -0.62, -1.9), (0.62, 0.62, -0.06), 'stone', 1.0, 0.03).put(c, F.yaw))
    out = F(3.6, 0.55, zg + 0.62)
    h.zones.append(dict(kind='carry', shape='cylinder', at=c - V(0, 0, 0.42), half=(0.34, 0.34, 0.30), path=[c - V(0, 0, 0.35), c - V(0, 0, 2.2), F(-1.0, 10, zb - 3.4), F(3.6, -0.2, zg + 0.75), out], speed=9.0, exit=tuple(F.way(0.05, 1.1, 0.0))))
    pipe = tube(np.array([F(3.6, -1.3, zg + 0.9), F(3.6, -0.6, zg + 0.9), F(3.6, 0.28, zg + 0.72)]), 0.26, 14, 'metal', 0.9, caps=None)
    w.add(pipe, kit.fix(tube(np.array([F(3.6, 0.30, zg + 0.715), F(3.6, 0.26, zg + 0.722)]), 0.22, 14, 'cloth', 0.02, caps='cloth')))
    h.guide = [h.tee, F(0, 2.6, Z), F(0, 4.6, Z + 0.3), F(0.2, 8.8, zb), F(1.6, 11.6, zb), F(4.6, 11.6, zb - 0.1), *[q.mean(0) for q in r2.rings[14::8]], h.cup]
    h.sign = F(-2.0, -5.0, up), 0.3
    h.fly = [F(-1.0, -10.5, Z + 3.4), F(-5.5, 0, Z + 4.2), F(-5.5, 10, Z + 4.0), F(1, 17.5, Z + 2.8), F(9.5, 14.5, Z + 1.0), F(12.5, 5.5, Z - 1.2), F(8.0, -1.5, Z - 1.6)]
    h.sign_deck = True
    for u, q, yaw, seed, kw in ((0, 0.4, np.pi / 2, 21, dict(L=4.8, D=4.0, roof='#8f4f49', shutter='#6b8a80', doors=((1, 1),), stack=False)), (-0.1, 10.7, 0.0, 22, dict(L=5.0, D=4.4, upper=1.5, roof='#5f7480', shutter='#a4574b', wall='#f3dcc0', doors=((0, 1),), stack=False)),
                                (8.0, 8.0, 0.75, 23, dict(L=4.2, D=3.6, upper=0, pitch=50, roof='#7c6a4e', shutter='#6d86a0', doors=((0, 0),), stack=False))):
        house, smoke = v.house(seed=seed, **kw)
        z = {21: -1.0, 22: -1.14, 23: -0.3}[seed]
        w.add(F.put(house, u, q, z, yaw))
        w.pad(*F(u, q)[:2], 3.4, F.o[2] + z)
        roof_solid(h, F, u, q, yaw, kw['L'], kw['D'], z, 0.7 + 2.1 + kw.get('upper', 1.9))
    return h


def roof_solid(h, F, u, q, yaw, L, D, z, wall):
    """房子的碰撞：掉在屋頂上會滾到街上"""
    r = (D / 2 + 0.5) * np.tan(np.radians(50))
    a, b = L / 2 + 0.4, D / 2 + 0.5
    p = np.array([(-a, -b, wall - 0.4), (a, -b, wall - 0.4), (a, b, wall - 0.4), (-a, b, wall - 0.4), (-a, 0, wall - 0.4 + r), (a, 0, wall - 0.4 + r)])
    lo = np.array([(-L / 2, -D / 2, 0), (L / 2, -D / 2, 0), (L / 2, D / 2, 0), (-L / 2, D / 2, 0), (-L / 2, -D / 2, wall), (L / 2, -D / 2, wall), (L / 2, D / 2, wall), (-L / 2, D / 2, wall)])
    m = kit.rot(F.yaw + yaw).T
    at = F(u, q, z)
    h.solid.add(p @ m + at, [[0, 1, 5, 4], [2, 3, 4, 5]], 'out')
    h.solid.add(p @ m + at, [[1, 2, 5], [3, 0, 4]], 'out')
    h.solid.add(lo @ m + at, [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], 'out')


# ── 7 木材場 ──
def h7(w):
    """閃過擺盪的圓木，鑽進挖空的樹幹"""
    h = Hole(w, '木材場', 3, TURF)
    F = Frame(9, -52, 0.9, -np.pi / 2)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 6), (0, 12.0)]), 3.0, left='timber', right='timber')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='timber')
    for q, ph in ((4.4, 0.0), (8.4, 0.5)):
        rig.pendulum(h, F(0, q), F.way(0, 1), 3.1, 1.6, 0.30, 0.62, 3.4, ph, w=w)
    # 鋸木場的院子：左邊樹幹、右邊繞路
    trunk = h.strip(F.pts([(-2.3, 18.6, 0.0), (-2.4, 20.0, 0.10), (-2.6, 23.0, 0.34), (-2.7, 25.6, 0.38)]), ((0, 1.7), (0.22, 0.98), (1, 0.98)), 'wood', section=lambda a, t: pipe_section(a, 0.02 + 0.48 * smooth(0.03, 0.22, t), 13), left=None, right=None, ground=0.8, snow=0, tint='#b98f5f')
    way = h.strip(F.pts([(2.4, 18.6, 0.0), (3.6, 21.5, 0.0), (5.2, 25.0, 0.03), (3.8, 28.6, 0.08), (1.2, 29.6, 0.1)]), 2.2, left='stone', right='stone', bank=((0, 0), (0.6, -8), (1, 0)))
    h.patch(F.ring([(-1.5, 12.2), (1.5, 12.2), (3.9, 14.0), (3.9, 18.4), (1.2, 18.4), (0.4, 17.2), (-1.4, 18.4), (-3.2, 18.4), (-3.9, 16.6), (-3.7, 14.0)]), F.o[2], gates=[a.end, trunk.start, way.start], fillet=0.5)
    for i, (u, q, r) in enumerate(((0.6, 14.9, 0.34), (2.1, 16.6, 0.26), (3.9, 23.2, 0.22), (5.3, 26.4, 0.22))):
        z = 0 if q < 19 else 0.07
        h.round_solid(F(u, q, z), r, 0.42, 'rail', 14)
        h.show.append(stump(r, 0.42, i).move(*F(u, q, z)))
    h.patch(F.ring([(1.0, 28.4), (1.0, 31.0), (-1.2, 33.0), (-4.4, 32.6), (-5.6, 30.0), (-4.6, 27.0), (-3.9, 25.1), (-1.4, 25.1), (-0.9, 27.0)]), F.o[2] + 0.1, gates=[way.end], cup=tuple(F(-3.4, 30.6)[:2]), fillet=0.8,
            edge=lambda x, y: 'flush' if F.back(x, y)[1] < 25.4 else 'stone')
    # 入口兩側的木頭：跟著邊緣往上，接到樹幹的斷面
    n = int(len(trunk.rings) * 0.22)
    for e, turn in ((0, -1), (-1, 1)):
        p = trunk.rings[:n + 1, e][::turn]
        o = unit((p - trunk.rings[:n + 1, 6][::turn]) * [1, 1, 0])
        curbs.timber(h, p, o, np.tile(V(0, 0, 1), (n + 1, 1)), False, 0.22, 0.20, 0.5, 0.6)
    # 樹幹的外皮
    mid = trunk.rings[n:, 6] + V(0, 0, 0.47)
    h.show += [tube(mid, 0.66, 18, 'bark', 1.0, caps=None, seed=8, bulge=0.05).dust(0.9, 0.5, 0.9), kit.fix(inside(mid, 0.53))]
    h.show += [ring_end(mid[0], unit(mid[0] - mid[1]), 0.53, 0.66), ring_end(mid[-1], unit(mid[-1] - mid[-2]), 0.53, 0.66)]
    for g in (tube(mid, 0.67, 14, 'bark', caps=None), inside(mid, 0.53), *h.show[-2:]):
        h.solid.add(g.p, g.f, 'rail')
    # 樹幹底下的溝
    w.carve.append((F.ring([(-5.4, 20.4), (0.4, 20.4), (0.9, 23.9), (-5.4, 23.9)]), F.o[2] - 2.0))
    w.carve.append((F.ring([(-4.6, 23.6), (-0.6, 23.6), (-0.6, 25.6), (-4.6, 25.6)]), F.o[2] - 0.4))
    h.guide = [h.tee, F(0, 12.0), F(-1.6, 16.6), F(-2.3, 18.6), F(-2.6, 23.0, 0.42), F(-2.7, 25.6, 0.48), F(-2.9, 28.0, 0.2), h.cup]
    h.sign = F(-2.4, 0.2), 0.3
    sawmill(w, F)
    return h


def inside(mid, r):
    g = tube(mid, r, 18, 'wood', hexa('#a9835a') * 0.55, caps=None)
    g.f, g.n = g.f[:, ::-1], -g.n
    return g


def ring_end(at, way, r0, r1):
    a = np.linspace(0, 2 * np.pi, 25)
    x = unit(np.cross(way, V(0, 0, 1)))
    y = np.cross(x, way)
    ring = np.cos(a)[:, None] * x + np.sin(a)[:, None] * y
    p = np.stack([at + ring * r0, at + ring * r1])
    g = kit.surface(p, 'wood', tint=hexa('#d9b27c'))
    if (g.n @ way).mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    return kit.fix(g)


def stump(r, high, seed=0):
    return join([tube(np.array([(0, 0, -0.3), (0.01, 0, high * 0.5), (0, 0, high)]), r, 14, 'bark', 1.0, seed=seed, bulge=0.04)]).turn(seed).on_vertices()


def sawmill(w, F):
    """開放式的鋸木棚：柱子、單斜屋頂、鋸台上的大圓鋸，旁邊堆著木材"""
    g = []
    for x in (-3.2, 0, 3.2):
        for y, z in ((-2.0, 3.4), (2.0, 4.6)):
            g.append(beam((x, y, -0.5), (x, y, z), 0.24, 0.24, seed=int(x * 10 + y)))
        g.append(beam((x, -2.6, 3.36), (x, 2.6, 4.92), 0.2, 0.22, seed=int(x * 7) + 60))
    for y in np.linspace(-2.5, 2.5, 6):
        z = 3.52 + (y + 2.6) * 0.3
        g.append(beam((-4.0, y, z), (4.0, y, z), 0.12, 0.12, seed=int(y * 9) + 80))
    for i, x in enumerate(np.arange(-4.0, 4.0, 0.42)):
        g.append(beam((x + 0.21, -2.9, 3.52), (x + 0.21, 2.9, 5.26), 0.40, 0.05, seed=i + 90, wobble=0.0).dust(0.9, 0.4, 0.8, i))
    g.append(pillow((-4.0, 2.6, 5.23), (4.0, 2.6, 5.23), 0.9, 0.16, 5, over=0.02))
    # 鋸台
    g += [beam((-2.6, 0, 0.75), (2.6, 0, 0.75), 0.9, 0.12, seed=3, base='#d8b98c')] + [beam((x, y, -0.2), (x, y, 0.7), 0.12, 0.12, seed=9) for x in (-2.3, 2.3) for y in (-0.35, 0.35)]
    a = np.arange(60) / 60 * 2 * np.pi
    rr = np.where(np.arange(60) % 2, 0.74, 0.68)
    disc = np.column_stack([np.cos(a) * rr, 0 * a, np.sin(a) * rr + 0.86])
    for s in (-1, 1):
        p = np.vstack([disc + V(0, 0.012 * s, 0), [[0, 0.012 * s, 0.86]]])
        q = np.arange(60)
        f = np.column_stack([q, (q + 1) % 60, np.full(60, 60)])
        g.append(kit.Part(p, f if s < 0 else f[:, ::-1], np.tile(V(0, s, 0), (61, 1)), p[:, [0, 2]], 'metal', 1.6))
    g += [tube(np.array([(-2.4, 0.0, 1.03), (-0.72, 0.0, 1.03)]), 0.2, 14, 'bark', seed=6)]
    w.add(F.put(join(g).on_vertices(), 8.6, 13.5, -0.1, 0.12))
    w.pad(*F(8.6, 13.5)[:2], 4.6, F.o[2] - 0.15)
    for i, (u, q, yaw) in enumerate(((7.6, 6.0, 0.1), (-5.6, 8.0, 0.0), (9.6, 20.5, 0.5))):
        def make(u=u, q=q, yaw=yaw, i=i):
            at = F(u, q)
            w.add(v.woodpile(6, 3.4, 0.26, i + 7).put(V(at[0], at[1], float(w.height(at[0], at[1])) - 0.05), F.yaw + yaw + np.pi / 2))
        w.later.append(make)


# ── 8 纜車 ──
def h8(w):
    """把球推進靠站的纜車，坐過河谷，到站之前打出去"""
    h = Hole(w, '纜車', 4, TURF)
    A = Frame(-27, -9, 4.6, np.pi)
    h.tee = A(0, 0)
    a = h.strip(A.pts([(0, 1.1), (0, 4.0, 0.1), (0, 6.6, 0.3)]), ((0, 2.8), (1, 3.4)), left='timber', right='timber', ground=True)
    pad(h, A, 0, 0, 2.8, 2.2, [a.start], edge='timber')
    zf = 0.3
    dock = lambda x, y: ('stop' if min(abs(A.back(x, y)[0] - 1.65), abs(A.back(x, y)[0] + 1.65)) > 0.95 else 'trim') if A.back(x, y)[1] > 10.55 else 'stop' if abs(A.back(x, y)[0]) < 0.7 and A.back(x, y)[1] > 8.9 else 'timber'
    h.patch(A.ring([(-1.7, 6.8), (1.7, 6.8), (3.0, 8.0), (3.0, 9.0), (2.55, 10.2), (2.55, 10.6), (0.75, 10.6), (0.75, 10.3), (0, 9.2), (-0.75, 10.3), (-0.75, 10.6), (-2.55, 10.6), (-2.55, 10.2), (-3.0, 9.0), (-3.0, 8.0)]), A.height(lambda u, q: zf + 0.06 * smooth(9.9, 10.5, q)), gates=[a.end], edge=dock, fillet=0, grid=0.4, ground=False)
    B = Frame(-27, -52.4, 5.2, np.pi)
    far = lambda x, y: ('stop' if min(abs(B.back(x, y)[0] - 1.65), abs(B.back(x, y)[0] + 1.65)) > 0.95 else 'trim') if B.back(x, y)[1] < 0.05 else 'stone'
    h.patch(B.ring([(-3.0, 0), (3.0, 0), (3.0, 3.2), (4.6, 5.6), (3.4, 9.0), (-0.6, 9.6), (-3.4, 7.8), (-3.6, 4.6), (-3.0, 3.0)]), B.height(lambda u, q: 0.05 * smooth(2.5, 5, q) * 8), cup=tuple(B(1.6, 7.2)[:2]), edge=far, fillet=0, grid=0.6, ground=True)
    ride, hold = 7.0, 4.5
    T = 2 * (ride + hold)
    gap, long = 0.05, 2.7
    for k, u in enumerate((-1.65, 1.65)):
        o = A(u, 10.6 + gap + long / 2, zf)
        end = B(u, 0, 0) - A(u, 10.6, zf) - A.way(0, 2 * gap + long)
        solid, show = cabin(o, A.yaw, 1.7, long, ('#b9382f', '#2f5f9e')[k])
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=tuple(end), period=T, phase=0.5 * k + 0.5 - hold / T, hold=hold / T, solid=solid, show=show, light=[o + end * 0.5 + V(0, 0, 0.6)]))
        # 靠站的時候往月台推，球自己會滾出來
        ph = 0.5 * k + 0.5 - hold / T
        out = B(u, -long / 2 + 0.25, 0.35)
        h.zones.append(dict(kind='push', shape='box', at=out, half=(0.8, long / 2 + 0.25, 0.4), yaw=B.yaw, push=tuple(B.way(0, rig.UNLOAD)), limit=2.6, period=T, phase=ph - (0.5 - hold / T) - 0.2 / T, duty=(hold - 0.6) / T))
        # 纜車不在的時候有橫桿擋著；停好了橫桿升起來，靠著橫桿的球會滾進車廂
        for G, q, z, p in ((A, 10.46, zf + 0.06, ph + 0.5), (B, 0.14, 0.0, ph)):
            rig.bar_gate(w, h, G, u, q, z, 1.72, T, p, hold / T, '#b9382f', snow=1.0)
        h.zones.append(dict(kind='push', shape='box', at=A(u, 10.25, zf + 0.25), half=(0.85, 0.55, 0.3), yaw=A.yaw, push=tuple(A.way(0, 7.0)), limit=2.2, period=T, phase=ph - (1 - hold / T) - 0.15 / T, duty=(hold - 0.9) / T))
        # 纜繩
        c0, c1 = o + V(0, 0, 3.3) - A.way(0, 3.4), o + end + V(0, 0, 3.3) + A.way(0, 3.4)
        w.add(tube(c0 + (c1 - c0) * np.linspace(0, 1, 15)[:, None], 0.028, 6, 'metal', 0.35, caps=None).on_vertices())
    w.marks += [dict(kind='motor', at=A(0, 9.5, zf + 3.0), size=2.6), dict(kind='motor', at=B(0, 1.5, 3.0), size=2.6)]
    station(w, h, A, 8.8, zf, 3.3)
    station(w, h, B, 1.8, 0.0, 3.3)
    w.add(A.put(join([box((-3.3, 6.6, -0.3), (3.3, 10.58, -0.04), 'wood', 0.85, 0.02)]), 0, 0, zf))
    for u in (-2.9, 2.9):
        for q in (7.2, 10.2):
            rig.post(w, A(u, q), A.o[2] + zf - 0.28, 0.3)
    h.fly = [A(-7.5, -3, 4.2), A(-8.5, 10, 3.6), A(-8.0, 26, 3.0), B(-7.5, 3, 3.6), B(-6.2, 8.2, 3.9)]
    h.guide = [h.tee, A(0, 6.6, 0.3), A(1.3, 9.0, 0.35), A(1.65, 12.0, 0.4), B(1.65, -1.6, 0.1), B(1.65, 1.2, 0.05), h.cup]
    h.sign = A(-2.3, 0.0), 0.3
    band = FLOW.buffer(5.4).intersection(rect(-46, -54, -8, -20)).difference(w.open)
    p, f, _ = rig.sheet(band, WATER, 2.4)
    h.solid.add(p, f, 'out')
    return h


def cabin(o, yaw, wide, long, tint):
    """纜車：木頭車廂、前後開口、鋪著乾草，吊臂掛在鋼索上"""
    a, b = wide / 2, long / 2
    s = rig.carriage(o, yaw, wide, long)
    g = [box((-a - 0.06, -b, -0.22), (a + 0.06, b, -0.05), 'wood', 0.8, 0.02)]
    q = np.array([[(x, y, 0.0 + 0.012 * kit.N0(V(x * 9, y * 9, 1))) for x in np.linspace(-a, a, 8)] for y in np.linspace(-b + 0.02, b - 0.02, 12)])
    g.append(kit.surface(q, 'cloth', tint=hexa('#c9a559')))
    col = hexa(tint)
    for u in (-a - 0.02, a + 0.02):
        for i, y in enumerate(np.linspace(-b, b, 10)[:-1]):
            d = (2 * b) / 9
            g.append(box((u - 0.035, y + 0.006, -0.2), (u + 0.035, y + d - 0.006, 0.92), 'wood', col * (0.92 + 0.12 * ((i * 7) % 3) / 2), 0.008))
        g += [box((u - 0.06, -b, 0.92), (u + 0.06, b, 1.0), 'wood', hexa('#e9dcc2'), 0.01), box((u - 0.06, -b, 1.98), (u + 0.06, b, 2.08), 'wood', hexa('#e9dcc2'), 0.01)]
        for y in (-b + 0.05, -b / 3, b / 3, b - 0.05):
            g.append(box((u - 0.045, y - 0.045, 0.98), (u + 0.045, y + 0.045, 2.0), 'wood', hexa('#e9dcc2'), 0.008))
    x = np.linspace(-a - 0.22, a + 0.22, 11)
    arch = np.array([[(k, y, 2.10 + 0.34 * (1 - (k / (a + 0.22)) ** 2)) for k in x] for y in np.linspace(-b - 0.18, b + 0.18, 4)])
    roof = kit.surface(arch, 'wood', tint=col)
    if roof.n[:, 2].mean() < 0:
        roof.f, roof.n = roof.f[:, ::-1], -roof.n
    under = roof.copy()
    under.f, under.n = under.f[:, ::-1], -under.n
    g += [roof, under.move(0, 0, -0.03), kit.surface(arch + V(0, 0, 0.05) + V(0, 0, 0.05) * kit.N0(arch * 2, 1)[..., None], 'snow')]
    for y in (-b - 0.17, b + 0.17):
        g.append(tube(np.array([(k, y, 2.09 + 0.34 * (1 - (k / (a + 0.22)) ** 2)) for k in x]), 0.035, 7, 'wood', hexa('#e9dcc2')))
    g += [beam((0, -0.5, 2.44), (0, -0.12, 3.24), 0.07, 0.07, 1.0, layer='metal'), beam((0, 0.5, 2.44), (0, 0.12, 3.24), 0.07, 0.07, 1.0, layer='metal'), box((-0.09, -0.34, 3.2), (0.09, 0.34, 3.36), 'metal', 1.0, 0.02)]
    for y in (-0.22, 0.22):
        g.append(tube(np.array([(-0.05, y, 3.36), (0.05, y, 3.36)]), 0.12, 14, 'metal', 1.3, caps='metal'))
    return s, [join(g).put(o, yaw)]


def station(w, h, F, q, z, cable):
    """纜車站：棚子蓋在月台上面，鋼索繞過大輪子"""
    g = []
    for u in (-3.35, 0, 3.35):
        for y in ((-1.7, 1.55) if u else (1.55,)):
            g.append(beam((u, y, -0.3), (u, y, cable + 0.45), 0.24, 0.24, seed=int(u * 9 + y * 3)))
            rig.cube(h.solid, (-0.125, -0.125, -0.3), (0.125, 0.125, 2.0), 'rail', F.yaw, F(u, q + y, z))
    for y in (-1.7, 1.55):
        g.append(beam((-3.7, y, cable + 0.45), (3.7, y, cable + 0.45), 0.24, 0.26, seed=int(y * 11)))
    for u in (-3.35, 3.35):
        g += [beam((u, -1.7, cable - 0.6), (u, -0.7, cable + 0.4), 0.12, 0.14, seed=4), beam((u, 1.55, cable - 0.6), (u, 0.6, cable + 0.4), 0.12, 0.14, seed=5)]
    g += kit.flat(v.gable_roof(7.4, 4.0, cable + 0.56, 40, 0.35, 0.4, '#5f7480', 8)[0])
    for u in (-1.65, 1.65):
        a = np.linspace(0, 2 * np.pi, 25)
        g += [tube(np.column_stack([np.full(25, u), np.cos(a) * 0.42, np.sin(a) * 0.42 + cable - 0.42]), 0.05, 8, 'metal', 1.1, caps=None)]
        g += [beam((u, -0.4 * np.cos(k), cable - 0.42 - 0.4 * np.sin(k)), (u, 0.4 * np.cos(k), cable - 0.42 + 0.4 * np.sin(k)), 0.05, 0.05, 1.0, layer='metal') for k in (0.2, 1.25, 2.3)]
        g.append(beam((u, 0, cable - 0.42), (u, 0, cable + 0.4), 0.09, 0.09, 1.0, layer='metal'))
    for u in (-2.9, 2.9):
        g.append(v.lantern(1.0, 1.0).move(u, 1.2, cable + 0.25))
    w.add(F.put(join(g).on_vertices(), 0, q, z))


# ── 9 鐘樓 ──
SPIRAL = np.radians(28), np.radians(540)


def spiral_z(Z, q):
    """滑道轉到 q 的時候多高"""
    return Z - 0.2 - 5.9 * (q - SPIRAL[0]) / (SPIRAL[1] - SPIRAL[0])


def h9(w):
    """從搖晃的大鐘底下出發，繞著鐘樓滑下來，小心廣場上轉動的指針"""
    h = Hole(w, '鐘樓', 4, TURF)
    F = Frame(11, 31, 1.6)
    Z = 9.4
    r = 4.15
    h.tee = F(-2.85, -0.45, Z)
    a0, a1 = SPIRAL
    pts = [(r * np.cos(q), r * np.sin(q), spiral_z(Z, q)) for q in np.linspace(a0, a1, 52)]
    head = [(2.2, -0.75, Z), (3.1, -0.78, Z), (3.95, -0.35, Z - 0.05), (4.28, 0.5, Z - 0.11), (4.1, 1.35, Z - 0.16)]
    spiral = h.strip(F.pts([*head, *pts, (-4.12, -1.3, 2.98), (-3.8, -3.3, 2.18), (-3.0, -5.2, 1.22), (-1.9, -6.7, 0.68), (-1.55, -7.2, 0.52)]), ((0, 2.0), (0.05, 1.8), (0.85, 1.8), (1, 2.4)), 'metal', look='wood', left='timber', right='timber', ground=False, step=0.55, under=('wood', 0.18), snow=0.25,
                     bank=((0, 0), (0.05, -7), (0.8, -7), (0.95, 0), (1, 0)), tint='#c9a97c')
    # 塔上的平台：發球台是伸出去的陽台，對面的出口接滑道
    h.patch(F.ring([(-3.8, -1.45), (-1.9, -1.8), (2.0, -1.8), (2.0, 1.8), (-1.9, 1.8), (-3.8, 1.45)]), F.o[2] + Z, gates=[spiral.start], edge='timber', ground=False, fillet=0, snow=0.35)
    under = [box((-3.95, -1.6, Z - 0.30), (-1.9, 1.6, Z - 0.05), 'wood', 0.85, 0.02), box((1.9, -2.0, Z - 0.30), (2.25, 2.0, Z - 0.05), 'wood', 0.85, 0.02)]
    for q in (-1.25, 1.25):
        under += [beam((-1.9, q, Z - 1.75), (-3.6, q, Z - 0.3), 0.18, 0.2, seed=int(q * 4) + 7), beam((-1.9, q, Z - 0.42), (-3.85, q, Z - 0.42), 0.2, 0.22, seed=int(q * 4) + 17)]
    w.add(F.put(join(under).on_vertices()))
    P = F(-0.6, -11.4)
    dish = lambda u, q: 0.10 + 0.016 * ((u + 0.6) ** 2 + (q + 11.4) ** 2)
    h.patch(F.disc(-0.6, -11.4, 4.7, 14), F.height(dish), gates=[spiral.end], cup=tuple(F(-0.6, -14.3)[:2]), grid=0.6, fillet=0.4)
    # 指針
    hub = F(-0.6, -11.4, 0.10)
    # 長針貼著鐘面掃，短針比較高，球從下面滾得過去
    for long, T, ph, col, z, low in ((3.9, 11.0, 0.0, '#2d3138', 0.15, 0.06), (2.5, -19.0, 0.35, '#2d3138', 0.44, 0.0)):
        prof = lambda y: 0.12 + 0.16 * np.exp(-((y - long * 0.70) / (0.13 * long)) ** 2)
        y = np.linspace(0.0, long, 22)
        wide = np.where(y > long * 0.86, np.interp(y, [long * 0.86, long], [prof(long * 0.86), 0.015]), prof(y))
        up = z + 0.016 * y**2
        s = lane.Solid()
        box_ = np.array([[(-q, k, e - 0.07 - low), (-q, k, e + 0.07), (q, k, e + 0.07), (q, k, e - 0.07 - low), (-q, k, e - 0.07 - low)] for q, k, e in zip(wide, y, up)])
        rig.skin(s, box_ + hub, 'rail', np.column_stack([0 * y, y, up]) + hub)
        top = np.array([[(-q, k, e + 0.07), (q, k, e + 0.07)] for q, k, e in zip(wide, y, up)])
        g = []
        for zz, flip in ((0, False), (-0.14, True)):
            sf = kit.surface(top + V(0, 0, zz), 'clay', tint=hexa(col))
            if (sf.n[:, 2].mean() < 0) != flip:
                sf.f, sf.n = sf.f[:, ::-1], -sf.n
            g.append(sf)
        for q in (0, 1):
            wall = np.stack([top[:, q], top[:, q] - V(0, 0, 0.14)], 1)
            sf = kit.surface(wall, 'clay', tint=hexa(col))
            if (sf.n[:, 0].mean() > 0) != (q == 1):
                sf.f, sf.n = sf.f[:, ::-1], -sf.n
            g.append(sf)
        h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=hub, period=T, phase=ph, solid=rig.pack(s), show=[join(g).move(*hub)], light=[hub + V(1.4, 1.4, 0.6)]))
    h.round_solid(hub, 0.2, 0.56, 'rail', 14)
    w.add(lathe([(0, -0.05), (0.26, -0.05), (0.26, 0.06), (0.2, 0.12), (0.19, 0.50), (0.12, 0.58), (0, 0.61)], 20, 'metal', hexa('#c9a45c') * 2).move(*hub).on_vertices())
    # 鐘面的數字
    for i, t in enumerate(('XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI')):
        q = np.pi / 2 - i * np.pi / 6 + np.pi
        d = V(np.cos(q), np.sin(q), 0)
        e = 3.55
        at = P + d * e + V(0, 0, 0.10 + 0.016 * e * e + 0.012)
        if i == 0:
            at = P + d * 3.75 + V(0, 0, 0.10 + 0.016 * 3.75**2 + 0.012)
        L = rig.letters(t, 0.62).turn(-np.pi / 2, 0).turn(q - np.pi / 2)
        L.p = L.p + at
        # 貼著碗形的鐘面
        L.p[:, 2] = P[2] + 0.10 + 0.016 * ((L.p[:, 0] - P[0]) ** 2 + (L.p[:, 1] - P[1]) ** 2) + 0.022
        L.tint[:] = hexa('#fbf5e4')
        w.add(L.on_vertices())
    tower(w, h, F, Z)
    # 大鐘
    top = F(0, 0, Z + 2.75)
    s = lane.Solid()
    k = 1.42
    ring = [(0.0, -0.30), (0.28, -0.45), (0.36, -0.80), (0.47, -0.98), (0.56, -1.12), (0.62, -1.11), (0.62, -1.06), (0.44, -0.80), (0.36, -0.55), (0.30, -0.18), (0.0, -0.10)]
    body = lathe([(q * k, z * k) for q, z in ring], 16, 'metal', 1.0, 50)
    drop_ = 1.1
    s.add(body.p + top - V(0, 0, drop_), body.f, 'metal')
    g = [rig.bell(k).move(0, 0, -drop_), beam((-0.75, 0, 0), (0.75, 0, 0), 0.22, 0.26, seed=2), beam((0, 0, -drop_ - 0.05), (0, 0, 0), 0.2, 0.12, seed=3)]
    h.movers.append(dict(kind='swing', axis=(0, 1, 0), origin=top, period=3.4, phase=0.0, amount=0.40, solid=rig.pack(s), show=[join(g).move(*top)], light=[F(1.35, -1.35, Z + 1.1)]))
    w.marks.append(dict(kind='bell', at=top - V(0, 0, 1.9), size=1.5))
    h.guide = [h.tee, F(0.2, -0.65, Z), F(2.7, -0.76, Z), *[q.mean(0) for q in spiral.rings[4::5]], spiral.end.mean(0), F(-2.6, -11.0, 0.3), h.cup]
    h.fly = [F(10, 4, 14.5), F(12.5, -5, 10.5), F(9, -15, 6.5), F(1.5, -20.5, 4.6)]
    h.sign = F(-6.0, -10.0, 0.1), 0.6
    return h


def tower(w, h, F, Z):
    """石頭鐘樓：四面石牆、四根柱子、尖屋頂；滑道用斜撐架在牆上"""
    a = 1.95
    g = []
    corners = [(-a, -a), (a, -a), (a, a), (-a, a)]
    for i in range(4):
        p, q = V(*corners[i], 0), V(*corners[(i + 1) % 4], 0)
        d = unit(q - p)
        n = V(d[1], -d[0], 0)
        W = v.Wall(p, d, n)
        slit = 2.2 + 1.7 * i
        v.stone_rows(W, 0, 2 * a, -1.2, Z - 0.25, seed=i + 3, course=0.42, lo=0.45, hi=1.0, out=0.07, holes=[(a - 0.45, slit - 0.6, a + 0.45, slit + 0.65)])
        v.window(W, a, slit, 0.62, 0.95, i, None, 1.0)
        g += W.parts
        g += [beam(V(*corners[i], Z - 0.1) + V(0, 0, 0), V(*corners[i], Z + 3.3), 0.36, 0.36, seed=i + 5)]
        g += [beam(p + V(0, 0, Z + 3.2) - d * 0.3, q + V(0, 0, Z + 3.2) + d * 0.3, 0.3, 0.32, seed=i + 9)]
        for e, s in ((p, 1), (q, -1)):
            g.append(beam(e + V(0, 0, Z + 2.2), e + d * s * 0.95 + V(0, 0, Z + 3.1), 0.16, 0.18, seed=i + 13))
    g.append(box((-a + 0.05, -a + 0.05, -1.2), (a - 0.05, a - 0.05, Z - 0.25), 'plaster', 0.7, 0.0))
    # 屋頂：四面往上收
    for i in range(4):
        d = unit(V(*corners[(i + 1) % 4], 0) - V(*corners[i], 0))
        n = V(d[1], -d[0], 0)
        eave = a + 0.65
        rows, tall = 13, 5.2
        # 瓦片底下釘一層木板，不然從下面看瓦縫會透光
        f = np.linspace(0, 1, 12)
        r, z = eave * (1 - f) ** 1.18, tall * f
        for up in (True, False):
            q = np.maximum(r - (0.02 if up else 0.09), 0)
            under = np.stack([np.outer(q, d) * s + np.outer(q, n) + np.outer(z + Z + (3.13 if up else 3.10), (0, 0, 1)) for s in np.linspace(-1, 1, 9)], 1)
            sf = kit.surface(under, 'wood', tint=hexa('#8d7a66'))
            if (sf.n[:, 2].mean() > 0) != up:
                sf.f, sf.n = sf.f[:, ::-1], -sf.n
            g.append(sf)
        for k in range(rows):
            f0, f1 = k / rows, (k + 1.25) / rows
            lean = lambda f: (eave * (1 - f) ** 1.18, tall * f)
            (r0, z0), (r1, z1) = lean(f0), lean(min(f1, 1.0))
            m = max(1, int(round(2 * r0 / 0.46)))
            rng = np.random.default_rng(i * 40 + k)
            xs = np.linspace(-r0, r0, m + 1)
            for j in range(m):
                x0, x1 = xs[j] + 0.008, xs[j + 1] - 0.008
                s1 = r1 / max(r0, 1e-3)
                lift = 0.07 + rng.uniform(0, 0.02)
                b0 = lambda x, rr, zz, e: d * x + n * rr + V(0, 0, Z + 3.15 + zz) + (n * 0.55 + V(0, 0, 0.83)) * e
                c = np.array([b0(x0, r0, z0, 0.02), b0(x1, r0, z0, 0.02), b0(x0 * s1, r1, z1, 0.0), b0(x1 * s1, r1, z1, 0.0), b0(x0, r0, z0, lift + 0.02), b0(x1, r0, z0, lift + 0.02), b0(x0 * s1, r1, z1, 0.035), b0(x1 * s1, r1, z1, 0.035)])
                g.append(kit.blocks(c[None], 0.012, 'clay', hexa('#5f7480') * (1 + rng.normal(0, 0.12)), seed=k * 9 + j).dust(0.95 if rng.random() < 0.72 else 0.2, 0.25, 0.6, j + k))
    g.append(lathe([(0.10, 0), (0.12, 0.2), (0.05, 0.5), (0.045, 1.2), (0.0, 1.22)], 10, 'metal', hexa('#c9a45c') * 2).move(0, 0, Z + 8.2))
    g.append(lathe([(0, 0), (0.12, 0.05), (0.16, 0.16), (0.12, 0.27), (0, 0.32)], 14, 'metal', hexa('#c9a45c') * 2).move(0, 0, Z + 9.1))
    w.add(join(g).on_vertices().put(F.o, F.yaw))
    rig.cube(h.solid, (-a, -a, -1.2), (a, a, Z - 0.25), 'curb', F.yaw, F.o)
    for x, y in corners:
        rig.cube(h.solid, (x - 0.18, y - 0.18, Z), (x + 0.18, y + 0.18, Z + 3.2), 'rail', F.yaw, F.o)
    w.pad(*F.o[:2], 3.2, F.o[2] - 0.1)
    # 滑道的斜撐
    for i, q in enumerate(np.arange(np.radians(45), SPIRAL[1] - 0.2, np.radians(45))):
        z = spiral_z(Z, q) - 0.2
        d = V(np.cos(q), np.sin(q), 0)
        r0 = a / max(abs(d[0]), abs(d[1]))
        w.add(F.put(join([beam(d * (r0 - 0.15) + V(0, 0, z - 0.02), d * 5.1 + V(0, 0, z - 0.02), 0.16, 0.18, seed=i), beam(d * (r0 - 0.1) + V(0, 0, z - 1.35), d * 4.5 + V(0, 0, z - 0.1), 0.13, 0.15, seed=i + 30)]).on_vertices()))


# ── 村子、樹、河 ──
def village(w):
    for (x, y, yaw, seed, kw) in ((-12.5, 1.5, 1.35, 1, {}), (-3.5, 9.5, 0.2, 2, dict(L=5.2, D=4.2, roof='#5f7480', wall='#f3dcc0', shutter='#a4574b', doors=((0, 2),))),
                                  (4.6, 10.4, -0.1, 3, dict(L=3.8, D=3.4, upper=0, pitch=56, roof='#7c6a4e', shutter='#6d86a0', doors=((0, 0),))),
                                  (1.8, -5.5, -1.7, 4, dict(L=4.4, D=3.6, roof='#8f4f49', shutter='#c9a24e')),
                                  (-14.5, -9.5, 1.9, 5, dict(L=4.8, D=3.8, roof='#7a5a52', shutter='#6b8a80', wall='#f3dcc0')),
                                  (22.5, 6.5, -0.5, 6, dict(L=4.6, D=3.8, roof='#5f7480', shutter='#b0603f')),
                                  (-1.5, 24.0, 0.9, 7, dict(L=4.4, D=3.8, roof='#8d5a55', shutter='#7f9a92')),
                                  (-26.0, 27.5, 0.8, 8, dict(L=5.0, D=4.0, roof='#6f7f86', shutter='#a4574b'))):
        g, smoke = v.house(seed=seed, **kw)
        z = float(ground(x, y)) + 0.1
        z = w.place(g, x, y, yaw, z=z, pad=3.4)
        L, D = kw.get('L', 4.6) + 0.1, kw.get('D', 3.8) + 0.1
        w.body((x, y, z), yaw, L, D, 2.8 + kw.get('upper', 1.9), D * 0.64)
        if smoke is not None:
            c, s = np.cos(yaw), np.sin(yaw)
            w.marks.append(dict(kind='smoke', at=(x + smoke[0] * c - smoke[1] * s, y + smoke[0] * s + smoke[1] * c, z + smoke[2])))
    w.kinds = {f'pine{i}': v.pine(6, i * 3 + 1) for i in range(3)}
    # 離球道遠的用簡單的模型
    w.kinds |= {f'far{i}': v.pine(6, i * 5 + 40, 6, arms=(8, 4), under=False) for i in range(2)}


def forest(w, count=210):
    """樹、石頭、枯草和小樹：避開球道、房子、河、鏡頭常待的地方"""
    rng = np.random.default_rng(4)
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    base = [Point(x, y).buffer(r + 0.8) for x, y, r, _ in w.pads] + [s.buffer(0.6) for s, _ in w.paths] + [LineString([(-27, -20), (-27, -53)]).buffer(4.2)]
    no = shapely.unary_union([lanes.buffer(3.0), FLOW.buffer(6.6), *base])
    shapely.prepare(no), shapely.prepare(lanes)
    (x0, y0), (x1, y1) = w.size
    at = []
    for _ in range(9000):
        x, y = rng.uniform(x0 + 2, x1 - 2), rng.uniform(y0 + 2, y1 - 2)
        # 成群的：雜訊高的地方才長
        if kit.N0(V(x, y), 0.06, 2) < 0.02 + 0.10 * (np.hypot(x, y) < 22) or no.contains(Point(x, y)):
            continue
        s = rng.uniform(0.65, 1.4)
        if any((x - a) ** 2 + (y - b) ** 2 < (1.35 * (s + q)) ** 2 for a, b, q, _ in at):
            continue
        at.append((x, y, s, rng.uniform(0, 6.28)))
        if len(at) >= count:
            break
    w.trees = [[f'pine{i % 3}' if lanes.distance(Point(x, y)) < 13 else f'far{i % 2}', x, y, float(w.height(x, y)) - 0.12, yaw, s] for i, (x, y, s, yaw) in enumerate(at)]
    near = lanes.buffer(9)
    keep = shapely.unary_union([lanes.buffer(0.95), FLOW.buffer(5.0), w.open, w.race.buffer(0.4), *[Point(x, y).buffer(r - 0.4) for x, y, r, _ in w.pads], *[s.buffer(-0.5) for s, _ in w.paths], *[Point(t[1], t[2]).buffer(0.8) for t in w.trees]])
    banks = shapely.unary_union([p for p, _, _ in w.holes[4].outlines]).buffer(2.6) if len(w.holes) > 4 else None     # 半管兩邊的雪堤
    rig.scatter(w, [rock((0.8, 0.65, 0.55), i, 1, 9).on_vertices() for i in range(6)], 75, keep, 11, (0.35, 1.5), near, -0.1, 0.12, bare=banks)
    low = [v.straw(0.62, i) for i in range(4)] + [v.pine(0.95, 3, 3, wide=0.62, arms=(9, 6)), v.pine(1.0, 11, 3, wide=0.55, arms=(8, 5)), v.pine(1.7, 5, 5, wide=0.30, arms=(8, 5))]
    rig.scatter(w, low, 70, keep, 12, (0.7, 1.2), near, 0.0, 0.03, bare=banks)
    rig.scatter(w, [v.bare_tree(3.6, i) for i in range(2)], 9, no, 13, (0.8, 1.2), near, 0.0, 0.0)
    for i, line in enumerate((((-9.6, -17.0), (-10.2, -12.6), (-11.0, -8.4)), ((9.8, 6.4), (11.6, 2.8), (12.6, -1.6)), ((-9.0, 5.0), (-9.6, 10.0), (-8.6, 14.2)), ((19.5, -30.6), (18.2, -26.2), (19.0, -22.2)), ((34.0, -2.0), (37.6, -6.4), (38.0, -11.6)))):
        w.add(v.fence([(x, y, float(w.height(x, y))) for x, y in kit.resample(spline(np.array([(*q, 0) for q in line], float)), step=1.25)[:, :2]], i * 7))


HOLES = [h1, h2, h3, h4, h5, h6, h7, h8, h9]


def build(pick=None):
    w = World('frost', ground, ((-50, -72), (68, 68)))
    w.open = Polygon()
    w.race = Polygon()
    w.styles.update(flush=functools.partial(curbs.stone, high=-0.012, thick=0.30, snow=0, lo=0.5, hi=1.0), edge=functools.partial(curbs.trim, base='#cfe6ee'),
                    board=functools.partial(curbs.timber, high=0.42, thick=0.10, skirt=0.15, snow=0), rim=functools.partial(curbs.timber, high=0.05, thick=0.07, skirt=0.16, snow=0, solid=False),
                    stop=functools.partial(curbs.timber, high=0.55, thick=0.16))
    w.sun = dict(toward=(-0.62, -0.55, 0.50), power=4.6, color=(1.0, 0.86, 0.68), angle=1.4)
    w.sun_flat = unit(V(-0.62, -0.55, 0.50))[2]
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    village(w)
    for h in w.holes:
        h.finish(w.styles)
    w.paths += [(LineString([(-6, -24), (-6, -8), (-4, 0), (3, 4), (9, 4)]).buffer(2.4), 1.0), (LineString([(9, 4), (14, 8), (12, 16), (10, 20)]).buffer(1.8), 0.9), (LineString([(-6, 0), (-10, 7), (-14, 16), (-18, 24)]).buffer(1.7), 0.9)]
    w.solve()
    w.settle()
    ice = FLOW.buffer(6.2).difference(w.open).difference(w.race.buffer(0.1)).intersection(rect(-50.4, -72.4, 68.4, 68.4))
    # 球道壓得比冰面低的地方，冰面要讓開
    ice = ice.difference(shapely.unary_union([poly for h in w.holes for poly, pts, _ in h.outlines if pts[:, 2].min() < WATER + 0.35]))
    w.add(rig.frozen(ice, WATER, '#c9dbe0', ends=w.size))
    w.add(rig.mountains(w, 105, 440, 3, gaps=((0.42, 0.7, 0.25), (-2.55, 0.7, 0.25)), floor=WATER + 0.03))
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = pick[i] if pick else i + 1
        z = at[2] if getattr(h, 'sign_deck', False) else float(w.height(at[0], at[1])) + 0.05
        w.add(rig.tee_sign(n, h.name, h.par).put((at[0], at[1], z), h.yaw + yaw))
    for part, x, y, yaw in ((v.lamp(2.6, 1), -8.3, -7.5, 0.4), (v.barrel(1), -8.4, 2.0, 0), (v.barrel(2, 0.7, 0.27), -7.8, 2.6, 0), (v.crate(0.7, 3), -8.7, 3.0, 0.4), (v.snowman(1), -9.4, -9.6, 0.8),
                            (v.woodpile(4, seed=2), 6.8, 7.6, 1.6), (v.pine(1.0, 11, 3, wide=0.55, arms=(8, 5)), 7.4, -0.5, 0), (v.well(2), -0.5, -1.2, 0.5), (v.lamp(2.6, 5), 9.4, -8.6, 2.2), (v.lamp(2.6, 6), 3.2, 17.0, 0.0),
                            (v.lamp(2.6, 7), 21.0, -33.5, 0.6), (v.barrel(5), 32.5, -18.5, 0), (v.crate(0.8, 6), 33.3, -17.4, 0.7), (v.lamp(2.6, 8), 7.5, -48.8, 1.2)):
        w.add(part.put((x, y, float(w.height(x, y)) - 0.03), yaw))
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
