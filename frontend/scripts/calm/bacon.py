"""煎培根：早晨的木桌上，卡式爐放著鑄鐵鍋，旁邊有生培根、盤子、雞蛋。

    python scripts/calm/bacon.py --quick                 小張的看看
    python scripts/calm/bacon.py --size 2560 --spp 320    全部算一次並打包（要一塊 RTX 顯卡，幾分鐘）
    python scripts/calm/bacon.py --only knob,pack         只算某幾張

每種光各算一張：太陽、天光（窗戶）、吊燈、爐火。鍋裡的油、培根、火焰都是網頁即時畫的，
所以另外在鍋子中間往四面八方拍一張全景（`probe`），網頁照那張打光和反射。
座標：鍋底正中央是原點，x 往右、y 往上、z 往鏡頭，公尺。要先跑過 `strips.py`。
"""
import json
import math
import pathlib

import bpy
import numpy as np

import kit
from kit import TAU, V, Nodes, bevel, box, lathe, log, mesh, plain, srgb, tube

#: 鏡頭：往下 46 度看著鍋子，離 1.5 公尺（跟 looks.ts 一樣）
PITCH, FAR, TARGET = 46.0, 1.5, (0.0, 0.0, -0.012)
COVER, RATIO = 0.84, 4 / 3
EYE = (TARGET[0], TARGET[1] + FAR * math.sin(math.radians(PITCH)), TARGET[2] + FAR * math.cos(math.radians(PITCH)))
#: 桌面、爐面的高度
TABLE, TOP = -0.098, -0.034
#: 鍋子裡外的輪廓（半徑、高）
INNER = [(0.004, 0.0), (0.030, 0.0), (0.070, 0.0), (0.100, 0.0), (0.1075, 0.0010), (0.1128, 0.0052), (0.1185, 0.0160), (0.1260, 0.0360), (0.1290, 0.0445)]
OUTER = [(0.1308, 0.0464), (0.1332, 0.0465), (0.1350, 0.0448), (0.1338, 0.0380), (0.1268, 0.0120), (0.1215, 0.0010), (0.1165, -0.0036), (0.1100, -0.0050), (0.0050, -0.0050)]
HANDLE = math.radians(152)
#: 盤子的正中央和紙巾的高度；旋鈕的位置和它那一面的法線
PLATE, PAPER = (0.262, -0.268), TABLE + 0.0125
KNOB = (0.128, -0.0498, 0.1312)
SLOPE = (0.0, 0.765, 0.644)
KNOB_R, KNOB_STEPS = 0.027, 48
LIGHTS = ('sun', 'sky', 'lamp', 'flame')
#: 太陽在哪個方向（從鍋子看過去）
SUN = tuple(np.array((-0.50, 0.86, -0.62)) / np.linalg.norm((-0.50, 0.86, -0.62)))
SUN_POWER, SUN_COLOR = 9.0, (1.0, 0.80, 0.58)
STRIPS = kit.TOOLS / 'bacon/strips'
PAINT = kit.CACHE / 'bacon'
FONTS = pathlib.Path('C:/Windows/Fonts')


def paint(name, w, h, draw, back=(255, 255, 255), mode='RGB'):
    from PIL import Image, ImageDraw
    im = Image.new(mode, (w, h), back)
    draw(im, ImageDraw.Draw(im))
    PAINT.mkdir(parents=True, exist_ok=True)
    im.save(PAINT / f'{name}.png')
    return PAINT / f'{name}.png'


def font(name, size):
    from PIL import ImageFont
    return ImageFont.truetype(str(FONTS / name), size)


# ───────────────────────── 桌上的東西 ─────────────────────────


def table():
    # 一條一條的厚木板，板子之間有縫
    rng = np.random.default_rng(3)
    x0, wide, i = -0.95, 0.142, 0
    while x0 < 0.95:
        m = kit.photo('oak_veneer_01', 0.9, coords='Object', box=0.2, bright=0.62 + 0.10 * rng.random(), sat=1.08, rough=(0.8, 0.12), bump=0.0016,
                      turn=(0, 0, math.pi / 2), at=(rng.random() * 3, rng.random() * 3, 0), Specular_IOR_Level=0.45)
        o = box(f'table.{i}', (x0 + 0.0008, TABLE - 0.03, -1.1), (x0 + wide - 0.0008, TABLE, 0.62), m, 0.0018)
        o.location.z += rng.normal(0, 0.0003)
        x0 += wide
        i += 1
    box('table.under', (-1, TABLE - 0.05, -1.1), (1, TABLE - 0.02, 0.62), plain('gap', 0x0A0705, 0.9))


def enamel():
    n = Nodes('enamel')
    pos = n.place('Object')
    worn = n.ramp(n.noise(26, 6, 0.7, pos), [(0.70, 0.0), (0.76, 1.0)])
    c = n.mix(srgb(0x24403A), srgb(0x4A564E), n.math('MULTIPLY', worn, 0.35))
    r = n.math('ADD', 0.20, n.math('MULTIPLY', n.noise(70, 5, 0.6, pos), 0.16))
    return n.surface(Base_Color=c, Roughness=r, Coat_Weight=0.6, Coat_Roughness=0.08,
                     Normal=n.new('Bump', {'Strength': 0.05, 'Distance': 0.0008, 'Height': n.noise(420, 2, 0.5, pos)}).outputs[0])


def steel(name, rough=0.24, bright=0.62):
    n = Nodes(name)
    pos = n.place('Object')
    r = n.math('ADD', rough, n.math('MULTIPLY', n.noise(48, 6, 0.72, pos), 0.22))
    c = n.mix((bright,) * 3, (bright * 0.72, bright * 0.60, bright * 0.46), n.ramp(n.noise(13, 5, 0.65, pos), [(0.52, 0.0), (0.74, 0.55)]))
    return n.surface(Base_Color=c, Metallic=1.0, Roughness=r)


