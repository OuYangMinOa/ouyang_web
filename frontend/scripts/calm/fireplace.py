"""壁爐：山屋裡的石頭壁爐。鏡頭不動，每一盞燈各算一張，網頁再照火焰即時的亮度混在一起。

    python scripts/calm/fireplace.py --quick            先看樣子（小張、粗一點，全部的燈加起來）
    python scripts/calm/fireplace.py                    算全部，寫進 src/tools/fireplace/plates/
    python scripts/calm/fireplace.py --only low1,room   只重算這幾張

爐床正中央的地板是原點。火會出現的範圍和鏡頭要跟網頁的 `fire.ts`（BOX）、`scene.ts`（VIEW）一樣。
"""
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bpy
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

import kit
from kit import V, box, glow, group, light_ball, log, mesh, model, photo, plain, rough_block, tube

#: 開口：半寬、高、前面和後面的位置
HALF, HIGH, FRONT, BACK = 0.48, 0.70, 0.27, -0.27
#: 鏡頭：位置、z = 0 的平面上看得到多寬、畫面正中央的高度、長寬比
EYE, COVER, AIM, RATIO = (0.0, 0.62, 3.0), 2.60, 0.58, 4 / 3
#: 地板的高度、橫樑的上緣、爐前石板的前緣、窗戶的左右下上
FLOOR, MANTEL, DEEP, WINDOW = -0.13, 1.055, 0.80, (0.98, 1.62, 0.52, 1.30)

#: 火光分成幾團：位置、三個方向的半徑。跟 `scene.ts` 的 ZONES 一樣
ZONES = {
    'low1': ((-0.22, 0.20, 0.0), (0.13, 0.11, 0.11)),
    'low2': ((0.0, 0.22, 0.0), (0.12, 0.12, 0.11)),
    'low3': ((0.22, 0.20, 0.0), (0.13, 0.11, 0.11)),
    'high1': ((-0.12, 0.50, -0.02), (0.11, 0.17, 0.08)),
    'high2': ((0.12, 0.50, -0.02), (0.11, 0.17, 0.08)),
}
FIRE = (1.0, 0.36, 0.07)

rng = np.random.default_rng(7)


def heightmap(name):
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    p = next((kit.CACHE / 'tex').glob(f'{name}-height.*'))
    a = np.asarray(Image.open(p)).astype(np.float32)
    a = a[..., 0] if a.ndim == 3 else a
    lo, hi = np.percentile(a, (0.5, 99.5))
    return np.clip((a - lo) / (hi - lo), 0, 1)


def relief(name, tex, size, corner, u, v, step, depth, mat, hole=None, soft=0.0, shift=(0, 0), where=None):
    """一面照著照片高低凸出來的牆：從 `corner` 往 `u`、`v` 兩個方向（公尺的向量），凸向 u × v"""
    u, v, corner = (np.asarray(x, float) for x in (u, v, corner))
    lu, lv = np.linalg.norm(u), np.linalg.norm(v)
    nu, nv = int(lu / step), int(lv / step)
    a, b = np.meshgrid(np.linspace(0, lu, nu + 1), np.linspace(0, lv, nv + 1))
    h = heightmap(tex)
    if soft:
        h = gaussian_filter(h, soft, mode='wrap')
    n = np.cross(u / lu, v / lv)
    uv = np.stack([(a.ravel() + shift[0]) / size, (b.ravel() + shift[1]) / size], 1)
    s = h.shape[0]
    d = map_coordinates(h, [((1 - uv[:, 1]) % 1) * s, (uv[:, 0] % 1) * s], order=1, mode='wrap')
    p = corner + a.reshape(-1, 1) * u / lu + b.reshape(-1, 1) * v / lv + (d[:, None] - 0.5) * depth * n
    f = kit.grid(nu, nv)
    if hole:
        c = p[f].mean(1)
        f = f[~hole(c)]
    return mesh(name, p, f, mat, uv=uv * size, where=where)


def soot(n, c, r):
    """爐膛裡面燻黑：中間往上最黑"""
    p = n.new('SeparateXYZ', {0: n.new('NewGeometry').outputs['Position']})
    x, z = p.outputs[0], p.outputs[2]
    wide = n.math('MULTIPLY', n.math('ABSOLUTE', x), 1.7)
    cloud = n.noise(5.0, 5, 0.6, n.new('NewGeometry').outputs['Position'])
    black = n.math('ADD', n.math('SUBTRACT', 1.05, wide), n.math('MULTIPLY', n.math('SUBTRACT', cloud, 0.5), 1.1))
    black = n.math('ADD', black, n.math('MULTIPLY', n.math('SUBTRACT', z, 0.25), 0.9), clamp=True)
    black = n.math('MULTIPLY_ADD', black, 0.80, 0.10)
    return n.mix(c, (0.012, 0.010, 0.009, 1), black), n.math('MULTIPLY_ADD', r, 0.35, 0.55, clamp=True)


