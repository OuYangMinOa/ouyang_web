"""燈籠山城的零件：筒瓦屋頂、格子窗、紅燈籠、石燈籠、茶樓、牌樓、寶塔、樹、盆栽。跟 `village.py` 一樣矮胖一點、線條不太直。"""
import numpy as np

import kit
import rig
from kit import Part, REPEAT, V, beam, box, hexa, join, lathe, mesh, surface, tube, unit
from village import Wall, _box_walls, stone_rows

DARK = '#8f6a55'      # 燻黑的木頭
LACQUER = '#b23322'   # 朱漆
SLATE = '#6b7a80'     # 黑瓦
TERRA = '#b8684b'     # 紅瓦
GOLD = '#dda54a'
EMBER = V(1.75, 0.36, 0.07)     # 紅燈籠的光（線性）
PAPER = V(1.45, 0.74, 0.27)     # 窗紙、油燈
Z = V(0, 0, 1)


# ── 小工具 ──
def sweep(path, wide, high, layer='plaster', tint=1.0, up=(0, 0, 1), caps=True):
    """方的剖面沿著路線掃過去（屋脊、封簷板、欄杆）"""
    path = np.asarray(path, float)
    k = len(path)
    d, r, u = kit.frames(path, up)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))] / REPEAT[layer]
    c = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    P, N, U, F = [], [], [], []
    n = 0
    for i in range(4):
        (a0, b0), (a1, b1) = c[i], c[(i + 1) % 4]
        nn = -u if i == 0 else r if i == 1 else u if i == 2 else -r
        for a, b, v in ((a0, b0, 0.0), (a1, b1, (wide if i % 2 == 0 else high) / REPEAT[layer])):
            P.append(path + r * (a * wide / 2) + u * (b * high / 2)), N.append(nn), U.append(np.column_stack([s, np.full(k, v + i * 0.3)]))
        q = np.arange(k - 1)
        F.append(np.column_stack([n + q, n + q + 1, n + k + q + 1, n + k + q]))
        n += 2 * k
    if caps:
        for e, sg in ((0, -1), (k - 1, 1)):
            P.append(np.array([path[e] + r[e] * (a * wide / 2) + u[e] * (b * high / 2) for a, b in c]))
            N.append(np.tile(d[e] * sg, (4, 1))), U.append(np.array([[0, 0], [wide, 0], [wide, high], [0, high]]) / REPEAT[layer])
            F.append(np.array([[n, n + 1, n + 2, n + 3]]))
            n += 4
    return kit.fix(Part(np.concatenate(P), np.concatenate(F), unit(np.concatenate(N)), np.concatenate(U), layer, tint))


def facets(profile, sides, layer, tint=1.0, angle=30, turn=0.0):
    """`lathe` 但是有稜有角（六角、八角的柱子和屋頂）"""
    g = lathe(profile, sides, layer, tint, 1.0)
    from lane import weld
    p, f, _ = weld(g.p, g.f, np.zeros(len(g.f), np.uint8), 1e-5)
    return mesh(p, f, layer, angle, tint).turn(turn)


# ── 筒瓦屋頂 ──
def tiles(o, x, y, long, deep, rise, tint=SLATE, seed=0, hip=(0.0, 0.0), lift=0.4, curve=0.45, gap=0.36, row=0.62, fascia=LACQUER, coarse=False):
    """一面筒瓦屋頂。`o`：屋簷左端（從外面看）；`x` 往右；`y` 往屋脊的水平方向；`hip`：兩側往內收多少。

    往下彎的曲面，屋簷兩個角翹起來"""
    o, x, y = V(*o), unit(x), unit(y)
    rng = np.random.default_rng(seed)
    slope = float(np.hypot(deep, rise))
    nz = unit(Z * deep - y * rise)

    def spot(u, v, h=0.0):
        u, v, h = np.broadcast_arrays(*(np.asarray(q, float) for q in (u, v, h)))
        k = np.clip(v / slope, -0.25, 1.05)
        e = np.clip(np.abs(2 * u / long - 1), 0, 1.15)
        z = rise * ((1 - curve) * k + curve * k * np.abs(k)) + lift * e**5 * np.clip(1 - k, 0, 1.25) ** 2
        return o + x * u[..., None] + y * (deep * k)[..., None] + Z * z[..., None] + nz * h[..., None]

    def top(u):
        t = np.ones_like(np.asarray(u, float))
        if hip[0]:
            t = np.minimum(t, u / hip[0])
        if hip[1]:
            t = np.minimum(t, (long - u) / hip[1])
        return np.clip(t, 0, 1) * slope

    base = hexa(tint)
    n = max(2, int(round(long / gap)))
    g = long / n
    P, N, U, T, F = [], [], [], [], []
    count = 0

    def put(p, nn, uv, t):
        nonlocal count
        a, b, _ = p.shape
        i, j = np.meshgrid(np.arange(a - 1), np.arange(b - 1), indexing='ij')
        q = i * b + j + count
        F.append(np.stack([q, q + 1, q + b + 1, q + b], -1).reshape(-1, 4))
        P.append(p.reshape(-1, 3)), N.append(np.broadcast_to(nn, p.shape).reshape(-1, 3)), U.append(uv.reshape(-1, 2)), T.append(np.broadcast_to(t, p.shape).reshape(-1, 3))
        count += a * b

    def rows(t):
        m = 1 if coarse else max(1, int(np.ceil(t / row)))
        v = np.linspace(0, t, m + 1)
        v[0] = -0.06
        shade = np.repeat(base * (1 + rng.normal(0, 0.11, (m, 1))) * (1 + rng.normal(0, 0.03, (m, 3))), 2, 0)
        return np.repeat(v, 2)[1:-1], np.tile([1.0, 0.0], m), shade

    arc = np.linspace(-1.75, 1.75, 3 if coarse else 5)
    for i in range(n + 1):
        u = i * g
        t = float(top(u))
        if t < 0.25:
            continue
        v, low, shade = rows(t)
        r = 0.070 + 0.018 * low
        p = spot(u + r[:, None] * np.sin(arc), v[:, None], r[:, None] * np.cos(arc) + 0.03)
        put(p, (nz * np.cos(arc)[:, None] + x * np.sin(arc)[:, None] - y * 0.12)[None], np.stack(np.broadcast_arrays(arc * 0.07, v[:, None]), -1) / REPEAT['clay'] + rng.random(2) * 4, shade[:, None])
        if not coarse:
            # 瓦當：圓圓的封口
            c, a = spot(u, -0.06, 0.03), np.arange(8) / 8 * 2 * np.pi
            disc = np.vstack([c - y * 0.004, c + (x * np.cos(a)[:, None] + Z * np.sin(a)[:, None]) * 0.092])
            P.append(disc), N.append(np.tile(-y, (9, 1))), U.append(np.tile(rng.random(2), (9, 1)) + disc[:, :2] * 0.3), T.append(np.tile(base * 0.95, (9, 1)))
            q = np.arange(8)
            F.append(np.column_stack([np.full(8, count), count + 1 + q, count + 1 + (q + 1) % 8, count + 1 + (q + 1) % 8]))
            count += 9
    half = g / 2 - 0.045
    for i in range(n):
        u = (i + 0.5) * g
        us = u + half * np.array([-1, 0, 1.0])
        tt = top(us)
        t = float(tt.max())
        if t < 0.12:
            continue
        v, low, shade = rows(t)
        vv = v[:, None] * np.where(v[:, None] > 0, tt[None] / t, 1)
        p = spot(us[None], vv, np.array([0.045, 0.0, 0.045])[None] + 0.03 * low[:, None])
        # 往屋簷偏一點點：一排一排之間那條細細的階面才知道朝哪
        tilt = nz - y * 0.12 + x * (np.array([0.5, 0, -0.5])[:, None])
        put(p, tilt[None], np.stack(np.broadcast_arrays(us[None], vv), -1) / REPEAT['clay'] + rng.random(2) * 4, shade[:, None] * 0.78)
        if not coarse and t > 0.4:
            # 滴水：瓦溝前面垂下來的一片
            a, m, b = spot(us, -0.06, np.array([0.05, 0.005, 0.05]))
            tip = m - Z * 0.11
            pts = np.array([a, m + Z * 0.02, b, a * 0.55 + tip * 0.45 - Z * 0.03, tip, b * 0.55 + tip * 0.45 - Z * 0.03]) - y * 0.004
            P.append(pts), N.append(np.tile(-y, (6, 1))), U.append(pts[:, :2] * 0.5), T.append(np.tile(base * 0.8, (6, 1)))
            F.append(np.array([[0, 1, 4, 3], [1, 2, 5, 4]]) + count)
            count += 6
    f = np.concatenate(F)
    f = np.concatenate([f[:, [0, 1, 2]], f[f[:, 2] != f[:, 3]][:, [0, 2, 3]]])
    part = kit.fix(Part(np.concatenate(P), f, unit(np.concatenate(N)), np.concatenate(U), 'clay', np.concatenate(T)))
    out = [part]
    # 底板和封簷板
    uu = np.linspace(0, long, 11)
    kk = np.linspace(0, 1, 4)
    lo = np.where(hip[0], kk * hip[0], 0)
    hi = long - np.where(hip[1], kk * hip[1], 0)
    grid = np.stack([lo + (hi - lo) * q for q in np.linspace(0, 1, 11)], 1)
    deck = surface(spot(grid, (kk * slope)[:, None], -0.03), 'wood', tint=hexa(DARK) * 0.6)
    if (deck.n @ nz).mean() > 0:
        deck.f, deck.n = deck.f[:, ::-1], -deck.n
    out.append(deck)
    e = spot(uu, np.zeros(11), -0.02)
    face = surface(np.stack([e - y * 0.02, e - y * 0.02 - Z * 0.15], 1), 'wood', tint=hexa(fascia))
    if (face.n @ -y).mean() < 0:
        face.f, face.n = face.f[:, ::-1], -face.n
    out.append(face)
    if not coarse:
        for u in np.arange(g * 0.75, long - g * 0.5, g * 1.5):
            if float(top(u)) > 0.7:
                out.append(sweep(spot(np.full(2, u), np.array([0.04, min(0.95, slope * 0.8)]), -0.10), 0.07, 0.09, 'wood', hexa(fascia) * 0.8))
    return out, spot


