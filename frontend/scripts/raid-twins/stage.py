"""算圖的場景：從遊戲拿出來的祭壇、天空和草（`grab.mjs`、`grab.py`），中間換成一口星井；加上燈光、鏡頭、後製。

座標都照遊戲：y 往上、公尺、祭壇中心是原點；`V` 換成 Blender 的（z 往上）。
"""
import base64
import json
import math
import os
import pathlib
import time

import bpy
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from nodes import S, material, rgb, set_air

#: 從遊戲拿出來的東西和算好的暫存圖
DATA = pathlib.Path(os.environ.get('RAID_TWINS_STAGE', pathlib.Path(__file__).resolve().parents[2] / 'node_modules/.cache/raid-twins'))
TAU = math.pi * 2
#: 星井的半徑
WELL = 8.3

#: 兩顆星的顏色：商（心宿二，火）、參（獵戶腰帶的三顆，冰）
FIRE = (1.0, 0.30, 0.07)
ICE = (0.16, 0.48, 1.0)


def V(p):
    p = np.asarray(p, float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def start(samples=48, size=(1280, 720)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.unit_settings.system = 'METRIC'
    setup(samples, size)
    return s


def setup(samples=48, size=(1280, 720)):
    s = bpy.context.scene
    c = bpy.context.preferences.addons['cycles'].preferences
    c.compute_device_type = 'OPTIX'
    c.get_devices()
    for d in c.devices:
        d.use = d.type == 'OPTIX'
    s.render.engine = 'CYCLES'
    k = s.cycles
    k.device, k.samples, k.use_adaptive_sampling, k.adaptive_threshold = 'GPU', samples, True, 0.02
    k.use_denoising, k.denoiser = True, 'OPENIMAGEDENOISE'
    k.denoising_use_gpu, k.denoising_input_passes, k.denoising_prefilter, k.denoising_quality = True, 'RGB_ALBEDO_NORMAL', 'ACCURATE', 'HIGH'
    k.max_bounces, k.diffuse_bounces, k.glossy_bounces, k.transmission_bounces, k.transparent_max_bounces, k.volume_bounces = 6, 2, 3, 4, 40, 0
    k.sample_clamp_indirect, k.sample_clamp_direct = 6.0, 0.0
    k.caustics_reflective = k.caustics_refractive = False
    k.blur_glossy = 1.0
    # 有東西一動，燈光樹就要把所有會發光的三角形重新排一次（每格多一秒），看起來又沒差
    k.use_light_tree = False
    s.render.use_persistent_data = True
    s.render.resolution_x, s.render.resolution_y = size
    s.render.resolution_percentage = 100
    f = s.render.image_settings
    f.file_format, f.color_mode, f.color_depth, f.exr_codec = 'OPEN_EXR', 'RGB', '16', 'NONE'
    s.view_settings.view_transform = 'Raw' if 'Raw' in [v.identifier for v in type(s.view_settings).bl_rna.properties['view_transform'].enum_items] else 'Standard'
    s.render.film_transparent = False


def keep(name, p, f, mat=None, uv=None, smooth=True, attrs=None, where=None):
    """numpy 的網格 → Blender 的物件（`p` 是遊戲的座標）；`uv` 的 v 是往下的"""
    me = bpy.data.meshes.new(name)
    p, f = np.asarray(p, float), np.asarray(f, np.int32)
    me.vertices.add(len(p))
    me.vertices.foreach_set('co', V(p).astype(np.float32).ravel())
    me.loops.add(f.size)
    me.loops.foreach_set('vertex_index', f.ravel())
    me.polygons.add(len(f))
    me.polygons.foreach_set('loop_start', np.arange(len(f), dtype=np.int32) * f.shape[1])
    if uv is not None:
        lay = me.uv_layers.new(name='uv')
        lay.uv.foreach_set('vector', np.stack([uv[f.ravel(), 0], 1 - uv[f.ravel(), 1]], 1).astype(np.float32).ravel())
    for k, v in (attrs or {}).items():
        v = np.asarray(v, np.float32)
        kind = {1: 'FLOAT', 3: 'FLOAT_COLOR'}[1 if v.ndim == 1 else v.shape[1]]
        a = me.attributes.new(k, kind, 'POINT')
        a.data.foreach_set('value' if v.ndim == 1 else 'color', v if v.ndim == 1 else np.concatenate([v, np.ones((len(v), 1), np.float32)], 1).ravel())
    me.update(calc_edges=True)
    me.polygons.foreach_set('use_smooth', np.full(len(f), smooth))
    if mat:
        me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    (where or bpy.context.scene.collection).objects.link(o)
    return o


def group(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


# ───────────────────────── 天空 ─────────────────────────


def picture(name, a):
    """浮點數的陣列（第一列是最下面）→ Blender 的圖"""
    im = bpy.data.images.get(name)
    if im:
        bpy.data.images.remove(im)
    h, w = a.shape[:2]
    im = bpy.data.images.new(name, w, h, float_buffer=True, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.concatenate([a, np.ones((h, w, 1), a.dtype)], -1).astype(np.float32).ravel())
    im.pack()
    return im


def _star(p, at, size, color, power, turn=0.0):
    """在全景上畫一顆亮星：中間一點、外面一圈暈、幾道光芒（照球面算，靠近天頂也不會歪）"""
    h, w = p.shape[:2]
    a = -((np.arange(w) + 0.5) / w - 0.5) * TAU
    e = ((np.arange(h) + 0.5) / h - 0.5) * math.pi
    f = V(np.asarray(at, float) / np.linalg.norm(at))
    s = np.cross(f, [0, 0, 1])
    s /= np.linalg.norm(s)
    t = np.cross(s, f)
    s, t = s * math.cos(turn) + t * math.sin(turn), t * math.cos(turn) - s * math.sin(turn)
    ce, se = np.cos(e)[:, None], np.sin(e)[:, None]
    dot = lambda v: ce * np.cos(a)[None] * v[0] + ce * np.sin(a)[None] * v[1] + se * v[2]
    z = dot(f)
    k = np.where(z > 0.2, 1 / np.maximum(z, 0.2), 0)
    x, y = dot(s) * k / size, dot(t) * k / size
    r = np.hypot(x, y)
    glow = np.exp(-((r / 0.13) ** 2)) * 10 + 0.5 / (1 + (r * 3.4) ** 2.6) * np.exp(-r * 0.7)
    ray = 0
    for u, v, long, thin in ((x, y, 1.5, 0.028), (y, x, 1.1, 0.028), ((x + y) * 0.707, (x - y) * 0.707, 0.42, 0.022), ((x - y) * 0.707, (x + y) * 0.707, 0.42, 0.022)):
        ray = ray + np.exp(-((v / thin) ** 2) / (1 + np.abs(u) * 0.2)) * np.exp(-np.abs(u) / long * 1.9) * 1.1
    on = (z > 0.2)
    p += ((glow + ray) * power * on)[..., None].astype(np.float32) * np.asarray(color, np.float32)
    return p


def panorama(mood):
    """`mood`：'fire'（商當家）、'ice'（參當家）、'both'（兩顆星同時在天上，左紅右藍）"""
    cache = DATA / f'mood-{mood}.npy'
    if cache.exists():
        return np.load(cache).astype(np.float32)
    a = np.load(DATA / 'pano3.npy').astype(np.float32)
    d = np.load(DATA / 'pano1.npy').astype(np.float32)
    b = np.load(DATA / 'pano2.npy').astype(np.float32)
    h, w = a.shape[:2]
    warm = a * [1.05, 1.1, 0.9] * 0.72 + d * [0.6, 0.4, 0.42] * 0.28
    cold = b * [0.85, 1.0, 1.12] * 1.05
    az = -((np.arange(w) + 0.5) / w - 0.5) * TAU
    side = np.cos(az)  # Blender 的 x = 遊戲的 x：負的是左邊（商）
    el = ((np.arange(h) + 0.5) / h - 0.5) * math.pi
    if mood == 'both':
        wave = 0.10 * np.sin(el[:, None] * 5.0) + 0.05 * np.sin(el[:, None] * 13 + az * 3)
        t = np.clip((side[None] + wave + 0.24) / 0.48, 0, 1)
        t = (t * t * (3 - 2 * t))[..., None]
        p = warm * (1 - t) + cold * t
    else:
        p = warm if mood == 'fire' else cold
    p = p.astype(np.float32)
    if mood != 'ice':
        _star(p, (-0.60, 0.52, -0.8), 0.17, (1.0, 0.34, 0.12), 1.25, 0.12)
    if mood != 'fire':
        for i in (-1, 0, 1):
            _star(p, (0.56 + i * 0.10, 0.52 + i * 0.05, -0.8), 0.062, (0.58, 0.8, 1.0), 1.2)
    np.save(cache, p.astype(np.float16))
    return p


MOODS = {
    # 主光的方向、顏色、強度；霧的顏色、朝光那一側的顏色；環境光倍數；刻紋的顏色
    'fire': dict(key=(-0.62, 0.62, -0.42), sun=(1.0, 0.62, 0.42), power=4.2, fill=(0.95, 0.45, 0.5), fog=(0.16, 0.035, 0.05), glow=(0.95, 0.42, 0.2), ink=(1.0, 0.33, 0.12), env=1.5),
    'ice': dict(key=(0.55, 0.62, -0.5), sun=(0.66, 0.8, 1.0), power=4.0, fill=(0.4, 0.55, 1.0), fog=(0.028, 0.055, 0.17), glow=(0.35, 0.55, 1.0), ink=(0.16, 0.5, 1.0), env=2.2),
    'both': dict(key=(-0.72, 0.55, -0.36), sun=(1.0, 0.56, 0.34), power=4.6, fill=(0.45, 0.62, 1.0), fog=(0.075, 0.035, 0.10), glow=(0.7, 0.35, 0.45), ink=None, env=1.7),
}


def sky(mood='both', camera=1.0):
    m = MOODS[mood]
    s = bpy.context.scene
    w = bpy.data.worlds.get('sky') or bpy.data.worlds.new('sky')
    s.world = w
    w.use_nodes = True
    t = w.node_tree
    t.nodes.clear()
    env = t.nodes.new('ShaderNodeTexEnvironment')
    env.image = picture('sky', panorama(mood))
    path = t.nodes.new('ShaderNodeLightPath')
    a, b, mix, out = t.nodes.new('ShaderNodeBackground'), t.nodes.new('ShaderNodeBackground'), t.nodes.new('ShaderNodeMixShader'), t.nodes.new('ShaderNodeOutputWorld')
    a.inputs[1].default_value, b.inputs[1].default_value = m['env'], camera
    t.links.new(env.outputs[0], a.inputs[0]), t.links.new(env.outputs[0], b.inputs[0])
    t.links.new(path.outputs['Is Camera Ray'], mix.inputs[0]), t.links.new(a.outputs[0], mix.inputs[1]), t.links.new(b.outputs[0], mix.inputs[2])
    t.links.new(mix.outputs[0], out.inputs[0])
    w.cycles.sampling_method = 'MANUAL'
    w.cycles.sample_map_resolution = 1024
    set_air(m['fog'], m['glow'], 0.0042, V(np.array(m['key'])))
    lamp('key', 'SUN', m['key'], (0, 0, 0), m['sun'], m['power'], size=0.02)
    # 對面一盞補光：另一顆星的顏色
    other = (-m['key'][0] * 1.1, 0.42, m['key'][2] * 0.3 + 0.1)
    lamp('fill', 'SUN', other, (0, 0, 0), m['fill'], m['power'] * (0.62 if mood == 'both' else 0.26), size=0.12)
    # 鏡頭這一側：很淡，臉才看得清楚
    lamp('front', 'SUN', (0.15, 0.5, 1.0), (0, 0, 0), (0.9, 0.86, 1.0), 0.75, size=0.5)
    return m


def turning(a='fire', b='ice'):
    """天空從 `a` 慢慢變成 `b`：回傳 `go(k)`（0～1）。霧、燈、刻紋一起變"""
    m, n = MOODS[a], MOODS[b]
    sky(a)
    t = bpy.data.worlds['sky'].node_tree
    env = next(x for x in t.nodes if x.type == 'TEX_ENVIRONMENT')
    two = t.nodes.new('ShaderNodeTexEnvironment')
    two.image = picture('sky two', panorama(b))
    mix = t.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    t.links.new(env.outputs[0], mix.inputs[6]), t.links.new(two.outputs[0], mix.inputs[7])
    grounds = [x for x in t.nodes if x.type == 'BACKGROUND']
    for x in grounds:
        t.links.new(mix.outputs[2], x.inputs[0])
    lerp = lambda x, y, k: tuple(np.asarray(x, float) * (1 - k) + np.asarray(y, float) * k) if np.ndim(x) else x * (1 - k) + y * k

    def go(k):
        k = float(np.clip(k, 0, 1))
        k = k * k * (3 - 2 * k)
        mix.inputs[0].default_value = k
        grounds[0].inputs[1].default_value = lerp(m['env'], n['env'], k)
        key = lerp(m['key'], n['key'], k)
        set_air(lerp(m['fog'], n['fog'], k), lerp(m['glow'], n['glow'], k), None, V(np.array(key)))
        c, p = lerp(m['sun'], n['sun'], k), lerp(m['power'], n['power'], k)
        lamp('key', 'SUN', key, (0, 0, 0), c, p, size=0.02)
        lamp('fill', 'SUN', (-key[0] * 1.1, 0.42, key[2] * 0.3 + 0.1), (0, 0, 0), lerp(m['fill'], n['fill'], k), p * 0.26, size=0.12)
        ink(lerp(m['ink'], n['ink'], k))

    go(0)
    return go


def lamp(name, kind, at, to, color, power, size=0.1, spot=None):
    """燈：`at` 是位置（太陽是方向），照向 `to`（遊戲座標）"""
    o = bpy.data.objects.get(name)
    if not o:
        o = bpy.data.objects.new(name, bpy.data.lights.new(name, kind))
        bpy.context.scene.collection.objects.link(o)
        # 點光源不要在濕濕的石板上照出一顆一顆的燈泡
        o.visible_glossy = kind == 'SUN'
    l = o.data
    l.color, l.energy = color[:3], power
    if kind == 'SUN':
        l.angle = size
    elif kind == 'AREA':
        l.size = size
    else:
        l.shadow_soft_size = size
        if spot:
            l.spot_size, l.spot_blend = spot
    a, b = V(np.asarray(at, float)), V(np.asarray(to, float))
    if kind == 'SUN':
        a = a / np.linalg.norm(a) * 120
    o.location = a
    o.rotation_mode = 'QUATERNION'
    from mathutils import Vector

    o.rotation_quaternion = Vector(b - a).to_track_quat('-Z', 'Y') if np.linalg.norm(b - a) > 1e-6 else (1, 0, 0, 0)
    return o


# ───────────────────────── 祭壇 ─────────────────────────


def _softer(level, sigma):
    """石板起伏的模糊版：遠處一個像素裡塞了好幾個起伏，反光會一格一格地閃。

    法線抹平，抹掉的起伏換成粗糙度補回來（Toksvig），遠處就是平順的長條倒影。"""
    path = DATA / f'floor-surf{level}.png'
    if not path.exists():
        a = np.asarray(Image.open(DATA / 'floor-surf.png').convert('RGB'), np.float32) / 255
        n = np.stack([a[..., 0] * 2 - 1, a[..., 1] * 2 - 1], -1)
        n = np.concatenate([n, np.sqrt(np.maximum(1 - (n**2).sum(-1, keepdims=True), 0.05))], -1)
        n /= np.linalg.norm(n, axis=-1, keepdims=True)
        n = np.stack([gaussian_filter(n[..., k], sigma) for k in range(3)], -1)
        size = np.linalg.norm(n, axis=-1)
        s = 2 / np.maximum(a[..., 2], 0.05) ** 4 - 2
        s = size * s / (size + s * (1 - size))
        rough = gaussian_filter(2 / (s + 2), sigma) ** 0.25
        n = n / size[..., None]
        out = np.stack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, rough], -1)
        out = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))
        out.resize((out.width >> level, out.height >> level), Image.BOX).save(path)
    return f'surf{level}'