def room(where):
    # 石牆：開口挖掉，邊邊用大石塊收
    stone = photo('rustic_stone_wall', 1.35, coords='UV', bright=0.95, sat=0.8, tint=(1.0, 0.93, 0.86, 1), rough=(0.75, 0.2), normal=0.8)
    relief('breast', 'rustic_stone_wall', 1.35, (-0.86, FLOOR, FRONT), (1.72, 0, 0), (0, 2.3, 0), 0.0030, 0.05, stone,
           hole=lambda c: (np.abs(c[:, 0]) < 0.58) & (c[:, 1] < 0.84), shift=(0.31, 0.10), where=where)
    big = lambda n, c, r: (n.mix(c, n.mix((0.44, 0.33, 0.22, 1), (0.23, 0.195, 0.165, 1), n.noise(3.0, 4, 0.6, n.new('NewGeometry').outputs['Position'])), 0.6), r)
    block = photo('rock_surface', 0.7, bright=1.1, sat=0.7, rough=(0.7, 0.25), bump=0.010, then=big)
    y = 0.0
    for k, h in enumerate((0.165, 0.125, 0.155, 0.115, 0.14)):
        for side in (-1, 1):
            wide = (0.205, 0.145)[(k + (side > 0)) % 2] + rng.uniform(-0.01, 0.01)
            a, b = sorted((side * (HALF + 0.004), side * (HALF + wide)))
            rough_block('jamb', (a, y + 0.003, FRONT - 0.20), (b, y + h - 0.003, FRONT + 0.034 + rng.uniform(0, 0.012)), block, 0.005, 0.0032, 10 * k + (side > 0), where)
        y += h
    rough_block('lintel', (-0.70, HIGH + 0.003, FRONT - 0.22), (0.70, HIGH + 0.19, FRONT + 0.058), block, 0.005, 0.0045, 77, where, 0.016)

    # 橫樑和撐著它的兩塊木頭
    oak = photo('rough_wood', 0.62, coords='UV', bright=0.72, sat=1.0, tint=(1.0, 0.70, 0.46, 1), rough=(0.7, 0.18), normal=1.2)
    beam('mantel', (-0.96, MANTEL - 0.13, FRONT - 0.06), (0.96, MANTEL, FRONT + 0.225), oak, 0, where)
    for side in (-1, 1):
        beam('corbel', (side * 0.72 - 0.05, 0.80, FRONT - 0.05), (side * 0.72 + 0.05, MANTEL - 0.133, FRONT + 0.15), oak, 1, where)

    # 兩邊原木牆
    logs = photo('wood_plank_wall', 1.0, coords='UV', bright=1.5, sat=1.05, tint=(1.0, 0.80, 0.62, 1), rough=(0.8, 0.15), normal=1.0)
    for side in (-1, 1):
        a = 0.78 if side > 0 else -2.18
        relief('cabin', 'wood_plank_wall', 1.0, (a, FLOOR, FRONT - 0.36), (1.4, 0, 0), (0, 2.3, 0), 0.006, 0.07, logs, where=where, shift=(0.4 * side + 1, 0),
               hole=(lambda c: (c[:, 0] > WINDOW[0]) & (c[:, 0] < WINDOW[1]) & (c[:, 1] > WINDOW[2]) & (c[:, 1] < WINDOW[3])) if side > 0 else None)

    # 爐前的石板：上面是不規則的石片，前緣是一排石塊
    slab = photo('slate_floor_03', 1.15, coords='UV', bright=0.85, sat=0.6, rough=(0.62, 0.12), normal=0.9)
    relief('hearth', 'slate_floor_03', 1.15, (-1.32, -0.003, DEEP), (2.64, 0, 0), (0, 0, FRONT - 0.06 - DEEP), 0.004, 0.011, slab, where=where, shift=(0.15, 0.4))
    x = -1.34
    k = 0
    while x < 1.3:
        w = rng.uniform(0.20, 0.36)
        rough_block('edge', (x, FLOOR - 0.02, DEEP - 0.13), (x + w - 0.007, 0.004, DEEP + 0.004 + rng.uniform(0, 0.012)), block, 0.006, 0.0035, 300 + k, where)
        x, k = x + w, k + 1
    floor = photo('old_wooden_floor_02', 1.7, coords='UV', bright=0.8, rough=(0.85, 0.06), normal=0.6)
    g = 6.0
    mesh('floor', [[-g, FLOOR, -0.2], [g, FLOOR, -0.2], [g, FLOOR, 7], [-g, FLOOR, 7]], [[0, 3, 2, 1]], floor, uv=np.array([[-g, 0], [g, 0], [g, 7.2], [-g, 7.2]]), where=where)
    # 房間的其他地方：看不到，但是會把光彈回來
    dim = plain('shell', (0.34, 0.25, 0.18), 0.9)
    for q in ([[-g, FLOOR, 7], [g, FLOOR, 7], [g, 3, 7], [-g, 3, 7]], [[-3, FLOOR, -1], [-3, FLOOR, 7], [-3, 3, 7], [-3, 3, -1]], [[3, FLOOR, 7], [3, FLOOR, -1], [3, 3, -1], [3, 3, 7]], [[-g, 2.45, -1], [-g, 2.45, 7], [g, 2.45, 7], [g, 2.45, -1]]):
        mesh('shell', q, [[0, 1, 2, 3]], dim, where=where)


