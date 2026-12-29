"""「環島」的模型：101、公寓、計程車、高鐵、風車、神木、小火車、龍虎塔、燈塔、稻田、大理石峽谷、隧道……
全部縮成大約三分之一：一層樓不到一公尺，計程車一公尺半，比例像立體觀光地圖上的小模型。"""
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import scale
from shapely.geometry import Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
import rig
import sculpt
import town
from kit import V, box, hexa, join, lathe, mesh, rot, smooth, spline, surface, tube, unit
from park_models import words
from pirate_models import both_sides, eyeball, up_side
import lantern_models
import terrace_models
import toys_models

Z = V(0, 0, 1)
WHITE, INK, STEEL = '#f4f1e8', '#23262b', '#c3c9cd'
RED, ORANGE, YELLOW, TEAL = '#c8372b', '#ee7a26', '#f3b62b', '#2a8790'
GLASS = '#3d5a66'


# ── 基本零件 ──
def coat(color, layer='painted', k=1.0):
    """想要的顏色 → 材質要乘上多少；發光的直接給亮度"""
    return hexa(color) * 1.5 * k if layer == 'glow' else toys_models.coat(color, layer, k)


def quads(c, color, layer='painted'):
    """很多片平的四邊形：(k, 4, 3)，逆時針朝外。`color`：一個，或 k 個"""
    c = np.asarray(c, float)
    k = len(c)
    n = unit(np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0]))
    t = coat(color, layer) if isinstance(color, str) else np.array([coat(q, layer) for q in color])
    t = np.repeat(np.broadcast_to(t, (k, 3)), 4, 0)
    p = c.reshape(-1, 3)
    a = np.abs(np.repeat(n, 4, 0))
    uv = np.where(a[:, 2:3] > 0.6, p[:, :2], np.where(a[:, :1] > a[:, 1:2], p[:, [1, 2]], p[:, [0, 2]])) / kit.REPEAT[layer]
    return kit.Part(p, np.arange(4 * k).reshape(-1, 4), np.repeat(n, 4, 0), uv, layer, t)


def bricks(lohi, color, layer='painted', skip=()):
    """很多個方塊：(k, 2, 3)。`skip`：不畫哪幾面（'x-' 'x+' 'y-' 'y+' 'z-' 'z+'）"""
    b = np.asarray(lohi, float).reshape(-1, 2, 3)
    x0, y0, z0, x1, y1, z1 = (b[:, i, j] for i in (0, 1) for j in range(3))
    S = lambda *q: np.stack([np.stack(e, -1) for e in q], 1)
    faces = {'x-': S((x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1)), 'x+': S((x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)),
             'y-': S((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)), 'y+': S((x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1)),
             'z-': S((x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0)), 'z+': S((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))}
    return join([quads(q, color, layer) for k, q in faces.items() if k not in skip])


def loft(rings, colors, layer='painted', angle=30, lid=None):
    """一圈一圈疊上去（由下往上、從上面看逆時針）。`colors`：每一段的顏色"""
    out = []
    rings = [np.asarray(r, float) for r in rings]
    n = len(rings[0])
    q = np.arange(n)
    colors = [colors] * (len(rings) - 1) if isinstance(colors, str) else colors
    i = 0
    while i < len(rings) - 1:
        j = i + 1
        while j < len(rings) - 1 and colors[j] == colors[i]:
            j += 1
        p = np.vstack(rings[i:j + 1])
        f = np.vstack([np.column_stack([q + a * n, (q + 1) % n + a * n, (q + 1) % n + (a + 1) * n, q + (a + 1) * n]) for a in range(j - i)])
        out.append(mesh(p, f, layer, angle, coat(colors[i], layer)))
        i = j
    if lid:
        out.append(cap(rings[-1], lid, layer))
    return join(out)


def cap(ring, color, layer='painted', down=False):
    """平平的一片蓋子"""
    r = np.asarray(ring, float)
    t = shapely.constrained_delaunay_triangles(Polygon(r[:, :2]))
    z = r[:, 2].mean()
    P = np.vstack([np.column_stack([np.array(shapely.geometry.polygon.orient(g).exterior.coords)[:3], np.full(3, z)]) for g in shapely.get_parts(t)])
    f = np.arange(len(P)).reshape(-1, 3)
    return kit.Part(P, f[:, ::-1] if down else f, np.tile(-Z if down else Z, (len(P), 1)), P[:, :2] / kit.REPEAT[layer], layer, coat(color, layer))


def shell(p, color, layer='gloss', close=False):
    """(排, 圈, 3) 的格子變成平滑的面，每一格自己的顏色：`color(i, j)` → 顏色（可以是 None，不畫）。分界是乾淨的線"""
    p = np.asarray(p, float)
    if close:
        p = np.concatenate([p, p[:, :1]], 1)
    r, c = p.shape[:2]
    du = np.gradient(p, axis=1)
    if close:
        du[:, 0] = du[:, -1] = (p[:, 1] - p[:, -2]) / 2
    n = unit(np.cross(du, np.gradient(p, axis=0)))
    out = {}
    for i in range(r - 1):
        for j in range(c - 1):
            k = color(i, j)
            if k is not None:
                out.setdefault(k if isinstance(k, tuple) else (k, layer), []).append((i, j))
    g = []
    for (col, lay), ij in out.items():
        ij = np.array(ij)
        i, j = ij.T
        idx = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
        P, N = (np.stack([a[q] for q in idx], 1).reshape(-1, 3) for a in (p, n))
        g.append(kit.Part(P, np.arange(len(P)).reshape(-1, 4), N, P[:, [0, 2]] / kit.REPEAT[lay], lay, coat(col, lay)))
    return join(g)


def flip(part):
    part.f, part.n = part.f[:, ::-1], -part.n
    return part


def drum(at, r, high, color, layer='painted', sides=18, r1=None, bevel=0.0):
    """圓柱，底在 `at`"""
    r1 = r if r1 is None else r1
    b = bevel
    prof = [(0, 0), (r, 0), (r1, high - b), (r1 - b, high), (0, high)] if b else [(0, 0), (r, 0), (r1, high), (0, high)]
    return lathe(prof, sides, layer, coat(color, layer), 40).put(at)


def ball(at, r, color, layer='gloss', level=2):
    p, f = kit.ico(level)
    return mesh(p * r + np.asarray(at, float), f, layer, 90, coat(color, layer))


def rod(a, b, r, color, layer='painted', sides=6):
    return tube(np.array([a, b], float), r, sides, layer, coat(color, layer), caps=layer)


def text(s, high, color=WHITE, deep=0.012, layer='painted'):
    return words(s, high, color, deep, 0.004, layer)


# ── 台北 101 ──
def notch(a, c=0.17):
    """方形，四個角各往裡面折兩階"""
    q = np.array([(a, a - 2 * c), (a - c, a - 2 * c), (a - c, a - c), (a - 2 * c, a - c), (a - 2 * c, a)])
    return np.vstack([q @ np.array([[np.cos(t), np.sin(t)], [-np.sin(t), np.cos(t)]]) for t in np.arange(4) * np.pi / 2])


def at_z(xy, z):
    return np.column_stack([xy, np.full(len(xy), z)])


def ruyi(s=1.0, color='#e9dcae'):
    """如意：三朵雲頭，貼在牆上（朝 -y）"""
    q = shapely.union_all([Point(0, 0.10).buffer(0.17), Point(-0.20, -0.02).buffer(0.13), Point(0.20, -0.02).buffer(0.13), rect(-0.05, -0.34, 0.05, 0.05), Point(0, -0.34).buffer(0.08)])
    q = q.difference(shapely.union_all([Point(0, 0.11).buffer(0.075), Point(-0.20, -0.02).buffer(0.055), Point(0.20, -0.02).buffer(0.055)]))
    return kit.plate(scale(q.simplify(0.004), s, s, origin=(0, 0)), -0.05, 0.06, 'gloss', coat(color, 'gloss'))


def tower101():
    """台北 101，中心在原點、地面 z = 0，高 26"""
    G, S, F = '#4f9a92', '#a8d0c4', '#dcebe2'
    g = []

    def rows(z0, z1, a0, a1, n, c=0.17, glass=G, band=S, gap=0.30):
        """一段：n 層樓，每層一圈玻璃、一圈細的樓板"""
        for i in range(n):
            t0, t1, t2 = i / n, (i + 1 - gap) / n, (i + 1) / n
            z, a = (lambda t: z0 + (z1 - z0) * t), (lambda t: a0 + (a1 - a0) * t)
            g.append(loft([at_z(notch(a(t0), c), z(t0)), at_z(notch(a(t1), c), z(t1))], glass, 'gloss', 20))
            r = [at_z(notch(a(t1), c), z(t1)), at_z(notch(a(t1) + 0.035, c), z(t1)), at_z(notch(a(t2) + 0.035, c), z(t2)), at_z(notch(a(t2), c), z(t2))]
            g.append(loft(r, band, 'gloss', 20))

    def fins(z0, z1, a0, a1, n, half, color=F, w=0.022):
        """直的框：每一面 n 根"""
        for k in range(4):
            m = rot(k * np.pi / 2)
            for u in np.linspace(-half, half, n):
                q = np.array([(a0 - 0.02, u - w, z0), (a0 + 0.05, u - w, z0), (a0 + 0.05, u + w, z0), (a0 - 0.02, u + w, z0), (a1 - 0.02, u - w, z1), (a1 + 0.05, u - w, z1), (a1 + 0.05, u + w, z1), (a1 - 0.02, u + w, z1)])
                f = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6)]
                g.append(quads(np.array([[q[i] for i in e] for e in f]) @ m.T, color, 'gloss'))
    # 底座：往上縮
    foot = 5.2
    g.append(loft([at_z(notch(3.3, 0.2), -0.6), at_z(notch(3.3, 0.2), 0.32), at_z(notch(3.12, 0.2), 0.36)], '#b9beb8', 'plaster', 30))
    rows(0.34, foot, 3.02, 2.42, 9, 0.2)
    fins(0.34, foot, 3.02, 2.42, 5, 1.8)
    g.append(loft([at_z(notch(2.42, 0.2), foot), at_z(notch(2.66, 0.2), foot + 0.04), at_z(notch(2.66, 0.2), foot + 0.16), at_z(notch(2.3, 0.2), foot + 0.2)], F, 'gloss', 20))
    # 四面各一枚古錢
    coin = Point(0, 0).buffer(0.62, 24).difference(rect(-0.2, -0.2, 0.2, 0.2))
    rim = Point(0, 0).buffer(0.62, 24).difference(Point(0, 0).buffer(0.52, 24)).union(rect(-0.27, -0.27, 0.27, 0.27).difference(rect(-0.2, -0.2, 0.2, 0.2)))
    for k in range(4):
        c = join([kit.plate(coin, -0.06, 0.1, 'gloss', coat('#c9b878', 'gloss')), kit.plate(rim, -0.11, 0.0, 'gloss', coat('#eadfae', 'gloss'))])
        g.append(c.turn(-0.11, 0).put((0, -2.56, foot - 0.62)).turn(k * np.pi / 2))
        # 大門
        d = [box((-0.75, -0.30, 0), (0.75, 0.1, 1.05), 'gloss', coat('#2c4a4c', 'gloss'), 0.02), box((-0.95, -0.62, 1.05), (0.95, 0.1, 1.17), 'gloss', coat(F, 'gloss'), 0.03)]
        d += [box((u - 0.03, -0.33, 0), (u + 0.03, -0.27, 1.05), 'gloss', coat(F, 'gloss'), 0.01) for u in (-0.75, -0.25, 0.25, 0.75)]
        g.append(join(d).put((0, -2.95, 0.34)).turn(k * np.pi / 2))
    # 八段「斗」：每一段下窄上寬
    z, step = foot + 0.2, 1.64
    for i in range(8):
        g.append(loft([at_z(notch(2.02), z), at_z(notch(2.02), z + 0.10)], '#7fb3a8', 'gloss', 20))
        rows(z + 0.10, z + step - 0.10, 2.10, 2.56, 6)
        fins(z + 0.10, z + step - 0.10, 2.10, 2.56, 5, 1.45)
        g.append(loft([at_z(notch(2.56), z + step - 0.10), at_z(notch(2.70), z + step - 0.08), at_z(notch(2.70), z + step), at_z(notch(2.0), z + step + 0.01)], F, 'gloss', 20))
        for k in range(4):
            g.append(ruyi(1.15).turn(0.27, 0).put((0, -2.26, z + 0.62)).turn(k * np.pi / 2))
        z += step
    # 頂上：三階、尖塔
    for a0, a1, h, n in ((1.62, 1.50, 1.25, 4), (1.18, 1.08, 1.05, 3), (0.80, 0.72, 0.75, 2)):
        rows(z, z + h, a0, a1, n, 0.12)
        g.append(loft([at_z(notch(a1, 0.12), z + h), at_z(notch(a1 + 0.10, 0.12), z + h + 0.02), at_z(notch(a1 + 0.10, 0.12), z + h + 0.09), at_z(notch(a1 - 0.5, 0.05), z + h + 0.1)], F, 'gloss', 20))
        z += h + 0.09
    g.append(lathe([(0.34, 0), (0.30, 0.5), (0.36, 0.56), (0.36, 0.66), (0.22, 0.74), (0.17, 1.6), (0.21, 1.66), (0.21, 1.76), (0.11, 1.86), (0.07, 2.9), (0.025, 3.9), (0, 3.95)], 14, 'gloss', coat(STEEL, 'gloss'), 30).put((0, 0, z)))
    g.append(ball((0, 0, z + 3.98), 0.07, '#ff5a3c', 'glow', 1))
    return join(g)


# ── 公寓、街屋 ──
WALLS = ['#d8c4a0', '#c79f7c', '#e8dcc0', '#9fb8ae', '#dba583', '#c3cdb4', '#b98c74', '#ecd49a', '#8fb0bc', '#d9b3a8', '#e9e4d6']
SHEDS = ['#3f7f6a', '#3d6f9a', '#b0493a', '#7d8a8f', '#4f8f86']
SHOPS = ['牛肉麵', '豆漿', '五金行', '理髮', '書局', '藥局', '茶行', '小吃店', '洗衣', '水果行', '麵包', '照相館', '眼鏡', '冰果室', '當鋪', '旅社', '鐘錶', '中藥', '機車行', '文具']
SIGNS = [(RED, '#fff3d6'), ('#f3b62b', '#7a1f16'), ('#1f6a4a', '#fff3d6'), ('#2a5f98', '#ffffff'), ('#f4f1e8', '#b5281e'), ('#e2622a', '#fff6e0'), ('#7b2f5a', '#ffe9b8')]


def corrugated(L, D, z0, z1, color, over=0.10, waves=0.16):
    """浪板屋頂：斜斜的一片，沿著 y 往下（-y 是低的一邊）"""
    n = max(6, int(L / waves * 4))
    x = np.linspace(-L / 2 - over, L / 2 + over, n + 1)
    dz = 0.018 * np.cos(x / waves * 2 * np.pi)
    p = np.stack([np.stack([x, np.full(n + 1, y), z + dz], -1) for y, z in ((-D / 2 - over, z0), (0, (z0 + z1) / 2), (D / 2 + over, z1))])
    top = up_side(surface(p, 'painted', tint=coat(color)))
    low = flip(up_side(surface(p - Z * 0.03, 'painted', tint=coat(color, 'painted', 0.6))))
    return join([top, low])


def tank(s=1.0):
    """屋頂的不鏽鋼水塔"""
    g = [lathe([(0, 0), (0.24, 0), (0.25, 0.03), (0.25, 0.13), (0.262, 0.15), (0.25, 0.17), (0.25, 0.29), (0.262, 0.31), (0.25, 0.33), (0.25, 0.44), (0.17, 0.50), (0.07, 0.52), (0.07, 0.56), (0, 0.565)], 18, 'gloss', coat('#cdd3d6', 'gloss'), 35).put((0, 0, 0.26))]
    for a in np.arange(4) * np.pi / 2 + 0.78:
        g.append(rod((np.cos(a) * 0.2, np.sin(a) * 0.2, 0), (np.cos(a) * 0.2, np.sin(a) * 0.2, 0.27), 0.014, '#8d979b', sides=4))
    return join(g).scaled(s) if hasattr(kit.Part, 'scaled') else join(g).put((0, 0, 0), 0, s)


def signs(word, seed=0, upright=True, high=0.17):
    """直的招牌：站在 y-z 平面往 -y 伸出去，兩面都有字"""
    plate, ink = SIGNS[seed % len(SIGNS)]
    n = len(word)
    h, w = n * high * 1.22 + 0.10, high * 1.5
    g = [box((-0.035, -w, -h), (0.035, 0, 0), 'painted', coat(plate), 0.012)]
    for side in (-1, 1):
        for i, c in enumerate(word):
            g.append(text(c, high, ink, 0.0).turn(side * np.pi / 2).put((side * 0.040, -w / 2, -0.05 - high * 1.22 * (i + 0.5))))
    g.append(rod((0, -0.02, -0.06), (0, 0.10, -0.06), 0.012, '#7d8488', sides=4)), g.append(rod((0, -0.02, 0.06 - h), (0, 0.10, 0.06 - h), 0.012, '#7d8488', sides=4))
    return join(g)


