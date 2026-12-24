"""商——心宿二，火。白瓷的身體用金子補過，頭上是蒼龍的角，背後一輪日冕；弱點是胸口那顆心。"""
import math

import numpy as np

import skin
from figure import Figure, Locks, Strings, Veil, about, aim, join, lerp, smooth, turn, unit, weld
from kit import TAU, Mesh, cut, grid, slab, spline, tube
from nodes import material
from shapes import BLADE, LEAF, Petal, River, Sleeve, Trunk, antler, ball, beads, bezier, cuff, hoop, nail, out, put, ringed, ruyi, shards, sun_wheel
from tailor import GOLD, Paint, curl, meander, star, sunburst, vine

IVORY, CREAM, RED, DEEP = 0xF4E8D6, 0xE4D2BA, 0xB3281A, 0x5E0F12
HEART_Y, HEART_R = 1.205, 0.068


def silk():
    """廣袖：象牙白往袖口變成朱紅，金線的雲和火"""
    p = Paint(1024, 1024, IVORY, ratio=1.0)
    p.rect(0, 0, 1, 1, [(0, 0xF7EEDF), (0.45, 0xF3DDC2), (0.72, 0xE58A5A), (0.9, 0xBE3320), (1, 0x7E1716)], box=(0, 0, 1, 0))
    for i in range(7):
        y = (i + 0.5) / 7
        for s in (1, -1):
            curl(p, 0.80 + 0.03 * s, y + 0.028 * s, 0.045, 0.4 + s, 1.2, s, 0.0045)
        vine(p, [(0.76, y), (0.66, y - 0.03), (0.56, y + 0.03), (0.44, y)], 0.004, 9, 0.026)
        p.path(star(0.88, y, 0.024, 8, 0.45), fill=0xFFE9AE, metal=1, curve=False)
    for x, w in ((0.915, 0.012), (0.985, 0.016), (0.725, 0.006)):
        p.gold([(x, -0.1), (x, 1.1)], w, curve=False)
    for i in range(26):
        y = (i + 0.5) / 26
        p.path([(0.93, y - 0.012), (0.95, y), (0.93, y + 0.012), (0.97, y)], fill=GOLD, metal=1, curve=False)
    # 袖子的底邊也有一道金邊
    p.gold([(0, 0.965), (1, 0.965)], 0.012, curve=False)
    return p


def ribbon_art():
    p = Paint(256, 2048, RED, ratio=0.11)
    p.rect(0, 0, 1, 1, [(0, 0xB32818), (0.5, 0xD2482A), (1, 0xF7B36A)])
    for i in range(14):
        y = (i + 0.5) / 14
        sunburst(p, 0.5, y, 0.018, 16, 0.4)
        for s in (-1, 1):
            curl(p, 0.5 + s * 0.26, y + 0.034, 0.012, math.pi / 2 - s * math.pi / 2, 1.2, s, 0.0022)
    for x in (0.05, 0.95):
        p.gold([(x, 0), (x, 1)], 0.006, curve=False)
    for x in (0.13, 0.87):
        p.line([(x, 0), (x, 1)], GOLD, 0.0014, metal=1, curve=False)
    return p


def sash_art():
    p = Paint(2048, 160, RED, ratio=12.8)
    p.rect(0, 0, 1, 1, [(0, 0xC23A22), (0.5, RED), (1, DEEP)])
    meander(p, 0, 1, 0.34, 0.34, 48, width=0.028)
    for y in (0.14, 0.86):
        p.gold([(0, y), (1, y)], 0.05, curve=False)
    return p


