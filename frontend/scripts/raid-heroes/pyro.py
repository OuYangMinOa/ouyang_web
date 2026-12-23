"""炎術士：酒紅和黑的火焰魔女。大帽子、火舌披肩、前短後長的裙襬、新月法杖"""
import math

import numpy as np

from base import Base
from body import face, luma, ramp
from kit import TAU, Atlas, Mesh, Skin, basis, grid, join, lerp, slab, smooth, spline, tube, turn, unit
from tailor import GOLD, Fabric, Paint, along, drape, edge, fit, flame, flames, hang, noise, occlusion, over, posmap, star
from wardrobe import ARMS, around, bead, bumpers, crystal, dress, fold_light, hair, hands, lathe, leg_line, legs, neck, palette, without

INK, WINE, BLOOD, RED, EMBER, FIRE, SUN = 0x1B0B17, 0x3A0F20, 0x7A1426, 0xB3202B, 0xF0561D, 0xFF8A2B, 0xFFD36B
#: 裙子從這裡開始
WAIST = 1.0


def hem(u):
    """整件裙襬最低到哪：前面短、後面長"""
    return lerp(0.6, 0.27, smooth(0.3, 1.0, np.abs(u - 0.5) * 2))


def flare(u, y, out=0.0):
    """裙子的外型：u 繞一圈（0.5 是正前方），高度 y"""
    a = (u - 0.5) * TAU
    t = np.maximum(WAIST - y, 0) / 0.38
    side = 0.092 + 0.215 * t**0.72
    depth = np.where(np.cos(a) > 0, 0.112 + 0.15 * t**0.8, 0.07 + 0.25 * t**0.72)
    r = 1 / np.sqrt((np.sin(a) / side) ** 2 + (np.cos(a) / depth) ** 2) + out
    return np.stack([np.sin(a) * r, y + 0 * a, 0.012 + np.cos(a) * r], -1)


