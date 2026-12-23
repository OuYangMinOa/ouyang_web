"""聖詠者：象牙白、金和青綠。金色長髮、背後一輪日光、開襟的長袍配金繡的前襟、垂下來的廣袖、腰後兩條長飄帶，手上是雙翼權杖"""
import math

import numpy as np

from base import Base
from body import face, luma, ramp, recolor
from kit import BONES, TAU, Atlas, Skin, cut, grid, join, lerp, slab, smooth, spline, tube, unit
from tailor import GOLD, Fabric, Paint, along, curl, drape, edge, hang, noise, occlusion, over, posmap, star, sunburst, vine
from wardrobe import ARMS, arm, around, bead, boot, bumpers, capelet, crystal, dress, fold_light, gemstone, hair, hands, lathe, legs, neck, palette, without

IVORY, CREAM, SAND, TEAL, SEA, DEEP, MINT = 0xFFFBF0, 0xF6EAD2, 0xE2CDA4, 0x1C8C88, 0x4FC4B4, 0x0C4A54, 0xBFF5E6
#: 裙子從這裡開始
WAIST = 1.0
_Y = np.array([0.05, 0.2, 0.4, 0.6, 0.78, 0.88, 0.95, 1.0, 1.05])


def _soft(values):
    """高度 → 半徑，轉折的地方抹平"""
    y = np.linspace(0, 1.05, 211)
    v = np.interp(y, _Y, values)
    k = np.exp(-(np.linspace(-2, 2, 17) ** 2))
    v = np.convolve(np.pad(v, 8, 'edge'), k / k.sum(), 'valid')
    return lambda q: np.interp(q, y, v)


SIDE = _soft([0.315, 0.285, 0.245, 0.212, 0.182, 0.16, 0.128, 0.09, 0.08])
FRONT = _soft([0.262, 0.24, 0.207, 0.176, 0.146, 0.13, 0.119, 0.111, 0.11])
BACK = _soft([0.35, 0.31, 0.25, 0.195, 0.15, 0.12, 0.094, 0.07, 0.065])


def gown(u, y, out=0.0):
    """長袍的外型：u 繞一圈（0.5 是正前方），高度 y"""
    a = (u - 0.5) * TAU
    depth = np.where(np.cos(a) > 0, FRONT(y), BACK(y))
    r = 1 / np.sqrt((np.sin(a) / SIDE(y)) ** 2 + (np.cos(a) / depth) ** 2) + out
    return np.stack([np.sin(a) * r, y + 0 * a, 0.012 + np.cos(a) * r], -1)


def hem(u):
    """最外面一層最低到哪：前面到小腿、後面快到地上"""
    return lerp(0.36, 0.1, smooth(0.12, 0.8, np.abs(u - 0.5) * 2))


def longer(rig, meshes):
    """把底模及肩的頭髮拉長：後面到腰、前面兩束到胸口。骨頭跟著一起拉"""
    top = 1.42
    far = {'hair0_': 2.75, 'hair11_': 2.6, 'hair12_': 2.6, 'hair8_': 2.35, 'hair9_': 2.35, 'hair5_': 2.0, 'hair6_': 2.0, 'hair7_': 1.45, 'hair10_': 1.45}
    k_bone = np.ones(BONES)
    for i, n in enumerate(rig.names):
        for key, k in far.items():
            if n.startswith(key):
                k_bone[i] = k

    def pull(p, k):
        down = np.maximum(top - p[:, 1], 0)
        q = p.copy()
        q[:, 1] = np.where(p[:, 1] < top, top - down * k, p[:, 1])
        t = np.maximum(top - q[:, 1], 0) / 0.5
        back = p[:, 2] < 0.02
        q[:, 0] *= 1 + np.where(back, 0.3 * t, 0.12 * t)
        q[:, 2] += np.where(back, -0.05 * t, 0.012 * t)
        return q

    for m in meshes:
        m.p = pull(m.p, m.w @ k_bone)
        m.n = None
        m.normals()
    for s in rig.springs:
        if s['kind'] == 'hair':
            k = np.full(len(s['bones']) + 1, k_bone[s['bones'][0]])
            pts = pull(np.array([rig.heads[i] for i in s['bones']] + [s['tail']]), k)
            for i, q in zip(s['bones'], pts):
                rig.heads[i] = q
            s['tail'] = pts[-1]


def feather(long, wide):
    """一根羽毛的外框：根部窄、尖端往一邊彎"""
    q = np.array([(0, 0), (0.42, 0.18), (0.55, 0.5), (0.42, 0.82), (0.0, 1.0), (-0.3, 0.8), (-0.42, 0.45), (-0.3, 0.14)])
    return spline(np.concatenate([q * [wide, long], np.zeros((8, 1))], 1), 16, closed=True)[:, :2]


