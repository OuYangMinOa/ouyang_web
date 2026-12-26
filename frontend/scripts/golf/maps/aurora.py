"""極光嶺：夜裡的雪山，天上有極光。霜嶺村的後半場（10～14 洞），比前九洞難一點。

  北（+y）
                          13 雪橇道（從東北的山頂下來）
     冰屋營地    14 雪怪
  11 水晶洞
                （結冰的湖）      12 風車
          10 冰裂谷
"""
import functools
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import scale, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import aurora_models as m
import curbs
import kit
import lane
import rig
import village as v
from kit import V, beam, box, hexa, join, lathe, pillow, rock, smooth, tube, unit
from lane import Hole, gutter_section, pipe_section
from rig import Frame, pad, turn_to
from world import World

TURF = '#aedba9'
Z = V(0, 0, 1)
MOON = (0.52, -0.60, 0.61)
LAKE = -1.4
SHORE = kit.spline(np.array([(-17, -13, 0), (-13, -5.5, 0), (-3, -3.5, 0), (7, -4.5, 0), (16, -6.5, 0), (20, -13, 0), (15, -20, 0), (6, -23, 0), (-4, -24.5, 0), (-13, -21, 0), (-17, -13, 0)], float), step=0.8)[:, :2]
POND = Polygon(SHORE).buffer(0)
RIDGE = LineString([(37, -30), (37, -18), (37, -4), (36, 4)])


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    p = np.stack([x, y], -1)
    q = shapely.points(x, y)
    bump = lambda a, b, r, h: h * np.exp(-((x - a) ** 2 + (y - b) ** 2) / r**2)
    z = 0.5 + 0.9 * kit.N0(p, 0.045, 3) * smooth(10, 36, np.hypot(x, y)) + 7.0 * smooth(40, 84, y) + 4.0 * smooth(44, 74, -x)
    z = z + 4.4 * np.exp(-((shapely.distance(q, RIDGE) / 9.5) ** 2)) + 13.0 * smooth(0, 1, 1 - np.hypot(x - 60, y - 58) / 46)
    z = z + 4.6 * np.exp(-((((x + 41) / 15) ** 2 + ((y + 15) / 17) ** 2) ** 2)) + bump(-8, -64, 13, 2.6)
    d = np.where(shapely.contains_xy(POND, x, y), -1, 1) * shapely.distance(q, POND.exterior)
    return LAKE - 0.8 + (z - LAKE + 0.8) * smooth(-1.6, 5.5, d + 0.9 * kit.N0(p, 0.2, 2))


# ── 10 冰裂谷 ──
def h1(w):
    """冰川裂開了：飛過去，或走右邊的吊橋"""
    h = Hole(w, '冰裂谷', 4, TURF)
    F = Frame(-27, -57, 0.9, -0.16)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 4.4)]), ((0, 3.0), (1, 3.2)), left='ice', right='ice')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='ice')
    lip = lambda u, q: 0.50 * np.clip((q - 7.4) / 2.6, 0, 1) ** 1.6
    side = h.strip(F.pts([(3.5, 6.4), (4.7, 6.7), (5.9, 7.7), (6.3, 9.0, -0.02)]), ((0, 2.0), (1, 1.36)), left='ice', right='ice')
    front = lambda x, y: 'cliff' if F.back(x, y)[1] > 9.9 else 'ice'
    h.patch(F.ring([(-1.6, 4.4), (1.6, 4.4), (2.9, 4.9), (3.5, 5.4), (3.5, 7.4), (2.4, 7.7), (1.25, 8.3), (1.25, 10.0), (-1.25, 10.0), (-1.25, 8.3), (-1.7, 7.4)]), F.height(lip), gates=[a.end, side.start], edge=front, fillet=0, grid=0.4)
    w.bare.append(F.ring([(-2.2, 7.4), (2.2, 7.4), (2.2, 10.2), (-2.2, 10.2)]))
    # 裂縫、中間的冰柱
    crack = [(-16, 13.4), (-11, 11.8), (-6, 10.7), (-1.6, 9.92), (1.6, 9.92), (4.5, 9.5), (7.5, 9.3), (11, 8.4), (15.5, 7.4), (18, 9.8), (12.5, 14.8), (9.4, 17.4), (6.3, 18.1), (3.5, 19.6), (0.6, 21.6), (-2.2, 22.5), (-5, 22.4), (-8, 20.2), (-12, 17.6), (-17.4, 15.4)]
    crack = F.shape(Polygon(kit.spline(np.array([(*q, 0) for q in [*crack, crack[0]]], float), step=0.7)[:-1, :2]).buffer(0))
    keep = F.ring([(-1.25, 8), (1.25, 8), (1.25, 9.95), (-1.25, 9.95)])          # 跳台底下是實心的
    crack = crack.difference(keep)
    crack = max(getattr(crack, 'geoms', [crack]), key=lambda q: q.area)
    isle = F.disc(-0.2, 15.9, 2.75, 14)
    w.pits.append((crack, F.o[2] - 11.5))
    w.cracks.append((crack, isle, F.o[2] - 0.37))
    # 冰柱頂上：後面和右邊是雪堆，飛過來不會彈走。左後方一條沒有護欄的冰橋直直通到果嶺，打歪就掉下去
    span = h.strip(F.pts([(-1.51, 18.17, -0.05), (-2.1, 19.2, 0.03), (-2.95, 20.66, 0.12), (-3.9, 22.3, 0.13)]), ((0, 1.5), (0.22, 1.05), (0.8, 1.05), (1, 1.6)), 'ice', section=lambda a, t: gutter_section(a, 0.0, 0.4, 3), left='bare', right='bare', ground=False, snow=0.15, under=('ice', 0.55))
    dish = lambda u, q: -0.34 + 0.045 * ((u + 0.2) ** 2 + (q - 15.9) ** 2)

    def rim(x, y):
        u, q = F.back(x, y)
        a = np.degrees(np.arctan2(u + 0.2, q - 15.9))          # 0 是正後方、90 是右邊
        return 'lip' if abs(a) > 128 else 'brow'
    h.patch(isle.buffer(-0.12), F.height(dish), gates=[span.start], edge=rim, fillet=0, grid=0.45, ground=False)
    # 吊橋
    rope = h.strip(F.pts([(6.4, 10.6, -0.16), (6.4, 13.6, -0.42), (6.35, 16.6, -0.16), (6.3, 18.3, 0.0)]), 1.36, 'wood', after=side, look='none', left='rope', right='rope', ground=False, snow=0)
    rig.planks(h, rope, '#b79a7c', 0.24, 0.10, 0.06, 0.03, 4)
    way = h.strip(F.pts([(5.7, 20.4, 0.04), (3.4, 23.0, 0.08), (0.2, 25.0, 0.14), (-2.4, 25.7, 0.17)]), ((0, 1.36), (0.2, 1.9), (1, 1.9)), after=rope, bank=((0, 0), (0.4, 6), (1, 0)), left='ice', right='ice')
    tilt = lambda u, q: 0.18 + 0.030 * (q - 25.6) + 0.05 * smooth(0.5, 2.6, np.hypot(u + 6.2, q - 25.6))
    h.patch(F.disc(-6.0, 25.9, 3.4).union(F.ring([(-4.59, 21.9), (-3.21, 22.7), (-2.5, 24.7), (-2.5, 26.7), (-5, 28), (-7, 24)])), F.height(tilt), gates=[span.end, way.end], cup=tuple(F(-7.5, 27.0)[:2]), grid=0.6, fillet=0.6, edge='ice')
    # 掉進裂縫
    h.zones.append(dict(kind='kill', shape='box', at=F(0, 15, -6.2), half=(18, 9, 3.2), yaw=F.yaw))
    for s in (-1, 1):
        w.add(F.put(m.cluster(1.5, 7, m.CYAN, 3 + s, 0.5, m.VIOLET), s * 2.35, 9.2, -0.15, 0.6 * s))
        rig.hull(h.solid, F.put(rock((0.55, 0.5, 0.8), 3 + s, 1, 6), s * 2.35, 9.2, 0.1).p, 'curb', 30)
        w.lamps.append((F(s * 2.2, 9.6, 1.2), (0.36, 0.86, 1.0), 16, 0.25))
    w.add(F.put(gate(), 0, 3.0, 0.0))
    # 冰橋盡頭兩邊的小水晶，蓋住橋和果嶺邊石中間的縫
    sprout(w, F, 61, ((-2.84, 22.34, -0.42, 1.10, 0.14, m.VIOLET), (-2.96, 22.60, -0.30, 0.72, 0.13, m.CYAN), (-2.62, 22.16, -0.46, 0.62, 0.10, m.VIOLET), (-2.52, 22.42, -0.40, 0.50, 0.09, m.CYAN)),
           ((-3.03, 22.54, -0.13, 0.27), (-2.66, 22.30, -0.44, 0.20)))
    sprout(w, F, 71, ((-4.92, 21.72, -0.45, 0.85, 0.11, m.CYAN), (-5.16, 21.62, -0.45, 0.60, 0.09, m.VIOLET), (-5.02, 21.42, -0.52, 0.48, 0.08, m.CYAN)), ((-4.86, 21.80, -0.40, 0.17),))
    for u, q, s, t in ((-9.6, 21.8, 2.2, m.CYAN), (9.8, 19.6, 1.8, m.VIOLET), (-9.6, 11.0, 1.7, m.VIOLET), (10.4, 7.4, 1.3, m.CYAN)):
        w.stood.append((m.cluster(s, 8, t, int(abs(u) * 7), 0.55, m.ROSE), *F(u, q)[:2], u))
        w.glows.append((*F(u, q)[:2], s * 0.8 + 0.5, (0.45, 0.72, 1.0), 14 * s))
    h.guide = [h.tee, F(0, 6.4), F(0, 9.9, 0.4), F(-0.2, 14.4, -0.1), F(-0.7, 16.8, -0.2), F(-1.6, 18.3, 0.0), F(-2.95, 20.66, 0.14), F(-4.1, 22.7, 0.14), h.cup]
    h.fly = [F(3.5, -8, 4.6), F(10.5, 2, 5.4), F(12.5, 13, 4.2), F(6.5, 24.5, 3.8), F(-3.0, 19.5, 3.2)]
    w.balls += [tuple(F(u, q)[:2]) for u, q in [(2.5, 0.4), (2.7, 3.2), (5.6, 4.8), (7.9, 21.6), (-1.2, 28.4)]]
    h.sign = F(-2.5, 0.2), 0.35
    return h


def sprout(w, F, seed, crystals, ice):
    """一根一根指定位置的水晶（u, v, 底, 高, 粗, 顏色）和碎冰（u, v, 高, 大小），用來塞住邊石接頭的縫"""
    rng = np.random.default_rng(seed)
    for i, (u, q, z, high, r, tint) in enumerate(crystals):
        w.add(F.put(m.crystal(high, r, tint, seed + i, bright=rng.uniform(0.85, 1.1)).turn(rng.uniform(-0.12, 0.12), 0).turn(rng.uniform(-0.12, 0.12), 1).on_vertices(), u, q, z, rng.uniform(0, 6)))
    for i, (u, q, z, r) in enumerate(ice):
        w.add(F.put(rock((r, r, r * 0.8), seed + i, 1, 8, 'ice', '#d8f2fa', 0.4).on_vertices(), u, q, z, rng.uniform(0, 6)))


