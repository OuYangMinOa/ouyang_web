"""月球基地：重力只剩四成，球飛得又高又遠，慢慢才落下來。洞口旁邊亮亮的一圈有人工重力，推桿跟在地球上一樣。

  南（由西往東）：1 登月　2 環形山　3 太陽能板　4 月兔　5 氣密艙
  北（由東往西）：6 衛星天線　7 溫室　8 電磁砲（往西打）　9 太空電梯
"""
import functools
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import curbs
import kit
import lane
import moon_models as m
import rig
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from lane import Hole, gutter_section
from moon_models import BLUE, COAL, CYAN, DARK, ORANGE, PALE, RED, ROCK, STEEL, WHITE, YELLOW, Z, coat, flat_on, g_, lay
from park import bare, inside, wall_only
from park_models import upward
from rig import Frame, pad
from toys import backing, coarse, flush, lip, refine, swept
from world import World

TURF, LAWN = '#74bb84', '#86b265'
B = 0.30                       # 球道比月面高多少
SUN = (0.74, -0.42, 0.60)
PULL = 6.4                     # 往上拉多少（地球的重力是 10.4，月球上剩 4.0）
SIZE = ((-53, -51), (53, 53))
GREY = V(0.50, 0.565, 0.735)   # 灰泥貼圖偏黃，乘上這個變成月塵的灰


# ── 邊 ──
def panel(hole, path, out, up, ring, high=0.25, thick=0.17, skirt=0.42, color=WHITE, line=ORANGE, glow=None, mat='rail'):
    """白色的金屬邊，上緣一條橘線（或一條亮的燈管）"""
    swept(hole, path, out, up, ring, high, thick, skirt, color, 'gloss', mat)
    hole.show.append(tube(path + out * thick * 0.5 + up * (high + 0.004), 0.027, 6, 'gloss' if glow is None else 'glow', coat(line, 'gloss') if glow is None else glow, caps='gloss' if glow is None else 'glow').on_vertices())


