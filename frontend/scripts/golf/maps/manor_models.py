"""幽靈古堡的東西：石牆、尖拱窗、墓碑、鬼魂、會動的樓梯、書、管風琴、女巫的大鍋……尺寸都是公尺，原點在底部中間"""
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import scale as sized, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
import rig
import sculpt
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from park_models import _tri, along, bulbs, loft, oval, words
from toys_models import coat, flat_on, lay, star

Z = V(0, 0, 1)
STONE, DARK, PALE = '#8b85a0', '#5a5470', '#b9b3c6'
CARPET, GOLD, WOODY, IRON = '#9c2438', '#d9a83c', '#7a4a30', '#3a3946'
BONE, WAX, PUMPKIN, SLIME, PLUM, MOSS = '#ece2c8', '#f3e6c4', '#ee7a22', '#8fe84a', '#5b3578', '#6f9350'
FIRE, GREENISH = hexa('#ffa640') * 2.6, hexa('#8dff4a') * 1.7
BOOKS = ('#8f2f34', '#2f5a63', '#3b4a86', '#8a6a2c', '#4d6b3a', '#6b3a6e', '#a5643a', '#3c3a52', '#a08f6a', '#1f5f50')


def stony(color=STONE, k=1.0):
    """`stone` 這種貼圖要乘上多少"""
    return hexa(color) * 2.1 * k


def flame(at, s=1.0, tint=None):
    """燭火：水滴形，外面橘、裡面黃"""
    tint = FIRE if tint is None else tint
    rows = [(0.0, 0.0), (0.028, 0.018), (0.040, 0.050), (0.030, 0.100), (0.012, 0.150), (0.0, 0.185)]
    g = lathe([(r * s, z * s) for r, z in rows], 8, 'glow', tint, 80)
    return g.move(*at)


def candle(h=0.34, r=0.055, seed=0, lit=True, color=WAX):
    """蠟燭：頂端融掉一圈，旁邊流下幾道蠟"""
    rng = np.random.default_rng(seed)
    g = [lathe([(0, 0), (r * 1.05, 0), (r, h * 0.3), (r * 0.98, h * 0.95), (r * 1.10, h * 1.0), (r * 0.8, h * 1.02), (r * 0.5, h * 0.96), (0, h * 0.95)], 12, 'gloss', coat(color, 'gloss'))]
    for k in range(3):
        a, l = rng.uniform(0, 6.3), h * rng.uniform(0.25, 0.7)
        d = V(np.cos(a), np.sin(a), 0) * r * 1.02
        g.append(tube(np.array([d + Z * h * 1.0, d * 1.06 + Z * (h - l * 0.5), d * 1.04 + Z * (h - l)]), np.array([0.014, 0.012, 0.018]) * (r / 0.055), 6, 'gloss', coat(color, 'gloss')))
    if lit:
        g += [tube(np.array([Z * h * 0.96, Z * (h + 0.035)]), 0.006, 4, 'gloss', coat('#2a2020', 'gloss')), flame((0, 0, h + 0.02), 1.0 + 0.2 * rng.uniform(-1, 1))]
    return join(g).on_vertices()


def candles(n=5, seed=0, spread=0.2):
    """地上一叢高高低低的蠟燭，下面一攤蠟"""
    rng = np.random.default_rng(seed)
    g = [lathe([(0, 0), (spread * 1.5, 0), (spread * 1.35, 0.012), (0, 0.03)], 16, 'gloss', coat(WAX, 'gloss'))]
    for k in range(n):
        a = k * 2.4
        d = spread * (0.0 if k == 0 else 0.55 + 0.45 * rng.random())
        g.append(candle((0.42 if k == 0 else rng.uniform(0.14, 0.34)), rng.uniform(0.045, 0.065), seed * 9 + k).move(d * np.cos(a), d * np.sin(a), 0.01))
    return join(g).on_vertices()


def floating(spots, seed=0):
    """飄在半空的蠟燭"""
    rng = np.random.default_rng(seed)
    kinds = [candle(h, 0.045, i) for i, h in enumerate((0.36, 0.28, 0.44, 0.22))]
    return join([kinds[rng.integers(4)].copy().move(*p) for p in spots]).on_vertices()


# ── 石頭砌的 ──
def masonry(a, b, high, thick=0.5, seed=0, holes=(), ruin=0.0, base=0.0, course=0.52, tint=STONE, spread=0.10):
    """石牆：一層一層的大石塊，從 a 到 b。`holes`：開口（從哪, 到哪, 底, 頂, 尖拱?）；`ruin`：上緣塌掉多少（公尺），`high` 可以是 (s) 的函數"""
    rng = np.random.default_rng(seed)
    a, b = V(*a[:2], 0), V(*b[:2], 0)
    l = np.linalg.norm(b - a)
    d = (b - a) / l
    n = V(-d[1], d[0], 0)
    top = high if callable(high) else (lambda s: high)
    tall = max(top(s) for s in np.linspace(0, l, 30)) + 0.01
    C, T = [], []
    rows = int(np.ceil(tall / course))
    jag = kit.Noise(seed + 5)
    base_c = stony(tint)
    below = [(0.0, l)]
    for j in range(rows):
        row = [(h0, h1) for h0, h1, *_ in holes]
        z0, z1 = base + j * course, base + (j + 1) * course
        s = -rng.uniform(0, 0.6) if j % 2 else 0.0
        while s < l - 0.02:
            e = s + rng.uniform(0.75, 1.35)
            if l - e < 0.35:
                e = l
            s0, s1 = max(s, 0.0), min(e, l)
            s = e
            if s1 - s0 < 0.08:
                continue
            m = (s0 + s1) / 2
            t = top(m) - (ruin * max(0.0, float(jag(V(m * 0.45, 3.0, 1.0))) + 0.25) * 2.2 if ruin else 0.0)
            hi = min(z1, base + t)
            if hi - z0 < course * 0.45:
                continue
            parts = [(s0, s1)]
            for h0, h1, y0, y1, *arch in holes:
                w = (h1 - h0) / 2
                out = []
                for p0, p1 in parts:
                    zc = (z0 + z1) / 2 - base
                    r = w
                    if arch and arch[0]:
                        spring = y1 - w * 1.65          # 尖拱從這個高度開始收
                        if zc > spring:
                            k = (zc - spring) / (y1 - spring)
                            r = w * float(np.sqrt(max(0.0, 1 - k ** 1.7)))
                    if zc < y0 or zc > y1 or p1 <= (h0 + h1) / 2 - r or p0 >= (h0 + h1) / 2 + r:
                        out.append((p0, p1))
                        continue
                    c = (h0 + h1) / 2
                    if c - r - p0 > 0.10:
                        out.append((p0, c - r))
                    if p1 - (c + r) > 0.10:
                        out.append((c + r, p1))
                parts = out
            # 底下沒有東西撐著的石塊不砌（牆塌掉的地方才不會有石頭浮在半空）
            held = sum(max(0.0, min(s1, q1) - max(s0, q0)) for q0, q1 in below)
            if held < (s1 - s0) * 0.55:
                continue
            row.append((s0, s1))
            for p0, p1 in parts:
                g, dep = 0.012, thick / 2 + rng.uniform(-0.025, 0.035)
                lo, up = V(p0 + g, -dep, z0 + g), V(p1 - g, dep, hi - g)
                c = kit.corners(lo, up) + rng.uniform(-0.012, 0.012, (8, 3))
                C.append(a + c[:, :1] * d + c[:, 1:2] * n + c[:, 2:] * Z)
                T.append(base_c * (1 + rng.normal(0, spread)) * (1 + rng.normal(0, 0.03, 3)))
        below = row
    if not C:
        return join([])
    out = [kit.blocks(np.array(C), 0.035, 'stone', np.array(T), seed=seed)]
    # 石塊中間的灰漿：一片薄薄的，縫裡才不會看穿
    w = thick / 2 - 0.05
    line = []
    for s0 in np.arange(0, l - 0.01, 0.6):
        s1 = min(l, s0 + 0.6)
        m = (s0 + s1) / 2
        t = top(m) - (ruin * max(0.0, float(jag(V(m * 0.45, 3.0, 1.0))) + 0.25) * 2.2 if ruin else 0.0) - course * 0.7
        if t < 0.2:
            continue
        cuts = [(0.0, t)]
        for h0, h1, y0, y1, *arch in holes:
            if s1 > h0 - 0.05 and s0 < h1 + 0.05:
                cuts = [q for z0, z1 in cuts for q in ((z0, min(z1, y0 - 0.05)), (max(z0, y1 + 0.1), z1)) if q[1] - q[0] > 0.1]
        for z0, z1 in cuts:
            c = kit.corners(V(s0, -w, base + z0), V(s1, w, base + z1))
            line.append(a + c[:, :1] * d + c[:, 1:2] * n + c[:, 2:] * Z)
    if line:
        out.append(kit.blocks(np.array(line), 0.0, 'stone', base_c * 0.42))
    return join(out).on_vertices()


def pointed(w, h, grow=0.0):
    """尖拱的輪廓（x-z 平面，底在 z=0）"""
    r = w / 2 + grow
    spring = h - w * 0.86
    k = w * 1.02 + grow
    arc = Point(-r + k, spring).buffer(k, 40).intersection(Point(r - k, spring).buffer(k, 40)).intersection(rect(-9, spring - 0.001, 9, 99))
    return shapely.unary_union([rect(-r, -grow, r, spring), arc]).buffer(0.001)


def window(w=1.3, h=3.0, lit=1.0, seed=0, deep=0.34, trim=PALE, tint='#ffb65c', far=False):
    """尖拱窗：石頭窗框、花格、裡面亮著燈。朝 -y，底部中間在原點。`far`：遠遠的，畫簡單一點"""
    out, inn = pointed(w, h, 0.17), pointed(w, h, 0.0)
    if far:
        out, inn = out.simplify(0.06), inn.simplify(0.06)
        c = hexa('#4a4858') * 0.8
        g = [kit.plate(out.difference(inn), -deep / 2 - 0.05, deep / 2 + 0.05, 'stone', stony(trim), 30), kit.box((-0.045, -0.06, 0), (0.045, 0.0, h * 0.97), 'metal', c)]
        g += [kit.box((-w / 2, -0.055, z - 0.035), (w / 2, 0.0, z + 0.035), 'metal', c) for z in (h * 0.24, h * 0.48, h * 0.68)]
        q, f = _tri(inn)
        pane = kit.mesh(np.column_stack([q[:, 0], np.zeros(len(q)), q[:, 1]]), f, 'glow', 60)
        if pane.n[:, 1].mean() > 0:
            pane.f, pane.n = pane.f[:, ::-1], -pane.n
        pane.tint = (hexa(tint) * 1.5 * lit)[None] * (1.05 - 0.45 * pane.p[:, 2] / h)[:, None] * np.ones(3)
        return join([*g, pane]).on_vertices()
    g = [kit.plate(out.difference(inn), -deep / 2 - 0.05, deep / 2 + 0.05, 'stone', stony(trim), 30)]
    bars = [LineString([(0, 0), (0, h * 0.68)])]
    for s in (-1, 1):
        q = pointed(w / 2, h * 0.76, 0.0)
        bars.append(LineString(translate(q, s * w / 4, 0).exterior.coords))
    rose = Point(0, h * 0.80).buffer(w * 0.15)
    bars += [LineString(rose.exterior.coords)] + [LineString([(-w, z), (w, z)]) for z in (h * 0.24, h * 0.48)]
    net = shapely.unary_union([b.buffer(0.035) for b in bars]).intersection(inn)
    g.append(kit.plate(net, -0.05, 0.05, 'metal', hexa('#4a4858') * 0.8, 30))
    if lit:
        pane = kit.plate(inn, 0.0, 0.03, 'glow', 1.0, 30)
        z = pane.p[:, 2] / h
        pane.tint = (hexa(tint) * 1.5 * lit)[None] * (1.05 - 0.45 * z)[:, None] * np.ones(3)
        g.append(pane)
    return join(g).on_vertices()