def gate():
    """球道上方的冰拱門，掛著「極光嶺」的木牌"""
    g = [m.ice_arch(5.0, 3.5, 0.62, 0.8, 4)]
    g += [box((-1.15, -0.62, 2.35), (1.15, -0.54, 2.95), 'wood', hexa('#d8b98c'), 0.014), box((-1.09, -0.635, 2.40), (1.09, -0.60, 2.90), 'clay', hexa('#1d3a5c'), 0.008)]
    g += [rig.letters('極光嶺', 0.40, tint='#e9f6ff', bold=0.012).move(0, -0.648, 2.65), pillow((-1.2, -0.58, 2.95), (1.2, -0.58, 2.95), 0.16, 0.09, 3)]
    g += [beam((x, -0.58, 2.9), (x * 0.9, -0.42, 3.25), 0.03, 0.03, 1.0, layer='metal') for x in (-0.9, 0.9)]
    for s in (-1, 1):
        g.append(v.lantern(1.0, 1.1).move(s * 1.75, -0.50, 2.25))
    return join(g).on_vertices()


# ── 11 水晶洞 ──
TILT = np.radians(47.2)          # 反彈和摩擦的損失算進去，球打在這個角度的冰面上剛好轉 90 度


def h2(w):
    """冰面像鏡子：一桿打直，球會自己轉三個彎；小心會合起來的冰顎，和洞口前面滑來滑去的冰壺"""
    h = Hole(w, '水晶洞', 3, TURF)
    F = Frame(-47, -26, 1.2, 0.0)
    h.tee = F(0, 0)
    turf = h.strip(F.pts([(0, 1.1), (0, 3.2)]), 2.4, left='ice', right='ice')
    pad(h, F, 0, 0, 2.8, 2.2, [turf.start], edge='ice')
    PALE = '#f0fcff'
    one = h.strip(F.pts([(0, 5.2), (0, 7.2)]), 2.4, 'ice', after=turf, left='ice', right='ice', snow=0.35, tint=PALE)
    two = h.strip(F.pts([(1.3, 8.6), (4.4, 8.6), (7.4, 8.6)]), 2.4, 'ice', left='ice', right='ice', snow=0.35, tint=PALE)
    three = h.strip(F.pts([(8.6, 9.9), (8.6, 13.0), (8.6, 15.6)]), 2.4, 'ice', left='rime', right='ice', snow=0.25, tint=PALE)
    four = h.strip(F.pts([(7.3, 16.8), (6.5, 16.8, 0.03), (5.5, 16.8, 0.36), (4.7, 16.8, 0.46)]), 2.4, 'ice', left='rime', right='ice', snow=0.25, tint=PALE)
    along, up = np.sin(TILT), np.cos(TILT)
    # 三個轉角：每一個都有一面平平的大冰鏡
    line = lambda p, d: lambda x, y: abs((np.array(F.back(x, y)) - p) @ np.array([-d[1], d[0]])) < 0.05
    corners = []
    for c, d, box_, gates in (((-0.068, 8.673), (along, up), [(-1.2, 7.2), (1.2, 7.2), (1.3, 7.4), (1.3, 9.8)], [one.end, two.start]),
                              ((8.673, 8.532), (up, along), [(7.4, 9.8), (7.4, 7.4)], [two.end, three.start]),
                              ((8.668, 16.873), (-along, up), [(7.4, 15.6), (9.8, 15.6)], [three.end, four.start])):
        c, d = np.array(c), np.array(d)
        corners.append((c, d))
        on = line(c, d)
        if len(corners) == 1:
            ring = [*box_, tuple(c + d * (9.8 - c[1]) / d[1]), tuple(c + d * (-1.2 - c[0]) / d[0])]
        elif len(corners) == 2:
            ring = [*box_, tuple(c + d * (7.4 - c[1]) / d[1]), tuple(c + d * (9.8 - c[0]) / d[0]), (9.8, 9.9), (7.4, 9.9)]
        else:
            ring = [*box_, tuple(c + d * (9.8 - c[0]) / d[0]), tuple(c + d * (18.0 - c[1]) / d[1]), (7.3, 18.0), (7.3, 15.6)]
        h.patch(F.ring(ring), F.o[2], 'ice', gates=gates, edge=lambda x, y, on=on: 'mirror' if on(x, y) else 'ice', fillet=0, snow=0.2, reach=0.05, clear=0.3, tint=PALE)
    # 果嶺是冰壺場：洞口在靶心，剛好在球彈完三次的那條線上。看起來是冰，滾起來像光滑的石板，不然球要很久才停
    rink = F.disc(1.7, 17.0, 2.9).union(F.ring([(1.9, 15.6), (4.7, 15.6), (4.7, 18.0), (1.9, 18.0)])).buffer(0.5, quad_segs=6).buffer(-0.5, quad_segs=6)
    h.patch(rink, F.o[2] + 0.46, 'stone', gates=[four.end], cup=tuple(F(1.0, 16.8)[:2]), edge='ice', fillet=0, grid=0.6, look='none')
    house(h, F, rink, 1.0, 16.8, 0.46)
    # 中間的水池，一大叢水晶長在裡面
    pool = F.shape(Polygon([(1.6, 10.2), (7.25, 10.2), (7.25, 15.4), (4.9, 15.4), (4.4, 14.2), (2.6, 13.4), (0.8, 13.2), (0.4, 11.6)]).buffer(-0.3, join_style='round').buffer(0.3))
    h.patch(pool, F.o[2] - 0.55, 'water', edge=None, fillet=0, ground=0.8, tint='#1a86a6', snow=0)
    w.pools.append(pool)
    w.add(F.put(m.cluster(3.6, 11, m.CYAN, 21, 0.5, m.VIOLET), 3.6, 12.2, -0.7, 0.4))
    w.lamps += [(F(3.6, 11.2, 1.6), (0.30, 0.85, 1.0), 60, 0.5), (F(5.6, 13.6, 1.2), (0.62, 0.5, 1.0), 26, 0.4)]
    # 冰顎：兩塊冰從牆裡伸出來又縮回去
    T = 4.6
    for k, (c, d, ph) in enumerate((((4.4, 8.6), (0, 1), 0.0), ((8.6, 13.0), (1, 0), 0.55))):
        for s in (-1, 1):
            o = F(c[0] + d[0] * s * 1.22, c[1] + d[1] * s * 1.22)
            yaw = F.yaw + np.arctan2(d[1] * s, d[0] * s) - np.pi / 2          # 模型的 -y 朝球道中間
            part, solid = m.jaw(5 + k * 2 + (s > 0), (m.CYAN, m.VIOLET)[k])
            put = part.put(o, yaw)
            sld = lane.Solid()
            rig.hull(sld, solid @ kit.rot(yaw).T + o, 'curb', 60)
            to = F.way(-d[0] * s * 1.05, -d[1] * s * 1.05)
            h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=tuple(to), period=T, phase=ph, hold=0.26, solid=rig.pack(sld), show=[put], light=F(c[0], c[1], 1.3)))
    # 冰壺：兩顆在洞口前面滑來滑去，兩顆停在旁邊
    for u, q, way, ph, tint in ((2.45, 15.9, 1.8, 0.0, m.STONES[0]), (1.78, 17.7, -1.8, 0.25, m.STONES[1])):
        o = F(u, q, 0.46)
        sld = lane.Solid()
        rig.prism(sld, m.curling(tint)[1] + o, o[2] + 0.004, o[2] + 0.30, 'curb')
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=tuple(F.way(0, way)), period=4.4, phase=ph, hold=0.06, solid=rig.pack(sld), show=[m.curling(tint)[0].put(o, 1.1 + u)], light=o + Z * 1.1))
    for u, q, yaw, tint in ((-0.15, 18.35, 2.4, m.STONES[0]), (0.3, 15.35, 0.5, m.STONES[1])):
        part, ring = m.curling(tint)
        w.add(F.put(part, u, q, 0.46, yaw))
        rig.prism(h.solid, ring + F(u, q, 0.46), F.o[2] + 0.40, F.o[2] + 0.76, 'curb')
    # 果嶺的冰牆在入口左邊收尾，用水晶遮住斷面
    sprout(w, F, 81, ((4.84, 15.40, 0.22, 0.86, 0.13, m.CYAN), (4.92, 15.16, 0.10, 0.66, 0.11, m.VIOLET), (5.06, 15.36, 0.22, 0.42, 0.08, m.CYAN), (4.72, 15.12, 0.10, 0.95, 0.12, m.CYAN)),
           ((4.80, 15.46, 0.42, 0.20), (4.98, 15.30, 0.22, 0.17)))
    # 冰拱、牆邊的水晶
    for u, q, yaw, wide, high, seed in ((0, 5.6, 0, 5.4, 3.7, 1), (8.6, 11.1, 0, 5.6, 3.9, 2), (5.9, 16.8, np.pi / 2, 5.4, 3.6, 3)):
        w.add(F.put(m.ice_arch(wide, high, 0.75, 1.0, seed), u, q, 0, yaw))
    for i, (u, q, s, t, e) in enumerate(((-2.6, 9.4, 2.6, m.CYAN, m.VIOLET), (-2.5, 4.0, 1.5, m.VIOLET, m.CYAN), (2.7, 5.3, 1.9, m.ROSE, m.VIOLET), (11.0, 7.4, 2.7, m.VIOLET, m.ROSE), (11.3, 12.6, 1.7, m.CYAN, None), (10.8, 18.6, 2.6, m.CYAN, m.VIOLET),
                                         (4.6, 6.0, 1.3, m.CYAN, None), (-1.6, 19.6, 2.0, m.VIOLET, m.CYAN), (-2.2, 14.4, 1.5, m.CYAN, m.ROSE), (4.0, 20.4, 1.6, m.ROSE, m.VIOLET))):
        w.stood.append((m.cluster(s, 8, t, 40 + i, 0.55, e), *F(u, q)[:2], i * 1.3))
        w.glows.append((*F(u, q)[:2], s * 0.7 + 0.6, tuple(hexa(t) * 0.8 + 0.2), 14 * s))
    h.guide = [h.tee, F(0, 5.2), F(0.2, 8.4), F(4.4, 8.6), F(8.4, 8.8), F(8.6, 13), F(8.4, 16.6), F(4.9, 16.8, 0.46), h.cup]
    h.fly = [F(-4.0, -4.5, 5.4), F(1.5, 1.0, 7.6), F(13.5, 6.0, 7.4), F(13.5, 17.0, 6.2), F(5.0, 22.0, 4.6)]
    w.balls += [tuple(F(u, q)[:2]) for u, q in [(2.2, 0.4), (-0.6, 13.6), (4.4, 19.0)]]
    h.sign = F(-2.3, 0.0), 0.3
    return h


