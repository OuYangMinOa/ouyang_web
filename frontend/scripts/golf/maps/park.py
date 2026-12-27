"""遊樂園：晴天的下午，每一洞都是一座遊樂設施。

  北（+y）：鬼屋（後半場從那裡進去）　　8 馬戲團（西北）　4 摩天輪（中間）　9 雲霄飛車（東北）
  中間：6 夾娃娃機（西）　旋轉木馬
  南：大門、3 碰碰車（西）　2 咖啡杯　1 小丑大嘴　5 大力士　7 打地鼠（東）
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
import park_models as m
import rig
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from lane import Hole, gutter_section, pipe_section
from park_models import BRIGHT, CREAM, GREEN, INK, MUSTARD, NAVY, ORANGE, PINK, PLUM, RED, SKY, STEEL, TEAL, WHITE, WOOD, Z, coat, flat_on, lay, slab, star
from rig import Frame, pad
from toys import backing, flush, lip, refine, swept
from world import World

TURF = '#a6cf63'
BASE = 0.16          # 球道比廣場高一點


# ── 這張地圖自己的邊 ──
def candy(hole, path, out, up, ring, high=0.26, thick=0.20, skirt=0.30, a=RED, b=CREAM, base=CREAM):
    """拐杖糖：下面一道白色的矮牆，上面一根紅白條紋的圓管"""
    swept(hole, path, out, up, ring, high - 0.06, thick, skirt, base, 'painted')
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    o = np.vstack([out[:-1], out[:1]]) if ring else out
    u = np.vstack([up[:-1], up[:1]]) if ring else up
    hole.show.append(m.striped(p + o * thick * 0.5 + u * (high - 0.045), thick * 0.46, a, b, 2, 2.6, 12).on_vertices())


def lights(hole, path, out, up, ring, high=0.26, thick=0.18, skirt=0.30, color=TEAL, every=0.62, r=0.05):
    """上面一排燈泡的矮牆"""
    swept(hole, path, out, up, ring, high, thick, skirt, color, 'gloss')
    p = path + out * thick * 0.5 + up * (high + r * 0.55)
    hole.show.append(m.bulbs(m.along(p, every), r, level=1))


def bare(*a, **k):
    return None


def wall_only(hole, path, out, up, ring, high=0.3, thick=0.2, skirt=0.3, mat='rail'):
    hole.curb_solid(path, out, up, ring, high, thick, skirt, mat)


def deck_side(hole, path, out, up, ring, high=0.22, thick=0.16, skirt=0.5, color=CREAM, trim=RED):
    """架高的平台：矮牆、外面一圈彩色的板子"""
    swept(hole, path, out, up, ring, high, thick, skirt, color, 'painted')
    hole.show.append(tube(path + out * (thick + 0.012) - Z * (skirt * 0.55), 0.05, 7, 'gloss', coat(trim, 'gloss'), caps='gloss').on_vertices())


def drop_side(hole, path, out, up, ring, skirt=0.5, color=CREAM):
    flush(hole, path, out, up, ring, skirt, color)


# ── 共用 ──
def legs(w, F, spots, top, r=0.11, color=CREAM, foot=True, base=0.0):
    """平台的腳：直直的圓管站在地上"""
    for u, v in spots:
        o = F(u, v)
        g = [tube(np.array([(o[0], o[1], base), (o[0], o[1], F.o[2] + top)]), r, 10, 'gloss', coat(color, 'gloss'))]
        if foot:
            g.append(lathe([(0, 0), (r * 2.6, 0), (r * 2.6, 0.07), (r * 1.3, 0.16), (0, 0.16)], 14, 'gloss', coat(NAVY, 'gloss')).move(o[0], o[1], base))
        w.add(join(g).on_vertices())


def brace(w, a, b, r=0.05, color=CREAM):
    w.add(tube(np.array([a, b], float), r, 8, 'gloss', coat(color, 'gloss')).on_vertices())


def under(h, F, shape, z, thick=0.14, color=WOOD, layer='wood'):
    """架高的平台底下的板子"""
    p, f = m._tri(shape) if shape.geom_type == 'Polygon' and not shape.interiors else (None, None)
    if p is None:
        return
    q = np.array([F(*a, z - thick) for a in p])
    h.show.append(mesh(q, f[:, ::-1], layer, 40, coat(color, layer) * 0.75).on_vertices())


def inside(solid, make, us, vs, mat='wood'):
    """一片格子當碰撞，照 `make(u, v)` 的格子方向（u 往右、v 往前，正面朝上）"""
    g = np.array([[make(b, a) for b in us] for a in vs], float)
    r, c = g.shape[:2]
    i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
    q = (i * c + j).ravel()
    solid.add(g.reshape(-1, 3), np.column_stack([q, q + 1, q + c + 1, q + c]), mat)


# ── 1 小丑大嘴 ──
def middle(st, n=8, lift=0.06):
    """球道正中間的幾個點，給建議路線用"""
    return [q + Z * lift for q in st.rings.mean(1)[np.linspace(0, len(st.rings) - 1, n).round().astype(int)]]


def h1(w):
    """兩個小山丘、舌頭往上，牙齒張開的時候衝進去；滾筒會把球往旁邊帶，出來是一隻大鞋子"""
    h = Hole(w, '小丑大嘴', 3, TURF)
    F = Frame(-7.0, -36.0, BASE, 0.0)
    h.tee = F(0, 0)
    H, v0, v1 = 1.05, 8.4, 11.3          # 嘴巴裡的地板多高、舌頭從哪裡到哪裡
    a = h.strip(F.pts([(0, 1.1), (0, 2.2), (0, 3.5, 0.24), (0, 4.8, 0.0), (0, 6.1, 0.24), (0, 7.4, 0.0), (0, v0, 0.0)]), 2.3, 'turf', left='candy', right='candy', ground=False, step=0.26)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='candy', ground=False)
    # 舌頭
    b = h.strip(F.pts([(0, v0), (0, v0 + 0.5, 0.05), (0, v0 + 1.6, H * 0.52), (0, v1 - 0.5, H * 0.96), (0, v1, H)]), ((0, 2.3), (0.35, 2.05), (1, 1.80)), 'wood', left='tongue', right='tongue', after=a, ground=False, look='gloss', tint=coat('#e8606e', 'gloss'), step=0.2)
    h.strip(F.pts([(0, v1, H), (0, v1 + 1.0, H)]), 1.80, 'wood', left='tongue', right='tongue', after=b, ground=False, look='gloss', tint=coat('#c93a4c', 'gloss'))
    line = np.array([F(0, v, H * float(smooth(v0 + 0.2, v1 - 0.3, v)) + 0.004) for v in np.linspace(v0 + 1.0, v1 - 0.1, 14)])
    h.show.append(tube(line, np.linspace(0.02, 0.05, 14), 6, 'gloss', coat('#c4394b', 'gloss'), squash=0.25).on_vertices())
    mouth = F(0, v1 + 0.15, H)                # 模型的原點：嘴巴正中間的地板
    head = m.clown()
    w.add(head.copy().move(*mouth))
    w.add(m.ruff().move(*(mouth + V(0, 2.9, -H - 0.10))))
    g = head.p
    for pick in ((g[:, 2] > 1.52) & (np.abs(g[:, 0]) < 3.3) & (g[:, 2] < 6.2), (g[:, 0] > 1.24) & (g[:, 2] < 2.6) & (g[:, 0] < 3.3), (g[:, 0] < -1.24) & (g[:, 2] < 2.6) & (g[:, 0] > -3.3)):
        rig.hull(h.solid, g[pick & (g[:, 1] < 4.2)] + mouth, 'rail', 90)
    h.round_solid(mouth + V(0, -0.98, 1.85), 0.55, 1.1, 'rail', 12)
    # 牙齒
    T, hold = 4.4, 0.31
    s = lane.Solid()
    up = 1.50
    p = np.array([(x, y, z) for x in (-1.12, 1.12) for y in (-0.10, 0.10) for z in (0.02, 1.62)]) + mouth + V(0, 0.02, 0)
    rig.hull(s, p, 'rail')
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=mouth, **{'from': (0, 0, 0)}, to=(0, 0, up), period=T, phase=0.1, hold=hold, solid=rig.pack(s), show=[m.teeth().move(*(mouth + V(0, 0.02, 0)))], light=[mouth + V(0, -1.4, 0.8)]))
    w.marks += [dict(kind='beat', at=mouth + V(0, 0, 0.6), beat=b) for b in (['gate', T, 0.1, 0.45], ['bite', T, 0.1 + hold, 0.55])]
    # 滾筒
    R, L, y0 = 1.30, 5.0, v1 + 1.02
    drum = F(0, y0, H + R - 0.05)
    s = lane.Solid()
    n = 30
    t = np.arange(n + 1) * 2 * np.pi / n
    g = np.array([[drum + V(R * np.sin(q), y, -R * np.cos(q)) for q in t] for y in np.linspace(0, L, 6)])
    r_, c_ = g.shape[:2]
    i, j = np.meshgrid(np.arange(r_ - 1), np.arange(c_ - 1), indexing='ij')
    q = (i * c_ + j).ravel()
    s.add(g.reshape(-1, 3), np.column_stack([q, q + 1, q + c_ + 1, q + c_]), 'wood')
    h.movers.append(dict(kind='spin', axis=(0, 1, 0), origin=drum, period=5.2, phase=0.0, solid=rig.pack(s), show=[m.drum_(R, L).move(*drum)], light=[F(0, y0 + L + 0.8, H + 0.8), F(0, y0 - 1.0, H + 0.7)]))
    w.add(m.cradle().move(*(drum + V(0, L - 0.5, 0))))
    # 大鞋子
    G, v2 = H - 0.14, y0 + L + 0.03
    sole = shapely.unary_union([rect(-1.35, v2 + 0.02, 1.35, v2 + 1.2), Point(0, v2 + 2.4).buffer(1.75), Polygon([(-1.72, v2 + 2.2), (1.72, v2 + 2.2), (2.55, v2 + 6.0), (-2.15, v2 + 6.0)]), translate(shapely.affinity.scale(Point(0, 0).buffer(1), 2.45, 2.25), 0.20, v2 + 6.3)]).buffer(0.5, 8).buffer(-0.5, 8)
    sole = shapely.unary_union([sole, rect(-1.35, v2, 1.35, v2 + 1.0)])
    cup = (0.95, v2 + 6.9)

    def edge(x, y):
        return 'flush' if F.back(x, y)[1] < v2 + 0.03 else 'shoe'
    h.patch(F.shape(sole), F.o[2] + G, cup=tuple(F(*cup)[:2]), edge=edge, fillet=0, ground=False)
    w.add(F.put(shoe_body(sole, G + F.o[2], v2), 0, 0, -F.o[2]))
    # 雜耍的彩球：繞著一根柱子轉
    o, rr, n = F(-0.15, v2 + 3.55, G), 1.05, 3
    s, g = lane.Solid(), [lathe([(0, 0), (0.34, 0), (0.30, 0.10), (0.10, 0.18), (0.10, 0.62), (0, 0.66)], 18, 'gloss', coat(NAVY, 'gloss')), m.orb((0, 0, 0.74), 0.17, MUSTARD, 'gloss', 2)]
    rig.prism(s, 0.12 * np.column_stack([np.cos(np.arange(10) * 0.628), np.sin(np.arange(10) * 0.628)]) + o[:2], o[2], o[2] + 0.8, 'rail')
    for k in range(n):
        a_ = k * 2 * np.pi / n
        c0 = V(rr * np.cos(a_), rr * np.sin(a_), 0)
        g += [m.beach_ball(0.42, (RED, SKY, PLUM)[k], CREAM, (MUSTARD, ORANGE, TEAL)[k], 9, k).move(*(c0 + Z * 0.02)), tube(np.array([V(0, 0, 0.55), c0 * 0.62 + Z * 0.50]), 0.035, 7, 'gloss', coat(STEEL, 'gloss'))]
        ring = np.arange(14) * 2 * np.pi / 14
        q = np.array([(0.40 * k2 * np.cos(e), 0.40 * k2 * np.sin(e), z) for k2, z in ((0.62, 0.05), (1.0, 0.30), (1.04, 0.44), (0.6, 0.80)) for e in ring]) + c0 + o
        rig.hull(s, q, 'curb', 60)
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=7.5, phase=0.0, solid=rig.pack(s), show=[join(g).move(*o).on_vertices()], light=[o + V(0, 0, 0.9)]))
    h.guide = [h.tee, *middle(a, 11), *middle(b, 6), F(0, y0 + 1.0, H - 0.02), F(0, y0 + L - 0.5, H - 0.02), F(1.2, v2 + 2.2, G), F(1.6, v2 + 4.4, G), F(*cup, G)]
    h.fly = [F(3.6, -3.4, 3.2), F(3.4, 5.4, 3.6), F(-4.8, 7.0, 4.0), F(-6.4, 14.0, 5.0), F(-4.2, v2 + 1.0, 4.2), F(-2.6, v2 + 4.6, 3.4)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


def shoe_body(sole, top, v2):
    """小丑的大鞋子（草皮以外的部分）：紅色的鞋面包在外面、白色的鞋底。局部座標，z = 0 是地面"""
    P = []
    out = shapely.geometry.polygon.orient(sole.buffer(0.05, 6))
    q = np.array(shapely.segmentize(out.exterior, 0.3).coords)
    d = unit(np.gradient(q, axis=0))
    o = np.column_stack([d[:, 1], -d[:, 0]])
    for z, off, c, layer in (((0.0, 0.03, 0.30, 0.33), (0.26, 0.34, 0.34, 0.26), CREAM, 'gloss'), ((0.33, 0.62, top - 0.34, top - 0.08), (0.24, 0.30, 0.20, 0.06), RED, 'gloss')):
        g = np.stack([np.column_stack([q + o * e, np.full(len(q), k)]) for k, e in zip(z, off)])
        part = surface(g, layer, tint=coat(c, layer))
        if (part.n[:len(q), :2] * o).sum(1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        P.append(part)
    # 鞋帶
    for k in range(4):
        v = v2 + 1.5 + k * 0.62
        for s_ in (-1, 1):
            x = s_ * (sole.intersection(LineString([(0, v), (9 * s_, v)])).length + 0.30)
            P.append(tube(np.array([(x, v - 0.14, top * 0.52), (x + 0.03 * s_, v, top * 0.72), (x, v + 0.14, top * 0.52)]), 0.05, 7, 'cloth', coat(WHITE, 'cloth')))
    return join(P).on_vertices()


# ── 2 咖啡杯 ──
def teacup(h, F, u, v, R, period, doors, color, phase=0.0, kind=0, wide=76, high=0.95):
    """會轉的大茶杯：地板跟著轉，兩個門。`doors`：門在幾度（從 +u 逆時針）"""
    o = F(u, v)
    yaw = np.degrees(F.yaw)
    spans = []
    d = sorted(doors)
    for i, a in enumerate(d):
        b = d[(i + 1) % len(d)] + (360 if i == len(d) - 1 else 0)
        spans.append((a + wide / 2 + yaw, b - wide / 2 + yaw))
    s = lane.Solid()
    n = 36
    t = np.arange(n) * 2 * np.pi / n
    ring = np.column_stack([R * np.cos(t), R * np.sin(t), np.zeros(n)]) + o
    s.add(np.vstack([ring, o[None]]), np.column_stack([np.arange(n), (np.arange(n) + 1) % n, np.full(n, n)]), 'wood')
    onion(s, o, R + 0.10, high, 0.20, spans)
    show = [m.crema(R - 0.005, ('#7b4a2b', '#5b8a5a', '#a86b4a')[kind % 3]).move(*o), m.cup_wall(R, high, spans, color, CREAM, MUSTARD, kind=kind % 2, handle=np.degrees(np.radians(sum(spans[0]) / 2))).move(*(o + Z * 0.012))]
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=period, phase=phase, solid=rig.pack(s), show=show, light=[o + V(0, 0, 0.8)]))


def onion(solid, at, r, high, thick, spans, mat='rail'):
    from kitchen_models import onion_solid
    onion_solid(solid, at, r, high, thick, spans, mat)


def h2(w):
    """兩個會轉的大茶杯，看準杯子的門轉過來"""
    h = Hole(w, '咖啡杯', 4, TURF)
    F = Frame(-22.0, -36.0, BASE, 0.0)
    h.tee = F(0, 0)
    R, wall = 1.72, 1.96
    A, B = (-0.9, 5.5), (1.2, 10.6)
    G = (-0.9, 16.6)
    neck = lambda a, b, r: LineString([a, b]).buffer(r, cap_style='flat')
    disc = lambda c, r: Point(*c).buffer(r, 32)
    body = shapely.unary_union([rect(-1.5, -1.1, 1.5, 1.4), neck((0, 0.6), (-0.6, 4.0), 1.2), disc(A, wall + 0.05), neck(A, B, 0.98), disc(B, wall + 0.05), neck(B, (0.1, 14.2), 1.05),
                                 translate(shapely.affinity.scale(Point(0, 0).buffer(1, 32), 3.5, 3.0), *G)]).buffer(-0.25, 6).buffer(0.25, 6).buffer(0.2, 6).buffer(-0.2, 6)
    cup = (-2.35, 17.7)
    holes = [F.disc(*A, R + 0.006), F.disc(*B, R + 0.006)]
    h.patch(F.shape(body), F.o[2], cup=tuple(F(*cup)[:2]), edge='lights', holes=holes, hole_edge='bare', fillet=0, ground=False)
    teacup(h, F, *A, R, 9.5, (70, 250), RED, 0.0, 0, 92)
    teacup(h, F, *B, R, -10.5, (70, 250), SKY, 0.35, 1, 92)
    w.marks.append(dict(kind='motor', at=F(0.2, 8.0, 0.4), size=3.5))
    # 方糖、湯匙
    for i, (u, v, a) in enumerate(((-0.9, 15.5, 0.3), (-0.75, 17.5, 0.7), (1.3, 16.6, 0.2))):
        l = (0.62, 0.58, 0.66, 0.60)[i]
        o = F(u, v)
        w.add(m.sugar(l, i).turn(a).move(*o).on_vertices())
        rig.cube(h.solid, (-l / 2, -l / 2, -0.02), (l / 2, l / 2, l * 0.92), 'curb', a, o)
    h.guide = [h.tee, F(-0.5, 3.4), F(*A), F(0.1, 8.0), F(*B), F(0.2, 13.8), F(0.5, 15.6), F(0.3, 17.2), F(*cup)]
    h.fly = [F(3.4, -3.4, 3.4), F(3.6, 4.4, 3.8), F(-3.6, 9.0, 4.4), F(-4.4, 13.8, 3.8), F(-0.5, 13.0, 3.0)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


# ── 3 碰碰車 ──
def loop(points, r=1.0, step=0.4):
    """圓角的一圈路線（逆時針），點平均分佈"""
    q = Polygon(points).buffer(-r).buffer(r, quad_segs=10).exterior
    n = int(q.length / step)
    return np.array([q.interpolate(i / n, normalized=True).coords[0] for i in range(n)]), q.length


def h3(w):
    """四台碰碰車在場子裡繞圈，被撞到會彈很遠；出口在對角"""
    h = Hole(w, '碰碰車', 5, TURF)
    F = Frame(-46.0, -35.0, BASE, 0.0)
    h.tee = F(0, 0)
    v0, v1, u0, u1 = 3.4, 12.9, -1.7, 10.3
    a = h.strip(F.pts([(0, 1.1), (0, v0)]), 2.2, 'turf', left='lights', right='lights', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='lights', ground=False)
    ex = 8.4
    G = 0.46
    e = h.strip(F.pts([(ex, v1), (ex, v1 + 0.5, 0.03), (ex, v1 + 1.6, G * 0.62), (ex, v1 + 2.5, G * 0.97), (ex, v1 + 3.0, G)]), 2.6, 'turf', left='lights', right='lights', ground=False)
    arena = rect(u0, v0, u1, v1).buffer(-0.7).buffer(0.7, 8)
    arena = shapely.unary_union([arena, rect(-1.1, v0, 1.1, v0 + 1), rect(ex - 1.3, v1 - 1, ex + 1.3, v1)])
    h.patch(F.shape(arena), F.o[2], 'metal', gates=[a.end, e.start], edge='bumper', fillet=0, ground=False, look='none', grid=1.2)
    floor_ = arena.buffer(0.02)
    w.add(F.put(arena_floor(floor_, u0, v0, u1, v1), 0, 0))
    # 車子
    U = lambda q: np.array([(*F(x, y)[:2], F.o[2]) for x, y in q])
    k = 1.55
    outer, l1 = loop([(u0 + k, v0 + k), (u1 - k, v0 + k), (u1 - k, v1 - k), (u0 + k, v1 - k)], 1.9)
    k = 3.75
    inner, l2 = loop([(u0 + k, v0 + k - 0.1), (u1 - k, v0 + k - 0.1), (u1 - k, v1 - k + 0.1), (u0 + k, v1 - k + 0.1)], 0.95)
    riders = (('bear', TEAL), ('cat', NAVY), ('panda', RED), ('pig', SKY), ('frog', MUSTARD))
    colors = (RED, SKY, MUSTARD, TEAL, PINK)
    for i in range(4):
        path, l, n, j = (outer, l1, 2, i) if i < 2 else (inner[::-1], l2, 2, i - 2)
        speed = 2.2 if i < 2 else 1.6
        s = lane.Solid()
        at = V(0, 0, 0)
        m.car_hull(s, at, 0.0)
        h.movers.append(dict(kind='track', axis=(0, 0, 1), origin=(0, 0, 0), track=U(path), period=l / speed, phase=j / n + (0.0 if i < 2 else 0.2), solid=rig.pack(s),
                             show=[m.bumper_car(colors[i], CREAM, *riders[i])], light=[F((u0 + u1) / 2, (v0 + v1) / 2, 1.2)]))
    # 棚子：四根柱子、一圈彩色的梁，上面拉著電網
    arena_roof(w, F, u0, v0, u1, v1)
    # 果嶺
    v2 = v1 + 3.0
    green = Polygon([(ex - 1.3, v2), (ex + 1.3, v2), (ex + 1.9, v2 + 1.2), (ex + 1.9, v2 + 4.8), (ex - 4.6, v2 + 4.8), (ex - 4.6, v2 + 1.4), (ex - 1.6, v2 + 1.0)]).buffer(-0.4).buffer(0.4, 6)
    green = shapely.unary_union([green, rect(ex - 1.3, v2, ex + 1.3, v2 + 1)])
    cup = (ex - 3.7, v2 + 2.4)
    h.patch(F.shape(green), F.o[2] + G, gates=[e.end], cup=tuple(F(*cup)[:2]), edge='lights', fillet=0, ground=False)
    # 方向盤當轉盤：四支手把繞著轉
    o = F(ex - 1.2, v2 + 2.9, G)
    rig_wheel(h, o, 1.05, 6.0)
    h.guide = [h.tee, F(0, v0), F(3.0, v0 + 3.2), F(ex - 1.4, v1 - 2.2), F(ex, v1), F(ex, v2, G), F(ex + 0.6, v2 + 1.6, G), F(ex - 0.6, v2 + 4.2, G), F(ex - 2.8, v2 + 3.6, G), F(*cup, G)]
    h.fly = [F(-3.6, -3.4, 3.4), F(-3.4, 4.0, 4.6), F(1.0, 14.8, 5.0), F(ex - 6.2, v2 - 1.6, 4.0), F(ex - 5.6, v2 + 3.4, 3.2)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


def rig_wheel(h, o, r, period):
    """躺著的方向盤：中間一個鈕、三支輻條，會慢慢轉"""
    s, g = lane.Solid(), []
    t = np.linspace(0, 2 * np.pi, 41)
    for k in range(3):
        a = k * 2 * np.pi / 3
        d = V(np.cos(a), np.sin(a), 0)
        rig.rod(s, o + d * 0.2 + Z * 0.14, o + d * r + Z * 0.14, 0.11, 'curb', 8)
        g += [tube(np.array([d * 0.15 + Z * 0.14, d * r + Z * 0.14]), 0.11, 10, 'gloss', coat(STEEL, 'gloss')), m.orb(tuple(d * r + Z * 0.16), 0.19, RED, 'gloss', 2)]
        rig.prism(s, 0.19 * np.column_stack([np.cos(t[::5]), np.sin(t[::5])]) + (o + d * r)[:2], o[2], o[2] + 0.34, 'spring')
    rig.prism(s, 0.36 * np.column_stack([np.cos(t[::4]), np.sin(t[::4])]) + o[:2], o[2], o[2] + 0.42, 'rail')
    g += [lathe([(0, 0), (0.36, 0), (0.38, 0.05), (0.36, 0.34), (0.28, 0.42), (0, 0.44)], 26, 'gloss', coat(NAVY, 'gloss')), m.film(lay(star(0.22), 0.0, MUSTARD, 0.0, 'gloss')).move(0, 0, 0.444)]
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=o, period=period, phase=0.0, solid=rig.pack(s), show=[join(g).move(*o).on_vertices()], light=[o + V(0, 0, 0.9)]))


def arena_floor(shape, u0, v0, u1, v1):
    """碰碰車場的地板：深色鐵板、黃色的箭頭"""
    P = [flat_on(lay(shape, 0.0, '#59616d', 0.0, 'gloss'), 0.8)]
    x0, y0, x1, y1 = shape.bounds
    cell = 1.5
    for i in range(int((x1 - x0) / cell) + 1):
        P.append(m.film(lay(rect(x0 + i * cell - 0.012, v0 + 0.05, x0 + i * cell + 0.012, v1 - 0.05), 0.0, '#3c434e', 0.003, 'gloss')))
    for j in range(int((v1 - v0) / cell) + 1):
        P.append(m.film(lay(rect(u0 + 0.05, v0 + j * cell - 0.012, u1 - 0.05, v0 + j * cell + 0.012), 0.0, '#3c434e', 0.003, 'gloss')))
    ring = rect(u0 + 0.35, v0 + 0.35, u1 - 0.35, v1 - 0.35).buffer(-0.6).buffer(0.6, 8)
    P.append(m.film(lay(ring.difference(ring.buffer(-0.10)), 0.0, MUSTARD, 0.004, 'gloss')))
    arrow = Polygon([(-0.55, -0.10), (0.15, -0.10), (0.15, -0.30), (0.62, 0), (0.15, 0.30), (0.15, 0.10), (-0.55, 0.10)])
    for x, y, a in ((4.3, v0 + 1.55, 0), (4.3, v1 - 1.55, 180), (u1 - 1.55, (v0 + v1) / 2, 90), (u0 + 1.55, (v0 + v1) / 2, 270)):
        P.append(m.film(lay(translate(rotate(arrow, a, origin=(0, 0)), x, y), 0.0, CREAM, 0.004, 'gloss')))
    return join(P)


def arena_roof(w, F, u0, v0, u1, v1):
    H = 4.6
    a, b, c, d = u0 - 0.5, v0 - 0.5, u1 + 0.5, v1 + 0.5
    P = []
    corner = [(a, b), (c, b), (c, d), (a, d)]
    for x, y in corner + [((a + c) / 2, b), ((a + c) / 2, d)]:
        P += [m.striped(np.array([(x, y, -BASE), (x, y, H)]), 0.14, RED, CREAM, 2, 1.6, 12), lathe([(0, 0), (0.34, 0), (0.34, 0.10), (0.2, 0.24), (0, 0.24)], 16, 'gloss', coat(NAVY, 'gloss')).move(x, y, -BASE)]
    for (x0, y0), (x1, y1) in zip(corner, corner[1:] + corner[:1]):
        l = float(np.hypot(x1 - x0, y1 - y0))
        yaw = np.arctan2(y1 - y0, x1 - x0)
        g = [slab((-l / 2 - 0.12, -0.12, 0), (l / 2 + 0.12, 0.12, 0.62), NAVY, 'gloss', 0.03), m.bulbs(np.array([(x, -0.15, z) for x in np.arange(-l / 2 + 0.2, l / 2, 0.42) for z in (0.08, 0.54)]), 0.05)]
        n = int(l / 1.4)
        for i in range(n):
            g.append(kit.plate(translate(star(0.17), -l / 2 + (i + 0.5) * l / n, 0.31), -0.15, -0.10, 'gloss', coat((MUSTARD, RED, TEAL)[i % 3], 'gloss')))
        P.append(join(g).turn(yaw).move((x0 + x1) / 2, (y0 + y1) / 2, H - 0.1))
    P.append(m.marquee('碰碰車', 0.95, RED, CREAM, 0.5, 0.07).move((a + c) / 2, b - 0.10, H + 1.15))
    # 天花板的電網：細細的格子
    for i in range(1, 8):
        x = a + (c - a) * i / 8
        P.append(tube(np.array([(x, b, H + 0.1), (x, d, H + 0.1)]), 0.02, 4, 'metal', 0.9, caps=None))
    for i in range(1, 7):
        y = b + (d - b) * i / 7
        P.append(tube(np.array([(a, y, H + 0.1), (c, y, H + 0.1)]), 0.02, 4, 'metal', 0.9, caps=None))
    w.add(F.put(join(P).on_vertices(), 0, 0))


def bumper(hole, path, out, up, ring, high=0.34, thick=0.26, skirt=0.3):
    """碰碰車場的邊：一圈黑色的輪胎，上緣一條黃線"""
    swept(hole, path, out, up, ring, high, thick, skirt, '#2f323a', 'clay')
    hole.show.append(tube(path + out * 0.02 + up * (high * 0.55), 0.035, 7, 'gloss', coat(MUSTARD, 'gloss'), caps='gloss').on_vertices())


def tongue(hole, path, out, up, ring, high=0.24, thick=0.20, skirt=0.45):
    """舌頭兩邊圓圓的捲起來"""
    swept(hole, path, out, up, ring, high, thick, skirt, '#e8606e', 'gloss')


def shoe(hole, path, out, up, ring, high=0.26, thick=0.22, skirt=0.30):
    """鞋口：紅色皮革滾一圈白邊"""
    swept(hole, path, out, up, ring, high, thick, skirt, RED, 'gloss')
    hole.show.append(tube(path + out * thick * 0.5 + up * (high + 0.01), 0.055, 8, 'cloth', coat(WHITE, 'cloth'), caps='cloth').on_vertices())


def cloudy(hole, path, out, up, ring, high=0.36, thick=0.36, skirt=0.42):
    """一團一團的雲當邊"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'curb')
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    o = np.vstack([out[:-1], out[:1]]) if ring else out
    s, at = curbs._walk(p)
    n = max(1, int(round(s[-1] / 0.95)))
    for i in range(n):
        q = np.array([(i + 0.5) * s[-1] / n])
        c, d = at(q, p)[0], at(q, o)[0]
        hole.show.append(m.cloud(s[-1] / n + 0.12, i + int(abs(c[0]) * 7), 0.47).turn(np.arctan2(d[1], d[0]) + np.pi / 2).move(*(c + d * thick * 0.55 - Z * 0.06)))