def ground(mood='both'):
    """石板地：顏色、粗糙度、法線、刻紋都是遊戲裡那一片烤下來的。刻紋的光左右各一色"""

    def load(kind):
        im = bpy.data.images.get(f'floor-{kind}') or bpy.data.images.load(str(DATA / f'floor-{kind}.png'))
        im.name = f'floor-{kind}'
        return im

    def shade(g):
        p = g.object()
        uv = g.xyz(p.x / 112.0 + 0.5, p.y / 112.0 + 0.5, 0.0)
        a, s, m = (g.image(load(k), uv, extend='EXTEND')[0] for k in ('albedo', 'surf', 'mask'))
        far = g.node('CameraData', out='View Distance')
        for name, near, away in ((_softer(1, 3.0), 2.0, 7.0), (_softer(2, 10.0), 8.0, 24.0)):
            s = g.mix(s, g.image(load(name), uv, extend='EXTEND')[0], g.smooth(far, near, away))
        base = g.node('Gamma', {'Color': a, 'Gamma': 2.2})
        sp = g.node('SeparateColor', {'Color': s})
        mk = g.t.nodes.new('ShaderNodeSeparateColor')
        g.put(mk.inputs[0], m)
        core, halo, metal = (S(g, mk.outputs[i]) for i in range(3))
        sn = sp.s.node
        nx, ny = S(g, sn.outputs[0]) * 2.0 - 1.0, S(g, sn.outputs[1]) * -2.0 + 1.0
        n = g.xyz(nx, ny, g.math('SQRT', g.math('MAXIMUM', 1.0 - nx * nx - ny * ny, 0.05)))
        rough = S(g, sn.outputs[2])
        tint = g.attr('ink_a', 'Color', 'VIEW_LAYER'), g.attr('ink_b', 'Color', 'VIEW_LAYER')
        side = g.smooth(p.x + g.noise(p, 0.12, 2) * 6.0 - 3.0, -3.0, 3.0)
        ink = g.mix(tint[0], tint[1], side)
        flow = 0.75 + 0.7 * (0.5 + 0.5 * g.math('SINE', g.vmath('LENGTH', p) * 0.4 - g.attr('clock', 'Fac', 'VIEW_LAYER') * 1.5)) ** 8.0
        return g.surface(color=g.times(base, 0.5), rough=rough, metal=metal, normal=n, glow=ink, power=(core * 3.4 + halo * 0.42) * flow, spec=0.5)

    n = 160
    a = np.linspace(0, TAU, n + 1)[:-1]
    rs = [WELL, 9.0, 12, 20, 32, 44, 54, 55]
    p = np.concatenate([np.stack([np.cos(a) * r, np.zeros(n), np.sin(a) * r], 1) for r in rs])
    f = [(k * n + i, (k + 1) * n + i, (k + 1) * n + (i + 1) % n, k * n + (i + 1) % n) for k in range(len(rs) - 1) for i in range(n)]
    o = keep('floor', p, np.array(f)[:, ::-1], material('floor', shade, 0.8), smooth=True, where=group('arena'))
    return o