def ridge(path, tint=SLATE, band='#cfc4b0', r=0.085, base=0.17):
    """屋脊：下面一層白灰，上面一條脊瓦"""
    path = np.asarray(path, float)
    return [sweep(path, 0.13, base, 'plaster', hexa(band) * 0.95), tube(path + Z * (base / 2 + r * 0.55), r, 7, 'clay', hexa(tint) * 0.9, caps='clay')]


def swallow(a, b, up=0.55, n=17, power=7):
    """兩頭翹起來的一條線（燕尾脊）"""
    t = np.linspace(0, 1, n)
    p = np.asarray(a, float) + (np.asarray(b, float) - np.asarray(a, float)) * t[:, None]
    p[:, 2] += up * np.abs(2 * t - 1) ** power
    return p


def _wall_line(rise, deep, eave, curve):
    k = eave / deep
    return rise * ((1 - curve) * k + curve * k * k)


def gable(L, D, z, pitch=30, over=0.55, eave=0.8, tint=SLATE, seed=0, lift=0.18, curve=0.42, up=0.5, fascia=LACQUER, coarse=False, **k):
    """硬山、懸山屋頂：兩面瓦、燕尾脊。`z` 是牆頂；回傳（零件, 山牆高度函數）"""
    deep = D / 2 + eave
    rise = np.tan(np.radians(pitch)) * deep
    sink = _wall_line(rise, deep, eave, curve)
    long = L + 2 * over
    out = []
    for s in (-1, 1):
        o, x = V(s * long / 2, s * deep, z - sink), V(-s, 0, 0)
        p, spot = tiles(o, x, V(0, -s, 0), long, deep, rise, tint, seed * 2 + (s > 0), (0, 0), lift, curve, fascia=fascia, coarse=coarse, **k)
        out += p
        slope = np.hypot(deep, rise)
        for u in (0.0, long):
            q = spot(np.full(7, u), np.linspace(-0.02, slope, 7), -0.08)
            out.append(sweep(q + x * (0.02 if u else -0.02), 0.06, 0.24, 'wood', hexa(fascia) * 0.9))
    out += ridge(swallow((-long / 2 - 0.12, 0, z - sink + rise + 0.10), (long / 2 + 0.12, 0, z - sink + rise + 0.10), up), tint)

    def wall(d):
        """離屋脊 `d` 公尺的地方，牆頂比 `z` 高多少"""
        k = np.clip((deep - np.abs(d)) / deep, 0, 1)
        return rise * ((1 - curve) * k + curve * k * k) - sink - 0.06
    return out, wall


def corner(spot, inset, slope, tint, up=0.0, far=-0.09):
    """斜脊：沿著兩面屋頂的交界，尾巴翹起來"""
    k = np.linspace(far, 1.0, 9)
    p = spot(inset * k, slope * k, 0.05)
    p[:, 2] += up * np.clip(1 - k / 0.4, 0, 1.4) ** 2
    return ridge(p, tint, r=0.07, base=0.12)


def hipped(L, D, z, pitch=30, eave=0.85, tint=SLATE, seed=0, lift=0.42, curve=0.45, fascia=LACQUER, coarse=False, **k):
    """四面都有瓦的屋頂；L 和 D 一樣就是攢尖"""
    deep = D / 2 + eave
    rise = np.tan(np.radians(pitch)) * deep
    zz = z - _wall_line(rise, deep, eave, curve)
    slope = np.hypot(deep, rise)
    a, b = L / 2 + eave, D / 2 + eave
    out = []
    for i, (o, x, y, long) in enumerate((((-a, -b, zz), V(1, 0, 0), V(0, 1, 0), 2 * a), ((a, -b, zz), V(0, 1, 0), V(-1, 0, 0), 2 * b),
                                         ((a, b, zz), V(-1, 0, 0), V(0, -1, 0), 2 * a), ((-a, b, zz), V(0, -1, 0), V(1, 0, 0), 2 * b))):
        p, spot = tiles(o, x, y, long, deep, rise, tint, seed * 4 + i, (deep, deep), lift, curve, fascia=fascia, coarse=coarse, **k)
        out += p + corner(spot, deep, slope, tint, 0.10)
    top = zz + rise
    if L - D > 0.4:
        out += ridge(swallow((-(L - D) / 2 - 0.1, 0, top + 0.08), ((L - D) / 2 + 0.1, 0, top + 0.08), 0.4), tint)
    else:
        out.append(finial(0.9).move(0, 0, top - 0.02))
    return out, top


def skirt(L, D, z, out=0.95, drop=0.5, tint=SLATE, seed=0, lift=0.34, curve=0.3, sides=(0, 1, 2, 3), fascia=LACQUER, coarse=False, **k):
    """樓層之間的一圈披簷；`z` 是貼著牆的高度"""
    a, b = L / 2 + out, D / 2 + out
    slope = np.hypot(out, drop)
    g = []
    for i, (o, x, y, long) in enumerate((((-a, -b), V(1, 0, 0), V(0, 1, 0), 2 * a), ((a, -b), V(0, 1, 0), V(-1, 0, 0), 2 * b),
                                         ((a, b), V(-1, 0, 0), V(0, -1, 0), 2 * a), ((-a, b), V(0, -1, 0), V(1, 0, 0), 2 * b))):
        if i not in sides:
            continue
        ends = (out if (i - 1) % 4 in sides else 0.0, out if (i + 1) % 4 in sides else 0.0)
        o = V(*o, z - drop)
        if not ends[0]:
            o, long = o + x * out, long - out
        if not ends[1]:
            long -= out
        p, spot = tiles(o, x, y, long, out, drop, tint, seed * 4 + i, ends, lift, curve, fascia=fascia, coarse=coarse, **k)
        g += p
        if ends[0]:
            g += corner(spot, out, slope, tint, 0.06)
        w = spot(np.linspace(ends[0], long - ends[1], 5), np.full(5, slope), 0.05)
        g.append(sweep(w, 0.12, 0.12, 'plaster', hexa('#cfc4b0')))
    return g


def ring_roof(n, a_in, a_out, z, rise, tint=SLATE, seed=0, lift=0.4, curve=0.45, turn=0.0, fascia=LACQUER, coarse=False, **k):
    """正多邊形的一圈屋頂（寶塔、亭子）。`a_in`、`a_out`：中心到裡外兩邊的距離；`z` 是屋簷"""
    g = []
    deep = a_out - a_in
    slope = np.hypot(deep, rise)
    for i in range(n):
        q = turn + 2 * np.pi * i / n
        nn, x = V(np.cos(q), np.sin(q), 0), V(-np.sin(q), np.cos(q), 0)
        long = 2 * a_out * np.tan(np.pi / n)
        inset = deep * np.tan(np.pi / n)
        p, spot = tiles(nn * a_out - x * long / 2 + Z * z, x, -nn, long, deep, rise, tint, seed * 9 + i, (inset, inset), lift, curve, fascia=fascia, coarse=coarse, **k)
        g += p + corner(spot, inset, slope, tint, 0.12)
    return g


def finial(s=1.0, tint=GOLD):
    """寶頂：銅的葫蘆"""
    return lathe([(0.26, 0), (0.28, 0.08), (0.15, 0.16), (0.12, 0.22), (0.21, 0.36), (0.22, 0.46), (0.13, 0.58), (0.09, 0.64), (0.13, 0.74), (0.12, 0.82), (0.05, 0.92), (0.018, 1.2), (0, 1.22)], 14, 'gloss', hexa(tint) * 0.9, 60).scale(s)


# ── 牆 ──
def panel(w, wide, z0, z1, layer='plaster', tint=1.0, seed=0, top=None, low=0.0, out=0.0):
    """一面平的牆；`top(u)`：山牆的高度"""
    u = np.linspace(0, wide, max(3, int(wide / 0.5) + 1))
    m = max(3, int((z1 - z0) / 0.5) + 1)
    h = np.full(len(u), z1) if top is None else z1 + np.array([top(q) for q in u])
    v = z0 + (h - z0)[:, None] * np.linspace(0, 1, m)
    p = w.o + w.x * u[:, None, None] + w.up * v[..., None] + w.n * out
    part = surface(p, layer, np.stack([np.broadcast_to(u[:, None], v.shape), v], -1).reshape(-1, 2) / REPEAT[layer] + seed * 0.31, hexa(tint) if isinstance(tint, str) else tint)
    if (part.n @ w.n).mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    w.put(part.dark(w.o[2] + low, w.o[2] + low + 0.8, 0.25), 0)


