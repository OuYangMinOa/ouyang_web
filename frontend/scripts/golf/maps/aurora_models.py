"""極光嶺的模型：冰壁、會發光的水晶、大風車、飛靶、睡著的雪怪、冰屋、雪橇。"""
import numpy as np
import shapely
from shapely.geometry import Point, Polygon

import kit
import lane
import rig
import sculpt as sc
import village as v
from kit import V, Part, beam, blocks, box, hexa, join, lathe, pillow, smooth, surface, tube, unit
from sculpt import ball, blend, chain, cut, dye, limb, weld

Z = V(0, 0, 1)
TIMBER = v.TIMBER
CYAN, VIOLET, ROSE = '#5fe0ff', '#a98bff', '#ff8fd0'


# ── 冰壁 ──
def ring_of(shape, step=0.55):
    """形狀的外圈，間隔差不多一樣：回傳（點, 往外, 走了多遠），頭尾同一點"""
    line = shapely.geometry.polygon.orient(shape).exterior
    n = max(12, int(line.length / step))
    s = np.linspace(0, line.length, n + 1)
    p = shapely.get_coordinates(shapely.line_interpolate_point(line, s))
    p[-1] = p[0]
    e = line.length / n * 0.9
    a, b = (shapely.get_coordinates(shapely.line_interpolate_point(line, np.mod(s + q, line.length))) for q in (-e, e))
    d = unit(b - a)
    return p, np.column_stack([d[:, 1], -d[:, 0]]), s


def icewall(shape, top, depth, into=True, lean=0.13, bulge=0.5, seed=0, rows=12, light='#e2f4f9', deep='#0b5f86', step=0.55):
    """冰的懸崖。`into`：冰縫的兩壁（越深越窄），不然是一根冰柱（越往下越粗）。`top(x, y)`：上緣多高"""
    p, out, s = ring_of(shape, step)
    long = s[-1]
    way = -1.0 if into else 1.0
    d = depth * np.linspace(0, 1, rows) ** 1.35
    a = 2 * np.pi * s / long
    turn = np.column_stack([np.cos(a), np.sin(a)]) * long / (2 * np.pi)          # 繞一圈接得起來的雜訊
    z0 = np.asarray(top(p[:, 0], p[:, 1]), float) * np.ones(len(p))
    g = np.zeros((rows, len(p), 3))
    for i, q in enumerate(d):
        k = smooth(0.1, 1.6, q)
        n1 = kit.N0(np.column_stack([turn, np.full(len(p), q * 0.55 + seed * 7.0)]), 0.42, 2)
        n2 = kit.N0(np.column_stack([turn, np.full(len(p), q * 0.2 + seed * 3.0)]), 1.1, 1)
        inset = lean * q + k * (bulge * np.abs(n1) * 1.3 + 0.16 * np.abs(n2)) + 0.015
        # 一層一層的冰簷
        inset = inset + 0.14 * k * (np.mod(q * 0.62 + n1 * 0.5, 1.0) < 0.42)
        g[i, :, :2] = p + out * (way * inset)[:, None]
        g[i, :, 2] = z0 - q
    c = kit.V(0, 0, 0)
    idx = np.arange(rows * len(p)).reshape(rows, -1)
    f = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    part = kit.mesh(g.reshape(-1, 3) + c, f, 'ice', 32)
    face = part.n[:, :2]
    near = np.array(shapely.get_coordinates(shapely.line_interpolate_point(shapely.LineString(p), shapely.line_locate_point(shapely.LineString(p), shapely.points(part.p[:, :2])))))
    i = np.argmin(((part.p[:, None, :2] - p[None]) ** 2).sum(-1), 1)
    if (face * out[i]).sum() * way < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    q = np.clip((z0[i] - part.p[:, 2]) / depth, 0, 1)
    part.tint = blend(smooth(0.02, 0.75, q), hexa(light), hexa(deep)) * (1 + 0.16 * kit.N0(part.p, 0.8, 2))[:, None]
    del near
    return part.dust(0.95, 0.30, 0.75, seed).on_vertices()


def chasm_floor(shape, z, seed=0):
    """冰縫的底：透著光"""
    p, f, d = rig.sheet(shape, z, 1.6, (0.5, 1.2))
    k = np.clip(0.25 + 0.75 * smooth(-0.35, 0.5, kit.N0(p + seed, 0.23, 3)), 0, 1)
    part = Part(p, f, np.tile(Z, (len(p), 1)), p[:, :2] / 3, 'glow', hexa('#1fa6cf')[None] * (0.18 + 0.62 * k)[:, None])
    return part.on_vertices()


# ── 水晶 ──
def crystal(high=1.0, r=0.16, tint=CYAN, seed=0, sides=6, sway=0.3, bright=1.0):
    """一根發光的六角水晶：每一面深淺不同，越往尖端越亮，稜線最亮"""
    rng = np.random.default_rng(seed + 400)
    a = np.linspace(0, 2 * np.pi, sides + 1)[:-1] + rng.uniform(0, 1)
    rad = r * rng.uniform(0.82, 1.15, sides)
    ring = lambda k: np.column_stack([np.cos(a) * rad * k, np.sin(a) * rad * k])
    neck = high * rng.uniform(0.66, 0.80)
    tip = V(*(rng.uniform(-0.25, 0.25, 2) * r), high)
    lo, mid = np.column_stack([ring(0.80), np.full(sides, -0.12 * high)]), np.column_stack([ring(1.0), np.full(sides, neck)])
    mid[:, 2] += rng.uniform(-0.05, 0.05, sides) * high
    col = hexa(tint)
    P, F, T, U = [], [], [], []
    k = 0
    for i in range(sides):
        j = (i + 1) % sides
        tone = rng.uniform(0.35, 1.0)
        for tri, lum in (((lo[i], lo[j], mid[j], mid[i]), (0.75, 0.75, 0.34, 0.34)), ((mid[i], mid[j], tip), (0.42, 0.42, 1.25))):
            n = len(tri)
            P += list(tri)
            F += [(k, k + 1, k + 2)] if n == 3 else [(k, k + 1, k + 2), (k, k + 2, k + 3)]
            T += [col * (tone * q) + (0.10 * tone * q if q > 1 else 0) for q in lum]
            U += [(0, 0)] * n
            k += n
    p = np.array(P)
    f = np.array(F)
    nn = np.zeros_like(p)
    g = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    for q in range(3):
        nn[f[:, q]] = g
    part = Part(p, f, unit(nn), np.array(U, float), 'glow', np.array(T) * bright, sway=sway)
    return kit.fix(part)


def cluster(size=1.0, n=7, tint=CYAN, seed=0, lean=0.55, other=None, bright=1.0):
    """一叢水晶：中間高、旁邊往外斜，腳下一堆碎冰"""
    rng = np.random.default_rng(seed + 90)
    g = []
    for i in range(n):
        out = 0 if i == 0 else rng.uniform(0.14, 0.42) * size
        a = i * 2.4 + rng.uniform(-0.4, 0.4)
        h = size * (1.0 if i == 0 else rng.uniform(0.35, 0.78))
        c = crystal(h, h * rng.uniform(0.11, 0.16), other if other and i % 3 == 2 else tint, seed * 13 + i, bright=bright * rng.uniform(0.75, 1.1))
        c.turn(lean * (out / size) * 2.0 * rng.uniform(0.8, 1.3), 1).turn(a).move(np.cos(a) * out, np.sin(a) * out, 0)
        g.append(c)
    for i in range(4):
        a = rng.uniform(0, 6.28)
        g.append(kit.rock(size * rng.uniform(0.10, 0.2) * V(1, 1, 0.7), seed + i, 1, 8, 'ice', '#d8f2fa', 0.4).move(np.cos(a) * size * 0.4, np.sin(a) * size * 0.4, 0))
    return join(g).on_vertices()


def ice_arch(wide, high, thick=0.7, deep=1.0, seed=0):
    """冰拱門：腳在 x = ±wide / 2，粗糙、底下掛著冰柱"""
    a = np.linspace(0, np.pi, 15)
    path = np.column_stack([-np.cos(a) * wide / 2, 0 * a, np.sin(a) ** 0.72 * high])
    path[[0, -1], 2] = -0.6
    rng = np.random.default_rng(seed)
    path[1:-1] += rng.normal(0, 0.05, (13, 3))

    def shape(p):
        d = chain(p * [1, thick / deep, 1], path * [1, thick / deep, 1], thick * (1.12 - 0.35 * np.sin(a)), 0.3)
        return d - 0.16 * kit.N0(p + seed * 5, 0.9, 2) - 0.05 * kit.N0(p + seed, 2.4, 1)
    m = wide / 2 + thick * 1.6
    g = sc.carve(shape, (-m, -deep * 1.7, -0.7), (m, deep * 1.7, high + thick * 1.6), 0.21, 'ice', 1.0, 30)
    g.tint = blend(smooth(0.0, high, g.p[:, 2]), hexa('#6fb7cf'), hexa('#d9eff6')) * (1 + 0.12 * kit.N0(g.p, 1.1, 2))[:, None]
    g.dust(1.0, 0.35, 0.75, seed)
    out = [g]
    for k in range(3, 12):
        for e in (-0.3, 0.35):
            q = path[k] + V(rng.uniform(-0.15, 0.15), e * deep, -thick * 0.62)
            l = rng.uniform(0.18, 0.62)
            out.append(tube(np.array([q + V(0, 0, 0.1), q - V(0, 0, l * 0.4), q - V(0, 0, l)]), [0.055, 0.032, 0.003], 6, 'ice', hexa('#cfeaf4'), caps=None))
    return join(out).on_vertices()


