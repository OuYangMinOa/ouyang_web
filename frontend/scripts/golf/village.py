"""雪地山村的零件：房子、樹、圍籬、燈、井、木桶……尺寸比真的矮胖，線條歪歪的，像童話書的插圖。"""
import numpy as np

import kit
from kit import Part, REPEAT, V, beam, blocks, box, chart, corners, hexa, icicles, join, lathe, mesh, pillow, smooth, surface, tube, unit

TIMBER = '#a68c78'
WARM = hexa('#ffb45c')


# ── 牆 ──
class Wall:
    """一面牆：`o` 左下角（從外面看）、`x` 往右、`n` 朝外。零件用（往右, 往上, 往外）的座標放"""

    def __init__(self, o, x, n, dense=0.55):
        self.o, self.x, self.n = V(*o), unit(x), unit(n)
        self.up = V(0, 0, 1)
        self.c, self.dense, self.parts = chart(), dense, []

    def at(self, u, v, w=0.0):
        return self.o + self.x * u + self.up * v + self.n * w

    def put(self, part, rank):
        part.project(self.o, self.x, self.up, rank, self.c, self.dense, 0.03)
        self.parts.append(part)

    def beam(self, a, b, w=0.17, out=0.06, deep=0.12, seed=0, base=TIMBER, rank=2):
        p, q = self.at(*a, out - deep / 2), self.at(*b, out - deep / 2)
        self.put(beam(p, q, deep, w, seed=seed, up=np.cross(self.n, unit(q - p)), base=base, wobble=0.006, cuts=max(1, round(np.linalg.norm(q - p) / 1.7))), rank)

    def slab(self, u0, v0, u1, v1, w0, w1, layer='wood', tint=1.0, bevel=0.012, grain=0, seed=0, rank=3):
        c = np.array([self.at((u0, u1)[i & 1], (v0, v1)[i >> 2 & 1], (w0, w1)[i >> 1 & 1]) for i in range(8)])
        self.put(blocks(c[None], bevel, layer, np.asarray(tint, float) * np.ones(3), grain, seed=seed), rank)


def plaster(w, wide, top, tint, seed=0, low=0.0):
    """灰泥面：`top(u)` 是每個位置的高度"""
    u = np.linspace(0, wide, max(3, int(wide / 0.45) + 1))
    rows = 7
    h = np.array([top(q) for q in u])
    v = low + (h - low)[:, None] * np.linspace(0, 1, rows)
    p = w.o + w.x * u[:, None, None] + w.up * v[..., None]
    part = surface(p, 'plaster', np.stack([np.broadcast_to(u[:, None], v.shape), v], -1).reshape(-1, 2) / REPEAT['plaster'] + seed * 0.31, hexa(tint))
    if (part.n @ w.n).mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    part.dark(w.o[2] + low, w.o[2] + low + 0.7, 0.22)
    w.put(part, 0)


def stone_rows(w, u0, u1, v0, v1, seed=0, course=0.27, lo=0.32, hi=0.7, out=0.05, tint='#ffffff', deep=0.16, holes=(), rank=1, snow=0.4):
    """一排一排的石塊。`holes`：((u0, v0, u1, v1)…) 不砌的地方（門窗）"""
    rng = np.random.default_rng(seed)
    rows = max(1, round((v1 - v0) / course))
    h = (v1 - v0) / rows
    C = []
    for r in range(rows):
        u = u0 - rng.uniform(0, 0.25)
        while u < u1 - 0.03:
            l = rng.uniform(lo, hi)
            a, b = max(u, u0), min(u + l, u1)
            if u1 - b < lo * 0.5:
                b = u1
            z0, z1 = v0 + r * h, v0 + (r + 1) * h
            u = b if b == u1 else u + l
            if b - a < 0.06 or any(a < x1 - 0.02 and b > x0 + 0.02 and z0 < y1 - 0.02 and z1 > y0 + 0.02 for x0, y0, x1, y1 in holes):
                if b - a >= 0.06:
                    # 門窗旁邊：切短
                    for x0, y0, x1, y1 in holes:
                        if z0 < y1 - 0.02 and z1 > y0 + 0.02:
                            if a < x0 - 0.08 and b > x0:
                                C.append(_stone(w, a, x0, z0, z1, out, deep, rng))
                            if b > x1 + 0.08 and a < x1:
                                C.append(_stone(w, x1, b, z0, z1, out, deep, rng))
                continue
            C.append(_stone(w, a, b, z0, z1, out, deep, rng))
            if b >= u1:
                break
    if not C:
        return
    C = np.array(C)
    t = (1 + rng.normal(0, 0.14, (len(C), 1))) * (1 + rng.normal(0, 0.025, (len(C), 3))) * hexa(tint)
    part = blocks(C, rng.uniform(0.018, 0.035, len(C)), 'stone', t, seed=seed, skip=(2,))
    part.dark(w.o[2] + v0, w.o[2] + v0 + 0.4, 0.25)
    w.put(part.dust(snow, 0.6, 0.95, seed), rank)


def _stone(w, a, b, z0, z1, out, deep, rng):
    g = 0.010
    o = out + rng.uniform(-0.012, 0.03)
    c = []
    for i in range(8):
        u = (a + g, b - g)[i & 1]
        v = (z0 + g, z1 - g)[i >> 2 & 1]
        d = (o - deep, o)[i >> 1 & 1]
        j = rng.uniform(-0.012, 0.012, 3)
        c.append(w.at(u + j[0], v + j[1], d + j[2] * (i >> 1 & 1)))
    return np.array(c)