def stove():
    """卡式爐：斜斜的面板、不鏽鋼承盤、右邊是放瓦斯罐的蓋子"""
    skin, chrome = enamel(), steel('chrome')
    x0, x1, z0, z1 = -0.158, 0.198, -0.142, 0.150
    side = np.array([(z0, -0.092), (z0, TOP), (0.1125, TOP), (z1, -0.0655), (z1, -0.092)])
    p = np.concatenate([np.stack([np.full(5, x), side[:, 1], side[:, 0]], -1) for x in (x0, x1)])
    f = [[i, (i + 1) % 5, (i + 1) % 5 + 5, i + 5] for i in range(5)]
    me = bpy.data.meshes.new('stove.body')
    me.from_pydata([tuple(q) for q in V(p)], [], [f_[::-1] for f_ in f] + [[0, 1, 2, 3, 4], [9, 8, 7, 6, 5]])
    me.materials.append(skin)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    o = bpy.data.objects.new('stove.body', me)
    bpy.context.scene.collection.objects.link(o)
    bevel(o, 0.0065, 5)
    lid = box('stove.lid', (0.122, TOP - 0.004, z0 + 0.008), (x1 - 0.003, -0.0165, 0.106), skin, 0.013)
    lid.modifiers['bevel'].segments = 6
    # 蓋子上的壓紋和扣子
    for k in range(3):
        box('stove.rib', (0.137 + k * 0.0145, -0.0175, z0 + 0.034), (0.142 + k * 0.0145, -0.0152, 0.080), skin, 0.0015)
    box('stove.clip', (0.148, -0.030, 0.101), (0.172, -0.0195, 0.110), chrome, 0.002)
    for x in (x0 + 0.025, x1 - 0.025):
        for z in (z0 + 0.025, z1 - 0.025):
            p, f = lathe([(0, 0), (0.010, 0), (0.0105, 0.006), (0, 0.006)], 24)
            mesh('stove.foot', p + (x, TABLE, z), f, plain('rubber', 0x101010, 0.8))
    # 承盤：一圈一圈壓出來的不鏽鋼
    p, f = lathe([(0.028, -0.0338), (0.060, -0.0342), (0.082, -0.0332), (0.0835, -0.0318), (0.0855, -0.0318), (0.088, -0.0333), (0.108, -0.0325), (0.1135, -0.0300), (0.1165, -0.0296), (0.1190, -0.0312), (0.1195, -0.0342)], 160)
    dish = mesh('stove.dish', p, f, steel('dish', 0.16, 0.66))
    bevel(dish, 0.0006, 2, 20)
    # 爐頭
    brass = Nodes('burner')
    pos = brass.place('Object')
    brass.surface(Base_Color=brass.mix(srgb(0x3A2C1C), srgb(0x14110E), brass.noise(60, 5, 0.6, pos)), Metallic=0.9, Roughness=0.5)
    p, f = lathe([(0.0, -0.0185), (0.026, -0.0185), (0.0335, -0.0195), (0.0350, -0.0212), (0.0350, -0.0262), (0.0325, -0.0275), (0.0325, -0.036)], 96)
    bevel(mesh('stove.burner', p, f, brass.mat), 0.0006, 2, 20)
    # 鍋架：四片立起來的鐵片
    iron = plain('rack', 0x17181A, 0.42, 0.7)
    for k in range(4):
        a = math.radians(45 + 90 * k)
        prof = [(0.046, -0.034), (0.046, -0.0125), (0.052, -0.0056), (0.108, -0.0056), (0.1145, -0.0080), (0.1185, -0.034)]
        pts = np.array([(r, y, s * 0.0011) for s in (-1, 1) for r, y in prof])
        q = np.stack([pts[:, 0] * math.cos(a) - pts[:, 2] * math.sin(a), pts[:, 1], pts[:, 0] * math.sin(a) + pts[:, 2] * math.cos(a)], -1)
        me = bpy.data.meshes.new('stove.rack')
        n = len(prof)
        me.from_pydata([tuple(v) for v in V(q)], [], [list(range(n)), list(range(2 * n - 1, n - 1, -1))] + [[i, i + n, (i + 1) % n + n, (i + 1) % n] for i in range(n)])
        me.materials.append(iron)
        o = bpy.data.objects.new('stove.rack', me)
        bpy.context.scene.collection.objects.link(o)
        bevel(o, 0.0006, 2)

    # 斜面板上印的字
    def words(im, d):
        W, H = im.size
        k = W / 0.330
        ink = (225, 220, 205, 255)
        c = ((KNOB[0] + 0.150) * k, H * 0.5)
        for t in np.linspace(-42, 222, 23):
            a = math.radians(t)
            r0, r1 = 0.0178 * k, (0.0205 if round((t + 42) / 12) % 11 else 0.0218) * k
            d.line((c[0] + r0 * math.cos(a), c[1] - r0 * math.sin(a), c[0] + r1 * math.cos(a), c[1] - r1 * math.sin(a)), fill=ink, width=5)
        kai = font('kaiu.ttf', round(0.0078 * k))
        d.text((c[0] - 0.0262 * k, c[1] + 0.010 * k), '關', font=kai, fill=ink, anchor='mm')
        d.text((c[0] + 0.0262 * k, c[1] + 0.010 * k), '大', font=kai, fill=ink, anchor='mm')
        d.text((c[0] - 0.066 * k, c[1] - 0.0045 * k), '歐陽牌', font=font('kaiu.ttf', round(0.0112 * k)), fill=ink, anchor='mm')
        d.text((c[0] - 0.066 * k, c[1] + 0.0078 * k), 'PORTABLE GAS STOVE', font=font('georgiab.ttf', round(0.0042 * k)), fill=ink, anchor='mm')
    path = paint('panel', 3300, 470, words, (0, 0, 0, 0), 'RGBA')
    n = Nodes('panel')
    im = bpy.data.images.load(str(path))
    tex = n.new('TexImage', {'Vector': n.place('UV')}, image=im)
    b = n.new('BsdfPrincipled', {'Base Color': tex.outputs[0], 'Roughness': 0.35, 'Alpha': tex.outputs[1]})
    n.t.links.new(b.outputs[0], n.out.inputs[0])
    lift = np.array(SLOPE) * 0.0004
    a, b_ = np.array((0, -0.0655, 0.150)), np.array((0, TOP, 0.1125))
    mesh('stove.words', np.array([(-0.150, *a[1:]), (0.180, *a[1:]), (0.180, *b_[1:]), (-0.150, *b_[1:])]) + lift, [[0, 1, 2, 3]], n.mat, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
    return knob()


def knob():
    """火力旋鈕：黑色的膠木，一條白線"""
    n = Nodes('knob')
    pos = n.place('Object')
    n.surface(Base_Color=srgb(0x131211), Roughness=n.math('ADD', 0.28, n.math('MULTIPLY', n.noise(300, 4, 0.6, pos), 0.2)), Coat_Weight=0.3)
    # 做成朝上的，再轉到斜面上
    t = np.arange(180) / 180 * TAU
    prof = [(0.0, 0.0155), (0.0125, 0.0155), (0.0142, 0.0146), (0.0148, 0.0130), (0.0156, 0.0040), (0.0172, 0.0020), (0.0172, 0.0), (0.0, 0.0)]
    pr = np.array(prof)
    ridge = 1 + 0.030 * np.cos(t * 20) * ((pr[:, 1] > 0.003) & (pr[:, 1] < 0.0148))[:, None]
    p = np.stack([pr[:, :1] * np.cos(t) * ridge, np.broadcast_to(pr[:, 1:2], (len(pr), 180)), pr[:, :1] * np.sin(t) * ridge], -1).reshape(-1, 3)
    _, f = lathe(prof, 180)
    me = mesh('knob', p, f, n.mat)
    bevel(me, 0.0005, 2, 25)
    lo, hi = np.array((-0.0009, 0.0150, -0.0128)), np.array((0.0009, 0.01585, -0.0030))
    mark = box('knob.mark', lo, hi, plain('mark', 0xEDE6D6, 0.4), 0.0003)
    mark.parent = me
    from mathutils import Matrix, Vector
    up = Vector(V(SLOPE)).normalized()
    side = Vector(V((1, 0, 0)))
    back = up.cross(side)
    m = Matrix((side, back, up)).transposed().to_4x4()
    m.translation = Vector(V(KNOB))
    me.matrix_world = m
    return me


def iron(name, floor=False):
    """養得很好的鑄鐵：黑得發亮，看得到翻砂的顆粒"""
    n = Nodes(name)
    pos = n.place('Object')
    cast = n.noise(900, 3, 0.7, pos)
    blotch = n.noise(24, 7, 0.68, pos)
    c = n.mix(srgb(0x0F0E0D), srgb(0x1E1713), n.ramp(blotch, [(0.42, 0.0), (0.66, 1.0)]))
    r = n.math('ADD', 0.20 if floor else 0.30, n.math('MULTIPLY', blotch, 0.26))
    h = n.math('ADD', n.math('MULTIPLY', cast, 1.0), n.math('MULTIPLY', n.noise(160, 4, 0.6, pos), 0.6))
    if floor:
        # 車床車過的同心圓
        q = n.new('SeparateXYZ', {0: pos}).outputs
        rad = n.math('SQRT', n.math('ADD', n.math('MULTIPLY', q[0], q[0]), n.math('MULTIPLY', q[1], q[1])))
        h = n.math('ADD', h, n.math('MULTIPLY', n.math('SINE', n.math('MULTIPLY', rad, 5200.0)), 0.16))
    return n.surface(Base_Color=c, Roughness=r, Metallic=0.15, Specular_IOR_Level=0.6,
                     Normal=n.new('Bump', {'Strength': 0.35, 'Distance': 0.00035, 'Height': h}).outputs[0])


def pan():
    n = 320
    prof = np.array(INNER + OUTER)
    # 沿著輪廓補點，再磨圓
    p, _ = lathe(prof, n)
    p = p.reshape(len(prof), n, 3)
    a = np.arange(n) / n * TAU
    for side in (1, -1):
        d = (a - HANDLE - side * math.pi / 2 + math.pi) % TAU - math.pi
        spout = np.exp(-((d / 0.115) ** 2))
        k = np.clip(p[..., 1] / 0.046, 0, 1) ** 2 * spout
        r = np.hypot(p[..., 0], p[..., 2])
        p[..., 0] *= 1 + 0.0085 * k / np.maximum(r, 1e-6)
        p[..., 2] *= 1 + 0.0085 * k / np.maximum(r, 1e-6)
        p[..., 1] -= 0.0045 * k
    _, f = lathe(prof, n)
    inside, outside = iron('iron.floor', True), iron('iron')
    # 裡面朝上：輪廓是從中間往外走的
    o = mesh('pan', p.reshape(-1, 3), f[:, ::-1], inside)
    o.data.materials.append(outside)
    ring = np.repeat(np.arange(len(prof) - 1), n)
    o.data.polygons.foreach_set('material_index', (ring >= len(INNER) - 1).astype(np.int32))
    # 正中央補一個小圓
    a = np.arange(48) / 48 * TAU
    disc = np.concatenate([[[0, 0, 0]], np.stack([0.0042 * np.cos(a), 0 * a, 0.0042 * np.sin(a)], -1)])
    k = np.arange(48)
    mesh('pan.mid', disc, np.stack([np.zeros(48, int), (k + 1) % 48 + 1, k + 1, k + 1], -1), inside)
    sub = o.modifiers.new('sub', 'SUBSURF')
    sub.levels = sub.render_levels = 2
    # 握把：一站一站的截面，從鍋邊往外慢慢抬起來；尾巴挖一個水滴形的洞
    from scipy.interpolate import PchipInterpolator as Curve
    along = [0.1290, 0.1335, 0.143, 0.162, 0.190, 0.215, 0.240, 0.256, 0.268, 0.2750, 0.2780]
    wide = Curve(along, [0.0250, 0.0185, 0.0122, 0.0094, 0.0090, 0.0102, 0.0122, 0.0126, 0.0104, 0.0060, 0.0010])
    thick = Curve(along, [0.0120, 0.0092, 0.0072, 0.0062, 0.0058, 0.0056, 0.0056, 0.0056, 0.0050, 0.0036, 0.0008])
    r = np.concatenate([np.linspace(0.129, 0.262, 70), np.linspace(0.264, 0.2780, 26)])
    high = 0.0325 + 0.0200 * np.clip((r - 0.125) / 0.135, 0, 1) ** 1.2
    q = np.arange(56) / 56 * TAU
    c, s = np.cos(q), np.sin(q)
    side, up = np.sign(c) * np.abs(c) ** 0.62, np.sign(s) * np.abs(s) ** 0.85
    u, v, w = np.broadcast_to(r[:, None], (len(r), 56)), wide(r)[:, None] * side, high[:, None] + thick(r)[:, None] * up
    turned = lambda u, v, w: np.stack([u * math.cos(HANDLE) - v * math.sin(HANDLE), w, u * math.sin(HANDLE) + v * math.cos(HANDLE)], -1).reshape(-1, 3)
    i = np.arange(len(r) - 1)[:, None] * 56 + np.arange(56)
    j = np.arange(len(r) - 1)[:, None] * 56 + (np.arange(56) + 1) % 56
    f = np.stack([i, i + 56, j + 56, j], -1).reshape(-1, 4)
    me = bpy.data.meshes.new('pan.handle')
    e = (len(r) - 1) * 56
    me.from_pydata([tuple(x) for x in V(turned(u, v, w))], [], [list(x) for x in f[:, ::-1]] + [list(range(56)), list(range(e + 55, e - 1, -1))])
    me.materials.append(outside)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    o = bpy.data.objects.new('pan.handle', me)
    bpy.context.scene.collection.objects.link(o)
    t = np.arange(48) / 48 * TAU
    hu, hv = 0.2520 + 0.0135 * np.cos(t) * np.where(np.cos(t) < 0, 1.25, 0.72), 0.0050 * np.sin(t) * (1 + 0.42 * np.cos(t))
    ends = [turned(hu, hv, np.full(48, y)) for y in (0.02, 0.09)]
    me = bpy.data.meshes.new('hole')
    me.from_pydata([tuple(x) for x in V(np.concatenate(ends))], [], [list(range(48)), list(range(95, 47, -1))] + [[k, k + 48, (k + 1) % 48 + 48, (k + 1) % 48] for k in range(48)])
    me.materials.append(outside)
    cut = bpy.data.objects.new('hole', me)
    bpy.context.scene.collection.objects.link(cut)
    bpy.context.view_layer.update()
    import bmesh
    for x in (o, cut):
        b = bmesh.new()
        b.from_mesh(x.data)
        bmesh.ops.recalc_face_normals(b, faces=b.faces)
        b.to_mesh(x.data)
        b.free()
    m = o.modifiers.new('hole', 'BOOLEAN')
    m.operation, m.object, m.solver = 'DIFFERENCE', cut, 'EXACT'
    bevel(o, 0.0012, 3, 50)
    cut.hide_render = cut.hide_viewport = True


def raw_meat(k):
    """生培根的材質：第 k 條的顏色（strips.py 的 raw.webp）"""
    from PIL import Image
    path = PAINT / 'raw.png'
    if not path.exists() or path.stat().st_mtime < (STRIPS / 'raw.webp').stat().st_mtime:
        Image.open(STRIPS / 'raw.webp').save(path)
    n = Nodes(f'raw{k}')
    uv = n.map(n.place('UV'), (1, 1 / 5, 1), (0, (4 - k) / 5, 0))
    c = n.image(path, uv, True)
    grain = n.noise(1.0, 5, 0.7, n.map(n.place('UV'), (90, 22, 1)))
    return n.surface(Base_Color=c, Roughness=n.math('ADD', 0.24, n.math('MULTIPLY', grain, 0.22)), Subsurface_Weight=0.35, Subsurface_Radius=(0.006, 0.0022, 0.0014), Subsurface_Scale=0.5,
                     Specular_IOR_Level=0.6, Normal=n.new('Bump', {'Strength': 0.35, 'Distance': 0.0006, 'Height': grain}).outputs[0])


def ribbon(name, start, end, mat, height, width=0.038, seed=0, flip=False):
    """一片軟軟的生培根，兩頭在 start、end；`height(p)` 是底下多高"""
    rng = np.random.default_rng(seed)
    a, b = np.array(start, float), np.array(end, float)
    d = (b - a) / np.linalg.norm(b - a)
    s = np.array((-d[1], d[0]))
    nu, nv = 90, 14
    u, v = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(-0.5, 0.5, nv + 1))
    ph = rng.random(6) * TAU
    edge = width * (1 + 0.05 * np.sin(u * 13 + ph[0]) + 0.03 * np.sin(u * 31 + ph[1]))
    bow = 0.004 * np.sin(u * 3.1 + ph[2])
    q = a + (b - a) * u[..., None] + s * (v * edge + bow)[..., None]
    y = height(q[..., 0], q[..., 1]) + 0.0016 + 0.0011 * (1 + np.sin(u * 17 + ph[3] + v * 3)) * (0.3 + 1.4 * np.abs(v)) + 0.0006 * np.sin(u * 41 + ph[4])
    p = np.stack([q[..., 0], y, q[..., 1]], -1).reshape(-1, 3)
    uv = np.stack([u if not flip else 1 - u, 0.5 - v], -1).reshape(-1, 2)
    o = mesh(name, p, kit.grid(nu, nv)[:, ::-1], mat, uv=uv)
    so = o.modifiers.new('thick', 'SOLIDIFY')
    so.thickness, so.offset = 0.0024, 0
    return o


