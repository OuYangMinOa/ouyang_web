"""黑洞邊緣的東西：漂浮的岩石、水晶、吸積盤、蟲洞、太空站的殘骸、氣態行星……尺寸都是公尺，原點在底部中間，正面朝 -y"""
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
import moon_models as moon
import rig
from aurora_models import cluster
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from moon_models import BLUE, COAL, COPPER, CYAN, DARK, NAVY, ORANGE, PALE, RED, STEEL, WHITE, YELLOW, Z, cone, drum, g_, orb, porthole, quads, truss
from toys_models import coat, flat_on, lay

ROCK = V(0.98, 0.82, 1.12)                # 岩石：灰灰紫紫的
VIOLET, EMBER, ICE = '#8f6bff', '#ff9a4a', '#58d8ff'
GLOW = dict(violet=hexa(VIOLET) * 1.9, ember=hexa(EMBER) * 2.0, ice=hexa(ICE) * 1.9, rose=hexa('#ff5fa8') * 1.8, lime=hexa('#9dff6a') * 1.7, white=hexa('#fff4e2') * 2.0)


# ── 岩石 ──
def blob(u, v, r, seed=0, k=0.07, squash=(1.0, 1.0), n=48):
    """不規則的圓"""
    a = np.arange(n) * 2 * np.pi / n
    q = r * (1 + k * np.sin(3 * a + seed * 1.7) + k * 0.7 * np.sin(5 * a + seed * 2.9) + k * 0.4 * np.sin(8 * a + seed))
    return Polygon(np.column_stack([u + q * np.cos(a) * squash[0], v + q * np.sin(a) * squash[1]]))


def under(shape, deep=2.4, seed=0, lip=0.34, grid=0.85, k=1.0, top=-0.01, tint=ROCK):
    """浮在太空裡的岩石：`shape` 是上面那一片的輪廓（z=0），往下長出坑坑疤疤的石頭"""
    p, f, d = rig.sheet(shape, 0.0, grid, (0.20, 0.55), exact=True)
    xy = p[:, :2]
    q = d / max(d.max(), 1e-6)
    n = kit.N0(xy + seed * 17.3, 0.40, 3)
    fine = kit.N0(xy + seed * 5.1 + 90, 1.3, 2)
    z = -lip * (0.85 + 0.45 * fine) - deep * q ** 0.66 * (0.82 + 0.60 * n) - 0.16 * fine * (d > 1e-6)
    low = np.column_stack([xy, np.minimum(z, top - 0.10)])
    body = mesh(low, f[:, ::-1] if _up(low, f) else f, 'cliff', 34, tint * k)
    # 側面一圈
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    key = np.sort(e, 1)
    _, i, c = np.unique(key, axis=0, return_index=True, return_counts=True)
    e = e[i[c == 1]]
    P, F = [], []
    for j, (a, b) in enumerate(e):
        P += [(*xy[a], top), (*xy[b], top), low[b], low[a]]
        F.append([4 * j, 4 * j + 1, 4 * j + 2, 4 * j + 3])
    side = mesh(np.array(P, float), np.array(F), 'cliff', 40, tint * k)
    s = side.p[side.f]
    nn = np.cross(s[:, 1] - s[:, 0], s[:, 2] - s[:, 0])
    c_ = s.mean(1)
    inside = shapely.contains_xy(shape, c_[:, 0] + unit(nn)[:, 0] * 0.05, c_[:, 1] + unit(nn)[:, 1] * 0.05)
    if inside.mean() > 0.5:
        side.f, side.n = side.f[:, ::-1], -side.n
    g = join([body, side])
    g.dark(-deep, 0.0, 0.55)
    return g


def _up(p, f):
    a = p[f]
    return np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0])[:, 2].sum() > 0


def meteor(size, seed=0, level=2, k=1.0):
    return kit.rock(size, seed, level, 13, 'cliff', ROCK * k * 1.1, 0, 30)


def shard(size, seed=0, tint=ICE):
    """一叢發光的水晶"""
    return cluster(size, 6, tint, seed, 0.6, None, 1.0)


# ── 黑洞 ──
def fire(t):
    """吸積盤的顏色：0 最裡面（白熱）→ 1 最外面（暗紅）"""
    t = np.asarray(t, float)[..., None]
    c = np.array([(2.6, 2.3, 1.9), (2.4, 1.45, 0.62), (1.7, 0.62, 0.16), (0.75, 0.16, 0.07), (0.10, 0.02, 0.03)])
    x = np.clip(t[..., 0], 0, 1) * 4
    i = np.minimum(x.astype(int), 3)
    k = (x - i)[..., None]
    return c[i] * (1 - k) + c[i + 1] * k


def cold(t):
    """白洞、蟲洞的顏色：裡面白、外面藍紫"""
    t = np.asarray(t, float)[..., None]
    c = np.array([(2.4, 2.6, 2.8), (0.9, 1.9, 2.6), (0.35, 0.75, 2.2), (0.42, 0.20, 1.3), (0.05, 0.02, 0.12)])
    x = np.clip(t[..., 0], 0, 1) * 4
    i = np.minimum(x.astype(int), 3)
    k = (x - i)[..., None]
    return c[i] * (1 - k) + c[i + 1] * k


