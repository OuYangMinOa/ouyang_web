"""跳島（環島的後半場）：天剛黑，在五座島上各玩一個把戲：海水為你分開的奎壁山、把球打進海底的綠島、敲醒了就轉順風的風獅爺、
碰到哪裡才亮哪裡的藍眼淚坑道，最後在澎湖點一支大煙火，跟著它一起飛到雙心石滬。

    python scripts/golf/maps/islets.py [--quick] [--only 1,3] [--physics]
"""

import functools
import pathlib
import sys
import types

import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path[:0] = [str(pathlib.Path(__file__).resolve().parents[1]), str(pathlib.Path(__file__).resolve().parent)]
import curbs
import kit
import lane
import rig
from kit import V, box, hexa, join, lathe, smooth, spline, surface, tube, unit
from lane import Hole
from park import bare, wall_only
from rig import Frame, pad, turn_to
import islets_models as m
import pirate_models as pirate
import taiwan_models
import town
from taiwan import eased, egg, ghost, kicker, piece_of, react, scoop, show_only, sign_at, stall, stencil
from toys import flush, lip, swept
from toys_models import coat
from world import World, log as log_

Z = V(0, 0, 1)
TURF = V(0.58, 0.98, 0.30)
WHITE = '#f1ede2'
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


def shaped(q, a, b):
    """0 → 1，兩頭平平的"""
    return smooth(a, b, q)


# ── 10 摩西分海 ──
def tide(h, F, name, at, v0, v1, stay=6.0):
    """平常是海。有球滾到岸邊的 `at`，海水就往兩邊分開，露出 v0～v1 這一段海底，過 `stay` 秒再合起來；還在路上的球會被沖回去"""
    rise, back = 0.75, 1.1
    z = -0.28 - F.o[2]
    h.cue(name, F(0, at, 0.3), (2.4, 0.35, 0.9), F.yaw, least=0.3, fx='sea', size=v1 - v0)
    h.zones.append(dict(kind='kill', shape='box', at=F(0, (v0 + v1) / 2, z), half=(2.6, (v1 - v0) / 2, 0.32), yaw=F.yaw, limit=1.0, period=1.0, duty=0.0, cue=name, when='unless', since=0.25, until=rise + stay + back * 0.55))
    h.tides.append((F, name, v0, v1, dict(rise=rise, stay=stay, back=back)))


def h1(w):
    """奎壁山：看起來沒有路，把球往海裡打，海水就在球的前面往兩邊分開；過幾秒又合起來，還在路上的球會被沖回來"""
    h = Hole(w, '摩西分海', 4, TURF)
    h.tip = '用力往海裡打，海水會為你分開；幾秒後又會合起來，要一口氣衝到礁石上'
    F = Frame(-66, -30, 1.0, turn_to((0, 0), (0.80, -0.60)))
    h.F, h.tides = F, []
    h.tee = F(0, 0)
    isle(F.shape(translate(egg(9.0, 8.5, k=0.10), -1.2, -1.6)), 0.85, 3.4, 0.35)
    BED, ROCK, LAND_ = -1.42, -0.55, -0.30          # 海底、中間的礁石、對面的島（跟開球台比）
    look = dict(left='coral', right='coral', step=0.45, look='sand', tint=V(0.60, 0.56, 0.52))
    a = h.strip(F.pts([(0, v, BED * float(shaped(v, 2.0, 10.0))) for v in np.linspace(1.1, 10.4, 16)]), 3.6, 'stone', **look)
    pad(h, F, 0, 0, 3.8, 2.2, [a.start], edge='coral')
    b = h.strip(F.pts([(0, v, BED + (ROCK - BED) * float(shaped(v, 15.6, 19.6))) for v in np.linspace(10.4, 19.8, 17)]), 3.6, 'stone', after=a, **look)
    # 中間的礁石：在這裡轉個彎
    R = 23.4
    J = Frame(*F(0, R, ROCK), F.yaw + np.radians(52))
    h.J = J
    far = 5.0
    c = h.strip([J(0, v, (BED - ROCK) * float(shaped(v, far - 0.6, far + 4.6))) for v in np.linspace(3.9, far + 5.0, 12)], 3.6, 'stone', **look)
    d = h.strip([J(0, v, BED - ROCK + (LAND_ - BED) * float(shaped(v, 14.6, 19.4))) for v in np.linspace(far + 5.0, 19.6, 17)], 3.6, 'stone', after=c, **look)
    top = shapely.union_all([J.shape(egg(4.3, 3.9, k=0.05)), Polygon([b.end[0][:2], b.end[-1][:2], J(1.8, 0)[:2], J(-1.8, 0)[:2]]).convex_hull, J.shape(rect(-1.8, 0, 1.8, 3.9))])
    dish = scoop(0.018, 1, None, -0.02, at=(0, 0))
    ends = [np.mean(b.end, 0), np.mean(c.start, 0)]

    def rock(x, y):
        z = J.o[2] + dish(*J.back(x, y))
        for e in ends:
            k = smooth(1.2, 2.8, np.hypot(np.asarray(x) - e[0], np.asarray(y) - e[1]))
            z = z * k + e[2] * (1 - k)
        return z

    def crag(x, y):
        """礁石後面的岩壁在哪幾邊（從開球台看過去）"""
        u, v = F.back(x, y)
        q = np.degrees(np.arctan2(-u, v - R))
        return -100 < q < 21 or 84 < q < 122
    h.patch(top, rock, gates=[b.end, c.start], edge=lambda x, y: 'bare' if crag(x, y) else 'coral', grid=0.55)
    isle(J.shape(egg(5.6, 5.0, k=0.10)), 0.32, 1.6, 0.18)
    # 礁石後面是一整面岩壁：衝太快的球撞上去就掉下來，不會飛進海裡
    ring = np.array(J.shape(egg(4.3, 3.9, k=0.05)).buffer(0.02).exterior.segmentize(0.7).coords)[:-1]
    h.crag = []
    for p0, p1 in zip(ring, np.roll(ring, -1, 0)):
        if crag(*((p0 + p1) / 2)):
            out = (p0 + p1) / 2 - J.o[:2]
            out = out / np.hypot(*out) * 0.5
            rig.hull(h.solid, np.array([[*(c + e), z] for c in (p0, p1) for e in (0 * out, out) for z in (J.o[2] - 1.0, J.o[2] + 2.0)]), 'rough', 24)
            h.crag.append((p0, p1, out))
    G = 24.6
    low = LAND_ - ROCK
    cup = (1.0, G + 1.2)
    body = shapely.union_all([translate(egg(5.4, 5.6, k=0.03), 0, G), rect(-1.8, 19.6, 1.8, G)])
    h.patch(J.shape(body), J.height(eased(scoop(0.022, 1, None, low - 0.06, at=(0, G)), low, 20.4, G + 1.0)), gates=[d.end], cup=tuple(J(*cup)[:2]), edge='coral', grid=0.55)
    isle(J.shape(translate(egg(9.5, 9.0, k=0.10), 0.6, G + 2.0)), 0.75, 3.0, 0.35)
    tide(h, F, 'sea1', 2.4, 6.9, 18.6)
    tide(h, J, 'sea2', 3.6, 5.4, 18.4)
    h.G, h.beds = G, (a, b, c, d)
    h.guide = [h.tee, F(0, 6, BED * 0.5), F(0, 10.4, BED), F(0, 15.6, BED), F(0, 19.8, ROCK), J(0, 0, 0), J(0, 5, -0.1), J(0, 9.8, BED - ROCK), J(0, 14.6, BED - ROCK), J(0, 19.6, low), J(*cup, low - 0.02)]
    h.fly = [F(2.0, -4.8, 2.6), F(-6.5, 11, 4.4), F(7.5, 21, 4.0), J(-7.0, 12, 4.0), J(5.5, G - 3, 1.8)]
    sign_at(h, F(-2.9, 1.5), 0.3)
    return h


# ── 11 海底郵筒 ──
DEEP = -4.2          # 潟湖的底多深


