"""一尊星君：骨架、零件、姿勢、會飄的東西。

零件照「人的大小」做（1.7 公尺高、面向 +z、左手邊是 +x），放進場景時整尊放大 `size` 倍。
姿勢每一格用 numpy 算好再寫進 Blender：只跟一根骨頭的零件動的是物件，會彎的零件動的是頂點。
"""
import math

import bpy
import numpy as np
from mathutils import Matrix

import kit

kit.BONES = 260
from base import Base  # noqa: E402
from kit import TAU, Mesh, Skin, frames, grid, join, lerp, slab, smooth, spline, tube, turn, unit  # noqa: E402,F401
from stage import V, group, keep  # noqa: E402

FINGERS = ('thumb', 'index', 'mid', 'ring', 'little')
#: 遊戲座標 → Blender 座標
FLIP = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1.0]])


def weld(m, tol=1e5):
    """貼圖接縫上重複的頂點併成一個（細分時才不會裂開）。回傳新的網格和每個舊頂點的新編號"""
    q, inv = np.unique(np.round(m.p * tol).astype(np.int64), axis=0, return_inverse=True)
    inv = inv.ravel()
    first = np.zeros(len(q), int)
    first[inv[::-1]] = np.arange(len(m.p))[::-1]
    f = inv[m.f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]
    return Mesh(m.p[first], f, m.uv[first], m.w[first]), first


def about(at, r):
    """繞著一點轉"""
    m = np.eye(4)
    m[:3, :3] = r
    m[:3, 3] = np.asarray(at, float) - r @ np.asarray(at, float)
    return m


def shift(d):
    m = np.eye(4)
    m[:3, 3] = d
    return m


def aim(f, n):
    """正交的座標系：`f` 是第一軸、`n` 盡量靠近第二軸"""
    f = unit(np.asarray(f, float))
    n = np.asarray(n, float)
    n = unit(n - f * (n @ f))
    return np.stack([f, n, np.cross(f, n)], 1)


def between(a, b):
    """把方向 a 轉到方向 b 的最短旋轉"""
    a, b = unit(np.asarray(a, float)), unit(np.asarray(b, float))
    c = float(np.clip(a @ b, -1, 1))
    if c > 0.999999:
        return np.eye(3)
    v = np.cross(a, b)
    s = np.linalg.norm(v)
    if s < 1e-6:
        v, s = np.cross(a, [0.13, 0.97, 0.21]), 0
        return turn(unit(v), math.pi)
    return turn(v / s, math.atan2(s, c))


def euler(yaw=0.0, pitch=0.0, roll=0.0):
    """先往旁邊倒（roll）、再往前倒（pitch，正的是往前）、最後轉身（yaw）"""
    return turn((0, 1, 0), yaw) @ turn((1, 0, 0), pitch) @ turn((0, 0, 1), roll)


class Item:
    def __init__(self, obj, m, rig, morphs=None):
        self.obj, self.p, self.morphs = obj, m.p.copy(), morphs or {}
        w = m.w[:, : len(rig.names)]
        top = np.argsort(-w, 1)[:, :4]
        v = np.take_along_axis(w, top, 1).astype(float)
        self.i, self.v = top, v / np.maximum(v.sum(1, keepdims=True), 1e-9)
        one = top[0, 0]
        self.bone = int(one) if not self.morphs and np.all((top[:, 0] == one) & (self.v[:, 0] > 0.999)) else None