def swirl(r0, r1, ramp=fire, twist=2.2, seed=0, rows=15, cols=120, bright=1.0, lift=0.0, arms=5):
    """平躺的漩渦：一絲一絲的光，愈外面愈暗。中心在原點、朝上"""
    a = np.linspace(0, 2 * np.pi, cols + 1)
    t = np.linspace(0, 1, rows)
    r = r0 + (r1 - r0) * t ** 1.15
    A, R = np.meshgrid(a, r)
    T = np.repeat(t[:, None], cols + 1, 1)
    w = A + twist * T ** 0.8
    ring = np.stack([np.cos(w), np.sin(w)], -1)
    streak = kit.N0(np.concatenate([ring * 1.6, T[..., None] * 7.0], -1).reshape(-1, 3) + seed * 9.7, 1.0, 3).reshape(T.shape)
    arm = 0.5 + 0.5 * np.cos(w * arms + seed)
    lum = np.clip(0.42 + 0.85 * streak + 0.42 * arm, 0.03, 1.6) * (1 - smooth(0.72, 1.0, T)) * smooth(-0.02, 0.05, T)
    lum[:, -1] = lum[:, 0]
    g = np.stack([R * np.cos(A), R * np.sin(A), np.full_like(R, lift)], -1)
    s = surface(g, 'glow', tint=1.0)
    if s.n[:, 2].mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    s.tint = ramp(T).reshape(-1, 3) * lum.reshape(-1, 1) * bright
    return s


def singularity(r=0.5):
    """小黑洞：全黑的球"""
    p, f = kit.ico(3)
    return mesh(p * r, f, 'glow', 180, V(0.0, 0.0, 0.0))


def whitehole(r=0.5):
    """白洞：亮白的球和往外噴的光"""
    p, f = kit.ico(3)
    g = [mesh(p * r * 0.72, f, 'glow', 180, V(2.6, 2.7, 2.9))]
    t = np.linspace(0, 2 * np.pi, 49)
    g += [tube(np.column_stack([np.cos(t) * q, np.sin(t) * q, 0 * t]), k, 6, 'glow', c, caps=None) for q, k, c in ((r * 1.05, 0.030, GLOW['ice']), (r * 1.35, 0.018, GLOW['violet']))]
    for k in range(12):
        a = k * np.pi / 6
        d = V(np.cos(a), np.sin(a), 0)
        g.append(tube(np.array([d * r * 0.8, d * r * (1.9 if k % 2 else 1.55)]), [0.035, 0.002], 5, 'glow', GLOW['ice'] * 0.9, caps=None))
    return join(g)


# ── 發光的邊、牆 ──
def arcwall(r, a0, a1, high=0.34, thick=0.16, color=GLOW['ember'], body=DARK, step=0.30):
    """弧形的矮牆：上面兩條亮線。中心在原點，底下在 z=0"""
    n = max(3, int(np.ceil(abs(a1 - a0) * r / step)) + 1)
    a = np.linspace(a0, a1, n)
    ring = lambda q, z: np.column_stack([np.cos(a) * q, np.sin(a) * q, np.full(n, z)])
    o, i = r + thick / 2, r - thick / 2
    b = 0.03
    rows = [ring(o, -0.03), ring(o, high - b), ring(o - b, high), ring(i + b, high), ring(i, high - b), ring(i, -0.03)]
    s = surface(np.stack(rows), 'gloss', tint=g_(body))
    d = s.p - np.column_stack([np.cos(np.tile(a, 6)) * r, np.sin(np.tile(a, 6)) * r, np.full(6 * n, high / 2)])
    if (s.n * d).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    g = [mesh(s.p, s.f, 'gloss', 35, g_(body))]
    for e, sg in ((0, 1), (n - 1, -1)):
        c = np.array([q[e] for q in rows])
        f = np.array([[0, k, k + 1] for k in range(1, 5)])
        t = V(np.sin(a[e]), -np.cos(a[e]), 0) * sg * (1 if a1 > a0 else -1)
        nn = np.cross(c[1] - c[0], c[2] - c[0])
        g.append(mesh(c, f if nn @ t > 0 else f[:, ::-1], 'gloss', 30, g_(body)))
    g += [tube(ring(o + 0.004, high * 0.55), 0.020, 5, 'glow', color, caps='glow'), tube(ring(i - 0.004, high * 0.55), 0.020, 5, 'glow', color, caps='glow'), tube(ring(r, high + 0.004), 0.030, 6, 'glow', color, caps='glow')]
    return join(g).on_vertices()