def slats(w, rects, out=0.05, tint=DARK, layer='wood', rank=4, seed=0):
    """很多細木條：每一條是（左, 下, 右, 上），只做正面和兩個側面"""
    r = np.asarray(rects, float).reshape(-1, 4)
    rng = np.random.default_rng(seed)
    P, N, U = [], [], []
    for u0, v0, u1, v1 in r:
        tall = v1 - v0 > u1 - u0
        q = lambda u, v, o: w.at(u, v, o)
        faces = [([q(u0, v0, out), q(u1, v0, out), q(u1, v1, out), q(u0, v1, out)], w.n)]
        if tall:
            faces += [([q(u0, v0, 0), q(u0, v0, out), q(u0, v1, out), q(u0, v1, 0)], -w.x), ([q(u1, v0, out), q(u1, v0, 0), q(u1, v1, 0), q(u1, v1, out)], w.x)]
        else:
            faces += [([q(u0, v1, out), q(u1, v1, out), q(u1, v1, 0), q(u0, v1, 0)], w.up), ([q(u0, v0, 0), q(u1, v0, 0), q(u1, v0, out), q(u0, v0, out)], -w.up)]
        off = rng.random(2) * 5
        for p, n in faces:
            P += p
            N += [n] * 4
            uv = np.array([(u0, v0), (u1, v0), (u1, v1), (u0, v1)]) / REPEAT[layer]
            U.append((uv[:, ::-1] if tall else uv) + off)
    k = len(P) // 4
    part = Part(np.array(P), np.arange(4 * k).reshape(-1, 4), np.array(N), np.concatenate(U), layer, hexa(tint) if isinstance(tint, str) else tint)
    w.put(kit.fix(part), rank)


def pane(w, u0, v0, u1, v1, lit=1.0, seed=0, out=0.01, rank=3):
    """糊了紙的窗：裡面的燈靠近中間偏下，邊緣暗"""
    uu, vv = np.meshgrid(np.linspace(0, 1, 5), np.linspace(0, 1, 5), indexing='ij')
    p = w.o + w.x * (u0 + (u1 - u0) * uu)[..., None] + w.up * (v0 + (v1 - v0) * vv)[..., None] + w.n * out
    part = surface(p, 'glow', np.stack([uu, vv], -1).reshape(-1, 2))
    if (part.n @ w.n).mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    rng = np.random.default_rng(seed)
    cx, cy = rng.uniform(0.3, 0.7), rng.uniform(0.25, 0.5)
    d = np.exp(-((uu - cx) ** 2 * 2.2 + (vv - cy) ** 2 * 2.4) * 1.6).ravel()
    warm = PAPER * (1 + rng.normal(0, 0.05, 3))
    part.tint = (warm * (0.34 + 0.78 * d[:, None]) * [1, 1, 1]) * lit
    part.tint[:, 1] *= 0.86 + 0.18 * d
    w.put(part, rank)


def lattice(w, u0, v0, u1, v1, nx=4, ny=5, lit=1.0, base=DARK, seed=0, style='grid'):
    """格子窗：窗紙、細木條、外框"""
    pane(w, u0, v0, u1, v1, lit, seed)
    t = 0.028
    bars = []
    if style == 'grid':
        bars += [(u0 + (u1 - u0) * i / nx - t / 2, v0, u0 + (u1 - u0) * i / nx + t / 2, v1) for i in range(1, nx)]
        bars += [(u0, v0 + (v1 - v0) * i / ny - t / 2, u1, v0 + (v1 - v0) * i / ny + t / 2) for i in range(1, ny)]
    elif style == 'step':
        # 步步錦：中間一個大框，旁邊短短的
        a, b, c, d = u0 + (u1 - u0) * 0.24, u0 + (u1 - u0) * 0.76, v0 + (v1 - v0) * 0.24, v0 + (v1 - v0) * 0.76
        bars += [(a - t / 2, v0, a + t / 2, v1), (b - t / 2, v0, b + t / 2, v1), (u0, c - t / 2, u1, c + t / 2), (u0, d - t / 2, u1, d + t / 2)]
        m, k = (u0 + u1) / 2, (v0 + v1) / 2
        bars += [(m - t / 2, v0, m + t / 2, c), (m - t / 2, d, m + t / 2, v1), (u0, k - t / 2, a, k + t / 2), (b, k - t / 2, u1, k + t / 2)]
    else:
        bars += [(u0 + (u1 - u0) * i / (nx * 2) - t / 2, v0, u0 + (u1 - u0) * i / (nx * 2) + t / 2, v1) for i in range(1, nx * 2)]
        bars += [(u0, v0 + (v1 - v0) * k - t / 2, u1, v0 + (v1 - v0) * k + t / 2) for k in (0.14, 0.5, 0.86)]
    slats(w, bars, 0.045, hexa(base) * 0.9, seed=seed)
    e = 0.06
    slats(w, [(u0 - e, v0 - e, u0, v1 + e), (u1, v0 - e, u1 + e, v1 + e), (u0 - e, v1, u1 + e, v1 + e), (u0 - e, v0 - e, u1 + e, v0)], 0.075, base, rank=5, seed=seed + 1)


def _plain_window(w, u0, v0, u1, v1, nx=4, ny=5, lit=1.0, base=DARK, seed=0, style='grid'):
    """遠處房子的格子窗：窗紙和幾根木條"""
    pane(w, u0, v0, u1, v1, lit, seed)
    t = 0.04
    m, k = (u0 + u1) / 2, [v0 + (v1 - v0) * q for q in ((0.33, 0.67) if v1 - v0 > 0.5 else ())]
    slats(w, [(m - t / 2, v0, m + t / 2, v1), *[(u0, q - t / 2, u1, q + t / 2) for q in k], (u0 - 0.05, v1, u1 + 0.05, v1 + 0.06), (u0 - 0.05, v0 - 0.06, u1 + 0.05, v0)], 0.05, base, seed=seed)


class _FarWall(Wall):
    """遠處房子的牆：樑柱只是一塊方的"""

    def beam(self, a, b, w=0.17, out=0.06, deep=0.12, seed=0, base=DARK, rank=2):
        up = abs(b[1] - a[1]) > abs(b[0] - a[0])
        u0, u1, v0, v1 = (a[0] - w / 2, a[0] + w / 2, a[1], b[1]) if up else (a[0], b[0], a[1] - w / 2, a[1] + w / 2)
        slats(self, [(u0, v0, u1, v1)], out, base, rank=rank, seed=seed)


def boards(w, u0, v0, u1, v1, tint=DARK, seed=0, wide=0.2, out=0.03, rank=2):
    """一片一片直的木板"""
    n = max(1, int(round((u1 - u0) / wide)))
    q = np.linspace(u0, u1, n + 1)
    rng = np.random.default_rng(seed)
    for i in range(n):
        slats(w, [(q[i] + 0.004, v0, q[i + 1] - 0.004, v1)], out + rng.uniform(0, 0.008), hexa(tint) * rng.uniform(0.82, 1.18), rank=rank, seed=seed + i)


def railing(path, high=0.8, base=LACQUER, every=1.15, seed=0, fret=True, top=0.075):
    """木欄杆：柱子、扶手、兩條橫木和短短的直條"""
    path = kit.resample(np.asarray(path, float), step=every)
    c = hexa(base)
    g = [sweep(path + Z * high, top, 0.06, 'wood', c), sweep(path + Z * (high * 0.72), 0.04, 0.04, 'wood', c * 0.9), sweep(path + Z * 0.12, 0.05, 0.05, 'wood', c * 0.9)]
    for p in path:
        g += [sweep(np.array([p - Z * 0.05, p + Z * (high + 0.12)]), 0.09, 0.09, 'wood', c, up=(0, 1, 0)), lathe([(0.0, 0.0), (0.05, 0.0), (0.062, 0.05), (0.03, 0.10), (0, 0.115)], 8, 'gloss', hexa(GOLD) * 0.8).move(*(p + Z * (high + 0.12)))]
    if fret:
        for a, b in zip(path[:-1], path[1:]):
            n = max(2, int(np.linalg.norm(b - a) / 0.2))
            for t in np.arange(1, n) / n:
                q = a + (b - a) * t
                g.append(sweep(np.array([q + Z * 0.12, q + Z * high * 0.72]), 0.03, 0.03, 'wood', c * 0.9, up=(0, 1, 0), caps=False))
    return join(g)


