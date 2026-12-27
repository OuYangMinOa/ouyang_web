"""老電視那一頁的客廳：木櫃上的映像管電視、檯燈、日曆、掛鐘，窗外的街燈透過鐵窗花照在牆上。

    python scripts/calm/fetch.py tv                 先下載模型和材質
    python scripts/calm/tv.py --quick               小張的預覽，看構圖
    python scripts/calm/tv.py --size 2560 --spp 320 正式的，一盞燈一張，最後打包到 src/tools/tv/plates/

要裝了 bpy 的 Python（Blender 5.x）。電視的畫面、天線的兩根桿子、日曆的日期、時鐘的指針是網頁即時畫的，
這裡只算它們照出來的光；旋鈕先轉好 48 個角度各算一張。座標：公尺，原點在櫃子的桌面、電視中央底下。
"""
import json
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bpy
import numpy as np
from PIL import Image, ImageDraw, ImageFont

import kit
from kit import TAU, V, Nodes, bevel, box, group, lathe, light_ball, log, mesh, model, photo, plain, srgb, tube

# ── 這一段跟 src/tools/tv/looks.ts 一致 ──
EYE = (0.05, 0.42, 3.0)
COVER, AIM, RATIO = 1.62, 0.315, 4 / 3
WALL = -0.34
#: 電視往左轉幾度（面向檯燈）
TURN = -8.0
#: 螢幕玻璃（電視自己的座標）：中心、半寬、半高、中央的 z、左右和上下往後彎多少
GLASS = dict(x=-0.0655, y=0.259, a=0.1915, b=0.145, z=0.1915, bx=0.0125, by=0.0105)
#: 旋鈕的軸心（電視自己的座標）和半徑
KNOBS = {'channel': (0.212, 0.345), 'volume': (0.212, 0.265)}
KNOB_R = 0.031
KNOB_STEPS = 48
#: 檯燈、窗外的天光、街燈（換成橘色就是夕陽）
LIGHTS = ('lamp', 'window', 'street')
#: 天線底座的上緣（電視自己的座標）
AERIAL = (-0.05, 0.4885, 0.045)
#: 日曆那張紙和時鐘的中心（牆面上）
PAGE = (0.545, 0.605, 0.172, 0.226)
CLOCK = (0.79, 0.70, 0.098)
Z_PAGE, Z_CLOCK = WALL + 0.021, WALL + 0.030
# ───────────────────────────────────────────

PAINT = kit.CACHE / 'tv'
FONTS = pathlib.Path('C:/Windows/Fonts')
LAMP = (-0.585, 0.0, 0.20)
WARM = (1.0, 0.60, 0.29)


def onto(p):
    """電視自己的座標 → 客廳的座標"""
    a = math.radians(TURN)
    x, y, z = p
    return (x * math.cos(a) + z * math.sin(a), y, -x * math.sin(a) + z * math.cos(a))


def paint(name, w, h, draw, mode='RGB', back=(255, 255, 255)):
    """用 PIL 畫一張貼圖"""
    im = Image.new(mode, (w, h), back)
    draw(ImageDraw.Draw(im), im)
    PAINT.mkdir(parents=True, exist_ok=True)
    path = PAINT / f'{name}.png'
    im.save(path)
    return path


def font(name, size):
    return ImageFont.truetype(str(FONTS / name), size)


def picture(name, path, rough=0.6, **extra):
    n = Nodes(name)
    c = n.image(path, n.place('UV'), True)
    return n.surface(Base_Color=c, Roughness=rough, **extra)


def quad(name, x0, x1, y0, y1, z, mat, where=None):
    return mesh(name, [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], [[0, 1, 2, 3]], mat, uv=[[0, 0], [1, 0], [1, 1], [0, 1]], smooth=False, where=where)


# ───────────────────────── 房間 ─────────────────────────