def ink(a, b=None):
    """刻紋的顏色（左、右）"""
    v = bpy.context.view_layer
    v['ink_a'], v['ink_b'] = (*a[:3], 1.0), (*(b or a)[:3], 1.0)


def _unpack(s, kind=np.float32):
    return np.frombuffer(base64.b64decode(s), kind)


def ruins():
    """石柱、拱門、浮石、石碑、遠處的浮島、水晶"""
    geo = json.loads((DATA / 'geo.json').read_text())
    where = group('arena')
    stone = lambda c: lambda g: g.surface(
        color=g.times(rgb(c), g.mix((0.55, 0.55, 0.6), (1.25, 1.2, 1.15), g.noise(g.place(), 0.7, 6, 0.62))), rough=0.9, normal=g.bump(g.noise(g.place(), 2.2, 6, 0.65), 0.55, 0.12)
    )
    bins = {}
    for part in geo['parts']:
        p = _unpack(part['p']).reshape(-1, 3)
        if part['c']:
            key = ('isle',)
        elif part['glyph']:
            key = ('glyph',)
        elif part['basic']:
            key = ('crystal',)
        else:
            key = ('stone', tuple(round(x, 3) for x in part['color']))
        bins.setdefault(key, []).append((p, _unpack(part['c']).reshape(-1, 3) if part['c'] else None, _unpack(part['uv']).reshape(-1, 2) if part['uv'] else None))
    for key, lst in bins.items():
        p = np.concatenate([a for a, _, _ in lst])
        f = np.arange(len(p)).reshape(-1, 3)
        if key[0] == 'isle':
            continue  # 已經在全景裡
        if key[0] == 'stone':
            c = key[1]
            keep('ruin', p, f, material(f'ruin{c[0]:.2f}', stone(c)), smooth=False, where=where)
        elif key[0] == 'crystal':
            keep('crystal', p, f, material('crystal', lambda g: g.emit(_two(g), 2.6)), smooth=False, where=where)
        else:
            im = bpy.data.images.load(str(DATA / 'glyph.png'))
            uv = np.concatenate([u for _, _, u in lst]) * [1, -1] + [0, 1]
            keep('glyph', p, f, material('glyph', lambda g: g.add(g.clear(), g.emit(_two(g), g.image(im, g.uv())[0].x * 2.0))), uv=uv, smooth=False, where=where)