def house(h, F, rink, u, q, z):
    """冰壺場的地面：冰底下漆著藍、白、紅三圈和十字線"""
    at = Point(*F(u, q)[:2])
    disc = lambda r: at.buffer(r, quad_segs=24)
    cross = shapely.unary_union([F.shape(rect(u - 9, q - 0.02, u + 9, q + 0.02)), F.shape(rect(u - 0.02, q - 9, u + 0.02, q + 9))])
    inside = rink.difference(disc(lane.CUP_R))
    for shape, tint in ((inside.difference(disc(1.62)), '#e4f5fb'), (disc(1.62).difference(disc(1.12)), '#2f6fb0'), (disc(1.12).difference(disc(0.66)), '#f4fbff'), (disc(0.66), '#c8403a')):
        shape = shape.intersection(inside)
        for part, color in ((shape.difference(cross), tint), (shape.intersection(cross), '#39506a')):
            p, f, _ = rig.sheet(part, 0.0, 0.4, (0.1, 0.3) if color == tint else (9,), exact=True)
            p[:, 2] = F.o[2] + z
            t = p[f]
            if np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])[:, 2].sum() < 0:
                f = f[:, ::-1]
            g = kit.Part(p, f, np.tile(Z, (len(p), 1)), p[:, :2] / kit.REPEAT['ice'], 'ice', hexa(color))
            h.show.append(g.project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=1.4, fat=0.05))


# ── 12 風車 ──
def h3(w):
    """看準葉片的空檔鑽過風車，再等一陣順風飛過山溝"""
    h = Hole(w, '風車', 4, TURF)
    F = Frame(37, -40, 2.4, 0.0)
    top = 1.5
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1, 0), (0, 3.6, 0.12), (0, 7.2, 0.95), (0, 9.4, top)]), ((0, 2.8), (1, 2.8)))
    pad(h, F, 0, 0, 2.8, 2.2, [a.start])
    M = 16.6          # 風車的中心
    hall = h.strip(F.pts([(0, 13.2, top), (0, 16.4, top), (0, 19.0, top)]), 1.32, 'wood', left='hall', right='hall', snow=0, ground=0.3, tint='#c9a97c')
    yard = lambda x, y: 'stone'
    h.patch(F.ring([(-1.4, 9.4), (1.4, 9.4), (2.1, 10.0), (2.1, 12.4), (0.66, 13.2), (-0.66, 13.2), (-2.1, 12.4), (-2.1, 10.0)]), F.o[2] + top, gates=[a.end, hall.start], edge=yard, fillet=0.25)
    # 等風的地方：往前是上坡，停在坡上的球會滾回來
    run = lambda u, q: top + 0.02 + 0.60 * smooth(21.9, 26.6, q) ** 1.15 + 0.10 * np.clip(np.abs(u) - 0.7, 0, 2) ** 1.5 * (1 - smooth(23, 25, q))
    front = lambda x, y: 'cliff' if F.back(x, y)[1] > 26.5 else 'stone'
    h.patch(F.ring([(-0.66, 19.0), (0.66, 19.0), (1.7, 19.8), (1.7, 22.4), (1.25, 23.4), (1.25, 26.6), (-1.25, 26.6), (-1.25, 23.4), (-1.7, 22.4), (-1.7, 19.8)]), F.height(run), gates=[hall.end], edge=front, fillet=0.2, grid=0.4)
    gap = 26.6 + 2.5
    land = lambda u, q: top + 0.22 + 0.035 * (q - gap) + 0.04 * np.clip(np.hypot(u, q - 33.4) - 1.6, 0, 3) ** 1.4 + 0.26 * smooth(1.5, 0.5, np.hypot(u + 2.0, q - 34.8))          # 洞口在小丘頂上，太大力會滾過頭
    brow = lambda x, y: 'lip' if F.back(x, y)[1] < gap + 0.55 else 'bank' if F.back(x, y)[1] > 32.5 else 'stone'
    h.patch(F.ring([(-1.9, gap), (1.9, gap), (3.3, 31.4), (3.7, 34.0), (2.6, 36.8), (0, 37.8), (-2.8, 36.8), (-3.9, 34.2), (-3.3, 31.2)]), F.height(land), cup=tuple(F(-2.0, 34.8)[:2]), edge=brow, fillet=0.5, grid=0.4, ground=0.4)
    gully = F.shape(LineString([(-13, 27.0), (-5, 27.7), (0, 27.85), (5, 28.2), (13, 29.4)]).buffer(1.05))
    w.carve += [(gully.buffer(0.5), F.o[2] + top - 2.6), (gully.buffer(-0.2), F.o[2] + top - 3.4)]
    w.bare.append(F.ring([(-2, 23), (2, 23), (2, 27.4), (-2, 27.4)]))
    # 順風：一陣一陣從風車那邊吹過來。只推上坡那一段：停在平地上等風的球不會被吹走，不然還沒瞄準就飛了
    T, blow = 6.0, 0.34
    h.zones.append(dict(kind='push', shape='box', at=F(0, 26.05, top + 0.9), half=(2.0, 2.95, 1.4), yaw=F.yaw, push=tuple(F.way(0, 9.0, 6.0)), limit=8.0, period=T, phase=0.0, duty=blow))
    way = F.way(0, 1)
    rig.puff(w, F(0, 20.4, top + 0.75), 'Streak', way * 10.5, (2.0, 0.6, 0.7), 0.5, 1.5, 0.62, ('#ffffff', '#cfe8f6'), 0.9, 0.55, 0.0, 46, (T, 0.03, blow + 0.02))
    rig.puff(w, F(0, 20.6, top + 0.25), 'Smoke', way * 8.0 + V(0, 0, 0.5), (1.5, 0.5, 0.15), 0.7, 0.42, 0.9, ('#dcecf6',), 0.7, 0.30, 0.0, 24, (T, 0.03, blow + 0.02))
    for s in (-1, 1):
        at = F(s * 2.1, 25.4, top + 2.9)
        rig.post(w, at, at[2] + 0.1, 0.12)
        sock = m.windsock(s + 3)
        # 旗子平常垂著，風來了飄平
        d = F.way(0, 1)
        side = np.cross(Z, d)
        part = sock.copy().turn(np.pi / 2 * 0.86, 1).turn(F.yaw + np.pi / 2).move(*at)
        h.movers.append(dict(kind='swing', axis=tuple(side * -1.0), origin=at, period=T, phase=0.0, amount=1.32, hold=blow + 0.10, solid=tiny(at), show=[part], light=at + F.way(-s * 0.9, 0) + V(0, 0, 0.4)))
    # 風車
    hub = 6.17
    solid, show = m.sails(6.1, 1.10)
    ax = F(0, 13.72, top + hub)
    s = lane.Solid()
    s.add(np.concatenate(solid.p) @ kit.rot(F.yaw).T + ax, np.concatenate(solid.f), 'rail')
    h.movers.append(dict(kind='spin', axis=tuple(F.way(0, 1)), origin=ax, period=7.6, phase=0.0, solid=rig.pack(s), show=[show.put(ax, F.yaw)], light=F(2.6, 11.5, top + 4.0)))
    c = F(0, M, top)
    w.add(m.mill_tower(2.15, 1.40, 3).put(c, F.yaw))
    w.add(F.put(tube(np.array([(0, 13.7, hub), (0, M, hub + 0.02)]), 0.17, 14, 'wood', hexa('#7a675c')), 0, 0, top))
    mill_solid(h.solid, c, F.yaw)
    w.pad(*c[:2], 3.2, F.o[2] + top - 0.1)
    w.marks += [dict(kind='wheel', at=F(0, 14.4, top + 3.0), size=3.4)]
    w.lamps += [(F(0, M, top + 1.35), (1.0, 0.62, 0.30), 22, 0.12), (F(2.4, 11.6, top + 2.3), (1.0, 0.62, 0.30), 46, 0.15), (F(-2.4, 11.6, top + 2.3), (1.0, 0.62, 0.30), 46, 0.15)]
    w.add(F.put(v.lantern(1.0, 0.8), 0, M, top + 1.62))
    for s in (-1, 1):
        w.lit.append((*F(s * 3.0, 10.9)[:2], F.yaw + (0 if s < 0 else np.pi)))
    h.guide = [h.tee, F(0, 7.2, 0.95), F(0, 9.4, top), F(0, 11.4, top), F(0, 13.2, top), F(0, 19.0, top), F(0, 21.0, top), F(0, 26.4, top + 0.6), F(-0.3, 31.0, top + 0.3), h.cup]
    h.fly = [F(-7.5, -6.5, 4.6), F(-10.5, 5, 6.2), F(-9.0, 17, 7.4), F(-8.0, 27, 6.0), F(-4.5, 34, 4.6)]
    w.balls += [tuple(F(u, q)[:2]) for u, q in [(-2.2, 0.6), (-2.2, 5.6), (2.6, 21.2), (-2.6, 21.2), (4.6, 32.2)]]
    h.sign = F(2.4, 0.2), -0.35
    return h


def tiny(at):
    """沒有碰撞的機關：很小的一片，球碰不到"""
    s = lane.Solid()
    s.add(np.asarray(at, float) + V(0, 0, 1.2) + np.array([(0, 0, 0), (0.004, 0, 0), (0, 0.004, 0)]), [[0, 1, 2]], 'rail')
    return rig.pack(s)


def mill_solid(solid, c, yaw, R=2.15, half=0.70, high=9.0):
    """風車塔的碰撞：左右兩半加上門楣，中間留一條通道"""
    a = (np.arange(8) + 0.5) / 8 * 2 * np.pi - np.pi / 2
    r = (R + 0.06) / np.cos(np.pi / 8)
    ring = Polygon(np.column_stack([np.cos(a) * r, np.sin(a) * r]))
    for side in (rect(-9, -9, -half, 9), rect(half, -9, 9, 9)):
        q = np.array(ring.intersection(side).exterior.coords)[:-1]
        rig.prism(solid, np.column_stack([q, 0 * q[:, 0]]) @ kit.rot(yaw).T + c, c[2] - 1.2, c[2] + high, 'curb')
    rig.cube(solid, (-half - 0.02, -R, 1.55), (half + 0.02, R, high), 'curb', yaw, c)