def tower(r=2.4, h=11.0, seed=0, roof=6.2, lit=(0.3, 0.55, 0.8), tint=DARK, cap='#4b3c70', side=0.0, big=1.0):
    """圓塔：石塊、窗戶、尖尖的屋頂（有點歪）"""
    rng = np.random.default_rng(seed)
    n = max(9, int(2 * np.pi * r / big))
    C, T = [], []
    rows = int(h / (0.62 * big))
    wide = lambda z: r * (1 + 0.10 * (1 - smooth(0, 0.18, z / h)) + 0.12 * smooth(0.90, 0.97, z / h))
    for j in range(rows):
        z0, z1 = j * h / rows, (j + 1) * h / rows
        off = 0.5 * (j % 2)
        for k in range(n):
            t0, t1 = (k + off) * 2 * np.pi / n, (k + off + 1) * 2 * np.pi / n
            dr = rng.uniform(-0.02, 0.05)
            c = []
            for i in range(8):
                t = (t0 + 0.012 / r, t1 - 0.012 / r)[i & 1]
                z = (z0 + 0.012, z1 - 0.012)[i >> 2 & 1]
                q = (wide(z) - 0.35, wide(z) + dr)[i >> 1 & 1]
                c.append((q * np.cos(-t), q * np.sin(-t), z))
            C.append(c)
            T.append(stony(tint) * (1 + rng.normal(0, 0.10)))
    g = [kit.blocks(np.array(C), 0.03, 'stone', np.array(T), seed=seed), lathe([(r * 0.97, 0), (r * 0.97, h), (0, h)], 20, 'stone', stony(tint, 0.4))]
    # 屋頂：一圈一圈的瓦，尖端往旁邊彎一點
    lean = V(np.cos(side), np.sin(side), 0) * roof * 0.10
    rr = []
    m = 14
    for i in range(m + 1):
        k = i / m
        q = (r * 1.34) * (1 - k) ** 1.42 + 0.02
        for e in ((1.0, 0.0), (0.93, 0.02)) if i < m else ((1.0, 0.0),):
            t = np.arange(20) * 2 * np.pi / 20
            o = lean * k ** 2.2
            rr.append(np.column_stack([o[0] + q * e[0] * np.cos(t), o[1] + q * e[0] * np.sin(t), np.full(20, h - 0.15 + roof * k + e[1])]))
    tip = V(*(lean + Z * (h - 0.15 + roof)))
    g.append(loft(rr, cap, 'clay', 25, (True, True)))
    g += [tube(np.array([tip - Z * 0.1, tip + Z * 0.9]), 0.035, 6, 'gloss', coat(GOLD, 'gloss')), kit.mesh(*_ball(tip + Z * 0.35, 0.12), 'gloss', 60, coat(GOLD, 'gloss'))]
    for i, k in enumerate(lit):
        a = side - np.pi / 2 + (i - 1) * 0.85
        w = window(0.62, 1.5, 1.0, i, 0.3, far=True)
        g.append(w.move(0, -wide(k * h) + 0.0, 0).turn(a + np.pi / 2).move(0, 0, k * h - 0.6))
    return join(g).on_vertices()


def _ball(at, r, level=1):
    p, f = kit.ico(level)
    return p * r + np.asarray(at, float), f


def orb(at, r, color, layer='gloss', level=2):
    p, f = kit.ico(level)
    return kit.Part(p * r + np.asarray(at, float), f, p.copy(), p[:, :2], layer, coat(color, layer) if layer != 'glow' else color)


def column(h=4.0, r=0.32, tint=PALE, broken=0.0, seed=0, ribs=12):
    """石柱：柱頭、柱腳、凹槽；`broken`：斷掉，上緣是斜的"""
    t = np.arange(ribs * 4) * 2 * np.pi / (ribs * 4)
    rows = []
    top = h - (0 if broken else 0.42)
    for z in np.linspace(0.36, top, 9):
        k = r * (1.0 - 0.10 * z / h) * (1 - 0.055 * (0.5 + 0.5 * np.cos(t * ribs)))
        zz = np.full(len(t), z)
        if broken and z == top:
            zz = z - broken * (0.5 + 0.5 * np.cos(t - 0.7)) - 0.08 * np.sin(t * 5)
        rows.append(np.column_stack([k * np.cos(t), k * np.sin(t), zz]))
    g = [loft(rows, tint, 'stone', 50, (False, bool(broken)), stony(tint)), kit.box((-r * 1.45, -r * 1.45, 0), (r * 1.45, r * 1.45, 0.18), 'stone', stony(tint), 0.03),
         lathe([(r * 1.38, 0.18), (r * 1.38, 0.24), (r * 1.18, 0.30), (r * 1.05, 0.38)], 24, 'stone', stony(tint))]
    if not broken:
        g += [lathe([(r * 0.90, h - 0.44), (r * 1.05, h - 0.38), (r * 1.0, h - 0.32), (r * 1.34, h - 0.17), (0, h - 0.17)], 24, 'stone', stony(tint)), kit.box((-r * 1.5, -r * 1.5, h - 0.18), (r * 1.5, r * 1.5, h), 'stone', stony(tint), 0.03)]
    return join(g).on_vertices()


def gate_post(h=2.5, w=0.62, seed=0, top='skull'):
    """石頭門柱，上面放一顆骷髏頭或石球"""
    g = [masonry((-w / 2, 0), (w / 2, 0), h, w, seed, course=h / round(h / 0.42)), kit.box((-w * 0.66, -w * 0.66, h), (w * 0.66, w * 0.66, h + 0.14), 'stone', stony(PALE), 0.03), kit.box((-w * 0.5, -w * 0.5, h + 0.14), (w * 0.5, w * 0.5, h + 0.24), 'stone', stony(PALE), 0.03)]
    if top == 'skull':
        g.append(skull(0.34).move(0, 0, h + 0.24))
    elif top == 'ball':
        g.append(kit.mesh(*_ball((0, 0, h + 0.24 + 0.27), 0.29, 2), 'stone', 60, stony(PALE)))
    return join(g).on_vertices()


def skull(s=0.4, glow=None):
    """骷髏頭：朝 -y，底在 z=0，寬約 s×1.5"""
    def fn(p):
        q = p / s
        head = sculpt.ball(q, V(0, 0.10, 1.12), V(0.78, 0.92, 0.80))
        cheek = sculpt.weld(sculpt.ball(q, V(0.44, -0.42, 0.72), 0.27), sculpt.ball(q, V(-0.44, -0.42, 0.72), 0.27), 0.05)
        jaw = sculpt.block(q, V(0, -0.38, 0.30), V(0.36, 0.34, 0.28), 0.14)
        d = sculpt.weld(sculpt.weld(head, cheek, 0.22), jaw, 0.22)
        for x in (-0.34, 0.34):
            d = sculpt.cut(d, sculpt.ball(q, V(x, -0.86, 0.98), V(0.235, 0.34, 0.25)), 0.06)
        d = sculpt.cut(d, sculpt.ball(q, V(0, -0.88, 0.62), V(0.10, 0.22, 0.15)), 0.04)
        d = sculpt.cut(d, sculpt.block(q, V(0, -0.80, 0.27), V(0.40, 0.09, 0.022), 0.01), 0.02)
        for x in (-0.24, -0.12, 0.0, 0.12, 0.24):
            d = sculpt.cut(d, sculpt.block(q, V(x, -0.80, 0.27), V(0.014, 0.10, 0.13), 0.01), 0.02)
        return d * s
    g = sculpt.carve(fn, V(-0.95, -1.0, -0.05) * s, V(0.95, 1.15, 2.0) * s, 0.075 * s, 'clay', coat(BONE, 'clay'))
    deep = np.zeros(len(g.p))
    for x in (-0.34, 0.34, 0.0):
        c, r = ((x, -0.72, 0.98), 0.33) if x else ((0, -0.76, 0.62), 0.18)
        deep = np.maximum(deep, 1 - smooth(0.55, 1.0, np.linalg.norm(g.p / s - V(*c), axis=1) / r))
    g.tint = g.tint * (1 - 0.85 * deep[:, None])
    if glow is not None:
        return join([g, orb(V(-0.34, -0.60, 0.98) * s, 0.11 * s, glow, 'glow', 1), orb(V(0.34, -0.60, 0.98) * s, 0.11 * s, glow, 'glow', 1)]).on_vertices()
    return g.on_vertices()


# ── 墓園 ──
def tomb(kind=0, seed=0, h=1.1, w=0.86, text=None):
    """墓碑：0 圓頂、1 尖拱、2 十字架、3 方尖碑、4 斷掉的、5 小天使翅膀"""
    c = stony((STONE, PALE, '#7f8296', '#9a90a4')[seed % 4])
    t = 0.20
    g = [kit.box((-w * 0.62, -t * 1.0, 0), (w * 0.62, t * 1.0, 0.16), 'stone', c * 0.9, 0.03)]

    def face(shape, deep=t):
        rim = shape.buffer(-0.07)
        return [kit.plate(shape.difference(rim), -deep / 2, deep / 2, 'stone', c, 30), kit.plate(rim, -deep / 2 + 0.028, deep / 2 - 0.028, 'stone', c * 0.92, 30)]
    if kind in (0, 4):
        s = shapely.unary_union([rect(-w / 2, 0.12, w / 2, h - w / 2), Point(0, h - w / 2).buffer(w / 2, 24)])
        if kind == 4:
            s = s.difference(Polygon([(-w, h * 0.95), (-w * 0.1, h * 0.62), (w * 0.12, h * 0.70), (w, h * 0.45), (w, h * 2), (-w, h * 2)]))
        g += face(s)
    elif kind == 1:
        g += face(translate(pointed(w, h - 0.12), 0, 0.12))
    elif kind == 2:
        s = shapely.unary_union([rect(-0.12, 0.12, 0.12, h * 1.18), rect(-w * 0.46, h * 0.70, w * 0.46, h * 0.70 + 0.24)])
        ring = Point(0, h * 0.70 + 0.12).buffer(0.34, 24)
        g += [kit.plate(s.buffer(0.03, join_style='mitre'), -t / 2, t / 2, 'stone', c, 30), kit.plate(ring.difference(ring.buffer(-0.09)), -t * 0.32, t * 0.32, 'stone', c, 30)]
    elif kind == 3:
        rows = [(0.36, 0.12), (0.36, 0.34), (0.26, 0.40), (0.17, h * 1.25), (0.0, h * 1.25 + 0.22)]
        g.append(lathe([(r * 1.2, z) for r, z in rows], 4, 'stone', c, 20).turn(np.pi / 4))
    elif kind == 5:
        s = shapely.unary_union([rect(-w / 2, 0.12, w / 2, h * 0.82)])
        g += face(s)
        for e in (-1, 1):
            for k in range(4):
                a = 0.35 + k * 0.30
                g.append(tube(np.array([V(0.05 * e, 0, h * 0.86), V(e * (0.30 + 0.05 * k) * np.cos(a * 0.7), 0, h * 0.90 + 0.34 * np.sin(a)), V(e * (0.62 - 0.07 * k) * np.cos(a * 0.6), 0, h * 0.86 + 0.52 * np.sin(a))]), np.array([0.05, 0.075, 0.02]), 7, 'stone', c))
        g.append(kit.mesh(*_ball((0, -0.03, h * 1.0), 0.17, 2), 'stone', 60, c))
    if text and kind in (0, 1, 5):
        g.append(rig.letters(text, 0.20, 0.015, 0.006, '#ffffff').move(0, -t / 2 - 0.004 + 0.028, h * 0.56))
        g[-1].layer[:] = kit.LAYER['stone']
        g[-1].tint = np.tile(c * 0.30, (len(g[-1].p), 1))
    g = join(g)
    # 青苔：底部和朝上的地方
    m = np.clip(smooth(0.42, 0.0, g.p[:, 2] + 0.25 * kit.N0(g.p + seed * 3.0, 1.6, 2)) * 0.85 + smooth(0.6, 1.0, g.n[:, 2]) * 0.4, 0, 0.9)
    g.tint = g.tint * (1 - m[:, None]) + g.tint * (hexa(MOSS) * 3.0) * m[:, None]
    return g.on_vertices()