def _two(g):
    return g.mix(g.attr('ink_a', 'Color', 'VIEW_LAYER'), g.attr('ink_b', 'Color', 'VIEW_LAYER'), g.smooth(g.place().x, -4.0, 4.0))


def grass(keep_every=1):
    geo = json.loads((DATA / 'geo.json').read_text())['grass']
    o, q = _unpack(geo['offset']).reshape(-1, 4)[: geo['n']][::keep_every], _unpack(geo['param']).reshape(-1, 4)[: geo['n']][::keep_every]
    n = len(o)
    ys = np.array([0.0, 0.34, 0.7, 1.0])
    wide = 0.06 * (1 - ys**1.6 * 0.92) * (keep_every**0.5)
    c, s = np.cos(o[:, 2]), np.sin(o[:, 2])
    bend = 0.32 * o[:, 3]
    p = np.zeros((n, 8, 3), np.float32)
    for k, y in enumerate(ys):
        for j, e in enumerate((-1, 1)):
            x = e * wide[k]
            p[:, k * 2 + j] = np.stack([o[:, 0] + x * c + bend * y * y * 0.9 * np.sin(q[:, 0]), y * o[:, 3], o[:, 1] - x * s + bend * y * y * np.cos(q[:, 0] * 1.7)], 1)
    quad = np.array([[0, 1, 3, 2], [2, 3, 5, 4], [4, 5, 7, 6]])
    f = (np.arange(n)[:, None, None] * 8 + quad[None]).reshape(-1, 4)
    tone = np.repeat(q[:, 3], 8)
    y = np.tile(np.repeat(ys, 2), n)

    def shade(g):
        k, t = g.attr('height'), g.attr('tone')
        c = g.times(g.mix((0.012, 0.045, 0.028), (0.16, 0.30, 0.14), k), g.mix((0.7, 0.7, 0.8), (1.25, 1.2, 1.0), t - 0.5))
        return g.blend(g.node('BsdfDiffuse', {'Color': c}), g.node('BsdfTranslucent', {'Color': c}), 0.45)

    keep('grass', p.reshape(-1, 3), f, material('grass', shade, 0.8), attrs={'height': y, 'tone': tone}, where=group('arena'))


