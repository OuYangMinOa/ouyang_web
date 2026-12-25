"""用 Blender 種一平方公尺的短草再從正上方拍，做成可以拼接的草皮（`paint.py` 的 turf 拿去上色）。

球道的草是剪得很短的人工草：每一根葉子短、寬、彎，方向大致一致但有一撮一撮的旋。
  python turf.py
"""
import pathlib

import bpy
import numpy as np

CACHE = pathlib.Path(__file__).resolve().parents[2] / 'node_modules' / '.cache' / 'golf'
SIZE = 1024
BLADES = 26000


def blades(rng):
    """每一根是三節的窄片：根部寬、尖端細、往旁邊倒"""
    at = rng.random((BLADES, 2))
    u, v = at.T * 2 * np.pi
    swirl = 0.9 * np.sin(u + 1.3) + 0.8 * np.sin(2 * v + 0.4) + 0.5 * np.sin(3 * u + 2 * v)
    way = swirl + rng.normal(0, 0.75, BLADES)
    long = rng.uniform(0.022, 0.042, BLADES)
    lean = rng.uniform(0.35, 0.95, BLADES)
    wide = rng.uniform(0.0030, 0.0052, BLADES)
    d = np.stack([np.cos(way), np.sin(way)], -1)
    side = np.stack([-d[:, 1], d[:, 0]], -1)
    rows = []
    for k, (go, up, w) in enumerate(((0, 0, 1), (0.45, 0.62, 0.8), (1, 1, 0.12))):
        mid = at + d * (long * lean * go)[:, None]
        z = long * np.sqrt(np.maximum(1 - (lean * go) ** 2, 0.05)) * up
        for s in (-1, 1):
            rows.append(np.column_stack([mid + side * (wide * w * s)[:, None], z]))
    p = np.stack(rows, 1)
    f = np.array([[0, 1, 3, 2], [2, 3, 5, 4]])
    return p, f, rng.random(BLADES)


def main():
    rng = np.random.default_rng(5)
    p, f, tone = blades(rng)
    # 往八個方向各複製一份，邊緣才接得起來；離畫面太遠的不要
    all_p, all_t = [], []
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            q = p + np.array([i, j, 0])
            keep = ((q[:, :, :2] > -0.06) & (q[:, :, :2] < 1.06)).all(-1).any(-1)
            all_p.append(q[keep])
            all_t.append(tone[keep])
    p, tone = np.concatenate(all_p), np.concatenate(all_t)
    n = len(p)
    faces = (f[None] + np.arange(n)[:, None, None] * 6).reshape(-1, 4)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    me = bpy.data.meshes.new('grass')
    me.from_pydata(p.reshape(-1, 3).tolist(), [], faces.tolist())
    me.shade_smooth()
    a = me.attributes.new('tone', 'FLOAT', 'POINT')
    a.data.foreach_set('value', np.repeat(tone, 6).astype(np.float32))
    ob = bpy.data.objects.new('grass', me)
    sc.collection.objects.link(ob)
    bpy.ops.mesh.primitive_plane_add(size=1.4, location=(0.5, 0.5, 0))
    ground = bpy.context.object

    def material(name, dark):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        b = nt.nodes['Principled BSDF']
        b.inputs['Roughness'].default_value = 0.55
        if dark:
            b.inputs['Base Color'].default_value = (0.1, 0.1, 0.1, 1)
        else:
            t = nt.nodes.new('ShaderNodeAttribute')
            t.attribute_name = 'tone'
            r = nt.nodes.new('ShaderNodeMapRange')
            r.inputs['To Min'].default_value, r.inputs['To Max'].default_value = 0.38, 0.75
            nt.links.new(t.outputs['Fac'], r.inputs['Value'])
            nt.links.new(r.outputs['Result'], b.inputs['Base Color'])
        return m

    me.materials.append(material('blade', False))
    ground.data.materials.append(material('soil', True))

    w = bpy.data.worlds.new('sky')
    sc.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
    w.node_tree.nodes['Background'].inputs[1].default_value = 1.0

    cam = bpy.data.cameras.new('cam')
    cam.type = 'ORTHO'
    cam.ortho_scale = 1.0
    co = bpy.data.objects.new('cam', cam)
    co.location = (0.5, 0.5, 1)
    sc.collection.objects.link(co)
    sc.camera = co
    sc.render.engine = 'CYCLES'
    pref = bpy.context.preferences.addons['cycles'].preferences
    pref.compute_device_type = 'OPTIX'
    pref.get_devices()
    for d in pref.devices:
        d.use = d.type == 'OPTIX'
    sc.cycles.device = 'GPU'
    sc.cycles.samples = 96
    sc.cycles.use_denoising = False
    sc.render.resolution_x = sc.render.resolution_y = SIZE
    sc.view_settings.view_transform = 'Standard'
    sc.render.image_settings.file_format = 'OPEN_EXR'
    sc.render.image_settings.color_depth = '32'

    def shoot(name):
        path = CACHE / f'{name}.exr'
        sc.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(str(path))
        im.colorspace_settings.name = 'Non-Color'
        a = np.empty(SIZE * SIZE * 4, np.float32)
        im.pixels.foreach_get(a)
        path.unlink()
        return a.reshape(SIZE, SIZE, 4)[::-1, :, 1]

    shade = shoot('turf-shade')
    # 第二張：每個地方有多高，用發光的材質拍出來
    m = bpy.data.materials.new('height')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    g, x, e, o = (nt.nodes.new(k) for k in ('ShaderNodeNewGeometry', 'ShaderNodeSeparateXYZ', 'ShaderNodeEmission', 'ShaderNodeOutputMaterial'))
    nt.links.new(g.outputs['Position'], x.inputs[0])
    nt.links.new(x.outputs['Z'], e.inputs['Strength'])
    nt.links.new(e.outputs[0], o.inputs[0])
    sc.view_layers[0].material_override = m
    sc.cycles.samples = 24
    height = np.clip(shoot('turf-height') / 0.04, 0, 1)
    np.savez_compressed(CACHE / 'turf.npz', shade=shade.astype(np.float32), height=height.astype(np.float32))
    print('草皮', n, '根', float(shade.mean()), float(height.mean()))


main()