# ── 4 摩天輪 ──
def h4(w):
    """車廂經過月台的時候滾進去，坐到最高的地方，走出來是雲上的果嶺"""
    h = Hole(w, '摩天輪', 5, TURF)
    F = Frame(0.0, 0.5, BASE, 0.0)
    h.tee = F(0, 0)
    R, N, T = 5.6, 8, 27.0
    dock, vc = 0.30, 12.9                # 月台多高、車廂的中心在哪
    wide, long = 1.7, 1.6
    v1 = vc - long / 2 - 0.09
    a = h.strip(F.pts([(0, 1.1), (0, 3.0), (0, 5.4, 0.05), (0, 7.6, dock * 0.92), (0, 8.8, dock)]), 2.4, 'turf', left='lights', right='lights', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='lights', ground=False)
    h.strip(F.pts([(0, 8.8, dock), (0, v1, dock)]), ((0, 2.4), (0.35, 1.5), (1, 1.36)), 'wood', left='rail2', right='rail2', after=a, ground=False, look='wood', tint=coat(WOOD, 'wood'))
    q = np.array([F(u, v1, z) for z in (dock, 0.02) for u in (-0.68, 0.68)])
    h.solid.add(q, [[0, 2, 3, 1]], 'wood')
    w.add(F.put(slab((-0.85, 8.9, -BASE), (0.85, v1 - 0.03, dock - 0.05), RED, 'painted', 0.02), 0, 0))
    for v in np.arange(9.2, v1 - 0.2, 0.42):
        h.show.append(F.put(m.film(slab((-0.60, v, 0.002), (0.60, v + 0.16, 0.006), MUSTARD, 'painted', 0.001)), 0, 0, dock))
    # 池子：沒有車廂的時候會掉下去
    from shapely.affinity import scale as grow
    pond = grow(Point(0, vc).buffer(1, 24), 5.2, 2.0).difference(rect(-1.2, 8, 1.2, v1 + 0.02))
    w.add(rig.pool(F.shape(pond), 0.10, '#3fa7c9', 0.5, 0.7), F.put(m._ring_plate(pond.buffer(0.22), 0.22, 0.24, '#e9dcc2'), 0, 0, -BASE))
    for i, (u, v, yaw) in enumerate(((-3.0, vc + 0.6, 0.6), (3.1, vc - 0.5, 2.2), (2.1, vc + 1.0, -1.2))):
        from toys_models import duck
        w.add(F.put(kit.thin(duck(0.42), 0.5), u, v, 0.10 - BASE - 0.05, yaw))
    # 輪子
    from park_models import HANG
    floor = dock - 0.03
    zc = floor + HANG + R
    axis = F(0, vc, zc)
    h.movers.append(dict(kind='spin', axis=(0, 1, 0), origin=axis, period=T, phase=0.0, solid=rig.pack(hub(axis)), show=[m.ferris(R, N).move(*axis)], light=[axis + V(0, -3, 0)]))
    w.marks.append(dict(kind='wheel', at=axis - Z * R * 0.6, size=6.0))
    colors = (RED, MUSTARD, TEAL, SKY, PINK, ORANGE, PLUM, GREEN)
    for i in range(N):
        c = axis + V(0, 0, -R - HANG)                 # 模型放在最低點，`phase` 再轉過去
        h.movers.append(dict(kind='wheel', axis=(0, 1, 0), origin=axis, **{'from': (0, 0, -R)}, period=T, phase=i / N, solid=rig.carriage(c, 0.0, wide, long, 0.86), show=[m.gondola(colors[i], wide, long).move(*c)], light=[c + V(0, -1.6, 1.0)]))
    # 月台對面的擋板：太大力也不會衝過頭（車廂離開就沒了）
    back = vc + long / 2 + 0.10
    rig.cube(h.solid, (-1.0, back, -0.1), (1.0, back + 0.12, dock + 0.75), 'curb', 0.0, F(0, 0))
    w.add(F.put(join([slab((-1.0, back, -BASE), (1.0, back + 0.12, dock + 0.72), CREAM, 'painted', 0.02), tube(np.array([(-1.05, back + 0.06, dock + 0.76), (1.05, back + 0.06, dock + 0.76)]), 0.06, 8, 'gloss', coat(RED, 'gloss')),
                      *[kit.plate(translate(star(0.20), x, dock + 0.36), back - 0.014, back - 0.004, 'gloss', coat(MUSTARD, 'gloss')) for x in (-0.6, 0, 0.6)]]).on_vertices(), 0, 0))
    w.add(F.put(m.ferris_legs(zc + BASE), 0, vc, -BASE))
    # 頂端：推出來
    top = floor + 2 * R
    h.zones.append(dict(kind='push', shape='box', at=F(0, vc + 0.35, top + 0.16), half=(0.72, 1.15, 0.34), yaw=F.yaw, push=tuple(F.way(0, rig.UNLOAD)), limit=2.7))
    G, v2 = top - 0.03, vc + long / 2 + 0.10
    green = Polygon([(-1.5, v2), (1.5, v2), (2.9, v2 + 1.7), (3.1, v2 + 4.6), (2.2, v2 + 7.4), (-2.2, v2 + 7.4), (-3.1, v2 + 4.6), (-2.9, v2 + 1.7)]).buffer(-0.35).buffer(0.35, 6)
    green = shapely.unary_union([green, rect(-1.45, v2, 1.45, v2 + 1.0)])
    cup = (1.7, v2 + 6.0)

    def edge(x, y):
        u, v = F.back(x, y)
        if v < v2 + 0.03:
            return 'drop4'
        return 'drop4' if v2 + 2.2 < v < v2 + 4.3 or (abs(u) < 1.0 and v > v2 + 7) else 'cloudy'
    h.patch(F.shape(green), F.o[2] + G, cup=tuple(F(*cup)[:2]), edge=edge, fillet=0, ground=False)
    slab_ = green.buffer(-0.02)
    under(h, F, slab_, G, 0.40, CREAM, 'painted')
    w.add(F.put(m.tower(4.4, 5.0, F.o[2] + G - 0.40, 0.14, 6), 0, v2 + 3.6, -BASE))
    brace(w, axis + V(0, 1.25, 0), F(0, v2 + 1.1, zc), 0.18, STEEL), brace(w, F(-2.2, v2 + 1.1, zc), F(2.2, v2 + 1.1, zc), 0.14, CREAM)
    for i, (u, v, l, s_) in enumerate(((0.55, v2 + 4.3, 1.5, 3), (-1.35, v2 + 5.6, 1.0, 8))):
        o = F(u, v, G)
        w.add(m.cloud(l, s_, 0.62).turn((0.25, -0.5)[i]).move(*(o - Z * 0.05)))
        rig.prism(h.solid, m.oval(l / 2 + 0.05, 0.26, 16) @ kit.rot((0.25, -0.5)[i]).T + o, o[2] - 0.05, o[2] + 0.62, 'curb')
    h.guide = [h.tee, F(0, 5.0), F(0, 9.0, dock), F(0, v1 - 0.2, dock), F(0, vc, dock), F(2.0, vc, 1.0), F(5.4, vc, zc - HANG), F(2.4, vc, top - 0.6), F(0, vc, top), F(0, v2 + 1.0, G), F(-0.75, v2 + 3.4, G), F(-0.4, v2 + 5.4, G), F(*cup, G)]
    h.fly = [F(3.6, -3.6, 3.4), F(5.2, 5.0, 5.0), F(9.0, 10.0, 9.0), F(6.4, v2 + 1.0, G + 3.4), F(4.0, v2 + 9.6, G + 3.6), F(-3.0, v2 + 3.0, G + 3.0)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


def hub(o, r=0.3):
    s = lane.Solid()
    rig.rod(s, o + V(0, -2.0, 0), o + V(0, 0.9, 0), r, 'rail', 8)
    return s


# ── 5 大力士 ──
def h5(w):
    """力道剛剛好才會停在「大力士」那一格：太小滑回來，太大被送回起點"""
    h = Hole(w, '大力士', 4, TURF)
    F = Frame(18.0, -36.0, BASE, 0.0)
    h.tee = F(0, 0)
    a60, rho, v0, tilt = np.radians(60), 2.4, 5.6, np.radians(9)
    top = 6.7                                  # 斜板多長（從彎完的地方算）

    def spine(s):
        """沿著球道走 `s`（從 v0 開始）：(v, z, 斜度)"""
        arc = rho * a60
        if s < arc:
            t = s / rho
            return v0 + rho * np.sin(t), rho * (1 - np.cos(t)), t
        return v0 + rho * np.sin(a60) + (s - arc) * np.cos(a60), rho * (1 - np.cos(a60)) + (s - arc) * np.sin(a60), a60

    def on(u, s, lift=0.0):
        """斜板上的點：`u` 往右、`s` 往上；整片往左傾"""
        v, z, t = spine(s)
        b = tilt * float(smooth(0.2, rho * a60, s))
        n = V(0, -np.sin(t), np.cos(t))
        x = V(np.cos(b), 0, 0) + n * np.sin(b)
        up = n * np.cos(b) - V(np.sin(b), 0, 0)
        q = V(0, v, z) + x * u + up * lift
        return F(*q)
    arc = rho * a60
    L, Rt = 4.0, 1.7
    ss = np.r_[np.linspace(0, arc, 9), np.linspace(arc, arc + top, 22)[1:]]
    left = lambda s: 1.5 + (L - 1.5) * float(smooth(0.7, 3.0, s))
    right = lambda s: 1.5 + (Rt - 1.5) * float(smooth(0.9, 3.3, s))
    a = h.strip(F.pts([(0, 1.1), (0, v0)]), 3.0, 'wood', left='candy', right='candy', ground=False, look='gloss', tint=coat('#bfe3f0', 'gloss'))
    pad(h, F, 0, 0, 3.4, 2.2, [a.start], edge='candy', ground=False)
    k = len(a.end)
    rings = np.array([[on(u, s) for u in np.linspace(-left(s), right(s), k)] for s in ss])
    rings[0] = a.end
    # 左邊的出口：每一格架子的最低點
    shelf = [(0.55, '凡人'), (1.95, '壯漢'), (3.10, '大力士'), (4.45, '太猛')]
    drop = 0.80                                # 架子從右邊到左邊降多少
    gap = 0.72
    st = lane.Strip(rings, 'wood', 'bare', 'board', None, kit.chart(), 0)
    st.look = 'none'
    h.add_strip(st, False)
    # 左邊的牆：出口的地方留空
    cuts = [2.3] + [v for q, _ in shelf for v in (arc + q - 0.06, arc + q + gap)] + [arc + top]
    for lo, hi in zip(cuts[::2], cuts[1::2]):
        side_wall(h, [on(-left(s), s) for s in np.linspace(lo, hi, max(2, int((hi - lo) / 0.4) + 1))], [on(-left(s) - 0.16, s) for s in np.linspace(lo, hi, max(2, int((hi - lo) / 0.4) + 1))], [on(-left(s), s, 0.42) for s in np.linspace(lo, hi, max(2, int((hi - lo) / 0.4) + 1))])
    lo = [on(-left(s), s) for s in np.linspace(0, 2.3, 8)]
    side_wall(h, lo, [on(-left(s) - 0.16, s) for s in np.linspace(0, 2.3, 8)], [on(-left(s), s, 0.30 + 0.12 * i / 7) for i, s in enumerate(np.linspace(0, 2.3, 8))])
    # 架子：斜斜往左下
    for i, (q, name) in enumerate(shelf):
        s0, s1 = arc + q, arc + q + drop
        e = [(-L - 0.02, s0 - 0.05), (-1.25, s1 - 0.05), (-1.13, s1 + 0.03), (-1.25, s1 + 0.10), (-L - 0.02, s0 + 0.10)]
        pts = np.array([on(u, s_, l) for l in (-0.02, 0.36) for u, s_ in e])
        rig.hull(h.solid, pts, 'rail')
        g = rig_hull_part(pts, (SKY, MUSTARD, RED, PLUM)[i])
        h.show.append(g)
        h.show.append(tube(np.array([on(u, s_, 0.37) for u, s_ in ((-L, s0 + 0.03), (-1.22, s1 + 0.03))]), 0.055, 8, 'gloss', coat(CREAM, 'gloss')).on_vertices())
    # 板子的樣子
    h.show.append(board_face(on, arc, top, L, Rt, left, right, shelf, drop))
    # 頂端：大鈴
    lid = [on(u, arc + top + e, l) for u in (-L, Rt) for e in (0.0, 0.25) for l in (-0.1, 1.1)]
    rig.hull(h.solid, lid, 'metal')
    w.marks.append(dict(kind='bell', at=on(-1.15, arc + top + 0.1, 0.4), size=3.2))
    h.show.append(rig_hull_part(np.array(lid), RED))
    frame = on(-0.3, arc + top + 0.2, 0.4)
    w.add(m.big_bell(1.05).scale(1.0).move(*(frame + V(0, -0.55, 1.45))), marquee_at('大力士', frame + V(-0.85, -0.10, 3.05), 0.95, RED))
    w.add(slab((-1.25, -0.10, -0.6), (1.25, 0.14, 2.5), NAVY, 'gloss', 0.04).move(*frame))
    # 後面的架子
    for u in (-L + 0.2, Rt - 0.2):
        t0, t1 = on(u, arc + top - 0.2, -0.12), on(u, arc + 1.0, -0.12)
        w.add(tube(np.array([t0, V(t0[0], t0[1] + 0.9, 0)]), 0.13, 10, 'gloss', coat(CREAM, 'gloss')).on_vertices())
        for k_ in (0.35, 0.7):
            c = t1 * (1 - k_) + t0 * k_
            brace(w, c, V(t0[0], t0[1] + 0.9 * (1 - (c[2] / t0[2])), c[2]), 0.06, SKY)
    # 滑道：三格各通到果嶺不一樣的地方；粗粗的草席讓球慢慢滑
    ends = {}
    for i, (q, name) in enumerate(shelf[:3]):
        o = F_back(F, on(-L, arc + q + 0.22, 0.1))         # 球順著架子滾出來的時候，球心在這裡
        lng = (3.0, 4.7, 6.2)[i]
        tail = (0.0, 0.0, -1.7)[i]
        pts = [(-L - 0.02, o[1], o[2] - 0.26), (-L - 0.7, o[1], o[2] - 0.52), (-L - lng * 0.55, o[1] + tail * 0.12, o[2] * 0.42 + 0.16), (-L - lng, o[1] + tail, 0.18)]
        c = h.strip(F.pts(pts), 0.78, 'rough', section=lambda wd, t: pipe_section(wd, 0.36), left='lip', right='lip', ground=False, look='gloss', tint=coat((SKY, MUSTARD, RED)[i], 'gloss'))
        backing(h, c.rings, (SKY, MUSTARD, RED)[i])
        ends[name], chute = (pts[-1][0], pts[-1][1]), c
        for t_ in (0.35, 0.72):
            g = c.rings[int(t_ * (len(c.rings) - 1))]
            low = g[len(g) // 2]
            if low[2] > 0.6:
                w.add(tube(np.array([(low[0], low[1], 0), low - Z * 0.05]), 0.07, 8, 'gloss', coat(CREAM, 'gloss')).on_vertices())
    # 太猛了：從水管送回起點
    o = F_back(F, on(-L - 0.35, arc + shelf[3][0] + gap * 0.45, 0.12))
    ride = [F(*q_) for q_ in ((o[0], o[1], o[2]), (o[0] - 0.55, o[1] + 0.2, o[2] - 0.5), (-5.1, 12.9, 2.6), (-5.0, 13.1, 1.0), (-4.7, 12.4, 0.50), (-2.75, 8.0, 0.50), (-2.75, 3.0, 0.50), (-2.4, 2.35, 0.52), (-1.75, 2.2, 0.50))]
    ride = spline(np.array(ride), step=0.35)
    h.zones.append(dict(kind='carry', shape='box', at=F(o[0] - 0.05, o[1], o[2] + 0.1), half=(0.42, 0.60, 0.55), path=[tuple(q_) for q_ in ride], speed=11.0, wait=0.25, exit=tuple(F.way(1.7, 0.0, 0.4))))
    w.add(tube(ride[2:], 0.24, 12, 'gloss', coat(PLUM, 'gloss')).on_vertices(), m.lathe([(0.24, 0), (0.42, 0.25), (0.62, 0.42), (0.66, 0.42), (0.46, 0.22), (0.27, -0.02)], 20, 'gloss', coat(PLUM, 'gloss'), up=None).move(*(ride[2] + Z * 0.02)).on_vertices())
    # 果嶺
    gx = -L - 0.55
    green = Polygon([(gx, 12.6), (gx, 7.6), (gx - 1.4, 5.8), (gx - 6.6, 5.8), (gx - 7.8, 7.0), (gx - 7.8, 12.6)]).buffer(-0.5).buffer(0.5, 6)
    cup = (ends['大力士'][0] - 0.95, 6.95)
    h.patch(F.shape(green), F.o[2], cup=tuple(F(*cup)[:2]), edge='candy', fillet=0, ground=False)
    for i, (u, v, yaw) in enumerate(((-7.6, 7.7, 0.5), (-9.0, 9.0, -0.2))):
        dumbbell(h, w, F, u, v, yaw)
    w.add(F.put(m.strongman(), 3.6, 7.2, -BASE, 0.35))
    h.guide = [h.tee, F(0, v0), on(0, arc + 0.5), on(-0.4, arc + 3.4), on(-1.6, arc + 4.0), on(-3.8, arc + 3.4, 0.05), *middle(chute, 7, 0.0), F(*cup)]
    h.fly = [F(3.8, -3.6, 3.4), F(4.6, 3.0, 5.6), F(-3.0, 1.0, 8.2), F(-9.6, 2.2, 5.0), F(-12.8, 4.6, 3.6)]
    h.sign, h.sign_z = (F(-2.7, 0.1), 0.35), 0.0
    return h


def F_back(F, q):
    u, v = F.back(q[0], q[1])
    return float(u), float(v), float(q[2] - F.o[2])


def rig_hull_part(pts, color, layer='gloss'):
    """一組點的凸包 → 看得到的零件"""
    from scipy.spatial import ConvexHull
    q = ConvexHull(np.asarray(pts, float))
    f = q.simplices.copy()
    p = q.points
    n = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    flip = (n * q.equations[:, :3]).sum(1) < 0
    f[flip] = f[flip][:, ::-1]
    return mesh(p, f, layer, 20, coat(color, layer)).on_vertices()


def marquee_at(text, at, high, plate):
    return m.marquee(text, high, plate, CREAM, 0.42, 0.06).move(*at).on_vertices()


def side_wall(h, low, out, up, color=CREAM, mat='rail'):
    """沿著一條線的牆：`low` 內側的底、`out` 外側的底、`up` 內側的頂"""
    low, out, up = (np.asarray(q, float) for q in (low, out, up))
    top2 = up + (out - low)
    k = len(low)
    rows = [low, up, top2, out - (up - low) * 0.5]
    p = np.concatenate(rows)
    q = np.arange(k - 1)
    f = np.concatenate([np.column_stack([q + k * r, q + k * (r + 1), q + 1 + k * (r + 1), q + 1 + k * r]) for r in range(3)] + [np.array([[0, 3 * k, 2 * k, k], [k - 1, 2 * k - 1, 3 * k - 1, 4 * k - 1]])])
    g = p[f]
    n = np.cross(g[:, 1] - g[:, 0], g[:, 2] - g[:, 0])
    mid = g.mean(1)
    # 每一面離這一段中心線往外
    core = np.stack([np.interp(np.linspace(0, 1, 50), np.linspace(0, 1, k), (p[:k, i] + p[2 * k:3 * k, i]) / 2) for i in range(3)], -1)
    near = core[((mid[:, None] - core[None]) ** 2).sum(-1).argmin(1)]
    flip = (n * (mid - near)).sum(1) < 0
    f[flip] = f[flip][:, ::-1]
    h.solid.add(p, f, mat)
    h.show.append(mesh(p, f, 'gloss', 30, coat(color, 'gloss')).on_vertices())
    h.show.append(tube((up + top2) / 2, 0.075, 8, 'gloss', coat(RED, 'gloss')).on_vertices())


def board_side(hole, path, out, up, ring):
    swept(hole, path, out, up, ring, 0.40, 0.16, 0.2, CREAM, 'gloss', loop=True)
    hole.show.append(tube(path + out * 0.08 + up * 0.41, 0.075, 8, 'gloss', coat(RED, 'gloss')).on_vertices())


def board_face(on, arc, top, L, Rt, left, right, shelf, drop):
    """斜板的面：由下往上越來越紅，每一格寫著名字，右邊是刻度"""
    P = []
    colors = ('#bfe3f0', '#9ad3e8', '#f6d98a', '#f3a24f', '#c9a0d8')
    lines = [0.0] + [q for q, _ in shelf] + [top]
    n = 14
    for j in range(5):
        # 顏色的分界跟架子一樣斜
        a0, a1 = lines[j], lines[j + 1]
        us = np.linspace(0, 1, n)
        rows = []
        for t in np.linspace(0, 1, 8):
            row = []
            for e in us:
                def at(q, first, last):
                    s = arc + q if not first else 0.0
                    u = -left(s) + e * (left(s) + right(s))
                    k = float(np.clip((u + L) / (L - 1.13), 0, 1))
                    if first:
                        return 0.0
                    return arc + q + (0 if last else drop * k)
                s = at(a0, j == 0, False) * (1 - t) + at(a1, False, j == 4) * t
                row.append(on(-left(s) + e * (left(s) + right(s)), s))
            rows.append(row)
        g = surface(np.array(rows), 'gloss', tint=coat(colors[j], 'gloss'))
        if (g.n @ (on(0, arc + 2, 1.0) - on(0, arc + 2))).mean() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        P.append(g)
    # 刻度
    for q in np.arange(0.5, top - 0.1, 0.5):
        l = 0.55 if abs(q % 1) < 0.01 else 0.32
        c = np.array([on(u, arc + q + e, 0.006) for u, e in ((Rt - 0.12, -0.02), (Rt - 0.12, 0.02), (Rt - 0.12 - l, 0.02), (Rt - 0.12 - l, -0.02))])
        P.append(m.film(mesh(c, [[0, 1, 2, 3]], 'gloss', 180, coat(INK, 'gloss'))))
    o, x, y = on(0, arc + 1), unit(on(1, arc + 1) - on(0, arc + 1)), unit(on(0, arc + 2) - on(0, arc + 1))
    z = np.cross(x, y)
    for (q, name), size in zip([(-1.1, '弱雞')] + [(a, b) for a, b in shelf], (0.56, 0.56, 0.56, 0.62, 0.62)):
        g = rig.letters(name, size, 0.0, 0.014, '#ffffff').turn(-np.pi / 2, 0)
        c = on(-2.55 if q > 0 else -0.6, arc + q + (0.94 if q > 0 else 1.3), 0.008)
        g.p = c + g.p[:, :1] * x + g.p[:, 1:2] * y + g.p[:, 2:] * z
        g.n = np.tile(z, (len(g.p), 1))
        g.tint = np.tile(coat(NAVY, 'clay'), (len(g.p), 1))
        P.append(m.film(g))
    return join(P).on_vertices()


def dumbbell(h, w, F, u, v, yaw):
    """躺在果嶺上的啞鈴"""
    g = [tube(np.array([(-0.62, 0, 0.24), (0.62, 0, 0.24)]), 0.07, 10, 'gloss', coat(STEEL, 'gloss'))]
    for x in (-0.62, 0.62):
        g.append(lathe([(0, -0.17), (0.26, -0.17), (0.30, -0.12), (0.30, 0.12), (0.26, 0.17), (0, 0.17)], 22, 'gloss', coat(INK, 'gloss'), 40).turn(np.pi / 2, 1).move(x, 0, 0.29))
        a = np.arange(14) * 2 * np.pi / 14
        q = np.array([(x + e, 0.30 * np.cos(t), 0.29 + 0.30 * np.sin(t)) for e in (-0.17, 0.17) for t in a])
        rig.hull(h.solid, q @ kit.rot(F.yaw + yaw).T + F(u, v), 'metal', 60)
    s = np.array([(x, y, z) for x in (-0.5, 0.5) for y in (-0.07, 0.07) for z in (0.0, 0.31)])
    rig.hull(h.solid, s @ kit.rot(F.yaw + yaw).T + F(u, v), 'metal')
    w.add(F.put(join(g).on_vertices(), u, v, 0, yaw))


# ── 6 夾娃娃機 ──
def h6(w):
    """滾進中間的盤子，等爪子下來把球夾到獎品口；不然就從後門繞一大圈"""
    h = Hole(w, '夾娃娃機', 4, TURF)
    F = Frame(-27.0, -8.0, BASE, 0.0)
    h.tee = F(0, 0)
    a, v0, v1 = 4.5, 3.4, 12.4              # 機台一半多寬、前後
    D, C = (-0.4, 8.6), (3.35, 4.45)          # 盤子、獎品口
    rd, deep = 1.10, 0.21
    s1 = h.strip(F.pts([(0, 1.1), (0, v0)]), 2.2, 'turf', left='lights', right='lights', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [s1.start], edge='lights', ground=False)
    dish = lambda u, v: -deep * (0.5 + 0.5 * np.cos(np.pi * np.clip(np.hypot(u - D[0], v - D[1]) / rd, 0, 1)))
    out = h.strip(F.pts([(a, 10.9), (a + 1.6, 10.9), (a + 2.75, 10.0), (a + 2.95, 8.2), (a + 2.95, 5.4), (a + 2.9, 2.9)]), 1.7, 'turf', left='lights', right='lights', ground=False)
    box_ = rect(-a, v0, a, v1).difference(rect(C[0] - 0.75, v0 - 1, a + 1, C[1] + 0.62))
    t = np.arange(20) * 2 * np.pi / 20
    dots = np.vstack([np.array([D])] + [np.column_stack([D[0] + r * np.cos(t + r), D[1] + r * np.sin(t + r)]) for r in np.linspace(0.14, rd + 0.1, 8)])
    h.patch(F.shape(box_), F.height(dish), 'turf', gates=[s1.end, out.start], edge='case', fillet=0, ground=False, tint='#8fd3c4', grid=0.8, dots=np.array([F(*q)[:2] for q in dots]))
    cross = shapely.unary_union([LineString([(-0.42, -0.42), (0.42, 0.42)]).buffer(0.085), LineString([(-0.42, 0.42), (0.42, -0.42)]).buffer(0.085)])
    ringy = Point(0, 0).buffer(0.86, 24).difference(Point(0, 0).buffer(0.74, 24))
    for shape, c in ((ringy, CREAM), (cross, RED)):
        g = lay(shape, 0.0, c, 0.0, 'gloss')
        g = kit.finer(g, 0.2)
        g.p[:, 2] = dish(g.p[:, 0] + D[0], g.p[:, 1] + D[1]) + 0.010
        h.show.append(F.put(m.film(g).on_vertices(), *D))
    # 娃娃：碰到會停下來
    spots = ((-1.75, 5.6, 'bear', 0.4), (1.3, 5.7, 'cat', -0.3), (-3.3, 7.3, 'pig', 1.0), (-2.7, 9.7, 'frog', 2.4), (1.9, 7.7, 'panda', -1.0), (3.45, 7.1, 'chick', -0.6), (1.35, 10.2, 'rabbit', 2.6), (-0.9, 11.2, 'koala', 3.0), (-3.6, 11.5, 'chick', 2.6), (-3.5, 4.4, 'rabbit', 0.2), (3.5, 9.3, 'bear', -1.4))
    for i, (u, v, kind, yaw) in enumerate(spots):
        s_ = (0.98, 0.90, 1.02)[i % 3]
        h.show.append(F.put(m.plush(kind, s_), u, v, 0.0, yaw))
        h.round_solid(F(u, v), 0.36 * s_, 0.95 * s_, 'deep', 14)
    # 獎品口：斜斜的滑槽往前面出來
    cu, cv = C
    x0, x1, y0, y1 = cu - 0.72, a - 0.02, v0, cv + 0.58
    chute = np.array([[F(u, v, 0.40 * float(smooth(y0 - 0.3, y1, v)) + 0.02) for u in np.linspace(x0 + 0.03, x1 - 0.03, 4)] for v in np.linspace(y1, y0 - 0.5, 8)])
    inside(h.solid, lambda i, j: chute[7 - j, i], range(4), range(8), 'wood')
    h.show.append(surface(chute[:, ::-1], 'gloss', tint=coat(MUSTARD, 'gloss')).on_vertices())
    h.show[-1] = m.upward(h.show[-1])
    for lo_, hi_ in (((x0 - 0.10, y0 - 0.05, -0.05), (x0, y1 + 0.10, 0.85)), ((x0 - 0.10, y1, -0.05), (x1, y1 + 0.10, 0.85))):
        rig.cube(h.solid, lo_, hi_, 'rail', 0.0, F(0, 0))
        h.show.append(F.put(slab(lo_, hi_, CREAM, 'gloss', 0.02), 0, 0))
    # 爪子
    up, drop_ = 1.35, 0.55
    low, high = -deep + 0.10, -deep + 0.10 + up
    P0, P1, P2, P3 = F(*D, low), F(*D, high), F(cu, cv, high), F(cu, cv, high - drop_)
    track, tm = [], []
    for p, q in ((P0, P1), (P1, P2), (P2, P3), (P3, P2), (P2, P1), (P1, P0)):
        n = max(2, int(np.linalg.norm(q - p) / 0.25))
        track += [p + (q - p) * i / n for i in range(n)]
    total = sum(np.linalg.norm(np.array(track[(i + 1) % len(track)]) - track[i]) for i in range(len(track)))
    speed = 1.75
    T = total / speed
    H = 4.3
    s = lane.Solid()
    b = np.arange(12) * np.pi / 6
    rig.prism(s, 0.20 * np.column_stack([np.cos(b), np.sin(b)]), 0.62, 0.95, 'metal')
    cable = tube(np.array([(0, 0, 0.9), (0, 0, H - low + 0.25)]), 0.035, 7, 'metal', 0.9)
    h.movers.append(dict(kind='track', axis=(0, 0, 1), origin=(0, 0, 0), track=np.array(track) - V(0, 0, 0.10), period=T, phase=0.0, solid=rig.pack(s), show=[join([m.claw(), cable]).on_vertices()], light=[F(0, 6.4, 2.0)]))
    ride = [P0 + Z * 0.02, P1 + Z * 0.02, P2 + Z * 0.02, P3 + Z * 0.02, F(cu, cv - 0.1, 0.62)]
    h.zones.append(dict(kind='carry', shape='cylinder', at=F(*D, -deep + 0.20), half=(0.46, 0.46, 0.24), path=[tuple(q) for q in ride], speed=speed, wait=0.0, exit=tuple(F.way(0, -0.6, -0.6)), period=T, phase=0.0, duty=0.22 / T))
    w.marks.append(dict(kind='beat', at=F(*D, 0.6), beat=['claw', T, 0.0, 0.5]))
    cabinet(w, F, a, v0, v1, H, D, C)
    # 果嶺：獎品口前面
    v2 = v0 - 0.5
    green = Polygon([(x0 - 0.2, v2), (a + 3.75, v2), (a + 3.75, -1.6), (a + 2.6, -2.9), (3.0, -2.9), (2.1, -1.9), (2.1, 1.7)]).buffer(-0.4).buffer(0.4, 6)
    green = shapely.unary_union([green, rect(x0 + 0.02, v2 - 1.0, x1 - 0.02, v2), rect(a + 2.05, v2 - 1.0, a + 3.75, v2)]).difference(rect(1.3, 1.0, x0 + 0.02, v2 + 1))
    cup = (4.3, -1.35)

    def edge(x, y):
        u, v = F.back(x, y)
        return 'flush' if v > v2 - 0.03 and x0 - 0.02 < u < x1 + 0.02 else 'lights'
    h.patch(F.shape(green), F.o[2], gates=[out.end], cup=tuple(F(*cup)[:2]), edge=edge, fillet=0, ground=False)
    for u, v, kind, yaw in ((5.2, 0.55, 'pig', 0.3), (3.1, -0.4, 'frog', -0.5)):
        h.show.append(F.put(m.plush(kind, 0.95), u, v, 0.0, yaw))
        h.round_solid(F(u, v), 0.34, 0.95, 'deep', 14)
    h.guide = [h.tee, F(0, v0), F(-0.3, 6.4), F(*D, -deep + 0.1), F(*D, 1.2), F(cu, cv, 1.2), F(cu, cv - 0.2, 0.5), F(cu + 0.2, v2, 0.1), F(4.0, 1.0), F(*cup)]
    h.fly = [F(-2.6, -4.6, 3.2), F(-1.6, -6.2, 4.2), F(2.6, -6.8, 4.8), F(6.8, -5.6, 4.4), F(8.8, -3.4, 3.4)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


def case(hole, path, out, up, ring, high=0.36, thick=0.18, skirt=0.3):
    """機台裡面的矮牆；往上是透明的玻璃，一樣擋得住球"""
    swept(hole, path, out, up, ring, high, thick, skirt, PINK, 'gloss')
    hole.curb_solid(path + out * 0.04 + up * high * 0.9, out, up, ring, 3.4, 0.08, 0.0, 'rail')


def cabinet(w, F, a, v0, v1, H, D, C):
    """夾娃娃機的外殼：四根柱子、上面一圈燈、斜斜一根大橫樑（鋼索藏在裡面）、旁邊的控制台"""
    P = []
    x, y0, y1 = a + 0.16, v0 - 0.16, v1 + 0.16
    for u in (-x, x):
        for v in (y0, y1):
            P += [slab((u - 0.17, v - 0.17, -BASE), (u + 0.17, v + 0.17, H + 0.55), RED, 'gloss', 0.05), m.bulbs(np.array([(u, v - 0.19 if v < 6 else v + 0.19, z) for z in np.arange(0.5, H, 0.45)]), 0.05)]
    for (p, q) in (((-x, y0), (x, y0)), ((x, y0), (x, y1)), ((x, y1), (-x, y1)), ((-x, y1), (-x, y0))):
        l = float(np.hypot(q[0] - p[0], q[1] - p[1]))
        yaw = np.arctan2(q[1] - p[1], q[0] - p[0])
        g = [slab((-l / 2, -0.13, 0.0), (l / 2, 0.13, 0.50), RED, 'gloss', 0.04), slab((-l / 2, -0.15, 0.17), (l / 2, 0.15, 0.33), CREAM, 'gloss', 0.02), m.bulbs(np.array([(k, -0.17, z) for k in np.arange(-l / 2 + 0.3, l / 2 - 0.2, 0.45) for z in (0.07, 0.43)]), 0.045)]
        P.append(join(g).turn(yaw).move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, H))
    P.append(m.marquee('夾娃娃機', 1.0, TEAL, CREAM, 0.5, 0.07).move(0, y0 - 0.12, H + 1.45))
    # 斜的大橫樑
    d = np.array(C) - D
    l = float(np.hypot(*d)) + 1.5
    c = (np.array(C) + D) / 2
    beam_ = join([slab((-l / 2, -0.34, 0), (l / 2, 0.34, 1.55), NAVY, 'gloss', 0.10), *[slab((-l / 2 + 0.2 + i * (l - 0.4) / 7, s_ * 0.345 - 0.008, 0.25), (-l / 2 + 0.2 + (i + 0.55) * (l - 0.4) / 7, s_ * 0.345 + 0.008, 1.30), (MUSTARD, CREAM)[i % 2], 'gloss', 0.004) for i in range(7) for s_ in (-1, 1)]])
    P.append(beam_.turn(np.arctan2(d[1], d[0])).move(*c, H + 0.10))
    for v in (y0, y1):
        P.append(tube(np.array([(c[0] + d[0] * (0.62 if v < c[1] else -0.62), c[1] + d[1] * (0.62 if v < c[1] else -0.62), H + 0.9), (c[0] + d[0] * (0.62 if v < c[1] else -0.62), v, H + 0.45)]), 0.10, 8, 'gloss', coat(STEEL, 'gloss')))
    # 玻璃的反光：幾條細細的白線
    for i, k in enumerate((-2.9, -2.45, 1.6)):
        P.append(m.film(mesh(np.array([(k, y0, 0.7), (k + 0.10, y0, 0.7), (k + 1.45, y0, 3.7), (k + 1.35, y0, 3.7)]), [[0, 1, 2, 3]], 'gloss', 180, coat('#eaf6fa', 'gloss'))))
    # 控制台
    P.append(join([slab((-0.95, -0.45, 0), (0.95, 0.45, 1.05), RED, 'gloss', 0.06), slab((-0.88, -0.52, 1.02), (0.88, 0.45, 1.16), CREAM, 'gloss', 0.04), tube(np.array([(-0.42, -0.05, 1.15), (-0.42, -0.05, 1.52)]), 0.035, 8, 'gloss', coat(STEEL, 'gloss')), m.orb((-0.42, -0.05, 1.60), 0.13, RED, 'gloss', 2),
                   lathe([(0, 0), (0.17, 0), (0.17, 0.05), (0.13, 0.10), (0, 0.11)], 18, 'gloss', coat(MUSTARD, 'gloss')).move(0.12, -0.05, 1.15), lathe([(0, 0), (0.17, 0), (0.17, 0.05), (0.13, 0.10), (0, 0.11)], 18, 'gloss', coat(TEAL, 'gloss')).move(0.55, -0.05, 1.15), m.critter('panda', TEAL, 'front').turn(np.pi).scale(1.2).move(-0.2, -1.0, 0.55), slab((-0.62, -1.4, 0), (0.22, -0.7, 0.55), NAVY, 'painted', 0.03)]).move(-3.0, y0 - 0.75, -BASE))
    w.add(F.put(join(P).on_vertices(), 0, 0))


# ── 7 打地鼠 ──
def h7(w):
    """斜斜的機台，地鼠輪流冒出來擋路，剛好在上面的球會被頂飛；金色的那隻守著洞口"""
    h = Hole(w, '打地鼠', 4, TURF)
    F = Frame(35.5, -36.5, BASE, 0.0)
    h.tee = F(0, 0)
    a, v0, v1, k = 4.1, 3.4, 15.2, np.tan(np.radians(6.9))
    zf = lambda u, v: k * np.maximum(v - v0, 0)
    s1 = h.strip(F.pts([(0, 1.1), (0, v0)]), 2.2, 'turf', left='lights', right='lights', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [s1.start], edge='lights', ground=False)
    spots = [(-2.35, 5.7), (0.0, 5.7), (2.35, 5.7), (-3.25, 7.75), (-1.15, 7.75), (1.15, 7.75), (3.25, 7.75), (-2.35, 9.8), (0.0, 9.8), (2.35, 9.8), (-1.15, 11.85), (1.15, 11.85)]
    cup, gold = (0.0, 14.0), (0.0, 12.85)
    R = 0.45
    body = rect(-a, v0, a, v1).buffer(-0.7).buffer(0.7, 6)
    body = shapely.unary_union([body, rect(-1.1, v0, 1.1, v0 + 1)])
    h.patch(F.shape(body), F.height(zf), gates=[s1.end], cup=tuple(F(*cup)[:2]), edge='moles', hole_edge='bare', holes=[F.disc(u, v, R + 0.035) for u, v in spots + [gold]], fillet=0, ground=False, grid=0.8)
    t = np.arange(16) * 2 * np.pi / 16
    for i, (u, v) in enumerate(spots + [gold]):
        g = i == len(spots)
        o = F(u, v, float(zf(u, v)))
        tilt = lambda r, z: np.array([(r * np.cos(q), r * np.sin(q), z + k * r * np.sin(q)) for q in t]) + o
        sld = lane.Solid()
        rig.hull(sld, np.vstack([tilt(R - 0.09, -0.012), tilt(R, -0.075), tilt(R, -1.0)]), 'rail')
        T, hold = (4.8, 0.43) if g else (4.0, 0.40)
        ph = 0.0 if g else (0.0, 0.42, 0.78, 0.60, 0.14, 0.88, 0.30, 0.52, 0.06, 0.70, 0.36, 0.92)[i]
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, 0.66 if g else 0.60), period=T, phase=ph, hold=hold, solid=rig.pack(sld), show=[m.mole(g, R).move(*(o - Z * 0.012))], light=[o + V(0, -0.8, 0.6)]))
        w.marks.append(dict(kind='beat', at=o + Z * 0.2, beat=['mole', T, ph, 0.30 if g else 0.18]))
        # 洞口一圈
        ring = np.array([(( R + 0.075) * np.cos(q), (R + 0.075) * np.sin(q), 0.006 + k * (R + 0.075) * np.sin(q)) for q in np.linspace(0, 2 * np.pi, 33)]) + o
        h.show.append(tube(ring, 0.045, 6, 'gloss', coat(MUSTARD if g else '#5f8a3a', 'gloss'), caps=None, squash=0.28).on_vertices())
        w.add(lathe([(R + 0.035, 0.0), (R + 0.035, -1.2)], 20, 'plaster', coat('#4a3425', 'plaster'), up=None).move(*o).on_vertices())
    # 機台：背板、計分表、兩支大槌子
    top = float(zf(0, v1))
    P = [slab((-a - 0.35, v1 + 0.20, -BASE), (a + 0.35, v1 + 0.75, top + 3.1), TEAL, 'gloss', 0.08), slab((-a - 0.05, v1 + 0.12, top + 0.55), (a + 0.05, v1 + 0.24, top + 2.75), CREAM, 'gloss', 0.03)]
    P += [m.marquee('打地鼠', 1.15, RED, CREAM, 0.5, 0.075).move(0, v1 + 0.40, top + 4.0)]
    for i, (text, u) in enumerate((('得分', -2.6), ('0 8 5', -0.2), ('時間', 2.0), ('07', 3.3))):
        P.append(m.words(text, 0.52 if i % 2 == 0 else 0.86, NAVY if i % 2 == 0 else RED, 0.02).move(u, v1 + 0.11, top + 1.65))
    P.append(m.bulbs(np.array([(u, v1 + 0.10, top + z) for u in np.arange(-a, a + 0.1, 0.44) for z in (0.68, 2.62)]), 0.055))
    w.add(F.put(join(P).on_vertices(), 0, 0))
    rig.cube(h.solid, (-a - 0.3, v1 + 0.18, 0), (a + 0.3, v1 + 0.6, top + 2.9), 'rail', 0.0, F(0, 0))
    w.add(F.put(m.mallet(2.9), a + 1.15, 5.2, -BASE, 1.9), F.put(m.mallet(2.9), -a - 1.0, 9.6, -BASE, -1.2))
    h.guide = [h.tee, F(0, v0), F(-1.1, 6.6, 0.3), F(0, 8.2, float(zf(0, 8.2))), F(1.15, 10.0, float(zf(0, 10))), F(1.0, 12.2, float(zf(0, 12.2))), F(*cup, float(zf(*cup)))]
    h.fly = [F(3.8, -3.6, 3.4), F(5.4, 3.0, 4.6), F(-3.4, 2.4, 5.2), F(-5.4, 9.0, 5.0), F(-2.6, 10.4, 3.8)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


def mole_side(hole, path, out, up, ring, high=0.34, thick=0.24):
    swept(hole, path, out, up, ring, high, thick, 1.25, RED, 'gloss')
    hole.show.append(m.bulbs(m.along(path + out * thick * 0.5 + up * (high + 0.03), 0.60), 0.055, level=1))


# ── 8 馬戲團 ──
def h8(w):
    """上平台、走鋼索（空中飛人會掃過來）、跳火圈，落在馬在繞圈的舞台上；掉下去就走底下的木屑路"""
    h = Hole(w, '馬戲團', 5, TURF)
    F = Frame(-46.5, 8.5, BASE, 0.0)
    h.tee = F(0, 0)
    H, y = 2.5, 10.4                     # 鋼索多高、在哪一條線上
    ux, uy = 1.9, 11.0                    # 鋼索的兩頭
    a = h.strip(F.pts([(0, 1.1), (0, 2.6), (0, 3.7, 0.18), (0, 6.4, H * 0.72), (0, 7.7, H * 0.985), (0, 8.4, H)]), ((0, 2.4), (1, 2.0)), 'turf', left='candy', right='candy', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='candy', ground=False)
    w_ = 0.56
    rope = h.strip(F.pts([(ux, y, H), (uy, y, H)]), w_, 'wood', left='bare', right='bare', ground=False, look='none')
    pa = rect(-1.7, 8.4, ux, 12.2)
    ea = lambda u, v: 'flush4' if (v < 8.44 and abs(u) < 1.02) or (u > ux - 0.03 and abs(v - y) < 1.0) else 'candy'
    h.patch(F.shape(pa), F.o[2] + H, gates=[a.end, rope.start], edge=lambda q, r: ea(*F.back(q, r)), fillet=0, ground=False)
    under(h, F, pa, H, 0.30, CREAM, 'painted')
    legs(w, F, ((-1.5, 8.7), (-1.5, 11.9), (1.65, 8.7), (1.65, 11.9)), H - 0.30, 0.12, RED)
    # 鋼索：一股一股扭在一起
    for i in range(5):
        d = (i - 2) * 0.112
        q = np.linspace(ux - 0.25, uy + 0.25, 60)
        h.show.append(F_tube(F, [(u, y + d, H - 0.058) for u in q], 0.060, (CREAM, MUSTARD)[i % 2]))
    # 對面的平台、往上翹的跳台
    ub = 13.6
    lipv, rise = 14.9, 0.46
    j = h.strip(F.pts([(ub, y, H), (ub + 0.4, y, H + 0.05), (lipv, y, H + rise)]), 1.5, 'wood', left='rail2', right='rail2', ground=False, look='gloss', tint=coat(MUSTARD, 'gloss'), under=('wood', 0.12))
    pb = rect(uy, y - 1.4, ub, y + 1.4)
    eb = lambda u, v: 'flush4' if (u < uy + 0.03 and abs(v - y) < 0.95) or (u > ub - 0.03 and abs(v - y) < 0.77) else 'candy'
    h.patch(F.shape(pb), F.o[2] + H, gates=[rope.end, j.start], edge=lambda q, r: eb(*F.back(q, r)), fillet=0, ground=False)
    under(h, F, pb, H, 0.30, CREAM, 'painted')
    legs(w, F, ((uy + 0.25, y - 1.95), (uy + 0.25, y + 1.95), (ub - 0.2, y - 1.95), (ub - 0.2, y + 1.95)), H - 0.42, 0.12, RED)
    for v in (-1.95, 1.95):
        w.add(tube(np.array([F(uy + 0.1, y + v, H - 0.40), F(ub, y + v, H - 0.40)]), 0.10, 8, 'gloss', coat(RED, 'gloss')).on_vertices())
    for u in (uy + 0.25, ub - 0.2):
        w.add(tube(np.array([F(u, y - 1.95, H - 0.40), F(u, y + 1.95, H - 0.40)]), 0.10, 8, 'gloss', coat(RED, 'gloss')).on_vertices())
    # 火圈
    hu, hz, hr = 16.25, H + 0.78, 0.98
    hoop = m.hoop(hr).turn(np.pi / 2).move(*F(hu, y, hz))
    h.show.append(hoop)
    n = 18
    c = np.array([F(hu, y + (hr + 0.02) * np.cos(q), hz + (hr + 0.02) * np.sin(q)) for q in np.linspace(0, 2 * np.pi, n + 1)])
    for i in range(n):
        rig.rod(h.solid, c[i], c[i + 1], 0.09, 'rail', 6)
    for v in (-hr - 0.35, hr + 0.35):
        w.add(m.striped(np.array([F(hu, y + v, -BASE), F(hu, y + v, hz + 0.5)]), 0.075, RED, CREAM, 2, 2.4, 10).on_vertices(), tube(np.array([F(hu, y + v, hz), F(hu, y + np.sign(v) * hr, hz)]), 0.045, 8, 'gloss', coat(STEEL, 'gloss')).on_vertices())
    rig.puff(w, F(hu, y, hz + hr), 'Fire', (0, 0, 0.8), (0.1, hr * 0.8, 0.1), 0.2, 0.26, 0.6, ('#ffb340', '#ff6a1a'), 2.0, 0.5, -0.6, 14)
    # 底下的木屑路：掉下來走這裡
    v3, v4 = y - 1.75, y + 1.75
    L1 = 15.2
    saw = '#ffdfae'
    G, ring_c, ring_r = 0.46, (21.6, y), 4.3
    enter = ring_c[0] - ring_r + 0.12
    up_ = h.strip(F.pts([(L1, y, 0), (L1 + 0.5, y, 0.03), (enter - 0.5, y, G * 0.95), (enter, y, G)]), 1.9, 'rough', left='flushw', right='flushw', ground=False, look='sand', tint=saw)
    low = rect(ux + 0.5, v3, L1, v4)
    h.patch(F.shape(low), F.o[2], 'rough', gates=[up_.start], edge='circus', fillet=0, ground=False, look='sand', tint=saw)
    for i, (u, v) in enumerate(((6.6, y - 0.75), (9.4, y + 0.80), (12.4, y - 0.70))):
        o = F(u, v)
        w.add(join([lathe([(0, 0), (0.60, 0), (0.63, 0.05), (0.50, 0.46), (0.54, 0.52), (0, 0.52)], 24, 'gloss', coat((RED, TEAL, NAVY)[i], 'gloss'), 40), m.film(lay(star(0.34), 0.52, MUSTARD, 0.004, 'gloss')), *[kit.plate(translate(star(0.11), 0, 0.27), -0.585, -0.560, 'gloss', coat(CREAM, 'gloss')).turn(q) for q in np.arange(8) * np.pi / 4]]).move(*o).on_vertices())
        h.round_solid(o, 0.62, 0.52, 'curb', 20, 0.54)
    # 空中飛人
    top = H + 5.3
    for i, (u, kind) in enumerate(((ux + 3.0, 'rabbit'), (ux + 6.2, 'frog'))):
        piv, l = F(u, y, top), 4.15
        sld = lane.Solid()
        q = np.array([(x_, v_, z_) for x_ in (-0.30, 0.30) for v_ in (-0.28, 0.28) for z_ in (-l - 0.98, -l - 0.1)])
        rig.hull(sld, q + piv, 'rail')
        rig.rod(sld, piv + V(-0.6, 0, -l), piv + V(0.6, 0, -l), 0.05, 'rail', 6)
        h.movers.append(dict(kind='swing', axis=tuple(F.way(1, 0)), origin=piv, period=3.6, phase=(0.0, 0.31)[i], amount=0.62, solid=rig.pack(sld), show=[m.trapeze(l, kind).move(*piv)], light=[F(u, y - 1.2, H + 1.0)]))
        w.marks.append(dict(kind='beat', at=piv - Z * l, beat=['swing', 1.8, 0.0, 0.25]))
    for u in (ux - 0.35, uy + 0.35):
        for v in (y - 1.25, y + 1.25):
            w.add(m.striped(np.array([F(u, v, H), F(u, v, top + 0.9)]), 0.09, RED, CREAM, 2, 1.6, 10).on_vertices(), m.orb(tuple(F(u, v, top + 1.0)), 0.16, MUSTARD, 'gloss', 2))
        w.add(tube(np.array([F(u, y - 1.25, top + 0.12), F(u, y + 1.25, top + 0.12)]), 0.08, 8, 'gloss', coat(NAVY, 'gloss')).on_vertices())
    w.add(tube(np.array([F(ux - 0.35, y, top + 0.05), F(uy + 0.35, y, top + 0.05)]), 0.07, 8, 'gloss', coat(NAVY, 'gloss')).on_vertices())
    w.add(m.pennants(F(ux - 0.35, y - 1.25, top + 0.8), F(uy + 0.35, y - 1.25, top + 0.8), 17, 0.9, 0.44, BRIGHT, 1), m.pennants(F(ux - 0.35, y + 1.25, top + 0.8), F(uy + 0.35, y + 1.25, top + 0.8), 17, 0.9, 0.44, BRIGHT, 4))
    # 舞台
    disc = Point(*ring_c).buffer(ring_r, 32)
    stage_ = disc.difference(rect(enter - 1, y - 6, enter, y + 6))
    cup = (ring_c[0] + 1.15, y + 1.25)

    def edge(q, r):
        u, v = F.back(q, r)
        return 'ringside'
    h.patch(F.shape(stage_), F.o[2] + G, gates=[up_.end], cup=tuple(F(*cup)[:2]), edge=edge, fillet=0, ground=False, tint='#c9d977')
    band = Point(0, 0).buffer(3.5, 24).difference(Point(0, 0).buffer(3.42, 24))
    h.show.append(F.put(flat_on(lay(band, 0.0, CREAM, 0.008, 'painted')), *ring_c, G))
    # 海獅在正中間頂球
    o = F(*ring_c, G)
    w.add(m.seesaw_seal().turn(-np.pi / 2).move(*o))
    h.round_solid(o, 0.64, 1.6, 'rail', 20, 0.54)
    # 兩匹馬繞圈
    rr, speed = 2.95, 1.9
    n = 40
    path = np.array([F(ring_c[0] + rr * np.cos(q), ring_c[1] + rr * np.sin(q), G) for q in np.arange(n) * 2 * np.pi / n])
    for i, (color, saddle, rider) in enumerate((('#fbf6ea', RED, 'cat'), ('#e7b27c', TEAL, 'chick'))):
        sld = lane.Solid()
        rig.hull(sld, m.oval(0.27, 0.80, 14, 3.0).tolist() + (m.oval(0.27, 0.80, 14, 3.0) + [0, 0.05, 1.15]).tolist(), 'curb')
        g = join([m.horse(color, saddle).move(0, 0, 0.06), m.critter(rider, NAVY, 'up').scale(0.78).turn(np.pi).move(0, -0.05, 0.84)])
        h.movers.append(dict(kind='track', axis=(0, 0, 1), origin=(0, 0, 0), track=path, period=2 * np.pi * rr / speed, phase=i / 2 + 0.1, solid=rig.pack(sld), show=[g.on_vertices()], light=[o + V(0, -2.2, 0.9)]))
        w.marks.append(dict(kind='beat', at=o, beat=['gallop', 0.62, i * 0.5, 0.16]))
    h.guide = [h.tee, *middle(a, 9), F(0.6, y, H), F(ux, y, H), F(uy, y, H), F(ub, y, H), F(lipv, y, H + rise), F(hu, y, hz), F(18.6, y, G + 0.4), F(ring_c[0] - 1.6, y + 0.6, G), F(ring_c[0] - 0.2, y + 1.6, G), F(*cup, G)]
    h.fly = [F(3.6, -3.6, 3.4), F(5.0, 3.2, 6.0), F(8.0, 4.0, 5.4), F(15.0, 4.6, 5.6), F(18.4, 4.0, 4.4), F(26.4, y - 3.4, 3.6)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


def F_tube(F, pts, r, color, layer='gloss'):
    return tube(np.array(F.pts(pts)), r, 8, layer, coat(color, layer), caps=layer).on_vertices()


def circus_side(hole, path, out, up, ring, high=0.62, thick=0.16, skirt=0.3):
    """木屑路兩邊：高一點的紅白條紋板子"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / 0.42)))
    for i in range(n):
        q = np.array([i, i + 1]) * s[-1] / n
        c, o, u = at(q, path), at(q, out), at(q, up)
        lo = [c[0] - Z * skirt, c[1] - Z * skirt, c[1] + u[1] * high, c[0] + u[0] * high]
        pts = np.array(lo + [a + b * thick for a, b in zip(lo, (o[0], o[1], o[1], o[0]))])
        hole.show.append(rig_hull_part(pts, (RED, CREAM)[i % 2], 'painted'))
    hole.show.append(tube(path + out * thick * 0.5 + up * (high + 0.02), 0.075, 8, 'gloss', coat(MUSTARD, 'gloss'), caps='gloss').on_vertices())


def ringside(hole, path, out, up, ring, high=0.36, thick=0.42, skirt=0.62):
    """舞台的圍邊：一塊一塊紅色藍色的箱子，上面有軟墊"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'curb')
    k = len(hole.show)
    curbs.stone(hole, path, out, up, ring, high, thick, skirt, 0, '#ffffff', 0.95, 1.25, 'gloss', cap=None, mortar=hexa('#3a2a2a') * 0.5)
    part = hole.show[k]
    n = len(part.p) // 24
    c = np.array([coat((RED, NAVY)[i % 2], 'gloss') for i in range(n)])
    part.tint = np.repeat(c, 24, 0) * (0.5 + 0.5 * part.tint / np.maximum(part.tint.mean(), 1e-6))
    hole.show.append(tube(path + out * thick * 0.5 + up * (high + 0.01), 0.15, 8, 'cloth', coat(MUSTARD, 'cloth'), caps='cloth', squash=0.5).on_vertices())


# ── 9 雲霄飛車 ──
def h9(w):
    """穿過排隊的欄杆，看號誌升起來的時候上鏈條；飛完一圈，轉轍器會決定你去哪一邊"""
    h = Hole(w, '雲霄飛車', 5, TURF)
    F = Frame(24.5, -12.0, BASE, 0.0)
    h.tee = F(0, 0)
    q0, q1 = 2.4, 9.6
    sx = -1.8                                  # 上車的那一邊
    a = h.strip(F.pts([(0, 1.1), (0, q0)]), 2.2, 'turf', left='lights', right='lights', ground=False)
    pad(h, F, 0, 0, 3.0, 2.2, [a.start], edge='lights', ground=False)
    sec = lambda wide, t: gutter_section(wide, 0.30, 0.55, 5)
    tall = lambda wide, t: gutter_section(wide, 0.30 + 0.16 * float(smooth(0.10, 0.28, t) * (1 - smooth(0.80, 0.95, t))), 0.55, 5)
    first = lambda wide, t: gutter_section(wide, 0.02 + 0.28 * float(smooth(0, 0.25, t)), 0.55, 5)

    def deep_(wide, t, a=0.0, b_=0.10):
        """翻圈、山丘：兩邊捲高一點，球左右晃也不會甩出去"""
        k_ = float(smooth(a, a + b_, t) * (1 - smooth(1 - b_, 1.0, t)))
        return gutter_section(wide, 0.30 + 0.24 * k_, 0.55 - 0.27 * k_, 5)
    look = dict(look='gloss', tint=coat('#3e4654', 'gloss'), left='lip', right='lip', ground=False)
    W = 1.15
    st = h.strip(F.pts([(sx, q1), (sx, q1 + 1.2)]), 1.9, 'wood', left='rail2', right='rail2', ground=False, look='wood', tint=coat(WOOD, 'wood'))
    queue = rect(-3.2, q0, 3.2, q1)
    h.patch(F.shape(queue), F.o[2], gates=[a.end, st.start], edge='lights', fillet=0, ground=False)
    for (u0, u1, v) in ((-3.2, 0.55, 4.7), (0.0, 3.2, 7.1)):
        rope_fence(h, w, F, u0, u1, v)
    # 號誌、上坡的鏈條
    top, run = 8.2, 15.0
    s0 = q1 + 1.2
    lift = h.strip(F.pts([(sx, s0), (sx, s0 + 0.7, 0.10), (sx, s0 + 2.2, 0.86), (sx, s0 + run - 2.4, top - 0.62), (sx, s0 + run - 0.8, top - 0.02), (sx, s0 + run, top)]), ((0, 1.9), (0.12, W), (1, W)), 'metal', section=first, after=st, **look)
    v9 = s0 + run
    w.marks.append(dict(kind='train', at=F(sx, s0 + run * 0.4, top * 0.4), size=5.0))
    belt = 3.4
    n = 5
    for i in range(n):
        z = lambda t: float(np.interp(t, [s0, s0 + 0.7, s0 + 2.2, s0 + run - 2.4, s0 + run], [0, 0.10, 0.86, top - 0.62, top]))
        c0, c1 = s0 + 0.2 + i * (run - 0.2) / n, s0 + 0.2 + (i + 1) * (run - 0.2) / n
        h.zones.append(dict(kind='belt', shape='box', at=F(sx, (c0 + c1) / 2, (z(c0) + z(c1)) / 2 + 0.1), half=(W / 2 + 0.1, (c1 - c0) / 2, (z(c1) - z(c0)) / 2 + 0.35), yaw=F.yaw, push=tuple(F.way(0, belt * 0.88)), limit=34.0))
    # 頂上往右轉半圈
    R1 = 2.9
    k = np.linspace(0, np.pi, 11)
    arc1 = [(sx + R1 - R1 * np.cos(q), v9 + 0.6 + R1 * np.sin(q), top - 0.95 * q / np.pi) for q in k]
    ux = sx + 2 * R1
    t1 = h.strip(F.pts([(sx, v9, top), *arc1]), W, 'metal', bank=((0, 0), (0.2, 12), (0.8, 12), (1, 0)), section=sec, after=lift, **look)
    vb = v9 + 0.6
    r = 1.95
    vl = vb - 12.2                              # 翻圈的地方
    low = 1.0
    zt = arc1[-1][2]
    drop_ = h.strip(F.pts([(ux, vb, zt), (ux, vb - 1.0, zt - 0.10), (ux, vb - 2.4, zt - 1.1), (ux, vb - 6.4, low + 1.55), (ux, vb - 8.4, low + 0.22), (ux, vb - 9.8, low), (ux, vl, low)]), W, 'metal', section=sec, after=t1, **look)
    h.zones.append(dict(kind='belt', shape='box', at=F(ux, vl + 1.45, low + 0.25), half=(W / 2 + 0.1, 1.25, 0.5), yaw=F.yaw, push=tuple(F.way(0, -10.6)), limit=60.0))
    # 翻一圈，順便往右讓一條軌道
    n = 44
    th = np.linspace(0, 2 * np.pi, n)
    dx = 1.65
    sh = dx * (th - np.sin(th)) / (2 * np.pi)
    c = np.array([F(ux + s_, vl - r * np.sin(q), low + r * (1 - np.cos(q))) for s_, q in zip(sh, th)])
    d = unit(np.gradient(c, axis=0))
    d[[0, -1]] = F.way(0, -1)
    up = np.array([F.way(0, np.sin(q), np.cos(q)) for q in th])
    right = unit(np.cross(d, up))
    up = np.cross(right, d)
    x, z = (np.array(q) for q in zip(*[deep_(W, t) for t in np.linspace(0, 1, n)]))
    rings = c[:, None] + right[:, None] * x[:, :, None] + up[:, None] * z[:, :, None]
    rings[0] = drop_.end
    lo = lane.Strip(rings, 'metal', 'lip', 'lip', coat('#3e4654', 'gloss'), kit.chart(), 0)
    lo.look = 'gloss'
    h.add_strip(lo, False)
    # 往左轉半圈，回頭往北，兩個小山丘
    uy = ux + dx
    R2 = 4.0
    v5 = vl - 3.0
    h.zones.append(dict(kind='belt', shape='box', at=F(uy, vl - 1.5, low + 0.25), half=(W / 2 + 0.1, 1.1, 0.5), yaw=F.yaw, push=tuple(F.way(0, -7.2)), limit=60.0))
    arc2 = [(uy + R2 - R2 * np.cos(q), v5 - R2 * np.sin(q), low + 0.25 * float(np.sin(q))) for q in k]
    uz = uy + 2 * R2
    t2 = h.strip(F.pts([(uy, vl, low), *arc2, (uz, v5 + 1.2, low)]), W, 'metal', bank=((0, 0), (0.12, 0), (0.30, -46), (0.76, -46), (0.93, 0), (1, 0)), section=tall, start=lo.end, **look)
    # 轉完彎的球會跳：皮帶只推得到貼著軌道的，另外加一股風
    h.zones.append(dict(kind='belt', shape='box', at=F(uz, v5 + 1.3, low + 0.35), half=(W / 2 + 0.1, 1.3, 0.55), yaw=F.yaw, push=tuple(F.way(0, 5.7)), limit=60.0))
    h.zones.append(dict(kind='push', shape='box', at=F(uz, v5 + 1.3, low + 0.45), half=(W / 2 + 0.1, 1.3, 0.65), yaw=F.yaw, push=tuple(F.way(0, 30.0)), limit=5.4))
    hills = [(uz, v5 + 1.2, low), (uz, v5 + 2.9, low + 0.36), (uz, v5 + 4.7, low + 0.82), (uz, v5 + 6.5, low + 0.40), (uz, v5 + 8.0, low + 0.02), (uz, v5 + 9.3, low + 0.24), (uz, v5 + 10.6, low + 0.42), (uz, v5 + 12.0, low + 0.14), (uz, v5 + 13.4, low - 0.20)]
    t3 = h.strip(F.pts(hills), W, 'metal', section=deep_, after=t2, **look)
    ve = v5 + 13.4
    zg = low - 0.24
    for s_ in (lift, t1, drop_, lo, t2, t3):
        backing(h, s_.rings, '#3e4654')
        g = s_.rings
        mid = g[:, len(g[0]) // 2]
        nn = unit(np.cross(g[:, -1] - g[:, 0], np.gradient(mid, axis=0)))
        nn = nn * np.sign(nn[:1, 2:] if abs(nn[0, 2]) > 0.2 else 1.0) if s_ is not lo else nn * np.sign((nn[0] @ Z))
        h.show.append(m.coaster_rail(mid, nn, 1.32, 0.06, True, RED if s_ is not lo else MUSTARD, 0.75))
    columns(w, [(lift, 2.6), (t1, 2.3), (drop_, 2.6), (t2, 2.5), (t3, 2.7)])
    loop_frame(w, F, ux + dx / 2, vl, low, r)
    # 終點的大平台：中間一道分岔，轉轍器左右擺
    y0 = ve
    Yp = Polygon([(uz - 0.75, y0), (uz + 0.75, y0), (uz + 0.95, y0 + 1.4), (uz + 4.0, y0 + 5.2), (uz + 4.0, y0 + 11.6), (uz - 7.6, y0 + 11.6), (uz - 7.6, y0 + 4.4), (uz - 3.6, y0 + 3.2), (uz - 0.95, y0 + 1.4)])
    bowl, br, bd = (uz - 4.6, y0 + 7.4), 2.5, 0.36
    zf = lambda u, v: zg - bd * (0.5 + 0.5 * np.cos(np.pi * np.clip(np.hypot(u - bowl[0], v - bowl[1]) / br, 0, 1)))
    green = Yp.buffer(-0.5).buffer(0.5, 6)
    green = shapely.unary_union([green, rect(uz - 0.72, y0, uz + 0.72, y0 + 1.0)])
    h.patch(F.shape(green), F.height(zf), cup=tuple(F(*bowl)[:2]), edge=lambda q, e: 'flush' if F.back(q, e)[1] < y0 + 0.03 else 'lights', fillet=0, ground=False, grid=0.55)
    # 中間的牆：右邊那一條要繞過牆頭才回得來
    wall_ = [(uz - 0.10, y0 + 3.1), (uz + 0.25, y0 + 5.0), (uz + 0.35, y0 + 9.4)]
    fence_wall(h, w, F, wall_, zg)
    # 轉轍器
    T = 8.0
    piv = F(uz - 0.10, y0 + 3.05, zg)
    sld = lane.Solid()
    l = 1.75
    rig.hull(sld, np.array([(x_, y_, z_) for x_, y_ in ((-0.10, 0.0), (0.10, 0.0), (0.07, -l), (-0.07, -l)) for z_ in (0.02, 0.46)]) @ kit.rot(0.40).T + piv, 'rail')
    blade = join([slab((-0.09, -l, 0.03), (0.09, 0.05, 0.42), MUSTARD, 'gloss', 0.03), *[slab((-0.095, -l + 0.2 + i_ * 0.42, 0.06), (0.095, -l + 0.40 + i_ * 0.42, 0.39), INK, 'gloss', 0.004) for i_ in range(4)], lathe([(0, 0), (0.22, 0), (0.22, 0.44), (0.16, 0.52), (0, 0.52)], 18, 'gloss', coat(RED, 'gloss'))]).turn(0.40).move(*piv).on_vertices()
    h.movers.append(dict(kind='gate', axis=(0, 0, 1), origin=piv, period=T, phase=0.0, amount=-0.80, hold=0.42, solid=rig.pack(sld), show=[blade], light=[piv + V(0, -1.2, 0.8)]))
    w.marks.append(dict(kind='beat', at=piv, beat=['switch', T / 2, 0.0, 0.5]))
    # 站上的號誌：跟轉轍器同一個節奏。上鏈條之後 17.7 秒到轉轍器，手臂舉起來的時候上車就會走左邊（好的那一邊）
    ride = 17.65
    sg = F(sx - 1.35, q1 + 0.7, 0)
    arm = join([slab((0, -0.05, -0.11), (1.15, 0.05, 0.11), RED, 'gloss', 0.02), slab((0.78, -0.056, -0.112), (0.92, 0.056, 0.112), CREAM, 'gloss', 0.004), m.orb((0, 0, 0), 0.12, NAVY, 'gloss', 1)]).move(*(sg + Z * 2.55))
    sld = lane.Solid()
    rig.cube(sld, (0, -0.05, -0.1), (1.1, 0.05, 0.1), 'rail', 0.0, sg + Z * 2.55)
    h.movers.append(dict(kind='gate', axis=(0, 1, 0), origin=sg + Z * 2.55, period=T, phase=(0.5 + (ride + 0.25) / T) % 1.0, amount=-0.95, hold=0.42, solid=rig.pack(sld), show=[arm.on_vertices()], light=[sg + V(0.5, -0.8, 2.6)]))
    w.add(join([tube(np.array([(0, 0.1, -BASE), (0, 0.1, 3.3)]), 0.08, 10, 'gloss', coat(CREAM, 'gloss')), m.orb((0, 0.1, 3.36), 0.13, RED, 'gloss', 1), lathe([(0, 0), (0.24, 0), (0.24, 0.1), (0, 0.1)], 14, 'gloss', coat(NAVY, 'gloss')).move(0, 0.1, -BASE)]).move(*sg).on_vertices())
    station(w, F, sx, q1, s0)
    # 右邊那條路上的障礙：停著的車廂
    for i, (u, v, yaw) in enumerate(((uz + 2.6, y0 + 7.8, 0.35), (uz - 2.2, y0 + 10.7, 1.45))):
        o = F(u, v, zg)
        w.add(m.coaster_car((TEAL, PLUM)[i], (('pig', RED), ('cat', MUSTARD)) if i == 0 else (('panda', TEAL), ('frog', RED)), True).turn(yaw).move(*o))
        rig.hull(h.solid, np.vstack([m.oval(0.52, 0.92, 14, 4.0, 0.0), m.oval(0.50, 0.90, 14, 4.0, 0.72), [(0.35, 1.3, 0.1), (-0.35, 1.3, 0.1), (0.3, 1.3, 0.55), (-0.3, 1.3, 0.55)]]) @ kit.rot(yaw).T + o, 'rail', 60)
    skirt_legs(w, F, green, zg)
    h.guide = [h.tee, F(0, 3.4), F(1.7, 4.7), F(0.2, 5.9), F(-1.6, 7.1), F(sx, q1), *middle(lift, 9), *middle(t1, 9, 0), *middle(drop_, 9, 0)[1:], *middle(lo, 13, 0)[1:-1], *middle(t2, 11, 0), *middle(t3, 11, 0)[1:],  F(uz - 0.9, y0 + 2.6, zg), F(uz - 2.6, y0 + 5.2, zg), F(*bowl, zg - bd)]
    h.fly = [F(3.8, -3.6, 3.6), F(-5.0, 6.0, 6.0), F(-5.6, 18.0, 11.0), F(9.0, 4.0, 7.0), F(17.6, 6.0, 7.4), F(uz + 5.0, y0 + 1.0, 5.6), F(uz - 1.0, y0 + 1.6, 4.2)]
    h.sign, h.sign_z = (F(-2.5, 0.1), 0.35), 0.0
    return h


def rope_fence(h, w, F, u0, u1, v):
    """排隊的紅龍：金色的柱子、紅色的繩子；底下有一道擋板"""
    rig.cube(h.solid, (u0, v - 0.09, -0.02), (u1, v + 0.09, 0.30), 'rail', F.yaw, F(0, 0))
    P = [slab((u0, v - 0.09, -0.02), (u1, v + 0.09, 0.26), NAVY, 'gloss', 0.02), slab((u0, v - 0.10, 0.24), (u1, v + 0.10, 0.30), MUSTARD, 'gloss', 0.015)]
    n = max(2, int(round((u1 - u0) / 1.5)))
    x = np.linspace(u0 + 0.16, u1 - 0.12, n + 1)
    for i in range(n + 1):
        P.append(lathe([(0, 0.28), (0.10, 0.28), (0.05, 0.36), (0.035, 0.42), (0.035, 0.92), (0.07, 0.96), (0.07, 1.02), (0, 1.06)], 14, 'gloss', coat('#e4b23c', 'gloss')).move(x[i], v, 0))
        if i:
            t = np.linspace(0, 1, 9)
            P.append(tube(np.column_stack([x[i - 1] + (x[i] - x[i - 1]) * t, np.full(9, v), 0.92 - 0.26 * 4 * t * (1 - t)]), 0.035, 7, 'cloth', coat(RED, 'cloth')))
    w.add(F.put(join(P).on_vertices(), 0, 0))


def columns(w, strips, color=CREAM):
    """軌道底下的柱子"""
    for s_, every in strips:
        g = s_.rings
        mid = g[:, len(g[0]) // 2]
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=1))]
        for q in np.arange(every * 0.6, s[-1] - 0.3, every):
            c = np.array([np.interp(q, s, mid[:, k]) for k in range(3)])
            z = c[2] - 0.42
            if z > 0.4:
                r = 0.10 + 0.006 * z
                w.add(join([tube(np.array([(c[0], c[1], 0), (c[0], c[1], z)]), r, 9, 'gloss', coat(color, 'gloss')), lathe([(0, 0), (0.30, 0), (0.30, 0.10), (0.18, 0.22), (0, 0.22)], 12, 'plaster', coat('#c9c2b4', 'plaster')).move(c[0], c[1], 0)]).on_vertices())


def loop_frame(w, F, u, v, z, r):
    """翻圈的架子：兩邊各一個 A 字"""
    for s_ in (-1, 1):
        o = V(u + s_ * 1.9, v, 0)
        for e in (-1, 1):
            w.add(tube(np.array([F(o[0], o[1] + e * 1.9, -BASE), F(o[0] - s_ * 0.25, o[1], z + 2 * r + 0.75)]), 0.11, 9, 'gloss', coat(CREAM, 'gloss')).on_vertices())
        w.add(tube(np.array([F(o[0] - s_ * 0.10, o[1] - 0.95, 2.6), F(o[0] - s_ * 0.10, o[1] + 0.95, 2.6)]), 0.07, 8, 'gloss', coat(SKY, 'gloss')).on_vertices())
    w.add(tube(np.array([F(u - 1.7, v, z + 2 * r + 0.70), F(u + 1.7, v, z + 2 * r + 0.70)]), 0.11, 9, 'gloss', coat(CREAM, 'gloss')).on_vertices(), F.put(kit.plate(star(0.75), -0.09, 0.09, 'gloss', coat(MUSTARD, 'gloss')).on_vertices(), u, v, z + 2 * r + 1.55))


def fence_wall(h, w, F, pts, z, high=0.42, thick=0.20):
    """一道彎彎的矮牆，頭是圓的"""
    c = spline(np.array([(u, v, 0) for u, v in pts]), step=0.4)[:, :2]
    for i in range(len(c) - 1):
        seg = np.array(LineString(c[i:i + 2]).buffer(thick / 2, quad_segs=4).exterior.coords)
        q = np.array([F(*e)[:2] for e in seg])
        rig.prism(h.solid, q, F.o[2] + z - 0.05, F.o[2] + z + high, 'rail')
    g = [m.striped(np.column_stack([c, np.full(len(c), high)]), 0.11, RED, CREAM, 2, 2.6, 12)]
    d = unit(np.gradient(c, axis=0))
    o = np.column_stack([d[:, 1], -d[:, 0]]) * thick / 2
    for k in (-1, 1):
        s = surface(np.stack([np.column_stack([c + o * k, np.full(len(c), e)]) for e in (-0.02, high)]), 'gloss', tint=coat(CREAM, 'gloss'))
        if (s.n[:len(c), :2] * o * k).sum(1).mean() < 0:
            s.f, s.n = s.f[:, ::-1], -s.n
        g.append(s)
    w.add(F.put(join(g).on_vertices(), 0, 0, z))


def station(w, F, u, v0, v1):
    """上車的站：棚子、招牌"""
    P = []
    for s_ in (-1, 1):
        for v in (v0 + 0.1, v1 + 0.9):
            P.append(m.striped(np.array([(u + s_ * 1.55, v, -BASE), (u + s_ * 1.55, v, 3.1)]), 0.09, TEAL, CREAM, 2, 2.0, 10))
    P.append(m.awning(4.0, 2.6, 0.55, TEAL, CREAM, 9).move(u, v1 + 1.3, 3.75))
    P.append(m.marquee('雲霄飛車', 0.72, NAVY, CREAM, 0.42, 0.06).move(u, v0 - 0.45, 4.05))
    w.add(F.put(join(P).on_vertices(), 0, 0))


def skirt_legs(w, F, shape, z):
    """平台外面一圈格子板，裡面看不到"""
    q = shapely.geometry.polygon.orient(shape.buffer(-0.12)).exterior
    n = int(q.length / 0.55)
    pts = np.array([q.interpolate(i / n, normalized=True).coords[0] for i in range(n + 1)])
    P = []
    for i in range(n):
        a, b = pts[i], pts[i + 1]
        for x, y in ((a, b), (b, a)):
            P.append(tube(np.array([(*x, -BASE), (*y, z - 0.10)]), 0.028, 5, 'painted', coat(CREAM, 'painted'), caps=None))
    g = np.stack([np.column_stack([pts * [1, 1] , np.full(len(pts), k)]) for k in (-BASE, z - 0.05)])
    s = surface(g, 'painted', tint=coat(TEAL, 'painted') * 0.55)
    d = np.gradient(pts, axis=0)
    o = np.column_stack([d[:, 1], -d[:, 0]])
    s.p[:, :2] -= np.tile(unit(o) * 0.05, (2, 1))
    if (s.n[:len(pts), :2] * o).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    w.add(F.put(join(P + [s]).on_vertices(), 0, 0))


HOLES = [h1, h2, h3, h4, h5, h6, h7, h8, h9]


# ── 園區 ──
def carpet(shape, z, tint, layer, grid=2.4, dense=0.45):
    """一塊地面"""
    p, f, _ = rig.sheet(shape, z, grid, (0.3,), exact=True)
    g = m.upward(kit.Part(p, f, None, p[:, :2] / kit.REPEAT[layer], layer, hexa(tint) if isinstance(tint, str) else tint))
    return flat_on(g, dense)


CAROUSEL, PLAZA = (9.6, -14.0), (-0.6, -6.6)


def ground(w, holes):
    """石板廣場、草地（修成一條一條的）、路邊的矮緣石"""
    (x0, y0), (x1, y1) = w.size
    line = lambda pts, r: LineString(pts).buffer(r, quad_segs=6)
    disc = lambda c, r: Point(*c).buffer(r, 24)
    paths = shapely.unary_union([line([(1.4, -44), (1.4, -8)], 3.1), disc(PLAZA, 6.2), disc(CAROUSEL, 7.0), line([(1.4, -20), (CAROUSEL[0], CAROUSEL[1])], 2.2),
                                 line([(-52, -39.6), (46, -39.6)], 2.2), line([(-14.5, -39), (-14.5, -10), (0, -8)], 2.2), line([(26.5, -39), (26.5, -18), (12, -12)], 2.2), line([(46, -40), (46, -14)], 2.6),
                                 line([(-32.0, -39), (-32.0, -11), (-14, -9)], 2.0), line([(-14, -9), (-14, 8), (-13, 26)], 2.2), line([(-51.0, -39), (-51.0, 25), (-44, 30), (-14, 28), (14, 27.5)], 2.0), line([(14.5, -8), (15.0, 28), (46, 31)], 2.2), line([(46, -16), (47.5, 31)], 2.0),
                                 disc((47.0, -14.5), 4.2), disc((-13.5, 31.0), 6.0), disc((2.0, 31.5), 6.0), disc((15, 5), 3.4), disc((-32.5, 31.5), 8.4)]).buffer(-0.5).buffer(0.5).simplify(0.02)
    all_ = rect(x0 + 2, y0 + 2, x1 - 2, y1 - 2)
    paths = paths.intersection(all_)
    paths = shapely.unary_union([Polygon(g.exterior, [r for r in g.interiors if Polygon(r).area > 6]) for g in getattr(paths, 'geoms', [paths])])
    w.add(carpet(paths, 0.0, coat('#b89a72', 'plaster'), 'plaster', 2.4, 0.5), tiles(paths))
    # 廣場的花紋：一圈一圈的彩色磚
    for c, rs in ((PLAZA, (2.4, 4.6)), (CAROUSEL, (5.7,)), ((2.0, 31.5), (4.8,)), ((-13.5, 31.0), (5.0,)), ((47.0, -14.5), (3.3,))):
        for i, r in enumerate(rs):
            w.add(flat_on(lay(disc(c, r).difference(disc(c, r - 0.42)), 0.0, ('#c9785a', '#6fa79b')[i % 2], 0.008, 'plaster'), 0.6))
    curb = paths.buffer(0.18, quad_segs=4).difference(paths).intersection(all_)
    w.add(flat_on(lay(curb, 0.05, '#f1e6cf', 0.0, 'plaster'), 0.5))
    lawn = all_.difference(paths.buffer(0.17, quad_segs=4))
    a, tone = np.radians(18), ('#7fb04e', '#8dbd59')
    d = np.array([np.cos(a), np.sin(a)])
    n = np.array([-d[1], d[0]])
    for k, i in enumerate(range(-34, 34)):
        c = n * (i + 0.5) * 2.3
        band = Polygon([c - d * 90 - n * 1.15, c + d * 90 - n * 1.15, c + d * 90 + n * 1.15, c - d * 90 + n * 1.15])
        g = lawn.intersection(band)
        g = shapely.unary_union([q for q in getattr(g, 'geoms', [g]) if q.geom_type == 'Polygon' and q.area > 0.02])
        if not g.is_empty:
            w.add(carpet(g, 0.03, tone[k % 2], 'turf', 2.6, 0.45))
    return paths, lawn


def tiles(shape, size=1.25, gap=0.045, z=0.007):
    """廣場的地磚：一塊一塊深淺差一點，兩排錯開"""
    x0, y0, x1, y1 = shape.bounds
    shapely.prepare(shape)
    rng = np.random.default_rng(3)
    tone = [coat(c, 'plaster') for c in ('#f2e2c4', '#ebd3ab', '#f5e9d3', '#e6caa0', '#efd9b6')]
    P, F_, C, k = [], [], [], 0
    for j in range(int((y1 - y0) / size) + 1):
        for i in range(-1, int((x1 - x0) / size) + 1):
            a = x0 + (i + 0.5 * (j % 2)) * size
            b = y0 + j * size
            q = rect(a + gap / 2, b + gap / 2, a + size - gap / 2, b + size - gap / 2)
            if not shape.intersects(q):
                continue
            c = tone[rng.integers(5)] * rng.uniform(0.95, 1.04)
            for g in ([q] if shape.contains(q) else getattr(q.intersection(shape), 'geoms', [q.intersection(shape)])):
                if g.geom_type != 'Polygon' or g.area < 0.02:
                    continue
                pts = np.array(shapely.geometry.polygon.orient(Polygon(g.exterior).simplify(0.01)).exterior.coords)[:-1]
                if len(pts) == 4 and shape.contains(q):
                    f = np.array([[0, 1, 2], [0, 2, 3]])
                else:
                    pts, f = m._tri(Polygon(pts))
                P.append(np.column_stack([pts, np.full(len(pts), z)])), F_.append(f + k), C.append(np.tile(c, (len(pts), 1)))
                k += len(pts)
    p = np.concatenate(P)
    g = kit.Part(p, np.concatenate(F_), np.tile(V(0, 0, 1), (len(p), 1)), p[:, :2] / kit.REPEAT['plaster'], 'plaster', np.concatenate(C))
    g.film[:] = 1
    return flat_on(g, 0.5)


def far(w):
    """園區外面：圍一圈樹籬和樹林，更遠是矮矮的山丘"""
    (x0, y0), (x1, y1) = w.size
    hills = rig.mountains(w, high=20.0, reach=460.0, seed=5, layer='leaf', rings=30, sides=170, rough=0.75, start=30.0)
    # 磨圓一點：山丘不要尖尖的
    from scipy.ndimage import uniform_filter
    z = hills.p[:, 2].reshape(30, 171)
    soft = uniform_filter(z, (5, 9), mode=('nearest', 'wrap'))
    k = np.linspace(0, 1, 30)[:, None]
    hills.p[:, 2] = (z * (1 - smooth(0.12, 0.35, k)) + soft * smooth(0.12, 0.35, k)).ravel()
    q = surface(hills.p.reshape(30, 171, 3), 'leaf')
    hills.n = q.n if q.n[:, 2].mean() > 0 else -q.n
    hills.tint = hexa('#6f9a52') * np.clip(0.9 + 0.35 * kit.N0(hills.p, 0.03, 3), 0.6, 1.3)[:, None]
    hills.coarse = 1e9
    w.add(hills)
    ring = rect(x0 - 62, y0 - 62, x1 + 62, y1 + 62).buffer(18).difference(rect(x0 + 0.5, y0 + 0.5, x1 - 0.5, y1 - 0.5))
    e = 1.0
    band = rect(x0 + e, y0 + e, x1 - e, y1 - e)
    wall = kit.thin(m.hedge(band.buffer(1.3, join_style='mitre').difference(band.buffer(0.2, join_style='mitre')).difference(rect(-4.4, y0 - 5, 7.2, y0 + 4)), 2.7, '#4f8a3c').on_vertices(), 0.4)
    wall.coarse = 1e9
    w.add(wall)
    woods = rig.canopy(w, ring, hills, 3, ('#5f9446', '#6fa34c', '#528a43', '#86ad55'), 2.1, 4.6, (2.2, 3.5), -9.0, 0.42)
    # 靠近樹籬的先壓低，往外才慢慢長高：側面的洞藏在樹籬後面
    d = shapely.distance(shapely.points(woods.p[:, :2]), rect(x0, y0, x1, y1))
    woods.p[:, 2] = np.where(d < 24, woods.p[:, 2] * (0.18 + 0.82 * smooth(1, 24, d)), woods.p[:, 2])
    woods.coarse = 1e9
    w.add(woods)


def ride(h, part, origin, light, solid_at, **k):
    """佈景裡會動的東西也掛在某一洞底下，跟機關同一個時鐘；碰撞只有一小塊，埋在裡面"""
    s = lane.Solid()
    c = np.asarray(solid_at, float)
    rig.cube(s, c - 0.05, c + 0.05, 'rail')
    h.movers.append(dict(origin=np.asarray(origin, float), solid=rig.pack(s), show=[part], light=[np.asarray(light, float)], **k))


def dress(w, holes):
    paths, lawn = ground(w, holes)
    put = lambda part, x, y, yaw=0.0, z=0.0, s=1.0: w.add(part.put((x, y, z), yaw, s))
    names = {h.name: h for h in holes}
    any_ = lambda n: names.get(n) or holes[0]
    # 旋轉木馬
    cx, cy = CAROUSEL
    put(m.carousel_base(), cx, cy)
    ride(any_('大力士'), m.carousel_deck().move(cx, cy, 0.10), (cx, cy, 0.1), (cx, cy - 5.5, 1.6), (cx, cy, 1.0), kind='spin', axis=(0, 0, 1), period=17.0, phase=0.0)
    w.blocks.append((cx - 3.4, cx + 3.4, cy - 3.4, cy + 3.4, 4.6))
    w.marks.append(dict(kind='beat', at=V(cx, cy, 2.0), beat=['carousel', 12.0, 0.0, 0.5]))
    # 自由落體
    dx, dy = 47.0, -14.5
    put(m.drop_tower(), dx, dy)
    ride(any_('打地鼠'), m.drop_seats().move(dx, dy, 1.2), (dx, dy, 1.2), (dx - 2.2, dy, 3.0), (dx, dy, 1.6), kind='slide', axis=(0, 0, 1), **{'from': (0, 0, 0)}, to=(0, 0, 14.4), period=15.0, phase=0.0, hold=0.18)
    w.blocks.append((dx - 1.7, dx + 1.7, dy - 1.7, dy + 1.7, 16.0))
    # 飛天鞦韆
    sx, sy = -13.5, 31.0
    put(join([lathe([(0, 0), (1.5, 0), (1.5, 0.5), (1.2, 0.62), (0.42, 0.9), (0.36, 6.0), (0, 6.0)], 24, 'gloss', coat(RED, 'gloss'), 40), m.bulbs([(0.40 * np.cos(q), 0.40 * np.sin(q), z) for z in np.arange(1.2, 5.0, 0.5) for q in np.arange(6) * np.pi / 3], 0.05)]).on_vertices(), sx, sy)
    ride(any_('馬戲團'), m.swing_top().move(sx, sy, 6.6), (sx, sy, 6.6), (sx, sy - 5.5, 4.0), (sx, sy, 6.8), kind='spin', axis=(0, 0, 1), period=7.0, phase=0.0)
    w.blocks.append((sx - 1.2, sx + 1.2, sy - 1.2, sy + 1.2, 6.5))
    # 大帳篷、鬼屋、大門
    put(m.big_top(), -32.5, 33.0, 0.25)
    w.blocks.append((-38, -27, 28, 38, 7.0))
    put(m.haunted(), 2.0, 37.6, 0.0)
    w.blocks.append((-2.6, 6.6, 34.4, 41, 6.0))
    put(m.entrance(), 1.4, -41.6, np.pi)
    # 攤位：（種類, x, y, 面向）
    stalls = ((3.2, 2.4, 2.5, RED, CREAM, '爆米花', CREAM, 'popcorn', 'bear', RED, 6.6, -40.4, -np.pi / 2), (3.0, 2.3, 2.5, PINK, WHITE, '棉花糖', WHITE, 'candy', 'rabbit', TEAL, -13.4, -14.2, 2.3),
              (3.4, 2.4, 2.6, TEAL, CREAM, '丟彩球', CREAM, 'balls', 'panda', RED, 22.6, -23.0, 0.9), (3.0, 2.3, 2.5, MUSTARD, WHITE, '冰淇淋', WHITE, 'candy', 'pig', NAVY, 11.0, 5.4, np.pi / 2), (3.4, 2.4, 2.6, NAVY, CREAM, '娃娃屋', CREAM, 'plush', 'koala', MUSTARD, -10.6, 9.6, np.pi / 2),
              (3.2, 2.4, 2.5, ORANGE, CREAM, '炸薯條', CREAM, 'popcorn', 'frog', RED, -50.4, 30.6, -0.8), (3.0, 2.3, 2.5, SKY, WHITE, '汽水', WHITE, 'balls', 'chick', RED, 49.6, 2.0, -np.pi / 2))
    for ww, d, hh, c1, c2, name, body, goods, who, shirt, x, y, yaw in stalls:
        put(m.booth(ww, d, hh, c1, c2, name, body, goods, who, shirt), x, y, yaw)
        w.blocks.append((x - 1.3, x + 1.3, y - 1.3, y + 1.3, 3.2))
    # 路燈和旗子
    lamps = []
    for i, y in enumerate(np.arange(-36.0, -12, 7.4)):
        for s_ in (-1, 1):
            lamps.append((1.4 + s_ * 3.0, y, BRIGHT[(i * 2 + (s_ > 0)) % 8]))
        a, b = V(1.4 - 3.0, y, 3.35), V(1.4 + 3.0, y, 3.35)
        w.add(m.pennants(a, b, 9, 0.55, 0.42, BRIGHT, i))
    lamps += [(x, y, c) for (x, y), c in zip(((-14.5, -33), (-14.5, -22), (-32, -30), (-32, -18), (26.5, -33), (26.5, -20), (43.0, -30), (43.8, -6), (15.0, 14), (15.0, 23), (-14, 1), (-13.4, 14), (-50.8, -8), (-50.8, 6), (-23, 29.5), (-5.6, 28.4), (9.4, 28.6), (30, 30.4), (47.4, 14)), BRIGHT * 3)]
    for i, (x, y, c) in enumerate(lamps):
        put(m.lamp_post(3.6, NAVY, c), x, y, (0.0, np.pi)[i % 2])
        w.blocks.append((x - 0.12, x + 0.12, y - 0.12, y + 0.12, 3.6))
    # 花圃
    beds = [Point(PLAZA).buffer(1.55, 16), rect(-3.6, -31, -2.6, -25).buffer(0.2), rect(-3.6, -20, -2.6, -14).buffer(0.2), rect(5.2, -26.6, 6.2, -21.4).buffer(0.2), Point(-8.6, 28.6).buffer(1.3, 12), Point(11.4, 32.0).buffer(1.4, 12), rect(-31.0, -13.6, -26.2, -12.6).buffer(0.25), Point(15.0, 5.0).buffer(1.35, 14), rect(27.6, 29.6, 34.0, 30.6).buffer(0.2)]
    for i, b in enumerate(beds):
        w.add(m.flower_bed(b, i, [(RED, MUSTARD, WHITE), (PINK, WHITE, PLUM), (MUSTARD, ORANGE, RED), (SKY, WHITE, PINK)][i % 4], 4.6))
    # 樹
    # 樹不要擋到球道、開場飛行的鏡頭、發球時站的地方
    lens = [LineString([q[:2] for q in [h.tee - 5.5 * V(-np.sin(h.yaw), np.cos(h.yaw), 0), h.tee, *h.fly]]).buffer(2.6) for h in holes]
    keep = shapely.unary_union(lens + [shapely.unary_union([o[0] for o in h.outlines]).buffer(2.2) for h in holes] + [paths.buffer(0.9)] + [rect(a - 1.4, c - 1.4, b + 1.4, d + 1.4) for a, b, c, d, _ in w.blocks if b - a > 0.5] + [b.buffer(1) for b in beds])
    rng = np.random.default_rng(12)
    trees = [m.tree(*q) for q in ((4.4, 1), (3.7, 2, '#7fb456'), (5.0, 3, '#5f9c46'), (3.3, 4, '#8fbe5a'))]
    spots = []
    for _ in range(4000):
        x, y = rng.uniform(-50, 50), rng.uniform(-40.5, 40.5)
        if len(spots) >= 58 or keep.contains(Point(x, y)) or any(np.hypot(x - a, y - b) < 4.0 for a, b in spots) or not lawn.contains(Point(x, y).buffer(0.8)):
            continue
        spots.append((x, y))
    for i, (x, y) in enumerate(spots):
        put(trees[i % 4].copy(), x, y, i * 1.7, 0.0, rng.uniform(0.85, 1.15))
        w.blocks.append((x - 0.2, x + 0.2, y - 0.2, y + 0.2, 2.0))
    # 圍欄
    (x0, y0), (x1, y1) = w.size
    e = 2.6
    for a, b in (((x0 + e, y0 + e, 0), (1.4 - 5.8, y0 + e, 0)), ((1.4 + 5.8, y0 + e, 0), (x1 - e, y0 + e, 0)), ((x1 - e, y0 + e, 0), (x1 - e, y1 - e, 0)), ((x1 - e, y1 - e, 0), (x0 + e, y1 - e, 0)), ((x0 + e, y1 - e, 0), (x0 + e, y0 + e, 0))):
        w.add(m.fence(a, b, 1.05, 0.40))
    # 長椅、垃圾桶、氣球、逛街的動物
    for i, (x, y, yaw) in enumerate(((-1.0, -28.6, np.pi / 2), (-1.0, -17.4, np.pi / 2), (4.0, -10.2, -2.4), (-14.5, -27.6, np.pi / 2), (24.7, -28.0, np.pi / 2), (12.0, -5.6, 2.6), (-12.0, 20.0, -np.pi / 2), (17.0, 18.6, -np.pi / 2), (-5.6, 33.4, 0.9), (45.0, 8.0, np.pi / 2))):
        put(m.bench((TEAL, RED, NAVY)[i % 3]), x, y, yaw), put(m.bin_((RED, MUSTARD, TEAL)[i % 3]), x + 1.45 * np.cos(yaw), y + 1.45 * np.sin(yaw), yaw)
    for i, (x, y) in enumerate(((4.4, -36.9), (-16.6, -9.6), (12.9, -21.0), (44.0, -20.2), (-7.6, 26.0), (17.4, 2.0), (-41.0, 28.6))):
        put(m.balloons(9 + i % 3, 3.3, i), x, y, i)
    kinds, arms = tuple(m.FUR), ('down', 'up', 'down', 'front')
    crowd = ((-0.6, -34.2, 0.3), (0.3, -33.6, 0.6), (2.9, -29.2, 1.4), (0.4, -23.0, 2.6), (2.6, -19.4, -2.2), (3.2, -20.0, -2.6), (-3.8, -9.6, -0.8), (2.6, -5.0, 2.2), (-5.0, -3.4, 3.0), (5.4, -8.8, 0.9), (13.9, -16.4, -1.9), (14.4, -11.6, -1.5), (15.0, -8.6, -2.4), (26.9, -25.6, 1.5), (25.9, -24.4, 1.2), (-14.0, -18.0, 0.4), (-15.2, -16.4, 0.8), (-31.4, -24.0, -1.4), (43.2, -17.2, -1.2), (44.2, -11.4, -1.9), (-14.6, 4.8, 1.2), (-13.4, 10.4, 1.4), (15.4, 9.6, 2.9), (14.4, 21.0, -0.4), (0.2, 28.6, 3.0), (3.6, 29.2, 2.8), (-17.8, 28.4, 0.6), (-26.6, 27.2, 0.2), (-49.8, 14.0, -1.4), (46.6, 22.0, 1.4), (-9.0, -39.0, 0.2), (12.0, -39.4, -0.5))
    for i, (x, y, yaw) in enumerate(crowd):
        put(m.crowd_spot(kinds[(i * 5) % 8], BRIGHT[(i * 3) % 8], 0.92 + 0.16 * ((i * 7) % 5) / 4, arms[i % 4]), x, y, yaw)
    far(w)


def build(pick=None):
    w = World('park', None, ((-54, -44), (54, 44)))
    w.snowy, w.moss, w.cover, w.rough = False, 0.0, 'sand', 0.0
    w.tune = dict(glow=2.0, tree=True)
    w.lamps, w.clear, w.planted = [], [], []
    f = functools.partial
    w.styles.update(candy=candy, lights=lights, bare=bare, tongue=tongue, shoe=shoe, bumper=bumper, flush=f(flush, skirt=0.10), rail=f(swept, high=0.30, thick=0.16, skirt=0.3, color=CREAM),
                    deck=deck_side, drop=drop_side, drop4=f(drop_side, skirt=0.42), lip=lip, wall=wall_only, cloudy=cloudy, board=board_side, case=case, moles=mole_side, circus=circus_side, ringside=ringside, flush4=f(flush, skirt=0.34), flushw=f(wall_only, high=0.4, thick=0.14, skirt=0.4), rail2=f(swept, high=0.34, thick=0.14, skirt=0.3, color=RED, layer='gloss'))
    w.sun = dict(toward=(-0.55, -0.45, 0.70), power=5.0, color=(1.0, 0.92, 0.78), angle=0.7)
    w.sun_flat = 0.70

    def light():
        import stage
        return stage.sky((0.36, 0.58, 1.0), (0.92, 0.94, 0.92), 1.15)
    w.sky_light = light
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
        n = pick[i] if pick else i + 1
        w.add(rig.tee_sign(n, h.name, h.par, base=coat('#c08a52', 'wood'), plate=(RED, '#1f7f7c', '#c9862a')[i % 3], snow=False).put((at[0], at[1], getattr(h, 'sign_z', 0.0)), h.yaw + yaw))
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
