"""兩位星君的材質：瓷、曜石、金、銀、綢、星河。都用算的，沒有貼圖（`uv` 是衣服的花紋才用）。"""
from nodes import material, rgb

#: 商的紅、金；參的藍、銀
EMBER = (1.0, 0.27, 0.055)
STARLIGHT = (0.22, 0.55, 1.0)


def _warp(g, p, scale, amount):
    return p + (g.noise(p, scale, 3, 0.55, color=True) - (0.5, 0.5, 0.5)) * amount


def _veins(g, p, scale, wide, seed=0.0, keep=0.5):
    """裂紋：細胞的邊界。`keep` 是留下多少（有的地方沒有裂）"""
    q = _warp(g, p + (seed, seed * 0.7, seed * 1.3), scale * 1.2, 0.35 / scale)
    d = g.cells(q, scale, 'DISTANCE_TO_EDGE')
    some = g.smooth(g.noise(p + (seed * 2.0, 3.1, 0.0), scale * 0.45, 2), 1.0 - keep - 0.05, 1.0 - keep + 0.05)
    return g.smooth(d, wide, wide * 0.25) * some, d


def porcelain(name='porcelain', tint=(0.90, 0.80, 0.70), size=1.0, cracks=0.42, blush=0.0, power=1.0):
    """白瓷：釉面底下透一點光，裂的地方用金補起來（金繕），大的裂縫裡是火"""

    def shade(g):
        p = g.attr('rest', 'Vector') * (1.0 / size)
        gold, d = _veins(g, p, 3.2, 0.030, 1.7, cracks)
        fire, e = _veins(g, p, 1.25, 0.024, 5.2, cracks * 0.85)
        craze = g.smooth(g.cells(_warp(g, p, 9.0, 0.03), 16.0, 'DISTANCE_TO_EDGE'), 0.035, 0.0) * 0.16
        cloud = g.noise(p, 1.4, 5, 0.6)
        base = g.mix((tint[0] * 0.80, tint[1] * 0.74, tint[2] * 0.72), tint, g.smooth(cloud, 0.3, 0.62))
        base = g.mix(base, (0.42, 0.24, 0.16), craze)
        if blush:
            base = g.mix(base, (0.95, 0.36, 0.22), g.attr('blush') * blush)
        base = g.mix(base, (1.0, 0.60, 0.22), gold)
        near = g.smooth(e, 0.13, 0.0) * g.smooth(fire, 0.0, 0.6)
        n = g.bump(g.smooth(d, 0.0, 0.05) * 0.6 + g.smooth(e, 0.0, 0.05) + cloud * 0.12, 0.35, 0.02 * size)
        return g.surface(
            color=base, metal=gold, rough=g.lerp(g.lerp(0.20, 0.34, cloud), 0.24, gold), normal=n, coat=0.6, coat_rough=0.08,
            skin=0.12, depth=0.06 * size, radius=(1.0, 0.42, 0.22), glow=EMBER, power=(fire * 7.0 + near * 0.8) * power * g.attr('glow', 'Fac', 'OBJECT'),
        )  # fmt: skip

    return material(name, shade)