def beam(name, lo, hi, mat, grain, where):
    """老木樑：木紋順著 `grain` 那個方向，表面照照片的裂縫凹下去"""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    size, mid = hi - lo, (lo + hi) / 2
    cell = 0.004
    n = np.maximum(3, np.ceil(size / cell).astype(int))
    h = gaussian_filter(heightmap('rough_wood'), 2, mode='wrap')
    s = h.shape[0]
    tex = 0.62
    ps, fs, uvs, at = [], [], [], 0
    for axis in range(3):
        for side in (0, 1):
            u, v = [a for a in range(3) if a != axis]
            a, b = np.meshgrid(np.linspace(0, 1, n[u] + 1), np.linspace(0, 1, n[v] + 1))
            q = np.zeros((a.size, 3))
            q[:, u], q[:, v], q[:, axis] = a.ravel(), b.ravel(), side
            p = (q - 0.5) * size
            along = grain if axis != grain else u
            across = u if along == v else v
            t = np.stack([p[:, across] + 0.31 * axis + 0.17 * side, p[:, along] + 0.4 * side + 1.3 * axis], 1)
            r = 0.012
            inner = np.clip(p, -size / 2 + r, size / 2 - r)
            way = p - inner
            way /= np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-9)
            d = map_coordinates(h, [((1 - t[:, 1] / tex) % 1) * s, ((t[:, 0] / tex) % 1) * s], order=1, mode='wrap')
            wave = 0.004 * np.sin(p[:, along] * 9 + axis) + 0.003 * np.sin(p[:, along] * 23 + 2 * axis)
            p = inner + way * (r + (d - 0.75)[:, None] * 0.014 + wave[:, None])
            f = kit.grid(n[u], n[v])
            flip = (side == 1) != (axis == 1)
            ps.append(p), uvs.append(t), fs.append((f if flip else f[:, ::-1]) + at)
            at += len(p)
    o = mesh(name, np.concatenate(ps), np.concatenate(fs), mat, uv=np.concatenate(uvs), where=where)
    o.location = V(mid)
    return o


def firebox(where):
    back = photo('herringbone_brick', 1.25, coords='UV', bright=0.9, sat=0.8, rough=(0.8, 0.2), then=soot)
    side = photo('medieval_red_brick', 1.5, coords='UV', bright=0.75, sat=0.75, rough=(0.8, 0.2), then=soot)
    top = 1.5
    relief('back', 'herringbone_brick', 1.25, (-0.47, 0, BACK), (0.94, 0, 0), (0, top, 0), 0.0032, 0.016, back, where=where, shift=(0.1, 0.2))
    for s in (-1, 1):
        a, b = np.array([s * 0.50, 0, FRONT - 0.02]), np.array([s * 0.45, 0, BACK])
        a, b = (b, a) if s > 0 else (a, b)
        # 凸向裡面
        relief('cheek', 'medieval_red_brick', 1.5, b if s > 0 else b, (a - b) if s > 0 else (a - b), (0, top, 0), 0.0035, 0.016, side, where=where, shift=(0.2 * s, 0.05))
    black = plain('flue', (0.006, 0.005, 0.005), 0.95)
    box('flue', (-0.62, top, BACK - 0.05), (0.62, top + 0.02, FRONT), black, where=where)
    # 石牆背面、開口上方的煙道，火光不能從縫裡漏出去
    box('throat', (-0.62, HIGH + 0.02, FRONT - 0.20), (0.62, top, FRONT - 0.18), black, where=where)
    for s in (-1, 1):
        box('seal', (min(s * 0.52, s * 0.62), 0, BACK - 0.05), (max(s * 0.52, s * 0.62), top, FRONT - 0.03), black, where=where)
    box('under', (-0.62, -0.05, BACK - 0.05), (0.62, -0.004, FRONT + 0.0), photo('medieval_red_brick', 1.2, bright=0.5, sat=0.5, bump=0.006), where=where)


def grate(where):
    """鑄鐵柴架：前面翹起來擋木柴。最前面的六根另外一組，網頁要知道哪些東西擋在火的前面"""
    iron = kit.Nodes('iron')
    p = iron.place('Object')
    k = iron.noise(60, 4, 0.6, p)
    rust = iron.noise(14, 5, 0.65, p)
    col = iron.mix((0.022, 0.020, 0.019, 1), (0.085, 0.040, 0.022, 1), iron.ramp(rust, [(0.5, 0.0), (0.72, 0.75)]))
    mat = iron.surface(Base_Color=col, Metallic=0.35, Roughness=iron.math('MULTIPLY_ADD', k, 0.3, 0.42), Normal=iron.new('Bump', {'Strength': 0.5, 'Distance': 0.0015, 'Height': k}).outputs[0])
    xs = np.linspace(-0.30, 0.30, 6)
    for x in xs:
        z = np.concatenate([np.linspace(-0.19, 0.155, 24), 0.155 + 0.045 * np.sin(np.linspace(0.1, 1, 10) * math.pi / 2), np.full(10, 0.2)])
        y = np.concatenate([np.full(24, 0.098), 0.098 + 0.045 * (1 - np.cos(np.linspace(0.1, 1, 10) * math.pi / 2)), np.linspace(0.15, 0.205, 10)])
        r = np.full(len(z), 0.0085)
        r[-3:] = (0.0105, 0.0115, 0.008)
        # 前面翹起來的一截另外一塊：它擋在火的前面，要進遮罩
        path = np.stack([np.full(len(z), x), y, z], 1)
        for name, a, b in (('bar', 0, 24), ('post', 23, len(z))):
            v, f = tube(path[a:b], r[a:b], 14)
            mesh(name, v, f, mat, where=where)
    for z in (-0.13, 0.12):
        v, f = tube(np.stack([np.linspace(-0.345, 0.345, 12), np.full(12, 0.083), np.full(12, z)], 1), 0.0095, 14)
        mesh('cross', v, f, mat, where=where)
        for x in (-0.325, 0.325):
            v, f = tube([[x, 0.083, z], [x * 1.02, 0.05, z * 1.06], [x * 1.05, 0.004, z * 1.12]], [0.0095, 0.010, 0.013], 14)
            mesh('leg', v, f, mat, where=where)