def board():
    """左後方：砧板、牛皮紙上攤著生培根"""
    got = kit.model('wooden_cutting_board', (0, 0, 0))
    lo = np.min([np.array(o.matrix_world @ __import__('mathutils').Vector(c)) for o in got for c in o.bound_box], 0)
    hi = np.max([np.array(o.matrix_world @ __import__('mathutils').Vector(c)) for o in got for c in o.bound_box], 0)
    log('board', lo.round(3), hi.round(3))
    from mathutils import Matrix, Vector
    mid = (lo + hi) / 2
    size = max(hi[0] - lo[0], hi[1] - lo[1])
    long_x = hi[0] - lo[0] >= hi[1] - lo[1]
    k = 0.40 / size
    turn = math.radians(-14 + (0 if long_x else 90))
    m = Matrix.Translation(Vector(V((-0.300, TABLE, -0.300)))) @ Matrix.Rotation(turn, 4, 'Z') @ Matrix.Scale(k, 4) @ Matrix.Translation(Vector((-mid[0], -mid[1], -lo[2])))
    for i, o in enumerate(got):
        o.name = f'board.{i}'
        o.matrix_world = m @ o.matrix_world
    high = TABLE + (hi[2] - lo[2]) * k
    # 紙：邊緣微微翹起來，有摺過的痕跡
    nu, nv = 80, 60
    u, v = np.meshgrid(np.linspace(-0.5, 0.5, nu + 1), np.linspace(-0.5, 0.5, nv + 1))
    t = math.radians(-20)
    w, h = 0.255, 0.215
    x, z = u * w, v * h
    curl = np.maximum(np.abs(u) * 2 - 0.80, 0) ** 2 * 0.24 + np.maximum(np.abs(v) * 2 - 0.82, 0) ** 2 * 0.18
    crease = 0.0022 * np.exp(-np.abs(u - 0.04) * w / 0.005) + 0.0016 * np.exp(-np.abs(v + 0.06) * h / 0.005)
    y = high + 0.0008 + curl * (1 + 0.6 * np.sin(u * 9 + v * 5)) + crease + 0.0007 * np.sin(u * 21) * np.sin(v * 17 + 1)
    cx, cz = -0.262, -0.285
    p = np.stack([cx + x * math.cos(t) - z * math.sin(t), y, cz + x * math.sin(t) + z * math.cos(t)], -1).reshape(-1, 3)
    n = Nodes('kraft')
    pos = n.place('Object')
    c = n.mix(srgb(0xC9A77C), srgb(0xB58F62), n.noise(34, 6, 0.7, n.map(pos, (1, 6, 1))))
    # 培根底下的紙浸了油
    n.surface(Base_Color=c, Roughness=0.72, Normal=n.new('Bump', {'Strength': 0.25, 'Distance': 0.0006, 'Height': n.noise(90, 5, 0.7, pos)}).outputs[0])
    o = mesh('board.paper', p, kit.grid(nu, nv)[:, ::-1], n.mat)
    so = o.modifiers.new('thick', 'SOLIDIFY')
    so.thickness = 0.0003
    # 培根：一片疊著一片，每片往右錯開
    base = high + 0.0016
    d = np.array((math.cos(math.radians(58)), math.sin(math.radians(58))))
    s = np.array((-d[1], d[0]))
    for i in range(6):
        c0 = np.array((cx, cz)) + s * (0.052 - i * 0.0205) + d * (0.004 * math.sin(i * 2.4))
        def under(x, z, i=i, c0=c0):
            # 靠近前一片的那半邊墊高
            e = (x - c0[0]) * s[0] + (z - c0[1]) * s[1]
            return base + 0.0028 * min(i, 1) * np.clip(e / 0.018 + 0.35, 0, 1) + 0.0004 * i
        ribbon(f'board.raw{i}', c0 - d * 0.098, c0 + d * 0.098, raw_meat((i * 2 + 1) % 5), under, 0.037, seed=i, flip=i % 2 == 1)
    return high


