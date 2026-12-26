"""火山島的模型：摩艾石像、六角石柱、岩漿、恐龍的骨頭、間歇泉、考古隊的東西。"""
import numpy as np
import shapely
from shapely.geometry import Point, Polygon

import kit
import pirate_models as pm
import rig
import sculpt as sc
from kit import LAYER, V, beam, box, hexa, join, lathe, mesh, rock, smooth, spline, surface, tube, unit
from sculpt import ball, block, chain, cut, limb, weld

Z = V(0, 0, 1)
STONE = V(1.10, 0.98, 0.86)        # 石像：帶一點暖的灰
BASALT = V(0.44, 0.41, 0.42)       # 冷掉的岩漿：很深的灰
BONE = '#e9dcbb'
LAVA = V(1.0, 0.30, 0.055)         # 烘光時照出來的顏色；畫面上的花紋在 look.ts 的 `lava`


def blend(k, a, b):
    k = np.asarray(k, float).reshape(-1, 1)
    return np.asarray(a, float) * (1 - k) + np.asarray(b, float) * k


# ── 岩漿 ──
def molten(part, hot=0.25, way=None):
    """變成岩漿。`hot`：多燙（每個點可以不一樣）。`way`：往哪個方向流"""
    n = len(part.p)
    part.layer[:] = LAYER['glow']
    part.layer2[:] = LAYER['glow']
    part.mix = np.broadcast_to(np.asarray(hot, float), (n,)).copy()
    part.sway[:] = 1.0
    part.tint = np.broadcast_to(LAVA, (n, 3)).copy()
    part.uv = np.tile(rig.stream(way), (n, 1)) if way is not None and np.ndim(way) == 1 else np.array([rig.stream(q) for q in way]) if way is not None else np.full((n, 2), 0.5)
    return part


def lake(shape, z, grid=0.8, hot=0.12, rim=0.55):
    """岩漿湖：靠岸的地方比較燙"""
    p, f, d = rig.sheet(shape, z, grid)
    g = kit.Part(p, f, np.tile(Z, (len(p), 1)), p[:, :2], 'glow')
    return molten(g, np.clip(hot + rim * smooth(1.0, 0.0, d) + 0.25 * kit.N0(p, 0.22, 2), 0, 1)).on_vertices()


def flow(path, width, hot=0.45, cols=9, lift=0.0, bulge=0.10):
    """沿著一條線流的岩漿：中間鼓起來一點"""
    path = np.asarray(path, float)
    n = len(path)
    way = unit(np.gradient(path, axis=0))
    side = unit(np.cross(way, Z))
    up = unit(np.cross(side, way))
    w = np.broadcast_to(np.asarray(width, float), (n,))
    u = np.linspace(-1, 1, cols)
    g = path[:, None] + side[:, None] * (u[None, :, None] * w[:, None, None] / 2) + up[:, None] * ((bulge * (1 - u**2) + lift)[None, :, None])
    s = surface(g, 'glow')
    if s.n[:, 2].mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    s = molten(s, 0)
    s.uv = np.repeat(np.array([rig.stream(q) for q in way]), cols, 0)
    s.mix = np.clip(np.asarray(hot) + 0.35 * np.tile(np.abs(u) ** 3, n) + 0.30 * kit.N0(s.p, 0.35, 2) + 0.35 * np.repeat(smooth(0.35, 0.8, -way[:, 2]), cols), 0, 1)
    return s.on_vertices()


# ── 六角石柱 ──
def hexes(shape, r=0.55, seed=0, wobble=0.05):
    """把一塊地方鋪滿六角形，回傳每一根的中心"""
    x0, y0, x1, y1 = shape.bounds
    dx, dy = r * np.sqrt(3), r * 1.5
    out = []
    rng = np.random.default_rng(seed)
    for j in range(int((y1 - y0) / dy) + 3):
        for i in range(int((x1 - x0) / dx) + 3):
            q = (x0 - r + i * dx + (dx / 2 if j % 2 else 0), y0 - r + j * dy)
            if shape.contains(Point(q)):
                out.append((q[0] + rng.normal(0, wobble * r), q[1] + rng.normal(0, wobble * r)))
    return np.array(out).reshape(-1, 2)


def columns(at, top, low, r=0.55, seed=0, tint=BASALT, layer='stone', turn=0.0, moss=0.0):
    """一根一根的玄武岩柱。`at`：中心（n, 2）；`top`：每一根頂端多高；`low`：底"""
    at = np.asarray(at, float)
    n = len(at)
    if not n:
        return []
    rng = np.random.default_rng(seed)
    top, low = np.broadcast_to(np.asarray(top, float), (n,)), np.broadcast_to(np.asarray(low, float), (n,))
    a = np.arange(6) / 6 * 2 * np.pi + np.pi / 6 + turn
    R = r * 0.985
    P, F, C = [], [], []
    for i in range(n):
        k = len(P) * 25
        ring = np.column_stack([np.cos(a), np.sin(a)]) * (1 + rng.normal(0, 0.03, 6))[:, None]
        tilt = rng.normal(0, 0.012, 2)
        z = lambda q: top[i] + (q @ tilt)
        v = [np.column_stack([ring * R, np.full(6, low[i] - top[i])]), np.column_stack([ring * R, np.full(6, -0.055)]), np.column_stack([ring * R * 0.90, np.zeros(6)])]
        v = np.concatenate([*v, np.column_stack([ring * R * 0.45, np.full(6, -0.012 + rng.normal(0, 0.008))]), [(0, 0, -0.015)]])
        v[:, 2] += top[i] + np.where(np.arange(25) >= 6, v[:, :2] @ tilt, 0)
        v[:, :2] += at[i]
        P.append(v)
        for j in range(6):
            e = (j + 1) % 6
            F += [(k + j, k + e, k + 6 + e, k + 6 + j), (k + 6 + j, k + 6 + e, k + 12 + e, k + 12 + j), (k + 12 + j, k + 12 + e, k + 18 + e, k + 18 + j), (k + 18 + j, k + 18 + e, k + 24, k + 24)]
        C.append(np.full(25, rng.uniform(0.78, 1.22)))
    p = np.concatenate(P)
    g = mesh(p, [q for q in F], layer, 24, tint, 1.0)
    # 頂面和側面的深淺、底下暗
    from scipy.spatial import cKDTree
    who = cKDTree(at).query(g.p[:, :2])[1]
    shade = rng.uniform(0.76, 1.26, n)[who]
    deep = smooth(-1.6, 0.0, g.p[:, 2] - top[who])
    g.tint = np.asarray(tint) * (shade * (0.62 + 0.38 * deep) * (0.90 + 0.22 * np.clip(g.n[:, 2], 0, 1)))[:, None]
    if moss:
        g = g.dust(moss, 0.7, 1.0, seed, 'grass')
    return [g.on_vertices()]


