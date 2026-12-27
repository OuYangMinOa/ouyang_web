"""幽靈古堡：遊樂園的鬼屋一走進去，是滿月底下一座沒有屋頂的老城堡。五洞，比前九洞難。

  南：10 墓園（西）　12 圖書室（東）
  中：11 會動的樓梯（西）　13 管風琴（東）
  北：城堡　14 女巫的大鍋（東北）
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
import manor_models as m
import rig
from kit import V, box, hexa, join, lathe, mesh, smooth, surface, tube, unit
from lane import Hole, gutter_section
from manor_models import BONE, CARPET, DARK, GOLD, PALE, SLIME, STONE, WOODY, Z, coat, flat_on, lay
from park import bare, carpet, inside, ride, under, wall_only
from park_models import upward
from rig import Frame, pad
from toys import coarse, flush, lip, refine, swept
from world import World

GRASS, TEAL_RUG, PLUM_RUG = '#86b265', '#2f8078', '#6a3f92'
BASE = 0.12
MOON = (-0.42, 0.74, 0.53)
WARM, GREEN = (1.0, 0.60, 0.28), (0.45, 1.0, 0.30)


# ── 這裡的邊 ──
def skirting(hole, path, out, up, ring, high=0.26, thick=0.16, skirt=0.3, color='#6b3f2a'):
    """地毯兩邊的木頭踢腳線，上緣一條金線"""
    swept(hole, path, out, up, ring, high, thick, skirt, color, 'wood')
    hole.show.append(tube(path + out * thick * 0.5 + up * (high + 0.005), 0.026, 6, 'gloss', coat(GOLD, 'gloss'), caps='gloss').on_vertices())


def banister(hole, path, out, up, ring, high=0.62, thick=0.14, skirt=0.3, color=WOODY):
    """平台的欄杆：下面一條木頭、一根一根的小柱子、上面一條扶手。球衝太快會被擋下來"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    c = coat(color, 'wood')
    keep = hole.solid
    hole.solid = lane.Solid()                 # 下面那一條只要樣子，碰撞已經有了
    swept(hole, path, out, up, ring, 0.12, thick, skirt, color, 'wood')
    hole.solid = keep
    mid = path + out * thick * 0.5
    hole.show.append(tube(mid + up * (high - 0.02), 0.055, 8, 'wood', c * 1.25, caps='wood').on_vertices())
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / 0.24)))
    one = lathe([(0.030, 0), (0.030, 0.05), (0.018, 0.09), (0.036, 0.24), (0.018, 0.38), (0.028, 0.45)], 7, 'wood', c * 1.15)
    hole.show.append(join([one.copy().move(*(q + Z * 0.10)) for q in at((np.arange(n) + 0.5) * s[-1] / n, mid)]).on_vertices())


def iron(hole, path, out, up, ring, high=0.30, thick=0.30, skirt=0.5):
    """墓園的邊：石頭矮牆上面插著鐵欄杆"""
    curbs.stone(hole, path, out, up, ring, high, thick, skirt, 0, STONE_TINT, 0.5, 1.0)
    top = path + out * thick * 0.5 + up * high
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / 2.6)))
    k = at(np.linspace(0, s[-1], n + 1), top)
    for a, b in zip(k[:-1], k[1:]):
        if np.linalg.norm(b - a) > 0.4:
            hole.show.append(m.fence_bars(a, b, 0.85, 0.24))


STONE_TINT = '#b9b2cf'


def plinth(w, shape, z, base=0.0, thick=0.5, seed=0, tint=STONE, out=0.30, skip=None, course=0.5):
    """架高的平台底下：一圈石牆從地面砌到球道底下。`shape` 是世界座標的輪廓，`z` 是高度或 (x, y) 的函數"""
    ring = np.array(shapely.geometry.polygon.orient(shape.buffer(out - thick / 2 + 0.02, join_style='mitre').simplify(0.22)).exterior.coords)
    for i, (a, b) in enumerate(zip(ring[:-1], ring[1:])):
        l = np.linalg.norm(b - a)
        if l < 0.25 or (skip and skip(*((a + b) / 2))):
            continue
        d = (b - a) / l
        zf = z if callable(z) else (lambda x, y: z)
        w.add(m.masonry(a - d * 0.0, b, lambda s, a=a, d=d: float(zf(*(a + d * s))) - base - 0.05, thick, seed + i, base=base, tint=tint, course=course))


def lamp(w, at, power=34, color=WARM, r=0.12):
    w.lamps.append((V(*at), color, power, r))


# ── 10 墓園 ──
def h1(w):
    """看準鐵門打開的時候進去，墓碑中間有兩隻鬼飄來飄去；角落那座打開的墳，掉進去會從地窖的棺材滾出來"""
    h = Hole(w, '墓園', 5, GRASS)
    F = Frame(-28.0, -36.0, BASE, 0.0)
    h.tee = F(0, 0)
    v0, v1, k = 5.6, 16.6, 0.060
    ge, G = 2.4, 1.92                       # 出口在哪、上面的平台多高
    graves = [(-3.6, 8.4, 0), (-1.5, 8.2, 2), (0.6, 8.4, 1), (2.8, 8.2, 5), (-2.5, 11.0, 3), (-0.4, 10.8, 0), (1.7, 11.0, 4), (3.9, 10.8, 1), (-3.4, 13.6, 1), (-1.3, 13.4, 5), (0.8, 13.6, 2), (4.2, 13.5, 0)]
    hump = lambda u, v: sum(0.09 * np.exp(-((u - a) / 0.42) ** 2 - ((v - b + 1.05) / 0.62) ** 2) for a, b, _ in graves)
    zf = lambda u, v: 0.10 + k * np.maximum(np.asarray(v, float) - v0, 0) + hump(np.asarray(u, float), np.asarray(v, float)) * smooth(v0 + 0.6, v0 + 1.6, v)
    a = h.strip(F.pts([(0, 1.1), (0, 3.0, 0.0), (0, v0, 0.10)]), 2.4, 'turf', left='rock', right='rock', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='rock', ground=False)
    # 鐵門
    vg, T, hold = 4.9, 6.6, 0.30
    for s in (-1, 1):
        o = F(s * 1.20, vg, 0.07)
        sld = lane.Solid()
        rig.cube(sld, (min(0, -s * 1.17), -0.035, 0.02), (max(0, -s * 1.17), 0.035, 1.6), 'rail', 0.0, o)
        g = m.gate_leaf(1.18, 1.95)
        if s > 0:
            g = g.turn(np.pi)
        h.movers.append(dict(kind='gate', axis=(0, 0, 1), origin=o, period=T, phase=0.0, amount=-s * 1.80, hold=hold, solid=rig.pack(sld), show=[g.move(*o)], light=[F(0, vg - 1.0, 1.0)]))
        q = F(s * 1.62, vg, -BASE)
        w.add(m.gate_post(2.7, 0.62, 3 + s, 'skull').move(*q))
        rig.cube(h.solid, (-0.31, -0.31, 0), (0.31, 0.31, 2.7), 'rail', 0.0, q)
    w.marks += [dict(kind='beat', at=F(0, vg, 1.0), beat=b) for b in (['gate', T, 0.0, 0.5], ['clang', T, hold, 0.5])]
    # 草地
    lawn = rect(-5.2, v0, 5.2, v1).buffer(-0.9).buffer(0.9, 3)
    lawn = shapely.unary_union([lawn, rect(-1.2, v0, 1.2, v0 + 1), rect(ge - 1.0, v1 - 1, ge + 1.0, v1)])
    pit = (-4.15, 15.0)
    hole_ = rect(pit[0] - 0.52, pit[1] - 0.86, pit[0] + 0.52, pit[1] + 0.86)
    up_ = h.strip(F.pts([(ge, v1, float(zf(ge, v1))), (ge, v1 + 0.5, float(zf(ge, v1)) + 0.08), (ge, v1 + 2.2, 1.35), (ge, v1 + 3.7, G - 0.05), (ge, v1 + 4.2, G)]), 2.0, 'turf', left='rock', right='rock', ground=False)
    h.patch(F.shape(lawn), F.height(zf), gates=[a.end, up_.start], edge='iron', holes=[F.shape(hole_)], hole_edge='bare', fillet=0, ground=False, grid=0.55)
    plinth(w, F.shape(lawn), lambda x, y: BASE + float(zf(*F.back(x, y))), 0.0, 0.42, 5)
    plinth(w, F.shape(rect(ge - 1.0, v1 + 0.4, ge + 1.0, v1 + 4.2)), lambda x, y: BASE + np.interp(F.back(x, y)[1], [v1, v1 + 2.2, v1 + 4.2], [0.76, 1.35, G]), 0.0, 0.42, 9)
    for i, (u, v, kind) in enumerate(graves):
        o = F(u, v, float(zf(u, v)) - 0.02)
        yaw = 0.10 * np.sin(i * 2.3)
        w.add(m.tomb(kind, i, 1.05, 0.86, ('安息', '好睡', 'R.I.P', '再見')[i % 4] if kind in (0, 1, 5) else None).turn(yaw).move(*o))
        if kind == 3:
            rig.cube(h.solid, (-0.32, -0.32, -0.1), (0.32, 0.32, 1.4), 'rail', yaw, o)
        else:
            rig.cube(h.solid, (-0.52, -0.19, -0.1), (0.52, 0.19, 0.16), 'curb', yaw, o)
            rig.cube(h.solid, (-0.43, -0.11, 0.1), (0.43, 0.11, 0.70 if kind == 4 else 1.05), 'curb', yaw, o)
    # 飄來飄去的鬼
    for i, (v, T2, ph) in enumerate(((9.65, 8.4, 0.0), (12.3, 7.2, 0.5))):
        o = F(0, v, float(zf(4.9, v)) + 0.05)
        sld = lane.Solid()
        t = np.arange(12) * 2 * np.pi / 12
        rig.hull(sld, np.vstack([np.column_stack([r * np.cos(t), r * np.sin(t), np.full(12, z)]) for r, z in ((0.40, 0.0), (0.46, 0.4), (0.36, 1.1))]) + o, 'curb')
        h.movers.append(dict(kind='slide', axis=(1, 0, 0), origin=o, **{'from': (-4.0, 0, 0)}, to=(4.0, 0, 0), period=T2, phase=ph, hold=0.03, solid=rig.pack(sld), show=[m.ghost(1.0, i, mood=('boo', 'smile')[i]).move(*o)], light=[o + V(0, -0.8, 0.8)]))
        w.marks.append(dict(kind='beat', at=o + Z * 0.8, beat=['ghost', T2, ph, 0.12]))
    # 打開的墳
    po = F(*pit, float(zf(*pit)))
    w.add(m.grave_pit(1.04, 1.72, 1.0).move(*(po - Z * 0.02)), m.coffin(1.45, 0.74, 0.34, False).move(*(po - Z * 1.02)))
    rig.cube(h.solid, (-0.60, -0.95, -1.2), (0.60, 0.95, -1.0), 'wood', 0.0, po)
    for x0, y0, x1, y1 in ((-0.62, -0.96, -0.53, 0.96), (0.53, -0.96, 0.62, 0.96), (-0.62, -0.96, 0.62, -0.87), (-0.62, 0.87, 0.62, 0.96)):
        rig.cube(h.solid, (x0, y0, -1.2), (x1, y1, -0.13), 'wood', 0.0, po)
    lid = F(pit[0] + 0.95, pit[1] - 0.2, float(zf(*pit)) + 0.02)
    w.add(m.coffin(1.45, 0.74).turn(np.pi / 2, 1).turn(0.25).move(*(lid + V(0.10, 0, 0.36))))
    rig.cube(h.solid, (-0.10, -0.75, -0.1), (0.14, 0.75, 0.80), 'curb', 0.25, lid)
    lamp(w, po - Z * 0.4, 9, GREEN, 0.2)
    # 地窖前面的平台
    v2, v3 = v1 + 4.2, v1 + 11.2
    top = rect(-4.4, v2, 4.6, v3).buffer(-0.6).buffer(0.6, 3)
    top = shapely.unary_union([top, rect(ge - 1.0, v2, ge + 1.0, v2 + 1)])
    cup = (-2.9, v2 + 2.3)
    h.patch(F.shape(top), F.o[2] + G, gates=[up_.end], cup=tuple(F(*cup)[:2]), edge='rock', fillet=0, ground=False)
    plinth(w, F.shape(top), BASE + G, 0.0, 0.5, 21)
    w.add(m.crypt(5.4, 3.0, 2.9, 2).move(*F(0.3, v3 + 0.55, G - 0.1)))
    # 石棺擋在中間
    o = F(-0.35, v2 + 3.0, G)
    w.add(join([kit.box((-0.62, -1.25, -0.05), (0.62, 1.25, 0.14), 'stone', m.stony(STONE), 0.03), kit.box((-0.50, -1.12, 0.14), (0.50, 1.12, 0.66), 'stone', m.stony(PALE), 0.03), m.coffin(2.3, 1.05).move(0, 0, 0.66)]).on_vertices().turn(0.18).move(*o))
    rig.cube(h.solid, (-0.62, -1.25, -0.05), (0.62, 1.25, 0.14), 'curb', 0.18, o)
    rig.cube(h.solid, (-0.54, -1.17, 0.1), (0.54, 1.17, 0.80), 'curb', 0.18, o)
    # 立在門邊的棺材：從墳裡掉進來的從這裡滾出來
    cx, cy = -2.75, v3 - 0.42
    c = F(cx, cy, G)
    w.add(m.coffin(2.0, 0.92, 0.42, False).turn(np.pi / 2, 0).move(*(c + V(0, 0.30, 1.0))), m.coffin(2.0, 0.92).turn(np.pi / 2, 0).turn(0.5).move(*(c + V(0.95, 0.10, 1.0))))
    rig.cube(h.solid, (-0.50, -0.02, 0), (-0.38, 0.42, 2.0), 'rail', 0.0, c)
    rig.cube(h.solid, (0.38, -0.02, 0), (0.50, 0.42, 2.0), 'rail', 0.0, c)
    rig.cube(h.solid, (0.50, -0.05, 0), (1.40, 0.42, 2.0), 'rail', 0.0, c)
    h.zones.append(dict(kind='carry', shape='box', at=po - Z * 0.62, half=(0.52, 0.86, 0.36), path=[tuple(po - Z * 0.8), tuple(F(pit[0], v1 + 2, -1.6)), tuple(F(cx, v3 - 1.0, -1.0)), tuple(c + V(0, 0.18, 0.24)), tuple(c + V(0, -0.15, 0.24))], speed=7.0, wait=0.5, exit=(-0.10, -2.3, 0.3)))
    lamp(w, c + V(0, 0.1, 1.2), 10, GREEN, 0.2)
    for u, v, z in ((-3.9, v2 + 5.9, G), (4.0, v2 + 5.6, G), (4.1, v2 + 1.0, G)):
        q = F(u, v, z)
        w.add(m.candles(6, int(u * 3 + 20)).move(*q))
        lamp(w, q + Z * 0.7, 20)
        h.round_solid(q, 0.27, 0.4, 'curb', 12)
    for i, (u, v) in enumerate(((-2.2, 0.6), (-1.95, 3.4), (2.0, 2.4), (-5.9, 9.4), (6.0, 12.0), (0.4, v1 + 1.5))):
        q = F(u, v, -BASE)
        w.add(m.pumpkin(0.30 + 0.07 * (i % 3), i, True, i % 2).turn((0.5, 0.4, -0.5, 0.9, -0.9, 0.2)[i]).move(*q))
        lamp(w, q + V(0, -0.5, 0.45), 9)
    h.guide = [h.tee, F(0, vg), F(-0.35, 7.4, 0.3), F(-0.42, 9.0, 0.35), F(0.62, 10.6, 0.45), F(0.7, 12.0, 0.5), F(2.5, 13.6, 0.6), F(ge, v1, 0.8), F(ge, v2, G), F(1.6, v2 + 1.0, G), F(-0.8, v2 + 0.9, G), F(*cup, G)]
    h.fly = [F(-3.4, -3.6, 3.4), F(-6.4, 5.4, 4.8), F(-6.8, 11.0, 5.4), F(-4.8, 17.4, 5.4), F(-5.4, v2 + 1.4, 5.2)]
    h.sign, h.sign_z = (F(2.5, 0.1), -0.35), 0.0
    return h