def make():
    b, plain = Base('Victoria_Rubin', 1.6, 1.08), Base('HairSample_Female', 1.6, 1.08)
    rig, atlas = b.rig, Atlas()
    bone = rig.__getitem__
    for name, w, h in (('top', 1088, 472), ('robe', 1024, 640), ('Hair1', 320, 704), ('tabard', 256, 608), ('sleeve', 448, 384), ('mantle', 832, 208), ('inner', 640, 224), ('ribbon', 128, 512), ('corset', 512, 112)):
        atlas.room(name, w, h)

    # ── 臉、頭髮、手 ──
    skin, lashes, looks = face(
        b,
        atlas,
        iris=lambda c, x, y: ramp(np.clip(luma(c) * 1.6, 0, 1), [(0, 0x06403F), (0.3, 0x138F86), (0.6, 0x5FE0C4), (1, 0xF6FFEE)]),
        brow=lambda c, x, y: np.ones_like(c) * [0.72, 0.5, 0.26],
    )
    longer(rig, [b.parts[k] for k in ('Hair1', 'Hair2', 'HairBack')])
    # 旁邊的兩束併成一束，骨頭才不會太多
    for a, c in (('hair8_', 'hair7_'), ('hair9_', 'hair10_')):
        for i in range(4):
            for m in b.parts.values():
                m.w[:, bone(f'{c}{i}')] += m.w[:, bone(f'{a}{i}')]
                m.w[:, bone(f'{a}{i}')] = 0
    locks = hair(
        b,
        atlas,
        {'Hair1': (320, 704), 'Hair2': (128, 256), 'HairBack': (224, 224)},
        [(0, 0x96703F), (0.3, 0xCDA869), (0.6, 0xEDD6A2), (0.85, 0xFCF0D2), (1, 0xFFFCF2)],
        tips=(0.5, [(0, 0xC49A68), (0.4, 0xF0D8AE), (0.75, 0xFFF1DA), (1, 0xFFFEFA)]),
        drop=('Hair3', *(f'hair2_{i}' for i in range(4))),
        glow=0.16,
    )
    for m in locks:
        small = [i for s in rig.springs if s['kind'] == 'hair' and len(s['bones']) < 3 for i in s['bones']]
        m.w[:, bone('head')] += m.w[:, small].sum(1)
        m.w[:, small] = 0
    for s in rig.springs:
        long = np.linalg.norm(np.asarray(s['tail']) - rig.heads[s['bones'][0]]) > 0.35
        s.update(stiff=22 if long else 46, drag=6, gravity=48 if long else 34, wind=6 if long else 3.6)
    scalp = Skin(join(*[m.copy() for m in locks]))
    palm, throat = hands(b, atlas, (208, 208)), neck(b, atlas, (160, 128), 1.25)

    # ── 純色的零件 ──
    use = palette(
        atlas,
        'metal',
        (64, 256),
        {'gold': (GOLD, 1), 'pale': (0xF7DFA0, 1), 'ivory': (IVORY, 0.05), 'teal': (TEAL, 0.1), 'deep': (DEEP, 0.1), 'light': (0xFFF3C4, 0.4, 0.75)},
    )
    gold = lambda m, line=0.5: use(m, 'gold', line)
    stone = gemstone(atlas, 'gem', 0x0E6A66, 0x35CDB6, 0xE9FFF6, 0.35)
    stuff = []

    # ── 上衣：象牙白，正面一片青綠色的金繡 ──
    top = dress(b)
    lo, hi = top.uv.min(0), top.uv.max(0)
    top.uv = (top.uv - lo) / (hi - lo)
    W, H = 1088, 472
    light = fold_light(plain.skins['Tops'].crop([int(x * 2048) for x in (*lo, *hi)]).resize((W, H)))
    p = Paint(W, H, IVORY)
    p.rect(0, 0, 1, 1, [(0, 0xFFFDF6), (0.6, IVORY), (1, CREAM)])
    for x0, x1 in ((0.0, 0.258), (0.742, 1.0)):
        w = x1 - x0
        for i in range(4):
            x = x0 + w * (i + 0.5) / 4
            vine(p, [(x - 0.012, 0.44), (x + 0.014, 0.34), (x - 0.01, 0.25), (x + 0.006, 0.16)], 0.005, 7, 0.04)
    cloth = Fabric(p)
    pos, nor, on = posmap(top, W, H)
    body_part = (np.abs((np.arange(W) + 0.5) / W - 0.5) < 0.241)[None] & on
    q = Paint(512, 576, None)
    q.path([(0.27, 0.0), (0.73, 0.0), (0.64, 0.45), (0.59, 1.0), (0.41, 1.0), (0.36, 0.45)], fill=[(0, 0x2FA79C), (0.5, TEAL), (1, DEEP)], curve=False)
    for s in (-1, 1):
        q.gold([(0.5 + s * 0.23, 0.0), (0.5 + s * 0.14, 0.45), (0.5 + s * 0.09, 1.0)], 0.024, curve=False)
        q.line([(0.5 + s * 0.27, 0.0), (0.5 + s * 0.175, 0.45), (0.5 + s * 0.125, 1.0)], GOLD, 0.007, metal=1, curve=False)
        vine(q, [(0.5 + s * 0.17, 0.98), (0.5 + s * 0.27, 0.8), (0.5 + s * 0.24, 0.6), (0.5 + s * 0.36, 0.44)], 0.007, 8, 0.05)
        curl(q, 0.5 + s * 0.055, 0.62, 0.045, math.pi / 2 - s * math.pi / 2, 1.1, s, 0.007)
        curl(q, 0.5 + s * 0.05, 0.8, 0.04, math.pi / 2 - s * math.pi / 2, 1.1, -s, 0.006)
    sunburst(q, 0.5, 0.4, 0.13, 16, 0.32)
    q.dot(0.5, 0.4, 0.036, GOLD, metal=1)
    q.dot(0.5, 0.4, 0.022, MINT, glow=0.6)
    u, v = (pos[..., 0] + 0.15) / 0.3, (1.306 - pos[..., 1]) / 0.33
    over(cloth, q, u, v, where=smooth(0.0, 0.25, nor[..., 2]) * body_part)
    cloth.multiply(light, tint=(0.78, 0.66, 0.56)).into(atlas, 'top')
    # 袖子剪到手肘，下面接廣袖
    field = np.zeros(len(top.p))
    elbow = {}
    for s, sign in (('L', 1), ('R', -1)):
        k = top.w[:, [bone(f'upper{s}'), bone(f'fore{s}'), bone(f'hand{s}')]].sum(1) > 0.3
        project, _ = arm(rig, s)
        elbow[s] = np.linalg.norm(rig.head(f'fore{s}') - rig.head(f'upper{s}'))
        field[k] = np.maximum(field[k], project(top.p[k])[0] - elbow[s] - 0.015)
    field[field == 0] = -1
    top, _ = cut(top, field, 0.0)
    atlas.place(top, 'top')
    body = Skin(join(without(rig, b.parts['Body'], ARMS), without(rig, top, ARMS)))
    whole = Skin(join(b.parts['Body'].copy(), top.copy()))

    # 立領
    high = 1.332
    low = throat.pick(throat.p[:, 1][throat.f].mean(1) < high)
    throat = throat.pick(throat.p[:, 1][throat.f].mean(1) >= high - 0.004)
    stuff.append(use(low.tag(0, 0), 'teal'))
    ring = around(Skin(b.parts['Body'].pick((b.parts['Body'].p[:, 1][b.parts['Body'].f] > 1.28).all(1))), lambda y: (0, -0.012), [high + 0.008, high - 0.012], 0.003, nu=20)
    stuff.append(gold(tube(ring.p[:20] - [0, 0.004, 0], 0.0055, 5, closed=True), 0.3).bind(bone('neck')))

    # ── 白襪、鞋子 ──
    atlas.room('tights', 192, 320)
    p = Paint(192, 320, IVORY)
    p.rect(0, 0, 1, 1, [(0, 0xEBDDC4), (0.5, IVORY), (1, 0xF3E6CE)])
    for i in range(3):
        p.gold([(0, 0.4 + i * 0.022), (1, 0.4 + i * 0.022)], 0.006)
    t = Fabric(p)
    x = (np.arange(192) + 0.5) / 192 * 1.08
    t.multiply(np.broadcast_to(0.74 + 0.36 * np.exp(-(((x - 0.5) / 0.2) ** 2)), (320, 192)), tint=(0.78, 0.68, 0.62)).into(atlas, 'tights')
    for half in legs(b, 0.98):
        atlas.place(half, 'tights')
        stuff.append(half)
    shoes = b.parts['Shoes'].copy()
    atlas.room('shoes', 192, 192)
    atlas.put('shoes', recolor(b.skins['Shoes'].resize((384, 384)), lambda c, x, y: ramp(luma(c), [(0, 0x7A5320), (0.35, 0xC99A4C), (0.65, 0xF6EAD2), (1, 0xFFFFFF)])))
    atlas.place(shoes, 'shoes')
    stuff.append(shoes)

    atlas.room('boot', 384, 224)
    p = Paint(384, 224, IVORY)
    p.rect(0, 0, 1, 1, [(0, 0xFFFDF6), (0.6, 0xF6EAD2), (1, 0xE2CDA4)])
    p.path([(0.39, 0.0), (0.61, 0.0), (0.56, 0.5), (0.6, 1.0), (0.4, 1.0), (0.44, 0.5)], fill=[(0, 0x36B3A6), (1, DEEP)], curve=False)
    for s in (-1, 1):
        p.gold([(0.5 + s * 0.11, 0.0), (0.5 + s * 0.06, 0.5), (0.5 + s * 0.1, 1.0)], 0.018)
        vine(p, [(0.5 + s * 0.12, 0.92), (0.5 + s * 0.24, 0.7), (0.5 + s * 0.16, 0.48), (0.5 + s * 0.27, 0.26)], 0.012, 8, 0.09)
    for i in range(4):
        p.path(star(0.5, 0.24 + i * 0.19, 0.07, 4, 0.36, p.ratio), fill=0xFFE9AE, metal=1, curve=False)
    p.rect(0, 0, 1, 0.12, TEAL)
    for y in (0.03, 0.14, 0.955):
        p.gold([(0, y), (1, y)], 0.045)
    Fabric(p).multiply(0.86 + 0.18 * noise(384, 224, 40, 6), tint=(0.76, 0.62, 0.5)).into(atlas, 'boot')
    peak = lambda u, v: (1 - v) ** 2 * 0.032 * np.exp(-(((u - 0.5) / 0.12) ** 2))
    shaft = boot(b, [0.4, 0.375, 0.335, 0.29, 0.245, 0.2, 0.165, 0.135], lambda u, v: 0.009 + 0.011 * (1 - v) ** 3 + 0.004 * v, nu=18, shape=peak)
    brim = gold(edge(shaft, lambda m: m, 0.005, 5, at=along(shaft, 0, 0, v=0)[:-1], closed=True))
    atlas.place(shaft, 'boot')
    for m in (shaft, brim):
        stuff += [m, m.mirrored(rig)]

    # ── 腰封、金鍊 ──
    p = Paint(512, 112, TEAL)
    p.rect(0, 0, 1, 1, [(0, 0x36B3A6), (0.5, TEAL), (1, DEEP)])
    for i in range(16):
        x = (i + 0.5) / 16
        p.path(star(x, 0.5, 0.26, 4, 0.36, p.ratio), fill=GOLD, metal=1, curve=False)
        p.dot(x + 0.5 / 16, 0.5, 0.05, 0xFFE9AE, metal=1)
    for y in (0.08, 0.92):
        p.gold([(0, y), (1, y)], 0.09)
    Fabric(p).into(atlas, 'corset')
    dip = lambda u, v: (1 - v) * 0.016 * np.cos((u - 0.5) * TAU * 2) - v * 0.02 * np.maximum(np.cos((u - 0.5) * TAU), 0) ** 6
    corset = around(body, lambda y: (0, 0.012), [1.082, 1.06, 1.035, 1.008, 0.982], lambda u, v: 0.007 + 0.004 * v, nu=40, shape=dip, soft=3)
    body.dress(corset, 3)
    for v in (0, 1):
        stuff.append(gold(edge(corset, lambda m: m, 0.0045, 5, at=along(corset, 0, 0, v=v)[:-1], closed=True)))
    atlas.place(corset, 'corset')
    stuff.append(corset)
    front = body.reach((0, 1.02, 0.012), (0, 0, 1)) + 0.012 + 0.014

    def sun(r, rays, hub, thick=0.006, short=0.66):
        """立體的日輪（xy 平面）"""
        out = []
        for k in range(rays):
            a = k * TAU / rays
            long = r * (1 if k % 2 == 0 else short)
            w = 0.62 * TAU / rays * r * 0.42
            m = slab(np.array([(-w * 0.5, r * hub * 0.8), (-w, r * hub * 1.5), (0, long), (w, r * hub * 1.5), (w * 0.5, r * hub * 0.8)]), thick, thick * 0.35)
            c, s = math.cos(a), math.sin(a)
            out.append(m.move(np.array([[c, s, 0], [-s, c, 0], [0, 0, 1.0]])))
        return join(*out)

    stuff.append(gold(sun(0.05, 16, 0.34)).move(offset=(0, 1.012, front)).bind(bone('spine')))
    stuff.append(stone(crystal(0.016, 0.034, 8).move(offset=(0, 1.012, front + 0.008))).bind(bone('spine')))

    # ── 裙子：三層共用同一圈骨頭 ──
    cols, rows = (np.arange(10) + 0.5) / 10, [0.02, 0.26, 0.5, 0.75, 1.0]
    master = lambda u, v: gown(u, WAIST - (WAIST - hem(u)) * v)
    chains = []
    for i, u in enumerate(cols):
        back = abs(u - 0.5) * 2
        chains.append(rig.chain(f'gown{i}_', 'hips', [master(np.array(u), np.array(v)) for v in rows], stiff=lerp(60, 46, back), drag=8.5, gravity=lerp(46, 44, back), wind=lerp(2.6, 4.6, back), radius=0.014, kind='skirt', limit=lerp(42, 50, back)))

    def layer(m, u, y):
        return hang(m, u % 1, np.clip((WAIST - y) / (WAIST - hem(u % 1)), 0, 1), cols, rows, chains, bone('hips'), True)

    # 裡面的百褶長裙
    P = 24

    def pleats(u, v):
        y = lerp(0.99, 0.3, v)
        k = (u * P) % 1
        fold = (np.where(k < 0.72, k / 0.72, (1 - k) / 0.28) - 0.5) * 0.026 * smooth(0, 0.5, v)
        return gown(u, y, -0.018 + fold)

    us = np.unique(np.concatenate([(np.arange(P) + o) / P for o in (0, 0.72)] + [[1.0]]))
    inner = grid(1, 1, pleats, us=us, vs=np.linspace(0, 1, 7))
    layer(inner, inner.uv[:, 0], inner.p[:, 1])
    p = Paint(640, 224, IVORY)
    p.rect(0, 0, 1, 1, [(0, 0xE6D8BE), (0.4, 0xFBF3E2), (1, 0xFFFDF6)])
    for i in range(P):
        p.rect((i + 0.72) / P, 0, 0.28 / P, 1, [(0, 0xBFA57C), (1, 0xD9C49C)])
        p.path(star((i + 0.36) / P, 0.74, 0.045, 4, 0.35, p.ratio), fill=GOLD, metal=1, curve=False)
    p.rect(0, 0.84, 1, 0.09, [(0, SEA), (1, TEAL)])
    p.gold([(0, 0.84), (1, 0.84)], 0.026)
    p.gold([(0, 0.93), (1, 0.93)], 0.026)
    p.gold([(0, 0.985), (1, 0.985)], 0.03)
    Fabric(p).into(atlas, 'inner')
    atlas.place(inner, 'inner')
    stuff.append(inner)

    # 前襟：青綠色的長條，金線繡的日輪和藤
    def front_panel(s, v):
        wide = lerp(0.052, 0.088, v)
        x = (s - 0.5) * 2 * wide
        y = lerp(0.985, 0.235, v) - 0.045 * v * (1 - np.abs(s - 0.5) * 2)
        u = 0.5 + np.arcsin(np.clip(x / FRONT(y) * 0.9, -1, 1)) / TAU
        q = gown(u, y, 0.012 + 0.004 * np.cos(s * TAU * 2) * v)
        q[..., 0] = x
        return q

    tabard = grid(8, 14, front_panel)
    layer(tabard, 0.5 + np.arctan2(tabard.p[:, 0], tabard.p[:, 2] - 0.012) / TAU, tabard.p[:, 1])
    p = Paint(256, 608, TEAL, ratio=0.21)
    p.rect(0, 0, 1, 1, [(0, DEEP), (0.4, 0x167873), (0.8, 0x2FA79C), (1, 0x7FDDC8)])
    for x in (0.06, 0.94):
        p.gold([(x, 0), (x, 1)], 0.011)
    for x in (0.15, 0.85):
        p.line([(x, 0), (x, 0.925)], GOLD, 0.0025, metal=1, curve=False)
    for s in (-1, 1):
        for i in range(4):
            y = 0.12 + i * 0.16
            curl(p, 0.5 + s * 0.17, y, 0.024, math.pi / 2 - s * math.pi / 2, 1.15, s * (1 if i % 2 else -1), 0.0038)
        vine(p, [(0.5 + s * 0.05, 0.62), (0.5 + s * 0.22, 0.52), (0.5 + s * 0.08, 0.36), (0.5 + s * 0.2, 0.22), (0.5 + s * 0.05, 0.08)], 0.003, 14, 0.018)
    p.line([(0.5, 0.04), (0.5, 0.7)], GOLD, 0.0025, metal=1, curve=False)
    for i in range(5):
        p.path(star(0.5, 0.08 + i * 0.12, 0.017, 4, 0.35, p.ratio), fill=0xFFE9AE, metal=1, curve=False)
    sunburst(p, 0.5, 0.8, 0.075, 20, 0.4)
    p.ring(0.5, 0.8, 0.03, GOLD, 0.005, metal=1)
    p.dot(0.5, 0.8, 0.018, MINT, glow=0.7)
    p.gold([(0, 0.93), (1, 0.93)], 0.008)
    p.gold([(0, 0.99), (1, 0.99)], 0.014)
    for i in range(7):
        p.path(star((i + 0.5) / 7, 0.96, 0.01, 4, 0.4, p.ratio), fill=0xFFE9AE, metal=1, curve=False)
    Fabric(p).into(atlas, 'tabard')
    for x in (0.0, 1.0):
        stuff.append(gold(edge(tabard, lambda m: m, 0.0038, 5, at=along(tabard, 0, 0, u=x))))
    stuff.append(gold(edge(tabard, lambda m: m, 0.0045, 5, at=along(tabard, 0, 0, v=1.0))))
    atlas.place(tabard, 'tabard')
    stuff.append(tabard)

    # 外袍：開襟，下緣一整圈金色的藤和青綠色的邊
    turn_u = lambda s: 0.585 + 0.83 * s

    def coat(s, v):
        u = turn_u(s)
        y = lerp(0.997, hem(u % 1), v)
        t = smooth(0.05, 0.75, v)
        curls = 0.03 * (np.exp(-((s / 0.05) ** 2)) + np.exp(-(((1 - s) / 0.05) ** 2))) * t
        return gown(u % 1, y, 0.008 + 0.017 * np.cos(s * TAU * 9) * t + curls)

    robe = grid(72, 11, coat, vs=np.array([0, 0.07, 0.15, 0.25, 0.36, 0.47, 0.58, 0.69, 0.79, 0.88, 0.95, 1.0]))
    layer(robe, turn_u(robe.uv[:, 0]), robe.p[:, 1])
    CW, CH = 1024, 640
    p = Paint(CW, CH, IVORY, ratio=1.75)
    p.rect(0, 0, 1, 1, [(0, 0xF3E7CF), (0.25, IVORY), (0.75, 0xFFFDF6), (1, 0xFFF4DC)])
    p.rect(0, 0.885, 1, 0.075, [(0, 0x36B3A6), (1, DEEP)])
    for i in range(40):
        p.path(star((i + 0.5) / 40, 0.9225, 0.02, 4, 0.36, p.ratio), fill=0xFFE9AE, metal=1, curve=False)
    p.gold([(0, 0.88), (1, 0.88)], 0.014)
    p.gold([(0, 0.965), (1, 0.965)], 0.012)
    p.gold([(0, 0.993), (1, 0.993)], 0.014)
    for i in range(9):
        x = (i + 0.5) / 9
        # 一叢一叢往上長的藤
        for s in (-1, 1):
            vine(p, [(x, 0.86), (x + s * 0.026, 0.77), (x + s * 0.008, 0.67), (x + s * 0.03, 0.57)], 0.0036, 9, 0.034)
            curl(p, x + s * 0.034, 0.82, 0.03, math.pi / 2 - s * math.pi / 2, 1.2, s, 0.0036)
        sunburst(p, x, 0.72 if i % 2 else 0.66, 0.032, 12, 0.35)
        p.line([(x, 0.87), (x, 0.7)], GOLD, 0.003, metal=1, curve=False)
    # 背後正中間的大日輪
    p.ring(0.5, 0.36, 0.118, GOLD, 0.006, metal=1)
    p.ring(0.5, 0.36, 0.106, 0xFFE9AE, 0.0025, metal=1)
    sunburst(p, 0.5, 0.36, 0.1, 24, 0.36)
    p.dot(0.5, 0.36, 0.03, TEAL)
    p.ring(0.5, 0.36, 0.032, GOLD, 0.005, metal=1)
    p.path(star(0.5, 0.36, 0.024, 8, 0.5, p.ratio), fill=MINT, glow=0.6, curve=False)
    for x in (0.012, 0.988):
        p.gold([(x, 0), (x, 1)], 0.014)
    for x in (0.03, 0.97):
        p.rect(x - 0.008, 0, 0.016, 0.88, TEAL)
        p.line([(x + (0.011 if x < 0.5 else -0.011), 0), (x + (0.011 if x < 0.5 else -0.011), 0.88)], GOLD, 0.004, metal=1, curve=False)
    c = Fabric(p)
    x = (np.arange(CW) + 0.5) / CW
    y = ((np.arange(CH) + 0.5) / CH)[:, None]
    c.multiply(1 - (1 - (0.5 + 0.5 * np.cos(x * TAU * 9)))[None] * 0.3 * smooth(0, 0.4, y) + 0.04, tint=(0.76, 0.62, 0.5)).into(atlas, 'robe')
    for x in (0.0, 1.0):
        stuff.append(gold(edge(robe, lambda m: m, 0.0045, 5, at=along(robe, 0, 0, u=x))))
    stuff.append(gold(edge(robe, lambda m: m, 0.0048, 5, at=along(robe, 0, 0, v=1.0))))
    atlas.place(robe, 'robe')
    stuff.append(robe)

    # 腰上垂下來的金鍊和墜子
    def swag(u0, u1, y, deep, n=15):
        t = np.linspace(0, 1, n)
        u = lerp(u0, u1, t)
        yy = y - deep * 4 * t * (1 - t)
        return gown(u % 1, yy, 0.03), u, yy

    for u0, u1 in ((0.585, 0.76), (0.76, 0.92), (0.08, 0.24), (0.24, 0.415)):
        pts, u, yy = swag(u0, u1, 0.955, 0.06)
        for q, uu, y in zip(pts[1:-1], u[1:-1], yy[1:-1]):
            m = gold(bead(q, 0.0066, 4), 0.25)
            stuff.append(layer(m, np.full(len(m.p), uu), np.full(len(m.p), y)))
        q = pts[len(pts) // 2]
        m = gold(slab(star(0, 0, 0.02, 4, 0.4), 0.006, 0.002)).move(np.stack([unit(np.cross([0, 1, 0], unit(q * [1, 0, 1]))), [0, 1, 0], unit(q * [1, 0, 1])], 1), q - [0, 0.024, 0])
        stuff.append(layer(m, np.full(len(m.p), u[len(u) // 2]), np.full(len(m.p), yy.min() - 0.02)))

    # ── 廣袖 ──
    p = Paint(448, 384, IVORY, ratio=1.3)
    p.rect(0, 0, 1, 1, [(0, CREAM), (0.4, IVORY), (1, 0xFFFDF6)])
    p.rect(0, 0.82, 1, 0.11, [(0, 0x36B3A6), (1, DEEP)])
    for i in range(18):
        p.path(star((i + 0.5) / 18, 0.875, 0.028, 4, 0.36, p.ratio), fill=0xFFE9AE, metal=1, curve=False)
    for y, w in ((0.82, 0.018), (0.93, 0.016), (0.99, 0.02)):
        p.gold([(0, y), (1, y)], w)
    for i in range(5):
        x = (i + 0.5) / 5
        for s in (-1, 1):
            vine(p, [(x, 0.79), (x + s * 0.05, 0.68), (x + s * 0.015, 0.56), (x + s * 0.05, 0.46)], 0.005, 8, 0.045)
        sunburst(p, x, 0.62, 0.05, 12, 0.35)
    p.gold([(0, 0.02), (1, 0.02)], 0.03)
    c = Fabric(p)
    x = (np.arange(448) + 0.5) / 448
    c.multiply(np.broadcast_to(0.84 + 0.2 * np.cos(x * TAU * 5), (384, 448)), tint=(0.78, 0.64, 0.52)).into(atlas, 'sleeve')
    e, w, sh = rig.head('foreL'), rig.head('handL'), rig.head('upperL')
    d0, d = unit(e - sh), unit(w - e)
    away = unit(np.array([0, 0, -1.0]) - d * -d[2])
    side = np.cross(d, away)
    q0, q1 = e - d0 * 0.045, w + d * 0.02
    RF = 0.044

    def bell(u, v, thin=0.0):
        """一圈一圈的袖子：上緣貼著手臂，下緣越往袖口垂得越長"""
        th = u * TAU
        drop = 0.3 * v**1.7
        c = lerp(q0, q1, v[..., None])
        h = (1 - np.cos(th)) / 2
        wide = lerp(0.045, 0.07, v) * (1 - 0.35 * smooth(0.3, 1.0, h) * v) - thin
        off = -RF + thin + (2 * RF - 2 * thin + drop) * h
        ripple = 0.008 * np.cos(th * 5) * smooth(0.3, 1, v)
        return c + away * off[..., None] + side * (np.sin(th) * (wide + ripple))[..., None] + d * (0.05 * v * h)[..., None]

    point = lambda v, h: lerp(q0, q1, v) + away * (-RF + (2 * RF + 0.3 * v**1.7) * h) + d * 0.05 * v * h
    line = [point(0.3, 0.45), point(0.66, 0.62), point(0.9, 0.8), point(1.0, 1.0)]
    sleeves = []
    for s in 'LR':
        flip = np.array([1 if s == 'L' else -1, 1, 1])
        ids = rig.chain(f'sleeve{s}', f'fore{s}', [q * flip for q in line], stiff=10, drag=5.5, gravity=62, wind=4.5, radius=0.02, kind='sleeve')
        for thin, name in ((0.0, 'sleeve'), (0.0035, 'teal')):
            m = grid(20, 9, lambda u, v: bell(u, v, thin))
            u, v = m.uv[:, 0].copy(), m.uv[:, 1].copy()
            if s == 'R':
                m.p, m.f = m.p * flip, m.f[:, ::-1]
            m.n = None
            m.normals()
            centre = np.stack([lerp(q0, q1, x) for x in v]) * flip + away * flip * (0.15 * v**1.7)[:, None]
            if (m.n * (m.p - centre)).sum() < 0:
                m.flip()
            if name == 'teal':
                m.flip()
            h = (1 - np.cos(u * TAU)) / 2
            hang_ = smooth(0.12, 0.7, h) * smooth(0.1, 0.55, v)
            at = np.array(line) * flip
            way = unit(at[-1] - at[0])
            f = np.clip((m.p - at[0]) @ way / np.linalg.norm(at[-1] - at[0]), 0, 1) * 3 - 0.5
            j = np.clip(np.floor(f).astype(int), 0, 2)
            k = np.clip(f - j, 0, 1)
            up = 1 - smooth(-0.035, 0.03, (m.p - rig.head(f'fore{s}')) @ (d * flip))
            i = np.arange(len(m.p))
            m.w[:] = 0
            m.w[:, bone(f'upper{s}')] = up * (1 - hang_)
            m.w[:, bone(f'fore{s}')] = (1 - up) * (1 - hang_)
            np.add.at(m.w, (i, np.array(ids)[j]), hang_ * (1 - k))
            np.add.at(m.w, (i, np.array(ids)[np.minimum(j + 1, 2)]), hang_ * k)
            if name == 'sleeve':
                stuff.append(gold(edge(m, lambda q: q, 0.0048, 5, at=along(m, 0, 0, v=1.0)[:-1], closed=True)))
                stuff.append(gold(edge(m, lambda q: q, 0.006, 5, at=along(m, 0, 0, v=0.0)[:-1], closed=True)))
                atlas.place(m, 'sleeve')
            else:
                use(m, 'teal', 0)
            sleeves.append(m)
        # 手腕的金環
        c, a = rig.head(f'hand{s}') - d * flip * 0.012, np.arange(12) / 12 * TAU
        bangle = c + np.outer(np.cos(a), away * flip) * 0.031 + np.outer(np.sin(a), side) * 0.029
        stuff.append(gold(tube(bangle, 0.0062, 5, closed=True), 0.4).bind(bone(f'fore{s}')))
    stuff += sleeves
    stuff.append(use(only_fore(rig, b.parts['Body']).tag(0, 0.4), 'ivory'))

    # ── 披肩 ──
    MW, MH = 832, 208
    mantle = capelet(whole, 0.085, 0.92, 0.013, folds=8, back=0.25)
    p = Paint(MW, MH, IVORY)
    p.rect(0, 0, 1, 1, [(0, 0xF6EAD2), (0.4, 0xFFFDF6), (1, IVORY)])
    p.rect(0, 0.7, 1, 0.16, [(0, 0x36B3A6), (1, DEEP)])
    for y, w in ((0.7, 0.032), (0.86, 0.03), (0.975, 0.045)):
        p.gold([(0, y), (1, y)], w)
    for i in range(24):
        p.path(star((i + 0.5) / 24, 0.78, 0.05, 4, 0.36, p.ratio), fill=0xFFE9AE, metal=1, curve=False)
    for i in range(12):
        x = (i + 0.5) / 12
        sunburst(p, x, 0.46, 0.1, 12, 0.35)
        for s in (-1, 1):
            curl(p, x + s * 0.032, 0.5, 0.07, math.pi / 2 - s * math.pi / 2, 1.15, -s, 0.011)
    Fabric(p).multiply(np.broadcast_to(0.86 + 0.18 * np.cos((np.arange(MW) + 0.5) / MW * TAU * 8), (MH, MW)), tint=(0.78, 0.64, 0.52)).into(atlas, 'mantle')
    for m in (gold(edge(mantle, lambda q: q, 0.005, 5, at=along(mantle, 0, 0, v=1.0))), *(gold(edge(mantle, lambda q: q, 0.0045, 5, at=along(mantle, 0, 0, u=x))) for x in (0.0, 1.0))):
        stuff.append(m)
    atlas.place(mantle, 'mantle')
    stuff.append(mantle)
    at = np.array([0, 1.248, whole.reach((0, 1.248, -0.01), (0, 0, 1)) - 0.01 + 0.03])
    stuff.append(gold(sun(0.046, 16, 0.36)).move(offset=at).bind(bone('chest')))
    stuff.append(stone(crystal(0.017, 0.036, 8).move(offset=at + [0, 0, 0.007])).bind(bone('chest')))
    # 肩上的金羽
    for s, sign in (('L', 1), ('R', -1)):
        for k in range(4):
            a = 0.62 + 0.36 * k
            long = 0.105 - 0.013 * k
            m = slab(feather(long, 0.032) * [sign, 1], 0.006, 0.002)
            up = np.array([math.sin(a) * sign, math.cos(a), -0.32 - 0.05 * k])
            up = unit(up)
            zz = unit(np.cross(np.cross([sign * 0.3, 0, 1.0], up), up) * -1)
            m = gold(m, 0.6).move(np.stack([np.cross(up, zz), up, zz], 1), np.array([0.118 * sign, 1.276, -0.012 - 0.008 * k]))
            m.bind(bone(f'shoulder{s}'))
            m.w[:, bone(f'shoulder{s}')], m.w[:, bone(f'upper{s}')] = 0.7, 0.3
            stuff.append(m)
        m = stone(crystal(0.014, 0.04, 6).move(offset=(0.12 * sign, 1.282, 0.006))).bind(bone(f'shoulder{s}'))
        stuff.append(m)

    # ── 腰後的蝴蝶結和兩條長飄帶 ──
    p = Paint(128, 512, IVORY, ratio=0.12)
    p.rect(0, 0, 1, 1, [(0, SEA), (0.4, 0x7FDDC8), (0.8, 0xDDFBEF), (1, 0xFFFFFF)])
    for x in (0.08, 0.92):
        p.gold([(x, 0), (x, 1)], 0.005)
    for i in range(9):
        p.path(star(0.5, 0.08 + i * 0.1, 0.012, 4, 0.36, p.ratio), fill=GOLD, metal=1, curve=False)
    p.rect(0, 0.95, 1, 0.05, GOLD, metal=1)
    Fabric(p).into(atlas, 'ribbon')
    root = np.array([0, 1.015, -0.085])
    for i, s in enumerate((1, -1)):

        def tail(u, v, s=s):
            y = root[1] - (0.86 if s > 0 else 0.74) * v
            x = s * (0.02 + 0.17 * v**0.8) + (u - 0.5) * lerp(0.03, 0.105, smooth(0, 0.4, v))
            z = BACK(np.maximum(y, 0.1)) * -1 - 0.028 - 0.03 * v + 0.01 * np.cos((u - 0.5) * TAU) * smooth(0, 0.3, v)
            return np.stack([x, y, z], -1)

        m, _ = drape(rig, f'ribbon{i}_', 'hips', tail, 4, 16, [0.5], [0.0, 0.2, 0.45, 0.72, 1.0], stiff=16, drag=5, gravity=38, wind=8, radius=0.02, kind='cape')
        atlas.place(m, 'ribbon')
        stuff.append(m.tag(line=0.7))
        # 蝴蝶結的兩個圈
        for size, tilt in ((1.0, 0.25), (0.72, -0.35)):
            t = np.linspace(0, 1, 13)
            loop_ = np.stack([s * (0.012 + 0.105 * size * np.sin(t * math.pi)), root[1] + 0.02 + (tilt * 0.12 + 0.028 * np.cos(t * math.pi * 2 + 0.6)) * np.sin(t * math.pi), root[2] - 0.012 - 0.022 * np.cos(t * math.pi)], 1)
            m = grid(12, 2, lambda u, v: np.stack([np.interp(u, t, loop_[:, k]) for k in range(3)], -1) + np.stack([0 * u, (0.5 - v) * 0.058 * size * (0.45 + 0.55 * np.sin(u * math.pi)), 0 * u], -1))
            m.uv = np.stack([m.uv[:, 1], 0.1 + 0.3 * m.uv[:, 0]], 1)
            atlas.place(m, 'ribbon')
            stuff.append(m.tag(line=0.5).bind(bone('hips')))
    stuff.append(gold(sun(0.034, 12, 0.36)).move(offset=root + [0, 0.018, -0.042]).bind(bone('hips')))

    # ── 頭飾：額前一圈細金環、正中間的日輪、兩側的羽翼 ──
    centre = lambda y: (0.0, -0.012)
    band = around(scalp, centre, [1.54, 1.522], 0.007, nu=36, shape=lambda u, v: 0.024 * np.cos((u - 0.5) * TAU), soft=6)
    path = band.p[:36]
    crown = [gold(tube(path, 0.006, 6, closed=True, flat=0.8)), use(tube(path - [0, 0.012, 0], 0.003, 5, closed=True), 'pale', 0.3)]
    lead = path[18]
    crown.append(gold(sun(0.05, 16, 0.32, 0.006)).move(offset=lead + [0, 0.018, 0.008]))
    crown.append(stone(crystal(0.0135, 0.034, 8).move(offset=lead + [0, 0.018, 0.015])))
    for i in (13, 15, 21, 23):
        crown.append(use(bead(path[i] + [0, 0.004, 0.004], 0.0075, 7), 'pale', 0.3))
    for s in (-1, 1):
        at = path[18 + s * 8]
        for k in range(5):
            a = 0.35 + 0.34 * k
            long = 0.135 - 0.018 * k
            up = unit(np.array([s * math.sin(a) * 0.55, math.cos(a), -math.sin(a) * 0.95]))
            out = unit(np.array([s * 1.0, 0.1, 0.35]))
            zz = unit(out - up * (out @ up))
            m = slab(feather(long, 0.034) * [-s, 1], 0.005, 0.0018)
            crown.append(use(m, 'gold' if k % 2 == 0 else 'pale', 0.6).move(np.stack([np.cross(up, zz), up, zz], 1), at + out * (0.012 + 0.0035 * k) + [0, -0.004 * k, 0]))
        crown.append(gold(bead(at + unit(at * [1, 0, 1]) * 0.016, 0.017, 8, 1.0), 0.6))
        crown.append(stone(bead(at + unit(at * [1, 0, 1]) * 0.028, 0.0095, 8)))
        # 垂到臉旁邊的珠鍊
        for k in range(5):
            crown.append((gold if k % 2 else stone)(bead(at + unit(at * [1, 0, 1]) * 0.02 + [0, -0.03 - 0.022 * k, 0.004 * k], 0.0062 if k % 2 else 0.0078, 6), 0.3))
    for m in crown:
        stuff.append(m.bind(bone('head')))

    # ── 背後的日輪 ──
    halo = rig.add('halo', 'chest', (0, 1.47, -0.27))
    t = np.linspace(0, TAU, 49)[:-1]
    circle = lambda r, z=0.0: np.stack([np.cos(t) * r, np.sin(t) * r, 0 * t + z], 1)
    disc = [gold(tube(circle(0.225), 0.0095, 5, closed=True, up=(0, 0, 1), flat=0.8), 0.6), use(tube(circle(0.2), 0.0042, 4, closed=True, up=(0, 0, 1)), 'light', 0.3), gold(tube(circle(0.142), 0.005, 4, closed=True, up=(0, 0, 1)), 0.5)]
    for k in range(24):
        a = k * TAU / 24
        c, s = math.cos(a), math.sin(a)
        turn_ = np.array([[c, s, 0], [-s, c, 0], [0, 0, 1.0]])
        long, wide, kind = ((0.17, 0.021, 'gold'), (0.075, 0.012, 'light'), (0.115, 0.016, 'pale'), (0.075, 0.012, 'light'))[k % 4]
        ray = slab(np.array([(-wide * 0.55, 0), (-wide, long * 0.22), (0, long), (wide, long * 0.22), (wide * 0.55, 0)]), 0.008, 0.003)
        disc.append(use(ray.move(offset=(0, 0.236, 0)), kind, 0.6).move(turn_))
        if k % 4 == 0:
            disc.append(stone(crystal(0.014, 0.05, 6).move(offset=(0, 0.172, 0))).move(turn_))
        elif k % 2 == 0:
            disc.append(gold(slab(star(0, 0.171, 0.02, 4, 0.36), 0.006, 0.002), 0.4).move(turn_))
    for m in disc:
        stuff.append(m.move(offset=(0, 1.47, -0.27)).bind(halo))

    # ── 權杖：象牙白的杖身，光環裡一顆八角星，兩側張開的翅膀 ──
    staff = [use(tube([(0, -0.9, 0), (0, -0.4, 0), (0, 0.1, 0), (0, 0.55, 0)], 0.0118, 8), 'ivory', 0.7)]
    staff.append(use(tube([(0, -0.11, 0), (0, 0, 0), (0, 0.11, 0)], 0.0148, 8), 'teal', 0.5))
    a = np.linspace(0, TAU * 4, 70)
    for o in (0, math.pi):
        staff.append(gold(tube(np.stack([np.cos(a + o) * 0.013, np.linspace(0.16, 0.5, 70), np.sin(a + o) * 0.013], 1), 0.0026, 4), 0.2))
    for y, r in ((-0.125, 0.02), (0.135, 0.02), (-0.5, 0.017), (0.52, 0.02), (-0.86, 0.019)):
        staff.append(gold(lathe([(0.011, 0.013), (r, 0.009), (r + 0.004, 0), (r, -0.009), (0.011, -0.013)], 10, (0, y, 0))))
    staff.append(gold(lathe([(0.0, 0.0), (0.014, -0.03), (0.017, -0.05), (0.0, -0.13)], 8, (0, -0.87, 0))))
    staff.append(gold(lathe([(0.0, 0.075), (0.016, 0.06), (0.026, 0.03), (0.018, 0.0), (0.0118, -0.05)], 12, (0, 0.555, 0))))
    mid = np.array([0, 0.75, 0])
    staff.append(gold(tube(circle(0.115)[::2] + mid, 0.0095, 6, closed=True, up=(0, 0, 1)), 0.7))
    staff.append(use(tube(circle(0.096)[::2] + mid, 0.0035, 4, closed=True, up=(0, 0, 1)), 'light', 0.3))
    for k in range(8):
        a = k * TAU / 8 + TAU / 16
        c, s = math.cos(a), math.sin(a)
        ray = slab(np.array([(-0.007, 0), (-0.011, 0.012), (0, 0.058 if k % 2 else 0.044), (0.011, 0.012), (0.007, 0)]), 0.008, 0.003)
        if abs(((a + math.pi) % TAU) - math.pi) > 2.6:
            continue
        staff.append(gold(ray.move(offset=(0, 0.121, 0)), 0.6).move(np.array([[c, s, 0], [-s, c, 0], [0, 0, 1.0]]), mid))
    staff.append(gold(slab(star(0, 0, 0.1, 4, 0.2), 0.006, 0.002), 0.6).move(offset=mid + [0, 0, -0.02]))
    for s in (-1, 1):
        for k in range(6):
            a = 0.42 + 0.27 * k
            long = 0.235 - 0.026 * k
            up = np.array([s * math.sin(a), math.cos(a), 0])
            m = slab(feather(long, 0.05 - 0.004 * k) * [s, 1], 0.007, 0.0025)
            staff.append(use(m, 'ivory' if k % 2 == 0 else 'pale', 0.7).move(np.stack([np.cross(up, [0, 0, 1.0]), up, [0, 0, 1.0]], 1), np.array([s * 0.014, 0.6 - 0.006 * k, 0.004 * (k % 2) - 0.003 * k])))
        staff.append(gold(bead((s * 0.02, 0.6, 0.006), 0.017, 8), 0.5))
    wand = rig.add('staff', 'handR', (0, 0, 0))
    for m in staff:
        stuff.append(m.bind(wand))
    gem = crystal(0.036, 0.13, 8)

    # ── 收尾 ──
    parts = [m for m in [*locks, palm, throat, top, *stuff] if len(m.p)]
    for m in parts:
        if m.n is None:
            m.normals()
    worn = [m for m in parts if not (m.w[:, wand].any() or m.w[:, halo].any())]
    occlusion([m for m in worn if not any(m is l for l in locks)], [*[m for m in worn if not any(m is l for l in crown)], skin], rays=26)
    push = bumpers(rig, 1.2)
    for s in 'LR':
        push += [[b_, p_, q_, 0.08, 'sleeve cape'] for b_, p_, q_, _, kind in push if kind == 'skirt' and b_.endswith(s)]
        push.append([f'upper{s}', rig.head(f'upper{s}').tolist(), rig.head(f'fore{s}').tolist(), 0.05, 'cape'])
    push += [['hips', [0, 1.02, 0.02], [0, 0.72, -0.02], 0.15, 'sleeve cape'], ['chest', [0, 1.2, 0.02], [0, 1.08, 0.02], 0.12, 'sleeve']]
    return dict(
        rig=rig,
        atlas=atlas,
        parts=[('body', join(*parts)), ('face', skin), ('over', lashes), ('gem', gem)],
        morphs=looks,
        extra=dict(arms=b.arms, staff=dict(tip=0.75, butt=1.0, turn=0.9), halo=dict(spin=0.2, swing=0), pushes=push),
    )


def only_fore(rig, m):
    """手肘到手腕：袖子裡面看得到的一截"""
    from wardrobe import only

    return only(rig, m, ('fore',), 0.35)
