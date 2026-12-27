"""寫實場景（壁爐、老電視、煎培根）共用的 Blender 工具：照片材質、CC0 模型、打光、一盞燈算一張。

座標照網頁：x 往右、y 往上、z 往鏡頭，公尺；`V` 換成 Blender 的（z 往上）。
"""
import math
import os
import pathlib
import sys
import time

import bpy
import numpy as np

T0 = time.time()
TAU = math.tau
#: 下載來的模型和材質（`fetch.py`）、算好的暫存圖
CACHE = pathlib.Path(os.environ.get('CALM_CACHE', pathlib.Path(__file__).resolve().parents[2] / 'node_modules/.cache/calm'))
#: 給網頁用的圖放在各自的工具資料夾
TOOLS = pathlib.Path(__file__).resolve().parents[2] / 'src/tools'


def log(*a):
    print(f'[{time.time() - T0:6.1f}]', *a, flush=True)


def V(p):
    """網頁的座標 → Blender"""
    p = np.asarray(p, float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def srgb(c):
    """0xrrggbb → 線性顏色"""
    if isinstance(c, (tuple, list)):
        return (*c[:3], 1.0)
    v = [(c >> k & 255) / 255 for k in (16, 8, 0)]
    return (*[x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in v], 1.0)


# ───────────────────────── 場景與算圖 ─────────────────────────


def start():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    c = bpy.context.preferences.addons['cycles'].preferences
    c.compute_device_type = 'OPTIX'
    c.get_devices()
    for d in c.devices:
        d.use = d.type == 'OPTIX'
    s.render.engine = 'CYCLES'
    k = s.cycles
    k.device = 'GPU'
    k.use_adaptive_sampling, k.adaptive_threshold = True, 0.01
    k.use_denoising, k.denoiser = True, 'OPENIMAGEDENOISE'
    k.denoising_use_gpu, k.denoising_input_passes, k.denoising_prefilter, k.denoising_quality = True, 'RGB_ALBEDO_NORMAL', 'ACCURATE', 'HIGH'
    k.max_bounces, k.diffuse_bounces, k.glossy_bounces, k.transmission_bounces, k.transparent_max_bounces, k.volume_bounces = 10, 5, 4, 8, 16, 0
    k.sample_clamp_indirect, k.sample_clamp_direct = 8.0, 0.0
    k.caustics_reflective = k.caustics_refractive = False
    k.blur_glossy = 0.6
    s.render.use_persistent_data = True
    s.render.film_transparent = False
    f = s.render.image_settings
    f.file_format, f.color_mode, f.color_depth, f.exr_codec = 'OPEN_EXR', 'RGB', '16', 'ZIP'
    s.view_settings.view_transform = 'Raw'
    w = bpy.data.worlds.new('world')
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0
    return s


def camera(eye, coverage, focal, size, aim_y):
    """鏡頭水平看過去，直線不會歪。`coverage`：z = 0 那個平面上看得到多寬；`aim_y`：畫面正中央在 z = 0 的高度"""
    s = bpy.context.scene
    cam = bpy.data.cameras.new('cam')
    o = bpy.data.objects.new('cam', cam)
    s.collection.objects.link(o)
    o.location = V(eye)
    o.rotation_euler = (math.pi / 2, 0, 0)
    s.camera = o
    w, h = size
    cam.sensor_fit = 'HORIZONTAL'
    cam.sensor_width = 36
    cam.lens = 36 * eye[2] / coverage if focal is None else focal
    cam.shift_y = (aim_y - eye[1]) / coverage
    cam.clip_start, cam.clip_end = 0.05, 100
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
    return o


def look_at(eye, target, fov, size, roll=0.0, dof=None):
    """斜著看的鏡頭；`fov` 是直的那一邊幾度"""
    from mathutils import Vector
    s = bpy.context.scene
    cam = bpy.data.cameras.new('cam')
    o = bpy.data.objects.new('cam', cam)
    s.collection.objects.link(o)
    e, t = Vector(V(eye)), Vector(V(target))
    o.location = e
    q = (t - e).to_track_quat('-Z', 'Y')
    o.rotation_euler = q.to_euler()
    if roll:
        o.rotation_euler.rotate_axis('Z', roll)
    s.camera = o
    cam.sensor_fit = 'VERTICAL'
    cam.sensor_height = 24
    cam.lens = 12 / math.tan(math.radians(fov) / 2)
    cam.clip_start, cam.clip_end = 0.02, 100
    if dof:
        cam.dof.use_dof = True
        cam.dof.focus_distance, cam.dof.aperture_fstop = dof
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = *size, 100
    return o


def render(path, samples):
    """算一張線性的 EXR，順便讀成 numpy（由上往下）"""
    s = bpy.context.scene
    s.cycles.samples = samples
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    s.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    log(path.name, f'{samples} spp')
    return load(path)


def mask(path, front, samples=64):
    """擋在前面的東西是白的，其他是黑的；邊緣照鏡頭的取樣，不用降噪"""
    s = bpy.context.scene
    white, black = glow('mask-front', (1, 1, 1), 1.0), glow('mask-back', (0, 0, 0), 0.0)
    kept = {}
    for o in s.objects:
        if o.type != 'MESH':
            continue
        o.hide_render = False if not o.name.startswith(('low', 'high', 'candle1', 'candle0', 'candle2')) or o.name.startswith('candle.') else True
        me = o.data
        if me.name in kept:
            continue
        kept[me.name] = list(me.materials)
        for i in range(max(1, len(me.materials))):
            if i < len(me.materials):
                me.materials[i] = white if front(o) else black
            else:
                me.materials.append(white if front(o) else black)
    was = s.cycles.use_denoising
    s.cycles.use_denoising = False
    out = render(path, samples)
    s.cycles.use_denoising = was
    return out


def webp(path, a, quality=82, lossless=False, encode=True):
    """線性的圖 → sRGB 編碼的 WebP（顯示卡讀的時候會自己解回線性）"""
    from PIL import Image
    a = np.clip(a, 0, 1)
    if encode:
        a = np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(np.maximum(a, 1e-9), 1 / 2.4) - 0.055)
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if a.ndim == 2:
        a = np.repeat(a[..., None], 3, -1)
    Image.fromarray((a * 255 + 0.5).astype(np.uint8)).save(path, quality=quality, method=6, lossless=lossless)
    print(path.name, a.shape[1], 'x', a.shape[0], round(path.stat().st_size / 1024), 'KB', flush=True)