def plate():
    """右後方：手作感的白盤子，鋪一張壓花紙巾"""
    x, z = PLATE
    prof = [(0.0, 0.0085), (0.070, 0.0085), (0.0795, 0.0100), (0.0880, 0.0150), (0.1060, 0.0205), (0.1130, 0.0222), (0.1152, 0.0215), (0.1140, 0.0190), (0.0900, 0.0105), (0.0720, 0.0030), (0.0660, 0.0), (0.0600, 0.0), (0.0590, 0.0030), (0.0, 0.0040)]
    p, f = lathe(prof, 160)
    n = Nodes('china')
    pos = n.place('Object')
    r = n.math('SQRT', n.math('ADD', *[n.math('POWER', n.math('SUBTRACT', q, c), 2.0) for q, c in zip(n.new('SeparateXYZ', {0: pos}).outputs[:2], (x, -z))]))
    speck = n.ramp(n.new('TexVoronoi', {'Vector': pos, 'Scale': 260.0}).outputs[0], [(0.10, 1.0), (0.16, 0.0)])
    c = n.mix(srgb(0xECE6DA), srgb(0x6B4F38), n.math('MULTIPLY', speck, n.math('GREATER_THAN', n.noise(90, 2, 0.5, pos), 0.56)))
    c = n.mix(c, srgb(0x7A5436), n.ramp(r, [(0.1118, 0.0), (0.1138, 0.85)]))
    n.surface(Base_Color=c, Roughness=0.16, Coat_Weight=0.4, Coat_Roughness=0.05)
    sub = mesh('plate', p + (x, TABLE, z), f, n.mat).modifiers.new('sub', 'SUBSURF')
    sub.levels = sub.render_levels = 1
    # 紙巾
    nu = 120
    u, v = np.meshgrid(np.linspace(-0.5, 0.5, nu + 1), np.linspace(-0.5, 0.5, nu + 1))
    t, w = math.radians(24), 0.158
    a, b = u * w, v * w
    rad = np.hypot(a, b)
    y = PAPER - TABLE + 0.0010 * np.sin(u * 7 + 1) * np.sin(v * 6) + np.interp(rad, [0, 0.072, 0.083, 0.095, 0.112], [0, 0, 0.0030, 0.0100, 0.0150])
    q = np.stack([x + a * math.cos(t) - b * math.sin(t), TABLE + y, z + a * math.sin(t) + b * math.cos(t)], -1).reshape(-1, 3)
    n = Nodes('towel')
    uv = n.map(n.place('UV'), (26, 26, 1), turn=(0, 0, math.pi / 4))
    s = n.new('SeparateXYZ', {0: uv}).outputs
    dots = n.math('MULTIPLY', n.math('SINE', n.math('MULTIPLY', s[0], TAU)), n.math('SINE', n.math('MULTIPLY', s[1], TAU)))
    fibre = n.noise(1.0, 5, 0.75, n.map(n.place('UV'), (240, 240, 1)))
    h = n.math('ADD', n.math('MULTIPLY', n.ramp(dots, [(0.35, 0.0), (0.75, 1.0)]), 1.0), n.math('MULTIPLY', fibre, 0.35))
    n.surface(Base_Color=srgb(0xEFEBE4), Roughness=0.95, Normal=n.new('Bump', {'Strength': 0.7, 'Distance': 0.0007, 'Height': h}).outputs[0])
    o = mesh('plate.towel', q, kit.grid(nu, nu)[:, ::-1], n.mat, uv=np.stack([u + 0.5, v + 0.5], -1).reshape(-1, 2))
    so = o.modifiers.new('thick', 'SOLIDIFY')
    so.thickness = 0.0004


