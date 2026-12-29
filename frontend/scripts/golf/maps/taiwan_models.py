"""「環島」的模型：101、公寓、計程車、夜市攤子、麻將、風車、綿羊、廟、筊杯、荷葉、龍虎塔、燈塔、稻田、大理石峽谷、隧道……
全部縮成大約三分之一：一層樓不到一公尺，計程車一公尺半，比例像立體觀光地圖上的小模型。"""
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import scale, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
import rig
import sculpt
import town
from kit import V, box, hexa, join, lathe, mesh, rot, smooth, spline, surface, tube, unit
from park_models import words
from pirate_models import both_sides, eyeball, up_side
from world import pick
import lantern_models
import terrace_models
import toys_models

Z = V(0, 0, 1)
WHITE, INK, STEEL = '#f4f1e8', '#23262b', '#c3c9cd'
RED, YELLOW, TEAL = '#c8372b', '#f3b62b', '#2a8790'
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


def text(s, high, color=WHITE, deep=0.012, layer='painted', fine=3):
    return words(s, high, color, deep, 0.004, layer, fine)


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


def corrugated(L, D, z0, z1, color, over=0.10, waves=0.16, under=True):
    """浪板屋頂：斜斜的一片，沿著 y 往下（-y 是低的一邊）。`under`：從下面也看得到"""
    n = max(6, int(L / waves * 4))
    x = np.linspace(-L / 2 - over, L / 2 + over, n + 1)
    dz = 0.018 * np.cos(x / waves * 2 * np.pi)
    p = np.stack([np.stack([x, np.full(n + 1, y), z + dz], -1) for y, z in ((-D / 2 - over, z0), (D / 2 + over, z1))])
    top = up_side(surface(p, 'painted', tint=coat(color)))
    if not under:
        return top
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
                    for q in np.linspace(u - a - 0.03, u + a + 0.03, 4):
                        bars.append(side_of((q - 0.006, y1 - 0.006, z - 0.05), (q + 0.006, y1 + 0.006, z + h + 0.03)))
                    for e in (z - 0.05, z + h + 0.03):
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
        g.append(corrugated(l, d, top + 0.50, top + 0.72, c, 0.12, under=False).put((x, y, 0)))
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


PALE, GREY = V(3.0, 2.94, 2.80), V(0.62, 0.70, 0.75)


def veined(g, seed=0, moss=True, low=0.6):
    """大理石的顏色：灰白相間、扭來扭去的紋路，朝上的地方長草"""
    band = np.sin(g.p[:, 2] * 2.3 + 7.0 * kit.N0(g.p * 0.16 + seed * 3, 1, 3) + g.p[:, 0] * 0.9)
    g.tint = GREY + (PALE - GREY) * smooth(-0.75, 0.05, band)[:, None]
    if moss:
        k = smooth(0.50, 0.85, g.n[:, 2] + 0.25 * kit.N0(g.p * 0.5, 1, 2)) * low
        g.tint = g.tint * (1 - k[:, None]) + V(0.40, 0.58, 0.24) * k[:, None]
    return g


def crag(line, seed=0, wide=(0.10, 0.75, 1.5, 2.3), rough=0.16):
    """沿著峭壁的一道岩壁。`line`：每一點（內側牆腳的位置, 往外的方向, 牆頂, 外側的地面）"""
    rows = []
    for i, (o, out, top, ground) in enumerate(line):
        o, out = V(*o), V(*out)
        z0, h = o[2] - 0.5, top - o[2]
        k = [(0.0, z0), (0.0, o[2] + h * 0.18), (0.02, o[2] + h * 0.40), (0.05, o[2] + h * 0.62), (0.09, o[2] + h * 0.82), (wide[0] + 0.08, top - 0.06), (wide[0] + 0.32, top + 0.12), (wide[1], top + 0.10), (wide[2] * 0.85, top - h * 0.10), (wide[2], top - h * 0.35), ((wide[2] + wide[3]) / 2, (top + ground) / 2 - 0.2), (wide[3], ground - 0.6)]
        rows.append([[*(o + out * u)[:2], z] for u, z in k])
    p = np.array(rows)
    out = np.array([q[1] for q in line])[:, None]
    # 兩頭往外收成一個圓圓的坡，才不會看到裡面是空的
    for end, step in ((0, 1), (-1, -1)):
        way = unit((p[end] - p[end + step]).mean(0) * [1, 1, 0])
        mid = p[end].mean(0) * [1, 1, 0] + Z * (p[end][:, 2].min() - 0.3)
        extra = [mid + (p[end] - mid) * k + way * d for k, d in ((0.82, 0.42), (0.45, 0.72), (0.0, 0.80))]
        p = np.concatenate([np.array(extra[::-1]), p]) if end == 0 else np.concatenate([p, np.array(extra)])
        out = np.concatenate([np.repeat(out[:1], 3, 0), out]) if end == 0 else np.concatenate([out, np.repeat(out[-1:], 3, 0)])
    f = p.reshape(-1, 3)
    n = kit.N0(f * [0.55, 0.55, 0.8] + seed * 9, 1.0, 3).reshape(p.shape[:2]) + 0.5 * kit.N0(f * 1.7 + seed, 1.0, 2).reshape(p.shape[:2])
    col = np.arange(p.shape[1])
    # 靠球道的那一面只往外凹，不會凸出來擋到球
    push = np.where(col < 6, np.abs(n) * rough, n * rough * 2.2)
    p = p + out * push[..., None] + Z * (n * np.where(col < 5, 0.0, 0.26))[..., None]
    g = surface(p, 'cliff')
    if (g.n.reshape(p.shape)[:, 2] * out[:, 0]).sum() > 0:
        flip(g)
    return veined(g, seed)


def peg(k=0):
    """峭壁上的大理石樁：矮矮的圓柱，頂上包一圈黃銅。底在原點、朝 +z"""
    c = V(0.96, 0.94, 0.88)
    return join([lathe([(0.215, -0.10), (0.20, 0.03), (0.168, 0.09), (0.164, 0.34)], 18, 'clay', coat('#ece8de', 'clay') * c, 40),
                 lathe([(0.164, 0.33), (0.176, 0.34), (0.176, 0.42), (0.150, 0.47), (0.08, 0.495), (0, 0.50)], 18, 'gloss', coat(('#e0a83a', '#d98f3c')[k % 2], 'gloss'), 40)]).on_vertices()


def warn_sign(post=1.7):
    """「注意落石」的三角形路牌：紅框白底，山壁上掉下來的石頭"""
    tri = Polygon([(-0.62, 0), (0.62, 0), (0, 1.07)]).buffer(-0.05).buffer(0.08, 6)
    o = lambda q, d, c: kit.plate(translate(q, 0, post), -d, 0.0, 'gloss', coat(c, 'gloss'))
    g = [rod((0, 0.03, -0.3), (0, 0.03, post + 0.9), 0.032, '#b9bec2', 'gloss', 10), kit.plate(translate(tri, 0, post), -0.02, 0.02, 'gloss', coat('#c8281f', 'gloss')), o(tri.buffer(-0.095), 0.026, '#fbf8ef')]
    hill = Polygon([(-0.40, 0.09), (0.40, 0.09), (0.36, 0.13), (0.10, 0.20), (0.02, 0.36), (-0.06, 0.62), (-0.10, 0.62), (-0.24, 0.36)]).intersection(tri.buffer(-0.12))
    g.append(o(hill, 0.031, '#1c1a18'))
    g += [o(Polygon([(x + r * np.cos(a) * k, z + r * np.sin(a) * k) for a, k in zip(np.arange(6) * np.pi / 3 + x * 9, (1, 0.8, 1.1, 0.9, 1.05, 0.85))]), 0.031, '#1c1a18') for x, z, r in ((0.065, 0.56, 0.055), (0.135, 0.42, 0.060), (0.10, 0.29, 0.045), (0.235, 0.27, 0.058))]
    return join(g).on_vertices()