def flat(L=3.0, D=2.6, floors=4, seed=0, H=0.92, wall=None, shop=True, roof=None, sides=(0, 1, 2, 3), signed=True, plain=False, open_=()):
    """台灣街上的公寓：騎樓、招牌、鐵窗、冷氣、頂樓加蓋。正面朝 -y，中心在原點、地面 z = 0。回傳（零件, 屋頂高度）"""
    rng = np.random.default_rng(seed * 7 + 3)
    wall = wall or WALLS[rng.integers(len(WALLS))]
    trim = '#efe9dc' if rng.random() < 0.6 else '#8f8a82'
    top = floors * H + (0.12 if shop else 0)
    g = [box((-L / 2, -D / 2, H if shop else -0.5), (L / 2, D / 2, top), 'clay', coat(wall, 'clay'), 0.03)]
    if shop:
        # 騎樓：柱子、往裡縮的店面
        g.append(box((-L / 2, -D / 2 + 0.55, -0.5), (L / 2, D / 2, H + 0.02), 'clay', coat(wall, 'clay', 0.92), 0.02))
        n = max(2, int(round(L / 1.5)) + 1)
        xs = np.linspace(-L / 2 + 0.11, L / 2 - 0.11, n)
        g.append(bricks([((x - 0.10, -D / 2, -0.5), (x + 0.10, -D / 2 + 0.2, H + 0.01)) for x in xs], trim, 'clay'))
        g.append(bricks([((-L / 2, -D / 2, -0.5), (L / 2, -D / 2 + 0.56, 0.05))], '#a9a59b', skip=('z-', 'y+')))
        for a, b in zip(xs[:-1], xs[1:]):
            lit = rng.random() < 0.7
            g.append(quads([[(a + 0.14, -D / 2 + 0.54, 0.07), (b - 0.14, -D / 2 + 0.54, 0.07), (b - 0.14, -D / 2 + 0.54, H - 0.2), (a + 0.14, -D / 2 + 0.54, H - 0.2)]], '#e8c88a' if lit else '#4a5257', 'gloss'))
            m = (a + b) / 2
            g.append(bricks([((m - 0.015, -D / 2 + 0.51, 0.07), (m + 0.015, -D / 2 + 0.54, H - 0.2)), ((a + 0.12, -D / 2 + 0.51, H * 0.55), (b - 0.12, -D / 2 + 0.54, H * 0.55 + 0.03))], '#5d5348'))
            if signed:
                plate, ink = SIGNS[rng.integers(len(SIGNS))]
                word = SHOPS[rng.integers(len(SHOPS))]
                w = b - a - 0.12
                g.append(box((m - w / 2, -D / 2 - 0.07, H - 0.10), (m + w / 2, -D / 2 + 0.01, H + 0.22), 'gloss', coat(plate, 'gloss'), 0.012))
                g.append(text(word, min(0.22, w / len(word) * 0.82), ink, 0.0).put((m, -D / 2 - 0.075, H + 0.06)))
            if rng.random() < 0.6:
                c = ('#c8372b', '#2f7d4f', '#2f6fa8', '#ee7a26')[rng.integers(4)]
                g.append(corrugated(b - a - 0.1, 0.42, H - 0.26, H - 0.12, c, 0.0, 0.12).put((m, -D / 2 - 0.20, 0)))
    # 樓層線
    g.append(bricks([((-L / 2 - 0.025, -D / 2 - 0.025, k * H + (0.05 if shop else 0) - 0.03), (L / 2 + 0.025, D / 2 + 0.025, k * H + (0.05 if shop else 0) + 0.02)) for k in range(1, floors + 1)], trim, 'clay'))
    # 窗
    frames, panes, tints, bars, acs, awn = [], [], [], [], [], []
    for s in sides:
        wide, deep = (L, D) if s % 2 == 0 else (D, L)
        m = rot(s * np.pi / 2)
        n = max(1, int(wide / 0.95))
        side_of = lambda lo, hi: _turn_box(lo, hi, m)
        for k in range(1 if shop else 0, floors):
            z = k * H + 0.34
            for i in range(n):
                u = (i + 0.5) / n * (wide - 0.24) - (wide - 0.24) / 2
                if s != 0 and rng.random() < 0.18:
                    continue
                a, h = 0.27, 0.40
                y = -deep / 2
                frames.append(side_of((u - a - 0.035, y - 0.030, z - 0.035), (u + a + 0.035, y + 0.02, z + h + 0.035)))
                panes.append(np.array([(u - a, y - 0.034, z), (u - 0.012, y - 0.034, z), (u - 0.012, y - 0.034, z + h), (u - a, y - 0.034, z + h)]) @ m.T)
                panes.append(np.array([(u + 0.012, y - 0.034, z), (u + a, y - 0.034, z), (u + a, y - 0.034, z + h), (u + 0.012, y - 0.034, z + h)]) @ m.T)
                t = ('#3f5f6c', '#4d6f78', '#5c7d84', '#37505c', '#d8b77c')[rng.choice(5, p=(0.28, 0.26, 0.2, 0.18, 0.08))]
                tints += [t, t]
                r = rng.random()
                if plain:
                    continue
                if r < 0.22:
                    # 鐵窗：往外凸的籠子
                    y1 = y - 0.17
                    for q in np.linspace(u - a - 0.03, u + a + 0.03, 5):
                        bars.append(side_of((q - 0.006, y1 - 0.006, z - 0.05), (q + 0.006, y1 + 0.006, z + h + 0.03)))
                    for e in (z - 0.05, z + h * 0.45, z + h + 0.03):
                        bars.append(side_of((u - a - 0.036, y1 - 0.007, e - 0.007), (u + a + 0.036, y1 + 0.007, e + 0.007)))
                        for q in (u - a - 0.03, u + a + 0.03):
                            bars.append(side_of((q - 0.006, y1, e - 0.006), (q + 0.006, y, e + 0.006)))
                    if rng.random() < 0.5:
                        g.append(town.tuft(0.16, int(rng.integers(99)), '#7fa552', 7).put(np.array([u + rng.uniform(-0.15, 0.15), y - 0.10, z - 0.05]) @ m.T, 0))
                elif r < 0.50:
                    acs.append(side_of((u - 0.12, y - 0.17, z - 0.25), (u + 0.14, y, z - 0.06)))
                elif r < 0.76:
                    c = SHEDS[rng.integers(len(SHEDS))]
                    awn.append((corrugated(a * 2 + 0.12, 0.26, z + h - 0.02, z + h + 0.10, c, 0.0, 0.10).put((u, y - 0.13, 0))).turn(s * np.pi / 2))
    if frames:
        g.append(bricks(frames, trim)), g.append(quads(panes, tints, 'gloss'))
    if bars:
        g.append(bricks(bars, '#aeb6b8', skip=()))
    if acs:
        a = np.array(acs)
        g.append(bricks(a, '#dcdad2'))
        mid, half = a.mean(1), (a[:, 1] - a[:, 0]) / 2
        g.append(bricks(np.stack([mid - half * [0.6, 1.05, 0.7], mid + half * [0.6, 0.0, 0.7]], 1), '#6f767a'))
    g += awn
    # 屋頂
    t, h = 0.07, 0.24
    rim = {'y-': ((-L / 2, -D / 2, top - 0.02), (L / 2, -D / 2 + t, top + h)), 'y+': ((-L / 2, D / 2 - t, top - 0.02), (L / 2, D / 2, top + h)), 'x-': ((-L / 2, -D / 2, top - 0.02), (-L / 2 + t, D / 2, top + h)), 'x+': ((L / 2 - t, -D / 2, top - 0.02), (L / 2, D / 2, top + h))}
    g.append(bricks([q for k, q in rim.items() if k not in open_], wall, 'clay', skip=('z-',)))
    g.append(quads([[(-L / 2, -D / 2, top + 0.004), (L / 2, -D / 2, top + 0.004), (L / 2, D / 2, top + 0.004), (-L / 2, D / 2, top + 0.004)]], '#9aa39b', 'clay'))
    roof = roof if roof is not None else rng.choice(['shed', 'tank', 'both'], p=(0.35, 0.3, 0.35))
    if roof in ('shed', 'both'):
        l, d = L * rng.uniform(0.5, 0.72), D * rng.uniform(0.55, 0.8)
        x, y = (L - l) / 2 * rng.choice((-1, 1)) * 0.8, (D - d) / 2 * 0.7
        c = SHEDS[rng.integers(len(SHEDS))]
        g.append(box((x - l / 2, y - d / 2, top), (x + l / 2, y + d / 2, top + 0.50), 'clay', coat('#c8c6bb', 'clay'), 0.02))
        g.append(corrugated(l, d, top + 0.50, top + 0.72, c, 0.12).put((x, y, 0)))
        g.append(quads([[(x - l * 0.3, y - d / 2 - 0.012, top + 0.16), (x + l * 0.1, y - d / 2 - 0.012, top + 0.16), (x + l * 0.1, y - d / 2 - 0.012, top + 0.40), (x - l * 0.3, y - d / 2 - 0.012, top + 0.40)]], GLASS, 'gloss'))
        spot = (-np.sign(x) * (L / 2 - 0.42), D / 2 - 0.45)
    else:
        spot = (L * 0.22, D * 0.18)
    if roof in ('tank', 'both'):
        g.append(tank(1.0).put((*spot, top)))
        if L > 2.8 and rng.random() < 0.6:
            g.append(tank(0.9).put((spot[0], spot[1] - 0.62, top)))
    if signed and shop and floors > 1:
        for x in rng.choice([-1, 1], rng.integers(1, 3), replace=False):
            word = SHOPS[rng.integers(len(SHOPS))]
            z = min(top - 0.1, H * 1.45 + len(word) * 0.22)
            g.append(signs(word, int(rng.integers(99))).put((x * (L / 2 - 0.16), -D / 2 - 0.10, z)))
    return join(g).on_vertices(), top


def _turn_box(lo, hi, m):
    a, b = np.asarray(lo, float) @ m.T, np.asarray(hi, float) @ m.T
    return np.array([np.minimum(a, b), np.maximum(a, b)])


def highrise(a=1.3, b=1.1, high=8.0, seed=0, color='#8fb0b8', band='#e4e2d8'):
    """遠處的玻璃大樓"""
    g = []
    n = int(high / 0.42)
    for i in range(n):
        z = i * 0.42
        r = lambda q, e: at_z(np.array([(-a - e, -b - e), (a + e, -b - e), (a + e, b + e), (-a - e, b + e)]), q)
        g += [loft([r(z, 0), r(z + 0.28, 0)], color, 'gloss', 20), loft([r(z + 0.28, 0.03), r(z + 0.42, 0.03)], band, 'painted', 20)]
    z = n * 0.42
    g.append(box((-a - 0.05, -b - 0.05, z), (a + 0.05, b + 0.05, z + 0.12), 'painted', coat(band), 0.02))
    g.append(box((-a * 0.5, -b * 0.5, z + 0.1), (a * 0.5, b * 0.5, z + 0.7), 'painted', coat(band, 'painted', 0.85), 0.03))
    for u in np.linspace(-a, a, 5)[1:-1]:
        g.append(bricks([((u - 0.02, -b - 0.045, 0), (u + 0.02, b + 0.045, z))], band, skip=('z-', 'z+')))
    return join(g).on_vertices()


# ── 車 ──
def wheel_(r=0.125, wide=0.08):
    """輪子，軸沿著 y"""
    return join([lathe([(0, -wide / 2), (r * 0.6, -wide / 2), (r * 0.94, -wide / 2), (r, -wide * 0.3), (r, wide * 0.3), (r * 0.94, wide / 2), (r * 0.6, wide / 2), (0, wide / 2)], 16, 'painted', coat('#26282b'), 40),
                 lathe([(0, -wide / 2 - 0.004), (r * 0.52, -wide / 2 - 0.004), (r * 0.52, wide / 2 + 0.004), (0, wide / 2 + 0.004)], 12, 'gloss', coat('#c9ced1', 'gloss'), 40)]).turn(np.pi / 2, 0)


def car(color=YELLOW, sign='TAXI', L=1.62, W=0.70):
    """小轎車：車頭朝 +x，輪子站在 z = 0"""
    x = np.array([-0.5, -0.492, -0.46, -0.36, -0.22, -0.05, 0.12, 0.27, 0.40, 0.475, 0.497, 0.5]) * L
    low = np.array([0.17, 0.11, 0.09, 0.085, 0.085, 0.085, 0.085, 0.085, 0.09, 0.10, 0.13, 0.17])
    top = np.array([0.30, 0.36, 0.385, 0.395, 0.40, 0.40, 0.395, 0.375, 0.345, 0.315, 0.28, 0.24])
    half = np.array([0.40, 0.445, 0.475, 0.495, 0.5, 0.5, 0.5, 0.495, 0.475, 0.44, 0.40, 0.36]) * W
    ring = np.radians(np.arange(16) * 22.5 + 11.25)
    sq = lambda a, e=0.42: np.sign(a) * np.abs(a) ** e
    body = np.stack([np.stack([np.full(16, q), sq(np.cos(ring)) * h, (l + t) / 2 + sq(np.sin(ring)) * (t - l) / 2], -1) for q, l, t, h in zip(x, low, top, half)])
    g = [shell(body, lambda i, j: color, 'gloss', True)]
    for e, c in ((0, 1), (-1, -1)):
        r = body[e]
        g.append(mesh(np.vstack([r, r.mean(0)[None]]), [(i, (i + 1) % 16, 16) if c < 0 else ((i + 1) % 16, i, 16) for i in range(16)], 'gloss', 60, coat(color, 'gloss')))
    # 車艙：玻璃和柱子、車頂
    cx = np.array([-0.36, -0.26, 0.06, 0.22]) * L
    w0, w1 = W * 0.445, W * 0.36
    z0, z1 = 0.385, 0.615
    lo = np.array([(cx[0], -w0, z0), (cx[3], -w0, z0), (cx[3], w0, z0), (cx[0], w0, z0)])
    hi = np.array([(cx[1], -w1, z1), (cx[2], -w1, z1), (cx[2], w1, z1), (cx[1], w1, z1)])
    g.append(loft([lo, hi], '#22313a', 'gloss', 20))
    roof = np.array([(cx[1] - 0.02, -w1 - 0.012, z1 - 0.012), (cx[2] + 0.02, -w1 - 0.012, z1 - 0.012), (cx[2] + 0.02, w1 + 0.012, z1 - 0.012), (cx[1] - 0.02, w1 + 0.012, z1 - 0.012)])
    in_ = roof * [0.94, 0.9, 1] + [roof[:, 0].mean() * 0.06, 0, 0.035]
    g.append(loft([roof, roof + Z * 0.016, in_], color, 'gloss', 50, lid=color))
    for a, b in zip(lo, hi):
        g.append(rod(a, b, 0.016, color, 'gloss', 5))
    for s in (-1, 1):
        m0, m1 = (lo[0] + lo[1]) / 2 * [1, -s, 1] * [1, 1, 1], (hi[0] + hi[1]) / 2 * [1, -s, 1]
        g.append(rod(m0 + V(-0.03, 0, 0), m1 + V(-0.03, 0, 0), 0.013, color, 'gloss', 5))
        for px in (-0.30 * L, 0.30 * L):
            g.append(wheel_().put((px, s * W * 0.44, 0.125)))
        g.append(box((0.485 * L, s * W * 0.33 - 0.055, 0.225), (0.503 * L, s * W * 0.33 + 0.055, 0.285), 'gloss', coat('#fdf6dc', 'gloss'), 0.01))
        g.append(box((-0.503 * L, s * W * 0.34 - 0.055, 0.26), (-0.485 * L, s * W * 0.34 + 0.055, 0.325), 'gloss', coat('#c8281e', 'gloss'), 0.01))
        g.append(box((0.150 * L, s * W * 0.50 - 0.035, 0.405), (0.185 * L, s * W * 0.50 + 0.035, 0.450), 'gloss', coat(color, 'gloss'), 0.01))
        g.append(box((-0.42 * L, s * W * 0.497 - 0.004, 0.200), (0.42 * L, s * W * 0.497 + 0.004, 0.216), 'gloss', coat('#2a2d30', 'gloss'), 0.002))
        g.append(box((-0.06 * L, s * W * 0.502 - 0.004, 0.330), (-0.01 * L, s * W * 0.502 + 0.004, 0.344), 'gloss', coat('#d9dcdd', 'gloss'), 0.002))
    g.append(box((0.49 * L, -W * 0.18, 0.165), (0.505 * L, W * 0.18, 0.215), 'gloss', coat('#2a2d30', 'gloss'), 0.006))
    if sign:
        g.append(box((-0.13 * L, -0.12, 0.645), (-0.07 * L, 0.12, 0.725), 'gloss', coat('#fbf8ee', 'gloss'), 0.015))
        for s in (-1, 1):
            g.append(text(sign, 0.055, '#b5281e', 0.0).turn(-s * np.pi / 2).put((-0.10 * L - s * 0.051, 0, 0.686)))
    return join(g).on_vertices()