def paving(shape, r=0.5, high=0.0, low=-2.0, seed=0, tint=BASALT):
    """用六角石柱鋪滿一塊形狀，邊上切齊；球在上面滾，所以頂面都一樣高"""
    rng = np.random.default_rng(seed)
    a = np.arange(6) / 6 * 2 * np.pi + np.pi / 6
    out = []
    for c in hexes(shape.buffer(r * 1.2), r, seed, 0.0):
        q = Polygon(np.column_stack([np.cos(a), np.sin(a)]) * r * 0.985 + c).intersection(shape)
        if q.is_empty or q.geom_type != 'Polygon' or q.area < 0.02:
            continue
        ring = np.array(shapely.geometry.polygon.orient(q).exterior.coords)[:-1]
        mid, n = ring.mean(0), len(ring)
        l = np.linalg.norm(ring - mid, axis=1, keepdims=True)
        lip = mid + (ring - mid) * (1 - 0.035 / np.maximum(l, 0.08))
        z = high + rng.uniform(-0.004, 0.004)
        v = np.vstack([np.column_stack([ring, np.full(n, low)]), np.column_stack([ring, np.full(n, z - 0.035)]), np.column_stack([lip, np.full(n, z)]), [(*mid, z)]])
        f = []
        for j in range(n):
            e = (j + 1) % n
            f += [(j, e, n + e, n + j), (n + j, n + e, 2 * n + e, 2 * n + j), (2 * n + j, 2 * n + e, 3 * n, 3 * n)]
        g = mesh(v, f, 'stone', 24, tint * rng.uniform(0.78, 1.24), 1.0)
        g.tint = g.tint * (0.55 + 0.45 * smooth(-1.4, 0.0, g.p[:, 2] - high))[:, None]
        out.append(g)
    return join(out).on_vertices()


# ── 摩艾 ──
def moai_shape(p, mouth=0.0, long=1.0, brow=0.0, jaw=0.0):
    """高 2、寬 1 的石頭臉，臉朝 -y，底在 z = 0。`mouth`：嘴巴張多大（寬的一半；0 是閉著的）"""
    x, y, z = p.T
    q = np.column_stack([x, y, z / long])
    # 頭：上面往後斜的長方塊
    d = block(np.column_stack([x, y - 0.10 * (q[:, 2] - 0.9), q[:, 2]]), (0, 0.10, 0.92), (0.40, 0.36, 1.02), 0.20)
    d = weld(d, ball(q, (0, 0.10, 1.70), (0.41, 0.40, 0.30)), 0.12)
    # 眉骨：一道突出來的屋簷
    d = weld(d, chain(q, np.array([(-0.40, -0.20, 1.36 + brow), (-0.27, -0.32, 1.44 + brow), (0, -0.345, 1.46 + brow), (0.27, -0.32, 1.44 + brow), (0.40, -0.20, 1.36 + brow)]), [0.075, 0.095, 0.085, 0.095, 0.075], 0.05), 0.08)
    # 眼窩
    for s in (-1, 1):
        d = cut(d, ball(q, (s * 0.205, -0.40, 1.265), (0.150, 0.16, 0.105)), 0.05)
    # 鼻子：長長的、鼻頭往上翹、兩個鼻翼
    d = weld(d, chain(q, np.array([(0, -0.29, 1.44), (0, -0.42, 1.12), (0, -0.50, 0.90)]), [0.070, 0.082, 0.100], 0.04), 0.05)
    for s in (-1, 1):
        d = weld(d, ball(q, (s * 0.088, -0.42, 0.875), (0.070, 0.085, 0.062)), 0.04)
        d = cut(d, ball(q, (s * 0.060, -0.505, 0.835), (0.030, 0.045, 0.030)), 0.02)
        # 耳朵：從太陽穴垂到下巴
        d = weld(d, chain(q, np.array([(s * 0.42, 0.10, 1.42), (s * 0.455, 0.08, 1.12), (s * 0.44, 0.06, 0.82)]), [0.060, 0.050, 0.072], 0.03), 0.035)
        # 臉頰的斜面
        d = weld(d, ball(q, (s * 0.25, -0.24, 0.95), (0.13, 0.11, 0.22)), 0.12)
    if mouth:
        # 張開的嘴：一圈厚厚的嘴唇，下巴埋在土裡
        a = np.linspace(-0.35, np.pi + 0.35, 13)
        lip = np.column_stack([np.cos(a) * (mouth + 0.045), np.full(13, -0.335) + 0.05 * np.abs(np.cos(a)), 0.14 + np.sin(a) * 0.485])
        d = weld(d, ball(q, (0, -0.10, 0.18), (mouth + 0.16, 0.30, 0.50)), 0.12)
        d = weld(d, chain(q, lip, 0.075, 0.03), 0.045)
        w = np.sqrt((x / mouth) ** 2 + (np.maximum(q[:, 2] - 0.14, 0) / 0.46) ** 2)
        hole = np.maximum((w - 1) * min(mouth, 0.46), y - 0.52)
        d = cut(d, hole, 0.02)
    else:
        for dz, r, out_ in ((0.665, 0.050, 0.385), (0.585, 0.056, 0.375)):
            d = weld(d, limb(q, (-0.185, -out_ + 0.03, dz - 0.012), (0.185, -out_ + 0.03, dz - 0.012), r), 0.025)
        d = weld(d, ball(q, (0, -0.24, 0.36), (0.30, 0.17, 0.20)), 0.10)
    return d