class Figure:
    def __init__(self, name, who, arms=0.85, hands=1.3, head=1.0):
        self.name = name
        self.base = b = Base(who, 1.7, head=head, arms=arms)
        self.rig = b.rig
        self.items = []
        self.where = group(name)
        self._flatten()
        self._hands(hands)
        self._axes()
        self.reset()
        self.live = []  # 每一格重新算的東西（頭髮、星河、飄帶）

    # ── 骨架 ──
    def _flatten(self):
        """胸口壓平：神像不分男女，衣服和甲片也才貼得好"""
        m = self.base.parts['Body']
        y, z = m.p[:, 1], m.p[:, 2]
        k = smooth(1.06, 1.16, y) * smooth(1.37, 1.29, y) * (np.abs(m.p[:, 0]) < 0.16)
        most = 0.062 + 0.012 * smooth(1.33, 1.2, y)
        m.p[:, 2] = z - np.maximum(z - most, 0) * 0.82 * k

    def _hands(self, k):
        """手放大一點：砸下來要有份量"""
        rig = self.rig
        for s in 'LR':
            c = rig.head(f'hand{s}').copy()
            ids = [i for i, n in enumerate(rig.names) if n == f'hand{s}' or any(n.startswith(f'{f}{s}') for f in FINGERS)]
            for m in self.base.parts.values():
                w = m.w[:, ids].sum(1, keepdims=True)
                m.p = m.p + (m.p - c) * (k - 1) * smooth(0.1, 0.9, w)
            for i in ids:
                rig.heads[i] = c + (rig.heads[i] - c) * k

    def _axes(self):
        """手的方向：手指往哪裡、手心朝哪裡"""
        rig = self.rig
        self.palm, self.point, self.curl = {}, {}, {}
        for s, sign in (('L', 1), ('R', -1)):
            f = unit(rig.head(f'mid{s}1') - rig.head(f'hand{s}'))
            across = unit(rig.head(f'index{s}1') - rig.head(f'little{s}1'))
            n = np.cross(f, across) * sign
            self.point[s], self.palm[s] = f, unit(n - f * (n @ f))
            for g in FINGERS:
                d = unit(rig.head(f'{g}{s}2') - rig.head(f'{g}{s}1'))
                bend = np.cross(d, self.palm[s]) if g != 'thumb' else np.cross(d, unit(self.palm[s] * 0.35 - across * 0.95))
                self.curl[g + s] = unit(bend)

    def bone(self, name, parent, head):
        return self.rig.add(name, parent, head)

    def reset(self):
        self.r = {}
        self.at = np.eye(4)
        self.look = {}

    def solve(self):
        """每根骨頭：站好時的位置 → 現在的位置"""
        rig, out = self.rig, []
        for i, (n, p, h) in enumerate(zip(rig.names, rig.parents, rig.heads)):
            m = self.at if p < 0 else out[p]
            r = self.r.get(n)
            out.append(m if r is None else m @ (about(h, r) if r.shape == (3, 3) else r))
        self.m = np.array(out)
        return self.m

    def spot(self, bone, p=None):
        """骨頭上的一點現在在哪裡（場景的座標）"""
        i = self.rig[bone]
        q = self.rig.heads[i] if p is None else np.asarray(p, float)
        return self.m[i][:3, :3] @ q + self.m[i][:3, 3]

    def place(self, waist, yaw=0.0, pitch=0.0, roll=0.0, size=12.0, turn3=None):
        """腰放在場景的 `waist`；整尊放大 `size` 倍"""
        r = euler(yaw, pitch, roll) if turn3 is None else turn3
        m = np.eye(4)
        m[:3, :3] = r * size
        m[:3, 3] = np.asarray(waist, float) - m[:3, :3] @ self.rig.head('hips')
        self.at, self.size = m, size
        return self

    def reach(self, side, to, pole=(0, -1, -0.4), fingers=None, palm=None, reach=0.985):
        """手伸到場景的一點 `to`。`pole` 是手肘往哪邊、`fingers` 和 `palm` 是手指和手心的方向（都是場景的方向）"""
        rig = self.rig
        self.solve()
        sh = self.m[rig[f'shoulder{side}']]
        a0, b0, c0 = (rig.head(f'{n}{side}') for n in ('upper', 'fore', 'hand'))
        a = sh[:3, :3] @ a0 + sh[:3, 3]
        k = self.size
        l1, l2 = np.linalg.norm(b0 - a0) * k, np.linalg.norm(c0 - b0) * k
        d = np.asarray(to, float) - a
        far = np.linalg.norm(d)
        # 太遠：伸直；太近：手肘折起來
        far_ok = np.clip(far, abs(l1 - l2) * 1.05 + 1e-3, (l1 + l2) * reach)
        d = d / max(far, 1e-6)
        x = (l1 * l1 - l2 * l2 + far_ok * far_ok) / (2 * far_ok)
        h = math.sqrt(max(l1 * l1 - x * x, 0))
        pole = np.asarray(pole, float)
        side_v = unit(pole - d * (pole @ d))
        e = a + d * x + side_v * h
        w = a + d * far_ok
        inv = np.linalg.inv(sh[:3, :3] / k)
        # 上臂：骨頭的方向和手肘的平面都要對
        r0 = aim(b0 - a0, self._elbow(side))
        r1 = aim(e - a, side_v)
        upper = inv @ (r1 @ r0.T)
        self.r[f'upper{side}'] = upper
        rot_u = r1 @ r0.T
        f0 = aim(c0 - b0, self._elbow(side))
        # 前臂先跟著上臂，再彎過去
        f1 = aim(w - e, side_v)
        rot_f = f1 @ f0.T
        self.r[f'fore{side}'] = rot_u.T @ rot_f
        if fingers is not None:
            want = aim(fingers, palm if palm is not None else (0, -1, 0))
            have = aim(self.point[side], self.palm[side])
            self.r[f'hand{side}'] = rot_f.T @ (want @ have.T)
        return w

    def _elbow(self, side):
        """站好時手肘朝後面（彎起來的那個平面）"""
        a, b, c = (self.rig.head(f'{n}{side}') for n in ('upper', 'fore', 'hand'))
        n = b - (a + c) / 2
        back = np.array([0, 0, -1.0])
        return back + unit(n) * 0.0 if np.linalg.norm(n) < 1e-4 else back

    def grip(self, side, curl=0.0, spread=0.0, thumb=None, each=None):
        """手指：`curl` 0 是伸直、1 是握拳"""
        for k, g in enumerate(FINGERS):
            c = (each or {}).get(g, curl if g != 'thumb' else (curl * 0.6 if thumb is None else thumb))
            axis = self.curl[g + side]
            r = turn(axis, c * (1.45 if g != 'thumb' else 0.7))
            if spread and g != 'thumb':
                r = turn(self.palm[side], (k - 2.4) * spread * (1 if side == 'L' else -1) * -0.13) @ r
            self.r[f'{g}{side}1'] = r
            self.r[f'{g}{side}2'] = turn(axis, c * (1.6 if g != 'thumb' else 0.9))

    def gaze(self, to, limit=1.0, neck=0.4, roll=0.0):
        """頭轉過去看場景的一點"""
        self.r.pop('neck', None), self.r.pop('head', None)
        self.solve()
        rig = self.rig
        m = self.m[rig['chest']]
        eye = m[:3, :3] @ (rig.head('head') + [0, 0.08, 0]) + m[:3, 3]
        d = (np.linalg.inv(m[:3, :3]) @ (np.asarray(to, float) - eye)) if to is not None else np.array([0, 0, 1.0])
        d = unit(d)
        yaw, pitch = math.atan2(d[0], d[2]), -math.asin(np.clip(d[1], -1, 1))
        yaw, pitch = np.clip(yaw, -1.15 * limit, 1.15 * limit), np.clip(pitch, -0.8 * limit, 0.75 * limit)
        self.r['neck'] = euler(yaw * neck, pitch * neck, roll * 0.4)
        self.r['head'] = euler(yaw * (1 - neck), pitch * (1 - neck), roll * 0.6)

    # ── 零件 ──
    def add(self, name, m, mat, sub=0, smooth_=True, bone=None, morphs=None, attrs=None, bevel=0.0, uv=False, solid=0.0, edge=None):
        if bone is not None:
            m.bind(self.rig[bone])
        o = keep(f'{self.name} {name}', m.p, m.f, mat, uv=m.uv if uv else None, smooth=smooth_, attrs=attrs, where=self.where)
        a = o.data.attributes.new('rest', 'FLOAT_VECTOR', 'POINT')
        a.data.foreach_set('vector', V(m.p).astype(np.float32).ravel())
        if solid:
            s = o.modifiers.new('solid', 'SOLIDIFY')
            s.thickness, s.offset = solid, 0
        if bevel:
            s = o.modifiers.new('bevel', 'BEVEL')
            s.width, s.segments, s.limit_method, s.angle_limit, s.harden_normals = bevel, 2, 'ANGLE', math.radians(35), False
        if sub:
            s = o.modifiers.new('sub', 'SUBSURF')
            s.levels = s.render_levels = sub
        if edge:
            s = o.modifiers.new('edge', 'EDGE_SPLIT')
            s.split_angle = math.radians(edge)
        o['glow'] = 1.0
        it = Item(o, m, self.rig, morphs)
        self.items.append(it)
        return it

    def glow(self, k):
        for it in self.items:
            it.obj['glow'] = float(k)
            it.obj.update_tag(refresh={'OBJECT'})

    def pose(self):
        """把現在的姿勢寫進 Blender"""
        m = self.solve()
        for it in self.items:
            if it.bone is not None:
                it.obj.matrix_world = Matrix((FLIP @ m[it.bone] @ FLIP.T).tolist())
                continue
            p = it.p
            for k, d in it.morphs.items():
                w = self.look.get(k, 0.0)
                if w:
                    p = p + d * w
            t = np.einsum('vk,vkij->vij', it.v, m[it.i][:, :, :3, :])
            q = np.einsum('vij,vj->vi', t[:, :, :3], p) + t[:, :, 3]
            it.obj.data.vertices.foreach_set('co', V(q).astype(np.float32).ravel())
            it.obj.data.update()

    def step(self, dt, t):
        """會飄的東西往前走一格"""
        self.solve()
        for x in self.live:
            x.step(dt, t)

    def show(self, on=True):
        if self.where.hide_render == bool(on):
            self.where.hide_render = not on

    # ── 底模的頭、手 ──
    def head(self, face, white, metal, iris, more=()):
        """臉、眼睛、睫毛、眉毛；`face` 是皮的材質、`iris` 是眼睛的顏色"""
        from nodes import material

        b = self.base
        want = ('Blink', 'Angry', 'Sorrow', 'Fun', 'A', 'I', 'O', 'E', 'U', 'Joy')
        for key in ('Face', 'FaceMouth', 'EyeWhite'):
            m, first = weld(b.parts[key])
            morphs = {n: b.faces[key][n][first] for n in want if n in b.faces[key] and np.abs(b.faces[key][n]).max() > 1e-6}
            self.add(key, m, white if key == 'EyeWhite' else face, sub=2 if key == 'Face' else 1, morphs=morphs)
        for key in ('EyeIris', 'FaceEyeline', 'FaceEyelash', 'FaceBrow'):
            m = b.parts[key].copy()
            im = b.skins[key]
            bi = bpy.data.images.new(f'{self.name} {key}', *im.size, alpha=True)
            bi.pixels.foreach_set((np.asarray(im)[::-1] / 255).astype(np.float32).ravel())
            bi.pack()
            if key == 'EyeIris':
                dark, mid, light = tuple(v * 0.05 for v in iris), tuple(v * 0.6 for v in iris), tuple(min(1.0, v + 0.35) for v in iris)

                def shade(g):
                    c, a = g.image(bi, g.uv(), color=True)
                    l = g.node('RGBToBW', {'Color': c})
                    return g.blend(g.clear(), g.emit(g.ramp(l, [(0.02, dark), (0.25, mid), (0.75, light)]), 4.5 * g.attr('glow', 'Fac', 'OBJECT')), g.smooth(a, 0.35, 0.65))

                mat = material(f'{self.name} iris', shade)
            else:
                mat = material(f'{self.name} {key}', lambda g: g.blend(g.clear(), g.surface(color=metal, metal=1.0, rough=0.22), g.smooth(g.image(bi, g.uv(), color=True)[1], 0.3, 0.7)))
            morphs = {n: b.faces[key][n] for n in want if n in b.faces[key] and np.abs(b.faces[key][n]).max() > 1e-6}
            self.add(key, m, mat, uv=True, morphs=morphs)

    def skin(self, names, more=0.5):
        """底模的身體裡跟著這些骨頭的那一塊"""
        rig, m = self.rig, self.base.parts['Body']
        k = [i for i, n in enumerate(rig.names) if n.startswith(tuple(names))]
        return weld(m.pick((m.w[:, k].sum(1)[m.f] > more).all(1)))[0]