def garbage_truck():
    """垃圾車：黃色的車頭，後面圓鼓鼓的壓縮車斗，車頂一支放音樂的喇叭。車頭朝 +x"""
    y, k = '#f2b21f', '#2a2d30'
    g = [box((-1.02, -0.36, 0.20), (0.98, 0.36, 0.29), 'gloss', coat(k, 'gloss'), 0.02)]
    # 車頭：往上收的方盒子，前面一大片擋風玻璃
    lo = np.array([(0.44, -0.37, 0.29), (1.00, -0.37, 0.29), (1.00, 0.37, 0.29), (0.44, 0.37, 0.29)])
    mid = lo + Z * 0.36
    hi = np.array([(0.46, -0.33, 0.98), (0.90, -0.33, 0.98), (0.90, 0.33, 0.98), (0.46, 0.33, 0.98)])
    g += [loft([lo, mid], y, 'gloss', 40), loft([mid, hi], y, 'gloss', 40, lid=y)]
    d = unit(np.cross(hi[1] - mid[1], V(0, 1, 0)))
    g.append(quads([[mid[1] * [1, 0.88, 1] - d * 0.006 + Z * 0.03, mid[2] * [1, 0.88, 1] - d * 0.006 + Z * 0.03, hi[2] * [1, 0.88, 1] - d * 0.006 - Z * 0.05, hi[1] * [1, 0.88, 1] - d * 0.006 - Z * 0.05]], '#22313a', 'gloss'))
    for s in (-1, 1):
        g.append(box((0.54, s * 0.352 - 0.012, 0.66), (0.86, s * 0.352 + 0.012, 0.90), 'gloss', coat('#22313a', 'gloss'), 0.004))
        g.append(box((0.99, s * 0.26 - 0.06, 0.34), (1.012, s * 0.26 + 0.06, 0.42), 'gloss', coat('#fdf6dc', 'gloss'), 0.01))
        g.append(box((0.93, s * 0.43 - 0.03, 0.66), (0.96, s * 0.43 + 0.03, 0.84), 'gloss', coat(k, 'gloss'), 0.01))
        for x in (0.68, -0.38, -0.72):
            g.append(wheel_().put((x, s * 0.31, 0.135)))
    # 車斗：側面看是圓角的，屁股往下斜
    a = np.linspace(0, 1, 7)
    side = np.vstack([[(0.38, 0.29)], np.column_stack([0.38 - 0.10 * (1 - np.cos(a * np.pi / 2)), 0.98 + 0.12 * np.sin(a * np.pi / 2)]), np.column_stack([-0.62 - 0.30 * np.sin(a * np.pi / 2), 0.86 + 0.24 * np.cos(a * np.pi / 2)]), [(-1.10, 0.46), (-1.02, 0.29)]])
    n = len(side)
    ring = [np.column_stack([side[:, 0], np.full(n, u), side[:, 1]]) for u in (-0.38, 0.38)]
    g.append(both_sides(surface(np.stack([np.vstack([r, r[:1]]) for r in ring]), 'gloss', tint=coat(y, 'gloss')), 1.0, 0.0))
    c = side.mean(0)
    for u, r in zip((-1, 1), ring):
        m_ = V(c[0], u * 0.38, c[1])
        f = [(i, (i + 1) % n, n) if u > 0 else ((i + 1) % n, i, n) for i in range(n)]
        e = mesh(np.vstack([r, m_[None]]), f, 'gloss', 20, coat(y, 'gloss'))
        g.append(e if (e.n[:, 1] * u).mean() > 0 else flip(e))
        g.append(text('垃圾車', 0.22, '#1f6a45', 0.0).turn(np.pi if u > 0 else 0.0).put((-0.30, u * 0.386, 0.78)))
        g.append(box((-0.84, u * 0.384 - 0.004, 0.48), (0.26, u * 0.384 + 0.004, 0.55), 'gloss', coat('#2f7d4f', 'gloss'), 0.002))
    g.append(box((-1.14, -0.30, 0.40), (-1.06, 0.30, 0.74), 'gloss', coat(k, 'gloss'), 0.01))
    for s in (-1, 1):
        g.append(box((-1.15, s * 0.33 - 0.03, 0.44), (-1.09, s * 0.33 + 0.03, 0.56), 'gloss', coat('#c8281e', 'gloss'), 0.01))
    # 喇叭和警示燈
    g += [lathe([(0.035, 0), (0.045, 0.04), (0.10, 0.12), (0.085, 0.12), (0.02, 0.04)], 12, 'gloss', coat('#d9dcdd', 'gloss'), 50).turn(np.pi / 2, 1).put((0.72, 0.12, 1.05)), drum((0.60, -0.14, 0.98), 0.05, 0.09, '#ff9a2a', 'glow', 10)]
    return join(g).on_vertices()


def scooter(color=RED, rider=None):
    """機車：車頭朝 +x"""
    g = [wheel_(0.10, 0.05).put((x, 0, 0.10)) for x in (-0.27, 0.27)]
    side = Polygon([(-0.36, 0.17), (-0.34, 0.30), (-0.05, 0.30), (0.0, 0.17), (0.14, 0.15), (0.20, 0.40), (0.25, 0.41), (0.29, 0.22), (0.20, 0.09), (-0.05, 0.08), (-0.2, 0.12)]).buffer(-0.012).buffer(0.024, 4)
    g.append(kit.plate(side, -0.07, 0.07, 'gloss', coat(color, 'gloss')))
    g.append(box((-0.33, -0.065, 0.295), (-0.04, 0.065, 0.345), 'painted', coat('#26282b'), 0.02))
    g.append(rod((0.215, -0.15, 0.45), (0.215, 0.15, 0.45), 0.014, '#2a2d30', sides=6)), g.append(ball((0.265, 0, 0.36), 0.035, '#fdf6dc', 'gloss', 1))
    for s in (-1, 1):
        g.append(rod((0.215, s * 0.12, 0.45), (0.20, s * 0.17, 0.54), 0.006, '#2a2d30', sides=4)), g.append(ball((0.20, s * 0.17, 0.55), 0.022, '#c9ced1', 'gloss', 1))
    if rider:
        skin = '#d9a47c'
        g += [tube(np.array([(-0.18, 0, 0.36), (-0.15, 0, 0.52), (-0.10, 0, 0.66)]), [0.085, 0.10, 0.07], 8, 'cloth', coat(rider, 'cloth')), ball((-0.07, 0, 0.77), 0.075, skin, 'clay', 2)]
        p, f = kit.ico(2)
        cap_ = mesh(np.where(p[:, 2:] < -0.15, p * [1, 1, 0.1], p) * 0.098 + V(-0.075, 0, 0.785), f, 'gloss', 60, coat('#f3b62b', 'gloss'))
        g.append(cap_)
        for s in (-1, 1):
            g.append(tube(np.array([(-0.11, s * 0.09, 0.62), (0.02, s * 0.14, 0.52), (0.19, s * 0.12, 0.47)]), [0.032, 0.028, 0.022], 6, 'cloth', coat(rider, 'cloth')))
            g.append(tube(np.array([(-0.17, s * 0.06, 0.37), (0.02, s * 0.09, 0.36), (0.06, s * 0.08, 0.17)]), [0.045, 0.040, 0.030], 6, 'cloth', coat('#2f3d52', 'cloth')))
    return join(g).on_vertices()