def fence_bars(a, b, high=1.15, every=0.26, color=IRON):
    """鐵欄杆：一根一根的尖頭，兩條橫的"""
    a, b = V(*a), V(*b)
    l = np.linalg.norm(b - a)
    d = (b - a) / l
    c = hexa(color) * 1.3
    n = max(1, int(round(l / every)))
    g = [tube(np.array([a + Z * z, b + Z * z]), 0.022, 5, 'metal', c) for z in (high * 0.18, high * 0.80)]
    P = []
    for i in range(n + 1):
        o = a + d * l * i / n
        P.append(o)
    bar = join([tube(np.array([Z * 0.0, Z * high * 0.97]), 0.016, 5, 'metal', c, caps=None), lathe([(0.016, high * 0.95), (0.042, high * 1.0), (0.0, high * 1.14)], 5, 'metal', c)])
    g += [bar.copy().move(*o) for o in P]
    return join(g).on_vertices()


def gate_leaf(w=1.2, h=2.1, color=IRON):
    """一扇鐵門：鉸鏈在 x=0，往 +x；直桿、尖頭、捲捲的花樣"""
    c = hexa(color) * 1.5
    r = 0.024
    top = lambda x: h * (0.80 + 0.20 * np.sin(np.clip(x / w, 0, 1) * np.pi / 2))
    g = [tube(np.array([(0.03, 0, 0.06), (0.03, 0, top(0) + 0.05)]), 0.036, 7, 'metal', c), tube(np.array([(w - 0.03, 0, 0.06), (w - 0.03, 0, top(w) + 0.05)]), 0.032, 7, 'metal', c)]
    xs = np.linspace(0.03, w - 0.03, 12)
    g.append(tube(np.array([(x, 0, top(x)) for x in xs]), 0.030, 6, 'metal', c))
    g += [tube(np.array([(0.03, 0, z), (w - 0.03, 0, z)]), 0.026, 6, 'metal', c) for z in (0.10, h * 0.42)]
    n = int(w / 0.19)
    for i in range(1, n):
        x = w * i / n
        g.append(tube(np.array([(x, 0, 0.10), (x, 0, top(x) + 0.10)]), r * 0.72, 5, 'metal', c))
        g.append(lathe([(0.018, 0), (0.046, 0.05), (0.0, 0.19)], 5, 'gloss', coat(GOLD, 'gloss')).move(x, 0, top(x) + 0.09))
    for s, zc in ((1, h * 0.60), (-1, h * 0.60)):
        t = np.linspace(0, 2.6 * np.pi, 26)
        q = 0.21 * (1 - t / t[-1] * 0.72)
        g.append(tube(np.column_stack([w / 2 + s * (0.20 - q * np.cos(t)), np.full(26, -0.012), zc + q * np.sin(t)]), 0.017, 5, 'metal', c))
    return join(g).on_vertices()


def ghost(s=1.0, seed=0, tint='#e9fff6', mood='boo', arms=True):
    """鬼：一塊飄起來的白布，會發一點光。朝 -y"""
    t = np.arange(40) * 2 * np.pi / 40
    rows = []
    for k, z in enumerate(np.linspace(0, 1, 15)):
        r = 0.46 * np.sqrt(np.clip(1 - (z * 1.02) ** 5.0, 0, 1)) * (1 - 0.20 * smooth(0.35, 0.95, z)) + 0.02
        w = (1 - smooth(0.0, 0.55, z))
        fold = 1 + w * (0.17 * np.sin(t * 6 + seed) + 0.06 * np.sin(t * 11 + 2 * seed))
        hem = 0.13 * w * w * np.sin(t * 6 + seed + 0.6)
        rows.append(np.column_stack([r * fold * np.cos(t), r * fold * np.sin(t) + 0.10 * (1 - z) ** 2, 0.12 + 1.22 * z + hem * (1 - z)]))
    c = hexa(tint) * 0.62
    body = loft(rows, '#ffffff', 'glow', 80, (False, True), 1.0)
    shade = 0.62 + 0.55 * np.clip(body.p[:, 2] / 1.35, 0, 1) - 0.20 * np.clip(-np.cos(np.arctan2(body.p[:, 1], body.p[:, 0]) * 6), 0, 1) * (body.p[:, 2] < 0.75)
    body.tint = c[None] * shade[:, None]
    g = [body]
    dark = coat('#1d1830', 'gloss')
    for x in (-0.135, 0.135):
        g.append(sized_ball((x, -0.355, 1.02), (0.062, 0.05, 0.095), dark))
    if mood == 'boo':
        g.append(sized_ball((0, -0.385, 0.80), (0.075, 0.05, 0.105), dark))
    else:
        q = np.linspace(-1, 1, 9)
        g.append(tube(np.column_stack([0.13 * q, -0.40 - 0.0 * q, 0.80 + 0.05 * q * q]), 0.018, 6, 'gloss', dark))
    if arms:
        for e in (-1, 1):
            a = tube(spline(np.array([(0.36 * e, -0.05, 0.80), (0.58 * e, -0.26, 0.86), (0.66 * e, -0.46, 0.98)]), 9), np.linspace(0.13, 0.055, 9), 10, 'glow', c * 0.98, caps='glow')
            g.append(a)
    return join(g).scale(s).on_vertices()


def sized_ball(at, r, tint, layer='gloss', level=2):
    p, f = kit.ico(level)
    r = np.broadcast_to(np.asarray(r, float), (3,))
    return kit.Part(p * r + np.asarray(at, float), f, unit(p / r), p[:, :2], layer, tint)


def pumpkin(s=0.5, seed=0, lit=True, face=0):
    """南瓜燈：一瓣一瓣，挖出來的臉裡面亮著。朝 -y，直徑約 2×s"""
    ribs = 9
    t = np.arange(ribs * 6) * 2 * np.pi / (ribs * 6)
    rows = []
    for a in np.linspace(-np.pi / 2, np.pi / 2, 15):
        k = 0.90 + 0.10 * np.abs(np.cos(t * ribs / 2)) ** 0.7
        dip = 0.16 * np.exp(-((np.pi / 2 - abs(a)) / 0.35) ** 2)
        r = np.cos(a) ** 0.86 if abs(a) < np.pi / 2 - 1e-6 else 0.0
        rows.append(np.column_stack([r * k * np.cos(t), r * k * np.sin(t), np.full(len(t), 0.72 + 0.72 * (np.sin(a) - np.sign(a) * dip))]))
    body = loft(rows, PUMPKIN, 'gloss', 60, (True, True))
    body.tint = body.tint * (0.78 + 0.32 * np.abs(np.cos(np.arctan2(body.p[:, 1], body.p[:, 0]) * ribs / 2)))[:, None]
    stem = spline(np.array([(0, 0, 1.24), (0.03, 0.02, 1.42), (0.12, 0.05, 1.60)]), 7)
    g = [body, tube(stem, np.linspace(0.13, 0.075, 7), 7, 'gloss', coat('#6b7a34', 'gloss'))]
    if lit:
        tri = lambda x, z, r, up=1: Polygon([(x - r, z - r * 0.62 * up), (x + r, z - r * 0.62 * up), (x, z + r * 0.95 * up)])
        mouth = Polygon([(-0.56, 0.62), (-0.36, 0.52), (-0.24, 0.60), (-0.10, 0.47), (0.04, 0.58), (0.20, 0.47), (0.34, 0.58), (0.56, 0.62), (0.40, 0.36), (0.16, 0.25), (0.06, 0.34), (-0.10, 0.24), (-0.36, 0.34)])
        cut = [tri(-0.32, 0.92, 0.17), tri(0.32, 0.92, 0.17), tri(0, 0.74, 0.08), mouth] if face == 0 else [Point(-0.3, 0.92).buffer(0.13), Point(0.3, 0.92).buffer(0.13), tri(0, 0.74, 0.07), sized(mouth, 0.9, 1.0)]
        for q in cut:
            p, f, _ = rig.sheet(q, 0.0, 0.10, (0.03,), exact=True)
            x, z = p[:, 0], p[:, 1]
            a = np.arcsin(np.clip((z - 0.72) / 0.66, -0.98, 0.98))
            rr = np.cos(a) ** 0.86 * 0.985
            y = -np.sqrt(np.clip(rr ** 2 - x ** 2, 0.02, None))
            pts = np.column_stack([x, y - 0.012, z])
            fl = mesh(pts, f, 'glow', 80, hexa('#ffc04a') * 2.4)
            if (fl.n[:, 1]).mean() > 0:
                fl.f, fl.n = fl.f[:, ::-1], -fl.n
            fl.film[:] = 1
            g.append(fl)
    return join(g).scale(s).on_vertices()


def dead_tree(h=5.0, seed=0, color='#6a5a62', fork=4):
    """枯樹：扭來扭去的樹幹和爪子一樣的樹枝"""
    rng = np.random.default_rng(seed)
    c = hexa(color) * 1.6
    g = []

    def grow(o, d, l, r, k):
        n = 7 if k == 0 else 5
        pts, q, v = [o], o, d
        for i in range(n):
            v = unit(v + rng.normal(0, 0.24 + 0.06 * k, 3) + Z * (0.10 if k < 2 else -0.02))
            q = q + v * l / n
            pts.append(q)
        end = r * (0.46 if k < fork - 1 else 0.10)
        g.append(tube(spline(np.array(pts), n * 2 + 1), np.linspace(r, end, n * 2 + 1), (9, 7, 5, 4, 3)[min(k, 4)], 'bark', c, caps=None))
        if k >= fork - 1:
            return
        for j in range((3, 3, 2, 2)[k]):
            i = n - 1 - j if k else n - (0 if j < 2 else 2)
            a = rng.uniform(0, 2 * np.pi) if k else j * 2.1 + rng.uniform(-0.4, 0.4)
            side = V(np.cos(a), np.sin(a), 0)
            grow(pts[min(i, n)], unit(v * 0.55 + side * (0.95 if k else 0.8) + Z * 0.15), l * rng.uniform(0.52, 0.72), end * 0.95 if i >= n else r * 0.5, k + 1)
    grow(V(0, 0, -0.1), unit(V(0.12 * np.cos(seed), 0.12 * np.sin(seed * 2), 1)), h * 0.58, h * 0.050, 0)
    for k in range(5):
        a = k * 1.26 + seed
        d = V(np.cos(a), np.sin(a), 0)
        g.append(tube(np.array([Z * h * 0.09, d * h * 0.055 + Z * 0.05, d * h * 0.12 - Z * 0.06]), np.array([h * 0.036, h * 0.026, h * 0.010]), 6, 'bark', c, caps=None))
    return join(g).on_vertices()


def lamp_post(h=2.6, seed=0, tint='#ffb45a'):
    """鐵燈柱：彎彎的手臂吊著一盞燈。燈在 (0.55, 0, h−0.35)"""
    c = hexa(IRON) * 1.4
    g = [lathe([(0, 0), (0.20, 0), (0.18, 0.08), (0.09, 0.20), (0.055, 0.42), (0.045, h)], 10, 'metal', c)]
    t = np.linspace(np.pi, 0, 12)
    g.append(tube(np.column_stack([0.275 + 0.275 * np.cos(t), np.zeros(12), h - 0.02 + 0.30 * np.sin(t)]), 0.028, 6, 'metal', c))
    g.append(lantern(0.9, tint).move(0.55, 0, h - 0.62))
    return join(g).on_vertices()


def lantern(s=1.0, tint='#ffb45a'):
    """方方的油燈，底在 z=0，高 0.62"""
    c = hexa(IRON) * 1.4
    g = [box((-0.15, -0.15, 0), (0.15, 0.15, 0.045), 'metal', c, 0.01), lathe([(0.24, 0.40), (0.21, 0.44), (0.07, 0.56), (0, 0.57)], 4, 'metal', c, 20).turn(np.pi / 4), box((-0.105, -0.105, 0.05), (0.105, 0.105, 0.40), 'glow', hexa(tint) * 1.7, 0.03)]
    for x in (-1, 1):
        for y in (-1, 1):
            g.append(box((x * 0.13 - 0.014, y * 0.13 - 0.014, 0.04), (x * 0.13 + 0.014, y * 0.13 + 0.014, 0.42), 'metal', c, 0.004))
    g.append(tube(np.array([Z * 0.55, Z * 0.64]), 0.016, 5, 'metal', c))
    return join(g).scale(s).on_vertices()