# ───────────────────────── 會飄的線 ─────────────────────────


class Strings:
    """一把會飄的線（頭髮、衣帶、星河的中心線）：根跟著骨頭走，後面一節一節拖著。

    `root(fig)` 回傳每一條線根的位置和方向（場景的座標）。每一節想維持的方向 = 原本的方向 ×`stiff` ＋ 往下 ×`fall` ＋ 風 ×`wind`
    """

    def __init__(self, fig, roots, dirs, bone, length, n, stiff=1.0, fall=1.0, wind=0.4, lag=0.86, seed=0, curve=None, avoid=None):
        self.f, self.bone = fig, bone
        self.roots, self.dirs = np.asarray(roots, float), unit(np.asarray(dirs, float))
        g = len(self.roots)
        self.g, self.n = g, n
        self.len = np.broadcast_to(np.asarray(length, float), (g,)) / (n - 1)
        self.stiff, self.fall, self.wind, self.lag = stiff, fall, wind, lag
        r = np.random.default_rng(seed)
        self.phase = r.random((g, 3)) * TAU
        #: 每一節原本的方向（在骨頭的座標裡）：可以給 `curve(k)`（0～1）讓線一開始就是彎的
        t = np.linspace(0, 1, n - 1)
        self.rest = np.repeat(self.dirs[:, None], n - 1, 1) if curve is None else unit(np.stack([curve(i, t) for i in range(g)]))
        self.avoid = avoid
        self.p = None
        #: 額外的力（場景的方向），出招時用來把頭髮甩出去
        self.push = np.zeros(3)

    def goal(self):
        m = self.f.m[self.f.rig[self.bone]]
        return self.roots @ m[:3, :3].T + m[:3, 3], unit(np.einsum('ij,gkj->gki', m[:3, :3], self.rest))

    def step(self, dt, t):
        root, rest = self.goal()
        k = self.f.size
        l = self.len[:, None, None] * k
        s = np.linspace(0, 1, self.n - 1)[None, :, None]
        a = self.phase
        flow = np.stack([
            np.sin(t * 0.9 + a[:, :1] + s[..., 0] * 5.0) + 0.5 * np.sin(t * 1.7 + a[:, 1:2] + s[..., 0] * 9),
            np.sin(t * 0.7 + a[:, 1:2] + s[..., 0] * 4.0) * 0.8,
            np.cos(t * 0.8 + a[:, 2:] + s[..., 0] * 5.5),
        ], -1)  # fmt: skip
        want = rest * self.stiff * (1 - s * 0.55) + np.array([0, -1.0, 0]) * self.fall * (0.25 + s) + flow * self.wind * (0.3 + s) + self.push * (0.2 + s)
        want = unit(want)
        if self.p is None:
            self.p = np.concatenate([root[:, None], root[:, None] + np.cumsum(want * l, 1)], 1)
            self.v = np.zeros_like(self.p)
            for _ in range(60):
                self._go(root, want, l, 1 / 24)
            self.v[:] = 0
        sub = max(1, int(round(dt * 60)))
        for _ in range(sub):
            self._go(root, want, l, dt / sub)

    def _go(self, root, want, l, dt):
        p, old = self.p, self.p.copy()
        # 每一節往「想去的地方」靠：差越多拉越快，`lag` 越大越慢
        ease = 1 - self.lag ** (dt * 60)
        p[:, 0] = root
        hit = np.zeros(p.shape[:2], bool)
        for i in range(1, self.n):
            aim_ = p[:, i - 1] + want[:, i - 1] * l[:, 0]
            q = p[:, i] + self.v[:, i] * dt * 0.9
            q = q + (aim_ - q) * ease
            d = q - p[:, i - 1]
            p[:, i] = p[:, i - 1] + d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6) * l[:, 0]
            if self.avoid is not None:
                free = p[:, i].copy()
                p[:, i] = self.avoid(free)
                hit[:, i] = p[:, i, 1] > free[:, 1] + 1e-6
        self.v = (p - old) / max(dt, 1e-4) * 0.92
        # 碰到地板：貼著、慢下來，不要被彈起來
        self.v[hit] *= [0.6, 0.0, 0.6]
        most = 40.0
        self.v = np.clip(self.v, -most, most)