# ── 11 會動的樓梯 ──
def stair_solid(s, F, u, v, z, face, length, rise, up, w_=2.1, disc=1.25, start=0.8, floor=True):
    """會轉的樓梯的碰撞：轉盤、坡道、兩邊的扶手。`face`：樓梯往哪個方向（弧度，從 +v 往左）；往下的那種另外加 π"""
    o = F(u, v, z)
    R = kit.rot(F.yaw + face)
    at = lambda x, y, h_: o + R @ V(x, y, h_)
    n = 40
    t = np.arange(n) * 2 * np.pi / n
    ring = np.array([at(disc * np.cos(q), disc * np.sin(q), 0) for q in t])
    s.add(np.vstack([ring, o[None]]), np.column_stack([np.arange(n), (np.arange(n) + 1) % n, np.full(n, n)]), 'turf')
    zs = lambda y: (rise if up else -rise) * np.clip((y - start) / (length - start), 0, 1)
    hw = w_ / 2 - 0.16
    ys = np.linspace(start, length, 9)
    grid = [[at(x, y, zs(y)) for x in np.linspace(-hw, hw, 5)] for y in ys]
    g = np.array(grid)
    r, c = g.shape[:2]
    i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
    q = (i * c + j).ravel()
    s.add(g.reshape(-1, 3), np.column_stack([q, q + 1, q + c + 1, q + c]), 'turf')
    cut = min(length, start + (length - start) * 0.62 / rise) if floor else start
    for x0, x1 in ((-w_ / 2 - 0.02, -hw), (hw, w_ / 2 + 0.02)):
        for y0, y1, low in ((start, cut, True), (cut, length, False)):
            if y1 - y0 < 0.05:
                continue
            p = [at(x, y, zs(y) + 0.56) for x in (x0, x1) for y in (y0, y1)] + [at(x, y, 0.012 if low else zs(y) - 0.22) for x in (x0, x1) for y in (y0, y1)]
            rig.hull(s, np.array(p), 'rail')
    if floor:
        p = [at(x, y, zs(y) - (0.02 if y > start + 0.1 else 0.0)) for x in (-hw, hw) for y in (start + 0.05, cut)] + [at(x, y, 0.012) for x in (-hw, hw) for y in (start + 0.05, cut)]
        rig.hull(s, np.array(p), 'rail')
    p = [at(x, y, zs(y) - k) for x in (-hw, hw) for y in (cut, length) for k in (0.03, 0.22)]
    rig.hull(s, np.array(p), 'rail')
    return at


def h2(w):
    """兩道樓梯自己轉來轉去：等第一道停在這一邊，衝上去；到了平台，再等第二道轉過來。
    大廳是打得很亮的大理石，四面往轉盤斜：掉下去會自己滑回轉盤上"""
    h = Hole(w, '會動的樓梯', 5, CARPET)
    F = Frame(-9.0, -14.0, BASE, 0.0)
    PA, PB = (0.0, 6.2), (0.0, 20.9)

    def fz(v, u=0.0):
        v, u = np.asarray(v, float), np.asarray(u, float)
        d = np.maximum(np.hypot(u * smooth(3.0, 4.4, v), v - PA[1]) - 1.3, 0)
        return 0.06 * np.where(d < 1, d * d / 2, d - 0.5)
    e0 = float(fz(3.0))
    h.tee = F(0, 0, e0)
    red = coat(CARPET, 'cloth')
    a = h.strip(F.pts([(0, 1.1, e0), (0, 3.0, e0)]), 2.4, 'turf', left='skirting', right='skirting', ground=False, look='cloth', tint=red)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='skirting', ground=False, look='cloth', tint=red, z=F.o[2] + e0)
    H1, H2, W = 1.8, 3.4, 2.24
    ang = np.radians(32)
    rA, ra = 8.9, 1.80
    P = [(-rA * np.sin(ang), PA[1] + rA * np.cos(ang)), (rA * np.sin(ang), PA[1] + rA * np.cos(ang))]          # 左、右平台
    far_ = np.hypot(P[0][0], PB[1] - P[0][1])
    angB = np.arctan2(abs(P[0][0]), PB[1] - P[0][1])
    La, Lb = rA - 1.52, far_ - 1.52
    # 大廳的地板
    U, V1 = 6.8, 20.4

    hall = Polygon([(-1.2, 3.0), (1.2, 3.0), (U, 8.6), (U, V1), (-U, V1), (-U, 8.6)])
    h.patch(F.shape(hall), F.height(lambda u, v: fz(v, u)), 'ice', gates=[a.end], edge='skirting', holes=[F.disc(*PA, 1.256)], hole_edge='bare', fillet=0, ground=False, look='none', grid=0.5)
    floor_ = hall.difference(Point(*PA).buffer(1.262, 24))
    tiles = m.checker(floor_, 0.004, 1.05, fine=0.42)
    tiles.p[:, 2] += fz(tiles.p[:, 1], tiles.p[:, 0])
    tiles.n = kit.vertex_normals(tiles.p, tiles.f)
    w.add(F.put(tiles, 0, 0))
    # 樓梯
    T = 13.0
    hold = 0.38
    for name, (u, v), z, up, L, rise, an, ph, face0 in (('A', PA, 0.0, True, La, H1, ang, 0.0, 0.0), ('B', PB, H2, False, Lb, H2 - H1, angB, 0.25, np.pi)):
        s = lane.Solid()
        # 一開始停在右邊；往下的那道，朝南的方向轉到右邊是逆時針
        rest = -an if up else an
        face = face0 + rest
        stair_solid(s, F, u, v, z, face if up else face, L, rise, up, W, floor=up)
        g = m.swing_stairs(L, rise, W, 0, CARPET, 1.25, True) if up else m.swing_stairs(L, rise, W, 0, CARPET, 1.25, False).turn(np.pi)
        o = F(u, v, z)
        if not up:            # 轉盤露在外面的那一圈：矮欄杆
            for d0, d1 in ((52, 100), (-100, -52)):
                q = np.radians(np.linspace(d0, d1, 7)) + F.yaw + face + np.pi / 2
                for q0, q1 in zip(q[:-1], q[1:]):
                    rig.hull(s, np.array([o + V(r * np.cos(e), r * np.sin(e), z_) for r in (1.14, 1.25) for e in (q0, q1) for z_ in (0.0, 0.42)]), 'rail')
                arc = np.array([V(1.195 * np.cos(e), 1.195 * np.sin(e), 0) for e in np.linspace(q[0], q[-1], 12)])
                rail_ = join([tube(arc + Z * 0.42, 0.05, 7, 'wood', coat(WOODY, 'wood') * 1.25, caps='wood'), *[tube(np.array([c, c + Z * 0.42]), 0.026, 6, 'wood', coat(WOODY, 'wood') * 1.15, caps=None) for c in arc[::2]]])
                g = join([g, rail_.turn(-(F.yaw + face))])
        h.movers.append(dict(kind='gate', axis=(0, 0, 1), origin=o, period=T, phase=ph, amount=2 * an if up else -2 * an, hold=hold, solid=rig.pack(s), show=[g.turn(F.yaw + face).move(*o)], light=[F(0, v + (3 if up else -3), z + 1.4)]))
        w.marks.append(dict(kind='beat', at=o + Z, beat=['stairs', T / 2, 2 * ph % 1, 0.5]))
    # 兩個平台
    for i, (u, v) in enumerate(P):
        d = Point(u, v).buffer(ra, 24).difference(Point(*PA).buffer(La + 0.02, 64)).difference(Point(*PB).buffer(Lb + 0.02, 64))

        def edge(x, y, u=u, v=v):
            q = F.back(x, y)
            ra_, rb_ = np.hypot(q[0] - PA[0], q[1] - PA[1]), np.hypot(q[0] - PB[0], q[1] - PB[1])
            # 樓梯靠過來的那一段沒有欄杆
            t = np.arctan2(q[0] - PA[0], q[1] - PA[1]) - np.arctan2(u - PA[0], v - PA[1])
            tb = np.arctan2(q[0] - PB[0], PB[1] - q[1]) - np.arctan2(u - PB[0], PB[1] - v)
            if (ra_ < La + 0.05 and abs(t) * La < W / 2 - 0.14) or (rb_ < Lb + 0.05 and abs(tb) * Lb < W / 2 - 0.14):
                return 'sill'
            return 'banister'
        # 淺淺的盤子：滾得慢的球會留在中間，不會又溜回樓梯
        dish = lambda a_, b_, u=u, v=v: H1 - 0.09 * np.clip(1 - ((np.asarray(a_) - u) ** 2 + (np.asarray(b_) - v) ** 2) / ra ** 2, 0, 1)
        h.patch(F.shape(d), F.height(dish), edge=edge, fillet=0, ground=False, look='cloth', tint=red, grid=0.4)
        under(h, F, d, H1, 0.36, WOODY)
        base = float(fz(v, u)) - 0.03
        o = F(u, v, base)
        w.add(m.column(H1 - 0.34 - base, 0.34, PALE, 0, i).move(*o))
        h.round_solid(o, 0.50, H1 - 0.36 - base, 'rail', 16)
    # 走廊：掛著畫像的果嶺
    g0, g1 = PB[1] + 0.12, 27.3
    gal = rect(-5.0, g0, 5.0, g1).difference(Point(*PB).buffer(1.256, 24))
    cup = (3.5, g1 - 1.4)

    def edge(x, y):
        u, v = F.back(x, y)
        return 'bare' if np.hypot(u - PB[0], v - PB[1]) < 1.30 else 'skirting'
    h.patch(F.shape(gal), F.o[2] + H2, cup=tuple(F(*cup)[:2]), edge=edge, fillet=0, ground=False, look='cloth', tint=coat(PLUM_RUG, 'cloth'))
    for s in (-1, 1):
        w.add(m.rug(F.shape(rect(-4.9, g0 + 0.1, 4.9, g1 - 0.1)), F.o[2] + H2 + 0.002)) if s > 0 else None
    # 走廊底下的牆、大廳的牆
    q0, q1 = F(-5.4, g0 + 0.05), F(5.4, g0 + 0.05)
    w.add(m.masonry(q0, q1, H2 + BASE - 0.32, 0.4, 31, holes=((1.6, 3.0, 1.0, 2.7, True), (7.8, 9.2, 1.0, 2.7, True))))
    rig.cube(h.solid, (-5.4, -0.2, 0), (5.4, 0.2, H2 - 0.32), 'rail', 0.0, F(0, g0 + 0.05))
    for u in (-3.1, 3.1):
        w.add(m.window(1.36, 1.6, 0.9, int(u + 9), 0.3).move(*F(u, g0 + 0.10, 1.1 - BASE)))
    for s in (-1, 1):
        x = s * (U + 0.52)
        w.add(m.masonry(F(x, 3.2), F(x, g1 + 0.8), 6.2, 0.6, 40 + s, holes=((3.2, 4.6, 1.5, 4.6, True), (8.2, 9.6, 1.5, 4.6, True), (13.2, 14.6, 1.5, 4.6, True)), ruin=1.0, base=0.0))
        for v in (3.2 + 3.9, 3.2 + 8.9, 3.2 + 13.9):
            w.add(m.window(1.36, 3.0, 0.8, int(v), 0.4).turn(-s * np.pi / 2).move(*F(x, v, 1.5 - BASE)))
        rig.cube(h.solid, (-0.3, 0, 0), (0.3, g1 - 2.4, 6.0), 'rail', 0.0, F(x - s * 0.02, 3.2))
        # 兩邊擺盔甲
        for v in (5.6, 17.6):
            o = F(s * (U - 0.55), v, float(fz(v, U - 0.5)) - 0.03 if v > 9 else -BASE)
            w.add(m.armor(2.2, 1, v > 10).turn(-s * 1.2).move(*o))
            h.round_solid(o, 0.48, 2.0, 'rail', 12)
        for v in (10.2, 15.6):
            q = F(s * (U - 0.4), v, float(fz(v, U - 0.4)) - 0.02)
            w.add(m.candelabra(1.8, int(v)).move(*q))
            h.round_solid(q, 0.24, 1.8, 'rail', 10)
            lamp(w, q + Z * 2.0, 46)
    # 背後的牆：畫像、玫瑰窗
    w.add(m.masonry(F(-U - 0.8, g1 + 0.75), F(U + 0.8, g1 + 0.75), lambda s: 9.6 - 0.16 * abs(s - 7.6), 0.7, 47, holes=((6.4, 8.8, 5.9, 9.0, True),), ruin=0.9))
    w.add(m.window(2.3, 3.0, 1.2, 3, 0.5, '#8fa8ff').move(*F(0, g1 + 0.7, 6.0)))
    for i, u in enumerate((-4.6, -2.9, 2.9, 4.6)):
        w.add(m.portrait(1.15, 1.5, i).move(*F(u, g1 + 0.40, H2 + 1.55 + 0.12 * (i % 2))))
    # 搖來搖去的大斧頭守在洞口前面
    l = 2.7
    top = F(1.85, g1 - 2.55, H2 + l + 0.13)
    s = lane.Solid()
    rig.hull(s, np.array([top + V(x, y, z) for y in (-0.05, 0.05) for x, z in ((-0.80, -l + 0.45), (-0.42, -l + 0.06), (0.42, -l + 0.06), (0.80, -l + 0.45), (0.12, -l + 1.0), (-0.12, -l + 1.0))]), 'rail')
    h.movers.append(dict(kind='swing', axis=tuple(F.way(0, 1)), origin=top, period=3.4, phase=0.0, amount=0.80, solid=rig.pack(s), show=[m.big_axe(l, 0.95).move(*top)], light=[top + V(0, -0.8, -1.6)]))
    w.marks.append(dict(kind='beat', at=top - Z * l, beat=['axe', 1.7, 0.0, 0.25]))
    for u in (-0.25, 3.95):
        w.add(kit.beam(F(u, g1 - 2.55, H2 - 0.1), F(u, g1 - 2.55, H2 + l + 0.45), 0.17, 0.17, coat(WOODY, 'wood')))
        rig.cube(h.solid, (-0.085, -0.085, 0), (0.085, 0.085, 2.5), 'rail', 0.0, F(u, g1 - 2.55, H2))
    w.add(kit.beam(F(-0.45, g1 - 2.55, H2 + l + 0.25), F(4.15, g1 - 2.55, H2 + l + 0.25), 0.20, 0.20, coat(WOODY, 'wood')))
    for u, v in ((-4.4, g1 - 0.6), (4.5, g0 + 0.6)):
        q = F(u, v, H2)
        w.add(m.candelabra(1.7, 4).move(*q))
        h.round_solid(q, 0.24, 1.7, 'rail', 10)
        lamp(w, q + Z * 1.9, 46)
    w.add(m.floating([F(u, v, z) for u, v, z in ((-3.2, 8.0, 4.4), (2.0, 9.4, 5.0), (-1.0, 12.0, 5.8), (3.4, 14.6, 5.4), (-2.6, 16.6, 6.2), (1.0, 18.6, 6.4), (-4.6, 19.4, 6.6), (4.4, 19.0, 6.8), (0.2, 6.6, 4.8))], 2))
    for u, v, z in ((-1.0, 9.0, 4.6), (1.4, 14.4, 5.0), (-0.5, 23.6, 6.6)):
        lamp(w, F(u, v, z), 40)
    tip = lambda i, r: F(PA[0] + r * np.sin(ang) * (-1 if i == 0 else 1), PA[1] + r * np.cos(ang), H1)
    # 樓梯上的路線畫高一點：電腦才分得出「在樓梯上」和「在樓梯背後的地板上」
    h.guide = [h.tee, F(0, 4.4), F(-0.45, 6.9, 0.1), F(-1.4, 6.2 + 1.4 / np.tan(ang), 0.36 + (1.4 / np.sin(ang) - 0.8) * H1 / (La - 0.8)), tip(0, La) + Z * 0.36, F(*P[0], H1), F(-0.7 * np.sin(angB) * 1.2, PB[1] - 0.9, H2 + 0.2), F(0.3, PB[1] + 0.6, H2), F(1.6, g1 - 3.2, H2), F(*cup, H2)]
    h.fly = [F(-2.8, -3.6, 3.2), F(-1.2, 3.0, 4.6), F(1.8, 9.0, 6.4), F(1.4, 14.6, 7.6), F(-2.2, 19.4, 7.4)]
    h.sign, h.sign_z = (F(2.5, 0.1), -0.35), 0.0
    return h


