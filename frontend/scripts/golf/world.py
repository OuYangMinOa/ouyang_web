"""一張地圖：很多洞、一片配合球道的地形、房子和樹；排光照貼圖、用 Cycles 烘光、匯出給遊戲。

輸出（`src/games/minigolf/maps/<名字>/`）：
  course.bin  物理（同一份也放到 backend/golf/maps/<名字>.bin）
  world.bin   場景的網格，格式見 `save`
  light.webp  光照貼圖：天空和反彈的光（開根號存）　sun.webp  太陽照不照得到
"""
import json
import pathlib
import struct
import time

import numpy as np
import shapely
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

import course
import curbs
import kit
import lane
from kit import LAYERS, REPEAT, Part, V, chart, join, smooth, unit

HERE = pathlib.Path(__file__).resolve().parent
MAPS = HERE.parents[1] / 'src' / 'games' / 'minigolf' / 'maps'
CACHE = HERE.parents[1] / 'node_modules' / '.cache' / 'golf'
SERVER = HERE.parents[2] / 'backend' / 'golf' / 'maps'
# 光照貼圖存的最大值：開根號之後放進 0～1
RANGE = 4.0
# 樹的光在哪幾個方向量：先朝太陽，剛好在房子裡再換
SIDES = (0.0, 0.8, -0.8, 1.7, -1.7, np.pi)


def log(*a):
    print(f'{time.perf_counter() - T0:6.1f}s', *a, flush=True)


T0 = time.perf_counter()


