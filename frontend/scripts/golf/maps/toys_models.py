"""玩具房的東西：房間（地板、牆、窗、床、書桌、書架）和玩具（積木、書、小火車、賽車、木琴、唱片機、彈珠台、手足球、火箭、泰迪熊）。

一公尺大概是真的 6 公分：球是一顆彈珠，鉛筆有三公尺長，房間有八十公尺寬。
"""
import numpy as np
import shapely
from shapely.geometry import Point, Polygon, box as rect

import kit
import rig
from kit import Part, V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from sculpt import ball, blend, block, carve, chain, cut, dye, patch, split, weld

Z = V(0, 0, 1)
RED, CORAL, MUSTARD, SKY, TEAL, GREEN, CREAM, NAVY, PLUM = '#c5392a', '#e8764f', '#eaa928', '#5b9dc6', '#25807d', '#79a146', '#f4ead5', '#294262', '#7d4a6b'
BRIGHT = (RED, MUSTARD, TEAL, SKY, CORAL, GREEN)
BEECH, OAK, WALNUT, PAPER = '#e2bd8b', '#c08d58', '#6d432b', '#f3ead3'
# 每一種貼圖的平均顏色：除掉它，畫出來才會是想要的顏色
AVG = dict(painted=V(.877, .848, .785), gloss=V(.878, .851, .814), clay=V(.656, .617, .575), cloth=V(.615, .578, .533), plaster=V(.747, .638, .459), wood=V(.515, .229, .078), leaf=V(.503, .521, .458), brick=V(.302, .098, .059))


def coat(color, layer='painted', k=1.0):
    """想要的顏色 → 這種貼圖要乘上多少"""
    return np.clip(hexa(color) / AVG[layer] * k, 0, 3)


def slab(lo, hi, color, layer='painted', bevel=0.04, seed=0, grain=0, **k):
    """一塊木頭或塑膠"""
    return box(lo, hi, layer, coat(color, layer), bevel, seed=seed, grain=grain, **k)


def two_sides(part, dark=0.8, thick=0.02):
    a, b = part.copy(), part.copy()
    a.p, b.p = a.p + a.n * thick / 2, b.p - b.n * thick / 2
    b.f, b.n, b.tint = b.f[:, ::-1], -b.n, b.tint * dark
    return join([a, b])


def upward(part):
    if part.n[:, 2].mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    return part


def lay(shape, zf, color, lift=0.012, layer='painted', grid=1.0):
    """一片圖案貼在地面上（地面可以有高低）：`zf` 是高度，或 (x, y) 的函數"""
    out = []
    for q in getattr(shape, 'geoms', [shape]):
        if q.is_empty or q.area < 1e-4:
            continue
        if not callable(zf):
            g = kit.plate(q, 0, 0.1, layer, coat(color, layer))
            g.only(g.n[g.f].mean(1)[:, 1] < -0.5)
            out.append(g.turn(-np.pi / 2, 0).move(0, 0, float(zf) + lift))
            continue
        p, f, _ = rig.sheet(q, 0.0, grid, (min(0.2, grid * 0.3),), exact=True)
        p = np.column_stack([p[:, 0], p[:, 1], zf(p[:, 0], p[:, 1]) + lift])
        out.append(upward(Part(p, f, None, p[:, :2] / kit.REPEAT[layer], layer, coat(color, layer))))
    out = join(out)
    out.film[:] = 1
    return out


def star(r, n=5, k=0.48, turn=0.0):
    a = np.arange(2 * n) * np.pi / n + np.pi / 2 + turn
    q = np.where(np.arange(2 * n) % 2 == 0, r, r * k)
    return Polygon(np.column_stack([np.cos(a) * q, np.sin(a) * q]))


def cloud(s=1.0):
    return shapely.unary_union([Point(-0.9 * s, 0).buffer(0.55 * s, 8), Point(0, 0.35 * s).buffer(0.85 * s, 8), Point(0.95 * s, 0.02).buffer(0.6 * s, 8), rect(-0.95 * s, -0.52 * s, 1.0 * s, 0.1 * s)])


def flat_on(part, dense=1.0):
    """躺在地上的東西：光照貼圖從上面投影"""
    return part.project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=dense, fat=0.05)


def six(part, dense=0.4):
    """方塊一樣的大東西：六個方向各一張光照貼圖，大片的面明暗才乾淨"""
    g = part.p[part.f]
    n = unit(np.cross(g[:, 1] - g[:, 0], g[:, 2] - g[:, 0]))
    side = np.abs(n).argmax(1)
    out = []
    for a in range(3):
        x, y = [np.eye(3)[i] for i in range(3) if i != a]
        for s in (1, -1):
            sel = (side == a) & (n[:, a] * s > 0)
            if sel.any():
                ex, ey = (x, y) if np.cross(x, y)[a] * s > 0 else (y, x)
                out.append(part.copy().only(sel).project((0, 0, 0), ex, ey, dense=dense))
    return join(out)


# ── 房間 ──
ROOM = (-36.0, -40.0, 36.0, 40.0)
HIGH = 40.0
WAINS = 13.0
SUN = unit(V(-0.72, -0.30, 0.62))
WINDOWS = ((-23.0, -7.0), (3.0, 19.0))         # 西牆的兩扇窗：y 從哪到哪
SOUTH = (-20.0, -4.0)                          # 南牆的窗：x 從哪到哪
DOOR = (13.0, 28.0, 32.0)                      # 北牆的門：x 從哪到哪、多高
SILL, HEAD = 13.6, 35.0
BED = (-26.0, 6.0, 24.0, 39.4, 7.2)             # x0, x1, y0, y1, 床面多高
DESK = (-35.6, -23.6, -26.0, -2.0, 11.5)
SHELF = (27.2, 35.0, -14.0, 14.0, 22.0, (0.9, 6.4, 11.6, 16.8))
RUG = (-4.0, 0.6, 14.5)


def floor(seed=0):
    """一條一條的木地板，順著 x；接縫錯開"""
    x0, y0, x1, y1 = ROOM
    rng = np.random.default_rng(seed)
    wide, out = 2.0, []
    for i, y in enumerate(np.arange(y0, y1 - 0.01, wide)):
        x = x0 - rng.uniform(0, 14)
        while x < x1:
            e = x + rng.uniform(13, 22)
            a, b = max(x, x0), min(e, x1)
            if b - a > 0.3:
                n = max(1, int((b - a) / 5))
                xs, ys = np.linspace(a + 0.02, b - 0.02, n + 1), np.array([y + 0.02, y + wide - 0.02])
                g = np.stack([*np.meshgrid(xs, ys, indexing='ij'), np.zeros((n + 1, 2))], -1)
                off = rng.random(2) * 9
                s = upward(surface(g, 'wood', np.stack([g[..., 0] / 7.5 + off[0], g[..., 1] / 3.6 + off[1]], -1).reshape(-1, 2), kit.wood_tint(rng, 1, V(1.18, 1.42, 1.65), 0.075)[0]))
                out.append(s)
            x = e
    g = join(out)
    # 縫：底下一片深色
    gap = upward(surface(np.array([[(x0, y0, -0.03), (x0, y1, -0.03)], [(x1, y0, -0.03), (x1, y1, -0.03)]], float), 'wood', tint=V(0.25, 0.22, 0.2)))
    return [g.project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=0.5), gap.on_vertices()]