def coffin(l=1.9, w=0.86, h=0.42, lid=True, color=WOODY):
    """棺材：躺著，頭朝 +y。`lid`：蓋子（上面有十字）"""
    o = Polygon([(-w * 0.30, -l / 2), (w * 0.30, -l / 2), (w / 2, l * 0.20), (w * 0.30, l / 2), (-w * 0.30, l / 2), (-w / 2, l * 0.20)])
    c = coat(color, 'wood')
    flat = lambda s, z0, z1, t: kit.plate(s, -z1, -z0, 'wood', t, 30).turn(-np.pi / 2, 0)
    if lid:
        cross = shapely.unary_union([rect(-0.05, -l * 0.28, 0.05, l * 0.34), rect(-0.19, l * 0.10, 0.19, l * 0.10 + 0.10)])
        g = [flat(o.buffer(0.04, join_style='mitre'), 0, 0.07, c), flat(o.buffer(-0.07, join_style='mitre'), 0.07, 0.12, c * 1.1)]
        m = kit.plate(cross, -0.155, -0.12, 'gloss', coat(GOLD, 'gloss'), 30).turn(-np.pi / 2, 0)
        return join([*g, m]).on_vertices()
    ring = o.difference(o.buffer(-0.06, join_style='mitre'))
    return join([flat(ring, 0, h, c), flat(o.buffer(-0.05, join_style='mitre'), 0, 0.05, c * 0.6), flat(o.buffer(-0.07, join_style='mitre'), 0.05, 0.10, coat('#8e2f55', 'wood') * 0.9)]).on_vertices()


def crypt(w=5.0, d=3.2, h=3.0, seed=0):
    """地窖的門面：四根柱子、三角楣、鐵門。背面平的；正面朝 -y，底部中間在原點"""
    g = [masonry((-w / 2 + 0.2, d * 0.30), (w / 2 - 0.2, d * 0.30), h, 0.5, seed, holes=((w / 2 - 0.85, w / 2 + 0.45, 0, 2.2, True),), tint=STONE)]
    for s in (-1, 1):
        g.append(masonry((s * (w / 2 - 0.2), d * 0.3), (s * (w / 2 - 0.2), d), h, 0.5, seed + 3 + s))
        for x in (0.94, 0.42):
            g.append(column(h, 0.21, PALE, 0, 1, 10).move(s * w / 2 * x, 0.10, 0))
    g.append(kit.box((-w / 2 - 0.15, -0.35, h), (w / 2 + 0.15, d, h + 0.30), 'stone', stony(PALE), 0.04))
    tri = Polygon([(-w / 2 - 0.2, h + 0.30), (w / 2 + 0.2, h + 0.30), (0, h + 0.30 + w * 0.24)])
    g += [kit.plate(tri.difference(tri.buffer(-0.20, join_style='mitre')), -0.40, d, 'stone', stony(PALE), 30), kit.plate(tri.buffer(-0.18, join_style='mitre'), -0.22, d - 0.1, 'stone', stony(STONE), 30)]
    g.append(skull(0.26, GREENISH * 1.2).move(0, -0.30, h + 0.42))
    door = pointed(1.24, 2.16)
    g += [kit.plate(door, d * 0.30 + 0.12, d * 0.30 + 0.20, 'metal', hexa('#51685c') * 0.9, 30)]
    for x in (-0.36, 0.0, 0.36):
        g.append(tube(np.array([(x, d * 0.30 + 0.10, 0.1), (x, d * 0.30 + 0.10, 1.7)]), 0.03, 6, 'gloss', coat(GOLD, 'gloss')))
    return join(g).on_vertices()


def grave_pit(w=0.95, l=1.95, deep=0.9):
    """打開的墳：坑裡的牆，底下透出綠光"""
    g = []
    c = hexa('#5a4a40') * 1.1
    x, y = w / 2, l / 2
    for a, b in (((-x, -y), (x, -y)), ((x, -y), (x, y)), ((x, y), (-x, y)), ((-x, y), (-x, -y))):
        a, b = V(*a, 0), V(*b, 0)
        q = np.array([[a + (b - a) * u + Z * z for u in np.linspace(0, 1, 7)] for z in np.linspace(0.0, -deep, 5)])
        s = surface(q, 'sand', tint=c)
        n = V(-(b - a)[1], (b - a)[0], 0)
        if (s.n @ n).mean() < 0:
            s.f, s.n = s.f[:, ::-1], -s.n
        s.tint = s.tint * (1 + 0.8 * s.p[:, 2:] / deep * 0.5) + np.clip(-s.p[:, 2:] / deep - 0.4, 0, 1) * V(0.10, 0.45, 0.06)
        g.append(s)
    b = surface(np.array([[(u, v, -deep) for u in np.linspace(-x, x, 5)] for v in np.linspace(-y, y, 8)]), 'glow', tint=hexa('#64e04a') * 0.55)
    if b.n[:, 2].mean() < 0:
        b.f, b.n = b.f[:, ::-1], -b.n
    return join([*g, b]).on_vertices()


# ── 屋子裡 ──
def swing_stairs(length, rise, w=2.1, seed=0, carpet=CARPET, disc=1.25, up=True, start=0.8):
    """會轉的樓梯：一塊圓的轉盤接著一道樓梯，中間鋪地毯（球滾的就是地毯，平平的一條），兩邊露出一階一階的木頭和欄杆。
    原點是轉盤中心；`up`：往 +y 升上去，不然往 −y 降下去"""
    e = 1 if up else -1
    c, dark = coat(WOODY, 'wood'), coat('#5a3524', 'wood')
    zf = lambda s: (rise if up else -rise) * np.clip((s - start) / (length - start), 0, 1)
    g = [lathe([(0, -0.16), (disc - 0.02, -0.16), (disc - 0.005, -0.02), (disc - 0.012, 0), (0, 0)], 44, 'wood', c, 30), flat_ring(disc * 0.80, 0.08, 0.006, GOLD), flat_disc(disc * 0.72, 0.004, carpet), flat_ring(disc * 0.34, 0.05, 0.007, GOLD)]
    hw = w / 2 - 0.16
    ss = np.linspace(start, length, 26)
    # 地毯：中間紅、兩邊金線
    for x0, x1, col, lift in ((-hw + 0.10, hw - 0.10, carpet, 0.004), (-hw, -hw + 0.10, GOLD, 0.005), (hw - 0.10, hw, GOLD, 0.005)):
        q = np.array([[(x, e * s, zf(s) + lift) for x in np.linspace(x0, x1, 5 if x1 - x0 > 0.3 else 2)] for s in ss])
        k = surface(q, 'cloth', tint=coat(col, 'cloth'))
        if k.n[:, 2].mean() < 0:
            k.f, k.n = k.f[:, ::-1], -k.n
        g.append(k)
    q = np.array([[(x, e * s, zf(s) - 0.06) for x in np.linspace(-hw - 0.1, hw + 0.1, 4)] for s in ss])
    k = surface(q, 'wood', tint=dark)
    if k.n[:, 2].mean() > 0:
        k.f, k.n = k.f[:, ::-1], -k.n
    g.append(k)
    n = int(round((length - start) / 0.36))
    d = (length - start) / n
    for x in (-1, 1):
        lo, hi = sorted((x * (hw + 0.005), x * (w / 2 + 0.02)))
        for i in range(n):
            s0, s1 = start + i * d, start + (i + 1) * d
            a, b = sorted((e * s0, e * s1))
            z = max(zf(s0), zf(s1)) + 0.015
            g.append(box((lo, a - 0.015, z - 0.05), (hi + 0.03 * (x > 0), b + 0.015, z), 'wood', c * (0.95 + 0.12 * (i % 2)), 0.012))
            g.append(box((lo + 0.01, a, min(zf(s0), zf(s1)) - 0.20), (hi - 0.01, b, z - 0.04), 'wood', dark, 0.0))
            o = V(x * (w / 2 - 0.03), e * (s0 + s1) / 2, z)
            g.append(lathe([(0.035, 0), (0.035, 0.05), (0.020, 0.09), (0.038, 0.24), (0.018, 0.40), (0.030, 0.46)], 7, 'wood', c * 1.15).move(*o))
        rail = np.array([(x * (w / 2 - 0.03), e * s, max(zf(max(s - d / 2, start)), zf(min(s + d / 2, length))) + 0.50) for s in np.linspace(start + d / 2, length - d / 2, 9)])
        g.append(tube(rail, 0.050, 8, 'wood', c * 1.25, caps='wood'))
        for s in (start, length):
            o = V(x * (w / 2 - 0.03), e * s, zf(s))
            g += [box(o - V(0.07, 0.07, 0.12), o + V(0.07, 0.07, 0.66), 'wood', c * 1.1, 0.015), kit.mesh(*_ball(o + Z * 0.74, 0.085, 1), 'gloss', 60, coat(GOLD, 'gloss'))]
    return join(g).on_vertices()


def flat_disc(r, z, color, layer='cloth', n=40):
    t = np.arange(n) * 2 * np.pi / n
    p = np.vstack([[(0, 0, z)], np.column_stack([r * np.cos(t), r * np.sin(t), np.full(n, z)])])
    f = np.column_stack([np.zeros(n, int), 1 + np.arange(n), 1 + (np.arange(n) + 1) % n])
    g = kit.Part(p, f, np.tile(Z, (n + 1, 1)), p[:, :2] / kit.REPEAT[layer], layer, coat(color, layer))
    g.film[:] = 1
    return g


def flat_ring(r, w, z, color, layer='gloss', n=48):
    t = np.arange(n + 1) * 2 * np.pi / n
    q = np.array([[(k * np.cos(a), k * np.sin(a), z) for a in t] for k in (r - w / 2, r + w / 2)])
    g = surface(q, layer, tint=coat(color, layer))
    if g.n[:, 2].mean() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.film[:] = 1
    return g


def checker(shape, z=0.0, size=1.0, a='#d8d0e2', b='#4d4468', turn=0.785, gap=0.012, fine=1.6):
    """黑白格子的大理石地板"""
    m = shapely.affinity.rotate(shape, -np.degrees(turn), origin=(0, 0))
    x0, y0, x1, y1 = m.bounds
    out = []
    for i in range(int(np.floor(x0 / size)), int(np.ceil(x1 / size))):
        for j in range(int(np.floor(y0 / size)), int(np.ceil(y1 / size))):
            q = rect(i * size + gap, j * size + gap, (i + 1) * size - gap, (j + 1) * size - gap).intersection(m)
            for p in getattr(q, 'geoms', [q]):
                if p.geom_type == 'Polygon' and p.area > 0.004:
                    pts, f = _tri(Polygon(p.exterior))
                    k = 1 + 0.10 * np.sin(i * 12.9 + j * 78.2)
                    out.append(kit.Part(np.column_stack([pts, np.full(len(pts), z)]), f, np.tile(Z, (len(pts), 1)), pts / 1.2, 'gloss', coat((a, b)[(i + j) % 2], 'gloss') * k))
    g = join(out).turn(turn)
    return flat_on(kit.finer(g, fine), 0.8)


def rug(shape, z, trim=GOLD, wide=0.16, inset=0.14):
    """鋪在球道上的地毯花邊：一條金線"""
    a, b = shape.buffer(-inset, join_style='mitre'), shape.buffer(-inset - wide * 0.45, join_style='mitre')
    return lay(a.difference(b), z, trim, 0.006, 'cloth')


def book_row(length, h=0.62, deep=0.36, seed=0, lean=0.12):
    """一排站著的書：書背朝 -y"""
    rng = np.random.default_rng(seed)
    C, T, x = [], [], 0.0
    gold = []
    while x < length - 0.05:
        if rng.random() < 0.05:
            x += rng.uniform(0.08, 0.25)
            continue
        t = rng.uniform(0.06, 0.15)
        if x + t > length:
            break
        k, d = h * rng.uniform(0.66, 0.96), deep * rng.uniform(0.72, 0.95)
        c = kit.corners(V(x + 0.004, -deep / 2, 0), V(x + t - 0.004, -deep / 2 + d, k))
        if rng.random() < lean and x + t + 0.12 < length:
            c[c[:, 2] > 0.01, 0] += k * 0.16
            x += k * 0.16
        C.append(c)
        base = coat(BOOKS[rng.integers(len(BOOKS))], 'painted') * rng.uniform(0.8, 1.25)
        T.append(base)
        if rng.random() < 0.6:
            for z in (0.18, 0.78):
                gold.append(kit.corners(V(c[0, 0] + 0.002 + (c[4, 0] - c[0, 0]) * z, -deep / 2 - 0.004, k * z), V(c[0, 0] + t - 0.010 + (c[4, 0] - c[0, 0]) * z, -deep / 2 + 0.01, k * z + 0.025)))
        x += t
    g = [kit.blocks(np.array(C), 0.010, 'painted', np.array(T), 2, skip=(4,))]
    if gold:
        g.append(kit.blocks(np.array(gold), 0.0, 'gloss', coat(GOLD, 'gloss'), skip=(3,)))
    return join(g)