def coals(where):
    """灰堆和一塊一塊的炭。炭分成三組輪流亮，`heat` 的值決定現在亮哪一組"""
    nx, nz = 260, 150
    x, z = np.meshgrid(np.linspace(-0.46, 0.46, nx + 1), np.linspace(-0.26, 0.255, nz + 1))
    n1 = gaussian_filter(rng.standard_normal(x.shape), 14)
    n2 = gaussian_filter(rng.standard_normal(x.shape), 4)
    n3 = gaussian_filter(rng.standard_normal(x.shape), 1.2)
    mound = np.exp(-((x / 0.30) ** 2 + (z / 0.155) ** 2) ** 1.3)
    y = 0.004 + 0.034 * mound + (0.006 * n1 / n1.std() + 0.0022 * n2 / n2.std() + 0.0009 * n3 / n3.std()) * (0.25 + mound)
    y = np.maximum(y, 0.0015)
    ash = kit.Nodes('ash')
    p = ash.place('Object')
    c = ash.ramp(ash.noise(38, 6, 0.65, p), [(0.30, 0.03), (0.50, 0.12), (0.72, 0.30)])
    c = ash.mix(c, (0.17, 0.16, 0.155, 1), 0.35)
    ashes = ash.surface(Base_Color=c, Roughness=0.95, Normal=ash.new('Bump', {'Strength': 0.7, 'Distance': 0.002, 'Height': ash.noise(160, 4, 0.7, p)}).outputs[0])
    mesh('ash', np.stack([x, y, z], -1).reshape(-1, 3), kit.grid(nx, nz)[:, ::-1], ashes, where=where)

    m = kit.Nodes('coal')
    p = m.place('Object')
    pick = m.new('ObjectInfo').outputs['Random']
    wp = m.new('NewGeometry').outputs['Position']
    up = m.new('SeparateXYZ', {0: m.new('NewGeometry').outputs['Normal']}).outputs[2]
    crack = m.new('TexVoronoi', {'Scale': 90, 'Vector': p}, feature='DISTANCE_TO_EDGE').outputs[0]
    grain = m.noise(70, 5, 0.65, p)
    # 上面蓋一層灰
    dust = m.math('MULTIPLY', m.math('MULTIPLY_ADD', up, 0.9, 0.05, clamp=True), m.ramp(m.noise(30, 5, 0.7, p), [(0.42, 0.0), (0.62, 1.0)]), clamp=True)
    col = m.mix(m.mix((0.010, 0.009, 0.009, 1), (0.035, 0.030, 0.028, 1), grain), (0.42, 0.40, 0.38, 1), m.math('MULTIPLY', dust, 0.8))
    b = m.new('BsdfPrincipled', {'Base Color': col, 'Roughness': 0.75, 'Normal': m.new('Bump', {'Strength': 0.8, 'Distance': 0.002, 'Height': m.math('ADD', grain, m.math('MINIMUM', m.math('MULTIPLY', crack, 6), 1))}).outputs[0]})
    # 夾在中間、裂縫裡的地方最燙
    deep = m.new('AmbientOcclusion', {'Distance': 0.035}, samples=8, only_local=False).outputs[1]
    hot = m.math('SUBTRACT', 1.0, deep)
    hot = m.math('ADD', m.math('MULTIPLY', hot, 1.25), m.math('MULTIPLY', m.math('SUBTRACT', grain, 0.45), 1.6))
    hot = m.math('ADD', hot, m.math('MULTIPLY', m.math('SUBTRACT', 0.05, crack), 6.0, clamp=True))
    hot = m.math('SUBTRACT', hot, m.math('MULTIPLY', dust, 0.75), clamp=True)
    hot = m.math('POWER', hot, 1.8)
    r = m.new('VectorMath', {0: wp}, operation='LENGTH').outputs['Value']
    hot = m.math('MULTIPLY', hot, m.math('SUBTRACT', 1.35, m.math('MULTIPLY', r, 3.2), clamp=True))
    which = m.new('Value')
    which.name = 'heat'
    which.outputs[0].default_value = -1
    mine = m.math('COMPARE', m.math('FLOOR', m.math('MULTIPLY', pick, 2.9999)), which.outputs[0], 0.4)
    e = m.new('Emission', {'Color': (1, 1, 1, 1), 'Strength': m.math('MULTIPLY', m.math('MULTIPLY', hot, mine), 6.0)})
    add = m.new('AddShader')
    m.t.links.new(b.outputs[0], add.inputs[0]), m.t.links.new(e.outputs[0], add.inputs[1])
    m.t.links.new(add.outputs[0], m.out.inputs[0])

    bases = []
    for k in range(9):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=1)
        o = bpy.context.object
        me = o.data
        q = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', q)
        q = q.reshape(-1, 3)
        # 一刀一刀切出平面，才像碎掉的木炭
        cuts = rng.standard_normal((11, 3))
        cuts /= np.linalg.norm(cuts, axis=1, keepdims=True)
        at = rng.uniform(0.45, 0.85, 11)
        s = np.min(np.where(q @ cuts.T > 1e-3, at / np.maximum(q @ cuts.T, 1e-3), 9), axis=1)
        q *= np.minimum(s, 1)[:, None]
        q *= 1 + 0.05 * np.sin(q @ rng.uniform(-9, 9, (3, 1))) + 0.02 * np.sin(q @ rng.uniform(-25, 25, (3, 1)))
        me.vertices.foreach_set('co', q.ravel())
        me.polygons.foreach_set('use_smooth', np.full(len(me.polygons), True))
        me.materials.append(m.mat)
        bases.append(me)
        bpy.data.objects.remove(o)
    from mathutils import Euler
    ground = lambda px, pz: float(map_coordinates(y, [[(pz + 0.26) / 0.515 * nz], [(px + 0.46) / 0.92 * nx]], order=1)[0])
    placed = []
    # 先鋪滿小的，再疊大塊的
    for i in range(1500):
        big = i > 1150
        px, pz = rng.normal(0, 0.17), rng.normal(0.005, 0.085)
        if (px / 0.42) ** 2 + (pz / 0.205) ** 2 > 1:
            continue
        size = rng.uniform(0.016, 0.031) if big else rng.uniform(0.008, 0.018)
        # 疊在已經放好的上面
        base = ground(px, pz)
        for qx, qz, qy, qs in placed:
            d = math.hypot(px - qx, pz - qz)
            if d < (size + qs) * 0.72:
                base = max(base, qy + 0.5 * math.sqrt(max((size + qs) ** 2 * 0.6 - d * d, 0)))
        if base > (0.078 if big else 0.062):
            continue
        o = bpy.data.objects.new('coal', bases[rng.integers(len(bases))])
        o.location = V((px, base + size * 0.25, pz))
        o.rotation_euler = Euler(rng.uniform(0, 6.3, 3))
        o.scale = (size * rng.uniform(0.8, 1.35), size * rng.uniform(0.7, 1.0), size * rng.uniform(0.6, 0.9))
        where.objects.link(o)
        placed.append((px, pz, base + size * 0.25, size))
    log('coals', len(placed))
    return which.outputs[0]


