"""星穹討伐角色的工具：網格、骨架和權重、貼圖集、匯出成遊戲讀的檔案。

座標跟遊戲一樣：y 往上、角色面向 +z、左手邊是 +x，單位是公尺，腳底在 y = 0。
"""
import json
import math
import struct
import zlib

import bpy  # Blender：mathutils 要先載入它才找得到
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageFilter

TAU = math.pi * 2
#: 一個角色最多幾根骨頭（權重先存成整張表，最後才挑最重的四根）
BONES = 220
#: 輸出的時候最多幾根（沒用到的會先拿掉）
MOST = 144
#: 貼圖集用幾點一格來排
CELL = 16
GUTTER = 6
#: 材質的種類（`Mesh.look` 的第二欄）
CLOTH, HAIR, SKIN = 0.0, 0.5, 1.0


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


# ───────────────────────── 骨架 ─────────────────────────


class Rig:
    def __init__(self):
        self.names, self.parents, self.heads = [], [], []
        #: 會飄的骨頭：每一串從根到尾，加上彈簧的參數
        self.springs = []

    def add(self, name, parent, head):
        assert name not in self.names, name
        self.names.append(name)
        self.parents.append(-1 if parent is None else self[parent])
        self.heads.append(np.asarray(head, float))
        assert len(self.names) <= BONES
        return len(self.names) - 1

    def __getitem__(self, name):
        return self.names.index(name)

    def __contains__(self, name):
        return name in self.names

    def head(self, name):
        return self.heads[self[name]]

    def chain(self, name, parent, points, stiff=90, drag=6, gravity=0, wind=6, radius=0.02, kind='cloth', limit=0):
        """一串會飄的骨頭：`points` 是每一節的位置，最後一點是尾端（沒有自己的骨頭）。回傳每一節的編號。

        `stiff` 是多想回到原本的角度、`drag` 是多快停下來、`gravity` 是多想往下垂、`wind` 是多會被風帶走：
        停下來時指的方向 = `stiff`×原本的方向 + `gravity`×往下 + `wind`×風速（公尺／秒）。`kind` 決定會被身體的哪裡推開。
        `limit` 是每一節最多可以彎幾度（0 是不限制）
        """
        ids = []
        for i, p in enumerate(points[:-1]):
            ids.append(self.add(f'{name}{i}', parent if i == 0 else f'{name}{i - 1}', p))
        self.springs.append(
            dict(bones=ids, tail=np.asarray(points[-1], float), stiff=stiff, drag=drag, gravity=gravity, wind=wind, radius=radius, kind=kind, limit=limit)
        )
        return ids


# ───────────────────────── 網格 ─────────────────────────


