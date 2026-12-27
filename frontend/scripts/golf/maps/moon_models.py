"""月球基地的東西：登月艇、太空人、月兔、太陽能板、居住艙、天線碗、溫室、電磁砲、太空電梯……尺寸都是公尺，原點在底部中間，正面朝 -y"""
import pathlib
import sys

import numpy as np
import shapely
from shapely.affinity import rotate, scale as sized, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import kit
import rig
import sculpt
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from park_models import _tri, along, bulbs, loft, oval, words
from toys_models import coat, flat_on, lay, star

Z = V(0, 0, 1)
WHITE, PALE, STEEL, DARK, COAL = '#eeece6', '#c9cbd0', '#8d929b', '#474b55', '#23252c'
FOIL, ORANGE, YELLOW, RED, BLUE, NAVY = '#e0a63c', '#ec7430', '#f3bd3e', '#cf4038', '#3f7fd0', '#17295c'
SOIL, LEAF, COPPER = '#5a4336', '#4f9e45', '#c9733c'
CYAN, WARM, MAGENTA, GREENISH = hexa('#5fe6ff') * 1.9, hexa('#ffcf86') * 1.9, hexa('#ff63c0') * 1.5, hexa('#8dff7a') * 1.6
ROCK = V(1.66, 1.60, 1.40)            # 石頭貼圖偏藍灰，乘上這個變成月球的灰


def g_(color, k=1.0):
    return coat(color, 'gloss', k)


def drum(rows, sides=24, color=WHITE, layer='gloss', angle=40):
    return lathe(rows, sides, layer, coat(color, layer), angle)


def orb(at, r, tint, layer='gloss', level=2):
    p, f = kit.ico(level)
    return mesh(p * np.broadcast_to(np.asarray(r, float), (3,)) + np.asarray(at, float), f, layer, 180, tint)


def cone(a, b, ra, rb, color, sides=12, layer='gloss', caps=True):
    return tube(np.array([a, b], float), [ra, rb], sides, layer, coat(color, layer), caps=layer if caps else None)


def quads(corners, tint, layer='gloss'):
    """很多片平的四邊形：`corners` 是 (k, 4, 3)，逆時針朝外；`tint` 是一個顏色、k 個或 (k, 4) 個"""
    c = np.asarray(corners, float)
    k = len(c)
    n = unit(np.cross(c[:, 1] - c[:, 0], c[:, 3] - c[:, 0]))
    t = np.asarray(tint, float)
    t = np.broadcast_to(t if t.ndim == 1 else t[:, None] if t.ndim == 2 else t, (k, 4, 3)).reshape(-1, 3)
    p = c.reshape(-1, 3)
    return kit.Part(p, np.arange(4 * k).reshape(-1, 4), np.repeat(n, 4, 0), kit.box_uv(p, np.repeat(n, 4, 0), kit.REPEAT[layer]), layer, t.copy())


def banded(part, cuts, colors, axis=2):
    """在幾個高度把面切開，一段一個顏色，分界才是乾淨的線"""
    n = np.eye(3)[axis]
    q = sculpt.split(part, [(n, c) for c in cuts])
    return sculpt.patch(q, lambda p, _: np.searchsorted(np.asarray(cuts), p[:, axis]), [g_(c) for c in colors])


def boulder(size, seed=0, level=2, k=1.0):
    """月球的石頭"""
    return kit.rock(size, seed, level, 13, 'stone', ROCK * k, 0, 30)


def foil(part, seed=0, size=0.17, deep=0.026, color=FOIL):
    """皺皺的金箔：切成小片，每個點推一下，一片一片的亮暗就不同"""
    q = kit.finer(part, size)
    d = np.stack([kit.N0(q.p + 13.0 * k + seed, 4.6, 2) for k in range(3)], -1) * deep
    out = kit.mesh(q.p + d, q.f, 'gloss', 9, 1.0)
    n = kit.N0(out.p + 50 + seed, 2.2, 2)
    out.tint = coat(color, 'gloss')[None] * (0.80 + 0.45 * np.clip(0.5 + n, 0, 1.3))[:, None]
    return out


def octagon(r, z, cut=0.55, turn=0.0):
    """正方形切掉四個角：`cut` 是切掉多少"""
    a, b = r, r * cut
    p = np.array([(a, -b), (a, b), (b, a), (-b, a), (-a, b), (-a, -b), (-b, -a), (b, -a)])
    c, s = np.cos(turn), np.sin(turn)
    return np.column_stack([p @ np.array([(c, s), (-s, c)]), np.full(8, float(z))])


def thruster(s=0.16):
    """姿態噴嘴：一個小盒子、四個方向的小喇叭"""
    g = [box((-s, -s, -s), (s, s, s), 'gloss', g_(PALE), 0.02)]
    for a, ax in (((0, 0, 1), 0), ((0, 0, -1), 0), ((1, 0, 0), 0), ((-1, 0, 0), 0)):
        a = np.array(a, float)
        g.append(cone(a * s * 0.8, a * s * 2.4, s * 0.25, s * 0.75, DARK, 9))
    return join(g)


LEGS = (-np.pi / 2, 0.0, np.pi / 2, np.pi)     # 登月艇的腳在哪幾個方向（第一隻有梯子）
FOOT = 3.55


def lander():
    """登月艇：下半截包著金箔、四隻腳，上半截是銀灰色的艙。底下是空的（引擎的噴嘴離地 0.62）"""
    g = []
    low, high = 1.42, 2.72
    rows = [octagon(1.80, low), octagon(1.96, low + 0.12), octagon(1.96, high - 0.10), octagon(1.84, high)]
    for i in range(8):                    # 四個正面是金色的，切掉的四個角是黑的
        j = (i + 1) % 8
        face = np.array([q[k] for q in rows for k in (i, j)])
        g.append(foil(kit.mesh(face, [[2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2] for k in range(3)], 'gloss', 60), 1, 0.24, 0.035, '#4a4346' if i % 2 else FOIL))
    for q, back in ((rows[0], True), (rows[-1], False)):
        ring = np.vstack([q.mean(0), q])
        f = np.array([[0, k + 1, (k + 1) % 8 + 1] for k in range(8)])
        g.append(foil(kit.mesh(ring, f[:, ::-1] if back else f, 'gloss', 60), 1, 0.24, 0.035, '#8b8d95'))
    for z in (low + 0.12, (low + high) / 2, high - 0.10):
        o = octagon(1.985, z)
        g.append(tube(np.vstack([o, o[:1]]), 0.022, 5, 'gloss', g_('#a8772a'), caps=None))
    # 引擎
    bell = [(0.24, 1.50), (0.27, 1.36), (0.40, 1.16), (0.60, 0.90), (0.74, 0.66), (0.77, 0.62), (0.73, 0.62), (0.56, 0.88), (0.36, 1.14), (0.0, 1.30)]
    g.append(lathe(bell[::-1], 28, 'gloss', g_('#5b4a44'), 60, up=None))
    g += [tube(np.column_stack([np.cos(t) * r, np.sin(t) * r, np.full(25, z)]), 0.018, 5, 'gloss', g_('#8a6a52'), caps=None) for r, z in ((0.45, 1.09), (0.62, 0.87), (0.76, 0.635)) for t in [np.linspace(0, 2 * np.pi, 25)]]
    # 四隻腳
    for i, a in enumerate(LEGS):
        d, e = V(np.cos(a), np.sin(a), 0), V(-np.sin(a), np.cos(a), 0)
        top, foot = d * 1.94 + Z * 2.50, d * FOOT + Z * 0.20
        knee = top + (foot - top) * 0.52
        g += [foil(cone(top, knee, 0.125, 0.115, FOIL, 10), 5 + i, 0.2, 0.014), cone(knee, foot, 0.070, 0.070, PALE, 10), orb(knee, 0.115, g_(STEEL), level=1)]
        for s in (-1, 1):
            g += [cone(d * 1.86 + e * s * 0.95 + Z * 1.52, knee - Z * 0.10, 0.045, 0.045, STEEL, 7), cone(d * 1.90 + e * s * 0.85 + Z * 2.45, knee + Z * 0.05, 0.030, 0.030, STEEL, 6)]
        g.append(foil(drum([(0.0, 0.0), (0.40, 0.0), (0.50, 0.07), (0.52, 0.12), (0.46, 0.12), (0.16, 0.10), (0.13, 0.24), (0.0, 0.26)], 20, FOIL).move(*(d * FOOT)), 9 + i, 0.2, 0.012))
    # 梯子（在前面那隻腳上）
    a, b = V(0, -2.10, 2.62), V(0, -3.40, 0.62)
    for s in (-0.17, 0.17):
        g.append(cone(a + V(s, -0.10, 0.05), b + V(s, -0.10, 0.05), 0.022, 0.022, WHITE, 6))
    for k in np.linspace(0.05, 0.95, 8):
        q = a + (b - a) * k + V(0, -0.10, 0.05)
        g.append(cone(q - V(0.17, 0, 0), q + V(0.17, 0, 0), 0.018, 0.018, WHITE, 6))
    g += [box((-0.42, -2.42, 2.66), (0.42, -1.80, 2.71), 'gloss', g_(STEEL), 0.012), *[cone((s * 0.40, -2.38, 2.70), (s * 0.40, -1.95, 3.10), 0.016, 0.016, WHITE, 6) for s in (-1, 1)]]
    # 上半截：前面一個圓筒，後面是設備箱，兩側鼓出來的油箱
    c = 3.72
    face = Polygon([(-1.02, -0.62), (1.02, -0.62), (1.18, 0.05), (0.84, 0.74), (0.36, 0.98), (-0.36, 0.98), (-0.84, 0.74), (-1.18, 0.05)])
    tone = coat('#b7bac2', 'gloss')
    g.append(kit.plate(translate(face, 0, c), -1.42, 0.30, 'gloss', tone, 25))
    g.append(kit.plate(translate(sized(face, 0.86, 0.90), 0, c), -1.55, -1.40, 'gloss', tone * 0.93, 25))
    g.append(foil(box((-0.98, 0.28, 2.80), (0.98, 1.22, 4.32), 'gloss', 1.0, 0.05), 3, 0.28, 0.022, '#4c4a52'))
    for s in (-1, 1):
        g += [orb((s * 1.32, -0.30, 3.42), (0.50, 0.62, 0.58), g_('#cfd1d6')), tube(np.column_stack([s * 1.32 + 0 * np.linspace(0, 1, 21), -0.30 + 0.635 * np.cos(np.linspace(0, 2 * np.pi, 21)), 3.42 + 0.595 * np.sin(np.linspace(0, 2 * np.pi, 21))]), 0.022, 5, 'gloss', g_(STEEL), caps=None)]
        # 三角窗
        w = Polygon([(0.17, 0.46), (0.74, 0.30), (0.30, -0.12)])
        w = w if s > 0 else sized(w, -1, 1, origin=(0, 0))
        g += [kit.plate(translate(w.buffer(0.075, 4), 0, c), -1.60, -1.52, 'gloss', g_(DARK), 30), kit.plate(translate(w, 0, c), -1.612, -1.598, 'glow', WARM * 0.62, 30)]
    hatch = rect(-0.30, -0.56, 0.30, -0.02).buffer(0.05)
    g += [kit.plate(translate(hatch.buffer(0.05), 0, c), -1.585, -1.54, 'gloss', g_(STEEL), 30), kit.plate(translate(hatch, 0, c), -1.605, -1.58, 'gloss', tone * 0.86, 30), cone((0.18, -1.60, c - 0.30), (0.18, -1.66, c - 0.30), 0.035, 0.035, ORANGE, 8)]
    # 一塊一塊的外板：細細的接縫
    for z in (c - 0.30, c + 0.36):
        for s in (-1, 1):
            g.append(cone((s * 1.115 if z < c else s * 1.04, -1.40, z), (s * 1.115 if z < c else s * 1.04, 0.28, z), 0.012, 0.012, STEEL, 5))
    # 頂上：對接口、雷達、天線
    g += [drum([(0.0, 4.66), (0.44, 4.66), (0.44, 4.92), (0.37, 4.98), (0.30, 4.98), (0.28, 4.90), (0.0, 4.90)], 24, STEEL), drum([(0.0, 4.60), (0.62, 4.60), (0.56, 4.70), (0.0, 4.70)], 24, '#a9acb4')]
    g.append(reflector(0.46, 0.34).turn(1.15, 0).move(-0.62, -1.18, 4.86)), g.append(cone((-0.62, -1.05, 4.55), (-0.62, -1.12, 4.84), 0.035, 0.03, STEEL, 7))
    g += [cone((0.86, 0.90, 4.30), (0.94, 1.02, 5.75), 0.018, 0.010, WHITE, 6), orb((0.94, 1.02, 5.78), 0.045, hexa('#ff5a4a') * 2.0, 'glow', 1), cone((-0.80, 0.95, 4.30), (-0.92, 1.10, 5.20), 0.016, 0.010, WHITE, 6)]
    for x, y in ((1.22, -1.22), (-1.22, -1.22), (1.22, 1.02), (-1.22, 1.02)):
        g += [thruster(0.13).turn(np.arctan2(y, x)).move(x * 1.12, y * 1.05, 3.98), cone((x * 0.8, y * 0.82, 3.90), (x * 1.08, y * 1.02, 3.98), 0.035, 0.03, STEEL, 6), cone((x * 0.8, y * 0.82, 3.40), (x * 1.08, y * 1.02, 3.94), 0.025, 0.025, STEEL, 6)]
    return join(g).on_vertices()