def things(where):
    """壁爐架上和旁邊的擺設"""
    top = MANTEL - 0.002
    model('mantel_clock_01', (0.02, top, FRONT + 0.10), 1.05, 0, where=where)
    for x, k in CANDLES:
        candle(x, k, where)
    model('antique_ceramic_vase_01', (0.80, top, FRONT + 0.09), 0.62, 40, where=where)
    books = [f'book_encyclopedia_set_01_book{k:02d}' for k in range(3, 9)]
    model('book_encyclopedia_set_01', (0.40, top, FRONT + 0.15), 0.72, 0, only=books, where=where)
    model('fancy_picture_frame_01', (0.02, 1.52, FRONT + 0.045), 0.9, 0, where=where)
    tools(where)
    pile(where)


#: 橫樑上的蠟燭：位置、多高（公尺，不含燭火）
CANDLES = [(-0.72, 0.115), (-0.60, 0.075), (-0.50, 0.135)]


def candle(x, tall, where):
    """粗蠟燭：上緣燒凹、流了幾道蠟，放在小銅盤上"""
    r = 0.028
    brass = plain('dish', (0.36, 0.23, 0.09), 0.35, 1.0)
    v, f = kit.lathe([(0, 0), (0.040, 0), (0.044, 0.004), (0.046, 0.009), (0.043, 0.009), (0.040, 0.005), (0, 0.005)], 64)
    o = mesh('dish', v, f, brass, where=where)
    at = (x, MANTEL - 0.001, FRONT + 0.115)
    o.location = V(at)
    wax = kit.Nodes('wax')
    mat = wax.surface(Base_Color=(0.80, 0.70, 0.55, 1), Roughness=0.42, Subsurface_Weight=0.6, Subsurface_Radius=(0.02, 0.011, 0.006), Subsurface_Scale=0.6)
    y = np.concatenate([np.linspace(0.005, tall, 40), [tall + 0.0015, tall + 0.001, tall - 0.002, tall - 0.005, tall - 0.006]])
    rr = np.concatenate([np.full(40, r), [r - 0.001, r - 0.003, r - 0.007, r - 0.014, 0.0]])
    v, f = kit.lathe(np.stack([rr, y], 1), 96)
    t = np.arctan2(v[:, 2], v[:, 0])
    drip = sum(np.exp(-((t - a + np.pi) % math.tau - np.pi) ** 2 / 0.012) * np.clip((v[:, 1] - (tall - l)) / 0.012, 0, 1) for a, l in zip(rng.uniform(0, 6.28, 5), rng.uniform(0.02, 0.09, 5)))
    k = 1 + 0.10 * drip * (np.hypot(v[:, 0], v[:, 2]) > r * 0.9) + 0.012 * np.sin(3 * t + v[:, 1] * 60)
    v[:, 0] *= k
    v[:, 2] *= k
    o = mesh('candle', v, f, mat, where=where)
    o.location = V(at)
    v, f = tube([[0, tall - 0.007, 0], [0.0005, tall + 0.004, 0], [0.002, tall + 0.011, 0.001]], [0.0011, 0.0010, 0.0008], 10)
    o = mesh('wick', v, f, plain('wick', (0.02, 0.015, 0.012), 0.9), where=where)
    o.location = V(at)


def firewood(name, where):
    """一根木柴（`logs.py` 的模型，格子密一點、凹凸用原圖）"""
    import logs
    k = next(x for x in logs.KINDS if x['name'] == name)
    big = kit.CACHE / 'logs'
    if not (big / f'{name}-height.png').exists():
        logs.main()
    h = np.load(big / f'{name}-height.npy')
    p, f, uv, kind = logs.body(k, h, 150, 120, rings=6)
    mats = []
    for cap in (0, 1):
        n = kit.Nodes(f'{name}-{cap}')
        t = n.new('UVMap').outputs[0]
        flip = n.map(t, scale=(1, -1, 1), at=(0, 1, 0))
        c = n.image(big / f"{name}-{'end' if cap else 'color'}.png", flip, True)
        c = n.new('HueSaturation', {'Saturation': 0.9, 'Value': 0.85, 'Color': c}).outputs[0]
        extra = {}
        if not cap:
            extra['Normal'] = n.new('Bump', {'Strength': 1.0, 'Distance': 0.016, 'Height': n.image(big / f'{name}-height.png', flip)}).outputs[0]
        mats.append(n.surface(Base_Color=c, Roughness=0.82, **extra))
    f = np.asarray(f)
    me = mesh(name, p, f, mats[0], uv=uv, where=where)
    me.data.materials.append(mats[1])
    me.data.polygons.foreach_set('material_index', (kind[f[:, 1]] > 0.5).astype(np.int32))
    return me