class Mesh:
    """三角形網格。`w` 是每個頂點對每根骨頭的權重（整張表）、`uv` 是貼圖集裡的位置（左上角是原點）。
    `look` 是每個頂點的三個標記（0～1）：陰影（1 是全亮）、哪一種材質（`CLOTH`、`HAIR`、`SKIN`）、描邊多粗"""

    def __init__(self, p, f, uv=None, w=None, n=None, look=None):
        self.p = np.asarray(p, float).reshape(-1, 3)
        self.f = np.asarray(f, int).reshape(-1, 3)
        k = len(self.p)
        self.uv = np.zeros((k, 2)) if uv is None else np.asarray(uv, float)
        self.w = np.zeros((k, BONES), np.float32) if w is None else w
        self.n = n
        self.look = np.tile([1.0, CLOTH, 1.0], (k, 1)) if look is None else np.asarray(look, float)

    def copy(self):
        return Mesh(self.p.copy(), self.f.copy(), self.uv.copy(), self.w.copy(), None if self.n is None else self.n.copy(), self.look.copy())

    def tag(self, kind=None, line=None):
        if kind is not None:
            self.look[:, 1] = kind
        if line is not None:
            self.look[:, 2] = line
        return self

    def bind(self, bone):
        """整塊跟著一根骨頭"""
        self.w[:] = 0
        self.w[:, bone] = 1
        return self

    def pick(self, faces):
        """只留下這些面（布林或編號）"""
        f = self.f[faces]
        used, inv = np.unique(f, return_inverse=True)
        return Mesh(self.p[used], inv.reshape(-1, 3), self.uv[used], self.w[used], None if self.n is None else self.n[used], self.look[used])

    def move(self, matrix=None, offset=None, scale=None):
        if scale is not None:
            self.p = self.p * scale
        if matrix is not None:
            self.p = self.p @ np.asarray(matrix, float).T
            if self.n is not None:
                self.n = self.n @ np.asarray(matrix, float).T
        if offset is not None:
            self.p = self.p + np.asarray(offset, float)
        return self

    def flip(self):
        self.f = self.f[:, ::-1]
        if self.n is not None:
            self.n = -self.n
        return self

    def mirrored(self, rig):
        """左右鏡射（左邊的骨頭換成右邊的）"""
        m = self.copy()
        m.p[:, 0] *= -1
        if m.n is not None:
            m.n[:, 0] *= -1
        m.f = m.f[:, ::-1]
        m.w = m.w[:, mirror_index(rig)]
        return m

    def normals(self, crease=None):
        """照形狀算平滑的法線：同一個位置的頂點（貼圖的接縫）一起算。`crease` 是超過幾度就算稜線（要先把那裡的頂點拆開）"""
        a, b, c = (self.p[self.f[:, i]] for i in range(3))
        fn = np.cross(b - a, c - a)
        if crease is not None:
            self._split(unit(fn), math.cos(math.radians(crease)))
            a, b, c = (self.p[self.f[:, i]] for i in range(3))
        ang = lambda u, v: np.arccos(np.clip((unit(u) * unit(v)).sum(1), -1, 1))
        w = np.stack([ang(b - a, c - a), ang(c - b, a - b), ang(a - c, b - c)], 1)
        fn = unit(fn)
        if crease is None:
            _, key = np.unique(np.round(self.p * 20000).astype(np.int64), axis=0, return_inverse=True)
            key = key.ravel()
        else:
            key = self._group
        acc = np.zeros((key.max() + 1, 3))
        for i in range(3):
            np.add.at(acc, key[self.f[:, i]], fn * w[:, i : i + 1])
        self.n = unit(acc[key])
        return self

    def _split(self, fn, cos):
        """把夾角太大的面在共用的頂點上拆開"""
        _, spot = np.unique(np.round(self.p * 20000).astype(np.int64), axis=0, return_inverse=True)
        spot = spot.ravel()
        corners = {}
        for fi, tri in enumerate(self.f):
            for k in range(3):
                corners.setdefault(spot[tri[k]], []).append((fi, k))
        p, uv, w, look, group, new_f, made, count = [], [], [], [], [], self.f.copy(), {}, 0
        for lst in corners.values():
            sets = []
            for fi, k in lst:
                for s in sets:
                    if (fn[s[0][0]] * fn[fi]).sum() > cos or any((fn[o[0]] * fn[fi]).sum() > cos for o in s):
                        s.append((fi, k))
                        break
                else:
                    sets.append([(fi, k)])
            for s in sets:
                for fi, k in s:
                    v = self.f[fi, k]
                    key = (count, v)
                    if key not in made:
                        made[key] = len(p)
                        p.append(self.p[v]), uv.append(self.uv[v]), w.append(self.w[v]), look.append(self.look[v]), group.append(count)
                    new_f[fi, k] = made[key]
                count += 1
        self.p, self.uv, self.w, self.look, self.f = np.array(p), np.array(uv), np.array(w, np.float32), np.array(look), new_f
        self._group = np.array(group)

    def soften(self, rounds=2, k=0.5):
        """權重往隔壁抹平（衣服的關節處才不會折出稜線）"""
        _, key = np.unique(np.round(self.p * 20000).astype(np.int64), axis=0, return_inverse=True)
        key = key.ravel()
        m = key.max() + 1
        e = np.concatenate([self.f[:, [0, 1]], self.f[:, [1, 2]], self.f[:, [2, 0]]])
        e = key[e]
        e = np.unique(np.concatenate([e, e[:, ::-1]]), axis=0)
        e = e[e[:, 0] != e[:, 1]]
        used = np.flatnonzero(self.w.any(0))
        w = np.zeros((m, len(used)))
        w[key] = self.w[:, used]
        deg = np.bincount(e[:, 0], minlength=m)[:, None]
        for _ in range(rounds):
            s = np.zeros_like(w)
            np.add.at(s, e[:, 0], w[e[:, 1]])
            w = np.where(deg > 0, w * (1 - k) + s / np.maximum(deg, 1) * k, w)
        self.w[:, used] = w[key]
        return self


