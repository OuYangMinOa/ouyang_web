"""晨霧茶山的大模型：水牛、棋仙、棋子、竹匾、鹿威し、鯉魚、龍門、雲海。"""
import numpy as np

import kit
import lane
import lantern_models as lm
import rig
import sculpt as sc
import town
from kit import Part, V, beam, hexa, join, lathe, mesh, resample, smooth, spline, surface, tube, unit
from sculpt import ball, chain, limb, weld
from town import DARK, GOLD, LACQUER

Z = V(0, 0, 1)
TEA = ('#6f9a45', '#7da64c', '#5f8c3f')
CANE = '#cdb173'          # 剖開的竹子
CANE2 = '#9fb05a'         # 還綠的竹子
GRAIN = (0.508, 0.220, 0.067)          # 木頭貼圖的平均顏色（線性）


def timber(c):
    """要木頭看起來是 `c` 這個顏色，材質要乘上多少（木頭貼圖本身是紅棕色的）"""
    return hexa(c) / V(*GRAIN)


def blend(k, a, b):
    k = np.asarray(k, float)
    return np.asarray(a, float) * (1 - k[..., None]) + np.asarray(b, float) * k[..., None]


def both(part, dark=0.6):
    """薄片：兩面都看得到"""
    b = part.copy()
    b.f, b.n = b.f[:, ::-1], -b.n
    b.tint = b.tint * dark
    return join([part, b])


def up(part):
    """薄片朝上"""
    if part.n[:, 2].mean() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    return part


# ── 茶樹 ──
def leaves(at, n, size, tint, seed=0, sway=0.5):
    """一片一片的茶葉：`at` 是位置、`n` 是朝哪邊"""
    rng = np.random.default_rng(seed)
    k = len(at)
    d = unit(n + rng.normal(0, 0.38, (k, 3)))
    a = unit(np.cross(d, rng.normal(size=(k, 3))) + n * rng.uniform(0.35, 0.95, (k, 1)) + Z * 0.25)
    s = unit(np.cross(a, d))
    l = (size * rng.uniform(0.7, 1.3, k))[:, None]
    P = np.stack([at - a * l * 0.15, at + a * l * 0.32 + s * l * 0.27, at + a * l * 0.95, at + a * l * 0.32 - s * l * 0.27], 1)
    N = np.repeat(unit(n * 0.7 + d * 0.5 + Z * 0.35)[:, None], 4, 1)
    U = np.tile(np.array([[0, 0.5], [0.5, 1], [1, 0.5], [0.5, 0]]), (k, 1, 1)) * 0.9 + rng.random((k, 1, 2)) * 3
    young = smooth(0.35, 0.95, n[:, 2]) * rng.uniform(0.0, 1.0, k)          # 頂上的嫩芽比較亮
    T = blend(young, hexa(tint) * 0.86, hexa('#c2d873')) * rng.uniform(0.78, 1.16, (k, 1))
    T = np.repeat(T[:, None], 4, 1) * np.array([0.55, 0.95, 1.25, 0.95])[None, :, None]
    q = np.arange(k)[:, None] * 4 + np.array([[0, 1, 2, 3]])
    return kit.fix(Part(P.reshape(-1, 3), q, N.reshape(-1, 3), U.reshape(-1, 2), 'leaf', T.reshape(-1, 3), sway=sway))