def h2(w):
    """綠島：從碼頭把球打進潟湖，球慢慢沉到海底，在水裡輕飄飄的；滾進大硨磲貝，會像珍珠一樣被吐過珊瑚礁，落在海底郵筒旁邊"""
    h = Hole(w, '海底郵筒', 3, TURF)
    h.tip = '直接打進海裡，洞口在海底的郵筒旁邊；滾進大貝殼會被吐過珊瑚礁'
    F = Frame(4, -68, 1.2, turn_to((0, 0), (0.97, 0.24)))
    h.F = F
    h.tee = F(0, 0)
    isle(F.shape(translate(egg(7.5, 6.0, k=0.10), -0.6, -1.8)), 1.05, 2.6, 0.3)
    C = 20.0
    pond = translate(egg(8.4, 13.6, k=0.025), 0, C)
    isle(F.shape(translate(egg(11.6, 16.6, k=0.05), 0, C)), 0.30, 1.6, 0.35)
    a = h.pier = h.strip(F.pts([(0, 1.1), (0, 4), (0, 7.6)]), 3.0, 'wood', look='none', left='log', right='log')
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='log')
    low = DEEP - F.o[2]
    cup = (1.2, C + 9.6)

    def bed(u, v):
        """海底：靠邊的地方慢慢高起來"""
        u, v = np.asarray(u, float), np.asarray(v, float)
        r = np.hypot(u / 8.4, (v - C) / 13.6)
        flat = smooth(0.8, 2.4, np.hypot(u - cup[0], v - cup[1]))
        return low + 1.5 * np.clip(r - 0.55, 0, 1) ** 2 * flat
    h.bed_, h.pond, h.C = bed, pond, C
    h.patch(F.shape(pond), F.height(bed), 'stone', cup=tuple(F(*cup)[:2]), edge='bare', grid=0.75, look='sand', tint=V(0.92, 0.86, 0.74))
    # 珊瑚礁圍成的牆：從海底一直到水面
    ring = np.array(pond.buffer(0.02).exterior.coords)[:-1]
    ring = ring[::max(1, len(ring) // 40)]
    out = np.array(pond.buffer(0.7).exterior.coords)[:-1]
    near = lambda q: out[np.hypot(*(out - q).T).argmin()]
    for p0, p1 in zip(ring, np.roll(ring, -1, 0)):
        q0, q1 = near(p0), near(p1)
        rig.hull(h.solid, np.array([F(*q, z) for q in (p0, p1, q0, q1) for z in (low - 0.4, -F.o[2] - 0.12)]), 'rough', 24)
    # 水：浮力加上阻力
    h.zones.append(dict(kind='wade', shape='box', at=F(0, C, (low - F.o[2]) / 2 - 0.3), half=(9.4, 14.6, (-F.o[2] - low) / 2 + 0.24), yaw=F.yaw, push=(0, 0, 7.4), limit=0.6))
    # 中間一道珊瑚礁，右邊留一個缺口
    REEF = h.reef = C + 1.6
    h.wall_ = [(-8.2, -5.0, 1.5), (-5.0, -2.2, 1.7), (-2.2, 0.6, 1.5), (0.6, 3.0, 1.3)]
    for u0, u1, high in h.wall_:
        rig.hull(h.solid, np.array([F(u, REEF + dv, low + z) for u in (u0, u1) for dv, z in ((-0.55, -0.3), (0.55, -0.3), (-0.28, high), (0.28, high))]), 'rough', 24)
    # 大硨磲貝：下半片是淺淺的盤子，球滾上去就被吐出來
    S = Frame(*F(-1.7, C - 3.4, low), F.yaw + np.radians(-6))
    h.shell_ = S
    n = 14
    ang = np.arange(n) * 2 * np.pi / n
    dish = lambda r: np.array([S(r * np.cos(q) * 1.25, r * np.sin(q), 0.02 + (0.20 if r > 0.9 else 0.10)) for q in ang])
    lo_, hi_ = dish(1.74), dish(1.36)          # 跟看得到的殼一樣大：邊上一圈斜坡，上面是平的
    rig.hull(h.solid, np.vstack([lo_ * [1, 1, 0] + [0, 0, S.o[2] - 0.1], hi_ * [1, 1, 0] + [0, 0, S.o[2] + 0.13]]), 'wood', 40)
    inside = dict(at=S(0, 0, 0.62), half=(1.72, 1.36, 0.45), yaw=S.yaw)          # 從殼面算起：在旁邊沙子上滾過去的不算
    h.cue('pearl', inside['at'], inside['half'], S.yaw, least=0.05, fx='pearl', size=1, keep=inside)
    h.zones.append(dict(kind='launch', shape='box', at=S(0, 0, 0.62), half=(1.80, 1.44, 0.46), yaw=S.yaw, exit=tuple(F.way(1.45, 6.6, 6.4)), cue='pearl', when='only', since=1.0, until=1.12))
    rig.cube(h.solid, (-1.5, 1.08, 0.0), (1.5, 1.3, 1.5), 'rough', S.yaw, S.o)
    p, _ = kit.ico(1)
    rig.hull(h.solid, p[:, :3] * 0.20 + S(0, 0.82, 0.34), 'wood', 40)            # 珍珠
    h.post = (-0.8, C + 11.1)                                                     # 海馬郵筒站在洞口後面
    rig.prism(h.solid, np.array([F(h.post[0] + 0.58 * np.cos(q), h.post[1] + 0.58 * np.sin(q))[:2] for q in np.arange(12) * np.pi / 6]), DEEP - 0.3, DEEP + 0.30, 'stone')
    rig.prism(h.solid, np.array([F(h.post[0] + 0.30 * np.cos(q), h.post[1] + 0.34 * np.sin(q))[:2] for q in np.arange(10) * np.pi / 5]), DEEP, DEEP + 2.4, 'rail')
    w.carve.append((F.shape(pond.buffer(0.35)), DEEP - 0.7))
    h.guide = [h.tee, F(0, 4), F(0, 7.6), F(0.3, 10.0, -2.2), F(0.8, 12.6, low), F(2.4, C - 3.4, low), F(4.4, REEF, low), F(3.6, C + 5.0, low), F(*cup, low)]
    h.fly = [F(2.0, -4.8, 2.6), F(5.5, 5, 2.6), F(4.5, 12, -2.2), F(5.0, C + 2, -2.4), F(4.0, C + 6.0, low + 1.7)]
    sign_at(h, F(-2.5, 0.5), 0.3)
    return h


# ── 12 風獅爺 ──
def h3(w):
    """金門：海上平常吹逆風，怎麼用力都飛不過去。先用球把風獅爺敲醒，牠一吼風向就變了，順風的這段時間大家都飛得過去"""
    h = Hole(w, '風獅爺', 4, TURF)
    h.tip = '逆風的時候飛不過去：先打中左邊的風獅爺，牠一吼就轉成順風，再從跳台飛過去'
    F = Frame(68, -26, 2.4, turn_to((0, 0), (-0.13, 0.99)))
    h.F = F
    h.tee = F(0, 0)
    isle(F.shape(shapely.union_all([translate(egg(9.0, 10.5, k=0.08), 0.0, 5.0), rect(-3.4, 5, 3.4, 15.4)])).buffer(0.4), 2.2, 2.8, 0.25)
    U, J0, J1 = 0.0, 12.0, 15.2
    yard = shapely.union_all([rect(-4.4, 2.6, 4.4, J0 - 2.4), Polygon([(-1.8, 1.05), (1.8, 1.05), (4.4, 3.2), (-4.4, 3.2)]), Polygon([(-4.4, J0 - 2.5), (4.4, J0 - 2.5), (1.4, J0), (-1.4, J0)])]).buffer(-0.3).buffer(0.3, 6)
    yard = yard.union(rect(-1.8, 1.05, 1.8, 2.5)).union(rect(U - 1.4, J0 - 0.8, U + 1.4, J0))
    pad(h, F, 0, 0, 3.6, 2.1, [], edge=lambda x, y: 'bare' if F.back(x, y)[1] > 1.0 else 'brick')
    r = kicker(h, F, J0, J1 - J0, 0.62, 2.8, u=U, left='log', right='log')
    h.patch(F.shape(yard), F.height(lambda u, v: 0.030 * np.asarray(u, float) ** 2 * shaped(np.asarray(v, float), 1.4, 4.0) * (1 - shaped(np.asarray(v, float), J0 - 2.6, J0 - 0.6))), gates=[r.start], edge=lambda x, y: 'bare' if F.back(x, y)[1] < 1.1 else 'brick', grid=0.7)
    # 風獅爺：底座加身體
    L = h.lion = Frame(*F(-3.0, 7.6), F.yaw + np.pi - 0.36)
    a = np.arange(12) * np.pi / 6
    rig.prism(h.solid, np.array([L(0.92 * np.cos(q), 0.92 * np.sin(q))[:2] for q in a]), F.o[2] - 0.2, F.o[2] + 3.0, 'rough')
    h.cue('roar', L(0, 0, 0.5), 1.42, shape='ball', least=0.5, fx='roar', size=20)
    G = h.G = 37.6
    low = 0.95 - F.o[2]
    BLOW = 20.0
    half = (3.6, (30.6 - J1) / 2, 4.5)
    mid = F(U * 0.5, (J1 + 30.6) / 2, 2.0)
    h.zones.append(dict(kind='push', shape='box', at=mid, half=half, yaw=F.yaw, push=tuple(F.way(0, 5.6, 4.6)), limit=11.0, cue='roar', when='only', since=0.8, until=BLOW))
    for e in (-1, 1):
        h.zones.append(dict(kind='push', shape='box', at=F(e * 2.2, (J1 + 30.6) / 2, 2.0), half=(1.7, half[1], 4.5), yaw=F.yaw, push=tuple(F.way(-e * 5.0, 0, 0)), limit=0.8, cue='roar', when='only', since=0.8, until=BLOW))
    h.zones.append(dict(kind='push', shape='box', at=mid, half=half, yaw=F.yaw, push=tuple(F.way(0, -4.5, 0)), limit=0, period=1.0, duty=0.0, cue='roar', when='unless', since=0.8, until=BLOW))
    h.blow = (J1, 30.6, BLOW)
    cup = (-0.9, G + 0.8)
    body = shapely.union_all([translate(egg(5.8, 6.4, k=0.03), 0, G), Polygon([(-3.6, 30.4), (5.0, 30.4), (5.6, G - 1), (-5.4, G - 1)])])
    bowl = scoop(0.026, 1, None, low, at=(0, G), stretch=1.15)
    zf = lambda u, v: np.where(np.asarray(v) < G, np.minimum(bowl(u, v), low + 0.30 + 0.02 * np.asarray(u) ** 2), bowl(u, v))
    h.patch(F.shape(body), F.height(zf), cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'flush' if F.back(x, y)[1] < 30.8 else 'wallbrick' if F.back(x, y)[1] > G + 1.5 else 'brick', grid=0.6)
    isle(F.shape(shapely.union_all([translate(egg(10.5, 9.5, k=0.10), 0.3, G + 2.0), Polygon([(-4.8, 29.6), (6.2, 29.6), (7.5, G), (-7.5, G)])])).buffer(0.8).buffer(-0.3), 0.85, 3.0, 0.3)
    h.ramps, h.U, h.yard = [r], U, yard
    h.guide = [h.tee, F(0, 3.5), F(0, 7.6), F(0, J0), F(0, J1, 0.68), F(0, 19.5, 1.9), F(0, 24.0, 1.7), F(0, 28.5, 0.3), F(0, 32.0, low + 0.4), F(*cup, low + 0.02)]
    h.fly = [F(1.6, -4.8, 2.4), F(-4.5, 5.0, 2.2), F(7.5, 14, 3.6), F(-6.5, 26, 3.6), F(5.5, G - 5, 1.2)]
    sign_at(h, F(-2.8, 0.6), 0.3)
    return h


# ── 13 藍眼淚 ──
CAVE = dict(wide=5.2, v0=3.4, v1=37.0, high=4.6)
PILLARS = [(-2.7, 9.6, 0.55), (1.7, 10.4, 0.55), (-0.7, 14.6, 0.60), (3.5, 15.6, 0.52), (-3.9, 18.4, 0.55), (1.1, 19.8, 0.62), (-2.0, 24.0, 0.58), (3.2, 24.6, 0.55), (0.3, 27.6, 0.50)]


def h4(w):
    """馬祖：挖在花崗岩裡的坑道，裡面一片漆黑；球滾到哪裡、撞到哪裡，那裡的藍眼淚就亮起來，照出旁邊的石柱"""
    h = Hole(w, '藍眼淚', 3, TURF)
    h.tip = '坑道裡一片漆黑，球碰到哪裡，哪裡就會亮；記住石柱在哪裡，一路打到最裡面'
    F = Frame(56, 66, 1.3, turn_to((0, 0), (-1.0, 0.03)))
    h.F = F
    h.tee = F(0, 0)
    W, V0, V1, H = CAVE['wide'], CAVE['v0'], CAVE['v1'], CAVE['high']
    isle(F.shape(shapely.union_all([translate(egg(10.0, 8.5, k=0.10), 0.0, 0.0), rect(-9.0, 2, 9.0, 35.0), translate(egg(9.6, 8.0, k=0.10), 0.0, 35.0)])).buffer(2.0).buffer(-1.0), 1.1, 3.2, 0.3)
    G = 32.4
    cup = (0.7, G + 0.4)
    hall = shapely.union_all([rect(-W, V0 + 2.0, W, V1 - 3.0), Polygon([(-1.8, V0 - 0.2), (1.8, V0 - 0.2), (W, V0 + 2.6), (-W, V0 + 2.6)]), translate(egg(W, 4.0), 0, V1 - 3.4)]).buffer(-0.5).buffer(0.5, 8)
    pad(h, F, 0, 0, 3.6, 2.2, [], edge=lambda x, y: 'bare' if F.back(x, y)[1] > 1.02 else 'granite')
    neck = rect(-1.8, 1.05, 1.8, V0)
    floor = shapely.union_all([hall, neck])
    bowl = lambda u, v: -0.10 + 0.012 * (np.asarray(u, float) - cup[0]) ** 2 + 0.012 * (np.asarray(v, float) - cup[1]) ** 2
    zf = lambda u, v: np.minimum(bowl(u, v), 0.0)
    h.patch(F.shape(floor), F.height(zf), 'wood', cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'bare' if F.back(x, y)[1] < 1.1 else 'granite' if F.back(x, y)[1] < V0 + 0.3 else 'bare', grid=0.6, look='sand', tint=V(0.42, 0.44, 0.50))
    ring = np.array(shapely.geometry.polygon.orient(hall).exterior.segmentize(1.6).coords)[:-1]
    for p0, p1 in zip(ring, np.roll(ring, -1, 0)):
        if max(p0[1], p1[1]) < V0 + 0.1:
            continue
        d = p1 - p0
        o = np.array([d[1], -d[0]]) / np.hypot(*d) * 0.5
        rig.hull(h.solid, np.array([F(*(q + e), z) for q in (p0, p1) for e in (0 * o, o) for z in (-0.4, 2.6)]), 'stone', 24)
    for u, v, r in PILLARS:
        a = np.arange(12) * np.pi / 6
        rig.prism(h.solid, np.array([F(u + r * np.cos(q), v + r * np.sin(q))[:2] for q in a]), F.o[2] - 0.3, F.o[2] + 2.6, 'wood')
    h.hall, h.G, h.zf = hall, G, zf
    h.guide = [h.tee, F(0, 3), F(-0.4, 9.0), F(1.2, 13.6), F(1.0, 16.4), F(-1.3, 19.0), F(-0.2, 23.0), F(-0.9, 26.6), F(*cup, -0.08)]
    h.fly = [F(1.6, -4.8, 2.4), F(0.6, 5.0, 1.9), F(-3.4, 14.0, 2.4), F(3.4, 22.0, 2.2), F(-2.2, G - 4.0, 1.6)]
    sign_at(h, F(-2.8, 1.0), 0.3)
    return h


# ── 14 澎湖 ──
def heart(a, b, n=56):
    """心形：尖端朝 -v、寬 2a、高 2b"""
    t = np.linspace(0, 2 * np.pi, n + 1)[:-1]
    x = np.sin(t) ** 3
    y = (13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)) / 15.0
    return Polygon(np.column_stack([a * x, b * (y + 0.17)])).buffer(0)


def h5(w):
    """澎湖花火節：一開球就點著引線，火花沿著球道旁邊燒過去；十秒之內滾上煙火筒，就會跟著大煙火一起飛到洞口旁邊；晚到的坐小煙火，只飛到外面那顆心"""
    h = Hole(w, '點火', 4, TURF)
    h.tip = '一開球引線就點著了，十秒內滾上煙火筒，會直接飛到洞口旁邊；晚到就飛得比較近'
    F = Frame(-46, 60, 1.7, turn_to((0, 0), (0.42, -0.91)))
    h.F = F
    h.tee = F(0, 0)
    P, BURN = 26.4, 10.0          # 煙火筒在哪裡、引線燒多久
    isle(F.shape(shapely.union_all([translate(egg(9.5, 8.0, k=0.10), 0.0, 0.0), rect(-5.0, 0, 5.0, 24), translate(egg(8.0, 7.5, k=0.08), 0.0, P - 0.5)])).buffer(1.5).buffer(-0.8), 1.45, 3.0, 0.3)
    v = np.linspace(1.1, 21.0, 34)
    hump = lambda q: 0.42 * np.exp(-((np.asarray(q, float) - 11.0) / 2.0) ** 2)
    a = h.strip(F.pts([(0, q, float(hump(q)) * (1 if 3 < q < 19 else 0)) for q in v]), 3.6, 'turf', left='stone', right='stone', step=0.5)
    pad(h, F, 0, 0, 3.8, 2.2, [a.start], edge='stone')
    # 終點的廣場：正中間是煙火筒。石頭邊緊貼著沙包的外面，沙包後面不留走道，球才不會滾進去出不來
    R = 2.5
    yard = shapely.union_all([rect(-1.8, 21.0, 1.8, 24.0), Polygon([(-1.8, 21.0), (1.8, 21.0), (2.86, 25.6), (-2.86, 25.6)]), Point(0, P).buffer(R + 0.46, 24)]).buffer(-0.35).buffer(0.35, 6)

    def zy(u, v):
        """煙火筒是淺淺的碗，滾上去就停在裡面"""
        u, v = np.asarray(u, float), np.asarray(v, float)
        return -0.30 * np.clip(1 - (u**2 + (v - P) ** 2) / R**2, 0, 1)
    h.patch(F.shape(yard), F.height(zy), 'wood', gates=[a.end], edge='stone', grid=0.45, look='clay', tint=coat('#8f8a80', 'clay'))
    h.drum, h.zy, h.yard = (P, R), zy, yard
    # 煙火筒後面圍一圈沙包：太大力的球撞上去就掉回筒子裡
    h.bags = [(q0, q1) for q0, q1 in zip(np.radians(np.arange(-20, 200, 20)), np.radians(np.arange(0, 220, 20)))]
    for q0, q1 in h.bags:
        rig.hull(h.solid, np.array([F(r * np.cos(q), P + r * np.sin(q), z) for q in (q0, q1) for r in (R + 0.12, R + 0.5) for z in (-0.3, 0.95)]), 'deep', 24)
    # 雙心石滬
    low = 0.62 - F.o[2]
    C1, C2 = 54.0, 66.4
    one = translate(heart(7.2, 6.2), 0, C1)
    two = translate(heart(5.8, 5.0), 0, C2)
    h.pure = (one, two)
    body = shapely.union_all([one, two, rect(-1.5, C1 + 1.0, 1.5, C2 - 1.0)]).buffer(0.9, 8).buffer(-0.9, 8)          # 心的凹角磨圓，沿著它排的石頭才不會疊在一起
    cup = (1.5, C2 + 1.4)

    def zf(u, v):
        u, v = np.asarray(u, float), np.asarray(v, float)
        r1 = 0.012 * (u**2 + np.maximum(v - C1, 0) ** 2 * 0.2)
        r2 = 0.024 * (u**2 + (v - cup[1]) ** 2)
        m = smooth(C1 + 4.0, C2 - 3.0, v)
        return low + 0.18 * (1 - m) + r1 * (1 - m) + r2 * m
    # 落點是沙灘，接得住從天上掉下來的球
    # （裡面那塊整個橫過去：沙灘的邊要直直地碰到牆，貼著牆的話接縫會被當成牆）
    sands = [translate(egg(3.6, 3.2), 0, C1 - 0.6).intersection(body), Point(0, C2 - 7.1).buffer(6.0, 24).intersection(rect(-6.0, C2 - 4.9, 6.0, C2)).intersection(body)]
    turf = body.difference(shapely.union_all(sands))
    rim = body.boundary
    side = lambda x, y: 'weir' if rim.distance(Point(*[float(q) for q in F.back(x, y)])) < 0.06 else 'bare'
    for q in getattr(turf, 'geoms', [turf]):        # 沙灘把草皮切成裡外兩塊
        h.patch(F.shape(q), F.height(zf), cup=tuple(F(*cup)[:2]) if q.contains(Point(*cup)) else None, edge=side, grid=0.55, fillet=0, ground=False)
    for q in sands:
        h.patch(F.shape(q), F.height(zf), 'deep', edge=side, grid=0.55, fillet=0, ground=False)
    h.hearts, h.weirs, h.sands = (C1, C2), zf, sands
    isle(F.shape(shapely.union_all([translate(egg(11.0, 10.5, k=0.08), 0, C1 + 0.5), translate(egg(10.0, 9.0, k=0.08), 0, C2 + 0.5)])), -0.78, 3.0, 0.10)

    def throw(x, y, to, up):
        """從 (x, y) 往上丟，剛好落在 (0, to)"""
        t = (up + np.sqrt(up * up - 2 * 10.4 * (float(zf(0, to)) - float(zy(x, y)) - 0.1))) / 10.4
        return tuple(F.way((0 - x) / t, (to - y) / t, up))
    h.cue('fuse', F(0, 2.6, 0.4), (2.0, 0.4, 0.8), F.yaw, least=0.4, fx='fuse', size=BURN)
    drum = dict(at=F(0, P, 0.2), half=(R - 0.15, R - 0.15, 0.7), shape='cylinder')
    HIGH, NEAR = 21.0, 14.5       # 大的飛二十幾公尺高，小的飛一半高
    h.sky = 30.0
    h.zones.append(dict(kind='launch', **drum, exit=throw(0, P, C2 - 3.2, HIGH), cue='fuse', when='only', since=BURN, until=BURN + 0.12))
    h.cue('mini', drum['at'], (R - 0.5, R - 0.5, 0.6), shape='cylinder', least=0.1, fx='mini', size=3, hush=('fuse', BURN + 0.2))
    h.zones.append(dict(kind='launch', **drum, exit=throw(0, P, C1 - 0.8, NEAR), cue='mini', when='only', since=3.0, until=3.12))
    # 落在石滬的淺水裡，水把衝勁擋下來（只有煙火剛飛到的那幾秒）
    for at, cue, t in ((C2 - 1.6, 'fuse', BURN + 2 * HIGH / 10.4), (C1 + 1.4, 'mini', 3.0 + 2 * NEAR / 10.4)):
        h.zones.append(dict(kind='push', shape='box', at=F(0, at, low + 0.6), half=(4.6, 3.6, 0.9), yaw=F.yaw, push=tuple(F.way(0, -30.0, 0)), limit=0.05, cue=cue, when='only', since=t - 0.5, until=t + 1.6))
    arc = [F(0, P + (C1 - 1.0 - P) * k, 10.0 * 4 * k * (1 - k)) for k in (0.2, 0.4, 0.6, 0.8)]
    h.guide = [h.tee, F(0, 5), F(0, 11, 0.42), F(0, 17), F(0, 21), F(0, P, -0.28), *arc, F(0, C1 - 1.0, float(zf(0, C1 - 1.0)) + 0.1), F(0, C1 + 5.0, float(zf(0, C1 + 5.0)) + 0.1), F(0, C2 - 3.0, float(zf(0, C2 - 3.0)) + 0.1), F(*cup, low)]
    h.fly = [F(1.6, -4.8, 2.6), F(-5.0, 10, 3.2), F(7.0, 22, 3.6), F(9, 44, 7.0), F(5.5, C2 - 4, 2.0)]
    sign_at(h, F(-2.8, 1.5), 0.3)
    return h


HOLES = [h1, h2, h3, h4, h5]


# ── 佈景 ──
WARM = (1.0, 0.66, 0.34)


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


# ── 10 ──
WAVE = 5.2          # 會分開的那片海往兩邊各多寬


def seas(w):
    """會分開的海（第 10 洞）：平平的兩片，中間淡淡的幾點泡沫；遊戲的著色器照機關的時間把它們往兩邊推高、露出海底。
    水面的第二層材質用不到，借來當編號：2、3 是第一段的左邊、右邊，4、5 是第二段"""
    k = 2
    for i, h in enumerate(w.holes):
        for F, name, v0, v1, t in getattr(h, 'tides', ()):
            a, b = v0 - 1.4, v1 + 1.4
            v = np.linspace(a, b, int((b - a) / 0.28) + 1)
            for side in (-1, 1):
                u = side * WAVE * np.linspace(0, 1, 31) ** 1.15
                U, V_ = np.meshgrid(u, v)
                p = np.array([F(q, r, -F.o[2] + 0.004) for q, r in zip(U.ravel(), V_.ravel())]).reshape(*U.shape, 3)          # 比旁邊的海高一點點：剛好一樣高的話，邊上會被海面自己擋住光
                g = m.up_side(surface(p, 'water', np.full((U.size, 2), 0.5)))
                g.tint, g.mix, _ = w.sea_shade(p[..., 0], p[..., 1])
                ends = smooth(0, 2.0, V_ - a) * smooth(0, 2.0, b - V_)
                g.mix = np.maximum(g.mix, (0.20 * np.exp(-(U / 0.30) ** 2) * ends).ravel())
                g.layer2[:], g.film[:] = k, 1
                w.add(g.on_vertices())
                k += 1
            w.marks.append(dict(kind='sea', at=F(0, a, -F.o[2] + 0.004), face=F.way(0, 1), hole=i, size=b - a, clock=[t['rise'], t['stay'], t['back']]))


def gaps(w):
    """海面上要空出來的地方"""
    return [F.shape(rect(-WAVE + 0.04, v0 - 1.36, WAVE - 0.04, v1 + 1.36)) for h in w.holes for F, _, v0, v1, _ in getattr(h, 'tides', ())] + [h.F.shape(h.pond.buffer(1.35)) for h in w.holes if hasattr(h, 'pond')]


def dress1(w, h):
    """奎壁山：黑色的玄武岩柱、咾咕石的矮牆；海底躺著海星、海膽和海草"""
    F, J, G = h.F, h.J, h.G
    a, b, c, d = h.beds
    rng = np.random.default_rng(10)
    # 貼在路上的海星（不要畫水窪：一灘一灘深色的橢圓，看起來像洞）
    for st in (a, b, c, d):
        piece = piece_of(h, st)
        for i in range(5):
            q = st.rings[int(rng.integers(3, len(st.rings) - 3))]
            t = rng.uniform(0.08, 0.92)
            q = q[0] * (1 - t) + q[-1] * t
            if q[2] > -0.10:
                continue
            r, t0 = rng.uniform(0.10, 0.17), rng.uniform(0, 6)
            star = Polygon([(q[0] + r * (1 if j % 2 == 0 else 0.42) * np.cos(t0 + j * np.pi / 5), q[1] + r * (1 if j % 2 == 0 else 0.42) * np.sin(t0 + j * np.pi / 5)) for j in range(10)]).buffer(0.012)
            h.show.append(stencil(piece, star, ('#e2703a', '#d8503f', '#7f8fb8', '#e8a13a')[int(rng.integers(4))], 'clay', 0.008))

    def make():
        # 海底兩邊：海草、海星、海膽、貝殼、小螃蟹
        for st in (a, b, c, d):
            for side in (0, -1):
                line = st.rings[:, side]
                out = unit((line - st.rings[:, -1 - side]) * [1, 1, 0])
                for i in range(1, len(line) - 1):
                    if line[i, 2] > -0.10:
                        continue
                    for _ in range(2):
                        k = rng.random()
                        p = line[i] + out[i] * (0.17 + rng.uniform(-0.10, 0.10)) + rng.normal(0, 0.10, 3) * [1, 1, 0] + Z * 0.27
                        g = (m.weed(int(rng.integers(40)), 0.55, ('#6f7a2a', '#8a3f3a', '#4f7a3a')[int(rng.integers(3))]) if k < 0.42 else pirate.starfish(0.13, ('#e2703a', '#c8503f', '#7f8fb8')[int(rng.integers(3))], i) if k < 0.58
                             else m.urchin(0.10, i) if k < 0.70 else pirate.shell(0.09, '#f2d9c4', i) if k < 0.82 else pirate.coral(0.17, ('#e0584a', '#e8a13a', '#c85aa0')[i % 3], i).move(0, 0, -0.06) if k < 0.94 else None)
                        if g is not None:
                            w.add(g.put(p, rng.uniform(0, 6)))
        # 路的兩邊插著竹竿，頂上是玻璃浮球燈：看得出海底下的路往哪裡走
        for L, rows in ((F, ((-1, 7.2), (1, 10.2), (-1, 13.2), (1, 16.2), (-1, 18.8))), (J, ((1, 5.8), (-1, 8.8), (1, 11.8), (-1, 14.8), (1, 17.8)))):
            for i, (s, v) in enumerate(rows):
                p = L(s * 2.42, v)
                g, at = m.float_lamp(2.15, i + int(v), ('#ffcf7a', '#8fdcff')[i % 2])
                yaw = L.yaw + (np.pi if s > 0 else 0)
                o = V(p[0], p[1], 0.0)
                w.add(g.put(o, yaw))
                w.lamps.append((o + kit.rot(yaw) @ at, ((1.0, 0.72, 0.40), (0.50, 0.82, 1.0))[i % 2], 46, 0.16))
        # 礁石後面的岩壁：一根一根的玄武岩柱，靠球道的最齊、往海的那一邊越來越矮
        dish = J.shape(egg(4.3, 3.9, k=0.05))
        lanes = shapely.union_all([Polygon(np.vstack([st.rings[:, 0, :2], st.rings[::-1, -1, :2]])).buffer(0.62) for st in (b, c)])
        wall = shapely.union_all([Polygon([p0, p1, p1 + o * 4.6, p0 + o * 4.6]).buffer(0.03) for p0, p1, o in h.crag]).difference(dish.buffer(0.02)).difference(lanes)
        for q in getattr(wall, 'geoms', [wall]):
            at = m.comb(q, 0.22)
            if len(at):
                e = shapely.distance(shapely.points(at), dish)
                n = kit.N0(np.column_stack([at, 0 * e]), 0.45, 2)
                w.add(m.columns(at, J.o[2] + np.where(e < 0.5, 2.02 + 0.5 * np.abs(n), 2.55 - 0.95 * (e - 0.6) + 1.1 * n), 0.22, -1.4, 3))
        # 發球台的小山、對面的岩壁
        hill = F.shape(translate(egg(2.6, 1.7, k=0.08), -6.2, -3.4))
        at = m.comb(hill, 0.30)
        e = shapely.distance(shapely.points(at), hill.boundary)
        w.add(m.columns(at, w.height(at[:, 0], at[:, 1]) + 0.5 + 1.5 * e + 0.5 * kit.N0(np.column_stack([at, 0 * e]), 0.5, 2), 0.30, -0.4, 5))
        cliff = J.shape(translate(rotate(egg(5.2, 1.5, k=0.05), 6), 0.4, G + 8.4))
        at = m.comb(cliff, 0.32)
        u, v = J.back(at[:, 0], at[:, 1])
        w.add(m.columns(at, w.height(at[:, 0], at[:, 1]) + 2.5 + 0.45 * (v - G - 7.0) + 0.7 * kit.N0(np.column_stack([at, 0 * u]), 0.35, 2) - 0.10 * (u - 0.4) ** 2, 0.32, -0.4, 8))
        for i in range(26):                      # 掉在水邊的斷柱
            q, r = rng.uniform(0, 6.28), rng.uniform(5.2, 7.6)
            p = J(np.cos(q) * r, np.sin(q) * r)
            if not w.lanes.buffer(0.7).contains(Point(p[0], p[1])) and not any(s_.contains(Point(p[0], p[1])) for s_ in gaps(w)):
                w.add(m.columns(np.zeros((1, 2)), 0.5, 0.24, -0.5, i).turn(rng.uniform(0.6, 1.5), 0).put((p[0], p[1], max(float(w.height(p[0], p[1])), -0.35) + 0.1), rng.uniform(0, 6)))
        # 發球台：潮汐時刻表、舢舨、仙人掌冰
        stand(w, F, m.tide_board(), 3.1, 2.3, -0.42, 1.0, 0.0, 0.9)
        stand(w, F, stall('#c8286a', '仙人掌冰', 3), -5.2, 1.6, -1.0, 1.15, 0.02, 1.2)
        stand(w, F, taiwan_models.parasol('#e8623a', 0.95), 5.2, -0.6, 0.6, 1.1, 0.0, 1.2)
        for i, (u, v, yaw) in enumerate(((5.6, 3.4, 0.7), (-4.4, 5.0, 2.4))):
            stand(w, F, m.skiff(('#2f6fa8', '#2f8a6a')[i], i), u, v, yaw, 1.0, 0.04, 1.6)
        string(w, [F(-2.7, -1.8, 2.4), F(-2.9, 3.6, 2.3)], 8, 0.45), string(w, [F(2.7, -1.8, 2.4), F(2.9, 3.6, 2.3)], 8, 0.45)
        w.lamps += [(F(-4.6, 1.9, 1.5), WARM, 34, 0.3), (F(3.0, 1.4, 1.5), WARM, 26, 0.3), (J(0, 0.6, 2.4), (0.80, 0.90, 1.0), 60, 1.2), (J(0, G, 3.0), (0.85, 0.92, 1.0), 70, 1.2)]
        # 對面的島：石頭砌的古厝、菜宅
        for part, u, v, yaw in ((m.minnan(4.0, 2.8, 1.8, 6), -7.4, G + 1.2, -1.25), (m.minnan(3.6, 2.6, 1.7, 9, coarse=True), 8.0, G + 2.2, 1.3)):
            stand(w, J, part, u, v, yaw, 1.0, 0.0, 2.6)
        for i, pts in enumerate(([(-5.2, G + 6.8), (-7.6, G + 6.4), (-8.6, G + 4.4)], [(6.0, G + 6.4), (8.0, G + 6.6), (9.2, G + 5.0)])):
            line = spline(np.array([J(u, v) for u, v in pts]), step=0.3)
            line[:, 2] = w.height(line[:, 0], line[:, 1])
            w.add(m.coral_wall(line, i))
        w.lamps += [(J(-5.2, G + 0.6, 1.2), WARM, 40, 0.3), (J(5.8, G + 1.6, 1.2), WARM, 40, 0.3)]
        string(w, [J(-5.4, G - 3.4, 1.8), J(-5.8, G + 2.6, 1.9), J(-3.0, G + 6.4, 2.0)], 9, 0.45), string(w, [J(5.4, G - 3.0, 1.8), J(5.9, G + 3.0, 1.9), J(3.4, G + 6.4, 2.0)], 9, 0.45)
        for i, (u, v) in enumerate(((-3.6, -1.0), (3.6, 4.4), (-3.2, 4.0), (4.2, -2.4), (-7.0, 1.0), (7.4, 1.4))):
            stand(w, F, m.cactus(i, 1.25), u, v, i * 1.3, 1.0, -0.02, 0.4)
        for i, (u, v) in enumerate(((-4.6, G + 5.6), (4.8, G + 5.4), (-6.2, G - 2.2), (6.4, G - 2.0), (2.2, G + 7.0), (-2.4, G + 7.0))):
            stand(w, J, m.cactus(i + 7, 1.3), u, v, i * 1.7, 1.0, -0.02, 0.4)
    w.later.append(make)
    grow(w, F, [('bush0', 4.6, -3.6, 1.0), ('bush1', -3.4, -4.6, 1.0), ('leaf', -7.8, 2.6, 1.0), ('leaf', 7.2, -2.6, 1.0), ('palm0', 7.4, -4.2, 0.9), ('palm1', -8.4, 0.2, 1.0)])
    grow(w, J, [('palm0', -9.2, G - 1.6, 1.0), ('palm1', 9.4, G - 0.8, 0.95), ('bush0', -5.4, G - 4.0, 0.9), ('bush1', 5.6, G - 4.4, 0.9)])


def board(color, seed=0):
    """插在沙裡的衝浪板"""
    t = np.linspace(0, np.pi, 15)
    p = np.column_stack([0.27 * np.sin(t) ** 0.75, 0 * t, 1.05 - 1.05 * np.cos(t)])
    q = np.vstack([p, (p * [-1, 1, 1])[1:-1][::-1]])
    s = Polygon(q[:, [0, 2]])
    g = [kit.plate(s, -0.035, 0.035, 'gloss', coat(color, 'gloss')), kit.plate(s.intersection(rect(-0.05, -1, 0.05, 3)), -0.04, 0.04, 'gloss', coat(WHITE, 'gloss'))]
    return join(g).turn(0.12, 0).on_vertices()


# ── 11 ──
def dress2(w, h):
    """綠島：碼頭外面是一圈珊瑚礁圍起來的潟湖，水面在遊戲裡畫（看得到底），海底有大硨磲貝、魚群、海馬郵筒"""
    F, S, C, low = h.F, h.shell_, h.C, DEEP - h.F.o[2]
    rng = np.random.default_rng(11)
    # 水面
    w.marks.append(dict(kind='lagoon', at=F(0, C, -F.o[2]), face=F.way(0, 1), hole=1, size=13.6 + 1.3, reach=8.4 + 1.3))
    # 岩壁和珊瑚：碰得到的都有碰撞
    ring = np.array(shapely.geometry.polygon.orient(h.pond.buffer(0.02)).exterior.segmentize(0.42).coords)[:-1]
    w.add(m.grotto(ring, low, -F.o[2] + 0.10, 4).put(F.o, F.yaw))
    for i, (u0, u1, high) in enumerate(h.wall_):
        w.add(m.reef(u0, u1, high, i + 1).put(F(0, h.reef, low), F.yaw))
    kinds = (lambda i, s: m.branch(i, s * 1.5, ('#e0584a', '#e8a13a', '#c85aa0', '#6f8ae0')[i % 4]), lambda i, s: m.brain(i, s, ('#c9a23a', '#5fa88a', '#b8708a')[i % 3]), lambda i, s: m.table_coral(i, s * 1.25, ('#8a6ad0', '#c98a4a', '#5f9ec0')[i % 3]),
             lambda i, s: m.tube_sponge(i, s, ('#e8b23a', '#d86a4a', '#a06ad0')[i % 3]), lambda i, s: m.sea_fan(i, s * 2.6, ('#b8408a', '#e07a3a', '#c8a03a')[i % 3]), lambda i, s: m.anemone(i, s * 1.15, '#d8b08a', ('#e86aa8', '#7fe0c0', '#c89aff')[i % 3]))
    n = 34
    for i in range(n):
        a = (i + rng.uniform(-0.3, 0.3)) * 2 * np.pi / n
        r = rng.uniform(0.935, 0.975)
        u, v = 8.4 * r * np.cos(a), C + 13.6 * r * np.sin(a)
        if abs(v - h.reef) < 0.9 and u < 3.4 or np.hypot(u - h.post[0], v - h.post[1]) < 1.3:
            continue
        s = rng.uniform(0.32, 0.55)
        z = float(h.bed_(u, v))
        k = int(rng.integers(6))
        turn = np.arctan2(v - C, u) + np.pi / 2 if k == 4 else rng.uniform(0, 6)
        w.add(kinds[k](i, s).put(F(u, v, z - 0.03), F.yaw + turn))
        c = F(u, v)
        rig.prism(h.solid, np.array([(c[0] + s * 0.6 * np.cos(q), c[1] + s * 0.6 * np.sin(q)) for q in np.arange(8) * np.pi / 4]), F.o[2] + z - 0.3, F.o[2] + z + s * 0.9, 'rough')
        w.sunken += [(f'kelp{int(rng.integers(2))}', *F(u + rng.normal(0, 0.45), v + rng.normal(0, 0.45))[:2], F.o[2] + z - 0.05, rng.uniform(0, 6), rng.uniform(0.7, 1.15)) for _ in range(2)]
    # 大硨磲貝：上面那片平常張開，球滾進去就蓋下來，再猛然打開把球吐出去
    w.add(m.clam().put(S(0, 0, 0.10), S.yaw))
    b = m.ball((0, 0, 0), 0.20, '#fff1e2', 'gloss', 2)
    w.add(b.on_vertices().put(S(0, 0.82, 0.34)))
    hinge = S(0, 1.22, 0.26)
    react(h, 'pearl', ghost(), [m.clam(True).turn(-1.02, 0).put(hinge, S.yaw)], hinge, S(0, -0.6, 1.2), kind='swing', axis=tuple(S.way(1, 0)), amount=0.92, rise=0.50, stay=0.38, back=0.12)
    w.marks.append(dict(kind='clam', at=S(0, 0, 0.5), face=S.way(0, -1), hole=1, size=1.4))
    # 海馬郵筒
    w.add(m.seahorse().put(F(*h.post, low), F.yaw - 0.95))
    # 魚：繞著圈子游，尾巴會擺
    for i, (kind, n, u, v, a, b_, z, T, turn, wide) in enumerate((('clown', 6, -4.2, C - 6.4, 1.7, 2.1, 0.75, 17, 1, (0.6, 0.45, 0.22)), ('tang', 9, 1.2, C - 1.5, 4.6, 6.8, 2.6, 31, -1, (1.3, 0.8, 0.5)), ('angel', 5, 3.4, C + 5.2, 2.2, 3.4, 1.5, 21, 1, (0.8, 0.5, 0.35)),
                                                                       ('major', 11, -1.6, C + 5.6, 3.6, 4.0, 2.35, 24, -1, (1.2, 0.7, 0.45)), ('pink', 14, 0.4, C + 1.0, 5.4, 9.2, 3.3, 38, 1, (1.4, 0.9, 0.5)), ('tang', 4, 4.6, C - 7.0, 1.5, 2.6, 1.1, 15, -1, (0.6, 0.4, 0.3)))):
        q = np.linspace(0, 2 * np.pi, 49)[:-1] * turn
        path = np.array([F(u + a * np.cos(e), v + b_ * np.sin(e), low + z + 0.22 * np.sin(e * 3)) for e in q])
        show_only(h, m.shoal(kind, n, i, wide, 1.25).turn(np.pi / 2), (0, 0, 0), [F(u, v, low + z)], kind='track', track=path, period=float(T), phase=0.17 * i)
        w.marks.append(dict(kind='swim', at=F(u, v, low + z), hole=1, mover=len(h.movers) - 1))
    q = np.linspace(0, 2 * np.pi, 49)[:-1]
    path = np.array([F(5.0 * np.cos(e) + 0.6, C + 8.6 * np.sin(e), low + 3.6 + 0.35 * np.sin(2 * e)) for e in q])
    show_only(h, m.turtle(3, 1.5).turn(np.pi / 2), (0, 0, 0), [F(0, C, low + 3.6)], kind='track', track=path, period=52.0, phase=0.4)

    def make():
        # 碼頭
        st = h.pier
        rig.planks(h, st, base='#c9b08f', seed=2)
        rig.piles(w, [F(e * 1.58, v)[:2] for v in (2.6, 5.0, 7.45) for e in (-1, 1)], F.o[2] + 0.42, 0.11, '#8f7a63', 6.0)
        for e in (-1, 1):
            w.add(pirate.torch(1.5, 3 + e).put(F(e * 1.62, 7.2, 0.30), F.yaw))
            w.lamps.append((F(e * 1.62, 7.2, 1.95), WARM, 40, 0.2))
        w.add(m.dive_flag(2.7).put(F(2.6, 3.4, float(w.height(*F(2.6, 3.4)[:2])) - F.o[2]), F.yaw + 0.3))
        stand(w, F, whole(pirate.hut(3.4, 2.8, 1.8, 0.35, 4, '#4a8fae', '潛水', porch=0.9)), -6.1, 1.9, -1.15, 1.0, 0.0, 2.8)
        for i in range(5):
            stand(w, F, m.tank(('#e9b83a', '#c8372b', '#2f6fa8')[i % 3]), -4.0 + 0.02 * i, 0.3 + 0.30 * i, 0.3 * i, 1.0, 0.0)
        for i, c in enumerate(('#e8623a', '#3aa6b8', '#f3c23a')):
            stand(w, F, board(c, i), 3.6 + 0.42 * i, 0.4, 0.25 * i, 1.0, -0.05)
        w.add(whole(pirate.rowboat(3.4, 0.9, 5, '#3f8fae')).put(V(*F(-3.4, 9.4)[:2], -0.16), F.yaw + 1.3))
        w.lamps += [(F(-4.6, 2.2, 1.7), WARM, 44, 0.3), (F(2.4, -0.6, 2.0), WARM, 26, 0.3)]
        string(w, [F(-2.4, -1.8, 2.4), F(-2.0, 3.4, 2.3), F(-1.7, 7.0, 2.1)], 8, 0.45), string(w, [F(2.4, -1.8, 2.4), F(2.0, 3.4, 2.3), F(1.7, 7.0, 2.1)], 8, 0.45)
        # 海底的燈光：貝殼、郵筒、珊瑚各有各的顏色，水裡才不會黑黑一片
        w.lamps += [(S(0, -0.5, 1.7), (0.45, 0.85, 1.0), 34, 0.5), (F(h.post[0] + 0.9, h.post[1] - 2.2, low + 3.0), (1.0, 0.86, 0.66), 130, 0.4), (F(-5.6, C - 5.4, low + 1.6), (1.0, 0.45, 0.75), 60, 0.5), (F(5.8, C - 4.4, low + 1.6), (0.35, 0.9, 0.85), 60, 0.5),
                    (F(5.8, C + 5.0, low + 1.8), (0.65, 0.5, 1.0), 70, 0.5), (F(-5.4, C + 5.2, low + 1.8), (0.35, 0.8, 1.0), 60, 0.5), (F(0, C - 3.6, -F.o[2] - 0.3), (0.55, 0.88, 1.0), 260, 1.6), (F(0, C + 6.0, -F.o[2] - 0.3), (0.55, 0.88, 1.0), 260, 1.6), (F(2.6, C + 0.6, low + 2.6), (0.6, 0.9, 1.0), 50, 0.6)]
        # 一串一串的氣泡
        for i, (u, v) in enumerate(((-5.0, C - 7.0), (5.4, C - 2.0), (-6.0, C + 3.6), (4.0, C + 8.4), (-2.0, C + 8.8))):
            rig.puff(w, F(u, v, low + 0.3), 'Drop', (0, 0, 1.05), (0.10, 0.10, 0.05), 0.10, 0.05, 3.6, ('#dffaff', '#bfeef8'), 1.0, 0.75, 0.0, 5, (4.6, 0.19 * i, 0.45))
        # 圍著潟湖的那圈礁石上：石頭、椰子樹、海鳥歇腳的木樁
        for i in range(30):
            a = rng.uniform(0, 2 * np.pi)
            u, v = (8.4 + rng.uniform(1.0, 2.4)) * np.cos(a), C + (13.6 + rng.uniform(1.0, 2.2)) * np.sin(a)
            p = F(u, v)
            if v < 9.5 and abs(u) < 3.4 or float(w.height(p[0], p[1])) < -0.2:
                continue
            s = rng.uniform(0.22, 0.55)
            w.add(kit.rock((s, s * 0.85, s * 0.6), i, 2, 12, tint=V(1.9, 1.62, 1.28) * rng.uniform(0.8, 1.1), snow=0).on_vertices().put((p[0], p[1], float(w.height(p[0], p[1])) + s * 0.15), a))
        # 綠島燈塔
        p = F(1.0, C + 25.0)
        w.add(taiwan_models.lighthouse(6.0).put((p[0], p[1], 0.86), F.yaw))
        w.lamps.append((V(p[0], p[1], 6.4), (1.0, 0.92, 0.7), 60, 0.3))
    w.later.append(make)
    isle(F.shape(translate(egg(5.6, 5.0, k=0.10), 1.0, C + 25.0)), 0.9, 2.6, 0.3)
    grow(w, F, [('palm0', -7.0, -2.4, 1.0), ('palm1', 6.0, -2.0, 0.95), ('palm0', 5.4, 2.8, 0.9), ('palm1', -2.4, -5.6, 1.0), ('palm0', 2.4, -5.8, 0.9), ('palm1', -10.2, C - 4.0, 0.9), ('palm0', 10.2, C + 3.0, 0.95), ('palm1', -9.6, C + 6.4, 0.85), ('palm0', 6.6, C + 13.2, 0.9), ('palm1', -5.0, C + 14.8, 1.0), ('palm1', 10.0, C - 6.0, 0.8)])
    grow(w, F, [('leaf', 3.4, 1.8, 0.9), ('hib', -2.8, 3.4, 0.9), ('bush0', 4.6, -3.4, 1.0), ('leaf', -6.8, 3.6, 1.0), ('hib', 3.0, -2.8, 0.9), ('bush1', -3.4, -3.4, 1.0), ('leaf', 9.6, C - 2.0, 0.8), ('leaf', -9.8, C + 1.6, 0.8), ('bush1', 3.4, C + 15.2, 0.9)])


# ── 12 ──
def dress3(w, h):
    """金門：睡著的風獅爺、旗子（吼了以後全部轉向）、閩南古厝、高粱田、沙灘上的軌條砦、莒光樓"""
    F, G, L = h.F, h.G, h.lion
    J1, V1, BLOW = h.blow
    # 風獅爺：臉朝開球的人。睡著的時候眼皮蓋著，被敲醒就張開
    K = 0.555
    plinth = lathe([(1.0, -0.6), (1.0, 0.10), (0.92, 0.18), (0.0, 0.18)], 28, 'stone', V(1.45, 1.36, 1.2), 40)
    w.add(plinth.on_vertices().put(L(0, 0, 0.27), L.yaw), m.lion(0.0, 0.085, cape=None, stand=False).scale(K).put(L(0, 0, 0.43), L.yaw + np.pi))
    cape = m.lion_cape().scale(K).put(L(0, 0, 0.43), L.yaw + np.pi)
    show_only(h, cape, L(0, 0, 1.6), [L(0, -1.4, 1.6)], kind='slide', **{'from': (0, 0, 0)}, to=(0, 0, 0.0001), period=4.0)
    w.marks.append(dict(kind='flap', at=L(0, 0, 1.0), face=L.way(0, 1), hole=2, mover=len(h.movers) - 1, size=0.16))
    face = L.yaw + np.pi
    for e in (-1, 1):
        o = Frame(*L(0, 0, 0.43), face)(e * 0.50 * K, -0.55 * K, (3.55 + 1.02) * K)
        part = m.eyelid().scale(K).put(o, face)
        react(h, 'roar', ghost(), [part], o, L(0, 2.0, 2.4), kind='swing', axis=tuple(Frame(0, 0, 0, face).way(1, 0)), amount=-1.95, rise=0.25, stay=BLOW - 0.9, back=0.6)
    w.marks.append(dict(kind='lion', at=Frame(*L(0, 0, 0.43), face)(0, -1.0 * K, 3.5 * K), face=L.way(0, 1), hole=2, size=1.0))
    w.marks.append(dict(kind='wind', at=F(0, J1, 0.4), face=F.way(0, 1), hole=2, size=V1 - J1, reach=3.4))
    # 旗子：平常往開球台這邊飄，風獅爺一吼就整面甩過去
    for i, (u, v, c, word) in enumerate(((-4.9, 11.6, m.RED, '風'), (4.9, 11.6, '#2f6fa8', '獅'), (-3.9, 17.8, '#e9a83a', '爺'), (3.9, 17.8, m.RED, '鎮'), (-4.0, 24.0, '#2f7d4f', '風'), (4.0, 24.0, '#e9a83a', '止'), (-5.2, 30.2, m.RED, '煞'), (6.6, 30.2, '#2f6fa8', '安'))):
        z = max(float(ground(*F(u, v)[:2])), 0.0) if v > 16 else F.o[2] - 0.1
        o = V(*F(u, v)[:2], max(z, 0.0) + (2.7 if v < 16 or v > 29 else 3.1))
        w.add(m.pole(0.42).put(o, 0.0))
        part = m.banner(c, word, m.GOLD if c != '#e9a83a' else m.RED).put(o, F.yaw - np.pi / 2)
        react(h, 'roar', ghost(), [part], o, o + F.way(0, 0, 0.9), kind='swing', amount=np.pi * (1 if i % 2 else -1), rise=0.9, stay=BLOW - 1.6, back=1.4, delay=0.15 + 0.02 * v)
        w.marks.append(dict(kind='flap', at=o, face=F.way(1, 0), hole=2, mover=len(h.movers) - 1, size=0.10))

    def make():
        # 村子：閩南古厝、石燈、看家的小風獅爺
        for part, u, v, yaw in ((m.minnan(4.2, 3.0, 1.85, 3), -7.0, 1.6, -1.35), (m.minnan(3.8, 2.8, 1.8, 5), 7.0, 0.8, 1.45), (m.minnan(3.6, 2.8, 1.8, 8, coarse=True), 7.4, 5.6, 1.6)):
            stand(w, F, part, u, v, yaw, 1.0, 0.0, 2.9)
        for i, (u, v) in enumerate(((-4.9, 4.4), (4.9, 7.4))):
            stand(w, F, town.stone_lamp(0.62, i, 1.0).on_vertices(), u, v, 0.0)
            w.lamps.append((F(u * 0.92, v, 1.0), WARM, 26, 0.2))
        stand(w, F, m.lion(0.0, 0.13), 4.0, -0.2, -0.45, 0.40, 0.10, 0.8)
        string(w, [F(-2.7, -2.0, 2.5), F(-4.8, 3.4, 2.4)], 9, 0.5), string(w, [F(2.7, -2.0, 2.5), F(4.8, 5.0, 2.4)], 10, 0.5)
        w.lamps += [(L(0, 2.6, 1.0), (1.0, 0.78, 0.5), 70, 0.4), (F(-6.0, 2.0, 2.4), WARM, 40, 0.3), (F(6.0, 1.0, 2.4), WARM, 40, 0.3), (F(0, G, 3.4), (1.0, 0.9, 0.75), 70, 1.2), (F(0.6, G + 6.6, 1.4), WARM, 120, 0.6), (F(0, 11.0, 3.0), (1.0, 0.88, 0.7), 40, 1.0)]
        for i, (u, v, n) in enumerate(((0.0, 18.6, 5), (0.4, 27.6, 5), (-7.6, 27.0, 4), (7.8, 25.6, 4))):       # 沙灘和海裡的軌條砦
            p = F(u, v)
            z = float(w.height(p[0], p[1]))
            w.add(m.rails_beach(n, i + 3).put((p[0], p[1], max(z + 0.05, 0.04)), F.yaw + 0.1 * (i - 1)))          # 海裡的也露出水泥墩，不然只看到幾根黑線
        stand(w, F, m.juguang(), 0.6, G + 10.8, 0.0, 1.0, 0.0, 4.6)
        for e in (-1, 1):
            stand(w, F, m.lion(0.0, 0.13, cape='#d9a53a' if e > 0 else m.RED), e * 6.6, G + 4.6, -e * 0.5, 0.42, 0.10, 0.8)
        w.add(whole(pirate.rowboat(3.4, 0.9, 7, '#4a6f8a')).put(V(*F(9.6, 12.0)[:2], -0.16), F.yaw + 0.4))
    w.later.append(make)
    grow(w, F, [('pine0', -9.2, -1.8, 1.0), ('pine1', 9.4, 3.2, 1.0), ('pine0', 4.4, -4.8, 1.0), ('pine1', -5.2, -4.2, 1.0), ('pine0', -9.0, 5.6, 0.8), ('pine1', -7.6, G + 6.0, 1.1), ('pine0', 8.6, G + 6.6, 1.1), ('pine0', -9.4, G + 2.6, 0.9), ('pine1', 9.8, G + 2.0, 0.95), ('pine1', -4.8, G + 13.0, 1.0), ('pine0', 6.0, G + 13.4, 1.0)])
    grow(w, F, [('bush0', 5.2, 3.4, 0.9), ('bush1', -4.2, -1.6, 0.9), ('bush0', -7.0, G - 4.6, 1.0), ('bush1', 7.0, G - 3.6, 1.0), ('hib', -6.8, G + 6.8, 1.0), ('hib', 7.0, G + 6.6, 1.0)])
    rng = np.random.default_rng(12)
    for a, b, c, d in ((-8.4, 5.6, -5.4, 13.0), (5.4, 8.4, 8.2, 13.4)):
        for u in np.arange(a, c, 0.62):
            for v in np.arange(b, d, 0.62):
                grow(w, F, [(f'corn{rng.integers(3)}', u + rng.uniform(-0.12, 0.12), v + rng.uniform(-0.12, 0.12), rng.uniform(0.8, 1.1))])


# ── 13 ──
def dress4(w, h):
    """馬祖的北海坑道：黑漆漆的水面（只有一兩公分深），球碰到哪裡哪裡就亮；外面是芹壁的石頭屋"""
    F, G, zf = h.F, h.G, h.zf
    V0, V1 = CAVE['v0'], CAVE['v1']
    # 地上的一層水：遊戲的著色器在球碰過的地方畫藍眼淚（第二層材質借來當記號：6）
    holes = shapely.union_all([Point(u, v).buffer(r * 0.9) for u, v, r in PILLARS])
    p, f, d = rig.sheet(h.hall.union(rect(-1.8, V0 + 0.6, 1.8, V0 + 1.4)).difference(holes), 0.0, 0.42, (0.2,), True)
    p[:, 2] = zf(p[:, 0], p[:, 1]) + 0.014          # 地板的格子比較粗，碗邊會差到一公分
    g = kit.Part(np.array([F(*q) for q in p]), f, np.tile(Z, (len(p), 1)), np.full((len(p), 2), 0.5), 'water', hexa('#0b2c40'), mix=0.30 * (1 - smooth(0, 0.35, d)))
    g.layer2[:], g.film[:] = 6, 1
    w.add(g.on_vertices())
    w.marks.append(dict(kind='tears', at=F(0, (V0 + V1) / 2, 0.0), face=F.way(0, 1), hole=3, size=(V1 - V0) / 2 + 0.8, reach=CAVE['wide'] + 0.6))
    w.marks.append(dict(kind='glow', at=h.cup + Z * 0.05, hole=3, size=1.0))

    def make():
        hill = m.cave_hill(V0 - 0.2, V1 + 3.2, 7.4, 7.8, 1)
        roof = hill.p[hill.n[:, 2] > 0.55].copy()
        peak = float(np.quantile(roof[np.hypot(roof[:, 0] - 0.6, roof[:, 1] - 30.0) < 1.1, 2], 0.2))
        w.add(m.cavern(h.hall, V0 + 0.4, V1 + 0.2, CAVE['high'], 2).put(F.o, F.yaw), hill.put(F.o, F.yaw), m.cave_gate().put(F(0, V0 - 0.42), F.yaw))
        for i, (u, v, r) in enumerate(PILLARS):
            w.add(m.cave_pillar(r, 4.9, i).put(F(u, v), F.yaw))

        def spot(rng):
            v = rng.uniform(V0 + 3.0, V1 - 1.5)
            a = rng.uniform(0.25, np.pi - 0.25)
            return F(-np.cos(a) * 5.0, v, 1.75 + 2.75 * np.sin(a))
        w.add(m.glowworms(spot, 4, 150))
        w.lamps += [(F(0, V0 + 0.4, 2.3), (1.0, 0.78, 0.5), 20, 0.3), (F(h.G * 0 + 0.7, G + 0.4, 1.6), (0.25, 0.65, 1.0), 20, 0.4), (F(0, 13.0, 3.4), (0.22, 0.55, 1.0), 60, 0.8), (F(0, 22.0, 3.4), (0.22, 0.55, 1.0), 60, 0.8), (F(0.4, 31.0, 3.0), (0.22, 0.55, 1.0), 50, 0.8), (F(0, V0 - 2.0, 2.6), WARM, 40, 0.4)]
        # 芹壁的石頭屋：一棟一棟疊在開球台兩邊
        for i, (u, v, yaw, L, D, k) in enumerate(((-5.8, 0.4, -1.2, 3.0, 2.5, 2), (-5.6, -3.8, -0.9, 2.6, 2.4, 2), (5.8, 0.0, 1.3, 3.2, 2.5, 2), (5.4, -4.2, 1.0, 2.7, 2.3, 3), (-0.6, -6.8, np.pi, 3.4, 2.6, 2))):
            stand(w, F, m.qinbi(L, D, k, i), u, v, yaw, 1.0, 0.0, 2.2)
        string(w, [F(-2.6, -2.0, 2.5), F(-2.8, 2.6, 2.4)], 8, 0.45), string(w, [F(2.6, -2.0, 2.5), F(2.8, 2.6, 2.4)], 8, 0.45)
        w.lamps += [(F(-4.0, 0.6, 1.6), WARM, 34, 0.3), (F(4.0, 0.2, 1.6), WARM, 34, 0.3)]
        # 山頂的草叢和松樹、山腳的礁石
        tree, rng = cKDTree(roof[:, :2]), np.random.default_rng(31)
        for i in range(52):
            u, v = rng.uniform(-6.6, 6.6), rng.uniform(V0 + 1.4, V1 + 1.6)
            d, j = tree.query((u, v))
            if d < 0.5 and roof[j, 2] > 5.8 and np.hypot(u - 0.6, v - 30.0) > 2.2:
                k = ('bush0', 'bush1', 'leaf', 'bush0', 'pine0', 'hib', 'pine1')[i % 7]
                w.sunken.append([k, *F(u, v)[:2], F.o[2] + roof[j, 2] - 0.12, rng.uniform(0, 6.28), rng.uniform(0.75, 1.1) * (0.8 if k[0] == 'p' else 1.0)])
        for i, (u, v, s) in enumerate(((-9.4, 33.0, 1.5), (9.2, 37.4, 1.7), (-7.0, 41.4, 1.3), (3.4, 44.6, 1.6), (9.8, 21.0, 1.2), (-9.8, 14.0, 1.2))):
            q = F(u, v)
            w.add(pirate.crag((s, s * 0.8, s * 1.4), i + 13, 0.42, 0.6, V(1.05, 0.98, 0.90), 0.15).put((q[0], q[1], 0.0), i * 1.3))
        # 山頂的燈塔
        w.add(taiwan_models.lighthouse(5.2).put(F(0.6, 30.0, peak - 0.15), F.yaw))
        w.lamps.append((F(0.6, 30.0, peak + 5.15), (1.0, 0.94, 0.75), 90, 0.3))
        # 靠岸的海面也有一點一點的藍眼淚
        rng = np.random.default_rng(3)
        for i in range(46):
            u, v = rng.uniform((-13, -9), (13, 44))
            q = F(u, v)
            z = float(w.height(q[0], q[1]))
            if -2.2 < z < -0.1:
                rig.puff(w, V(q[0], q[1], 0.06), 'Star', (0, 0, 0.12), (1.5, 1.5, 0.02), 0.10, 0.22, 1.8, ('#3fc8ff', '#7ff0ff'), 1.7, 0.9, 0.0, 4)
        w.add(whole(pirate.rowboat(3.4, 0.9, 9, '#3f6f8a')).put(V(*F(9.8, 2.0)[:2], -0.16), F.yaw + 0.4))
    w.later.append(make)
    w.taken.append(F.shape(rect(-8.4, V0 - 0.6, 8.4, V1 + 4.0)))
    grow(w, F, [('pine0', 8.6, -2.4, 0.9), ('pine1', -8.6, -1.6, 0.9), ('pine0', 2.8, -8.0, 0.9), ('pine1', -4.0, -7.6, 0.9)])
    grow(w, F, [('bush0', 3.6, 2.4, 0.9), ('bush1', -3.6, 2.6, 0.9), ('bush0', 3.4, -2.6, 0.9), ('hib', -3.4, -2.0, 0.9)])


# ── 14 ──
def flat_text(F, word, at, high, turn, zf, tint, layer='painted', lift=0.010):
    """平躺在碗裡、坡上的字：每個點照 `zf(u, v)` 的高度"""
    p, f = rig._glyphs(word, 0.004)
    p = np.asarray(p, float)[:, :2] * high / rig._font[1]
    c, s_ = np.cos(turn), np.sin(turn)
    q = np.column_stack([at[0] + p[:, 0] * c - p[:, 1] * s_, at[1] + p[:, 0] * s_ + p[:, 1] * c])
    z = zf(q[:, 0], q[:, 1]) + lift
    g = kit.Part(np.array([F(u, v, h) for (u, v), h in zip(q, z)]), np.asarray(f), np.tile(Z, (len(q), 1)), q / 2, layer, tint)
    a = g.p[g.f]
    down = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0])[:, 2] < 0
    g.f[down] = g.f[down][:, ::-1]
    g.film[:] = 1
    return g.on_vertices()