def bookcase(w=2.0, h=3.0, d=0.5, seed=0, both=False, color=WOODY, rows=None, top=True):
    """書櫃：朝 -y，底部中間在原點。`both`：兩面都有書（會轉的那種）"""
    c = coat(color, 'wood')
    n = rows or max(2, int(round((h - 0.3) / 0.78)))
    dz = (h - 0.32) / n
    y0, y1 = (-d / 2, d / 2)
    g = [box((-w / 2, y0, 0), (-w / 2 + 0.08, y1, h), 'wood', c, 0.012, grain=2), box((w / 2 - 0.08, y0, 0), (w / 2, y1, h), 'wood', c, 0.012, grain=2), box((-w / 2, y0, 0), (w / 2, y1, 0.16), 'wood', c * 0.9, 0.012), box((-w / 2, y0, h - 0.10), (w / 2, y1, h), 'wood', c, 0.012)]
    mid = 0.0 if both else y1 - 0.04
    g.append(box((-w / 2 + 0.05, mid - 0.02, 0.1), (w / 2 - 0.05, mid + 0.02, h - 0.05), 'wood', c * 0.62, 0.0))
    for i in range(n):
        z = 0.16 + i * dz
        if i:
            g.append(box((-w / 2 + 0.07, y0 + 0.01, z - 0.05), (w / 2 - 0.07, y1 - (0.01 if both else 0), z), 'wood', c * 1.05, 0.008))
        deep = (d / 2 if both else d) - 0.06
        for s in ((1, -1) if both else (1,)):
            r = book_row(w - 0.20, dz - 0.12, deep, seed * 31 + i * 7 + (s < 0) * 100)
            r.move(-w / 2 + 0.10, -(d / 2) + deep / 2 + 0.02 if both else y0 + deep / 2 + 0.02, z)
            g.append(r if s > 0 else r.turn(np.pi))
    if top:
        g.append(kit.plate(Polygon([(-w / 2 - 0.08, 0), (w / 2 + 0.08, 0), (w / 2 + 0.08, 0.10), (w * 0.2, 0.16), (0, 0.42), (-w * 0.2, 0.16), (-w / 2 - 0.08, 0.10)]), y0 - 0.05, y1 + (0.05 if both else 0), 'wood', c * 1.1, 30).move(0, 0, h))
    return join(g).on_vertices()


def page_height(x, half, rise=0.16, dip=0.0):
    """攤開的書頁的剖面：中間凹下去、兩邊鼓起來。x 是離書脊多遠"""
    k = np.clip(np.abs(np.asarray(x, float)) / half, 0, 1)
    return dip + rise * np.sin(np.pi * np.clip(k, 0, 1) ** 0.62) * (1 - 0.30 * k) + rise * 0.25 * k


def open_book(w=2.4, l=2.0, seed=0, rise=0.16, wing=0.0, color='#7a2f3c', thick=0.10, glow=0.0, curl=1.6):
    """攤開的書：書脊沿著 y，原點在書脊中間、書頁的最低點。`wing`：兩邊往上翹幾公尺（飛起來的書）"""
    half = w / 2
    lift = lambda x: wing * (np.abs(x) / half) ** curl
    g = []
    xs = np.concatenate([-np.linspace(half, 0, 15), np.linspace(0, half, 15)[1:]])
    ys = np.linspace(-l / 2, l / 2, 9)
    zf = lambda x: page_height(x, half, rise) + lift(x)
    q = np.array([[(x, y, zf(x)) for x in xs] for y in ys])
    top = surface(q, 'painted', tint=coat('#f4e8cc') * (1 + glow))
    if top.n[:, 2].mean() < 0:
        top.f, top.n = top.f[:, ::-1], -top.n
    fold = 1 - 0.45 * np.exp(-(top.p[:, 0] / 0.07) ** 2)
    top.tint = top.tint * fold[:, None]
    g.append(top)
    for s in (-1, 1):                 # 書頁疊起來的側面
        e = np.array([[(x, s * l / 2, zf(x) - k * (zf(x) - lift(x) + thick * 0.55)) for x in xs] for k in (0, 1)])
        f = surface(e, 'painted', tint=coat('#d8c79c'))
        if (f.n[:, 1] * s).mean() < 0:
            f.f, f.n = f.f[:, ::-1], -f.n
        g.append(f)
        e = np.array([[(s * half, y, zf(half) - k * (zf(half) - lift(half) + thick * 0.55)) for y in ys] for k in (0, 1)])
        f = surface(e, 'painted', tint=coat('#d8c79c'))
        if (f.n[:, 0] * s).mean() < 0:
            f.f, f.n = f.f[:, ::-1], -f.n
        g.append(f)
    # 封面：比書頁大一圈，跟著翹
    o = 0.09
    xs2 = np.linspace(-half - o, half + o, 17)
    for z, up in ((-thick * 0.55, 1), (-thick, -1)):
        q = np.array([[(x, y, lift(x) + z) for x in xs2] for y in np.linspace(-l / 2 - o, l / 2 + o, 5)])
        f = surface(q, 'cloth', tint=coat(color, 'cloth'))
        if f.n[:, 2].mean() * up < 0:
            f.f, f.n = f.f[:, ::-1], -f.n
        g.append(f)
    edge = np.array([(x, -l / 2 - o, lift(x) - thick * 0.78) for x in xs2] + [(x, l / 2 + o, lift(x) - thick * 0.78) for x in xs2[::-1]])
    g.append(tube(np.vstack([edge, edge[:1]]), thick * 0.24, 6, 'cloth', coat(color, 'cloth'), caps=None))
    # 一行一行的字
    rng = np.random.default_rng(seed)
    ink = []
    for s in (-1, 1):
        for k, y in enumerate(np.arange(l / 2 - 0.26, -l / 2 + 0.20, -0.115)):
            a, b = 0.16 * half + 0.05, half * (0.90 if (k % 6) != 5 else rng.uniform(0.35, 0.75))
            if k == 0:
                a, b = half * 0.34, half * 0.72
            x = np.linspace(a, b, 7) * (1 if s > 0 else -1)
            h = 0.030 if k == 0 else 0.017
            q = np.array([[(v, y + e, zf(v) + 0.004) for v in x] for e in (-h, h)])
            f = surface(q, 'painted', tint=coat('#8a4a3a' if k == 0 else '#8f8068'))
            if f.n[:, 2].mean() < 0:
                f.f, f.n = f.f[:, ::-1], -f.n
            f.film[:] = 1
            ink.append(f)
    return join([*g, *ink]).on_vertices()


def armor(h=2.3, seed=0, axe=True, tint='#aab0c2'):
    """盔甲騎士，手裡拿著長斧。朝 -y"""
    c = coat(tint, 'gloss')
    s = h / 2.3
    M = lambda rows, n=14, at=(0, 0, 0), k=c: lathe(rows, n, 'gloss', k, 35).move(*at)
    g = [box((-0.42, -0.34, 0), (0.42, 0.34, 0.16), 'stone', stony(DARK), 0.03)]
    for x in (-0.15, 0.15):
        g += [M([(0.085, 0.24), (0.095, 0.55), (0.075, 0.66), (0.10, 0.74), (0.12, 1.10), (0.10, 1.18)], 12, (x, 0, 0)), M([(0, 0.62), (0.10, 0.66), (0.105, 0.72), (0, 0.78)], 10, (x, -0.03, 0), c * 1.1), box((x - 0.075, -0.24, 0.16), (x + 0.075, 0.10, 0.27), 'gloss', c * 0.95, 0.03)]
    g += [M([(0.26, 1.08), (0.24, 1.20), (0.20, 1.26), (0.27, 1.48), (0.30, 1.66), (0.22, 1.78), (0.10, 1.82)], 18), M([(0.29, 1.04), (0.23, 1.22)], 14)]
    for x in (-1, 1):
        g.append(kit.mesh(*_ball((x * 0.33, 0, 1.68), 0.145, 1), 'gloss', 50, c * 1.1))
    hand = V(0.44, -0.30, 1.22)
    g += [tube(np.array([V(0.34, 0, 1.64), V(0.47, -0.05, 1.38), hand]), np.array([0.085, 0.080, 0.065]), 9, 'gloss', c, caps='gloss'), tube(np.array([V(-0.34, 0, 1.64), V(-0.45, -0.04, 1.36), V(-0.36, -0.20, 1.12)]), np.array([0.085, 0.080, 0.065]), 9, 'gloss', c, caps='gloss'), kit.mesh(*_ball(hand, 0.085, 1), 'gloss', 50, c), kit.mesh(*_ball((-0.36, -0.22, 1.10), 0.085, 1), 'gloss', 50, c)]
    # 頭盔：面罩有一條縫，上面一撮紅色羽毛
    g += [M([(0.13, 1.80), (0.165, 1.90), (0.17, 2.04), (0.12, 2.18), (0.0, 2.23)], 16), kit.plate(rect(-0.115, 1.985, 0.115, 2.015), -0.176, -0.15, 'gloss', coat('#120f1c', 'gloss'))]
    g += [orb((x, -0.166, 2.0), 0.018, hexa('#ff5a3a') * 2.0, 'glow', 0) for x in (-0.055, 0.055)]
    g.append(tube(spline(np.array([(0, 0.02, 2.20), (0, 0.10, 2.40), (0, 0.30, 2.36), (0, 0.40, 2.12)]), 9), np.array([0.03, 0.055, 0.07, 0.08, 0.08, 0.07, 0.055, 0.04, 0.015]), 7, 'cloth', coat('#b32338', 'cloth'), caps='cloth'))
    if axe:
        g.append(halberd(2.5).move(hand[0], hand[1], 0.16))
    return join(g).scale(s).on_vertices()


def halberd(l=2.5, blade=0.42):
    """長斧：站著，斧刃朝 -x"""
    g = [tube(np.array([Z * 0.0, Z * l]), 0.026, 7, 'wood', coat('#6b4630', 'wood'), caps='wood'), lathe([(0.03, l - 0.02), (0.045, l + 0.03), (0, l + 0.34)], 6, 'gloss', coat('#c6ccd8', 'gloss'))]
    q = np.linspace(-1.0, 1.0, 13)
    out = [(-blade * (1 - 0.32 * a * a), l - 0.34 + a * blade * 0.92) for a in q]
    s = Polygon([(-0.02, l - 0.46), *out, (-0.02, l - 0.22)])
    g.append(kit.plate(s, -0.014, 0.014, 'gloss', coat('#c6ccd8', 'gloss'), 30))
    g.append(kit.plate(Polygon([(0.02, l - 0.42), (0.02, l - 0.26), (0.24, l - 0.38)]), -0.012, 0.012, 'gloss', coat('#c6ccd8', 'gloss'), 30))
    return join(g).on_vertices()


def big_axe(l=3.0, blade=1.0):
    """吊著擺的大斧頭：軸在原點，往下垂；斧刃在最下面，兩面都是弧形"""
    g = [tube(np.array([Z * 0.0, -Z * (l - blade * 0.35)]), 0.045, 8, 'wood', coat('#6b4630', 'wood'), caps='wood')]
    a = np.linspace(-0.95, 0.95, 21)
    low = [(blade * 0.92 * np.sin(q), -l + blade * (1 - np.cos(q)) * 0.75) for q in a]
    s = Polygon([*low, (0.16, -l + blade * 0.80), (0.10, -l + blade * 1.02), (-0.10, -l + blade * 1.02), (-0.16, -l + blade * 0.80)])
    g.append(kit.plate(s, -0.035, 0.035, 'gloss', coat('#b9c1d0', 'gloss'), 30))
    edge = np.array([(x, 0, z) for x, z in low])
    g.append(tube(edge, 0.036, 6, 'gloss', coat('#e6ecf4', 'gloss'), squash=1.0, caps='gloss'))
    g.append(kit.mesh(*_ball((0, 0, 0), 0.09, 1), 'gloss', 50, coat(GOLD, 'gloss')))
    return join(g).on_vertices()