def arcsolid(solid, r, a0, a1, high=0.34, thick=0.16, mat='rail', step=0.40):
    """跟 `arcwall` 一樣形狀的碰撞"""
    n = max(3, int(np.ceil(abs(a1 - a0) * r / step)) + 1)
    a = np.linspace(a0, a1, n)
    o, i = r + thick / 2, r - thick / 2
    p = np.stack([np.column_stack([np.cos(a) * q, np.sin(a) * q, np.full(n, z)]) for q, z in ((o, -0.05), (o, high), (i, high), (i, -0.05))])
    k = np.arange(n - 1)
    f = np.concatenate([np.column_stack([k + n * r_, k + 1 + n * r_, k + 1 + n * (r_ + 1), k + n * (r_ + 1)]) for r_ in range(3)])
    f = np.vstack([f, [[0, n, 2 * n, 3 * n]], [[4 * n - 1, 3 * n - 1, 2 * n - 1, n - 1]]])
    P = p.reshape(-1, 3)
    q = P[f]
    out = np.cross(q[:, 1] - q[:, 0], q[:, 3] - q[:, 0])
    m = q.mean(1)
    core = np.column_stack([np.cos(np.arctan2(m[:, 1], m[:, 0])) * r, np.sin(np.arctan2(m[:, 1], m[:, 0])) * r, np.full(len(m), high / 2)])
    f[: 3 * (n - 1)][(out * (m - core)).sum(1)[: 3 * (n - 1)] < 0] = f[: 3 * (n - 1)][(out * (m - core)).sum(1)[: 3 * (n - 1)] < 0][:, ::-1]
    for j, e in ((3 * (n - 1), 0), (3 * (n - 1) + 1, n - 1)):
        t = V(np.sin(a[e]), -np.cos(a[e]), 0) * (1 if e == 0 else -1) * (1 if a1 > a0 else -1)
        if out[j] @ t < 0:
            f[j] = f[j][::-1]
    solid.add(P, f, mat)


# ── 蟲洞 ──
def portal(r=1.0, color='ice', mark=None):
    """站著的環：洞朝 -y，中心在原點，底座在下面。`mark`：三個顏色的刻度"""
    c = GLOW[color]
    t = np.linspace(0, 2 * np.pi, 49)
    ring = lambda q, y: np.column_stack([np.cos(t) * q, np.full(49, y), np.sin(t) * q])
    prof = [(r, -0.10), (r + 0.10, -0.18), (r + 0.27, -0.16), (r + 0.33, -0.05), (r + 0.33, 0.05), (r + 0.27, 0.16), (r + 0.10, 0.18), (r, 0.10), (r, -0.10)]
    s = surface(np.stack([ring(q, y) for q, y in prof]), 'gloss', tint=g_(PALE))
    d = s.p - np.concatenate([ring(r + 0.17, 0.0)] * len(prof))
    if (s.n * d).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    g = [mesh(s.p, s.f, 'gloss', 40, g_('#5a6072'))]
    g += [tube(ring(r - 0.005, y), 0.030, 7, 'glow', c, caps=None) for y in (-0.05, 0.05)]
    for k in range(12):
        a = k * np.pi / 6 + np.pi / 12
        q = box((-0.085, -0.215, r + 0.05), (0.085, 0.215, r + 0.37), 'gloss', g_(STEEL if k % 3 else COPPER), 0.03)
        g.append(q.turn(a, 1))
        for y in (-0.222, 0.222):
            g.append(box((-0.030, min(y, y * 0.96), r + 0.14), (0.030, max(y, y * 0.96), r + 0.28), 'glow', c * 0.9, 0.0).turn(a, 1))
    if mark:
        for k, m in enumerate(mark):
            a = np.linspace(-1, 1, 9) * 0.92 + k * 2 * np.pi / len(mark)
            arc = lambda q: np.column_stack([np.sin(a) * q, np.full(9, -0.19), np.cos(a) * q])
            g.append(tube(arc(r + 0.44), 0.040, 7, 'glow', GLOW[m], caps='glow'))
    for x in (-1, 1):
        g += [cone((x * 0.95, 0, -r * 0.62), (x * 1.18, 0, -r - 0.36), 0.12, 0.16, STEEL, 10)]
    g.append(box((-1.45, -0.42, -r - 0.42), (1.45, 0.42, -r - 0.30), 'gloss', g_(DARK), 0.03))
    return join(g).on_vertices()


def veil(r=1.0, color='ice', seed=0):
    """蟲洞裡面的漩渦：會轉的一片，前後兩面都看得到。軸是 y"""
    ramp = lambda t: cold(np.asarray(t) * 0.86)
    s = swirl(0.02, r * 0.985, ramp, 3.4, seed, 13, 72, 0.95, 0.0, 3)
    tone = GLOW[color] / GLOW[color].max()
    s.tint = s.tint * (0.35 + 0.75 * tone)
    a = s.copy().turn(np.pi / 2, 0)
    b = kit.Part(a.p.copy(), a.f[:, ::-1], -a.n, a.uv.copy(), 'glow', a.tint.copy())
    return join([a.move(0, -0.012, 0), b.move(0, 0.012, 0)]).on_vertices()


def pointer(r=1.0):
    """繞著環走的指針"""
    p = Polygon([(-0.17, r + 0.80), (0.17, r + 0.80), (0.0, r + 0.50)])
    return join([kit.plate(p, -0.26, -0.14, 'gloss', g_(YELLOW), 30), kit.plate(p.buffer(-0.045), -0.268, -0.259, 'glow', GLOW['white'], 30), box((-0.035, -0.20, r + 0.80), (0.035, -0.12, r + 0.95), 'gloss', g_(STEEL), 0.01)]).on_vertices()