def cut(m, field, at):
    """沿著 `field`（每個頂點一個數）等於 `at` 的地方剪開，留下比較小的那一邊。回傳網格和切口上的頂點"""
    d = np.asarray(field, float) - at
    keep = d <= 0
    n = keep[m.f].sum(1)
    f = [m.f[n == 3]]
    made, a_, b_, t_ = {}, [], [], []

    def cross(i, j):
        key = (min(i, j), max(i, j))
        if key not in made:
            made[key] = len(m.p) + len(a_)
            a_.append(i), b_.append(j), t_.append(d[i] / (d[i] - d[j]))
        return made[key]

    extra = []
    for k in np.flatnonzero((n == 1) | (n == 2)):
        t = m.f[k]
        # 轉到「自己一國的那個頂點」在第一個
        lone = keep[t] if n[k] == 1 else ~keep[t]
        i = int(np.flatnonzero(lone)[0])
        a, b, c = t[i], t[(i + 1) % 3], t[(i + 2) % 3]
        p, q = cross(a, b), cross(a, c)
        extra += [(a, p, q)] if n[k] == 1 else [(p, b, c), (p, c, q)]
    f = np.concatenate([*f, np.array(extra, int).reshape(-1, 3)])
    a_, b_, t = np.array(a_, int), np.array(b_, int), np.array(t_)[:, None]
    mix = lambda x: np.concatenate([x, x[a_] * (1 - t) + x[b_] * t])
    whole = Mesh(mix(m.p), f, mix(m.uv), mix(m.w).astype(np.float32), None if m.n is None else unit(mix(m.n)), mix(m.look))
    used = np.unique(f)
    rim = np.flatnonzero(used >= len(m.p))
    return whole.pick(np.arange(len(f))), rim


def loop(m, rim, axis):
    """切口上的頂點繞著 `axis` 排成一圈（位置一樣的只留一個），給 `tailor.edge` 縫滾邊"""
    p = m.p[rim]
    c = p.mean(0)
    s = unit(np.cross(axis, [0.1, 0.2, 1.0]))
    t = np.cross(axis, s)
    o = np.argsort(np.arctan2((p - c) @ t, (p - c) @ s))
    out = []
    for i in rim[o]:
        if not out or np.linalg.norm(m.p[i] - m.p[out[-1]]) > 1e-4:
            out.append(i)
    if np.linalg.norm(m.p[out[0]] - m.p[out[-1]]) < 1e-4:
        out.pop()
    return np.array(out)


def mirror_index(rig):
    out = np.arange(BONES)
    for i, n in enumerate(rig.names):
        o = None
        if n.endswith('L') or 'L_' in n:
            o = n[:-1] + 'R' if n.endswith('L') else n.replace('L_', 'R_')
        elif n.endswith('R') or 'R_' in n:
            o = n[:-1] + 'L' if n.endswith('R') else n.replace('R_', 'L_')
        elif len(n) > 1 and n[-2] in 'LR' and n[-1].isdigit():
            o = n[:-2] + ('R' if n[-2] == 'L' else 'L') + n[-1]
        if o is not None:
            assert o in rig, (n, o)
            out[i] = rig[o]
    return out


def tidy(rig, meshes, keep=()):
    """沒有布跟著的骨頭拿掉（底模的頭髮有的不要了、有的併到頭上）"""
    n = len(rig.names)
    need = np.zeros(n, bool)
    need[: rig['toeR'] + 1] = True
    for m in meshes:
        need |= (m.w[:, :n] > 0.004).any(0)
    for name in keep:
        need[rig[name]] = True
    for i in range(n - 1, -1, -1):
        if need[i] and rig.parents[i] >= 0:
            need[rig.parents[i]] = True
    to = np.full(n, -1)
    to[need] = np.arange(need.sum())
    springs = []
    for s in rig.springs:
        left = [i for i in s['bones'] if need[i]]
        if left:
            # 後面幾節沒有布：尾端就是下一節的位置
            if len(left) < len(s['bones']):
                s['tail'] = rig.heads[s['bones'][len(left)]]
            springs.append({**s, 'bones': [int(to[i]) for i in left]})
    rig.springs = springs
    for m in meshes:
        w = np.zeros_like(m.w)
        w[:, : need.sum()] = m.w[:, :n][:, need]
        m.w = w
    rig.parents = [int(to[p]) if p >= 0 else -1 for p, k in zip(rig.parents, need) if k]
    rig.heads = [h for h, k in zip(rig.heads, need) if k]
    rig.names = [x for x, k in zip(rig.names, need) if k]
    assert len(rig.names) <= MOST, len(rig.names)