def portrait(w=1.1, h=1.45, kind=0):
    """金框的畫像：朝 -y，中心在原點。0 貴婦、1 骷髏、2 黑貓、3 伯爵、4 城堡"""
    g = [kit.plate(rect(-w / 2, -h / 2, w / 2, h / 2).difference(rect(-w / 2 + 0.11, -h / 2 + 0.11, w / 2 - 0.11, h / 2 - 0.11)), -0.07, 0.03, 'gloss', coat(GOLD, 'gloss'), 30),
         kit.plate(rect(-w / 2 + 0.05, -h / 2 + 0.05, w / 2 - 0.05, h / 2 - 0.05), -0.02, 0.02, 'painted', coat(('#3a4a3c', '#4a2f3c', '#3b3f66', '#5a3a2c', '#34406a')[kind % 5]))]
    for x in (-1, 1):
        for z in (-1, 1):
            g.append(kit.mesh(*_ball((x * (w / 2 - 0.05), -0.07, z * (h / 2 - 0.05)), 0.075, 1), 'gloss', 50, coat(GOLD, 'gloss')))
    P = lambda s, col, d=0.0: g.append(kit.plate(s, -0.030 - d, -0.018, 'painted', coat(col), 30))
    if kind in (0, 3):
        P(Polygon([(-0.36, -h / 2 + 0.12), (0.36, -h / 2 + 0.12), (0.22, -0.10), (-0.22, -0.10)]).buffer(0.03), ('#8c3550', 0, 0, '#232038')[kind])
        P(sized(Point(0, 0.14).buffer(0.2), 0.85, 1.1), '#e8c9a8', 0.004)
        if kind == 0:
            P(sized(Point(0, 0.27).buffer(0.24), 1.05, 0.72).difference(sized(Point(0, 0.10).buffer(0.17), 1.0, 1.1)), '#7b3b22', 0.008)
        else:
            P(Polygon([(-0.18, 0.24), (0.18, 0.24), (0.16, 0.40), (-0.16, 0.40)]), '#1c1826', 0.008)
            P(Polygon([(-0.10, 0.03), (0.10, 0.03), (0.0, 0.07)]).buffer(0.01), '#2a1d1a', 0.008)
        for x in (-0.07, 0.07):
            P(Point(x, 0.16).buffer(0.026), '#fffbe8', 0.010), P(Point(x + 0.008, 0.155).buffer(0.013), '#1a1420', 0.013)
    elif kind == 1:
        P(sized(Point(0, 0.10).buffer(0.26), 1.0, 1.0).union(rect(-0.13, -0.28, 0.13, 0.0)), '#efe6cf', 0.004)
        for x in (-0.10, 0.10):
            P(Point(x, 0.08).buffer(0.066), '#1a1420', 0.008)
        P(Polygon([(-0.03, -0.07), (0.03, -0.07), (0, 0.0)]), '#1a1420', 0.008)
        for x in (-0.07, 0.0, 0.07):
            P(rect(x - 0.006, -0.27, x + 0.006, -0.15), '#1a1420', 0.008)
    elif kind == 2:
        P(shapely.unary_union([Point(0, 0.12).buffer(0.21), Polygon([(-0.20, 0.18), (-0.18, 0.43), (-0.03, 0.30)]), Polygon([(0.20, 0.18), (0.18, 0.43), (0.03, 0.30)]), sized(Point(0, -0.34).buffer(0.30), 1.0, 1.0).intersection(rect(-1, -h / 2 + 0.12, 1, 1))]), '#15121d', 0.004)
        for x in (-0.085, 0.085):
            P(sized(Point(x, 0.14).buffer(0.045), 1.0, 1.25), '#ffd84a', 0.008), P(sized(Point(x, 0.14).buffer(0.02), 0.5, 1.8), '#15121d', 0.011)
    else:
        P(Point(0.18, 0.34).buffer(0.13), '#f7eec0', 0.004)
        P(shapely.unary_union([rect(-0.30, -0.42, 0.24, -0.08), rect(-0.34, -0.42, -0.18, 0.10), rect(0.10, -0.42, 0.26, 0.20), Polygon([(-0.38, 0.10), (-0.14, 0.10), (-0.26, 0.34)]), Polygon([(0.06, 0.20), (0.30, 0.20), (0.18, 0.46)])]), '#171326', 0.008)
        for x, z in ((-0.26, 0.0), (0.18, 0.08), (0.0, -0.2)):
            P(rect(x - 0.025, z - 0.04, x + 0.025, z + 0.04), '#ffc45a', 0.012)
    return join(g).on_vertices()


def chandelier(r=0.8, n=8, chain=2.0):
    """吊燈：一圈鐵環、蠟燭、鏈子。掛點在原點，往下垂"""
    c = hexa(IRON) * 1.5
    t = np.arange(33) * 2 * np.pi / 32
    ring = np.column_stack([r * np.cos(t), r * np.sin(t), np.full(33, -chain)])
    g = [tube(ring, 0.035, 7, 'metal', c, caps=None), lathe([(0, -chain - 0.24), (0.10, -chain - 0.14), (0.05, -chain - 0.04), (0.05, -chain + 0.40), (0, -chain + 0.45)], 10, 'metal', c)]
    for k in range(4):
        a = k * np.pi / 2
        d = V(np.cos(a), np.sin(a), 0)
        g += [tube(np.array([d * r - Z * chain, -Z * (chain + 0.06)]), 0.022, 5, 'metal', c, caps=None), tube(np.array([d * r - Z * chain, -Z * (chain - 0.62)]), 0.012, 4, 'metal', c, caps=None)]
    g.append(tube(np.array([-Z * (chain - 0.4), Z * 0.0]), 0.018, 5, 'metal', c, caps=None))
    for k in range(n):
        a = k * 2 * np.pi / n
        o = V(r * np.cos(a), r * np.sin(a), -chain + 0.03)
        g += [lathe([(0, 0), (0.075, 0.01), (0.085, 0.045), (0, 0.045)], 9, 'metal', c).move(*o), candle(0.20 + 0.05 * (k % 3), 0.036, k).move(*(o + Z * 0.04))]
    return join(g).on_vertices()


def candelabra(h=1.7, seed=0):
    """站在地上的燭台，五根蠟燭"""
    c = coat(GOLD, 'gloss')
    g = [lathe([(0, 0), (0.24, 0), (0.22, 0.05), (0.08, 0.12), (0.04, 0.24), (0.055, 0.5), (0.03, 0.62), (0.045, h * 0.62), (0.028, h * 0.72), (0.03, h)], 12, 'gloss', c)]
    for e in (-1, 1):
        for k, (r, z) in enumerate(((0.34, 0.92), (0.18, 0.98))):
            t = np.linspace(0, np.pi / 2, 8)
            q = np.column_stack([e * r * np.sin(t), np.zeros(8), h * 0.74 + (h * z - h * 0.74) * (1 - np.cos(t))])
            g += [tube(q, 0.018, 6, 'gloss', c, caps=None), candle(0.20, 0.032, seed + k + e + 1).move(e * r, 0, h * z + 0.03), lathe([(0, 0), (0.055, 0.01), (0.06, 0.035), (0, 0.035)], 8, 'gloss', c).move(e * r, 0, h * z)]
    g += [candle(0.24, 0.036, seed + 9).move(0, 0, h + 0.03), lathe([(0, 0), (0.06, 0.01), (0.065, 0.04), (0, 0.04)], 8, 'gloss', c).move(0, 0, h)]
    return join(g).on_vertices()


def bat(s=1.0, flap=0.35, seed=0):
    """蝙蝠：朝 -y"""
    c = coat('#2c2440', 'gloss')
    g = [sized_ball((0, 0, 0), (0.12, 0.20, 0.13), c), sized_ball((0, -0.18, 0.07), (0.10, 0.10, 0.10), c)]
    g += [lathe([(0.035, 0), (0.0, 0.13)], 5, 'gloss', c).move(x, -0.16, 0.13) for x in (-0.055, 0.055)]
    g += [orb((x, -0.27, 0.09), 0.018, hexa('#ffd84a') * 1.8, 'glow', 0) for x in (-0.035, 0.035)]
    for e in (-1, 1):
        lead = [(0.08, -0.05), (0.42, -0.16), (0.86, 0.02)]
        trail = [(0.86, 0.02), (0.70, 0.18), (0.58, 0.14), (0.44, 0.28), (0.32, 0.18), (0.10, 0.24)]
        pts = np.array(lead + trail[1:])
        p3 = np.column_stack([e * pts[:, 0], pts[:, 1], flap * np.sin(np.clip(pts[:, 0] / 0.86, 0, 1) * 2.2) * 0.75])
        f = np.array([[0, i, i + 1] for i in range(1, len(pts) - 1)])
        w = mesh(p3, f if e > 0 else f[:, ::-1], 'cloth', 80, coat('#3b2f55', 'cloth'))
        b = w.copy()
        b.f, b.n = b.f[:, ::-1], -b.n
        g += [w, b.move(0, 0, -0.006)]
    return join(g).scale(s).on_vertices()


def web(r=1.6, spokes=9, rings=6, seed=0, part=1.0):
    """蜘蛛網：在 x-z 平面上，中心在原點。`part`：一整圈的幾成（掛在角落）"""
    rng = np.random.default_rng(seed)
    a = np.linspace(0, 2 * np.pi * part, spokes + (0 if part >= 1 else 1), endpoint=part < 1) + rng.normal(0, 0.05, spokes + (0 if part >= 1 else 1))
    l = r * rng.uniform(0.85, 1.1, len(a))
    d = np.column_stack([np.cos(a), np.zeros(len(a)), np.sin(a)])
    c = coat('#cfd3e6', 'gloss') * 0.9
    g = [tube(np.array([d[i] * 0.02, d[i] * l[i]]), 0.006, 3, 'gloss', c, caps=None) for i in range(len(a))]
    for k in range(1, rings + 1):
        q = [d[i] * l[i] * (k / (rings + 0.6)) ** 0.9 for i in range(len(a))]
        if part >= 1:
            q.append(q[0])
        line = []
        for u, v in zip(q[:-1], q[1:]):
            line += [u, (u + v) / 2 * 0.90]
        g.append(tube(np.array([*line, q[-1]]), 0.0045, 3, 'gloss', c, caps=None))
    return join(g).on_vertices()


def raven(s=0.5, seed=0):
    """烏鴉：站著，朝 -y"""
    c = coat('#262338', 'gloss')
    g = [sized_ball((0, 0.05, 0.42), (0.20, 0.34, 0.24), c), sized_ball((0, -0.26, 0.70), (0.145, 0.16, 0.145), c), lathe([(0.06, 0), (0.0, 0.26)], 6, 'gloss', coat('#5a5468', 'gloss')).turn(np.pi / 2 + 0.15, 0).move(0, -0.38, 0.69), kit.plate(Polygon([(-0.10, 0), (0.10, 0), (0.16, 0.46), (-0.16, 0.46)]), -0.02, 0.02, 'gloss', c, 30).turn(-np.pi / 2 - 0.3, 0).move(0, 0.30, 0.40)]
    g += [orb((x, -0.34, 0.75), 0.026, hexa('#ffd84a') * 1.4, 'glow', 0) for x in (-0.09, 0.09)]
    g += [tube(np.array([(x, 0.0, 0.24), (x, -0.02, 0.0), (x, -0.12, 0.01)]), 0.018, 4, 'gloss', coat('#5a5468', 'gloss'), caps=None) for x in (-0.07, 0.07)]
    return join(g).scale(s).on_vertices()