def obsidian(name='obsidian', size=1.0, cracks=0.5, base=(0.012, 0.014, 0.034), power=1.0, stripes=0.0):
    """黑曜石：很亮的黑，邊緣透出藍；裡面有星星，裂縫是冰藍色的光。`stripes` 是虎紋"""

    def shade(g):
        p = g.attr('rest', 'Vector') * (1.0 / size)
        silver, d = _veins(g, p, 3.0, 0.022, 2.9, cracks * 0.8)
        light, e = _veins(g, p, 1.3, 0.026, 8.1, cracks)
        cloud = g.noise(p, 1.1, 6, 0.65, 0.4)
        star = g.smooth(g.cells(p, 13.0), 0.075, 0.0) * g.smooth(g.noise(p, 2.4, 2), 0.45, 0.62)
        c = g.mix(base, (0.035, 0.055, 0.17), g.smooth(cloud, 0.38, 0.75))
        rim = g.facing(0.35)
        c = g.mix(c, (0.07, 0.13, 0.36), rim ** 2.5)
        glow = light * 7.0 + g.smooth(e, 0.12, 0.0) * g.smooth(light, 0.0, 0.6) * 0.7 + star * 2.6
        if stripes:
            t = g.attr('stripe')
            glow = glow + t * 5.0 * stripes
        c = g.mix(c, (0.75, 0.80, 0.92), silver)
        n = g.bump(g.smooth(d, 0.0, 0.05) * 0.6 + g.smooth(e, 0.0, 0.05) + cloud * 0.25, 0.35, 0.02 * size)
        return g.surface(color=c, metal=silver, rough=g.lerp(g.lerp(0.10, 0.26, cloud), 0.26, silver), normal=n, coat=0.8, coat_rough=0.05, spec=0.7, glow=STARLIGHT, power=glow * power * g.attr('glow', 'Fac', 'OBJECT'))

    return material(name, shade)


def metal(name, light, dark, rough=0.24, grain=1.0):
    def shade(g):
        p = g.attr('rest', 'Vector') * (1.0 / grain)
        n = g.noise(p, 3.0, 6, 0.62)
        fine = g.noise(p, 26.0, 3, 0.6)
        return g.surface(color=g.mix(dark, light, g.smooth(n, 0.3, 0.62)), metal=1.0, rough=rough + n * 0.14, normal=g.bump(n * 0.7 + fine * 0.18, 0.22, 0.02 * grain))

    return material(name, shade)


def gold(grain=1.0):
    return metal('gold', (1.0, 0.70, 0.30), (0.62, 0.33, 0.09), 0.2, grain)


def silver(grain=1.0):
    return metal('silver', (0.80, 0.86, 0.96), (0.30, 0.36, 0.50), 0.2, grain)


def gem(name, color, power=5.0):
    """寶石：裡面有火光，邊緣亮"""

    def shade(g):
        f = g.facing(0.4)
        p = g.attr('rest', 'Vector')
        n = g.noise(p, 40.0, 4)
        c = tuple(min(1.0, x * 0.6 + 0.02) for x in color)
        return g.surface(color=c, rough=0.05, coat=1.0, coat_rough=0.03, glow=g.mix(color, (1.0, 0.85, 0.75), (1.0 - f) ** 6.0 * 0.25), power=(0.25 + n * (1.0 - f)) * power * g.attr('glow', 'Fac', 'OBJECT'))

    return material(name, shade)


def ember_eye(name, color, power=9.0):
    return material(name, lambda g: g.emit(color, power * 1.0))


def cloth(name, art, rough=0.5, sheen=0.4, glow=(1.0, 0.45, 0.12), power=3.0, scale=(1.0, 1.0), through=0.0):
    """有花紋的布：`art` 是 `tailor.Paint` 畫好的一塊（顏色＋哪裡是金線、哪裡發光）"""
    import bpy
    import numpy as np

    from tailor import Fabric

    f = art if isinstance(art, Fabric) else Fabric(art)
    h, w = f.shape

    def image(a, tag):
        im = bpy.data.images.new(f'{name} {tag}', w, h, alpha=False)
        px = np.ones((h, w, 4), np.float32)
        px[..., :3] = np.clip(a[::-1, :, :3] / 255, 0, 1)
        im.pixels.foreach_set(px.ravel())
        im.pack()
        return im

    base, mask = image(f.rgba, 'base'), image(f.mask, 'mask')

    def shade(g):
        uv = g.uv() * (scale[0], scale[1], 1.0)
        c = g.image(base, uv, color=True)[0]
        k = g.t.nodes.new('ShaderNodeSeparateColor')
        g.put(k.inputs[0], g.image(mask, uv)[0])
        from nodes import S

        metal, lit = S(g, k.outputs[0]), S(g, k.outputs[1])
        weave = g.noise(g.uv() * (420.0, 420.0, 1.0), 1.0, 2)
        c = g.times(c, g.mix((0.86, 0.86, 0.88), (1.08, 1.08, 1.06), weave))
        n = g.bump(metal * 0.8 + weave * 0.10, 0.4, 0.05)
        s = g.surface(color=c, metal=metal, rough=g.lerp(rough, 0.26, metal), sheen=sheen, normal=n, glow=glow, power=lit * power * g.attr('glow', 'Fac', 'OBJECT'))
        if through:
            s = g.blend(s, g.node('BsdfTranslucent', {'Color': c}), through)
        return s

    return material(name, shade)