def window(w, u, v, wide=0.72, high=0.86, seed=0, shutters='#7f8f86', lit=1.0, snow=True, base=TIMBER):
    """木窗：窗框、十字、會發亮的玻璃、窗板、積雪的窗台"""
    rng = np.random.default_rng(seed)
    a, b = u - wide / 2, u + wide / 2
    pane = Part([w.at(a, v, 0.005), w.at(b, v, 0.005), w.at(b, v + high, 0.005), w.at(a, v + high, 0.005)], [[0, 1, 2, 3]],
                np.tile(w.n, (4, 1)), [[0, 0], [1, 0], [1, 1], [0, 1]], 'glow', WARM * lit, mix=1.0)
    kit.fix(pane)
    w.put(pane, 3)
    t = 0.075
    w.beam((a - t / 2, v - t), (a - t / 2, v + high + t), t * 1.3, 0.085, 0.09, seed, base, 5)
    w.beam((b + t / 2, v - t), (b + t / 2, v + high + t), t * 1.3, 0.085, 0.09, seed + 1, base, 5)
    w.beam((a - t * 1.6, v + high + t / 2), (b + t * 1.6, v + high + t / 2), t * 1.5, 0.10, 0.11, seed + 2, base, 6)
    w.beam((u, v), (u, v + high), 0.04, 0.045, 0.05, seed + 3, base, 4)
    for k in (0.36, 0.7):
        w.beam((a, v + high * k), (b, v + high * k), 0.035, 0.045, 0.05, seed + 4, base, 4)
    w.slab(a - t * 2, v - t * 1.9, b + t * 2, v - t * 0.7, -0.02, 0.19, 'wood', hexa(base), 0.015, seed=seed, rank=6)
    if snow:
        s = pillow(w.at(a - t * 1.8, v - t * 0.72, 0.09), w.at(b + t * 1.8, v - t * 0.72, 0.09), 0.17, 0.07, seed, rows=5, step=0.2, droop=0.02)
        s.on_vertices()
        w.parts.append(s)
    if shutters:
        for side in (-1, 1):
            e = a - t * 1.7 if side < 0 else b + t * 1.7
            sw = wide * 0.46
            x0, x1 = (e - sw, e) if side < 0 else (e, e + sw)
            n = 3
            for i in range(n):
                q0, q1 = x0 + (x1 - x0) * i / n + 0.004, x0 + (x1 - x0) * (i + 1) / n - 0.004
                w.slab(q0, v - 0.02 + rng.uniform(-0.01, 0.01), q1, v + high + 0.02 + rng.uniform(-0.01, 0.01), 0.02, 0.055, 'wood', hexa(shutters) * rng.uniform(1.0, 1.35), 0.008, 2, seed + i, 4)
            for k in (0.18, 0.8):
                w.slab(x0 + 0.02, v + high * k - 0.035, x1 - 0.02, v + high * k + 0.035, 0.055, 0.08, 'wood', hexa(shutters) * 0.95, 0.008, 0, seed + 7, 5)


def door(w, u, wide=0.95, high=1.9, seed=0, color='#a5673f', base=TIMBER, step=True):
    rng = np.random.default_rng(seed)
    a = u - wide / 2
    n = 5
    for i in range(n):
        x0, x1 = a + wide * i / n + 0.004, a + wide * (i + 1) / n - 0.004
        arch = high - 0.16 * (abs((x0 + x1) / 2 - u) / (wide / 2)) ** 2
        w.slab(x0, 0, x1, arch, -0.02, 0.03, 'wood', hexa(color) * rng.uniform(0.9, 1.25), 0.01, 2, seed + i, 3)
    for v in (0.4, 1.35):
        w.slab(a + 0.03, v - 0.035, a + wide * 0.72, v + 0.035, 0.03, 0.05, 'metal', 1.0, 0.006, 0, seed, 5)
    w.put(tube(np.array([w.at(a + wide * 0.84, 0.95, 0.03), w.at(a + wide * 0.84, 0.95, 0.09)]), 0.045, 8, 'metal', hexa('#d8a955') * 2, caps='metal'), 6)
    for x in (a - 0.08, a + wide + 0.08):
        w.beam((x, 0), (x, high + 0.08), 0.17, 0.09, 0.14, seed + 3, base, 5)
    w.beam((a - 0.24, high + 0.08), (a + wide + 0.24, high + 0.08), 0.2, 0.12, 0.16, seed + 4, base, 6)
    if step:
        for i, (d, h) in enumerate(((0.62, 0.0), (0.34, 0.16))):
            c = np.array([w.at((a - 0.2, a + wide + 0.2)[i2 & 1], (h - 0.3, h + 0.02)[i2 >> 2 & 1] - w.o[2] * 0, (-0.05, d)[i2 >> 1 & 1]) for i2 in range(8)])
            w.parts.append(blocks(c[None], 0.03, 'stone', rng.uniform(0.9, 1.1), seed=seed + i).dust(0.7, 0.6, 0.95, seed))