# ── 管風琴 ──
def pipe(h=4.0, r=0.24, color=GOLD, mouth=0.55):
    """一根音管：下面收成尖的腳、中間有吹口（黑黑的，開口朝 -y）、上面開口"""
    c = coat(color, 'gloss')
    g = [lathe([(r * 0.30, 0), (r * 0.42, 0.05), (r, mouth * 0.62), (r, h), (r * 1.05, h + 0.02), (r * 1.05, h + 0.09), (r * 0.90, h + 0.09), (r * 0.90, h - 0.5), (0, h - 0.5)], 18, 'gloss', c, 40)]
    a = np.linspace(-0.62, 0.62, 9) - np.pi / 2
    zs = (mouth * 0.70, mouth * 1.12)
    q = np.array([[(r * 1.012 * np.cos(t), r * 1.012 * np.sin(t), z + (0.16 * r / 0.24 * (1 - (abs(t + np.pi / 2) / 0.62) ** 2) if k else 0.0)) for t in a] for k, z in enumerate(zs)])
    s = surface(q, 'gloss', tint=coat('#14101c', 'gloss'))
    if s.n[:, 1].mean() > 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    g.append(s)
    g.append(tube(np.vstack([q[0], q[1][::-1], q[0][:1]]), 0.018, 5, 'gloss', c * 1.15, caps=None))
    return join(g).on_vertices()


def organ_case(w=9.4):
    """管風琴的木頭外殼：兩邊的塔、中間的拱、雕花和小燭台。正面朝 -y，底部中間在原點；中間 7 根會吹球的大管子另外放"""
    c, d = coat(WOODY, 'wood'), coat('#54301f', 'wood')
    gold = coat(GOLD, 'gloss')
    g = [box((-w / 2, 0.55, 0), (w / 2, 1.9, 1.05), 'wood', d, 0.03), box((-w / 2 - 0.1, 0.45, 1.02), (w / 2 + 0.1, 1.95, 1.16), 'wood', c, 0.03)]
    for s in (-1, 1):
        x = s * (w / 2 - 0.55)
        g += [box((x - 0.62, 0.35, 0), (x + 0.62, 1.95, 2.3), 'wood', c, 0.03), box((x - 0.70, 0.27, 2.26), (x + 0.70, 2.0, 2.44), 'wood', c * 1.15, 0.03)]
        for k, (e, h) in enumerate(((-0.40, 2.5), (0.0, 3.3), (0.40, 2.5))):
            g.append(pipe(h, 0.155, '#d8dbe6', 0.4).move(x + e, 0.72 - 0.16 * (k == 1), 2.44))
        g += [lathe([(0, 0), (0.16, 0.0), (0.20, 0.10), (0.06, 0.24), (0.12, 0.36), (0.0, 0.62)], 10, 'gloss', gold).move(x, 0.5, 6.02), box((x - 0.60, 0.40, 5.80), (x + 0.60, 1.5, 6.04), 'wood', c * 1.1, 0.03)]
        for e in (-0.58, 0.58):
            g.append(box((x + e - 0.05, 0.42, 2.4), (x + e + 0.05, 0.56, 5.85), 'wood', c, 0.015, grain=2))
        # 樂譜架一樣的雕花
        t = np.linspace(0, 2.4 * np.pi, 24)
        q = 0.24 * (1 - t / t[-1] * 0.75)
        g += [tube(np.column_stack([x + e * (0.24 - q * np.cos(t)), np.full(24, 0.33), 1.45 + q * np.sin(t)]), 0.026, 6, 'gloss', gold, caps='gloss') for e in (-1, 1)]
    back = Polygon([(-w / 2 + 1.1, 1.1), (w / 2 - 1.1, 1.1), (w / 2 - 1.1, 5.2), (0, 7.4), (-w / 2 + 1.1, 5.2)])
    g.append(kit.plate(back, 1.55, 1.75, 'wood', d, 30))
    top = np.array([(-w / 2 + 1.1, 1.5, 5.2), (0, 1.5, 7.4), (w / 2 - 1.1, 1.5, 5.2)])
    g += [tube(np.array(top[i:i + 2]), 0.11, 7, 'wood', c * 1.2, caps='wood') for i in (0, 1)]
    g.append(skull(0.42, GREENISH * 1.2).move(0, 1.45, 7.25))
    return join(g).on_vertices()


def white_key(w, l, h=0.16):
    return box((-w / 2 + 0.012, 0, -h), (w / 2 - 0.012, l, 0.0), 'gloss', coat('#f3ecd8', 'gloss'), 0.02, grain=1)


def black_key(w, l, h=0.24):
    return box((-w / 2, 0, -0.02), (w / 2, l, h), 'gloss', coat('#211c2e', 'gloss'), 0.035, grain=1)


def pew(w=2.4, seed=0):
    """教堂的長椅：朝 +y 坐"""
    c = coat(WOODY, 'wood')
    g = [box((-w / 2, -0.22, 0.42), (w / 2, 0.24, 0.48), 'wood', c, 0.012), box((-w / 2, -0.28, 0.40), (w / 2, -0.21, 1.02), 'wood', c * 0.92, 0.012)]
    for s in (-1, 1):
        q = Polygon([(-0.30, 0), (0.28, 0), (0.28, 0.56), (0.10, 0.66), (-0.14, 0.74), (-0.18, 1.14), (-0.32, 1.14)])
        g.append(kit.plate(q, -0.035, 0.035, 'wood', c * 1.1, 30).turn(np.pi / 2).move(s * w / 2, 0, 0))
    return join(g).on_vertices()


# ── 女巫的院子 ──
def cauldron(R=3.0, h=2.4, brew=1.75):
    """大鍋：外面是黑鐵，邊緣捲一圈，兩個圓環把手，三隻腳。原點在地上、鍋子的軸上；`R`：鍋口裡面的半徑"""
    c = coat('#4a4760', 'gloss')
    k = (h - 0.35) / 2.85
    out = [(0.0, 0.32), (R * 0.45, 0.34), (R * 0.80, 0.32 + 0.32 * k), (R * 1.02, 0.32 + 0.80 * k), (R * 1.10, 0.32 + 1.35 * k), (R * 1.08, 0.32 + 1.90 * k), (R * 1.03, h - 0.24), (R * 1.05, h - 0.16), (R * 1.13, h - 0.11), (R * 1.15, h - 0.04), (R * 1.11, h), (R * 1.04, h + 0.01), (R * 1.0, h - 0.03)]
    q = spline(np.array([(r, 0, z) for r, z in out[:7]]), 22)
    prof = [(p[0], p[2]) for p in q] + out[7:]
    belly = 0.32 + 1.45 * k
    g = [lathe(prof, 64, 'gloss', c, 35)]
    inner = lathe([(R, h - 0.03), (R * 0.985, h - 0.3), (R * 0.99, brew - 0.35)], 64, 'gloss', coat('#3b3850', 'gloss'), 60, up=None)
    if (inner.n[:, :2] * inner.p[:, :2]).sum(1).mean() > 0:
        inner.f, inner.n = inner.f[:, ::-1], -inner.n
    g.append(inner)
    for k in range(3):
        a = k * 2 * np.pi / 3 + 0.5
        d = V(np.cos(a), np.sin(a), 0)
        g.append(tube(spline(np.array([d * R * 0.62 + Z * 0.62, d * R * 0.86 + Z * 0.36, d * R * 0.92 - Z * 0.02]), 7), np.array([0.34, 0.31, 0.27, 0.24, 0.22, 0.24, 0.30]), 10, 'gloss', c, caps='gloss'))
    for s in (-1, 1):
        t = np.linspace(0, 2 * np.pi, 21)
        o = V(s * R * 1.10, 0, h - 0.42)
        g += [tube(o + np.column_stack([s * (0.16 + 0.10 * np.sin(t)), 0.40 * np.cos(t), -0.30 + 0.40 * np.sin(t)]), 0.075, 8, 'gloss', coat('#6a6780', 'gloss'), caps=None), box(o - V(0.12, 0.16, 0.12), o + V(0.12, 0.16, 0.14), 'gloss', c, 0.03)]
    rivets = [V(R * 1.092 * np.cos(a), R * 1.092 * np.sin(a), belly) for a in np.arange(28) * 2 * np.pi / 28]
    g += [sized_ball(p, 0.055, coat('#8c89a4', 'gloss'), level=0) for p in rivets]
    band = np.array([(R * 1.085 * np.cos(a), R * 1.085 * np.sin(a), belly) for a in np.linspace(0, 2 * np.pi, 65)])
    g.append(tube(band, 0.05, 6, 'gloss', coat('#5b5874', 'gloss'), caps=None))
    # 流下來的湯
    rng = np.random.default_rng(4)
    for k in range(9):
        a, l = k * 0.70 + rng.uniform(-0.2, 0.2), rng.uniform(0.35, 1.0)
        zs = np.r_[h + 0.02, h + 0.02, h - 0.05, np.linspace(h - 0.16, h - 0.16 - l, 6)]
        side = [(r, z) for r, z in prof if z < h - 0.13 and z > 0.5]
        rr = np.interp(zs, [z for _, z in side], [r for r, _ in side]) + 0.02
        rr[:4] = R * 1.02, R * 1.09, R * 1.150, R * 1.12
        wide = np.r_[0.03, 0.09, 0.105, np.linspace(0.085, 0.05, 4), 0.085, 0.03]
        q = spline(np.column_stack([rr, zs, wide]), 20)
        g.append(tube(np.column_stack([q[:, 0] * np.cos(a), q[:, 0] * np.sin(a), q[:, 1]]), q[:, 2], 9, 'glow', hexa(SLIME) * 0.26, caps='glow', squash=0.62))
    return join(g).on_vertices()


def campfire(r=2.2, seed=0):
    """鍋子底下的柴火：交叉的木頭、火焰、火星"""
    rng = np.random.default_rng(seed)
    g = []
    for k in range(11):
        a = k * 2 * np.pi / 11 + rng.uniform(-0.1, 0.1)
        d = V(np.cos(a), np.sin(a), 0)
        g.append(tube(np.array([d * r * 1.12 + Z * 0.14, d * r * 0.62 + Z * 0.30, d * r * 0.15 + Z * 0.42]), np.array([0.15, 0.15, 0.13]) * rng.uniform(0.8, 1.15), 8, 'bark', hexa('#6b4a34') * 2.0, caps='rings'))
    for k in range(20):
        a, q = rng.uniform(0, 6.28), r * np.sqrt(rng.uniform(0.02, 1)) * 0.95
        h = rng.uniform(0.35, 0.85) * (1.15 - 0.5 * q / r)
        t = np.linspace(0, 1, 7)
        w = 0.17 * np.sin(np.pi * np.clip(t * 0.86 + 0.14, 0, 1)) ** 0.8 * (1 - 0.35 * t)
        w[-1] = 0.0
        lean = rng.uniform(-0.12, 0.12, 2)
        f = tube(np.column_stack([q * np.cos(a) + lean[0] * t ** 2, q * np.sin(a) + lean[1] * t ** 2, 0.18 + h * t]), w, 6, 'glow', 1.0, caps=None)
        z = np.clip((f.p[:, 2] - 0.18) / h, 0, 1)[:, None]
        f.tint = (hexa('#ffd257') * (1 - z) + hexa('#ff5a1f') * z) * 2.3
        g.append(f)
    return join(g).on_vertices()