def egg(at, tilt, turn, color):
    t = np.linspace(0.001, math.pi - 0.001, 48)
    r = 0.0218 * np.sin(t) * (1 + 0.10 * np.cos(t))
    y = -0.0285 * np.cos(t)
    p, f = lathe(np.stack([r, y], -1), 64)
    c, s = math.cos(tilt), math.sin(tilt)
    p = np.stack([p[:, 0] * c - p[:, 1] * s, p[:, 0] * s + p[:, 1] * c, p[:, 2]], -1)
    c, s = math.cos(turn), math.sin(turn)
    p = np.stack([p[:, 0] * c - p[:, 2] * s, p[:, 1], p[:, 0] * s + p[:, 2] * c], -1)
    n = Nodes('egg')
    pos = n.place('Object')
    col = n.mix(srgb(color), srgb(0xE3B892), n.math('MULTIPLY', n.noise(60, 6, 0.7, pos), 0.5))
    col = n.mix(col, srgb(0x8A5A3A), n.ramp(n.noise(420, 3, 0.6, pos), [(0.66, 0.0), (0.76, 0.5)]))
    mat = n.surface(Base_Color=col, Roughness=0.46, Subsurface_Weight=0.15, Subsurface_Radius=(0.01, 0.005, 0.003), Subsurface_Scale=0.4,
                    Normal=n.new('Bump', {'Strength': 0.12, 'Distance': 0.0004, 'Height': n.noise(900, 2, 0.5, pos)}).outputs[0])
    return mesh('eggs.egg', p + at, f, mat)


def eggs():
    """右前方：木碗裝三顆蛋"""
    x, z = 0.292, 0.012
    p, f = lathe([(0.0, 0.004), (0.030, 0.0045), (0.046, 0.0125), (0.0560, 0.0270), (0.0600, 0.0400), (0.0618, 0.0412), (0.0636, 0.0400), (0.0600, 0.0240), (0.0480, 0.0065), (0.0350, 0.0), (0.0, 0.0)], 128)
    m = kit.photo('fine_grained_wood', 0.22, box=0.3, bright=0.85, sat=1.1, rough=(0.8, 0.05), Coat_Weight=0.25, Coat_Roughness=0.3)
    sub = mesh('eggs.bowl', p + (x, TABLE, z), f, m).modifiers.new('sub', 'SUBSURF')
    sub.levels = sub.render_levels = 1
    egg((x - 0.021, TABLE + 0.034, z + 0.012), 1.25, 0.5, 0xC98A62)
    egg((x + 0.024, TABLE + 0.035, z + 0.006), 1.35, 2.3, 0xBF7D55)
    egg((x + 0.001, TABLE + 0.037, z - 0.026), 1.30, 3.9, 0xD29B73)


def mug():
    """鍋子後面：一杯黑咖啡"""
    x, z = 0.030, -0.292
    p, f = lathe([(0.0, 0.006), (0.030, 0.006), (0.0372, 0.0110), (0.0385, 0.020), (0.0388, 0.080), (0.0396, 0.0822), (0.0412, 0.0826), (0.0424, 0.0815), (0.0426, 0.022), (0.0410, 0.006), (0.036, 0.0), (0.0, 0.0)], 160)
    n = Nodes('mug')
    pos = n.place('Object')
    h = n.new('SeparateXYZ', {0: pos}).outputs[2]
    drip = n.math('ADD', h, n.math('MULTIPLY', n.noise(26, 3, 0.5, n.map(pos, (1, 1, 0.1))), 0.030))
    c = n.mix(srgb(0xB9A78A), srgb(0x2F4E63), n.ramp(n.math('MULTIPLY_ADD', drip, 10.0, 0.62), [(0.42, 0.0), (0.46, 1.0)]))
    n.surface(Base_Color=c, Roughness=0.22, Coat_Weight=0.5, Coat_Roughness=0.06, Normal=n.new('Bump', {'Strength': 0.1, 'Distance': 0.001, 'Height': n.noise(70, 4, 0.6, pos)}).outputs[0])
    sub = mesh('mug', p + (x, TABLE, z), f, n.mat).modifiers.new('sub', 'SUBSURF')
    sub.levels = sub.render_levels = 1
    t = np.linspace(-1.25, 1.25, 28)
    p, f = tube(np.stack([0.040 + 0.030 * np.cos(t) * 0.98, 0.043 + 0.026 * np.sin(t), 0 * t], -1), 0.0055, 16)
    a = math.radians(-28)
    q = np.stack([p[:, 0] * math.cos(a), p[:, 1], p[:, 0] * math.sin(a) + p[:, 2] * math.cos(a)], -1)
    mesh('mug.ear', q + (x, TABLE, z), f, n.mat)
    p, f = lathe([(0.0, 0.0700), (0.0360, 0.0700), (0.0384, 0.0712)], 96)
    c = Nodes('coffee')
    c.surface(Base_Color=(0.012, 0.0045, 0.0016, 1), Roughness=0.03, Specular_IOR_Level=0.5)
    mesh('mug.coffee', p + (x, TABLE, z), f, c.mat)


