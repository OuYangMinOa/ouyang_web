"""Blender 這一邊：把 `kit.Part` 變成網格、照 `paint.py` 的貼圖做材質、打光、拍照（看效果用）。"""
import pathlib

import bpy
import numpy as np

import kit
from kit import LAYERS, REPEAT

SKIN = pathlib.Path(__file__).resolve().parents[2] / 'src' / 'games' / 'minigolf' / 'skin'
_mats = {}


def start(samples=64):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    pref = bpy.context.preferences.addons['cycles'].preferences
    pref.compute_device_type = 'OPTIX'
    pref.get_devices()
    for d in pref.devices:
        d.use = d.type == 'OPTIX'
    c = sc.cycles
    c.device = 'GPU'
    c.samples = samples
    c.use_light_tree = TUNE['tree']      # 很多盞燈的地圖才要：每一點先挑近的、亮的
    c.use_denoising = True
    c.denoiser = 'OPENIMAGEDENOISE'
    c.max_bounces = 5
    c.diffuse_bounces = 4
    c.glossy_bounces = 3
    c.caustics_reflective = c.caustics_refractive = False
    sc.render.use_persistent_data = True
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    return sc


def _image(name, data):
    path = SKIN / f'{name}.webp'
    if not path.exists():
        return None
    im = bpy.data.images.load(str(path), check_existing=True)
    im.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
    return im


# 每張地圖自己的：會發光的東西多亮、蓋在地上的草和沙是什麼顏色
TUNE = dict(glow=3.0, cover=(1.0, 1.0, 1.0), tree=False)


def material(layer, layer2):
    """一種材質（加上蓋在上面的第二種）"""
    key = (layer, layer2)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(f'{LAYERS[layer]}+{LAYERS[layer2]}')
    m.use_nodes = True
    nt = m.node_tree
    L = nt.links.new
    b = nt.nodes['Principled BSDF']

    def node(kind, **k):
        n = nt.nodes.new(kind)
        for a, v in k.items():
            setattr(n, a, v)
        return n

    def attr(name):
        return node('ShaderNodeAttribute', attribute_name=name)

    def tex(name, tag, scale=None):
        im = _image(f'{name}-{tag}', tag == 'n')
        if im is None:
            return None
        t = node('ShaderNodeTexImage', image=im)
        uv = attr('uv0')
        if scale is None:
            L(uv.outputs['Vector'], t.inputs['Vector'])
        else:
            pos = node('ShaderNodeNewGeometry')
            s = node('ShaderNodeVectorMath', operation='SCALE')
            s.inputs['Scale'].default_value = 1 / scale
            L(pos.outputs['Position'], s.inputs[0])
            L(s.outputs[0], t.inputs['Vector'])
        return t

    tint = attr('tint')
    name, name2 = LAYERS[layer], LAYERS[layer2]
    if name == 'glow':
        e = node('ShaderNodeEmission')
        L(tint.outputs['Color'], e.inputs['Color'])
        e.inputs['Strength'].default_value = TUNE['glow']
        L(e.outputs[0], nt.nodes['Material Output'].inputs['Surface'])
        _mats[key] = m
        return m
    c, n = tex(name, 'c'), tex(name, 'n')
    mul = node('ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY')
    mul.inputs['Factor'].default_value = 1
    if c:
        L(c.outputs['Color'], mul.inputs[6])
    else:
        mul.inputs[6].default_value = (0.8, 0.8, 0.8, 1)
    L(tint.outputs['Color'], mul.inputs[7])
    c2 = tex(name2, 'c', REPEAT[name2])
    mix = attr('mix')
    # 交界的地方照貼圖的明暗咬進去，不是一條直線
    edge = node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
    if n:
        bump = node('ShaderNodeSeparateColor')
        L(n.outputs['Color'], bump.inputs[0])
        add = node('ShaderNodeMath', operation='ADD')
        sc = node('ShaderNodeMath', operation='MULTIPLY_ADD')
        L(bump.outputs[1], sc.inputs[0])
        sc.inputs[1].default_value, sc.inputs[2].default_value = 0.9, -0.45
        L(mix.outputs['Fac'], add.inputs[0])
        L(sc.outputs[0], add.inputs[1])
        L(add.outputs[0], edge.inputs['Value'])
    else:
        L(mix.outputs['Fac'], edge.inputs['Value'])
    edge.inputs['From Min'].default_value, edge.inputs['From Max'].default_value = 0.4, 0.6
    cover = node('ShaderNodeMix', data_type='RGBA')
    L(edge.outputs[0], cover.inputs['Factor'])
    L(mul.outputs[2], cover.inputs[6])
    if c2 and name2 in ('grass', 'sand'):
        dye = node('ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY')
        dye.inputs['Factor'].default_value = 1
        dye.inputs[7].default_value = (*TUNE['cover'], 1)
        L(c2.outputs['Color'], dye.inputs[6])
        L(dye.outputs[2], cover.inputs[7])
    elif c2:
        L(c2.outputs['Color'], cover.inputs[7])
    L(cover.outputs[2], b.inputs['Base Color'])
    if n:
        sep = node('ShaderNodeSeparateColor')
        L(n.outputs['Color'], sep.inputs[0])
        com = node('ShaderNodeCombineColor')
        L(sep.outputs[0], com.inputs[0])
        L(sep.outputs[1], com.inputs[1])
        com.inputs[2].default_value = 1
        nm = node('ShaderNodeNormalMap', uv_map='UVMap')
        L(com.outputs[0], nm.inputs['Color'])
        L(nm.outputs[0], b.inputs['Normal'])
        rough = node('ShaderNodeMix', data_type='FLOAT')
        L(edge.outputs[0], rough.inputs['Factor'])
        L(sep.outputs[2], rough.inputs[2])
        rough.inputs[3].default_value = 0.7
        L(rough.outputs[0], b.inputs['Roughness'])
    if name == 'metal':
        b.inputs['Metallic'].default_value = 0.7
    _mats[key] = m
    return m