def plain(name, color, rough=0.45, coat=0.0, sheen=0.0, metal=0.0):
    def shade(g):
        n = g.noise(g.attr('rest', 'Vector'), 22.0, 5, 0.6)
        return g.surface(color=g.times(rgb(color), g.mix((0.72, 0.72, 0.76), (1.16, 1.14, 1.1), n)), rough=rough, coat=coat, sheen=sheen, metal=metal)

    return material(name, shade)


def brocade(name, light, dark, thread, rough=0.46):
    """織錦：暗紋的菱格，線是金的（照 `rest` 算，不用攤平）"""

    def shade(g):
        p = g.attr('rest', 'Vector')
        # 斜斜的兩組線，圍出菱格；中間一朵小花
        a, b = (p.x + p.z * 0.62 + p.y * 0.3) * 46.0, (p.x - p.z * 0.62 + p.y * 0.3) * 46.0
        tri = lambda v: g.math('ABSOLUTE', g.math('FRACT', v) - 0.5)
        ta, tb = tri(a), tri(b)
        net = g.smooth(g.math('MINIMUM', ta, tb), 0.045, 0.02)
        d = g.math('SQRT', (0.5 - ta) ** 2.0 + (0.5 - tb) ** 2.0)
        bud = g.smooth(d, 0.17, 0.13) * g.smooth(d, 0.05, 0.075)
        line = g.sat(net * 0.7 + bud)
        n = g.noise(p, 22.0, 5, 0.6)
        c = g.mix(g.mix(rgb(dark), rgb(light), g.smooth(n, 0.3, 0.62)), thread, line)
        return g.surface(color=c, metal=line * 0.9, rough=g.lerp(rough, 0.3, line), sheen=0.6, normal=g.bump(line, 0.35, 0.003))

    return material(name, shade)


def hair(name, root, mid, tip, glow, power=2.5, rough=0.32):
    """頭髮：髮根 → 髮尾的顏色，尾巴發光"""

    def shade(g):
        v, t = g.attr('along'), g.attr('tone')
        c = g.times(g.ramp(v, [(0.0, root), (0.45, mid), (1.0, tip)]), g.mix((0.72, 0.72, 0.78), (1.15, 1.12, 1.1), t))
        k = g.smooth(v, 0.42, 1.0) ** 1.6
        return g.surface(color=c, rough=rough, coat=0.35, coat_rough=0.15, glow=glow, power=k * power * (0.45 + t * 0.9) * g.attr('glow', 'Fac', 'OBJECT'), sheen=0.2)

    return material(name, shade)


def river(name, deep, mid, light, power=1.0):
    """星河的布：深色的底、流動的星雲、一點一點的星星；進井之前慢慢化開"""

    def shade(g):
        v = g.attr('along')
        clock = g.attr('clock', 'Fac', 'VIEW_LAYER')
        a = g.xyz(g.attr('ca'), g.attr('sa'), v * 5.0 - clock * 0.12)
        n1 = g.noise(a, 1.5, 7, 0.62, 1.2)
        n2 = g.noise(a, 4.5, 6, 0.6, 0.5)
        k = g.smooth(n1 * 0.7 + n2 * 0.4, 0.36, 0.74)
        c = g.ramp(k, [(0.0, deep), (0.45, mid), (1.0, light)])
        star = g.smooth(g.cells(a, 9.0), 0.10, 0.0) * g.smooth(n2, 0.4, 0.6) * 16.0 + g.smooth(g.cells(a, 22.0), 0.12, 0.0) * 5.0
        edge = g.facing(0.4)
        glow = (k ** 1.6 * 2.1 + 0.05 + star + edge**3.0 * 1.1) * power * g.attr('glow', 'Fac', 'OBJECT')
        body = g.surface(color=deep, rough=0.18, coat=0.8, coat_rough=0.06, glow=c, power=glow)
        return g.blend(body, g.clear(), g.smooth(v, 0.86, 1.0))

    return material(name, shade, 0.7)