# ── 屋頂 ──
def roof_side(o, x, y, long, deep, rise, tint='#8d5a55', seed=0, sag=0.14, flare=0.34, snow=0.55, over=0.0, tile=(0.44, 0.40), spread=0.13):
    """一面斜屋頂。`o`：屋簷左端（從外面看）；`x`：往右；`y`：往屋脊的水平方向；`deep` 水平深度、`rise` 高差。

    瓦片一片一片做，屋脊中間塌一點、屋簷往外翹；上面蓋一大片雪"""
    o, x, y = V(*o), unit(x), unit(y)
    rng = np.random.default_rng(seed)
    slope = np.hypot(deep, rise)

    def spot(u, v, h=0.0):
        """u 沿著屋脊、v 沿著斜面往上（公尺）、h 離屋面多高"""
        u, v, h = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float), np.asarray(h, float))
        k = np.clip(v / slope, -0.2, 1.1)
        bend = flare * (1 - np.clip(k, 0, 1)) ** 3
        dip = -sag * np.sin(np.pi * np.clip(u / long, 0, 1)) * (0.35 + 0.65 * np.clip(k, 0, 1))
        z = rise * k + bend + dip
        nz = unit(-y * rise + V(0, 0, 1) * deep)
        return o + x * u[..., None] + y * (deep * k)[..., None] + V(0, 0, 1) * z[..., None] + nz * h[..., None]

    c = chart()
    ny = unit(y * deep + V(0, 0, rise))
    parts = []

    def put(part, rank):
        parts.append(part.project(o, x, ny, rank, c, 0.6, 0.03))

    # 底板
    uu, vv = np.meshgrid(np.linspace(0, long, int(long / 0.6) + 2), np.linspace(0, slope, 6), indexing='ij')
    deck = surface(spot(uu, vv, -0.02), 'wood', np.stack([uu, vv], -1).reshape(-1, 2) / REPEAT['wood'], hexa('#7a6350'))
    up = unit(-y * rise + V(0, 0, 1) * deep)
    if (deck.n @ up).mean() < 0:
        deck.f, deck.n = deck.f[:, ::-1], -deck.n
    under = deck.copy()
    under.f, under.n, under.p = under.f[:, ::-1], -under.n, under.p - up * 0.035
    parts.append(under.paint(0.8).on_vertices())
    put(deck, 0)
    # 積雪的下緣：起伏的一條線
    line = np.linspace(0, long, int(long / 0.3) + 2)
    edge = slope * (1 - snow) * (1 + 0.55 * kit.N0(np.column_stack([line * 0.55 + seed * 3.1, 0 * line, 0 * line]), 1, 2))
    edge = np.clip(edge, 0.05, slope - 0.4)
    # 瓦片
    tw, th = tile
    rows = int(np.ceil(slope / th))
    P, N, U, F, T = [], [], [], [], []
    k = 0
    cols = np.array([-0.5, -0.27, 0.27, 0.5])
    bow = np.array([0.0, 0.032, 0.032, 0.0])
    base = hexa(tint)
    for r in range(rows):
        v0 = r * th - 0.05
        n = int(np.ceil(long / tw)) + 1
        for i in range(n):
            u = (i + (r % 2) * 0.5) * tw + rng.uniform(-0.015, 0.015)
            if u - tw / 2 < -0.05 or u + tw / 2 > long + 0.05:
                uc = np.clip(u, 0.2 * tw, long - 0.2 * tw)
                w = min(uc + 0.02, long - uc + 0.02, tw / 2) * 2
                if w < tw * 0.35:
                    continue
                u = uc
            else:
                w = tw
            if v0 > np.interp(u, line, edge) + 0.35:
                continue
            tilt, lift = rng.normal(0, 0.03), rng.uniform(0.045, 0.075)
            if rng.random() < 0.05:
                tilt *= 4
                lift += 0.03
            us = u + cols * w * 0.96
            top = spot(us + tilt * th, np.minimum(v0 + th * 1.12, slope), 0.012 + bow * 0.7)
            low = spot(us, v0 + abs(tilt) * 0.2, lift + bow)
            lip = spot(us, v0 + abs(tilt) * 0.2 + 0.006, -0.01)
            nn = unit(np.cross(low[3] - low[0], top[0] - low[0]))
            nn = nn if nn @ up > 0 else -nn
            bent = np.array([nn - x * 0.32, nn - x * 0.12, nn + x * 0.12, nn + x * 0.32])
            front = -ny + up * 0.25
            P += [low, top, low, lip]
            N += [bent, bent, np.tile(front, (4, 1)), np.tile(front, (4, 1))]
            off = rng.random(2) * 3
            U += [np.column_stack([us, np.full(4, v0)]) / REPEAT['clay'] + off, np.column_stack([us, np.full(4, v0 + th)]) / REPEAT['clay'] + off,
                  np.column_stack([us, np.full(4, v0)]) / REPEAT['clay'] + off, np.column_stack([us, np.full(4, v0 - 0.06)]) / REPEAT['clay'] + off]
            for a in (0, 8):
                for j in range(3):
                    F.append([k + a + j, k + a + j + 1, k + a + j + 5, k + a + j + 4])
            F += [[k + 8, k + 12, k + 4, k + 4], [k + 11, k + 7, k + 15, k + 15]]
            t = base * (1 + rng.normal(0, spread)) * (1 + rng.normal(0, 0.035, 3))
            t = np.tile(t, (16, 1))
            t[8:] *= 0.72
            t[4:8] *= 0.8
            T.append(t)
            k += 16
    if P:
        f = np.array(F)
        part = Part(np.concatenate(P), f, unit(np.concatenate(N)), np.concatenate(U), 'clay', np.concatenate(T))
        kit.fix(part)
        part.only((part.f[:, 0] != part.f[:, 1]) & (part.f[:, 1] != part.f[:, 2]) & (part.f[:, 2] != part.f[:, 0]))
        part.dust(0.8, 0.86, 1.1, seed)
        put(part, 1)
    # 雪：下緣圓圓的、厚薄不一
    if snow:
        m = 9
        t = np.concatenate([[0, 0.05, 0.16, 0.38], np.linspace(0.7, 1, m - 4)])
        full = slope - edge
        near = np.minimum(np.array([0, 0.03, 0.12, 0.3]), 1)
        vs = np.concatenate([edge[:, None] + near[None], edge[:, None] + 0.3 + (full[:, None] - 0.3) * np.linspace(0, 1, m - 3)[None, 1:]], 1)
        thick = 0.17 * (1 + 0.5 * kit.N0(np.column_stack([line * 0.8 + seed, 0 * line + 9, 0 * line]), 1, 2))
        prof = np.array([0.1, 0.62, 0.95, 1.05] + [1.0] * (m - 4))
        side = np.minimum(line, long - line)
        round_ = np.sqrt(np.clip(side / 0.16, 0, 1)) * 0.75 + 0.25
        hs = 0.045 + (thick * round_)[:, None] * prof[None]
        hs = hs * (1 + 0.2 * kit.N0(np.stack([np.broadcast_to(line[:, None], vs.shape), vs, 0 * vs + seed], -1), 1.1, 2))
        hs[:, 0] = 0.0
        g = spot(np.broadcast_to(line[:, None], vs.shape), vs, hs)
        # 兩側往下包
        first, last = spot(line[0], vs[0], 0.0)[None], spot(line[-1], vs[-1], 0.0)[None]
        blanket = surface(np.concatenate([first, g, last]), 'snow')
        if (blanket.n @ up).mean() < 0:
            blanket.f, blanket.n = blanket.f[:, ::-1], -blanket.n
        put(blanket, 3)
    return parts, spot, slope, edge, line