def hedge(path, wide=0.62, high=0.5, seed=0, tint=TEA[0], leaf=0.0, ends=(True, True), size=0.15, step=0.42, round_=9):
    """一整條修得圓圓的茶樹，沿著路線走（每一點是地面）。`leaf`：一公尺種幾片葉子（0：遠的，只有圓圓的一條）；`ends`：頭尾要不要收圓"""
    path = np.asarray(path, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    n = max(3, int(s[-1] / step) + 1)
    q = np.linspace(0, s[-1], n)
    c = np.stack([np.interp(q, s, path[:, i]) for i in range(3)], -1)
    d = unit(np.gradient(c, axis=0) * [1, 1, 0])
    o = np.stack([d[:, 1], -d[:, 0], 0 * d[:, 0]], -1)
    a = np.linspace(-0.12, np.pi + 0.12, round_)
    far = np.minimum(q if ends[0] else q + 9, s[-1] - q if ends[1] else s[-1] - q + 9)
    m = np.sqrt(np.clip(far / (wide * 0.5), 0.04, 1)) * (1 + 0.17 * kit.N0(c * [1, 1, 0], 1.3, 2))
    x, z = np.cos(a) * wide / 2, np.clip(np.sin(a), -0.12, 1) * high
    g = c[:, None] + o[:, None] * (x[None] * m[:, None])[..., None] + Z * (z[None] * m[:, None])[..., None]
    g = g + Z * (0.11 * high * kit.N0(g, 2.3, 1))[..., None]
    part = surface(g, 'leaf', tint=1.0)
    if ((part.p - np.repeat(c + Z * high * 0.3, round_, 0)) * part.n).sum() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n
    t = np.tile(np.sin(np.clip(a, 0, np.pi)), n)
    part.tint = hexa(tint) * ((0.36 if leaf else 0.62) + (0.24 if leaf else 0.48) * t)[:, None] * (1 + 0.14 * kit.N0(part.p, 1.9, 2))[:, None]
    part.uv = np.column_stack([np.repeat(q, round_), np.tile(a, n) * 0.5]) * 1.6
    part.sway[:] = 0.25
    out = [part]
    if leaf:
        rng = np.random.default_rng(seed + 11)
        k = int(leaf * s[-1])
        i, b = rng.uniform(0, n - 1.001, k), rng.uniform(0.02, 0.98, k) * np.pi
        j, e = i.astype(int), (i % 1)[:, None]
        cc, oo = c[j] * (1 - e) + c[j + 1] * e, unit(o[j] * (1 - e) + o[j + 1] * e)
        mm = (m[j] * (1 - e[:, 0]) + m[j + 1] * e[:, 0])[:, None]
        nn = unit(oo * (np.cos(b) / wide)[:, None] + Z * (np.sin(b) / (2 * high))[:, None])
        at = cc + (oo * (np.cos(b) * wide / 2)[:, None] + Z * (np.sin(b) * high)[:, None]) * mm * 0.97
        out.append(leaves(at, nn, size, tint, seed))
    return join(out).on_vertices()


def basket(s=1.0, seed=0, full=True):
    """採茶的竹簍，裡面裝著茶葉"""
    g = []
    prof = [(0.15, 0.0), (0.18, 0.12), (0.19, 0.24), (0.16, 0.36), (0.20, 0.44)]
    for k in range(9):
        z = 0.02 + k * 0.05
        r = np.interp(z, [q[1] for q in prof], [q[0] for q in prof])
        a = np.linspace(0, 2 * np.pi, 21)
        g.append(tube(np.column_stack([np.cos(a) * (r + 0.006 * (-1) ** np.arange(21)), np.sin(a) * (r + 0.006 * (-1) ** np.arange(21)), 0 * a + z]), 0.022, 5, 'wood', hexa(CANE) * (0.85 + 0.2 * (k % 2)), caps=None))
    g.append(lathe([(0.0, 0.01), (0.13, 0.01), (0.165, 0.14), (0.175, 0.26), (0.15, 0.36), (0.18, 0.43)], 12, 'wood', hexa(CANE) * 0.45))
    if full:
        rng = np.random.default_rng(seed)
        p = np.column_stack([rng.normal(0, 0.085, (60, 2)), np.zeros(60)])
        p[:, 2] = 0.44 - 1.6 * (p[:, 0] ** 2 + p[:, 1] ** 2)
        g += [leaves(p, unit(p * [3, 3, 0] + Z), 0.10, TEA[1], seed, 0.0), town.crown((0, 0, 0.38), 0.17, 30, TEA[0], seed)]
    return join(g).scale(s).on_vertices()


def hat(s=1.0, tint=CANE):
    """斗笠"""
    g = [lathe([(0.0, 0.17), (0.03, 0.16), (0.30, 0.015), (0.31, 0.0), (0.28, 0.005), (0.02, 0.13)], 18, 'wood', hexa(tint), 60)]
    a = np.linspace(0, 2 * np.pi, 19)
    for r, z in ((0.10, 0.128), (0.20, 0.075), (0.305, 0.008)):
        g.append(tube(np.column_stack([np.cos(a) * r, np.sin(a) * r, 0 * a + z]), 0.009, 5, 'wood', hexa(tint) * 0.65, caps=None))
    return join(g).scale(s).on_vertices()


# ── 水牛 ──
HIDE = '#6d655f'


def buffalo_body():
    """站著吃草的水牛（頭另外做，會左右擺）：頭朝 +y，肩膀大約在 y = 0.75"""
    def shape(p):
        d = limb(p, (0, -0.78, 0.98), (0, 0.55, 1.02), 0.46, 0.50)
        d = weld(d, ball(p, (0, -0.10, 0.84), (0.52, 0.85, 0.44)), 0.2)
        d = weld(d, ball(p, (0, 0.62, 1.22), (0.26, 0.42, 0.28)), 0.25)
        d = weld(d, limb(p, (0, 0.60, 1.08), (0, 1.02, 0.96), 0.36, 0.25), 0.2)
        for x in (-1, 1):
            for y, r in ((0.52, 0.17), (-0.80, 0.18)):
                d = weld(d, limb(p, (x * 0.27, y, 0.80), (x * 0.28, y + (0.05 if y > 0 else -0.04), 0.34), r, 0.105), 0.14)
                d = weld(d, limb(p, (x * 0.28, y + (0.05 if y > 0 else -0.04), 0.36), (x * 0.28, y + 0.03, 0.05), 0.10, 0.125), 0.06)
        return d + 0.014 * np.sin(p[:, 1] * 15 + 2.5 * kit.N0(p, 1.4, 1)) * smooth(0.5, 0.9, p[:, 2])
    g = sc.carve(shape, (-0.75, -1.45, -0.02), (0.75, 1.40, 1.65), 0.065, 'cloth')

    def col(p, n):
        c = hexa(HIDE) * (0.80 + 0.30 * smooth(0.3, 1.4, p[:, 2]) + 0.12 * kit.N0(p, 2.2, 2))[:, None]
        c = blend(smooth(0.42, 0.20, p[:, 2]), c, hexa('#b3a899') * 0.8)          # 腳上的乾泥巴
        return blend(smooth(0.09, 0.05, p[:, 2]), c, hexa('#2c2826'))
    g = sc.dye(g, col)
    tail = spline(np.array([(0.0, -1.22, 1.12), (0.02, -1.36, 0.95), (0.06, -1.36, 0.62), (0.03, -1.30, 0.42)]), 12)
    out = [g, tube(tail, np.linspace(0.05, 0.022, 12), 7, 'cloth', hexa(HIDE) * 0.9), lathe([(0.0, -0.16), (0.045, -0.08), (0.03, 0.03)], 7, 'cloth', hexa('#2c2826')).move(*tail[-1])]
    # 紅繩和銅鈴
    a = np.linspace(0, 2 * np.pi, 19)
    out += [tube(np.column_stack([np.cos(a) * 0.40, 0.86 + 0 * a + np.sin(a) * 0.10, 1.03 + np.sin(a) * 0.40]), 0.024, 6, 'cloth', hexa(LACQUER), caps=None), lathe([(0.0, 0.0), (0.04, -0.01), (0.055, -0.09), (0.075, -0.13), (0.0, -0.12)], 9, 'gloss', hexa(GOLD)).move(0, 0.79, 0.64)]
    return join(out).on_vertices()


def buffalo_head():
    """水牛的頭：原點在脖子根部，頭往 +y、往下伸"""
    def shape(p):
        d = limb(p, (0, 0.0, 0.0), (0, 0.42, -0.14), 0.26, 0.21)
        d = weld(d, limb(p, (0, 0.42, -0.10), (0, 0.86, -0.50), 0.225, 0.135), 0.12)
        d = weld(d, ball(p, (0, 0.92, -0.57), (0.165, 0.14, 0.125)), 0.08)
        for x in (-1, 1):
            d = weld(d, ball(p, (x * 0.15, 0.55, -0.10), (0.07, 0.09, 0.07)), 0.05)
        return d
    g = sc.carve(shape, (-0.45, -0.35, -0.85), (0.45, 1.2, 0.35), 0.05, 'cloth')
    g = sc.dye(g, lambda p, n: blend(smooth(0.80, 0.90, p[:, 1]), hexa(HIDE) * (0.90 + 0.15 * kit.N0(p, 2.6, 2))[:, None], hexa('#4a3f3d')))
    out = [g]
    for x in (-1, 1):
        # 彎彎的大角：往外、往後、往上收
        q = spline(np.array([(x * 0.14, 0.36, 0.08), (x * 0.42, 0.30, 0.12), (x * 0.68, 0.10, 0.20), (x * 0.72, -0.18, 0.36), (x * 0.54, -0.36, 0.50)]), 16)
        out.append(tube(q, np.linspace(0.088, 0.012, 16), 8, 'gloss', hexa('#5a5450'), caps=None, squash=0.7))
        ear = np.array([[(x * (0.19 + 0.30 * t), 0.30 - 0.02 * t, -0.02 - 0.05 * t + s * 0.085 * np.sin(np.pi * min(t * 1.15 + 0.12, 1.0))) for s in (-1, 1)] for t in np.linspace(0, 1, 7)])
        e = surface(ear, 'cloth', tint=hexa(HIDE) * 0.95)
        out.append(both(e, 0.8))
        out += [ball_at((x * 0.185, 0.60, -0.10), 0.042, 'gloss', 0.05), ball_at((x * 0.196, 0.625, -0.085), 0.012, 'glow', 0.9, 1), ball_at((x * 0.07, 1.03, -0.55), (0.03, 0.02, 0.026), 'cloth', 0.05, 1)]
    # 嘴邊叼著一撮草
    out.append(town.tuft(0.30, 5, '#8fae58', 9).turn(np.pi / 2, 1).move(0.02, 0.98, -0.66))
    return join(out).on_vertices()


def ball_at(c, r, layer, tint, level=2):
    p, f = kit.ico(level)
    return mesh(p * r + np.asarray(c, float), f, layer, 90, tint)


def egret(seed=0):
    """白鷺鷥：站在牛背上"""
    g = [mesh(kit.ico(3)[0] * V(0.085, 0.17, 0.095) + V(0, -0.02, 0.40), kit.ico(3)[1], 'cloth', 90, 1.0)]
    neck = spline(np.array([(0, 0.10, 0.44), (0, 0.20, 0.52), (0, 0.13, 0.64), (0, 0.17, 0.76)]), 14)
    g.append(tube(neck, np.linspace(0.044, 0.028, 14), 8, 'cloth', 1.0, caps='cloth', up=(1, 0, 0)))
    g += [mesh(kit.ico(2)[0] * V(0.036, 0.058, 0.038) + V(0, 0.19, 0.77), kit.ico(2)[1], 'cloth', 90, 1.0), lathe([(0.0, 0.17), (0.007, 0.10), (0.014, 0.0)], 6, 'gloss', hexa('#d9a73a'), 60).turn(-np.pi / 2 - 0.12, 0).move(0, 0.235, 0.765)]
    for x in (-1, 1):
        g += [tube(np.array([(x * 0.03, 0.0, 0.33), (x * 0.035, 0.03, 0.17), (x * 0.03, 0.0, 0.0)]), 0.008, 5, 'cloth', 0.12, caps=None), ball_at((x * 0.032, 0.205, 0.78), 0.008, 'gloss', 0.03, 1)]
    tail = np.array([[(x * (0.03 + 0.03 * t), -0.14 - 0.14 * t, 0.40 - 0.07 * t) for x in (-1, 1)] for t in np.linspace(0, 1, 4)])
    g.append(both(up(surface(tail, 'cloth', tint=1.0)), 0.8))
    return join(g).on_vertices()


# ── 棋盤 ──
RED, BLACK = '#b5281e', '#25211f'


def piece(text, red=True, r=0.52, h=0.42, horse=False):
    """木頭棋子：圓圓鼓鼓的一塊，刻著紅字或黑字。底面在 z = 0，字從 -y 那邊看是正的"""
    ink = hexa(RED if red else BLACK)
    wood = timber('#d2a670')
    g = [lathe([(r * 0.90, 0.0), (r * 0.985, h * 0.14), (r * 1.0, h * 0.42), (r * 0.985, h * 0.72), (r * 0.93, h * 0.93), (r * 0.86, h), (0.0, h)], 40, 'wood', wood, 50)]
    a = np.linspace(0, 2 * np.pi, 41)
    for q, w in ((0.80, 0.017), (0.72, 0.010)):
        g.append(tube(np.column_stack([np.cos(a) * r * q, np.sin(a) * r * q, 0 * a + h + 0.001]), w, 5, 'clay', ink, caps=None))
    if horse:
        g.append(steed(0.80).move(0, 0, h))
    else:
        t = rig.letters(text, r * 1.02, tint='#ffffff', bold=0.016)
        t.tint[:] = ink
        g.append(t.turn(-np.pi / 2, 0).move(0, 0, h + 0.004))
    return join(g).on_vertices()


def steed(s=0.8):
    """棋子上的馬頭：青玉雕的，臉朝 +y"""
    def shape(p):
        d = chain(p, np.array([(0, -0.10, 0.0), (0, -0.16, 0.26), (0, -0.06, 0.52), (0, 0.06, 0.70)]), [0.34, 0.27, 0.21, 0.19], 0.10)
        d = weld(d, limb(p, (0, 0.02, 0.76), (0, 0.40, 0.56), 0.19, 0.115), 0.08)
        d = weld(d, ball(p, (0, 0.44, 0.53), (0.115, 0.10, 0.10)), 0.05)
        d = weld(d, ball(p, (0, 0.10, 0.60), (0.14, 0.17, 0.15)), 0.06)          # 臉頰
        for x in (-1, 1):
            d = weld(d, limb(p, (x * 0.09, -0.06, 0.88), (x * 0.11, -0.08, 1.04), 0.055, 0.015), 0.03)
        for i in range(7):                                                         # 一束一束的鬃毛
            t = i / 6
            d = weld(d, ball(p, (0, -0.34 + 0.24 * t, 0.12 + 0.76 * t), (0.075, 0.12, 0.085)), 0.02)
        return d
    g = sc.carve(shape, (-0.45, -0.6, -0.04), (0.45, 0.7, 1.15), 0.042, 'gloss')

    def col(p, n):
        mane = smooth(-0.16, -0.24, p[:, 1] - 0.30 * (p[:, 2] - 0.3)) * smooth(0.13, 0.07, np.abs(p[:, 0]))
        c = hexa('#7fbf9c') * (0.72 + 0.34 * smooth(0, 1, p[:, 2]) + 0.12 * kit.N0(p, 2.5, 2))[:, None]
        return blend(mane, c, hexa('#3f7a62'))
    g = sc.dye(g, col)
    return join([g, lathe([(0.0, 0.03), (0.40, 0.03), (0.42, 0.0)], 20, 'gloss', hexa(GOLD) * 0.8), *[ball_at((x * 0.155, 0.17, 0.74), 0.030, 'gloss', 0.04, 1) for x in (-1, 1)], *[ball_at((x * 0.055, 0.52, 0.56), 0.016, 'gloss', 0.05, 1) for x in (-1, 1)]]).scale(s)


def fist(p, c):
    """手：手掌加上彎著的四根手指和大拇指"""
    d = weld(ball(p, c + V(0, -0.36, 0.0), (0.19, 0.20, 0.13)), limb(p, c + V(0, 0.05, 0), c + V(0, -0.30, 0), 0.13, 0.13), 0.10)
    for i in range(4):
        x = (i - 1.5) * 0.095
        d = weld(d, limb(p, c + V(x, -0.44, 0.03), c + V(x * 0.9, -0.62, -0.03), 0.055, 0.045), 0.025)
    return weld(d, limb(p, c + V(0.15, -0.32, 0.06), c + V(0.14, -0.55, 0.09), 0.055, 0.045), 0.04)


def sage(seed=0, robe='#4f8f78', trim='#d9b25a', skin='#d9a07a'):
    """下棋的老神仙：上了釉的大陶偶，盤腿坐著，一手摸鬍子。臉朝 -y，坐著大約 3.4 公尺高"""
    side = 1 if seed % 2 else -1

    def body(p):
        d = ball(p, (0, 0.05, 0.42), (1.72, 1.35, 0.55))
        for x in (-1, 1):
            d = weld(d, limb(p, (x * 1.15, -0.45, 0.42), (x * 0.25, -1.05, 0.34), 0.44, 0.32), 0.25)
        d = weld(d, limb(p, (0, 0.20, 0.7), (0, 0.10, 1.95), 0.92, 0.52), 0.35)
        d = weld(d, limb(p, (-0.62, 0.10, 1.90), (0.62, 0.10, 1.90), 0.36, 0.36), 0.25)
        fold = 0.045 * np.sin(np.arctan2(p[:, 0], -p[:, 1]) * 11 + 3 * kit.N0(p, 0.7, 2)) * smooth(2.0, 0.6, p[:, 2])
        return d + fold

    def sleeve(p, a, b, c):
        d = limb(p, a, b, 0.36, 0.33)
        d = weld(d, limb(p, b, c, 0.33, 0.30), 0.12)
        return weld(d, limb(p, (b + c) / 2, (b + c) / 2 - V(0, 0, 0.55), 0.25, 0.10), 0.2)
    s = -side
    arms = [(V(s * 0.75, 0.05, 1.90), V(s * 1.10, -0.50, 1.35), V(s * 0.30, -0.98, 1.62)), (V(-s * 0.75, 0.05, 1.90), V(-s * 1.15, -0.50, 1.25), V(-s * 0.80, -1.30, 1.05))]

    def shape(p):
        d = body(p)
        for q in arms:
            d = weld(d, sleeve(p, *q), 0.22)
        return d
    g = sc.carve(shape, (-2.0, -1.8, -0.05), (2.0, 1.7, 2.5), 0.10, 'gloss')

    def col(p, n):
        c = hexa(robe) * (0.72 + 0.34 * smooth(0, 2.2, p[:, 2]) + 0.16 * kit.N0(p, 1.1, 2))[:, None]
        # 領子、下襬滾一圈金邊
        hem = smooth(0.20, 0.13, p[:, 2])
        neck = smooth(0.05, 0.0, np.abs(np.abs(p[:, 0]) - 0.16 - 0.28 * (p[:, 2] - 1.2)) - 0.075) * smooth(1.05, 1.25, p[:, 2]) * (n[:, 1] < -0.2) * smooth(2.25, 2.1, p[:, 2])
        cuff = np.zeros(len(p))
        for _, b_, c_ in arms:
            d_ = unit(c_ - b_)
            t = (p - c_) @ d_
            cuff = np.maximum(cuff, smooth(-0.02, 0.05, t) * smooth(0.62, 0.52, np.linalg.norm(p - c_, axis=1)))
        return blend(np.clip(hem + neck + cuff, 0, 1), c, hexa(trim))
    parts = [sc.dye(g, col)]

    def head(p):
        d = ball(p, (0, -0.02, 2.72), (0.44, 0.46, 0.50))
        d = weld(d, ball(p, (0, -0.06, 3.02), (0.34, 0.36, 0.30)), 0.15)          # 高高的額頭
        d = weld(d, ball(p, (0, -0.48, 2.66), (0.085, 0.10, 0.10)), 0.06)
        for x in (-1, 1):
            d = weld(d, ball(p, (x * 0.24, -0.36, 2.58), (0.14, 0.12, 0.12)), 0.08)
            d = weld(d, ball(p, (x * 0.45, 0.02, 2.66), (0.06, 0.11, 0.20)), 0.04)
        return d
    h = sc.carve(head, (-0.65, -0.75, 2.05), (0.65, 0.6, 3.5), 0.055, 'gloss')
    parts.append(sc.dye(h, lambda p, n: blend(0.55 * smooth(0.13, 0.02, np.hypot(np.abs(p[:, 0]) - 0.24, p[:, 2] - 2.58)) * (p[:, 1] < -0.3), hexa(skin) * (1 + 0.06 * kit.N0(p, 2, 2))[:, None], hexa('#c8553f'))))
    white = hexa('#f3f0e6')

    def beard(p):
        d = chain(p, np.array([(0, -0.42, 2.42), (0, -0.66, 2.10), (0.03 * s, -0.80, 1.72), (0.10 * s, -0.86, 1.30)]), [0.26, 0.24, 0.17, 0.05], 0.12)
        for x in (-1, 1):
            d = weld(d, limb(p, (x * 0.05, -0.50, 2.53), (x * 0.34, -0.52, 2.30), 0.07, 0.03), 0.05)
            d = weld(d, limb(p, (x * 0.38, -0.10, 2.62), (x * 0.24, -0.42, 2.40), 0.09, 0.13), 0.08)
        return d + 0.018 * np.sin(p[:, 0] * 34 + 2 * kit.N0(p, 1.2, 1))
    parts.append(sc.carve(beard, (-0.6, -1.15, 1.15), (0.6, 0.15, 2.85), 0.055, 'cloth', white))
    # 眉毛、眼睛、頭頂的髮髻
    for x in (-1, 1):
        parts.append(tube(spline(np.array([(x * 0.06, -0.47, 2.84), (x * 0.20, -0.48, 2.90), (x * 0.36, -0.40, 2.82), (x * 0.44, -0.40, 2.60)]), 12), np.linspace(0.035, 0.012, 12), 6, 'cloth', white, caps='cloth'))
        parts.append(tube(spline(np.array([(x * 0.09, -0.455, 2.745), (x * 0.17, -0.462, 2.765), (x * 0.26, -0.425, 2.738)]), 8), 0.013, 5, 'cloth', 0.08, caps=None))
    parts += [lathe([(0.0, 3.62), (0.10, 3.60), (0.15, 3.50), (0.10, 3.38), (0.16, 3.30), (0.30, 3.24)], 14, 'cloth', white * 0.98).move(0, 0.08, 0), tube(np.array([(-0.26, 0.08, 3.40), (0.26, 0.08, 3.42)]), 0.025, 7, 'gloss', hexa(GOLD))]
    # 手：一隻摸鬍子，一隻捏著棋子
    for q, hold in zip(arms, (False, True)):
        c = q[2]
        parts.append(sc.carve(lambda p, c=c: fist(p, c), c - V(0.6, 0.85, 0.5), c + V(0.6, 0.4, 0.5), 0.045, 'gloss', hexa(skin)))
        if hold:
            parts.append(piece('炮' if seed % 2 else '砲', seed % 2 == 1, 0.34, 0.19).turn(0.35, 0).move(*(c + V(0, -0.78, -0.02))))
    # 坐墊
    parts.append(lathe([(1.75, 0.0), (1.90, 0.07), (1.90, 0.20), (1.72, 0.28), (0.0, 0.28)], 40, 'cloth', hexa('#9c3b34'), 70).move(0, 0.05, -0.18))
    return join(parts).on_vertices()


# ── 竹匾 ──
def tray(r=1.7, sag=0.19, seed=0, tint=CANE, tea=True):
    """曬茶的大竹匾：編出來的底、一圈厚厚的邊；中間往下凹"""
    n = 21
    x = np.linspace(-1, 1, n) * r
    X, Y = np.meshgrid(x, x, indexing='ij')
    # 方格拉成圓的
    u, v_ = X / r, Y / r
    cx, cy = u * np.sqrt(1 - v_ ** 2 / 2) * r, v_ * np.sqrt(1 - u ** 2 / 2) * r
    rho2 = (cx ** 2 + cy ** 2) / r ** 2
    P = np.stack([cx, cy, -sag * (1 - rho2)], -1)
    g = up(surface(P, 'cloth', np.stack([cx, cy], -1) * 1.1))
    i, j = np.meshgrid(np.arange(n), np.arange(n), indexing='ij')
    weave = np.where((i // 1 + j // 1) % 2, 1.12, 0.84)
    g.tint = (hexa(tint)[None, None] * (weave * (1 + 0.08 * kit.N0(P, 1.3, 2)))[..., None]).reshape(-1, 3)
    a = np.linspace(0, 2 * np.pi, 49)
    ring = np.column_stack([np.cos(a) * r, np.sin(a) * r, 0 * a])
    out = [both(g, 0.62), tube(ring + Z * 0.02, 0.062, 8, 'gloss', hexa(tint) * 0.80, caps=None), tube(ring * [0.985, 0.985, 1] + Z * 0.085, 0.045, 7, 'gloss', hexa(tint) * 0.95, caps=None)]
    for k in range(0, 48, 3):
        q = ring[k]
        out.append(beam(q * 1.03 + Z * -0.03, q * 1.0 + Z * 0.12, 0.05, 0.02, seed=k, base='#a5834f', cuts=1, bevel=0.004))
    if tea:
        rng = np.random.default_rng(seed)
        k = 150
        th, q = rng.uniform(0, 2 * np.pi, k), r * np.sqrt(rng.uniform(0.42, 0.90, k))
        at = np.column_stack([np.cos(th) * q, np.sin(th) * q, -sag * (1 - (q / r) ** 2) + 0.012])
        out.append(leaves(at, np.tile(Z, (k, 1)), 0.11, '#5f7a3a', seed, 0.0))
    return join(out).on_vertices()


def cane(path, r=0.07, tint=CANE2, seed=0, every=0.55):
    """一根竹竿：一節一節"""
    path = np.asarray(path, float)
    s = np.linalg.norm(path[-1] - path[0])
    n = max(1, int(s / every))
    rng = np.random.default_rng(seed)
    col = hexa(tint) * rng.uniform(0.88, 1.1)
    q = np.linspace(0, 1, n * 4 + 1)
    p = path[0] + (path[-1] - path[0]) * q[:, None]
    k = np.arange(len(q)) % 4
    rad = r * np.where(k == 0, 1.16, np.where(k == 2, 0.96, 1.0))
    g = tube(p, rad, 8, 'gloss', col, caps='wood', seed=seed)
    return g.on_vertices()


# ── 鹿威し ──
def trough(long=4.6, r=0.52, wall=0.42, seed=0):
    """剖開的大竹筒，中心在轉軸、朝 ±y 伸出去；-y 那一頭有竹節擋著"""
    y = np.linspace(-long / 2, long / 2, 13)
    a = np.linspace(-np.pi * 0.5, np.pi * 0.5, 15) * 1.0
    inner = lambda q: np.stack([np.sin(a) * q, -np.cos(a) * q + q * 0 + 0], -1)
    out = []
    col = hexa('#b6bf62')
    pith = timber('#cdb67e')
    A, B = inner(r), inner(r + 0.075)
    base = r          # 內側最低的地方是 z = 0
    gi = np.stack([np.stack([np.tile(A[:, 0], 1), np.full(15, q), A[:, 1] + base], -1) for q in y])
    go = np.stack([np.stack([B[:, 0], np.full(15, q), B[:, 1] + base], -1) for q in y])
    k = np.linspace(0, long, 13)
    p = surface(gi, 'wood', np.stack(np.broadcast_arrays(k[:, None] * 0.6, a[None] * 0.3), -1), pith)
    if (p.n * (V(0, 0, base) - p.p) * [1, 0, 1]).sum() < 0:
        p.f, p.n = p.f[:, ::-1], -p.n
    o = surface(go, 'gloss', tint=col)
    if (o.n * (o.p - V(0, 0, base)) * [1, 0, 1]).sum() < 0:
        o.f, o.n = o.f[:, ::-1], -o.n
    o.tint = o.tint * (0.82 + 0.25 * kit.N0(o.p * [1, 0.3, 1] + seed, 1.6, 2))[:, None]
    out += [p, o]
    for x in (-1, 1):
        out.append(tube(np.column_stack([np.full(13, x * (r + 0.037)), y, np.full(13, base)]), 0.042, 7, 'gloss', col * 0.95, caps='wood'))
    # 竹節：外面一圈一圈鼓起來
    for q in np.arange(-long / 2 + 0.35, long / 2, 0.95):
        out.append(tube(np.column_stack([np.sin(a) * (r + 0.085), np.full(15, q), -np.cos(a) * (r + 0.085) + base]), 0.032, 6, 'gloss', col * 0.7, caps=None))
    # 後面的竹節（擋板）
    disc = np.vstack([np.column_stack([np.sin(a) * (r + 0.02), 0 * a, -np.cos(a) * (r + 0.02) + base]), [(0, 0, base)]])
    f = np.column_stack([np.arange(14), np.arange(1, 15), np.full(14, 15)])
    for yy, s in ((-long / 2 + 0.10, 1), (-long / 2 - 0.0, -1)):
        e = Part(disc + V(0, yy, 0), f, np.tile(V(0, s, 0), (16, 1)), disc[:, [0, 2]], 'wood', pith * 0.92)
        n = np.cross(e.p[e.f[0, 1]] - e.p[e.f[0, 0]], e.p[e.f[0, 2]] - e.p[e.f[0, 0]])
        if n[1] * s < 0:
            e.f = e.f[:, ::-1]
        out.append(kit.fix(e))
    out.append(tube(np.array([(-r - 0.35, 0, -0.13), (r + 0.35, 0, -0.13)]), 0.06, 9, 'wood', hexa(DARK), caps='wood'))
    return join(out)


def trough_solid(long=4.6, r=0.52):
    """竹筒的碰撞：內側的圓弧、外側、後面的擋板。回傳 (p, f, 材質)"""
    s = lane.Solid()
    a = np.linspace(-np.pi * 0.5, np.pi * 0.5, 13)
    y = np.linspace(-long / 2, long / 2, 7)
    g = np.stack([np.stack([np.sin(a) * r, np.full(13, q), -np.cos(a) * r + r], -1) for q in y])
    rig.skin(s, g, 'wood', V(0, 0, -99))
    rig.hull(s, np.array([(x, y_, z) for y_ in (-long / 2 - 0.02, -long / 2 + 0.10) for x, z in ((-r, r), (r, r), (-r * 0.75, 0.10), (r * 0.75, 0.10), (0, -0.05))]), 'rail', 60)
    for x in (-1, 1):
        rig.cube(s, (min(x * r, x * (r + 0.08)), -long / 2, r * 0.55), (max(x * r, x * (r + 0.08)), long / 2, r + 0.03), 'rail')
    return s


def cradle(at, yaw, foot, r=0.52, drop=0.0):
    """竹筒的架子：兩根柱子，中間一根軸。`at` 是轉軸的位置"""
    g = []
    d = kit.rot(yaw) @ V(1, 0, 0)
    for s in (-1, 1):
        p = at + d * s * (r + 0.28)
        g.append(cane(np.array([p + Z * 0.42, V(p[0], p[1], foot(p[0], p[1]) - 0.5)]), 0.085, CANE2, int(abs(at[0] * 7)) + s))
        e = kit.rot(yaw) @ V(0, 1, 0)
        for q in (-1, 1):
            b = p + e * q * 0.75
            g.append(cane(np.array([p - Z * 0.15, V(b[0], b[1], foot(b[0], b[1]) - 0.4)]), 0.05, CANE2, 5 + q))
    return join(g).on_vertices()


# ── 鯉魚 ──
def carp(long=2.6, seed=0, gold='#f0b440', red='#d8452a', leap=0.0, gape=0.0):
    """大錦鯉：紅白的鱗片、金色的鰭。中心在原點、頭朝 +y。`leap`：身體往上彎多少"""
    s = long / 2.6
    y = np.array([-1.18, -0.85, -0.45, 0.0, 0.45, 0.82, 1.08])
    c = np.column_stack([0.05 * np.sin(y * 2.2) * smooth(1.0, 0.2, y), y, leap * (y * y - 0.35) * -1.0 + 0 * y])
    rad = np.array([0.10, 0.20, 0.34, 0.41, 0.40, 0.31, 0.17])

    def shape(p):
        q = p * [1.34, 1, 1]
        d = chain(q, c * [1.34, 1, 1], rad, 0.10)
        for x in (-1, 1):
            d = weld(d, ball(q, (x * 0.31, 0.78, 0.09 + c[5, 2]), (0.07, 0.10, 0.08)), 0.05)
        if gape:
            d = weld(d, limb(p, (0, 1.0, c[6, 2]), (0, 1.20, c[6, 2] + 0.05), gape + 0.05, gape + 0.075), 0.06)
            d = sc.cut(d, limb(p, (0, 0.92, c[6, 2] - 0.02), (0, 1.5, c[6, 2] + 0.12), gape * 0.8, gape * 1.05), 0.02)
        return d
    g = sc.carve(shape, (-0.55, -1.45, -0.75 - leap), (0.55, 1.4, 0.75 + leap), 0.05, 'gloss')

    def col(p, n):
        ang = np.arctan2(p[:, 0], p[:, 2] - np.interp(p[:, 1], y, c[:, 2]))
        row = p[:, 1] * 8.5
        k = np.floor(row)
        cell = np.mod(ang * 3.4 + 0.5 * np.mod(k, 2), 1) - 0.5
        scale_ = smooth(0.50, 0.34, np.hypot(cell, (row - k - 0.62) * 0.9))
        patch = smooth(-0.05, 0.12, kit.N0(p + seed * 3.0, 0.95, 2) + 0.28 * n[:, 2])
        body = blend(patch, hexa('#fff3e2'), hexa(red))
        head_ = smooth(0.60, 0.72, p[:, 1])
        body = body * (0.74 + 0.34 * scale_ * (1 - head_) + 0.30 * head_)[:, None]
        body = blend(0.35 * (1 - scale_) * (1 - head_), body, hexa(gold))
        body = blend(smooth(0.0, -0.55, n[:, 2]) * 0.7, body, hexa('#fff6e6'))
        if gape:
            r_ = np.hypot(p[:, 0], p[:, 2] - c[6, 2] - 0.03)
            body = blend(smooth(gape * 1.12, gape * 0.98, r_) * (p[:, 1] > 0.86) * (p[:, 1] < 1.27), body, hexa('#8f2a2a') * 0.8)
            body = blend(smooth(1.20, 1.26, p[:, 1]), body, hexa('#f2a58a'))
        return body
    out = [sc.dye(g, col)]
    fin = hexa(gold)

    def ray_fin(root, tip, k=9, tint=fin):
        """鰭：從一條根部的線拉到另一條邊，上面有一根一根的骨"""
        t = np.linspace(0, 1, 5)[:, None, None]
        root, tip = resample(np.asarray(root, float), n=k * 2 + 1), resample(spline(np.asarray(tip, float), 25), n=k * 2 + 1)
        q = root[None] * (1 - t) + tip[None] * t
        side = unit(np.cross(tip[-1] - tip[0], tip.mean(0) - root.mean(0)))
        q = q + side * (0.045 * np.sin(np.pi * t) * np.sin(np.linspace(0, 5.5, k * 2 + 1))[None, :, None])      # 軟軟的，不是一片平板
        q[-1] += unit(tip - root) * (0.022 * np.cos(np.arange(k * 2 + 1) * np.pi))[:, None]              # 邊緣一齒一齒
        f = surface(q, 'gloss', tint=tint)
        rib = np.tile(np.where(np.arange(k * 2 + 1) % 2, 0.72, 1.12), 5)
        f.tint = f.tint * (rib * np.repeat(np.linspace(0.8, 1.15, 5), k * 2 + 1))[:, None]
        f.uv = f.uv * 0.4
        return both(f, 0.9)
    cz = lambda q: float(np.interp(q, y, c[:, 2]))
    top = lambda q: cz(q) + float(np.interp(q, y, rad))
    out.append(ray_fin([(0, q, top(q) - 0.05) for q in (0.40, 0.1, -0.2, -0.55)], [(0, 0.24, top(0.2) + 0.34), (0, -0.05, top(0) + 0.42), (0, -0.40, top(-0.4) + 0.30), (0, -0.78, top(-0.7) + 0.16)]))
    out.append(ray_fin([(0, -1.10, cz(-1.1) + q) for q in (0.10, 0.03, -0.03, -0.10)], [(0.10, -1.86, cz(-1.18) + 0.66), (0.02, -1.50, cz(-1.18) + 0.16), (0.02, -1.50, cz(-1.18) - 0.16), (0.10, -1.82, cz(-1.18) - 0.58)], 11))
    for x in (-1, 1):
        out.append(ray_fin([(x * 0.27, 0.52, cz(0.5) - 0.16), (x * 0.28, 0.42, cz(0.4) - 0.22), (x * 0.26, 0.32, cz(0.3) - 0.25)], [(x * 0.74, 0.46, cz(0.4) - 0.30), (x * 0.80, 0.16, cz(0.2) - 0.42), (x * 0.52, -0.02, cz(0) - 0.46)], 7))
        out.append(ray_fin([(x * 0.16, -0.30, cz(-0.3) - 0.32), (x * 0.15, -0.44, cz(-0.4) - 0.30)], [(x * 0.40, -0.52, cz(-0.5) - 0.56), (x * 0.26, -0.72, cz(-0.7) - 0.48)], 5))
        e = V(x * 0.262, 0.80, cz(0.8) + 0.10)
        out += [ball_at(e, (0.055, 0.085, 0.085), 'gloss', hexa(GOLD)), ball_at(e + V(x * 0.03, 0.012, 0.004), (0.038, 0.05, 0.05), 'gloss', 0.03), ball_at(e + V(x * 0.060, 0.03, 0.022), 0.014, 'glow', 1.0, 1)]
        for k, (dy, l) in enumerate(((0.0, 0.42), (-0.07, 0.28))):
            q = spline(np.array([(x * 0.11, 1.14 + dy, cz(1.05) - 0.08), (x * (0.20 + 0.3 * l), 1.24 + dy, cz(1.05) - 0.20), (x * (0.30 + 0.5 * l), 1.10 + dy, cz(1.0) - 0.20 - 0.4 * l)]), 9)
            out.append(tube(q, np.linspace(0.022, 0.006, 9), 5, 'gloss', fin * 0.9, caps=None))
    a = np.linspace(0, 2 * np.pi, 13)
    if gape:
        a = np.linspace(0, 2 * np.pi, 25)
        r_ = gape + 0.045
        out.append(tube(np.column_stack([np.cos(a) * r_, 1.21 - 0.05 * np.sin(a), cz(1.08) + 0.05 + np.sin(a) * r_]), 0.046, 8, 'gloss', hexa('#eda085'), caps=None))
    else:
        out.append(tube(np.column_stack([np.cos(a) * 0.075, 1.235 + 0 * a, cz(1.05) - 0.02 + np.sin(a) * 0.06]), 0.026, 6, 'gloss', hexa('#e8937a'), caps=None))
    return join(out).scale(s)


# ── 龍門 ──
def coil(path, r=0.24, seed=0, body='#2f8f7f', belly='#e8c76a'):
    """盤在柱子上的龍：身體是一節一節的鱗，背上一排金色的鬃。`path` 從尾巴到脖子"""
    path = resample(spline(np.asarray(path, float), step=0.12), step=0.13)
    n = len(path)
    t = np.linspace(0, 1, n)
    rad = r * np.clip(np.interp(t, [0, 0.12, 0.45, 0.9, 1], [0.12, 0.45, 1.0, 1.0, 0.86]), 0.05, 1)
    d = unit(np.gradient(path, axis=0))
    axis = path * [0, 0, 1] + (path * [1, 1, 0]).mean(0)          # 柱子
    away = unit((path - axis) * [1, 1, 0] - d * (((path - axis) * [1, 1, 0]) * d).sum(-1, keepdims=True))
    side = np.cross(d, away)
    a = np.linspace(0, 2 * np.pi, 13)
    g = path[:, None] + (away[:, None] * np.cos(a)[None, :, None] + side[:, None] * np.sin(a)[None, :, None]) * rad[:, None, None]
    s = surface(g, 'gloss')
    if ((s.p - np.repeat(path, 13, 0)) * s.n).sum() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    i, j = np.meshgrid(np.arange(n), np.arange(13), indexing='ij')
    k = smooth(0.35, -0.25, np.cos(a))[None] * np.ones((n, 1))
    s.tint = (blend(k, hexa(body) * 1.0, hexa(belly)) * np.where((i + j) % 2, 1.12, 0.72)[..., None]).reshape(-1, 3)
    out = [s]
    for q in range(3, n - 2, 2):
        h = 0.20 * rad[q] / r + 0.05
        p = path[q] + away[q] * rad[q] * 0.9
        out.append(tube(np.array([p, p + away[q] * h * 0.6 - d[q] * h * 0.25, p + away[q] * h - d[q] * h * 0.8]), [0.045, 0.030, 0.004], 5, 'gloss', hexa(GOLD), caps=None))
    return join(out), path[-1], d[-1], away[-1]


def dragon_head(s=0.34):
    """龍頭（用舞龍的頭縮小、換成青金色）：脖子在原點、臉朝 -y，嘴巴張開"""
    def low(p):
        d = limb(p, (0, 0.30, -0.45), (0, -1.55, -0.62), 0.62, 0.42)
        d = weld(d, ball(p, (0, -1.62, -0.56), (0.55, 0.42, 0.22)), 0.15)
        d = weld(d, limb(p, (0, 0.95, 0.05), (0, 0.10, -0.05), 0.85, 0.80), 0.4)
        return sc.cut(d, sc.block(p, (0, -1.55, 0.40), (0.62, 1.35, 0.72), 0.12), 0.08)
    jaw = sc.dye(sc.carve(low, (-1.1, -2.4, -1.4), (1.1, 2.0, 1.2), 0.11, 'gloss'), lambda p, n: blend(np.maximum(smooth(-0.55, -0.85, p[:, 2]), 0), blend(smooth(0.3, 0.8, n[:, 2]) * (p[:, 1] < -0.3) * (np.abs(p[:, 0]) < 0.6), np.tile(hexa('#2f8f7f'), (len(p), 1)), hexa('#a5262e')), hexa('#e8c76a')))
    g = [lm.dragon_top().turn(-0.16, 0).move(0, 0, 0.42), jaw]
    for x in (-1, 1):
        for y, l in ((-1.75, 0.36), (-1.30, 0.24), (-0.90, 0.22)):
            g.append(lathe([(0.07, -0.03), (0.055, l * 0.35), (0.0, l)], 7, 'gloss', hexa('#fff6e2'), 80).move(x * (0.36 if y < -1.5 else 0.50), y, -0.42))
    tongue = spline(np.array([(0, -0.7, -0.38), (0, -1.5, -0.32), (0, -2.15, -0.36), (0, -2.45, -0.14)]), 10)
    g.append(tube(tongue, np.linspace(0.20, 0.07, 10), 7, 'gloss', hexa('#d8484a'), squash=0.35, caps='gloss'))
    g.append(lm.flames((0, -1.75, -0.85), V(0, -0.45, -0.85), V(1, 0, 0), 7, 0.62, 1.1, 41))
    g = join(g)
    red = (g.tint[:, 0] > 0.6) & (g.tint[:, 1] < 0.35) & (g.p[:, 2] > 0.1)
    g.tint[red] = hexa('#2f8f7f') * (g.tint[red][:, :1] / 0.98) * 1.1
    g.layer[g.layer == kit.LAYER['glow']] = kit.LAYER['gloss']
    return g.scale(s)


def dragon_gate(wide=7.6, high=5.2):
    """龍門：三開間的大牌樓，中間兩根柱子各盤著一條龍，一起追門楣底下的火珠"""
    base = town.gate(wide, high, '龍門')
    q = base.p[base.f].mean(1)
    lamp = (np.abs(np.abs(q[:, 0]) - wide * 0.27) < 0.5) & (q[:, 2] < high - 0.44) & (np.abs(q[:, 1]) < 0.45)
    g = [base.only(~lamp)]
    ball_ = V(0, -0.55, high - 1.35)
    for s in (-1, 1):
        x = s * wide / 2
        t = np.linspace(0, 1, 40)
        a = t * 2 * np.pi * 2.1 * s + np.pi * 0.5
        rr = 0.17 + 0.25
        body = np.column_stack([x + np.cos(a) * rr, np.sin(a) * rr, 0.35 + t * (high - 1.75)])
        end = body[-1]
        neck = np.array([end + V(-s * 0.25, -0.35, 0.34), end + V(-s * 0.72, -0.74, 0.52), end + V(-s * 1.15, -0.92, 0.42)])
        part, tip, d, _ = coil(np.vstack([body, neck]), 0.23, 3 + s)
        g.append(part)
        look = unit((ball_ - tip) * [1, 1, 0])
        g.append(dragon_head(0.40).turn(float(np.arctan2(look[0], -look[1]))).move(*(tip + d * 0.06)))
    g.append(lm.pearl(0.5).move(*ball_))
    return join(g).on_vertices()


# ── 油紙傘 ──
def flower(size=0.2, tint='#fff1e6', heart='#e8b23c'):
    """畫在傘面上的梅花（平的，朝 +z）"""
    g = []
    a = np.linspace(0, 2 * np.pi, 11)[:-1]
    for k in range(5):
        q = k * 2 * np.pi / 5
        c = V(np.cos(q), np.sin(q), 0) * size * 0.52
        ring = c + np.column_stack([np.cos(a), np.sin(a), 0 * a]) * size * 0.40
        p = np.vstack([ring, [c]]) + Z * 0.0016 * k
        f = np.column_stack([np.arange(10), (np.arange(10) + 1) % 10, np.full(10, 10)])
        g.append(Part(p, f, np.tile(Z, (11, 1)), p[:, :2], 'clay', hexa(tint)))
        g[-1].tint[-1] *= 0.86
    ring = np.column_stack([np.cos(a), np.sin(a), 0 * a + 0.004]) * [size * 0.17, size * 0.17, 1]
    g.append(Part(np.vstack([ring, [(0, 0, 0.004)]]), f, np.tile(Z, (11, 1)), np.zeros((11, 2)), 'clay', hexa(heart)))
    out = join(g)
    out.film[:] = 1
    return out


def dome(q, r, rise=0.075):
    """傘面多高：幾乎是平的，中間稍微高一點"""
    return r * rise * (1 - np.clip(q, 0, 1) ** 1.6)


def parasol(r=1.75, tint='#c23a2c', seed=0, ribs=26, band='#f2e4c6', bloom='#fff1e6', pole=3.0):
    """撐開的大油紙傘：一根一根的竹骨、一圈花。傘面最低的邊在 z = 0"""
    n = ribs * 2
    a = np.linspace(0, 2 * np.pi, n + 1)
    q = np.array([0.05, 0.22, 0.42, 0.60, 0.66, 0.74, 0.80, 0.93, 0.955, 1.0])
    dip = np.where(np.arange(n + 1) % 2, 1.0, 0.0)
    p = np.stack([q[:, None] * r * np.cos(a) * (1 - 0.012 * dip), q[:, None] * r * np.sin(a) * (1 - 0.012 * dip), dome(q, r)[:, None] - 0.012 * dip * q[:, None] * r], -1)
    c = up(surface(p, 'cloth', np.stack([q[:, None] * np.cos(a), q[:, None] * np.sin(a)], -1) * r * 0.8))
    k = np.repeat(q, n + 1)
    c.tint = hexa(tint) * (0.80 + 0.30 * np.tile(dip, len(q)) - 0.10 * (k < 0.3))[:, None]
    for lo, hi in ((0.65, 0.81), (0.94, 0.96)):
        on = (k > lo) & (k < hi)
        c.tint[on] = hexa(band) * (0.86 + 0.14 * np.tile(dip, len(q)))[on][:, None]
    out = [c]
    b = c.copy()
    b.f, b.n = b.f[:, ::-1], -b.n
    b.tint = b.tint * 0.55
    out.append(b.move(0, 0, -0.012))
    for i in range(ribs):
        e = V(np.cos(a[i * 2]), np.sin(a[i * 2]), 0)
        out.append(tube(np.array([e * r * 0.05 + Z * (dome(0.05, r) - 0.035), e * r * 0.6 + Z * (dome(0.6, r) - 0.035), e * r * 1.012 - Z * 0.022]), 0.013, 4, 'wood', hexa(CANE), caps=None))
        if i % 2 == 0:
            out.append(tube(np.array([V(0, 0, -r * 0.42), e * r * 0.55 + Z * (dome(0.55, r) - 0.05)]), 0.012, 4, 'wood', hexa(CANE) * 0.9, caps=None))
    rng = np.random.default_rng(seed)
    for i in range(6):
        q_, w_ = 0.42, i * np.pi / 3 + 0.3
        k_ = flower(0.27 * r / 1.75 * rng.uniform(0.85, 1.15), bloom).turn(rng.uniform(0, 6)).move(q_ * r, 0, 0).turn(w_)
        k_.p[:, 2] = k_.p[:, 2] * 0.5 + dome(np.hypot(k_.p[:, 0], k_.p[:, 1]) / r, r) + 0.010
        out.append(k_)
    out += [lathe([(0.0, 0.20), (0.035, 0.15), (0.055, 0.06), (0.11, 0.03), (0.13, -0.02)], 12, 'gloss', hexa('#2a2320')).move(0, 0, dome(0, r)), lathe([(0.075, 0.0), (0.085, -0.16), (0.05, -0.20)], 10, 'gloss', hexa('#2a2320')).move(0, 0, dome(0, r) - 0.02), lathe([(0.05, 0.10), (0.085, 0.05), (0.085, -0.06), (0.05, -0.10)], 10, 'gloss', hexa('#2a2320')).move(0, 0, -r * 0.42)]
    return join(out).on_vertices()


def parasol_solid(r=1.75):
    """傘面的碰撞：上面會彈，下面是硬的"""
    s = lane.Solid()
    a = np.linspace(0, 2 * np.pi, 25)
    q = np.array([0.0, 0.35, 0.7, 1.0])
    top = np.stack([q[:, None] * r * np.cos(a), q[:, None] * r * np.sin(a), np.repeat(dome(q, r)[:, None], 25, 1)], -1)
    rig.skin(s, top, 'spring', V(0, 0, -99))
    low = np.stack([q[1:, None] * r * np.cos(a), q[1:, None] * r * np.sin(a), np.full((3, 25), -0.06)], -1)
    rig.skin(s, low, 'rail', V(0, 0, 99))
    rig.skin(s, np.stack([top[-1], low[-1]]), 'rail', V(0, 0, 0))
    return s


# ── 水裡的東西 ──
def log_(long=1.7, r=0.27, seed=0):
    """順水漂的木頭，沿著 x 軸"""
    x = np.linspace(-long / 2, long / 2, 7)
    rng = np.random.default_rng(seed)
    g = [tube(np.column_stack([x, 0 * x, 0 * x]), r * (1 + rng.normal(0, 0.035, 7)), 12, 'bark', 0.95, caps='rings', seed=seed)]
    for k in range(2):
        u, a = rng.uniform(-0.3, 0.3) * long, rng.uniform(0.6, 2.5)
        g.append(tube(np.array([(u, np.cos(a) * r * 0.8, np.sin(a) * r * 0.8), (u + 0.1, np.cos(a) * r * 1.7, np.sin(a) * r * 1.7)]), [0.06, 0.05], 7, 'bark', 0.9, caps='rings'))
    g.append(town.tuft(0.22, seed, '#7da64c', 7).move(rng.uniform(-0.4, 0.4), 0, r * 0.95))
    return join(g).on_vertices()


# ── 雲海、遠山 ──
def clouds(lo=66, hi=520, z=-7.0, seed=0, keep=None):
    """圍著整座山的雲海：一團一團鼓起來的白雲。中間（山）的地方不用"""
    r = np.r_[np.arange(0, 100, 4.0), np.geomspace(100, hi, 26)]
    a = np.linspace(0, 2 * np.pi, 145)
    R, A = np.meshgrid(r, a, indexing='ij')
    X, Y = np.cos(A) * R, np.sin(A) * R
    P = np.stack([X, Y], -1)
    puff = np.abs(kit.N0(P + seed, 0.021, 4)) * 6.0 + 2.2 * np.abs(kit.N0(P + seed + 40, 0.062, 3))
    H = z + puff * (0.55 + 0.45 * smooth(30, 120, R)) - 2.2
    g = up(surface(np.stack([X, Y, H], -1), 'snow', np.stack([X, Y], -1) * 0.02))
    g.tint = np.tile(V(1.10, 1.06, 1.02), (len(g.p), 1)) * (0.84 + 0.05 * (g.p[:, 2:3] - z))
    if keep is not None:
        g = g.only(keep(g.p)[g.f].any(1))
    return g.on_vertices()


def peak(r, high, seed=0, near=True):
    """雲海裡冒出來的石峰：直直的岩壁有一道一道的裂縫，山頂和小平台上長著樹"""
    rng = np.random.default_rng(seed)
    n, m = (26, 60) if near else (16, 34)
    t, a = np.linspace(0, 1, n), np.linspace(0, 2 * np.pi, m)
    prof = np.interp(t, [0, 0.18, 0.45, 0.72, 0.86, 0.95, 1.0], [1.20, 1.0, 0.86, 0.68, 0.50, 0.27, 0.02])
    # 一階一階往內縮
    ledge = sum(0.075 * smooth(k - 0.012, k + 0.012, t) for k in rng.uniform(0.25, 0.85, 3))
    lean, flat = rng.normal(0, 0.14, 2), rng.uniform(0.62, 1.0)
    ca, sa = np.cos(a), np.sin(a)
    q = np.stack([ca[None] * np.ones((n, 1)), sa[None] * np.ones((n, 1)), t[:, None] * np.ones((1, m))], -1)
    crack = kit.N0(q * [1, 1, 0.35] * [2.6, 2.6, 1] + seed * 7.7, 1.0, 3)          # 直的紋路
    lump = kit.N0(q * [1, 1, 1.6] + seed * 3.1, 1.1, 3)
    k = (prof * (1 - 1.15 * ledge))[:, None] * (1 + 0.34 * lump) + 0.16 * crack * smooth(1.0, 0.8, t)[:, None]
    k[-1] = k[-1].mean()
    x, y = (ca[None] * k + lean[0] * t[:, None] ** 1.5) * r, (sa[None] * k * flat + lean[1] * t[:, None] ** 1.5) * r
    z = (t[:, None] + 0.05 * lump * smooth(0.2, 0.9, t)[:, None]) * high - high * 0.10
    z[-1] = z[-2].mean() + high * 0.012
    g = surface(np.stack([x, y, z], -1), 'cliff', np.stack(np.broadcast_arrays(a[None] * r * 0.17, t[:, None] * high * 0.10), -1), 1.0)
    c = np.repeat(np.column_stack([lean[0] * t**1.5 * r, lean[1] * t**1.5 * r, t * high]), m, 0)
    if ((g.p - c) * [1, 1, 0] * g.n).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    g.layer2[:] = kit.LAYER['grass']
    green = smooth(0.30, 0.62, g.n[:, 2] + 0.22 * kit.N0(g.p, 2.2 / r, 3) + 0.10 * np.repeat(t, m))
    g.mix = np.clip(green, 0, 1)
    rock_ = np.array([1.75, 1.66, 1.50]) * (0.92 + 0.32 * crack.ravel() + 0.14 * kit.N0(g.p, 3.0 / r, 2))[:, None]
    g.tint = blend(green, rock_, np.array([0.62, 0.86, 0.55]) * (1 + 0.25 * kit.N0(g.p, 4.0 / r, 2))[:, None])
    out = [g]
    # 平台和山頂上的樹：一團一團的
    p = g.p.reshape(n, m, 3)
    top = np.argwhere((g.n[:, 2].reshape(n, m) > 0.42) & (t[:, None] > 0.22))
    rng.shuffle(top)
    for i, j in top[: (46 if near else 16)]:
        s = r * rng.uniform(0.045, 0.085)
        v_, f_ = kit.ico(1)
        v_ = v_ * (1 + 0.22 * kit.N0(v_ * 1.7 + i * 3 + j, 1.0, 2))[:, None] * s * V(1, 1, 0.95)
        b = mesh(v_ + p[i, j] + V(0, 0, s * 0.55), f_, 'leaf', 80, hexa('#5f7f48') * rng.uniform(0.7, 1.15))
        b.tint = b.tint * (0.55 + 0.55 * smooth(-0.6, 0.8, b.n[:, 2]))[:, None]
        out.append(b)
    return join(out).on_vertices()