def wall(where):
    """下半截綠漆、上半截白灰的老牆"""
    line = 0.565

    def painted(n, c, r):
        y = n.new('SeparateXYZ', {0: n.new('NewGeometry').outputs['Position']}).outputs[2]
        # 手刷的，交界不會是直的
        w = n.noise(9.0, 3, vector=n.place('Object'))
        y = n.math('ADD', y, n.math('MULTIPLY_ADD', w, 0.004, -0.002))
        grey = n.new('RGBToBW', {0: c}).outputs[0]
        grain = n.math('MULTIPLY_ADD', grey, 1.1, 0.42)
        dirt = n.noise(2.2, 7, 0.62, n.place('Object'))
        dirt = n.ramp(dirt, [(0.30, 0.80), (0.62, 1.0)])
        tone = lambda col: n.mix(n.mix(srgb(col), grain, 1.0, 'MULTIPLY'), dirt, 1.0, 'MULTIPLY')
        green, cream, band = tone(0x86AE96), tone(0xD8CDB4), tone(0x3F6350)
        low = n.math('LESS_THAN', y, line)
        mid = n.math('MULTIPLY', n.math('GREATER_THAN', y, line - 0.013), low)
        c = n.mix(n.mix(cream, green, low), band, mid)
        # 油漆比較亮，白灰是霧的
        r = n.math('ADD', n.math('MULTIPLY', low, -0.42), n.math('MULTIPLY_ADD', r, 0.25, 0.70))
        return c, r

    mat = photo('painted_plaster_wall', 1.5, coords='UV', normal=0.9, then=painted)
    x, y = (-2.4, 2.4), (-1.1, 1.6)
    mesh('wall', [[x[0], y[0], WALL], [x[1], y[0], WALL], [x[1], y[1], WALL], [x[0], y[1], WALL]], [[0, 1, 2, 3]], mat, uv=[[x[0], y[0]], [x[1], y[0]], [x[1], y[1]], [x[0], y[1]]], where=where)
    # 明管：老房子的電線走在牆外面
    duct = plain('duct', 0xCFC5AC, 0.42)
    box('wall.duct', (0.352, -1.1, WALL), (0.370, 1.6, WALL + 0.011), duct, 0.002, where)
    for y in (0.17, 0.98):
        box('wall.clip', (0.347, y, WALL), (0.375, y + 0.012, WALL + 0.0135), duct, 0.0015, where)
    # 畫面外的房間：地板、天花板、後面的牆。光會在裡面彈，玻璃也才有東西可以映
    plaster = plain('room', (0.52, 0.47, 0.38), 0.9)
    box('room.back', (-2.4, -1.1, 3.9), (2.4, 1.6, 3.95), plaster, where=where)
    box('room.left', (-2.45, -1.1, WALL), (-2.4, 1.6, 3.9), plaster, where=where)
    box('room.right', (2.4, -1.1, WALL), (2.45, 1.6, 3.9), plaster, where=where)
    box('room.top', (-2.4, 1.6, WALL), (2.4, 1.65, 3.9), plaster, where=where)
    floor = photo('old_wooden_floor_02', 1.6, coords='Object')
    box('room.floor', (-2.4, -1.15, WALL), (2.4, -1.1, 3.9), floor, where=where)
    # 後牆的門和掛畫，映在螢幕玻璃上
    box('room.door', (0.75, -1.1, 3.86), (1.55, 0.95, 3.9), plain('door', 0x5A3A24, 0.5), 0.004, where)
    box('room.poster', (-1.2, 0.1, 3.87), (-0.4, 0.8, 3.9), plain('poster', 0xE4DCC8, 0.6), 0.004, where)
    model('ArmChair_01', (-0.75, -1.1, 2.75), 1.0, 165, where=where)


def cupboard(where):
    """電視下面的木櫃；桌面另外做一塊，漆得亮亮的"""

    def worn(n, c, r):
        # 漆面有細細的刮痕和擦過的痕跡
        s = n.noise(3.0, 8, 0.7, n.map(n.place('Object'), (1, 9, 1)))
        return c, n.math('ADD', r, n.math('MULTIPLY', n.ramp(s, [(0.48, 0.0), (0.72, 1.0)]), 0.10))

    mat = photo('wood_table_001', 1.1, coords='UV', bright=1.25, sat=0.95, rough=(0.55, 0.06), normal=0.45, then=worn)
    mat.name = 'varnish'
    x, z = (-1.0, 1.0), (WALL + 0.004, 0.565)
    t, n = 0.034, 10
    # 前緣磨圓
    arc = [(z[1] - 0.012 + 0.012 * math.sin(a), -0.012 + 0.012 * math.cos(a)) for a in np.linspace(0, math.pi / 2, n)]
    edge = [(z[0], 0.0), *arc, (z[1], -t + 0.004), (z[1] - 0.004, -t)]
    run = np.concatenate([[0], np.cumsum([math.dist(a, b) for a, b in zip(edge, edge[1:])])])
    p = [[xx, y, zz] for (zz, y) in edge for xx in x]
    uv = [[xx, -r] for r in run for xx in x]
    f = [[2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1] for i in range(len(edge) - 1)]
    mesh('top', p, f, mat, uv=uv, where=where)
    model('vintage_wooden_drawer_01', (0, -1.122, 0.09), 1.0, 0, where=where)


# ───────────────────────── 電視 ─────────────────────────


def islands(o):
    """模型裡沒有連在一起的零件：[(面的編號, 最小角, 最大角)]，網頁的座標方向"""
    me = o.data
    e = np.empty(len(me.edges) * 2, np.int64)
    me.edges.foreach_get('vertices', e)
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    e = e.reshape(-1, 2)
    n = len(me.vertices)
    _, tag = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)), directed=False)
    co = np.empty(n * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    p = np.stack([co[:, 0], co[:, 2], -co[:, 1]], -1)
    face = np.array([tag[f.vertices[0]] for f in me.polygons])
    return [(np.nonzero(face == t)[0], p[tag == t].min(0), p[tag == t].max(0)) for t in range(tag.max() + 1)]


def part(o, faces, name, where, pivot=(0, 0, 0)):
    """把幾個面拆成新的物件，原點放在 `pivot`"""
    import bmesh
    c = o.copy()
    c.data = o.data.copy()
    c.name = c.data.name = name
    bm = bmesh.new()
    bm.from_mesh(c.data)
    keep = set(int(i) for i in faces)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keep], context='FACES')
    from mathutils import Matrix, Vector
    bm.transform(Matrix.Translation(-Vector(V(pivot))))
    bm.to_mesh(c.data)
    bm.free()
    where.objects.link(c)
    c.matrix_world = Matrix.Translation(Vector(V(onto(pivot)))) @ Matrix.Rotation(math.radians(TURN), 4, 'Z')
    return c