def reflector(r=0.5, f=0.45, color=WHITE, sides=26, feed=True):
    """小天線：碗口朝上，中心在原點"""
    q = np.linspace(0, 1, 7)
    prof = [(r * k, r * r * k * k / (4 * f)) for k in q]
    back = [(a, z - 0.03) for a, z in prof]
    g = [lathe(prof, sides, 'gloss', g_(color), 60, up=None), lathe([back[-1], *back[::-1][1:]], sides, 'gloss', g_(PALE), 60, up=None)]
    for part, up in zip(g, (1, -1)):
        if part.n[:, 2].mean() * up < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
    t = np.linspace(0, 2 * np.pi, sides + 1)
    g.append(tube(np.column_stack([np.cos(t) * r, np.sin(t) * r, np.full(sides + 1, prof[-1][1])]), 0.016 + 0.012 * r, 5, 'gloss', g_(STEEL), caps=None))
    if feed:
        for a in (0.4, 0.4 + 2.094, 0.4 + 4.189):
            g.append(cone((np.cos(a) * r * 0.78, np.sin(a) * r * 0.78, prof[-1][1] * 0.6), (0, 0, f), 0.010 + 0.006 * r, 0.010 + 0.006 * r, STEEL, 5))
        g.append(cone((0, 0, f - 0.10 * r), (0, 0, f + 0.16 * r), 0.13 * r, 0.09 * r, ORANGE, 10))
    return join(g)


# ── 太空人、兔子 ──
def astronaut(pose='wave', stripe=RED, s=1.0, look=0.0):
    """圓滾滾的太空人，高 1.5。`look`：頭往哪邊轉"""
    hands = dict(wave=((-0.44, -0.10, 0.66), (0.50, -0.12, 1.42)), stand=((-0.42, -0.10, 0.56), (0.42, -0.10, 0.56)), golf=((-0.02, -0.40, 0.60), (0.06, -0.41, 0.66)), hold=((-0.20, -0.42, 0.86), (0.20, -0.42, 0.86)), cheer=((-0.50, -0.06, 1.44), (0.50, -0.06, 1.44)))[pose]
    knee = 0.05 if pose == 'golf' else 0.0

    def fn(p):
        d = sculpt.block(p, V(0, 0, 0.78), V(0.26, 0.20, 0.27), 0.17)
        d = sculpt.weld(d, sculpt.block(p, V(0, 0.0, 0.54), V(0.23, 0.19, 0.13), 0.12), 0.08)
        for i, x in enumerate((-1, 1)):
            d = sculpt.weld(d, sculpt.limb(p, V(0.125 * x, 0.0, 0.50), V(0.15 * x, -0.02 - knee, 0.17), 0.125, 0.118), 0.05)
            sh, h = V(0.26 * x, 0.0, 0.97), V(*hands[i])
            el = (sh + h) / 2 + V(0.10 * x, 0.06, -0.06)
            d = sculpt.weld(d, sculpt.limb(p, sh, el, 0.115, 0.098), 0.05)
            d = sculpt.weld(d, sculpt.limb(p, el, h, 0.098, 0.085), 0.03)
        return d
    suit = sculpt.carve(fn, V(-0.75, -0.65, 0.05), V(0.75, 0.45, 1.65), 0.052, 'gloss', 1.0)
    p = suit.p
    band = (np.abs(p[:, 2] - 0.34) < 0.035) & (np.abs(p[:, 0]) < 0.32)
    fold = 0.93 + 0.10 * np.sin(p[:, 2] * 46 + 3 * p[:, 0])
    suit.tint = np.where(band[:, None], g_(stripe), g_(WHITE) * fold[:, None])
    g = [suit]
    for i, x in enumerate((-1, 1)):
        h = V(*hands[i])
        sh = V(0.26 * x, 0.0, 0.97)
        el = (sh + h) / 2 + V(0.10 * x, 0.06, -0.06)
        d = unit(h - el)
        g += [orb(h + d * 0.05, 0.092, g_(STEEL), level=1), cone(h - d * 0.05, h, 0.100, 0.100, DARK, 10), cone(sh + (el - sh) * 0.52, sh + (el - sh) * 0.74, 0.121, 0.116, stripe, 12)]
        g += [box((0.15 * x - 0.10, -0.22 - knee, 0.0), (0.15 * x + 0.10, 0.13 - knee, 0.15), 'gloss', g_('#6b6f79'), 0.05), box((0.15 * x - 0.105, -0.225 - knee, -0.005), (0.15 * x + 0.105, 0.135 - knee, 0.035), 'gloss', g_(COAL), 0.012), cone((0.15 * x, -0.02 - knee, 0.14), (0.15 * x, -0.02 - knee, 0.19), 0.130, 0.130, DARK, 12)]
    # 背包、胸前的控制盒
    g += [box((-0.25, 0.17, 0.52), (0.25, 0.42, 1.20), 'gloss', g_(WHITE), 0.045), box((-0.20, 0.42, 0.62), (0.20, 0.445, 1.02), 'gloss', g_(PALE), 0.01), box((-0.16, -0.255, 0.74), (0.16, -0.18, 0.92), 'gloss', g_(PALE), 0.016)]
    g += [box((-0.13, -0.265, 0.84), (-0.02, -0.25, 0.89), 'glow', CYAN * 0.7, 0.002), *[orb((0.04 + 0.05 * k, -0.262, 0.865), 0.017, g_(c), level=1) for k, c in enumerate((RED, YELLOW))]]
    g += [tube(spline(np.array([(s_ * 0.14, -0.24, 0.80), (s_ * 0.30, -0.22, 0.78), (s_ * 0.30, 0.10, 0.90), (s_ * 0.20, 0.22, 0.96)]), 9), 0.022, 6, 'gloss', g_('#5b7fb8' if s_ > 0 else '#b8554c'), caps=None) for s_ in (-1, 1)]
    # 頭盔：白殼、金色的面罩
    m = kit.rot(look)
    head = [orb((0, 0.0, 0), (0.255, 0.255, 0.262), g_(WHITE)), orb((0, -0.062, 0.006), (0.212, 0.214, 0.180), g_('#e3a93a'), level=2), cone((0, 0, -0.30), (0, 0, -0.20), 0.20, 0.215, DARK, 20)]
    q = np.linspace(-2.2, 2.2, 21)
    head.append(tube(np.column_stack([0.226 * np.sin(q), -0.075 - 0.02 * np.cos(q) - 0.10 * (np.cos(q) > -9) * 1.0 + 0.0 * q, 0.006 + 0.192 * -np.cos(q)]) * [1, 1, 1], 0.017, 6, 'gloss', g_(PALE), caps='gloss'))
    head += [box((x - 0.035, -0.10, 0.13), (x + 0.035, 0.02, 0.20), 'gloss', g_(PALE), 0.014) for x in (-0.235, 0.235)]
    head += [orb((x, -0.105, 0.165), 0.022, WARM, 'glow', 1) for x in (-0.235, 0.235)]
    head = join(head)
    head.p, head.n = head.p @ m.T, head.n @ m.T
    g.append(head.move(0, -0.01, 1.285))
    return join(g).scale(s).on_vertices()


def club(l=1.05):
    """球桿：握把在上面的原點，桿頭在底下"""
    return join([cone((0, 0, 0.10), (0, 0, -0.22), 0.024, 0.022, COAL, 8), cone((0, 0, -0.2), (0, 0, -l), 0.013, 0.011, PALE, 7), box((-0.05, -0.20, -l - 0.06), (0.05, 0.05, -l + 0.03), 'gloss', g_(STEEL), 0.02)])


FUR, INNER, SCARF = '#f6f1ea', '#f4a9b4', '#d8413a'
SHOULDER = V(0, -0.10, 1.02)            # 兔子揮槌子的手臂繞著這裡轉（左右方向的軸）


def rabbit(arms=True, s=1.0, scarf=SCARF, ear=0.0):
    """月兔：站著，胖胖的，朝 -y，連耳朵高 2.1。`arms=False`：手臂另外做（會動）"""
    def fn(p):
        d = sculpt.ball(p, V(0, 0.05, 0.52), V(0.46, 0.42, 0.52))
        d = sculpt.weld(d, sculpt.ball(p, V(0, -0.02, 0.92), V(0.33, 0.29, 0.30)), 0.18)
        d = sculpt.weld(d, sculpt.ball(p, V(0, -0.07, 1.35), V(0.36, 0.33, 0.31)), 0.10)
        d = sculpt.weld(d, sculpt.ball(p, V(0, -0.30, 1.25), V(0.17, 0.13, 0.12)), 0.09)
        for x in (-1, 1):
            tip = V((0.21 + 0.16 * ear) * x, 0.12, 2.12 - 0.10 * ear)
            d = sculpt.weld(d, sculpt.limb(p, V(0.13 * x, 0.0, 1.58), tip, 0.095, 0.075), 0.06)
            d = sculpt.weld(d, sculpt.ball(p, V(0.22 * x, -0.20, 0.10), V(0.15, 0.29, 0.12)), 0.09)
            d = sculpt.weld(d, sculpt.ball(p, V(0.13 * x, -0.27, 1.23), V(0.13, 0.12, 0.10)), 0.05)
        return sculpt.weld(d, sculpt.ball(p, V(0, 0.50, 0.42), V(0.15, 0.14, 0.15)), 0.05)
    g = [sculpt.carve(fn, V(-0.65, -0.65, -0.05), V(0.65, 0.75, 2.35), 0.066, 'gloss', g_(FUR))]
    p = g[0].p
    belly = smooth(0.34, 0.22, np.hypot(p[:, 0], (p[:, 2] - 0.55) * 0.75)) * (p[:, 1] < -0.1)
    g[0].tint = g_(FUR)[None] * (1 - 0.0 * belly)[:, None] + belly[:, None] * 0.05
    for x in (-1, 1):
        a, b = V(0.135 * x, -0.075, 1.64), V((0.205 + 0.155 * ear) * x, 0.040, 2.09 - 0.10 * ear)
        q = np.linspace(0, 1, 9)[:, None]
        g.append(tube(a + (b - a) * q, 0.052 * np.sqrt(np.clip(np.sin(np.pi * (0.12 + 0.80 * q[:, 0])), 0, 1)), 8, 'gloss', g_(INNER), caps='gloss', squash=0.35, up=(0, 1, 0)))
        g += [orb((0.155 * x, -0.365, 1.41), (0.050, 0.030, 0.068), g_('#2a1d22'), level=2), orb((0.168 * x, -0.392, 1.440), 0.016, hexa('#ffffff') * 1.1, 'glow', 1), orb((0.255 * x, -0.315, 1.275), (0.060, 0.024, 0.038), g_('#f7b9bd'), level=1)]
    g += [orb((0, -0.432, 1.300), (0.042, 0.024, 0.028), g_('#e07a86'), level=1), *[tube(spline(np.array([(0, -0.428, 1.268), (0.028 * x, -0.424, 1.232), (0.070 * x, -0.405, 1.236)]), 7), 0.009, 5, 'gloss', g_('#7a4a4e'), caps='gloss') for x in (-1, 1)]]
    # 圍巾
    t = np.linspace(0, 2 * np.pi, 33)
    g.append(tube(np.column_stack([0.315 * np.cos(t), -0.035 + 0.285 * np.sin(t), 1.055 + 0.03 * np.sin(2 * t)]), 0.075, 9, 'cloth', coat(scarf, 'cloth'), caps=None, squash=0.75))
    end = kit.plate(Polygon([(0.0, 0), (0.15, 0), (0.19, -0.42), (0.02, -0.44)]), -0.022, 0.022, 'cloth', coat(scarf, 'cloth'), 40)
    g.append(end.turn(-0.16, 0).move(0.10, -0.30, 1.03))
    if arms:
        for x in (-1, 1):
            g.append(tube(spline(np.array([(0.29 * x, -0.05, 0.98), (0.40 * x, -0.22, 0.80), (0.20 * x, -0.42, 0.78)]), 9), np.linspace(0.105, 0.085, 9), 9, 'gloss', g_(FUR), caps='gloss'))
    return join(g).scale(s).on_vertices()


def mallet(l=1.15, head=0.72, r=0.20):
    """搗麻糬的大木槌：握著的地方在原點，槌頭在 +y 方向 `l` 公尺，敲下去是往 -z"""
    w = coat('#c98d55', 'wood')
    g = [tube(np.array([(0, -0.25, 0), (0, l + 0.10, 0)]), 0.042, 9, 'wood', w * 0.85, caps='rings')]
    g.append(tube(np.array([(0, l, -head / 2), (0, l, head / 2)]), r, 18, 'wood', w, caps='rings'))
    g += [tube(np.column_stack([np.cos(t) * (r + 0.006), l + np.sin(t) * (r + 0.006), np.full(19, z)]), 0.018, 5, 'gloss', g_(SCARF), caps=None) for z in (-head / 2 + 0.09, head / 2 - 0.09) for t in [np.linspace(0, 2 * np.pi, 19)]]
    return join(g)


def swing_arms(l=1.15):
    """兔子的兩隻手和槌子：原點在肩膀中間，手往 -y 伸"""
    g = [mallet(l).turn(np.pi).move(0, -0.52, 0.0)]
    for x in (-1, 1):
        g.append(tube(spline(np.array([(0.30 * x, 0.04, -0.03), (0.33 * x, -0.22, -0.06), (0.05 * x, -0.46 - 0.10 * (x > 0), 0.0)]), 9), np.linspace(0.110, 0.088, 9), 9, 'gloss', g_(FUR), caps='gloss'))
        g.append(orb((0.04 * x, -0.47 - 0.10 * (x > 0), 0.0), 0.095, g_(FUR), level=1))
    return join(g).on_vertices()


def mortar(r=0.62, h=0.62):
    """石臼和裡面的麻糬"""
    g = [lathe([(0, 0), (r * 0.80, 0), (r * 0.86, 0.06), (r * 0.70, h * 0.36), (r, h * 0.80), (r * 1.02, h), (r * 0.84, h), (r * 0.74, h * 0.82), (0, h * 0.70)], 26, 'stone', ROCK * 1.1, 40)]
    g.append(mochi(r * 0.74, 3).move(0, 0, h * 0.72))
    return join(g).on_vertices()


def mochi(r=0.3, seed=0, tint='#fbf6ee'):
    """一團軟軟的麻糬"""
    p, f = kit.ico(3)
    q = p * [1, 1, 0.62] * (1 + 0.05 * kit.N0(p + seed * 3.1, 1.6, 2))[:, None]
    q[:, 2] = np.maximum(q[:, 2] + 0.36, 0.0)
    return mesh(q * r, f, 'gloss', 180, g_(tint))