def moai(high=4.0, seed=0, mouth=0.0, eyes=None, hat=False, step=0.034, moss=0.5, long=1.0, wide=1.0):
    """摩艾石像，臉朝 -y、底在 z = 0。`mouth`：張開的嘴半邊多寬（公尺）；`eyes`：眼睛亮什麼顏色"""
    s = high / 2.0
    m = mouth / s / wide
    rng = np.random.default_rng(seed)
    brow = rng.uniform(-0.02, 0.03)
    shape = lambda p: moai_shape(p, m, long, brow) + 0.018 * kit.N0(p + seed * 5.1, 1.9, 3) + 0.010 * kit.N0(p + seed * 2.3, 6.0, 2)
    g = sc.carve(shape, (-0.62, -0.72, -0.12), (0.62, 0.62, 2.10 * long), step, 'cliff', 1.0, 34)
    n = sc.slope(shape, g.p, step * 0.6)
    g.n = unit(0.55 * unit(n) + 0.45 * g.n)
    q = g.p
    pit = smooth(0.012, -0.03, sc.weld(ball(q / [1, 1, long], (-0.205, -0.40, 1.265), (0.150, 0.16, 0.105)), ball(q / [1, 1, long], (0.205, -0.40, 1.265), (0.150, 0.16, 0.105)), 0.02))
    streak = kit.N0(q * [3.2, 3.2, 0.7] + seed, 1.0, 3)
    c = STONE * (0.86 + 0.30 * streak + 0.10 * kit.N0(q + seed, 4.0, 2))[:, None]
    c = c * (0.50 + 0.50 * smooth(0.0, 0.5, q[:, 2] / long))[:, None]                 # 腳下的泥土
    c = c * (1 - 0.72 * pit)[:, None]
    # 橘色、白色的地衣
    lich = smooth(0.30, 0.44, kit.N0(q + 9 + seed, 2.3, 3)) * smooth(-0.3, 0.4, n[:, 2] + 0.4)
    c = blend(lich * 0.55, c, V(1.9, 1.25, 0.55))
    if m:
        deep = smooth(-0.33, -0.05, q[:, 1]) * (np.abs(q[:, 0]) < m + 0.02) * (q[:, 2] < 0.64 * long) * (q[:, 1] < 0.45)
        c = c * (1 - 0.72 * deep)[:, None]
    g.tint = c
    g.uv = np.where(np.abs(g.n[:, 2:3]) > 0.7, q[:, :2], np.column_stack([q[:, 0] + q[:, 1] * 0.8, q[:, 2]])) * s / 2.6
    g = g.dust(moss, 0.75, 1.0, seed, 'grass')
    parts = [g]
    if eyes is not None:
        for x in (-1, 1):
            e = ball_at((x * 0.205, -0.262, 1.245 * long), (0.078, 0.045, 0.040), 'glow', hexa(eyes) * 1.15, 2)
            parts.append(e)
    if hat:
        h = lathe([(0.0, 0.34), (0.20, 0.34), (0.27, 0.30), (0.30, 0.22), (0.44, 0.20), (0.48, 0.12), (0.47, 0.03), (0.40, 0.0)], 26, 'cliff', V(1.75, 0.62, 0.40), 30)
        h.tint = h.tint * (0.85 + 0.35 * kit.N0(h.p + seed, 3.0, 3))[:, None]
        parts.append(h.move(0, 0.16, 1.94 * long))
    return join(parts).scale(s * V(wide, 1, 1)).on_vertices()


def ball_at(at, r, layer='gloss', tint=1.0, level=2):
    v, f = kit.ico(level)
    return mesh(v * np.asarray(r) + np.asarray(at, float), f, layer, 80, tint)


def teeth(half=0.55, high=0.75, seed=0):
    """從地底升上來的一排石頭牙齒，朝 -y。原點在關上的時候的地面"""
    rng = np.random.default_rng(seed)
    out = []
    n = 5
    w = 2 * half / n
    for i in range(n):
        x = -half + (i + 0.5) * w
        h = high * (0.94 if i % 2 else 1.0) * rng.uniform(0.95, 1.03)
        t = lathe([(w * 0.50, -0.5), (w * 0.50, h * 0.62), (w * 0.40, h * 0.86), (w * 0.18, h), (0.0, h)], 8, 'stone', V(1.35, 1.24, 1.02) * rng.uniform(0.85, 1.05), 40)
        out.append(t.move(x, rng.normal(0, 0.01), 0))
    return join(out).on_vertices()


# ── 恐龍 ──
def bony(part, seed=0, k=1.0):
    """骨頭的顏色：象牙白，凹下去的地方是土黃色"""
    n = 0.5 + 0.5 * kit.N0(part.p + seed * 3, 1.4, 3)
    c = blend(smooth(0.35, 0.85, n) * 0.55, hexa(BONE), hexa('#b98f58'))
    c = c * (0.92 + 0.16 * kit.N0(part.p * [5, 5, 1.2] + seed, 1.0, 2))[:, None]
    c = blend(smooth(0.1, -0.7, part.n[:, 2]) * 0.40, c, hexa('#7b5a3c'))
    part.tint = c * k
    return part