def make():
    f = Figure('shang', 'Sendagaya_Shino', arms=0.85, hands=1.38, head=1.05)
    rig = f.rig
    bone = lambda n: rig[n]
    gold = skin.gold(0.10)
    china = skin.porcelain('shang porcelain', size=0.13, cracks=0.40)
    plate = skin.porcelain('shang plate', tint=(0.92, 0.84, 0.75), size=0.17, cracks=0.34)
    inner = skin.plain('shang inner', 0xA32418, 0.42, sheen=0.5)
    under = skin.plain('shang under', 0x4A0A10, 0.5, sheen=0.5)
    dark = material('shang eye', lambda g: g.surface(color=(0.10, 0.012, 0.004), rough=0.25, glow=(1.0, 0.25, 0.04), power=0.25))
    ruby = skin.gem('shang ruby', (1.0, 0.075, 0.015), 1.15)
    hot = skin.spark('shang hot', (1.0, 0.34, 0.08), 3.4)

    # ── 頭、脖子、手 ──
    f.head(china, dark, (1.0, 0.68, 0.28), (1.0, 0.36, 0.06))
    body = f.base.parts['Body']
    neck = weld(body.pick(((body.p[:, 1] > 1.325) & (np.abs(body.p[:, 0]) < 0.085))[body.f].all(1)))[0]
    f.add('neck', neck, china, sub=1)
    for s in 'LR':
        hand = f.skin([f'hand{s}', *[f'{g}{s}' for g in ('thumb', 'index', 'mid', 'ring', 'little')]], 0.42)
        f.add(f'hand{s}', hand, china, sub=2)
        # 護甲：食指、無名指、小指套著長長的金指套；手背一朵如意
        for g, long in (('index', 0.060), ('mid', 0.030), ('ring', 0.075), ('little', 0.066)):
            i = bone(f'{g}{s}2')
            own = hand.w[:, i] > 0.75
            d = unit(rig.head(f'{g}{s}2') - rig.head(f'{g}{s}1'))
            far = hand.p[own][np.argmax((hand.p[own] - rig.head(f'{g}{s}2')) @ d)]
            tip = rig.head(f'{g}{s}2') + d * ((far - rig.head(f'{g}{s}2')) @ d)
            f.add(f'nail {g}{s}', nail(tip, d, -f.palm[s], long, 0.0088), gold, bone=f'{g}{s}2')
        w, d, n = rig.head(f'hand{s}'), f.point[s], -f.palm[s]
        o = slab(ruyi(0.020), 0.006, 0.0015, 0.004).move(np.stack([np.cross(-d, n), -d, n], 1), w + d * 0.052 + n * 0.0215)
        f.add(f'back {s}', o, gold, bone=f'hand{s}')
        f.add(f'back gem {s}', ball(0.0062, w + d * 0.054 + n * 0.026, 12), ruby, bone=f'hand{s}')

    # ── 裡衣：貼著身體、從脖子到手腕 ──
    k = [i for i, n in enumerate(rig.names) if n.startswith(('spine', 'chest', 'shoulder', 'upper', 'fore', 'hips', 'neck'))]
    m = weld(body.pick(((body.w[:, k].sum(1) > 0.5) & (body.p[:, 1] > 0.93) & (body.p[:, 1] < 1.372))[body.f].all(1)))[0]
    m.normals()
    m.p = m.p + m.n * 0.011
    mid = m.p[m.f].mean(1)
    red = (np.abs(mid[:, 0]) < 0.062) & (mid[:, 1] > 1.2) & (mid[:, 2] > 0.0)
    f.add('inner', m.pick(red), inner, sub=1)
    f.add('shirt', m.pick(~red), skin.brocade('shang shirt', 0x9C2416, 0x5A0C10, (1.0, 0.66, 0.26)), sub=1)

    # ── 外袍：交領 ──
    t = Trunk(f, lo=0.94, hi=1.35)
    robe = t.sheet(1.348, 1.0, lambda u, v: 0.017 + 0.004 * v, 72, 18)
    slit = lambda y: 0.085 * smooth(1.25, 1.35, y) ** 0.9 + 0.012
    field = slit(robe.p[:, 1]) - np.abs((robe.uv[:, 0]) - 0.5)
    robe, _ = cut(robe, field, 0.0)
    f.add('robe', t.hang(rig, robe), plate, sub=1, solid=0.004)
    for s in (-1, 1):
        ys = np.linspace(1.345, HEART_Y + HEART_R * 0.72, 9)
        edge = [(0.5 + s * slit(y), y) for y in ys]
        f.add(f'collar{s}', t.hang(rig, t.strip([(u + s * 0.018, y) for u, y in edge], 0.026, 0.024)), skin.plain('shang collar', IVORY, 0.4, sheen=0.4))
        f.add(f'collar in{s}', t.hang(rig, t.strip([(u - s * 0.010, y) for u, y in edge], 0.018, 0.0195)), inner)
        for o, r in ((-0.002, 0.0020), (0.036, 0.0026)):
            q = np.array([(u + s * o, y) for u, y in edge])
            f.add(f'collar line{s}{o}', t.hang(rig, tube(spline(t.on(q[:, 0], q[:, 1], 0.0285), 30), r, 6)), gold)

    # 金線的火：從心的兩旁往肩膀燒上去
    for s in (-1, 1):
        for i, (u0, y0, u1, y1, bend, w) in enumerate(((0.105, 1.195, 0.150, 1.318, 0.030, 0.0030), (0.110, 1.170, 0.205, 1.285, 0.034, 0.0028), (0.108, 1.148, 0.250, 1.235, 0.030, 0.0026), (0.150, 1.225, 0.178, 1.302, -0.012, 0.0020), (0.185, 1.190, 0.232, 1.262, -0.014, 0.0020))):
            v = np.linspace(0, 1, 28)
            q = np.stack([0.5 + s * (lerp(u0, u1, v) + bend * np.sin(v * math.pi * 1.35)), lerp(y0, y1, v) - 0.010 * np.sin(v * math.pi)], 1)
            f.add(f'flame{s}{i}', t.hang(rig, tube(t.on(q[:, 0], q[:, 1], 0.0225), w * np.sin(np.clip(v * 0.93 + 0.07, 0, 1) ** 0.62 * math.pi) ** 0.7 + 0.0003, 6)), gold)

    # ── 心：金環裡一塊補過的瓷，裂開後露出燒著的心 ──
    c = t.on(0.5, HEART_Y, 0.024)
    n = unit(np.cross(t.on(0.52, HEART_Y) - t.on(0.48, HEART_Y), t.on(0.5, HEART_Y + 0.03) - t.on(0.5, HEART_Y - 0.03)))
    face = np.stack([[1, 0, 0], np.cross(n, [1, 0, 0]), n], 1)
    f.heart = c + n * 0.012
    f.add('heart ring', put(join(hoop(HEART_R, 0.0072, 72, 8), hoop(HEART_R * 1.19, 0.0030, 72, 6, centre=(0, 0, -0.004)), *[slab(star(0, 0, 0.0085, 4, 0.4), 0.005, 0.0015).move(None, [math.sin(a) * HEART_R * 1.10, math.cos(a) * HEART_R * 1.10, 0.001]) for a in np.arange(12) / 12 * TAU]), face, c), gold, bone='chest')
    bowl = grid(24, 6, lambda u, v: np.stack([np.sin(u * TAU) * HEART_R * v, np.cos(u * TAU) * HEART_R * v, -0.030 * (1 - v**2)], -1))
    f.add('heart bowl', put(bowl, face, c), material('shang bowl', lambda g: g.surface(color=(0.03, 0.004, 0.003), rough=0.4, glow=(1.0, 0.13, 0.02), power=1.6 * g.attr('glow', 'Fac', 'OBJECT'))), bone='chest')
    f.star = c - n * 0.012
    f.bone('star', 'chest', f.star)
    f.add('heart star', put(ball(0.030, n=24), face, f.star), skin.spark('shang heart', (1.0, 0.27, 0.05), 7.0), bone='star')
    f.shards = []
    for i, q in enumerate(shards(15, HEART_R * 0.985)):
        mid = q.mean(0)
        dome = lambda p: 0.013 * (1 - (np.linalg.norm(p, axis=-1) / HEART_R) ** 2)
        q = mid + (q - mid) * 0.985
        m = slab(q, 0.0062, 0.0012)
        m.p[:, 2] += dome(m.p[:, :2])
        m = put(m, face, c)
        name = f'shard{i}'
        at = c + face @ np.array([*mid, dome(mid[None])[0]])
        f.bone(name, 'chest', at)
        f.add(name, m, china, bone=name)
        f.shards.append((name, at, unit(face @ np.array([mid[0] * 9, mid[1] * 9, 1.0])), i))

    # ── 腰封 ──
    sash = t.sheet(1.118, 1.030, lambda u, v: 0.026 + 0.004 * np.sin(v * math.pi), 72, 6)
    f.add('sash', t.hang(rig, sash), skin.cloth('shang sash', sash_art()), uv=True, solid=0.004)
    for y, r in ((1.121, 0.0048), (1.074, 0.0), (1.027, 0.0052)):
        if r:
            u = np.linspace(0, 1, 65)[:-1]
            f.add(f'sash rim{y}', t.hang(rig, tube(t.on(u, y, 0.030), r, 7, closed=True)), gold)
    g_, gl, rd = sun_wheel(0.052, 16)
    c2 = t.on(0.5, 1.072, 0.036)
    f.add('buckle', put(g_, None, c2), gold, bone='spine'), f.add('buckle glow', put(gl, None, c2), hot, bone='spine')
    f.add('buckle gem', put(ball(0.016, (0, 0, 0.004), 16, (1, 1, 0.7)), None, c2), ruby, bone='spine')

    # ── 裙：三層蓮瓣 ──
    f.skirt = []
    for j, (count, long, wide, lean, y, r) in enumerate(((10, 0.23, 0.125, 0.62, 1.035, 0.118), (10, 0.37, 0.150, 0.42, 1.020, 0.112), (12, 0.54, 0.165, 0.26, 1.005, 0.104))):
        pt = Petal(long, wide, LEAF, curl=0.22 + 0.05 * j, bow=0.05, cup=0.10, rim=0.0052, thick=0.005, inset=0.24, n=8, m=14)
        fields, rims, lines = [], [], []
        for i in range(count):
            a = (i + 0.5 * (j % 2)) / count * TAU
            at = np.array([math.sin(a) * r, y, 0.012 + math.cos(a) * r * 0.92])
            name = f'skirt{j}_{i}'
            f.bone(name, 'hips', at)
            f.skirt.append((name, a, j))
            for lst, m in ((fields, pt.field), (rims, pt.rim), (lines, pt.line)):
                lst.append(put(m, out(a, lean), at).bind(bone(name)))
        f.add(f'skirt{j}', join(*fields), plate, sub=0)
        f.add(f'skirt rim{j}', join(*rims, *lines), gold)

    # ── 雲肩、肩瓣 ──
    for j, (count, long, wide, lift) in enumerate(((12, 0.150, 0.082, 0.0), (12, 0.098, 0.066, 0.010))):
        pt = Petal(long, wide, LEAF, curl=-0.10, bow=0.10, cup=0.10, rim=0.0040, thick=0.004, inset=0.26, n=8, m=12)
        fs, rs = [], []
        for i in range(count):
            a = (i + 0.5 * j) / count * TAU
            if math.cos(a) > 0.8:
                continue
            side = math.sin(a) ** 2
            at = np.array([math.sin(a) * 0.060, 1.374 + lift, -0.014 + math.cos(a) * 0.054])
            for lst, m in ((fs, pt.field), (rs, join(pt.rim, pt.line))):
                q = put(m, out(a, lerp(0.62, 1.16, side)), at)
                sh = 0.65 * side
                q.w[:] = 0
                q.w[:, bone('chest')] = 1 - sh
                q.w[:, bone('shoulderL' if math.sin(a) > 0 else 'shoulderR')] = sh
                lst.append(q)
        f.add(f'mantle{j}', join(*fs), plate if j == 0 else skin.plain('shang vermillion', 0xB52C1C, 0.3, coat=0.6))
        f.add(f'mantle rim{j}', join(*rs), gold)
    u = np.linspace(0, TAU, 49)[:-1]
    f.add('choker', join(tube(np.stack([np.sin(u) * 0.046, np.full(48, 1.386), -0.014 + np.cos(u) * 0.043], 1), 0.0052, 8, closed=True), tube(np.stack([np.sin(u) * 0.040, np.full(48, 1.402), -0.013 + np.cos(u) * 0.038], 1), 0.0030, 6, closed=True)), gold, bone='neck')
    f.add('choker gem', ball(0.0085, (0, 1.383, 0.033), 12, (1, 1.3, 0.8)), ruby, bone='neck')

    for s, sg in (('L', 1), ('R', -1)):
        a, b, w = rig.head(f'upper{s}'), rig.head(f'fore{s}'), rig.head(f'hand{s}')
        d = unit(b - a)
        n = unit(np.array([sg * 1.0, 0.9, 0.0]) - d * (d @ np.array([sg * 1.0, 0.9, 0.0])))
        r = np.stack([np.cross(-d, n), -d, n], 1)
        fs, rs = [], []
        for i, (at, long, wide, lean) in enumerate(((0.075, 0.135, 0.118, 0.34), (0.040, 0.120, 0.110, 0.36), (0.006, 0.100, 0.098, 0.38))):
            pt = Petal(long, wide, LEAF, curl=0.16, bow=0.10, cup=0.42, rim=0.0044, thick=0.005, inset=0.25)
            for lst, m in ((fs, pt.field), (rs, join(pt.rim, pt.line))):
                lst.append(put(m, r @ turn((1, 0, 0), -lean), a + d * at + n * (0.046 - 0.003 * i)))
        f.add(f'pauldron{s}', join(*fs), plate, bone=f'upper{s}')
        f.add(f'pauldron rim{s}', join(*rs), gold, bone=f'upper{s}')
        # 臂釧、護腕
        L = np.linalg.norm(w - b)
        ring = cuff(a, b, [(0.80, 0.041), (0.82, 0.046), (0.92, 0.046), (0.94, 0.041)], 36)
        f.add(f'armlet{s}', ring, gold, bone=f'upper{s}', solid=0.004)
        brace = cuff(b, w, [(0.56, 0.0385), (0.575, 0.0415), (0.70, 0.0375), (0.90, 0.0355), (0.965, 0.0410), (0.985, 0.0395)], 40, up=(0, 0, 1))
        f.add(f'bracer{s}', brace, plate, bone=f'fore{s}', solid=0.004, sub=1)
        e = unit(w - b)
        rims = []
        for q, rr, th in ((0.57, 0.0418, 0.0032), (0.965, 0.0418, 0.0040), (0.70, 0.0385, 0.0018), (0.86, 0.0368, 0.0018)):
            x = unit(np.cross([0, 0, 1], e))
            y = np.cross(e, x)
            rims.append(tube(b + (w - b) * q + np.stack([x * math.cos(v) * rr + y * math.sin(v) * rr for v in u]), th, 7, closed=True))
        f.add(f'bracer rim{s}', join(*rims), gold, bone=f'fore{s}')
        Sleeve(f, s, skin.cloth('shang silk', silk(), rough=0.42, sheen=0.6, through=0.18), inner, drop=0.62, seed=5 if s == 'L' else 6)

    # ── 日冕 ──
    at = np.array([0.0, 1.47, -0.155])
    f.bone('halo', 'chest', at)
    g_, gl, rd = sun_wheel(0.40, 28)
    f.add('halo', put(g_, None, at), gold, bone='halo')
    f.add('halo glow', put(gl, None, at), hot, bone='halo')
    f.add('halo red', put(rd, None, at), skin.plain('shang lacquer', 0xA81E14, 0.2, coat=1.0), bone='halo')
    disc = grid(64, 3, lambda u, v: np.stack([np.sin(u * TAU) * lerp(0.456, 0.60, v) * 0.40, np.cos(u * TAU) * lerp(0.456, 0.60, v) * 0.40, u * 0], -1))
    f.add('halo disc', put(disc, None, at - [0, 0, 0.004]), plate, bone='halo')
    # 日輪裡面一層薄薄的光
    veil = grid(64, 4, lambda u, v: np.stack([np.sin(u * TAU) * v * 0.18, np.cos(u * TAU) * v * 0.18, u * 0], -1))

    def aura(g):
        p = g.attr('rest', 'Vector')
        r = g.vmath('LENGTH', p - (0.0, 0.155 + 0.006, 1.47)) / 0.18
        a = g.math('ARCTAN2', p.z - 1.47, p.x)
        ray = g.noise(g.xyz(g.math('COSINE', a) * 3.0, g.math('SINE', a) * 3.0, g.attr('clock', 'Fac', 'VIEW_LAYER') * 0.2), 2.2, 4)
        return g.add(g.clear(), g.emit((1.0, 0.36, 0.10), g.smooth(r, 1.0, 0.1) * (0.35 + ray * 0.9) * 0.8 * g.attr('glow', 'Fac', 'OBJECT')))

    f.add('halo aura', put(veil, None, at - [0, 0, 0.006]), material('shang aura', aura, 0.2), bone='halo').obj.visible_shadow = False

    # ── 冠、龍角 ──
    hc = rig.head('head') + [0, 0.118, 0.018]
    a = np.linspace(-2.05, 2.05, 48)
    band = np.stack([np.sin(a) * 0.123, 0.034 + 0.018 * np.cos(a), np.cos(a) * 0.122], 1) + hc
    f.add('crown band', join(tube(band, 0.0052, 7, flat=0.7), tube(band + [0, 0.013, -0.002], 0.0026, 6), tube(band - [0, 0.010, -0.001], 0.0022, 6)), gold, bone='head')
    front = hc + [0, 0.052, 0.122]
    crest = [slab(ruyi(0.030), 0.008, 0.002, 0.004).move(turn((1, 0, 0), -0.18), front + [0, 0.012, 0.004])]
    for s in (-1, 1):
        for i, (x, y, k, ro) in enumerate(((0.040, 0.004, 0.022, 0.5), (0.072, -0.010, 0.016, 0.8))):
            crest.append(slab(ruyi(k), 0.006, 0.0015, 0.003).move(turn((0, 1, 0), s * (0.35 + 0.3 * i)) @ turn((0, 0, 1), -s * ro), front + [s * x, y, -0.008 - 0.016 * i]))
    # 一根一根往上的火焰
    for i in range(9):
        q = (i - 4) / 4
        long = 0.074 * (1 - 0.55 * abs(q)) + 0.016
        pt = slab(spline(np.array([(-0.0042, 0), (-0.0066, long * 0.30), (0.0, long), (0.0066, long * 0.30), (0.0042, 0)]), 20), 0.004, 0.0012)
        crest.append(pt.move(turn((0, 1, 0), q * 0.85) @ turn((1, 0, 0), -0.12) @ turn((0, 0, 1), -q * 0.5), hc + [math.sin(q * 0.85) * 0.122, 0.052 + 0.012 * math.cos(q), math.cos(q * 0.85) * 0.121]))
    f.add('crest', join(*crest), gold, bone='head')
    f.add('crest gem', join(ball(0.0095, front + [0, 0.014, 0.010], 16, (1, 1.3, 0.7)), *[ball(0.0040, front + [s * 0.040, 0.004, -0.001], 10) for s in (-1, 1)]), ruby, bone='head')
    horns = [put(antler(s, 0.92), turn((0, 0, 1), -s * 0.10) @ turn((1, 0, 0), -0.10), hc + [s * 0.060, 0.075, 0.030]) for s in (1, -1)]
    f.add('antlers', join(*horns), gold, sub=1, bone='head')
    # 耳邊的流蘇
    for s in (-1, 1):
        o = hc + [s * 0.122, -0.012, 0.030]
        f.add(f'ear {s}', join(put(slab(ruyi(0.014), 0.005, 0.0012, 0.002), turn((0, 1, 0), s * 1.25), o), beads([o - [0, 0.014, 0], o - [0, 0.062, 0]], 0.0032), put(slab(ruyi(0.011), 0.005, 0.0012, 0.002), turn((0, 1, 0), s * 0.9), o - [0, 0.074, 0])), gold, bone='head')
        f.add(f'ear gem {s}', ball(0.0055, o - [0, 0.068, 0], 10), ruby, bone='head')
        q = Strings(f, [o - [0, 0.085, 0] + [i * 0.0022, 0, 0] for i in (-1, 0, 1)], [[0, -1, 0]] * 3, 'head', 0.13, 6, stiff=0.0, fall=1.0, wind=0.12, seed=9)
        f.live.append(q)
        Locks(f, f'tassel{s}', q, skin.hair('shang tassel', 0xB52C1C, 0xC8402A, 0xF0A050, (1.0, 0.4, 0.1), 0.4), 16, 0.0016, 0.004, rings=12, sides=5, flat=1.0, short=0.15)

    # ── 頭髮 ──
    lock = skin.hair('shang hair', (0.80, 0.72, 0.65), (0.88, 0.70, 0.58), (0.88, 0.13, 0.03), (1.0, 0.15, 0.02), 0.85)
    r = np.random.default_rng(2)
    for key in ('Hair1', 'HairBack', 'Hair2'):
        m = f.base.parts[key].copy()
        # 長的地方收短：垂下來的長髮另外做（會飄）
        y = m.p[:, 1]
        keep_long = smooth(0.075, 0.115, np.abs(m.p[:, 0])) * smooth(-0.02, 0.05, m.p[:, 2])
        low = 1.47
        m.p[:, 1] = np.where(y < low, low - (low - y) * lerp(0.20, 0.55, keep_long), y)
        top = f.base.parts['Face'].p[:, 1].max() + 0.03
        parent = np.arange(len(m.p))
        # 每一束自己的深淺
        tone = (np.sin(np.round(m.uv[:, 0] * 37) * 12.9898) * 43758.5453) % 1
        m = Mesh(m.p, m.f, m.uv, m.w)
        f.add(key, m, lock, bone='head', attrs={'along': np.clip((top - m.p[:, 1]) / 0.95, 0, 0.45), 'tone': tone})
    # 頭頂墊一層，髮縫裡才不會看到洞
    crown_top = max(f.base.parts[k].p[:, 1].max() for k in ('Hair1', 'HairBack', 'Hair2') if k in f.base.parts)
    m = ball(1.0, n=24)
    m.p = m.p * [0.100, 0.100, 0.112] + [0, crown_top - 0.1075, hc[2] - 0.016]
    f.add('scalp', m, lock, bone='head', attrs={'along': np.full(len(m.p), 0.05), 'tone': np.full(len(m.p), 0.5)})
    # 從後腦往外長的長髮：披在背後，再像火焰一樣往兩旁捲上去；耳前各留兩綹
    roots, dirs, long, front = [], [], [], []
    for y, rr, wide, n in ((0.040, 0.092, 1.40, 9), (-0.005, 0.098, 1.60, 10), (-0.050, 0.088, 1.30, 7)):
        for x in np.linspace(-wide, wide, n) + math.pi:
            roots.append(hc + [math.sin(x) * rr, y, math.cos(x) * rr * 1.05 - 0.016])
            dirs.append((math.sin(x) * 0.7, -0.25 if y > 0.03 else -0.6, math.cos(x) * 0.8))
            long.append(1.15 + 0.6 * r.random()), front.append(0)
    for sg in (-1, 1):
        for x, z in ((0.106, 0.022), (0.108, 0.036)):
            roots.append(hc + [sg * x, -0.030, z]), dirs.append((sg * 0.6, -1.0, 0.1))
            long.append(0.56 + 0.10 * r.random()), front.append(sg)
    roots, dirs, long = np.array(roots), np.array(dirs), np.array(long)
    bend = r.random(len(roots))

    def flow(i, s):
        d = dirs[i]
        if front[i]:
            return np.stack([front[i] * (0.52 + 0.42 * np.sin(s * 6)), -1.0 + 0.5 * smooth(0.7, 1.0, s), 0.10 * np.cos(s * 5)], -1)
        sg = np.sign(d[0] + 1e-6)
        wide = abs(d[0]) * 1.25
        a = s * (4.6 + bend[i] * 1.4)
        x = d[0] * (1 - s) ** 2 + sg * (0.18 + wide * 0.9) * smooth(0.18, 0.75, s) * (0.75 + 0.45 * np.cos(a))
        y = d[1] * (1 - s) ** 2 - 1.15 * np.sin(np.clip(s * 1.15, 0, 1) * math.pi) ** 0.8 + (0.35 + 0.85 * wide) * smooth(0.55, 1.0, s) + 0.25 * np.sin(a + 1)
        z = d[2] * (1 - s) ** 2 - 0.42 - 0.35 * np.sin(a)
        return np.stack([x, y, z], -1)

    f.hair = Strings(f, roots, dirs, 'head', long, 18, stiff=1.0, fall=0.16, wind=0.30, lag=0.93, seed=3, curve=flow)
    f.live.append(f.hair)
    Locks(f, 'locks', f.hair, lock, 150, 0.0185, 0.036, rings=44, sides=8, flat=0.36, seed=8, short=0.42, wave=0.016, taper=0.62, groups=front)

    # ── 披帛 ──
    ro = [(0.10, 1.335, -0.085), (-0.10, 1.335, -0.085)]
    di = [(0.8, 0.25, -0.9), (-0.8, 0.25, -0.9)]

    def swirl(i, s):
        sg = 1 if i == 0 else -1
        return np.stack([sg * (0.9 * np.cos(s * 5.2) + 0.45), 0.55 * np.cos(s * 6.5 + 0.4) - 0.28, -0.75 + 1.1 * np.sin(s * 5.2)], -1)

    q = Strings(f, ro, di, 'chest', 2.3, 22, stiff=0.9, fall=0.18, wind=0.35, lag=0.94, seed=12, curve=swirl)
    f.live.append(q)
    f.scarf = q
    Veil(f, 'scarf', q, skin.cloth('shang scarf', ribbon_art(), rough=0.4, sheen=0.7, through=0.22), rows=90, cols=6, wide=lambda v: 0.085 * smooth(0, 0.08, v) * (1 - 0.25 * smooth(0.85, 1, v)) + 0.012, normal=(0, 1, 0), thick=0.0015)

    # ── 星河 ──
    f.tail = dict(end=np.array([0.0, -2.2, 0.0]), turn=0.0, bulge=1.0)
    River(f, skin.river('shang river', (0.045, 0.003, 0.006), (0.55, 0.045, 0.02), (1.0, 0.50, 0.16), 1.5), skin.river_veil('shang river veil', (0.75, 0.09, 0.03), (1.0, 0.62, 0.26), 1.5), skin.spark('shang star', (1.0, 0.70, 0.36), 26.0), river_path, r=(0.092, 0.150, 0.11))
    return f