def mooncake(r=2.6, high=0.42, n=18):
    """月餅的側面（上面是果嶺，另外鋪）：一圈花邊，烤成金黃色"""
    t = np.linspace(0, 2 * np.pi, n * 8 + 1)[:-1]
    e = lambda k, z: np.column_stack([(r + k * (0.10 + 0.13 * np.abs(np.sin(t * n / 2)) ** 0.7)) * np.cos(t), (r + k * (0.10 + 0.13 * np.abs(np.sin(t * n / 2)) ** 0.7)) * np.sin(t), np.full(len(t), z)])
    part = loft([e(0.92, 0.0), e(1.0, 0.05), e(1.0, high - 0.05), e(0.86, high)], '#ffffff', 'clay', 45, (False, False), 1.0)
    z = part.p[:, 2] / high
    part.tint = coat('#d98a3a', 'clay')[None] * (0.62 + 0.62 * smooth(0, 0.9, z))[:, None]
    return part


def crust(r=2.6):
    """月餅上面壓的花紋（貼在果嶺上的圖案，不凸出來）：回傳 [(形狀, 深淺)]"""
    ring = lambda a, b: Point(0, 0).buffer(b, 40).difference(Point(0, 0).buffer(a, 40))
    out = [ring(r * 0.93, r * 0.965), ring(r * 0.55, r * 0.585)]
    for k in range(12):
        a = k * np.pi / 6
        petal = sized(Point(0, 0).buffer(1, 16), r * 0.155, r * 0.085)
        petal = petal.difference(sized(Point(0, 0).buffer(1, 16), r * 0.115, r * 0.050))
        out.append(translate(rotate(petal, np.degrees(a), origin=(0, 0)), r * 0.76 * np.cos(a), r * 0.76 * np.sin(a)))
    return out


# ── 基地 ──
def flagpole(color=ORANGE, high=2.3, seed=0):
    """月球上沒有風，旗子靠一根橫桿撐著，布上留著皺褶"""
    g = [tube(np.array([(0, 0, 0), (0, 0, high)]), 0.028, 8, 'gloss', g_(PALE), caps='gloss'), tube(np.array([(-0.03, 0, high - 0.03), (1.36, 0, high - 0.03)]), 0.018, 6, 'gloss', g_(PALE), caps='gloss'), orb((0, 0, high + 0.03), 0.05, g_(YELLOW), level=1)]
    x, z = np.meshgrid(np.linspace(0.02, 1.34, 23), np.linspace(0, 0.84, 8))
    wave = lambda x, z: 0.052 * np.sin(x * 9.0 + 1.2 * z + seed) + 0.030 * np.sin(x * 17 + 3 * z + 2 * seed)
    grid = np.stack([x, wave(x, z), high - 0.88 + z], -1)
    for off, flip in ((-0.006, False), (0.006, True)):
        s = surface(grid + [0, off, 0], 'cloth', tint=coat(color, 'cloth'))
        if (s.n[:, 1].mean() > 0) != flip:
            s.f, s.n = s.f[:, ::-1], -s.n
        g.append(s)
    # 圖案：帶環的星球
    ball = Point(0.68, 0.42).buffer(0.21, 20)
    ring = rotate(sized(Point(0.68, 0.42).buffer(1, 32), 0.40, 0.115).difference(sized(Point(0.68, 0.42).buffer(1, 32), 0.32, 0.070)), 18)
    front = shapely.union(ball, ring.difference(shapely.intersection(ring, translate(ball, 0, 0.0)).intersection(rect(0, 0.42, 1.4, 0.84))))
    for off in (-0.014, 0.014):
        for piece, c in ((front, WHITE),):
            q = kit.finer(kit.plate(translate(piece, 0, high - 0.88), -0.002, 0.002, 'cloth', coat(c, 'cloth')), 0.10)
            q.p[:, 1] += wave(q.p[:, 0], q.p[:, 2] - high + 0.88) + off
            g.append(q)
    return join(g).on_vertices()


def wheel(r=0.42, wide=0.26):
    """月球車的輪子：軸是 x，中心在原點。金屬網的輪胎、V 形的胎紋"""
    t = np.linspace(0, 2 * np.pi, 25)
    ring = lambda x, q: np.column_stack([np.full(25, x), q * np.cos(t), q * np.sin(t)])
    x = np.linspace(-1, 1, 7)
    g = surface(np.stack([ring(a * wide / 2, r * (1 - 0.16 * abs(a) ** 2.6)) for a in x]), 'gloss', tint=g_('#6d7078'))
    if (g.n * (g.p * [0, 1, 1])).sum() < 0:
        g.f, g.n = g.f[:, ::-1], -g.n
    out = [g]
    for k in range(16):
        a = k * np.pi / 8
        for s in (-1, 1):
            p0, p1 = (0, a, r * 1.012), (s * wide * 0.44, a + 0.20, r * 0.90)
            q = [V(u, np.cos(b) * q_, np.sin(b) * q_) for u, b, q_ in (p0, p1)]
            out.append(tube(np.array(q), 0.024, 5, 'gloss', g_(ORANGE), caps='gloss'))
    hub = lathe([(0, -0.03), (r * 0.66, 0.0), (r * 0.70, 0.02), (r * 0.30, 0.05), (r * 0.26, 0.09), (0, 0.10)], 16, 'gloss', g_(PALE))
    for s in (-1, 1):
        out.append(hub.copy().turn(s * np.pi / 2, 1).move(s * wide * 0.36, 0, 0))
    return join(out)


def rover(color=ORANGE, driver=True):
    """月球車：開在 -y 方向，長 3.1、寬 2.0"""
    g = []
    for x in (-0.86, 0.86):
        for y in (-1.05, 1.05):
            g += [wheel().move(x, y, 0.42), cone((x * 0.45, y * 0.86, 0.60), (x * 0.86, y, 0.44), 0.05, 0.045, STEEL, 7)]
            t = np.linspace(0.25, 2.55, 9)
            f = surface(np.stack([np.column_stack([np.full(9, x + o), y + 0.52 * np.cos(t), 0.44 + 0.52 * np.sin(t)]) for o in (-0.17, 0.17)]), 'gloss', tint=g_(color))
            g += [f, kit.Part(f.p - f.n * 0.012, f.f[:, ::-1], -f.n, f.uv, 'gloss', f.tint * 0.6)]
    g += [box((-0.56, -1.40, 0.52), (0.56, 1.45, 0.64), 'gloss', g_(PALE), 0.03), box((-0.60, -0.62, 0.62), (0.60, 0.40, 0.68), 'gloss', g_(DARK), 0.015)]
    g += [cone((s * 0.58, -1.42, 0.58), (s * 0.58, 1.46, 0.58), 0.045, 0.045, WHITE, 8) for s in (-1, 1)] + [cone((-0.6, y, 0.58), (0.6, y, 0.58), 0.045, 0.045, WHITE, 8) for y in (-1.42, 1.46)]
    for x in (-0.30, 0.30):
        g += [box((x - 0.23, -0.16, 0.86), (x + 0.23, 0.30, 0.94), 'cloth', coat('#d9cdb2', 'cloth'), 0.03), box((x - 0.23, 0.26, 0.92), (x + 0.23, 0.34, 1.46), 'cloth', coat('#d9cdb2', 'cloth'), 0.03), *[cone((x + a, b, 0.66), (x + a, b, 0.90), 0.018, 0.018, WHITE, 5) for a in (-0.18, 0.18) for b in (-0.12, 0.28)]]
    g += [box((-0.20, -0.92, 0.66), (0.20, -0.66, 1.10), 'gloss', g_(WHITE), 0.03), box((-0.16, -0.665, 0.84), (0.16, -0.650, 1.06), 'glow', CYAN * 0.55, 0.003), cone((0.0, -0.62, 1.08), (0.0, -0.52, 1.20), 0.02, 0.02, DARK, 7), orb((0, -0.51, 1.22), 0.045, g_(COAL), level=1)]
    # 前面的大燈和傘狀天線、後面的球桿袋
    g += [cone((s * 0.36, -1.46, 0.74), (s * 0.36, -1.56, 0.74), 0.09, 0.10, DARK, 12) for s in (-1, 1)] + [orb((s * 0.36, -1.560, 0.74), (0.080, 0.018, 0.080), WARM * 1.2, 'glow', 1) for s in (-1, 1)]
    g += [cone((-0.42, -1.18, 0.62), (-0.42, -1.24, 1.92), 0.024, 0.020, WHITE, 7), reflector(0.52, 0.42, FOIL).turn(-0.75, 0).move(-0.42, -1.24, 1.94)]
    for i, x in enumerate((-0.28, 0.28)):
        g.append(golf_bag((RED, BLUE)[i], i).turn(0.10, 0).move(x, 1.02, 0.66))
    out = join(g)
    if driver:
        out = join([out, astronaut('hold', RED, 0.92, 0.25).move(0.30, 0.02, 0.62)])
    return out.on_vertices()


def golf_bag(color=RED, seed=0):
    g = [tube(np.array([(0, 0, 0), (0, 0, 0.72)]), 0.13, 12, 'cloth', coat(color, 'cloth'), caps='cloth'), *[tube(np.column_stack([np.cos(t) * 0.133, np.sin(t) * 0.133, np.full(17, z)]), 0.016, 5, 'gloss', g_(WHITE), caps=None) for z in (0.03, 0.40, 0.72) for t in [np.linspace(0, 2 * np.pi, 17)]]]
    rng = np.random.default_rng(seed)
    for k in range(5):
        a, h = k * 1.257, 1.02 + rng.uniform(-0.07, 0.10)
        x, y = 0.07 * np.cos(a), 0.07 * np.sin(a)
        g += [cone((x, y, 0.66), (x * 1.5, y * 1.5, h), 0.010, 0.010, PALE, 5), box((x * 1.5 - 0.022, y * 1.5 - 0.075, h - 0.03), (x * 1.5 + 0.022, y * 1.5 + 0.03, h + 0.045), 'gloss', g_(STEEL if k % 2 else COAL), 0.012)]
    return join(g)


def cells(w, l, nx, ny, thick=0.09, frame=PALE, low=True):
    """一片太陽能板：上緣在 z=0，左右置中，y 從 0 到 `l`。深藍的電池片、銀色的細線"""
    e = 0.075
    g = [box((-w / 2, 0, -thick), (w / 2, l, -0.006), 'gloss', g_(DARK), 0.0)]
    for lo, hi in (((-w / 2, 0), (-w / 2 + e, l)), ((w / 2 - e, 0), (w / 2, l)), ((-w / 2 + e, 0), (w / 2 - e, e)), ((-w / 2 + e, l - e), (w / 2 - e, l))):
        g.append(box((*lo, -thick - 0.004), (*hi, 0.0), 'gloss', g_(frame), 0.010))
    xs, ys = np.linspace(-w / 2 + e, w / 2 - e, nx + 1), np.linspace(e, l - e, ny + 1)
    m = 0.016
    c, t, line = [], [], []
    base = coat('#1d3f8f', 'gloss')
    for i in range(nx):
        for j in range(ny):
            a, b, u, v = xs[i] + m, xs[i + 1] - m, ys[j] + m, ys[j + 1] - m
            c.append([(a, u, -0.001), (b, u, -0.001), (b, v, -0.001), (a, v, -0.001)])
            k = 0.86 + 0.20 * ((i * 7 + j * 3) % 5) / 4
            t.append([base * k * q for q in (0.72, 1.0, 1.45, 1.0)])
            for q in (0.33, 0.67):
                x = a + (b - a) * q
                line.append([(x - 0.007, u, 0.0005), (x + 0.007, u, 0.0005), (x + 0.007, v, 0.0005), (x - 0.007, v, 0.0005)])
    g += [quads(np.array(c), np.array(t)), quads(np.array(line), g_('#aebad0'))]
    if low:
        g += [box((-w / 2 + 0.2, y - 0.05, -thick - 0.10), (w / 2 - 0.2, y + 0.05, -thick), 'gloss', g_(STEEL), 0.01) for y in (l * 0.25, l * 0.75)]
    return join(g)


def array(n=2, w=1.7, l=3.0, high=1.7, tilt=0.85, turn=0.0):
    """立著的太陽能板：一根柱子撐著左右各 `n` 片，斜斜的朝 -y"""
    g = [drum([(0, 0), (0.42, 0), (0.36, 0.10), (0.13, 0.16), (0.10, 0.30), (0.09, high)], 14, PALE)]
    wing = [cone((-n * (w + 0.08), 0, 0), (n * (w + 0.08), 0, 0), 0.06, 0.06, STEEL, 9), orb((0, 0, 0), 0.17, g_(ORANGE), level=1)]
    for k in range(-n, n):
        wing.append(cells(w, l, 4, 7).move((k + 0.5) * (w + 0.08) + (0.10 if k >= 0 else -0.10), -l / 2, 0.16))
    g.append(join(wing).turn(tilt, 0).move(0, 0, high))
    return join(g).turn(turn).on_vertices()


def hazard(l, wide=0.16, n=None):
    """黃黑斜紋的膠帶：沿著 x，中心在原點，平躺"""
    n = n or max(2, int(l / 0.22))
    d = l / n
    c = [[(-l / 2 + k * d, -wide / 2, 0), (-l / 2 + (k + 1) * d, -wide / 2, 0), (-l / 2 + (k + 1) * d + 0 * d, wide / 2, 0), (-l / 2 + k * d, wide / 2, 0)] for k in range(n)]
    s = np.array(c)
    s[:, 2:, 0] = np.clip(s[:, 2:, 0] + d * 0.8, -l / 2, l / 2)
    s[:, :2, 0] = np.clip(s[:, :2, 0], -l / 2, l / 2)
    return quads(s, np.array([g_(YELLOW) if k % 2 else g_(COAL) for k in range(n)]))


def porthole(r=0.24, lit=1.0, tint=WARM):
    """圓窗：朝 -y，中心在原點"""
    g = [lathe([(r, 0.0), (r * 1.34, 0.0), (r * 1.34, 0.05), (r * 1.16, 0.085), (r, 0.06)], 22, 'gloss', g_(STEEL)), lathe([(0, 0.02), (r * 1.01, 0.02)], 20, 'glow', tint * 0.55 * lit)]
    g += [orb((np.cos(a) * r * 1.22, np.sin(a) * r * 1.22, 0.065), 0.022, g_(PALE), level=0) for a in np.arange(8) * np.pi / 4]
    return join(g).turn(np.pi / 2, 0)


