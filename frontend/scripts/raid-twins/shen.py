"""參——獵戶腰帶的三顆星，冰。黑曜石的身體嵌著銀，額頭是白虎的「王」字；弱點是背後環上的三顆星。"""
import math

import numpy as np

import skin
from figure import Figure, Locks, Strings, Veil, aim, join, lerp, smooth, turn, unit, weld
from kit import TAU, Mesh, Skin, grid, slab, spline, tube
from nodes import material
from shapes import SCALE, Chain, Petal, River, Trunk, ball, crystal, cuff, hoop, horn, nail, out, put, star_plate
from shang import river_path
from tailor import SILVER, Paint, meander, star

SHARP = [(0, 0.80), (0.45, 1.0), (0.74, 0.92), (1, 0.0)]


def belt_art():
    p = Paint(2048, 160, 0x0A1022, ratio=12.8, trim=SILVER)
    p.rect(0, 0, 1, 1, [(0, 0x18233F), (0.5, 0x0C1226), (1, 0x05070F)])
    meander(p, 0, 1, 0.34, 0.34, 48, color=0xC4D2E6, width=0.026)
    for y in (0.14, 0.86):
        p.gold([(0, y), (1, y)], 0.05, curve=False)
    return p


def make():
    f = Figure('shen', 'Sakurada_Fumiriya', arms=0.85, hands=1.52, head=1.05)
    rig = f.rig
    bone = lambda n: rig[n]
    silver = skin.silver(0.10)
    dark = skin.obsidian('shen obsidian', size=0.13, cracks=0.42, power=0.55)
    face = skin.obsidian('shen face', size=0.15, cracks=0.30, base=(0.020, 0.024, 0.055), power=0.34)
    plate = skin.obsidian('shen plate', size=0.18, cracks=0.40, base=(0.008, 0.010, 0.024), power=0.6)
    suit = skin.plain('shen suit', 0x141A2E, 0.45, sheen=0.5)
    eye = material('shen eye', lambda g: g.surface(color=(0.002, 0.006, 0.03), rough=0.2, glow=(0.1, 0.35, 1.0), power=0.25))
    ice = skin.gem('shen ice', (0.06, 0.34, 1.0), 1.6)
    lit = skin.spark('shen lit', (0.16, 0.52, 1.0), 3.6)

    # ── 頭、脖子、手 ──
    f.head(face, eye, (0.74, 0.82, 0.96), (0.22, 0.62, 1.0))
    f.look['Angry'] = 0.55
    body = f.base.parts['Body']
    neck = weld(body.pick(((body.p[:, 1] > 1.345) & (np.abs(body.p[:, 0]) < 0.09))[body.f].all(1)))[0]
    f.add('neck', neck, face, sub=1)
    # 臉頰的虎紋、額頭的「王」：貼著臉的銀藍色細條
    head = Skin(f.base.parts['Face'])
    marks = []

    def mark(points, wide):
        q = spline(np.asarray(points, float), 18)
        loc, nor, _, _ = head.nearest(q)
        t = np.linspace(0, 1, 18)
        w = wide * np.sin(np.clip(t * 0.94 + 0.06, 0, 1) ** 0.6 * math.pi) ** 0.8 + 0.0002
        marks.append(tube(loc + nor * 0.0006, w, 6, flat=0.42, up=nor[0]))

    hx, hy, hz = rig.head('head')
    for s in (-1, 1):
        for y0, y1, x1, w in ((0.052, 0.040, 0.050, 0.0030), (0.034, 0.018, 0.044, 0.0026), (0.017, -0.002, 0.036, 0.0021)):
            mark([(s * 0.098, hy + y0 + 0.006, 0.030), (s * 0.080, hy + (y0 + y1) / 2 + 0.002, 0.075), (s * x1, hy + y1, 0.105)], w)
    f.add('marks', join(*marks), lit, bone='head')
    for s in 'LR':
        hand = f.skin([f'hand{s}', *[f'{g}{s}' for g in ('thumb', 'index', 'mid', 'ring', 'little')]], 0.42)
        f.add(f'hand{s}', hand, dark, sub=2)
        w, d, n = rig.head(f'hand{s}'), f.point[s], -f.palm[s]
        side = np.cross(-d, n)
        for g in ('thumb', 'index', 'mid', 'ring', 'little'):
            i, a, b = bone(f'{g}{s}2'), rig.head(f'{g}{s}1'), rig.head(f'{g}{s}2')
            own = hand.w[:, i] > 0.75
            e = unit(b - a)
            tip = b + e * ((hand.p[own] - b) @ e).max()
            m = nail(tip, e, n, 0.052 if g != 'thumb' else 0.044, 0.0105)
            f.add(f'claw {g}{s}', m, silver, bone=f'{g}{s}2')
            # 指節的甲片
            nn = unit(n - e * (n @ e))
            r = np.stack([np.cross(-e, nn), -e, nn], 1)
            for at, bn, k in ((a, f'{g}{s}1', 1.0), (b, f'{g}{s}2', 0.85)):
                f.add(f'knuckle {g}{s}{k}', put(Petal(0.030 * k, 0.021 * k, SHARP, cup=0.35, rim=0.0014, thick=0.003, sharp=True, n=4, m=5).field, r, at - e * 0.004 + nn * 0.0125), silver, bone=bn)
        pt = Petal(0.072, 0.066, SHARP, cup=0.30, rim=0.0026, thick=0.004, inset=0.3, sharp=True, n=6, m=8)
        r = np.stack([side, -d, n], 1)
        f.add(f'back {s}', put(pt.field, r, w - d * 0.004 + n * 0.024), plate, bone=f'hand{s}')
        f.add(f'back rim{s}', put(join(pt.rim, pt.line), r, w - d * 0.004 + n * 0.024), silver, bone=f'hand{s}')
        f.add(f'back gem{s}', put(crystal(0.0085, 0.015, sides=6), r @ turn((1, 0, 0), math.pi / 2), w + d * 0.024 + n * 0.028), ice, bone=f'hand{s}', smooth_=False)

    # ── 裡衣 ──
    k = [i for i, n in enumerate(rig.names) if n.startswith(('spine', 'chest', 'shoulder', 'upper', 'fore', 'hips', 'neck'))]
    m = weld(body.pick(((body.w[:, k].sum(1) > 0.5) & (body.p[:, 1] > 0.97) & (body.p[:, 1] < 1.392))[body.f].all(1)))[0]
    m.normals()
    m.p = m.p + m.n * 0.010
    f.add('suit', m, suit, sub=1)

    # ── 胸甲：一層一層的甲葉，下緣往中間尖 ──
    t = Trunk(f, lo=0.985, hi=1.375, centre=lambda y: (0.0, 0.006))
    dip = lambda u, k: k * np.maximum(np.cos((u - 0.5) * TAU), 0) ** 3 - k * 0.35 * np.maximum(-np.cos((u - 0.5) * TAU), 0) ** 3
    for i, (y0, y1, lift, d) in enumerate(((1.135, 1.045, 0.016, 0.018), (1.185, 1.095, 0.020, 0.022), (1.235, 1.145, 0.024, 0.028), (1.365, 1.200, 0.028, 0.040))):
        m = t.sheet(y0, lambda u: y1 - dip(u, d), lambda u, v: lift + 0.010 * v**3, 72, 8)
        f.add(f'lame{i}', t.hang(rig, m), plate, sub=1, solid=0.005)
        u = np.linspace(0, 1, 97)[:-1]
        f.add(f'lame rim{i}', t.hang(rig, tube(t.on(u, y1 - dip(u, d), lift + 0.0115), 0.0036, 7, closed=True)), silver)
    # 領口：從胸甲的上緣收到脖子
    top = t.on(np.linspace(0, 1, 73), 1.362, 0.0285)
    a = (np.linspace(0, 1, 73) - 0.5) * TAU
    nk = np.stack([np.sin(a) * 0.050, 1.408 + 0.008 * np.cos(a), -0.004 + np.cos(a) * 0.048], 1)
    yoke = grid(72, 7, lambda u, v: lerp(nk[None], top[None], np.linspace(0, 1, 8)[:, None, None]) + np.array([0, 1.0, 0]) * (0.012 * np.sin(np.linspace(0, 1, 8) * math.pi))[:, None, None])
    f.add('yoke', yoke, plate, bone='chest', sub=1, solid=0.004)
    f.add('yoke rim', join(tube(nk[:-1], 0.0036, 7, closed=True), tube(top[:-1] + [0, 0.002, 0], 0.0034, 7, closed=True)), silver, bone='chest')
    # 胸口：兩道往上揚的銀翼、中間一顆冰
    for s in (-1, 1):
        for a0, a1, w in ((1.232, 1.345, 0.0042), (1.250, 1.352, 0.0028), (1.214, 1.330, 0.0028)):
            q = [(0.5 + s * 0.140, a0 + 0.030), (0.5 + s * 0.165, a0 + 0.042), (0.5 + s * 0.190, a0 + 0.062), (0.5 + s * 0.215, a1)]
            q = spline(np.column_stack([np.array(q), np.zeros(4)]), 36)
            r = w * np.sin(np.linspace(0.15, 1, 36) ** 0.7 * math.pi) ** 0.5 + 0.0003
            f.add(f'wing{s}{a0}', t.hang(rig, tube(t.on(q[:, 0], q[:, 1], 0.036), r, 7)), silver)
    # 參宿的星圖：四角四顆大星、中間斜斜的三顆，底下一串小星是「伐」（那把劍就是從這裡拔出來的）
    chart = {'a': (0.402, 1.322), 'b': (0.592, 1.306), 'c': (0.440, 1.218), 'd': (0.5, 1.232), 'e': (0.560, 1.246), 'f': (0.424, 1.138), 'g': (0.590, 1.120)}
    face_on = lambda u: turn((0, 1, 0), (u - 0.5) * TAU * 0.8)
    for k, (u_, y_) in chart.items():
        big = {'a': 1.15, 'g': 1.15, 'd': 1.25}.get(k, 0.92)
        o = t.on(u_, y_, 0.040)
        f.add(f'chart frame {k}', put(star_plate(0.026 * big, 8, 0.44, 0.007), face_on(u_), o), silver, bone='chest')
        f.add(f'chart star {k}', put(ball(0.0088 * big, n=14), None, o + face_on(u_) @ np.array([0, 0, 0.002])), lit, bone='chest')
    links = []
    for p_, q_ in ('ab', 'ac', 'be', 'cd', 'de', 'cf', 'eg', 'fg'):
        a_, b_ = np.array(chart[p_]), np.array(chart[q_])
        v = np.linspace(0, 1, 16)[:, None]
        w = a_ + (b_ - a_) * v
        links.append(tube(t.on(w[:, 0], w[:, 1], 0.0365), 0.0014, 5))
    f.add('chart line', t.hang(rig, join(*links)), lit)
    f.sword = t.on(0.507, 1.180, 0.045)
    f.add('chart sword', join(*[ball(r_, t.on(u_, y_, 0.0385), 10) for u_, y_, r_ in ((0.503, 1.203, 0.0040), (0.507, 1.184, 0.0056), (0.511, 1.163, 0.0036))]), lit, bone='chest')
    # 護頸：往上翹的一圈甲片
    fs, rs = [], []
    pt = Petal(0.105, 0.072, SHARP, curl=0.20, cup=0.10, rim=0.0034, thick=0.005, inset=0.28, sharp=True)
    for i in range(12):
        a = (i + 0.5) / 12 * TAU
        if math.cos(a) > 0.55:
            continue
        at = np.array([math.sin(a) * 0.070, 1.362, -0.004 + math.cos(a) * 0.066])
        r = turn((0, 1, 0), a) @ turn((1, 0, 0), math.pi - 0.55)
        for lst, m in ((fs, pt.field), (rs, join(pt.rim, pt.line))):
            lst.append(put(m.copy().flip() if False else m, r, at))
    f.add('gorget', join(*fs), plate, bone='chest')
    f.add('gorget rim', join(*rs), silver, bone='chest')

    # ── 腰帶三星 ──
    belt = t.sheet(1.085, 1.012, lambda u, v: 0.030 + 0.004 * np.sin(v * math.pi), 72, 6)
    f.add('belt', t.hang(rig, belt), skin.cloth('shen belt', belt_art(), glow=(0.2, 0.55, 1.0)), uv=True, solid=0.005)
    u = np.linspace(0, 1, 65)[:-1]
    for y, r in ((1.088, 0.0048), (1.009, 0.0052)):
        f.add(f'belt rim{y}', t.hang(rig, tube(t.on(u, y, 0.034), r, 7, closed=True)), silver)
    for i in (-1, 0, 1):
        q = t.on(0.5 + i * 0.075, 1.048 + i * 0.010, 0.040)
        r = turn((0, 1, 0), i * 0.075 * TAU)
        f.add(f'belt star{i}', put(star_plate(0.032, 8, 0.44, 0.008), r, q), silver, bone='spine')
        f.add(f'belt gem{i}', put(ball(0.0125, n=16), r, q + r @ np.array([0, 0, 0.003])), lit, bone='spine')

    # ── 甲裙 ──
    f.skirt = []
    for j, (count, long, wide, lean, y, r) in enumerate(((8, 0.25, 0.150, 0.66, 1.018, 0.118), (10, 0.40, 0.150, 0.44, 1.004, 0.112), (12, 0.57, 0.160, 0.28, 0.990, 0.104))):
        pt = Petal(long, wide, SHARP, curl=0.24 + 0.05 * j, bow=0.03, cup=0.08, ridge=0.06, rim=0.0052, thick=0.006, inset=0.26, sharp=True, n=8, m=14)
        fields, rims, veins = [], [], []
        for i in range(count):
            a = (i + 0.5 * (j % 2)) / count * TAU
            at = np.array([math.sin(a) * r, y, 0.008 + math.cos(a) * r * 0.92])
            name = f'skirt{j}_{i}'
            f.bone(name, 'hips', at)
            f.skirt.append((name, a, j))
            # 中間一道會發光的縫
            tt = np.linspace(0.16, 0.86, 16)
            mid = tube(pt.at(np.zeros(16), tt, 0.0012), 0.0030 * np.sin(np.linspace(0.05, 1, 16) ** 0.8 * math.pi) + 0.0004, 5, flat=0.6, up=(0, 0, 1))
            for lst, m in ((fields, pt.field), (rims, join(pt.rim, pt.line)), (veins, mid)):
                lst.append(put(m, out(a, lean), at).bind(bone(name)))
        f.add(f'skirt{j}', join(*fields), plate)
        f.add(f'skirt rim{j}', join(*rims), silver)
        f.add(f'skirt vein{j}', join(*veins), lit)

    # ── 肩甲、護手 ──
    for s, sg in (('L', 1), ('R', -1)):
        a, b, w = rig.head(f'upper{s}'), rig.head(f'fore{s}'), rig.head(f'hand{s}')
        d = unit(b - a)
        n = unit(np.array([sg * 0.9, 1.0, 0.0]) - d * (d @ np.array([sg * 0.9, 1.0, 0.0])))
        r = np.stack([np.cross(-d, n), -d, n], 1)
        fs, rs, vs = [], [], []
        for i, (at, long, wide, lean, up) in enumerate(((0.085, 0.150, 0.160, 0.42, 0.036), (0.040, 0.150, 0.178, 0.52, 0.044), (-0.010, 0.150, 0.186, 0.66, 0.050), (-0.052, 0.120, 0.150, 0.86, 0.056))):
            pt = Petal(long, wide, SCALE, curl=0.30, bow=0.10, cup=0.34, ridge=0.05, rim=0.0048, thick=0.007, inset=0.24, n=10, m=12)
            q = r @ turn((1, 0, 0), -lean)
            for lst, m in ((fs, pt.field), (rs, join(pt.rim, pt.line))):
                lst.append(put(m, q, a + d * at + n * up))
        # 三根往外翹的牙
        for i, z in enumerate((-0.050, 0.0, 0.050)):
            o = a + d * 0.020 + n * 0.092 + np.array([0, 0, z])
            tip = o + n * (0.105 - 0.03 * abs(i - 1)) + d * 0.075
            vs.append(horn([o, o * 0.6 + tip * 0.4 + n * 0.020, tip * 0.8 + o * 0.2 + n * 0.012, tip], 0.0155, 4, 0.12, 26, 9))
        f.add(f'pauldron{s}', join(*fs), plate, bone=f'upper{s}')
        f.add(f'pauldron rim{s}', join(*rs), silver, bone=f'upper{s}')
        f.add(f'fang{s}', join(*vs), silver, bone=f'upper{s}')
        f.add(f'armlet{s}', cuff(a, b, [(0.66, 0.047), (0.68, 0.052), (0.90, 0.050), (0.92, 0.045)], 36), plate, bone=f'upper{s}', solid=0.005)
        f.add(f'armlet2{s}', cuff(a, b, [(0.28, 0.056), (0.30, 0.060), (0.50, 0.056), (0.66, 0.052)], 36), plate, bone=f'upper{s}', solid=0.005)
        x = unit(np.cross([0, 0, 1], d))
        y = np.cross(d, x)
        v = np.linspace(0, TAU, 49)[:-1]
        f.add(f'armlet rim{s}', join(*[tube(a + (b - a) * q + np.stack([x * math.cos(i) * rr + y * math.sin(i) * rr for i in v]), th, 7, closed=True) for q, rr, th in ((0.295, 0.0612, 0.0034), (0.50, 0.0575, 0.0022), (0.675, 0.0532, 0.0034), (0.905, 0.0512, 0.0034))]), silver, bone=f'upper{s}')
        e = unit(w - b)
        f.add(f'gauntlet{s}', cuff(b, w, [(0.02, 0.050), (0.05, 0.062), (0.22, 0.060), (0.60, 0.049), (0.86, 0.045), (0.96, 0.054), (1.02, 0.058)], 44), plate, bone=f'fore{s}', solid=0.006, sub=1)
        x = unit(np.cross([0, 0, 1], e))
        y = np.cross(e, x)
        v = np.linspace(0, TAU, 49)[:-1]
        loop = lambda q, rr, th: tube(b + (w - b) * q + np.stack([x * math.cos(i) * rr + y * math.sin(i) * rr for i in v]), th, 7, closed=True)
        f.add(f'gauntlet rim{s}', join(loop(0.05, 0.063, 0.0046), loop(0.225, 0.061, 0.0026), loop(0.86, 0.0465, 0.0026), loop(1.02, 0.0595, 0.0050)), silver, bone=f'fore{s}')
        f.add(f'gauntlet lit{s}', join(loop(0.14, 0.0632, 0.0022), loop(0.92, 0.0515, 0.0020)), lit, bone=f'fore{s}')
        # 前臂外側三片刃，像虎的條紋
        o = unit(np.array([sg * 0.7, 0.8, 0.0]) - e * (e @ np.array([sg * 0.7, 0.8, 0.0])))
        r = np.stack([np.cross(e, o), e, o], 1)
        fs, rs = [], []
        for i, (at, long, wide) in enumerate(((0.92, 0.150, 0.078), (0.70, 0.150, 0.088), (0.46, 0.170, 0.096))):
            pt = Petal(long, wide, SHARP, curl=0.36, cup=0.30, ridge=0.10, rim=0.0038, thick=0.005, sharp=True, n=6, m=10)
            q = r @ turn((1, 0, 0), -0.20 - 0.05 * i)
            fs.append(put(pt.field, q, b + (w - b) * at + o * 0.046)), rs.append(put(pt.rim, q, b + (w - b) * at + o * 0.046))
        f.add(f'blades{s}', join(*fs), plate, bone=f'fore{s}')
        f.add(f'blades rim{s}', join(*rs), silver, bone=f'fore{s}')

    # ── 斷掉的鎖鏈（天帝把祂們鎖在天的兩頭） ──
    a, b = rig.head('foreR'), rig.head('handR')
    q = Strings(f, [a + (b - a) * 1.0 + [0, -0.055, 0.0]], [[0, -1, 0]], 'foreR', 0.62, 14, stiff=0.0, fall=1.0, wind=0.10, lag=0.88, seed=21)
    f.live.append(q)
    Chain(f, 'chain', q, silver)

    # ── 三星環：兩道月牙、一圈刻度，上半圈三顆大星 ──
    at = np.array([0.0, 1.50, -0.165])
    f.bone('halo', 'chest', at)
    deg = math.radians
    ring = [hoop(0.375, 0.0145, 110, 8, 0.6, arc=(deg(-128), deg(128)), taper=0.75), hoop(0.425, 0.0085, 110, 8, 0.6, arc=(deg(-104), deg(60)), taper=0.9), hoop(0.330, 0.0060, 96, 7, arc=(deg(-150), deg(150)), taper=0.6), hoop(0.255, 0.0045, 96, 6)]
    for i in range(41):
        x = deg(-120 + i * 6)
        big = i % 5 == 0
        ring.append(slab(np.array([(-0.0028, -0.014), (0.0028, -0.014), (0.0042, 0.014), (-0.0042, 0.014)]) * (1.5 if big else 1.0), 0.006, 0.0014).move(turn((0, 0, 1), -x), np.array([math.sin(x), math.cos(x), 0]) * 0.352))
    # 往外放射的劍
    for i, x in enumerate((-118, -92, -66, -19, 19, 66, 92, 118)):
        long = (0.13, 0.17, 0.15, 0.13, 0.13, 0.15, 0.17, 0.13)[i]
        x = deg(x)
        ring.append(slab(np.array([(-0.010, 0), (-0.016, long * 0.22), (0, long), (0.016, long * 0.22), (0.010, 0)]), 0.010, 0.003, 0.004).move(turn((0, 0, 1), -x), np.array([math.sin(x), math.cos(x), 0]) * 0.385))
    f.add('halo', put(join(*ring), None, at), silver, bone='halo')
    f.add('halo lit', put(hoop(0.3525, 0.0022, 110, 6, arc=(deg(-122), deg(122)), taper=0.5, centre=(0, 0, 0.010)), None, at), lit, bone='halo')
    f.stars = []
    for i, x in enumerate((-42, 0, 42)):
        x = deg(x)
        q = at + np.array([math.sin(x) * 0.375, math.cos(x) * 0.375, 0.012])
        name = f'star{i}'
        f.bone(name, 'halo', q)
        f.stars.append(name)
        k = 1.22 if i == 1 else 1.0
        f.add(f'star frame{i}', put(star_plate(0.072 * k, 8, 0.42, 0.012), None, q), silver, bone=name)
        f.add(f'star gem{i}', put(ball(0.0265 * k, n=22), None, q + [0, 0, 0.003]), skin.spark('shen star gem', (0.20, 0.56, 1.0), 5.5), bone=name)
    disc = grid(64, 4, lambda u, v: np.stack([np.sin(u * TAU) * v * 0.25, np.cos(u * TAU) * v * 0.25, u * 0], -1))

    def aura(g):
        p = g.attr('rest', 'Vector')
        r = g.vmath('LENGTH', p - (0.0, 0.171, 1.50)) / 0.25
        n = g.noise(p, 9.0, 5, 0.6, 0.6)
        return g.add(g.clear(), g.emit((0.10, 0.38, 1.0), g.smooth(r, 1.0, 0.1) * g.smooth(n, 0.35, 0.8) * 1.2 * g.attr('glow', 'Fac', 'OBJECT')))

    f.add('halo aura', put(disc, None, at - [0, 0, 0.006]), material('shen aura', aura, 0.2), bone='halo').obj.visible_shadow = False

    # ── 盔、角 ──
    hc = rig.head('head') + [0, 0.112, 0.012]
    a = np.linspace(-1.75, 1.75, 40)
    band = np.stack([np.sin(a) * 0.112, 0.012 + 0.010 * np.cos(a), np.cos(a) * 0.121], 1) + hc
    f.add('brow', join(tube(band, 0.0060, 7, flat=0.7), tube(band + [0, 0.013, -0.002], 0.0026, 6)), silver, bone='head')
    front = hc + [0, 0.026, 0.121]
    pt = slab(np.array([(-0.030, 0.034), (0.030, 0.034), (0.036, 0.004), (0.0, -0.046), (-0.036, 0.004)]), 0.010, 0.003, 0.004)
    lean = turn((1, 0, 0), -0.20)
    f.add('brow plate', put(pt, lean, front + [0, 0.010, 0.0]), plate, bone='head')
    edge = np.array([(-0.030, 0.034, 0.004), (0.030, 0.034, 0.004), (0.036, 0.004, 0.004), (0.0, -0.046, 0.004), (-0.036, 0.004, 0.004)])
    f.add('brow rim', put(tube(edge, 0.0022, 6, closed=True, up=(0, 0, 1)), lean, front + [0, 0.010, 0.0]), silver, bone='head')
    # 「王」
    bar = lambda x, y, w, h: slab(np.array([(-w, -h * 0.6), (w, -h), (w, h), (-w, h * 0.6)]), 0.003, 0.0006).move(None, [x, y, 0.0085])
    king = join(bar(0, 0.021, 0.018, 0.0024), bar(0, 0.004, 0.015, 0.0022), bar(0, -0.014, 0.019, 0.0026), slab(np.array([(-0.0022, -0.014), (0.0022, -0.014), (0.0022, 0.021), (-0.0022, 0.021)]), 0.003, 0.0006).move(None, [0, 0, 0.0085]))
    f.add('king', put(king, lean, front + [0, 0.010, 0.001]), lit, bone='head')
    horns, rings_ = [], []
    for s in (1, -1):
        q = np.array([(0.082, 0.020, 0.010), (0.128, 0.052, -0.020), (0.182, 0.112, -0.046), (0.205, 0.196, -0.040), (0.180, 0.276, 0.004), (0.128, 0.330, 0.058)]) * [s, 1, 1] + hc
        horns.append(horn(q, 0.030, 13, 0.14, 90, 14, 0.82))
        c = spline(q, 90)
        for i, rr in ((9, 0.0300), (12, 0.0290), (40, 0.0200)):
            d = unit(c[i + 1] - c[i - 1])
            u_, v_ = unit(np.cross(d, [0.1, 0.2, 1.0])), None
            v_ = np.cross(d, u_)
            aa = np.linspace(0, TAU, 25)[:-1]
            rings_.append(tube(c[i] + np.stack([u_ * math.cos(x) * rr + v_ * math.sin(x) * rr * 0.86 for x in aa]), 0.0040, 7, closed=True))
        # 耳朵一樣的小甲片
        for k, (dx, dy, dz, ln) in enumerate(((0.108, 0.004, -0.010, 0.085), (0.112, -0.026, -0.006, 0.060))):
            pp = Petal(ln, 0.030, SHARP, curl=0.25, cup=0.2, rim=0.002, thick=0.004, sharp=True, n=4, m=8)
            r = turn((0, 1, 0), s * 1.35) @ turn((1, 0, 0), math.pi - 0.75 - 0.35 * k) @ turn((0, 1, 0), math.pi)
            rings_.append(put(pp.field, r, hc + [s * dx, dy, dz]))
    f.add('horns', join(*horns), plate, bone='head')
    f.add('horn rings', join(*rings_), silver, bone='head')

    # ── 頭髮 ──
    lock = skin.hair('shen hair', (0.010, 0.013, 0.034), (0.020, 0.034, 0.10), (0.10, 0.34, 0.85), (0.10, 0.42, 1.0), 0.9, 0.26)
    for key in ('Hair1', 'Hair2', 'HairBack'):
        m = f.base.parts[key].copy()
        top = f.base.parts['Face'].p[:, 1].max() + 0.03
        tone = (np.sin(np.round(m.uv[:, 0] * 37) * 12.9898) * 43758.5453) % 1
        f.add(key, Mesh(m.p, m.f, m.uv, m.w), lock, bone='head', attrs={'along': np.clip((top - m.p[:, 1]) / 0.60, 0, 0.55), 'tone': tone})
    r = np.random.default_rng(5)
    roots, dirs, long = [], [], []
    for y, rr, wide, n in ((0.055, 0.078, 1.15, 7), (0.010, 0.092, 1.35, 8), (-0.045, 0.080, 1.05, 6)):
        for x in np.linspace(-wide, wide, n) + math.pi:
            roots.append(hc + [math.sin(x) * rr, y, math.cos(x) * rr * 1.05 - 0.016])
            dirs.append((math.sin(x) * 0.8, 0.45 if y > 0.03 else 0.0, math.cos(x)))
            long.append(0.62 + 0.45 * r.random())
    dirs, long = np.array(dirs), np.array(long)

    def mane(i, s):
        d = dirs[i]
        sg = np.sign(d[0] + 1e-6)
        return np.stack([d[0] * (1 - s) + sg * 0.55 * abs(d[0]) * s + 0.25 * np.sin(s * 6 + i), d[1] * (1 - s) - 0.75 * np.sin(s * math.pi * 0.8) + 0.25 * smooth(0.6, 1, s), d[2] - 0.35 * s], -1)

    f.hair = Strings(f, roots, dirs, 'head', long, 14, stiff=1.0, fall=0.20, wind=0.34, lag=0.92, seed=7, curve=mane)
    f.live.append(f.hair)
    Locks(f, 'locks', f.hair, lock, 110, 0.0185, 0.030, rings=34, sides=8, flat=0.40, seed=4, short=0.45, wave=0.010, taper=0.6)

    # ── 星空披風 ──
    n = 11
    x = np.linspace(-1, 1, n)
    ro = np.stack([x * 0.150, 1.375 - 0.028 * x**2, -0.070 - 0.022 * (1 - x**2)], 1)
    di = np.stack([x * 0.55, np.full(n, -0.55), np.full(n, -0.8)], 1)

    def fall(i, s):
        q = x[i]
        fold = 0.22 * np.sin(i * 2.4)
        return np.stack([q * (0.62 + 0.25 * s) + fold * 0.4 * s, -1.0 + 0.30 * smooth(0.5, 1, s), -0.62 * (1 - s) ** 1.5 - 0.22 - 0.30 * smooth(0.45, 1, s) + fold * s], -1)

    f.cape = Strings(f, ro, di, 'chest', 1.42, 18, stiff=1.0, fall=0.45, wind=0.26, lag=0.93, seed=31, curve=fall)
    f.live.append(f.cape)
    Veil(f, 'cape', f.cape, skin.night('shen night'), rows=64, cols=50, ruffle=0.006)

    # ── 星河 ──
    f.tail = dict(end=np.array([0.0, -2.2, 0.0]), turn=math.pi, bulge=1.0)
    River(f, skin.river('shen river', (0.003, 0.006, 0.040), (0.02, 0.13, 0.60), (0.40, 0.80, 1.0), 1.4), skin.river_veil('shen river veil', (0.03, 0.17, 0.80), (0.42, 0.82, 1.0), 1.4), skin.spark('shen star', (0.55, 0.82, 1.0), 26.0), river_path, r=(0.080, 0.150, 0.11), seed=11)
    return f


def settle(f, t, opened=0.0, flare=0.0, spin=0.0):
    """會自己動的零件：甲裙、三星環、三顆星（`opened` 時往外浮、轉得更快）"""
    for name, a, j in f.skirt:
        axis = np.array([math.cos(a), 0, -math.sin(a)])
        f.r[name] = turn(axis, -(flare * (0.55 - 0.12 * j) + 0.035 * math.sin(t * 1.0 + a * 2 + j * 1.3)))
    f.r['halo'] = turn((0, 0, 1), 0.10 * math.sin(t * 0.4) + spin)
    for i, name in enumerate(f.stars):
        c = f.rig.head(name)
        d = unit(c - f.rig.head('halo'))
        m = np.eye(4)
        r = turn((0, 0, 1), t * 0.35 * (1 if i % 2 else -1)) * (1 + 0.18 * opened)
        r = r * max(1e-3, 1 - f.__dict__.get('gone', 0.0))
        m[:3, :3] = r
        m[:3, 3] = c - r @ c + d * 0.05 * opened + np.array([0, 0, 0.03]) * opened
        f.r[name] = m
