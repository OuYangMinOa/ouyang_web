"""球道：長條（沿著曲線掃出去）和一塊一塊的果嶺（輪廓加高低），接在一起之後沿著邊界砌矮牆。

畫面和碰撞用同一份面。表面種類的編號跟 `backend/golf/src/surface.rs` 一樣。
"""
import os

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon

import kit
from kit import REPEAT, V, chart, smooth, spline, unit

MATS = ['turf', 'ice', 'deep', 'wood', 'stone', 'curb', 'rail', 'spring', 'metal', 'rough', 'water', 'out', 'cup', 'key', 'lake', 'rice']
MAT = {n: i for i, n in enumerate(MATS)}
CUP_R = 0.27
CUP_DEEP = 0.42


DEBUG = bool(os.environ.get('GOLF_DEBUG'))


class Solid:
    """碰撞用的面"""

    def __init__(self):
        self.p, self.f, self.m, self.k = [], [], [], 0

    def add(self, p, f, mat):
        p, f = np.asarray(p, float).reshape(-1, 3), np.asarray(f, int)
        if not len(f):
            return
        if f.shape[1] == 4:
            f = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
        self.p.append(p), self.f.append(f + self.k)
        self.m.append(np.broadcast_to(np.asarray(MAT[mat] if isinstance(mat, str) else mat, np.uint8), (len(f),)))
        self.k += len(p)

    def welded(self, tol=1e-3):
        if not self.p:
            return np.zeros((0, 3)), np.zeros((0, 3), int), np.zeros(0, np.uint8)
        return weld(np.concatenate(self.p), np.concatenate(self.f), np.concatenate(self.m), tol)


def weld(p, f, m, tol=1e-3):
    """很近的點併成一個，去掉壓扁的面"""
    from scipy.spatial import cKDTree
    pairs = cKDTree(p).query_pairs(tol, output_type='ndarray')
    root = np.arange(len(p))
    if len(pairs):
        import scipy.sparse as sp
        g = sp.coo_matrix((np.ones(len(pairs)), pairs.T), shape=(len(p),) * 2)
        _, lab = sp.csgraph.connected_components(g, directed=False)
        _, first = np.unique(lab, return_index=True)
        root = first[lab]
    used, inv = np.unique(root, return_inverse=True)
    q, g = p[used], inv.reshape(-1)[f]
    ok = (g[:, 0] != g[:, 1]) & (g[:, 1] != g[:, 2]) & (g[:, 2] != g[:, 0])
    area = np.linalg.norm(np.cross(q[g[:, 1]] - q[g[:, 0]], q[g[:, 2]] - q[g[:, 0]]), axis=1)
    ok &= area > 1e-9
    return q, g[ok], m[ok]


def stitch(p, f, edges):
    """三角化會把幾乎在同一直線上的邊界點跳過去：把跳過的點補回那個三角形裡"""
    after, want = {}, set(edges)
    for a, b in edges:
        after[a] = b
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]).tolist()
    have = {(a, b) for a, b in e}
    out = []
    for tri in f.tolist():
        rest = [tri]
        for k in range(3):
            a, b = tri[k], tri[(k + 1) % 3]
            if (b, a) in have or (a, b) in want or (b, a) in want:
                continue
            chain = [a]
            while chain[-1] != b and chain[-1] in after and len(chain) < 40:
                chain.append(after[chain[-1]])
            if chain[-1] != b or len(chain) < 3:
                continue
            # 哪一片還留著這條邊
            i = next(i for i, t in enumerate(rest) if any((t[j], t[(j + 1) % 3]) == (a, b) for j in range(3)))
            t = rest.pop(i)
            c = next(v for v in t if v not in (a, b))
            rest += [[u, v, c] for u, v in zip(chain[:-1], chain[1:])]
        out += rest
    return np.array(out, int)


class Strip:
    """一段長條：`rings` 是 (r, c, 3)，沿著前進方向一圈一圈；c 從左到右"""

    def __init__(self, rings, mat, left, right, tint, chart_id, snow):
        self.rings, self.mat, self.left, self.right, self.tint, self.chart, self.snow = rings, mat, left, right, tint, chart_id, snow

    @property
    def start(self):
        return self.rings[0]

    @property
    def end(self):
        return self.rings[-1]


def flat_section(width, wide=None):
    """平的剖面：靠邊多兩排點，讓邊上的積雪有地方畫。`wide`：照這個寬度決定要不要多那兩排（整條要一樣）"""
    h = width / 2
    a, b = min(0.10, h * 0.2), min(0.38, h * 0.55)
    d = [-h, -h + a, -h + b, 0, h - b, h - a, h] if (width if wide is None else wide) > 1.4 else [-h, 0, h]
    return np.array(d), np.zeros(len(d))