def helmets():
    """遊客要戴的安全帽：木架子上掛了一排"""
    c = V(1.35, 1.1, 0.85)
    g = [box((x - 0.04, -0.04, -0.4), (x + 0.04, 0.04, 1.42), 'wood', c, 0.01) for x in (-0.72, 0.72)]
    g += [box((-0.80, -0.05, z), (0.80, 0.02, z + 0.09), 'wood', c, 0.01) for z in (0.62, 1.06)]
    g += [box((-0.60, -0.03, 1.30), (0.60, 0.03, 1.62), 'gloss', coat('#1f7a4d', 'gloss'), 0.015), text('請戴安全帽', 0.21, '#ffffff', 0.0, 'gloss').put((0, -0.034, 1.46))]
    for i in range(6):
        x, z = -0.50 + 0.50 * (i % 3), (0.58, 1.02)[i // 3]
        if i == 4:
            continue
        k = coat(('#f3b62b', '#f6f4ee', '#f3b62b', '#e2622a', '#f3b62b', '#f6f4ee')[i], 'gloss')
        g.append(join([lathe([(0.185, 0), (0.190, 0.012), (0.150, 0.03), (0.146, 0.08), (0.115, 0.135), (0.06, 0.165), (0, 0.172)], 18, 'gloss', k, 40), box((-0.020, -0.14, 0.10), (0.020, 0.14, 0.180), 'gloss', k, 0.01)]).turn(np.pi / 2 - 0.12, 0).put((x, -0.05, z)))
    return join(g).on_vertices()


def monkey(pose=0):
    """台灣獼猴：坐著，臉朝 -y，高約 0.8。`pose`：0 抱著膝蓋、1 把一顆石頭舉在頭上"""
    S = sculpt

    def fn(p):
        m = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        d = S.limb(m, (0, 0.06, 0.18), (0, 0.00, 0.46), 0.185, 0.130)
        d = S.weld(d, S.ball(m, (0, -0.02, 0.66), (0.135, 0.130, 0.130)), 0.04)
        d = S.weld(d, S.chain(m, [V(0.10, 0.02, 0.14), V(0.19, -0.20, 0.26), V(0.13, -0.24, 0.05), V(0.13, -0.33, 0.03)], (0.085, 0.066, 0.042, 0.036)), 0.03)
        arm = [V(0.12, -0.02, 0.48), V(0.215, -0.14, 0.36), V(0.12, -0.26, 0.30), V(0.05, -0.27, 0.29)] if pose == 0 else [V(0.12, -0.02, 0.48), V(0.27, -0.04, 0.62), V(0.22, -0.06, 0.88), V(0.13, -0.07, 0.96)]
        d = S.weld(d, S.chain(m, arm, (0.058, 0.044, 0.034, 0.036)), 0.03)
        d = S.weld(d, S.ball(m, (0.125, -0.01, 0.69), (0.022, 0.030, 0.040)), 0.015)
        d = S.weld(d, S.ball(m, (0, -0.125, 0.625), (0.062, 0.045, 0.045)), 0.02)
        return S.weld(d, S.chain(p, [V(0.0, 0.20, 0.10), V(0.10, 0.36, 0.05), V(0.26, 0.40, 0.08), V(0.36, 0.34, 0.16)], (0.036, 0.030, 0.026, 0.020)), 0.03)

    def color(p, n):
        x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        fur = coat('#8f7a5e', 'gloss') * (0.9 + 0.12 * np.sin(z * 40 + 6 * kit.N0(p * 5, 1, 2)))[:, None]
        face = smooth(1.0, 0.78, np.hypot(x / 0.098, (z - 0.655) / 0.098)) * smooth(-0.07, -0.10, y)
        c = S.blend(face, fur, coat('#e2a08c', 'gloss'))
        belly = smooth(0.11, 0.05, x) * smooth(-0.02, -0.08, y) * smooth(0.50, 0.42, z) * smooth(0.12, 0.2, z)
        c = S.blend(belly * 0.7, c, coat('#cdb99a', 'gloss'))
        paw = np.maximum(smooth(-0.29, -0.32, y) * (z < 0.12), smooth(0.92, 0.95, z) if pose else smooth(0.085, 0.06, x) * (np.abs(z - 0.29) < 0.05) * (y < -0.2))
        return S.blend(np.clip(paw, 0, 1), c, coat('#5a4438', 'gloss'))
    g = [S.dye(S.carve(fn, (-0.34, -0.40, -0.02), (0.42, 0.46, 1.04), 0.026, 'gloss'), color)]
    for s in (-1, 1):
        g += [ball((s * 0.042, -0.132, 0.688), 0.019, '#2a1a12', 'gloss', 1), ball((s * 0.040, -0.149, 0.693), 0.006, '#ffffff', 'gloss', 0)]
    g.append(box((-0.034, -0.172, 0.606), (0.034, -0.160, 0.612), 'gloss', coat('#7a4038', 'gloss'), 0.002))
    if pose:
        g.append(veined(kit.rock((0.24, 0.21, 0.17), 77, tint=V(2.2, 2.15, 2.1), snow=0), 5, False).put((0, -0.07, 1.00)))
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


def highway(lines, wide=2.6, green='#1f7a4d', shield=None, arrow=True, post=2.4, deep=0.5):
    """公路的綠色路牌：站在 x-z 平面、朝 -y，底在 z = 0。`deep`：柱子再往下插多深（站在斜坡上的要深一點）"""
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
        g.append(rod((x, 0.06, -deep), (x, 0.06, z + h * 0.3), 0.045, '#aab1b4', 'gloss', 8))
    return join(g).on_vertices()


def lamp_(high=3.0, arm=0.9):
    """路燈：彎彎的燈桿往 -y 伸"""
    p = spline([(0, 0, -0.3), (0, 0, high * 0.7), (0, -arm * 0.35, high * 0.97), (0, -arm, high)], 14)
    return join([tube(p, np.linspace(0.05, 0.028, 14), 7, 'gloss', coat('#aab1b4', 'gloss'), caps='gloss', up=(1, 0, 0)), drum((0, 0, -0.1), 0.085, 0.35, '#8f979b', 'gloss', 10), box((-0.07, -arm - 0.26, high - 0.035), (0.07, -arm + 0.06, high + 0.03), 'gloss', coat('#c9ced1', 'gloss'), 0.02), box((-0.05, -arm - 0.22, high - 0.045), (0.05, -arm + 0.0, high - 0.032), 'gloss', coat('#fff3cf', 'gloss'), 0.004)]).on_vertices()


# ── 龍虎塔 ──
def jaws(fn, lo, hi, step, color):
    """捏出來的頭：`color(p, n)`"""
    return sculpt.crisp(sculpt.carve(fn, lo, hi, step, 'gloss'), color)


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
        hole = np.maximum(np.maximum(x - HALF, -(p[:, 2] - 0.0)), p[:, 1] - 9.0)          # 一路通到脖子後面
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
    c, n = (spline(path, step=0.13), 36) if kind == 'tiger' else (spline(path, step=0.22), 22)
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
        def fur(o, _):
            """沿著身體走多遠、繞到哪一邊 → 顏色"""
            low = smooth(-0.35, -0.75, np.sin(o[:, 1]))
            q = np.sin(o[:, 0] * 5.2 + 0.9 * np.sin(o[:, 1] * 2 + 1) + 0.8 * np.sin(o[:, 1] * 5))
            return sculpt.blend(smooth(0.28, 0.62, q) * (1 - low), sculpt.blend(low, coat('#f2922a', 'gloss'), coat('#fdf3df', 'gloss')), coat('#2a211d', 'gloss'))
        # 先把皮攤平來上色、把斑紋的邊緣切細，再捲回身體上
        g.p = np.column_stack([S_.ravel(), A.ravel(), 0 * A.ravel()])
        g = sculpt.crisp(g, fur)
        o, along = g.p, lambda v: np.stack([np.interp(o[:, 0], s, v[:, i]) for i in range(3)], -1)
        g.n = unit(unit(along(rt)) * np.cos(o[:, 1])[:, None] + unit(along(up)) * np.sin(o[:, 1])[:, None])
        g.p = along(c) + g.n * np.interp(o[:, 0], s, rr)[:, None]
    else:
        q = (0.5 + 0.5 * np.sin(S_ * 8 + np.floor(A * 11 / np.pi) * np.pi)).ravel()
        g.tint = sculpt.blend(down, sculpt.blend(q * 0.5, coat(JADE, 'gloss'), coat('#1f6f74', 'gloss')), coat(GOLD, 'gloss'))
    out = [g, ball(c[0], rr[0] * 0.985, '#f2922a' if kind == 'tiger' else JADE, 'gloss', 3)]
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
            d = [bricks([((-0.24, -0.03, 0.12), (0.24, 0.03, 0.80))], '#b5402c', 'gloss', ('y+', 'z-')), bricks([((-0.17, -0.045, 0.18), (0.17, 0.02, 0.72))], '#3b2a24' if k % 2 else '#2f7d6a', 'gloss', ('y+', 'z-'))]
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


def clump(seed=0):
    """一叢稻子：葉子往外散，稻穗垂下來。球滾過去就會被割掉，所以一叢一叢分開放"""
    rng = np.random.default_rng(seed + 60)
    P, N, T, F_, S_ = [], [], [], [], []

    def strip(c, w, side, tints):
        n0, n = sum(len(q) for q in P), len(c)
        p = np.concatenate([c[:-1] - side * w[:-1, None], c[:-1] + side * w[:-1, None], c[-1:]])
        out = unit(c[-1] * [1, 1, 0] + 1e-6)
        P.append(p), N.append(np.tile(unit(V(0, 0, 1.0) + out * 0.45), (len(p), 1))), T.append(np.concatenate([tints[:-1], tints[:-1], tints[-1:]])), S_.append(np.clip(p[:, 2] / 0.4, 0, 1) ** 1.4)
        for i in range(n - 2):
            a, b, d, e = i, i + 1, n - 1 + i, n + i
            for q in ((a, d, e), (a, e, b)):
                F_.append([n0 + k for k in q]), F_.append([n0 + k for k in q[::-1]])
        q = (n - 2, 2 * n - 3, 2 * n - 2)
        F_.append([n0 + k for k in q]), F_.append([n0 + k for k in q[::-1]])
    green, gold, ripe = coat('#a9ae48', 'cloth'), coat('#ecc454', 'cloth'), coat('#ffd766', 'cloth')
    for i in range(11):          # 細細長長的葉子
        a = i * 2.4 + rng.uniform(-0.3, 0.3)
        d, x = V(np.cos(a), np.sin(a), 0), V(-np.sin(a), np.cos(a), 0)
        h, far = rng.uniform(0.26, 0.40), rng.uniform(0.05, 0.16)
        t = np.array([0.0, 0.6, 1.0])
        strip(d * (0.02 + 0.06 * rng.random()) + d * (far * t**2.0)[:, None] + Z * (h * t)[:, None], np.array([0.008, 0.012, 0.0]), x, np.stack([green * 0.6, green + (gold - green) * 0.6, gold * 1.25]))
    for i in range(8):           # 稻穗：一串一串垂下來
        a = i * 2 * np.pi / 8 + 0.6 + rng.uniform(-0.3, 0.3)
        d, x = V(np.cos(a), np.sin(a), 0), V(-np.sin(a), np.cos(a), 0)
        h, far = rng.uniform(0.33, 0.43), rng.uniform(0.75, 1.15)
        c = np.array([d * 0.030 * far + Z * h * 0.80, d * 0.085 * far + Z * h * 1.0, d * 0.140 * far + Z * h * 0.90, d * 0.175 * far + Z * h * 0.62])
        strip(c, np.array([0.005, 0.013, 0.019, 0.0]), x, np.stack([gold, ripe * 1.15, ripe * 1.35, ripe * 1.15]))
    p, f = np.concatenate(P), np.array(F_)
    g = kit.Part(p, f, np.concatenate(N), p[:, :2] * 1.3 + p[:, 2:] * 0.8, 'cloth', np.concatenate(T))
    g.sway[:] = np.concatenate(S_)
    return g


def straw(seed=0, h=0.95):
    """割完綁起來的稻草，一束一束立在田裡"""
    a = np.linspace(0, 2 * np.pi, 25)
    r = 1 + 0.10 * np.sin(a * 9 + seed) + 0.05 * np.sin(a * 14)
    prof = [(0.34, 0.0), (0.27, 0.24), (0.15, 0.56), (0.115, 0.66), (0.17, 0.80), (0.25, 0.95), (0.16, 1.0), (0.0, 0.93)]
    p = np.stack([np.column_stack([np.cos(a + 0.4 * z) * q * r, np.sin(a + 0.4 * z) * q * r, np.full(25, z * h)]) for q, z in prof])
    g = surface(p, 'grass', tint=V(1.75, 1.25, 0.55))
    if (g.n * (g.p * [1, 1, 0])).sum() < 0:
        flip(g)
    g.tint = g.tint * (0.62 + 0.55 * smooth(0, 0.8, g.p[:, 2] / h))[:, None]
    return join([g, tube(np.column_stack([np.cos(a) * 0.125, np.sin(a) * 0.125, np.full(25, 0.645 * h)]), 0.020, 5, 'cloth', coat('#b5673a', 'cloth'), caps=None)]).on_vertices()


def egret(seed=0):
    """白鷺鷥：站在田裡，朝 +x。高約 0.62"""
    S = sculpt

    def fn(p):
        d = S.ball(p, (0, 0, 0.30), (0.15, 0.075, 0.075))
        d = S.weld(d, S.limb(p, (-0.10, 0, 0.29), (-0.24, 0, 0.245), 0.050, 0.012), 0.04)
        d = S.weld(d, S.chain(p, [V(0.10, 0, 0.33), V(0.17, 0, 0.40), V(0.105, 0, 0.47), V(0.13, 0, 0.56)] if seed % 2 == 0 else [V(0.10, 0, 0.32), V(0.20, 0, 0.36), V(0.26, 0, 0.32), V(0.32, 0, 0.27)], (0.040, 0.026, 0.021, 0.022)), 0.03)
        h = V(0.15, 0, 0.58) if seed % 2 == 0 else V(0.345, 0, 0.255)
        return S.weld(d, S.ball(p, tuple(h), (0.036, 0.026, 0.026)), 0.02)
    g = [S.carve(fn, (-0.28, -0.12, 0.18), (0.42, 0.12, 0.66), 0.018, 'gloss', coat('#fbfaf4', 'gloss'))]
    h, d = (V(0.15, 0, 0.58), unit(V(1, 0, -0.18))) if seed % 2 == 0 else (V(0.345, 0, 0.255), unit(V(1, 0, -0.9)))
    g.append(tube(np.array([h + d * 0.02, h + d * 0.09, h + d * 0.15]), [0.013, 0.009, 0.002], 6, 'gloss', coat('#e8a72a', 'gloss')))
    g += [ball(h + V(0.018, s * 0.022, 0.008), 0.007, '#161412', 'gloss', 0) for s in (-1, 1)]
    for s, k in ((-1, 0.03), (1, -0.02)):
        g += [rod((0.01, s * 0.03, 0.25), (k, s * 0.03, 0.12), 0.007, '#3a3a34', 'gloss', 5), rod((k, s * 0.03, 0.12), (0.01, s * 0.03, -0.04), 0.006, '#3a3a34', 'gloss', 5)]
    return join(g).on_vertices()


def tea_stand():
    """路邊的「奉茶」：木架子上一個大茶壺、兩個碗，上面一片小屋頂"""
    c = V(1.25, 1.0, 0.8)
    g = [box((-0.36, -0.22, 0.52), (0.36, 0.22, 0.58), 'wood', c, 0.012), box((-0.34, -0.20, 0.16), (0.34, 0.20, 0.20), 'wood', c, 0.01)]
    g += [box((x - 0.03, y - 0.03, -0.3), (x + 0.03, y + 0.03, 0.56 if y < 0 else 1.34), 'wood', c, 0.008) for x in (-0.33, 0.33) for y in (-0.19, 0.19)]
    g += [box((-0.50, -0.40, 1.30), (0.50, 0.34, 1.35), 'wood', c, 0.01).turn(0.16, 0).move(0, 0.0, 0.03)]
    g += [box((-0.33, 0.165, 0.80), (0.33, 0.195, 1.14), 'gloss', coat('#c8281f', 'gloss'), 0.01), text('奉茶', 0.27, '#fff3d6', 0.0, 'gloss').put((0, 0.158, 0.97))]
    g += [lathe([(0, 0.58), (0.12, 0.58), (0.15, 0.68), (0.13, 0.80), (0.06, 0.84), (0.06, 0.86), (0, 0.90)], 16, 'gloss', coat('#d9dde0', 'gloss'), 40).move(-0.10, 0, 0), ball((-0.10, 0, 0.905), 0.022, INK, 'gloss', 1), rod((0.03, 0, 0.66), (0.13, 0, 0.78), 0.016, '#d9dde0', 'gloss', 6)]
    q = np.linspace(0.3, np.pi - 0.3, 9)
    g.append(tube(np.column_stack([-0.10 + np.cos(q) * 0.13, 0 * q, 0.82 + np.sin(q) * 0.14]), 0.010, 5, 'gloss', coat(INK, 'gloss')))
    g += [lathe([(0.0, 0.58), (0.035, 0.58), (0.06, 0.645), (0.055, 0.645), (0.03, 0.592), (0, 0.592)], 12, 'gloss', coat(k, 'gloss'), 40).move(x, -0.08, 0) for x, k in ((0.20, '#f6f1e6'), (0.29, '#7fb0c8'))]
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


# ── 九宮格 ──
def number(n, wide):
    """九宮格的一片號碼牌：正面朝 -y，中心在原點；背面是金色的"""
    e = wide / 2
    face = '#f3b62b' if n == 5 else '#f6f1e6'
    ink = '#c8372b' if n == 5 else '#1f4f7a'
    g = [box((-e, -0.022, -e), (e, 0.0, e), 'gloss', coat(face, 'gloss'), 0.012), box((-e, 0.0, -e), (e, 0.02, e), 'gloss', coat('#f0b93a', 'gloss') * 1.1, 0.012)]
    g.append(text(str(n), wide * 0.72, ink, 0.012, 'gloss', 10).put((0, -0.022, 0)))
    return join(g).on_vertices()


# ── 夜市 ──
def net(a, b, high, cell=0.24, color='#2f7d4f', r=0.008, sag=0.0, top=None):
    """一面網子：底邊從 `a` 到 `b`，往上 `high`；`top`：上緣往哪裡斜"""
    a, b = V(*a), V(*b)
    long = np.linalg.norm(b - a)
    up = V(0, 0, high) if top is None else V(*top)
    n = unit(np.cross(b - a, up))
    cols, rows = max(2, int(round(long / cell))), max(2, int(round(np.linalg.norm(up) / cell)))
    at = lambda s, t: a + (b - a) * s + up * t + n * sag * np.sin(np.pi * s) * np.sin(np.pi * t)
    g = [tube(np.array([at(s, t) for t in np.linspace(0, 1, 5 if sag else 2)]), r, 3, 'cloth', coat(color, 'cloth'), caps=None) for s in np.linspace(0, 1, cols + 1)]
    g += [tube(np.array([at(s, t) for s in np.linspace(0, 1, 7 if sag else 2)]), r, 3, 'cloth', coat(color, 'cloth'), caps=None) for t in np.linspace(0, 1, rows + 1)]
    return join(g).on_vertices()


def festoon(a, b, sag=0.5, every=0.42, colors=('#ffdf9a',), r=0.036):
    """一串小燈泡，從 `a` 垂到 `b`"""
    a, b = V(*a), V(*b)
    t = np.linspace(0, 1, 13)
    c = a + (b - a) * t[:, None] - Z * sag * 4 * (t * (1 - t))[:, None]
    g = [tube(c, 0.010, 4, 'painted', coat('#2b2e33'), caps=None)]
    n = max(2, int(np.linalg.norm(b - a) / every))
    for i, s in enumerate((np.arange(n) + 0.5) / n):
        o = V(*[np.interp(s, t, c[:, k]) for k in range(3)])
        g += [drum(o - Z * 0.045, 0.014, 0.045, '#2b2e33', sides=5), ball(o - Z * 0.07, r, colors[i % len(colors)], 'glow', 1)]
    return join(g).on_vertices()


def nine_frame(cell, z0, name='棒球九宮格'):
    """九宮格的鐵架：中心在原點、朝 -y，地面 z = 0。上面一塊招牌、一圈燈泡"""
    half, top = cell * 1.5, z0 + 3 * cell
    blue = '#24599a'
    g = [rod((s * half, 0, -0.3), (s * half, 0, top + 0.86), 0.05, blue, 'gloss', 10) for s in (-1, 1)]
    g += [rod((s * cell / 2, 0, z0), (s * cell / 2, 0, top), 0.032, blue, 'gloss', 8) for s in (-1, 1)]
    g += [rod((-half, 0, z0 + i * cell), (half, 0, z0 + i * cell), 0.040 if i in (0, 3) else 0.032, blue, 'gloss', 8) for i in range(4)]
    # 後面的斜撐、腳上的沙包
    for s in (-1, 1):
        g += [rod((s * half, 0.03, top - 0.3), (s * half, 1.15, 0.0), 0.030, blue, 'gloss', 7), rod((s * half, 0.03, 0.10), (s * half, 1.15, 0.05), 0.028, blue, 'gloss', 7)]
        for k in range(3):
            y, z = 0.72 + 0.10 * (k % 2) + 0.24 * (k == 1), 0.02 + 0.14 * (k // 2)
            g.append(box((s * half - 0.25, y - 0.15, z), (s * half + 0.25, y + 0.15, z + 0.17), 'cloth', coat('#b89a6a', 'cloth'), 0.065))
    # 招牌
    w, h = half + 0.22, 0.74
    zc = top + 0.16 + h / 2
    face = rect(-w, -h / 2, w, h / 2).buffer(-0.12).buffer(0.12, 5)
    g += [kit.plate(face, -0.09, 0.09, 'gloss', coat('#b5241e', 'gloss')).put((0, 0, zc)), kit.plate(face.buffer(-0.05).difference(face.buffer(-0.085)), -0.10, 0.0, 'gloss', coat('#f0b93a', 'gloss')).put((0, 0, zc))]
    g.append(text(name, 0.50, '#fff3c8', 0.03, 'gloss').put((0, -0.115, zc)))
    q = np.array([face.buffer(0.02).exterior.interpolate(t, True).coords[0] for t in np.linspace(0, 1, 41)[:-1]])
    g += [ball((x, -0.10, zc + z), 0.036, ('#ffe2a0', '#ffb347')[i % 2], 'glow', 1) for i, (x, z) in enumerate(q)]
    return join(g).on_vertices()


def hoop(ring=1.24, board=(1.10, 2.20), wide=1.24, back=0.43):
    """籃球架：籃框的圓心在原點上方，籃板在 +x 那一邊；籃網一路垂到球洞口"""
    g = [box((back - 0.03, -wide / 2, board[0]), (back + 0.03, wide / 2, board[1]), 'gloss', coat('#f6f4ee', 'gloss'), 0.012)]
    mid = (board[0] + board[1]) / 2
    f = lambda a, b: rect(-a, -b, a, b)
    line = shapely.union_all([f(wide / 2 - 0.02, 0.53).difference(f(wide / 2 - 0.07, 0.48)), shapely.affinity.translate(f(0.26, 0.19).difference(f(0.21, 0.14)), 0, -0.14)])
    g.append(kit.plate(line, -0.006, 0.004, 'gloss', coat('#d2452f', 'gloss')).turn(np.pi / 2).put((back - 0.032, 0, mid)))
    a = np.linspace(0, 2 * np.pi, 25)
    r = 0.47
    g.append(tube(np.column_stack([r * np.cos(a), r * np.sin(a), np.full(25, ring + 0.02)]), 0.028, 8, 'gloss', coat('#e8641e', 'gloss'), caps=None))
    g += [rod((r, s * 0.12, ring + 0.02), (back + 0.02, s * 0.12, ring + 0.0), 0.03, '#e8641e', 'gloss') for s in (-1, 1)]
    # 網子：一格一格的菱形
    z = np.linspace(ring, 0.42, 6)
    rr = np.interp(z, (0.42, 0.62, 0.90, 1.24), (0.27, 0.27, 0.355, 0.47))
    for s in (-1, 1):
        for i in range(12):
            q = i * np.pi / 6 + s * np.arange(6) * np.pi / 12
            g.append(tube(np.column_stack([rr * np.cos(q), rr * np.sin(q), z]), 0.008, 3, 'cloth', coat('#f7f4ea', 'cloth'), caps=None))
    g += [rod((back + 0.10, 0, -0.4), (back + 0.10, 0, board[1] - 0.25), 0.055, '#3a6ea8', 'gloss', 10), rod((back + 0.10, 0, mid), (back + 0.02, 0, mid), 0.07, '#3a6ea8', 'gloss', 8)]
    return join(g).on_vertices()


def market_arch(name, wide=9.0, high=4.6):
    """夜市的入口：兩根紅柱子、上面一道彎彎的鐵架，掛著一個一個發亮的圓燈箱。朝 -y，中心在原點"""
    a = np.linspace(-1, 1, 25)
    curve = lambda off: np.column_stack([a * wide / 2, 0 * a, high + (1 - a * a) * 0.95 + off])
    g = []
    for y in (-0.16, 0.16):
        lo, hi = curve(-0.30) + [0, y, 0], curve(0.30) + [0, y, 0]
        g += [tube(q, 0.036, 6, 'gloss', coat('#f0b93a', 'gloss'), caps='gloss') for q in (lo, hi)]
        zig = np.stack([lo, hi], 1)[np.arange(25), np.arange(25) % 2]
        g.append(tube(zig, 0.016, 4, 'gloss', coat('#f0b93a', 'gloss'), caps=None))
        g += [ball(q + [0, np.sign(y) * 0.04, 0.02], 0.040, ('#ffe2a0', '#ff8a5a')[i % 2], 'glow', 1) for i, q in enumerate(hi)]
    n = len(name)
    for i, c in enumerate(name):
        t = (i - (n - 1) / 2) * 2.25 / wide
        o = V(t * wide / 2 * 1.0, 0, high + (1 - t * t) * 0.95)
        roll = -np.arctan(-2 * t * 0.95 / (wide / 2))
        d = kit.plate(Point(0, 0).buffer(0.50, 16), -0.24, 0.24, 'gloss', coat('#c8372b', 'gloss'))
        e = kit.plate(Point(0, 0).buffer(0.43, 16), -0.25, 0.25, 'glow', hexa('#fff0c8') * 1.5)
        w1 = text(c, 0.62, '#b5241e', 0.02, 'gloss').put((0, -0.255, 0))
        w2 = text(c, 0.62, '#b5241e', 0.02, 'gloss').turn(np.pi).put((0, 0.255, 0))
        g.append(join([d, e, w1, w2]).turn(roll, 1).put(o))
    for s in (-1, 1):
        x = s * wide / 2
        g += [box((x - 0.17, -0.22, 0.42), (x + 0.17, 0.22, high + 0.42), 'gloss', coat('#c8372b', 'gloss'), 0.03), box((x - 0.27, -0.32, -0.4), (x + 0.27, 0.32, 0.46), 'clay', coat('#cfc8ba', 'clay'), 0.04), box((x - 0.22, -0.27, high + 0.40), (x + 0.22, 0.27, high + 0.54), 'gloss', coat('#f0b93a', 'gloss'), 0.02)]
        g += [ball((x, y, high + 0.72), 0.17, '#fff0c8', 'glow', 2) for y in (0.0,)]
        for y, k in ((-0.225, 0), (0.225, np.pi)):
            for j, c in enumerate('好吃好玩' if s < 0 else '人來人往'):
                g.append(text(c, 0.30, '#fff3c8', 0.01, 'gloss').turn(k).put((x, y, high - 0.62 - 0.46 * j)))
    return join(g).on_vertices()


def booth(kind, color, word, seed=0):
    """夜市的攤子，正面朝 -y。`kind`：food 熱食、juice 飲料、corn 烤玉米、balloon 射氣球、ring 套圈圈、fish 撈金魚、toy 夾娃娃的玩偶"""
    rng = np.random.default_rng(seed + 5)
    g = []
    w, d = 0.86, 0.34
    front = -0.36
    # 棚子：四根柱子、一格一格的布
    g += [rod((x, y, 0), (x, y, 1.62 if y > 0 else 1.44), 0.020, '#d3d8da', 'gloss') for x in (-w, w) for y in (front, 0.42)]
    n = 10
    x = np.linspace(-w - 0.14, w + 0.14, n + 1)
    roof = np.stack([np.stack([x, np.full(n + 1, y), z + 0.018 * np.cos(np.arange(n + 1) * np.pi)], -1) for y, z in ((0.52, 1.66), (0.1, 1.74), (-0.30, 1.58), (-0.72, 1.36), (-0.735, 1.22))])
    g.append(both_sides(shell(roof, lambda i, j: color if j % 2 == 0 else '#f6f1e6', 'cloth'), 0.8, 0.004))
    # 招牌燈箱
    g += [box((-0.66, -0.80, 1.52), (0.66, -0.70, 1.90), 'gloss', coat('#f0b93a', 'gloss'), 0.02), box((-0.625, -0.808, 1.555), (0.625, -0.79, 1.865), 'glow', hexa(color) * 1.0, 0.0)]
    t = text(word, min(0.25, 1.10 / max(len(word), 3)), '#fff6dc', 0.012, 'gloss')
    g.append(t.put((0, -0.818, 1.71)))
    g += [rod((s * 0.5, -0.74, 1.5), (s * 0.5, -0.55, 1.48), 0.014, '#8d979b', 'gloss', 4) for s in (-1, 1)]
    g += [rod((x, -0.40, 1.50), (x, -0.40, 1.34), 0.006, '#2b2e33', sides=3) for x in (-0.5, 0, 0.5)] + [ball((x, -0.40, 1.30), 0.052, '#ffe0a0', 'glow', 1) for x in (-0.5, 0, 0.5)]
    if kind in ('food', 'juice', 'corn', 'fish', 'toy'):
        g += [box((-w, front, 0.08), (w, 0.10, 0.66), 'gloss', coat('#e9e4d6', 'gloss'), 0.02), box((-w + 0.05, front - 0.012, 0.16), (w - 0.05, front, 0.60), 'gloss', coat(color, 'gloss'), 0.004), box((-w - 0.05, front - 0.06, 0.66), (w + 0.05, 0.14, 0.71), 'gloss', coat('#c9ced1', 'gloss'), 0.012)]
    if kind == 'food':
        for k in range(3):
            o = V(-0.56 + 0.56 * k, -0.10, 0.71)
            g += [drum(o, 0.21, 0.07, '#4a4f55', 'gloss', 16, 0.23)]
            c = ('#e2a23a', '#c8622a', '#8a5a3c', '#e8c86a')[(seed + k) % 4]
            g += [ball(o + [0.15 * np.cos(q) * r, 0.15 * np.sin(q) * r, 0.085], 0.055, c, 'gloss', 1) for r, m in ((0, 1), (1, 6)) for q in np.arange(m) * 2 * np.pi / m]
    elif kind == 'juice':
        for k in range(7):
            o = V(-0.66 + 0.22 * k, -0.16, 0.71)
            c = ('#c98a4a', '#e8a0a8', '#8fbf5a', '#e8c04a', '#7a4a2e')[(seed + k) % 5]
            g += [drum(o, 0.055, 0.17, c, 'gloss', 10, 0.075), drum(o + Z * 0.17, 0.078, 0.02, '#f4f1e8', 'gloss', 10), rod(o + V(0.02, 0, 0.18), o + V(0.05, 0, 0.30), 0.010, ('#c8372b', '#2f6fa8', '#f3b62b')[k % 3], 'gloss', 5)]
        g.append(drum((0.45, 0.02, 0.71), 0.13, 0.34, '#c98a4a', 'gloss', 14, 0.13, 0.02))
    elif kind == 'corn':
        g.append(box((-0.70, -0.30, 0.71), (0.70, 0.02, 0.80), 'gloss', coat('#3a3d42', 'gloss'), 0.015))
        for k in range(8):
            o = V(-0.58 + 0.165 * k, -0.14, 0.86)
            g += [lathe([(0.0, -0.17), (0.035, -0.15), (0.052, -0.02), (0.045, 0.10), (0.012, 0.18), (0, 0.18)], 9, 'gloss', coat('#eeb52e' if k % 3 else '#b9702a', 'gloss'), 60).turn(np.pi / 2, 0).put(o), rod(o + [0, -0.17, 0], o + [0, -0.33, 0], 0.012, '#e6d3a8')]
        for k in range(3):
            g.append(ball((-0.4 + 0.4 * k, 0.0, 0.72), 0.05, '#ff6a2a', 'glow', 1))
    elif kind == 'balloon':
        g += [box((-w, 0.30, 0.30), (w, 0.36, 1.50), 'gloss', coat('#24599a', 'gloss'), 0.012), box((-w, front, 0.06), (w, front + 0.24, 0.52), 'gloss', coat(color, 'gloss'), 0.02)]
        for i in range(7):
            for j in range(4):
                c = ('#e2462f', '#f3b62b', '#3f9a6a', '#3a7fc0', '#e87aa0')[(i * 3 + j * 2 + seed) % 5]
                g.append(ball((-0.69 + 0.23 * i, 0.22, 0.46 + 0.26 * j), 0.105, c, 'gloss', 2))
        g += [rod((-0.35 + 0.35 * k, front + 0.12, 0.60), (-0.35 + 0.35 * k + 0.05, front - 0.26, 0.64), 0.018, '#6b4a34', 'wood', 6) for k in range(3)]
    elif kind == 'ring':
        g.append(box((-w, front, 0.04), (w, 0.40, 0.20), 'wood', coat('#c9a57a', 'wood'), 0.015))
        for i in range(8):
            for j in range(3):
                o = V(-0.72 + 0.205 * i, -0.20 + 0.22 * j, 0.20)
                c = ('#2f7d4f', '#8a4a2a', '#3a7fc0', '#c8372b')[(i + 2 * j + seed) % 4]
                g.append(lathe([(0, 0), (0.048, 0.0), (0.050, 0.14), (0.018, 0.21), (0.018, 0.27), (0.024, 0.275), (0.0, 0.285)], 9, 'gloss', coat(c, 'gloss'), 50).put(o))
                if (i * 5 + j * 3 + seed) % 7 == 0:
                    q = np.linspace(0, 2 * np.pi, 15)
                    g.append(tube(np.column_stack([0.085 * np.cos(q), 0.085 * np.sin(q), np.full(15, 0.03)]) + o, 0.010, 5, 'gloss', coat('#f3b62b', 'gloss'), caps=None))
    elif kind == 'fish':
        g += [box((-0.78, -0.32, 0.71), (0.78, 0.08, 0.84), 'gloss', coat('#3a7fc0', 'gloss'), 0.02), box((-0.73, -0.27, 0.80), (0.73, 0.03, 0.845), 'gloss', coat('#a8dbe8', 'gloss'), 0.0)]
        for k in range(12):
            q = rng.uniform((-0.66, -0.22), (0.66, -0.02))
            t = rng.uniform(0, 6.3)
            g.append(lathe([(0, -0.05), (0.02, -0.02), (0.016, 0.02), (0, 0.045)], 6, 'gloss', coat(('#ee6a26', '#e2462f', '#f6f1e6')[k % 3], 'gloss'), 70).turn(np.pi / 2, 0).turn(t).put((*q, 0.85)))
        q = np.linspace(0, 2 * np.pi, 13)
        for k in range(3):
            o = V(-0.45 + 0.42 * k, -0.38, 0.90)
            g += [tube(np.column_stack([0.075 * np.cos(q), 0.075 * np.sin(q), 0 * q]) + o, 0.010, 5, 'gloss', coat(('#e87aa0', '#3f9a6a', '#f3b62b')[k], 'gloss'), caps=None), rod(o + [0, -0.07, 0], o + [0.02, -0.20, -0.02], 0.011, ('#e87aa0', '#3f9a6a', '#f3b62b')[k], 'gloss')]
    elif kind == 'toy':
        for i in range(4):
            for j in range(2):
                o = V(-0.60 + 0.40 * i, 0.02 + 0.22 * j, 0.71 + 0.26 * j)
                c = ('#e8c9a0', '#e87aa0', '#8fbfd8', '#f0d35a', '#b98a68')[(i + 3 * j + seed) % 5]
                g += [ball(o + [0, 0, 0.12], 0.115, c, 'cloth', 2), ball(o + [0, -0.02, 0.27], 0.095, c, 'cloth', 2), ball(o + [-0.07, 0, 0.35], 0.036, c, 'cloth', 1), ball(o + [0.07, 0, 0.35], 0.036, c, 'cloth', 1)]
                g += [ball(o + [s * 0.035, -0.108, 0.285], 0.012, '#23262b', 'gloss', 1) for s in (-1, 1)] + [ball(o + [0, -0.115, 0.255], 0.014, '#23262b', 'gloss', 1)]
        g.append(box((-w, 0.12, 0.70), (w, 0.40, 0.96), 'gloss', coat(color, 'gloss'), 0.015))
    if kind != 'balloon':
        g.append(quads([[(-w, 0.415, 0.0), (w, 0.415, 0.0), (w, 0.415, 1.60), (-w, 0.415, 1.60)][::-1]], '#c9d3d6', 'cloth'))
        g.append(quads([[(-w, 0.40, 0.0), (w, 0.40, 0.0), (w, 0.40, 1.60), (-w, 0.40, 1.60)]], '#e6e0d0', 'cloth'))
    return join(g).on_vertices()


# ── 麻將 ──
def mahjong(word, wide, tall, deep, rim):
    """一張站著的麻將牌：牌面朝 -y（倒下來以後朝上），底邊的後緣在原點；兩邊各有一條凸起來的框"""
    e = wide / 2
    back = deep * 0.42
    g = [box((-e, 0.0, 0.0), (e, deep - back, tall), 'gloss', coat('#f7f3e6', 'gloss'), 0.05), box((-e, deep - back, 0.0), (e, deep, tall), 'gloss', coat('#2f8a5a', 'gloss'), 0.05)]
    g += [box((min(s * (e - 0.15), s * e), -rim, 0.02), (max(s * (e - 0.15), s * e), 0.04, tall - 0.02), 'gloss', coat('#f7f3e6', 'gloss'), 0.03) for s in (-1, 1)]
    if word == '白':
        a, b = wide * 0.30, tall * 0.33
        for x0, z0, x1, z1 in ((-a, -b, a, -b + 0.09), (-a, b - 0.09, a, b), (-a, -b, -a + 0.09, b), (a - 0.09, -b, a, b)):
            g.append(box((x0, -0.012, tall / 2 + z0), (x1, 0.01, tall / 2 + z1), 'gloss', coat('#2f6fa8', 'gloss'), 0.004))
    else:
        g.append(text(word, wide * 0.72, {'中': '#c8372b', '發': '#2f8a5a'}.get(word, '#26343c'), 0.010, 'gloss', 7).put((0, -0.004, tall / 2)))
    return join(g).on_vertices()


def tile(w, h, d, back='#2f8a5a', bevel=0.03):
    """一張小的麻將牌：躺平、背面朝上，中心在原點底下"""
    g = [box((-w / 2, -h / 2, 0), (w / 2, h / 2, d * 0.6), 'gloss', coat('#f7f3e6', 'gloss'), bevel), box((-w / 2, -h / 2, d * 0.6), (w / 2, h / 2, d), 'gloss', coat(back, 'gloss'), bevel)]
    return join(g)


def tile_wall(long, wide=0.52, high=0.56, each=0.43):
    """砌好的牌：兩層疊在一起，沿著 x 排開，底在 z = 0，寬度從 y = 0 往 +y"""
    n = max(1, int(round(long / each)))
    e = long / n
    one = tile(e - 0.012, wide - 0.02, high / 2 - 0.006, bevel=0.02)
    return join([one.copy().put((-long / 2 + e * (i + 0.5), wide / 2, high / 2 * k)) for i in range(n) for k in range(2)]).on_vertices()


def tile_hand(words, w=0.42, h=0.58, d=0.26):
    """立起來的一排手牌：正面朝 -y，底在 z = 0，中心在原點"""
    g = []
    for i, c in enumerate(words):
        x = (i - (len(words) - 1) / 2) * (w + 0.008)
        g.append(tile(w, h, d).turn(-np.pi / 2, 0).put((x, -d / 2, h / 2)))
        ink = {'中': '#c8372b', '發': '#2f8a5a'}.get(c, '#26343c' if c in '東南西北' else '#a8322a')
        g.append(text(c, 0.30, ink, 0.004, 'gloss').put((x, -d / 2 - 0.002, h / 2)))
    return join(g).on_vertices()


def dice(s=0.34, seed=0):
    """一顆骰子，底在 z = 0"""
    e = s / 2
    g = [box((-e, -e, 0), (e, e, s), 'gloss', coat('#f8f5ec', 'gloss'), s * 0.14)]
    spots = {1: [(0, 0)], 2: [(-1, -1), (1, 1)], 3: [(-1, -1), (0, 0), (1, 1)], 4: [(-1, -1), (1, 1), (-1, 1), (1, -1)], 5: [(-1, -1), (1, 1), (-1, 1), (1, -1), (0, 0)], 6: [(-1, -1), (-1, 0), (-1, 1), (1, -1), (1, 0), (1, 1)]}
    for n, (axis, side) in {1: (2, 1), 2: (1, -1), 3: (0, 1), 4: (0, -1), 5: (1, 1), 6: (2, -1)}.items():
        for a, b in spots[n]:
            c = V(0, 0, 0)
            c[axis] = side * e
            c[(axis + 1) % 3], c[(axis + 2) % 3] = a * s * 0.25, b * s * 0.25
            r = s * (0.16 if n == 1 else 0.10)
            q = drum((0, 0, -0.004), r, 0.010, '#d2352a' if n in (1, 4) else '#23262b', 'gloss', 10)
            q = q if axis == 2 else q.turn(np.pi / 2, 1 if axis == 0 else 0)
            g.append(q.put(c + Z * e))
    return join(g).on_vertices()


def stool(high=1.6, r=0.58, color='#c8281f'):
    """紅色塑膠椅：圓角的椅面中間一個洞，四支腳往外張"""
    top = rect(-r, -r, r, r).buffer(-0.2).buffer(0.2, 6)
    ring = np.array(top.exterior.coords)[:-1][::-1]
    if Polygon(ring).exterior.is_ccw is False:
        ring = ring[::-1]
    g = [loft([at_z(ring * k, z) for k, z in ((1.03, high - 0.24), (1.05, high - 0.10), (1.02, high - 0.02), (0.96, high))], color, 'gloss', 40)]
    hole = Point(0, 0).buffer(0.10, 8)
    face = Polygon(ring * 0.96).difference(hole)
    g.append(kit.plate(face, -0.02, 0.0, 'gloss', coat(color, 'gloss')).turn(-np.pi / 2, 0).put((0, 0, high - 0.004)))
    for a in range(4):
        q = a * np.pi / 2 + np.pi / 4
        d, t = V(np.cos(q), np.sin(q), 0), V(-np.sin(q), np.cos(q), 0)
        rows = []
        for z, far, half in ((high - 0.12, r * 1.18, 0.25), (high * 0.5, r * 1.36, 0.20), (0.0, r * 1.60, 0.17)):
            c = d * far + Z * z
            rows.append([c - t * half - d * half * 0.75, c - t * half * 0.45 - d * 0.02, c + t * half * 0.45 - d * 0.02, c + t * half - d * half * 0.75])
        g.append(both_sides(surface(np.array(rows), 'gloss', tint=coat(color, 'gloss')), 0.72, 0.02))
    for z, k in ((high * 0.36, 1.42),):
        c = [V(np.cos(q), np.sin(q), 0) * r * (k - 0.12) + Z * z for q in np.arange(5) * np.pi / 2 + np.pi / 4]
        g += [kit.beam(a, b, 0.05, 0.09, base='#ffffff', bevel=0.01, layer='gloss', tint=coat(color, 'gloss'), wobble=0) for a, b in zip(c, c[1:])]
    return join(g).on_vertices()


def brickwork(shape, half, tint=V(1.25, 1.12, 1.05)):
    """紅磚砌的牆：`shape` 是（沿著橋走幾公尺, 多高）的輪廓，左右各 `half` 寬。橋沿著 +y"""
    g = [kit.plate(q, -half, half, 'brick', tint).turn(np.pi / 2) for q in getattr(shape, 'geoms', [shape]) if q.geom_type == 'Polygon' and q.area > 0.01]
    return join(g).on_vertices()


def ruin(low, top, half, seed=0, stubs=(1, 1), deep=0.50):
    """斷橋留下來的一根橋墩：紅磚柱子，兩邊還連著一小段斷掉的拱。`low` 到 `top`：多高；中心在原點"""
    rng = np.random.default_rng(seed)
    body = shapely.union_all([rect(-deep, low, deep, top), rect(-deep - 0.10, top - 0.92, deep + 0.10, top - 0.74), rect(-deep - 0.08, low, deep + 0.08, low + 0.9)])
    for s, k in zip((-1, 1), stubs):
        if not k:
            continue
        R = 1.0
        c = deep + R
        arm = rect(deep - 0.05, top - 1.70, c, top - 0.03).difference(Point(c, top - 1.72).buffer(R, 20))
        end = deep + k * rng.uniform(0.42, 0.72)
        z = np.linspace(top + 0.1, top - 1.8, 11)
        jag = Polygon([(9, z[0]), *[(end + rng.uniform(-0.11, 0.11) - 0.10 * i / 10, q) for i, q in enumerate(z)], (9, z[-1])])
        body = body.union(shapely.affinity.scale(arm.difference(jag), s, 1, origin=(0, 0)))
    return brickwork(body.buffer(0), half, V(1.25, 1.12, 1.05) * rng.uniform(0.9, 1.08))


RAINBOW = ('#e2382c', '#f08a24', '#f6cf33', '#4aa84a', '#2f8fc8', '#7a4fa8', '#e86a9a', '#f4efe2')


def face(shape, y, color, layer='painted'):
    """牆上的圖案：只有朝 -y 的那一面，沒有厚度"""
    q = kit.plate(shape, y, y + 0.01, layer, coat(color, layer))
    return pick(q, q.n[q.f].mean(1)[:, 1] < -0.5)


def rainbow(L=3.0, D=2.2, H=1.35, seed=0):
    """彩虹眷村的平房：牆上一條一條歪歪扭扭的顏色，畫滿了笑臉、小鳥和花。正面朝 -y"""
    rng = np.random.default_rng(seed)
    g = [box((-L / 2, -D / 2, -0.8), (L / 2, D / 2, H), 'plaster', coat('#f4efe2', 'plaster'), 0.02)]

    def wall(long, k):
        w = long / 2
        out, z = [], -0.06
        x = np.linspace(-w + 0.01, w - 0.01, 11)
        i = int(rng.integers(8))
        edge = np.full(11, z)
        while z < H - 0.05:
            z = min(z + rng.uniform(0.11, 0.19), H)
            f, t = rng.uniform(1.0, 2.4), rng.uniform(0, 6.3)
            up = np.clip(z + (0.035 * np.sin(x * f * 2.2 + t) if z < H else 0), 0, H)
            up = np.maximum(up, edge + 0.03) if z < H else np.full(11, H - 0.01)
            i += 1
            out.append(face(Polygon([*zip(x, edge), *zip(x[::-1], up[::-1])]), -0.012, RAINBOW[i % 8]))
            edge = up
        # 笑臉和小花
        for j in range(max(2, int(long / 0.85))):
            c = V(-w + long * (j + 0.5) / max(2, int(long / 0.85)) + rng.uniform(-0.08, 0.08), 0, rng.uniform(0.62, 0.92))
            r = rng.uniform(0.17, 0.23)
            disc = lambda q, e, at=(0, 0), y=-0.02: out.append(face(Point(0, 0).buffer(q, 7 if q > 0.1 else 4), y - 0.004, e).put(c + V(at[0], 0, at[1])))
            if j % 3 != 2:
                disc(r * 1.08, '#23262b', y=-0.016), disc(r, ('#f8d9b0', '#f6cf33', '#f4efe2', '#8fd0e8')[(j + seed) % 4])
                for s in (-1, 1):
                    disc(r * 0.24, '#f8f5ec', (s * r * 0.40, r * 0.20), -0.026), disc(r * 0.13, '#23262b', (s * r * 0.40, r * 0.18), -0.031), disc(r * 0.15, '#f08a90', (s * r * 0.62, -r * 0.24), -0.026)
                q = np.linspace(np.pi * 1.15, np.pi * 1.85, 8)
                p = np.column_stack([np.cos(q), np.sin(q)]) * r * 0.52
                out.append(face(LineString(p).buffer(r * 0.055, 2), -0.030, '#c8281f').put(c + V(0, 0, 0.02)))
            else:
                for a in np.arange(6) * np.pi / 3:
                    disc(r * 0.42, RAINBOW[(j + seed) % 6], (np.cos(a) * r * 0.62, np.sin(a) * r * 0.62), -0.018)
                disc(r * 0.36, '#f6cf33', y=-0.026)
        return join(out).put((0, -(D if k % 2 == 0 else L) / 2 - 0.002, 0)).turn(k * np.pi / 2)
    g += [wall(L if k % 2 == 0 else D, k) for k in range(4)]
    # 門、灰瓦的斜屋頂
    g += [box((L * 0.18, -D / 2 - 0.05, 0), (L * 0.18 + 0.46, -D / 2 + 0.02, 0.92), 'painted', coat(RAINBOW[(seed + 3) % 7]), 0.01), box((L * 0.18 + 0.05, -D / 2 - 0.06, 0.10), (L * 0.18 + 0.41, -D / 2 - 0.04, 0.84), 'painted', coat('#f4efe2'), 0.004)]
    roof = Polygon([(-D / 2 - 0.22, H - 0.02), (0, H + 0.62), (D / 2 + 0.22, H - 0.02), (D / 2 + 0.22, H + 0.05), (0, H + 0.70), (-D / 2 - 0.22, H + 0.05)])
    g.append(kit.plate(roof, -L / 2 - 0.18, L / 2 + 0.18, 'clay', coat('#8a8f92', 'clay')).turn(np.pi / 2))
    g.append(kit.plate(Polygon([(-D / 2, H - 0.05), (D / 2, H - 0.05), (0, H + 0.62)]), -L / 2 + 0.02, L / 2 - 0.02, 'painted', coat(RAINBOW[(seed + 1) % 8])).turn(np.pi / 2))
    g += [bricks([((-L / 2 - 0.19 + i * 0.17, -0.03, H + 0.68), (-L / 2 - 0.19 + i * 0.17 + 0.15, 0.03, H + 0.75)) for i in range(int((L + 0.38) / 0.17))], '#6f7477', 'clay')]
    return join(g).on_vertices()


# ── 羊 ──
def sheep(k=0):
    """站著的羊：頭朝 +y，腳底在原點。蓬蓬的毛、深色的臉；第三隻是黑羊"""
    S = sculpt
    wool, face = (('#f6f1e4', '#3a3230'), ('#f3ead6', '#e9cfae'), ('#4a413d', '#2a2422'), ('#fbf7ee', '#4a3a33'))[k % 4]
    rng = np.random.default_rng(k)
    q, _ = kit.ico(1)
    q = q * [0.215, 0.285, 0.175] + [0, -0.06, 0.45] + rng.normal(0, 0.010, q.shape)
    r = rng.uniform(0.078, 0.112, len(q))

    def coat_(p):
        d = S.ball(p, (0, -0.06, 0.45), (0.24, 0.31, 0.20))
        for c, a in zip(q, r):
            d = S.weld(d, np.linalg.norm(p - c, axis=-1) - a, 0.022)
        top = np.linalg.norm((p - [0, 0.27, 0.70]) / [1.25, 1, 0.9], axis=-1) - 0.085          # 頭頂的一撮
        return S.weld(np.minimum(d, 9), top, 0.03)

    def skin(p):
        m = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        d = S.limb(m, (0, 0.26, 0.60), (0, 0.45, 0.50), 0.092, 0.062)
        d = S.weld(d, S.ball(m, (0.125, 0.245, 0.60), (0.075, 0.034, 0.030)), 0.02)
        d = np.minimum(d, S.limb(m, (0.125, 0.13, 0.36), (0.125, 0.14, 0.0), 0.046, 0.034))
        return np.minimum(d, S.limb(m, (0.125, -0.24, 0.36), (0.125, -0.25, 0.0), 0.050, 0.034))
    a = S.carve(coat_, (-0.42, -0.50, 0.16), (0.42, 0.44, 0.86), 0.042, 'snow', hexa(wool) * 1.06)
    a.tint = np.asarray(a.tint) * (0.78 + 0.26 * smooth(0.24, 0.66, a.p[:, 2]))[:, None]
    b = S.carve(skin, (-0.26, -0.34, -0.05), (0.26, 0.56, 0.74), 0.032, 'gloss', coat(face, 'gloss'))
    g = [a, b]
    for s in (-1, 1):
        g += [ball((s * 0.066, 0.355, 0.600), 0.024, '#f8f5ec', 'gloss', 1), ball((s * 0.074, 0.369, 0.602), 0.014, '#161412', 'gloss', 1), ball((s * 0.022, 0.505, 0.505), 0.010, '#161412', 'gloss', 0)]
    return join(g).on_vertices()


# ── 清境農場 ──
def collie():
    """牧羊犬：坐著，臉朝 -y。黑白的邊境牧羊犬"""
    S = sculpt

    def fn(p):
        m = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        d = S.limb(m, (0, 0.14, 0.27), (0, -0.05, 0.60), 0.175, 0.125)
        d = S.weld(d, S.ball(m, (0.12, 0.17, 0.15), (0.10, 0.17, 0.15)), 0.06)
        d = S.weld(d, S.limb(m, (0.075, -0.10, 0.48), (0.075, -0.15, 0.03), 0.055, 0.042), 0.04)
        d = S.weld(d, S.limb(m, (0, -0.06, 0.62), (0, -0.09, 0.78), 0.10, 0.10), 0.05)
        d = S.weld(d, S.ball(m, (0, -0.10, 0.84), (0.115, 0.13, 0.105)), 0.04)
        d = S.weld(d, S.limb(m, (0, -0.18, 0.81), (0, -0.285, 0.785), 0.066, 0.046), 0.04)
        d = S.weld(d, S.limb(m, (0.075, -0.05, 0.91), (0.105, -0.055, 1.02), 0.045, 0.012), 0.02)
        return S.weld(d, S.chain(p, [V(0, 0.28, 0.10), V(0.14, 0.42, 0.06), V(0.30, 0.42, 0.10)], (0.05, 0.055, 0.02)), 0.04)

    def color(p, n):
        x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        white = np.maximum.reduce([smooth(0.055, 0.035, x + 0.03 * np.sin(z * 9)) * (y < -0.02) * (z > 0.74), smooth(-0.20, -0.24, y) * (z > 0.6), smooth(0.10, 0.05, np.abs(z - 0.55) - 0.09) * smooth(0.02, -0.06, y) * (x < 0.13), smooth(0.13, 0.09, z) * (y < 0.1), smooth(0.20, 0.23, p[:, 0]) * (y > 0.3)])
        c = S.blend(np.clip(white, 0, 1), coat('#26221f', 'gloss'), coat('#f8f4ea', 'gloss'))
        return S.blend(smooth(-0.330, -0.340, y), c, coat('#161412', 'gloss'))
    g = [S.dye(S.carve(fn, (-0.30, -0.42, -0.02), (0.40, 0.52, 1.06), 0.034, 'gloss'), color)]
    for s_ in (-1, 1):
        g.append(ball((s_ * 0.050, -0.208, 0.872), 0.021, '#161412', 'gloss', 1))
    g += [ball((0, -0.328, 0.800), 0.022, '#161412', 'gloss', 1), box((-0.024, -0.345, 0.728), (0.024, -0.25, 0.740), 'gloss', coat('#e87a80', 'gloss'), 0.004)]
    q = np.linspace(0, 2 * np.pi, 17)
    g.append(tube(np.column_stack([0.112 * np.cos(q), -0.075 + 0.112 * np.sin(q), 0.695 + 0.03 * np.sin(q)]), 0.016, 6, 'gloss', coat('#c8281f', 'gloss'), caps=None))
    return join(g).on_vertices()


def barn(L=4.4, D=5.4, H=2.1):
    """紅色的穀倉：折兩折的屋頂，白色的框、打叉叉的大門。正面朝 -y"""
    a = L / 2
    wall = Polygon([(-a, -0.8), (a, -0.8), (a, H), (a * 0.62, H + 1.05), (0, H + 1.65), (-a * 0.62, H + 1.05), (-a, H)])
    g = [kit.plate(wall, -D / 2, D / 2, 'wood', V(1.55, 0.62, 0.52))]
    # 一條一條的木板縫
    for x in np.arange(-a + 0.28, a, 0.28):
        top = np.interp(abs(x), (0, a * 0.62, a), (H + 1.65, H + 1.05, H))
        g.append(bricks([((x - 0.008, -D / 2 - 0.006, -0.1), (x + 0.008, -D / 2, top - 0.05))], '#5a1c16', skip=('y+', 'z-')))
    edge = [(-a - 0.26, H - 0.24), (-a * 0.62 - 0.05, H + 1.12), (0, H + 1.80), (a * 0.62 + 0.05, H + 1.12), (a + 0.26, H - 0.24)]
    roof = LineString(edge).buffer(0.055, cap_style='flat', join_style='mitre')
    g.append(kit.plate(roof, -D / 2 - 0.28, D / 2 + 0.28, 'clay', coat('#6d747a', 'clay')).put((0, 0, 0)))
    trim = LineString(edge).buffer(0.09, cap_style='flat', join_style='mitre').intersection(rect(-9, -1, 9, 9))
    g += [kit.plate(trim, y - 0.03, y + 0.03, 'gloss', coat('#f6f1e6', 'gloss')).put((0, 0, -0.10)) for y in (-D / 2 - 0.27, D / 2 + 0.27)]
    w, h = 0.78, 1.55
    bar = lambda x0, z0, x1, z1, t=0.05: kit.plate(LineString([(x0, z0), (x1, z1)]).buffer(t, cap_style='flat'), -D / 2 - 0.065, -D / 2 - 0.02, 'gloss', coat('#f6f1e6', 'gloss'))
    for s in (-1, 1):
        x0, x1 = min(s * 0.03, s * (w + 0.03)), max(s * 0.03, s * (w + 0.03))
        g.append(box((x0, -D / 2 - 0.035, 0.0), (x1, -D / 2 + 0.02, h), 'wood', V(1.35, 0.52, 0.44), 0.006))
        g += [bar(x0 + 0.05, 0.05, x0 + 0.05, h), bar(x1 - 0.05, 0.05, x1 - 0.05, h), bar(x0, 0.05, x1, 0.05), bar(x0, h - 0.05, x1, h - 0.05), bar(x0 + 0.08, 0.09, x1 - 0.08, h - 0.09, 0.035), bar(x0 + 0.08, h - 0.09, x1 - 0.08, 0.09, 0.035)]
    g += [box((-0.42, -D / 2 - 0.04, H + 0.35), (0.42, -D / 2 + 0.02, H + 1.05), 'wood', V(0.5, 0.35, 0.3), 0.006), bar(-0.45, H + 0.35, 0.45, H + 0.35), bar(-0.45, H + 1.05, 0.45, H + 1.05), bar(-0.42, H + 0.35, -0.42, H + 1.05), bar(0.42, H + 0.35, 0.42, H + 1.05)]
    for s in (-1, 1):
        for y in (-1.4, 0.2, 1.8):
            g += [box((s * a - 0.03, y - 0.34, 0.75), (s * a + 0.03, y + 0.34, 1.35), 'gloss', coat('#f6f1e6', 'gloss'), 0.01), box((s * a - 0.04, y - 0.28, 0.81), (s * a + 0.04, y + 0.28, 1.29), 'gloss', coat('#3a4c55', 'gloss'), 0.004)]
    return join(g).on_vertices()


def bale(r=0.55, seed=0):
    """一捲乾草：軸沿著 x，躺在地上"""
    a = np.linspace(0, 2 * np.pi, 21)
    x = np.array([-0.62, -0.60, -0.54, -0.2, 0.2, 0.54, 0.60, 0.62]) * r * 1.35
    k = np.array([0.0, 0.93, 1.0, 1.02, 1.02, 1.0, 0.93, 0.0])
    n = 1 + 0.03 * kit.N0(np.stack([np.tile(np.cos(a), 8) * 3 + seed, np.tile(np.sin(a), 8) * 3, np.repeat(x, 21) * 4], -1), 1.0, 2).reshape(8, 21)
    p = np.stack([np.repeat(x[:, None], 21, 1), np.cos(a) * r * k[:, None] * n, np.sin(a) * r * k[:, None] * n + r], -1)
    g = surface(p, 'grass', tint=V(1.55, 1.12, 0.52))
    if (g.n * (g.p - [0, 0, r])).sum() < 0:
        flip(g)
    out = [g]
    for e in (-0.3, 0.3):
        q = np.column_stack([np.full(21, e * r), np.cos(a) * r * 1.035, np.sin(a) * r * 1.035 + r])
        out.append(tube(q, 0.012, 4, 'cloth', coat('#c98a3a', 'cloth'), caps=None))
    return join(out).on_vertices()


def mill(high=4.4):
    """小瑞士花園的風車：白色八角塔、咖啡色的頂。葉片的軸心在 (0, -1.0, high)，朝 -y"""
    r = lambda k, z: at_z(np.column_stack([np.cos(np.arange(8) * np.pi / 4 + np.pi / 8), np.sin(np.arange(8) * np.pi / 4 + np.pi / 8)]) * k, z)
    g = [loft([r(1.45, -0.6), r(1.42, 0.5)], '#9a8a78', 'clay', 20), loft([r(1.36, 0.5), r(0.92, high - 0.15)], '#f4efe2', 'plaster', 20), loft([r(1.08, high - 0.18), r(1.10, high - 0.05), r(0.92, high)], '#8a5a3c', 'gloss', 20)]
    g.append(lathe([(1.02, high - 0.02), (0.98, high + 0.25), (0.72, high + 0.72), (0.30, high + 0.98), (0.06, high + 1.05), (0.03, high + 1.3), (0, high + 1.3)], 16, 'wood', V(0.9, 0.75, 0.65), 40))
    g += [box((-0.36, -1.42, 0.0), (0.36, -1.20, 1.25), 'gloss', coat('#8a5a3c', 'gloss'), 0.03), box((-0.28, -1.45, 0.06), (0.28, -1.38, 1.16), 'gloss', coat('#2f6f5a', 'gloss'), 0.01)]
    for z in (1.95, 3.0):
        k = 1.42 - (z - 0.5) * 0.118
        g += [box((-0.22, -k + 0.02, z), (0.22, -k + 0.14, z + 0.46), 'gloss', coat('#8a5a3c', 'gloss'), 0.02), box((-0.165, -k + 0.005, z + 0.05), (0.165, -k + 0.05, z + 0.41), 'gloss', coat('#4a6a78', 'gloss'), 0.004)]
        g.append(box((-0.27, -k - 0.10, z - 0.10), (0.27, -k + 0.06, z + 0.01), 'gloss', coat('#8a5a3c', 'gloss'), 0.01))
        g += [ball((x, -k - 0.03, z + 0.05), 0.055, ('#e2382c', '#f08ab0', '#f6cf33')[i % 3], 'gloss', 1) for i, x in enumerate(np.linspace(-0.22, 0.22, 6))]
    g.append(rod((0, -0.4, high + 0.10), (0, -1.05, high), 0.10, '#5a4030', 'gloss', 10))
    return join(g).on_vertices()


def sails(long=2.2):
    """風車的四片葉子：木格子上面繃著布。軸是 y，中心在原點、朝 -y"""
    g = [lathe([(0, -0.12), (0.13, -0.10), (0.16, 0.0), (0.13, 0.08), (0, 0.08)], 12, 'gloss', coat('#5a4030', 'gloss'), 40).turn(np.pi / 2, 0)]
    for k in range(4):
        q = [box((-0.035, -0.03, 0.05), (0.035, 0.03, long), 'wood', V(1.2, 1.0, 0.85), 0.008)]
        q += [box((0.03, -0.012, z - 0.012), (0.50, 0.012, z + 0.012), 'wood', V(1.2, 1.0, 0.85), 0.0) for z in np.linspace(0.45, long - 0.03, 7)]
        q += [box((x - 0.012, -0.012, 0.45), (x + 0.012, 0.012, long - 0.02), 'wood', V(1.2, 1.0, 0.85), 0.0) for x in (0.27, 0.49)]
        q.append(both_sides(quads([[(0.04, 0.02, 0.46), (0.48, 0.02, 0.46), (0.48, 0.02, long - 0.04), (0.04, 0.02, long - 0.04)]], '#f3e6cf', 'cloth'), 0.85, 0.004))
        g.append(join(q).turn(k * np.pi / 2, 1))
    return join(g).on_vertices()


def ranch_gate(name, wide=4.6, high=2.7):
    """牧場的門：兩根原木、上面一根橫的，掛一塊木牌。朝 -y"""
    a = wide / 2
    g = [tube(np.array([(s * a, 0, -0.5), (s * a, 0, high + 0.25)]), 0.13, 10, 'bark', V(1.9, 1.6, 1.3)) for s in (-1, 1)]
    g.append(tube(np.array([(-a - 0.45, 0, high), (a + 0.45, 0, high + 0.05)]), 0.12, 10, 'bark', V(1.9, 1.6, 1.3)))
    w = len(name) * 0.29 + 0.22
    g += [rod((s * w * 0.75, 0, high - 0.05), (s * w * 0.75, 0, high - 0.36), 0.014, '#3a3d42', 'gloss', 5) for s in (-1, 1)]
    for y in (-1, 1):
        t = text(name, 0.44, '#fff3d6', 0.012, 'gloss')
        t = t if y < 0 else t.turn(np.pi)
        g.append(t.put((0, y * 0.055, high - 0.68)))
    g.append(box((-w, -0.05, high - 1.02), (w, 0.05, high - 0.34), 'wood', V(1.25, 1.0, 0.8), 0.03))
    return join(g).on_vertices()


def daisies(seed=0, r=0.42, n=9, colors=('#ffffff', '#f7b7cc', '#e0608a', '#f6cf33')):
    """一小片波斯菊"""
    rng = np.random.default_rng(seed)
    g = [town.tuft(0.20, seed, '#7fae4a', 9)]
    c = colors[seed % len(colors)]
    for i in range(n):
        a, d, h = rng.uniform(0, 6.28), r * np.sqrt(rng.random()), rng.uniform(0.16, 0.30)
        o = V(np.cos(a) * d, np.sin(a) * d, 0)
        top = o + V(rng.normal(0, 0.02), rng.normal(0, 0.02), h)
        g.append(rod(o, top, 0.005, '#6f9f44', 'leaf', 3))
        q = np.arange(6) * np.pi / 3 + rng.uniform(0, 1)
        n_ = unit(V(rng.normal(0, 0.25), rng.normal(0, 0.25), 1))
        x = unit(np.cross(n_, V(0, 1, 0.01)))
        y = np.cross(n_, x)
        s_ = rng.uniform(0.045, 0.060)
        petal = np.array([[top, top + (x * np.cos(e - 0.42) + y * np.sin(e - 0.42)) * s_, top + (x * np.cos(e) + y * np.sin(e)) * s_ * 1.25, top + (x * np.cos(e + 0.42) + y * np.sin(e + 0.42)) * s_] for e in q])
        g += [quads(petal, c, 'gloss'), ball(top + n_ * 0.006, 0.017, '#f3b62b', 'gloss', 0)]
    return join(g).on_vertices()


# ── 日月潭 ──
def deer(s=1.0):
    """逐鹿傳說裡的白鹿：站著、頭轉向 +y，金色的角。腳底在原點"""
    S = sculpt

    def fn(p):
        m = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
        d = S.ball(m, (0, 0.0, 1.06), (0.25, 0.60, 0.27))
        d = S.weld(d, S.ball(m, (0, 0.42, 1.12), (0.23, 0.28, 0.32)), 0.12)
        d = S.weld(d, S.ball(m, (0, -0.42, 1.10), (0.25, 0.30, 0.28)), 0.12)
        d = S.weld(d, S.limb(m, (0, 0.56, 1.24), (0, 0.80, 1.78), 0.17, 0.095), 0.10)
        d = S.weld(d, S.limb(m, (0, 0.80, 1.86), (0, 1.14, 1.72), 0.115, 0.055), 0.05)
        d = S.weld(d, S.ball(m, (0.17, 0.72, 1.98), (0.115, 0.040, 0.050)), 0.03)
        d = S.weld(d, S.chain(m, [V(0.13, 0.50, 0.98), V(0.13, 0.54, 0.50), V(0.13, 0.50, 0.04)], (0.105, 0.052, 0.040)), 0.07)
        d = S.weld(d, S.chain(m, [V(0.14, -0.50, 1.02), V(0.15, -0.66, 0.54), V(0.14, -0.58, 0.04)], (0.155, 0.056, 0.040)), 0.08)
        return S.weld(d, S.limb(m, (0, -0.70, 1.20), (0, -0.82, 1.10), 0.06, 0.035), 0.04)

    def color(p, n):
        c = np.tile(coat('#f8f5ec', 'gloss'), (len(p), 1))
        c = S.blend(smooth(0.12, 0.05, p[:, 2]), c, coat('#8a7a68', 'gloss'))
        return S.blend(smooth(1.10, 1.16, p[:, 1]) * (p[:, 2] > 1.4), c, coat('#4a3a33', 'gloss'))
    g = [S.dye(S.carve(fn, (-0.42, -0.95, -0.05), (0.42, 1.28, 2.15), 0.05, 'gloss'), color)]
    for s_ in (-1, 1):
        g.append(ball((s_ * 0.092, 0.895, 1.885), 0.026, '#231d1a', 'gloss', 1))
        main = spline([(s_ * 0.05, 0.76, 1.96), (s_ * 0.16, 0.66, 2.22), (s_ * 0.36, 0.60, 2.44), (s_ * 0.40, 0.70, 2.74)], 10)
        g.append(tube(main, np.linspace(0.036, 0.012, 10), 7, 'gloss', coat('#e3b04a', 'gloss'), caps='gloss'))
        for i, to in ((2, (0.02, 0.20, 0.14)), (5, (0.03, 0.18, 0.18)), (7, (0.17, -0.06, 0.16))):
            a = main[i]
            g.append(tube(np.array([a, a + V(s_ * to[0], to[1], to[2]) * 0.6, a + V(s_ * to[0], to[1], to[2] * 1.3)]), [0.024, 0.017, 0.007], 6, 'gloss', coat('#e3b04a', 'gloss'), caps='gloss'))
    g.append(box((-0.55, -1.05, -0.62), (0.55, 1.0, 0.0), 'stone', V(1.7, 1.62, 1.45), 0.05))
    return join(g).scale(s).on_vertices()


def hedge(seed=0, high=1.9):
    """一叢圓圓的矮樹，開著粉紅色的花。底在 z = 0"""
    rng = np.random.default_rng(seed)
    c = ('#6f9f44', '#7fae4a', '#5f9148')[seed % 3]
    g = [town.crown((0, 0, high * 0.34), 0.40, 70, c, seed, 1.0, 0.3, 0.95, 0), town.crown((0.03, -0.02, high * 0.72), 0.36, 60, c, seed + 9, 1.0, 0.25, 0.95, 0)]
    for i in range(9):
        a, z = rng.uniform(0, 6.28), rng.uniform(0.3, 0.98)
        r = 0.44 if z < 0.6 else 0.38
        o = V(np.cos(a) * r, np.sin(a) * r, high * z)
        for k in range(5):
            q = k * 2 * np.pi / 5
            g.append(ball(o + V(np.cos(q) * 0.045, np.sin(q) * 0.045, 0.01), 0.036, ('#f08ab0', '#f7b7cc', '#ffffff')[i % 3], 'gloss', 0))
        g.append(ball(o + V(np.cos(a), np.sin(a), 0.2) * 0.03, 0.028, '#f6cf33', 'gloss', 0))
    return join(g).on_vertices()


def dip_net(r=2.0):
    """四手網：四支彎彎的竹竿撐開一張方形的網，用一支長竹竿吊在水面上。立在原點，網子在 +y 那邊"""
    g = [rod((-0.25, 0, -1.5), (-0.05, 0.5, 3.2), 0.05, '#c9a66a', 'wood', 7), rod((0.25, 0, -1.5), (0.05, 0.5, 3.2), 0.05, '#c9a66a', 'wood', 7)]
    top = V(0, 2.7, 3.35)
    g += [tube(spline([(0, -0.9, 2.2), (0, 0.5, 3.15), tuple(top + Z * 0.55)], 9), np.linspace(0.055, 0.03, 9), 7, 'wood', coat('#c9a66a', 'wood')), rod(top + Z * 0.55, top, 0.010, '#5a4a3a', sides=4)]
    corner = [top + V(x * r, y * r, -2.35) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    for c in corner:
        q = spline([tuple(top), tuple((top + c) / 2 + Z * 0.62 + (c - top) * [0.12, 0.12, 0]), tuple(c)], 9)
        g.append(tube(q, np.linspace(0.032, 0.018, 9), 6, 'wood', coat('#d8bd84', 'wood')))
    n = 11
    at = lambda i, j: (corner[0] * (1 - i) + corner[1] * i) * (1 - j) + (corner[3] * (1 - i) + corner[2] * i) * j - Z * 0.75 * 16 * i * (1 - i) * j * (1 - j) * 0.6
    t = np.linspace(0, 1, 9)
    for k in np.linspace(0, 1, n):
        g += [tube(np.array([at(k, q) for q in t]), 0.007, 3, 'cloth', coat('#e8efe8', 'cloth'), caps=None), tube(np.array([at(q, k) for q in t]), 0.007, 3, 'cloth', coat('#e8efe8', 'cloth'), caps=None)]
    return join(g).on_vertices()


def swimmer(seed=0):
    """泳渡日月潭的人：泳帽、蛙鏡，後面拖著一顆橘色的魚雷浮標。水面在 z = 0，往 +y 游"""
    cap_ = ('#e2382c', '#f6cf33', '#2f8fc8', '#e86a9a', '#4aa84a')[seed % 5]
    g = [ball((0, 0, 0.05), 0.115, '#e8bd96', 'gloss', 2), lathe([(0.120, 0.06), (0.112, 0.11), (0.075, 0.155), (0, 0.172)], 14, 'gloss', coat(cap_, 'gloss'), 60).on_vertices()]
    g += [ball((s * 0.045, 0.100, 0.055), 0.026, '#23303a', 'gloss', 1) for s in (-1, 1)]
    a = 0.7 if seed % 2 else -0.7
    g.append(tube(spline([(0.13 * np.sign(a), -0.05, -0.03), (0.26 * np.sign(a), 0.14, 0.16), (0.16 * np.sign(a), 0.36, 0.0)], 7), 0.036, 7, 'gloss', coat('#e8bd96', 'gloss'), caps='gloss'))
    g.append(lathe([(0, -0.27), (0.045, -0.24), (0.075, -0.14), (0.075, 0.14), (0.045, 0.24), (0, 0.27)], 12, 'gloss', coat('#f2731c', 'gloss'), 50).turn(np.pi / 2, 0).put((0.05, -0.55, 0.045)))
    g.append(lathe([(0.077, -0.03), (0.077, 0.03)], 12, 'gloss', coat('#f8f5ec', 'gloss'), 50).turn(np.pi / 2, 0).put((0.05, -0.55, 0.045)))
    g.append(rod((0.03, -0.28, 0.03), (0, -0.1, 0.0), 0.007, '#f8f5ec', sides=3))
    return join(g).on_vertices()


def cairn(seed=0):
    """一小疊扁扁的石頭：打水漂最好用的那一種"""
    rng = np.random.default_rng(seed)
    g, z = [], 0.0
    for i in range(5):
        r, h = 0.20 - 0.028 * i + rng.uniform(-0.01, 0.01), 0.075 - 0.006 * i
        g.append(lathe([(0, 0), (r * 0.7, 0.004), (r, h * 0.45), (r * 0.72, h * 0.96), (0, h)], 12, 'stone', V(1.5, 1.5, 1.55) * rng.uniform(0.75, 1.25), 60).scale((1.0, rng.uniform(0.75, 0.92), 1.0)).put((rng.normal(0, 0.012), rng.normal(0, 0.012), z), rng.uniform(0, 3)))
        z += h - 0.004
    return join(g).on_vertices()


# ── 擲筊 ──
def moon_block(L=1.9):
    """一片筊：彎彎的月牙，平的那一面朝下，中心在原點"""
    t = np.linspace(-1, 1, 21)
    c = np.stack([t * L / 2, 0.36 * L * (1 - t * t) - 0.18 * L, 0 * t], -1)
    wide = 0.20 * L * np.sqrt(np.clip(1 - np.abs(t) ** 2.6, 0.0, 1)) + 0.012
    rows = np.stack([np.stack([c[:, 0], c[:, 1] + s * wide, np.full(21, z) * wide / wide.max()], -1) for s, z in ((-1.0, 0.0), (-0.86, 0.16 * L), (-0.4, 0.26 * L), (0.0, 0.29 * L), (0.4, 0.26 * L), (0.86, 0.16 * L), (1.0, 0.0), (-1.0, 0.0))], 1)
    g = shell(rows, lambda i, j: '#b8261f' if j < 6 else '#d98a5a', 'gloss')
    if (g.n * (g.p - [0, 0, 0.05])).sum() < 0:
        flip(g)
    return g.on_vertices()


def door_god(k=0):
    """門神：穿盔甲的將軍，手上拿著鐧，背後插著靠旗。寬大約 0.9、高 1.95，貼在 y = 0 的平面上、朝 -y。`k`：0 白臉、1 黑臉"""
    robe, trim, flag, face, beard = (('#1f7a5a', '#f0b93a', '#c8372b', '#f6d3b4', '#23201d'), ('#2a5a9a', '#f0b93a', '#e0762a', '#5a4238', '#141210'))[k]
    g, n = [], [0]

    def lay(shape, color):
        n[0] += 1
        for q in getattr(shape, 'geoms', [shape]):
            if q.geom_type == 'Polygon' and q.area > 1e-5:
                g.append(kit.plate(q, -0.0026 * n[0] - 0.002, 0.0, 'gloss', coat(color, 'gloss')))
    circ = lambda x, z, r, a=1.0: scale(Point(x, z).buffer(r, 12), 1.0, a, origin=(x, z))
    both = lambda q: shapely.union_all([q, scale(q, -1, 1, origin=(0, 0))])
    # 靠旗、飄帶
    for x, z, c in ((0.24, 1.72, flag), (0.36, 1.50, '#f0b93a')):
        lay(both(Polygon([(x * 0.35, 1.18), (x + 0.10, z + 0.10), (x + 0.16, z - 0.30)])), c)
    q = np.linspace(0, 1, 14)
    lay(both(LineString(np.column_stack([0.30 + 0.13 * np.sin(q * 5.2), 1.20 - q * 1.02])).buffer(0.032)), '#7fc0d8')
    # 戰袍、靴子、裙甲
    lay(both(circ(0.17, 0.07, 0.10, 0.62)), '#1c1a18')
    lay(Polygon([(-0.17, 1.30), (0.17, 1.30), (0.30, 1.12), (0.25, 0.80), (0.36, 0.20), (0.20, 0.12), (0, 0.20), (-0.20, 0.12), (-0.36, 0.20), (-0.25, 0.80), (-0.30, 1.12)]).buffer(0.02), robe)
    lay(both(Polygon([(0.04, 0.76), (0.27, 0.74), (0.33, 0.28), (0.18, 0.20), (0.06, 0.26)])), trim)
    lay(both(Polygon([(0.07, 0.73), (0.24, 0.71), (0.29, 0.31), (0.18, 0.25), (0.085, 0.30)])), flag)
    for z in (0.40, 0.52, 0.64):
        lay(both(shapely.union_all([circ(x, z, 0.026) for x in (0.11, 0.17, 0.23)])), trim)
    # 手臂、鐧
    lay(LineString([(-0.40, 0.55), (0.34, 1.62)]).buffer(0.018), '#d9b04a')
    lay(both(LineString([(0.24, 1.20), (0.36, 1.00), (0.17, 0.92)]).buffer(0.070)), robe)
    lay(both(LineString([(0.235, 0.955), (0.17, 0.92)]).buffer(0.055)), trim)
    lay(both(circ(0.13, 0.915, 0.045)), face)
    # 胸甲、腰帶
    chest = Polygon([(-0.21, 1.22), (0.21, 1.22), (0.225, 1.0), (0.17, 0.86), (-0.17, 0.86), (-0.225, 1.0)]).buffer(0.012)
    lay(chest, trim), lay(chest.buffer(-0.022), flag)
    for j, z in enumerate((1.17, 1.10, 1.03, 0.96, 0.90)):
        lay(shapely.union_all([scale(Point(x + 0.028 * (j % 2), z).buffer(0.026, 6), 1, 1.15) for x in np.arange(-0.168, 0.15, 0.056)]).intersection(chest.buffer(-0.03)), trim)
    lay(rect(-0.25, 0.775, 0.25, 0.845), trim), lay(circ(0, 0.81, 0.085), flag), lay(circ(0, 0.81, 0.055), trim)
    lay(both(circ(0.265, 1.20, 0.080)), trim), lay(both(circ(0.265, 1.20, 0.052)), flag)
    # 頭
    lay(Polygon([(-0.105, 1.42), (0.105, 1.42), (0.075, 1.24), (0.0, 1.10), (-0.075, 1.24)]).buffer(0.012), beard)
    lay(circ(0, 1.475, 0.115, 1.10), face)
    lay(Polygon([(-0.115, 1.43), (-0.03, 1.415), (0.03, 1.415), (0.115, 1.43), (0.09, 1.33), (0, 1.27), (-0.09, 1.33)]), beard)
    lay(both(Polygon([(0.018, 1.505), (0.095, 1.560), (0.100, 1.530), (0.024, 1.485)])), '#141210')
    lay(both(circ(0.048, 1.475, 0.017)), '#f8f5ec'), lay(both(circ(0.046, 1.473, 0.009)), '#141210')
    lay(circ(0, 1.398, 0.024, 0.5), '#c8281f')
    lay(Polygon([(-0.135, 1.535), (0.135, 1.535), (0.115, 1.625), (0.05, 1.665), (0, 1.80), (-0.05, 1.665), (-0.115, 1.625)]).buffer(0.008), trim)
    lay(circ(0, 1.605, 0.032), flag), lay(both(circ(0.145, 1.56, 0.040)), flag), lay(circ(0, 1.82, 0.042), '#c8281f')
    return join(g)


def temple_door(wide, high, e):
    """廟門的一扇：門軸在原點，往 -e 的方向關著。朝外（-y）畫著門神"""
    x0, x1 = (0.0, -e * wide) if e < 0 else (-e * wide, 0.0)
    x0, x1 = min(x0, x1), max(x0, x1)
    g = [box((x0 + 0.004, -0.06, 0.02), (x1 - 0.004, 0.06, high), 'gloss', coat('#a3231c', 'gloss'), 0.015)]
    f = rect(x0 + 0.04, 0.06, x1 - 0.04, high - 0.04)
    g += [kit.plate(f.difference(f.buffer(-0.035)), y0, y1, 'gloss', coat('#f0b93a', 'gloss')) for y0, y1 in ((-0.068, -0.055), (0.055, 0.068))]
    c = (x0 + x1) / 2
    g.append(door_god(0 if e < 0 else 1).put((c, -0.061, 0.16), 0, 1.06))
    for x in np.linspace(x0 + 0.16, x1 - 0.16, 4):
        for z in np.linspace(0.25, high - 0.25, 8):
            g.append(ball((x, 0.062, z), 0.030, '#f0b93a', 'gloss', 1))
    r = np.linspace(0, 2 * np.pi, 13)
    o = V(-e * (wide - 0.12), -0.10, high * 0.47)
    g += [tube(np.column_stack([0.055 * np.cos(r), 0 * r, 0.055 * np.sin(r) - 0.045]) + o, 0.010, 5, 'gloss', coat('#f0d28a', 'gloss'), caps=None), ball(o + [0, 0.02, 0.015], 0.034, '#f0b93a', 'gloss', 1)]
    return join(g).on_vertices()


def ridge_dragon():
    """屋脊上的剪黏龍：身體一拱一拱的，頭朝 -x，腳下在 z = 0"""
    t = np.linspace(0, 1, 30)
    c = np.column_stack([0.42 + 1.9 * t, 0.05 * np.sin(t * 13), 0.24 + 0.17 * np.sin(t * 11.0 + 1.4) * (1 - 0.3 * t) + 0.24 * smooth(0.75, 1.0, t)])
    r = np.interp(t, (0, 0.08, 0.5, 0.85, 1), (0.085, 0.105, 0.105, 0.06, 0.015))
    g = tube(c, r, 10, 'gloss', coat('#2f9a7c', 'gloss'), caps='gloss')
    out = [g]
    for i in range(2, 28):
        o = c[i] + Z * r[i] * 0.9
        out.append(mesh(np.array([o + V(-0.045, 0, 0), o + V(0.045, 0, 0), o + V(0.05, 0, 0.115), o + V(0, 0.022, 0), o + V(0, -0.022, 0)]), [(0, 3, 2), (3, 1, 2), (1, 4, 2), (4, 0, 2)], 'gloss', 60, coat(('#f0b93a', '#e2462f')[i % 2], 'gloss')))
    h = c[0]
    out += [ball(h + [-0.03, 0, 0.05], 0.125, '#2f9a7c', 'gloss', 2), lathe([(0, -0.02), (0.085, 0.0), (0.075, 0.12), (0.055, 0.20), (0, 0.22)], 9, 'gloss', coat('#2f9a7c', 'gloss'), 60).turn(-np.pi / 2 - 0.25, 1).put(h + V(-0.05, 0, 0.055)), box(h + V(-0.24, -0.045, -0.075), h + V(-0.02, 0.045, -0.045), 'gloss', coat('#c8281f', 'gloss'), 0.01)]
    for s in (-1, 1):
        out += [ball(h + [-0.075, s * 0.075, 0.125], 0.034, '#f8f5ec', 'gloss', 1), ball(h + [-0.098, s * 0.088, 0.130], 0.018, '#141210', 'gloss', 1)]
        out.append(tube(spline([tuple(h + V(0.02, s * 0.05, 0.13)), tuple(h + V(0.12, s * 0.10, 0.26)), tuple(h + V(0.26, s * 0.12, 0.30))], 6), np.linspace(0.022, 0.006, 6), 5, 'gloss', coat('#f0b93a', 'gloss')))
        out.append(tube(spline([tuple(h + V(-0.24, s * 0.04, 0.03)), tuple(h + V(-0.34, s * 0.12, 0.12)), tuple(h + V(-0.42, s * 0.12, 0.02))], 7), np.linspace(0.010, 0.003, 7), 4, 'gloss', coat('#f0b93a', 'gloss')))
        for x in (0.95, 1.65):
            o = V(x, 0, np.interp(x, c[:, 0], c[:, 2]))
            out.append(tube(np.array([o, o + V(0.04, s * 0.13, -0.10), o + V(-0.06, s * 0.17, -o[2] + 0.0)]), [0.045, 0.036, 0.022], 6, 'gloss', coat('#2f9a7c', 'gloss')))
    return join(out).on_vertices()


def dragon_pillar(high=2.5, r=0.17):
    """龍柱：石柱上盤著一條龍"""
    g = [lathe([(0, 0), (r + 0.09, 0), (r + 0.10, 0.12), (r + 0.03, 0.22), (r, 0.26), (r, high - 0.20), (r + 0.05, high - 0.10), (r + 0.06, high), (0, high)], 16, 'stone', V(1.55, 1.55, 1.45), 40)]
    t = np.linspace(0, 1, 46)
    a = -np.pi / 2 + 0.4 + t * 2 * np.pi * 2.1
    c = np.column_stack([np.cos(a) * (r + 0.035), np.sin(a) * (r + 0.035), 0.42 + (high - 0.95) * t])
    rr = np.interp(t, (0, 0.12, 0.8, 1), (0.012, 0.050, 0.060, 0.050))
    g.append(tube(c, rr, 8, 'gloss', coat('#cda04a', 'gloss'), caps='gloss'))
    for i in range(3, 44, 1):
        o = c[i] + unit(c[i] * [1, 1, 0]) * rr[i] * 0.9
        d = unit(c[i + 1] - c[i - 1])
        g.append(mesh(np.array([o - d * 0.03, o + d * 0.03, o + d * 0.035 + unit(c[i] * [1, 1, 0]) * 0.045, o + Z * 0.012, o - Z * 0.012]), [(0, 3, 2), (3, 1, 2), (1, 4, 2), (4, 0, 2)], 'gloss', 60, coat('#8a3a22', 'gloss')))
    h = c[-1] + unit(c[-1] * [1, 1, 0]) * 0.06
    d = unit(c[-1] * [1, 1, 0])
    g += [ball(h + Z * 0.05, 0.088, '#cda04a', 'gloss', 2), rod(h + Z * 0.04, h + d * 0.17 + Z * 0.02, 0.050, '#cda04a', 'gloss', 8)]
    x = np.cross(d, Z)
    for s in (-1, 1):
        g += [ball(h + d * 0.05 + x * s * 0.050 + Z * 0.10, 0.022, '#141210', 'gloss', 1), rod(h + x * s * 0.04 + Z * 0.11, h - d * 0.08 + x * s * 0.09 + Z * 0.24, 0.012, '#f0d28a', 'gloss', 5)]
    rng = np.random.default_rng(3)
    for i in range(16):          # 雲
        q, z = rng.uniform(0, 6.28), rng.uniform(0.35, high - 0.35)
        o = V(np.cos(q) * (r + 0.005), np.sin(q) * (r + 0.005), z)
        w = V(-np.sin(q), np.cos(q), 0)
        g += [ball(o + w * k * 0.045, 0.036 - 0.008 * abs(k), '#efe6cf', 'gloss', 1) for k in (-1, 0, 1)]
    return join(g).on_vertices()


TILES_ = '#d9852e'


def carved(c, w):
    """廟牆下面的石雕：框裡一朵牡丹，兩旁捲草。中心在 x = `c`，半邊寬 `w`"""
    pale, tan = coat('#d8cfba', 'gloss'), coat('#b9ab8c', 'gloss')
    q = rect(c - w, 0.16, c + w, 0.80)
    x, z = np.linspace(c - w, c + w, max(5, int(w * 2 / 0.13)) + 1), np.linspace(0.16, 0.80, 6)
    g = [surface(np.stack([np.stack([x, np.full(len(x), -0.352), np.full(len(x), e)], -1) for e in z]), 'gloss', tint=tan)]
    if g[0].n[:, 1].mean() > 0:
        flip(g[0])
    g.append(kit.plate(q.difference(q.buffer(-0.045, join_style='mitre')), -0.378, -0.33, 'gloss', coat('#f0b93a', 'gloss')))
    for i in range(6):
        a = i * np.pi / 3
        g.append(ball((c + 0.085 * np.cos(a), -0.352, 0.48 + 0.085 * np.sin(a)), 0.062, '#d8cfba', 'gloss', 1))
    g.append(ball((c, -0.366, 0.48), 0.052, '#f0b93a', 'gloss', 1))
    for s in (-1, 1):
        far = w - 0.20
        if far < 0.24:
            continue
        t = np.linspace(0, 1, 13)
        for up in (-1, 1):
            a = t * 4.6
            r = 0.125 * (1 - 0.72 * t)
            o = V(c + s * (0.16 + (far - 0.16) * 0.62), -0.356, 0.48 + up * 0.095)
            g.append(tube(np.column_stack([o[0] + s * (0.02 - np.cos(a) * r), np.full(13, -0.356), o[2] + up * np.sin(a) * r * 0.9]), np.linspace(0.024, 0.014, 13), 5, 'gloss', pale))
        g.append(tube(np.array([(c + s * 0.15, -0.354, 0.48), (c + s * (0.15 + far) / 2, -0.356, 0.46), (c + s * far, -0.354, 0.48)]), np.array([0.026, 0.022, 0.012]), 5, 'gloss', pale))
    return g


def temple_front(segs, wing=(3.5, 5.3), mid=1.15, end=6.7, name='天后宮'):
    """廟的三川殿：三個門、龍柱、彩繪的橫樑、三段燕尾屋頂，屋脊上雙龍搶珠。正面朝 -y，牆厚 0.7，中心在原點。`segs`：牆從哪裡到哪裡"""
    side = []
    gold = coat('#f0b93a', 'gloss')

    def frame(x0, z0, x1, z1, y, color, t=0.05, deep=0.03):
        q = rect(x0, z0, x1, z1)
        return [kit.plate(q, y - 0.012, y + 0.02, 'gloss', coat(color, 'gloss')), kit.plate(q.difference(q.buffer(-t, join_style='mitre')), y - deep, y + 0.02, 'gloss', gold)]
    # 牆：下面石頭、上面紅色，圓窗嵌著竹節
    g = []
    for u0, u1 in segs:
        g += [box((u0, -0.35, -0.4), (u1, 0.35, 0.92), 'stone', V(1.75, 1.68, 1.52), 0.03), box((u0 + 0.01, -0.32, 0.92), (u1 - 0.01, 0.32, 2.45), 'painted', coat('#a8281f'), 0.0)]
        c, w = (u0 + u1) / 2, (u1 - u0) / 2
        side += carved(c, w - 0.12)
        if w > 0.9:
            ring = Point(c, 1.66).buffer(0.56, 2)
            side += [kit.plate(ring, -0.345, -0.30, 'gloss', coat('#23303a', 'gloss')), kit.plate(ring.buffer(0.09, join_style='mitre').difference(ring), -0.385, -0.30, 'stone', V(1.8, 1.75, 1.6))]
            for x in np.linspace(-0.36, 0.36, 5):
                h = np.sqrt(max(0.54**2 - x * x, 0.01)) * 0.96
                side.append(rod((c + x, -0.355, 1.66 - h), (c + x, -0.355, 1.66 + h), 0.042, '#3f9a5a', 'gloss', 8))
                side += [drum((c + x, -0.355, 1.66 + q * h * 0.62 - 0.012), 0.050, 0.024, '#f0b93a', 'gloss', 8) for q in (-1, 0.1, 1)]
        else:
            side += frame(c - w + 0.10, 1.05, c + w - 0.10, 2.30, -0.325, '#1f5f6a')
            side.append(text('風調雨順'[0:2] if c < 0 else '國泰民安'[0:2], 0.34, '#f0d28a', 0.0, 'gloss').put((c, -0.342, 1.68)))
    # 橫樑：一格一格的彩繪
    g.append(box((-end, -0.40, 2.42), (end, 0.40, 3.30), 'gloss', coat('#1f5f6a', 'gloss'), 0.03))
    n = 12
    for i in range(n):
        a, b = -end + 2 * end * i / n + 0.07, -end + 2 * end * (i + 1) / n - 0.07
        side += frame(a, 2.52, b, 2.86, -0.405, ('#c8372b', '#24599a')[i % 2], 0.028)
        c = (a + b) / 2
        q = np.arange(5) * 2 * np.pi / 5
        side += [ball((c + 0.075 * np.cos(e), -0.425, 2.69 + 0.075 * np.sin(e)), 0.044, ('#f7b7cc', '#f6efdc')[i % 2], 'gloss', 0) for e in q] + [ball((c, -0.44, 2.69), 0.038, '#f0b93a', 'gloss', 0)]
        side += [ball((c + s * 0.27, -0.42, 2.69), 0.036, '#3f9a5a', 'gloss', 0) for s in (-1, 1)]
    # 斗拱
    for x in np.arange(-end + 0.25, end, 0.60):
        for k, (d, c) in enumerate(((0.46, '#24599a'), (0.60, '#c8372b'), (0.74, '#2f8a5a'))):
            side.append(box((x - 0.075 - 0.03 * k, -d, 2.96 + 0.115 * k), (x + 0.075 + 0.03 * k, -0.3, 2.96 + 0.115 * k + 0.095), 'gloss', coat(c, 'gloss'), 0.010))
    # 匾額
    side += [box((-1.2, -0.62, 3.33), (1.2, -0.3, 4.30), 'gloss', coat('#a3231c', 'gloss'), 0.02)]
    sign = join([kit.plate(rect(-1.12, -0.37, 1.12, 0.37), -0.02, 0.05, 'gloss', coat('#1f2f5a', 'gloss')), kit.plate(rect(-1.20, -0.45, 1.20, 0.45).difference(rect(-1.12, -0.37, 1.12, 0.37)), -0.07, 0.05, 'gloss', gold), text(name, 0.60, '#ffe2a0', 0.045, 'gloss', 6)])
    for s, word in ((1, '龍門'), (-1, '虎門')):
        side += [q for q in frame(s * (wing[0] + wing[1]) / 2 - 0.52, 2.44, s * (wing[0] + wing[1]) / 2 + 0.52, 2.92, -0.455, '#23345a', 0.045, 0.05)] + [text(word, 0.34, '#ffe2a0', 0.016, 'gloss', 6).put((s * (wing[0] + wing[1]) / 2, -0.500, 2.68))]
    back = join([q.copy() for q in side]).turn(np.pi)
    side.append(sign.turn(0.16, 0).put((0, -0.98, 3.34)))
    g += side + [back]
    # 門框
    for s in (-1, 1):
        for a in (mid, wing[0], wing[1]):
            g.append(box((s * a - 0.07, -0.39, 0.0), (s * a + 0.07, 0.39, 2.44), 'gloss', coat('#8a1f18', 'gloss'), 0.015))
    for a, b in ((-mid, mid), (wing[0], wing[1]), (-wing[1], -wing[0])):
        g.append(box((a, -0.13, 2.305), (b, 0.13, 2.44), 'gloss', coat('#8a1f18', 'gloss'), 0.0))
    # 中間高起來的一段、三段屋頂
    g.append(box((-2.75, -0.36, 3.30), (2.75, 0.36, 4.42), 'gloss', coat('#1f5f6a', 'gloss'), 0.02))
    g += [box((x - 0.05, s * 0.375 - 0.02, 3.34), (x + 0.05, s * 0.375 + 0.02, 4.40), 'gloss', gold, 0.008) for x in (-2.6, -1.9, 1.9, 2.6) for s in (-1, 1)]
    top = town.gable(5.7, 1.1, 4.40, 33, 0.42, 1.05, TILES_, 5, 0.32, up=0.75, fascia='#b5402c')[0]
    g += top
    peak = max(float(q.p[np.abs(q.p[:, 0]) < 0.6, 2].max()) for q in top if (np.abs(q.p[:, 0]) < 0.6).any())
    for s in (-1, 1):
        g += [q.move(s * 4.95, 0, 0) for q in town.gable(3.5, 1.0, 3.34, 33, 0.36, 0.95, TILES_, 7 + s, 0.30, up=0.55, fascia='#b5402c')[0]]
        d = ridge_dragon().scale((1.0, 1.0, 1.0))
        g.append(d.scale((-1, 1, 1)).put((0, 0, peak + 0.02)) if s < 0 else d.put((0, 0, peak + 0.02)))
    g += [ball((0, 0, peak + 0.42), 0.155, '#ff7a2a', 'glow', 2), lathe([(0.20, 0), (0.12, 0.10), (0.05, 0.22), (0, 0.22)], 10, 'gloss', gold, 40).put((0, 0, peak))]
    for i in range(7):
        a = np.pi * (i / 6)
        o = V(np.cos(a) * 0.17, 0, peak + 0.42 + np.sin(a) * 0.17)
        g.append(lathe([(0, 0), (0.035, 0.02), (0.025, 0.09), (0, 0.17)], 6, 'gloss', coat('#f0b93a', 'gloss'), 60).turn(np.pi / 2 - a, 1).put(o))
    return join(g).on_vertices()


def cushion(r=1.02):
    """紅色的拜墊放在石臺上：石臺 2.3 見方、高 0.33，墊子上緣在 z = 0.55"""
    g = [box((-1.13, -1.15, -0.3), (1.13, 1.15, 0.33), 'stone', V(1.75, 1.68, 1.52), 0.04)]
    g.append(lathe([(r * 0.96, 0.33), (r, 0.38), (r, 0.47), (r * 0.94, 0.55), (0, 0.55)], 30, 'cloth', coat('#e0a52e', 'cloth'), 50))
    a = np.linspace(0, 2 * np.pi, 31)
    g += [tube(np.column_stack([np.cos(a) * k, np.sin(a) * k, np.full(31, z)]), 0.026, 5, 'gloss', coat('#a8231c', 'gloss'), caps=None) for k, z in ((r * 1.0, 0.425), (r * 0.80, 0.555))]
    for i in range(8):
        q = i * np.pi / 4
        g.append(lathe([(0, 0), (0.12, 0.004), (0.12, 0.012), (0, 0.016)], 10, 'gloss', coat('#a8231c', 'gloss'), 60).scale((2.0, 0.8, 1)).put((np.cos(q) * r * 0.55, np.sin(q) * r * 0.55, 0.547), q))
    return join(g).on_vertices()


def general(k=0):
    """廟會的大仙尪：0 七爺（又高又瘦、白袍、長舌頭、高帽子）、1 八爺（又矮又胖、黑袍、黑臉）。臉朝 -y，腳底在原點"""
    S = 1.0 if k == 0 else 0.86
    robe, dark, face = (('#f4f1e8', '#8fb0c8', '#fbf4ea'), ('#26262c', '#c8372b', '#3a3032'))[k]
    H = 2.5 if k == 0 else 1.65
    w = 0.44 if k == 0 else 0.56
    prof = [(0, 0.05), (w * 0.95, 0.05), (w * 1.05, 0.12), (w * 0.86, H * 0.45), (w * 0.80, H * 0.70), (w * 0.92, H * 0.88), (w * 0.52, H * 1.0), (0.12, H * 1.02), (0, H * 1.02)]
    a = np.linspace(0, 2 * np.pi, 41)
    ring = lambda r, z: np.column_stack([np.cos(a) * r * (1 + (0.05 * np.cos(a * 10) if z < H * 0.5 else 0)), np.sin(a) * r * 0.82 * (1 + (0.05 * np.cos(a * 10) if z < H * 0.5 else 0)), np.full(41, z)])
    g = surface(np.stack([ring(r, z) for r, z in prof]), 'cloth', tint=coat(robe, 'cloth'))
    if (g.n * (g.p * [1, 1, 0])).sum() < 0:
        flip(g)
    g = [g]
    for z, c, t in ((0.16, dark, 0.05), (H * 0.47, '#f0b93a', 0.035), (H * 0.52, dark, 0.05)):
        r = np.interp(z, [q[1] for q in prof[1:]], [q[0] for q in prof[1:]])
        g.append(tube(ring(r * 1.02, z), t, 6, 'cloth', coat(c, 'cloth'), caps=None))
    g.append(box((-0.13, -w * 0.82 - 0.05, H * 0.16), (0.13, -w * 0.62, H * 0.92), 'cloth', coat(dark, 'cloth'), 0.02))
    # 頭
    c = V(0, -0.04, H + 0.30)
    g += [ball(c, 0.30, face, 'gloss', 3), ball(c + [0, -0.29, -0.03], 0.055, face, 'gloss', 1)]
    for s in (-1, 1):
        g += [ball(c + [s * 0.115, -0.235, 0.055], 0.062, '#f8f5ec', 'gloss', 1), ball(c + [s * 0.112, -0.285, 0.050], 0.030, '#141210', 'gloss', 1), ball(c + [s * 0.30, 0.0, 0.0], 0.07, face, 'gloss', 1)]
        g.append(tube(spline([tuple(c + V(s * 0.04, -0.285, 0.135)), tuple(c + V(s * 0.13, -0.262, 0.175)), tuple(c + V(s * 0.215, -0.20, 0.12))], 6), np.linspace(0.026, 0.012, 6), 5, 'gloss', coat('#c8372b' if k == 0 else '#f0b93a', 'gloss')))
    if k == 0:
        g.append(both_sides(surface(np.array([[c + V(x, -0.285 - 0.03 * t, -0.13 - 0.42 * t) for x in (-0.055, 0.0, 0.055)] for t in np.linspace(0, 1, 5)]), 'gloss', tint=coat('#d8322a', 'gloss')), 0.9, 0.012))
        g.append(lathe([(0.29, 0.10), (0.30, 0.16), (0.22, 0.20), (0.19, 0.90), (0.0, 0.94)], 20, 'gloss', coat('#f4f1e8', 'gloss'), 40).put(c))
        for i, q in enumerate('一見大吉'):
            g.append(text(q, 0.155, '#c8281f', 0.0, 'gloss').put(c + V(0, -0.212 + 0.006 * i, 0.80 - 0.165 * i)))
    else:
        g += [ball(c + [0, -0.262, -0.13], 0.06, '#d8322a', 'gloss', 1), lathe([(0.36, 0.13), (0.37, 0.18), (0.26, 0.22), (0.24, 0.42), (0.0, 0.48)], 20, 'gloss', coat('#26262c', 'gloss'), 40).put(c)]
        g += [ball(c + [np.cos(q) * 0.36, np.sin(q) * 0.36, 0.20], 0.045, '#f0b93a', 'gloss', 1) for q in np.arange(12) * np.pi / 6]
        g.append(text('善惡分明'[:2], 0.17, '#f0d28a', 0.0, 'gloss').put(c + V(0, -0.262, 0.33)))
    # 手：寬寬的袖子，一手扇子、一手令牌
    for s in (-1, 1):
        q = spline([(s * w * 0.72, 0, H * 0.90), (s * (w + 0.26), -0.12, H * 0.66), (s * (w + 0.10), -0.42, H * 0.56)], 9)
        g += [tube(q, np.linspace(0.15, 0.17, 9), 9, 'cloth', coat(robe, 'cloth'), caps='cloth'), tube(q[-2:] + [0, 0, 0], 0.18, 9, 'cloth', coat(dark, 'cloth'), caps='cloth'), ball(q[-1] + [0, -0.06, 0], 0.085, face, 'gloss', 1)]
        h = q[-1] + V(0, -0.08, 0)
        if s > 0:
            leaf = Polygon([(-0.06, 0.12), (0.06, 0.12), (0.24, 0.46), (0.17, 0.66), (0, 0.72), (-0.17, 0.66), (-0.24, 0.46)]).buffer(0.02)
            g += [kit.plate(leaf, -0.012, 0.012, 'gloss', coat('#e8d8a8' if k == 0 else '#c8372b', 'gloss')).put(h), rod(h - Z * 0.14, h + Z * 0.68, 0.014, '#8a5a3c', 'gloss')]
        else:
            g += [kit.plate(rect(-0.11, 0.02, 0.11, 0.62).buffer(-0.03).buffer(0.03), -0.02, 0.02, 'gloss', coat('#c8372b' if k == 0 else '#f0d28a', 'gloss')).put(h)]
            g += [text(q_, 0.17, '#ffe2a0' if k == 0 else '#8a1f18', 0.0, 'gloss').put(h + V(0, -0.024, 0.44 - 0.2 * i)) for i, q_ in enumerate('平安' if k == 0 else '添福')]
    return join(g).scale(S).on_vertices()


def censer(s=1.0):
    """天公爐：三隻腳的大香爐，插滿了香，上面一座小亭子"""
    g = [lathe([(0, 0.34), (0.42, 0.36), (0.60, 0.52), (0.64, 0.74), (0.56, 0.90), (0.60, 0.98), (0.66, 1.02), (0.66, 1.08), (0.54, 1.08), (0.52, 1.00), (0, 1.00)], 24, 'gloss', coat('#c9953a', 'gloss'), 45)]
    for a in np.arange(3) * 2 * np.pi / 3 + np.pi / 2:
        d = V(np.cos(a), np.sin(a), 0)
        g += [tube(np.array([d * 0.42 + Z * 0.48, d * 0.56 + Z * 0.28, d * 0.50 + Z * 0.0]), [0.13, 0.10, 0.075], 9, 'gloss', coat('#c9953a', 'gloss')), ball(d * 0.52 + Z * 0.05, 0.10, '#c9953a', 'gloss', 1)]
    for s_ in (-1, 1):
        g.append(tube(spline([(s_ * 0.58, 0, 0.80), (s_ * 0.86, 0, 0.92), (s_ * 0.80, 0, 1.22), (s_ * 0.62, 0, 1.12)], 11), 0.045, 7, 'gloss', coat('#c9953a', 'gloss')))
    rng = np.random.default_rng(9)
    for i in range(26):
        a, r = rng.uniform(0, 6.28), 0.42 * np.sqrt(rng.random())
        o, t = V(np.cos(a) * r, np.sin(a) * r, 0.98), rng.normal(0, 0.05, 2)
        g += [rod(o, o + V(*t, 0.42), 0.009, '#b8322a', 'gloss', 4), ball(o + V(*t, 0.42), 0.014, '#ff8a3a', 'glow', 0)]
    g.append(text('天公爐', 0.17, '#5a2a12', 0.012, 'gloss').put((0, -0.645, 0.72)))
    return join(g).scale(s).on_vertices()


def stone_light():
    """廟裡的石燈：八角的柱子，上面一盞燈。高 1.62，柱子半徑 0.24"""
    st = V(1.75, 1.68, 1.52)
    g = [lathe([(0, -0.1), (0.25, -0.1), (0.25, 0.10), (0.17, 0.18), (0.13, 0.30), (0.13, 0.86), (0.20, 0.95), (0.24, 1.0), (0.24, 1.05), (0, 1.05)], 8, 'stone', st, 25)]
    g += [lathe([(0.155, 1.05), (0.155, 1.33)], 8, 'glow', hexa('#ffb65a') * 1.5, 20), lathe([(0, 1.33), (0.32, 1.33), (0.30, 1.38), (0.16, 1.50), (0.06, 1.54), (0.07, 1.60), (0, 1.66)], 8, 'stone', st, 25)]
    g += [rod((np.cos(a) * 0.165, np.sin(a) * 0.165, 1.05), (np.cos(a) * 0.165, np.sin(a) * 0.165, 1.33), 0.020, '#cfc6b2', 'clay', 4) for a in np.arange(8) * np.pi / 4]
    return join(g).on_vertices()


def wing(long, D=2.0, H=1.75, doors=3):
    """護龍：廟兩旁長長的廂房。紅磚牆、橘色的瓦，正面朝 -y"""
    g = [box((-long / 2, -D / 2, -0.8), (long / 2, D / 2, H), 'brick', V(1.35, 1.2, 1.12), 0.0)]
    g += [box((-long / 2 - 0.03, -D / 2 - 0.03, z0), (long / 2 + 0.03, D / 2 + 0.03, z1), 'plaster', coat('#efe6d2', 'plaster'), 0.0) for z0, z1 in ((H - 0.16, H), (0.0, 0.10))]
    for i in range(doors):
        x = -long / 2 + long * (i + 0.5) / doors
        g += [box((x - 0.40, -D / 2 - 0.03, 0.0), (x + 0.40, -D / 2 + 0.02, 1.36), 'gloss', coat('#2f7f6a', 'gloss'), 0.01), box((x - 0.33, -D / 2 - 0.045, 0.06), (x - 0.01, -D / 2, 1.28), 'gloss', coat('#a3231c', 'gloss'), 0.006), box((x + 0.01, -D / 2 - 0.045, 0.06), (x + 0.33, -D / 2, 1.28), 'gloss', coat('#a3231c', 'gloss'), 0.006)]
        for s in (-1, 1):
            c = x + s * min(long / doors * 0.34, 1.05)
            q = Point(c, 0.86).buffer(0.27, 2)
            g += [kit.plate(q, -D / 2 - 0.012, -D / 2, 'gloss', coat('#23303a', 'gloss')), kit.plate(q.buffer(0.05, join_style='mitre').difference(q), -D / 2 - 0.03, -D / 2, 'plaster', coat('#efe6d2', 'plaster'))]
            g += [rod((c + e, -D / 2 - 0.018, 0.64), (c + e, -D / 2 - 0.018, 1.08), 0.020, '#3f9a5a', 'gloss', 5) for e in (-0.13, 0, 0.13)]
    roof, wall_ = town.gable(long, D, H, 30, 0.22, 0.42, TILES_, 3, 0.20, up=0.40, fascia='#b5402c', coarse=True)
    g += roof
    y = np.linspace(-D / 2, D / 2, 9)
    tri = Polygon([(-D / 2, H - 0.02), *zip(y, H + wall_(y)), (D / 2, H - 0.02)])
    g += [kit.plate(tri, x - 0.02, x + 0.02, 'brick', V(1.35, 1.2, 1.12)).turn(np.pi / 2).put((0, 0, 0)) for x in (-long / 2 + 0.03, long / 2 - 0.03)]
    return join(g).on_vertices()


# ── 會浮上來的荷葉 ──
def lily(r=1.25, k=0):
    """一大片荷葉：上面在 z = 0，邊緣翹起來，葉脈從中間散出去；底下一截莖"""
    n = 40
    a = np.linspace(0.10, 2 * np.pi - 0.10, n + 1)
    q = np.array([0.0, 0.16, 0.45, 0.74, 0.93, 1.0]) * r
    z = np.array([-0.035, -0.018, 0.0, 0.004, 0.022, 0.085])
    ripple = 0.018 * np.sin(a * 7 + k)
    p = np.stack([np.column_stack([np.cos(a) * e * (1 + 0.02 * np.sin(a * 5 + k)), np.sin(a) * e * (1 + 0.02 * np.sin(a * 5 + k)), h + ripple * (e / r) ** 3]) for e, h in zip(q, z)])
    base = coat(('#5f9f3f', '#6cab42', '#539440')[k % 3], 'gloss')
    g = surface(p, 'gloss', tint=base)
    if g.n[:, 2].mean() < 0:
        flip(g)
    # 葉脈淡一點、中間亮一點、邊緣深一點
    rr, ang = np.hypot(g.p[:, 0], g.p[:, 1]) / r, np.arctan2(g.p[:, 1], g.p[:, 0]) % (2 * np.pi)
    vein = smooth(0.80, 1.0, np.cos((ang - 0.10) / (2 * np.pi - 0.2) * 2 * np.pi * 10))
    g.tint = np.tile(base, (len(g.p), 1)) * (1.02 + 0.30 * vein * (1 - rr * 0.6) - 0.22 * smooth(0.80, 1.0, rr) + 0.25 * smooth(0.18, 0.0, rr))[:, None]
    low = g.copy()
    flip(low)
    low.p = low.p - Z * 0.012
    low.tint = low.tint * V(0.95, 0.62, 0.60)
    out = [g, low, tube(np.array([(0, 0, -0.03), (0.03, 0.02, -0.55)]), 0.05, 7, 'gloss', coat('#7f9a50', 'gloss'), caps=None), lathe([(0.0, -0.02), (0.10, -0.02), (0.08, 0.0), (0, 0.004)], 12, 'gloss', coat('#dfe08a', 'gloss'), 60)]
    if k % 5 == 3:          # 有的葉子上停著一隻青蛙
        c = V(r * 0.55 * np.cos(k), r * 0.55 * np.sin(k), 0.0)
        out += [ball(c + [0, 0, 0.055], 0.075, '#5f9f3a', 'gloss', 2), ball(c + [0.055, 0, 0.09], 0.052, '#6fae44', 'gloss', 1)]
        for s in (-1, 1):
            out += [ball(c + [0.070, s * 0.035, 0.135], 0.022, '#f6cf33', 'gloss', 1), ball(c + [0.084, s * 0.040, 0.138], 0.012, '#161412', 'gloss', 0), ball(c + [-0.03, s * 0.075, 0.030], 0.040, '#5f9f3a', 'gloss', 1), ball(c + [0.06, s * 0.065, 0.012], 0.022, '#6fae44', 'gloss', 0)]
    return join(out).on_vertices()


def lotus(r=0.62, k=0):
    """一朵大蓮花：三圈花瓣、中間黃綠色的蓮蓬。底在 z = 0"""
    c = ('#f7b7cc', '#fbdfe6', '#f39ab8')[k % 3]
    out = [lathe([(r * 0.86, -0.7), (r * 0.80, -0.05), (r * 0.62, 0.05), (0, 0.06)], 16, 'leaf', hexa('#6f9f44') * 1.3, 40)]
    for ring, (n, lean, long, wide, z) in enumerate(((10, 1.02, 0.98, 0.42, 0.05), (9, 0.66, 0.94, 0.38, 0.09), (7, 0.30, 0.80, 0.32, 0.12))):
        for i in range(n):
            a = 2 * np.pi * (i + 0.5 * (ring % 2)) / n + 0.1 * k
            t = np.linspace(0, 1, 7)
            bend = lean * (0.45 + 0.75 * t)
            far = np.r_[0, np.cumsum(np.sin((bend[1:] + bend[:-1]) / 2) * np.diff(t))] * long * r * 1.45
            up = np.r_[0, np.cumsum(np.cos((bend[1:] + bend[:-1]) / 2) * np.diff(t))] * long * r * 1.45
            w = wide * r * np.array([0.35, 0.72, 0.95, 1.0, 0.82, 0.46, 0.03])
            d, s = V(np.cos(a), np.sin(a), 0), V(-np.sin(a), np.cos(a), 0)
            mid = d * (0.10 * r + far)[:, None] + Z * (z + up)[:, None]
            n_ = unit(np.cross(s, np.gradient(mid, axis=0)))
            u = np.linspace(-1, 1, 5)
            p = mid[:, None] + s * (w[:, None] * u)[..., None] - n_[:, None] * (w[:, None] * u**2 * 0.35)[..., None]
            g = surface(p, 'gloss', tint=coat(c, 'gloss'))
            g.tint = np.repeat(coat('#fff4ee', 'gloss')[None] * (1 - t[:, None] ** 0.8) + coat(c, 'gloss')[None] * t[:, None] ** 0.8, 5, 0)
            out.append(both_sides(g, 0.86, 0.006))
    out += [lathe([(0, 0.08), (0.12 * r, 0.10), (0.24 * r, 0.40 * r), (0.26 * r, 0.46 * r), (0, 0.47 * r)], 14, 'gloss', coat('#d8d24a', 'gloss'), 40)]
    out += [ball((np.cos(q) * 0.15 * r * (i > 0), np.sin(q) * 0.15 * r * (i > 0), 0.475 * r), 0.035 * r, '#7f8f2a', 'gloss', 1) for i, q in enumerate(np.r_[0, np.arange(6) * np.pi / 3])]
    for q in np.arange(22) * 2 * np.pi / 22:
        d = V(np.cos(q), np.sin(q), 0)
        out.append(rod(d * 0.20 * r + Z * 0.12, d * 0.40 * r + Z * 0.42 * r, 0.012 * r, '#f0c23a', 'gloss', 4))
    return join(out).on_vertices()


# ── 雪隧口的柵欄 ──
def limit(word, low=False):
    """速限標誌：紅圈是最高、藍底是最低。圓心在原點、朝 -y"""
    disc = lambda r, d, c: kit.plate(Point(0, 0).buffer(r, 24), -d, 0.0, 'gloss', coat(c, 'gloss'))
    g = [disc(0.36, 0.022, '#d9dde0')]
    g += [disc(0.35, 0.026, '#1f5fb0'), text(word, 0.40, '#ffffff', 0.0, 'gloss', 6).put((0, -0.030, 0))] if low else [disc(0.35, 0.026, '#d0261e'), disc(0.265, 0.030, '#fbf8ef'), text(word, 0.36, '#1c1a18', 0.0, 'gloss', 6).put((0, -0.034, 0))]
    return join(g)


def limits():
    """區間測速的牌子：最高 99、最低 70，一根桿子上下兩面"""
    return join([rod((0, 0.035, -0.4), (0, 0.035, 2.35), 0.035, '#b9bec2', 'gloss', 10), limit('99').put((0, 0, 1.98)), limit('70', True).put((0, 0, 1.22)),
                 box((-0.52, -0.022, 0.52), (0.52, 0.012, 0.80), 'gloss', coat('#1f7a4d', 'gloss'), 0.01), text('區間測速', 0.20, '#ffffff', 0.0, 'gloss').put((0, -0.026, 0.66))]).on_vertices()


def gantry(half=2.35, high=3.35):
    """跨在路上的測速門架：LED 看板、兩台相機、兩顆警示燈。朝 -y（駕駛看到的這一面），底在 z = 0。LED 的面在 y = -0.26、z = 2.46～3.10"""
    st = coat('#b9bec2', 'gloss')
    g = []
    for s in (-1, 1):
        g += [box((s * half - 0.09, -0.09, -0.4), (s * half + 0.09, 0.09, high), 'gloss', st, 0.02), box((s * half - 0.20, -0.20, -0.4), (s * half + 0.20, 0.20, 0.10), 'clay', coat('#c9c6bd', 'clay'), 0.03)]
        g += [box((s * half - 0.10, -0.10, z), (s * half + 0.10, 0.10, z + 0.20), 'gloss', coat(('#f3b62b', '#2b2e33')[i % 2], 'gloss'), 0.01) for i, z in enumerate(np.arange(0.12, 1.2, 0.20))]
    for z in (high - 0.10, 2.36):
        g.append(box((-half, -0.05, z - 0.05), (half, 0.05, z + 0.05), 'gloss', st, 0.01))
    n = 9
    for i in range(n):          # 桁架
        x0, x1 = -half + 2 * half * i / n, -half + 2 * half * (i + 1) / n
        g.append(rod((x0, 0.0, 2.38 if i % 2 else high - 0.12), (x1, 0.0, high - 0.12 if i % 2 else 2.38), 0.022, '#b9bec2', 'gloss', 6))
    g += [box((-1.36, -0.24, 2.38), (1.36, -0.06, 3.18), 'gloss', coat('#1b1d20', 'gloss'), 0.03), box((-1.28, -0.25, 2.46), (1.28, -0.22, 3.10), 'gloss', coat('#0c0d0e', 'gloss'), 0.005)]
    g.append(box((-1.36, -0.40, 3.17), (1.36, -0.06, 3.21), 'gloss', coat('#1b1d20', 'gloss'), 0.008))
    for s in (-1, 1):          # 相機和閃光燈
        x = s * 1.78
        g += [box((x - 0.17, -0.34, 2.52), (x + 0.17, 0.02, 2.86), 'gloss', coat('#f2eee4', 'gloss'), 0.03), rod((x, -0.33, 2.69), (x, -0.42, 2.68), 0.095, '#23262a', 'gloss', 16), rod((x, -0.415, 2.68), (x, -0.43, 2.68), 0.070, '#4a6f8a', 'gloss', 16), box((x - 0.15, -0.36, 2.90), (x + 0.15, -0.05, 3.02), 'gloss', coat('#fbfbf6', 'gloss'), 0.02), box((x - 0.19, -0.40, 2.86), (x + 0.19, 0.02, 2.885), 'gloss', coat('#f2eee4', 'gloss'), 0.006)]
        g += [drum((s * 1.0, 0, high - 0.05), 0.085, 0.05, '#2b2e33', 'gloss', 14), ball((s * 1.0, 0, high + 0.03), 0.080, '#f0a02a', 'glow', 2)]
    return join(g).on_vertices()


def police(lamp=True):
    """躲在看板後面抓超速的警車，車頭朝 +x"""
    g = [car('#f4f3ee', None), box((-0.62, -0.362, 0.205), (0.60, 0.362, 0.275), 'gloss', coat('#1f4fa0', 'gloss'), 0.012)]
    g += [box((-0.04, -0.20, 0.605), (0.08, 0.20, 0.632), 'gloss', coat('#2b2e33', 'gloss'), 0.008)]
    g += [box((-0.03, min(s * 0.02, s * 0.19), 0.632), (0.07, max(s * 0.02, s * 0.19), 0.690), 'glow', hexa(c) * 1.6, 0.012) for s, c in ((-1, '#ff3a2a'), (1, '#3a7aff'))]
    for s in (-1, 1):
        g.append(text('警察', 0.13, '#1f4fa0', 0.0, 'gloss').turn(0 if s < 0 else np.pi).put((-0.02, s * 0.366, 0.335)))
    return join(g).on_vertices()


def officer():
    """拿著測速槍的警察：站著、臉朝 -y，高 1.05"""
    navy, skin = '#22406e', '#f0c6a0'
    g = []
    for s in (-1, 1):
        g += [tube(np.array([(s * 0.075, 0, 0.04), (s * 0.08, 0, 0.26), (s * 0.07, 0, 0.44)]), [0.060, 0.062, 0.075], 9, 'cloth', coat(navy, 'cloth')), box((s * 0.075 - 0.05, -0.12, -0.02), (s * 0.075 + 0.05, 0.06, 0.06), 'gloss', coat('#1c1a18', 'gloss'), 0.02)]
    g += [tube(np.array([(0, 0, 0.40), (0, 0, 0.56), (0, 0, 0.72), (0, 0, 0.77)]), [0.135, 0.145, 0.140, 0.07], 14, 'cloth', coat('#5f9fd0', 'cloth'), caps='cloth'), tube(np.array([(0, 0, 0.41), (0, 0, 0.455)]), 0.148, 14, 'gloss', coat('#1c1a18', 'gloss'), caps='gloss'), box((-0.13, -0.155, 0.50), (0.13, -0.13, 0.60), 'gloss', coat('#d8f04a', 'gloss'), 0.01)]
    g += [ball((0, 0, 0.88), 0.125, skin, 'gloss', 3), lathe([(0.150, 0.93), (0.155, 0.96), (0.175, 1.03), (0.12, 1.06), (0, 1.07)], 18, 'gloss', coat(navy, 'gloss'), 40), box((-0.10, -0.215, 0.925), (0.10, -0.10, 0.945), 'gloss', coat('#1c1a18', 'gloss'), 0.01), ball((0, -0.158, 0.99), 0.022, '#f0c23a', 'gloss', 1)]
    g += [ball((s * 0.045, -0.113, 0.885), 0.016, '#1c1a18', 'gloss', 1) for s in (-1, 1)]
    for s, e in ((1, (0.10, -0.33, 0.70)), (-1, (-0.02, -0.30, 0.64))):
        g += [tube(spline([(s * 0.15, 0, 0.70), (s * 0.20, -0.14, 0.60), e], 7), 0.043, 8, 'cloth', coat('#5f9fd0', 'cloth')), ball(e, 0.045, skin, 'gloss', 1)]
    g += [box((0.055, -0.46, 0.70), (0.145, -0.24, 0.79), 'gloss', coat('#2b2e33', 'gloss'), 0.02), rod((0.10, -0.45, 0.745), (0.10, -0.52, 0.745), 0.048, '#4a4f55', 'gloss', 12), box((0.08, -0.33, 0.62), (0.12, -0.28, 0.72), 'gloss', coat('#2b2e33', 'gloss'), 0.008)]
    return join(g).on_vertices()


def boom_box():
    """升降柵欄的機箱：黃黑相間，轉軸在 z = 0.49"""
    g = [box((-0.22, -0.55, -0.4), (0.22, -0.08, 0.92), 'gloss', coat('#f3b62b', 'gloss'), 0.03), box((-0.24, -0.57, 0.90), (0.24, -0.06, 0.97), 'gloss', coat('#2b2e33', 'gloss'), 0.015), rod((0, -0.12, 0.49), (0, 0.05, 0.49), 0.085, '#2b2e33', 'gloss', 14)]
    for i in range(4):
        q = Polygon([(-0.55, 0.08 + 0.20 * i), (-0.08, 0.22 + 0.20 * i), (-0.08, 0.32 + 0.20 * i), (-0.55, 0.18 + 0.20 * i)])
        g += [kit.plate(q, x - 0.004, x + 0.004, 'gloss', coat('#2b2e33', 'gloss')).turn(np.pi / 2) for x in (-0.224, 0.224)]
    return join(g).on_vertices()


def tetrapod(r=0.45, seed=0):
    """消波塊：四隻腳的水泥塊，丟在海邊"""
    d = np.array([(0, 0, 1), (0.943, 0, -0.333), (-0.471, 0.816, -0.333), (-0.471, -0.816, -0.333)])
    a = kit.rot(seed * 1.7) @ kit.rot(seed * 2.3 + 0.4, 0) if seed % 2 else np.eye(3)
    g = [tube(np.array([V(0, 0, 0), k * r * 0.55, k * r]), [r * 0.40, r * 0.33, r * 0.24], 9, 'clay', coat('#b4b2aa', 'clay') * (0.9 + 0.05 * (seed % 4)), caps='clay') for k in d @ a.T]
    return join(g).put((0, 0, r * 0.4)).on_vertices()


def boom(long):
    """紅白相間的升降柵欄：轉軸在原點，往 +y 伸出去"""
    out = []
    n = max(6, int(round(long / 0.55)))
    for i in range(n):
        out.append(box((-0.05, long * i / n, 0.42), (0.05, long * (i + 1) / n, 0.56), 'painted', tint=hexa('#d8342c' if i % 2 else '#f4f2ea')))
    return join(out).on_vertices()