def lathe(profile, n=96, turns=1.0):
    """剖面（半徑、高）繞一圈"""
    q = np.asarray(profile, float)
    a = np.linspace(0, TAU * turns, n + 1)[:-1]
    p = np.stack([np.outer(q[:, 0], np.cos(a)), np.repeat(q[:, 1:2], n, 1), np.outer(q[:, 0], np.sin(a))], -1).reshape(-1, 3)
    k = len(q)
    f = np.array([(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(k - 1) for j in range(n)])
    return p, f


def well():
    """星井：祭壇中間破了一個洞，底下是兩條星河捲在一起。井緣一圈二十八宿的刻度"""
    where = group('arena')
    rim = [(WELL - 0.5, -3.2), (WELL - 0.42, -0.2), (WELL - 0.2, 0.42), (WELL + 0.1, 0.62), (WELL + 0.55, 0.66), (WELL + 0.7, 0.52), (WELL + 1.15, 0.46), (WELL + 1.3, 0.24), (WELL + 1.75, 0.18), (WELL + 1.85, -0.05)]
    p, f = lathe(rim, 168)

    def dark(g):
        q = g.place()
        n = g.noise(q, 1.3, 6, 0.6)
        return g.surface(color=g.mix((0.018, 0.017, 0.028), (0.085, 0.078, 0.10), n), rough=g.lerp(0.22, 0.5, n), normal=g.bump(g.noise(q, 6.0, 5, 0.6), 0.25, 0.03), spec=0.6)

    keep('rim', p, f, material('rim', dark), where=where)
    gold = material('rim gold', lambda g: g.surface(color=g.mix((0.62, 0.36, 0.12), (0.95, 0.66, 0.30), g.noise(g.place(), 3.0, 4)), metal=1.0, rough=0.28))
    for r, y, w in ((WELL + 0.08, 0.66, 0.055), (WELL + 0.62, 0.62, 0.045), (WELL + 1.22, 0.38, 0.05), (WELL + 1.80, 0.1, 0.05)):
        a = np.linspace(0, TAU, 13)[:-1]
        q, h = lathe(np.stack([r + np.cos(a) * w, y + np.sin(a) * w], 1).tolist() + [[r + w, y]], 168)
        keep('rim gold', q, h, gold, where=where)
    # 二十八宿：每一宿一塊金座、一顆星
    from kit import slab

    stud = slab(np.array([(-0.16, -0.24), (0.16, -0.24), (0.24, 0), (0.16, 0.24), (-0.16, 0.24), (-0.24, 0)]), 0.12, 0.03)
    ps, fs, gs, gf, side = [], [], [], [], []
    for i in range(28):
        a = (i + 0.5) / 28 * TAU
        c, s = math.cos(a), math.sin(a)
        m = np.array([[-s, c * -0.0, c], [0, 1, 0], [c, 0, s]]).T
        up = np.array([[-s, 0, c], [0, 1, 0], [c, 0, s]])
        q = stud.p[:, [0, 2, 1]] * [1, 1, 1]
        q = np.stack([q[:, 0] * -s + q[:, 2] * c, q[:, 1], q[:, 0] * c + q[:, 2] * s], 1) + [c * (WELL + 0.92), 0.52, s * (WELL + 0.92)]
        fs.append(stud.f[:, ::-1] + sum(len(x) for x in ps)), ps.append(q)
        o = np.array([(0, 0.2, 0), (0.09, 0, 0), (0, 0, 0.09), (-0.09, 0, 0), (0, 0, -0.09)]) + [c * (WELL + 0.92), 0.6, s * (WELL + 0.92)]
        gf.append(np.array([(0, 1, 2), (0, 2, 3), (0, 3, 4), (0, 4, 1)])[:, ::-1] + 5 * i), gs.append(o)
    keep('mansion', np.concatenate(ps), np.concatenate(fs), gold, smooth=False, where=where)
    keep('mansion star', np.concatenate(gs), np.concatenate(gf), material('crystal', lambda g: g.emit(_two(g), 2.6)), smooth=False, where=where)

    # 井裡的漩渦：一臂紅、一臂藍
    n, k = 128, 40
    a = np.linspace(0, TAU, n + 1)[:-1]
    r = np.linspace(0.02, 1, k) * (WELL - 0.42)
    y = -1.1 - 5.5 * (1 - r / r.max()) ** 2.2
    p = np.stack([np.outer(r, np.cos(a)), np.repeat(y[:, None], n, 1), np.outer(r, np.sin(a))], -1).reshape(-1, 3)
    f = np.array([(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(k - 1) for j in range(n)])

    def swirl(g):
        p = g.object()
        r = g.math('SQRT', p.x * p.x + p.y * p.y)
        clock = g.attr('clock', 'Fac', 'VIEW_LAYER')
        a = g.math('ARCTAN2', p.y, p.x) + g.math('LOGARITHM', r + 0.4, math.e) * 2.6 - clock * 0.5
        d = g.xyz(g.math('COSINE', a), g.math('SINE', a), r * 0.16)
        n1, n2 = g.noise(d, 2.2, 7, 0.62, 0.6), g.noise(d, 6.0, 6, 0.6, 0.3)
        arm = g.math('COSINE', a) * 0.5 + 0.5
        cloud = g.smooth(n1 * 0.75 + n2 * 0.35, 0.36, 0.78)
        warm, cold = g.mix((0.35, 0.02, 0.02), (1.0, 0.42, 0.12), cloud), g.mix((0.01, 0.04, 0.35), (0.25, 0.65, 1.0), cloud)
        c = g.mix(cold, warm, g.smooth(arm + n2 * 0.3 - 0.15, 0.3, 0.7))
        star = g.smooth(g.cells(p, 2.6), 0.085, 0.0) * 14.0
        core = g.smooth(r, 3.2, 0.0) ** 2.0 * 5.0
        return g.emit(c, (0.25 + cloud * 1.9 + star + core) * g.attr('well', 'Fac', 'VIEW_LAYER') * g.smooth(r, WELL - 0.3, WELL - 1.6))

    keep('swirl', p, f, material('swirl', swirl, 0.4), where=where)

    # 井口往上冒的光
    q, h = lathe([(WELL - 0.7, -0.6), (WELL - 0.5, 1.5), (WELL - 0.2, 4), (WELL + 0.2, 8), (WELL + 0.6, 13)], 96)

    def haze(g):
        p = g.object()
        a = g.math('ARCTAN2', p.y, p.x)
        n = g.noise(g.xyz(g.math('COSINE', a) * 2.2, g.math('SINE', a) * 2.2, p.z * 0.13 - g.attr('clock', 'Fac', 'VIEW_LAYER') * 0.35), 1.7, 4, 0.55)
        fade = g.math('EXPONENT', p.z * -0.3) * g.smooth(p.z, -0.6, 0.6)
        return g.add(g.clear(), g.emit(_two(g), g.smooth(n, 0.4, 0.8) * fade * 0.55 * g.attr('well', 'Fac', 'VIEW_LAYER')))

    keep('haze', q, h, material('haze', haze, 0.0), where=where).visible_shadow = False


def well_lights(power=1.0, warm=(-3.2, 1.2, 1.0), cold=(3.2, 1.2, 1.0)):
    """井口照上來的光（一紅一藍）"""
    lamp('well fire', 'POINT', warm, (0, 9, 0), FIRE, 2600 * power, size=1.6)
    lamp('well ice', 'POINT', cold, (0, 9, 0), ICE, 3200 * power, size=1.6)
    bpy.context.view_layer['well'] = float(power)


def arena(mood='both', every=1):
    ground()
    ruins()
    grass(every)
    well()
    look(mood)


def look(mood):
    m = sky(mood)
    ink(m['ink'] or FIRE, m['ink'] or ICE)
    bpy.context.view_layer['clock'] = 0.0
    well_lights(1.0)


def clock(t):
    bpy.context.view_layer['clock'] = float(t)


# ───────────────────────── 鏡頭、算圖、後製 ─────────────────────────


def camera(at, to, fov=50, roll=0.0, focus=None, blur=0.0):
    from mathutils import Quaternion, Vector

    s = bpy.context.scene
    o = bpy.data.objects.get('camera')
    if not o:
        o = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
        s.collection.objects.link(o)
    s.camera = o
    a, b = V(np.asarray(at, float)), V(np.asarray(to, float))
    o.location = a
    o.rotation_mode = 'QUATERNION'
    q = Vector(b - a).to_track_quat('-Z', 'Y')
    o.rotation_quaternion = q @ Quaternion((0, 0, 1), roll)
    c = o.data
    c.sensor_fit, c.angle_y = 'VERTICAL', math.radians(fov)
    c.clip_start, c.clip_end = 0.1, 9000
    c.dof.use_dof = blur > 0
    if blur:
        c.dof.focus_distance, c.dof.aperture_fstop = float(np.linalg.norm(np.asarray(focus if focus is not None else to, float) - np.asarray(at, float))), blur
    return o


def shoot(path, exposure=1.0, bloom=0.16, quality=92, half=False, pool=None, **k):
    """算一張：Cycles 算出線性的顏色，光暈和色調自己做（`finish`）。給 `pool` 的話，後製丟到別的執行緒，回傳那份工作"""
    s = bpy.context.scene
    path = pathlib.Path(path).resolve()
    raw = path.with_suffix('.exr')
    s.render.filepath = str(raw)
    t = time.time()
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(str(raw))
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    raw.unlink()

    def rest():
        out = Image.fromarray(finish(a.reshape(h, w, 4)[::-1, :, :3], exposure, bloom, **k))
        if half:
            out = out.resize((w // 2, h // 2), Image.LANCZOS)
        out.save(path, **({} if path.suffix == '.png' else {'quality': quality}))
        return time.time() - t

    return pool.submit(rest) if pool else rest()


def _scale(a, size, how=Image.BILINEAR):
    return np.stack([np.asarray(Image.fromarray(a[..., k]).resize(size, how)) for k in range(3)], -1)


def finish(c, exposure=1.0, bloom=0.16, vignette=0.28, lift=0.0, warm=0.0):
    """光暈、暗角、色調映射（ACES 的近似）"""
    c = np.nan_to_num(np.clip(c, 0, 400)).astype(np.float32) * exposure
    h, w = c.shape[:2]
    peak = c.max(-1, keepdims=True)
    hot = c * np.clip((peak - 0.85) / np.maximum(peak, 1e-4), 0, 1)
    hot = hot / (1 + hot.max(-1, keepdims=True) * 0.05)
    levels, a = [], hot
    for _ in range(7):
        size = (max(2, a.shape[1] // 2), max(2, a.shape[0] // 2))
        a = _scale(a, size, Image.BOX if a.shape[1] % 2 == 0 else Image.BILINEAR)
        levels.append(a)
    glow = levels[-1]
    for k, l in zip((1.0, 1.0, 1.0, 0.95, 0.9, 0.8), levels[-2::-1]):
        glow = _scale(glow, (l.shape[1], l.shape[0]), Image.BICUBIC) * k + l
    glow = np.maximum(_scale(glow, (w, h), Image.BICUBIC), 0)
    c = c + glow * bloom
    y, x = np.mgrid[0:h, 0:w]
    r = ((x + 0.5) / w - 0.5) ** 2 * 1.5 + ((y + 0.5) / h - 0.5) ** 2 * 1.2
    c = c * (1 - vignette * np.clip(r * 2, 0, 1) ** 1.2)[..., None]
    # 亮到爆的地方先往白色靠一點，飽和的紅和藍才不會糊成一片
    peak = c.max(-1, keepdims=True)
    t = np.clip((peak - 1.2) / 9, 0, 1) ** 0.8
    c = c * (1 - t * 0.55) + peak * t * 0.55
    c = c * 0.72
    c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14)
    c = np.clip(c, 0, 1)
    c = np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
    # 稍微加一點對比和飽和
    l = c @ np.array([0.299, 0.587, 0.114], np.float32)
    c = l[..., None] + (c - l[..., None]) * 1.08
    c = c + 0.05 * np.sin((np.clip(c, 0, 1) - 0.5) * math.pi * 2) * 0.5
    return (np.clip(c + lift, 0, 1) * 255 + 0.5).astype(np.uint8)