def gable_roof(L, D, z, pitch=50, over=0.5, eave=0.45, tint='#8d5a55', seed=0, snow=0.55, sag=0.14, flare=0.32, base=TIMBER, ice=True, tile=(0.44, 0.40)):
    """人字形屋頂：屋脊沿著 x；`z` 是牆頂的高度"""
    rng = np.random.default_rng(seed)
    rise = np.tan(np.radians(pitch)) * D / 2
    drop = np.tan(np.radians(pitch)) * eave * 0.75
    deep = D / 2 + eave
    long = L + 2 * over
    out = []
    spots = []
    for s in (-1, 1):
        o = V(-long / 2 * (1 if s < 0 else -1), s * deep, z - drop)
        x = V(1, 0, 0) if s < 0 else V(-1, 0, 0)
        p, spot, slope, edge, line = roof_side(o, x, V(0, -s, 0), long, deep, rise + drop, tint, seed * 2 + (s > 0), sag, flare, snow * rng.uniform(0.75, 1.2), tile=tile)
        out += p
        spots.append((spot, slope, x))
        # 封簷板、椽子
        for u in (0.03, long - 0.03):
            q = spot(np.full(7, u), np.linspace(-0.02, slope, 7), -0.10)
            for i in range(6):
                out.append(beam(q[i], q[i + 1], 0.09, 0.24, seed=seed + i, up=V(0, 0, 1), cuts=1, base=base, wobble=0))
        for u in np.arange(0.45, long - 0.3, 0.75):
            a, b = spot(u, 0.02, -0.13), spot(u, 0.55, -0.13)
            out.append(beam(a, b, 0.10, 0.12, seed=int(u * 10) + seed, cuts=1, base=base))
        e = spot(np.array([0.0, long]), np.array([0.0, 0.0]), -0.06)
        out.append(beam(e[0], e[1], 0.07, 0.15, seed=seed + 40, base=base, wobble=0))
        if ice:
            a, b = spot(0.2, 0.0, -0.10), spot(long - 0.2, 0.0, -0.10)
            out.append(icicles(a - V(0, -s, 0) * 0.05, b - V(0, -s, 0) * 0.05, int(long * 3.2), 0.42, seed + (s > 0)))
    # 屋脊：一條圓木，上面有雪
    spot, slope, x = spots[0]
    ridge = spot(np.linspace(-0.12, long + 0.12, 12), np.full(12, slope), 0.03)
    out.append(tube(ridge, 0.11, 8, 'wood', hexa(base) * 0.85, seed=seed))
    s = kit.snow_on(ridge[1:-1] + V(0, 0, 0.05), 0.44, 0.2, seed, over=0.05, rows=7, droop=0.10)
    out.append(s)
    return out, z + rise


def chimney(at, high, w=0.62, seed=0, tint='#ffffff', pot=True):
    """石砌煙囪，有點歪"""
    rng = np.random.default_rng(seed)
    parts = []
    for o, x, n in _box_walls(w, w, 0):
        ww = Wall(o, x, n, 0.5)
        stone_rows(ww, 0, w, 0, high, seed + len(parts), 0.24, 0.24, 0.42, 0.02, tint, snow=0.3)
        parts += ww.parts
    parts.append(box((-w / 2 - 0.1, -w / 2 - 0.1, high), (w / 2 + 0.1, w / 2 + 0.1, high + 0.13), 'stone', 1.0, 0.03, 0.015, seed).dust(0.8))
    if pot:
        for i in range(2):
            x = -w * 0.2 + i * w * 0.42
            h = rng.uniform(0.32, 0.5)
            parts.append(lathe([(0.13, high + 0.1), (0.11, high + 0.1 + h * 0.8), (0.145, high + 0.12 + h * 0.85), (0.145, high + 0.1 + h), (0.09, high + 0.1 + h), (0.09, high + 0.1 + h * 0.6)], 10, 'clay', hexa('#a4674f')).move(x, 0, 0).dust(0.7, 0.8, 1.0))
    parts.append(pillow((-w / 2 - 0.08, 0, high + 0.12), (w / 2 + 0.08, 0, high + 0.12), w + 0.14, 0.10, seed, rows=6, step=0.2))
    g = join(parts)
    lean = rng.normal(0, 0.03, 2)
    g.warp(lambda p: p + np.column_stack([p[:, 2] * lean[0], p[:, 2] * lean[1], 0 * p[:, 2]]))
    return g.move(*at)


def _box_walls(L, D, z):
    """四面牆的（左下角, 往右, 朝外）：前、右、後、左"""
    a, b = L / 2, D / 2
    return [((-a, -b, z), V(1, 0, 0), V(0, -1, 0)), ((a, -b, z), V(0, 1, 0), V(1, 0, 0)),
            ((a, b, z), V(-1, 0, 0), V(0, 1, 0)), ((-a, b, z), V(0, -1, 0), V(-1, 0, 0))]


def framed(w, wide, z0, z1, seed, bays, tint, base=TIMBER, gable=None, open_=(), brace=0.6, gap=None):
    """木構架加灰泥的一層牆。`gable`：山牆的高度函數；`open_`：哪幾格留給門窗（不放斜撐）"""
    rng = np.random.default_rng(seed)
    top = (lambda u: z1) if gable is None else (lambda u: z1 + gable(u))
    plaster(w, wide, top, tint, seed, z0)
    t = 0.19
    for a, b in ([(0, wide)] if gap is None else [(0, gap[0]), (gap[1], wide)]):
        if b - a > 0.1:
            w.beam((a, z0 + t / 2), (b, z0 + t / 2), t, 0.075, 0.14, seed, base, 3)
    w.beam((0, z1 - t / 2), (wide, z1 - t / 2), t, 0.075, 0.14, seed + 1, base, 3)
    xs = np.linspace(t / 2, wide - t / 2, bays + 1)
    for i, x in enumerate(xs):
        h = z1
        if gap and gap[0] < x < gap[1]:
            continue
        w.beam((x, z0 + t), (x + rng.normal(0, 0.015), h - t), t * rng.uniform(0.88, 1.08), 0.06, 0.12, seed + 3 + i, base, 2)
    for i in range(bays):
        if i in open_:
            continue
        a, b = xs[i] + t / 2, xs[i + 1] - t / 2
        if rng.random() < brace:
            lo, hi = z0 + t, z1 - t
            if rng.random() < 0.5:
                a, b = b, a
            w.beam((a, lo), (b, hi), t * 0.8, 0.045, 0.1, seed + 20 + i, base, 1)
        else:
            m = (z0 + z1) / 2 + rng.normal(0, 0.1)
            w.beam((a, m), (b, m), t * 0.75, 0.045, 0.1, seed + 30 + i, base, 1)
    if gable is not None:
        peak = wide / 2
        g = gable(peak)
        w.beam((peak, z1), (peak, z1 + g * 0.96), t, 0.06, 0.12, seed + 50, base, 2)
        for s in (-1, 1):
            w.beam((peak + s * wide * 0.02, z1 + g * 0.62), (peak + s * wide * 0.27, z1), t * 0.75, 0.045, 0.1, seed + 51, base, 1)
        w.beam((wide * 0.22, z1 + g * 0.42), (wide * 0.78, z1 + g * 0.42), t * 0.8, 0.07, 0.12, seed + 52, base, 3)