def dress5(w, h):
    """澎湖花火節：火柴點著的引線沿著球道燒到大煙火筒；對面是雙心石滬、彩虹橋，海上停著放煙火的船"""
    F, zf, zy = h.F, h.weirs, h.zy
    C1, C2 = h.hearts
    P, R = h.drum
    # 引線：從開球台前面的火柴頭，貼著左邊的石頭一路燒到煙火筒
    hump = lambda q: 0.42 * np.exp(-((q - 11.0) / 2.0) ** 2) * (3 < q < 19)
    line = [F(-1.66, 2.6, 0.05)] + [F(-1.66, q, 0.04 + float(hump(q))) for q in np.arange(3.6, 21.2, 1.0)] + [F(-2.02, 22.6, 0.04), F(-2.34, 24.0, 0.04), F(-2.50, 24.9, 0.05), F(-2.30, 25.45, 0.05)]
    path = spline(np.array(line), step=0.6)
    w.marks.append(dict(kind='fuse', at=F(0, P, -0.2), face=F.way(0, 1), hole=4, size=10.0, reach=R, path=[q for q in path]))
    w.marks.append(dict(kind='party', at=h.cup + Z * 0.4, hole=4, size=1.6))

    def make():
        w.add(m.fuse(line, 0.045), m.match(2.6).put(F(-1.72, 2.36, 0.10), F.yaw + 2.75), m.matchbox().put(F(-4.1, 3.7, float(w.height(*F(-4.1, 3.7)[:2])) - F.o[2]), F.yaw + 0.55, 1.15))
        # 煙火筒的頂：一圈金、一圈紅，中間一朵煙火，寫著四個字
        disc = lambda r: Point(0, P).buffer(r, 40)
        a = np.linspace(0, 2 * np.pi, 33)[:-1]
        burst = Polygon(np.column_stack([np.cos(a) * np.where(np.arange(32) % 2, 0.42, 0.98), P + np.sin(a) * np.where(np.arange(32) % 2, 0.42, 0.98)]))
        for q, c in ((disc(R).difference(disc(R - 0.14)), m.GOLD), (disc(R - 0.14).difference(disc(R - 0.72)), '#b5241e'), (disc(R - 0.72).difference(disc(R - 0.80)), m.GOLD), (disc(R - 0.80).difference(burst), '#27305a'), (burst.difference(disc(0.26)), '#ffd35a'), (disc(0.26), '#e8437a')):
            g = m.painted_on(F, q, zy, coat(c, 'gloss'), 'gloss', 0.007, 0.3)
            g.film[:] = 1
            w.add(g)
        for i, ch in enumerate('萬紫千紅'):
            q = np.pi * (0.75 - 0.5 * i)
            w.add(flat_text(F, ch, (np.cos(q) * (R - 0.43), P + np.sin(q) * (R - 0.43)), 0.40, q - np.pi / 2, zy, coat('#ffe9a8', 'gloss'), 'gloss', 0.022))
        for r_, z0, k in ((R + 0.31, 0.0, 0), (R + 0.31, 0.30, 1), (R + 0.31, 0.60, 2)):       # 三層沙包
            for i, q in enumerate(np.arange(np.radians(-20) + 0.13 * (k % 2), np.radians(200), 0.262)):
                w.add(m.sandbag(i + k * 20, 0.80).put(F(r_ * np.cos(q), P + r_ * np.sin(q), z0 - 0.02), F.yaw + q + np.pi / 2))
        for i, (u, v, yaw) in enumerate(((-4.4, 22.0, 0.4), (4.5, 22.4, -0.3), (4.9, 25.2, 1.2), (-4.7, 26.8, 0.9), (-3.4, 12.6, 0.2), (3.4, 9.0, -0.4), (3.5, 16.0, 0.3))):
            stand(w, F, m.rockets(i), u, v, yaw, 1.15, 0.0, 0.7)
        # 觀音亭、攤子、燈串
        stand(w, F, town.pavilion(1.5, 2.2, 6, '#c9542f', 2, True, True).on_vertices(), -5.6, -2.0, 0.3, 1.0, 0.05, 2.4)
        for i, (c, t, u, v, yaw) in enumerate((('#c8372b', '花枝丸', 4.9, -2.4, 1.25), ('#2f7d4f', '炸粿', 5.1, 0.0, 1.4), ('#e9b83a', '燒酒螺', 5.1, 2.4, 1.6))):
            stand(w, F, stall(c, t, i + 3), u, v, yaw, 1.15, 0.03, 1.0)
        colors = ('#ff7a5a', '#ffd38a', '#7fd0ff', '#ff9ad0')
        string(w, [F(-2.8, -2.0, 2.5), F(-3.0, 5.0, 2.5), F(-2.8, 12.0, 2.9), F(-3.0, 19.4, 2.5)], 11, 0.5, colors), string(w, [F(2.8, -2.0, 2.5), F(3.0, 5.0, 2.5), F(2.8, 12.0, 2.9), F(3.0, 19.4, 2.5)], 11, 0.5, colors[::-1])
        w.lamps += [(F(4.0, 0.0, 1.5), WARM, 60, 0.4), (F(-5.6, -2.0, 1.6), WARM, 40, 0.3), (F(0, P - 0.4, 3.4), (1.0, 0.82, 0.6), 90, 0.8), (F(-2.6, 3.0, 1.4), (1.0, 0.6, 0.3), 14, 0.2)]
        # 彩虹橋：橫跨在球飛過去的路上
        A = Frame(*F(0, 41.5)[:2], 0.0, F.yaw + np.pi / 2)
        w.add(m.rainbow(-12.5, 12.5, 1.9, 7.6, 0.2).put(A.o, A.yaw), m.deck_bridge(11.8, 2.2).put(A.o, A.yaw))
        for i in range(9):
            y = -10 + i * 2.5
            w.lamps.append((A(0, y, 1.6 + 2.2 * (1 - (abs(y) / 11.8) ** 2.2)), tuple(hexa(m.NEON[i % 7]) * 0.7 + 0.3), 16, 0.5))
        # 兩顆心：貼在裡面的粉紅色霓虹線；伸到岸邊的長堤
        for shape, col in zip(h.pure, ('#ff5fa2', '#ff7a5f')):
            ring = shape.buffer(-0.62).buffer(0.25).buffer(-0.25)
            w.add(m.painted_on(F, ring.difference(ring.buffer(-0.13)), zf, hexa(col) * 1.35, 'glow'))
        for pts in ([(-6.0, C1 + 3.6), (-9.2, C1 + 6.4), (-11.0, C1 + 11.0), (-10.4, C1 + 16.5)], [(4.6, C2 + 2.6), (7.6, C2 + 5.2), (8.6, C2 + 9.5)]):
            c = spline(np.array([F(u, v, 0) for u, v in pts]), step=0.3)
            c[:, 2] = 0.10
            weir(w, c)
        w.lamps += [(F(0, C1, 4.6), (0.8, 0.9, 1.0), 80, 1.4), (F(0, C2, 4.0), (0.85, 0.92, 1.0), 70, 1.4)]
        # 放煙火的平臺船
        for i, (u, v, yaw) in enumerate(((-15.0, C2 + 6.0, 0.3), (0.0, C2 + 17.0, 0.0), (15.0, C2 + 5.0, -0.3), (-19.0, C1 - 12.0, 0.8), (20.0, C1 - 10.0, -0.7))):
            p = F(u, v)
            w.add(m.barge(i).put((p[0], p[1], 0), F.yaw + yaw))
            w.marks.append(dict(kind='firework', at=V(p[0], p[1], 0.9), size=(11.0, 14.5, 12.0, 13.0, 12.5)[i]))
        for i, (u, v) in enumerate(((-4.6, 34.0), (4.4, 36.0), (-4.2, 46.0), (4.6, 46.4), (-9.6, 50.0), (9.8, 52.0))):
            p = F(u, v)
            w.add(m.buoy(m.RED if i % 2 else '#2f7d4f', 0.9).put((p[0], p[1], 0.02)))
        w.add(m.skiff('#c8372b', 4).put(V(*F(7.4, 9.6)[:2], -0.18), F.yaw + 1.2), m.skiff('#2f8a6a', 6).put(V(*F(-7.8, 14.0)[:2], -0.18), F.yaw + 1.9))
    w.later.append(make)
    grow(w, F, [('pine0', -8.4, 1.6, 0.9), ('pine1', 7.8, 4.6, 0.9), ('palm0', -3.8, -4.8, 0.9), ('palm1', 3.4, -5.2, 0.9), ('palm0', -8.6, -3.4, 0.9), ('palm1', 8.2, -1.0, 0.9), ('palm0', -6.4, 24.0, 0.85), ('palm1', 8.4, 21.6, 0.9), ('bush0', -3.6, 6.6, 0.9), ('hib', 3.6, 5.0, 0.9), ('hib', -3.6, -1.2, 0.9), ('bush1', 3.8, 12.6, 0.9), ('bush0', -3.8, 16.4, 0.9)])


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
    w.kinds |= {f'corn{i}': m.sorghum(i) for i in range(3)} | {f'kelp{i}': m.kelp(i) for i in range(2)}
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
    w.trees = [t for t in trees if not clear.contains(Point(t[1], t[2]))] + [list(t) for t in w.sunken]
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
    w.sheets = (2, 3, 4, 5)                     # `seas` 裡會分開的四片海
    w.lamps, w.clear, w.planted, w.lakes = [], [], [], []
    w.streets, w.taken, w.sky, w.fields, w.sunken = [], [], [], [], []
    stone = lambda **k: functools.partial(curbs.stone, high=0.30, thick=0.34, snow=0, **k)
    w.styles.update(
        coral=stone(lo=0.35, hi=0.8, tint=V(1.25, 1.12, 0.92), cap=None), stone=stone(lo=0.4, hi=0.8, tint=V(0.80, 0.80, 0.82), cap=None), granite=stone(lo=0.5, hi=1.0, tint=V(1.35, 1.22, 1.05), cap=None),
        brick=functools.partial(curbs.stone, high=0.28, thick=0.32, snow=0, lo=0.45, hi=0.75, tint='#ffffff', layer='brick', cap=None), weir=functools.partial(curbs.stone, high=0.42, thick=0.62, skirt=1.45, snow=0, lo=0.4, hi=0.8, tint=V(0.72, 0.70, 0.68), cap=None),
        log=functools.partial(curbs.timber, high=0.26, thick=0.20, skirt=0.26, snow=0, base='#b08a62'), gunwale=functools.partial(swept, high=0.20, thick=0.14, skirt=0.10, color='#f1ede2', layer='painted'),
        shell=functools.partial(swept, high=0.34, thick=0.55, skirt=0.6, color='#7a8f4a', layer='gloss'), foam=functools.partial(foam, high=0.46, thick=0.24, skirt=0.3, color='#dff4ff', layer='gloss'), crest=functools.partial(lip, color='#e6f7ff'),
        wallbrick=functools.partial(curbs.stone, high=0.75, thick=0.36, snow=0, lo=0.45, hi=0.75, tint='#ffffff', layer='brick', cap=None), neon=neon, flush=functools.partial(flush, skirt=0.5, color='#b59a78'), bare=bare, wall=wall_only)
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
    rig.ocean(w, 0.0, OCEAN, reef=0.5, cut=gaps(w))
    seas(w)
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