# ── 太空站的殘骸 ──
def panel(w, l, seed=0, tint=WHITE, window=False):
    """一塊外殼：中心在原點、朝 +z，邊上有螺絲和刮痕"""
    g = [box((-w / 2, -l / 2, -0.05), (w / 2, l / 2, 0.0), 'gloss', g_(tint), 0.018)]
    g += [quads([[(-w / 2 + 0.07, -l / 2 + 0.07, 0.003), (w / 2 - 0.07, -l / 2 + 0.07, 0.003), (w / 2 - 0.07, l / 2 - 0.07, 0.003), (-w / 2 + 0.07, l / 2 - 0.07, 0.003)]], g_(tint) * 0.88)]
    g += [cone((x * (w / 2 - 0.045), y * (l / 2 - 0.045), 0), (x * (w / 2 - 0.045), y * (l / 2 - 0.045), 0.012), 0.016, 0.012, DARK, 6) for x in (-1, 1) for y in (-1, 1)]
    if window:
        g.append(porthole(min(w, l) * 0.26, 0.9).turn(-np.pi / 2, 0))
    return join(g)


def wreck(l=5.0, r=1.35, stripe=ORANGE, seed=0):
    """斷掉的艙：+x 那一頭被扯開，露出裡面的骨架和電線"""
    rng = np.random.default_rng(seed)
    n, m = 40, 13
    t = np.linspace(0, 2 * np.pi, n + 1)
    tear = l / 2 + 0.55 * np.sin(t * 3 + seed) + 0.35 * np.sin(t * 7 + seed * 2) - 0.2
    tear[-1] = tear[0]
    xs = np.linspace(0, 1, m) ** 0.8
    grid = np.stack([np.column_stack([-l / 2 + (tear + l / 2) * x, r * np.cos(t), r * np.sin(t)]) for x in xs])
    grid[-1, :, 1:] *= 1 + 0.12 * np.sin(t * 5 + seed)[:, None]
    out = surface(grid, 'gloss', tint=1.0)
    if (out.n[:, 1:] * out.p[:, 1:]).sum(1).mean() < 0:
        out.f, out.n = out.f[:, ::-1], -out.n
    k = np.repeat(xs, n + 1)
    burn = smooth(0.62, 1.0, k + 0.10 * kit.N0(out.p, 1.3, 2))
    out.tint = (g_(WHITE) * (1 - burn[:, None]) + g_('#3a3230') * burn[:, None]) * (0.94 + 0.08 * kit.N0(out.p + seed, 0.8, 2))[:, None]
    inn = kit.Part(out.p - out.n * 0.05, out.f[:, ::-1], -out.n, out.uv, 'gloss', np.tile(g_('#4a4f5c'), (len(out.p), 1)))
    g = [out, inn, lathe([(0, -0.42), (r * 0.45, -0.40), (r * 0.74, -0.26), (r * 0.94, -0.08), (r, 0.0)], 32, 'gloss', g_(PALE), 40).turn(-np.pi / 2, 1).move(-l / 2, 0, 0)]
    g += [tube(np.column_stack([np.full(41, x), np.cos(t) * (r + 0.012), np.sin(t) * (r + 0.012)]), 0.045, 6, 'gloss', g_(stripe if j % 2 == 0 else STEEL), caps=None) for j, x in enumerate(np.linspace(-l / 2 + 0.1, l / 2 - 1.4, 4))]
    for a in (0.2, 1.7, 3.0, 4.4):
        x1 = l / 2 + rng.uniform(0.2, 1.0)
        g.append(cone((-l / 4, np.cos(a) * r * 0.90, np.sin(a) * r * 0.90), (x1, np.cos(a) * r * (0.9 + rng.uniform(-0.1, 0.25)), np.sin(a) * r * (0.9 + rng.uniform(-0.1, 0.25))), 0.040, 0.030, STEEL, 6))
    for j in range(5):
        a = rng.uniform(0, 6.28)
        p0 = V(l / 4, np.cos(a) * r * 0.6, np.sin(a) * r * 0.6)
        path = spline(np.array([p0, p0 + V(0.9, *rng.uniform(-0.3, 0.3, 2)), p0 + V(1.5 + rng.uniform(0, 0.9), *rng.uniform(-0.7, 0.7, 2))]), 9)
        c = (RED, YELLOW, BLUE, COAL, COPPER)[j]
        g += [tube(path, 0.022, 5, 'gloss', g_(c), caps='gloss'), orb(path[-1], 0.035, GLOW['ember'], 'glow', 0)]
    for a in (-0.9, 0.3, 1.5):
        g.append(porthole(0.24, 0.6).move(-l * 0.18 + a * 0.6, -r - 0.004, 0))
    return join(g).on_vertices()


def cage(rings, bars=14, every=1, r=0.045, tint=WHITE):
    """一圈一圈的骨架：`rings` 是（圈, 點, 3），每一圈一根管子，再加幾根直的"""
    g = [tube(np.vstack([q, q[:1]]), r * 1.25, 7, 'gloss', g_(tint), caps=None) for q in rings[::every]]
    n = rings.shape[1]
    for k in range(bars):
        i = int(k * n / bars)
        g.append(tube(rings[:, i], r, 6, 'gloss', g_(STEEL), caps='gloss'))
    return join(g).on_vertices()


