"""跳島（環島的後半場）：天剛黑，從小琉球開始一座島跳過一座島，最後在澎湖的煙火底下打進雙心石滬。五洞都很遠，靠跳台、飛魚、風獅爺和海浪飛過海。

    python scripts/golf/maps/islets.py [--quick] [--only 1,3] [--physics]
"""

import functools
import pathlib
import sys
import types

import numpy as np
import shapely
from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path[:0] = [str(pathlib.Path(__file__).resolve().parents[1]), str(pathlib.Path(__file__).resolve().parent)]
import curbs
import kit
import lane
import rig
from kit import V, box, hexa, join, lathe, smooth, spline, surface, tube, unit
from lane import Hole, gutter_section
from park import bare, wall_only
from rig import Frame, pad, turn_to
import islets_models as m
import pirate_models as pirate
import taiwan_models
import town
from taiwan import boost, egg, kicker, scoop, show_only, sign_at, stall
from toys import flush, lip, swept
from toys_models import coat
from world import World, log as log_

Z = V(0, 0, 1)
TURF = V(0.58, 0.98, 0.30)
WHITE = '#f1ede2'
BLUE = '#4fd8ff'
SIZE = ((-92, -84), (92, 88))
# 傍晚：太陽剛下去，西邊的天還亮著
SUN = (-0.78, -0.22, 0.42)

# ── 島 ──（中心, 半徑, 多高, 岸多陡, 歪）
ISLES = []


def isle(shape, high, beach=3.0, rough=0.5):
    """一座島：輪廓、頂上多高、從海邊爬到頂要幾公尺、多崎嶇"""
    shapely.prepare(shape)
    ISLES.append((shape, high, beach, rough))
    return shape


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    p = np.stack([x, y], -1)
    q = shapely.points(x, y)
    n = kit.N0(p, 0.11, 3)
    out = np.full(x.shape, -9.0)
    for shape, high, beach, rough in ISLES:
        d = shapely.distance(q, shape.boundary) * np.where(shapely.contains_properly(shape, q), 1, -1) + 0.5 * n
        z = np.interp(d, [-34, -14, -6, -2, 0], [-9, -5.2, -2.6, -0.8, 0])
        up = np.clip(d / beach, 0, 1)
        z = np.where(d > 0, high * (1 - (1 - up) ** 1.7) + rough * kit.N0(p + high * 7, 0.16, 3) * up, z)
        if high < 0:                                 # 淺淺的潟湖：整片都在水面下，邊上不會露出一圈沙
            z = np.minimum(z, high + rough * n)
        out = np.maximum(out, z)
    return out


# ── 10 小琉球 ──
def h1(w):
    """從珊瑚礁崖上起跳，落在花瓶岩頂；換個方向再跳一次，落到大海龜的背上"""
    h = Hole(w, '花瓶岩', 3, TURF)
    F = Frame(-66, -30, 6.8, turn_to((0, 0), (0.80, -0.60)))
    h.F = F
    h.tee = F(0, 0)
    isle(F.shape(shapely.union_all([translate(egg(8.5, 12.5, k=0.10), -1.5, 4.0), rect(-3.4, 8, 3.4, 15.4)])).buffer(0.5), 6.5, 2.6, 0.35)
    a = h.strip(F.pts([(0, 1.1), (0, 5, -0.15), (0, 9.4, -0.7), (0, 13.0, -0.8)]), 3.4, 'turf', left='coral', right='coral', step=0.5)
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], edge='coral')
    boost(w, h, a, 9.4, 11.4)
    r = kicker(h, F, 13.0, 3.4, 0.80, 3.4, z=-0.8, after=a, left='log', right='log')
    # 花瓶岩：頂上是一個碗，左前方的木台往下跳
    I, zi = 29.2, -1.5
    J = Frame(*F(0, I), F.yaw + np.radians(37))
    h.J, h.vase = J, J.o
    bowl = scoop(0.050, 5.8, (-0.60, -0.80), zi - 0.35, zi - 0.05, wide=(30, 70), stretch=2.2)
    top = shapely.union_all([egg(5.7, 5.9, k=0.03), rect(-1.5, 3, 1.5, 5.8)])
    r2 = kicker(h, J, 5.6, 2.8, 0.58, 3.0, z=float(bowl(0, 5.6)), left='log', right='log')
    boost(w, h, r2, 0.9, 8.2, long=1.7, n=2)
    back = lambda x, y: F.back(x, y)[1] - I
    h.patch(J.shape(top), J.height(bowl), gates=[r2.start], edge=lambda x, y: 'flush' if back(x, y) < -3.0 else 'coral', grid=0.55, ground=False)
    # 大海龜的背
    G = 18.8
    low = 1.55 - F.o[2]
    cup = (0.8, G + 1.0)
    shell = translate(egg(6.2, 6.8, k=0.0), 0, G)
    h.patch(J.shape(shell), J.height(scoop(0.030, 1, None, low, at=(0, G), stretch=1.1)), cup=tuple(J(*cup)[:2]), edge='shell', grid=0.55, ground=False)
    h.vase_top, h.shell = (top, bowl), (shell, scoop(0.030, 1, None, low, at=(0, G), stretch=1.1), G)
    h.ramps = [r, r2]
    h.guide = [h.tee, F(0, 5, -0.1), F(0, 9.4, -0.6), F(0, 13, -0.75), F(0, 16.4, 0.1), F(0, 20.0, 1.0), F(0, 24.0, 0.4), F(0, 27, zi + 0.2), J(0, 1.0, zi), J(0, 5.6, zi + 0.6), J(0, 8.4, zi + 1.2), J(0, 11.2, zi + 1.4), J(0, 14.6, zi + 0.1), J(0, 17.0, low + 0.2), J(*cup, low)]
    h.fly = [F(1.6, -4.8, 2.6), F(-7, 20, 3.4), J(8.5, 10, 1.6), J(5.5, 21, 0.6)]
    sign_at(h, F(-2.8, 1.5), 0.3)
    return h


# ── 11 蘭嶼 ──
def h2(w):
    """拼板舟的船頭就是跳台：飛進第二艘船裡，再讓飛魚載著跳過整片海"""
    h = Hole(w, '飛魚', 3, TURF)
    F = Frame(-13, -58, 1.7, turn_to((0, 0), (0.97, 0.24)))
    h.F = F
    h.tee = F(0, 0)
    isle(F.shape(translate(egg(9.0, 10.5, k=0.12), -1.0, 0.5)), 1.45, 4.0, 0.3)
    a = h.strip(F.pts([(0, 1.1), (0, 4), (0, 7.6)]), 3.2, 'turf', left='stone', right='stone')
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='stone')
    N = 6
    # 第一艘：船尾開著，船頭翹起來
    t = np.linspace(0, 1, 18)
    v = 7.6 + 10.0 * t
    z = 0.95 * np.clip((v - 13.4) / 4.2, 0, 1) ** 2 - 0.12 * np.sin(np.clip((v - 7.6) / 5.8, 0, 1) * np.pi)
    b = h.strip(F.pts(list(zip(0 * v, v, z))), 3.2, 'wood', section=lambda q, e: gutter_section(q, 0.55 * smooth(0.02, 0.22, e) * (1 - 0.62 * smooth(0.66, 1.0, e)), 0.6, N), after=a, left='gunwale', right='gunwale', ground=False, step=0.35)
    boost(w, h, b, 5.0, 11.2)
    # 第二艘：在海上等著接球
    B0, B1, zb = 23.0, 38.4, -1.05
    v = np.linspace(B0, B1, 30)
    z = zb + 0.45 * np.clip((B0 + 2.2 - v) / 2.2, 0, 1) ** 2 + 0.10 * np.clip((v - B1 + 2.0) / 2.0, 0, 1)
    wide = lambda e: 4.4 + 0.7 * np.sin(np.clip(e, 0, 1) * np.pi) ** 0.7 - 2.4 * smooth(0.66, 1.0, e)
    c = h.strip(F.pts(list(zip(0 * v, v, z))), 4.4, 'wood', section=lambda q, e: gutter_section(wide(e), 0.85, 0.85, N), left='gunwale', right='gunwale', ground=False, step=0.35)
    h.boats = [b, c]
    # 飛魚：在船頭張著嘴等
    G = 79.5
    low = 0.95 - F.o[2]
    ride = [(0, B1 + 0.35, zb + 0.35), (0, B1 + 1.4, zb + 0.1), (0, B1 + 2.8, zb - 1.0), (0, B1 + 4.4, zb - 1.7), (0, 45.0, -1.6), (0, 48.4, 1.2), (0, 51.4, 1.9), (0, 54.4, 0.6), (0, 57.0, -1.9), (0, 59.4, -1.9), (0, 62.4, 1.0), (0, 65.6, 2.3), (0, 68.8, 2.0), (0, 71.6, 1.0)]
    path = spline(np.array(F.pts(ride)), step=0.4)
    h.zones.append(dict(kind='carry', shape='box', at=F(0, B1 + 0.05, zb + 0.55), half=(1.0, 0.5, 0.7), yaw=F.yaw, path=[tuple(q) for q in path], speed=11.5, wait=0.55, exit=tuple(F.way(0, 5.6, -1.6))))
    h.mouth_v, h.mouth_z, h.G = B1 + 0.25, zb + 0.42, G
    cup = (-0.9, G + 0.6)
    body = translate(egg(5.6, 7.0, k=0.03), 0, G)
    h.patch(F.shape(body), F.height(scoop(0.028, 1, None, low, at=(0, G), stretch=1.25)), cup=tuple(F(*cup)[:2]), edge='stone', grid=0.55)
    isle(F.shape(translate(egg(9.5, 11.5, k=0.10), 1.0, G + 1.0)), 0.8, 3.0, 0.3)
    h.guide = [h.tee, F(0, 4), F(0, 7.6), F(0, 13.0, 0.0), F(0, 17.6, 1.1), F(0, 21, 2.0), F(0, 25, 1.1), F(0, 28.6, zb + 0.4), F(0, 33, zb + 0.2), F(0, B1, zb + 0.4), *[tuple(q) for q in path[4::9]], F(0, G - 4.0, low + 0.5), F(*cup, low)]
    h.fly = [F(1.6, -4.8, 2.4), F(6.5, 16, 4.2), F(9, 40, 4.6), F(10, 62, 5.0), F(5, G - 4, 2.0)]
    sign_at(h, F(-2.8, 1.5), 0.3)
    return h