def smooth_lines(p, n):
    """每條線重新取 `n` 點（Catmull-Rom）：(g, k, 3) → (g, n, 3)"""
    g, k, _ = p.shape
    t = np.linspace(0, k - 1, n)
    i = np.clip(t.astype(int), 0, k - 2)
    u = (t - i)[None, :, None]
    ext = np.concatenate([2 * p[:, :1] - p[:, 1:2], p, 2 * p[:, -1:] - p[:, -2:-1]], 1)
    a, b, c, d = ext[:, i], ext[:, i + 1], ext[:, i + 2], ext[:, i + 3]
    return 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u**3)


def carry(p, up=None):
    """沿著每條線帶著走的座標系（不會突然翻面）：切線、旁邊、上面。`up` 是第一節的上面"""
    t = np.gradient(p, axis=1)
    t = unit(t)
    g, n, _ = p.shape
    s = np.zeros_like(p)
    u = np.broadcast_to(np.array([0.0, 1.0, 0.0]) if up is None else np.asarray(up, float), (g, 3))
    x = np.cross(u, t[:, 0])
    bad = np.linalg.norm(x, axis=1) < 1e-3
    x[bad] = np.cross([1.0, 0.1, 0.0], t[bad, 0])
    s[:, 0] = unit(x)
    for i in range(1, n):
        q = s[:, i - 1] - t[:, i] * (s[:, i - 1] * t[:, i]).sum(1, keepdims=True)
        s[:, i] = unit(q)
    return t, s, np.cross(t, s)