def television(where):
    src = model('Television_01', where=where)[0]
    all_ = islands(src)
    hit = lambda lo, hi, p: all(l - 0.004 <= a and b <= h + 0.004 for l, a, b, h in zip(lo, p[1], p[2], hi))
    g = GLASS
    screen = [p for p in all_ if hit((g['x'] - g['a'], g['y'] - g['b'], 0.16), (g['x'] + g['a'], g['y'] + g['b'], 0.195), p)]
    knobs = {k: [p for p in all_ if hit((x - 0.026, y - 0.026, 0.19), (x + 0.026, y + 0.026, 0.215), p)] for k, (x, y) in KNOBS.items()}
    assert len(screen) == 1 and all(len(v) == 1 for v in knobs.values()), (len(screen), knobs)
    gone = {id(p) for p in [*screen, *(v[0] for v in knobs.values())]}
    part(src, np.concatenate([p[0] for p in all_ if id(p) not in gone]), 'tv.body', where)
    turning = {k: part(src, v[0][0], f'tv.knob.{k}', where, (*KNOBS[k], 0.196)) for k, v in knobs.items()}
    bpy.data.objects.remove(src)

    # 映像管：平滑的弧面，邊緣伸進框裡
    n = 40
    u, v = np.meshgrid(np.linspace(-1.04, 1.04, n + 1), np.linspace(-1.04, 1.04, n + 1))
    p = np.stack([g['x'] + g['a'] * u, g['y'] + g['b'] * v, g['z'] - g['bx'] * u * u - g['by'] * v * v], -1).reshape(-1, 3)
    p = np.array([onto(q) for q in p])
    tube_ = Nodes('tube')
    # 每一格的光往隔壁漸漸淡出，反射在桌面上才不會看到格子
    uv = tube_.new('SeparateXYZ', {0: tube_.place('UV')}).outputs
    at = {k: tube_.new('Value') for k in ('column', 'row', 'on')}
    m = tube_.math
    hat = lambda x, lo, step, k: m('MAXIMUM', 0.0, m('SUBTRACT', 1.0, m('ABSOLUTE', m('SUBTRACT', m('DIVIDE', m('SUBTRACT', m('MINIMUM', m('MAXIMUM', x, lo), 1 - lo), lo), step), k))))
    seen = m('SUBTRACT', 1.0, tube_.new('LightPath').outputs['Is Camera Ray'])
    power = m('MULTIPLY', m('MULTIPLY', hat(uv[0], 1 / 6, 1 / 3, at['column'].outputs[0]), hat(uv[1], 1 / 4, 1 / 2, at['row'].outputs[0])), m('MULTIPLY', at['on'].outputs[0], seen))
    tube_.surface(Base_Color=(0.030, 0.036, 0.033, 1), Roughness=0.045, Emission_Color=(1, 1, 1, 1), Emission_Strength=power)
    glass = mesh('tv.glass', p, kit.grid(n, n), tube_.mat, uv=np.stack([u / 2 + 0.5, v / 2 + 0.5], -1).reshape(-1, 2), where=where)

    # 銘板：蓋掉原本的牌子
    def plate(d, im):
        w, h = im.size
        rng = np.random.default_rng(3)
        a = np.asarray(im).astype(float) + rng.normal(0, 3.0, (h, w, 1)) + np.repeat(rng.normal(0, 4.0, (h, 1, 1)), w, 1)
        im.paste(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)))
        silver = (206, 202, 190)
        d.text((w * 0.055, h * 0.46), '歐陽', font=font('msjhbd.ttc', 108), fill=silver, anchor='lm')
        d.text((w * 0.37, h * 0.47), 'OUYANG', font=font('georgiaz.ttf', 104), fill=silver, anchor='lm')
        d.line((w * 0.37, h * 0.80, w * 0.945, h * 0.80), fill=(168, 60, 44), width=8)
    path = paint('nameplate', 976, 232, plate, back=(46, 45, 43))
    x0, x1, y0, y1 = 0.1515, 0.2725, 0.4005, 0.4285
    q = [onto(c) for c in ((x0, y0, 0.1915), (x1, y0, 0.1915), (x1, y1, 0.1915), (x0, y1, 0.1915))]
    mesh('tv.plate', q, [[0, 1, 2, 3]], picture('nameplate', path, 0.38, Metallic=0.35), uv=[[0, 0], [1, 0], [1, 1], [0, 1]], smooth=False, where=where)
    return glass, turning, at


