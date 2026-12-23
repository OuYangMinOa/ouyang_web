"""兩位星君共用的形狀：瓣和甲片、環、日輪、角、珠串、箍、星核。都照人的大小（公尺）做，回傳 `Mesh`。"""
import math

import numpy as np

from figure import V, about, aim, carry, smooth_lines  # noqa: F401
from kit import TAU, Mesh, basis, frames, grid, join, lerp, shell, slab, smooth, spline, tube, turn, unit


def widths(stops, t, sharp=False):
    """沿著長度的寬度：`stops` 是 [(位置, 寬)…]"""
    a = np.asarray(stops, float)
    if sharp:
        return np.interp(t, a[:, 0], a[:, 1])
    q = spline(np.column_stack([a, np.zeros(len(a))]), 200)
    return np.maximum(np.interp(t, q[:, 0], q[:, 1]), 0)


LEAF = [(0, 0.55), (0.18, 0.84), (0.42, 1.0), (0.66, 0.9), (0.85, 0.52), (1, 0.0)]
BLADE = [(0, 0.62), (0.35, 1.0), (0.72, 0.86), (1, 0.0)]
SCALE = [(0, 0.86), (0.5, 1.0), (0.78, 0.82), (1, 0.0)]


class Petal:
    """一片瓣（或甲片）：根在原點、往下長、正面朝 +z。`field` 是面、`rim` 是鑲邊、`line` 是裡面的一道線"""

    def __init__(self, long, wide, shape=LEAF, curl=0.0, bow=0.0, cup=0.14, rim=0.006, thick=0.006, inset=0.0, ridge=0.0, sharp=False, n=8, m=14, wave=0.0, tilt=0.0):
        ts = 1 - (1 - np.linspace(0, 1, m + 1)) ** 1.25
        ss = np.linspace(-1, 1, n + 1)

        def at(s, t, lift=0.0, k=1.0):
            w = widths(shape, t, sharp) * wide / 2 * k
            x = s * w + tilt * t * t * long
            z = curl * long * t**2 + bow * long * np.sin(t * math.pi) - cup * wide * (s * k) ** 2 * smooth(0, 0.3, t + 0.15) + ridge * wide * (1 - np.abs(s * k)) + lift
            z = z + wave * long * np.sin(t * 7 + s * 1.3) * t
            return np.stack([x, -t * long, z], -1)

        self.at = at
        t, s = np.meshgrid(ts, ss, indexing='ij')
        p = at(s, t)
        a = np.arange(m)[:, None] * (n + 1) + np.arange(n)[None]
        f = np.stack([np.stack([a, a + n + 1, a + 1], -1), np.stack([a + 1, a + n + 1, a + n + 2], -1)], 2).reshape(-1, 3)
        q = Mesh(p.reshape(-1, 3), f, np.stack([(s + 1) / 2, t], -1).reshape(-1, 2))
        area = np.linalg.norm(np.cross(q.p[q.f[:, 1]] - q.p[q.f[:, 0]], q.p[q.f[:, 2]] - q.p[q.f[:, 0]]), axis=1)
        q = q.pick(area > 1e-10)
        self.field = shell(q.normals(), thick)
        tt = 1 - (1 - np.linspace(0, 1, 26)) ** 1.6
        path = np.concatenate([at(-np.ones(26), tt), at(np.ones(25), tt[:-1][::-1])])
        self.rim = tube(path + [0, 0, -thick * 0.5], rim, 6, flat=0.8, up=(0, 0, 1)) if rim else None
        self.line = None
        if inset:
            t2 = np.linspace(0.08, 0.88, 22)
            k = 1 - inset
            path = np.concatenate([at(-np.ones(22), t2, 0.001, k), at(np.ones(22), t2[::-1], 0.001, k)])
            self.line = tube(path, rim * 0.34, 4, closed=False, flat=0.7, up=(0, 0, 1))
        self.tip = at(np.zeros(1), np.ones(1))[0]


def put(m, r=None, at=None, k=None):
    """複製一份、轉、放大、搬過去"""
    return m.copy().move(r, at, k)


def out(angle, lean=0.0, roll=0.0):
    """繞著身體排一圈用的方向：正面朝外（`angle` 0 是正前方、往左手邊增加），再往外掀開 `lean`"""
    return turn((0, 1, 0), angle) @ turn((1, 0, 0), -lean) @ turn((0, 0, 1), roll)