def cloth():
    """左前方：紅白格子布，隨手一放的皺褶（讓 Blender 真的把布掉下去；算好的存起來，下次不用再等）"""
    s = bpy.context.scene
    kept = PAINT / 'cloth.npy'
    n_ = 110
    size = 0.40
    u, v = np.meshgrid(np.linspace(-0.5, 0.5, n_ + 1), np.linspace(-0.5, 0.5, n_ + 1))
    rng = np.random.default_rng(21)
    y = 0.010 + 0.052 * np.exp(-((u * 0.8 + v * 0.6 - 0.06 + 0.05 * np.sin(v * 7)) / 0.075) ** 2) + 0.040 * np.exp(-((u * 0.9 - v * 0.45 + 0.24) / 0.06) ** 2) + 0.028 * np.exp(-((u * 0.3 + v - 0.30) / 0.06) ** 2) + 0.0006 * rng.random(u.shape)
    t = math.radians(33)
    x, z = u * size * 0.92, v * size * 0.93
    p = np.stack([-0.372 + x * math.cos(t) - z * math.sin(t), TABLE + y, 0.165 + x * math.sin(t) + z * math.cos(t)], -1).reshape(-1, 3)
    if kept.exists():
        p = np.load(kept)
    n = Nodes('gingham')
    uv = n.place('UV')
    q = n.new('SeparateXYZ', {0: uv}).outputs
    band = lambda a: n.math('GREATER_THAN', n.math('FRACT', n.math('MULTIPLY', a, 17.0)), 0.5)
    both = n.math('MULTIPLY', n.math('ADD', band(q[0]), band(q[1])), 0.5)
    c = n.mix(srgb(0xE9E0D0), srgb(0xA31F1F), both)
    weave = n.math('MULTIPLY', n.math('SINE', n.math('MULTIPLY', q[0], 1900.0)), n.math('SINE', n.math('MULTIPLY', q[1], 1900.0)))
    c = n.mix(c, (0.75, 0.75, 0.75), n.math('MULTIPLY_ADD', weave, 0.16, 0.16), 'MULTIPLY')
    n.surface(Base_Color=c, Roughness=0.95, Sheen_Weight=0.25, Normal=n.new('Bump', {'Strength': 0.3, 'Distance': 0.0004, 'Height': weave}).outputs[0])
    o = mesh('cloth', p, kit.grid(n_, n_)[:, ::-1], n.mat, uv=np.stack([u + 0.5, v + 0.5], -1).reshape(-1, 2))
    if kept.exists():
        return finish_cloth(o)
    floor = box('cloth.floor', (-0.9, TABLE - 0.02, -0.4), (0.2, TABLE, 0.6))
    block = box('cloth.block', (-0.172, TABLE, -0.20), (0.1, 0.02, 0.17))
    for b in (floor, block):
        b.modifiers.new('hit', 'COLLISION')
        b.collision.thickness_outer, b.collision.cloth_friction = 0.0012, 14
    m = o.modifiers.new('cloth', 'CLOTH')
    st = m.settings
    st.quality, st.mass, st.tension_stiffness, st.compression_stiffness, st.shear_stiffness, st.bending_stiffness, st.air_damping = 6, 0.22, 25, 25, 12, 1.6, 2.5
    m.collision_settings.distance_min, m.collision_settings.use_self_collision, m.collision_settings.self_distance_min = 0.0012, True, 0.0014
    m.point_cache.frame_start, m.point_cache.frame_end = 1, 42
    s.frame_start, s.frame_end = 1, 42
    for f in range(1, 43):
        s.frame_set(f)
    me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    o.modifiers.clear()
    o.data = me
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    PAINT.mkdir(parents=True, exist_ok=True)
    np.save(kept, np.stack([co[:, 0], co[:, 2], -co[:, 1]], -1))
    s.frame_set(1)
    for b in (floor, block):
        bpy.data.objects.remove(b)
    finish_cloth(o)


def finish_cloth(o):
    # 撫平布邊的小縐褶，大的摺痕留著
    flat = o.modifiers.new('smooth', 'SMOOTH')
    flat.factor, flat.iterations = 0.5, 14
    so = o.modifiers.new('thick', 'SOLIDIFY')
    so.thickness = 0.0007
    sub = o.modifiers.new('sub', 'SUBSURF')
    sub.levels = sub.render_levels = 1


# ───────────────────────── 光 ─────────────────────────