def broom(l=3.0, wide=0.0, seed=0):
    """掃把：桿子沿著 y，頭在 -y。`wide`：鬃毛攤平成多寬的平台（可以載球）"""
    rng = np.random.default_rng(seed)
    g = [tube(spline(np.array([(0, l * 0.62, 0.05), (0.03, l * 0.25, 0.0), (0, -l * 0.10, 0.03)]), 12), np.linspace(0.045, 0.058, 12), 8, 'wood', coat('#8a5a38', 'wood'), caps='wood')]
    y0, y1 = -l * 0.08, -l * 0.62
    w = wide or 0.34
    n = int(60 + 70 * (wide > 0))
    for k in range(n):
        u = rng.uniform(-1, 1)
        v = rng.uniform(-1, 1) * np.sqrt(max(0.0, 1 - u * u)) if not wide else rng.uniform(-1, 0.4)
        t = np.linspace(0, 1, 5)
        spread = smooth(0, 0.65, t)
        e = rng.uniform(0.92, 1.05)
        x = u * (0.07 + (w / 2 - 0.07) * spread)
        z = v * (0.06 + ((0.07 if wide else w / 2) - 0.06) * spread) - (0.02 if wide else 0)
        g.append(tube(np.column_stack([x, y0 + (y1 - y0) * t * e, z + 0.02]), np.linspace(0.018, 0.012, 5), 4, 'wood', coat('#d9b25c', 'wood') * rng.uniform(0.75, 1.2), caps=None))
    for y in (y0 - 0.03, y0 - 0.16):
        k = 0.075 + 0.05 * (y0 - y)
        t = np.arange(17) * 2 * np.pi / 16
        g.append(tube(np.column_stack([k * 1.15 * np.cos(t), np.full(17, y), 0.02 + k * np.sin(t)]), 0.024, 5, 'cloth', coat('#a8324a', 'cloth'), caps=None))
    return join(g).on_vertices()


def potion(kind=0, s=1.0, color=SLIME, seed=0):
    """魔藥瓶：0 圓肚、1 三角燒瓶、2 高瘦、3 小罐。裡面的藥水會發光"""
    prof = (((0, 0), (0.30, 0.02), (0.44, 0.24), (0.42, 0.52), (0.20, 0.76), (0.13, 0.86), (0.13, 1.10), (0.17, 1.13), (0.17, 1.18)), ((0, 0), (0.46, 0.02), (0.48, 0.08), (0.16, 0.86), (0.13, 1.18), (0.18, 1.21), (0.18, 1.26)),
            ((0, 0), (0.24, 0.02), (0.26, 0.08), (0.26, 0.92), (0.12, 1.10), (0.12, 1.34), (0.16, 1.37), (0.16, 1.42)), ((0, 0), (0.30, 0.02), (0.34, 0.12), (0.34, 0.44), (0.26, 0.54), (0.26, 0.60), (0.30, 0.63), (0.30, 0.67)))[kind % 4]
    top = prof[-1][1]
    liquid = max(0.40, top * 0.52)
    body = lathe(prof, 22, 'glow', 1.0, 50)
    z = body.p[:, 2]
    body.tint = np.where((z < liquid)[:, None], hexa(color) * (0.55 + 0.75 * (z / liquid))[:, None], hexa('#a9c9d8') * 0.42)
    g = [body, lathe([(0, top - 0.10), (prof[-1][0] * 0.86, top - 0.10), (prof[-1][0] * 0.95, top + 0.14), (0, top + 0.15)], 12, 'wood', coat('#c79a62', 'wood'))]
    q = np.array([[(prof[2][0] * 1.0 * np.sin(a), -prof[2][0] * 1.0 * np.cos(a), z) for a in np.linspace(-0.62, 0.62, 7)] for z in (top * 0.20, top * 0.40)])
    if kind in (0, 2, 3):
        r = np.interp(q[..., 2], [p[1] for p in prof], [p[0] for p in prof]) * 1.015
        q[..., 0], q[..., 1] = r * np.sin(np.linspace(-0.62, 0.62, 7)), -r * np.cos(np.linspace(-0.62, 0.62, 7))
        l = surface(q, 'painted', tint=coat('#e9d9b0'))
        if l.n[:, 1].mean() > 0:
            l.f, l.n = l.f[:, ::-1], -l.n
        l.film[:] = 1
        g.append(l)
    return join(g).scale(s).on_vertices()


def witch_hat(s=1.0, seed=0, band='#8fe84a'):
    """巫師帽：帽尖歪一邊"""
    t = np.arange(26) * 2 * np.pi / 26
    rows = []
    for r, z in ((0.0, 0.03), (0.62, 0.0), (0.98, 0.03), (1.0, 0.06), (0.62, 0.075), (0.47, 0.11)):
        w = 0.05 * np.sin(t * 3 + seed) * (r > 0.8)
        rows.append(np.column_stack([r * np.cos(t), r * np.sin(t), z + w]))
    for k in np.linspace(0.06, 1, 13):
        r = 0.46 * (1 - k) ** 0.92 + 0.015
        bend = 0.42 * k ** 2.4
        rows.append(np.column_stack([bend + r * np.cos(t), r * np.sin(t) + 0.05 * np.sin(k * 9), np.full(26, 0.11 + 1.25 * k - 0.16 * k ** 4 + 0.03 * np.sin(k * 14))]))
    g = [loft(rows, '#4a3a78', 'cloth', 60, (False, True))]
    b = np.array([[(0.475 * (1 - 0.10 * e) * np.cos(a), 0.475 * (1 - 0.10 * e) * np.sin(a), 0.115 + 0.13 * e) for a in np.linspace(0, 2 * np.pi, 27)] for e in (0, 1)])
    f = surface(b * V(1.02, 1.02, 1), 'cloth', tint=coat(band, 'cloth'))
    if (f.n[:, :2] * f.p[:, :2]).sum(1).mean() < 0:
        f.f, f.n = f.f[:, ::-1], -f.n
    g += [f, kit.plate(rect(-0.10, -0.09, 0.10, 0.09).difference(rect(-0.055, -0.045, 0.055, 0.045)), -0.02, 0.02, 'gloss', coat(GOLD, 'gloss')).move(0, -0.485, 0.18)]
    return join(g).scale(s).on_vertices()


def ladle(l=2.6, high=1.5, r=0.42):
    """攪鍋子的大湯勺：軸在原點，木桿斜斜地伸出去，勺子貼著湯面（在 +x 那頭）"""
    c = coat('#a87446', 'wood')
    g = [tube(spline(np.array([(-0.5, 0, high + 0.9), (0.2, 0, high * 0.75), (l * 0.62, 0, 0.42), (l - r, 0, 0.18)]), 14), np.linspace(0.085, 0.075, 14), 9, 'wood', c, caps='wood')]
    g.append(lathe([(0, -0.02), (r * 0.7, 0.02), (r, 0.20), (r * 0.94, 0.30), (r * 0.86, 0.26), (r * 0.6, 0.12), (0, 0.08)], 20, 'wood', c, 40).move(l - r * 0.4, 0, 0.0))
    return join(g).on_vertices()


def bubble(r=0.5, color='#b6ff74'):
    """湯面上鼓起來的泡泡：半球，底在 z=0 下面一點"""
    p, f = kit.ico(3)
    g = kit.Part(p * r, f, p.copy(), p[:, :2], 'glow', 1.0)
    k = np.clip(p[:, 2], 0, 1)
    g.tint = hexa(color) * (0.10 + 0.22 * k)[:, None]
    shine = sized_ball((-0.35 * r, -0.45 * r, 0.76 * r), (0.15 * r, 0.10 * r, 0.10 * r), hexa('#ffffff') * 0.8, 'glow', 1)
    return join([g, shine]).on_vertices()


def grimoire(s=1.0, color='#5b3578'):
    """闔起來的魔法書：封面一隻眼睛"""
    from toys_models import book
    g = book(1.5, 2.0, 0.42, color, '', 3, GOLD)
    eye = [flat_ring(0.34, 0.05, 0.43, GOLD), flat_disc(0.27, 0.428, '#efe6cf', 'gloss'), flat_disc(0.15, 0.434, '#5fbf4a', 'gloss'), flat_disc(0.07, 0.440, '#15121d', 'gloss')]
    return join([g, *eye]).scale(s).on_vertices()


def black_cat(s=0.8, seed=0):
    """坐著的黑貓：朝 -y"""
    def fn(p):
        d = sculpt.ball(p, V(0, 0.10, 0.34), V(0.25, 0.30, 0.34))
        d = sculpt.weld(d, sculpt.ball(p, V(0, -0.06, 0.62), V(0.16, 0.17, 0.24)), 0.16)
        d = sculpt.weld(d, sculpt.ball(p, V(0, -0.14, 0.92), V(0.20, 0.18, 0.17)), 0.07)
        for x in (-1, 1):
            d = sculpt.weld(d, sculpt.limb(p, V(0.125 * x, -0.13, 1.02), V(0.155 * x, -0.13, 1.18), 0.075, 0.012), 0.03)
            d = sculpt.weld(d, sculpt.limb(p, V(0.095 * x, -0.20, 0.50), V(0.10 * x, -0.27, 0.05), 0.065, 0.06), 0.05)
            d = sculpt.weld(d, sculpt.ball(p, V(0.20 * x, 0.02, 0.10), V(0.13, 0.24, 0.12)), 0.08)
        return d
    g = [sculpt.carve(fn, V(-0.5, -0.5, -0.04), V(0.5, 0.55, 1.25), 0.05, 'gloss', coat('#2b2738', 'gloss'))]
    for x in (-0.075, 0.075):
        g += [sized_ball((x, -0.305, 0.95), (0.045, 0.02, 0.042), hexa('#d8ff5a') * 1.3, 'glow', 1), sized_ball((x, -0.322, 0.95), (0.010, 0.012, 0.036), coat('#0c0a12', 'gloss'), level=1)]
    g.append(tube(spline(np.array([(0.10, 0.34, 0.10), (0.36, 0.30, 0.07), (0.44, 0.05, 0.09), (0.34, -0.16, 0.07)]), 12), np.linspace(0.06, 0.04, 12), 7, 'gloss', coat('#2b2738', 'gloss'), caps='gloss'))
    return join(g).scale(s).on_vertices()


def cottage(s=1.0):
    """女巫的小屋：歪歪的、大屋頂、亮亮的窗。正面朝 -y"""
    c = coat(WOODY, 'wood')
    lean = lambda g: g.warp(lambda p: p + np.column_stack([0.10 * p[:, 2] + 0.05 * np.sin(p[:, 2] * 1.2), np.zeros(len(p)), np.zeros(len(p))]))
    g = [kit.box((-1.7, -1.5, 0), (1.7, 1.5, 2.5), 'plaster', coat('#b8a48c', 'plaster'), 0.02)]
    for x in (-1.72, -0.55, 0.62, 1.72):
        g.append(box((x - 0.09, -1.60, 0), (x + 0.09, -1.46, 2.55), 'wood', c, 0.012, grain=2))
    for z in (0.05, 1.25, 2.45):
        g.append(box((-1.8, -1.60, z), (1.8, -1.46, z + 0.17), 'wood', c, 0.012))
    g.append(kit.plate(Polygon([(-1.75, 2.4), (1.75, 2.4), (0.12, 5.1)]), -1.52, 1.52, 'wood', c * 0.8, 30))
    for s_ in (0, 1):
        a, b = (V(-2.35, 0, 2.30), V(0.12, 0, 5.75)) if s_ == 0 else (V(2.35, 0, 2.30), V(0.12, 0, 5.75))
        n = 9
        for i in range(n):
            p, q = a + (b - a) * i / n, a + (b - a) * (i + 1.35) / n
            out = unit(np.cross(b - a, V(0, 1, 0))) * (1 if s_ == 0 else -1)
            out = out if out[2] > 0 else -out
            for j in range(7):
                y0 = -2.0 + j * 0.57 + 0.28 * (i % 2)
                k = np.array([p + V(0, y0 + 0.02, 0), q + V(0, y0 + 0.02, 0), p + V(0, y0 + 0.55, 0), q + V(0, y0 + 0.55, 0)])
                cc = np.array([k[0], k[1], k[2], k[3], k[0] + out * 0.09, k[1] + out * 0.03, k[2] + out * 0.09, k[3] + out * 0.03])
                g.append(kit.blocks(cc[None], 0.012, 'wood', coat('#6b5a8c', 'wood') * (0.85 + 0.1 * ((i * 3 + j * 5) % 4))))
    for x, z in ((-1.13, 1.45), (1.17, 1.45)):
        g.append(window(0.62, 0.95, 1.1, 1, 0.2, '#8a5a3c').move(x, -1.55, z - 0.15))
    g += [kit.plate(pointed(0.78, 1.75), -1.62, -1.52, 'wood', coat('#8c4a3a', 'wood'), 30), orb((0.26, -1.66, 0.85), 0.045, GOLD), kit.box((0.75, 0.2, 3.0), (1.35, 0.8, 5.9), 'stone', stony(STONE), 0.04)]
    return lean(join(g)).scale(s).on_vertices()
