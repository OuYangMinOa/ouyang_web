"""建模的基本零件：石塊、木板、圓木、屋瓦、積雪、石頭……全部用 numpy 算頂點，最後才交給 Blender 烘光、匯出給遊戲。

座標是 Blender 的（Z 朝上、公尺）。一個 `Part` 是一批三角形，每個頂點帶著：
  p 位置、n 法線、uv 貼圖座標（重複幾次）、tint 顏色倍數、layer 用哪一種材質、
  layer2 和 mix 疊在上面的第二種材質（通常是雪）和它的比例、
  lm 光照貼圖上的座標（公尺，攤平在自己那一塊裡）、sway 會不會被風吹動、
  film 是不是貼在別的面上的圖案（烘光的時候不會擋到底下的面）
每個面帶著 chart（光照貼圖的第幾塊；-1 是把光存在頂點上）和 rank（投影重疊時誰蓋過誰，大的贏）。
"""
import numpy as np

LAYERS = ['turf', 'snow', 'ice', 'stone', 'cliff', 'cobble', 'wood', 'bark', 'plaster', 'clay', 'metal', 'rings',
          'cloth', 'leaf', 'glow', 'sand', 'water', 'grass', 'gloss', 'brick', 'painted']
LAYER = {n: i for i, n in enumerate(LAYERS)}
# 貼圖重複一次是幾公尺
REPEAT = dict(turf=1.0, snow=4.0, ice=7.0, stone=2.2, cliff=6.0, cobble=2.6, wood=1.7, bark=1.4, plaster=2.6,
              clay=1.5, metal=1.2, rings=1.0, cloth=1.0, leaf=1.0, glow=1.0, sand=3.0, water=1.0, grass=2.8, gloss=1.5, brick=1.6, painted=2.4)

_charts = [0]


def chart():
    """新的一塊光照貼圖"""
    _charts[0] += 1
    return _charts[0]


def V(*a):
    return np.array(a, float)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def hexa(h):
    """#rrggbb → 線性的 RGB；已經是數字的就照用"""
    if not isinstance(h, str):
        return np.asarray(h, float)
    h = h.lstrip('#')
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# ── 雜訊 ──
class Noise:
    """三維的漸層雜訊（-1～1 左右），位置固定、每次一樣"""

    def __init__(self, seed):
        rng = np.random.default_rng(seed)
        self.perm = rng.permutation(256)
        g = rng.normal(size=(256, 3))
        self.grad = g / np.linalg.norm(g, axis=1, keepdims=True)

    def __call__(self, p, scale=1.0, octaves=1, fall=0.5):
        p = np.asarray(p, float) * scale
        if p.shape[-1] == 2:
            p = np.concatenate([p, np.zeros(p.shape[:-1] + (1,))], -1)
        out, amp, total = 0.0, 1.0, 0.0
        for _ in range(octaves):
            out = out + amp * self._one(p)
            total += amp
            amp *= fall
            p = p * 2.03 + 17.3
        return out / total * 1.7

    def _one(self, p):
        i = np.floor(p).astype(int)
        f = p - i
        w = f * f * f * (f * (f * 6 - 15) + 10)
        total = 0.0
        for c in range(8):
            o = np.array([c & 1, c >> 1 & 1, c >> 2 & 1])
            q = (i + o) & 255
            h = self.perm[(self.perm[(self.perm[q[..., 0]] + q[..., 1]) & 255] + q[..., 2]) & 255]
            d = (self.grad[h] * (f - o)).sum(-1)
            total = total + d * np.prod(np.where(o, w, 1 - w), -1)
        return total


N0 = Noise(1)