# ── 13 雪橇道 ──
def h4(w):
    """坐雪橇的滑道：出發的力道決定飛多高，穿過左右搖的靶心就到後面；洞在頒獎台上，再推一桿上紅毯"""
    h = Hole(w, '雪橇道', 3, TURF)
    F = Frame(33.5, 29.0, 4.6, turn_to((33.5, 29.0), (27.0, 17.0)))
    r = 4.4
    turn = np.linspace(-2 * np.pi, 0, 26)
    drop = lambda k: 1.35 + 2.15 * (1 - k)
    ring = [(-r + r * np.cos(q), -11 + r * np.sin(q), drop((q + 2 * np.pi) / (2 * np.pi))) for q in turn]
    pts = [(9.6, -35.2, 9.1), (8.6, -32.8, 8.75), (6.6, -29.0, 7.7), (2.4, -25.2, 6.5), (-0.6, -21.4, 5.3), (-0.5, -16.6, 4.35), *ring, (0, -7.6, 0.62), (0, -4.4, 0.02), (0, -2.2, -0.14), (0, 0, 0.18)]
    high = ((0, 0.0), (0.06, 0.75), (0.16, 1.05), (0.81, 1.05), (0.89, 0.42), (1, 0.34))
    square = ((0, 0.0), (0.81, 0.0), (0.89, 1.0), (1, 1.0))

    def half(a, t):
        k, q = (float(lane.keyed(e, np.array([t]))[0]) for e in (high, square))
        if k < 0.02:
            return np.linspace(-a / 2, a / 2, 15), np.zeros(15)
        x, z = pipe_section(a, k, 15)
        e = np.sin(np.linspace(-np.pi / 2, np.pi / 2, 15))
        return x * (1 - q) + e * a / 2 * q, z * (1 - q) + k * np.abs(e) ** 9 * q
    run = h.strip(F.pts(pts), ((0, 2.6), (0.10, 2.35), (0.81, 2.35), (0.89, 0.62), (0.93, 0.50), (1, 0.50)), 'ice', section=half, left='rail', right='rail', ground=False, snow=0.5, step=0.42, square=True, under=('wood', 0.16),
                  bank=((0, 0), (0.12, 16), (0.24, 10), (0.34, -14), (0.42, -26), (0.86, -26), (0.94, 0), (1, 0)))
    # 山頂的起點
    S = Frame(*(F(9.6, -35.2, 9.1)), turn_to(F(9.6, -35.2), F(8.6, -32.8)))
    h.tee = S(0, -1.3)
    pad(h, S, 0, -1.3, 2.6, 2.6, [run.start], edge='timber')
    rig.trestle(w, run, 2.6, 0.2, size=0.18, first=2.0, over=True)
    w.add(m.hoops(run.rings, 1.15))
    # 飛靶：靶心的洞
    D, low, R, bull, base = 8.0, -1.75, 2.2, 1.0, -4.55
    swing, tall = lane.Solid(), 4.1          # 吊在橫梁上左右搖，要看準時機
    pin = F(0, D, low + tall)
    frame, posts = m.gallows(R, tall, base - low)
    w.add(F.put(frame, 0, D, low))
    for q in posts:
        rig.hull(h.solid, F.put(q, 0, D, low).p, 'rail', 30)
    a = np.linspace(0, 2 * np.pi, 25)
    c, s_ = np.cos(a), np.sin(a)
    ring_at = lambda y, r: np.array([F(x, D + y, low + z_) for x, z_ in zip(c * r, s_ * r)])
    near, back, rim = -0.10, 0.18, R + 0.08
    # 稻草的正面和背面、外圈、靶心的洞。只有朝外的那一面會擋球，方向要對
    rig.skin(swing, [ring_at(near, bull), ring_at(near, rim)], 'deep', F(0, D + 3, low))
    rig.skin(swing, [ring_at(back, bull), ring_at(back, rim)], 'deep', F(0, D - 3, low))
    rig.skin(swing, [ring_at(near, rim), ring_at(back, rim)], 'rail', F(0, D, low))
    rig.skin(swing, [ring_at(near, bull), ring_at(back, bull)], 'rail', F(0, D, low))
    swing.f[-1] = swing.f[-1][:, ::-1]
    h.movers.append(dict(kind='swing', axis=tuple(F.way(0, 1)), origin=pin, period=4.4, phase=0.0, amount=0.16, solid=rig.pack(swing), show=[F.put(m.target(R, bull, tall), 0, D, low)], light=[F(0, D - 1.2, low + 1.6), F(0, D - 1.2, low - 1.4)]))
    # 沒打中：掉在靶子底下的厚雪裡，往右從吊架的兩隻腳中間鑽出去，一個髮夾彎繞到後面
    flat = base + 0.34
    slope = lambda u, q: flat + 0.075 * (q - 10.7) * smooth(-2.6, -0.6, u) + 0.035 * np.abs(u - 0.8)
    bend = [(2.4, 7.62, base + 0.01), (3.9, 7.90, base + 0.04), (5.9, 8.15, base + 0.11), (7.5, 9.2, base + 0.21), (7.3, 10.6, base + 0.31), (5.6, 11.25, base + 0.40), (4.5, 11.2, base + 0.44), (3.5, 11.2, slope(3.5, 11.2))]
    way = h.strip(F.pts(bend), ((0, 1.24), (0.2, 1.55), (0.45, 1.8), (0.85, 2.0), (1, 2.0)), square=True)
    for i, k in enumerate((0.42, 0.72)):
        ring_ = way.rings[int(k * (len(way.rings) - 1))]
        d = unit((ring_[-1] - ring_[0]) * [1, 1, 0])
        g_ = Frame(*(ring_.mean(0) - d * 0.42), np.arctan2(d[1], d[0]))          # 旗門靠裡面，外圈留給跑得快的球
        w.add(g_.put(m.slalom(('#c8403a', '#2d62b3')[i % 2])))
        for e in (-0.28, 0.28):
            rig.rod(h.solid, g_(e, 0, -0.3), g_(e, 0, 1.1), 0.022, 'rail', 8)
    net = lambda u, q: base + 0.10 * np.clip(np.abs(u) - 1.1, 0, 3) ** 1.5 * (1 - smooth(1.6, 2.6, u)) + 0.16 * smooth(5.0, 2.4, q)
    h.patch(F.ring([(-2.8, 1.6), (2.8, 1.6), (2.9, 4.4), (2.6, 6.9), (2.3, 8.24), (-2.3, 8.24), (-2.9, 6.6)]), F.height(net), 'deep', gates=[way.start], edge=lambda x, y: 'bare' if F.back(x, y)[1] > 8.2 else 'bank' if F.back(x, y)[0] < -2.4 else 'stone', fillet=0, grid=0.5, clear=0.1)
    podium(w, h, F, slope, way)
    for s in (-1, 1):
        w.lamps.append((F(s * 3.3, D - 1.4, 0.85), (1.0, 0.66, 0.34), 60, 0.2))
        w.lit.append((*F(s * 4.6, D - (1.7 if s < 0 else 3.6))[:2], F.yaw + (0 if s < 0 else np.pi)))
    # 沿路的旗子、起點的木屋
    for i, k in enumerate((0.12, 0.30, 0.52, 0.74, 0.97)):
        q = run.rings[int(k * (len(run.rings) - 1))]
        e = q[0 if i % 2 else -1]
        w.add(pennant(e + unit((e - q[7]) * [1, 1, 0]) * 0.13 + V(0, 0, 0.02), S.yaw + i, ('#c23b34', '#2d62b3')[i % 2]))
    w.add(S.put(m.sled(3), -2.3, -1.2, 0.0, 0.5))
    w.add(S.put(m.sled(5, '#2f6f8f'), -2.9, -2.4, 0.0, 0.9))
    house, smoke = v.house(3.6, 3.0, 0.5, 2.2, 0, 50, seed=31, roof='#7a4a46', shutter='#6d86a0', doors=((0, 1),))
    at = S(3.6, -2.6)
    w.pad(*at[:2], 2.8, S.o[2] - 0.12)
    w.add(house.put(V(at[0], at[1], S.o[2] - 0.1), S.yaw + np.pi / 2 + 0.2))
    w.body(V(at[0], at[1], S.o[2] - 0.1), S.yaw + np.pi / 2 + 0.2, 3.7, 3.1, 2.7, 1.9)
    w.lamps.append((S(1.7, -2.4, 2.0), (1.0, 0.62, 0.30), 50, 0.15))
    if smoke is not None:
        c_, s__ = np.cos(S.yaw + np.pi / 2 + 0.2), np.sin(S.yaw + np.pi / 2 + 0.2)
        w.marks.append(dict(kind='smoke', at=(at[0] + smoke[0] * c_ - smoke[1] * s__, at[1] + smoke[0] * s__ + smoke[1] * c_, S.o[2] - 0.1 + smoke[2])))
    mids = [q[7] for q in run.rings]
    # 建議路線走沒打中的那一條：打中的球直接就在最後一段旁邊了，掉在網子裡的才需要人帶路
    h.guide = [h.tee, S(0, 1.0, -0.1), *mids[8::9], F(0, 0, 0.3), F(0, 6.0, base + 0.05), F(0.6, 7.5, base + 0.02), *F.pts(bend), F(1.6, 11.0, flat), h.cup]
    h.fly = [F(5.5, -43.5, 14.2), F(4.0, -30, 12.4), F(9.0, -19, 10.2), F(9.5, -11, 7.0), F(8.5, 0, 3.4), F(8.0, 7, 0.4), F(5.0, 15.5, 0.2)]
    w.balls += [tuple(F(u, q)[:2]) for u, q in [(-4.0, 4.0), (9.2, 8.3), (7.2, 13.4)]]
    h.sign = S(2.1, -0.3), -0.6
    return h


def podium(w, h, F, slope, way):
    """靶子後面的果嶺和頒獎台：洞在第一名的台頂，一條紅毯斜坡上去；二、三名的台子上站著企鵝"""
    long, half, mouth, side_, deep = 2.7, 0.50, 0.72, 0.88, 1.3
    front, mid = -5.1, 10.8
    P = Frame(*F(front, mid, slope(front, mid)), F.yaw + np.pi / 2)          # 正面朝 -y（球來的方向），+x 是防護墊那一邊

    top, r = {1: 0.54, 2: 0.38, 3: 0.27}, 0.2
    y = np.linspace(-long, 0, 16)
    k = 1 + y / long
    k = np.where(k < r, k * k / (2 * r * (1 - r)), np.where(k > 1 - r, 1 - (1 - k) ** 2 / (2 * r * (1 - r)), (k - r / 2) / (1 - r)))
    z0 = slope(front + long, mid) - slope(front, mid)
    z = z0 + (top[1] - z0) * k
    red = '#a92f34'
    ramp = h.strip(P.pts(np.column_stack([0 * y, y, z])), ((0, 2 * mouth), (0.12, 1.75 * mouth), (0.55, 2 * half), (1, 2 * half)), 'turf', left='gala', right='gala', look='cloth', tint=red, ground=False, snow=0, square=True, step=0.2)
    rig.slab(h.solid, ramp, 0.9, 'wood')
    lips = [[F.back(*q[:2]) for q in ramp.rings[:, e]] for e in (-1, 0)]          # 斜坡兩邊的線，從開口走到台子
    if lips[0][0][1] < lips[1][0][1]:
        lips = lips[::-1]
    # 兩邊都斜斜地收到紅毯的開口，球才不會停在欄杆旁邊的角落
    far = 12.2
    green = F.ring([(-1.9, 8.6), (2.0, 8.6), (3.4, 10.1), (3.5, far), (-1.2, far), lips[0][0], lips[1][0]])
    h.patch(green, F.height(slope), gates=[way.end, ramp.start], edge=lambda x, y: 'crash' if F.back(x, y)[1] > far - 0.05 else 'stone', fillet=0, grid=0.5, clear=0.0)
    h.patch(P.ring([(-half, 0), (half, 0), (half, deep), (-half, deep)]), P.o[2] + top[1], 'turf', gates=[ramp.end], cup=tuple(P(0, 0.66)[:2]), edge=lambda x, y: 'bare' if P.back(x, y)[1] > deep - 0.02 else 'gala', look='cloth', tint=red, ground=False, fillet=0, snow=0, clear=0.0)
    w.pad(*P(0, 0.9)[:2], 2.4, P.o[2] - 0.05)
    ramp_ = np.array([(np.linalg.norm(q[-1] - q[0]) / 2, P.back(*q.mean(0)[:2])[1], q[:, 2].mean() - P.o[2]) for q in ramp.rings])
    w.add(P.put(m.podium(top, half, side_, deep)), P.put(m.carpet_sides(*[ramp_[:, i] for i in (1, 2)], ramp_[:, 0])), P.put(m.backdrop('極光嶺'), 0, deep + 0.05, 0.0))
    for q, e in ((2, -1), (3, 1)):
        x = e * (half + side_ / 2)
        rig.cube(h.solid, (x - side_ / 2, 0, -0.8), (x + side_ / 2, deep, top[q]), 'wood', P.yaw, P.o)
        bird = P.put(m.medalist(q), x, 0.98, top[q], -0.12 * e)
        w.add(bird)
        rig.prism(h.solid, bird, P.o[2] + top[q] - 0.1, P.o[2] + top[q] + 0.9)
        # 第一名的台子只有外殼，中間是洞
        rig.cube(h.solid, (min(e * half, e * (half - 0.05)), 0, -0.8), (max(e * half, e * (half - 0.05)), deep, top[1] - 0.01), 'wood', P.yaw, P.o)
    rig.cube(h.solid, (-1.85, deep, -0.9), (1.85, deep + 0.16, 2.0), 'rail', P.yaw, P.o)
    for s in (-1, 1):
        w.lamps.append((P(s * 1.5, -1.0, 1.9), (1.0, 0.80, 0.52), 34, 0.15))
        w.add(pennant(P(s * 2.15, deep - 0.1, -0.1), P.yaw + (0 if s > 0 else np.pi), ('#c23b34', '#2d62b3')[s > 0], 2.0))