class Locks:
    """一束一束的頭髮：每一束跟著兩條附近的線（`Strings`），自己再偏一點、扭一點。扁的管子，越到尾巴越細"""

    def __init__(self, fig, name, strings, mat, count, radius, spread, rings=26, sides=6, flat=0.45, seed=1, short=0.55, wave=0.0, share=1.0, taper=0.7, groups=None):
        self.f, self.s, self.rings, self.sides = fig, strings, rings, sides
        r = np.random.default_rng(seed)
        g = strings.g
        self.a = np.arange(count) % g
        self.b = np.clip(self.a + r.choice([-1, 1], count), 0, g - 1)
        self.k = r.random(count) * 0.5 * share
        if groups is not None:
            # 不同群的線不混在一起（左右兩綹混起來會跑到臉前面）
            q = np.asarray(groups)
            self.b = np.where(q[self.a] == q[self.b], self.b, self.a)
        self.off = (r.random((count, 2)) - 0.5) * 2 * spread
        self.long = 1 - r.random(count) ** 1.5 * short
        if groups is not None:
            self.off = self.off * np.where(np.asarray(groups)[self.a] != 0, 0.35, 1.0)[:, None]
        self.rad = radius * (0.6 + 0.8 * r.random(count))
        self.tw = (r.random(count) - 0.5) * 3
        self.wave, self.ph = wave, r.random(count) * TAU
        self.flat, self.taper = flat, taper
        v = np.linspace(0, 1, rings)
        self.v = v
        ang = np.arange(sides) / sides * TAU
        self.c, self.d = np.cos(ang), np.sin(ang)
        i = np.arange(rings - 1)[:, None] * sides + np.arange(sides)[None]
        j = np.arange(rings - 1)[:, None] * sides + (np.arange(sides)[None] + 1) % sides
        f = np.stack([i, i + sides, j + sides, j], -1).reshape(-1, 4)
        f = (np.arange(count)[:, None, None] * rings * sides + f[None]).reshape(-1, 4)
        n = count * rings * sides
        tone = np.repeat(r.random(count), rings * sides)
        self.o = keep(f'{fig.name} {name}', np.zeros((n, 3)), f[:, ::-1], mat, attrs={'along': np.tile(np.repeat(v, sides), count), 'tone': tone}, where=fig.where)
        self.o['glow'] = 1.0
        fig.live.append(self)

    def step(self, dt, t):
        c = smooth_lines(self.s.p, self.rings + 8)
        p = c[self.a] * (1 - self.k[:, None, None]) + c[self.b] * self.k[:, None, None]
        # 短一點的髮束：只走到 `long`
        s = self.v[None] * self.long[:, None] * (p.shape[1] - 1)
        i = np.clip(s.astype(int), 0, p.shape[1] - 2)
        u = (s - i)[..., None]
        row = np.arange(len(p))[:, None]
        p = p[row, i] * (1 - u) + p[row, i + 1] * u
        tn, side, top = carry(p)
        k = self.f.size
        w = self.v[None, :, None]
        grow = smooth(0, 0.35, w) * (1 + 0.8 * w)
        wav = self.wave * np.sin(self.v[None] * 9 + self.ph[:, None] - t * 1.1)[..., None] * w
        p = p + (side * (self.off[:, :1, None] * grow + wav) + top * (self.off[:, 1:, None] * grow + wav * 0.6)) * k
        tn, side, top = carry(p)
        r = self.rad[:, None] * (np.sin(np.clip(self.v[None] * 0.96 + 0.04, 0, 1) ** self.taper * math.pi) ** 0.75 * 0.9 + 0.1 * (1 - self.v[None])) * k
        a = self.tw[:, None] * self.v[None]
        ca, sa = np.cos(a)[..., None], np.sin(a)[..., None]
        x, y = side * ca + top * sa, top * ca - side * sa
        q = p[:, :, None] + (x[:, :, None] * self.c[None, None, :, None] + y[:, :, None] * self.d[None, None, :, None] * self.flat) * r[:, :, None, None]
        self.o.data.vertices.foreach_set('co', V(q.reshape(-1, 3)).astype(np.float32).ravel())
        self.o.data.update()