# ── 高鐵 ──
def bullet(cars=3, W=1.12, H=1.18, body=4.6, nose=3.2, gap=0.14):
    """兩頭都是流線型車頭的列車：沿著 x，中心在原點、軌面 z = 0"""
    n = 28
    a = np.radians(np.linspace(-90, 270, n + 1)[:-1])
    sq = lambda q, e: np.sign(q) * np.abs(q) ** e
    base = np.column_stack([sq(np.cos(a), 0.46) * W / 2, sq(np.sin(a), 0.50) * H / 2 + H / 2 + 0.10])
    g = []
    total = cars * body + (cars - 1) * gap + 2 * nose
    x0 = -total / 2

    def paint(z, k=1.0):
        """白車身，窗戶上下兩條線"""
        if z < 0.30:
            return '#6d7378'
        if 0.435 < z < 0.475:
            return ORANGE
        if 0.475 < z < 0.505:
            return INK
        return '#f3f2ec'
    # 用很細的格子上色：高度剛好切在線上
    cut = np.array([0.30, 0.435, 0.475, 0.505, 0.66, 0.90])

    def ring_of(s, drop=0.0, wide=1.0, high=1.0):
        t = np.unique(np.round(np.r_[base[:, 1][:n // 2 + 1], cut], 4))
        t = np.sort(t)
        y = np.interp(t, base[:n // 2 + 1, 1], np.maximum(base[:n // 2 + 1, 0], 0))
        L = np.r_[y, -y[::-1][1:-1]]
        z = np.r_[t, t[::-1][1:-1]]
        return np.column_stack([np.full(len(L), s), L * wide, 0.12 + (z - 0.12) * high - drop]), z
    _, zz = ring_of(0)
    m = len(zz)
    mid = (zz + np.r_[zz[1:], zz[0]]) / 2
    glass = lambda j: 0.66 < mid[j] < 0.90
    x = x0
    for e in (0, 1):
        # 車頭：越前面越矮越窄，擋風玻璃在中間
        t = np.linspace(0, 1, 15)
        k = 1 - (1 - t) ** 2.1
        rows = np.stack([ring_of(-nose * (1 - q), 0.0, 0.16 + 0.84 * np.sqrt(kk), 0.22 + 0.78 * kk**0.80)[0] for q, kk in zip(t, k)])

        def tone(i, j, t=t):
            q = (t[i] + t[i + 1]) / 2
            if 0.50 < q < 0.74 and mid[j] > 0.98:
                return '#1d262c'
            if q > 0.80 and glass(j) and (q * 26) % 2 < 1.35:
                return '#26323a'
            if mid[j] < 0.30:
                return '#6d7378'
            line = 0.435 < mid[j] < 0.475
            dark = 0.475 < mid[j] < 0.505
            return ORANGE if line and q > 0.10 else INK if dark and q > 0.10 else '#f3f2ec'
        h = shell(rows, tone, 'gloss', True)
        tip = rows[0]
        h2 = mesh(np.vstack([tip, tip.mean(0)[None] - V(0.05, 0, 0)]), [((i + 1) % m, i, m) for i in range(m)], 'gloss', 60, coat('#f3f2ec', 'gloss'))
        h = join([h, h2])
        for s in (-1, 1):
            h = join([h, ball((-nose * 0.80, s * 0.24, 0.40), 0.05, '#fdf3cf', 'glow', 1)])
        g.append(h.put((x0 + nose, 0, 0)) if e == 0 else h.turn(np.pi).put((-x0 - nose, 0, 0)))
    x = x0 + nose
    for c in range(cars):
        xs = np.r_[0, np.sort(np.r_[np.arange(0.35, body - 0.35, 0.36), np.arange(0.35, body - 0.35, 0.36) + 0.25]), body]
        rows = np.stack([ring_of(q)[0] for q in xs])

        def tone(i, j, xs=xs):
            if glass(j) and 0 < i < len(xs) - 2 and i % 2 == 1:
                return '#26323a'
            return paint(mid[j])
        g.append(shell(rows, tone, 'gloss', True).put((x, 0, 0)))
        if c < cars - 1:
            g.append(shell(np.stack([ring_of(q, 0, 0.86, 0.93)[0] for q in (-0.02, gap + 0.02)]), lambda i, j: '#3a3f44', 'painted', True).put((x + body, 0, 0)))
        for q in (0.8, body - 0.8):
            g.append(box((x + q - 0.45, -0.42, -0.06), (x + q + 0.45, 0.42, 0.16), 'painted', coat('#3a3f44'), 0.03))
        x += body + gap
    # 集電弓
    p = V(0, 0, H + 0.10)
    g += [rod(p + V(-0.3, 0, 0.02), p + V(0.1, 0, 0.26), 0.016, '#8f979b'), rod(p + V(0.1, 0, 0.26), p + V(-0.12, 0, 0.46), 0.013, '#8f979b'), rod(p + V(-0.12, -0.34, 0.47), p + V(-0.12, 0.34, 0.47), 0.018, '#4a4f54'), box(p + V(-0.42, -0.2, -0.02), p + V(-0.1, 0.2, 0.05), 'painted', coat('#d9dbd6'), 0.015)]
    return join(g).on_vertices()


# ── 風車、飛機 ──
def turbine(high=8.5):
    """離岸風車的塔和機艙：葉片的軸心在 (0, -0.55, high)，朝 -y"""
    g = [lathe([(0.27, -3.0), (0.27, 0.0), (0.25, 0.4), (0.13, high - 0.2), (0, high - 0.2)], 18, 'gloss', coat(WHITE, 'gloss'), 40)]
    g.append(lathe([(0.34, -3.0), (0.34, 0.55), (0.26, 0.60)], 18, 'gloss', coat(YELLOW, 'gloss'), 40)), g.append(lathe([(0.52, 0.46), (0.52, 0.52), (0.2, 0.53)], 18, 'gloss', coat('#c9a02b', 'gloss'), 30))
    t = np.linspace(0, 1, 9)
    a = np.linspace(0, 2 * np.pi, 15)[:-1]
    r = 0.26 * np.array([0.70, 0.92, 1.0, 1.0, 1.0, 0.97, 0.90, 0.72, 0.3])
    p = np.stack([np.column_stack([np.cos(a) * q, np.full(14, -0.42 + 1.35 * s), high + np.sin(a) * q * 1.05]) for q, s in zip(r, t)])
    g.append(shell(p[:, ::-1], lambda i, j: WHITE, 'gloss', True))
    g += [rod((0, 0.75, high + 0.2), (0, 0.75, high + 0.5), 0.012, '#8d979b'), ball((0, 0.6, high + 0.30), 0.045, '#ff4a34', 'glow', 1)]
    return join(g).on_vertices()


def blades(long=3.6, n=3):
    """三片葉子，軸是 y，中心在原點、朝 -y"""
    t = np.linspace(0, 1, 13)
    a = np.linspace(0, 2 * np.pi, 11)[:-1]
    wide = np.interp(t, [0, 0.06, 0.2, 0.6, 1], [0.09, 0.10, 0.27, 0.15, 0.03])
    thick = np.interp(t, [0, 0.06, 0.2, 0.6, 1], [0.09, 0.09, 0.055, 0.03, 0.008])
    turn = np.interp(t, [0, 0.15, 1], [0.0, 0.55, 0.05])
    rows = []
    for s, w, h, q in zip(t, wide, thick, turn):
        x, y = np.cos(a) * w * 0.5 + 0.22 * w, np.sin(a) * h * 0.5
        rows.append(np.column_stack([x * np.cos(q) - y * np.sin(q), x * np.sin(q) + y * np.cos(q), np.full(10, 0.12 + s * long)]))
    one = shell(np.stack(rows), lambda i, j: RED if i in (9, 10) else WHITE, 'gloss', True)
    g = [one.copy().turn(k * 2 * np.pi / n, 1) for k in range(n)]
    g.append(lathe([(0, -0.10), (0.15, -0.10), (0.18, -0.06), (0.17, 0.08), (0.10, 0.20), (0, 0.24)], 16, 'gloss', coat(WHITE, 'gloss'), 50).turn(np.pi / 2, 0))
    return join(g).on_vertices()


def plane(color=TEAL, L=5.2):
    """客機：機頭朝 +x，機身中心在原點"""
    a = np.radians(np.arange(20) * 18 + 9)
    t = np.array([0, 0.02, 0.06, 0.12, 0.2, 0.35, 0.5, 0.65, 0.78, 0.88, 0.95, 1.0])
    r = np.array([0.04, 0.12, 0.20, 0.265, 0.30, 0.31, 0.31, 0.305, 0.25, 0.165, 0.09, 0.03])
    zc = np.interp(t, [0, 0.12, 0.7, 1], [-0.07, 0, 0, 0.17])
    rows = np.stack([np.column_stack([np.full(20, L / 2 - s * L), np.cos(a) * q, z + np.sin(a) * q]) for s, q, z in zip(t, r, zc)])
    fine = np.linspace(0, 1, 60)
    s_ = np.interp(fine, np.linspace(0, 1, 12), t)
    rows = np.stack([np.stack([np.interp(s_, t, rows[:, j, k]) for k in range(3)], -1) for j in range(20)], 1)

    def tone(i, j):
        z = np.sin(a[j] + np.radians(9))
        x = s_[i]
        if 0.055 < x < 0.085 and 0.25 < z < 0.85:
            return '#1d262c'
        if 0.16 < x < 0.80 and 0.12 < z < 0.34 and i % 2 == 0:
            return '#2c3a44'
        if z < -0.35:
            return '#c9cfd2'
        if x > 0.80 or (-0.35 < z < -0.05):
            return color
        return '#f6f4ee'
    g = [shell(rows, tone, 'gloss', True)]

    def wing(root, tip, thick, col):
        """`root`、`tip`：(前緣, 後緣) 兩點"""
        A, B = (np.array(q, float) for q in (root, tip))
        P = []
        for (f, b), h in ((A, thick), (B, thick * 0.35)):
            m = f * 0.65 + b * 0.35
            up = unit(np.cross(b - f, B.mean(0) - A.mean(0)))
            up = up * (1 if up[2] >= 0 else -1) if abs(up[2]) > 0.3 else up
            P.append([f, m + up * h, b, m - up * h])
        P = np.array(P)
        q = [(i, (i + 1) % 4) for i in range(4)]
        c = [np.array([P[0, i], P[0, j], P[1, j], P[1, i]]) for i, j in q] + [P[1]]
        out = []
        ctr = P.reshape(-1, 3).mean(0)
        for e in c:
            n = np.cross(e[1] - e[0], e[2] - e[0])
            out.append(e if n @ (e.mean(0) - ctr) > 0 else e[::-1])
        return quads(out, col, 'gloss')
    for s in (-1, 1):
        g.append(wing([(0.45, s * 0.24, -0.12), (-0.62, s * 0.24, -0.12)], [(-0.75, s * 2.35, 0.10), (-1.08, s * 2.35, 0.10)], 0.055, '#dfe3e4'))
        g.append(wing([(-0.75, s * 2.35, 0.10), (-1.08, s * 2.35, 0.10)], [(-1.02, s * 2.44, 0.42), (-1.20, s * 2.44, 0.42)], 0.02, color))
        g.append(wing([(-1.95, s * 0.12, 0.16), (-2.35, s * 0.12, 0.16)], [(-2.42, s * 0.88, 0.24), (-2.62, s * 0.88, 0.24)], 0.025, '#dfe3e4'))
        n = lathe([(0.10, -0.32), (0.135, -0.1), (0.14, 0.2), (0.12, 0.30), (0.09, 0.27), (0.0, 0.2)], 14, 'gloss', coat(color, 'gloss'), 50).turn(np.pi / 2, 1)
        g += [n.put((0.12, s * 0.82, -0.26)), box((-0.18, s * 0.82 - 0.02, -0.16), (0.22, s * 0.82 + 0.02, -0.06), 'gloss', coat('#c9cfd2', 'gloss'), 0.01)]
    g.append(wing([(-1.72, 0, 0.22), (-2.40, 0, 0.24)], [(-2.40, 0, 1.12), (-2.72, 0, 1.12)], 0.035, color))
    return join(g).on_vertices()


# ── 阿里山 ──
BARK = '#a5694a'


def cypress(high=9.0, r=0.62, seed=0, tint='#4f7a4c', dead=False, far=False):
    """紅檜：筆直粗壯、一條一條的樹皮，枝葉一層一層平平地伸出去"""
    rng = np.random.default_rng(seed)
    n, k = (9 if far else 20), (7 if far else 14)
    a = np.linspace(0, 2 * np.pi, n + 1)
    t = np.linspace(0, 1, k)
    w = rng.uniform(0, 6.28)
    lean = V(np.cos(w), np.sin(w), 0) * 0.03 * high
    groove = 1 + (0 if far else 0.09) * np.sin(a * 7 + seed) + 0.05 * np.sin(a * 3 + 2 * seed)
    rad = r * (1.0 * (1 - t) ** 0.75 + 0.10) * (1 + 0.75 * np.exp(-t * high / 0.55))
    p = np.stack([np.stack([np.cos(a) * q * (1 + (groove - 1) * (1.6 - e)), np.sin(a) * q * (1 + (groove - 1) * (1.6 - e)), np.full(n + 1, -0.5 + e * high)], -1) + lean * e**2 for q, e in zip(rad, t)])
    g = [surface(p, 'bark', tint=hexa('#b08a70') * 2.2)]
    if g[0].n[:, :2].reshape(-1, 2) @ np.ones(2) is None or (g[0].n * (g[0].p - [0, 0, 1])).sum() < 0:
        flip(g[0])
    m = 0 if dead else (9 if far else 17)
    for i in range(m):
        e = 0.34 + 0.66 * (i + rng.random() * 0.6) / m
        q = i * 2.4 + rng.uniform(-0.3, 0.3)
        reach = high * (0.255 * (1 - e) ** 0.8 + 0.045) * rng.uniform(0.8, 1.2)
        o = V(0, 0, -0.5 + e * high) + lean * e**2
        d = V(np.cos(q), np.sin(q), 0)
        end = o + d * reach + Z * reach * 0.10
        if not far:
            g.append(tube(np.array([o, o + d * reach * 0.5 + Z * reach * 0.02, end]), [r * 0.16, r * 0.10, r * 0.03], 5, 'bark', hexa(BARK) * 1.3, caps=None, seed=i))
        for b in range(1 if far else 2):
            c = o + d * reach * (0.98 - 0.46 * b) + Z * reach * (0.12 - 0.02 * b) + V(-d[1], d[0], 0) * reach * rng.uniform(-0.25, 0.25)
            g.append(town.crown(c, reach * (0.56 if far else 0.46), 46 if far else 80, tint, seed * 41 + i * 3 + b, 1.0, 0.30, 0.40, 0 if far else 1))
    if not dead:
        g.append(town.crown(V(0, 0, high - 0.35) + lean, high * 0.055 + 0.12, 60, tint, seed + 5, 1.0, 0.3, 1.0, 0 if far else 1))
    return join(g).on_vertices()


HOLLOW = (1.95, 2.5)         # 樹洞的半寬、多高


def hollow_tree(step=0.13, seed=3):
    """千年神木：底下是一個大樹洞，球道從中間穿過去（沿著 y）。上半截被雷劈斷，斷口上長出小樹"""
    H, R = 7.4, 2.75
    half, tall = HOLLOW

    def fn(p):
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        a, r = np.arctan2(y, x), np.hypot(x, y)
        t = np.clip(z / H, -0.2, 1.3)
        ridge = 0.16 * np.sin(a * 9 + 0.6 * np.sin(z * 0.7)) + 0.10 * np.sin(a * 17 + 1.3 + 0.5 * np.sin(z * 1.1)) + 0.16 * np.sin(a * 4 + 0.7)
        w = R * (1 - 0.34 * smooth(0, 1, t)) + 0.95 * np.exp(-np.maximum(z, -0.3) / 0.65) * (0.75 + 0.55 * np.sin(a * 6 + 0.9)) + ridge * (1 + 0.5 * np.exp(-z))
        body = r - w
        # 斷口：高低不平，中間是空的
        lip_ = H - 0.9 + 1.25 * np.sin(a * 2 + 0.8) * 0.55 + 0.5 * np.sin(a * 5 + 2) * 0.5 + 0.25 * np.sin(a * 13)
        body = sculpt.cut(body, lip_ - z, 0.18)
        body = sculpt.cut(body, np.maximum(r - w * 0.62, 3.4 - z), 0.25)
        # 樹洞
        arch = np.abs(x) - half * np.clip(1.0 - 0.10 * np.maximum(z, 0), 0.7, 1)
        dome = np.hypot(x / half, np.maximum(z - (tall - half * 0.75), 0) / (half * 0.75)) - 1
        hole = np.where(z > tall - half * 0.75, dome * half * 0.8, arch) + 0.10 * np.sin(y * 3.1 + z * 2.2) - 0.05
        return sculpt.cut(body, hole, 0.22)
    g = sculpt.carve(fn, (-4.6, -4.6, -0.7), (4.6, 4.6, H + 0.8), step, 'bark', hexa('#a88d78') * 2.2, None, 1.0)
    a = np.arctan2(g.p[:, 1], g.p[:, 0])
    g.uv = np.column_stack([a * 2.75 / kit.REPEAT['bark'], g.p[:, 2] / kit.REPEAT['bark'] / 1.6])
    inside = (np.abs(g.p[:, 0]) < half + 0.12) & (g.p[:, 2] < tall + 0.2) & (np.hypot(g.p[:, 0], g.p[:, 1]) < R + 0.4)
    moss = smooth(0.35, 0.85, g.n[:, 2]) * smooth(-0.2, 0.3, kit.N0(g.p * 0.8, 1, 2))
    g.tint = g.tint * np.where(inside, 0.78, 1.0)[:, None] * (1 - moss[:, None]) + V(0.42, 0.62, 0.28) * moss[:, None]
    out = [g]
    rng = np.random.default_rng(seed)
    for q, z, h in ((0.5, 6.3, 2.6), (2.4, 6.7, 3.3), (4.2, 5.9, 2.1)):
        out.append(cypress(h, 0.13, int(q * 10), '#5d8a50', far=True).put((np.cos(q) * 1.55, np.sin(q) * 1.55, z)))
    for i in range(16):
        q, z = rng.uniform(0, 6.28), rng.uniform(0.6, 5.2)
        if abs(np.cos(q)) < 0.72 and z < 3.2:
            continue
        w = R * (1 - 0.34 * z / H)
        out.append(town.fern(0.55, i, '#6f9a4e', 7).put((np.cos(q) * w, np.sin(q) * w, z), q))
    return join(out).on_vertices()


def loco_red():
    """阿里山小火車頭（柴油機車）：車頭朝 +x，軌面 z = 0"""
    c, y = '#c23b2c', '#f0dfae'
    g = [box((-1.25, -0.42, 0.20), (1.25, 0.42, 0.30), 'painted', coat('#2f3236'), 0.02)]
    g.append(box((-1.20, -0.36, 0.30), (0.30, 0.36, 0.88), 'gloss', coat(c, 'gloss'), 0.05))
    g.append(box((0.30, -0.43, 0.30), (1.10, 0.43, 1.12), 'gloss', coat(c, 'gloss'), 0.05))
    g.append(box((0.24, -0.47, 1.10), (1.16, 0.47, 1.18), 'gloss', coat(c, 'gloss', 0.8), 0.035))
    g.append(box((-1.21, -0.368, 0.46), (0.31, 0.368, 0.54), 'gloss', coat(y, 'gloss'), 0.004)), g.append(box((0.29, -0.438, 0.46), (1.108, 0.438, 0.54), 'gloss', coat(y, 'gloss'), 0.004))
    for s in (-1, 1):
        g.append(bricks([((0.42, s * 0.436 - 0.006, 0.70), (0.66, s * 0.436 + 0.006, 0.98)), ((0.74, s * 0.436 - 0.006, 0.70), (0.98, s * 0.436 + 0.006, 0.98))], '#26343c', 'gloss'))
        g.append(bricks([((x, s * 0.365 - 0.006, 0.60), (x + 0.03, s * 0.365 + 0.006, 0.80)) for x in np.arange(-1.05, 0.15, 0.10)], '#8d2a20', 'gloss'))
        for x in (-0.85, -0.42, 0.42, 0.85):
            g.append(wheel_(0.15, 0.07).put((x, s * 0.33, 0.15)))
        g.append(rod((-0.85, s * 0.385, 0.15), (-0.42, s * 0.385, 0.15), 0.025, '#b9bdb8')), g.append(rod((0.42, s * 0.385, 0.15), (0.85, s * 0.385, 0.15), 0.025, '#b9bdb8'))
    g.append(bricks([((1.098, -0.33, 0.70), (1.112, -0.05, 0.98)), ((1.098, 0.05, 0.70), (1.112, 0.33, 0.98)), ((0.288, -0.30, 0.92), (0.302, 0.30, 1.06))], '#26343c', 'gloss'))
    g += [ball((1.12, 0, 0.60), 0.075, '#fdf3cf', 'gloss', 2), ball((-1.22, 0, 0.72), 0.075, '#fdf3cf', 'gloss', 2), drum((-0.65, 0, 0.88), 0.07, 0.16, '#3a3d40', 'painted', 12)]
    return join(g).on_vertices()


def coach_red(L=2.5):
    """小火車的車廂：紅底、奶油色的線，窗戶開著"""
    c, y = '#c23b2c', '#f0dfae'
    g = [box((-L / 2, -0.42, 0.20), (L / 2, 0.42, 0.32), 'painted', coat('#2f3236'), 0.02), box((-L / 2 + 0.03, -0.43, 0.32), (L / 2 - 0.03, 0.43, 1.10), 'gloss', coat(c, 'gloss'), 0.04)]
    a = np.linspace(0, np.pi, 9)
    p = np.stack([np.column_stack([np.full(9, x), np.cos(a) * 0.48, 1.08 + np.sin(a) * 0.17]) for x in (-L / 2 - 0.04, L / 2 + 0.04)])
    g.append(both_sides(surface(p, 'gloss', tint=coat('#e4ddcb', 'gloss')), 0.7, 0.02))
    for e in (-1, 1):
        g.append(kit.plate(Polygon([(np.cos(q) * 0.47, 1.08 + np.sin(q) * 0.165) for q in a]), -0.01, 0.01, 'gloss', coat(c, 'gloss')).turn(np.pi / 2).put((e * (L / 2 + 0.02), 0, 0)))
    n = int((L - 0.3) / 0.36)
    xs = (np.arange(n) - (n - 1) / 2) * 0.36
    for s in (-1, 1):
        g.append(bricks([((x - 0.13, s * 0.432 - 0.006, 0.66), (x + 0.13, s * 0.432 + 0.006, 0.96)) for x in xs], '#26343c', 'gloss'))
        g.append(bricks([((-L / 2 + 0.03, s * 0.433 - 0.006, 0.46), (L / 2 - 0.03, s * 0.433 + 0.006, 0.54))], y, 'gloss'))
        for x in (-L / 2 + 0.45, -L / 2 + 0.75, L / 2 - 0.75, L / 2 - 0.45):
            g.append(wheel_(0.12, 0.06).put((x, s * 0.33, 0.12)))
    return join(g).on_vertices()


def little_train(coaches=2):
    """火車頭在 +x 那一頭"""
    g = [loco_red().put((1.35, 0, 0))]
    for i in range(coaches):
        g.append(coach_red().put((-1.35 - 2.68 * i, 0, 0)))
        g.append(rod((0.05 - 2.68 * i, 0, 0.26), (-0.12 - 2.68 * i, 0, 0.26), 0.035, '#3a3d40'))
    return join(g).on_vertices()


def track_(a, b, gauge=0.66, every=0.42, sleeper='#7d6552'):
    """直的鐵軌，軌面在兩個端點的高度"""
    a, b = np.array(a, float), np.array(b, float)
    long = np.linalg.norm(b - a)
    n = int(long / every)
    g = [bricks([((-0.52, q * every - 0.06, -0.13), (0.52, q * every + 0.06, -0.06)) for q in range(n + 1)], sleeper, 'wood')]
    for s in (-1, 1):
        g.append(bricks([((s * gauge / 2 - 0.028, 0, -0.07), (s * gauge / 2 + 0.028, long, 0.0))], '#8a8f92', 'gloss'))
    g = join(g)
    d = unit(b - a)
    return g.turn(np.arcsin(d[2]), 0).put(a, rig.turn_to(a, b)).on_vertices()


# ── 燈塔、岩石 ──
def lighthouse(high=6.4):
    """鵝鑾鼻燈塔：白色鐵造的圓塔、黑色的塔頂，外面一圈有槍眼的白圍牆"""
    g = [lathe([(1.28, -0.4), (1.28, 0.25), (1.16, 0.32), (0.98, 1.2), (0.80, high * 0.62), (0.76, high * 0.72)], 30, 'gloss', coat(WHITE, 'gloss'), 30)]
    z = high * 0.72
    g.append(lathe([(0.76, z), (1.10, z + 0.12), (1.14, z + 0.13), (1.14, z + 0.22), (0.6, z + 0.22)], 30, 'gloss', coat('#dfe3e2', 'gloss'), 30))
    # 欄杆
    a = np.arange(20) / 20 * 2 * np.pi
    g += [rod((np.cos(q) * 1.08, np.sin(q) * 1.08, z + 0.2), (np.cos(q) * 1.08, np.sin(q) * 1.08, z + 0.58), 0.012, INK, sides=4) for q in a]
    b = np.linspace(0, 2 * np.pi, 33)
    for h in (0.40, 0.58):
        g.append(tube(np.column_stack([np.cos(b) * 1.08, np.sin(b) * 1.08, np.full(33, z + h)]), 0.015, 5, 'painted', coat(INK), caps=None))
    g.append(lathe([(0.62, z + 0.2), (0.62, z + 0.46), (0.66, z + 0.48), (0.66, z + 0.52)], 24, 'gloss', coat(INK, 'gloss'), 30))
    g.append(lathe([(0.52, z + 0.52), (0.52, z + 1.18)], 12, 'gloss', coat('#a9d3d6', 'gloss'), 20)), g.append(lathe([(0.17, z + 0.55), (0.24, z + 0.75), (0.24, z + 0.95), (0.17, z + 1.12)], 14, 'glow', hexa('#ffe9a8') * 1.6, 40))
    for q in np.arange(12) / 12 * 2 * np.pi:
        g.append(rod((np.cos(q) * 0.53, np.sin(q) * 0.53, z + 0.52), (np.cos(q) * 0.53, np.sin(q) * 0.53, z + 1.18), 0.016, INK, sides=4))
    g.append(lathe([(0.72, z + 1.16), (0.70, z + 1.22), (0.58, z + 1.42), (0.36, z + 1.60), (0.12, z + 1.70), (0.12, z + 1.80), (0.05, z + 1.86), (0.02, z + 2.25), (0, z + 2.26)], 24, 'gloss', coat(INK, 'gloss'), 30))
    # 門、小窗
    g.append(box((-0.24, -1.33, 0.0), (0.24, -1.0, 0.95), 'gloss', coat('#5d7f86', 'gloss'), 0.02)), g.append(box((-0.32, -1.36, 0.95), (0.32, -0.95, 1.05), 'gloss', coat('#dfe3e2', 'gloss'), 0.02))
    for q, h in ((-90, 2.1), (-90, 3.3), (30, 1.7), (30, 2.9), (150, 2.4)):
        q = np.radians(q)
        r = np.interp(h, [0.32, 1.2, high * 0.62], [1.16, 0.98, 0.80])
        g.append(box((-0.10, -0.05, -0.17), (0.10, 0.05, 0.17), 'gloss', coat('#3d5a66', 'gloss'), 0.01).turn(q + np.pi / 2).put((np.cos(q) * r, np.sin(q) * r, h)))
    return join(g).on_vertices()


def rampart(R=3.4, high=1.0, gap=(-0.42, 0.42), n=44, thick=0.30):
    """燈塔的圍牆：上緣一格一格，牆上有槍眼。`gap`：缺口（從 -y 算，弧度）"""
    g, holes = [], []
    for i in range(n):
        a0, a1 = (i + 0.0) / n * 2 * np.pi, (i + 1.0) / n * 2 * np.pi
        m = (a0 + a1) / 2
        d = (m + np.pi / 2 + np.pi) % (2 * np.pi) - np.pi
        if gap[0] < d < gap[1]:
            continue
        w = R * np.pi / n * 1.03
        h = high + (0.17 if i % 2 else 0.0)
        g.append(box((-w, -thick / 2, -0.5), (w, thick / 2, h), 'gloss', coat(WHITE, 'gloss'), 0.02).turn(m - np.pi / 2).put((np.cos(m) * R, np.sin(m) * R, 0)))
        if i % 2:
            g.append(box((-0.035, -thick / 2 - 0.01, high * 0.42), (0.035, thick / 2 + 0.01, high * 0.80), 'painted', coat('#3b4145'), 0.004).turn(m - np.pi / 2).put((np.cos(m) * R, np.sin(m) * R, 0)))
    return join(g).on_vertices()


def sail_rock(seed=5, step=0.2):
    """船帆石：站在海裡、像一片帆的大石頭"""
    def fn(p):
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        w = np.interp(z, [-1.5, 0, 1.2, 2.6, 4.0, 5.0, 5.8], [2.5, 2.1, 1.75, 1.85, 1.5, 0.95, 0.2])
        lean = np.interp(z, [-1.5, 0, 2.5, 5.8], [0, 0, 0.25, 1.05])
        q = np.hypot((x - lean) / w, y / (w * 0.62)) - 1
        n = 0.30 * kit.N0(p * 0.55 + seed, 1, 3) + 0.10 * np.sin(z * 4.2 + 2 * kit.N0(p * 0.4, 1, 2))
        return np.maximum(q * w * 0.7 + n, z - 5.75 + 0.4 * kit.N0(p * 0.9, 1, 2))
    g = sculpt.carve(fn, (-3.4, -2.4, -1.5), (3.6, 2.4, 6.2), step, 'cliff', V(1.42, 1.22, 0.98), 42, 1.0)
    k = smooth(0.55, 0.9, g.n[:, 2]) * smooth(1.6, 3.0, g.p[:, 2])
    g.tint = g.tint * (0.55 + 0.45 * smooth(-0.1, 0.9, g.p[:, 2]))[:, None] * (1 - 0.65 * k[:, None]) + V(0.30, 0.46, 0.18) * 0.65 * k[:, None]
    return g.on_vertices()


# ── 太魯閣 ──
def marble(size, seed=0, step=0.32, flat=None):
    """大理石的岩壁：灰白相間、扭來扭去的紋路。底在 z = -1，`size`：(半寬, 半深, 高)"""
    a, b, h = size

    def fn(p):
        x, y, z = p[..., 0], p[..., 1], p[..., 2]
        t = np.clip(z / h, -0.3, 1)
        n = 0.30 * kit.N0(p * [0.35, 0.35, 0.16] + seed * 7, 1, 3)
        k = 1 - 0.30 * smooth(0.2, 1, t)
        q = np.maximum(np.abs(x) / (a * k), np.abs(y) / (b * k))
        r = np.hypot(x / (a * k), y / (b * k))
        side = (0.6 * q + 0.4 * r - 1) * min(a, b) * 0.9
        step_ = 0.16 * (np.round(z * 0.9 + 1.4 * kit.N0(p * 0.22 + seed, 1, 2)) - (z * 0.9 + 1.4 * kit.N0(p * 0.22 + seed, 1, 2)))
        top = z - h * (1 + 0.16 * kit.N0(np.stack([x, y, 0 * x], -1) * 0.30 + seed, 1, 2))
        return np.maximum(side + n * min(a, b, 2.5) * 0.55 + step_, top)
    g = sculpt.carve(fn, (-a * 1.35, -b * 1.35, -1.0), (a * 1.35, b * 1.35, h * 1.2), step, 'cliff', 1.0, 40, 1.0)
    band = np.sin(g.p[:, 2] * 2.3 + 7.0 * kit.N0(g.p * 0.16 + seed * 3, 1, 3) + g.p[:, 0] * 0.9)
    pale, grey = V(3.0, 2.94, 2.80), V(0.62, 0.70, 0.75)
    g.tint = grey + (pale - grey) * smooth(-0.75, 0.05, band)[:, None]
    k = smooth(0.50, 0.85, g.n[:, 2] + 0.25 * kit.N0(g.p * 0.5, 1, 2)) * smooth(0.6, 1.5, g.p[:, 2])
    g.tint = g.tint * (1 - k[:, None]) + V(0.40, 0.58, 0.24) * k[:, None]
    return g.on_vertices()


def shrine():
    """長春祠：架在瀑布上面的一座小廟"""
    g = [town.pavilion(0.95, 1.35, 6, '#d98a3a', 3, False, False).put((1.9, 0, 0.0)), town.house(2.1, 1.3, (1.15,), 5, 'gable', '#d98a3a', 'plaster', '#e9dcc4', '#8a3324', '#b5402c', 0.35)]
    g.append(bricks([((-1.4, -0.9, -0.5), (2.9, 0.9, 0.0))], '#cfc9bb', 'clay'))
    g.append(town.railing(np.array([(-1.35, -0.85, 0.0), (2.85, -0.85, 0.0)]), 0.42, '#b5402c', 0.55, 3, False, 0.04))
    return join(g).on_vertices()


# ── 隧道、路牌 ──
def rib(half=2.05, high=2.75, w=0.16, color='#cfd3d2', lamp=True):
    """隧道的一圈骨架：跨在路上（沿著 x），底下是空的，兩側各一盞燈"""
    a = np.linspace(0, np.pi, 25)
    c = np.column_stack([np.cos(a) * half, 0 * a, 0.55 + np.sin(a) * (high - 0.55)])
    c = np.vstack([[half, 0, -0.6], c, [-half, 0, -0.6]])
    g = [town.sweep(c, w * 1.6, w, 'clay', coat(color, 'clay'), (0, 1, 0))]
    if lamp:
        for q in (0.72, np.pi - 0.72):
            o, d = V(np.cos(q) * (half - 0.13), 0, 0.55 + np.sin(q) * (high - 0.68)), V(-np.sin(q), 0, np.cos(q))
            g.append(tube(np.array([o - d * 0.30, o + d * 0.30]), 0.045, 6, 'glow', hexa('#ffd98a') * 2.2, caps='glow'))
    return join(g).on_vertices()


def portal(name, half=2.2, high=2.9, wide=4.4, tall=4.4, color='#cdc7b8'):
    """隧道口的牆：朝 -y，路從中間穿過去"""
    a = np.linspace(0, np.pi, 25)
    hole = Polygon([(half, -1.0), *[(np.cos(q) * half, 0.55 + np.sin(q) * (high - 0.55)) for q in a], (-half, -1.0)])
    body = Polygon([(-wide, -1.0), (wide, -1.0), (wide, tall * 0.62), (wide * 0.62, tall * 0.94), (wide * 0.3, tall), (-wide * 0.3, tall), (-wide * 0.62, tall * 0.94), (-wide, tall * 0.62)])
    g = [kit.plate(body.difference(hole), -0.35, 0.35, 'clay', coat(color, 'clay')), kit.plate(hole.buffer(0.24, join_style='mitre').intersection(rect(-9, -0.99, 9, 9)).difference(hole).buffer(-0.002), -0.45, 0.40, 'clay', coat('#a9a498', 'clay'))]
    t = text(name, 0.52, '#7a5a1e', 0.03)
    w = np.ptp(t.p[:, 0]) / 2 + 0.25
    g += [box((-w, -0.47, high + 0.42), (w, -0.33, high + 1.12), 'gloss', coat('#efe6cf', 'gloss'), 0.03), t.put((0, -0.475, high + 0.77))]
    return join(g).on_vertices()


def highway(lines, wide=2.6, green='#1f7a4d', shield=None, arrow=True, post=2.4):
    """公路的綠色路牌：站在 x-z 平面、朝 -y，底在 z = 0"""
    h = 0.34 * len(lines) + 0.28
    z = post + h / 2
    o = rect(-wide / 2, -h / 2, wide / 2, h / 2).buffer(-0.08).buffer(0.08, 4)
    g = [kit.plate(o, -0.035, 0.035, 'gloss', coat(green, 'gloss')).put((0, 0, z)), kit.plate(o.buffer(-0.035).difference(o.buffer(-0.06)), -0.041, 0.0, 'gloss', coat(WHITE, 'gloss')).put((0, 0, z))]
    for i, s in enumerate(lines):
        t = text(s, 0.23, WHITE, 0.0, 'gloss')
        x = -wide / 2 + 0.18 + np.ptp(t.p[:, 0]) / 2 if arrow or shield else 0
        g.append(t.put((x + (0.36 if shield and i == 0 else 0), -0.044, z + h / 2 - 0.31 - 0.34 * i)))
    if shield:
        g.append(kit.plate(Point(0, 0).buffer(0.155, 12), -0.044, 0, 'gloss', coat(WHITE, 'gloss')).put((-wide / 2 + 0.33, 0, z + h / 2 - 0.31))), g.append(text(shield, 0.17, '#1f7a4d', 0.0).put((-wide / 2 + 0.33, -0.047, z + h / 2 - 0.31)))
    if arrow:
        a = Polygon([(-0.035, -0.17), (0.035, -0.17), (0.035, 0.03), (0.11, 0.03), (0, 0.19), (-0.11, 0.03), (-0.035, 0.03)])
        g.append(kit.plate(a, -0.044, 0, 'gloss', coat(WHITE, 'gloss')).put((wide / 2 - 0.27, 0, z)))
    for x in (-wide * 0.32, wide * 0.32):
        g.append(rod((x, 0.06, -0.5), (x, 0.06, z + h * 0.3), 0.045, '#aab1b4', 'gloss', 8))
    return join(g).on_vertices()


def lamp_(high=3.0, arm=0.9):
    """路燈：彎彎的燈桿往 -y 伸"""
    p = spline([(0, 0, -0.3), (0, 0, high * 0.7), (0, -arm * 0.35, high * 0.97), (0, -arm, high)], 14)
    return join([tube(p, np.linspace(0.05, 0.028, 14), 7, 'gloss', coat('#aab1b4', 'gloss'), caps='gloss', up=(1, 0, 0)), drum((0, 0, -0.1), 0.085, 0.35, '#8f979b', 'gloss', 10), box((-0.07, -arm - 0.26, high - 0.035), (0.07, -arm + 0.06, high + 0.03), 'gloss', coat('#c9ced1', 'gloss'), 0.02), box((-0.05, -arm - 0.22, high - 0.045), (0.05, -arm + 0.0, high - 0.032), 'gloss', coat('#fff3cf', 'gloss'), 0.004)]).on_vertices()


# ── 龍虎塔 ──
def jaws(fn, lo, hi, step, color):
    """捏出來的頭：`color(p, n)`"""
    return sculpt.dye(sculpt.carve(fn, lo, hi, step, 'gloss'), color)


def tooth(at, l, r=0.10, down=True):
    return lathe([(0.0, 0.0), (r * 0.55, 0.45 * l), (r, 0.92 * l), (r * 0.9, l + 0.10)], 9, 'gloss', coat('#fff6e2', 'gloss'), 80).put((0, 0, -l)).turn(0 if down else np.pi, 0).put(at)


HALF = 1.56           # 嘴巴讓出來的半寬


def tiger():
    """虎口：球道從嘴巴裡出來。臉朝 -y，球道在 z = 0，門牙大約在 y = -1.6"""
    S = sculpt

    def fn(p):
        q = p * [1, 1, 1]
        x = np.abs(q[:, 0])
        m = np.column_stack([x, q[:, 1], q[:, 2]])
        d = S.ball(m, (0, 1.15, 2.45), (2.15, 1.75, 1.65))
        d = S.weld(d, S.ball(m, (1.55, 0.35, 1.70), (0.95, 1.05, 1.15)), 0.45)
        d = S.weld(d, S.limb(m, (0, 0.55, 3.05), (0, -1.05, 2.52), 0.80, 0.55), 0.5)
        d = S.weld(d, S.ball(m, (0.70, -0.95, 2.05), (0.92, 0.88, 0.62)), 0.18)
        d = S.weld(d, S.limb(m, (1.80, 1.6, 0.25), (1.62, -0.75, 0.10), 0.62, 0.46), 0.35)      # 下巴兩側
        d = S.weld(d, S.limb(m, (1.62, -0.75, 0.05), (0, -1.35, -0.22), 0.46, 0.40), 0.35)
        d = S.weld(d, S.ball(m, (0.86, -0.20, 3.05), (0.60, 0.50, 0.40)), 0.3)                   # 眉骨
        ear = S.ball(m, (1.42, 1.15, 4.05), (0.62, 0.30, 0.66))
        d = S.weld(d, S.cut(ear, S.ball(m, (1.42, 0.82, 4.12), (0.42, 0.32, 0.46)), 0.08), 0.16)
        # 嘴巴：一個大洞
        a, top = HALF, 1.62
        hole = np.maximum(np.maximum(np.where(p[:, 2] > top - 0.7, np.hypot(x / a, (p[:, 2] - top + 0.7) / 0.7) - 1, x / a - 1) * 0.8, -(p[:, 2] - 0.0)), p[:, 1] - 2.4)
        return S.cut(d, hole, 0.12)

    def color(p, n):
        x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        base = coat('#f2922a', 'gloss') * (0.86 + 0.20 * smooth(0.4, 3.4, z))[:, None]
        w = np.maximum.reduce([1 - smooth(0.75, 1.0, np.hypot(x - 0.70, (z - 2.02) * 1.35)), 1 - smooth(0.60, 0.85, z), 1 - smooth(0.42, 0.62, np.hypot((x - 0.88) * 0.9, z - 3.02))]) * (y < 0.35)
        w = np.maximum(w, (1 - smooth(0.9, 1.5, z)) * smooth(0.0, -0.4, y))
        c = S.blend(np.clip(w, 0, 1), base, coat('#fdf3df', 'gloss'))
        # 斑紋：從臉的外側往中間收尖
        wob = 0.35 * kit.N0(p * 1.1, 1, 2)
        band = np.sin(z * 4.6 + 1.2 * np.sin(x * 1.2) + y * 1.3 + wob * 3)
        side = smooth(0.95, 1.9, np.hypot(x, np.maximum(y, 0) * 0.9) + wob)
        k = smooth(1.02 - 0.75 * side, 1.12 - 0.75 * side, band * 0.98 + 0.02) * (z > 0.75)
        k = np.maximum(k, smooth(0.80, 0.90, np.sin((z - 0.10 * x * x) * 17.4 - 55.9)) * (1 - smooth(0.46, 0.62, x)) * (z > 3.16) * (z < 4.20) * (y < 1.4))         # 額頭的「王」
        k = np.maximum(k, (1 - smooth(0.07, 0.11, x)) * (z > 3.15) * (z < 4.05) * (y < 1.4))
        c = S.blend(k * (1 - np.clip(w, 0, 1) * 0.9), c, coat('#2a211d', 'gloss'))
        # 嘴巴裡面、耳朵裡面
        inside = (x < HALF + 0.10) & (z < 1.72) & (z > -0.02) & (y > -1.02)
        c = np.where(inside[:, None], coat('#a3272c', 'gloss'), c)
        inner = (np.hypot((x - 1.42) / 0.40, (z - 4.10) / 0.44) < 1) & (n[:, 1] < -0.2) & (y > 0.75)
        return np.where(inner[:, None], coat('#f3b9a0', 'gloss'), c)
    g = [jaws(fn, (-3.0, -2.2, -0.9), (3.0, 3.1, 5.0), 0.105, color)]
    for s in (-1, 1):
        g.append(eyeball((s * 0.84, -0.50, 3.00), (s * 0.10, -1, 0.05), 0.42, '#fff7d8', '#1c1712', 0.50))
        g.append(tooth((s * 1.02, -1.52, 1.62), 0.72, 0.15)), g.append(tooth((s * 1.40, -1.05, 1.52), 0.34, 0.10))
        g.append(tooth((s * 1.30, -1.12, 0.16), 0.52, 0.13, False)), g.append(tooth((s * 1.52, -0.55, 0.22), 0.30, 0.09, False))
        for i, x in enumerate((0.16, 0.44, 0.72)):
            g.append(tooth((s * x, -1.68 + 0.05 * i, 1.56), 0.24, 0.10))
        for i, (h, e) in enumerate(((2.25, 0.35), (2.05, 0.05), (1.86, -0.28))):
            q = spline([(s * 1.30, -1.42, h), (s * 2.05, -1.72, h + e * 0.5 + 0.05), (s * 2.75, -1.50, h + e)], 9)
            g.append(tube(q, np.linspace(0.028, 0.008, 9), 5, 'gloss', coat('#fdf6e6', 'gloss'), caps='gloss'))
    g.append(sculpt.dye(sculpt.carve(lambda p: sculpt.weld(sculpt.ball(p * [1, 1, 1], (0, -1.62, 2.56), (0.36, 0.24, 0.20)), sculpt.limb(p, (0, -1.72, 2.45), (0, -1.70, 2.12), 0.06, 0.05), 0.12), (-0.5, -2.1, 1.9), (0.5, -1.2, 2.95), 0.055, 'gloss'), lambda p, n: coat('#3a2320', 'gloss')))
    return join(g).on_vertices()


JADE, GOLD = '#2f9a8c', '#e3a83a'


def dragon():
    """龍喉：球道通進嘴巴裡。臉朝 -y，球道在 z = 0"""
    S = sculpt

    def fn(p):
        m = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        d = S.limb(m, (1.86, 2.0, 0.45), (1.72, -0.75, 0.02), 0.72, 0.46)
        d = S.weld(d, S.limb(m, (1.72, -0.75, 0.02), (0, -1.50, -0.26), 0.46, 0.44), 0.35)
        d = S.weld(d, S.ball(m, (0, 2.4, 1.7), (2.15, 1.35, 1.75)), 0.5)
        x = np.abs(p[:, 0])
        hole = np.maximum(np.maximum(x - HALF, -(p[:, 2] - 0.0)), p[:, 1] - 2.3)
        return S.cut(d, np.maximum(hole, p[:, 2] - 2.3), 0.12)

    def color(p, n):
        x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        scale_ = 0.5 + 0.5 * np.sin(y * 7 + np.floor(z * 3.2 + x) * 1.57) * np.sin(z * 9)
        c = S.blend(0.35 * scale_, coat(JADE, 'gloss', 0.95), coat('#1f6f74', 'gloss'))
        c = S.blend(smooth(0.10, -0.30, z), c, coat(GOLD, 'gloss'))
        inside = (x < HALF + 0.08) & (z > -0.02) & (z < 2.35)
        return np.where(inside[:, None], coat('#a3272c', 'gloss'), c)
    g = [jaws(fn, (-3.0, -2.3, -1.0), (3.0, 4.0, 3.8), 0.11, color)]
    top = lantern_models.dragon_top()
    red = (top.tint[:, 0] > 0.6) & (top.tint[:, 1] < 0.35)
    glow = top.layer == kit.LAYER['glow']
    top.tint[red & glow] = coat(JADE, 'gloss') * (top.tint[red & glow][:, :1] / 0.98) * 1.05
    top.layer[glow] = kit.LAYER['gloss']
    g.append(top.scale(1.52).turn(-0.20, 0).put((0, 1.65, 1.86)))
    for s in (-1, 1):
        for y, l in ((-0.95, 0.52), (-0.35, 0.34), (0.25, 0.30)):
            g.append(tooth((s * (1.42 if y < -0.9 else 1.62), y - 0.15, 0.24), l, 0.12, False))
    f = lantern_models.flames((0, -1.75, -0.42), V(0, -0.45, -0.85), V(1, 0, 0), 9, 0.8, 2.6, 41)
    f.layer[:] = kit.LAYER['gloss']
    g.append(f)
    return join(g).on_vertices()


def beast(path, r, kind):
    """接在頭後面的身體：一路通到塔底下"""
    c = spline(path, step=0.22)
    n = 22
    t, rt, up = kit.frames(c)
    a = np.linspace(0, 2 * np.pi, n + 1)
    k = np.linspace(0, 1, len(c))
    rr = np.interp(k, np.linspace(0, 1, len(r)), r)
    p = c[:, None] + (rt[:, None] * np.cos(a)[None, :, None] + up[:, None] * np.sin(a)[None, :, None]) * rr[:, None, None]
    g = surface(p, 'gloss')
    if (g.n * (g.p - np.repeat(c, n + 1, 0))).sum() < 0:
        flip(g)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
    S_, A = np.meshgrid(s, a, indexing='ij')
    down = smooth(-0.35, -0.75, np.sin(A)).ravel()
    if kind == 'tiger':
        q = np.sin(S_ * 5.2 + 0.9 * np.sin(A * 2 + 1) + 0.8 * np.sin(A * 5)).ravel()
        g.tint = sculpt.blend(smooth(0.35, 0.55, q) * (1 - down), sculpt.blend(down, coat('#f2922a', 'gloss'), coat('#fdf3df', 'gloss')), coat('#2a211d', 'gloss'))
    else:
        q = (0.5 + 0.5 * np.sin(S_ * 8 + np.floor(A * 11 / np.pi) * np.pi)).ravel()
        g.tint = sculpt.blend(down, sculpt.blend(q * 0.5, coat(JADE, 'gloss'), coat('#1f6f74', 'gloss')), coat(GOLD, 'gloss'))
    out = [g]
    if kind == 'dragon':
        for i in range(3, len(c) - 2, 2):
            o = c[i] + up[i] * rr[i]
            out.append(mesh(np.array([o - t[i] * 0.22 - up[i] * 0.05, o + t[i] * 0.22 - up[i] * 0.05, o + up[i] * 0.42 + t[i] * 0.20, o + rt[i] * 0.07, o - rt[i] * 0.07]), [(0, 3, 2), (3, 1, 2), (1, 4, 2), (4, 0, 2)], 'gloss', 60, coat('#f0c05a', 'gloss')))
    return join(out).on_vertices()


def tower7(R=1.75, n=8, seed=0, tile='#e08a2e', wall='#f0cf7a'):
    """七層的塔：黃牆紅柱、橘色的瓦，一層一圈欄杆"""
    g = [lathe([(R + 0.75, -1.6), (R + 0.75, 0.0), (R + 0.62, 0.10), (0, 0.10)], 28, 'clay', coat('#d9d2c2', 'clay'), 30)]
    z = 0.10
    for i in range(7):
        a, h = R - 0.105 * i, 1.12 - 0.03 * i
        ring = lambda r, q: at_z(np.column_stack([np.cos(np.arange(n) * 2 * np.pi / n + np.pi / n), np.sin(np.arange(n) * 2 * np.pi / n + np.pi / n)]) * r / np.cos(np.pi / n), q)
        g.append(loft([ring(a, z), ring(a, z + h)], wall, 'clay', 20))
        g.append(loft([ring(a + 0.03, z + h - 0.16), ring(a + 0.03, z + h)], '#2f7d6a', 'gloss', 20))
        g.append(loft([ring(a + 0.03, z), ring(a + 0.03, z + 0.10)], '#b5402c', 'gloss', 20))
        for k in range(n):
            q = 2 * np.pi * (k + 0.5) / n
            c = V(np.cos(q), np.sin(q), 0) * a / np.cos(np.pi / n)
            g.append(rod(c + Z * z, c + Z * (z + h), 0.075, '#c23b2c', 'gloss', 7))
            e = 2 * np.pi * k / n
            d = [bricks([((-0.24, -0.03, 0.12), (0.24, 0.03, 0.80))], '#b5402c', 'gloss'), bricks([((-0.17, -0.045, 0.18), (0.17, 0.02, 0.72))], '#3b2a24' if k % 2 else '#2f7d6a', 'gloss')]
            g.append(join(d).turn(e + np.pi / 2).put((np.cos(e) * a, np.sin(e) * a, z)))
        last = i == 6
        eave = 0.55 if not last else 0.62
        rise = (a + eave) * 0.72 if last else 0.36
        g += town.ring_roof(n, 0.08 if last else a - 0.03, a + eave, z + h - 0.10, rise, tile, seed + i, lift=0.34, curve=0.45 if last else 0.3, turn=0.0, fascia='#b5402c', coarse=True)
        if last:
            g.append(town.finial(1.4).move(0, 0, z + h - 0.12 + rise))
        else:
            # 外面一圈走廊的欄杆
            b = ring(a - 0.105 + 0.30, z + h + 0.30)
            for u in (0.16, 0.30):
                g.append(tube(np.vstack([b, b[:1]]) + Z * (u - 0.02), 0.022, 5, 'gloss', coat('#3f8f7a', 'gloss'), caps=None))
        z += h + (0.0 if last else 0.18)
    return join(g).on_vertices()


def bloom(r=0.26, color='#f7b7cc'):
    """荷花：三圈花瓣"""
    g = []
    for k, (n, lift, l) in enumerate(((9, 0.35, 1.0), (7, 0.85, 0.92), (5, 1.25, 0.75))):
        for i in range(n):
            a = 2 * np.pi * (i + 0.5 * (k % 2)) / n
            d, u = V(np.cos(a), np.sin(a), 0), V(-np.sin(a), np.cos(a), 0)
            w = d * np.cos(lift) + Z * np.sin(lift)
            q = np.array([d * 0.05 * r, w * l * r * 0.55 + u * 0.24 * r, w * l * r * 1.05, w * l * r * 0.55 - u * 0.24 * r])
            g.append(quads([q, q[::-1]], [color, '#fbe3ea'], 'gloss'))
    g.append(drum((0, 0, 0), 0.16 * r, 0.32 * r, '#f0c14a', 'gloss', 9))
    return join(g)


def pads(n=9, r=(0.35, 0.62), seed=0, wide=2.0):
    """一片荷葉，中間開幾朵花"""
    rng = np.random.default_rng(seed)
    g, at = [], []
    for i in range(n * 12):
        q, k = rng.uniform(-wide, wide, 2), rng.uniform(*r)
        if np.hypot(*q) > wide or any(np.hypot(*(q - o)) < (k + e) * 0.86 for o, e in at):
            continue
        at.append((q, k))
        a = np.linspace(0.16, 2 * np.pi - 0.16, 17) + rng.uniform(0, 6)
        p = np.vstack([[[*q, 0.03]], np.column_stack([q[0] + np.cos(a) * k, q[1] + np.sin(a) * k, 0.035 + 0.03 * rng.random(17)])])
        f = [(0, j, j + 1) for j in range(1, 17)]
        m = mesh(p, f, 'gloss', 60, coat(('#4f9a4a', '#5fa852', '#458a48')[i % 3], 'gloss'))
        m.tint = m.tint * np.where(np.hypot(*(m.p[:, :2] - q).T) < 0.01, 1.35, 0.95)[:, None]
        g.append(up_side(m))
        if len(at) >= n:
            break
    for q, k in at[::3]:
        g.append(bloom(0.26).put((q[0] + k * 0.5, q[1], 0.10)))
    return join(g).on_vertices()


# ── 稻田、大樹、天燈 ──
def rice(shape, z, h=0.34, cell=0.28, gold=0.8, seed=0, lines=0.0, tufts=False):
    """一片稻子：邊緣整齊、上面一排一排起伏。`shape` 是世界座標的輪廓，`z(x, y)` 田有多高，`gold`：熟了多少，`tufts`：靠近球道的多種一層稻穗"""
    p, f, d = rig.sheet(shape, 0, cell, (0.09,), True)
    q = p[:, :2]
    row = np.cos(lines), np.sin(lines)
    s = -q[:, 0] * row[1] + q[:, 1] * row[0]
    n = kit.N0(q + seed * 9, 1.3, 2)
    top = h * smooth(-0.005, 0.08, d) * (0.84 + 0.20 * np.abs(np.sin(s * np.pi / 0.62)) + 0.18 * n)
    p = np.column_stack([q, z(q[:, 0], q[:, 1]) + top - 0.04])
    g = kit.Part(p, f, np.tile(Z, (len(p), 1)), q / 1.1, 'grass', 1.0)
    e = p[f]
    fn = np.cross(e[:, 1] - e[:, 0], e[:, 2] - e[:, 0])
    vn = np.zeros_like(p)
    for k in range(3):
        np.add.at(vn, f[:, k], fn)
    g.n = unit(vn)
    a, b = hexa('#6f9a35'), hexa('#e0b33c')
    k = np.clip(gold + 0.35 * kit.N0(q + 50, 0.16, 2) + 0.25 * n, 0, 1)
    c = a + (b - a) * k[:, None]
    g.tint = c * (0.50 + 0.58 * np.clip(top / h, 0, 1.15))[:, None] * 3.6
    g = [g]
    if tufts:
        rng = np.random.default_rng(seed)
        x0, y0, x1, y1 = shape.bounds
        r = np.hypot(x1 - x0, y1 - y0) / 2
        U, W = np.meshgrid(np.arange(-r, r, 0.23), np.arange(-r, r, 0.31))
        U = U + rng.uniform(-0.07, 0.07, U.shape)
        c0 = ((x0 + x1) / 2, (y0 + y1) / 2)
        t = np.column_stack([(c0[0] + U * row[0] - W * row[1]).ravel(), (c0[1] + U * row[1] + W * row[0]).ravel()])
        t = t[shapely.contains_xy(shape.buffer(-0.05), t[:, 0], t[:, 1])]
        m = len(t)
        if m:
            a_ = rng.uniform(0, 6.28, m)
            x = np.stack([np.cos(a_), np.sin(a_), 0 * a_], -1) * rng.uniform(0.07, 0.11, m)[:, None]
            lean = np.stack([np.cos(a_ + 1.6), np.sin(a_ + 1.6), 0 * a_], -1) * rng.uniform(0.02, 0.12, m)[:, None]
            base = np.column_stack([t, z(t[:, 0], t[:, 1]) + h * 0.62])
            tip = base + lean + Z * (h * rng.uniform(0.55, 0.85, m))[:, None]
            P = np.stack([base - x, base + x, tip], 1).reshape(-1, 3)
            k = np.clip(gold + 0.3 * rng.normal(size=m), 0, 1)[:, None]
            col = (a + (hexa('#f0cd62') - a) * k) * rng.uniform(0.85, 1.25, (m, 1)) * 2.1
            T = np.stack([col * 0.7, col * 0.7, col * 1.25], 1).reshape(-1, 3)
            g.append(kit.fix(kit.Part(P, np.arange(3 * m).reshape(-1, 3), np.tile(unit(V(0, 0.2, 1)), (3 * m, 1)), np.tile([[0.2, 0.1], [0.4, 0.1], [0.3, 0.5]], (m, 1)) + np.repeat(rng.random((m, 2)) * 3, 3, 0), 'leaf', T, sway=0.5)))
    return join(g).on_vertices()


def big_tree(seed=4, high=7.6):
    """路盡頭的茄苳樹：樹冠很寬，底下可以乘涼"""
    rng = np.random.default_rng(seed)
    trunk = spline([(0, 0, -0.4), (0.08, 0.0, 0.8), (-0.10, 0.10, 1.7), (0.05, 0.0, 2.6)], 9)
    g = [tube(trunk, np.linspace(0.62, 0.40, 9) * (1 + 0.45 * np.exp(-np.linspace(0, 6, 9))), 14, 'bark', hexa('#a08c7c') * 2.0, caps=None, seed=1, up=(1, 0, 0))]
    top = trunk[-1]
    for i in range(15):
        a, k = i * 2.4, (i + 0.5) / 15
        r = 3.35 * np.sqrt(1 - 0.9 * k) * (0.55 + 0.5 * rng.random())
        c = top + V(np.cos(a) * r, np.sin(a) * r, 0.55 + 3.3 * k + rng.uniform(-0.2, 0.2))
        s = 1.45 * rng.uniform(0.85, 1.12) * (1.05 - 0.22 * k)
        g.append(town.crown(c, s, 210, ('#86b24a', '#96c056', '#7aa646')[i % 3], seed * 7 + i, 1.0, 0.26, 0.74))
        if k < 0.7:
            m = (top + c) / 2 + V(0, 0, -0.25)
            g.append(tube(spline([top - Z * 0.4, m, c], 6), np.linspace(0.24, 0.07, 6), 7, 'bark', hexa('#8a7464') * 1.4, caps=None, seed=i))
    return join(g).on_vertices()


def betel(high=4.6, seed=0):
    """檳榔樹：細細高高的，頂上一小叢葉子"""
    from pirate_models import frond
    rng = np.random.default_rng(seed)
    w = rng.uniform(0, 6.28)
    p = np.array([(np.cos(w) * 0.16 * t * t, np.sin(w) * 0.16 * t * t, -0.3 + t * high) for t in np.linspace(0, 1, 7)])
    g = [tube(p, np.linspace(0.085, 0.055, 7), 6, 'bark', V(1.9, 1.85, 1.6), caps=None, seed=seed), tube(np.array([p[-1], p[-1] + Z * 0.42]), [0.075, 0.05], 6, 'gloss', coat('#7fae4a', 'gloss'), caps=None)]
    for i in range(9):
        a = i * 2.4
        g.append(frond(1.15, 0.75 - 0.10 * i, 1.5, i, '#78a840', 9, 0.34, True).turn(a).put(p[-1] + Z * 0.40))
    return join(g).on_vertices()


def sky_lamp(s=1.0, color=(1.30, 0.40, 0.07)):
    """天燈：紙做的，底下一圈火。開口在 z = 0"""
    a = np.linspace(0, 2 * np.pi, 21)
    prof = np.array([(0.30, 0.0), (0.42, 0.30), (0.47, 0.62), (0.42, 0.90), (0.24, 1.06), (0.0, 1.10)]) * s
    c = spline(np.column_stack([prof[:, 0], 0 * prof[:, 0], prof[:, 1]]), 9)
    p = np.stack([np.column_stack([np.cos(a) * r, np.sin(a) * r, np.full(21, z)]) for r, z in c[:, [0, 2]]])
    g = surface(p, 'glow')
    if (g.n * (g.p - [0, 0, 0.6 * s])).sum() < 0:
        flip(g)
    t = g.p[:, 2] / (1.1 * s)
    g.tint = np.asarray(color) * (1.35 - 0.85 * t)[:, None] * (0.92 + 0.08 * np.cos(np.arctan2(g.p[:, 1], g.p[:, 0]) * 4))[:, None]
    out = [g, tube(np.column_stack([np.cos(a), np.sin(a), 0 * a]) * 0.30 * s, 0.012, 4, 'wood', hexa('#caa46c'), caps=None), ball((0, 0, 0.05 * s), 0.05 * s, '#ffd98a', 'glow', 1)]
    return join(out).on_vertices()


# ── 高架橋 ──
def pier(high, wide=3.0, color='#c9c6bc'):
    """橋墩：上面往兩邊張開。頂端在 z = 0，往下 `high`；橋沿著 y"""
    ring = lambda a, b, z: at_z(np.array([(-a, -b * 0.6), (-a * 0.86, -b), (a * 0.86, -b), (a, -b * 0.6), (a, b * 0.6), (a * 0.86, b), (-a * 0.86, b), (-a, b * 0.6)]), z)
    a = wide * 0.46
    return loft([ring(0.46, 0.30, -high), ring(0.46, 0.30, -1.25), ring(0.56, 0.32, -0.95), ring(a, 0.38, -0.42), ring(a, 0.38, 0.0)], color, 'clay', 30).on_vertices()


def mast(high=2.35, arm=1.15):
    """電車線的桿子：橫臂往 +x 伸"""
    g = [box((-0.05, -0.05, 0), (0.05, 0.05, high), 'gloss', coat('#a9b0b3', 'gloss'), 0.012), rod((0, 0, high - 0.15), (arm, 0, high - 0.45), 0.022, '#a9b0b3', 'gloss', 5), rod((0, 0, high - 0.75), (arm * 0.95, 0, high - 0.47), 0.018, '#a9b0b3', 'gloss', 5)]
    g += [drum((0.10 + 0.07 * i, 0, high - 0.215 - 0.018 * i), 0.035, 0.03, '#8a4a34', 'gloss', 8) for i in range(3)]
    return join(g).on_vertices()


def viaduct(pts, wide=2.7, thick=0.36, rim=0.34, color='#d3d0c6'):
    """高架橋的橋面：沿著 `pts`，箱型梁、兩側矮牆、一雙鐵軌。軌面在點的高度"""
    p = np.asarray(pts, float)
    d = unit(np.gradient(p, axis=0) * [1, 1, 0])
    x = np.column_stack([d[:, 1], -d[:, 0], 0 * d[:, 0]])
    a = wide / 2
    prof = [(-a * 0.55, -thick - 0.45), (-a * 0.8, -thick), (-a, -thick + 0.05), (-a, rim), (-a + 0.12, rim), (-a + 0.12, -0.10), (a - 0.12, -0.10), (a - 0.12, rim), (a, rim), (a, -thick + 0.05), (a * 0.8, -thick), (a * 0.55, -thick - 0.45), (-a * 0.55, -thick - 0.45)]
    g = []
    for (u0, z0), (u1, z1) in zip(prof[:-1], prof[1:]):
        q = np.stack([p + x * u0 + Z * z0, p + x * u1 + Z * z1], 1)
        s = surface(q, 'clay', tint=coat(color, 'clay'))
        out = Z * (u1 - u0) - x * (z1 - z0)
        if (s.n.reshape(len(p), 2, 3)[:, 0] * out).sum() < 0:
            flip(s)
        g.append(s)
    for u in (-0.36, 0.36):
        top = np.stack([p + x * (u - 0.03), p + x * (u + 0.03)], 1)
        g.append(up_side(surface(top, 'gloss', tint=coat('#a5abad', 'gloss'))))
        for w in (-0.03, 0.03):
            g.append(both_sides(surface(np.stack([p + x * (u + w) + Z * -0.10, p + x * (u + w)], 1), 'gloss', tint=coat('#8a6a54', 'gloss')), 0.9, 0.002))
    return join(g).on_vertices()


def salt(r=2.4, high=2.6, seed=0):
    """鹽山"""
    a, t = np.linspace(0, 2 * np.pi, 33), np.linspace(0, 1, 10)
    n = kit.N0(np.stack([np.cos(a)[None] * (1 - t[:, None]) * 2, np.sin(a)[None] * (1 - t[:, None]) * 2, t[:, None] * 2 + 0 * a[None]], -1) + seed * 9, 1, 3)
    q = r * (1 - t[:, None]) ** 0.92 * (1 + 0.14 * n)
    p = np.stack([np.cos(a)[None] * q, np.sin(a)[None] * q, high * t[:, None] * (1 + 0.05 * n) - 0.15], -1)
    g = up_side(surface(p, 'snow', tint=V(1.02, 1.0, 0.97)))
    return g.on_vertices()


def fort():
    """赤崁樓：紅磚的高臺上兩層的樓閣"""
    g = [box((-3.0, -1.9, -0.6), (3.0, 1.9, 1.25), 'brick', 1.0, 0.03)]
    g.append(bricks([((-3.06, -1.96, 1.20), (3.06, 1.96, 1.34))], '#e6dcc6', 'clay'))
    for e, m in (((0, -1.86), 0), ((0, 1.86), np.pi)):
        g.append(town.railing(np.array([(-2.9, -1.82, 1.34), (2.9, -1.82, 1.34)]), 0.34, '#3f8f7a', 0.6, 3, False, 0.04).turn(m))
    for x in (-2.9, 2.9):
        g.append(town.railing(np.array([(x, -1.82, 1.34), (x, 1.82, 1.34)]), 0.34, '#3f8f7a', 0.6, 3, False, 0.04))
    # 石階
    g.append(town.steps(1.3, 0.21, 0.205, 9, 2, V(1.5, 1.4, 1.2)).put((0, -3.75, -0.55)))
    # 樓
    for z, L, D, h in ((1.34, 3.6, 2.3, 1.15), (2.95, 2.6, 1.5, 0.95)):
        g.append(box((-L / 2, -D / 2, z), (L / 2, D / 2, z + h), 'clay', coat('#efe3c8', 'clay'), 0.02))
        for x in np.linspace(-L / 2 - 0.18, L / 2 + 0.18, 5):
            for y in (-D / 2 - 0.22, D / 2 + 0.22):
                g.append(rod((x, y, z), (x, y, z + h + 0.1), 0.055, '#b5402c', 'gloss', 8))
        for x in (-L * 0.30, 0, L * 0.30):
            g.append(box((x - 0.28, -D / 2 - 0.03, z + 0.05), (x + 0.28, -D / 2 + 0.02, z + h * 0.82), 'gloss', coat('#2f6f62', 'gloss'), 0.02))
    g += town.skirt(3.6, 2.3, 2.62, 0.62, 0.42, '#d98a3a', 3, 0.30, 0.3, fascia='#b5402c', coarse=True)
    roof = town.hipped(2.6, 1.5, 3.95, 34, 0.62, '#d98a3a', 4, 0.36, 0.45, '#b5402c', True)
    g += roof[0] if isinstance(roof, tuple) else roof
    sign = [box((-0.55, -0.04, -0.2), (0.55, 0.04, 0.2), 'gloss', coat('#23345a', 'gloss'), 0.02), text('赤崁樓', 0.24, '#f0d28a', 0.0).put((0, -0.045, 0))]
    g.append(join(sign).put((0, -1.42, 3.62)))
    return join(g).on_vertices()


def island(r, high, seed=0, tint=(1.35, 1.25, 1.05), turtle=False):
    """海上的小島。`turtle`：龜山島，一頭有伸出去的頭"""
    t, a = np.linspace(0, 1, 17), np.linspace(0, 2 * np.pi, 57)
    x, y = np.cos(a) * r * t[:, None] * 1.45, np.sin(a) * r * t[:, None]
    n = kit.N0(np.stack([x, y], -1) / r * 1.4 + seed * 7, 1, 4)
    z = high * np.maximum(1 - t[:, None] ** 1.25, 0) ** 1.15 * (0.78 + 0.62 * n) + 0.55 * smooth(1.0, 0.90, t)[:, None] - 0.30
    if turtle:
        z = np.maximum(z, high * 0.42 * np.exp(-((x - r * 1.18) / (r * 0.24)) ** 2 - (y / (r * 0.22)) ** 2) - 0.3)
    g = up_side(surface(np.stack([x, y, z], -1), 'cliff', tint=V(*tint)))
    g.uv = g.p[:, :2] / 5
    g.mix = np.clip(smooth(0.35, 0.62, g.n[:, 2]) * smooth(0.35, 0.9, g.p[:, 2]), 0, 1)
    g.layer2[:] = kit.LAYER['grass']
    return g.on_vertices()


def ship(L=7.5, color='#b5402c', seed=0):
    """貨櫃船：船頭朝 +x，水線在 z = 0"""
    rng = np.random.default_rng(seed)
    t = np.linspace(0, 1, 15)
    w = 0.72 * np.interp(t, [0, 0.06, 0.2, 0.75, 0.92, 1], [0.80, 0.95, 1, 1, 0.62, 0.05])
    x = (t - 0.5) * L
    rows = np.stack([np.stack([x + np.where(t > 0.85, (t - 0.85) * z * 1.6, 0), s * w * k, np.full(15, z)], -1) for s, k, z in ((-1, 0.72, -0.5), (-1, 0.94, 0.0), (-1, 1.0, 0.62), (1, 1.0, 0.62), (1, 0.94, 0.0), (1, 0.72, -0.5))], 1)
    g = [shell(rows[:, ::-1], lambda i, j: {0: color, 1: '#2b3a4a', 2: None, 3: '#2b3a4a', 4: color}.get(j), 'gloss')]
    g.append(up_side(surface(np.stack([rows[:, 2] - Z * 0.06, rows[:, 3] - Z * 0.06], 1), 'gloss', tint=coat('#8f5a48', 'gloss'))))
    if (g[0].n * (g[0].p * [0, 1, 0])).sum() < 0:
        flip(g[0])
    cols = ['#c8372b', '#2f6fa8', '#e9e4d6', '#2f7d4f', '#ee7a26', '#8a8f92']
    b, c = [], []
    for i in range(9):
        for j in range(3):
            for k in range(int(rng.integers(1, 4))):
                b.append(((-0.24 * L + i * 0.56, -0.60 + j * 0.41, 0.58 + k * 0.30), (-0.24 * L + i * 0.56 + 0.52, -0.60 + j * 0.41 + 0.38, 0.58 + k * 0.30 + 0.28))), c.append(cols[rng.integers(6)])
    g += [bricks([q], e, 'gloss') for q, e in zip(b, c)]
    g += [box((-0.44 * L, -0.55, 0.56), (-0.30 * L, 0.55, 1.75), 'gloss', coat(WHITE, 'gloss'), 0.03), box((-0.435 * L, -0.70, 1.55), (-0.295 * L, 0.70, 1.82), 'gloss', coat(WHITE, 'gloss'), 0.03), bricks([((-0.294 * L, -0.62, 1.62), (-0.292 * L, 0.62, 1.76))], '#26343c', 'gloss'), drum((-0.39 * L, 0, 1.8), 0.17, 0.42, color, 'gloss', 14)]
    return join(g).on_vertices()


def sailboard(color=RED, seed=0):
    """風浪板"""
    g = [mesh(np.array([(np.cos(a) * 0.62 + 0.0, np.sin(a) * 0.17, 0.03) for a in np.linspace(0, 2 * np.pi, 17)[:-1]]), [list(range(16))[0:3]] + [(0, i, i + 1) for i in range(2, 15)], 'gloss', 60, coat('#f4f1e8', 'gloss'))]
    s = np.array([(0.05, 0, 0.12), (-0.42, 0.10, 0.42), (-0.50, 0.12, 0.62), (-0.10, 0.05, 1.35)])
    t = np.array([(0, 1, 2), (0, 2, 3)])
    g.append(both_sides(mesh(s, t, 'gloss', 60, coat(color, 'gloss')), 0.9, 0.004)), g.append(rod((0.05, 0, 0.03), (-0.10, 0.05, 1.38), 0.014, INK, sides=5))
    return join(g).on_vertices()


def parasol(color=RED, r=0.75):
    """沙灘傘和躺椅"""
    a = np.linspace(0, 2 * np.pi, 17)
    p = np.stack([np.column_stack([np.cos(a) * q, np.sin(a) * q, np.full(17, z)]) for q, z in ((r, 1.12), (r * 0.62, 1.30), (0.02, 1.40))])
    g = [shell(p, lambda i, j: color if (j // 2) % 2 else WHITE, 'gloss'), rod((0, 0, -0.3), (0, 0, 1.44), 0.02, '#d9dcdd', 'gloss')]
    if g[0].n[:, 2].mean() < 0:
        flip(g[0])
    g[0] = both_sides(g[0], 0.75, 0.006)
    g += [bricks([((0.25, 0.30, 0.14), (1.05, 0.66, 0.18))], '#d8b27e', 'wood'), quads([[(0.25, 0.30, 0.18), (0.25, 0.66, 0.18), (-0.02, 0.66, 0.44), (-0.02, 0.30, 0.44)]], '#d8b27e', 'wood')]
    g += [rod((x, y, -0.1), (x, y, 0.15), 0.018, '#8a6a4a') for x in (0.32, 0.98) for y in (0.33, 0.63)]
    return join(g).on_vertices()


def tractor():
    """插秧、收割用的小農機：車頭朝 +x"""
    c = '#d8452a'
    g = [box((-0.10, -0.17, 0.26), (0.62, 0.17, 0.52), 'gloss', coat(c, 'gloss'), 0.04), box((-0.52, -0.24, 0.22), (-0.08, 0.24, 0.34), 'gloss', coat(c, 'gloss'), 0.03), box((-0.46, -0.13, 0.34), (-0.20, 0.13, 0.44), 'painted', coat(INK), 0.03), box((-0.50, -0.13, 0.42), (-0.42, 0.13, 0.66), 'painted', coat(INK), 0.03)]
    for s in (-1, 1):
        g += [wheel_(0.27, 0.13).put((-0.34, s * 0.30, 0.27)), wheel_(0.15, 0.09).put((0.45, s * 0.24, 0.15))]
        g += [rod((x, s * 0.22, 0.34), (x - 0.03, s * 0.22, 1.02), 0.016, INK, sides=5) for x in (-0.06, -0.50)]
    g += [box((-0.62, -0.30, 1.01), (0.06, 0.30, 1.06), 'gloss', coat('#f1ead8', 'gloss'), 0.02), rod((0.40, 0.09, 0.5), (0.40, 0.09, 0.84), 0.022, '#3a3d40'), rod((-0.10, 0, 0.5), (-0.17, 0, 0.62), 0.014, INK), lathe([(0.085, 0), (0.10, 0.012), (0.085, 0.024)], 14, 'painted', coat(INK), 60).turn(-0.5, 1).put((-0.17, 0, 0.62))]
    return join(g).on_vertices()


def scarecrow(seed=0):
    c = ('#c8372b', '#2f6fa8', '#f3b62b')[seed % 3]
    g = [rod((0, 0, -0.3), (0, 0, 1.0), 0.025, '#9a7a54', 'wood'), rod((-0.48, 0, 0.78), (0.48, 0, 0.78), 0.02, '#9a7a54', 'wood')]
    g += [tube(np.array([(0, 0, 0.42), (0, 0, 0.62), (0, 0, 0.84)]), [0.17, 0.15, 0.10], 9, 'cloth', coat(c, 'cloth'), caps='cloth'), tube(np.array([(-0.42, 0, 0.77), (0, 0, 0.80), (0.42, 0, 0.77)]), 0.06, 7, 'cloth', coat(c, 'cloth'), caps='cloth'), ball((0, 0, 0.97), 0.12, '#e6cf9c', 'cloth', 2)]
    g.append(terrace_models.hat(0.75).put((0, 0, 1.03)))
    return join(g).on_vertices()


def frame_arch(half=2.1, high=2.7, deep=2.2, seed=0, step=0.17):
    """大理石的岩洞：路從底下穿過去（沿著 y）"""
    def fn(p):
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        n = kit.N0(p * [0.5, 0.5, 0.3] + seed * 5, 1, 3)
        out = np.maximum(np.hypot(x / (half + 2.2), np.maximum(z, 0) / (high + 1.9)) - 1, np.abs(y) / deep - 1) * 1.6 + 0.55 * n
        a = np.hypot(x / half, np.maximum(z - high * 0.45, 0) / (high * 0.55)) - 1
        return sculpt.cut(out, a * half * 0.8 + 0.22 * kit.N0(p * 0.9 + 9, 1, 2) + 0.08, 0.15)
    a = half + 3.0
    g = sculpt.carve(fn, (-a, -deep * 1.6, -1.2), (a, deep * 1.6, high + 3.0), step, 'cliff', 1.0, 40, 1.0)
    band = np.sin(g.p[:, 2] * 2.6 + 6.0 * kit.N0(g.p * 0.2 + seed * 3, 1, 3) + g.p[:, 0] * 0.7)
    g.tint = V(0.62, 0.70, 0.75) + (V(3.0, 2.94, 2.80) - V(0.62, 0.70, 0.75)) * smooth(-0.75, 0.05, band)[:, None]
    k = smooth(0.50, 0.85, g.n[:, 2] + 0.25 * kit.N0(g.p * 0.5, 1, 2)) * smooth(high * 0.9, high + 0.6, g.p[:, 2])
    g.tint = g.tint * (1 - k[:, None]) + V(0.40, 0.58, 0.24) * k[:, None]
    return g.on_vertices()


def greens(shape, z, yaw, seed):
    """菜園：翻過的土，一排一排的菜"""
    rng = np.random.default_rng(seed)
    p, f, d = rig.sheet(shape, 0, 0.6, (0.12,), True)
    p[:, 2] = z(p[:, 0], p[:, 1]) - 0.03 + 0.09 * smooth(0, 0.12, d)
    soil = kit.Part(p, f, np.tile(Z, (len(p), 1)), p[:, :2] / 1.7, 'grass', hexa('#8a6a4a') * 2.0)
    soil.tint = soil.tint * rng.uniform(0.85, 1.12, (len(p), 1))
    c, s = np.cos(yaw), np.sin(yaw)
    x0, y0, x1, y1 = shape.bounds
    r = np.hypot(x1 - x0, y1 - y0) / 2
    U, W = np.meshgrid(np.arange(-r, r, 0.62), np.arange(-r, r, 0.36))
    W = W + rng.uniform(-0.05, 0.05, W.shape)
    t = np.column_stack([((x0 + x1) / 2 + U * c - W * s).ravel(), ((y0 + y1) / 2 + U * s + W * c).ravel()])
    t = t[shapely.contains_xy(shape.buffer(-0.2), t[:, 0], t[:, 1])]
    g = [soil]
    if len(t):
        m, k = len(t), 7
        a = np.arange(k) * 2 * np.pi / k + rng.uniform(0, 1, (m, 1))
        size = rng.uniform(0.15, 0.22, (m, 1))
        rr = size * rng.uniform(0.8, 1.2, (m, k))
        base = np.column_stack([t, z(t[:, 0], t[:, 1]) + 0.05])
        ring = base[:, None] + np.stack([np.cos(a) * rr, np.sin(a) * rr, rng.uniform(0.02, 0.07, (m, k))], -1)
        mid = base[:, None] + Z * (size[:, None] * 0.95)
        P = np.concatenate([mid, ring], 1).reshape(-1, 3)
        i = np.arange(k)
        F_ = np.column_stack([0 * i, 1 + i, 1 + (i + 1) % k])
        F_ = (np.arange(m)[:, None, None] * (k + 1) + F_).reshape(-1, 3)
        N = np.concatenate([np.tile(Z, (m, 1, 1)), unit(np.stack([np.cos(a), np.sin(a), 0.7 + 0 * a], -1))], 1).reshape(-1, 3)
        leaf = (hexa('#7fc04a'), hexa('#a9cf58'), hexa('#5f9f5a'))[seed % 3]
        T = np.concatenate([np.tile(leaf * 1.5, (m, 1, 1)), np.tile(leaf * 0.85, (m, k, 1))], 1).reshape(-1, 3) * np.repeat(rng.uniform(0.8, 1.15, m), k + 1)[:, None] * 1.5
        g.append(kit.Part(P, F_, N, P[:, :2] / 0.8, 'leaf', T))
    return join(g).on_vertices()


def fir(high=5.0, r=1.0, seed=0, tint='#4f7d52', n=120, bark='#8a6a55'):
    """柳杉：直直的樹幹，一層一層往下垂的枝葉。給成片的樹林用，頂點少"""
    rng = np.random.default_rng(seed)
    low = 0.20 * high
    g = [tube(np.array([(0, 0, -0.5), (0, 0, high * 0.5), (0, 0, high * 0.96)]), [0.030 * high, 0.020 * high, 0.004 * high], 5, 'bark', hexa(bark) * 1.6, caps=None, seed=seed)]
    lay = 5
    for i in range(lay):
        k = i / lay
        z = low + (high - low) * k
        q = r * (1 - k) ** 0.8 * 0.78
        a = np.arange(8) * np.pi / 4 + i
        ring = np.column_stack([np.cos(a) * q, np.sin(a) * q, np.full(8, z)])
        p = np.vstack([ring, [[0, 0, z + (high - low) / lay * 1.7]]])
        f = np.array([[j, (j + 1) % 8, 8] for j in range(8)])
        nn = unit(np.column_stack([np.cos(a), np.sin(a), 0.5 + 0 * a]))
        g.append(kit.Part(p, f, np.vstack([nn, [[0, 0, 1]]]), p[:, [0, 2]], 'leaf', np.vstack([np.tile(hexa(tint) * 0.42, (8, 1)), [hexa(tint) * 0.8]])))
    i = np.arange(n) + 0.5
    k = 1 - np.sqrt(1 - i / n * 0.995)          # 底下多、上面少
    a = i * 2.39996
    q = r * (1 - k) ** 0.8 * rng.uniform(0.82, 1.08, n)
    d = np.column_stack([np.cos(a), np.sin(a), 0 * a])
    at = d * q[:, None] * 0.78 + Z * (low + (high - low) * k)[:, None]
    along = unit(d + Z * rng.uniform(-0.75, -0.30, n)[:, None])
    s = np.cross(d, Z)
    l = (0.52 * r * (1 - 0.55 * k) * rng.uniform(0.8, 1.25, n))[:, None]
    P = np.stack([at - along * l * 0.5, at + s * l * 0.42, at + along * l * 0.75, at - s * l * 0.42], 1)
    N = np.repeat(unit(d * 0.8 + Z * 0.7)[:, None], 4, 1)
    U = np.tile(np.array([[0, 0.5], [0.5, 1], [1, 0.5], [0.5, 0]]), (n, 1, 1)) * 0.8 + rng.random((n, 1, 2)) * 3
    shade = (1.15 + 0.6 * k) * rng.uniform(0.82, 1.2, n)
    T = np.repeat((hexa(tint) * shade[:, None])[:, None], 4, 1) * np.array([0.50, 1.0, 1.35, 1.0])[None, :, None]
    g.append(kit.fix(kit.Part(P.reshape(-1, 3), np.arange(4 * n).reshape(-1, 4), N.reshape(-1, 3), U.reshape(-1, 2), 'leaf', T.reshape(-1, 3), sway=0.35)))
    return join(g).on_vertices()


def crowns(at, r, tint, kind, seed=0, wild=0.17):
    """一大片樹冠，一次做好。`at` 每一叢的中心，`r` 大小，`tint` 顏色，`kind` 0 闊葉遠 1 闊葉近 2 針葉遠 3 針葉近"""
    rng = np.random.default_rng(seed)
    out = []
    ball_, face = kit.ico(1)
    keep = ball_[:, 2] > -0.5
    new = np.cumsum(keep) - 1
    face = new[face[keep[face].all(1)]]
    ball_ = ball_[keep]
    for which in range(4):
        ids = np.flatnonzero(kind == which)
        if not len(ids):
            continue
        c, rr, tt = at[ids], r[ids], tint[ids]
        m = len(ids)
        if which < 2:
            lump = 1 + wild * kit.N0(ball_[None] * 1.5 + ids[:, None, None] * 3.7, 1.0, 1)
            d = np.broadcast_to(ball_, (m, *ball_.shape))
            p = d * lump[..., None] * [1, 1, 0.88] * (0.84 if which else 1.0)
            n = d
            ph = np.arccos(np.clip(ball_[:, 2], -1, 1))
            flat_ = np.hypot(ball_[:, 0], ball_[:, 1])
            uv = ball_[:, :2] / np.maximum(flat_, 1e-6)[:, None] * ph[:, None] * 0.55
            shade = (0.40 + 0.75 * smooth(-0.5, 0.95, ball_[:, 2])) * (0.72 if which else 1.0)
            f = face
        else:
            # 三層圓錐疊起來
            P, F_, S = [], [], []
            for i in range(3):
                a = np.arange(7) * 2 * np.pi / 7 + i * 0.45
                z0, q = -0.35 + 0.80 * i, 0.92 - 0.24 * i
                P.append(np.vstack([np.column_stack([np.cos(a) * q, np.sin(a) * q, np.full(7, z0)]), [[0, 0, z0 + 1.35]]]))
                F_.append(np.array([[j, (j + 1) % 7, 7] for j in range(7)]) + 8 * i)
                S.append(np.r_[np.full(7, 0.45 + 0.12 * i), 1.05])
            cone, f, shade = np.vstack(P), np.vstack(F_), np.concatenate(S)
            wob = 1 + 0.20 * kit.N0(cone[None] * 1.7 + ids[:, None, None] * 2.9, 1.0, 1)
            p = np.broadcast_to(cone, (m, *cone.shape)) * np.stack([wob, wob, np.ones_like(wob)], -1) * (0.86 if which == 3 else 1.0)
            nn = unit(cone * [1, 1, 0] + Z * 0.55)
            n = np.broadcast_to(nn, (m, *nn.shape))
            uv = np.column_stack([np.arctan2(cone[:, 1], cone[:, 0]) * 0.8, cone[:, 2]])
        k = p.shape[1]
        g = kit.Part((p * rr[:, None, None] + c[:, None]).reshape(-1, 3), (np.arange(m)[:, None, None] * k + f).reshape(-1, 3), n.reshape(-1, 3), (uv[None] * rr[:, None, None] * 1.3 + rng.random((m, 1, 2)) * 4).reshape(-1, 2), 'leaf',
                     (tt[:, None] * shade[None, :, None]).reshape(-1, 3))
        out.append(g)
        if which % 2:
            # 近的多一層葉子，輪廓才不會像氣球
            q = 19
            i = np.arange(q) + 0.5
            if which == 1:
                cz = 1 - 1.35 * i / q
                a = i * 2.39996
                s_ = np.sqrt(1 - cz**2)
                d = np.column_stack([np.cos(a) * s_, np.sin(a) * s_, cz])
                size, o = 0.68, d * [1, 1, 0.88] * 0.88
            else:
                h_ = i / q
                a = i * 2.39996
                d = unit(np.column_stack([np.cos(a), np.sin(a), 0 * a + 0.35]))
                size, o = 0.56, np.column_stack([np.cos(a) * 0.86 * (1 - h_) ** 0.8, np.sin(a) * 0.86 * (1 - h_) ** 0.8, -0.35 + 2.3 * h_])
            turn = rng.uniform(0, 6.28, m)
            R = np.stack([np.stack([np.cos(turn), -np.sin(turn), 0 * turn], -1), np.stack([np.sin(turn), np.cos(turn), 0 * turn], -1), np.tile(Z, (m, 1))], 1)
            D = np.einsum('mij,qj->mqi', R, d)
            O = np.einsum('mij,qj->mqi', R, o) * (1 + rng.uniform(-0.10, 0.12, (m, q, 1)))
            down = -Z - D * (-D[..., 2:3])
            down = down / np.maximum(np.linalg.norm(down, axis=-1, keepdims=True), 0.2)
            A = unit(down + np.cross(D, down) * rng.normal(0, 0.5, (m, q, 1)) + D * rng.uniform(0.2, 0.6, (m, q, 1)))
            S_ = unit(np.cross(A, D))
            l = size * rng.uniform(0.75, 1.25, (m, q, 1))
            P = np.stack([O - A * l * 0.42, O + A * l * 0.05 + S_ * l * 0.40, O + A * l * 0.68, O + A * l * 0.05 - S_ * l * 0.40], 2)
            P = P * rr[:, None, None, None] + c[:, None, None]
            N = np.repeat(unit(D + Z * 0.25)[:, :, None], 4, 2)
            U = np.tile(np.array([[0, 0.5], [0.5, 1], [1, 0.5], [0.5, 0]]), (m, q, 1, 1)) * 0.6 + rng.random((m, q, 1, 2)) * 3
            sh = (0.62 + 0.5 * (d[:, 2] * 0.5 + 0.5)) * rng.uniform(0.82, 1.2, (m, q))
            T = tt[:, None, None] * sh[..., None, None] * np.array([0.60, 1.0, 1.28, 1.0])[None, None, :, None]
            out.append(kit.fix(kit.Part(P.reshape(-1, 3), np.arange(4 * m * q).reshape(-1, 4), N.reshape(-1, 3), U.reshape(-1, 2), 'leaf', np.broadcast_to(T, P.shape).reshape(-1, 3).copy(), sway=0.3)))
    return join(out).on_vertices()


def station(word, long=11.0):
    """高架車站：一條軌道從中間穿過去，上面是白色的拱頂。口朝 +y，尾端在 y = 0；z = 0 是軌面"""
    white, glass = '#eef0ee', '#a9c4cc'
    half, spring, n = 2.05, 1.35, 15
    a = np.linspace(0, np.pi, n)
    arc = np.column_stack([np.cos(a) * half, np.sin(a) * 1.05 + spring])
    g = []
    k = int(round(long / 1.1))
    ys = np.linspace(0.0, long, k + 1)
    rows = np.stack([np.column_stack([arc[:, 0], np.full(n, y), arc[:, 1]]) for y in ys])
    skin = shell(rows, lambda i, j: glass if j in (3, 4, 5, 8, 9, 10) else white, 'gloss')
    if (skin.n[:, 2] * 1.0).mean() < 0:
        flip(skin)
    g.append(skin)
    inner = shell(rows * [0.965, 1, 1] - [0, 0, 0.05], lambda i, j: '#d5dcdc', 'gloss')
    if (inner.n[:, 2]).mean() > 0:
        flip(inner)
    g.append(inner)
    for y in ys:
        p = np.column_stack([arc[:, 0] * 1.02, np.full(n, y), arc[:, 1] + 0.02])
        p = np.vstack([[p[0, 0], y, -0.35], p, [p[-1, 0], y, -0.35]])
        g.append(tube(p, 0.055, 6, 'gloss', coat(white, 'gloss'), caps='gloss'))
    # 兩側的月台
    g.append(bricks([((1.02 if s > 0 else -2.02, 0.0, -0.45), (2.02 if s > 0 else -1.02, long + 0.3, 0.30)) for s in (-1, 1)], '#cbc6ba', 'clay'))
    g.append(bricks([((1.04 if s > 0 else -1.12, 0.0, 0.30), (1.12 if s > 0 else -1.04, long + 0.3, 0.312)) for s in (-1, 1)], '#f0c23a', 'gloss'))
    # 尾端的玻璃牆
    end = Polygon([(-half, -0.4), *[(-x, z) for x, z in arc], (half, -0.4)])
    g.append(kit.plate(end, 0.0, 0.07, 'gloss', coat(glass, 'gloss')))
    g.append(bricks([((x - 0.03, -0.02, -0.4), (x + 0.03, 0.09, spring + 1.04 * np.sqrt(max(0.0, 1 - (x / half) ** 2)))) for x in (-1.2, -0.4, 0.4, 1.2)], white, 'gloss'))
    # 站名
    g.append(bricks([((-1.25, long + 0.02, spring + 1.10), (1.25, long + 0.10, spring + 1.62))], '#d3622a', 'gloss'))
    g.append(text(word, 0.34, '#ffffff').turn(np.pi).put((0, long + 0.105, spring + 1.36)))
    g.append(bricks([((x - 0.04, long + 0.03, spring + 0.85), (x + 0.04, long + 0.08, spring + 1.15)) for x in (-0.9, 0.9)], white, 'gloss'))
    return join(g).on_vertices()