# ── 12 圖書室 ──
PAGE = 3.5


def page(u):
    """大書果嶺的剖面：書脊凹下去、兩邊的書頁鼓起來，再慢慢斜到外面"""
    k = np.clip(np.abs(np.asarray(u, float)) / PAGE, 0, 1)
    return 0.27 * (1 - np.cos(np.pi * np.minimum(k / 0.36, 1))) / 2 - 0.13 * smooth(0.36, 1.0, k)


def h3(w):
    """會轉的書櫃是一道暗門，第二道書牆要繞過去，再坐一本飛來飛去的書過深淵，跳下兩階，最後是一本攤開的大書：
    書頁鼓起來，球會往外面溜"""
    h = Hole(w, '圖書室', 5, TEAL_RUG)
    F = Frame(14.0, -38.0, 1.0, 0.0)
    h.tee = F(0, 0)
    rug_ = coat(TEAL_RUG, 'cloth')
    cloth = dict(look='cloth', tint=rug_)
    a = h.strip(F.pts([(0, 1.1), (0, 4.0)]), 2.4, 'turf', left='skirting', right='skirting', ground=False, **cloth)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='skirting', ground=False, **cloth)
    R, E = 3.2, 13.0
    # 房間：書架夾著的地毯，盡頭是斷掉的
    room = rect(-R, 4.0, R, E)

    def edge(x, y):
        u, v = F.back(x, y)
        return 'sill' if v > E - 0.03 and abs(u) < 1.22 else 'skirting'
    h.patch(F.shape(room), F.o[2], gates=[a.end], edge=edge, fillet=0, ground=False, **cloth)
    w.add(m.rug(F.shape(rect(-R + 0.1, 4.1, R - 0.1, E - 0.1)), F.o[2] + 0.002))
    # 兩道書牆：第一道的門是會轉的書櫃，第二道是開著的
    for n, (v, door, T) in enumerate(((7.1, -1.25, 7.0), (10.4, 1.25, -8.0))):
        l0, l1 = -R - 0.1, door - 1.06
        r0, r1 = door + 1.06, R + 0.1
        for i, (p, q) in enumerate(((l0, l1), (r0, r1))):
            k = max(1, int(round((q - p) / 1.7)))
            for j in range(k):
                c0, c1 = p + (q - p) * j / k, p + (q - p) * (j + 1) / k
                w.add(m.bookcase(c1 - c0 - 0.03, 2.75, 0.50, n * 10 + i * 4 + j, both=True).move(*F((c0 + c1) / 2, v, 0)))
            rig.cube(h.solid, (p, v - 0.25, -0.1), (q, v + 0.25, 2.75), 'rail', 0.0, F.o)
        for s in (-1, 1):
            w.add(kit.box(F(door + s * 1.06, v) + V(-0.07, -0.29, 0), F(door + s * 1.06, v) + V(0.07, 0.29, 2.95), 'wood', coat(WOODY, 'wood') * 1.2, 0.02))
        w.add(kit.box(F(door - 1.25, v, 2.83) + V(0, -0.33, 0), F(door + 1.25, v, 3.05) + V(0, 0.33, 0), 'wood', coat(WOODY, 'wood') * 1.2, 0.03), m.skull(0.30, m.GREENISH * 0.9).move(*F(door, v - 0.05, 3.05)))
        if n:
            continue
        s = lane.Solid()
        rig.cube(s, (-0.95, -0.19, 0.012), (0.95, 0.19, 2.3), 'rail', 0.0, F(door, v))
        h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=F(door, v), period=T, phase=0.12, solid=rig.pack(s), show=[m.bookcase(1.90, 2.45, 0.38, 60 + n, both=True, color='#8a5a34').move(*F(door, v, 0.012))], light=[F(door, v - 1.2, 1.2), F(door, v + 1.2, 1.2)]))
        w.marks.append(dict(kind='beat', at=F(door, v, 1.0), beat=['shelf', abs(T) / 2, 0.0, 0.3]))
    # 兩邊的書架
    for s in (-1, 1):
        for i, v in enumerate(np.arange(5.0, E - 0.4, 1.96)):
            hi = (3.6, 4.3, 3.3, 4.0, 3.7)[(i + (s > 0) * 2) % 5]
            w.add(m.bookcase(1.94, hi, 0.55, 20 + i + 7 * (s > 0)).turn(s * np.pi / 2 * -1).move(*F(s * (R + 0.46), v, -0.02)))
        rig.cube(h.solid, (-0.25, 4.0, 0), (0.25, E, 3.2), 'rail', 0.0, F(s * (R + 0.43), 0))
    # 飛來飛去的書：一塊往上翹的書頁，中間凹，球停得住
    v0, v1 = E + 1.16, 20.4 - 1.16
    bw, bl = 2.5, 2.2
    zb = lambda x, y: 0.30 * (np.abs(x) / (bw / 2)) ** 2.6 + 0.045 * (np.asarray(y) / (bl / 2)) ** 2
    b = m.open_book(bw, bl, 3, rise=0.0, wing=0.30, color='#8a2f3a', thick=0.16, glow=0.05, curl=2.6)
    b.p[:, 2] += 0.045 * (b.p[:, 1] / (bl / 2)) ** 2 - 0.045
    s = lane.Solid()
    o = F(0, v0)
    inside(s, lambda x, y: o + V(x, y, float(zb(x, y)) - 0.045), np.linspace(-bw / 2, bw / 2, 15), np.linspace(-bl / 2, bl / 2, 9), 'rough')
    k = lane.Solid()
    for x0, x1 in zip(np.linspace(-bw / 2, bw / 2, 9)[:-1], np.linspace(-bw / 2, bw / 2, 9)[1:]):
        rig.hull(s, np.array([o + V(x, y, 0.30 * (abs(x) / (bw / 2)) ** 2.6 - e) for x in (x0, x1) for y in (-bl / 2, bl / 2) for e in (0.08, 0.26)]), 'rail')
    TB = 11.0
    h.movers.append(dict(kind='slide', axis=tuple(F.way(0, 1)), origin=o, **{'from': (0, 0, 0)}, to=(0, v1 - v0, 0), period=TB, phase=0.0, hold=0.31, solid=rig.pack(s), show=[b.move(*o)], light=[o + V(0, -0.4, 1.0), o + V(0, v1 - v0, 1.0)]))
    w.marks.append(dict(kind='beat', at=F(0, (v0 + v1) / 2, 0.4), beat=['book', TB / 2, 0.0, 0.35]))
    # 對面的平台、兩階、大書
    p0, p1 = 20.4, 23.4
    far_ = rect(-2.4, p0, 2.4, p1)

    def edge2(x, y):
        u, v = F.back(x, y)
        return 'sill' if (v < p0 + 0.03 and abs(u) < 1.22) or v > p1 - 0.03 else 'skirting'
    h.patch(F.shape(far_), F.o[2], edge=edge2, fillet=0, ground=False, **cloth)
    D = 0.38
    step = rect(-2.4, p1, 2.4, p1 + 1.5)
    h.patch(F.shape(step), F.o[2] - D, edge=lambda x, y: 'bare' if F.back(x, y)[1] < p1 + 0.03 else 'sill' if F.back(x, y)[1] > p1 + 1.47 else 'skirting', fillet=0, ground=False, **cloth)
    rig.cube(h.solid, (-2.4, p1 - 0.2, -D - 0.1), (2.4, p1, -0.03), 'wood', 0.0, F.o)
    g0, g1 = p1 + 1.5, p1 + 8.1
    gz = -2 * D - 0.10
    w.styles.setdefault('cover', lambda hole, path, out, up, ring: swept(hole, path, out, up, ring, 0.17, 0.22, 0.34, '#7a2f3c', 'cloth'))
    cup = (2.15, g1 - 1.5)
    green = rect(-PAGE, g0, PAGE, g1)
    h.patch(F.shape(green), F.height(lambda u, v: gz + page(u)), cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'bare' if F.back(x, y)[1] < g0 + 0.03 and abs(F.back(x, y)[0]) < 2.4 else 'cover', fillet=0, ground=False, look='painted', tint=coat('#f1e4c6'), grid=0.21)
    rig.cube(h.solid, (-2.4, g0 - 0.2, gz - 0.2), (2.4, g0, -D - 0.03), 'wood', 0.0, F.o)
    # 書上一行一行的字、一幅城堡的插圖
    ink, rng = [], np.random.default_rng(5)
    for s in (-1, 1):
        for k_, v in enumerate(np.arange(g1 - 0.75, g0 + 0.5, -0.30)):
            u0, u1 = 0.55, PAGE - 0.35 if k_ % 6 != 5 else rng.uniform(1.6, 2.8)
            if s < 0 and k_ < 8:
                continue
            big = k_ == 0
            if big:
                u0, u1 = 1.2, 2.7
            x = s * np.linspace(u0, u1, 15)
            e = 0.085 if big else 0.040
            q = np.array([[F(c, v + d, gz + float(page(c)) + 0.008) for c in x] for d in (-e, e)])
            f = surface(q, 'painted', tint=coat('#8a3f36' if big else '#a5977c'))
            if f.n[:, 2].mean() < 0:
                f.f, f.n = f.f[:, ::-1], -f.n
            f.film[:] = 1
            ink.append(f)
    b0 = g1 - 3.05
    tower_ = lambda u, wd, hi, tip: [rect(u - wd / 2, b0, u + wd / 2, b0 + hi), Polygon([(u - wd * 0.62, b0 + hi - 0.02), (u + wd * 0.62, b0 + hi - 0.02), (u, b0 + hi + tip)])]
    wall_ = [rect(-2.75, b0, -0.95, b0 + 0.62)] + [rect(-2.75 + k_ * 0.24, b0 + 0.60, -2.62 + k_ * 0.24, b0 + 0.74) for k_ in range(8)]
    body = shapely.unary_union([*wall_, *tower_(-2.80, 0.40, 1.10, 0.62), *tower_(-1.86, 0.52, 1.50, 0.80), *tower_(-0.92, 0.36, 0.95, 0.52)])
    lit_ = [Point(-1.86, b0 + 0.22).buffer(0.13).union(rect(-1.99, b0, -1.73, b0 + 0.22))] + [rect(u - 0.05, b0 + z, u + 0.05, b0 + z + 0.18) for u, z in ((-2.80, 0.72), (-1.96, 1.10), (-1.76, 1.10), (-0.92, 0.60), (-2.38, 0.30), (-1.34, 0.30))]
    moon_ = Point(-1.05, b0 + 2.05).buffer(0.26).difference(Point(-0.93, b0 + 2.12).buffer(0.23))
    for shape, c_, up in ((body.difference(shapely.unary_union(lit_)), '#54468a', 0.008), (shapely.unary_union(lit_), '#e8a838', 0.008), (moon_, '#e8a838', 0.008)):
        for q_ in getattr(shape, 'geoms', [shape]):
            p_, f_ = m._tri(shapely.segmentize(q_, 0.2))
            f = mesh(np.array([F(c, d, gz + float(page(c)) + up) for c, d in p_]), f_, 'painted', 60, coat(c_))
            f.film[:] = 1
            ink.append(f)
    w.add(join(ink).on_vertices())
    # 墨水瓶、羽毛筆、書擋
    o = F(-1.75, g0 + 1.75, gz + float(page(1.75)) - 0.02)
    well = lathe([(0, 0), (0.40, 0), (0.44, 0.05), (0.44, 0.34), (0.36, 0.44), (0.20, 0.47), (0.20, 0.58), (0.26, 0.60), (0.26, 0.67), (0.17, 0.67), (0.16, 0.5), (0, 0.5)], 24, 'gloss', coat('#2c3b7a', 'gloss'))
    t = np.linspace(0, 1, 14)
    shaft = np.column_stack([0.10 + 0.55 * t ** 1.6, 0.02 * np.sin(t * 5), 0.45 + 2.1 * t])
    vane = np.concatenate([shaft[3:] + np.column_stack([-0.20 * np.sin(np.pi * t[3:] ** 0.8), np.zeros(11), 0.05 * np.ones(11)]), (shaft[3:] + np.column_stack([0.17 * np.sin(np.pi * t[3:] ** 0.8), np.zeros(11), -0.05 * np.ones(11)]))])
    vf = np.array([[i, i + 1, 11 + i + 1, 11 + i] for i in range(10)])
    feather = join([tube(shaft, np.linspace(0.028, 0.010, 14), 6, 'painted', coat('#efe8d6'), caps='painted'), kit.Part(vane, np.concatenate([vf, vf[:, ::-1]]), None, None, 'cloth', coat('#c9463c', 'cloth'))])
    w.add(join([well, feather]).on_vertices().move(*o))
    h.round_solid(o, 0.44, 0.62, 'rail', 16)
    # 底下的石牆、深淵
    plinth(w, F.shape(shapely.unary_union([rect(-1.5, -1.1, 1.5, 1.1), rect(-1.2, 1.0, 1.2, 4.0)])), 1.0, 0.0, 0.42, 60)
    plinth(w, F.shape(rect(-R - 0.5, 4.0, R + 0.5, E)), 1.0, 0.0, 0.42, 63, skip=lambda x, y: F.back(x, y)[1] > E - 0.2)
    w.pits.append((F.shape(rect(-4.6, E - 0.1, 4.6, p0 + 0.1)), -4.4))
    for v, face, l, r in ((E + 0.02, 1, -R - 0.75, R + 0.75), (p0 - 0.02, -1, -2.8, 2.8)):
        q0, q1 = F(l, v, 0), F(r, v, 0)
        w.add(m.masonry(q0, q1, 5.3, 0.34, 61 + face, base=-4.4 + 0.0))
    plinth(w, F.shape(rect(-2.4, p0 + 0.3, 2.4, p1)), 1.0, 0.0, 0.40, 66, skip=lambda x, y: F.back(x, y)[1] < p0 + 0.5)
    plinth(w, F.shape(step), 1.0 - D, 0.0, 0.40, 70)
    # 大書底下墊著一疊書
    mid = (g0 + g1) / 2
    for i, (c, z0, z1, ex, tw) in enumerate((('#7a2f3c', gz - 0.30, gz - 0.16, 0.26, 0.0), ('#e6d9b8', -1.0 + 0.10, gz - 0.30, -0.10, 0.0), ('#2f5a63', -1.02, -1.0 + 0.10, 0.10, 0.0))):
        if z1 - z0 > 0.02:
            w.add(kit.box((-PAGE - ex, -(g1 - g0) / 2 - ex, 0), (PAGE + ex, (g1 - g0) / 2 + ex, z1 - z0), 'cloth' if i != 1 else 'painted', coat(c, 'cloth' if i != 1 else 'painted'), 0.03).on_vertices().move(*F(0, mid, z0)))
    # 蠟燭、梯子、飄著的書和紙
    for u, v, z in ((-R + 0.42, 5.0, 0), (R - 0.42, 8.7, 0), (-R + 0.42, 12.2, 0), (2.0, p1 - 0.5, 0), (-2.0, p0 + 0.5, 0)):
        q = F(u, v, z)
        w.add(m.candelabra(1.55, int(v)).move(*q))
        h.round_solid(q, 0.24, 1.6, 'rail', 10)
        lamp(w, q + Z * 1.75, 44)
    # 書牆中間沒有月光：頭上飄著幾支蠟燭
    w.add(m.floating([F(u, v, z) for u, v, z in ((-0.5, 5.5, 2.7), (0.6, 5.9, 3.1), (1.5, 5.2, 2.6), (-0.9, 8.6, 2.8), (0.2, 9.0, 3.1), (1.3, 8.5, 2.6), (-1.6, 11.6, 2.8), (-0.3, 11.9, 3.1), (1.0, 11.4, 2.7))], 11))
    for v in (5.5, 8.75, 11.7):
        lamp(w, F(0.2, v, 2.7), 75, WARM, 0.25)
    fl = np.random.default_rng(8)
    for i, (u, v, z) in enumerate(((-3.6, 14.6, 1.9), (3.7, 16.2, 2.6), (-3.9, 18.6, 3.0), (3.4, 19.4, 1.5), (-2.9, 16.4, -1.7), (2.6, 14.7, -2.2), (3.6, 18.0, -1.0))):
        b = m.open_book(0.95, 0.75, 30 + i, rise=0.02, wing=0.20 + 0.06 * (i % 3), color=m.BOOKS[i % len(m.BOOKS)], thick=0.07, curl=1.5)
        w.add(b.turn(fl.uniform(-0.4, 0.4), 0).turn(fl.uniform(-0.5, 0.5), 1).turn(fl.uniform(-2, 2)).move(*F(u, v, z)))
    w.add(m.floating([F(u, v, z) for u, v, z in ((-2.8, 14.2, 1.7), (2.9, 15.4, 2.1), (-3.2, 17.4, 2.0), (3.1, 19.2, 2.5), (-2.4, 19.6, 2.8), (-2.0, 24.6, 2.0), (2.6, 24.2, 2.3), (-3.6, g1 - 0.6, 1.6), (3.9, g1 - 2.6, 1.6))], 5))
    for u, v, z, p in ((0, 14.4, 3.2, 30), (0, 18.6, 3.2, 30), (0, 16.8, -3.0, 60), (-1.4, g0 + 0.6, 2.4, 44), (1.6, g1 - 1.2, 2.4, 44)):
        lamp(w, F(u, v, z), p, GREEN if z < 0 else WARM, 0.25)
    h.guide = [h.tee, F(0, 3.4), F(-1.25, 6.2), F(-1.25, 8.0), F(1.25, 9.5), F(1.25, 11.3), F(0, 12.7), F(0, v0), F(0, p0 + 0.8), F(0.2, p1 - 0.2, 0.12), F(0.7, g0 + 0.7, gz + 0.22), F(1.5, g0 + 2.2, gz + 0.36), F(*cup, gz + 0.1)]
    h.fly = [F(-2.0, -3.6, 3.4), F(0.4, 3.6, 5.6), F(0.2, 9.4, 6.0), F(-3.6, 15.0, 5.2), F(-4.0, p1 - 1.0, 4.2)]
    h.sign, h.sign_z = (F(2.6, 0.1), -0.35), 0.0
    return h