def ringed(n, fn, start=0.0, full=TAU):
    return join(*[fn(start + i / n * full, i) for i in range(n)])


def hoop(r, thick, n=96, sides=8, flat=1.0, centre=(0, 0, 0), arc=None, taper=0.0):
    """平面朝 +z 的圓環；`arc` =（開始, 結束）是一段弧，兩端收細 `taper`"""
    if arc is None:
        a = np.linspace(0, TAU, n + 1)[:-1]
        return tube(np.stack([np.sin(a) * r, np.cos(a) * r, a * 0], 1) + centre, thick, sides, closed=True, flat=flat, up=(0, 0, 1))
    a = np.linspace(arc[0], arc[1], n)
    k = np.linspace(-1, 1, n)
    rad = thick * (1 - taper * np.abs(k) ** 2.2)
    return tube(np.stack([np.sin(a) * r, np.cos(a) * r, a * 0], 1) + centre, rad, sides, flat=flat, up=(0, 0, 1))


def cuff(a, b, profile, n=40, squash=(1.0, 1.0), up=(0, 0, 1)):
    """繞著 a→b 這條軸的箍：`profile` 是（沿著軸走到哪裡 0～1, 半徑）。開口的兩端不封"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    z = unit(d)
    x = unit(np.cross(up, z))
    y = np.cross(z, x)
    q = np.asarray(profile, float)
    t = np.linspace(0, TAU, n + 1)
    ring = np.cos(t)[None, :, None] * x * squash[0] + np.sin(t)[None, :, None] * y * squash[1]
    p = a + d * q[:, :1, None] + ring * q[:, 1:, None]
    m = grid(n, len(q) - 1, lambda u, v: p)
    return m


def ball(r, at=(0, 0, 0), n=14, squash=(1, 1, 1)):
    t, a = np.linspace(0, math.pi, n // 2 + 1), np.linspace(0, TAU, n + 1)
    m = grid(n, n // 2, lambda u, v: np.stack([np.sin(v * math.pi) * np.sin(u * TAU), np.cos(v * math.pi), np.sin(v * math.pi) * np.cos(u * TAU)], -1))
    m.p = m.p * r * np.asarray(squash, float) + np.asarray(at, float)
    return m


def crystal(r, up, down=None, sides=6, at=(0, 0, 0), turn_=0.0):
    """雙尖的晶體（平面，不要平滑）"""
    down = up if down is None else down
    a = np.arange(sides) / sides * TAU + turn_
    ring = np.stack([np.sin(a) * r, np.zeros(sides), np.cos(a) * r], 1)
    p, f = [], []
    for i in range(sides):
        j = (i + 1) % sides
        for tri in ((ring[i], ring[j], [0, up, 0]), (ring[j], ring[i], [0, -down, 0])):
            f.append([len(p), len(p) + 1, len(p) + 2])
            p += [np.asarray(x, float) for x in tri]
    return Mesh(np.array(p) + np.asarray(at, float), f)


def prism(r, long, tip, sides=6, turn_=0.0, base=0.6):
    """一根晶柱：底在原點、往上長、頂端斜斜地削尖（平面）"""
    a = np.arange(sides) / sides * TAU + turn_
    ring = lambda k, y: np.stack([np.sin(a) * k, np.full(sides, y), np.cos(a) * k], 1)
    lo, mid = ring(r * base, 0.0), ring(r, long * (1 - tip))
    top = np.array([r * 0.25, long, r * 0.1])
    p, f = [], []
    for i in range(sides):
        j = (i + 1) % sides
        for tri in ((lo[i], lo[j], mid[j]), (lo[i], mid[j], mid[i]), (mid[i], mid[j], top)):
            f.append([len(p), len(p) + 1, len(p) + 2])
            p += [np.asarray(x, float) for x in tri]
    return Mesh(np.array(p), f)


def beads(path, r, gap=1.0):
    """一串珠子"""
    path = np.asarray(path, float)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    n = max(2, int(d[-1] / (r * 2 * gap)))
    s = np.linspace(0, d[-1], n)
    q = np.stack([np.interp(s, d, path[:, k]) for k in range(3)], 1)
    return join(*[ball(r, p, 8) for p in q])


def ruyi(size):
    """如意雲頭的外框（中心在原點、尖朝下）"""
    t = np.linspace(0, 1, 25)
    curl = lambda cx, cy, r, a0, a1: np.stack([cx + np.cos(lerp(a0, a1, t)) * r, cy + np.sin(lerp(a0, a1, t)) * r], 1)
    right = np.concatenate([[[0, -1.0]], [[0.16, -0.72]], [[0.42, -0.52]], curl(0.56, -0.12, 0.42, -math.pi * 0.42, math.pi * 0.62)[::2], curl(0.0, 0.42, 0.48, math.pi * 0.06, math.pi * 0.5)[::3]])
    left = right[::-1][1:-1] * [-1, 1]
    return spline(np.concatenate([right, left]), 72, closed=True) * size


def flame_ray(long, wide, lean=0.3, thick=0.008):
    """日輪的一道火舌：底在原點、往 +y 長，尖端往旁邊帶"""
    q = [(-0.5, 0.0), (-0.46, 0.2), (-0.30, 0.42), (-0.10, 0.62), (0.10 + lean, 1.0), (0.18 + lean * 0.35, 0.68), (0.34, 0.46), (0.5, 0.22), (0.5, 0.0)]
    o = spline(np.array(q, float) * [wide, long], 40, closed=False)
    return slab(o, thick, thick * 0.35, thick * 0.6)


def sun_wheel(r, rays=24):
    """商背後的日輪：三圈環、一圈火舌、二十八個刻度、軌道上的小行星。回傳（金的, 發光的, 紅的）"""
    gold, glow, red = [], [], []
    gold += [hoop(r * 0.60, r * 0.020, flat=0.7), hoop(r * 0.70, r * 0.011), hoop(r * 0.455, r * 0.009), hoop(r * 1.13, r * 0.0065)]
    # 兩圈環之間：刻度和如意雲頭
    for i in range(28):
        a = i / 28 * TAU
        m = slab(np.array([(-0.008, -0.034), (0.008, -0.034), (0.012, 0.034), (-0.012, 0.034)]) * r / 0.42, 0.006, 0.0015)
        gold.append(m.move(turn((0, 0, 1), -a), np.array([math.sin(a), math.cos(a), 0]) * r * 0.65))
    for i in range(8):
        a = (i + 0.5) / 8 * TAU
        m = slab(ruyi(r * 0.072), 0.008, 0.002, 0.003)
        gold.append(m.move(turn((0, 0, 1), -a), np.array([math.sin(a), math.cos(a), 0]) * r * 0.52))
        glow.append(ball(r * 0.017, np.array([math.sin(a), math.cos(a), 0]) * r * 0.525 + [0, 0, 0.008], 10))
    for i in range(rays):
        a = i / rays * TAU
        big = i % 2 == 0
        m = flame_ray(r * (0.36 if big else 0.22), r * (0.12 if big else 0.085), 0.42)
        (gold if big else red).append(m.move(turn((0, 0, 1), -a), np.array([math.sin(a), math.cos(a), 0]) * r * 0.705))
    for i in range(3):
        a = 0.6 + i * TAU / 3
        c = np.array([math.sin(a), math.cos(a), 0]) * r * 1.13
        glow.append(ball(r * 0.035, c, 14))
        gold.append(hoop(r * 0.055, r * 0.005, 28, 6, centre=c))
    glow.append(hoop(r * 0.60, r * 0.007, 96, 6, centre=(0, 0, r * 0.016)))
    return join(*gold), join(*glow), join(*red)


def antler(side=1, k=1.0):
    """龍角：一根主幹、四個分岔。根在原點，`side` 1 是左邊"""
    main = spline(np.array([(0, 0, 0), (0.020, 0.045, -0.018), (0.052, 0.095, -0.040), (0.070, 0.155, -0.045), (0.062, 0.225, -0.028), (0.082, 0.292, -0.008)]), 40)
    t = np.linspace(0, 1, 40)
    rough = 1 + 0.06 * np.sin(t * 60) + 0.05 * np.sin(t * 23 + 1)
    parts = [tube(main, (0.0125 * (1 - t) ** 0.7 + 0.0012) * rough, 9)]
    for at, d, long, r in ((0.16, (0.25, 0.35, 0.95), 0.085, 0.0072), (0.40, (0.95, 0.42, 0.25), 0.105, 0.0070), (0.62, (-0.45, 0.72, 0.42), 0.085, 0.0055), (0.78, (0.90, 0.55, -0.30), 0.070, 0.0045)):
        i = int(at * 39)
        o = main[i]
        d = unit(np.array(d, float))
        q = np.stack([o, o + d * long * 0.35 + [0, 0.004, 0], o + d * long * 0.72 + [0, long * 0.16, 0], o + d * long * 0.92 + [0, long * 0.42, 0]])
        s = np.linspace(0, 1, 18)
        parts.append(tube(spline(q, 18), (r * (1 - s) ** 0.8 + 0.0009) * (1 + 0.05 * np.sin(s * 34)), 8))
    m = join(*parts)
    m.p = m.p * k * [side, 1, 1]
    return m if side > 0 else m.flip()


def horn(points, r, rings=9, ridge=0.16, n=64, sides=12, flat=0.86):
    """一節一節的彎角"""
    p = spline(np.asarray(points, float), n)
    t = np.linspace(0, 1, n)
    saw = (t * rings) % 1
    rad = r * ((1 - t) ** 0.72 * 0.97 + 0.03) * (1 - ridge * saw * smooth(1.0, 0.75, t))
    return tube(p, rad, sides, flat=flat)


def nail(tip, d, n, long, r):
    """護甲指套：套在指尖上的一根彎彎的金套子。`d` 是手指的方向、`n` 是手背的方向"""
    d, n = unit(np.asarray(d, float)), unit(np.asarray(n, float))
    s = np.linspace(0, 1, 16)
    q = np.asarray(tip, float) + d * (s[:, None] * long - long * 0.35) + n * (0.0 - 0.16 * long * s[:, None] ** 2)
    m = tube(q, r * (1 - s) ** 0.55 + r * 0.05, 8, flat=0.85, up=n)
    band = tube(q[:2] + d * 0.0005, r * 1.18, 8)
    return join(m, band)


class Trunk:
    """軀幹的表面：高度 y、繞一圈 u（0.5 是正前方）→ 離中心多遠。衣服、帶子、甲片都貼著它做"""

    def __init__(self, fig, lo=0.94, hi=1.345, slim=1.0, centre=lambda y: (0.0, 0.012), rows=40, cols=72, soft=2.5):
        from scipy.ndimage import gaussian_filter

        from kit import Skin

        rig, body = fig.rig, fig.base.parts['Body']
        k = [i for i, n in enumerate(rig.names) if n.startswith(('upper', 'fore', 'hand', 'thumb', 'index', 'mid', 'ring', 'little'))]
        skin = Skin(body.pick((body.w[:, k].sum(1)[body.f] < 0.55).all(1)))
        self.ys, self.us = np.linspace(lo, hi, rows), np.arange(cols) / cols
        self.centre = centre
        r = np.zeros((rows, cols))
        for i, y in enumerate(self.ys):
            cx, cz = centre(y)
            for j, u in enumerate(self.us):
                a = (u - 0.5) * TAU
                r[i, j] = skin.reach((cx, y, cz), (math.sin(a), 0, math.cos(a)))
        for i in range(rows):
            bad = r[i] < 0.02
            if bad.any() and not bad.all():
                r[i, bad] = np.interp(self.us[bad], self.us[~bad], r[i, ~bad], period=1)
        r = np.maximum(r, gaussian_filter(r, (soft, soft), mode=('nearest', 'wrap')))
        self.r = gaussian_filter(r, (soft * 0.8, soft), mode=('nearest', 'wrap')) * slim

    def radius(self, u, y):
        from scipy.ndimage import map_coordinates

        u, y = np.broadcast_arrays(np.asarray(u, float), np.asarray(y, float))
        i = (y - self.ys[0]) / (self.ys[-1] - self.ys[0]) * (len(self.ys) - 1)
        return map_coordinates(self.r, [np.clip(i, 0, len(self.ys) - 1).ravel(), (u % 1).ravel() * len(self.us)], order=1, mode='grid-wrap').reshape(u.shape)

    def on(self, u, y, lift=0.0):
        u, y = np.broadcast_arrays(np.asarray(u, float), np.asarray(y, float))
        r = self.radius(u, y) + lift
        a = (u - 0.5) * TAU
        cx, cz = self.centre(y)
        return np.stack([cx + np.sin(a) * r, y, cz + np.cos(a) * r], -1)

    def sheet(self, y0, y1, lift=0.0, nu=72, nv=16, us=(0, 1)):
        """一段軀幹的外殼：`y0` 是上緣、`y1` 是下緣（可以是 u 的函式）"""
        a = y0 if callable(y0) else (lambda u: np.full(np.shape(u), y0))
        b = y1 if callable(y1) else (lambda u: np.full(np.shape(u), y1))

        def fn(u, v):
            uu = lerp(us[0], us[1], u)
            return self.on(uu, lerp(a(uu), b(uu), v), lift(uu, v) if callable(lift) else lift)

        return grid(nu, nv, fn)

    def strip(self, path, wide, lift=0.0, thick=0.004, n=60):
        """貼著軀幹走的帶子：`path` 是 [(u, y)…]"""
        q = spline(np.column_stack([np.asarray(path, float) * [1.0, 1.0], np.zeros(len(path))]), n)[:, :2]
        c = self.on(q[:, 0], q[:, 1], lift)
        up = unit(self.on(q[:, 0], q[:, 1], lift + 0.01) - c)
        t = unit(np.gradient(c, axis=0))
        side = unit(np.cross(up, t))
        w = np.broadcast_to(np.asarray(wide(np.linspace(0, 1, n)) if callable(wide) else wide, float), (n,))[:, None] / 2
        rows = np.stack([c - side * w, c - side * w * 0.4 + up * 0.0012, c + side * w * 0.4 + up * 0.0012, c + side * w], 1)
        m = grid(3, n - 1, lambda u, v: rows)
        m.normals()
        if (m.n * np.repeat(up, 4, 0)).sum(1).mean() < 0:
            m.flip()
        return shell(m, thick)

    def hang(self, rig, m, spine=(('hips', 0.97), ('spine', 1.07), ('chest', 1.18))):
        """照高度分給腰、脊椎、胸口"""
        y = m.p[:, 1]
        names, at = [s[0] for s in spine], np.array([s[1] for s in spine])
        i = np.clip(np.searchsorted(at, y) - 1, 0, len(at) - 2)
        t = np.clip((y - at[i]) / (at[i + 1] - at[i]), 0, 1)
        t = t * t * (3 - 2 * t)
        ids = np.array([rig[n] for n in names])
        m.w[:] = 0
        row = np.arange(len(y))
        m.w[row, ids[i]] += 1 - t
        m.w[row, ids[i + 1]] += t
        return m


def shards(count, r, seed=3, relax=6):
    """把一個圓切成 `count` 片碎片：回傳每一片的多邊形（逆時針）"""
    rng = np.random.default_rng(seed)
    a, d = rng.random(count) * TAU, np.sqrt(rng.random(count)) * r
    s = np.stack([np.cos(a) * d, np.sin(a) * d], 1)
    t = np.arange(48) / 48 * TAU
    disc = np.stack([np.cos(t), np.sin(t)], 1) * r

    def clip(poly, n, c):
        """留下 n·p <= c 的那一半"""
        o = []
        for i in range(len(poly)):
            p, q = poly[i], poly[(i + 1) % len(poly)]
            dp, dq = p @ n - c, q @ n - c
            if dp <= 0:
                o.append(p)
            if dp * dq < 0:
                o.append(p + (q - p) * dp / (dp - dq))
        return np.array(o) if o else np.zeros((0, 2))

    def cells():
        res = []
        for i in range(count):
            poly = disc
            for j in range(count):
                if i != j and len(poly):
                    n = s[j] - s[i]
                    poly = clip(poly, n, (s[j] @ s[j] - s[i] @ s[i]) / 2)
            res.append(poly)
        return res

    for _ in range(relax):
        c = cells()
        s = np.array([q.mean(0) if len(q) else s[i] for i, q in enumerate(c)]) * 0.7 + s * 0.3
    return [q for q in cells() if len(q) > 2]


class Sleeve:
    """廣袖：從手肘到手腕，下緣垂得很長。上半圈包著手臂，兩片布往下在底邊收起來；底邊照重力擺"""

    def __init__(self, fig, side, mat, inside, drop=0.62, r0=0.055, r1=0.075, lines=8, k=8, upto=1.05, start=-0.12, seed=0, sub=1):
        from figure import Strings
        from stage import keep

        rig = fig.rig
        a, b = rig.head(f'fore{side}'), rig.head(f'hand{side}')
        self.f, self.side = fig, side
        self.axis = (a, b)
        self.t = np.linspace(start, upto, lines)
        roots = a + (b - a) * self.t[:, None]
        long = drop * (0.34 + 0.66 * np.linspace(0, 1, lines) ** 0.9)
        self.s = Strings(fig, roots, np.tile([0, -1.0, 0], (lines, 1)), f'fore{side}', long, k, stiff=0.0, fall=1.0, wind=0.16, lag=0.90, seed=seed)
        self.r = np.linspace(r0, r1, lines)
        self.k, self.lines = k, lines
        self.top = 7
        self.n = self.top + 2 * k - 3
        i = np.arange(lines * 4 - 4)[:, None] * self.n + np.arange(self.n)[None]
        j = np.arange(lines * 4 - 4)[:, None] * self.n + (np.arange(self.n)[None] + 1) % self.n
        self.rows = lines * 4 - 3
        f = np.stack([i, i + self.n, j + self.n, j], -1).reshape(-1, 4)
        # u 繞一圈（0、1 是手臂上面，0.5 是底邊）、v 是從手肘到袖口
        u = np.linspace(0, 1, self.n + 1)[:-1]
        uv = np.stack(np.meshgrid(u, np.linspace(0, 1, self.rows)), -1).reshape(-1, 2)
        deep = np.abs(uv[:, 0] - 0.5) * 2
        self.o = keep(f'{fig.name} sleeve{side}', np.zeros((self.rows * self.n, 3)), f, mat, uv=np.stack([uv[:, 1], 1 - deep], 1), attrs={'down': 1 - deep, 'along': uv[:, 1]}, where=fig.where)
        self.o.data.materials.append(inside)
        s = self.o.modifiers.new('sub', 'SUBSURF')
        s.levels = s.render_levels = sub
        s = self.o.modifiers.new('solid', 'SOLIDIFY')
        s.thickness, s.offset, s.material_offset = 0.05, 0, 1
        self.o['glow'] = 1.0
        fig.live.append(self.s), fig.live.append(self)

    def step(self, dt, t):
        rig, k = self.f.rig, self.f.size
        m = self.f.m[rig[f'fore{self.side}']]
        mv = lambda p: m[:3, :3] @ p + m[:3, 3]
        a, b = mv(self.axis[0]), mv(self.axis[1])
        d = unit(b - a)
        p = self.s.p  # (lines, k, 3)
        low = unit(p[:, -1] - p[:, 0] + [0, -1e-3, 0])
        low = unit(low - d * (low @ d)[:, None])
        nrm = np.cross(np.broadcast_to(d, low.shape), low)
        ang = np.linspace(-math.pi / 2, math.pi / 2, self.top)
        c = p[:, 0]
        top = c[:, None] + (nrm[:, None] * np.sin(ang)[None, :, None] - low[:, None] * np.cos(ang)[None, :, None]) * self.r[:, None, None] * k
        v = np.linspace(0, 1, self.k)[1:]
        width = self.r[:, None] * k * (1 - v[None] ** 1.6) * (1 + 0.45 * np.sin(v[None] * math.pi))
        sway = np.sin(v * 5 + t * 0.6 + np.arange(self.lines)[:, None] * 0.9) * 0.018 * k * v
        q = p[:, 1:] + nrm[:, None] * sway[..., None]
        right = q + nrm[:, None] * width[..., None]
        left = q - nrm[:, None] * width[..., None]
        # 一圈：上半圈 → 右邊往下 → 底邊 → 左邊往上
        ring = np.concatenate([top[:, self.top // 2 :], right[:, :-1], q[:, -1:], left[:, :-1][:, ::-1], top[:, : self.top // 2]], 1)
        full = smooth_lines(ring.transpose(1, 0, 2), self.rows).transpose(1, 0, 2)
        self.o.data.vertices.foreach_set('co', V(full.reshape(-1, 3)).astype(np.float32).ravel())
        self.o.data.update()


def bezier(p, n):
    t = np.linspace(0, 1, n)[:, None]
    a, b, c, d = (np.asarray(x, float) for x in p)
    return a * (1 - t) ** 3 + 3 * b * t * (1 - t) ** 2 + 3 * c * t * t * (1 - t) + d * t**3


class River:
    """腰以下的星河：從裙瓣底下流出來，一路捲進星井。`path(fig, t)` 是中心線（場景的座標）"""

    def __init__(self, fig, mat, veil, spark, path, r=(0.15, 0.17, 0.10), rings=56, sides=26, ribbons=5, stars=150, seed=4):
        from stage import keep

        self.f, self.path, self.r, self.rings, self.sides, self.ribbons = fig, path, r, rings, sides, ribbons
        i = np.arange(rings - 1)[:, None] * sides + np.arange(sides)[None]
        j = np.arange(rings - 1)[:, None] * sides + (np.arange(sides)[None] + 1) % sides
        v = np.repeat(np.linspace(0, 1, rings), sides)
        u = np.tile(np.arange(sides) / sides, rings)
        at = {'along': v, 'ca': np.cos(u * TAU), 'sa': np.sin(u * TAU)}
        self.core = keep(f'{fig.name} river', np.zeros((rings * sides, 3)), np.stack([i, i + sides, j + sides, j], -1).reshape(-1, 4), mat, attrs=at, where=fig.where)
        c = 7
        i = np.arange(rings - 1)[:, None] * c + np.arange(c - 1)[None]
        f = np.stack([i, i + c, i + c + 1, i + 1], -1).reshape(-1, 4)
        f = (np.arange(ribbons)[:, None, None] * rings * c + f[None]).reshape(-1, 4)
        uu, vv = np.meshgrid(np.linspace(0, 1, c), np.linspace(0, 1, rings))
        self.veil = keep(f'{fig.name} river veil', np.zeros((ribbons * rings * c, 3)), f, veil, attrs={'along': np.tile(vv.ravel(), ribbons), 'across': np.tile(uu.ravel(), ribbons), 'tone': np.repeat(np.arange(ribbons) / ribbons, rings * c)}, where=fig.where)
        for o in (self.core, self.veil):
            s = o.modifiers.new('sub', 'SUBSURF')
            s.levels = s.render_levels = 1
            o['glow'] = 1.0
        rng = np.random.default_rng(seed)
        self.k = rng.random((stars, 4))
        one = crystal(1.0, 1.7, sides=4)
        self.one = one.p
        self.spark = keep(f'{fig.name} river star', np.zeros((stars * len(one.p), 3)), (np.arange(stars)[:, None, None] * len(one.p) + one.f[None]).reshape(-1, 3), spark, smooth=False, where=fig.where)
        self.spark['glow'] = 1.0
        fig.live.append(self)

    def step(self, dt, t):
        k = self.f.size
        c = self.path(self.f, t, self.rings)
        tn, side, top = (x[0] for x in carry(c[None]))
        s = np.linspace(0, 1, self.rings)
        # 粗細：腰、最鼓的地方、進井的地方
        r = np.interp(s, [0, 0.20, 0.44, 1], (self.r[0], self.r[0] * 1.08, *self.r[1:])) * k
        r = r * (1 + 0.05 * np.sin(s * 22 - t * 2.0))
        a = np.arange(self.sides) / self.sides * TAU
        lobes = 1 + 0.10 * np.sin(a[None] * 3 + s[:, None] * 9 - t * 0.9) + 0.05 * np.sin(a[None] * 5 - s[:, None] * 13)
        q = c[:, None] + (side[:, None] * np.cos(a)[None, :, None] + top[:, None] * np.sin(a)[None, :, None]) * (r[:, None] * lobes)[..., None]
        self.core.data.vertices.foreach_set('co', V(q.reshape(-1, 3)).astype(np.float32).ravel())
        self.core.data.update()
        e = np.linspace(-0.5, 0.5, 7)
        out_ = []
        for i in range(self.ribbons):
            ph = i / self.ribbons * TAU
            w = ph + s * (5.5 + i * 0.7) - t * 0.35
            rad = r * (1.16 + 0.20 * np.sin(s * 8 + i * 1.9 + t * 0.5) + 0.30 * smooth(0.0, 0.6, s))
            ang = w[:, None] + e[None] * (0.95 + 0.35 * np.sin(s * 6 + i))[:, None]
            rr = rad[:, None] * (1 + 0.12 * np.cos(e[None] * math.pi * 2 + s[:, None] * 7 + i))
            out_.append(c[:, None] + (side[:, None] * np.cos(ang)[..., None] + top[:, None] * np.sin(ang)[..., None]) * rr[..., None])
        self.veil.data.vertices.foreach_set('co', V(np.stack(out_).reshape(-1, 3)).astype(np.float32).ravel())
        self.veil.data.update()
        v = (self.k[:, 0] + t * 0.05 * (0.5 + self.k[:, 1])) % 1
        x = v * (self.rings - 1)
        i = np.clip(x.astype(int), 0, self.rings - 2)
        u = (x - i)[:, None]
        mix = lambda z: z[i] * (1 - u) + z[i + 1] * u
        ang = self.k[:, 2] * TAU + v * 7 - t * 0.5
        rad = np.interp(v, s, r) * (1.1 + 0.9 * self.k[:, 3] ** 2)
        p = mix(c) + (mix(side) * np.cos(ang)[:, None] + mix(top) * np.sin(ang)[:, None]) * rad[:, None]
        size = (0.0035 + 0.0085 * self.k[:, 1] ** 3) * k * (0.6 + 0.4 * np.sin(t * 3 + self.k[:, 2] * 50))
        self.spark.data.vertices.foreach_set('co', V((p[:, None] + self.one[None] * size[:, None, None]).reshape(-1, 3)).astype(np.float32).ravel())
        self.spark.data.update()


def star_plate(r, points=8, inner=0.42, thick=0.010):
    """星星的銀框：長短交錯的刃"""
    parts = []
    for i in range(points):
        a = i / points * TAU
        long = r * (1.0 if i % 2 == 0 else 0.62)
        w = r * 0.15
        parts.append(slab(np.array([(-w * 0.6, r * inner * 0.8), (0, r * inner * 0.6), (w * 0.6, r * inner * 0.8), (w, r * inner * 1.12), (0, long), (-w, r * inner * 1.12)]), thick, thick * 0.3).move(turn((0, 0, 1), -a)))
    parts.append(hoop(r * inner, r * 0.055, 48, 7))
    return join(*parts)


class Chain:
    """一條鎖鏈：環一個扣一個，跟著一條會飄的線"""

    def __init__(self, fig, name, strings, mat, r=0.010, wire=0.0030, stretch=1.7):
        from stage import keep

        a = np.linspace(0, TAU, 21)[:-1]
        # 兩頭圓、中間直
        q = np.stack([np.sin(a) * r * 0.72, np.sign(np.cos(a)) * r * (stretch - 1) * (np.abs(np.cos(a)) > 0.3) * 0.75 + np.cos(a) * r, a * 0], 1)
        one = tube(q, wire, 6, closed=True, up=(0, 0, 1))
        self.f, self.s, self.one = fig, strings, one.p
        self.gap = r * stretch * 1.30
        self.n = max(2, int(strings.len[0] * (strings.n - 1) / self.gap))
        g = strings.g
        f = (np.arange(g * self.n)[:, None, None] * len(one.p) + one.f[None]).reshape(-1, 3)
        self.o = keep(f'{fig.name} {name}', np.zeros((g * self.n * len(one.p), 3)), f, mat, attrs={'rest': np.zeros((g * self.n * len(one.p), 3))}, where=fig.where)
        self.o['glow'] = 1.0
        fig.live.append(self)

    def step(self, dt, t):
        c = smooth_lines(self.s.p, self.n)
        tn, side, top = carry(c)
        flip = (np.arange(self.n) % 2 == 0)[None, :, None]
        x, z = np.where(flip, side, top), np.where(flip, top, -side)
        k = self.f.size
        q = c[:, :, None] + (x[:, :, None] * self.one[None, None, :, :1] + tn[:, :, None] * self.one[None, None, :, 1:2] + z[:, :, None] * self.one[None, None, :, 2:]) * k
        self.o.data.vertices.foreach_set('co', V(q.reshape(-1, 3)).astype(np.float32).ravel())
        self.o.data.update()
