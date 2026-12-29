"""用 Cycles 把光算好：大面積的存成光照貼圖，小東西存在頂點上，另外沿著球道量一排「這裡有多亮」給會動的東西用。

光分成兩份：環境（天空、燈、反彈）和太陽（照不照得到）。分開存，遊戲裡的球和機關才能擋住太陽、投出影子。
"""
import ctypes
import os
import pathlib

import bpy
import numpy as np

import kit
import stage
from kit import V
from world import RANGE, log, pick


def denoise(rgb):
    """Blender 自己帶的降噪（Open Image Denoise），直接呼叫它的函式庫"""
    folder = next(p for p in pathlib.Path(bpy.__file__).parents if (p / 'OpenImageDenoise.dll').exists())
    try:
        os.add_dll_directory(str(folder))
        d = ctypes.CDLL(str(folder / 'OpenImageDenoise.dll'))
        P, S = ctypes.c_void_p, ctypes.c_size_t
        for name, res, args in (('oidnNewDevice', P, [ctypes.c_int]), ('oidnCommitDevice', None, [P]), ('oidnNewFilter', P, [P, ctypes.c_char_p]),
                                ('oidnSetSharedFilterImage', None, [P, ctypes.c_char_p, P, ctypes.c_int, S, S, S, S, S]),
                                ('oidnSetFilterBool', None, [P, ctypes.c_char_p, ctypes.c_bool]), ('oidnCommitFilter', None, [P]), ('oidnExecuteFilter', None, [P]),
                                ('oidnGetDeviceError', ctypes.c_int, [P, ctypes.POINTER(ctypes.c_char_p)]), ('oidnReleaseFilter', None, [P]), ('oidnReleaseDevice', None, [P])):
            f = getattr(d, name)
            f.restype, f.argtypes = res, args
        dev = d.oidnNewDevice(1)
        d.oidnCommitDevice(dev)
        src = np.ascontiguousarray(rgb, np.float32)
        out = np.zeros_like(src)
        h, w, _ = src.shape
        f = d.oidnNewFilter(dev, b'RT')
        for name, a in ((b'color', src), (b'output', out)):
            d.oidnSetSharedFilterImage(f, name, a.ctypes.data, 3, w, h, 0, 0, 0)
        d.oidnSetFilterBool(f, b'hdr', True)
        d.oidnCommitFilter(f)
        d.oidnExecuteFilter(f)
        msg = ctypes.c_char_p()
        err = d.oidnGetDeviceError(dev, ctypes.byref(msg))
        d.oidnReleaseFilter(f), d.oidnReleaseDevice(dev)
        if err:
            raise RuntimeError(msg.value)
        return out
    except (OSError, AttributeError, RuntimeError) as e:
        log('降噪不能用：', e)
        return rgb


def targets(image):
    """烘光要寫到哪一張圖：每種材質都要有一個選起來的圖片節點"""
    for m in bpy.data.materials:
        nt = m.node_tree
        n = nt.nodes.get('烘光') or nt.nodes.new('ShaderNodeTexImage')
        n.name = '烘光'
        n.image = image
        for x in nt.nodes:
            x.select = False
        n.select = True
        nt.nodes.active = n