def join(*meshes):
    ms = [m for m in meshes if m is not None and len(m.p)]
    at, f = 0, []
    for m in ms:
        f.append(m.f + at)
        at += len(m.p)
        if m.n is None:
            m.normals()
    return Mesh(
        np.concatenate([m.p for m in ms]),
        np.concatenate(f),
        np.concatenate([m.uv for m in ms]),
        np.concatenate([m.w for m in ms]),
        np.concatenate([m.n for m in ms]),
        np.concatenate([m.look for m in ms]),
    )


def grid(nu, nv, fn, flip=False, us=None, vs=None):
    """參數曲面：`fn(u, v)` 收兩個陣列、回傳 (…, 3)。u 往右（從外面看）、v 往下；uv 就是 (u, v)"""
    us = np.linspace(0, 1, nu + 1) if us is None else np.asarray(us, float)
    vs = np.linspace(0, 1, nv + 1) if vs is None else np.asarray(vs, float)
    nu, nv = len(us) - 1, len(vs) - 1
    u, v = np.meshgrid(us, vs)
    p = np.asarray(fn(u, v), float).reshape(-1, 3)
    i = np.arange(nv)[:, None] * (nu + 1) + np.arange(nu)[None]
    a, b, c, d = i, i + 1, i + nu + 1, i + nu + 2
    f = np.stack([np.stack([a, c, b], -1), np.stack([b, c, d], -1)], 2).reshape(-1, 3)
    m = Mesh(p, f, np.stack([u, v], -1).reshape(-1, 2))
    # 收成一點的地方（帽尖、球的兩極）會有沒有面積的三角形
    a, b, c = (m.p[m.f[:, k]] for k in range(3))
    m = m.pick(np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-12)
    return m.flip() if flip else m


def frames(path, up=(0, 1, 0)):
    """沿著一條線的座標系：切線、旁邊、上面"""
    path = np.asarray(path, float)
    t = unit(np.gradient(path, axis=0))
    side = np.zeros_like(t)
    s = np.cross(np.asarray(up, float), t[0])
    if np.linalg.norm(s) < 1e-3:
        s = np.cross([1, 0, 0], t[0])
    side[0] = unit(s)
    for i in range(1, len(t)):
        s = side[i - 1] - t[i] * (side[i - 1] @ t[i])
        side[i] = unit(s)
    return t, side, np.cross(t, side)


def spline(points, n, closed=False):
    """通過每一點的平滑曲線（Catmull-Rom，照弦長分配）"""
    q = np.asarray(points, float)
    if closed:
        q = np.concatenate([q[-1:], q, q[:2]])
    else:
        q = np.concatenate([[2 * q[0] - q[1]], q, [2 * q[-1] - q[-2]]])
    d = np.maximum(np.linalg.norm(np.diff(q, axis=0), axis=1), 1e-6) ** 0.5
    t = np.concatenate([[0], np.cumsum(d)])
    s = np.linspace(t[1], t[-2], n + 1 if closed else n)
    out = np.zeros((len(s), q.shape[1]))
    for k, x in enumerate(s):
        i = int(np.clip(np.searchsorted(t, x, 'right') - 1, 1, len(q) - 3))
        t0, t1, t2, t3 = t[i - 1 : i + 3]
        p0, p1, p2, p3 = q[i - 1 : i + 3]
        a1 = (t1 - x) / (t1 - t0) * p0 + (x - t0) / (t1 - t0) * p1
        a2 = (t2 - x) / (t2 - t1) * p1 + (x - t1) / (t2 - t1) * p2
        a3 = (t3 - x) / (t3 - t2) * p2 + (x - t2) / (t3 - t2) * p3
        b1 = (t2 - x) / (t2 - t0) * a1 + (x - t0) / (t2 - t0) * a2
        b2 = (t3 - x) / (t3 - t1) * a2 + (x - t1) / (t3 - t1) * a3
        out[k] = (t2 - x) / (t2 - t1) * b1 + (x - t1) / (t2 - t1) * b2
    return out[:-1] if closed else out