def pipe_section(width, high, cols=17):
    """半管：寬 `width`、兩邊高 `high` 的圓弧"""
    h = width / 2
    r = (h * h + high * high) / (2 * high)
    a = np.arcsin(min(h / r, 1.0)) if high <= h else np.pi - np.arcsin(h / r)
    t = np.linspace(-a, a, cols)
    return r * np.sin(t), r * (1 - np.cos(t))


def gutter_section(width, high, flat=0.5, cols=6):
    """中間平、兩邊翹起來"""
    h = width / 2
    f = h * flat
    t = np.linspace(0, 1, cols + 1)[1:]
    side, up = f + (h - f) * np.sin(t * np.pi / 2), high * (1 - np.cos(t * np.pi / 2))
    return np.r_[-side[::-1], -f, f, side], np.r_[up[::-1], 0, 0, up]


def keyed(v, t):
    """固定的數字，或 ((位置 0～1, 數值)…) 平滑內插"""
    if np.ndim(v) == 0:
        return np.full(len(t), float(v))
    xs, ys = np.array(v, float).T
    i = np.clip(np.searchsorted(xs, t, 'right') - 1, 0, len(xs) - 2)
    k = np.clip((t - xs[i]) / (xs[i + 1] - xs[i]), 0, 1)
    k = k * k * (3 - 2 * k)
    return ys[i] + (ys[i + 1] - ys[i]) * k


def hem(part, cup=None, out=0.07, down=0.06):
    """球道的邊往外、往下多折一小段：邊是彎的、旁邊的石塊是直的，中間的縫才不會看到底下黑黑的"""
    e = np.concatenate([part.f[:, [0, 1]], part.f[:, [1, 2]], part.f[:, [2, 0]]])
    _, first, count = np.unique(np.sort(e, 1), axis=0, return_index=True, return_counts=True)
    first = first[count == 1]
    if cup is not None:
        first = first[np.linalg.norm(part.p[e[first]].mean(1) - np.asarray(cup, float), axis=1) > 0.4]        # 洞口那一圈不算
    e, tri = e[first], part.f[first % len(part.f)]
    used, at = np.unique(e, return_inverse=True)
    a, b = at.reshape(-1, 2).T
    d = part.p[used[b]] - part.p[used[a]]
    side = unit(np.column_stack([d[:, 1], -d[:, 0], 0 * d[:, 0]]) + 1e-12)
    way = np.zeros((len(used), 3))
    np.add.at(way, a, side)
    np.add.at(way, b, side)
    way = unit(way + 1e-12) * out
    # 貼圖照著旁邊那個三角形繼續延伸
    m, g = np.diff(part.p[tri][..., :2], axis=1), np.diff(part.uv[tri], axis=1)
    ok = np.abs(np.linalg.det(m)) > 1e-8
    slope = np.zeros((len(tri), 2, 2))
    slope[ok] = np.linalg.solve(m[ok], g[ok])
    each = np.zeros((len(used), 2, 2))
    np.add.at(each, a, slope)
    np.add.at(each, b, slope)
    each /= np.bincount(np.concatenate([a, b]), minlength=len(used))[:, None, None]
    k = len(used)
    q = part.copy()
    for name in kit.Part.FIELDS:
        v = getattr(part, name)[used]
        setattr(q, name, np.concatenate([v, v]))
    q.p[k:] += way - V(0, 0, down)
    q.uv[k:] += np.einsum('ki,kij->kj', way[:, :2], each)
    q.f = np.concatenate([np.column_stack([a + k, b + k, b]), np.column_stack([a + k, b, a])])
    q.chart = np.full(len(q.f), part.chart[0])
    q.rank = np.full(len(q.f), part.rank[0] - 0.5)
    return q