def doily(where):
    """蕾絲墊：鉤針的花樣算成透空的貼圖，斜放一角垂在電視前面"""
    n = 1024
    y, x = np.mgrid[0:n, 0:n] / n
    line = lambda d, w: np.clip(1.5 - np.abs(d) / w, 0, 1)
    k = 5
    cx, cy = (np.floor(x * k) + 0.5) / k, (np.floor(y * k) + 0.5) / k
    dx, dy = (x - cx) * k, (y - cy) * k
    r, t = np.hypot(dx, dy), np.arctan2(dy, dx)
    a = np.zeros((n, n))
    for d, w in ((r - 0.44, 0.030), (r - 0.10, 0.026), (r - (0.25 + 0.13 * np.abs(np.cos(4 * t))), 0.024), (r - (0.19 + 0.05 * np.abs(np.sin(8 * t))), 0.020)):
        a = np.maximum(a, line(d, w))
    spokes = np.abs(((t / TAU * 16) % 1) - 0.5) * r * TAU / 16
    a = np.maximum(a, line(0.5 * r * TAU / 16 - spokes, 0.018) * (r > 0.10) * (r < 0.44))
    # 圓花之間補菱形的網
    net = np.minimum(np.abs(((x + y) * k * 2.5) % 1 - 0.5), np.abs(((x - y) * k * 2.5) % 1 - 0.5))
    a = np.maximum(a, np.clip(1.5 - (0.5 - np.maximum(np.abs(((x + y) * k * 2.5) % 1 - 0.5), np.abs(((x - y) * k * 2.5) % 1 - 0.5))) / 0.10, 0, 1) * (r > 0.44) * (net >= 0))
    e = np.minimum(np.minimum(x, 1 - x), np.minimum(y, 1 - y))
    s = np.where(np.minimum(x, 1 - x) < np.minimum(y, 1 - y), y, x)
    scallop = 0.012 + 0.012 * np.abs(np.sin(s * math.pi * 26))
    a = np.maximum(a, np.maximum(line(e - 0.040, 0.008), line(e - 0.030 + scallop, 0.007)))
    a = np.where(e < 0.024 - scallop, 0, a)
    thread = 0.86 + 0.14 * np.sin((x + y) * n * 0.42) * np.sin((x - y) * n * 0.42)
    path = paint('doily', n, n, lambda d, im: im.paste(Image.fromarray((np.stack([thread * 244, thread * 236, thread * 216, np.clip(a, 0, 1) * 255], -1)).astype(np.uint8), 'RGBA')), 'RGBA', (0, 0, 0, 0))
    m = Nodes('doily')
    im = bpy.data.images.load(str(path), check_existing=True)
    tex = m.new('TexImage', {'Vector': m.place('UV')}, image=im)
    bump = m.new('Bump', {'Strength': 0.7, 'Distance': 0.0012, 'Height': tex.outputs[1]}).outputs[0]
    mat = m.surface(Base_Color=tex.outputs[0], Alpha=tex.outputs[1], Roughness=0.9, Normal=bump, Subsurface_Weight=0.15, Subsurface_Scale=0.003)
    size, g = 0.335, 90
    u, v = np.meshgrid(np.linspace(-0.5, 0.5, g + 1), np.linspace(-0.5, 0.5, g + 1))
    # 轉 45 度；中心往前放，前面那個角超出電視上緣就垂下來
    px, pz = (u - v) * size * math.sqrt(0.5) - 0.055, -(u + v) * size * math.sqrt(0.5) + 0.028
    front, top = 0.1895, 0.4585
    over = np.maximum(pz - front, 0)
    bend = np.minimum(over, 0.006)
    q = np.stack([px, top + 0.0009 - np.maximum(over - 0.004, 0) - bend * 0.3 + 0.0006 * np.sin(px * 90) * (over == 0), np.minimum(pz, front) + bend + 0.0035 * np.sin(px * 60 + 1) * np.minimum(over / 0.03, 1)], -1).reshape(-1, 3)
    q = np.array([onto(c) for c in q])
    return mesh('tv.doily', q, kit.grid(g, g)[:, ::-1], mat, uv=np.stack([u + 0.5, v + 0.5], -1).reshape(-1, 2), where=where)


def aerial(where):
    """兔耳天線的底座；兩根桿子是網頁畫的"""
    x, y, z = AERIAL
    p, f = lathe([(0, y), (0.010, y - 0.0005), (0.016, y - 0.004), (0.020, y - 0.009), (0.036, y - 0.016), (0.043, y - 0.021), (0.0455, y - 0.026), (0.0455, y - 0.0290), (0.001, y - 0.0290)][::-1], 96)
    o = mesh('tv.aerial', [onto(np.add(c, (x, 0, z))) for c in p], f, plain('aerial', 0x17130F, 0.28), where=where)
    p, f = lathe([(0.0462, y - 0.0275), (0.0470, y - 0.0268), (0.0470, y - 0.0255), (0.0462, y - 0.0248)], 96)
    mesh('tv.aerial.ring', [onto(np.add(c, (x, 0, z))) for c in p], f, plain('ring', 0xC9B27A, 0.22, 1.0), where=where)
    for s in (-1, 1):
        p, f = lathe([(0.0001, 0.007), (0.0045, 0.0055), (0.0062, 0.002), (0.0062, -0.004), (0.0045, -0.007)][::-1], 32)
        mesh('tv.aerial.joint', [onto(np.add(c, (x + s * 0.011, y - 0.001, z))) for c in p], f, plain('joint', 0xB9B6AE, 0.25, 1.0), where=where)
    return o


# ───────────────────────── 牆上 ─────────────────────────


def calendar(where):
    """每天撕一張的日曆；紙是空白的，網頁再把今天印上去"""
    x, y, w, h = PAGE

    def card(d, im):
        W, H = im.size
        gold = (226, 186, 96)
        for i in range(-20, 60):
            d.arc((i * 60 - 60, 30 + 26 * (i % 2), i * 60 + 60, 150 + 26 * (i % 2)), 180, 360, fill=(190, 40, 30), width=5)
        d.rounded_rectangle((18, 18, W - 18, H - 18), 16, outline=gold, width=7)
        d.text((W / 2, 122), '平 安 喜 樂', font=font('kaiu.ttf', 128), fill=gold, anchor='mm')
        d.text((W / 2, H - 52), '歐陽電器行　敬贈', font=font('kaiu.ttf', 46), fill=gold, anchor='mm')
    path = paint('calendar', 840, 1360, card, back=(158, 24, 20))
    W, H = w + 0.026, h + 0.100
    y0 = y - h / 2 - 0.028
    b = box('wall.calendar', (x - W / 2, y0, WALL + 0.0005), (x + W / 2, y0 + H, WALL + 0.0035), plain('card-edge', 0x8C1C18, 0.6), where=where)
    quad('wall.calendar.face', x - W / 2, x + W / 2, y0, y0 + H, WALL + 0.0037, picture('calendar', path, 0.42), where)
    # 一疊紙，下面的角微微翹起來
    paper = plain('page', 0xEFE8D6, 0.85, Subsurface_Weight=0.1, Subsurface_Scale=0.002)
    box('wall.pages', (x - w / 2, y - h / 2, WALL + 0.0035), (x + w / 2, y + h / 2, Z_PAGE - 0.0012), plain('pages', 0xD9D0BA, 0.9), 0.0005, where)
    g = 24
    u, v = np.meshgrid(np.linspace(0, 1, g + 1), np.linspace(0, 1, g + 1))
    lift = 0.007 * np.maximum(0, 1 - v * 2.6) ** 2 * (0.35 + 0.65 * u)
    p = np.stack([x - w / 2 + u * w, y - h / 2 + v * h, Z_PAGE + lift], -1).reshape(-1, 3)
    mesh('wall.page', p, kit.grid(g, g), paper, uv=np.stack([u, v], -1).reshape(-1, 2), where=where)
    box('wall.page.clip', (x - w / 2 - 0.002, y + h / 2 - 0.012, Z_PAGE - 0.004), (x + w / 2 + 0.002, y + h / 2 + 0.004, Z_PAGE + 0.0022), plain('tin', 0xB49A56, 0.3, 1.0), 0.0015, where)
    p, f = lathe([(0, 0.004), (0.0035, 0.003), (0.0038, 0.001), (0.0015, 0.0), (0.0015, -0.01)][::-1], 24)
    mesh('wall.nail', np.stack([p[:, 0] + x, p[:, 2] + y0 + H - 0.010, p[:, 1] + WALL + 0.006], -1), f, plain('nail', 0x8B8680, 0.35, 1.0), where=where)
    return b