def module(l=6.0, r=1.35, stripe=ORANGE, windows=3, seed=0, feet=True, name=None, ends=(True, True)):
    """居住艙：躺著的白色圓筒，長邊沿著 x，中心離地 r + 0.35"""
    zc = r + 0.35
    a = l / 2
    prof = [(r * 0.0, -a - 0.62), (r * 0.42, -a - 0.60), (r * 0.72, -a - 0.44), (r * 0.93, -a - 0.18), (r, -a)] if ends[0] else [(r, -a)]
    n = max(2, int(l / 1.4))
    for k in range(n):
        u, v = -a + l * k / n, -a + l * (k + 1) / n
        prof += [(r, u + 0.05), (r * 1.035, u + 0.07), (r * 1.035, u + 0.17), (r, u + 0.19), (r, v - 0.02)]
    prof += [(r, a), (r * 0.93, a + 0.18), (r * 0.72, a + 0.44), (r * 0.42, a + 0.60), (0.0, a + 0.62)] if ends[1] else [(r, a)]
    body = banded(lathe(prof, 32, 'gloss', 1.0, 35), [-a - 0.28, -a - 0.07, a + 0.07, a + 0.28], [WHITE, stripe, WHITE, stripe, WHITE])
    seam = np.hypot(body.p[:, 0], body.p[:, 1]) > r * 1.02
    body.tint = np.where(seam[:, None], g_(PALE), body.tint * (0.96 + 0.06 * kit.N0(body.p + seed, 1.3, 2))[:, None])
    g = [body.turn(np.pi / 2, 1).move(0, 0, zc)]
    for s in (-1, 1):
        for k in range(windows):
            x = (k - (windows - 1) / 2) * l / max(windows, 1) * 0.86
            g.append(porthole(0.25, 0.6 + 0.4 * ((k * 5 + seed) % 3) / 2).move(0, -r - 0.012, 0).turn(-0.22, 0).turn(0 if s < 0 else np.pi).move(x, 0, zc))
    # 上面的管線、箱子
    rng = np.random.default_rng(seed)
    g += [cone((-a + 0.2, y, zc + r * 0.93), (a - 0.2, y, zc + r * 0.93), 0.05, 0.05, c_, 7) for y, c_ in ((-0.45, STEEL), (-0.30, ORANGE))]
    for k in range(2):
        x = rng.uniform(-0.7, 0.7) * a
        g.append(box((x - 0.35, 0.05, zc + r * 0.90), (x + 0.35, 0.55, zc + r + 0.28), 'gloss', g_(PALE), 0.03))
    if feet:
        for x in (-a * 0.68, a * 0.68):
            for y in (-1, 1):
                g += [cone((x, y * r * 0.62, zc - r * 0.72), (x, y * r * 0.98, 0.06), 0.07, 0.06, STEEL, 8), drum([(0, 0), (0.26, 0), (0.22, 0.08), (0, 0.09)], 14, STEEL).move(x, y * r * 0.98, 0)]
            g.append(cone((x, -r * 0.95, 0.30), (x, r * 0.95, 0.30), 0.04, 0.04, STEEL, 6))
    if name:
        for s in (-1, 1):
            t = words(name, 0.34, DARK, 0.004, 0.008, 'gloss')
            t = kit.finer(t, 0.2)
            t.p[:, 1] = -np.sqrt(np.maximum((r + 0.012) ** 2 - (t.p[:, 2] - 0.62 * r) ** 2 * 0 - (0.66 * r + t.p[:, 2]) ** 2, 0.0))
            t.p[:, 2] = t.p[:, 2] + 0.66 * r
            g.append(t.turn(0 if s < 0 else np.pi).move(l / (2 * windows), 0, zc))
    return join(g).on_vertices()


def igloo(r=2.6, seed=0, stripe=BLUE, door=-np.pi / 2):
    """圓頂的小屋：白色的一瓣一瓣，門朝 `door`"""
    n = 12
    t = np.linspace(0, 2 * np.pi, n * 6 + 1)[:-1]
    rows = []
    for k in np.linspace(0, 1, 13):
        a = k * np.pi / 2
        bulge = 1 + 0.028 * np.abs(np.sin(t * n / 2)) * np.cos(a) ** 0.5
        rows.append(np.column_stack([r * np.cos(a) * bulge * np.cos(t), r * np.cos(a) * bulge * np.sin(t), np.full(len(t), 0.10 + 0.80 * r * np.sin(a))]))
    body = banded(loft(rows, '#ffffff', 'gloss', 40, (False, True), 1.0), [0.20 * 0.8 * r, 0.31 * 0.8 * r], [WHITE, stripe, WHITE])
    body.tint = body.tint * (0.95 + 0.07 * kit.N0(body.p + seed, 1.1, 2))[:, None]
    g = [body, lathe([(r * 1.06, 0.0), (r * 1.10, 0.05), (r * 1.06, 0.16), (r * 0.98, 0.18)], 40, 'gloss', g_(STEEL))]
    for k in range(5):
        a = door + (k + 1) * np.pi / 3
        g.append(porthole(0.27, 0.55 + 0.45 * (k % 2)).turn(-0.36, 0).move(0, -r * 0.945, 0.10 + 0.8 * r * 0.40).turn(a + np.pi / 2))
    d = rect(-0.55, 0.0, 0.55, 0.95).union(Point(0, 0.95).buffer(0.55, 14))
    g.append(join([kit.plate(d.buffer(0.16).intersection(rect(-2, 0, 2, 3)).difference(d), -0.55, 0.45, 'gloss', g_(PALE), 30), kit.plate(d, -0.38, 0.40, 'gloss', g_(ORANGE), 30), kit.plate(Point(0, 1.02).buffer(0.20, 12), -0.40, -0.375, 'glow', WARM * 0.6, 30), box((-0.35, -0.42, 0.42), (0.35, -0.37, 0.50), 'gloss', g_(STEEL), 0.015)]).move(0, -r * 0.99, 0.05).turn(door + np.pi / 2))
    g += [drum([(0, 0.10 + 0.8 * r - 0.03), (0.34, 0.10 + 0.8 * r - 0.03), (0.30, 0.10 + 0.8 * r + 0.14), (0, 0.10 + 0.8 * r + 0.16)], 18, STEEL), cone((0, 0, 0.1 + 0.8 * r), (0, 0, 0.8 * r + 1.2), 0.025, 0.012, WHITE, 6), orb((0, 0, 0.8 * r + 1.22), 0.06, hexa('#ff5a4a') * 2, 'glow', 1)]
    return join(g).on_vertices()


def mast(high=5.0, turn=0.0, lamps=4):
    """探照燈的燈塔"""
    g = [drum([(0, 0), (0.55, 0), (0.50, 0.10), (0.16, 0.14), (0, 0.14)], 16, STEEL)]
    b = 0.20
    for x, y in ((-b, -b), (b, -b), (b, b), (-b, b)):
        g.append(cone((x, y, 0.1), (x * 0.55, y * 0.55, high), 0.030, 0.024, PALE, 6))
    n = int(high / 0.62)
    for k in range(n):
        z0, z1 = 0.2 + (high - 0.3) * k / n, 0.2 + (high - 0.3) * (k + 1) / n
        q0, q1 = (b * (1 - 0.45 * z / high) for z in (z0, z1))
        for i, (p, q) in enumerate((((-1, -1), (1, -1)), ((1, -1), (1, 1)), ((1, 1), (-1, 1)), ((-1, 1), (-1, -1)))):
            p, q = (p, q) if (k + i) % 2 else (q, p)
            g.append(cone((p[0] * q0, p[1] * q0, z0), (q[0] * q1, q[1] * q1, z1), 0.013, 0.013, STEEL, 4, caps=False))
    head = [box((-0.62, -0.04, -0.06), (0.62, 0.04, 0.06), 'gloss', g_(DARK), 0.015)]
    for k in range(lamps):
        x = (k - (lamps - 1) / 2) * 0.31
        head += [cone((x, 0.02, 0.0), (x, -0.16, -0.08), 0.085, 0.13, DARK, 12), orb((x, -0.160, -0.080), (0.115, 0.03, 0.115), hexa('#fff3d6') * 2.4, 'glow', 1)]
    g.append(join(head).move(0, 0, high + 0.05))
    return join(g).turn(turn).on_vertices()


def tank(r=0.42, l=1.5, color=WHITE, stand=True):
    """躺著的圓桶"""
    g = [drum([(0, -l / 2 - r * 0.45), (r * 0.6, -l / 2 - r * 0.33), (r * 0.93, -l / 2 - r * 0.1), (r, -l / 2), (r, l / 2), (r * 0.93, l / 2 + r * 0.1), (r * 0.6, l / 2 + r * 0.33), (0, l / 2 + r * 0.45)], 22, color).turn(np.pi / 2, 1).move(0, 0, r + 0.10)]
    g += [box((x - 0.06, -r * 0.9, 0), (x + 0.06, r * 0.9, r * 0.55), 'gloss', g_(STEEL), 0.012) for x in (-l * 0.3, l * 0.3)] if stand else []
    t = np.linspace(0, 2 * np.pi, 23)
    g += [tube(np.column_stack([np.full(23, x), np.cos(t) * (r + 0.008), r + 0.10 + np.sin(t) * (r + 0.008)]), 0.020, 5, 'gloss', g_(ORANGE), caps=None) for x in (-l * 0.3, l * 0.3)]
    return join(g).on_vertices()


def crate(s=0.7, color=WHITE, seed=0):
    """貨櫃箱：圓角、金屬包邊"""
    g = [box((-s / 2, -s / 2, 0.04), (s / 2, s / 2, s * 0.86), 'gloss', g_(color), 0.05)]
    for x in (-1, 1):
        for y in (-1, 1):
            g += [box((x * s / 2 - 0.07, y * s / 2 - 0.07, z), (x * s / 2 + 0.07, y * s / 2 + 0.07, z + 0.15), 'gloss', g_(STEEL), 0.03) for z in (0.0, s * 0.86 - 0.13)]
    for q in (0, np.pi / 2, np.pi, -np.pi / 2):
        g.append(join([kit.plate(rect(-s * 0.26, s * 0.22, s * 0.26, s * 0.62).buffer(0.02), -s / 2 - 0.012, -s / 2 + 0.01, 'gloss', g_(PALE), 30), box((-0.10, -s / 2 - 0.05, s * 0.38), (0.10, -s / 2, s * 0.44), 'gloss', g_(DARK), 0.012)]).turn(q))
    return join(g).turn(0.2 * np.sin(seed * 2.3)).on_vertices()


def dome(r=7.2, level=2, gates=(), high=1.0, tint=WHITE, thick=0.055):
    """溫室的骨架：三角形拼成的圓頂。`gates`：[(方位, 半寬, 高)] 那裡不要有桿子"""
    p, f = kit.ico(level)
    p = p @ kit.rot(0.3).T
    e = np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0)
    q = p * [r, r, r * high]
    g, used = [], set()
    for a, b in e:
        if max(q[a, 2], q[b, 2]) <= 0.02:
            continue
        A, B = q[a].copy(), q[b].copy()
        if A[2] < 0 or B[2] < 0:
            lo, hi = (A, B) if A[2] < B[2] else (B, A)
            t = hi[2] / (hi[2] - lo[2])
            c = hi + (lo - hi) * t
            A, B = c * [1, 1, 0] + unit(c * [1, 1, 0]) * (r - np.hypot(c[0], c[1])), hi
        else:
            used.update((a, b))
        mid = (A + B) / 2
        way = np.arctan2(mid[1], mid[0])
        if any(abs(np.angle(np.exp(1j * (way - w)))) * r < half and min(A[2], B[2]) < top for w, half, top in gates):
            continue
        g.append(tube(np.array([A, B]), thick, 5, 'gloss', g_(tint), caps=None))
    g += [orb(q[i], thick * 2.0, g_(STEEL), level=1) for i in used]
    t = np.linspace(0, 2 * np.pi, 97)
    open_ = [(w - half / r, w + half / r) for w, half, _ in gates]
    keep = np.ones(96, bool)
    for a, b in open_:
        mid = (t[:-1] + t[1:]) / 2
        keep &= np.abs(np.angle(np.exp(1j * (mid - (a + b) / 2)))) > (b - a) / 2
    for k in np.flatnonzero(keep):
        a, b = t[k], t[k + 1]
        c = [np.array([(np.cos(x) * q_, np.sin(x) * q_) for x, q_ in ((a, r - 0.16), (a, r + 0.16), (b, r + 0.16), (b, r - 0.16))])]
        lo, hi = (np.column_stack([c[0], np.full(4, z)]) for z in (0.0, 0.34))
        g.append(quads([hi, [lo[1], lo[2], hi[2], hi[1]], [lo[3], lo[0], hi[0], hi[3]]], g_(PALE)))
    return join(g).on_vertices()


# ── 植物 ──
def leaf(l=0.5, wide=0.24, color=LEAF, droop=0.25, fold=0.18, n=6):
    """一片葉子：從原點往 -y 長"""
    v = np.linspace(0, 1, n)
    u = np.array([-1, -0.5, 0, 0.5, 1.0])
    half = wide * np.sin(np.pi * np.clip(v, 0, 1) ** 0.72) ** 0.85 + 0.004
    g = np.stack([np.column_stack([u * h, np.full(5, -l * t), l * (0.55 * t * (1 - t) - droop * t * t) + fold * np.abs(u) * h]) for t, h in zip(v, half)])
    a = surface(g, 'leaf', tint=coat(color, 'leaf'))
    if a.n[:, 2].mean() < 0:
        a.f, a.n = a.f[:, ::-1], -a.n
    a.tint = a.tint * (0.80 + 0.35 * np.tile(1 - np.abs(u), n))[:, None]
    b = kit.Part(a.p - a.n * 0.004, a.f[:, ::-1], -a.n, a.uv, 'leaf', a.tint * 0.72)
    return join([a, b])


