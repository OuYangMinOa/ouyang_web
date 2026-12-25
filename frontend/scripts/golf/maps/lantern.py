"""燈籠山城：傍晚靠海的山坡老街。往北是山、最高處有寶塔，往南是港口和海。

  北（+y）
    5 屋瓦          9 天燈（寶塔）
  6 水圳    1 石階
    2 茶壺   3 燈籠巷   4 礦車
        7 鼓樓
              8 舞龍
  南：港口、海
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
import lantern_models as m
import rig
import town
from kit import V, beam, box, hexa, join, lathe, rock, smooth, spline, surface, tube, unit
from lane import Hole, gutter_section, pipe_section
from rig import Frame, pad, turn_to
from town import DARK, EMBER, GOLD, LACQUER, PAPER, SLATE, TERRA, sweep
from village import Wall, stone_rows
from world import World

TURF = '#c3d398'
SEA = -15.0
YS = np.array([-900, -200, -74, -60, -52, -40, -20, 0, 20, 40, 60, 120, 900], float)
ZS = np.array([-60, -42, -23, -15.2, -12.2, -9.6, -4.0, 1.5, 7.5, 13.5, 18.5, 33, 60], float)
Z = V(0, 0, 1)


def ground(x, y):
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    p = np.stack([x, y], -1)
    k = y + 4.0 * kit.N0(p, 0.028, 2)
    z = sum(np.interp(k + d, YS, ZS) for d in (-7, -3.5, 0, 3.5, 7)) / 5
    inland = smooth(-58, -40, y)
    z = z + inland * (0.8 * kit.N0(p, 0.05, 3) + 4.2 * np.exp(-((x - 40) ** 2 + (y - 47) ** 2) / 13**2) + 0.035 * np.clip(np.abs(x) - 45, 0, 60))
    return z


# ── 共用 ──
def flight(h, F, u0, u1, v0, z0, n, rise, run, seed=0, tint=1.0):
    """一段往下的石階，n 階。回傳（上面的接線, 下面的接線）"""
    rows = [(v0, z0)]
    for k in range(n - 1):
        rows += [(v0 + k * run + 0.012, z0 - (k + 1) * rise), (v0 + (k + 1) * run, z0 - (k + 1) * rise)]
    rows.append((v0 + (n - 1) * run + 0.012, z0 - n * rise))
    us = np.linspace(u0, u1, 5)
    g = np.array([[F(u, v, z) for u in us] for v, z in rows])
    r, c = len(rows), len(us)
    i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
    q = i * c + j
    h.pieces.append((g.reshape(-1, 3), np.stack([q, q + 1, q + c + 1, q + c], -1).reshape(-1, 4), 'stone', {}))
    end = rows[-1][0]
    h.outlines.append((F.ring([(u0, v0), (u1, v0), (u1, end), (u0, end)]), g.reshape(-1, 3), True))
    s = town.steps(u1 - u0, rise, run, n - 1, seed, tint)
    nose = town.steps(u1 - u0, rise, 0.30, 1, seed + 50, tint).move(0, (n - 1) * run, (n - 1) * rise + 0.004)
    s = join([s, nose])
    s.project((0, 0, 0), (1, 0, 0), unit(V(0, 1, 1)), rank=1, dense=1.0)
    h.show.append(s.put(F((u0 + u1) / 2, v0 + (n - 1) * run, z0 - n * rise), F.yaw + np.pi))
    # 兩側的垂帶石由外面砌：先補好碰撞
    for u in (u0, u1):
        p = np.array([F(u, v0, z0 - rise - 0.6), F(u, end, z0 - n * rise - 0.6), F(u, end, z0 - n * rise + 0.55), F(u, v0, z0 + 0.45)])
        h.solid.add(p, [[0, 1, 2, 3]], 'curb')
    return g[0], g[-1]


def side_wall(w, h, F, u, v0, z0, v1, z1, right, high=0.34):
    """石階旁邊斜斜的矮牆；`right`：在右手邊"""
    k = max(2, int(np.hypot(v1 - v0, z1 - z0) / 0.5) + 1)
    t = np.linspace(0, 1, k)
    p = np.array([F(u, v0 + (v1 - v0) * q, z0 + (z1 - z0) * q) for q in (t if right else t[::-1])])
    curbs.stone(h, p, np.tile(F.way(1 if right else -1, 0), (k, 1)), np.tile(Z, (k, 1)), False, high=high, thick=0.36, skirt=0.5, snow=0)


def stone_lamp(w, h, at, s=1.0, seed=0):
    """球會撞到的石燈籠"""
    w.add(town.stone_lamp(s, seed).move(*at))
    h.round_solid(at, 0.40 * s, 1.0 * s, 'curb', 10)
    w.lamps.append((np.asarray(at, float) + V(0, 0, 1.12 * s), (1.0, 0.55, 0.22), 26 * s * s, 0.12))


def candle(w, x, y, yaw=0.0, high=2.3, seed=0):
    """街燈：立在地上"""
    def make():
        z = float(w.height(x, y))
        w.add(town.candle(high, seed).put((x, y, z), yaw))
    w.later.append(make)
    c, s = np.cos(yaw), np.sin(yaw)
    w.glows.append((x + 0.52 * c, y + 0.52 * s, high - 0.35))


def posts(w, F, u, v, high, name=None, seed=0, thick=0.2, base=LACQUER, over=0.55):
    """跨在球道上的木架：兩根柱子、橫樑。`u` 是一半的寬"""
    def make():
        g = []
        for s in (-1, 1):
            a = F(s * u, v)
            z = float(w.height(*a[:2]))
            w.add(tube(np.array([V(a[0], a[1], z - 0.4), V(a[0], a[1], F.o[2] + high)]), thick / 2, 10, 'gloss', hexa(base) * 0.7, caps='gloss').on_vertices())
            w.add(lathe([(0, -0.3), (0.21, -0.3), (0.23, 0.10), (0.14, 0.24), (0, 0.24)], 10, 'stone').move(a[0], a[1], z).on_vertices())
        g = [sweep(town.swallow((-u - over, 0, 0), (u + over, 0, 0), 0.16, 11, 4), 0.17, 0.22, 'gloss', hexa(base) * 0.7), sweep(np.array([(-u - 0.1, 0, -0.42), (u + 0.1, 0, -0.42)]), 0.11, 0.15, 'gloss', hexa('#24505a') * 0.9)]
        for x in np.linspace(-u * 0.66, u * 0.66, 4):
            g.append(box((x - 0.05, -0.06, -0.36), (x + 0.05, 0.06, -0.10), 'gloss', hexa(GOLD) * 0.8, 0.008))
        for s in (-1, 1):
            g.append(sweep(np.array([(s * u, 0, -0.95), (s * (u - 0.55), 0, -0.45)]), 0.08, 0.10, 'gloss', hexa(base) * 0.7))
        w.add(F.put(join(g).on_vertices(), 0, v, high))
    w.later.append(make)


# ── 1 石階 ──
def h1(w):
    """從山門往下，一段石階、一段平台，滑道快但是窄"""
    h = Hole(w, '石階', 3, TURF)
    F = Frame(0, 36, 12.6, np.pi)
    h.tee = F(-0.75, 0)
    L, M, R, E = -2.7, 1.0, 1.36, 2.62
    n, rise, run, flat = 13, 0.17, 0.56, 2.7
    v, z = 1.7, 0.0
    seg = []
    for k in range(3):
        a, b = flight(h, F, L, M, v, z, n, rise, run, k * 3 + 1)
        v1, z1 = v + (n - 1) * run + 0.012, z - n * rise
        c = (R + E) / 2
        ramp = h.strip(F.pts([(c, v, z), (c, v + 0.8, z - 0.12), (c, (v + v1) / 2, (z + z1) / 2), (c, v1 - 0.8, z1 + 0.12), (c, v1, z1)]), E - R, 'stone', snow=0.5, look='stone', left='slab', right='slab')
        side_wall(w, h, F, L, v, z - 0.06, v1, z1 - 0.02, False)
        seg.append((a, b, ramp, v, z, v1, z1))
        v, z = v1 + flat, z1
    h.patch(F.ring([(L, -1.3), (E, -1.3), (E, 1.7), (L, 1.7)]), F.o[2], gates=[seg[0][0], seg[0][2].start], fillet=0, edge='slab')
    for k in range(2):
        _, b, ramp, _, _, v1, z1 = seg[k]
        a2, _, ramp2, v2, _, _, _ = seg[k + 1]
        h.patch(F.ring([(L, v1), (E, v1), (E, v2), (L, v2)]), F.o[2] + z1, 'stone', gates=[b, ramp.end, a2, ramp2.start], fillet=0, edge='slab', snow=0.6)
        for u in ((-1.75,) if k == 0 else (-2.15, 0.25)):
            stone_lamp(w, h, F(u, (v1 + v2) / 2 + 0.1, z1), 0.92, k + int(u * 3) + 9)
    _, b, ramp, _, _, v3, z3 = seg[2]
    h.patch(F.ring([(L, v3), (E, v3), (E + 0.7, v3 + 1.6), (E + 0.7, v3 + 6.4), (E - 0.8, v3 + 7.9), (L + 0.8, v3 + 7.9), (L - 0.7, v3 + 6.4), (L - 0.7, v3 + 1.6)]), F.height(lambda u, q: z3 + 0.35 * smooth(v3 + 5.0, v3 + 7.6, q)),
            gates=[b, ramp.end], cup=tuple(F(0.55, v3 + 5.0)[:2]), grid=0.6)
    h.guide = [h.tee, F(-0.75, 1.7), *[F(-0.8, (s[3] + s[5]) / 2, (s[4] + s[6]) / 2 + 0.1) for s in seg], F(-0.4, v3 + 1.5, z3), h.cup]
    h.sign = F(-3.55, 0.3), 0.45
    h.fly = [V(0, 42.5, 15.8), V(0.4, 38, 14.6), V(0.4, 33.5, 13.9), V(0, 28, 14.2), V(-0.4, 19, 12.4), V(0, 12.7, 9.4)]
    # 山門
    w.add(F.put(town.gate(6.6, 3.9), 0, -2.6, -0.1))
    # 跨街的燈籠
    for i, v0 in enumerate((4.0, 7.6, 12.6, 16.4, 21.6, 25.6)):
        zz = -v0 * 0.235
        w.add(town.string(F(-4.9, v0, zz + 5.0), F(4.9, v0 + (0.9 if i % 2 else -0.9), zz + 5.2), 0.75, 1.35, 0.19, i))
    return h


# ── 2 茶壺 ──
def h2(w):
    """衝上竹片，掉進大茶壺，從壺嘴倒進茶杯"""
    h = Hole(w, '茶壺', 3, TURF)
    F = Frame(-10.8, 5.4, 4.3, np.pi / 2)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 2.6)]), 2.8)
    pad(h, F, 0, 0, 2.8, 2.2, [a.start])
    P, C = (0.0, 12.4), (-5.25, 12.4)
    tray = F.shape(rect(-8.3, 2.6, 3.3, 15.4).buffer(-1.0).buffer(1.0))
    h.patch(tray, F.o[2], 'wood', gates=[a.end], edge='tray', fillet=0, tint='#c49a6c', yaw=F.yaw, holes=[F.disc(*C, 0.9)], hole_edge=None)
    # 竹片：兩邊翹起來的坡道
    chute = lambda a_, t: gutter_section(a_, 0.30 * smooth(0.02, 0.25, t) + 0.01, 0.55)
    r1 = h.strip(F.pts([(0, 3.9, -0.04), (0, 4.8, 0.10), (0, 6.4, 0.66), (0, 9.6, 2.16), (0, 10.7, 2.60), (0, P[1] - 1.0, 2.72)]), ((0, 2.1), (0.25, 1.7), (1, 1.6)), 'wood', section=chute, left='rim', right='rim', ground=False, snow=0, tint='#cdb06a', under=('wood', 0.07))
    for q, z in ((7.2, 0.92), (9.6, 2.04)):
        for s in (-1, 1):
            w.add(F.put(tube(np.array([(s * 0.95, 0, 0), (-s * 0.18, 0, z)]), 0.07, 8, 'gloss', hexa('#b7a05a') * 0.8).on_vertices(), 0, q))
            rig.rod(h.solid, F(s * 1.02, q, -0.06), F(-s * 0.18, q, z), 0.07, 'rail', 8)
    rig.slab(h.solid, r1, 0.07)
    # 茶壺（壺嘴朝 -u）
    pot = m.teapot()
    w.add(F.put(pot, *P))
    body = lathe(m.POT, 22, 'gloss', 1.0, 40).put(F(*P), F.yaw)
    h.solid.add(body.p, body.f, 'rail')
    lid = F(0, P[1] + 1.22, 3.52)
    w.add(m.pot_lid().turn(-1.28, 0).put(lid, F.yaw))
    way = F.way(0, -np.cos(0.29), 0) + Z * np.sin(0.29)
    rig.rod(h.solid, lid - way * 0.10, lid + way * 0.10, 1.32, 'rail', 18)
    for s in (-1, 1):
        rig.rod(h.solid, F(s * 1.21, P[1], 2.4), F(s * 1.10, P[1], 3.6), 0.13, 'rail', 8)
    ride = [F(0, P[1], 2.35), F(0, P[1], 1.2), F(-1.5, P[1], 0.9), F(-2.45, P[1], 1.55), F(-3.05, P[1], 2.45), F(-3.42, P[1], 2.86)]
    h.zones.append(dict(kind='carry', shape='cylinder', at=F(*P, 2.40), half=(0.93, 0.93, 0.24), path=ride, speed=5.5, wait=0.35, exit=tuple(F.way(-2.35, 0, 0.35))))
    w.marks += [dict(kind='smoke', at=F(-3.5, P[1], 3.0)), dict(kind='smoke', at=F(*C, 1.0))]
    # 茶杯：裡面是果嶺
    bowl = lambda u, q: 0.36 + 0.66 * np.clip((np.hypot(u - C[0], q - C[1]) - 0.95) / 1.04, 0, 1.05) ** 2.1
    h.patch(F.disc(*C, 1.99, 14), F.height(bowl), cup=tuple(F(C[0] - 0.55, C[1] + 0.35)[:2]), edge='bare', grid=0.34, fillet=0, ground=False)
    w.add(m.teacup(turf=True).move(*F(*C)))
    wall = lathe(m.CUP, 28, 'gloss', 1.0, 40).move(*F(*C))
    h.solid.add(wall.p, wall.f, 'curb')
    # 湯匙：另一條路，直接推上杯口
    spoon = lambda a_, t: gutter_section(a_, 0.20 * smooth(0.02, 0.3, t) + 0.01, 0.5)
    r2 = h.strip(F.pts([(C[0], 5.4, -0.03), (C[0], 6.4, 0.10), (C[0], 8.6, 0.72), (C[0], 9.7, 1.10), (C[0], C[1] - 2.03, 1.16)]), ((0, 2.1), (0.3, 1.35), (1, 1.15)), 'stone', section=spoon, look='gloss', left='rim2', right='rim2', ground=False, snow=0, tint='#e8eeec', under=('gloss', 0.06))
    for s in (-1, 1):
        w.add(tube(np.array([F(C[0] + s * 0.3, 8.8, 0.0), F(C[0] + s * 0.3, 8.8, 0.70)]), 0.06, 8, 'gloss', hexa('#dfe6e4')).on_vertices())
        rig.rod(h.solid, F(C[0] + s * 0.3, 8.8, -0.05), F(C[0] + s * 0.3, 8.8, 0.70), 0.06, 'rail', 8)
    rig.slab(h.solid, r2, 0.06)
    # 托盤上的小東西
    for u, q, s, up in ((-2.5, 6.9, 0.26, False), (2.0, 7.3, 0.26, False), (-2.6, 9.8, 0.26, True)):
        cup = m.teacup(s)
        if up:
            cup.turn(np.pi, 0).move(0, 0, 1.10 * s)
        w.add(cup.move(*F(u, q, 0.01)))
        h.round_solid(F(u, q), 0.50, 0.30, 'curb', 14)
    can = join([lathe([(0, 0), (0.62, 0), (0.62, 1.35), (0.60, 1.38)], 26, 'gloss', hexa('#24505a')), lathe([(0.64, 1.36), (0.64, 1.62), (0.55, 1.66), (0, 1.67)], 26, 'gloss', hexa(GOLD) * 0.8), m.wrap(rig.letters('高山茶', 0.36, 0.0, 0.006, '#ead9a6'), lambda z: np.full(np.shape(z), 0.632)).move(0, 0, 0.75)])
    w.add(can.on_vertices().put(F(2.35, 14.2), F.yaw + 0.5))
    h.round_solid(F(2.35, 14.2), 0.62, 1.6, 'curb', 16)
    h.guide = [h.tee, F(0, 3.6), F(0, 6.4, 0.66), F(0, 11.0, 2.66), F(*P, 2.6), F(-3.4, P[1], 2.8), F(*C, 0.5), h.cup]
    h.fly = [F(5.5, -3.5, 4.5), F(5.5, 7.0, 5.2), F(3.5, 16.5, 5.6), F(-7.5, 17.5, 4.2), F(-10.5, 10.0, 3.6)]
    h.sign = F(-2.4, 0.2), 0.35
    w.lamps.append((F(-2.0, 9.5, 4.2), (1.0, 0.62, 0.32), 170, 0.5))
    return h


# ── 3 燈籠巷 ──
def giant_lantern(h, at, way, high, r, amount, period, phase, word, tint=EMBER):
    """吊在巷子上、左右擺的大燈籠"""
    at, d = np.asarray(at, float), unit(np.asarray(way, float))
    top = at + V(0, 0, high)
    hang = 2.36 * r + 0.10
    lamp = town.lantern(r, tint, tassel=False, word=word, sides=20, rows=11).turn(np.arctan2(d[1], d[0]) - np.pi / 2)
    rope = tube(np.array([(0, 0, 0), (0, 0, high - hang)]), 0.028, 6, 'cloth', hexa('#5a3a28'), caps=None)
    h.movers.append(dict(kind='swing', axis=tuple(d), origin=top, period=period, phase=phase, amount=amount, solid=lantern_solid(at + V(0, 0, hang), r), show=[join([lamp, rope]).move(*(at + V(0, 0, hang)))], light=at + V(0, 0, 0.6)))


def lantern_solid(o, r):
    t = np.linspace(-1, 1, 9)
    h2 = r * 0.9
    mid = -r * 0.42 - h2
    rows = [(0.0, mid - h2 - r * 0.10), (r * 0.36, mid - h2 - r * 0.10)] + [(r * (1 - 0.60 * abs(q) ** 2.7), mid + q * h2) for q in t] + [(r * 0.3, mid + h2 + 0.1), (0.0, mid + h2 + 0.1)]
    g = lathe(rows, 16, 'cloth', 1.0, 60)
    s = lane.Solid()
    s.add(g.p + o, g.f, 'rail')
    return rig.pack(s)


def h3(w):
    """彎彎的小巷，三盞大燈籠在頭上晃"""
    h = Hole(w, '燈籠巷', 3, TURF)
    F = Frame(8.5, 4, 4.0, -np.pi / 2)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 5.2), (1.0, 8.4, -0.05), (3.0, 11.6, -0.15), (3.4, 14.8, -0.25), (1.6, 17.8, -0.4), (-1.0, 19.6, -0.5), (-2.2, 22.0, -0.55)]), ((0, 2.8), (0.4, 3.1), (1, 2.9)), bank=((0, 0), (0.35, 5), (0.55, -5), (0.8, -5), (1, 0)))
    pad(h, F, 0, 0, 2.8, 2.2, [a.start])
    end = a.end.mean(0)
    h.patch(F.ring([(-3.9, 22.0), (-0.6, 22.0), (1.2, 23.6), (1.4, 25.8), (-0.6, 27.1), (-4.2, 27.0), (-5.6, 25.2), (-5.2, 23.4)]), end[2], gates=[a.end], cup=tuple(F(-0.7, 25.3)[:2]), fillet=0.8)
    k = len(a.rings)
    for i, (t, word, ph, T, col) in enumerate(((0.21, '福', 0.0, 3.4, EMBER), (0.52, '酒', 0.35, 3.8, V(1.7, 0.75, 0.16)), (0.82, '茶', 0.7, 3.4, EMBER))):
        q = int(k * t)
        c, d = a.rings[q].mean(0), unit(a.rings[q + 1].mean(0) - a.rings[q - 1].mean(0))
        giant_lantern(h, c, d * [1, 1, 0], 4.3, 0.70, 0.52, T, ph, word, col)
        G = Frame(c[0], c[1], c[2], np.arctan2(-d[0], d[1]))
        posts(w, G, 2.35, 0, 4.45, seed=i)
    # 頭上的油紙傘
    rng = np.random.default_rng(8)
    cols = ('#c8452e', '#d99a35', '#3f7f86', '#e6d3ad', '#a83a55', '#5f7d3f')
    for i, t in enumerate(np.linspace(0.30, 0.74, 15)):
        c = a.rings[int(k * t)].mean(0)
        side = unit(a.rings[int(k * t)][-1] - a.rings[int(k * t)][0])
        if min(abs(t - 0.52), abs(t - 0.21)) < 0.045:
            continue
        w.add(town.umbrella(rng.uniform(0.62, 0.80), cols[i % 6], i, handle=False).turn(rng.normal(0, 0.25), 0).turn(rng.uniform(0, 6)).move(*(c + side * (-1.15, 0.05, 1.2)[i % 3] + Z * (4.1 + rng.uniform(-0.25, 0.45)))))
    h.guide = [h.tee, F(0, 5.0), *[q.mean(0) for q in a.rings[k // 4::k // 8]], end, h.cup]
    h.sign = F(-2.4, 0.1), 0.35
    stone_lamp(w, h, F(-3.1, 25.0, end[2] - F.o[2]), 0.85, 4)
    return h


# ── 4 礦車 ──
TRACK = spline(np.array([(46, -13.8, -1.4), (46, -12, -1.4), (46, -10, -1.4), (46, -8, -1.4), (46, -6.5, -1.32), (46.4, -3, -0.5), (46.4, 0.5, 0.3), (46, 3.2, 0.76), (46, 4.8, 0.8), (46, 7, 0.8), (46, 9.2, 0.8), (46, 10.8, 0.8),
                         (46.9, 13.0, 0.8), (49.0, 13.7, 0.7), (50.7, 12, 0.55), (50.9, 8, 0.2), (50.9, 1, -0.5), (50.9, -6, -1.1), (50.7, -12, -1.4), (49.7, -15.2, -1.4), (47.3, -15.8, -1.4)], float), step=0.5, closed=True)[:-1]


def h4(w):
    """把球推進開過來的礦車，穿過礦坑，到站會倒出來"""
    h = Hole(w, '礦車', 4, TURF)
    F = Frame(36.2, -10.0, -1.05, -np.pi / 2)
    edge = 46 - m.CART['wide'] / 2 - 0.09
    v1 = edge - F.o[0]
    h.tee = F(0.6, 0)
    a = h.strip(F.pts([(0.6, 1.1), (0.6, 2.4), (0.2, 4.0, -0.05), (0, 5.2, -0.1)]), ((0, 2.8), (1, 3.4)), left='timber', right='timber')
    pad(h, F, 0.6, 0, 2.8, 2.2, [a.start], edge='timber')
    # 裝載口：越來越窄，盡頭有一片閘門，礦車到了才拉起來
    gap = lambda x, y: 'trim' if x > edge - 0.05 else 'timber'
    h.patch(F.ring([(-1.8, 5.2), (1.8, 5.2), (2.3, 6.0), (2.2, 6.9), (0.44, v1 - 0.75), (0.44, v1), (-0.44, v1), (-0.44, v1 - 0.75), (-2.2, 6.9), (-2.3, 6.0)]), F.height(lambda u, q: -0.1 - 0.23 * smooth(6.0, v1, q)), 'wood', gates=[a.end], edge=gap, fillet=0, grid=0.5, tint='#b08d6c', ground=0.35)
    G = Frame(edge, 7.0, 0.77, np.pi / 2)
    far = lambda x, y: ('stop' if abs(G.back(x, y)[0]) > 2.35 else 'trim') if x > edge - 0.05 else 'timber' if G.back(x, y)[1] < 2.2 else 'stone'
    h.patch(G.ring([(-2.8, 0), (2.8, 0), (2.8, 2.0), (3.6, 4.6), (3.2, 8.0), (1.0, 8.4), (-2.4, 8.4), (-4.6, 7.6), (-4.8, 4.4), (-2.8, 2.0)]), G.height(lambda u, q: -0.42 * smooth(0.2, 3.4, q) - 0.06 * smooth(4, 8, q)), cup=tuple(G(-2.9, 6.9)[:2]), edge=far, fillet=0.5, grid=0.55, ground=0.35)
    # 礦車
    long = np.r_[0, np.cumsum(np.linalg.norm(np.diff(TRACK[np.r_[0:len(TRACK), 0]], axis=0), axis=1))][-1]
    count = 11
    speed = 1.75
    o = TRACK[0]
    beat = long / speed / count
    here = np.linalg.norm(np.diff(TRACK[:int(np.argmin(np.abs(TRACK[:30, 1] - F.o[1]))) + 1], axis=0), axis=1).sum() / speed
    sluice(w, h, F, v1 - 0.13, beat, 0.355 - (here - 0.5) / beat)
    h.zones.append(dict(kind='push', shape='box', at=F(0, v1 - 0.38, -0.15), half=(0.5, 0.5, 0.3), yaw=F.yaw, push=tuple(F.way(0, 9.0)), limit=2.6))
    for i in range(count):
        h.movers.append(dict(kind='track', axis=(0, 0, 1), origin=o, period=long / speed, phase=i / count, track=TRACK, solid=m.cart_solid(o), show=[m.cart(i, ('#7c5a44', '#6d5a4a', '#8a5c3c')[i % 3]).move(*o)], light=V(48.6, -12.0, 1.4)))
    h.zones.append(dict(kind='push', shape='box', at=V(46, 7.0, 1.05), half=(0.60, 2.15, 0.4), push=(-rig.UNLOAD, 0, 0), limit=2.8))
    # 掉到軌道上：出界
    bed = LineString(TRACK[np.r_[0:len(TRACK), 0]][:, :2])
    w.beds.append((bed.buffer(1.15), TRACK - V(0, 0, 0.66)))
    w.add(m.rails(TRACK))
    mine(w, h)
    bulwark(w, h)
    w.marks += [dict(kind='motor', at=V(46, 0, 1.0), size=2.4)]
    for u, q, r in ((-1.5, 4.6, 0.42), (2.3, 5.4, 0.36), (1.2, 7.2, 0.30)):
        c = G(u, q, -0.40)
        g = rock((r, r * 0.95, r * 0.8), int(q * 10), 2, 12, snow=0).move(*c)
        h.show.append(g.on_vertices())
        h.solid.add(g.p, g.f, 'curb')
    h.guide = [h.tee, F(0.2, 4.0), F(0, v1 - 0.6, -0.3), V(46, -10, -1.2), V(46.3, 0, 0.4), V(46, 6.8, 1.0), G(0, 1.5, 0), h.cup]
    h.fly = [F(5.5, -3.5, 4.2), F(6.0, 6.0, 3.8), V(41, -4.5, 5.2), G(-7.6, 5.0, 4.2)]
    h.sign = F(-1.9, 0.1), 0.35
    return h


def bulwark(w, h):
    """燈籠巷的盡頭在這個果嶺上面三公尺：中間砌一道石頭擋土牆"""
    low, top = 0.0, 3.3
    w.carve.append((rect(35.3, 4.2, 37.0, 8.7), 0.1))
    line = [V(34.75, 2.65, low), V(35.94, 4.48, low), V(35.86, 8.34, low), V(34.15, 9.62, low)]
    for i, (a, b) in enumerate(zip(line[:-1], line[1:])):
        x, wide = unit(b - a), float(np.linalg.norm(b - a))
        W = Wall(a, x, V(x[1], -x[0], 0), 0.8)
        stone_rows(W, 0, wide, 0, top, 40 + i, course=0.36, lo=0.45, hi=1.0, out=0.0, snow=0)
        W.slab(0, 0, wide, top, -0.2, -0.07, 'stone', 0.22, rank=0)     # 石縫後面的底
        w.add(*W.parts)
        h.solid.add(np.array([a, b, b + Z * (top + 0.4), a + Z * (top + 0.4)]), [[0, 1, 2, 3]], 'curb')
    # 轉角的石柱
    rng = np.random.default_rng(34)
    for c in line[1:3]:
        for k in range(8):
            w.add(box((-0.24, -0.24, 0.005), (0.24, 0.24, top / 8 - 0.005), 'stone', rng.uniform(0.85, 1.1), 0.03, seed=k).turn(0.32 + rng.normal(0, 0.03)).move(c[0] - 0.04, c[1], c[2] + k * top / 8))


def sluice(w, h, F, v, beat, phase):
    """裝載口的閘門：礦車到了才拉起來。兩根有槽的柱子，上面一個滑輪"""
    zf = -0.33
    g = []
    for s in (-1, 1):
        g.append(beam((s * 0.60, v, zf - 0.7), (s * 0.60, v, zf + 1.45), 0.20, 0.20, seed=s + 5, base='#8d6e58'))
        g.append(box((s * 0.60 - 0.12, v - 0.12, zf + 1.45), (s * 0.60 + 0.12, v + 0.12, zf + 1.50), 'metal', 0.6, 0.01))
        h.round_solid(F(s * 0.60, v, zf - 0.2), 0.10, 1.4, 'rail', 8)
    g.append(beam((-0.80, v, zf + 1.32), (0.80, v, zf + 1.32), 0.16, 0.18, seed=9, base='#8d6e58'))
    g.append(lathe([(0, -0.035), (0.15, -0.035), (0.15, -0.02), (0.12, -0.012), (0.12, 0.012), (0.15, 0.02), (0.15, 0.035), (0, 0.035)], 20, 'metal', 0.6, 40).turn(np.pi / 2, 1).move(0, v - 0.17, zf + 1.32))
    w.add(F.put(join(g).on_vertices()))
    c = hexa('#8a5c3c')
    door = [box((-0.48, -0.035, z0), (0.48, 0.035, z0 + 0.155), 'wood', c * k, 0.008, seed=i) for i, (z0, k) in enumerate(((0.03, 1.0), (0.19, 0.85), (0.35, 1.1)))]
    door += [box((x - 0.03, -0.048, 0.03), (x + 0.03, 0.048, 0.60), 'metal', 0.6, 0.005) for x in (-0.33, 0.33)]
    door += [tube(np.array([(-0.40, 0, 0.62), (0.40, 0, 0.62)]), 0.03, 8, 'metal', 0.7), tube(np.array([(0, -0.16, 0.62), (0, -0.16, 0.98)]), 0.014, 6, 'cloth', hexa('#5a3a28'), caps=None)]
    o = F(0, v, zf)
    s = lane.Solid()
    rig.rod(s, V(-0.5, 0, 0.09) @ kit.rot(F.yaw).T + o, V(0.5, 0, 0.09) @ kit.rot(F.yaw).T + o, 0.06, 'rail', 10)
    rig.cube(s, (-0.5, -0.035, 0.09), (0.5, 0.035, 0.6), 'rail', F.yaw, o)
    h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=(0, 0, 0.25), period=beat, phase=float(phase), hold=0.02, solid=rig.pack(s), show=[F.put(join(door), 0, v, zf)], light=o + Z * 0.7))


def mine(w, h):
    """礦坑：木頭支架撐著的坑道，外面堆著石頭，裡面有發光的水晶"""
    rng = np.random.default_rng(12)
    y0, y1 = -5.0, 3.4
    mid = lambda y: np.array([np.interp(y, TRACK[:40, 1], TRACK[:40, 0]), np.interp(y, TRACK[:40, 1], TRACK[:40, 2])])
    c = '#8d6e58'
    g = []
    ys = np.linspace(y0, y1, 7)
    for i, y in enumerate(ys):
        x, z = mid(y)
        for s in (-1, 1):
            g.append(beam((x + s * 1.28, y, z - 1.0), (x + s * 1.12, y, z + 1.75), 0.24, 0.24, seed=i * 3 + s, base=c))
        g.append(beam((x - 1.5, y, z + 1.86), (x + 1.5, y, z + 1.86), 0.26, 0.28, seed=i + 40, base=c))
        for s in (-1, 1):
            g.append(beam((x + s * 1.14, y, z + 1.15), (x + s * 0.55, y, z + 1.74), 0.12, 0.14, seed=i + 60, base=c))
        if i in (0, 6):
            continue
        s = 1 if i % 2 else -1
        g.append(m.crystal(0.42, i + 3, ((0.20, 1.05, 1.35), (0.95, 0.35, 1.45))[i % 2]).turn(-s * 0.9, 1).move(x + s * 1.22, y + 0.6, z - 0.15))
        w.lamps.append((V(x + s * 0.8, y + 0.5, z + 0.3), ((0.25, 0.8, 1.0), (0.75, 0.35, 1.0))[i % 2], 16, 0.2))
        # 對面的柱子掛一盞燈籠，坐車經過才看得清楚
        g.append(town.lantern(0.15, seed=i).move(x - s * 0.82, y, z + 1.30))
        w.lamps.append((V(x - s * 0.55, y + 0.25, z + 1.15), (1.0, 0.58, 0.24), 34, 0.2))
    for a, b in zip(ys[:-1], ys[1:]):
        (xa, za), (xb, zb) = mid(a), mid(b)
        for q in np.linspace(-1.3, 1.3, 6):
            g.append(beam((xa + q, a - 0.2, za + 2.04), (xb + q, b + 0.2, zb + 2.04), 0.46, 0.07, seed=int(q * 10 + a * 7) % 97, base=c))
        # 坑道的牆和頂也擋鏡頭
        c0 = [(xa - 1.28, a, za - 0.6), (xa - 1.28, a, za + 1.98), (xa + 1.28, a, za + 1.98), (xa + 1.28, a, za - 0.6)]
        c1 = [(xb - 1.28, b, zb - 0.6), (xb - 1.28, b, zb + 1.98), (xb + 1.28, b, zb + 1.98), (xb + 1.28, b, zb - 0.6)]
        h.solid.add(np.array(c0 + c1, float), [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6]], 'rail')
        for s in (-1, 1):
            for zz in (0.1, 0.62, 1.14):
                g.append(beam((xa + s * 1.36, a - 0.1, za + zz), (xb + s * 1.36, b + 0.1, zb + zz), 0.06, 0.46, seed=int(zz * 10 + a * 5) % 89 + s, base=c))
    x, z = mid(y0)
    g += [town.signboard('金山礦坑', 0.34).move(x, y0 - 0.16, z + 2.20), town.lantern(0.16).move(x - 1.0, y0 - 0.2, z + 1.70), town.lantern(0.16).move(x + 1.0, y0 - 0.2, z + 1.70)]
    w.add(join(g).on_vertices())
    # 外面蓋著石頭和草
    stones = [rock((0.95, 0.85, 0.75), i, 2, 12, 'cliff', snow=0) for i in range(5)]
    for i in range(86):
        y = rng.uniform(y0 + 0.35, y1 - 0.35)
        x, z = mid(y)
        q = rng.uniform(0, np.pi)
        r = rng.uniform(0.7, 1.15)
        p = stones[i % 5].copy().scale(r).turn(rng.uniform(0, 6), 0).turn(rng.uniform(0, 6))
        at = V(x + np.cos(q) * 2.15, y, z + 0.15 + np.sin(q) * 2.35)
        w.add(p.move(*at).dust(0.9, 0.35, 0.8, i, 'grass').on_vertices())


# ── 5 屋瓦 ──
def roof_lane(w, h, F, u0, u1, v0, z0, v1, z1, seed=0, tint=SLATE, g=0.42):
    """可以在上面滾的瓦屋頂：一道一道的瓦溝，球會順著溝往下滾。屋簷在 v1"""
    long, deep, rise = u1 - u0, v1 - v0, z0 - z1
    parts, spot = town.tiles(F(u1, v1, z1), F.way(-1, 0), F.way(0, -1), long, deep, rise, tint, seed, lift=0.0, curve=0.22, gap=g, row=0.7)
    h.show += parts
    n = int(round(long / g))
    d = long / n
    slope = np.hypot(deep, rise)
    ridge = [(-0.5, 0.058), (-0.36, 0.034), (-0.24, 0.008), (0.24, 0.008), (0.36, 0.034)]
    us = np.array([(i + 0.5 + q) * d for i in range(n) for q, _ in ridge] + [long])
    hs = np.array([e for i in range(n) for _, e in ridge] + [0.058])
    vs = np.linspace(-0.05, slope, 12)
    p = spot(us[None], vs[:, None], hs[None])[::-1, ::-1]      # 從上往下、從左到右
    r, c = p.shape[:2]
    i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
    q = i * c + j
    h.solid.add(p.reshape(-1, 3), np.stack([q, q + 1, q + c + 1, q + c], -1).reshape(-1, 4), 'stone')
    h.outlines.append((F.ring([(u0, v0), (u1, v0), (u1, v1), (u0, v1)]), p.reshape(-1, 3), False))
    # 屋脊：平平的一條，球可以落在上面
    h.show += town.ridge([F(u0 - 0.1, v0 - 0.05, z0 - 0.12), F((u0 + u1) / 2, v0 - 0.05, z0 - 0.12), F(u1 + 0.1, v0 - 0.05, z0 - 0.12)], tint, r=0.09, base=0.12)
    return spot


def shed(w, F, u0, u1, v0, v1, z0, z1, seed=0, color='#dccaa6', front='LDL', wall='plaster', foot=None):
    """瓦屋頂底下的牆：正面（v1）矮、背面（v0）高"""
    def make():
        a, b = u0 + 0.45, u1 - 0.45
        c, d = v0 + 0.1, v1 - 0.75
        zc, zd = z0 - 0.34, z0 + (z1 - z0) * (d - v0) / (v1 - v0) - 0.30
        lo = min(float(w.height(*F(u, v)[:2])) for u in (a, b) for v in (c, d)) - F.o[2] - 0.5
        lo = lo if foot is None else foot
        for k, (o, x, nn, wide, ha, hb) in enumerate(((F(b, d, lo), F.way(-1, 0), F.way(0, 1), b - a, zd, zd), (F(a, d, lo), F.way(0, -1), F.way(-1, 0), d - c, zd, zc),
                                                      (F(a, c, lo), F.way(1, 0), F.way(0, -1), b - a, zc, zc), (F(b, c, lo), F.way(0, 1), F.way(1, 0), d - c, zc, zd))):
            W = Wall(o, x, nn, 0.6)
            top = lambda q, ha=ha, hb=hb, wide=wide: (ha + (hb - ha) * q / wide) - min(ha, hb)
            town.panel(W, wide, 0, min(ha, hb) - lo, wall, color if wall == 'plaster' else 1.0, seed + k, top, 0.0)
            hi = min(ha, hb) - lo
            for q in np.linspace(0.08, wide - 0.08, max(3, int(wide / 1.5) + 1)):
                W.beam((q, 0), (q, hi + top(q)), 0.15, 0.07, 0.14, seed + int(q * 7), DARK, 6)
            W.beam((0, hi - 0.1), (wide, hi - 0.1), 0.17, 0.08, 0.15, seed + 1, DARK, 7)
            W.beam((0, 0.62), (wide, 0.62), 0.12, 0.07, 0.14, seed + 2, DARK, 7)
            if k == 0:
                m_ = len(front)
                for i, kind in enumerate(front):
                    x0, x1 = 0.2 + (wide - 0.4) * i / m_ + 0.12, 0.2 + (wide - 0.4) * (i + 1) / m_ - 0.12
                    zz = hi - min(1.9, hi - 0.4)
                    if kind == 'L':
                        town.lattice(W, x0 + 0.08, zz + 0.75, x1 - 0.08, hi - 0.32, 5, 4, 0.9, DARK, seed + i, ('grid', 'step')[i % 2])
                    elif kind == 'D':
                        town.boards(W, x0, zz, x1, zz + 0.9, LACQUER, seed, 0.28)
                        town.lattice(W, x0 + 0.08, zz + 1.0, x1 - 0.08, hi - 0.32, 4, 3, 1.0, LACQUER, seed)
            elif k in (1, 3) and wide > 3:
                town.lattice(W, wide * 0.4, hi - 1.1, wide * 0.4 + 1.0, hi - 0.30, 3, 4, 0.8, DARK, seed + k, 'step')
            w.add(*W.parts)
    w.later.append(make)


def h5(w):
    """在瓦片上打：選好一道瓦溝，躲開天窗，跳過巷子"""
    h = Hole(w, '屋瓦', 3, TURF)
    F = Frame(-22, 51, 18.6, np.pi)
    h.tee = F(0, 0)
    U = 2.94
    flushed = lambda x, y: 'flush' if F.back(x, y)[1] > 2.9 else 'timber'
    h.patch(F.ring([(-U, -1.3), (U, -1.3), (U, 3.0), (-U, 3.0)]), F.o[2], edge=flushed, fillet=0, ground=False)
    # 第一片、第二片屋頂
    r1 = (3.02, -0.06, 10.4, -2.35)
    r2 = (11.75, -3.45, 19.4, -5.65)
    s1 = roof_lane(w, h, F, -U, U, r1[0], r1[1], r1[2], r1[3], 1)
    s2 = roof_lane(w, h, F, -U, U, r2[0], r2[1], r2[2], r2[3], 2, TERRA)
    for (v0, z0, v1, z1) in (r1, r2):
        for s in (-1, 1):
            p = [F(s * U, v0 + (v1 - v0) * q, z0 + (z1 - z0) * (0.78 * q + 0.22 * (1 - (1 - q) ** 2)) + 0.02) for q in np.linspace(0, 1, 15)]
            p = np.array(p if s > 0 else p[::-1])
            curbs.timber(h, p, np.tile(F.way(s, 0), (15, 1)), np.tile(Z, (15, 1)), False, high=0.34, thick=0.2, skirt=0.3, snow=0, base=LACQUER)
    # 天窗、煙囪、貓
    def boxy(u, v, r, wide, deep, high, lit):
        v0, z0, v1, z1 = r
        q = (v - v0) / (v1 - v0)
        z = z0 + (z1 - z0) * (0.78 * q + 0.22 * (1 - (1 - q) ** 2))
        lean = np.arctan2(z0 - z1, v1 - v0)
        g = [box((-wide / 2, -deep / 2, -0.35), (wide / 2, deep / 2, high), 'wood', hexa(DARK) * 0.9, 0.02)]
        pane = surface(np.array([[(x, y, high + 0.012) for y in np.linspace(-deep / 2 + 0.07, deep / 2 - 0.07, 4)] for x in np.linspace(-wide / 2 + 0.07, wide / 2 - 0.07, 5)]), 'glow', tint=PAPER * lit)
        if pane.n[:, 2].mean() < 0:
            pane.f, pane.n = pane.f[:, ::-1], -pane.n
        g.append(pane)
        for x in np.linspace(-wide / 2 + 0.07, wide / 2 - 0.07, 5)[1:-1]:
            g.append(box((x - 0.016, -deep / 2 + 0.05, high), (x + 0.016, deep / 2 - 0.05, high + 0.035), 'wood', hexa(DARK), 0.004))
        g.append(box((-wide / 2 + 0.05, -0.016, high), (wide / 2 - 0.05, 0.016, high + 0.032), 'wood', hexa(DARK), 0.004))
        h.show.append(F.put(join(g).on_vertices().turn(-lean, 0), u, v, z))
        c = kit.corners((-wide / 2, -deep / 2, -0.35), (wide / 2, deep / 2, high)) @ kit.rot(-lean, 0).T @ kit.rot(F.yaw).T + F(u, v, z)
        h.solid.add(c, [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [4, 5, 7, 6]], 'rail')
        w.lamps.append((F(u, v, z + high + 0.5), (1.0, 0.6, 0.28), 14, 0.2))
    boxy(1.35, 6.4, r1, 1.5, 1.0, 0.36, 1.0)
    boxy(-1.75, 8.3, r1, 1.0, 0.8, 0.36, 0.9)
    boxy(-1.55, 15.4, r2, 1.5, 0.95, 0.36, 0.9)
    c = F(-2.35, 2.45, 0.0)
    w.add(m.cat().put(c, 0.6))
    h.round_solid(c, 0.44, 0.34, 'curb', 14)
    # 院子
    zg = -7.35
    G = F.o[2] + zg
    pond = F.disc(-2.1, 24.3, 1.35, 10)
    yard = lambda x, y: 'white'
    h.patch(F.ring([(-3.6, 19.9), (3.6, 19.9), (3.6, 29.2), (-3.6, 29.2)]), F.height(lambda u, q: zg + 0.02 * (q - 24)), cup=tuple(F(1.5, 27.0)[:2]), edge=yard, holes=[pond], hole_edge='pebble', fillet=0, grid=0.9)
    p, f, _ = rig.sheet(pond.buffer(0.1), G - 0.30, 0.8, (0.2,))
    h.solid.add(p, f, 'water')
    w.add(rig.pool(pond.buffer(0.02), G - 0.12, '#2f6a66', 0.35, 0.5, 0.1))
    w.carve.append((pond.buffer(0.9), G - 0.7))
    for i, (u, q, s) in enumerate(((-2.6, 24.0, 0.30), (-1.6, 25.0, 0.24), (-1.9, 23.6, 0.2))):
        w.add(m.lotus(s, i).move(*F(u, q, zg - 0.13)))
    for i, (u, q) in enumerate(((-3.2, 28.7), (3.2, 20.4), (3.2, 28.8))):
        w.add(town.jar(0.75, i).put(F(u, q, zg), i * 1.7))
        h.round_solid(F(u, q, zg), 0.27, 0.7, 'curb', 12)
    h.guide = [h.tee, F(-0.1, 3.0), F(-0.2, 7.0, -1.2), F(0.0, 10.3, -2.2), F(0.2, 12.4, -3.5), F(0.5, 19.2, -5.5), F(0.8, 22.0, zg), h.cup]
    h.fly = [F(6.5, -5.0, 4.0), F(7.5, 5.0, 1.8), F(7.0, 15.0, -0.8), F(5.5, 25.5, -2.6)]
    h.sign = F(-U - 0.75, 0.0), 0.3
    shed(w, F, -U, U, -1.6, r1[2], 0.0, r1[3], 3, front='LDL')
    shed(w, F, -U, U, r2[0], r2[2], r2[1], r2[3], 5, '#c8b28c', 'LLD')
    return h


# ── 6 水圳 ──
def h6(w):
    """順著高高的水道漂，衝出瀑布，看力道落在哪一片荷葉上"""
    h = Hole(w, '水圳', 3, TURF)
    F = Frame(-45, 24, 9.4, np.pi)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 3.4, -0.06)]), ((0, 2.6), (1, 1.7)), left='slab', right='slab')
    pad(h, F, 0, 0, 2.6, 2.2, [a.start], edge='slab')
    fall = 26.5
    drop = lambda v: -0.06 - 0.055 * (v - 3.4)
    ch = h.strip(F.pts([(0, 3.4, -0.06), (0, 9.0, drop(9.0)), (0, 16, drop(16)), (0, 22, drop(22)), (0, fall, drop(fall))]), 1.7, 'metal', after=a, look='water', left='para', right='para', ground=False, tint='#3f8f96', snow=0)
    # 水面：顏色跟著流向
    part = h.show[-1]
    part.uv = np.tile(rig.stream(F.way(0, 1)), (len(part.p), 1))
    part.sway[:] = 0.75
    part.mix = part.mix * 0.42
    zc = drop(fall)
    for v in np.arange(4.6, fall, 4.0):
        h.zones.append(dict(kind='push', shape='box', at=F(0, v, drop(v) + 0.3), half=(0.9, 2.1, 0.6), yaw=F.yaw, push=tuple(F.way(0, 3.2)), limit=3.3))
    spans = [5.4, 11.4, 17.4, 23.4]
    w.later.append(lambda: w.add(m.aqueduct(F, 0.0, spans, lambda v: drop(v) - 0.05, lambda v: float(w.height(*F(0, v)[:2])) - F.o[2], 2.5, 3)))
    w.add(F.put(box((-1.25, -0.6, -0.42), (1.25, 0.12, -0.02), 'stone', 0.95, 0.03).on_vertices(), 0, fall, zc))
    # 瀑布
    t = np.linspace(0, 1.41, 18)
    lo = -11.6
    sheetw = np.array([[F(u * (0.80 + 0.13 * q), fall + 0.02 + 1.75 * q, max(zc - 0.02 - 5.2 * q * q, lo)) for u in np.linspace(-1, 1, 9)] for q in t])
    wf = surface(sheetw, 'water', tint=hexa('#6fb3b5'))
    wf.uv = np.tile(rig.stream(F.way(0, 1)), (len(wf.p), 1))
    wf.mix = np.repeat(0.12 + 0.66 * smooth(0.1, 1.2, t), 9)
    wf.sway[:] = 1.0
    w.add(m.double(wf, 1.0).on_vertices())
    w.marks += [dict(kind='stream', at=F(0, fall + 2.4, lo + 0.5), size=5.0), dict(kind='stream', at=F(0, 14, drop(14)), size=2.2)]
    # 池塘和荷葉
    zp = -11.35
    P = Frame(*F(0, 0)[:2], F.o[2] + zp, F.yaw)
    lake = shapely.unary_union([P.disc(0.5, 33.0, 7.2), P.disc(-1.0, 41.0, 8.0), P.disc(2.5, 46.0, 6.0)]).buffer(1.5).buffer(-1.5)
    w.lake = lake
    pads = [((0.0, 31.3), 2.25), ((0.5, 36.6), 2.05), ((-0.4, 42.6), 3.05)]
    rise = 0.16
    joins = []
    for (c0, r0), (c1, r1) in zip(pads[:-1], pads[1:]):
        c0, c1 = np.array(c0), np.array(c1)
        d = unit(c1 - c0)
        s, e = c0 + d * (r0 - 0.14), c1 - d * (r1 - 0.14)
        joins.append(h.strip([P(*s, rise), P(*((s + e) / 2), rise + 0.05), P(*e, rise)], 1.35, 'wood', left='bare', right='bare', snow=0, tint='#b9a07a', ground=0.6, under=('wood', 0.07)))
    for i, ((c, r), tint) in enumerate(zip(pads, ('#7fa650', '#8cae58', '#76a04c'))):
        gates = ([joins[i - 1].end] if i else []) + ([joins[i].start] if i < 2 else [])
        disc = P.disc(*c, r, 10)
        h.patch(disc, P.height(lambda u, q, c=c, r=r: rise + 0.03 * (np.hypot(u - c[0], q - c[1]) / r) ** 2), 'rough', gates=gates, cup=tuple(P(c[0] + 1.0, c[1] + 1.1)[:2]) if i == 2 else None, edge='leafy', fillet=0, grid=0.55, ground=0.6, tint=tint, look='leaf', snow=0)
        w.add(veins(P(*c, rise), r, i))
    p, f, _ = rig.sheet(lake.buffer(0.4), P.o[2] - 0.05, 2.0)
    h.solid.add(p, f, 'water')
    w.add(rig.pool(lake, P.o[2], '#2a5f63', 0.42, 0.9, 0.15, foam=0.45))
    # 瀑布落下的地方：一圈往外散的泡沫
    p, f, d = rig.sheet(P.disc(0, fall + 2.45, 2.3, 12), P.o[2] + 0.012, 0.35)
    churn = kit.Part(p, f, np.tile(Z, (len(p), 1)), rig.stream(p[:, :2] - P(0, fall + 2.45)[:2]), 'water', hexa('#2a5f63'), mix=0.95 * smooth(0.25, 1.75, d))
    churn.sway[:] = 0.5
    w.add(churn.on_vertices())
    w.carve.append((lake.buffer(0.2), P.o[2] - 0.8))
    rng = np.random.default_rng(4)
    for i in range(26):
        x0, y0, x1, y1 = lake.bounds
        x, y = rng.uniform(x0, x1), rng.uniform(y0, y1)
        u, q = P.back(x, y)
        r = rng.uniform(0.35, 0.8)
        if not lake.buffer(-0.8).contains(Point(x, y)) or min(np.hypot(u - c[0], q - c[1]) - rr for c, rr in pads) < r + 0.25 or any(LineString(j.rings.mean(1)[:, :2]).distance(Point(x, y)) < r + 0.7 for j in joins) or (abs(u) < 1.6 and q < 30.5):
            continue
        w.add(leaf_pad((x, y, P.o[2] + 0.03), r, i))
        if rng.random() < 0.55:
            lit = rng.random() < 0.5
            w.add(m.lotus(rng.uniform(0.24, 0.36), i, lit=1.0 if lit else 0.0).move(x + r * 0.4, y, P.o[2] + 0.06))
            if lit:
                w.lamps.append((V(x + r * 0.4, y, P.o[2] + 0.45), (1.0, 0.45, 0.3), 9, 0.15))
    h.guide = [h.tee, F(0, 3.4), *[F(0, v, drop(v)) for v in (9, 16, 22, fall)], F(0, fall + 2.6, -6.5), P(*pads[0][0], rise), P(*pads[1][0], rise), h.cup]
    h.fly = [V(-48.5, 31, 13.4), V(-53.5, 20, 14), V(-54.5, 10, 11.5), V(-54, -2, 7.5), V(-52, -14, 3)]
    h.sign = F(-2.2, 0.0), 0.35
    return h


def veins(at, r, seed=0):
    """大荷葉的葉脈"""
    g = []
    c = hexa('#c3cf86') * 0.8
    for i in range(16):
        q = 2 * np.pi * i / 16 + seed
        t = np.array([0.06, 0.4, 0.72, 0.97]) * r
        d = V(np.cos(q), np.sin(q), 0)
        s = V(-np.sin(q), np.cos(q), 0)
        wide = np.array([0.050, 0.036, 0.024, 0.012])
        p = d * t[:, None] + Z * (0.010 + 0.03 * (t / r) ** 2)[:, None]
        k = surface(np.stack([p - s * wide[:, None], p + s * wide[:, None]], 1), 'leaf', tint=c)
        if k.n[:, 2].mean() < 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        g.append(k)
    return join(g).on_vertices().move(*at)


def leaf_pad(at, r, seed=0, tint='#6f9a4a'):
    """小片的荷葉：缺一角"""
    rng = np.random.default_rng(seed)
    a = np.linspace(0.16, 2 * np.pi - 0.16, 22)
    q = np.array([0.02, 0.4, 0.75, 1.0])
    p = np.stack([q[:, None] * np.cos(a) * r, q[:, None] * np.sin(a) * r, 0.05 * r * q[:, None] ** 4 + 0.02 * r * q[:, None] * np.sin(a * 5)], -1)
    g = surface(p, 'leaf', tint=hexa(tint) * rng.uniform(0.75, 1.15))
    if g.n[:, 2].mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.tint *= np.repeat(0.8 + 0.35 * q, 22)[:, None] * (0.86 + 0.20 * np.tile(np.arange(22) % 2, 4))[:, None]
    return g.turn(rng.uniform(0, 6)).move(*at).on_vertices()


def leafy(hole, path, out, up, ring, high=0.17, thick=0.10):
    """大荷葉翹起來的邊：裡面綠、外面紫紅"""
    hole.curb_solid(path, out, Z * np.ones((len(path), 1)), ring, high, thick, 0.12, 'curb')
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    prof = ((0.0, -0.02), (0.012, high * 0.55), (0.045, high * 0.95), (0.075, high * 1.04), (0.10, high * 0.98), (0.075, high * 0.45), (0.03, -0.10))
    wave = 1 + 0.10 * np.sin(s * 2.3)
    p = np.stack([path + out * a + Z * (b * (wave if b > 0 else np.ones(len(path))))[:, None] for a, b in prof], 1)
    g = surface(p, 'leaf')
    if ((g.p - np.repeat(path + out * 0.05 + Z * 0.05, len(prof), 0)) * g.n).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    col = np.array([hexa('#7fa650'), hexa('#8fb35c'), hexa('#a7bd68'), hexa('#b98a6a'), hexa('#a35a58'), hexa('#8e4650'), hexa('#5e2f38')])
    g.tint = np.tile(col, (len(path), 1))
    hole.show.append(g.on_vertices())


# ── 7 鼓樓 ──
def h7(w):
    """掉到大鼓上，咚一聲彈上高台"""
    h = Hole(w, '鼓樓', 4, TURF)
    F = Frame(-13, -12, 0.6, turn_to((-13, -12), (-5.5, -31)))
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 4.0, 0.0), (0, 6.4, -0.12)]), ((0, 2.8), (1, 3.4)))
    pad(h, F, 0, 0, 2.8, 2.2, [a.start])
    # 鼓坑：掉下去的地方，三面是牆
    R, D = 1.95, 8.95
    zd = -0.95
    # 鼓和牆中間是漏斗形的石頭，球一定會滾到鼓面上
    slant = lambda u, q: zd - 0.10 - (q - D) * 0.16 + (0.26 + 0.49 * smooth(7.6, 9.8, q)) * np.clip(np.hypot(u, q - D) - R * 0.93, 0, 3)
    h.patch(F.ring([(-2.6, 6.75), (2.6, 6.75), (2.6, 11.2), (-2.6, 11.2)]), F.height(slant), 'stone', holes=[F.disc(0, D, R * 0.93, 9)], hole_edge='bare', edge='bare', fillet=0, grid=0.5, ground=1.2)
    drop_wall = np.array([F(-2.9, 6.72, -0.12), F(2.9, 6.72, -0.12), F(2.9, 6.72, zd - 1.2), F(-2.9, 6.72, zd - 1.2)])
    h.solid.add(drop_wall, [[0, 1, 2, 3]], 'curb')
    lip = h.patch(F.ring([(-2.1, 6.4), (2.1, 6.4), (2.1, 6.72), (-2.1, 6.72)]), F.o[2] - 0.12, gates=[a.end], edge=lambda x, y: 'bare' if F.back(x, y)[1] > 6.66 else 'stone', fillet=0, reach=0.2)
    for s in (-1, 1):
        p = np.array([F(s * 2.6, 6.72, zd - 1.0), F(s * 2.6, 11.2, zd - 1.0), F(s * 2.6, 11.2, 1.9), F(s * 2.6, 6.72, 1.9)])
        h.solid.add(p[::-s], [[0, 1, 2, 3]], 'curb')          # 兩面都朝坑裡
        side = np.array([F(s * 2.6, v, 0.28) for v in np.linspace(6.7, 11.25, 11)[::s]])
        curbs.stone(h, side, np.tile(F.way(s, 0), (11, 1)), np.tile(Z, (11, 1)), False, high=0.34, thick=0.38, skirt=2.0, snow=0)
    w.pits.append((F.shape(rect(-2.9, 6.5, 2.9, 11.6)), F.o[2] + zd - 3.0))
    # 鼓：往前傾一點
    tip = 0.16
    c = F(0, D, zd)
    body = join([m.drum(R, 1.15, 1).move(0, 0, -1.15)]).turn(-tip, 0)
    w.add(body.put(c, F.yaw))
    s = lane.Solid()
    aa = np.arange(28) / 28 * 2 * np.pi
    top = np.column_stack([np.cos(aa) * R * 0.97, np.sin(aa) * R * 0.97, 0 * aa]) @ kit.rot(-tip, 0).T @ kit.rot(F.yaw).T + c
    low = np.column_stack([np.cos(aa) * R * 0.97, np.sin(aa) * R * 0.97, 0 * aa - 1.15]) @ kit.rot(-tip, 0).T @ kit.rot(F.yaw).T + c
    q = np.arange(28)
    h.solid.add(np.vstack([top, c[None]]), np.column_stack([q, (q + 1) % 28, np.full(28, 28)]), 'spring')
    h.solid.add(np.vstack([top, low]), np.column_stack([q, q + 28, (q + 1) % 28 + 28, (q + 1) % 28]), 'rail')
    # 高台
    zt = 0.35
    front = lambda x, y: ('flush' if abs(F.back(x, y)[0]) < 2.3 else 'stone') if F.back(x, y)[1] < 11.25 else 'stone'
    h.patch(F.ring([(-2.6, 11.2), (2.6, 11.2), (4.2, 13.6), (4.6, 17.0), (3.2, 20.2), (0, 21.2), (-3.2, 20.2), (-4.6, 17.0), (-4.2, 13.6)]), F.height(lambda u, q: zt + 0.45 * smooth(18.0, 21.0, q)), cup=tuple(F(-2.1, 17.9)[:2]), edge=front, fillet=0, grid=0.7)
    p = np.array([F(-2.6, 11.2, zd - 1.0), F(2.6, 11.2, zd - 1.0), F(2.6, 11.2, zt), F(-2.6, 11.2, zt)])
    h.solid.add(p, [[0, 1, 2, 3]], 'curb')
    pit_walls(w, F, zd, zt)
    # 立著的鼓：彈來彈去
    for u, q, r, hi, mat in ((1.5, 15.2, 0.62, 0.85, 'spring'), (-0.9, 15.6, 0.46, 0.7, 'spring'), (0.6, 18.4, 0.5, 0.75, 'curb')):
        at = F(u, q, zt)
        w.add(m.drum(r, hi, int(q * 10)).move(*at))
        h.round_solid(at, r * 1.04, hi, mat, 18)
    # 鼓亭：四根柱子、大屋頂
    g = []
    for s in (-1, 1):
        for q in (6.5, 11.4):
            g += [tube(np.array([(s * 3.05, q, -3.2), (s * 3.05, q, 4.6)]), 0.17, 12, 'gloss', hexa(LACQUER) * 0.75, caps=None), lathe([(0.37, -1.6), (0.34, -0.1), (0.33, 0.10), (0.22, 0.30), (0, 0.30)], 12, 'stone').move(s * 3.05, q, -0.1)]
        g.append(sweep(np.array([(s * 3.05, 6.0, 4.3), (s * 3.05, 11.9, 4.3)]), 0.18, 0.34, 'gloss', hexa('#24505a') * 0.9))
    for q in (6.5, 11.4):
        g.append(sweep(np.array([(-3.4, q, 4.3), (3.4, q, 4.3)]), 0.18, 0.34, 'gloss', hexa('#24505a') * 0.9))
    roof, _ = town.hipped(6.4, 5.2, 4.5, 32, 1.25, SLATE, 77, 0.5)
    g += [p.move(0, 8.95, 0) for p in kit.flat(roof)]
    g += [town.lantern(0.34, word='鼓').move(-1.7, 6.2, 4.1), town.lantern(0.34, word='鼓').move(1.7, 6.2, 4.1), town.signboard('鼓樓', 0.55, '#7d1f16').move(0, 6.30, 4.35)]
    for s in (-1, 1):
        g.append(town.lantern(0.26).move(s * 1.7, 11.8, 4.1))
    w.add(F.put(join(g).on_vertices()))
    for s in (-1, 1):
        for q in (6.5, 11.4):
            h.round_solid(F(s * 3.05, q, -0.2), 0.2, 4.0, 'rail', 10)
    w.lamps.append((F(0, 9.0, 3.0), (1.0, 0.55, 0.25), 120, 0.4))
    h.guide = [h.tee, F(0, 6.2, -0.1), F(0, D, zd + 0.2), F(0, 12.4, zt), F(-0.9, 13.6, zt), h.cup]
    h.fly = [F(7.0, -3.0, 4.6), F(8.0, 7.0, 3.4), F(7.0, 16.0, 4.4)]
    h.sign = F(-2.4, 0.0), 0.35
    return h


def pit_walls(w, F, zd, zt):
    """鼓坑四面的石牆"""
    a = 2.6
    parts = []
    for o, x, n, wide, top in ((F(a, 6.75, zd - 1.0), F.way(-1, 0), F.way(0, 1), 2 * a, -0.14), (F(-a, 11.2, zd - 1.0), F.way(1, 0), F.way(0, -1), 2 * a, zt - 0.02),
                               (F(-a, 6.75, zd - 1.0), F.way(0, 1), F.way(1, 0), 4.45, 0.30), (F(a, 11.2, zd - 1.0), F.way(0, -1), F.way(-1, 0), 4.45, 0.30)):
        W = Wall(o, x, n, 0.8)
        stone_rows(W, 0, wide, 0, top - (zd - 1.0), int(wide * 10), course=0.36, lo=0.45, hi=1.0, out=0.0, snow=0)
        W.slab(0, 0, wide, top - (zd - 1.0), -0.2, -0.07, 'stone', 0.22, rank=0)     # 石縫後面的底
        parts += W.parts
    w.add(*parts)


# ── 8 舞龍 ──
def h8(w):
    """等龍張開嘴，把球打進去，從尾巴出來"""
    h = Hole(w, '舞龍', 2, TURF)
    F = Frame(2, -41, -8.9, -np.pi / 2)
    h.tee = F(0, 0)
    a = h.strip(F.pts([(0, 1.1), (0, 4.6), (0, 7.0)]), ((0, 2.8), (0.5, 3.0), (1, 2.6)))
    pad(h, F, 0, 0, 2.8, 2.2, [a.start])
    # 下顎的坡道，接著龍身
    pts = [(0, 7.0, 0.0), (0, 7.7, 0.11), (0, 8.6, 0.18), (0, 9.8, 0.22), (0.0, 11.0, 0.42), (0.25, 12.4, 0.78), (1.5, 14.6, 0.95), (1.9, 17.2, 0.60), (0.2, 20.2, 0.95), (-1.9, 23.0, 0.70), (-1.6, 26.2, 1.0), (0.6, 29.0, 0.62), (1.9, 31.8, 0.32), (1.4, 34.0, 0.12), (1.0, 35.2, 0.03)]
    high = ((0, 0.0), (0.10, 0.10), (0.18, 0.62), (0.9, 0.55), (1, 0.03))

    def half(b, t):
        e = float(lane.keyed(high, np.array([t]))[0])
        if e < 0.02:
            return np.linspace(-b / 2, b / 2, 13), np.zeros(13)
        return pipe_section(b, e, 13)
    body = h.strip(F.pts(pts), ((0, 2.6), (0.05, 1.56), (0.13, 1.40), (0.88, 1.22), (1, 1.26)), 'wood', after=a, section=half, left=lambda t: 'stone' if t < 0.035 else 'gold', right=lambda t: 'stone' if t < 0.035 else 'gold', ground=False, snow=0, look='cloth', tint='#b23a2a', step=0.40)
    k = len(body.rings)
    n0 = int(k * 0.115)
    mid = body.rings[n0:, 6]
    show, hide = m.dragon_body(body.rings[n0:])
    w.add(show)
    rig.skin(h.solid, hide[:, ::2], 'rail', mid + Z * 0.3)
    # 尾巴的火焰
    e, d = mid[-1], unit(mid[-1] - mid[-3])
    for s in (-1, 1):
        w.add(m.flames(e + F.way(s * 0.55, -0.4, 0.45), d * [1, 1, 0] + F.way(s * 0.7, 0) + Z * 0.7, F.way(1, 0), 4, 0.95, 0.5, 50 + s))
    # 嘴裡會把球往裡面送
    for i in range(int(k * 0.06), k - 7, 7):
        c = body.rings[i, 6]
        d = unit(body.rings[min(i + 3, k - 1), 6] - body.rings[max(i - 3, 0), 6])
        h.zones.append(dict(kind='push', shape='box', at=c + Z * 0.32, half=(0.85, 1.5, 0.42), yaw=float(np.arctan2(-d[0], d[1])), push=tuple(d * [1, 1, 0] * 5.0), limit=5.2))
    # 頭：下顎固定、上顎開合
    H = Frame(*F(0, 9.55, 0.06), F.yaw)
    w.add(H.put(m.dragon_jaw()))
    hinge = V(0, 0, 1.02)
    o = H(0, 0, hinge[2])
    p, f, mat = m.jaw_solid(V(0, 0, 0))
    show = H.put(m.dragon_top(), 0, 0, hinge[2])
    h.movers.append(dict(kind='swing', axis=tuple(H.way(1, 0)), origin=o, period=3.4, phase=0.25, amount=0.16, solid=(p @ kit.rot(H.yaw).T + o, f, mat), show=[show], light=[o + Z * 0.5 + H.way(0, -2.5)]))
    # 撐著龍的竿子
    for i in range(n0 + 6, k - 4, 9):
        c = body.rings[i, 6]
        w.later.append(functools.partial(pole, w, c - Z * 0.08, i))
    # 沒打進去：嘴巴兩邊是圍欄
    for sx in (-1, 1):
        rig.cube(h.solid, (min(sx * 0.80, sx * 1.6), -2.2, -0.6), (max(sx * 0.80, sx * 1.6), 0.6, 1.2), 'rail', H.yaw, H.o)
    q = body.end.mean(0)
    G = Frame(*q, F.yaw)
    h.patch(G.ring([(-1.1, 0), (1.1, 0), (3.6, 1.8), (4.2, 5.0), (2.4, 8.2), (-1.6, 8.6), (-4.0, 6.4), (-3.8, 2.4)]), G.height(lambda u, v: 0.25 * smooth(5.5, 8.4, v)), gates=[body.end], cup=tuple(G(-1.8, 6.0)[:2]), fillet=0.8, grid=0.6)
    at = G(1.35, 4.4)
    w.add(m.pearl(0.72).move(*(at + Z * 0.74)))
    h.round_solid(at, 0.62, 1.2, 'curb', 18)
    w.lamps.append((at + Z * 1.6, (1.0, 0.75, 0.4), 60, 0.5))
    h.guide = [h.tee, F(0, 6.5), F(0, 8.6, 0.2), *[r[6] for r in body.rings[n0::9]], q, h.cup]
    h.fly = [V(4, -46.5, -4.8), V(14, -47.5, -3.4), V(26, -48.5, -3.6), V(38, -47, -4.6)]
    h.sign = F(-2.4, 0.0), 0.35
    return h


def pole(w, at, seed=0):
    z = float(w.height(at[0], at[1]))
    if at[2] - z > 0.15:
        w.add(join([tube(np.array([(at[0], at[1], z - 0.2), at]), 0.045, 8, 'gloss', hexa(LACQUER) * 0.8), lathe([(0, -0.1), (0.26, -0.1), (0.24, 0.05), (0.08, 0.12), (0, 0.13)], 12, 'gloss', hexa(GOLD) * 0.7).move(at[0], at[1], z)]).on_vertices())


# ── 9 天燈 ──
def h9(w):
    """坐天燈升到寶塔的陽台，再從長長的竹滑道溜下來"""
    h = Hole(w, '天燈', 4, TURF)
    A = Frame(33, 22.5, 9.0, 0.0)
    h.tee = A(0, 0)
    a = h.strip(A.pts([(0, 1.1), (0, 3.0), (0, 4.6, 0.12)]), ((0, 2.8), (1, 3.4)), left='timber', right='timber')
    pad(h, A, 0, 0, 2.8, 2.2, [a.start], edge='timber')
    zf, wide, long, U = 0.18, 1.5, 2.2, 1.6
    side = lambda u: min(abs(u - U), abs(u + U)) > 0.86
    dock = lambda x, y: ('stop' if side(A.back(x, y)[0]) else 'trim') if A.back(x, y)[1] > 8.35 else 'stop' if abs(A.back(x, y)[0]) < 0.75 and A.back(x, y)[1] > 6.8 else 'timber'
    h.patch(A.ring([(-1.7, 4.6), (1.7, 4.6), (2.9, 5.9), (2.9, 6.8), (2.42, 8.0), (2.42, 8.4), (0.78, 8.4), (0.78, 8.1), (0, 7.0), (-0.78, 8.1), (-0.78, 8.4), (-2.42, 8.4), (-2.42, 8.0), (-2.9, 6.8), (-2.9, 5.9)]), A.height(lambda u, q: 0.12 + 0.06 * smooth(5.0, 8.2, q)), 'wood', gates=[a.end], edge=dock, fillet=0, grid=0.5, tint='#b08d6c', ground=0.4)
    # 陽台：寶塔的南面和西面
    T = V(41, 47)
    B = Frame(T[0], T[1] - 5.6, 27.0, 0.0)
    body = Polygon([(T[0] + 2.95 / np.cos(np.pi / 8) * np.cos(q), T[1] + 2.95 / np.cos(np.pi / 8) * np.sin(q)) for q in np.pi / 8 + np.arange(8) * np.pi / 4])
    exitv = 1.35
    tilt = lambda u: 0.10 * (u + 5.0)
    slide = [(-5.0, exitv, 0.0), (-6.2, exitv + 0.02, -0.14), (-9.4, 3.0, -0.95), (-13.2, 8.2, -2.35), (-17.2, 12.0, -3.8), (-21.6, 11.0, -5.3), (-24.2, 6.6, -6.7), (-27.2, 3.2, -7.9), (-31.0, 4.2, -9.0), (-33.4, 6.4, -9.62), (-35.4, 7.9, -9.80)]
    run = h.strip(B.pts(slide), ((0, 1.7), (0.06, 1.5), (0.95, 1.5), (1, 1.7)), 'stone', section=lambda b, t: gutter_section(b, 0.62 * smooth(0.0, 0.05, t) * (1 - smooth(0.95, 1.0, t)) + 0.012, 0.42), look='wood', left='bam', right='bam', ground=False, snow=0, tint='#c4a75e', under=('wood', 0.09), step=0.5)
    ledge = lambda x, y: (('stop' if side(B.back(x, y)[0]) else 'trim') if abs(B.back(x, y)[0]) < 3.3 else 'rail') if B.back(x, y)[1] < 0.05 else 'rail'
    floor = B.ring([(-5.0, 0.45), (-3.2, 0), (3.3, 0), (3.3, 2.7), (-3.2, 2.7), (-5.0, 2.25)])
    h.patch(floor, B.height(lambda u, q: tilt(u)), 'wood', gates=[run.start], edge=ledge, fillet=0, tint='#a8785a', ground=False, grid=0.7)
    ride, hold = 5.0, 3.3
    Tt = 2 * (ride + hold)
    gap = 0.05
    for i, u in enumerate((-U, U)):
        o = A(u, 8.4 + gap + long / 2, zf)
        end = B(u, -gap - long / 2, 0.02 + tilt(u)) - o
        ph = 0.5 * i + 0.5 - hold / Tt
        h.movers.append(dict(kind='slide', axis=(0, 0, 1), origin=o, **{'from': (0, 0, 0)}, to=tuple(end), period=Tt, phase=ph, hold=hold / Tt, solid=rig.carriage(o, 0.0, wide, long, 0.7), show=[m.sky_lantern(basket=(wide, long), word=('福', '願')[i], tint=((1.75, 0.55, 0.12), (1.75, 0.85, 0.22))[i]).move(*o)], light=[o + end * 0.5 + Z]))
        out = o + end + V(0, 0.25, 0.32)
        h.zones.append(dict(kind='push', shape='box', at=out, half=(0.8, long / 2 + 0.3, 0.4), push=(0, rig.UNLOAD, 0), limit=2.6, period=Tt, phase=ph - (0.5 - hold / Tt) - 0.2 / Tt, duty=(hold - 0.6) / Tt))
        # 天燈不在的時候有橫桿擋著；停好了橫桿升起來，靠著橫桿的球會滾進籃子
        rig.bar_gate(w, h, A, u, 8.26, zf, 1.6, Tt, ph + 0.5, hold / Tt, '#b23a2a')
        rig.bar_gate(w, h, B, u, 0.16, 0.02 + tilt(u), 1.6, Tt, ph, hold / Tt, '#b23a2a')
        h.zones.append(dict(kind='push', shape='box', at=A(u, 8.05, zf + 0.2), half=(0.8, 0.55, 0.3), push=(0, 7.0, 0), limit=2.2, period=Tt, phase=ph - (1 - hold / Tt) - 0.15 / Tt, duty=(hold - 0.9) / Tt))
    pagoda(w, h, T, B)
    terrace(w, A)
    # 銅錢
    q = run.end.mean(0)
    C = Frame(q[0], q[1], q[2], turn_to((0, 0), unit(run.end.mean(0)[:2] - run.rings[-4].mean(0)[:2])))
    R = 4.3
    cv = R - 0.10
    hole = C.shape(rect(-0.85, cv - 0.85, 0.85, cv + 0.85))
    h.patch(C.disc(0, cv, R, 14), C.o[2], 'stone', gates=[run.end], holes=[hole], hole_edge='trim', edge='coin', fillet=0, look='gloss', tint='#c99a45', snow=0)
    h.patch(hole.buffer(0.004, join_style=2), C.o[2] - 0.24, 'turf', cup=tuple(C(0.0, cv + 0.1)[:2]), edge='bare', fillet=0, snow=0)
    w.add(m.coin_marks(R).put(C(0, cv), C.yaw))
    for r0 in (1.0,):
        p = np.array([C(x * r0, cv + y * r0, 0.004) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1))])
        w.add(sweep(p, 0.12, 0.05, 'gloss', hexa('#a97a35')).on_vertices())
    for i, q in enumerate((0.75, 1.6, 2.5, 3.6, 4.6)):
        at = C((R + 1.15) * np.sin(q), cv - (R + 1.15) * np.cos(q))
        w.later.append(lambda at=at, i=i: (w.add(town.stone_lamp(0.85, i + 30).move(at[0], at[1], float(w.height(at[0], at[1])) - 0.05)), w.lamps.append((V(at[0], at[1], float(w.height(at[0], at[1])) + 0.95), (1.0, 0.55, 0.22), 40, 0.12))))
    bamboo_legs(w, run)
    h.guide = [h.tee, A(0, 4.6, 0.1), A(-1.3, 7.2, 0.2), A(-U, 9.6, 0.4), B(-U, -1.0, 0.5), B(-U, 1.3, 0.4), B(-4.6, exitv, 0.05), *[r.mean(0) for r in run.rings[6::9]], h.cup]
    h.fly = [V(29, 16.5, 13.4), V(28, 19.5, 20), V(24, 29, 28.5), V(17, 37, 27.5), V(7, 38.4, 22.5)]
    h.sign = A(-2.3, 0.0), 0.35
    return h


def terrace(w, A):
    """放天燈的平台：山坡挖平一塊，後面砌石牆"""
    z = A.o[2] - 0.5
    for u in (-3.0, 0.0, 3.0):
        w.pad(*A(u, 11.4)[:2], 2.9, z)
    W = Wall(A(5.4, 14.9, -1.0), A.way(-1, 0), A.way(0, -1), 1.2)
    stone_rows(W, 0, 10.8, 0, 3.1, 77, course=0.42, lo=0.5, hi=1.2, out=0.0, snow=0)
    w.add(*W.parts)
    g = []
    for i, u in enumerate((-4.6, 4.6)):
        g.append(town.stone_lamp(0.9, i + 20).move(*A(u, 13.6, -0.5)))
        w.lamps.append((A(u, 13.6, 0.6), (1.0, 0.55, 0.22), 26, 0.12))
    for i, u in enumerate(np.linspace(-4.2, 4.2, 5)):
        g.append(town.lantern(0.2, seed=i).move(*A(u, 14.55, 1.95)))
    g.append(sweep(np.array([A(-5.2, 14.62, 2.02), A(5.2, 14.62, 2.02)]), 0.06, 0.08, 'gloss', hexa(LACQUER) * 0.7))
    w.add(join(g).on_vertices())


def bamboo_legs(w, run):
    """滑道的竹架：交叉的竹竿一路立到地上"""
    def make():
        mid = run.rings.mean(1)
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=1))]
        for i, q in enumerate(np.arange(3.0, s[-1] - 1.0, 3.2)):
            k = int(np.searchsorted(s, q))
            c = run.rings[k]
            side = unit((c[-1] - c[0]) * [1, 1, 0])
            top = c[:, 2].min() - 0.10
            g = []
            for e in (-1, 1):
                foot = c.mean(0) + side * e * min(0.55 + 0.10 * (top - w.height(*c.mean(0)[:2])), 1.6)
                z = float(w.height(*foot[:2]))
                if top - z < 0.5 or w.blocked(foot, top):
                    continue
                head = c.mean(0) - side * e * 0.45
                n = max(3, int((top - z) / 0.7))
                t = np.linspace(0, 1, n)
                path = V(foot[0], foot[1], z - 0.3) + (V(head[0], head[1], top - 0.02) - V(foot[0], foot[1], z - 0.3)) * t[:, None]
                g.append(tube(path, 0.055, 7, 'gloss', hexa('#a9b05a') * (0.75 + 0.1 * (i % 3)), caps='wood'))
                g += [tube(np.array([p - unit(path[1] - path[0]) * 0.02, p + unit(path[1] - path[0]) * 0.02]), 0.066, 7, 'gloss', hexa('#7d8a3e') * 0.8, caps=None) for p in path[1:-1]]
            if g:
                w.add(join(g).on_vertices())
    w.later.append(make)


def pagoda(w, h, T, B):
    """最高處的寶塔；天燈停在第三層的陽台"""
    base = 17.6
    zb = B.o[2]
    n = 8
    levels = [(base, 4.0, 3.7, 1.5), (base + 4.9, 3.5, 3.1, 1.3), (zb - 0.05, 2.95, 2.9, 1.25), (zb + 3.95, 2.5, 2.5, 1.15), (zb + 7.4, 2.05, 2.3, 1.2)]
    g = town.pagoda(levels, n, SLATE, 9, 1.0, door={(2, 6)}, far=(0, 3, 4)).put((T[0], T[1], 0))
    w.add(g)
    # 台基
    w.add(town.facets([(5.6 / np.cos(np.pi / 8), base - 2.6), (5.6 / np.cos(np.pi / 8), base - 0.1), (0, base - 0.1)], 8, 'stone', 0.95, turn=np.pi / 8).move(T[0], T[1], 0).on_vertices())
    w.pad(T[0], T[1], 7.0, base - 1.0)
    # 陽台的底、斜撐、欄杆
    g = [beam((-5.2, y, -0.22), (3.4, y, 0.62), 0.20, 0.26, seed=i, base=LACQUER) for i, y in enumerate((0.12, 1.35, 2.55))]
    g.append(surface(np.array([[(x, y, 0.10 * (x + 5) - 0.09) for y in (-0.05, 2.7)] for x in np.linspace(-5.0, 3.3, 9)]), 'wood', tint=hexa(LACQUER) * 0.6))
    if g[-1].n[:, 2].mean() > 0:
        g[-1].f, g[-1].n = g[-1].f[:, ::-1], -g[-1].n
    for x in (-4.4, -2.2, 0.2, 2.6):
        g += [sweep(np.array([(x, 3.0, -1.7), (x, 0.3, 0.10 * (x + 5) - 0.36)]), 0.16, 0.2, 'gloss', hexa('#24505a') * 0.9)]
    w.add(B.put(join(g).on_vertices()))
    pr = lathe([(2.95 / np.cos(np.pi / 8), -0.6), (2.95 / np.cos(np.pi / 8), 3.0)], 8, 'plaster').turn(np.pi / 8)
    h.solid.add(pr.p + V(T[0], T[1], zb), pr.f, 'rail')
    for x in (-3.6, 3.0):
        w.add(town.candle(1.7, 3, 0.18).put(B(x, 2.45, 0.10 * (x + 5)), 0 if x < 0 else np.pi))
        rig.cube(h.solid, (-0.13, -0.13, -0.3), (0.13, 0.13, 1.7), 'curb', B.yaw, B(x, 2.45, 0.10 * (x + 5)))
    w.lamps.append((B(-1.0, 1.0, 1.8), (1.0, 0.6, 0.3), 45, 0.3))


# ── 街上 ──
def village(w):
    """石階兩旁的茶樓、巷子兩邊的店、港口的房子"""
    F1 = Frame(0, 36, 12.6, np.pi)
    kinds = [dict(front='SDL', sign='阿嬤茶館', tall='茶', mid='deck'), dict(front='LSD', sign='老街藥舖', tall='藥', tint=TERRA), dict(front='DLS', sign='山海酒家', tall='酒', mid='deck', roof='hipped'), dict(front='SLD', sign='油紙傘', cloth='#2f4d6b')]
    rng = np.random.default_rng(3)
    walls = ('#dccaa6', '#cbb48c', '#e2d6bd', '#c9a98a')
    for side in (-1, 1):
        for i, v in enumerate((3.4, 10.2, 17.2, 24.2)):
            k = dict(kinds[(i + (side > 0) * 2) % 4])
            z = -v * 0.235 - 0.55
            L, D = (5.6, 5.2, 5.8, 5.0)[(i + side) % 4], 4.3
            u = side * (3.15 + 1.15 + D / 2)
            g = town.house(L, D, (2.5, 2.2) if (i + side) % 3 else (2.5,), seed=i * 2 + (side > 0) + 11, color=walls[(i + side) % 4], foot=2.6, wall='brick' if (i * 2 + side) % 5 == 0 else 'plaster', stones=(0, 1, 3), sides=(None, 'PWP', None), **k)
            yaw = F1.yaw - side * np.pi / 2
            at = F1(u, v, z)
            w.add(g.put(at, yaw))
            w.body(at, yaw, L + 0.1, D + 0.1, 0.28 + (4.7 if (i + side) % 3 else 2.5), D * 0.29)
            w.pad(at[0], at[1], 2.9, at[2] - 0.05)
            w.lamps.append((F1(side * 3.6, v, z + 2.2), (1.0, 0.52, 0.24), 60, 0.35))
    # 燈籠巷：兩邊的店
    F3 = Frame(8.5, 4, 4.0, -np.pi / 2)
    for u, v, yaw, seed, kw in ((-4.9, 4.0, 1.0, 31, dict(front='SLD', sign='燈籠舖', tall='燈')), (-3.0, 12.3, 1.0, 32, dict(front='LDS', sign='豆花', tint=TERRA, floors=(2.5,), cloth='#a8322a')),
                                (6.2, 5.2, -1.0, 33, dict(front='DSL', sign='布莊', roof='hipped')), (8.2, 14.6, -1.0, 34, dict(front='SDL', sign='客棧', mid='deck', tall='宿')), (4.0, 21.6, -1.0, 35, dict(front='LSL', sign='糕餅', floors=(2.5,), tint=TERRA)),
                                (-6.4, 19.0, 1.0, 36, dict(front='DLL', sign='書院'))):
        L, D = 5.2, 4.0
        floors = kw.pop('floors', (2.5, 2.1))
        g = town.house(L, D, floors, seed=seed, color=walls[seed % 4], foot=2.4, **kw)
        at = F3(u, v, -0.45)
        lean = {31: 0.0, 32: -0.35, 33: 0.10, 34: 0.05, 35: -0.45, 36: 0.25}[seed]
        w.add(g.put(at, F3.yaw + yaw * np.pi / 2 + lean))
        w.body(at, F3.yaw + yaw * np.pi / 2 + lean, L + 0.1, D + 0.1, 0.28 + sum(floors), D * 0.29)
        w.pad(at[0], at[1], 2.9, at[2] - 0.05)
        d = V(*(F3(0, v)[:2] - at[:2]), 0)
        w.lamps.append((at + unit(d) * 2.9 + Z * 2.3, (1.0, 0.52, 0.24), 55, 0.35))
    # 散在山坡上和港邊的
    for i, (x, y, yaw, kw) in enumerate(((-9.5, -4.0, 2.6, dict(front='SDL', floors=(2.5, 2.1), sign='雜貨')), (-29.5, 21.0, -1.9, dict(front='LDL', floors=(2.5,), tint=TERRA)), (-30.5, 9.5, -1.6, dict(front='DLL', floors=(2.5, 2.1), mid='deck')),
                                         (-20.5, -6.5, 2.9, dict(front='LDL', floors=(2.5,))), (22.0, -9.0, 3.0, dict(front='SLD', floors=(2.5, 2.1), sign='碾米廠')), (30.5, -3.5, 2.0, dict(front='LDL', floors=(2.5,), tint=TERRA)),
                                         (24.0, 26.0, 2.7, dict(front='LDL', floors=(2.5, 2.1), mid='deck')), (15.0, 31.0, 2.9, dict(front='DLL', floors=(2.5,), tint=TERRA)), (-14.5, 41.0, 3.1, dict(front='LDL', floors=(2.5, 2.1), roof='hipped')),
                                         (-6.0, -24.0, 3.3, dict(front='LDS', floors=(2.5,), tint=TERRA)), (10.0, -22.0, 3.0, dict(front='SDL', floors=(2.5, 2.1), sign='魚市')), (-20.0, -47.0, 3.4, dict(front='SLD', floors=(2.5, 2.1), sign='海產', tint=TERRA)),
                                         (-31.0, -45.0, 2.9, dict(front='LDL', floors=(2.5,))), (-10.5, -50.0, 3.1, dict(front='LSD', floors=(2.5,), sign='船屋')), (49.0, -28.0, 2.6, dict(front='LDL', floors=(2.5, 2.1))), (30.0, -24.0, 3.2, dict(front='DLL', floors=(2.5,))))):
        floors = kw.pop('floors')
        g = town.house(5.0, 4.0, floors, seed=60 + i, color=walls[i % 4], foot=2.2, coarse=True, **kw)
        z = float(ground(x, y)) + 0.25
        w.place(g, x, y, yaw, z=z, pad=3.3)
        w.body((x, y, z), yaw, 5.1, 4.1, 0.28 + sum(floors), 1.2)
        c, s = np.cos(yaw), np.sin(yaw)
        w.lamps.append((V(x + 3.0 * s, y - 3.0 * c, z + 2.3), (1.0, 0.52, 0.24), 45, 0.35))


def distant(w):
    """遠山腰上的燈火、海上的小島、船"""
    rng = np.random.default_rng(6)
    pts, tint = [], []
    for _ in range(420):
        a = rng.uniform(0.12, np.pi - 0.12)
        r = rng.uniform(95, 260)
        x, y = np.cos(a) * r, np.sin(a) * r
        if kit.N0(V(x, y), 0.024, 2) < 0.20:
            continue
        pts.append((x, y)), tint.append(rng.uniform(0.5, 1.2))
    w.far_lights = np.array(pts), np.array(tint)
    # 小島
    for x, y, r, high, seed in ((-150, -250, 46, 34, 1), (-95, -290, 30, 18, 2), (170, -230, 60, 46, 3), (105, -310, 26, 15, 4), (30, -330, 18, 9, 5)):
        t = np.linspace(0, 1, 13)
        a = np.linspace(0, 2 * np.pi, 41)
        p = np.stack([x + np.cos(a) * r * t[:, None] * 1.5, y + np.sin(a) * r * t[:, None], 0 * t[:, None] * a], -1)
        n = kit.N0(np.stack([p[..., 0], p[..., 1]], -1) + seed * 77, 0.035, 4)
        p[..., 2] = SEA - 2.5 + (high * (1 - t[:, None] ** 1.5) * (0.75 + 0.55 * n)) + 2.0
        g = surface(p, 'cliff', tint=0.8)
        if g.n[:, 2].mean() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        g.uv = g.p[:, :2] / 30
        g.mix = np.clip(smooth(0.55, 0.85, g.n[:, 2]), 0, 1)
        g.layer2[:] = kit.LAYER['grass']
        w.add(g.on_vertices())


def far_lights(w):
    """遠處山坡的燈：很小的發光片，朝著地圖中間"""
    pts, k = w.far_lights
    (x0, y0), (x1, y1) = w.size
    hill = w.hills
    from scipy.spatial import cKDTree
    d, i = cKDTree(hill.p[:, :2]).query(pts)
    g = []
    for (x, y), j, b, dd in zip(pts, i, k, d):
        if dd > 6:
            continue
        z = hill.p[j, 2]
        c = V(hill.p[j, 0], hill.p[j, 1], z + 7.0) + V(*np.random.default_rng(int(j)).normal(0, 2.5, 2), 0)
        n = unit(V(-c[0], -c[1], 0))
        s = V(-n[1], n[0], 0)
        a = 0.0017 * np.hypot(c[0], c[1]) * (0.7 + 0.5 * b)
        q = kit.Part(np.array([c - s * a, c + s * a, c + s * a + Z * a * 1.5, c - s * a + Z * a * 1.5]), [[0, 1, 2, 3]], np.tile(n, (4, 1)), None, 'glow', PAPER * b * 1.6)
        g.append(kit.fix(q))
    w.add(join(g).on_vertices())


def sea(w):
    """海：近的細、遠的粗；岸邊有泡沫"""
    (x0, y0), (x1, _) = w.size
    top = -50.0

    def grid(xs, ys, keep):
        X, Y = np.meshgrid(xs, ys)
        p = np.stack([X, Y, np.full(X.shape, SEA)], -1)
        g = surface(p, 'water', np.full((X.size, 2), 0.5), hexa('#2c4f6e'))
        if g.n[:, 2].mean() < 0:
            g.f, g.n = g.f[:, ::-1], -g.n
        near = (X >= x0) & (X <= x1) & (Y >= y0)
        depth = SEA - np.where(near, w.height(X, Y), ground(X, Y))
        g.mix = (1 - smooth(0.0, 1.5, depth)).ravel()
        mid = g.p[g.f].mean(1)
        dd = depth.ravel()[g.f].max(1)
        return g.only((dd > -0.6) & keep(mid[:, 0], mid[:, 1])).on_vertices()
    w.add(grid(np.linspace(x0, x1, 104), np.linspace(y0, top, 20), lambda x, y: x > -999))
    xs = np.unique(np.r_[-np.geomspace(-x0, 520, 16), x0, np.linspace(x0, x1, 12), x1, np.geomspace(x1, 520, 16)])
    ys = np.unique(np.r_[np.linspace(top, y0, 6), y0, -np.geomspace(-y0, 520, 20)])
    w.add(grid(xs, ys, lambda x, y: ~((x > x0) & (x < x1) & (y > y0))))


def forest(w):
    """樹、竹子、草、石頭"""
    rng = np.random.default_rng(4)
    w.kinds = {f'tree{i}': town.tree(5.2, i * 3 + 1, ('#6f9350', '#7d9a4a', '#5f8a4c')[i]) for i in range(3)}
    w.kinds |= {'cherry': town.tree(4.2, 21, '#e79ab0', 1.05, 7), 'bamboo': town.bamboo(6.0, 8, 3), 'wood0': town.tree(6.2, 31, '#5f8248', far=True), 'wood1': town.tree(5.6, 35, '#6e8c48', far=True), 'bamboo1': town.bamboo(6.0, 7, 9, far=True)}
    lanes = shapely.unary_union([p for h in w.holes for p, _, _ in h.outlines])
    tracks = shapely.unary_union([s for s, _ in w.beds])
    base = [Point(x, y).buffer(r + 0.6) for x, y, r, _ in w.pads] + [s.buffer(0.4) for s, _ in w.paths]
    street = [rect(-7.5, 4, 7.5, 40), Point(41, 47).buffer(9)]
    no = shapely.unary_union([lanes.buffer(2.4), tracks.buffer(1.6), w.lake.buffer(0.9), *base, *street, LineString([(33, 33), (41, 41)]).buffer(4.0)])
    shapely.prepare(no), shapely.prepare(lanes)
    (x0, y0), (x1, y1) = w.size
    at = []
    for _ in range(9000):
        x, y = rng.uniform(x0 + 2, x1 - 2), rng.uniform(-57, y1 - 2)
        if kit.N0(V(x, y), 0.06, 2) < -0.10 or no.contains(Point(x, y)):
            continue
        s = rng.uniform(0.62, 1.15)
        if any((x - a) ** 2 + (y - b) ** 2 < (1.55 * (s + q)) ** 2 for a, b, q, _ in at):
            continue
        at.append((x, y, s, rng.uniform(0, 6.28)))
        if len(at) >= 230:
            break
    trees = []
    for i, (x, y, s, yaw) in enumerate(at):
        near = lanes.distance(Point(x, y)) < 7
        q = kit.N0(V(x + 90, y - 40), 0.08, 2)
        kind = ('bamboo' if near else 'bamboo1') if q > 0.32 else 'cherry' if near and q < -0.30 else f'tree{i % 3}' if near else f'wood{i % 2}'
        trees.append([kind, x, y, float(w.height(x, y)) - 0.10, yaw, s])
    # 地圖的邊緣：一高一矮種一排，擋住外面那片樹冠（`canopy`）切斷的地方
    rim = LineString([(x0 + 3.6, -50), (x0 + 3.6, y1 - 3.6), (x1 - 3.6, y1 - 3.6), (x1 - 3.6, -50)])
    for i, d in enumerate(np.arange(1, rim.length, 2.3)):
        p = rim.interpolate(d + rng.uniform(-0.5, 0.5))
        x, y = p.x + rng.uniform(-1.3, 1.3), p.y + rng.uniform(-1.3, 1.3)
        z = float(w.height(x, y))
        if no.contains(Point(x, y)) or z < SEA + 0.6 or any((x - a) ** 2 + (y - b) ** 2 < 2.2 ** 2 for a, b, _, _ in at):
            continue
        low = i % 2
        s = rng.uniform(0.70, 0.95) if low else rng.uniform(0.95, 1.30)
        trees.append([f'wood{int(rng.integers(2))}', x, y, z - (2.3 * s if low else 0.1), rng.uniform(0, 6.28), s])
    # 指定的幾棵櫻花
    for x, y, s in ((-4.4, 38.6, 1.05), (4.7, 38.4, 0.95), (7.0, -1.2, 0.9), (-16.6, 17.6, 0.9), (-27.6, 23.6, 0.8), (38.0, 1.6, 0.95), (13.0, -44.5, 0.9), (27.5, 34.5, 1.0), (-9.4, -30.0, 1.0)):
        trees.append(['cherry', x, y, float(w.height(x, y)) - 0.08, x * 1.7, s])
    w.trees = trees
    near = lanes.buffer(8)
    keep = shapely.unary_union([lanes.buffer(0.75), tracks.buffer(0.2), w.lake.buffer(-0.1), *[Point(x, y).buffer(r - 0.5) for x, y, r, _ in w.pads], *[s.buffer(-0.3) for s, _ in w.paths], *[Point(t[1], t[2]).buffer(0.7) for t in trees]])
    land = near.intersection(rect(x0 + 1, -58, x1 - 1, y1 - 1))
    rig.scatter(w, [rock((0.8, 0.65, 0.55), i, 1, 9, snow=0).dust(0.7, 0.6, 1.0, i, 'grass').on_vertices() for i in range(6)], 80, keep, 11, (0.35, 1.4), land, -0.1, 0.12)
    rig.scatter(w, [town.tuft(0.42, i) for i in range(5)], 420, keep, 12, (0.6, 1.5), land, -0.25, 0.02)
    rig.scatter(w, [town.fern(0.6, i) for i in range(4)], 90, keep, 13, (0.7, 1.4), land, -0.1, 0.02)
    rig.scatter(w, [town.crown((0, 0, 0.32), 0.45, 60, c, i) for i, c in enumerate(('#6f9350', '#7d9a4a', '#88a052', '#c98aa0'))], 80, keep, 14, (0.6, 1.4), land, -0.05, 0.04)


def harbor(w):
    """碼頭和漁船"""
    g = []
    rng = np.random.default_rng(9)
    for x0, y0, y1 in ((-24.0, -56.0, -70.0), (-8.0, -56.5, -67.0)):
        for i, y in enumerate(np.arange(y1, y0, 0.36)):
            g.append(beam((x0 - 0.95, y, SEA + 0.85), (x0 + 0.95, y, SEA + 0.85), 0.33, 0.07, seed=int(rng.integers(999)), base='#a08872', cuts=1))
        for y in np.arange(y1 + 0.4, y0, 2.6):
            for s in (-1, 1):
                g.append(tube(np.array([(x0 + s * 0.85, y, SEA - 5), (x0 + s * 0.85, y, SEA + 1.25)]), 0.10, 8, 'wood', hexa(DARK)))
        for y in np.arange(y1 + 1.0, y0, 5.2):
            g.append(town.candle(1.9, 4, 0.17).move(x0 + 0.85, y, SEA + 0.86))
            w.lamps.append((V(x0 + 1.3, y, SEA + 2.4), (1.0, 0.5, 0.22), 26, 0.2))
    w.add(join(g).on_vertices())
    for i, (x, y, yaw, s, c) in enumerate(((-20.6, -64.5, 1.4, 1.0, '#4a7f86'), (-28.0, -67.0, 1.8, 1.1, '#a4493a'), (-5.2, -63.5, 1.5, 0.95, '#4f6fa0'), (8.0, -71.0, 0.4, 1.1, '#4a7f86'), (24.0, -80.0, 2.7, 1.2, '#a4493a'), (-46.0, -86.0, 0.2, 1.3, '#4f6fa0'), (2.0, -96.0, -0.3, 1.3, '#4a7f86'), (52.0, -104.0, 0.5, 1.4, '#a4493a'))):
        w.add(town.boat(4.6, i, c).put((x, y, SEA + 0.02), yaw, s))


HOLES = [h1, h2, h3, h4, h5, h6, h7, h8, h9]


def dusk():
    """傍晚的天光：頭上藍紫、天邊粉橘"""
    import stage
    sky = stage.sky((0.17, 0.24, 0.45), (0.92, 0.58, 0.46), 1.15)
    r = next(n for n in sky.node_tree.nodes if n.type == 'VALTORGB').color_ramp
    r.elements[1].position = 0.62
    e = r.elements.new(0.16)
    e.color = (0.58, 0.44, 0.54, 1)
    return sky


def build(pick=None):
    w = World('lantern', ground, ((-62, -74), (62, 70)))
    w.snowy, w.cover, w.rough, w.moss = False, 'grass', 0.30, 0.55
    w.tune = dict(glow=3.4, tree=True, cover=(0.36, 0.46, 0.20))
    w.lamps, w.glows = [], []
    w.lake = Polygon()
    bare = lambda *a, **k: None
    gold = lambda hole, path, out, up, ring: hole.curb_solid(path, out, up, ring, 0.06, 0.10, 0.1, 'rail', down=up)          # 龍身的金邊：畫面在 dragon_body
    w.styles.update(
        slab=functools.partial(curbs.stone, high=0.26, thick=0.34, snow=0, lo=0.7, hi=1.4), stone=functools.partial(curbs.stone, snow=0), timber=functools.partial(curbs.timber, snow=0, base='#a37a5e'),
        flush=functools.partial(curbs.stone, high=-0.012, thick=0.28, snow=0, lo=0.5, hi=1.0, cap=None), trim=functools.partial(curbs.trim, base='#8f6a55'), stop=functools.partial(curbs.timber, high=0.55, thick=0.16, snow=0, base='#a37a5e'),
        tray=functools.partial(curbs.timber, high=0.30, thick=0.20, skirt=0.5, snow=0, base='#8d5c3c', lo=2.0, hi=4.5), rim=functools.partial(curbs.timber, high=0.03, thick=0.06, skirt=0.10, snow=0, base='#c9ae63'),
        rim2=functools.partial(curbs.timber, high=0.02, thick=0.05, skirt=0.08, snow=0, base='#e8eeec'), para=functools.partial(curbs.stone, high=0.46, thick=0.42, skirt=0.55, snow=0, lo=0.6, hi=1.3), leafy=leafy, bare=bare, gold=gold,
        white=white_wall, pebble=functools.partial(curbs.stone, high=0.16, thick=0.22, skirt=0.5, snow=0, lo=0.22, hi=0.42), pit=bare, bam=bamboo_edge, rail=balustrade, coin=coin_edge)
    w.sun = dict(toward=(-0.58, -0.72, 0.30), power=3.4, color=(1.0, 0.52, 0.28), angle=2.2)
    w.sun_flat = unit(V(*w.sun['toward']))[2]
    w.sky_light = dusk
    w.holes = [fn(w) for i, fn in enumerate(HOLES) if pick is None or i + 1 in pick]
    village(w)
    for h in w.holes:
        h.finish(w.styles)
    line = lambda q, r: LineString(q).buffer(r)
    w.paths += [(rect(-7.6, 5, 7.6, 41), 1.0), (line([(6, 4), (16, 3), (30, 2), (37, -4)], 3.2), 1.0), (line([(-8, 3), (-9, -3), (-12, -10)], 2.0), 0.95), (line([(-6, -2), (0, -14), (4, -28), (0, -40)], 1.9), 0.9),
                (line([(-30, -52), (-8, -53), (10, -52)], 3.0), 1.0), (line([(-22, 21), (-28.2, 13), (-28.6, 1), (-20, -8.5), (-13, -11)], 1.7), 0.9), (line([(14, 34), (24, 30), (32, 21)], 1.8), 0.9), (line([(0, -40), (-8, -53)], 1.9), 0.9)]
    w.solve()
    w.settle()
    w.hills = rig.mountains(w, 120, 430, 7, mix=0.92, start=16, gaps=((-np.pi / 2, 2.75, 0.0),), rough=1.0)
    w.add(w.hills)
    distant(w)
    (x0, y0), (x1, y1) = w.size
    ring = rect(-175, -52, 175, 185).difference(rect(x0 + 1.5, y0 - 5, x1 - 1.5, y1 - 1.5))
    w.add(rig.canopy(w, ring, w.hills, 5, dark=0.2))
    far_lights(w)
    sea(w)
    harbor(w)
    for x, y, hz in w.glows:
        w.lamps.append((V(x, y, float(w.height(x, y)) + hz), (1.0, 0.5, 0.22), 28, 0.2))
    for i, h in enumerate(w.holes):
        at, yaw = h.sign
        n = pick[i] if pick else i + 1
        z = at[2] if getattr(h, 'sign_deck', False) else float(w.height(at[0], at[1])) + 0.05
        w.add(rig.tee_sign(n, h.name, h.par, base='#a37a5e', plate='#7a2318', snow=False).put((at[0], at[1], z), h.yaw + yaw))
    for i, (part, x, y, yaw) in enumerate(((town.table(1.0, 1), -4.0, 2.2, 0.4), (town.table(1.0, 2), 4.1, 0.6, 1.2), (town.pot(1.2, 1), -3.9, 4.3, 0), (town.pot(1.0, 2, plant='fern'), 4.0, 4.0, 0), (town.jar(1.0, 1), 3.9, 2.4, 0.3), (town.jar(0.8, 2), 4.5, 1.9, 2.0), (town.pavilion(1.7, 2.4), -39.5, -3.0, 0.3))):
        w.add(part.put((x, y, float(w.height(x, y)) - 0.03), yaw))
    forest(w)
    return w


# ── 這張地圖自己的邊 ──
def white_wall(hole, path, out, up, ring, high=1.15, thick=0.28):
    """院子的白牆，上面壓著瓦"""
    hole.curb_solid(path, out, Z * np.ones((len(path), 1)), ring, high, thick, 0.5, 'curb')
    k = len(path)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    prof = ((0.0, -0.45), (0.0, 0.18), (0.0, 0.55), (0.0, high), (thick, high), (thick, 0.4), (thick, -0.45))
    # 轉角處照直線切開，法線才不會糊掉
    d = unit(np.diff(path, axis=0))
    cut = [0] + [i for i in range(1, k - 1) if (d[i - 1] * d[i]).sum() < 0.9] + [k - 1]
    for a, b in zip(cut[:-1], cut[1:]):
        o = np.tile(unit(np.cross(d[a], Z)), (b - a + 1, 1))
        for (x0, z0), (x1, z1) in zip(prof[:-1], prof[1:]):
            q = path[a:b + 1]
            e = out[a:b + 1]
            p = np.stack([q + e * x0 + Z * z0, q + e * x1 + Z * z1], 1)
            g = surface(p, 'plaster', np.stack([np.repeat(s[a:b + 1], 2), np.tile([z0 + x0, z1 + x1], b - a + 1)], 1) / kit.REPEAT['plaster'], hexa('#e9e0cc'))
            if (g.n @ (o[0] * (-1 if x1 == x0 == 0 else 1) if x0 == x1 else Z)).mean() < 0:
                g.f, g.n = g.f[:, ::-1], -g.n
            g.dark(q[0, 2] - 0.1, q[0, 2] + 0.5, 0.35)
            hole.show.append(curbs.lm(g, b - a + 1, 0.9) if x0 == x1 == 0.0 else g.on_vertices())
        c, e = path[a:b + 1] + out[a:b + 1] * thick / 2, unit(np.cross(d[a], Z))
        n = max(2, int((s[b] - s[a]) / 0.24))
        t = np.linspace(s[a], s[b], n + 1)
        at = np.stack([np.interp(t, s[a:b + 1], c[:, i]) for i in range(3)], -1)
        g = [sweep(at[[0, -1]] + Z * (high + 0.21), 0.10, 0.12, 'clay', hexa(SLATE) * 0.8)]
        for j in range(n + 1):
            for sg in (-1, 1):
                g.append(tube(np.array([at[j] + Z * (high + 0.19), at[j] + e * sg * 0.27 + Z * (high + 0.05)]), 0.055, 5, 'clay', hexa(SLATE) * (0.8 + 0.25 * ((j * 7) % 3) / 2), caps='clay'))
        roof = surface(np.stack([at + e * -0.27 + Z * (high + 0.02), at + Z * (high + 0.15), at + e * 0.27 + Z * (high + 0.02)], 1), 'clay', tint=hexa(SLATE) * 0.6)
        if roof.n[:, 2].mean() < 0:
            roof.f, roof.n = roof.f[:, ::-1], -roof.n
        hole.show.append(join([*g, roof]).on_vertices())


def bamboo_edge(hole, path, out, up, ring):
    """滑道口沿的竹竿：圓圓的一條，球滾過去會被輕輕擋一下"""
    k, q, o = len(path), np.arange(len(path) - 1), unit(out)
    rows = np.vstack([path, path + o * 0.02 + up * 0.055, path + o * 0.06 + up * 0.055, path + o * 0.095])
    hole.solid.add(rows, np.vstack([np.column_stack([q, q + k, q + k + 1, q + 1]) + k * i for i in range(3)]), 'rail')
    hole.show.append(tube(path + unit(out) * 0.04 + up * 0.01, 0.055, 8, 'gloss', hexa('#b7b562') * 0.8, caps='wood').on_vertices())


def balustrade(hole, path, out, up, ring, high=0.72):
    """陽台的木欄杆"""
    hole.curb_solid(path, out, Z * np.ones((len(path), 1)), ring, high, 0.10, 0.15, 'rail')
    hole.show.append(town.railing(path + out * 0.05, high, LACQUER, 1.1).on_vertices())


def coin_edge(hole, path, out, up, ring, high=0.32, wide=0.42, gold='#b98a3c'):
    """銅錢的外圈"""
    hole.curb_solid(path, out, Z * np.ones((len(path), 1)), ring, high, wide, 0.4, 'curb')
    prof = ((0.0, -0.02), (0.02, high * 0.8), (0.06, high), (wide - 0.06, high), (wide - 0.01, high * 0.8), (wide, -0.45))
    p = np.stack([path + out * a + Z * b for a, b in prof], 1)
    g = surface(p, 'gloss', tint=hexa(gold))
    c = np.repeat(path + out * wide / 2 - Z * 0.1, len(prof), 0)
    if ((g.p - c) * g.n).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    hole.show.append(g.on_vertices())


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
