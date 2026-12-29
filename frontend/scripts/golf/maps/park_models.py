"""遊樂園的模型：小丑、咖啡杯、碰碰車、摩天輪、大力士、夾娃娃機、地鼠、馬戲團、雲霄飛車，還有坐在上面的動物。

長度是公尺，Z 朝上；沒特別說的話正面朝 -y、底在 z = 0。
"""
import functools

import numpy as np
import shapely
from shapely.affinity import rotate, scale, translate
from shapely.geometry import LineString, Point, Polygon, box as rect

import kit
import lane
import pirate_models as pm
import rig
import sculpt as s
from kit import V, box, hexa, join, lathe, mesh, smooth, spline, surface, tube, unit
from kitchen_models import bar, disc, film, orb
from toys_models import coat, cone, flat_on, lay, post, slab, star, two_sides, upward

RED, CREAM, TEAL, MUSTARD, NAVY, PINK, SKY, PLUM, ORANGE, GREEN = '#d8323c', '#f8f0dd', '#2a9d99', '#f2b632', '#2c4078', '#f290aa', '#66bfe6', '#8b4d9f', '#ee7a28', '#5cab52'
INK, WHITE, STEEL, WOOD = '#1d1a1c', '#fbf8f1', '#c9ced4', '#c08a52'
BRIGHT = (RED, MUSTARD, TEAL, SKY, PINK, ORANGE, PLUM, GREEN)
Z = V(0, 0, 1)
WARM = V(1.9, 1.45, 0.72)          # 亮著的燈泡


def blend(k, a, b):
    k = np.asarray(k, float)[..., None]
    return np.asarray(a, float) * (1 - k) + np.asarray(b, float) * k


# ── 小零件 ──
def bulbs(at, r=0.05, tint=WARM, level=0):
    """一顆一顆亮著的燈泡"""
    p, f = kit.ico(level)
    at = np.asarray(at, float).reshape(-1, 3)
    q = (p[None] * r + at[:, None]).reshape(-1, 3)
    k = np.arange(len(at)) * len(p)
    tint = np.broadcast_to(np.asarray(tint, float), (len(at), 3))
    return kit.Part(q, (f[None] + k[:, None, None]).reshape(-1, 3), np.tile(p, (len(at), 1)), q[:, :2], 'glow', np.repeat(tint, len(p), 0))


def along(path, every, start=None):
    """沿著一條線，每隔 `every` 公尺一個點"""
    p = np.asarray(path, float)
    q = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    n = max(1, int(round(q[-1] / every)))
    t = (np.arange(n) + 0.5) * q[-1] / n if start is None else np.arange(start, q[-1] + 1e-6, q[-1] / n)
    return np.column_stack([np.interp(t, q, p[:, k]) for k in range(3)])