def river_veil(name, mid, light, power=1.0):
    def shade(g):
        v, u, t = g.attr('along'), g.attr('across'), g.attr('tone')
        clock = g.attr('clock', 'Fac', 'VIEW_LAYER')
        q = g.xyz(u * 1.6 + t * 9.0, v * 6.0 - clock * 0.2, t * 5.0)
        n = g.noise(q, 1.8, 6, 0.6, 0.8)
        edge = g.smooth(u * (1.0 - u) * 4.0, 0.0, 0.7)
        a = edge * g.smooth(n, 0.42, 0.72) * g.smooth(v, 0.0, 0.12) * g.smooth(v, 1.0, 0.82)
        rim = g.smooth(u, 0.12, 0.02) * g.smooth(u, 0.0, 0.02) * 0.8
        c = g.mix(mid, light, g.smooth(n, 0.5, 0.8))
        return g.blend(g.clear(), g.emit(c, (0.8 + g.smooth(n, 0.6, 0.85) * 3.0) * power * g.attr('glow', 'Fac', 'OBJECT')), g.sat(a * 0.62 + rim * a * 1.5))

    return material(name, shade, 0.5)


def spark(name, color, power=22.0):
    return material(name, lambda g: g.emit(color, power * g.attr('glow', 'Fac', 'OBJECT')), 0.3)


def night(name, deep=(0.004, 0.008, 0.03), mid=(0.03, 0.10, 0.42), light=(0.35, 0.70, 1.0), power=1.0, torn=0.16):
    """星空披風：深藍的布裡有銀河；下緣破成一條一條，邊上一道冰藍色的光"""

    def shade(g):
        v, u = g.attr('along'), g.attr('across')
        q = g.xyz(u * 3.2, v * 3.2, 0.0)
        n1, n2 = g.noise(q, 1.1, 7, 0.62, 0.9), g.noise(q, 3.6, 6, 0.6, 0.4)
        band = g.math('EXPONENT', ((u - 0.5) * 1.6 + (v - 0.55) * 1.2 + (n1 - 0.5) * 1.2) ** 2.0 * -14.0)
        k = g.sat(g.smooth(n1 * 0.6 + n2 * 0.5, 0.42, 0.80) * 0.7 + band * g.smooth(n2, 0.35, 0.7))
        c = g.ramp(k, [(0.0, deep), (0.5, mid), (1.0, light)])
        star = g.smooth(g.cells(q, 11.0), 0.075, 0.0) * 9.0 * g.smooth(n2, 0.38, 0.6) + g.smooth(g.cells(q, 30.0), 0.10, 0.0) * 2.4
        # 破掉的下緣
        rag = 1.0 - torn * (g.noise(g.xyz(u * 16.0, v * 1.5, 3.0), 1.0, 4, 0.7) * 2.2 - 0.2)
        d = rag - v
        rim = g.smooth(d, 0.028, 0.0)
        s = g.surface(color=g.mix(deep, (0.02, 0.05, 0.16), n1), rough=0.38, sheen=0.7, sheen_color=(0.3, 0.5, 1.0), glow=g.mix(c, light, rim), power=(k ** 1.5 * 1.1 + star + rim * 3.0) * power * g.attr('glow', 'Fac', 'OBJECT'))
        return g.blend(g.clear(), s, g.smooth(d, 0.0, 0.006))

    return material(name, shade)