def house(L=4.6, D=3.8, base=0.7, floor=2.1, upper=1.9, pitch=52, jetty=0.28, seed=0, roof='#8d5a55', wall='#ffffff', timber=TIMBER,
          shutter='#7f9a92', doors=((0, 1),), snow=0.55, stack=True, over=0.55, lit=1.0, tile=(0.44, 0.40), lean=1.0):
    """一間房子，中心在原點，正面朝 -y。`doors`：（哪一面牆, 第幾格）"""
    rng = np.random.default_rng(seed)
    parts, z = [], 0.0
    doors = dict(doors)
    for k, (o, x, n) in enumerate(_box_walls(L, D, 0)):
        wide = L if k % 2 == 0 else D
        bays = max(2, round(wide / 1.45))
        # 石頭地基
        w = Wall(o, x, n)
        gap = []
        if k in doors:
            c = (doors[k] + 0.5) * wide / bays
            gap = [(c - 0.58, -0.1, c + 0.58, base + 0.02)]
        stone_rows(w, -0.05, wide + 0.05, -0.5, base, seed * 7 + k, holes=gap)
        if gap:
            sub = Wall(o, x, n)
            sub.slab(c - 0.5, 0, c + 0.5, base + 0.02, -0.12, -0.02, 'wood', 0.12, seed=1, rank=0)
            door(sub, c, seed=seed + k, base=timber, color=['#a5673f', '#5f7f86', '#8a4b40'][seed % 3])
            parts += sub.parts
        # 一樓
        g = (lambda wd: (lambda u: np.tan(np.radians(pitch)) * (wd / 2 - abs(u - wd / 2)) * 0.98))(wide) if k % 2 and not upper else None
        opened = [doors[k]] if k in doors else []
        win = [i for i in range(bays) if i not in opened and rng.random() < 0.72]
        framed(w, wide, base, base + floor, seed * 11 + k, bays, wall, timber, g, opened + win, gap=(c - 0.5, c + 0.5) if gap else None)
        for i in win:
            window(w, (i + 0.5) * wide / bays, base + 0.62, 0.66, 0.84, seed * 5 + i + k, shutter if wide / bays > 1.35 else None, lit * rng.uniform(0.6, 1.1), base=timber)
        parts += w.parts
    top = base + floor
    L2, D2 = L, D
    if upper:
        L2, D2 = L + 2 * jetty, D + 2 * jetty
        # 挑出來的樑頭
        for s in (-1, 1):
            for x in np.arange(-L / 2 + 0.2, L / 2, 0.62):
                parts.append(beam((x, s * (D / 2 - 0.1), top + 0.06), (x, s * (D2 / 2 + 0.10), top + 0.06), 0.15, 0.17, seed=int(x * 9) + seed, base=timber, cuts=1))
        parts.append(box((-L2 / 2, -D2 / 2, top + 0.10), (L2 / 2, D2 / 2, top + 0.2), 'wood', hexa(timber) * 0.75, 0.02))
        for k, (o, x, n) in enumerate(_box_walls(L2, D2, 0)):
            wide = L2 if k % 2 == 0 else D2
            bays = max(2, round(wide / 1.4))
            w = Wall(o, x, n)
            g = (lambda wd: (lambda u: np.tan(np.radians(pitch)) * (wd / 2 - abs(u - wd / 2)) * 0.98))(wide) if k % 2 else None
            win = [i for i in range(bays) if rng.random() < 0.7]
            framed(w, wide, top + 0.18, top + 0.18 + upper, seed * 13 + k, bays, wall, timber, g, win)
            for i in win:
                window(w, (i + 0.5) * wide / bays, top + 0.68, 0.62, 0.8, seed * 3 + i + k * 5, shutter if rng.random() < 0.7 and wide / bays > 1.3 else None, lit * rng.uniform(0.5, 1.1), base=timber)
            if g is not None:
                window(w, wide / 2, top + 0.18 + upper + 0.35, 0.5, 0.55, seed + 90 + k, None, lit * 0.9, base=timber)
            parts += w.parts
        top += 0.18 + upper
    r, peak = gable_roof(L2, D2, top, pitch, over, 0.5, roof, seed, snow, base=timber, tile=tile)
    parts += r
    smoke = None
    if stack:
        sx = L2 * 0.26 * (1 if seed % 2 else -1)
        sy = D2 * 0.16 * (1 if seed % 3 else -1)
        h0 = peak - np.tan(np.radians(pitch)) * abs(sy) - 0.5
        ch = 1.35 + rng.random() * 0.4
        parts.append(chimney((sx, sy, h0), ch, seed=seed + 5))
        smoke = V(sx, sy, h0 + ch + 0.5)
    g = join(parts)
    # 整間歪一點、胖一點
    a, b, tw = rng.normal(0, 0.016, 2).tolist() + [rng.normal(0, 0.010)]
    a, b, tw = a * lean, b * lean, tw * lean
    H = peak

    def bend(p):
        t = p[:, 2] / H
        fat = 1 + 0.045 * lean * np.sin(np.clip(t, 0, 1) * np.pi) * (t < 0.8)
        c, s = np.cos(tw * p[:, 2]), np.sin(tw * p[:, 2])
        x, y = p[:, 0] * fat, p[:, 1] * fat
        return np.column_stack([x * c - y * s + a * p[:, 2] * t, x * s + y * c + b * p[:, 2] * t, p[:, 2]])

    g.warp(bend)
    if smoke is not None:
        smoke = bend(smoke[None])[0]
    return g, smoke


