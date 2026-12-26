"""大廚房：玩具房的後半場。星期天早上的流理台，陽光從大窗戶斜斜照進來。

  北（+y）：窗戶，窗台下一排瓶瓶罐罐
  左邊：10 砧板（往南）　前面：11 吐司機（往東）　中間：14 生日蛋糕
  右邊：12 蛋盒（往北）、13 平底鍋（往南）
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
import kitchen_models as m
import lane
import rig
from kit import Part, V, hexa, join, lathe, mesh, smooth, surface, unit
from kitchen_models import BERRY, INK, PINK, STEEL, WHITE, Z, coat, flat_on, lay, slab
from lane import Hole
from rig import Frame, pad
from toys import flush, refine, swept
from world import World

TURF = '#a6cf63'
CAKE = V(-7.0, 9.0, 0.0)


def polar(deg, r, z=0.0):
    a = np.radians(deg)
    return V(CAKE[0] + r * np.cos(a), CAKE[1] + r * np.sin(a), z)


# ── 這張地圖自己的邊 ──
def veggies(hole, path, out, up, ring, high=0.24, thick=0.34, skirt=0.2):
    """蔬菜一根接一根當邊"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    rng = np.random.default_rng(curbs._seed(path))
    _, at = curbs._walk(path)
    q = curbs.cuts(path, 1.5, 3.0, rng, 0.04, 0.45)
    last = -1
    for i, (a, b) in enumerate(zip(q[:-1], q[1:])):
        e = np.array([a + 0.03, b - 0.03])
        x, y = at(e, path) + at(e, out) * 0.17 + at(e, up) * 0.13
        if rng.random() < 0.5:
            x, y = y, x
        d = y - x
        l = float(np.linalg.norm(d))
        k = int(rng.integers(4))
        k = (k + 1) % 4 if k == last else k
        last = k
        if l < 1.0:
            g = join([m.coin(0.17, l / max(1, round(l / 0.11)) * 0.92, ('cucumber', 'carrot')[i % 2], j).turn(np.pi / 2, 1).move((j + 0.04) * l / max(1, round(l / 0.11)), 0, 0) for j in range(max(1, round(l / 0.11)))])
        else:
            g = (lambda: m.carrot(l, 0.165, i), lambda: m.asparagus(l, 0.125, i), lambda: join([m.scallion(l, 0.085, i).move(0, -0.07, -0.02), m.scallion(l * 0.96, 0.08, i + 9).move(0.02, 0.08, 0.0)]), lambda: m.chili(l, 0.15, i))[k]()
        hole.show.append(g.turn(-np.arcsin(np.clip(d[2] / l, -1, 1)), 1).turn(np.arctan2(d[1], d[0])).move(*x).on_vertices())