# ── 風車 ──
def mill_tower(R=2.15, door=1.36, seed=0):
    """八角形的石座、往上收的木板塔身、會轉的帽子。通道沿著 y 穿過去；塔的中心在原點"""
    g = []
    n = 8
    a = (np.arange(n + 1) + 0.5) / n * 2 * np.pi - np.pi / 2
    base = 2.75
    corner = lambda r, z: np.column_stack([np.cos(a) * r, np.sin(a) * r, np.full(n + 1, z)])
    lo = corner(R / np.cos(np.pi / n), 0)
    for i in range(n):
        p, q = lo[i], lo[i + 1]
        d = unit(q - p)
        W = v.Wall(p, d, V(d[1], -d[0], 0))
        wide = np.linalg.norm(q - p)
        through = abs(np.cos((a[i] + a[i + 1]) / 2)) < 0.2
        hole = [(wide / 2 - door / 2 - 0.02, -0.4, wide / 2 + door / 2 + 0.02, 1.62)] if through else []
        v.stone_rows(W, 0, wide, -1.4, base, seed=i + 40, course=0.34, lo=0.35, hi=0.8, out=0.06, holes=hole)
        if through:
            # 門洞：木頭過梁和門框
            for s in (-1, 1):
                W.beam((wide / 2 + s * (door / 2 + 0.10), -0.1), (wide / 2 + s * (door / 2 + 0.10), 1.55), 0.20, 0.10, 0.4, seed=i + s)
            W.beam((wide / 2 - door / 2 - 0.34, 1.66), (wide / 2 + door / 2 + 0.34, 1.66), 0.26, 0.12, 0.44, seed=i + 9)
        elif i % 2 == 0:
            v.window(W, wide / 2, 1.55, 0.62, 0.8, i + 3, '#a4574b', 1.0)
        g += W.parts
    # 石座上面一圈木頭平台和欄杆
    r1 = R + 0.55
    deck = lathe([(0, base - 0.02), (r1, base - 0.02), (r1, base + 0.10), (0, base + 0.10)], n, 'wood', hexa('#a68c78'), 30).turn(np.pi / n)
    g.append(deck)
    ring = corner(r1 / np.cos(np.pi / n) - 0.1, base + 0.1)
    for i in range(n):
        for k in np.linspace(0, 1, 4)[:-1]:
            q = ring[i] + (ring[i + 1] - ring[i]) * k
            g.append(beam(q, q + V(0, 0, 0.72), 0.08, 0.08, seed=i * 5 + int(k * 9)))
        g.append(beam(ring[i] + V(0, 0, 0.72), ring[i + 1] + V(0, 0, 0.72), 0.11, 0.08, seed=i + 70))
        g.append(beam(ring[i] + V(0, 0, 0.38), ring[i + 1] + V(0, 0, 0.38), 0.05, 0.06, seed=i + 80))
        g.append(pillow(ring[i] + V(0, 0, 0.76), ring[i + 1] + V(0, 0, 0.76), 0.12, 0.05, i))
        # 斜撐
        m = corner(R / np.cos(np.pi / n), base - 0.85)[i]
        g.append(beam(m, ring[i] + V(0, 0, -0.1), 0.12, 0.14, seed=i + 90))
    # 塔身：直的木板，往上收
    r2, r3, z2, z3 = R * 0.93, R * 0.66, base + 0.1, 6.5
    rng = np.random.default_rng(seed + 5)
    b0, b1 = corner(r2 / np.cos(np.pi / n), z2), corner(r3 / np.cos(np.pi / n), z3)
    for i in range(n):
        o = unit((b0[i] + b0[i + 1]) / 2 * [1, 1, 0])
        k = 6
        C = []
        for j in range(k):
            u0, u1 = j / k + 0.008, (j + 1) / k - 0.008
            lift = rng.uniform(0, 0.03)
            C.append([(b0 if e < 4 else b1)[i] * (1 - (u1 if e & 1 else u0)) + (b0 if e < 4 else b1)[i + 1] * (u1 if e & 1 else u0) + o * (lift + (0.0 if e >> 1 & 1 else 0.07)) for e in range(8)])
        g.append(blocks(np.array(C), 0.012, 'wood', kit.wood_tint(rng, k, '#c0796a', 0.13), 2, seed=i))
        g.append(beam(b0[i] * [1.03, 1.03, 1], b1[i] * [1.03, 1.03, 1], 0.16, 0.16, seed=i + 30, base='#ece3d2'))
    for i in (0, 2, 4, 6):
        p, q = (b0[i] * 0.45 + b1[i] * 0.55), (b0[i + 1] * 0.45 + b1[i + 1] * 0.55)
        d = unit(q - p)
        W = v.Wall(p + V(d[1], -d[0], 0) * 0.05, d, V(d[1], -d[0], 0))
        v.window(W, np.linalg.norm(q - p) / 2, 0.0, 0.5, 0.72, i + 13, None, 1.0)
        g += W.parts
    # 帽子：圓頂木瓦，一圈一圈，蓋著雪
    top = r3 + 0.34
    dome = [(top * np.cos(q) ** 0.8, z3 + 0.05 + 1.75 * np.sin(q)) for q in np.linspace(0, np.pi / 2, 9)]
    for (ra, za), (rb, zb) in zip(dome[:-1], dome[1:]):
        m = max(8, int(2 * np.pi * ra / 0.34))
        q = np.linspace(0, 2 * np.pi, m + 1)
        t = kit.wood_tint(rng, m, '#6d5a55', 0.16)
        C = []
        for j in range(m):
            row = []
            for e in range(8):
                ang = q[j] + 0.012 if not e & 1 else q[j + 1] - 0.012
                r, z = (rb, zb) if e >> 1 & 1 else (ra, za)
                lift = 0.07 if e >> 2 & 1 else 0.0
                low = -0.10 if not e >> 1 & 1 else 0.0
                row.append((np.cos(ang) * (r + lift + 0.02), np.sin(ang) * (r + lift + 0.02), z + low + lift * 0.4))
            C.append(row)
        g.append(blocks(np.array(C), 0.010, 'wood', t, 1, seed=int(za * 9)).dust(0.95, 0.25, 0.62, int(za * 7)))
    g += [lathe([(0, z3 + 1.7), (0.10, z3 + 1.72), (0.13, z3 + 1.86), (0.06, z3 + 2.0), (0.03, z3 + 2.4), (0, z3 + 2.42)], 12, 'metal', hexa('#c9a45c') * 1.8)]
    return join(g).on_vertices()