# ── 樹 ──
def pine(high=6.0, seed=0, tiers=8, snow=0.85, wide=0.27, tint='#3f6b57', arms=(11, 6), under=True):
    """松樹：一層一層像裙子一樣往下垂，每一枝有中脊、邊緣鋸齒，上面壓著雪、尖端露出綠色"""
    rng = np.random.default_rng(seed)
    parts = [tube(np.array([[0, 0, -0.4], [0.02, 0, high * 0.3], [0, 0, high * 0.94]]), [high * 0.034, high * 0.027, high * 0.008], 7, 'bark', seed=seed, caps=None)]
    green = hexa(tint)
    lean = rng.normal(0, 0.012, 2)
    for k in range(tiers):
        t = k / (tiers - 1)
        z = high * (0.17 + 0.77 * t**0.92)
        r = high * wide * (1 - t * (0.86 if tiers < 7 else 0.95)) ** 0.8 + 0.12
        n = round(arms[0] + (arms[1] - arms[0]) * t)
        # 每一枝四個方位：谷、肩、尖、肩
        a = (np.arange(n * 4 + 1) / 4 + 0.5 * (k % 2) + rng.random() * 0.3) * 2 * np.pi / n
        long = np.tile([0.54, 0.78, 1.0, 0.78], n) * np.repeat(rng.uniform(0.82, 1.14, n), 4)
        drop = np.repeat(rng.uniform(0.40, 0.62, n), 4)
        fold = np.tile([-0.10, 0.02, 0.10, 0.02], n)
        long, drop, fold = (np.r_[q, q[:1]] for q in (long, drop, fold))
        q = np.array([0.06, 0.36, 0.68, 0.90, 1.0])
        rr = r * long[None] * q[:, None]
        zz = z + r * (0.34 * (1 - q[:, None]) ** 1.3 - drop[None] * q[:, None] ** 1.9 * 0.9 + fold[None] * q[:, None] * (1.15 - q[:, None]) * 2.2)
        zz[-1] -= r * 0.05
        g = np.stack([rr * np.cos(a), rr * np.sin(a), zz], -1)
        uv = np.stack(np.broadcast_arrays(q[:, None] * r / 1.1, np.arange(n * 4 + 1)[None] / 4), -1)
        part = surface(g, 'leaf', uv, green * rng.uniform(0.88, 1.14))
        if part.n[:, 2].mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        ring = np.repeat(q, n * 4 + 1)
        ridge = np.tile(np.r_[np.tile([0.55, 0.95, 1.0, 0.95], n), 0.55], len(q))
        part.tint *= (0.5 + 0.65 * ring)[:, None]
        part.mix = np.clip(snow * ridge * (1.0 - 0.75 * smooth(0.80, 1.0, ring)) * (0.86 + 0.5 * kit.N0(part.p + seed, 1.7, 2)), 0, 1)
        part.sway = ring * 0.5 * (0.35 + t)
        parts.append(part)
        if under:
            back = part.copy()
            back.f, back.n, back.mix = back.f[:, ::-1], unit(-back.n + V(0, 0, -0.4)), back.mix * 0
            back.p = back.p - V(0, 0, 0.03) * np.minimum(1, ring * 3)[:, None]
            back.tint *= 0.4
            parts.append(back)
    tip = lathe([(0.20, high * 0.90), (0.09, high * 0.955), (0.004, high * 1.02)], 7, 'leaf', green)
    tip.mix[:] = 0.8 * snow
    parts.append(tip)
    g = join(parts).on_vertices()
    return g.warp(lambda p: p + np.column_stack([p[:, 2] ** 2 * lean[0] / high * 3, p[:, 2] ** 2 * lean[1] / high * 3, 0 * p[:, 0]]))


def bare_tree(high=4.0, seed=0, snow=0.7):
    """掉光葉子的樹：枝條上積著雪"""
    rng = np.random.default_rng(seed)
    parts = []

    def grow(a, d, l, r, depth):
        m = 4
        path = [a]
        for i in range(m):
            d = unit(d + rng.normal(0, 0.16, 3) + V(0, 0, 0.05))
            path.append(path[-1] + d * l / m)
        path = np.array(path)
        parts.append(tube(path, np.linspace(r, r * 0.62, m + 1), 6 if depth < 2 else 4, 'bark', hexa('#c9b8ad'), caps=None, seed=int(rng.integers(999))).dust(snow, 0.35, 0.75, seed))
        if depth >= 3 or l < 0.25:
            return
        for _ in range(3 if depth else 4):
            k = rng.integers(2, m + 1)
            side = unit(rng.normal(size=3) * [1, 1, 0.35])
            grow(path[k], unit(d * 0.75 + side * 0.85), l * rng.uniform(0.52, 0.7), r * 0.55, depth + 1)

    grow(V(0, 0, -0.2), V(0, 0, 1), high * 0.45, high * 0.032, 0)
    return join(parts).on_vertices()


def straw(size=0.62, seed=0, tint='#d9bd84', n=26):
    """從雪裡冒出來的枯草：細長的莖往外彎，幾枝結著穗，根部堆著一小堆雪"""
    rng = np.random.default_rng(seed)
    g = [surface(_disc(size * 0.42, -0.05, size * 0.20, seed, 5, 14), 'snow')]
    t = np.array([0, 0.3, 0.6, 0.85, 1.0])
    for i in range(n):
        q = rng.uniform(0, 6.28)
        d = V(np.cos(q), np.sin(q), 0)
        l = size * rng.uniform(0.65, 1.2)
        side = unit(V(-d[1], d[0], 0) + rng.normal(0, 0.25, 3))
        bend = rng.uniform(0.25, 0.85)
        mid = d * (0.05 + l * bend * t**2.1)[:, None] + V(0, 0, 1) * (l * (t - 0.42 * bend * t**2.6))[:, None]
        wide = size * 0.026 * np.array([1.0, 0.9, 0.7, 0.5, 0.1])
        if i % 3 == 0:      # 結穗的
            wide = size * np.array([0.022, 0.018, 0.02, 0.060, 0.006])
        part = surface(np.stack([mid - side * wide[:, None], mid + side * wide[:, None]], 1), 'leaf', np.stack(np.broadcast_arrays(t[:, None], np.array([[0, 0.12]])), -1) + rng.random(2), hexa(tint) * rng.uniform(0.72, 1.18))
        part.n = unit(part.n * 0.5 + V(0, 0, 1))
        part.tint *= np.repeat(0.7 + 0.45 * t, 2)[:, None]
        part.sway = np.repeat(t * 0.6, 2)
        back = part.copy()
        back.f = back.f[:, ::-1]
        g += [part, back]
    return join(g).on_vertices()