# ── 遠景 ──
def planet(r=14.0, seed=0, tilt=0.42):
    """氣態行星：一條一條的雲帶，外面一圈環"""
    p, f = kit.ico(4)
    m = mesh(p * r, f, 'gloss', 180)
    q = m.p / r
    y = q[:, 2] + 0.045 * kit.N0(q * [1, 1, 3.0] + seed, 1.6, 4)
    bands = [('#e8c79a', -1.0), ('#d79a66', -0.72), ('#f1dcb8', -0.50), ('#c97f57', -0.30), ('#efd2a4', -0.12), ('#b8674c', 0.02), ('#f3e0c0', 0.17), ('#d08e62', 0.36), ('#ecd0a2', 0.55), ('#b9785a', 0.78), ('#d9b58c', 1.0)]
    x = np.array([b for _, b in bands])
    c = np.array([hexa(a) for a, _ in bands])
    m.tint = np.column_stack([np.interp(y, x, c[:, i]) for i in range(3)]) / 0.85
    t = np.linspace(0, 2 * np.pi, 145)
    q = np.linspace(1.35, 2.30, 26)
    g = np.stack([np.column_stack([np.cos(t) * r * k, np.sin(t) * r * k, 0 * t]) for k in q])
    ring = surface(g, 'gloss', tint=1.0)
    lum = 0.55 + 0.45 * kit.N0(np.column_stack([np.repeat(q, 145) * 9 + seed, np.zeros(26 * 145), np.zeros(26 * 145)]), 1.0, 3)
    lum *= 1 - 0.85 * np.exp(-(((np.repeat(q, 145) - 1.86) / 0.035) ** 2))
    ring.tint = hexa('#d9c3a0')[None] * np.clip(lum, 0.04, 1)[:, None]
    back = kit.Part(ring.p - Z * 0.02, ring.f[:, ::-1], -ring.n, ring.uv, 'gloss', ring.tint.copy())
    out = join([m, ring, back]).turn(tilt, 0).turn(0.3)
    out.coarse = 50.0
    return out.on_vertices()


def gas(r=1.7, seed=0):
    """小小的氣態行星（沒有環）"""
    p, f = kit.ico(4)
    s = mesh(p * r, f, 'gloss', 180)
    q = s.p / r
    y = q[:, 2] + 0.07 * kit.N0(q * [1, 1, 2.4] + seed, 1.9, 4) + 0.03 * np.sin(np.arctan2(q[:, 1], q[:, 0]) * 9 + q[:, 2] * 22)
    bands = [('#f0c98e', -1.0), ('#d8865a', -0.74), ('#f7e3bd', -0.52), ('#c4644a', -0.30), ('#f3d3a0', -0.10), ('#a94a45', 0.06), ('#f8e8cb', 0.22), ('#d27f55', 0.42), ('#efd09a', 0.62), ('#b45c4a', 0.82), ('#dcae80', 1.0)]
    x = np.array([b for _, b in bands])
    c = np.array([hexa(a) for a, _ in bands])
    s.tint = np.column_stack([np.interp(y, x, c[:, i]) for i in range(3)]) / 0.85
    spot = np.exp(-(((np.arctan2(q[:, 1], q[:, 0]) + 1.2) / 0.34) ** 2 + ((q[:, 2] + 0.28) / 0.13) ** 2))
    s.tint = s.tint * (1 - spot[:, None]) + hexa('#8f2f35') / 0.85 * spot[:, None]
    return s


def neutron(r=0.46):
    """中子星：白藍色發光的小球，兩頭噴出光束"""
    p, f = kit.ico(3)
    s = mesh(p * r, f, 'glow', 180)
    n = kit.N0(s.p / r, 2.4, 3)
    s.tint = np.array([1.1, 1.75, 2.4]) * (0.65 + 0.65 * n)[:, None]
    d = unit(V(0.34, 0.10, 0.93))
    t = np.linspace(0, 2 * np.pi, 37)
    e1 = unit(np.cross(d, V(1, 0, 0)))
    e2 = np.cross(d, e1)
    g = [s]
    for k, q in ((r * 1.5, 0.014), (r * 1.85, 0.010)):
        g.append(tube(k * (np.cos(t)[:, None] * e1 + np.sin(t)[:, None] * e2), q, 6, 'glow', GLOW['ice'] * 0.9, caps=None))
    g.append(tube(np.array([d * r * 0.9, d * r * 4.2]), [0.09, 0.012], 8, 'glow', GLOW['ice'], caps=None))
    return join(g)


def moor(high=0.62):
    """托著白洞的架子"""
    g = [drum([(0, 0), (0.34, 0), (0.30, 0.07), (0, 0.07)], 18, STEEL), cone((0, 0, 0.05), (0, 0, high), 0.055, 0.045, PALE, 9)]
    t = np.linspace(-0.2, np.pi + 0.2, 17)
    g.append(tube(np.column_stack([0 * t, np.cos(t) * 0.52, high + 0.45 - np.sin(t) * 0.45]), 0.035, 7, 'gloss', g_(PALE), caps='gloss'))
    return join(g).on_vertices()


def deck(shape, z, holes=()):
    """太空站的地板底下：一層厚厚的板子，邊上露出管線"""
    body = shape.buffer(0.24)
    for q in holes:
        body = body.difference(q.buffer(0.03))
    g = []
    for q in shapely.get_parts(body):
        g.append(kit.plate(q, 0.02, 0.34, 'gloss', g_('#4a5162'), 30).turn(-np.pi / 2, 0))
        l = shapely.segmentize(shapely.geometry.polygon.orient(q.buffer(-0.12)).exterior, 0.8)
        c = np.array(l.coords)[:, :2]
        g.append(tube(np.column_stack([c, np.full(len(c), -0.44)]), 0.09, 7, 'gloss', g_(STEEL), caps=None))
        g.append(tube(np.column_stack([np.array(shapely.segmentize(q.buffer(-0.42).exterior, 0.8).coords)[:, :2] if not q.buffer(-0.42).is_empty and q.buffer(-0.42).geom_type == 'Polygon' else c, np.full(1, -0.46).repeat(len(np.array(shapely.segmentize(q.buffer(-0.42).exterior, 0.8).coords)) if not q.buffer(-0.42).is_empty and q.buffer(-0.42).geom_type == 'Polygon' else len(c))]), 0.06, 6, 'gloss', g_(ORANGE), caps=None))
    out = join(g)
    return out.move(0, 0, z).on_vertices()