# ── 13 管風琴 ──
def h4(w):
    """吊燈盪過去的空檔打上琴鍵，滾進中間三根音管會被吹到右邊的包廂（金色的吹得最近，但是有蓋子一開一關），
    彈錯鍵就被吹回走道。包廂和樓座中間架著半根剖開的金音管；樓座的地板是一張樂譜，音符在五線譜上滑來滑去"""
    h = Hole(w, '管風琴', 5, CARPET)
    F = Frame(33.0, -13.0, BASE, 0.0)
    h.tee = F(0, 0)
    red = coat(CARPET, 'cloth')
    cloth = dict(look='cloth', tint=red)
    a = h.strip(F.pts([(0, 1.1), (0, 7.4)]), 2.5, 'turf', left='skirting', right='skirting', ground=False, **cloth)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='skirting', ground=False, **cloth)
    KW, K0, K1, KH = 1.12, 10.8, 13.1, 0.90
    half = KW * 3.5
    floor_ = Polygon([(-1.25, 7.4), (1.25, 7.4), (half, 9.6), (half, K0), (-half, K0), (-half, 9.6)])
    h.patch(F.shape(floor_), F.o[2], gates=[a.end], edge=lambda x, y: 'bare' if F.back(x, y)[1] > K0 - 0.03 else 'skirting', fillet=0, ground=False, **cloth)
    # 琴鍵
    slope = KH / (K1 - K0)
    tilt = np.arctan(slope)
    ln = np.hypot(KH, K1 - K0)
    inside(h.solid, lambda u, v: F(u, v, max(0.0, (v - K0) * slope)), np.linspace(-half, half, 8), np.array([K0 - 0.02, K0, (K0 + K1) / 2, K1]), 'wood')
    for i in range(7):
        w.add(m.white_key(KW, ln, 0.20).turn(tilt, 0).move(*F((i - 3) * KW, K0, 0.0)))
    for i in (0, 1, 3, 4, 5):
        u = (i - 2.5) * KW
        l = 1.15 / np.cos(tilt)
        o = F(u, K1 - 1.15, KH - 1.15 * slope)
        w.add(m.black_key(0.30, l, 0.26).turn(tilt, 0).move(*o))
        rig.hull(h.solid, np.array([o + kit.rot(tilt, 0) @ V(x, y, z) for x in (-0.15, 0.15) for y in (0, l) for z in (-0.05, 0.26)]), 'wood')
    for s in (-1, 1):
        rig.hull(h.solid, np.array([F(s * (half + e), v, z) for e in (0.0, 0.3) for v in (K0, K1 + 0.4) for z in (-0.1, 1.5)]), 'rail')
        w.add(kit.box(F(s * (half + 0.15), K0 - 0.05, -BASE) - V(0.16, 0, 0), F(s * (half + 0.15), K1 + 0.5, 1.0) + V(0.16, 0, 0), 'wood', coat(WOODY, 'wood'), 0.03))
        w.add(m.candles(4, 3 + s, 0.10).move(*F(s * (half + 0.15), K0 + 0.4, 1.0)))
        lamp(w, F(s * (half + 0.15), K0 + 0.4, 1.7), 24)
    # 音管：七根，中間金色
    V0 = K1 + 0.30
    tops = [3.1, 3.7, 4.4, 5.2, 4.4, 3.7, 3.1]
    # 鍵盤後面的板子，開七個洞
    wall = rect(-half - 0.3, KH - 0.5, half + 0.3, KH + 1.05)
    for i in range(7):
        c = (i - 3) * KW
        wall = wall.difference(Point(c, KH + 0.12).buffer(0.30, 16).union(rect(c - 0.30, KH - 0.02, c + 0.30, KH + 0.12)))
    g = kit.plate(wall, -0.05, 0.05, 'wood', coat('#6a3f28', 'wood'), 40)
    w.add(g.move(*F(0, K1 + 0.06)))
    for i in range(7):
        c = (i - 3) * KW
        x0, x1 = c - KW / 2, c + KW / 2
        for p, q in ((x0, c - 0.30), (c + 0.30, x1)):
            rig.cube(h.solid, (p, K1 + 0.0, KH - 0.4), (q, K1 + 0.2, KH + 1.05), 'wood', 0.0, F.o)
        rig.cube(h.solid, (c - 0.30, K1, KH + 0.42), (c + 0.30, K1 + 0.2, KH + 1.05), 'wood', 0.0, F.o)
        rig.cube(h.solid, (c - 0.32, K1 - 0.02, KH - 0.4), (c + 0.32, K1 + 0.8, KH - 0.01), 'wood', 0.0, F.o)
        rig.cube(h.solid, (c - 0.32, K1 + 0.62, KH - 0.1), (c + 0.32, K1 + 0.8, KH + 1.0), 'wood', 0.0, F.o)
        gold = i == 3
        pp = m.pipe(tops[i] - KH, 0.36 if gold else 0.30, GOLD if gold else '#c9ccda', 0.75).move(*F(c, V0 + 0.32, KH + 0.55))
        w.add(pp, lathe([(0.33, 0), (0.37, 0.03), (0.37, 0.07), (0.33, 0.10)], 24, 'gloss', coat(GOLD, 'gloss')).turn(np.pi / 2, 0).move(*F(c, K1 + 0.03, KH + 0.14)))
    w.add(m.organ_case(half * 2 + 3.4).move(*F(0, K1 + 0.55, -BASE)))
    # 樓上：唱詩班席
    L, C0, C1, HL = -5.6, 0.2, 9.6, 2.05
    loft = rect(L - 4.4, C0, L, C1)
    cup = (L - 2.4, C0 + 1.7)
    strings = [C0 + 3.35 + 0.42 * k for k in range(5)]
    # 右邊的包廂、架在中殿上面的半根音管
    HB, VB = 2.95, 7.9
    box_ = rect(5.0, 4.6, 9.4, 9.8)
    half_pipe = lambda a_, t_: gutter_section(a_, 0.012 + 0.44 * float(smooth(0.0, 0.14, t_) * (1 - smooth(0.88, 1.0, t_))), 0.40, 6)
    gut = h.strip(F.pts([(5.0, VB, HB), (4.2, VB, HB - 0.03), (0, VB, (HB + HL) / 2), (L + 0.8, VB, HL + 0.03), (L, VB, HL)]), ((0, 1.55), (0.15, 1.36), (0.88, 1.36), (1, 1.6)), 'metal', section=half_pipe, left='goldlip', right='goldlip', ground=False, look='gloss', tint=coat(GOLD, 'gloss'), under=('gloss', 0.07))
    h.patch(F.shape(box_), F.o[2] + HB, gates=[gut.start], edge='banister', fillet=0, ground=False, **cloth)
    plinth(w, F.shape(box_), BASE + HB, 0.0, 0.5, 90)
    w.add(m.rug(F.shape(rect(5.1, 4.7, 9.3, 9.7)), F.o[2] + HB + 0.002))
    for u in (-2.6, 2.6):
        z = HB - (HB - HL) * (5.0 - u) / 10.6
        w.add(m.column(z - 0.12 + BASE, 0.20, PALE, 0.0, int(u + 9)).move(*F(u, VB + 0.0, -BASE)))
    h.patch(F.shape(loft), F.o[2] + HL, cup=tuple(F(*cup)[:2]), gates=[gut.end], edge='banister', fillet=0, ground=False, look='painted', tint=coat('#efe3c4'), grid=0.6)
    # 地板是一張樂譜：五條繩子一樣的線、幾顆音符
    for v in strings:
        rig.hull(h.solid, np.array([F(u, v + dv, HL + z) for u in (L - 4.38, L - 0.02) for dv, z in ((-0.16, 0.0), (-0.05, 0.065), (0.05, 0.065), (0.16, 0.0))]), 'turf')
        w.add(tube(np.array([F(L - 4.38, v, HL - 0.010), F(L - 0.02, v, HL - 0.010)]), 0.080, 9, 'gloss', coat('#3a3350', 'gloss'), caps='gloss').on_vertices())
    ink = coat('#2a2440', 'gloss')
    for k, (i, wide, T, ph) in enumerate(((0.5, 0.95, 5.2, 0.0), (2.5, 0.0, 3.7, 0.3), (4.5, 0.95, 6.4, 0.55))):
        v = strings[0] + 0.42 * i
        o = F(L - 2.2, v, HL + 0.055)
        g, s = [], lane.Solid()
        t = np.arange(12) * 2 * np.pi / 12
        for x in ((-wide / 2, wide / 2) if wide else (0,)):
            g += [m.orb((0, 0, 0), 1.0, '#2a2440').scale((0.27, 0.20, 0.16)).turn(0.4).move(x, 0, 0.15), tube(np.array([V(x + 0.22, 0, 0.18), V(x + 0.22, 0, 1.15)]), 0.036, 7, 'gloss', ink, caps='gloss')]
            rig.hull(s, np.vstack([np.column_stack([x + r * np.cos(t), r * 0.82 * np.sin(t), np.full(12, z)]) for r, z in ((0.20, 0.0), (0.27, 0.13), (0.22, 0.34))]) + o, 'curb')
        g += [kit.beam(V(-wide / 2 + 0.19, 0, 1.12), V(wide / 2 + 0.25, 0, 1.12), 0.07, 0.17, ink, layer='gloss')] if wide else [tube(np.array([V(0.22, 0, 1.15), V(0.34, 0, 0.98), V(0.46, 0, 0.86), V(0.44, 0, 0.66)]), np.array([0.05, 0.05, 0.035, 0.012]), 7, 'gloss', ink, caps='gloss')]
        far_ = 1.85 - wide / 2
        h.movers.append(dict(kind='slide', axis=tuple(F.way(1, 0)), origin=o, **{'from': tuple(F.way(-far_, 0))}, to=tuple(F.way(far_, 0)), period=T, phase=ph, hold=0.02, solid=rig.pack(s), show=[join(g).on_vertices().move(*o)], light=[o + V(0, -0.6, 0.7)]))
    plinth(w, F.shape(loft), BASE + HL, 0.0, 0.5, 80)
    # 每根音管：先響一聲，再把球吹上去，沿著拋物線落到樓上
    ends = {3: (6.7, VB), 2: (7.4, 5.7), 4: (8.7, 6.4), 1: (0, 4.0), 5: (0, 4.0), 0: (0, 2.6), 6: (0, 2.6)}
    for i in range(7):
        c = (i - 3) * KW
        p0 = F(c, V0 + 0.32, tops[i] + 0.8)
        e = F(*ends[i], HB + 0.35 if i in (2, 3, 4) else 0.35)
        t = np.linspace(0, 1, 15)
        flat = np.linalg.norm((e - p0)[:2])
        arc = [p0 + (e - p0) * s_ + Z * (4 * s_ * (1 - s_) * (1.1 + 0.16 * flat)) for s_ in t]
        d = unit((e - p0) * V(1, 1, 0))
        w.marks.append(dict(kind='pipe', at=F(c, K1 + 0.38, KH + 0.16), size=(0, 3, 5, 7, 8, 11, 12)[i]))
        h.zones.append(dict(kind='carry', shape='box', at=F(c, K1 + 0.38, KH + 0.16), half=(0.29, 0.24, 0.20), yaw=F.yaw, path=[tuple(F(c, V0 + 0.32, KH + 0.2)), *[tuple(q) for q in arc]], speed=9.0, wait=0.7, exit=tuple(d * 1.2 - Z * 1.0)))
    # 金管的蓋子
    s = lane.Solid()
    o = F(0, K1 - 0.04, KH)
    rig.cube(s, (-0.40, -0.05, 0.0), (0.40, 0.03, 0.62), 'rail', 0.0, o)
    lid = join([lathe([(0, 0), (0.40, 0), (0.43, 0.02), (0.43, 0.06), (0.30, 0.09), (0, 0.10)], 28, 'gloss', coat('#d8b04a', 'gloss')).turn(np.pi / 2, 0).move(0, 0.02, 0.32), m.skull(0.24).move(0, -0.06, 0.16)]).on_vertices()
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, 0.78), period=4.6, phase=0.0, hold=0.32, solid=rig.pack(s), show=[lid.move(*o)], light=[o - V(0, 0.8, -0.8)]))
    w.marks.append(dict(kind='beat', at=o, beat=['lid', 4.6, 0.0, 0.35]))
    # 吊燈盪過走道
    top = F(0, 5.0, 4.6)
    r, chain = 0.80, 3.85
    s = lane.Solid()
    t = np.arange(12) * 2 * np.pi / 12
    rig.hull(s, np.vstack([np.column_stack([q * np.cos(t), q * np.sin(t), np.full(12, z)]) for q, z in ((r * 0.75, -chain - 0.62), (r + 0.06, -chain - 0.45), (r + 0.06, -chain - 0.05))]) + top, 'rail')
    h.movers.append(dict(kind='swing', axis=tuple(F.way(0, 1)), origin=top, period=4.2, phase=0.0, amount=0.62, solid=rig.pack(s), show=[m.chandelier(r, 8, chain).move(*top)], light=[top - Z * 2.6]))
    w.marks.append(dict(kind='beat', at=top - Z * chain, beat=['chain', 2.1, 0.0, 0.3]))
    for s_ in (-1, 1):
        w.add(kit.beam(F(s_ * 3.0, 5.0, -BASE), F(s_ * 2.6, 5.0, 4.75), 0.24, 0.24, coat(WOODY, 'wood')))
    w.add(kit.beam(F(-3.0, 5.0, 4.72), F(3.0, 5.0, 4.72), 0.24, 0.26, coat(WOODY, 'wood')))
    # 長椅、柱子、玫瑰窗的牆
    for s_ in (-1, 1):
        for v in (2.4, 3.9, 6.6, 8.0):
            if s_ < 0 and v > 9:
                continue
            w.add(m.pew(1.9, int(v)).move(*F(s_ * 2.75, v, -BASE)))
    for u, v, b_ in ((5.4, 0.2, 0.7), (8.8, 1.2, 0.0), (5.6, 3.2, 0.0)):
        w.add(m.column(5.2, 0.34, PALE, b_, int(v + 3)).move(*F(u, v, -BASE)))
    for u, v, z in ((L - 4.0, C1 - 0.45, HL), (L - 0.4, C0 + 0.45, HL), (L - 4.0, C0 + 0.45, HL), (9.0, 9.4, HB), (9.0, 5.0, HB), (5.4, 5.0, HB)):
        q = F(u, v, z)
        w.add(m.candelabra(1.55, int(v + 3)).move(*q))
        h.round_solid(q, 0.24, 1.5, 'rail', 10)
        lamp(w, q + Z * 1.75, 44)
    lamp(w, F(0, K1 - 1.6, 3.2), 60)
    for u, v in ((-1.75, 1.6), (1.75, 7.4)):
        q = F(u, v, -BASE)
        w.add(m.candelabra(1.8, int(v)).move(*q))
        lamp(w, q + Z * 2.0, 40)
    h.guide = [h.tee, F(0, 5.0), F(0, 9.4), F(0, K1 - 0.2, KH), F(0, V0 + 0.32, tops[3]), F(*ends[3], HB + 1.6), F(*ends[3], HB), F(4.8, VB, HB), F(L - 0.6, VB, HL), F(L - 2.0, VB - 0.9, HL), F(*cup, HL)]
    h.fly = [F(1.6, -3.8, 2.8), F(3.2, 3.0, 5.0), F(3.0, 6.4, 6.2), F(-1.4, 9.0, 6.4), F(L + 1.6, 7.0, 5.4)]
    h.sign, h.sign_z = (F(2.5, 0.1), -0.35), 0.0
    return h