# ── 燈籠 ──
def lantern(r=0.2, tint=EMBER, seed=0, sides=12, rows=7, squash=0.9, tassel=True, word=None, cap=GOLD):
    """紅燈籠，掛點在原點、往下吊"""
    h = 2 * r * squash
    t = np.linspace(-1, 1, rows)
    rad = r * (1 - 0.60 * np.abs(t) ** 2.7)
    mid = -r * 0.42 - h / 2
    g = lathe(np.column_stack([rad, mid + t * h / 2]), sides, 'glow', 1.0, 80)
    k = (g.p[:, 2] - mid) / (h / 2)
    ang = np.round(np.arctan2(g.p[:, 1], g.p[:, 0]) / (2 * np.pi / sides)).astype(int)
    # 竹骨的地方暗一點；燈火在中間偏下
    g.tint = np.asarray(tint, float) * (0.30 + 0.80 * np.exp(-((k + 0.12) / 0.62) ** 2))[:, None] * np.where(ang % 2, 0.66, 1.05)[:, None]
    g.tint[:, 1] *= 0.8 + 0.5 * np.exp(-((k + 0.12) / 0.4) ** 2)
    c = hexa(cap) * 0.75
    out = [g, lathe([(0, mid - h / 2 - r * 0.10), (r * 0.36, mid - h / 2 - r * 0.10), (r * 0.44, mid - h / 2 + r * 0.04)], 9, 'gloss', c, 40),
           lathe([(r * 0.44, mid + h / 2 - r * 0.04), (r * 0.36, mid + h / 2 + r * 0.12), (0, mid + h / 2 + r * 0.12)], 9, 'gloss', c, 40),
           tube(np.array([(0, 0, 0), (0, 0, mid + h / 2 + r * 0.1)]), 0.008 + r * 0.02, 4, 'cloth', 0.12, caps=None)]
    if tassel:
        z = mid - h / 2 - r * 0.10
        out += [tube(np.array([(0, 0, z), (0, 0, z - r * 0.35), (0, 0, z - r * 1.15)]), [r * 0.05, r * 0.13, r * 0.10], 5, 'cloth', hexa('#c23a22'), caps=None)]
    if word:
        L = kit.finer(rig.letters(word, r * 1.05, 0.0, 0.02, '#ffffff'), r * 0.3)
        L.layer[:] = kit.LAYER['glow']
        L.tint[:] = V(0.10, 0.02, 0.01)
        for side in (0, np.pi):
            q = L.copy()
            zz = q.p[:, 2] / (h / 2)
            rr = r * (1 - 0.60 * np.abs(np.clip(zz, -1, 1)) ** 2.7) + 0.012
            a = q.p[:, 0] / r - np.pi / 2
            q.n = np.column_stack([np.cos(a), np.sin(a), 0 * a])
            q.p = np.column_stack([rr * np.cos(a), rr * np.sin(a), q.p[:, 2] + mid])
            out.append(q.turn(side))
    return join(out).on_vertices()


def string(a, b, sag=0.7, every=1.5, r=0.17, seed=0, tint=EMBER, first=0.5):
    """橫過街上的一串燈籠"""
    rng = np.random.default_rng(seed)
    a, b = np.asarray(a, float), np.asarray(b, float)
    long = np.linalg.norm(b - a)
    t = np.linspace(0, 1, 15)
    line = lambda t: a + (b - a) * np.asarray(t)[..., None] - Z * (sag * 4 * np.asarray(t) * (1 - np.asarray(t)))[..., None]
    g = [tube(line(t), 0.011, 4, 'cloth', 0.10, caps=None)]
    n = max(1, int((long - 2 * first) / every) + 1)
    for q in (np.arange(n) - (n - 1) / 2) * every / long + 0.5:
        g.append(lantern(r * rng.uniform(0.92, 1.08), tint, tassel=r > 0.13).turn(rng.uniform(0, 6)).move(*line(q)))
    return join(g).on_vertices()


def stone_lamp(s=1.0, seed=0, lit=1.0):
    """石燈籠：底座、柱子、火袋、傘蓋、寶珠"""
    t = V(0.92, 0.94, 0.95)
    g = [facets([(0.0, 0.0), (0.42, 0.0), (0.42, 0.13), (0.30, 0.20), (0.17, 0.24), (0.14, 0.36), (0.13, 0.62), (0.16, 0.74), (0.30, 0.84), (0.34, 0.86), (0.34, 0.95), (0, 0.95)], 6, 'stone', t, turn=np.pi / 6),
         facets([(0.0, 1.27), (0.27, 1.27), (0.52, 1.24), (0.56, 1.30), (0.40, 1.42), (0.22, 1.54), (0.12, 1.60), (0, 1.60)], 6, 'stone', t, turn=np.pi / 6),
         lathe([(0.10, 1.60), (0.13, 1.66), (0.13, 1.72), (0.06, 1.80), (0, 1.86)], 10, 'stone', t)]
    for i in range(6):
        a = i * np.pi / 3 + np.pi / 6
        c = V(np.cos(a), np.sin(a), 0) * 0.245
        g.append(sweep(np.array([c + Z * 0.95, c + Z * 1.27]), 0.075, 0.075, 'stone', t, up=V(np.cos(a), np.sin(a), 0)))
    fire = facets([(0.205, 0.95), (0.205, 1.27)], 6, 'glow', PAPER * 1.15 * lit, turn=np.pi / 6)
    g.append(fire)
    return join(g).dust(0.8, 0.62, 1.1, seed, 'grass').on_vertices().scale(s).turn(seed * 0.7)


def candle(high=2.3, seed=0, r=0.2, base=DARK):
    """街燈：一根木桿、挑出來的一盞紅燈籠"""
    g = [beam((0, 0, -0.4), (0, 0, high), 0.13, 0.13, seed=seed, base=base, wobble=0.01), box((-0.13, -0.13, -0.3), (0.13, 0.13, 0.22), 'stone', 0.9, 0.02),
         sweep(np.array([(-0.12, 0, high - 0.10), (0.30, 0, high - 0.02), (0.62, 0, high + 0.12)]), 0.07, 0.08, 'wood', hexa(base)), sweep(np.array([(0.03, 0, high - 0.5), (0.36, 0, high - 0.06)]), 0.05, 0.05, 'wood', hexa(base)),
         lantern(r, seed=seed).move(0.52, 0, high + 0.04)]
    return join(g).on_vertices()


# ── 房子 ──
def signboard(text, high=0.42, tint='#2c211d', gold=GOLD, up=False, lit=0.0):
    """招牌：站在 x-z 平面、朝 -y，中心在原點。`up`：直的"""
    n = len(text)
    w, h = (high * 1.45, high * (n * 1.08 + 0.55)) if up else (high * (n * 1.08 + 0.75), high * 1.55)
    g = [box((-w / 2, -0.03, -h / 2), (w / 2, 0.03, h / 2), 'wood', hexa(tint), 0.012)]
    e = high * 0.10
    for a, b in (((-w / 2 - e, -0.045, -h / 2 - e), (w / 2 + e, 0.045, -h / 2)), ((-w / 2 - e, -0.045, h / 2), (w / 2 + e, 0.045, h / 2 + e)), ((-w / 2 - e, -0.045, -h / 2), (-w / 2, 0.045, h / 2)), ((w / 2, -0.045, -h / 2), (w / 2 + e, 0.045, h / 2))):
        g.append(box(a, b, 'gloss', hexa(gold) * 0.7, 0.008))
    for i, c in enumerate(text if up else [text]):
        L = rig.letters(c, high, 0.036, 0.012, gold).move(0, 0, ((n - 1) / 2 - i) * high * 1.08 if up else 0)
        if lit:
            L.layer[:] = kit.LAYER['glow']
            L.tint[:] = PAPER * lit
        g.append(L)
    return join(g).on_vertices()


def noren(wide=1.3, high=0.5, tint='#2f4d6b', word=None, n=3):
    """門口的布簾：掛在桿子上，中間開縫"""
    g = [tube(np.array([(-wide / 2 - 0.08, 0, 0), (wide / 2 + 0.08, 0, 0)]), 0.018, 6, 'wood', hexa(DARK))]
    for i in range(n):
        a = -wide / 2 + wide * i / n + 0.012
        x = np.linspace(a, a + wide / n - 0.024, 6)
        p = np.array([[(q, -0.02 - 0.03 * np.sin(q * 11 + i) * s, -s * high * (1 + 0.03 * np.sin(q * 5))) for q in x] for s in np.linspace(0, 1, 4)])
        c = surface(p, 'cloth', tint=hexa(tint))
        if c.n[:, 1].mean() > 0:
            c.f, c.n = c.f[:, ::-1], -c.n
        b = c.copy()
        b.f, b.n = b.f[:, ::-1], -b.n
        g += [c, b]
        if word and i < len(word):
            g.append(rig.letters(word[i], high * 0.42, 0.055, 0.01, '#efe5cf').move(a + wide / n / 2, 0, -high * 0.55))
    return join(g).on_vertices()