# ── 12 金門 ──
def h3(w):
    """三尊風獅爺站在海裡，一口接一口把球吹過去"""
    h = Hole(w, '風獅爺', 3, TURF)
    F = Frame(68, -26, 3.4, turn_to((0, 0), (-0.13, 0.99)))
    h.F = F
    h.tee = F(0, 0)
    isle(F.shape(shapely.union_all([translate(egg(10.5, 10.5, k=0.10), 0.0, 1.0), rect(-3.6, 5, 3.6, 15.4)])).buffer(0.4), 3.15, 2.8, 0.25)
    a = h.strip(F.pts([(0, 1.1), (0, 6), (0, 13.0)]), 3.4, 'turf', left='brick', right='brick', step=0.6)
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], edge='brick')
    boost(w, h, a, 10.4, 11.4)
    r = kicker(h, F, 13.0, 3.4, 0.85, 3.4, after=a, left='log', right='log')
    # 風：往上托、往前送，兩邊往中間收
    rise = [26.0, 40.2, 54.4]
    for v in rise:
        h.zones.append(dict(kind='push', shape='box', at=F(0, v, 1.4), half=(3.6, 1.7, 3.2), yaw=F.yaw, push=(0, 0, 72.0), limit=6.6))
        h.zones.append(dict(kind='push', shape='box', at=F(0, v, 1.4), half=(3.6, 1.7, 3.2), yaw=F.yaw, push=tuple(F.way(0, 30.0)), limit=9.4))
        for s in (-1, 1):
            h.zones.append(dict(kind='push', shape='box', at=F(s * 1.95, v, 1.4), half=(1.65, 1.7, 3.2), yaw=F.yaw, push=tuple(F.way(-s * 40.0, 0)), limit=1.0))
    h.rise = rise
    G = h.G = 75.0
    low = 1.0 - F.o[2]
    cup = (0.8, G + 1.4)
    body = shapely.union_all([translate(egg(5.6, 6.6, k=0.03), 0, G), Polygon([(-4.2, 61.0), (4.2, 61.0), (5.3, G - 2), (-5.3, G - 2)])])
    bowl = scoop(0.028, 1, None, low, at=(0, G), stretch=1.25)
    zf = lambda u, v: np.where(np.asarray(v) < G, np.minimum(bowl(u, v), low + 0.35 + 0.02 * np.asarray(u) ** 2), bowl(u, v))
    h.patch(F.shape(body), F.height(zf), cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'flush' if F.back(x, y)[1] < 61.4 else 'brick', grid=0.6)
    isle(F.shape(shapely.union_all([translate(egg(11.0, 10.5, k=0.10), 0.5, G + 1.5), Polygon([(-5.4, 60.0), (5.4, 60.0), (7.5, G), (-7.5, G)])])).buffer(0.8).buffer(-0.3), 0.85, 3.0, 0.3)
    h.ramps = [r]
    h.guide = [h.tee, F(0, 6), F(0, 13, 0.05), F(0, 16.4, 0.95)]
    v0, z0 = 16.4, 0.85
    for q in rise:
        h.guide += [F(0, (v0 + q) / 2, 2.2 + 0.4 * (v0 > 20)), F(0, q, 0.4)]
        v0 = q
    h.guide += [F(0, 60.6, 2.4), F(0, 66, low + 0.6), F(0, 70, low + 0.4), F(*cup, low)]
    h.fly = [F(1.6, -4.8, 2.4), F(8, 20, 4.4), F(-10, 38, 5.0), F(11, 56, 4.6), F(5.5, G - 5, 1.6)]
    sign_at(h, F(-2.8, 1.5), 0.3)
    return h