def lettuce(s=0.5, seed=0, color='#7cc142'):
    """萵苣：一層一層波浪邊的葉子"""
    rng = np.random.default_rng(seed)
    g = []
    for ring, (n, r, up) in enumerate(((9, 1.0, 0.25), (7, 0.80, 0.55), (5, 0.55, 0.90), (3, 0.34, 1.20))):
        for k in range(n):
            a = 2 * np.pi * k / n + ring * 0.4 + rng.uniform(-0.1, 0.1)
            v, u = np.linspace(0, 1, 6), np.linspace(-1, 1, 9)
            rows = []
            for t in v:
                h = 0.44 * r * np.sin(np.pi * (0.12 + 0.66 * t)) * s * 2
                frill = 0.10 * s * 2 * t * t * np.sin(u * 8 + k + ring)
                rows.append(np.column_stack([u * h, -(0.05 + r * t * np.cos(up * t)) * s - 0.10 * s * u * u * 0, r * t * np.sin(0.35 + up * t) * s + frill * 0.6 + 0.12 * s * np.abs(u) * t]))
            q = surface(np.array(rows), 'leaf', tint=coat(color, 'leaf'))
            if q.n[:, 2].mean() < 0:
                q.f, q.n = q.f[:, ::-1], -q.n
            q.tint = q.tint * (0.72 + 0.20 * ring / 3 + 0.35 * np.repeat(v, 9))[:, None]
            g += [q.turn(a), kit.Part(q.p - q.n * 0.004, q.f[:, ::-1], -q.n, q.uv, 'leaf', q.tint * 0.7)]
    return join(g).on_vertices()


def tomato_bush(high=1.9, seed=0, fruit='#e2402f'):
    """番茄：一根支架，葉子和果子一串一串"""
    rng = np.random.default_rng(seed)
    g = [tube(np.array([(0, 0, 0), (0, 0, high)]), 0.018, 6, 'wood', coat('#b98d58', 'wood'), caps='rings')]
    t = np.linspace(0, 1, 26)
    vine = np.column_stack([0.07 * np.cos(t * 13), 0.07 * np.sin(t * 13), t * high * 0.98])
    g.append(tube(vine, np.linspace(0.030, 0.012, 26), 6, 'leaf', coat('#5d8f3c', 'leaf'), caps='leaf'))
    for k in range(15):
        q = (k + 0.6) / 15.5
        a, o = k * 2.4 + rng.uniform(-0.3, 0.3), vine[int(q * 25)]
        g.append(leaf(0.42 * (1.15 - 0.5 * q), 0.15, ('#4f9e45', '#5fae4a', '#458f45')[k % 3], 0.35).turn(-0.35, 0).turn(a).move(*o))
    for k in range(6):
        a, z = k * 2.1 + 0.7, high * (0.20 + 0.115 * k)
        r = 0.095 + 0.025 * rng.random()
        c = V(np.cos(a) * 0.20, np.sin(a) * 0.20, z)
        g += [orb(c, (r, r, r * 0.86), g_(fruit if k % 4 else '#f0932e')), *[leaf(0.09, 0.022, '#3f7f35', 0.2, n=3).turn(b).move(c[0], c[1], c[2] + r * 0.80) for b in np.arange(5) * 1.257]]
    return join(g).on_vertices()


def carrot(s=0.5, seed=0):
    """露出一截的紅蘿蔔"""
    g = [lathe([(0.0, -0.25), (0.13, -0.22), (0.19, 0.0), (0.205, 0.09), (0.15, 0.16), (0.0, 0.165)], 16, 'gloss', g_('#f27a24'), 60)]
    g += [tube(np.column_stack([np.cos(t) * q, np.sin(t) * q, np.full(17, z)]), 0.006, 4, 'gloss', g_('#c95d16'), caps=None) for q, z in ((0.197, 0.02), (0.206, 0.075)) for t in [np.linspace(0, 2 * np.pi, 17)]]
    for k in range(7):
        a = k * 0.9 + seed
        path = spline(np.array([(0, 0, 0.14), (0.05 * np.cos(a), 0.05 * np.sin(a), 0.38), (0.22 * np.cos(a), 0.22 * np.sin(a), 0.60 + 0.05 * (k % 3))]), 7)
        g.append(tube(path, np.linspace(0.016, 0.006, 7), 5, 'leaf', coat('#5aa544', 'leaf'), caps=None))
        for j in range(2, 7):
            g += [leaf(0.13, 0.035, '#5fb04a', 0.3, n=3).turn(a + b).move(*path[j]) for b in (0.6, 2.5)]
    return join(g).scale(s * 2).on_vertices()


def leafpad(r=1.0, seed=0, color='#58b04a', veins=11, rise=0.085):
    """巨大的圓葉子（彈床）：上面在 z=0 往邊緣翹起來一點，中間一根粗粗的莖往下"""
    t = np.linspace(0, 2 * np.pi, 49)
    q = np.linspace(0, 1, 8)
    edge = 1 + 0.030 * np.sin(t * 7 + seed) + 0.018 * np.sin(t * 13)
    high = lambda k: rise * r * k ** 5
    g = np.stack([np.column_stack([np.cos(t) * r * k * (1 + (edge - 1) * k ** 3), np.sin(t) * r * k * (1 + (edge - 1) * k ** 3), high(k) + 0.012 * np.cos(t * veins) * k * (k < 0.95)]) for k in np.maximum(q, 0.02)])
    top = surface(g, 'gloss', tint=1.0)
    if top.n[:, 2].mean() < 0:
        top.f, top.n = top.f[:, ::-1], -top.n
    k = np.repeat(q, 49)
    ray = np.abs(np.cos(np.tile(t, 8) * veins / 2)) ** 14
    c = coat(color, 'gloss')[None] * (0.70 + 0.42 * k)[:, None]
    top.tint = c * (1 - ray[:, None]) + coat('#c9e88a', 'gloss') * ray[:, None]
    low = kit.Part(top.p - Z * 0.035, top.f[:, ::-1], -top.n, top.uv, 'gloss', coat('#8fbf5a', 'gloss') * 0.75)
    rim = tube(g[-1] - Z * 0.012, 0.030, 6, 'gloss', coat('#d5ef8f', 'gloss'), caps=None)
    return join([top, low, rim])


def tray(l=3.0, wide=0.8, high=0.5, crop='lettuce', seed=0, lamp=True):
    """水耕架：一長條的種植槽，上面一排紫紅色的燈"""
    g = [box((-l / 2, -wide / 2, 0.12), (l / 2, wide / 2, high), 'gloss', g_(WHITE), 0.04), box((-l / 2 + 0.06, -wide / 2 + 0.06, high - 0.03), (l / 2 - 0.06, wide / 2 - 0.06, high + 0.006), 'clay', coat(SOIL, 'clay'), 0.0)]
    g += [box((x - 0.06, -wide / 2 + 0.05, 0), (x + 0.06, wide / 2 - 0.05, 0.13), 'gloss', g_(STEEL), 0.01) for x in (-l / 2 + 0.3, l / 2 - 0.3)]
    g.append(cone((-l / 2 + 0.1, -wide / 2 - 0.02, 0.26), (l / 2 - 0.1, -wide / 2 - 0.02, 0.26), 0.030, 0.030, BLUE, 7))
    n = int(l / 0.62)
    for k in range(n):
        x = -l / 2 + l * (k + 0.5) / n
        g.append(dict(lettuce=lambda: lettuce(0.30, seed + k, ('#7cc142', '#5fa83c', '#a14a78')[(seed + k) % 3]), tomato=lambda: tomato_bush(1.15, seed + k), carrot=lambda: carrot(0.40, seed + k))[crop]().move(x, 0, high))
    if lamp:
        top = high + (1.45 if crop == 'tomato' else 1.0)
        g += [cone((x, wide / 2 - 0.05, high), (x, wide / 2 - 0.05, top), 0.025, 0.025, PALE, 6) for x in (-l / 2 + 0.08, l / 2 - 0.08)]
        g += [cone((x, wide / 2 - 0.05, top), (x, 0, top + 0.03), 0.022, 0.022, PALE, 6) for x in (-l / 2 + 0.08, l / 2 - 0.08)]
        g += [box((-l / 2, -0.11, top - 0.01), (l / 2, 0.11, top + 0.05), 'gloss', g_(WHITE), 0.015), box((-l / 2 + 0.05, -0.08, top - 0.028), (l / 2 - 0.05, 0.08, top - 0.008), 'glow', MAGENTA, 0.0)]
    return join(g).on_vertices()


# ── 天線、電磁砲、電梯 ──
def big_dish(curve, sides=40, thick=0.10, spokes=11, trim=ORANGE):
    """半個大天線碗：`curve` 是 [(離軸多遠, y)]（從中心到邊緣），繞著 y 軸轉半圈，碗口朝 -y，底邊貼地"""
    c = np.asarray(curve, float)
    a = np.linspace(0, np.pi, sides + 1)
    g = np.stack([np.column_stack([r * np.cos(a), np.full(sides + 1, y), r * np.sin(a)]) for r, y in c])
    front = surface(g, 'gloss', tint=1.0)
    if front.n[:, 1].mean() > 0:
        front.f, front.n = front.f[:, ::-1], -front.n
    r = np.hypot(front.p[:, 0], front.p[:, 2])
    front.tint = np.repeat(g_('#f4f3ee')[None], len(r), 0)
    back = kit.Part(front.p + V(0, thick, 0), front.f[:, ::-1], -front.n, front.uv, 'gloss', g_(PALE))
    out = [front, back]
    R, y1 = c[-1]
    rim = np.column_stack([R * np.cos(a), np.full(sides + 1, y1 + thick / 2), R * np.sin(a)])
    out.append(tube(rim, 0.11, 9, 'gloss', g_(trim), caps='gloss'))
    # 一塊一塊的接縫
    for k in range(1, spokes):
        q = np.pi * k / spokes
        out.append(tube(np.column_stack([c[1:, 0] * np.cos(q), c[1:, 1] - 0.004, c[1:, 0] * np.sin(q)]), 0.010, 4, 'gloss', g_(STEEL), caps=None))
        out.append(tube(np.column_stack([c[1:, 0] * np.cos(q), c[1:, 1] + thick + 0.05 + 0.24 * np.sin(np.linspace(0.3, 2.8, len(c) - 1)), c[1:, 0] * np.sin(q)]), 0.045, 6, 'gloss', g_(STEEL), caps='gloss'))
    for k in (0.36, 0.68):
        i = int(len(c) * k)
        rr, yy = c[i]
        out.append(tube(np.column_stack([rr * np.cos(a), np.full(sides + 1, yy - 0.004), rr * np.sin(a)]), 0.010, 4, 'gloss', g_(STEEL), caps=None))
        out.append(tube(np.column_stack([rr * np.cos(a), np.full(sides + 1, yy + thick + 0.16), rr * np.sin(a)]), 0.05, 6, 'gloss', g_(STEEL), caps='gloss'))
    return join(out).on_vertices()


def coil(r=0.62, thick=0.24, glow=CYAN, color=WHITE):
    """電磁砲的線圈：套在砲管外面的一圈（軸是 y，中心在原點）。銅線、白色外殼、亮亮的一圈"""
    t = np.linspace(0, 2 * np.pi, 33)
    ring = lambda q, y: np.column_stack([np.cos(t) * q, np.full(33, y), np.sin(t) * q])
    g = []
    prof = [(r, -thick / 2), (r + 0.20, -thick / 2), (r + 0.26, -thick / 2 + 0.05), (r + 0.26, thick / 2 - 0.05), (r + 0.20, thick / 2), (r, thick / 2), (r - 0.02, 0.0), (r, -thick / 2)]
    s = surface(np.stack([ring(q, y) for q, y in prof]), 'gloss', tint=g_(color))
    mid = s.p * [1, 0, 1]
    if (s.n * unit(mid)).sum(1)[33 * 2:33 * 4].mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    g.append(kit.mesh(s.p, s.f, 'gloss', 40, g_(color)))
    for y in np.linspace(-thick / 2 + 0.05, thick / 2 - 0.05, 4):
        g.append(tube(ring(r + 0.262, y), 0.020, 5, 'gloss', g_(COPPER), caps=None))
    g.append(tube(ring(r + 0.10, -thick / 2 - 0.004), 0.026, 6, 'glow', glow, caps=None))
    return join(g)


def capacitor(high=1.3, r=0.30, color=BLUE):
    """站著的電容：藍色的圓筒、陶瓷的絕緣礙子"""
    g = [drum([(0, 0), (r * 1.12, 0), (r * 1.12, 0.08), (r, 0.10), (r, high * 0.72), (r * 0.94, high * 0.76), (0, high * 0.77)], 20, color), drum([(r * 1.012, high * 0.30), (r * 1.012, high * 0.42)], 20, WHITE)]
    prof = [(0.05, high * 0.76)]
    for k in range(4):
        z = high * 0.78 + k * high * 0.05
        prof += [(0.055, z), (0.115, z + 0.012), (0.115, z + 0.022), (0.055, z + high * 0.04)]
    g += [drum(prof + [(0.05, high), (0.0, high)], 12, WHITE), orb((0, 0, high + 0.03), 0.065, g_(COPPER), level=1)]
    return join(g).on_vertices()


CAR = (2.0, 1.9, 1.75)            # 電梯車廂：寬（x）、深（y）、高