def rib(half=2.15, foot=0.62, high=3.4):
    """艙的一圈骨架：八角形，球道從中間穿過去"""
    q = np.array([(-half, 0.30), (-half, high - 0.55), (-half + 0.60, high), (half - 0.60, high), (half, high - 0.55), (half, 0.30), (half - 0.55, -foot), (-half + 0.55, -foot)])
    g = []
    for a, b in zip(q, np.roll(q, -1, 0)):
        g.append(kit.beam((a[0], 0, a[1]), (b[0], 0, b[1]), 0.15, 0.20, g_(WHITE), layer='gloss'))
        g.append(orb((a[0], 0, a[1]), 0.13, g_(STEEL), 'gloss', 1))
    for x in (-1, 1):
        g.append(tube(np.array([(x * (half - 0.09), -0.11, 0.6), (x * (half - 0.09), -0.11, high - 0.8)]), 0.022, 6, 'glow', GLOW['rose'] * 0.8, caps='glow'))
    return join(g).on_vertices()


def board():
    """會翻面的牌子：一面是朝上的紅箭頭、另一面是朝下的藍箭頭。中心在原點"""
    arrow = Polygon([(-0.13, -0.42), (0.13, -0.42), (0.13, 0.02), (0.34, 0.02), (0.0, 0.42), (-0.34, 0.02), (-0.13, 0.02)])
    down = rotate(arrow, 180, origin=(0, 0))
    g = [kit.plate(rect(-0.50, -0.60, 0.50, 0.60).buffer(0.06), -0.045, 0.045, 'gloss', g_('#20242f'), 30), kit.plate(down, -0.056, -0.045, 'glow', GLOW['ice'], 30)]
    g.append(kit.plate(arrow, -0.056, -0.045, 'glow', GLOW['rose'], 30).turn(np.pi))
    g += [cone((0, 0, 0.62), (0, 0, 0.95), 0.03, 0.03, STEEL, 7), cone((0, 0, -0.95), (0, 0, -0.62), 0.03, 0.03, STEEL, 7)]
    return join(g).on_vertices()


def arcsolid_at(solid, at, *a, **k):
    n = len(solid.p)
    arcsolid(solid, *a, **k)
    for i in range(n, len(solid.p)):
        solid.p[i] = solid.p[i] + np.asarray(at, float)


def moonlet(r=0.43):
    """繞著行星轉的小衛星：灰灰的，上面幾個坑"""
    p, f = kit.ico(3)
    rng = np.random.default_rng(5)
    c = unit(rng.normal(size=(9, 3)))
    d = np.arccos(np.clip(p @ c.T, -1, 1)) / rng.uniform(0.22, 0.46, 9)
    dent = (-0.10 * np.clip(1 - d ** 2, 0, 1) + 0.035 * np.exp(-(((d - 1.08) / 0.16) ** 2))).sum(1)
    q = mesh(p * (r * (1 + dent * 0.75))[:, None], f, 'gloss', 180, g_('#c9c3d6'))
    k = np.linalg.norm(q.p, axis=1) / r
    q.tint = q.tint * np.clip(0.72 + 5.5 * (k - 0.955), 0.5, 1.25)[:, None]
    return q