# ── 一批三角形 ──
class Part:
    FIELDS = ('p', 'n', 'uv', 'tint', 'layer', 'layer2', 'mix', 'lm', 'sway', 'film')

    def __init__(self, p, f, n=None, uv=None, layer='stone', tint=1.0, layer2='snow', mix=0.0, lm=None, chart_id=-1,
                 rank=0.0, dense=1.0, sway=0.0):
        self.p = np.asarray(p, float).reshape(-1, 3)
        f = np.asarray(f, int)
        if f.size == 0:
            f = np.zeros((0, 3), int)
        if f.shape[1] == 4:
            f = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
        self.f = f
        k = len(self.p)
        self.n = vertex_normals(self.p, self.f) if n is None else np.asarray(n, float).reshape(-1, 3)
        self.uv = np.zeros((k, 2)) if uv is None else np.asarray(uv, float).reshape(-1, 2)
        self.tint = np.broadcast_to(np.asarray(tint, float), (k, 3)).copy() if np.ndim(tint) < 2 else np.asarray(tint, float)
        self.layer = np.full(k, LAYER[layer] if isinstance(layer, str) else layer, np.uint8) if np.ndim(layer) == 0 else np.asarray(layer, np.uint8)
        self.layer2 = np.full(k, LAYER[layer2] if isinstance(layer2, str) else layer2, np.uint8)
        self.mix = np.broadcast_to(np.asarray(mix, float), (k,)).copy()
        self.lm = np.zeros((k, 2)) if lm is None else np.asarray(lm, float).reshape(-1, 2)
        self.sway = np.broadcast_to(np.asarray(sway, float), (k,)).copy()
        self.film = np.zeros(k, np.uint8)
        self.chart = np.broadcast_to(np.asarray(chart_id, int), (len(f),)).copy()
        self.rank = np.broadcast_to(np.asarray(rank, float), (len(f),)).copy()
        self.dense = {}
        if np.ndim(chart_id) == 0 and chart_id >= 0:
            self.dense[int(chart_id)] = dense

    def copy(self):
        q = Part.__new__(Part)
        for k in self.FIELDS + ('f', 'chart', 'rank'):
            setattr(q, k, getattr(self, k).copy())
        q.dense = dict(self.dense)
        return q

    def only(self, keep):
        """只留這些面"""
        self.f, self.chart, self.rank = self.f[keep], self.chart[keep], self.rank[keep]
        return self

    # 變形
    def move(self, x=0, y=0, z=0):
        self.p = self.p + np.array([x, y, z], float)
        return self

    def scale(self, s):
        s = np.broadcast_to(np.asarray(s, float), (3,))
        self.p = self.p * s
        self.n = unit(self.n / s)
        if np.prod(s) < 0:
            self.f = self.f[:, ::-1]
        return self

    def turn(self, angle, axis=2, about=(0, 0, 0)):
        """繞軸轉（弧度）；axis 是 0、1、2 或一個向量"""
        m = rot(angle, axis)
        a = np.asarray(about, float)
        self.p = (self.p - a) @ m.T + a
        self.n = self.n @ m.T
        return self

    def put(self, at, yaw=0.0, s=1.0):
        """放到世界上：先縮放、繞 Z 轉、再移過去"""
        if s != 1.0:
            self.scale(s)
        return self.turn(yaw).move(*at)

    def warp(self, fn):
        """用函數移動每個點；法線用附近的差分跟著轉"""
        e = 1e-3
        p = self.p
        q = fn(p)
        t = unit(np.cross(self.n, np.where(np.abs(self.n[:, 2:3]) < 0.9, V(0, 0, 1), V(1, 0, 0))))
        b = np.cross(self.n, t)
        self.n = unit(np.cross(fn(p + t * e) - q, fn(p + b * e) - q))
        self.p = q
        return self

    # 上色
    def paint(self, c, amount=1.0):
        self.tint = self.tint * (1 - amount) + self.tint * np.asarray(c, float) * amount
        return self

    def dust(self, amount=1.0, lo=0.35, hi=0.85, seed=3, layer='snow'):
        """朝上的地方蓋雪"""
        up = self.n[:, 2] + 0.28 * N0(self.p + seed * 7.7, 1.3, 2)
        self.mix = np.maximum(self.mix, amount * smooth(lo, hi, up))
        self.layer2[:] = LAYER[layer]
        return self

    def dark(self, z0, z1, amount=0.35):
        """越靠近 z0 越暗（牆腳的髒）"""
        k = 1 - smooth(z0, z1, self.p[:, 2])
        self.tint = self.tint * (1 - amount * k)[:, None]
        return self

    def on_vertices(self):
        self.chart[:] = -1
        self.dense = {}
        return self

    def project(self, origin, x, y, rank=0.0, chart_id=None, dense=1.0, fat=0.0):
        """光照貼圖用投影：把每個點壓到一個平面上（x、y 是平面的兩個方向）。側面往外推 `fat` 公尺才有面積"""
        x, y = unit(x), unit(y)
        d = self.p - np.asarray(origin, float)
        self.lm = np.column_stack([d @ x + fat * (self.n @ x), d @ y + fat * (self.n @ y)])
        c = chart() if chart_id is None else chart_id
        # 背面看不到：不要；側面排在正面底下，才不會把正面的光蓋掉
        g = self.p[self.f]
        n = unit(np.cross(g[:, 1] - g[:, 0], g[:, 2] - g[:, 0])) @ unit(np.cross(x, y))
        self.chart[:] = c
        self.rank[:] = rank + 0.45 * n
        self.dense = {c: dense}
        return self.only(n > -0.4)


def edges(q):
    """每個三角形三條邊（第 i 條是第 i 個頂點到下一個）多長"""
    return np.linalg.norm(q.p[q.f] - q.p[np.roll(q.f, -1, 1)], axis=-1)


def halve(q, pick, k):
    """`pick` 的三角形各從第 `k` 條邊的中間切成兩半，接在最後面（先是全部的前半，再來是全部的後半）"""
    f = q.f[pick]
    i = np.arange(len(f))
    a, b, c = f[i, k], f[i, (k + 1) % 3], f[i, (k + 2) % 3]
    m = len(q.p) + i
    for name in Part.FIELDS:
        v = getattr(q, name)
        mid = v[a] if v.dtype == np.uint8 else (v[a] + v[b]) / 2
        setattr(q, name, np.concatenate([v, mid]))
    q.f = np.concatenate([q.f[~pick], np.column_stack([a, m, c]), np.column_stack([m, b, c])])
    for name in ('chart', 'rank'):
        v = getattr(q, name)
        setattr(q, name, np.concatenate([v[~pick], v[pick], v[pick]]))


def finer(part, size):
    """太長的三角形從最長的邊切半，切到每一邊都小於 `size`（字要貼到彎的面上）"""
    q = part.copy()
    for _ in range(40):
        e = edges(q)
        big = e.max(1) > size
        if not big.any():
            break
        halve(q, big, e[big].argmax(1))
    return q


def rot(angle, axis=2):
    if np.ndim(axis) == 0:
        axis = np.eye(3)[axis]
    a = unit(axis)
    c, s = np.cos(angle), np.sin(angle)
    k = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + s * k + (1 - c) * k @ k


def join(parts):
    parts = [p for p in flat(parts) if len(p.p)]
    if not parts:
        return Part(np.zeros((0, 3)), np.zeros((0, 3), int), n=np.zeros((0, 3)))
    q = Part.__new__(Part)
    for k in Part.FIELDS + ('chart', 'rank'):
        setattr(q, k, np.concatenate([getattr(p, k) for p in parts]))
    base = np.cumsum([0] + [len(p.p) for p in parts[:-1]])
    q.f = np.concatenate([p.f + b for p, b in zip(parts, base)])
    q.dense = {}
    for p in parts:
        q.dense.update(p.dense)
    return q