def clock(where):
    """掛鐘：鐘面印好數字，指針是網頁畫的"""
    x, y, r = CLOCK

    def face(d, im):
        n = im.size[0]
        c = n / 2
        for i in range(60):
            a = i / 60 * TAU
            long = i % 5 == 0
            s, e = c * (0.915 if long else 0.94), c * 0.965
            d.line((c + s * math.sin(a), c - s * math.cos(a), c + e * math.sin(a), c - e * math.cos(a)), fill=(38, 32, 28), width=9 if long else 4)
        for i in range(1, 13):
            a = i / 12 * TAU
            d.text((c + c * 0.765 * math.sin(a), c - c * 0.765 * math.cos(a)), str(i), font=font('georgiab.ttf', 132), fill=(38, 32, 28), anchor='mm')
        d.text((c, c * 0.62), '歐陽', font=font('kaiu.ttf', 62), fill=(120, 34, 26), anchor='mm')
        d.text((c, c * 1.40), 'QUARTZ', font=font('georgia.ttf', 36), fill=(96, 86, 76), anchor='mm')
    path = paint('clock', 1024, 1024, face, back=(240, 232, 212))
    n = 96
    t = np.arange(n) / n * TAU
    p = np.concatenate([[[x, y, Z_CLOCK - 0.006]], np.stack([x + r * np.cos(t), y + r * np.sin(t), np.full(n, Z_CLOCK - 0.006)], -1)])
    uv = np.concatenate([[[0.5, 0.5]], np.stack([0.5 + 0.5 * np.cos(t), 0.5 + 0.5 * np.sin(t)], -1)])
    i = np.arange(n)
    mesh('wall.clock.face', p, np.stack([np.zeros(n, int), i + 1, (i + 1) % n + 1], -1), picture('clock', path, 0.5), uv=uv, where=where)
    q, f = lathe([(r - 0.001, -0.006), (r, 0.006), (r + 0.004, 0.010), (r + 0.010, 0.0105), (r + 0.0165, 0.006), (r + 0.019, -0.002), (r + 0.019, -0.030)][::-1], 128)
    mesh('wall.clock', np.stack([q[:, 0] + x, q[:, 2] + y, q[:, 1] + Z_CLOCK], -1), f, plain('rim', 0x4A2A18, 0.25, Coat_Weight=0.6, Coat_Roughness=0.1), where=where)


# ───────────────────────── 桌上 ─────────────────────────