def pile(where):
    """旁邊的一疊木柴，斷面朝著我們，放在鐵架上"""
    from mathutils import Matrix
    iron = plain('rack', (0.020, 0.018, 0.018), 0.45, 0.6)
    x0, x1, z0, z1 = 0.80, 1.16, 0.35, 0.68
    for z in (z0, z1):
        path = [[x0 - 0.012, 0.34, z], [x0, 0.05, z], [x0 + 0.03, 0.028, z], [x1 - 0.03, 0.028, z], [x1, 0.05, z], [x1 + 0.012, 0.34, z]]
        v, f = tube(path, 0.007, 14)
        mesh('rack', v, f, iron, where=where)
        for x in (x0 + 0.03, x1 - 0.03):
            v, f = tube([[x, 0.03, z], [x, 0.0, z]], 0.007, 12)
            mesh('foot', v, f, iron, where=where)
    for x, y in ((x0 - 0.012, 0.34), (x1 + 0.012, 0.34), (x0 + 0.05, 0.028), (x1 - 0.05, 0.028)):
        v, f = tube([[x, y, z0], [x, y, z1]], 0.0055, 12)
        mesh('rail', v, f, iron, where=where)
    kinds = {n: firewood(n, where) for n in ('round', 'half', 'wedge', 'branch')}
    # 一根一根往下掉，掉到碰到別根為止
    size = {'round': 0.053, 'half': 0.050, 'wedge': 0.047, 'branch': 0.038}
    order = ['round', 'half', 'wedge', 'half', 'round', 'wedge', 'round', 'half', 'wedge', 'round', 'branch', 'half', 'round', 'wedge', 'branch', 'half', 'branch']
    down = []
    for i, n in enumerate(order):
        r = size[n]
        best = None
        for x in np.linspace(x0 + r + 0.004, x1 - r - 0.004, 60):
            y = 0.036 + r
            for qx, qy, qr in down:
                d = abs(x - qx)
                if d < r + qr:
                    y = max(y, qy + math.sqrt((r + qr) ** 2 - d * d))
            score = y + 0.02 * rng.random()
            if best is None or score < best[0]:
                best = (score, x, y)
        _, x, y = best
        if y > 0.40:
            continue
        down.append((x, y, r * 0.97))
        o = kinds[n].copy()
        where.objects.link(o)
        # 長邊原本在 x，轉成朝著鏡頭
        spin = Matrix.Rotation(rng.uniform(0, math.tau), 4, 'X')
        turn = Matrix.Rotation(-math.pi / 2 + rng.uniform(-0.05, 0.05), 4, 'Z')
        o.matrix_world = Matrix.Translation(V((x, y, 0.515 + rng.uniform(-0.03, 0.03)))) @ turn @ spin
    for o in kinds.values():
        bpy.data.objects.remove(o)


def tools(where):
    """左邊的一組鐵器：火鉗、掃把、鏟子掛在架子上"""
    iron = plain('black iron', (0.018, 0.017, 0.017), 0.42, 0.7)
    brass = plain('old brass', (0.42, 0.27, 0.10), 0.34, 1.0)
    cx, cz = -0.86, 0.50
    v, f = kit.lathe([(0.0, 0.0), (0.085, 0.0), (0.088, 0.008), (0.07, 0.016), (0.03, 0.024), (0.012, 0.035), (0.0095, 0.05), (0.0095, 0.60), (0.013, 0.61), (0.0, 0.612)], 48)
    o = mesh('stand', v, f, iron, where=where)
    o.location = V((cx, 0, cz))
    v, f = kit.lathe([(0.0, 0.0), (0.012, 0.002), (0.022, 0.016), (0.024, 0.026), (0.017, 0.042), (0.0, 0.05)], 40)
    o = mesh('knob', v, f, brass, where=where)
    o.location = V((cx, 0.605, cz))
    ring = np.linspace(0, math.tau, 40)
    v, f = tube(np.stack([cx + 0.062 * np.cos(ring), np.full(40, 0.545), cz + 0.062 * np.sin(ring)], 1), 0.005, 10, cap=False)
    mesh('ring', v, f, iron, where=where)
    for a, kind in ((0.5, 'poker'), (2.2, 'shovel'), (3.7, 'brush')):
        x, z = cx + 0.066 * math.cos(a), cz + 0.066 * math.sin(a)
        lean = 0.012
        path = np.array([[x, 0.585, z], [x + lean * math.cos(a), 0.30, z + lean * math.sin(a)], [x + 2 * lean * math.cos(a), 0.11, z + 2 * lean * math.sin(a)]])
        v, f = tube(path, 0.0055, 12)
        mesh(kind, v, f, iron, where=where)
        v, f = kit.lathe([(0, 0), (0.007, 0.002), (0.011, 0.02), (0.0075, 0.05), (0.011, 0.075), (0.008, 0.09), (0, 0.094)], 28)
        o = mesh('grip', v, f, brass, where=where)
        o.location = V((x, 0.582, z))
        e = path[-1]
        if kind == 'poker':
            v, f = tube([e, e - (0, 0.03, 0), e - (-0.006, 0.055, 0)], [0.0055, 0.005, 0.0012], 12)
            mesh('tip', v, f, iron, where=where)
            v, f = tube([e, e + (0.018, -0.008, 0.0), e + (0.026, 0.010, 0)], [0.005, 0.0045, 0.0015], 12)
            mesh('hook', v, f, iron, where=where)
        elif kind == 'shovel':
            nx, ny = 24, 28
            a_, b_ = np.meshgrid(np.linspace(-1, 1, nx + 1), np.linspace(0, 1, ny + 1))
            q = np.stack([e[0] + a_ * 0.045 * (0.75 + 0.25 * np.minimum(1, b_ * 3)), e[1] - b_ * 0.10, e[2] + 0.018 * a_ ** 2 - 0.006], -1).reshape(-1, 3)
            o = mesh('blade', q, kit.grid(nx, ny), iron, where=where)
            s = o.modifiers.new('thick', 'SOLIDIFY')
            s.thickness = 0.002
        else:
            hair = plain('bristle', (0.12, 0.075, 0.04), 0.8)
            for _ in range(260):
                r, t = 0.018 * math.sqrt(rng.random()), rng.random() * math.tau
                q = np.array([r * math.cos(t), 0, r * math.sin(t)])
                v, f = tube([e + q * 0.6, e + q - (0, 0.045, 0), e + q * 1.7 - (0, 0.095, 0)], 0.0009, 4, cap=False)
                mesh('hair', v, f, hair, where=where)