def crusty(hole, path, out, up, ring, high=0.20, thick=0.30, skirt=1.0):
    """吐司邊"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    prof = np.array([(0.0, -0.01), (0.03, high * 0.6), (0.10, high * 0.95), (thick * 0.55, high), (thick * 0.9, high * 0.7), (thick * 1.05, 0.0), (thick * 1.12, -skirt * 0.35), (thick * 1.05, -skirt * 0.75), (thick * 0.75, -skirt)])
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    o = np.vstack([out[:-1], out[:1]]) if ring else out
    g = p[:, None] + o[:, None] * prof[None, :, :1] + Z * prof[None, :, 1:]
    s = surface(g, 'plaster')
    if (s.n * np.repeat(o, 9, 0)).sum(-1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    k = np.tile(np.arange(9), len(p))
    s.p[:, 2] += 0.02 * kit.N0(s.p, 0.8, 2) * (k > 0)
    tone = np.array([0.55, 0.35, 0.18, 0.10, 0.12, 0.30, 0.45, 0.30, 0.15])[k]
    s.tint = m.blend(np.clip(tone + 0.35 * kit.N0(s.p, 0.9, 3), 0, 1), coat('#7d4116', 'plaster'), coat('#c98a45', 'plaster'))
    hole.show.append(s.on_vertices())


def cream(hole, path, out, up, ring, high=0.34, thick=0.42, color=WHITE, every=0.50, solid=True):
    """一朵一朵擠出來的奶油"""
    if solid:
        hole.curb_solid(path, out, up, ring, high, thick, 0.3, 'curb')
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    s, at = curbs._walk(p)
    n = max(1, int(round(s[-1] / every)))
    o = np.vstack([out[:-1], out[:1]]) if ring else out
    end = 0 if ring else 0.10          # 頭尾的不要擠到隔壁的坡道上
    for i in range(n):
        q = np.array([end + (i + 0.5) * (s[-1] - 2 * end) / n])
        c, d = at(q, p)[0], at(q, o)[0]
        hole.show.append(m.swirl(every * 0.54, high * 1.32, color, i, 6, 20).move(*(c + d * max(thick * 0.5, every * 0.55) - Z * 0.02)).on_vertices())


def pulp(hole, path, out, up, ring, high=0.34, thick=0.30, skirt=1.0):
    """蛋盒的邊：紙漿壓出來的，圓圓的、外面斜斜下去"""
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail')
    prof = np.array([(0.0, -0.02), (0.02, high * 0.6), (0.07, high * 0.94), (thick * 0.5, high), (thick * 0.93, high * 0.94), (thick * 1.02, high * 0.7), (thick * 1.06, high * 0.4), (thick * 0.9, high * 0.34), (thick * 1.0, -skirt * 0.5), (thick * 1.15, -skirt)])
    p = np.vstack([path[:-1], path[:1]]) if ring else path
    o = np.vstack([out[:-1], out[:1]]) if ring else out
    s = surface(p[:, None] + o[:, None] * prof[None, :, :1] + Z * prof[None, :, 1:], 'plaster', tint=PULP * 0.97)
    if (s.n * np.repeat(o, 10, 0)).sum(-1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    s.tint = s.tint * (0.92 + 0.14 * kit.N0(s.p, 1.6, 3))[:, None]
    hole.show.append(s.on_vertices())


PULP = coat('#8d97b5', 'plaster')


def wall_only(hole, path, out, up, ring, high=0.3, thick=0.2, skirt=0.3, mat='rail'):
    hole.curb_solid(path, out, up, ring, high, thick, skirt, mat)


# ── 共用 ──
def lie(h, part, dense=1.0):
    h.show.append(flat_on(part, dense))
    return h.show[-1]


def dyed(h, pick, mat):
    """剛鋪好的那一塊，一部分換成別的材質。`pick`：(每一面的中心) → 是不是"""
    p, f, old, styles = h.pieces[-1]
    mid = np.asarray(p, float)[f].mean(1)
    k = np.full(len(f), lane.MAT[old] if isinstance(old, str) else 0, np.uint8) if isinstance(old, str) else np.array(old, np.uint8)
    k[pick(mid)] = lane.MAT[mat]
    h.pieces[-1] = (p, f, k, styles)


def topping(h, shape, zf, make, layer='plaster', grid=0.4, dense=1.4, rims=(0.12, 0.35)):
    """球道的樣子自己畫：切成小三角形，顏色照 `make(點, 離邊多遠)`"""
    p, f, d = rig.sheet(shape, 0.0, grid, rims, exact=True)
    p[:, 2] = zf(p[:, 0], p[:, 1]) if callable(zf) else zf
    g = m.upward(Part(p, f, None, p[:, :2] / kit.REPEAT[layer], layer, make(p, d)))
    return lie(h, g, dense)


def blade_solid(solid, prof, thick, turn):
    """刀的碰撞：一小段一小段的凸包。`turn`：把點擺到定位"""
    x, lo, hi = prof
    for i in range(0, len(x) - 1, 2):
        j = slice(i, min(i + 3, len(x)))
        rig.hull(solid, turn(m.blade_hull(x[j], lo[j], hi[j], thick)), 'metal')


# ── 10 砧板 ──
def h1(w):
    """從握把上的吊孔旁邊過去，看準兩把刀抬起來的時候衝過去，掉進沙拉盤，再等洋蔥圈的缺口轉過來"""
    h = Hole(w, '砧板', 4, TURF)
    F = Frame(-28.0, 28.6, 0.0, np.pi)
    B = 1.55
    h.tee = F(0, 0, B)
    long = 20.6
    board = Polygon([(-1.55, -1.7), (1.55, -1.7), (1.55, 4.2), (5.2, 7.2), (5.2, long), (-5.2, long), (-5.2, 7.2), (-1.55, 4.2)]).buffer(-0.7).buffer(0.7, 8)
    hang = Point(0, 3.25).buffer(0.52, 14)

    def side(x, y):
        u, v = F.back(x, y)
        return 'drop' if v > long - 0.25 and abs(u) < 4.4 else 'veggies'
    top = board.buffer(0.85, 8).intersection(rect(-9, -9, 9, long))          # 砧板比球道大一圈，菜擺在上面
    h.patch(F.shape(board.union(rect(-4.4, long - 1.2, 4.4, long))), B, 'wood', edge=side, holes=[F.shape(hang)], hole_edge='drop', fillet=0, ground=True, look='none')
    # 一條一條拼起來的木板
    tone = ('#c98f52', '#a86a35', '#d6a164', '#8f5429', '#c98f52', '#ba7b40')
    x = np.linspace(-6.05, 6.05, 10)
    base = lay(F.shape(top.difference(hang)), F.o[2] + B - 0.02, '#5c3518', 0.0, 'wood')
    base.film[:] = 0
    lie(h, base, 0.6)
    for i in range(9):
        q = top.difference(hang).intersection(rect(x[i] + 0.012, -9, x[i + 1] - 0.012, 99))
        for piece in getattr(q, 'geoms', [q]):
            g = lay(F.shape(piece), F.o[2] + B, tone[(i * 5 + 1) % 6], 0.0, 'wood')
            g.film[:] = 0
            g.uv = np.column_stack([g.p[:, 1], g.p[:, 0]]) / kit.REPEAT['wood'] + i * 0.37
            lie(h, g, 1.3)
    ring = np.array(shapely.geometry.polygon.orient(top).exterior.coords)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(ring, axis=0), axis=1))]
    q = np.unique(np.concatenate([s, np.arange(0, s[-1], 0.45)]))
    ring = np.column_stack([np.interp(q, s, ring[:, k]) for k in (0, 1)])
    d = np.gradient(ring, axis=0)
    o = unit(np.column_stack([d[:, 1], -d[:, 0]]))
    g = np.stack([[F(*(a + b * e), z) for a, b in zip(ring, o)] for e, z in ((0.0, B), (0.05, B - 0.02), (0.10, B - 0.09), (0.12, 0.8), (0.10, 0.24), (0.0, 0.16))], 1)
    rim = surface(g, 'wood', tint=coat('#a76c38', 'wood'))
    if (rim.n * np.repeat([F.way(*b) for b in o], 6, 0)).sum(-1).mean() < 0:
        rim.f, rim.n = rim.f[:, ::-1], -rim.n
    h.show.append(rim.on_vertices())
    a = np.linspace(0, 2 * np.pi, 33)
    well = surface(np.stack([[F(0.52 * np.cos(t), 3.25 + 0.52 * np.sin(t), z) for t in a] for z in (B, B - 0.7, 0.1)]), 'wood', tint=coat('#8a5529', 'wood'))
    c = F(0, 3.25, 0)
    if ((well.p - c)[:, :2] * well.n[:, :2]).sum(1).mean() > 0:
        well.f, well.n = well.f[:, ::-1], -well.n
    h.show.append(well.on_vertices())
    # 主廚刀：刀尖不離開砧板，刀跟一直剁
    v1, tip = 9.8, -5.25
    base_ = F(tip + 10.55, v1, B)
    pivot = base_ + V(10.1, 0, 0.30)
    up = np.radians(15.5)
    R = lambda p, a_: (np.asarray(p, float) - V(10.1, 0, 0.30)) @ np.array([[np.cos(a_), 0, np.sin(a_)], [0, 1, 0], [-np.sin(a_), 0, np.cos(a_)]]).T + pivot
    s = lane.Solid()
    blade_solid(s, m.CHEF, 0.16, lambda p: R(p, up))
    rig.hull(s, R(kit.corners((-5.0, -0.36, 1.0), (0.0, 0.36, 1.86)), up), 'rail')
    knife = m.chef_knife()
    knife.p, knife.n = R(knife.p, up), (knife.n @ np.array([[np.cos(up), 0, np.sin(up)], [0, 1, 0], [-np.sin(up), 0, np.cos(up)]]).T)
    T1 = 3.6
    h.movers.append(dict(kind='swing', axis=(0, 1, 0), origin=pivot, period=T1, amount=-up, hold=0.42, phase=0.0, solid=rig.pack(s), show=[knife.on_vertices()], light=[F(0, v1, B + 3.4)]))
    w.marks.append(dict(kind='beat', at=F(0, v1, B + 0.3), beat=['chop', T1, -0.42 * 0.30, 0.8]))
    # 中式菜刀：從另一邊
    v2 = 15.2
    base_ = F(-5.15, v2, B)
    yaw = np.pi
    grip = V(-3.9, 0, 2.6)
    M = kit.rot(yaw)
    piv2 = base_ + M @ grip
    up2 = np.radians(14)

    def G(p, a_):
        q = np.asarray(p, float) - grip
        q = q @ np.array([[np.cos(a_), 0, np.sin(a_)], [0, 1, 0], [-np.sin(a_), 0, np.cos(a_)]]).T
        return q @ M.T + piv2
    s = lane.Solid()
    blade_solid(s, m.CLEAVER, 0.17, lambda p: G(p, -up2))
    rig.hull(s, G(kit.corners((-3.8, -0.3, 2.25), (0.0, 0.3, 2.95)), -up2), 'rail')
    axe = m.cleaver()
    n = axe.n @ np.array([[np.cos(-up2), 0, np.sin(-up2)], [0, 1, 0], [-np.sin(-up2), 0, np.cos(-up2)]]).T @ M.T
    axe.p, axe.n = G(axe.p, -up2), n
    T2 = 2.7
    h.movers.append(dict(kind='swing', axis=tuple(M @ V(0, 1, 0)), origin=piv2, period=T2, amount=up2, hold=0.45, phase=0.3, solid=rig.pack(s), show=[axe.on_vertices()], light=[F(-2.0, v2, B + 4.4)]))
    w.marks.append(dict(kind='beat', at=F(-2.0, v2, B + 0.3), beat=['chop', T2, 0.3 - 0.45 * 0.30, 0.65]))
    # 砧板上的菜
    put = lambda part, u, v, yaw=0.0, z=0.0: h.show.append(F.put(part, u, v, B + z, yaw).on_vertices())
    for u, v, r, kind in ((-2.6, 7.7, 0.72, 'cucumber'), (2.9, 8.0, 0.66, 'carrot'), (0.5, 12.5, 0.78, 'cucumber'), (-3.3, 12.2, 0.60, 'radish'), (3.7, 12.7, 0.62, 'carrot')):
        put(m.coin(r, 0.34, kind, int(v * 7)), u, v, v)
        h.round_solid(F(u, v, B), r, 0.34, 'rail', 18)
    put(m.tomato(0.66, 1), 1.95, v2 + 0.1, 0.4)
    h.round_solid(F(1.95, v2 + 0.1, B), 0.62, 1.1, 'rail', 18)
    put(kit.thin(m.broccoli(0.95, 2), 0.35), 4.45, v2 - 0.1)
    h.round_solid(F(4.45, v2 - 0.1, B), 0.70, 1.9, 'deep', 16)
    for i, (u, v) in enumerate(((-3.9, 18.4), (3.4, 18.6))):
        put(m.garlic(0.62, i) if i == 0 else m.tomato(0.50, 5), u, v, i)
        h.round_solid(F(u, v, B), 0.48, 0.9, 'rail', 14)
    for i in range(26):
        rng = np.random.default_rng(90 + i)
        u, v = rng.uniform(-5.6, 5.6), rng.uniform(6.6, 20.0)
        if abs(abs(u) - 5.45) < 0.35:
            put(m.orb((0, 0, 0.035), (0.05, 0.10, 0.035), ('#6fae3f', '#e2701a', '#f4f0d8')[i % 3], 'gloss', 1), u, v, rng.uniform(0, 6))
    # 沙拉盤：上面兩圈會轉的紅洋蔥，正中間鋪一片萵苣
    R0, H = 6.0, 1.28
    vc = long + 0.95 + R0 + 0.30
    P = F(0, vc, 0.0)
    fl = 0.16
    bed = Point(0, vc).buffer(R0 - 1.0, 24)
    cup = (0.0, vc)
    h.patch(F.shape(bed), fl, 'turf', cup=tuple(F(*cup)[:2]), edge='bare', fillet=0, grid=0.7, ground=True, look='none')
    q = np.linspace(0, np.pi / 2, 8)
    prof = np.column_stack([R0 - 1.0 + 1.0 * np.sin(q), fl + H - 0.16 - (H - 0.16) * np.cos(q)])
    prof = np.vstack([prof, [(R0 + 0.06, H + 0.02), (R0 + 0.22, H + 0.05), (R0 + 0.34, H - 0.02)]])
    ang = np.linspace(0, 2 * np.pi, 65)
    grid = np.stack([[P + V(r * np.cos(a_), r * np.sin(a_), z) for a_ in ang] for r, z in prof])
    f = np.array([[i * 65 + j, i * 65 + j + 1, (i + 1) * 65 + j + 1, (i + 1) * 65 + j] for i in range(len(prof) - 1) for j in range(64)])
    g = grid.reshape(-1, 3)[f]
    if np.cross(g[:, 1] - g[:, 0], g[:, 2] - g[:, 0])[:, 2].sum() < 0:
        f = f[:, ::-1]
    h.solid.add(grid.reshape(-1, 3), f, 'stone')
    salad(w, h, P, prof, fl, F(*cup)[:2])
    # 砧板尾端到盤子裡：不讓球卡在縫裡
    lip = np.array([F(-4.4, long, B), F(4.4, long, B), F(4.4, long + 0.55, B - 0.35), F(-4.4, long + 0.55, B - 0.35)])
    h.solid.add(lip, np.array([[0, 1, 2, 3], [3, 2, 1, 0]]), 'wood')
    tray = mesh(np.vstack([lip, lip - Z * 0.10]), np.array([[0, 1, 2, 3], [7, 6, 5, 4], [3, 2, 6, 7]]), 'gloss', 30, coat(STEEL, 'gloss'))
    h.show.append(tray.on_vertices())
    c = P + Z * fl
    for r, high, thick, spans, T, seed in ((3.75, 0.72, 0.34, [(q0 + 14.5, q0 + 105.5) for q0 in (0, 120, 240)], 21.0, 1), (2.15, 0.58, 0.30, [(q0 + 19, q0 + 161) for q0 in (0, 180)], -15.0, 2)):
        s = lane.Solid()
        m.onion_solid(s, c, r, high, thick, spans)
        h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=c, period=T, phase=0.0, solid=rig.pack(s), show=[m.onion(r, high, thick, spans, seed).move(*c).on_vertices()], light=[c + V(0, 0, 2.0)]))
    h.guide = [h.tee, F(-1.0, 3.2, B), F(-0.4, 6.0, B), F(-0.7, 9.8, B), F(-1.6, 13.0, B), F(-1.4, 15.2, B), F(-0.4, 18.6, B), F(0, long, B), F(0, vc - 4.6, fl), h.cup]
    h.fly = [F(4.5, -5.0, 6.2), F(7.5, 5.0, 7.0), F(6.0, 14.0, 6.4), F(5.4, 21.0, 6.4), F(-3.0, 24.0, 5.4)]
    h.sign, h.sign_z = (F(-2.9, 0.1), 0.35), 0.0
    return h


def salad(w, h, P, prof, fl, cup):
    """深盤：白的，外面一圈藍條紋；裡面一大片萵苣"""
    outer = np.vstack([prof[-1:], [(6.14, 1.02), (6.06, 0.88), (5.88, 0.53), (5.6, 0.26), (5.2, 0.09), (4.6, 0.03), (3.6, 0.0), (0, 0.0)]])
    inner = lathe(prof[::-1], 72, 'gloss', coat('#f7f4ea', 'gloss'), 50)
    if inner.n[:, 2].mean() < 0:
        inner.f, inner.n = inner.f[:, ::-1], -inner.n
    r = np.hypot(inner.p[:, 0], inner.p[:, 1])
    out = lathe(outer[::-1], 72, 'gloss', coat('#5f93b8', 'gloss'), 50)
    h.show += [inner.move(*(P * [1, 1, 0])).on_vertices(), out.move(*(P * [1, 1, 0])).on_vertices()]
    a = np.linspace(0, 2 * np.pi, 160, endpoint=False)
    rr = 4.72 + 0.16 * np.sin(a * 9) + 0.10 * np.sin(a * 23 + 1) + 0.10 * np.sin(a * 4 + 2)
    leaf = Polygon(np.column_stack([P[0] + rr * np.cos(a), P[1] + rr * np.sin(a)]))
    plate = Point(P[0], P[1]).buffer(5.05, 24).difference(leaf.buffer(-0.2))
    g = lay(plate, fl - 0.004, '#f7f4ea', 0.0, 'gloss')
    g.film[:] = 0
    lie(h, g, 0.8)

    def vein(p, d):
        x, y = p[:, 0] - P[0], p[:, 1] - P[1]
        t, r_ = np.arctan2(y, x), np.hypot(x, y)
        ribs = np.abs(((t / (2 * np.pi) * 11 + 0.10 * np.sin(r_ * 1.4)) % 1) - 0.5) * 2
        k = smooth(0.86, 1.0, ribs) * smooth(0.2, 1.2, r_) * smooth(4.7, 3.6, r_)
        small = np.abs(((r_ * 1.35 + 1.6 * np.abs(ribs)) % 1) - 0.5) * 2
        k = np.maximum(k, 0.5 * smooth(0.86, 1.0, small) * smooth(0.6, 1.6, r_))
        c = m.blend(smooth(0.8, 0.0, d), coat('#8fc24a', 'leaf'), coat('#5c9a34', 'leaf'))
        return m.blend(np.clip(k, 0, 1) * 0.8, c, coat('#cfe48f', 'leaf')) * (0.92 + 0.16 * kit.N0(p, 1.1, 3))[:, None]
    topping(h, leaf.difference(Point(*cup).buffer(lane.CUP_R)), fl, vein, 'leaf', 0.16, 1.4, (0.08, 0.2))
    # 捲起來的葉緣
    ring = np.array(leaf.exterior.coords)
    o = unit(ring - P[:2])
    q = np.linspace(0, 1, 5)
    wave = 0.030 + 0.012 * np.sin(np.arange(len(ring)) * 0.9) + 0.008 * np.sin(np.arange(len(ring)) * 2.3)
    e = surface(np.stack([np.column_stack([ring + o * (t * 0.40 - 0.07), fl + 0.002 + wave * np.sin(t * np.pi) ** 0.8]) for t in q]), 'leaf', tint=coat('#5f9d36', 'leaf'))
    if e.n[:, 2].mean() < 0:
        e.f, e.n = e.f[:, ::-1], -e.n
    e.tint = m.blend(np.repeat(q, len(ring)), coat('#62a038', 'leaf'), coat('#a9d264', 'leaf'))
    h.show.append(m.two_sides(e, 0.85, 0.015).on_vertices())
    rng = np.random.default_rng(6)
    for i in range(7):
        t = rng.uniform(0, 2 * np.pi)
        r_ = rng.uniform(4.55, 4.85)
        at = P + V(r_ * np.cos(t), r_ * np.sin(t), fl)
        h.show.append(m.tomato(0.34, i, ('#d32a1c', '#e8a21c')[i % 3 == 1]).move(*at).on_vertices())
        h.round_solid(at, 0.32, 0.55, 'rail', 12)


# ── 11 吐司機 ──
def h2(w):
    """閃過奶油刀，滾進吐司機的洞；叮！吐司跳起來的時候球一起被彈到吐司上"""
    h = Hole(w, '吐司機', 3, TURF)
    F = Frame(-39.0, -19.6, 0.0, -np.pi / 2)
    L = 0.12
    T = m.TOASTER
    front = 12.2
    h.tee = F(0, 0, L)
    hall = Polygon([(-1.5, -1.4), (1.5, -1.4), (1.5, 4.0), (4.5, 6.4), (4.5, front), (-4.5, front), (-4.5, 6.4), (-1.5, 4.0)]).buffer(-0.3).buffer(0.3, 6)
    hall = hall.union(rect(-4.5, front - 1.0, 4.5, front))
    deep = T['d'] / 2 + 0.97
    tabs = [rect(s * T['x'] - T['mouth'] + 0.02, front - 0.5, s * T['x'] + T['mouth'] - 0.02, front + deep) for s in (-1, 1)]

    def side(x, y):
        return 'bare' if F.back(x, y)[1] > front - 0.05 else 'sugar'
    h.patch(F.shape(shapely.unary_union([hall, *tabs])), L, 'turf', edge=side, fillet=0, ground=True, look='none')
    # 格子布
    mat = rect(-5.6, -2.2, 5.6, front + 0.4)
    cloth(h, F, mat, L, '#4f8f86', '#f4efdf')
    for s in (-1, 1):
        g = lay(F.shape(rect(s * T['x'] - 0.9, front + 0.02, s * T['x'] + 0.9, front + deep + 0.05)), L + 0.03, '#241a15', 0.0, 'gloss')
        g.film[:] = 0
        lie(h, g, 0.8)
    # 吐司機
    o = F(0, front + T['d'] / 2, 0.02)
    w.add(kit.finer(m.toaster(), 1.4).put(o, F.yaw).on_vertices())
    a, b, x, mm, hi = T['w'] / 2, T['d'] / 2, T['x'], T['mouth'], T['h']
    for lo, up in (((-a, -b, 0), (-x - mm, b, hi)), ((-x + mm, -b, 0), (x - mm, b, hi)), ((x + mm, -b, 0), (a, b, hi)), ((-x - mm, -b, T['tall']), (-x + mm, -0.30, hi)), ((x - mm, -b, T['tall']), (x + mm, -0.30, hi)), ((-x - mm, 0.98, 0), (-x + mm, b, hi)), ((x - mm, 0.98, 0), (x + mm, b, hi))):
        rig.cube(h.solid, lo, up, 'rail', F.yaw, o)
    # 兩片吐司：輪流跳
    Tp = 5.0
    v0 = front + b + 0.65                     # 球從哪裡出來
    toast = translate(m.loaf(10.6, 10.4), 0, 31.2)
    H = 1.24
    land = ((-2.4, 27.6), (2.5, 28.3))
    for i, s in enumerate((-1, 1)):
        ph = (0.0, 0.5)[i]
        at = F(s * x, front + b + 0.04, 0.0)
        s_ = lane.Solid()
        rig.cube(s_, (-1.7, -0.24, 0), (1.7, 0.24, 3.7), 'rail', F.yaw, at + Z * 1.62)
        rise = 2.7
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=at, **{'from': (0, 0, 0)}, to=(0, 0, rise), period=Tp, phase=-ph, hold=0.42, solid=rig.pack(s_), show=[m.slice_(3.55, 3.75, 0.50, i + 1, 0.10).turn(F.yaw).move(*(at + Z * 1.62)).on_vertices()], light=[at + Z * 8.6]))
        go = 9.0
        end = V(*F(s * x, v0, 6.9))
        p, q = land[i]
        goal = F(p, q, H + 0.12)
        up = 4.4
        t = (up + np.sqrt(up * up + 2 * 10.4 * (end[2] - goal[2]))) / 10.4
        vel = (goal - end) / t
        h.zones.append(dict(kind='carry', shape='box', at=F(s * x, front + b + 0.40, L + 0.25), half=(mm + 0.02, 0.62, 0.34), yaw=F.yaw, path=[tuple(F(s * x, v0, L + 0.12)), tuple(F(s * x, v0, 3.0)), tuple(end)], speed=go, wait=0.0, exit=(vel[0], vel[1], up), period=Tp, phase=-ph, duty=0.08))
        w.marks.append(dict(kind='beat', at=at + Z * 6.4, beat=['pop', Tp, -ph, 0.9]))
        rig.puff(w, at + Z * 6.5, 'Smoke', (0.05, 0.0, 0.7), (1.3, 0.25, 0.1), 0.16, 0.55, 2.0, ('#f4efe6',), 0.8, 0.12, -0.02, 2.2)
    # 奶油刀：像雨刷一樣掃
    at = F(5.35, 9.1, L)
    s_ = lane.Solid()
    blade = m.butter_knife(6.9, 2.7)
    yaw = F.yaw + np.pi
    x0, x1 = 2.6, 8.4
    rig.hull(s_, np.array([V(p, q, z) @ kit.rot(yaw).T + at for p in (x0, x1 - 0.5, x1) for q in (-0.055, 0.055) for z in ((0.02, 0.76) if p < x1 else (0.2, 0.40))]), 'rail')
    rig.hull(s_, np.array([V(p, q, z) @ kit.rot(yaw).T + at for p in (-0.3, x0) for q in (-0.22, 0.22) for z in (0.02, 0.46)]), 'rail')
    h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=at, period=5.4, amount=np.radians(27), phase=0.0, solid=rig.pack(s_), show=[blade.turn(yaw).move(*at).on_vertices()], light=[F(0, 9.0, L + 1.6)]))
    # 盤子和吐司
    plate = F(0, 31.0, 0)
    w.add(m.dish(7.9, 0.75, WHITE, '#d9795f', 0.72).move(*plate).on_vertices())
    cup = (-2.2, 34.2)
    pat = (-1.55, 30.9)
    melt = translate(m.blot(1.75, 2.0, 0.16), *pat)
    jam = translate(m.blot(1.35, 5.0, 0.26), 2.45, 32.3)
    h.patch(F.shape(toast), H, 'turf', cup=tuple(F(*cup)[:2]), edge='crusty', fillet=0, grid=0.38, ground=True, look='none')
    dyed(h, lambda c: shapely.contains_xy(F.shape(melt), c[:, 0], c[:, 1]), 'ice')
    dyed(h, lambda c: shapely.contains_xy(F.shape(jam), c[:, 0], c[:, 1]), 'deep')
    c0 = F(0, 31.2)
    topping(h, F.shape(toast).difference(Point(*F(*cup)[:2]).buffer(lane.CUP_R)), H, lambda p, d: m.toasted((p - V(c0[0], c0[1], 0)) @ kit.rot(-F.yaw).T, d, 10.6), 'plaster', 0.32, 1.5)
    lie(h, m.puddle(F.shape(melt), H, '#f9dc74', 0.022, 0.22), 1.2)
    lie(h, m.puddle(F.shape(jam), H, '#b3142a', 0.05, 0.2), 1.2)
    for i, (p, q) in enumerate(((2.1, 32.0), (2.9, 32.7), (2.75, 31.6), (1.75, 32.8))):
        h.show.append(m.orb(F(p, q, H + 0.03), (0.16, 0.12, 0.05), '#8f0d1f', 'gloss', 2).on_vertices())
    h.show.append(F.put(m.butter(2.3, 1.9, 0.66), *pat, H, 0.18).on_vertices())
    rig.cube(h.solid, (-1.15, -0.95, -0.1), (1.15, 0.95, 0.66), 'curb', F.yaw + 0.18, F(*pat, H))
    # 旁邊的東西
    for part, u, v, yaw_, s in ((m.shaker(WHITE, '鹽'), -3.4, 3.4, 0.5, 1.0), (m.shaker(INK, '胡椒'), 3.5, 3.2, -0.5, 1.0)):
        w.add(F.put(part, u, v, 0.02, yaw_ + np.pi).on_vertices())
    h.guide = [h.tee, F(0, 5.0, L), F(-1.2, 8.6, L), F(-2.3, front - 0.4, L), F(-2.3, v0, L), F(-2.3, v0, 6.0), F(-2.4, 23.0, 5.4), F(-2.9, 28.0, H), F(-3.4, 31.4, H), h.cup]
    h.fly = [F(5.5, -5.0, 4.6), F(7.5, 5.0, 5.4), F(8.4, 15.0, 9.4), F(7.0, 25.0, 6.8), F(3.0, 27.0, 5.0)]
    h.sign, h.sign_z = (F(-2.4, -0.2), 0.35), 0.06
    return h


def cloth(h, F, shape, z, a, b, cell=0.8, thick=0.05):
    """格子布鋪在球道上：一格一格的顏色，光照貼圖從上面投"""
    x0, y0, x1, y1 = shape.bounds
    A, B_ = hexa(a), hexa(b)
    ref = np.array([.615, .578, .533])
    P, Fc, C, k = [], [], [], 0
    nx, ny = int(round((x1 - x0) / cell)), int(round((y1 - y0) / cell))
    for i in range(nx):
        for j in range(ny):
            q = [(x0 + (i + e) * (x1 - x0) / nx, y0 + (j + g) * (y1 - y0) / ny) for e, g in ((0, 0), (1, 0), (1, 1), (0, 1))]
            c = A if i % 2 == 0 and j % 2 == 0 else (A + B_) / 2 if i % 2 == 0 or j % 2 == 0 else B_
            P += [F(*e, z) for e in q]
            C += [c / ref] * 4
            Fc.append([k, k + 1, k + 2, k + 3])
            k += 4
    P = np.array(P)
    g = Part(P, np.array(Fc), np.tile(Z, (len(P), 1)), P[:, :2] / kit.REPEAT['cloth'], 'cloth', np.array(C))
    lie(h, kit.finer(g, 0.9), 1.3)
    # 布邊
    r = np.array(shapely.segmentize(shapely.geometry.polygon.orient(shape).exterior, 0.5).coords)
    d = unit(np.gradient(r, axis=0))
    o = np.column_stack([d[:, 1], -d[:, 0]])
    e = surface(np.stack([[F(*(p + q * t), z_) for p, q in zip(r, o)] for t, z_ in ((0, z), (0.05, z - 0.02), (0.07, z - thick), (0.06, 0.01))], 1), 'cloth', tint=coat(a, 'cloth'))
    if (e.n * np.repeat([F.way(*q) for q in o], 4, 0)).sum(-1).mean() < 0:
        e.f, e.n = e.f[:, ::-1], -e.n
    h.show.append(e.on_vertices())


# ── 12 蛋盒 ──
def h3(w):
    """推進打蛋器裡，讓它把球轉過去；上了蛋盒，在凹槽之間一格一格繞過雞蛋"""
    h = Hole(w, '蛋盒', 4, TURF)
    F = Frame(13.0, -25.2, 0.0, 0.0)
    L, M0 = 0.12, 1.06
    h.tee = F(0, 0, L)
    R = 1.62
    vd = 4.75
    path = shapely.unary_union([rect(-1.35, -1.3, 1.35, 2.6).buffer(-0.25).buffer(0.25, 6), Polygon([(-1.35, 1.6), (1.35, 1.6), (0.86, vd - 1.2), (0.86, 7.3), (-0.86, 7.3), (-0.86, vd - 1.2)]), Point(0, vd).buffer(R, 24)])
    gate = [F(-0.86, 7.3, L), F(0.86, 7.3, L)]
    a = h.strip([F(0, 7.3, L), F(0, 8.1, L + 0.10), F(0, 9.6, 0.62), F(0, 10.9, M0 - 0.05), F(0, 11.5, M0)], ((0, 1.72), (1, 2.6)), left='pulp0', right='pulp0', look='cloth', tint=coat('#efe6d2', 'cloth'), snow=0)
    h.patch(F.shape(path), L, 'turf', gates=[a.start], edge='sugar', fillet=0, ground=True, look='none')
    cloth(h, F, rect(-2.8, -2.0, 2.8, 7.25), L - 0.004, '#d9795f', '#f7efe0', 0.7)
    # 打蛋器：旋轉門
    c = F(0, vd, L)
    s = lane.Solid()
    for k in range(4):
        rig.cube(s, (0.0, -0.055, 0.03), (1.42, 0.055, 1.6), 'metal', k * np.pi / 2, c)
    rig.rod(s, c, c + Z * 5.0, 0.12, 'metal', 8)
    h.movers.append(dict(kind='spin', axis=(0, 0, 1), origin=c, period=-5.2, phase=0.0, solid=rig.pack(s), show=[m.beater(1.40, 2.7, 5.4).move(*(c + Z * 0.02)).on_vertices()], light=[c + V(0, -1.0, 2.0)]))
    w.add(m.mixer(PINK).turn(np.pi).move(*(c + Z * 5.35)).on_vertices())
    prop(w, c, 5.35)
    # 蛋盒
    A, S = 0.30, 1.75
    r0 = 12.95
    nx, ny = 5, 7
    x0, x1, y0, y1 = -S * 2.5 - 0.12, S * 2.5 + 0.12, 11.5, r0 + S * (ny - 1) + S * 0.62
    tray = rect(x0, y0, x1, y1).buffer(-0.45).buffer(0.45, 8)

    def dip(u, v):
        d = np.minimum.reduce([u - x0, x1 - u, v - y0, y1 - v])
        return M0 - A * smooth(0.10, 0.62, d) * (np.cos(2 * np.pi * u / S) + np.cos(2 * np.pi * (v - r0) / S)) / 2
    spot = lambda i, j: (i * S, r0 + j * S)
    hole = (-1, 6)
    cup = spot(*hole)
    h.patch(F.shape(tray), F.height(dip), 'turf', gates=[a.end], cup=tuple(F(*cup)[:2]), edge='pulp', fillet=0, grid=0.22, ground=True, look='plaster', tint=PULP)
    g = h.show[-1]
    n = kit.N0(g.p, 1.6, 3)
    zz = (g.p[:, 2] - M0) / A
    g.tint = PULP * (0.93 + 0.16 * n + 0.10 * np.clip(zz, -1, 1))[:, None]
    # 蛋：每一排留下的空位都不在同一條線上
    plan = ('.....', '...E.', 'E.E..', '..E.E', 'E..E.', '.E..E', 'E..E.')
    tones = ('#f6ead8', '#e2b48c', '#f3dcc0', '#d9a273', '#fbf6ec')
    k = 0
    for j, row in enumerate(plan):
        for i, ch in enumerate(row):
            if ch != 'E':
                continue
            u, v = spot(i - 2, j)
            at = F(u, v, float(dip(u, v)) - 0.03)
            if (i, j) == (4, 5):
                h.show.append(m.chick(0.98).turn(0.5).move(*at).on_vertices())
            else:
                e = m.egg(2.0 + 0.1 * (k % 3), tones[k % 5], k, 24, 0.7 if k % 5 in (1, 3) else 0.0).turn(k * 1.3)
                h.show.append(e.move(*at).on_vertices())
            q = np.linspace(-np.pi / 2, np.pi / 2, 7)
            ring = np.arange(16) * np.pi / 8
            z_ = 0.5 + 0.5 * np.sin(q)
            r = 0.385 * np.cos(q) * (1 - 0.17 * np.sin(q)) * 2.05
            rig.hull(h.solid, np.array([at + V(b * np.cos(t), b * np.sin(t), z * 2.05) for b, z in zip(r, z_) for t in ring]), 'rail', 120)
            k += 1
    h.guide = [h.tee, F(0, 3.0, L), F(-1.1, vd - 0.1, L), F(0, vd + 1.7, L), F(0, 9.4, 0.6), F(*spot(0, 0), M0), F(*spot(0, 1), M0), F(*spot(1, 2), M0), F(*spot(1, 3), M0), F(*spot(0, 4), M0), F(*spot(0, 5), M0), h.cup]
    h.fly = [F(5.5, -4.0, 4.6), F(7.5, 5.0, 6.2), F(7.4, 14.0, 7.2), F(4.0, 21.0, 6.2)]
    h.sign, h.sign_z = (F(-2.2, 0.2), 0.35), 0.06
    return h


def prop(w, c, high):
    """架攪拌機的木架"""
    oak = '#b9804a'
    for x in (-2.9, 2.9):
        w.add(m.six(slab((-0.24, -0.34, 0), (0.24, 0.34, high + 0.9), oak, 'wood', 0.06), 0.8).move(c[0] + x, c[1], 0), slab((-0.5, -1.1, 0), (0.5, 1.1, 0.28), oak, 'wood', 0.06).move(c[0] + x, c[1], 0).on_vertices())
    w.add(m.six(slab((-3.4, -0.30, 0), (3.4, 0.30, 0.44), oak, 'wood', 0.06), 0.8).move(c[0], c[1], high + 0.62))


# ── 13 平底鍋 ──
def h4(w):
    """從鍋柄上滾進平底鍋，搭鍋鏟翻過去，或是走那條波浪形的培根，到鬆餅塔頂"""
    h = Hole(w, '平底鍋', 4, TURF)
    F = Frame(33.0, 27.4, 0.0, np.pi)
    vp = 15.4
    fl = 2.16                     # 鍋底多高
    rim = fl + 1.02
    P = F(0, vp, fl)
    zt = 3.72
    h.tee = F(0, 0, zt)
    # 餅乾鐵盒上的發球台
    a = h.strip([F(0, 1.25, zt), F(0, 1.9, zt - 0.02), F(0, 5.4, zt - 0.34), F(0, vp - 5.75, rim - 0.12), F(0, vp - 5.42, rim - 0.17)], ((0, 1.9), (0.12, 1.5), (0.8, 1.35), (1, 1.5)), 'wood', left='drop', right='drop', ground=False, look='gloss', tint=coat('#2f3338', 'gloss'), section=grip_section)
    pad(h, F, 0, 0, 3.4, 2.5, [a.start], z=zt, edge='biscuit', ground=False, look='cloth', tint=coat('#e8dcc4', 'cloth'))
    handle(w, h, F, a, zt)
    tinbox(w, h, F(0, 0, 0), zt, F.yaw)
    # 鍋子：底是平的，邊緣彎上去；鍋柄接進來的地方有一個缺口
    r = np.array(m.PAN)
    flat = Point(0, vp).buffer(4.45, 24)
    white = translate(rotate(m.blot(1.85, 1.4, 0.20), 20, origin=(0, 0)), 0.10, vp - 1.75)
    yolk = (0.0, vp - 1.7)
    egg, thick = F.shape(white), 0.045

    def bump(x, y):
        """蛋白鼓起來一點點，球滾過去跟著上去"""
        x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
        return fl + thick * np.clip(shapely.distance(shapely.points(x, y), egg.exterior) / 0.45, 0, 1) * shapely.contains_xy(egg, x, y)
    h.patch(F.shape(flat), bump, 'metal', edge='bare', fillet=0, grid=0.32, ground=True, look='none')
    dyed(h, lambda c: shapely.contains_xy(egg, c[:, 0], c[:, 1]), 'turf')
    prof = np.array([(4.45, 0.0), (4.70, 0.03), (4.95, 0.12), (5.14, 0.28), (5.28, 0.50), (5.40, 0.76), (5.50, 1.02), (5.62, 1.09), (5.71, 1.00)])
    ang = np.linspace(0, 2 * np.pi, 97)
    notch = lambda t: smooth(0.20, 0.13, np.abs((t - np.pi / 2 + np.pi) % (2 * np.pi) - np.pi))          # 鍋柄在北邊
    rows = np.stack([[P + V(q * np.cos(t), q * np.sin(t), min(z, m.pan_rim(notch(t)))) for t in ang] for q, z in prof])
    n = 97
    f = np.array([[i * n + j, (i + 1) * n + j, (i + 1) * n + j + 1, i * n + j + 1] for i in range(len(prof) - 1) for j in range(n - 1)])
    g = rows.reshape(-1, 3)[f]
    if np.cross(g[:, 1] - g[:, 0], g[:, 2] - g[:, 0])[:, 2].sum() < 0:
        f = f[:, ::-1]
    h.solid.add(rows.reshape(-1, 3), f, 'metal')
    # 鍋子外面和爐子：從鍋柄上掉下去的球停在外面，不會鑽進去
    side = np.stack([[P + V(q * np.cos(t), q * np.sin(t), min(z, m.pan_rim(notch(t)))) for t in ang[::2]] for q, z in ((5.71, 1.00), (5.62, 0.86), (5.48, 0.48), (5.28, 0.12), (4.98, -0.14), (4.6, -0.22))])
    rig.skin(h.solid, side, 'metal', P + Z * 0.5)
    rig.cube(h.solid, (-6.3, -5.6, 0), (6.3, 5.6, 1.43), 'out', np.pi / 2, P * [1, 1, 0])
    for part in m.pan_shell(notch):
        w.add(part.move(*P).on_vertices())
    w.add(m.stove().put(P * [1, 1, 0], np.pi / 2).on_vertices(), m.flame_ring(3.3, 26).move(P[0], P[1], 1.62).on_vertices())
    h.show.append(m.fried(egg, fl, tuple(F(*yolk)[:2]), 0.92, thick, 3).on_vertices())
    q = np.linspace(0, np.pi / 2, 5)
    t = np.arange(18) * np.pi / 9
    rig.hull(h.solid, np.array([F(*yolk, fl + 0.02) + V(0.92 * np.cos(e) * np.cos(b), 0.92 * np.cos(e) * np.sin(b), 0.58 * np.sin(e)) for e in q for b in t]), 'rough', 120)
    rng = np.random.default_rng(3)
    for i in range(16):
        b, q_ = rng.uniform(0, 2 * np.pi), rng.uniform(2.6, 4.2)
        at = P + V(q_ * np.cos(b), q_ * np.sin(b), 0)
        if not white.buffer(0.2).contains(Point(*F.back(at[0], at[1]))):
            h.show.append(m.orb(at + Z * 0.01, (rng.uniform(0.05, 0.16), rng.uniform(0.05, 0.14), 0.014), '#e9c46a', 'gloss', 1).on_vertices())
    for k in range(3):
        b = k * 2.1 + 0.4
        rig.puff(w, P + V(1.6 * np.cos(b), 1.6 * np.sin(b), 0.25), 'Smoke', (0.05, -0.05, 0.8), (0.7, 0.7, 0.05), 0.2, 0.75, 2.4, ('#f6f1e8',), 0.8, 0.13, -0.02, 1.8)
        rig.puff(w, P + V(1.9 * np.cos(b), 1.9 * np.sin(b), 0.08), 'Drop', (0, 0, 1.5), (0.5, 0.5, 0.02), 0.5, 0.035, 0.45, ('#f7dfa0',), 1.0, 0.9, 7.0, 5)
    w.marks.append(dict(kind='stream', at=P + Z * 0.4, size=4.5))
    # 鬆餅塔
    vs, Rs, layers = 26.6, 3.35, 4
    Q = F(0, vs, 0)
    top = 0.16 + layers * 0.62
    w.add(m.dish(5.9, 0.62, '#f7f3e8', '#e2a93b', 0.70).move(*Q).on_vertices())
    for i in range(layers - 1):
        w.add(m.pancake(Rs + (0.10, -0.06, 0.05)[i], 0.62, i, False).move(Q[0] + 0.05 * (-1)**i, Q[1] + 0.04 * i, 0.16 + 0.62 * i).on_vertices())
    pan_ = m.pancake(Rs, 0.62, 9, False).move(Q[0], Q[1], 0.16 + 0.62 * (layers - 1))
    w.add(pan_.on_vertices())
    cap = Point(0, vs).buffer(Rs - 0.31, 24)
    cup = (0.9, vs + 1.35)
    # 圓圓的鬆餅邊和疊起來的側面：打太小力的球是滾下去，不是穿過去
    e = np.linspace(np.pi / 2, -np.pi / 2, 7)
    brim = [(Rs - 0.31 + 0.37 * np.cos(q), top - 0.31 + 0.31 * np.sin(q)) for q in e] + [(Rs, top - 0.62), (Rs, 0.16)]          # 糖漿流下來的地方也算進去
    t = np.linspace(0, 2 * np.pi, 49)
    rig.skin(h.solid, np.array([[(Q[0] + a_ * np.cos(b), Q[1] + a_ * np.sin(b), z) for b in t] for a_, z in brim]), 'rough', Q + Z)

    def fence(x, y):
        u, v = F.back(x, y)
        return 'drop' if v < vs - 1.6 and abs(u - 0.70) < 1.10 else 'berries'          # 只有培根上來的地方沒有莓果
    h.patch(F.shape(cap), top, 'turf', cup=tuple(F(*cup)[:2]), edge=fence, fillet=0, grid=0.4, ground=True, look='none')
    pool = translate(m.blot(1.35, 2.6, 0.24), -0.75, vs + 0.9)
    dyed(h, lambda c: shapely.contains_xy(F.shape(pool), c[:, 0], c[:, 1]), 'deep')

    def tone(p, d):
        n_ = kit.N0(p, 0.8, 3)
        k = np.clip(0.62 + 0.75 * n_ - smooth(0.35, 0.0, d) * 0.5, 0, 1)
        return m.blend(k, coat('#eec079', 'plaster'), coat('#ad6522', 'plaster')) * (0.95 + 0.12 * kit.N0(p, 3, 2))[:, None]
    topping(h, F.shape(cap).difference(Point(*F(*cup)[:2]).buffer(lane.CUP_R)), top, tone, 'plaster', 0.3, 1.5)
    lie(h, m.puddle(F.shape(pool), top, '#8d3f10', 0.03, 0.22), 1.2)
    h.show.append(m.syrup(Rs + 0.11, 0.62 * layers * 0.9, top + 0.02, 4, 12).move(Q[0], Q[1], 0).on_vertices())
    h.show.append(F.put(m.butter(1.15, 1.05, 0.40), -0.85, vs + 1.0, top, 0.3).on_vertices())
    rig.cube(h.solid, (-0.57, -0.52, -0.05), (0.57, 0.52, 0.40), 'curb', F.yaw + 0.3, F(-0.85, vs + 1.0, top))
    # 培根：靠在一塊薯餅上，從鍋底爬上鍋邊，一路波浪過去
    ub = 2.15
    n_ = 64
    vb0, vb1 = vp + 0.75, vs - Rs + 0.50
    line, dist = [], []
    for q in np.linspace(0, 1, n_):
        v = vb0 + (vb1 - vb0) * q
        d = float(np.hypot(ub, v - vp)) if v > vp else ub
        climb = fl - 0.012 + (rim + 0.16 - fl) * smooth(2.35, 5.6, d) - (rim + 0.16 - top + 0.012) * smooth(6.3, 10.6, d)
        wave = 0.075 * np.sin((d - 5.9) * 2 * np.pi / 1.9) * smooth(5.9, 6.8, d) * smooth(0.0, 0.14, 1 - q)
        line.append(F(ub - 1.45 * smooth(0.45, 1.0, q), v, climb + wave)), dist.append(d)
    strip, rest, grid = m.bacon(np.array(line), 1.85, 0.10, 2)
    h.show += [strip.on_vertices(), rest.on_vertices()]
    k = grid.shape[1]
    h.solid.add(grid.reshape(-1, 3), np.array([[i * k + j, i * k + j + 1, (i + 1) * k + j + 1, (i + 1) * k + j] for i in range(len(grid) - 1) for j in range(k - 1)]), 'wood')
    h.solid.add(grid.reshape(-1, 3) - Z * 0.10, np.array([[i * k + j, (i + 1) * k + j, (i + 1) * k + j + 1, i * k + j + 1] for i in range(len(grid) - 1) for j in range(k - 1)]), 'wood')
    h.outlines.append((LineString([q[:2] for q in line]).buffer(0.95, cap_style='flat'), np.array(line), False))
    hash_brown(h, grid, np.array(dist), fl + 0.99, lambda p: fl + np.interp(np.hypot(p[:, 0] - P[0], p[:, 1] - P[1]), prof[:, 0], prof[:, 1], left=0.0))
    # 鍋鏟：每幾秒往上一翻
    T4 = 4.2
    ut, vt = -1.75, vp + 2.10
    face = F.yaw + 0.30
    piv = F(ut, vt, fl + 0.02) + V(*(kit.rot(face) @ V(0, 1.45, 0)))
    s_ = lane.Solid()
    at = F(ut, vt, fl)
    # 只有上面那一片：蓋下來的時候剛好在底下的球會被撈到鏟子上，不會被壓進鍋底
    s_.add(np.array([at + kit.rot(face) @ V(*q_) for q_ in ((-1.38, -1.6, -0.004), (1.38, -1.6, -0.004), (1.45, 1.2, -0.004), (-1.45, 1.2, -0.004))]), [[0, 1, 2, 3]], 'metal')
    turner = m.turner(9.0, 0.50).turn(face).move(*(at - Z * 0.030))
    side_ = kit.rot(face) @ V(1, 0, 0)
    h.movers.append(dict(kind='swing', axis=tuple(-side_), origin=piv, period=T4, amount=0.62, hold=0.30, phase=0.0, solid=rig.pack(s_), show=[turner.on_vertices()], light=[at + Z * 2.4]))
    goal = F(-1.0, vs - 2.0, top + 0.12)          # 落點試過一整片：這附近不管差多少都會停在離洞口兩公尺左右
    s0 = at + Z * 0.14
    e0 = s0 + kit.rot(face) @ V(0, 0.35, 1.05)
    up = 7.0
    t = (up + np.sqrt(up * up + 2 * 10.4 * (e0[2] - goal[2]))) / 10.4
    vel = (goal - e0) / t
    h.zones.append(dict(kind='carry', shape='box', at=at + Z * 0.20, half=(1.25, 1.25, 0.30), yaw=face, path=[tuple(s0), tuple(e0)], speed=6.0, wait=0.0, exit=(vel[0], vel[1], up), period=T4, phase=0.0, duty=0.05))
    w.marks.append(dict(kind='beat', at=at, beat=['flip', T4, 0.0, 0.6]))
    h.guide = [h.tee, F(0, 5.0, zt - 0.3), F(0, vp - 5.0, rim - 0.4), F(-1.3, vp - 2.2, fl), F(ut, vt, fl), F(-1.6, vp + 5.0, fl + 2.6), F(-0.9, vs - 1.1, top), h.cup]
    h.fly = [F(5.2, -4.6, 7.8), F(8.2, 5.0, 8.4), F(8.6, 16.0, 7.8), F(6.6, 26.0, 6.4), F(1.8, 32.0, 5.4)]
    h.sign, h.sign_z = (F(-2.5, 0.0), 0.35), 0.0
    return h


def hash_brown(h, grid, dist, brink, floor):
    """培根底下的薯餅：把鍋底到培根中間填滿，球不會鑽進去。`floor`：(點) → 鍋子那裡多高（兩邊離鍋子中心不一樣遠）、`brink`：鍋邊多高，兩邊各自填到鍋邊為止"""
    out = []
    for e in (0, -1):
        i = np.flatnonzero((dist > 2.6) & (floor(grid[:, e]) < brink))
        g = grid[i[0]:i[-1] + 2]
        low = floor(g[:, e])
        top = g[:, e] + unit((g[:, e] - g.mean(1)) * [1, 1, 0]) * -0.06 - Z * 0.09
        t = np.linspace(0, 1, 5)
        side = unit((g[:, e] - g.mean(1)) * [1, 1, 0])
        rows = np.stack([np.column_stack([top[:, :2], top[:, 2] + (low - 0.03 - top[:, 2]) * q]) + side * (0.10 * np.sin(np.pi * q)) for q in t], 1)
        s = surface(rows, 'plaster')
        if (s.n * np.repeat(side, 5, 0)).sum(-1).mean() < 0:
            s.f, s.n = s.f[:, ::-1], -s.n
        s.p += s.n * (0.03 * kit.N0(s.p * 3.0, 1.0, 2))[:, None]
        k = np.clip(0.5 + 0.9 * kit.N0(s.p, 2.2, 3), 0, 1)
        s.tint = m.blend(k, coat('#a8611f', 'plaster'), coat('#e6b25a', 'plaster'))
        out.append(s)
        n = len(g)
        q = np.arange(n - 1)
        wall = np.vstack([g[:, e] - Z * 0.02, np.column_stack([g[:, e, :2], low - 0.05])])
        h.solid.add(wall, np.vstack([np.column_stack([q, q + 1, q + n + 1, q + n]), np.column_stack([q + n, q + n + 1, q + 1, q])]), 'rail')
    h.show.append(join(out).on_vertices())


def grip_section(width, t):
    """鍋柄的截面：中間一條淺淺的凹槽，球歪一點點還會回來"""
    x = np.linspace(-1, 1, 9)
    return x * width / 2, 0.085 * x * x


def handle(w, h, F, st, zt):
    """鍋柄：球走在上面，底下是黑色的膠木和一截鋼"""
    g = st.rings
    c = g.mean(1)
    k = len(c)
    rows = []
    for i in range(k):
        l, r = g[i, 0], g[i, -1]
        d = unit(r - l)
        wd = np.linalg.norm(r - l)
        deep = 0.62
        a = np.linspace(0, np.pi, 9)
        rows.append([l + d * (wd / 2 - (wd / 2 + 0.05) * np.cos(q)) - Z * (0.03 + deep * np.sin(q)) for q in a])
    s = surface(np.array(rows), 'gloss', tint=coat('#26292d', 'gloss'))
    if ((s.p - np.repeat(c, 9, 0)) * s.n).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    h.show.append(s.on_vertices())
    rig.skin(h.solid, np.array(rows), 'rail', c)


def tinbox(w, h, at, high, yaw):
    """餅乾鐵盒：發球台放在上面"""
    q = rect(-2.15, -1.7, 2.15, 1.7).buffer(-0.5).buffer(0.5, 8)
    ring = np.array(shapely.segmentize(shapely.geometry.polygon.orient(q).exterior, 0.6).coords)
    o = unit(np.gradient(ring, axis=0) @ np.array([[0, -1], [1, 0]]))
    prof = ((0.0, 0.0), (0.06, 0.06), (0.06, high - 0.80), (0.0, high - 0.76), (0.0, high - 0.72), (0.12, high - 0.70), (0.14, high - 0.62), (0.14, high - 0.10), (0.08, high - 0.015), (-0.10, high - 0.012), (-0.45, high - 0.012))
    P = np.stack([np.column_stack([ring + o * e, np.full(len(ring), z)]) for e, z in prof], 1)
    s = surface(P, 'gloss')
    if ((s.p * [1, 1, 0]) * s.n).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    k = np.tile(np.arange(len(prof)), len(ring))
    s.tint = np.where((k < 4)[:, None], coat('#2f6f8f', 'gloss'), coat('#e2b04a', 'gloss'))
    w.add(s.put(at, yaw).on_vertices())
    for sd in (1, -1):
        w.add(rig.letters('奶油餅乾', 0.78, 0.0, 0.01, coat('#f7efdc', 'gloss')).move(0, -1.775, high * 0.46).turn(0 if sd > 0 else np.pi).put(at, yaw).on_vertices())
    for x in np.linspace(-1.5, 1.5, 4):
        for sd in (1, -1):
            w.add(m.orb((x, -1.77 * sd, high * 0.22), (0.24, 0.05, 0.24), '#d9a04a', 'plaster', 2).put(at, yaw).on_vertices())
    rig.prism(h.solid, (ring @ kit.rot(yaw)[:2, :2].T) + at[:2], 0.0, high - 0.05, 'rail')


# ── 14 生日蛋糕 ──
TIERS = ((9.0, 2.50), (6.2, 4.60), (3.6, 6.55))


def h5(w):
    """沿著蛋糕鏟衝上第一層，繞著蛋糕一圈一圈往上；第二層有薑餅人走來走去，最上面是數字蠟燭"""
    h = Hole(w, '生日蛋糕', 5, TURF)
    (R1, z1), (R2, z2), (R3, z3) = TIERS
    mid = 7.6
    F = Frame(CAKE[0] + mid, CAKE[1] - 18.6, 0.0, 0.0)
    L = 0.12
    h.tee = F(0, 0, L)
    crown = 18.6 - 4.0                    # 蛋糕鏟的尖端搭在第一層的邊上
    # 坡的頭尾都磨圓：快的球才不會在頂端飛起來
    rise = lambda v: L + (z1 + 0.02 - L) * float(np.interp(v, *slope))
    v_ = np.linspace(2.6, crown, 60)
    tilt = np.minimum(smooth(2.6, 5.0, v_), smooth(crown, crown - 3.4, v_))
    slope = v_, np.r_[0, np.cumsum((tilt[1:] + tilt[:-1]) / 2)] / ((tilt[1:] + tilt[:-1]) / 2).sum()
    a = h.strip([F(0, 1.3, L), *(F(0, v, rise(v)) for v in np.linspace(2.0, crown, 12))], ((0, 2.6), (0.25, 2.3), (0.9, 2.3), (1, 2.2)), 'wood', left='gold', right='gold', look='gloss', tint=coat('#f1ead8', 'gloss'), snow=0)
    pad(h, F, 0, 0, 3.2, 2.6, [a.start], z=L, edge='sugar', look='none')
    cloth(h, F, rect(-2.4, -1.9, 2.4, 1.9), L - 0.004, '#c9473c', '#f7efe0', 0.8)
    arc = lambda q0, q1, r, n_: [tuple(polar(q, r)[:2]) for q in np.linspace(q0, q1, n_)]
    # 第一層：從蛋糕鏟上來的地方（-33 度）到坡道底下
    t0 = np.degrees(np.arctan2(-4.0, mid))

    def outer(x, y):
        r = np.hypot(x - CAKE[0], y - CAKE[1])
        return 'cream' if r > (R1 + R2) / 2 else 'icing'
    b = h.strip([polar(58, mid, z1), polar(66, mid, z1 + 0.08), polar(80, mid, z1 + 0.45), polar(96, mid, z1 + 0.93), polar(112, mid - 0.1, z1 + 1.41), polar(126, mid - 0.45, z1 + 1.79), polar(138, mid - 1.10, z2 - 0.06), polar(149, mid - 1.95, z2)], ((0, 2.2), (0.85, 2.1), (1, 2.0)), 'wood', bank=((0, 0), (0.18, -13), (0.75, -13), (1, 0)), left='wafer', right='wafer', look='plaster', tint=coat('#e3b26c', 'plaster'), snow=0)
    ledge = Polygon(arc(t0 - 13, 58, R1 - 0.42, 40) + arc(58, t0 - 13, R2 + 0.35, 40))
    h.patch(ledge, z1, 'turf', gates=[a.end, b.start], edge=outer, fillet=0, grid=0.6, ground=True, look='clay', tint=coat('#fbf1e0', 'clay'), snow=0)
    # 第二層：整圈的平台
    c0, c1 = 149, 262
    ring2 = Polygon(arc(c0 - 24, c1, R2 - 0.42, 46) + arc(c1, c0 - 24, R3 + 0.32, 46))
    d = h.strip([polar(c1, 4.86, z2), polar(c1 + 10, 4.86, z2 + 0.08), polar(c1 + 28, 4.84, z2 + 0.43), polar(c1 + 50, 4.80, z2 + 0.90), polar(c1 + 72, 4.72, z2 + 1.37), polar(c1 + 92, 4.40, z3 - 0.14), polar(c1 + 110, 3.60, z3 - 0.01), polar(c1 + 124, 2.90, z3)], ((0, 1.86), (0.8, 1.86), (1, 1.8)), 'wood', bank=((0, 0), (0.15, -12), (0.72, -12), (1, 0)), left='wafer', right='wafer', look='plaster', tint=coat('#e3b26c', 'plaster'), snow=0)
    h.patch(ring2, z2, 'turf', gates=[b.end, d.start], edge=lambda x, y: 'cream' if np.hypot(x - CAKE[0], y - CAKE[1]) > 4.9 else 'icing', fillet=0, grid=0.5, ground=True, look='clay', tint=coat('#f8d3d8', 'clay'), snow=0)
    # 最上面
    lid = Point(CAKE[0], CAKE[1]).buffer(R3 - 0.42, 24)
    cup = tuple(polar(60, 0.95)[:2])
    h.patch(lid, z3, 'turf', gates=[d.end], cup=cup, edge='cream', fillet=0, grid=0.45, ground=True, look='clay', tint=coat('#fbf1e0', 'clay'), snow=0)
    # 薑餅人：在第二層來回走
    c = V(CAKE[0], CAKE[1], z2)
    for i, (q, amp, T, ph) in enumerate(((196, 24, 7.0, 0.0), (228, 20, 5.6, 0.35))):
        s_ = lane.Solid()
        at = polar(q, 4.86, z2)
        g = m.ginger(0.80, i, (BERRY, '#4f8a35')[i]).turn(np.radians(q) + np.pi / 2).move(*at)
        yaw = np.radians(q) + np.pi / 2
        rig.cube(s_, (-0.62, -0.15, 0), (0.62, 0.15, 1.9), 'rail', yaw, at)
        # 朝著來的路走：身體轉九十度，擋住的寬度才夠
        h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=c, period=T, amount=np.radians(amp), phase=ph, solid=rig.pack(s_), show=[g.on_vertices()], light=[at + Z * 2.4]))
    # 蛋糕鏟正前方一排草莓：衝太快的球不會飛出去
    fence = np.array([polar(q, R1 - 0.30, z1) for q in np.linspace(2, 56, 19)])
    k = np.arange(18)
    for f in (np.column_stack([k, k + 1, k + 20, k + 19]), np.column_stack([k + 19, k + 20, k + 1, k])):
        h.solid.add(np.vstack([fence, fence + Z * 1.35]), f, 'curb')
    for i, q in enumerate(np.linspace(5, 53, 8)):
        h.show.append(kit.thin(m.berry(1.02, i), 0.45).turn(np.pi, 0).turn(i * 1.1).move(*(polar(q, R1 - 0.02, z1 + 1.30))).on_vertices())
    cake(w, h, (a, b, d))
    server(w, F, a)
    # 蠟燭
    for ch, q, r, yaw in (('1', 118, 2.0, 0.0), ('4', 62, 2.25, 0.0)):
        at = polar(q, r, z3)
        n_ = m.numeral(ch, BERRY if ch == '1' else '#3f8f86', 1.05)
        h.show.append(n_.move(*(at - Z * 0.03)).on_vertices())
        block = kit.plate(m.FIGURE[ch].buffer(0.13, join_style=2), -0.24, 0.24).move(0, 0, 0.12).scale(1.05)
        h.solid.add(block.p + at, block.f, 'rail')
        tip = at + V(0.12 if ch == '1' else 0.42, 0, 2.86)
        flame(w, h, tip, 1.5)
    for i, q in enumerate((195, 228, 300, 332, 5)):
        if i in (3, 4):
            continue
        at = polar(q, 2.62, z3)
        h.show.append(m.candle(1.5, 0.12, WHITE, ('#e2566a', '#4f86a0', '#e2a93b', '#6fae5f', '#b06fae')[i]).move(*at).on_vertices())
        h.round_solid(at, 0.13, 1.5, 'rail', 10)
        flame(w, h, at + Z * 1.68, 1.0)
    w.marks.append(dict(kind='party', at=V(CAKE[0], CAKE[1], z3 + 0.5), hole=4, size=5.0))
    up = lambda q, r, z: polar(q, r, z)
    h.guide = [h.tee, F(0, 3.4, L), F(0, 9.0, rise(9.0)), F(0, crown, z1), up(-12, mid + 0.2, z1), up(20, mid + 0.2, z1), up(48, mid, z1), up(75, mid, z1 + 0.4), up(100, mid, z1 + 1.3), up(125, mid - 0.4, z1 + 2.1), up(147, 5.9, z2), up(165, 5.0, z2), up(195, 4.86, z2), up(228, 4.86, z2), up(258, 4.86, z2), up(285, 4.86, z2 + 0.35), up(312, 4.8, z2 + 1.05), up(338, 4.6, z2 + 1.8), up(372, 3.6, z3), h.cup]
    h.fly = [F(5.5, -5.0, 5.6), polar(-20, 17.0, 9.0), polar(45, 15.5, 11.0), polar(130, 13.5, 12.5), polar(215, 11.0, 13.0), polar(280, 8.0, 12.2)]
    h.sign, h.sign_z = (F(-2.6, -0.3), 0.35), 0.06
    return h


def flame(w, h, at, s=1.0):
    """燭火：小小的，會晃"""
    rig.puff(w, at, 'Flame', (0, 0, 0.42), (0.006, 0.006, 0.006), 0.05, 0.16 * s, 0.34, ('#ffd27a', '#ffb04a'), 2.2, 0.95, -0.2, 14)
    w.marks[-1]['hole'] = 4
    w.lamps.append((tuple(at + Z * 0.15), (1.0, 0.72, 0.36), 9.0 * s, 0.10))


def cake(w, h, ramps):
    """三層蛋糕：每一層一圈流下來的糖霜，側面灑滿糖珠。`ramps`：蛋糕鏟和兩條威化餅坡道，糖霜和奶油要讓開"""
    from shapely.affinity import translate as shift
    from shapely.ops import unary_union
    foot = [Polygon(np.vstack([r.rings[:, 0, :2], r.rings[::-1, -1, :2]])).buffer(k, join_style=2) for r, k in zip(ramps, (0.07, 0.16, 0.16))]
    floors = [unary_union([q for q, pts, _ in h.outlines if q.contains(Point(*polar(e, r)[:2])) and abs(pts[:, 2].mean() - z) < 0.2]) for (_, z), (e, r) in zip(TIERS, ((20, 7.6), (200, 4.86), (60, 1.8)))]
    lanes = [shift(unary_union([a_, b_]), -CAKE[0], -CAKE[1]).buffer(-0.004) for a_, b_ in zip(foot, floors)]          # 每一層上來的坡道和球道：上面不能有糖霜
    # 坡道剛離開檯面的地方，糖霜往外縮，才不會從坡道的牆裡穿進來
    narrow = [lambda q: 0.42 - 0.30 * smooth(40, 47, q) * smooth(104, 92, q), lambda q: 0.42 - 0.22 * smooth(238, 246, q) * smooth(304, 292, q), lambda q: 0.42 + 0 * q]
    tone = ((PINK, '#f7dcc0'), ('#fdf4e4', '#f3a9b6'), (PINK, '#fbe9cf'))
    rng = np.random.default_rng(12)
    c = V(CAKE[0], CAKE[1], 0)
    w.add(lathe([(0, 0.02), (11.6, 0.02), (11.7, 0.08), (11.7, 0.20), (11.6, 0.24), (9.0, 0.24), (4.0, 0.24)], 96, 'gloss', coat('#dcb65a', 'gloss'), 40).move(*c).on_vertices())
    low = 0.24
    pal = ('#e2566a', '#4fa3c0', '#f2c14e', '#7fb85f', '#b07fc0', '#ffffff')
    for i, (R, z) in enumerate(TIERS):
        side = lathe([(R, low), (R + 0.02, low + 0.1), (R + 0.02, z - 0.5), (R, z - 0.06)], int(R * 11), 'plaster', coat(tone[i][1], 'plaster'), 60, up=None)
        if ((side.p[:, :2] * side.n[:, :2]).sum(1)).mean() < 0:
            side.f, side.n = side.f[:, ::-1], -side.n
        side = kit.finer(side, 0.2 if i else 0.7)
        if i:
            # 坡道從邊上切進來的地方：側面的上緣壓到坡道下面，不然會從坡面戳出來
            from scipy.spatial import cKDTree
            way = ramps[i].rings.reshape(-1, 3)
            on = shapely.contains_xy(foot[i].buffer(-0.09), side.p[:, 0] + c[0], side.p[:, 1] + c[1])          # 斷的地方剛好藏在坡道的牆裡
            under = way[cKDTree(way[:, :2]).query(side.p[on, :2] + c[:2])[1], 2]
            side.p[on, 2] = np.where(side.p[on, 2] > under - 0.05, under - 0.09, side.p[on, 2])
        side.tint = side.tint * (0.95 + 0.08 * kit.N0(side.p, 0.9, 2))[:, None]
        w.add(side.move(*c).on_vertices())
        cover = Point(CAKE[0], CAKE[1]).buffer(R - 0.02, 40).difference(Point(CAKE[0], CAKE[1]).buffer(TIERS[i + 1][0] - 0.1 if i < 2 else 1.4, 24)).difference(foot[i])
        cover = lay(cover, z - 0.05, ('#fbf1e0', '#f8d3d8', '#fbf1e0')[i], 0.0, 'clay')
        cover.film[:] = 0
        w.add(flat_on(cover, 0.8))
        w.add(m.glaze(R, z, (1.15, 1.0, 0.8)[i], tone[i][0], i, narrow[i], (17, 17, 15)[i], lanes[i], (-33, 142, 10)[i]).move(*c).on_vertices())
        # 側面的糖珠
        P = []
        for _ in range(int(R * (z - low) * 2.6)):
            q = rng.uniform(0, 2 * np.pi)
            zz = low + rng.uniform(0.25, 1.0) ** 1.4 * (z - low - 1.3) if z - low > 1.6 else low + 0.3
            col = pal[rng.integers(6)]
            g = m.orb((0, 0, 0), (0.035, 0.12, 0.035), col, 'gloss', 1) if rng.random() < 0.6 else m.orb((0, 0, 0), 0.055, col, 'gloss', 1)
            P.append(g.turn(rng.uniform(0, 3.1), 0).move(R + 0.04, 0, zz).turn(q))
        w.add(join(P).move(*c).on_vertices())
        # 底下一圈奶油珠
        n = int(R * 2 * np.pi / 0.62)
        beads = join([m.orb((R + 0.05, 0, low + 0.14), (0.27, 0.30, 0.22), WHITE, 'clay', 2).turn(2 * np.pi * k / n) for k in range(n)
                      if i == 0 or (360 * k / n - (0, 56, 260)[i]) % 360 > 34])          # 坡道剛起步的那一段沒有
        w.add(beads.move(*c).on_vertices())
        rig_ring(h, c, R, low, z - 0.05)
        low = z - 0.05
    # 每一層沒有球道的地方：奶油花和草莓
    (R1, z1), (R2, z2), (R3, z3) = TIERS
    for q in np.arange(80, 306, 14.0):
        at = polar(q, 7.7, z1 - 0.03)
        if 60 < q < 160:
            continue
        w.add(m.swirl(0.72, 0.62, WHITE, int(q), 6, 25).move(*at).on_vertices(), kit.thin(m.berry(1.0, q), 0.5).turn(np.pi, 0).move(*(at + Z * 1.62)).on_vertices())
    for q in np.arange(306, 480, 17.0):
        at = polar(q, 5.75, z2 - 0.03)
        w.add(m.swirl(0.30, 0.42, WHITE, int(q), 5, 15).move(*at).on_vertices())


def rig_ring(h, c, r, z0, z1):
    """一層蛋糕的側面和上面的碰撞"""
    n = 60
    a = np.arange(n) * 2 * np.pi / n
    ring = np.column_stack([np.cos(a), np.sin(a)]) * r + c[:2]
    lo, hi = np.column_stack([ring, np.full(n, z0)]), np.column_stack([ring, np.full(n, z1)])
    q, k = np.arange(n), (np.arange(n) + 1) % n
    h.solid.add(np.vstack([lo, hi, [(c[0], c[1], z1)]]), np.concatenate([np.column_stack([q, k, k + n]), np.column_stack([q, k + n, q + n])]), 'rail')


def server(w, F, st):
    """蛋糕鏟：金色的邊，尾巴的柄"""
    g = st.rings
    low = g[:, [0, -1]].copy()
    low[..., 2] -= 0.10
    i = np.argmin(np.abs(g[:, 0, 2] - 0.40))
    under = surface(low[i - 3:], 'gloss', tint=coat('#cfa748', 'gloss'))
    under.f, under.n = (under.f[:, ::-1], -under.n) if under.n[:, 2].mean() > 0 else (under.f, under.n)
    w.add(under.on_vertices())
    for u in (-0.62, 0.62):
        w.add(F.put(m.macaron(0.80, ('#a9d3b0', '#f0a3b0')[u > 0], 3), u, 8.0, 0.02).on_vertices())
    for k in range(2):
        w.add(F.put(m.macaron(0.92, ('#f0c36a', '#b9a3d6')[k], k), 0.0, 12.4, 0.02 + 0.94 * k).on_vertices())


HOLES = [h1, h2, h3, h4, h5]


# ── 檯面上其他的東西 ──
def dress(w, holes):
    put = lambda part, x, y, yaw=0.0, z=0.0, s=1.0: w.add(part.put((x, y, z), yaw, s).on_vertices())
    # 窗戶底下
    put(m.jar(2.0, 5.4, '#e8c98a', 'wood', '麵粉', 1), -19.6, 31.2, 0.05)
    put(m.jar(1.8, 4.6, '#a3101f', '#c9473c', '草莓', 3), -15.2, 31.4, -0.06)
    put(m.jar(1.9, 5.0, '#4a2a1c', 'wood', '咖啡', 2), -11.0, 31.2, 0.04)
    put(m.crock(1), -5.6, 30.8, 0.2)
    put(m.moka(1.15), -0.4, 30.4, 0.5)
    put(m.cereal(), 5.8, 31.2, 0.06)
    put(m.carton(), 11.4, 30.6, -0.18)
    put(m.honey(1.1), 24.6, 30.6, 0.1)
    put(m.jar(1.7, 4.2, '#7da04a', '#4f86a0', '醃瓜', 5), 40.0, 30.6, -0.1)
    put(m.tin('#3f7f78', '茶葉'), 38.6, 25.0, -0.4, 0, 1.15)
    # 窗台上的香草
    for i, x in enumerate((-25.0, -19.0, 14.0, 20.0, 26.5)):
        put(kit.thin(m.herb(('#c96f4a', '#e8dcc4', '#4f86a0', '#c96f4a', '#e2a93b')[i], i, i % 3, 0.95), 0.6), x, 31.6, i * 1.3, 12.5)
    # 左邊：洗好的水果、桿麵棍、餅乾
    put(m.pin(9.0, 0.8), -40.0, -7.5, 0.35, 0.8)
    put(m.bowl(3.3, 2.1, '#7fb0a0'), -40.0, 3.2, 0.3)
    put(m.apple(1.3, '#c8261f', 1), -38.4, 25.6, 0.4), put(m.apple(1.2, '#9fb83a', 2), -41.2, 27.2, 1.4), put(m.apple(1.25, '#d8532a', 3), -40.4, 23.6, 2.6)
    put(m.banana(6.4, 1), -41.8, 13.8, 1.2)
    put(m.cheese(1.25), -38.2, 9.4, -0.5)
    # 中間空的地方
    put(m.lemon_half(1.25, 1), 1.2, -23.6), put(m.lemon_half(1.2, 4), 3.9, -22.2, 1.0)
    put(m.macaron(1.05, '#f0a3b0', 1), 4.6, -17.6), put(m.macaron(1.05, '#a9d3b0', 2), 2.6, -15.8), put(m.macaron(1.0, '#f0c36a', 3), 3.9, -16.9, 0.6, 1.0)
    put(m.cookie(1.6, 1), -17.6, -9.0, 0.3), put(m.cookie(1.5, 2), -14.8, -7.6, 1.2), put(m.cookie(1.45, 3).turn(0.16, 0), -16.2, -8.2, 2.0, 0.40)
    # 右前方：咖啡和蘋果
    put(m.cup(1.9, 3.0, '#e8dcc4'), 30.6, -15.0, -0.7)
    put(m.napkin(13.0, 10.0, '#4f86a0', '#f4efe2', 0.8, 2), 30.4, -15.2, 0.22)
    put(m.cookie(1.5, 6), 34.6, -17.6, 0.8, 0.10)
    put(m.apple(1.35, '#c8261f', 6), 24.0, -21.0, 0.2)
    put(m.carton('#d9795f', '果汁', 0.86), 37.6, -9.6, 0.5)
    for i, (x, y, r) in enumerate(((21.0, -7.6, 0.42), (22.1, -6.9, 0.40), (21.4, -6.2, 0.38), (6.4, -10.4, 0.40), (5.6, -9.6, 0.38), (-20.0, -10.4, 0.40), (22.6, 4.6, 0.4))):
        put(m.orb((0, 0, r * 0.92), r, '#34449a', 'gloss', 2), x, y)
    # 大貓：蹲在窗邊看球，頭會慢慢轉、尾巴會甩
    if holes:
        watch(w, holes[-1], V(19.4, 23.0, 0), -0.50, 1.12)
    for i, x in enumerate((-24.0, 2.0, 28.0)):
        w.add(m.lamp(21.0, ('#3f8f86', '#c9473c', '#e2a93b')[i]).move(x, 3.0, 29.0).on_vertices())
        w.lamps.append(((x, 3.0, 30.0), (1.0, 0.80, 0.56), 2600.0, 0.9))


def watch(w, h, at, yaw, s):
    body, head, tail, neck, root = m.cat_parts(s)
    w.add(body.put(at, yaw).on_vertices())
    far = lane.Solid()
    rig.cube(far, (-0.1, -0.1, 0), (0.1, 0.1, 0.1), 'rail', 0, at + Z * 3)
    turn = lambda p: kit.rot(yaw) @ np.asarray(p, float) + at
    h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=turn(neck), period=11.0, amount=0.42, phase=0.1, solid=rig.pack(far), show=[head.put(at, yaw).on_vertices()], light=[turn(neck) + V(-2.4 * s, -3.4 * s, 1.2)]))
    w.marks.append(dict(kind='beat', at=turn(neck), beat=['meow', 53, 0.4, 0.8]))
    h.movers.append(dict(kind='swing', axis=(0, 0, 1), origin=turn(root), period=4.6, amount=0.22, phase=0.0, solid=rig.pack(far), show=[tail.put(at, yaw).on_vertices()], light=[turn(root) + V(2.6 * s, -1.0 * s, 1.6)]))


def garden(w):
    """窗外：院子的樹、一排籬笆和天空"""
    p, f = kit.ico(3)
    rng = np.random.default_rng(3)
    for i, (x, y, z, r) in enumerate(((-52, 104, -6, 20), (-24, 118, -2, 24), (4, 110, -8, 18), (30, 120, 0, 25), (58, 106, -5, 20), (84, 122, -2, 22), (-80, 118, 0, 24), (-6, 140, 6, 26), (46, 146, 6, 28), (-48, 146, 6, 26))):
        q = p * [1.0, 1.0, 0.85]
        q = q * (1 + 0.13 * kit.N0(q * 2.2 + i * 7, 1, 3) + 0.05 * kit.N0(q * 7 + i, 1, 2))[:, None]
        g = mesh(q * r, f, 'leaf', 180, V(0.60, 0.95, 0.32) * rng.uniform(0.85, 1.1))
        g.tint = g.tint * (0.66 + 0.5 * smooth(-0.6, 0.9, g.p[:, 2] / r))[:, None]
        w.add(g.move(x, y, z + 6).scale(0.70).on_vertices())
    g = m.upward(surface(np.stack([*np.meshgrid(np.linspace(-70, 70, 6), np.linspace(37.5, 76, 5), indexing='ij'), np.full((6, 5), -4.0)], -1), 'leaf', tint=V(0.60, 1.0, 0.34)))
    w.add(g.on_vertices())
    C = []
    for x in np.arange(-66, 66, 3.1):
        C.append(slab((-1.2, -0.25, 0), (1.2, 0.25, 15.5), '#f4efe2', bevel=0.1).move(x, 62.0, -4.0))
    w.add(join([*C, slab((-68, -0.5, 3.0), (68, -0.2, 4.8), '#f4efe2', bevel=0.1).move(0, 62.0, -4.0), slab((-68, -0.5, 10.4), (68, -0.2, 12.2), '#f4efe2', bevel=0.1).move(0, 62.0, -4.0)]).on_vertices())


def build(pick=None):
    w = World('kitchen', None, ((-46, -30), (44, 36)))
    w.snowy, w.moss, w.cover, w.rough = False, 0.0, 'sand', 0.0
    w.tune = dict(glow=2.0, tree=True)
    w.lamps, w.clear, w.planted = [], [], []
    bare = lambda *a, **k: None
    w.styles.update(
        veggies=veggies, crusty=crusty, cream=cream, pulp=functools.partial(pulp, skirt=1.02), pulp0=functools.partial(pulp, high=0.30, thick=0.26, skirt=1.0), bare=bare,
        sugar=functools.partial(curbs.stone, high=0.30, thick=0.36, skirt=0.10, snow=0, lo=0.40, hi=0.44, layer='plaster', tint=coat('#fbf8f1', 'plaster'), cap=None, mortar=hexa('#c9bfa8')), drop=functools.partial(flush, skirt=0.10, color='#a76c38'), biscuit=functools.partial(curbs.stone, high=0.26, thick=0.30, skirt=0.04, snow=0, lo=0.55, hi=0.60, layer='plaster', tint=coat('#d29a52', 'plaster'), cap=None, mortar=hexa('#8a5a28')),
        berries=berries, icing=functools.partial(wall_only, high=0.9, thick=0.1, mat='rail'), gold=functools.partial(swept, high=0.20, thick=0.12, skirt=0.10, color='#dcb65a', layer='gloss'),
        wafer=functools.partial(swept, high=0.36, thick=0.22, skirt=0.42, color='#c98b45', layer='plaster'))
    w.sun = dict(toward=tuple(m.SUN), power=5.4, color=(1.0, 0.89, 0.72), angle=0.7)
    w.sun_flat = float(m.SUN[2])

    def light():
        import stage
        return m.room_light(stage)
    w.sky_light = light
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    for h in w.holes:
        h.finish(w.styles)
    # 場外的地：檯面，牆，冰箱
    (x0, y0), (x1, y1) = w.size
    w.X, w.Y = np.meshgrid(np.linspace(x0, x1, int(round((x1 - x0) / w.cell)) + 1), np.linspace(y0, y1, int(round((y1 - y0) / w.cell)) + 1))
    on = (w.X > m.BAR[0]) & (w.X < m.BAR[1]) & (w.Y > m.BAR[2]) & (w.Y < m.BAR[3] + 9)
    w.Z = np.where(on, 0.0, m.FLOOR)
    w.far, w.low = np.zeros_like(w.X), w.Z.copy()
    w.blocks = [(m.BAR[0], m.BAR[1], m.BAR[3], m.BAR[3] + 3, 14.0)]
    w.terrain = lambda: []
    w.settle()
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = (pick[i] if pick else i + 1) + 9
        w.add(rig.tee_sign(n, h.name, h.par, base=coat('#c08a52', 'wood'), plate=('#c9473c', '#3f8f86', '#c98a2e')[i % 3], snow=False).put((at[0], at[1], getattr(h, 'sign_z', 0.0)), h.yaw + yaw))
    dress(w, w.holes)
    tees = np.array([h.tee for h in w.holes])
    w.parts = refine(w.parts, 1.25, tees)
    for h in w.holes:
        h.show = refine(h.show, 1.25, tees)
    w.add(*m.kitchen())
    garden(w)
    return w


def berries(hole, path, out, up, ring, high=0.32, thick=0.44):
    """藍莓和覆盆子一顆接一顆"""
    hole.curb_solid(path, out, up, ring, high, thick, 0.2, 'curb')
    s, at = curbs._walk(path)
    n = max(1, int(round(s[-1] / 0.42)))
    for i in range(n):
        q = np.array([(i + 0.5) * s[-1] / n])
        c = at(q, path)[0] + at(q, out)[0] * 0.21
        if i % 3 == 2:
            g = kit.thin(m.berry(0.40, i), 0.4).turn(np.pi, 0).move(0, 0, 0.47)
        else:
            g = join([m.orb((0, 0, 0.19), (0.215, 0.215, 0.20), '#34449a', 'gloss', 2), m.orb((0, 0, 0.385), (0.07, 0.07, 0.015), '#1f2a66', 'gloss', 1)])
        hole.show.append(g.turn(i * 1.7).move(*c).on_vertices())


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