# ── 13 馬祖 ──
def h4(w):
    """穿過花崗岩坑道，鑽進發著藍光的浪管，一路滑到盡頭飛出去"""
    h = Hole(w, '藍眼淚', 3, TURF)
    F = Frame(56, 66, 3.6, turn_to((0, 0), (-1.0, 0.03)))
    h.F = F
    h.tee = F(0, 0)
    isle(F.shape(shapely.union_all([translate(egg(9.5, 9.0, k=0.10), 0.0, 1.0), rect(-6.0, 4, 6.0, 20.0)])).buffer(1.2).buffer(-0.6), 3.3, 3.2, 0.4)
    a = h.strip(F.pts([(0, 1.1), (0, 5, -0.2), (0, 12, -1.3), (0, 18.0, -1.9), (0, 20.0, -1.95)]), 3.2, 'stone', left='granite', right='granite', step=0.5, tint=V(1.25, 1.22, 1.15))
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='granite')
    # 坑道的牆
    T0, T1 = 4.6, 19.4
    h.tunnel = (T0, T1)
    line = np.array([(0, 0), (5, -0.2), (12, -1.3), (18, -1.9), (20, -1.95)])
    fz = lambda q: np.interp(q, line[:, 0], line[:, 1])
    h.bed = fz
    for g0, g1 in zip(np.linspace(T0, T1, 7)[:-1], np.linspace(T0, T1, 7)[1:]):
        for s in (-1, 1):
            rig.hull(h.solid, np.array([F(s * (1.98 + a_), v_, fz(v_) + z_) for a_ in (0, 0.5) for v_ in (g0, g1) for z_ in (-0.4, 2.0)]), 'rail', 24)
    # 浪管：往左彎一個大弧，外側的浪一路捲到頭上
    N, R, turn = 21, 17.0, np.radians(84)
    lead = 5.0
    zl = -1.95
    C = F(-R, 20.0 + lead)[:2]
    arc = R * turn
    L = lead + arc
    base = np.arctan2(*(F(0, 20.0 + lead)[:2] - C)[::-1])
    pts = []
    for d in np.arange(0, L + 0.01, 0.4):
        if d < lead:
            pts.append(F(0, 20.0 + d, zl))
        else:
            e = base + (d - lead) / R
            pts.append(V(C[0] + R * np.cos(e), C[1] + R * np.sin(e), F.o[2] + zl))
    pts = np.array(pts)
    r, ang = 1.5, np.radians(np.linspace(-58, 165, N))
    px, pz = r * np.sin(ang), r * (1 - np.cos(ang))
    k = lambda e: smooth(0.2 / L, 7.4 / L, e) * (1 - smooth((L - 7.4) / L, (L - 0.4) / L, e))

    def section(_, e):
        m = k(e)
        return px * m + np.linspace(-0.5, 0.5, N) * 3.2 * (1 - m), pz * m
    b = h.strip(pts, 3.2, 'metal', section=section, step=0.35, look='water', tint='#2f7fc4', snow=0, after=a, ground=False, left=lambda e: 'foam' if k(e) < 0.5 else 'crest', right=lambda e: 'foam' if k(e) < 0.5 else 'crest')
    boost(w, h, b, 9.0, 10.2, wide=1.5, high=1.8, color=BLUE)
    boost(w, h, b, L - 3.2, 10.8, wide=1.6, high=1.5, color=BLUE)
    h.wave, h.curl, h.C, h.outer = b, k, C, np.linalg.norm(b.rings[len(b.rings) // 2, -1, :2] - C) > np.linalg.norm(b.rings[len(b.rings) // 2, 0, :2] - C)
    end = pts[-1]
    d = unit(pts[-1] - pts[-2])
    E = Frame(end[0], end[1], end[2], turn_to((0, 0), d))
    q = kicker(h, E, 0.0, 3.2, 0.72, 3.2, section=lambda q, e: (np.linspace(-1.6, 1.6, N), np.zeros(N)), after=b, mat='metal', left='foam', right='foam', look='water', tint='#2f7fc4', snow=0)
    h.E, h.kick = E, q
    G = h.G = 19.0
    low = 1.0 - E.o[2]
    cup = (-0.8, G + 1.0)
    body = shapely.union_all([translate(egg(5.4, 6.4, k=0.03), 0, G), Polygon([(-3.8, 8.0), (3.8, 8.0), (4.9, G - 2), (-4.9, G - 2)])])
    bowl = scoop(0.028, 1, None, low, at=(0, G), stretch=1.25)
    zf = lambda u, v: np.where(np.asarray(v) < G, np.minimum(bowl(u, v), low + 0.35 + 0.02 * np.asarray(u) ** 2), bowl(u, v))
    h.patch(E.shape(body), E.height(zf), cup=tuple(E(*cup)[:2]), edge=lambda x, y: 'flush' if E.back(x, y)[1] < 8.4 else 'granite', grid=0.6)
    isle(E.shape(shapely.union_all([translate(egg(10.0, 10.0, k=0.10), 0.5, G + 2.0), Polygon([(-4.6, 7.4), (4.6, 7.4), (7.0, G), (-7.0, G)])])).buffer(0.6).buffer(-0.2), 0.85, 3.0, 0.35)
    c = [p + Z * 0.05 for p in pts]
    h.guide = [h.tee, F(0, 5, -0.15), F(0, 12, -1.25), F(0, 18.0, -1.85), *[c[i] for i in np.linspace(4, len(c) - 1, 10).round().astype(int)], E(0, 3.2, 0.85), E(0, 7.0, 1.6), E(0, 10.6, 1.0), E(0, 13.6, low + 0.5), E(*cup, low)]
    h.fly = [F(1.6, -4.8, 2.4), F(-11, 9, 8.0), F(-12, 22, 6.5), E(8, 2, 4.4), E(5.5, G - 5, 1.8)]
    sign_at(h, F(-2.7, 1.5), 0.3)
    return h


# ── 14 澎湖 ──
def heart(a, b, n=56):
    """心形：尖端朝 -v、寬 2a、高 2b"""
    t = np.linspace(0, 2 * np.pi, n + 1)[:-1]
    x = np.sin(t) ** 3
    y = (13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)) / 15.0
    return Polygon(np.column_stack([a * x, b * (y + 0.17)])).buffer(0)


def h5(w):
    """翻過彩虹橋，從橋腳飛出去，落進雙心石滬；進洞的時候煙火一起放"""
    h = Hole(w, '花火節', 4, TURF)
    F = Frame(-46, 60, 1.7, turn_to((0, 0), (0.42, -0.91)))
    h.F = F
    h.tee = F(0, 0)
    isle(F.shape(translate(egg(10.0, 9.0, k=0.10), 0.0, 0.0)), 1.45, 3.0, 0.3)
    a = h.strip(F.pts([(0, 1.1), (0, 4), (0, 6.0)]), 3.4, 'turf', left='stone', right='stone')
    pad(h, F, 0, 0, 3.6, 2.2, [a.start], edge='stone')
    # 彩虹橋
    A0, A1, H = 6.0, 33.0, 4.3
    v = np.linspace(A0, A1, 46)
    z = H * np.sin(np.pi * (v - A0) / (A1 - A0)) ** 2
    z = np.where(v > (A0 + A1) / 2, np.maximum(z, 0.0), z)
    b = h.strip(F.pts(list(zip(0 * v, v, z))), 3.4, 'wood', look='gloss', tint=coat('#e8e4dc', 'gloss'), left='neon', right='neon', after=a, ground=False, step=0.4)
    boost(w, h, b, 1.6, 11.6)
    boost(w, h, b, 7.4, 9.0)
    c = h.strip(F.pts([(0, A1), (0, 35), (0, 37.4)]), 3.4, 'wood', look='gloss', tint=coat('#e8e4dc', 'gloss'), left='neon', right='neon', after=b, ground=False)
    boost(w, h, c, 2.4, 11.6)
    r = kicker(h, F, 37.4, 3.4, 0.82, 3.4, after=c, look='gloss', tint=coat('#e8e4dc', 'gloss'), left='neon', right='neon')
    h.arch, h.ramps, h.span, h.deck = b, [c, r], (A0, A1, H), lambda q, v=v, z=z: np.interp(q, v, z)
    # 雙心石滬
    low = 0.62 - F.o[2]
    C1, C2 = 54.0, 66.4
    one = translate(heart(7.2, 6.2), 0, C1)
    two = translate(heart(5.8, 5.0), 0, C2)
    h.pure = (one, two)
    body = shapely.union_all([one, two, rect(-1.5, C1 + 1.0, 1.5, C2 - 1.0), Polygon([(-2.6, 45.5), (2.6, 45.5), (4.4, C1 - 1.5), (-4.4, C1 - 1.5)])]).buffer(0.35).buffer(-0.35)
    cup = (0.0, C2 + 0.8)

    def zf(u, v):
        u, v = np.asarray(u, float), np.asarray(v, float)
        r1 = 0.012 * (u**2 + np.maximum(v - C1, 0) ** 2 * 0.2)
        r2 = 0.024 * (u**2 + (v - cup[1]) ** 2)
        m = smooth(C1 + 4.0, C2 - 3.0, v)
        return low + 0.18 * (1 - m) + r1 * (1 - m) + r2 * m
    h.patch(F.shape(body), F.height(zf), cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'flush' if F.back(x, y)[1] < 45.9 else 'weir', grid=0.55, fillet=0, ground=False)
    h.hearts, h.weirs = (C1, C2), zf
    isle(F.shape(shapely.union_all([translate(egg(11.0, 10.5, k=0.08), 0, C1 + 0.5), translate(egg(10.0, 9.0, k=0.08), 0, C2 + 0.5)])), -0.78, 3.0, 0.10)
    mids = [F(0, q, float(np.interp(q, v, z)) + 0.05) for q in np.linspace(8, A1, 9)]
    h.guide = [h.tee, F(0, 4), *mids, F(0, 37.4, 0.05), F(0, 40.8, 0.95), F(0, 44.5, 1.5), F(0, 48.5, 0.6), F(0, C1 - 1, low + 0.4), F(0, C1 + 5, low + 0.3), F(*cup, low)]
    h.fly = [F(1.6, -4.8, 2.6), F(-7, 14, 7.6), F(8, 32, 6.4), F(9, 48, 5.0), F(5.5, C2 - 4, 2.0)]
    sign_at(h, F(-2.8, 1.5), 0.3)
    return h


HOLES = [h1, h2, h3, h4, h5]


# ── 佈景 ──
WARM, COOL = (1.0, 0.66, 0.34), (0.22, 0.72, 1.0)


def rim_of(F, shape, zf, out=0.30, n=96):
    """一塊果嶺外緣的一圈點（世界座標、逆時針）：岩石、龜殼從這裡往外長"""
    r = shapely.geometry.polygon.orient(shape.buffer(out)).exterior
    q = np.array([r.interpolate(i / n, normalized=True).coords[0] for i in range(n)])
    e = np.array([shape.exterior.interpolate(shape.exterior.project(Point(*c))).coords[0] for c in q])
    z = np.asarray(zf(e[:, 0], e[:, 1]), float) * np.ones(n)
    return np.array([F(u, v, h) for (u, v), h in zip(q, z)])


def on(w, F, u, v, dz=0.0):
    """這個位置的地面"""
    p = F(u, v)
    return V(p[0], p[1], float(w.height(p[0], p[1])) + dz)


def whole(g):
    """有些模型回傳好幾樣東西：只要零件"""
    return join([q for q in g if isinstance(q, kit.Part)]).on_vertices() if isinstance(g, tuple) else g


def stand(w, F, part, u, v, yaw=0.0, s=1.0, dz=0.0, room=None):
    """站在地上的東西"""
    p = on(w, F, u, v, dz)
    w.add(part.put(p, F.yaw + yaw, s))
    if room:
        w.taken.append(Point(p[0], p[1]).buffer(room))
    return p


def grow(w, F, rows):
    """一棵一棵種：（種類, u, v, 大小）"""
    for i, (k, u, v, s) in enumerate(rows):
        p = F(u, v)
        w.planted.append((k, p[0], p[1], (i * 2.4 + u) % 6.28, s))


def string(w, posts, n=9, sag=0.5, colors=('#ffd38a',), pole=True, r=0.05):
    """一根一根的桿子中間拉燈泡"""
    for i, p in enumerate(posts):
        if pole:
            w.add(m.rod((p[0], p[1], p[2] - 2.6), p, 0.035, '#8a6a4a', 'wood', 6))
        if i:
            w.add(m.bulbs(posts[i - 1], p, n, sag, colors, r))
            w.lamps.append(((np.asarray(posts[i - 1]) + p) / 2 - Z * (sag + 0.1), WARM, 14, 0.5))


def foam(hole, path, out, up, ring, high, thick, skirt, **k):
    """海浪的矮牆：往上捲的地方慢慢變薄，才不會倒掛在頭上（只有樣子，碰撞還是一樣高）"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    look = types.SimpleNamespace(show=hole.show, world=hole.world, curb_solid=lambda *_: None)
    lean = np.abs((up * unit(out * [1, 1, 0])).sum(1))
    swept(look, path, out, up * smooth(0.60, 0.25, lean)[:, None], ring, high, thick, skirt, **k)


def swell(edge, way, base, k, out, seed=0, low=-0.12):
    """水面從球道的邊緣斜斜滑進海裡。`way`：每一點往外的方向，`k`：每一點伸多遠（0～1）"""
    s = np.linspace(0, 1, 9)
    n = len(edge)
    d = out * np.asarray(k)[:, None] * s
    top = edge[:, 2:3]
    z = low + (top - low) * (1 - s) ** 1.55
    p = np.dstack([edge[:, :1] + way[:, :1] * d, edge[:, 1:2] + way[:, 1:2] * d, z])
    p[..., 2] += 0.09 * kit.N0(p.reshape(-1, 3) * 0.7 + seed, 1, 3).reshape(n, 9) * np.sin(np.pi * s)
    g = m.up_side(surface(p, 'gloss'))
    q = np.tile(s, n)
    c0, c1, c2 = coat('#c9f2ff', 'gloss'), coat('#3fb2dc', 'gloss'), coat('#14507f', 'gloss')
    a, b = smooth(0.0, 0.30, q + 0.12 * kit.N0(g.p * 1.2, 1, 2))[:, None], smooth(0.25, 0.85, q)[:, None]
    g.tint = (c0 * (1 - a) + c1 * a) * (1 - b) + c2 * b
    f = smooth(0.30, 0.52, kit.N0(g.p * [1.0, 1.0, 2.2] + 5, 1, 3))[:, None] * (1 - b) * 0.6
    g.tint = g.tint * (1 - f) + c0 * f
    return g.on_vertices()


# ── 10 ──
def dress1(w, h):
    F, J = h.F, h.J
    top, bowl = h.vase_top
    shell, back, G = h.shell

    def make():
        # 花瓶岩
        rim = rim_of(J, top, bowl, 0.10)
        u, v = J.back(rim[:, 0], rim[:, 1])
        rim[:, 2] -= 0.45 * smooth(2.3, 1.7, np.abs(u)) * (v > 4.0)     # 岩石不能從出口的木台冒出來
        w.add(m.vase(rim, seed=3))
        for i, (a, r, k) in enumerate(((1.9, 6.2, 'hib'), (2.5, 6.3, 'leaf'), (3.9, 6.3, 'leaf'), (-1.15, 6.2, 'hib'), (-0.75, 6.4, 'leaf'), (2.2, 6.6, 'leaf'), (-0.95, 6.7, 'leaf'))):
            u, v = r * np.cos(a), r * np.sin(a)
            z = float(bowl(u * 0.92, v * 0.92)) - 0.15
            g = pirate.hibiscus(0.8, i, '#e0486a') if k == 'hib' else pirate.bigleaf(0.8, i, '#6fae42', 8, 0.25)
            w.add(g.on_vertices().put(J(u, v, z), i * 1.3))
        for v in (6.7, 8.1):
            rig.piles(w, [J(u, v)[:2] for u in (-1.30, 1.30)], J.o[2] + float(bowl(0, 5.6)) + 0.58 * ((v - 5.6) / 2.8) ** 2 - 0.10, 0.10, '#a08868')
        rig.piles(w, [F(u, v)[:2] for v in (14.4, 16.0) for u in (-1.45, 1.45)], F.o[2] - 0.72, 0.12, '#a08868')
        # 大海龜：頭朝著發球台那邊，不會撞到跳台
        w.add(m.scutes(rim_of(J, shell, back)))
        lean = np.radians(62)
        T = Frame(*J(0, G)[:2], 0.0, J.yaw - lean)
        turned = lambda u, v: (u * np.cos(lean) + v * np.sin(lean), v * np.cos(lean) - u * np.sin(lean) + G)
        w.add(m.lay_lines(T, rotate(translate(shell, 0, -G), np.degrees(lean), origin=(0, 0)).buffer(-0.35), lambda u, v: back(*turned(np.asarray(u), np.asarray(v))) + J.o[2]))
        neck = T(0, -6.3, 0.62)
        s = lane.Solid()
        head = m.turtle_head().turn(-0.10, 0).scale(1.12)
        rig.hull(s, head.p[head.p[:, 1] < 0.4] @ kit.rot(T.yaw).T + neck, 'rail', 90)
        h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=neck, period=9.0, phase=0.0, amount=0.16, solid=rig.pack(s), show=[head.put(neck, T.yaw)], light=T(0, -9.0, 3.4)))
        for k, (u, v, yaw, long, wide, amount, ph) in enumerate(((6.0, -3.4, 0.10, 5.0, 1.5, 0.20, 0.0), (-6.0, -3.4, -0.10, 5.0, 1.5, 0.20, 0.5), (4.9, 4.6, 0.72, 2.7, 1.1, 0.12, 0.3), (-4.9, 4.6, -0.72, 2.7, 1.1, 0.12, 0.8))):
            side = 1 if u > 0 else -1
            o = T(u, v, 0.42)
            part = m.flipper(long, wide, k, side).put(o, T.yaw + yaw)
            show_only(h, part, o, T(u * 1.35, v + 1.0, 2.2), kind='swing', axis=tuple(T.way(0, 1)), amount=amount * side, period=4.6, phase=ph)
        w.add(m.ball((0, 0, 0), 0.5, m.SKIN).put((0, 0, 0)).on_vertices().put(T(0, 7.6, 0.15)))
        # 小海龜
        for i, (u, v, r, T, k) in enumerate(((7.5, 12.0, 2.2, 21, 1.1), (-7.0, 21.0, 2.6, 25, 0.95), (6.0, 27.5, 2.0, 19, 0.8), (-6.5, 33.0, 2.4, 23, 1.0))):
            c = F(u, v)
            q = np.linspace(0, 2 * np.pi, 41)[:-1] * (1 if i % 2 else -1)
            path = np.column_stack([c[0] + r * 1.5 * np.cos(q), c[1] + r * np.sin(q), 0.02 + 0.05 * np.sin(q * 5)])
            show_only(h, m.turtle(i, k).turn(np.pi / 2), (0, 0, 0), [V(c[0], c[1], 1.6)], kind='track', track=path, period=float(T), phase=0.27 * i)
        # 發球台：衝浪小店、陽傘、椰子樹
        hut = pirate.hut(3.6, 2.8, 1.9, 0.35, 4, '#5aa7a0', '小琉球', porch=0.9)
        stand(w, F, whole(hut), -5.6, 3.6, -1.25, 1.0, 0.0, 3.0)
        stand(w, F, taiwan_models.parasol('#e8623a', 0.95), 4.6, 2.6, 0.6, 1.1, 0.0, 1.2)
        for i, c in enumerate(('#e8623a', '#f3c23a', '#3aa6b8')):
            stand(w, F, board(c, i), 3.5 + 0.42 * i, 6.4, 0.25 * i, 1.0, -0.05)
        w.add(whole(pirate.rowboat(3.4, 0.9, 3, '#d9583a')).put(on(w, F, 9.6, 6.5, 0.05), F.yaw + 0.9))
        a, b, c, d = F(-2.9, -1.6, 2.5), F(-3.0, 4.6, 2.5), F(-3.0, 9.8, 2.0), F(3.0, 9.8, 2.0)
        string(w, [a, b, c], 9, 0.45)
        string(w, [F(3.0, -1.6, 2.5), F(3.0, 4.6, 2.5), d], 9, 0.45)
        w.lamps.append((F(-4.4, 3.4, 1.7), WARM, 40, 0.3))
        for i in range(16):
            u, v = np.random.default_rng(i).uniform((-9, -6), (9, 34))
            p = F(u, v)
            z = float(w.height(p[0], p[1]))
            if -1.4 < z < -0.25:
                w.add(pirate.coral(0.55, ('#e0584a', '#e8a13a', '#c85aa0')[i % 3], i).on_vertices().put((p[0], p[1], z), i))
        w.lamps += [(J(0, G, -1.0), (0.75, 0.9, 1.0), 60, 1.2), (J(0, 1.0, 1.6), (0.75, 0.9, 1.0), 50, 1.2)]
    w.later.append(make)
    grow(w, F, [('palm0', -4.2, -2.2, 1.0), ('palm1', 5.0, -1.2, 0.95), ('palm0', 6.4, 5.2, 0.9), ('palm1', -8.0, 6.6, 1.0), ('palm0', -4.4, 8.4, 0.85), ('palm1', 4.8, 9.4, 0.8), ('palm0', -8.6, 0.6, 1.1), ('palm1', 1.8, -5.6, 1.0), ('palm0', -2.6, -6.0, 0.9)])
    grow(w, F, [('bush0', 3.2, 1.6, 0.9), ('hib', -3.4, 6.6, 1.0), ('hib', 3.0, 4.6, 0.9), ('bush1', 2.9, 11.8, 0.9), ('bush0', -2.9, 12.2, 1.0), ('hib', 5.6, 7.6, 1.1), ('bush1', -6.8, 8.4, 1.2), ('bush0', 7.6, 2.0, 1.2), ('hib', -5.6, -3.4, 1.0), ('bush1', 3.4, -3.6, 1.0)])


def board(color, seed=0):
    """插在沙裡的衝浪板"""
    t = np.linspace(0, np.pi, 15)
    p = np.column_stack([0.27 * np.sin(t) ** 0.75, 0 * t, 1.05 - 1.05 * np.cos(t)])
    q = np.vstack([p, (p * [-1, 1, 1])[1:-1][::-1]])
    s = Polygon(q[:, [0, 2]])
    g = [kit.plate(s, -0.035, 0.035, 'gloss', coat(color, 'gloss')), kit.plate(s.intersection(rect(-0.05, -1, 0.05, 3)), -0.04, 0.04, 'gloss', coat(WHITE, 'gloss'))]
    return join(g).turn(0.12, 0).on_vertices()


# ── 11 ──
def dugout(F, st, prow, stern, under=np.inf):
    """照著球道的邊做拼板舟的外殼（局部座標）。`under`：船底至少這麼低（浮在海上的要吃水，船殼也才不會切進球道）"""
    a, b = st.rings[:, 0], st.rings[:, -1]
    (u0, v0), (u1, v1) = F.back(a[:, 0], a[:, 1]), F.back(b[:, 0], b[:, 1])
    mid = st.rings[:, st.rings.shape[1] // 2, 2] - F.o[2]
    top = np.maximum(a[:, 2], b[:, 2]) - F.o[2] + 0.16
    return m.tatala((v0 + v1) / 2, np.abs(u1 - u0) / 2 + 0.17, top, np.minimum(np.minimum(mid - 0.42, top - 0.75), under), prow, stern, lid=mid[-1] - 0.05)


def dress2(w, h):
    F = h.F
    one, two = h.boats

    def make():
        e = float(one.rings[-1, 0, 2]) - F.o[2]
        w.add(dugout(F, one, (20.4, e + 0.42), None).put(F.o, F.yaw))
        q = two.rings[0]
        w.add(dugout(F, two, None, (20.7, float(q[0, 2]) - F.o[2] + 0.62), -F.o[2] - 0.32).put(F.o, F.yaw))
        # 會載著球跳的大飛魚
        long, gape = 5.0, 0.2
        reach = 0.455 * long
        o = F(0, h.mouth_v + reach, h.mouth_z)
        fish = m.flyfish(long, gape, 0.9, 2)
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, 0.06), period=3.6, phase=0.0, hold=0.02, solid=tiny(o), show=[fish.put(o, F.yaw + np.pi)], light=o + Z * 1.9))
        w.marks.append(dict(kind='flyfish', at=o, hole=1, mover=len(h.movers) - 1, zone=len(h.zones) - 1, face=F.way(0, -1), size=reach))
        # 一群一群跳出水面的飛魚：繞著水底下的軸轉，只有一段路在水面上
        small = m.flyfish(1.0)
        for i, (u, v, yaw, r, T, ph) in enumerate(((5.6, 24.0, 0.15, 2.7, 5.2, 0.0), (6.4, 25.2, 0.15, 2.5, 5.2, 0.07), (5.0, 26.6, 0.2, 2.6, 5.2, 0.15), (-5.8, 30.0, -0.2, 2.8, 5.8, 0.5), (-6.8, 31.2, -0.2, 2.5, 5.8, 0.58), (5.2, 50.0, 0.1, 3.0, 5.0, 0.2), (6.3, 51.5, 0.1, 2.7, 5.0, 0.28), (4.4, 52.6, 0.1, 2.6, 5.0, 0.36), (-5.2, 57.0, -0.1, 3.0, 5.4, 0.7), (-6.2, 58.4, -0.1, 2.7, 5.4, 0.78))):
            B = Frame(*F(u, v)[:2], -1.45, F.yaw + yaw)
            show_only(h, small.put(B(0, 0, r), B.yaw), B.o, [B(0, 0, r + 1.0)], kind='spin', axis=tuple(-B.way(1, 0)), period=T, phase=ph)
        # 發球的小島：曬飛魚、涼亭、停在沙灘上的船
        for u, v, yaw in ((-5.4, 2.0, 0.5), (-5.0, 6.0, 0.1), (5.6, 1.4, -0.3)):
            stand(w, F, m.fish_rack(9, 3.0, int(v)), u, v, yaw + np.pi / 2, 1.0, 0.0, 1.6)
        hut = pirate.hut(3.4, 2.8, 1.7, 0.75, 9, '#8a5a3c', None, porch=0.8)
        stand(w, F, whole(hut), 6.6, -3.6, 0.9, 1.0, 0.0, 3.0)
        t = np.linspace(0, 1, 12)
        canoe = m.tatala(np.linspace(-1.1, 1.1, 12), 0.42 + 0.10 * np.sin(np.pi * t), np.full(12, 0.62), np.full(12, 0.02), (2.3, 1.45), (-2.3, 1.45), 3)
        for u, v, yaw in ((-8.6, -1.6, 0.4), (-8.0, 4.4, 0.7), (8.6, 4.6, -0.5)):
            stand(w, F, canoe, u, v, yaw, 1.0, 0.02, 1.4)
        G = h.G
        for u, v, yaw in ((-7.6, G - 1.0, 0.1), (-7.2, G + 4.0, -0.4), (7.4, G + 3.0, 0.3)):
            stand(w, F, m.fish_rack(9, 3.0, int(v) + 3), u, v, yaw + np.pi / 2, 1.0, 0.0, 1.6)
        hut = pirate.hut(3.8, 3.0, 1.8, 0.8, 5, '#a8432f', '飛魚季', porch=0.9)
        stand(w, F, whole(hut), 0.6, G + 11.0, 0.0, 1.0, 0.0, 3.2)
        stand(w, F, canoe, 7.8, G - 3.6, -0.7, 1.0, 0.02, 1.4)
        string(w, [F(-6.1, G - 4.4, 1.6), F(-6.6, G + 2.0, 1.8), F(-4.2, G + 8.0, 1.9), F(1.6, G + 8.9, 1.9), F(5.6, G + 6.6, 1.8)], 9, 0.5)
        string(w, [F(-2.8, -2.0, 2.4), F(-2.9, 5.2, 2.4)], 10, 0.5), string(w, [F(2.8, -2.0, 2.4), F(2.9, 5.2, 2.4)], 10, 0.5)
        w.lamps += [(F(0, G, 3.0), (0.8, 0.9, 1.0), 60, 1.2), (F(0, 31, 2.4), (0.8, 0.9, 1.0), 60, 1.2), (F(0, 12.0, 3.0), (0.8, 0.9, 1.0), 40, 1.0), (F(5.2, -2.6, 1.6), WARM, 40, 0.3), (F(0.4, G + 9.2, 0.6), WARM, 40, 0.3)]
        rig.puff(w, F(0, h.mouth_v - 0.3, h.mouth_z + 0.2), 'Drop', (0, 0, 0.8), (1.0, 0.4, 0.1), 0.5, 0.10, 0.7, ('#e6fbff', '#bfeaf6'), 1.0, 0.7, 5.0, 7)
    w.later.append(make)
    G = h.G
    grow(w, F, [('palm0', -4.4, -3.6, 1.0), ('palm1', 3.6, -4.8, 1.0), ('palm1', -7.6, 7.6, 0.9), ('palm0', 5.2, 6.0, 0.8), ('palm0', 8.4, 0.6, 1.0), ('palm1', 7.6, G + 7.6, 1.0), ('palm0', -5.6, G + 8.6, 1.05), ('palm1', -9.0, G + 1.6, 0.9), ('palm0', 9.4, G + 0.6, 0.95)])
    grow(w, F, [('leaf', 3.2, 2.4, 0.9), ('leaf', -3.2, 3.6, 0.9), ('leaf', -3.4, -2.0, 1.0), ('bush0', 4.2, 4.2, 1.0), ('leaf', 6.6, G + 4.8, 1.1), ('leaf', -6.6, G + 6.2, 1.1), ('bush1', 6.4, G - 5.0, 1.0), ('bush0', -6.4, G - 4.4, 1.0), ('leaf', 3.6, G + 8.8, 1.0), ('leaf', -2.6, G + 9.4, 1.0)])


def tiny(o):
    """幾乎沒有碰撞的殼，埋在很深的地方"""
    s = lane.Solid()
    rig.cube(s, (o[0] - 0.05, o[1] - 0.05, -60.0), (o[0] + 0.05, o[1] + 0.05, -59.9), 'rail')
    return rig.pack(s)


# ── 12 ──
def dress3(w, h):
    F, G = h.F, h.G

    def make():
        for i, (v, top) in enumerate(zip(h.rise, (-0.75, 0.90, 2.90))):
            foot = top - 5.20
            o = F(0, v + 0.35, foot)
            g = m.lion(0.75, 0.095, stand=False)
            w.add(g.put(o, F.yaw))
            rig.hull(h.solid, kit.thin(g, 0.2).p @ kit.rot(F.yaw).T + o, 'rail', 90)
            w.add(m.mound(2.7, -2.2 - max(foot + F.o[2], 0), i + 2).put(o + Z * 0.02) if foot + F.o[2] > -0.4 else m.mound(3.0, -1.9, i + 2).put(V(o[0], o[1], -0.35)))
            a = F(0, v - 0.2, top - 0.2)
            up = tuple(F.way(0, 1.2, 6.2))
            rig.puff(w, a, 'Streak', up, (0.55, 0.55, 0.15), 0.9, 0.75, 0.9, ('#ffffff', '#e8f6ff'), 1.1, 0.34, 0.0, 20)
            rig.puff(w, a, 'Puff', up, (0.45, 0.45, 0.1), 0.9, 0.95, 1.1, ('#ffffff', '#dfeef6'), 1.0, 0.15, 0.0, 9)
            w.marks += [dict(kind='coil', at=F(0, v, top + 0.8), size=(0, 4, 7)[i], reach=2.4), dict(kind='motor', at=a, size=3.0)]
            w.lamps.append((F(1.9, v - 4.2, max(top + 0.6, 0.2)), (1.0, 0.86, 0.66), 70, 0.6))
        # 村子：閩南古厝、高粱田、看家的風獅爺
        near_ = m.minnan(4.2, 3.0, 1.85, 3)
        for part, u, v, yaw in ((near_, -6.6, 2.2, -1.35), (m.minnan(3.8, 2.8, 1.8, 5), 6.8, 0.6, 1.45), (m.minnan(3.6, 2.8, 1.8, 8, coarse=True), 7.0, 5.4, 1.6)):
            stand(w, F, part, u, v, yaw, 1.0, 0.0, 2.9)
        stand(w, F, m.lion(0.0, 0.13), 3.3, 1.9, -0.45, 0.42, 0.10, 0.8)
        for i, (u, v) in enumerate(((-3.3, 5.0), (3.3, 7.6), (-3.3, 10.6))):
            stand(w, F, town.stone_lamp(0.62, i, 1.0).on_vertices(), u, v, 0.0)
            w.lamps.append((F(u * 0.9, v, 1.0), WARM, 26, 0.2))
        string(w, [F(-2.7, -2.0, 2.5), F(-2.9, 4.0, 2.4)], 9, 0.5), string(w, [F(2.7, -2.0, 2.5), F(2.9, 6.0, 2.4)], 10, 0.5)
        # 莒光樓和沙灘上的軌條砦
        stand(w, F, m.juguang(), 0.6, G + 10.4, 0.0, 1.0, 0.0, 4.6)
        w.lamps += [(F(0.6, G + 6.4, 1.2), WARM, 120, 0.6), (F(0, G, 2.0), (1.0, 0.9, 0.75), 60, 1.2), (F(-6.0, 2.0, 2.6), WARM, 40, 0.3), (F(6.0, 1.0, 2.6), WARM, 40, 0.3)]
        for u, v, yaw, n in ((-7.4, 63.5, 0.35, 5), (7.2, 63.0, -0.35, 5), (0.0, 57.6, 0.0, 6), (-10.6, 70.0, 1.0, 4), (10.8, 70.5, -1.0, 4)):
            p = F(u, v)
            z = float(w.height(p[0], p[1]))
            w.add(m.rails_beach(n, int(v) + n).put((p[0], p[1], max(z, -0.55) + 0.05), F.yaw + yaw))
        for s, v in ((-1, G + 4.4), (1, G + 4.4)):
            stand(w, F, m.lion(0.0, 0.13, cape='#d9a53a' if s > 0 else m.RED), s * 6.2, v, -s * 0.5, 0.42, 0.10, 0.8)
    w.later.append(make)
    grow(w, F, [('pine0', -9.0, -1.6, 1.0), ('pine1', 9.2, 3.0, 1.0), ('pine0', 4.0, -4.6, 1.0), ('pine1', -5.0, -4.0, 1.0), ('pine0', -8.8, 6.6, 0.8), ('pine1', -7.4, G + 6.0, 1.1), ('pine0', 8.4, G + 6.6, 1.1), ('pine0', -9.2, G + 2.6, 0.9), ('pine1', 9.6, G + 2.0, 0.95), ('pine1', -4.8, G + 12.6, 1.0), ('pine0', 6.0, G + 13.0, 1.0)])
    grow(w, F, [('bush0', 4.4, 3.4, 0.9), ('bush1', -4.0, -1.4, 0.9), ('bush0', -6.4, G - 5.0, 1.0), ('bush1', 6.6, G - 4.0, 1.0), ('hib', -6.2, G + 6.6, 1.0), ('hib', 6.6, G + 6.4, 1.0)])
    rng = np.random.default_rng(12)
    for side, (a, b, c, d) in ((-1, (-7.6, 5.4, -3.2, 12.4)), (1, (3.0, 9.0, 5.4, 13.0))):
        for u in np.arange(a, c, 0.62):
            for v in np.arange(b, d, 0.62):
                grow(w, F, [(f'corn{rng.integers(3)}', u + rng.uniform(-0.12, 0.12), v + rng.uniform(-0.12, 0.12), rng.uniform(0.8, 1.1))])


# ── 13 ──
def dress4(w, h):
    F, E, G = h.F, h.E, h.G
    T0, T1 = h.tunnel
    b, c = h.wave, h.kick
    w.marks += [dict(kind='stream', at=b.rings[int(len(b.rings) * q)].mean(0), size=4.0) for q in (0.15, 0.5, 0.85)]

    def make():
        w.add(m.granite_tunnel(T0, T1, h.bed, seed=2).put(F.o, F.yaw))
        for v in (6.6, 10.6, 14.6, 18.2):
            z = float(h.bed(v))
            for s in (-1, 1):
                w.add(m.ball((0, 0, 0), 0.09, '#7fe4ff', 'glow', 1).scale(1.0).put(F(s * 1.84, v, z + 0.62)))
            w.lamps.append((F(0, v, z + 2.0), COOL, 34, 0.5))
        # 坑道兩旁發光的水
        for s in (-1, 1):
            q = np.linspace(T0 + 0.3, T1 - 0.3, 24)
            p = np.stack([np.array([F(s * (1.62 + 0.0), v, float(h.bed(v)) + 0.335) for v in q]), np.array([F(s * 1.96, v, float(h.bed(v)) + 0.335) for v in q])], 1)
            g = m.up_side(surface(p, 'glow', tint=hexa('#35c9ff') * 1.3))
            w.add(g.on_vertices())
        # 大浪
        e = np.linspace(0, 1, len(b.rings))
        k = h.curl(e)
        out_, in_ = (b.rings[:, -1], b.rings[:, 0]) if h.outer else (b.rings[:, 0], b.rings[:, -1])
        way = unit(np.column_stack([b.rings[:, b.rings.shape[1] // 2, :2] - h.C, 0 * e]))
        # 兩邊的水面往跳台多蓋一點，交接的地方才不會露出縫
        far = c.rings[1:9]
        more = lambda q, j: np.vstack([q, far[:, j]])
        o, i = (-1, 0) if h.outer else (0, -1)
        side = np.vstack([way, way[-1:].repeat(len(far), 0)])
        fade = smooth(0, 1, np.linspace(0, 1, len(far) + 1)[1:])          # 收進跳台旁邊的水面底下
        w.add(m.billow((more(out_, o), side, np.r_[np.maximum(k, 0.30), 0.30 - 0.72 * fade]), 4))
        w.add(swell(more(in_, i), -side, None, np.r_[0.55 + 0.45 * k, 0.55 - 0.40 * fade], 4.2, 7))
        w.add(m.froth(out_[k > 0.30], Z * 0.06, 0.15, 5))
        # 浪裡一條一條的藍光
        rng = np.random.default_rng(3)
        n = b.rings.shape[1]
        for i in range(26):
            j = rng.integers(3, n - 3)
            a0 = rng.integers(4, len(e) - 16)
            r = b.rings[a0:a0 + int(rng.integers(8, 15)), j]
            nrm = np.cross(np.gradient(b.rings[:, j], axis=0)[a0:a0 + len(r)], (b.rings[a0:a0 + len(r), j + 1] - b.rings[a0:a0 + len(r), j - 1]))
            nrm = unit(nrm) * np.sign((unit(nrm) * Z).sum(1).mean() if j < n * 0.6 else 1)
            t = np.linspace(0, 1, len(r))
            side = unit(b.rings[a0:a0 + len(r), j + 1] - b.rings[a0:a0 + len(r), j - 1])
            wd = 0.045 * np.sin(np.pi * t)[:, None] + 0.004
            up = nrm if (nrm * (b.rings[a0:a0 + len(r)].mean(1) - r)).sum() > 0 else -nrm
            w.add(m.both_sides(surface(np.stack([r - side * wd + up * 0.03, r + side * wd + up * 0.03], 1), 'glow', tint=hexa(('#1fa8ff', '#38d8ff', '#1f7dff')[i % 3]) * 1.25), 1.0, 0.004).on_vertices())
        for i in range(2, len(e) - 2, 9):
            mid = b.rings[i, n // 2]
            w.lamps.append((mid + Z * 1.3 + (in_[i] - mid) * 0.3, COOL, 34, 0.4))
            rig.puff(w, out_[i] + Z * 0.1, 'Drop', tuple(-way[i] * 1.0 + Z * 0.8), (0.4, 0.4, 0.1), 0.7, 0.11, 0.9, ('#dffaff', '#7fe0ff'), 1.2, 0.8, 6.0, 8)
        q = c.rings
        l, r, n = q[:, 0], q[:, -1], q.shape[1]
        side, front = unit((r[-1] - l[-1]) * [1, 1, 0]), E.way(0, 1)
        turn = lambda s, k: np.array([unit(s * side * np.cos(a) + front * np.sin(a)) for a in np.linspace(0, np.pi / 2, k)])
        edge = np.vstack([l - side * 0.24, np.repeat(l[-1:] - side * 0.12, 7, 0), q[-1, ::4], np.repeat(r[-1:] + side * 0.12, 7, 0), (r + side * 0.24)[::-1]])
        ways = np.vstack([np.tile(-side, (len(l), 1)), turn(-1, 7), np.tile(front, (len(q[-1, ::4]), 1)), turn(1, 7)[::-1], np.tile(side, (len(r), 1))])
        w.add(swell(edge, ways, None, np.ones(len(edge)), 2.6, 9))
        # 藍眼淚：靠岸的水面一閃一閃
        for i in range(34):
            u, v = rng.uniform((-9, 6), (13, 46)) if i < 20 else rng.uniform((-9, -4), (9, 30))
            p = (F if i < 20 else E)(u, v)
            z = float(w.height(p[0], p[1]))
            if -3.0 < z < -0.1:
                rig.puff(w, V(p[0], p[1], 0.06), 'Star', (0, 0, 0.12), (1.5, 1.5, 0.02), 0.10, 0.22, 1.8, ('#3fc8ff', '#7ff0ff'), 1.7, 0.9, 0.0, 4)
        # 芹壁的石頭屋
        for i, (u, v, yaw, L, D, f) in enumerate(((-5.6, 1.0, -1.2, 3.0, 2.5, 2), (-5.4, -3.2, -0.9, 2.6, 2.4, 2), (5.6, 0.4, 1.3, 3.2, 2.5, 2), (5.2, -3.8, 1.0, 2.7, 2.3, 3), (-0.6, -6.4, np.pi, 3.4, 2.6, 2), (-8.2, 4.8, -1.4, 2.6, 2.2, 1), (8.2, 4.2, 1.5, 2.6, 2.4, 2))):
            stand(w, F, m.qinbi(L, D, f, i), u, v, yaw, 1.0, 0.0, 2.2)
        string(w, [F(-2.6, -2.0, 2.4), F(-2.7, 3.4, 2.2)], 8, 0.45), string(w, [F(2.6, -2.0, 2.4), F(2.7, 3.4, 2.2)], 8, 0.45)
        # 燈塔
        stand(w, E, taiwan_models.lighthouse(6.0), 0.8, G + 9.6, 0.0, 0.92, 0.0, 3.6)
        w.lamps += [(E(0, G, 3.2), (0.85, 0.92, 1.0), 60, 1.2), (E(0.8, G + 5.4, 2.4), WARM, 60, 0.5)]
        for i, (u, v, yaw, L, D, f) in enumerate(((-7.4, G + 3.4, -1.3, 2.8, 2.4, 2), (7.6, G + 4.0, 1.3, 2.8, 2.4, 1), (-5.6, G + 8.0, -0.6, 2.6, 2.2, 1))):
            stand(w, E, m.qinbi(L, D, f, i + 20), u, v, yaw, 1.0, 0.0, 2.2)
    w.later.append(make)
    grow(w, F, [('pine0', 8.8, 0.0, 0.9), ('pine1', -8.6, 0.6, 0.9), ('pine0', 2.6, -7.8, 0.9), ('pine1', -4.0, -7.4, 0.9)])
    grow(w, F, [('bush0', 3.2, 2.6, 0.9), ('bush1', -3.2, 3.2, 0.9), ('bush0', 3.4, -2.2, 0.9), ('hib', -3.4, -1.6, 0.9)])
    grow(w, E, [('pine0', 5.4, G + 9.0, 1.0), ('pine1', -8.8, G + 0.0, 0.9), ('pine0', 9.0, G + 0.6, 0.9), ('pine1', 4.2, G + 13.0, 0.9), ('bush0', -6.6, G - 3.0, 1.0), ('bush1', 6.8, G - 2.6, 1.0), ('hib', -4.6, G + 6.6, 1.0), ('hib', 4.8, G + 6.4, 1.0)])


# ── 14 ──
def dress5(w, h):
    F = h.F
    C1, C2 = h.hearts
    A0, A1, H = h.span

    def make():
        deck = lambda v: float(h.deck(v))
        w.add(m.rainbow(A0 - 1.2, A1 + 2.0, 2.45, 8.6, -F.o[2] + 0.6).put(F.o, F.yaw), m.cables(A0 - 1.2, A1 + 2.0, deck, 2.45, 8.6, -F.o[2] + 0.6, 17).put(F.o, F.yaw))
        # 橋面底下的橋墩
        for v in (11.0, 15.4, 23.6, 28.0, 36.4, 40.0):
            z = deck(v) - 0.16 if v < 37 else 0.20
            p = F(0, v)
            g = [box((-1.75, -0.26, -0.26), (1.75, 0.26, 0.0), 'gloss', coat('#dfe3e6', 'gloss'), 0.04)] + [lathe([(0.17, -z - 4.0), (0.17, -0.2)], 12, 'gloss', coat('#dfe3e6', 'gloss'), 60).put((s * 1.2, 0, 0)) for s in (-1, 1)]
            w.add(join(g).on_vertices().put(F(0, v, z), F.yaw))
        for st in (h.arch, *h.ramps):
            under(w, st)
        # 發球台：觀音亭、攤子、燈籠
        stand(w, F, town.pavilion(1.5, 2.2, 6, '#c9542f', 2, True, True).on_vertices(), -5.8, 0.6, 0.3, 1.0, 0.05, 2.4)
        for i, (c, t, u, v, yaw) in enumerate((('#c8372b', '仙人掌冰', 4.8, -2.2, 1.25), ('#2f7d4f', '炸粿', 5.0, 0.2, 1.4), ('#e9b83a', '燒酒螺', 5.0, 2.6, 1.6))):
            stand(w, F, stall(c, t, i + 3), u, v, yaw, 1.15, 0.03, 1.0)
        w.lamps += [(F(4.0, 0.2, 1.4), WARM, 60, 0.4), (F(-5.8, 0.6, 1.6), WARM, 40, 0.3)]
        string(w, [F(-2.8, -2.0, 2.5), F(-2.9, 5.0, 2.5)], 10, 0.5, ('#ff7a5a', '#ffd38a', '#7fd0ff', '#ff9ad0')), string(w, [F(2.8, -2.0, 2.5), F(2.9, 5.0, 2.5)], 10, 0.5, ('#7fd0ff', '#ffd38a', '#ff7a5a', '#9af0b0'))
        # 兩顆心：貼在裡面的粉紅色霓虹線
        for shape, col in zip(h.pure, ('#ff5fa2', '#ff7a5f')):
            line = shape.buffer(-0.62).buffer(0.25).buffer(-0.25)
            w.add(m.painted_on(F, line.difference(line.buffer(-0.13)), h.weirs, hexa(col) * 1.35, 'glow'))
        # 石滬：兩顆心旁邊伸到岸邊的長堤
        for pts in ([(-6.0, C1 + 3.6), (-9.2, C1 + 6.4), (-11.0, C1 + 11.0), (-10.4, C1 + 16.5)], [(4.6, C2 + 2.6), (7.6, C2 + 5.2), (8.6, C2 + 9.5)]):
            c = spline(np.array([F(u, v, 0) for u, v in pts]), step=0.3)
            c[:, 2] = 0.10
            weir(w, c)
        w.lamps += [(F(0, C1, 4.6), (0.8, 0.9, 1.0), 80, 1.4), (F(0, C2, 4.0), (0.85, 0.92, 1.0), 70, 1.4)]
        for i in range(9):
            v = A0 + 2 + i * 3.0
            w.lamps.append((F(0, v, deck(v) + 1.5), tuple(hexa(m.NEON[i % 7]) * 0.7 + 0.3), 16, 0.5))
        w.marks.append(dict(kind='party', at=h.cup + Z * 0.4, hole=4, size=1.6))
        # 放煙火的平臺船
        for i, (u, v, yaw) in enumerate(((-15.0, C2 + 6.0, 0.3), (0.0, C2 + 17.0, 0.0), (15.0, C2 + 5.0, -0.3), (-17.0, C1 - 10.0, 0.8), (18.0, C1 - 8.0, -0.7))):
            p = F(u, v)
            w.add(m.barge(i).put((p[0], p[1], 0), F.yaw + yaw))
            w.marks.append(dict(kind='firework', at=V(p[0], p[1], 0.9), size=(11.0, 14.5, 12.0, 13.0, 12.5)[i]))
        for i, (u, v) in enumerate(((-3.4, 9.0), (3.4, 14.0), (-3.6, 40.0), (3.6, 44.0), (-7.6, 47.0), (7.8, 50.0))):
            p = F(u, v)
            w.add(m.buoy(m.RED if i % 2 else '#2f7d4f', 0.9).put((p[0], p[1], 0.02)))
    w.later.append(make)
    grow(w, F, [('pine0', -7.6, 4.6, 0.9), ('pine1', 7.4, 5.0, 0.9), ('palm0', -3.8, -4.4, 0.9), ('palm1', 3.4, -5.0, 0.9), ('palm0', -8.4, -2.4, 0.9), ('palm1', 8.0, -1.0, 0.9), ('bush0', -3.4, 3.4, 0.9), ('hib', 3.4, 4.4, 0.9), ('hib', -3.6, -1.2, 0.9)])


def under(w, st):
    """橋面的側面和底：白色的箱型梁"""
    a, b = st.rings[:, 0], st.rings[:, -1]
    d = unit((b - a) * [1, 1, 0])
    a, b = a - d * 0.13, b + d * 0.13
    p = np.stack([a - Z * 0.10, a - Z * 0.34, a + d * 0.6 - Z * 0.52, b - d * 0.6 - Z * 0.52, b - Z * 0.34, b - Z * 0.10], 1)
    g = kit.mesh(p.reshape(-1, 3), np.array([(i * 6 + j, i * 6 + j + 1, (i + 1) * 6 + j + 1, (i + 1) * 6 + j) for i in range(len(p) - 1) for j in range(5)]), 'gloss', 35, coat('#dfe3e6', 'gloss'))
    k = np.argmin(np.linalg.norm(g.p[:, None, :2] - ((a + b) / 2)[None, ::4, :2], axis=2), 1)
    if (g.n * (g.p - (((a + b) / 2)[::4][k] - Z * 0.2))).sum() < 0:
        m.flip(g)
    w.add(g.on_vertices())


def weir(w, c, seed=0):
    """石滬的長堤：一顆一顆黑石頭疊起來"""
    rng = np.random.default_rng(seed)
    s, at = m._walk(c)
    for q in np.arange(0, s[-1], 0.44):
        p = at(np.array([q]), c)[0]
        for j in range(4):
            o = rng.normal(0, 0.20 - 0.04 * j, 2)
            r = rng.uniform(0.28, 0.42)
            w.add(kit.rock((r, r * 0.8, r * 0.7), int(rng.integers(40)), 1, 6, tint=V(0.60, 0.58, 0.56) * rng.uniform(0.75, 1.2), snow=0).on_vertices().put((p[0] + o[0], p[1] + o[1], p[2] + (-0.62, -0.40, -0.12, 0.10)[j]), rng.uniform(0, 6)))


DRESS = [dress1, dress2, dress3, dress4, dress5]


def plants(w):
    """種在島上的樹"""
    w.kinds = {f'palm{i}': pirate.palm(4.2 + 0.5 * i, i * 5 + 40, (0.6, 1.2)[i], tint=('#7fae3e', '#8fb545')[i], far=True) for i in range(2)}
    w.kinds |= {f'pine{i}': taiwan_models.fir(4.6 + 0.8 * i, 0.95, 5 + i, ('#6fa26c', '#7fb074')[i]) for i in range(2)}
    w.kinds |= {'bush0': town.crown((0, 0, 0.32), 0.52, 60, '#7fae4a', 3, 1.0, 0.3, 0.8, 0).on_vertices(), 'bush1': town.crown((0, 0, 0.26), 0.42, 50, '#96b84e', 8, 1.0, 0.3, 0.8, 0).on_vertices(),
                'hib': pirate.hibiscus(0.9, 4, '#e0486a').on_vertices(), 'leaf': pirate.bigleaf(0.9, 6, '#6fae42', 8, 0.25).on_vertices()}
    w.kinds |= {f'corn{i}': m.sorghum(i) for i in range(3)}
    no = shapely.union_all([w.lanes.buffer(0.55), *w.taken])
    trees = []
    for k, x, y, a, s in w.planted:
        z = float(w.height(x, y))
        if z > 0.35 and not no.contains(Point(x, y)):
            trees.append([k, x, y, z - 0.08, a, s])
    # 島上其他空的地方：草叢、矮樹
    rng = np.random.default_rng(21)
    sky = shapely.union_all(w.sky)
    near_ = [(t[1], t[2]) for t in trees]
    for shape, high, _, _ in ISLES:
        x0, y0, x1, y1 = shape.bounds
        for _ in range(int(shape.area * 0.9)):
            x, y = rng.uniform(x0, x1), rng.uniform(y0, y1)
            z = float(w.height(x, y))
            if z < 0.55 or no.contains(Point(x, y)) or any((x - a) ** 2 + (y - b) ** 2 < 1.5 for a, b in near_):
                continue
            slope = np.hypot(float(w.height(x + 0.4, y)) - float(w.height(x - 0.4, y)), float(w.height(x, y + 0.4)) - float(w.height(x, y - 0.4)))
            if slope > 0.9:
                continue
            tall = rng.random() < 0.10 and not sky.contains(Point(x, y)) and w.lanes.distance(Point(x, y)) > 2.2
            k = f'palm{rng.integers(2)}' if tall else ('bush0', 'bush1', 'leaf')[rng.integers(3)]
            trees.append([k, x, y, z - 0.08, rng.uniform(0, 6.28), rng.uniform(0.7, 1.1)])
            near_.append((x, y))
    # 從發球的鏡頭看過去，洞牌前面不能有東西
    clear = shapely.union_all([LineString([h.sign[0][:2], (h.tee - unit((np.asarray(h.guide[1], float) - h.tee) * [1, 1, 0]) * 3.6)[:2]]).buffer(0.62) for h in w.holes])
    clear = clear.union(rig.behind_tees(w))
    w.trees = [t for t in trees if not clear.contains(Point(t[1], t[2]))]
    log_('樹', len(w.trees))


def waters(w):
    """海上：遠遠的島、小管船、漁船、貨輪"""
    for x, y, r, q, s in ((-120, 40, 9, 6.0, 1), (-105, -70, 8, 4.6, 2), (30, -130, 10, 6.5, 3), (130, -60, 11, 7.0, 4), (125, 70, 9, 5.5, 5), (10, 135, 12, 7.5, 6), (-90, 110, 8, 4.8, 7)):
        w.add(taiwan_models.island(r, q, s, (1.0, 0.95, 0.85)).put((x, y, 0), 0.7 * s))
    for i, (x, y, a) in enumerate(((-44, -10, 0.4), (22, 14, 2.0), (30, -8, 1.0), (4, 40, 2.8), (-62, 12, 0.2), (-34, -78, 1.4), (40, -78, 0.3), (86, 22, 1.7), (-20, 82, 2.4), (-84, -40, 0.9), (72, 86, 0.5))):
        if float(w.height(x, y)) < -1.5:
            w.add(m.squid(5.2, i).put((x, y, -0.05), a))
            if i < 5:
                w.lamps.append(((x, y, 2.4), (1.0, 0.92, 0.70), 90, 0.8))
    for i, (x, y) in enumerate(((-46, 8), (52, 30), (-4, -84), (80, -50), (20, 74), (-76, 30))):
        if float(w.height(x, y)) < -1.0:
            w.add(town.boat(3.2, i, ('#4a7f86', '#c8542e', '#3f6f9a', '#d9a03a')[i % 4], True).on_vertices().put((x, y, -0.12), i * 1.7))
    w.add(taiwan_models.ship(9.0, '#2f7d4f', 9).put((-100, -10, 0), 1.2), taiwan_models.ship(8.0, '#2a5f98', 12).put((104, 14, 0), 1.7))
    for i, (x, y, s) in enumerate(((-26, -34, 2.6), (30, -44, 2.0), (76, -58, 2.4), (-70, 36, 2.8), (6, 14, 1.8), (36, 84, 2.2))):
        w.add(pirate.crag((s, s * 0.8, s * 1.5), i + 3, 0.42, 0.6, CORAL_T, 0.15).put((x, y, 0)))


CORAL_T = V(1.35, 1.18, 0.95)


OCEAN = ((0.0, '#c9efdd'), (0.4, '#7fd6d0'), (1.2, '#35aebf'), (2.6, '#1b7fa8'), (5.0, '#125a8a'), (12.0, '#0d3f70'))


def dusk():
    """太陽剛下山：天頂深藍，西邊一條橘紅"""
    import bpy
    import stage
    nt = stage.sky((0.10, 0.16, 0.42), (0.52, 0.30, 0.36), 1.0)
    return nt


def neon(hole, path, out, up, ring, high=0.34, thick=0.16, skirt=0.42):
    """橋邊的護欄：白色的邊，上緣一條一段一段換顏色的霓虹燈"""
    swept(hole, path, out, up, ring, high, thick, skirt, '#dfe3e6', 'gloss')
    s, at = curbs._walk(path)
    q = path + out * thick * 0.5 + up * (high + 0.03)
    colors = ('#ff4a4a', '#ff9a3c', '#ffe14a', '#5fe07a', '#4ac8ff', '#6a7bff', '#c86aff')
    n = max(1, int(round(s[-1] / 0.9)))
    for i in range(n):
        a, b = s[-1] * i / n + 0.03, s[-1] * (i + 1) / n - 0.03
        p = at(np.array([a, (a + b) / 2, b]), q)
        hole.show.append(tube(p, 0.04, 6, 'glow', hexa(colors[i % 7]) * 1.5, caps='glow').on_vertices())


def build(pick=None, bare_only=False):
    ISLES.clear()
    w = World('islets', ground, SIZE, 0.9)
    w.snowy, w.cover, w.rough, w.moss = False, 'grass', 0.10, 0.0
    w.shore, w.sea, w.ground_layers, w.cling = (0.30, 0.70), 0.0, ('cliff', 'sand'), 0.80
    w.tune = dict(glow=2.2, tree=True, cover=(0.50, 0.72, 0.36))
    w.lamps, w.clear, w.planted, w.lakes = [], [], [], []
    w.streets, w.taken, w.sky, w.fields = [], [], [], []
    stone = lambda **k: functools.partial(curbs.stone, high=0.30, thick=0.34, snow=0, **k)
    w.styles.update(
        coral=stone(lo=0.35, hi=0.8, tint=V(1.25, 1.12, 0.92), cap=None), stone=stone(lo=0.4, hi=0.8, tint=V(0.80, 0.80, 0.82), cap=None), granite=stone(lo=0.5, hi=1.0, tint=V(1.35, 1.22, 1.05), cap=None),
        brick=functools.partial(curbs.stone, high=0.28, thick=0.32, snow=0, lo=0.45, hi=0.75, tint='#ffffff', layer='brick', cap=None), weir=functools.partial(curbs.stone, high=0.42, thick=0.62, skirt=1.45, snow=0, lo=0.4, hi=0.8, tint=V(0.72, 0.70, 0.68), cap=None),
        log=functools.partial(curbs.timber, high=0.26, thick=0.20, skirt=0.26, snow=0, base='#b08a62'), gunwale=functools.partial(swept, high=0.20, thick=0.14, skirt=0.10, color='#f1ede2', layer='painted'),
        shell=functools.partial(swept, high=0.34, thick=0.55, skirt=0.6, color='#7a8f4a', layer='gloss'), foam=functools.partial(foam, high=0.46, thick=0.24, skirt=0.3, color='#dff4ff', layer='gloss'), crest=functools.partial(lip, color='#e6f7ff'),
        neon=neon, flush=functools.partial(flush, skirt=0.5, color='#b59a78'), bare=bare, wall=wall_only)
    w.sun = dict(toward=SUN, power=2.0, color=(1.0, 0.62, 0.42), angle=9.0)
    w.sun_flat = unit(V(*SUN))[2]
    w.sky_light = dusk
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for i, h in enumerate(w.holes):
        DRESS[pick[i] - 1 if pick else i](w, h)
        h.finish(w.styles)
    w.lanes = shapely.union_all([p for h in w.holes for p, _, _ in h.outlines])
    for h in w.holes:
        d = unit((np.asarray(h.guide[1], float) - h.tee) * [1, 1, 0])
        w.sky.append(LineString([(h.tee - d * 7.5)[:2], (h.tee + d * 5)[:2]]).buffer(3.0))
    shapely.prepare(w.lanes)
    w.solve()
    w.settle()
    rig.ocean(w, 0.0, OCEAN, reef=0.5)
    if not bare_only:
        plants(w)
        waters(w)
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = (pick[i] if pick else i + 1) + 9
        z = getattr(h, 'sign_z', None)
        z = float(w.height(at[0], at[1])) + 0.05 if z is None else z
        w.add(rig.tee_sign(n, h.name, h.par, base='#c9b08f', plate='#1f4a6a', snow=False).put((at[0], at[1], z), h.yaw + yaw))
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