def shrink(a, w, h):
    import cv2
    return cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA)


def load(path):
    im = bpy.data.images.load(str(path), check_existing=False)
    im.colorspace_settings.name = 'Non-Color'
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)[::-1, :, :3].copy()


def film(x):
    """跟網頁一樣的底片曲線（`post.ts` 的 FILM），看圖用"""
    x = x + np.array((0.03, 0.10, 0.075)) * np.maximum(0, x.max(-1, keepdims=True) - 1.1)
    x = np.maximum(0, x - 0.004)
    return np.minimum(1, (x * (6.2 * x + 0.5)) / (x * (6.2 * x + 1.7) + 0.06) * 1.045)


def save_jpg(path, a, quality=90):
    from PIL import Image
    pathlib.Path(path).parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=quality)


def group(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


# ───────────────────────── 材質 ─────────────────────────


class Nodes:
    """少打一點字的材質節點"""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.t = self.mat.node_tree
        self.t.nodes.clear()
        self.out = self.t.nodes.new('ShaderNodeOutputMaterial')

    def new(self, kind, inputs=None, **props):
        n = self.t.nodes.new('ShaderNode' + kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs or {}).items():
            self.put(n.inputs[k], v)
        return n

    def put(self, socket, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.t.links.new(v, socket)
        elif isinstance(v, bpy.types.Node):
            self.t.links.new(v.outputs[0], socket)
        elif v is not None:
            if socket.type == 'RGBA' and isinstance(v, (int, float)):
                v = srgb(v) if isinstance(v, int) else (v, v, v, 1)
            elif socket.type == 'RGBA' and len(v) == 3:
                v = (*v, 1)
            elif socket.type == 'VECTOR' and isinstance(v, (int, float)):
                v = (v, v, v)
            socket.default_value = v

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        n = self.new('Math', operation=op, use_clamp=clamp)
        for s, v in zip(n.inputs, (a, b, c)):
            self.put(s, v)
        return n.outputs[0]

    def mix(self, a, b, f, mode='MIX'):
        n = self.new('Mix', data_type='RGBA', blend_type=mode)
        self.put(n.inputs[0], f), self.put(n.inputs[6], a), self.put(n.inputs[7], b)
        return n.outputs[2]

    def ramp(self, f, stops, interpolation='LINEAR'):
        n = self.new('ValToRGB', {0: f})
        r = n.color_ramp
        r.interpolation = interpolation
        while len(r.elements) < len(stops):
            r.elements.new(0.5)
        for e, (p, c) in zip(r.elements, stops):
            e.position = p
            e.color = (c, c, c, 1) if isinstance(c, float) else srgb(c)
        return n.outputs[0]

    def noise(self, scale, detail=4.0, rough=0.55, vector=None, distort=0.0):
        n = self.new('TexNoise', {'Scale': scale, 'Detail': detail, 'Roughness': rough, 'Distortion': distort})
        if vector is not None:
            self.put(n.inputs['Vector'], vector)
        return n.outputs[0]

    def place(self, kind='Object'):
        return self.new('TexCoord').outputs[kind]

    def map(self, vector, scale=(1, 1, 1), at=(0, 0, 0), turn=(0, 0, 0)):
        n = self.new('Mapping', {'Vector': vector, 'Scale': scale, 'Location': at, 'Rotation': turn})
        return n.outputs[0]

    def image(self, path, vector, color=False, box=0.0):
        im = bpy.data.images.load(str(path), check_existing=True)
        im.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
        n = self.new('TexImage', {'Vector': vector}, image=im)
        if box:
            n.projection, n.projection_blend = 'BOX', box
        return n.outputs[0]

    def surface(self, **inputs):
        """收尾：一個 Principled，名字照 Blender 的"""
        b = self.new('BsdfPrincipled')
        for k, v in inputs.items():
            self.put(b.inputs[k.replace('_', ' ')], v)
        self.t.links.new(b.outputs[0], self.out.inputs[0])
        return self.mat


def photo(name, size, *, box=0.25, tint=None, bright=1.0, sat=1.0, rough=(1.0, 0.0), bump=0.0, normal=1.0, turn=(0, 0, 0), at=(0, 0, 0), coords='Object', then=None, **extra):
    """照片材質：`size` 是這張照片拍到多寬（公尺）；`then(n, color, rough)` 可以再改一次顏色和粗糙度"""
    n = Nodes(f'{name}-{len(bpy.data.materials)}')
    # 有貼圖座標就直接貼；盒狀投影是給沒有座標的石塊用的
    box = 0 if coords == 'UV' else box
    v = n.map(n.place(coords), scale=(1 / size,) * 3, turn=turn, at=at)
    tex = CACHE / 'tex'
    find = lambda k: next(iter(tex.glob(f'{name}-{k}.*')), None)
    c = n.image(find('color'), v, True, box)
    if sat != 1.0 or bright != 1.0:
        c = n.new('HueSaturation', {'Saturation': sat, 'Value': bright, 'Color': c}).outputs[0]
    if tint:
        c = n.mix(c, tint, 1.0, 'MULTIPLY')
    r = n.image(find('rough'), v, False, box) if find('rough') else 0.7
    r = n.math('MULTIPLY_ADD', r, rough[0], rough[1], clamp=True)
    if then:
        c, r = then(n, c, r)
    props = dict(Base_Color=c, Roughness=r, **extra)
    if normal and find('normal'):
        m = n.new('NormalMap', {'Strength': normal, 'Color': n.image(find('normal'), v, False, box)}) if coords == 'UV' else None
        if m:
            props['Normal'] = m.outputs[0]
        elif find('height'):
            # 沒有 uv 的切線可以用，改從高低圖算凹凸
            props['Normal'] = n.new('Bump', {'Strength': 1.0, 'Distance': bump or 0.01, 'Height': n.image(find('height'), v, False, box)}).outputs[0]
    return n.surface(**props)


def plain(name, color, rough=0.6, metal=0.0, **extra):
    n = Nodes(name)
    return n.surface(Base_Color=srgb(color) if isinstance(color, int) else (*color, 1), Roughness=rough, Metallic=metal, **extra)


def glow(name, color, strength):
    n = Nodes(name)
    e = n.new('Emission', {'Color': color, 'Strength': strength})
    n.t.links.new(e.outputs[0], n.out.inputs[0])
    return n.mat


# ───────────────────────── 形狀 ─────────────────────────


def mesh(name, p, f, mat=None, uv=None, smooth=True, where=None, attrs=None):
    """numpy 的頂點和面（三角或四邊）→ 物件；`p` 是網頁的座標"""
    me = bpy.data.meshes.new(name)
    p, f = np.asarray(p, float), np.asarray(f, np.int32)
    me.vertices.add(len(p))
    me.vertices.foreach_set('co', V(p).astype(np.float32).ravel())
    me.loops.add(f.size)
    me.loops.foreach_set('vertex_index', f.ravel())
    me.polygons.add(len(f))
    me.polygons.foreach_set('loop_start', np.arange(len(f), dtype=np.int32) * f.shape[1])
    if uv is not None:
        uv = np.asarray(uv, np.float32)
        lay = me.uv_layers.new(name='uv')
        lay.uv.foreach_set('vector', (uv[f.ravel()] if len(uv) == len(p) else uv.reshape(-1, 2)).ravel())
    for k, v in (attrs or {}).items():
        v = np.asarray(v, np.float32)
        a = me.attributes.new(k, 'FLOAT' if v.ndim == 1 else 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('value' if v.ndim == 1 else 'color', v if v.ndim == 1 else np.concatenate([v, np.ones((len(v), 1), np.float32)], 1).ravel())
    me.update(calc_edges=True)
    me.polygons.foreach_set('use_smooth', np.full(len(f), smooth))
    if mat:
        me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    (where or bpy.context.scene.collection).objects.link(o)
    return o


def grid(nu, nv):
    """(nu+1)×(nv+1) 個點的四邊形"""
    i = np.arange(nu * nv).reshape(nv, nu)
    a = i + i // nu
    return np.stack([a, a + 1, a + nu + 2, a + nu + 1], -1).reshape(-1, 4)


def lathe(profile, n=96, close=True):
    """輪廓（半徑、高度）轉一圈"""
    pr = np.asarray(profile, float)
    t = np.arange(n) / n * TAU
    p = np.stack([pr[:, None, 0] * np.cos(t), np.broadcast_to(pr[:, None, 1], (len(pr), n)), pr[:, None, 0] * np.sin(t)], -1).reshape(-1, 3)
    i = np.arange(len(pr) - 1)[:, None] * n + np.arange(n)
    j = np.arange(len(pr) - 1)[:, None] * n + (np.arange(n) + 1) % n
    return p, np.stack([i, i + n, j + n, j], -1).reshape(-1, 4)


def tube(path, radius, n=16, cap=True):
    """沿著一串點的管子；`radius` 可以每點不同"""
    p = np.asarray(path, float)
    r = np.broadcast_to(np.asarray(radius, float), len(p))
    t = np.gradient(p, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-12
    up = np.array([0, 1, 0]) if abs(t[0][1]) < 0.9 else np.array([1, 0, 0])
    u = np.cross(t[0], up)
    u /= np.linalg.norm(u)
    out = []
    for k in range(len(p)):
        u = u - t[k] * np.dot(u, t[k])
        u /= np.linalg.norm(u)
        w = np.cross(t[k], u)
        a = np.arange(n) / n * TAU
        out.append(p[k] + r[k] * (np.cos(a)[:, None] * u + np.sin(a)[:, None] * w))
    out = np.concatenate(out)
    i = np.arange(len(p) - 1)[:, None] * n + np.arange(n)
    j = np.arange(len(p) - 1)[:, None] * n + (np.arange(n) + 1) % n
    f = np.stack([i, j, j + n, i + n], -1).reshape(-1, 4)
    if cap:
        m = len(out)
        out = np.concatenate([out, p[:1], p[-1:]])
        k = np.arange(n)
        e = (len(p) - 1) * n
        f = np.concatenate([f, np.stack([np.full(n, m), (k + 1) % n, k, k], -1), np.stack([np.full(n, m + 1), e + k, e + (k + 1) % n, e + (k + 1) % n], -1)])
    return out, f


def bevel(o, width, segments=3, angle=35):
    m = o.modifiers.new('bevel', 'BEVEL')
    m.width, m.segments, m.limit_method, m.angle_limit = width, segments, 'ANGLE', math.radians(angle)
    m.harden_normals = False
    return o


def box(name, lo, hi, mat=None, round_=0.0, where=None, smooth=True):
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    c = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)], float)
    mid = (lo + hi) / 2
    f = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
    o = mesh(name, (c - 0.5) * (hi - lo), f, mat, smooth=smooth, where=where)
    o.location = V(mid)
    if round_:
        bevel(o, round_)
    return o


def rough_block(name, lo, hi, mat, cell=0.006, amount=0.004, seed=0, where=None, soften=0.012):
    """敲出來的石塊：密密的格子，邊角磨圓、表面有高低"""
    from scipy.ndimage import gaussian_filter
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    size = hi - lo
    rng = np.random.default_rng(seed)
    n = np.maximum(3, np.ceil(size / cell).astype(int))
    # 三維的雜訊，六個面共用，邊上才接得起來
    m = np.maximum(4, np.minimum(n, 90))
    # 高低用公尺算，大石塊小石塊的紋路才一樣粗
    step = size / m
    fields = [gaussian_filter(rng.standard_normal(m + 1), np.maximum(w / step, 0.6), mode='nearest') for w in (0.045, 0.014)]
    field = sum(w * f / f.std() for w, f in zip((0.8, 0.35), fields))
    ps, fs, at = [], [], 0
    for axis in range(3):
        for side in (0, 1):
            u, v = [a for a in range(3) if a != axis]
            a, b = np.meshgrid(np.linspace(0, 1, n[u] + 1), np.linspace(0, 1, n[v] + 1))
            q = np.zeros((a.size, 3))
            q[:, u], q[:, v], q[:, axis] = a.ravel(), b.ravel(), side
            g = grid(n[u], n[v])
            flip = (side == 1) != (axis == 1)
            ps.append(q), fs.append((g if flip else g[:, ::-1]) + at)
            at += len(q)
    q, f = np.concatenate(ps), np.concatenate(fs)
    p = (q - 0.5) * size
    # 角磨圓：往縮小的方塊的最近點靠
    inner = np.clip(p, -size / 2 + soften, size / 2 - soften)
    d = p - inner
    l = np.linalg.norm(d, axis=1, keepdims=True)
    way = d / np.maximum(l, 1e-9)
    from scipy.ndimage import map_coordinates
    h = map_coordinates(field, (q * m).T, order=1)
    p = inner + way * (soften + amount * h[:, None])
    o = mesh(name, p, f, mat, where=where)
    o.location = V((lo + hi) / 2)
    w = o.modifiers.new('weld', 'WELD')
    w.merge_threshold = 1e-4
    return o


# ───────────────────────── 下載來的模型 ─────────────────────────


def model(name, at=(0, 0, 0), scale=1.0, turn=0.0, only=None, skip=(), where=None):
    """放一個 Poly Haven 的模型；`turn` 是繞著直的軸轉幾度，`only` 挑其中幾個物件"""
    from mathutils import Euler, Matrix, Vector
    folder = CACHE / 'models' / name
    path = folder / f'{name}.blend'
    with bpy.data.libraries.load(str(path)) as (a, b):
        b.objects = [o for o in a.objects if not o.startswith('wdg_')]
    m = Matrix.Translation(Vector(V(at))) @ Euler((0, 0, math.radians(turn))).to_matrix().to_4x4() @ Matrix.Scale(scale, 4)
    got = []
    for o in b.objects:
        if not o:
            continue
        keep = o.type == 'MESH' and not o.name.startswith(('Sphere_stash', *skip)) and (only is None or any(o.name.startswith(k) for k in only))
        if keep:
            (where or bpy.context.scene.collection).objects.link(o)
            got.append(o)
    bpy.context.view_layer.update()
    for o in got:
        w = o.matrix_world.copy()
        o.parent = None
        for mod in [x for x in o.modifiers if x.type == 'ARMATURE']:
            o.modifiers.remove(mod)
        o.matrix_world = m @ w
    return got


def light_ball(name, at, size, color=(1, 1, 1), power=1.0, where=None):
    """一團發光的東西：照得到、鏡頭看不到。`size` 是三個方向的半徑"""
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=1, location=V(at))
    o = bpy.context.object
    o.name = name
    sx, sy, sz = size
    o.scale = (sx, sz, sy)
    o.data.materials.append(glow(name, color, power))
    o.data.polygons.foreach_set('use_smooth', np.full(len(o.data.polygons), True))
    o.visible_camera = False
    o.visible_shadow = False
    if where:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        where.objects.link(o)
    return o


def args():
    """`python 場景.py [--quick] [--size 960] [--only 名字,名字]`"""
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument('--quick', action='store_true')
    p.add_argument('--size', type=int, default=0)
    p.add_argument('--spp', type=int, default=0)
    p.add_argument('--only', default='')
    p.add_argument('--out', default='')
    return p.parse_args(sys.argv[1:])
