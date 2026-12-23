"""雷行者：深紫、黑和金。短外套背後一個大巴紋、開岔的長下襬、兩條往後飛的圍巾、左肩一片金甲、身後浮著六片雷刃，手上是金剛杵長戟"""
import math

import numpy as np

from base import Base
from body import face, luma, ramp, recolor
from kit import TAU, Atlas, Skin, cut, grid, join, lerp, loop, slab, smooth, spline, tube, unit
from tailor import GOLD, Fabric, Paint, along, drape, edge, lightning, meander, noise, occlusion, over, posmap, star, tomoe
from wardrobe import ARMS, arm, around, bead, boot, bumpers, crystal, fold_light, gemstone, hair, hands, lathe, neck, only, palette, upright, without

BLACK, INK, PLUM, VIOLET, SPARK, WHITE = 0x120C22, 0x1C1338, 0x35206B, 0x6A3FD6, 0xA97BFF, 0xF3EAFF


def plate(centre, up, out, r, polar, spread, n=(14, 5)):
    """一片肩甲：橢圓球殼的一塊。`up` 是球的北極、`out` 是正中央朝哪、`polar` 是從北極往下幾度到幾度"""
    up = unit(np.asarray(up, float))
    out = unit(np.asarray(out, float) - up * (np.asarray(out, float) @ up))
    side = np.cross(up, out)

    def fn(u, v):
        a, b = (u - 0.5) * 2 * spread, lerp(polar[0], polar[1], v)
        d = np.sin(b)[..., None] * (np.sin(a)[..., None] * side + np.cos(a)[..., None] * out) + np.cos(b)[..., None] * up
        return centre + d * r

    return grid(*n, fn)