# ── 14 女巫的大鍋 ──
def scroll(hole, path, out, up, ring, high=0.30, r=0.155):
    """羊皮紙往上捲起來的邊"""
    hole.curb_solid(path, out, up, ring, high, r * 2, 0.10, 'rail')
    c = coat('#cfa766')
    mid = path + out * r + up * (high - r)
    for a, b in curbs._pieces(path):
        hole.show.append(tube(mid[a:b], r, 11, 'painted', c, caps='painted').on_vertices())
        hole.show.append(tube((path + out * r * 0.55 + up * (high - r) * 0.30)[a:b], r * 0.62, 7, 'painted', c * 0.82, caps=None).on_vertices())


def spells(w, st, start=0.5, seed=0):
    """羊皮紙上的咒語：一行一行的字，中間夾著魔法陣（貼著球道的面畫）"""
    rng = np.random.default_rng(seed)
    r = st.rings
    along = np.r_[0, np.cumsum(np.linalg.norm(np.diff(r.mean(1), axis=0), axis=1))]
    half = np.linalg.norm(r[:, -1] - r[:, 0], axis=1) / 2

    def at(x, y):
        """往右 x、往前 y 公尺的地方"""
        i = int(np.clip(np.searchsorted(along, y) - 1, 0, len(along) - 2))
        k = np.clip((y - along[i]) / (along[i + 1] - along[i]), 0, 1)
        c, e = r[i].mean(0) * (1 - k) + r[i + 1].mean(0) * k, r[i][-1] * (1 - k) + r[i + 1][-1] * k
        return c + (e - c) * x / (half[i] * (1 - k) + half[i + 1] * k) + Z * 0.007
    out = []

    def stroke(pts, wide, color):
        pts = np.asarray(pts, float)
        d = unit(np.gradient(pts, axis=0))
        side = np.column_stack([-d[:, 1], d[:, 0]]) * wide / 2
        f = surface(np.array([[at(*(q + e * o)) for q, o in zip(pts, side)] for e in (-1, 1)]), 'painted', tint=coat(color))
        if f.n[:, 2].mean() < 0:
            f.f, f.n = f.f[:, ::-1], -f.n
        f.film[:] = 1
        out.append(f)
    y, k = start, 0
    while y < along[-1] - 0.7:
        if k % 2 == 0:                  # 四到六行字
            for _ in range(int(rng.integers(4, 7))):
                a, b = -0.62, rng.uniform(0.25, 0.62)
                x = a
                while x < b:
                    l = rng.uniform(0.10, 0.30)
                    stroke([(q, y) for q in np.linspace(x, min(x + l, b), 3)], 0.05, '#9a7b52')
                    x += l + 0.06
                y += 0.17
            y += 0.28
        elif y < along[-1] - 1.5:       # 魔法陣
            c, q = '#8d3b52' if k % 4 == 1 else '#4a6a3a', np.linspace(0, 2 * np.pi, 33)
            y += 0.55
            stroke(np.column_stack([0.50 * np.cos(q), y + 0.50 * np.sin(q)]), 0.035, c)
            stroke(np.column_stack([0.42 * np.cos(q), y + 0.42 * np.sin(q)]), 0.018, c)
            n = 5 if k % 4 == 1 else 3
            v = [(0.41 * np.sin(2 * np.pi * i * 2 / n), y + 0.41 * np.cos(2 * np.pi * i * 2 / n)) for i in range(n + 1)]
            for e0, e1 in zip(v[:-1], v[1:]):
                stroke(np.linspace(e0, e1, 5), 0.028, c)
            y += 0.80
        k += 1
    w.add(join(out).on_vertices())