def tube(path, radius, sides=6, closed=False, flat=1.0, up=(0, 1, 0), twist=0.0, caps=True):
    """沿著線掃一圈：`radius` 是數字或每一點的粗細；`flat` 小於 1 就壓扁。u 繞一圈、v 沿著線"""
    path = np.asarray(path, float)
    if closed:
        path = np.concatenate([path, path[:1]])
    n = len(path)
    r = np.broadcast_to(np.asarray(radius, float), (n,)).copy()
    if closed:
        ring = np.concatenate([path[-2:-1], path, path[1:2]])
        t, side, top = (x[1:-1] for x in frames(ring, up))
        # 接回起點時框架可能轉了一點，平均攤回去
        a = math.atan2(side[-1] @ top[0], side[-1] @ side[0])
        k = np.linspace(0, 1, n)[:, None] * -a
        side, top = side * np.cos(k) + top * np.sin(k), top * np.cos(k) - side * np.sin(k)
    else:
        t, side, top = frames(path, up)
    ang = np.linspace(0, TAU, sides + 1)
    tw = np.linspace(0, twist, n)[:, None]
    c, s = np.cos(ang + tw), np.sin(ang + tw) * flat
    p = path[:, None] + (side[:, None] * c[..., None] + top[:, None] * s[..., None]) * r[:, None, None]
    m = grid(sides, n - 1, lambda u, v: p, flip=True)
    if caps and not closed:
        ends = []
        for i, sgn in ((0, -1), (n - 1, 1)):
            if r[i] < 1e-4:
                continue
            ringp = p[i, :-1]
            q = np.concatenate([ringp, path[i : i + 1]])
            k = len(ringp)
            f = np.stack([np.arange(k), (np.arange(k) + 1) % k, np.full(k, k)], 1)
            uv = np.concatenate([np.stack([ang[:-1] / TAU, np.full(k, i / (n - 1))], 1), [[0.5, i / (n - 1)]]])
            ends.append(Mesh(q, f[:, ::-1] if sgn < 0 else f, uv))
        if ends:
            m = join(m.normals(), *(e.normals() for e in ends))
    return m


def ribbon(path, width, normal, thick=0.0):
    """扁的帶子：`normal` 是每一點朝外的方向。u 橫過去、v 沿著帶子"""
    path = np.asarray(path, float)
    n = len(path)
    t = unit(np.gradient(path, axis=0))
    nn = np.broadcast_to(np.asarray(normal, float), (n, 3))
    side = unit(np.cross(nn, t))
    w = np.broadcast_to(np.asarray(width, float), (n,))[:, None] / 2
    rows = np.stack([path - side * w, path + side * w], 1)
    m = grid(1, n - 1, lambda u, v: rows, flip=False)
    m.normals()
    if (m.n[: 2] @ nn[0]).mean() < 0:
        m.flip()
    return shell(m, thick) if thick else m


def shell(m, thick, inner_uv=None, rim=True):
    """有厚度的布：外面一層、往裡面 `thick` 公尺再一層（花樣可以不同），開口的邊用一圈窄面封起來"""
    if m.n is None:
        m.normals()
    th = np.broadcast_to(np.asarray(thick, float), (len(m.p),))[:, None]
    inner = Mesh(m.p - m.n * th, m.f[:, ::-1], (m.uv if inner_uv is None else inner_uv(m.uv)).copy(), m.w.copy(), -m.n, m.look.copy())
    parts = [m, inner]
    if rim:
        _, key = np.unique(np.round(m.p * 20000).astype(np.int64), axis=0, return_inverse=True)
        key = key.ravel()
        e = np.concatenate([m.f[:, [0, 1]], m.f[:, [1, 2]], m.f[:, [2, 0]]])
        k = key[e]
        lo, hi = k.min(1), k.max(1)
        _, inv, cnt = np.unique(lo * (key.max() + 1) + hi, return_inverse=True, return_counts=True)
        e = e[(cnt[inv.ravel()] == 1) & (lo != hi)]
        if len(e):
            q = np.concatenate([m.p[e[:, 0]], m.p[e[:, 1]], inner.p[e[:, 0]], inner.p[e[:, 1]]])
            c = len(e)
            i = np.arange(c)
            f = np.concatenate([np.stack([i, i + 2 * c, i + c], 1), np.stack([i + c, i + 2 * c, i + 3 * c], 1)])
            r = Mesh(q, f, np.concatenate([m.uv[e[:, 0]], m.uv[e[:, 1]]] * 2), np.concatenate([m.w[e[:, 0]], m.w[e[:, 1]]] * 2), None, np.concatenate([m.look[e[:, 0]], m.look[e[:, 1]]] * 2))
            parts.append(r.normals())
    return join(*parts)