def make():
    b = Base('HairSample_Female', 1.6, 1.08)
    rig, atlas = b.rig, Atlas()
    bone = rig.__getitem__

    # ── 臉、頭髮、手 ──
    skin, lashes, looks = face(
        b,
        atlas,
        iris=lambda c, x, y: ramp(np.clip(luma(c) * 1.7, 0, 1), [(0, 0x3A1206), (0.25, 0xA8480C), (0.55, 0xF79A1E), (1, 0xFFEFA0)]),
        brow=lambda c, x, y: np.ones_like(c) * [0.42, 0.09, 0.07],
    )
    root = np.array([rig.head('hair0_0'), rig.head('hair5_0')])
    tails = [bone(f'hair{k}_{i}') for k in (0, 5) for i in (0, 1)]

    def longer(m):
        """雙馬尾拉長、往外蓬一點"""
        k = m.w[:, tails].sum(1)
        o = np.where((m.p[:, :1] > 0) == (root[0, 0] > 0), root[:1], root[1:])
        d = m.p - o
        down = smooth(0.02, 0.4, -d[:, 1])[:, None]
        far = d * np.stack([1.12 + 0.35 * down[:, 0], 1.0 + 0.62 * down[:, 0], 1.12 + 0.3 * down[:, 0]], 1) + np.stack([np.sign(o[:, 0]) * 0.05 * down[:, 0], 0 * down[:, 0], -0.02 * down[:, 0]], 1)
        m.p = o * k[:, None] + far * k[:, None] + m.p * (1 - k[:, None])

    crown = np.array([0, 1.545, 0.0])
    locks = hair(
        b,
        atlas,
        {'Hair1': (384, 768)},
        [(0, 0x3A0A12), (0.3, 0x861A22), (0.6, 0xB9322A), (0.86, 0xE0603A), (1, 0xFFA868)],
        tips=(0.42, [(0, 0xA03018), (0.4, 0xE5682A), (0.75, 0xF99E3C), (1, 0xFFDD90)]),
        drop=('hair1_0', 'hair6_0'),
        glow=0.35,
        move=longer,
    )
    # 帽子裡面的頭髮不要：帽簷以上
    locks = [m.pick((m.p[:, 1][m.f] < 1.572).any(1)) for m in locks]
    for k in (0, 5):
        for s in rig.springs:
            if s['bones'][0] == bone(f'hair{k}_0'):
                # 骨頭也跟著拉長
                a, t = rig.heads[s['bones'][0]], np.array([np.sign(rig.heads[s['bones'][0]][0]) * 0.27, 1.02, -0.05])
                rig.heads[s['bones'][1]] = lerp(a, t, 0.45) + [np.sign(a[0]) * 0.03, 0, 0]
                s.update(tail=t, stiff=70, drag=5, gravity=26, wind=7, kind='hair')
    palm = hands(b, atlas, (256, 256))
    throat = neck(b, atlas, (160, 128), 1.27)

    # ── 上衣：底模的洋裝重新上色，皺褶留著 ──
    top = dress(b)
    lo, hi = top.uv.min(0), top.uv.max(0)
    top.uv = (top.uv - lo) / (hi - lo)
    W, H = 1216, 528
    atlas.room('top', W, H)
    light = fold_light(b.skins['Tops'].crop([int(x * 2048) for x in (*lo, *hi)]).resize((W, H)))
    p = Paint(W, H, WINE)
    p.rect(0, 0, 1, 1, [(0, 0x2A0D1B), (0.55, 0x43111F), (1, 0x5A1424)])
    for x0, x1 in ((0.0, 0.258), (0.742, 1.0)):
        w = x1 - x0
        y = lambda v: v
        # 袖口：往上燒的火焰
        p.rect(x0, 0.62, w, 0.38, [(0, BLOOD, 0), (0.45, BLOOD), (1, RED)], box=(0, 0.62, 0, 1))
        r = np.random.default_rng(int(x0 * 9) + 2)
        for i in range(8):
            h, lean = 0.13 + 0.1 * r.random(), 0.3 * (r.random() - 0.5)
            p.path(flame(x0 + w * (i + 0.5) / 8, w / 7, h, lean, 0.83), fill=0xC8351F, line=GOLD, width=0.006, glow=0.08)
            p.path(flame(x0 + w * (i + 0.5) / 8, w / 14, h * 0.5, lean, 0.83), fill=FIRE, glow=0.4)
        p.gold([(x0, 0.838), (x1, 0.838)], 0.018)
        p.gold([(x0, 0.975), (x1, 0.975)], 0.022)
        p.gold([(x0, 0.2), (x1, 0.2)], 0.008)
        for i in range(9):
            p.path(star(x0 + w * (i + 0.5) / 9, 0.907, 0.03, 4, 0.4, p.ratio), fill=GOLD, metal=1, curve=False)
    cloth = Fabric(p)
    pos, nor, on = posmap(top, W, H)
    # 前胸：照正面的樣子畫好再投影上去
    q = Paint(512, 576, None)
    q.path([(0.3, 0.02), (0.7, 0.02), (0.63, 0.5), (0.585, 1.0), (0.415, 1.0), (0.37, 0.5)], fill=[(0, RED), (0.6, BLOOD), (1, 0x5A1020)], close=True, curve=False)
    for i in range(7):
        y0 = 0.26 + i * 0.1
        half = np.interp(y0, [0, 0.5, 1], [0.2, 0.13, 0.085])
        q.line([(0.5 - half, y0), (0.5 + half, y0 + 0.085)], 0x1B0B17, 0.012, curve=False)
        q.line([(0.5 + half, y0), (0.5 - half, y0 + 0.085)], 0x1B0B17, 0.012, curve=False)
    for s in (-1, 1):
        q.gold([(0.5 + s * 0.2, 0.02), (0.5 + s * 0.13, 0.5), (0.5 + s * 0.085, 1.0)], 0.02, curve=True)
        q.line([(0.5 + s * 0.27, 0.05), (0.5 + s * 0.23, 0.45), (0.5 + s * 0.16, 1.0)], GOLD, 0.006, metal=1)
        q.path([(0.5 + s * x, y) for x, y in ((0.31, 0.36), (0.42, 0.28), (0.4, 0.4), (0.5, 0.42), (0.4, 0.5), (0.3, 0.48))], fill=GOLD, metal=1)
    u, v = (pos[..., 0] + 0.15) / 0.3, (1.3 - pos[..., 1]) / 0.33
    body_part = (np.abs((np.arange(W) + 0.5) / W - 0.5) < 0.241)[None] & on
    over(cloth, q, u, v, where=smooth(0.0, 0.25, nor[..., 2]) * body_part)
    # 背後：一朵大火焰
    q = Paint(512, 576, None)
    for i, (x, y, w, h, c, g) in enumerate(((0.5, 0.86, 0.5, 0.66, EMBER, 0.15), (0.5, 0.86, 0.3, 0.44, FIRE, 0.4), (0.5, 0.86, 0.14, 0.24, SUN, 0.8))):
        q.path(flame(x, w, h, 0.12, y), fill=c, line=GOLD if i == 0 else None, width=0.012, glow=g)
    over(cloth, q, 1 - u, v, where=smooth(0.0, 0.25, -nor[..., 2]) * body_part)
    # 領口、肩線的金邊
    ring = np.exp(-(((pos[..., 1] - 1.302) / 0.0045) ** 2)) * body_part * (np.abs(pos[..., 0]) < 0.07)
    g = Paint(8, 8, GOLD, metal=1)
    over(cloth, g, np.full((H, W), 0.5), np.full((H, W), 0.5), where=np.clip(ring * 1.6, 0, 1))
    cloth.multiply(light, tint=(0.42, 0.3, 0.5)).into(atlas, 'top')
    atlas.place(top, 'top')
    body = Skin(join(without(rig, b.parts['Body'], ARMS), without(rig, top, ARMS)))
    whole = Skin(join(b.parts['Body'].copy(), top.copy()))

    # ── 純色的零件 ──
    use = palette(
        atlas,
        'metal',
        (64, 256),
        {'gold': (GOLD, 1), 'dark': (0x6E4416, 0.8), 'black': (0x1A0D16, 0.15), 'leather': (0x4A1D1C,), 'red': (0xC3202C, 0.35), 'gem': (0xFF5A1E, 0.2, 0.9), 'hot': (0xFFC04A, 0, 1.0), 'wood': (0x2B1218, 0.1)},
    )
    gold = lambda m, line=0.5: use(m, 'gold', line)
    stuff = []

    # ── 褲襪、靴子 ──
    tw, th = 640, 512
    atlas.room('tights', tw // 2, th)
    p = Paint(tw // 2, th, 0x1E0E19)
    p.rect(0, 0, 1, 1, [(0, 0x2A1220), (0.45, 0x1E0E19), (1, 0x170A13)])
    # 外側一道往上竄的火紋
    for i in range(5):
        p.path(flame(0.75 / 1.08, 0.2 - i * 0.012, 0.2, 0.2 * (-1) ** i, 0.92 - i * 0.14), line=EMBER, width=0.007, glow=0.5)
    p.line([(0.02, 0.0), (0.02, 1)], 0x3C1A28, 0.006)
    t = Fabric(p)
    x = (np.arange(tw // 2) + 0.5) / (tw // 2) * 1.08
    t.multiply(np.broadcast_to(0.72 + 0.4 * np.exp(-(((x - 0.5) / 0.2) ** 2)), (th, tw // 2)), tint=(0.5, 0.4, 0.6))
    t.into(atlas, 'tights')
    for half in legs(b, 0.99):
        atlas.place(half, 'tights')
        stuff.append(half)
    shoes = b.parts['Shoes'].copy()
    atlas.room('shoes', 224, 224)
    l = fold_light(b.skins['Shoes'])
    from PIL import Image

    sole = Fabric(Paint(224, 224, 0x2A101C, metal=0.12))
    sole.multiply(np.asarray(Image.fromarray((l * 255).astype(np.uint8)).resize((224, 224))) / 255 * 0.8 + 0.25, tint=(0.4, 0.3, 0.45))
    sole.into(atlas, 'shoes')
    atlas.place(shoes, 'shoes')
    stuff.append(shoes)
    left = Skin(b.parts['Body'].pick((b.parts['Body'].p[:, 0][b.parts['Body'].f] > 0.0).all(1)))
    line = leg_line(rig)
    atlas.room('boot', 512, 192)
    p = Paint(512, 192, 0x2A101C, metal=0.1)
    p.rect(0, 0, 1, 1, [(0, 0x54182A), (0.3, 0x34121F), (1, 0x22101A)], metal=0.1)
    p.gold([(0, 0.2), (1, 0.2)], 0.04)
    p.gold([(0, 0.94), (1, 0.94)], 0.05)
    for i in range(5):
        y = 0.32 + i * 0.12
        p.line([(0.46, y), (0.54, y + 0.09)], GOLD, 0.022, metal=1, curve=False)
        p.line([(0.54, y), (0.46, y + 0.09)], GOLD, 0.022, metal=1, curve=False)
    for x in (0.12, 0.3, 0.7, 0.88):
        p.path(flame(x, 0.1, 0.5, 0.15, 0.9), fill=RED, line=GOLD, width=0.012, glow=0.1)
        p.path(flame(x, 0.045, 0.26, 0.1, 0.9), fill=FIRE, glow=0.5)
    Fabric(p).multiply(0.75 + 0.3 * noise(512, 192, 40, 4), tint=(0.5, 0.4, 0.55)).into(atlas, 'boot')
    ys = [0.345, 0.335, 0.3, 0.26, 0.22, 0.18, 0.145, 0.12]
    shaft = around(left, line, ys, lambda u, v: 0.008 + 0.012 * (1 - v) ** 3 + 0.004 * v, nu=22, shape=lambda u, v: (1 - v) ** 2 * 0.045 * (np.abs(u - 0.5) * 2 - 0.55) * -1)
    left.dress(shaft, 2)
    rim = gold(edge(shaft, lambda m: m, 0.0055, 5, at=along(shaft, 0, 0, v=0)[:-1], closed=True))
    atlas.place(shaft, 'boot')
    for m in (shaft, rim):
        stuff += [m, m.mirrored(rig)]

    # ── 束腰、扣環 ──
    atlas.room('corset', 512, 128)
    p = Paint(512, 128, 0x1C0D18, metal=0.1)
    p.rect(0, 0, 1, 1, [(0, 0x3A1522), (0.5, 0x200E19), (1, 0x2E1020)], metal=0.1)
    for i in range(24):
        x = (i + 0.5) / 24
        p.line([(x, 0.1), (x, 0.9)], GOLD if i % 3 == 0 else 0x5C2434, 0.02 if i % 3 == 0 else 0.014, metal=1 if i % 3 == 0 else 0, curve=False)
    p.rect(0.44, 0, 0.12, 1, BLOOD)
    for y in (0.07, 0.93):
        p.gold([(0, y), (1, y)], 0.07)
    Fabric(p).into(atlas, 'corset')
    dip = lambda u, v: (1 - v) * 0.02 * np.cos((u - 0.5) * TAU * 2) - v * 0.02 * np.maximum(np.cos((u - 0.5) * TAU), 0) ** 6
    corset = around(body, lambda y: (0, 0.012), [1.09, 1.065, 1.035, 1.005, 0.978], lambda u, v: 0.007 + 0.004 * v, nu=40, shape=dip, soft=3)
    body.dress(corset, 3)
    for v in (0, 1):
        stuff.append(gold(edge(corset, lambda m: m, 0.0045, 5, at=along(corset, 0, 0, v=v)[:-1], closed=True)))
    atlas.place(corset, 'corset')
    stuff.append(corset)
    front = body.reach((0, 1.03, 0.012), (0, 0, 1)) + 0.012 + 0.016
    buckle = slab(np.array(flame(0, 0.075, 0.1, 0.12, 0.0))[:, :] * [1, -1], 0.014, 0.004).move(offset=(0, 0.985, front))
    stone = crystal(0.013, 0.034, 6).move(offset=(0.0, 1.015, front + 0.008))
    for m, key in ((buckle, 'gold'), (stone, 'gem')):
        stuff.append(use(m, key, 0.6).bind(bone('spine')))

    # ── 裙子：三層共用同一圈骨頭 ──
    cols, rows = (np.arange(11) + 0.5) / 11, [0.03, 0.34, 0.67, 1.0]
    master = lambda u, v: flare(u, WAIST - (WAIST - hem(u)) * v)
    chains = []
    for i, u in enumerate(cols):
        back = abs(u - 0.5) * 2
        chains.append(rig.chain(f'skirt{i}_', 'hips', [master(np.array(u), np.array(v)) for v in rows], stiff=lerp(110, 75, back), drag=7, gravity=26, wind=lerp(3.0, 4.6, back), radius=0.012, kind='skirt', limit=55))

    def layer(m, u, y):
        """照高度對到共用的骨頭"""
        hang(m, u % 1, np.clip((WAIST - y) / (WAIST - hem(u % 1)), 0, 1), cols, rows, chains, bone('hips'), True)
        return m

    # 裡面的百褶裙（被長尾蓋住的地方往裡收，走路時才不會戳出來）
    front_only = lambda u: 1 - smooth(0.32, 0.5, np.abs(u % 1 - 0.5) * 2)

    def pleats(u, v):
        y = lerp(0.992, 0.655, v)
        k = (u * 22) % 1
        fold = (np.where(k < 0.72, k / 0.72, (1 - k) / 0.28) - 0.5) * 0.026 * smooth(0, 0.5, v)
        return flare(u, y, -0.012 + fold * front_only(u) - 0.03 * (1 - front_only(u)) * v)

    us = np.unique(np.concatenate([(np.arange(22) + o) / 22 for o in (0, 0.36, 0.72)] + [[1.0]]))
    inner = grid(1, 1, pleats, us=us, vs=np.linspace(0, 1, 5))
    layer(inner, inner.uv[:, 0], inner.p[:, 1])
    atlas.room('inner', 768, 160)
    p = Paint(768, 160, BLOOD)
    p.rect(0, 0, 1, 1, [(0, 0x4A0E1C), (0.7, 0x9A1A28), (1, 0xB8242C)])
    for i in range(22):
        p.rect((i + 0.72) / 22, 0, 0.28 / 22, 1, [(0, 0x3A0A16), (1, 0x5E101E)])
    p.gold([(0, 0.86), (1, 0.86)], 0.035)
    p.gold([(0, 0.95), (1, 0.95)], 0.05)
    Fabric(p).into(atlas, 'inner')
    atlas.place(inner, 'inner')
    stuff.append(inner)

    # 襯裙：黑色蕾絲的荷葉邊
    def frill(u, v):
        y = lerp(0.672, 0.612, v) + 0.006 * np.cos(u * TAU * 34) * v
        k = front_only(u)
        return flare(u, y, -0.012 + (0.016 * np.sin(u * TAU * 34) * v + 0.01 * v) * k - 0.036 * (1 - k))

    ruffle = grid(136, 2, frill)
    layer(ruffle, ruffle.uv[:, 0], ruffle.p[:, 1])
    atlas.room('lace', 512, 48)
    p = Paint(512, 48, None)
    p.rect(0, 0, 1, 0.72, 0x2A0F1C)
    for i in range(34):
        x = (i + 0.5) / 34
        p.dot(x, 0.7, 0.24, 0x2A0F1C).dot(x, 0.7, 0.09, GOLD, metal=1)
        p.dot(x + 0.5 / 34, 0.4, 0.07, 0x6E2230)
    p.line([(0, 0.12), (1, 0.12)], GOLD, 0.06, metal=1, curve=False)
    Fabric(p).into(atlas, 'lace')
    atlas.place(ruffle, 'lace')
    stuff.append(ruffle.tag(line=0))

    # 外面的長尾：前面敞開，下緣是火舌
    turn_u = lambda s: 0.63 + 0.74 * s

    def tail(s, v):
        u = turn_u(s)
        w = np.abs((u % 1) - 0.5) * 2
        low = hem(u % 1) + 0.0
        y = lerp(0.998, low, v)
        t = smooth(0.05, 0.8, v)
        fold = 0.02 * np.cos(s * TAU * 7) * t + 0.008 * np.cos(s * TAU * 15 + 1) * t
        # 前緣往外翻
        curl = 0.03 * (np.exp(-((s / 0.06) ** 2)) + np.exp(-(((1 - s) / 0.06) ** 2))) * t
        return flare(u % 1, y, 0.012 + fold + curl)

    coat = grid(64, 9, tail, vs=np.array([0, 0.08, 0.2, 0.33, 0.46, 0.59, 0.71, 0.82, 0.92, 1.0]))
    layer(coat, turn_u(coat.uv[:, 0]), coat.p[:, 1])
    CW, CH = 1216, 560
    atlas.room('coat', CW, CH)
    p = Paint(CW, CH, None)
    # 下緣：一條一條的火舌（剪空）
    r = np.random.default_rng(5)
    tongues = []
    for i in range(17):
        x, w, h = (i + 0.5) / 17, 0.098, 0.24 + 0.16 * r.random()
        tongues.append((x, w, h, 0.5 * (r.random() - 0.5)))
    p.rect(0, 0, 1, 0.76, INK)
    for x, w, h, lean in tongues:
        p.path(flame(x, w, -h * 0.98, lean, 0.745), fill=INK)
    # 顏色照高度漸層：黑 → 酒紅 → 火紅 → 橘
    a = p.images()[0][..., 3] / 255
    p.rect(0, 0, 1, 1, [(0, 0x1E0C18), (0.3, 0x3C1020), (0.55, 0x7E1826), (0.76, 0xB8301F), (0.9, 0xE8591F), (1, 0xFF9A33)])
    r = np.random.default_rng(11)
    for x, w, h, lean in tongues:
        p.path(flame(x, w * 0.99, -h * 0.97, lean, 0.745), line=GOLD, width=0.007, metal=1)
        p.path(flame(x, w * 0.42, -h * 0.6, lean, 0.76), fill=0xFF9A30, glow=0.45)
    # 往上竄的火紋、金線刺繡
    for i in range(14):
        x, h = (i + 0.5) / 14, 0.26 + 0.2 * r.random()
        lean = 0.5 * (r.random() - 0.5)
        p.path(flame(x, 0.085, h, lean, 0.7), fill=[(0, EMBER, 0.0, 0.1), (1, EMBER, 0.85, 0.3)], box=(0, 0.7 - h, 0, 0.7))
        p.path(flame(x, 0.085, h, lean, 0.7), line=GOLD, width=0.0045, metal=1)
        p.path(flame(x, 0.04, h * 0.5, lean, 0.7), fill=FIRE, glow=0.5)
    p.gold([(0, 0.725), (1, 0.725)], 0.012)
    p.line([(0, 0.75), (1, 0.75)], GOLD, 0.004, metal=1, curve=False)
    for i in range(28):
        p.path(star((i + 0.5) / 28, 0.2 + 0.05 * (i % 2), 0.012, 4, 0.35, p.ratio), fill=GOLD, metal=1, curve=False)
    for x in (0.008, 0.992):
        p.gold([(x, 0), (x, 0.8)], 0.012)
    c = Fabric(p)
    x = (np.arange(CW) + 0.5) / CW
    y = ((np.arange(CH) + 0.5) / CH)[:, None]
    fold = 0.5 + 0.5 * np.cos(x * TAU * 7)
    c.multiply(1 - (1 - fold[None]) * 0.42 * smooth(0, 0.35, y) + 0.06, tint=(0.4, 0.28, 0.5)).cut(a).into(atlas, 'coat')
    for u in (0.0, 1.0):
        idx = along(coat, 0, 0, u=u)[1:8]
        stuff.append(gold(edge(coat, lambda m: m, 0.0045, 5, at=idx)))
    atlas.place(coat, 'coat')
    stuff.append(coat)

    # ── 披肩：罩著肩膀，下緣也是火舌 ──
    ang = lambda s: (0.08 + 0.84 * s) * TAU  # 從正前方偏左開始繞到偏右，前面留一道縫

    def cape(s, v):
        a = ang(s)
        c, sn = np.cos(a), np.sin(a)
        side = np.stack([np.interp(v, [0, 0.25, 0.5, 0.75, 1], q) for q in ((0.05, 0.1, 0.15, 0.185, 0.215), (1.315, 1.3, 1.245, 1.165, 1.085))], -1)
        fr = np.stack([np.interp(v, [0, 0.25, 0.5, 0.75, 1], q) for q in ((0.04, 0.082, 0.118, 0.138, 0.15), (1.306, 1.262, 1.205, 1.14, 1.08))], -1)
        bk = np.stack([np.interp(v, [0, 0.25, 0.5, 0.75, 1], q) for q in ((0.056, 0.078, 0.09, 0.1, 0.112), (1.325, 1.285, 1.215, 1.135, 1.045))], -1)
        zz = np.where((c > 0)[..., None], fr, bk)
        k = (sn**2)[..., None]
        ry = side * k + zz * (1 - k)
        rx, rz = side[..., 0], zz[..., 0]
        r = 1 / np.sqrt((sn / rx) ** 2 + (c / rz) ** 2) + 0.007 * np.cos(s * TAU * 9) * v
        return np.stack([sn * r, ry[..., 1], -0.006 + c * r], -1)

    mantle = grid(60, 7, cape)
    fit(mantle, whole, 0.009, rounds=8)
    whole.dress(mantle, 8)
    MW, MH = 1024, 256
    atlas.room('mantle', MW, MH)
    p = Paint(MW, MH, None)
    p.rect(0, 0, 1, 0.68, INK)
    tongues = [((i + 0.5) / 15, 0.086, 0.2 + 0.08 * (i % 2)) for i in range(15)]
    for x, w, h in tongues:
        p.path(flame(x, w, -h, 0.12 if x < 0.5 else -0.12, 0.67), fill=INK)
    a = p.images()[0][..., 3] / 255
    p.rect(0, 0, 1, 1, [(0, 0x4A1222), (0.3, 0x260D19), (0.62, 0x3C1020), (0.82, 0x8E1F22), (1, 0xD9481F)])
    for x, w, h in tongues:
        s = 0.12 if x < 0.5 else -0.12
        p.path(flame(x, w * 0.98, -h * 0.97, s, 0.67), line=GOLD, width=0.014, metal=1)
        p.path(flame(x, w * 0.4, -h * 0.5, s, 0.68), fill=EMBER, glow=0.3)
        p.path(star(x, 0.44, 0.045, 4, 0.3, p.ratio), fill=GOLD, metal=1, curve=False)
        p.dot(x + 0.5 / 15, 0.5, 0.016, GOLD, metal=1)
    p.gold([(0, 0.6), (1, 0.6)], 0.028)
    p.gold([(0, 0.06), (1, 0.06)], 0.03)
    Fabric(p).multiply(0.8 + 0.25 * np.broadcast_to(0.5 + 0.5 * np.cos((np.arange(MW) + 0.5) / MW * TAU * 9), (MH, MW)), tint=(0.45, 0.32, 0.5)).cut(a).into(atlas, 'mantle')
    for u in (0.0, 1.0):
        stuff.append(gold(edge(mantle, lambda m: m, 0.0045, 5, at=along(mantle, 0, 0, u=u)[:6])))
    atlas.place(mantle, 'mantle')
    stuff.append(mantle)

    # 立領：後面高、往外翻，紅色的內裡
    def collar(s, v):
        a = (0.1 + 0.8 * s) * TAU
        k = 0.5 - 0.5 * np.cos(a)
        high = 0.004 + 0.07 * smooth(0.32, 0.95, k)
        r = 0.05 + (0.016 + 0.05 * k) * v**1.5
        return np.stack([np.sin(a) * r * 1.05, 1.312 + 0.006 * np.cos(a) * -1 + high * v, -0.012 + np.cos(a) * r], -1)

    ruff = grid(28, 3, collar, vs=np.array([0, 0.35, 0.7, 1.0]), flip=True)
    ruff.bind(bone('neck'))
    ruff.w[:, bone('chest')], ruff.w[:, bone('neck')] = 0.65, 0.35
    stuff.append(gold(edge(ruff, lambda m: m, 0.004, 5, at=np.arange(29) + 29 * 3)))
    stuff.append(ruff)
    # 領口的寶石
    z = whole.reach((0, 1.285, -0.01), (0, 0, 1)) - 0.01
    for m, key in ((slab(star(0, 0, 0.034, 8, 0.62), 0.01, 0.003).move(offset=(0, 1.283, z + 0.012)), 'gold'), (crystal(0.014, 0.036, 6).move(offset=(0, 1.283, z + 0.02)), 'gem')):
        stuff.append(use(m, key, 0.6).bind(bone('chest')))

    # ── 背後的蝴蝶結 ──
    atlas.room('ribbon', 128, 512)
    p = Paint(128, 512, RED)
    p.rect(0, 0, 1, 1, [(0, 0x8C1626), (0.5, 0xC2262C), (0.85, 0xF0561D), (1, 0xFFA63A)])
    p.gold([(0.07, 0), (0.07, 1)], 0.018)
    p.gold([(0.93, 0), (0.93, 1)], 0.018)
    for i in range(3):
        p.path(flame(0.5, 0.6, 0.16, 0.1, 0.98 - i * 0.15), fill=0xFFC04A if i == 0 else None, line=GOLD, width=0.01, glow=0.4 if i == 0 else 0)
    Fabric(p).into(atlas, 'ribbon')
    knot = np.array([0, 0.99, -0.1])
    bow = []
    for s in (-1, 1):

        def loop(u, v, s=s):
            a = v * TAU
            x = s * (0.012 + 0.075 * (1 - np.cos(a)) * (0.75 + 0.25 * np.cos(a * 0.5)))
            y = 0.052 * np.sin(a) * (1 - 0.25 * np.cos(a)) + 0.012 * (1 - np.cos(a))
            z = (u - 0.5) * (0.03 + 0.055 * (0.5 - 0.5 * np.cos(a)))
            return np.stack([x, y + z * 0.35, -0.012 + z * 0.9 - 0.02 * (1 - np.cos(a))], -1)

        m = grid(3, 14, loop, flip=s < 0)
        m.uv[:, 1] = 0.1 + 0.4 * np.abs(m.uv[:, 1] * 2 - 1)
        atlas.place(m, 'ribbon')
        m.p += knot
        bow.append(m.bind(bone('hips')))
    bow.append(gold(bead(knot + [0, 0.004, -0.018], 0.024, 8, 0.9)).bind(bone('hips')))
    stuff += bow
    for i, s in enumerate((-1, 1)):

        def streamer(u, v, s=s):
            x = s * (0.015 + 0.11 * v + 0.02 * np.sin(v * 7)) + (u - 0.5) * (0.035 + 0.03 * v)
            y = 0.985 - 0.62 * v - np.abs(u - 0.5) * 0.05 * smooth(0.9, 1, v) * -1
            back = flare(np.full(np.shape(v), 0.0), 0.985 - 0.62 * v)[..., 2]
            return np.stack([x, y, back - 0.035 - 0.012 * np.cos(v * 9 + s)], -1)

        m, _ = drape(rig, f'bow{i}_', 'hips', streamer, 2, 12, [0.5], [0.0, 0.25, 0.5, 0.75, 1.0], stiff=22, drag=5, gravity=55, wind=7, radius=0.01, kind='skirt')
        atlas.place(m.flip(), 'ribbon')
        stuff.append(m)

    # ── 帽子 ──
    tilt = turn((1, 0, 0), -0.16) @ turn((0, 0, 1), 0.07)
    hat = []

    def brim(u, v):
        a = (u - 0.5) * TAU
        r0 = 0.128
        r1 = 0.335 + 0.02 * np.cos(a * 3 + 0.6) + 0.02 * np.cos(a)
        r = lerp(r0, r1, v)
        y = 0.012 - 0.05 * v**1.6 + 0.045 * v**2 * np.sin(a * 2 + 0.5) + 0.018 * v**2 * np.cos(a * 5) - 0.02 * v**2 * np.cos(a)
        return np.stack([np.sin(a) * r, y, np.cos(a) * r * 1.02], -1)

    top_side = grid(64, 6, brim)
    under = grid(64, 6, lambda u, v: brim(u, v) - [0, 0.006, 0], flip=True)
    BW, BH = 1024, 160
    atlas.room('brim', BW, BH)
    p = Paint(BW, BH, 0x22101C)
    p.rect(0, 0, 1, 1, [(0, 0x1C0C17), (0.55, 0x3A1220), (1, 0x7A1826)])
    flames(p, 0.86, 26, 0.42, None or EMBER, glow=0.22, seed=4)
    for i in range(26):
        p.path(flame((i + 0.5) / 26, 0.045, 0.45, 0.2 * (-1) ** i, 0.86), line=GOLD, width=0.02, metal=1)
    flames(p, 0.86, 26, 0.18, FIRE, glow=0.55, seed=4)
    p.gold([(0, 0.88), (1, 0.88)], 0.05)
    Fabric(p).into(atlas, 'brim')
    atlas.room('under', BW, 80)
    p = Paint(BW, 80, RED)
    p.rect(0, 0, 1, 1, [(0, 0x3E0C18), (0.6, 0x8E1A26), (1, 0xC4342A)])
    for i in range(48):
        p.line([((i + 0.5) / 48, 0.05), ((i + 0.5) / 48, 0.95)], 0x5E101E, 0.03, curve=False)
    p.gold([(0, 0.9), (1, 0.9)], 0.07)
    Fabric(p).into(atlas, 'under')
    lip = gold(edge(top_side, lambda m: m, 0.0065, 6, at=along(top_side, 0, 0, v=1)[:-1], closed=True))
    atlas.place(top_side, 'brim')
    atlas.place(under, 'under')
    atlas.place(ruff, 'under', u=(0, 0.5), v=(0.15, 0.84))
    hat += [top_side, under, lip]
    # 帽身：往後彎、有折痕，尖端垂下來
    spine = spline([(0, 0, 0), (0.0, 0.085, 0.0), (0.004, 0.165, -0.018), (0.02, 0.235, -0.062), (0.05, 0.275, -0.125), (0.085, 0.27, -0.195), (0.11, 0.22, -0.245)], 22)
    rad = np.interp(np.linspace(0, 1, 22), [0, 0.12, 0.3, 0.45, 0.6, 0.8, 1], [0.13, 0.112, 0.088, 0.066, 0.046, 0.024, 0.006])
    crease = 1 + 0.07 * np.sin(np.linspace(0, 1, 22) * 34) * smooth(0.15, 0.4, np.linspace(0, 1, 22))
    cone = tube(spine, rad * crease, 20, up=(0, 0, 1), caps=False)
    # 帽身的底要跟帽簷一樣是平的橢圓
    cone.p[:21, 1] = 0.006
    atlas.room('cone', 512, 384)
    p = Paint(512, 384, 0x24101C)
    p.rect(0, 0, 1, 1, [(0, 0x8A1C28), (0.4, 0x34121F), (1, 0x2A101C)])
    for k in range(7):
        p.path(flame((k + 0.5) / 7, 0.1, 0.24, 0.2, 0.86), line=GOLD, width=0.008, metal=1)
        p.path(flame((k + 0.5) / 7, 0.045, 0.12, 0.15, 0.86), fill=EMBER, glow=0.35)
        p.path(star(k / 7, 0.55, 0.026, 4, 0.3, p.ratio), fill=GOLD, metal=1, curve=False)
    Fabric(p).multiply(0.72 + 0.4 * noise(512, 384, 90, 8), tint=(0.45, 0.32, 0.5)).into(atlas, 'cone')
    cone.uv[:, 1] = 1 - cone.uv[:, 1]
    atlas.place(cone, 'cone')
    hat.append(cone)
    band = grid(36, 2, lambda u, v: np.stack([np.sin((u - 0.5) * TAU) * (0.1335 - 0.006 * (1 - v)), 0.052 - 0.04 * v, np.cos((u - 0.5) * TAU) * (0.1335 - 0.006 * (1 - v))], -1))
    atlas.place(band, 'corset', v=(0, 1))
    hat.append(band)
    clasp = slab(star(0, 0, 0.036, 4, 0.55, turn=math.pi / 4), 0.012, 0.004).move(offset=(0, 0.035, 0.142))
    ruby = crystal(0.016, 0.044, 6).move(offset=(0, 0.035, 0.15))
    hat += [use(clasp, 'gold', 0.6), use(ruby, 'gem', 0.6)]
    # 側邊三根火焰羽毛
    atlas.room('plume', 128, 256)
    p = Paint(128, 256, EMBER)
    p.rect(0, 0, 1, 1, [(0, 0xFFE38A, 1, 0.9), (0.35, 0xFF8A2B, 1, 0.55), (0.75, 0xC22A20, 1, 0.12), (1, 0x5A1020, 1, 0)])
    p.line([(0.5, 0.05), (0.5, 0.98)], 0xFFF0B0, 0.012, glow=0.9)
    for i in range(9):
        for s in (-1, 1):
            p.line([(0.5, 0.95 - i * 0.1), (0.5 + s * 0.42, 0.82 - i * 0.1)], 0xFFC860, 0.006, glow=0.6)
    Fabric(p).into(atlas, 'plume')
    for i, (size, lean, off) in enumerate(((0.27, 0.35, 0.0), (0.21, 0.75, 0.035), (0.17, 0.05, -0.04))):
        q = np.array(flame(0, 0.085, 1.0, 0.0, 0.0)) * [size / 0.27, size]

        def feather(u, v, size=size):
            half = np.interp(1 - v, [0, 0.15, 0.4, 0.7, 0.88, 1], [0.008, 0.026, 0.042, 0.032, 0.016, 0.0]) * size / 0.27
            x = (u - 0.5) * 2 * half
            y = (1 - v) * size
            return np.stack([x + 0.03 * np.sin((1 - v) * 3.0), y, -0.09 * (1 - v) ** 2 + 0.012 * np.cos(u * math.pi * 2)], -1)

        m = grid(4, 8, feather)
        m.p = m.p @ turn((1, 0, 0), -0.25).T @ turn((0, 0, 1), -lean).T @ turn((0, 1, 0), 1.35).T + [0.118, 0.03, 0.02 + off]
        atlas.place(m, 'plume')
        hat.append(m.tag(line=0.6))
    for m in hat:
        m.p = m.p @ tilt.T + crown
        if m.n is not None:
            m.n = m.n @ tilt.T
        m.bind(bone('head'))
    # 帽尖會晃，尾端掛一顆小火晶
    pts = spine @ tilt.T + crown
    chain = rig.chain('hat', 'head', [pts[8], pts[14], pts[21] + [0, -0.03, 0]], stiff=140, drag=6, gravity=4, wind=3, radius=0.02, kind='hat')
    t = np.repeat(np.linspace(0, 1, 22), 21)
    k = smooth(0.36, 0.52, t)
    k2 = smooth(0.6, 0.78, t)
    cone.w[:] = 0
    cone.w[:, bone('head')], cone.w[:, chain[0]], cone.w[:, chain[1]] = 1 - k, k - k * k2, k * k2
    charm = [gold(lathe([(0.0, 0.012), (0.012, 0.006), (0.004, 0.0), (0.004, -0.02)], 8, pts[21])), use(crystal(0.014, 0.05, 6).move(offset=pts[21] + [0, -0.045, 0]), 'gem', 0.5)]
    for m in charm:
        stuff.append(m.bind(chain[1]))
    stuff += hat

    # ── 法杖：黑木杖身、金色新月托著火晶 ──
    staff = [use(tube([(0, -0.9, 0), (0, -0.4, 0), (0, 0.1, 0), (0, 0.55, 0)], 0.0115, 8), 'wood', 0.7)]
    staff.append(use(tube([(0, -0.1, 0), (0, 0, 0), (0, 0.1, 0)], 0.0145, 8), 'leather', 0.5))
    for y, r in ((-0.12, 0.018), (0.12, 0.018), (0.4, 0.017)):
        staff.append(gold(lathe([(0.011, 0.012), (r, 0.008), (r + 0.003, 0), (r, -0.008), (0.011, -0.012)], 10, (0, y, 0))))
    staff.append(gold(lathe([(0.013, 0.09), (0.018, 0.07), (0.016, 0.03), (0.02, 0.0), (0.0, -0.075)], 8, (0, -0.88, 0))))
    staff.append(gold(lathe([(0.0, 0.1), (0.014, 0.085), (0.012, 0.05), (0.03, 0.03), (0.018, 0.0), (0.012, -0.05)], 10, (0, 0.55, 0))))
    # 新月：外弧和內弧之間，兩端尖尖的，外緣長出幾朵火舌
    a = np.linspace(-0.62, 1.62, 40) * math.pi
    outer = np.stack([np.cos(a), np.sin(a)], 1) * 0.135
    c = np.array([0.0, 0.035])
    inner_r = 0.108
    b0 = np.linspace(1.5, -0.5, 34) * math.pi
    inner_arc = np.stack([np.cos(b0), np.sin(b0)], 1) * inner_r + c
    span = lambda t: -math.pi * 1.22 + t * math.pi * 1.44
    t = np.linspace(0, 1, 34)
    outer = np.stack([np.cos(span(t)), np.sin(span(t))], 1) * 0.14
    inside = np.stack([np.cos(span(t[::-1])), np.sin(span(t[::-1]))], 1) * 0.112 + [0, 0.03]
    moon = slab(np.concatenate([outer, inside[1:-1]]), 0.02, 0.005).move(offset=(0, 0.735, 0))
    staff.append(gold(moon, 0.8))
    for k, (x, size) in enumerate(((0.0, 0.0), (-0.115, 0.085), (0.115, 0.085))):
        if not size:
            continue
        q = np.array(flame(0, size * 0.55, size, 0.35 * -np.sign(x), 0.0)) * [1, -1]
        ang_ = -0.9 * np.sign(x)
        m = slab(spline(q, 40, True), 0.014, 0.003).move(turn((0, 0, 1), ang_), (x * 1.02, 0.665, 0))
        staff.append(gold(m, 0.7))
    halo = tube(np.stack([np.cos(np.linspace(0, TAU, 33)[:-1]) * 0.075, 0.755 + np.sin(np.linspace(0, TAU, 33)[:-1]) * 0.075, np.zeros(32)], 1), 0.0035, 5, closed=True, up=(0, 0, 1))
    staff.append(gold(halo, 0.4))
    wand = rig.add('staff', 'handR', (0, 0, 0))
    for m in staff:
        stuff.append(m.bind(wand))
    gem = crystal(0.032, 0.115, 6)

    # ── 收尾：凹處的陰影、收成幾塊 ──
    parts = [m for m in [*locks, palm, throat, top, *stuff] if len(m.p)]
    for m in parts:
        if m.n is None:
            m.normals()
    worn = [m for m in parts if not m.w[:, wand].any()]
    occlusion([m for m in worn if not any(m is l for l in locks)], [*worn, skin], rays=26)
    for m in locks:
        # 帽簷底下暗一點就好；一束一束各自算的話會一點黑一點白
        m.look[:, 0] = lerp(1.0, 0.62, smooth(1.47, 1.565, m.p[:, 1]))
    return dict(
        rig=rig,
        atlas=atlas,
        parts=[('body', join(*parts)), ('face', skin), ('over', lashes), ('gem', gem)],
        morphs=looks,
        extra=dict(arms=b.arms, staff=dict(tip=0.755, butt=0.95, turn=0.9), pushes=bumpers(rig)),
    )