def h5(w):
    """兩條路：左邊先繞到南瓜後面，再從跳台用力一衝，直接飛進大鍋；右邊沿著捲起來的羊皮紙繞著鍋子往上爬，缺口要等掃把飛過來當橋。
    鍋子裡的湯很稠，大湯勺一直在攪，泡泡會冒出來"""
    h = Hole(w, '女巫的大鍋', 5, GRASS)
    F = Frame(12.0, 10.0, BASE, 0.0)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.0)]), 2.4, 'turf', left='rock', right='rock', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='rock', ground=False)
    C, R, RIM, BREW = (0.0, 15.0), 3.0, 2.4 - BASE, 1.75 - BASE
    P = lambda deg, r, z=0.0: F(C[0] + r * np.cos(np.radians(deg)), C[1] + r * np.sin(np.radians(deg)), z)
    fork = Polygon([(-1.2, 3.0), (1.2, 3.0), (1.95, 4.4), (1.95, 6.0), (-1.90, 6.0), (-1.90, 4.4)])
    # 左邊：跳台
    p0, d = V(-1.0, 6.0, 0), unit(V(C[0] + 1.0, C[1] - 6.0, 0))
    q = lambda s: p0 + d * s + Z * 0.176 * s * s
    ramp = h.strip(F.pts([tuple(q(s)) for s in np.linspace(0, 2.4, 7)]), 1.62, 'wood', left='log', right='log', ground=False, look='wood', tint=coat('#a8744a', 'wood'), under=('wood', 0.10), step=0.3)
    # 右邊：繞著鍋子往上爬的羊皮紙
    paper = dict(look='painted', tint=coat('#dfbd80'), left='scroll', right='scroll', ground=False, under=('painted', 0.06))
    keys = ((-50, 0.10), (-38, 0.17), (8, 0.92), (20, 1.0), (46, 1.0), (76, 1.50), (90, 1.55), (114, 1.55), (127, 1.60), (158, 2.26), (170, 2.42), (240, 2.42))
    zt = lambda deg: float(np.interp(deg, *zip(*keys)))
    G0, G1, RS = 90.0, 114.0, 5.0
    first = [F(1.05, 6.0, 0), F(1.05, 7.3, 0), F(1.62, 9.0, 0.03)] + [P(t, RS, zt(t)) for t in np.linspace(-46, G0, 16)]
    s1 = h.strip(first, 1.70, 'turf', step=0.36, **paper)
    # 尾巴往鍋子中間彎，球才會掉進去
    tail = [(170, 5.0), (181, 4.72), (191, 4.22), (200, 3.50), (207, 2.72)]
    s2 = h.strip([P(t, RS, zt(t)) for t in np.linspace(G1, 159, 6)] + [P(t, r, zt(t)) for t, r in tail], ((0, 1.70), (0.70, 1.70), (1, 1.50)), 'turf', step=0.30, **paper)
    rb = lambda t: float(np.interp(t, [159, *[q_[0] for q_ in tail]], [RS, *[q_[1] for q_ in tail]]))
    spells(w, s1, 3.6, 1)
    spells(w, s2, 0.5, 2)
    h.patch(F.shape(fork), F.o[2], gates=[a.end, ramp.start, s1.start], edge='rock', fillet=0, ground=False)
    # 擋在跳台前面的大南瓜：不能從發球點直接衝
    pk = F(-0.66, 4.05)
    w.add(m.pumpkin(0.56, 9, True, 1).turn(-0.1).move(*(pk - Z * 0.02)))
    h.round_solid(pk, 0.54, 0.85, 'rail', 16)
    lamp(w, pk + V(0, -0.8, 0.5), 14)
    # 撐著羊皮紙的掃把
    for t in (-22, 2, 27, 52, 77, 122, 146, 166, 182):
        r_ = rb(t) if t > G1 else RS
        z = zt(t) - 0.10
        for e in (-1, 1):
            foot, top = P(t + e * 4, r_ + e * 0.95, -BASE), P(t - e * 2, r_ - e * 0.62, z)
            if r_ - 0.95 < 3.9 and e < 0:
                foot = P(t, 3.75, -BASE)
            w.add(tube(np.array([foot, foot * 0.5 + top * 0.5 + V(0.02, 0.03, 0), top]), 0.055, 7, 'wood', coat('#8a5a38', 'wood') * (0.9 + 0.1 * e), caps='wood').on_vertices())
    # 掃把橋：頭塞在缺口裡，桿子朝外；一陣子就飛出去一下
    mid = (G0 + G1) / 2
    dr = unit(P(mid, 6.0) - P(mid, 5.0))
    o = P(mid, RS, zt(100))
    ang = np.arctan2(-dr[0], dr[1])
    l = 3.3
    b = m.broom(l, 2.08, 3).move(0, l * 0.35, -0.035)
    b.p[:, 0] *= np.where(np.abs(b.p[:, 1]) < 1.0, (RS + b.p[:, 1]) / RS, 1.0 + 0.2 * np.sign(b.p[:, 1]))
    s = lane.Solid()
    Rb = kit.rot(ang)
    half = lambda y: (RS + y) * np.tan(np.radians((G1 - G0) / 2)) - 0.012
    top = np.array([o + Rb @ V(x * half(y), y, 0) for y in (-0.85, 0.0, 0.85) for x in (-1, 1)])
    s.add(top, np.array([[0, 1, 3], [0, 3, 2], [2, 3, 5], [2, 5, 4]]), 'rough')
    rig.hull(s, np.array([o + Rb @ V(x * half(y), y, z) for y in (-0.85, 0.85) for x in (-1, 1) for z in (-0.03, -0.12)]), 'rail')
    for y in (-0.93, 0.93):
        rig.hull(s, np.array([o + Rb @ V(x * half(y), y + e, z) for x in (-1, 1) for e in (-0.07, 0.07) for z in (-0.12, 0.20)]), 'rail')
    side = [tube(np.array([Rb.T @ (o + Rb @ V(x * half(y), y, 0.10) - o) for x in (-1, 1)]), 0.10, 8, 'cloth', coat('#a8324a', 'cloth'), caps='cloth') for y in (-0.93, 0.93)]
    TB = 9.0
    h.movers.append(dict(kind='slide', axis=tuple(dr), origin=o, **{'from': (0, 0, 0)}, to=tuple(dr * 3.0), period=TB, phase=0.0, hold=0.36, solid=rig.pack(s), show=[join([b, *side]).on_vertices().turn(ang).move(*o)], light=[o + Z * 0.8, o + dr * 3.0 + Z * 0.8]))
    w.marks.append(dict(kind='beat', at=o, beat=['broom', TB / 2, 0.0, 0.4]))
    # 大鍋：鍋身、裡面的湯
    w.add(m.cauldron(R, 2.4, 1.75).turn(0.35).move(*F(*C, -BASE)), m.campfire(2.3, 1).move(*F(*C, -BASE)))
    brew = lambda u, v: BREW + 0.020 * ((np.asarray(u, float) - C[0]) ** 2 + (np.asarray(v, float) - C[1]) ** 2)
    cup = (C[0] - 1.35, C[1] + 0.95)
    slime = coat('#74c832', 'gloss')
    h.patch(F.disc(*C, R - 0.02), F.height(brew), 'rough', cup=tuple(F(*cup)[:2]), edge='bare', fillet=0, ground=False, look='gloss', tint=slime, grid=0.36)
    n = 44
    t = np.arange(n) * 2 * np.pi / n
    ring = lambda r, z: np.array([F(C[0] + r * np.cos(x), C[1] + r * np.sin(x), z) for x in t])
    rows = [ring(R - 0.02, BREW - 0.1), ring(R - 0.02, RIM - 0.07), ring(R + 0.22, RIM + 0.015), ring(R + 0.45, RIM - 0.04), ring(R + 0.40, 1.2), ring(R + 0.15, 0.3), ring(R - 0.6, -BASE)]
    i = np.arange(n)
    j = (i + 1) % n
    h.solid.add(np.concatenate(rows), np.concatenate([np.column_stack([i + n * k, i + n * (k + 1), j + n * (k + 1), j + n * k]) for k in range(len(rows) - 1)]), 'rail')
    # 湯的漩渦、邊上的泡沫
    swirl = []
    for k in range(4):
        th = np.linspace(0, 1.7 * np.pi, 34)
        rr = 0.35 + 2.45 * (th / th[-1]) ** 0.85
        for wide, dt, c in ((0.055, 0.0, '#c6ff7a'), (0.10, 0.30, '#5aa626')):
            f = surface(np.array([[F(C[0] + (r + e * np.sin(np.pi * x)) * np.cos(v), C[1] + (r + e * np.sin(np.pi * x)) * np.sin(v), float(BREW + 0.020 * r * r) + 0.008) for r, v, x in zip(rr, th + k * np.pi / 2 + dt, np.linspace(0.04, 0.96, 34))] for e in (-wide, wide)]), 'gloss', tint=coat(c, 'gloss'))
            if f.n[:, 2].mean() < 0:
                f.f, f.n = f.f[:, ::-1], -f.n
            f.film[:] = 1
            swirl.append(f)
    rng = np.random.default_rng(12)
    foam = [m.sized_ball(F(C[0] + r * np.cos(x), C[1] + r * np.sin(x), float(BREW + 0.02 * r * r) + 0.01), V(s_, s_, s_ * 0.62), hexa('#c8ff86') * 0.24, 'glow', 1) for x, r, s_ in zip(np.linspace(0, 2 * np.pi, 58)[:-1] + rng.uniform(-0.05, 0.05, 57), R - 0.05 - rng.uniform(0.0, 0.14, 57), rng.uniform(0.05, 0.14, 57))]
    w.add(join(swirl).on_vertices(), join(foam).on_vertices())
    w.marks.append(dict(kind='stream', at=F(*C, BREW), size=3.5))
    # 湯勺
    o = F(*C, BREW + 0.03)
    s = lane.Solid()
    L_, rs = 2.42, 0.42
    c = V(L_ - rs * 0.4, 0, 0)
    tt = np.arange(14) * 2 * np.pi / 14
    rig.hull(s, np.vstack([np.column_stack([r * np.cos(tt), r * np.sin(tt), np.full(14, z)]) for r, z in ((rs * 0.72, 0.0), (rs, 0.16), (rs * 0.95, 0.32))]) + c + o, 'rail')
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=8.5, phase=0.3, solid=rig.pack(s), show=[m.ladle(L_, 1.6, rs).move(*o)], light=[o + Z * 1.0]))
    # 泡泡：鼓起來又消下去
    for (u, v), T, ph, r in (((C[0] - 0.25, C[1] + 0.95), 4.4, 0.0, 0.46), ((C[0] - 1.55, C[1] - 0.35), 5.6, 0.45, 0.52)):
        z = float(brew(u, v))
        o = F(u, v, z)
        s = lane.Solid()
        rig.hull(s, np.vstack([np.column_stack([r * k * np.cos(tt), r * k * np.sin(tt), np.full(14, r * zz)]) for k, zz in ((1.0, 0.0), (0.93, 0.36), (0.72, 0.70), (0.36, 0.93))]) + o, 'curb')
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, -r - 0.06)}, to=(0, 0, 0.0), period=T, phase=ph, hold=0.24, solid=rig.pack(s), show=[m.bubble(r).move(*o)], light=[o + V(0, -0.8, 0.8)]))
        w.marks.append(dict(kind='beat', at=o, beat=['bubble', T, ph, 0.4]))
    for e, z, p, r in ((V(0, 0, 0), RIM + 1.5, 95, 0.5), (V(-2.4, -3.4, 0), 0.6, 60, 0.3), (V(2.6, -3.2, 0), 0.6, 60, 0.3), (V(0, 3.9, 0), 0.6, 60, 0.3)):
        lamp(w, F(C[0] + e[0], C[1] + e[1], z), p, GREEN if z > 1 else (1.0, 0.45, 0.14), r)
    # 蠟燭、藥水
    for k, (u, v, s_, c_) in enumerate(((-2.6, 1.0, 1.0, SLIME), (-2.9, 1.9, 0.8, '#c65aff'), (-2.35, 2.2, 0.7, '#ff7a3a'), (2.9, 3.6, 0.9, '#5ad0ff'), (-3.2, 7.4, 1.1, '#c65aff'))):
        w.add(m.potion(k % 4, s_, c_, k).move(*F(u, v, -BASE)))
    for u, v in ((-2.35, 5.0), (2.55, 5.4), (6.9, 10.4), (-6.4, 12.0)):
        q_ = F(u, v, -BASE)
        w.add(m.candles(6, int(u * 7 + 60)).move(*q_))
        lamp(w, q_ + Z * 0.8, 22)
    h.guide = [h.tee, F(0, 3.6), F(1.0, 6.4), F(1.62, 9.0, 0.03)] + [P(t, RS, zt(t)) for t in (-40, -15, 10, 35, 60, 84, 102, 120, 142)] + [P(t, rb(t), zt(t)) for t in (162, 178, 192, 206)] + [F(C[0] - 0.9, C[1] - 1.0, BREW + 0.06), F(*cup, BREW + 0.05)]
    h.fly = [F(-1.6, -3.8, 3.2), F(4.8, 4.0, 5.0), F(9.0, 11.6, 6.4), F(5.4, 21.4, 6.8), F(-4.8, 20.6, 6.2)]
    h.sign, h.sign_z = (F(-2.6, 0.1), 0.35), 0.0
    return h