def house(L=5.2, D=4.2, floors=(2.5, 2.2), seed=0, roof='gable', tint=SLATE, wall='plaster', color='#dccaa6', base=DARK, trim=LACQUER, foot=1.0, mid='skirt', front=None,
          sides=(None, None, None), sign=None, tall=None, cloth=None, lanterns=0.19, lit=1.0, pitch=30, coarse=False, twist=1.0, stones=(0, 1, 3)):
    """一間山城的房子，中心在原點、正面朝 -y。

    `front`：一樓正面每一格是什麼（L 格子窗、D 門、W 小窗、P 牆、S 店面）；`sides`：右、後、左一樓；
    `mid`：樓層之間是披簷（skirt）還是陽台（deck）；`sign` 橫的招牌、`tall` 直的"""
    rng = np.random.default_rng(seed)
    parts = []
    # 遠的房子：地基用整面的石頭貼圖、窗格少一點、柱子不倒角
    lattice, stones = (_plain_window, ()) if coarse else (globals()['lattice'], stones)
    z = 0.28
    for k, (o, x, n) in enumerate(_box_walls(L + 0.12, D + 0.12, 0)):
        wide = (L if k % 2 == 0 else D) + 0.12
        w = Wall(o, x, n, 0.5)
        if k in stones:
            stone_rows(w, 0, wide, -foot, z, seed * 7 + k, course=0.42, lo=0.5, hi=1.2, out=0.05, snow=0)
        else:
            panel(w, wide, -foot, z, 'stone', 0.8, seed)
        parts += w.parts
    parts.append(box((-L / 2 - 0.05, -D / 2 - 0.05, z - 0.12), (L / 2 + 0.05, D / 2 + 0.05, z + 0.02), 'wood', hexa(base) * 0.7, 0.02))
    wood = hexa(base)
    for f, high in enumerate(floors):
        z1 = z + high
        last = f == len(floors) - 1
        # 屋頂先算，山牆才知道多高
        if last and roof == 'gable':
            top, up = gable(L, D, z1, pitch, tint=tint, seed=seed, coarse=coarse)
        elif last:
            top, _ = hipped(L, D, z1, pitch, tint=tint, seed=seed, coarse=coarse)
            up = None
        for k, (o, x, n) in enumerate(_box_walls(L, D, 0)):
            wide = L if k % 2 == 0 else D
            w = (_FarWall if coarse else Wall)(o, x, n, 0.7 if k == 0 else 0.5)
            bays = max(2, int(round(wide / 1.55)))
            plan = front if k == 0 and f == 0 else sides[k - 1] if f == 0 and k else None
            if plan is None:
                pool = 'LLLW' if k == 0 or f else 'WPLP'
                plan = ''.join(rng.choice(list(pool)) for _ in range(bays))
                if f == 0 and k == 0:
                    i = int(rng.integers(bays))
                    plan = plan[:i] + 'D' + plan[i + 1:]
            bays = len(plan)
            peak = (lambda q, up=up, wide=wide: float(up(q - wide / 2))) if last and roof == 'gable' and k % 2 else None
            panel(w, wide, z - (0.26 if f else 0), z1, wall, color if wall == 'plaster' else hexa(color) if color.startswith('#') and wall != 'brick' else 1.0, seed + k, peak, z if f == 0 else -9)
            t = 0.16
            xs = np.linspace(t / 2, wide - t / 2, bays + 1)
            for i, q in enumerate(xs):
                w.beam((q, z), (q + rng.normal(0, 0.008), z1), t * (1.1 if i in (0, bays) else 0.85), 0.07, 0.14, seed + i + 9 * f, base, 6)
            w.beam((0, z1 - 0.09), (wide, z1 - 0.09), 0.18, 0.085, 0.15, seed + 1, base, 7)
            w.beam((0, z + 0.06), (wide, z + 0.06), 0.13, 0.08, 0.14, seed + 2, base, 7)
            for i, kind in enumerate(plan):
                a, b = xs[i] + t * 0.62, xs[i + 1] - t * 0.62
                glow = lit * rng.uniform(0.55, 1.15) * (0 if rng.random() < 0.08 else 1) + 0.03
                if kind == 'L':
                    boards(w, a, z + 0.13, b, z + 0.62, base, seed + i)
                    lattice(w, a + 0.07, z + 0.72, b - 0.07, z1 - 0.58, 4, 5, glow, base, seed + i * 3 + f, ('grid', 'step', 'comb')[(seed + f) % 3])
                    lattice(w, a + 0.07, z1 - 0.44, b - 0.07, z1 - 0.24, 5, 1, glow * 0.8, base, seed + i * 5)
                elif kind == 'D':
                    m = (a + b) / 2
                    for s, (p, q) in enumerate(((a, m), (m, b))):
                        boards(w, p + 0.01, z + 0.13, q - 0.01, z + 0.95, trim, seed + i + s, 0.3)
                        lattice(w, p + 0.08, z + 1.05, q - 0.08, z1 - 0.58, 2, 5, glow * 1.1, trim, seed + s, 'grid')
                    lattice(w, a + 0.07, z1 - 0.44, b - 0.07, z1 - 0.24, 5, 1, glow, base, seed + i * 5)
                elif kind == 'S':
                    # 開著的店面：裡面亮亮的、一排架子
                    pane(w, a, z + 0.13, b, z1 - 0.25, glow * 1.15, seed + i)
                    shelf = [(a, z + q, b, z + q + 0.045) for q in (0.95, 1.4, 1.85)]
                    slats(w, shelf, 0.05, base, seed=seed + i)
                    for q in (0.995, 1.445, 1.895):
                        x = a + 0.08
                        while x < b - 0.12:
                            d, h = rng.uniform(0.09, 0.17), rng.uniform(0.12, 0.30)
                            slats(w, [(x, z + q, x + d, z + q + h)], 0.035, hexa(('#8a4b34', '#3f5a5a', '#c9a15a', '#5a3b30')[int(rng.integers(4))]) * 0.7, 'clay', 4, seed)
                            x += d + rng.uniform(0.02, 0.09)
                    boards(w, a, z + 0.13, b, z + 0.72, base, seed + i, 0.26, 0.10, 5)
                elif kind == 'W':
                    m, s = (a + b) / 2, min(0.42, (b - a) * 0.36)
                    lattice(w, m - s, z + 0.95, m + s, z + 1.75, 3, 4, glow, base, seed + i * 7, 'step' if seed % 2 else 'grid')
                    slats(w, [(m - s - 0.14, z + 0.82, m + s + 0.14, z + 0.88)], 0.16, base, seed=seed)
            parts += w.parts
        if lanterns and (f == 0 or mid == 'deck'):
            y = -D / 2 - (0.72 if f == 0 or last else 0.8)
            n = max(2, int((L + 0.6) / 1.05))
            for i in range(n):
                q = (i - (n - 1) / 2) * (L + 0.5) / n
                parts.append(lantern(lanterns * rng.uniform(0.95, 1.05), seed=i).turn(rng.uniform(0, 6)).move(q, y, z1 - 0.22))
        if not last:
            if mid == 'skirt':
                parts += skirt(L, D, z1 + 0.22, 0.95, 0.5, tint, seed + f, sides=(0, 1, 3) if 2 not in stones else (0, 1, 2, 3), coarse=coarse)
                z1 += 0.22
            else:
                # 陽台：挑出來的地板、樑頭、欄杆
                e = 0.95
                parts += [box((-L / 2 - 0.1, -D / 2 - e, z1 - 0.02), (L / 2 + 0.1, -D / 2 + 0.1, z1 + 0.10), 'wood', wood * 0.95, 0.02),
                          railing([(-L / 2 - 0.02, -D / 2 - 0.02, z1 + 0.10), (-L / 2 - 0.02, -D / 2 - e + 0.06, z1 + 0.10)], 0.78, trim, 0.9),
                          railing([(-L / 2 - 0.02, -D / 2 - e + 0.06, z1 + 0.10), (L / 2 + 0.02, -D / 2 - e + 0.06, z1 + 0.10)], 0.78, trim, 1.2),
                          railing([(L / 2 + 0.02, -D / 2 - e + 0.06, z1 + 0.10), (L / 2 + 0.02, -D / 2 - 0.02, z1 + 0.10)], 0.78, trim, 0.9)]
                for q in np.arange(-L / 2 + 0.15, L / 2, 0.8):
                    parts.append(sweep(np.array([(q, -D / 2 + 0.05, z1 - 0.09), (q, -D / 2 - e - 0.08, z1 - 0.09)]), 0.11, 0.14, 'wood', wood * 0.85))
                for q in (-L / 2 - 0.02, L / 2 + 0.02):
                    parts.append(sweep(np.array([(q, -D / 2 - e + 0.06, z1), (q, -D / 2 - e + 0.06, z1 + floors[f + 1] - 0.1)]), 0.12, 0.12, 'wood', wood, up=(0, 1, 0)))
                z1 += 0.10
        z = z1
    parts += top
    if sign:
        h = 0.36 if len(sign) < 5 else 0.30
        parts.append(signboard(sign, h).turn(0.10, 0).move(0, -D / 2 - 0.16, 0.28 + floors[0] - 0.36))
    if tall:
        s = -1 if seed % 2 else 1
        zz = 0.28 + floors[0] * (0.62 if len(floors) == 1 else 1.05)
        parts += [signboard(tall, 0.34, up=True, lit=0.75).turn(np.pi / 2 * -s).move(s * (L / 2 + 0.34), -D / 2 - 0.42, zz + 0.1), sweep(np.array([(s * (L / 2 - 0.1), -D / 2 - 0.42, zz + 0.95), (s * (L / 2 + 0.6), -D / 2 - 0.42, zz + 0.95)]), 0.05, 0.05, 'metal', 0.8)]
    if cloth:
        i = (front or 'D').find('D') if front else 0
        bays = len(front) if front else 3
        parts.append(noren(1.25, 0.46, cloth, None).move((i + 0.5) * L / bays - L / 2, -D / 2 - 0.20, 0.28 + floors[0] - 0.42))
    g = join(parts)
    a, b, tw = rng.normal(0, 0.010, 2).tolist() + [rng.normal(0, 0.006)]
    H = z

    def bend(p):
        t = np.clip(p[:, 2], 0, None) / H
        c, s = np.cos(tw * twist * p[:, 2]), np.sin(tw * twist * p[:, 2])
        return np.column_stack([p[:, 0] * c - p[:, 1] * s + a * twist * p[:, 2] * t, p[:, 0] * s + p[:, 1] * c + b * twist * p[:, 2] * t, p[:, 2]])

    return g.warp(bend)