# ── 小東西 ──
def barrel(seed=0, h=0.8, r=0.3, tint=TIMBER):
    g = [lathe([(0.0, 0), (r * 0.8, 0), (r * 0.96, h * 0.25), (r * 1.03, h * 0.5), (r * 0.96, h * 0.75), (r * 0.82, h), (r * 0.72, h), (r * 0.72, h - 0.05), (0, h - 0.05)], 16, 'wood', hexa(tint) * 1.05)]
    for z in (0.16, 0.42 * h + 0.24, h * 0.84):
        g.append(lathe([(r * 0.9 + 0.02, z), (r * 1.0 + 0.012, z), (r * 1.0 + 0.012, z + 0.055), (r * 0.9 + 0.02, z + 0.055)], 16, 'metal'))
    g.append(kit.surface(_disc(r * 0.74, h - 0.045, 0.09, seed), 'snow'))
    return join(g).turn(seed * 1.3)


def _disc(r, z, high, seed, rings=5, sides=16):
    a = np.linspace(0, 2 * np.pi, sides + 1)
    q = np.linspace(1, 0.0, rings)
    p = np.stack([q[:, None] * r * np.cos(a), q[:, None] * r * np.sin(a), z + high * np.sqrt(1 - q[:, None] ** 2.5) * np.ones_like(a)], -1)
    p[..., 2] += 0.02 * kit.N0(p + seed, 3)
    return p


def crate(s=0.7, seed=0, tint=TIMBER):
    rng = np.random.default_rng(seed)
    h = s / 2
    g = [box((-h + 0.03, -h + 0.03, 0.02), (h - 0.03, h - 0.03, s - 0.03), 'wood', hexa(tint) * 0.62, 0.01)]
    for k, (o, x, n) in enumerate(_box_walls(s, s, 0)):
        for i in range(4):
            z = s * i / 4
            c = np.array([V(*o) + x * (0.0, s)[j & 1] + V(0, 0, 1) * (z + 0.006, z + s / 4 - 0.006)[j >> 2 & 1] + n * (-0.03, 0.0)[j >> 1 & 1] for j in range(8)])
            g.append(blocks(c[None], 0.008, 'wood', kit.wood_tint(rng, 1, tint)[0], seed=seed + i))
        for u in (0.05, s - 0.05):
            a = V(*o) + x * u + n * 0.012
            g.append(beam(a, a + V(0, 0, s), 0.03, 0.09, seed=seed + 9, up=x, base=tint, cuts=1))
    g.append(pillow((-h, 0, s), (h, 0, s), s, 0.1, seed, rows=6, step=0.2, droop=0.03))
    return join(g).turn(rng.uniform(-0.2, 0.2))


def fence(points, seed=0, high=0.75, gap=1.25, base=TIMBER, snow=True):
    """木圍籬：歪歪的柱子、兩根橫木"""
    rng = np.random.default_rng(seed)
    path = kit.resample(np.asarray(points, float), step=gap)
    g = []
    tops = []
    for i, p in enumerate(path):
        lean = rng.normal(0, 0.05, 2)
        t = p + V(lean[0], lean[1], high * rng.uniform(0.92, 1.1))
        g.append(beam(p - V(0, 0, 0.35), t, 0.13, 0.13, seed=seed + i, base=base, cuts=2, bevel=0.03))
        tops.append(t)
        if snow:
            g.append(pillow(t - V(0.07, 0, 0), t + V(0.07, 0, 0), 0.14, 0.08, seed + i, rows=5, step=0.05, fade=False, droop=0.0).on_vertices())
    for i in range(len(path) - 1):
        for k in (0.42, 0.82):
            a = path[i] * (1 - k) + tops[i] * k + V(0, 0, rng.normal(0, 0.03))
            b = path[i + 1] * (1 - k) + tops[i + 1] * k + V(0, 0, rng.normal(0, 0.03))
            d = unit(b - a)
            g.append(beam(a - d * 0.1, b + d * 0.1, 0.05, 0.12, seed=seed + 31 * i + int(k * 10), base=base).dust(0.8, 0.6, 0.9))
    return join(g).on_vertices()


def lantern(lit=1.0, s=1.0):
    """鐵框玻璃燈，掛點在原點"""
    g = [lathe([(0.0, -0.10), (0.02, -0.09), (0.12, -0.16), (0.125, -0.18), (0.10, -0.18)], 6, 'metal'),
         lathe([(0.075, -0.18), (0.09, -0.36)], 6, 'glow', WARM * 1.6 * lit), lathe([(0.0, -0.41), (0.10, -0.40), (0.10, -0.36), (0.0, -0.36)], 6, 'metal')]
    for i in range(6):
        a = i * np.pi / 3
        g.append(beam((0.085 * np.cos(a), 0.085 * np.sin(a), -0.18), (0.098 * np.cos(a), 0.098 * np.sin(a), -0.37), 0.014, 0.014, 1.0, layer='metal', cuts=1, bevel=0.003))
    g.append(tube(np.array([[0, 0, 0.0], [0, 0, -0.10]]), 0.012, 5, 'metal', caps=None))
    return join(g).scale(s)


def lamp(high=2.5, seed=0, lit=1.0, base=TIMBER):
    """木桿路燈"""
    g = [beam((0, 0, -0.4), (0.04, 0, high), 0.16, 0.16, seed=seed, base=base, bevel=0.03),
         beam((0.0, 0, high - 0.22), (0.62, 0, high - 0.10), 0.10, 0.10, seed=seed + 1, base=base),
         beam((0.02, 0, high - 0.62), (0.34, 0, high - 0.18), 0.07, 0.07, seed=seed + 2, base=base, cuts=1),
         lantern(lit, 1.15).move(0.56, 0, high - 0.16), pillow((-0.1, 0, high), (0.16, 0, high), 0.2, 0.09, seed, rows=5, step=0.08),
         pillow((0.08, 0, high - 0.13), (0.62, 0, high - 0.05), 0.11, 0.05, seed + 1, rows=5, step=0.12)]
    return join(g).on_vertices()


