"""老電視播的短片：夜車、黑白老電影、水族箱。用 Blender 算 384×288 的連續畫面，頭尾接得起來，可以一直重播。

    python scripts/calm/clips.py train saucer fish    算哪幾支（後面加 --quick 只算四張看看）

要裝了 bpy 的 Python 和 ffmpeg。每支存成 WebM（VP9）和 MP4（H.264），放在 src/tools/tv/clips/。
另外兩支（壁爐、早餐時間）是直接從那兩個工具錄下來的，不在這裡。
"""
import math
import pathlib
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bpy
import numpy as np

import kit
from kit import TAU, V, Nodes, box, lathe, log, mesh, plain, srgb, tube

W, H, FPS = 384, 288, 24
OUT = kit.TOOLS / 'tv/clips'
KAI = 'C:/Windows/Fonts/kaiu.ttf'


def setup(seconds, spp):
    s = kit.start()
    s.render.fps = FPS
    s.cycles.samples = spp
    s.cycles.adaptive_threshold = 0.03
    s.cycles.max_bounces, s.cycles.diffuse_bounces, s.cycles.glossy_bounces, s.cycles.transmission_bounces = 5, 2, 3, 4
    s.cycles.denoising_quality = 'BALANCED'
    return s, round(seconds * FPS)


def encode(name, folder):
    """平常放 MP4；WebM 給沒有 H.264 的瀏覽器用"""
    OUT.mkdir(parents=True, exist_ok=True)
    src = ['ffmpeg', '-v', 'error', '-y', '-framerate', str(FPS), '-i', str(folder / '%04d.png')]
    subprocess.run([*src, '-c:v', 'libvpx-vp9', '-crf', '47', '-b:v', '0', '-row-mt', '1', '-pix_fmt', 'yuv420p', '-an', str(OUT / f'{name}.webm')], check=True)
    subprocess.run([*src, '-c:v', 'libx264', '-crf', '29', '-preset', 'veryslow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', str(OUT / f'{name}.mp4')], check=True)
    for ext in ('webm', 'mp4'):
        log(f'{name}.{ext}', round((OUT / f'{name}.{ext}').stat().st_size / 1024), 'KB')


def run(name, frames, draw, finish, quick):
    """`draw(i)` 擺好第 i 張，`finish(線性的圖, i)` 做後製，回傳 0～1 的顏色"""
    from PIL import Image
    folder = kit.CACHE / 'clips' / (name + ('-quick' if quick else ''))
    folder.mkdir(parents=True, exist_ok=True)
    s = bpy.context.scene
    s.render.resolution_x, s.render.resolution_y = W, H
    todo = [round(frames * k) for k in (0.08, 0.3, 0.55, 0.8)] if quick else range(frames)
    shots = []
    for n, i in enumerate(todo):
        draw(i)
        s.render.filepath = str(folder / 'raw.exr')
        s.cycles.seed = i
        bpy.ops.render.render(write_still=True)
        im = np.clip(finish(kit.load(folder / 'raw.exr'), i), 0, 1)
        im = Image.fromarray((im * 255 + 0.5).astype(np.uint8))
        shots.append(im) if quick else im.save(folder / f'{i:04d}.png')
        if n % 40 == 0:
            log(name, i, '/', frames)
    if quick:
        sheet = Image.new('RGB', (W * 4, H))
        for k, im in enumerate(shots):
            sheet.paste(im, (k * W, 0))
        sheet.save(folder / 'sheet.png')
        return log('sheet', folder / 'sheet.png')
    encode(name, folder)


def bloom(x, knee, spread, amount):
    import cv2
    over = np.maximum(x - knee, 0)
    return x + sum(cv2.GaussianBlur(over, (0, 0), s) * amount for s in spread)


def area(name, at, aim, size, watts, color=(1, 1, 1)):
    from mathutils import Vector
    d = bpy.data.lights.new(name, 'AREA')
    d.size, d.energy, d.color = size, watts, color
    o = bpy.data.objects.new(name, d)
    o.location = V(at)
    o.rotation_euler = (Vector(V(aim)) - Vector(V(at))).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(o)
    return o


# ───────────────────────── 夜車 ─────────────────────────