HOLES = [h1, h2, h3, h4, h5]


def flags(shape, size=1.15, seed=4, z=0.012):
    """亂拼的石板路：每一塊形狀都不一樣，深淺差一點"""
    x0, y0, x1, y1 = shape.bounds
    rng = np.random.default_rng(seed)
    X, Y = np.meshgrid(np.arange(x0 - size, x1 + 2 * size, size), np.arange(y0 - size, y1 + 2 * size, size))
    X = X + 0.5 * size * (np.arange(X.shape[0]) % 2)[:, None]
    pts = np.column_stack([X.ravel(), Y.ravel()]) + rng.uniform(-0.34, 0.34, (X.size, 2)) * size
    near = shape.buffer(size * 2.5)
    pts = pts[shapely.contains_xy(near, pts[:, 0], pts[:, 1])]
    P, F_, C, k = [], [], [], 0
    shapely.prepare(shape)
    for cell in shapely.voronoi_polygons(shapely.multipoints(pts)).geoms:
        if not shape.intersects(cell):
            continue
        g = cell.intersection(shape).buffer(-0.075, join_style='mitre').buffer(0.045, 2)
        c = m.stony('#a39bbd') * rng.uniform(0.72, 1.16) * (1 + rng.normal(0, 0.03, 3))
        for q in getattr(g, 'geoms', [g]):
            if q.geom_type != 'Polygon' or q.area < 0.06:
                continue
            p, f = m._tri(Polygon(q.exterior).simplify(0.015))
            P.append(np.column_stack([p, np.full(len(p), z + rng.uniform(0, 0.006))])), F_.append(f + k), C.append(np.tile(c, (len(p), 1)))
            k += len(p)
    p = np.concatenate(P)
    g = upward(kit.Part(p, np.concatenate(F_), None, p[:, :2] / kit.REPEAT['stone'], 'stone', np.concatenate(C)))
    g.film[:] = 1
    return flat_on(g, 0.6)


def ground(w, holes):
    """墓園一樣的草地、亂石拼的小路、深淵"""
    (x0, y0), (x1, y1) = w.size
    line = lambda pts, r: LineString(pts).buffer(r, quad_segs=6)
    all_ = rect(x0 + 1, y0 + 1, x1 - 1, y1 - 1)
    pits = shapely.unary_union([p for p, _ in w.pits]) if w.pits else Polygon()
    hall = rect(-17.0, -11.4, -1.0, 14.6)
    paths = shapely.unary_union([line([(2.5, -44), (2.5, -20), (-9, -17.6), (-9, -14)], 1.7), line([(2.5, -40), (-28, -40), (-28, -37)], 1.6), line([(2.5, -40), (14, -41), (14, -38)], 1.6), line([(14, -41), (33, -40), (33, -14)], 1.7),
                                 line([(2.5, -20), (3.0, 4.0), (12, 8), (12, 10)], 1.7), line([(33, -18), (23, -18), (4, -12)], 1.6), line([(12, 9), (24, 10), (25, 30)], 1.4), line([(3, 4), (1.0, 17), (-6, 21), (-20, 23)], 1.6),
                                 hall, rect(29.5, -14.2, 36.5, -2.0), Point(2.5, -20).buffer(3.4), Point(-20, 24).buffer(4.0)]).buffer(-0.4).buffer(0.4).simplify(0.03).intersection(all_).difference(pits)
    lawn = all_.difference(pits)
    base = carpet(lawn, 0.0, V(0.60, 0.62, 0.52), 'grass', 1.6, 0.42)
    k = kit.N0(base.p, 0.16, 7)
    base.tint = base.tint * (0.92 + 0.30 * k)[:, None] * (1 + 0.10 * kit.N0(base.p + 40, 0.5, 8))[:, None]
    w.add(base, flags(paths))
    # 深淵：往下的石牆、底下綠綠的霧
    for poly, deep in w.pits:
        ring = np.array(shapely.geometry.polygon.orient(poly, 1).exterior.coords)
        for i, (a, b) in enumerate(zip(ring[:-1], ring[1:])):
            if np.linalg.norm(b - a) > 6:
                w.add(m.masonry(b, a, -deep, 0.4, 90 + i, base=deep, tint=DARK, course=0.7))
        w.add(flat_on(lay(poly.buffer(0.3), deep, '#1e4a34', 0.0, 'gloss'), 0.4))
    return paths, pits


def far(w):
    """城牆外面：黑漆漆的樹林，再遠是一層一層的山"""
    (x0, y0), (x1, y1) = w.size
    hills = rig.mountains(w, high=62.0, reach=430.0, seed=9, layer='cliff', rings=30, sides=160, rough=0.9, start=34.0, tint=0.62)
    hills.coarse = 1e9
    w.add(hills)
    ring = rect(x0 - 58, y0 - 58, x1 + 58, y1 + 58).buffer(18).difference(rect(x0 + 0.5, y0 + 0.5, x1 - 0.5, y1 - 0.5))
    woods = rig.canopy(w, ring, hills, 3, ('#3d5648', '#46604c', '#354c44', '#4c5a4a'), 2.3, 4.8, (2.4, 3.8), -9.0, 0.40)
    d = shapely.distance(shapely.points(woods.p[:, :2]), rect(x0, y0, x1, y1))
    woods.p[:, 2] = np.where(d < 20, woods.p[:, 2] * (0.15 + 0.85 * smooth(1, 20, d)), woods.p[:, 2])
    woods.coarse = 1e9
    w.add(woods)