# ── 牌樓、亭子、寶塔 ──
def gate(wide=5.6, high=3.6, name='燈籠山城', tint=SLATE):
    """牌樓：四根朱漆柱、彩繪的橫樑、三段屋頂。站在 x 軸上、朝 -y"""
    g = []
    col = hexa(LACQUER)
    inner, outer = wide / 2, wide / 2 + 1.55
    for x, h in ((-outer, high - 0.75), (-inner, high + 0.55), (inner, high + 0.55), (outer, high - 0.75)):
        g += [tube(np.array([(x, 0, -0.4), (x, 0, h)]), 0.17, 12, 'gloss', col * 0.75, caps='clay'), lathe([(0.0, 0), (0.30, 0), (0.33, 0.12), (0.26, 0.30), (0.20, 0.34), (0, 0.34)], 12, 'stone', 1.0),
              tube(np.array([(x, 0, h - 0.5), (x, 0, h - 0.42)]), 0.182, 12, 'gloss', hexa(GOLD) * 0.7, caps=None)]
    panel_ = ('#24505a', '#6d2a22')
    for a, b, z, hh in ((-inner, inner, high - 0.25, 0.36), (-inner, inner, high + 0.42, 0.26), (-outer, -inner, high - 1.15, 0.28), (inner, outer, high - 1.15, 0.28)):
        g += [box((a - 0.25, -0.11, z - hh / 2), (b + 0.25, 0.11, z + hh / 2), 'gloss', hexa(panel_[0]) * 0.9, 0.02)]
        n = max(1, int((b - a) / 1.1))
        for i in range(n):
            c = a + (b - a) * (i + 0.5) / n
            for s in (-1, 1):
                g.append(box((c - (b - a) / n * 0.38, s * 0.115 - 0.008, z - hh * 0.30), (c + (b - a) / n * 0.38, s * 0.115 + 0.008, z + hh * 0.30), 'gloss', hexa(GOLD if i % 2 else '#b5412c') * 0.8, 0.006))
    for s in (-1, 1):
        g.append(signboard(name, 0.44, '#7d1f16').turn(0 if s < 0 else np.pi).move(0, s * 0.14, high + 0.09))
    # 斗拱：一格一格疊上去
    for a, b, z in ((-inner, inner, high + 0.60), (-outer, -inner, high - 0.95), (inner, outer, high - 0.95)):
        for x in np.linspace(a + 0.1, b - 0.1, max(2, int((b - a) / 0.62))):
            for i, (d, c) in enumerate(((0.16, '#24505a'), (0.30, '#b5412c'), (0.44, '#24505a'))):
                g.append(box((x - 0.10 - 0.03 * i, -d, z + i * 0.10), (x + 0.10 + 0.03 * i, d, z + i * 0.10 + 0.085), 'gloss', hexa(c) * 0.85, 0.008))
    g += [p.move(0, 0, high + 0.98) for p in gable(wide + 0.3, 0.5, 0, 32, 0.45, 0.75, tint, 5, 0.3, up=0.6)[0]]
    for s in (-1, 1):
        g += [p.move(s * (inner + outer) / 2, 0, high - 0.56) for p in gable(1.5, 0.4, 0, 32, 0.40, 0.62, tint, 7 + s, 0.3, up=0.45)[0]]
        g.append(lantern(0.30, word='福').move(s * wide * 0.27, -0.02, high - 0.42))
    return join(g).on_vertices()


def pavilion(a=1.5, high=2.3, n=6, tint=SLATE, seed=0, bench=True, lit=True):
    """亭子：n 根柱子、攢尖頂"""
    g = []
    R = a / np.cos(np.pi / n)
    for i in range(n):
        q = 2 * np.pi * (i + 0.5) / n
        c = V(np.cos(q), np.sin(q), 0) * R * 0.94
        g += [tube(np.array([c - Z * 0.3, c + Z * high]), 0.095, 9, 'gloss', hexa(LACQUER) * 0.75, caps=None), lathe([(0, 0), (0.17, 0), (0.18, 0.09), (0.12, 0.18), (0, 0.18)], 9, 'stone').move(*c)]
        d = V(np.cos(q + 2 * np.pi / n), np.sin(q + 2 * np.pi / n), 0) * R * 0.94
        g += [sweep(np.array([c + Z * (high - 0.12), d + Z * (high - 0.12)]), 0.10, 0.20, 'gloss', hexa('#24505a') * 0.9)]
        if bench and i:
            g.append(railing([c, d], 0.55, LACQUER, 1.0, fret=True))
    g += ring_roof(n, 0.08, a + 0.75, high - 0.10, (a + 0.75) * 0.62, tint, seed, lift=0.42)
    g.append(finial(0.85).move(0, 0, high - 0.12 + (a + 0.75) * 0.62))
    if lit:
        g.append(lantern(0.24).move(0, 0, high + 0.12))
    return join(g).on_vertices()


def pagoda(levels, n=8, tint=SLATE, seed=0, lit=1.0, door=None, deck=True, far=()):
    """寶塔。`levels`：每一層（地板高度, 牆的半徑, 牆高, 屋簷伸出多少）"""
    g = []
    for i, (z, a, high, eave) in enumerate(levels):
        side = 2 * a * np.tan(np.pi / n)
        for k in range(n):
            q = 2 * np.pi * k / n
            nn, x = V(np.cos(q), np.sin(q), 0), V(-np.sin(q), np.cos(q), 0)
            w = Wall(nn * a - x * side / 2, x, nn, 0.55)
            panel(w, side, z, z + high, 'plaster', '#e2d3b4', seed + k)
            for s in (0.07, side - 0.07):
                w.beam((s, z), (s, z + high), 0.15, 0.08, 0.14, seed + k, LACQUER, 6)
            w.beam((0, z + high - 0.10), (side, z + high - 0.10), 0.20, 0.09, 0.14, seed + 3, LACQUER, 7)
            w.beam((0, z + 0.07), (side, z + 0.07), 0.14, 0.09, 0.14, seed + 4, LACQUER, 7)
            if door is None or (i, k) not in door:
                m = side * 0.5
                if k % 2 == 0 or i == 0:
                    lattice(w, m - side * 0.26, z + 0.55, m + side * 0.26, z + high - 0.42, 4, 5, lit * (0.8 + 0.3 * ((k * 7 + i) % 3) / 2), LACQUER, seed + k + i * 9, 'step' if i % 2 else 'grid')
                else:
                    pane(w, m - side * 0.2, z + 0.7, m + side * 0.2, z + high - 0.55, lit * 0.8, seed + k)
                    slats(w, [(m - side * 0.2 + side * 0.4 * j / 6 - 0.012, z + 0.7, m - side * 0.2 + side * 0.4 * j / 6 + 0.012, z + high - 0.55) for j in range(7)], 0.05, LACQUER)
            else:
                pane(w, side * 0.5 - 0.62, z + 0.12, side * 0.5 + 0.62, z + min(high - 0.3, 2.0), lit * 0.9, seed)
            g += w.parts
        last = i == len(levels) - 1
        rise = (a + eave) * 0.62 if last else eave * 0.55 + 0.18
        a_in = 0.08 if last else a - 0.02
        g += ring_roof(n, a_in, a + eave, z + high - 0.18 - (0.0 if last else 0.02), rise, tint, seed + i, lift=0.45, curve=0.45 if last else 0.3, coarse=i in far)
        if last:
            g.append(finial(1.5).move(0, 0, z + high - 0.2 + rise))
        for k in range(n):
            q = 2 * np.pi * (k + 0.5) / n
            c = V(np.cos(q), np.sin(q), 0) * (a + eave) / np.cos(np.pi / n) * 0.90
            g.append(lantern(0.15, seed=k).move(c[0], c[1], z + high + 0.02))
    return join(g)