class Baker:
    def __init__(self, sun, sky, samples):
        self.sun, self.samples = sun, samples
        self.sky = sky
        self.power = sky.node_tree.nodes['Background'].inputs[1].default_value
        self.glow = [(n, n.inputs['Strength'].default_value) for m in bpy.data.materials for n in m.node_tree.nodes if n.type == 'EMISSION']
        self.lamps = [o for o in bpy.data.objects if o.type == 'LIGHT' and o != sun]
        # 凹凸在遊戲裡才加，烘進去會加兩次
        for m in bpy.data.materials:
            for n in m.node_tree.nodes:
                if n.type == 'NORMAL_MAP':
                    n.inputs['Strength'].default_value = 0

    def only(self, what):
        """all：全部的光；sky：沒有太陽；sun：只有太陽"""
        self.sun.hide_render = what == 'sky'
        on = what != 'sun'
        self.sky.node_tree.nodes['Background'].inputs[1].default_value = self.power if on else 0
        for n, s in self.glow:
            n.inputs['Strength'].default_value = s if on else 0
        for o in self.lamps:
            o.hide_render = not on

    def run(self, ob, parts, samples, image=None, kind='DIFFUSE'):
        sc = bpy.context.scene
        for o in bpy.context.selected_objects:
            o.select_set(False)
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        sc.cycles.samples = samples
        sc.render.bake.target = 'IMAGE_TEXTURES' if image else 'VERTEX_COLORS'
        sc.render.bake.margin = 3
        sc.render.bake.margin_type = 'EXTEND'
        bpy.ops.object.bake(type=kind, pass_filter=parts, use_clear=True)
        if image:
            w, h = image.size
            a = np.empty(w * h * 4, np.float32)
            image.pixels.foreach_get(a)
            return a.reshape(h, w, 4)[..., :3].copy()
        me = ob.data
        a = np.empty(len(me.vertices) * 4, np.float32)
        me.color_attributes['光'].data.foreach_get('color', a)
        return a.reshape(-1, 4)[:, :3].copy()

    def covered(self, ob, image):
        """貼圖上哪些格子真的有東西（含往外多抹的那幾格）。不能用「有沒有光」判斷：床底下本來就是全黑的"""
        self.only('all')
        sc = bpy.context.scene
        sc.cycles.samples = 1
        sc.render.bake.margin, sc.render.bake.margin_type = 3, 'EXTEND'
        w, h = image.size
        a = np.zeros(w * h * 4, np.float32)
        # 自己先塗黑：讓它清的話，法線圖的底色不是黑的
        image.pixels.foreach_set(a)
        image.update()
        bpy.ops.object.bake(type='NORMAL', use_clear=False)
        image.pixels.foreach_get(a)
        return a.reshape(h, w, 4)[..., :3].sum(-1) > 1e-4

    def buried(self, ob, image=None, reach=0.06):
        """哪些地方埋在別的東西裡面：往外 `reach` 公尺內幾乎每個方向都碰到東西。光看亮不亮不準，石頭的縫會漏一點光進去"""
        bpy.context.scene.world.light_settings.distance = reach
        return self.run(ob, set(), 32, image, 'AO').mean(-1) < 0.12

    def light(self, ob, image=None, k=1.0):
        """回傳（環境光 RGB, 太陽 0～1）"""
        n = max(16, int(self.samples * k))
        if not image:
            me = ob.data
            if '光' not in me.color_attributes:
                me.color_attributes.new('光', 'FLOAT_COLOR', 'POINT')
            me.color_attributes.active_color = me.color_attributes['光']
        self.only('all')
        a = self.run(ob, {'INDIRECT'}, n, image)
        self.only('sky')
        a += self.run(ob, {'DIRECT'}, n, image)
        self.only('sun')
        s = self.run(ob, {'DIRECT'}, max(32, n // 3), image)
        self.only('all')
        full = self.sun.data.energy / np.pi * np.array(self.sun.data.color)
        return a, np.clip((s / full).mean(-1), 0, 1)

    def spots(self, points, n, k=2.0):
        """這些點上、朝著 `n` 的面收到多少光：各放一個不擋光的小三角形來量"""
        n = np.broadcast_to(np.asarray(n, float), points.shape)
        a = kit.unit(np.cross(n, np.where(np.abs(n[:, 2:]) < 0.9, V(0, 0, 1), V(1, 0, 0))))
        b = np.cross(n, a)
        e = 0.004
        at = points + n * 0.006
        p = np.stack([at - a * e - b * e, at + a * e - b * e, at + b * e], 1).reshape(-1, 3)
        ob = stage.add(kit.Part(p, np.arange(len(p)).reshape(-1, 3), np.repeat(n, 3, 0), p[:, :2], 'clay'), 'probe')
        ghost(ob)
        amb, sun = self.light(ob, None, k)
        bpy.data.objects.remove(ob)
        return amb.reshape(-1, 3, 3).mean(1), sun.reshape(-1, 3).mean(1)


def mend(a, covered):
    """補掉一點一點的黑斑：不平的四邊形沿著對角線，有幾格會算到面的裡面去"""
    from scipy.ndimage import distance_transform_edt, median_filter
    near = distance_transform_edt(~covered, return_distances=False, return_indices=True)
    full = a[near[0], near[1]]
    lum = full if full.ndim == 2 else full.mean(-1)
    mid = median_filter(lum, 5)
    bad = lum < mid * 0.62
    if a.ndim == 2:
        return np.where(bad, mid, full)
    return np.where(bad[..., None], np.stack([median_filter(full[..., i], 5) for i in range(3)], -1), full)


def sew(part, uv, maps, size, keep=0.06):
    """同一條邊分在兩塊貼圖上，兩邊的光差一點點就會看到一條線：只動邊旁邊那幾格，讓兩邊讀到的一樣（最小平方）。`maps`：每張是（高, 寬[, 色]）"""
    from scipy.sparse import coo_matrix, identity
    from scipy.sparse.linalg import cg
    on = part.film[part.f[:, 0]] == 0
    f, chart = part.f[on], part.chart[on]
    spot = np.unique(np.round(part.p / 1e-3).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1)
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    c = np.tile(chart, 3)
    e = np.where((spot[e[:, 0]] > spot[e[:, 1]])[:, None], e[:, ::-1], e)
    key = spot[e]
    order = np.lexsort((c, key[:, 1], key[:, 0]))
    e, c, key = e[order], c[order], key[order]
    pair = np.flatnonzero((key[1:] == key[:-1]).all(1) & (c[1:] != c[:-1]) & (key[1:, 0] != key[1:, 1]))
    a, b = e[pair], e[pair + 1]
    smooth_ = ((part.n[a] * part.n[b]).sum(-1) > 0.9).all(1)        # 稜線兩邊本來就不一樣亮
    a, b = a[smooth_], b[smooth_]
    if not len(a):
        return maps
    long = np.maximum(np.linalg.norm(uv[a[:, 1]] - uv[a[:, 0]], axis=1), np.linalg.norm(uv[b[:, 1]] - uv[b[:, 0]], axis=1)) * size
    n = np.ceil(long).astype(int) + 1
    who = np.repeat(np.arange(len(a)), n)
    t = ((np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)) / np.maximum(n[who] - 1, 1))[:, None]
    rows, cols, vals = [], [], []
    for v, sign in ((a, 1.0), (b, -1.0)):
        q = (uv[v[who, 0]] * (1 - t) + uv[v[who, 1]] * t) * size - 0.5
        lo = np.floor(q).astype(int)
        k = q - lo
        for i in (0, 1):
            for j in (0, 1):
                x, y = np.clip(lo[:, 0] + i, 0, size - 1), np.clip(lo[:, 1] + j, 0, size - 1)
                rows.append(np.arange(len(who))), cols.append(y * size + x)
                vals.append(sign * np.abs(1 - i - k[:, 0]) * np.abs(1 - j - k[:, 1]))
    cells, at = np.unique(np.concatenate(cols), return_inverse=True)
    D = coo_matrix((np.concatenate(vals), (np.concatenate(rows), at.reshape(-1))), (len(who), len(cells))).tocsr()
    A = D.T @ D + identity(len(cells)) * keep
    out = []
    before = after = 0.0
    for m in maps:
        g = m.reshape(size * size, -1).copy()
        for ch in range(g.shape[1]):
            x0 = g[cells, ch].astype(float)
            x = cg(A, x0 * keep, x0=x0, rtol=1e-4, maxiter=80)[0]
            before, after = before + np.abs(D @ x0).mean(), after + np.abs(D @ x).mean()
            g[cells, ch] = np.maximum(x, 0)
        out.append(g.reshape(m.shape))
    log('縫合', len(a), '條邊，兩邊差', round(before, 4), '→', round(after, 4))
    return out


def unbury(part, dark, amb, sun):
    """插在別的東西裡面的頂點收不到光（鉛筆頭、埋進地裡的柱腳），整段都會被拖黑：照相連的頂點補回來"""
    _, same = np.unique(np.round(part.p / 1e-3).astype(np.int64), axis=0, return_inverse=True)
    same = same.reshape(-1)
    n = int(same.max()) + 1
    e = np.concatenate([part.f[:, [0, 1]], part.f[:, [1, 2]], part.f[:, [2, 0]]])
    e = np.unique(np.sort(same[e], axis=1), axis=0)
    e = np.concatenate([e, e[:, ::-1]])
    full = np.column_stack([amb, sun])
    # 同一個位置（稜線上）的幾個頂點只要有一個照得到就算露在外面
    count = np.bincount(same[~dark], minlength=n)
    known = count > 0
    light = np.stack([np.bincount(same[~dark], full[~dark, k], n) for k in range(4)], -1) / np.maximum(count, 1)[:, None]
    fill = np.zeros((n, 4))
    got = np.zeros(n, bool)
    for step in range(10):
        a, b = e[known[e[:, 1]] & ~known[e[:, 0]]].T
        if not len(a):
            break
        k = np.bincount(a, minlength=n)
        new = k > 0
        fill[new] = np.stack([np.bincount(a, light[b, j], n) for j in range(4)], -1)[new] / k[new, None] * (0.7 if step == 0 else 1.0)
        light[new] = fill[new]
        known, got = known | new, got | new
    pick = dark & got[same]
    full[pick] = fill[same[pick]]
    return full[:, :3], full[:, 3]


def under(w, part):
    """水面伸進岸邊地底下的頂點：地只有薄薄一片，埋得淺的會漏到一點光，看亮不亮分不出來，直接比高度"""
    at = np.flatnonzero((part.layer == kit.LAYER['water']) & (part.n[:, 2] > 0.95))
    (x0, y0), (x1, y1) = w.size
    x, y, z = part.p[at].T
    out = np.zeros(len(part.p), bool)
    out[at] = (x > x0) & (x < x1) & (y > y0) & (y < y1) & (w.height(x, y) > z + 0.004)
    return out


def named(p):
    """位置當名字：同一個地方的頂點不管屬於哪個三角形，名字都一樣"""
    q = np.round(p / 1e-4).astype(np.int64).astype(np.uint64)
    return (q * np.array([0x9E3779B97F4A7C15, 0xC2B2AE3D27D4EB4F, 0x165667B19E3779F9], np.uint64)).sum(-1)


def reveal(k, part, amb, sun, turns=6, least=0.12):
    """大片的面只有角落有頂點，角落常常埋在別的東西裡、夾在縫裡，整片就跟著變黑（穿過橫樑的柱子、鐘面、木桶底、一片一片的牆板）。
    在面的中間量光，比頂點推算的亮很多的就從最長的邊切開，多一個地方記光；切到差不多為止，或是短過 `least` 公尺"""
    q = part.copy()
    count, faces = len(q.p), len(q.f)
    usual = np.median(amb.mean(-1))
    floor = usual * 0.03
    e, layer = kit.edges(q), q.layer[q.f[:, 0]]
    # 瀑布的格子本來就密：靠著石頭的地方慢慢變暗就好，切了反而變成一根一根的梳子
    fine = (layer == kit.LAYER['water']) & (e.min(1) < least)
    ask = (e.max(1) > least) & (layer != kit.LAYER['glow']) & ~fine & (amb[q.f].mean((1, 2)) < usual * 0.4)
    whose = np.arange(faces)
    for _ in range(turns):
        t = np.flatnonzero(ask)
        if not len(t):
            break
        way = kit.unit(q.n[q.f[t]].sum(1))
        real = k.spots(q.p[q.f[t]].mean(1), way, 0.5)[0].mean(-1)
        off = real > amb[q.f[t]].mean((1, 2)) * 2.2 + floor
        ask[:] = False
        ask[t[off]] = True
        if not off.any():
            break
        want, old = np.zeros(0, np.uint64), len(q.p)
        while True:
            e = kit.edges(q)
            a = named(q.p)[q.f]
            b = np.roll(a, -1, 1)
            pair = np.minimum(a, b) * np.uint64(3) + np.maximum(a, b)
            if not len(want):
                want = np.unique(pair[ask, e[ask].argmax(1)])
            # 隔壁的三角形也要從同一個地方切開，不然會有縫
            hit = np.isin(pair, want)
            cut = hit.any(1)
            if not cut.any():
                break
            kit.halve(q, cut, np.where(hit, e, -1)[cut].argmax(1))
            ask, whose = (np.r_[x[~cut], x[cut], x[cut]] for x in (ask, whose))
        ask &= kit.edges(q).max(1) > least
        q.n = kit.unit(q.n)
        more, lit = k.spots(q.p[old:], q.n[old:])
        amb, sun = np.r_[amb, more], np.r_[sun, lit]
        amb, sun = unbury(q, amb.mean(-1) < floor, amb, sun)
    amb[count:] = calm(q, amb)[count:]
    q.only(np.argsort(whose, kind='stable'))        # 切開的面放回原本的地方，存檔才壓得小
    log('角落黑、中間亮的面切開：多了', len(q.p) - count, '個頂點、', len(q.f) - faces, '面')
    return q, amb, sun


def calm(part, amb, turns=4, reach=0.08):
    """每個頂點的光都有一點點雜訊，彎彎的面上會看成皺皺的：跟旁邊幾公分內、朝同一邊的頂點平均。離得遠的不動，才不會把影子抹掉"""
    key = np.column_stack([np.round(part.p / 1e-3), np.round(part.n * 3)]).astype(np.int64)
    _, first, same = np.unique(key, axis=0, return_index=True, return_inverse=True)
    same, n = same.reshape(-1), len(first)
    p, nn = part.p[first], part.n[first]
    e = np.concatenate([part.f[:, [0, 1]], part.f[:, [1, 2]], part.f[:, [2, 0]]])
    e = np.unique(np.sort(same[e], axis=1), axis=0)
    a, b = np.concatenate([e, e[:, ::-1]]).T
    w = np.exp(-(((p[a] - p[b]) ** 2).sum(-1)) / reach**2) * np.clip(((nn[a] * nn[b]).sum(-1) - 0.6) / 0.3, 0, 1)
    keep = (w > 0.01) & (a != b)
    a, b, w = a[keep], b[keep], w[keep]
    v = np.stack([np.bincount(same, amb[:, k], n) for k in range(3)], -1) / np.bincount(same, minlength=n)[:, None]
    total = 1 + np.bincount(a, w, n)
    for _ in range(turns):
        v = (v + np.stack([np.bincount(a, w * v[b, k], n) for k in range(3)], -1)) / total[:, None]
    return v[same]


def with_uv(ob, uv, f):
    """第二組貼圖座標"""
    me = ob.data
    lay = me.uv_layers.new(name='光照')
    lay.data.foreach_set('uv', uv[f.ravel()].astype(np.float32).ravel())
    me.uv_layers.active = lay


def solo(part, samples=64):
    """單獨一個東西自己擋自己的光（樹、機關）：每個頂點看得到多少天空，0～1"""
    stage.start(samples)
    ob = stage.add(part)
    sky = stage.sky((1, 1, 1), (1, 1, 1), 1.0)
    bpy.context.scene.cycles.max_bounces = 0
    me = ob.data
    me.color_attributes.new('光', 'FLOAT_COLOR', 'POINT')
    me.color_attributes.active_color = me.color_attributes['光']
    b = Baker.__new__(Baker)
    return np.clip(b.run(ob, {'DIRECT'}, samples).mean(-1), 0, 1)


def halves(part, name):
    """一份零件放進 Blender，貼在面上的圖案另外放、不擋光（不然底下的面會黑掉）。回傳 [(物件, 是哪些頂點, 零件)]"""
    out = []
    for film in (0, 1):
        keep = part.film[part.f[:, 0]] == film
        if keep.any():
            q = pick(part, keep)
            ob = stage.add(q, name)
            if film:
                ghost(ob)
            out.append((ob, np.unique(part.f[keep]), q))
    return out


def ghost(ob):
    """光線看不到它：不擋光、不反光，自己還是照得到"""
    for k in ('visible_diffuse', 'visible_glossy', 'visible_shadow', 'visible_transmission'):
        setattr(ob, k, False)


def scene(world, samples):
    """整張地圖放進 Blender"""
    w = world
    stage.TUNE.update(w.tune)
    sc = stage.start(samples)
    order = np.argsort(w.mapped.rank, kind='stable')
    for k in ('f', 'chart', 'rank'):
        setattr(w.mapped, k, getattr(w.mapped, k)[order])
    a = halves(w.mapped, 'mapped')
    b = halves(w.dotted, 'dotted') if len(w.dotted.f) else []
    models = {k: stage.add(p, k) for k, p in w.kinds.items()}
    for k, x, y, z, yaw, s in w.trees:
        if k.startswith('crop'):          # 會被割掉的稻子不留影子，不然割完地上還是黑的
            continue
        o = bpy.data.objects.new(k, models[k].data)
        o.location, o.rotation_euler, o.scale = (x, y, z), (0, 0, yaw), (s, s, s)
        sc.collection.objects.link(o)
    for o in models.values():
        o.hide_render = True
    sky = w.sky_light() if hasattr(w, 'sky_light') else stage.sky()
    sun = stage.sun(**w.sun)
    for at, color, power, r in getattr(w, 'lamps', []):
        l = bpy.data.lights.new('lamp', 'POINT')
        l.energy, l.color, l.shadow_soft_size = power, color, r
        o = bpy.data.objects.new('lamp', l)
        o.location = at
        sc.collection.objects.link(o)
    return a, b, sun, sky


def bake(world, size=2048, samples=128):
    w = world
    w.uv1 = w.arrange(w.mapped, size)
    a, b, sun, sky = scene(w, samples)
    for ob, idx, q in a:
        with_uv(ob, w.uv1[idx], q.f)
    image = bpy.data.images.new('烘光', size, size, float_buffer=True, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    targets(image)
    k = Baker(sun, sky, samples)
    for ob, _, _ in a:
        amb, lit = k.light(ob, image)
        covered = k.covered(ob, image)
        # 埋在隔壁石塊裡的那一小片是黑的，會滲到看得到的地方：當作沒有光，從旁邊補
        lum = amb.mean(-1)
        seen = covered & (lum > np.median(lum[covered]) * 0.03) & ~k.buried(ob, image)
        amb, lit = denoise(mend(amb, seen)), mend(lit, seen)
        if hasattr(w, 'covered'):
            amb, lit = np.where(covered[..., None], amb, w.light_map), np.where(covered, lit, w.sun_map)
            covered = covered | w.covered
        w.light_map, w.sun_map, w.covered = amb, lit, covered
    w.light_map, w.sun_map = sew(w.mapped, w.uv1, (w.light_map, w.sun_map), size)
    log('光照貼圖算好', float(amb.mean()), float(lit.mean()), '有東西的格子', round(float(covered.mean()), 2))
    w.dot_amb, w.dot_sun = np.zeros((len(w.dotted.p), 3)), np.zeros(len(w.dotted.p))
    for ob, idx, q in b:
        amb, lit = k.light(ob, None, 1.5)
        lum = amb.mean(-1)
        amb, w.dot_sun[idx] = unbury(q, k.buried(ob) | under(w, q) | (lum < np.median(lum) * 0.03), amb, lit)
        w.dot_amb[idx] = calm(q, amb)
    w.dotted, w.dot_amb, w.dot_sun = reveal(k, w.dotted, w.dot_amb, w.dot_sun)
    for code_ in getattr(w, 'sheets', ()):
        # 會掀起來的水面（第二層材質是編號）：岸邊石頭的影子不要留在上面，不然掀起來以後那一塊是黑的
        at = (w.dotted.layer2 == code_) & (w.dotted.film > 0)
        for light in (w.dot_amb, w.dot_sun):
            light[at] = np.maximum(light[at], 0.85 * np.median(light[at], 0))
    w.probe_at = w.probes()
    (w.probe_up, w.probe_sun), (w.probe_down, _) = (k.spots(w.probe_at, V(0, 0, z)) for z in (1, -1))
    log('頂點和量光點算好')
    return a, b


def code(amb):
    """環境光存成 0～1：開根號，暗的地方才夠細"""
    return np.sqrt(np.clip(amb / RANGE, 0, 1))