# ── 活的東西、牌子 ──
def jelly(r=0.62, tint='ice', seed=0):
    """太空水母：一節一節發光的傘、長長的觸手"""
    rng = np.random.default_rng(seed)
    c0, c1 = GLOW[tint], GLOW['violet' if tint != 'violet' else 'rose']
    n, m_ = 33, 13
    a = np.linspace(0, 2 * np.pi, n)
    t = np.linspace(0, 1, m_)
    R = r * np.sin(np.clip(t * 1.72, 0, np.pi / 2 + 0.25)) * (1 + 0.05 * (t > 0.92))
    H = r * 0.92 * np.cos(np.clip(t * 1.72, 0, np.pi / 2 + 0.25))
    A, T = np.meshgrid(a, t)
    rib = 1 + 0.045 * np.cos(A * 8) * smooth(0.25, 1.0, T)
    g = np.stack([R[:, None] * np.cos(A) * rib, R[:, None] * np.sin(A) * rib, H[:, None] - 0.05 * r * np.cos(A * 8) * smooth(0.7, 1.0, T)], -1)
    bell = surface(g, 'glow', tint=1.0)
    if (bell.n * bell.p).sum(1).mean() < 0:
        bell.f, bell.n = bell.f[:, ::-1], -bell.n
    k = T.reshape(-1)
    line = np.clip(np.cos(A.reshape(-1) * 8), 0, 1) ** 6
    lum = 0.16 + 0.20 * k ** 2 + 0.60 * line * smooth(0.1, 0.5, k) + 0.75 * np.exp(-(((k - 0.95) / 0.045) ** 2))
    bell.tint = (c0[None] * (1 - k[:, None] * 0.55) + c1[None] * k[:, None] * 0.55) * lum[:, None] * 0.72
    inn = kit.Part(bell.p * 0.97, bell.f[:, ::-1], -bell.n, None, 'glow', bell.tint * 0.45)
    out = [bell, inn]
    for i in range(10):
        b = i * 2 * np.pi / 10 + 0.2
        long = r * rng.uniform(1.8, 3.2)
        q = np.linspace(0, 1, 13)
        w = 0.16 * r * np.sin(q * 7 + i * 1.7) * q
        p = np.column_stack([np.cos(b) * (r * 0.86 * (1 - 0.35 * q)) - np.sin(b) * w, np.sin(b) * (r * 0.86 * (1 - 0.35 * q)) + np.cos(b) * w, -r * 0.12 - long * q])
        s = tube(p, np.linspace(0.017, 0.004, 13) * r / 0.62, 5, 'glow', c1 * 0.55, caps=None)
        out.append(s)
    for i in range(4):
        b = i * np.pi / 2 + 0.6
        q = np.linspace(0, 1, 15)
        w = 0.12 * r * np.sin(q * 11 + i)
        p = np.column_stack([np.cos(b) * r * 0.24 + w, np.sin(b) * r * 0.24 + 0.1 * r * np.cos(q * 9 + i), r * 0.25 - r * 1.9 * q])
        out.append(tube(p, np.linspace(0.055, 0.010, 15) * r / 0.62, 6, 'glow', c0 * 0.42, caps=None))
    return join(out).on_vertices()


def tiny(text, high, color):
    """牌子上的小字：薄薄一層、筆畫不加粗"""
    g = rig.letters(text, high, 0.006, 0.0, '#ffffff')
    g.layer[:] = kit.LAYER['gloss']
    g.tint = np.tile(g_(color), (len(g.p), 1))
    return g


def warning(text=('前方黑洞', '請減速慢行')):
    """路邊的黃色菱形警告牌：黑洞的圖案，下面一塊小牌子"""
    g = [cone((0, 0.05, 0), (0, 0.05, 2.35), 0.045, 0.045, STEEL, 9)]
    d = rotate(rect(-0.52, -0.52, 0.52, 0.52).buffer(0.08), 45, origin=(0, 0))
    up = lambda s, y0, y1, layer, tint: kit.plate(translate(s, 0, 1.78), y0, y1, layer, tint, 30)
    g += [up(d, -0.02, 0.02, 'gloss', g_('#f2b61f')), up(d.buffer(-0.05).difference(d.buffer(-0.09)), -0.026, -0.02, 'gloss', g_('#16171c'))]
    hole = Point(0, 0.03).buffer(0.17, 14)
    disk = shapely.affinity.scale(Point(0, 0).buffer(1, 24), 0.42, 0.115)
    inner = shapely.affinity.scale(Point(0, 0).buffer(1, 24), 0.33, 0.062)
    band = translate(disk.difference(inner), 0, 0.02).difference(translate(rect(-0.16, 0.02, 0.16, 0.3), 0, 0.0))
    ring = Point(0, 0.03).buffer(0.265, 20).difference(Point(0, 0.03).buffer(0.225, 20))
    g += [up(shapely.union_all([hole, band, ring]), -0.027, -0.02, 'gloss', g_('#16171c'))]
    g += [box((-0.62, -0.012, 0.62), (0.62, 0.02, 1.00), 'gloss', g_('#f2b61f'), 0.012)]
    g += [tiny(t, 0.150, '#16171c').move(0, -0.012, z) for t, z in zip(text, (0.905, 0.715))]
    return join(g).on_vertices()


def limit():
    """速限牌：光速"""
    g = [cone((0, 0.04, 0), (0, 0.04, 2.1), 0.04, 0.04, STEEL, 9)]
    o = Point(0, 1.62).buffer(0.44, 24)
    g += [kit.plate(o, -0.02, 0.02, 'gloss', g_(WHITE), 30), kit.plate(o.difference(Point(0, 1.62).buffer(0.35, 24)), -0.027, -0.02, 'gloss', g_('#c8262e'), 30)]
    g += [tiny('299792', 0.17, '#16171c').move(0, -0.020, 1.63), tiny('km/s', 0.11, '#16171c').move(0, -0.020, 1.44)]
    return join(g).on_vertices()


def fisher():
    """坐在石頭邊釣星星的月兔，朝 -y"""
    g = [moon.rabbit(True, 0.62, '#e8574a', 0.25)]
    rod = spline(np.array([(0.06, -0.28, 0.50), (0.20, -0.95, 1.12), (0.30, -1.70, 1.42)]), 15)
    g += [tube(rod, np.linspace(0.026, 0.009, 15), 6, 'gloss', g_('#a8713f'), caps='gloss'), tube(np.array([rod[-1], rod[-1] + V(0.0, -0.05, -2.9)]), 0.005, 4, 'gloss', g_('#e8ecf4'), caps=None)]
    a = np.arange(10) * np.pi / 5
    q = np.where(np.arange(10) % 2 == 0, 0.24, 0.105)
    star = Polygon(np.column_stack([np.sin(a) * q, np.cos(a) * q]))
    c = rod[-1] + V(0.0, -0.05, -3.12)
    g += [kit.plate(star, -0.035, 0.035, 'glow', hexa('#ffd65a') * 1.9, 30).move(*c)]
    g += [drum([(0, 0), (0.17, 0), (0.20, 0.24), (0.185, 0.24), (0.16, 0.02), (0, 0.02)], 16, BLUE).move(0.52, 0.50, 0), kit.plate(star.buffer(-0.02), -0.02, 0.02, 'glow', hexa('#ffd65a') * 1.5, 30).scale(0.55).turn(0.5, 1).move(0.52, 0.47, 0.27)]
    return join(g).on_vertices()