class World:
    def __init__(self, name, base=None, size=((-60, -60), (60, 60)), cell=0.8):
        """`base(x, y)`：沒有球道的時候地形多高"""
        self.name, self.size, self.cell = name, np.array(size, float), cell
        self.base = base or (lambda x, y: np.zeros_like(x))
        self.holes, self.parts = [], []
        self.pads = []            # 房子底下要平：(x, y, 半徑, 高度)
        self.bodies = []          # 房子的身體，見 `body`
        self.paths = []           # 石板路：(shapely 形狀, 濃度)
        self.kinds, self.trees = {}, []      # 一種樹一個模型，放很多棵：(種類, x, y, z, 轉, 大小)
        self.marks = []           # 煙、燈：給遊戲做特效的點
        self.ground_layers = ('cliff', 'cobble')
        self.styles = dict(curbs.STYLES)
        self.head = {}
        self.later = []           # 等地形算好才放的東西
        self.carve = []           # 挖下去的地方（水溝）：(shapely 形狀, 最高到哪)
        self.pits = []            # 四面有牆的坑：一樣的寫法，但是外面的地一路平到牆邊
        self.low = None           # 物理用的地面高度，沒有就用 `Z`
        self.void = False         # 在太空：沒有地面，掉下去就一直掉到出界
        self.blocks = []          # 室內的家具：(x0, x1, y0, y1, 多高)，物理當成實心的方塊
        self.bare = []            # 球道翹起來、從旁邊看得到底下的地方（shapely 形狀）：蓋住的地形照樣要畫
        self.beds = []            # 地形要貼著的路（鐵軌、小徑）：(shapely 形狀, 路上的點)，地面照樣看得到
        self.snowy = True
        self.cover = 'snow'       # 地上蓋的是什麼：雪、草、沙
        self.rough = 0.0          # 泥土、石頭從草地裡露出來多少
        self.moss = 0.0           # 沒有雪的地圖：石頭上長多少青苔
        self.tune = {}            # 給 `stage.TUNE`
        self.shores = []          # 湖和溪：(水面的形狀, 水面多高)，岸邊的地墊到跟水面一樣高
        self.shore = None         # 海邊的地圖：(低於這裡是沙灘, 高於這裡是草地)
        self.cling = 0.75         # 法線的 z 低於這個的沙灘變成岩石（越小、沙子可以待在越陡的地方）
        self.sea = None           # 海面多高：水底下的地形不用畫
        self.bank = None          # 球道旁邊幾公尺內的土坡最多比球道高多少、再出去每公尺可以多高：站在山腳下推桿，鏡頭才不會埋進山裡
        self.sand = V(1.08, 1.20, 1.72)      # 沙子的顏色倍數（貼圖本身偏橘）
        self.paint = None         # 地形再上一次色（火山灰、岩漿旁邊）：(零件, 點, 0 草地或岩石／1 路或沙灘)

    # ── 放東西 ──
    def add(self, *parts):
        self.parts += list(kit.flat(parts))

    def pad(self, x, y, r, z):
        self.pads.append((x, y, r, z))

    def body(self, at, yaw, L, D, high, ridge):
        """球道旁邊的房子：鏡頭不能鑽進去，飛出去的球撞到牆會彈開。`high` 是牆多高，屋脊（沿著 L 的方向）再高 `ridge`"""
        a, b = L / 2, D / 2
        p = np.array([(-a, -b, -1), (a, -b, -1), (a, b, -1), (-a, b, -1), (-a, -b, high), (a, -b, high), (a, b, high), (-a, b, high), (-a, 0, high + ridge), (a, 0, high + ridge)])
        self.bodies.append(p @ kit.rot(yaw).T + np.asarray(at, float))

    def place(self, part, x, y, yaw=0.0, z=None, s=1.0, pad=None, sink=0.0, fresh=True):
        """放一個零件在地形上。`pad`：把底下弄平的半徑"""
        part = join(part) if not isinstance(part, Part) else part
        z = float(self.base(np.array([x], float), np.array([y], float))[0]) if z is None else z
        if pad:
            self.pad(x, y, pad, z)
        self.parts.append(part.put((x, y, z - sink), yaw, s))
        return z

    # ── 地形 ──
    def solve(self):
        """地形順著球道和房子的高度，往外慢慢回到原本的山坡"""
        import scipy.sparse as sp
        from scipy.sparse.linalg import spsolve
        (x0, y0), (x1, y1) = self.size
        nx, ny = int(round((x1 - x0) / self.cell)) + 1, int(round((y1 - y0) / self.cell)) + 1
        xs, ys = np.linspace(x0, x1, nx), np.linspace(y0, y1, ny)
        X, Y = np.meshgrid(xs, ys)
        B = self.base(X, Y)
        want = np.full(X.shape, np.nan)
        cap = np.full(X.shape, np.inf)
        near = np.full(X.shape, 99.0)
        for h in self.holes:
            for poly, pts, ground in h.outlines:
                grown = poly.buffer(0.85)
                a, b, c, d = grown.bounds
                box = (X >= a) & (X <= c) & (Y >= b) & (Y <= d)
                if not box.any():
                    continue
                inside = np.zeros_like(box)
                inside[box] = shapely.contains_xy(grown, X[box], Y[box])
                from scipy.spatial import cKDTree
                ii = np.nonzero(inside)
                if not len(ii[0]):
                    continue
                dist, idx = cKDTree(pts[:, :2]).query(np.column_stack([X[ii], Y[ii]]), k=min(3, len(pts)))
                w = 1 / (dist + 0.05) ** 2
                z = (pts[idx, 2] * w).sum(1) / w.sum(1)
                if ground:
                    want[ii] = np.where(np.isnan(want[ii]), z - 0.16, np.minimum(want[ii], z - 0.16))
                    near[ii] = 0
                elif ground is not None:          # `None` 是水面：湖底怎麼樣都行
                    cap[ii] = np.minimum(cap[ii], z - (0.55 if ground is False else ground))
        ours, roof = ~np.isnan(want), cap.copy()
        for shape, pts in self.beds:
            from scipy.spatial import cKDTree
            ii = np.nonzero(shapely.contains_xy(shape, X, Y) & np.isnan(want))
            if len(ii[0]):
                dist, idx = cKDTree(np.asarray(pts)[:, :2]).query(np.column_stack([X[ii], Y[ii]]), k=2)
                k = 1 / (dist + 0.05) ** 2
                want[ii] = (np.asarray(pts)[idx, 2] * k).sum(1) / k.sum(1)
        for shape, z in self.carve:
            cap = np.where(shapely.contains_xy(shape, X, Y), np.minimum(cap, z), cap)
        for h in self.holes if self.bank else ():
            reach, high, steep = self.bank
            for poly, pts, ground in h.outlines:
                a, b, c, d = poly.bounds
                more = reach + 4.0
                i, j = np.nonzero((X > a - more) & (X < c + more) & (Y > b - more) & (Y < d + more) & np.isnan(want))
                away = shapely.distance(poly, shapely.points(X[i, j], Y[i, j]))
                ok = (away < more) & ((away > 0) | (ground is not None))
                i, j, away = i[ok], j[ok], away[ok]
                if len(i):
                    from scipy.spatial import cKDTree
                    # 隧道、管子的邊緣比中間高：從附近最低的地方算起
                    z = np.array([pts[q, 2].min() for q in cKDTree(pts[:, :2]).query_ball_point(np.column_stack([X[i, j], Y[i, j]]), away + 2.2)])
                    cap[i, j] = np.minimum(cap[i, j], z + high + steep * np.maximum(away - reach, 0))
        for x, y, r, z in self.pads:
            m = np.hypot(X - x, Y - y) < r
            want[m & np.isnan(want)] = z
        c = want - B
        fixed = ~np.isnan(want)
        n = X.size
        idx = np.arange(n).reshape(X.shape)
        reach = (9.0 / self.cell) ** 2
        rows, cols, vals = [], [], []
        for a, b in ((idx[:, :-1], idx[:, 1:]), (idx[:-1], idx[1:])):
            for p, q in ((a, b), (b, a)):
                rows.append(p.ravel()), cols.append(q.ravel()), vals.append(np.full(p.size, -1.0))
        A = sp.coo_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n)).tocsr()
        A = A + sp.diags(-np.asarray(A.sum(1)).ravel() + 1 / reach)
        free = ~fixed.ravel()
        known = np.where(fixed, np.nan_to_num(c), 0).ravel()
        sol = known.copy()
        sol[free] = spsolve(A[free][:, free].tocsc(), -(A[free][:, ~free] @ known[~free]))
        solved = B + sol.reshape(X.shape)
        from scipy.ndimage import distance_transform_edt, gaussian_filter
        far = distance_transform_edt(~fixed) * self.cell
        bumps = smooth(0.4, 5, far) * (0.10 * kit.N0(np.stack([X, Y], -1), 0.45, 3) + 0.25 * kit.N0(np.stack([X, Y], -1), 0.09, 2))

        def cut(cap):
            over = solved > cap
            Z = np.where(over, cap, solved)
            if over.any():
                # 架空的球道底下挖低，邊緣抹平
                soft = gaussian_filter(Z, 1.6)
                band = distance_transform_edt(~over) < 4
                Z = np.where(band & ~fixed, np.minimum(soft, cap), Z)
            Z = Z + bumps
            for shape, z in self.shores:
                # 水底離岸越遠越深（水線才是平順的）；岸上墊得比水面高一點，再往外慢慢接回原本的坡。球道和球道底下不動
                away = np.where(shapely.contains_xy(shape, X, Y), -1, 1) * shapely.distance(shapely.points(X, Y), shape.boundary)
                bed = z + np.clip(0.12 + 0.6 * (away - 0.3), -1.3, 0.12 - 0.45 * np.maximum(away - 2.2, 0))
                Z = np.where(ours, Z, np.minimum(np.where(away < 0.3, bed, np.maximum(Z, bed)), roof))
            return Z
        self.X, self.Y, self.far = X, Y, far
        # 物理的地面格子很粗，坑的四周要一起挖低才不會伸進坑裡；看得到的地形在 `terrain` 貼齊坑的邊緣
        self.whole = self.Z = self.low = cut(cap)
        if self.pits:
            dug = [(shapely.contains_xy(shape, X, Y), z) for shape, z in self.pits]
            self.Z = np.minimum.reduce([self.whole] + [np.where(m, z, np.inf) for m, z in dug])
            self.low = cut(np.minimum.reduce([cap] + [np.where(m, z, np.inf) for m, z in dug]))
        self.duck()

    def duck(self):
        """草地不能從球道中間冒出來（有的球道中間比兩邊低，地形又有起伏）：高出多少，那一格就壓低多少"""
        (x0, y0), (x1, y1) = self.size
        part = np.array([(a, b, 4 - a - b) for a in range(5) for b in range(5 - a)]) / 4
        pts = [np.zeros((0, 3))]
        for h in self.holes:
            for k, (p, f, *_) in enumerate(h.pieces):
                if k in h.wet:
                    continue
                t = p[np.vstack([f[:, [0, 1, 2]], f[:, [0, 2, 3]]]) if f.shape[1] == 4 else f]
                pts.append(np.einsum('kc,ncd->nkd', part, t).reshape(-1, 3))
        pts = np.concatenate(pts)
        r, c = self.X.shape
        i, j = (np.clip(((pts[:, k] - o) / self.cell).astype(int), 0, n - 2) for k, o, n in ((1, y0, r), (0, x0, c)))
        for z in {id(f): f for f in (self.whole, self.Z, self.low)}.values():
            was = z.copy()
            for _ in range(6):
                over = self.height(pts[:, 0], pts[:, 1], z) - pts[:, 2]
                hit = (over > -0.05) & (over < 0.6)
                drop = np.zeros_like(z)
                for a in (0, 1):
                    for b in (0, 1):
                        np.maximum.at(drop, (i[hit] + a, j[hit] + b), over[hit] + 0.08)
                z -= drop
            log('地形讓開球道', int((z < was - 1e-6).sum()), '點，最多', round(float((was - z).max()), 2), '公尺')

    def blocked(self, at, top):
        """從 `top` 往下立一根柱子，會不會穿過別的球道（自己繞一圈疊在底下的也算）"""
        q = shapely.Point(at[0], at[1])
        for h in self.holes:
            for poly, pts, _ in h.outlines:
                d = np.hypot(pts[:, 0] - at[0], pts[:, 1] - at[1])
                if (pts[d < 0.5, 2] < top - 0.45).any() or poly.distance(q) < 0.55 and np.median(pts[np.argsort(d)[:4], 2]) < top - 0.45:
                    return True
        return False

    def settle(self):
        """地形算好之後放柱子、架子"""
        for make in self.later:
            make()

    def height(self, x, y, field=None):
        """地形的高度（要先 `solve`）"""
        from scipy.ndimage import map_coordinates
        (x0, y0), (x1, y1) = self.size
        r, c = self.X.shape
        x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
        z = map_coordinates(self.Z if field is None else field, [(y.ravel() - y0) / (y1 - y0) * (r - 1), (x.ravel() - x0) / (x1 - x0) * (c - 1)], order=1, mode='nearest')
        return z.reshape(x.shape) if x.ndim else float(z[0])

    def terrain(self):
        """地形的網格：整片是雪，陡的地方露出岩石、路上是石板；球道底下不用畫"""
        X, Y, Z = self.X.copy(), self.Y.copy(), self.Z.copy()
        r, c = X.shape
        n = kit.surface(np.stack([X, Y, Z], -1), 'cliff').n.reshape(r, c, 3)
        if self.pits:
            flat = kit.surface(np.stack([X, Y, self.whole], -1), 'cliff').n.reshape(r, c, 3)
            for shape, _ in self.pits:
                # 離坑邊不到半格的點移到邊上，高度和外面的地一樣
                ii = np.nonzero(shapely.distance(shapely.points(X, Y), shape.exterior) < self.cell * 0.5)
                q = shapely.get_coordinates(shapely.line_interpolate_point(shape.exterior, shapely.line_locate_point(shape.exterior, shapely.points(X[ii], Y[ii]))))
                X[ii], Y[ii], Z[ii], n[ii] = q[:, 0], q[:, 1], self.height(*q.T, self.whole), flat[ii]
        p = np.stack([X, Y, Z], -1)
        i, j = np.meshgrid(np.arange(r - 1), np.arange(c - 1), indexing='ij')
        mid = np.stack([X[:-1, :-1] + self.cell / 2, Y[:-1, :-1] + self.cell / 2], -1)
        under = np.zeros((r - 1, c - 1), bool)
        for h in self.holes:
            for poly, _, ground in h.outlines:
                if ground:
                    inner = poly.buffer(-0.35 * self.cell)
                    if inner.is_empty:
                        continue
                    corners = [shapely.contains_xy(inner, X[a:r - 1 + a, b:c - 1 + b], Y[a:r - 1 + a, b:c - 1 + b]) for a in (0, 1) for b in (0, 1)]
                    under |= np.logical_and.reduce(corners)
        for shape, _ in self.shores:          # 水不透光，湖底不用畫
            inner = shape.buffer(-1.6)
            under |= np.logical_and.reduce([shapely.contains_xy(inner, X[a:r - 1 + a, b:c - 1 + b], Y[a:r - 1 + a, b:c - 1 + b]) for a in (0, 1) for b in (0, 1)])
        for shape in self.bare:
            under &= ~shapely.contains_xy(shape, mid[..., 0], mid[..., 1])
        keep = ~under
        road = np.zeros((r, c))
        for shape, k in self.paths:
            d = shapely.distance(shapely.points(X, Y), shape)
            edge = 0.7 * kit.N0(np.stack([X, Y], -1), 0.7, 2)
            road = np.maximum(road, k * (1 - smooth(-0.3, 0.9, d + edge)))
        steep = 1 - smooth(0.60, 0.80, n[..., 2] + 0.08 * kit.N0(p, 0.5, 2))
        beach = np.zeros((r, c))
        if self.shore:
            lo, hi = self.shore
            zz = Z + 0.45 * kit.N0(np.stack([X, Y], -1), 0.16, 3)
            beach = (1 - smooth(lo, hi, zz)) * smooth(0.55, 0.74, n[..., 2])        # 太陡的地方沙子留不住
            steep = np.maximum(steep * smooth(hi + 0.1, hi + 0.9, zz), 1 - smooth(0.55, 0.74, n[..., 2]))
            dry = np.maximum.reduce([Z[:-1, :-1], Z[1:, :-1], Z[:-1, 1:], Z[1:, 1:]]) > (self.sea or 0) - 0.12
            keep &= dry
            under &= dry
        mix = np.clip(1 - np.maximum(np.maximum(steep, beach), road * (0.72 + 0.25 * kit.N0(np.stack([X, Y], -1), 0.35, 3))) - self.rough * smooth(0.05, 0.5, kit.N0(np.stack([X, Y], -1), 0.13, 3)), 0, 1)
        road = np.maximum(road, beach)
        q = i * c + j
        out = []
        tile = max(1, int(round(9.6 / self.cell)))
        cob = (road[:-1, :-1] + road[1:, 1:] + road[:-1, 1:] + road[1:, :-1]) > 0.02
        nf = unit(n[:-1, :-1] + n[1:, 1:] + n[:-1, 1:] + n[1:, :-1])
        facing = np.where(nf[..., 2] > 0.75, 0, np.where(np.abs(nf[..., 0]) > np.abs(nf[..., 1]), 1, 2))
        if self.shore:
            cob &= nf[..., 2] > self.cling       # 陡的一格就是岩石，不要一半沙子一半石頭
        dist = self.far
        for a in range(0, r - 1, tile):
            for b in range(0, c - 1, tile):
                blk = (slice(a, a + tile), slice(b, b + tile))
                lay = facing[blk]
                ids = [chart(), chart()]
                for kind, side, sel in [(0, s, keep[blk] & ~cob[blk] & (lay == s)) for s in (0, 1, 2)] + [(1, 0, keep[blk] & cob[blk])]:
                    if not sel.any():
                        continue
                    one = ids[kind]
                    k0 = q[blk][sel]
                    f = np.stack([k0, k0 + 1, k0 + c + 1, k0 + c], -1)
                    used, inv = np.unique(f, return_inverse=True)
                    pt = p.reshape(-1, 3)[used]
                    d = dist[blk].min()
                    part = Part(pt, inv.reshape(-1, 4), n.reshape(-1, 3)[used], pt[:, :2] / REPEAT[self.ground_layers[kind]], self.ground_layers[kind], 1.0,
                                mix=mix.reshape(-1)[used], layer2=self.cover, lm=pt[:, :2], chart_id=one, dense=0.62 if d < 2.5 else 0.34 if d < 9 else 0.16)
                    if side:
                        # 陡的地方從側面投影，岩石的紋路才不會拉長
                        part.uv = np.column_stack([pt[:, 2 - side], pt[:, 2] * 1.1]) / REPEAT['cliff']
                        if self.shore:
                            # 岩壁的腳下是濕的、顏色深
                            part.tint = part.tint * (0.62 + 0.38 * smooth(0.0, 1.6, pt[:, 2] - self.sea))[:, None]
                    elif kind and self.shore:
                        # 靠水的沙子是濕的
                        dry = smooth(0.10, 0.75, pt[:, 2] - self.sea + 0.12 * kit.N0(pt[:, :2], 0.5, 2))
                        part.tint = self.sand * (0.50 + 0.50 * dry)[:, None] * (1 + 0.05 * kit.N0(pt[:, :2], 0.25, 2))[:, None]
                    if self.paint:
                        self.paint(part, pt, kind)
                    out.append(part)
        return out + self.beneath(under)

    def beneath(self, under):
        """球道底下的地形：平常看不到，只是從邊緣的縫、木板中間看進去不能是空的。壓低一點，才不會穿出球道"""
        i, j = np.nonzero(under)
        if not len(i):
            return []
        from scipy.spatial import cKDTree
        lo, wide = np.stack([self.X[i, j], self.Y[i, j]], -1), np.full(len(i), self.cell)
        hollow = [q for h in self.holes for q in h.hollow]
        if hollow:
            # 水池、井的邊上切細一點，才能一路補到池邊又不會伸進去
            gap = shapely.unary_union(hollow)
            hit = shapely.intersects(shapely.box(*lo.T, *(lo + self.cell).T), gap)
            k = 5
            a, b = np.meshgrid(np.arange(k), np.arange(k))
            fine = (lo[hit][:, None] + np.stack([a, b], -1).reshape(-1, 2) * self.cell / k).reshape(-1, 2)
            fine = fine[~shapely.intersects(shapely.box(*fine.T, *(fine + self.cell / k).T), gap)]
            lo, wide = np.vstack([lo[~hit], fine]), np.r_[wide[~hit], np.full(len(fine), self.cell / k)]
        q = lo[:, None] + np.array([(0, 0), (1, 0), (1, 1), (0, 1)]) * wide[:, None, None]
        used, inv = np.unique(q.reshape(-1, 2).round(4), axis=0, return_inverse=True)
        lanes = np.concatenate([o[1] for h in self.holes for o in h.outlines if o[2]])
        z = np.minimum(self.height(*used.T), lanes[cKDTree(lanes[:, :2]).query(used, k=12)[1], 2].min(1) - 0.2)
        lay = self.ground_layers[0]
        return [Part(np.column_stack([used, z]), inv.reshape(-1, 4), np.tile(V(0, 0, 1), (len(used), 1)), used / REPEAT[lay], lay, 0.25).on_vertices()]

    # ── 每一洞的物理 ──
    def physics(self):
        holes = []
        for h in self.holes:
            p, f, m = [np.concatenate(a) for a in (h.solid.p, h.solid.f, h.solid.m)]
            lo = np.min([o[1].min(0) for o in h.outlines], 0) - V(7, 7, 3.5)
            hi = np.max([o[1].max(0) for o in h.outlines], 0) + V(7, 7, h.sky)
            # 旁邊的房子；球道蓋在屋頂上的那幾洞自己有
            course_ = shapely.unary_union([o[0] for o in h.outlines])
            for q in self.bodies:
                if 0.05 < shapely.Polygon(q[:4, :2]).distance(course_) < 8:
                    f = np.concatenate([f, len(p) + np.array([(0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7), (5, 6, 9), (7, 4, 8), (4, 5, 9), (4, 9, 8), (6, 7, 8), (6, 8, 9)])])
                    m = np.concatenate([m, np.repeat([lane.MAT['rail'], lane.MAT['out']], [8, 6]).astype(np.uint8)])
                    p = np.concatenate([p, q])
            # 場外的地
            r, c = self.X.shape
            sx = (self.X[0] >= lo[0]) & (self.X[0] <= hi[0])
            sy = (self.Y[:, 0] >= lo[1]) & (self.Y[:, 0] <= hi[1])
            ix, iy = np.flatnonzero(sx)[::2], np.flatnonzero(sy)[::2]
            g = np.stack([f[np.ix_(iy, ix)] for f in (self.X, self.Y, self.Z if self.low is None else self.low)], -1)
            wet = np.zeros(g.shape[:2], bool)
            if self.sea is not None:
                wet = g[..., 2] < self.sea - 0.05
                g[..., 2] = np.maximum(g[..., 2], self.sea)
            a, b = np.meshgrid(np.arange(len(iy) - 1), np.arange(len(ix) - 1), indexing='ij')
            q = a * len(ix) + b
            gf = np.stack([q, q + 1, q + len(ix) + 1, q + len(ix)], -1).reshape(-1, 4)
            # 球道蓋住的地方不需要地；洞口底下更不能有，不然球會落在杯子裡的地面上
            flat = g.reshape(-1, 3)
            under = np.zeros(len(flat), bool)
            for poly, _, ground in h.outlines:
                if ground:
                    under |= shapely.contains_xy(poly, flat[:, 0], flat[:, 1])
            gf = gf[:0] if self.void else gf[~under[gf].all(1)]
            q, gm = flat[gf], np.where(wet.reshape(-1)[gf[:, [[0, 1, 2], [0, 2, 3]]]].all(2), lane.MAT['water'], lane.MAT['out'])      # 一格兩個三角形
            for part, kind in self.furniture(lo, hi):
                q, gm = np.concatenate([q, part]), np.vstack([gm, np.full((len(part), 2), lane.MAT[kind])])
            away = ~((q[:, :, :2].min(1) - 0.4 < h.cup[:2]) & (q[:, :, :2].max(1) + 0.4 > h.cup[:2])).all(1)
            q, gm = q[away], gm[away]
            if len(q):
                q, gm = self.clear_way(h, q, gm)
            gf = np.arange(len(q) * 4).reshape(-1, 4) + len(p)
            p2 = np.concatenate([p, q.reshape(-1, 3)])
            f2 = np.concatenate([f, gf[:, [0, 1, 2]], gf[:, [0, 2, 3]]])
            m2 = np.concatenate([m, gm[:, 0], gm[:, 1]]).astype(np.uint8)
            p2, f2, m2 = lane.weld(p2, f2, m2, 5e-4)
            lo[2] = min(lo[2], g[..., 2].min() - 1.5)
            guide = np.asarray(h.guide if len(h.guide) else [h.tee, h.cup], float)
            holes.append(dict(name=h.name, par=h.par, tee=h.tee + V(0, 0, 0.1), yaw=h.yaw, cup=h.cup, cup_r=lane.CUP_R, guide=guide, lo=lo, hi=hi,
                              solid=(p2, f2, m2), movers=[m for m in h.movers], zones=h.zones, cues=h.cues, crop=h.crop))
        data = course.course(holes)
        for path in (MAPS / self.name / 'course.bin', SERVER / f'{self.name}.bin'):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        log('物理', len(data) // 1024, 'KB', [len(h['solid'][1]) for h in holes])

    def furniture(self, lo, hi, step=1.6):
        """家具的頂和四面（只要這一洞附近的），切成一格一格的四邊形"""
        for x0, x1, y0, y1, high in self.blocks:
            x0, x1, y0, y1, top = max(x0, lo[0]), min(x1, hi[0]), max(y0, lo[1]), min(y1, hi[1]), min(high, hi[2])
            if x1 <= x0 or y1 <= y0:
                continue
            for o, a, b, kind in ((V(x0, y0, high), V(x1 - x0, 0, 0), V(0, y1 - y0, 0), 'out'), (V(x0, y0, 0), V(x1 - x0, 0, 0), V(0, 0, top), 'rail'), (V(x1, y0, 0), V(0, y1 - y0, 0), V(0, 0, top), 'rail'),
                                  (V(x1, y1, 0), V(x0 - x1, 0, 0), V(0, 0, top), 'rail'), (V(x0, y1, 0), V(0, y0 - y1, 0), V(0, 0, top), 'rail')):
                n, k = (max(1, int(np.ceil(np.linalg.norm(q) / step))) for q in (a, b))
                i, j = (q.reshape(-1, 1, 1) for q in np.meshgrid(np.arange(n), np.arange(k)))
                c = np.array([(0, 0), (1, 0), (1, 1), (0, 1)])
                yield o + a * ((i + c[None, :, :1]) / n) + b * ((j + c[None, :, 1:]) / k), kind

    def clear_way(self, hole, q, mat, cut=5):
        """場外的地格子很粗，在坡上、家具旁邊會伸進球道，球就會撞到看不見的東西。
        碰得到的格子切成小塊，和球道重疊的拿掉。`q`：一格四個角"""
        from scipy.spatial import cKDTree
        t = np.arange(cut + 1) / cut
        u, v = np.meshgrid(t, t, indexing='ij')
        s = np.einsum('abk,nkd->nabd', np.stack([(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], -1), q)
        spot = shapely.points(s[..., :2].reshape(-1, 2))
        ring = ((0, 0), (1, 0), (1, 1), (0, 1))
        bad = np.zeros((len(q), cut, cut), bool)
        for poly, pts, ground in hole.outlines:
            if ground is None:
                continue
            near = (shapely.distance(spot, poly) < 0.12).reshape(s.shape[:3])
            i = np.nonzero(np.logical_or.reduce([near[:, a:cut + a, b:cut + b] for a, b in ring]))
            if not len(i[0]):
                continue
            c = np.stack([s[i[0], i[1] + a, i[2] + b] for a, b in ring], 1)
            z = pts[cKDTree(pts[:, :2]).query(c[..., :2].mean(1), k=min(4, len(pts)))[1], 2]
            bad[i] |= (c[..., 2].max(1) > z.min(1) - 0.06) & (c[..., 2].min(1) < z.max(1) + 0.6)
        hit = bad.any((1, 2))
        i, j, k = np.nonzero(hit[:, None, None] & ~bad)
        small = np.stack([s[i, j + a, k + b] for a, b in ring], 1)
        return np.concatenate([q[~hit], small]), np.concatenate([mat[~hit], mat[i]])

    # ── 光照貼圖排版 ──
    def arrange(self, part, size, fill=0.97):
        """每一塊排進一張正方形：從最高的開始一層一層放。回傳每個頂點的座標（0～1）和一公尺幾格"""
        ids = np.unique(part.chart[part.chart >= 0])
        of = np.full(len(part.p), -1)
        for k in range(3):
            of[part.f[:, k]] = part.chart
        order = np.argsort(of, kind='stable')
        s = of[order]
        start = np.searchsorted(s, ids)
        end = np.searchsorted(s, ids, 'right')
        lo = np.array([part.lm[order[a:b]].min(0) for a, b in zip(start, end)])
        hi = np.array([part.lm[order[a:b]].max(0) for a, b in zip(start, end)])
        dense = np.array([part.dense.get(int(i), 1.0) for i in ids])[:, None]
        wh = np.maximum(hi - lo, 0.02) * dense
        turned = wh[:, 1] > wh[:, 0]
        wh[turned] = wh[turned][:, ::-1]
        pad = 3

        def fit(scale, want=False):
            q = np.ceil(wh * scale).astype(int) + pad * 2
            if q[:, 0].max() > size:
                return None
            o = np.lexsort((-q[:, 0], -q[:, 1]))
            at = np.zeros((len(q), 2), int)
            shelves = []          # [y, 高, 用到哪]
            y = 0
            for k in o:
                w, h = q[k]
                for sh in shelves:
                    if sh[2] + w <= size and h <= sh[1]:
                        at[k] = (sh[2], sh[0])
                        sh[2] += w
                        break
                else:
                    if y + h > size:
                        return None
                    shelves.append([y, h, w])
                    at[k] = (0, y)
                    y += h
                if len(shelves) > 60:
                    shelves = [sh for sh in shelves if sh[2] < size * 0.985][-60:]
            return at, q

        a, b = 0.5, 200.0
        for _ in range(13):
            m = (a * b) ** 0.5
            a, b = (m, b) if fit(m) else (a, m)
        at, q = fit(a)
        out = np.zeros((len(part.p), 2))
        for k, (s0, e0) in enumerate(zip(start, end)):
            v = order[s0:e0]
            l = (part.lm[v] - lo[k]) * dense[k, 0]
            if turned[k]:
                l = l[:, ::-1]
            out[v] = (l * a + pad + at[k]) / size
        log('光照貼圖', len(ids), '塊，每公尺', round(a, 1), '格，用了', round(float((wh * a).prod(1).sum()) / size**2, 2))
        return out

    # ── 收集 ──
    def gather(self):
        """全部的零件分成兩堆：光存在貼圖裡的、光存在頂點上的"""
        for h in self.holes:
            self.parts += list(kit.flat(h.show))
        self.parts += self.terrain()
        # 杯子裡面不能有別的東西：底下的木板、地形、水面都鑽開
        for h in self.holes:
            c = h.cup
            for p in self.parts:
                kit.drill(p, c, lane.CUP_R * 1.03, c[2] - lane.CUP_DEEP - 0.03, c[2] - 0.02)       # 比杯壁大一點：存檔的座標只精確到公釐
                kit.drill(p, c, lane.CUP_R * 0.999, c[2] - 0.02, c[2] + 0.06)
        self.parts += [p for h in self.holes for p in h.pail]
        all_ = join(self.parts)
        lit = all_.chart >= 0
        self.mapped, self.dotted = unstack(pick(all_, lit)), pick(all_, ~lit)
        log('頂點：貼圖', len(self.mapped.p), '頂點光', len(self.dotted.p), '面', len(all_.f), '樹', len(self.trees), '棵')

    def probes(self):
        """球和機關用的光：沿著球道每隔一點量一次朝上、朝下收到的光"""
        pts = []
        for h in self.holes:
            p, f, m = h.floor
            c = p[f].mean(1)
            c = c[(m != lane.MAT['water']) & (m != lane.MAT['out'])]
            _, i = np.unique(np.round(c / 0.75).astype(int), axis=0, return_index=True)
            pts.append(c[i] + V(0, 0, 0.16))
            for m_ in h.movers:
                pts.append(np.asarray(m_['light'], float).reshape(-1, 3) if 'light' in m_ else np.asarray(m_['origin'], float)[None])
        # 樹：站在樹外面朝太陽的那一側量，才不會被自己擋住；那裡剛好在房子裡就換別的方向（`lit_side` 挑）
        toward = unit(np.asarray(self.sun['toward'], float))
        for k, x, y, z, yaw, s in self.trees:
            p = self.kinds[k].p
            hgt, wide = p[:, 2].max() * s, np.hypot(p[:, 0], p[:, 1]).max() * s
            for turn in SIDES:
                way = kit.rot(turn) @ toward
                pts.append(V(x, y, z) + np.array([V(0, 0, hgt * 0.35) + way * (wide * 1.1 + 0.2), V(0, 0, hgt * 0.85) + way * (wide * 0.6 + 0.2)]))
        return np.concatenate(pts)


def lit_side(w, base):
    """每一棵樹用哪兩個量光點（下、上）：照順序第一個不比最亮的暗一半的"""
    lum = w.probe_up[base:].mean(-1).reshape(len(w.trees), len(SIDES), 2)
    which = (lum >= lum.max(1, keepdims=True) * 0.5).argmax(1)
    k = np.arange(len(w.trees))[:, None]
    return base + (k * len(SIDES) + which) * 2 + np.arange(2)


def unstack(part, cell=0.04, turns=3):
    """光照貼圖上兩個隔開的面不能共用同一格（石頭插進隔壁石頭的那一段、屋簷的背面）：
    被蓋住的搬到自己的一塊去，不然它的黑會塗到看得見的地方。`cell`：大約一格多大（公尺）"""
    todo, moved = np.arange(len(part.f)), 0
    for _ in range(turns):
        lose = todo[stacked(part, todo, cell)]
        if not len(lose):
            break
        # 連在一起的一小片一塊，才不會為了幾個零星的面佔掉一大塊貼圖
        f = np.unique(part.f[lose], return_inverse=True)[1].reshape(-1, 3)
        n = int(f.max()) + 1
        link = coo_matrix((np.ones(len(f) * 2), (np.concatenate([f[:, 0], f[:, 1]]), np.concatenate([f[:, 1], f[:, 2]]))), (n, n))
        _, group = np.unique(np.column_stack([connected_components(link, directed=False)[1][f[:, 0]], part.chart[lose]]), axis=0, return_inverse=True)
        group = group.reshape(-1)
        first = np.unique(group, return_index=True)[1]
        new = np.array([kit.chart() for _ in first])
        for i, c in zip(first, new):
            part.dense[int(c)] = part.dense.get(int(part.chart[lose[i]]), 1.0)
        part.chart[lose] = new[group]
        todo, moved = lose, moved + len(lose)
    # 兩塊共用的頂點分成兩個
    key, at = np.unique(np.column_stack([part.f.reshape(-1), np.repeat(part.chart, 3)]), axis=0, return_inverse=True)
    for k in Part.FIELDS:
        setattr(part, k, getattr(part, k)[key[:, 0]])
    part.f = at.reshape(-1, 3)
    log('光照貼圖疊到的面搬開', moved, '個，現在', len(np.unique(part.chart)), '塊')
    return part


def stacked(part, faces, cell):
    """`faces` 裡哪些面跟同一塊的別的面疊在同一格、而且是被蓋住的那個"""
    f, c = part.f[faces], part.chart[faces]
    dense = np.array([part.dense.get(int(i), 1.0) for i in np.unique(c)])[np.unique(c, return_inverse=True)[1].reshape(-1)]
    P, L = part.p[f], part.lm[f] * dense[:, None, None] / cell
    d1, d2 = L[:, 1] - L[:, 0], L[:, 2] - L[:, 0]
    cross = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
    normal = unit(cross)
    foot = np.sqrt(np.linalg.norm(cross, axis=1) / np.maximum(np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]), 1e-3))
    steps = np.clip(np.ceil(np.max([np.linalg.norm(L[:, i] - L[:, i - 1], axis=1) for i in range(3)], 0) / 0.8), 1, 500).astype(int)
    # 每個面撒點：落在哪一格、在世界的哪裡
    keys, at, who = [], [], []
    for k in np.unique(steps):
        i, j = np.meshgrid(np.arange(k + 1), np.arange(k + 1), indexing='ij')
        ok = i + j <= k
        w = np.stack([1 - i[ok] / k - j[ok] / k, i[ok] / k, j[ok] / k], -1)
        t = np.flatnonzero(steps == k)
        size = max(1, 1_500_000 // len(w))
        for s in range(0, len(t), size):
            q = t[s:s + size]
            keys.append(np.floor(np.einsum('sk,tkd->tsd', w, L[q])).astype(np.int64).reshape(-1, 2))
            at.append(np.einsum('sk,tkd->tsd', w, P[q]).reshape(-1, 3).astype(np.float32))
            who.append(np.repeat(q, len(w)))
    keys, at, who = np.concatenate(keys), np.concatenate(at), np.concatenate(who)
    keys -= keys.min(0)
    key = (c[who] * (keys[:, 0].max() + 1) + keys[:, 0]) * (keys[:, 1].max() + 1) + keys[:, 1]
    # 每一格裡排名最高的當代表，其他的跟它比：離得遠的就是疊到了
    order = np.lexsort((-part.rank[faces][who], key))
    key, at, who = key[order], at[order], who[order]
    start = np.flatnonzero(np.r_[True, key[1:] != key[:-1]])
    top = np.repeat(start, np.diff(np.r_[start, len(key)]))
    a, b = who[top], who
    gap = at - at[top]
    far = np.linalg.norm(gap, axis=1) > 0.015 + 1.6 * np.minimum(np.maximum(foot[a], foot[b]), 0.25)
    a, b, gap = a[far], b[far], gap[far]
    above = (gap * normal[a]).sum(-1) > 0.01        # 它在代表的外面：代表被蓋住
    below = (-gap * normal[b]).sum(-1) > 0.01
    lost = np.where(above & ~below, a, b)
    votes, total = np.bincount(lost, minlength=len(f)), np.bincount(who, minlength=len(f))
    return votes > np.maximum(1, total * 0.04)


def pick(part, keep):
    """只留某些面"""
    q = part.copy()
    f = part.f[keep]
    used, inv = np.unique(f, return_inverse=True)
    for k in Part.FIELDS:
        setattr(q, k, getattr(part, k)[used])
    q.f = inv.reshape(-1, 3)
    q.chart, q.rank = part.chart[keep], part.rank[keep]
    return q


# ── 匯出 ──
def zigzag(col, bits):
    """跟前一個的差，換成小的正數；16 位元拆成高低兩段，壓縮後小很多（`raid/assets.ts` 的 column 會還原）"""
    d = np.diff(col.astype(np.int64), prepend=0) & (2**bits - 1)
    s = np.where(d >= 2 ** (bits - 1), d - 2**bits, d)
    z = (np.where(s >= 0, s * 2, -s * 2 - 1) & (2**bits - 1)).astype(np.uint32)
    if bits == 8:
        return z.astype(np.uint8).tobytes()
    return (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes()


class Blob:
    def __init__(self):
        self.out = []

    def put(self, a, bits):
        a = np.asarray(a)
        a = a[:, None] if a.ndim == 1 else a
        for c in a.T:
            self.out.append(zigzag(np.clip(np.round(c), 0, 2**bits - 1), bits))

    def spread(self, a, lo, hi, bits=16):
        lo, hi = np.asarray(lo, float), np.asarray(hi, float)
        self.put((a - lo) / np.maximum(hi - lo, 1e-9) * (2**bits - 1), bits)


def tidy_uv(part):
    """每一塊連在一起的面，貼圖座標往 0 移整數格（貼圖會重複，看起來一樣，數字小存得準）"""
    import scipy.sparse as sp
    n = len(part.p)
    f = part.f
    g = sp.coo_matrix((np.ones(len(f) * 2), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(n, n))
    k, lab = sp.csgraph.connected_components(g, directed=False)
    lo = np.full((k, 2), np.inf)
    np.minimum.at(lo, lab, part.uv)
    part.uv = part.uv - np.floor(lo)[lab]


def write_mesh(blob, part, chunk=None, extra=None):
    """一批頂點和面，回傳檔頭要記的東西。`chunk`：照位置分格子（公尺），看不到的格子就不用畫"""
    tidy_uv(part)
    f = part.f
    if chunk:
        mid = part.p[f].mean(1)[:, :2]
        cell = np.floor(mid / chunk).astype(int)
        _, group = np.unique(cell, axis=0, return_inverse=True)
        group = group.reshape(-1)
        # 同一格裡面照原本的順序（同一個零件放一起）
        o = np.argsort(group, kind='stable')
        f, group = f[o], group[o]
        starts = np.flatnonzero(np.r_[True, np.diff(group) > 0]).tolist() + [len(f)]
    else:
        starts = [0, len(f)]
    # 頂點照第一次用到的順序排
    flat = f.ravel()
    _, first = np.unique(flat, return_index=True)
    order = flat[np.sort(first)]
    new = np.zeros(len(part.p), int)
    new[order] = np.arange(len(order))
    f = new[f]
    p = course.yup(part.p[order])
    n = course.yup(unit(part.n[order]))
    lo, hi = p.min(0), p.max(0)
    ulo, uhi = part.uv[order].min(0), part.uv[order].max(0)
    blob.spread(p, lo, hi)
    blob.put(n * 127 + 127, 8)
    blob.spread(part.uv[order], ulo, uhi)
    blob.put(np.sqrt(np.clip(part.tint[order] / 3, 0, 1)) * 255, 8)
    blob.put(np.column_stack([part.layer[order], part.layer2[order], np.clip(part.mix[order], 0, 1) * 255, np.clip(part.sway[order], 0, 1) * 255]), 8)
    for a, bits in extra or []:
        blob.put(np.asarray(a)[order], bits)
    # 面：三個頂點分三欄，跟前一個面的差很小
    blob.put(f & 0xffff, 16)
    blob.put(f >> 16, 8)
    r = lambda a: [round(float(x), 5) for x in a]
    return dict(count=len(order), faces=len(f), lo=r(lo), hi=r(hi), uvlo=r(ulo), uvhi=r(uhi), chunks=[int(s) for s in starts])


def reacts(h, r3):
    """球碰到會有反應的洞：玩法提示、每一個開關要做什麼、稻田怎麼排"""
    out = {}
    if h.tip:
        out['tip'] = h.tip
    if h.pitch is not None:
        out['pitch'] = h.pitch
    if h.cues:
        out['cues'] = [dict(at=r3(course.yup(np.asarray(c['at'], float))), **({'fx': c['fx']} if c['fx'] else {}), **({'size': c['size']} if c['size'] is not None else {})) for c in h.cues]
    if h.crop:
        c = h.crop
        out['crop'] = dict(corner=r3(course.yup(np.asarray(c['corner'], float))), yaw=round(float(c['yaw']), 5), cols=c['cols'], rows=c['rows'], cell=c['cell'])
    return out


def save(world, extra=None, small=2):
    """寫出 world.bin 和光照貼圖"""
    import bake
    w = world
    out = MAPS / w.name
    out.mkdir(parents=True, exist_ok=True)
    b = Blob()
    head = dict(w.head, range=RANGE)
    r3 = lambda a: [round(float(x), 4) for x in a]
    uv = np.clip(w.uv1, 0, 1) * 65535
    head['mapped'] = write_mesh(b, w.mapped, 18, [(uv, 16)])
    # 遠景分開存：座標是把整批的範圍切成六萬多格，跟幾百公尺外的山混在一起，牌子上的字就只剩一兩公分的精度
    d = w.dotted
    inside = ((d.p > w.mapped.p.min(0) - 15) & (d.p < w.mapped.p.max(0) + 15))[:, :2].all(1)
    near = inside[d.f].all(1)
    for name, keep, cell in (('dotted', near, 18), ('far', ~near, 160)):
        if keep.any():
            i = np.unique(d.f[keep])
            head[name] = write_mesh(b, pick(d, keep), cell, [(np.column_stack([bake.code(w.dot_amb[i]), w.dot_sun[i]]) * 255, 8)])
    # 機關
    head['movers'] = []
    for i, h in enumerate(w.holes):
        for j, m in enumerate(h.movers):
            part = join(m['show'])
            sky = bake.solo(part)
            head['movers'].append(dict(write_mesh(b, part, None, [(sky * 255, 8)]), hole=i, index=j, light=r3(course.yup(np.asarray(m.get('light', m['origin']), float).reshape(-1, 3)[0]))))
    # 樹：每一種一個模型，每一棵記位置和那裡的光
    at = w.probe_at
    base = len(at) - 2 * len(SIDES) * len(w.trees)
    side = lit_side(w, base)
    head['trees'] = []
    for k, part in w.kinds.items():
        ids = [i for i, t in enumerate(w.trees) if t[0] == k]
        if not ids:
            continue
        sky = bake.solo(part)
        one = write_mesh(b, part, None, [(sky * 255, 8)])
        p = course.yup(np.array([w.trees[i][1:4] for i in ids]))
        lo, hi = p.min(0), p.max(0)
        b.spread(p, lo, hi)
        b.put([(w.trees[i][4] / (2 * np.pi) % 1) * 255 for i in ids], 8)
        b.put([w.trees[i][5] / 3 * 255 for i in ids], 8)
        low, top = side[ids].T
        b.put(bake.code(w.probe_up[low]) * 255, 8), b.put(bake.code(w.probe_up[top]) * 255, 8)
        b.put(np.column_stack([w.probe_sun[low], w.probe_sun[top]]) / max(w.sun_flat, 0.05) * 255, 8)
        head['trees'].append(dict(one, name=k, places=len(ids), plo=r3(lo), phi=r3(hi)))
    # 量光點（只要球道上的）
    p = course.yup(at[:base])
    lo, hi = p.min(0), p.max(0)
    b.spread(p, lo, hi)
    b.put(bake.code(w.probe_up[:base]) * 255, 8), b.put(bake.code(w.probe_down[:base]) * 255, 8)
    b.put(np.clip(w.probe_sun[:base] / max(w.sun_flat, 0.05), 0, 1) * 255, 8)
    head['probes'] = dict(count=base, lo=r3(lo), hi=r3(hi))
    head['holes'] = [dict(name=h.name, par=h.par, tee=r3(course.yup(h.tee)), yaw=round(float(h.yaw), 4), cup=r3(course.yup(h.cup)),
                          guide=[r3(q) for q in course.yup(np.asarray(h.guide, float))], fly=[r3(q) for q in course.yup(np.asarray(getattr(h, 'fly', []), float).reshape(-1, 3))],
                          **reacts(h, r3))
                     for h in w.holes]
    turn = lambda q: r3(course.yup(np.asarray(q, float)))
    head['marks'] = [dict(m, at=turn(m['at']), **({'face': turn(m['face'])} if 'face' in m else {}), **({'path': [turn(q) for q in m['path']]} if 'path' in m else {})) for m in w.marks]
    # 用到哪些材質：遊戲只載入這些貼圖
    used = set()
    for part in [w.mapped, w.dotted, *w.kinds.values(), *[p for h in w.holes for m in h.movers for p in kit.flat(m['show'])]]:
        # 水的第二層是記號（會分開的海、藍眼淚），不是材質
        used |= set(np.unique(part.layer).tolist()) | set(np.unique(part.layer2[(part.mix > 0.004) & (part.layer != LAYERS.index('water'))]).tolist())
    head['layers'] = [LAYERS[i] for i in sorted(used)]
    head['sun'] = dict(way=r3(unit(course.yup(np.asarray(w.sun['toward'], float)))), color=r3(np.array(w.sun['color']) * w.sun['power'] / np.pi))
    text = json.dumps(head, ensure_ascii=False, separators=(',', ':')).encode()
    data = b'GLW1' + struct.pack('<I', len(text)) + text + b''.join(b.out)
    (out / 'world.bin').write_bytes(data)
    amb = np.where(w.covered[..., None], w.light_map, w.light_map[w.covered].mean(0))
    a = Image.fromarray((bake.code(amb) * 255 + 0.5).astype(np.uint8))
    s = Image.fromarray((np.clip(w.sun_map, 0, 1) * 255 + 0.5).astype(np.uint8))
    for im, name, q in ((a, 'light', 90), (s, 'sun', 84)):
        im.save(out / f'{name}.webp', quality=q, method=6)
        im.resize((im.width // small, im.height // small), Image.BOX).save(out / f'{name}-s.webp', quality=q, method=6)
    import zlib
    log('匯出', w.name, 'world', len(data) // 1024, 'KB（壓縮後', len(zlib.compress(data, 6)) // 1024, 'KB）', 'light', (out / 'light.webp').stat().st_size // 1024, 'KB sun', (out / 'sun.webp').stat().st_size // 1024, 'KB')