def car(tint=ORANGE):
    """太空電梯的車廂：地板上緣在 z=0，前後是開的"""
    a, b, h = CAR[0] / 2, CAR[1] / 2, CAR[2]
    g = [box((-a - 0.08, -b, -0.16), (a + 0.08, b, -0.004), 'gloss', g_(PALE), 0.03), box((-a - 0.08, -b, h), (a + 0.08, b, h + 0.16), 'gloss', g_(WHITE), 0.05)]
    g.append(quads([[(-a + 0.02, -b + 0.01, 0), (a - 0.02, -b + 0.01, 0), (a - 0.02, b - 0.01, 0), (-a + 0.02, b - 0.01, 0)]], g_('#6f8fb0')))
    g += [hazard(2 * a - 0.06, 0.10).move(0, s * (b - 0.07), 0.002) for s in (-1, 1)]
    for x in (-1, 1):
        g += [box((x * a - 0.05, -b, 0), (x * a + 0.05, b, 0.42), 'gloss', g_(tint), 0.02), box((x * a - 0.05, -b, h - 0.30), (x * a + 0.05, b, h), 'gloss', g_(WHITE), 0.02)]
        g += [box((x * a - 0.05, y - 0.05, 0.4), (x * a + 0.05, y + 0.05, h - 0.28), 'gloss', g_(WHITE), 0.012) for y in (-b + 0.06, 0, b - 0.06)]
        g += [box((x * (a + 0.10) - 0.07, -0.32, z), (x * (a + 0.10) + 0.07, 0.32, z + 0.16), 'gloss', g_(DARK), 0.03) for z in (0.10, h - 0.30)]
        g += [box((x * a - 0.056, -b + 0.25, 0.36), (x * a + 0.056, b - 0.25, 0.40), 'glow', CYAN * 0.8, 0.0)]
    g += [box((-0.55, -0.55, h - 0.03), (0.55, 0.55, h - 0.005), 'glow', hexa('#fff2d8') * 1.5, 0.0), box((-0.40, -0.40, h + 0.16), (0.40, 0.40, h + 0.40), 'gloss', g_(DARK), 0.05), cone((0, 0, h + 0.38), (0, 0, h + 0.60), 0.13, 0.07, STEEL, 12)]
    return join(g).on_vertices()