def make():
    b = Base('HairSample_Male', 1.72, 1.08)
    rig, atlas = b.rig, Atlas()
    bone = rig.__getitem__
    for name, w, h in (('top', 1088, 800), ('tail', 416, 672), ('scarf', 160, 608), ('trousers', 512, 608), ('Hair1', 352, 640), ('flap', 384, 448), ('sash', 640, 144), ('boot', 512, 256)):
        atlas.room(name, w, h)

    # ── 臉、頭髮、手 ──
    skin, lashes, looks = face(
        b,
        atlas,
        iris=lambda c, x, y: ramp(np.clip(luma(c) * 1.8, 0, 1), [(0, 0x1C0A4A), (0.3, 0x6A35E0), (0.6, 0xB48BFF), (1, 0xFBF4FF)]),
        brow=lambda c, x, y: np.ones_like(c) * [0.2, 0.13, 0.36],
    )
    locks = hair(
        b,
        atlas,
        {'Hair1': (352, 640)},
        [(0, 0x150C30), (0.3, 0x2C1C5E), (0.6, 0x5236A0), (0.85, 0x8E67E2), (1, 0xD9C6FF)],
        tips=(0.5, [(0, 0x4425A0), (0.4, 0x7E4CF6), (0.75, 0xBE9BFF), (1, 0xF6EEFF)]),
        glow=0.4,
    )
    for m in locks:
        # 往上、往後翹一點：雷打過一樣
        c = rig.head('head') + [0, 0.12, 0]
        d = m.p - c
        far = smooth(0.09, 0.2, np.linalg.norm(d, axis=1))[:, None]
        m.p = m.p + d * far * [0.12, 0.2, 0.14] + far * [0, 0.012, -0.012]
    palm = hands(b, atlas, (224, 224))
    throat = neck(b, atlas, (160, 128), 1.24)

    # ── 純色的零件 ──
    use = palette(
        atlas,
        'metal',
        (64, 256),
        {'gold': (GOLD, 1), 'dark': (0x6E4416, 0.8), 'black': (BLACK, 0.1), 'ink': (INK, 0.1), 'violet': (0x5B34C0, 0.15), 'pole': (0x2A1A55, 0.35), 'rope': (0xE8B957, 0.35)},
    )
    gold = lambda m, line=0.5: use(m, 'gold', line)
    high = 1.418
    collar = throat.pick(throat.p[:, 1][throat.f].mean(1) < high)
    throat = throat.pick(throat.p[:, 1][throat.f].mean(1) >= high - 0.004)
    stone = gemstone(atlas, 'gem', 0x3A12A8, 0x9A5CFF, 0xF6EEFF, 0.4)
    stuff = [use(collar.tag(0, 0), 'black')]

    # ── 短外套：帽 T 拿掉帽子、縮腰、剪短，重新畫花紋 ──
    top = b.parts['Tops'].copy()
    u, v = top.uv[:, 0][top.f], top.uv[:, 1][top.f]
    sleeve = (v.max(1) < 0.49) & ((u.max(1) < 0.3) | (u.min(1) > 0.7))
    trunk = (v.min(1) > 0.44) & (u.min(1) > 0.09) & (u.max(1) < 0.91) & ~((v.min(1) < 0.625) & (((u.min(1) > 0.24) & (u.max(1) < 0.368)) | ((u.min(1) > 0.632) & (u.max(1) < 0.76))))
    arms, trunk = top.pick(sleeve), top.pick(trunk)
    # 袖子剪到手肘下面，袖口張開
    arms, rim = cut(arms, arms.uv[:, 1], 0.352)
    for s, sign in (('L', 1), ('R', -1)):
        k = arms.p[:, 0] * sign > 0
        far, off = arm(rig, s)[0](arms.p[k])
        grow = 1 + 0.32 * smooth(0.24, 0.33, arms.uv[k, 1]) - 0.1 * smooth(0.12, 0.2, arms.uv[k, 1]) * (1 - smooth(0.24, 0.33, arms.uv[k, 1]))
        arms.p[k] += off * (grow - 1)[:, None]
    # 身體：往腰收
    t = smooth(1.3, 1.06, trunk.p[:, 1])
    trunk.p *= np.stack([1 - 0.2 * t, np.ones_like(t), 1 - np.where(trunk.p[:, 2] > 0, 0.12, 0.42) * t], 1)
    trunk, _ = cut(trunk, -trunk.p[:, 1], -1.045)
    trunk.n = None
    trunk.normals(), arms.normals()
    top = join(arms, trunk)
    n_arms = len(arms.p)
    lo, hi = np.array([0.0, 0.08]), np.array([1.0, 0.82])
    top.uv = (top.uv - lo) / (hi - lo)
    W, H = 1088, 800
    atlas.room('top', W, H)
    light = fold_light(b.skins['Tops'].crop([int(x * 2048) for x in (*lo, *hi)]).resize((W, H)))
    p = Paint(W, H, INK)
    p.rect(0, 0, 1, 1, [(0, 0x21164A), (1, INK)])
    end = (0.352 - 0.08) / 0.74
    for x0, x1 in ((0.0, 0.3), (0.7, 1.0)):
        w = x1 - x0
        p.rect(x0, 0, w, end + 0.03, [(0, INK), (0.45, 0x251752), (1, PLUM)], box=(0, 0, 0, end))
        # 袖口：金邊、雷紋、一圈閃電
        p.rect(x0, end - 0.075, w, 0.11, BLACK)
        meander(p, x0, x1, end - 0.056, 0.034, 9, width=0.004)
        p.gold([(x0, end - 0.075), (x1, end - 0.075)], 0.008)
        p.gold([(x0, end - 0.006), (x1, end - 0.006)], 0.012)
        for i in range(5):
            lightning(p, (x0 + w * (i + 0.5) / 5, end - 0.085), (x0 + w * (i + 0.6) / 5, end - 0.235 - 0.03 * (i % 2)), seed=i + int(x0 * 10), width=0.0032, rough=0.1, branches=1, glow=0.7)
    cloth = Fabric(p)
    pos, nor, on = posmap(top, W, H)
    body_part = ((np.arange(H) + 0.5) / H > 0.5)[:, None] & on
    # 正面：敞開的外套，裡面是黑色的內衫和一道閃電
    q = Paint(576, 512, None)
    q.path([(0.5, 0.0), (0.62, 0.0), (0.655, 0.5), (0.62, 1.0), (0.38, 1.0), (0.345, 0.5), (0.38, 0.0)], fill=[(0, BLACK), (1, 0x0C0818)], curve=False)
    lightning(q, (0.53, 0.12), (0.48, 0.98), seed=4, width=0.012, rough=0.09, branches=2, glow=0.8)
    for s in (-1, 1):
        q.path([(0.5 + s * x, y) for x, y in ((0.12, 0.0), (0.155, 0.5), (0.12, 1.0), (0.18, 1.0), (0.215, 0.5), (0.18, 0.0))], fill=PLUM, curve=False)
        q.gold([(0.5 + s * 0.12, 0.0), (0.5 + s * 0.155, 0.5), (0.5 + s * 0.12, 1.0)], 0.016, curve=False)
        q.gold([(0.5 + s * 0.18, 0.0), (0.5 + s * 0.215, 0.5), (0.5 + s * 0.18, 1.0)], 0.01, curve=False)
        for i in range(6):
            y = 0.1 + i * 0.16
            o = 0.15 + 0.035 * (1 - abs(y - 0.5) * 2)
            q.path(star(0.5 + s * o, y, 0.022, 4, 0.45, q.ratio), fill=GOLD, metal=1, curve=False)
        q.line([(0.5 + s * 0.3, 0.3), (0.5 + s * 0.36, 0.42), (0.5 + s * 0.31, 0.46), (0.5 + s * 0.38, 0.62)], SPARK, 0.008, glow=0.7, curve=False)
    u, v = (pos[..., 0] + 0.17) / 0.34, (1.385 - pos[..., 1]) / 0.33
    over(cloth, q, u, v, where=smooth(-0.05, 0.25, nor[..., 2]) * body_part)
    # 背後：金環裡的三巴紋，四道閃電往外劈
    q = Paint(576, 512, None)
    for i, (x, y) in enumerate(((0.1, 0.16), (0.92, 0.2), (0.12, 0.94), (0.9, 0.92))):
        lightning(q, (0.5 + (x - 0.5) * 0.62, 0.53 + (y - 0.53) * 0.62), (x, y), seed=i + 20, width=0.0085, rough=0.12, branches=1, glow=0.9)
    q.dot(0.5, 0.53, 0.3, 0x0F0920)
    q.ring(0.5, 0.53, 0.285, GOLD, 0.016, metal=1)
    q.ring(0.5, 0.53, 0.255, 0xF6D788, 0.005, metal=1)
    tomoe(q, 0.5, 0.53, 0.225, 3, color=0x8C5BFF, metal=0.0, glow=0.75)
    q.dot(0.5, 0.53, 0.03, WHITE, glow=1)
    over(cloth, q, 1 - u, v, where=smooth(-0.05, 0.25, -nor[..., 2]) * body_part)
    cloth.multiply(light, tint=(0.4, 0.34, 0.62)).into(atlas, 'top')
    atlas.place(top, 'top')
    body = Skin(join(without(rig, b.parts['Body'], ARMS), trunk.copy()))
    whole = Skin(join(b.parts['Body'].copy(), top.copy()))
    stuff.append(top)
    line = arms.copy()
    for s, sign in (('L', 1), ('R', -1)):
        k = rim[line.p[rim][:, 0] * sign > 0]
        stuff.append(gold(edge(line, lambda m: m, 0.0055, 5, at=loop(line, k, unit(rig.head(f'hand{s}') - rig.head(f'fore{s}'))), closed=True)))

    # ── 手臂：黑色貼身的袖子、護腕 ──
    inner = only(rig, b.parts['Body'], ('fore',), 0.35)
    stuff.append(use(inner.tag(0, 0.4), 'black'))
    arm_skin = Skin(only(rig, b.parts['Body'], ('fore', 'hand'), 0.3).pick(slice(None)))
    atlas.room('bracer', 256, 160)
    p = Paint(256, 160, INK, metal=0.2)
    p.rect(0, 0, 1, 1, [(0, 0x4A2F9A), (1, INK)], metal=0.25)
    for y in (0.07, 0.93):
        p.gold([(0, y), (1, y)], 0.09)
    p.path([(0.32, 0.5), (0.5, 0.14), (0.68, 0.5), (0.5, 0.86)], fill=BLACK, line=GOLD, width=0.04, metal=1, curve=False)
    lightning(p, (0.52, 0.2), (0.48, 0.8), seed=6, width=0.03, rough=0.1, branches=0)
    for x in (0.12, 0.88):
        p.line([(x, 0.15), (x, 0.85)], GOLD, 0.03, metal=1, curve=False)
    Fabric(p).into(atlas, 'bracer')
    e, w = rig.head('foreL'), rig.head('handL')
    d = unit(w - e)
    s1 = unit(np.cross([0, 0, 1.0], d))
    s2 = np.cross(d, s1)

    def bracer(u, v):
        c = lerp(e, w, lerp(0.5, 0.94, v)[..., None])
        a = (u - 0.5) * TAU
        r = lerp(0.043, 0.034, v) + 0.006 * (np.abs(v - 0.5) * 2) ** 3
        return c + (np.cos(a)[..., None] * -s1 + np.sin(a)[..., None] * s2) * r[..., None]

    guard = grid(16, 5, bracer)
    if (guard.normals().n * (guard.p - e - ((guard.p - e) @ d)[:, None] * d)).sum() < 0:
        guard.flip()
    rims = [gold(edge(guard, lambda m: m, 0.005, 5, at=along(guard, 0, 0, v=x)[:-1], closed=True)) for x in (0, 1)]
    atlas.place(guard, 'bracer')
    for m in (guard, *rims):
        m.bind(bone('foreL'))
        stuff += [m, m.mirrored(rig)]

    # ── 褲子：底模的褲子重新上色，大腿寬一點、褲腳收進靴子 ──
    trousers = b.parts['Bottoms'].copy()
    trousers = trousers.pick((trousers.uv[:, 1][trousers.f].min(1) > 0.09) | (trousers.uv[:, 0][trousers.f].min(1) < 0.45) | (trousers.uv[:, 0][trousers.f].max(1) > 0.55))
    trousers, _ = cut(trousers, -trousers.p[:, 1], -0.3)
    y = trousers.p[:, 1]
    for sign, s in ((1, 'L'), (-1, 'R')):
        k = (trousers.p[:, 0] * sign > 0) & (y < 0.86)
        pts = np.array([rig.head(f'{x}{s}') for x in ('foot', 'shin', 'thigh')])
        c = np.stack([np.interp(y[k], pts[:, 1], pts[:, j]) for j in range(3)], 1)
        c[:, 1] = y[k]
        fat = np.interp(y[k], [0.3, 0.36, 0.43, 0.55, 0.7, 0.86], [0.7, 0.8, 1.16, 1.2, 1.12, 1.0])
        off = trousers.p[k] - c
        # 內側不往中間長，兩條腿才不會黏在一起
        inside = (off[:, 0] * sign < 0) & (fat > 1)
        trousers.p[k] = c + off * np.stack([np.where(inside, 1, fat), np.ones(k.sum()), fat], 1)
    trousers.normals()
    W2, H2 = 512, 608
    atlas.room('trousers', W2, H2)
    im = recolor(b.skins['Bottoms'].resize((W2, H2)), lambda c, x, y: ramp(np.clip(luma(c) * 6.5, 0, 1), [(0, 0x0E0920), (0.4, 0x1B1338), (0.75, 0x33235F), (1, 0x5A43A0)]))
    fab = Fabric(Paint(W2, H2, INK))
    fab.rgba = np.asarray(im).astype(float).copy()
    fab.rgba[..., 3] = 255
    p = Paint(W2, H2, None)
    for x in (0.255, 0.745):
        # 外側一條金邊的閃電
        p.rect(x - 0.035, 0.1, 0.07, 0.9, 0x0C0818)
        for o in (-0.035, 0.035):
            p.line([(x + o, 0.1), (x + o, 1)], GOLD, 0.005, metal=1, curve=False)
        for i in range(3):
            lightning(p, (x, 0.12 + i * 0.2), (x + 0.004, 0.32 + i * 0.2), seed=i + int(x * 10), width=0.0045, rough=0.05, branches=0, glow=0.7)
    over(fab, p, *np.meshgrid((np.arange(W2) + 0.5) / W2, (np.arange(H2) + 0.5) / H2))
    fab.into(atlas, 'trousers')
    atlas.place(trousers, 'trousers')
    stuff.append(trousers)

    # ── 靴子 ──
    shoes = b.parts['Shoes'].copy()
    atlas.room('shoes', 224, 224)
    atlas.put('shoes', recolor(b.skins['Shoes'].resize((448, 448)), lambda c, x, y: ramp(np.clip(luma(c) * 1.9, 0, 1), [(0, 0x0E0920), (0.4, 0x1D1440), (0.75, 0x3E2A80), (1, 0x8E67E2)])))
    atlas.place(shoes, 'shoes')
    stuff.append(shoes)
    atlas.room('boot', 512, 256)
    p = Paint(512, 256, BLACK, metal=0.15)
    p.rect(0, 0, 1, 1, [(0, 0x33235F), (0.4, INK), (1, BLACK)], metal=0.15)
    p.path([(0.38, 0.0), (0.62, 0.0), (0.57, 0.62), (0.5, 0.78), (0.43, 0.62)], fill=0x2A1A55, line=GOLD, width=0.02, metal=0.6, curve=False)
    lightning(p, (0.52, 0.1), (0.49, 0.7), seed=2, width=0.014, rough=0.06, branches=1)
    for y in (0.36, 0.5, 0.64):
        p.rect(0, y, 0.4, 0.045, 0x3E2A80)
        p.rect(0.6, y, 0.4, 0.045, 0x3E2A80)
        for x in (0.39, 0.61):
            p.path([(x - 0.02, y - 0.02), (x + 0.02, y - 0.02), (x + 0.02, y + 0.065), (x - 0.02, y + 0.065)], fill=GOLD, metal=1, curve=False)
    p.gold([(0, 0.06), (1, 0.06)], 0.05)
    p.gold([(0, 0.95), (1, 0.95)], 0.055)
    Fabric(p).multiply(0.8 + 0.25 * noise(512, 256, 44, 4), tint=(0.45, 0.4, 0.65)).into(atlas, 'boot')
    peak = lambda u, v: (1 - v) ** 2 * (0.045 * np.exp(-(((u - 0.5) / 0.12) ** 2)) - 0.02 * np.exp(-((np.minimum(u, 1 - u) / 0.12) ** 2)))
    shaft = boot(b, [0.395, 0.38, 0.345, 0.31, 0.27, 0.23, 0.19, 0.15, 0.115, 0.09], lambda u, v: 0.013 + 0.016 * (1 - v) ** 3 + 0.004 * v, shape=peak)
    brim = gold(edge(shaft, lambda m: m, 0.006, 5, at=along(shaft, 0, 0, v=0)[:-1], closed=True))
    atlas.place(shaft, 'boot')
    for m in (shaft, brim):
        stuff += [m, m.mirrored(rig)]

    # ── 腰帶：寬布帶、金繩、正中間的巴紋扣環 ──
    atlas.room('sash', 640, 144)
    p = Paint(640, 144, PLUM)
    p.rect(0, 0, 1, 1, [(0, 0x5B34C0), (0.4, PLUM), (1, 0x1B1040)])
    r = np.random.default_rng(3)
    for i in range(16):
        y = 0.08 + 0.84 * r.random()
        p.line([(0, y), (0.3, y + 0.05 * r.random()), (0.65, y - 0.05 * r.random()), (1, y)], 0x24154E, 0.018, alpha=0.7)
    meander(p, 0, 1, 0.74, 0.16, 26, width=0.02)
    p.gold([(0, 0.05), (1, 0.05)], 0.06)
    p.gold([(0, 0.96), (1, 0.96)], 0.06)
    Fabric(p).into(atlas, 'sash')
    hips = Skin(join(without(rig, b.parts['Body'], ARMS), trunk.copy(), trousers.copy()))
    sash = around(hips, lambda y: (0, 0.012), [1.13, 1.1, 1.06, 1.02, 0.985, 0.965], lambda u, v: 0.011 + 0.005 * np.sin(v * math.pi), nu=40, soft=4)
    hips.dress(sash, 4)
    for v in (0, 1):
        stuff.append(gold(edge(sash, lambda m: m, 0.0045, 5, at=along(sash, 0, 0, v=v)[:-1], closed=True)))
    row = along(sash, 0, 0, v=0.4)[:-1]
    for a in (0, math.pi):
        # 兩股繩子絞在一起
        t = np.arange(len(row)) / len(row) * TAU
        path = sash.p[row] + sash.normals().n[row] * (0.009 + 0.0045 * np.cos(t * 10 + a))[:, None] + np.array([0, 1, 0]) * (0.0055 * np.sin(t * 10 + a))[:, None]
        stuff.append(use(tube(path, 0.0055, 5, closed=True), 'rope', 0.25).bind(bone('spine')))
    atlas.place(sash, 'sash')
    stuff.append(sash)
    front = hips.reach((0, 1.06, 0.012), (0, 0, 1)) + 0.012 + 0.018
    atlas.room('crest', 160, 160)
    p = Paint(160, 160, 0x0F0920)
    p.ring(0.5, 0.5, 0.44, GOLD, 0.09, metal=1)
    tomoe(p, 0.5, 0.5, 0.35, 3)
    Fabric(p).into(atlas, 'crest')
    a = np.arange(20) / 20 * TAU
    crest = slab(np.stack([np.cos(a), np.sin(a)], 1) * 0.047, 0.014, 0.004)
    atlas.place(crest, 'crest')
    stuff.append(crest.move(offset=(0, 1.055, front)).bind(bone('spine')))
    # 扣環下面垂兩條流蘇
    for i, s in enumerate((-1, 1)):
        root = np.array([s * 0.03, 1.02, front - 0.004])
        pts = [root, root + [s * 0.008, -0.09, 0.012], root + [s * 0.012, -0.18, 0.016], root + [s * 0.014, -0.3, 0.01]]
        chain = rig.chain(f'tassel{i}_', 'hips', pts, stiff=16, drag=4, gravity=60, wind=5, radius=0.02, kind='skirt')
        for j, m in enumerate((use(tube(pts[:3], 0.004, 5), 'rope', 0.2), gold(bead(pts[2] + [0, -0.008, 0], 0.013, 8)), use(tube([pts[2] + [0, -0.015, 0], pts[2] + [0, -0.05, 0], pts[3]], [0.009, 0.015, 0.011], 7), 'violet', 0.4))):
            if j == 0:
                q = smooth(root[1] - 0.05, root[1] - 0.12, m.p[:, 1])
                m.w[:, chain[0]], m.w[:, chain[1]] = 1 - q, q
            else:
                m.bind(chain[2] if j == 2 else chain[1])
            stuff.append(m)

    # ── 開岔的長下襬：左右各一片短的、背後兩片長的 ──
    def around_hips(u, y, out=0.0):
        a = (u - 0.5) * TAU
        t = np.maximum(1.0 - y, 0) / 0.4
        side, depth = 0.148 + 0.115 * t**0.85, np.where(np.cos(a) > 0, 0.128 + 0.05 * t, 0.095 + 0.15 * t**0.85)
        r = 1 / np.sqrt((np.sin(a) / side) ** 2 + (np.cos(a) / depth) ** 2) + out
        return np.stack([np.sin(a) * r, y + 0 * a, 0.012 + np.cos(a) * r], -1)

    CW, CH = 416, 672
    for name, seed in (('tail', 5), ('flap', 8)):
        ww, hh = (CW, CH) if name == 'tail' else (384, 448)
        atlas.room(name, ww, hh)
        p = Paint(ww, hh, INK, ratio=0.42 if name == 'tail' else 0.55)
        p.rect(0, 0, 1, 1, [(0, 0x171030), (0.45, 0x24174E), (0.8, 0x4426A0), (1, 0x7A4CF0)])
        r = np.random.default_rng(seed)
        for i in range(5):
            x = (i + 0.5) / 5
            lightning(p, (x, 0.985), (x + 0.12 * (r.random() - 0.5), 0.3 + 0.3 * r.random()), seed=seed * 7 + i, width=0.0062, rough=0.07, branches=2, glow=0.85)
        for x in (0.055, 0.945):
            p.gold([(x, 0), (x, 1)], 0.011)
        for x in (0.105, 0.895):
            p.line([(x, 0), (x, 0.93)], GOLD, 0.003, metal=1, curve=False)
        p.rect(0, 0.93, 1, 0.07, BLACK)
        meander(p, 0.07, 0.93, 0.942, 0.034, 9 if name == 'tail' else 8, width=0.0042)
        p.gold([(0, 0.93), (1, 0.93)], 0.008)
        p.gold([(0, 0.988), (1, 0.988)], 0.012)
        if name == 'tail':
            p.dot(0.5, 0.2, 0.062, 0x0F0920)
            tomoe(p, 0.5, 0.2, 0.048, 3)
            p.ring(0.5, 0.2, 0.06, GOLD, 0.005, metal=1)
        c = Fabric(p)
        x = (np.arange(ww) + 0.5) / ww
        c.multiply(np.broadcast_to(0.82 + 0.26 * np.cos(x * TAU * 2.0) ** 2, (hh, ww)), tint=(0.38, 0.32, 0.6)).into(atlas, name)
    for i, (u0, u1, low0, low1, name) in enumerate(((0.635, 0.81, 0.58, 0.44, 'flap'), (0.8, 1.005, 0.34, 0.24, 'tail'), (0.995, 1.2, 0.24, 0.34, 'tail'), (1.19, 1.365, 0.44, 0.58, 'flap'))):

        def panel(s, v, u0=u0, u1=u1, low0=low0, low1=low1):
            u = lerp(u0, u1, s)
            low = lerp(low0, low1, s) - 0.05 * np.sin(s * math.pi) * (1 if name == 'tail' else 0)
            t = smooth(0.0, 0.7, v)
            return around_hips(u % 1, lerp(1.0, low, v), 0.004 + 0.012 * (i % 2) + 0.012 * np.cos(s * TAU * 2.0) * t)

        m, _ = drape(rig, f'coat{i}_', 'hips', panel, 12, 10, [0.12, 0.88], [0.0, 0.3, 0.63, 1.0], stiff=34, drag=6, gravity=48, wind=6.5, radius=0.015, kind='skirt', limit=60)
        trims = [gold(edge(m, lambda k: k, 0.0042, 5, at=along(m, 0, 0, u=x))) for x in (0.0, 1.0)] + [gold(edge(m, lambda k: k, 0.0048, 5, at=along(m, 0, 0, v=1.0)))]
        atlas.place(m, name, u=(0, 1) if i < 2 else (1, 0))
        stuff += [m, *trims]

    # ── 圍巾 ──
    atlas.room('scarf', 192, 640)
    p = Paint(160, 608, VIOLET, ratio=0.17)
    p.rect(0, 0, 1, 1, [(0, 0x4A2AB0), (0.5, 0x6A3FD6), (0.85, 0x9A6BFF), (1, 0xD9C6FF)])
    for x in (0.08, 0.92):
        p.gold([(x, 0), (x, 1)], 0.006)
    for i in range(4):
        lightning(p, (0.35 + 0.3 * (i % 2), 0.98 - i * 0.12), (0.6 - 0.25 * (i % 2), 0.78 - i * 0.12), seed=i + 40, width=0.004, rough=0.08, branches=1, glow=0.9)
    for i in range(3):
        p.gold([(0.08, 0.955 - i * 0.018), (0.92, 0.955 - i * 0.018)], 0.004)
    for i in range(7):
        p.path(star(0.5, 0.06 + i * 0.075, 0.014, 4, 0.4, p.ratio), fill=GOLD, metal=1, curve=False)
    Fabric(p).into(atlas, 'scarf')
    half = [(0.0, 1.372, 0.098), (0.062, 1.386, 0.074), (0.098, 1.41, 0.01), (0.076, 1.432, -0.06), (0.0, 1.44, -0.092)]
    ring = np.array(half + [(-x, y, z) for x, y, z in half[-2:0:-1]])
    wraps = []
    for tilt, size, r, turn_ in ((0.0, 1.0, 0.034, 0), (0.02, 0.92, 0.03, 1)):
        path = spline(ring, 26, closed=True)
        path = path * [size, 1, size] + np.stack([0 * path[:, 0], tilt + (0.012 if turn_ else 0) * np.sin(np.arange(26) / 26 * TAU + 0.8), 0 * path[:, 0]], 1)
        m = tube(path, r * (1 + 0.1 * np.sin(np.arange(27) / 26 * TAU * 3)), 9, closed=True, flat=0.72)
        m.uv = np.stack([m.uv[:, 0], 0.1 + 0.35 * np.abs(m.uv[:, 1] * 2 - 1)], 1)
        atlas.place(m, 'scarf')
        m.bind(bone('chest'))
        m.w[:, bone('chest')], m.w[:, bone('neck')] = 0.7, 0.3
        wraps.append(m)
    stuff += wraps
    for i, s in enumerate((1, -1)):

        def tail(u, v, s=s):
            x = s * (0.05 + 0.15 * v**0.7 + 0.012 * np.sin(v * 6)) + (u - 0.5) * lerp(0.07, 0.14, v) * -1
            y = 1.425 - (0.98 if s > 0 else 0.82) * v
            return np.stack([x, y, -0.105 - 0.12 * np.sqrt(v) - 0.1 * v + 0.016 * np.cos((u - 0.5) * TAU) * smooth(0, 0.3, v)], -1)

        m, _ = drape(rig, f'scarf{i}_', 'chest', tail, 4, 18, [0.5], [0.0, 0.14, 0.3, 0.47, 0.65, 0.83, 1.0], stiff=9, drag=4.2, gravity=34, wind=9.5, radius=0.02, kind='cape')
        atlas.place(m, 'scarf')
        stuff.append(m.tag(line=0.7))

    # ── 左肩的金甲：三片疊著 ──
    atlas.room('plate', 256, 128)
    p = Paint(256, 128, 0x2A1A55, metal=0.3)
    p.rect(0, 0, 1, 1, [(0, 0x6A3FD6), (0.6, 0x2A1A55), (1, INK)], metal=0.35)
    p.path([(0.02, 0.06), (0.98, 0.06), (0.98, 0.92), (0.02, 0.92)], line=GOLD, width=0.12, metal=1, curve=False)
    p.path([(0.02, 0.05), (0.98, 0.05), (0.98, 0.9), (0.02, 0.9)], line=0xFFE9AE, width=0.025, metal=1, curve=False)
    for s in (-1, 1):
        lightning(p, (0.5 + s * 0.07, 0.5), (0.5 + s * 0.42, 0.5), seed=3 + s, width=0.03, rough=0.05, branches=0, glow=0.9)
    p.path([(0.5, 0.2), (0.57, 0.5), (0.5, 0.8), (0.43, 0.5)], fill=[(0, 0xE8D8FF, 1, 0.9), (1, 0x7A48F0, 1, 0.5)], line=GOLD, width=0.05, metal=0.8, curve=False)
    Fabric(p).into(atlas, 'plate')
    up_arm, elbow = rig.head('upperL'), rig.head('foreL')
    way = unit(up_arm - elbow)
    pads = []
    for k, (down, r, polar, spread) in enumerate(((0.078, 0.082, (1.12, 1.95), 1.45), (0.036, 0.09, (1.05, 1.85), 1.55), (-0.004, 0.1, (0.22, 1.62), 1.65))):
        c = up_arm - way * down + [0.012, 0.0, 0.0]
        m = plate(c, way, (1, 0.25, 0.0), r, polar, spread)
        rims = [gold(edge(m, lambda q: q, 0.0055, 5, at=along(m, 0, 0, v=1.0)), 0.5)]
        atlas.place(m, 'plate')
        for q in (m, *rims):
            q.bind(bone('upperL'))
            if k == 2:
                q.w[:, bone('shoulderL')], q.w[:, bone('upperL')] = 0.45, 0.55
            pads.append(q)
    c = up_arm + [0.03, 0.098, 0.0]
    horn = gold(tube(spline([c, c + [0.05, 0.03, -0.004], c + [0.088, 0.075, -0.022], c + [0.1, 0.128, -0.05]], 10), np.interp(np.linspace(0, 1, 10), [0, 0.5, 1], [0.019, 0.013, 0.001]), 7), 0.6)
    pads += [m.bind(bone('upperL')) for m in (horn, gold(bead(c, 0.026, 10, 0.7)))]
    for m in pads[-2:]:
        m.w[:, bone('shoulderL')], m.w[:, bone('upperL')] = 0.45, 0.55
    stuff += pads
    # 右肩一顆小的
    cap = plate(rig.head('upperR') + [-0.01, -0.002, 0], unit(rig.head('upperR') - rig.head('foreR')), (-1, 0.3, 0), 0.09, (0.3, 1.25), 1.2, (12, 4))
    rims = [gold(edge(cap, lambda q: q, 0.005, 5, at=along(cap, 0, 0, v=1.0)))]
    atlas.place(cap, 'plate')
    for m in (cap, *rims):
        m.bind(bone('upperR'))
        m.w[:, bone('shoulderR')], m.w[:, bone('upperR')] = 0.45, 0.55
        stuff.append(m)

    # ── 身後浮著的六片雷刃 ──
    atlas.room('blade', 96, 320)
    p = Paint(96, 320, 0x5B34C0, ratio=0.22)
    p.rect(0, 0, 1, 1, [(0, 0xFFFFFF, 1, 0.9), (0.25, 0xCDB2FF, 1, 0.8), (0.7, 0x7A48F0, 1, 0.55), (1, 0x3A1E86, 1, 0.3)], metal=0.2)
    lightning(p, (0.5, 0.03), (0.5, 0.97), seed=12, width=0.008, rough=0.06, branches=0, glow=1)
    Fabric(p).into(atlas, 'blade')
    halo = rig.add('halo', 'chest', (0, 1.27, -0.27))
    shape = np.array([(-0.012, 0), (-0.03, 0.09), (-0.014, 0.1), (-0.028, 0.19), (0.0, 0.34), (0.018, 0.21), (0.006, 0.2), (0.028, 0.105), (0.012, 0.095), (0.012, 0)])
    for k in range(6):
        side = 1 if k < 3 else -1
        a = side * (0.62 + 0.5 * (k % 3))
        size = 1.0 - 0.12 * (k % 3)
        d, s = np.array([math.sin(a), math.cos(a), 0]), np.array([math.cos(a), -math.sin(a), 0])
        m = slab(shape * [side * 1.05, 1] * size, 0.011, 0.0035)
        atlas.place(m, 'blade')
        frame = np.stack([s, d, [0, 0, 1.0]], 1)
        at = np.array([0, 1.27, -0.27]) + d * 0.2 + [0, 0, -0.015 * (k % 3)]
        stuff.append(m.move(frame, at).tag(line=0.7).bind(halo))
        stuff.append(gold(bead((0, 0, 0), 0.015, 8).move(offset=at - d * 0.012), 0.5).bind(halo))

    # ── 長戟：黑紫的杖身、金剛杵的頭、一道閃電形的刃 ──
    staff = [use(tube([(0, -0.95, 0), (0, -0.4, 0), (0, 0.1, 0), (0, 0.58, 0)], 0.0125, 8), 'pole', 0.7)]
    staff.append(use(tube([(0, -0.12, 0), (0, 0, 0), (0, 0.12, 0)], 0.0155, 8), 'black', 0.5))
    a = np.linspace(0, TAU * 4, 70)
    for o in (0, math.pi):
        staff.append(gold(tube(np.stack([np.cos(a + o) * 0.0138, np.linspace(0.18, 0.5, 70), np.sin(a + o) * 0.0138], 1), 0.0026, 4), 0.2))
    for y, r in ((-0.14, 0.021), (0.15, 0.021), (-0.52, 0.019), (0.53, 0.022)):
        staff.append(gold(lathe([(0.012, 0.014), (r, 0.009), (r + 0.004, 0), (r, -0.009), (0.012, -0.014)], 10, (0, y, 0))))
    staff.append(gold(lathe([(0.0, 0.05), (0.02, 0.04), (0.028, 0.02), (0.022, 0.0), (0.014, -0.04)], 10, (0, 0.57, 0))))
    for sgn, y0, size in ((1, 0.6, 1.0), (-1, -0.93, 0.62)):
        for k in range(4):
            a = k * math.pi / 2 + (0 if sgn > 0 else math.pi / 4)
            r = np.array([0.012, 0.052, 0.074, 0.06, 0.03, 0.014]) * size
            y = np.array([0.0, 0.02, 0.075, 0.135, 0.18, 0.225]) * size
            path = spline(np.stack([np.sin(a) * r, y0 + sgn * y, np.cos(a) * r], 1), 14)
            staff.append(gold(tube(path, np.interp(np.linspace(0, 1, 14), [0, 0.3, 0.8, 1], [0.01, 0.0125, 0.009, 0.0015]) * size, 6, flat=0.75, up=(np.sin(a), 0, np.cos(a))), 0.6))
    staff.append(gold(lathe([(0.0, 0.0), (0.012, 0.02), (0.02, 0.09), (0.0, 0.2)][::-1], 6, (0, -1.12, 0))))
    edge_ = np.array([(-0.012, 0), (-0.04, 0.05), (-0.022, 0.066), (-0.044, 0.15), (-0.02, 0.158), (0.0, 0.32), (0.026, 0.175), (0.012, 0.165), (0.046, 0.075), (0.02, 0.066), (0.036, 0.02), (0.012, 0)])
    m = slab(edge_, 0.014, 0.005)
    atlas.place(m, 'blade')
    staff.append(m.move(offset=(0, 0.815, 0)).tag(line=0.8))
    staff.append(gold(lathe([(0.0, 0.03), (0.02, 0.018), (0.024, 0.0), (0.016, -0.02), (0.0, -0.03)], 8, (0, 0.815, 0))))
    # 戟頭兩邊的月牙
    for s in (-1, 1):
        q = [(0.0, 0.0), (0.05, 0.004), (0.1, 0.04), (0.112, 0.1), (0.086, 0.052), (0.05, 0.028), (0.0, 0.026)]
        m = slab(spline(np.array(q) * [s, 1], 30, closed=True), 0.012, 0.003)
        staff.append(gold(m.move(offset=(s * 0.016, 0.56, 0)), 0.6))
    wand = rig.add('staff', 'handR', (0, 0, 0))
    for m in staff:
        stuff.append(m.bind(wand))
    gem = crystal(0.03, 0.12, 6)

    # ── 收尾 ──
    parts = [m for m in [*locks, palm, throat, *stuff] if len(m.p)]
    for m in parts:
        if m.n is None:
            m.normals()
    worn = [m for m in parts if not (m.w[:, wand].any() or m.w[:, halo].any())]
    occlusion([m for m in worn if not any(m is l for l in locks)], [*worn, skin], rays=26)
    push = bumpers(rig, 1.35)
    for s in 'LR':
        push.append([f'upper{s}', rig.head(f'upper{s}').tolist(), rig.head(f'fore{s}').tolist(), 0.06, 'cape'])
    push += [['chest', [0, 1.33, 0.0], [0, 1.15, 0.0], 0.13, 'cape'], ['hips', [0, 1.02, 0.01], [0, 0.72, -0.01], 0.17, 'cape']]
    return dict(
        rig=rig,
        atlas=atlas,
        parts=[('body', join(*parts)), ('face', skin), ('over', lashes), ('gem', gem)],
        morphs=looks,
        extra=dict(arms=b.arms, staff=dict(tip=0.69, butt=1.08, turn=1.6), halo=dict(spin=0, swing=0.05), pushes=push),
    )