def river_path(f, t, n):
    """從腰到星井：繞著祭壇的中軸轉下去"""
    k = f.size
    a = f.spot('hips')
    down = -unit(f.m[f.rig['hips']][:3, 1])
    e = f.tail
    end = e['end']
    d = np.linalg.norm(a - end)
    p = bezier([a, a + down * d * 0.42, end + np.array([0, 0.42 * d, 0]), end], n)
    s = np.linspace(0, 1, n)
    w = e['turn'] + s * 4.6 + 0.25 * np.sin(t * 0.5)
    r = 0.17 * k * np.sin(np.clip(s * 1.05, 0, 1) * math.pi) * smooth(0.06, 0.42, s) * e['bulge']
    return p + np.stack([np.cos(w) * r, np.zeros(n), np.sin(w) * r], 1)


def settle(f, t, opened=0.0, flare=0.0, spin=0.0):
    """會自己動的零件：裙瓣呼吸、日輪轉、胸口的碎片（`opened` 0～1）"""
    for name, a, j in f.skirt:
        axis = np.array([math.cos(a), 0, -math.sin(a)])
        w = -(flare * (0.55 - 0.12 * j) + 0.045 * math.sin(t * 1.1 + a * 2 + j * 1.3))
        f.r[name] = turn(axis, w)
    f.r['halo'] = turn((0, 0, 1), -t * 0.12 - spin)
    f.r['star'] = np.eye(3) * (0.34 + 0.86 * smooth(0.15, 0.8, opened) * (1 + 0.06 * math.sin(t * 6)))
    for name, at, d, i in f.shards:
        k = float(np.clip(opened * 1.35 - 0.35 * ((i * 7) % 15) / 15, 0, 1))
        k = k * k * (3 - 2 * k)
        m = about(at, turn(unit(np.array([math.sin(i * 2.4), math.cos(i * 1.7), 0.4])), k * (0.9 + 0.5 * math.sin(i)) + k * 0.12 * math.sin(t * 1.3 + i)))
        m[:3, 3] += d * k * (0.055 + 0.03 * ((i * 5) % 7) / 7) + np.array([0, 1, 0]) * k * 0.006 * math.sin(t * 1.5 + i * 2)
        f.r[name] = m