def dress(w, holes):
    paths, pits = ground(w, holes)
    put = lambda part, x, y, yaw=0.0, z=0.0, s=1.0: w.add(part.put((x, y, z), yaw, s))
    names = {h.name: h for h in holes}
    any_ = lambda n: names.get(n) or holes[0]
    (x0, y0), (x1, y1) = w.size
    # 城牆：塌了好幾段
    e = 2.0
    gate = 2.5
    walls = [((x0 + e, y1 - e), (x0 + e, y0 + e)), ((x0 + e, y0 + e), (gate - 4.4, y0 + e)), ((gate + 4.4, y0 + e), (x1 - e, y0 + e)), ((x1 - e, y0 + e), (x1 - e, y1 - e)), ((x1 - e, y1 - e), (12.0, y1 - e))]
    for i, (a, b) in enumerate(walls):
        w.add(coarse(m.masonry(a, b, lambda s, i=i: 4.6 + 1.1 * np.sin(s * 0.21 + i * 2.1) + 0.7 * np.sin(s * 0.57 + i), 0.8, 200 + i, ruin=1.4, tint=DARK, course=0.92, spread=0.13), 2.6))
    # 大門：兩座塔夾著一道尖拱
    for s in (-1, 1):
        put(m.tower(1.75, 7.4, 30 + s, 4.6, (0.62,), DARK, '#4b3c70', 0.4 * s), gate + s * 4.6, y0 + e)
        w.blocks.append((gate + s * 4.6 - 1.7, gate + s * 4.6 + 1.7, y0 + e - 1.7, y0 + e + 1.7, 7))
        put(m.lamp_post(2.6, 3), gate + s * 2.5, y0 + 4.6, 0.0 if s < 0 else np.pi)
    w.add(m.masonry((gate - 3.2, y0 + e), (gate + 3.2, y0 + e), 6.0, 0.9, 212, holes=((0.9, 5.5, 0.0, 4.8, True),), tint=DARK, course=0.62), m.skull(0.62, m.GREENISH).move(gate, y0 + e + 0.0, 6.1))
    arch = lambda wd, hi, out: m.pointed(wd, hi, out).difference(m.pointed(wd, hi, -0.06))
    w.add(kit.plate(arch(4.3, 4.5, 0.42), -0.58, 0.58, 'stone', m.stony(PALE), 30).move(gate, y0 + e, 0))
    for s in (-1, 1):
        w.add(m.gate_leaf(2.05, 3.5).turn(1.95 if s < 0 else np.pi - 1.95).move(gate + s * 2.08, y0 + e + 0.3, 0.02))
    # 城堡：西北邊一大群塔
    keep = [(-37.0, 35.0, 3.1, 15.0, 7.6), (-28.4, 39.0, 2.5, 21.0, 7.4), (-19.6, 37.0, 3.5, 17.0, 8.6), (-11.4, 39.6, 2.2, 13.0, 6.0), (-4.4, 36.0, 2.6, 10.6, 6.2), (-33.4, 26.6, 2.0, 9.4, 5.2)]
    for i, (x, y, r, h_, roof) in enumerate(keep):
        put(coarse(m.tower(r, h_, 50 + i, roof, (0.24, 0.46, 0.70, 0.84)[: 3 + (h_ > 14)], STONE if i % 2 else DARK, ('#4b3c70', '#3d3a66', '#5a3a63')[i % 3], -np.pi / 2 + 0.3 * np.sin(i * 2), 1.5), 2.6), x, y, 0.0)
        w.blocks.append((x - r, x + r, y - r, y + r, h_))
    for i, (a, b, hi) in enumerate((((-37, 34.0), (-19.6, 35.4), 9.4), ((-19.6, 35.4), (-4.4, 35.0), 8.2), ((-34.6, 26.6), (-37, 35), 7.0))):
        l = np.hypot(b[0] - a[0], b[1] - a[1])
        n = int(l // 3.2)
        holes_ = tuple(((k + 0.5) * l / n - 0.7, (k + 0.5) * l / n + 0.7, 3.4 if hi > 8 else 2.6, 6.2 if hi > 8 else 5.0, True) for k in range(n))
        w.add(coarse(m.masonry(a, b, hi, 0.8, 230 + i, holes=holes_, tint=STONE, course=0.80), 2.6))
        d = unit(V(b[0] - a[0], b[1] - a[1], 0))
        for k, q in enumerate(holes_):
            c = V(*a, 0) + d * (q[0] + q[1]) / 2
            w.add(m.window(1.36, q[3] - q[2], (1.1, 0.5, 0.9)[k % 3], k, 0.5, far=True).turn(np.arctan2(d[1], d[0])).move(c[0], c[1], q[2]))
    w.add(m.masonry((-23.4, 28.2), (-16.4, 28.2), 5.8, 1.2, 240, holes=((1.6, 5.4, 0.0, 4.4, True),), tint=PALE, course=0.6))
    w.add(kit.plate(m.pointed(3.8, 4.4), 0, 0.12, 'wood', coat('#5a3423', 'wood'), 30).move(-19.9, 28.5, 0.0), kit.plate(arch(3.7, 4.3, 0.40), -0.70, 0.70, 'stone', m.stony(PALE), 30).move(-19.9, 28.2, 0), m.skull(0.7, m.GREENISH).move(-19.9, 28.1, 5.9))
    for s in (-1, 1):
        put(m.gate_post(3.0, 0.7, 60 + s, 'ball'), -19.9 + s * 3.2, 25.6)
        lamp(w, (-19.9 + s * 2.6, 26.4, 3.2), 70)
    w.blocks.append((-37, -4, 33.6, 36.6, 8.0))
    w.blocks.append((-23.4, -16.4, 27.4, 29.0, 5.8))
    # 其他角落的塔
    for i, (x, y, r, h_, roof) in enumerate(((39.0, 37.0, 2.8, 14.0, 7.4), (41.6, 15.0, 2.0, 9.0, 5.2), (40.6, -38.6, 2.4, 10.0, 6.0), (-41.0, -39.0, 2.4, 11.0, 6.2), (-42.0, 2.0, 2.1, 8.6, 5.4))):
        put(coarse(m.tower(r, h_, 70 + i, roof, (0.35, 0.62, 0.82), DARK, ('#4b3c70', '#5a3a63')[i % 2], (np.pi, np.pi, 2.4, 0.8, 0.0)[i], 1.5), 2.6), x, y)
        w.blocks.append((x - r, x + r, y - r, y + r, h_))
    # 女巫的小屋和院子
    put(m.cottage(1.25), 24.6, 35.0, -0.45)
    w.blocks.append((22.0, 27.4, 32.6, 37.6, 5.0))
    lamp(w, (23.2, 32.0, 2.0), 60)
    put(m.black_cat(0.85, 1), 8.0, 12.6, -0.8), put(m.witch_hat(1.0, 1), 9.0, 11.2, 0.5), put(m.grimoire(1.1), 15.0, 11.4, -0.5)
    put(m.witch_hat(0.8, 2, '#c65aff'), 21.6, 20.6, 1.2), put(m.potion(1, 1.3, '#c65aff', 7), 4.6, 21.0, 0.3), put(m.potion(0, 1.5, SLIME, 8), 21.2, 27.4, 0.0), put(m.broom(2.6, 0, 5).turn(-1.25, 0).move(0, 0, 1.2), 22.4, 32.4, 0.6)
    # 會動的：一群一群繞圈圈的蝙蝠
    for i, (n, c, r, T, z) in enumerate((('墓園', (-20.0, -18.0), 9.0, 17.0, 9.0), ('會動的樓梯', (-9.0, 20.0), 11.0, 21.0, 13.0), ('圖書室', (19.0, -22.0), 8.0, -15.0, 8.0), ('女巫的大鍋', (12.0, 25.0), 9.5, -18.0, 9.5))):
        g = []
        for k in range(5):
            t = k * 0.42 + 0.3 * np.sin(k * 5.1 + i)
            rr = r * (1 + 0.16 * np.sin(k * 3.7))
            g.append(m.bat(1.0 + 0.25 * np.sin(k * 2.2), (0.35, -0.15, 0.5, 0.1, -0.3)[k], k).turn(t + (np.pi if T > 0 else 0)).move(rr * np.cos(t), rr * np.sin(t), 1.2 * np.sin(k * 2.9)))
        ride(any_(n), join(g).on_vertices().move(c[0], c[1], z), (c[0], c[1], z), (c[0], c[1] - 2, z), (c[0], c[1], z), kind='spin', axis=(0, 0, 1), period=T, phase=0.1 * i)
    # 路燈
    posts = ((-0.2, -34.0), (5.2, -27.0), (-0.4, -18.2), (5.0, -8.0), (5.2, 2.4), (-26.0, -41.0), (-14.0, -38.2), (9.0, -42.8), (24.0, -38.6), (30.8, -30.0), (35.2, -21.0), (20.0, -16.2), (27.0, 13.6), (22.8, 24.0), (-3.0, 19.2), (-13.6, 24.6), (-20.6, -7.6))
    for i, (x, y) in enumerate(posts):
        yaw = (0.0, np.pi, 0.8, -2.2)[i % 4]
        put(m.lamp_post(2.7, i), x, y, yaw)
        q = V(x, y, 0) + kit.rot(yaw) @ V(0.55, 0, 2.15)
        lamp(w, q, 52, WARM, 0.18)
        w.blocks.append((x - 0.1, x + 0.1, y - 0.1, y + 0.1, 2.6))
    # 枯樹、墓碑、南瓜、烏鴉
    lens = [LineString([q[:2] for q in [h.tee - 5.5 * V(-np.sin(h.yaw), np.cos(h.yaw), 0), h.tee, *h.fly]]).buffer(2.4) for h in holes]
    taken = shapely.unary_union(lens + [shapely.unary_union([o[0] for o in h.outlines]).buffer(1.9) for h in holes] + [paths.buffer(0.7), pits.buffer(1.0)] + [rect(a - 1.0, c - 1.0, b + 1.0, d + 1.0) for a, b, c, d, _ in w.blocks] + [rect(24.0, -14, 42.6, 4.0), rect(9.5, -35, 18.5, -5.5)])
    rng = np.random.default_rng(21)
    shapely.prepare(taken)
    trees = [m.dead_tree(h_, s_) for h_, s_ in ((6.4, 1), (5.2, 4), (7.2, 6), (4.4, 9))]
    spots = []

    def pick(n, room, tries=6000):
        got = []
        for _ in range(tries):
            if len(got) >= n:
                break
            x, y = rng.uniform(x0 + 4, x1 - 4), rng.uniform(y0 + 4, y1 - 4)
            if taken.intersects(Point(x, y).buffer(room * 0.35)) or any(np.hypot(x - a, y - b) < max(room, c) for a, b, c in spots):
                continue
            spots.append((x, y, room)), got.append((x, y))
        return got
    for i, (x, y) in enumerate(pick(26, 5.2)):
        put(trees[i % 4].copy(), x, y, i * 1.9, 0.0, rng.uniform(0.82, 1.15))
        w.blocks.append((x - 0.22, x + 0.22, y - 0.22, y + 0.22, 2.4))
        if i % 3 == 0:
            put(m.raven(0.55, i), x + 0.9, y - 0.8, i * 1.3)
    stones = [m.tomb(k, 40 + k, 0.95 + 0.1 * (k % 3), 0.80, None) for k in range(6)]
    for i, (x, y) in enumerate(pick(46, 2.3)):
        put(stones[i % 6].copy().turn(rng.uniform(-0.10, 0.10), 0).turn(rng.uniform(-0.12, 0.12), 1), x, y, rng.uniform(-0.5, 0.5))
        if i % 5 == 0:
            w.add(m.candles(4, i, 0.12).move(x + 0.5, y - 0.35, 0))
    gourds = [m.pumpkin(s_, i, i < 4, i % 2) for i, s_ in enumerate((0.42, 0.34, 0.52, 0.30, 0.38, 0.26))]
    for i, (x, y) in enumerate(pick(30, 1.9)):
        put(gourds[i % 6].copy(), x, y, rng.uniform(-3, 3))
    for i, (x, y) in enumerate(pick(7, 3.0)):
        put(m.crypt(2.6, 1.8, 2.0, i) if i < 2 else m.column(1.4 + 0.5 * (i % 3), 0.30, PALE, 0.4, i), x, y, rng.uniform(-0.6, 0.6))
    put(m.web(1.7, 9, 6, 1, 0.5), -33.0, 26.0, 0.4, 4.0)
    far(w)


def night():
    import stage
    return stage.sky((0.075, 0.075, 0.20), (0.20, 0.15, 0.32), 1.0)


def build(pick=None):
    w = World('manor', None, ((-46, -44), (46, 46)))
    w.snowy, w.moss, w.cover, w.rough = False, 0.0, 'sand', 0.0
    w.tune = dict(glow=3.0, tree=True)
    w.lamps, w.clear, w.planted, w.pits = [], [], [], []
    f = functools.partial
    w.styles.update(rock=f(curbs.stone, tint=STONE_TINT, high=0.27, thick=0.30, skirt=0.34, snow=0), iron=iron, banister=banister, bare=bare, skirting=skirting, flush=f(flush, skirt=0.30, color='#8a7f9c'), sill=f(flush, skirt=0.30, color='#c9a24a'), wall=wall_only, lip=lip, goldlip=f(lip, color=GOLD, r=0.05), scroll=scroll, log=f(skirting, high=0.20, thick=0.14, color='#7a4a30'))
    w.sun = dict(toward=MOON, power=1.5, color=(0.62, 0.72, 1.0), angle=1.2)
    w.sun_flat = unit(V(*MOON))[2]
    w.sky_light = night
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for h in w.holes:
        h.finish(w.styles)
    (x0, y0), (x1, y1) = w.size
    w.X, w.Y = np.meshgrid(np.linspace(x0, x1, int(round((x1 - x0) / w.cell)) + 1), np.linspace(y0, y1, int(round((y1 - y0) / w.cell)) + 1))
    w.Z = np.zeros_like(w.X)
    for poly, deep in w.pits:
        w.Z[shapely.contains_xy(poly, w.X, w.Y)] = deep
    w.far, w.low = np.zeros_like(w.X), w.Z.copy()
    w.terrain = lambda: []
    w.settle()
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = (pick[i] if pick else i + 1) + 9
        z = getattr(h, 'sign_z', 0.0)
        w.add(rig.tee_sign(n, h.name, h.par, base=coat('#9a6a48', 'wood'), plate=('#4a2f6e', '#7a2338', '#2f5a63')[i % 3], snow=False).put((at[0], at[1], z), h.yaw + yaw))
        lamp(w, V(at[0], at[1], z) + kit.rot(h.yaw + yaw) @ V(0.2, -1.2, 1.9), 26)
    dress(w, w.holes)
    tees = np.array([h.tee for h in w.holes])
    w.parts = refine(w.parts, 1.25, tees)
    for h in w.holes:
        h.show = refine(h.show, 1.25, tees)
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