def pennant(at, yaw, tint, high=1.5):
    """插在滑道邊的小三角旗（不會動）"""
    t = np.linspace(0, 1, 7)
    p = np.array([[(x * 0.62, 0.05 * np.sin(x * 7), high - 0.05 - 0.18 + (0.18 * (1 - x)) * s - 0.06 * x) for s in (-1, 1)] for x in t])
    cloth = kit.surface(p, 'cloth', tint=hexa(tint))
    back = cloth.copy()
    back.f, back.n = back.f[:, ::-1], -back.n
    return join([tube(np.array([(0, 0, -0.4), (0, 0, high)]), 0.02, 6, 'wood', hexa('#d9c9b8')), cloth, back]).put(at, yaw).on_vertices()


# ── 14 雪怪 ──
def h5(w):
    """等企鵝滑過去，趁雪怪吸氣張開嘴巴把球打進去；球會從耳朵出來，沿著手臂滾到手心，再推一桿"""
    h = Hole(w, '雪怪', 4, TURF)
    Y = Frame(2, 20, 0.5, 0.0)
    w.yeti = Y
    h.tee = Y(-3.2, -21.0)
    a = h.strip(Y.pts([(-3.2, -19.9), (-3.0, -17.6), (-2.0, -15.8)]), ((0, 2.8), (1, 3.4)))
    pad(h, Y, -3.2, -21.0, 2.8, 2.2, [a.start])
    # 大腳印：踩進雪地裡，掉進去要用力才出得來
    prints = [(-2.3, -13.2, 0.20, 1), (1.7, -10.7, -0.10, -1), (-1.6, -8.2, 0.05, 1)]

    def field(u, q):
        z = 0.05 * kit.N0(np.stack([np.asarray(u, float) * np.ones_like(q), np.asarray(q, float) * np.ones_like(u)], -1), 0.35, 2)
        for a_, b_, yaw, side in prints:
            z = z - foot(u - a_, q - b_, yaw, side)
        return z * smooth(-15.8, -14.8, q) * smooth(-3.4, -4.2, q)
    tongue = h.strip(Y.pts([(0, -3.4, 0.0), (0, -2.2, 0.06), (0, -1.0, 0.34), (0, 0.2, 0.84), (0, 1.2, 1.02), (0, 2.8, 1.04)]), ((0, 2.0), (0.3, 1.8), (0.55, 1.5), (1, 1.5)), 'turf', look='cloth', tint='#d4707c', left='tongue', right='tongue', ground=0.2, snow=0)
    h.patch(Y.ring([(-3.6, -15.8), (-0.3, -15.8), (2.6, -14.4), (3.8, -11.6), (3.9, -7.6), (3.2, -5.0), (1.0, -3.4), (-1.0, -3.4), (-3.2, -4.8), (-4.0, -7.6), (-4.4, -12.0)]), Y.height(field), gates=[a.end, tongue.start], edge=lambda x, y: 'bare' if abs(Y.back(x, y)[1] - LINE) < 0.5 else 'stone', fillet=0.8, grid=0.30,
            dots=np.vstack([[Y(*q)[:2] for q in foot_dots(*e)] for e in prints]))
    penguins(w, h, Y)
    # 頭：打呼的時候嘴巴一開一合
    T, breath = 5.2, 0.56
    neck = Y.o + m.NECK
    s = lane.Solid()
    p, _ = kit.ico(2)
    rig.hull(s, p * V(2.85, 2.5, 1.95) + V(0, 3.0, 3.35) + Y.o, 'rough', 60)
    rig.hull(s, p * V(2.1, 1.3, 0.95) + V(0, 1.1, 2.55) + Y.o, 'rough', 50)
    # 牙齒：下緣是尖的，咬下來會把球往外或往裡推；牙尖貼到舌頭，閉著的時候再大力也擠不進去
    x0, x1 = -1.35, 1.35
    wedge = np.array([(x, y, z) for x in (x0, x1) for y, z in ((-0.42, 1.20), (-0.12, 0.79), (0.18, 1.20), (0.18, 2.2), (-0.42, 2.2))]) + Y.o
    rig.hull(s, wedge, 'rail', 60)
    h.movers.append(dict(kind='swing', axis=(-1, 0, 0), origin=neck, period=T, phase=0.0, amount=0.17, hold=breath, solid=rig.pack(s), show=[m.yeti_head().put(Y.o, 0.0)], light=Y(1.2, -2.6, 2.6)))
    # 吸氣把嘴前面的球吸進去，吐氣把球吹走
    h.zones.append(dict(kind='push', shape='box', at=Y(0, -1.5, 0.9), half=(1.3, 2.3, 1.0), push=(0, 6.4, 0), limit=3.4, period=T, phase=0.0, duty=0.26))
    h.zones.append(dict(kind='push', shape='box', at=Y(0, -2.6, 0.7), half=(1.5, 2.2, 0.9), push=(0, -4.2, 0), limit=2.6, period=T, phase=-0.36, duty=0.22))
    rig.puff(w, Y(0, -3.6, 1.0), 'Streak', (0, 5.2, 0.15), (1.0, 0.7, 0.55), 0.25, 1.1, 0.7, ('#e8f6ff',), 0.9, 0.5, 0.0, 26, (T, 0.0, 0.24))
    rig.puff(w, Y(0, -0.7, 1.05), 'Smoke', (0, -2.6, 0.25), (0.8, 0.1, 0.18), 0.35, 0.75, 1.5, ('#dff0fa',), 0.75, 0.42, -0.1, 20, (T, -0.36, 0.22))
    # 進了嘴巴：吞下去，從耳朵冒出來，落在手臂上
    ear = V(3.05, 3.55, 3.75)
    ride = [V(0, 1.8, 1.15), V(0, 2.8, 1.25), V(0.2, 4.0, 1.7), V(1.2, 4.5, 2.7), V(2.3, 4.0, 3.5), ear, V(3.45, 3.95, 4.35), V(3.95, 4.55, 4.62), V(4.35, 4.95, 4.48)]
    # 過了牙尖就算吞下去了；分兩段，球不會跳太遠
    for y, half, start in ((0.67, 0.68, V(0, 0.85, 1.07)), (2.1, 0.75, ride[0])):
        h.zones.append(dict(kind='carry', shape='box', at=Y(0, y, 1.35), half=(1.35, half, 0.6), path=[q + Y.o for q in [start, *ride[1:]]], speed=3.4, wait=0.35, exit=(1.5, 0.1, -1.4)))
    slide = h.strip([q + Y.o for q in m.ARM], ((0, 1.35), (0.15, 1.25), (0.9, 1.25), (1, 1.5)), 'turf', look='snow', tint='#f2f9ff', section=lambda a_, t: gutter_section(a_, 0.26 * (1 - smooth(0.80, 0.98, t)), 0.35), left='furry', right='furry', ground=False, snow=0)
    c = m.PALM * [1, 1, 0]
    h.patch(Point(*(c + Y.o)[:2]).buffer(m.BOWL, quad_segs=14), lambda x, y: m.palm_floor(x - Y.o[0], y - Y.o[1]) + Y.o[2], 'turf', look='cloth', tint='#b9d2e6', gates=[slide.end], cup=tuple((c + V(-m.REACH[1], m.REACH[0], 0) * -1.15 - m.REACH * 0.10 + Y.o)[:2]), edge='palm', fillet=0, grid=0.4, ground=False, snow=0)
    for path, r in m.knuckles():
        q = kit.spline(np.array(path), n=9)
        for a_, b_ in zip(q[:-1:2], q[2::2]):
            ball, _ = kit.ico(1)
            rig.hull(h.solid, np.vstack([ball * r + a_, ball * r * 0.9 + b_]) + Y.o, 'rough', 40)
    m.yeti_solids(h.solid, Y.o, np.eye(3))
    w.add(m.yeti_body().move(*Y.o), m.yeti_hand().move(*Y.o))
    # 帽子上飄的 Z
    for i in range(3):
        g = join([rig.letters('Z', 0.9 + 0.35 * i, deep=0.0, bold=0.03, tint='#bfe9ff'), rig.letters('Z', 0.9 + 0.35 * i, deep=0.0, bold=0.03, tint='#bfe9ff').turn(np.pi)])
        g.layer[:] = kit.LAYER['glow']
        at = Y(-3.4 - 0.9 * i, 1.0 + 0.3 * i, 5.6 + 1.25 * i)
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=at, **{'from': (0, 0, 0)}, to=(-0.25, 0, 0.55), period=T, phase=0.12 * i, hold=0.02, solid=tiny(at), show=[g.move(*at)], light=at))
    w.lamps += [(Y(-4.6, -3.4, 2.2), (1.0, 0.62, 0.30), 70, 0.2), (Y(5.2, -7.0, 2.2), (1.0, 0.62, 0.30), 70, 0.2), (Y(10.6, -8.8, 2.4), (1.0, 0.62, 0.30), 50, 0.2), (Y(9.6, -4.6, 4.6), (1.0, 0.70, 0.42), 90, 0.25)]
    for u, q in ((-5.4, -3.6), (5.6, -7.2), (12.6, -8.6)):
        w.lit.append((*Y(u, q)[:2], 0.3 if u < 0 else np.pi - 0.3))
    h.guide = [h.tee, Y(-2.6, -16.5), Y(-0.2, -12.0), Y(-0.2, -8.0), Y(0, -3.4), Y(0, -0.4, 0.62), Y(0, 1.8, 1.1), ear + Y.o, *[q + Y.o + V(0, 0, 0.05) for q in m.ARM[1:]], h.cup]
    h.fly = [Y(-9.5, -26, 6.5), Y(-9.0, -13, 5.4), Y(-3.5, -6.5, 3.6), Y(6.0, -8.5, 5.6), Y(13.5, -8.5, 5.0)]
    w.balls += [tuple(Y(u, q)[:2]) for u, q in [(-0.8, -20.6), (-5.4, -16.2), (0.6, -16.6), (-5.8, -10.4), (5.0, -11.8), (2.6, -3.4)]]
    h.sign = Y(-5.5, -20.8), 0.35
    return h


LINE = -5.6          # 企鵝滑過去的那條線