def flat(x):
    if isinstance(x, Part):
        yield x
    elif x is not None:
        for y in x:
            yield from flat(y)


def vertex_normals(p, f):
    n = np.zeros_like(p)
    c = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    for i in range(3):
        np.add.at(n, f[:, i], c)
    return unit(n)


def split(p, f, angle=40.0, boxed=False):
    """照夾角決定哪裡是稜線：超過 `angle` 度的邊兩側分開，回傳（位置、面、法線、原本是哪一點）。

    `boxed`：貼圖投影的方向（面朝哪一軸）不同的也分開，多回傳每個點的投影軸"""
    f = np.asarray(f, int)
    if f.shape[1] == 4:
        f = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    c = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    keep = np.linalg.norm(c, axis=1) > 1e-14
    f, c = f[keep], c[keep]
    fn = unit(c)
    corner = f.reshape(-1)
    face = np.repeat(np.arange(len(f)), 3)
    order = np.argsort(corner, kind='stable')
    cs, fs = corner[order], face[order]
    start = np.flatnonzero(np.r_[True, cs[1:] != cs[:-1]])
    count = np.diff(np.r_[start, len(cs)])
    n = np.zeros((len(cs), 3))
    limit = np.cos(np.radians(angle))
    for k in np.unique(count):
        s = start[count == k]
        idx = s[:, None] + np.arange(k)
        g = fn[fs[idx]]
        w = c[fs[idx]]
        close = np.einsum('aik,ajk->aij', g, g) > limit
        n[idx] = np.einsum('aij,ajk->aik', close.astype(float), w)
    n = unit(n)
    axis = np.argmax(np.abs(fn), 1)[fs] if boxed else np.zeros(len(cs))
    key = np.column_stack([cs, axis, np.round(n * 200)]).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    out = np.empty(len(cs), int)
    out[order] = inv.reshape(-1)
    got = p[cs[first]], out.reshape(-1, 3), n[first], cs[first]
    return got + (axis[first].astype(int),) if boxed else got


def box_uv(p, n, repeat, axis=None, seed=0):
    """照法線最大的方向投影"""
    axis = np.argmax(np.abs(n), -1) if axis is None else axis
    u = np.where(axis == 0, p[:, 1], p[:, 0])
    v = np.where(axis == 2, p[:, 1], p[:, 2])
    uv = np.column_stack([u, v]) / repeat
    return uv + axis[:, None] * 0.37 + seed * 0.618


def mesh(p, f, layer, angle=40.0, tint=1.0, scale=1.0, **k):
    """一般的網格：照夾角分稜線、貼圖用投影"""
    q, g, n, _, axis = split(np.asarray(p, float), f, angle, True)
    return Part(q, g, n, box_uv(q, n, REPEAT[layer] * scale, axis), layer, tint, **k)


