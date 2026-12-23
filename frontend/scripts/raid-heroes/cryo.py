"""霜語者：白、冰藍、深藍和銀。冰晶頭冠、白色毛領、繡著雪花的長披風、一片一片冰做的裙子、冰槍法杖"""
import math

import numpy as np

from base import Base
from body import face, luma, ramp, recolor
from kit import TAU, Atlas, Skin, grid, join, lerp, smooth, tube, unit
from tailor import SILVER, Fabric, Paint, along, drape, edge, fit, hang, noise, occlusion, over, posmap, star
from wardrobe import ARMS, around, bead, boot, bumpers, capelet, crystal, cuff, dress, flake, fold_light, fur, gemstone, hair, hands, lathe, legs, neck, palette, shards, upright, without

DEEP, NAVY, SEA, SKY, ICE, SNOW = 0x0D1636, 0x17275A, 0x2F63A8, 0x6FBDEB, 0xBCE6F8, 0xEFF7FD
STEEL = SILVER[1]
#: 裙子從這裡開始
WAIST = 1.005


def hem(u):
    """裙子最低到哪：前面到膝上、後面長一點"""
    return lerp(0.585, 0.46, smooth(0.25, 1.0, np.abs(u - 0.5) * 2))


def flare(u, y, out=0.0):
    """裙子的外型：u 繞一圈（0.5 是正前方），高度 y"""
    a = (u - 0.5) * TAU
    t = np.maximum(WAIST - y, 0) / 0.38
    side = 0.09 + 0.17 * t**0.75
    depth = np.where(np.cos(a) > 0, 0.112 + 0.13 * t**0.8, 0.07 + 0.095 * t**0.8)
    r = 1 / np.sqrt((np.sin(a) / side) ** 2 + (np.cos(a) / depth) ** 2) + out
    return np.stack([np.sin(a) * r, y + 0 * a, 0.012 + np.cos(a) * r], -1)


def shard(x, w, h, base, lean=0.0):
    """往下垂的一片冰：左半邊、右半邊、整片的輪廓"""
    tip, knee = (x + lean * w, base + h), base + h * 0.42
    left = [(x - w / 2, base), (x - w * 0.52, knee), tip, (x + lean * w * 0.3, base)]
    right = [(x + lean * w * 0.3, base), tip, (x + w * 0.52, knee), (x + w / 2, base)]
    return left, right, [(x - w / 2, base), (x - w * 0.52, knee), tip, (x + w * 0.52, knee), (x + w / 2, base)]


def icicles(p, spec, base, top, bottom, line=0.006, glow=0.25):
    """下緣一整排冰片：兩半不同的明暗，看起來有稜有角"""
    for x, w, h, lean in spec:
        for shift in (-1, 0, 1):
            if not -0.1 < x + shift < 1.1:
                continue
            left, right, whole = shard(x + shift, w, h, base, lean)
            box = (0, base, 0, base + h)
            p.path(left, fill=[(0, top[0], 1, 0), (1, bottom[0], 1, glow)], close=True, curve=False, box=box)
            p.path(right, fill=[(0, top[1], 1, 0), (1, bottom[1], 1, glow * 0.6)], close=True, curve=False, box=box)
            p.gold(whole, line, curve=False)
            p.line([(x + shift + lean * w * 0.3, base + h * 0.1), (x + shift + lean * w * 0.9, base + h * 0.86)], 0xFFFFFF, line * 0.6, glow=0.6, alpha=0.7, curve=False)