def slab(outline, depth, bevel=0.0, dome=0.0):
    """把平面的形狀（逆時針的點，xy 平面）做成一塊板：`bevel` 是收邊、`dome` 是中間鼓起來。正面朝 +z"""
    q = np.asarray(outline, float)
    area = 0.5 * np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1])
    if area < 0:
        q = q[::-1]
    from mathutils.geometry import tessellate_polygon

    k = len(q)
    prev, nxt = unit(q - np.roll(q, 1, 0)), unit(np.roll(q, -1, 0) - q)
    nrm = unit(np.stack([prev[:, 1] + nxt[:, 1], -(prev[:, 0] + nxt[:, 0])], 1))
    inset = q - nrm * bevel
    tri = np.array(tessellate_polygon([[Vector((x, y, 0)) for x, y in inset]]))
    a, b, c = (inset[tri[:, i]] for i in range(3))
    cr = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    tri[cr < 0] = tri[cr < 0][:, ::-1]
    lo, hi = q.min(0), q.max(0)
    uv = lambda s: np.stack([(s[:, 0] - lo[0]) / (hi[0] - lo[0]), 1 - (s[:, 1] - lo[1]) / (hi[1] - lo[1])], 1)
    z = lambda s, h: np.column_stack([s, np.full(len(s), h)])
    front = Mesh(z(inset, depth / 2), tri, uv(inset))
    if dome:
        mid = inset.mean(0)
        front = Mesh(np.concatenate([z(inset, depth / 2), [[*mid, depth / 2 + dome]]]), np.stack([np.arange(k), (np.arange(k) + 1) % k, np.full(k, k)], 1), np.concatenate([uv(inset), uv(np.vstack([q, mid]))[-1:]]))
    parts = [front]
    rings = [z(inset, depth / 2), z(q, depth / 2 - bevel), z(q, -depth / 2 + bevel), z(inset, -depth / 2)] if bevel else [z(q, depth / 2), z(q, -depth / 2)]
    for r0, r1 in zip(rings, rings[1:]):
        i = np.arange(k)
        j = (i + 1) % k
        parts.append(Mesh(np.concatenate([r0, r1]), np.concatenate([np.stack([i, i + k, j], 1), np.stack([j, i + k, j + k], 1)]), np.concatenate([uv(q), uv(q)])))
    back = Mesh(z(inset, -depth / 2), tri[:, ::-1], uv(inset))
    parts.append(back)
    at, p, f, t = 0, [], [], []
    for m in parts:
        p.append(m.p), f.append(m.f + at), t.append(m.uv)
        at += len(m.p)
    m = Mesh(np.concatenate(p), np.concatenate(f), np.concatenate(t))
    return m.normals(crease=28)


def basis(x, y, z):
    """把 (x, y, z) 三個方向排成矩陣（每一欄是新的軸）"""
    return np.stack([np.asarray(x, float), np.asarray(y, float), np.asarray(z, float)], 1)


def turn(axis, angle):
    a = unit(np.asarray(axis, float))
    k = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + math.sin(angle) * k + (1 - math.cos(angle)) * k @ k


# ───────────────────────── 貼著身體 ─────────────────────────


class Skin:
    """身體的表面：找最近的點、往外打一條線量粗細、把權重抄給衣服"""

    def __init__(self, m):
        self.m = m
        self.tree = BVHTree.FromPolygons([Vector(p) for p in m.p], [tuple(map(int, f)) for f in m.f])

    def nearest(self, pts):
        loc, nor, idx, dist = [], [], [], []
        for p in np.asarray(pts, float).reshape(-1, 3):
            l, n, i, d = self.tree.find_nearest(Vector(p))
            loc.append(l), nor.append(n), idx.append(i), dist.append(d)
        return np.array(loc), np.array(nor), np.array(idx), np.array(dist)

    def weights(self, pts):
        loc, _, idx, _ = self.nearest(pts)
        tri = self.m.f[idx]
        a, b, c = (self.m.p[tri[:, k]] for k in range(3))
        v0, v1, v2 = b - a, c - a, loc - a
        d00, d01, d11 = (v0 * v0).sum(1), (v0 * v1).sum(1), (v1 * v1).sum(1)
        d20, d21 = (v2 * v0).sum(1), (v2 * v1).sum(1)
        den = np.maximum(d00 * d11 - d01 * d01, 1e-14)
        v = np.clip((d11 * d20 - d01 * d21) / den, 0, 1)
        w = np.clip((d00 * d21 - d01 * d20) / den, 0, 1)
        u = np.clip(1 - v - w, 0, 1)
        s = u + v + w
        return (self.m.w[tri[:, 0]] * (u / s)[:, None] + self.m.w[tri[:, 1]] * (v / s)[:, None] + self.m.w[tri[:, 2]] * (w / s)[:, None]).astype(np.float32)

    def dress(self, m, rounds=3):
        """衣服照最近的身體抄權重，再抹平"""
        m.w = self.weights(m.p)
        return m.soften(rounds)

    def reach(self, origin, direction, far=0.6):
        """從裡面往外打，最後穿出身體的地方離原點多遠（沒打到是 0）"""
        o, d = Vector(origin), Vector(direction).normalized()
        best, at = 0.0, 0.0
        for _ in range(24):
            hit = self.tree.ray_cast(o + d * at, d, far - at)
            if hit[0] is None:
                break
            best = at + hit[3]
            at = best + 1e-4
        return best