def thin(part, keep, least=240):
    """面數減到大約 `keep` 倍（放在遠處的玩具）：一塊一塊分開減，小塊的不動。顏色和法線跟原本最近的那一點拿，貼圖座標重新投影"""
    import bpy
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    from scipy.spatial import cKDTree
    _, first, same = np.unique(np.round(part.p / 1e-4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    g = same.reshape(-1)[part.f]
    n = len(first)
    lab = connected_components(coo_matrix((np.ones(2 * len(g)), (np.r_[g[:, 0], g[:, 1]], np.r_[g[:, 1], g[:, 2]])), shape=(n, n)), directed=False)[1][g[:, 0]]
    big = np.flatnonzero(np.bincount(lab) >= least)
    out = [part.copy().only(~np.isin(lab, big))] if (~np.isin(lab, big)).any() else []
    for k in big:
        faces = np.flatnonzero(lab == k)
        used, f = np.unique(g[faces], return_inverse=True)
        me = bpy.data.meshes.new('減面')
        me.from_pydata(part.p[first[used]].tolist(), [], f.reshape(-1, 3).tolist())
        ob = bpy.data.objects.new('減面', me)
        bpy.context.scene.collection.objects.link(ob)
        ob.modifiers.new('減面', 'DECIMATE').ratio = keep
        small = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        small.calc_loop_triangles()
        p, t = np.empty(len(small.vertices) * 3), np.empty(len(small.loop_triangles) * 3, int)
        small.vertices.foreach_get('co', p), small.loop_triangles.foreach_get('vertices', t)
        ob.to_mesh_clear()
        bpy.data.objects.remove(ob), bpy.data.meshes.remove(me)
        old = np.unique(part.f[faces])
        q = mesh(p.reshape(-1, 3), t.reshape(-1, 3), LAYERS[part.layer[old[0]]], 60)
        # 稜線上同一個位置有好幾點：挑法線最像的
        d, i = cKDTree(part.p[old]).query(q.p, k=min(6, len(old)))
        d, i = d.reshape(len(q.p), -1), i.reshape(len(q.p), -1)
        pick = old[i[np.arange(len(q.p)), np.argmax((part.n[old[i]] * q.n[:, None]).sum(-1) - (d - d[:, :1]) / 0.02, 1)]]
        q.n = np.where(((part.n[pick] * q.n).sum(-1) > 0.4)[:, None], part.n[pick], q.n)
        for name in ('tint', 'layer', 'layer2', 'mix', 'sway', 'film'):
            setattr(q, name, getattr(part, name)[pick].copy())
        out.append(q)
    return join(out)


# ── 六面體：石塊、木板、樑 ──
# 八個角：x、y、z 各取小或大；第 i 個角的 (x,y,z) = (i&1, i>>1&1, i>>2&1)
_SIDES = [((0, 4, 6, 2), 0, -1), ((1, 3, 7, 5), 0, 1), ((0, 1, 5, 4), 1, -1), ((2, 6, 7, 3), 1, 1),
          ((0, 2, 3, 1), 2, -1), ((4, 5, 7, 6), 2, 1)]


def blocks(c, bevel, layer='stone', tint=1.0, grain=0, repeat=None, seed=0, skip=()):
    """一次做很多個有倒角的六面體。`c` 是 (k, 8, 3) 的角；倒角的面共用平面上的法線，看起來是圓的。

    `grain`：木紋沿著哪一個方向（0 是 x）；`skip`：看不到的面（例如底面 4）不做"""
    c = np.asarray(c, float).reshape(-1, 8, 3)
    k = len(c)
    bevel = np.broadcast_to(np.asarray(bevel, float), (k,))
    rng = np.random.default_rng(seed)
    repeat = repeat or REPEAT[layer]
    mid = c.mean(1)
    # 貼圖座標像紙盒一樣攤開：四個面繞著木紋的方向捲一圈，兩頭接在正面的左右。倒角兩邊的座標才連得起來
    ax = [(c[:, [i for i in range(8) if i >> a & 1]].mean(1) - c[:, [i for i in range(8) if not i >> a & 1]].mean(1)) for a in range(3)]
    half = [np.linalg.norm(a, axis=-1)[:, None] / 2 for a in ax]
    ax = [unit(a) for a in ax]
    g, (a1, a2) = grain, [a for a in range(3) if a != grain]
    off = rng.random((k, 1, 2)) * 7
    P, Nn, U = [], [], []
    slot = {}
    for s, (q, axis, sign) in enumerate(_SIDES):
        pts = c[:, q]
        m = pts.mean(1, keepdims=True)
        # 每個角往面的中間縮一個倒角的寬度
        e1, e2 = unit(np.roll(pts, -1, 1) - pts), unit(np.roll(pts, 1, 1) - pts)
        size = np.minimum(np.linalg.norm(pts[:, 1] - pts[:, 0], axis=-1), np.linalg.norm(pts[:, 3] - pts[:, 0], axis=-1))
        b = np.minimum(bevel, size * 0.42)[:, None, None]
        ins = pts + (e1 + e2) * b
        n = unit(np.cross(pts[:, 2] - pts[:, 0], pts[:, 3] - pts[:, 1]))
        n = np.where((n * (m[:, 0] - mid)).sum(-1, keepdims=True) < 0, -n, n)
        rel = ins - mid[:, None]
        x = [(rel * a[:, None]).sum(-1) for a in ax]
        if axis == g:
            u, v = sign * (half[g] + x[a1] + half[a1]), x[a2]
        elif axis == a1:
            u, v = x[g], x[a2] if sign < 0 else 2 * half[a2] + 2 * half[a1] - x[a2]
        else:
            u, v = x[g], sign * (half[a2] + x[a1] + half[a1])
        uv = np.stack([u, v], -1) / repeat + off
        for j, v in enumerate(q):
            slot[(s, v)] = s * 4 + j
        P.append(ins), Nn.append(np.repeat(n[:, None], 4, 1)), U.append(uv)
    p, n, uv = (np.concatenate(a, 1) for a in (P, Nn, U))
    faces = []
    gone = set(skip)
    for s in range(6):
        if s not in gone:
            faces.append([s * 4 + j for j in range(4)])
    for a in range(8):
        for ax in range(3):
            b = a ^ (1 << ax)
            if a < b:
                # 這條邊兩側的面
                o1, o2 = [x for x in range(3) if x != ax]
                s1 = o1 * 2 + (a >> o1 & 1)
                s2 = o2 * 2 + (a >> o2 & 1)
                if s1 in gone and s2 in gone:
                    continue
                faces.append([slot[(s1, a)], slot[(s1, b)], slot[(s2, b)], slot[(s2, a)]])
    tris = []
    for a in range(8):
        s = [x * 2 + (a >> x & 1) for x in range(3)]
        tris.append([slot[(s[0], a)], slot[(s[1], a)], slot[(s[2], a)]])
    faces = np.array(faces)
    f = np.concatenate([faces[:, [0, 1, 2]], faces[:, [0, 2, 3]], np.array(tris)])
    # 面的方向一律朝外（用第一個六面體判斷，全部的拓撲都一樣）
    pp, nn = p[0], n[0]
    g = np.cross(pp[f[:, 1]] - pp[f[:, 0]], pp[f[:, 2]] - pp[f[:, 0]])
    flip = (g * nn[f].sum(1)).sum(-1) < 0
    f[flip] = f[flip][:, ::-1]
    allf = (f[None] + np.arange(k)[:, None, None] * 24).reshape(-1, 3)
    t = np.broadcast_to(np.asarray(tint, float), (k, 3)) if np.ndim(tint) < 2 else np.asarray(tint, float)
    return Part(p.reshape(-1, 3), allf, n.reshape(-1, 3), uv.reshape(-1, 2), layer, np.repeat(t, 24, 0))


def corners(lo, hi):
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    return np.array([[(lo, hi)[i & 1][0], (lo, hi)[i >> 1 & 1][1], (lo, hi)[i >> 2 & 1][2]] for i in range(8)])


def box(lo, hi, layer='wood', tint=1.0, bevel=0.02, rough=0.0, seed=0, grain=0, skip=()):
    c = corners(lo, hi)
    if rough:
        c = c + np.random.default_rng(seed).uniform(-rough, rough, c.shape)
    return blocks(c[None], bevel, layer, np.asarray(tint, float) * np.ones(3), grain, seed=seed, skip=skip)


def wood_tint(rng, k=1, base='#ffffff', spread=0.16):
    """每塊木頭深淺、冷暖都差一點"""
    v = 1 + rng.normal(0, spread, (k, 1))
    warm = rng.normal(0, 0.05, (k, 1))
    t = np.hstack([v * (1 + warm), v, v * (1 - warm * 1.6)])
    return np.clip(t, 0.45, 1.5) * hexa(base)


def beam(a, b, w=0.16, h=0.16, tint=None, seed=0, up=(0, 0, 1), cuts=None, bevel=0.018, layer='wood', wobble=0.012, base='#ffffff'):
    """一根樑：從 a 到 b，中間切幾段才存得住光影；稍微不直"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    rng = np.random.default_rng(seed + 991)
    d = b - a
    long = np.linalg.norm(d)
    d = d / max(long, 1e-9)
    side = np.cross(d, up)
    if np.linalg.norm(side) < 1e-3:
        side = np.cross(d, (0, 1, 0))
    side = unit(side)
    top = np.cross(side, d)
    cuts = max(1, int(round(long / 0.55))) if cuts is None else cuts
    t = np.linspace(0, 1, cuts + 1)
    path = a + d * (t * long)[:, None]
    jig = rng.normal(0, wobble, (cuts + 1, 2))
    jig[0] = jig[-1] = 0
    path = path + side * jig[:, :1] + top * jig[:, 1:]
    tint = wood_tint(rng, 1, base)[0] if tint is None else np.asarray(tint, float) * np.ones(3)
    rep = REPEAT[layer]
    P, Nn, U, F = [], [], [], []
    b2 = min(bevel, w * 0.3, h * 0.3)
    faces = [(side, top, w, h), (top, -side, h, w), (-side, -top, w, h), (-top, side, h, w)]
    base_i = 0
    off = rng.random(2) * 9
    for i, (n, t2, wn, ht) in enumerate(faces):
        ends = np.array([b2 / max(long, 1e-6) if b2 * 3 < long else 0, 0])
        tt = t.copy()
        tt[0], tt[-1] = ends[0], 1 - ends[0]
        pp = path + d * ((tt - t) * long)[:, None]
        for s in (-1, 1):
            P.append(pp + n * wn / 2 + t2 * s * (ht / 2 - b2))
            Nn.append(np.broadcast_to(n, pp.shape))
            U.append(np.column_stack([tt * long / rep + off[0], np.full(len(tt), (i * 0.31 + s * (ht / 2 - b2) / rep) + off[1])]))
        k = cuts + 1
        q = np.arange(cuts)
        F.append(np.column_stack([base_i + q, base_i + q + 1, base_i + k + q + 1, base_i + k + q]))
        # 跟下一面之間的倒角
        nx = (base_i + 2 * k) % (8 * k)
        F.append(np.column_stack([base_i + k + q, base_i + k + q + 1, nx + q + 1, nx + q]))
        base_i += 2 * k
    # 兩頭
    for e, (at, n) in enumerate(((path[0], -d), (path[-1], d))):
        cs = [(1, -1), (1, 1), (-1, 1), (-1, -1)]
        pts = [at + side * x * (w / 2 - b2) + top * y * (h / 2 - b2) for x, y in cs]
        P.append(np.array(pts)), Nn.append(np.broadcast_to(n, (4, 3)))
        U.append(np.array([[x * w / 2, y * h / 2] for x, y in cs]) / rep * 0.35 + off)
        F.append(np.array([[base_i, base_i + 1, base_i + 2, base_i + 3]]))
        ring = []
        for i in range(4):
            j = i * 2 * (cuts + 1) + (0 if e == 0 else cuts)
            ring += [j, j + cuts + 1]
        # 端面的四個角各連到兩個側面
        F.append(np.array([[base_i + i, base_i + (i + 1) % 4, ring[(2 * i + 1) % 8 + 0], ring[2 * i]] for i in range(4)]))
        F.append(np.array([[base_i + (i + 1) % 4, ring[2 * i + 1], ring[(2 * i + 2) % 8], base_i + (i + 1) % 4] for i in range(4)]))
        base_i += 4
    p, n, uv = np.concatenate(P), np.concatenate(Nn), np.concatenate(U)
    f = np.concatenate(F)
    f = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    g = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    ok = np.linalg.norm(g, axis=1) > 1e-12
    f, g = f[ok], g[ok]
    flip = (g * n[f].sum(1)).sum(-1) < 0
    f[flip] = f[flip][:, ::-1]
    return Part(p, f, n, uv, layer, tint)


# ── 圓的東西 ──
def frames(path, up=(0, 0, 1)):
    """沿著路線的座標軸：前進、往右、往上"""
    path = np.asarray(path, float)
    d = unit(np.gradient(path, axis=0))
    r = np.cross(d, up)
    bad = np.linalg.norm(r, axis=1) < 1e-3
    r[bad] = np.cross(d[bad], (0, 1, 0))
    r = unit(r)
    return d, r, np.cross(r, d)


def tube(path, radius, sides=8, layer='wood', tint=1.0, caps='rings', squash=1.0, repeat=None, twist=0.0, up=(0, 0, 1), seed=0, bulge=0.0):
    """圓木、柱子、繩子、水管。`radius` 可以每一點不同"""
    path = np.asarray(path, float)
    k = len(path)
    radius = np.broadcast_to(np.asarray(radius, float), (k,))
    d, r, u = frames(path, up)
    a = np.linspace(0, 2 * np.pi, sides + 1)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    rep = repeat or REPEAT[layer]
    ang = a[None] + (twist * s)[:, None]
    dirs = r[:, None] * np.cos(ang)[..., None] + u[:, None] * (np.sin(ang) * squash)[..., None]
    rad = radius[:, None]
    if bulge:
        rad = rad * (1 + bulge * N0(np.stack([np.cos(ang) * 1.3 + seed, np.sin(ang) * 1.3, s[:, None] * 1.1 * np.ones_like(ang)], -1)))
    p = path[:, None] + dirs * rad[..., None]
    round_ = 2 * np.pi * radius.max()
    turns = max(1, round(round_ / rep)) if round_ > rep * 0.6 else round_ / rep
    uv = np.stack(np.broadcast_arrays(s[:, None] / rep, a[None] / (2 * np.pi) * turns), -1) + np.random.default_rng(seed).random(2) * 5
    if layer == 'bark':
        uv = uv[..., ::-1]
    i, j = np.meshgrid(np.arange(k - 1), np.arange(sides), indexing='ij')
    q = i * (sides + 1) + j
    f = np.stack([q, q + 1, q + sides + 2, q + sides + 1], -1).reshape(-1, 4)
    g = Part(p.reshape(-1, 3), f, unit(dirs).reshape(-1, 3), uv.reshape(-1, 2), layer, tint)
    fix(g)
    out = [g]
    if caps:
        for e, sg in ((0, -1), (k - 1, 1)):
            ring = p[e, :-1]
            c = path[e]
            pts = np.vstack([c[None], ring])
            nn = np.broadcast_to(d[e] * sg, pts.shape)
            cu = np.vstack([[0.5, 0.5], np.column_stack([0.5 + 0.48 * np.cos(a[:-1]), 0.5 + 0.48 * np.sin(a[:-1])])])
            fc = np.array([[0, 1 + j, 1 + (j + 1) % sides] for j in range(sides)])
            lay = caps if isinstance(caps, str) else layer
            cap = Part(pts, fc, nn, cu if lay == 'rings' else cu * 2 * radius[e] / rep, lay, tint if lay != 'rings' else 1.0)
            out.append(fix(cap))
    return join(out)


def drill(part, at, r, lo, hi, sides=28):
    """鑽一個直的孔：圓柱裡面的面切掉，穿過邊緣的三角形沿著邊緣切開"""
    t = part.p[part.f]
    a, b = t.min(1), t.max(1)
    x, y = float(at[0]), float(at[1])
    hit = np.flatnonzero((a[:, 0] < x + r) & (b[:, 0] > x - r) & (a[:, 1] < y + r) & (b[:, 1] > y - r) & (a[:, 2] < hi) & (b[:, 2] > lo))
    if not len(hit):
        return part
    q = (np.arange(sides) + 0.5) / sides * 2 * np.pi
    n = np.column_stack([np.cos(q), np.sin(q), 0 * q])
    planes = [(m, m @ V(x, y, 0) + r * np.cos(np.pi / sides)) for m in n] + [(V(0, 0, 1), hi), (V(0, 0, -1), -lo)]
    gone, new = [], []
    for i in hit:
        rest, out = np.eye(3), []
        for m, d in planes:
            s = (rest @ t[i]) @ m - d           # 大於 0：在這一面的外面
            if (s >= -1e-9).all():
                rest = None                     # 沒有碰到這個孔
                break
            if (s <= 1e-9).all():
                continue
            in_, off = [], []
            for j in range(len(rest)):
                k = (j + 1) % len(rest)
                (in_ if s[j] <= 0 else off).append(rest[j])
                if (s[j] <= 0) != (s[k] <= 0):
                    c = rest[j] + (rest[k] - rest[j]) * s[j] / (s[j] - s[k])
                    in_.append(c)
                    off.append(c)
            out.append(np.array(off))
            rest = np.array(in_)
        if rest is None:
            continue
        gone.append(i)
        new += [(i, o) for o in out if len(o) > 2]
    if not gone:
        return part
    k = len(part.p)
    faces, src, add = [], [], {f: [] for f in part.FIELDS}
    for i, o in new:
        corner = part.f[i]
        for f in part.FIELDS:
            v = getattr(part, f)[corner]
            add[f].append(np.repeat(v[:1], len(o), 0) if f in ('layer', 'layer2', 'film') else np.tensordot(o, v, 1))
        faces += [(k, k + j, k + j + 1) for j in range(1, len(o) - 1)]
        src += [i] * (len(o) - 2)
        k += len(o)
    keep = np.ones(len(part.f), bool)
    keep[gone] = False
    for f in part.FIELDS:
        old = getattr(part, f)
        setattr(part, f, np.concatenate([old, *add[f]]).astype(old.dtype))
    src = np.array(src, int)
    part.f, part.chart, part.rank = np.concatenate([part.f[keep], np.array(faces, int).reshape(-1, 3)]), np.concatenate([part.chart[keep], part.chart[src]]), np.concatenate([part.rank[keep], part.rank[src]])
    return part


def fix(part):
    """面的方向跟法線對齊"""
    p, f = part.p, part.f
    g = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    flip = (g * part.n[f].sum(1)).sum(-1) < 0
    f[flip] = f[flip][:, ::-1]
    return part


def lathe(profile, sides=20, layer='wood', tint=1.0, angle=50.0, repeat=None, up=True):
    """繞 Z 軸轉一圈：`profile` 是 (半徑, 高度)，由下往上（反過來給會自己倒過來）。`up=None`：照給的順序，要看裡面的時候用"""
    pr = np.asarray(profile, float)
    if up and (((pr[1:, 0] + pr[:-1, 0]) / 2) ** 2 * np.diff(pr[:, 1])).sum() < 0:
        pr = pr[::-1]
    k = len(pr)
    a = np.linspace(0, 2 * np.pi, sides + 1)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pr, axis=0), axis=1))]
    rep = repeat or REPEAT[layer]
    # 剖面轉折太大的地方分成兩圈頂點
    seg = unit(np.diff(pr, axis=0))
    rows, nr = [], []
    for i in range(k):
        n0 = seg[i - 1] if i else seg[0]
        n1 = seg[i] if i < k - 1 else seg[-1]
        if (n0 * n1).sum() > np.cos(np.radians(angle)):
            m = unit(n0 + n1)
            rows.append(i), nr.append(m)
        else:
            rows += [i, i]
            nr += [n0, n1]
    rows, nr = np.array(rows), np.array(nr)
    p = np.stack([pr[rows, 0:1] * np.cos(a), pr[rows, 0:1] * np.sin(a), np.repeat(pr[rows, 1:2], len(a), 1)], -1)
    n = np.stack([nr[:, 1:2] * np.cos(a), nr[:, 1:2] * np.sin(a), np.repeat(-nr[:, 0:1], len(a), 1)], -1)
    around = max(1, round(2 * np.pi * pr[:, 0].max() / rep))
    uv = np.stack(np.broadcast_arrays(a[None] / (2 * np.pi) * around, s[rows][:, None] / rep), -1)
    if layer == 'wood':
        uv = uv[..., ::-1]
    i, j = np.meshgrid(np.flatnonzero(np.diff(rows)), np.arange(sides), indexing='ij')
    q = i * (sides + 1) + j
    f = np.stack([q, q + 1, q + sides + 2, q + sides + 1], -1).reshape(-1, 4)
    part = Part(p.reshape(-1, 3), f, unit(n.reshape(-1, 3)), uv.reshape(-1, 2), layer, tint)
    c = np.cross(part.p[part.f[:, 1]] - part.p[part.f[:, 0]], part.p[part.f[:, 2]] - part.p[part.f[:, 0]])
    part.only(np.linalg.norm(c, axis=1) > 1e-12)
    return fix(part) if up else part


def ico(level):
    """正二十面體細分的球"""
    t = (1 + 5**0.5) / 2
    p = unit(np.array([[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
                       [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]], float))
    f = np.array([[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6],
                  [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]])
    for _ in range(level):
        e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1)
        u, inv = np.unique(e, axis=0, return_inverse=True)
        inv = inv.reshape(-1) + len(p)
        m = len(f)
        p = np.vstack([p, unit(p[u].mean(1))])
        a, b, c = inv[:m], inv[m:2 * m], inv[2 * m:]
        f = np.concatenate([np.column_stack([f[:, 0], a, c]), np.column_stack([f[:, 1], b, a]), np.column_stack([f[:, 2], c, b]), np.column_stack([a, b, c])])
    return p, f


def rock(size, seed=0, level=2, cuts=14, layer='stone', tint='#ffffff', snow=0.9, angle=34):
    """石頭：一顆球被很多平面削過，稜角分明"""
    rng = np.random.default_rng(seed)
    p, f = ico(level)
    p = p * (1 + 0.16 * N0(p + seed * 3.1, 1.4))[:, None]
    for _ in range(cuts):
        n = unit(rng.normal(size=3))
        d = rng.uniform(0.62, 0.9)
        over = p @ n - d
        p = p - np.where(over > 0, over, 0)[:, None] * n
    p = p * np.asarray(size, float) * np.ones(3)
    part = mesh(p, f, layer, angle, hexa(tint) * rng.uniform(0.85, 1.1))
    part.dark(-size if np.ndim(size) == 0 else -size[2], (size if np.ndim(size) == 0 else size[2]) * 0.4, 0.3)
    return part.dust(snow, 0.45, 0.8, seed) if snow else part


# ── 曲面 ──
def surface(p, layer='snow', uv=None, tint=1.0, flip=False, **k):
    """(r, c, 3) 的格子變成平滑的面"""
    r, c, _ = p.shape
    i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
    q = i * c + j
    f = np.stack([q, q + 1, q + c + 1, q + c], -1).reshape(-1, 4)
    if flip:
        f = f[:, ::-1]
    pt = p.reshape(-1, 3)
    part = Part(pt, f, None, None, layer, tint, **k)
    if uv is None:
        # 照走過的距離攤平
        a = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=2).mean(1))]
        b = np.concatenate([np.zeros((r, 1)), np.cumsum(np.linalg.norm(np.diff(p, axis=1), axis=2), 1)], 1)
        b = b - b[:, -1:] / 2
        shift = (np.abs(pt[0]).sum() * 1.37) % 1.0
        uv = np.stack(np.broadcast_arrays(a[:, None], b), -1) / REPEAT[layer] + shift
    part.uv = np.asarray(uv, float).reshape(-1, 2)
    return part


def spline(points, n=None, step=0.3, closed=False):
    """通過每個點的平滑曲線，重新取樣成差不多等距"""
    q = np.asarray(points, float)
    if len(q) == 2 and not closed:
        k = n or max(2, int(np.ceil(np.linalg.norm(q[1] - q[0]) / step)) + 1)
        return q[0] + (q[1] - q[0]) * np.linspace(0, 1, k)[:, None]
    if closed:
        q = np.vstack([q[-1:], q, q[:2]])
    else:
        q = np.vstack([2 * q[0] - q[1], q, 2 * q[-1] - q[-2]])
    out = []
    for i in range(1, len(q) - 2):
        p0, p1, p2, p3 = q[i - 1:i + 3]
        # 向心的 Catmull-Rom：間距不平均也不會打結
        t0 = 0
        t1 = t0 + max(np.linalg.norm(p1 - p0), 1e-6) ** 0.5
        t2 = t1 + max(np.linalg.norm(p2 - p1), 1e-6) ** 0.5
        t3 = t2 + max(np.linalg.norm(p3 - p2), 1e-6) ** 0.5
        t = np.linspace(t1, t2, 33)[:-1, None]
        a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
        a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
        a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
        b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
        b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
        out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    out.append(q[-2][None])
    c = np.concatenate(out)
    return resample(c, n, step)


def resample(c, n=None, step=0.3):
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
    n = n or max(2, int(np.ceil(s[-1] / step)) + 1)
    t = np.linspace(0, s[-1], n)
    return np.column_stack([np.interp(t, s, c[:, i]) for i in range(c.shape[1])])


# ── 雪 ──
def pillow(a, b, width, thick=0.12, seed=0, up=(0, 0, 1), over=0.03, rows=7, step=0.3, droop=0.06, fade=True):
    """一條東西上面積的雪：從 a 到 b，中間厚、兩邊圓圓地垂下來，厚薄不一"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    path = a[None] + (b - a) * np.linspace(0, 1, max(3, int(np.linalg.norm(b - a) / step) + 1))[:, None]
    return snow_on(path, width, thick, seed, up, over, rows, droop, fade)


def snow_on(path, width, thick=0.12, seed=0, up=(0, 0, 1), over=0.03, rows=7, droop=0.06, fade=True, side=None):
    path = np.asarray(path, float)
    k = len(path)
    d, r, u = frames(path, up)
    if side is not None:
        r = np.asarray(side, float)
    u = np.broadcast_to(np.asarray(up, float), path.shape) if np.ndim(up) == 1 else np.asarray(up, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    t = np.linspace(-1, 1, rows)
    width = np.broadcast_to(np.asarray(width, float), (k,))
    lump = 1 + 0.45 * N0(np.column_stack([s * 0.9 + seed * 3.3, np.full(k, seed * 1.7), np.zeros(k)]), 1.0, 2)
    if fade:
        end = np.minimum(s, s[-1] - s)
        lump = lump * np.sqrt(np.clip(end / 0.22, 0.0, 1))
        lump[0] = lump[-1] = 0.02
    wave = 1 + 0.10 * N0(np.column_stack([s * 1.7 + seed, np.full(k, 5.0), np.zeros(k)]))
    lat = np.sign(t) * np.abs(t) ** 0.8
    # 側面的剖面：上面平、邊緣圓、最外面往下垂
    hgt = np.sqrt(np.maximum(1 - np.abs(t) ** 3.2, 0))
    x = lat[None] * ((width / 2 + over) * wave)[:, None]
    z = hgt[None] * (thick * lump)[:, None] - (np.abs(t) > 0.98)[None] * droop * lump[:, None]
    p = path[:, None] + r[:, None] * x[..., None] + u[:, None] * z[..., None]
    part = surface(p, 'snow')
    if part.n[len(part.n) // 2] @ u[len(u) // 2] < 0:
        part.f = part.f[:, ::-1]
        part.n = -part.n
    return part


def icicles(a, b, count, long=0.35, seed=0):
    """屋簷的冰柱"""
    rng = np.random.default_rng(seed)
    a, b = np.asarray(a, float), np.asarray(b, float)
    out = []
    for t in np.sort(rng.random(count)):
        l = long * rng.uniform(0.25, 1.0) * (0.5 + 0.5 * abs(np.sin(t * 9 + seed)))
        r = 0.012 + l * 0.055
        p = a + (b - a) * t
        z = np.array([0.02, -l * 0.35, -l])
        path = p + np.column_stack([rng.normal(0, 0.004, 3), rng.normal(0, 0.004, 3), z])
        out.append(tube(path, [r, r * 0.62, 0.002], 5, 'snow', hexa('#cfe4ee'), caps=None))
    return join(out)


# ── 平板 ──
def plate(shape, y0, y1, layer='wood', tint=1.0, angle=30.0, scale=1.0):
    """把 x-z 平面上的輪廓（shapely 的形狀，可以有洞）拉成一塊板子，從 `y0` 到 `y1`"""
    import mathutils.geometry as mg
    import shapely
    from mathutils import Vector
    P, F, k = [], [], 0
    for poly in getattr(shape, 'geoms', [shape]):
        poly = shapely.geometry.polygon.orient(poly)
        pts, cons = [], []
        for l in [poly.exterior, *poly.interiors]:
            q = np.array(l.coords)[:-1, :2]
            b = len(pts)
            pts += list(map(tuple, q))
            cons += [(b + i, b + (i + 1) % len(q)) for i in range(len(q))]
        co, _, faces, orig, _, _ = mg.delaunay_2d_cdt([Vector(q) for q in pts], cons, [], 0, 1e-6)
        new = {o: i for i, g in enumerate(orig) for o in g}
        cons = [(new[a], new[b]) for a, b in cons if new[a] != new[b]]
        co = np.array([tuple(q) for q in co])
        f = np.array([q for q in faces if len(q) == 3], int)
        mid = co[f].mean(1)
        f = f[shapely.contains_xy(poly, mid[:, 0], mid[:, 1])]
        a = co[f]
        area = (a[:, 1, 0] - a[:, 0, 0]) * (a[:, 2, 1] - a[:, 0, 1]) - (a[:, 1, 1] - a[:, 0, 1]) * (a[:, 2, 0] - a[:, 0, 0])
        f[area < 0] = f[area < 0][:, ::-1]          # x-z 平面上逆時針：朝 -y
        n = len(co)
        P += [np.column_stack([co[:, 0], np.full(n, y0), co[:, 1]]), np.column_stack([co[:, 0], np.full(n, y1), co[:, 1]])]
        F += [f + k, f[:, ::-1] + k + n]
        c = np.array(cons)
        F += [np.column_stack([c[:, 0], c[:, 0] + n, c[:, 1] + n]) + k, np.column_stack([c[:, 0], c[:, 1] + n, c[:, 1]]) + k]
        k += 2 * n
    return mesh(np.concatenate(P), np.concatenate(F), layer, angle, tint, scale)