# ── 植物 ──
def crown(c, r, n=190, tint='#6f9350', seed=0, leaf=1.0, dark=0.24, flat=0.82, level=1):
    """一團葉子：裡面一顆深色的球，外面的葉片像鱗片一樣一片疊一片，尖端往外翹。葉片大小照片數算，剛好蓋滿"""
    rng = np.random.default_rng(seed)
    c = np.asarray(c, float)
    p, f = kit.ico(level)
    p = p * (1 + 0.16 * kit.N0(p * 1.3 + seed))[:, None] * r * 0.76 * [1, 1, flat]
    core = mesh(p + c, f, 'leaf', 90, hexa(tint) * dark)
    i = np.arange(n) + 0.5
    ph, th = np.arccos(1 - 2 * i / n), np.pi * (1 + 5**0.5) * i
    d = np.column_stack([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)])
    d = unit(d + rng.normal(0, 0.08, d.shape))
    size = leaf * r * np.sqrt(33.6 / n)
    d = d[d[:, 2] > -0.80]
    n = len(d)
    at = c + d * [1, 1, flat] * r * (rng.uniform(0.80, 0.94, n) * (1 + 0.16 * kit.N0(d * 1.3 + seed)))[:, None]
    # 葉尖順著球面往下、稍微往外；左右歪一點
    down = -Z - d * (-d[:, 2:3])
    down = unit(np.where(np.linalg.norm(down, axis=1, keepdims=True) < 0.25, np.cross(d, rng.normal(size=(n, 3))), down))
    a = unit(down + np.cross(d, down) * rng.normal(0, 0.55, (n, 1)) + d * rng.uniform(0.25, 0.62, (n, 1)))
    s = unit(np.cross(a, d))
    l = (size * rng.uniform(0.75, 1.25, n))[:, None]
    P = np.stack([at - a * l * 0.42, at + a * l * 0.05 + s * l * 0.40, at + a * l * 0.68, at + a * l * 0.05 - s * l * 0.40], 1)
    N = np.repeat(unit(d + 0.35 * unit(np.cross(s, a)) * np.sign((np.cross(s, a) * d).sum(-1))[:, None])[:, None], 4, 1)
    U = np.tile(np.array([[0, 0.5], [0.5, 1], [1, 0.5], [0.5, 0]]), (n, 1, 1)) * 0.9 + rng.random((n, 1, 2)) * 3
    shade = (0.62 + 0.55 * (d[:, 2] * 0.5 + 0.5)) * rng.uniform(0.82, 1.2, n)
    T = np.repeat((hexa(tint) * shade[:, None] * (1 + rng.normal(0, 0.05, (n, 3))))[:, None], 4, 1) * np.array([0.60, 1.0, 1.28, 1.0])[None, :, None]
    q = np.arange(n)[:, None] * 4 + np.array([[0, 1, 2, 3]])
    leaves = kit.fix(Part(P.reshape(-1, 3), q, N.reshape(-1, 3), U.reshape(-1, 2), 'leaf', T.reshape(-1, 3), sway=0.55))
    core.sway[:] = 0.4
    return join([core, leaves])


def tree(high=5.0, seed=0, tint='#6f9350', wide=0.9, puffs=7, leaf=1.0, n=220, bend=0.5, bark='#a08d80', far=False):
    """闊葉樹：彎彎的樹幹、幾團葉子"""
    rng = np.random.default_rng(seed)
    w = rng.uniform(0, 6.28)
    lean = V(np.cos(w), np.sin(w), 0) * bend
    trunk = np.array([(0, 0, -0.4), *(lean * high * 0.10 * q**1.4 + Z * high * 0.52 * q for q in (0.33, 0.66, 1.0))])
    g = [tube(kit.spline(trunk, 7), np.linspace(high * 0.045, high * 0.024, 7), 5 if far else 8, 'bark', hexa(bark), caps=None, seed=seed, bulge=0.12)]
    top = trunk[-1]
    for i in range(puffs):
        q = 2 * np.pi * (i * 0.618 + rng.random() * 0.1)
        k = i / max(puffs - 1, 1)
        reach = high * 0.24 * wide * (1.25 - 0.95 * k)
        c = top + V(np.cos(q) * reach, np.sin(q) * reach, high * (0.02 + 0.33 * k) + rng.normal(0, 0.10))
        r = high * 0.19 * rng.uniform(0.85, 1.15) * (1.08 - 0.25 * k) * (1.25 if far else 1)
        g.append(crown(c, r, n if not far else 70, tint, seed * 31 + i, leaf, level=1 if not far else 0))
        if not far and k < 0.8:
            g.append(tube(np.array([trunk[-2] * 0.5 + top * 0.5, (top + c) / 2 - Z * 0.1, c]), [high * 0.017, high * 0.012, high * 0.006], 5, 'bark', hexa(bark), caps=None, seed=i))
    return join(g).on_vertices()