# ───────────────────────── 貼圖集 ─────────────────────────


def hexa(c, a=1.0):
    return ((c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255, a)


class Atlas:
    """一個角色一張大圖：`base` 是顏色（透明的地方會被剪掉），`mask` 的紅是金屬、綠是發光、藍是陰影（白的不加暗）"""

    def __init__(self, size=2048):
        self.size = size
        self.base = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        self.mask = Image.new('RGB', (size, size), (0, 0, 255))
        self.rects = {}
        self.full = np.zeros((size // CELL, size // CELL), bool)

    def room(self, name, w, h):
        """找一塊空的地方。大的先放才放得下：可以一開始就先叫一輪，之後再叫同一個名字不會重放"""
        if name in self.rects:
            return self
        a, b = math.ceil(h / CELL), math.ceil(w / CELL)
        n = len(self.full)
        # 每個位置往右下 a×b 格裡有幾格被占了
        s = np.pad(np.cumsum(np.cumsum(self.full, 0), 1), ((1, 0), (1, 0)))
        used = s[a:, b:] - s[:-a, b:] - s[a:, :-b] + s[:-a, :-b]
        free = np.argwhere(used == 0)
        assert len(free), f'貼圖集放不下 {name}（{w}×{h}）；已經用了 {self.full.mean():.0%}'
        y, x = free[np.lexsort((free[:, 1], free[:, 0] + a > n, free[:, 0]))[0]]
        self.full[y : y + a, x : x + b] = True
        self.rects[name] = (x * CELL, y * CELL, w, h)
        return self

    def put(self, name, image, mask=None):
        """貼上去；四周留一圈 `GUTTER` 點、填上邊緣的顏色，遠看縮小時才不會吃到隔壁的"""
        x, y, w, h = self.rects[name]
        size = (w - 2 * GUTTER, h - 2 * GUTTER)
        around = ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0))
        im = bleed(image.convert('RGBA').resize(size, Image.LANCZOS))
        self.base.paste(Image.fromarray(np.pad(np.asarray(im), around, 'edge')), (x, y))
        if mask is not None:
            k = np.asarray(mask.convert('RGB').resize(size, Image.LANCZOS))
            self.mask.paste(Image.fromarray(np.pad(k, around, 'edge')), (x, y))

    def place(self, m, name, u=(0, 1), v=(0, 1)):
        """把網格的 uv（0～1）放進這一格"""
        x, y, w, h = self.rects[name]
        s = np.clip(m.uv, 0, 1)
        s = np.stack([lerp(u[0], u[1], s[:, 0]), lerp(v[0], v[1], s[:, 1])], 1)
        m.uv = np.stack([(x + GUTTER + s[:, 0] * (w - 2 * GUTTER)) / self.size, (y + GUTTER + s[:, 1] * (h - 2 * GUTTER)) / self.size], 1)
        return m

    def fill(self):
        """沒用到的地方也填滿旁邊的顏色、當成不透明的"""
        a = np.asarray(self.base).copy()
        free = np.kron(~self.full, np.ones((CELL, CELL), bool))
        a[free] = 0
        b = np.asarray(bleed(Image.fromarray(a), 9)).copy()
        a[free] = b[free]
        a[free, 3] = 255
        self.base = Image.fromarray(a, 'RGBA')
        return self


def bleed(im, rounds=8):
    """透明的地方填上旁邊的顏色（邊緣才不會有一圈黑）；透明度不變"""
    a = np.asarray(im).astype(np.float32)
    rgb, al = a[..., :3], a[..., 3:]
    if al.min() > 250:
        return im
    solid = (al > 8).astype(np.float32)
    acc, cov = rgb * solid, solid
    out = np.where(solid > 0, rgb, 0)
    done = solid.copy()
    for i in range(rounds):
        r = 2**i
        b = lambda z: np.asarray(Image.fromarray(np.clip(z, 0, 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(r))).astype(np.float32)
        c = np.stack([b(acc[..., k]) for k in range(3)], -1)
        s = b(cov[..., 0] * 255)[..., None] / 255
        fill = np.where(s > 0.02, c / np.maximum(s, 0.02), 0)
        new = (done < 0.5) & (s > 0.02)
        out = np.where(new, fill, out)
        done = np.where(new, 1, done)
    return Image.fromarray(np.concatenate([np.clip(out, 0, 255), al], -1).astype(np.uint8), 'RGBA')


# ───────────────────────── 匯出 ─────────────────────────


def quant(x, lo, hi, bits):
    top = 2**bits - 1
    return np.clip(np.round((x - lo) / np.maximum(hi - lo, 1e-9) * top), 0, top).astype(np.int64)


def pack(columns, bits):
    """一欄一欄存、每個值只存跟前一個的差：一起壓縮時小很多。16 位元的拆成高低兩個位元組"""
    out = []
    for c in columns.T:
        d = np.diff(c, prepend=0) & (2**bits - 1)
        # 來回跳的小差值換成小的正數
        s = np.where(d >= 2 ** (bits - 1), d - 2**bits, d)
        z = np.where(s >= 0, s * 2, -s * 2 - 1).astype(np.uint32) & (2**bits - 1)
        if bits == 8:
            out.append(z.astype(np.uint8).tobytes())
        else:
            out.append((z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes())
    return b''.join(out)


def order(f, n):
    """三角形照頂點快取排一下、頂點照第一次用到的順序排：檔案小、顯示卡也快"""
    used, first = np.unique(f.ravel(), return_index=True)
    rank = np.empty(n, int)
    rank[used[np.argsort(first)]] = np.arange(len(used))
    return rank[f], used[np.argsort(first)]


def weights4(w):
    top = np.argsort(-w, 1)[:, :4]
    v = np.take_along_axis(w, top, 1)
    v = v / np.maximum(v.sum(1, keepdims=True), 1e-9)
    q = np.floor(v * 255).astype(int)
    q[:, 0] += 255 - q.sum(1)
    top[q == 0] = 0
    return top, q


def export(path, rig, parts, morphs, extra):
    """寫成一個檔案：檔頭（JSON）＋一塊一塊的陣列。`parts` 是 (名字, 網格)；`morphs` 是 {名字: {表情: 位移}}"""
    head = dict(bones=[], springs=[], parts=[], **extra)
    for n, p, h in zip(rig.names, rig.parents, rig.heads):
        head['bones'].append([n, p, *[round(float(x), 5) for x in h]])
    for s in rig.springs:
        head['springs'].append({**{k: (v if isinstance(v, (str, int)) else round(float(v), 4)) for k, v in s.items() if k not in ('bones', 'tail')}, 'bones': s['bones'], 'tail': [round(float(x), 5) for x in s['tail']]})
    blob = b''
    for name, m in parts:
        if m.n is None:
            m.normals()
        f, keep = order(m.f, len(m.p))
        p, n, uv, w, look = m.p[keep], m.n[keep], m.uv[keep], m.w[keep], m.look[keep]
        lo, hi = p.min(0), p.max(0)
        j, q = weights4(w)
        info = dict(name=name, verts=len(p), tris=len(f), lo=[round(float(x), 5) for x in lo], hi=[round(float(x), 5) for x in hi], morphs=[])
        blobs = [pack(quant(p, lo, hi, 16), 16), pack(quant(unit(n), -1, 1, 8), 8), pack(quant(uv, 0, 1, 16), 16), pack(j, 8), pack(q, 8), pack(quant(look, 0, 1, 8), 8), pack(f, 16)]
        for key, d in (morphs.get(name) or {}).items():
            d = d[keep]
            top = float(np.abs(d).max())
            info['morphs'].append([key, round(top, 6)])
            blobs.append(pack(quant(d, -top, top, 8), 8))
        assert len(p) < 65536
        head['parts'].append(info)
        blob += b''.join(blobs)
    h = json.dumps(head, separators=(',', ':')).encode()
    h += b' ' * (-len(h) % 4)
    data = struct.pack('<4sI', b'HERO', len(h)) + h + blob
    path.write_bytes(data)
    return len(data), len(zlib.compress(data, 9))