def sails(R=5.3, wide=1.12, n=4, cloth=('#c8463c', '#efe6d4')):
    """風車的葉片：繞著 y 軸轉，正面朝 -y，軸心在原點。回傳（碰撞, 零件）"""
    s, g = lane.Solid(), []
    hub = [(0, -0.42), (0.16, -0.40), (0.24, -0.30), (0.30, -0.12), (0.30, 0.5), (0, 0.5)]
    g.append(lathe(hub, 16, 'metal', hexa('#5d6068')).turn(-np.pi / 2, 0).scale((1, 1, 1)))
    for i in range(n):
        a = i / n * 2 * np.pi
        m = kit.rot(a, 1)
        q = [beam((0, 0, 0.2), (0, 0, R - 0.02), 0.13, 0.13, seed=i, base='#ece3d2', wobble=0.0)]
        x0, x1 = -0.16, wide - 0.16
        zs = np.linspace(1.15, R - 0.06, 9)
        q += [beam((x0, 0.0, z), (x1, 0.0, z), 0.05, 0.06, seed=i * 9 + k, base='#ece3d2', wobble=0.0, cuts=1) for k, z in enumerate(zs)]
        q += [beam((x, 0.0, zs[0]), (x, 0.0, zs[-1]), 0.06, 0.06, seed=i * 9 + 50, base='#ece3d2', wobble=0.0) for x in (x0, x1)]
        # 帆布：一格一格鼓起來
        for k in range(8):
            u, w = np.meshgrid(np.linspace(0, 1, 5), np.linspace(0, 1, 5))
            p = np.stack([x0 + (x1 - x0) * u, 0.035 + 0.07 * np.sin(np.pi * u) * np.sin(np.pi * w), zs[k] + (zs[k + 1] - zs[k]) * w], -1)
            c = surface(p, 'cloth', tint=hexa(cloth[k // 2 % 2]))
            b = c.copy()
            b.f, b.n = b.f[:, ::-1], -b.n
            q += [c, b]
        part = join(q)
        part.p, part.n = part.p @ m.T, part.n @ m.T
        g.append(part)
        # 碰撞：一塊薄板，下緣削圓一點，掃到球是往旁邊推
        c = kit.corners((x0 - 0.03, -0.07, 0.9), (x1 + 0.03, 0.10, R))
        s.add(c @ m.T, np.array([[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]), 'rail')
    return s, join(g)


# ── 飛靶 ──
def gallows(R, tall, ground, gate=1.4):
    """吊靶子的木架：兩邊各兩根斜斜的腳、上面一根橫梁。原點是靶心，`ground` 是地面的高度；右邊（+x）那兩隻腳張得比較開，球道從中間穿過去。回傳（零件, 擋球的柱子）"""
    x, top, foot = R + 1.55, tall + 0.12, ground - 0.7
    legs, g = [], [beam((-x - 0.5, 0, top), (x + 0.5, 0, top), 0.26, 0.28, seed=5)]
    for s, wide, high in ((-1, 0.95, 1.05), (1, gate, 1.75)):
        legs += [beam((s * x, 0.0, top + 0.15), (s * (x + 0.25), e * wide, foot), 0.22, 0.22, seed=int(s * 3 + e) + 9) for e in (-1, 1)]
        k = (top + 0.15 - ground - high) / (top + 0.15 - foot)          # 兩隻腳中間的橫木
        g += [beam((s * (x + 0.25 * k), -wide * k - 0.08, ground + high), (s * (x + 0.25 * k), wide * k + 0.08, ground + high), 0.14, 0.14, seed=7 + s),
              beam((s * (x - 1.2), 0, top - 0.05), (s * (x + 0.04), 0, top - 1.25), 0.14, 0.14, seed=11 + s)]
    g.append(tube(np.array([(-0.16, 0, tall + 0.02), (0.16, 0, tall + 0.02)]), 0.20, 14, 'metal', 0.35))
    g.append(kit.snow_on(np.column_stack([np.linspace(-x - 0.45, x + 0.45, 24), np.zeros(24), np.full(24, top + 0.14)]), 0.30, 0.14, 6))
    return join([*legs, *g]).on_vertices(), legs


STONES = ('#c8403a', '#e8b53a')


def curling(tint, r=0.34):
    """冰壺：花崗岩的身體、磨亮的一圈、彩色的把手。回傳（零件, 從上面看的輪廓）"""
    k = r / 0.305
    body = lathe([(0, 0.006), (0.16, 0.006), (0.22, 0.02), (0.285, 0.065), (0.303, 0.12), (0.285, 0.18), (0.22, 0.225), (0.10, 0.238), (0, 0.238)], 40, 'stone', hexa('#a9b2bd'), 60)
    band = lathe([(0.300, 0.085), (0.3085, 0.10), (0.3085, 0.145), (0.300, 0.16)], 40, 'gloss', hexa('#dfe6ec'), 60)
    cap = lathe([(0, 0.232), (0.125, 0.232), (0.125, 0.252), (0.10, 0.266), (0, 0.266)], 28, 'gloss', hexa(tint), 45)
    neck = tube(kit.spline(np.array([(-0.05, 0, 0.25), (-0.055, 0, 0.32), (-0.01, 0, 0.352), (0.13, 0, 0.350)]), step=0.02), 0.026, 10, 'gloss', hexa(tint))
    g = join([body, band, cap, neck])
    g.p = g.p * k
    a = np.linspace(0, 2 * np.pi, 21)[:-1]
    return g.on_vertices(), np.column_stack([np.cos(a) * r, np.sin(a) * r, 0 * a])


def target(R, hole, tall):
    """稻草編的大圓靶，中間一個洞，兩條粗繩吊在上面 `tall` 公尺的地方。站在 x-z 平面、正面朝 -y，靶心在原點"""
    g = []
    edge = np.linspace(hole, R, 6)
    rings = list(zip(edge[:-1], edge[1:], ('#e9c54a', '#c8463c', '#efe6d4', '#3e6fa8', '#efe6d4')))
    a = np.linspace(0, 2 * np.pi, 65)
    for i, (r0, r1, c) in enumerate(rings):
        # 每一圈是編起來的稻草繩
        k = max(2, int(round((r1 - r0) / 0.095)))
        for j in range(k):
            r = r0 + (j + 0.5) * (r1 - r0) / k
            t = hexa(c) * (0.86 + 0.24 * ((j * 7 + i * 3) % 5) / 4)
            g.append(tube(np.column_stack([np.cos(a) * r, 0 * a - 0.02, np.sin(a) * r]), 0.056, 7, 'cloth', t, caps=None, twist=2.0, seed=i * 9 + j))
    # 背板和外框
    g.append(kit.plate(Point(0, 0).buffer(R + 0.04, 24).difference(Point(0, 0).buffer(hole - 0.02, 20)), 0.02, 0.16, 'wood', hexa('#b99a78')))
    g.append(tube(np.column_stack([np.cos(a) * (R + 0.06), 0 * a + 0.05, np.sin(a) * (R + 0.06)]), 0.12, 10, 'wood', hexa('#8d6e58'), caps=None))
    g.append(tube(np.column_stack([np.cos(a) * hole, 0 * a + 0.04, np.sin(a) * hole]), 0.07, 8, 'gloss', hexa('#c8463c'), caps=None))
    top = np.array([(np.cos(q) * (R + 0.06), 0.05, np.sin(q) * (R + 0.06) + 0.10) for q in np.linspace(2.5, 0.64, 15)])
    g.append(kit.snow_on(top, 0.26, 0.13, 4, up=np.column_stack([np.cos(np.linspace(2.5, 0.64, 15)) * 0.4, 0 * top[:, 1], np.sin(np.linspace(2.5, 0.64, 15))]), side=np.tile(V(0, 1, 0), (15, 1))))
    for s in (-1, 1):
        q = V(s * np.cos(0.95) * (R + 0.06), 0.05, np.sin(0.95) * (R + 0.06))
        g += [tube(np.array([q, V(s * 0.05, 0.05, tall)]), 0.055, 8, 'cloth', hexa('#b99a6c'), twist=2.5), tube(np.array([q + V(-0.13, 0, -0.10) * s, q + V(0.13, 0, 0.10) * s]), 0.10, 8, 'cloth', hexa('#a98a5c'), twist=2.5)]
    z = hole + 0.38
    x = np.sqrt(R * R - z * z) - 0.06
    g += [beam((-x, 0.22, e * z), (x, 0.22, e * z), 0.16, 0.18, seed=5 + e) for e in (-1, 1)]
    return join(g).on_vertices()


# ── 雪怪 ──
SKIN = '#7fa3c4'
FUR = '#eef4f8'
SHADE = '#a9c2d8'
SCARF = ('#c43d3a', '#f0e6d2')
# 上面那半個頭繞著這條軸點頭
NECK = V(0, 4.4, 1.7)


def tufts(p, n, seed=0, size=0.17):
    """毛：順著往下長的一撮一撮，讓表面有高低"""
    q = np.column_stack([p[:, 0], p[:, 1], p[:, 2] * 0.42 + 0.25 * np.sin(p[:, 0] * 1.7 + p[:, 1] * 1.3)]) + seed * 4.1
    ridge = 1 - np.abs(kit.N0(q, 1.55, 2)) * 1.9
    return size * (ridge - 0.55) + 0.05 * kit.N0(q, 4.2, 1)


def coat(g, count, seed=0, size=0.62, way=(0, 0.35, -1), keep=None, tone=1.0):
    """在模型的表面種上一撮一撮的毛：彎彎的、尖端翹起來，順著 `way` 倒。`keep(p, n)`：哪裡要長"""
    rng = np.random.default_rng(seed + 70)
    t = g.p[g.f]
    area = np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
    i = rng.choice(len(t), count * 4, p=area / area.sum())
    a, b = np.sqrt(rng.random(len(i))), rng.random(len(i))
    at = t[i, 0] * (1 - a)[:, None] + t[i, 1] * (a * (1 - b))[:, None] + t[i, 2] * (a * b)[:, None]
    n = unit(g.n[g.f[i]].mean(1))
    ok = np.ones(len(at), bool) if keep is None else keep(at, n)
    # 不要擠在一起
    from scipy.spatial import cKDTree
    free = np.flatnonzero(ok)
    near = cKDTree(at[free]).query_pairs(size * 0.42, output_type='ndarray')
    drop = np.zeros(len(free), bool)
    for u, w in near[np.argsort(near[:, 1])]:
        if not drop[u]:
            drop[w] = True
    pick = free[~drop][:count]
    at, n = at[pick], n[pick]
    k = len(at)
    d = np.asarray(way(at) if callable(way) else np.tile(np.asarray(way, float), (k, 1)), float) + rng.normal(0, 0.28, (k, 3))
    d = d - n * (d * n).sum(-1, keepdims=True)
    d = unit(d + 1e-6)
    side = unit(np.cross(n, d))
    long = size * rng.uniform(0.75, 1.3, k)
    # 一撮毛的剖面：五圈，每圈五個點
    rows = np.array([(-0.10, -0.06, 0.55), (0.16, 0.13, 1.0), (0.48, 0.19, 0.86), (0.80, 0.20, 0.44)])          # 往前, 往外, 多寬
    q = np.array([0.0, 0.9, 2.1, np.pi * 2 - 2.1, np.pi * 2 - 0.9])
    P = np.zeros((k, len(rows) * 5 + 1, 3))
    N = np.zeros_like(P)
    curl = rng.uniform(-0.18, 0.18, k)
    for r, (f, o, w) in enumerate(rows):
        c = at + (d * f + side * (curl * f * f)[:, None] + n * o) * long[:, None]
        for j, ang in enumerate(q):
            e = side * np.sin(ang) * 0.24 + n * np.cos(ang) * 0.13
            P[:, r * 5 + j] = c + e * (w * long)[:, None]
            N[:, r * 5 + j] = side * np.sin(ang) + n * np.cos(ang) * 1.6
    P[:, -1] = at + (d * 1.12 + side * (curl * 1.2)[:, None] + n * 0.27) * long[:, None]
    N[:, -1] = d + n
    idx = np.arange(len(rows) * 5).reshape(-1, 5)
    f = [(idx[r, j], idx[r, (j + 1) % 5], idx[r + 1, (j + 1) % 5], idx[r + 1, j]) for r in range(len(rows) - 1) for j in range(5)]
    f = np.array([x for a_, b_, c_, d_ in f for x in ((a_, b_, c_), (a_, c_, d_))] + [(idx[-1, j], idx[-1, (j + 1) % 5], len(rows) * 5) for j in range(5)])
    m = P.shape[1]
    F = (f[None] + (np.arange(k) * m)[:, None, None]).reshape(-1, 3)
    out = Part(P.reshape(-1, 3), F, unit(N.reshape(-1, 3)), None, 'cloth')
    out.uv = np.tile(np.r_[np.column_stack([np.tile(np.arange(5) / 5, len(rows)), np.repeat(rows[:, 0], 5)]), [[0.5, 1.1]]], (k, 1)) * 0.5
    shade_ = np.r_[np.repeat([0.0, 0.42, 0.78, 1.0], 5), 1.0]
    col = blend(np.tile(shade_, k), hexa(SHADE) * 0.86, hexa(FUR))
    out.tint = col * np.repeat(tone * rng.uniform(0.88, 1.06, k), m)[:, None]
    return kit.fix(out)


def fur_tint(p, n, seed=0):
    q = np.column_stack([p[:, 0], p[:, 1], p[:, 2] * 0.42 + 0.25 * np.sin(p[:, 0] * 1.7 + p[:, 1] * 1.3)]) + seed * 4.1
    ridge = np.clip(1 - np.abs(kit.N0(q, 1.55, 2)) * 1.9, 0, 1)
    return blend(np.clip(0.15 + 0.85 * ridge + 0.12 * n[:, 2], 0, 1), hexa(SHADE), hexa(FUR))


def _head(p):
    """上半個頭：頭頂、眉骨、鼻子和上嘴唇（底面是平的）"""
    d = ball(p, (0, 3.0, 3.35), (2.85, 2.55, 2.35))
    d = weld(d, ball(p, (0, 1.0, 2.25), (2.05, 1.45, 1.05)), 0.7)
    for s in (-1, 1):
        d = weld(d, ball(p, (s * 1.95, 1.9, 2.35), (1.05, 1.1, 0.95)), 0.6)          # 臉頰
        d = weld(d, limb(p, (s * 0.35, 0.62, 3.92), (s * 1.75, 0.98, 3.78), 0.40, 0.34), 0.45)      # 眉骨
        d = cut(d, ball(p, (s * 1.02, 0.42, 3.22), (0.66, 0.52, 0.50)), 0.35)                       # 眼窩
        d = weld(d, ball(p, (s * 1.02, 0.98, 3.20), (0.60, 0.52, 0.52)), 0.12)                      # 眼皮
        d = weld(d, ball(p, (s * 2.75, 3.4, 3.55), (0.42, 0.62, 0.72)), 0.35)                       # 耳朵
    d = weld(d, ball(p, (0, -0.28, 2.62), (0.62, 0.42, 0.40)), 0.25)                                # 鼻頭
    for s in (-1, 1):
        d = cut(d, ball(p, (s * 0.24, -0.66, 2.52), (0.15, 0.20, 0.17)), 0.08)
    # 嘴巴裡挖空，底下切平
    d = cut(d, ball(p, (0, 0.9, 1.25), (1.62, 1.9, 0.62)), 0.18)
    return np.maximum(d, 1.36 - p[:, 2])


def _face(p):
    """哪裡是沒有毛的臉皮：0 是毛、1 是皮膚"""
    a = ball(p, (0, 0.4, 2.9), (1.95, 1.7, 1.38))
    return 1 - smooth(-0.10, 0.34, a + 0.16 * kit.N0(p, 1.6, 2))


def yeti_head():
    """會點頭的上半個頭：打呼的時候嘴巴一開一合"""
    def shape(p):
        d = _head(p)
        return d - tufts(p, None, 1, 0.09) * (1 - _face(p))
    g = sc.carve(shape, (-3.7, -1.1, 1.2), (3.7, 6.0, 6.3), 0.155, 'cloth')
    g.uv = g.uv * 1.4

    def col(p, n):
        k = _face(p)
        skin = hexa(SKIN) * (0.84 + 0.22 * smooth(2.0, 3.6, p[:, 2]) + 0.10 * kit.N0(p, 1.9, 2))[:, None]
        # 鼻頭深一點、眼皮和鼻翼暖一點
        nose = 1 - smooth(-0.05, 0.10, ball(p, (0, -0.34, 2.62), (0.60, 0.40, 0.36)))
        skin = blend(nose, skin, hexa('#3f5877'))
        lid = np.maximum(*(1 - smooth(-0.10, 0.12, ball(p, (s * 1.02, 0.80, 3.22), (0.56, 0.5, 0.46))) for s in (-1, 1)))
        skin = blend(lid * 0.6, skin, hexa('#9dbdd8'))
        inside = smooth(-0.2, 0.05, -ball(p, (0, 0.9, 1.25), (1.72, 2.0, 0.72))) * smooth(0.0, -0.4, n[:, 2])
        out = blend(k, fur_tint(p, n, 1), skin)
        return blend(np.clip(inside, 0, 1), out, hexa('#8c3f4d'))
    g = dye(g, col)
    out = lambda q: unit((q - V(0, 0.6, 2.9)) * [1, 0.35, 1]) * [1, 0.2, 0.8] + V(0, 0.55, -0.45)          # 從臉往外長
    parts = [g, coat(g, 620, 1, 0.66, out, lambda q, n: (_face(q) < 0.45) & (q[:, 2] > 1.62) & (n[:, 2] > -0.35) & ~((q[:, 2] > 4.75) & (np.hypot(q[:, 0], q[:, 1] - 3.2) < 1.55)))]
    # 閉著的眼睛：往下彎的一條線和睫毛
    for s in (-1, 1):
        q = np.linspace(-1, 1, 11)
        c = V(s * 1.02, 0.80, 3.22)
        arc = np.column_stack([c[0] + q * 0.44, 0 * q, c[2] - 0.17 + 0.13 * q**2])
        arc[:, 1] = [_front(x, z) - 0.015 for x, _, z in arc]
        parts.append(tube(arc, 0.032, 7, 'gloss', hexa('#22324a'), caps='gloss'))
        for k in (0.5, 2.5, 5, 7.5, 9.5):
            b = np.array([np.interp(k, np.arange(11), arc[:, i]) for i in range(3)])
            e = b + V((k / 10 - 0.5) * 0.18, -0.08, -0.15)
            parts.append(tube(np.array([b, (b + e) / 2 - V(0, 0.015, 0), e]), [0.018, 0.014, 0.004], 5, 'gloss', hexa('#22324a'), caps=None))
        # 眉毛：兩撮翹起來的長毛
        for k in range(7):
            b = V(s * (0.45 + k * 0.2), 0.42 + 0.02 * k, 4.12 - 0.012 * k**2)
            b[1] = _front(b[0], b[2]) + 0.06
            e = b + V(s * (0.10 + 0.05 * k), -0.16, 0.20 - 0.045 * k)
            parts.append(tube(np.array([b, (b + e) / 2 + V(0, 0, 0.05), e]), [0.085, 0.065, 0.008], 6, 'cloth', hexa(FUR) * 0.95, caps=None))
    # 上排牙齒：中間兩顆大的、旁邊尖牙。閉著的時候要真的咬到舌頭（縫比球小），看起來才是過不去的
    for x, h, r in ((-1.24, 0.78, 0.20), (-0.80, 0.50, 0.22), (-0.28, 0.69, 0.27), (0.28, 0.69, 0.27), (0.80, 0.50, 0.22), (1.24, 0.78, 0.20)):
        y = -0.16 + 0.36 * (abs(x) / 1.3) ** 2
        sharp = abs(x) > 1
        t = lathe([(0.0, -h), (r * (0.14 if sharp else 0.70), -h * (0.96 if sharp else 0.98)), (r * (0.55 if sharp else 0.93), -h * (0.55 if sharp else 0.80)), (r, 0), (r * 0.9, 0.30)], 10, 'gloss', hexa('#f4ead2')).scale((1, 0.72, 1)).move(x, y, 1.50)
        t.tint *= (0.80 + 0.20 * smooth(1.55, 1.2, t.p[:, 2]))[:, None]
        parts.append(t)
    # 角：往外往上彎，一圈一圈的紋
    for s in (-1, 1):
        t = np.linspace(0, 1, 24)
        path = np.column_stack([s * (1.75 + 1.45 * np.sin(t * 1.9)), 2.9 - 0.25 * t, 5.0 + 1.75 * t + 0.35 * np.sin(t * 3)])
        r = 0.50 * (1 - t) ** 0.72 + 0.03
        r = r * (1 + 0.055 * np.sin(t * 46) * (1 - t))
        h = tube(path, r, 14, 'clay', hexa('#e6d3ac'), caps='clay')
        h.tint = blend(smooth(5.0, 7.0, h.p[:, 2]), hexa('#e2cfa6'), hexa('#8f7657')) * (1 + 0.16 * np.sin(np.linalg.norm(h.p - path[0], axis=1) * 11))[:, None]
        parts.append(h)
    parts += list(kit.flat(nightcap()))
    return join(parts)


def _front(x, z):
    """臉的表面在這個 (x, z) 的 y 是多少（從前面往後找）"""
    y = np.linspace(-1.2, 3.0, 240)
    p = np.column_stack([np.full(240, x), y, np.full(240, z)])
    d = _head(p)
    i = int(np.argmax(d < 0))
    return float(y[i]) if d[i] < 0 else 0.0


def nightcap():
    """睡帽：紅白條紋的毛線帽，尖端垂到一邊，掛著毛球"""
    t = np.linspace(0, 1, 34)
    path = np.array([(0.1, 3.1, 5.05), (0.15, 3.25, 5.75), (0.55, 3.4, 6.45), (1.45, 3.3, 6.75), (2.35, 3.0, 6.30), (2.85, 2.7, 5.35), (2.95, 2.55, 4.75)])
    path = kit.spline(path, n=34)
    r = np.interp(t, [0, 0.12, 0.35, 0.65, 0.9, 1], [1.62, 1.55, 1.15, 0.62, 0.26, 0.12])
    a = np.linspace(0, 2 * np.pi, 41)
    d, x, u = kit.frames(path, (0, 1, 0))
    rib = 1 + 0.022 * np.cos(a * 20)
    fold = 1 + 0.05 * np.sin(t * 26 + 1)[:, None] * np.cos(a * 2 + 0.6)[None]
    p = path[:, None] + (x[:, None] * np.cos(a)[None, :, None] + u[:, None] * np.sin(a)[None, :, None]) * (r[:, None] * rib[None] * fold)[..., None]
    g = surface(p, 'cloth')
    if (g.n * (g.p - np.repeat(path, 41, 0))).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    band = np.repeat((np.floor(t * 9).astype(int) % 2), 41)
    g.tint = np.where(band[:, None] == 0, hexa(SCARF[0]), hexa(SCARF[1])) * (0.80 + 0.24 * np.tile(np.cos(a * 20) * 0.5 + 0.5, 34))[:, None]
    out = [g]
    # 帽沿：一圈蓬蓬的毛
    q = np.linspace(0, 2 * np.pi, 27)[:-1]
    for i, k in enumerate(q):
        c = path[0] + (x[0] * np.cos(k) + u[0] * np.sin(k)) * 1.66 - d[0] * 0.02
        out.append(puff(0.34 + 0.05 * np.sin(i * 2.3), i).move(*c))
    out.append(puff(0.52, 77, 2).move(*(path[-1] - V(0, 0, 0.36))))
    return out


def puff(r, seed=0, level=2):
    """一團毛"""
    p, f = kit.ico(level)
    p = p * (1 + 0.20 * kit.N0(p * 2.2 + seed * 3.7, 1.0, 2))[:, None] * r
    g = kit.mesh(p, f, 'cloth', 180)
    g.tint[:] = blend(smooth(-0.6, 0.7, g.n[:, 2]), hexa('#c3d3e2'), hexa('#f7f8f8'))
    return g


def _body(p):
    """趴著的身體、後腦勺後面的背、墊在下巴底下的左手"""
    d = ball(p, (0, 9.6, 2.0), (5.0, 6.0, 4.2))
    d = weld(d, ball(p, (0, 5.4, 1.9), (3.9, 2.6, 2.7)), 1.2)
    d = weld(d, chain(p, [V(-3.4, 6.2, 2.4), V(-4.9, 3.4, 1.4), V(-4.2, 1.2, 0.80), V(-3.05, 0.55, 0.50)], (1.5, 1.22, 1.0, 0.84), 0.5), 0.9)
    d = weld(d, chain(p, [V(3.4, 6.2, 2.6), V(5.9, 4.2, 2.05), V(7.7, 1.3, 1.25), V(8.9, -1.4, 0.55)], (1.6, 1.30, 1.10, 0.98), 0.5), 0.9)
    return d


# 手臂上的滑道：從肩膀到手腕
ARM = np.array([(4.05, 5.45, 4.10), (5.15, 4.80, 3.72), (6.1, 3.85, 3.24), (7.05, 2.45, 2.70), (7.85, 0.85, 2.14), (8.55, -0.85, 1.56), (9.0, -2.0, 1.12), (9.165, -2.89, 0.66)])
TRACK = kit.spline(ARM, step=0.2)
PALM = V(9.75, -4.75, 0.72)


def _groove(p, wide=0.72):
    """滑道的溝：小於 0 的地方要挖掉。一直挖進手心裡面一點，接頭才不會有尖角冒出來"""
    way = unit((PALM - TRACK[-1]) * [1, 1, 0])
    more = [TRACK[-1] + way * d for d in (0.3, 0.65)]
    track = np.vstack([TRACK, [(*q[:2], float(palm_floor(q[0], q[1]))) for q in more]])
    line = shapely.LineString(track[:, :2])
    q = shapely.points(p[:, :2])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(track[:, :2], axis=0), axis=1))]
    at = shapely.line_locate_point(line, q)
    z = np.interp(at, s, track[:, 2])
    return np.maximum(shapely.distance(line, q) - wide - 0.10 * smooth(1.5, 0.8, s[-1] - at), z - 0.06 - p[:, 2])


def _slide(p, wide=0.95):
    q = shapely.points(p[:, :2])
    end = shapely.LineString([ARM[-2, :2], ARM[-1, :2], PALM[:2]])          # 出口：這裡低，毛更不能擋在路上
    return ((shapely.distance(shapely.LineString(ARM[:, :2]), q) < wide) & (p[:, 2] > 0.9)) | ((shapely.distance(end, q) < wide) & (p[:, 2] > 0.3))


def _jaw(p):
    """下巴：舌頭兩旁的下嘴唇，前面留開口"""
    d = ball(p, (0, 2.0, 0.55), (2.35, 2.35, 0.95))
    d = cut(d, ball(p, (0, 1.0, 1.35), (1.45, 3.2, 0.72)), 0.2)
    d = cut(d, sc.block(p, (0, -0.6, 1.2), (1.02, 1.6, 0.62), 0.2), 0.12)
    return d


def yeti_body():
    """不會動的部分：身體、手臂、下巴、棉被"""
    def shape(p):
        return np.maximum(_body(p) - tufts(p, None, 2, 0.11), -_groove(p))
    g = sc.carve(shape, (-7.2, -3.1, -1.0), (10.6, 16.2, 6.7), 0.24, 'cloth')
    g.uv = g.uv * 1.4
    g = dye(g, lambda p, n: fur_tint(p, n, 2) * (0.86 + 0.14 * smooth(-0.6, 1.4, p[:, 2]))[:, None])
    j = sc.carve(lambda p: _jaw(p) - tufts(p, None, 3, 0.10) * smooth(0.6, 0.0, p[:, 2]), (-2.8, -0.8, -0.6), (2.8, 4.8, 1.7), 0.13, 'cloth')

    def col(p, n):
        inside = smooth(0.10, -0.12, ball(p, (0, 1.0, 1.35), (1.45, 3.2, 0.72))) * smooth(-0.1, 0.3, n[:, 2])
        skin = hexa(SKIN) * (0.80 + 0.24 * smooth(0.1, 0.9, p[:, 2]) + 0.10 * kit.N0(p, 1.9, 2))[:, None]
        bare = smooth(0.02, 0.22, p[:, 2]) * smooth(2.2, 1.7, np.abs(p[:, 0]))
        return blend(np.clip(inside, 0, 1), blend(bare, fur_tint(p, n, 3), skin), hexa('#7c3444'))
    j = dye(j, col)
    under = lambda q: (np.abs(q[:, 0]) < 5.3) & (q[:, 1] > 7.3) & (q[:, 2] > 0.6)          # 棉被蓋住的地方
    hidden = lambda q: ball(q, (0, 3.0, 3.35), (2.75, 2.45, 2.25)) < 0
    parts = [g, j, coat(g, 1500, 2, 0.74, lambda q: np.tile(V(0, -0.25, -1), (len(q), 1)) + 0.5 * unit(q - V(0, 9, 2)) * [1, 0.4, 0], lambda q, n: (q[:, 2] > 0.05) & (n[:, 2] > -0.45) & ~under(q) & ~hidden(q) & ~_slide(q, 1.08)),
             coat(j, 90, 3, 0.42, (0, -0.3, -1), lambda q, n: (q[:, 2] > 0.05) & (q[:, 2] < 0.62) & (np.abs(q[:, 0]) > 1.25))]
    for x, h in ((-1.42, 0.40), (1.42, 0.40), (-1.55, 0.26), (1.55, 0.26)):
        y = -0.02 if h > 0.3 else 0.62
        parts.append(lathe([(0, h), (0.05, h * 0.94), (0.12, h * 0.4), (0.15, 0), (0.13, -0.2)], 9, 'gloss', hexa('#f4ead2')).move(x, y, 1.06))
    # 左手的手指從下巴旁邊露出來
    for i in range(4):
        x = -3.95 + i * 0.60
        y = 0.10 - 0.20 * np.sin((i + 0.6) / 4 * np.pi)
        parts += finger([(x + 0.12, y + 0.55, 0.62), (x, y - 0.10, 0.74), (x - 0.02, y - 0.62, 0.52), (x - 0.02, y - 0.86, 0.24)], 0.31 - 0.02 * (i == 0))
    parts.append(quilt(lambda p: _body(p) - 0.12))
    return join(parts).on_vertices()


def finger(path, r, nail=1):
    """一根手指：藍灰色的皮膚、指節有皺紋、短短的指甲。`nail`：指甲在上面（1）還是下面（-1）"""
    path = kit.spline(np.array(path, float), n=16)
    across = unit(np.cross(path[8] - path[0], path[-1] - path[8]))          # 手指彎曲的那一面的法線
    t = np.linspace(0, 1, 16)
    rad = r * (1.0 - 0.20 * t) * (1 + 0.07 * np.exp(-((t - 0.36) / 0.10) ** 2) + 0.07 * np.exp(-((t - 0.70) / 0.09) ** 2))
    g = tube(path, rad, 16, 'cloth', hexa(SKIN), caps=None, up=across)
    g.tint *= (1 + 0.10 * kit.N0(g.p, 2.2, 2) - 0.10 * np.exp(-((np.repeat(t, len(g.p) // 16) - 0.70) / 0.03) ** 2))[:, None]
    d = unit(path[-1] - path[-2])
    p, f = kit.ico(2)
    end = kit.mesh(p * rad[-1], f, 'cloth', 180, hexa(SKIN)).move(*path[-1])
    # 指甲在手背那一側：手指彎曲的外面
    bend = path[-1] - 2 * path[8] + path[0]
    up = -(bend - d * (bend @ d)) if np.linalg.norm(np.cross(bend, d)) > 1e-3 else V(0, 0, 1)
    up = unit(up) * nail
    side = np.cross(d, up)
    p2 = p * V(0.60, 0.52, 0.22) * r
    claw = kit.mesh(p2 @ np.array([side, d, up]) + path[-1] + d * rad[-1] * 0.52 + up * rad[-1] * 0.66, f, 'gloss', 180, hexa('#3c4a63'))
    return [g, end, kit.fix(claw)]


# 手掌：中心、往指尖的方向、碗有多大
REACH = unit(V(0.30, -0.95, 0))
BOWL = 1.95


def palm_floor(x, y):
    """手心多高：淺淺的碗"""
    return PALM[2] - 0.30 + 0.060 * ((x - PALM[0]) ** 2 + (y - PALM[1]) ** 2)


def knuckles():
    """張開的右手：四根手指從前面捲上來、大拇指在旁邊。每根是（路線, 粗細）"""
    out = []
    side = V(-REACH[1], REACH[0], 0)
    for a, long, r in ((-0.92, 0.88, 0.40), (-0.34, 1.05, 0.44), (0.24, 1.08, 0.45), (0.82, 0.95, 0.42), (-1.85, 0.80, 0.46)):
        d = REACH * np.cos(a) + side * np.sin(a)
        c = PALM * [1, 1, 0]
        out.append(([c + d * 1.55 + V(0, 0, 0.10), c + d * 2.35 + V(0, 0, 0.34), c + d * 2.62 + V(0, 0, 0.98 * long), c + d * 2.32 + V(0, 0, 1.62 * long), c + d * 1.92 + V(0, 0, 1.86 * long)], r))
    return out


def yeti_hand():
    """伸出去攤開的右手：手心朝上"""
    c = PALM * [1, 1, 0]

    def shape(p):
        d = ball(p, c + V(0, 0, 0.22), (2.45, 2.35, 0.86))
        rho = np.hypot(p[:, 0] - c[0], p[:, 1] - c[1])
        d = weld(d, np.hypot(rho - 2.32, p[:, 2] - 0.70) - 0.34 - 0.05 * np.sin(np.arctan2(p[:, 1] - c[1], p[:, 0] - c[0]) * 7), 0.12)          # 手心四周鼓起來
        d = weld(d, limb(p, (8.9, -1.4, 0.55), c + V(0, 0, 0.2) - REACH * 1.5, 0.95, 0.72), 0.5)
        for path, r in knuckles():
            d = weld(d, limb(p, path[0], path[1], r * 0.95, r), 0.22)
        inside = np.hypot(p[:, 0] - c[0], p[:, 1] - c[1])
        bowl = palm_floor(p[:, 0], p[:, 1]) - 0.05 - p[:, 2]          # 手心：挖到比球道低一點
        return np.maximum(np.maximum(d, np.where(inside < BOWL + 0.05, -bowl, -9)), -_groove(p))
    g = sc.carve(shape, (6.4, -8.4, -0.9), (13.2, -0.6, 2.2), 0.17, 'cloth')

    def col(p, n):
        q = (p - c) @ REACH
        wrist = smooth(-1.7, -2.4, q)
        skin = hexa(SKIN) * (0.80 + 0.22 * smooth(-0.2, 0.9, p[:, 2]) + 0.10 * kit.N0(p, 1.9, 2))[:, None]
        return blend(wrist, skin, fur_tint(p, n, 5))
    g = dye(g, col)
    parts = [g, coat(g, 150, 6, 0.6, V(0.3, -0.9, -0.5), lambda q, n: ((q - c) @ REACH < -1.75) & (q[:, 2] > 0.0) & (n[:, 2] > -0.4) & ~_slide(q, 1.35))]
    for path, r in knuckles():
        parts += finger(path, r)
    return join(parts).on_vertices()


def quilt(shape):
    """蓋在背上的拼布棉被：一塊一塊不同的布，縫線壓下去"""
    n, m = 66, 58
    x, y = np.linspace(-5.6, 5.6, n), np.linspace(6.9, 15.0, m)
    X, Y = np.meshgrid(x, y)
    zs = np.linspace(7.0, -0.3, 90)
    top = np.full(X.shape, -0.3)
    found = np.zeros(X.shape, bool)
    for z0 in zs:
        d = shape(np.column_stack([X.ravel(), Y.ravel(), np.full(X.size, z0)])).reshape(X.shape)
        hit = (d < 0) & ~found
        top[hit] = z0
        found |= hit
    from scipy.ndimage import binary_dilation, gaussian_filter
    top = gaussian_filter(np.where(found, top, -0.15), 1.1)
    found = binary_dilation(found, iterations=2)          # 兩邊垂到地上
    cu, cv = X / 1.25 + 0.5, (Y - 6.9) / 1.25
    fu, fv = np.abs(cu - np.floor(cu) - 0.5) * 2, np.abs(cv - np.floor(cv) - 0.5) * 2
    puffy = 0.20 * (1 - np.maximum(fu, fv) ** 4)
    edge = smooth(0, 0.35, np.minimum(Y - 6.9, 15.0 - Y))
    P = np.stack([X, Y, top + 0.12 + puffy * edge + 0.05 * kit.N0(np.stack([X, Y], -1), 0.8, 2)], -1)
    g = surface(P, 'cloth', np.stack([X, Y], -1))
    if g.n[:, 2].mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    tones = [hexa(c) for c in ('#b8473f', '#e6d6b4', '#3f6f8f', '#d9a441', '#5f8f7a', '#8d5f86')]
    i, j = np.floor(cu).astype(int), np.floor(cv).astype(int)
    k = ((i * 5 + j * 3) % 7 % 6)
    col = np.stack(tones)[k]
    # 有的布是格子、有的是圓點
    kind = (i * 3 + j * 7) % 3
    lu, lv = cu - np.floor(cu), cv - np.floor(cv)
    dots = (np.hypot(np.mod(lu * 4, 1) - 0.5, np.mod(lv * 4, 1) - 0.5) < 0.27) & (kind == 1)
    lines = ((np.mod(lu * 5, 1) < 0.24) | (np.mod(lv * 5, 1) < 0.24)) & (kind == 2)
    col = np.where(dots[..., None], col * 0.35 + hexa('#f4ecd8') * 0.65, col)
    col = np.where(lines[..., None], col * 0.66, col)
    seam = np.maximum(fu, fv) > 0.94
    col = np.where(seam[..., None], col * 0.55, col)
    g.tint = col.reshape(-1, 3)
    keep = found.ravel()[g.f].any(1)
    return g.only(keep)


def yeti_solids(solid, at, m):
    """身體的碰撞：手臂、背、下巴各包一塊。`m`：從模型座標轉到世界"""
    for c, r, mat in ((V(0, 9.6, 2.0), V(4.9, 5.9, 4.0), 'rough'), (V(0, 5.6, 1.9), V(3.8, 2.5, 2.6), 'rough')):
        p, _ = kit.ico(2)
        rig.hull(solid, (p * r + c) @ m.T + at, mat, 60)
    for a, b, ra, rb in ((V(-3.4, 6.2, 2.4), V(-4.7, 3.4, 1.4), 1.5, 1.22), (V(-4.7, 3.4, 1.4), V(-3.6, 1.0, 0.75), 1.22, 0.98), (V(-3.6, 1.0, 0.75), V(-1.6, 0.9, 0.42), 0.98, 0.72),
                         (V(3.4, 6.2, 2.6), V(5.9, 4.2, 2.05), 1.5, 1.22), (V(5.9, 4.2, 2.05), V(7.7, 1.3, 1.25), 1.22, 1.02), (V(7.7, 1.3, 1.25), V(8.9, -1.4, 0.55), 1.02, 0.90)):
        p, _ = kit.ico(1)
        rig.hull(solid, np.vstack([p * ra + a, p * rb + b]) @ m.T + at, 'rough', 50)


# ── 小東西 ──
def igloo(R=1.7, seed=0):
    """冰屋：一塊一塊的雪磚，門口透著光"""
    rng = np.random.default_rng(seed)
    g = []
    rows = 7
    for i in range(rows):
        b0, b1 = i / rows * np.pi / 2 * 0.97, (i + 1) / rows * np.pi / 2 * 0.97
        m = max(5, int(round(2 * np.pi * R * np.cos((b0 + b1) / 2) / 0.62)))
        off = rng.uniform(0, 1)
        C, T = [], []
        for j in range(m):
            a0, a1 = (j + off) / m * 2 * np.pi, (j + 1 + off) / m * 2 * np.pi
            mid = ((a0 + a1) / 2 + np.pi / 2 + np.pi) % (2 * np.pi) - np.pi
            if i < 3 and abs(mid) < 0.36:
                continue
            q = []
            for e in range(8):
                a = a1 - 0.014 if e & 1 else a0 + 0.014
                b = b1 - 0.010 if e >> 1 & 1 else b0 + 0.010
                r = R + (rng.uniform(-0.01, 0.03) if e >> 2 & 1 else -0.26)
                q.append((np.cos(a) * np.cos(b) * r, np.sin(a) * np.cos(b) * r, np.sin(b) * r))
            C.append(q), T.append(hexa('#e6f1f6') * rng.uniform(0.86, 1.06))
        g.append(blocks(np.array(C), 0.045, 'snow', np.array(T), seed=seed + i))
    g.append(lathe([(0.34, R * 0.955), (0.25, R * 1.0), (0, R * 1.03)], 12, 'snow', hexa('#e6f1f6')))
    # 入口的小隧道
    a = np.linspace(0, np.pi, 9)
    for k in range(3):
        y = -R * 0.80 - k * 0.42
        C = []
        for j in range(8):
            q = [(np.cos(a[j + 1] - 0.012 if e & 1 else a[j] + 0.012) * (0.80 if e >> 2 & 1 else 0.56), y - (0.41 if e >> 1 & 1 else 0), np.sin(a[j + 1] - 0.012 if e & 1 else a[j] + 0.012) * (0.98 if e >> 2 & 1 else 0.76) - 0.05) for e in range(8)]
            C.append(q)
        g.append(blocks(np.array(C), 0.04, 'snow', hexa('#e6f1f6') * rng.uniform(0.9, 1.04), seed=seed + 20 + k))
    q = np.linspace(0, np.pi, 13)
    disc = np.vstack([np.column_stack([np.cos(q) * 0.62, np.full(13, -R * 0.78), np.sin(q) * 0.80 - 0.05]), [[0, -R * 0.78, 0.0]]])
    w = Part(disc, np.column_stack([np.arange(12), np.arange(1, 13), np.full(12, 13)]), np.tile(V(0, -1, 0), (14, 1)), None, 'glow', hexa('#ffb45c') * 0.85)
    g.append(kit.fix(w))
    return join(g).on_vertices()


NAVY, SNOWY, AMBER = hexa('#28344a'), hexa('#f6f7f2'), hexa('#f0a93a')
MEDALS = {1: '#e8b53a', 2: '#b9c4d0', 3: '#c07a45'}


def _plumage(p, c, s):
    """企鵝的臉：每一點（白的, 黃的）各有多少。`c`：頭的中心；`s`：臉朝 +y 還是 -y"""
    q = np.column_stack([np.abs(p[:, 0]), (p[:, 1] - c[1]) * s, p[:, 2] - c[2]])
    return (smooth(0.010, -0.006, ball(q, (0.052, 0.120, 0.017), (0.054, 0.060, 0.062))),
            smooth(0.012, -0.006, ball(q, (0.115, 0.0, -0.005), (0.062, 0.082, 0.070))))


def _bill(c, s):
    """企鵝的嘴巴和眼睛"""
    at = lambda x, y, z: V(x, c[1] + y * s, c[2] + z)
    out = [tube(np.array([at(0, 0.120, -0.013), at(0, 0.180, -0.020), at(0, 0.240, -0.035)]), [0.042, 0.030, 0.006], 10, 'gloss', hexa('#ef8a2c'), squash=0.75)]
    for e in (-1, 1):
        for q, r, tint in ((at(e * 0.064, 0.117, 0.047), 0.021, '#14181f'), (at(e * 0.070, 0.133, 0.056), 0.0065, '#ffffff')):
            p, f = kit.ico(2 if r > 0.01 else 1)
            out.append(kit.mesh(p * r + q, f, 'gloss', 180, hexa(tint)))
    return out


def penguin(seed=0):
    """趴著、用肚子滑的企鵝。頭朝 +y，肚子貼地，長 0.95"""
    head = V(0, 0.335, 0.275)

    def shape(p):
        d = weld(ball(p, (0, -0.02, 0.185), (0.205, 0.36, 0.180)), ball(p, head, (0.128, 0.145, 0.128)), 0.12)
        return weld(d, chain(p, np.array([(0, -0.33, 0.17), (0, -0.47, 0.20)]), [0.075, 0.018]), 0.08)          # 尾巴

    def paint(p, n):
        x, y, z = p.T
        belly = smooth(0.150, 0.125, z - 0.10 * smooth(0.10, 0.32, y))
        face, cheek = _plumage(p, head, 1)
        c = blend(np.maximum(belly, face), NAVY * (0.92 + 0.16 * smooth(-0.3, 0.3, y))[:, None], SNOWY)
        return blend(cheek, c, AMBER)
    out = [sc.dye(sc.carve(shape, (-0.27, -0.55, -0.04), (0.27, 0.55, 0.46), 0.036, 'gloss'), paint), *_bill(head, 1)]
    for s in (-1, 1):
        # 往後收的翅膀、露在後面的腳
        fin = sc.carve(lambda p, s=s: ball((p - V(s * 0.265, -0.06, 0.150)) @ kit.rot(s * -0.42), (0, 0, 0), (0.090, 0.205, 0.030)), (-0.52, -0.40, 0.05) if s < 0 else (0.05, -0.40, 0.05), (-0.05, 0.25, 0.26) if s < 0 else (0.52, 0.25, 0.26), 0.030, 'gloss', NAVY)
        out.append(fin)
        p, f = kit.ico(2)
        out.append(kit.mesh(p * V(0.058, 0.095, 0.026) @ kit.rot(s * 0.25).T + V(s * 0.105, -0.430, 0.085), f, 'gloss', 180, hexa('#ef8a2c')))
    if seed % 2 == 0:          # 帶頭的圍圍巾
        a = np.linspace(0, 2 * np.pi, 33)
        c = hexa(('#c8403a', '#e8b53a', '#3f8f86', '#7a5fb0')[seed // 2 % 4])
        out.append(tube(np.column_stack([np.cos(a) * 0.150, 0.225 + 0.045 * np.sin(a), 0.235 + np.sin(a) * 0.150]), 0.036, 8, 'cloth', c, caps=None))
        out.append(blocks(np.array([kit.corners((0.03, -0.12, 0.372), (0.115, 0.215, 0.400))]), 0.012, 'cloth', c * 0.92))
    return join(out).on_vertices()


# ── 頒獎台 ──
def medalist(place):
    """站在頒獎台上的企鵝：正面朝 -y，高 0.9，胸前掛著獎牌。第二名舉起一隻翅膀，第三名兩隻都張開"""
    head = V(0, -0.025, 0.765)

    def shape(p):
        d = weld(ball(p, (0, 0, 0.365), (0.205, 0.185, 0.345)), ball(p, head, (0.135, 0.140, 0.130)), 0.12)
        return weld(d, chain(p, np.array([(0, 0.13, 0.13), (0, 0.25, 0.05)]), [0.07, 0.02]), 0.06)

    def paint(p, n):
        belly = smooth(0.010, -0.010, ball(p, (0, -0.185, 0.33), (0.150, 0.150, 0.290)))
        face, cheek = _plumage(p, head, -1)
        return blend(cheek, blend(np.maximum(belly, face), NAVY, SNOWY), AMBER)
    out = [sc.dye(sc.carve(shape, (-0.27, -0.27, -0.02), (0.27, 0.32, 0.94), 0.036, 'gloss'), paint), *_bill(head, -1)]
    for s in (-1, 1):
        t = 2.55 if place == 2 and s > 0 else 1.05 if place == 3 else 0.32          # 翅膀從垂直往外張開多少
        d = unit(V(s * np.sin(t), -0.10, -np.cos(t)))
        e = unit(np.cross(V(0, 1, 0), d))
        o = V(s * 0.175, 0, 0.545) + d * 0.165
        out.append(sc.carve(lambda p, m=np.column_stack([e, np.cross(d, e), d]), o=o: ball((p - o) @ m, (0, 0, 0), (0.030, 0.085, 0.205)), o - 0.25, o + 0.25, 0.030, 'gloss', NAVY))
        p, f = kit.ico(2)
        out.append(kit.mesh(p * V(0.068, 0.112, 0.030) + V(s * 0.095, -0.115, 0.030), f, 'gloss', 180, hexa('#ef8a2c')))
        ribbon = kit.spline(np.array([(s * 0.125, -0.085, 0.640), (s * 0.085, -0.168, 0.545), (0, -0.206, 0.430)]), step=0.03)
        out.append(tube(ribbon, 0.022, 6, 'cloth', hexa('#c8403a'), caps=None, squash=0.4))
    disc = lathe([(0, -0.010), (0.060, -0.010), (0.067, 0.0), (0.060, 0.010), (0.047, 0.010), (0.045, 0.005), (0, 0.005)], 28, 'gloss', hexa(MEDALS[place]), 35)
    out.append(disc.turn(np.pi / 2, 0).move(0, -0.208, 0.375))
    return join(out).on_vertices()


def podium(top, half=0.5, side=0.88, deep=1.3, low=-0.6):
    """頒獎台：正面朝 -y，中間第一名，左邊 2、右邊 3。`top`：每一名的台面多高。中間的台面是果嶺，這裡只畫旁邊"""
    white, g = hexa('#eaf1f5'), []
    for k, x in ((2, -half - side / 2), (3, half + side / 2)):
        w = side / 2
        g += [box((x - w, 0.0, low), (x + w, deep, top[k] - 0.05), 'gloss', white, 0.012),
              box((x - w - 0.004, -0.025, top[k] - 0.055), (x + w + 0.004, deep, top[k]), 'gloss', hexa(MEDALS[k]), 0.014),
              rig.letters(str(k), min(0.34, top[k] * 0.72), 0.004, 0.014, '#2b5f9e').move(x, 0, (top[k] - 0.055) / 2 + 0.01)]
    g.append(box((-half, 0.0, low), (half, deep, top[1] - 0.05), 'gloss', white, 0.012, skip=(4, 5)))
    e = 0.024
    for a, b in (((-half - e, -e), (-half, deep)), ((half, -e), (half + e, deep)), ((-half, -e), (half, 0.0))):
        g.append(box((*a, top[1] - 0.075), (*b, top[1] - 0.003), 'gloss', hexa(MEDALS[1]), 0.006))
    return join(g).on_vertices()


def carpet_sides(y, z, half, low=-0.3):
    """紅毯斜坡兩側的白板子和金邊。`y`、`z`：斜坡走到哪裡、多高；`half`：那裡一半多寬"""
    g = []
    for s in (-1, 1):
        x = s * half * np.ones(len(y))
        wall = surface(np.stack([np.column_stack([x, y, z - 0.003]), np.column_stack([x, y, np.full(len(y), low)])], 1), 'gloss', tint=hexa('#eaf1f5'))
        if wall.n[:, 0].mean() * s < 0:
            wall.f, wall.n = wall.f[:, ::-1], -wall.n
        g += [wall, tube(np.column_stack([x + s * 0.011, y, z - 0.013]), 0.013, 8, 'gloss', hexa(MEDALS[1]))]
    return join(g).on_vertices()


def backdrop(name, wide=3.6, high=1.95):
    """頒獎台後面的背板：雪山上的極光和地圖的名字。正面朝 -y，底邊的中點在原點"""
    x, z = np.linspace(-wide / 2, wide / 2, 73), np.linspace(0, high, 40)
    sky = surface(np.stack([np.stack([np.full(40, a), np.zeros(40), z], 1) for a in x]), 'painted')
    if sky.n[:, 1].mean() > 0:
        sky.f, sky.n = sky.f[:, ::-1], -sky.n

    def night(p, n):
        c = blend(smooth(0.1, high, p[:, 2]), hexa('#2c5c8f'), hexa('#0e1c40'))
        for base, amp, k, ph, tint in ((0.86, 0.13, 2.3, 0.4, '#4fe6a4'), (1.16, 0.10, 3.1, 2.2, '#9a7dff')):
            over = p[:, 2] - (base + amp * np.sin(p[:, 0] * k + ph) + 0.05 * np.sin(p[:, 0] * k * 2.7))
            glow = np.where(over > 0, np.exp(-over / 0.24), np.exp(-(over / 0.05) ** 2)) * (0.72 + 0.28 * np.sin(p[:, 0] * 21 + 3 * np.sin(p[:, 0] * 5)))
            c = blend(0.9 * glow, c, hexa(tint))
        return c
    g = [sc.dye(sky, night)]
    # 三座雪山：深藍的山、白色的山頂
    w = wide / 2
    for y, tint, peaks in ((-0.006, '#24497a', [(-w, 0.42), (-1.25, 0.86), (-0.72, 0.46), (0.10, 0.98), (0.80, 0.44), (1.30, 0.80), (w, 0.38)]), (-0.013, '#173457', [(-w, 0.24), (-0.85, 0.58), (-0.30, 0.26), (0.62, 0.64), (1.15, 0.28), (w, 0.40)])):
        hill = Polygon([(-w, 0.0), *peaks, (w, 0.0)])
        g.append(kit.plate(hill, y, y + 0.004, 'painted', hexa(tint)))
        for (x0, z0), (x1, z1), (x2, z2) in zip(peaks[:-2], peaks[1:-1], peaks[2:]):
            if z1 > max(z0, z2):
                a, b = (np.array(q) - (x1, z1) for q in ((x0, z0), (x2, z2)))
                cap = Polygon([(x1, z1), (x1 + a[0] * 0.42, z1 + a[1] * 0.42), (x1 + a[0] * 0.24, z1 - 0.13), (x1 + a[0] * 0.08, z1 - 0.21), (x1 + b[0] * 0.10, z1 - 0.12), (x1 + b[0] * 0.26, z1 - 0.20), (x1 + b[0] * 0.42, z1 + b[1] * 0.42)])
                g.append(kit.plate(cap.buffer(0), y - 0.003, y + 0.001, 'painted', hexa('#f2f8fc')))
    title = rig.letters(name, 0.40, 0.020, 0.010, '#ffffff').move(0, 0, high - 0.38)
    title.tint = title.tint * 1.5
    g.append(title)
    # 木框、上緣的積雪和一排燈泡
    for s in (-1, 1):
        g.append(beam((s * (w + 0.05), 0.03, -0.9), (s * (w + 0.05), 0.03, high + 0.16), 0.13, 0.13, seed=s + 3))
    g += [beam((-w - 0.18, 0.03, high + 0.05), (w + 0.18, 0.03, high + 0.05), 0.13, 0.13, seed=8), beam((-w, 0.05, 0.0), (w, 0.05, 0.0), 0.10, 0.10, seed=9)]
    g.append(kit.plate(Polygon([(-w, -0.02), (w, -0.02), (w, high), (-w, high)]), 0.025, 0.05, 'wood', hexa('#8d8078')))
    g.append(kit.snow_on(np.column_stack([np.linspace(-w - 0.14, w + 0.14, 26), np.full(26, 0.03), np.full(26, high + 0.115)]), 0.17, 0.09, 4))
    p, f = kit.ico(1)
    for i, a in enumerate(np.linspace(-w + 0.10, w - 0.10, 13)):
        g.append(kit.mesh(p * 0.034 + V(a, -0.06, high - 0.045), f, 'glow', 180, hexa(('#ffd27a', '#ff8f6b', '#8fe3ff')[i % 3]) * 1.5))
    return join(g).on_vertices()


def slalom(tint, half=0.28):
    """迴轉旗門：兩根細桿子中間一面旗，正面朝 -y"""
    g = [tube(np.array([(s * half, 0, -0.35), (s * half, 0, 1.10)]), 0.022, 8, 'gloss', hexa(tint)) for s in (-1, 1)]
    cloth = surface(np.array([[(a, 0.02 * np.sin(a * 13), z) for z in (0.56, 0.72, 0.88, 1.04)] for a in np.linspace(-half, half, 11)]), 'cloth', tint=hexa(tint))
    back = cloth.copy()
    back.f, back.n = back.f[:, ::-1], -back.n
    return join([*g, cloth, back]).on_vertices()


def sled(seed=0, tint='#b8473f'):
    """木頭雪橇：兩根翹起來的滑木、木條座位"""
    g = []
    for s in (-0.30, 0.30):
        t = np.linspace(0, 1, 16)
        path = np.column_stack([np.full(16, s), -0.85 + 1.7 * t, 0.05 + 0.42 * smooth(0.72, 1.0, t) ** 1.2])
        path[-3:, 1] -= [0.03, 0.10, 0.22]
        g.append(tube(path, 0.035, 8, 'metal', 0.9, squash=0.7))
        g += [beam((s, y, 0.06), (s * 0.86, y, 0.34), 0.05, 0.05, seed=int(y * 9) + 3, cuts=1) for y in (-0.6, 0.0, 0.45)]
    g += [beam((-0.36, y, 0.34), (0.36, y, 0.34), 0.06, 0.05, seed=int(y * 7) + 13, cuts=1) for y in (-0.6, 0.0, 0.45)]
    g += [box((x - 0.055, -0.82, 0.365), (x + 0.055, 0.62, 0.40), 'painted', hexa(tint), 0.010, seed=seed + i, grain=1) for i, x in enumerate(np.linspace(-0.28, 0.28, 5))]
    rope = kit.spline(np.array([(-0.28, 0.62, 0.45), (-0.10, 1.05, 0.12), (0.2, 1.2, 0.03), (0.28, 0.62, 0.45)], float), n=16)
    g.append(tube(rope, 0.016, 6, 'cloth', hexa('#c7a878'), caps=None))
    return join(g).dust(0.35, 0.8, 1.0, seed).on_vertices()


def windsock(seed=0):
    """風向袋：平常垂著，風來的時候飄起來。掛點在原點，朝 +x 飄；給機關用"""
    t = np.linspace(0, 1, 13)
    r = 0.24 - 0.12 * t
    a = np.linspace(0, 2 * np.pi, 15)
    p = np.stack([t[:, None] * 1.55 * np.ones(15), np.cos(a) * r[:, None], np.sin(a) * r[:, None]], -1)
    g = surface(p, 'cloth')
    if (g.n * (g.p * [0, 1, 1])).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.tint = np.where((np.floor(g.p[:, 0] / 0.31).astype(int) % 2)[:, None] == 0, hexa('#c8463c'), hexa('#efe6d4'))
    b = g.copy()
    b.f, b.n = b.f[:, ::-1], -b.n
    q = np.linspace(0, 2 * np.pi, 15)
    hoop = tube(np.column_stack([0 * q, np.cos(q) * 0.24, np.sin(q) * 0.24]), 0.018, 6, 'metal', 1.0, caps=None)
    return join([g, b, hoop])


def jaw(seed=0, tint=CYAN):
    """冰顎：從牆裡伸出來的一大塊冰，前端（-y）是斜的，長著一排水晶牙。回傳（零件, 碰撞的點）"""
    c = np.array([(-0.62, -0.04, -0.02), (0.62, -0.04, -0.02), (-0.30, -0.16, -0.02), (0.30, -0.16, -0.02), (-0.70, 1.15, -0.02), (0.70, 1.15, -0.02),
                  (-0.52, 0.10, 1.10), (0.52, 0.10, 1.10), (-0.24, -0.02, 0.95), (0.24, -0.02, 0.95), (-0.62, 1.15, 1.35), (0.62, 1.15, 1.35)], float)
    s = lane.Solid()
    rig.hull(s, c, 'curb', 80)
    p, f = np.concatenate(s.p), np.concatenate(s.f)
    g = kit.mesh(p, f, 'ice', 20)
    g.tint = blend(smooth(0.0, 1.1, g.p[:, 2]), hexa('#b4e6f4'), hexa('#f4fdff')) * 1.12
    g.dust(1.0, 0.35, 0.8, seed)
    out = [g]
    rng = np.random.default_rng(seed)
    for i in range(6):
        x, y = rng.uniform(-0.42, 0.42), rng.uniform(0.3, 1.0)
        h = rng.uniform(0.35, 0.9)
        out.append(crystal(h, h * 0.16, tint, seed * 9 + i).turn(rng.uniform(-0.45, 0.45), 0).turn(rng.uniform(-0.4, 0.4), 1).move(x, y, 1.0 + 0.2 * y))
    # 嘴裡的牙：上下兩排，尖端朝著球道
    for i, x in enumerate(np.linspace(-0.44, 0.44, 5)):
        for z, l in ((0.20, 0.34), (0.74, 0.28)):
            k = 1 - abs(x) / 0.44
            out.append(crystal(l + 0.10 * k, 0.085, tint, seed * 7 + i + int(z * 90)).turn(np.pi / 2 + (0.10 if z < 0.5 else -0.05), 0).move(x, 0.22 - 0.12 * k, z))
    out.append(kit.pillow((-0.46, 0.66, 1.12), (0.46, 0.66, 1.12), 0.72, 0.16, seed))
    return join(out), c


def snow_lantern(seed=0, rows=5):
    """雪球燈：雪球一圈一圈往上疊，中間點著蠟燭，光從縫裡透出來"""
    rng = np.random.default_rng(seed + 5)
    g = []
    r, z = 0.36, 0.09
    for k in range(rows):
        n = max(3, int(round(2 * np.pi * r / 0.205)))
        for i in range(n):
            a = (i + 0.5 * (k % 2)) / n * 2 * np.pi
            p, f = kit.ico(2)
            p = p * (1 + 0.05 * kit.N0(p * 2 + seed + i + k * 9, 1.5, 2))[:, None] * rng.uniform(0.098, 0.112)
            ball_ = kit.mesh(p + [np.cos(a) * r, np.sin(a) * r, z], f, 'snow', 90)
            # 裡面那一側被燭光照得橘橘的
            lit = smooth(0.2, 1.0, -(ball_.n[:, 0] * np.cos(a) + ball_.n[:, 1] * np.sin(a)))
            ball_.tint = ball_.tint * blend(lit, V(1, 1, 1), hexa('#ffb066') * 1.4)
            g.append(ball_)
        r -= 0.082
        z += 0.158
    g.append(lathe([(0.0, 0.62), (0.11, 0.52), (0.20, 0.30), (0.24, 0.06), (0.0, 0.04)], 9, 'glow', hexa('#ffae52') * 1.15))
    return join(g).on_vertices()


def hoops(rings, every=1.0, tint='#7d5f4a', r=0.055, out=0.13):
    """滑道外面一圈一圈的木箍，沿著一圈點走"""
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(rings.mean(1), axis=0), axis=1))]
    g = []
    for d in np.arange(every * 0.5, s[-1], every):
        i = int(np.argmin(abs(s - d)))
        q = rings[i]
        t = unit(np.gradient(q, axis=0))
        way = unit(rings[min(i + 1, len(rings) - 1)].mean(0) - rings[max(i - 1, 0)].mean(0))
        n = unit(np.cross(way, t))
        if n[len(n) // 2][2] > 0:
            n = -n
        p = q + n * out
        g.append(tube(np.vstack([p[0] - n[0] * 0 + t[0] * -0.10, p, p[-1] + t[-1] * 0.10]), r, 8, 'wood', hexa(tint), up=way, seed=i))
    return join(g).on_vertices()