def lights():
    from mathutils import Vector
    s = bpy.context.scene
    made = {k: [] for k in LIGHTS}
    d = bpy.data.lights.new('sun', 'SUN')
    d.energy, d.color, d.angle = SUN_POWER, SUN_COLOR, math.radians(0.9)
    o = bpy.data.objects.new('sun', d)
    o.rotation_euler = Vector(V(np.array(SUN))).to_track_quat('Z', 'Y').to_euler()
    s.collection.objects.link(o)
    made['sun'].append(o)
    # 窗框：只擋太陽。算好讓一整格陽光蓋住鍋子和盤子，窗櫺的影子落在旁邊
    black = plain('frame', 0x101010, 0.9)
    far = 2.0
    c = np.array(SUN) * far
    e1 = np.cross((0, 1, 0), SUN)
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(SUN, e1)

    def bar(u0, u1, v0, v1):
        q = [c + e1 * u + e2 * v for u, v in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))]
        o = mesh('gobo', q, [[0, 1, 2, 3]], black)
        o.visible_camera = o.visible_glossy = o.visible_diffuse = o.visible_transmission = False
        made['sun'].append(o)
    bar(-2.5, -0.62, -2.5, 2.5), bar(0.44, 2.5, -2.5, 2.5)
    bar(-2.5, 2.5, 0.50, 2.5), bar(-2.5, 2.5, -2.5, -0.62)
    bar(-0.62, 0.44, -0.262, -0.215)
    # 窗戶：後面偏左，兩扇各兩格；油面上看到的就是它
    sky = Nodes('window')
    pos = sky.place('UV')
    y = sky.new('SeparateXYZ', {0: pos}).outputs[1]
    e = sky.new('Emission', {'Color': sky.mix((0.80, 0.90, 1.0), (0.62, 0.80, 1.0), y), 'Strength': 13.0})
    sky.t.links.new(e.outputs[0], sky.out.inputs[0])
    z = -1.75
    for i in range(3):
        for j in range(2):
            x0, y0 = -1.62 + i * 0.52, 0.52 + j * 0.78
            o = mesh('window', [(x0, y0, z), (x0 + 0.48, y0, z), (x0 + 0.48, y0 + 0.73, z), (x0, y0 + 0.73, z)], [[0, 1, 2, 3]], sky.mat, uv=[(0, j / 2), (1, j / 2), (1, j / 2 + 0.5), (0, j / 2 + 0.5)])
            o.visible_shadow = False
            made['sky'].append(o)
    # 房間：牆和天花板接到窗光、燈光再彈回來
    cream, wood = plain('room', 0xD8CDB8, 0.9), plain('room.floor', 0x6E4F34, 0.7)
    walls = [([(-2.2, -0.9, -1.8), (2.4, -0.9, -1.8), (2.4, 2.0, -1.8), (-2.2, 2.0, -1.8)], cream), ([(-2.2, -0.9, 2.6), (-2.2, -0.9, -1.8), (-2.2, 2.0, -1.8), (-2.2, 2.0, 2.6)], cream),
             ([(2.4, -0.9, -1.8), (2.4, -0.9, 2.6), (2.4, 2.0, 2.6), (2.4, 2.0, -1.8)], cream), ([(2.4, -0.9, 2.6), (-2.2, -0.9, 2.6), (-2.2, 2.0, 2.6), (2.4, 2.0, 2.6)], cream),
             ([(-2.2, 2.0, -1.8), (2.4, 2.0, -1.8), (2.4, 2.0, 2.6), (-2.2, 2.0, 2.6)], cream), ([(-2.2, -0.9, 2.6), (2.4, -0.9, 2.6), (2.4, -0.9, -1.8), (-2.2, -0.9, -1.8)], wood)]
    for i, (q, m) in enumerate(walls):
        o = mesh(f'room.{i}', q, [[0, 1, 2, 3]], m)
        # 太陽是從窗戶進來的，牆不要擋
        o.visible_shadow = False
    # 牆上掛的鍋鏟、櫃子：反射裡有東西看才不會太乾淨
    box('room.shelf', (0.45, 0.62, -1.80), (1.9, 0.66, -1.50), plain('shelf', 0x5B3D26, 0.6))
    for i, (x, w, h, col) in enumerate(((0.55, 0.12, 0.22, 0x8C3B2A), (0.75, 0.10, 0.30, 0x3E5B4A), (0.93, 0.16, 0.16, 0xB08A55), (1.18, 0.11, 0.26, 0x2F3E57), (1.40, 0.20, 0.20, 0xC9BFA8))):
        box('room.jar', (x, 0.66, -1.74), (x + w, 0.66 + h, -1.60), plain(f'jar{i}', col, 0.35), 0.02)
    # 吊燈：在右上方，畫面外
    at = np.array((0.34, 0.86, -0.30))
    p, f = lathe([(0.02, 0.16), (0.05, 0.155), (0.13, 0.06), (0.165, 0.0)], 96)
    n = Nodes('shade')
    n.surface(Base_Color=srgb(0x2B4A40), Roughness=0.35)
    shade = mesh('pendant', p + at, f, n.mat)
    so = shade.modifiers.new('thick', 'SOLIDIFY')
    so.thickness = 0.002
    shade.data.materials.append(plain('shade.in', 0xE8DFCB, 0.7))
    so.material_offset = 1
    made['lamp'].append(shade)
    bulb = kit.light_ball('bulb', at + (0, 0.035, 0), (0.042, 0.042, 0.042), (1.0, 0.62, 0.30), 95.0)
    bulb.visible_shadow = False
    made['lamp'].append(bulb)
    # 爐火照出來的藍光：一圈小小的光，在鍋底下面
    for k in range(12):
        a = k / 12 * TAU
        r = 0.068
        made['flame'].append(kit.light_ball('fire', (r * math.cos(a), -0.0165, r * math.sin(a)), (0.012, 0.005, 0.012), (0.10, 0.28, 1.0), 60.0))
    return made


def build():
    s = kit.start()
    s.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0
    table()
    knob_ = stove()
    pan()
    board()
    plate()
    eggs()
    mug()
    cloth()
    # 反射的光斑會有雜點，但是玻璃、金屬上的窗戶倒影一定要有
    s.cycles.blur_glossy = 0.3
    return lights(), knob_


# ───────────────────────── 算圖 ─────────────────────────


def spot(p):
    """世界裡的一點 → 畫面上的位置（0～1，左下角是原點）"""
    a = math.radians(PITCH)
    d = np.array(p, float) - EYE
    f = np.array((0, -math.sin(a), -math.cos(a)))
    up = np.array((0, math.cos(a), -math.sin(a)))
    k = FAR / (d @ f)
    return 0.5 + d[0] * k / COVER, 0.5 + (d @ up) * k / (COVER / RATIO), k


def turn_knob(out, size, knob_, spp, only):
    """旋鈕轉一圈，每個角度只算那一小塊；三種燈的亮度放進紅綠藍"""
    from mathutils import Matrix
    s = bpy.context.scene
    W, H = size
    mid = np.array(KNOB) + np.array(SLOPE) * 0.008
    u, v, k = spot(mid)
    n = round(KNOB_R * k / COVER * W)
    px, py = round(u * W) - n, round(v * H) - n
    s.render.use_border = s.render.use_crop_to_border = True
    s.render.border_min_x, s.render.border_max_x = px / W, (px + 2 * n) / W
    s.render.border_min_y, s.render.border_max_y = py / H, (py + 2 * n) / H
    rest = knob_.matrix_world.copy()
    got = []
    for light in LIGHTS[:3]:
        only(light)
        frames = []
        for i in range(KNOB_STEPS):
            knob_.matrix_world = rest @ Matrix.Rotation(-i / KNOB_STEPS * TAU, 4, 'Z')
            bpy.context.view_layer.update()
            s.cycles.seed = i
            frames.append(kit.render(out / 'turn.exr', spp)[: 2 * n, : 2 * n])
        got.append(np.stack(frames))
    knob_.matrix_world = rest
    s.cycles.seed = 0
    s.render.use_border = s.render.use_crop_to_border = False
    np.save(out / 'knob.npy', np.stack(got).astype(np.float32))
    (out / 'knob.json').write_text(json.dumps([px / W, py / H, 2 * n / W, 2 * n / H]))


def probe(out, spp, only):
    """鍋子中間往四面八方看到的光（上半球就夠了，下半球留給鍋底）"""
    s = bpy.context.scene
    cam = bpy.data.cameras.new('probe')
    cam.type = 'PANO'
    cam.panorama_type = 'EQUIRECTANGULAR'
    o = bpy.data.objects.new('probe', cam)
    s.collection.objects.link(o)
    o.location = V((0, 0.012, 0))
    # 正中央看著 −z（畫面的遠處），上面是天花板
    o.rotation_euler = (math.pi / 2, 0, 0)
    was = s.camera, s.render.resolution_x, s.render.resolution_y
    s.camera = o
    s.render.resolution_x, s.render.resolution_y = 1024, 512
    hidden = [b for b in s.objects if b.name == 'bulb']
    for name in LIGHTS[:3]:
        only(name)
        for b in hidden:
            b.visible_camera = True
        kit.render(out / f'probe-{name}.exr', spp)
    for b in hidden:
        b.visible_camera = False
    s.camera, s.render.resolution_x, s.render.resolution_y = was


