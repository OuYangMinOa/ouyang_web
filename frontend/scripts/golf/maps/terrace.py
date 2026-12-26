"""晨霧茶山：清晨的茶園，山腳下是一整片雲海。燈籠山城的後半場（10～14 洞），比前九洞難一點。

  北（+y）
    14 龍門（鯉魚從溪裡跳上去）        13 竹筒
                       茶屋
      （溪）                             12 油紙傘（山溝，往東通到雲海）
           10 茶田           11 象棋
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
import terrace_models as m
import lantern_models as lm
import town
from kit import V, box, hexa, join, lathe, rock, smooth, surface, tube, unit
from lane import Hole
from lantern import leaf_pad
from rig import Frame, pad, turn_to
from world import World

TURF = '#d9dc95'
ROCK = '#f0e2cb'          # 帶一點暖的石頭
Z = V(0, 0, 1)
SUN = (0.74, -0.48, 0.47)
SIZE = ((-60, -62), (62, 64))
CLOUD = -7.0
# 茶山：中心、半徑、多高。每一座山頭的茶樹自己繞一圈一圈
HILLS = [(-45, -40, 15, 4.0), (9, -20, 11, 3.6), (-17, 4, 14, 4.2), (50, -47, 11, 2.0), (12, 6, 12, 3.4), (52, 14, 12, 4.4), (-10, 50, 15, 4.0), (-54, 4, 10, 4.0), (32, 50, 15, 3.4), (-27, -58, 9, 1.6), (10, -58, 9, 1.4), (26, 0, 9, 2.2), (-54, 44, 12, 3.0), (33.5, 22, 10, 1.5)]
GORGE = LineString([(70, -17.5), (56, -16.2), (46, -14.6), (37, -14.4), (31, -12.0), (27.5, -7.5)])


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    p = np.stack([x, y], -1)
    z = 3.2 + 8.8 * smooth(-36, 38, y) + 1.1 * kit.N0(p, 0.038, 3)
    for a, b, r, h in HILLS:
        z = z + h * np.exp(-((x - a) ** 2 + (y - b) ** 2) / (0.66 * r) ** 2)
    (x0, y0), (x1, y1) = SIZE
    d = np.minimum(np.minimum(x - x0, x1 - x), np.minimum(y - y0, y1 - y)) + 5.0 * kit.N0(p, 0.055, 3)
    z = -15 + (z + 15) * smooth(-1.0, 13.0, d)
    # 山溝：西邊淺，往東愈來愈深，通到雲海
    q = shapely.points(x, y)
    far = shapely.distance(q, GORGE) + 1.3 * kit.N0(p, 0.16, 2)
    deep = -11.5 + 13.0 * smooth(37, 27, x)
    return np.where(far < 12, np.minimum(z, deep + (np.maximum(z, deep) - deep) * smooth(2.9, 5.6, far)), z)


# ── 10 茶田 ──
def h1(w):
    """梯田一階一階往下：衝上木板坡飛過去，或是沿著田埂繞到盡頭的缺口"""
    h = Hole(w, '茶田', 4, TURF)
    F = Frame(-8, -49.5, 5.0, 0.0)
    C, S = 19.5, 0.55
    at = lambda r, q: (r * np.sin(np.radians(q)), C - r * np.cos(np.radians(q)))
    u0, v0 = at(15.4, -25)
    h.tee = F(u0, 0)
    a = h.strip(F.pts([(u0, 1.1), (u0, 3.0), (u0, v0 - 0.30)]), 2.6, left='slab', right='slab')
    pad(h, F, u0, 0, 2.6, 2.2, [a.start], edge='slab')

    def polar(x, y):
        u, v = F.back(x, y)
        return np.hypot(u, v - C), np.degrees(np.arctan2(u, C - v))

    def band(r0, r1, q0, q1, *marks):
        q = np.unique(np.r_[np.linspace(q0, q1, int((q1 - q0) * np.radians(1) * r1 / 0.7) + 2), marks])
        return F.ring([at(r1, e) for e in q] + [at(r0, e) for e in q[::-1]])

    def edge(r0, r1, gaps, cover, cheeks):
        """內圈是茶樹、留幾個缺口；外圈上面那一階已經有牆的地方不用再做"""
        def pick(x, y):
            r, q = polar(x, y)
            if r < r0 + 0.2:
                return 'brink' if any(lo < q < hi for lo, hi in gaps) else 'tea'
            if cheeks.boundary.distance(Point(x, y)) < 0.05:
                return 'tea'
            if cover and r > r1 - 0.2 and cover[0] < q < cover[1]:
                return 'bare'
            return 'slab'
        return pick
    up1, up2 = 9.0, -15.0          # 兩個木板坡在哪個方向
    ones, twos, threes = ((up1 - 2.95, up1 + 2.95), (37.0, 45.0)), ((up2 - 4.1, up2 + 4.1), (-52.0, -41.5)), ((16.0, 35.0),)
    P1, P2 = (Frame(*F(0, C), F.yaw + np.radians(q)) for q in (up1, up2))          # 圓心，往前是往裡面
    # 木板坡兩旁種成斜的，球才不會卡在角落
    cheek = lambda P, r1, r0, wide: shapely.unary_union([P.ring([(e * 0.57, -r1), (e * 0.57, -r0 + 0.4), (e * wide, -r0 + 0.4), (e * wide, -r0 - 0.05)]) for e in (-1, 1)])
    c1, c2 = cheek(P1, 14.0, 12.2, 2.1), cheek(P2, 10.4, 8.7, 2.0)
    mouth = F.ring([(u0 - 1.3, v0 - 0.35), (u0 + 1.3, v0 - 0.35), (u0 + 1.3, v0 + 1.2), (u0 - 1.3, v0 + 1.6)])
    h.patch(band(12.2, 15.4, -37, 46, *np.ravel(ones)).union(mouth).difference(c1), F.o[2], gates=[a.end], edge=edge(12.2, 15.4, ones, None, c1), fillet=0)
    h.patch(band(8.7, 11.78, -53, 46, -37, *np.ravel(twos)).difference(c2), F.o[2] - S, edge=edge(8.7, 11.78, twos, (-37, 46), c2), fillet=0)
    h.patch(band(5.5, 8.28, -56, 56, -53, 46, *np.ravel(threes)), F.o[2] - 2 * S, edge=edge(5.5, 8.28, threes, (-53, 46), Point(0, 0).buffer(0.01)), fillet=0)
    bowl = lambda u, v: -3 * S + 0.012 * np.clip(np.hypot(u, v - C) - 1.6, 0, 9) ** 2

    def last(x, y):
        r, q = polar(x, y)
        return 'bare' if abs(q) < 56 else 'tea' if abs(q) > 118 else 'slab'
    h.patch(F.disc(0, C, 5.08, 20), F.height(bowl), cup=tuple(F(-0.9, C + 1.7)[:2]), edge=last, fillet=0, grid=0.6)
    for r, z in ((12.0, -1.0), (8.5, -1.5), (5.3, -2.1)):
        w.carve.append((F.disc(0, C, r, 20), F.o[2] + z))
    ramp(w, h, P1, -14.0, -12.22, 0.0, 0.42)
    ramp(w, h, P2, -10.35, -8.72, -S, 0.36, seed=3)
    # 吃草的水牛：頭左右擺，會把球撥開
    q = 21.0
    u, v = at(10.2, q)
    d = V(-np.cos(np.radians(q)), -np.sin(np.radians(q)), 0)
    B = Frame(*F(u, v, -S), F.yaw + turn_to((0, 0), d))
    w.add(m.buffalo_body().put(B.o, B.yaw), m.egret(1).put(B(0.03, -0.30, 1.42), B.yaw + 0.5))
    p, _ = kit.ico(2)
    rig.hull(h.solid, np.array([B(*c) for c in p * V(0.48, 1.18, 0.46) + V(0, -0.15, 0.94)]), 'rough', 60)
    for x in (-1, 1):
        for y in (0.56, -0.82):
            h.round_solid(B(x * 0.28, y), 0.15, 0.62, 'rough', 12)
    neck = B(0, 0.98, 1.02)
    head = m.buffalo_head().turn(-0.36, 0)
    s = lane.Solid()
    rig.hull(s, head.p[np.abs(head.p[:, 0]) < 0.24] @ kit.rot(B.yaw).T + neck, 'rough', 50)
    h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=neck, period=5.4, phase=0.0, amount=0.55, solid=rig.pack(s), show=[head.put(neck, B.yaw)], light=B(0, 2.6, 1.0)))
    for u, v, s, yaw in ((-9.2, 1.6, 1.0, 0.3), (-9.6, 2.5, 0.85, 1.4), (-4.0, 2.0, 1.0, 2.0)):
        w.stood.append((m.basket(s, int(abs(u) * 9) % 50), *F(u, v)[:2], yaw))
    w.stood += [(m.hat(1.15), *F(-3.6, 2.9)[:2], 0.4), (scarecrow(), *F(12.8, 9.0)[:2], F.yaw + 2.2), (scarecrow(2, '#8a4a3a'), *F(-14.6, 14.0)[:2], F.yaw - 2.0)]
    h.guide = [h.tee, F(u0, 5.0), F(*at(13.9, -8)), F(*at(14.1, up1)), F(*at(12.25, up1), 0.42), F(*at(10.4, up1 - 4), -S), F(*at(10.45, up2), -S), F(*at(8.75, up2), -S + 0.36), F(*at(7.0, up2 + 4), -2 * S), F(*at(6.9, 24), -2 * S), F(*at(4.9, 24), -3 * S), h.cup]
    h.fly = [F(3.5, -8.5, 6.0), F(14.5, 3, 7.2), F(14.0, 21, 6.2), F(1.0, 30.0, 4.6), F(-10.5, 24.0, 3.6)]
    h.sign = F(u0 - 2.5, -0.2), 0.35
    return h


def ramp(w, h, F, v0, v1, z, high, wide=1.08, seed=0):
    """靠在田埂上的木板坡：愈來愈陡，球衝上去就飛出去"""
    t = np.linspace(0, 1, 9)
    y, g = v0 + (v1 - v0) * t, z + high * (0.45 * t + 0.55 * t**2)
    a = wide / 2
    rig.skin(h.solid, np.array([[F(x, q, e) for x in (-a, 0, a)] for q, e in zip(y, g)]), 'wood', F(0, v0, -99))
    for s in (-1, 1):
        rig.skin(h.solid, np.array([[F(s * a, q, z - 0.1), F(s * a, q, e)] for q, e in zip(y, g)]), 'wood', F(0, (v0 + v1) / 2, z))
    rig.skin(h.solid, np.array([[F(x, v1, z - 0.1), F(x, v1, z + high)] for x in (-a, a)]), 'wood', F(0, v1 - 1, z))
    rng = np.random.default_rng(seed)
    out = []
    n = 5
    for i in range(n):
        u = -a + wide * (i + 0.5) / n
        k = np.r_[0, 0.012, rng.uniform(-0.012, 0.03)]
        path = np.array([(u, q, e - 0.026 - 0.004 * (i % 2)) for q, e in zip(y, g)])
        path[-1] += (path[-1] - path[-2]) * (0.05 + k[2])
        out.append(town.sweep(path, wide / n - 0.014, 0.05, 'wood', m.timber('#a9835a') * rng.uniform(0.82, 1.1)))
    for q in (0.12, 0.55, 0.93):
        e = z + high * (0.45 * q + 0.55 * q * q)
        out.append(box((-a - 0.05, v0 + (v1 - v0) * q - 0.05, e - 0.13), (a + 0.05, v0 + (v1 - v0) * q + 0.05, e - 0.055), 'wood', m.timber('#6f5138'), 0.008))
    for s in (-1, 1):
        side = np.array([[(s * (a - 0.03), q, z - 0.02), (s * (a - 0.03), q, e - 0.05)] for q, e in zip(y, g)])
        k = surface(side, 'wood', tint=m.timber('#6f5138') * 0.8)
        if k.n[:, 0].mean() * s < 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        out.append(k)
    w.add(F.put(join(out).on_vertices()))


def scarecrow(seed=1, shirt='#3f6a8a'):
    """茶園裡的稻草人：斗笠、碎布衣服"""
    g = [m.cane(np.array([(0, 0, -0.4), (0, 0, 1.75)]), 0.045, m.CANE, seed), m.cane(np.array([(-0.72, 0, 1.28), (0.72, 0, 1.34)]), 0.035, m.CANE, seed + 1)]
    p, f = kit.ico(2)
    g.append(kit.mesh(p * V(0.17, 0.16, 0.19) + V(0, 0, 1.72), f, 'cloth', 90, hexa('#e3cf9f')))
    t = np.linspace(0, 1, 7)
    a = np.linspace(0, 2 * np.pi, 17)
    r = 0.20 + 0.15 * t
    body = np.stack([r[:, None] * np.cos(a) * 1.15, r[:, None] * np.sin(a) * 0.62, (1.42 - 0.85 * t)[:, None] - 0.05 * np.cos(a * 4)[None] * t[:, None] ** 3], -1)
    c = surface(body, 'cloth', tint=hexa(shirt))
    if ((c.p - V(0, 0, 1.0)) * [1, 1, 0] * c.n).sum() < 0:
        c.f, c.n = c.f[:, ::-1], -c.n
    g.append(m.both(c, 0.5))
    for s in (-1, 1):
        g += [tube(np.array([(s * 0.15, 0, 1.36), (s * 0.42, 0, 1.33), (s * 0.64, 0, 1.28)]), [0.13, 0.10, 0.12], 9, 'cloth', hexa(shirt) * 0.95, caps='cloth'), town.tuft(0.20, seed + s, '#d9c07a', 7).turn(s * np.pi / 2, 1).move(s * 0.62, 0, 1.28)]
        g.append(kit.mesh(p * 0.022 + V(s * 0.06, -0.155, 1.74), f, 'gloss', 90, 0.04))
    g += [m.hat(1.15).turn(0.12, 0).move(0, 0.0, 1.83), town.tuft(0.32, seed + 5, '#d9c07a', 9).move(0, 0, 0.52), tube(np.array([(-0.28, -0.03, 1.02), (0, -0.24, 1.0), (0.28, -0.03, 1.02)]), 0.025, 6, 'cloth', hexa('#b5382c'))]
    return join(g).on_vertices()


# ── 11 象棋 ──
def h2(w):
    """棋盤上的棋子會走：躲開紅車，過河，再等黑將讓開"""
    h = Hole(w, '象棋', 4, TURF)
    F = Frame(27, -46.5, 4.6, 0.0)
    G = 1.3
    X, Y = lambda i: (i - 4) * G, lambda j: 6.2 + j * G
    h.tee = F(1.3, 0)
    a = h.strip(F.pts([(1.3, 1.1), (1.3, 3.0), (1.3, 5.3)]), 2.4, left='slab', right='slab')
    pad(h, F, 1.3, 0, 2.6, 2.2, [a.start], edge='slab')
    BOARD = m.timber('#cfa46c')
    lo, hi = Y(4) + 0.10, Y(5) - 0.10          # 河的兩岸
    spans = []
    for s in (-1, 1):
        k = h.strip(F.pts([(s * 3 * G, lo), (s * 3 * G, (lo + hi) / 2, 0.06), (s * 3 * G, hi)]), 1.8, 'wood', left='lip', right='lip', ground=False, snow=0, tint=m.timber('#a8683c'), square=True, under=('wood', 0.10), step=0.25)
        spans.append(k)
    bank = lambda x, y: 'board' if lo - 0.1 < F.back(x, y)[1] < hi + 0.1 else 'frame'
    h.patch(F.ring([(-6.1, 5.3), (6.1, 5.3), (6.1, lo), (-6.1, lo)]), F.o[2], 'wood', gates=[a.end, spans[0].start, spans[1].start], edge=bank, fillet=0, tint=BOARD, snow=0, reach=0.05, clear=0.03)
    h.patch(F.ring([(-6.1, hi), (6.1, hi), (6.1, 18.8), (-6.1, 18.8)]), F.o[2], 'wood', gates=[spans[0].end, spans[1].end], cup=tuple(F(X(4), Y(9))[:2]), edge=bank, fillet=0, tint=BOARD, snow=0, reach=0.05, clear=0.03)
    # 棋盤中間真的有一條河，兩頭是長著荷葉的小池塘
    mid = (lo + hi) / 2
    river = shapely.unary_union([rect(-8.5, lo - 0.25, 8.5, hi + 0.25), Point(-9.0, mid + 0.4).buffer(1.9), Point(-10.4, mid - 0.6).buffer(1.5), Point(9.0, mid - 0.3).buffer(1.7), Point(10.2, mid + 0.8).buffer(1.6)]).buffer(0.5).buffer(-0.5)
    pond(w, h, F.shape(river), F.o[2] - 0.38, 0.6)
    rng = np.random.default_rng(12)
    for i, (u, v, r) in enumerate(((-9.6, mid + 0.9, 0.55), (-10.6, mid - 0.9, 0.42), (-8.3, mid - 0.5, 0.36), (9.3, mid + 0.3, 0.50), (10.6, mid + 1.2, 0.40), (8.5, mid - 0.9, 0.38), (-1.9, mid, 0.30), (1.6, mid + 0.1, 0.26))):
        w.add(leaf_pad((*F(u, v)[:2], F.o[2] - 0.35), r, i + 3, '#7fae5a'))
        if i in (0, 3, 6):
            w.add(lm.lotus(0.24, i, lit=0.0).move(*F(u + r * 0.5, v, -0.32)))
    w.add(F.put(ink(G, X, Y)))
    for text, u in (('楚河', -2.0), ('漢界', 2.0)):
        t = rig.letters(text, 0.86, tint='#5a2a18', bold=0.012).turn(-np.pi / 2, 0)
        w.add(F.put(t, u, Y(3) + G / 2, 0.006))
    # 不會動的棋子
    red = [('俥', 0, 0), ('傌', 1, 0), ('相', 2, 0), ('相', 6, 0), ('傌', 7, 0), ('俥', 8, 0), ('帥', 4, 1), ('炮', 1, 2), *[('兵', i, 3) for i in (0, 2, 4, 6, 8)]]
    black = [('車', 0, 9), ('馬', 1, 9), ('象', 2, 9), ('士', 3, 9), ('士', 5, 9), ('象', 6, 9), ('車', 8, 9), ('砲', 1, 7), *[('卒', i, 6) for i in (0, 2, 4, 8)]]
    for side, rows in ((True, red), (False, black)):
        for text, i, j in rows:
            o = F(X(i), Y(j))
            w.add(m.piece(text, side).put(o, F.yaw + (0 if side else np.pi) + 0.12 * np.sin(i * 5 + j * 3)))
            h.round_solid(o, 0.52, 0.42, 'curb', 22, low=0.1)

    def mover(part, u, v, hollow=False, **k):
        o = F(u, v)
        s = lane.Solid()
        a_ = np.arange(20) / 20 * 2 * np.pi
        rig.hull(s, np.vstack([np.column_stack([np.cos(a_) * 0.52, np.sin(a_) * 0.52, 0 * a_ + z]) for z in (0.02, 0.42)]) + o, 'curb', 60)
        if hollow:
            # 會跳的棋子沒有底：落在球上的時候把球罩住，跳走了球還在原地。有底的話會把球壓穿棋盤
            t = s.p[-1][s.f[-1]]
            keep = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])[:, 2] > -1e-9
            s.f[-1], s.m[-1] = s.f[-1][keep], s.m[-1][keep]
        h.movers.append(dict(origin=o, solid=rig.pack(s), show=[part.put(o, F.yaw)], light=o + Z * 1.0, axis=(0, 0, 1), **k))
    mover(m.piece('俥', True), X(3), Y(2), kind='slide', **{'from': (0, 0, 0)}, to=tuple(F.way(5 * G, 0)), period=8.4, phase=0.0, hold=0.14)
    mover(m.piece('將', False).turn(np.pi), X(3), Y(8), kind='slide', **{'from': (0, 0, 0)}, to=tuple(F.way(2 * G, 0)), period=5.0, phase=0.3, hold=0.16)
    # 馬走日：一格直的、兩格橫的，跳著繞圈
    stops = [(4, 7), (6, 8), (8, 7), (6, 6)]
    path = []
    for (i, j), (i2, j2) in zip(stops, stops[1:] + stops[:1]):
        for t in np.linspace(0, 1, 9)[:-1]:
            path.append(F(X(i + (i2 - i) * t), Y(j + (j2 - j) * t), 0.95 * 4 * t * (1 - t)))
    mover(m.piece('馬', False, horse=True), *[X(4), Y(7)], hollow=True, kind='track', track=path, period=9.0, phase=0.0)
    # 兩位下棋的老神仙，和他們的茶
    for u, v, yaw, seed, robe, trim, s in ((0.3, 22.6, 0.0, 0, '#4f8f78', '#d9b25a', 1.5), (-3.9, 1.9, np.pi, 1, '#3f5f9a', '#e0c98a', 1.35)):
        w.add(F.put(m.sage(seed, robe, trim), u, v, 0.18 * s, yaw, s))
        w.pad(*F(u, v)[:2], 1.9 * s, F.o[2] - 0.02)
        w.body(F(u, v, 0), F.yaw + yaw, 3.4 * s, 2.7 * s, 2.0 * s, 0.6)
    w.stood += [(town.table(1.0, 4), *F(4.3, 21.6)[:2], 0.4), (town.pot(1.2, 7), *F(-7.4, 19.6)[:2], 0), (town.stone_lamp(1.0, 5), *F(7.6, 19.4)[:2], 0), (town.jar(0.9, 3), *F(-7.4, 4.2)[:2], 0), (town.stone_lamp(1.0, 8), *F(7.4, 4.0)[:2], 0)]
    h.guide = [h.tee, F(1.6, 5.3), F(3.2, Y(3) - 0.2), F(3 * G, lo - 0.2), F(3 * G, hi + 0.1), F(3.5, Y(6)), F(1.9, Y(7) + 0.2), h.cup]
    h.fly = [F(9.5, -6.0, 6.2), F(11.5, 5, 7.2), F(10.5, 16, 7.0), F(0.0, 15.0, 6.4), F(-8.5, 11.0, 4.6)]
    h.sign = F(4.2, 0.0), -0.35
    return h


def ink(G, X, Y):
    """棋盤的線：畫在木頭上，局部座標"""
    seg = [((X(i), Y(a)), (X(i), Y(b))) for i in range(9) for a, b in ((0, 4), (5, 9))] + [((X(0), Y(j)), (X(8), Y(j))) for j in range(10)]
    for j in (0, 7):
        seg += [((X(3), Y(j)), (X(5), Y(j + 2))), ((X(5), Y(j)), (X(3), Y(j + 2)))]
    # 兵和炮的位置有四個小角
    for i, j in [(q, 3) for q in range(0, 9, 2)] + [(q, 6) for q in range(0, 9, 2)] + [(1, 2), (7, 2), (1, 7), (7, 7)]:
        for sx in (-1, 1):
            for sy in (-1, 1):
                if 0 <= i + sx * 0.3 <= 8:
                    c = np.array([X(i) + sx * 0.10, Y(j) + sy * 0.10])
                    seg += [(c, c + [sx * 0.24, 0]), (c, c + [0, sy * 0.24])]
    P = []
    for k, (a, b) in enumerate(seg):
        a, b = np.asarray(a, float), np.asarray(b, float)
        d = (b - a) / np.linalg.norm(b - a)
        n = np.array([-d[1], d[0]]) * (0.026 if np.linalg.norm(b - a) > 0.5 else 0.018)
        a, b = a - d * 0.02, b + d * 0.02
        P.append([(*(a - n), 0.004 + 0.0004 * (k % 4)), (*(b - n), 0.004 + 0.0004 * (k % 4)), (*(b + n), 0.004 + 0.0004 * (k % 4)), (*(a + n), 0.004 + 0.0004 * (k % 4))])
    p = np.array(P).reshape(-1, 3)
    g = kit.Part(p, np.arange(len(p)).reshape(-1, 4), np.tile(Z, (len(p), 1)), p[:, :2], 'clay', hexa('#5a2a18'))
    g.film[:] = 1
    return g.on_vertices()


# ── 12 油紙傘 ──
def h3(w):
    """從一把傘彈到另一把傘，飛過雲霧裡的山溝"""
    h = Hole(w, '油紙傘', 3, TURF)
    F = Frame(45.5, -29.0, 7.4, turn_to((45.5, -29), (42.0, 6)))
    h.tee = F(0, 0)
    end = 7.6
    a = h.strip(F.pts([(0, 1.1), (0, 4.0), (0, end)]), ((0, 2.8), (0.5, 2.8), (1, 2.5)), left='slab', right='slab')
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='slab')
    w.add(F.put(join([box((-1.6, -0.55, -0.45), (1.6, 0.06, -0.015), 'stone', 0.95, 0.03), *[rock((0.9, 0.7, 0.9), 30 + i, 1, 7, snow=0).dust(0.6, 0.5, 1.0, i, 'grass').move(x, -0.35, -0.9) for i, x in enumerate((-1.3, 0.1, 1.4))]]).on_vertices(), 0, end))
    rig.cube(h.solid, (-1.3, -0.5, -0.45), (1.3, 0.05, -0.004), 'curb', F.yaw, F(0, end))
    R = 1.85
    one, two = (0.0, end + 3.1, -1.05), (0.0, end + 8.6, -1.15)
    for k, ((u, v, z), tint, bloom, band) in enumerate(((one, '#c23a2c', '#fff1e6', '#f2e4c6'), (two, '#2f6f9a', '#ffe0e6', '#f2ead6'))):
        o = F(u, v, z)
        s = m.parasol_solid(R)
        s = shift(s, o)
        show = [m.parasol(R, tint, k, 26, band, bloom).put(o, F.yaw), m.cane(np.array([o + Z * 0.05, o - Z * 11]), 0.10, m.CANE2, k).on_vertices()]
        if k == 0:
            h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=17.0, phase=0.0, solid=rig.pack(s), show=show, light=o + Z * 1.2))
        else:
            h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': tuple(F.way(-1.7, 0))}, to=tuple(F.way(1.7, 0)), period=8.0, phase=0.0, hold=0.10, solid=rig.pack(s), show=show, light=o + Z * 1.2))
    near, deep = end + 11.4, 9.4
    slope = lambda u, v: -1.05 + 0.030 * (v - near) + 0.030 * np.clip(np.abs(u) - 1.6, 0, 9) ** 1.5
    far = lambda x, y: 'brink' if F.back(x, y)[1] < near + 0.6 else 'tea' if F.back(x, y)[1] > near + 7.2 else 'pebble'
    h.patch(F.ring([(-2.9, near), (2.9, near), (3.9, near + 1.6), (4.1, near + 4.6), (3.2, near + 7.6), (1.0, near + deep), (-1.6, near + deep), (-3.6, near + 7.4), (-4.0, near + 4.4), (-3.8, near + 1.6)]), F.height(slope), cup=tuple(F(-1.2, near + 5.9)[:2]), edge=far, fillet=0.3, grid=0.6)
    h.zones.append(dict(kind='kill', shape='box', at=F(0, end + 5.7, -7.4), half=(20, 6.2, 3.2), yaw=F.yaw))
    w.bare.append(F.ring([(-3, end - 1.5), (3, end - 1.5), (3, end + 0.5), (-3, end + 0.5)]))
    w.carve += [(F.ring([(-2.6, end + 0.15), (2.6, end + 0.15), (3.6, end + 1.2), (3.6, end + 4), (-3.6, end + 4), (-3.6, end + 1.2)]), F.o[2] - 1.6), (F.ring([(-2.8, end + 1.3), (2.8, end + 1.3), (3.2, end + 5), (-3.2, end + 5)]), F.o[2] - 7.0)]
    # 傘街：兩排竹竿，中間掛滿小傘
    tops = []
    for v in (0.6, 4.2, 7.4):
        for s in (-1, 1):
            w.poles.append((F(s * 2.1, v), F.o[2] + 4.35))
        tops.append(v)
    colors = ['#d8452a', '#e8b23c', '#2f7f9a', '#d97a8f', '#5a9a5a', '#e07a2c', '#8a5aa0', '#f0e2c4']
    g = []
    rng = np.random.default_rng(5)
    for i, v in enumerate(tops):
        t = np.linspace(-2.1, 2.1, 17)
        sag = 0.42 * (1 - (t / 2.1) ** 2)
        g.append(tube(np.column_stack([t, 0 * t + v, 4.25 - sag]), 0.012, 5, 'cloth', hexa('#8a6a4a'), caps=None))
        for j, u in enumerate((-1.45, -0.5, 0.5, 1.45)):
            z = 4.25 - 0.42 * (1 - (u / 2.1) ** 2)
            c = town.umbrella(rng.uniform(0.40, 0.52), colors[(i * 3 + j) % 8], i * 4 + j, 14, 0.40)
            g.append(c.move(0, 0, -0.55).turn(rng.uniform(-0.25, 0.25), 0).turn(rng.uniform(0, 6)).move(u, v, z))
    w.add(F.put(join(g).on_vertices()))
    for s in (-1, 1):
        w.add(F.put(tube(np.array([(s * 2.1, 0.6, 4.25), (s * 2.1, 4.2, 4.18), (s * 2.1, 7.4, 4.25)]), 0.012, 5, 'cloth', hexa('#8a6a4a'), caps=None).on_vertices()))
    # 綁在溝邊的幾把大傘
    for u, v, s, tint, lean in ((5.6, near + 1.0, 1.0, '#e0a63a', 0.35), (-5.4, near + 2.6, 0.85, '#d97a8f', -0.3), (3.6, 1.2, 0.8, '#5a9a5a', 0.3)):
        w.shades.append((*F(u, v)[:2], s, tint, lean))
    h.guide = [h.tee, F(0, end - 0.2), F(*one[:2], one[2] + 0.4), F(*two[:2], two[2] + 0.4), F(0, near + 2.6, -0.9), h.cup]
    h.fly = [F(7.5, -5.0, 4.6), F(11.0, 5.0, 4.2), F(11.5, 15.0, 3.2), F(8.5, 25.5, 4.0), F(-1.0, 30.5, 3.6)]
    h.sign = F(-2.7, -0.4), 0.35
    return h


def shift(solid, by):
    solid.p = [q + by for q in solid.p]
    return solid


# ── 13 竹筒 ──
def h4(w):
    """穿過竹林，掉進會翻倒的竹筒，一節一節倒到果嶺上"""
    h = Hole(w, '竹筒', 4, TURF)
    F = Frame(35, 21, 14.7, turn_to((35, 21), (3, 37)))
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.2), (1.5, 6.3, -0.10), (0.9, 9.2, -0.22), (-0.6, 11.4, -0.32), (-0.7, 14.0, -0.40)]), ((0, 2.6), (0.3, 2.3), (0.75, 2.1), (1, 1.0)), bank=((0, 0), (0.3, 4), (0.62, -5), (0.85, 0), (1, 0)), left='bam', right='bam')
    pad(h, F, 0, 0, 2.6, 2.2, [a.start], edge='slab')
    # 長在球道中間的竹子
    for u, v, z in ((-0.35, 4.3, -0.02), (1.95, 6.5, -0.10), (0.55, 7.4, -0.15), (0.62, 10.0, -0.26)):
        o = F(u, v, z)
        w.stalks.append((o, 5.5))
        h.round_solid(o, 0.10, 1.6, 'rail', 10, low=0.1)
        w.add(lathe([(0.20, 0.0), (0.17, 0.035), (0.10, 0.05), (0.0, 0.05)], 12, 'grass', hexa('#8fae58')).move(*(o + Z * 0.002)).on_vertices())
    end = a.end.mean(0)
    A = Frame(*end, F.yaw + 0.0)
    # 倒的時候要斜過 26 度：會動的地板比那個平的話，慢慢滾的球會被當成坐在車上、停著不動
    T, L, r, back, tip = 7.6, 3.8, 0.52, np.radians(8.0), np.radians(42.0)
    lead = L / 2 * np.sin(back)
    fall = L / 2 * np.sin(tip - back)
    piv = V(0, 0.06 + L / 2, -0.50 + lead)          # 離球道的盡頭近一點，球不會夾在縫裡
    for k in range(3):
        o = A(*piv)
        part = m.trough(L, r, seed=k)
        s = m.trough_solid(L, r)
        # 平常往後仰，尾巴（進球的那一頭）比較低
        lean = lambda p: rot_x(p, back)
        part.p, part.n = lean(part.p), lean(part.n)
        s.p = [lean(q) @ kit.rot(A.yaw).T + o for q in s.p]
        side = A.way(1, 0)
        h.movers.append(dict(kind='swing', axis=tuple(-side), origin=o, period=T, phase=-0.44 * k, amount=float(tip), hold=0.45, solid=rig.pack(s), show=[part.on_vertices().put(o, A.yaw)], light=o + A.way(0.9, 0.0) + Z * 0.9))
        w.cradles.append((o, A.yaw, r))
        w.marks.append(dict(kind='beat', at=o, hole=3, beat=['tok', T, 0.55 - 0.44 * k, 0.8]))
        piv = piv + V(0, L + 0.10, -lead - fall - 0.46 + lead)
    last = piv - V(0, L + 0.10, 0)
    low = float(piv[2] - lead)
    G0 = float(last[1] + L / 2 * np.cos(tip - back) + 0.05)
    # 果嶺在最後一節竹筒的下面
    dish = lambda u, v: low + 0.020 * np.clip(np.hypot(u - 0.2, v - G0 - 4.4) - 1.2, 0, 9) ** 1.6
    h.patch(A.ring([(-1.5, G0), (1.5, G0), (3.0, G0 + 1.4), (3.6, G0 + 4.2), (2.4, G0 + 7.0), (-0.4, G0 + 7.8), (-2.8, G0 + 6.2), (-3.3, G0 + 3.2), (-2.6, G0 + 1.2)]), A.height(dish), cup=tuple(A(1.5, G0 + 5.2)[:2]), edge=lambda x, y: 'pebble', fillet=0.5, grid=0.55)
    # 底下的小溪
    brook = [A(u, v)[:2] for u, v in ((-9, 4.5), (-5, 6.6), (0, 7.4), (5, 8.6), (9.5, 7.4))]
    w.brook = LineString(kit.spline(np.array([(*q, 0) for q in brook]), step=0.6)[:, :2]).buffer(1.5)
    pit = A.ring([(-1.35, 0.35), (1.35, 0.35), (1.35, G0 - 0.5), (-1.35, G0 - 0.5)]).buffer(0.8)
    zw = A.o[2] + low - 0.75
    whole = shapely.unary_union([w.brook, pit]).buffer(0.6).buffer(-0.6)
    pond(w, h, whole, zw)
    w.pits_low.append((whole, zw))
    h.guide = [h.tee, F(0.3, 4.4), F(1.35, 6.9, -0.12), F(0.6, 9.4, -0.24), F(-0.65, 12.0, -0.34), A(0, 0.1), A(0, 0.6, -0.4), *[A(0, 0.18 + (L + 0.1) * (k + 0.5), -0.45 - (lead + fall + 0.46 - lead) * k) for k in range(3)], A(0, G0 + 1.4, low), h.cup]
    h.fly = [F(5.5, -5.0, 4.8), F(7.5, 6.0, 4.4), F(8.5, 17.0, 3.0), F(8.0, 27.0, 1.4), F(3.5, 38.0, 0.6)]
    h.sign = F(-2.4, -0.3), 0.35
    w.grove = LineString([F(0, -3)[:2], F(0, 8)[:2], A(0, 14)[:2]])
    return h


def rot_x(p, a):
    c, s = np.cos(a), np.sin(a)
    return np.column_stack([p[:, 0], p[:, 1] * c - p[:, 2] * s, p[:, 1] * s + p[:, 2] * c])


# ── 14 龍門 ──
def h5(w):
    """逆著溪水往上打，躲開漂下來的木頭，最後讓大鯉魚帶球躍過龍門"""
    h = Hole(w, '龍門', 4, TURF)
    F = Frame(-38, -19, 4.6, 0.0)
    w.gate = F
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.0), (0, 5.0)]), ((0, 2.8), (1, 3.2)), left='rocks', right='rocks')
    pad(h, F, 0, 0, 2.8, 2.2, [a.start], edge='rocks')
    one, two, top = 0.85, 1.75, 4.9
    W = 3.2
    flow = '#4f9486'
    # 第一道急流
    up1 = h.strip(F.pts([(0, 5.0, 0), (0, 5.9, 0.10), (0, 8.2, 0.72), (0, 9.2, one)]), W, 'metal', after=a, look='water', left='rocks', right='rocks', tint=flow, snow=0, ground=0.35)
    rapid(w, h, F, up1, 7.1, 0.42, 2.3)
    mid = lambda u, v: one + 0.05 * kit.N0(np.stack([u, v], -1), 0.5, 2)
    up2 = h.strip(F.pts([(-0.4, 14.6, one), (-0.4, 15.6, one + 0.12), (-0.4, 18.2, two - 0.10), (-0.4, 19.2, two)]), W, 'metal', look='water', left='rocks', right='rocks', tint=flow, snow=0, ground=0.35)
    rapid(w, h, F, up2, 16.9, one + 0.45, 2.5, -0.4)
    h.patch(F.ring([(-1.6, 9.2), (1.6, 9.2), (3.4, 10.2), (4.2, 12.2), (3.6, 14.2), (1.2, 14.6), (-2.0, 14.6), (-3.4, 13.8), (-3.6, 11.4), (-2.8, 9.8)]), F.height(mid), gates=[up1.end, up2.start], edge='rocks', fillet=0.4, grid=0.6)
    # 急流中間的石頭
    for i, (u, v, z, s) in enumerate(((0.15, 7.3, 0.46, 0.44), (-0.75, 6.2, 0.18, 0.30))):
        k = rock((s, s * 0.9, s * 0.9), 50 + i, 2, 12, snow=0).dust(0.55, 0.4, 0.9, i, 'grass').on_vertices()
        w.add(k.put(F(u, v, z + 0.02), i))
        rig.hull(h.solid, k, 'curb', 40)
    # 漂下來的木頭
    for k, u in enumerate((-1.15, 0.45)):
        path = F.pts([(u, 19.8, two + 0.06), (u, 19.2, two + 0.10), (u, 18.2, two - 0.0), (u, 15.6, one + 0.22), (u, 14.5, one + 0.10), (u, 14.0, one - 0.45), (u, 14.0, one - 1.4), (u, 17.0, one - 1.5), (u, 20.4, one - 1.3), (u, 20.4, two - 0.6)])
        part = m.log_(1.45, 0.25, k + 3)
        o = np.asarray(path[0])
        s = lane.Solid()
        x = np.linspace(-0.72, 0.72, 2)
        a_ = np.arange(12) / 12 * 2 * np.pi
        rig.hull(s, np.array([(q, np.cos(e) * 0.25, np.sin(e) * 0.25) for q in x for e in a_]) @ kit.rot(F.yaw).T + o, 'wood', 60)
        h.movers.append(dict(kind='track', axis=(0, 0, 1), origin=o, track=[tuple(q) for q in path], period=10.5, phase=0.5 * k, solid=rig.pack(s), show=[part.put(o, F.yaw)], light=F(u, 17.0, two + 0.6)))
    # 上面的池塘：木棧道伸到鯉魚嘴邊
    pier = h.strip(F.pts([(0.0, 24.0, two), (0.0, 25.6, two), (0.0, 27.4, two)]), 1.5, 'wood', left='peg', right='peg', ground=False, snow=0, tint='#b99a72', under=('wood', 0.09))
    rig.planks(h, pier, '#c2a27a', 0.24, 0.10, 0.06, 0.02, 7)
    lake = F.shape(shapely.unary_union([Point(0, 28.4).buffer(5.2), Point(-2.2, 29.4).buffer(4.2), rect(-3.4, 24.6, 3.4, 33.0)]).difference(rect(-9, 20, 9, 24.35)).buffer(-0.6).buffer(0.6))
    h.patch(F.ring([(-2.0, 19.2), (1.2, 19.2), (3.2, 20.0), (3.8, 22.0), (2.8, 23.9), (0.75, 24.0), (-0.75, 24.0), (-2.8, 23.9), (-3.8, 22.0), (-3.2, 20.0)]), F.o[2] + two, gates=[up2.end, pier.start], edge=lambda x, y: 'low' if F.back(x, y)[1] > 23.4 else 'rocks', fillet=0.3)
    zw = F.o[2] + two - 0.20
    pond(w, h, lake, zw, 0.8)
    # 大鯉魚：嘴巴一直開著，球滾進去就沉下去、從後面躍出水面
    mouth = V(0, 28.05, two - 0.02)
    ride = [(0, 27.75, two + 0.12), (0, 28.5, two - 0.15), (0, 29.0, two - 1.1), (0, 28.0, two - 1.9), (0, 27.3, two - 1.4), (0, 28.0, two - 0.2), (0, 29.6, two + 1.9), (0, 31.4, two + 4.0), (0, 33.2, two + 5.2), (0, 35.0, two + 5.55), (0, 36.6, two + 5.1), (0, 37.8, two + 4.3)]
    path = kit.spline(np.array(F.pts(ride)), step=0.35)
    h.zones.append(dict(kind='carry', shape='box', at=F(0, 27.95, two + 0.02), half=(0.62, 0.45, 0.42), yaw=F.yaw, path=[tuple(q) for q in path], speed=8.2, wait=0.55, exit=tuple(F.way(0, 2.4, -2.2))))
    long, lean = 5.2, 0.62
    fish = m.carp(long, 4, '#f2b63a', '#e2582a', 0.0, 0.125).turn(0.10, 0)
    reach = long / 2.6 * 1.24
    o = F(-np.sin(lean) * reach, 27.72 + np.cos(lean) * reach, two - 0.10)
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, 0.05), period=3.4, phase=0.0, hold=0.02, solid=tiny(o), show=[fish.put(o, F.yaw + np.pi + lean)], light=o + Z * 1.6))
    w.marks.append(dict(kind='carp', at=o, hole=4, mover=len(h.movers) - 1, zone=len(h.zones) - 1, face=F.way(np.sin(lean), -np.cos(lean)), size=reach))
    # 瀑布和龍門
    fall = 33.1
    # 從上面那條溪的邊線接下來，一開始是平的、愈往前愈陡
    s = np.array([0, 0.05, 0.1, 0.15, 0.2, 0.26, 0.33, 0.41, 0.5, 0.59, 0.68, 0.76, 0.83, 0.89, 0.95, 1.0])
    t = (s + s**2.5) / 2
    g = np.array([[F(u * (2.1 + 0.35 * k), fall - 0.3 - 0.8 * q, top - (top - two + 0.22) * q**2.5) for u in np.linspace(-1, 1, 45)] for q, k in zip(s, t)])
    wf = surface(g, 'water', tint=hexa('#6aa99a'))
    if wf.n[:45, 2].mean() < 0:
        wf.f, wf.n = wf.f[:, ::-1], -wf.n
    wf.n[:45] = Z
    k = smooth(0.0, 0.22, np.repeat(t, 45))[:, None]
    wf.tint = wf.tint * k + hexa('#4f9486') * (1 - k)
    wf.uv = np.tile(rig.stream(F.way(0, -1)), (len(wf.p), 1))
    strand = np.clip(0.5 + 0.9 * kit.N0(np.stack([np.tile(np.linspace(-1, 1, 45), 16) * 7.0, np.repeat(t, 45) * 1.1, np.zeros(45 * 16)], -1), 1.0, 3), 0, 1)
    wf.mix = np.clip((0.10 + 0.55 * np.repeat(smooth(0.0, 0.9, t), 45)) * (0.35 + 1.1 * strand), 0, 0.95)
    wf.sway[:] = 1.0
    w.add(wf.on_vertices())          # 只有正面：背面照不到光，疊在一起烘會把正面也拖暗
    w.marks += [dict(kind='stream', at=F(0, fall - 1.0, two + 0.5), size=6.0), dict(kind='stream', at=F(0, 7, 0.6), size=2.4), dict(kind='stream', at=F(-0.4, 17, 1.4), size=2.4)]
    rig.puff(w, F(0, fall - 1.4, two + 0.25), 'Smoke', (0, -0.5, 0.75), (2.1, 0.5, 0.1), 0.45, 0.95, 2.2, ('#eef6f4',), 0.85, 0.26, -0.05, 16)
    rig.puff(w, F(0, fall - 1.3, two + 0.1), 'Star', (0, -0.9, 1.9), (2.0, 0.4, 0.1), 0.9, 0.10, 0.8, ('#eaf8f6',), 0.9, 0.55, 5.0, 12)
    # 瀑布上面：一小段溪，然後是果嶺
    creek = F.ring([(-2.1, fall - 0.3), (2.1, fall - 0.3), (2.3, 34.2), (2.0, 35.1), (-2.0, 35.1), (-2.3, 34.2)])
    pond(w, h, creek, F.o[2] + top, 0.5, '#4f9486', grid=0.3)          # 格子密一點，牌樓的影子才接得上瀑布的
    h.show[-1].uv = np.tile(rig.stream(F.way(0, -1)), (len(h.show[-1].p), 1))
    h.show[-1].sway[:] = 0.6
    w.cliffs.append((F, fall, two, top))
    gate = F(0, 34.6, top - 0.05)
    w.add(m.dragon_gate(7.4, 5.6).put(gate, F.yaw))
    for s in (-1, 1):
        for x, r in ((3.7, 0.36), (5.25, 0.28)):
            h.round_solid(F(s * x, 34.6, top), r, 5.0, 'rail', 14)
    lawn = lambda u, v: top + 0.05 + 0.016 * np.clip(np.hypot(u, v - 41.0) - 2.0, 0, 9) ** 1.7
    h.patch(F.ring([(-2.6, 35.5), (2.6, 35.5), (4.2, 36.8), (5.0, 39.6), (4.6, 43.0), (2.4, 45.2), (-2.2, 45.2), (-4.8, 43.2), (-5.2, 39.8), (-4.2, 36.8)]), F.height(lawn), cup=tuple(F(-1.6, 41.6)[:2]), edge=lambda x, y: 'low' if F.back(x, y)[1] < 35.9 else 'tea' if F.back(x, y)[1] > 44.2 else 'slab', fillet=0.6, grid=0.65)
    w.pearl = F(0, 34.05, top + 4.2)
    w.stood += [(town.stone_lamp(1.25, 11), *F(-4.2, 34.0)[:2], 0), (town.stone_lamp(1.25, 14), *F(6.6, 36.4)[:2], 0)]
    h.guide = [h.tee, F(0.9, 5.0), F(1.0, 7.3, 0.5), F(0.4, 9.6, one), F(0.6, 13.0, one), F(0.4, 14.8, one), F(0.9, 17.0, one + 0.5), F(0.4, 19.4, two), F(0, 23.6, two), F(0, 27.3, two), *[tuple(q) for q in path[5::8]], F(0, 39.0, top + 0.1), h.cup]
    h.fly = [F(6.5, -6.0, 5.2), F(9.0, 7.0, 6.0), F(9.0, 20.0, 6.6), F(7.0, 31.0, 11.5), F(1.0, 47.5, 9.4)]
    h.sign = F(-2.7, -0.2), 0.35
    return h


def pond(w, h, shape, z, ground=0.7, tint='#3c7a68', foam=0.22, grid=None):
    """池塘、小溪：岸邊只有一點點白"""
    h.patch(shape, z, 'water', edge=None, fillet=0, grid=grid, ground=ground, tint=tint, snow=0)
    h.show[-1].mix = h.show[-1].mix * foam
    w.pools.append(shape)


def rapid(w, h, F, run, v, z, half, u=0.0):
    """往下沖的水：看得到流向，也會把球往回推"""
    part = h.show[-1]
    part.uv = np.tile(rig.stream(F.way(0, -1)), (len(part.p), 1))
    part.sway[:] = 0.8
    a, b = F.back(part.p[:, 0], part.p[:, 1])
    part.mix = 0.08 + 0.42 * smooth(0.05, 0.6, kit.N0(np.column_stack([a * 2.6, b * 0.55, 0 * a]), 1.0, 3))
    h.zones.append(dict(kind='push', shape='box', at=F(u, v, z + 0.35), half=(1.7, half, 0.75), yaw=F.yaw, push=tuple(F.way(0, -3.6)), limit=2.6))
    rig.puff(w, F(u, v - half + 0.1, z - 0.32), 'Smoke', F.way(0, -0.5, 0.35), (1.3, 0.2, 0.05), 0.3, 0.42, 1.1, ('#f2faf8',), 0.9, 0.22, 0.0, 6)


def tiny(at):
    """沒有碰撞的機關：很小的一片，球碰不到"""
    s = lane.Solid()
    s.add(np.asarray(at, float) + V(0, 0, 2.2) + np.array([(0, 0, 0), (0.004, 0, 0), (0, 0.004, 0)]), [[0, 1, 2]], 'rail')
    return rig.pack(s)


# ── 這張地圖自己的邊 ──
def tea_wall(hole, path, out, up, ring, high=0.44, thick=0.44, skirt=0.66):
    """田埂：石頭砌的矮牆，上面一排茶樹。球撞到葉子會停下來"""
    flat = np.tile(Z, (len(path), 1))
    hole.curb_solid(path, out, flat, ring, high, thick, skirt, 'rough')
    curbs.stone(hole, path, out, up, ring, high=0.09, thick=thick, skirt=skirt, snow=0, tint=ROCK, lo=0.35, hi=0.75, cap=None)
    seed = curbs._seed(path)
    hole.show.append(m.hedge(path + unit(out * [1, 1, 0]) * thick * 0.52 + Z * 0.03, thick * 1.05, high * 1.02, seed % 997, m.TEA[seed % 3], 190, (not ring, not ring), 0.13, 0.3))


def board_side(hole, path, out, up, ring):
    """棋盤靠河的那一側：沒有邊，看得到木板的厚度"""
    k, q = len(path), np.arange(len(path) - 1)
    hole.solid.add(np.vstack([path, path - Z * 0.4]), np.column_stack([q, q + k, q + k + 1, q + 1]), 'wood')
    g = np.stack([path + out * 0.0, path + out * 0.012 - Z * 0.02, path + out * 0.012 - Z * 0.30], 1)
    part = surface(g, 'wood', tint=hexa('#a8733f'))
    if (part.n * np.repeat(out, 3, 0)).sum() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    hole.show.append(part.on_vertices())


def bam_rail(hole, path, out, up, ring, high=0.20):
    """兩根疊起來的竹竿"""
    hole.curb_solid(path, out, up, ring, high, 0.12, 0.35, 'rail')
    o = unit(out)
    g = []
    for z, r in ((0.045, 0.062), (0.155, 0.055)):
        g.append(tube(path + o * 0.062 + up * z, r, 8, 'gloss', hexa('#b7b562') * (0.86 if z < 0.1 else 1.0), caps='wood'))
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    for d in np.arange(0.5, s[-1], 1.4):
        c = np.stack([np.interp(d, s, path[:, i]) for i in range(3)])
        e = np.stack([np.interp(d, s, o[:, i]) for i in range(3)])
        a = np.linspace(0, 2 * np.pi, 9)
        g += [m.cane(np.array([c + e * 0.17 - Z * 0.5, c + e * 0.17 + Z * 0.34]), 0.04, m.CANE2, int(d * 7)), tube(c + e * 0.10 + Z * 0.10 + np.column_stack([e[0] * np.cos(a) * 0.10, e[1] * np.cos(a) * 0.10, np.sin(a) * 0.12]), 0.014, 5, 'cloth', hexa('#8a5a3a'), caps=None)]
    hole.show.append(join(g).on_vertices())


def peg_rail(hole, path, out, up, ring):
    """棧道兩邊：很矮的木條，球滾慢一點才不會掉下去"""
    hole.curb_solid(path, out, up, ring, 0.07, 0.10, 0.12, 'rail')
    hole.show.append(town.sweep(path + unit(out) * 0.05 + up * 0.02, 0.10, 0.11, 'wood', hexa('#a37a5e')).on_vertices())


# ── 茶園、茶屋、雲海 ──
def tea(w):
    """滿山的茶：每座山頭一圈一圈順著山勢種，靠近球道的才有一片一片的葉子"""
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    no = shapely.unary_union([lanes.buffer(1.5), *[p.buffer(1.3) for p in w.pools], *[Point(x, y).buffer(r + 0.3) for x, y, r, _ in w.pads], *[s.buffer(0.35) for s, _ in w.paths], *[Point(x, y).buffer(1.0) for _, x, y, _ in w.stood], *[Point(*o[:2]).buffer(0.8) for o, _ in w.stalks], w.grove.buffer(5.5)])
    shapely.prepare(no), shapely.prepare(lanes)
    (x0, y0), (x1, y1) = w.size
    A = np.array(HILLS)
    out, total = [], [0, 0, 0]
    for k, (a, b, r, _) in enumerate(HILLS):
        rng = np.random.default_rng(k)
        ph, walks = rng.uniform(0, 6.28, 3), rng.uniform(0, 6.28, 2)
        for i in range(44):
            R = 0.9 + 1.75 * i
            q = np.linspace(0, 2 * np.pi, int(2 * np.pi * R / 0.42) + 9)
            rr = R * (1 + 0.12 * np.cos(2 * q + ph[0]) + 0.06 * np.cos(3 * q + ph[1]) + 0.035 * np.cos(5 * q + ph[2]))
            x, y = a + rr * np.cos(q), b + rr * np.sin(q)
            own = (np.hypot(x[:, None] - A[:, 0], y[:, None] - A[:, 1]) / A[:, 2]).argmin(1) == k
            ok = own & (x > x0 + 1) & (x < x1 - 1) & (y > y0 + 1) & (y < y1 - 1)
            if not ok.any():
                continue
            z = w.height(x, y)
            ok &= (z > CLOUD + 1.2) & ~shapely.contains_xy(no, x, y)
            slope = np.hypot(w.height(x + 0.5, y) - w.height(x - 0.5, y), w.height(x, y + 0.5) - w.height(x, y - 0.5))
            ok &= slope < 1.1
            for g in walks:
                ok &= np.abs((q - g + np.pi) % (2 * np.pi) - np.pi) * rr > 0.55
            far = shapely.distance(shapely.points(x, y), lanes)
            level = np.where(far < 3.4, 0, np.where(far < 8.5, 1, 2))
            run = np.flatnonzero(np.diff(np.r_[0, ok.astype(int), 0]))
            for s, e in zip(run[::2], run[1::2]):
                if e - s < 5:
                    continue
                cut = [s] + [j for j in range(s + 1, e) if level[j] != level[j - 1]] + [e]
                # 太短的一段併到隔壁
                keep = [cut[0]]
                for c in cut[1:-1]:
                    if c - keep[-1] >= 6 and e - c >= 6:
                        keep.append(c)
                keep.append(e)
                for c, d in zip(keep[:-1], keep[1:]):
                    d2 = min(d + 1, e)
                    path = np.column_stack([x[c:d2], y[c:d2], z[c:d2] - 0.05])
                    if len(path) < 4:
                        continue
                    lv = int(np.median(level[c:d2]))
                    leaf, step, sides, size = ((150, 0.45, 9, 0.18), (34, 0.72, 7, 0.27), (0, 1.35, 5, 0.2))[lv]
                    long = float(np.linalg.norm(np.diff(path, axis=0), axis=1).sum())
                    total[lv] += long
                    out.append(m.hedge(path, 0.82, 0.60, int(k * 97 + i * 7 + c), m.TEA[(k + i // 5) % 3], leaf, (c == s, d == e), size, step, sides))
    print('    茶樹', [round(t) for t in total], '公尺，面', sum(len(g.f) for g in out))
    w.add(*out)


def village(w):
    """茶屋、曬茶的竹匾、涼亭"""
    x, y, yaw = -1.5, 25.0, 0.35
    z = float(ground(x, y)) + 0.2
    g = town.house(7.0, 4.8, (2.6, 2.2), seed=71, color='#e2d6bd', foot=1.6, front='LSDL', sign='晨霧茶屋', tall='茶', mid='deck', roof='hipped', lit=0.35)
    w.place(g, x, y, yaw, z=z, pad=4.6)
    w.body((x, y, z), yaw, 7.1, 4.9, 5.0, 1.3)
    x2, y2 = 6.2, 28.6
    z2 = float(ground(x2, y2)) + 0.2
    w.place(town.house(4.6, 3.8, (2.5,), seed=73, color='#cbb48c', foot=1.6, front='LDS', cloth='#3f6a4a', lit=0.3), x2, y2, 0.1, z=z2, pad=3.4)
    w.body((x2, y2, z2), 0.1, 4.7, 3.9, 2.8, 1.1)
    c, s = np.cos(yaw), np.sin(yaw)
    for i, (u, v) in enumerate(((-3.0, -5.2), (0.4, -5.9), (3.7, -5.4), (-1.4, -8.6), (2.2, -8.9))):
        w.racks.append((x + u * c - v * s, y + u * s + v * c, i))
    for px, py, seed in ((20.5, 11.5, 1), (-20.5, 24.0, 2)):
        w.place(town.pavilion(1.8, 2.5, seed=seed, lit=False), px, py, 0.3, z=float(ground(px, py)) + 0.1, pad=2.7)
        w.body((px, py, float(ground(px, py))), 0.3, 2.6, 2.6, 2.5, 0.9)


def rack(seed=0):
    """曬茶的架子：四根竹腳，上面一個大竹匾"""
    g = [m.tray(1.05, 0.08, seed, tea=True).move(0, 0, 0.92)]
    for i in range(4):
        a = np.pi / 4 + i * np.pi / 2
        g.append(m.cane(np.array([(np.cos(a) * 0.70, np.sin(a) * 0.70, -0.5), (np.cos(a) * 0.62, np.sin(a) * 0.62, 0.90)]), 0.04, m.CANE2, seed * 5 + i))
    p = np.random.default_rng(seed).normal(0, 0.42, (150, 2))
    p = p[np.hypot(p[:, 0], p[:, 1]) < 0.92]
    g.append(m.leaves(np.column_stack([p, 0.92 + 0.02 + 0 * p[:, 0]]), np.tile(Z, (len(p), 1)), 0.13, '#5f7a3a', seed, 0.0))
    return join(g).on_vertices()


def sea(w):
    """雲海和冒出來的石峰"""
    def keep(p):
        (x0, y0), (x1, y1) = w.size
        inside = (p[:, 0] > x0) & (p[:, 0] < x1) & (p[:, 1] > y0) & (p[:, 1] < y1)
        z = np.full(len(p), -99.0)
        z[inside] = w.height(p[inside, 0], p[inside, 1])
        return z < p[:, 2] + 0.6
    w.add(m.clouds(z=CLOUD, seed=3, keep=keep))
    # 山溝裡也有雲流進來
    p, f, d = rig.sheet(GORGE.buffer(6.5).intersection(rect(27, -40, 62.5, 10)), 0.0, 0.9)
    k = kit.N0(p * [1, 1, 0], 0.17, 3)
    p[:, 2] = -5.6 + 1.5 * np.abs(k) + 0.6 * kit.N0(p * [1, 1, 0], 0.5, 2) - 0.8 * smooth(40, 60, p[:, 0])
    c = kit.Part(p, f, np.tile(Z, (len(p), 1)), p[:, :2] * 0.03, 'snow', V(1.08, 1.05, 1.02))
    t = p[np.asarray(c.f)[:, :3]]
    nn = np.zeros((len(p), 3))
    e = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    for j in range(np.asarray(c.f).shape[1]):
        np.add.at(nn, np.asarray(c.f)[:, j], e)
    c.n = unit(nn * np.sign(nn[:, 2:3] + 1e-9))
    w.add(c.on_vertices())
    for i, (a, d, r, high) in enumerate(((95, 118, 15, 40), (72, 150, 20, 62), (112, 165, 22, 74), (48, 132, 14, 36), (20, 170, 19, 50), (-12, 140, 12, 28), (-38, 190, 20, 44), (140, 128, 15, 42), (165, 175, 21, 58), (198, 150, 14, 32), (232, 200, 20, 40), (268, 230, 18, 34), (300, 215, 22, 46),
                                         (84, 260, 34, 110), (125, 290, 38, 120), (55, 300, 36, 100), (30, 330, 40, 96), (0, 320, 34, 78), (152, 340, 40, 104), (-60, 330, 36, 70), (212, 330, 38, 76), (250, 350, 36, 66))):
        q = np.radians(a)
        w.add(m.peak(r, high, i + 1, d < 200).move(np.cos(q) * d, np.sin(q) * d, CLOUD - 1.5))


def cliffs(w):
    """瀑布兩旁的石壁"""
    for F, fall, lo, hi in w.cliffs:
        g = []
        for i, (u, v, s, h_) in enumerate(((-3.3, fall - 0.2, 1.5, 0.9), (3.4, fall - 0.1, 1.6, 0.95), (-4.9, fall - 0.6, 1.7, 0.75), (5.1, fall - 0.4, 1.8, 0.7), (-2.7, fall - 0.9, 0.8, 0.35), (2.8, fall - 1.0, 0.9, 0.3), (-6.6, fall - 1.4, 1.6, 0.5), (6.8, fall - 1.2, 1.7, 0.45))):
            k = rock((s, s * 0.8, (hi - lo) * h_ * 0.72), 80 + i, 2, 26, layer='cliff', tint='#fff2dc', snow=0)
            k.tint = k.tint * 1.45
            k = k.dust(0.35, 0.75, 1.0, i, 'grass').on_vertices()
            g.append(F.put(k, u, v, lo + (hi - lo) * h_ * 0.42, i * 0.9))
        # 瀑布後面的石壁
        t, x = np.linspace(0, 1, 9), np.linspace(-1, 1, 17)
        p = np.array([[(e * 2.9, fall + 0.18 + 0.30 * kit.N0(V(e * 3, q * 4, 1.5), 0.9, 2) - 0.25 * q, hi - 0.06 - (hi - lo + 0.5) * q) for e in x] for q in t])
        k = surface(p, 'cliff', tint=0.85)
        if k.n[:, 1].mean() > 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        g.append(F.put(k.on_vertices()))
        w.add(*g)


def plants(w):
    """樹、竹林、草、石頭"""
    rng = np.random.default_rng(4)
    w.kinds = {'tree0': town.tree(5.6, 1, '#6f9350'), 'tree1': town.tree(5.0, 4, '#7d9a4a'), 'tung': town.tree(4.8, 23, V(1.72, 1.62, 1.42), 1.05, 7), 'sakura': town.tree(4.6, 31, V(1.80, 0.98, 1.10), 1.15, 8), 'pine': town.tree(6.6, 9, '#4f7a48', 1.25, 9), 'bamboo': town.bamboo(7.0, 8, 3), 'bamboo2': town.bamboo(6.2, 9, 12)}
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    base = [Point(x, y).buffer(r + 0.8) for x, y, r, _ in w.pads] + [s.buffer(0.5) for s, _ in w.paths] + [Point(x, y).buffer(1.3) for _, x, y, _ in w.stood] + [Point(x, y).buffer(1.6) for x, y, *_ in w.shades]
    air = shapely.unary_union([LineString(kit.spline(np.array(h.fly), step=0.5)[:, :2]).buffer(2.6) for h in w.holes])
    no = shapely.unary_union([lanes.buffer(2.6), *[p.buffer(1.2) for p in w.pools], *base, air])
    shapely.prepare(no), shapely.prepare(lanes)
    (x0, y0), (x1, y1) = w.size
    at, trees = [], []

    def put(kind, x, y, s, gap=1.5):
        z = float(w.height(x, y))
        if no.contains(Point(x, y)) or z < CLOUD + 2 or any((x - a) ** 2 + (y - b) ** 2 < (gap * (s + q)) ** 2 for a, b, q in at):
            return
        at.append((x, y, s))
        trees.append([kind, x, y, z - 0.12, rng.uniform(0, 6.28), s])
    # 竹林圍著第 13 洞
    for _ in range(700):
        q = w.grove.interpolate(rng.uniform(0, 1), normalized=True)
        a, d = rng.uniform(0, 6.28), rng.uniform(2.6, 9.0)
        put(('bamboo', 'bamboo2')[int(rng.integers(2))], q.x + np.cos(a) * d, q.y + np.sin(a) * d, rng.uniform(0.75, 1.15), 0.95)
    for x, y, s, k in ((38.0, -21.5, 1.25, 'pine'), (15.0, -27.0, 1.1, 'sakura'), (-24.5, -26.0, 1.0, 'tung'), (-27.0, 14.5, 1.15, 'sakura'), (-49.0, 10.0, 1.1, 'pine'), (-47.0, 24.0, 1.0, 'tung'), (9.0, 21.5, 1.0, 'sakura'), (-11.0, 30.5, 1.15, 'pine'), (55.0, -4.0, 1.0, 'pine'), (36.5, 5.0, 1.0, 'tung'), (17.5, -45.0, 0.9, 'sakura'), (-31.5, -8.0, 0.9, 'sakura'), (52.5, -33.0, 0.95, 'tung')):
        put(k, x, y, s)
    for _ in range(2500):
        x, y = rng.uniform(x0 + 3, x1 - 3), rng.uniform(y0 + 3, y1 - 3)
        if kit.N0(V(x + 31, y - 7), 0.05, 2) < 0.30:
            continue
        put(('tree0', 'tree1', 'tung', 'sakura', 'tree0')[int(rng.integers(5))], x, y, rng.uniform(0.6, 1.1), 2.1)
        if len(at) > 150:
            break
    w.trees = trees
    near = lanes.buffer(7)
    tight = [lanes.buffer(0.8), *[p.buffer(0.1) for p in w.pools], *[Point(x, y).buffer(r - 0.4) for x, y, r, _ in w.pads], *[s.buffer(-0.2) for s, _ in w.paths], *[Point(t[1], t[2]).buffer(0.7) for t in trees], *[Point(x, y).buffer(0.8) for _, x, y, _ in w.stood]]
    keep = shapely.unary_union(tight)
    rig.scatter(w, [rock((0.8, 0.65, 0.55), i, 1, 9, snow=0).dust(0.7, 0.6, 1.0, i, 'grass').on_vertices() for i in range(6)], 70, keep, 11, (0.35, 1.3), near, -0.1, 0.12)
    rig.scatter(w, [town.tuft(0.36, i, '#8fae58') for i in range(5)], 420, keep, 12, (0.6, 1.4), near, -0.25, 0.02)
    rig.scatter(w, [town.fern(0.5, i) for i in range(4)], 70, keep, 13, (0.7, 1.4), near, -0.1, 0.02)
    # 溪邊的石頭
    shore = shapely.unary_union([p.buffer(1.4) for p in w.pools]).difference(shapely.unary_union([p.buffer(-0.15) for p in w.pools]))
    if not shore.is_empty:
        rig.scatter(w, [rock((0.75, 0.6, 0.5), i + 9, 1, 10, snow=0).dust(0.5, 0.45, 1.0, i, 'grass').on_vertices() for i in range(5)], 130, shapely.unary_union([lanes.buffer(0.55), *tight[len(w.pools) + 1:]]), 15, (0.4, 1.25), shore, -0.5, 0.12)


HOLES = [h1, h2, h3, h4, h5]


def dawn():
    """清晨的天光：頭上淡藍、天邊暖白"""
    import stage
    sky = stage.sky((0.30, 0.42, 0.62), (1.0, 0.86, 0.70), 0.95)
    r = next(n for n in sky.node_tree.nodes if n.type == 'VALTORGB').color_ramp
    r.elements[1].position = 0.60
    e = r.elements.new(0.18)
    e.color = (0.80, 0.78, 0.76, 1)
    return sky


def build(pick=None):
    w = World('terrace', ground, SIZE)
    w.snowy, w.cover, w.rough, w.moss = False, 'grass', 0.22, 0.5
    w.tune = dict(cover=(0.40, 0.50, 0.24))
    w.pools, w.stood, w.stalks, w.poles, w.shades, w.cradles, w.racks, w.cliffs, w.pits_low = [], [], [], [], [], [], [], [], []
    w.grove, w.brook = LineString([(90, 90), (91, 91)]), Polygon()
    bare = lambda *a, **k: None
    w.styles.update(
        slab=functools.partial(curbs.stone, tint=ROCK, high=0.26, thick=0.34, snow=0, lo=0.7, hi=1.4), stone=functools.partial(curbs.stone, tint=ROCK, snow=0), pebble=functools.partial(curbs.stone, tint=ROCK, high=0.20, thick=0.26, skirt=0.5, snow=0, lo=0.25, hi=0.5),
        rocks=functools.partial(curbs.stone, tint=ROCK, high=0.34, thick=0.44, skirt=0.6, snow=0, lo=0.35, hi=0.9), low=functools.partial(curbs.stone, tint=ROCK, high=0.06, thick=0.30, skirt=0.5, snow=0, lo=0.4, hi=0.9, cap=None),
        brink=functools.partial(curbs.stone, tint=ROCK, high=-0.012, thick=0.44, skirt=0.66, snow=0, lo=0.5, hi=1.0, cap=None), tea=tea_wall, board=board_side, bam=bam_rail, peg=peg_rail, bare=bare,
        frame=functools.partial(curbs.timber, high=0.26, thick=0.24, skirt=0.45, snow=0, base='#8d5232', lo=2.4, hi=4.6), lip=functools.partial(curbs.timber, high=0.10, thick=0.10, skirt=0.14, snow=0, base='#9a3b26'))
    w.sun = dict(toward=SUN, power=4.1, color=(1.0, 0.82, 0.56), angle=1.4)
    w.sun_flat = unit(V(*SUN))[2]
    w.sky_light = dawn
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    village(w)
    for h in w.holes:
        h.finish(w.styles)
    line = lambda q, r: LineString(q).buffer(r)
    w.paths += [(line([(-1, 18), (-3, 21)], 1.6), 0.9), (line([(-1, 19), (6, 17), (14, 14), (20, 11)], 1.0), 0.9), (line([(-2, 19), (-10, 21), (-20, 24), (-29, 22)], 1.0), 0.9), (line([(20, 11), (30, 14), (33, 18)], 1.0), 0.9), (line([(-1, 19), (-3, 8), (-1, -6), (-2, -18)], 0.9), 0.85), (line([(-3, 8), (-14, -3), (-30, -14), (-34, -18)], 0.9), 0.85), (line([(-1, -6), (12, -10), (18, -22), (19, -36)], 0.9), 0.85)]
    w.solve()
    w.settle()
    foot = lambda x, y: float(w.height(x, y))
    for o, yaw, r in w.cradles:
        w.add(m.cradle(o, yaw, foot, r))
    for i, (o, top) in enumerate(w.poles):
        w.add(m.cane(np.array([(o[0], o[1], top), (o[0], o[1], foot(o[0], o[1]) - 0.5)]), 0.07, m.CANE2, i).on_vertices())
    for i, (o, high) in enumerate(w.stalks):
        w.add(join([m.cane(np.array([o - Z * 0.2, o + Z * high]), 0.085, '#8fae58', i), crown_of(o, high, i)]).on_vertices())
    for x, y, s, tint, lean in w.shades:
        g = join([town.umbrella(1.5, tint, 3, 20, 0.34, False).move(0, 0, 2.3), m.cane(np.array([(0, 0, -0.5), (0, 0, 2.75)]), 0.05, m.CANE, 2)]).scale(s).turn(lean * 0.5, 0)
        w.add(g.put((x, y, foot(x, y)), lean * 4).on_vertices())
    for x, y, i in w.racks:
        w.add(rack(i).put((x, y, foot(x, y)), i * 1.3))
    for part, x, y, yaw in w.stood:
        w.add(part.copy().put((x, y, foot(x, y) - 0.03), yaw))
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = (pick[i] if pick else i + 1) + 9
        z = at[2] if getattr(h, 'sign_deck', False) else foot(at[0], at[1]) + 0.05
        w.add(rig.tee_sign(n, h.name, h.par, base='#b08a62', plate='#2f5a3c', snow=False).put((at[0], at[1], z), h.yaw + yaw))
    cliffs(w)
    sea(w)
    plants(w)
    tea(w)
    # 山溝裡和池塘上的薄霧
    mist = dict(color=('#f4f1ea',), fall=0.0)
    rig.puff(w, V(47, -15.4, -2.6), 'Smoke', (-0.35, 0.05, 0.05), (9, 2.4, 0.8), 0.12, 5.5, 13.0, rate=1.6, alpha=0.20, power=1.0, **mist)
    rig.puff(w, V(-38, 9, 7.2), 'Smoke', (0.12, -0.10, 0.03), (4, 5, 0.3), 0.10, 3.2, 10.0, rate=0.9, alpha=0.10, power=1.0, **mist)
    rig.puff(w, V(20, 30, 11.0), 'Smoke', (0.16, 0.05, 0.02), (9, 7, 0.4), 0.10, 4.0, 12.0, rate=1.2, alpha=0.11, power=1.0, **mist)
    return w


def crown_of(o, high, seed):
    """球道中間那幾根竹子的葉子：只長在上面"""
    g = town.bamboo(high * 1.02, 1, 40 + seed)
    top = g.p[g.f].mean(1)[:, 2] > high * 0.45
    return g.only(top).move(*o)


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