class Veil:
    """一片布：幾條並排的線之間拉一張面（披帛、廣袖、披風）。`wide` 給一條線時是帶子的寬"""

    def __init__(self, fig, name, strings, mat, rows=40, cols=8, wide=None, ruffle=0.0, sub=1, thick=0.0, normal=None, shape=None):
        self.f, self.s, self.rows, self.cols, self.wide, self.ruffle, self.shape = fig, strings, rows, cols, wide, ruffle, shape
        g = strings.g if wide is not None else 1
        self.sheets = g
        i = np.arange(rows - 1)[:, None] * (cols + 1) + np.arange(cols)[None]
        f = np.stack([i, i + cols + 1, i + cols + 2, i + 1], -1).reshape(-1, 4)
        n = rows * (cols + 1)
        f = (np.arange(g)[:, None, None] * n + f[None]).reshape(-1, 4)
        u, v = np.meshgrid(np.linspace(0, 1, cols + 1), np.linspace(0, 1, rows))
        uv = np.tile(np.stack([u, v], -1).reshape(-1, 2), (g, 1))
        self.u, self.v = np.linspace(0, 1, cols + 1), np.linspace(0, 1, rows)
        self.normal = normal
        self.o = keep(f'{fig.name} {name}', np.zeros((n * g, 3)), f, mat, uv=uv, attrs={'along': uv[:, 1], 'across': uv[:, 0]}, where=fig.where)
        if thick:
            s = self.o.modifiers.new('solid', 'SOLIDIFY')
            s.thickness, s.offset = thick * 12, 0
        if sub:
            s = self.o.modifiers.new('sub', 'SUBSURF')
            s.levels = s.render_levels = sub
        self.o['glow'] = 1.0
        fig.live.append(self)

    def step(self, dt, t):
        c = smooth_lines(self.s.p, self.rows)
        k = self.f.size
        if self.wide is None:
            # 橫著也用平滑曲線接起來
            q = smooth_lines(c.transpose(1, 0, 2), self.cols + 1)
        else:
            up = None
            if self.normal is not None:
                m = self.f.m[self.f.rig[self.s.bone]]
                up = unit(np.broadcast_to(np.asarray(self.normal, float), (self.s.g, 3)) @ m[:3, :3].T)
            tn, side, top = carry(c, up)
            v = self.v[None, :, None]
            w = np.asarray(self.wide(v[0, :, 0]) if callable(self.wide) else np.full(self.rows, self.wide)) * k
            a = 0.9 * np.sin(v * 5 - t * 0.8 + np.arange(self.s.g)[:, None, None] * 2.1) * smooth(0.05, 0.6, v)
            x, y = side * np.cos(a) + top * np.sin(a), top * np.cos(a) - side * np.sin(a)
            e = (self.u - 0.5)[None, None, :, None]
            fold = np.sin(self.u * TAU * 1.5 + 1.0)[None, None, :, None] * 0.09 * w[None, :, None, None]
            q = c[:, :, None] + x[:, :, None] * e * w[None, :, None, None] + y[:, :, None] * fold
        if self.ruffle:
            tn = unit(np.gradient(q, axis=-3))
            ac = unit(np.gradient(q, axis=-2))
            nn = np.cross(ac, tn)
            v = self.v.reshape([-1, 1, 1])
            q = q + nn * (self.ruffle * k * np.sin(self.u[None, :, None] * TAU * 2.5 + v * 3 - t * 0.7) * smooth(0.1, 1.0, v))
        self.o.data.vertices.foreach_set('co', V(q.reshape(-1, 3)).astype(np.float32).ravel())
        self.o.data.update()