def penguins(w, h, Y):
    """企鵝用肚子滑：從左邊的冰屋出來、經過雪怪的嘴巴前面、滑進右邊的冰屋。兩隻一組，中間有空檔。回去的路在地底下"""
    far, low = 6.0, -1.9
    track = [Y(-far, LINE, 0.0), Y(far, LINE, 0.0), Y(far, LINE, low), Y(-far, LINE, low)]
    long = 2 * (2 * far - low)
    speed, group = 1.5, 4
    o = track[0]
    for i in range(2 * group):
        part = m.penguin(i)
        s = lane.Solid()
        rig.hull(s, part.p[part.p[:, 2] < 0.42] + o, 'rail', 70)
        at = (i // 2) / group + (i % 2) * 1.75 / long
        h.movers.append(dict(kind='track', axis=(0, 0, 1), origin=o, period=long / speed, phase=-at, track=[tuple(q) for q in track], solid=rig.pack(s), show=[part.move(*o)], light=[Y(0, LINE, 0.7), Y(-2.4, LINE, 0.7), Y(2.4, LINE, 0.7)]))
    for side in (-1, 1):
        # 冰屋的門口：被企鵝推進去的球會被踢出來
        door = 3.40
        x, y = side * (door + 0.80 * 1.25 + 1.26), LINE
        w.pad(*Y(x, y)[:2], 2.3, Y.o[2] - 0.02)
        w.add(Y.put(m.igloo(1.25, 11 + side), x, y, 0.0, -side * np.pi / 2))
        rig.hull(h.solid, kit.ico(2)[0] * 1.25 * V(1, 1, 1) + Y(x, y, 0), 'curb', 60)
        inside = Y(side * (door + 1.3), y, 0.2)
        h.zones.append(dict(kind='carry', shape='box', at=Y(side * (door + 0.26), y, 0.45), half=(0.26, 0.60, 0.6), path=[Y(side * (door + 0.3), y, 0.12), inside, Y(side * (door - 0.02), y - 0.25, 0.16)], speed=2.2, wait=0.5, exit=tuple(Y.way(-side * 1.5, -2.6, 0.8))))
        w.lamps.append((Y(side * (door - 0.3), y, 0.7), (1.0, 0.62, 0.30), 22, 0.12))


SOLE = ((0, 0.30, 0.92, 0.95), (-0.05, -0.75, 0.66, 0.78))          # 腳掌、腳跟：中心和半徑
TOES = ((-0.78, 1.60, 0.27, 0.32), (-0.27, 1.90, 0.27, 0.33), (0.27, 1.86, 0.25, 0.30), (0.73, 1.55, 0.22, 0.27))


def foot(u, q, yaw, side):
    """雪怪的腳印有多深：腳掌、腳跟、四個腳趾"""
    c, s = np.cos(-yaw), np.sin(-yaw)
    x, y = (u * c - q * s) * side, u * s + q * c
    near = lambda blobs: np.min([(np.hypot((x - a) / rx, (y - b) / ry) - 1) * min(rx, ry) for a, b, rx, ry in blobs], axis=0)
    return np.maximum(0.42 * smooth(0.10, -0.22, near(SOLE)), 0.24 * smooth(0.07, -0.15, near(TOES)))


def foot_dots(u, q, yaw, side):
    """腳印要取哪些點才夠圓：沿著輪廓，從外面到裡面一圈一圈"""
    oval = lambda a, b, rx, ry: translate(scale(Point(0, 0).buffer(1, quad_segs=16), rx, ry), a, b)
    out = []
    for shape, rings, gap in ((shapely.unary_union([oval(*b) for b in SOLE]), (0.13, 0.04, -0.06, -0.16, -0.25, -0.45, -0.65), 0.17), *[(oval(*b), (0.09, 0.02, -0.05, -0.12, -0.18), 0.10) for b in TOES]):
        for r in rings:
            for g in getattr(shape.buffer(r), 'geoms', [shape.buffer(r)]):
                if not g.is_empty:
                    line = g.exterior
                    n = max(5, int(line.length / gap))
                    out += [line.interpolate((i + 0.5 * (len(out) % 2)) / n, True).coords[0] for i in range(n)]
    x, y = np.array(out).T
    c, s = np.cos(yaw), np.sin(yaw)
    x = x * side
    return np.column_stack([u + x * c - y * s, q + x * s + y * c])


# ── 這張地圖自己的邊 ──
def rope_rail(hole, path, out, up, ring):
    """吊橋的邊：木板上一根粗繩擋著球，上面兩條扶手繩"""
    out = unit(out * [1, 1, 0])
    hole.curb_solid(path, out, np.tile(Z, (len(path), 1)), ring, 0.16, 0.12, 0.05, 'rail')
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    at = lambda q: np.stack([np.interp(q, s, path[:, i]) for i in range(3)], -1) + np.stack([np.interp(q, s, out[:, i]) for i in range(3)], -1) * 0.10
    g = [tube(at(s) + V(0, 0, 0.08), 0.075, 8, 'cloth', hexa('#b99a6c'), twist=2.5)]
    n = max(2, int(s[-1] / 1.5) + 1)
    q = np.linspace(0, s[-1], n)
    p = at(q)
    for i, a in enumerate(p):
        big = i in (0, n - 1)
        g.append(beam(a - V(0, 0, 0.9 if big else 0.12), a + V(0, 0, 1.12 if big else 0.92), 0.16 if big else 0.07, 0.16 if big else 0.07, seed=i))
        if big:
            g.append(pillow(a + V(-0.10, 0, 1.13), a + V(0.10, 0, 1.13), 0.18, 0.09, i, step=0.08))
    for z, dip in ((0.90, 0.10), (0.50, 0.07)):
        for a, b in zip(p[:-1], p[1:]):
            t = np.linspace(0, 1, 7)
            g.append(tube(a + (b - a) * t[:, None] + V(0, 0, z) - Z * (dip * 4 * t * (1 - t))[:, None], 0.024, 6, 'cloth', hexa('#b99a6c'), caps=None))
    hole.show.append(join(g).on_vertices())


def gala(hole, path, out, up, ring):
    """紅毯兩側：三根黃銅矮欄杆擋球，上面是銅柱子和紅絨繩"""
    out = unit(out * [1, 1, 0])
    hole.curb_solid(path, out, np.tile(Z, (len(path), 1)), ring, 0.28, 0.09, 0.05, 'metal')
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    at = lambda q: np.stack([np.interp(q, s, path[:, i]) for i in range(3)], -1) + np.stack([np.interp(q, s, out[:, i]) for i in range(3)], -1) * 0.045
    brass, velvet = hexa('#d8a545'), hexa('#8e1f2c')
    line = at(np.unique(np.r_[s, np.arange(0, s[-1], 0.15)]))
    g = [tube(line + Z * z, 0.017, 8, 'gloss', brass) for z in (0.075, 0.165, 0.255)]
    # 柱子：頭尾、轉角都有一根，中間大約一公尺一根
    d = unit(np.diff(path, axis=0) * [1, 1, 0])
    turns = [0.0, *s[1:-1][(d[1:] * d[:-1]).sum(-1) < 0.8], s[-1]]
    spots = np.concatenate([np.linspace(a, b, max(1, int(round((b - a) / 0.95))), endpoint=False) for a, b in zip(turns[:-1], turns[1:])] + [[s[-1]]])
    posts = at(spots)
    stick = kit.lathe([(0, 0.0), (0.062, 0.0), (0.060, 0.012), (0.024, 0.026), (0.017, 0.05), (0.017, 0.555), (0.028, 0.565), (0.028, 0.58), (0.015, 0.59), (0.034, 0.625), (0.026, 0.655), (0, 0.665)], 16, 'gloss', brass, 40)
    g += [stick.copy().put(q) for q in posts]
    for a, b, far in zip(posts[:-1], posts[1:], np.diff(spots)):
        t = np.linspace(0, 1, 11)
        g.append(tube(a + (b - a) * t[:, None] + Z * (0.56 - 0.17 * min(far / 0.95, 1.2) * 4 * t * (1 - t))[:, None], 0.021, 8, 'cloth', velvet, caps=None))
    hole.show.append(join(g).on_vertices())


def mirror(hole, path, out, up, ring, high=0.62, thick=0.42):
    """冰鏡：一整面平平的冰，裡面透著光，球打上去會轉彎"""
    a, b = path[0], path[-1]
    d = unit(b - a)
    o = unit(np.cross(d, Z))
    o = o if (o * out[len(out) // 2]).sum() > 0 else -o
    line = np.array([a, b])
    hole.curb_solid(line, np.tile(o, (2, 1)), np.tile(Z, (2, 1)), False, high, thick, 0.4, 'curb')
    long = np.linalg.norm(b - a)
    rng = np.random.default_rng(int(abs(a[0] * 31 + a[1] * 17)))
    # 正面切成幾塊大的平面，上緣高低不一；球碰得到的那一面是平的
    n = 5
    x = np.r_[0, np.sort(rng.uniform(0.12, 0.88, n - 1)), 1] * long
    g = []
    for i in range(n):
        top = high * rng.uniform(1.05, 1.9)
        c = np.array([a + d * (x[i + 1] if e & 1 else x[i]) + o * ((thick * rng.uniform(0.9, 1.2)) if e >> 1 & 1 else 0) + Z * ((top - (0.10 if e & 1 else 0) - (0.22 if e >> 1 & 1 else 0)) if e >> 2 & 1 else -0.4) for e in range(8)])
        part = kit.blocks(c[None], 0.02, 'ice', hexa('#c4ecfa') * rng.uniform(0.85, 1.05), seed=i)
        g.append(part)
        q = c[[4, 5]] - o * 0.004
        g.append(tube(q, 0.016, 6, 'glow', hexa(m.CYAN) * 0.9, caps=None))
    g.append(tube(np.array([a, b]) - o * 0.012 + Z * 0.03, 0.022, 6, 'glow', hexa(m.CYAN) * 1.1, caps=None))
    hole.show.append(join(g).on_vertices())
    for i, k in enumerate((0.16, 0.5, 0.84)):
        at = a + d * long * k + o * (thick + 0.35)
        hole.show.append(m.cluster(rng.uniform(1.0, 1.7), 5, (m.CYAN, m.VIOLET, m.CYAN)[i], i + int(long * 10), 0.4).put(at - Z * 0.2, i))


def ease(path, out, ring, most):
    """往外的方向：接頭旁邊的角轉得太急，推到 `most` 公尺外的線會自己打結。讓方向慢一點轉，把角攤開"""
    d = unit(out * [1, 1, 0])[:, :2]
    a = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    step = np.diff(path[:, :2], axis=0)
    side = np.sign((step[:, 0] * d[:-1, 1] - step[:, 1] * d[:-1, 0]).sum())
    most = np.linalg.norm(step, axis=1) * 0.7 / most
    whole = a[-1] - a[0]
    for _ in range(600):
        over = np.maximum(np.diff(a) * side - most, 0)
        if over.max() < 1e-4:
            break
        for odd in (0, 1):
            over = np.maximum(np.diff(a) * side - most, 0)
            over[odd::2] = 0
            a[:-1] += side * over / 2
            a[1:] -= side * over / 2
        if ring:
            a[0] = (a[0] + a[-1] - whole) / 2
            a[-1] = a[0] + whole
    return np.column_stack([np.cos(a), np.sin(a), 0 * a])


def bank(hole, path, out, up, ring, high=1.05, wide=1.5, skirt=0.5, over=False):
    """厚厚的雪堆：球撞進去就停下來，不會彈走。`over`：懸在半空中的雪簷，底下收回來"""
    seed = curbs._seed(path)
    s, _ = curbs._walk(path)
    k = len(path)
    e = np.ones(k) if ring else np.sqrt(1 - (1 - np.clip(np.minimum(s, s[-1] - s) / 1.1, 0, 1)) ** 2)          # 兩頭是圓的
    out = ease(path, out, ring, 1.2 * wide)
    n = (1 + 0.14 * kit.N0(np.column_stack([s * 0.5, np.full(k, seed % 97), 0 * s]), 1, 2)) * (0.36 + 0.64 * e)
    prof = [(0, 0), (0.10, 0.30), (0.24, 0.66), (0.42, 0.92), (0.60, 1.0), (0.80, 0.86), (1.0, 0.3), (1.2, -0.8)]
    hit = len(prof)
    prof = np.array(prof + ([(1.17, -1.25), (1.0, -1.5), (0.7, -1.7), (0.35, -2.1), (-0.12, -2.9)] if over else [(1.35, -2.4), (1.5, -5.0)]))
    x, y = prof.T
    # 看得到的和碰得到的是同一片，只是看得到的多了底下那幾排
    g = path[:, None] + out[:, None] * (x * wide * np.where(x > 0, (0.4 + 0.6 * e)[:, None], 1))[..., None]
    g = g + Z * (np.maximum(y, 0) * high * n[:, None] + np.minimum(y, 0) * (skirt * (0.3 + 0.7 * e))[:, None])[..., None]
    if not ring:          # 頭尾多伸一點，跟隔壁的矮牆中間才沒有縫
        g[0, 1:] += unit(path[0] - path[1]) * 0.07
        g[-1, 1:] += unit(path[-1] - path[-2]) * 0.07
    i, j = np.meshgrid(np.arange(k - 1), np.arange(hit - 1), indexing='ij')
    b = i * hit + j
    f = np.stack([b, b + 1, b + hit + 1, b + hit], -1).reshape(-1, 4)
    pt = g[:, :hit].reshape(-1, 3)
    if np.cross(pt[f[:, 1]] - pt[f[:, 0]], pt[f[:, 2]] - pt[f[:, 0]])[:, 2].mean() < 0:
        f = f[:, ::-1]
    hole.solid.add(pt, f, 'deep')
    for a, e in curbs._pieces(path):
        part = kit.surface(g[a:e], 'snow')
        if part.n[:, 2][np.tile(np.arange(len(prof)) < hit - 1, e - a)].mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        hole.show.append(curbs.lm(part, e - a))
    if not ring:
        for q, way in ((g[0], path[0] - path[1]), (g[-1], path[-1] - path[-2])):
            cap = curbs.lid(q, way, 'snow')
            hole.solid.add(cap.p, cap.f, 'deep')
            hole.show.append(cap)


def crash(hole, path, out, up, ring, high=2.3, thick=0.45):
    """賽道的防護墊：一塊一塊沿著彎道立著的厚墊子，球撞上去就掉下來"""
    o = unit(out[len(out) // 2] * [1, 1, 0])
    hole.curb_solid(path, np.tile(o, (len(path), 1)), np.tile(Z, (len(path), 1)), False, high, thick, 0.4, 'deep')
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / 0.95)))
    cut = at(np.linspace(0, s[-1], n + 1), path)
    g = []
    for i in range(n):
        a, b = cut[i], cut[i + 1]
        d = unit((b - a) * [1, 1, 0])
        side = np.cross(Z, d) if np.cross(Z, d) @ o > 0 else -np.cross(Z, d)
        p, q = a + (b - a) * 0.02 + side * 0.004, a + (b - a) * 0.98 + side * 0.004
        c = np.array([(q if e & 1 else p) + side * (thick if e >> 1 & 1 else 0.0) + Z * (high if e >> 2 & 1 else -0.35) for e in range(8)])
        col = hexa(('#c8403a', '#efe9dc', '#2f62a8')[i % 3])
        g.append(kit.blocks(c[None], 0.09, 'cloth', col, seed=i))
        for z in (0.55, 1.55):
            e = (p + q) / 2 - side * 0.012 + Z * z
            g.append(beam(e - d * 0.40, e + d * 0.40, 0.03, 0.10, 1.0, up=Z, cuts=1, bevel=0.006, layer='cloth', base='#22262d'))
    g.append(kit.snow_on(cut + o * thick / 2 + Z * high, thick * 0.95, 0.15, 5))
    hole.show.append(join(g).on_vertices())


def cliff(hole, path, out, up, ring):
    """跳台的前緣：一面冰，掛著冰柱"""
    a, b = path[0], path[-1]
    d, o = unit(b - a), unit(out[len(out) // 2] * [1, 1, 0])
    k = len(path)
    q = np.arange(k - 1)
    p = np.vstack([path, path + o * 0.02 - Z * 1.0])
    hole.solid.add(p, np.column_stack([q, q + k, q + k + 1, q + 1]), 'wood')
    # 冰塊的上面順著跳台的斜度往裡面低下去，才不會從草皮裡冒出來
    n = up[len(up) // 2]
    deep = 0.24
    back = min(deep * float(n @ o) / n[2], 0) - 0.05
    c = np.array([(b if e & 1 else a) + d * (0.30 if e & 1 else -0.30) + o * (0.012 if e >> 1 & 1 else -deep) + Z * ((-0.004 if e >> 1 & 1 else back) if e >> 2 & 1 else -1.3) for e in range(8)])
    hole.show += [kit.blocks(c[None], 0.012, 'ice', hexa('#cdeaf4')).dust(0.8, 0.4, 0.9, 3).on_vertices(), kit.icicles(a + o * 0.01 - Z * 0.05, b + o * 0.01 - Z * 0.05, 11, 0.55, 5).on_vertices()]


def tongue(hole, path, out, up, ring):
    """舌頭的邊：圓圓厚厚的"""
    hole.curb_solid(path, out, up, ring, 0.17, 0.24, 0.3, 'rough')
    hole.show.append(tube(path + unit(out) * 0.09 + up * 0.02, 0.15, 10, 'cloth', hexa('#c9636f'), caps='cloth').on_vertices())


def furry(hole, path, out, up, ring):
    """手臂滑道的兩邊：看得到的是雪怪的毛"""
    hole.curb_solid(path, out, up, ring, 0.34, 0.3, 0.3, 'rough')


def palm(hole, path, out, up, ring):
    """手心四周鼓起來的肉"""
    hole.curb_solid(path, out, np.tile(Z, (len(path), 1)), ring, 0.42, 0.5, 0.3, 'rough', 0.12)


# ── 營地、樹、冰川 ──
def camp(w):
    """西北邊的極光營地：冰屋、營火、木屋、一串燈"""
    fire = V(-26, 17, 0)
    for x, y, yaw, r, seed in ((-31.0, 15.0, 1.25, 1.7, 1), (-29.5, 21.5, 2.2, 1.5, 2), (-22.6, 22.6, 3.5, 1.65, 3), (-19.6, 16.4, 4.6, 1.4, 4)):
        z = float(ground(x, y)) + 0.05
        w.place(m.igloo(r, seed), x, y, yaw, z=z, pad=r + 1.0)
        d = V(np.sin(yaw), -np.cos(yaw), 0)
        w.lamps.append((V(x, y, z + 0.5) + d * (r + 1.7), (1.0, 0.58, 0.26), 16, 0.2))
    w.pad(fire[0], fire[1], 2.6, float(ground(fire[0], fire[1])))
    g = []
    rng = np.random.default_rng(8)
    for i in range(11):
        a = i / 11 * 2 * np.pi
        g.append(rock((0.22, 0.2, 0.17), i, 1, 6, tint='#8b8f98', snow=0.3).move(np.cos(a) * 0.85, np.sin(a) * 0.85, 0.05))
    for i in range(7):
        a = i / 7 * 2 * np.pi + 0.2
        g.append(tube(np.array([(np.cos(a) * 0.62, np.sin(a) * 0.62, 0.02), (np.cos(a + 0.2) * 0.06, np.sin(a + 0.2) * 0.06, 0.62)]), 0.07, 8, 'bark', 0.7, seed=i))
    for i in range(9):
        a, r = rng.uniform(0, 6.28), rng.uniform(0.02, 0.30)
        h_ = rng.uniform(0.35, 0.95) * (1.2 - r * 2)
        t = np.linspace(0, 1, 6)
        path = np.column_stack([np.cos(a) * r + 0.10 * np.sin(t * 5 + i), np.sin(a) * r + 0.10 * np.cos(t * 4 + i), 0.05 + h_ * t])
        g.append(tube(path, 0.13 * np.sin(np.pi * np.clip(t * 0.8 + 0.18, 0, 1)) * (1 - t * 0.55) + 0.004, 7, 'glow', hexa(('#ff8a2c', '#ffb545', '#ff6a1e')[i % 3]) * 1.3, caps=None))
    for a, l in ((0.4, 1.7), (2.3, 1.5), (4.3, 1.8)):
        g.append(tube(np.array([(-l / 2, 0, 0.24), (l / 2, 0, 0.24)]), 0.24, 12, 'bark', 0.9, seed=int(a * 9)).dust(0.7, 0.7, 1.0).move(0, 2.1, 0).turn(a))
    w.stood.append((join(g).on_vertices(), fire[0], fire[1], 0.0))
    w.glows += [(fire[0], fire[1], 1.1, (1.0, 0.48, 0.16), 190)]
    hot = V(fire[0], fire[1], float(ground(fire[0], fire[1])) + 0.45)
    rig.puff(w, hot, 'Flame', (0, 0, 1.5), (0.22, 0.22, 0.1), 0.25, 0.55, 0.62, ('#ffb050',), 1.0, 0.75, -0.6, 22)
    rig.puff(w, hot + V(0, 0, 0.5), 'Star', (0.1, 0, 1.9), (0.25, 0.25, 0.1), 0.6, 0.12, 1.6, ('#ffb050', '#ff8030'), 2.2, 0.9, -0.2, 5)
    rig.puff(w, hot + V(0, 0, 1.4), 'Smoke', (0.25, 0.05, 0.9), (0.15, 0.15, 0.1), 0.12, 0.8, 4.0, ('#8f9bb0',), 0.6, 0.22, -0.03, 3)
    for x, y, yaw, seed, kw in ((-36.5, 27.5, 0.75, 41, dict(L=5.0, D=4.0, roof='#5a4a52', shutter='#a4574b', doors=((0, 1),))), (-25.0, 30.5, 0.1, 42, dict(L=4.4, D=3.6, upper=0, pitch=56, roof='#47586a', shutter='#c9a24e', doors=((0, 0),))),
                                (-13.5, 26.5, -0.5, 43, dict(L=4.6, D=3.8, roof='#7a4a46', shutter='#6b8a80', wall='#f3dcc0', doors=((0, 1),)))):
        house, smoke = v.house(seed=seed, **kw)
        z = w.place(house, x, y, yaw, z=float(ground(x, y)) + 0.1, pad=3.4)
        L, D = kw['L'] + 0.1, kw['D'] + 0.1
        w.body((x, y, z), yaw, L, D, 2.8 + kw.get('upper', 1.9), D * 0.64)
        d = V(np.sin(yaw), -np.cos(yaw), 0)
        w.lamps.append((V(x, y, z + 1.6) + d * (D / 2 + 1.0), (1.0, 0.60, 0.28), 40, 0.25))
        if smoke is not None:
            c, s = np.cos(yaw), np.sin(yaw)
            w.marks.append(dict(kind='smoke', at=(x + smoke[0] * c - smoke[1] * s, y + smoke[0] * s + smoke[1] * c, z + smoke[2])))
    # 一串彩色小燈，掛在木樁上
    posts = [(-33.6, 11.6), (-27.6, 11.0), (-21.4, 11.6), (-16.4, 14.6), (-15.6, 20.4)]
    tops = []
    for i, (x, y) in enumerate(posts):
        z = float(ground(x, y))
        w.stood.append((join([beam((0, 0, -0.5), (0, 0, 2.7), 0.13, 0.13, seed=i), pillow((-0.1, 0, 2.7), (0.1, 0, 2.7), 0.18, 0.09, i, step=0.08)]).on_vertices(), x, y, 0.0))
        tops.append((x, y))
    w.strings.append((tops, 2.55))


def string(w, posts, high):
    """木樁之間垂下來的燈泡串"""
    top = [V(x, y, float(w.height(x, y)) + high) for x, y in posts]
    g = []
    k = 0
    for a, b in zip(top[:-1], top[1:]):
        t = np.linspace(0, 1, 13)
        p = a + (b - a) * t[:, None] - Z * (0.75 * 4 * t * (1 - t))[:, None]
        g.append(tube(p, 0.014, 5, 'metal', 0.3, caps=None))
        for q in p[1:-1:2]:
            c = ('#ffc163', '#ff7b6b', '#7fd8ff', '#ffe08a', '#a8f0a0')[k % 5]
            g += [lathe([(0, -0.17), (0.05, -0.15), (0.068, -0.10), (0.045, -0.04), (0.02, -0.02)], 8, 'glow', hexa(c) * 1.1).move(*q), lathe([(0.026, -0.03), (0.028, 0.01), (0, 0.02)], 6, 'metal', 0.4).move(*q)]
            k += 1
        w.lamps.append(((a + b) / 2 - Z * 0.95, (1.0, 0.68, 0.42), 14, 0.5))
    w.add(join(g).on_vertices())


def glacier(w):
    """冰裂縫的牆：要等地形算好才知道上緣多高"""
    for crack, isle, top in w.cracks:
        whole = lambda x, y: w.height(x, y, w.whole) + 0.015
        w.add(m.icewall(crack, whole, 9.2, True, 0.10, 0.45, 3), m.icewall(isle, lambda x, y: np.full(np.shape(x), top - 0.05), 9.2, False, 0.08, 0.35, 8))
        w.add(m.chasm_floor(crack.buffer(-0.35), top - 8.6))
        # 冰縫的邊上一圈鬆鬆的雪
        lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines]).buffer(0.45)
        p, out, s = m.ring_of(crack, 0.45)
        z = whole(p[:, 0], p[:, 1])
        ok = ~shapely.contains_xy(lanes, p[:, 0], p[:, 1])
        run = np.flatnonzero(np.diff(np.r_[0, ok.astype(int), 0]))
        for a, b in zip(run[::2], run[1::2]):
            if b - a > 4:
                q = np.column_stack([p[a:b] + out[a:b] * 0.16, z[a:b] + 0.02])
                w.add(pillow_path(q, 0.62, 0.16, a))
        # 縫裡面的藍光
        for q in np.arange(2, s[-1], 7.5):
            e = shapely.line_interpolate_point(LineString(p), q)
            c = np.array(crack.representative_point().coords[0])
            d = unit(c - np.array([e.x, e.y]))
            at = np.array([e.x, e.y]) + d * 1.5
            if crack.buffer(-0.9).contains(Point(*at)) and not isle.buffer(0.4).contains(Point(*at)):
                w.lamps.append((V(*at, top - 5.4), (0.16, 0.72, 1.0), 70, 0.6))


def pillow_path(path, width, thick, seed):
    return kit.snow_on(path, width, thick, seed, over=0.0).on_vertices()


def forest(w, count=190):
    rng = np.random.default_rng(6)
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    base = [Point(x, y).buffer(r + 0.8) for x, y, r, _ in w.pads] + [Point(x, y).buffer(1.6) for _, x, y, _ in w.stood]
    yeti = Point(*w.yeti(0.5, 8.5)[:2]).buffer(9.5) if hasattr(w, 'yeti') else Polygon()
    cracks = [c.buffer(1.4) for c, _, _ in w.cracks]
    no = shapely.unary_union([lanes.buffer(3.2), POND.buffer(1.0), yeti, *cracks, *base])
    air = shapely.unary_union([LineString(kit.spline(np.array(h.fly), step=0.5)[:, :2]).buffer(2.6) for h in w.holes])
    no = no.union(air)
    shapely.prepare(no), shapely.prepare(lanes)
    (x0, y0), (x1, y1) = w.size
    at = []
    for _ in range(9000):
        x, y = rng.uniform(x0 + 2, x1 - 2), rng.uniform(y0 + 2, y1 - 2)
        if kit.N0(V(x + 13, y), 0.06, 2) < 0.04 + 0.12 * (np.hypot(x, y) < 24) or no.contains(Point(x, y)):
            continue
        s = rng.uniform(0.65, 1.45)
        if any((x - a) ** 2 + (y - b) ** 2 < (1.35 * (s + q)) ** 2 for a, b, q, _ in at):
            continue
        at.append((x, y, s, rng.uniform(0, 6.28)))
        if len(at) >= count:
            break
    w.trees = [[f'pine{i % 3}' if lanes.distance(Point(x, y)) < 13 else f'far{i % 2}', x, y, float(w.height(x, y)) - 0.12, yaw, s] for i, (x, y, s, yaw) in enumerate(at)]
    near = lanes.buffer(9)
    keep = shapely.unary_union([lanes.buffer(0.95), POND.buffer(0.2), yeti, *cracks, *[Point(x, y).buffer(r - 0.4) for x, y, r, _ in w.pads], *[Point(t[1], t[2]).buffer(0.8) for t in w.trees], *[Point(x, y).buffer(1.0) for _, x, y, _ in w.stood]])
    soft = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines]).buffer(1.7)
    rig.scatter(w, [rock((0.8, 0.65, 0.55), i, 1, 9).on_vertices() for i in range(6)], 60, keep, 11, (0.35, 1.5), near, -0.1, 0.12, bare=soft)
    rig.scatter(w, [m.cluster(0.8, 5, c, i + 60, 0.6) for i, c in enumerate((m.CYAN, m.VIOLET, m.CYAN))], 26, keep, 14, (0.5, 1.2), near, 0.0, 0.05, bare=soft)
    low = [v.straw(0.62, i) for i in range(4)] + [v.pine(0.95, 3, 3, wide=0.62, arms=(9, 6)), v.pine(1.0, 11, 3, wide=0.55, arms=(8, 5)), v.pine(1.7, 5, 5, wide=0.30, arms=(8, 5))]
    rig.scatter(w, low, 60, keep, 12, (0.7, 1.2), near, 0.0, 0.03, bare=soft)


HOLES = [h1, h2, h3, h4, h5]


def night():
    """夜空的光：頭上深藍、天邊亮一點。不能太綠，木頭會照成綠的"""
    import stage
    sky = stage.sky((0.065, 0.11, 0.27), (0.125, 0.205, 0.285), 0.85)
    r = next(n for n in sky.node_tree.nodes if n.type == 'VALTORGB').color_ramp
    r.elements[1].position = 0.70
    e = r.elements.new(0.30)
    e.color = (0.105, 0.19, 0.29, 1)
    return sky


def build(pick=None):
    w = World('aurora', ground, ((-64, -68), (70, 74)))
    w.cracks, w.pools, w.stood, w.glows, w.lamps, w.lit, w.strings, w.balls = [], [], [], [], [], [], [], []
    w.tune = dict(glow=3.0, tree=True)
    bare = lambda *a, **k: None
    w.styles.update(rope=rope_rail, gala=gala, mirror=mirror, bank=bank, brow=functools.partial(bank, over=True), cliff=cliff, tongue=tongue, furry=furry, palm=palm, crash=crash, bare=bare,
                    ice=functools.partial(curbs.ice, ends=True), lip=functools.partial(curbs.ice, high=0.10, thick=0.30, skirt=0.45, ends=True), rime=functools.partial(curbs.ice, high=0.045, thick=0.16, skirt=0.45),
                    hall=functools.partial(curbs.timber, high=0.42, thick=0.10, skirt=0.15, snow=0), rail=functools.partial(curbs.timber, high=0.08, thick=0.10, skirt=0.18, snow=0.5))
    w.sun = dict(toward=MOON, power=1.35, color=(0.58, 0.75, 1.0), angle=1.2)
    w.sun_flat = unit(V(*MOON))[2]
    w.sky_light = night
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    camp(w)
    for h in w.holes:
        h.finish(w.styles)
    line = lambda q, r: LineString(q).buffer(r)
    w.paths += [(line([(-26, 17), (-27, 24), (-34, 25)], 1.2), 0.7), (line([(-26, 17), (-18, 21), (-14, 23)], 1.2), 0.7)]
    w.solve()
    w.settle()
    glacier(w)
    ice = POND.buffer(1.5)
    w.add(rig.frozen(ice, LAKE, '#9fc4d8', snow=0.75))
    w.add(rig.mountains(w, 115, 440, 11, gaps=((np.pi / 2, 0.9, 0.35), (-1.3, 0.8, 0.3))))
    for part, x, y, yaw in w.stood:
        w.add(part.copy().put((x, y, float(w.height(x, y)) - 0.12), yaw))
    for x, y, high, color, power in w.glows:
        w.lamps.append((V(x, y, float(w.height(x, y)) + high), color, power, 0.35))
    for i, (x, y, yaw) in enumerate(w.lit):
        w.add(v.lamp(2.6, i + 3).put((x, y, float(w.height(x, y)) - 0.03), yaw))
    for tops, high in w.strings:
        string(w, tops, high)
    for i, (x, y) in enumerate(w.balls):
        z = float(w.height(x, y)) - 0.04
        w.add(m.snow_lantern(i).put((x, y, z), i * 1.1))
        w.lamps.append((V(x, y, z + 0.62), (1.0, 0.56, 0.24), 26, 0.14))
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = (pick[i] if pick else i + 1) + 9
        z = at[2] if getattr(h, 'sign_deck', False) else float(w.height(at[0], at[1])) + 0.05
        w.add(rig.tee_sign(n, h.name, h.par).put((at[0], at[1], z), h.yaw + yaw))
        lamp = V(at[0], at[1], z) + kit.rot(h.yaw + yaw) @ V(0.2, -1.3, 1.9)
        w.lamps.append((lamp, (1.0, 0.72, 0.44), 26, 0.2))
    for part, x, y, yaw in ((v.snowman(3), -21.5, 12.6, 0.4), (m.sled(1), -23.2, 14.2, 0.9), (v.woodpile(4, seed=2), -33.0, 24.0, 0.8), (v.barrel(3), -22.0, 28.0, 0.0), (v.crate(0.7, 4), -21.2, 28.6, 0.5)):
        w.add(part.put((x, y, float(w.height(x, y)) - 0.03), yaw))
    w.kinds = {f'pine{i}': v.pine(6, i * 3 + 1) for i in range(3)} | {f'far{i}': v.pine(6, i * 5 + 40, 6, arms=(8, 4), under=False) for i in range(2)}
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