def window(where):
    """右邊的窗：外面下過雪的晚上"""
    frame = photo('rough_wood', 0.5, bright=0.7, tint=(0.95, 0.72, 0.5, 1), rough=(0.7, 0.2), bump=0.004)
    x0, x1, y0, y1 = WINDOW
    z = FRONT - 0.40
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    for lo, hi in (((x0 - 0.06, y0 - 0.05, z - 0.03), (x0 + 0.02, y1 + 0.05, z + 0.085)), ((x1 - 0.02, y0 - 0.05, z - 0.03), (x1 + 0.06, y1 + 0.05, z + 0.085)),
                   ((x0 - 0.10, y0 - 0.055, z - 0.03), (x1 + 0.10, y0 + 0.012, z + 0.14)), ((x0 - 0.06, y1 - 0.02, z - 0.03), (x1 + 0.06, y1 + 0.06, z + 0.085)),
                   ((x0, my - 0.013, z - 0.012), (x1, my + 0.013, z + 0.028)), ((mx - 0.013, y0, z - 0.012), (mx + 0.013, y1, z + 0.028))):
        box('frame', lo, hi, frame, 0.004, where=where)
    snow = plain('snow', (0.8, 0.85, 0.95), 0.9)
    for a, b in ((x0 + 0.02, mx - 0.013), (mx + 0.013, x1 - 0.02)):
        for y in (y0 + 0.012, my + 0.013):
            rough_block('drift', (a, y - 0.012, z - 0.03), (b, y + 0.028, z - 0.004), snow, 0.006, 0.007, int(a * 100 + y * 10), where, 0.012)


def night():
    """窗外：深藍的天，下面是雪地和遠遠的樹影"""
    n = kit.Nodes('night')
    p = n.new('NewGeometry').outputs['Position']
    xyz = n.new('SeparateXYZ', {0: p})
    y = xyz.outputs[2]
    tree = n.math('ADD', n.math('MULTIPLY', n.noise(9.0, 6, 0.7, n.map(p, scale=(1, 1, 0.35))), 0.42), 0.62)
    dark = n.math('MULTIPLY', n.math('SUBTRACT', tree, y), 40.0, clamp=True)
    snow = n.math('MULTIPLY', n.math('SUBTRACT', 0.62, y), 25.0, clamp=True)
    c = n.mix((0.040, 0.085, 0.20, 1), (0.014, 0.026, 0.058, 1), dark)
    c = n.mix(c, (0.085, 0.14, 0.27, 1), snow)
    e = n.new('Emission', {'Color': c, 'Strength': 1.0})
    n.t.links.new(e.outputs[0], n.out.inputs[0])
    return n.mat


def build():
    kit.start()
    still = group('still')
    room(still), firebox(still), grate(still), things(still), window(still)
    heat = coals(still)
    log('built')
    lights = {}
    for k, (at, size) in ZONES.items():
        lights[k] = [light_ball(k, at, size, FIRE, 12.0)]
    link = bpy.context.scene.collection.objects.link

    def area(name, at, aim, size, watts, color):
        from mathutils import Vector
        d = bpy.data.lights.new(name, 'AREA')
        d.shape, d.size, d.energy, d.color = 'DISK', size, watts, color
        o = bpy.data.objects.new(name, d)
        o.location = V(at)
        o.rotation_euler = (Vector(V(aim)) - Vector(V(at))).to_track_quat('-Z', 'Y').to_euler()
        link(o)
        return o

    # 窗外的雪光
    x0, x1, y0, y1 = WINDOW
    z = FRONT - 0.80
    sky = mesh('sky', [[x0 - 0.5, y0 - 0.4, z], [x1 + 0.5, y0 - 0.4, z], [x1 + 0.5, y1 + 0.4, z], [x0 - 0.5, y1 + 0.4, z]], [[0, 1, 2, 3]], night())
    lights['moon'] = [sky, area('moon', ((x0 + x1) / 2, 1.0, FRONT - 0.5), (0.4, 0.2, 2.6), 0.55, 7.0, (0.30, 0.50, 1.0))]
    # 屋裡的一盞燈（畫面外左前方），斜斜地照，石頭的凹凸才看得出來
    lights['lamp'] = [area('lamp', (-1.75, 1.75, 1.75), (0.1, 0.45, 0.3), 0.32, 26.0, (1.0, 0.62, 0.33)), area('fill', (0.9, 2.0, 4.2), (0, 0.5, 0), 1.6, 7.0, (1.0, 0.70, 0.45))]
    lights['candle'] = [light_ball(f'candle{i}', (x, MANTEL + t + 0.026, FRONT + 0.115), (0.0055, 0.014, 0.0055), (1.0, 0.50, 0.16), 900.0) for i, (x, t) in enumerate(CANDLES)]
    return lights, heat


