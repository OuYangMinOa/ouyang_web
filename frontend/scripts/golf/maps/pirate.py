"""海盜灣：大晴天的月牙形小島，中間是潟湖，南邊開口朝外海。

  北（+y）：叢林
    4 漩渦     6 骷髏洞      2 螃蟹沙灘
  5 沉船       7 章魚（潟湖中間）    1 碼頭
  3 大砲
      （砲靶的小島）   8 海盜船    9 鯨魚
  南：外海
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
import pirate_models as m
import rig
import town
from kit import V, beam, box, hexa, join, lathe, rock, smooth, spline, surface, tube, unit
from lane import Hole, gutter_section
from pirate_models import DRIFT, ROPE, painted
from rig import Frame, pad, turn_to
from world import World

TURF = '#b4db74'
Z = V(0, 0, 1)
BLEACH = painted('#d2b893')      # 曬白的木板
LOG = painted('#b7946c')         # 邊上的圓木
LAND = [(-44, -30, 11), (-47, -8, 13), (-40, 16, 15), (-22, 36, 17), (0, 42, 20), (24, 36, 16), (42, 16, 13), (48, -6, 13), (-15, 16, 7.5), (-15, -34, 8.5)]


def inland(x, y):
    """離岸邊多遠：陸地上是正的"""
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    e = np.stack([r - np.hypot(x - a, y - b) for a, b, r in LAND])
    top = e.max(0)
    d = top + np.log(np.exp(0.7 * (e - top)).sum(0)) / 0.7
    return d + 1.2 * kit.N0(np.stack([x, y], -1), 0.055, 3)


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    p = np.stack([x, y], -1)
    d = inland(x, y)
    z = np.interp(d, [-90, -30, -14, -6, -2, 0, 4, 10, 30], [-14, -8.5, -4.6, -2.3, -0.75, 0, 0.62, 2.1, 3.2])
    k = smooth(1.5, 11, d)
    z = z + k * (2.4 * np.exp(-((x - 2) ** 2 / 26**2 + (y - 57) ** 2 / 9**2)) + 0.5 * kit.N0(p, 0.07, 3))
    # 漩渦在台地上、大砲在碉堡裡
    top = (1 - smooth(9.5, 17, np.hypot(x + 27, y - 37))) * smooth(0, 5, d)
    z = z + (6.85 - z) * top
    fort = 1 - smooth(7.0, 10.5, np.hypot(x + 46, y + 24))
    return z + (4.5 - z) * fort


# ── 共用 ──
def wood_strip(h, pts, width, seed=0, left='log', right='log', base=BLEACH, **k):
    """鋪木板的長條"""
    s = h.strip(pts, width, 'wood', look='none', left=left, right=right, ground=k.pop('ground', False), **k)
    rig.planks(h, s, base, seed=seed)
    return s


def wood_pad(h, F, shape, z, gates, seed=0, along='u', edge='log', parts=None, base=BLEACH, **k):
    """鋪木板的平台。`parts`：[(形狀, 木板的方向)…]"""
    h.patch(F.shape(shape), F.o[2] + z, 'wood', gates=gates, edge=edge, fillet=0, ground=False, look='none', **k)
    for i, (s, way) in enumerate(parts or [(shape, along)]):
        rig.plank_floor(h, F, s, z, base, way, seed=seed * 7 + i)


def props(w, items):
    """(零件, x, y, yaw[, 大小])：站在地形上的東西"""
    def make():
        for part, x, y, yaw, *s in items:
            w.add(part.put((x, y, float(w.height(x, y)) - 0.03), yaw, *(s or [1.0])))
    w.later.append(make)


def on_deck(w, h, F, items):
    """放在平台上、球會撞到的東西：(零件, u, v, w, yaw, 半徑, 高)。沒有半徑的照零件的樣子包起來"""
    for part, u, v, z, yaw, r, high in items:
        w.add(F.put(part, u, v, z, yaw))
        if r:
            h.round_solid(F(u, v, z), r, high, 'rail', 14)
        else:
            rig.hull(h.solid, part, 'rail', 60)


# ── 1 碼頭 ──
def h1(w):
    """碼頭：一桿撞牆轉彎，衝上斜板跳過缺口"""
    h = Hole(w, '碼頭', 3, TURF)
    F = Frame(41, 2, 1.7, np.pi / 2)
    h.tee = F(0, 0)
    a = wood_strip(h, F.pts([(0, 1.1), (0, 9.0)]), 2.8, 1)
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='log', ground=False)
    kick = wood_strip(h, F.pts([(-7.6, 12.0, 0), (-8.2, 12.0, 0.05), (-9.1, 12.0, 0.31)]), 1.8, 2)
    gang = wood_strip(h, F.pts([(-7.6, 10.5, 0), (-10.4, 10.5, 0)]), 0.8, 3, left='trim', right='trim')
    deck = Polygon([(-1.4, 9), (1.4, 9), (1.4, 10.92), (-0.9, 12.9), (-7.6, 12.9), (-7.6, 10.1), (-1.4, 10.1)])
    wood_pad(h, F, deck, 0, [a.end, kick.start, gang.start], 4, parts=[(deck.intersection(rect(-1.4, 8, 3, 14)), 'u'), (deck.intersection(rect(-9, 8, -1.4, 14)), 'v')])
    green = Polygon([(-10.4, 8.9), (-10.4, 13.3), (-12.0, 15.2), (-16.4, 15.2), (-17.4, 14.2), (-17.4, 10.0), (-16.2, 8.7)])
    land = lambda x, y: 'flush' if F.back(x, y)[0] > -10.45 and F.back(x, y)[1] > 10.95 else 'log'
    h.patch(F.shape(green), F.height(lambda u, v: -0.10 * smooth(-12.0, -14.5, u)), gates=[gang.end], cup=tuple(F(-15.4, 13.4)[:2]), edge=land, fillet=0, grid=0.7, ground=False)
    w.add(F.put(box((-17.5, 8.6, -0.42), (-10.5, 15.3, -0.16), 'wood', LOG * 0.6, 0.02)).on_vertices())
    on_deck(w, h, F, [(m.cask(0.95, 1), -0.62, 6.6, 0, 0.3, 0.36, 0.95), (m.cask(0.95, 2), 1.02, 3.6, 0, 1.2, 0.36, 0.95), (m.cask(0.95, 3), -4.7, 10.62, 0, 0.0, 0.36, 0.95), (m.coil((0, 0, 0), 0.34, 4, 0.05), -13.1, 9.7, -0.05, 0, 0, 0)])
    h.guide = [h.tee, F(0.12, 5.0), F(0.2, 11.6), F(-3.0, 11.6), F(-7.4, 12.0), F(-9.1, 12.0, 0.3), F(-11.5, 12.2), h.cup]
    h.fly = [F(4.5, -4.5, 4.0), F(5.0, 7.0, 4.2), F(-1.0, 18.5, 4.2), F(-10.5, 19.5, 3.8), F(-17.5, 18.5, 3.0)]
    h.sign, h.sign_deck = (F(-2.38, 0.2, 0.0), 0.35), True
    # 木樁、繩子、吊桿
    side = [F(s * 1.62, v) for v in (-1.0, 2.0, 5.0, 8.4) for s in (-1, 1)] + [F(*q) for q in ((1.62, 11.2), (-1.0, 13.12), (-4.2, 13.12), (-7.4, 13.12), (-1.62, 9.88), (-4.6, 9.88), (-7.4, 9.88), (-10.9, 8.7), (-10.62, 14.08), (-13.6, 15.45), (-16.6, 15.45), (-17.6, 12.2), (-14.0, 8.5), (-17.0, 9.0))]
    tall = [1.45 if i in (1, 5, 9, 12, 15, 17, 19) else 0.42 for i in range(len(side))]
    rig.piles(w, side, [F.o[2] + t for t in tall], 0.14, rope=True)
    w.add(join([m.slack(side[i] + Z * 1.3, side[j] + Z * 1.3, 0.32, 0.035) for i, j in ((1, 5), (9, 12), (15, 17), (17, 19))]).on_vertices())
    rig.plank_floor(h, F, rect(1.7, 8.9, 4.6, 12.6), -0.02, BLEACH, 'v', seed=31)
    rig.piles(w, [F(4.5, 9.1), F(4.5, 12.4), F(1.9, 12.7)], F.o[2] + 0.35, 0.14)
    w.add(F.put(m.crate(1.0, 1, mark='蘭姆酒'), 3.7, 11.8, 0, 0.3), F.put(m.crate(0.8, 2), 3.6, 11.75, 1.0, 0.7), F.put(m.crate(0.9, 3), 2.7, 12.0, 0, -0.2), F.put(m.cask(1.0, 5), 4.0, 10.6, 0), F.put(m.cask(1.0, 6), 3.3, 10.2, 0), F.put(derrick(), 2.6, 9.6, 0, 2.6))
    # 漁夫的小屋
    H = F(-20.6, 12.2, 0)
    w.add(m.hut(4.4, 3.4, 2.3, F.o[2] + 0.05, 1, '#5f9c96', '漁夫酒館').put((H[0], H[1], 0), np.pi))
    return h


def derrick():
    """碼頭的吊桿：吊著一網貨"""
    g = [tube(np.array([(0, 0, 0), (0, 0, 3.4)]), 0.13, 10, 'bark', hexa(DRIFT) * 3.0), tube(np.array([(0, 0, 0.7), (0, -2.0, 3.7)]), 0.085, 8, 'bark', hexa(DRIFT) * 2.6), m.slack((0, 0, 3.3), (0, -2.0, 3.7), 0.05, 0.025), tube(np.array([(0, -2.0, 3.65), (0, -2.0, 2.4)]), 0.022, 5, 'cloth', hexa(ROPE), caps=None)]
    p, f = kit.ico(2)
    sack = kit.mesh(p * [0.46, 0.46, 0.42], f, 'cloth', 180, hexa('#bfa070'))
    g.append(sack.move(0, -2.0, 1.95))
    a = np.linspace(0, 2 * np.pi, 17)
    for t in (-0.6, 0.0, 0.6):
        r = 0.475 * np.cos(t)
        g.append(tube(np.column_stack([np.cos(a) * r, np.sin(a) * r - 2.0, np.full(17, 1.95 + 0.43 * np.sin(t))]), 0.014, 4, 'cloth', hexa(ROPE), caps=None))
    for q in np.arange(6) * np.pi / 3:
        t = np.linspace(-1.5, 1.45, 9)
        g.append(tube(np.column_stack([np.cos(q) * np.cos(t) * 0.475, np.sin(q) * np.cos(t) * 0.475 - 2.0, 1.95 + 0.44 * np.sin(t)]), 0.014, 4, 'cloth', hexa(ROPE), caps=None))
    return join(g).on_vertices()


# ── 2 螃蟹沙灘 ──
def h2(w):
    """三隻大螃蟹橫著走，最後穿過沙堡的城門"""
    h = Hole(w, '螃蟹沙灘', 4, TURF)
    A, B = (38.0, 22.6), (17.5, 30.6)
    F = Frame(*A, 1.55, turn_to(A, B))
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 4.0), (0.5, 8.0, -0.02), (-0.3, 12.0, -0.05), (0, 16.2, -0.05)]), ((0, 2.8), (0.2, 4.2), (1, 4.3)), left='coral', right='coral')
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='coral')
    V0 = 19.0
    hill = lambda u, v: -0.05 + 0.32 * smooth(19.6, 21.6, v) - 0.30 * smooth(22.4, 24.8, v) + 0.012 * u * u * smooth(17, 20, v)
    h.patch(F.ring([(-2.15, 16.2), (2.15, 16.2), (3.9, 17.4), (4.3, 20.0), (4.0, 23.6), (2.6, 26.0), (-1.6, 26.2), (-3.8, 24.0), (-4.3, 20.0), (-3.9, 17.4)]), F.height(hill),
            gates=[a.end], cup=tuple(F(0.5, 24.6)[:2]), edge='coral', fillet=0.6, grid=0.5)
    w.add(F.put(m.sandcastle(0.66), 0, V0, -0.03))
    m.castle_solid(h, F, 0, V0, -0.03, 0.66)
    for i, (v, u0, T, ph, s, tint) in enumerate(((5.0, 0.08, 3.1, 0.0, 0.84, '#d2452a'), (9.1, 0.32, 2.9, 0.35, 0.72, '#d9762c'), (13.0, -0.22, 3.6, 0.6, 0.96, '#b8362f'))):
        o = F(u0, v, -0.03)
        reach = 1.84 - 0.955 * s          # 走到底的時候，靠邊的縫塞得下一顆球，走道中間也空出來
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': tuple(F.way(-reach, 0))}, to=tuple(F.way(reach, 0)), period=T, phase=ph, hold=0.07, solid=crab_at(o, F.yaw, s), show=[m.crab(s, tint, i, 1 if i % 2 else -1).put(o, F.yaw)], light=[o + Z * 0.6]))
    for u, v, k in ((-3.2, 18.6, 0), (3.3, 22.4, 1), (-3.0, 22.6, 2)):
        c = F(u, v, float(hill(u, v)))
        g = m.conch(0.34, step=0.15).put(c, 2.0) if k == 1 else rock((0.36, 0.30, 0.26), k + 40, 2, 9, 'clay', hexa('#e6d5b4'), 0).move(*c)
        w.add(g)
        rig.hull(h.solid, g, 'curb', 60)
    h.guide = [h.tee, F(0, 4.0), F(0.4, 8.0), F(-0.2, 12.0), F(0, 16.0), F(0, V0), F(0, 21.8, 0.2), h.cup]
    h.fly = [V(43.5, 21, 5.2), V(37, 19.6, 5), V(30, 20.6, 5.6), V(22, 23.5, 5.8), V(12.8, 27, 5)]
    h.sign = F(-2.3, 0.1), 0.35
    props(w, [(m.bucket(1.3), *F(4.9, 18.2)[:2], 0.4), (m.bucket(1.0, '#e0a02e'), *F(-5.0, 21.6)[:2], 1.4), (parasol('#d8452e'), *F(5.9, 9.5)[:2], 0.3), (parasol('#2f86b0'), *F(6.4, 13.4)[:2], 1.3), (m.rowboat(seed=3, tint='#c9503a')[1].turn(0.16, 0), *F(7.0, 3.0)[:2], F.yaw + 0.9)])
    return h


def crab_at(o, yaw, s):
    p, f, mat = m.crab_solid(np.zeros(3), s)
    return p @ kit.rot(yaw).T + o, f, mat


def parasol(tint, r=1.35, high=2.3):
    """海灘傘和躺椅"""
    n = 16
    a = np.linspace(0, 2 * np.pi, n + 1)
    t = np.linspace(0, 1, 5)
    g = []
    for i in range(n):
        q = np.linspace(a[i], a[i + 1], 3)
        rr = r * t[:, None] * (1 + 0.05 * np.cos((q - a[i]) / (a[1]) * 2 * np.pi))[None] * np.array([1, 1, 1, 1, 0.98])[:, None]
        z = high - 0.62 * t[:, None] ** 1.7 * np.ones(3) + 0.05 * np.sin(np.pi * np.linspace(0, 1, 3)) * t[:, None]
        s = m.up_side(surface(np.stack([rr * np.cos(q), rr * np.sin(q), z], -1), 'cloth', tint=hexa(tint) if i % 2 else hexa('#fbf3df')))
        g.append(m.both_sides(s, 0.6))
    top = [tube(np.array([(0, 0, -0.4), (0, 0, high + 0.10)]), 0.035, 8, 'wood', painted('#e4d2ae')), lathe([(0, 0), (0.05, 0.02), (0.03, 0.10), (0, 0.13)], 8, 'gloss', hexa(tint)).move(0, 0, high)]
    shade = join(g + top).turn(0.16, 0)
    seat = []
    for i in range(9):
        y = -0.8 + i * 0.16
        z = 0.30 + max(0, (y - 0.15)) * 0.75
        seat.append(box((-0.33, y - 0.065, z - 0.012), (0.33, y + 0.065, z + 0.012), 'wood', painted('#e8d6b0'), 0.006, seed=i).turn(0.62 if y > 0.15 else 0, 0, (0, y, z)))
    for x in (-0.30, 0.30):
        seat += [beam((x, -0.86, 0.27), (x, 0.60, 0.27), 0.05, 0.05, seed=4, base=LOG), beam((x, -0.8, 0), (x, -0.8, 0.27), 0.05, 0.05, seed=5, base=LOG), beam((x, 0.5, 0), (x, 0.5, 0.60), 0.05, 0.05, seed=6, base=LOG)]
    seat.append(box((-0.30, -0.82, 0.315), (0.30, 0.05, 0.335), 'cloth', hexa(tint) * 1.1, 0.008))
    return join([shade, *[s.move(0.75, -0.2, 0) for s in seat]]).on_vertices()


# ── 3 大砲 ──
def h3(w):
    """滾進裝填口，被掃來掃去的大砲射到對面小島的帆布靶上"""
    h = Hole(w, '大砲', 3, TURF)
    F = Frame(-47, -15.5, 4.6, np.pi)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.4)]), 2.8, left='fort', right='fort')
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='fort')
    # 漏斗形的裝填口
    P = (0.0, 7.6)
    bowl = lambda u, v: -0.55 * smooth(2.6, 0.45, np.hypot(u - P[0], v - P[1]))
    h.patch(F.ring([(-1.4, 3.4), (1.4, 3.4), (2.9, 5.2), (2.9, 9.0), (1.6, 10.4), (-1.6, 10.4), (-2.9, 9.0), (-2.9, 5.2)]), F.height(bowl), gates=[a.end], edge='fort', fillet=0.4, grid=0.35, holes=[F.disc(*P, 0.42)], hole_edge='rimiron')
    pit = F(*P, -0.55)
    # 砲台
    lift, amount, T, n = 0.62, np.radians(11.0), 9.0, 20
    target = V(-15.2, -33.2, 0)
    base = F(0, 14.2, -0.05)
    aim = turn_to(base, target)
    gun = Frame(base[0], base[1], base[2], aim)
    tip = m.muzzle(lift)
    wait, speed, back = 0.45, 9.0, [pit - Z * 0.2, pit - Z * 1.2, V(base[0], base[1], base[2] - 0.6), V(base[0], base[1], base[2] + 1.6)]
    v0 = 16.3
    for k in range(n):
        path = [*back]
        long = sum(np.linalg.norm(path[i + 1] - path[i]) for i in range(len(path) - 1)) + np.linalg.norm(tip - V(0, 0, 1.6))
        delay = wait + long / speed
        ang = amount * np.sin(2 * np.pi * ((k + 0.5) / n + delay / T))
        G = Frame(*base, aim + ang)
        d = G.way(0, np.cos(lift), np.sin(lift))
        path.append(G(*tip[:2], tip[2]))
        h.zones.append(dict(kind='carry', shape='cylinder', at=pit - Z * 0.25, half=(0.42, 0.42, 0.35), path=path, speed=speed, wait=wait, exit=tuple(d * v0), period=T, phase=-k / n % 1.0, duty=1 / n))
    s = lane.Solid()
    rig.cube(s, (-1.4, -2.0, 0), (1.4, 1.0, 1.4), 'rail', aim, base)
    h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=base, period=T, phase=0.0, amount=amount, solid=rig.pack(s), show=[join([m.cannon(lift).move(0, 0, 0.10), m.turntable()]).put(base, aim)], light=[base + Z * 1.6]))
    w.marks += [dict(kind='cannon', at=gun(*tip[:2], tip[2]))]
    # 對面的小島
    K = Frame(-20.6, -34.2, 1.25, turn_to(base, target))
    tilt = lambda u, v: 0.95 * smooth(1.6, 6.8, v) + 0.26 * np.exp(-((u - 0.5) ** 2 / 1.7 + (v + 0.1) ** 2 / 1.3)) + 0.10 * smooth(-1.6, -3.0, v)
    green = Polygon([(-2.8, -3.0), (2.8, -3.0), (4.6, -0.6), (5.0, 3.0), (5.0, 7.0), (-5.0, 7.0), (-5.0, 3.0), (-4.6, -0.6)])
    wall = lambda x, y: 'bare' if K.back(x, y)[1] > 6.95 else 'coral'
    h.patch(K.shape(green), K.height(tilt), cup=tuple(K(-2.5, -0.5)[:2]), edge=wall, fillet=0.5, grid=0.5)
    # 帆布靶：碰到就掉下來
    c = K(0, 7.05, 0)
    rig.cube(h.solid, (-5.2, 0, 0), (5.2, 0.5, 8.4), 'deep', K.yaw, c)
    w.add(K.put(target_sail(), 0, 7.0, 0.9))
    h.guide = [h.tee, F(0, 3.4), F(*P, -0.5), K(0, 6.0, 0.8), h.cup]
    h.fly = [F(5.5, -4.5, 4.2), F(8.0, 10.0, 7.4), V(-30.0, -24.0, 9.5), K(-6.5, -7.0, 4.2)]
    h.sign = F(-2.3, 0.1), 0.35
    fort(w, F)
    # 砲口到靶子中間不要有樹擋住
    w.clear.append(LineString([base[:2], K(0, 0)[:2]]).buffer(4.6))
    return h


def target_sail():
    """張在兩根桅杆中間的破帆，畫著紅白靶心"""
    W, H = 10.0, 6.4
    n, k = 21, 33
    v, u = np.linspace(0, 1, n), np.linspace(-1, 1, k)
    U, T = np.meshgrid(u, v)
    y = 0.55 * (1 - U**2) * np.sin(np.pi * np.clip(T * 0.92 + 0.04, 0, 1))
    p = np.stack([U * W / 2 * (1 - 0.03 * np.sin(np.pi * T)), y, H * T + 0.10 * U**2 * (T > 0.9)], -1)
    g = surface(p, 'cloth', np.stack([U * W / 2, H * T], -1).reshape(-1, 2) * 0.7, hexa('#fff3da'))
    if g.n[:, 1].mean() > 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.tint *= (0.88 + 0.12 * np.abs(np.sin(U.ravel() * np.pi * 4)) ** 0.3)[:, None]
    out = [m.both_sides(g, 0.8)]
    # 靶心：跟著帆的弧度
    a = np.linspace(0, 2 * np.pi, 49)
    bend = lambda x, z: 0.55 * (1 - (x / (W / 2)) ** 2) * np.sin(np.pi * np.clip(z / H * 0.92 + 0.04, 0, 1))
    for r0, r1, c in ((0.02, 0.62, '#c8322a'), (1.15, 1.70, '#c8322a'), (2.20, 2.72, '#c8322a')):
        r = np.linspace(r0, r1, 4)[:, None] * (1 + 0.012 * np.sin(a * 11 + r0 * 9))
        x, z = r * np.cos(a), H * 0.52 + r * np.sin(a)
        q = surface(np.stack([x, bend(x, z) - 0.02, z], -1), 'cloth', tint=hexa(c))
        if q.n[:, 1].mean() > 0:
            q.f, q.n = q.f[:, ::-1], -q.n
        out.append(q)
    for x in (-W / 2 - 0.25, W / 2 + 0.25):
        out += [tube(np.array([(x, 0.05, -2.2), (x, 0.05, H + 0.9)]), 0.20, 12, 'wood', LOG, caps='wood'), tube(np.array([(x, 0.05, H + 0.2), (x + np.sign(x) * 1.0, 2.6, -1.6)]), 0.03, 5, 'cloth', hexa(ROPE), caps=None)]
        for z in np.linspace(0.2, H, 6):
            out.append(tube(np.array([(x, 0.05, z), (np.sign(x) * W / 2, 0.02, z)]), 0.02, 5, 'cloth', hexa(ROPE), caps=None))
    out += [tube(np.array([(-W / 2 - 0.6, 0.05, H + 0.35), (W / 2 + 0.6, 0.05, H + 0.35)]), 0.15, 10, 'wood', LOG, caps='wood')]
    for x in np.linspace(-W / 2 + 0.3, W / 2 - 0.3, 9):
        out.append(tube(np.array([(x, 0.05, H + 0.35), (x, bend(x, H), H)]), 0.02, 5, 'cloth', hexa(ROPE), caps=None))
    return join(out).on_vertices()


def fort(w, F):
    """砲台四周的矮石牆，牆上有砲眼"""
    stone = V(1.9, 1.62, 1.22)

    def make():
        c = F(0, 9.4)
        rng = np.random.default_rng(5)
        for i in range(44):
            q = 2 * np.pi * i / 44
            r = 8.7
            x, y = c[0] + np.cos(q) * r, c[1] + np.sin(q) * r
            u, v = F.back(x, y)
            if (abs(u) < 2.4 and v < 4) or (-9.5 < u < -7.0 and 10.5 < v < 18.5):
                continue
            tall = 1.35 if i % 4 < 2 else 0.80
            z = float(w.height(x, y))
            g = [box((-0.64, -0.42, -0.9 + k * 0.45), (0.64 if k % 2 else 0.0, 0.42, -0.9 + (k + 1) * 0.45 - 0.01), 'stone', stone * rng.uniform(0.82, 1.12), 0.035, 0.02, i * 9 + k) for k in range(int((tall + 0.9) / 0.45))]
            g += [box((0.0, -0.42, -0.9 + k * 0.45), (0.64, 0.42, -0.9 + (k + 1) * 0.45 - 0.01), 'stone', stone * rng.uniform(0.82, 1.12), 0.035, 0.02, i * 9 + k + 50) for k in range(0, int((tall + 0.9) / 0.45), 2)]
            w.add(join(g).dust(0.5, 0.85, 1.2, i, 'grass').on_vertices().put((x, y, z), q + np.pi / 2))
    w.later.append(make)
    c = F(4.6, 14.6)
    props(w, [(m.shot_pile(0.24, 3), *F(3.9, 12.0)[:2], 0.3), (m.cask(1.0, 7), *F(5.2, 9.0)[:2], 0), (m.cask(1.0, 8), *F(5.7, 9.9)[:2], 0), (m.cask(1.0, 9, lie=True), *F(4.9, 10.4)[:2], 1.1), (m.crate(1.0, 5, mark='火藥'), *F(-5.0, 8.0)[:2], F.yaw + 0.4),
              (join([tube(np.array([(0, 0, -0.4), (0, 0, 6.4)]), np.array([0.13, 0.08]), 10, 'wood', LOG), m.flag(2.6, 1.7, 3).move(0, 0, 6.3)]).on_vertices(), *F(5.6, 14.4)[:2], -0.6)])


# ── 4 漩渦 ──
POOL_R, POOL_IN, POOL_LOW = 4.6, 0.62, 2.0


def _funnel(r):
    """漩渦的水面：越靠中間越陡"""
    r = np.maximum(np.asarray(r, float), POOL_IN)
    return -POOL_LOW * (1 / np.minimum(r, POOL_R) - 1 / POOL_R) / (1 / POOL_IN - 1 / POOL_R)


def whirl(seed=0):
    """漩渦的水面（會轉）：兩條螺旋的白沫往中間捲。中心在原點"""
    a = np.linspace(0, 2 * np.pi, 97)
    r = POOL_IN * 0.92 + (POOL_R + 0.10 - POOL_IN * 0.92) * np.linspace(0, 1, 30) ** 1.35
    R, A = np.meshgrid(r, a, indexing='ij')
    p = np.stack([R * np.cos(A), R * np.sin(A), _funnel(R) + 0.004], -1)
    g = m.up_side(surface(p, 'water', np.column_stack([(R * np.cos(A)).ravel(), (R * np.sin(A)).ravel()]) * 0.32))
    k = (np.log(np.maximum(R, 0.3) / POOL_R) * 3.4 + A)
    n = kit.N0(np.stack([R * np.cos(A), R * np.sin(A)], -1), 0.7, 3)
    arm = 0.5 + 0.5 * np.cos(k * 2 + 1.6 * n)
    fine = 0.5 + 0.5 * np.cos(k * 5 + 2.2 * n + 1.0)
    foam = 0.80 * smooth(0.62, 0.98, arm) + 0.34 * smooth(0.70, 1.0, fine) + 0.30 * smooth(1.5, 0.9, R) - 0.6 * smooth(0.95, 0.62, R)
    g.mix = np.clip(foam, 0, 1).ravel()
    deep = smooth(POOL_R, 1.0, R).ravel()
    g.tint = hexa('#49c3c6') * (1 - deep)[:, None] + hexa('#0a5a80') * deep[:, None]
    g.sway[:] = 0.9
    # 中間的洞：往下看是黑的
    hole = join([m.up_side(lathe([(0.0, -4.4), (POOL_IN * 0.94, -4.4)], 24, 'water', up=False)), m.both_sides(lathe([(POOL_IN * 0.94, z) for z in np.linspace(-4.4, -POOL_LOW + 0.02, 6)], 24, 'water'), 1.0)])
    hole.tint = hexa('#062b3d') * (0.25 + 0.75 * smooth(-4.2, -POOL_LOW, hole.p[:, 2]))[:, None]
    hole.mix[:] = 0
    return join([g, hole]).on_vertices()


def shallow(g, way, deep, cols=7):
    """水槽裡淺淺的一層水：水面是平的，兩邊露出槽壁。`g`：槽的剖面，`way`：流的方向"""
    rr, cc = g.shape[:2]
    mid = g[:, cc // 2]
    side = unit(g[:, -1] - g[:, 0])
    up = unit(np.cross(side, way))
    up *= np.sign(up[:, 2:])
    x = ((g - mid[:, None]) * side[:, None]).sum(-1)
    y = ((g - mid[:, None]) * up[:, None]).sum(-1)
    k = y.argmin(1)
    rows = []
    for i in range(rr):
        top = y[i, k[i]] + deep
        a = np.interp(top, y[i, k[i]::-1], x[i, k[i]::-1]) if k[i] else x[i, 0]
        b = np.interp(top, y[i, k[i]:], x[i, k[i]:]) if k[i] < cc - 1 else x[i, -1]
        rows.append(mid[i] + side[i] * np.linspace(a, b, cols)[:, None] + up[i] * top)
    q = m.up_side(surface(np.array(rows), 'water', tint=hexa('#4fc4cc')))
    q.uv = np.repeat(rig.stream(way), cols, 0)
    q.sway[:] = 0.8
    return q


def h4(w):
    """台地上的大漩渦：貼著邊轉半圈能從水道滑下去，慢了就被吸進中間、從海螺裡噴出來"""
    h = Hole(w, '漩渦', 3, TURF)
    F = Frame(-15.5, 38.0, 7.3, np.pi / 2)
    h.tee = F(0, 0)
    C = (-3.55, 14.0)
    a = h.strip(F.pts([(0, 1.1), (0, 5.0), (0.15, 9.6, -0.01)]), ((0, 2.8), (0.6, 2.6), (1, 1.9)), left='rocky', right='rocky')
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='rocky')
    c = F(*C)
    # 水道：從南邊的缺口（轉了半圈的地方）順著台地滑到海灘
    S = Frame(c[0], c[1], c[2], 0.0)
    K = Frame(-19.6, 21.0, 1.30, turn_to((-19.6, 21.0), (-13.4, 12.6)))
    out = [S(3.1, -4.55, -0.10), S(5.4, -4.95, -0.42), S(8.6, -5.6, -1.2), K(-4.9, -3.5, 2.95), K(-5.95, -0.6, 1.45), K(-6.2, 1.8, 0.52), K(-5.8, 3.5, 0.14), K(-4.6, 4.6, 0.02)]
    trough = lambda wide, t: gutter_section(wide, 0.05 + 0.40 * smooth(0.0, 0.10, t) - 0.38 * smooth(0.93, 1.0, t), 0.5)
    fl = h.strip(out, ((0, 1.55), (0.12, 1.25), (0.9, 1.25), (1, 1.5)), 'metal', section=trough, look='none', left='flume', right='flume', ground=False, bank=((0, 0), (0.3, 8), (0.5, 16), (0.8, 16), (1, 0)), square=True)
    g = fl.rings
    rr, cc = g.shape[:2]
    way = np.gradient(g.mean(1), axis=0)
    h.show.append(m.up_side(surface(g.copy(), 'wood', tint=LOG * 1.05)).on_vertices())
    h.show.append(surface(g[:, ::-1] - Z * 0.07, 'wood', tint=LOG * 0.8).on_vertices())
    rig.skin(h.solid, g[:, ::2] - Z * 0.07, 'rail', g.mean(1) + Z * 0.5)
    wet = shallow(g, way, 0.06)
    wet.mix = np.clip(0.55 * np.tile(np.abs(np.linspace(-1, 1, 7)) ** 3, rr) + 0.30 * np.repeat(smooth(0.72, 1.0, np.linspace(0, 1, rr)), 7), 0, 1)
    h.show.append(wet.on_vertices())
    rig.trestle(w, fl, 3.2, 0.16, '#c9ad86', 0.16, first=2.2)
    # 池子
    body = F.disc(*C, POOL_R, 24).union(F.ring([(-0.95, 9.0), (1.1, 9.0), (1.02, 14.0), (-1.2, 14.0)]))
    body = body.union(Polygon([tuple(S(*q)[:2]) for q in ((0.0, -3.55), (2.7, -3.70), (3.1, -3.78), (3.1, -5.32), (0.4, -4.95), (-1.6, -4.4))]))
    level = lambda x, y: c[2] + _funnel(np.hypot(x - c[0], y - c[1]))
    h.patch(body, level, 'metal', gates=[a.end, fl.start], edge='rocky', fillet=0.25, grid=0.42, holes=[Point(c[0], c[1]).buffer(POOL_IN * 0.94, quad_segs=8)], hole_edge='bare', look='none')
    lip = Polygon([tuple(S(*q)[:2]) for q in ((2.9, -3.86), (3.6, -3.98), (3.6, -5.34), (2.9, -5.24))])
    p, f, d = rig.sheet(body.union(lip).difference(Point(c[0], c[1]).buffer(POOL_R - 0.25, quad_segs=20)), 0.0, 0.5, (0.15,))
    mouth = body.union(Polygon([tuple(S(*q)[:2]) for q in ((2.6, -3.70), (6.0, -3.9), (6.0, -5.9), (2.6, -5.32))]))     # 出水口那一邊不算岸
    d = shapely.distance(shapely.points(p[:, 0], p[:, 1]), mouth.boundary)
    p[:, 2] = level(p[:, 0], p[:, 1]) + 0.002
    q = kit.Part(p, f, np.tile(Z, (len(p), 1)), rig.stream(np.column_stack([-(p[:, 1] - c[1]), p[:, 0] - c[0]])), 'water', hexa('#49c3c6'), mix=0.35 + 0.4 * (1 - smooth(0, 0.3, d)))
    q.sway[:] = 0.7
    h.show.append(q.on_vertices())
    far = lane.Solid()
    rig.cube(far, (-0.05, -0.05, -9.1), (0.05, 0.05, -9.0), 'metal', 0, c)
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=c, period=6.5, phase=0.0, solid=rig.pack(far), show=[whirl().move(*c)], light=c + Z * 0.4))
    # 跟著轉的木桶
    s, show = lane.Solid(), []
    for i, (q, r) in enumerate(((0.6, 2.75), (3.5, 3.0))):
        b = c + V(np.cos(q) * r, np.sin(q) * r, _funnel(r))
        show.append(m.cask(0.82, 20 + i).turn(0.30, 0).put(b - Z * 0.22, q + np.pi / 2))
        rig.hull(s, show[-1], 'rail', 60)
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=c, period=12.0, phase=0.1, solid=rig.pack(s), show=show, light=c + Z * 0.5))
    # 停在水面上的球慢慢被帶著轉
    for i in range(10):
        t = i / 10 * 2 * np.pi
        for r, half in ((3.75, (0.95, 1.25, 0.7)), (2.0, (0.85, 0.75, 0.9))):
            h.zones.append(dict(kind='push', shape='box', at=c + V(np.cos(t) * r, np.sin(t) * r, _funnel(r) + 0.3), half=half, yaw=t, push=(-np.sin(t) * 1.0, np.cos(t) * 1.0, 0.0), limit=0.95))
    # 海螺
    w.add(K.put(m.conch(1.45), 0, -0.30, -0.06, np.pi))
    ride = [c - Z * (POOL_LOW + 0.2), c - Z * 5.0, K(0, -3.2, 0.9), K(0, -1.2, 0.72), K(0, 0.25, 0.62)]
    h.zones.append(dict(kind='carry', shape='cylinder', at=c - Z * (POOL_LOW + 0.25), half=(POOL_IN + 0.25, POOL_IN + 0.25, 0.42), path=ride, speed=13.0, wait=0.1, exit=tuple(K.way(0, 3.3, 0.6))))
    w.marks += [dict(kind='spout', at=K(0, 0.3, 0.7), size=1.2)]
    # 海灘上的果嶺
    dish = lambda u, v: 0.30 * smooth(3.6, 0.0, v) + 0.16 * smooth(8.5, 11.0, v)
    shape = Polygon([(-1.5, 0.0), (1.5, 0.0), (3.2, 2.2), (3.9, 5.6), (3.4, 9.2), (1.2, 11.0), (-2.0, 10.8), (-3.8, 9.0), (-4.7, 6.9), (-5.1, 5.15), (-4.1, 4.05), (-3.2, 2.4)])
    h.patch(K.shape(shape), K.height(dish), gates=[fl.end], cup=tuple(K(0.4, 8.3)[:2]), edge='coral', fillet=0.4, grid=0.5)
    rig.cube(h.solid, (-1.5, -0.4, -0.1), (1.5, -0.06, 0.75), 'curb', K.yaw, K(0, 0, 0))
    h.guide = [h.tee, F(0, 6.0), F(0.3, 12.0), S(-4.0, 0.6), S(-2.6, -3.0), S(1.5, -4.2), *fl.rings[4::9].mean(1), fl.end.mean(0), h.cup]
    h.fly = [F(5.5, -4.5, 4.0), F(6.0, 8.0, 5.0), S(-2.0, -9.5, 6.0), S(10.0, -16.0, 1.5), K(6.5, 12.0, 3.2)]
    h.sign = F(-2.3, 0.1), 0.35
    return h


# ── 5 沉船 ──
def hull_side(hole, path, out, up, ring):
    """船艙的地板邊：低低一條壓條；船殼擋球"""
    curbs.timber(hole, path, out, up, ring, 0.16, 0.12, 0.10, 0, painted('#7c6552'), solid=False)
    hole.curb_solid(path, out, up, ring, 2.3, 0.35, 0.1, 'rail')


def h5(w):
    """鑽進斷成兩半的沉船：艙壁上的門一左一右，中間的裂縫要衝過去；外面的桅杆是捷徑"""
    h = Hole(w, '沉船', 4, TURF)
    F = Frame(-42.5, 13.5, 1.75, np.pi)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 2.2), (0, 3.6, 0.10)]), ((0, 2.8), (0.5, 2.6), (1, 2.3)), left='log', right='log')
    spar = F(1.95, 1.35)
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='log')
    base = -0.40
    hull = m.WRECK
    z1 = base + m.WRECK_FLOOR + 0.02

    def wide(v, v0):
        t = np.clip((v - v0) / (hull.long / 2), -1, 0.96)
        y = hull.at(t, hull.s_of(t, m.WRECK_FLOOR), 1)[..., 1]
        return 2 * np.minimum(y - 0.36, 2.05)
    # 船尾那一半：木地板
    v0 = 14.4
    row = np.linspace(3.6, 13.9, 12)
    st = h.strip(F.pts([(0, v, z1 if i else 0.10) for i, v in enumerate(row)]), tuple(((v - row[0]) / (row[-1] - row[0]), max(float(wide(v, v0)), 2.2) if i else 2.3) for i, v in enumerate(row)), 'wood', start=a.end[[0, 1, 2, 3, 4, 5, 6]], look='none', left='hull', right='hull', ground=0.35)
    rig.planks(h, st, painted('#a98d6c'), seed=5, wide=0.34, over=0.02)
    w.add(F.put(m.wreck(-0.985, 0.02, 4, (0.03, 0.16), ((-0.45, 0.62, -1, 0.10, 0.17), (-0.16, 0.80, 1, 0.09, 0.14), (-0.62, 0.86, 1, 0.07, 0.10)), (-0.86, -0.70, -0.54, -0.38, -0.22, -0.08)), 0, v0, base, np.pi / 2))
    for v, door in ((7.6, -0.72), (11.8, 0.72)):
        bulkhead(w, h, F, v, z1, float(wide(v, v0)) / 2 + 0.05, door, 0.66)
    # 船頭那一半：歪了一點、低了一點
    B = Frame(F(0.40, v0 + 0.55)[0], F(0.40, v0 + 0.55)[1], F.o[2] + base - 0.34, F.yaw - 0.13)
    z2 = m.WRECK_FLOOR + 0.02
    front = [0.10, 0.8, 2.0, 3.4, 4.8, 6.0, 7.2, 8.1]
    half = [float(hull.at(np.array(v / 10.5), hull.s_of(np.array(v / 10.5), np.array(m.WRECK_FLOOR)), 1)[1]) - 0.40 for v in front]
    half = [min(q, 2.15) for q in half]
    shape = Polygon([(-q, v) for q, v in zip(half, front)] + [(q, v) for q, v in list(zip(half, front))[::-1]])
    lip = lambda x, y: 'trim' if B.back(x, y)[1] < 0.14 else 'hull'
    # 桅杆：從發球台右邊爬上去，沿著船外面，從破洞鑽進船頭
    mast = [spar, F(2.7, 2.7, 0.06), F(3.8, 4.6, 0.45), F(4.75, 7.2, 1.10), F(5.0, 10.2, 1.62), F(4.95, 13.0, 1.80), B(3.9, 1.2, 1.95), B(2.75, 2.55, 1.45), B(1.75, 3.45, 0.98)]
    half_pipe = lambda wide_, t: gutter_section(wide_, 0.05 + 0.17 * smooth(0.0, 0.12, t), 0.42)
    pole = h.strip(mast, ((0, 1.0), (0.12, 0.92), (1, 0.92)), 'wood', section=half_pipe, look='none', left='rimwood', right='rimwood', ground=0.5)
    bark_trough(h, pole)
    h.patch(B.shape(shape), B.height(lambda u, v: z2 + 0.02 * smooth(3, 8, v)), gates=[], cup=tuple(B(-0.55, 5.5)[:2]), edge=lip, fillet=0, grid=0.6, ground=0.35)
    w.add(B.put(m.wreck(0.02, 0.97, 9, (0.14, 0.0), ((0.27, 0.60, -1, 0.115, 0.26), (0.55, 0.84, 1, 0.08, 0.12)), (0.10, 0.26, 0.44, 0.60, 0.74)), 0, 0, 0, np.pi / 2))
    # 裂縫上的一塊跳板
    gap = h.strip([F(-1.25, 13.9, z1), (F(-1.25, 13.9, z1) + B(-1.55, 0.10, z2)) / 2 - Z * 0.03, B(-1.55, 0.10, z2)], 0.62, 'wood', look='none', left='trim', right='trim', ground=0.5)
    rig.planks(h, gap, painted('#c3a37a'), seed=8, wide=0.31, over=0.0)
    h.guide = [h.tee, F(0, 3.6), F(-0.72, 7.6, z1), F(0.66, 11.8, z1), F(0.35, 13.9, z1), B(0, 0.6, z2), B(-0.4, 3.0, z2), h.cup]
    h.fly = [F(5.5, -4.5, 3.8), F(8.5, 6.0, 6.0), F(8.0, 17.0, 6.4), F(-1.5, 28.5, 5.2)]
    h.sign = F(-2.3, 0.1), 0.35
    props(w, [(m.cask(1.0, 31, lie=True), *F(-4.6, 2.6)[:2], 0.8), (m.cask(0.95, 32), *F(-5.1, 4.0)[:2], 0), (m.crate(0.9, 33), *F(6.6, 3.4)[:2], 0.5), (m.anchor(1.5).turn(1.25, 0), *F(-6.3, 9.0)[:2], 0.7), (m.driftlog(2.6, 0.18, 4), *F(7.4, 15.5)[:2], 1.0),
              (join([m.chest(0.9, 1.7, 2)]), *F(-5.8, 17.5)[:2], F.yaw - 1.2)])
    w.clear.append(F.ring([(-4.5, 2.5), (6.5, 2.5), (6.5, 24.5), (-4.5, 24.5)]))
    return h


def bulkhead(w, h, F, v, z, half, door, room):
    """船艙的隔板：一片一片直的木板，留一個門"""
    rng = np.random.default_rng(int(v * 10))
    out = []
    n = int(round(2 * half / 0.27))
    for i in range(n):
        u0, u1 = -half + 2 * half * i / n, -half + 2 * half * (i + 1) / n
        if u1 > door - room + 0.02 and u0 < door + room - 0.02:
            u0, u1 = (u0, door - room) if u0 < door - room else (door + room, u1) if u1 > door + room else (0, 0)
            if u1 - u0 < 0.05:
                continue
        top = z + rng.uniform(1.45, 2.2)
        out.append(box((u0 + 0.006, -0.05, z - 0.04), (u1 - 0.006, 0.05, top), 'wood', painted('#9c8468') * rng.uniform(0.75, 1.15), 0.01, seed=i))
    for zz in (0.35, 1.15):
        for u0, u1 in ((-half, door - room), (door + room, half)):
            if u1 - u0 > 0.2:
                out.append(box((u0, -0.12, z + zz), (u1, -0.05, z + zz + 0.16), 'wood', painted('#7d654f'), 0.01, seed=3))
    for u in (door - room - 0.07, door + room + 0.07):
        out.append(box((u - 0.075, -0.11, z - 0.04), (u + 0.075, 0.11, z + 1.75), 'wood', painted('#6f5844'), 0.015, seed=5))
    out.append(box((door - room - 0.25, -0.12, z + 1.72), (door + room + 0.25, 0.12, z + 1.90), 'wood', painted('#6f5844'), 0.015, seed=6))
    w.add(F.put(join(out).on_vertices(), 0, v))
    for u0, u1 in ((-half, door - room - 0.14 + 0.14), (door + room, half)):
        if u1 - u0 > 0.05:
            rig.cube(h.solid, (u0 - 0.2 * (u0 < door - room), -0.10, -0.2), (u1 + 0.2 * (u1 > door + room + 0.01), 0.10, 1.7), 'rail', F.yaw, F(0, v, z))


def bark_trough(h, st, layer='wood', tint=None):
    """剖成兩半、挖空的大圓木：裡面是木頭、外面是樹皮"""
    g = st.rings
    r, c = g.shape[:2]
    top = m.up_side(surface(g.copy(), layer, tint=painted('#c09a6c') if tint is None else tint))
    long = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g.mean(1), axis=0), axis=1))]
    wide = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g[r // 2], axis=0), axis=1))]
    top.uv = np.stack(np.broadcast_arrays(long[:, None], wide[None]), -1).reshape(-1, 2) / kit.REPEAT['wood']
    mid, side = g.mean(1), unit((g[:, -1] - g[:, 0]))
    half = np.linalg.norm(g[:, -1] - g[:, 0], axis=1) / 2
    t = np.linspace(0, np.pi, 9)
    edge = (g[:, 0] + g[:, -1]) / 2
    # 彎道會斜一邊：樹皮要跟著斜，不然會從裡面穿出來
    lift = unit(np.cross(side, np.gradient(mid, axis=0)))
    lift *= np.sign(lift[:, 2:])
    deep = np.maximum(half * 0.95, ((edge[:, None] - g) * lift[:, None]).sum(-1).max(1) + 0.09)
    p = edge[:, None] + side[:, None] * (np.cos(t)[None, :, None] * (half + 0.05)[:, None, None]) - lift[:, None] * (np.sin(t)[None, :, None] ** 0.72 * deep[:, None, None])
    skin = surface(p, 'bark', tint=hexa('#a88c6c') * 3.2)
    if ((skin.p - np.repeat(edge, 9, 0)) * skin.n).sum() < 0:
        skin.f, skin.n = skin.f[:, ::-1], -skin.n
    rig.skin(h.solid, p[:, ::2], 'rail', edge)
    ends = []
    for k, d in ((0, -1), (-1, 1)):
        way = unit(mid[1] - mid[0] if k == 0 else mid[-1] - mid[-2]) * d
        ring = np.vstack([g[k], p[k][1:-1]]) if np.linalg.norm(g[k][-1] - p[k][0]) < np.linalg.norm(g[k][-1] - p[k][-1]) else np.vstack([g[k], p[k][::-1][1:-1]])
        cc = ring.mean(0)
        pts = np.vstack([ring, cc[None]])
        n = len(ring)
        f = np.array([[i, (i + 1) % n, n] for i in range(n)])
        e = kit.Part(pts, f, np.tile(way, (n + 1, 1)), pts[:, :2], 'rings', 1.2)
        ends.append(kit.fix(e))
    h.show += [top.on_vertices(), join([skin, *ends]).on_vertices()]


# ── 6 骷髏洞 ──
def h6(w):
    """骷髏岩：從斜板跳進眼睛，或老實走嘴巴；裡面是藏寶的山洞"""
    h = Hole(w, '骷髏洞', 4, TURF)
    E = Frame(0, 44, 2.4, 0.0)
    ex = m.EYE[0]
    h.tee = E(-ex, -14.5, -0.45)
    a = h.strip(E.pts([(-ex, -13.4, -0.45), (-ex, -11.6, -0.42), (-ex, -10.2, -0.38)]), 2.8, left='coral', right='coral')
    pad(h, E, -ex, -14.5, 2.8, 2.2, [a.start], z=h.tee[2], edge='coral')
    mouth = h.strip(E.pts([(0, -1.0, 0.0), (0, 1.5, 0.03), (0, 4.0, 0.02), (0, 6.2, 0.0)]), ((0, 2.2), (0.3, 2.5), (1, 2.4)), left='gum', right='gum', tint='#c4525a', ground=0.10)
    yard = Polygon([(-ex - 1.4, -10.2), (-ex + 1.4, -10.2), (2.4, -9.2), (4.0, -7.0), (4.4, -2.6), (4.4, 0.9), (1.34, 0.9), (1.34, -1.0), (-1.34, -1.0), (-1.34, 0.9), (-4.4, 0.9), (-4.4, -2.6), (-4.0, -8.6)])
    front = lambda x, y: 'bare' if E.back(x, y)[1] > -1.2 and abs(E.back(x, y)[0]) < 3.9 else 'coral'
    h.patch(E.shape(yard), E.height(lambda u, v: -0.38 * smooth(-4.0, -10.2, v) + 0.12 * smooth(-1.5, 0.6, v) * smooth(1.2, 1.6, np.abs(u))), gates=[a.end, mouth.start], edge=front, fillet=0, grid=0.7, clear=0.31)
    # 兩塊跳板
    for sg in (-1, 1):
        r = h.strip(E.pts([(sg * ex, -6.6, -0.17), (sg * ex, -5.8, 0.02), (sg * ex, -4.6, 0.62), (sg * ex, -3.6, 1.34)]), ((0, 1.75), (0.4, 1.5), (1, 1.42)), 'wood', look='none', left='lowlog', right='lowlog', ground=False)
        rig.planks(h, r, painted('#c9a877'), seed=11 + sg, wide=0.28, over=0.03)
        for s in (-1, 1):
            w.add(E.put(join([beam((sg * ex + s * 0.60, -3.72, -0.15), (sg * ex + s * 0.60, -3.72, 1.22), 0.13, 0.13, seed=4, base=LOG), beam((sg * ex + s * 0.60, -3.75, 0.05), (sg * ex + s * 0.60, -5.0, 0.38), 0.10, 0.10, seed=5, base=LOG)]).on_vertices()))
        rig.boxed(h.solid, r, 0.12, E.o[2] - 0.5)
    # 眼睛裡的滑道
    slide = lambda wide_, t: gutter_section(wide_, 0.12 + 0.34 * smooth(0.0, 0.12, t) - 0.44 * smooth(0.86, 1.0, t), 0.45)
    left = h.strip(E.pts([(-ex, 0.10, 2.16), (-ex, 1.6, 2.08), (-1.95, 4.4, 1.30), (-1.75, 6.9, 0.52), (-1.5, 8.6, 0.12), (-1.35, 9.7, -0.05)]), ((0, 1.95), (0.3, 1.5), (1, 1.5)), 'stone', section=slide, look='none', left='rimbone', right='rimbone', ground=False)
    right = h.strip(E.pts([(ex, 0.10, 2.16), (ex, 1.6, 2.08), (2.3, 4.4, 1.45), (3.3, 7.0, 0.72), (3.75, 9.0, 0.16), (3.7, 10.2, -0.05)]), ((0, 1.95), (0.3, 1.5), (1, 1.5)), 'stone', section=slide, look='none', left='rimbone', right='rimbone', ground=False)
    for s in (left, right):
        gr = s.rings
        t = m.up_side(surface(gr.copy(), 'clay', tint=hexa('#e6d3a8') * 0.95))
        u = surface(gr[:, ::-1] - Z * 0.09, 'clay', tint=hexa('#8f7a58') * 0.8)
        h.show += [t.on_vertices(), u.on_vertices()]
        buttress(h, E, gr)
    # 山洞裡的果嶺
    ell = Polygon([(np.cos(q) * 5.5, 11.0 + np.sin(q) * 5.1) for q in np.linspace(0, 2 * np.pi, 41)[:-1]])
    cave = ell.union(rect(-1.2, 6.2, 1.2, 8.0))
    cup = (-1.15, 12.7)
    h.patch(E.shape(cave), E.height(lambda u, v: 0 * u - 0.02), gates=[mouth.end], cup=tuple(E(*cup)[:2]), edge='cavern', fillet=0.3, grid=0.8, ground=0.16)
    w.add(E.put(m.skull(0.32)), E.put(m.skull_teeth()))
    p, f = m.skull_solid()
    h.solid.add(p + E.o, f, 'curb')
    # 金幣堆、寶箱、石筍
    w.add(E.put(m.chest(1.15, 1.9, 1), -2.55, 14.6, -0.03, 0.5))
    for r, high, sd, n, gems, u, v in ((1.5, 0.95, 3, 120, 9, 0.2, 15.1), (0.8, 0.40, 6, 50, 4, 2.6, 14.2)):
        g = m.hoard(r, high, sd, n, gems)
        pile = g.p[(np.hypot(g.p[:, 0], g.p[:, 1]) < r * 0.99) & (g.p[:, 2] > 0.05)]                # 散在外圍的金幣不算
        rim = np.linspace(0, 2 * np.pi, 25)
        pile = np.vstack([pile, np.column_stack([np.cos(rim) * r, np.sin(rim) * r, 0 * rim - 0.3])])
        w.add(E.put(g, u, v, -0.05))
        rig.hull(h.solid, pile + E(u, v, -0.05), 'deep', 160)
    rig.hull(h.solid, E.put(m.chest(1.15, 1.9, 1), -2.55, 14.6, -0.03, 0.5), 'rail', 40)
    for u, v, r, high, sd in ((0.75, 9.0, 0.42, 1.5, 1), (-3.9, 9.4, 0.5, 2.0, 2), (1.15, 11.9, 0.30, 0.9, 3), (4.1, 12.6, 0.5, 1.7, 4)):
        g = E.put(stalagmite(r, high, sd), u, v, -0.05)
        w.add(g)
        rig.hull(h.solid, g, 'curb', 60)
    for u, v in ((-3.9, 7.7), (4.3, 9.0)):
        w.add(E.put(m.torch(1.7, int(v * 3)), u, v, -0.1))
        h.round_solid(E(u, v), 0.10, 1.6, 'rail', 8)
        w.lamps.append((E(u, v, 1.95), (1.0, 0.55, 0.22), 60, 0.12))
    w.lamps.append((E(0.4, 13.2, 1.6), (1.0, 0.75, 0.35), 42, 0.5))
    # 嘴裡兩邊的蠟燭：不然從外面的大太陽進來，舌頭是全黑的
    for i, (u, v, z) in enumerate(((-1.62, 1.7, 0.51), (1.62, 1.6, 0.53), (-1.60, 3.6, 0.50), (1.60, 3.4, 0.52))):
        w.add(E.put(m.candles(3 + i % 2, 11 + i), u, v, z))
        w.lamps.append((E(u * 0.98, v, z + 0.48), (1.0, 0.60, 0.26), 36, 0.04))
    # 路線走嘴巴：眼睛那兩條是滑下來的，球不會停在上面
    h.guide = [h.tee, E(-ex, -9.6, -0.3), E(0, -7.0, -0.2), E(0, -1.0, 0.1), E(0, 4.0, 0.12), E(-0.5, 8.4, 0.1), h.cup]
    h.fly = [E(-6.5, -18.5, 3.2), E(-3.0, -12.0, 3.4), E(-0.5, -8.0, 2.6), E(0, -3.5, 1.05), E(0, 1.5, 0.75), E(0.2, 5.6, 1.1)]
    h.sign = E(-ex - 2.3, -14.4), 0.35
    for x, y, r in ((0, 55, 6.5), (0, 49, 4.0), (-3, 47, 3.0), (3, 47, 3.0)):
        w.pad(x, y, r, E.o[2] - 0.35)
    w.clear.append(Point(0, 55).buffer(12.5))
    w.clear.append(E.shape(rect(-6.5, -11, 6.5, 8)))
    props(w, [(m.torch(2.2, 3), *E(-5.0, -3.2)[:2], 0), (m.torch(2.2, 5), *E(5.0, -3.2)[:2], 0), (m.torch(2.0, 6), *E(1.6, -10.8)[:2], 0)])
    return h


def buttress(h, E, rings):
    """滑道底下的岩脊：從滑道兩邊往下長到地上，球不會鑽到滑道底下"""
    a, b = rings[:, 0], rings[:, -1]
    for e, o in ((a, b), (b, a)):
        d = unit((e - o) * [1, 1, 0])
        u, v = E.back(e[:, 0], e[:, 1])
        tall = np.maximum(e[:, 2] - E.o[2] + 0.02, 0.0)
        on = (v > 3.6) & (tall > 0.015)
        i0, i1 = np.flatnonzero(on)[[0, -1]]
        i1 = min(i1 + 1, len(e) - 1)
        # 每一圈再切四份：從滑道底下轉出來的那一段夠細，才會跟著滑道的凹面走
        at = np.linspace(i0, i1, (i1 - i0) * 4 + 1)
        lo = np.minimum(at.astype(int), i1 - 1)
        fine = lambda x: x[lo] + (x[lo + 1] - x[lo]) * (at - lo).reshape(-1, *[1] * (x.ndim - 1))
        over = fine(rings if e is a else rings[:, ::-1])
        e, d, tall = fine(e), unit(fine(d)), fine(tall)
        q = np.linspace(0, 1, max(3, int(tall.max() / 0.16) + 2))
        far = 0.085 + 0.10 * smooth(0, 0.25, q) + 0.26 * q**2.2
        g = e[:, None] + d[:, None] * (0.03 + (far[None] - 0.03) * np.clip(tall[:, None] / 0.5, 0.10, 1))[..., None] - Z * (q[None] * (tall[:, None] + 0.10) + 0.035)[..., None]
        g += d[:, None] * (0.055 * kit.N0(g * [1, 1, 0.6], 2.3, 3) * smooth(0.0, 0.35, q)[None] * np.clip(tall[:, None] / 0.4, 0, 1))[..., None]
        # 靠嘴巴的那一段不能伸進紅地毯：往裡縮到滑道底下
        gu, gv = E.back(g[..., 0], g[..., 1])
        near = 1.50 * (1 - smooth(6.2, 6.9, gv))
        gu = np.where(np.abs(gu) < near, np.sign(gu) * near, gu)
        g = np.stack([E.o[0] + gu * E.m[0, 0] + gv * E.m[0, 1], E.o[1] + gu * E.m[1, 0] + gv * E.m[1, 1], g[..., 2]], -1)
        # 縮進去的地方滑道比邊緣低：頂端要壓在滑道裡面，不然會從滑道中間穿出來，把滑下來的球夾住
        for i in range(len(e)):
            wide = ((e[i] - over[i]) * d[i])[:, :2].sum(-1)
            inn = ((e[i] - g[i]) * d[i])[:, :2].sum(-1)
            g[i, :, 2] = np.minimum(g[i, :, 2], np.where(inn > 0, np.interp(inn, wide, over[i, :, 2]) - 0.07, 99.0))
        part = surface(g, 'cliff', tint=V(1.35, 1.18, 0.96))
        if (part.n * np.repeat(d, len(q), 0)).sum(-1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        h.show.append(part.on_vertices())
        rig.skin(h.solid, g, 'curb', fine(a + b) / 2)


def stalagmite(r, high, seed=0):
    rng = np.random.default_rng(seed)
    z = np.linspace(0, 1, 8)
    g = lathe([(r * (1 - q) ** 0.75 * (1 + 0.12 * np.sin(q * 17 + seed)) + 0.02, q * high) for q in z], 11, 'cliff', V(1.35, 1.18, 0.96), 40)
    g.p += g.n * 0.05 * kit.N0(g.p + seed * 3, 2.2, 2)[:, None]
    return kit.fix(g).turn(rng.uniform(0, 6)).on_vertices()


def gum(hole, path, out, up, ring):
    """嘴巴兩側的一排下排牙齒"""
    from shapely.geometry import Polygon as P
    hole.curb_solid(path - unit(out) * 0.02, out, up, ring, 0.40, 0.32, 0.3, 'curb')
    s, at = curbs._walk(path)
    n = max(2, int(round(s[-1] / 0.50)))
    q = np.linspace(0, s[-1], n + 1)
    rng = np.random.default_rng(5)
    for a, b in zip(q[:-1], q[1:]):
        mid, o = at(np.array([(a + b) / 2]), path)[0], unit(at(np.array([(a + b) / 2]), out)[0])
        w, h = (b - a) / 2 - 0.025, rng.uniform(0.36, 0.43)
        k = kit.plate(P([(-w, -0.2), (w, -0.2), (w, h * 0.55), (w * 0.6, h), (-w * 0.6, h), (-w, h * 0.55)]), -0.02, 0.28, 'clay', hexa('#fbf0d6') * rng.uniform(0.86, 1.0), 50)
        k.dark(-0.2, 0.12, 0.35)
        hole.show.append(k.turn(float(np.arctan2(-o[0], o[1]))).move(*mid).on_vertices())
    # 牙齦：從牙齒後面一直長到岩壁，球不會掉進兩者中間的縫
    q = np.linspace(0, s[-1], int(s[-1] / 0.25) + 1)
    p, o = at(q, path), unit(at(q, out) * [1, 1, 0])
    v = p[:, 1] - 44.0
    tall = smooth(0.45, 1.15, v) * (1 - smooth(5.4, 6.2, v))
    x, z = np.array([0.18, 0.27, 0.42, 0.65, 0.95, 1.30, 1.75]), np.array([0.26, 0.47, 0.58, 0.67, 0.78, 0.92, 1.12])
    g = p[:, None] + o[:, None] * x[None, :, None] + Z * (tall[:, None] * (z[None] + 0.16) - 0.16)[..., None]
    g += Z * (0.05 * kit.N0(g, 1.7, 2) * tall[:, None])[..., None]
    k = m.up_side(surface(g, 'clay', tint=hexa('#c4525a') * 0.85))
    hole.show.append(k.on_vertices())
    hole.solid.add(k.p, k.f, 'curb')


# ── 7 章魚 ──
def slam(h, C, ang, r0, high, long, T, phase, seed=0):
    """一條往球道上拍的觸手：軸是水平的，根部在內側"""
    d, t = V(np.cos(ang), np.sin(ang), 0), V(-np.sin(ang), np.cos(ang), 0)
    o = C + d * r0 + Z * high
    lift, amount = 0.42, 0.44
    s = np.linspace(0, 1, 15)
    # 放平的時候：貼著球道，尖端往上翹一個勾
    x = s * long
    z = 0.10 * np.sin(s * np.pi) + 0.62 * smooth(0.80, 1.0, s) ** 1.3
    r = 0.36 + (0.10 - 0.36) * s**0.85
    low = -high + 0.012 + r
    path = o + d * (x - 0.75 * smooth(0.86, 1.0, s) * 0.5)[:, None] + Z * (np.where(s < 0.80, low, low[11]) + z * (s > 0.80))[:, None]
    path[0] = o + V(0, 0, -high * 0.35)
    root = np.vstack([o - d * 1.5 - Z * (high + 1.1), o - d * 0.75 - Z * (high * 0.55)])
    whole = np.vstack([root, path])
    whole = spline(whole, 26)
    g = m.tentacle(whole, 0.44, 0.07, (0, 0, -1), 12, seed, 0.42)
    k = lane.Solid()
    for a, b in zip(range(0, 14, 2), range(2, 16, 2)):
        b = min(b, 14)
        rig.rod(k, path[a], path[b], (r[a] + r[b]) / 2 * 0.96, 'rail', 9)
    # 轉軸：讓外側往上
    turn = lambda p: (p - o) @ rot_about(-t, lift).T + o
    g.p, g.n = turn(g.p), g.n @ rot_about(-t, lift).T
    kp, kf, km = rig.pack(k)
    h.movers.append(dict(kind='swing', axis=tuple(-t), origin=o, period=T, phase=phase, amount=amount, solid=(turn(kp), kf, km), show=[g], light=o + d * 1.6 + Z * 0.8))


def rot_about(axis, a):
    x, y, z = unit(np.asarray(axis, float))
    c, s = np.cos(a), np.sin(a)
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s], [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s], [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def h7(w):
    """潟湖中間的大章魚：繞著牠走一圈，四條觸手輪流拍下來"""
    h = Hole(w, '章魚', 4, TURF)
    C = V(0, -6, 1.5)
    R = 6.7
    F = Frame(R, 9.6, 1.5, np.pi)
    h.tee = F(0, 0)
    a = wood_strip(h, F.pts([(0, 1.1), (0, 8.0)]), 2.8, 21)
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='log', ground=False)
    end = np.radians(-262)
    t = np.linspace(0, end, 40)
    ring = [C + V(np.cos(q) * R, np.sin(q) * R, 0) for q in t]
    first = [F(0, 8.0), F(0, 11.6)]
    lane_ = h.strip([*first, *ring], ((0, 2.8), (0.08, 3.0), (1, 3.0)), 'wood', look='none', left='log', right='log', ground=False, bank=((0, 0), (0.10, 0), (0.24, 19), (0.88, 19), (1, 3)), after=a)
    rig.planks(h, lane_, BLEACH, seed=23, wide=0.34)
    e, back = lane_.end.mean(0), lane_.rings[-3].mean(0)
    G = Frame(e[0], e[1], e[2], turn_to(back, e))
    green = Polygon([(-1.5, 0), (1.5, 0), (2.0, 1.4), (1.9, 4.6), (0.6, 6.0), (-1.8, 6.1), (-3.2, 4.6), (-3.0, 1.8)])
    h.patch(G.shape(green), G.height(lambda u, v: -0.10 * smooth(0.3, 3.0, v)), gates=[lane_.end], cup=tuple(G(-1.35, 4.2)[:2]), edge='log', fillet=0.4, grid=0.6, ground=False)
    w.add(G.put(box((-3.1, -0.1, -0.46), (2.0, 6.1, -0.18), 'wood', LOG * 0.6, 0.02)).on_vertices())
    look = V(F(0, 0)[0], F(0, 0)[1], 0) - V(C[0], C[1], 0)
    w.add(m.octopus().scale(1.12).put((C[0], C[1], -0.35), float(np.arctan2(look[0], -look[1]))))
    for i, (deg, ph) in enumerate(((-58, 0.0), (-128, 0.36), (-198, 0.72))):
        slam(h, C, np.radians(deg), R - 2.45, 0.42, 4.35, 4.8, ph, i)
    # 另外幾條觸手：舉在空中
    for i, (deg, reach, up) in enumerate(((-12, 2.6, 3.6), (128, 2.6, 3.4), (-92, 2.4, 4.4))):
        q = np.radians(deg)
        d = V(np.cos(q), np.sin(q), 0)
        s = np.linspace(0, 1, 9)
        curl = np.array([V(C[0], C[1], -0.8) + d * (1.8 + reach * k * (1 - 0.35 * k)) + Z * (up * np.sin(k * 2.1)) + V(-d[1], d[0], 0) * 0.9 * np.sin(k * 3.6 + i) for k in s])
        w.add(m.tentacle(spline(curl, 24), 0.46, 0.07, -d + Z * 0.4, 12, 20 + i, 0.44))
    # 木樁
    pts = [F(sd * 1.62, v) for v in (-0.9, 2.3, 5.4, 8.6) for sd in (-1, 1)]
    for q in np.radians(np.arange(-22, -262, -30.0)):
        pts += [C + V(np.cos(q), np.sin(q), 0) * (R + 1.72), C + V(np.cos(q), np.sin(q), 0) * (R - 1.70)]
    rig.piles(w, pts, [C[2] - 0.05 - (0.36 if i % 2 == 0 and i > 7 else 0.0) for i in range(len(pts))], 0.14)
    # 從沙灘走過來的棧橋（只是好看）
    pier = np.array([F(q, v, -0.02) for v in (-1.2, -5.0, -9.0, -12.6) for q in (-0.9, 0.9)]).reshape(4, 2, 3)
    rig.planks(h, pier, BLEACH, seed=29)
    rig.piles(w, [F(sd * 0.95, v) for v in (-3.4, -6.6, -9.8) for sd in (-1, 1)], C[2] + 0.75, 0.10)
    w.add(join([m.slack(F(sd * 0.95, v0, 0.62), F(sd * 0.95, v1, 0.62), 0.18, 0.025) for sd in (-1, 1) for v0, v1 in ((-3.4, -6.6), (-6.6, -9.8))]).on_vertices())
    h.guide = [h.tee, F(0, 8.0), F(0, 12.0), *ring[3::5], e, h.cup]
    h.fly = [F(6.0, -5.0, 4.2), F(7.5, 6.0, 5.2), C + V(9.5, -9.5, 6.0), C + V(-9.0, -10.0, 6.0), C + V(-10.0, 5.0, 5.0)]
    h.sign, h.sign_deck = (F(-2.38, 0.2, 0.0), 0.35), True
    return h


# ── 8 海盜船 ──
def h8(w):
    """從主桅的瞭望台繞著桅杆滑到甲板，再走跳板掉進下面的小船"""
    h = Hole(w, '海盜船', 3, TURF)
    S = Frame(18.5, -41.0, 0.0, 0.15)
    w.add(S.put(m.ship((2.5, 4.3))))
    x0 = 0.6
    M = Frame(*S(x0, 0, 0), 0.15)
    top = 12.2
    # 瞭望台：圓的平台，往右前方多一塊給發球
    nest = Point(0, 0).buffer(1.55, quad_segs=10).union(rect(0.2, -3.25, 3.25, 0.3))
    R, wide_ = 2.62, 1.2
    th = np.radians(np.linspace(0, 1080, 109))      # 三圈，出口正對跳板
    z = lambda q: top - 0.03 - (top - m.DECK_Z - 0.03) * np.clip((q - 0.15) / (th[-1] - 0.55), 0, 1)
    path = [M(np.cos(q) * R, np.sin(q) * R, z(q)) for q in th]
    h.tee = M(2.5, -2.3, top)
    lead = [M(R, -0.30, top)]
    tail = [M(R + 0.03, 0.8, m.DECK_Z + 0.01), M(R + 0.10, 1.5, m.DECK_Z)]
    chute = lambda wd, t: gutter_section(wd, 0.03 + 0.42 * smooth(0.0, 0.03, t) - 0.42 * smooth(0.965, 1.0, t), 0.42)
    sp = h.strip([*lead, *path[1:], *tail], ((0, 1.25), (0.04, wide_), (0.96, wide_), (1, 1.6)), 'wood', section=chute, look='none', left='rimwood', right='rimwood', ground=False, step=0.36,
                 bank=((0, 0), (0.05, 0), (0.16, 26), (0.90, 30), (0.975, 0), (1, 0)))
    bark_trough(h, sp)
    # 外側加一片看不到的牆，太快也不會飛出去
    g = sp.rings
    k = int(len(g) * 0.955)
    outer = g[3:k, -1]
    away = unit((outer - np.append(M.o[:2], 0)) * [1, 1, 0])
    wall = np.concatenate([outer, outer + Z * 0.75 - away * 0.10])
    q = np.arange(len(outer) - 1)
    n = len(outer)
    h.solid.add(wall, np.concatenate([np.column_stack([q, q + 1, q + 1 + n, q + n]), np.column_stack([q + n, q + 1 + n, q + 1, q])]), 'rail')
    h.patch(M.shape(nest), top, 'wood', gates=[sp.start], edge='nest', fillet=0.2, ground=False, look='none', clear=0.10)
    rig.plank_floor(h, M, nest.difference(rect(1.89, -0.30, 3.40, 0.4)), top, painted('#b98d62'), 'u', seed=41)
    w.add(M.put(crow_nest(nest, top)))
    h.round_solid(M(0, 0, m.DECK_Z), 0.36, top + 4.5 - m.DECK_Z, 'rail', 14, 0.26)
    # 甲板
    sh = m.SHIP
    t = np.linspace(m.POOP_T + 0.012, m.FORE_T - 0.012, 17)
    edge = sh.at(t, sh.s_of(t, np.full(17, m.DECK_Z)), 1)
    deck = Polygon([(p[0], -(p[1] - 0.16)) for p in edge] + [(p[0], p[1] - 0.16) for p in edge[::-1]]).intersection(rect(-5.10, -9, 7.02, 9))      # 前後到艙壁為止
    gy = float(np.interp(3.4, edge[:, 0], edge[:, 1])) - 0.16
    plank = h.strip(S.pts([(3.4, gy, m.DECK_Z), (3.4, gy + 1.0, m.DECK_Z - 0.02), (3.4, gy + 3.5, m.DECK_Z - 0.32)]), ((0, 1.72), (0.4, 1.2), (1, 1.2)), 'wood', look='none', left='board', right='board', ground=False)
    rig.planks(h, plank, painted('#c9a877'), seed=43, wide=0.36, over=0.0)
    dz = m.DECK_Z
    h.patch(S.shape(deck), dz, 'wood', gates=[plank.start], edge='bulwark', fillet=0, ground=False, look='none')
    rig.plank_floor(h, S, deck, dz, painted('#dcb688'), 'u', seed=45, dense=1.0)
    w.add(S.put(hatch(), -3.4, 0.0, dz))
    rig.cube(h.solid, (-1.0, -0.9, -0.1), (1.0, 0.9, 0.34), 'rail', S.yaw, S(-3.4, 0.0, dz))
    on_deck(w, h, S, [(m.cask(0.95, 41), 6.60, 2.22, dz, 0, 0.36, 0.95), (m.cask(0.95, 42), 6.62, 1.46, dz, 1, 0.36, 0.95), (m.cask(0.95, 43), -4.6, -2.6, dz, 0, 0.36, 0.95), (m.shot_pile(0.17, 3), 6.05, -1.15, dz, 0.2, 0, 0), (m.coil((0, 0, 0), 0.36, 4, 0.05), -4.4, 2.3, dz, 0, 0, 0)])
    h.round_solid(S(6.6, 0, dz), 0.30, 5.0, 'rail', 14)               # 前桅
    # 小船
    L = S(3.4, gy + 7.3, 0)
    B = Frame(L[0], L[1], 0.0, S.yaw)
    hull, boat = m.rowboat(7.0, 2.05, 3, '#2f7f8c')
    w.add(B.put(boat, 0, 0, -0.28, np.pi / 2))
    beam_at = lambda x, z: float(hull.at(np.array(x / 3.5), hull.s_of(np.array(x / 3.5), np.array(z)), 1)[1])
    v = np.linspace(-3.28, 3.0, 14)
    half = np.array([beam_at(x, 0.04) - 0.13 for x in v])
    # 草皮四周露出來的船底板：露在外面的那一圈要有自己的頂點，不然只量得到草皮底下的光，會是黑的
    q = np.r_[-3.515, -3.46, -3.38, -3.30, np.linspace(-3.0, 3.25, 13)]
    side = np.array([beam_at(x, 0.0) - 0.03 for x in q])
    w.add(B.put(m.up_side(surface(np.stack([np.column_stack([k, q, 0 * q + 0.012]) for k in (-side, 0.085 - side, 0 * q, side - 0.085, side)], 1), 'wood', tint=painted('#a9855c'))).on_vertices()))
    floor = Polygon([(-q, x) for q, x in zip(half, v)] + [(q, x) for q, x in zip(half[::-1], v[::-1])]).buffer(0)
    h.patch(B.shape(floor), 0.06, cup=tuple(B(0.40, 1.55)[:2]), edge='gunwale', fillet=0, grid=0.5, ground=False)
    # 船尾豎一面小帆：打太大力也會被帆接住、掉進船裡
    w.add(B.put(join([m.mast(4.1, 0.09).move(-0.12, 0, 0.1), m.yard(3.2, 0.07).move(-0.05, 0, 3.75), m.sail(3.0, 3.0, 0.42, 0.9, None, 5).move(0, 0, 3.72)]).on_vertices(), 0, 3.12, 0.0, np.pi / 2))
    rig.cube(h.solid, (-1.5, 0.0, 0.62), (1.5, 0.35, 3.8), 'deep', B.yaw, B(0, 3.10, 0))
    rig.rod(h.solid, B(0, 3.00, -0.1), B(0, 3.00, 1.2), 0.10, 'rail', 10)
    h.guide = [h.tee, M(R, 0, top), *path[6::9], M(R + 0.10, 1.5, dz), S(3.4, gy, dz), S(3.4, gy + 3.4, dz), B(0, 0, 0.3), h.cup]
    # 從小船繞過船尾，由上往下看整條滑道，再回到瞭望台後面
    h.fly = [V(22.4, -47.2, 14.9), V(17.6, -48.4, 17.2), V(11.6, -43.0, 17.0), V(9.6, -34.0, 13.0), V(11.0, -27.0, 7.0), V(14.6, -24.4, 3.4)]
    # 牌子掛在瞭望台外面，底下兩根托木
    h.sign, h.sign_deck, h.sign_deep = (M(3.84, -0.62, top + 0.02), -0.60), True, 0.42
    w.add(M.put(join([beam((2.8, -0.27, top - 0.32), (3.52, -0.27, top - 0.32), 0.12, 0.14, seed=81, base=LOG), beam((2.8, -0.90, top - 0.32), (4.36, -0.90, top - 0.32), 0.12, 0.14, seed=82, base=LOG),
                      beam((2.9, -0.90, top - 1.05), (4.10, -0.90, top - 0.38), 0.10, 0.10, seed=83, base=LOG)]).on_vertices()))
    # 主桅上面：捲起來的帆和大旗
    w.add(M.put(join([m.mast(17.6, 0.32).move(0, 0, dz), m.yard(6.6).move(0.32, 0, top + 2.6), m.furled(6.0, 0.28, 2).move(0.32, 0, top + 2.5), m.flag(2.9, 1.9, 7).move(0, 0, dz + 17.5)]).on_vertices()))
    for sd in (-1, 1):
        # 後支索：從桅頂斜斜拉到船尾，繞開瞭望台和滑道
        feet = [sh.at(x0 / 12 + q_, 1.0, sd, 0.10) for q_ in (-0.64, -0.58)]
        w.add(S.put(join([m.line((x0, sd * 0.2, top + 7.0), tuple(f_), 0.026) for f_ in feet]).on_vertices()))
    return h


def crow_nest(shape, top):
    """瞭望台：下面的托座和一圈欄杆"""
    g = []
    line = shape.exterior
    n = int(line.length / 0.62)
    pts = [np.array(line.interpolate(i / n, normalized=True).coords[0]) for i in range(n)]
    gate = lambda p: abs(p[1]) < 0.85 and p[0] > 1.9
    for p in pts:
        if gate(p):
            continue
        g.append(lathe([(0.045, 0.0), (0.028, 0.10), (0.05, 0.28), (0.028, 0.46), (0.04, 0.56)], 7, 'wood', painted('#e0cda6')).move(p[0], p[1], top))
    dense = [np.array(line.interpolate(i / 160, normalized=True).coords[0]) for i in range(161)]
    run = []
    for p in [*dense, None]:
        if p is None or gate(p):
            if len(run) > 2:
                g.append(tube(np.array([(*q, top + 0.60) for q in run]), 0.05, 7, 'wood', painted('#8a5a3a')))
            run = []
        else:
            run.append(p)
    for q in np.linspace(0, 2 * np.pi, 7)[:-1]:
        d = V(np.cos(q), np.sin(q), 0)
        far = 1.4 if d[0] < 0.3 else 2.3
        g.append(beam(d * 0.3 + Z * (top - 1.35), d * far + Z * (top - 0.14), 0.12, 0.14, seed=int(q * 9), base=LOG))
    g.append(lathe([(0.34, top - 1.55), (0.42, top - 1.45), (0.42, top - 1.25), (0.34, top - 1.15)], 14, 'metal', 0.5))
    return join(g).on_vertices()


def nest_rail(hole, path, out, up, ring):
    """瞭望台的邊：矮木條，外面欄杆擋球"""
    curbs.timber(hole, path, out, up, ring, 0.14, 0.12, 0.16, 0, painted('#8a5a3a'), solid=False)
    hole.curb_solid(path, out, up, ring, 0.66, 0.25, 0.2, 'rail')


def bulwark_wall(hole, path, out, up, ring):
    curbs.timber(hole, path, out, up, ring, 0.14, 0.12, 0.06, 0, painted('#6b4a34'), solid=False)
    hole.curb_solid(path, out, up, ring, 1.4, 0.3, 0.1, 'rail')


def gunwale(hole, path, out, up, ring):
    hole.curb_solid(path if not ring else np.vstack([path[:-1], path[:1]]), out, up, ring, 0.62, 0.12, 0.1, 'rail')


def hatch():
    """甲板上的艙口：格子蓋"""
    g = [box((-1.0, -0.9, 0), (1.0, -0.74, 0.32), 'wood', painted('#7a5238'), 0.015), box((-1.0, 0.74, 0), (1.0, 0.9, 0.32), 'wood', painted('#7a5238'), 0.015), box((-1.0, -0.74, 0), (-0.84, 0.74, 0.32), 'wood', painted('#7a5238'), 0.015), box((0.84, -0.74, 0), (1.0, 0.74, 0.32), 'wood', painted('#7a5238'), 0.015),
         box((-0.84, -0.74, 0.05), (0.84, 0.74, 0.08), 'cloth', hexa('#17110d'), 0.004)]
    for x in np.linspace(-0.70, 0.70, 6):
        g.append(box((x - 0.05, -0.74, 0.22), (x + 0.05, 0.74, 0.30), 'wood', painted('#b98d62'), 0.008))
    for y in np.linspace(-0.60, 0.60, 5):
        g.append(box((-0.84, y - 0.05, 0.225), (0.84, y + 0.05, 0.305), 'wood', painted('#a87c54'), 0.008))
    return join(g).on_vertices()


# ── 9 鯨魚 ──
def raft(long=2.6, wide=2.7, seed=0):
    """木桶撐著的木筏，面在 z = 0，順著 y"""
    rng = np.random.default_rng(seed)
    g = []
    n = int(round(long / 0.29))
    for i in range(n):
        y = -long / 2 + long * (i + 0.5) / n
        g.append(box((-wide / 2 - rng.uniform(0, 0.06), y - long / n / 2 + 0.008, -0.075), (wide / 2 + rng.uniform(0, 0.06), y + long / n / 2 - 0.008, -0.003), 'wood', painted('#cda87a') * rng.uniform(0.82, 1.12), 0.010, seed=i))
    for x in (-wide / 2 + 0.25, wide / 2 - 0.25):
        g.append(beam((x, -long / 2 + 0.05, -0.15), (x, long / 2 - 0.05, -0.15), 0.16, 0.14, seed=int(x * 9) + 20, base=LOG))
        for y in (-long / 2 + 0.55, long / 2 - 0.55):
            g.append(m.cask(0.92, int(x * 7 + y * 3) + 30, lie=True).turn(np.pi / 2).move(x + 0.45 * np.sign(x) * 0 , y, -0.99))
    for x in (-wide / 2, wide / 2):
        s = np.sign(x)
        g.append(beam((x + s * 0.06, -long / 2, 0.10), (x + s * 0.06, long / 2, 0.10), 0.13, 0.22, seed=int(x * 5) + 60, base=LOG))
        for y in np.linspace(-long / 2 + 0.3, long / 2 - 0.3, 3):
            g.append(box((x + s * 0.06 - 0.074, y - 0.045, -0.018), (x + s * 0.06 + 0.074, y + 0.045, 0.219), 'cloth', hexa(ROPE), 0.02))
    return join(g).on_vertices()


def h9(w):
    """木筏左右漂，看準時機打進鯨魚嘴裡，從噴水孔噴到海上的岩柱"""
    h = Hole(w, '鯨魚', 4, TURF)
    F = Frame(47, -14.6, 1.5, np.pi)
    h.tee = F(0, 0)
    a = wood_strip(h, F.pts([(0, 1.1), (0, 4.1)]), 2.8, 61)
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='log', ground=False)
    rig.piles(w, [F(sd * 1.62, v) for v in (-0.9, 1.6, 3.7) for sd in (-1, 1)], [F.o[2] + (1.3 if i > 3 else 0.4) for i in range(6)], 0.14, rope=True)
    # 三片木筏：一起左右漂，一片慢一點點
    T, long, reach = 6.4, 2.62, 1.15
    for i, ph in enumerate((0.0, -0.06, -0.12)):
        v = 4.1 + 0.22 + long / 2 + i * (long + 0.26)
        o = F(0, v, 0.0)
        s = lane.Solid()
        rig.cube(s, (-1.35, -long / 2, -0.25), (1.35, long / 2, 0.0), 'wood', F.yaw, o)
        for sd in (-1, 1):
            rig.cube(s, (sd * 1.41 - 0.07, -long / 2, -0.1), (sd * 1.41 + 0.07, long / 2, 0.21), 'rail', F.yaw, o)
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': tuple(F.way(-reach, 0))}, to=tuple(F.way(reach, 0)), period=T, phase=ph, hold=0.12, solid=rig.pack(s), show=[raft(long, 2.7, i).put(o, F.yaw)], light=o + Z * 0.7))
    # 鯨魚：嘴巴朝北
    v1 = 4.1 + 3 * (long + 0.26) + 0.22
    W = Frame(*F(0, v1 + 2.6, -F.o[2] - 0.32), 0.0)
    W = Frame(W.o[0], W.o[1], W.o[2], np.pi)
    w.add(m.whale().put(W.o, W.yaw))
    p, f = m.whale_solid(0.42)
    h.solid.add(p @ kit.rot(W.yaw).T + W.o, f, 'curb')
    # 海上的岩柱
    top = 6.4
    X = V(58.2, -38.5, 0)
    w.add(m.crag((5.6, 5.4, top - 0.10), 7, 0.42, 0.75, pillar=0.04, flat=top - 0.17).move(X[0], X[1], 0))
    J = Frame(X[0], X[1], top, turn_to(W.o, X))
    green = Polygon([(np.cos(q) * (3.75 + 0.25 * np.sin(q * 3 + 1)), np.sin(q) * (3.55 + 0.2 * np.cos(q * 2))) for q in np.linspace(0, 2 * np.pi, 33)[:-1]])
    bowl = lambda u, v: 0.42 * smooth(1.2, 3.8, np.hypot(u, v)) ** 1.5
    cup = (-0.9, 1.0)
    h.patch(J.shape(green), J.height(bowl), cup=tuple(J(*cup)[:2]), edge='coral', fillet=0, grid=0.45, ground=False)
    # 噴水孔：從嘴巴哪一邊進去，落點不一樣
    hole = W(0, 3.5, 3.75)
    for i, (u, aim) in enumerate(((-1.65, (-0.6, 0.5)), (0.0, (0.7, -0.6)), (1.65, (1.9, -1.6)))):
        q = J(*aim)
        up = 11.6
        dz = J.o[2] + 0.35 - hole[2]
        t = (up + np.sqrt(up * up - 2 * 10.4 * dz)) / 10.4
        d = (q - hole) / t
        h.zones.append(dict(kind='carry', shape='box', at=W(u, 1.1, 1.25), half=(0.83, 1.5, 0.85), yaw=W.yaw, path=[W(u, 0.8, 0.8), W(u * 0.5, 2.2, 0.9), W(0, 3.5, 1.4), hole], speed=4.2, wait=0.55, exit=(d[0], d[1], up)))
    w.marks += [dict(kind='spout', at=hole, size=1.6)]
    # 岩柱上：棕櫚樹、寶箱、紅色叉叉
    w.add(m.palm(4.6, 5, 1.0).put(J(-2.9, 2.0, 0.25), 1.0), m.chest(0.85, 1.9, 5).put(J(2.55, 2.0, 0.28), J.yaw + 0.7))
    h.round_solid(J(-2.9, 2.0, 0.1), 0.2, 3.0, 'rail', 10)
    rig.cube(h.solid, (-0.5, -0.34, 0), (0.5, 0.34, 0.7), 'rail', J.yaw + 0.7, J(2.55, 2.0, 0.28))
    h.guide = [h.tee, F(0, 4.0), F(0, 8.0), F(0, v1), W(0, 1.0, 1.0), hole, (hole + J(0, 0)) / 2 + Z * 4.2, J(0.4, -0.4, 0.2), h.cup]
    h.fly = [F(-5.5, -4.5, 4.2), F(-7.5, 7.0, 4.2), F(-8.0, 20.0, 9.5), J(-6.5, -7.0, 4.0)]
    h.sign, h.sign_deck = (F(-2.38, 0.2, 0.0), 0.35), True
    return h


HOLES = [h1, h2, h3, h4, h5, h6, h7, h8, h9]


# ── 整個島 ──
def forest(w):
    """棕櫚樹、大葉子、灌木、貝殼、石頭"""
    rng = np.random.default_rng(7)
    w.kinds = {f'palm{i}': m.palm(5.4 + 0.5 * i, i * 3 + 1, (0.7, 1.3, 0.4)[i], tint=('#7fae3e', '#8ab043', '#74a83c')[i]) for i in range(3)}
    w.kinds |= {f'far{i}': m.palm(5.6, i * 5 + 40, (0.6, 1.2)[i], tint=('#7fae3e', '#86a93f')[i], far=True) for i in range(2)}
    w.kinds |= {'leaf0': m.bigleaf(1.0, 1), 'leaf1': m.bigleaf(1.0, 2, '#74a83c', 7, 0.5), 'bush': m.hibiscus(1.0, 3), 'bush1': m.hibiscus(1.0, 5, '#f0a63a'), 'jungle0': town.tree(5.8, 31, '#4f8a3a', far=True), 'jungle1': town.tree(6.4, 35, '#5f9a40', far=True)}
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    base = [Point(x, y).buffer(r + 0.5) for x, y, r, _ in w.pads] + [s.buffer(0.3) for s, _ in w.paths] + w.clear
    no = shapely.unary_union([lanes.buffer(1.5), *base])
    shapely.prepare(no), shapely.prepare(lanes)
    (x0, y0), (x1, y1) = w.size
    at, trees = [], []

    def grow(tries, most, room, lo, hi, kinds, clump=-9.0, scale=(0.75, 1.15), near=(1.5, 999), sink=0.1):
        done = 0
        for _ in range(tries):
            x, y = rng.uniform(x0 + 1, x1 - 1), rng.uniform(y0 + 1, y1 - 1)
            z = float(w.height(x, y))
            if not lo < z < hi or kit.N0(V(x, y), 0.07, 2) < clump:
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
            k = kinds(gap, rng)
            trees.append([k, x, y, z - sink, rng.uniform(0, 6.28), s])
            done += 1
            if done >= most:
                break
    grow(9000, 105, 2.6, 0.75, 9.5, lambda g, r: f'palm{r.integers(3)}' if g < 9 else f'far{r.integers(2)}', -0.30, near=(2.0, 999))
    grow(9000, 120, 2.4, 2.4, 14, lambda g, r: f'jungle{r.integers(2)}', -0.15, (0.6, 1.1), near=(5.5, 999))
    grow(9000, 130, 1.3, 1.1, 12, lambda g, r: f'leaf{r.integers(2)}', -0.2, (0.6, 1.3), near=(1.0, 10), sink=0.04)
    grow(6000, 46, 1.5, 1.2, 12, lambda g, r: ('bush', 'bush1')[r.integers(2)], -0.1, (0.7, 1.3), near=(1.0, 9), sink=0.06)
    w.trees = trees + [[k, x, y, float(w.height(x, y)) - 0.1, a, s] for k, x, y, a, s in w.planted]
    keep = shapely.unary_union([lanes.buffer(0.7), *[Point(t[1], t[2]).buffer(0.4) for t in trees], *w.clear])
    land = shapely.unary_union([Point(a, b).buffer(r + 1.0) for a, b, r in LAND]).intersection(lanes.buffer(10))
    dry = land.intersection(shapely.unary_union([Point(a, b).buffer(r - 3) for a, b, r in LAND]))
    rig.scatter(w, [rock((0.8, 0.65, 0.5), i, 1, 9, 'cliff', V(1.5, 1.34, 1.08), snow=0).dust(0.55, 0.7, 1.05, i, 'grass').on_vertices() for i in range(5)], 60, keep, 11, (0.35, 1.5), land, -0.1, 0.15)
    rig.scatter(w, [town.tuft(0.42, i) for i in range(5)], 300, keep, 12, (0.6, 1.5), dry, -0.25, 0.02)
    rig.scatter(w, [town.fern(0.6, i) for i in range(3)], 60, keep, 13, (0.7, 1.4), dry, -0.1, 0.02)
    coast = land.difference(shapely.unary_union([Point(a, b).buffer(r - 5) for a, b, r in LAND]))
    rig.scatter(w, [m.starfish(0.17, c, i) for i, c in enumerate(('#e2703a', '#d2483a', '#e8b04a'))] + [m.shell(0.10, c, i) for i, c in enumerate(('#f2d9c4', '#f0b7a0', '#e9e2d2', '#d8a58a'))], 110, keep, 14, (0.7, 1.5), coast, -9, -0.01)
    rig.scatter(w, [m.driftlog(2.2, 0.15, i) for i in range(3)], 9, keep, 15, (0.8, 1.3), coast, -9, 0.02)


def isles(w):
    """遠處的小島"""
    for x, y, r, high, seed in ((-190, 150, 60, 42, 1), (-250, -60, 46, 30, 2), (210, 90, 55, 36, 3), (150, -230, 34, 20, 4), (-120, -270, 40, 26, 5), (40, 260, 80, 58, 6), (270, -80, 30, 17, 7)):
        t, a = np.linspace(0, 1, 15), np.linspace(0, 2 * np.pi, 45)
        p = np.stack([x + np.cos(a) * r * t[:, None] * 1.4, y + np.sin(a) * r * t[:, None], 0 * t[:, None] * a], -1)
        n = kit.N0(np.stack([p[..., 0], p[..., 1]], -1) + seed * 77, 0.04, 4)
        p[..., 2] = high * np.maximum(1 - t[:, None] ** 1.3, 0) ** 1.2 * (0.72 + 0.65 * n) + 1.2 * smooth(1.0, 0.92, t)[:, None] - 0.6
        g = m.up_side(surface(p, 'cliff', tint=V(1.4, 1.3, 1.1)))
        g.uv = g.p[:, :2] / 26
        g.mix = np.clip(smooth(0.42, 0.72, g.n[:, 2]) * smooth(1.0, 2.6, g.p[:, 2]), 0, 1)
        g.layer2[:] = kit.LAYER['grass']
        low = g.p[:, 2] < 2.0
        g.layer[:] = np.where(low[:], g.layer, g.layer)
        w.add(g.on_vertices())


def noon():
    """正午剛過的天光"""
    import stage
    return stage.sky((0.16, 0.40, 0.86), (0.62, 0.84, 0.95), 1.05)


def build(pick=None):
    w = World('pirate', ground, ((-66, -62), (66, 66)))
    w.snowy, w.cover, w.rough, w.moss = False, 'grass', 0.12, 0.0
    w.shore, w.sea, w.ground_layers = (1.05, 1.75), 0.0, ('cliff', 'sand')
    w.tune = dict(glow=2.2, tree=True, cover=(0.80, 1.02, 0.42))
    w.lamps, w.clear, w.planted = [], [], []
    bare = lambda *a, **k: None
    pale = V(2.75, 2.35, 1.72)
    w.styles.update(
        coral=functools.partial(curbs.stone, high=0.24, thick=0.32, snow=0, lo=0.26, hi=0.52, tint=pale, cap=None), fort=functools.partial(curbs.stone, high=0.30, thick=0.40, snow=0, lo=0.5, hi=1.0, tint=V(1.95, 1.66, 1.25), cap=None),
        log=functools.partial(curbs.timber, high=0.22, thick=0.20, skirt=0.24, snow=0, base=LOG), trim=functools.partial(curbs.trim, thick=0.07, skirt=0.16, base=LOG), flush=functools.partial(curbs.trim, thick=0.08, skirt=0.3, base=LOG), bare=bare, rimiron=iron_rim,
        board=functools.partial(curbs.timber, high=0.24, thick=0.08, skirt=0.20, snow=0, base=painted('#a87c54')),
        rocky=functools.partial(curbs.stone, high=0.34, thick=0.50, snow=0, lo=0.45, hi=1.05, tint=V(1.55, 1.36, 1.08), layer='cliff', cap=None), lowlog=functools.partial(curbs.timber, high=0.12, thick=0.12, skirt=0.12, snow=0, base=LOG),
        cavern=functools.partial(curbs.stone, high=0.26, thick=0.42, snow=0, lo=0.35, hi=0.8, tint=V(1.25, 1.08, 0.88), layer='cliff', cap=None), gum=gum, hull=hull_side, rimwood=rim_only, rimbone=rim_only, flume=flume_rim, nest=nest_rail, bulwark=bulwark_wall, gunwale=gunwale)
    w.sun = dict(toward=(-0.42, -0.50, 0.76), power=4.3, color=(1.0, 0.95, 0.84), angle=1.0)
    w.sun_flat = unit(V(*w.sun['toward']))[2]
    w.sky_light = noon
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for h in w.holes:
        h.finish(w.styles)
    w.solve()
    w.settle()
    rig.ocean(w, 0.0, reef=0.8)
    isles(w)
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = pick[i] if pick else i + 1
        low = float(w.height(at[0], at[1]))
        z = at[2] if getattr(h, 'sign_deck', False) else low + 0.05
        w.add(rig.tee_sign(n, h.name, h.par, base=LOG, plate='#1d4e63', snow=False, deep=getattr(h, 'sign_deep', max(0.4, z - low + 0.4))).put((at[0], at[1], z), h.yaw + yaw))
    forest(w)
    return w


def rim_only(hole, path, out, up, ring):
    """翹起來的邊：不用另外砌，碰撞上緣補一點點厚度"""
    hole.curb_solid(path, out, up, ring, 0.05, 0.08, 0.25, 'rail')


def flume_rim(hole, path, out, up, ring):
    """水道的邊：細細一條木頭"""
    curbs.timber(hole, path, out, up, ring, 0.10, 0.09, 0.34, 0, LOG)


def iron_rim(hole, path, out, up, ring):
    """裝填口的鐵圈"""
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    hole.show.append(tube(p + Z * 0.004, 0.035, 8, 'metal', 0.7, caps=None).on_vertices())
    c = p.mean(0)
    g = m.up_side(lathe([(0.0, -0.9), (0.44, -0.9), (0.44, 0.0)], 24, 'metal', 0.18, up=False))
    r = np.hypot(*(p[:, :2] - c[:2]).T).mean()
    a = np.linspace(0, 2 * np.pi, 25)
    q = np.stack([np.column_stack([c[0] + np.cos(a) * r, c[1] + np.sin(a) * r, np.full(25, z)]) for z in (c[2], c[2] - 0.5, c[2] - 1.0)])
    wall = surface(q, 'metal', tint=0.30)
    d = wall.p - c
    if (wall.n[:, :2] * d[:, :2]).sum() > 0:
        wall.f, wall.n = wall.f[:, ::-1], -wall.n
    wall.tint *= np.repeat([1.0, 0.35, 0.05], 25)[:, None]
    hole.show.append(wall.on_vertices())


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
