"""「跳島」的模型：海裡的石滬和礫石步道、珊瑚、大硨磲貝、海龜、海底郵筒、風獅爺、閩南厝、軌條砦、花崗岩坑道、芹壁的石頭屋、彩虹橋、煙火筒、小管船。"""
import pathlib
import sys

import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely.affinity import scale
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
import sculpt as sc
import town
from kit import V, box, hexa, join, lathe, mesh, rot, smooth, spline, surface, tube, unit
from pirate_models import both_sides, eyeball, up_side
from taiwan_models import ball, bricks, coat, drum, flip, quads, rod, shell

Z = V(0, 0, 1)
WHITE, INK, RED, GOLD = '#f4f1e8', '#23262b', '#c8372b', '#e9b83a'


# ── 小琉球 ──
SKIN, OLIVE = '#64834f', '#7a6a34'


def turtle(seed=0, s=1.0, tint=OLIVE):
    """游水的小海龜：頭朝 +x，水面大約在 z = 0.1"""
    t, a = np.linspace(0, 1, 8), np.linspace(0, 2 * np.pi, 25)
    x, y = np.cos(a) * 0.62 * t[:, None] * (1 + 0.10 * np.cos(a)), np.sin(a) * 0.50 * t[:, None]
    z = 0.30 * np.sqrt(np.maximum(1 - t[:, None] ** 2.4, 0)) + 0.02 * np.cos(a * 6) * t[:, None]
    p = np.stack([x, y, z], -1)
    line = lambda i, j: (i == 6) or (j % 4 == 0 and i > 1) or i == 2
    g = [up_side(shell(p, lambda i, j: '#cdb87a' if line(i, j) else ('#6a5a2c', '#7d6a34', '#5c5230')[(j // 4 + i // 3) % 3], 'gloss'))]
    g.append(flip(up_side(shell(p * [0.98, 0.98, -0.35], lambda i, j: '#e2d6a4', 'gloss'))))
    g.append(ball((0.80, 0, 0.12), 0.15, SKIN, 'gloss', 1)), g.append(rod((0.5, 0, 0.05), (0.78, 0, 0.11), 0.10, SKIN, 'gloss', 7))
    for k in (-1, 1):
        g.append(ball((0.87, k * 0.09, 0.17), 0.035, INK, 'gloss', 1))
        for c0, c1, c2, wide in (((0.42, k * 0.36, 0.04), (0.48, k * 0.82, 0.10), (0.10, k * 1.12, 0.02), 0.13), ((-0.45, k * 0.28, 0.02), (-0.66, k * 0.46, 0.02), (-0.84, k * 0.48, 0.0), 0.09)):
            q = spline([c0, c1, c2], 7)
            u = np.linspace(-1, 1, 5)
            d = unit(np.gradient(q, axis=0))
            n = unit(np.cross(Z, d))
            w = wide * np.sin(np.linspace(0.55, 3.0, 7))
            f = up_side(surface(q[:, None] + n[:, None] * (w[:, None] * u)[..., None] + Z * (0.03 * (1 - u**2))[None, :, None], 'gloss', tint=coat(SKIN, 'gloss')))
            g.append(both_sides(f, 0.9, 0.012))
    return join(g).scale(s).on_vertices()


def painted_on(F, g, zf, tint, layer='glow', lift=0.014, cell=0.5):
    """平面上的圖案貼在有高低的果嶺上"""
    x0, y0, x1, y1 = g.bounds
    tri = []
    xs, ys = np.arange(x0, x1 + cell, cell), np.arange(y0, y1 + cell, cell)
    for a, b in zip(xs, xs[1:]):
        for c, d in zip(ys, ys[1:]):
            for q in shapely.get_parts(g.intersection(rect(a, c, b, d))):
                if q.geom_type == 'Polygon' and q.area > 1e-5:
                    tri += [np.array(shapely.geometry.polygon.orient(t).exterior.coords)[:3] for t in shapely.get_parts(shapely.constrained_delaunay_triangles(q))]
    q = np.array(tri).reshape(-1, 2)
    p = np.array([F(u, v, h + lift) for (u, v), h in zip(q, zf(q[:, 0], q[:, 1]))])
    return kit.Part(p, np.arange(len(p)).reshape(-1, 3), np.tile(Z, (len(p), 1)), q / 2, layer, tint).on_vertices()


# ── 金門 ──
LAYER = 'plaster'


def lion(tilt=0.0, step=0.12, cape=RED, stand=True, fur='#c9b08a', mane='#8c6a45'):
    """風獅爺：站得直直的石獅，圓臉、大嘴、一圈卷卷的鬃毛、背後一件紅披風。臉朝 -y，腳底在 z = 0，高大約 5.4。`tilt`：頭往後仰多少"""
    up = 3.55
    m3 = rot(-tilt, 0)

    def head(p):
        """頭自己的座標：臉朝 -y"""
        return (p - V(0, 0.05, up)) @ m3

    a = np.linspace(0, 2 * np.pi, 14)[:-1]
    curls = [(np.cos(q) * 1.36, 0.28 + 0.10 * np.cos(3 * q), 0.42 + np.sin(q) * 1.34, 0.36) for q in a]
    curls += [(np.cos(q) * 1.02, 0.95, 0.42 + np.sin(q) * 1.0, 0.40) for q in a[::2]]

    def fn(p):
        h = head(p)
        x = np.abs(h[:, 0])
        m = np.column_stack([x, h[:, 1], h[:, 2]])
        d = sc.ball(m, (0, 0.35, 0.42), (1.32, 1.02, 1.28))
        d = sc.weld(d, sc.ball(m, (0, -0.42, 0.10), (1.02, 0.62, 0.82)), 0.25)          # 嘴巴一圈
        d = sc.weld(d, sc.ball(m, (0.50, -0.50, 1.02), (0.44, 0.36, 0.38)), 0.14)        # 眼睛
        d = sc.weld(d, sc.ball(m, (0.17, -0.90, 0.70), (0.27, 0.17, 0.17)), 0.08)       # 鼻子：寬寬扁扁的
        d = sc.weld(d, sc.limb(m, (0, -0.86, 0.80), (0, -0.62, 1.22), 0.15, 0.10), 0.12)
        d = sc.weld(d, sc.chain(m, [(0.10, -0.66, 1.34), (0.42, -0.62, 1.56), (0.86, -0.32, 1.46), (1.02, -0.16, 1.24)], [0.13, 0.16, 0.13, 0.08], 0.05), 0.08)  # 眉毛
        for cx, cy, cz, r in curls:
            d = sc.weld(d, sc.ball(h, (cx, cy, cz), r), 0.10)
        hole = sc.ball(m, (0, -0.95, -0.02), (0.74, 0.95, 0.56))
        d = sc.cut(d, hole, 0.07)
        b = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        t = sc.limb(b, (0, 0.25, 0.9), (0, 0.15, 2.7), 0.98, 0.86)
        t = sc.weld(t, sc.limb(b, (0.52, 0.0, 0.2), (0.50, 0.12, 1.1), 0.42, 0.52), 0.25)
        t = sc.weld(t, sc.limb(b, (0.92, 0.0, 2.40), (1.06, -0.42, 1.72), 0.30, 0.25), 0.12)      # 兩隻前腳收在胸前
        t = sc.weld(t, sc.limb(b, (1.06, -0.42, 1.72), (0.44, -0.98, 1.94), 0.24, 0.20), 0.08)
        t = sc.weld(t, sc.ball(b, (0.36, -1.02, 1.98), (0.24, 0.22, 0.26)), 0.06)
        d = sc.weld(d, t, 0.22)
        return np.maximum(d, -p[:, 2] + 0.02)

    ho = np.array([c[:3] for c in curls])
    hr = np.array([c[3] for c in curls])

    def color(p, n):
        h = head(p)
        x = np.abs(h[:, 0])
        base = np.broadcast_to(coat(fur, LAYER), p.shape) * (0.78 + 0.26 * smooth(0.0, 3.5, p[:, 2]))[:, None]
        grain = 0.90 + 0.16 * kit.N0(p * 2.4, 1, 2)
        k = np.min(np.linalg.norm(h[:, None] - ho, axis=2) / hr, 1)
        hair = smooth(1.16, 1.04, k) * (h[:, 2] > -1.6)
        swirl = 0.78 + 0.30 * np.sin(np.min(np.linalg.norm(h[:, None] - ho - V(0, -0.3, 0), axis=2), 1) * 24)
        c = sc.blend(hair, base, coat(mane, LAYER) * swirl[:, None])
        front = h[:, 1] < -0.10
        e = np.sqrt((h[:, 0] / 0.74) ** 2 + ((h[:, 1] + 0.95) / 0.95) ** 2 + ((h[:, 2] + 0.02) / 0.56) ** 2)
        c = np.where(((e < 1.06) & (h[:, 1] > -1.3))[:, None], coat('#8f1f22', 'gloss'), c)
        nostril = smooth(0.09, 0.05, np.hypot(x - 0.17, h[:, 2] - 0.62)) * (h[:, 1] < -0.90)
        c = sc.blend(nostril, c, np.broadcast_to(coat('#3a2a20', LAYER), p.shape))
        brow = np.min([np.hypot(x - a, h[:, 2] - b) for a, b in ((0.10, 1.34), (0.26, 1.46), (0.42, 1.56), (0.64, 1.53), (0.86, 1.46), (1.02, 1.24))], 0)
        c = sc.blend(smooth(0.19, 0.14, brow) * front * (1 - hair), c, np.broadcast_to(coat(mane, LAYER), p.shape))
        # 肚子上一條一條的毛
        fold = smooth(0.60, 0.50, np.abs(p[:, 0])) * (p[:, 1] < -0.4) * (p[:, 2] < 1.55) * (p[:, 2] > 0.35) * (0.5 + 0.5 * np.sin(p[:, 2] * 17 + 3 * np.abs(p[:, 0])))
        c = c * (1 - 0.30 * fold)[:, None]
        # 縫裡面積了灰
        return c * grain[:, None] * (0.72 + 0.28 * smooth(-0.6, 0.2, n[:, 2]))[:, None]
    g = [sc.dye(sc.carve(fn, (-2.0, -1.75, -0.05), (2.0, 2.2, up + 2.5), step, LAYER), color)]
    q = rot(-tilt, 0)
    for s in (-1, 1):
        g.append(eyeball(V(s * 0.50, -0.60, 1.02) @ q.T + V(0, 0.05, up), V(s * 0.06, -1, 0.04) @ q.T, 0.33, '#fbf4e0', '#17130f', 0.52))
    # 牙齒、舌頭
    inv = lambda q: np.asarray(q, float) @ m3.T + V(0, 0.05, up)
    for s in (-1, 1):
        for i, (q, l, r) in enumerate((((s * 0.50, -0.80, 0.36), 0.34, 0.10), ((s * 0.22, -0.92, 0.44), 0.18, 0.09))):
            t = lathe([(0.0, 0.0), (r * 0.6, 0.45 * l), (r, l), (r * 0.9, l + 0.06)], 8, 'gloss', coat('#fff6e2', 'gloss'), 80).put((0, 0, -l))
            g.append(kit.Part(inv(t.p + q), t.f, t.n @ m3.T, t.uv, 'gloss', t.tint))
        t = lathe([(0.0, 0.32), (0.07, 0.16), (0.10, 0.0), (0.08, -0.06)], 8, 'gloss', coat('#fff6e2', 'gloss'), 80)
        if t.n[:, 2].mean() < 0:
            flip(t)
        g.append(kit.Part(inv(t.p + V(s * 0.46, -0.78, -0.46)), t.f, t.n @ m3.T, t.uv, 'gloss', t.tint))
    if cape:
        g.append(lion_cape(cape))
    if stand:
        g.append(box((-1.25, -1.15, -0.5), (1.25, 1.45, 0.06), 'stone', V(1.3, 1.2, 1.05), 0.06, seed=3))
    return join(g).on_vertices()


def lion_cape(color=RED):
    """風獅爺的披風：從肩膀披到腳跟，下襬有波浪（`sway`：越下面飄得越厲害）"""
    u, v = np.linspace(-1, 1, 25), np.linspace(0, 1, 9)
    ang = np.pi / 2 + u[None, :] * (1.45 + 0.25 * v[:, None])
    r = 1.05 + 0.75 * v[:, None] ** 0.8 + 0.10 * np.sin(u[None, :] * 11) * v[:, None]
    p = np.stack([np.cos(ang) * r, 0.12 + np.sin(ang) * r * 1.02, np.broadcast_to(2.95 - 2.55 * v[:, None], ang.shape)], -1)
    c = shell(p, lambda i, j: GOLD if i == 7 else color, 'cloth')
    if (c.n[:, 1]).mean() < 0:
        flip(c)
    c = both_sides(c, 0.8, 0.03)
    c.sway[:] = np.clip((2.95 - c.p[:, 2]) / 2.55, 0, 1) ** 1.3
    e = np.linspace(0, 2 * np.pi, 21)
    g = [c, tube(np.column_stack([np.cos(e) * 1.02, 0.14 + np.sin(e) * 0.98, 2.90 + 0 * e]), 0.10, 8, 'cloth', coat(GOLD, 'cloth'), caps=None), ball((0, -0.90, 2.78), 0.17, RED, 'gloss', 2)]
    return join(g).on_vertices()


def eyelid(fur='#c9b08a'):
    """風獅爺閉著的一隻眼睛：蓋住眼珠前面的半球，中心在原點、朝 -y；繞著 x 軸往上翻就張開了"""
    p, f = kit.ico(3)
    f = f[p[f].mean(1)[:, 1] < 0.12]
    g = kit.Part(p * 0.375, f, p.copy(), p[:, :2], LAYER, coat(fur, LAYER) * 0.86)
    # 下緣一排深色的睫毛
    a = np.linspace(np.pi * 1.12, np.pi * 1.88, 11)
    line = np.column_stack([np.cos(a) * 0.375, np.sin(a) * 0.375 * np.cos(0.55), -np.abs(np.sin(a)) * 0.375 * np.sin(0.55)])
    return join([g, tube(line, 0.032, 6, 'gloss', coat('#3a2a20', 'gloss'), caps='gloss')]).on_vertices()


def banner(color=RED, word='風', edge=GOLD):
    """令旗的旗面：旗桿在原點，往 +x 飄，`sway` 越外面飄得越厲害"""
    from taiwan_models import text
    L, H = 1.15, 0.78
    x, z = np.linspace(0, 1, 15), np.linspace(-0.5, 0.5, 7)
    X, Q = np.meshgrid(x, z)
    p = np.stack([0.04 + X * L, 0 * X, Q * H * (1 - 0.10 * X)], -1)
    f = surface(p, 'cloth')
    rim = ((X > 0.90) | (np.abs(Q) > 0.40)).ravel()
    f.tint = np.where(rim[:, None], coat(edge, 'cloth'), coat(color, 'cloth'))
    g = [both_sides(f, 0.85, 0.006)]
    for e in (-1, 1):
        t = text(word, 0.50, '#fff3d8', 0.004)
        g.append(t.turn(0 if e < 0 else np.pi).move(0.04 + L * 0.47, e * 0.010, -0.02))
    q = join(list(kit.flat(g))).on_vertices()
    q.sway[:] = np.clip((q.p[:, 0] - 0.04) / L, 0, 1)
    return q


def pole(high=3.0, top=GOLD):
    """旗桿"""
    return join([rod((0, 0, -2.5), (0, 0, high), 0.030, '#efe9da', 'gloss', 8), ball((0, 0, high + 0.05), 0.065, top, 'gloss', 1)]).on_vertices()


TILE_RED = '#b4533a'


def minnan(L=4.4, D=3.2, high=1.9, seed=0, lit=1.0, coarse=False):
    """閩南古厝：花崗石的牆腳、紅磚牆、兩頭翹起來的燕尾脊。正面朝 -y"""
    rng = np.random.default_rng(seed)
    a, b = L / 2, D / 2
    z = 0.62
    g = [box((-a - 0.04, -b - 0.04, -0.6), (a + 0.04, b + 0.04, z), 'stone', V(1.45, 1.36, 1.22), 0.02, seed=seed)]
    door = 0.46
    wall = [((-a, -b, z), (-door, b, high)), ((door, -b, z), (a, b, high)), ((-door, -b + 0.35, z), (door, b, high))]
    g += [box(p, q, 'brick', V(1.05, 0.98, 0.95), 0.0, seed=seed + i) for i, (p, q) in enumerate(wall)]
    # 門廊往裡面凹一格：石頭門框、紅木門、門聯
    g += [box((-door - 0.10, -b - 0.03, -0.1), (-door + 0.02, -b + 0.12, high), 'stone', V(1.6, 1.5, 1.35), 0.01), box((door - 0.02, -b - 0.03, -0.1), (door + 0.10, -b + 0.12, high), 'stone', V(1.6, 1.5, 1.35), 0.01)]
    g += [bricks([((-door, -b + 0.10, 0.0), (door, -b + 0.36, 0.12))], '#cfc4b2', 'plaster'), bricks([((-0.30, -b + 0.30, 0.12), (0.30, -b + 0.36, 1.45))], '#7a2a22'), bricks([((-0.012, -b + 0.285, 0.12), (0.012, -b + 0.30, 1.45))], INK)]
    g += [bricks([((s * 0.38 - 0.06, -b + 0.325, 0.45), (s * 0.38 + 0.06, -b + 0.345, 1.35)) for s in (-1, 1)], '#c8372b'), bricks([((-0.32, -b + 0.30, 1.50), (0.32, -b + 0.345, 1.68))], '#2b2420')]
    # 窗：石條窗，裡面透出燈光
    for x in (-(a + door) / 2, (a + door) / 2):
        w = 0.36
        g += [box((x - w - 0.09, -b - 0.035, 0.86), (x + w + 0.09, -b + 0.05, 1.50), 'stone', V(1.6, 1.5, 1.35), 0.01), quads([[(x - w, -b - 0.045, 0.94), (x + w, -b - 0.045, 0.94), (x + w, -b - 0.045, 1.42), (x - w, -b - 0.045, 1.42)]], '#ffb45a', 'glow')]
        g[-1].tint = g[-1].tint * (0.55 * lit * rng.uniform(0.7, 1.2))
        g.append(bricks([((x - w + 0.04 + i * 0.137, -b - 0.075, 0.94), (x - w + 0.085 + i * 0.137, -b - 0.045, 1.42)) for i in range(6)], '#cfc4b2', 'plaster'))
    top, up = town.gable(L, D, high, 26, over=0.22, eave=0.38, tint=TILE_RED, seed=seed, lift=0.10, curve=0.30, up=0.62, fascia='#e6dcc8', coarse=coarse)
    g.append(top)
    # 馬背：兩邊的山牆
    for s in (-1, 1):
        y = np.linspace(-b, b, 13)
        rim = np.column_stack([y, [max(float(up(q)), high) for q in y]])
        ring = np.vstack([rim, [(b, high - 0.02), (-b, high - 0.02)]])
        t = shapely.constrained_delaunay_triangles(Polygon(ring).buffer(0))
        q = np.vstack([np.array(shapely.geometry.polygon.orient(e).exterior.coords)[:3] for e in shapely.get_parts(t)])
        f = np.arange(len(q)).reshape(-1, 3)
        g.append(kit.Part(np.column_stack([np.full(len(q), s * a), q]), f if s > 0 else f[:, ::-1], np.tile(V(s, 0, 0), (len(q), 1)), q / kit.REPEAT['brick'], 'brick', V(1.05, 0.98, 0.95)))
        g.append(lathe([(0.0, 0.0), (0.20, 0.0), (0.20, 0.03), (0.0, 0.03)], 12, 'painted', coat('#e6dcc8'), 40).turn(np.pi / 2 * s, 1).put((s * (a + 0.0), 0, high + (float(up(0)) - high) * 0.5)))
    return join(list(kit.flat(g))).on_vertices()


def juguang():
    """莒光樓：方正的白色石臺上一座三層的宮殿式樓閣，黃綠色的瓦、紅柱子。正面朝 -y，高大約 8"""
    g = [box((-3.0, -2.6, -1.0), (3.0, 2.6, 1.3), 'stone', V(1.6, 1.52, 1.36), 0.03), bricks([((-3.12, -2.72, 1.3), (3.12, 2.72, 1.42))], '#e8e0cc', 'plaster')]
    g += [bricks([((-0.62, -2.63, -0.2), (0.62, -2.58, 1.05))], '#3a2a24'), bricks([((-0.74, -2.66, 1.02), (0.74, -2.58, 1.16))], '#cfc4b2', 'plaster')]
    z, a, b = 1.42, 2.3, 1.9
    for k in range(3):
        h = (1.55, 1.25, 1.10)[k]
        g.append(bricks([((-a, -b, z), (a, b, z + h))], '#f3ead6', 'plaster', ('z-', 'z+')))
        n = 5 - k
        for s, (p, q, o) in enumerate(((V(-a, -b, 0), V(a, -b, 0), V(0, -1, 0)), (V(a, -b, 0), V(a, b, 0), V(1, 0, 0)), (V(a, b, 0), V(-a, b, 0), V(0, 1, 0)), (V(-a, b, 0), V(-a, -b, 0), V(-1, 0, 0)))):
            for i in range(n + 1):
                c = p + (q - p) * i / n + o * 0.20
                g.append(lathe([(0.075, 0), (0.075, h)], 7, 'painted', coat('#b5382a'), 60).put(c + Z * z))
            for i in range(n):
                c, d = p + (q - p) * (i + 0.5) / n + o * 0.012, unit(q - p)
                w = np.linalg.norm(q - p) / n * 0.28
                e = [c - d * w + Z * (z + 0.30), c + d * w + Z * (z + 0.30), c + d * w + Z * (z + h - 0.35), c - d * w + Z * (z + h - 0.35)]
                t = quads([e], '#ffb45a', 'glow')
                t.tint = t.tint * 0.62
                g.append(t)
                g.append(bricks([(np.minimum(c, c + o * 0.02) - np.abs(d) * 0.015 + Z * (z + 0.30), np.maximum(c, c + o * 0.02) + np.abs(d) * 0.015 + Z * (z + h - 0.35))], '#7a2a22'))
        g += town_rail(a + 0.55, b + 0.55, z) if k else []
        z += h
        if k < 2:
            g.append(town.skirt(2 * a, 2 * b, z - 0.05, out=0.75, drop=0.34, tint=('#d9a53a', '#d9a53a')[k], seed=k, lift=0.26, coarse=True, fascia='#2f7d5a'))
        else:
            g.append(town.hipped(2 * a, 2 * b, z, 34, eave=0.70, tint='#d9a53a', seed=5, lift=0.34, coarse=True, fascia='#2f7d5a')[0])
        a, b = a * 0.72, b * 0.70
        z += 0.22 if k < 2 else 0
    for s in (-1, 1):
        g.append(town.lantern(0.20, seed=s + 2).put((s * 1.5, -2.8, 1.30)))
    return join(list(kit.flat(g))).on_vertices()


def town_rail(a, b, z, high=0.26):
    r = [V(-a, -b, z), V(a, -b, z), V(a, b, z), V(-a, b, z)]
    g = []
    for p, q in zip(r, r[1:] + r[:1]):
        g.append(rod(p + Z * high, q + Z * high, 0.03, '#e8e0cc', 'painted', 5))
        n = int(np.linalg.norm(q - p) / 0.4)
        g += [rod(p + (q - p) * i / n, p + (q - p) * i / n + Z * high, 0.02, '#e8e0cc', 'painted', 4) for i in range(n)]
    return g


def rails_beach(n=6, seed=0, every=1.25):
    """軌條砦：水泥墩上插著一根一根斜斜的鐵軌，沿著 x 排"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(n):
        x = (i - (n - 1) / 2) * every
        g.append(box((x - 0.20, -0.22, -0.5), (x + 0.20, 0.22, 0.10), 'stone', V(1.0, 0.98, 0.92), 0.03, seed=seed + i))
        t = rng.uniform(-0.06, 0.06)
        g.append(tube(np.array([(x, 0.10, 0.02), (x + t, -0.92, 0.98)]), 0.075, 6, 'clay', coat('#a8663c', 'clay'), caps='clay'))
    return join(g).on_vertices()


def sorghum(seed=0, high=1.25):
    """一叢高粱：綠葉子、頂上紅褐色的穗"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(4):
        x, y = rng.uniform(-0.28, 0.28, 2)
        h = high * rng.uniform(0.85, 1.1)
        lean = rng.uniform(-0.10, 0.10, 2)
        top = V(x + lean[0], y + lean[1], h)
        g.append(tube(np.array([(x, y, -0.05), top]), 0.016, 4, 'leaf', V(0.40, 0.50, 0.20), caps=None))
        for k in range(4):
            a = rng.uniform(0, 6.3)
            c = V(x, y, h * (0.25 + 0.17 * k)) + V(lean[0], lean[1], 0) * (0.25 + 0.17 * k)
            d = V(np.cos(a), np.sin(a), 0)
            n = V(-d[1], d[0], 0) * 0.030
            p = np.array([[c - n, c + n], [c + d * 0.22 + Z * 0.16 - n, c + d * 0.22 + Z * 0.16 + n], [c + d * 0.44 + Z * 0.02, c + d * 0.44 + Z * 0.02 + n * 0.1]])
            g.append(both_sides(up_side(surface(p, 'leaf', tint=V(0.42, 0.62, 0.22))), 0.8, 0.003))
        g.append(lathe([(0.02, 0.0), (0.062, 0.07), (0.066, 0.15), (0.0, 0.30)], 6, 'leaf', V(0.72, 0.26, 0.14), 80).put(top - Z * 0.04))
    return join(g).on_vertices()


# ── 馬祖 ──
GRANITE = V(2.2, 1.72, 1.20)


def qinbi(L=3.0, D=2.6, floors=2, seed=0):
    """芹壁的石頭屋：黃灰色的花崗岩砌的方盒子，小小的窗，紅瓦上壓著石頭。正面朝 -y"""
    rng = np.random.default_rng(seed)
    a, b, h = L / 2, D / 2, 1.05 * floors + 0.2
    g = [box((-a, -b, -1.2), (a, b, h), 'stone', GRANITE * rng.uniform(0.85, 1.08), 0.03, seed=seed)]
    for f in range(floors):
        for k, (o, x, wide) in enumerate((((-a, -b), (1, 0), L), ((a, -b), (0, 1), D), ((-a, b), (0, -1), D))):
            n = max(1, int(wide / 1.15))
            for i in range(n):
                door = f == 0 and k == 0 and i == n // 2
                u = (i + 0.5) / n * wide
                c = V(o[0] + x[0] * u, o[1] + x[1] * u, 1.05 * f + (0.40 if door else 0.58))
                d, nrm = V(x[0], x[1], 0), V(x[1], -x[0], 0)
                w, t = (0.24, 0.45) if door else (0.15, 0.20)
                on = rng.random() < 0.72
                fr = [(c - d * (w + 0.07) - Z * (t + 0.07), c + d * (w + 0.07) + nrm * 0.03 + Z * (t + 0.09))]
                g.append(bricks([(np.minimum(*fr[0]), np.maximum(*fr[0]))], '#cbb994', 'plaster'))
                e = [c - d * w - Z * t + nrm * 0.036, c + d * w - Z * t + nrm * 0.036, c + d * w + Z * t + nrm * 0.036, c - d * w + Z * t + nrm * 0.036]
                q = quads([e], '#ffb256' if on and not door else ('#5b3a26' if door else '#1c2a33'), 'glow' if on and not door else 'painted')
                if on and not door:
                    q.tint = q.tint * rng.uniform(0.5, 0.95)
                    g.append(bricks([(np.minimum(c - d * 0.012 - Z * t + nrm * 0.03, c + d * 0.012 + Z * t + nrm * 0.05), np.maximum(c - d * 0.012 - Z * t + nrm * 0.03, c + d * 0.012 + Z * t + nrm * 0.05))], '#5b4636'))
                g.append(q)
    roof, up = town.gable(L, D, h, 20, over=0.10, eave=0.12, tint='#a8553c' if seed % 3 else '#6b6e70', seed=seed, lift=0.0, curve=0.1, up=0.04, fascia='#8a7a62', coarse=True)
    g.append(roof)
    for s in (-1, 1):
        y = np.linspace(-b, b, 9)
        ring = np.column_stack([np.r_[y, b, -b], np.r_[[max(float(up(q)), h) for q in y], h - 0.02, h - 0.02]])
        t = shapely.get_parts(shapely.constrained_delaunay_triangles(Polygon(ring).buffer(0)))
        q = np.vstack([np.array(shapely.geometry.polygon.orient(e).exterior.coords)[:3] for e in t])
        f = np.arange(len(q)).reshape(-1, 3)
        g.append(kit.Part(np.column_stack([np.full(len(q), s * a), q]), f if s > 0 else f[:, ::-1], np.tile(V(s, 0, 0), (len(q), 1)), q / kit.REPEAT['stone'], 'stone', GRANITE))
    for i in range(8):
        x, y = rng.uniform(-a * 0.75, a * 0.75), rng.choice([-1, 1]) * rng.uniform(0.3, b * 0.8)
        z = h + (b - abs(y)) * np.tan(np.radians(20)) + 0.10
        g.append(kit.rock((0.09, 0.07, 0.05), seed * 9 + i, 0, 5, tint=GRANITE * 0.8, snow=0).put((x, y, min(z, h + 0.62))))
    return join(list(kit.flat(g))).on_vertices()


def _walk(path):
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    return s, lambda q, v: np.stack([np.interp(q, s, v[:, i]) for i in range(3)], -1)


def squid(L=5.2, seed=0, bulbs=9):
    """小管船：兩排集魚燈掛在架子上，亮得整片海都是。船頭朝 +x、水線在 z = 0"""
    t = np.linspace(0, 1, 13)
    w = 0.62 * np.interp(t, [0, 0.05, 0.2, 0.7, 0.9, 1], [0.78, 0.95, 1, 0.95, 0.5, 0.04])
    x = (t - 0.5) * L
    top = 0.50 + 0.42 * smooth(0.6, 1.0, t)
    P = lambda s, k, z: np.stack([x + np.where(t > 0.8, (t - 0.8) * 1.2 * z, 0), s * w * k, z], -1)
    rows = np.stack([P(-1, 0.6, np.full(13, -0.4)), P(-1, 0.88, np.full(13, 0.0)), P(-1, 1.0, top - 0.14), P(-1, 1.02, top), P(1, 1.02, top), P(1, 1.0, top - 0.14), P(1, 0.88, np.full(13, 0.0)), P(1, 0.6, np.full(13, -0.4))], 1)
    main = ('#2f6fa8', '#3f8a5a', '#c8372b')[seed % 3]
    g = [shell(rows, lambda i, j: {0: '#a83a2c', 1: WHITE, 2: main, 3: None, 4: main, 5: WHITE, 6: '#a83a2c'}[j], 'gloss')]
    if (g[0].n * (g[0].p * [0, 1, 0])).sum() < 0:
        flip(g[0])
    g.append(up_side(surface(np.stack([rows[:, 2] + Z * 0.02, rows[:, 5] + Z * 0.02], 1), 'wood', tint=V(0.9, 0.85, 0.75))))
    g += [box((-0.30 * L, -0.42, 0.45), (-0.06 * L, 0.42, 1.30), 'gloss', coat(WHITE, 'gloss'), 0.03), box((-0.32 * L, -0.50, 1.30), (-0.03 * L, 0.50, 1.38), 'gloss', coat(main, 'gloss'), 0.02)]
    e = quads([[(-0.06 * L + 0.005, -0.34, 0.92), (-0.06 * L + 0.005, 0.34, 0.92), (-0.06 * L + 0.005, 0.34, 1.20), (-0.06 * L + 0.005, -0.34, 1.20)]], '#ffcf7a', 'glow')
    e.tint = e.tint * 0.8
    g.append(e)
    for s in (-1, 1):
        g += [rod((-0.34 * L, s * 0.56, 1.72), (0.36 * L, s * 0.44, 1.80), 0.02, '#8f979b'), rod((-0.34 * L, s * 0.55, 0.45), (-0.34 * L, s * 0.56, 1.74), 0.022, '#8f979b'), rod((0.34 * L, s * 0.26, 0.75), (0.36 * L, s * 0.44, 1.80), 0.022, '#8f979b')]
        for i in range(bulbs):
            q = (i + 0.5) / bulbs
            c = V(-0.34 * L + 0.70 * L * q, s * (0.56 - 0.12 * q), 1.60 + 0.08 * q)
            b = ball(c, 0.082, '#fff3c8', 'glow', 1)
            b.tint = np.tile(V(1.0, 0.94, 0.72) * 3.2, (len(b.p), 1))
            g += [b, bricks([(c + V(-0.03, -0.03, 0.06), c + V(0.03, 0.03, 0.14))], '#4a4f55')]
    return join(g).on_vertices()


# ── 澎湖 ──
NEON = ('#ff3b3b', '#ff8a2a', '#ffd92e', '#4be06a', '#35c4ff', '#5a6cff', '#c45bff')


def rainbow(y0, y1, half=2.35, high=8.2, base=0.0, seed=0):
    """西瀛虹橋的拱：兩道白色的鋼拱，外側是七條彩虹色的霓虹燈，中間用吊索吊著橋面。沿著 y"""
    t = np.linspace(0, 1, 61)
    y = y0 + (y1 - y0) * t
    z = base + high * (1 - (2 * t - 1) ** 2)
    g = []
    for s in (-1, 1):
        lean = 0.55 * np.sin(np.pi * t)
        c = np.column_stack([s * (half + 0.25 - lean), y, z])
        g.append(tube(c, 0.20, 9, 'gloss', coat('#eef1f3', 'gloss'), caps='gloss', up=(1, 0, 0)))
        d = unit(np.gradient(c, axis=0))
        out = unit(np.cross(d, V(s, 0, 0)))
        out = out * np.sign(out[:, 2:3] + 1e-9)
        for i, col in enumerate(NEON):
            a = np.radians(-10 + 27 * i)
            q = c + (V(s, 0, 0) * np.cos(a) + out * np.sin(a)) * 0.235
            n = tube(q, 0.028, 5, 'glow', hexa(col) * 2.1, caps=None, up=(1, 0, 0))
            g.append(n)
    for i in range(4, 57, 4):          # 橫樑
        if z[i] - base > 5.2:
            g.append(rod((-(half + 0.25 - 0.55 * np.sin(np.pi * t[i])), y[i], z[i]), (half + 0.25 - 0.55 * np.sin(np.pi * t[i]), y[i], z[i]), 0.07, '#eef1f3', 'gloss', 7))
    return join(g).on_vertices()


def buoy(color=RED, s=1.0, lamp=True):
    """浮標，頂上有一盞燈"""
    g = [lathe([(0.0, -0.35), (0.34, -0.20), (0.40, 0.06), (0.30, 0.22), (0.10, 0.62), (0.0, 0.62)], 12, 'gloss', coat(color, 'gloss'), 50), lathe([(0.405, 0.0), (0.385, 0.10)], 12, 'gloss', coat(WHITE, 'gloss'), 80)]
    if lamp:
        b = ball((0, 0, 0.70), 0.085, '#fff3c8', 'glow', 1)
        b.tint = np.tile((V(1.0, 0.25, 0.12) if color == RED else V(0.25, 1.0, 0.45)) * 2.6, (len(b.p), 1))
        g.append(b)
    return join(g).scale(s).on_vertices()


def bulbs(a, b, n=9, sag=0.55, colors=('#ffd38a',), r=0.055, power=2.2):
    """一串小燈泡"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.linspace(0, 1, 15)
    p = a + (b - a) * t[:, None] - Z * (sag * 4 * t * (1 - t))[:, None]
    g = [tube(p, 0.010, 4, 'painted', coat(INK), caps=None)]
    for i in range(n):
        q = (i + 0.5) / n
        c = a + (b - a) * q - Z * (sag * 4 * q * (1 - q) + 0.07)
        e = ball(c, r, '#ffffff', 'glow', 1)
        e.tint = np.broadcast_to(hexa(colors[i % len(colors)]) * power, e.p.shape).copy()
        g.append(e)
    return join(g).on_vertices()


def barge(seed=0):
    """放煙火的平臺船：甲板上一排一排的砲筒"""
    g = [box((-2.2, -1.3, -0.4), (2.2, 1.3, 0.34), 'gloss', coat('#2b3a4a', 'gloss'), 0.05), box((-2.25, -1.35, 0.30), (2.25, 1.35, 0.40), 'wood', V(0.8, 0.72, 0.6), 0.02)]
    for i in range(6):
        for j in range(3):
            g.append(drum((-1.7 + i * 0.68, -0.8 + j * 0.8, 0.38), 0.16, 0.62, ('#c8372b', '#e9b83a', '#2f6fa8')[(i + j) % 3], 'gloss', 9))
    return join(g).on_vertices()


# ── 10 奎壁山 ──
BASALT = V(0.66, 0.62, 0.62)


def columns(at, top, r=0.22, foot=-1.2, seed=0, tint=BASALT, rust=0.7):
    """玄武岩柱：一根一根六角形的石柱擠在一起。`at`：每一根的位置（用 `comb` 排），`top`、`foot`：頂和底多高（一個數，或一根一個）"""
    rng = np.random.default_rng(seed)
    at = np.asarray(at, float)
    k = len(at)
    top, foot = np.broadcast_to(np.asarray(top, float), (k,)), np.broadcast_to(np.asarray(foot, float), (k,))
    a = np.arange(6) * np.pi / 3 + np.pi / 6
    ring = np.column_stack([np.cos(a), np.sin(a)])
    tilt = rng.normal(0, 0.10, (k, 2))
    P = []
    for z, q in ((foot, 0.985), (top - 0.05, 0.985), (top, 0.84)):
        xy = at[:, None] + ring[None] * r * q
        P.append(np.dstack([xy, z[:, None] + ((ring[None] * r * q) @ tilt[:, :, None])[..., 0] * (z is not foot)]))
    p = np.stack(P, 1).reshape(-1, 3)                     # 一根 18 點
    f = [(j, (j + 1) % 6, 6 + (j + 1) % 6, 6 + j) for j in range(6)] + [(6 + j, 6 + (j + 1) % 6, 12 + (j + 1) % 6, 12 + j) for j in range(6)]
    cap = [(12, 13, 14, 15), (12, 15, 16, 17)]
    f = (np.array(f + cap)[None] + np.arange(k)[:, None, None] * 18).reshape(-1, 4)
    g = mesh(p, f, 'stone', 30, 1.0)
    _, who = cKDTree(at).query(g.p[:, :2])
    c = np.asarray(tint, float) * rng.uniform(0.72, 1.22, k)[who][:, None]
    # 頂上風化成紅褐色，靠近海水的地方是深色的
    worn = smooth(0.4, 0.9, g.n[:, 2]) * rust * rng.uniform(0.5, 1.0, k)[who]
    c = c * (1 - worn[:, None]) + V(1.30, 0.86, 0.62) * worn[:, None]
    g.tint = c * (0.55 + 0.45 * smooth(0.0, 0.45, g.p[:, 2]))[:, None]
    return g.on_vertices()


def comb(shape, r=0.22):
    """蜂巢排列：在 `shape` 裡面（整根都要在裡面）的位置"""
    d = r * np.sqrt(3)
    x0, y0, x1, y1 = shape.bounds
    q = [(x0 + (i + 0.5 * (j % 2)) * d, y0 + j * d * np.sqrt(3) / 2) for j in range(int((y1 - y0) / (d * 0.866)) + 2) for i in range(int((x1 - x0) / d) + 2)]
    q = np.array(q)
    return q[shapely.contains_xy(shape.buffer(-r * 0.86), q[:, 0], q[:, 1])]


def urchin(r=0.10, seed=0):
    """海膽"""
    rng = np.random.default_rng(seed)
    g = [ball((0, 0, r * 0.45), r * 0.55, '#2a2230', 'gloss', 1)]
    n = 34
    z = 1 - 1.15 * (np.arange(n) + 0.5) / n
    a = np.arange(n) * 2.399963
    d = np.column_stack([np.cos(a) * np.sqrt(np.maximum(1 - z * z, 0)), np.sin(a) * np.sqrt(np.maximum(1 - z * z, 0)), z])
    for e in d:
        g.append(tube(np.array([V(0, 0, r * 0.45) + e * r * 0.4, V(0, 0, r * 0.45) + e * r * rng.uniform(0.95, 1.25)]), np.array([0.008, 0.002]), 3, 'gloss', hexa('#3a2c44'), caps=None))
    return join(g).on_vertices()


def weed(seed=0, long=0.5, tint='#6f7a2a'):
    """退潮以後軟趴趴躺在石頭上的海草"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(9):
        a = rng.uniform(0, 2 * np.pi)
        t = np.linspace(0, 1, 7)
        l = long * rng.uniform(0.6, 1.1)
        bend = rng.uniform(-1.2, 1.2)
        x, y = np.cumsum(np.cos(a + bend * t)) / 7 * l, np.cumsum(np.sin(a + bend * t)) / 7 * l
        z = 0.012 + 0.05 * np.sin(np.pi * t) * rng.uniform(0.3, 1.0) + 0.004 * i
        c = np.column_stack([x, y, z])
        s = np.column_stack([-np.sin(a + bend * t), np.cos(a + bend * t), 0 * t]) * (0.035 * np.sin(np.pi * np.clip(t * 0.9 + 0.08, 0, 1)) ** 0.6 * (1 + 0.25 * np.sin(t * 22)))[:, None]
        g.append(both_sides(up_side(surface(np.stack([c - s, c + s], 1), 'gloss', tint=hexa(tint) * rng.uniform(0.6, 1.3))), 0.7))
    return join(g).on_vertices()


def float_lamp(high=2.1, seed=0, color=('#ffcf7a', '#7fd8ff')[0]):
    """插在海裡的竹竿，頂上用漁網包著一顆玻璃浮球當燈"""
    rng = np.random.default_rng(seed)
    lean = rng.normal(0, 0.03, 2)
    top = V(lean[0] * high, lean[1] * high, high)
    g = [tube(np.array([(0, 0, -2.0), top * [0.5, 0.5, 0.5], top]), 0.032, 7, 'wood', coat('#b9a26a', 'wood'), caps='wood', bulge=0.1, seed=seed)]
    g.append(tube(np.array([top - Z * 0.05, top + V(0.10, 0, 0.10), top + V(0.24, 0, 0.06)]), 0.018, 5, 'wood', coat('#8a6a4a', 'wood')))
    c = top + V(0.24, 0, -0.18)
    b = ball(c, 0.15, '#ffffff', 'glow', 2)
    b.tint = np.broadcast_to(hexa(color) * 1.35, b.p.shape).copy()
    g.append(b)
    for q in range(4):                      # 網子
        a = np.linspace(0, 2 * np.pi, 15)
        w = np.column_stack([np.cos(a) * 0.156, 0 * a, np.sin(a) * 0.156]) @ rot(q * np.pi / 4).T
        g.append(tube(c + w, 0.007, 3, 'cloth', coat('#5a4a36', 'cloth'), caps=None))
    g.append(tube(np.array([c + Z * 0.15, top + V(0.24, 0, 0.06)]), 0.008, 4, 'cloth', coat('#5a4a36', 'cloth'), caps=None))
    return join(g).on_vertices(), c


def tide_board():
    """潮汐時刻表：木架子上一塊藍色的板子，畫著一條潮水的曲線。朝 -y"""
    g = [rod((s * 0.82, 0.04, -0.5), (s * 0.82, 0.04, 1.62), 0.045, '#8a6a4a', 'wood', 7) for s in (-1, 1)]
    g += [bricks([((-0.92, -0.02, 0.62), (0.92, 0.03, 1.56))], '#1f5a86', 'gloss'), bricks([((-0.96, -0.035, 1.54), (0.96, 0.05, 1.61)), ((-0.96, -0.035, 0.58), (0.96, 0.05, 0.64))], '#e9e2cf', 'painted')]
    from taiwan_models import text
    g.append(text('潮汐時刻', 0.19, WHITE).move(0, -0.03, 1.39))
    x = np.linspace(-0.80, 0.80, 40)
    y = lambda q: 0.98 + 0.17 * np.cos(q * 5.2)
    sea = Polygon([*zip(x, y(x)), (0.80, 0.68), (-0.80, 0.68)])
    g.append(kit.plate(sea, -0.026, -0.02, 'gloss', coat('#5cc3dc', 'gloss')))
    g.append(kit.plate(LineString(np.column_stack([x, y(x)])).buffer(0.014), -0.032, -0.02, 'gloss', coat(WHITE, 'gloss')))
    for q, t, up in ((-0.60, '乾潮', 1), (0.0, '滿潮', -1), (0.60, '乾潮', 1)):
        g.append(kit.plate(Point(q, y(q)).buffer(0.032), -0.036, -0.02, 'gloss', coat(RED, 'gloss')))
        g.append(text(t, 0.095, WHITE).move(q, -0.03, float(y(q)) + (0.11 if up < 0 else -0.13)))
    return join(list(kit.flat(g))).on_vertices()


def cactus(seed=0, s=1.0):
    """澎湖的仙人掌：一片一片疊上去，頂上結紫紅色的果子"""
    rng = np.random.default_rng(seed)
    g = []

    def leaf(at, way, face, r, k):
        way, face = unit(way), unit(face - way * (face @ way))
        side = np.cross(way, face)
        a, t = np.linspace(0, 2 * np.pi, 13)[:-1], (0.0, 0.55, 0.88, 1.0)
        rows = []
        for q, h in ((-1.0, 0.0), (-0.75, 0.62), (0.0, 1.0), (0.75, 0.62), (1.0, 0.0)):
            rows.append(np.array([at + way * r * (1.05 + np.sin(e) * 1.05 * (h if h else 0.02)) + side * np.cos(e) * r * 0.78 * (h if h else 0.02) + face * q * r * 0.17 for e in a]))
        p = np.array(rows)
        p = np.concatenate([p, p[:, :1]], 1)
        f = surface(p, 'gloss', tint=hexa('#6f9a4e') * rng.uniform(0.75, 1.15))
        if ((f.p - (at + way * r)) * f.n).sum() < 0:
            flip(f)
        g.append(f)
        if k:
            for j in range(2 if k > 1 else int(rng.integers(1, 3))):
                e = rng.uniform(0.5, 1.15) * (1 if j else -1) + rng.normal(0, 0.2)
                d = way * np.cos(e) + side * np.sin(e)
                leaf(at + way * r * 1.05 + d * r * 0.85, d + Z * 0.25, face + rng.normal(0, 0.45, 3), r * rng.uniform(0.74, 0.92), k - 1)
        else:
            for j in range(int(rng.integers(1, 4))):
                e = rng.uniform(-0.8, 0.8)
                d = way * np.cos(e) + side * np.sin(e)
                g.append(ball(at + way * r * 1.05 + d * r * 1.10, 0.042, ('#b8285a', '#d8407a')[j % 2], 'gloss', 1))
    for i in range(3):
        a = i * 2.1 + seed
        leaf(V(np.cos(a) * 0.12, np.sin(a) * 0.12, -0.05), V(np.cos(a) * 0.35, np.sin(a) * 0.35, 1.0), V(-np.sin(a), np.cos(a), 0.1), 0.20, 2)
    return join(g).scale(s).on_vertices()


def coral_wall(line, seed=0, high=0.62):
    """菜宅的矮牆：咾咕石一塊一塊疊起來，擋住東北季風。`line`：牆腳的點"""
    rng = np.random.default_rng(seed)
    s, at = _walk(np.asarray(line, float))
    g = []
    for q in np.arange(0.15, s[-1], 0.30):
        p = at(np.array([q]), np.asarray(line, float))[0]
        for j in range(3):
            r = rng.uniform(0.17, 0.24)
            o = rng.normal(0, 0.05 - 0.012 * j, 2)
            g.append(kit.rock((r, r * 0.8, r * 0.72), int(rng.integers(60)), 1, 7, tint=V(1.75, 1.62, 1.42) * rng.uniform(0.75, 1.1), snow=0).put((p[0] + o[0], p[1] + o[1], p[2] + high * (0.12 + 0.36 * j)), rng.uniform(0, 6)))
    return join(g).on_vertices()


def skiff(color='#2f6fa8', seed=0):
    """拉上沙灘的澎湖舢舨：船頭朝 +x，船底在 z = 0；船頭漆著兩隻眼睛"""
    t = np.linspace(0, 1, 15)
    L = 3.6
    x = (t - 0.5) * L
    wide = 0.62 * np.sin(np.pi * np.clip(0.18 + 0.80 * t, 0, 1)) ** 0.62
    top = 0.62 + 0.30 * smooth(0.62, 1.0, t) ** 1.4 + 0.06 * smooth(0.25, 0.0, t)
    keel = 0.02 + 0.40 * smooth(0.70, 1.0, t) ** 2
    s = np.array([0.0, 0.35, 0.70, 0.9, 1.0])
    out = lambda e, inset=0.0: np.stack([np.column_stack([x, e * np.maximum(wide - inset, 0.0) * q**0.55, keel + inset + (top - keel - inset) * q]) for q in s])
    cols = lambda i, j: (coat('#7a2f28', 'gloss'), coat(color, 'gloss'), coat(color, 'gloss'), coat(WHITE, 'gloss'))[i]
    g = []
    for e in (-1, 1):
        for inset, sign in ((0.0, 1), (0.05, -1)):
            f = surface(out(e, inset), 'gloss')
            want = np.sign((f.n[:, 1] * e).sum()) * sign
            if want < 0:
                flip(f)
            r = np.repeat(np.arange(5), 15)
            f.tint = np.array([coat('#7a2f28', 'gloss') if q < 1 else coat(color, 'gloss') if q < 3 else coat(WHITE, 'gloss') for q in r]) if sign > 0 else np.tile(coat('#d8c6a2', 'gloss'), (75, 1))
            g.append(f)
        rim = np.column_stack([x, e * (wide - 0.02), top + 0.01])
        g.append(tube(rim, 0.030, 6, 'gloss', coat('#c8372b', 'gloss')))
        k = 12
        g.append(eyeball(V(x[k], e * (wide[k] * 0.93), top[k] - 0.17), V(0.15, e, 0.10), 0.075))
    for q in (3, 6, 9):
        g.append(box((x[q] - 0.10, -wide[q] + 0.04, 0.40), (x[q] + 0.10, wide[q] - 0.04, 0.45), 'wood', coat('#c9a477', 'wood'), 0.01))
    return join(g).on_vertices()


# ── 11 綠島的海底 ──
def grotto(ring, low, top, seed=0):
    """潟湖的岩壁：從海底一直到水面，上面長滿一塊一塊粉紅、紫色、黃色的珊瑚。`ring`：牆腳（逆時針、局部座標），只往外凹凸"""
    n = len(ring)
    c = ring.mean(0)
    way = unit(np.roll(ring, -1, 0) - np.roll(ring, 1, 0))
    out = np.column_stack([way[:, 1], -way[:, 0]])
    zs = np.linspace(0, 1, 12)
    rows = []
    for k in zs:
        z = low - 0.35 + (top - low + 0.35) * k
        q = np.column_stack([ring, np.full(n, z)])
        b = 0.30 * (kit.N0(q * [1, 1, 1.3] + seed, 0.55, 3) + 0.55) + 0.55 * np.sin(np.pi * k) ** 2 * (0.5 + kit.N0(q * [1, 1, 0.3] + 9 + seed, 0.22, 2)) + 0.9 * smooth(0.86, 1.0, k)
        q[:, :2] += out * np.maximum(b, 0.0)[:, None]
        rows.append(q)
    for far, z in ((0.30, 0.20), (0.75, 0.30), (1.35, 0.24), (2.0, 0.02), (2.8, -0.55)):
        q = rows[11].copy()
        q[:, :2] += out * (far * (1 + 0.35 * kit.N0(np.column_stack([ring, 0 * ring[:, 0]]) + 70 + seed, 0.35, 2)))[:, None]
        q[:, 2] = top + z + (0.30 * kit.N0(q + 50 + seed, 0.8, 3) if far < 2.5 else 0)
        rows.append(q)
    p = np.array(rows)
    p = np.concatenate([p, p[:, :1]], 1)
    g = surface(p, 'cliff', tint=1.0)
    if ((g.p[: 8 * (n + 1), :2] - c) * g.n[: 8 * (n + 1), :2]).sum() > 0:
        flip(g)
    a, b = kit.N0(g.p + 3, 0.55, 3), kit.N0(g.p + 40, 0.8, 3)
    col = np.tile(V(1.15, 1.02, 0.86), (len(g.p), 1))
    for k, t in ((smooth(0.12, 0.30, a), V(1.70, 0.72, 0.86)), (smooth(0.14, 0.32, b), V(0.95, 0.72, 1.45)), (smooth(0.14, 0.30, -a), V(1.65, 1.25, 0.45)), (smooth(0.18, 0.34, -b), V(0.55, 1.15, 0.95))):
        k = k * smooth(top + 0.15, top - 0.25, g.p[:, 2])
        col = col * (1 - 0.75 * k[:, None]) + t * 0.75 * k[:, None]
    g.tint = col * (1 + 0.35 * smooth(top + 0.05, top + 0.3, g.p[:, 2]))[:, None]
    return g.on_vertices()


def reef(u0, u1, high, seed=0, deep=0.62):
    """一段珊瑚礁：跨在路上的矮牆，沿著 x。上面長滿珊瑚"""
    rng = np.random.default_rng(seed)
    L = u1 - u0

    def fn(p):
        d = sc.block(p, ((u0 + u1) / 2, 0, high / 2 - 0.3), (L / 2 + 0.06, deep * (0.88 - 0.38 * 0.5) + 0.06, high / 2 + 0.3), 0.26)
        lean = 0.30 * smooth(0, high, p[:, 2])
        d = d + lean * 0.55
        return d - 0.14 * kit.N0(p + seed * 5, 1.1, 3) - 0.05 * kit.N0(p * 2.7 + seed, 1.2, 2)
    g = sc.carve(fn, (u0 - 0.5, -1.2, -0.4), (u1 + 0.5, 1.2, high + 0.5), 0.13, 'cliff', V(1.2, 1.02, 0.86), 60)
    a, b = kit.N0(g.p + 3 + seed, 0.9, 3), kit.N0(g.p + 40, 1.2, 3)
    for k, t in ((smooth(0.10, 0.28, a), V(1.75, 0.66, 0.80)), (smooth(0.12, 0.30, b), V(0.90, 0.66, 1.50)), (smooth(0.12, 0.28, -a), V(1.75, 1.30, 0.42))):
        g.tint = g.tint * (1 - 0.7 * k[:, None]) + t * 0.7 * k[:, None]
    parts = [g.on_vertices()]
    for i in range(int(L * 2.6)):
        x, y = rng.uniform(u0 + 0.2, u1 - 0.2), rng.uniform(-0.26, 0.26)
        k = rng.integers(4)
        q = (table_coral, tube_sponge, None, brain)[k]
        c = ('#e0584a', '#e8a13a', '#c85aa0', '#8a6ad0', '#5fb8a0')[int(rng.integers(5))]
        e = q(int(rng.integers(30)), rng.uniform(0.20, 0.34), c) if q else branch(int(rng.integers(30)), rng.uniform(0.42, 0.75), c)
        parts.append(e.put((x, y, high - 0.10), rng.uniform(0, 6)))
    return join(parts).on_vertices()


def branch(seed=0, s=0.6, tint='#e0584a'):
    """鹿角珊瑚：一叢往上分叉的枝，頂端顏色淡"""
    rng = np.random.default_rng(seed)
    g = []

    def grow(p, d, r, k):
        e = p + d * s * rng.uniform(0.26, 0.40)
        g.append(tube(np.array([p, (p + e) / 2 + rng.normal(0, 0.02, 3) * s, e]), np.array([r, r * 0.88, r * (0.76 if k else 0.45)]), 6, 'clay', hexa(tint), caps='clay'))
        if k:
            for _ in range(3 if k > 1 else 2):
                grow(e, unit(d + rng.normal(0, 0.48, 3) + Z * 0.45), r * 0.78, k - 1)
    for i in range(3):
        a = i * 2.1 + rng.uniform(0, 1)
        grow(V(np.cos(a) * 0.07 * s, np.sin(a) * 0.07 * s, -0.04), unit(V(np.cos(a) * 0.55, np.sin(a) * 0.55, 1)), 0.075 * s, 2)
    q = join(g)
    k = smooth(0.25 * s, 0.95 * s, q.p[:, 2])[:, None]
    q.tint = q.tint * (0.75 + 0.35 * k) * (1 - 0.55 * k) + V(1.0, 0.92, 0.82) * 0.55 * k
    return q.on_vertices()


def brain(seed=0, s=0.35, tint='#c9a23a'):
    """腦珊瑚：圓圓的一顆，表面彎彎曲曲的溝"""
    p, f = kit.ico(3)
    p = p[:, :3] * [1.0, 0.92, 0.72]
    k = np.sin(26 * (kit.N0(p + seed * 2.3, 1.1, 3) + 0.4 * kit.N0(p * 2 + seed, 1.2, 2)))
    g = kit.Part(p * (1 + 0.022 * k)[:, None] * s, f, unit(p / [1.0, 0.92, 0.72]), p[:, :2] * 2, 'clay', hexa(tint))
    g.tint = g.tint * (0.62 + 0.55 * smooth(-0.4, 0.7, k))[:, None]
    return g.on_vertices()


def table_coral(seed=0, s=0.4, tint='#8a6ad0'):
    """桌形珊瑚：一根矮柱子上一片平平的大盤子"""
    rng = np.random.default_rng(seed)
    a = np.linspace(0, 2 * np.pi, 25)
    w = 1 + 0.12 * np.sin(a * 3 + seed) + 0.07 * np.sin(a * 7 + seed * 2)
    rows = [(0.16, 0.0), (0.12, 0.45), (0.70, 0.62), (1.0, 0.70), (1.0, 0.76), (0.60, 0.74), (0.0, 0.70)]
    p = np.array([np.column_stack([np.cos(a) * r * (w if r > 0.5 else 1) * s, np.sin(a) * r * (w if r > 0.5 else 1) * s, np.full(25, z * s) + (0.05 * s * np.sin(a * 5 + seed) if r > 0.5 else 0)]) for r, z in rows])
    g = surface(p, 'clay', tint=hexa(tint) * rng.uniform(0.85, 1.15))
    if (g.n[-60:, 2]).sum() < 0:
        flip(g)
    g.tint = g.tint * (0.55 + 0.65 * smooth(0.55, 1.0, np.hypot(g.p[:, 0], g.p[:, 1]) / s))[:, None]
    return g.on_vertices()


def tube_sponge(seed=0, s=0.4, tint='#e8b23a'):
    """管狀海綿：幾根開口朝上的管子"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(5):
        a, r = i * 1.257 + rng.uniform(0, 0.6), 0.16 * s * (i > 0) * 2
        h, w = s * rng.uniform(0.9, 1.9), s * rng.uniform(0.13, 0.19)
        q = lathe([(w * 0.75, -0.05), (w * 0.85, h * 0.4), (w, h * 0.92), (w * 0.92, h), (w * 0.62, h * 0.97), (w * 0.5, h * 0.72), (0.0, h * 0.70)], 10, 'clay', hexa(tint) * rng.uniform(0.8, 1.2), 70, up=None)
        if (q.n[:, 0] * q.p[:, 0] + q.n[:, 1] * q.p[:, 1])[:20].sum() < 0:
            flip(q)
        q.tint = q.tint * (0.55 + 0.6 * smooth(0.0, h, q.p[:, 2]))[:, None]
        g.append(q.turn(rng.normal(0, 0.16), 0).turn(rng.normal(0, 0.16), 1).put((np.cos(a) * r, np.sin(a) * r, 0)))
    return join(g).on_vertices()


def sea_fan(seed=0, s=1.0, tint='#b8408a'):
    """海扇：一整片細細的枝，站在 x-z 平面上"""
    rng = np.random.default_rng(seed)
    g = []

    def grow(p, a, r, k, l):
        d = V(np.sin(a), 0, np.cos(a))
        e = p + d * l
        e[1] += rng.normal(0, 0.015)
        t = tube(np.array([p, e]), np.array([r, r * 0.82]), 4, 'clay', hexa(tint) * rng.uniform(0.85, 1.15), caps=None)
        t.sway[:] = np.clip(t.p[:, 2] / (1.2 * s), 0, 1) * 0.5
        g.append(t)
        if k:
            for o in (-0.42, 0.10, 0.48)[: 3 if k > 3 else 2]:
                grow(e, a + o + rng.normal(0, 0.10), r * 0.78, k - 1, l * rng.uniform(0.74, 0.92))
    grow(V(0, 0, -0.05), 0.0, 0.030 * s, 5, 0.27 * s)
    return join(g).on_vertices()


def anemone(seed=0, s=0.45, tint='#d8b08a', tip='#e86aa8'):
    """海葵：一圈一圈軟軟的觸手"""
    rng = np.random.default_rng(seed)
    g = [lathe([(0.42 * s, -0.05), (0.40 * s, 0.22 * s), (0.30 * s, 0.32 * s), (0, 0.34 * s)], 14, 'clay', hexa('#a0567a'), 60)]
    for i in range(34):
        r = 0.42 * s * np.sqrt((i + 0.5) / 34)
        a = i * 2.399963
        lean = 0.25 + 1.1 * r / (0.42 * s)
        t = np.linspace(0, 1, 5)
        d = np.column_stack([np.cos(a) * np.sin(lean * t), np.sin(a) * np.sin(lean * t), np.cos(lean * t)])
        c = V(np.cos(a) * r, np.sin(a) * r, 0.26 * s) + np.cumsum(d, 0) * s * 0.16 * rng.uniform(0.8, 1.15)
        q = tube(c, np.array([0.032, 0.030, 0.027, 0.026, 0.020]) * s / 0.45, 5, 'gloss', hexa(tint), caps='gloss')
        k = smooth(0.62, 0.95, np.linalg.norm(q.p - c[0], axis=1) / np.linalg.norm(c[-1] - c[0]))[:, None]
        q.tint = q.tint * (1 - k) + hexa(tip) * 1.2 * k
        q.sway[:] = 0.8 * np.clip(np.linalg.norm(q.p - c[0], axis=1) / (0.7 * s), 0, 1)
        g.append(q)
    return join(g).on_vertices()


FISH = dict(
    clown=dict(long=0.34, high=0.46, wide=0.24, base='#f0681c', bands=((0.24, 0.05), (0.52, 0.055), (0.80, 0.035)), band='#f8f4ea', tail='#f0681c'),
    tang=dict(long=0.44, high=0.58, wide=0.16, base='#1d5fd0', bands=((0.45, 0.10),), band='#10183a', tail='#f5c52a'),
    angel=dict(long=0.46, high=0.78, wide=0.14, base='#f3c22e', bands=((0.17, 0.035), (0.62, 0.05)), band='#1c2230', tail='#f8f0dc'),
    major=dict(long=0.36, high=0.52, wide=0.18, base='#cfe6ea', bands=((0.25, 0.035), (0.42, 0.035), (0.59, 0.035), (0.76, 0.035)), band='#1b2430', tail='#9fc3cc'),
    pink=dict(long=0.30, high=0.40, wide=0.20, base='#f0709a', bands=(), band='#ffffff', tail='#f7a05a'))


def fish(kind='clown', seed=0, s=1.0):
    """熱帶魚：頭朝 +x，中心在原點。尾巴會擺（`sway`）"""
    k = FISH[kind]
    L, H, W = k['long'] * s, k['long'] * k['high'] * s, k['long'] * k['wide'] * s
    t = np.linspace(0, 1, 13)                                     # 0 是嘴巴、1 是尾柄
    prof = np.sin(np.pi * np.clip(t, 0, 1) ** 0.72) ** 0.72 * (1 - 0.72 * t**5) + 0.10 * smooth(0.4, 1.0, t)
    prof[0] = 0.05
    a = np.linspace(0, 2 * np.pi, 9)
    x = L * (0.5 - t * 0.86)
    p = np.stack([np.column_stack([np.full(9, x[i]), np.cos(a) * W * 0.5 * prof[i], np.sin(a) * H * 0.5 * prof[i]]) for i in range(13)])
    g = surface(p, 'gloss')
    if ((g.p * [0, 1, 1]) * g.n).sum() < 0:
        flip(g)
    tt = np.repeat(t, 9)
    c = np.tile(coat(k['base'], 'gloss'), (len(tt), 1)) * (0.80 + 0.35 * smooth(-0.3, 0.5, -g.p[:, 2] / H))[:, None]
    for q, w in k['bands']:
        b = smooth(w * 1.35, w * 0.8, np.abs(tt - q))[:, None]
        c = c * (1 - b) + coat(k['band'], 'gloss') * b
    g.tint = c
    g.sway[:] = smooth(0.35, 1.0, tt) * 0.6
    parts = [g]

    def fin(pts, color, sway):
        f = kit.plate(Polygon(pts), -0.004 * s, 0.004 * s, 'gloss', coat(color, 'gloss'))
        f.sway[:] = sway(f.p) if callable(sway) else sway
        return f
    e = x[-1]
    parts.append(fin([(e + 0.03 * L, 0.07 * H), (e - 0.16 * L, 0.46 * H), (e - 0.22 * L, 0.36 * H), (e - 0.13 * L, 0), (e - 0.22 * L, -0.36 * H), (e - 0.16 * L, -0.46 * H), (e + 0.03 * L, -0.07 * H)], k['tail'], lambda q: 0.6 + 0.4 * np.clip((e - q[:, 0]) / (0.2 * L), 0, 1)))
    parts.append(fin([(0.16 * L, 0.42 * H), (0.02 * L, 0.68 * H), (-0.24 * L, 0.50 * H), (-0.28 * L, 0.24 * H)], k['base'], 0.15))
    parts.append(fin([(-0.02 * L, -0.40 * H), (-0.12 * L, -0.64 * H), (-0.28 * L, -0.42 * H), (-0.28 * L, -0.20 * H)], k['base'], 0.15))
    for y in (-1, 1):
        parts.append(ball((x[2] - 0.01 * L, y * W * 0.5 * prof[2] * 0.92, 0.10 * H), 0.045 * L, '#f6f3ea', 'gloss', 1))
        parts.append(ball((x[2] - 0.005 * L, y * (W * 0.5 * prof[2] * 0.92 + 0.022 * L), 0.10 * H), 0.028 * L, INK, 'gloss', 0))
        q = fin([(0, 0), (-0.13 * L, 0.05 * L), (-0.15 * L, -0.05 * L)], k['tail'], 0.3).turn(0.5 * y, 2).move(0.10 * L, y * W * 0.46, -0.08 * H)
        parts.append(q)
    return join(parts).on_vertices()


def shoal(kind, n, seed=0, wide=(1.0, 0.6, 0.45), s=1.0):
    """一群魚：頭都朝 +x"""
    rng = np.random.default_rng(seed)
    g, at = [], []
    for i in range(n * 30):
        if len(at) >= n:
            break
        q = rng.uniform(-1, 1, 3) * wide
        if all(np.linalg.norm(q - o) > 0.30 * s for o in at):
            at.append(q)
            g.append(fish(kind, i, s * rng.uniform(0.8, 1.1)).turn(rng.normal(0, 0.12), 2).move(*q))
    return join(g).on_vertices()


def seahorse():
    """海底郵筒：綠島海底那一隻豆丁海馬，肚子上有投信口。臉朝 -y，底座在 z = 0，高大約 2.6"""
    rose, pale = hexa('#e8443c'), hexa('#ffd9a0')
    g = [lathe([(0.62, -0.4), (0.62, 0.16), (0.56, 0.24), (0.40, 0.27), (0, 0.28)], 20, 'stone', V(1.5, 1.42, 1.28), 40)]
    # 身體：從頭往下到捲起來的尾巴
    c = spline(np.array([(0, -0.10, 2.18), (0, 0.10, 1.96), (0, 0.10, 1.62), (0, -0.14, 1.28), (0, -0.10, 0.92), (0, 0.10, 0.62), (0, 0.10, 0.42), (0, -0.10, 0.33), (0, -0.30, 0.42), (0, -0.30, 0.60), (0, -0.16, 0.63), (0, -0.13, 0.52)]), step=0.035)
    t = np.linspace(0, 1, len(c))
    r = np.interp(t, [0, 0.10, 0.24, 0.36, 0.50, 0.66, 0.85, 1.0], [0.16, 0.17, 0.25, 0.33, 0.24, 0.13, 0.075, 0.045])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
    ridge = 0.5 + 0.5 * np.cos(s * 2 * np.pi / 0.145)
    body = tube(c, r * (1 + 0.10 * ridge**3), 16, 'gloss', 1.0, caps='gloss', up=(1, 0, 0))
    _, k = cKDTree(c).query(body.p)
    belly = smooth(0.1, 0.8, -(body.n[:, 1]))[:, None]
    body.tint = (rose * (1 - 0.65 * belly) + pale * 0.65 * belly) * (0.72 + 0.42 * ridge[k] ** 2)[:, None]
    g.append(body)
    # 頭：圓圓的額頭、長長的嘴、眼睛、頭冠
    h = V(0, -0.16, 2.30)

    def head(p):
        m = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        d = sc.ball(m, h, (0.24, 0.29, 0.25))
        d = sc.weld(d, sc.limb(m, h + V(0, -0.16, -0.06), h + V(0, -0.62, -0.18), 0.10, 0.075), 0.12)
        d = sc.weld(d, sc.ball(m, h + V(0, -0.66, -0.19), (0.10, 0.07, 0.10)), 0.05)
        d = sc.weld(d, sc.limb(m, h + V(0, 0.10, -0.10), (0, 0.0, 2.05), 0.17, 0.17), 0.12)
        d = sc.weld(d, sc.limb(m, h + V(0.0, 0.10, 0.18), h + V(0.0, 0.16, 0.42), 0.075, 0.045), 0.06)
        for e in (0.09, 0.17):
            d = sc.weld(d, sc.limb(m, h + V(0.03, 0.13, 0.30), h + V(e, 0.15 + 0.4 * (0.17 - e), 0.44 - 0.7 * (e - 0.09)), 0.04, 0.02), 0.03)
        return d
    q = sc.carve(head, (-0.42, -1.05, 1.7), (0.42, 0.40, 2.9), 0.045, 'gloss')
    q.tint = sc.blend(smooth(0.2, 0.9, -q.n[:, 2]) * 0.6, rose, pale)
    g.append(q)
    for e in (-1, 1):
        g.append(eyeball(h + V(e * 0.20, -0.07, 0.05), V(e, -0.45, 0.1), 0.085))
        # 胸鰭
        a = np.linspace(-0.9, 0.9, 7)
        f = [V(0, 0, 0)] + [V(0, np.cos(o) * 0.26 * (1 + 0.10 * (j % 2)), np.sin(o) * 0.22) for j, o in enumerate(a)]
        q = mesh(np.array(f), [(0, j, j + 1) for j in range(1, 7)], 'gloss', 60, pale * 1.05)
        g.append(both_sides(q.turn(e * 0.7, 2), 0.8, 0.006).move(e * 0.17, 0.02, 2.06))
    # 背鰭
    a = np.linspace(-1.0, 1.0, 9)
    f = [V(0, 0, 0)] + [V(0, np.cos(o) * 0.36 * (1 + 0.08 * (j % 2)), np.sin(o) * 0.38) for j, o in enumerate(a)]
    g.append(both_sides(mesh(np.array(f), [(0, j, j + 1) for j in range(1, 9)], 'gloss', 60, pale), 0.8, 0.006).move(0, 0.22, 1.42))
    # 投信口、牌子
    from taiwan_models import text
    g += [bricks([((-0.17, -0.53, 1.24), (0.17, -0.40, 1.42))], WHITE, 'gloss'), bricks([((-0.125, -0.545, 1.305), (0.125, -0.52, 1.345))], INK, 'gloss')]
    g += [box((x - 0.03, -0.69, -0.35), (x + 0.03, -0.63, 0.34), 'wood', coat('#7a5a3c', 'wood'), 0.01) for x in (-0.36, 0.36)]          # 沙子有高有低，牌子要架高一點才不會埋住字
    g += [box((-0.50, -0.72, 0.28), (0.50, -0.64, 0.56), 'gloss', coat('#1f6a4a', 'gloss'), 0.012), text('海底郵筒', 0.19, WHITE).move(0, -0.728, 0.42)]
    return join(list(kit.flat(g))).on_vertices()


def clam_line(q, r=1.0, wave=0.16):
    """硨磲貝的邊：六道大波浪。`q`：角度（-y 是前面）→ (平面位置, 高低)"""
    w = np.cos(q * 6)
    k = 1 + 0.085 * w
    return np.column_stack([np.cos(q) * 1.78 * k * r, np.sin(q) * 1.36 * k * r]), wave * w


def clam(upper=False):
    """大硨磲貝的一片殼。下面那片躺在沙裡；上面那片的絞鏈在原點（x 軸），蓋下來是平的、往 -y 伸"""
    q = np.linspace(0, 2 * np.pi, 145)
    g = []
    amp = 0.16 if upper else 0.055
    lip, wave = clam_line(q, 1.0, amp)
    noise = lambda r, f, s: kit.N0(np.column_stack([lip * r, np.full(145, 0.0)]) * f + s, 1, 2)
    rows, tint = [], []
    prof = ((1.0, 0.0), (0.985, -0.05), (0.95, -0.14), (0.84, -0.34), (0.60, -0.55), (0.30, -0.66), (0.0, -0.68))
    for i, (r, z) in enumerate(prof):          # 外殼：一層一層的鱗片，凹下去的地方深一點
        k = r**1.6
        rows.append(np.column_stack([lip * r, wave * k + z]))
        tint.append(hexa('#eadcc2') * (0.60 + 0.46 * r) * (0.80 + 0.22 * np.cos(q * 6) + 0.16 * noise(r, 2.2, 5.0) - 0.10 * (i % 2))[:, None])
    f = surface(np.array(rows), 'cliff', tint=1.0)
    if f.n[-145:, 2].sum() > 0:
        flip(f)
    f.tint = np.vstack(tint) * 1.5
    g.append(f)
    # 裡面的外套膜：中間淡紫、往外變成寶藍，一圈一圈的花紋；靠近殼緣捲成細細的波浪
    inner = ((1.0, 0.0), (0.985, 0.030), (0.965, 0.052), (0.93, 0.058), (0.88, 0.040), (0.80, 0.020), (0.70, -0.015), (0.58, -0.060), (0.44, -0.110), (0.30, -0.145), (0.16, -0.165), (0.06, -0.170), (0.0, -0.170)) if upper else \
        ((1.0, 0.0), (0.985, 0.032), (0.965, 0.056), (0.93, 0.064), (0.88, 0.058), (0.80, 0.052), (0.70, 0.048), (0.58, 0.044), (0.44, 0.036), (0.30, 0.028), (0.16, 0.022), (0.06, 0.020), (0.0, 0.020))
    deep, teal, pale, core = hexa('#14308c'), hexa('#18a0ae'), hexa('#7f74c8'), hexa('#d8c4dc')
    rows, tint = [], []
    for r, z in inner:
        frill = 0.026 * np.sin(q * 48) * smooth(0.90, 0.965, r) * (1 - smooth(0.985, 1.0, r))
        rows.append(np.column_stack([lip * r, wave * r**1.6 + z + frill]))
        # 花紋：扭來扭去的青色斑，越靠邊越密
        spots = smooth(-0.02, 0.22, np.sin(q * 30 + 5.0 * noise(r, 1.4, 1.0)) * 0.30 + noise(r, 3.6, 9.0))
        band = smooth(0.30, 0.74, r)
        c = core * (1 - smooth(0.12, 0.42, r)) + pale * smooth(0.12, 0.42, r)
        c = c * (1 - band) + deep * band
        c = c[None] + (teal - c)[None] * (spots * (0.16 + 0.62 * band))[:, None]
        tint.append(np.tile(hexa('#a55ad0'), (145, 1)) if r > 0.99 else c * (0.92 + 0.16 * smooth(0.93, 0.98, r)))
    f = surface(np.array(rows), 'gloss', tint=1.0)
    if f.n[-145:, 2].sum() < 0:
        flip(f)
    f.tint = np.vstack(tint)
    g.append(f)
    # 邊上會發光的點
    e = np.linspace(0, 2 * np.pi, 43)[:-1]
    xy, z = clam_line(e, 0.90, amp)
    for i in range(42):
        g.append(ball((xy[i, 0], xy[i, 1], z[i] * 0.86 + 0.062), 0.024, '#7ff6ff', 'glow', 1))
    p = join(g)
    if upper:
        p.turn(np.pi, 0)                       # 翻過來蓋在上面
        p.move(0, -1.36, 0.0)
    return p.on_vertices()


def tank(color='#e9b83a'):
    """氧氣筒"""
    return join([lathe([(0.0, 0.0), (0.11, 0.0), (0.115, 0.05), (0.115, 0.62), (0.09, 0.72), (0.035, 0.76), (0.035, 0.84), (0.0, 0.84)], 14, 'gloss', coat(color, 'gloss'), 50), box((-0.06, -0.03, 0.78), (0.06, 0.03, 0.86), 'metal', 0.7, 0.01), lathe([(0.118, 0.44), (0.118, 0.52)], 14, 'gloss', coat(WHITE, 'gloss'))]).on_vertices()


def dive_flag(high=2.6):
    """潛水旗：紅底、一條白色斜線。旗子往 +x 飄"""
    from shapely.affinity import rotate
    cloth = rect(0.03, -0.32, 0.98, 0.32)
    slash = LineString([(-0.1, 0.42), (1.1, -0.42)]).buffer(0.085, cap_style=2).intersection(cloth)
    g = [kit.plate(q, -0.006, 0.006, 'gloss', coat(c, 'gloss')) for q, c in ((cloth.difference(slash), RED), (slash, WHITE))]
    for q in g:
        q.move(0, 0, high - 0.36)
    f = join(g)
    f.p[:, 1] += 0.05 * np.sin(f.p[:, 0] * 6.5)
    return join([f, rod((0, 0, -0.3), (0, 0, high), 0.026, '#cfd3d2', 'gloss', 7)]).on_vertices()


def kelp(seed=0, high=1.9):
    """海帶：一條一條往上漂，邊緣皺皺的"""
    rng = np.random.default_rng(seed + 60)
    g = []
    for i in range(5):
        a, h = i * 1.257 + rng.uniform(0, 0.8), high * rng.uniform(0.55, 1.0)
        t = np.linspace(0, 1, 11)
        c = np.column_stack([np.cos(a) * (0.05 + 0.20 * t**1.5) + 0.05 * np.sin(t * 7 + i), np.sin(a) * (0.05 + 0.20 * t**1.5) + 0.05 * np.cos(t * 6 + i), h * t])
        d = V(-np.sin(a + 0.6), np.cos(a + 0.6), 0)
        w = 0.075 * np.sin(np.pi * np.clip(t * 0.92 + 0.06, 0, 1)) ** 0.7 * (1 + 0.22 * np.sin(t * 31 + i))
        f = surface(np.stack([c - d * w[:, None], c + d * w[:, None]], 1), 'gloss', tint=hexa(('#7f8f2a', '#5f8a3a')[seed % 2]) * rng.uniform(0.75, 1.25))
        f.sway[:] = np.repeat(t**1.3, 2)
        q = both_sides(f, 0.7)
        g.append(q)
    return join(g).on_vertices()


# ── 13 馬祖的坑道 ──
def _arch(W, up, H, v, c=0.0):
    """坑道的一圈：左邊的牆、圓拱、右邊的牆"""
    q = [(c - W, z) for z in np.linspace(-0.45, up, 8)] + [(c - W * np.cos(a), up + (H - up) * np.sin(a)) for a in np.linspace(0, np.pi, 27)[1:-1]] + [(c + W, z) for z in np.linspace(up, -0.45, 8)]
    return [(u, v, z) for u, z in q]


def cavern(hall, v0, v1, high=4.5, seed=0):
    """花崗岩鑿出來的大坑道，從裡面看：牆照著 `hall` 的輪廓（局部座標），上面是圓拱。只往外凹凸，看得到的牆才不會比碰得到的還靠裡面"""
    vs = np.r_[np.linspace(v0, v0 + 3.2, 9)[:-1], np.linspace(v0 + 3.2, v1 - 4.0, int((v1 - v0 - 7.2) / 0.55)), np.linspace(v1 - 4.0, v1 + 0.45, 13)[1:]]
    rows = []
    for v in vs:
        x = hall.intersection(LineString([(-20, v), (20, v)]))
        W = 0.0 if x.is_empty else (x.bounds[2] - x.bounds[0]) / 2
        W = max(W, 0.05)
        c = 0.0 if x.is_empty else (x.bounds[2] + x.bounds[0]) / 2
        H = 2.75 + (high - 2.75) * smooth(v0 + 0.3, v0 + 3.6, v) * (1 - 0.45 * smooth(v1 - 4.5, v1 + 0.45, v))
        up = min(1.75, H * 0.62)
        if not rows:                          # 第一圈跟坑道口的拱一樣大，中間才不會漏一條縫
            rows.append(_arch(1.93, 1.55, 2.90, v - 0.10, 0.0))
        rows.append(_arch(W, up, H, v, c))
    p = np.array(rows, float)
    way = np.gradient(p, axis=1)
    out = unit(np.stack([-way[..., 2], 0 * way[..., 0], way[..., 0]], -1))
    mid = V(0, 0, 1.6) * [0, 0, 1]
    out *= np.sign((out * (p * [1, 0, 1] - mid)).sum(-1, keepdims=True) + 1e-9)
    n = 0.42 * np.maximum(kit.N0(p.reshape(-1, 3) * [1, 1, 1.4] + seed, 0.62, 3) + 0.45, 0) + 0.16 * np.maximum(kit.N0(p.reshape(-1, 3) * 2.1 + seed + 7, 1, 2) + 0.4, 0)
    n = n.reshape(p.shape[:2])
    n[0] = 0.0
    p = p + out * n[..., None]
    p[-1, :, 0] = (p[-1, 0, 0] + p[-1, -1, 0]) / 2          # 最裡面兩邊的牆合起來，不然中間漏一條縫看到外面的天空
    g = surface(p, 'cliff', tint=GRANITE * 0.92)
    c = np.column_stack([0 * g.p[:, 0], g.p[:, 1], 0 * g.p[:, 0] + 1.6])
    if ((g.p - c) * g.n * [1, 0, 1]).sum() > 0:
        flip(g)
    g.tint = g.tint * (0.75 + 0.5 * kit.N0(g.p + 20, 0.5, 2))[:, None] * (0.55 + 0.45 * smooth(0.0, 0.8, g.p[:, 2]))[:, None]
    return g.on_vertices()


def cave_pillar(r, high=4.8, seed=0):
    """坑道裡留下來撐著的石柱：球碰得到的高度是直的，上面張開接到頂"""
    z = np.array([-0.35, 0.0, 0.35, 0.8, 1.4, 2.0, 2.6, 3.2, 3.8, 4.4, high])
    a = np.linspace(0, 2 * np.pi, 19)
    k = np.interp(z, [0, 1.2, 2.6, 3.6, high], [1.0, 0.92, 1.0, 1.35, 2.3])
    p = np.stack([np.column_stack([np.cos(a) * r * q, np.sin(a) * r * q, np.full(19, h)]) for q, h in zip(k, z)])
    n = kit.N0(p.reshape(-1, 3) * [1, 1, 0.8] + seed * 7, 1.1, 3).reshape(p.shape[:2]) * 0.16 * r / 0.55
    n[:, -1] = n[:, 0]
    p[..., 0] += np.cos(a) * np.where(z[:, None] < 0.5, np.minimum(n, 0.02), n)
    p[..., 1] += np.sin(a) * np.where(z[:, None] < 0.5, np.minimum(n, 0.02), n)
    g = surface(p, 'cliff', tint=GRANITE)
    if (g.p * g.n * [1, 1, 0]).sum() < 0:
        flip(g)
    g.tint = g.tint * (0.55 + 0.45 * smooth(0.0, 0.8, g.p[:, 2]))[:, None]
    return g.on_vertices()


def cave_hill(v0=3.2, v1=40.0, half=7.6, high=6.6, seed=0, step=0.46):
    """坑道外面的石頭山：正面一道拱門"""
    m = (v0 + v1) / 2
    L = (v1 - v0) / 2

    def loaf(p, y, z, a, b, c, r):
        """從上面看四個角是圓的（半徑 `r`）、上下是平的一塊"""
        q = np.abs(p[:, :2] - [0, y]) - [a - r, b - r]
        d = np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r
        e = np.column_stack([d + 0.6, np.abs(p[:, 2] - z) - c + 0.6])
        return np.linalg.norm(np.maximum(e, 0), axis=1) + np.minimum(e.max(1), 0) - 0.6

    def fn(p):
        d = loaf(p, m, high / 2 - 2.0, half, L, high / 2 + 2.0, 5.6)
        d = d + 1.1 * smooth(high * 0.35, high, p[:, 2]) * (0.6 + kit.N0(p * [1, 1, 0] + 3, 0.10, 2) * 1.6)
        d = d - 1.5 * np.maximum(kit.N0(p * [1, 1, 0.35] + 17, 0.16, 2), 0) * smooth(v0 + 2.0, v0 + 7.0, p[:, 1])          # 側面一塊一塊鼓出來，遠遠看才不是一塊磚
        d = d - 0.75 * kit.N0(p + seed * 5, 0.28, 3) - 0.22 * kit.N0(p * 2 + seed, 0.7, 2)
        # 凹下去的地方也不能比裡面的大廳低，不然山頂會破一個大洞
        d = np.minimum(d, room(p, 0.66) - 0.16 * kit.N0(p + 9, 0.5, 2))
        gate = np.where(p[:, 2] < 1.55, np.abs(p[:, 0]) - 1.92, np.hypot(p[:, 0], (p[:, 2] - 1.55) * 1.45) - 1.92)
        gate = np.maximum(gate, p[:, 1] - v0 - 2.0)
        return np.maximum(np.maximum(d, -gate), -room(p))

    def room(p, more=0.0):
        """裡面的大廳：整塊挖空，看到的是 `cavern` 那一層"""
        return loaf(p, (v0 + 0.85 + v1 - 2.0) / 2, 1.0, half - 1.2 + more, (v1 - 2.0 - v0 - 0.85) / 2 + more, 4.6 + more, 3.6 + more)
    g = sc.carve(fn, (-half - 2.8, v0 - 2.0, -2.0), (half + 2.8, v1 + 2.8, high + 2.0), step, 'cliff', GRANITE, 48)
    g.only(room(g.p[g.f].mean(1)) > 0.30)
    g.dark(-0.4, 0.9, 0.35)
    return g.dust(0.9, 0.62, 0.92, seed, 'grass').on_vertices()


def cave_gate(name='北海坑道'):
    """坑道口的石拱和紅字的石匾：朝 -y，拱的內緣半寬 1.92"""
    from taiwan_models import text
    a = np.linspace(0, np.pi, 13)
    g = []
    for i in range(12):
        q = (a[i] + a[i + 1]) / 2
        d = np.pi / 12 * 0.47
        ring = np.array([(np.cos(q + e) * r, 1.55 + np.sin(q + e) * r / 1.45) for e, r in ((-d, 1.90), (d, 1.90), (d, 2.34), (-d, 2.34))])
        g.append(kit.plate(Polygon(ring), -0.22, 0.25, 'stone', V(1.75, 1.60, 1.36) * (0.9 + 0.2 * ((i * 7) % 5) / 5)))
    for s in (-1, 1):
        for k in range(4):
            g.append(box((s * 2.12 - 0.22, -0.22, -0.5 + k * 0.52), (s * 2.12 + 0.22, 0.25, 0.0 + k * 0.52), 'stone', V(1.7, 1.55, 1.32) * (0.9 + 0.05 * ((k * 3) % 4)), 0.02, seed=k))
    g += [box((-1.35, -0.34, 3.14), (1.35, -0.18, 3.74), 'stone', V(1.95, 1.85, 1.65), 0.03), text(name, 0.44, '#c8281f').move(0, -0.36, 3.44)]
    return join(list(kit.flat(g))).on_vertices()


def glowworms(line, seed=0, n=120, color='#46c8ff'):
    """洞頂一點一點的藍光。`line(k)`：隨機的數 → 位置"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(n):
        q, r = line(rng), rng.uniform(0.012, 0.030)
        b = ball(q, r, color, 'glow', 0)
        b.tint = b.tint * rng.uniform(0.7, 1.6)
        g.append(b)
    return join(g).on_vertices()


# ── 14 澎湖花火節 ──
def fuse(path, r=0.032):
    """引線：白色和咖啡色的線絞在一起"""
    c = spline(np.asarray(path, float), step=0.10)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
    g = tube(c, r, 6, 'cloth', 1.0, caps='cloth', repeat=0.5)
    _, k = cKDTree(c).query(g.p)
    d = unit(np.gradient(c, axis=0))[k]
    side = np.cross(d, Z)
    a = np.arctan2(((g.p - c[k]) * Z).sum(1), ((g.p - c[k]) * side).sum(1))
    twist = np.sin(a + s[k] * 26) > 0
    g.tint = np.where(twist[:, None], coat('#efe6d2', 'cloth'), coat('#8a5a3a', 'cloth'))
    return g.on_vertices()


def match(long=2.4):
    """一支很大的火柴：火柴頭在原點，桿子往 +x 斜斜地往上"""
    g = [box((0.10, -0.055, -0.055), (long, 0.055, 0.055), 'wood', coat('#e2c48a', 'wood'), 0.008)]
    p, f = kit.ico(2)
    q = kit.Part(p * [0.17, 0.115, 0.115] + V(0.06, 0, 0), f, unit(p / [0.17, 0.115, 0.115]), p[:, :2], 'clay', coat('#b5241e', 'clay'))
    g.append(q)
    return join(g).turn(-0.34, 1).on_vertices()


def matchbox(name='火柴'):
    """火柴盒：半開著，露出一排紅色的火柴頭。正面朝 -y"""
    from taiwan_models import text
    g = [bricks([((-0.95, -0.36, 0.0), (0.95, 0.36, 0.46))], '#e9b83a', 'gloss', ('x+',)), bricks([((-0.97, -0.33, 0.03), (1.42, 0.33, 0.40))], '#efe6d2', 'plaster')]
    g += [bricks([((-0.86, -0.366, 0.05), (0.86, -0.36, 0.41))], '#c8281f', 'gloss'), text(name, 0.27, '#fff0c8').move(-0.18, -0.372, 0.23)]
    a = np.arange(10) * np.pi / 5 + np.pi / 2
    r = np.where(np.arange(10) % 2, 0.05, 0.125)
    g.append(kit.plate(Polygon(np.column_stack([np.cos(a) * r + 0.58, np.sin(a) * r + 0.23])), -0.374, -0.36, 'gloss', coat(GOLD, 'gloss')))
    for i in range(7):
        g += [bricks([((1.0, -0.27 + i * 0.086, 0.36), (1.34, -0.235 + i * 0.086, 0.43))], '#e2c48a', 'wood'), ball((1.36, -0.252 + i * 0.086, 0.40), 0.046, '#b5241e', 'clay', 1)]
    return join(list(kit.flat(g))).on_vertices()


def sandbag(seed=0, long=0.86):
    """沙包：麻布袋，兩頭紮起來。沿著 x，底在 z = 0"""
    p, f = kit.ico(2)
    q = np.sign(p) * np.abs(p) ** 0.72
    q = q * [long / 2 * 0.96, 0.21, 0.155]
    q = q + unit(p) * (0.022 * kit.N0(p * 2 + seed * 3, 1.3, 2))[:, None] + V(0, 0, 0.155)
    g = mesh(q, f, 'cloth', 180, coat('#b79f72', 'cloth') * (0.85 + 0.3 * ((seed * 7) % 5) / 5))
    return g.on_vertices()


def rockets(seed=0):
    """一箱沖天炮：木箱裡插著一支一支尖頭的煙火"""
    rng = np.random.default_rng(seed)
    g = [box((-0.44, -0.34, 0.0), (0.44, 0.34, 0.40), 'wood', coat('#a5794a', 'wood'), 0.012)]
    for i in range(4):
        for j in range(3):
            c, h = ('#c8372b', '#e9b83a', '#2f6fa8', '#2f8a5a', '#a03a8a')[int(rng.integers(5))], rng.uniform(0.45, 0.72)
            g.append(lathe([(0.0, 0.20), (0.062, 0.20), (0.062, 0.36 + h * 0.6), (0.082, 0.36 + h * 0.6), (0.0, 0.36 + h * 0.6 + 0.20)], 8, 'gloss', coat(c, 'gloss'), 30).turn(rng.normal(0, 0.06), 0).turn(rng.normal(0, 0.06), 1).move(-0.30 + i * 0.20, -0.21 + j * 0.21, 0))
    return join(g).on_vertices()


def deck_bridge(span=11.0, high=2.4):
    """虹橋的橋面：沿著 y，兩頭斜斜地下到水邊，兩側有白欄杆"""
    y = np.linspace(-span, span, 33)
    z = high * (1 - (np.abs(y) / span) ** 2.2) + 0.5
    c = np.column_stack([0 * y, y, z])
    g = [tube(c, 0.62, 4, 'gloss', coat('#dfe3e6', 'gloss'), caps='gloss', squash=0.26, up=(0, 0, 1))]
    a = np.stack([c + V(-1.5, 0, 0.12), c + V(1.5, 0, 0.12)], 1)
    b = np.stack([c + V(1.5, 0, -0.14), c + V(-1.5, 0, -0.14)], 1)
    g = [up_side(surface(a, 'plaster', tint=coat('#c9cfd2', 'plaster')))]
    q = surface(b, 'gloss', tint=coat('#dfe3e6', 'gloss'))
    if q.n[:, 2].mean() > 0:
        flip(q)
    g.append(q)
    for s in (-1, 1):
        w = np.stack([c + V(s * 1.5, 0, 0.12), c + V(s * 1.5, 0, -0.14)], 1)
        g.append(both_sides(surface(w, 'gloss', tint=coat('#eef1f3', 'gloss')), 0.8))
        g += [tube(c + V(s * 1.45, 0, 0.12 + h), 0.022, 5, 'gloss', coat('#eef1f3', 'gloss'), caps=None) for h in (0.24, 0.46)]
        g += [rod(c[i] + V(s * 1.45, 0, 0.12), c[i] + V(s * 1.45, 0, 0.60), 0.020, '#eef1f3', 'gloss', 5) for i in range(0, 33, 2)]
    g += [lathe([(0.24, -3.0), (0.24, high * (1 - (abs(p) / span) ** 2.2) + 0.40)], 12, 'gloss', coat('#dfe3e6', 'gloss'), 60).move(0, p, 0) for p in (-span * 0.72, -span * 0.30, span * 0.30, span * 0.72)]
    return join(list(kit.flat(g))).on_vertices()