def wall(a, b, seed=0, holes=(), door=None):
    """一面牆，從 a 走到 b，房間在右手邊…畫的時候朝 -y。上面壁紙、下面白色木牆板。`holes`：窗戶 (從哪, 到哪)；`door`：門"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    long = float(np.linalg.norm(b - a))
    rng = np.random.default_rng(seed)
    gone = shapely.unary_union([rect(p, SILL, q, HEAD) for p, q in holes] + ([rect(door[0], -1, door[1], door[2])] if door else [Point(-99, -99).buffer(1)]))
    paper = rect(0, WAINS, long, HIGH).difference(gone)
    g = kit.plate(paper, 0, 0.5, 'cloth', coat('#c3dad4', 'cloth'), scale=4.5)
    g.only(g.n[g.f].mean(1)[:, 1] < -0.5)
    out = [g.project((0, 0, 0), (1, 0, 0), (0, 0, 1), dense=0.2)]
    back = kit.plate(rect(0, 0, long, WAINS).difference(gone), -0.02, 0.5, 'painted', coat('#8f8a7c'))
    out.append(back.only(back.n[back.f].mean(1)[:, 1] < -0.5).on_vertices())
    # 壁紙的圖案：雲和星星交錯
    tiny = []
    for i, x in enumerate(np.arange(2.6, long - 1.5, 4.6)):
        for j, z in enumerate(np.arange(WAINS + 3.0, HIGH - 2.5, 4.4)):
            at = Point(x, z + (i % 2) * 2.2)
            if gone.distance(at) < 1.6 or z + (i % 2) * 2.2 > HIGH - 2.6:
                continue
            k = (i + 2 * j) % 4
            s = cloud(0.62) if k in (0, 2) else star(0.55, turn=rng.uniform(-0.3, 0.3))
            s = shapely.affinity.translate(s, at.x, at.y)
            q = kit.plate(s, -0.05, 0.0, 'gloss', coat({0: '#e6efe9', 2: '#e6efe9', 1: '#efcf7f', 3: '#e2b7a0'}[k], 'gloss'))
            tiny.append(q.only(q.n[q.f].mean(1)[:, 1] < -0.5))
    if tiny:
        out.append(join(tiny).project((0, 0, 0), (1, 0, 0), (0, 0, 1), dense=0.2))
    # 木牆板
    rows = []
    white = coat('#f2eee3')
    n = int(round(long / 1.75))
    for i in range(n):
        x0, x1 = long * i / n, long * (i + 1) / n
        if door and x1 > door[0] - 0.8 and x0 < door[1] + 0.8:
            continue
        rows.append(kit.corners((x0 + 0.03, -0.30, 1.8), (x1 - 0.03, 0, WAINS - 0.7)))
    boards = kit.blocks(np.array(rows), 0.10, 'painted', white * rng.uniform(0.94, 1.03, (len(rows), 1)), 2, seed=seed, repeat=6.0, skip=(3, 4, 5))
    spans = [(0, long)] if not door else [(0, door[0] - 0.8), (door[1] + 0.8, long)]
    for p, q in spans:
        if q - p > 0.5:
            boards = join([boards, box((p, -0.55, 0), (q, 0, 1.75), 'painted', white * 0.97, 0.12, skip=(3, 4)), box((p, -0.62, WAINS - 0.75), (q, 0, WAINS - 0.1), 'painted', white, 0.12, skip=(3,)), box((p, -0.85, WAINS - 0.12), (q, 0, WAINS + 0.22), 'painted', white, 0.10, skip=(3,))])
    out.append(kit.finer(boards, 6.0).project((0, 0, 0), (1, 0, 0), (0, 0, 1), dense=0.34, fat=0.5))
    # 天花板的線板
    out.append(box((0, -1.1, HIGH - 1.0), (long, 0, HIGH), 'painted', white, 0.3, skip=(3, 5)).project((0, 0, 0), (1, 0, 0), (0, 0, 1), dense=0.12, fat=0.6))
    d = (b - a) / long
    return [q.put((a[0], a[1], 0), np.arctan2(d[1], d[0])) for q in out]


def window(wide=16.0, seed=0, low=3.85):
    """窗框、窗台、窗簾：中心在 x=0、朝 -y；牆的內側在 y=0。`low`：窗簾垂到多高"""
    white = '#f6f3ea'
    h, a = HEAD - SILL, wide / 2
    g = []
    for x in (-a, a):
        g.append(slab((x - 0.55, -0.35, SILL - 0.4), (x + 0.55, 2.4, HEAD + 0.4), white, bevel=0.10))
    g += [slab((-a - 0.9, -0.55, HEAD - 0.2), (a + 0.9, 2.4, HEAD + 1.2), white, bevel=0.14), slab((-a - 1.4, -1.9, SILL - 0.75), (a + 1.4, 2.4, SILL + 0.05), white, bevel=0.18), slab((-a - 0.9, -0.6, SILL - 1.9), (a + 0.9, 0, SILL - 0.7), white, bevel=0.12)]
    for x in (-a / 3 * 1.0, a / 3 * 1.0):
        g.append(slab((x - 0.17, 1.0, SILL), (x + 0.17, 1.5, HEAD), white, bevel=0.05))
    g.append(slab((-a, 0.9, SILL + h * 0.62 - 0.35), (a, 1.6, SILL + h * 0.62 + 0.35), white, bevel=0.08))
    for z in (SILL + h * 0.31, SILL + h * 0.81):
        g.append(slab((-a, 1.05, z - 0.15), (a, 1.45, z + 0.15), white, bevel=0.05))
    # 窗簾桿
    rod, out = HEAD + 2.0, -2.55             # 掛得比窗台外面一點，窗台才不會穿過窗簾
    g += [tube(np.array([(-a - 4.1, out, rod), (a + 4.1, out, rod)]), 0.22, 12, 'wood', coat(OAK, 'wood'), caps='wood')]
    for s in (-1, 1):
        g.append(mesh(kit.ico(2)[0] * 0.5 + V(s * (a + 4.2), out, rod), kit.ico(2)[1], 'wood', 180, coat(OAK, 'wood')))
        # 一整片摺起來的布，底下寬一點
        t, u = np.r_[np.linspace(0, 0.87, 10), 0.93, 1.0], np.linspace(0, 1, 55)
        U, T = np.meshgrid(u, t)
        wide_ = 4.6 + 1.3 * T**0.7
        x = s * (a + 3.9 - U * wide_)
        fold = np.sin(U * 2 * np.pi * 9 + 0.5 * np.sin(T * 3 + seed)) * (0.34 + 0.18 * T)
        p = np.stack([x, out + fold, rod - 0.35 - T * (rod - 0.35 - low)], -1)
        uv = np.stack([U * 16, T * 0.8 * (rod - low)], -1) / 2.5
        for r0, r1, color in ((0, 9, '#fdf6e8'), (9, 10, TEAL), (10, 11, '#fdf6e8')):
            c = surface(p[r0:r1 + 1], 'cloth', uv[r0:r1 + 1].reshape(-1, 2), coat(color, 'cloth', 1.3))
            if (c.n[:, 1]).mean() > 0:
                c.f, c.n = c.f[:, ::-1], -c.n
            g.append(two_sides(c, 0.8, 0.05))
        for q in np.linspace(0.02, 0.98, 9):
            g.append(tube(V(s * (a + 3.9 - q * 4.6), out, rod) + 0.34 * np.stack([0 * (w := np.linspace(0, 2 * np.pi, 13)), np.cos(w), np.sin(w)], -1), 0.045, 5, 'wood', coat(OAK, 'wood'), caps=None))
    return [six(q, 0.35) if len(q.f) < 60 else q.on_vertices() for q in g]


def door(wide=15.0, high=32.0, seed=0):
    """六格的木門，朝 -y"""
    a = wide / 2
    white, leaf = '#f4f0e5', '#e9e2d0'
    g = [slab((-a - 1.3, -0.5, 0), (-a, 0.5, high + 1.3), white, bevel=0.12, grain=2), slab((a, -0.5, 0), (a + 1.3, 0.5, high + 1.3), white, bevel=0.12, grain=2), slab((-a, -0.5, high), (a, 0.5, high + 1.3), white, bevel=0.12), slab((-a, 0.3, 0.2), (a, 0.6, high), leaf, bevel=0.05, grain=2)]
    for x in (-a + 0.05, -0.7, a - 1.45):
        g.append(slab((x, 0.05, 0.2), (x + 1.4, 0.35, high), leaf, bevel=0.10, grain=2))
    for z in (0.2, 9.4, 19.4, high - 2.0):
        g.append(slab((-a, 0.06, z), (a, 0.35, z + (2.6 if z < 1 else 1.7)), leaf, bevel=0.10))
    g += [lathe([(0, 0), (0.55, 0), (0.6, 0.1), (0.22, 0.2), (0.2, 0.7), (0.5, 0.85), (0.68, 1.15), (0.6, 1.5), (0, 1.65)], 18, 'gloss', coat('#c99a45', 'gloss')).turn(np.pi / 2, 0).move(a - 1.4, 0.05, 15.5)]
    # 木頭門檻；門縫後面是黑的
    g.append(slab((-a, -0.3, -0.05), (a, 0.66, 0.12), OAK, bevel=0.05))
    g.append(slab((-a - 0.2, 0.62, -0.1), (a + 0.2, 0.7, high + 0.2), '#2a241e', bevel=0.01))
    return [six(q, 0.35) for q in g[:-3]] + [q.on_vertices() for q in g[-3:]]


def rug(r=15.0, seed=0):
    """編織的圓地毯：一圈一圈"""
    pal = [CREAM, CREAM, TEAL, CREAM, MUSTARD, CREAM, CREAM, CORAL, CREAM, TEAL, TEAL, CREAM, MUSTARD, CREAM, NAVY]
    a = np.linspace(0, 2 * np.pi, 109)
    n = len(pal)
    out = []
    for i in range(n):
        r0, r1 = r * i / n, r * (i + 1) / n
        q = np.linspace(0, 1, 5)
        z = 0.10 + 0.075 * np.sin(np.pi * q) ** 0.7
        z[-1] = 0.10 if i < n - 1 else 0.0
        wob = 1 + 0.004 * np.sin(a * 7 + i)
        rr = (r0 + (r1 - r0) * q)[:, None] * wob[None]
        p = np.stack([rr * np.cos(a), rr * np.sin(a), z[:, None] * np.ones_like(a)], -1)
        turns = max(1, int(round(2 * np.pi * (r0 + r1) / 2 / 1.1)))
        s = upward(surface(p, 'cloth', np.stack(np.broadcast_arrays(a[None] / (2 * np.pi) * turns, q[:, None] * 0.9), -1).reshape(-1, 2), coat(pal[i], 'cloth', 0.95)))
        out.append(s)
    g = join(out).project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=0.9)
    return g


def shelf_unit(x0, x1, y0, y1, high, levels, seed=0, color=OAK):
    """書架：開口朝 -x。回傳木架子"""
    t = 0.55
    w = lambda lo, hi, grain=1: box(lo, hi, 'wood', coat(color, 'wood') * V(1, 1, 1), 0.07, seed=seed, grain=grain)
    g = [w((x0, y0, 0), (x1, y0 + t, high), 2), w((x0, y1 - t, 0), (x1, y1, high), 2), w((x1 - 0.25, y0, 0), (x1, y1, high), 2), w((x0 - 0.15, y0 - 0.15, high), (x1, y1 + 0.15, high + t)), w((x0 + 0.5, y0, 0), (x0 + 0.8, y1, levels[0]))]
    g += [w((x0 + 0.1, y0 + t, z - t), (x1, y1 - t, z)) for z in levels]
    return [six(q, 0.4) for q in g]


def bed(x0, x1, y0, y1, top, seed=0):
    """床：床架、床墊、拼布棉被、枕頭；枕頭在 x1 那頭"""
    rng = np.random.default_rng(seed)
    white = '#f3ecdb'
    g = []
    for x, h in ((x0 - 0.7, top + 0.5), (x1 + 0.7, top + 8.5)):
        for y in (y0 + 0.4, y1 - 0.8):
            g += [slab((x - 0.6, y - 0.6, 0), (x + 0.6, y + 0.6, h), white, bevel=0.12, grain=2), lathe([(0, 0), (0.62, 0), (0.7, 0.2), (0.45, 0.45), (0.8, 0.95), (0.62, 1.5), (0, 1.75)], 18, 'painted', coat(white)).move(x, y, h)]
        g += [slab((x - 0.35, y0 + 0.4, h - 1.6), (x + 0.35, y1 - 0.8, h - 0.4), white, bevel=0.14, grain=1)]
        if h < top + 2:
            continue
        g += [slab((x - 0.35, y0 + 0.4, top - 2.6), (x + 0.35, y1 - 0.8, top - 1.4), white, bevel=0.14, grain=1)]
        for y in np.linspace(y0 + 2.2, y1 - 2.6, 7):
            g.append(slab((x - 0.2, y - 0.4, top - 1.6), (x + 0.2, y + 0.4, h - 1.4), white, bevel=0.10, grain=2))
    g += [slab((x0 - 0.6, y0 + 0.1, top - 4.6), (x1 + 0.6, y0 + 0.7, top - 2.6), white, bevel=0.12)]
    frame = [six(q, 0.4) if len(q.f) < 60 else q.on_vertices() for q in g]
    # 床墊
    mat = [box((x0, y0 + 0.35, top - 2.7), (x1, y1, top - 0.35), 'cloth', coat('#f7f3ea', 'cloth'), 0.5)]
    mat = kit.finer(join(mat), 2.5).on_vertices()
    # 拼布：一格一格鼓起來，前面垂下去
    pal = [CREAM, SKY, '#e9b9a4', MUSTARD, '#f0dcb4', TEAL, '#d9e2d4', CORAL]
    cell = 3.2
    nx, ny = int(round((x1 - 7.2 - x0) / cell)), 5
    wx, wy = (x1 - 7.2 - x0) / nx, (y1 - y0) / ny
    q = np.linspace(0, 1, 8)

    def sheet(x, s):
        """s：從靠牆往外走幾公尺；走到床邊就垂下去"""
        edge = y1 - y0
        over = np.maximum(s - edge, 0)
        bend = np.minimum(over, 1.2)
        ang = bend / 1.2 * np.pi / 2
        y = y1 - np.minimum(s, edge) - np.where(over > 0, 0.76 * np.sin(ang), 0)
        z = top - np.where(over > 0, 0.76 * (1 - np.cos(ang)) + np.maximum(over - 1.2, 0), 0)
        y = y + np.where(over > 1.2, 0.30 * np.sin(x * 0.9) * smooth(1.2, 4.5, over), 0)
        return y, z
    quilt = []
    for i in range(nx):
        for j in range(ny + 1):
            X, S = np.meshgrid(x0 + (i + q) * wx, (j + q) * (wy if j < ny else 4.6 / 1) if j < ny else ny * wy + q * 4.4, indexing='ij')
            y, z = sheet(X, S)
            puff = 0.20 * (np.sin(np.pi * q)[:, None] * np.sin(np.pi * q)[None]) ** 0.55
            hang = S > ny * wy + 0.6
            p = np.stack([X, y - puff * hang, z + puff * ~hang], -1)
            c = pal[(i * 3 + j * 5 + (i * j) % 3) % len(pal)]
            s = upward(surface(p, 'cloth', np.stack([X, S], -1).reshape(-1, 2) / 1.6 + rng.random(2), coat(c, 'cloth', 0.98)))
            if j == ny and s.n[:, 1].mean() > 0:
                s.f, s.n = s.f[:, ::-1], -s.n
            quilt.append(s)
    quilt = join(quilt)
    lit = quilt.project((0, 0, 0), (1, 0, 0), (0, 1, 0.35), dense=0.55, fat=0.1)
    return [*frame, mat, lit]


def cushion(w, d, h, color, seed=0, layer='cloth'):
    """枕頭、靠墊：四個角尖、中間鼓"""
    n = 17
    u, v = np.meshgrid(np.linspace(-1, 1, n), np.linspace(-1, 1, n), indexing='ij')
    puff = np.maximum((1 - np.abs(u) ** 2.6) * (1 - np.abs(v) ** 2.6), 0) ** 0.42
    pin = 1 - 0.09 * (1 - np.abs(v) ** 2) * np.abs(u) ** 4
    pin2 = 1 - 0.09 * (1 - np.abs(u) ** 2) * np.abs(v) ** 4
    wr = 0.05 * h * kit.N0(np.stack([u * 2 + seed, v * 2, 0 * u], -1), 1.6, 2)
    x, y = u * w / 2 * pin, v * d / 2 * pin2
    top = surface(np.stack([x, y, h / 2 * puff + wr * puff], -1), layer, np.stack([x, y], -1).reshape(-1, 2) / 1.2, coat(color, layer))
    low = surface(np.stack([x, y, -h / 2 * puff * 0.8], -1), layer, np.stack([x, y], -1).reshape(-1, 2) / 1.2, coat(color, layer))
    low.f, low.n = low.f[:, ::-1], -low.n
    a = np.r_[np.column_stack([np.linspace(-1, 1, n), -np.ones(n)]), np.column_stack([np.ones(n), np.linspace(-1, 1, n)]), np.column_stack([np.linspace(1, -1, n), np.ones(n)]), np.column_stack([-np.ones(n), np.linspace(1, -1, n)])]
    ex, ey = a[:, 0] * w / 2 * (1 - 0.09 * (1 - a[:, 1] ** 2) * np.abs(a[:, 0]) ** 4), a[:, 1] * d / 2 * (1 - 0.09 * (1 - a[:, 0] ** 2) * np.abs(a[:, 1]) ** 4)
    seam = tube(np.column_stack([ex, ey, 0 * ex]), 0.035 * h + 0.03, 6, layer, coat(color, layer, 0.8), caps=None)
    return join([upward(top), low, seam]).on_vertices()


def desk(x0, x1, y0, y1, top, color='#d8b07c', seed=0):
    """書桌：抽屜在 y1 那頭，正面朝 +x"""
    w = lambda lo, hi, grain=1, k=1.0: box(lo, hi, 'wood', coat(color, 'wood', k), 0.10, seed=seed, grain=grain)
    g = [w((x0 + 0.6, y0 + 0.6, 0), (x0 + 2.0, y0 + 2.0, top - 0.7), 2), w((x1 - 2.0, y0 + 0.6, 0), (x1 - 0.6, y0 + 2.0, top - 0.7), 2), w((x0 + 0.8, y0 + 1.0, top - 2.6), (x0 + 1.4, y1, top - 0.7)), w((x0 + 1.0, y0 + 0.8, top - 2.4), (x1 - 0.8, y0 + 1.3, top - 0.7), 0),
         w((x1 - 1.4, y0 + 1.0, top - 2.2), (x1 - 0.9, y1 - 7.4, top - 0.7))]
    a = y1 - 7.6
    g += [w((x0 + 0.6, a, 0.6), (x1 - 0.8, y1 - 0.5, top - 0.7), 2, 0.95)]
    for i in range(3):
        z0, z1 = 0.9 + i * 3.3, 0.9 + (i + 1) * 3.3 - 0.2
        g += [slab((x1 - 0.95, a + 0.3, z0), (x1 - 0.45, y1 - 0.8, z1), (TEAL, CREAM, MUSTARD)[i], bevel=0.10, grain=1), lathe([(0, 0), (0.22, 0), (0.18, 0.25), (0.40, 0.42), (0.36, 0.7), (0, 0.8)], 14, 'wood', coat(OAK, 'wood')).turn(np.pi / 2, 1).move(x1 - 0.45, (a + y1 - 0.5) / 2, (z0 + z1) / 2)]
    legs = [six(q, 0.45) if len(q.f) < 60 else q.on_vertices() for q in g]
    # 桌面：三片拼起來，前緣磨圓
    rng = np.random.default_rng(seed)
    n = 4
    wide = (x1 - x0) / n
    c = np.array([kit.corners((x0 + i * wide + 0.004, y0, top - 0.7), (x0 + (i + 1) * wide - 0.004, y1, top)) for i in range(n)])
    t = kit.blocks(c, 0.10, 'wood', coat(color, 'wood') * kit.wood_tint(rng, n, '#ffffff', 0.05), 1, repeat=5.0, seed=seed, skip=(4,))
    return [*legs, kit.finer(t, 4.0).project((0, 0, 0), (1, 0, 0), (0, 1, 0), dense=0.8, fat=0.3)]


def shell():
    """整個房間和大件傢俱（不含玩具）"""
    x0, y0, x1, y1 = ROOM
    g = [*floor(1)]
    # 走的時候房間在右手邊
    g += wall((x0, y0), (x0, y1), 1, holes=[(a - y0, b - y0) for a, b in WINDOWS])
    g += wall((x0, y1), (x1, y1), 2, door=(DOOR[0] - x0, DOOR[1] - x0, DOOR[2]))
    g += wall((x1, y1), (x1, y0), 3)
    g += wall((x1, y0), (x0, y0), 4, holes=[(x1 - SOUTH[1], x1 - SOUTH[0])])
    for a, b in WINDOWS:
        # 書桌前面那一扇是短窗簾，不會垂到桌上
        g += [q.put((x0, (a + b) / 2, 0), np.pi / 2) for q in window(b - a, int(a), SILL + 0.15 if a < DESK[3] else 3.85)]
    g += [q.put((sum(SOUTH) / 2, y0, 0), np.pi) for q in window(SOUTH[1] - SOUTH[0], 5)]
    g += [q.put(((DOOR[0] + DOOR[1]) / 2, y1, 0), 0) for q in door(DOOR[1] - DOOR[0], DOOR[2])]
    top = upward(surface(np.stack([*np.meshgrid(np.linspace(x0, x1, 5), np.linspace(y0, y1, 5), indexing='ij'), np.full((5, 5), HIGH)], -1), 'plaster', tint=coat('#f3efe4', 'plaster')))
    top.f, top.n = top.f[:, ::-1], -top.n
    g.append(top.on_vertices())
    g += bed(*BED)
    g += desk(*DESK)
    g += shelf_unit(*SHELF)
    g.append(rug(RUG[2]).move(RUG[0], RUG[1], 0))
    return g


def room_light(stage):
    """窗戶透進來的天光，加上天花板反射下來的一點點"""
    import bpy
    w = stage.sky((0.42, 0.62, 1.0), (0.85, 0.90, 0.95), 0.9)

    def area(at, turn, size, color, power):
        l = bpy.data.lights.new('area', 'AREA')
        l.shape, l.size, l.size_y, l.color, l.energy = 'RECTANGLE', size[0], size[1], color, power
        o = bpy.data.objects.new('area', l)
        o.location, o.rotation_euler = at, turn
        o.visible_camera = False
        bpy.context.scene.collection.objects.link(o)
    for a, b in WINDOWS:
        area((ROOM[0] - 0.2, (a + b) / 2, (SILL + HEAD) / 2), (0, -np.pi / 2, 0), (HEAD - SILL, b - a), (0.78, 0.89, 1.0), np.pi * (b - a) * (HEAD - SILL) * 2.8)
    area((sum(SOUTH) / 2, ROOM[1] - 0.2, (SILL + HEAD) / 2), (np.pi / 2, 0, 0), (SOUTH[1] - SOUTH[0], HEAD - SILL), (0.80, 0.90, 1.0), np.pi * (SOUTH[1] - SOUTH[0]) * (HEAD - SILL) * 2.8)
    area((0, 0, HIGH - 0.3), (0, 0, 0), (62, 70), (1.0, 0.95, 0.86), np.pi * 62 * 70 * 0.62)
    return w


# ── 積木 ──
def post(r, h, color, sides=24, layer='painted', soft=0.05):
    """圓柱積木"""
    return lathe([(0, 0), (r - soft, 0), (r, soft), (r, h * 0.5), (r, h - soft), (r - soft, h), (0, h)], sides, layer, coat(color, layer), 60)


def cone(r, h, color, sides=24, layer='painted', tip=0.05):
    at = lambda k: (r + (tip - r) * k, 0.05 + (h - 0.05) * k)
    return lathe([(0, 0), (r - 0.05, 0), (r, 0.05), *(at(k) for k in ((0.10, 0.28, 0.55, 0.80) if h > 1.2 else (0.5,))), (tip, h), (0, h + tip * 0.6)], sides, layer, coat(color, layer), 60)


def arch(w, h, d, r, color, foot=None, layer='painted'):
    """拱門積木：中心在 x=0，門洞半徑 `r`"""
    foot = h * 0.35 if foot is None else foot
    q = rect(-w / 2, 0, w / 2, h).difference(shapely.unary_union([rect(-r, -1, r, foot), Point(0, foot).buffer(r, 16)]))
    return kit.plate(q, -d / 2, d / 2, layer, coat(color, layer), 30)


def cube(s, color, seed=0, layer='painted', d=None, h=None):
    d, h = d or s, h or s
    return slab((-s / 2, -d / 2, 0), (s / 2, d / 2, h), color, layer, 0.05, seed)


def wedge(w, d, h, color, layer='painted'):
    """三角形積木（屋頂）：稜線順著 y"""
    return kit.plate(Polygon([(-w / 2, 0), (w / 2, 0), (0.05, h), (-0.05, h)]), -d / 2, d / 2, layer, coat(color, layer), 30)


def abc(ch, s=1.7, color=RED, seed=0):
    """字母積木：原木方塊，每一面有彩色的框和字"""
    h = s / 2
    ring = rect(-h * 0.84, -h * 0.84, h * 0.84, h * 0.84).buffer(0.0).difference(rect(-h * 0.70, -h * 0.70, h * 0.70, h * 0.70))
    face = kit.plate(ring, -0.02, 0.0, 'painted', coat(color))
    face = join([face.only(face.n[face.f].mean(1)[:, 1] < 0.5), rig.letters(ch, s * (0.60 if ch.isascii() else 0.54), 0.02, 0.02 if ch.isascii() else 0.006, coat(color, 'clay'))]).move(0, -h, 0)
    g = [box((-h, -h, -h), (h, h, h), 'wood', coat(BEECH, 'wood'), 0.06, seed=seed)]
    g += [face.copy().turn(q * np.pi / 2) for q in range(4)] + [face.copy().turn(-np.pi / 2, 0)]
    return join(g).move(0, 0, h).on_vertices()


def dice(s=1.0, color=CREAM, dot=NAVY):
    g = [box((-s / 2, -s / 2, 0), (s / 2, s / 2, s), 'gloss', coat(color, 'gloss'), s * 0.12)]
    spots = {1: [(0, 0)], 2: [(-1, -1), (1, 1)], 3: [(-1, 1), (0, 0), (1, -1)], 5: [(-1, -1), (1, 1), (0, 0), (-1, 1), (1, -1)], 6: [(-1, -1), (-1, 0), (-1, 1), (1, -1), (1, 0), (1, 1)]}

    def face(n):
        q = shapely.unary_union([Point(a * s * 0.24, b * s * 0.24).buffer(s * 0.085, 6) for a, b in spots[n]])
        f = kit.plate(q, -0.012, 0.0, 'gloss', coat(dot, 'gloss'))
        return f.only(f.n[f.f].mean(1)[:, 1] < -0.5).move(0, -s / 2, 0)
    for i, n in enumerate((2, 3, 5, 6)):
        g.append(face(n).turn(i * np.pi / 2).move(0, 0, s / 2))
    g.append(face(1).turn(-np.pi / 2, 0).move(0, 0, s / 2))
    return join(g).on_vertices()


def domino(a=2, b=5, s=1.0):
    """骨牌：站著，正面朝 -y。寬 s、高 2s"""
    spots = {0: [], 1: [(0, 0)], 2: [(-1, 1), (1, -1)], 3: [(-1, 1), (0, 0), (1, -1)], 4: [(-1, -1), (1, 1), (-1, 1), (1, -1)], 5: [(-1, -1), (1, 1), (0, 0), (-1, 1), (1, -1)], 6: [(-1, -1), (-1, 0), (-1, 1), (1, -1), (1, 0), (1, 1)]}
    g = [box((-s / 2, -s * 0.15, 0), (s / 2, s * 0.15, 2 * s), 'gloss', coat('#23262b', 'gloss'), s * 0.05)]
    dots = [Point(x * s * 0.26, z0 + z * s * 0.26).buffer(s * 0.075, 6) for n, z0 in ((a, 0.5 * s), (b, 1.5 * s)) for x, z in spots[n]] + [rect(-s * 0.42, s - 0.012 * s, s * 0.42, s + 0.012 * s)]
    f = kit.plate(shapely.unary_union(dots), -0.01, 0.0, 'gloss', coat('#f6f2e6', 'gloss'))
    g.append(f.only(f.n[f.f].mean(1)[:, 1] < -0.5).move(0, -s * 0.15, 0))
    return join(g).on_vertices()


def rings_tower(s=1.0):
    """疊疊圈"""
    g = [lathe([(0, 0), (1.25, 0), (1.32, 0.10), (1.2, 0.28), (0.2, 0.34), (0.17, 2.7), (0, 2.75)], 28, 'wood', coat(BEECH, 'wood'))]
    z = 0.62
    for i, c in enumerate((RED, CORAL, MUSTARD, GREEN, TEAL, SKY)):
        r = 1.02 - i * 0.115
        t = 0.23 - i * 0.012
        a = np.linspace(0, 2 * np.pi, 33)
        g.append(tube(np.column_stack([np.cos(a) * r * 0.82, np.sin(a) * r * 0.82, np.full(33, z)]), t, 12, 'gloss', coat(c, 'gloss'), caps=None))
        z += t * 1.72
    p, f = kit.ico(2)
    g.append(mesh(p * 0.34 + V(0, 0, z + 0.22), f, 'gloss', 180, coat(RED, 'gloss')))
    return join(g).scale(s).on_vertices()


def top_toy(s=1.0, a=MUSTARD, b=TEAL):
    """陀螺，斜斜地靠著"""
    g = [lathe([(0, 0), (0.05, 0.02), (0.12, 0.3), (0.9, 0.92), (1.0, 1.05)], 28, 'gloss', coat(b, 'gloss')), lathe([(1.0, 1.05), (1.0, 1.18), (0.86, 1.28)], 28, 'gloss', coat(CREAM, 'gloss')), lathe([(0.86, 1.28), (0.5, 1.42), (0.12, 1.5)], 28, 'gloss', coat(a, 'gloss')),
         lathe([(0.12, 1.5), (0.09, 1.6), (0.09, 2.1), (0.16, 2.2), (0.12, 2.35), (0, 2.38)], 14, 'gloss', coat(RED, 'gloss'))]
    return join(g).turn(0.62, 1).move(0, 0, 0.30).scale(s).on_vertices()


def marble(r=0.42, color=SKY, seed=0):
    """玻璃彈珠：裡面一片彩色的扭紋"""
    p, f = kit.ico(3)
    g = mesh(p * r, f, 'gloss', 180)
    p = g.p / r
    q = np.arctan2(p[:, 1], p[:, 0]) + p[:, 2] * 2.4 + seed
    k = 0.5 + 0.5 * np.sin(q * 3)
    g.tint = blend(smooth(0.35, 0.65, k), coat(color, 'gloss'), coat('#f7f4ec', 'gloss'))
    return g.move(0, 0, r).on_vertices()


# ── 書和文具 ──
def book(w, d, t, color, title='', seed=0, band=MUSTARD, cover=None, lane=False):
    """一本書平放：書背在 -x，封面朝上。`cover`：畫在封面上的圖案（以封面中心為原點的 shapely 形狀, 顏色）；`lane`：封面是球道，要用光照貼圖"""
    rng = np.random.default_rng(seed)
    c = min(0.07, t * 0.16)
    e = w / 2 + (0.0 if lane else 0.05)         # 書背鼓出來多少：球道那一本要切齊，球貼著滾才不會陷進去
    lay_ = 'cloth' if rng.random() < 0.5 else 'painted'
    k = coat(color, lay_)
    front = box((-w / 2, -d / 2, t - c), (w / 2, d / 2, t), lay_, k, 0.025)
    g = [box((-w / 2, -d / 2, 0), (w / 2, d / 2, c), lay_, k, 0.025), *([] if lane else [front]), box((-e, -d / 2, 0.012), (-w / 2 + c, d / 2, t - 0.012), lay_, k * 0.94, 0.045, grain=1),
         box((-w / 2 + c, -d / 2 + 0.09, c), (w / 2 - 0.10, d / 2 - 0.09, t - c), 'painted', coat(PAPER), 0.012, grain=1)]
    for y in (-d * 0.36, d * 0.36):
        g.append(box((-e - 0.012, y - 0.05, 0.03), (-e + 0.05, y + 0.05, t - 0.03), 'gloss', coat(band, 'gloss', 0.9), 0.01))
    if title:
        q = rig.letters(title, min(t * 0.62, d * 0.62 / max(len(title), 1)), 0.0, 0.01, coat(band, 'clay'))
        g.append(q.turn(-np.pi / 2).move(-e - 0.016, 0, t / 2))
    if cover is not None:
        s, col = cover
        g.append(lay(s, t, col, 0.012))
    out = kit.finer(join(g), 2.0).on_vertices()
    return join([out, six(front, 0.7)]) if lane else out


def books_row(length, seed=0, deep=5.2, lean=True):
    """書架上站著的一排書：從 x=0 往 +x 排，書背朝 -y。回傳零件"""
    rng = np.random.default_rng(seed)
    pal = [RED, TEAL, NAVY, MUSTARD, CORAL, GREEN, SKY, PLUM, '#a8552f', '#e8dcc0', '#4c6b54']
    x, g = 0.0, []
    while x < length - 0.6:
        t, h, d = rng.uniform(0.28, 0.95), rng.uniform(2.9, 4.5), rng.uniform(0.62, 0.92) * deep
        if x + t > length:
            break
        c = pal[rng.integers(len(pal))]
        b = pal[(rng.integers(len(pal)))]
        k = coat(c, 'cloth')
        q = [box((x, -deep / 2, 0), (x + t, -deep / 2 + d, h), 'cloth', k * rng.uniform(0.9, 1.08), 0.05, skip=(3, 4)), box((x + 0.06, -deep / 2 + 0.1, h - 0.10), (x + t - 0.06, -deep / 2 + d, h - 0.03 + 0.05), 'painted', coat(PAPER), 0.01, skip=(4,))]
        for z in ((h * 0.16, h * 0.84) if rng.random() < 0.6 else (h * 0.72, h * 0.80, h * 0.2)):
            q.append(box((x + 0.01, -deep / 2 - 0.015, z - 0.06), (x + t - 0.01, -deep / 2 + 0.05, z + 0.06), 'gloss', coat(b, 'gloss'), 0.008, skip=(3,)))
        g += q
        x += t + 0.012
    return join(g).on_vertices()


def pencil(l=2.9, r=0.115, color=MUSTARD, seed=0):
    """鉛筆：從原點往 +x，筆尖在 +x 那頭"""
    a = np.arange(6) * np.pi / 3 + np.pi / 6
    ring = np.column_stack([0 * a, np.cos(a), np.sin(a)])
    xs = [0.36, l - 0.52]
    p = np.vstack([ring * [0, r, r] + V(x, 0, 0) for x in xs])
    i = np.arange(6)
    body = mesh(p, np.column_stack([i, (i + 1) % 6, (i + 1) % 6 + 6, i + 6]), 'painted', 20, coat(color))
    if ((body.p - [l / 2, 0, 0]) * body.n * [0, 1, 1]).sum() < 0:
        body.f, body.n = body.f[:, ::-1], -body.n
    g = [body, tube(np.array([(0.0, 0, 0), (0.05, 0, 0), (0.16, 0, 0)]), [r * 0.86, r * 0.96, r * 0.96], 12, 'clay', coat('#e58f8a', 'clay'), caps='clay'), tube(np.array([(0.14, 0, 0), (0.37, 0, 0)]), r * 1.04, 12, 'gloss', coat('#c8b27a', 'gloss'), caps='gloss'),
         tube(np.array([(l - 0.55, 0, 0), (l - 0.13, 0, 0)]), [r * 0.97, r * 0.26], 12, 'wood', coat(BEECH, 'wood'), caps=None), tube(np.array([(l - 0.135, 0, 0), (l, 0, 0)]), [r * 0.27, 0.006], 8, 'gloss', coat('#2a2a2e', 'gloss'), caps=None)]
    return join(g).on_vertices()


def crayon(l=2.0, r=0.16, color=RED):
    """蠟筆：從原點往 +x"""
    k = coat(color, 'clay')
    g = [tube(np.array([(0, 0, 0), (l - 0.42, 0, 0)]), r, 14, 'clay', k, caps='clay'), tube(np.array([(l - 0.42, 0, 0), (l - 0.40, 0, 0), (l - 0.03, 0, 0), (l, 0, 0)]), [r, r * 0.72, r * 0.36, r * 0.2], 14, 'clay', k, caps='clay'),
         tube(np.array([(0.14, 0, 0), (l - 0.56, 0, 0)]), r * 1.035, 14, 'painted', coat(color, 'painted', 0.82), caps='painted')]
    for x in (0.26, l - 0.68):
        g.append(tube(np.array([(x - 0.03, 0, 0), (x + 0.03, 0, 0)]), r * 1.05, 14, 'painted', coat('#2a2a30'), caps=None))
    return join(g).on_vertices()


def ruler(l=8.0, w=1.2, t=0.10, color=BEECH, start=0):
    """尺：從原點往 +y，中心在 x=0，上面有刻度"""
    g = [box((-w / 2, 0, -t), (w / 2, l, 0), 'wood', coat(color, 'wood'), 0.02, grain=1)]
    ink = []
    n = int(l / 0.16)
    for i in range(1, n):
        long = 0.34 if i % 10 == 0 else 0.24 if i % 5 == 0 else 0.15
        ink.append(rect(w / 2 - 0.03 - long, i * l / n - 0.011, w / 2 - 0.03, i * l / n + 0.011))
    g.append(lay(shapely.unary_union(ink), 0.0, '#3a2f28', 0.004, 'painted', 9))
    for i in range(10, n, 10):
        g.append(rig.letters(str(i // 10 + start), 0.26, 0.0, 0.006, coat('#3a2f28', 'clay')).turn(-np.pi / 2, 0).turn(np.pi / 2).move(w / 2 - 0.55, i * l / n, 0.005))
    return join(g).on_vertices()


def eraser(s=1.0):
    g = [box((-0.75, -0.42, 0), (0.75, 0.42, 0.42), 'clay', coat('#f3eee6', 'clay'), 0.10), box((-0.76, -0.435, -0.008), (0.30, 0.435, 0.435), 'painted', coat(SKY), 0.09)]
    return join(g).scale(s).on_vertices()


def mug(r=1.35, h=2.9, color=TEAL, pens=True, seed=0):
    """插滿鉛筆的馬克杯"""
    rng = np.random.default_rng(seed)
    k = coat(color, 'gloss')
    g = [lathe([(0, 0), (r * 0.86, 0), (r * 0.95, 0.10), (r, 0.4), (r, h - 0.06), (r * 0.97, h), (r * 0.91, h - 0.05), (r * 0.90, h - 0.3), (r * 0.88, 0.5), (0, 0.4)], 34, 'gloss', k, 60)]
    a = np.linspace(-1.35, 1.35, 13)
    g.append(tube(np.column_stack([r * 0.94 + 0.78 * np.cos(a), 0 * a, h * 0.52 + 0.86 * np.sin(a)]), 0.17, 10, 'gloss', k, up=(0, 1, 0)))
    g.append(lathe([(r * 1.002, h * 0.30), (r * 1.006, h * 0.31), (r * 1.006, h * 0.44), (r * 1.002, h * 0.45)], 34, 'gloss', coat(CREAM, 'gloss')))
    if pens:
        for i in range(9):
            q = rng.uniform(0, 2 * np.pi)
            c = BRIGHT[i % 6]
            one = pencil(rng.uniform(2.9, 4.2), 0.13, c, i) if i % 3 else crayon(3.1, 0.17, c)
            one = one.turn(-np.pi / 2 + rng.uniform(0.10, 0.24), 1).turn(q)
            foot = V(np.cos(q), np.sin(q), 0) * -r * 0.35
            g.append(one.move(foot[0], foot[1], 0.55))
    return join(g).on_vertices()


def bunting(a, b, n=9, sag=2.0, size=2.0, seed=0):
    """三角旗"""
    a, b = V(*a), V(*b)
    t = np.linspace(0, 1, n * 2 + 1)
    p = a + (b - a) * t[:, None] - Z * (sag * (1 - (2 * t - 1) ** 2))[:, None]
    g = [tube(p, 0.05, 5, 'cloth', coat(CREAM, 'cloth'), caps=None)]
    way = unit((b - a) * [1, 1, 0])
    side = np.cross(way, Z)
    for i in range(n):
        x, y = p[2 * i] + (p[2 * i + 1] - p[2 * i]) * 0.2, p[2 * i + 2] + (p[2 * i + 1] - p[2 * i + 2]) * 0.2
        m = (x + y) / 2 - Z * size * 1.15 + side * 0.12 * np.sin(i * 2.1)
        rows = np.array([[x + (y - x) * u + (m - (x + y) / 2) * v + ((x + y) / 2 - x - (y - x) * u) * v * 0.98 + side * 0.10 * np.sin(np.pi * v) * np.cos(i + u * 3) for u in np.linspace(0, 1, 5)] for v in np.linspace(0, 1, 6)])
        s = surface(rows, 'cloth', tint=coat(BRIGHT[(i + seed) % 6], 'cloth'))
        g.append(two_sides(s, 0.9, 0.03))
    return join(g).on_vertices()


# ── 小火車（車頭朝 +y，輪子底下是 z=0）──
def wheel(r, t, color, hub=MUSTARD, spokes=0):
    """輪子：軸是 x，外側朝 +x"""
    g = [lathe([(0, -t / 2), (r - 0.03, -t / 2), (r, -t / 2 + 0.03), (r, t / 2 - 0.03), (r - 0.03, t / 2), (r * 0.76, t / 2), (r * 0.70, t / 2 - 0.035), (0, t / 2 - 0.035)], 24, 'painted', coat(color)),
         lathe([(0, t / 2 - 0.03), (r * 0.30, t / 2 - 0.03), (r * 0.28, t / 2 + 0.035), (0, t / 2 + 0.05)], 14, 'painted', coat(hub))]
    for i in range(spokes):
        g.append(slab((-0.028, 0, t / 2 - 0.036), (0.028, r * 0.74, t / 2 - 0.004), hub, bevel=0.006).turn(i * 2 * np.pi / spokes))
    return join(g).turn(np.pi / 2, 1)


def wheels(ys, r, color, x=0.36, t=0.13, spokes=0):
    g = []
    for y in ys:
        a = wheel(r, t, color, spokes=spokes)
        g += [a.copy().move(x, y, r), a.copy().turn(np.pi).move(-x, y, r), tube(np.array([(-x, y, r), (x, y, r)]), 0.04, 8, 'gloss', coat('#55585e', 'gloss'), caps=None)]
    return g


def pane(w, h, at, side, frame=CREAM, glass='#24303c'):
    """車窗：`side` 是法線的方向（1／-1 是 ±x，2 是 +y，-2 是 -y）"""
    q = rect(-w / 2, -h / 2, w / 2, h / 2).buffer(0.05)
    g = join([kit.plate(q.difference(rect(-w / 2, -h / 2, w / 2, h / 2)), -0.022, 0.01, 'painted', coat(frame)), kit.plate(rect(-w / 2, -h / 2, w / 2, h / 2), -0.006, 0.01, 'gloss', coat(glass, 'gloss'))])
    return g.turn({-2: 0, 1: np.pi / 2, 2: np.pi, -1: -np.pi / 2}[side]).move(*at)


def loco(a=RED, b=TEAL):
    g = [slab((-0.44, -1.14, 0.26), (0.44, 1.02, 0.46), NAVY), tube(np.array([(0, -0.36, 0.92), (0, 0.96, 0.92)]), 0.40, 26, 'painted', coat(a), caps='painted'), tube(np.array([(0, 0.93, 0.92), (0, 1.05, 0.92)]), [0.43, 0.41], 26, 'painted', coat(NAVY), caps='painted'),
         tube(np.array([(0, 1.04, 0.92), (0, 1.10, 0.92)]), [0.27, 0.24], 20, 'gloss', coat('#c9b06a', 'gloss'), caps='gloss')]
    for y in (0.12, 0.60):
        g.append(tube(np.array([(0, y - 0.035, 0.92), (0, y + 0.035, 0.92)]), 0.412, 26, 'gloss', coat(MUSTARD, 'gloss'), caps=None))
    g += [slab((-0.46, -1.14, 0.46), (0.46, -0.32, 1.52), b, bevel=0.05), slab((-0.58, -1.26, 1.52), (0.58, -0.20, 1.66), a, bevel=0.07)]
    for s in (1, -1):
        g.append(pane(0.44, 0.40, (s * 0.46, -0.73, 1.14), s))
        g.append(pane(0.20, 0.26, (s * 0.24, -0.32, 1.24), 2))
    g += [pane(0.56, 0.42, (0, -1.14, 1.12), -2)]
    g += [lathe([(0, 0), (0.155, 0), (0.135, 0.06), (0.125, 0.30), (0.21, 0.46), (0.21, 0.54), (0.15, 0.54), (0.13, 0.42), (0, 0.42)], 20, 'painted', coat(NAVY)).move(0, 0.72, 1.28), lathe([(0, 0), (0.19, 0), (0.18, 0.10), (0.11, 0.21), (0, 0.25)], 18, 'gloss', coat(MUSTARD, 'gloss')).move(0, 0.34, 1.29),
          lathe([(0, 0), (0.13, 0), (0.13, 0.12), (0.10, 0.15), (0, 0.15)], 16, 'glow', hexa('#ffe2a0') * 0.7).turn(-np.pi / 2, 0).move(0, 1.05, 1.22)]
    g += [kit.plate(Polygon([(-0.42, 0.10), (0.42, 0.10), (0.36, 0.42), (-0.36, 0.42)]), 1.02, 1.12, 'painted', coat(MUSTARD), 30)]
    g += wheels((0.14, 0.72), 0.27, MUSTARD) + wheels((-0.66,), 0.38, MUSTARD, 0.44, spokes=8)
    g += [tube(np.array([(s * 0.53, -0.66, 0.40), (s * 0.53, 0.72, 0.27)]), 0.035, 7, 'gloss', coat('#c4c7cc', 'gloss')) for s in (-1, 1)]
    return join(g).on_vertices()


def peg(color=TEAL, hat=None, skin='#eebf95', s=1.0, seed=0, lite=False):
    """木頭小人：身體一節、頭一顆球，臉朝 -y。`lite`：遠遠坐在看台上的，面少一點"""
    p, f = kit.ico(1 if lite else 2)
    p1, f1 = kit.ico(0 if lite else 1)
    g = [lathe([(0.20, 0), (0.23, 0.04), (0.15, 0.52), (0.10, 0.58)] if lite else [(0, 0), (0.20, 0), (0.23, 0.04), (0.215, 0.30), (0.15, 0.52), (0.10, 0.58), (0, 0.60)], 10 if lite else 18, 'painted', coat(color)), mesh(p * 0.185 + V(0, 0, 0.72), f, 'painted', 180, coat(skin))]
    for x in (-0.065, 0.065):
        g.append(mesh(p1 * [0.022, 0.012, 0.028] + V(x, -0.176, 0.75), f1, 'gloss', 180, coat('#201c1a', 'gloss')))
        g.append(mesh(p1 * [0.032, 0.008, 0.022] + V(x * 1.75, -0.146, 0.69), f1, 'painted', 180, coat('#e58a72')))
    a = np.linspace(-0.9, 0.9, 4 if lite else 7)
    g.append(tube(np.column_stack([0.062 * np.sin(a), -0.183 + 0.004 * np.cos(a), 0.692 - 0.03 * np.cos(a)]), 0.009, 3 if lite else 5, 'gloss', coat('#7a3023', 'gloss'), caps=None))
    if hat == 'crown':
        g.append(join([lathe([(0.0, 0), (0.17, 0), (0.18, 0.10), (0.15, 0.10)], 14, 'gloss', coat(MUSTARD, 'gloss'))] + [cone(0.035, 0.10, MUSTARD, 6, 'gloss', 0.01).move(0.16 * np.cos(q), 0.16 * np.sin(q), 0.09) for q in np.arange(7) * 2 * np.pi / 7]).move(0, 0, 0.80))
    elif hat == 'cap':
        g += [lathe([(0.185, 0), (0.18, 0.06), (0.12, 0.13), (0, 0.155)], 16, 'painted', coat(RED)).move(0, 0, 0.76), slab((-0.13, -0.30, 0.755), (0.13, -0.10, 0.785), RED, bevel=0.012)]
    elif hat == 'hair':
        q = mesh(p * 0.198 + V(0, 0.018, 0.735), f, 'painted', 180, coat('#5c3a24'))
        g.append(q.only((q.p[q.f].mean(1)[:, 1] > -0.05) | (q.p[q.f].mean(1)[:, 2] > 0.86)))
    elif hat:
        g.append(cone(0.19, 0.34, hat, 16).move(0, 0, 0.84))
    return join(g).scale(s).on_vertices()


def giraffe(s=1.0):
    """木頭長頸鹿（只有上半身，坐在車廂裡）"""
    spot = coat('#9a5a2c')
    fn = lambda p: weld(weld(ball(p, (0, 0, 0.35), (0.24, 0.34, 0.30)), chain(p, [(0, 0.10, 0.45), (0, 0.22, 0.95), (0, 0.28, 1.45)], [0.16, 0.11, 0.10], 0.05), 0.10), weld(ball(p, (0, 0.38, 1.55), (0.12, 0.22, 0.12)), ball(p, (0, 0.56, 1.50), (0.085, 0.11, 0.075)), 0.05), 0.07)
    g = carve(fn, (-0.4, -0.5, 0.0), (0.4, 0.8, 1.8), 0.055, 'painted')
    k = smooth(0.22, 0.34, kit.N0(g.p * [1.6, 1, 1] + 5, 4.2, 1)) * (g.p[:, 1] < 0.42)
    dye(g, lambda p, n: blend(k, coat('#e9b64c'), spot))
    out = [g]
    p, f = kit.ico(1)
    for x in (-0.07, 0.07):
        out += [tube(np.array([(x, 0.30, 1.62), (x * 1.1, 0.28, 1.80)]), [0.022, 0.018], 6, 'painted', coat('#e9b64c')), mesh(p * 0.036 + V(x * 1.1, 0.28, 1.81), f, 'painted', 180, spot), mesh(p * [0.018, 0.028, 0.03] + V(x * 1.55, 0.44, 1.60), f, 'gloss', 180, coat('#1d1a18', 'gloss')),
                mesh(p * [0.09, 0.03, 0.05] + V(x * 2.4, 0.27, 1.60), f, 'painted', 180, coat('#e9b64c'))]
    return join(out).scale(s).on_vertices()


def wagon(kind, color=TEAL):
    g = [slab((-0.44, -0.86, 0.26), (0.44, 0.86, 0.42), color, grain=1), *wheels((-0.52, 0.52), 0.24, NAVY)]
    g += [tube(np.array([(0, 0.84, 0.34), (0, 1.06, 0.34)]), 0.05, 8, 'gloss', coat('#5a5d63', 'gloss')), tube(np.array([(0, -0.84, 0.34), (0, -1.0, 0.34)]), 0.05, 8, 'gloss', coat('#5a5d63', 'gloss'))]
    walls = [slab((x - 0.035, -0.82, 0.42), (x + 0.035, 0.82, 0.74), color, bevel=0.02, grain=1) for x in (-0.405, 0.405)] + [slab((-0.40, y - 0.035, 0.42), (0.40, y + 0.035, 0.74), color, bevel=0.02) for y in (-0.80, 0.80)]
    if kind == 'people':
        g += walls + [peg(CORAL, 'hair', s=0.92).move(-0.02, -0.50, 0.42), peg(SKY, 'cap', s=0.92, skin='#c98d62').move(0.02, 0.02, 0.42), peg(GREEN, MUSTARD, s=0.92).move(-0.02, 0.52, 0.42)]
    elif kind == 'giraffe':
        g += walls + [giraffe(0.95).move(0, -0.05, 0.40)]
    elif kind == 'logs':
        g += [slab((x - 0.03, y - 0.05, 0.42), (x + 0.03, y + 0.05, 0.92), NAVY, bevel=0.012) for x in (-0.40, 0.40) for y in (-0.5, 0.5)]
        g += [tube(np.array([(x, -0.84, z), (x, 0.82, z)]), 0.165, 12, 'bark', 2.2) for x, z in ((-0.18, 0.59), (0.18, 0.59), (0.0, 0.89))]
    elif kind == 'blocks':
        g += walls + [cube(0.44, RED, 1).turn(0.1).move(-0.16, -0.46, 0.42), cube(0.44, MUSTARD, 2).turn(-0.15).move(0.13, 0.05, 0.42), cube(0.42, SKY, 3).turn(0.2).move(-0.10, 0.52, 0.42), cube(0.42, GREEN, 4).turn(0.5).move(0.0, -0.22, 0.86), wedge(0.44, 0.40, 0.32, CORAL).move(-0.02, 0.28, 0.86)]
    elif kind == 'caboose':
        g += [slab((-0.40, -0.66, 0.42), (0.40, 0.66, 1.22), color, bevel=0.05), slab((-0.52, -0.84, 1.22), (0.52, 0.84, 1.34), CREAM, bevel=0.05), slab((-0.26, -0.24, 1.34), (0.26, 0.24, 1.56), color, bevel=0.04), slab((-0.34, -0.32, 1.56), (0.34, 0.32, 1.66), CREAM, bevel=0.04)]
        for s in (1, -1):
            g += [pane(0.30, 0.34, (s * 0.40, y, 0.88), s) for y in (-0.34, 0.34)]
        g.append(pane(0.36, 0.40, (0, -0.66, 0.84), -2))
    return join(g).on_vertices()


def racer(color=RED, number=7, stripe=CREAM):
    """小賽車：車頭朝 +y，長 2.1"""
    def body(p):
        a = weld(block(p, (0, 0, 0.32), (0.40, 1.02, 0.15), 0.13), ball(p, (0, 0.62, 0.36), (0.40, 0.46, 0.17)), 0.10)
        a = weld(a, ball(p, (0, -0.22, 0.52), (0.31, 0.56, 0.27)), 0.09)
        a = weld(a, block(p, (0, -0.90, 0.44), (0.36, 0.16, 0.11), 0.08), 0.08)
        for y in (-0.62, 0.62):
            q = p - [0, y, 0.24]
            a = cut(a, np.maximum(np.hypot(q[:, 1], q[:, 2]) - 0.275, 0.24 - np.abs(q[:, 0])), 0.03)
        return a
    g = carve(body, (-0.6, -1.3, 0.05), (0.6, 1.3, 1.0), 0.042, 'gloss')
    # 條紋和車窗：先沿著邊界切開再上色，線才會是直的
    X, Y, Z_ = np.eye(3)
    g = split(g, [(X, x) for x in (-0.21, -0.17, -0.092, 0.092, 0.17, 0.21)] + [(Y, y) for y in (-0.70, -0.29, -0.23, 0.30)] + [(Z_, z) for z in (0.585, 0.715)])

    def which(p, n):
        x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        glass = (z > 0.585) & (z < 0.715) & (y > -0.70) & (y < 0.30) & ~((x > 0.17) & (x < 0.21)) & ~((y > -0.29) & (y < -0.23))
        return np.where(glass, 2, np.where(x < 0.092, 1, 0))
    out = [patch(g, which, [coat(color, 'gloss'), coat(stripe, 'gloss'), coat('#1f2a36', 'gloss')])]
    for y in (-0.62, 0.62):
        for s in (-1, 1):
            t = lathe([(0, -0.09), (0.21, -0.09), (0.245, -0.06), (0.245, 0.06), (0.21, 0.09), (0.15, 0.09), (0.145, 0.07), (0, 0.07)], 22, 'clay', coat('#26262a', 'clay')).turn(s * np.pi / 2, 1).move(s * 0.355, y, 0.245)
            out += [t, lathe([(0, 0), (0.14, 0), (0.13, 0.02), (0.05, 0.03), (0, 0.045)], 12, 'gloss', coat('#d9dbe0', 'gloss')).turn(s * np.pi / 2, 1).move(s * 0.42, y, 0.245)]
    p, f = kit.ico(1)
    for x in (-0.24, 0.24):
        out += [mesh(p * [0.075, 0.05, 0.055] + V(x, 1.0, 0.36), f, 'gloss', 180, coat('#fff4d6', 'gloss', 1.1)), mesh(p * [0.075, 0.03, 0.04] + V(x, -1.055, 0.45), f, 'gloss', 180, coat('#b3261c', 'gloss'))]
    out += [slab((-0.40, -1.10, 0.68), (0.40, -0.88, 0.72), color, 'gloss', 0.015), slab((-0.30, -1.0, 0.50), (-0.26, -0.94, 0.70), color, 'gloss', 0.008), slab((0.26, -1.0, 0.50), (0.30, -0.94, 0.70), color, 'gloss', 0.008)]
    disc = join([kit.plate(Point(0, 0).buffer(0.17, 10), -0.012, 0.0, 'gloss', coat(CREAM, 'gloss')), rig.letters(str(number), 0.22, 0.016, 0.012, coat('#23262b', 'clay'))])
    for s in (-1, 1):
        out.append(disc.copy().scale(0.8).turn(s * np.pi / 2).move(s * 0.408, 0.05, 0.36))
    return join(out).on_vertices()


# ── 泰迪熊、小鴨、恐龍、機器人 ──
def teddy(s=1.0, fur='#b0794a', bow=RED):
    """坐著的泰迪熊，臉朝 -y，高大約 6"""
    def body(p):
        a = weld(ball(p, (0, 0.05, 1.75), (1.32, 1.14, 1.62)), ball(p, (0, -0.10, 4.05), (1.30, 1.16, 1.14)), 0.28)
        for x in (-1, 1):
            a = weld(a, ball(p, (x * 1.02, 0.05, 5.02), (0.50, 0.26, 0.50)), 0.12)
            a = weld(a, chain(p, [(x * 1.02, -0.10, 2.72), (x * 1.62, -0.55, 2.10), (x * 1.55, -1.25, 1.52)], [0.42, 0.44, 0.50], 0.1), 0.16)
            a = weld(a, chain(p, [(x * 0.78, -0.35, 0.72), (x * 1.18, -1.60, 0.62), (x * 1.26, -2.25, 0.70)], [0.66, 0.60, 0.66], 0.1), 0.18)
        a = weld(a, ball(p, (0, -1.06, 3.76), (0.60, 0.48, 0.46)), 0.10)
        return a + 0.018 * kit.N0(p, 3.4, 2)
    g = carve(body, (-2.4, -3.2, -0.1), (2.4, 1.5, 5.8), 0.135, 'cloth', scale=1.4)
    k, cream, dark = coat(fur, 'cloth'), coat('#e9cfa4', 'cloth'), coat('#7f5230', 'cloth')

    def paint(p, n):
        c = np.broadcast_to(k, p.shape) * (0.93 + 0.14 * kit.N0(p, 1.7, 3))[:, None]
        snout = smooth(1.12, 1.02, np.linalg.norm((p - [0, -1.10, 3.74]) / [0.66, 0.56, 0.50], axis=1))
        tummy = smooth(1.05, 0.95, np.linalg.norm((p - [0, -1.0, 1.75]) / [0.92, 0.7, 1.10], axis=1))
        ear = smooth(0.36, 0.30, np.minimum(np.hypot(p[:, 0] - 1.02, p[:, 2] - 5.02), np.hypot(p[:, 0] + 1.02, p[:, 2] - 5.02))) * (n[:, 1] < -0.4) * smooth(0.62, 0.70, np.abs(p[:, 0])) * smooth(4.78, 4.86, p[:, 2])
        foot = smooth(0.46, 0.40, np.minimum(np.hypot(p[:, 0] - 1.26, p[:, 2] - 0.72), np.hypot(p[:, 0] + 1.26, p[:, 2] - 0.72))) * (p[:, 1] < -2.45)
        c = blend(np.maximum(np.maximum(snout, tummy * 0.9), np.maximum(ear, foot)), c, cream)
        seam = np.exp(-(p[:, 0] / 0.022) ** 2) * (p[:, 1] < -0.4) * (p[:, 2] > 0.6) * (p[:, 2] < 3.2)
        return blend(seam * 0.7, c, dark)
    out = [dye(g, paint)]
    q, f = kit.ico(2)
    for x in (-0.46, 0.46):
        out += [mesh(q * [0.135, 0.10, 0.15] + V(x, -1.13, 4.26), f, 'gloss', 180, coat('#17120f', 'gloss')), mesh(q * 0.034 + V(x - 0.045, -1.235, 4.32), f, 'gloss', 180, coat('#ffffff', 'gloss', 1.3))]
        a = np.linspace(-0.6, 0.6, 5)
        out.append(tube(np.column_stack([x + 0.17 * np.sin(a), 0 * a - 1.08, 4.50 + 0.05 * np.cos(a * 2)]), 0.022, 5, 'cloth', dark, caps=None))
    out.append(mesh(q * [0.21, 0.13, 0.145] + V(0, -1.55, 3.98), f, 'gloss', 180, coat('#2b1a14', 'gloss')))
    t = np.linspace(0, 1, 7)
    out += [tube(np.array([(0, -1.60, 3.86), (0, -1.585, 3.66)]), 0.022, 5, 'cloth', dark, caps=None)] + [tube(np.column_stack([s2 * 0.26 * t, -1.585 + 0.16 * t**2, 3.66 - 0.09 * np.sin(np.pi * t * 0.85)]), 0.022, 5, 'cloth', dark, caps=None) for s2 in (-1, 1)]
    # 領結
    red = coat(bow, 'cloth')
    for x in (-1, 1):
        fn = lambda p, x=x: weld(ball(p, (x * 0.50, 0, 0.0), (0.36, 0.16, 0.34)), ball(p, (x * 0.16, 0, 0), (0.18, 0.13, 0.13)), 0.10) + 0.03 * np.cos(p[:, 2] * 22) * np.abs(p[:, 0])
        out.append(carve(fn, (-1.0, -0.4, -0.5), (1.0, 0.4, 0.5), 0.07, 'cloth', red).move(0, -1.22, 2.98))
    out.append(mesh(q * [0.15, 0.16, 0.16] + V(0, -1.32, 2.98), f, 'cloth', 180, red * 0.85))
    return join(out).scale(s).on_vertices()


def duck(s=1.0):
    """黃色小鴨，臉朝 -y"""
    def body(p):
        a = weld(ball(p, (0, 0.05, 0.62), (0.80, 1.02, 0.62)), ball(p, (0, 0.95, 1.02), (0.30, 0.34, 0.24)), 0.35)
        a = weld(a, ball(p, (0, -0.42, 1.62), 0.62), 0.16)
        for x in (-1, 1):
            a = weld(a, ball(p, (x * 0.78, 0.16, 0.78), (0.14, 0.52, 0.32)), 0.08)
        return cut(a, p[:, 2] - 0.06, 0.05)
    g = [carve(body, (-1.1, -1.3, 0.0), (1.1, 1.5, 2.4), 0.10, 'gloss', coat('#f3bf2c', 'gloss'))]
    beak = lambda p: weld(ball(p, (0, -1.08, 1.60), (0.27, 0.30, 0.075)), ball(p, (0, -1.02, 1.50), (0.21, 0.24, 0.06)), 0.03)
    g.append(carve(beak, (-0.4, -1.5, 1.35), (0.4, -0.7, 1.8), 0.05, 'gloss', coat('#e2662a', 'gloss')))
    q, f = kit.ico(2)
    for x in (-0.27, 0.27):
        g += [mesh(q * [0.075, 0.05, 0.10] + V(x, -0.965, 1.80), f, 'gloss', 180, coat('#16161a', 'gloss')), mesh(q * 0.022 + V(x - 0.02, -1.012, 1.84), f, 'gloss', 180, coat('#ffffff', 'gloss', 1.3))]
    return join(g).scale(s).on_vertices()


def dino(s=1.0, color='#6f9f58'):
    """長脖子的恐龍，頭朝 -y，高大約 5"""
    def body(p):
        a = weld(ball(p, (0, 0, 1.75), (0.86, 1.45, 0.92)), chain(p, [(0, -0.9, 2.1), (0, -1.75, 3.0), (0, -1.95, 4.0), (0, -2.0, 4.6)], [0.62, 0.40, 0.31, 0.30], 0.2), 0.4)
        a = weld(a, ball(p, (0, -2.40, 4.72), (0.34, 0.58, 0.31)), 0.18)
        a = weld(a, chain(p, [(0, 1.0, 1.75), (0, 2.2, 1.35), (0, 3.4, 0.75), (0.25, 4.3, 0.55)], [0.66, 0.42, 0.24, 0.07], 0.2), 0.35)
        for x in (-1, 1):
            for y in (-0.72, 0.78):
                a = weld(a, chain(p, [(x * 0.52, y, 1.3), (x * 0.60, y - 0.03, 0.42), (x * 0.60, y - 0.06, 0.20)], [0.36, 0.28, 0.33], 0.05), 0.12)
        return cut(a, p[:, 2] - 0.03, 0.04)
    g = carve(body, (-1.3, -3.2, -0.05), (1.3, 4.6, 5.3), 0.115, 'painted')
    k, spot, belly = coat(color), coat('#4a7a48'), coat('#dfe0ae')

    def paint(p, n):
        c = blend(smooth(0.15, 0.30, kit.N0(p + 3, 1.1, 1)) * (n[:, 2] > -0.1), k, spot)
        return blend(smooth(-0.35, -0.70, n[:, 2]) * (p[:, 2] > 0.7), c, belly)
    out = [dye(g, paint)]
    q, f = kit.ico(2)
    for x in (-1, 1):
        out += [mesh(q * [0.05, 0.085, 0.095] + V(x * 0.295, -2.52, 4.86), f, 'gloss', 180, coat('#17150f', 'gloss')), mesh(q * 0.022 + V(x * 0.34, -2.555, 4.90), f, 'gloss', 180, coat('#ffffff', 'gloss', 1.3))]
    for y, z, r in ((-1.62, 2.95, 0.2), (-1.12, 2.62, 0.26), (-0.55, 2.72, 0.30), (0.05, 2.76, 0.32), (0.65, 2.62, 0.30), (1.22, 2.32, 0.25), (1.8, 1.98, 0.20), (2.4, 1.6, 0.15)):
        out.append(kit.plate(Polygon([(-r, -0.05), (r, -0.05), (0.03, r * 1.5), (-0.03, r * 1.5)]), -0.05, 0.05, 'painted', coat(CORAL)).turn(np.pi / 2).move(0, y, z - 0.10))
    return join(out).scale(s).on_vertices()


def robot(s=1.0, a='#8fa8b4', b=RED):
    """鐵皮機器人，臉朝 -y，高大約 4"""
    m = lambda lo, hi, c, bev=0.06: slab(lo, hi, c, 'gloss', bev)
    g = [m((-0.80, -0.50, 1.15), (0.80, 0.50, 2.65), a, 0.10), m((-0.62, -0.42, 2.85), (0.62, 0.42, 3.80), a, 0.12), tube(np.array([(0, 0, 2.62), (0, 0, 2.88)]), 0.28, 14, 'gloss', coat('#5c666e', 'gloss')), m((-0.58, -0.56, 1.75), (0.58, -0.48, 2.45), CREAM, 0.04), m((-0.44, -0.47, 2.98), (0.44, -0.40, 3.16), '#33393f', 0.03)]
    for x in (-0.28, 0.28):
        g += [lathe([(0, 0), (0.17, 0), (0.17, 0.07), (0.12, 0.09)], 16, 'gloss', coat(b, 'gloss')).turn(np.pi / 2, 0).move(x, -0.42, 3.46), lathe([(0, 0), (0.115, 0), (0.08, 0.045), (0, 0.06)], 14, 'glow', hexa('#ffe9a8') * 0.8).turn(np.pi / 2, 0).move(x, -0.49, 3.46)]
    for x in np.linspace(-0.34, 0.34, 5):
        g.append(m((x - 0.022, -0.485, 2.99), (x + 0.022, -0.468, 3.15), CREAM, 0.004))
    g += [lathe([(0, 0), (0.19, 0), (0.19, 0.03), (0, 0.03)], 18, 'gloss', coat('#ffffff', 'gloss')).turn(np.pi / 2, 0).move(-0.28, -0.555, 2.10), m((-0.29, -0.60, 2.09), (-0.16, -0.575, 2.11), b, 0.004).turn(0.6, 1, (-0.28, 0, 2.10))]
    for i, c in enumerate((RED, MUSTARD, GREEN)):
        g.append(lathe([(0, 0), (0.08, 0), (0.075, 0.04), (0, 0.055)], 12, 'gloss', coat(c, 'gloss')).turn(np.pi / 2, 0).move(0.12 + i * 0.18, -0.555, 2.26))
    g.append(m((0.05, -0.59, 1.86), (0.50, -0.545, 1.98), TEAL, 0.012))
    for x in (-1, 1):
        g += [tube(np.array([(x * 0.78, 0, 2.38), (x * 1.02, 0, 2.38)]), 0.20, 14, 'gloss', coat(b, 'gloss'))]
        t = np.linspace(0, 1, 9)
        g.append(tube(np.column_stack([x * (1.06 + 0.10 * np.sin(t * 2)), -0.55 * t, 2.38 - 1.0 * t]), 0.13 + 0.022 * (np.arange(9) % 2), 12, 'gloss', coat('#c9ced2', 'gloss'), caps=None))
        w = np.linspace(0.6, 2 * np.pi - 0.6, 11)
        g.append(tube(np.column_stack([np.full(11, x * 1.15), -0.72 - 0.17 * np.cos(w), 1.28 - 0.17 * np.sin(w)]), 0.055, 8, 'gloss', coat(b, 'gloss')))
        g += [tube(np.array([(x * 0.40, 0, 0.35), (x * 0.40, 0, 1.2)]), 0.20, 12, 'gloss', coat('#c9ced2', 'gloss')), m((x * 0.40 - 0.30, -0.52, 0.0), (x * 0.40 + 0.30, 0.36, 0.40), b, 0.10)]
    g += [tube(np.array([(0, 0, 3.78), (0, 0, 4.15)]), 0.03, 6, 'gloss', coat('#c9ced2', 'gloss')), mesh(kit.ico(1)[0] * 0.10 + V(0, 0, 4.2), kit.ico(1)[1], 'gloss', 180, coat(b, 'gloss'))]
    for x in (-1, 1):
        g.append(lathe([(0, 0), (0.18, 0), (0.18, 0.06), (0.09, 0.10), (0, 0.10)], 12, 'gloss', coat(b, 'gloss')).turn(x * np.pi / 2, 1).move(x * 0.61, 0, 3.4))
    # 背後的發條
    g += [tube(np.array([(0, 0.48, 1.9), (0, 0.95, 1.9)]), 0.06, 8, 'gloss', coat(MUSTARD, 'gloss')), kit.plate(shapely.unary_union([Point(x * 0.26, 0).buffer(0.26, 8).difference(Point(x * 0.26, 0).buffer(0.12, 8)) for x in (-1, 1)] + [rect(-0.12, -0.07, 0.12, 0.07)]), -0.05, 0.05, 'gloss', coat(MUSTARD, 'gloss')).move(0, 0.95, 1.9)]
    return join(g).scale(s).on_vertices()


# ── 唱片機 ──
def record(R=2.6, seed=0):
    """唱片：上面是 z=0，中間貼著標籤。溝紋用深淺不同的圈圈"""
    rng = np.random.default_rng(seed)
    a = np.linspace(0, 2 * np.pi, 73)
    out = []
    r = np.r_[0.98, np.linspace(1.02, R - 0.10, 22), R - 0.03, R]
    k = rng.uniform(0.75, 1.5, len(r))
    k[::5] = 2.3
    z = np.zeros(len(r))
    z[-1] = -0.03
    # 一條一條的反光：轉起來才看得出來
    shine = 1 + 0.9 * np.exp(-((a[None] - 0.9) % np.pi - 0.0) ** 2 / 0.05) + 0.9 * np.exp(-((a[None] - 0.9) % np.pi - np.pi) ** 2 / 0.05)
    p = np.stack([r[:, None] * np.cos(a), r[:, None] * np.sin(a), z[:, None] + 0 * a], -1)
    s = upward(surface(p, 'gloss'))
    s.tint = (coat('#1b1b1f', 'gloss') * (k[:, None] * shine)[..., None]).reshape(-1, 3)
    out.append(s)
    out.append(lathe([(R - 0.03, -0.10), (R, -0.07), (R, -0.03)], 72, 'gloss', coat('#141416', 'gloss')))
    lab = [(Point(0, 0).buffer(1.0, 24).difference(Point(0, 0).buffer(0.09, 8)), CORAL, 0.006), (Point(0, 0).buffer(0.93, 24).difference(Point(0, 0).buffer(0.88, 24)), CREAM, 0.012), (Point(0, 0).buffer(0.30, 16).difference(Point(0, 0).buffer(0.09, 8)), CREAM, 0.012)]
    out += [lay(q, 0.0, c, h, 'painted') for q, c, h in lab]
    out += [rig.letters('彈珠進行曲', 0.19, 0.0, 0.004, coat(CREAM, 'clay')).turn(-np.pi / 2, 0).move(0, 0.56, 0.016), rig.letters('三十三轉', 0.13, 0.0, 0.002, coat(CREAM, 'clay')).turn(-np.pi / 2, 0).move(0, -0.52, 0.016)]
    out += [lay(shapely.affinity.translate(star(0.09), x, 0.0), 0.0, MUSTARD, 0.014) for x in (-0.60, 0.60)]
    return join(out)


def tonearm(long=2.9, high=0.55):
    """唱臂：轉軸在原點，順著 +y 伸出去，唱頭在盡頭往下"""
    m = coat('#d6d9dd', 'gloss')
    t = np.linspace(0, 1, 12)
    p = np.column_stack([0.16 * np.sin(t * np.pi), -0.75 + t * (long + 0.75), np.full(12, high)])
    g = [tube(p, 0.055, 10, 'gloss', m), tube(np.array([(0, -0.72, high), (0, -1.05, high)]), 0.17, 16, 'gloss', coat('#3a3d42', 'gloss')), slab((-0.17, long - 0.10, high - 0.26), (0.17, long + 0.42, high + 0.06), '#2b2d31', 'gloss', 0.05), slab((-0.03, long + 0.02, high - 0.40), (0.03, long + 0.16, high - 0.24), CORAL, 'gloss', 0.01)]
    return join(g).on_vertices()


def tonearm_base():
    m = coat('#c9ccd1', 'gloss')
    return join([lathe([(0, 0), (0.44, 0), (0.43, 0.07), (0.30, 0.10), (0.30, 0.40), (0.24, 0.44), (0.24, 0.66), (0.16, 0.72), (0, 0.72)], 26, 'gloss', m)]).on_vertices()


def knob(r=0.26, h=0.2, color='#d9b45c', at=0.7):
    return join([lathe([(0, 0), (r * 1.25, 0), (r * 1.22, 0.025), (r, 0.03), (r * 0.95, h - 0.02), (r * 0.88, h), (0, h)], 24, 'gloss', coat(color, 'gloss')), slab((-0.018, r * 0.15, h - 0.004), (0.018, r * 0.82, h + 0.012), '#2a2a2e', 'gloss', 0.004).turn(at)]).on_vertices()


# ── 木琴 ──
RAINBOW = ('#cf3b2e', '#e5702f', '#ecb02d', '#8fae3f', '#3f9b6c', '#2f94a8', '#3f6fb4', '#7d5aa6')


def key(w, d, t, color, n=0):
    """一根琴鍵：中心在原點，上面是 z=0。w 是左右"""
    g = [box((-w / 2, -d / 2, -t), (w / 2, d / 2, 0), 'gloss', coat(color, 'gloss'), 0.07)]
    for x in (-w * 0.5 + 0.34, w * 0.5 - 0.34):
        g.append(lathe([(0, 0), (0.10, 0), (0.085, 0.012), (0, 0.018)], 12, 'gloss', coat('#e4e2dc', 'gloss')).move(x, 0, 0))
    if n:
        g.append(rig.letters(str(n), 0.34, 0.0, 0.012, coat(CREAM, 'clay')).turn(-np.pi / 2, 0).move(0, 0, 0.012))
    return join(g).on_vertices()


def mallet(l=4.4, color=RED):
    """琴槌：頭在原點，柄往 +x"""
    p, f = kit.ico(3)
    return join([mesh(p * [0.40, 0.40, 0.40], f, 'gloss', 180, coat(color, 'gloss')), tube(np.array([(0.3, 0, 0), (l, 0, 0)]), [0.065, 0.085], 10, 'wood', coat(BEECH, 'wood'), caps='wood')]).on_vertices()


# ── 彈珠台 ──
def bumper(r=0.46, h=0.62, color=RED, seed=0):
    """一撞就彈開的蘑菇"""
    g = [lathe([(0, 0), (r * 1.16, 0), (r * 1.16, 0.05), (r * 1.02, 0.09), (r, 0.12)], 26, 'gloss', coat(CREAM, 'gloss')), lathe([(r * 0.86, 0.10), (r * 0.86, h - 0.12)], 26, 'gloss', coat(CREAM, 'gloss')), lathe([(r * 1.01, 0.12), (r * 1.05, 0.19), (r * 1.01, 0.26), (r * 0.86, 0.26)], 26, 'clay', coat('#c8372b', 'clay')),
         lathe([(r * 0.86, h - 0.14), (r * 1.18, h - 0.12), (r * 1.20, h - 0.04), (r * 1.06, h + 0.05), (r * 0.6, h + 0.10), (0, h + 0.11)], 26, 'gloss', coat(color, 'gloss'))]
    g += [lay(star(r * 0.56), h + 0.105, CREAM, 0.012, 'gloss'), lay(Point(0, 0).buffer(r * 0.17, 8), h + 0.105, color, 0.024, 'gloss')]
    for q in np.arange(6) * np.pi / 3 + 0.3:
        g.append(mesh(kit.ico(1)[0] * 0.055 + V(np.cos(q) * r * 0.98, np.sin(q) * r * 0.98, h + 0.012), kit.ico(1)[1], 'glow', 180, hexa('#ffd98a') * 0.9))
    return join(g).on_vertices()


def bat(long=1.7, r0=0.26, r1=0.15, h=0.34, color=CREAM, rubber=RED):
    """彈珠台的撥桿：轉軸在原點，順著 +x；底下是 z=0"""
    q = shapely.unary_union([Point(0, 0).buffer(r0, 12), Point(long, 0).buffer(r1, 12)]).convex_hull
    lift = lambda part: part.turn(-np.pi / 2, 0)
    g = [lift(kit.plate(q, -h, -0.02, 'gloss', coat(color, 'gloss'), 40)), lift(kit.plate(q.buffer(0.045, 6).difference(q.buffer(-0.02)), -h * 0.78, -h * 0.30, 'clay', coat(rubber, 'clay'), 40)), lathe([(0, 0), (0.12, 0), (0.10, 0.05), (0, 0.06)], 14, 'gloss', coat(MUSTARD, 'gloss')).move(0, 0, h)]
    return join(g).on_vertices()


def bat_shape(long=1.7, r0=0.31, r1=0.20):
    return shapely.unary_union([Point(0, 0).buffer(r0, 5), Point(long, 0).buffer(r1, 4)]).convex_hull


def extrude(solid, shape, z0, z1, mat, f=None):
    """平面上的輪廓往上拉成碰撞用的柱體。`f`：把 (x, y, z) 換到世界上"""
    q = np.array(shapely.geometry.polygon.orient(shape).exterior.coords)[:-1]
    n = len(q)
    c = q.mean(0)
    p = np.vstack([np.column_stack([q, np.full(n, z0)]), np.column_stack([q, np.full(n, z1)]), [[c[0], c[1], z1]], [[c[0], c[1], z0]]])
    i = np.arange(n)
    j = (i + 1) % n
    p = p if f is None else np.array([f(*r) for r in p])
    solid.add(p, np.concatenate([np.column_stack([i, j, j + n]), np.column_stack([i, j + n, i + n]), np.column_stack([i + n, j + n, np.full(n, 2 * n)]), np.column_stack([j, i, np.full(n, 2 * n + 1)])]), mat)


# ── 手足球 ──
def kicker(color=RED, shorts=CREAM, skin='#e8b88c', hair='#3d2a1e'):
    """手足球的球員：桿子穿過胸口（原點），腳底在 z=-0.98，面朝 +y"""
    p, f = kit.ico(2)
    c = lambda q: coat(q, 'painted')
    body = kit.plate(Polygon([(-0.20, -0.30), (0.20, -0.30), (0.27, 0.05), (0.25, 0.20), (-0.25, 0.20), (-0.27, 0.05)]), -0.13, 0.13, 'painted', c(color), 30)
    g = [body, slab((-0.20, -0.13, -0.50), (0.20, 0.13, -0.28), shorts, bevel=0.03), slab((-0.17, -0.10, -0.80), (0.17, 0.10, -0.48), skin, bevel=0.03), slab((-0.20, -0.13, -0.98), (0.20, 0.17, -0.78), '#2a2c31', bevel=0.04),
         mesh(p * [0.155, 0.155, 0.175] + V(0, 0.0, 0.40), f, 'painted', 180, c(skin)), tube(np.array([(0, 0, 0.18), (0, 0, 0.28)]), 0.075, 10, 'painted', c(skin), caps=None)]
    h = mesh(p * [0.168, 0.168, 0.188] + V(0, -0.012, 0.415), f, 'painted', 180, c(hair))
    m = h.p[h.f].mean(1)
    g.append(h.only((m[:, 2] > 0.47) | ((m[:, 1] < -0.02) & (m[:, 2] > 0.33))))
    for x in (-0.055, 0.055):
        g.append(mesh(p * [0.018, 0.012, 0.022] + V(x, 0.148, 0.42), f, 'gloss', 180, coat('#1d1a18', 'gloss')))
    for x in (-1, 1):
        g += [slab((x * 0.27 - 0.055, -0.07, -0.24), (x * 0.27 + 0.055, 0.07, 0.16), color, bevel=0.025), slab((x * 0.27 - 0.045, -0.06, -0.33), (x * 0.27 + 0.045, 0.06, -0.24), skin, bevel=0.02)]
    g.append(tube(np.array([(-0.31, 0, 0), (0.31, 0, 0)]), 0.075, 12, 'gloss', coat('#c9ccd1', 'gloss'), caps='gloss'))
    return join(g).on_vertices()


def foos_rod(xs, half, color=RED, handle=None, grip=1):
    """一根桿子：`xs` 每個球員站在哪，`half` 桌子內側到中線多寬；`grip`：把手在哪一邊"""
    g = [tube(np.array([(-half - 1.5, 0, 0), (half + 1.5, 0, 0)]), 0.055, 10, 'gloss', coat('#d5d8dc', 'gloss'), caps='gloss')]
    one = kicker(color, CREAM if color != CREAM else NAVY)
    g += [one.copy().move(x, 0, 0) for x in xs]
    g += [tube(np.array([(s * (half + 0.34), 0, 0), (s * (half + 0.50), 0, 0)]), 0.12, 12, 'clay', coat('#2a2a2d', 'clay'), caps='clay') for s in (-1, 1)]
    a = grip * (half + 1.45)
    g.append(tube(np.array([(a, 0, 0), (a + grip * 0.10, 0, 0), (a + grip * 0.55, 0, 0), (a + grip * 0.95, 0, 0), (a + grip * 1.02, 0, 0)]), [0.12, 0.15, 0.13, 0.15, 0.10], 14, 'gloss', coat(handle or color, 'gloss'), caps='gloss'))
    return join(g).on_vertices()


# ── 火箭 ──
def rocket(color=RED, band=TEAL):
    """鐵皮火箭：尾翼站在 z=0，艙門在 -y 那一面的底下，高 7.4"""
    prof = [(0.50, 0.72), (0.86, 0.98), (1.06, 1.7), (1.16, 2.7), (1.14, 3.8), (1.00, 4.9), (0.76, 5.85), (0.44, 6.65), (0.13, 7.2), (0, 7.28)]
    q = spline(np.array([(r, 0, z) for r, z in prof]), step=0.16)
    body = lathe([(p[0], p[2]) for p in q], 36, 'gloss', 1.0, 80)
    z = body.p[:, 2]
    c = np.where((z > 5.25)[:, None], coat(color, 'gloss'), coat(CREAM, 'gloss'))
    c = np.where(((z > 2.05) & (z < 2.42))[:, None], coat(band, 'gloss'), c)
    c = np.where((z < 1.15)[:, None], coat(color, 'gloss'), c)
    body.tint = c
    g = [body, lathe([(0, 0.40), (0.62, 0.40), (0.46, 0.74), (0, 0.74)], 28, 'gloss', coat('#4a4e55', 'gloss')), tube(np.array([(0, 0, 7.2), (0, 0, 7.75)]), [0.03, 0.02], 6, 'gloss', coat('#c9ccd1', 'gloss')), mesh(kit.ico(1)[0] * 0.075 + V(0, 0, 7.78), kit.ico(1)[1], 'gloss', 180, coat(MUSTARD, 'gloss'))]
    fin = Polygon([(0.70, 0.95), (1.00, 1.55), (1.10, 2.55), (1.55, 1.95), (1.86, 0.95), (1.90, 0.0), (1.62, 0.0), (1.50, 0.55), (1.10, 0.85)]).buffer(0.05).buffer(-0.05)
    for a in (np.pi / 4, 3 * np.pi / 4, 5 * np.pi / 4, 7 * np.pi / 4):
        g.append(kit.plate(fin, -0.07, 0.07, 'gloss', coat(color, 'gloss'), 30).turn(a))
    # 鉚釘
    p, f = kit.ico(0)
    for zz, r in ((5.25, 0.945), (2.48, 1.152), (1.98, 1.10)):
        g += [mesh(p * 0.028 + V(np.cos(t) * r, np.sin(t) * r, zz), f, 'gloss', 180, coat('#d9c27c', 'gloss')) for t in np.arange(20) * np.pi / 10]
    # 圓窗：裡面有人往外看
    for a in (0, np.pi):
        w = [lathe([(0.30, 0), (0.43, 0), (0.43, 0.10), (0.36, 0.14), (0.30, 0.10)], 24, 'gloss', coat(MUSTARD, 'gloss')), lathe([(0, 0.02), (0.31, 0.02)], 20, 'gloss', coat('#27414f', 'gloss'))]
        q = join(w).turn(np.pi / 2, 0).move(0, -1.09, 3.95)
        if a == 0:
            q = join([q, peg(SKY, 'cap', s=0.62).move(0, -1.03, 3.52)])
        g.append(q.turn(a))
    # 艙門
    door_ = rect(-0.46, 0.0, 0.46, 0.75).union(Point(0, 0.75).buffer(0.46, 12))
    bend = lambda p: np.column_stack([p[:, 0], p[:, 1] - np.sqrt(np.maximum(1.10**2 - p[:, 0] ** 2, 0)), p[:, 2]])
    ring = kit.finer(kit.plate(door_.buffer(0.10).difference(door_), -0.12, 0.05, 'gloss', coat(MUSTARD, 'gloss')), 0.3).warp(bend)
    hole = kit.finer(kit.plate(door_, -0.055, 0.0, 'gloss', V(0.012, 0.012, 0.016)), 0.3).warp(bend)
    g += [ring.move(0, 0, 0.62), hole.move(0, 0, 0.62)]
    return join(g).on_vertices()


# ── 書桌和牆上的東西 ──
def globe(r=1.75):
    """地球儀"""
    p, f = kit.ico(4)
    m = mesh(p * r, f, 'gloss', 180)
    k = kit.N0(m.p / r * 1.25 + 7.3, 1.0, 5)
    land = smooth(0.06, 0.10, k)
    m.tint = blend(land, coat('#3d86ae', 'gloss'), blend(smooth(0.2, 0.42, k), coat('#8db25a', 'gloss'), coat('#dcb76a', 'gloss')))
    ice = smooth(0.90, 0.93, np.abs(m.p[:, 2]) / r)
    m.tint = blend(ice, m.tint, coat('#f6f8f6', 'gloss'))
    m.turn(0.41, 1)
    a = np.linspace(-1.75, 1.75, 25)
    g = [m, tube(np.column_stack([np.cos(a) * (r + 0.16), 0 * a, np.sin(a) * (r + 0.16)]), 0.07, 8, 'gloss', coat('#c39a45', 'gloss'), up=(0, 1, 0)).turn(0.41, 1)]
    g += [lathe([(0, 0), (1.05, 0), (1.10, 0.10), (0.9, 0.26), (0.28, 0.38), (0.16, 0.62), (0.22, 0.85), (0.12, 1.0), (0, 1.0)], 28, 'wood', coat(WALNUT, 'wood')).move(0, 0, -r - 1.08)]
    return join(g).move(0, 0, r + 1.08).on_vertices()


def lamp(color=MUSTARD, on=False):
    """桌燈：底座在原點，燈頭往 +x 伸"""
    k = coat(color, 'gloss')
    m = coat('#caa45a', 'gloss')
    a, b, c = V(0, 0, 0.3), V(-1.6, 0, 4.9), V(1.9, 0, 7.9)
    g = [lathe([(0, 0), (1.45, 0), (1.5, 0.12), (1.3, 0.30), (0.3, 0.42), (0, 0.44)], 32, 'gloss', k)]
    for y in (-0.16, 0.16):
        g += [tube(np.array([a + [0, y, 0], b + [0, y, 0]]), 0.075, 8, 'gloss', m), tube(np.array([b + [0, y, 0], c + [0, y, 0]]), 0.075, 8, 'gloss', m)]
    for q in (a, b, c):
        g.append(tube(np.array([q - [0, 0.28, 0], q + [0, 0.28, 0]]), 0.19, 14, 'gloss', k, caps='gloss'))
    shade = [(0.30, 0.0), (0.40, -0.25), (0.62, -0.75), (1.30, -1.75)]
    out = lathe([(r, -z) for r, z in shade], 32, 'gloss', k)
    inn = lathe([(r - 0.03, -z) for r, z in shade], 32, 'gloss', coat('#fbf6e6', 'gloss'))
    inn.f, inn.n = inn.f[:, ::-1], -inn.n
    head = join([out, inn, lathe([(0, -0.02), (0.30, -0.02)], 16, 'gloss', k), mesh(kit.ico(2)[0] * 0.42 + V(0, 0, 0.92), kit.ico(2)[1], 'glow' if on else 'gloss', 180, hexa('#ffe8b8') * 0.9)])
    head = head.turn(np.pi, 0).turn(-0.55, 1).move(*(c + V(0.15, 0, -0.1)))
    return join(g + [head]).on_vertices()


def balloon(color=RED, s=1.0, seed=0):
    """熱氣球吊飾：吊點在原點"""
    prof = spline(np.array([(0.30, 0, -3.15), (0.62, 0, -2.6), (1.25, 0, -1.75), (1.42, 0, -1.1), (1.15, 0, -0.45), (0.6, 0, -0.10), (0.0, 0, 0.0)]), step=0.18)
    g = lathe([(p[0], p[2]) for p in prof], 32, 'gloss', 1.0, 80)
    q = (np.arctan2(g.p[:, 1], g.p[:, 0]) + np.pi) / (2 * np.pi) * 8
    g.tint = np.where((np.floor(q - 1e-6) % 2 == 0)[:, None], coat(color, 'gloss'), coat(CREAM, 'gloss'))
    out = [g, slab((-0.30, -0.30, -4.35), (0.30, 0.30, -3.85), '#b98850', 'cloth', 0.05), slab((-0.33, -0.33, -3.88), (0.33, 0.33, -3.80), '#8c5f34', 'cloth', 0.02), peg(TEAL, 'hair', s=0.62).move(0, 0, -4.20)]
    out += [tube(np.array([(x * 0.28, y * 0.28, -3.84), (x * 0.24, y * 0.24, -3.05)]), 0.018, 5, 'cloth', coat(CREAM, 'cloth'), caps=None) for x in (-1, 1) for y in (-1, 1)]
    return join(out).scale(s).on_vertices()


def mobile(high, seed=0):
    """從天花板吊下來的吊飾：熱氣球、雲、星星。吊點在原點（天花板），`high` 是繩子多長"""
    line = lambda a, b: tube(np.array([a, b]), 0.022, 5, 'cloth', coat('#d9cdb8', 'cloth'), caps=None)
    g = [line((0, 0, 0), (0, 0, -high)), tube(np.array([(-4.4, 0, -high), (4.4, 0, -high)]), 0.09, 8, 'wood', coat(BEECH, 'wood'), caps='wood'), tube(np.array([(0, -4.0, -high - 0.2), (0, 4.0, -high - 0.2)]), 0.09, 8, 'wood', coat(BEECH, 'wood'), caps='wood')]

    def flat_(shape, color, at):
        c = kit.plate(shape, -0.10, 0.10, 'cloth', coat(color, 'cloth'), 30).move(*at)
        return c
    for (x, y), l, thing in (((-4.2, 0), 1.6, balloon(RED, 0.9)), ((4.2, 0), 2.6, balloon(TEAL, 0.8)), ((0, 3.8), 1.4, balloon(MUSTARD, 0.7)), ((0, -3.8), 2.0, None), ((2.0, 0), 1.0, None), ((-2.0, 0), 1.2, None), ((0, 1.8), 2.2, None)):
        a = V(x, y, -high - (0.2 if x == 0 else 0))
        g.append(line(a, a - Z * l))
        g.append(thing.move(*(a - Z * l)) if thing is not None else flat_(cloud(0.8) if y < 0 or x > 0 else star(0.62), CREAM if y < 0 or x > 0 else MUSTARD, a - Z * (l + 0.6)))
    return join(g).on_vertices()


def poster(w=8.0, h=6.0, kind=0):
    """貼在牆上的兒童畫：朝 -y，中心在原點"""
    paper = {0: '#f6efdd', 1: '#26384f', 2: '#eaf1ee'}[kind]
    k = lambda s, c, y: kit.plate(s, -y, 0.0, 'clay', coat(c, 'clay'))
    g = [slab((-w / 2 - 0.25, -0.05, -h / 2 - 0.25), (w / 2 + 0.25, 0.12, h / 2 + 0.25), BEECH, 'wood', 0.05), k(rect(-w / 2, -h / 2, w / 2, h / 2), paper, 0.08)]
    q = lambda *c: Polygon(c)
    if kind == 0:         # 房子、太陽、草地
        g += [k(rect(-w / 2, -h / 2, w / 2, -h / 2 + 1.2).union(Point(-1.5, -h / 2 + 0.6).buffer(1.5)).intersection(rect(-w / 2, -h / 2, w / 2, h / 2)), '#8fb35e', 0.10), k(rect(-0.6, -1.9, 2.0, 0.2), CORAL, 0.12), k(q((-1.0, 0.1), (2.4, 0.1), (0.7, 1.6)), RED, 0.14), k(rect(0.4, -1.9, 1.1, -0.7), '#6b4327', 0.15), k(rect(-0.2, -0.9, 0.25, -0.35).union(rect(1.3, -0.9, 1.75, -0.35)), SKY, 0.15), k(Point(-2.6, 1.7).buffer(0.75), MUSTARD, 0.12)]
        g += [k(shapely.affinity.rotate(rect(-2.6 + 0.95, 1.62, -2.6 + 1.45, 1.78), a, origin=(-2.6, 1.7)), MUSTARD, 0.12) for a in range(0, 360, 40)]
        g.append(k(shapely.affinity.translate(cloud(0.55), 2.7, 2.0), SKY, 0.11))
    elif kind == 1:       # 火箭和星星
        r = shapely.unary_union([q((-0.55, -1.2), (0.55, -1.2), (0.6, 0.6), (0, 1.9), (-0.6, 0.6)), q((-0.5, -0.4), (-1.2, -1.5), (-0.5, -1.2)), q((0.5, -0.4), (1.2, -1.5), (0.5, -1.2))])
        g += [k(shapely.affinity.rotate(r, -30, origin=(0, 0)), CREAM, 0.11), k(shapely.affinity.rotate(Point(0, 0.35).buffer(0.28), -30, origin=(0, 0)), SKY, 0.13), k(shapely.affinity.rotate(q((-0.4, -1.3), (0.4, -1.3), (0.0, -2.3)), -30, origin=(0, 0)), MUSTARD, 0.11), k(Point(2.6, 1.6).buffer(0.8), '#e9d48f', 0.10), k(Point(2.9, 1.75).buffer(0.62), paper, 0.115)]
        g += [k(shapely.affinity.translate(star(0.2 + 0.1 * (i % 3)), x, y), MUSTARD, 0.10) for i, (x, y) in enumerate(((-2.9, 1.9), (-2.1, 0.4), (-3.2, -1.2), (2.4, -1.4), (3.2, 0.1), (-1.2, 2.2), (1.4, -2.2), (0.8, 2.4)))]
    else:                 # 魚
        for x, y, s, c in ((-1.6, 0.8, 1.0, CORAL), (1.4, -0.3, 1.25, TEAL), (-1.2, -1.7, 0.8, MUSTARD)):
            b = shapely.affinity.scale(Point(0, 0).buffer(1), 1.1 * s, 0.6 * s, origin=(0, 0)).union(q((0.8 * s, 0), (1.7 * s, 0.6 * s), (1.7 * s, -0.6 * s)))
            g += [k(shapely.affinity.translate(b, x, y), c, 0.11), k(Point(x - 0.6 * s, y + 0.12 * s).buffer(0.13 * s), CREAM, 0.13), k(Point(x - 0.63 * s, y + 0.12 * s).buffer(0.06 * s), NAVY, 0.145)]
    return join(g).on_vertices()


def clock(size=2.4):
    """牆上的時鐘：朝 -y"""
    r = 2.4
    g = [lathe([(0, 0), (r, 0), (r, 0.30), (r * 0.94, 0.42), (r * 0.88, 0.30), (r * 0.88, 0.16), (0, 0.16)], 44, 'gloss', coat(TEAL, 'gloss')).turn(np.pi / 2, 0)]
    f = kit.plate(Point(0, 0).buffer(r * 0.885, 24), -0.18, -0.1, 'clay', coat('#fbf6e8', 'clay'))
    g.append(f)
    for i in range(12):
        a = np.pi / 2 - (i + 1) * np.pi / 6
        g.append(rig.letters(str(i + 1), r * 0.20, 0.19, 0.008, coat(NAVY, 'clay')).move(np.cos(a) * r * 0.70, 0, np.sin(a) * r * 0.70))
    for a, l, w in ((np.pi / 2 - 2 * np.pi * (3.55 / 12), r * 0.42, 0.10), (np.pi / 2 - 2 * np.pi * (33 / 60), r * 0.62, 0.07)):
        s = shapely.affinity.rotate(rect(-0.18, -w, l, w), np.degrees(a), origin=(0, 0))
        g.append(kit.plate(s, -0.26, -0.21, 'gloss', coat(NAVY, 'gloss')))
    g.append(kit.plate(Point(0, 0).buffer(0.16), -0.30, -0.2, 'gloss', coat(RED, 'gloss')))
    return join(g).scale(size / r).on_vertices()


def chest(w=11.0, d=6.0, h=5.4, color=SKY, seed=0):
    """玩具箱：蓋子掀開，裡面塞滿；正面朝 -y"""
    t = 0.32
    g = [slab((-w / 2, -d / 2, 0.3), (w / 2, -d / 2 + t, h), color, bevel=0.06), slab((-w / 2, d / 2 - t, 0.3), (w / 2, d / 2, h), color, bevel=0.06), slab((-w / 2, -d / 2, 0.3), (-w / 2 + t, d / 2, h), color, bevel=0.06, grain=1), slab((w / 2 - t, -d / 2, 0.3), (w / 2, d / 2, h), color, bevel=0.06, grain=1), slab((-w / 2 + t, -d / 2 + t, h * 0.55), (w / 2 - t, d / 2 - t, h * 0.60), '#5b4634', bevel=0.02)]
    for x0, x1 in ((-w / 2 - 0.1, -w / 2 + 0.7), (w / 2 - 0.7, w / 2 + 0.1)):
        g.append(slab((x0, -d / 2 - 0.12, 0), (x1, -d / 2 + 0.1, h + 0.05), CREAM, bevel=0.06, grain=2))
    g += [slab((-w / 2 - 0.1, -d / 2 - 0.12, z), (w / 2 + 0.1, -d / 2 + 0.1, z + 0.7), CREAM, bevel=0.06) for z in (0.0, h - 0.7)]
    lid = join([slab((-w / 2 - 0.2, 0, 0), (w / 2 + 0.2, d + 0.2, 0.4), CREAM, bevel=0.08)])
    g.append(lid.turn(np.pi / 2 + 0.22, 0).move(0, d / 2 + 0.05, h))
    g.append(rig.letters('玩具箱', 1.5, 0.0, 0.014, coat(CREAM, 'clay')).move(0, -d / 2 - 0.02, h * 0.5))
    rng = np.random.default_rng(seed)
    p, f = kit.ico(3)
    for i, c in enumerate((RED, MUSTARD, TEAL, CORAL, GREEN)):
        r = rng.uniform(0.75, 1.15)
        b = mesh(p * r, f, 'gloss', 180, coat(c, 'gloss'))
        k = np.abs(b.p[:, 2]) < r * 0.18
        b.tint = np.where(k[:, None], coat(CREAM, 'gloss'), b.tint)
        g.append(b.turn(rng.uniform(0, 3), rng.normal(size=3)).move(-w / 2 + 1.4 + i * 2.0, rng.uniform(-1.2, 1.2), h * 0.62 + r * 0.8))
    g += [top_toy(0.9).move(2.4, -1.2, h * 0.95), cube(1.4, PLUM, 5).turn(0.5).turn(0.4, 0).move(-0.6, -1.0, h * 0.98)]
    return kit.finer(join(g), 2.4).on_vertices()