class Hole:
    def __init__(self, world, name, par, turf='#ffffff'):
        self.world, self.name, self.par = world, name, par
        self.turf = kit.hexa(turf) if isinstance(turf, str) else np.asarray(turf, float)
        self.pieces = []          # 還沒收邊的面：(點, 面, 材質, {邊: 樣式})
        self.wet = set()          # 第幾塊是湖和溪的水面：旁邊的地形不用讓開
        self.solid = Solid()
        self.movers, self.zones, self.guide = [], [], []
        self.cues, self.crop, self.tip = [], None, ''
        self.tee = self.cup = None
        self.pail = []
        self.yaw = 0.0
        self.show = []
        self.outlines = []        # 每一塊在平面上的範圍（地形要讓開）
        self.hollow = []          # 那幾塊中間挖掉的洞（水池、井）
        self.edges = []           # 收完邊的矮牆
        self.sky = 14.0           # 飛得比球道高這麼多公尺就算出界
        self.pitch = None         # 開打時鏡頭往下看幾弧度（沒寫就是一般的角度）

    def cue(self, name, at, half, yaw=0.0, shape='box', fx=None, size=None, **k):
        """球碰到會有反應的開關：機關、區域寫 `cue=名字` 就跟著它動。`least`、`most`：多快才算；`keep`：有球待在那裡就一直開著；`hush`：(另一個開關, 幾秒) 那個剛碰過的時候不算；
        `fx`：碰到的時候畫面和聲音要做什麼（前端 `toys.ts` 的 REACT），`size` 是給它的數字"""
        self.cues.append(dict(name=name, at=at, half=half, yaw=yaw, shape=shape, fx=fx, size=size, **k))
        return name

    # ── 長條 ──
    def strip(self, points, width=3.0, mat='turf', bank=0.0, section=None, step=0.34, left='stone', right='stone', tint=None,
              after=None, start=None, ground=True, snow=0.75, under=None, look=None, square=False):
        """沿著控制點 (x, y, z) 掃出一條球道。`after`：接在另一段的尾巴；`bank`：往右傾斜的角度（度）；
        `square`：第一圈從上面看是直的（一開始就往下的半管要接在一塊平面上的時候）"""
        pts = np.asarray(points, float)
        if after is not None:
            head = (after.end if isinstance(after, Strip) else np.asarray(after)).mean(0)
            pts = np.vstack([head, pts]) if np.linalg.norm(pts[0] - head) > 1e-6 else pts
        c = spline(pts, step=step) if len(pts) > 2 else spline(pts, step=step)
        k = len(c)
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
        t = s / s[-1]
        d = np.gradient(c, axis=0)
        if after is not None and isinstance(after, Strip):
            # 接頭的方向跟前一段一樣
            back = after.rings[-1].mean(0) - after.rings[-2].mean(0)
            d[0] = back / np.linalg.norm(back) * np.linalg.norm(d[0])
        flat = d * [1, 1, 0]
        r = unit(np.column_stack([flat[:, 1], -flat[:, 0], np.zeros(k)]))
        fwd = unit(d)
        up = unit(np.cross(r, fwd))
        b = np.radians(keyed(bank, t))[:, None]
        r2, u2 = r * np.cos(b) - up * np.sin(b), up * np.cos(b) + r * np.sin(b)
        w = keyed(width, t)
        rings = []
        for i in range(k):
            x, z = section(w[i], t[i]) if section else flat_section(w[i], w.min() if w.max() <= 1.4 or w.min() > 1.4 else 9.0)
            rings.append(c[i] + r2[i] * x[:, None] + u2[i] * z[:, None])
        rings = np.array(rings)
        if square:
            q = rings[0, :, :2]
            d0 = unit(q[-1] - q[0])
            rings[0, :, :2] = q[0] + ((q - q[0]) @ d0)[:, None] * d0
        if start is not None:
            rings[0] = start
        elif after is not None:
            e = after.end if isinstance(after, Strip) else np.asarray(after)
            if len(e) == rings.shape[1]:
                rings[0] = e
        st = Strip(rings, mat, left, right, tint, chart(), snow)
        st.look = look
        self.add_strip(st, ground, under)
        return st

    def add_strip(self, st, ground=True, under=None):
        g = st.rings
        r, c, _ = g.shape
        i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
        q = i * c + j
        # 左 → 右 是 c 的方向；從上面看要逆時針
        f = np.stack([q, q + 1, q + c + 1, q + c], -1).reshape(-1, 4)
        p = g.reshape(-1, 3)
        styles = {}
        side = lambda style, a: style((a + 0.5) / (r - 1)) if callable(style) else style
        for a in range(r - 1):
            styles[(a * c, (a + 1) * c)] = side(st.left, a)
            styles[(a * c + c - 1, (a + 1) * c + c - 1)] = side(st.right, a)
        self.pieces.append((p, f, st.mat, styles))
        long = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g.mean(1), axis=0), axis=1))]
        wide = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g[r // 2], axis=0), axis=1))]
        lm = np.stack(np.broadcast_arrays(long[:, None], wide[None]), -1).reshape(-1, 2)
        edge = np.minimum(wide, wide[-1] - wide)
        self.skin(p, f, st.mat, lm, st.chart, np.broadcast_to(edge, (r, c)).reshape(-1), st.tint, st.snow,
                  np.stack(np.broadcast_arrays((wide - wide[-1] / 2)[None], long[:, None]), -1).reshape(-1, 2), st.look)
        poly = Polygon(np.vstack([g[:, 0, :2], g[::-1, -1, :2]]))
        self.outlines.append((poly if poly.is_valid else poly.buffer(0), g.reshape(-1, 3), ground))
        if under:
            self.underside(st, under)

    def underside(self, st, under):
        """架空的球道：底板和側面。`under` 是（材質, 厚度）"""
        layer, thick = under
        g = st.rings
        rim = g[:, [0, -1]].copy()
        # 歪著的半管：管壁中段比邊緣還外面，側板要讓到它外面，不然會切進管子裡（冰面被擋住光，變成一格一格的黑影）
        way = rim[:, 1, :2] - rim[:, 0, :2]
        wide = np.linalg.norm(way, axis=1)
        way = way / wide[:, None]
        u = ((g[..., :2] - rim[:, :1, :2]) * way[:, None]).sum(-1)
        for k, far in enumerate((u.min(1), u.max(1) - wide)):
            if np.abs(far).max() > 0.003:
                rim[:, k, :2] += (far + np.sign(far) * 0.012 * smooth(0, 0.01, np.abs(far)))[:, None] * way
        lo = rim.copy()
        lo[..., 2] = g[..., 2].min(1)[:, None] - thick      # 翹起來的邊下面一樣包到底
        r = len(g)
        p = np.concatenate([rim[:, 0], lo[:, 0], lo[:, 1], rim[:, 1]])
        q = np.arange(r - 1)
        f = np.concatenate([np.column_stack([q + r * k, q + 1 + r * k, q + 1 + r * (k + 1), q + r * (k + 1)]) for k in range(3)])
        part = kit.mesh(p, f, layer, 50)
        # 朝外：下面朝下、側面朝外
        centre = g.mean(1)
        near = np.argmin(((part.p[:, None] - centre[None]) ** 2).sum(-1), 1)
        if (((part.p - centre[near] + V(0, 0, thick * 0.4)) * part.n).sum(-1) < 0).mean() > 0.5:
            part.f, part.n = part.f[:, ::-1], -part.n
        self.show.append(part.paint(0.8))
        # 朝外：從外面掉下來的球不會鑽進底板和球道中間。側面裡外都要：貼著半管外緣滾的球靠它擋著
        self.solid.add(p, np.concatenate([f, f[:r - 1, ::-1], f[2 * (r - 1):, ::-1]]), 'wood')

    def skin(self, p, f, mat, lm, chart_id, edge, tint, snow, uv, look=None):
        """球道表面的樣子。`look`：看起來是別種材質（結霜的木槽：滾起來像冰、看起來是木頭）；'none'：自己另外畫"""
        if look == 'none':
            return
        layer = look or {'turf': 'turf', 'ice': 'ice', 'deep': 'snow', 'wood': 'wood', 'stone': 'cobble', 'metal': 'metal', 'rough': 'sand',
                 'water': 'water', 'lake': 'water', 'rice': 'grass'}[mat]
        part = kit.Part(p, f, None, None, layer, 1.0, lm=lm, chart_id=chart_id, rank=1, dense=1.6)
        if layer in ('turf', 'wood'):
            part.uv = (uv if layer == 'turf' else uv[:, ::-1]) / REPEAT[layer]
        else:
            part.uv = part.p[:, :2] / REPEAT[layer]
        part.tint = part.tint * (self.turf if tint is None and mat == 'turf' else kit.hexa(tint) if isinstance(tint, str) else 1.0 if tint is None else np.asarray(tint, float))
        if layer == 'water':
            part.uv = np.full((len(part.p), 2), 0.5)
            part.mix = 1 - smooth(0, 0.8, edge)
            part.on_vertices()
        elif snow and (self.world.snowy or (self.world.moss and layer in ('cobble', 'stone'))):
            n = kit.N0(part.p, 0.9, 3)
            part.mix = np.clip(snow * (1 - smooth(0.02, 0.42, edge)) * (0.55 + 0.7 * n) + 0.1 * snow * n, 0, 1)
            if not self.world.snowy:
                part.mix *= self.world.moss
                part.layer2[:] = kit.LAYER[self.world.cover]
        self.show.append(kit.join([part, hem(part, self.cup)]) if layer in ('turf', 'sand', 'cobble', 'snow') else part)

    # ── 果嶺、廣場 ──
    def patch(self, shape, z=0.0, mat='turf', gates=(), cup=None, edge='stone', holes=(), fillet=0.5, grid=None, ground=True, tint=None,
              snow=0.75, reach=1.2, hole_edge=None, yaw=0.0, look=None, clear=0.6, dots=None):
        """一塊輪廓（shapely 的形狀）。`gates`：接上來的長條的頭或尾（那一圈點）；`z`：高度，或 (x, y) 的函數；`cup`：洞口 (x, y)；`dots`：裡面另外要取的點；`clear`：接頭兩旁往外多少公尺不能有這一塊的東西"""
        import mathutils.geometry as mg
        zf = z if callable(z) else lambda x, y: np.full(np.shape(x), float(z))
        gates = [np.asarray(g, float) for g in gates]
        body, outer = shape, []
        for g in gates:
            a, b = g[0, :2], g[-1, :2]
            mid, d = (a + b) / 2, unit(b - a)
            n = np.array([-d[1], d[0]])
            c = np.array(shape.representative_point().coords[0])
            n = n if (c - mid) @ n > 0 else -n
            body = body.union(Polygon([a, b, b + n * reach, a + n * reach]))
            outer.append(Polygon([a - d * clear, b + d * clear, b + d * clear - n * 1.5, a - d * clear - n * 1.5]))
        if fillet:
            body = body.buffer(fillet, quad_segs=6).buffer(-fillet, quad_segs=6)
        # 接頭那一條線的外面不要留東西，才接得起來
        for q, g in zip(outer, gates):
            if DEBUG:
                a, b = g[0, :2], g[-1, :2]
                lost = body.intersection(q).difference(LineString([a, b]).buffer(0.02)).difference(Polygon([a, b, *(np.array(q.exterior.coords)[2:4])]).buffer(0.25))
                for k in getattr(lost, 'geoms', [lost]):
                    if k.area > 0.02:
                        print(f'    {self.name}：接頭旁邊挖掉 {k.area:.2f} 平方公尺 [{k.centroid.x:.2f}, {float(np.max(zf(k.centroid.x, k.centroid.y))):.2f}, {-k.centroid.y:.2f}]')
            body = body.difference(q)
        for h in holes:
            body = body.difference(h)
        if body.geom_type != 'Polygon':
            body = max(body.geoms, key=lambda q: q.area)
        body = body.simplify(0.004)

        def snap(xy, g):
            """接頭的兩個端點一定要在輪廓上：靠近接頭的點拿掉，換成接頭自己的"""
            a, b = g[0, :2], g[-1, :2]
            seg = LineString([a, b])
            near = shapely.distance(shapely.points(xy), seg) < 0.09
            if near.all():
                return xy
            if near.any():
                first = next(i for i in range(len(xy)) if near[i] and not near[i - 1])
                xy, near = np.roll(xy, -first, 0), np.roll(near, -first)
                xy = xy[~near]
                before, rest = xy[-1], xy
            else:
                k = len(xy)
                gap = [shapely.LineString([xy[i], xy[(i + 1) % k]]).distance(seg.interpolate(0.5, True)) for i in range(k)]
                i = int(np.argmin(gap))
                if gap[i] > 0.09:
                    raise ValueError(f'{self.name}：接頭 {np.round(seg.centroid.coords[0], 2)} 沒有碰到這一塊')
                before, rest = xy[i], np.roll(xy, -(i + 1), 0)
            pair = [a, b] if np.linalg.norm(before - a) < np.linalg.norm(before - b) else [b, a]
            return np.vstack([pair, rest])

        def loop(line, kind):
            xy = np.array(line.coords)[:-1]
            if kind == 0:
                for g in gates:
                    xy = snap(xy, g)
            # 一圈逆時針；太長的邊切短
            out = []
            for i in range(len(xy)):
                a, b = xy[i], xy[(i + 1) % len(xy)]
                g = next((g for g in gates if kind == 0 and min(np.linalg.norm(a - g[0, :2]) + np.linalg.norm(b - g[-1, :2]),
                                                                 np.linalg.norm(a - g[-1, :2]) + np.linalg.norm(b - g[0, :2])) < 0.02), None)
                if g is not None:
                    q = g if np.linalg.norm(a - g[0, :2]) < 0.02 else g[::-1]
                    out += [(p[0], p[1], p[2], 1) for p in q[:-1]]
                    nxt = q[-1]
                    xy[(i + 1) % len(xy)] = nxt[:2]
                    fixed[tuple(np.round(nxt[:2], 6))] = nxt[2]
                else:
                    k = max(1, int(np.ceil(np.linalg.norm(b - a) / 0.5)))
                    for t in np.arange(k) / k:
                        q = a + (b - a) * t
                        out.append((q[0], q[1], None, 0))
            return out

        fixed = {}
        for g in gates:
            for q in g:
                fixed[tuple(np.round(q[:2], 6))] = q[2]
        pts, cons, style_of = [], [], []
        for kind, line in [(0, shapely.geometry.polygon.orient(body).exterior)] + [(1, h) for h in shapely.geometry.polygon.orient(body).interiors]:
            l = loop(line, kind)
            base = len(pts)
            for i, (x, y, zz, g) in enumerate(l):
                pts.append((x, y))
                cons.append((base + i, base + (i + 1) % len(l)))
                st = edge if kind == 0 else (hole_edge or edge)
                if callable(st) and not g:
                    u, v2 = l[i], l[(i + 1) % len(l)]
                    st = st((u[0] + v2[0]) / 2, (u[1] + v2[1]) / 2)
                style_of.append(None if g else st)
        n_edge = len(pts)
        # 裡面的點：靠邊兩圈（積雪）、需要高低的話再鋪一層格子
        inner = []
        for off in (0.10, 0.38):
            q = body.buffer(-off)
            for g in getattr(q, 'geoms', [q]):
                if not g.is_empty:
                    for line in [g.exterior, *g.interiors]:
                        m = max(6, int(line.length / 0.5))
                        inner += [line.interpolate(i / m, True).coords[0] for i in range(m)]
        if grid:
            x0, y0, x1, y1 = body.bounds
            gx, gy = np.meshgrid(np.arange(x0, x1, grid), np.arange(y0, y1, grid))
            gx = gx + (np.arange(gx.shape[0]) % 2)[:, None] * grid / 2
            keep = shapely.contains_xy(body.buffer(-0.45), gx, gy)
            inner += list(zip(gx[keep], gy[keep]))
        if dots is not None:
            # 地上有小東西的地方另外指定要取哪些點，格子太粗會變成一個一個尖尖的缺口
            dots = np.asarray(dots, float)
            near = shapely.distance(shapely.points(np.array(inner)), shapely.MultiPoint(dots)) < 0.12
            inner = [q for q, n in zip(inner, near) if not n] + [tuple(q) for q in dots[shapely.contains_xy(body.buffer(-0.12), dots[:, 0], dots[:, 1])]]
        if cup is not None:
            cup = np.asarray(cup, float)
            a = np.arange(28) / 28 * 2 * np.pi
            rim = [tuple(cup + CUP_R * V(np.cos(q), np.sin(q))) for q in a]
            inner = [q for q in inner if np.hypot(q[0] - cup[0], q[1] - cup[1]) > CUP_R * 1.35]
            for rr in (1.6, 2.4):
                inner += [tuple(cup + CUP_R * rr * V(np.cos(q + 0.1), np.sin(q + 0.1))) for q in a[::2]]
            cons += [(n_edge + i, n_edge + (i + 1) % 28) for i in range(28)]
            pts += rim
        # 稍微抖一下：剛好排成直線的點會三角化出沒有面積的面
        inner = np.array(inner, float).reshape(-1, 2)
        pts += list(map(tuple, inner + np.random.default_rng(len(inner)).uniform(-0.006, 0.006, inner.shape)))
        from mathutils import Vector
        co, _, faces, orig, _, _ = mg.delaunay_2d_cdt([Vector(q) for q in pts], cons, [], 0, 1e-5)
        co = np.array([tuple(q) for q in co])
        f = np.array([q for q in faces if len(q) == 3], int)
        mid = co[f].mean(1)
        ok = shapely.contains_xy(body, mid[:, 0], mid[:, 1])
        if cup is not None:
            ok &= np.hypot(*(mid - cup).T) > CUP_R * 0.985
        f = f[ok]
        a = co[f]
        area = (a[:, 1, 0] - a[:, 0, 0]) * (a[:, 2, 1] - a[:, 0, 1]) - (a[:, 1, 1] - a[:, 0, 1]) * (a[:, 2, 0] - a[:, 0, 0])
        f[area < 0] = f[area < 0][:, ::-1]
        new = {q: i for i, o in enumerate(orig) for q in o}
        rim = np.zeros(len(co), bool)
        rim[[new[q] for q in range(n_edge) if q in new]] = True
        side = np.linalg.norm(co[f] - co[np.roll(f, -1, 1)], axis=-1).max(1)
        thin = (np.abs(area) / side < 2e-3) & rim[f].all(1)
        f = f[~thin & (np.abs(area) > 1e-9)]
        f = stitch(co, f, [(new[u], new[v]) for u, v in cons if u in new and v in new])
        h = np.asarray(zf(co[:, 0], co[:, 1]), float) * np.ones(len(co))
        if fixed:
            # 接頭的點高度跟長條一樣。三角化出來的座標只有單精度，用距離找
            q = np.array(list(fixed))
            off = np.linalg.norm(co[:, None] - q[None], axis=-1)
            hit = off.min(1) < 2e-4
            h[hit] = np.array(list(fixed.values()))[off[hit].argmin(1)]
        if cup is not None:
            # 洞口的邊一定是平的
            r = np.hypot(*(co - cup).T)
            level = float(np.mean(zf(np.array([cup[0]]), np.array([cup[1]]))))
            h = np.where(r < CUP_R * 1.05, level, h)
            self.cup = V(cup[0], cup[1], level)
        p = np.column_stack([co, h])
        # 接頭歪一點點就會多出直立的薄片，球會一頭撞上去：讓那一條長條加上 square=True
        a = p[f]
        flat = np.abs((a[:, 1, 0] - a[:, 0, 0]) * (a[:, 2, 1] - a[:, 0, 1]) - (a[:, 1, 1] - a[:, 0, 1]) * (a[:, 2, 0] - a[:, 0, 0]))
        long = np.linalg.norm(co[f] - co[np.roll(f, -1, 1)], axis=-1).max(1)
        wall = (flat / long < 2e-3) & (long > 0.15) & (np.ptp(a[..., 2], axis=1) > 0.012)
        if wall.any():
            raise ValueError(f'{self.name}：{int(wall.sum())} 片直立的薄片在 {a[wall].mean((0, 1)).round(2)}')
        # 哪一條邊是什麼樣式：用原本的輪廓找
        styles = {}
        for (u, v), st in zip(cons[:n_edge], style_of):
            if u in new and v in new:
                styles[(new[u], new[v])] = st
        if ground is None:
            self.wet.add(len(self.pieces))
        self.pieces.append((p, f, mat, styles))
        # 離矮牆多遠（接頭那幾條不算，積雪才不會橫在球道中間）
        wall = body.boundary
        for g in gates:
            wall = wall.difference(LineString([g[0, :2], g[-1, :2]]).buffer(0.03))
        dist = shapely.distance(shapely.points(co), wall if not wall.is_empty else body.boundary)
        c, s = np.cos(yaw), np.sin(yaw)
        o = np.array(body.centroid.coords[0]) if not gates else gates[0].mean(0)[:2]
        uv = (co - o) @ np.array([[c, -s], [s, c]])
        self.skin(p, f, mat, co, chart(), dist, tint, snow, uv, look)
        self.outlines.append((Polygon(body.exterior), p, ground))
        self.hollow += [Polygon(q) for q in body.interiors]
        if cup is not None:
            self.make_cup()
        return p

    def make_cup(self):
        c = self.cup
        a = np.linspace(0, 2 * np.pi, 29)
        ring = np.column_stack([np.cos(a), np.sin(a)]) * CUP_R
        top = np.column_stack([ring + c[:2], np.full(29, c[2])])
        low = top - V(0, 0, CUP_DEEP)
        q = np.arange(28)
        wall = np.column_stack([q, q + 1, q + 30, q + 29])
        p = np.vstack([top, low])
        self.solid.add(p, wall, 'cup')
        bottom = np.vstack([low[:-1], c - V(0, 0, CUP_DEEP)])
        self.solid.add(bottom, np.column_stack([q, (q + 1) % 28, np.full(28, 28)]), 'cup')
        # 看得到的：白色的杯子。邊數比碰撞多一倍，近看才夠圓
        k = 56
        a = np.linspace(0, 2 * np.pi, k + 1)
        ring = np.column_stack([np.cos(a), np.sin(a)]) * CUP_R
        q = np.arange(k)
        wall = np.column_stack([q, q + 1, q + k + 2, q + k + 1])
        p = np.vstack([np.column_stack([ring + c[:2], np.full(k + 1, z)]) for z in (c[2], c[2] - CUP_DEEP)])
        bottom = np.vstack([p[k + 1:-1], c - V(0, 0, CUP_DEEP)])
        n = np.vstack([np.column_stack([-np.cos(a), -np.sin(a), 0 * a])] * 2)
        cup = kit.Part(p, wall, n, np.column_stack([np.r_[a, a], np.r_[0 * a, 0 * a + 1]]), 'clay', kit.hexa('#e8ecee'))
        cup.tint[k + 1:] *= 0.28
        base = kit.Part(bottom, np.column_stack([q, (q + 1) % k, np.full(k, k)]), np.tile(V(0, 0, 1), (k + 1, 1)), bottom[:, :2], 'clay', kit.hexa('#e8ecee') * 0.2)
        rim = kit.tube(np.column_stack([ring * 1.02 + c[:2], np.full(k + 1, c[2] + 0.002)]), 0.013, 8, 'clay', kit.hexa('#f3efe6'), caps=None)
        # 架高的果嶺從底下看得到杯子的外面
        shell = kit.Part(p + np.column_stack([n[:, :2] * -0.012, 0 * p[:, 2] - 0.006]), wall, -n, None, 'metal', 0.5)
        under = kit.Part(bottom - V(0, 0, 0.012), base.f.copy(), np.tile(V(0, 0, -1), (k + 1, 1)), bottom[:, :2], 'metal', 0.5)
        self.pail = [kit.fix(cup), kit.fix(base), rim, kit.fix(shell), kit.fix(under)]

    # ── 收邊 ──
    def finish(self, styles):
        """把每一塊接起來，沿著邊界砌矮牆。`styles`：名字 → 函數(hole, 路徑, 往外, 往上, 是不是一圈)"""
        d = np.asarray(self.guide[1], float) - np.asarray(self.guide[0], float)
        self.yaw = float(np.arctan2(-d[0], d[1]))
        S = Solid()
        tags = []
        base = 0
        for p, f, mat, st in self.pieces:
            S.add(p, f, mat)
            tags += [(a + base, b + base, s) for (a, b), s in st.items()]
            base += len(p)
        raw = np.concatenate(S.p)
        p, f, m = S.welded()
        from scipy.spatial import cKDTree
        where = cKDTree(p).query(raw)[1]
        style = {}
        for a, b, s in tags:
            a, b = where[a], where[b]
            style[(a, b)] = style[(b, a)] = s
        self.solid.add(p, f, m)
        self.floor = (p, f, m)
        edge = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
        have = set(map(tuple, edge.tolist()))
        alone = [(a, b) for a, b in edge.tolist() if (b, a) not in have]
        normal = kit.vertex_normals(p, f)
        # 邊界的下一段：繞著這一點走過相連的面。兩塊只碰到一個角的地方有兩條邊界穿過同一點，不能只記「這一點接到哪一點」
        after = {e: (b, c) for a, b, c in f.tolist() for e, b, c in (((a, b), b, c), ((b, c), c, a), ((c, a), a, b))}

        def follow(e):
            n = after.get(e)
            for _ in range(99):
                if not n or (n[1], n[0]) not in after:
                    break
                n = after[(n[1], n[0])]
            return n

        rim = set()
        if self.cup is not None:
            rim = {a for a, _ in alone if np.hypot(*(p[a, :2] - self.cup[:2])) < CUP_R * 1.1 and abs(p[a, 2] - self.cup[2]) < 0.05}
        seen = set()
        # 沒有封閉的邊界要從頭開始走，不然前後兩半接不起來、中間少一段牆
        into = {b for _, b in alone}
        for a0, b0 in [e for e in alone if e[0] not in into] + alone:
            if (a0, b0) in seen or a0 in rim:
                continue
            loop, e = [], (a0, b0)
            while e and e not in seen:
                seen.add(e)
                loop.append(e[0])
                e, last = follow(e), e
            closed = e == (a0, b0)
            if not closed:
                loop.append(last[1])
            k = len(loop)
            names = [style.get((loop[i], loop[(i + 1) % k])) for i in range(k if closed else k - 1)]
            if closed and len(set(names)) > 1:
                turn = next(i for i in range(k) if names[i] != names[i - 1])
                loop, names = loop[turn:] + loop[:turn], names[turn:] + names[:turn]
            i = 0
            while i < len(names):
                j = i
                while j < len(names) and names[j] == names[i]:
                    j += 1
                ids = [loop[q % k] for q in range(i, j + 1)]
                if names[i] and len(ids) > 1:
                    ring = closed and i == 0 and j == len(names)
                    self.rim(styles[names[i]], p[ids], normal[ids], ring)
                i = j

    def rim(self, make, path, normal, ring):
        d = np.diff(path, axis=0)
        t = unit(d)
        k = len(path)
        a = np.vstack([t[-1:] if ring else t[:1], t])
        b = np.vstack([t, t[:1] if ring else t[-1:]])
        o1, o2 = unit(np.cross(a, normal)), unit(np.cross(b, normal))
        o = unit(o1 + o2)
        scale = 1 / np.maximum((o * o1).sum(-1), 0.55)
        make(self, path, o * scale[:, None], normal, ring)

    def curb_solid(self, path, out, up, ring, high, thick, skirt=0.5, mat='curb', slope=0.0, down=None):
        """矮牆的碰撞：裡面、上面、外面；`slope`：裡面那一側往外斜多少；`down`：外面那一側往哪邊垂下去（沒給就是直直往下）"""
        rows = [path, path + up * high + out * slope, path + up * high + out * (thick + slope), path + out * (thick + slope) - (V(0, 0, 1) if down is None else down) * skirt]
        p = np.concatenate(rows)
        k = len(path)
        q = np.arange(k - 1)
        f = np.concatenate([np.column_stack([q + k * r, q + k * (r + 1), q + 1 + k * (r + 1), q + 1 + k * r]) for r in range(3)])
        self.solid.add(p, f, mat)
        if not ring:
            for e, flip in ((0, True), (k - 1, False)):          # 兩端的端面朝外
                g = np.array([[e, e + k, e + 2 * k], [e, e + 2 * k, e + 3 * k]])
                self.solid.add(p, g[:, ::-1] if flip else g, mat)

    # ── 障礙物 ──
    def stand(self, part, lo=None, hi=None, mat='wood', yaw=0.0, at=(0, 0, 0)):
        """放一個看得到的東西，碰撞用一個方塊"""
        self.show.append(part)
        if lo is not None:
            c = kit.corners(lo, hi)
            m = kit.rot(yaw)
            c = c @ m.T + np.asarray(at, float)
            f = np.array([[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]])
            self.solid.add(c, f, mat)

    def round_solid(self, at, r, high, mat='wood', sides=20, top=None, low=0.3):
        """圓柱的碰撞；`top`：上面的半徑（錐形）"""
        a = np.arange(sides) / sides * 2 * np.pi
        at = np.asarray(at, float)
        ring = np.column_stack([np.cos(a), np.sin(a)])
        top = r if top is None else top
        lo = np.column_stack([ring * r + at[:2], np.full(sides, at[2] - low)])
        hi = np.column_stack([ring * top + at[:2], np.full(sides, at[2] + high)])
        q = np.arange(sides)
        n = (q + 1) % sides
        self.solid.add(np.vstack([lo, hi, at + V(0, 0, high)]), np.concatenate([
            np.column_stack([q, n, n + sides]), np.column_stack([q, n + sides, q + sides]),
            np.column_stack([q + sides, n + sides, np.full(sides, 2 * sides)])]), mat)