def bamboo(high=5.5, count=7, seed=0, tint='#8fae58', far=False):
    """一叢竹子"""
    rng = np.random.default_rng(seed)
    g = []
    P, N, T, U = [], [], [], []
    for i in range(count):
        q, r = rng.uniform(0, 6.28), rng.uniform(0.05, 0.55)
        a = V(np.cos(q) * r, np.sin(q) * r, -0.2)
        h = high * rng.uniform(0.72, 1.05)
        way = V(np.cos(q), np.sin(q), 0) * rng.uniform(0.10, 0.28) * h
        t = np.linspace(0, 1, 7)
        path = a + way * (t**2.2)[:, None] + Z * (h * (t - 0.10 * t**4))[:, None]
        g.append(tube(path, np.linspace(0.042, 0.012, 7), 4 if far else 6, 'gloss', hexa(tint) * rng.uniform(0.55, 0.85), caps=None, seed=i))
        g[-1].sway = np.repeat(t**2 * 0.7, len(g[-1].p) // 7)
        for k in range(8 if far else 22):
            s = rng.uniform(0.42, 1.0)
            c = V(*[np.interp(s, t, path[:, j]) for j in range(3)])
            w = rng.uniform(0, 6.28)
            d = unit(V(np.cos(w), np.sin(w), rng.uniform(-0.5, 0.25)))
            l = rng.uniform(0.30, 0.62) * (1.6 if far else 1)
            c = c + d * 0.12
            side = unit(np.cross(d, Z)) * l * 0.10
            for m in range(1 if far else 3):
                e = unit(d + side * rng.uniform(-6, 6) / l * 0.6 - Z * rng.uniform(0, 0.5))
                sd = unit(np.cross(e, Z)) * l * 0.10
                P.append([c, c + e * l * 0.45 + sd, c + e * l - Z * l * 0.18, c + e * l * 0.45 - sd])
                nn = unit(np.cross(sd, e))
                N.append([nn * np.sign(nn[2] + 1e-6)] * 4)
                T.append([hexa(tint) * rng.uniform(0.7, 1.2)] * 4)
                U.append(np.array([[0, 0.5], [0.5, 0.9], [1, 0.5], [0.5, 0.1]]) * 0.5 + rng.random(2))
    p = np.array(P).reshape(-1, 3)
    leaf = kit.fix(Part(p, np.arange(len(p)).reshape(-1, 4), np.array(N).reshape(-1, 3), np.array(U).reshape(-1, 2), 'leaf', np.array(T).reshape(-1, 3), sway=0.8))
    back = leaf.copy()
    back.f, back.n = back.f[:, ::-1], -back.n
    back.tint *= 0.75
    return join(g + [leaf, back]).on_vertices()


def tuft(size=0.4, seed=0, tint='#7f9a55', n=11):
    """一叢長草"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(n):
        q = rng.uniform(0, 6.28)
        d = V(np.cos(q), np.sin(q), 0)
        l, s = size * rng.uniform(0.6, 1.15), unit(V(-d[1], d[0], 0) + rng.normal(0, 0.2, 3)) * size * 0.045
        t = np.array([0, 0.45, 0.8, 1.0])
        mid = d * 0.04 + d * (l * 0.55 * t**1.8)[:, None] + Z * (l * (t - 0.32 * t**2.4))[:, None]
        half = s * np.array([1.0, 0.8, 0.45, 0.02])[:, None]
        p = np.stack([mid - half, mid + half], 1)
        part = surface(p, 'leaf', np.stack(np.broadcast_arrays(t[:, None], np.array([[0, 0.12]])), -1) + rng.random(2), hexa(tint) * rng.uniform(0.7, 1.25))
        part.n = unit(part.n * 0.4 + Z)
        part.tint *= np.repeat(0.55 + 0.6 * t, 2)[:, None]
        part.sway = np.repeat(t * 0.5, 2)
        back = part.copy()
        back.f = back.f[:, ::-1]
        g += [part, back]
    return join(g).on_vertices()


def fern(size=0.55, seed=0, tint='#5f8a48', n=8):
    """蕨：羽狀的葉子往四面垂"""
    rng = np.random.default_rng(seed)
    g = []
    for i in range(n):
        q = 2 * np.pi * (i + rng.uniform(-0.2, 0.2)) / n
        d, s = V(np.cos(q), np.sin(q), 0), V(-np.sin(q), np.cos(q), 0)
        l = size * rng.uniform(0.75, 1.15)
        t = np.linspace(0, 1, 6)
        mid = d * (l * (t**0.9))[:, None] + Z * (l * (0.62 * t - 0.75 * t**2.4) + 0.03)[:, None]
        half = l * 0.17 * np.array([0.15, 0.8, 1.0, 0.8, 0.45, 0.03])
        p = np.stack([mid - s * half[:, None] - Z * half[:, None] * 0.45, mid, mid + s * half[:, None] - Z * half[:, None] * 0.45], 1)
        part = surface(p, 'leaf', np.stack(np.broadcast_arrays(np.array([[0, 0.35, 0.7]]), t[:, None] * 1.6), -1), hexa(tint) * rng.uniform(0.75, 1.2))
        if part.n[:, 2].mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        part.sway = np.repeat(t * 0.35, 3)
        back = part.copy()
        back.f, back.n = back.f[:, ::-1], -back.n
        back.tint *= 0.6
        g += [part, back]
    return join(g).on_vertices()


def pot(s=1.0, seed=0, tint='#8a5a42', plant='bush', leaf='#6f9350'):
    """盆栽"""
    g = [lathe([(0.0, 0), (0.17, 0), (0.24, 0.26), (0.27, 0.27), (0.27, 0.33), (0.22, 0.33), (0.20, 0.28), (0, 0.28)], 14, 'gloss' if seed % 2 else 'clay', hexa(tint))]
    if plant == 'bush':
        g.append(crown((0, 0, 0.58), 0.33, 70, leaf, seed))
    elif plant == 'fern':
        g.append(fern(0.5, seed, leaf).move(0, 0, 0.28))
    else:
        g.append(tuft(0.6, seed, leaf, 14).move(0, 0, 0.28))
    return join(g).on_vertices().scale(s)


# ── 街上的東西 ──
def umbrella(r=0.95, tint='#c8452e', seed=0, ribs=16, open_=0.42, handle=True):
    """油紙傘，傘頂朝上，中心在傘骨收起來的地方"""
    a = np.linspace(0, 2 * np.pi, ribs * 2 + 1)
    q = np.array([0.03, 0.3, 0.62, 1.0])
    dip = np.where(np.arange(ribs * 2 + 1) % 2, 1.0, 0.0)
    p = np.stack([q[:, None] * r * np.cos(a) * (1 - 0.03 * dip), q[:, None] * r * np.sin(a) * (1 - 0.03 * dip), r * open_ * (1 - q[:, None] ** 1.35) - 0.025 * dip * q[:, None] * r], -1)
    c = surface(p, 'cloth', tint=1.0)
    if c.n[:, 2].mean() < 0:
        c.f, c.n = c.f[:, ::-1], -c.n
    ring = np.repeat(q, ribs * 2 + 1)
    c.tint = hexa(tint) * (1.05 - 0.25 * np.tile(1 - dip, 4))[:, None]
    band = (ring > 0.55) & (ring < 0.7)
    c.tint[band] = c.tint[band] * 0.35 + hexa('#f0e2c4') * 0.65
    b = c.copy()
    b.f, b.n = b.f[:, ::-1], -b.n
    b.tint = b.tint * 0.55
    g = [c, b, lathe([(0.0, r * open_ + 0.10), (0.03, r * open_ + 0.05), (0.05, r * open_ - 0.01)], 7, 'wood', hexa(DARK))]
    if handle:
        g.append(tube(np.array([(0, 0, r * open_), (0, 0, -r * 0.95)]), 0.018, 6, 'wood', hexa('#c9a97c')))
    return join(g).on_vertices()


def table(s=1.0, seed=0):
    """茶桌：矮桌、茶壺、杯子、兩張凳子"""
    rng = np.random.default_rng(seed)
    w = hexa(DARK)
    g = [box((-0.55, -0.38, 0.44), (0.55, 0.38, 0.50), 'wood', w * 1.1, 0.012)] + [box((x - 0.035, y - 0.035, 0), (x + 0.035, y + 0.035, 0.45), 'wood', w, 0.008) for x in (-0.47, 0.47) for y in (-0.31, 0.31)]
    g += [lathe([(0, 0.50), (0.07, 0.50), (0.12, 0.56), (0.12, 0.61), (0.06, 0.67), (0.025, 0.68), (0.03, 0.71), (0, 0.72)], 12, 'clay', hexa('#7d4a38')).move(-0.12, 0.05, 0), tube(np.array([(0.0, 0.05, 0.58), (0.06, 0.05, 0.62), (0.09, 0.05, 0.66)]), [0.022, 0.015, 0.010], 6, 'clay', hexa('#7d4a38'), caps=None)]
    for i in range(4):
        q = rng.uniform(0, 6.28)
        g.append(lathe([(0, 0.50), (0.025, 0.50), (0.045, 0.545), (0.038, 0.545), (0.02, 0.515), (0, 0.515)], 9, 'gloss', hexa('#dfe5e2')).move(0.22 + 0.12 * np.cos(q + i * 1.6), 0.15 * np.sin(q + i * 1.6), 0))
    for y in (-0.72, 0.72):
        g += [lathe([(0, 0.30), (0.17, 0.30), (0.18, 0.34), (0.15, 0.36), (0, 0.36)], 12, 'wood', w)] and [box((-0.26, y - 0.14, 0.30), (0.26, y + 0.14, 0.355), 'wood', w * 1.05, 0.01)] + [box((x - 0.025, y - 0.09, 0), (x + 0.025, y + 0.09, 0.31), 'wood', w * 0.9, 0.006) for x in (-0.2, 0.2)]
    return join(g).on_vertices().scale(s)


def jar(s=1.0, seed=0, tint='#6d4a3a', lid=True):
    """大陶甕"""
    g = [lathe([(0, 0), (0.20, 0), (0.34, 0.26), (0.36, 0.46), (0.27, 0.66), (0.20, 0.72), (0.24, 0.78), (0.24, 0.81), (0.16, 0.81), (0.16, 0.6), (0, 0.6)], 16, 'gloss' if seed % 2 else 'clay', hexa(tint), 45)]
    if lid:
        g.append(lathe([(0.27, 0.79), (0.24, 0.87), (0.08, 0.92), (0.05, 0.98), (0, 0.99)], 12, 'cloth', hexa('#a83222')))
        g.append(rig.letters('酒' if seed % 2 else '茶', 0.26, 0.0, 0.008, '#1c1512').move(0, -0.362, 0.40))
    return join(g).on_vertices().scale(s)


def steps(wide, rise, run, n, seed=0, tint=1.0, lip=0.03):
    """石階：第一階在 y = 0，往 +y 上去，一階一塊長石條"""
    rng = np.random.default_rng(seed)
    C, T = [], []
    for i in range(n):
        x = -wide / 2
        while x < wide / 2 - 0.05:
            l = min(rng.uniform(0.9, 1.9), wide / 2 - x)
            if wide / 2 - x - l < 0.4:
                l = wide / 2 - x
            c = kit.corners((x + 0.006, i * run - lip, (i - 1.4) * rise), (x + l - 0.006, (i + 1) * run + 0.05, (i + 1) * rise)) + rng.uniform(-0.008, 0.008, (8, 3))
            C.append(c), T.append(np.asarray(tint) * rng.uniform(0.82, 1.12) * np.ones(3))
            x += l
    return kit.blocks(np.array(C), 0.018, 'stone', np.array(T), seed=seed, skip=(4,)).dust(0.6, 0.8, 1.2, seed, 'grass')


def boat(long=4.2, seed=0, tint='#4a7f86', lamp=True):
    """小漁船：船身、船艙、桅杆上的燈"""
    t = np.linspace(-1, 1, 13)
    wide = 0.72 * np.sqrt(np.clip(1 - np.abs(t) ** 2.6, 0, 1)) * long / 4.2 + 0.03
    keel, top = -0.28 + 0.34 * np.abs(t) ** 3, 0.34 + 0.34 * np.clip(t, 0, 1) ** 2.2 + 0.12 * np.clip(-t, 0, 1) ** 2
    prof = [(0.0, 0.0), (0.55, 0.10), (0.92, 0.55), (1.0, 1.0)]
    rows = [[(x * long / 2, s * w * a, k + (h - k) * b) for s, a, b in [(-1, *p) for p in prof[::-1]] + [(1, *p) for p in prof[1:]]] for x, w, k, h in zip(t, wide, keel, top)]
    p = np.array(rows)
    hull = surface(p, 'wood', tint=hexa(tint))
    if (hull.n * (hull.p - V(0, 0, 0.1))).sum(-1).mean() < 0:
        hull.f, hull.n = hull.f[:, ::-1], -hull.n
    inn = hull.copy()
    inn.p = inn.p * [0.95, 0.90, 1.0] + V(0, 0, 0.02)
    inn.f, inn.n = inn.f[:, ::-1], -inn.n
    inn.tint = np.tile(hexa('#b58a62'), (len(inn.p), 1))
    floor = np.stack([np.column_stack([t * long / 2 * 0.95, -wide * 0.72, np.maximum(keel + 0.22, 0.02)]), np.column_stack([t * long / 2 * 0.95, wide * 0.72, np.maximum(keel + 0.22, 0.02)])], 1)
    deck = surface(floor, 'wood', tint=hexa('#a97f5a'))
    if deck.n[:, 2].mean() < 0:
        deck.f, deck.n = deck.f[:, ::-1], -deck.n
    g = [hull, inn, deck, sweep(p[:, 0] + Z * 0.02, 0.07, 0.07, 'wood', hexa('#e6dcc4')), sweep(p[:, -1] + Z * 0.02, 0.07, 0.07, 'wood', hexa('#e6dcc4')),
         box((-long * 0.30, -0.42, 0.05), (-long * 0.02, 0.42, 0.95), 'wood', hexa('#e2d6bc'), 0.03), box((-long * 0.33, -0.52, 0.95), (long * 0.02, 0.52, 1.03), 'wood', hexa(tint) * 0.8, 0.02),
         tube(np.array([(long * 0.12, 0, 0), (long * 0.12, 0, 2.3)]), 0.035, 6, 'wood', hexa(DARK))]
    if lamp:
        g += [tube(np.array([(long * 0.12, 0, 2.2), (long * 0.45, 0, 0.75)]), 0.008, 4, 'cloth', 0.15, caps=None), tube(np.array([(long * 0.12, 0, 2.2), (-long * 0.45, 0, 0.6)]), 0.008, 4, 'cloth', 0.15, caps=None)]
        for q in (0.25, 0.5, 0.75):
            g.append(lantern(0.11, PAPER * 1.2, tassel=False).move(long * (0.12 + 0.33 * q), 0, 2.2 - 1.45 * q))
        g.append(kit.surface(np.array([[(-long * 0.021, y, zz) for zz in (0.55, 0.85)] for y in (-0.3, 0.3)]), 'glow', tint=PAPER, flip=True))
        g[-1].n[:] = V(1, 0, 0)
        kit.fix(g[-1])
    return join(g).on_vertices()