def fence(hole, path, out, up, ring, high=0.62, thick=0.12, skirt=0.42):
    """高一點的護欄：下面一條白邊，上面一根橘色的管子"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    keep, hole.solid = hole.solid, lane.Solid()
    swept(hole, path, out, up, ring, 0.14, thick, skirt, WHITE, 'gloss')
    hole.solid = keep
    mid = path + out * thick * 0.5
    hole.show.append(tube(mid + up * (high - 0.03), 0.045, 7, 'gloss', g_(ORANGE), caps='gloss').on_vertices())
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / 0.95)))
    q = at((np.arange(n) + 0.5) * s[-1] / n, mid)
    hole.show.append(join([m.cone(p, p + Z * (high - 0.03), 0.026, 0.026, PALE, 6, caps=False) for p in q]).on_vertices())


def rocks(hole, path, out, up, ring, **k):
    """一塊一塊的石頭。接在開球區白框後面的那一頭從框的中間開始排，才不會從框的圓角凸出來"""
    n = len(hole.show)
    curbs.stone(hole, path, out, up, ring, **k)
    for a, b in (path[:2], path[[-1, -2]]):
        if ring or np.linalg.norm(a - hole.tee) > 2.0:
            continue
        d = unit(b - a)
        for part in hole.show[n:]:
            near = np.linalg.norm(part.p - a, axis=1) < 1.0
            part.p[near] += np.outer(np.maximum(0.09 - (part.p[near] - a) @ d, 0.0), d)


# ── 重力 ──
def low(h, F, u0, v0, u1, v1, z0=-8.0, z1=30.0):
    """這一洞低重力的範圍"""
    h.zones.append(dict(kind='field', shape='box', at=F((u0 + u1) / 2, (v0 + v1) / 2, (z0 + z1) / 2), half=((u1 - u0) / 2, (v1 - v0) / 2, (z1 - z0) / 2), yaw=F.yaw, push=(0, 0, PULL)))


def stencil(piece, shape, tint, layer='gloss', lift=0.004):
    """圖案照著草皮自己的三角形切出來，貼在上面：地面高高低低也不會被蓋住"""
    p, f = piece[0], piece[1]
    tri = shapely.polygons(p[f][:, :, :2])
    shapely.prepare(shape)
    P, F, k = [], [], 0
    for i in np.flatnonzero(shapely.intersects(tri, shape)):
        a = p[f[i]]
        c = np.linalg.solve(np.column_stack([a[:, :2], np.ones(3)]), a[:, 2])
        for q in shapely.get_parts(shapely.intersection(tri[i], shape)):
            if q.geom_type != 'Polygon' or q.area < 1e-6:
                continue
            for t in shapely.get_parts(shapely.constrained_delaunay_triangles(q)):
                xy = np.array(shapely.geometry.polygon.orient(t).exterior.coords)[:3]
                P.append(np.column_stack([xy, xy @ c[:2] + c[2] + lift]))
                F.append([k, k + 1, k + 2])
                k += 3
    P = np.vstack(P)
    return film(kit.Part(P, np.array(F), np.tile(Z, (len(P), 1)), P[:, :2] / kit.REPEAT[layer], layer, np.asarray(tint, float)))


def under_foot(h, x, y, z):
    """(x, y, z) 踩在這一洞的哪一塊上面"""
    for piece in h.pieces:
        a = piece[0][piece[1]]
        hit = shapely.contains_xy(shapely.polygons(a[:, :, :2]), x, y) & (np.abs(a[:, :, 2].mean(1) - z) < 0.35)
        if hit.any():
            return piece
    raise ValueError(f'{h.name}：({x:.2f}, {y:.2f}, {z:.2f}) 底下沒有草皮')


def halo(h, cup, r=0.95):
    """洞口旁邊的人工重力：地上一圈亮亮的環，裡面跟地球一樣重"""
    cup = np.asarray(cup, float)
    h.zones.append(dict(kind='field', shape='cylinder', at=cup, half=(r, r, 1.2), push=(0, 0, -PULL)))
    ring = Point(*cup[:2]).buffer(r + 0.035, 24).difference(Point(*cup[:2]).buffer(r - 0.035, 24))
    h.show.append(stencil(under_foot(h, cup[0] + 0.3, cup[1] + 0.013, cup[2]), ring, CYAN * 0.75, 'glow'))


def film(part):
    part.film[:] = 1
    return part.on_vertices()


def sign_at(h, F, u, v, yaw=0.0, z=0.0):
    h.sign, h.sign_z = (F(u, v)[:2], yaw), F.o[2] + z


# ── 1 登月 ──
def h1(w):
    """月球上的第一桿：從跳台飛過隕石坑，落在登月艇的停機坪上；飛不夠遠就掉進坑裡"""
    h = Hole(w, '登月', 3, TURF)
    F = Frame(-36.0, -43.0, B, 0.0)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 5.6)]), 2.4, 'turf', left='panel', right='panel')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    top = 0.80
    r = h.strip(F.pts([(0, 5.6), (0, 6.3, 0.02), (0, 7.3, 0.25), (0, 8.3, 0.70), (0, 8.52, top)]), 2.4, 'wood', left='panel', right='panel', after=a, ground=False, look='gloss', tint=g_('#aab4c2'), under=('gloss', 0.10))
    rig.boxed(h.solid, r, 0.17, F.o[2] - 0.2)
    mid = r.rings.mean(1)
    zr = lambda x, y: np.interp(F.back(x, y)[1], F.back(mid[:, 0], mid[:, 1])[1], mid[:, 2])
    for v in (6.5, 7.2, 7.9):
        h.show.append(film(lay(F.shape(Polygon([(-0.75, v), (0, v + 0.34), (0.75, v), (0.75, v + 0.17), (0, v + 0.51), (-0.75, v + 0.17)])), zr, ORANGE, 0.005, 'gloss', 0.3)))
    w.add(m.truss(F(-1.0, 8.2, -0.25), F(-1.0, 8.2, 0.52), 0.3, 0.4).on_vertices(), m.truss(F(1.0, 8.2, -0.25), F(1.0, 8.2, 0.52), 0.3, 0.4).on_vertices())
    # 隕石坑
    cv, R = 13.1, 4.6
    bowl = lambda u, v: -1.5 * np.clip(1 - (np.hypot(u, v - cv) / R) ** 2, 0, 1) ** 2
    pit = shapely.union(Point(0, cv).buffer(R, 24), rect(-1.7, 8.0, 1.7, 9.6))
    pv, P = 23.5, 5.3
    c = h.strip(F.pts([(0, cv + R - 0.35), (0, pv - P + 0.35)]), 2.8, 'turf', left='rock', right='rock')
    h.patch(F.shape(pit), F.height(bowl), 'rough', gates=[c.start], edge='rock', fillet=0.4, grid=0.5, look='plaster', tint=GREY * 0.80)
    # 停機坪
    cup = (0.0, 23.9)
    deck = Point(0, pv).buffer(P, 28)
    h.patch(F.shape(deck), F.o[2], gates=[c.end], cup=tuple(F(*cup)[:2]), edge='panel', fillet=0, tint='#7f9fb8')
    ring = lambda a, b: Point(0, pv).buffer(b, 40).difference(Point(0, pv).buffer(a, 40))
    marks = [ring(4.45, 4.62), ring(2.7, 2.82), *[translate(rotate(rect(3.0, -0.07, 4.2, 0.07), q, origin=(0, 0)), 0, pv) for q in (45, 135, 225, 315)]]
    for q in marks:
        h.show.append(film(lay(F.shape(q), F.o[2], YELLOW, 0.004, 'gloss')))
    w.add(m.bulbs([F(5.62 * np.cos(q), pv + 5.62 * np.sin(q), 0.10) for q in np.arange(16) * np.pi / 8 + 0.2], 0.07, CYAN, 1))
    # 登月艇
    L = F(0, 23.9)
    w.add(m.lander().move(*L))
    for q in m.LEGS:
        d = V(np.cos(q), np.sin(q), 0)
        h.round_solid(L + d * m.FOOT, 0.50, 0.12, 'metal', 16, 0.42)
        rig.rod(h.solid, L + d * m.FOOT + Z * 0.1, L + d * 1.94 + Z * 2.5, 0.10, 'metal')
    rig.prism(h.solid, m.octagon(1.98, 0) + L, L[2] + 1.42, L[2] + 2.72, 'metal')
    t = np.arange(12) * np.pi / 6
    rig.prism(h.solid, np.column_stack([0.76 * np.cos(t), 0.76 * np.sin(t), 0 * t]) + L, L[2] + 0.63, L[2] + 1.5, 'metal')
    rig.hull(h.solid, np.vstack([m.octagon(1.86, 2.70), np.column_stack([0.42 * np.cos(t), 0.42 * np.sin(t), 0 * t + 5.0]), [(0, 0, 5.25)]]) + L, 'metal')
    low(h, F, -16, -5, 16, 42)
    halo(h, F(*cup))
    h.cup_ = F(*cup)
    h.guide = [h.tee, F(0, 5.6), F(0, 8.5, top + 0.1), F(0, 13.0, 1.9), F(0, 18.0, 0.7), F(1.5, 21.0), F(*cup)]
    sign_at(h, F, 2.7, 0.5, -0.15)
    h.fly = [F(4.6, 20.4, 1.3), F(6.4, 18, 4.0), F(5.4, 9, 3.6), F(0.6, -4.2, 2.3)]
    return h


# ── 2 環形山 ──
def h2(w):
    """一個接一個的隕石坑：衝過坑緣會飄起來。洞口在大坑中間的小山頂上"""
    h = Hole(w, '環形山', 4, TURF)
    F = Frame(-19.6, -43.0, B, 0.0)
    h.tee = F(0, 0)
    bowls = ((0.0, 6.5, 3.0, 0.95), (-3.6, 11.6, 3.0, 0.90), (0.9, 19.7, 5.5, 1.20))
    pu, pv, _, deep = bowls[2]
    cup = (pu, pv)

    def zf(u, v):
        z = np.zeros(np.broadcast(u, v).shape)
        for cu, cv, R, d in bowls:
            z = np.minimum(z, -d * np.clip(1 - (np.hypot(u - cu, v - cv) / R) ** 2, 0, 1) ** 2)
        r = np.hypot(u - pu, v - pv)
        z = z + 1.16 * np.clip(1 - (r / 2.10) ** 2, 0, 1) ** 2
        return np.where(r < 1.6, np.minimum(z, -0.34 + 0.05 * smooth(0.30, 0.66, r) + 9 * (r > 0.85)), z)
    a = h.strip(F.pts([(0, 1.1), (0, 3.7)]), 2.4, 'turf', left='rock', right='rock')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    neck = lambda p, q, r: LineString([p, q]).buffer(r, cap_style='flat')
    body = shapely.unary_union([*[Point(cu, cv).buffer(R, 24) for cu, cv, R, _ in bowls], neck(bowls[0][:2], bowls[1][:2], 1.15), neck(bowls[1][:2], bowls[2][:2], 1.25)])
    q = np.arange(16) * np.pi / 8
    dots = np.vstack([np.column_stack([pu + r * np.cos(q), pv + r * np.sin(q)]) for r in (0.45, 0.80, 1.15, 1.6)])
    h.patch(F.shape(body), F.height(zf), gates=[a.end], cup=tuple(F(*cup)[:2]), edge='rock', fillet=0.35, grid=0.42, dots=np.array([F(*p)[:2] for p in dots]))
    low(h, F, -14, -5, 14, 36)
    c = F(*cup, float(zf(pu, pv)))
    halo(h, c, 0.80)
    way = spline(np.array([(0, 3.7), (0, 6.5), (-1.8, 9.05), (-3.6, 11.6), (-2.1, 14.4), (-0.6, 17.1), cup], float), step=1.0)[:-1]
    h.guide = [h.tee, *[F(a_, b_, float(zf(np.array(a_), np.array(b_))) + 0.05) for a_, b_ in way], c]
    sign_at(h, F, 2.6, 0.6, -0.15)
    h.fly = [c + V(4.4, 3.8, 3.0), F(5.4, 13, 4.4), F(3.8, 4, 3.2), F(0.4, -4.0, 2.2)]
    return h


# ── 3 太陽能板 ──
RILLE = (-3.2, -30.0, 8.8, 5.6, 5.2)       # 裂谷：中心、東西半長、南北半寬、多深


def h3(w):
    """裂谷上三片太陽能板：放平的時候是橋，掀起來變成跳台"""
    h = Hole(w, '太陽能板', 3, TURF)
    F = Frame(-3.2, -43.0, B, 0.0)
    h.tee = F(0, 0)
    v0, l, gap, T, W = 7.6, 3.44, 0.06, 8.6, 0.86
    a = h.strip(F.pts([(0, 1.1), (0, 5.4)]), 2.4, 'turf', left='panel', right='panel')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    h.strip(F.pts([(0, 5.4), (0, v0)]), 2.4, 'wood', left='panel', right='panel', after=a, ground=False, look='gloss', tint=g_('#aab4c2'), under=('gloss', 0.14))
    v1 = v0 + gap + 3 * (l + gap)
    for i, p in enumerate((0.0, 0.86, 0.72)):
        far = i == 1                                # 中間那片的鉸鏈在另一頭：掀起來就擋住了
        o = F(0, v0 + gap + i * (l + gap) + (l if far else 0))
        s = lane.Solid()
        y0, y1 = (-l, 0) if far else (0, l)
        rig.cube(s, (-W, y0, -0.10), (W, y1, 0), 'wood', F.yaw, o)
        for e in (-1, 1):
            rig.cube(s, (e * W - 0.035, y0, 0), (e * W + 0.035, y1, 0.06), 'rail', F.yaw, o)
        show = join([m.cells(2 * W, l, 5, 9), *[m.box((e * W - 0.035, 0.0, -0.02), (e * W + 0.035, l, 0.06), 'gloss', g_(PALE), 0.02) for e in (-1, 1)], m.cone((-W + 0.05, 0.03, -0.06), (W - 0.05, 0.03, -0.06), 0.06, 0.06, ORANGE, 9)])
        show = show.turn(np.pi) if far else show
        h.movers.append(dict(kind='gate', axis=F.way(-1 if far else 1, 0), origin=o - Z * 0.05, amount=np.radians(31), period=T, phase=p, hold=0.27, solid=rig.pack(s), show=[F.put(show, *F.back(*o[:2])).on_vertices()], light=[o + F.way(0, -1.6 if far else 1.6) + Z * 0.8]))
        # 撐著它的架子，從谷底立上來
        w.add(m.truss(F(0, v0 + gap + i * (l + gap) + 0.35, -5.4), F(0, v0 + gap + i * (l + gap) + 0.12, -0.25), 0.62, 0.8, 0.045, WHITE).on_vertices())
        w.add(join([m.cone(F(e * 0.75, v0 + gap + i * (l + gap) + 0.05, -0.10), F(e * 0.25, v0 + gap + i * (l + gap) + 0.12, -0.75), 0.05, 0.05, STEEL, 7) for e in (-1, 1)]).on_vertices())
    # 對面的果嶺
    cup = (3.4, 26.6)
    e = h.strip(F.pts([(0, v1 + 0.03), (0, v1 + 2.0)]), 2.7, 'wood', left='panel', right='panel', ground=False, look='gloss', tint=g_('#aab4c2'), under=('gloss', 0.14))
    green = shapely.unary_union([rect(-1.35, v1 + 2.0, 1.35, 23.0), Point(1.5, 25.0).buffer(3.9, 24)])
    h.patch(F.shape(green), F.o[2], gates=[e.end], cup=tuple(F(*cup)[:2]), edge='panel', fillet=0.6)
    for (u, v, yaw, col) in ((-1.75, 25.2, 0.9, BLUE), (4.75, 24.6, -0.9, ORANGE)):       # 電池櫃
        w.add(F.put(battery(1.0, col), u, v, 0, yaw))
        rig.cube(h.solid, (-0.50, -0.22, -0.1), (0.50, 0.22, 0.82), 'rail', F.yaw + yaw, F(u, v))
    for k, (u, v) in enumerate(((0.95, 24.0), (2.95, 24.35))):       # 追著太陽轉的板子
        o = F(u, v)
        s = lane.Solid()
        rig.cube(s, (-0.86, -0.05, 0.06), (0.86, 0.05, 1.10), 'rail', 0, o)
        h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=(6.8, -6.8)[k], phase=0.25 * k, solid=rig.pack(s), show=[m.tracker().move(*o)], light=[o + Z * 0.7 + q for q in (V(0.9, 0, 0), V(-0.9, 0, 0), V(0, 0.9, 0), V(0, -0.9, 0))]))
        w.add(m.drum([(0, 0), (0.26, 0), (0.22, 0.05), (0, 0.05)], 18, STEEL).move(*o).on_vertices())
    # 後面立著的一整排：打太大力會撞上去
    back = F(1.5, 30.2)
    w.add(m.array(2, 1.8, 3.4, 2.0, 1.12).put(back, F.yaw))
    c_, s_ = np.cos(1.12), np.sin(1.12)
    q = np.array([(x, y * c_ - 0.16 * s_, 2.0 + y * s_ + 0.16 * c_) for y in (-1.7, 1.7) for x in (-3.9, 3.9)]) @ kit.rot(F.yaw).T + back
    h.solid.add(np.vstack([q, q + F.way(0, 0.12)]), [[0, 1, 3, 2], [5, 4, 6, 7]], 'metal')
    low(h, F, -14, -5, 16, 40)
    halo(h, F(*cup))
    h.guide = [h.tee, F(0, 5.4), F(0, v0 + 0.1, 0.05), F(0, v0 + 5.2, 0.35), F(0, v1, 0.1), F(0, v1 + 3.2), F(-0.3, 24.4), F(0.8, 26.2), F(*cup)]
    sign_at(h, F, 2.6, 0.6, -0.15)
    h.fly = [F(*cup, 0.3) + V(2.8, 3.0, 2.6), F(6.8, 19, 4.6), F(6.0, 9, 4.0), F(0.5, -4.2, 2.3)]
    return h


def battery(s=1.0, color=BLUE):
    """一櫃電池：側面有燈號、上面有把手"""
    g = [m.box((-0.5, -0.22, 0.03), (0.5, 0.22, 0.80), 'gloss', g_(WHITE), 0.04), m.box((-0.44, -0.235, 0.10), (0.44, -0.215, 0.34), 'gloss', g_(color), 0.008), m.box((-0.44, 0.215, 0.10), (0.44, 0.235, 0.34), 'gloss', g_(color), 0.008)]
    for k in range(5):
        for y in (-0.232, 0.232):
            g.append(m.box((-0.38 + k * 0.17, y - 0.006, 0.52), (-0.28 + k * 0.17, y + 0.006, 0.62), 'glow', (m.GREENISH if k < 4 else hexa('#ffb13a') * 1.6) * 0.8, 0.0))
    g += [m.cone((-0.3, 0, 0.88), (0.3, 0, 0.88), 0.025, 0.025, DARK, 7), *[m.cone((x, 0, 0.78), (x, 0, 0.88), 0.022, 0.022, DARK, 6) for x in (-0.3, 0.3)]]
    return join(g).scale(s).on_vertices()


# ── 4 月兔 ──
SLOT = 78                      # 月餅的缺口朝哪：0 是正對著來的方向，90 是左邊


def h4(w):
    """滾進發射台，月兔一槌敲下去，球就飛上小山丘；麻糬會黏住球，洞口在大月餅上面"""
    h = Hole(w, '月兔', 4, TURF)
    F = Frame(12.6, -43.0, B, 0.0)
    h.tee = F(0, 0)
    T = 5.6
    a = h.strip(F.pts([(0, 1.1), (0, 8.8)]), 2.4, 'turf', left='rock', right='rock')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    # 兩隻小兔子跳過來跳過去
    kid = kit.thin(m.rabbit(True, 0.36, ('#3f7fd0', '#f3bd3e')[0]), 0.30).turn(np.pi)
    kid2 = kit.thin(m.rabbit(True, 0.36, '#f3bd3e', 0.8), 0.30).turn(np.pi)
    for k, (v, part, way) in enumerate(((4.2, kid, 1), (6.9, kid2, -1))):
        us = np.linspace(-2.15, 2.15, 61)
        go = [F(way * u, v, 0.02 + 0.50 * abs(np.sin((u + 2.15) / 4.3 * np.pi * 4)) + 0.10 * (abs(u) > 1.3)) for u in us]
        back = [F(way * u, v + 0.75, 0.02 + 0.50 * abs(np.sin((u + 2.15) / 4.3 * np.pi * 4)) + 0.10 * (abs(u) > 1.3)) for u in us[::-1]]
        turn = lambda u, a0: [F(u + way * a0 * 0.375 * np.sin(q), v + 0.375 - a0 * way * 0 - 0.375 * np.cos(q) * a0, 0.12) for q in np.linspace(0.3, np.pi - 0.3, 6)]
        track = [*go, *turn(way * 2.15, 1), *back, *[F(-way * 2.15 - way * 0.375 * np.sin(q), v + 0.375 + 0.375 * np.cos(q), 0.12) for q in np.linspace(0.3, np.pi - 0.3, 6)]]
        s = lane.Solid()
        t = np.arange(10) * np.pi / 5
        rig.hull(s, np.vstack([np.column_stack([0.17 * np.cos(t), 0.17 * np.sin(t), 0 * t]), np.column_stack([0.17 * np.cos(t), 0.17 * np.sin(t), 0 * t + 0.42]), [(0, 0, 0.6)]]), 'rail')
        h.movers.append(dict(kind='track', origin=(0, 0, 0), track=np.array(track), period=9.0, phase=0.45 * k, solid=rig.pack(s), show=[part], light=[F(0, v, 0.5)]))
    # 漏斗、發射台
    vt = 12.1
    fun = Polygon([(-1.2, 8.8), (1.2, 8.8), (2.2, 9.9), (2.2, 10.8), (0.78, 11.38), (0.78, vt - 0.62), (-0.78, vt - 0.62), (-0.78, 11.38), (-2.2, 10.8), (-2.2, 9.9)])
    h.patch(F.shape(fun), F.o[2], gates=[a.end], edge=lambda x, y: 'sill' if F.back(x, y)[1] > vt - 0.64 else 'rock', fillet=0)
    dish = lambda u, v: -0.16 - 0.10 * (1 - smooth(0.0, 0.62, np.hypot(u, v - vt)))
    h.patch(F.shape(rect(-0.78, vt - 0.62, 0.78, vt + 0.62)), F.height(dish), 'wood', edge=lambda x, y: 'bare' if F.back(x, y)[1] < vt - 0.60 else 'wall', fillet=0, grid=0.3, ground=False, look='gloss', tint=g_(ORANGE))
    S = F(0, vt)
    w.add(F.put(join([*[m.box((s * 0.78 if s > 0 else -0.90, -0.62, -0.3), (0.90 if s > 0 else s * 0.78, 0.74, 0.50), 'gloss', g_(WHITE), 0.03) for s in (-1, 1)], m.box((-0.78, 0.62, -0.3), (0.78, 0.74, 0.50), 'gloss', g_(WHITE), 0.03),
                      *[m.box((s * 0.905 - 0.004, -0.5, 0.18), (s * 0.905 + 0.004, 0.62, 0.30), 'gloss', g_(RED), 0.0) for s in (-1, 1)], *[m.cone((s * 0.84, -0.56, 0.48), (s * 0.84, -0.56, 0.95), 0.03, 0.03, PALE, 7) for s in (-1, 1)], *[m.orb((s * 0.84, -0.56, 1.0), 0.075, CYAN, 'glow', 1) for s in (-1, 1)]]).on_vertices(), 0, vt))
    ph, h_ = 0.0, 0.36                                # 槌子：舉起來、停一下、敲下去
    strike = 0.5 + (0.5 - h_) * 0.62
    sc = 1.30
    R = F(0, 16.35)
    w.add(F.put(m.rabbit(False, sc), 0, 16.35))
    rig.hull(h.solid, np.vstack([np.column_stack([0.62 * np.cos(t), 0.60 * np.sin(t), 0 * t + z]) * [k, k, 1] for z, k in ((-0.1, 1), (1.0, 0.95), (2.1, 0.75))]) + R, 'rail')
    sh = R + Z * m.SHOULDER[2] * sc + F.way(0, m.SHOULDER[1] * sc)
    arms = m.swing_arms(1.05).scale(sc).turn(np.radians(24), 0)
    s = lane.Solid()
    rig.cube(s, sh - 0.05, sh + 0.05, 'rail')
    h.movers.append(dict(kind='gate', axis=F.way(1, 0), origin=sh, amount=np.radians(-82), period=T, phase=ph, hold=h_, solid=rig.pack(s), show=[arms.put(sh, F.yaw)], light=[sh + F.way(e, -0.9) + Z * 0.5 for e in (-1.0, 1.0)]))
    # 風箱：一敲就扁，氣從管子衝到發射台
    bell = F(0, 14.42)
    prof = [(0.0, 0.0), (0.46, 0.0)]
    for k in range(4):
        prof += [(0.52, 0.05 + k * 0.13), (0.42, 0.115 + k * 0.13)]
    prof += [(0.50, 0.56), (0.50, 0.64), (0.0, 0.66)]
    s = lane.Solid()
    h_b = 0.44
    rig.cube(s, bell + V(-0.3, -0.3, -0.7), bell + V(0.3, 0.3, 0.45), 'rail')
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=bell, **{'from': (0, 0, 0)}, to=(0, 0, -0.34), period=T, phase=ph - 0.5 - (0.5 - h_) * 0.45, hold=h_b, solid=rig.pack(s), show=[lathe(prof, 26, 'gloss', g_(RED), 50).move(*bell).on_vertices()], light=[bell + Z * 1.0]))
    w.add(lathe([(0.0, 0.0), (0.66, 0.0), (0.66, 0.10), (0.58, 0.14), (0.55, 0.14), (0.55, 0.02)], 26, 'gloss', g_(STEEL)).move(*(bell - Z * 0.02)).on_vertices())
    w.add(tube(spline(np.array([F(0.50, 14.40, 0.02), F(1.15, 13.9, 0.03), F(1.25, 13.0, 0.03), F(0.92, 12.5, 0.02)])), 0.10, 9, 'gloss', g_(COAL), caps='gloss').on_vertices())
    G = 1.75
    vx, vz = 4.15, 6.35
    h.zones.append(dict(kind='carry', shape='box', at=S + Z * 0.10, half=(0.74, 0.58, 0.42), yaw=F.yaw, path=[S - Z * 0.13, S + Z * 0.22 + F.way(0, 0.12)], speed=5.0, wait=0.0, exit=tuple(F.way(0, vx, vz)), period=T, phase=ph - strike, duty=0.05))
    w.marks.append(dict(kind='beat', at=bell, beat=['pound', T, float(np.mod(ph - strike, 1.0)), 0.8]))
    # 山丘上：一灘麻糬、草地、大月餅
    mv = 24.0
    top_ = shapely.unary_union([Point(0, mv).buffer(3.1, 20), rect(-1.8, mv, 2.8, 28.0), Point(2.9, 30.4).buffer(3.8, 24), Point(-0.9, 29.6).buffer(2.3, 20)])
    goo = shapely.unary_union([Point(0, mv - 0.1).buffer(1.75, 16), Point(1.0, mv + 1.0).buffer(0.95, 12), Point(-1.1, mv + 0.9).buffer(0.8, 12), Point(0.8, mv - 1.3).buffer(0.8, 12)]).simplify(0.02)
    cake, CR, up_ = (3.1, 30.6), 2.25, 0.40
    base = Point(*cake).buffer(CR, 30)
    cut = shapely.affinity.rotate(rect(cake[0] - 0.53, cake[1] - CR - 1, cake[0] + 0.53, cake[1] - 0.75), -SLOT, origin=cake)
    d_ = np.array([-np.sin(np.radians(SLOT)), -np.cos(np.radians(SLOT))])
    foot, head = np.array(cake) + d_ * (CR + 0.35), np.array(cake) + d_ * 0.95
    rp = h.strip([F(*foot, G), F(*(foot * 0.5 + head * 0.5), G + up_ * 0.55), F(*head, G + up_)], 1.00, 'stone', left='bare', right='bare', ground=False, look='clay', tint=coat('#e8b56a', 'clay'))
    h.patch(F.shape(top_), F.o[2] + G, holes=[F.shape(goo)], edge='rock', hole_edge='bare', fillet=0.3)
    h.patch(F.shape(goo), F.o[2] + G, 'deep', edge='bare', fillet=0, look='gloss', tint=g_('#fbf4e6'))
    h.patch(F.shape(base.difference(cut)), F.o[2] + G + up_, 'stone', gates=[rp.end], cup=tuple(F(cake[0] + 1.15, cake[1] + 0.35)[:2]), edge=lambda x, y: 'crust' if np.hypot(*(np.array(F.back(x, y)) - cake)) > CR - 0.06 else 'paste', fillet=0, look='clay', tint=coat('#efb565', 'clay'), clear=0.02)
    return finish4(w, h, F, G, up_, cake, CR, cut, mv)


def finish4(w, h, F, G, up_, cake, CR, cut, mv):
    side = m.mooncake(CR, up_)
    q = F.put(side, *cake, G)
    away = shapely.contains_xy(F.shape(cut.buffer(0.02)), q.p[:, 0], q.p[:, 1])
    q.only(~away[q.f].all(1))
    w.add(q.on_vertices())
    for s_ in m.crust(CR):
        s_ = translate(s_, *cake).difference(cut.buffer(0.05))
        h.show.append(film(lay(F.shape(s_), F.o[2] + G + up_, '#b96a26', 0.004, 'clay')))
    for (u, v, r) in ((-2.2, mv + 1.9, 0.42), (2.0, mv - 1.7, 0.36), (-2.3, mv - 1.2, 0.30)):
        o = F(u, v, G)
        w.add(m.mochi(r, int(u * 10)).move(*(o - Z * 0.03)).on_vertices())
        h.round_solid(o, r * 0.96, r * 0.52, 'deep', 14, r * 0.5)
    for (du, dv, r) in ((0.05, 0.62, 0.36), (0.45, -0.95, 0.36)):             # 鹹蛋黃
        o = F(cake[0] + du, cake[1] + dv, G + up_)
        w.add(m.orb(o - Z * 0.06, (r, r, r * 0.92), g_('#ee8a1c'), 'gloss', 2).on_vertices())
        h.round_solid(o, r * 0.98, r * 0.55, 'curb', 16, r * 0.45)
    w.add(F.put(m.mortar(0.62, 0.60), 1.0, 27.0, G - 0.05)), h.round_solid(F(1.0, 27.0, G), 0.62, 0.8, 'curb', 18)
    low(h, F, -14, -5, 16, 46)
    cup = F(cake[0] + 1.15, cake[1] + 0.35, G + up_)
    halo(h, cup, 0.85)
    d_ = np.array([-np.sin(np.radians(SLOT)), -np.cos(np.radians(SLOT))])
    h.guide = [h.tee, F(0, 8.6), F(0, 12.1, -0.1), F(0, 13.6, 2.4), F(0, 18.2, 4.8), F(0, mv - 0.2, G + 0.1), F(-0.9, 27.6, G), F(*(np.array(cake) + d_ * (CR + 1.5)), G), F(*(np.array(cake) + d_ * 0.8), G + up_), cup]
    sign_at(h, F, 2.6, 0.6, -0.15)
    h.fly = [cup + V(2.6, 3.4, 2.2), F(6.8, 22, 5.0), F(6.0, 12, 4.0), F(0.5, -4.2, 2.2)]
    return h


def crust_rim(hole, path, out, up, ring, high=0.09, thick=0.14):
    """月餅上緣烤得鼓起來的一圈"""
    hole.curb_solid(path, out, up, ring, high, thick, 0.4, 'curb')
    hole.show.append(tube(path + out * 0.06 + up * 0.01, 0.085, 8, 'clay', coat('#c97a30', 'clay'), caps='clay').on_vertices())


# ── 5 氣密艙 ──
def h5(w):
    """兩道門不會同時開。滾進去等第二道門打開，艙裡的空氣會把球吹出去"""
    h = Hole(w, '氣密艙', 4, TURF)
    F = Frame(30.5, -43.0, B, 0.0)
    h.tee = F(0, 0)
    T, ho = 9.0, 0.34
    va, vb, end = 7.7, 12.6, 14.0
    a = h.strip(F.pts([(0, 1.1), (0, 6.2)]), 2.3, 'turf', left='panel', right='panel')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    hall = h.strip(F.pts([(0, 6.2), (0, 7.0), (0, end)]), ((0, 2.3), (0.06, 2.66), (1, 2.66)), 'stone', left='hull', right='hull', after=a, ground=False, look='gloss', tint=g_('#9fb0c4'), under=('gloss', 0.2))
    w.add(F.put(m.tunnel(end - 6.3, 7), 0, 6.3))
    for k, (v, ph) in enumerate(((va, 0.0), (vb, 0.5))):
        w.add(F.put(m.bulkhead((ORANGE, BLUE)[k]), 0, v))
        for s in (-1, 1):
            x = sorted((s * m.DOOR[0], s * 1.9))
            rig.cube(h.solid, (x[0], -0.20, -0.1), (x[1], 0.20, 1.9), 'rail', F.yaw, F(0, v))
            q = lane.Solid()
            y = sorted((0.0, s * (m.DOOR[0] + 0.03)))
            rig.cube(q, (y[0], -0.055, 0.02), (y[1], 0.055, 1.44), 'metal', F.yaw, F(0, v))
            h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=F(0, v), **{'from': (0, 0, 0)}, to=tuple(F.way(s * 0.80, 0)), period=T, phase=ph, hold=ho, solid=rig.pack(q), show=[F.put(m.door_leaf(s, (ORANGE, BLUE)[k]), 0, v)], light=[F(0, v - 0.6, 0.8), F(0, v + 0.6, 0.8)]))
        rig.cube(h.solid, (-1.5, -0.20, 1.46), (1.5, 0.20, 2.0), 'rail', F.yaw, F(0, v))
        w.marks.append(dict(kind='beat', at=F(0, v, 0.8), beat=['airlock', T, float(np.mod(ph, 1.0)), 0.7]))
    # 門一開，空氣往外衝
    h.zones.append(dict(kind='push', shape='box', at=F(0, (va + vb) / 2 + 1.4, 0.6), half=(1.3, (vb - va) / 2 + 1.1, 0.75), yaw=F.yaw, push=tuple(F.way(0, 5.6)), limit=5.4, period=T, phase=float(np.mod(0.5 - 0.045, 1.0)), duty=0.21))
    for u in (-0.7, 0.0, 0.7):
        rig.puff(w, F(u, vb - 1.6, 0.35), 'Puff', tuple(F.way(0, 5.0)), (0.3, 0.6, 0.25), 0.4, 0.5, 0.9, ('#dfeaf5',), 1.0, 0.22, 0.0, 14.0, (T, float(np.mod(0.5 - 0.045, 1.0)), 0.20))
    # 外面：貨艙把路分成兩邊，左邊直通洞口，右邊是一坑月塵
    cup = (-3.75, 16.9)
    yard = Polygon([(-1.33, end), (1.33, end), (4.3, 17.4), (4.3, 22.6), (3.2, 23.8), (-4.2, 23.8), (-5.3, 22.7), (-5.3, 15.6), (-4.6, 14.9), (-1.33, 14.9)])
    dust = shapely.union(Point(2.6, 21.0).buffer(1.35, 16), Point(1.6, 22.0).buffer(0.95, 12)).simplify(0.02)
    h.patch(F.shape(yard), F.o[2], gates=[hall.end], cup=tuple(F(*cup)[:2]), edge='panel', fillet=0, holes=[F.shape(dust)], hole_edge='bare')
    h.patch(F.shape(dust), F.height(lambda u, v: -0.10 * smooth(0, 0.7, shapely.distance(shapely.points(u, v), dust.exterior))), 'deep', edge='bare', fillet=0, look='plaster', tint=GREY * 0.62, grid=0.4)
    for v, c, q in ((16.35, BLUE, 0.0), (19.15, RED, 0.03)):
        w.add(F.put(m.cargo(2.72, 0.86, 1.05, c), -1.86, v, 0, np.pi / 2 + q))
        rig.cube(h.solid, (-1.37, -0.45, -0.1), (1.37, 0.45, 1.05), 'rail', F.yaw + np.pi / 2 + q, F(-1.86, v))
    w.add(F.put(m.tank(0.36, 1.1, ORANGE), -3.6, 19.3, 0, 0.35))
    rig.cube(h.solid, (-0.72, -0.36, -0.1), (0.72, 0.36, 0.85), 'rail', F.yaw + 0.35, F(-3.6, 19.3))
    w.add(F.put(m.crate(0.85, WHITE, 3), 0.75, 18.6, 0, 0.4))
    rig.cube(h.solid, (-0.44, -0.44, -0.1), (0.44, 0.44, 0.85), 'rail', F.yaw + 0.4, F(0.75, 18.6))
    low(h, F, -14, -5, 14, 36)
    halo(h, F(*cup))
    h.guide = [h.tee, F(0, 6.2), F(0, va), F(0, vb), F(-0.4, end + 0.5), F(-0.6, 19.6), F(-1.8, 21.9), F(-4.4, 21.4), F(-4.6, 19.2), F(*cup)]
    sign_at(h, F, 2.6, 0.6, -0.15)
    h.fly = [F(*cup, 0.3) + V(-1.2, 5.6, 3.4), F(-7.6, 18, 4.6), F(-4.6, 7, 3.4), F(-0.4, -4.2, 2.2)]
    return h


# ── 6 衛星天線 ──
def focus(f, R, e=0.66, n=60):
    """天線碗的曲線：從正前方直直打過來的球，不管打在哪裡，彈回來都會經過焦點（球撞牆會少掉一些力，所以不是真的拋物線）。
    回傳 [(離中心多遠, 往前凹多少)]，焦點在碗底前面 `f`"""
    u = np.linspace(0, R, n + 1)
    y = np.zeros(n + 1)
    d = np.array([0.0, 1.0])

    def off(k, x, y_):
        q = np.hypot(k, 1)
        nn = np.array([k, -1]) / q                # 朝裡面的法線
        into = -d @ nn
        flat = d + nn * into
        l = np.linalg.norm(flat)
        out = (flat * (1 - min(1.0, 0.09 * into / l)) if l > 1e-9 else flat) + nn * into * e
        to = np.array([-x, -f - y_])
        return out[0] * to[1] - out[1] * to[0]
    for i in range(1, n + 1):
        x, y_ = u[i], y[i - 1]
        lo, hi = -3.0, 0.0
        for _ in range(50):
            k = (lo + hi) / 2
            lo, hi = (k, hi) if off(k, x, y_) * off(-3.0, x, y_) > 0 else (lo, k)
        y[i] = y[i - 1] + (lo + hi) / 2 * (u[i] - u[i - 1])
    return np.column_stack([u, y])


def h6(w):
    """直直打過去，大天線會把球彈回正中間的洞口；洞口前面有控制台擋著，不能直接打"""
    h = Hole(w, '衛星天線', 4, TURF)
    F = Frame(35.5, -11.0, B, 0.0)
    h.tee = F(0, 0)
    f_, R, top = 4.3, 4.9, 24.6
    curve = focus(f_, R)
    cup = (0.0, top - f_)
    rim = top + curve[-1, 1]
    a = h.strip(F.pts([(0, 1.1), (0, 6.0)]), 2.4, 'turf', left='panel', right='panel')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    arc = [(-u, top + y) for u, y in curve[::-3]] + [(u, top + y) for u, y in curve[3::3]]
    shape = Polygon([(-1.2, 6.0), (1.2, 6.0), (R, 9.6), (R, rim), *arc[::-1][1:-1], (-R, rim), (-R, 9.6)])
    dots = np.array([F(cup[0] + r * np.cos(q), cup[1] + r * np.sin(q))[:2] for r in (0.45, 0.70, 0.95, 1.18) for q in np.arange(18) * np.pi / 9])
    h.patch(F.shape(shape), F.height(lambda u, v: 0.17 * (1 - smooth(0.42, 1.14, np.hypot(u - cup[0], v - cup[1])))), gates=[a.end], cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'bare' if F.back(x, y)[1] > rim + 0.02 else 'panel', fillet=0, dots=dots)
    dish = m.big_dish([(max(u, 0.01), y) for u, y in curve[::4]], 36)
    w.add(F.put(dish, 0, top, 0.02))
    # 碰撞：跟看得到的碗一樣的面
    c, q = curve[::3], np.linspace(0, np.pi, 33)
    g = np.stack([np.column_stack([np.full(33, u) * np.cos(q), np.full(33, top + y), u * np.sin(q) + 0.1 * (u > 0) - 0.12 * ((q < 0.01) | (q > np.pi - 0.01))]) for u, y in c])
    g = np.array([F(*p) for p in g.reshape(-1, 3)]).reshape(g.shape)
    i, j = (k.ravel() for k in np.meshgrid(np.arange(len(c) - 1), np.arange(32), indexing='ij'))
    faces = np.column_stack([i * 33 + j, i * 33 + j + 1, (i + 1) * 33 + j + 1, (i + 1) * 33 + j])
    n = np.cross(g.reshape(-1, 3)[faces[:, 2]] - g.reshape(-1, 3)[faces[:, 3]], g.reshape(-1, 3)[faces[:, 1]] - g.reshape(-1, 3)[faces[:, 3]])
    front = (n @ F.way(0, 1)).sum() < 0
    h.solid.add(g.reshape(-1, 3), faces if not front else faces[:, ::-1], 'metal')
    h.solid.add(g.reshape(-1, 3) + F.way(0, 0.14), faces if front else faces[:, ::-1], 'metal')
    # 接收器：三根桿子架在洞口正上方
    o = F(cup[0], cup[1], 2.1)
    for k in (0.62, np.pi / 2, np.pi - 0.62):
        u = R * 0.80
        y = np.interp(u, curve[:, 0], curve[:, 1])
        w.add(m.cone(F(u * np.cos(k), top + y - 0.03, u * np.sin(k) + 0.05), o, 0.055, 0.045, PALE, 8).on_vertices())
    w.add(join([m.cone((0, 0.34, 0), (0, -0.30, 0), 0.34, 0.20, WHITE, 20), m.cone((0, -0.30, 0), (0, -0.62, 0), 0.17, 0.17, ORANGE, 16), m.orb((0, 0.33, 0), (0.28, 0.04, 0.28), CYAN * 0.8, 'glow', 1)]).turn(F.yaw).move(*o).on_vertices())
    # 控制台
    w.add(F.put(console(), 0, cup[1] - 2.25))
    for i in range(5):
        q = np.linspace(0, 2 * np.pi, 49)[:-1]
        s = lane.Solid()
        rig.cube(s, (-0.13, -0.47, 0.06), (0.13, 0.47, 0.42), 'rail')
        h.movers.append(dict(kind='track', origin=(0, 0, 0), track=np.array([F(cup[0] + 1.42 * np.cos(x), cup[1] + 1.42 * np.sin(x)) for x in q]), period=7.0, phase=i / 5, solid=rig.pack(s), show=[m.satellite()], light=[F(cup[0] + 1.4 * x, cup[1] + 1.4 * y, 0.7) for x, y in ((1, 0), (0, 1), (-1, 0), (0, -1))]))
    t = np.linspace(-1, 1, 9)
    ring = np.vstack([np.column_stack([1.02 * t, cup[1] - 2.46 + 0.20 * t * t]), np.column_stack([1.02 * t[::-1], cup[1] - 1.92 + 0.20 * t * t])])
    rig.prism(h.solid, np.array([F(*p) for p in ring]), F.o[2] - 0.1, F.o[2] + 1.0, 'rail')
    # 兩座會轉的小雷達
    for k, (u, v, per) in enumerate(((-2.75, 13.2, 6.2), (2.75, 13.2, -6.2))):
        o = F(u, v)
        s = lane.Solid()
        rig.cube(s, (-1.45, -0.08, 0.05), (1.45, 0.08, 0.30), 'rail', 0, o)
        arm = [m.box((-1.45, -0.075, 0.07), (1.45, 0.075, 0.27), 'gloss', g_(WHITE), 0.03), *[m.box((e * 1.2 - 0.14, -0.08, 0.065), (e * 1.2 + 0.14, 0.08, 0.275), 'gloss', g_(ORANGE), 0.02) for e in (-1, 1)], m.reflector(0.62, 0.40).turn(1.05, 0).move(0, -0.05, 0.98), m.cone((0, 0, 0.2), (0, 0, 0.95), 0.07, 0.05, STEEL, 9)]
        h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=per, phase=0.25 * k, solid=rig.pack(s), show=[join(arm).move(*o).on_vertices()], light=[o + Z * 0.8 + V(1, 0, 0), o + Z * 0.8 - V(1, 0, 0)]))
        w.add(m.drum([(0, 0), (0.40, 0), (0.36, 0.05), (0, 0.05)], 20, STEEL).move(*o).on_vertices())
        h.round_solid(o, 0.16, 0.9, 'rail', 12)
    low(h, F, -14, -5, 14, 38)
    halo(h, F(*cup, 0.17), 0.90)
    h.guide = [h.tee, F(0, 6.0), F(1.2, 13.0), F(2.2, 18.5), F(2.3, float(top + np.interp(2.3, curve[:, 0], curve[:, 1])) - 0.15), F(*cup, 0.17)]
    sign_at(h, F, 2.7, 0.5, -0.15)
    h.fly = [F(0, cup[1] - 3.6, 2.6), F(-7.4, 15, 4.6), F(-5.0, 5, 3.4), F(-0.4, -4.2, 2.2)]
    return h


def console():
    """弧形的控制台：朝 -y 的那面一排螢幕"""
    t = np.linspace(-1, 1, 9)
    y = 0.20 * t * t
    P = []
    prof = [(-0.26, 0.0), (-0.26, 0.62), (0.02, 0.92), (0.27, 0.92), (0.27, 0.0)]
    grid = np.stack([np.column_stack([1.0 * t, y + a, np.full(9, z)]) for a, z in prof])
    s = surface(grid, 'gloss', tint=g_(WHITE))
    if (s.n * (s.p - [0, 0.1, 0.4])).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    P.append(kit.mesh(s.p, s.f, 'gloss', 35, g_(WHITE)))
    for e in (0, 8):
        c = grid[:, e]
        P.append(kit.mesh(c, [[0, 1, 2], [0, 2, 3], [0, 3, 4]] if e else [[2, 1, 0], [3, 2, 0], [4, 3, 0]], 'gloss', 30, g_(PALE)))
    for k in range(4):
        x0, x1 = -0.86 + k * 0.44, -0.86 + k * 0.44 + 0.38
        q = lambda x, a, z: (x, 0.20 * x * x + a, z)
        d = 0.012
        P.append(m.quads([[q(x0, -0.18 - d, 0.70), q(x1, -0.18 - d, 0.70), q(x1, -0.03 - d, 0.86), q(x0, -0.03 - d, 0.86)]], (CYAN, m.GREENISH, CYAN, m.WARM)[k] * 0.6, 'glow'))
        P.append(m.quads([[q(x0, -0.262, 0.14), q(x1, -0.262, 0.14), q(x1, -0.262, 0.46), q(x0, -0.262, 0.46)]], g_((ORANGE, PALE)[k % 2])))
    return join(P).on_vertices()


# ── 7 溫室 ──
def h7(w):
    """溫室裡的重力跟地球一樣。躲過澆水機器人，在兩片大葉子上連跳兩下，上到二樓；或是用力衝進豌豆莢"""
    h = Hole(w, '溫室', 5, LAWN)
    F = Frame(9.5, -6.5, B, 0.0)
    h.tee = F(0, 0)
    C, R, H = 15.0, 8.2, 2.5
    a = h.strip(F.pts([(0, 1.1), (0, 8.9)]), 2.3, 'turf', left='panel', right='panel')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    (u1, v1, r1), (u2, v2, r2) = (0.0, 12.5, 1.3), (0.0, 16.05, 1.3)
    k1, k2 = 0.16, 1.25
    leaf_ = lambda u, v, r: 0.03 * r * np.clip(np.hypot(u, v) / r, 0, 1) ** 5

    def zf(u, v):
        r = np.hypot(u - u1, v - v1)
        return (k1 + 0.03 * r1) * (1 - smooth(r1 + 0.05, r1 + 1.10, r))
    # 豌豆莢：從右邊繞上二樓的管子，上面開一條縫
    go, mouth = unit(V(0.68, 0.73)), V(3.3, 10.7)
    way = [(*mouth, 0.0), (3.85, 11.29, 0.03), (4.70, 12.4, 0.34), (5.28, 13.7, 0.98), (5.50, 15.0, 1.62), (5.52, 16.3, 2.20), (5.52, 17.05, 2.45), (5.52, 17.6, H)]

    def husk(a_, t):
        shut = float(smooth(0.03, 0.26, t) * (1 - smooth(0.86, 0.985, t)))
        q, l = 0.16 + 2.42 * shut, 0.70 + 0.14 * float(1 - smooth(0.0, 0.2, t)) + 0.62 * shut
        x = np.linspace(-1, 1, 17) * q
        return l / q * np.sin(x), l / q * (1 - np.cos(x))
    pea = h.strip(F.pts(way), 1.66, 'metal', section=husk, look='gloss', tint=g_('#a8d85f'), left='vine', right='vine', ground=False, square=True)
    shell = backing(h, pea.rings, '#7dbb46')
    h.solid.add(shell.p, shell.f, 'rail')
    for k in (0.42, 0.62, 0.82):
        q = pea.rings[int(k * (len(pea.rings) - 1))][8]
        w.add(tube(spline(np.array([V(q[0], q[1], F.o[2] - B - 0.1), V(q[0] + 0.12, q[1] - 0.05, (F.o[2] + q[2]) / 2), q - Z * 0.04]), 8), np.linspace(0.11, 0.07, 8), 9, 'leaf', coat('#5f9a35', 'leaf'), caps='leaf').on_vertices())
    outer = Point(0, C).buffer(6.9, 32)
    lawn = outer.intersection(rect(-9, 8.9, 9, 17.5)).difference(Polygon([mouth[:2] + V(0.73, -0.68)[:2] * 6, mouth[:2] - V(0.73, -0.68)[:2] * 0.86, (2.68, 18), (12, 18)]))
    seat = Point(u1, v1).buffer(r1 - 0.04, 24)
    h.patch(F.shape(lawn), F.height(zf), gates=[a.end, pea.start], edge=lambda x, y: 'bare' if F.back(x, y)[1] > 17.46 else 'panel', holes=[F.shape(seat)], hole_edge='bare', fillet=0, grid=0.4)
    for (u, v, r, z) in ((u1, v1, r1, k1), (u2, v2, r2, k2)):
        h.patch(F.shape(Point(u, v).buffer(r, 24)), F.height(lambda x, y, u=u, v=v, r=r, z=z: z + leaf_(x - u, y - v, r)), 'spring', edge='bare', fillet=0, grid=0.35, ground=False, look='none')
        w.add(F.put(m.leafpad(r, int(v), rise=0.03).on_vertices(), u, v, z))
        if z > 1:
            w.add(*[F.put(m.leaf(0.8, 0.22, ('#4f9e45', '#6cb84c')[d % 2], 0.5).turn(d * 1.257 + v).on_vertices(), u, v, z - 0.17) for d in range(5)])
    # 第二片葉子的底面和莖
    t = np.arange(24) * np.pi / 12
    ring = np.array([F(u2 + r2 * np.cos(q), v2 + r2 * np.sin(q), k2 + 0.05) for q in t])
    h.solid.add(np.vstack([ring, F(u2, v2, k2 - 0.05)]), [[(i + 1) % 24, i, 24] for i in range(24)], 'rail')
    h.round_solid(F(u2, v2), 0.14, k2 - 0.06, 'rail', 12)
    w.add(tube(spline(np.array([F(u2 + 0.10, v2 + 0.05, -0.1), F(u2 - 0.08, v2 + 0.02, 0.45), F(u2 + 0.04, v2, 0.9), F(u2, v2, k2 - 0.02)]), 12), np.linspace(0.13, 0.085, 12), 10, 'leaf', coat('#6aa544', 'leaf'), caps='leaf').on_vertices())
    # 機器人
    o = F(0, 9.72)
    s = lane.Solid()
    rig.cube(s, (-0.38, -0.36, 0.0), (0.38, 0.36, 0.90), 'rail', F.yaw, o)
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': tuple(F.way(-1.45, 0))}, to=tuple(F.way(1.45, 0)), period=5.2, phase=0.0, hold=0.06, solid=rig.pack(s), show=[m.gardener().turn(F.yaw).move(*o)], light=[o + Z * 1.2]))
    # 二樓
    cup = (-3.5, 20.0)
    deck = Point(0, C).buffer(7.25, 40).intersection(rect(-6.35, 17.6, 6.35, 30))
    h.patch(F.shape(deck), F.o[2] + H, gates=[pea.end], cup=tuple(F(*cup)[:2]), edge=lambda x, y: 'sill' if F.back(x, y)[1] < 17.64 else 'fence', ground=False, fillet=0)
    w.add(F.put(m.growwall(13.0, H - 0.10, 7), 0, 17.52))
    rig.cube(h.solid, (-6.6, 17.52, -0.2), (6.6, 17.66, H - 0.06), 'rail', F.yaw, F(0, 0))
    for (u, v, yaw, l) in ((-1.25, 19.55, 0.45, 1.7), (2.6, 20.4, -0.35, 1.7)):
        w.add(F.put(m.planter(l, 0.56, 0.46, int(v * 10)), u, v, H, yaw))
        rig.cube(h.solid, (-l / 2, -0.28, -0.1), (l / 2, 0.28, 0.46), 'rail', F.yaw + yaw, F(u, v, H))
    w.add(F.put(m.dome(R, 2, [(-np.pi / 2, 2.0, 2.4)]), 0, C, -0.25))
    h.dome = (F(0, C), R)
    h.guide = [h.tee, F(0, 8.2), F(*mouth[:2]), *[F(*q) for q in way[2:]], F(4.6, 19.4, H), F(2.2, 21.4, H), F(-1.6, 21.2, H), F(*cup, H)]
    sign_at(h, F, 2.6, 0.6, -0.15)
    h.fly = [F(*cup, H + 0.3) + V(2.8, -1.6, 2.2), F(-4.6, 12, 4.4), F(-3.0, 7.5, 2.4), F(0.3, -4.2, 2.0)]
    return h


# ── 8 電磁砲 ──
def h8(w):
    """圓盤上的洞轉到底下的時候把球送進去，一圈一圈的線圈會把它加速，射到對面山坡的靶上"""
    h = Hole(w, '電磁砲', 5, TURF)
    F = Frame(-6.0, -4.0, B, np.pi / 2)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.3)]), 2.4, 'turf', left='panel', right='panel')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    W, vd = 0.92, 5.7
    k = 0.364                                       # 砲管的坡度（20 度）
    v3_, z3 = 15.8, 0.40 + (15.8 - 8.7) * k
    path = [(0, 4.7), (0, 6.6), (0, 7.5, 0.07), (0, 8.7, 0.40), (0, 11.0, 0.40 + 2.3 * k), (0, v3_, z3)]
    sec = lambda a_, t: gutter_section(a_, 0.02 + 0.30 * float(smooth(0.0, 0.05, t)), 0.42, 5)
    gun = h.strip(F.pts(path), ((0, 1.0), (0.06, W), (1, W)), 'metal', section=sec, look='gloss', tint=g_('#5b6472'), left='rail_', right='rail_', ground=False, under=('gloss', 0.08))
    fun = Polygon([(-1.2, 3.3), (1.2, 3.3), (0.50, 4.7), (-0.50, 4.7)])
    h.patch(F.shape(fun), F.o[2], gates=[a.end, gun.start], edge='fence', fillet=0)
    g = gun.rings.mean(1)
    zg = lambda v: float(np.interp(v, F.back(g[:, 0], g[:, 1])[1], g[:, 2] - F.o[2]))
    # 旋轉的彈膛
    zc = m.BORE[1] + m.BORE[2] - 0.02
    o = F(0, vd, zc)
    disc = m.revolver(4).turn(F.yaw)
    s = lane.Solid()
    s.add(disc.p + o, disc.f, 'stone')
    h.movers.append(dict(kind='spin', axis=F.way(0, 1), origin=o, period=10.0, phase=0.0, solid=rig.pack(s), show=[disc.move(*o)], light=[o + F.way(0.0, -0.8), o + F.way(0, 0.8)]))
    w.add(F.put(m.coil(1.12, 0.44, CYAN), 0, vd, zc))
    for e in (-1, 1):
        w.add(F.put(m.box((min(e * 1.05, e * 1.62), -0.42, -0.3), (max(e * 1.05, e * 1.62), 0.42, 0.75), 'gloss', g_(PALE), 0.06).on_vertices(), 0, vd))
        rig.cube(h.solid, (min(e * 0.52, e * 1.62), -0.42, -0.3), (max(e * 0.52, e * 1.62), -0.16, 0.75), 'rail', F.yaw, F(0, vd))
        rig.cube(h.solid, (min(e * 0.52, e * 1.62), 0.16, -0.3), (max(e * 0.52, e * 1.62), 0.42, 0.75), 'rail', F.yaw, F(0, vd))
    # 線圈和架子
    at = np.linspace(7.5, 15.3, 7)
    for i, v in enumerate(at):
        w.add(F.put(m.coil(0.66, 0.26, CYAN).turn(np.arctan(k * smooth(6.8, 8.7, v)), 0), 0, v, zg(v) + 0.22))
        w.marks.append(dict(kind='coil', at=F(0, v, zg(v) + 0.2), size=2 * i))
    w.marks += [dict(kind='zap', at=F(0, v3_ + 0.1, z3 + 0.2)), dict(kind='motor', at=F(0, vd, 0.6), size=2.5)]
    for v in (9.0, 12.2, 15.0):
        w.add(F.put(m.cradle(zg(v) - 0.12 + B), 0, v, -B))
    for v, e in ((7.6, 1), (8.8, 1), (10.0, 1), (7.6, -1), (8.8, -1), (10.0, -1)):
        q = F(e * 1.75, v, -B)
        w.add(m.capacitor(1.35, 0.30, (BLUE, ORANGE)[int(v) % 2]).move(*q))
        w.add(tube(spline(np.array([q + Z * 1.38, q + F.way(-e * 0.35, 0) + Z * 1.75, F(e * 0.86, v + 0.1, zg(v) + 0.45)]), 8), 0.032, 6, 'gloss', g_(COAL), caps='gloss').on_vertices())
    # 推力：進去的時候越快，出來也越快
    for v0, v1_, up in ((6.2, 8.6, 0.12), (8.6, v3_, k)):
        d = unit(F.way(0, 1) + Z * up)
        h.zones.append(dict(kind='push', shape='box', at=F(0, (v0 + v1_) / 2, (zg(v0) + zg(v1_)) / 2 + 0.2), half=(0.5, (v1_ - v0) / 2, 0.45 + (zg(v1_) - zg(v0)) / 2), yaw=F.yaw, push=tuple(d * 5.4), limit=12.0))
    # 靶場：迎面的山坡，被打出一個一個坑
    v0, tilt, bull = 29.0, np.tan(np.radians(10.5)), (0.0, 35.4)
    dents = [(-2.6, 31.4, 0.85, 0.20), (1.9, 31.0, 0.70, 0.17), (3.1, 33.3, 0.90, 0.24), (-3.2, 34.6, 0.75, 0.20), (-1.2, 32.9, 0.60, 0.14), (0.9, 32.7, 0.55, 0.13), (2.9, 36.6, 0.80, 0.21), (-2.2, 37.4, 0.85, 0.22), (0.7, 38.6, 0.75, 0.18), (0.0, 30.2, 0.60, 0.15), (-0.8, 40.0, 0.6, 0.15)]

    def hill(u, v):
        z = tilt * (v - v0) * smooth(v0 - 0.2, v0 + 1.6, v)
        r = np.hypot(u - bull[0], v - bull[1])
        flat = tilt * (bull[1] - v0)
        z = flat + (z - flat) * smooth(0.95, 1.75, r)
        for cu, cv, R, d in dents:
            q = np.hypot(u - cu, v - cv) / R
            z = z - d * np.clip(1 - q * q, 0, 1) ** 1.5 + 0.22 * d * np.exp(-(((q - 1.15) / 0.22) ** 2))
        return z
    field = shapely.affinity.scale(Point(0, 35.2).buffer(1, 28), 4.75, 6.3)
    dots = np.array([F(cu + R * r * np.cos(q), cv + R * r * np.sin(q))[:2] for cu, cv, R, _ in dents for r in (0.0, 0.5, 1.0, 1.2) for q in np.arange(8 if r else 1) * np.pi / 4])
    h.patch(F.shape(field), F.height(hill), gates=[], cup=tuple(F(*bull)[:2]), edge='rock', fillet=0, grid=0.45, dots=dots)
    piece, inner = h.pieces[-1], F.shape(field.buffer(-0.02))
    for r0, r1_, c in ((1.05, 1.55, RED), (2.15, 2.65, WHITE), (3.25, 3.75, RED)):
        q = Point(*F(*bull)[:2])
        h.show.append(stencil(piece, q.buffer(r1_, 40).difference(q.buffer(r0, 40)).intersection(inner), g_(c)))
    low(h, F, -14, 6.4, 14, 52)
    c = F(*bull, float(hill(*map(np.array, bull))))
    halo(h, c, 0.90)
    h.guide = [h.tee, F(0, 3.3), F(0, 6.4), F(0, 8.7, 0.45), F(0, v3_, z3 + 0.05), F(0, 20.0, 4.0), F(0, 25.0, 4.1), F(0, 30.0, 2.0), F(0, 32.6, float(hill(np.array(0.0), np.array(32.6))) + 0.25), c]
    sign_at(h, F, 2.6, 0.6, -0.15)
    h.fly = [c + F.way(3.0, 4.6, 3.6), F(8.0, 24, 7.0), F(6.0, 10, 4.6), F(0.5, -4.4, 2.3)]
    return h


# ── 9 太空電梯 ──
def h9(w):
    """滾進車廂、停好，讓電梯載到十公尺高的太空站；洞口在環的另一邊"""
    h = Hole(w, '太空電梯', 4, TURF)
    F = Frame(-22.0, 6.0, B, 0.0)
    h.tee = F(0, 0)
    H, T, ho = 10.0, 17.0, 0.23
    a = h.strip(F.pts([(0, 1.1), (0, 5.0)]), 2.4, 'turf', left='panel', right='panel')
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='panel')
    cv, cw, cd = 12.15, m.CAR[0], m.CAR[1]
    v0, v1 = cv - cd / 2, cv + cd / 2
    bay = 1.62
    hall = Polygon([(-1.2, 5.0), (1.2, 5.0), (3.2, 7.4), (3.2, v0 - 0.03), (-3.2, v0 - 0.03), (-3.2, 7.4)])
    open_ = lambda u: abs(abs(u) - bay) < cw / 2 + 0.03
    h.patch(F.shape(shapely.segmentize(hall, 0.2)), F.o[2], gates=[a.end], edge=lambda x, y: 'flush' if F.back(x, y)[1] > v0 - 0.05 and open_(F.back(x, y)[0]) else 'panel', fillet=0, tint='#7f9fb8')
    for i, e in enumerate((-1, 1)):
        o = F(e * bay, cv)
        s = lane.Solid()
        rig.cube(s, (-cw / 2 - 0.05, -cd / 2, -H - 0.2), (cw / 2 + 0.05, cd / 2, 0.0), 'wood', F.yaw, o)
        for k in (-1, 1):
            x = sorted((k * (cw / 2 - 0.05), k * (cw / 2 + 0.06)))
            rig.cube(s, (x[0], -cd / 2, 0), (x[1], cd / 2, m.CAR[2]), 'rail', F.yaw, o)
        rig.cube(s, (-cw / 2 - 0.05, -cd / 2, m.CAR[2]), (cw / 2 + 0.05, cd / 2, m.CAR[2] + 0.16), 'rail', F.yaw, o)
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, H), period=T, phase=0.5 * i, hold=ho, solid=rig.pack(s), show=[F.put(join([m.car((ORANGE, BLUE)[i]), m.piston(H)]), e * bay, cv)], light=[o + Z * 0.9]))
        w.marks.append(dict(kind='beat', at=o, beat=['lift', T, 0.5 * i, 0.7]))
        # 井道前後的柵欄：電梯在半路的時候球不會滾出來。下面的門楣是斜的，會把卡在門口的球往裡推
        x0, x1 = -cw / 2 - 0.12, cw / 2 + 0.12
        rig.hull(h.solid, np.array([o + F.way(x, y, z) for x in (x0, x1) for y, z in ((-cd / 2 - 0.42, 1.98), (-cd / 2 - 0.42, 2.75), (-cd / 2 - 0.03, 2.75))]), 'rail')
        rig.cube(h.solid, (x0, -cd / 2 - 0.15, 2.75), (x1, -cd / 2 - 0.03, H + 1.95), 'rail', F.yaw, o)
        rig.cube(h.solid, (x0, cd / 2 + 0.03, -0.3), (x1, cd / 2 + 0.13, H - 0.08), 'rail', F.yaw, o)
        w.add(F.put(m.cage(x0, x1, 2.8, H + 1.9), e * bay, v0 - 0.09), F.put(m.cage(x0, x1, 0.12, H - 0.4), e * bay, v1 + 0.08))
        w.add(F.put(join([m.quads([[(x0, -0.42, 1.98), (x1, -0.42, 1.98), (x1, -0.42, 2.75), (x0, -0.42, 2.75)], [(x0, -0.03, 2.75), (x1, -0.03, 2.75), (x1, -0.42, 1.98), (x0, -0.42, 1.98)], [(x0, -0.42, 2.75), (x1, -0.42, 2.75), (x1, -0.03, 2.75), (x0, -0.03, 2.75)]], g_((ORANGE, BLUE)[i])),
                              m.words('AB'[i], 0.5, WHITE).move((x0 + x1) / 2, -0.44, 2.36)]).on_vertices(), e * bay, v0))
    for u in (-bay * 2 + 0.44, 0.0, bay * 2 - 0.44):               # 井架
        for v in (v0 - 0.12, v1 + 0.12):
            w.add(m.truss(F(u, v, -B), F(u, v, H + (2.4 if v < cv else -0.3)), 0.24, 0.62, 0.024, WHITE).on_vertices())
    rig.cube(h.solid, (-bay + cw / 2 + 0.05, -cd / 2 - 0.02, -0.2), (bay - cw / 2 - 0.05, cd / 2, 2.2), 'rail', F.yaw, F(0, cv))
    w.add(F.put(console2(), 0, v0 - 0.02))
    # 太空站
    c, r0, r1 = (0.0, 20.7), 2.25, 6.4
    ring = Point(*c).buffer(r1, 44).union(rect(-bay - cw / 2 - 0.04, v1 + 0.03, bay + cw / 2 + 0.04, c[1])).difference(Point(*c).buffer(r0, 28))
    cup = (1.2, 25.35)
    top = H - 0.05

    def rim(x, y):
        u, v = F.back(x, y)
        if v < v1 + 0.05:
            return 'flush' if open_(u) else 'fence'
        return 'led' if np.hypot(u - c[0], v - c[1]) < r0 + 0.1 else 'fence'
    h.patch(F.shape(shapely.segmentize(ring, 0.25)), F.o[2] + top, cup=tuple(F(*cup)[:2]), edge=rim, hole_edge='led', fillet=0, ground=False, tint='#7f9fb8')
    S = F(*c, top)
    w.add(m.station(r0, r1).move(*S))
    w.add(F.put(m.box((-3.0, v1 + 0.10, -0.42), (3.0, 15.6, -0.05), 'gloss', g_(WHITE), 0.05).on_vertices(), 0, 0, top))
    w.add(m.beads(S + Z * 0.9, S + Z * 78))
    h.round_solid(S, 0.4, 0.9, 'rail', 14)
    for q in (0.12, np.pi - 0.12, np.pi / 2):
        d = V(np.cos(q), np.sin(q), 0)
        w.add(m.truss(S + d * 5.4 - Z * (top + B + 0.3), S + d * 4.5 - Z * 1.6, 0.62, 1.0, 0.05, WHITE).on_vertices())
    for q in (0.62, np.pi - 0.62, np.pi / 2 + 0.35):
        w.add(m.pod(2.3, 0.72, (ORANGE, BLUE, RED)[int(q * 2) % 3]).turn(q).move(*(S + V(np.cos(q), np.sin(q), 0) * (r1 + 1.45) - Z * 0.95)))
    for e in (-1, 1):
        q = F(c[0] + e * (r1 + 2.2), c[1] - 1.2, top - 0.9)
        w.add(m.cone(F(c[0] + e * (r1 - 0.2), c[1] - 1.2, top - 0.9), F(c[0] + e * (r1 + 5.6), c[1] - 1.2, top - 0.9), 0.07, 0.07, PALE, 8).on_vertices())
        w.add(*[m.cells(2.0, 2.6, 3, 4).turn(0.55, 0).move(*(q + V(e * 2.2 * j, d, 0.0))) for j in (0, 1) for d in (0.15, -2.75)])
    low(h, F, -16, -5, 16, 42)
    halo(h, F(*cup, top))
    h.guide = [h.tee, F(0, 5.0), F(bay, 9.6), F(bay, cv), F(bay, cv, H), F(bay, 14.4, top), F(3.9, 17.6, top), F(4.5, 21.0, top), F(3.4, 24.2, top), F(*cup, top)]
    sign_at(h, F, 2.6, 0.6, -0.15)
    h.fly = [F(*cup, top + 0.3) + V(2.6, 3.4, 3.0), F(9.0, 20, top + 4.0), F(8.0, 8, 7.0), F(0.5, -4.6, 2.3)]
    return h


def console2():
    """兩部電梯中間的柱子：上面有樓層燈"""
    g = [m.box((-0.52, 0.02, -0.3), (0.52, 1.88, 2.2), 'gloss', g_(PALE), 0.04), m.box((-0.36, -0.005, 0.55), (0.36, 0.04, 1.75), 'gloss', g_(COAL), 0.015)]
    for k in range(5):
        g.append(m.box((-0.05, -0.012, 0.72 + 0.17 * k), (0.05, 0.0, 0.82 + 0.17 * k), 'glow', (CYAN if k < 4 else hexa('#ffb13a') * 1.8) * 0.8, 0.0))
    for e, c in ((-1, ORANGE), (1, BLUE)):
        q = np.array([(e * 0.14, 0.95), (e * 0.30, 1.15), (e * 0.14, 1.35)])
        g.append(kit.plate(Polygon(q).buffer(0.0), -0.012, 0.0, 'gloss', g_(c), 30))
    return join(g).on_vertices()


HOLES = [h1, h2, h3, h4, h5, h6, h7, h8, h9]


# ── 地形 ──
CRATERS = ((-48.3, -27.0, 3.3, 1.0), (-28.6, -10.6, 1.9, 0.55), (-45.5, 34.0, 6.4, 2.0), (47.5, 47.0, 4.4, 1.3), (24.4, -9.0, 2.8, 0.85), (6.6, -13.6, 1.8, 0.55), (46.0, -44.0, 3.0, 0.9), (-10.4, -45.0, 1.8, 0.5), (21.6, -28.0, 2.0, 0.6),
           (-27.4, -4.0, 4.4, 1.25), (-45.0, 13.0, 3.0, 0.9), (-25.0, 44.5, 4.6, 1.3), (26.0, 9.0, 2.6, 0.8), (-50.0, -45.5, 2.4, 0.7), (18.4, 47.0, 2.6, 0.75), (48.0, 10.0, 2.4, 0.7))
FLATS = ((3.0, 31.0, 12.5), (37.0, 32.5, 9.5))              # 蓋房子的地方整平：中心、半徑


def crater(x, y, cx, cy, R, d):
    """坑：碗一樣凹下去，邊緣鼓起來一圈，外面慢慢降下去"""
    r = np.hypot(x - cx, y - cy) / R
    r = r * (1 + 0.06 * kit.N0(np.stack([x, y], -1), 0.35, 2))
    rim = 0.24 * d
    inner = -d + (d + rim) * smooth(0.10, 1.0, r) ** 1.35
    outer = rim * np.clip(1 / np.maximum(r, 1.0) ** 3.2, 0, 1) * smooth(2.8, 1.4, r)
    return np.where(r < 1, inner, outer)


def ground(x, y):
    p = np.stack([x, y], -1)
    z = 0.42 * kit.N0(p, 0.045, 2) + 0.10 * kit.N0(p, 0.17, 2)
    for fx, fy, R in FLATS:
        z = z * smooth(R * 0.72, R * 1.25, np.hypot(x - fx, y - fy))
    for c in CRATERS:
        z = z + crater(x, y, *c)
    cx, cy, a, b, d = RILLE
    dx, dy = np.abs(x - cx) / a, np.abs(y - cy) / b
    q = (dx**4 + dy**2.6) ** (1 / 2.6) * (1 + 0.10 * kit.N0(p, 0.30, 2))
    return z * smooth(0.9, 1.3, q) + 0.0 - d * (1 - smooth(0.42, 1.02, q))


def paint(part, p, kind):
    """月塵：淺灰色，坑緣亮一點、低窪的地方暗一點，陡的地方露出岩石"""
    xy = p[:, :2]
    n = kit.N0(xy, 0.09, 3)
    fine = kit.N0(xy + 60, 0.55, 3)
    shade = 0.80 + 0.17 * n + 0.10 * fine
    for cx, cy, R, d in CRATERS:
        r = np.hypot(xy[:, 0] - cx, xy[:, 1] - cy) / R
        q = np.arctan2(xy[:, 1] - cy, xy[:, 0] - cx)
        ray = smooth(0.15, 0.5, kit.N0(np.column_stack([np.cos(q) * 3, np.sin(q) * 3, 0 * q + cx]), 1.2, 2)) * smooth(3.0, 1.0, r) * (r > 0.95)
        shade = shade * (1 - 0.18 * smooth(0.8, 0.2, r)) + 0.16 * ray
    part.tint = GREY[None] * shade[:, None] * 0.86
    steep = 1 - smooth(0.66, 0.86, part.n[:, 2] + 0.08 * n)
    part.mix = steep


def night():
    import stage
    return stage.sky((0.10, 0.13, 0.20), (0.06, 0.07, 0.09), 1.0)


def build(pick=None):
    w = World('moon', ground, SIZE)
    w.snowy, w.moss, w.cover, w.rough = False, 0.0, 'cliff', 0.0
    w.ground_layers, w.paint = ('plaster', 'plaster'), paint
    w.tune = dict(glow=2.4, tree=True)
    w.lamps, w.clear, w.planted = [], [], []
    f = functools.partial
    w.styles.update(rock=f(rocks, tint=ROCK * 0.92, high=0.27, thick=0.33, skirt=0.42, snow=0, cap=None), panel=panel, led=f(panel, glow=CYAN * 0.9), fence=fence, bare=bare, wall=f(wall_only, high=0.50, thick=0.12, skirt=0.3), hull=f(wall_only, high=1.5, thick=0.2, skirt=0.3),
                    sill=f(flush, skirt=0.24, color=STEEL), flush=f(flush, skirt=0.34, color='#a9adb6'), vine=f(lip, r=0.07, color='#5f9a35'), rail_=f(lip, r=0.05, color=m.COPPER), crust=crust_rim, paste=f(flush, skirt=0.42, color='#6b2a1e'), lip=lip)
    w.sun = dict(toward=SUN, power=5.0, color=(1.0, 0.96, 0.90), angle=0.7)
    w.sun_flat = unit(V(*SUN))[2]
    w.sky_light = night
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    w.holes = [h for h in w.holes]
    for h in w.holes:
        h.finish(w.styles)
    w.solve()
    w.settle()
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = pick[i] if pick else i + 1
        w.add(m.moonsign(rig.tee_sign(n, h.name, h.par, plate=('#24406f', '#8a3a24', '#2f5a63')[i % 3], snow=False)).put((at[0], at[1], float(w.height(*at)) + 0.03), h.yaw + yaw))
    dress(w, w.holes)
    tees = np.array([h.tee for h in w.holes])
    w.parts = refine(w.parts, 1.4, tees)
    for h in w.holes:
        h.show = refine(h.show, 1.4, tees)
    return w


def dress(w, holes):
    """球道外面：居住艙、發射場、太空人、探測車、腳印、石頭"""
    lanes = shapely.union_all([o[0] for h in holes for o in h.outlines])
    keep = [lanes.buffer(0.9)]
    up = lambda x, y: float(w.height(x, y))

    def stand(part, x, y, yaw=0.0, sink=0.02, room=None):
        """擺在月面上；`room`：石頭要離多遠"""
        w.add(part.put((x, y, up(x, y) - sink), yaw).on_vertices())
        if room:
            keep.append(Point(x, y).buffer(room))
    who = {h.name: h for h in holes}
    near = lambda n: n in who
    # 入口
    stand(m.arch('月球基地', 6.6), -27.8, -44.6, 0.0, 0.05, room=4.4)
    # 居住艙
    cx, cy = FLATS[0][:2]
    stand(m.module(6.4, 1.40, ORANGE, 3, 1, name='LUNA 01'), cx - 1.4, cy - 1.6, 0.0, room=4.6)
    stand(m.module(4.6, 1.25, BLUE, 2, 2, name='LAB'), cx + 5.4, cy + 2.2, np.pi / 2, room=4.0)
    stand(m.module(4.6, 1.25, m.NAVY, 2, 3), cx - 6.6, cy + 2.6, 1.15, room=4.0)
    stand(m.igloo(2.7, 1, BLUE, -np.pi / 2 - 0.3), cx - 0.4, cy + 5.2, 0.0, room=3.8)
    stand(m.igloo(2.0, 2, ORANGE, -np.pi / 2 + 0.6), cx + 9.6, cy - 3.4, 0.0, room=3.0)
    stand(m.mast(6.2, 0.5, 4), cx + 3.4, cy - 4.6, 0.0, room=1.4)
    stand(m.mast(5.2, -0.7, 4), cx - 8.2, cy - 2.6, 0.0, room=1.4)
    dish = join([m.reflector(1.55, 0.72, WHITE, 30).turn(0.85, 0).move(0, 0, 2.5), m.cone((0, 0, 0), (0, 0.05, 2.2), 0.20, 0.12, PALE, 12), m.drum([(0, 0), (0.8, 0), (0.7, 0.16), (0, 0.16)], 18, STEEL)])
    stand(dish, cx + 8.8, cy + 6.6, 0.5, room=2.2)
    for x, y, a in ((cx - 9.6, cy + 7.4, 0.5), (cx - 13.8, cy + 5.0, 0.5), (cx - 12.4, cy + 10.2, 0.5)):
        stand(m.array(2, 1.6, 2.8, 1.9, 0.85, 0.0), x, y, a, room=3.6)
    for x, y, a, c in ((cx + 1.6, cy - 5.0, 0.3, RED), (cx + 1.4, cy - 6.0, 0.36, WHITE)):
        stand(m.tank(0.42, 1.5, c), x, y, a, room=1.3)
    for k, (x, y, sc) in enumerate(((-4.4, -4.6, 0.8), (-5.4, -4.4, 0.7), (-4.9, -5.3, 0.6), (6.6, -5.4, 0.75))):
        stand(m.crate(sc, (WHITE, ORANGE, BLUE)[k % 3], k), cx + x, cy + y, k * 0.6, room=0.9)
    # 發射場
    px, py = FLATS[1][:2]
    stand(m.platform(4.7), px, py, 0.2, -0.05, room=5.6)
    z0 = up(px, py) + 0.20
    w.add(m.ship().put((px, py, z0), 0.35))
    w.add(m.gantry(9.4).put((px - 3.9 * np.cos(0.35), py - 3.9 * np.sin(0.35), z0 - 0.3), 0.35))
    for a in (0.9, 2.6, 4.4, 5.6):
        stand(m.mast(4.6, a - np.pi / 2 + np.pi, 3), px + 7.4 * np.cos(a), py + 7.4 * np.sin(a), 0.0, room=1.2)
    # 太陽能板田
    for k in range(3):
        stand(m.array(2, 1.7, 3.0, 2.0, 0.85), 45.4 + 0.5 * k, -34.0 + 6.4 * k, 0.55, room=4.0)
    # 外星人、黑色的石板
    w.add(m.ufo(1.5).turn(0.10, 0).put((-45.5, 34.0, up(-45.5, 34.0) + 4.6), 0.5))
    w.add(film(lay(Point(-45.5, 34.0).buffer(1.5, 24).difference(Point(-45.5, 34.0).buffer(1.25, 24)), lambda x, y: w.height(x, y), WHITE, 0.03, 'gloss', 0.5)))
    w.parts[-1].layer[:] = kit.LAYER['glow']
    w.parts[-1].tint[:] = m.GREENISH * 0.6
    stand(m.monolith(), -48.3, -27.0, 0.25, 0.0, room=1.6)
    stand(m.rabbit(True, 0.62, '#f3bd3e', 0.3), -46.9, -29.0, -0.75 + np.pi, room=1.0)
    # 太空人
    guys = [('stand', BLUE, -47.0, -25.2, 1.0 + np.pi / 2, 0.0), ('wave', RED, -30.4, -40.6, 0.5, 0.0), ('cheer', YELLOW, -28.4, -19.4, 1.4, 0.0), ('stand', RED, 8.0, -20.0, 1.2, 0.3), ('hold', BLUE, 23.2, -17.5, 0.8, 0.0), ('wave', ORANGE, 28.2, 4.2, 1.2, 0.0), ('cheer', BLUE, 42.6, 6.6, -1.3, 0.0), ('wave', BLUE, -7.0, 8.0, -0.9, 0.0),
            ('stand', ORANGE, cx - 2.4, cy - 6.4, -0.3, 0.3), ('hold', RED, cx + 3.2, cy - 6.6, 0.4, 0.0), ('stand', YELLOW, px - 6.6, py - 5.0, 0.6, -0.3), ('wave', RED, -36.6, 20.6, 1.0, 0.0)]
    for pose, c, x, y, a, look in guys:
        stand(m.astronaut(pose, c, 1.0, look), x, y, a, 0.03, room=0.9)
    if near('登月'):
        F = Frame(-36.0, -43.0, 0, 0)
        stand(join([m.astronaut('golf', RED, 1.0, 0.0), m.club(1.0).move(0.03, -0.42, 0.62)]), *F(-2.7, 0.5)[:2], np.pi / 2 + 0.9, 0.03, room=1.0)
        stand(m.golf_bag(RED), *F(-3.4, -0.6)[:2], 0.5, room=0.7)
        stand(m.flagpole(ORANGE, 2.3, 1), *F(-6.6, 19.6)[:2], 0.3, 0.05, room=0.8)
        stand(m.rover(ORANGE, True), *F(-7.4, 12.6)[:2], 2.6, 0.02, room=2.4)
    stand(m.rover(BLUE, False), cx - 7.4, cy - 5.6, 0.9, 0.02, room=2.4)
    # 載著人繞圈的月球車、飄來飄去的小機器人（只有樣子，沒有碰撞）
    host = holes[-1]
    loop = [(px + 9.2 * np.cos(a) * (1 + 0.05 * np.sin(3 * a)), py + 9.0 * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 49)[:-1]]
    ghost = lane.Solid()
    rig.cube(ghost, (-0.05, -0.05, -30.0), (0.05, 0.05, -29.9), 'rail')
    empty = rig.pack(ghost)
    host.movers.append(dict(kind='track', origin=(0, 0, 0), track=np.array([(x, y, up(x, y)) for x, y in loop]), period=46.0, phase=0.0, solid=empty, show=[m.rover(RED, True).turn(np.pi).on_vertices()], light=[(px, py - 9.0, z0 + 1.0)]))
    keep.append(LineString(loop + loop[:1]).buffer(1.6))
    for x, y, z, t in ((23.4, -24.0, 2.3, 5.0), (43.6, 0.5, 2.6, 6.2), (-9.4, -14.6, 2.0, 5.6)):
        host.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=(x, y, up(x, y) + z), **{'from': (0, 0, 0)}, to=(0.3, 0.2, 0.45), period=t, phase=x % 1, hold=0.0, solid=empty, show=[m.drone((ORANGE, BLUE)[int(t) % 2]).turn(x).scale(1.25).move(x, y, up(x, y) + z).on_vertices()], light=[(x, y, up(x, y) + z + 0.6)]))
    # 腳印和輪子的痕跡
    walk = [[(-38.8, -42.4), (-39.4, -38.0), (-41.6, -33.0), (-43.0, -27.4)], [(-43.0, -27.4), (-42.6, -22.0), (-41.8, -17.4), (-38.6, -13.0), (-33.0, -12.0), (-29.0, -13.6), (-27.8, -18.8)], [(-29.8, -41.0), (-29.2, -34.0), (-29.0, -27.0), (-28.4, -20.0)], [(-46.4, -25.4), (-44.6, -22.0), (-42.6, -20.0)],
            [(cx - 2.0, cy - 6.6), (cx - 3.6, cy - 9.4), (cx - 8.0, cy - 13.0), (cx - 10.0, cy - 20.0), (-7.2, 7.4)], [(cx + 3.2, cy - 7.0), (cx + 9.0, cy - 8.6), (cx + 18.0, cy - 6.0), (cx + 25.0, cy - 3.6)], [(23.0, -18.0), (22.4, -13.0), (23.0, -4.0), (27.4, 3.8)], [(8.2, -20.4), (7.8, -16.0), (3.4, -9.6), (-1.0, -8.4)], [(-36.4, 20.2), (-37.4, 12.0), (-36.0, 4.0)]]
    out = lanes.buffer(0.35)
    prints = [q for p in walk for q in m.steps(p, 0.52) if not q.intersects(out)]
    drive = [[(-43.4, -30.4), (-43.0, -25.0), (-42.8, -20.0), (-39.0, -11.4), (-32.0, -11.2)], [*loop, loop[0]], [(cx - 7.6, cy - 6.4), (cx - 12.0, cy - 10.0), (cx - 20.0, cy - 9.0)], [(cx - 5.6, cy - 5.0), (cx + 4.0, cy - 8.2), (cx + 14.0, cy - 9.6), (cx + 23.0, cy - 8.6)]]
    marks = [q for p in drive for q in m.ruts(p, 1.72, 0.26) if not q.intersects(out)]
    q = lay(shapely.MultiPolygon([g for q in [*prints, *marks] for g in shapely.get_parts(q)]), lambda x, y: w.height(x, y), '#ffffff', 0.016, 'plaster', 1.0)
    q.tint = np.tile(GREY * 0.50, (len(q.p), 1))
    w.add(film(q))
    # 小隕石坑和石頭
    busy = shapely.union_all(keep)
    cx_, cy_, a_, b_, _ = RILLE
    rille = shapely.affinity.scale(Point(cx_, cy_).buffer(1, 24), a_ * 1.12, b_ * 1.12)
    rig.scatter(w, [m.pock(0.7, k) for k in range(5)], 90, busy.union(rille), 11, (0.45, 1.9), sink=0.0)
    big = [m.boulder(0.85, k, 2) for k in range(4)]
    small = [m.boulder(0.34, k + 9, 1) for k in range(5)]
    rig.scatter(w, big, 46, busy.union(rille), 21, (0.55, 1.7), sink=0.20, tilt=0.3)
    rig.scatter(w, small, 230, busy, 22, (0.5, 1.8), sink=0.08, tilt=0.4)
    rig.scatter(w, small, 90, lanes.buffer(0.3), 23, (0.7, 2.2), near=rille, sink=0.10, tilt=0.5)
    # 地平線：圓圓的高地
    from scipy.ndimage import gaussian_filter1d
    rings, sides = 30, 170
    hills = rig.mountains(w, 62.0, 340.0, 7, 'plaster', 0.0, rings, sides, 0.9, 12.0)
    g = hills.p.reshape(rings, sides + 1, 3).copy()
    z = g[:, :-1, 2]
    soft = gaussian_filter1d(gaussian_filter1d(z, 2.6, axis=1, mode='wrap'), 1.3, axis=0, mode='nearest')
    k = smooth(1.5, 6.0, np.arange(rings))[:, None]                  # 靠近地形的那幾圈不能動
    z = z * (1 - k) + soft * k
    g[..., 2] = np.column_stack([z, z[:, :1]])
    hills = surface(g, 'plaster')
    if hills.n[:, 2].mean() < 0:
        hills.f, hills.n = hills.f[:, ::-1], -hills.n
    hills.uv = hills.p[:, :2] / 11.0
    n = kit.N0(hills.p[:, :2], 0.02, 3)
    hills.tint = GREY[None] * (0.72 + 0.16 * n)[:, None]
    hills.on_vertices()
    hills.coarse = 40.0
    w.add(hills)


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