def make():
    b, plain = Base('Vita', 1.6, 1.08), Base('HairSample_Female', 1.6, 1.08)
    rig, atlas = b.rig, Atlas()
    bone = rig.__getitem__
    # 這個底模臉上有花紋、兩眼不同色：換成另一個底模乾淨的（貼圖的格子一樣）
    for key in ('Face', 'EyeIris', 'Body'):
        b.skins[key] = plain.skins[key]

    # ── 臉、頭髮、手 ──
    skin, lashes, looks = face(
        b,
        atlas,
        iris=lambda c, x, y: ramp(np.clip(luma(c) * 1.7, 0, 1), [(0, 0x0B2250), (0.28, 0x2A78CC), (0.6, 0x74CDF8), (1, 0xEDFDFF)]),
        brow=lambda c, x, y: np.ones_like(c) * [0.5, 0.62, 0.8],
        skin=lambda c, x, y: np.clip(c * [0.985, 1.0, 1.02], 0, 1),
    )
    locks = hair(
        b,
        atlas,
        {'Hair1': (320, 640), 'Hair2': (160, 320), 'HairBack': (256, 256)},
        [(0, 0x5273AE), (0.3, 0x93B4E0), (0.6, 0xCFE1F6), (0.85, 0xF2F8FF), (1, 0xFFFFFF)],
        tips=(0.45, [(0, 0x3F7CC0), (0.4, 0x7FC4F0), (0.75, 0xBFEBFC), (1, 0xF2FDFF)]),
        drop=('Hair3',),
        glow=0.22,
    )
    for m in locks:
        # 骨架只留大把的：一小撮一小撮的瀏海跟著頭就好
        small = [i for s in rig.springs if s['kind'] == 'hair' and len(s['bones']) < 3 for i in s['bones']]
        m.w[:, bone('head')] += m.w[:, small].sum(1)
        m.w[:, small] = 0
    for s in rig.springs:
        s.update(stiff=max(s['stiff'], 90), drag=6, gravity=10, wind=5)
    scalp = Skin(join(*[m.copy() for m in locks]))
    palm, throat = hands(b, atlas, (32, 32)), neck(b, atlas, (160, 128), 1.25)

    # ── 純色的零件 ──
    use = palette(
        atlas,
        'metal',
        (64, 256),
        {'silver': (STEEL, 1), 'steel': (0x5C6E90, 0.9), 'navy': (0x1B2C62, 0.1), 'deep': (DEEP, 0.15), 'white': (SNOW,), 'pole': (0x20326B, 0.35)},
    )
    silver = lambda m, line=0.5: use(m, 'silver', line)
    stone = gemstone(atlas, 'gem', 0x1450B8, 0x3FB4FF, 0xDDFBFF)
    atlas.room('ice', 32, 128)
    p = Paint(32, 128)
    p.rect(0, 0, 1, 1, [(0, 0x2A5FB0, 1, 0.05), (0.35, 0x63B9EE, 1, 0.2), (0.75, 0xBFF0FF, 1, 0.45), (1, 0xFFFFFF, 1, 0.8)], metal=0.3)
    Fabric(p).into(atlas, 'ice')
    ice = lambda m, line=0.5: atlas.place(m, 'ice').tag(line=line)
    atlas.room('fur', 32, 64)
    p = Paint(32, 64)
    p.rect(0, 0, 1, 1, [(0, 0xA9C1E6), (0.3, 0xD3E3F6), (0.65, 0xF6FAFF), (1, 0xFFFFFF)])
    Fabric(p).into(atlas, 'fur')
    fluffy = lambda m: atlas.place(m, 'fur')
    stuff = [use(palm.tag(0, 0.5), 'navy')]

    # ── 上衣：底模的洋裝重新上色，皺褶用白衣服那一套的 ──
    top = dress(b)
    lo, hi = top.uv.min(0), top.uv.max(0)
    top.uv = (top.uv - lo) / (hi - lo)
    W, H = 1216, 528
    atlas.room('top', W, H)
    light = fold_light(plain.skins['Tops'].crop([int(x * 2048) for x in (*lo, *hi)]).resize((W, H)))
    p = Paint(W, H, SNOW, trim=SILVER)
    p.rect(0, 0, 1, 1, [(0, 0xF7FBFF), (0.6, 0xE3EFFA), (1, 0xC9DFF4)])
    for x0, x1 in ((0.0, 0.258), (0.742, 1.0)):
        w = x1 - x0
        # 袖子：白的往下變成冰藍、深藍，邊界是一片一片的冰
        p.rect(x0, 0.35, w, 0.65, [(0, ICE, 0), (0.45, ICE), (0.62, SKY), (1, SEA)], box=(0, 0.35, 0, 1))
        icicles_up = [(x0 + w * (i + 0.5) / 7, w / 7, 0.2 + 0.08 * (i % 2)) for i in range(7)]
        for x, ww, h in icicles_up:
            p.path([(x - ww / 2, 0.84), (x - ww * 0.1, 0.84 - h), (x, 0.84)], fill=NAVY, curve=False)
            p.path([(x + ww / 2, 0.84), (x - ww * 0.1, 0.84 - h), (x, 0.84)], fill=0x223C82, curve=False)
            p.line([(x - ww / 2, 0.84), (x - ww * 0.1, 0.84 - h), (x + ww / 2, 0.84)], STEEL, 0.006, metal=1, curve=False)
        p.rect(x0, 0.84, w, 0.16, NAVY)
        p.gold([(x0, 0.845), (x1, 0.845)], 0.016)
        p.gold([(x0, 0.98), (x1, 0.98)], 0.02)
        for i in range(8):
            p.flake(x0 + w * (i + 0.5) / 8, 0.912, 0.034, 0xE8FAFF, 0.006, glow=0.5, rich=1)
        for i in range(5):
            p.flake(x0 + w * (i + 0.5) / 5, 0.42 + 0.07 * (i % 2), 0.03, STEEL, 0.005, metal=1)
    cloth = Fabric(p)
    pos, nor, on = posmap(top, W, H)
    q = Paint(512, 576, None, trim=SILVER)
    q.path([(0.3, 0.0), (0.7, 0.0), (0.61, 0.5), (0.58, 1.0), (0.42, 1.0), (0.39, 0.5)], fill=[(0, 0x22408C), (0.5, NAVY), (1, DEEP)], curve=False)
    for s in (-1, 1):
        q.gold([(0.5 + s * 0.2, 0.0), (0.5 + s * 0.11, 0.5), (0.5 + s * 0.08, 1.0)], 0.022)
        q.line([(0.5 + s * 0.27, 0.0), (0.5 + s * 0.17, 0.5), (0.5 + s * 0.135, 1.0)], SKY, 0.012, glow=0.25)
        # 兩側往外張開的冰片
        for i in range(3):
            y = 0.3 + i * 0.2
            q.path([(0.5 + s * 0.17, y), (0.5 + s * (0.42 - i * 0.05), y - 0.1), (0.5 + s * 0.17, y + 0.12)], fill=ICE, line=STEEL, width=0.008, metal=0.2, curve=False)
    for i, r in enumerate((0.075, 0.055, 0.045)):
        q.flake(0.5, 0.34 + i * 0.2, r, 0xCFF6FF, 0.009, glow=0.75)
    u, v = (pos[..., 0] + 0.15) / 0.3, (1.306 - pos[..., 1]) / 0.33
    body_part = (np.abs((np.arange(W) + 0.5) / W - 0.5) < 0.241)[None] & on
    over(cloth, q, u, v, where=smooth(0.0, 0.25, nor[..., 2]) * body_part)
    q = Paint(256, 288, None, trim=SILVER)
    q.path([(0.3, 0.0), (0.7, 0.0), (0.62, 1.0), (0.38, 1.0)], fill=NAVY, curve=False)
    q.flake(0.5, 0.45, 0.2, 0xCFF6FF, 0.014, glow=0.5)
    over(cloth, q, 1 - u, v, where=smooth(0.0, 0.25, -nor[..., 2]) * body_part)
    cloth.multiply(light, tint=(0.45, 0.55, 0.85)).into(atlas, 'top')
    atlas.place(top, 'top')
    body = Skin(join(without(rig, b.parts['Body'], ARMS), without(rig, top, ARMS)))
    whole = Skin(join(b.parts['Body'].copy(), top.copy()))

    # 高領：深藍貼身的一截，上緣一圈銀
    high = 1.336
    low = throat.pick((throat.p[:, 1][throat.f].mean(1) < high))
    throat = throat.pick((throat.p[:, 1][throat.f].mean(1) >= high - 0.004))
    stuff.append(use(low.tag(0, 0), 'navy'))
    ring = around(Skin(b.parts['Body'].pick((b.parts['Body'].p[:, 1][b.parts['Body'].f] > 1.29).all(1))), lambda y: (0, -0.012), [high + 0.006, high - 0.012], 0.003, nu=20)
    choker = tube(ring.p[:20] - [0, 0.004, 0], 0.0055, 5, closed=True)
    stuff.append(silver(choker, 0.3).bind(bone('neck')))

    # ── 褲襪、靴子 ──
    atlas.room('tights', 256, 512)
    p = Paint(256, 512, NAVY)
    p.rect(0, 0, 1, 1, [(0, 0x101B44), (0.5, 0x17275A), (1, 0x14204C)])
    for i in range(6):
        p.flake(0.72 + 0.05 * (-1) ** i, 0.12 + i * 0.07, 0.018, SKY, 0.004, glow=0.35, rich=1)
    t = Fabric(p)
    x = (np.arange(256) + 0.5) / 256 * 1.08
    t.multiply(np.broadcast_to(0.72 + 0.4 * np.exp(-(((x - 0.5) / 0.2) ** 2)), (512, 256)), tint=(0.45, 0.5, 0.75))
    t.into(atlas, 'tights')
    for half in legs(b, 0.99):
        atlas.place(half, 'tights')
        stuff.append(half)
    shoes = b.parts['Shoes'].copy()
    atlas.room('shoes', 224, 224)
    atlas.put('shoes', recolor(b.skins['Shoes'].resize((448, 448)), lambda c, x, y: ramp(luma(c), [(0, 0x1B2C62), (0.35, 0x3E62A8), (0.7, 0xD6E6F6), (1, 0xFFFFFF)])))
    atlas.place(shoes, 'shoes')
    stuff.append(shoes)
    atlas.room('boot', 512, 288)
    p = Paint(512, 288, SNOW, trim=SILVER)
    p.rect(0, 0, 1, 1, [(0, 0xFFFFFF), (0.55, 0xE4F0FB), (1, 0xA9CDEE)])
    p.path([(0.4, 0.0), (0.6, 0.0), (0.56, 0.5), (0.6, 1.0), (0.4, 1.0), (0.44, 0.5)], fill=[(0, 0x22408C), (1, NAVY)], curve=False)
    for s in (-1, 1):
        p.gold([(0.5 + s * 0.1, 0.0), (0.5 + s * 0.06, 0.5), (0.5 + s * 0.1, 1.0)], 0.014)
    for i in range(4):
        p.path([(0.5, 0.26 + i * 0.17), (0.535, 0.32 + i * 0.17), (0.5, 0.4 + i * 0.17), (0.465, 0.32 + i * 0.17)], fill=0xBDF3FF, line=STEEL, width=0.008, glow=0.6, curve=False)
    for x in (0.08, 0.24, 0.76, 0.92):
        p.path([(x - 0.045, 1.0), (x, 0.5), (x + 0.045, 1.0)], fill=SKY, line=STEEL, width=0.01, glow=0.12, curve=False)
    p.gold([(0, 0.045), (1, 0.045)], 0.035)
    p.gold([(0, 0.965), (1, 0.965)], 0.04)
    Fabric(p).multiply(0.82 + 0.22 * noise(512, 288, 48, 4), tint=(0.5, 0.6, 0.85)).into(atlas, 'boot')
    peak = lambda u, v: (1 - v) ** 2 * (0.05 * np.exp(-(((u - 0.5) / 0.1) ** 2)) - 0.012 * np.cos((u - 0.5) * TAU * 2))
    shaft = boot(b, [0.42, 0.405, 0.37, 0.33, 0.29, 0.25, 0.21, 0.17, 0.14, 0.12], lambda u, v: 0.009 + 0.012 * (1 - v) ** 3 + 0.004 * v, shape=peak)
    rim = silver(edge(shaft, lambda m: m, 0.0055, 5, at=along(shaft, 0, 0, v=0)[:-1], closed=True))
    knee = shaft.p[along(shaft, 0, 0, v=0)[11]]
    jewel = stone(crystal(0.013, 0.05, 6).move(offset=knee + [0, -0.03, 0.012])).bind(bone('shinL'))
    atlas.place(shaft, 'boot')
    for m in (shaft, rim, jewel):
        stuff += [m, m.mirrored(rig)]

    # ── 腰封 ──
    atlas.room('corset', 512, 112)
    p = Paint(512, 112, NAVY, trim=SILVER)
    p.rect(0, 0, 1, 1, [(0, 0x22408C), (0.5, NAVY), (1, 0x101B44)])
    for i in range(20):
        x = (i + 0.5) / 20
        p.path([(x - 0.012, 0.5), (x, 0.18), (x + 0.012, 0.5), (x, 0.82)], fill=0x2F57A8, line=STEEL, width=0.014, metal=0.5, curve=False)
    for y in (0.08, 0.92):
        p.gold([(0, y), (1, y)], 0.08)
    Fabric(p).into(atlas, 'corset')
    dip = lambda u, v: (1 - v) * 0.018 * np.cos((u - 0.5) * TAU * 2) - v * 0.022 * np.maximum(np.cos((u - 0.5) * TAU), 0) ** 6
    corset = around(body, lambda y: (0, 0.012), [1.095, 1.07, 1.04, 1.01, 0.983], lambda u, v: 0.007 + 0.004 * v, nu=40, shape=dip, soft=3)
    body.dress(corset, 3)
    for v in (0, 1):
        stuff.append(silver(edge(corset, lambda m: m, 0.0045, 5, at=along(corset, 0, 0, v=v)[:-1], closed=True)))
    atlas.place(corset, 'corset')
    stuff.append(corset)
    front = body.reach((0, 1.03, 0.012), (0, 0, 1)) + 0.012 + 0.014
    stuff.append(silver(flake(0.055, 0.075).move(offset=(0, 1.025, front)), 0.5).bind(bone('spine')))
    stuff.append(stone(crystal(0.013, 0.04, 6).move(offset=(0, 1.025, front + 0.01))).bind(bone('spine')))

    # ── 裙子：兩層共用同一圈骨頭 ──
    cols, rows = (np.arange(9) + 0.5) / 9, [0.03, 0.36, 0.7, 1.0]
    master = lambda u, v: flare(u, WAIST - (WAIST - hem(u)) * v)
    chains = []
    for i, u in enumerate(cols):
        back = abs(u - 0.5) * 2
        chains.append(rig.chain(f'skirt{i}_', 'hips', [master(np.array(u), np.array(v)) for v in rows], stiff=lerp(120, 90, back), drag=7, gravity=20, wind=lerp(3.0, 4.2, back), radius=0.012, kind='skirt', limit=55))

    def layer(m, u, y):
        return hang(m, u % 1, np.clip((WAIST - y) / (WAIST - hem(u % 1)), 0, 1), cols, rows, chains, bone('hips'), True)

    def pleats(u, v):
        y = lerp(0.997, 0.64, v)
        k = (u * 20) % 1
        fold = (np.where(k < 0.72, k / 0.72, (1 - k) / 0.28) - 0.5) * 0.024 * smooth(0, 0.5, v)
        return flare(u, y, -0.013 + fold)

    us = np.unique(np.concatenate([(np.arange(20) + o) / 20 for o in (0, 0.36, 0.72)] + [[1.0]]))
    inner = grid(1, 1, pleats, us=us, vs=np.linspace(0, 1, 5))
    layer(inner, inner.uv[:, 0], inner.p[:, 1])
    atlas.room('inner', 640, 128)
    p = Paint(640, 128, NAVY, trim=SILVER)
    p.rect(0, 0, 1, 1, [(0, DEEP), (0.7, 0x1C3074), (1, 0x27479A)])
    for i in range(20):
        p.rect((i + 0.72) / 20, 0, 0.28 / 20, 1, [(0, 0x0A1230), (1, 0x14235A)])
        p.flake((i + 0.36) / 20, 0.66, 0.09, SKY, 0.016, glow=0.35, rich=1)
    p.gold([(0, 0.86), (1, 0.86)], 0.04)
    p.gold([(0, 0.95), (1, 0.95)], 0.05)
    Fabric(p).into(atlas, 'inner')
    atlas.place(inner, 'inner')
    stuff.append(inner)

    # 外裙：白緞子，下緣是一片一片的冰，前面開一道縫
    turn_u = lambda s: 0.545 + 0.91 * s

    def petals(s, v):
        u = turn_u(s)
        y = lerp(1.0, hem(u % 1), v)
        t = smooth(0.05, 0.8, v)
        curl = 0.022 * (np.exp(-((s / 0.05) ** 2)) + np.exp(-(((1 - s) / 0.05) ** 2))) * t
        return flare(u % 1, y, 0.01 + 0.016 * np.cos(s * TAU * 8) * t + curl)

    coat = grid(64, 8, petals, vs=np.array([0, 0.1, 0.24, 0.38, 0.52, 0.66, 0.79, 0.9, 1.0]))
    layer(coat, turn_u(coat.uv[:, 0]), coat.p[:, 1])
    CW, CH = 1152, 416
    atlas.room('coat', CW, CH)
    r = np.random.default_rng(3)
    long = [((i + 0.5) / 16, 0.072, 0.34 + 0.08 * r.random(), 0.12 * (r.random() - 0.5)) for i in range(16)]
    short = [(i / 16, 0.06, 0.24 + 0.05 * r.random(), 0.0) for i in range(17)]
    p = Paint(CW, CH, None, trim=SILVER)
    p.rect(0, 0, 1, 0.63, SNOW)
    for x, w, h, lean in (*short, *long):
        p.path(shard(x, w, h * 0.985, 0.6, lean)[2], fill=SNOW, curve=False)
    a = p.images()[0][..., 3] / 255
    p.rect(0, 0, 1, 1, [(0, 0xDDEBF9), (0.35, 0xFBFDFF), (0.6, 0xD9ECFA), (1, SKY)])
    icicles(p, short, 0.6, (0x7DB7E6, 0x5E9BD6), (0x9FE3FB, 0x6EC4F0), 0.007, 0.25)
    icicles(p, long, 0.6, (0xF7FCFF, 0xC6E1F6), (0xC4F2FF, 0x82D3F7), 0.008, 0.35)
    p.rect(0, 0.575, 1, 0.05, NAVY)
    p.gold([(0, 0.57), (1, 0.57)], 0.014)
    p.gold([(0, 0.63), (1, 0.63)], 0.014)
    for i in range(32):
        p.path(star((i + 0.5) / 32, 0.6, 0.018, 4, 0.4, p.ratio), fill=0xCFF6FF, glow=0.5, curve=False)
    for i in range(8):
        x = (i + 0.5) / 8
        p.flake(x, 0.4, 0.07, 0x7FB4E4, 0.009)
        p.flake(x + 0.0625, 0.27, 0.035, STEEL, 0.006, metal=1, rich=1)
    for x in (0.008, 0.992):
        p.gold([(x, 0), (x, 0.7)], 0.014)
    c = Fabric(p)
    x = (np.arange(CW) + 0.5) / CW
    y = ((np.arange(CH) + 0.5) / CH)[:, None]
    fold = 0.5 + 0.5 * np.cos(x * TAU * 8)
    c.multiply(1 - (1 - fold[None]) * 0.3 * smooth(0, 0.4, y) + 0.04, tint=(0.42, 0.55, 0.88)).cut(a).into(atlas, 'coat')
    for u in (0.0, 1.0):
        stuff.append(silver(edge(coat, lambda m: m, 0.004, 5, at=along(coat, 0, 0, u=u)[1:7])))
    atlas.place(coat, 'coat')
    stuff.append(coat)

    # ── 長披風：上緣藏在白披肩底下，整片繡著雪花 ──
    keys = [0, 0.1, 0.25, 0.5, 0.75, 1]

    def low(s):
        q = np.abs(s - 0.5) * 2
        return 0.13 + 0.17 * q**2.4 + 0.13 * np.exp(-((q / 0.13) ** 2))

    def cloak(s, v):
        q = (0.5 - s) * 2
        a = np.abs(q)
        wide = np.interp(v, keys, [0.118, 0.155, 0.205, 0.295, 0.375, 0.44])
        mid = np.interp(v, keys, [-0.062, -0.09, -0.125, -0.215, -0.3, -0.38])
        side = np.interp(v, keys, [-0.012, -0.035, -0.07, -0.115, -0.14, -0.16])
        t = smooth(0.08, 0.6, v)
        wave = 0.017 * np.cos(q * math.pi * 6.5) * t
        z = lerp(mid, side, a**2.1) - wave
        return np.stack([q * wide * (1 + 0.02 * np.cos(q * math.pi * 6.5 + 1) * t), lerp(1.292 - 0.03 * a**2, low(s), v), z], -1)

    rows_ = [0.0, 0.16, 0.36, 0.57, 0.78, 1.0]
    vs = np.array([0, 0.05, 0.11, 0.18, 0.26, 0.35, 0.44, 0.53, 0.62, 0.71, 0.79, 0.87, 0.94, 1.0])
    cape, _ = drape(rig, 'cape', 'chest', cloak, 36, 0, [0.04, 0.27, 0.5, 0.73, 0.96], rows_, vs=vs, stiff=24, drag=6.5, gravity=78, wind=6.8, radius=0.02, kind='cape')
    near = cape.uv[:, 1] < 0.2
    fit(cape, whole, 0.006, rounds=4, pin=~near)
    CW, CH = 896, 832
    atlas.room('cape', CW, CH)
    r = np.random.default_rng(8)
    tips = [((i + 0.5) / 13, 0.086, 0.13 + 0.05 * r.random(), 0.2 * (r.random() - 0.5)) for i in range(13)]
    p = Paint(CW, CH, None, trim=SILVER, ratio=0.56)
    p.rect(0, 0, 1, 0.83, NAVY)
    for x, w, h, lean in tips:
        p.path(shard(x, w, h * 0.985, 0.82, lean)[2], fill=NAVY, curve=False)
    a = p.images()[0][..., 3] / 255
    p.rect(0, 0, 1, 1, [(0, 0x0B1434), (0.3, 0x13225A), (0.52, 0x1F4594), (0.7, 0x3C8BD0), (0.82, 0x8FD6F6), (1, 0xE6FAFF)])
    icicles(p, tips, 0.815, (0x8FD6F6, 0x5FB2E6), (0xF2FDFF, 0xA9E6FB), 0.006, 0.5)
    p.gold([(0, 0.8), (1, 0.8)], 0.012)
    p.line([(0, 0.818), (1, 0.818)], 0xFFFFFF, 0.004, glow=0.6, curve=False)
    # 正中間一朵大雪花，外面兩圈
    p.flake(0.5, 0.42, 0.165, STEEL, 0.011, metal=1, rich=2)
    p.flake(0.5, 0.42, 0.158, 0xDDFBFF, 0.0045, glow=0.9, rich=2)
    p.flake(0.5, 0.42, 0.06, 0xBFF4FF, 0.006, glow=0.9, rich=1, turn=math.pi / 6)
    p.ring(0.5, 0.42, 0.19, STEEL, 0.0045, metal=1)
    p.ring(0.5, 0.42, 0.203, STEEL, 0.002, metal=1)
    for k in range(24):
        a_ = k / 24 * TAU
        p.dot(0.5 + math.cos(a_) * 0.1965 / p.ratio, 0.42 + math.sin(a_) * 0.1965, 0.0035, 0xDDFBFF, glow=0.8)
    # 星座一樣的連線和飄落的雪
    for s in (-1, 1):
        line = [(0.5 + s * x, y) for x, y in ((0.2, 0.2), (0.3, 0.27), (0.26, 0.37), (0.36, 0.45), (0.3, 0.56), (0.4, 0.66), (0.31, 0.74))]
        p.line(line, 0x9FD9F5, 0.002, glow=0.35, curve=False)
        for i, (x, y) in enumerate(line):
            p.path(star(x, y, 0.014 if i % 2 else 0.02, 4, 0.3, p.ratio), fill=0xEFFFFF, glow=0.8, curve=False)
        p.gold([(0.5 + s * 0.486, 0), (0.5 + s * 0.486, 0.8)], 0.01)
        p.line([(0.5 + s * 0.462, 0), (0.5 + s * 0.462, 0.8)], STEEL, 0.003, metal=1, curve=False)
    for i in range(26):
        x, y = 0.07 + 0.86 * r.random(), 0.6 + 0.2 * r.random() ** 0.7
        p.flake(x, y, 0.012 + 0.016 * r.random(), 0xF4FEFF, 0.003, glow=0.35, rich=1, turn=r.random())
    for i in range(70):
        p.dot(0.05 + 0.9 * r.random(), 0.08 + 0.72 * r.random(), 0.0015 + 0.002 * r.random(), 0xDDF7FF, glow=0.5, alpha=0.9)
    c = Fabric(p)
    x = (np.arange(CW) + 0.5) / CW
    y = ((np.arange(CH) + 0.5) / CH)[:, None]
    fold = 0.5 + 0.5 * np.cos((0.5 - x) * 2 * math.pi * 6.5)
    c.multiply(1 - (1 - fold[None]) * 0.34 * smooth(0.05, 0.4, y) + 0.05, tint=(0.35, 0.42, 0.75)).cut(a).into(atlas, 'cape')
    atlas.place(cape, 'cape')
    stuff.append(cape)

    # ── 白披肩、毛領 ──
    mantle = capelet(whole, 0.075, 1.02, 0.013, folds=8)
    MW, MH = 896, 224
    atlas.room('mantle', MW, MH)
    spec = [((i + 0.5) / 18, 0.064, 0.27 + 0.06 * (i % 2), 0.0) for i in range(18)]
    p = Paint(MW, MH, None, trim=SILVER)
    p.rect(0, 0, 1, 0.7, SNOW)
    for x, w, h, lean in spec:
        p.path(shard(x, w, h * 0.98, 0.68, lean)[2], fill=SNOW, curve=False)
    a = p.images()[0][..., 3] / 255
    p.rect(0, 0, 1, 1, [(0, 0xE4EEFA), (0.5, 0xFFFFFF), (0.7, 0xE6F2FC), (1, SKY)])
    icicles(p, spec, 0.68, (0xF7FCFF, 0xBFDDF4), (0xBDEEFF, 0x7CCDF4), 0.016, 0.35)
    p.rect(0, 0.6, 1, 0.09, NAVY)
    p.gold([(0, 0.6), (1, 0.6)], 0.026)
    p.gold([(0, 0.69), (1, 0.69)], 0.026)
    for i in range(18):
        p.flake((i + 0.5) / 18, 0.46, 0.075, 0x8DBBE6, 0.014, rich=1)
    Fabric(p).multiply(0.84 + 0.18 * np.broadcast_to(0.5 + 0.5 * np.cos((np.arange(MW) + 0.5) / MW * TAU * 8), (MH, MW)), tint=(0.45, 0.58, 0.9)).cut(a).into(atlas, 'mantle')
    atlas.place(mantle, 'mantle')
    stuff.append(mantle)
    half = [(0.034, 1.218, 0.112), (0.078, 1.256, 0.092), (0.122, 1.292, 0.036), (0.112, 1.318, -0.036), (0.062, 1.332, -0.078), (0.0, 1.336, -0.09)]
    ring = np.array(half + [(-x, y, z) for x, y, z in half[-2::-1]])
    from kit import spline

    ring = spline(ring, 26)
    k = np.abs(np.linspace(-1, 1, 26))
    collar = fluffy(fur(ring, lerp(0.044, 0.024, smooth(0.3, 1, k)), 0.036, 380, seed=2, sag=0.45, fat=0.33))
    collar.bind(bone('chest'))
    collar.w[:, bone('chest')], collar.w[:, bone('neck')] = 0.8, 0.2
    stuff.append(collar)
    # 領口的雪花、兩邊垂下來的銀鍊
    at = np.array([0, 1.212, whole.reach((0, 1.212, -0.01), (0, 0, 1)) - 0.01 + 0.045])
    stuff.append(silver(flake(0.052, 0.085).move(offset=at)).bind(bone('chest')))
    stuff.append(stone(crystal(0.015, 0.044, 6).move(offset=at + [0, 0, 0.012])).bind(bone('chest')))
    for m in (fluffy(fur(cuff(rig, dress_v(top, atlas), 'L', 0.975, 0.82), 0.02, 0.018, 110, closed=True, seed=5, sag=0.1, fat=0.4, sides=6)).bind(bone('foreL')),):
        stuff += [m, m.mirrored(rig)]

    # 左肩的冰：從披肩裡長出來
    seat = np.array([0.128, 1.268, -0.012])
    pad = silver(bead(seat, 0.036, 10, 0.6), 0.6)
    spikes = ice(shards([(seat, (0.75, 0.75, 0.05), 0.022, 0.19), (seat + [0.012, -0.006, 0.026], (0.95, 0.42, 0.45), 0.017, 0.13), (seat + [0.004, 0.0, -0.028], (0.7, 0.72, -0.6), 0.018, 0.15), (seat + [-0.026, 0.008, 0.02], (0.2, 1.0, 0.25), 0.015, 0.12), (seat + [-0.022, 0.004, -0.024], (0.25, 0.95, -0.35), 0.013, 0.1), (seat + [0.024, -0.012, -0.004], (1.0, 0.1, -0.1), 0.014, 0.1)]))
    for m in (pad, spikes):
        m.bind(bone('shoulderL'))
        m.w[:, bone('shoulderL')], m.w[:, bone('upperL')] = 0.6, 0.4
        stuff.append(m)
    seat = seat * [-1, 1, 1]
    small = ice(shards([(seat, (-0.7, 0.75, 0.05), 0.016, 0.11), (seat + [-0.01, -0.004, 0.024], (-0.9, 0.45, 0.4), 0.012, 0.08), (seat + [0, 0, -0.024], (-0.7, 0.65, -0.55), 0.013, 0.085)]))
    for m in (silver(bead(seat, 0.03, 10, 0.6), 0.6), small):
        m.bind(bone('shoulderR'))
        m.w[:, bone('shoulderR')], m.w[:, bone('upperR')] = 0.6, 0.4
        stuff.append(m)

    # ── 冰晶頭冠 ──
    centre = lambda y: (0.0, -0.012)
    band = around(scalp, centre, [1.548, 1.53], 0.009, nu=36, shape=lambda u, v: 0.022 * np.cos((u - 0.5) * TAU), soft=6)
    path = band.p[:36]
    crown = [silver(tube(path, 0.0075, 6, closed=True, flat=0.8)), silver(tube(path - [0, 0.017, 0], 0.004, 5, closed=True))]
    spec = []
    for i in range(36):
        # 正前方最高、往旁邊越來越短，後面一圈小的
        f = abs(i - 18) / 18
        if i % 2 or f > 0.98:
            continue
        o = unit(path[i] - [0, path[i][1], -0.012])
        h = 0.03 + 0.105 * math.exp(-((f / 0.2) ** 2)) + 0.07 * math.exp(-(((f - 0.42) / 0.1) ** 2)) + 0.03 * (i % 4 == 0)
        spec.append((path[i], o * 0.42 + [0, 1, 0], 0.008 + 0.045 * h, h * 1.25))
    crown.append(ice(shards(spec)))
    # 兩側往後掃的冰翼
    for s in (-1, 1):
        at = path[18 + s * 9]
        spec = [(at + [0, -0.004, -0.004 * j], (s * (0.62 - 0.05 * j), 0.62 + 0.14 * j - 0.02 * j * j, -0.45 - 0.16 * j), 0.0165 - 0.0014 * j, 0.2 - 0.03 * j) for j in range(4)]
        crown.append(ice(shards(spec)))
        crown.append(silver(bead(at, 0.021, 8, 1.0), 0.6))
    crown.append(stone(crystal(0.014, 0.05, 6).move(offset=path[18] + [0, -0.012, 0.012])))
    for m in crown:
        stuff.append(m.bind(bone('head')))

    # ── 法杖：銀和深藍的杖身，雪花環中間一支冰槍 ──
    staff = [use(tube([(0, -0.9, 0), (0, -0.4, 0), (0, 0.1, 0), (0, 0.56, 0)], 0.0112, 8), 'pole', 0.7)]
    staff.append(use(tube([(0, -0.1, 0), (0, 0, 0), (0, 0.1, 0)], 0.0142, 8), 'deep', 0.5))
    # 杖身上纏著一條銀線
    a = np.linspace(0, TAU * 5, 90)
    staff.append(silver(tube(np.stack([np.cos(a) * 0.0125, np.linspace(0.16, 0.54, 90), np.sin(a) * 0.0125], 1), 0.0028, 4), 0.2))
    for y, r in ((-0.12, 0.018), (0.13, 0.018), (-0.5, 0.016)):
        staff.append(silver(lathe([(0.011, 0.012), (r, 0.008), (r + 0.003, 0), (r, -0.008), (0.011, -0.012)], 10, (0, y, 0))))
    staff.append(ice(upright(crystal(0.02, 0.2, 6)).move(offset=(0, -0.9, 0), matrix=np.diag([1, -1, -1]))))
    staff.append(silver(lathe([(0.0, 0.07), (0.013, 0.055), (0.02, 0.03), (0.016, 0.0), (0.011, -0.05)], 10, (0, 0.55, 0))))
    staff.append(silver(flake(0.165, 0.05, hub=0).move(offset=(0, 0.735, -0.006)), 0.8))
    t = np.linspace(0, TAU, 49)[:-1]
    for r, w in ((0.1, 0.0065), (0.115, 0.003)):
        staff.append(silver(tube(np.stack([np.cos(t) * r, 0.735 + np.sin(t) * r, 0 * t - 0.004], 1), w, 6, closed=True, up=(0, 0, 1)), 0.6))
    spec = []
    for k in range(6):
        a = k * math.pi / 3 + math.pi / 6
        d = np.array([math.sin(a), math.cos(a), 0])
        spec.append((np.array([0, 0.735, -0.004]) + d * 0.112, d, 0.011, 0.07))
    staff.append(ice(shards(spec)))
    # 兩片往上收攏的冰刃托著中間那一支
    for s in (-1, 1):
        staff.append(ice(shards([((s * 0.016, 0.585, 0), (s * 0.42, 1, 0), 0.013, 0.12)])))
    wand = rig.add('staff', 'handR', (0, 0, 0))
    for m in staff:
        stuff.append(m.bind(wand))
    gem = crystal(0.033, 0.34, 6)

    # ── 收尾 ──
    parts = [m for m in [*locks, throat, top, *stuff] if len(m.p)]
    for m in parts:
        if m.n is None:
            m.normals()
    worn = [m for m in parts if not m.w[:, wand].any()]
    soft = [collar]
    occlusion([m for m in worn if not any(m is l for l in (*locks, *soft))], [*[m for m in worn if not any(m is l for l in crown)], skin], rays=26)
    push = bumpers(rig)
    for s in 'LR':
        push += [[b_, p_, q_, 0.085, 'cape'] for b_, p_, q_, _, kind in push if kind == 'skirt' and b_.endswith(s)]
        push.append([f'upper{s}', rig.head(f'upper{s}').tolist(), rig.head(f'fore{s}').tolist(), 0.05, 'cape'])
    push += [['hips', [0, 0.95, 0.03], [0, 0.82, 0.0], 0.15, 'cape'], ['hips', [0, 0.8, 0.0], [0, 0.62, -0.025], 0.2, 'cape']]
    return dict(
        rig=rig,
        atlas=atlas,
        parts=[('body', join(*parts)), ('face', skin), ('over', lashes), ('gem', gem)],
        morphs=looks,
        extra=dict(arms=b.arms, staff=dict(tip=0.76, butt=0.98, turn=0.7), pushes=push),
    )


def dress_v(top, atlas):
    """上衣的貼圖座標換回 0～1（找袖口用）"""
    m = top.copy()
    x, y, w, h = atlas.rects['top']
    m.uv = (m.uv * atlas.size - [x, y]) / [w, h]
    return m