def lamp(where):
    """檯燈：陶瓷燈座、亞麻燈罩，光從布透出來"""
    x, y, z = LAMP
    prof = [(0.001, 0), (0.062, 0), (0.066, 0.004), (0.066, 0.012), (0.058, 0.018), (0.050, 0.024), (0.068, 0.050), (0.080, 0.085), (0.080, 0.115), (0.068, 0.150), (0.045, 0.180), (0.028, 0.196), (0.022, 0.206), (0.024, 0.212), (0.018, 0.218), (0.001, 0.219)]
    # 用曲線把輪廓補圓
    from scipy.interpolate import PchipInterpolator
    pr = np.array(prof)
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(pr, axis=0).T))])
    ss = np.linspace(0, s[-1], 160)
    pr = np.stack([PchipInterpolator(s, pr[:, 0])(ss), PchipInterpolator(s, pr[:, 1])(ss)], -1)
    p, f = lathe(pr, 128)
    m = Nodes('glaze')
    pos = m.place('Object')
    crackle = m.new('TexVoronoi', {'Vector': pos, 'Scale': 90.0}, feature='DISTANCE_TO_EDGE').outputs[0]
    c = m.mix(srgb(0x1E4A40), srgb(0x3E7F69), m.ramp(m.noise(14, 5, vector=pos), [(0.35, 0.0), (0.7, 1.0)]))
    c = m.mix(srgb(0x0D201B), c, m.ramp(crackle, [(0.0, 0.35), (0.035, 1.0)]))
    glaze = m.surface(Base_Color=c, Roughness=0.16, Coat_Weight=1.0, Coat_Roughness=0.03)
    mesh('thing.lamp', p + np.array([x, y, z]), f, glaze, where=where)
    brass = plain('brass', 0xB08A45, 0.24, 1.0)
    p, f = tube([(x, y + 0.215, z), (x, y + 0.30, z)], 0.0055, 20)
    mesh('thing.lamp.stem', p, f, brass, where=where)
    # 燈罩
    y0, y1, r0, r1 = y + 0.262, y + 0.452, 0.158, 0.098
    n = 160
    t = np.arange(n + 1) / n * TAU
    h = np.linspace(0, 1, 13)
    q = np.stack([np.stack([x + (r0 + (r1 - r0) * k) * np.cos(t), np.full(n + 1, y0 + (y1 - y0) * k), z + (r0 + (r1 - r0) * k) * np.sin(t)], -1) for k in h]).reshape(-1, 3)
    uv = np.stack([np.stack([t / TAU * 0.86, np.full(n + 1, k * 0.2)], -1) for k in h]).reshape(-1, 2)
    m = Nodes('shade')
    tex = kit.CACHE / 'tex'
    at = m.map(m.place('UV'), (1 / 0.22,) * 3)
    c = m.image(next(tex.glob('rough_linen-color.*')), at, True)
    c = m.new('HueSaturation', {'Saturation': 0.0, 'Value': 1.55, 'Color': c}).outputs[0]
    c = m.mix(c, srgb(0xF3DFB9), 1.0, 'MULTIPLY')
    nor = m.new('NormalMap', {'Strength': 0.8, 'Color': m.image(next(tex.glob('rough_linen-normal.*')), at)}).outputs[0]
    d, tr = m.new('BsdfDiffuse', {'Color': c, 'Normal': nor}), m.new('BsdfTranslucent', {'Color': c, 'Normal': nor})
    mix = m.new('MixShader', {0: 0.42, 1: d, 2: tr})
    m.t.links.new(mix.outputs[0], m.out.inputs[0])
    mesh('thing.shade', q, kit.grid(n, 12), m.mat, uv=uv, where=where)
    trim = plain('trim', 0xC9A66B, 0.6)
    for yy, rr in ((y0, r0), (y1, r1)):
        p, f = tube([(x + rr * math.cos(a), yy, z + rr * math.sin(a)) for a in np.linspace(0, TAU, 129)], 0.0028, 10, False)
        mesh('thing.shade.trim', p, f, trim, where=where)
    # 拉繩
    p, f = tube([(x + 0.03, y + 0.30, z + 0.05), (x + 0.031, y + 0.225, z + 0.051)], 0.0009, 8)
    mesh('thing.pull', p, f, brass, where=where)
    p, f = lathe([(0.0001, -0.008), (0.004, -0.004), (0.0045, 0.0), (0.003, 0.006), (0.0001, 0.008)], 24)
    mesh('thing.pull.end', p + np.array([x + 0.031, y + 0.220, z + 0.051]), f, brass, where=where)
    bulb = light_ball('bulb', (x, y + 0.352, z), (0.021, 0.030, 0.021), WARM, 260.0)
    return bulb


def things(where):
    lift = 0.0005
    model('rubber_duck_toy', (-0.335, lift, 0.395), 0.33, 205 - 180, where=where)
    model('plastic_thermos', (0.475, lift, 0.02), 0.86, 28, where=where)
    model('potted_plant_04', (0.665, lift, 0.10), 1.08, 40, where=where)
    # 茶杯：模型裡一整組擺開，搬到自己的位置
    for part_, off in (('tea_set_01_saucer_circular_04', (0.153, 0.188)), ('tea_set_01_cup_small_01', (0.153, -0.048))):
        for o in model('tea_set_01', only=[part_], where=where):
            from mathutils import Matrix, Vector
            c = Vector(V((0.40, lift + (0.0045 if 'cup' in part_ else 0), 0.375)))
            o.matrix_world = Matrix.Translation(c) @ Matrix.Rotation(math.radians(35), 4, 'Z') @ Matrix.Scale(1.0, 4) @ Matrix.Translation(Vector((-off[0], -off[1], 0))) @ o.matrix_world
    # 杯裡的茶
    t = np.arange(48) / 48 * TAU
    r, y = 0.031, lift + 0.056
    p = np.concatenate([[[0.40, y, 0.375]], np.stack([0.40 + r * np.cos(t), np.full(48, y), 0.375 + r * np.sin(t)], -1)])
    i = np.arange(48)
    mesh('thing.tea', p, np.stack([np.zeros(48, int), (i + 1) % 48 + 1, i + 1], -1), plain('tea', 0x4A2408, 0.02), where=where)
    model('standing_picture_frame_02', (0.80, lift, -0.10), 0.92, -14, where=where)


def grille():
    """鐵窗花：街燈從左邊的窗戶斜斜照進來，影子落在牆上。鏡頭看不到它本人"""
    x = -1.1
    iron = plain('iron', (0, 0, 0), 1.0)
    z0, z1, y0, y1 = 0.46, 1.18, 1.08, 1.92
    nz, ny = 3, 4
    cz, cy = (z1 - z0) / nz, (y1 - y0) / ny
    bars = [[(x, y0, z0 + i * cz), (x, y1, z0 + i * cz)] for i in range(nz + 1)] + [[(x, y0 + i * cy, z0), (x, y0 + i * cy, z1)] for i in range(ny + 1)]
    for i in range(nz):
        for j in range(ny):
            c, d = z0 + (i + 0.5) * cz, y0 + (j + 0.5) * cy
            t = np.linspace(0, TAU, 97)
            # 四瓣的花，角上接到框
            r = 0.40 * cy * (0.55 + 0.45 * np.abs(np.cos(2 * t)))
            bars.append(np.stack([np.full(97, x), d + r * np.sin(t), c + r * np.cos(t)], -1))
            bars.append([(x, d + 0.12 * cy * math.sin(a), c + 0.12 * cy * math.cos(a)) for a in np.linspace(0, TAU, 33)])
    for b in bars:
        p, f = tube(b, 0.0048, 8)
        o = mesh('grille', p, f, iron)
        o.visible_camera = o.visible_glossy = o.visible_diffuse = False
    # 窗框外面是牆，擋掉其他的光
    for lo, hi in (((x, -3, -2), (x + 0.02, 6, z0)), ((x, -3, z1), (x + 0.02, 6, 8)), ((x, -3, z0), (x + 0.02, y0, z1)), ((x, y1, z0), (x + 0.02, 6, z1))):
        o = box('grille.wall', lo, hi, iron)
        o.visible_camera = o.visible_glossy = o.visible_diffuse = False