def woodpile(n=4, long=1.3, r=0.16, seed=0):
    rng = np.random.default_rng(seed)
    g = []
    for row in range(n):
        for i in range(n - row):
            x = (i + row / 2 - (n - 1) / 2) * r * 2.02
            z = r + row * r * 1.72
            q = r * rng.uniform(0.86, 1.02)
            y = rng.normal(0, 0.05)
            g.append(tube(np.array([[x, -long / 2 + y, z], [x + rng.normal(0, 0.01), y, z], [x, long / 2 + y, z]]), q, 9, 'bark', seed=seed + row * 9 + i, bulge=0.08).dust(0.9, 0.55, 0.9, i))
    return join(g).on_vertices()


def snowman(seed=0, scarf='#b8433a', hat=True):
    g = []
    for z, r in ((0.42, 0.5), (1.12, 0.36), (1.62, 0.25)):
        p, f = kit.ico(3)
        p = p * (1 + 0.035 * kit.N0(p + seed + z, 2.2, 2))[:, None] * r * [1, 1, 0.92]
        g.append(mesh(p + [0, 0, z], f, 'snow', 90))
    for x in (-0.085, 0.085):
        p, f = kit.ico(1)
        g.append(mesh(p * 0.032 + [x, -0.235, 1.68], f, 'metal', 90, 0.6))
    g.append(tube(np.array([[0, -0.2, 1.61], [0.01, -0.33, 1.60], [0.0, -0.47, 1.57]]), [0.04, 0.028, 0.004], 7, 'clay', hexa('#e07b32'), caps=None))
    for i in range(3):
        p, f = kit.ico(1)
        g.append(mesh(p * 0.036 + [0, -0.345 - 0.03 * (i == 1), 1.26 - i * 0.16], f, 'metal', 90, 0.6))
    a = np.linspace(0, 2 * np.pi, 21)
    g.append(tube(np.column_stack([0.235 * np.cos(a), 0.235 * np.sin(a), 1.42 + 0.02 * np.sin(a * 2)]), 0.062, 7, 'cloth', hexa(scarf), caps=None, squash=0.8))
    g.append(blocks(np.array([corners((0.08, -0.30, 0.98), (0.21, -0.255, 1.42))]) + np.random.default_rng(seed).uniform(-0.02, 0.02, (1, 8, 3)), 0.015, 'cloth', hexa(scarf) * 0.9))
    for s in (-1, 1):
        g.append(tube(np.array([[s * 0.3, 0, 1.2], [s * 0.55, -0.05, 1.38], [s * 0.8, -0.02, 1.62]]), [0.022, 0.017, 0.01], 5, 'bark', caps=None))
        g.append(tube(np.array([[s * 0.62, -0.03, 1.44], [s * 0.78, -0.12, 1.46]]), [0.011, 0.006], 4, 'bark', caps=None))
    if hat:
        h = lathe([(0.0, 0), (0.30, 0.0), (0.31, 0.02), (0.19, 0.035), (0.175, 0.30), (0.16, 0.32), (0.0, 0.32)], 14, 'cloth', hexa('#33333c'))
        b = lathe([(0.192, 0.045), (0.188, 0.105)], 14, 'cloth', hexa(scarf))
        g.append(join([h, b]).turn(0.12, 1).move(0.0, 0.0, 1.83))
    return join(g).on_vertices()


def well(seed=0, base=TIMBER, roof='#7d5a52'):
    """有屋頂的水井，井口半徑 0.75"""
    rng = np.random.default_rng(seed)
    R, g = 0.78, []
    n = 13
    for row in range(3):
        for i in range(n):
            a0, a1 = (2 * np.pi * (i + o + (row % 2) * 0.5) / n for o in (0.02, 0.98))
            c = []
            for j in range(8):
                a = (a0, a1)[j & 1]
                r = (R, R + 0.26)[j >> 1 & 1] + rng.uniform(-0.012, 0.012)
                c.append((r * np.cos(a), r * np.sin(a), (row * 0.26 + 0.01, (row + 1) * 0.26 - 0.01)[j >> 2 & 1]))
            g.append(blocks(np.array([c]), 0.03, 'stone', rng.uniform(0.85, 1.15), seed=row * 20 + i).dust(0.6, 0.6, 0.95, i))
    g.append(kit.surface(_disc(R, 0.42, 0.02, seed), 'ice', tint=0.7))
    a = np.linspace(0, 2 * np.pi, 29)
    g.append(kit.snow_on(np.column_stack([(R + 0.13) * np.cos(a), (R + 0.13) * np.sin(a), 0.77 + 0 * a]), 0.26, 0.11, seed, rows=6, fade=False))
    for s in (-1, 1):
        g.append(beam((s * (R + 0.13), 0, 0.0), (s * (R + 0.08), 0, 2.25), 0.15, 0.15, seed=seed + s, base=base))
    g.append(tube(np.array([[-R - 0.35, 0, 1.55], [0, 0, 1.55], [R + 0.35, 0, 1.55]]), 0.07, 8, 'wood', hexa(base)))
    g.append(tube(np.column_stack([np.linspace(-0.22, 0.22, 40), 0.085 * np.cos(np.arange(40) * 1.2), 1.55 + 0.085 * np.sin(np.arange(40) * 1.2)]), 0.022, 5, 'cloth', hexa('#b79a6c'), caps=None))
    g.append(tube(np.array([[0.1, -0.08, 1.5], [0.1, -0.08, 1.02]]), 0.018, 5, 'cloth', hexa('#b79a6c'), caps=None))
    g.append(lathe([(0, 0), (0.13, 0), (0.17, 0.26), (0.15, 0.26), (0.12, 0.05), (0, 0.05)], 12, 'wood', hexa(base)).move(0.1, -0.08, 0.74))
    r, _ = gable_roof(1.75, 1.5, 2.2, 46, 0.18, 0.28, roof, seed, 0.6, 0.04, 0.12, base, True, (0.34, 0.30))
    return join([join(g).on_vertices()] + r)