def spine_bone(s=0.5, seed=0, spike=1.0, wing=1.0):
    """一節脊椎：中間一個圓筒、上面一根往後斜的刺、兩邊短短的橫突。沿著 y 方向，中心在原點"""
    def shape(p):
        d = limb(p, (0, -0.13, 0), (0, 0.13, 0), 0.29) + 0.05 * smooth(0.22, 0.0, np.abs(p[:, 1]))
        d = weld(d, chain(p, np.array([(0, 0.05, 0.22), (0, -0.04, 0.22 + 0.30 * spike), (0, -0.20, 0.22 + 0.58 * spike)]), [0.13, 0.085, 0.10], 0.04), 0.09)
        for x in (-1, 1):
            d = weld(d, limb(p, (x * 0.20, 0, 0.12), (x * (0.30 + 0.34 * wing), -0.08, 0.20), 0.11, 0.085), 0.09)
        return d
    g = sc.carve(shape, (-0.85, -0.56, -0.45), (0.85, 0.56, 1.05), 0.075, 'plaster')
    return bony(g, seed, 1.25).scale(s / 0.5 * 0.5).on_vertices()


def rib(path, r0=0.10, r1=0.045, seed=0):
    """一根肋骨"""
    p = spline(np.asarray(path, float), 15)
    t = np.linspace(0, 1, 15)
    g = tube(p, (r0 + (r1 - r0) * t) * (1 + 0.5 * np.exp(-(t / 0.05) ** 2) + 0.25 * np.exp(-((t - 1) / 0.05) ** 2)), 9, 'plaster', 1.0, seed=seed, bulge=0.05, squash=0.72)
    return bony(g, seed, 1.25).on_vertices()