def roof(wide, l, zf, step=1.45, seed=0):
    """天花板球道上面的外殼：一片一片的白板，沿著 +y；`zf(y)` 是高度"""
    rng = np.random.default_rng(seed)
    n = max(1, int(round(l / step)))
    d = l / n
    g = []
    for i in range(n):
        y0, y1 = i * d + 0.02, (i + 1) * d - 0.02
        b = box((-wide / 2, y0, 0.0), (wide / 2, y1, 0.15), 'gloss', g_(WHITE if (i + seed) % 4 else ORANGE) * rng.uniform(0.86, 1.0), 0.03)
        b.p[:, 2] += zf(b.p[:, 1])
        g.append(b)
        if i % 3 == 1:
            c = porthole(0.30, 0.9).turn(-np.pi / 2, 0)
            g.append(c.move(0, (y0 + y1) / 2, 0.155 + float(zf((y0 + y1) / 2))))
        if i % 4 == 2:
            g += [box((x, y0 + 0.2, 0.14), (x + 0.36, y1 - 0.25, 0.34), 'gloss', g_(DARK), 0.03).move(0, 0, float(zf((y0 + y1) / 2))) for x in (-wide * 0.36, wide * 0.18)]
    for x in (-wide * 0.42, wide * 0.42):
        y = np.linspace(0, l, 12)
        g.append(tube(np.column_stack([np.full(12, x), y, zf(y) + 0.21]), 0.045, 7, 'gloss', g_(STEEL), caps='gloss'))
    return join(g).on_vertices()


def balcony(wide=1.1, l=1.9):
    """倒掛的小平台：站的那一面朝下，z=0 是地面（朝下）"""
    g = [box((-wide / 2, -l / 2, 0.0), (wide / 2, l / 2, 0.12), 'gloss', g_(PALE), 0.025)]
    for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        g.append(cone((x * (wide / 2 - 0.05), y * (l / 2 - 0.05), 0.02), (x * (wide / 2 - 0.05), y * (l / 2 - 0.05), -0.62), 0.022, 0.022, STEEL, 6))
    r = np.array([(wide / 2 - 0.05, -l / 2 + 0.05, -0.62), (wide / 2 - 0.05, l / 2 - 0.05, -0.62), (-wide / 2 + 0.05, l / 2 - 0.05, -0.62), (-wide / 2 + 0.05, -l / 2 + 0.05, -0.62), (wide / 2 - 0.05, -l / 2 + 0.05, -0.62)])
    g += [cone(a, b, 0.024, 0.024, ORANGE, 6) for a, b in zip(r[:-1], r[1:])]
    return join(g).on_vertices()


def arms_of_fire(R0, R1, wave, arms, zf, seed=0):
    """盤面上一條一條的波峰：滾燙的光"""
    out = []
    r = np.linspace(R0 + 0.30, R1 - 0.42, 260)
    w = np.linspace(-1, 1, 9)
    for k in range(arms):
        t = (np.pi + 2 * np.pi * k - 2 * np.pi * (r - R0) / wave) / arms
        d = r[:, None] + w[None] * 0.40
        g = np.stack([d * np.cos(t)[:, None], d * np.sin(t)[:, None], zf(d, np.repeat(t[:, None], 9, 1)) + 0.007], -1)
        s = surface(g, 'glow', tint=1.0)
        if s.n[:, 2].mean() < 0:
            s.f, s.n = s.f[:, ::-1], -s.n
        n = kit.N0(np.stack([d * np.cos(t)[:, None], d * np.sin(t)[:, None], 0 * d + seed], -1).reshape(-1, 3), 1.3, 3).reshape(d.shape)
        fine = kit.N0(np.stack([np.repeat(np.arange(len(r))[:, None] * 0.05, 9, 1), np.repeat(w[None] * 3.0, len(r), 0), 0 * d + k * 7.0], -1).reshape(-1, 3), 1.6, 2).reshape(d.shape)
        ends = smooth(R0 + 0.30, R0 + 0.9, r) * (1 - smooth(R1 - 1.2, R1 - 0.42, r))
        lum = np.exp(-(w[None] / 0.46) ** 2 * 1.4) * (1 - np.abs(w[None]) ** 6) * (0.45 + 0.75 * n) * (0.62 + 0.62 * fine) * ends[:, None]
        s.tint = fire((r - R0) / (R1 - R0) * 0.80)[:, None].repeat(9, 1).reshape(-1, 3) * lum.reshape(-1, 1) * 1.15 + V(0.0036, 0.0034, 0.0075)
        out.append(s)
    return join(out).on_vertices()