def truss(a, b, wide=0.5, every=0.8, r=0.035, color=PALE):
    """四根長桿加斜撐的桁架"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    x = unit(np.cross(d, Z if abs(d[2]) < 0.9 else V(1, 0, 0)))
    y = np.cross(d, x)
    n = max(1, int(round(np.linalg.norm(b - a) / every)))
    c = [(x * i + y * j) * wide / 2 for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    g = [cone(a + q, b + q, r, r, color, 6) for q in c]
    for k in range(n):
        p, q = a + (b - a) * k / n, a + (b - a) * (k + 1) / n
        for i in range(4):
            u, v = c[i], c[(i + 1) % 4]
            u, v = (u, v) if (k + i) % 2 else (v, u)
            g += [cone(p + u, q + v, r * 0.5, r * 0.5, color, 4, caps=False), cone(q + c[i], q + c[(i + 1) % 4], r * 0.5, r * 0.5, color, 4, caps=False)]
    return join(g)


def pod(l=2.4, r=0.7, stripe=ORANGE):
    """太空站的艙：軸是 x，中心在原點"""
    prof = [(0, -l / 2 - 0.30), (r * 0.45, -l / 2 - 0.28), (r * 0.50, -l / 2 - 0.10), (r * 0.92, -l / 2), (r, -l / 2 + 0.10), (r, -0.30), (r * 1.03, -0.28), (r * 1.03, 0.28), (r, 0.30), (r, l / 2 - 0.10), (r * 0.92, l / 2), (r * 0.50, l / 2 + 0.10), (r * 0.45, l / 2 + 0.28), (0, l / 2 + 0.30)]
    body = lathe(prof, 24, 'gloss', 1.0, 35)
    z = body.p[:, 2]
    body.tint = np.where((np.abs(z) < 0.29)[:, None], g_(stripe), np.where((np.abs(z) > l / 2 + 0.05)[:, None], g_(DARK), g_(WHITE)))
    g = [body.turn(np.pi / 2, 1)]
    for a in (0, np.pi / 2, np.pi, -np.pi / 2):
        g += [porthole(0.15, 0.9).move(x, -r - 0.004, 0).turn(a, 0) for x in (-l * 0.30, l * 0.30)]
    return join(g)


def drone(tint=ORANGE):
    """小小的浮空機器人：一顆眼睛，兩側有噴嘴"""
    g = [orb((0, 0, 0), (0.30, 0.28, 0.27), g_(WHITE)), orb((0, -0.17, 0.02), (0.185, 0.15, 0.165), g_(COAL)), orb((0, -0.305, 0.03), (0.070, 0.03, 0.070), CYAN * 1.1, 'glow', 1)]
    for x in (-1, 1):
        g += [cone((x * 0.26, 0, 0), (x * 0.42, 0, 0), 0.05, 0.05, STEEL, 8), cone((x * 0.42, 0, 0.13), (x * 0.42, 0, -0.13), 0.075, 0.105, tint, 12), orb((x * 0.42, 0, -0.135), (0.085, 0.085, 0.02), CYAN, 'glow', 1)]
    return join([*g, cone((0.10, 0.05, 0.24), (0.14, 0.08, 0.48), 0.010, 0.008, STEEL, 5), orb((0.14, 0.08, 0.50), 0.028, hexa('#ff5a4a') * 1.8, 'glow', 1)])


def ufo(s=1.0):
    """飛碟：駕駛艙裡坐著綠綠的外星人"""
    g = [lathe([(0, -0.16), (0.42, -0.18), (0.62, -0.12), (1.20, 0.02), (1.34, 0.08), (1.20, 0.16), (0.62, 0.32), (0.56, 0.40), (0.50, 0.40), (0.46, 0.30), (0, 0.28)], 40, 'gloss', g_('#aeb4c4'), 50)]
    g += [orb((np.cos(a) * 1.13, np.sin(a) * 1.13, 0.055), 0.065, (hexa('#ff63c0') if k % 3 == 0 else hexa('#5fe6ff') if k % 3 == 1 else hexa('#ffe05a')) * 1.9, 'glow', 1) for k, a in enumerate(np.arange(15) * 2 * np.pi / 15)]
    g.append(lathe([(0, -0.165), (0.40, -0.185)], 24, 'glow', GREENISH * 0.9, 40))
    t = np.linspace(0, np.pi, 13)
    for a in (0, np.pi / 3, 2 * np.pi / 3):
        g.append(tube(np.column_stack([np.cos(t) * 0.52 * np.cos(a), np.cos(t) * 0.52 * np.sin(a), 0.38 + 0.50 * np.sin(t)]), 0.016, 5, 'gloss', g_(PALE), caps=None))
    green = g_('#8fd65a')
    g += [orb((0, 0, 0.42), (0.17, 0.15, 0.14), green, level=1), orb((0, -0.02, 0.63), (0.20, 0.17, 0.165), green)]
    g += [orb((x, -0.155, 0.645), (0.062, 0.035, 0.080), g_(COAL), level=1) for x in (-0.085, 0.085)] + [orb((x + 0.015, -0.186, 0.672), 0.014, hexa('#ffffff'), 'glow', 0) for x in (-0.085, 0.085)]
    g += [cone((x * 0.09, 0, 0.76), (x * 0.15, 0, 0.90), 0.010, 0.008, '#8fd65a', 5) for x in (-1, 1)] + [orb((x * 0.15, 0, 0.91), 0.026, g_('#f4e04a'), level=1) for x in (-1, 1)]
    return join(g).scale(s).on_vertices()


def steps(path, every=0.44, wide=0.15, size=0.30):
    """月球上的腳印：沿著路一左一右。回傳平面上的形狀（貼在地上用）"""
    p = np.asarray(path, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    out = []
    for k in range(int(s[-1] / every)):
        t = (k + 0.5) * every
        q = np.array([np.interp(t, s, p[:, i]) for i in (0, 1)])
        d = np.array([np.interp(t + 0.1, s, p[:, i]) for i in (0, 1)]) - q
        a = np.degrees(np.arctan2(d[1], d[0]))
        sole = [rect(-size / 2 + j * size / 6, -0.062, -size / 2 + (j + 0.62) * size / 6, 0.062) for j in range(6)]
        shape = shapely.union_all(sole).intersection(shapely.union(translate(sized(Point(0, 0).buffer(1), 0.115, 0.066), 0.055, 0), translate(sized(Point(0, 0).buffer(1), 0.075, 0.052), -0.10, 0)))
        out.append(translate(rotate(translate(shape, 0, wide * (1 if k % 2 else -1)), a, origin=(0, 0)), *q))
    return out


def ruts(path, wide=1.72, every=0.24, tyre=0.24):
    """車輪的胎痕：兩排 V 字"""
    p = np.asarray(path, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    v = Polygon([(-0.055, -tyre / 2), (0.035, -tyre / 2), (0.095, 0), (0.035, tyre / 2), (-0.055, tyre / 2), (0.005, 0)])
    out = []
    for k in range(int(s[-1] / every)):
        t = (k + 0.5) * every
        q = np.array([np.interp(t, s, p[:, i]) for i in (0, 1)])
        d = np.array([np.interp(t + 0.1, s, p[:, i]) for i in (0, 1)]) - q
        a = np.degrees(np.arctan2(d[1], d[0]))
        out += [translate(rotate(translate(v, 0, e * wide / 2), a, origin=(0, 0)), *q) for e in (-1, 1)]
    return out


# ── 氣密艙 ──
TUBE = (1.46, 0.45)                # 走道圓筒的半徑、中心多高


def tunnel(l, ribs=5, low=-0.32, high=0.72, stripe=ORANGE):
    """剖開的圓筒走道：軸是 y，從 0 到 `l`。兩側是牆，上面只剩一圈一圈的骨架，從外面看得到裡面"""
    r, zc = TUBE
    g = []
    for s in (-1, 1):
        a = np.linspace(low, high, 9)
        ring = lambda q, y: np.column_stack([s * q * np.cos(a), np.full(9, y), zc + q * np.sin(a)])
        ys = np.linspace(0, l, max(2, int(l / 0.8) + 1))
        for q, inward, c in ((r, True, PALE), (r + 0.12, False, WHITE)):
            p = surface(np.stack([ring(q, y) for y in ys]), 'gloss', tint=g_(c))
            out = ((p.p - [0, 0, zc]) * [1, 0, 1] * p.n).sum(1).mean() > 0
            if out == inward:
                p.f, p.n = p.f[:, ::-1], -p.n
            g.append(p)
        e = V(s * (r + 0.06) * np.cos(high), 0, zc + (r + 0.06) * np.sin(high))
        g.append(tube(np.array([e, e + V(0, l, 0)]), 0.085, 9, 'gloss', g_(stripe), caps='gloss'))
        b = V(s * (r - 0.012) * np.cos(0.36), 0, zc + (r - 0.012) * np.sin(0.36))
        g.append(tube(np.array([b + V(0, 0.15, 0), b + V(0, l - 0.15, 0)]), 0.030, 6, 'glow', CYAN * 0.8, caps='glow'))
        for y in np.arange(0.8, l - 0.4, 1.6):
            q = porthole(0.22, 0.9).turn(np.pi / 2 if s > 0 else -np.pi / 2)
            g.append(q.move(s * (r + 0.11), y, zc + 0.12))
    a = np.linspace(low, np.pi - low, 27)
    for y in np.linspace(0.06, l - 0.06, ribs):
        g.append(tube(np.column_stack([(r + 0.07) * np.cos(a), np.full(27, y), zc + (r + 0.07) * np.sin(a)]), 0.080, 8, 'gloss', g_(WHITE), caps='gloss'))
    for x in (0.55, np.pi / 2, np.pi - 0.55):
        if abs(x - np.pi / 2) < 0.1:
            g.append(cone(((r + 0.07) * np.cos(x), 0, zc + (r + 0.07) * np.sin(x)), ((r + 0.07) * np.cos(x), l, zc + (r + 0.07) * np.sin(x)), 0.055, 0.055, STEEL, 7))
    return join(g).on_vertices()


DOOR = (0.80, 1.42)                # 門開口的半寬、高


def bulkhead(tint=ORANGE):
    """艙壁：中間一個門洞，兩側是收門板的盒子。面在 x–z 平面，中心在 y=0，厚 0.4"""
    r, zc = TUBE
    a, h = DOOR
    hole = rect(-a, -1, a, h - 0.25).union(rect(-a, 0, a, h).buffer(0).intersection(rect(-a, 0, a, h).buffer(-0.25).buffer(0.25, 8)))
    disc = Point(0, zc).buffer(r + 0.02, 40).intersection(rect(-3, 0, 3, 4))
    plate = disc.difference(hole)
    g = [kit.plate(plate, y0, y1, 'gloss', g_(WHITE), 30) for y0, y1 in ((-0.20, -0.075), (0.075, 0.20))]
    trim = hole.buffer(0.10).difference(hole).intersection(rect(-3, 0, 3, 4)).intersection(disc)
    g += [kit.plate(trim, y0, y1, 'gloss', g_(YELLOW), 30) for y0, y1 in ((-0.235, -0.19), (0.19, 0.235))]
    for s in (-1, 1):
        g += [box((min(s * 1.34, s * 1.86), -0.27, 0), (max(s * 1.34, s * 1.86), 0.27, h + 0.22), 'gloss', g_(PALE), 0.05), box((min(s * 1.50, s * 1.70), -0.285, 0.85), (max(s * 1.50, s * 1.70), 0.285, 1.25), 'glow', hexa('#ffb13a') * 0.9, 0.0)]
        g += [box((min(s * 1.44, s * 1.76), -0.282, 0.30), (max(s * 1.44, s * 1.76), 0.282, 0.62), 'gloss', g_(tint), 0.0)]
    g += [box((-0.22, -0.27, h + 0.10), (0.22, 0.27, h + 0.34), 'gloss', g_(DARK), 0.03), orb((0, 0, h + 0.40), (0.13, 0.13, 0.11), hexa('#ff8a2a') * 1.9, 'glow', 1)]
    return join(g).on_vertices()


def door_leaf(side=1, tint=ORANGE):
    """一片門：關著的時候從 x=0 到 `side` × 0.8"""
    a, h = DOOR
    g = [box((0.0 if side > 0 else -a - 0.03, -0.05, 0.015), (a + 0.03 if side > 0 else 0.0, 0.05, h + 0.03), 'gloss', g_(tint), 0.015)]
    x0, x1 = sorted((0.05 * side, (a - 0.06) * side))
    for y in (-0.052, 0.052):
        n = 5
        for k in range(n):                       # 斜紋
            z = 0.12 + k * 0.10
            q = Polygon([(x0, z), (x1, z + 0.16 * side), (x1, z + 0.05 + 0.16 * side), (x0, z + 0.05)]).intersection(rect(x0, 0.10, x1, 0.62))
            if q.area > 1e-3 and k % 2 == 0:
                g.append(kit.plate(q, y - 0.004, y + 0.004, 'gloss', g_(COAL), 30))
        g.append(kit.plate(rect(*sorted((0.12 * side, (a - 0.18) * side))[:1], 0.80, sorted((0.12 * side, (a - 0.18) * side))[1], 1.16).buffer(0.0), y - 0.005, y + 0.005, 'glow', CYAN * 0.45, 30))
    return join(g).on_vertices()


def cargo(l=2.4, w=1.5, h=1.45, color=BLUE):
    """貨艙：兩端切斜角的長箱子，側面一條一條的凹紋"""
    c = 0.28
    ring = lambda x, k: np.array([(x, -w / 2 * k, c * k), (x, -w / 2 * k + c * k * 0.7, 0.06), (x, w / 2 * k - c * k * 0.7, 0.06), (x, w / 2 * k, c * k), (x, w / 2 * k, h - c * k), (x, w / 2 * k - c * k * 0.7, h * (0.5 + 0.5 * k)), (x, -w / 2 * k + c * k * 0.7, h * (0.5 + 0.5 * k)), (x, -w / 2 * k, h - c * k)])
    rows = [ring(-l / 2, 0.86), ring(-l / 2 + 0.16, 1.0), ring(l / 2 - 0.16, 1.0), ring(l / 2, 0.86)]
    g = [loft([q[::-1] for q in rows], color, 'gloss', 25, (True, True))]
    if (g[0].n * (g[0].p - [0, 0, h / 2])).sum(1).mean() < 0:
        g[0].f, g[0].n = g[0].f[:, ::-1], -g[0].n
    for x in np.linspace(-l / 2 + 0.38, l / 2 - 0.38, 5):
        for s in (-1, 1):
            g.append(box((x - 0.07, s * (w / 2 + 0.02) - 0.03, c + 0.10), (x + 0.07, s * (w / 2 + 0.02) + 0.03, h - c - 0.10), 'gloss', g_(PALE), 0.014))
    g += [box((x - 0.08, -w / 2 - 0.05, 0.0), (x + 0.08, w / 2 + 0.05, 0.10), 'gloss', g_(STEEL), 0.015) for x in (-l * 0.36, l * 0.36)]
    return join(g).on_vertices()


# ── 電磁砲的旋轉彈膛 ──
BORE = (1.02, 0.63, 0.33)          # 圓盤的半徑、洞在離中心多遠、洞多大


def revolver(n=3):
    """旋轉的圓盤：`n` 個洞輪流轉到最底下。軸是 y，中心在原點"""
    R, q, r = BORE
    disc = Point(0, 0).buffer(R, 40)
    a = np.arange(n) * 2 * np.pi / n - np.pi / 2
    holes = shapely.union_all([Point(q * np.cos(x), q * np.sin(x)).buffer(r, 18) for x in a])
    g = [kit.plate(disc.difference(holes), -0.09, 0.09, 'gloss', g_(ORANGE), 30)]
    for y0, y1 in ((-0.13, -0.085), (0.085, 0.13)):
        g += [kit.plate(shapely.union_all([Point(q * np.cos(x), q * np.sin(x)).buffer(r + 0.06, 18) for x in a]).difference(holes).intersection(disc.buffer(-0.01)), y0, y1, 'gloss', g_(WHITE), 30), kit.plate(disc.difference(disc.buffer(-0.07)), y0, y1, 'gloss', g_(STEEL), 30), kit.plate(Point(0, 0).buffer(0.20, 16), y0 * 1.3 if y0 < 0 else y0, y1 if y0 < 0 else y1 * 1.3, 'gloss', g_(DARK), 30)]
        for x in a + np.pi / n:
            g.append(kit.plate(translate(rotate(rect(-0.05, -0.16, 0.05, 0.16), np.degrees(x) - 90, origin=(0, 0)), 0.62 * np.cos(x), 0.62 * np.sin(x)), y0 * 1.02, y1 * 1.02, 'glow', CYAN * 0.9, 30))
    return join(g).on_vertices()


def moonsign(part, tint=PALE):
    """發球台的牌子：木頭的地方換成白色的金屬"""
    wood = np.isin(part.layer, [kit.LAYER['wood'], kit.LAYER['rings']])
    part.layer[wood] = kit.LAYER['gloss']
    part.tint[wood] = g_(tint)
    return part


# ── 溫室 ──
def gardener():
    """澆水機器人：履帶、白色的身體，臉朝 -y，頭上長了兩片葉子"""
    g = []
    for s in (-1, 1):
        belt = LineString([(-0.27, 0.13), (0.27, 0.13)]).buffer(0.13, 10)
        y = sorted((s * 0.20, s * 0.36))
        g += [kit.plate(belt, *y, 'gloss', g_(COAL), 35), kit.plate(belt.buffer(-0.045), y[0] - 0.012, y[1] + 0.012, 'gloss', g_(STEEL), 35)]
        g += [box((x - 0.018, y[0] - 0.006, 0.255), (x + 0.018, y[1] + 0.006, 0.272), 'gloss', g_(DARK), 0.0) for x in np.linspace(-0.27, 0.27, 7)]
        g += [cone((x, y[0] - 0.02, 0.13), (x, y[1] + 0.02, 0.13), 0.045, 0.045, ORANGE, 10) for x in (-0.24, 0, 0.24)]
    g += [box((-0.36, -0.25, 0.27), (0.36, 0.25, 0.86), 'gloss', g_(WHITE), 0.09), box((-0.365, -0.255, 0.36), (0.365, 0.255, 0.43), 'gloss', g_('#5fae4a'), 0.004), box((-0.27, -0.262, 0.50), (0.27, -0.235, 0.78), 'gloss', g_(COAL), 0.03)]
    g += [orb((x, -0.264, 0.655), (0.050, 0.012, 0.066), CYAN * 1.1, 'glow', 2) for x in (-0.105, 0.105)]
    t = np.linspace(-0.9, 0.9, 7)
    g.append(tube(np.column_stack([0.07 * np.sin(t), np.full(7, -0.266), 0.585 - 0.028 * np.cos(t)]), 0.008, 5, 'glow', CYAN * 1.1, caps='glow'))
    g += [cone((0, 0.02, 0.85), (0, 0.02, 1.03), 0.018, 0.015, '#5fae4a', 7), leaf(0.24, 0.085, '#6cc04f', 0.25).turn(1.1).move(0, 0.02, 1.02), leaf(0.24, 0.085, '#5bb045', 0.25).turn(-1.3).move(0, 0.02, 1.02)]
    # 水箱和蓮蓬頭
    g += [cone((-0.2, 0.36, 0.56), (0.2, 0.36, 0.56), 0.16, 0.16, BLUE, 18), orb((-0.2, 0.36, 0.56), 0.16, g_(BLUE), level=1), orb((0.2, 0.36, 0.56), 0.16, g_(BLUE), level=1)]
    arm = spline(np.array([(0.36, 0.0, 0.60), (0.56, -0.04, 0.72), (0.60, -0.22, 0.80), (0.56, -0.42, 0.66)]), 12)
    g += [tube(arm, 0.032, 8, 'gloss', g_(STEEL), caps='gloss'), cone(arm[-1] + V(0, 0.02, 0.02), arm[-1] + V(-0.01, -0.07, -0.10), 0.035, 0.105, '#5fae4a', 16)]
    return join(g).on_vertices()


def growwall(l=12.6, high=2.4, n=6, seed=0):
    """二樓底下的植物工廠：一格一格的種植艙，裡面亮著紫紅色的燈。正面在 y=0、朝 -y"""
    w = l / n
    c = [-l / 2 + w * (k + 0.5) for k in range(n)]
    wins = [rect(x - w * 0.37, 0.44, x + w * 0.37, high - 0.40).buffer(-0.15).buffer(0.15, 6) for x in c]
    g = [kit.plate(rect(-l / 2, 0, l / 2, high).difference(shapely.union_all(wins)), 0.0, 0.10, 'gloss', g_(WHITE), 30), kit.plate(rect(-l / 2, 0.0, l / 2, 0.16), -0.02, 0.0, 'gloss', g_('#5fae4a'), 30)]
    g += [kit.plate(q.buffer(0.055, 6).difference(q), -0.03, 0.0, 'gloss', g_(STEEL), 30) for q in wins]
    g += [quads([[(-l / 2, 0.70, 0.2), (l / 2, 0.70, 0.2), (l / 2, 0.70, high), (-l / 2, 0.70, high)]], g_('#39424f')), box((-l / 2, 0.09, 0.30), (l / 2, 0.70, 0.46), 'clay', coat(SOIL, 'clay'), 0.0)]
    for k, x in enumerate(c):
        g += [box((x - w * 0.36, 0.22, high - 0.36), (x + w * 0.36, 0.50, high - 0.30), 'glow', MAGENTA * 1.1, 0.0)]
        kind = k % 3
        if kind == 0:
            g += [lettuce(0.40, seed + k, '#86cc48').move(x - 0.32, 0.34, 0.46), lettuce(0.36, seed + k + 9, '#b05a8a').move(x + 0.36, 0.36, 0.46)]
        elif kind == 1:
            g += [tomato_bush(1.32, seed + k).move(x + 0.05, 0.38, 0.46)]
        else:
            g += [carrot(0.46, seed + k + j).move(x + d, 0.36, 0.46) for j, d in enumerate((-0.5, 0.0, 0.5))]
        g.append(box((x + w * 0.5 - 0.03, 0.09, 0.3), (x + w * 0.5 + 0.03, 0.70, high), 'gloss', g_(PALE), 0.0))
    return join(g).on_vertices()


def planter(l=1.6, wide=0.55, high=0.46, seed=0):
    """長方形的花箱"""
    g = [box((-l / 2, -wide / 2, 0), (l / 2, wide / 2, high), 'gloss', g_(ORANGE), 0.05), box((-l / 2 + 0.05, -wide / 2 + 0.05, high - 0.05), (l / 2 - 0.05, wide / 2 - 0.05, high + 0.008), 'clay', coat(SOIL, 'clay'), 0.0), box((-l / 2 - 0.02, -wide / 2 - 0.02, high - 0.09), (l / 2 + 0.02, wide / 2 + 0.02, high - 0.02), 'gloss', g_(WHITE), 0.012)]
    rng = np.random.default_rng(seed)
    for k in range(int(l / 0.18)):
        x, y = rng.uniform(-l / 2 + 0.12, l / 2 - 0.12), rng.uniform(-wide / 2 + 0.12, wide / 2 - 0.12)
        z = rng.uniform(0.18, 0.36)
        c = ('#f2b632', '#ec5f8c', '#f7f2ea', '#8f6fd0')[k % 4]
        g += [cone((x, y, high), (x, y, high + z), 0.010, 0.008, '#4f8f3c', 5, caps=False), leaf(0.13, 0.035, '#58a045', 0.3, n=3).turn(k * 1.7).move(x, y, high + z * 0.45)]
        g += [leaf(0.075, 0.028, c, 0.0, 0.10, 3).turn(a + k).move(x, y, high + z) for a in np.arange(6) * np.pi / 3] + [orb((x, y, high + z + 0.008), (0.022, 0.022, 0.014), g_('#f6d24a'), level=0)]
    return join(g).on_vertices()


# ── 電磁砲 ──
def cradle(z, wide=0.62):
    """托著砲管的架子：從地面 z=0 到砲管底下 `z`"""
    g = [box((-0.55, -0.28, -0.10), (0.55, 0.28, 0.10), 'gloss', g_(STEEL), 0.03)]
    for s in (-1, 1):
        g += [cone((s * 0.46, y, 0.08), (s * 0.30, y * 0.6, z), 0.055, 0.05, WHITE, 8) for y in (-0.18, 0.18)]
    if z > 1.2:
        g += [cone((-0.40, 0, 0.4), (0.33, 0, z - 0.3), 0.03, 0.03, PALE, 6), cone((0.40, 0, 0.4), (-0.33, 0, z - 0.3), 0.03, 0.03, PALE, 6)]
    g.append(box((-0.44, -0.20, z - 0.07), (0.44, 0.20, z), 'gloss', g_(ORANGE), 0.02))
    return join(g).on_vertices()


# ── 太空電梯 ──
def piston(l=10.0, w=(1.92, 1.84), every=1.25):
    """車廂底下推著它往上的柱子：從 z=-0.16 往下 `l`"""
    a, b = w[0] / 2, w[1] / 2
    g = []
    n = int(round(l / every))
    for k in range(n):
        z1, z0 = -0.16 - k * every, -0.16 - (k + 1) * every
        c = [(-a, -b), (a, -b), (a, b), (-a, b)]
        for i in range(4):
            p, q = np.array(c[i]), np.array(c[(i + 1) % 4])
            e = (q - p) / np.linalg.norm(q - p)
            o = np.array([e[1], -e[0]])
            f = lambda t, z, d=0.0: (*(p + (q - p) * t + o * d), z)
            g.append(quads([[f(0, z0), f(1, z0), f(1, z1), f(0, z1)]], g_(PALE if k % 2 else WHITE)))
            g.append(quads([[f(0.10, z0 + 0.12, 0.006), f(0.90, z0 + 0.12, 0.006), f(0.90, z1 - 0.12, 0.006), f(0.10, z1 - 0.12, 0.006)]], g_(STEEL if k % 2 else BLUE)))
            g.append(quads([[f(0.44, z0 + 0.30, 0.012), f(0.56, z0 + 0.30, 0.012), f(0.56, z1 - 0.30, 0.012), f(0.44, z1 - 0.30, 0.012)]], CYAN * 0.9, 'glow'))
    out = join(g).on_vertices()
    out.coarse = 2.0
    return out


def cage(x0, x1, z0, z1, bar=0.030, every=0.42, up=3):
    """一面柵欄：在 x–z 平面、y=0"""
    g = [cone((x, 0, z0), (x, 0, z1), bar * 1.3, bar * 1.3, PALE, 6) for x in np.linspace(x0, x1, up)]
    g += [cone((x0, 0, z), (x1, 0, z), bar, bar, WHITE, 5, caps=False) for z in np.arange(z0, z1 + 0.01, every)]
    return join(g).on_vertices()


def station(r0, r1, deep=1.5):
    """環形太空站的外殼：中心在原點，甲板在 z=0。一圈白色的管子、窗戶、輪輻，中間是纜繩的接頭"""
    mid, k = (r0 + r1) / 2, np.linspace(0, 2 * np.pi, 73)
    q = 0.86
    ring = np.column_stack([mid * np.cos(k), mid * np.sin(k), np.full(73, -0.95)])
    t = np.linspace(0, 2 * np.pi, 13)
    shell = np.stack([np.column_stack([(mid + (r1 - mid) * 0.90 * np.cos(a)) * np.cos(k), (mid + (r1 - mid) * 0.90 * np.cos(a)) * np.sin(k), np.full(73, -0.98 + q * np.sin(a))]) for a in t])
    s = surface(shell, 'gloss', tint=g_(WHITE))
    c = ring[np.tile(np.arange(73), 13)]
    if (s.n * (s.p - c)).sum(1).mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    g = [s]
    g += [tube(np.column_stack([(r1 - (r1 - mid) * 0.10 + 0.012) * np.cos(k), (r1 - (r1 - mid) * 0.10 + 0.012) * np.sin(k), np.full(73, z)]), 0.05, 6, 'gloss', g_(ORANGE), caps=None) for z in (-1.30, -0.62)]
    for a in np.arange(0, 2 * np.pi, np.pi / 12):
        g.append(porthole(0.17, 1.0).turn(a + np.pi / 2).move((r1 - (r1 - mid) * 0.10 + 0.01) * np.cos(a), (r1 - (r1 - mid) * 0.10 + 0.01) * np.sin(a), -0.96))
    for a in np.arange(6) * np.pi / 3 + 0.3:
        d = V(np.cos(a), np.sin(a), 0)
        g.append(cone(d * 0.42 + Z * -1.15, d * (r0 + 0.5) + Z * -0.98, 0.16, 0.16, PALE, 12, caps=False))
    g += [drum([(0, -2.6), (0.30, -2.5), (0.46, -2.1), (0.52, -1.9), (0.52, -0.6), (0.40, -0.45), (0.22, -0.40), (0.16, 0.7), (0.07, 0.95), (0, 0.95)], 22, WHITE), drum([(0.535, -1.62), (0.535, -1.40)], 22, ORANGE), drum([(0.535, -1.0), (0.535, -0.9)], 22, BLUE)]
    return join(g).on_vertices()


def beads(a, b, every=5.0, r=0.045):
    """通到天上的纜繩，每隔一段有一顆燈"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    n = int(np.linalg.norm(b - a) / every)
    g = [cone(a, b, r, r * 0.8, '#dfe6ee', 7)]
    g += [orb(a + (b - a) * (k + 0.5) / n, r * 2.6, (CYAN, WARM)[k % 2] * 1.2, 'glow', 1) for k in range(n)]
    out = join(g).on_vertices()
    out.coarse = 4.0
    return out