def long_bone(a, b, r=0.14, seed=0):
    """腿骨：兩頭有圓圓的關節"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    l = np.linalg.norm(b - a)

    def shape(p):
        d = limb(p, (0, 0, 0.0), (0, 0, l), r)
        d = d + 0.18 * r * np.sin(np.clip(p[:, 2] / l, 0, 1) * np.pi)
        for z in (0, l):
            for x in (-1, 1):
                d = weld(d, ball(p, (x * r * 0.75, 0, z), r * 1.15), r * 0.7)
        return d
    g = bony(sc.carve(shape, (-r * 2.6, -r * 1.8, -r * 1.8), (r * 2.6, r * 1.8, l + r * 1.8), max(r * 0.42, 0.045), 'plaster'), seed, 1.25)
    way = unit(b - a)
    side = unit(np.cross(way, V(0.31, 0.95, 0.1)))
    M = np.column_stack([side, np.cross(way, side), way])
    g.p, g.n = g.p @ M.T + a, g.n @ M.T
    return g.on_vertices()


def _skull(p, low=False):
    """暴龍的頭骨，鼻子朝 -y，上顎的牙齒底在 z = 0；`low`：下顎"""
    q = np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])
    if low:
        d = chain(q, np.array([(0.60, 1.02, 0.10), (0.58, 0.72, -0.10), (0.46, 0.05, -0.17), (0.29, -1.05, -0.17), (0.15, -1.40, -0.14), (0.0, -1.47, -0.13)]), [0.13, 0.20, 0.17, 0.135, 0.14, 0.14], 0.08)
        return weld(d, ball(q, (0.62, 1.02, 0.08), (0.14, 0.17, 0.17)), 0.08)
    # 後腦、鼻樑、兩側的顎
    d = ball(q, (0, 0.62, 0.74), (0.66, 0.60, 0.50))
    d = weld(d, chain(p * [0.92, 1, 1], np.array([(0, 0.45, 0.78), (0, -0.35, 0.66), (0, -1.05, 0.52), (0, -1.48, 0.43)]), [0.44, 0.37, 0.33, 0.25], 0.2), 0.2)
    d = weld(d, chain(q, np.array([(0.63, 0.98, 0.34), (0.60, 0.45, 0.20), (0.42, -0.35, 0.17), (0.29, -1.05, 0.17), (0.10, -1.55, 0.22)]), [0.15, 0.13, 0.13, 0.125, 0.13], 0.08), 0.12)
    # 眉骨、頰骨
    d = weld(d, chain(q, np.array([(0.55, 0.72, 1.08), (0.47, 0.22, 1.14), (0.32, -0.30, 0.98)]), [0.10, 0.14, 0.08], 0.06), 0.09)
    d = weld(d, limb(q, (0.66, 0.98, 0.30), (0.60, 0.95, 0.95), 0.12, 0.13), 0.10)
    # 眼窩、前面的兩個洞、鼻孔、後面的洞
    d = cut(d, ball(q, (0.62, 0.30, 0.76), (0.36, 0.20, 0.25)), 0.06)
    d = cut(d, ball(q, (0.50, -0.40, 0.52), (0.40, 0.27, 0.18)), 0.06)
    d = cut(d, ball(q, (0.38, -0.98, 0.47), (0.24, 0.13, 0.10)), 0.05)
    d = cut(d, ball(q, (0.24, -1.44, 0.48), (0.16, 0.10, 0.08)), 0.04)
    d = cut(d, ball(q, (0.72, 0.74, 0.58), (0.34, 0.13, 0.22)), 0.06)
    # 裡面是空的，嘴巴裡看得到上顎
    d = cut(d, ball(p, (0, -0.45, 0.05), (0.33, 1.05, 0.30)), 0.06)
    return cut(d, block(p, (0, 0.85, 0.15), (0.42, 0.85, 0.42), 0.15), 0.06)


def _fangs(w_of, z0, down, ys, long_, seed):
    rng = np.random.default_rng(seed)
    out = []
    for i, y in enumerate(ys):
        for x in (-1, 1):
            l = long_ * rng.uniform(0.62, 1.0) * (1.15 if 1 <= i <= 4 else 0.8)
            c = V(x * w_of(y), y, z0)
            t = lathe([(0.052, -0.08), (0.050, l * 0.35), (0.030, l * 0.75), (0.0, l)], 7, 'gloss', hexa('#f3e6c6'), 60)
            if down:
                t = t.turn(np.pi, 0)
            out.append(t.move(*c))
    return out


def skull(s=1.0):
    """上半部的頭骨（不會動的）"""
    g = bony(sc.carve(lambda p: _skull(p) + 0.012 * kit.N0(p, 2.6, 2), (-0.95, -1.95, -0.10), (0.95, 1.40, 1.45), 0.058, 'plaster'), 3, 1.25)
    w = lambda y: float(np.interp(y, [-1.55, -1.05, -0.35, 0.45], [0.10, 0.29, 0.42, 0.58]))
    return join([g, *_fangs(w, 0.06, True, np.linspace(-1.50, 0.10, 8), 0.36, 5)]).scale(s).on_vertices()


def jaw(s=1.0):
    """下顎"""
    g = bony(sc.carve(lambda p: _skull(p, True), (-0.85, -1.75, -0.55), (0.85, 1.25, 0.35), 0.06, 'plaster'), 5, 1.2)
    w = lambda y: float(np.interp(y, [-1.40, -1.05, 0.05, 0.72], [0.15, 0.29, 0.46, 0.58]))
    return join([g, *_fangs(w, 0.02, False, np.linspace(-1.32, 0.05, 7), 0.26, 7)]).scale(s).on_vertices()


def foot(s=1.0, seed=0):
    """三根腳趾的腳掌，腳尖朝 -y，腳跟在原點，底在 z = 0"""
    out = []
    for i, a in enumerate((-0.42, 0.0, 0.42)):
        way = V(np.sin(a), -np.cos(a), 0)
        q = np.array([V(0, 0.05, 0.26), way * 0.42 + Z * 0.20, way * 0.80 + Z * 0.12, way * 1.10 + Z * 0.09])
        for k in range(3):
            out.append(long_bone(q[k], q[k + 1], (0.105, 0.09, 0.075)[k], seed + i * 3 + k))
        tip = q[-1]
        c = lathe([(0.075, 0.0), (0.06, 0.14), (0.0, 0.34)], 7, 'gloss', hexa('#8a6d4a'), 60).turn(np.pi / 2 + 0.25, 0)
        out.append(c.put(tip + V(0, 0, 0.02), a))
    return join(out).scale(s).on_vertices()


# ── 間歇泉、溫泉 ──
RAINBOW = ['#0f4fa0', '#1a86c2', '#2fc0c0', '#7fd6a0', '#e8d25a', '#ee8f36', '#b8482a']


def rainbow(d, reach=2.6):
    """溫泉的顏色：離岸 `d` 公尺，中間是很深的藍，往外變綠、黃、橘"""
    k = np.clip(1 - np.asarray(d, float) / reach, 0, 1) * (len(RAINBOW) - 1)
    c = np.array([hexa(q) for q in RAINBOW])
    i = np.clip(k.astype(int), 0, len(c) - 2)
    t = (k - i)[:, None]
    return c[i] * (1 - t) + c[i + 1] * t


def sinter(p, seed=0):
    """泉華的顏色：白、米黃，有一圈一圈的鐵鏽橘"""
    a = 0.5 + 0.5 * kit.N0(p + seed, 0.55, 3)
    c = blend(smooth(0.45, 0.85, a), V(1.75, 1.62, 1.38), V(1.75, 1.12, 0.58))
    return c * (0.92 + 0.14 * np.sin(p[:, 2] * 26 + 3 * kit.N0(p, 0.6, 2)))[:, None]


def cone(r=0.8, high=0.5, hole=0.22, seed=0):
    """間歇泉的石頭小山：一層一層的泉華，中間一個洞"""
    t = np.linspace(0, 1, 13)
    prof = [(r * (1 - 0.72 * q**0.75) + 0.02 * np.sin(q * 34 + seed), high * q) for q in t] + [(hole * 1.05, high * 0.97), (hole * 0.8, high * 0.7), (hole * 0.6, high * 0.2)]
    a = np.linspace(0, 2 * np.pi, 27)
    P = np.array([[(np.cos(q) * R * (1 + 0.10 * np.sin(q * 5 + seed) * (R / r)), np.sin(q) * R * (1 + 0.10 * np.sin(q * 4 + seed * 2) * (R / r)), z) for q in a] for R, z in prof])
    g = surface(P, 'clay')
    if g.n[14, 2] < 0 and (g.n * (g.p * [1, 1, 0])).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.tint = sinter(g.p, seed)
    k = np.repeat(np.arange(len(prof)) >= 13, 27)
    g.tint = np.where(k[:, None], g.tint * V(0.35, 0.5, 0.55), g.tint)
    return g.on_vertices()


# ── 考古隊 ──
def tent(L=3.2, D=2.6, high=2.0, seed=0, tint='#d9c39a'):
    """帆布帳篷：門朝 -y"""
    rng = np.random.default_rng(seed)
    c = hexa(tint)
    out = []
    n, m = 15, 13
    u, v = np.linspace(-1, 1, n), np.linspace(-1, 1, m)
    z = lambda a: high * (1 - np.abs(a) ** 1.12) + 0.10 * (1 - np.abs(a))
    g = np.array([[(a * L / 2, b * D / 2, z(a) - 0.09 * (1 - b * b) * (1 - abs(a)) + 0.02 * np.sin(b * 9 + a * 5)) for b in v] for a in u])
    s = surface(g, 'cloth', tint=c)
    if s.n[len(s.n) // 2, 2] < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    out.append(pm.both_sides(s, 0.62))
    for b, open_ in ((-1, True), (1, False)):
        tri = np.array([[(a * L / 2 * k, b * D / 2 + (0.05 if open_ else 0) * b, z(a) * k + 0.0) for a in np.linspace(-1, 1, 13)] for k in (1.0, 0.0)])
        w = surface(tri, 'cloth', tint=c * (0.35 if open_ else 0.85))
        out.append(pm.both_sides(w, 0.8))
    for b in (-1, 1):
        out.append(tube(np.array([(0, b * (D / 2 + 0.03), -0.1), (0, b * (D / 2 + 0.03), high + 0.32)]), 0.045, 7, 'wood', pm.painted('#8a6442')))
        for x in (-1, 1):
            peg = V(x * (L / 2 + 0.9), b * D / 2, 0)
            out += [pm.slack(V(0, b * (D / 2 + 0.03), high + 0.12), peg, 0.03, 0.014, 5), beam(peg - Z * 0.2, peg + Z * 0.16, 0.06, 0.06, pm.painted('#8a6442'), 1, (0, 1, 0))]
    return join(out).on_vertices()


def slab(size, at, layer='wood', tint=1.0, bevel=0.01):
    size, at = np.asarray(size, float), np.asarray(at, float)
    return box(at - size / 2, at + size / 2, layer, tint, bevel)


def crate(s=0.8, seed=0):
    """木箱：上下各一圈木條、四個角的柱子"""
    rng = np.random.default_rng(seed)
    c = pm.painted('#b98f5e')
    out = [slab((s * 0.94, s * 0.94, s * 0.86), (0, 0, s * 0.45), 'wood', c * 0.72)]
    for x in (-1, 1):
        for z in (0.09, 0.83):
            out += [slab((s * 1.02, 0.05, s * 0.15), (0, x * s * 0.49, z * s), 'wood', c * rng.uniform(0.9, 1.1)), slab((0.05, s * 0.94, s * 0.15), (x * s * 0.49, 0, z * s), 'wood', c * rng.uniform(0.9, 1.1))]
        for y in (-1, 1):
            out.append(slab((0.10, 0.10, s * 0.92), (x * s * 0.47, y * s * 0.47, s * 0.46), 'wood', c * rng.uniform(0.92, 1.12)))
    return join(out).turn(rng.uniform(-0.3, 0.3)).on_vertices()


def dig(shape_path, seed=0):
    """圍著挖掘坑的木樁和繩子"""
    p = np.asarray(shape_path, float)
    out = []
    for i, q in enumerate(p):
        out.append(tube(np.array([q - Z * 0.25, q + Z * 0.62]), 0.035, 6, 'wood', pm.painted('#a87c50')))
        if i:
            out.append(pm.slack(p[i - 1] + Z * 0.52, q + Z * 0.52, 0.08, 0.013, 7, hexa('#e8dcc0')))
    return join(out).on_vertices()


def ammonite(r=0.5, seed=0):
    """菊石化石：一圈一圈的，平躺著"""
    t = np.linspace(0, 1, 74)
    a = t * 2.7 * 2 * np.pi
    R = r * (0.14 + 0.70 * t**1.15)
    w = r * (0.05 + 0.19 * t)
    p = np.column_stack([np.cos(a) * R, np.sin(a) * R, w * 0.35])
    g = tube(p, w * (1 + 0.10 * np.cos(a * 9)), 9, 'clay', hexa('#c9ab7c') * 1.3, seed=seed)
    return join([g, rock((r * 1.05, r * 1.0, r * 0.22), seed + 4, 2, 14, 'cliff', V(1.5, 1.25, 0.95), snow=0).move(0, 0, -r * 0.10)]).on_vertices()


def bomb(r=0.5, seed=0):
    """火山彈：半埋在地裡的黑石頭，裂縫裡還是紅的"""
    k = rock((r, r * 0.92, r * 0.86), seed, 2, 13, 'stone', BASALT * 1.1, snow=0)
    v, f = kit.ico(2)
    core = mesh(v * r * 0.93 * V(1, 0.92, 0.86), f, 'glow', 80)
    return join([k, molten(core, 0.5)]).on_vertices()


def stump(high=1.8, seed=0):
    """燒焦的樹"""
    rng = np.random.default_rng(seed)
    lean = V(*rng.normal(0, 0.16, 2), 0)
    top = np.array([(0, 0, -0.3), lean * 0.3 + Z * high * 0.4, lean + Z * high])
    out = [tube(spline(top, 7), np.linspace(0.16, 0.05, 7) * high / 1.8, 7, 'bark', V(0.34, 0.30, 0.30), seed=seed, bulge=0.2)]
    for i in range(4):
        t = rng.uniform(0.45, 0.95)
        b = lean * t + Z * high * t
        a = rng.uniform(0, 6.28)
        q = V(np.cos(a), np.sin(a), rng.uniform(0.3, 0.9)) * high * rng.uniform(0.2, 0.38)
        out.append(tube(np.array([b, b + q * 0.6, b + q + Z * 0.05]), [0.045, 0.03, 0.012], 5, 'bark', V(0.32, 0.28, 0.28), seed=i))
    return join(out).on_vertices()


def rounded(r=0.42, seed=0):
    """球道上矮矮的圓石頭，上面刻著一圈一圈的紋路"""
    g = rock((r * 1.04, r * 1.0, r * 0.95), seed + 20, 3, 30, 'cliff', STONE * 1.25, snow=0, angle=60)
    g.p[:, 2] = np.minimum(g.p[:, 2], 0.37 + 0.02 * kit.N0(g.p, 4.0, 2))
    d = np.hypot(g.p[:, 0], g.p[:, 1]) / r
    ring = smooth(0.10, 0.0, np.abs(((d * 3.2) % 1.0) - 0.5) - 0.05) * (g.p[:, 2] > 0.30)
    g.tint = g.tint * (1 - 0.45 * ring)[:, None]
    return g.dust(0.35, 0.75, 1.0, seed, 'grass').on_vertices()


def bridge(r0, r1, half, seed=0):
    """會轉的石橋的一臂，沿著 +y；上面是平的，中間有一道發亮的刻痕"""
    rng = np.random.default_rng(seed + 5)
    n = 6
    y = np.linspace(r0, r1, n + 1)
    out = []
    for i in range(n):
        c = V(1.42, 1.24, 1.08) * rng.uniform(0.82, 1.12)
        out.append(box((-half, y[i] + 0.012, -0.30), (half, y[i + 1] - 0.012, 0.0), 'stone', c, 0.028))
        for sd in (-1, 1):
            out.append(box((sd * (half - 0.06) - 0.075, y[i] + 0.03, -0.02), (sd * (half - 0.06) + 0.075, y[i + 1] - 0.03, 0.13), 'stone', c * rng.uniform(0.75, 0.95), 0.025))
        q = (y[i] + y[i + 1]) / 2
        mark = np.array([(0, -0.17, 0), (0.11, 0, 0), (0, 0.17, 0), (-0.11, 0, 0)]) + V(0, q, 0.004)
        g = kit.Part(mark, np.array([[0, 1, 2, 3]]), np.tile(Z, (4, 1)), mark[:, :2], 'glow', hexa('#ff8a2a') * 1.2)
        out.append(g.on_vertices())
    # 底下的龍骨：中間厚、兩頭薄
    t = np.linspace(0, 1, 9)
    keel = np.array([[(x * half * 0.72, r0 + (r1 - r0) * q, -0.28 - (0.75 * (1 - q) ** 1.6 + 0.10) * (1 - x * x)) for x in np.linspace(-1, 1, 7)] for q in t])
    k = surface(keel, 'cliff', tint=BASALT * 1.6)
    if k.n[:, 2].mean() > 0:
        k.f, k.n = k.f[:, ::-1], -k.n
    return join([*out, k]).on_vertices()


def ring_stone(r, wide):
    """石橋中間的圈"""
    g = lathe([(r - 0.02, -0.62), (r + wide * 0.7, -0.56), (r + wide * 0.7, -0.36), (r - 0.02, -0.32)], 44, 'stone', V(0.95, 0.84, 0.76), 30, up=None)
    if (g.n[:, :2] * g.p[:, :2]).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    return g


def hatchling(s=0.3):
    """剛破殼的小恐龍，臉朝 -y"""
    def shape(p):
        d = ball(p, (0, 0.02, 0.60), (0.36, 0.38, 0.33))
        d = weld(d, ball(p, (0, -0.33, 0.50), (0.24, 0.24, 0.16)), 0.12)
        d = weld(d, limb(p, (0, 0.10, -0.2), (0, 0.06, 0.45), 0.24), 0.12)
        d = cut(d, block(p, (0, -0.52, 0.45), (0.26, 0.22, 0.012), 0.01), 0.02)
        for x in (-1, 1):
            d = weld(d, limb(p, (x * 0.20, -0.18, 0.12), (x * 0.26, -0.36, 0.20), 0.06), 0.05)
        return d
    g = sc.carve(shape, (-0.6, -0.7, -0.3), (0.6, 0.6, 1.1), 0.055, 'gloss')
    c = blend(smooth(-0.1, 0.5, -g.p[:, 1]) * smooth(0.55, 0.30, g.p[:, 2]), hexa('#6fae4a'), hexa('#e6dc9a'))
    spot = smooth(0.24, 0.36, kit.N0(g.p + 3, 3.4, 2)) * smooth(-0.2, 0.2, g.p[:, 1])
    g.tint = blend(spot * 0.8, c, hexa('#3f7a3a'))
    parts = [g]
    for x in (-1, 1):
        parts += [ball_at((x * 0.235, -0.19, 0.72), 0.115, 'gloss', hexa('#fbf6e6')), ball_at((x * 0.265, -0.272, 0.73), 0.062, 'gloss', hexa('#1c1712')), ball_at((x * 0.262, -0.325, 0.757), 0.02, 'gloss', 1.0, 1)]
    return join(parts).scale(s).on_vertices()


def egg(s=0.3, seed=0, cracked=False):
    v, f = kit.ico(3)
    p = v * V(0.80, 0.80, 1.06) * s
    p[:, :2] *= (1 - 0.16 * v[:, 2:3])
    if cracked:
        a = np.arctan2(v[:, 1], v[:, 0])
        top = s * (0.30 + 0.13 * np.abs(((a * 5 / np.pi) % 2) - 1))
        keep = (p[f][:, :, 2] < top[f]).all(1)
        f = f[keep]
    c = hexa('#efe3c4')
    spot = smooth(0.12, 0.24, kit.N0(v + seed * 7, 2.6, 2))[:, None]
    g = kit.Part(p, f, unit(v), v[:, :2], 'gloss', c * (1 - spot) + hexa('#8a7a58') * spot)
    return pm.both_sides(g, 0.7) if cracked else g


def nest(r=1.0, seed=0):
    """一窩恐龍蛋：泥巴和樹枝圍成一圈，一顆蛋破了，小恐龍探出頭來"""
    rng = np.random.default_rng(seed)
    a = np.linspace(0, 2 * np.pi, 41)
    prof = [(0.98, 0.0), (0.96, 0.18), (0.86, 0.33), (0.70, 0.36), (0.56, 0.26), (0.46, 0.12), (0.0, 0.08)]
    g = np.array([[(np.cos(q) * R * r, np.sin(q) * R * r, z * r * (1 + 0.16 * kit.N0(V(np.cos(q) * 2, np.sin(q) * 2, R * 3), 1.0, 2))) for q in a] for R, z in prof])
    s = pm.up_side(surface(g, 'clay', tint=hexa('#8a6a48') * 1.1))
    out = [s]
    for i in range(64):
        q, R = rng.uniform(0, 6.28), rng.uniform(0.62, 0.98) * r
        t = rng.normal(np.pi / 2, 0.35)
        c = V(np.cos(q) * R, np.sin(q) * R, r * float(np.interp(R / r, [0.56, 0.72, 0.86, 0.98], [0.30, 0.40, 0.36, 0.14])))
        d = V(np.cos(q + t), np.sin(q + t), rng.normal(0, 0.12)) * rng.uniform(0.18, 0.40) * r
        out.append(tube(np.array([c - d, c + Z * 0.02, c + d]), rng.uniform(0.012, 0.024) * r, 5, 'bark', V(2.2, 1.9, 1.5) * rng.uniform(0.6, 1.1), seed=i))
    for i, (x, y, k, lean) in enumerate(((-0.30, 0.10, 0.36, 0.25), (0.20, 0.30, 0.34, -0.3))):
        out.append(egg(k * r, i + 1).turn(lean, 1).move(x * r, y * r, 0.38 * r))
    out += [egg(0.36 * r, 5, True).turn(-0.12, 0).move(0.10 * r, -0.24 * r, 0.38 * r), hatchling(0.36 * r).move(0.10 * r, -0.24 * r, 0.40 * r)]
    return join(out).on_vertices()


def fumarole(r=0.36, seed=0):
    """小噴氣口：一圈白白黃黃的泉華，中間一個黑洞；很薄，球滾得過去"""
    a = np.linspace(0, 2 * np.pi, 27)
    prof = [(1.75, 0.0), (1.3, 0.010), (0.9, 0.018), (0.55, 0.016), (0.40, 0.004)]
    g = np.array([[(np.cos(q) * R * r * (1 + 0.14 * np.sin(q * 5 + seed) * (R > 0.6)), np.sin(q) * R * r * (1 + 0.14 * np.cos(q * 4 + seed) * (R > 0.6)), z) for q in a] for R, z in prof])
    s = pm.up_side(surface(g, 'clay'))
    s.tint = sinter(s.p * 3 + seed, seed)
    hole = lathe([(0.0, 0.002), (r * 0.42, 0.005)], 20, 'stone', 0.03, up=None)
    return join([s, pm.up_side(hole)]).on_vertices()


def spatter(r=1.0, seed=0):
    """岩漿冒出來的小火口：黑色的圈，裡面是亮的"""
    a = np.linspace(0, 2 * np.pi, 33)
    prof = [(1.9, -0.7), (1.45, 0.10), (1.12, 0.62), (0.92, 0.74), (0.74, 0.60), (0.62, 0.15)]
    g = np.array([[(np.cos(q) * R * r * (1 + 0.12 * kit.N0(V(np.cos(q) * 2, np.sin(q) * 2, seed + R), 1.0, 2)), np.sin(q) * R * r, z * r * (1 + 0.45 * kit.N0(V(np.cos(q) * 2.4, np.sin(q) * 2.4, seed + 7), 1.0, 2))) for q in a] for R, z in prof])
    s = pm.up_side(surface(g, 'cliff', tint=BASALT * 1.3))
    disc = lathe([(0.0, 0.32 * r), (0.72 * r, 0.32 * r)], 24, 'glow', up=None)
    return join([s, molten(pm.up_side(disc), 0.9)]).on_vertices()


def table():
    """考古隊的桌子：圖紙、放大鏡、一根骨頭"""
    c = pm.painted('#a87c50')
    out = [slab((1.7, 0.85, 0.06), (0, 0, 0.78), 'wood', c)]
    for x in (-0.75, 0.75):
        for y in (-0.33, 0.33):
            out.append(tube(np.array([(x, y, -0.1), (x * 0.96, y * 0.9, 0.76)]), 0.035, 6, 'wood', c * 0.85))
    out += [slab((0.62, 0.46, 0.008), (-0.35, 0.05, 0.816), 'cloth', hexa('#efe4c6')), slab((0.40, 0.30, 0.008), (0.18, -0.14, 0.818), 'cloth', hexa('#d8e2dc')), long_bone((0.30, 0.16, 0.86), (0.66, 0.24, 0.86), 0.04, 2)]
    a = np.linspace(0, 2 * np.pi, 17)
    out += [tube(np.column_stack([np.cos(a) * 0.075 + 0.62, np.sin(a) * 0.075 - 0.18, np.full(17, 0.83)]), 0.012, 5, 'metal', 0.6, caps=None), tube(np.array([(0.69, -0.21, 0.83), (0.80, -0.27, 0.83)]), 0.014, 5, 'wood', c * 0.6)]
    return join(out).on_vertices()


def shovel(seed=0):
    """插在沙子裡的鏟子"""
    c = pm.painted('#a5794f')
    out = [tube(np.array([(0, 0, 0.10), (0.05, 0, 0.98)]), 0.022, 6, 'wood', c), tube(np.array([(-0.03, 0, 1.0), (0.14, 0, 0.98)]), 0.02, 6, 'wood', c)]
    t = np.linspace(0, 1, 6)
    g = np.array([[(x * 0.12 * np.sqrt(max(1 - (q * 1.0 - 0.15) ** 4, 0.05)), 0.03 * (1 - x * x), 0.22 - 0.42 * q) for x in np.linspace(-1, 1, 7)] for q in t])
    out.append(pm.both_sides(surface(g, 'metal', tint=0.8), 1.0))
    return join(out).turn(0.22, 1).turn(seed * 1.0).on_vertices()