def add(part, name='part'):
    """一個 Part → 一個 Blender 物件"""
    part = kit.join(part) if not isinstance(part, kit.Part) else part
    me = bpy.data.meshes.new(name)
    k, m = len(part.p), len(part.f)
    if not m:
        return None
    me.vertices.add(k)
    me.vertices.foreach_set('co', part.p.astype(np.float32).ravel())
    me.loops.add(m * 3)
    me.loops.foreach_set('vertex_index', part.f.astype(np.int32).ravel())
    me.polygons.add(m)
    me.polygons.foreach_set('loop_start', np.arange(m, dtype=np.int32) * 3)
    uv = me.uv_layers.new(name='UVMap')
    uv.data.foreach_set('uv', part.uv[part.f.ravel()].astype(np.float32).ravel())
    me.update(calc_edges=True)
    a = me.attributes.new('uv0', 'FLOAT_VECTOR', 'POINT')
    a.data.foreach_set('vector', np.column_stack([part.uv, np.zeros(k)]).astype(np.float32).ravel())
    a = me.attributes.new('tint', 'FLOAT_COLOR', 'POINT')
    a.data.foreach_set('color', np.column_stack([part.tint, np.ones(k)]).astype(np.float32).ravel())
    a = me.attributes.new('mix', 'FLOAT', 'POINT')
    a.data.foreach_set('value', part.mix.astype(np.float32))
    pairs = part.layer.astype(int) * 100 + part.layer2
    kinds, inv = np.unique(pairs[part.f[:, 0]], return_inverse=True)
    for q in kinds:
        me.materials.append(material(q // 100, q % 100))
    me.polygons.foreach_set('material_index', inv.astype(np.int32))
    me.normals_split_custom_set_from_vertices(kit.unit(part.n).tolist())
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def sky(color=(0.55, 0.72, 1.0), low=(0.95, 0.93, 0.9), power=1.0):
    """簡單的漸層天空：上面 color、地平線 low"""
    w = bpy.data.worlds.new('sky')
    bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes['Background']
    g = nt.nodes.new('ShaderNodeTexCoord')
    s = nt.nodes.new('ShaderNodeSeparateXYZ')
    r = nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(g.outputs['Generated'], s.inputs[0])
    nt.links.new(s.outputs['Z'], r.inputs[0])
    r.color_ramp.elements[0].color = (*low, 1)
    r.color_ramp.elements[1].color = (*color, 1)
    r.color_ramp.elements[1].position = 0.55
    nt.links.new(r.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = power
    return w


def sun(toward, power=4.0, color=(1, 0.93, 0.82), angle=1.6):
    """`toward`：太陽在哪個方向"""
    from mathutils import Vector
    l = bpy.data.lights.new('sun', 'SUN')
    l.energy, l.color, l.angle = power, color, np.radians(angle)
    o = bpy.data.objects.new('sun', l)
    o.rotation_euler = Vector(toward).to_track_quat('Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(o)
    return o


def shoot(path, at, to, fov=50, size=(1280, 720), exposure=0.0):
    from mathutils import Vector
    sc = bpy.context.scene
    cam = sc.camera
    if cam is None:
        cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
        sc.collection.objects.link(cam)
        sc.camera = cam
    cam.location = at
    cam.rotation_euler = (Vector(to) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.angle = np.radians(fov)
    cam.data.clip_end = 1000
    sc.render.resolution_x, sc.render.resolution_y = size
    sc.view_settings.exposure = exposure
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 90
    sc.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