def striped(path, r, a, b, n=3, twist=2.2, sides=12, layer='gloss', up=(0, 0, 1)):
    """拐杖糖一樣的圓管：條紋順著格子扭上去，邊界才乾淨。`n`：一圈幾條；`twist`：一公尺扭幾弧度"""
    p = np.asarray(path, float)
    q = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    d, x, u = kit.frames(p, up)
    half = max(2, sides // (2 * n))
    g = []
    for i in range(2 * n):
        t = np.linspace(i, i + 1, half + 1) * np.pi / n
        a_ = t[None] + q[:, None] * twist
        way = x[:, None] * np.cos(a_)[..., None] + u[:, None] * np.sin(a_)[..., None]
        part = surface(p[:, None] + way * r, layer, np.stack(np.broadcast_arrays(q[:, None], t[None]), -1), coat((a, b)[i % 2], layer))
        if (part.n * way.reshape(-1, 3)).sum(-1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        g.append(part)
    return join(g)


def knob(at, r, color, layer='gloss', level=2):
    return orb(tuple(at), r, color, layer, level)


def loft(rows, color, layer='gloss', angle=35, close=(False, False), tint=None):
    """一圈一圈疊起來的形狀：`rows` 是（圈, 點, 3），每一圈從上面看逆時針。`close`：底、頂要不要封起來"""
    g = np.asarray(rows, float)
    r, c = g.shape[:2]
    i, j = np.meshgrid(np.arange(r - 1), np.arange(c), indexing='ij')
    k = (j + 1) % c
    f = np.stack([i * c + j, i * c + k, (i + 1) * c + k, (i + 1) * c + j], -1).reshape(-1, 4)
    f = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    p = g.reshape(-1, 3)
    for e, want in ((0, close[0]), (r - 1, close[1])):
        if want:
            p = np.vstack([p, g[e].mean(0)])
            q = np.arange(c)
            cap = np.column_stack([e * c + q, e * c + (q + 1) % c, np.full(c, len(p) - 1)])
            f = np.concatenate([f, cap if e else cap[:, ::-1]])
    return mesh(p, f, layer, angle, coat(color, layer) if tint is None else tint)


def oval(a, b, n=28, k=2.0, z=0.0, at=(0, 0)):
    """超橢圓：`k` 越大越方"""
    t = np.arange(n) * 2 * np.pi / n
    c, d = np.cos(t), np.sin(t)
    return np.column_stack([at[0] + a * np.sign(c) * np.abs(c) ** (2 / k), at[1] + b * np.sign(d) * np.abs(d) ** (2 / k), np.full(n, float(z))])


def words(text, high, color=CREAM, deep=0.03, bold=0.012, layer='painted', fine=3):
    """站著的字：朝 -y，中心在原點"""
    g = rig.letters(text, high, deep, bold, '#ffffff', fine)
    g.layer[:] = kit.LAYER[layer]
    g.tint = np.tile(coat(color, layer), (len(g.p), 1))
    return g


def marquee(text, high=0.62, plate=RED, ink=CREAM, pad=0.42, bulb=0.05, trim=MUSTARD, deep=0.16):
    """招牌：圓角的板子、金邊、一圈燈泡。朝 -y，中心在原點"""
    g = words(text, high, ink)
    lo, hi = g.p.min(0), g.p.max(0)
    a, b = (hi[0] - lo[0]) / 2 + pad, high / 2 + pad * 0.72
    shape = rect(-a, -b, a, b).buffer(-0.24).buffer(0.24, 6)
    back = kit.plate(shape, 0, deep, 'painted', coat(plate))
    frame = kit.plate(shape.buffer(0.07, 6).difference(shape.buffer(-0.035, 6)), -0.035, deep + 0.01, 'gloss', coat(trim, 'gloss'))
    ring = np.array(shape.buffer(-0.15, 6).exterior.coords)
    ring = along(np.column_stack([ring[:, 0], np.full(len(ring), -0.02), ring[:, 1]]), 0.26)
    return join([back, frame, g.move(0, -0.02, 0), bulbs(ring, bulb)])


def pennants(a, b, n=9, sag=0.7, size=0.42, colors=BRIGHT, seed=0):
    """一串三角旗"""
    t = np.linspace(0, 1, 25)
    a, b = np.asarray(a, float), np.asarray(b, float)
    line = a + (b - a) * t[:, None] - Z * (sag * 4 * t * (1 - t))[:, None]
    out = [tube(line, 0.014, 4, 'cloth', coat(CREAM, 'cloth'), caps=None)]
    d = unit(b - a)
    for i in range(n):
        k = (i + 0.5) / n
        c = a + (b - a) * k - Z * sag * 4 * k * (1 - k)
        w = size * 0.42
        q = np.array([c - d * w, c + d * w, c - Z * size + np.cross(d, Z) * 0.05 * np.sin(i * 2.1 + seed)])
        out.append(two_sides(mesh(q, [[0, 2, 1]], 'cloth', 180, coat(colors[(i + seed) % len(colors)], 'cloth')), 0.8, 0.006))
    return join(out)


def awning(w, d, drop=0.42, a=RED, b=CREAM, n=None, high=0.0, curve=0.25):
    """條紋遮雨棚：後面（y = 0）高、前面（y = -d）低，前緣一片一片圓圓的垂邊"""
    n = n or max(3, int(round(w / 0.42)) // 2 * 2 + 1)
    x = np.linspace(-w / 2, w / 2, n + 1)
    t = np.linspace(0, 1, 7)
    out = []
    for i in range(n):
        c = coat((a, b)[i % 2], 'cloth')
        y, z = -d * t, high - drop * (t + curve * t * (1 - t) * -2)
        g = np.stack([np.column_stack([np.full(7, q), y, z]) for q in (x[i], x[i + 1])], 1)
        out.append(two_sides(upward(surface(g, 'cloth', tint=c)), 0.7, 0.01))
        m = (x[i] + x[i + 1]) / 2
        r = (x[i + 1] - x[i]) / 2
        q = np.linspace(np.pi, 2 * np.pi, 9)
        edge = np.vstack([[(x[i], -d, high - drop), (x[i + 1], -d, high - drop)][::-1], np.column_stack([m + r * np.cos(q), np.full(9, -d - 0.004), high - drop - 0.10 + r * 0.9 * np.sin(q)])])
        out.append(two_sides(mesh(edge, [[0, k, k + 1] for k in range(1, len(edge) - 1)], 'cloth', 180, c), 0.75, 0.01))
    return join(out)


def canopy(r, high, drop=0.35, a=RED, b=CREAM, n=16, knob_=MUSTARD, belly=0.18, tip=0.35, layer='cloth'):
    """一圈條紋的圓頂篷：邊緣在 z = 0，尖頂在 z = high"""
    t = np.linspace(0, 1, 9)
    out = []
    step = 2 * np.pi / n
    prof_r = r * (1 - t)
    prof_z = high * (t - belly * np.sin(np.pi * t))
    for i in range(n):
        q = np.linspace(i, i + 1, 4) * step
        c = coat((a, b)[i % 2], layer)
        g = np.stack([np.column_stack([prof_r * np.cos(k), prof_r * np.sin(k), prof_z]) for k in q], 1)
        out.append(two_sides(upward(surface(g, layer, tint=c)), 0.72, 0.012))
        m, half = (i + 0.5) * step, step / 2
        e = np.linspace(-1, 1, 9)
        low = np.column_stack([r * np.cos(m + e * half), r * np.sin(m + e * half), -drop * (0.45 + 0.55 * np.sqrt(np.clip(1 - e ** 2, 0, 1)))])
        top = low * [1, 1, 0]
        f = surface(np.stack([low, top], 0), layer, tint=c)
        if (f.n[:, :2] * f.p[:, :2]).sum(1).mean() < 0:
            f.f, f.n = f.f[:, ::-1], -f.n
        out.append(two_sides(f, 0.72, 0.012))
    out += [orb((0, 0, high + tip * 0.3), tip * 0.5, knob_, 'gloss', 1), lathe([(0.03, high + tip * 0.5), (0.02, high + tip * 1.4), (0, high + tip * 1.5)], 8, 'gloss', coat(knob_, 'gloss'))]
    return join(out)


# ── 坐遊樂設施的動物 ──
FUR = dict(bear=('#b9804a', '#e8c79a'), rabbit=('#f1e7dc', '#f6b7bf'), cat=('#e79a4a', '#fbe9d2'), frog=('#6fb552', '#d9ecae'), panda=('#f6f2ea', '#26242a'), pig=('#f4b0b6', '#f8cdd0'), chick=('#f7cf4c', '#ef8a2a'), koala=('#9aa3ad', '#e6e2de'))


@functools.lru_cache(maxsize=None)
def _critter(kind, shirt, arms, lite):
    fur, light = FUR[kind]
    k = 1 if lite else 2
    P = []
    # 身體：穿著衣服，坐著
    P.append(lathe([(0, 0.0), (0.21, 0.01), (0.27, 0.10), (0.26, 0.24), (0.20, 0.40), (0.13, 0.49), (0, 0.52)], 14 if lite else 20, 'cloth', coat(shirt, 'cloth'), 60))
    head = V(0, -0.02, 0.72)
    P.append(orb(tuple(head), (0.285, 0.26, 0.255), fur, 'cloth', k))
    # 手：往前（握方向盤）、往上（歡呼）或放在旁邊
    for x in (-1, 1):
        q = dict(front=[(0.19 * x, 0, 0.40), (0.27 * x, -0.14, 0.32), (0.16 * x, -0.30, 0.34)], up=[(0.19 * x, 0, 0.40), (0.33 * x, -0.04, 0.58), (0.40 * x, -0.06, 0.84)], down=[(0.19 * x, 0, 0.40), (0.30 * x, -0.06, 0.26), (0.24 * x, -0.16, 0.12)])[arms]
        P += [tube(spline(np.array(q, float), 6), np.linspace(0.075, 0.06, 6), 7, 'cloth', coat(shirt, 'cloth')), orb(q[-1], 0.082, fur, 'cloth', 1)]
    eye = lambda x, y, z, r=0.036: [orb((x, y, z), (r, r * 0.8, r * 1.15), INK, 'gloss', 1), orb((x + r * 0.3, y - r * 0.7, z + r * 0.5), r * 0.32, WHITE, 'gloss', 0)]
    face = lambda x, z, d=0.0: float(head[1] - 0.26 * np.sqrt(max(0.05, 1 - (x / 0.285) ** 2 - ((z - head[2]) / 0.255) ** 2)) - d)
    if kind == 'frog':
        for x in (-0.14, 0.14):
            P += [orb((x, -0.08, 0.95), 0.095, fur, 'cloth', k), orb((x, -0.145, 0.965), (0.06, 0.045, 0.06), WHITE, 'gloss', 1), orb((x, -0.185, 0.965), (0.028, 0.02, 0.04), INK, 'gloss', 1)]
        q = np.linspace(-1, 1, 9)
        P.append(tube(np.array([(0.17 * a, face(0.17 * a, 0.64 + 0.05 * a * a, 0.005), 0.64 + 0.05 * a * a) for a in q]), 0.012, 5, 'clay', coat('#3d6a2c', 'clay'), caps=None))
        P.append(orb((0, -0.17, 0.60), (0.20, 0.10, 0.11), light, 'cloth', 1))
        return join(P).on_vertices()
    for x in (-1, 1):
        if kind == 'panda':
            P.append(orb((0.115 * x, face(0.115 * x, 0.76) + 0.035, 0.755), (0.07, 0.05, 0.085), light, 'cloth', 1))
        P += eye(0.112 * x, face(0.112 * x, 0.77) + 0.008 - (0.018 if kind == 'panda' else 0), 0.77)
    if kind == 'chick':
        P += [mesh(np.array([(-0.075, -0.25, 0.70), (0.075, -0.25, 0.70), (0, -0.40, 0.685), (0, -0.25, 0.745), (0, -0.25, 0.65)]), [[0, 2, 3], [2, 1, 3], [0, 4, 2], [4, 1, 2]], 'clay', 20, coat(light, 'clay')), tube(np.array([(0, 0, 0.96), (0.03, 0.02, 1.05), (0.0, 0.05, 1.10)]), 0.018, 5, 'cloth', coat(fur, 'cloth'))]
        return join(P).on_vertices()
    snout = (0.115, 0.08, 0.085) if kind != 'pig' else (0.10, 0.075, 0.078)
    P.append(orb((0, -0.235, 0.665), snout, light if kind != 'panda' else fur, 'cloth', 1))
    P.append(orb((0, -0.312, 0.70), (0.042, 0.025, 0.03) if kind != 'koala' else (0.06, 0.04, 0.085), INK if kind != 'pig' else '#d9808a', 'gloss', 1))
    if kind == 'pig':
        P += [orb((x, -0.312, 0.665), (0.014, 0.01, 0.02), '#8d4350', 'clay', 0) for x in (-0.032, 0.032)]
    ear = dict(bear=(0.10, 0.045, 0.10), panda=(0.10, 0.045, 0.10), koala=(0.15, 0.055, 0.14), pig=(0.08, 0.03, 0.10)).get(kind)
    for x in (-1, 1):
        if ear:
            c = (0.215 * x, 0.0, 0.915) if kind != 'koala' else (0.27 * x, 0.0, 0.86)
            P += [orb(c, ear, light if kind == 'panda' else fur, 'cloth', 1), orb((c[0], c[1] - ear[1] * 0.75, c[2]), (ear[0] * 0.6, ear[1] * 0.5, ear[2] * 0.6), light, 'cloth', 1)]
        elif kind == 'rabbit':
            P += [orb((0, 0, 0.20), (0.065, 0.04, 0.22), fur, 'cloth', 1).turn(0.22 * x, 1).move(0.11 * x, 0.0, 0.88), orb((0, -0.028, 0.20), (0.035, 0.02, 0.17), light, 'cloth', 1).turn(0.22 * x, 1).move(0.11 * x, 0.0, 0.88)]
        elif kind == 'cat':
            tri = lambda w, h, y, c: mesh(np.array([(-w, y, 0), (w, y, 0), (0, y + 0.01, h), (0, y + 0.07, 0.0)]), [[0, 1, 2], [1, 3, 2], [3, 0, 2]], 'cloth', 60, coat(c, 'cloth'))
            P += [join([tri(0.095, 0.17, -0.03, fur), tri(0.055, 0.11, -0.036, light)]).turn(0.30 * x, 1).move(0.165 * x, -0.02, 0.885)]
    return join(P).on_vertices()


def critter(kind='bear', shirt=TEAL, arms='front', lite=False):
    """坐著的動物，臉朝 -y，高大約 1；屁股在原點"""
    return _critter(kind, shirt, arms, lite).copy()


# ── 1 小丑 ──


def _smile(p):
    """嘴巴的洞（從正面看）：小於 0 是洞裡面"""
    q = p.copy()
    q[:, 1] = 0
    return s.limb(q, (-0.42, 0, 0.66), (0.42, 0, 0.66), 0.84, 0.84)


def _skin(p):
    """小丑的臉在這個 (x, z) 的 y 是多少"""
    k = np.clip(1 - (p[:, 0] / 3.25) ** 2 - ((p[:, 2] - 2.75) / 3.35) ** 2, 0.02, 1)
    return 1.75 - 2.35 * np.sqrt(k)


def clown():
    """小丑的頭：嘴巴張開朝 -y，嘴裡的地板在 z = 0；大滾筒從後腦勺穿出去"""
    def head(p):
        d = s.ball(p, (0, 1.75, 2.75), (3.25, 2.35, 3.35))
        for x in (-1, 1):
            d = s.weld(d, s.ball(p, (1.95 * x, 0.05, 1.75), (0.95, 0.75, 0.85)), 0.45)         # 臉頰
            d = s.weld(d, s.ball(p, (3.25 * x, 1.9, 2.7), (0.42, 0.62, 0.85)), 0.12)            # 耳朵
        d = s.weld(d, s.ball(p, (0, -0.25, -0.35), (1.0, 0.7, 0.55)), 0.35)                       # 下巴
        q = _smile(p)
        lips = np.hypot(q - 0.10, p[:, 1] - _skin(p) + 0.05) - 0.23
        d = s.weld(d, lips, 0.07)
        tunnel = np.maximum(np.hypot(p[:, 0], p[:, 2] - 1.24) - 1.50, 0.5 - p[:, 1])
        return s.cut(s.cut(d, q, 0.05), tunnel, 0.05)
    g = s.carve(head, (-3.95, -1.35, -0.80), (3.95, 4.25, 6.25), 0.16, 'gloss')
    # 臉上的顏色：先沿著每一塊的邊緣把三角形切開，邊界才乾淨
    front = lambda p: 1.0 - p[:, 1]
    eyes = lambda p: 1 - ((np.abs(p[:, 0]) - 1.12) / 0.74) ** 2 - ((p[:, 2] - 3.75) / 1.22) ** 2
    muzzle = lambda p: 1 - np.abs(p[:, 0] / 2.0) ** 2.2 - np.abs((p[:, 2] - 0.66) / 1.32) ** 2.2
    lips = lambda p: 0.335 - _smile(p)
    inner = lambda p: 0.035 - _smile(p)
    hole = lambda p: 1.56 - np.hypot(p[:, 0], p[:, 2] - 1.24)
    g = s.split(g, [eyes, muzzle, lips, inner])

    def which(p, n):
        k = np.zeros(len(p), int)
        k[((eyes(p) > 0) | (muzzle(p) > 0)) & (front(p) > 0)] = 1
        k[(lips(p) > 0) & (front(p) > 0) & (np.abs(p[:, 1] - _skin(p)) < 0.62)] = 2
        k[(inner(p) > 0) | ((hole(p) > 0) & (p[:, 1] > 0.3))] = 3
        return k
    g = s.patch(g, which, [coat(c, 'gloss') for c in ('#f3bf98', '#fbf6ec', '#cf2130', '#5c1220')])
    skin, rose = coat('#f3bf98', 'gloss'), coat('#ee8f8c', 'gloss')
    k = 0.75 * smooth(1.0, 0.35, np.hypot((np.abs(g.p[:, 0]) - 2.05) / 0.85, (g.p[:, 2] - 1.85) / 0.75)) * (g.p[:, 1] < 1.2) * (np.abs(g.tint - skin).max(1) < 1e-6)
    g.tint = blend(k, g.tint, rose)
    P = [g]
    # 眼睛：黑眼珠往下看著球，藍色的眼影、眉毛
    for x in (-1, 1):
        at = V(1.12 * x, 0, 3.62)
        at[1] = float(_skin(at[None])[0]) + 0.10
        P += [pm.eyeball(tuple(at), unit(V(-0.10 * x, -1, -0.22)), 0.50, '#fdfbf4', '#1b2f66', 0.62)]
        q = np.linspace(-1, 1, 11)
        brow = np.column_stack([1.15 * x + 0.62 * q, 0 * q, 4.98 + 0.36 * (1 - q ** 2) + 0.10 * q * x])
        brow[:, 1] = _skin(brow) - 0.02
        P.append(tube(brow, 0.115 * np.sqrt(np.clip(1 - q ** 2, 0.06, 1)), 9, 'clay', coat('#2c4aa0', 'clay')))
        tear = np.array([(1.12 * x, 0, 2.62), (1.12 * x, 0, 2.30), (1.12 * x, 0, 2.05)])
        tear[:, 1] = _skin(tear) - 0.01
        P.append(tube(tear, np.array([0.02, 0.13, 0.05]), 9, 'gloss', coat('#3f8fd0', 'gloss')))
    P.append(orb((0, -0.98, 2.42), 0.60, RED, 'gloss', 3))
    # 頭髮：一團一團的橘色捲毛
    rng = np.random.default_rng(4)
    p, f = kit.ico(2)
    for x in (-1, 1):
        for i in range(46):
            a, b = i * 2.39996, np.sqrt((i + 0.5) / 46)
            c = V(x * (3.12 + 0.95 * np.sqrt(1 - 0.8 * b * b)), 1.75 + 1.35 * np.sin(a) * b, 3.75 + 1.55 * np.cos(a) * b)
            r = rng.uniform(0.34, 0.50)
            n = kit.N0(p * 5 + i * 5.1, 1, 2)
            q = p * r * (1 + 0.20 * n)[:, None] + c
            g = mesh(q, f, 'cloth', 180)
            g.tint = coat(('#ef7a22', '#e4661a', '#f59034')[i % 3], 'cloth') * (0.50 + 0.62 * np.linalg.norm(g.p - c, axis=1) / r)[:, None]
            P.append(g)
    # 帽子：歪歪的小禮帽，插一朵花
    hat = join([lathe([(1.45, 0.0), (1.50, 0.05), (1.45, 0.10), (0.92, 0.12), (0.86, 0.30), (0.90, 1.20), (0.84, 1.34), (0, 1.38)], 36, 'cloth', coat(TEAL, 'cloth'), 40), lathe([(0.89, 0.14), (0.905, 0.14), (0.915, 0.50), (0.90, 0.50)], 36, 'cloth', coat(MUSTARD, 'cloth'), 40)])
    stem = spline(np.array([(0.55, -0.72, 0.40), (0.72, -0.85, 1.2), (0.62, -0.95, 1.85)]), 9)
    bloom = join([*[orb((0.26 * np.cos(a), 0, 0.26 * np.sin(a)), (0.17, 0.06, 0.17), WHITE, 'cloth', 1) for a in np.arange(6) * np.pi / 3], orb((0, -0.05, 0), (0.15, 0.08, 0.15), MUSTARD, 'cloth', 1)]).move(*stem[-1])
    P.append(join([hat, tube(stem, 0.035, 6, 'leaf', coat(GREEN, 'leaf')), bloom]).turn(-0.24, 1).move(1.05, 1.75, 5.72))
    return join(P).on_vertices()


def ruff(r0=2.7, r1=4.55, n=17, z=0.0):
    """小丑脖子上的大荷葉領：兩層，一片一片往上翹"""
    P = []
    for k, (a, b, c, lift) in enumerate(((r0, r1, RED, 0.0), (r0, r1 * 0.86, CREAM, 0.20))):
        t = np.linspace(0, 2 * np.pi, n * 12 + 1)
        u = np.linspace(0, 1, 6)
        wave = 0.5 + 0.5 * np.sin(t * n + k * np.pi)
        rad = a + (b - a) * u[:, None] * (0.88 + 0.12 * wave[None])
        high = z + lift + u[:, None] ** 1.3 * (0.08 + 0.42 * wave[None])
        g = np.stack([rad * np.cos(t), rad * np.sin(t), high], -1)
        part = upward(surface(g, 'cloth', tint=1.0))
        w = np.broadcast_to(wave, (6, len(t))).reshape(-1)
        part.tint = coat(c, 'cloth') * (0.62 + 0.38 * w)[:, None]
        P.append(two_sides(part, 0.7, 0.02))
    return join(P)


def teeth(half=1.12, high=1.62, deep=0.20):
    """會關起來的上排牙齒：紅色的牙齦、六顆大白牙。關上的時候下緣在 z = 0，正面朝 -y"""
    P = [slab((-half, -deep / 2, 0.92), (half, deep / 2, high), '#b8283c', 'clay', 0.06)]
    x = np.linspace(-half, half, 7)
    for i in range(6):
        c = (x[i] + x[i + 1]) / 2
        w = (x[i + 1] - x[i]) / 2 - 0.012
        low = 0.02 + 0.10 * abs(i - 2.5) / 2.5
        q = [oval(w * a, deep * b, 16, 3.5, z_, (c, 0)) for a, b, z_ in ((0.62, 0.36, low), (0.88, 0.50, low + 0.05), (1.0, 0.56, low + 0.18), (1.0, 0.56, 0.90), (0.9, 0.5, 1.0))]
        P.append(loft(q, '#fbf7ea', 'gloss', 50, (True, False)))
    return join(P).on_vertices()


def drum_(R=1.30, L=5.0, n=24, colors=(RED, CREAM, TEAL, MUSTARD), parts=6):
    """會轉的大滾筒：軸是 +y，中心在原點，裡面的半徑 `R`。一塊一塊的顏色繞成螺旋"""
    P = []
    y = np.linspace(0, L, parts + 1)
    for i in range(n):
        a = np.linspace(i, i + 1, 3) * 2 * np.pi / n
        for j in range(parts):
            c = coat(colors[(i // 2 + j) % len(colors)], 'painted') * (0.94 + 0.06 * ((i * 7 + j * 3) % 5) / 4)
            for r, way in ((R, -1), (R + 0.09, 1)):
                g = np.stack([np.column_stack([r * np.sin(a), np.full(3, q), -r * np.cos(a)]) for q in (y[j], y[j + 1])])
                part = surface(g, 'painted', tint=c * (0.9 if way < 0 else 1.0))
                if (part.n[:, [0, 2]] * part.p[:, [0, 2]]).sum(1).mean() * way < 0:
                    part.f, part.n = part.f[:, ::-1], -part.n
                P.append(part)
    turn = lambda g: g.turn(-np.pi / 2, 0)          # 車出來的圈：軸從 z 轉到 +y
    for q in (0.05, L * 0.33, L * 0.67, L - 0.05):
        P.append(turn(lathe([(R + 0.08, -0.07), (R + 0.17, -0.07), (R + 0.17, 0.07), (R + 0.08, 0.07)], 48, 'gloss', coat(STEEL, 'gloss'), 40)).move(0, q, 0))
    for q in (0.0, L):
        P.append(turn(lathe([(R - 0.005, -0.012), (R + 0.10, -0.012), (R + 0.10, 0.012), (R - 0.005, 0.012)], 48, 'gloss', coat(MUSTARD, 'gloss'), 40)).move(0, q, 0))
    return join(P).on_vertices()


def cradle(R=1.47, wide=1.15):
    """滾筒底下的滾輪架：滾筒的中心在原點，軸是 y"""
    P = []
    for x in (-1, 1):
        a = 0.62 * x
        c = V((R + 0.17) * np.sin(a), 0, -(R + 0.17) * np.cos(a))
        P += [lathe([(0, -0.10), (0.165, -0.10), (0.17, -0.07), (0.17, 0.07), (0.165, 0.10), (0, 0.10)], 18, 'gloss', coat('#3a3d44', 'gloss'), 40).turn(np.pi / 2, 0).move(*c), slab((c[0] - 0.12, -0.16, -3.6), (c[0] + 0.12, 0.16, c[2]), NAVY)]
    P.append(slab((-1.5, -0.2, -R - 0.95), (1.5, 0.2, -R - 0.72), NAVY))
    return join(P)


def beach_ball(r=0.45, a=RED, b=CREAM, c=TEAL, n=9, seed=0):
    """雜耍的彩球：一瓣一瓣的顏色"""
    P = []
    v = np.linspace(-np.pi / 2, np.pi / 2, 11)
    for i in range(n):
        u = np.linspace(i, i + 1, 4) * 2 * np.pi / n
        g = np.stack([np.column_stack([np.cos(v) * np.cos(q), np.cos(v) * np.sin(q), np.sin(v)]) * r for q in u], 1)
        part = surface(g, 'gloss', tint=coat((a, b, c)[i % 3], 'gloss'))
        if (part.n * part.p).sum(1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        P.append(part)
    rng = np.random.default_rng(seed)
    return join(P).turn(rng.uniform(0.2, 1.2), 0).turn(rng.uniform(0, 6), 2).move(0, 0, r)


# ── 2 咖啡杯 ──
def cup_wall(R, high, spans, color, dots=CREAM, rim=MUSTARD, handle=None, kind=0):
    """大茶杯的杯身：`spans` 是有牆的角度（度），中間空的是門。裡面的半徑 `R`，底在 z = 0"""
    P = []
    out = lambda z: R + 0.10 + 0.13 * np.sin(np.clip(z / high, 0, 1) * np.pi * 0.62) ** 0.8
    for a0, a1 in spans:
        n = max(4, int((a1 - a0) / 5))
        a = np.radians(np.linspace(a0, a1, n + 1))
        z = np.linspace(0, high, 9)
        prof = [(out(q), q) for q in z] + [(out(high) - 0.02, high + 0.045), (R + 0.06, high + 0.05), (R, high)] + [(R, q) for q in z[::-1][1:]]
        prof = np.array(prof)
        g = np.stack([np.column_stack([prof[:, 0] * np.cos(q), prof[:, 0] * np.sin(q), prof[:, 1]]) for q in a], 1)
        part = surface(g, 'gloss', tint=1.0)
        way = np.column_stack([np.cos(a), np.sin(a), 0 * a])
        if (part.n.reshape(len(prof), -1, 3)[2] * way).sum(-1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        row = np.repeat(np.arange(len(prof)), len(a))
        part.tint = np.where((row >= 12)[:, None], coat(WHITE, 'gloss'), coat(color, 'gloss'))
        P.append(part)
        # 杯口的金邊、門兩旁的收邊
        P.append(tube(np.column_stack([(R + 0.115) * np.cos(a), (R + 0.115) * np.sin(a), np.full(len(a), high + 0.03)]), 0.055, 8, 'gloss', coat(rim, 'gloss')))
        P.append(tube(np.column_stack([(out(0.12) + 0.01) * np.cos(a), (out(0.12) + 0.01) * np.sin(a), np.full(len(a), 0.09)]), 0.03, 6, 'gloss', coat(rim, 'gloss')))
        for q in (a[0], a[-1]):
            c = np.array([np.cos(q), np.sin(q), 0])
            P.append(tube(np.array([c * (R + 0.09) + Z * e for e in (0.0, high * 0.5, high + 0.02)]), 0.085, 8, 'gloss', coat(rim, 'gloss')))
        # 圖案：圓點或小花
        count = max(1, int((a1 - a0) / 24))
        for i in range(count):
            q = np.radians(a0 + (i + 0.5) * (a1 - a0) / count)
            for z_ in ((high * 0.55,) if kind else (high * 0.36, high * 0.74)):
                t = q + (0.0 if kind or z_ < high * 0.5 else np.radians((a1 - a0) / count / 2))
                if t > a[-1] - 0.1:
                    continue
                shape = Point(0, 0).buffer(0.115, 5) if not kind else shapely.unary_union([Point(0.15 * np.cos(b), 0.15 * np.sin(b)).buffer(0.10, 4) for b in np.arange(5) * 2 * np.pi / 5 + 0.3])
                for sh, col, up in ((shape, dots, 0.012), *(((Point(0, 0).buffer(0.075, 4), MUSTARD, 0.02),) if kind else ())):
                    pts, f = _tri(sh)
                    rr = np.array([out(z_ + y) for y in pts[:, 1]]) + up
                    b = t + pts[:, 0] / rr
                    part = mesh(np.column_stack([rr * np.cos(b), rr * np.sin(b), z_ + pts[:, 1]]), f, 'gloss', 180, coat(col, 'gloss'))
                    if (part.n * [np.cos(t), np.sin(t), 0]).sum(-1).mean() < 0:
                        part.f, part.n = part.f[:, ::-1], -part.n
                    P.append(part)
    if handle is not None:
        q = np.radians(handle)
        c, e = V(np.cos(q), np.sin(q), 0), V(-np.sin(q), np.cos(q), 0)
        r0 = out(high * 0.8) - 0.06
        t = np.linspace(-0.15 * np.pi, 1.1 * np.pi, 15)
        path = np.array([c * (r0 + 0.02 + 0.40 * np.sin(np.clip(k, 0, np.pi)) + 0.02) + Z * (high * 0.53 + high * 0.30 * np.cos(k)) for k in t])
        P.append(tube(path, 0.085, 10, 'gloss', coat(color, 'gloss')))
    return join(P).on_vertices()


def _tri(shape):
    """平面形狀 → (點, 三角形)"""
    import mathutils.geometry as mg
    from mathutils import Vector
    pts = np.array(shapely.geometry.polygon.orient(shape).exterior.coords)[:-1]
    f = mg.tessellate_polygon([[Vector((x, y, 0)) for x, y in pts]])
    f = np.array(f, int).reshape(-1, 3)
    a = pts[f]
    k = (a[:, 1, 0] - a[:, 0, 0]) * (a[:, 2, 1] - a[:, 0, 1]) - (a[:, 1, 1] - a[:, 0, 1]) * (a[:, 2, 0] - a[:, 0, 0]) < 0
    f[k] = f[k][:, ::-1]
    return pts, f


def crema(R, base='#7b4a2b', milk='#f3dfc0', arms=3, turns=1.15):
    """杯底轉盤：咖啡色，中間拉花轉成漩渦。上面是 z = 0"""
    P = [flat_on(lay(Point(0, 0).buffer(R, 24), 0.0, base, 0.0, 'gloss'), 0.7)]
    for i in range(arms):
        t = np.linspace(0, 1, 40)
        a = i * 2 * np.pi / arms + turns * 2 * np.pi * t
        r = R * (0.10 + 0.80 * t)
        w = R * 0.085 * np.sin(np.pi * np.clip(t * 1.02, 0, 1)) ** 0.7 + 0.004
        line = np.column_stack([r * np.cos(a), r * np.sin(a)])
        d = np.gradient(line, axis=0)
        o = unit(np.column_stack([-d[:, 1], d[:, 0]]))
        shape = Polygon(np.vstack([line + o * w[:, None], (line - o * w[:, None])[::-1]])).buffer(0)
        shape = max(shape.geoms, key=lambda q: q.area) if hasattr(shape, 'geoms') else shape
        P.append(film(lay(shape, 0.0, milk, 0.005, 'gloss')))
    P.append(film(lay(Point(0, 0).buffer(R * 0.13, 10), 0.0, milk, 0.005, 'gloss')))
    P.append(lathe([(R - 0.02, -0.10), (R, -0.09), (R, -0.012), (R - 0.02, 0.0)], 56, 'gloss', coat(MUSTARD, 'gloss'), 40, up=None))
    g = join(P)
    return g.on_vertices()


def sugar(l=0.62, seed=0):
    """方糖"""
    g = box((-l / 2, -l / 2, 0), (l / 2, l / 2, l * 0.92), 'plaster', coat('#fbf8f0', 'plaster'), 0.05, 0.015, seed)
    return g


# ── 3 碰碰車 ──
def bumper_car(color=RED, stripe=CREAM, rider='bear', shirt=TEAL, n=7):
    """碰碰車：車頭朝 +y，長 1.75、寬 1.2。底在 z = 0，中心在原點"""
    a = lambda k, z, sy=1.0, dy=0.0: oval(0.50 * k, 0.76 * k * sy, 32, 2.8, z, (0, dy))
    P = [loft([oval(0.60 * k, 0.875 * k, 36, 2.8, z) for k, z in ((0.90, 0.10), (1.0, 0.16), (1.02, 0.25), (1.0, 0.34), (0.90, 0.40))], '#26272c', 'cloth', 60, (True, True)),          # 一圈橡皮
         loft([oval(0.60 * 1.022, 0.875 * 1.022, 36, 2.8, z) for z in (0.225, 0.275)], CREAM, 'cloth', 60)]
    body = [a(1.0, 0.36), a(1.03, 0.46), a(1.0, 0.58), a(0.93, 0.66)]
    P.append(loft(body, color, 'gloss', 60))
    # 車頭鼓起來，駕駛座挖下去
    top = []
    for k, z in ((0.93, 0.66), (0.80, 0.70), (0.72, 0.69)):
        top.append(a(k, z))
    g = np.array(top)
    hood = smooth(0.05, 0.55, g[..., 1])
    g[..., 2] += 0.13 * hood * np.array([0, 0.8, 1.0])[:, None]
    P.append(loft(g, color, 'gloss', 60))
    seat = [g[-1], oval(0.33, 0.40, 32, 2.8, 0.60, (0, -0.16)), oval(0.31, 0.36, 32, 2.8, 0.38, (0, -0.16))]
    P.append(loft(seat, CREAM, 'clay', 60, (False, True)))
    # 頭燈、方向盤、車號、集電桿
    for x in (-0.27, 0.27):
        P += [lathe([(0, 0), (0.095, 0), (0.105, 0.03), (0.09, 0.05), (0, 0.065)], 14, 'gloss', coat('#fff3c8', 'gloss')).turn(-np.pi / 2, 0).move(x, 0.75, 0.56)]
    c = np.linspace(0, 2 * np.pi, 15)
    P.append(tube(np.column_stack([0.13 * np.cos(c), 0.13 * np.sin(c), 0 * c]), 0.02, 6, 'clay', coat(INK, 'clay'), caps=None).turn(-0.9, 0).move(0, 0.17, 0.80))
    P.append(tube(np.array([(0, 0.30, 0.70), (0, 0.17, 0.80)]), 0.02, 6, 'gloss', coat(STEEL, 'gloss')))
    P.append(slab((-0.10, 0.33, 0.80), (0.10, 0.62, 0.842), stripe, 'gloss', 0.01))
    P += [tube(np.array([(0.0, -0.70, 0.55), (0.0, -0.74, 1.6), (0.0, -0.70, 2.35)]), 0.028, 7, 'gloss', coat(STEEL, 'gloss')), orb((0, -0.70, 2.38), 0.06, MUSTARD, 'gloss', 1),
          two_sides(mesh(np.array([(0, -0.72, 2.26), (0, -1.14, 2.12), (0, -0.735, 1.98)]), [[0, 1, 2]], 'cloth', 180, coat(stripe if color != CREAM else RED, 'cloth')), 0.8, 0.01)]
    P.append(critter(rider, shirt).scale(0.86).turn(np.pi).move(0, -0.22, 0.42))
    return join(P).on_vertices()


def car_hull(solid, at, yaw=0.0):
    """碰碰車的碰撞：一圈橡皮（會彈）和上面的車身"""
    m = kit.rot(yaw)
    o = oval(0.605, 0.88, 20, 2.8)
    rig.prism(solid, o @ m.T + at, at[2] + 0.02, at[2] + 0.50, 'spring')
    rig.prism(solid, oval(0.48, 0.72, 16, 2.8) @ m.T + at, at[2] + 0.50, at[2] + 1.0, 'rail')


# ── 4 摩天輪 ──
def gondola(color=RED, wide=1.7, long=1.6, roof=CREAM):
    """摩天輪的車廂：前後（±y）開著，底面中心在原點；吊在 z = 2.35 的軸上"""
    a, b = wide / 2, long / 2
    P = [slab((-a - 0.05, -b, -0.16), (a + 0.05, b, -0.004), color, 'gloss', 0.04)]
    P.append(flat_on(lay(rect(-a, -b + 0.03, a, b - 0.03), 0.0, '#8c5a3c', 0.0, 'cloth'), 0.6))
    for x in (-1, 1):
        # 側板：上緣是一道弧，中間一顆星星
        q = np.linspace(-1, 1, 15)
        top = 0.72 + 0.16 * (1 - q ** 2)
        shape = Polygon(np.vstack([np.column_stack([q * b, top]), [(b, 0.0), (-b, 0.0)]]))
        g = kit.plate(shape, -0.05, 0.05, 'gloss', coat(color, 'gloss')).turn(np.pi / 2).move(x * (a + 0.02), 0, 0)
        P += [g, tube(np.column_stack([np.full(15, x * (a + 0.02)), q * b, top + 0.02]), 0.055, 8, 'gloss', coat(MUSTARD, 'gloss'))]
        st = kit.plate(translate(star(0.27), 0, 0.42), -0.066, 0.066, 'gloss', coat(CREAM, 'gloss')).turn(np.pi / 2).move(x * (a + 0.02), 0, 0)
        P.append(st)
        for y in (-1, 1):
            P.append(tube(np.array([(x * (a + 0.0), y * (b - 0.05), 0.0), (x * (a - 0.02), y * (b - 0.07), 1.0), (x * (a - 0.10), y * (b - 0.12), 1.95)]), 0.035, 7, 'gloss', coat(CREAM, 'gloss')))
    P.append(canopy(1.12, 0.62, 0.20, color, roof, 14, MUSTARD, 0.10, 0.0).move(0, 0, 1.92))
    P.append(tube(np.array([(0, -1.02, 2.62), (0, 1.02, 2.62)]), 0.06, 8, 'gloss', coat(STEEL, 'gloss')))
    P.append(tube(np.array([(0, 0, 2.45), (0, 0, 2.66)]), 0.09, 8, 'gloss', coat(STEEL, 'gloss')))
    return join(P).on_vertices()


HANG = 2.62          # 車廂的地板在吊軸下面多少


def ferris(R, count, ys=(-2.10, -1.30), reach=0.98):
    """摩天輪會轉的骨架：軸是 y，中心在原點。兩片輪圈都在前面（-y），車廂掛在後面伸出去的軸上，這樣到了頂端才走得出來"""
    P = []
    n = count * 2
    t = np.linspace(0, 2 * np.pi, 73)
    ring = lambda r, y: np.column_stack([r * np.sin(t), np.full(len(t), y), -r * np.cos(t)])
    way_ = lambda a: V(np.sin(a), 0, -np.cos(a))
    for y in ys:
        P += [tube(ring(R + 0.02, y), 0.085, 8, 'gloss', coat(RED, 'gloss'), caps=None), tube(ring(R - 0.62, y), 0.05, 6, 'gloss', coat(CREAM, 'gloss'), caps=None), tube(ring(R * 0.40, y), 0.05, 6, 'gloss', coat(CREAM, 'gloss'), caps=None)]
        for i in range(n):
            a, b, c = (np.array([i, i + 0.5, i + 1]) * 2 * np.pi / n)
            P.append(tube(np.array([way_(a) * 0.42 + V(0, y, 0), way_(a) * R + V(0, y, 0)]), 0.045, 6, 'gloss', coat((CREAM, SKY)[i % 2], 'gloss')))
            for q0, q1 in ((way_(a) * (R - 0.62), way_(b) * R), (way_(b) * R, way_(c) * (R - 0.62))):
                P.append(tube(np.array([q0 + V(0, y, 0), q1 + V(0, y, 0)]), 0.028, 5, 'gloss', coat(CREAM, 'gloss')))
    front, m_ = ys[0], 56
    q = np.arange(m_) * 2 * np.pi / m_
    P.append(bulbs(np.column_stack([(R + 0.02) * np.sin(q), np.full(m_, front - 0.10), -(R + 0.02) * np.cos(q)]), 0.065, [(WARM, V(2.0, 0.55, 0.55), V(0.55, 1.5, 1.7))[i % 3] for i in range(m_)]))
    for i in range(n):
        a = i * 2 * np.pi / n
        P.append(bulbs([(r * np.sin(a), front - 0.07, -r * np.cos(a)) for r in np.arange(1.35, R - 0.4, 0.62)], 0.05))
    edge = np.array(star(0.84).exterior.coords)
    P += [lathe([(0, 0), (0.62, 0), (0.62, 0.05), (0.54, 0.10), (0, 0.12)], 28, 'gloss', coat(RED, 'gloss')).turn(np.pi / 2, 0).move(0, front, 0), kit.plate(star(1.05), front - 0.21, front - 0.11, 'gloss', coat(MUSTARD, 'gloss')),
          bulbs(along(np.column_stack([edge[:, 0], np.full(len(edge), front - 0.24), edge[:, 1]]), 0.24), 0.04)]
    for i in range(count):
        d = way_(i * 2 * np.pi / count) * R
        P.append(tube(np.array([d + V(0, front, 0), d + V(0, reach, 0)]), 0.075, 8, 'gloss', coat(STEEL, 'gloss')))
    P.append(tube(np.array([(0, front - 0.35, 0), (0, reach + 0.3, 0)]), 0.20, 12, 'gloss', coat(STEEL, 'gloss')))
    return join(P).on_vertices()


def ferris_legs(high, y=-2.72, spread=3.5, out=0.55):
    """摩天輪前面的 A 字腳：軸心在 z = high"""
    P = []
    top = V(0, y, high)
    for x in (-1, 1):
        foot = V(x * spread, y - out, 0)
        P += [tube(np.array([foot, top]), np.array([0.20, 0.13]), 10, 'gloss', coat(CREAM, 'gloss')), lathe([(0, 0), (0.46, 0), (0.46, 0.14), (0.34, 0.26), (0, 0.26)], 18, 'plaster', coat('#c9c2b4', 'plaster')).move(foot[0], foot[1], 0)]
        for k in (0.30, 0.52, 0.74):
            P.append(lathe([(0.20, -0.05), (0.21, 0), (0.20, 0.05)], 12, 'gloss', coat(RED, 'gloss'), up=None).move(*(foot + (top - foot) * k)))
    q = [V(x * spread, y - out, 0) * 0.46 + top * 0.54 for x in (-1, 1)]
    P += [tube(np.array(q), 0.075, 8, 'gloss', coat(CREAM, 'gloss')), lathe([(0, -0.2), (0.34, -0.2), (0.36, 0), (0.34, 0.2), (0, 0.2)], 20, 'gloss', coat(RED, 'gloss')).turn(np.pi / 2, 0).move(*top)]
    return join(P).on_vertices()


def tower(w, d, h, r=0.12, bays=5, a=CREAM, b=SKY):
    """方形的桁架塔：四根柱子、斜撐。中心在原點，底在 z = 0"""
    x, y = w / 2, d / 2
    c = [(-x, -y), (x, -y), (x, y), (-x, y)]
    P = [join([tube(np.array([(u, v, 0), (u, v, h)]), r, 10, 'gloss', coat(a, 'gloss')), lathe([(0, 0), (r * 2.6, 0), (r * 2.6, 0.1), (r * 1.5, 0.2), (0, 0.2)], 12, 'gloss', coat(NAVY, 'gloss')).move(u, v, 0)]) for u, v in c]
    z = np.linspace(0.2, h, bays + 1)
    for i in range(bays):
        for k in range(4):
            p, q = c[k], c[(k + 1) % 4]
            if i % 2:
                p, q = q, p
            P += [tube(np.array([(*p, z[i]), (*q, z[i + 1])]), r * 0.42, 6, 'gloss', coat(b, 'gloss')), tube(np.array([(*c[k], z[i + 1]), (*c[(k + 1) % 4], z[i + 1])]), r * 0.5, 6, 'gloss', coat(a, 'gloss'))]
    return join(P).on_vertices()


def cloud(l=1.0, seed=0, tall=0.42):
    """一小團雲：沿著 x 方向長 `l`，底在 z = 0"""
    rng = np.random.default_rng(seed)
    n = max(2, int(l / 0.30))
    P = []
    p, f = kit.ico(2)
    for i in range(n):
        x = -l / 2 + (i + 0.5) * l / n
        r = tall * (0.52 + 0.16 * np.sin(i * 2.1 + seed)) * rng.uniform(0.92, 1.1)
        g = mesh(p * V(r * 1.05, r * 0.86, r) + V(x, rng.uniform(-0.05, 0.05), r * 0.72), f, 'cloth', 180)
        g.tint = coat('#ffffff', 'cloth') * (0.78 + 0.22 * smooth(0, tall, g.p[:, 2]))[:, None]
        P.append(g)
    return join(P).on_vertices()


# ── 5 大力士 ──
def strongman():
    """舉著啞鈴的大力士：兩公尺半高的木頭立牌一樣胖胖的身體。正面朝 -y"""
    skin, dark = '#efb48a', '#3a2620'
    P = [lathe([(0, 0.0), (0.34, 0.02), (0.36, 0.06), (0.30, 0.10), (0, 0.10)], 20, 'gloss', coat(NAVY, 'gloss')).scale(1.9)]
    for x in (-1, 1):
        P += [tube(np.array([(0.24 * x, 0, 0.16), (0.27 * x, 0, 0.62), (0.18 * x, 0, 1.05)]), np.array([0.13, 0.17, 0.23]), 12, 'clay', coat(skin, 'clay')), orb((0.25 * x, -0.07, 0.24), (0.16, 0.24, 0.12), dark, 'gloss', 2)]
        arm = spline(np.array([(0.42 * x, 0, 1.92), (0.86 * x, -0.02, 2.00), (0.92 * x, -0.04, 2.52), (0.78 * x, -0.05, 2.98)]), 9)
        P += [tube(arm, np.array([0.20, 0.21, 0.20, 0.18, 0.17, 0.16, 0.14, 0.12, 0.11]), 12, 'clay', coat(skin, 'clay')), orb((0.78 * x, -0.05, 3.06), 0.16, skin, 'clay', 2), orb((0.62 * x, -0.03, 2.02), (0.24, 0.20, 0.20), skin, 'clay', 2)]
    body = lathe([(0, 0.92), (0.36, 0.95), (0.42, 1.10), (0.44, 1.35), (0.58, 1.72), (0.56, 1.96), (0.30, 2.12), (0, 2.14)], 28, 'cloth', 1.0, 60)
    body.p[:, 1] *= 0.72
    k = np.floor((body.p[:, 2] - 0.9) / 0.17).astype(int) % 2
    body.tint = np.where((body.p[:, 2] > 1.78)[:, None], coat(skin, 'cloth'), np.where(k[:, None] == 0, coat(RED, 'cloth'), coat(CREAM, 'cloth')))
    P += [body, lathe([(0.43, 1.12), (0.47, 1.14), (0.47, 1.28), (0.43, 1.30)], 24, 'gloss', coat(MUSTARD, 'gloss'), up=None).warp(lambda p: p * [1, 0.78, 1]), orb((0, -0.36, 1.21), (0.13, 0.05, 0.11), MUSTARD, 'gloss', 1)]
    P += [orb((0, -0.02, 2.42), (0.33, 0.30, 0.36), skin, 'clay', 3), orb((0, -0.33, 2.42), (0.07, 0.06, 0.06), '#e58f74', 'clay', 1)]
    for x in (-1, 1):
        P += [orb((0.12 * x, -0.29, 2.50), (0.035, 0.03, 0.05), INK, 'gloss', 1), orb((0.33 * x, 0, 2.42), (0.06, 0.08, 0.09), skin, 'clay', 1)]
        q = np.linspace(0, 1, 9)
        curl = np.column_stack([x * (0.02 + 0.32 * q), -0.33 + 0.06 * q, 2.31 - 0.05 * np.sin(np.pi * q) + 0.16 * q ** 3])
        P.append(tube(curl, 0.06 * np.sin(np.pi * np.clip(q + 0.12, 0, 1)) + 0.012, 8, 'clay', coat(dark, 'clay')))
        P.append(tube(np.array([(0.05 * x, -0.31, 2.63), (0.20 * x, -0.28, 2.66)]), 0.022, 6, 'clay', coat(dark, 'clay')))
    P.append(orb((0, 0.03, 2.62), (0.31, 0.28, 0.19), dark, 'clay', 2))
    # 啞鈴
    P.append(tube(np.array([(-1.25, -0.05, 3.10), (1.25, -0.05, 3.10)]), 0.05, 10, 'gloss', coat(STEEL, 'gloss')))
    for x in (-1.32, 1.32):
        P += [orb((x, -0.05, 3.10), 0.36, INK, 'gloss', 3), words('100', 0.20, CREAM, 0.01).move(x, -0.42, 3.10)]
    return join(P).on_vertices()


def big_bell(r=0.62):
    """塔頂的大鈴：扁扁的銅鈴，朝 -y"""
    g = lathe([(0, 0.0), (r * 0.98, 0.0), (r, 0.04), (r * 0.96, 0.10), (r * 0.80, 0.22), (r * 0.45, 0.31), (r * 0.18, 0.34), (0, 0.345)], 36, 'gloss', coat('#eab83c', 'gloss'), 60)
    return join([g, orb((0, 0, 0.40), 0.10, STEEL, 'gloss', 2)]).turn(np.pi / 2, 0)


# ── 6 夾娃娃機 ──
def claw(r=0.42, prongs=4):
    """爪子：張開一點點，抓著的球在原點上面 0.1。往上接鋼索"""
    P = [lathe([(0, 0.95), (0.16, 0.95), (0.20, 0.90), (0.20, 0.72), (0.14, 0.66), (0, 0.66)], 20, 'gloss', coat(STEEL, 'gloss')), lathe([(0.205, 0.77), (0.215, 0.78), (0.215, 0.85), (0.205, 0.86)], 20, 'gloss', coat(RED, 'gloss'), up=None)]
    for i in range(prongs):
        a = (i + 0.5) * 2 * np.pi / prongs
        c = V(np.cos(a), np.sin(a), 0)
        q = np.array([c * 0.13 + Z * 0.74, c * r + Z * 0.62, c * (r + 0.02) + Z * 0.34, c * (r * 0.66) + Z * 0.10, c * (r * 0.40) + Z * 0.05])
        P.append(tube(spline(q, 11), np.linspace(0.042, 0.026, 11), 8, 'gloss', coat('#e3e7ec', 'gloss')))
        P.append(orb(tuple(c * r + Z * 0.62), 0.058, STEEL, 'gloss', 1))
    return join(P).on_vertices()


def plush(kind='bear', s_=1.0):
    """娃娃：矮矮胖胖坐在地上，底在 z = 0，高約 1.05"""
    shirt = dict(bear=TEAL, rabbit=PINK, cat=NAVY, frog=MUSTARD, panda=RED, pig=SKY, chick=ORANGE, koala=PLUM)[kind]
    g = critter(kind, shirt, 'down')
    fur = FUR[kind][0]
    feet = [orb((0.17 * x, -0.27, 0.10), (0.115, 0.17, 0.11), fur, 'cloth', 1) for x in (-1, 1)]
    return join([g, *feet]).scale(s_)


# ── 7 打地鼠 ──
def mole(gold=False, r=0.45):
    """地鼠：從洞裡冒出來。頂端在 z = 0，身體往下伸 1.3"""
    fur, light = ('#f0b92f', '#ffe9a6') if gold else ('#8a5a3a', '#e9c9a0')
    P = [lathe([(0, 0.0), (0.16, -0.025), (0.29, -0.10), (r * 0.94, -0.27), (r, -0.50), (r, -1.30)], 26, 'gloss' if gold else 'cloth', coat(fur, 'gloss' if gold else 'cloth'), 60)]
    P += [orb((0, -0.36, -0.36), (0.20, 0.13, 0.14), light, 'cloth', 2), orb((0, -0.50, -0.30), (0.075, 0.055, 0.06), '#e2566b', 'gloss', 2)]
    for x in (-1, 1):
        P += [orb((0.125 * x, -0.318, -0.19), (0.038, 0.03, 0.055), INK, 'gloss', 1), orb((0.137 * x, -0.345, -0.172), 0.012, WHITE, 'gloss', 0), orb((0.33 * x, -0.02, -0.085), (0.07, 0.05, 0.07), fur, 'cloth', 1), orb((0.24 * x, -0.30, -0.36), (0.055, 0.02, 0.035), '#e88f86', 'cloth', 1)]
        P.append(orb((0.35 * x, -0.22, -0.60), (0.11, 0.09, 0.07), light, 'cloth', 1))
    for x in (-0.028, 0.028):
        P.append(slab((x - 0.025, -0.475, -0.475), (x + 0.025, -0.455, -0.40), WHITE, 'gloss', 0.004))
    if gold:
        q = np.arange(10) * np.pi / 5
        P += [mesh(np.vstack([np.column_stack([0.21 * np.cos(q), 0.21 * np.sin(q), np.full(10, -0.045)]), np.column_stack([0.23 * np.cos(q), 0.23 * np.sin(q), np.where(np.arange(10) % 2, 0.05, 0.19)]), [(0, 0, 0.0)]]),
                   [[i, (i + 1) % 10, 10 + (i + 1) % 10] for i in range(10)] + [[i, 10 + (i + 1) % 10, 10 + i] for i in range(10)] + [[10 + i, 10 + (i + 1) % 10, 20] for i in range(10)], 'gloss', 25, coat('#ffd24a', 'gloss'))]
    else:
        P += [lathe([(0.0, 0.055), (0.17, 0.03), (0.27, -0.055), (0.29, -0.09), (0.36, -0.105), (0.35, -0.125), (0.27, -0.12)], 24, 'gloss', coat(MUSTARD, 'gloss'), 40), slab((-0.03, -0.27, -0.03), (0.03, 0.27, 0.075), MUSTARD, 'gloss', 0.02)]
    return join(P).on_vertices()


def mallet(l=3.2):
    """軟軟的大槌子：頭在原點上面，柄往 +x"""
    P = [tube(np.array([(-0.62, 0, 0.55), (0.62, 0, 0.55)]).dot(kit.rot(np.pi / 2).T), 0.55, 26, 'gloss', coat(RED, 'gloss'), caps='gloss'), tube(np.array([(0, 0, 0.55), (l, 0, 0.18)]), 0.10, 10, 'wood', coat(WOOD, 'wood'))]
    for y in (-0.62, 0.62):
        P.append(lathe([(0.555, -0.05), (0.60, -0.04), (0.60, 0.04), (0.555, 0.05)], 28, 'gloss', coat(MUSTARD, 'gloss'), up=None).turn(np.pi / 2, 0).move(0, y * 0.92, 0.55))
        P.append(film(lay(star(0.36), 0.0, MUSTARD, 0.004, 'gloss').turn(np.pi / 2 if y < 0 else -np.pi / 2, 0).move(0, y * 1.005, 0.55)))
    return join(P)


# ── 8 馬戲團 ──
def hoop(r=1.15):
    """火圈：立著，洞朝 ±y，圓心在原點"""
    t = np.linspace(0, 2 * np.pi, 41)
    P = [tube(np.column_stack([r * np.cos(t), 0 * t, r * np.sin(t)]), 0.075, 9, 'gloss', coat('#c23a2c', 'gloss'), caps=None)]
    n = 26
    rng = np.random.default_rng(3)
    for i in range(n):
        a = i * 2 * np.pi / n
        c = V(np.cos(a), 0, np.sin(a)) * (r + 0.05)
        h = rng.uniform(0.22, 0.42)
        for k, (s_, col) in enumerate(((1.0, V(2.4, 0.62, 0.10)), (0.62, V(2.6, 1.55, 0.30)))):
            prof = [(0, 0), (0.085 * s_, 0.06 * s_), (0.10 * s_, 0.14 * s_), (0.055 * s_, h * 0.65 * s_), (0, h * s_)]
            f = lathe(prof, 7, 'glow', col, 60)
            f.turn(rng.normal(0, 0.15), 1)
            P.append(f.move(*c))
    return join(P).on_vertices()


def big_top(r=7.0, wall=3.2, high=4.2, a=RED, b=CREAM, n=20, open_=(-0.42, 0.42)):
    """馬戲團大帳篷（佈景）：門朝 -y"""
    P = []
    for i in range(n):
        q = np.linspace(i, i + 1, 4) * 2 * np.pi / n - np.pi / 2 - np.pi / n
        m = (i + 0.5) * 2 * np.pi / n - np.pi / n
        m = (m + np.pi) % (2 * np.pi) - np.pi
        if open_[0] < m < open_[1]:
            continue
        g = np.stack([np.column_stack([r * np.cos(q), r * np.sin(q), np.full(4, z)]) * [1 + 0.02 * (z == 0), 1 + 0.02 * (z == 0), 1] for z in (0.0, wall)])
        part = surface(g, 'cloth', tint=coat((a, b)[i % 2], 'cloth'))
        if (part.n[:, :2] * part.p[:, :2]).sum(1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        P.append(two_sides(part, 0.6, 0.02))
    P.append(canopy(r * 1.06, high, 0.55, a, b, n, MUSTARD, 0.16, 0.7).turn(-np.pi / 2 - np.pi / n).move(0, 0, wall))
    top = wall + high + 0.95
    P.append(tube(np.array([(0, 0, top - 0.6), (0, 0, top + 1.5)]), 0.05, 7, 'gloss', coat(MUSTARD, 'gloss')))
    flag = np.array([(0, 0, top + 1.45), (0, 0, top + 0.75), (1.5, 0.12, top + 1.05)])
    P.append(two_sides(mesh(flag, [[0, 1, 2]], 'cloth', 180, coat(TEAL, 'cloth')), 0.8, 0.01))
    for i in range(n):
        q = i * 2 * np.pi / n
        P.append(bulbs([(1.075 * r * np.cos(q), 1.075 * r * np.sin(q), wall - 0.02)], 0.09))
    return join(P)


def seesaw_seal():
    """頂著球的海獅，坐在圓台上。朝 -y，高約 1.9"""
    grey = '#5b6675'
    P = [lathe([(0, 0), (0.62, 0), (0.66, 0.05), (0.52, 0.46), (0.56, 0.52), (0, 0.52)], 24, 'gloss', coat(RED, 'gloss'), 40), film(lathe([(0.63, 0.12), (0.585, 0.28)], 24, 'gloss', coat(MUSTARD, 'gloss'), up=None).scale(1.01))]
    body = spline(np.array([(0, 0.62, 0.62), (0, 0.22, 0.70), (0, -0.05, 1.05), (0, -0.10, 1.45), (0, -0.30, 1.66)]), 15)
    P.append(tube(body, np.interp(np.linspace(0, 1, 15), [0, 0.12, 0.4, 0.7, 0.9, 1], [0.06, 0.16, 0.30, 0.22, 0.17, 0.07]), 14, 'gloss', coat(grey, 'gloss')))
    for x in (-1, 1):
        P += [orb((0, 0, 0), (0.30, 0.11, 0.04), grey, 'gloss', 2).turn(0.5 * x, 1).turn(-0.4 * x).move(0.36 * x, -0.12, 0.72), orb((0, 0, 0), (0.20, 0.10, 0.03), grey, 'gloss', 1).turn(0.7 * x).move(0.12 * x, 0.72, 0.60), orb((0.105 * x, -0.20, 1.60), 0.032, INK, 'gloss', 1)]
    P += [orb((0, -0.36, 1.70), 0.045, INK, 'gloss', 1), beach_ball(0.30, RED, CREAM, SKY, 9, 2).move(0, -0.36, 1.73)]
    return join(P).on_vertices()


def trapeze(l=4.2, rider='rabbit'):
    """空中飛人：鞦韆的軸在原點（沿著 x），動物倒掛在 z = -l。"""
    P = []
    for x in (-0.55, 0.55):
        P.append(tube(np.array([(x, 0, 0), (x, 0, -l)]), 0.022, 6, 'cloth', coat(CREAM, 'cloth')))
    P.append(tube(np.array([(-0.68, 0, -l), (0.68, 0, -l)]), 0.05, 8, 'gloss', coat(MUSTARD, 'gloss')))
    P.append(critter(rider, RED, 'up').turn(np.pi, 0).move(0, -0.10, -l - 0.02))
    for x in (-0.16, 0.16):
        P.append(tube(spline(np.array([(x, -0.10, -l - 0.10), (x, 0.16, -l + 0.03), (x, 0.03, -l + 0.13), (x, -0.09, -l - 0.02)]), 8), 0.06, 7, 'cloth', coat(NAVY, 'cloth')))
    return join(P).on_vertices()


# ── 9 雲霄飛車 ──
def coaster_rail(path, up, gauge=0.95, drop=0.10, spine=True, color=RED, ties=0.62):
    """雲霄飛車的鋼軌：左右兩條圓管，底下一根粗的脊樑，一節一節連起來。`path` 是軌道中心（球走的面），`up` 每一點的上方"""
    p, up = np.asarray(path, float), np.asarray(up, float)
    d = unit(np.gradient(p, axis=0))
    side = unit(np.cross(d, up))
    P = []
    for k in (-1, 1):
        P.append(tube(p + side * k * gauge / 2 - up * drop, 0.055, 8, 'gloss', coat(color, 'gloss'), caps='gloss'))
    if spine:
        P.append(tube(p - up * (drop + 0.34), 0.105, 10, 'gloss', coat(color, 'gloss'), caps='gloss'))
        s_ = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
        for q in np.arange(ties * 0.5, s_[-1], ties):
            at = lambda a: np.array([np.interp(q, s_, a[:, i]) for i in range(3)])
            c, e, u = at(p), unit(at(side)), unit(at(up))
            low = c - u * (drop + 0.34)
            for k in (-1, 1):
                P.append(tube(np.array([low, c + e * k * gauge / 2 - u * drop]), 0.035, 6, 'gloss', coat(color, 'gloss')))
    return join(P).on_vertices()


def coaster_car(color=TEAL, riders=(('bear', RED), ('rabbit', NAVY)), front=False):
    """雲霄飛車的車廂：朝 +y，長 1.9，底在 z = 0"""
    a = lambda k, z, l=1.0, dy=0.0: oval(0.52 * k, 0.92 * l, 28, 4.0, z, (0, dy))
    P = [loft([a(0.94, 0.10, 0.96), a(1.0, 0.20), a(1.04, 0.45), a(1.0, 0.70, 0.98), a(0.90, 0.72, 0.90), a(0.88, 0.34, 0.86)], color, 'gloss', 50, (True, True)), loft([a(1.045, 0.42), a(1.05, 0.50)], MUSTARD, 'gloss', 60)]
    if front:
        nose = [oval(0.52 * k, 0.45 * k2, 24, 2.6, z, (0, 0.92)) for k, k2, z in ((0.9, 0.9, 0.14), (1.0, 1.0, 0.30), (0.96, 0.92, 0.50), (0.6, 0.55, 0.64), (0.1, 0.1, 0.67))]
        P += [loft(nose, color, 'gloss', 60, (True, True)), *[orb((0.24 * x, 1.32, 0.38), (0.075, 0.05, 0.075), '#fff3c8', 'gloss', 1) for x in (-1, 1)]]
    for i, (kind, shirt) in enumerate(riders):
        y = 0.36 - 0.80 * i
        P += [slab((-0.42, y - 0.38, 0.30), (0.42, y - 0.26, 0.98), '#2f3138', 'clay', 0.05), critter(kind, shirt, 'up').scale(0.80).turn(np.pi).move(0, y, 0.36), tube(np.array([(-0.40, y + 0.20, 0.64), (0.40, y + 0.20, 0.64)]), 0.04, 8, 'gloss', coat(STEEL, 'gloss'))]
    for x in (-0.44, 0.44):
        for y in (-0.6, 0.6):
            P.append(lathe([(0, -0.05), (0.11, -0.05), (0.11, 0.05), (0, 0.05)], 14, 'gloss', coat(INK, 'gloss')).turn(np.pi / 2, 1).move(x, y, 0.07))
    return join(P).on_vertices()


# ── 園區 ──
def carousel_deck(r=4.2):
    """旋轉木馬會轉的部分：地板、柱子、木馬、天篷。底在 z = 0，軸是 z"""
    P = [lathe([(0, 0.0), (r, 0.0), (r + 0.05, 0.05), (r + 0.05, 0.20), (r, 0.24), (0, 0.24)], 40, 'painted', coat(CREAM, 'painted'), 40)]
    for i in range(20):
        a = np.linspace(i, i + 1, 4) * 2 * np.pi / 20
        g = np.stack([np.column_stack([q * np.cos(a), q * np.sin(a), np.full(4, 0.245)]) for q in (1.3, r - 0.05)])
        P.append(upward(surface(g, 'painted', tint=coat((RED, CREAM)[i % 2], 'painted'))))
    P.append(lathe([(1.25, 0.24), (1.25, 3.0), (1.6, 3.35)], 16, 'gloss', coat(TEAL, 'gloss'), 25, up=None))
    for i in range(16):
        a = i * 2 * np.pi / 16
        P.append(bulbs(np.array([(1.29 * np.cos(a), 1.29 * np.sin(a), z) for z in (0.7, 1.4, 2.1, 2.8)]), 0.045))
    horses = ('#fbf6ea', '#e7b27c', '#5d5a66', '#f3d0d4')
    for i in range(8):
        a = i * 2 * np.pi / 8
        rr = r - 0.95 - 0.75 * (i % 2)
        up_ = 0.62 + 0.22 * np.sin(i * 2.4)
        c = V(rr * np.cos(a), rr * np.sin(a), 0)
        P += [striped(np.array([c + Z * 0.24, c + Z * 3.3]), 0.045, MUSTARD, CREAM, 2, 5.0, 8), horse(horses[i % 4], (RED, TEAL, NAVY, PLUM)[i % 4]).turn(a + np.pi).move(*(c + Z * up_))]
    P.append(canopy(r + 0.35, 1.65, 0.50, RED, CREAM, 20, MUSTARD, 0.10, 0.55).move(0, 0, 3.35))
    q = np.arange(40) * 2 * np.pi / 40
    P.append(bulbs(np.column_stack([(r + 0.42) * np.cos(q), (r + 0.42) * np.sin(q), np.full(40, 3.33)]), 0.06, [(WARM, V(2.0, 0.5, 0.5))[i % 2] for i in range(40)]))
    return join(P).on_vertices()


@functools.lru_cache(maxsize=None)
def _horse(color, saddle):
    P = [orb((0, 0, 0.62), (0.21, 0.52, 0.24), color, 'gloss', 2)]
    neck = spline(np.array([(0, 0.34, 0.70), (0, 0.55, 0.98), (0, 0.62, 1.22)]), 7)
    P += [tube(neck, np.linspace(0.19, 0.11, 7), 10, 'gloss', coat(color, 'gloss')), orb((0, 0, 0), (0.095, 0.24, 0.11), color, 'gloss', 2).turn(-0.5, 0).move(0, 0.76, 1.22), orb((0, 0.88, 1.13), (0.07, 0.08, 0.06), color, 'gloss', 1)]
    for i in range(6):
        k = i / 5
        P.append(orb(tuple(neck[0] * (1 - k) + neck[-1] * k + V(0, -0.13, 0.06)), (0.045, 0.10, 0.11), saddle, 'cloth', 1))
    for x, y, a in ((-0.12, 0.34, 0.75), (0.12, 0.34, 0.25), (-0.12, -0.36, -0.55), (0.12, -0.36, -0.20)):
        leg = np.array([(0, 0, 0), (0, 0.10 * np.sign(a), -0.28), (0, -0.06 * np.sign(a), -0.56)]) @ np.array([[1, 0, 0], [0, np.cos(a), np.sin(a)], [0, -np.sin(a), np.cos(a)]])
        P += [tube(leg + V(x, y, 0.52), np.array([0.085, 0.055, 0.045]), 7, 'gloss', coat(color, 'gloss')), orb(tuple(leg[-1] + V(x, y, 0.52)), 0.062, saddle, 'gloss', 1)]
    P += [orb((0, -0.02, 0.80), (0.20, 0.24, 0.08), saddle, 'cloth', 1), tube(spline(np.array([(0, -0.50, 0.74), (0, -0.70, 0.72), (0, -0.78, 0.40)]), 7), np.linspace(0.07, 0.03, 7), 7, 'cloth', coat(saddle, 'cloth'))]
    for x in (-1, 1):
        P += [orb((0.085 * x, 0.78, 1.27), 0.022, INK, 'gloss', 0), orb((0.05 * x, 0.62, 1.36), (0.025, 0.02, 0.06), color, 'gloss', 1)]
    return join(P).on_vertices()


def horse(color, saddle):
    return _horse(color, saddle).copy()


def carousel_base(r=4.6):
    return join([lathe([(0, 0), (r + 0.5, 0), (r + 0.5, 0.10), (0, 0.10)], 48, 'plaster', coat('#e6d6b4', 'plaster')), lathe([(0, 0.1), (0.9, 0.1), (0.9, 4.2), (0, 4.2)], 16, 'metal', 0.6)])


def booth(w=3.2, d=2.4, h=2.5, a=RED, b=CREAM, sign='爆米花', body=CREAM, goods='popcorn', keeper='bear', shirt=RED):
    """攤位：櫃台、條紋棚子、招牌、老闆。正面朝 -y"""
    x, y = w / 2, d / 2
    P = [slab((-x, -y, 0), (x, y, 1.0), body, 'painted', 0.03), slab((-x - 0.06, -y - 0.16, 1.0), (x + 0.06, y, 1.08), WOOD, 'wood', 0.02)]
    n = int(w / 0.4)
    for i in range(n):
        if i % 2 == 0:
            P.append(slab((-x + i * w / n, -y - 0.012, 0.08), (-x + (i + 1) * w / n, -y + 0.02, 0.98), a, 'painted', 0.004))
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(tube(np.array([(sx * (x - 0.07), sy * (y - 0.07), 1.0), (sx * (x - 0.07), sy * (y - 0.07), h)]), 0.05, 8, 'gloss', coat(MUSTARD, 'gloss')))
    P.append(slab((-x, y - 0.06, 1.0), (x, y, h), body, 'painted', 0.01))
    P.append(awning(w + 0.5, d + 0.75, 0.5, a, b, high=0.0).move(0, y + 0.05, h + 0.42))
    P.append(marquee(sign, 0.46, a, CREAM, 0.34, 0.045).move(0, -y - 0.05, h + 0.86))
    P.append(critter(keeper, shirt, 'front').scale(1.15).move(0.55 * x, 0.25, 1.0))
    rng = np.random.default_rng(len(sign) * 7 + int(w * 10))
    for i in range(int(w / 0.42) - 2):
        c = V(-x + 0.32 + i * 0.42, -y + 0.16, 1.08)
        if goods == 'popcorn':
            P += [lathe([(0, 0), (0.10, 0), (0.14, 0.30), (0, 0.28)], 10, 'painted', coat((RED, CREAM)[i % 2], 'painted'), 30).move(*c)]
            p, f = kit.ico(0)
            at = np.column_stack([rng.uniform(-0.11, 0.11, 14), rng.uniform(-0.11, 0.11, 14), rng.uniform(0.28, 0.42, 14)])
            q = (p[None] * 0.055 + at[:, None]).reshape(-1, 3)
            P.append(kit.Part(q, (f[None] + np.arange(14)[:, None, None] * len(p)).reshape(-1, 3), np.tile(p, (14, 1)), q[:, :2], 'plaster', coat('#fdeeb8', 'plaster')).move(*c))
        elif goods == 'balls':
            P.append(beach_ball(0.15, BRIGHT[i % 8], CREAM, BRIGHT[(i + 3) % 8], 6, i).move(*c))
        elif goods == 'candy':
            P += [tube(np.array([c, c + Z * 0.36]), 0.018, 6, 'wood', coat(WOOD, 'wood')), orb(tuple(c + Z * 0.55), (0.20, 0.20, 0.24), (PINK, SKY, '#f7e08a')[i % 3], 'cloth', 2)]
        else:
            P.append(plush(tuple(FUR)[(i + len(sign)) % 8], 0.42).move(*c))
    return join(P)


def balloons(n=9, high=3.4, seed=0, base=True):
    """一把氣球：繩子綁在 (0, 0, 0.6)"""
    rng = np.random.default_rng(seed)
    P = []
    tie = V(0, 0, 0.62)
    for i in range(n):
        a = i * 2.4
        r = 0.23 * np.sqrt(i + 0.3)
        c = V(r * np.cos(a), r * np.sin(a), high + 0.42 * np.cos(r * 1.4) + rng.uniform(-0.12, 0.12))
        col = BRIGHT[(i + seed) % 8]
        g = lathe([(0, -0.34), (0.035, -0.33), (0.02, -0.29), (0.13, -0.20), (0.235, -0.02), (0.25, 0.10), (0.20, 0.25), (0.10, 0.32), (0, 0.335)], 14, 'gloss', coat(col, 'gloss'), 60)
        way = unit(c - tie)
        P += [g.turn(np.arctan2(way[0], way[2]), 1).move(*c), tube(np.array([tie, (tie + c) / 2 + V(0.03, 0, -0.05), c - Z * 0.33]), 0.008, 3, 'cloth', coat(CREAM, 'cloth'), caps=None)]
    if base:
        P.append(lathe([(0, 0), (0.26, 0), (0.22, 0.12), (0.05, 0.18), (0.04, 0.62), (0, 0.64)], 14, 'gloss', coat(NAVY, 'gloss')))
    return join(P)


def lamp_post(h=3.6, color=NAVY, banner=None):
    """園區的路燈：三顆圓球燈"""
    P = [lathe([(0, 0), (0.22, 0), (0.22, 0.10), (0.12, 0.22), (0.09, 0.50), (0.055, 0.62), (0.045, h - 0.2), (0.08, h - 0.12), (0, h - 0.10)], 14, 'gloss', coat(color, 'gloss'), 40)]
    for a in (0, 2 * np.pi / 3, 4 * np.pi / 3):
        c = V(np.cos(a), np.sin(a), 0)
        arm = spline(np.array([Z * (h - 0.45), c * 0.26 + Z * (h - 0.50), c * 0.44 + Z * (h - 0.25)]), 7)
        P += [tube(arm, 0.026, 6, 'gloss', coat(color, 'gloss')), kit.join([lathe([(0, 0), (0.09, 0.02), (0.05, 0.06)], 10, 'gloss', coat(MUSTARD, 'gloss'))]).move(*(c * 0.44 + Z * (h - 0.26)))]
        P.append(bulbs([c * 0.44 + Z * (h - 0.05)], 0.16, V(1.55, 1.38, 1.02), 2))
    P.append(bulbs([Z * (h + 0.14)], 0.19, V(1.55, 1.38, 1.02), 2))
    if banner:
        P += [tube(np.array([(0, 0, h * 0.66), (0.78, 0, h * 0.66)]), 0.02, 6, 'gloss', coat(MUSTARD, 'gloss')), kit.plate(Polygon([(0.10, h * 0.655), (0.74, h * 0.655), (0.74, h * 0.34), (0.42, h * 0.28), (0.10, h * 0.34)]), -0.008, 0.008, 'cloth', coat(banner, 'cloth')),
              kit.plate(translate(star(0.19), 0.42, h * 0.51), -0.014, 0.014, 'cloth', coat(CREAM, 'cloth'))]
    return join(P).on_vertices()


def bench(color=TEAL):
    P = []
    for i in range(4):
        P.append(slab((-0.95, -0.22 + i * 0.125, 0.44), (0.95, -0.115 + i * 0.125, 0.48), color, 'painted', 0.01))
    for i in range(3):
        P.append(slab((-0.95, 0.27 + i * 0.035, 0.60 + i * 0.14), (0.95, 0.31 + i * 0.035, 0.71 + i * 0.14), color, 'painted', 0.01))
    for x in (-0.78, 0.78):
        P.append(tube(spline(np.array([(x, -0.24, 0.0), (x, -0.20, 0.42), (x, 0.22, 0.42), (x, 0.36, 1.02)]), 12), 0.032, 7, 'metal', 0.35))
        P.append(tube(np.array([(x, 0.22, 0.42), (x, 0.32, 0.0)]), 0.032, 7, 'metal', 0.35))
    return join(P).on_vertices()


def bin_(color=RED):
    return join([lathe([(0, 0), (0.24, 0), (0.29, 0.05), (0.31, 0.72), (0.27, 0.78), (0.27, 0.74), (0, 0.70)], 18, 'gloss', coat(color, 'gloss'), 40), lathe([(0.305, 0.50), (0.318, 0.50), (0.320, 0.60), (0.31, 0.60)], 18, 'gloss', coat(CREAM, 'gloss'), up=None)]).on_vertices()


def flower_bed(shape, seed=0, colors=(RED, MUSTARD, PINK, WHITE), dense=7.0, curb='#e9dcc2'):
    """花圃：矮矮的石頭邊、泥土、一片一片的花"""
    rng = np.random.default_rng(seed)
    P = [_ring_plate(shape, 0.16, 0.24, curb)]
    inner = shape.buffer(-0.16)
    P.append(lay(inner, 0.14, '#5b3d28', 0.0, 'plaster'))
    x0, y0, x1, y1 = inner.bounds
    n = int(inner.area * dense)
    pts = []
    while len(pts) < n:
        q = np.column_stack([rng.uniform(x0, x1, n * 3), rng.uniform(y0, y1, n * 3)])
        pts += list(q[shapely.contains_xy(inner.buffer(-0.08), q[:, 0], q[:, 1])])
    pts = np.array(pts[:n])
    c = np.array(inner.centroid.coords[0])
    leaf, bloom = [], []
    for i, q in enumerate(pts):
        d = np.linalg.norm(q - c) / max(x1 - x0, y1 - y0)
        k = int(d * 7) % len(colors)
        h = rng.uniform(0.26, 0.40)
        leaf.append((*q, 0.12, rng.uniform(0.09, 0.15)))
        bloom.append((*(q + rng.normal(0, 0.02, 2)), 0.12 + h, rng.uniform(0.065, 0.10), k))
    p, f = kit.ico(1)
    leaf = np.array(leaf)
    g = (p[None] * (leaf[:, 3, None, None] * [1.2, 1.2, 1.3]) + leaf[:, None, :3]).reshape(-1, 3)
    k = np.arange(len(leaf)) * len(p)
    P.append(kit.Part(g, (f[None] + k[:, None, None]).reshape(-1, 3), np.tile(p, (len(leaf), 1)), g[:, :2], 'leaf', np.repeat(np.stack([coat(c_, 'leaf') for c_ in ('#4f8f3f', '#3f7d3a', '#63a048')])[rng.integers(0, 3, len(leaf))], len(p), 0)))
    b = np.array(bloom)
    g = (p[None] * (b[:, 3, None, None] * [1.0, 1.0, 0.75]) + b[:, None, :3]).reshape(-1, 3)
    P.append(kit.Part(g, (f[None] + k[:, None, None]).reshape(-1, 3), np.tile(p, (len(b), 1)), g[:, :2], 'cloth', np.repeat(np.stack([coat(c_, 'cloth') for c_ in colors])[b[:, 4].astype(int)], len(p), 0)))
    return join(P).on_vertices()


def _ring_plate(shape, wide, high, color, layer='plaster'):
    """沿著形狀邊緣一圈矮牆"""
    P = []
    ring = shape.difference(shape.buffer(-wide))
    P.append(lay(ring, high, color, 0.0, layer))
    for poly in getattr(ring, 'geoms', [ring]):
        poly = shapely.geometry.polygon.orient(poly)
        for l in [poly.exterior, *poly.interiors]:
            q = np.array(shapely.segmentize(l, 0.6).coords)
            g = np.stack([np.column_stack([q, np.full(len(q), z)]) for z in (0.0, high)])
            part = surface(g, layer, tint=coat(color, layer))
            d = np.gradient(q, axis=0)
            o = np.column_stack([d[:, 1], -d[:, 0]])
            if (part.n[:len(q), :2] * o).sum(1).mean() < 0:
                part.f, part.n = part.f[:, ::-1], -part.n
            P.append(part)
    return join(P)


def tree(h=4.2, seed=0, tint='#6da84c', trunk='#8a6748'):
    """修剪得圓圓的行道樹"""
    P = [tube(spline(np.array([(0, 0, 0), (0.03, 0.02, h * 0.3), (0, 0, h * 0.62)]), 6), np.linspace(0.13, 0.08, 6), 9, 'bark', hexa(trunk) * 3.2)]
    p, f = kit.ico(2)
    for i, (x, y, z, r) in enumerate(((0, 0, h * 0.72, h * 0.27), (h * 0.13, h * 0.05, h * 0.62, h * 0.18), (-h * 0.12, -h * 0.06, h * 0.63, h * 0.19), (0.02, -h * 0.13, h * 0.66, h * 0.17), (0, h * 0.12, h * 0.68, h * 0.17))):
        q = p * (1 + 0.10 * kit.N0(p * 4 + seed + i, 1, 3) + 0.05 * kit.N0(p * 9 + i, 1, 2))[:, None] * r + V(x, y, z)
        g = mesh(q, f, 'leaf', 180)
        g.tint = coat(tint, 'leaf') * np.clip(0.55 + 0.55 * (g.p[:, 2:] - h * 0.44) / (h * 0.55), 0.45, 1.15)
        P.append(g)
    P.append(lathe([(0.60, 0), (0.62, 0.02), (0.60, 0.16), (0.50, 0.17), (0.48, 0.10), (0, 0.10)], 20, 'plaster', coat('#e4d6bb', 'plaster'), 40))
    return join(P).on_vertices()


def hedge(shape, h=0.75, tint='#5b9443'):
    """修剪整齊的矮樹籬"""
    p, f, d = rig.sheet(shape, h, 0.34, (0.10, 0.22), exact=True)
    p[:, 2] -= 0.16 * (1 - smooth(0, 0.16, d)) + 0.03 * kit.N0(p, 2.2, 2)
    top = upward(mesh(p, f, 'leaf', 180, coat(tint, 'leaf')))
    P = [top]
    for poly in getattr(shape, 'geoms', [shape]):
        q = np.array(shapely.segmentize(shapely.geometry.polygon.orient(poly).exterior, 0.35).coords)
        z = np.array([0, h * 0.5, h - 0.15])
        g = np.stack([np.column_stack([q, np.full(len(q), k)]) for k in z])
        part = surface(g, 'leaf', tint=1.0)
        dd = np.gradient(q, axis=0)
        if (part.n[:len(q), :2] * np.column_stack([dd[:, 1], -dd[:, 0]])).sum(1).mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        part.tint = coat(tint, 'leaf') * (0.55 + 0.45 * part.p[:, 2:] / h)
        P.append(part)
    return join(P)


def fence(a, b, high=0.95, every=0.22, color=CREAM, cap=RED):
    """圍欄：一根一根尖頭的木條"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    l = float(np.linalg.norm(d))
    n = max(2, int(l / every))
    u = d / l
    P = []
    for i in range(n):
        c = a + d * (i + 0.5) / n
        shape = Polygon([(-0.07, 0), (0.07, 0), (0.07, high - 0.12), (0, high), (-0.07, high - 0.12)])
        P.append(kit.plate(shape, -0.02, 0.02, 'painted', coat(color, 'painted')).turn(np.arctan2(u[1], u[0])).move(*c))
    for z in (0.28, high - 0.30):
        P.append(kit.beam(a + Z * z + V(-u[1], u[0], 0) * 0.045, b + Z * z + V(-u[1], u[0], 0) * 0.045, 0.05, 0.09, base=coat(color, 'wood')))
    m = max(1, int(round(l / 2.6)))
    for i in range(m + 1):
        c = a + d * i / m
        P += [post(0.085, high + 0.10, color, 12).move(*c), orb(tuple(c + Z * (high + 0.17)), 0.11, cap, 'gloss', 1)]
    return join(P)


def entrance(w=9.0, h=6.4):
    """大門：兩座塔、中間的拱、招牌。正面朝 -y"""
    P = []
    for x in (-1, 1):
        c = V(x * w / 2, 0, 0)
        for k in range(8):
            a = np.linspace(k, k + 1, 3) * np.pi / 4
            g = np.stack([np.column_stack([1.15 * np.cos(a), 1.15 * np.sin(a), np.full(3, z)]) for z in (0.0, h)])
            part = surface(g, 'painted', tint=coat((RED, CREAM)[k % 2], 'painted'))
            if (part.n[:, :2] * part.p[:, :2]).sum(1).mean() < 0:
                part.f, part.n = part.f[:, ::-1], -part.n
            P.append(part.move(*c))
        P += [lathe([(1.15, h - 0.1), (1.40, h), (1.42, h + 0.22), (1.15, h + 0.26), (0, h + 0.26)], 24, 'gloss', coat(MUSTARD, 'gloss'), 40).move(*c), lathe([(1.15, 0), (1.32, 0.02), (1.32, 0.45), (1.15, 0.52)], 24, 'plaster', coat('#d8cbb2', 'plaster'), 40, up=None).move(*c),
              canopy(1.45, 2.6, 0.35, TEAL, CREAM, 12, MUSTARD, 0.16, 0.45).move(*(c + Z * (h + 0.30)))]
        q = np.arange(18) * 2 * np.pi / 18
        P.append(bulbs(np.column_stack([1.44 * np.cos(q), 1.44 * np.sin(q), np.full(18, h + 0.11)]) + c, 0.07))
    t = np.linspace(0, np.pi, 25)
    arc = Polygon(np.vstack([np.column_stack([(w / 2 - 0.9) * np.cos(t), h - 2.3 + 2.0 * np.sin(t)]), np.column_stack([(w / 2 - 0.9) * np.cos(t[::-1]), h - 1.0 + 2.1 * np.sin(t[::-1])])])).buffer(0)
    P.append(kit.plate(arc, -0.22, 0.22, 'painted', coat(NAVY, 'painted')))
    for r, dz in ((2.0, h - 2.3), (2.1, h - 1.0)):
        line = np.column_stack([(w / 2 - 0.9) * np.cos(t), np.full(25, -0.26), dz + r * np.sin(t)])
        P.append(bulbs(along(line, 0.36), 0.065))
    for i, ch in enumerate('歡樂園'):
        a = np.pi / 2 + (1 - i) * 0.36
        P.append(words(ch, 1.05, MUSTARD, 0.07, 0.02).turn(-(np.pi / 2 - a) * 0.55, 1).move((w / 2 - 0.9) * np.cos(a), -0.27, h - 1.62 + 2.05 * np.sin(a)))
    P.append(kit.plate(translate(star(0.62), 0, h + 1.72), -0.12, 0.12, 'gloss', coat(MUSTARD, 'gloss')))
    return join(P).on_vertices()


def drop_tower(h=17.0):
    """自由落體的塔（不含會動的座椅）"""
    P = []
    b = 0.75
    for x in (-b, b):
        for y in (-b, b):
            P.append(tube(np.array([(x, y, 0), (x, y, h)]), 0.09, 8, 'gloss', coat(CREAM, 'gloss')))
    n = int(h / 1.5)
    for i in range(n):
        z0, z1 = i * h / n, (i + 1) * h / n
        for (x0, y0), (x1, y1) in (((-b, -b), (b, -b)), ((b, -b), (b, b)), ((b, b), (-b, b)), ((-b, b), (-b, -b))):
            P.append(tube(np.array([(x0, y0, z0), (x1, y1, z1)] if i % 2 else [(x1, y1, z0), (x0, y0, z1)]), 0.04, 5, 'gloss', coat(SKY, 'gloss')))
            P.append(tube(np.array([(x0, y0, z1), (x1, y1, z1)]), 0.04, 5, 'gloss', coat(CREAM, 'gloss')))
    P += [slab((-1.7, -1.7, 0), (1.7, 1.7, 0.5), NAVY, 'painted', 0.05), slab((-1.0, -1.0, h), (1.0, 1.0, h + 0.7), RED, 'gloss', 0.05), kit.plate(translate(star(0.95), 0, h + 1.65), -0.14, 0.14, 'gloss', coat(MUSTARD, 'gloss'))]
    for a in range(4):
        P.append(bulbs([(1.02 * np.cos(a * np.pi / 2 + q), 1.02 * np.sin(a * np.pi / 2 + q), h + 0.35) for q in (-0.3, 0, 0.3)], 0.07))
    return join(P).on_vertices()


def drop_seats():
    """自由落體的座椅：一圈八個。中心在原點"""
    P = [slab((-1.05, -1.05, -0.12), (1.05, 1.05, 0.14), RED, 'gloss', 0.05), slab((-0.98, -0.98, 0.14), (0.98, 0.98, 1.05), NAVY, 'gloss', 0.05)]
    kinds = tuple(FUR)
    for k in range(4):
        g = []
        for i, x in enumerate((-0.52, 0.52)):
            g += [critter(kinds[(k * 2 + i) % 8], BRIGHT[(k * 2 + i) % 8], 'up', True).scale(0.82).move(x, -1.18, -0.02), slab((x - 0.36, -1.46, -0.14), (x + 0.36, -0.95, -0.02), MUSTARD, 'gloss', 0.03)]
        P.append(join(g).turn(k * np.pi / 2))
    return join(P).on_vertices()


def swing_top(r=2.3, l=2.7, seats=10, lean=0.62):
    """飛天鞦韆會轉的部分：傘頂在上，座椅往外甩。軸在原點，往下掛"""
    P = [canopy(r + 0.5, 1.1, 0.42, TEAL, CREAM, 20, MUSTARD, 0.10, 0.4), lathe([(0.30, -1.2), (0.42, -1.1), (0.55, -0.05), (0.30, 0.0)], 16, 'gloss', coat(MUSTARD, 'gloss'), up=None)]
    q = np.arange(30) * 2 * np.pi / 30
    P.append(bulbs(np.column_stack([(r + 0.56) * np.cos(q), (r + 0.56) * np.sin(q), np.zeros(30)]), 0.055))
    kinds = tuple(FUR)
    for i in range(seats):
        a = i * 2 * np.pi / seats
        c, e = V(np.cos(a), np.sin(a), 0), V(-np.sin(a), np.cos(a), 0)
        top = c * r - Z * 0.05
        low = top + (c * np.sin(lean) - Z * np.cos(lean)) * l
        for k in (-0.22, 0.22):
            P.append(tube(np.array([top + e * k, low + e * k + Z * 0.55]), 0.012, 4, 'metal', 0.8, caps=None))
        g = join([critter(kinds[i % 8], BRIGHT[(i * 3) % 8], 'up', True).scale(0.74), slab((-0.26, -0.24, -0.06), (0.26, 0.22, 0.0), BRIGHT[i % 8], 'gloss', 0.02)])
        P.append(g.turn(a).move(*(low - Z * 0.02)))
    return join(P).on_vertices()


def haunted(w=9.0, d=6.0):
    """鬼屋（佈景）：紫色歪歪的老房子，門是一張大嘴。後半場從這裡進去。正面朝 -y"""
    wall, dark, roof = '#6c5a86', '#2b2138', '#3b3350'
    P = [slab((-w / 2, -d / 2, 0), (w / 2, d / 2, 4.2), wall, 'plaster', 0.04)]
    for i in range(int(w / 0.55)):
        P.append(slab((-w / 2 + i * 0.55, -d / 2 - 0.03, 0.0), (-w / 2 + i * 0.55 + 0.05, -d / 2, 4.2), dark, 'painted', 0.0))
    tri = lambda a, z0, z1, y0, y1, c: kit.plate(Polygon([(-a, z0), (a, z0), (0.15, z1)]), y0, y1, 'painted', coat(c, 'painted'))
    P += [tri(w / 2 + 0.5, 4.15, 6.3, -d / 2 - 0.35, d / 2 + 0.3, roof), slab((-1.5, -d / 2 - 0.4, 4.0), (1.7, -d / 2 + 1.8, 7.0), wall, 'plaster', 0.04), tri(2.1, 0, 2.7, -0.4, 2.0, roof).move(0.1, -d / 2 - 0.2, 6.9)]
    y = -d / 2 - 0.05
    for x, z, s_ in ((-3.2, 2.6, 1.0), (3.2, 2.7, 1.0), (0.1, 5.4, 1.15)):
        shape = Polygon([(-0.55 * s_, -0.7 * s_), (0.55 * s_, -0.6 * s_), (0.60 * s_, 0.5 * s_), (0, 0.95 * s_), (-0.52 * s_, 0.42 * s_)])
        yy = y - (0.36 if x == 0.1 else 0.0)
        P += [kit.plate(shape.buffer(0.10), yy - 0.04, yy + 0.06, 'painted', coat(dark, 'painted')).move(x, 0, z), kit.plate(shape, yy - 0.055, yy + 0.05, 'glow', V(1.5, 1.15, 0.35)).move(x, 0, z), kit.plate(rect(-0.03, -0.7 * s_, 0.03, 0.9 * s_).union(rect(-0.55 * s_, -0.05, 0.55 * s_, 0.02)), yy - 0.08, yy, 'painted', coat(dark, 'painted')).move(x, 0, z)]
    mouth = Polygon([(-1.7, 0), (1.7, 0), (1.9, 1.6), (1.3, 2.7), (0, 3.1), (-1.3, 2.7), (-1.9, 1.6)])
    P += [kit.plate(mouth.buffer(0.22), y - 0.10, y + 0.1, 'clay', coat('#a8324a', 'clay')), kit.plate(mouth, y - 0.13, y + 0.1, 'clay', coat('#160d18', 'clay'))]
    for i in range(6):
        x = -1.45 + i * 0.58
        top = 2.95 - 0.55 * (x / 1.5) ** 2
        P.append(kit.plate(Polygon([(x - 0.27, top + 0.1), (x + 0.27, top + 0.1), (x, top - 0.62)]), y - 0.22, y - 0.08, 'gloss', coat('#f2ecd8', 'gloss')))
    P.append(marquee('鬼屋', 0.85, '#2b2138', '#c9f27a', 0.36, 0.05, '#8b4d9f').move(0.1, y - 0.46, 4.10))
    return join(P).on_vertices()


def crowd_spot(kind, shirt, tall=1.0, arms='down', yaw=0.0):
    """站著逛街的動物：在坐著的身體底下加兩條腿"""
    g = critter(kind, shirt, arms)
    legs = [tube(np.array([(0.11 * x, 0, 0.0), (0.12 * x, 0, -0.36)]), 0.085, 8, 'cloth', coat(NAVY, 'cloth')) for x in (-1, 1)] + [orb((0.12 * x, -0.05, -0.40), (0.10, 0.15, 0.075), INK, 'gloss', 1) for x in (-1, 1)]
    return join([g, *legs]).move(0, 0, 0.47).scale(tall).turn(yaw).on_vertices()