#: 在火的後面（或同一層）的東西；其他的都擋在前面
BEHIND = ('back', 'cheek', 'flue', 'throat', 'under', 'ash', 'coal', 'bar', 'cross', 'leg', 'seal', 'sky')
#: 炭火那張圖只留爐床這一塊：左右、下上（z = 0 那個平面上的公尺）
BED = (-0.52, 0.52, -0.06, 0.20)


def pack(src, web):
    """一盞燈一張的 EXR → 網頁用的 WebP。

    火光照出來的顏色都差不多，所以每盞火光只存亮度、三盞塞一張圖，顏色另外存一張半尺寸的（tint）。
    """
    import json
    x = {p.stem: kit.load(p) for p in src.glob('*.exr') if p.stem != 'quick'}
    h, w = x['low1'].shape[:2]
    warm = {k: x[k] / np.array(FIRE) for k in ZONES}
    warm['candle'] = x['candle'] / np.array((1.0, 0.50, 0.16))
    level = {k: v.max(-1) for k, v in warm.items()}
    # 每一點自己的顏色：把每盞燈照出來的顏色照亮度平均
    total = sum(np.minimum(v / np.maximum(np.percentile(level[k], 99), 1e-6), 1.5) for k, v in warm.items())
    lamp = x['lamp'] / np.array((1.0, 0.63, 0.35))
    total = total + 0.5 * lamp / np.percentile(lamp.max(-1), 99)
    tint = total / np.maximum(total.max(-1, keepdims=True), 1e-5)
    # 只存亮度會跟原本差一點，照顏色分開算回來最接近的亮度
    fit = lambda v: (v * tint).sum(-1) / np.maximum((tint * tint).sum(-1), 1e-6)
    level = {k: gaussian_filter(np.maximum(fit(v), 0), 0) for k, v in warm.items()}
    top = lambda a, q=99.8: float(np.percentile(a, q))
    scale = {'low': max(top(level[k]) for k in ('low1', 'low2', 'low3')), 'high': max(top(level[k]) for k in ('high1', 'high2')), 'candle': top(level['candle'], 99.6), 'lamp': top(x['lamp']), 'moon': top(x['moon'], 99.9)}
    fire = np.stack([level[k] / scale['low'] for k in ('low1', 'low2', 'low3')], -1)
    glow_ = np.stack([level['high1'] / scale['high'], level['high2'] / scale['high'], level['candle'] / scale['candle']], -1)
    left, bottom = -COVER / 2, AIM - COVER / RATIO / 2
    cut = lambda q: (slice(int(h * (1 - (q[3] - bottom) / (COVER / RATIO))), int(h * (1 - (q[2] - bottom) / (COVER / RATIO)))), slice(int(w * (q[0] - left) / COVER), int(w * (q[1] - left) / COVER)))
    bed = np.stack([x[f'coal{i}'].max(-1) for i in range(3)], -1)[cut(BED)]
    scale['coal'] = top(bed, 99.7)
    for tag, k in (('', 1.0), ('-s', 0.5)):
        W, H = round(w * k), round(h * k)
        size = lambda a, q=1.0: kit.shrink(a.astype(np.float32), round(W * q), round(H * q))
        out = lambda n, a, q, **o: kit.webp(web / f'{n}{tag}.webp', a, q, **o)
        out('fire', size(fire), 82), out('glow', size(glow_), 82), out('lamp', size(x['lamp'] / scale['lamp']), 82)
        out('moon', size(x['moon'] / scale['moon'], 0.6), 82), out('tint', size(tint, 0.5), 84)
        out('mask', size(x['mask'][..., 0]), 100, lossless=True, encode=False)
        out('coals', kit.shrink(bed / scale['coal'], round(bed.shape[1] * k), round(bed.shape[0] * k)), 86)
    (web / 'plates.json').write_text(json.dumps({k: round(v, 5) for k, v in scale.items()}) + '\n', encoding='utf-8')
    print(scale)


def main():
    a = kit.args()
    w = a.size or (960 if a.quick else 2560)
    size = (w, round(w / RATIO))
    spp = a.spp or (96 if a.quick else 1024)
    out = pathlib.Path(a.out or kit.CACHE / 'fireplace')
    lights, heat = build()
    kit.camera(EYE, COVER, None, size, AIM)
    every = {o: k for k, v in lights.items() for o in v}
    if a.quick and not a.only:
        # 全部的燈一次算完，只看樣子
        heat.default_value = 1
        for o in lights['lamp']:
            o.data.energy *= 0.25
        x = kit.render(out / 'quick.exr', spp)
        return kit.save_jpg(out / 'quick.jpg', kit.film(x * 0.8))
    names = [n for n in (a.only.split(',') if a.only else [*lights, 'coal0', 'coal1', 'coal2', 'mask'])]
    for n in names:
        if n == 'mask':
            continue
        for o, k in every.items():
            o.hide_render = k != n
        heat.default_value = int(n[4:]) if n.startswith('coal') else -1
        x = kit.render(out / f'{n}.exr', spp)
        kit.save_jpg(out / f'{n}.jpg', kit.film(x))
    # 最後才算：會把材質換掉
    if 'mask' in names:
        for o in every:
            o.hide_render = True
        kit.mask(out / 'mask.exr', lambda o: not o.name.startswith(BEHIND))
    if (out / 'mask.exr').exists():
        pack(out, kit.TOOLS / 'fireplace/plates')


if __name__ == '__main__':
    main()