def satellite():
    """繞著洞口飛的小衛星：金色的身體、兩片太陽能板，往 +y 飛。底部在 z=0"""
    g = [foil(box((-0.13, -0.12, 0.10), (0.13, 0.12, 0.38), 'gloss', g_(FOIL), 0.02), 3, 0.10, 0.012), box((-0.10, 0.118, 0.17), (0.10, 0.128, 0.31), 'gloss', g_(COAL), 0.004), box((-0.05, 0.124, 0.21), (0.05, 0.134, 0.27), 'glow', CYAN, 0.0)]
    for s in (-1, 1):
        g += [cone((0, s * 0.12, 0.24), (0, s * 0.22, 0.24), 0.016, 0.016, STEEL, 6)]
        g += [box((-0.02, min(s * 0.20, s * 0.47), 0.07), (0.02, max(s * 0.20, s * 0.47), 0.41), 'gloss', g_('#2c57ae'), 0.004)]
        g += [box((-0.024, min(s * y, s * (y + 0.012)), 0.07), (0.024, max(s * y, s * (y + 0.012)), 0.41), 'gloss', g_(PALE), 0.0) for y in (0.20, 0.284, 0.372, 0.458)]
        g += [box((-0.024, min(s * 0.20, s * 0.47), z - 0.006), (0.024, max(s * 0.20, s * 0.47), z + 0.006), 'gloss', g_(PALE), 0.0) for z in (0.076, 0.24, 0.404)]
    g += [reflector(0.13, 0.10, WHITE, 14, False).turn(-1.1, 0).move(0, 0, 0.42), cone((0.07, -0.05, 0.38), (0.10, -0.09, 0.62), 0.006, 0.004, PALE, 4), orb((0.10, -0.09, 0.625), 0.018, hexa('#ff5a3a') * 1.8, 'glow', 0)]
    return join(g).on_vertices()


def tracker():
    """追著太陽轉的板子：一根柱子頂著一片站起來的太陽能板，寬 1.72、從 z=0.06 到 1.10"""
    p = cells(1.72, 1.04, 6, 4).turn(np.pi / 2, 0)
    lo, hi = p.p.min(0), p.p.max(0)
    p = p.move(-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, 0.06 - lo[2])
    q = p.copy().turn(np.pi)
    g = [p.move(0, -0.045, 0), q.move(0, 0.045, 0), cone((0, 0, 0), (0, 0, 1.22), 0.055, 0.055, STEEL, 10), orb((0, 0, 1.26), 0.085, g_(ORANGE), level=1)]
    return join(g).on_vertices()


# ── 佈景 ──
def ship():
    """停在發射場的火箭：白色的長筒、橘色的環、四隻張開的腳。高 11"""
    prof = [(0.0, 1.55), (1.18, 1.55), (1.30, 1.70), (1.30, 7.2), (1.24, 7.9), (1.06, 8.8), (0.74, 9.75), (0.36, 10.45), (0.0, 10.75)]
    q = spline(np.array([(r, 0, z) for r, z in prof[2:]]), step=0.22)
    body = lathe([prof[0], prof[1], *[(max(p[0], 0.0), p[2]) for p in q]], 36, 'gloss', 1.0, 60)
    body = banded(body, [1.72, 2.05, 2.75, 3.05, 6.55, 7.05, 9.35], [DARK, ORANGE, WHITE, NAVY, WHITE, ORANGE, WHITE, ORANGE])
    g = [body]
    for k in range(3):
        a = k * 2 * np.pi / 3 + 0.4
        g.append(lathe([(0.17, 1.60), (0.20, 1.40), (0.33, 1.05), (0.41, 0.80), (0.38, 0.80), (0.28, 1.08), (0.10, 1.42), (0.0, 1.42)], 20, 'gloss', g_(STEEL), 50).move(0.55 * np.cos(a), 0.55 * np.sin(a), 0))
    for k in range(4):
        a = np.pi / 4 + k * np.pi / 2
        d = V(np.cos(a), np.sin(a), 0)
        foot = d * 2.75
        g += [cone(d * 1.20 + Z * 3.4, foot + Z * 0.16, 0.11, 0.085, WHITE, 9), cone(d * 1.16 + Z * 1.85, foot * 0.72 + Z * 1.12, 0.06, 0.06, STEEL, 8), drum([(0, 0), (0.46, 0), (0.42, 0.09), (0.14, 0.15), (0, 0.16)], 18, DARK).move(*foot)]
        g += [box((-0.20, -0.05, 2.1), (0.20, 0.10, 3.5), 'gloss', g_(WHITE), 0.04).move(0, -1.31, 0).turn(a + np.pi / 2)]
    for a in np.arange(8) * np.pi / 4 + 0.2:
        g.append(porthole(0.20, 1.0).turn(a + np.pi / 2).move(np.cos(a) * 1.262, np.sin(a) * 1.262, 7.55))
    door = rect(-0.42, 0, 0.42, 0.95).buffer(-0.18).buffer(0.18, 6)
    bend = lambda p: np.column_stack([p[:, 0], p[:, 1] - np.sqrt(np.maximum(1.30 ** 2 - p[:, 0] ** 2, 0)), p[:, 2]])
    g += [kit.finer(kit.plate(s, y0, y1, 'gloss', g_(c)), 0.3).warp(bend).move(0, 0, 4.6) for s, y0, y1, c in ((door.buffer(0.09).difference(door), -0.08, 0.05, ORANGE), (door, -0.04, 0.02, STEEL))]
    g += [cone((x, -1.42, 1.0), (x, -1.42, 4.6), 0.022, 0.022, PALE, 6) for x in (-0.18, 0.18)] + [cone((-0.18, -1.42, z), (0.18, -1.42, z), 0.016, 0.016, PALE, 5, caps=False) for z in np.arange(1.1, 4.6, 0.24)]
    g += [cone((0, 0, 10.7), (0, 0, 11.4), 0.022, 0.010, STEEL, 6), orb((0, 0, 11.42), 0.06, hexa('#ff5a4a') * 2.2, 'glow', 1)]
    return join(g).on_vertices()


def gantry(high=9.0):
    """火箭旁邊的塔架：上面有一條伸過去的走道"""
    g = [truss((0, 0, 0), (0, 0, high), 1.25, 1.25, 0.045, ORANGE)]
    for z in (4.62, 7.0):
        g += [box((-0.7, -0.7, z - 0.10), (0.7, 0.7, z), 'gloss', g_(STEEL), 0.01), box((0.6, -0.34, z - 0.10), (2.55, 0.34, z), 'gloss', g_(STEEL), 0.01)]
        g += [cone((0.6, y, z + 0.55), (2.5, y, z + 0.55), 0.022, 0.022, YELLOW, 6) for y in (-0.34, 0.34)] + [cone((x, y, z), (x, y, z + 0.55), 0.016, 0.016, YELLOW, 5, caps=False) for y in (-0.34, 0.34) for x in np.linspace(0.75, 2.45, 5)]
    g += [cone((0, 0, high), (0, 0, high + 1.3), 0.04, 0.02, PALE, 6), orb((0, 0, high + 1.32), 0.075, hexa('#ff5a4a') * 2.2, 'glow', 1)]
    return join(g).on_vertices()


def pock(r=0.6, seed=0):
    """小隕石坑：一圈鼓起來的土，中間凹下去"""
    n = 22
    t = np.linspace(0, 2 * np.pi, n + 1)
    prof = [(0.02, 0.030), (0.45, 0.034), (0.72, 0.085), (0.92, 0.150), (1.06, 0.140), (1.32, 0.050), (1.75, -0.045)]
    w = 1 + 0.07 * np.sin(t * 3 + seed) + 0.05 * np.sin(t * 5 + seed * 2.1)
    g = np.stack([np.column_stack([np.cos(t) * a * r * w, np.sin(t) * a * r * w, np.full(n + 1, z * r)]) for a, z in prof])
    s = surface(g, 'plaster')
    if s.n[:, 2].mean() < 0:
        s.f, s.n = s.f[:, ::-1], -s.n
    k = np.repeat(np.array([0.60, 0.62, 0.76, 0.98, 1.02, 0.90, 0.80]), n + 1)
    s.tint = V(0.50, 0.565, 0.735)[None] * k[:, None] * 0.92
    return s


def monolith():
    """月球上不應該有的東西"""
    return box((-1.0, -0.22, -0.4), (1.0, 0.22, 4.1), 'gloss', V(0.012, 0.012, 0.014), 0.012)


def platform(r=4.6, turn=0.0):
    """火箭的停機坪：八角形的板子，邊上一圈黃黑膠帶"""
    p = octagon(r, 0, 0.5, turn)[:, :2]
    s = Polygon(p)
    g = [flat_on(lay(s, 0.16, STEEL, 0.0, 'gloss')), *[quads([[(*p[i], -0.6), (*p[(i + 1) % 8], -0.6), (*p[(i + 1) % 8], 0.16), (*p[i], 0.16)]], g_(PALE)) for i in range(8)]]
    ring = s.buffer(-0.12).difference(s.buffer(-0.42))
    g.append(lay(ring, 0.16, YELLOW, 0.004, 'gloss'))
    g += [lay(Point(0, 0).buffer(b, 32).difference(Point(0, 0).buffer(a, 32)), 0.16, WHITE, 0.004, 'gloss') for a, b in ((2.0, 2.14), (3.1, 3.2))]
    g.append(bulbs([(*q * 0.985, 0.20) for q in p], 0.09, CYAN, 1))
    return join(g).on_vertices()


def arch(text, span=6.4, high=3.5):
    """入口的牌樓：兩根桁架撐著一塊發亮的招牌。朝 -y"""
    g = [truss((s * span / 2, 0, 0), (s * span / 2, 0, high + 0.55), 0.42, 0.55, 0.034, WHITE) for s in (-1, 1)]
    g += [truss((-span / 2, 0, high - 0.62), (span / 2, 0, high - 0.62), 0.30, 0.55, 0.026, WHITE)]
    p = rect(-span / 2 + 0.35, -0.62, span / 2 - 0.35, 0.62)
    g += [kit.plate(p.buffer(-0.1).buffer(0.1, 5), -0.10, 0.12, 'gloss', g_(NAVY), 30).move(0, 0, high + 0.12), kit.plate(p.buffer(0.06).difference(p.buffer(-0.02)), -0.14, 0.14, 'gloss', g_(ORANGE), 30).move(0, 0, high + 0.12)]
    t = rig.letters(text, 0.82, 0.05, 0.016, '#ffffff')
    t.layer[:] = kit.LAYER['glow']
    t.tint = np.tile(hexa('#f2fbff') * 1.25, (len(t.p), 1))
    g += [t.move(0, -0.13, high + 0.12), *[drum([(0, 0), (0.42, 0), (0.36, 0.12), (0, 0.12)], 16, STEEL).move(s * span / 2, 0, 0) for s in (-1, 1)]]
    return join(g).on_vertices()