def masks(out, size):
    """紅：鍋底和鍋壁裡面（有油的地方）；綠：盤子和紙巾；藍：鍋子外面和握把（擋住火焰）"""
    s = bpy.context.scene
    s.cycles.use_denoising = False
    for o in s.objects:
        if o.type != 'MESH' or o.hide_render:
            continue
        n = o.name
        c = (0, 1, 0) if n.startswith('plate') else (0, 0, 1) if n.startswith('pan') else (0, 0, 0)
        flat = bpy.data.materials.get(f'flat{c}') or kit.glow(f'flat{c}', c, 1.0)
        for i in range(len(o.data.materials)):
            o.data.materials[i] = flat
        if n in ('pan', 'pan.mid'):
            o.data.materials[0] = kit.glow('flat.in', (1, 0, 0), 1.0)
    kit.render(out / 'mask.exr', 64)


def octa(im, n):
    """全景 → 上半球攤成正方形（八面體），中間是正上方"""
    import cv2
    y, x = np.mgrid[0:n, 0:n]
    u, v = (x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1
    # 半球的八面體展開：轉 45 度，整個正方形都用得到
    a, b = (u + v) / 2, (u - v) / 2
    d = np.stack([a, 1 - np.abs(a) - np.abs(b), b], -1)
    d /= np.linalg.norm(d, axis=-1, keepdims=True)
    # Blender 的全景：中間是 −z（往前），右邊是 +x
    lon, lat = np.arctan2(d[..., 0], -d[..., 2]), np.arcsin(np.clip(d[..., 1], -1, 1))
    h, w = im.shape[:2]
    mx, my = (lon / TAU + 0.5) * w - 0.5, (0.5 - lat / math.pi) * h - 0.5
    big = np.concatenate([im[:, -8:], im, im[:, :8]], 1).astype(np.float32)
    k = max(1, w / 4 / n)
    big = cv2.GaussianBlur(big, (0, 0), 0.45 * k) if k > 1 else big
    return cv2.remap(big, (mx + 8).astype(np.float32), my.astype(np.float32), cv2.INTER_LINEAR)


def harmonics(im):
    """四面八方的光 → 九個係數，拿來算不亮面的打光（Ramamoorthi 2001）"""
    h, w = im.shape[:2]
    lat = (0.5 - (np.arange(h) + 0.5) / h) * math.pi
    lon = ((np.arange(w) + 0.5) / w - 0.5) * TAU
    lo, la = np.meshgrid(lon, lat)
    x, y, z = np.cos(la) * np.sin(lo), np.sin(la), -np.cos(la) * np.cos(lo)
    area = np.cos(la) * (math.pi / h) * (TAU / w)
    basis = [0.282095 + 0 * x, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)]
    keep = [math.pi] + [2 * math.pi / 3] * 3 + [math.pi / 4] * 5
    return [[float((im[..., c] * b * area).sum() * k) for c in range(3)] for b, k in zip(basis, keep)]


def pack(out, web):
    x = {n: kit.load(out / f'{n}.exr') for n in (*LIGHTS, 'mask')}
    h, w = x['sun'].shape[:2]
    top = lambda a, q: float(np.percentile(a, q))
    scale = {'sun': top(x['sun'], 99.4), 'sky': top(x['sky'], 99.6), 'lamp': top(x['lamp'], 99.6), 'flame': top(x['flame'], 99.9)}
    info = {'scale': scale, 'sun': list(SUN), 'sunLight': [SUN_POWER * c for c in SUN_COLOR]}
    shots = [('probe-' + n, kit.load(out / f'probe-{n}.exr')) for n in LIGHTS[:3]]
    info['sh'] = {n[6:]: harmonics(a) for n, a in shots}
    info['env'] = {}
    for n, a in shots:
        o = octa(a, 256)
        peak = top(o, 99.7)
        info['env'][n[6:]] = peak
        kit.webp(web / f'{n}.webp', o / peak, 88)
    knobs = np.load(out / 'knob.npy') if (out / 'knob.npy').exists() else None
    for tag, k in (('', 1.0), ('-s', 0.5)):
        W, H = round(w * k), round(h * k)
        size = lambda a, q=1.0: kit.shrink(a.astype(np.float32), round(W * q), round(H * q))
        for n, q, part in (('sun', 82, 1.0), ('sky', 82, 1.0), ('lamp', 80, 1.0), ('flame', 76, 0.5)):
            kit.webp(web / f'{n}{tag}.webp', size(x[n] / scale[n], part), q)
        kit.webp(web / f'mask{tag}.webp', size(x['mask'], 0.75), 100, lossless=True, encode=False)
        if knobs is not None:
            m = max(8, round(knobs.shape[2] * k))
            f = np.stack([np.stack([kit.shrink(a, m, m).mean(-1) for a in l]) / scale[n] for l, n in zip(knobs, LIGHTS)], -1)
            kit.webp(web / f'knob{tag}.webp', np.concatenate([np.concatenate(list(f[r * 8: r * 8 + 8]), 1) for r in range(KNOB_STEPS // 8)], 0), 86)
    if knobs is not None:
        info['knob'] = json.loads((out / 'knob.json').read_text())
        # 旋鈕是灰黑色的，只存亮度；三種燈各自的顏色另外記
        info['knobTint'] = [[float(v) for v in l.mean((0, 1, 2)) / max(l.mean(), 1e-9)] for l in knobs]
    (web / 'plates.json').write_text(json.dumps(info) + '\n', encoding='utf-8')
    print({k: info[k] for k in ('scale', 'env')})


def main():
    a = kit.args()
    w = a.size or (1024 if a.quick else 2560)
    size = (w, round(w / RATIO))
    spp = a.spp or (48 if a.quick else 320)
    out = pathlib.Path(a.out or PAINT)
    if a.only == 'pack':
        return pack(out, kit.TOOLS / 'bacon/plates')
    made, knob_ = build()
    log('built')
    fov = math.degrees(2 * math.atan(COVER / RATIO / 2 / FAR))
    kit.look_at(EYE, TARGET, fov, size)
    every = {o: k for k, v in made.items() for o in v}

    def only(name):
        for o, k in every.items():
            o.hide_render = k != name

    if a.quick and not a.only:
        from numpy import percentile as pc
        parts = {}
        for n in LIGHTS:
            only(n)
            parts[n] = kit.render(out / 'quick.exr', spp)
            print(n, pc(parts[n], 50), pc(parts[n], 99))
        day = parts['sun'] * 0.55 + parts['sky'] * 0.8
        night = parts['lamp'] + parts['sky'] * np.array((0.010, 0.016, 0.03)) + parts['flame'] * 0.5
        kit.save_jpg(out / 'q-day.jpg', kit.film(day / pc(day, 97) * 0.9))
        kit.save_jpg(out / 'q-night.jpg', kit.film(night / pc(night, 97) * 0.9))
        return
    names = a.only.split(',') if a.only else [*LIGHTS, 'probe', 'knob', 'mask', 'pack']
    for n in names:
        if n == 'knob':
            turn_knob(out, size, knob_, max(48, spp // 3), only)
        elif n == 'probe':
            probe(out, 256, only)
        elif n in LIGHTS:
            only(n)
            x = kit.render(out / f'{n}.exr', spp)
            kit.save_jpg(out / f'{n}.jpg', kit.film(x / np.percentile(x, 98) * 0.9))
    if 'mask' in names:
        only('none')
        masks(out, size)
    if 'pack' in names:
        pack(out, kit.TOOLS / 'bacon/plates')


if __name__ == '__main__':
    main()