def build():
    kit.start()
    still = group('still')
    wall(still), cupboard(still)
    glass, knobs, tile = television(still)
    doily(still), aerial(still), calendar(still), clock(still)
    bulb = lamp(still)
    things(still)
    grille()
    log('built')
    # 看不到的牆不要擋住窗外的燈
    for o in still.objects:
        if o.name.startswith('room.'):
            o.visible_shadow = False
    street = light_ball('street', (-5.0, 3.6, 3.6), (0.03, 0.03, 0.03), (1, 1, 1), 60000.0)
    street.visible_glossy = False
    # 左前方的一扇窗：白天是天光，晚上只留一點點藍色的微光
    from mathutils import Vector
    d = bpy.data.lights.new('window', 'AREA')
    d.size, d.energy, d.color = 1.6, 30.0, (1, 1, 1)
    window = bpy.data.objects.new('window', d)
    window.location = V((-1.9, 1.2, 2.6))
    window.rotation_euler = (Vector(V((0.2, 0.2, 0))) - window.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(window)
    return dict(lamp=[bulb], window=[window], street=[street]), glass, knobs, tile


def crop(size, x, y, z, r):
    """（電視的座標）某一點周圍 `r` 公尺的方塊落在畫面的哪裡：0～1，左下角是原點"""
    p = np.array(onto((x, y, z)))
    e = np.array(EYE)
    k = e[2] / (e[2] - p[2])
    q = e + (p - e) * k
    s = r * k
    u, v = (q[0] - e[0] + COVER / 2) / COVER, (q[1] - AIM + COVER / RATIO / 2) / (COVER / RATIO)
    W, H = size
    # 對齊整個像素
    n = round(s / COVER * W)
    px, py = round(u * W) - n, round(v * H) - n
    return px, py, 2 * n


def turn_knobs(out, size, knobs, spp, only):
    """旋鈕轉一圈，每個角度只算那一小塊。旋鈕是灰的，三種燈的亮度剛好放進一張圖的紅綠藍"""
    from mathutils import Matrix
    s = bpy.context.scene
    W, H = size
    s.render.use_border = s.render.use_crop_to_border = True
    boxes, got = {}, {k: [] for k in knobs}
    for light in LIGHTS:
        only(light)
        for name, o in knobs.items():
            px, py, n = crop(size, *KNOBS[name], 0.2, KNOB_R)
            s.render.border_min_x, s.render.border_max_x = px / W, (px + n) / W
            s.render.border_min_y, s.render.border_max_y = py / H, (py + n) / H
            rest = o.matrix_world.copy()
            frames = []
            for i in range(KNOB_STEPS):
                # 從正面看順時針轉；繞著自己的軸（Blender 的 y）
                o.matrix_world = rest @ Matrix.Rotation(i / KNOB_STEPS * TAU, 4, 'Y')
                s.cycles.seed = i
                frames.append(kit.render(out / 'knob.exr', spp)[:n, :n].mean(-1))
            o.matrix_world = rest
            got[name].append(np.stack(frames))
            boxes[name] = [px / W, py / H, n / W, n / H]
    for name, v in got.items():
        np.save(out / f'knob-{name}.npy', np.stack(v, -1).astype(np.float32))
    s.cycles.seed = 0
    s.render.use_border = s.render.use_crop_to_border = False
    (out / 'knobs.json').write_text(json.dumps(boxes))


def masks(out, size):
    """紅：電視（和它上面的東西）；綠：螢幕玻璃；藍：桌面。第二張：牆、日曆的紙、鐘面"""
    s = bpy.context.scene
    s.cycles.use_denoising = False
    kinds = [lambda n: (1, 0, 0) if n.startswith('tv.') and n != 'tv.glass' else (1, 1, 0) if n == 'tv.glass' else (0, 0, 1) if n == 'top' else (0, 0, 0),
             lambda n: (1, 0, 0) if n == 'wall' else (1, 1, 0) if n == 'wall.page' else (1, 0, 1) if n == 'wall.clock.face' else (1, 0, 0) if n.startswith('wall.') else (0, 0, 0)]
    keep = bpy.data.materials['doily']
    for i, kind in enumerate(kinds):
        for o in s.objects:
            if o.type != 'MESH' or o.hide_render:
                continue
            c = kind(o.name)
            if o.name == 'tv.doily':
                # 透空的蕾絲照它的貼圖算
                t = keep.node_tree
                e = t.nodes.get('flat') or t.nodes.new('ShaderNodeEmission')
                e.name = 'flat'
                tex = next(n for n in t.nodes if n.type == 'TEX_IMAGE')
                hole = t.nodes.get('hole') or t.nodes.new('ShaderNodeBsdfTransparent')
                hole.name = 'hole'
                mx = t.nodes.get('cut') or t.nodes.new('ShaderNodeMixShader')
                mx.name = 'cut'
                e.inputs[0].default_value = (*c, 1)
                t.links.new(tex.outputs[1], mx.inputs[0]), t.links.new(hole.outputs[0], mx.inputs[1]), t.links.new(e.outputs[0], mx.inputs[2])
                t.links.new(mx.outputs[0], next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL').inputs[0])
                continue
            flat = bpy.data.materials.get(f'flat{c}') or kit.glow(f'flat{c}', c, 1.0)
            o.data.materials.clear()
            o.data.materials.append(flat)
        kit.render(out / f'mask{i + 1}.exr', 64)


def pack(out, web):
    x = {p.stem: kit.load(p) for p in out.glob('*.exr') if p.stem not in ('quick', 'knob')}
    h, w = x['lamp'].shape[:2]
    top = lambda a, q=99.8: float(np.percentile(a, q))
    tiles = [x[f'tile{i}'] for i in range(6)]
    total = sum(tiles)
    warm = x['lamp'] / np.array(WARM)
    # 每一點自己的顏色：電視的白光照出來的，暗到看不清楚的地方參考檯燈那張
    total = total / top(total) + 0.08 * warm / top(warm)
    tint = total / np.maximum(total.max(-1, keepdims=True), 1e-5)
    fit = lambda v: np.maximum((v * tint).sum(-1) / np.maximum((tint * tint).sum(-1), 1e-6), 0)
    level = [fit(t) for t in tiles]
    scale = {'tile': max(top(l, 99.7) for l in level), 'lamp': top(x['lamp'], 98.0), 'window': top(x['window'], 99.5), 'street': top(x['street'], 99.6)}
    knobs = {k: np.load(out / f'knob-{k}.npy') for k in KNOBS} if (out / 'knobs.json').exists() else {}
    for tag, k in (('', 1.0), ('-s', 0.5)):
        W, H = round(w * k), round(h * k)
        size = lambda a, q=1.0: kit.shrink(a.astype(np.float32), round(W * q), round(H * q))
        put = lambda n, a, q, **o: kit.webp(web / f'{n}{tag}.webp', a, q, **o)
        put('lamp', size(x['lamp'] / scale['lamp']), 84), put('window', size(x['window'] / scale['window']), 80), put('street', size(x['street'] / scale['street'], 0.8), 80)
        for r in range(2):
            put(f'screen{r}', size(np.stack([level[r * 3 + i] / scale['tile'] for i in range(3)], -1)), 82)
        put('tint', size(tint, 0.5), 84)
        put('mask', size(x['mask1']), 100, lossless=True, encode=False), put('wall', size(x['mask2'], 0.75), 100, lossless=True, encode=False)
        for name, f in knobs.items():
            m = max(8, round(f.shape[1] * k))
            f = np.stack([kit.shrink(a, m, m) for a in f]) / np.array([scale[i] for i in LIGHTS])
            put(f'knob-{name}', np.concatenate([np.concatenate(list(f[r * 8: r * 8 + 8]), 1) for r in range(KNOB_STEPS // 8)], 0), 86)
    if knobs:
        scale['knobs'] = json.loads((out / 'knobs.json').read_text())
    (web / 'plates.json').write_text(json.dumps(scale, default=float) + '\n', encoding='utf-8')
    print(scale)


def main():
    a = kit.args()
    w = a.size or (1200 if a.quick else 2560)
    size = (w, round(w / RATIO))
    spp = a.spp or (64 if a.quick else 320)
    out = pathlib.Path(a.out or kit.CACHE / 'tv')
    lights, glass, knobs, tile = build()
    kit.camera(EYE, COVER, None, size, AIM)
    every = {o: k for k, v in lights.items() for o in v}

    def only(name):
        for o, k in every.items():
            o.hide_render = k != name
        t = name[4:] if name.startswith('tile') else None
        tile['on'].outputs[0].default_value = 12.0 if t else 0.0
        if t:
            tile['column'].outputs[0].default_value, tile['row'].outputs[0].default_value = int(t) % 3, int(t) // 3

    if a.quick and not a.only:
        parts = {}
        for n in ('lamp', 'window', 'street', 'tile1'):
            only(n)
            parts[n] = kit.render(out / 'quick.exr', spp)
            kit.save_jpg(out / f'q-{n}.jpg', kit.film(parts[n] / np.percentile(parts[n], 99) * 0.9))
        return kit.save_jpg(out / 'quick.jpg', kit.film(parts['lamp'] / np.percentile(parts['lamp'], 99) * 2.2 + parts['window'] / np.percentile(parts['window'], 99) * np.array((0.010, 0.016, 0.03)) + parts['street'] / np.percentile(parts['street'], 99) * np.array((0.04, 0.06, 0.09))))
    names = a.only.split(',') if a.only else [*LIGHTS, *(f'tile{i}' for i in range(6)), 'knobs', 'mask', 'pack']
    for n in names:
        if n == 'knobs':
            turn_knobs(out, size, knobs, max(48, spp // 3), only)
        elif n not in ('mask', 'pack'):
            only(n)
            x = kit.render(out / f'{n}.exr', spp)
            kit.save_jpg(out / f'{n}.jpg', kit.film(x / np.percentile(x, 99) * 0.9))
    if 'mask' in names:
        only('none')
        masks(out, size)
    if 'pack' in names:
        pack(out, kit.TOOLS / 'tv/plates')


if __name__ == '__main__':
    main()