def train(quick):
    """火車窗外的鄉下：水田映著月亮和路燈，電線桿、檳榔樹、透天厝往後退。200 公尺一輪"""
    seconds, period = 10, 200.0
    s, frames = setup(seconds, 40)
    rng = np.random.default_rng(12)
    copies = (-200.0, 0.0, 200.0, 400.0)

    def place(p, f, mat, name, smooth=False):
        # 一樣的東西每 200 公尺重複，頭尾才接得起來
        p, f = np.asarray(p), np.asarray(f)
        return mesh(name, np.concatenate([p + (c, 0, 0) for c in copies]), np.concatenate([f + i * len(p) for i in range(len(copies))]), mat, smooth=smooth)

    cube_f = np.array([[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]])

    def cubes(list_):
        c = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)], float)
        return np.concatenate([np.array(lo) + c * (np.array(hi) - np.array(lo)) for lo, hi in list_]), np.concatenate([cube_f + 8 * i for i in range(len(list_))])

    # 水田：很暗、有一點波紋的鏡子
    m = Nodes('water')
    pos = m.place('Object')
    ripple = m.new('Bump', {'Strength': 0.25, 'Distance': 0.05, 'Height': m.noise(0.9, 4, 0.6, m.map(pos, (1, 0.5, 1)))}).outputs[0]
    m.surface(Base_Color=(0.006, 0.009, 0.010, 1), Roughness=0.05, Normal=ripple)
    mesh('water', [[-600, 0, 0], [1000, 0, 0], [1000, 0, -900], [-600, 0, -900]], [[0, 1, 2, 3]], m.mat)
    g = Nodes('grass')
    pos = g.place('Object')
    rows = g.math('SINE', g.math('MULTIPLY', g.new('SeparateXYZ', {0: pos}).outputs[0], 14.0))
    c = g.mix(srgb(0x0A1408), srgb(0x34491F), g.math('MULTIPLY', g.noise(2.6, 6, 0.75, pos), g.math('MULTIPLY_ADD', rows, 0.45, 0.75)))
    g.surface(Base_Color=c, Roughness=0.95, Normal=g.new('Bump', {'Strength': 1.0, 'Distance': 0.18, 'Height': g.noise(5.0, 4, 0.8, pos)}).outputs[0])
    banks = [((x, -0.1, -160), (x + 0.7, 0.28, -14)) for x in np.arange(0, period, 25)]
    zs = [-14, -26, -40, -56, -75, -100, -130, -160]
    banks += [((0, -0.1, z), (period, 0.3, z + 0.7)) for z in zs]
    # 有些田已經插秧了：一叢一叢站在水裡
    sprout = Nodes('sprout')
    df, tl = sprout.new('BsdfDiffuse', {'Color': srgb(0x3F5A22)}), sprout.new('BsdfTranslucent', {'Color': srgb(0x4F6E28)})
    sprout.t.links.new(sprout.new('MixShader', {0: 0.4, 1: df, 2: tl}).outputs[0], sprout.out.inputs[0])
    ps = []
    for k in range(8):
        for j in range(len(zs) - 2):
            if (k * 5 + j * 3) % 7 < 3:
                gap = 0.55 if zs[j] > -30 else 0.8
                x, z = np.meshgrid(np.arange(k * 25 + 1.4, k * 25 + 24.4, gap), np.arange(zs[j + 1] + 1.4, zs[j] - 0.6, gap))
                x, z = x.ravel() + rng.normal(0, 0.06, x.size), z.ravel() + rng.normal(0, 0.06, x.size)
                for t in (0.3, 1.9, 3.4):
                    w, h = 0.13, 0.42 + 0.22 * rng.random(x.size)
                    lean = 0.16
                    c, d = math.cos(t), math.sin(t)
                    ps.append(np.stack([np.stack([x - w * c * 0.3, 0 * x, z - w * d * 0.3], -1), np.stack([x + w * c * 0.3, 0 * x, z + w * d * 0.3], -1), np.stack([x + (w + lean) * c, h, z + (w + lean) * d], -1), np.stack([x + (lean - w) * c, h * 0.92, z + (lean - w) * d], -1)], 1).reshape(-1, 3))
    p = np.concatenate(ps)
    place(p, np.arange(len(p)).reshape(-1, 4), sprout.mat, 'rice')
    place(*cubes(banks), g.mat, 'banks')
    mesh('near', [[-600, 0.12, 2], [1000, 0.12, 2], [1000, 0.12, -7], [-600, 0.12, -7]], [[0, 1, 2, 3]], g.mat)

    # 電線桿和電線
    pole = plain('pole', 0x6A665E, 0.9)
    ps, fs, n = [], [], 0
    for x in np.arange(10, period, 40):
        for path, r in (([(x, 0, -10), (x, 8.6, -10)], (0.17, 0.12)), ([(x, 7.9, -11), (x, 7.9, -9)], 0.06), ([(x, 7.1, -10.8), (x, 7.1, -9.2)], 0.06)):
            p, f = tube(path, r, 10)
            ps.append(p), fs.append(f + n)
            n += len(p)
        for z, y in ((-10.9, 8.0), (-9.1, 8.0), (-10.7, 7.2), (-9.3, 7.2)):
            t = np.linspace(0, 1, 15)
            p, f = tube(np.stack([x + 40 * t, y - 0.9 * 4 * t * (1 - t), np.full(15, z)], -1), 0.022, 5, False)
            ps.append(p), fs.append(f + n)
            n += len(p)
    place(np.concatenate(ps), np.concatenate(fs), pole, 'poles')

    # 路燈：燈泡是真的光，才會照亮田埂、映在水裡
    lamps = [(x, -40.0) for x in (18, 74, 128, 176)] + [(x, -100.0) for x in (45, 110, 160)]
    ps, fs, n = [], [], 0
    for x, z in lamps:
        p, f = tube([(x, 0, z), (x, 6.2, z), (x, 6.6, z + 0.4), (x, 6.7, z + 1.2)], 0.07, 8)
        ps.append(p), fs.append(f + n)
        n += len(p)
    place(np.concatenate(ps), np.concatenate(fs), pole, 'lamp-posts')
    for c in copies:
        for i, (x, z) in enumerate(lamps):
            if -120 < x + c < 330:
                color = (1, 0.55, 0.2) if i % 3 else (0.7, 0.9, 1.0)
                kit.light_ball('lamp', (x + c, 6.5, z + 1.3), (0.22, 0.16, 0.22), color, 900.0 if z > -60 else 1500.0)
                bulb = kit.light_ball('bulb', (x + c, 6.5, z + 1.3), (0.26, 0.13, 0.26), color, 26.0)
                bulb.visible_camera, bulb.visible_diffuse = True, False

    # 透天厝
    m = Nodes('house')
    wallc = m.mix(srgb(0x3B3A3A), srgb(0x5A5148), m.noise(0.05, 1, vector=m.place('Object')))
    m.surface(Base_Color=wallc, Roughness=0.9)
    warm, cold = kit.glow('win1', (1.0, 0.62, 0.26), 5.0), kit.glow('win2', (0.75, 0.9, 1.0), 3.6)
    walls, lit, blue, x = [], [], [], 4.0
    while x < period - 14:
        if rng.random() < 0.4:
            x += 12 + rng.random() * 22
            continue
        z, count = -58 - rng.random() * 26, rng.integers(1, 4)
        for _ in range(count):
            w, h = 5.0, 3.3 * rng.integers(2, 5)
            walls.append(((x, 0, z - 9), (x + w - 0.15, h, z)))
            walls.append(((x + 1, h, z - 7), (x + 2.6, h + 2.2, z - 5)))
            for fl in range(int(h // 3.3)):
                for k in (0.7, 2.8):
                    if rng.random() < 0.42:
                        (lit if rng.random() < 0.72 else blue).append(((x + k, fl * 3.3 + 1.0, z), (x + k + 1.4, fl * 3.3 + 2.3, z + 0.05)))
            x += w
        x += 6 + rng.random() * 16
    place(*cubes(walls), m.mat, 'houses'), place(*cubes(lit), warm, 'windows'), place(*cubes(blue), cold, 'windows2')

    # 檳榔樹和一叢一叢的樹
    leaf = plain('leaf', 0x101A0C, 0.8)
    ps, fs, n = [], [], 0
    for _ in range(34):
        x, z = rng.random() * period, -(16 + rng.random() ** 0.6 * 60)
        h = 6 + rng.random() * 5
        p, f = tube([(x, 0, z), (x + 0.1, h * 0.5, z), (x + rng.normal(0, 0.2), h, z)], (0.13, 0.10, 0.08), 6)
        ps.append(p), fs.append(f + n)
        n += len(p)
        top = p[-1]
        for a in np.arange(9) / 9 * TAU + rng.random():
            t = np.linspace(0, 1, 7)
            out, up = 2.1 * t, 0.9 * t - 2.1 * t * t
            mid = np.stack([top[0] + np.cos(a) * out, top[1] + up, top[2] + np.sin(a) * out], -1)
            wide = (0.30 * np.sin(np.pi * np.clip(t * 0.9 + 0.08, 0, 1)))[:, None] * np.array([-np.sin(a), 0.4, np.cos(a)])
            p = np.concatenate([mid - wide, mid + wide])
            i = np.arange(6)
            ps.append(p), fs.append(np.stack([i, i + 1, i + 8, i + 7], -1) + n)
            n += len(p)
    place(np.concatenate(ps), np.concatenate(fs), leaf, 'palms')
    # 一叢一叢的樹：每棵幾百片小葉子
    ps, fs, n = [], [], 0
    for k in range(120):
        far = k % 3 > 0
        x, z = rng.random() * period, -(105 + rng.random() * 90) if far else -(34 + rng.random() * 40)
        r = (2.6 + rng.random() * 2.6) if far else (1.0 + rng.random() * 1.5)
        many = 150 if far else 110
        q = rng.standard_normal((many, 3))
        q = q / np.linalg.norm(q, axis=1, keepdims=True) * (0.55 + 0.5 * rng.random((many, 1)))
        c = q * (r * 1.35, r, r * 1.2) + (x, r * 1.05, z)
        e1, e2 = rng.standard_normal((2, many, 3)) * r * 0.17
        ps.append(np.stack([c - e1 - e2, c + e1 - e2, c + e1 + e2, c - e1 + e2], 1).reshape(-1, 3))
        fs.append(np.arange(many * 4).reshape(-1, 4) + n)
        n += many * 4
    place(np.concatenate(ps), np.concatenate(fs), leaf, 'trees')

    # 鏡頭跟著車走；遠山、月亮跟著鏡頭
    cam = kit.look_at((0, 3.1, 0), (0, 3.9, -30), 42, (W, H))
    cam.data.clip_end = 3000
    rig = bpy.data.objects.new('rig', None)
    s.collection.objects.link(rig)
    cam.parent = rig
    x = np.linspace(-900, 900, 200)
    ridge = 60 + 34 * np.sin(x * 0.0063 + 1) + 20 * np.sin(x * 0.017) + 9 * np.sin(x * 0.051 + 2)
    p = np.concatenate([np.stack([x, np.zeros(200), np.full(200, -850.0)], -1), np.stack([x, ridge, np.full(200, -850.0)], -1)])
    i = np.arange(199)
    hills = mesh('hills', p, np.stack([i, i + 1, i + 201, i + 200], -1), kit.glow('hill', (0.0024, 0.0036, 0.0072), 1.0))
    moon = kit.light_ball('moon', (175, 205, -840), (19, 19, 19), (1.0, 0.93, 0.78), 9.0)
    moon.visible_camera = True
    for o in (hills, moon):
        o.parent = rig
    d = bpy.data.lights.new('moonlight', 'SUN')
    d.energy, d.color, d.angle = 0.07, (0.62, 0.78, 1.0), 0.02
    o = bpy.data.objects.new('moonlight', d)
    from mathutils import Vector
    o.rotation_euler = Vector(V((-175, -205, 840))).to_track_quat('-Z', 'Y').to_euler()
    s.collection.objects.link(o)
    # 天空：地平線亮一點
    t = s.world.node_tree
    geo = t.nodes.new('ShaderNodeTexCoord')
    sep = t.nodes.new('ShaderNodeSeparateXYZ')
    ramp = t.nodes.new('ShaderNodeValToRGB')
    t.links.new(geo.outputs['Generated'], sep.inputs[0]), t.links.new(sep.outputs[2], ramp.inputs[0])
    ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = (0.016, 0.019, 0.032, 1), (0.0022, 0.0040, 0.0125, 1)
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.0, 0.45
    bg = t.nodes['Background']
    t.links.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs['Strength'].default_value = 1.0
    s.frame_start, s.frame_end = 0, frames
    rig.location.x = 0
    rig.keyframe_insert('location', index=0, frame=0)
    rig.location.x = period
    rig.keyframe_insert('location', index=0, frame=frames)
    act = rig.animation_data.action
    curves = act.fcurves if hasattr(act, 'fcurves') else act.layers[0].strips[0].channelbags[0].fcurves
    for c in curves:
        for k in c.keyframe_points:
            k.interpolation = 'LINEAR'
    s.render.use_motion_blur = True
    s.render.motion_blur_shutter = 0.6

    # 車窗：圓角的框、窗台、玻璃上淡淡映著車廂的燈
    yy, xx = np.mgrid[0:H, 0:W].astype(float)
    qx, qy = np.abs(xx - W / 2) - (W / 2 - 34), np.abs(yy - H * 0.47) - (H * 0.47 - 26)
    dist = np.hypot(np.maximum(qx + 26, 0), np.maximum(qy + 26, 0)) + np.minimum(np.maximum(qx + 26, qy + 26), 0) - 26
    hole = np.clip(0.5 - dist / 2, 0, 1)[..., None]
    rim = np.exp(-(((dist - 5) / 3.5) ** 2))[..., None]
    shade = np.clip(0.55 + 0.45 * (yy / H), 0, 1)[..., None]
    frame_ = np.array((0.050, 0.038, 0.023)) * shade + rim * np.array((0.15, 0.12, 0.075)) * (0.4 + 0.6 * shade)
    glare = (np.exp(-(((yy - 62 - (xx - W / 2) * 0.05) / 7) ** 2)) * np.exp(-(((xx - W * 0.42) / 92) ** 4)))[..., None] * np.array((0.10, 0.092, 0.070))
    glare = glare + (np.exp(-(((xx - W * 0.80) / 26) ** 2 + ((yy - H * 0.66) / 60) ** 2)))[..., None] * np.array((0.020, 0.014, 0.009))

    def draw(i):
        s.frame_set(i)

    def finish(x, i):
        x = bloom(np.minimum(x * 8.0, 14), 0.9, (1.2, 4, 10), 0.16)
        k = i / frames * TAU
        import cv2
        # 車廂微微地晃
        m = np.float32([[1, 0, 0.5 * math.sin(k * 23)], [0, 1, 0.9 * math.sin(k * 17) + 0.6 * math.sin(k * 41)]])
        x = cv2.warpAffine(x, m, (W, H), borderMode=cv2.BORDER_REPLICATE)
        return kit.film((x + glare) * hole + frame_ * (1 - hole))

    run('train', frames, draw, finish, quick)


# ───────────────────────── 黑白老電影 ─────────────────────────


def saucer(quick):
    """《他們來了》：紙板城市、吊著鋼絲的飛碟、刮花的膠片"""
    title, seconds = 2.5, 14
    s, frames = setup(seconds, 40)
    rng = np.random.default_rng(5)
    m = Nodes('city')
    uv = m.new('SeparateXYZ', {0: m.new('NewGeometry').outputs['Position']}).outputs
    gx = m.math('FRACT', m.math('MULTIPLY', m.math('ADD', uv[0], uv[1]), 7.5))
    gz = m.math('FRACT', m.math('MULTIPLY', uv[2], 6.0))
    pane = m.math('MULTIPLY', m.math('MULTIPLY', m.math('GREATER_THAN', gx, 0.35), m.math('LESS_THAN', gx, 0.75)), m.math('MULTIPLY', m.math('GREATER_THAN', gz, 0.3), m.math('LESS_THAN', gz, 0.75)))
    cell = m.new('CombineXYZ', {0: m.math('FLOOR', m.math('MULTIPLY', m.math('ADD', uv[0], uv[1]), 7.5)), 1: m.math('FLOOR', m.math('MULTIPLY', uv[2], 6.0))})
    on = m.math('GREATER_THAN', m.new('TexWhiteNoise', {'Vector': cell}).outputs[0], 0.55)
    m.surface(Base_Color=(0.20, 0.20, 0.20, 1), Roughness=0.85, Emission_Color=(1, 1, 1, 1), Emission_Strength=m.math('MULTIPLY', m.math('MULTIPLY', pane, on), 0.9))
    for z, tall, many in ((-1.1, 0.95, 17), (-0.3, 0.62, 14), (0.55, 0.34, 11)):
        for i in range(many):
            x = (i - many / 2 + 0.5) * 0.36 + rng.normal(0, 0.05)
            w, h = 0.13 + 0.06 * rng.random(), tall * (0.45 + 0.75 * rng.random())
            box('tower', (x - w, 0, z - w), (x + w, h, z + w), m.mat)
            if rng.random() < 0.5:
                box('tower.top', (x - w * 0.55, h, z - w * 0.55), (x + w * 0.55, h + 0.10 + 0.1 * rng.random(), z + w * 0.55), m.mat)
            if rng.random() < 0.25:
                p, f = tube([(x, h, z), (x, h + 0.35, z)], (0.008, 0.002), 6)
                mesh('mast', p, f, plain('mast', 0x777777, 0.5))
    box('ground', (-6, -0.02, -3), (6, 0, 3), plain('ground', 0x222222, 0.9))
    # 畫出來的天幕
    b = Nodes('backdrop')
    pos = b.place('Object')
    cl = b.ramp(b.noise(0.9, 7, 0.6, b.map(pos, (0.6, 1, 1.7))), [(0.42, 0.010), (0.75, 0.085)])
    e = b.new('Emission', {'Color': cl, 'Strength': 1.0})
    b.t.links.new(e.outputs[0], b.out.inputs[0])
    mesh('backdrop', [[-7, -0.5, -3], [7, -0.5, -3], [7, 6, -3], [-7, 6, -3]], [[0, 1, 2, 3]], b.mat)
    # 飛碟
    ship = bpy.data.objects.new('ship', None)
    s.collection.objects.link(ship)
    prof = [(0.001, -0.085), (0.13, -0.085), (0.16, -0.06), (0.20, -0.05), (0.44, -0.012), (0.47, 0.0), (0.45, 0.012), (0.24, 0.055), (0.17, 0.075), (0.155, 0.10), (0.15, 0.13), (0.11, 0.175), (0.05, 0.197), (0.001, 0.20)]
    p, f = lathe(prof, 72)
    n = Nodes('tin')
    seams = n.new('TexWave', {'Vector': n.place('Object'), 'Scale': 0.0}).outputs[0]
    n.surface(Base_Color=(0.62, 0.62, 0.62, 1), Metallic=1.0, Roughness=n.math('ADD', 0.24, n.math('MULTIPLY', n.noise(9, 4, vector=n.place('Object')), 0.18)))
    parts = [mesh('hull', p, f, n.mat)]
    kit.bevel(parts[0], 0.004, 2)
    ball_p, ball_f = lathe([(math.sin(a) * 0.045, -math.cos(a) * 0.045) for a in np.linspace(0.01, math.pi - 0.01, 14)], 20)
    for k in range(3):
        a = k / 3 * TAU + 0.5
        parts.append(mesh('pod', ball_p + (0.24 * math.cos(a), -0.055, 0.24 * math.sin(a)), ball_f, n.mat))
    bulbs = []
    for k in range(14):
        a = k / 14 * TAU
        g = kit.glow(f'bulb{k}', (1, 1, 1), 1.0)
        o = mesh('bulb', ball_p * 0.34 + (0.452 * math.cos(a), 0.014, 0.452 * math.sin(a)), ball_f, g)
        parts.append(o), bulbs.append(g.node_tree.nodes['Emission'].inputs['Strength'])
    port = kit.glow('port', (1, 1, 1), 2.6)
    for k in range(9):
        a = k / 9 * TAU
        parts.append(mesh('port', ball_p * 0.42 + (0.152 * math.cos(a), 0.112, 0.152 * math.sin(a)), ball_f, port))
    for o in parts:
        o.parent = ship
    wire = plain('wire', 0xBBBBBB, 0.3, 1.0)
    for x in (-0.13, 0.13):
        p, f = tube([(x, 0.14, 0), (x * 0.9, 4, 0)], 0.0022, 6)
        mesh('string', p, f, wire).parent = ship
    # 光束：看得見的圓錐加上真的聚光燈
    c = Nodes('beam')
    hgt = c.new('SeparateXYZ', {0: c.place('Object')}).outputs[2]
    fade = c.math('POWER', c.new('LayerWeight', {'Blend': 0.5}).outputs[1], 0.8)
    side = c.math('SUBTRACT', 1.0, fade)
    fall = c.math('ADD', 0.35, c.math('MULTIPLY', hgt, 0.45), clamp=True)
    em, tr = c.new('Emission', {'Color': (1, 1, 1, 1)}), c.new('BsdfTransparent')
    level = c.new('Value')
    level.name = 'level'
    c.put(em.inputs[1], c.math('MULTIPLY', c.math('MULTIPLY', c.math('POWER', side, 1.6), fall), level.outputs[0]))
    add = c.new('AddShader', {0: em, 1: tr})
    c.t.links.new(add.outputs[0], c.out.inputs[0])
    p, f = lathe([(0.11, 0.0), (0.46, -1.45)], 64)
    cone = mesh('beam', p + (0, -0.08, 0), f, c.mat)
    cone.parent = ship
    cone.visible_shadow = cone.visible_diffuse = cone.visible_glossy = False
    d = bpy.data.lights.new('spot', 'SPOT')
    d.spot_size, d.spot_blend, d.shadow_soft_size = 0.62, 0.4, 0.03
    spot = bpy.data.objects.new('spot', d)
    spot.location = V((0, -0.1, 0))
    spot.parent = ship
    s.collection.objects.link(spot)
    area('key', (-2.6, 3.2, 2.6), (0, 0.8, 0), 0.8, 70), area('rim', (3, 2.2, -1.8), (0, 1, 0), 0.6, 60), area('front', (0, 1.2, 5), (0, 0.6, 0), 2.0, 14)
    cam = kit.look_at((0, 0.62, 4.1), (0, 1.02, 0), 36, (W, H))
    base = cam.location.copy()

    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.truetype(KAI, 26)
    big = ImageFont.truetype(KAI, 74)
    lines = [(5.2, 7.4, '那是什麼……？'), (8.0, 10.4, '是他們！他們來了！'), (11.0, 13.2, '快通知博士！')]

    def flight(t):
        """飛進來、停住、飛走；鋼絲吊著，所以一直在晃"""
        u = (t - title) / (seconds - title)
        x = np.interp(u, [0, 0.10, 0.36, 0.72, 0.94, 1], [-3.2, -2.6, 0.0, 0.18, 3.0, 3.4])
        x0 = np.interp(u - 0.02, [0, 0.10, 0.36, 0.72, 0.94, 1], [-3.2, -2.6, 0.0, 0.18, 3.0, 3.4])
        y = 1.42 + 0.05 * math.sin(t * 2.1) + 0.025 * math.sin(t * 5.3)
        return x, y, (x - x0) * 1.5 + 0.045 * math.sin(t * 3.4), np.interp(u, [0.40, 0.44, 0.66, 0.69], [0, 1, 1, 0])

    def draw(i):
        t = i / FPS
        x, y, tilt, beam = flight(max(t, title))
        ship.location = V((x, y, 0.1))
        ship.rotation_euler = (0.05 * math.sin(t * 2.7), tilt, t * 0.9)
        level.outputs[0].default_value = 1.5 * beam * (0.85 + 0.15 * math.sin(t * 40))
        d.energy = 260 * beam
        for k, b in enumerate(bulbs):
            b.default_value = 9.0 if (k + int(t * 9)) % 7 < 3 else 0.3
        cam.location = base

    grain = np.random.default_rng(1)

    def finish(x, i):
        import cv2
        t = i / FPS
        g = kit.film(bloom(x * 1.15, 0.9, (1.5, 6), 0.25)).mean(-1)
        im = Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8))
        dr = ImageDraw.Draw(im)
        if t < title:
            im = Image.new('L', (W, H), 14)
            dr = ImageDraw.Draw(im)
            dr.rectangle((16, 16, W - 17, H - 17), outline=150, width=2)
            dr.rectangle((22, 22, W - 23, H - 23), outline=90, width=1)
            dr.text((W / 2, H * 0.43), '他們來了', font=big, fill=235, anchor='mm')
            dr.text((W / 2, H * 0.68), '歐陽影業公司　出品', font=font, fill=180, anchor='mm')
        for a, b, text in lines:
            if a <= t < b:
                dr.text((W / 2, H - 34), text, font=font, fill=245, anchor='mm', stroke_width=2, stroke_fill=8)
        g = np.asarray(im).astype(float) / 255
        # 膠片：對比、顆粒、閃爍、刮痕、灰塵、片門的抖動
        r = np.random.default_rng(1000 + i)
        g = np.clip((g - 0.5) * 1.10 + 0.5, 0, 1) * (0.94 + 0.06 * r.random()) + 0.02
        g += cv2.GaussianBlur(grain.standard_normal((H, W)), (0, 0), 0.7) * 0.075
        for k in range(3):
            q = np.random.default_rng(i // 9 * 7 + k)
            if q.random() < 0.6:
                x0 = q.random() * W + r.normal(0, 0.6)
                a = np.exp(-((np.arange(W) - x0) ** 2) / 0.7) * (0.35 if q.random() < 0.7 else -0.3)
                g += a[None] * (0.6 + 0.4 * np.sin(np.arange(H) / 40 + k))[:, None]
        for _ in range(r.poisson(1.2)):
            cx, cy, rad = r.random() * W, r.random() * H, 0.8 + r.random() * 2.6
            yy, xx = np.mgrid[0:H, 0:W]
            g -= 0.6 * np.exp(-(((xx - cx) / rad) ** 2 + ((yy - cy) / (rad * (0.6 + r.random()))) ** 2))
        yy, xx = np.mgrid[0:H, 0:W]
        g *= 1 - 0.55 * np.clip((((xx / W - 0.5) * 2) ** 2 + ((yy / H - 0.5) * 2) ** 2) / 2 - 0.25, 0, 1)
        m = np.float32([[1, 0, r.normal(0, 0.45)], [0, 1, r.normal(0, 0.6)]])
        g = cv2.warpAffine(g, m, (W, H), borderMode=cv2.BORDER_REPLICATE)
        if i in (0, round(title * FPS)):
            g = g * 0.3 + 0.7
        return np.repeat(g[..., None], 3, -1)

    run('saucer', frames, draw, finish, quick)


# ───────────────────────── 水族箱 ─────────────────────────


def fish(quick):
    """金魚、水草、一串泡泡，光從水面照下來"""
    seconds = 12
    s, frames = setup(seconds, 48)
    rng = np.random.default_rng(8)
    # 背景和底下的石頭
    b = Nodes('back')
    y = b.new('SeparateXYZ', {0: b.new('NewGeometry').outputs['Position']}).outputs[2]
    c = b.ramp(b.math('MULTIPLY', y, 1.4), [(0.0, 0x04161C), (0.55, 0x0B4A5E), (1.0, 0x2FA0B4)])
    e = b.new('Emission', {'Color': c, 'Strength': 0.75})
    b.t.links.new(e.outputs[0], b.out.inputs[0])
    mesh('back', [[-1.5, -0.2, -0.75], [1.5, -0.2, -0.75], [1.5, 1.2, -0.75], [-1.5, 1.2, -0.75]], [[0, 1, 2, 3]], b.mat)
    mat = [plain(f'stone{k}', c, 0.35) for k, c in enumerate((0x8A7F70, 0x4E4A46, 0xB7A98F, 0x6B5A48, 0x2F3336))]
    ball_p, ball_f = lathe([(math.sin(a), -math.cos(a)) for a in np.linspace(0.02, math.pi - 0.02, 9)], 12)
    ps, fs, ks, n = [[] for _ in mat], [[] for _ in mat], 0, [0] * len(mat)
    for _ in range(2600):
        k = rng.integers(0, len(mat))
        r = 0.011 + 0.012 * rng.random()
        p = ball_p * r * (1 + 0.5 * rng.random(3)) + (rng.uniform(-0.75, 0.75), 0.02 * rng.random() - 0.004, rng.uniform(-0.7, 0.42))
        ps[k].append(p), fs[k].append(ball_f + n[k])
        n[k] += len(p)
    for k in range(len(mat)):
        mesh('gravel', np.concatenate(ps[k]), np.concatenate(fs[k]), mat[k])
    box('floor', (-1.4, -0.05, -0.75), (1.4, 0.0, 0.6), mat[1])
    rock = plain('rock', 0x4A4640, 0.8)
    for x, z, r in ((-0.36, -0.36, 0.13), (-0.20, -0.42, 0.09), (0.40, -0.30, 0.10)):
        q = np.random.default_rng(int(x * 100) + 99)
        p, f = lathe([(math.sin(a), -math.cos(a)) for a in np.linspace(0.02, math.pi - 0.02, 30)], 48)
        w = sum(np.sin(p @ q.normal(0, k, 3) + q.random() * 6) / k for k in (2, 3, 5, 9))
        mesh('rock', p * r * (1 + 0.22 * w[:, None]) * (1.2, 0.9, 1) + (x, r * 0.45, z), f, rock)
    # 水草：一條一條的帶子，每一張重新彎
    green = Nodes('weed')
    gc = green.mix(srgb(0x2E6B1F), srgb(0x7DB93A), green.noise(6, 3, vector=green.place('Object')))
    df, tl = green.new('BsdfDiffuse', {'Color': gc}), green.new('BsdfTranslucent', {'Color': gc})
    mx = green.new('MixShader', {0: 0.45, 1: df, 2: tl})
    green.t.links.new(mx.outputs[0], green.out.inputs[0])
    blades = [(rng.normal(cx, 0.055), rng.normal(cz, 0.045), h * (0.6 + 0.5 * rng.random()), rng.random() * TAU, rng.random() * TAU) for cx, cz, h, k in ((-0.50, -0.28, 0.62, 17), (0.52, -0.42, 0.72, 20), (0.30, -0.48, 0.40, 9), (-0.68, 0.02, 0.45, 9)) for _ in range(k)]
    seg = 16
    t = np.linspace(0, 1, seg + 1)

    def weeds(k):
        out = []
        for x, z, h, a, ph in blades:
            sway = 0.055 * t ** 1.6 * np.sin(k * 2 - t * 3.2 + ph) + 0.03 * t * np.sin(k * 3 + ph * 2)
            mid = np.stack([x + sway + 0.10 * np.cos(a) * t ** 2, h * t, z + 0.04 * np.sin(a) * t + 0.3 * sway], -1)
            tw = a + 1.6 * t
            wide = (0.0085 * np.sin(np.pi * np.clip(t * 0.93 + 0.05, 0, 1)) ** 0.6)[:, None] * np.stack([np.cos(tw), 0 * t, np.sin(tw)], -1)
            out.append(np.concatenate([mid - wide, mid + wide]))
        return np.concatenate(out)

    i = np.arange(seg)
    strip = np.stack([i, i + 1, i + seg + 2, i + seg + 1], -1)
    weed = mesh('weeds', weeds(0), np.concatenate([strip + j * 2 * (seg + 1) for j in range(len(blades))]), green.mat)

    # 金魚：身體是一圈一圈的橢圓，鰭是薄薄的布，游的時候整條彎
    skins = []
    for k, (a, c) in enumerate(((0xE8551A, 0xF7A23B), (0xF0E6D8, 0xE8481C), (0xF08A1E, 0xFFD07A), (0xD9401A, 0xF27B28))):
        n_ = Nodes(f'fish{k}')
        pos = n_.place('UV')
        col = n_.mix(srgb(a), srgb(c), n_.ramp(n_.noise(3.4, 3, vector=n_.map(pos, (1, 1, 1), at=(k * 3.1, 0, 0))), [(0.44, 0.0), (0.56, 1.0)]))
        scale = n_.new('TexVoronoi', {'Vector': n_.map(pos, (34, 26, 1)), 'Scale': 1.0}, voronoi_dimensions='2D').outputs[0]
        skins.append(n_.surface(Base_Color=col, Roughness=0.28, Metallic=0.15, Subsurface_Weight=0.2, Subsurface_Scale=0.01, Normal=n_.new('Bump', {'Strength': 0.35, 'Distance': 0.002, 'Height': scale}).outputs[0]))
    fin = Nodes('fin')
    fc = srgb(0xF58A3A)
    ridge = fin.math('ADD', 0.45, fin.math('MULTIPLY', fin.math('SINE', fin.math('MULTIPLY', fin.new('SeparateXYZ', {0: fin.place('UV')}).outputs[1], 70.0)), 0.16))
    fd, ft, fh = fin.new('BsdfDiffuse', {'Color': fc}), fin.new('BsdfTranslucent', {'Color': fc}), fin.new('BsdfTransparent')
    f1 = fin.new('MixShader', {0: 0.6, 1: fd, 2: ft})
    f2 = fin.new('MixShader', {0: ridge, 1: fh, 2: f1})
    fin.t.links.new(f2.outputs[0], fin.out.inputs[0])
    eye_w, eye_b = plain('eye', 0xE9D9A8, 0.1), plain('pupil', 0x050505, 0.03)
    nu, nv = 40, 24
    u = np.linspace(0, 1, nu + 1)
    from scipy.interpolate import PchipInterpolator
    up = PchipInterpolator([0, 0.03, 0.12, 0.30, 0.50, 0.72, 0.88, 1.0], [0.004, 0.030, 0.085, 0.150, 0.150, 0.080, 0.036, 0.030])(u)
    low = PchipInterpolator([0, 0.03, 0.12, 0.30, 0.50, 0.72, 0.88, 1.0], [0.004, 0.030, 0.080, 0.150, 0.155, 0.070, 0.034, 0.030])(u)
    thick = PchipInterpolator([0, 0.03, 0.12, 0.30, 0.50, 0.72, 0.88, 1.0], [0.004, 0.026, 0.075, 0.105, 0.095, 0.045, 0.016, 0.006])(u)
    v = np.arange(nv) / nv * TAU
    body = np.stack([np.broadcast_to(u[:, None], (nu + 1, nv)), np.where(np.sin(v) > 0, up[:, None], low[:, None]) * np.sin(v), thick[:, None] * np.cos(v)], -1).reshape(-1, 3)
    j = np.arange(nu)[:, None] * nv + np.arange(nv)
    j2 = np.arange(nu)[:, None] * nv + (np.arange(nv) + 1) % nv
    body_f = np.stack([j, j2, j2 + nv, j + nv], -1).reshape(-1, 4)
    body_uv = np.stack([np.broadcast_to(u[:, None], (nu + 1, nv)), np.broadcast_to(np.sin(v) * 0.15, (nu + 1, nv))], -1).reshape(-1, 2)

    def sheet(root, tip, m_=10, n_=8):
        """鰭：從根部那條線長到外緣那條線"""
        a, b_ = np.asarray(root, float), np.asarray(tip, float)
        q = np.linspace(0, 1, m_ + 1)
        ra = np.stack([np.interp(q, np.linspace(0, 1, len(a)), a[:, k]) for k in range(3)], -1)
        ta = np.stack([np.interp(q, np.linspace(0, 1, len(b_)), b_[:, k]) for k in range(3)], -1)
        w_ = np.linspace(0, 1, n_ + 1)[:, None, None]
        return (ra * (1 - w_) + ta * w_).reshape(-1, 3), np.stack([np.repeat(np.linspace(0, 1, n_ + 1), m_ + 1), np.tile(q, n_ + 1)], -1), kit.grid(m_, n_)

    fins = [
        sheet([(0.97, 0.030, 0), (0.99, 0, 0), (0.97, -0.028, 0)], [(1.42, 0.27, 0.02), (1.36, 0.10, 0), (1.24, 0.0, 0), (1.36, -0.12, 0), (1.40, -0.25, -0.02)]),
        sheet([(0.30, 0.145, 0), (0.45, 0.150, 0), (0.62, 0.105, 0)], [(0.40, 0.27, 0), (0.58, 0.26, 0), (0.76, 0.15, 0)]),
        sheet([(0.52, -0.145, 0.02), (0.60, -0.115, 0.02)], [(0.62, -0.25, 0.05), (0.74, -0.19, 0.04)]),
        sheet([(0.70, -0.075, 0), (0.80, -0.045, 0)], [(0.82, -0.17, 0), (0.92, -0.12, 0)]),
        sheet([(0.27, -0.05, 0.095), (0.29, -0.085, 0.085)], [(0.40, -0.06, 0.20), (0.44, -0.15, 0.17)]),
        sheet([(0.27, -0.05, -0.095), (0.29, -0.085, -0.085)], [(0.40, -0.06, -0.20), (0.44, -0.15, -0.17)]),
    ]
    fin_p, fin_uv = np.concatenate([a for a, _, _ in fins]), np.concatenate([b_ for _, b_, _ in fins])
    base_n = np.cumsum([0, *[len(a) for a, _, _ in fins]])
    fin_f = np.concatenate([f_ + base_n[k] for k, (_, _, f_) in enumerate(fins)])
    eyes = [ball_p * 0.027 + (0.115, 0.032, z) for z in (0.066, -0.066)]
    pupils = [ball_p * (0.016, 0.016, 0.012) + (0.113, 0.032, z) for z in (0.086, -0.086)]
    eye_p, pup_p = np.concatenate(eyes), np.concatenate(pupils)
    eye_f = np.concatenate([ball_f, ball_f + len(ball_p)])

    # 每一條的路線：繞一圈剛好 12 秒，頭尾接得起來
    school = [dict(size=0.30, c=(0.02, 0.34, 0.02), r=(0.40, 0.055, 0.16), turn=1, ph=0.4, skin=0, wag=11), dict(size=0.25, c=(0.05, 0.22, -0.18), r=(0.46, 0.05, 0.14), turn=-1, ph=2.2, skin=1, wag=12),
              dict(size=0.20, c=(-0.08, 0.50, -0.30), r=(0.42, 0.05, 0.12), turn=1, ph=3.9, skin=2, wag=14), dict(size=0.22, c=(0.06, 0.14, 0.12), r=(0.44, 0.035, 0.10), turn=-1, ph=5.3, skin=3, wag=12), dict(size=0.16, c=(0.0, 0.42, -0.42), r=(0.52, 0.06, 0.09), turn=-1, ph=1.1, skin=0, wag=15)]

    def pose(q, f, k):
        """把直的魚彎到路線上：x 是從頭到尾，沿著游過的路線擺"""
        a = f['turn'] * k + f['ph']
        size = f['size']

        def way(b):
            return np.stack([f['c'][0] + f['r'][0] * np.cos(b), f['c'][1] + f['r'][1] * np.sin(2 * b + f['ph']), f['c'][2] + f['r'][2] * np.sin(b)], -1)
        # 身體每一段落在路線上稍早一點的地方
        speed = np.linalg.norm(np.gradient(way(np.linspace(a - 0.1, a + 0.1, 3)), 0.1, axis=0)[1])
        speed = max(speed, 0.20)
        b = a - f['turn'] * q[:, 0] * size / speed
        at = way(b)
        d = (way(b + 0.01 * f['turn']) - way(b - 0.01 * f['turn']))
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        side = np.cross(d, (0, 1.0, 0))
        side /= np.linalg.norm(side, axis=1, keepdims=True)
        top = np.cross(side, d)
        wag = 0.085 * np.clip(q[:, 0] - 0.18, 0, 2) ** 1.5 * np.sin(k * f['wag'] - q[:, 0] * 5.2 + f['ph'])
        return at + side * ((q[:, 2] + wag) * size)[:, None] + top * (q[:, 1] * size)[:, None]

    flock = []
    for f in school:
        flock.append((f, mesh('body', pose(body, f, 0), body_f, skins[f['skin']], uv=body_uv), mesh('fins', pose(fin_p, f, 0), fin_f, fin.mat, uv=fin_uv), mesh('eyes', pose(eye_p, f, 0), eye_f, eye_w), mesh('pupils', pose(pup_p, f, 0), eye_f, eye_b)))

    # 泡泡
    m = Nodes('bubble')
    g1, g2 = m.new('BsdfGlossy', {'Color': (1, 1, 1, 1), 'Roughness': 0.02}), m.new('BsdfTransparent', {'Color': (0.93, 0.98, 1, 1)})
    m.t.links.new(m.new('MixShader', {0: m.math('POWER', m.new('LayerWeight', {'Blend': 0.35}).outputs[1], 1.5), 1: g2, 2: g1}).outputs[0], m.out.inputs[0])
    air = [(rng.random(), 0.0045 + 0.007 * rng.random(), rng.random() * TAU, int(rng.integers(3, 6))) for _ in range(46)]

    def bubbles(k):
        out = []
        for a, r, ph, laps in air:
            h = (a + k / TAU * laps) % 1
            out.append(ball_p * r * (0.8 + 0.5 * h) + (-0.34 + 0.018 * math.sin(h * 26 + ph) + 0.03 * math.sin(ph), 0.04 + h * 0.85, -0.22 + 0.018 * math.cos(h * 21 + ph)))
        return np.concatenate(out)
    foam = mesh('bubbles', bubbles(0), np.concatenate([ball_f + i_ * len(ball_p) for i_ in range(len(air))]), m.mat)

    # 水面晃動的光：會動的花紋擋在燈前面
    lamp = area('top', (0.1, 1.5, 0.15), (0, 0, -0.1), 0.12, 34, (0.85, 1.0, 0.95))
    g = Nodes('ripples')
    clock = g.new('Value')
    v1 = g.new('TexVoronoi', {'Vector': g.place('Object'), 'Scale': 9.0, 'W': clock.outputs[0]}, voronoi_dimensions='4D', feature='SMOOTH_F1').outputs[0]
    lt = g.new('BsdfTransparent', {'Color': g.ramp(v1, [(0.18, 0.25), (0.42, 1.0)])})
    g.t.links.new(lt.outputs[0], g.out.inputs[0])
    surf = mesh('surface', [[-1.5, 0.98, -0.8], [1.5, 0.98, -0.8], [1.5, 0.98, 0.8], [-1.5, 0.98, 0.8]], [[0, 1, 2, 3]], g.mat)
    surf.visible_camera = surf.visible_diffuse = surf.visible_glossy = False
    area('front', (0.5, 0.9, 1.9), (0, 0.3, 0), 0.7, 9, (0.9, 1.0, 1.0))
    kit.look_at((0, 0.34, 1.62), (0, 0.32, 0), 28, (W, H))

    def put(o, p):
        o.data.vertices.foreach_set('co', V(p).astype(np.float32).ravel())
        o.data.update()

    def draw(i_):
        k = i_ / frames * TAU
        clock.outputs[0].default_value = 1.2 * math.sin(k)
        put(weed, weeds(k)), put(foam, bubbles(k))
        for f, a, b_, c_, d_ in flock:
            put(a, pose(body, f, k)), put(b_, pose(fin_p, f, k)), put(c_, pose(eye_p, f, k)), put(d_, pose(pup_p, f, k))

    def finish(x, i_):
        return kit.film(bloom(x * 1.5, 0.9, (2, 8), 0.12))

    run('fish', frames, draw, finish, quick)


if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if not a.startswith('-')] or ['train', 'saucer', 'fish']
    for name in names:
        globals()[name]('--quick' in sys.argv)
