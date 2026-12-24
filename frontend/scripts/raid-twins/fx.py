"""招式的特效：預警圈、衝擊波、光束、隕石、水晶、光劍、火牆、火星、碎石……

每一件都是先做好、每一格再「擺到這個時間該有的樣子」（`at(…, t)`）；還沒開始或已經結束就藏起來。
會動的數字放在物件的自訂屬性裡（材質用 `OBJECT` 屬性讀），位置和大小用矩陣。
"""
import math

import bpy
import numpy as np
from mathutils import Matrix

from figure import FLIP, carry, smooth_lines
from kit import TAU, grid, lerp, smooth, turn, unit
from nodes import material, rgb
from stage import FIRE, ICE, V, group, keep, lamp

RED, BLUE, GOLD, WHITE = (1.0, 0.17, 0.045), (0.10, 0.36, 1.0), (1.0, 0.66, 0.20), (1.0, 0.93, 0.85)
GRAVITY = 15.0


def prop(g, k):
    return g.attr(k, 'Fac', 'OBJECT')


#: 熱度的顏色：冷的一端 → 最燙的一端
HEAT = {
    'fire': [(0.0, (0.20, 0.006, 0.004)), (0.30, (0.85, 0.055, 0.012)), (0.62, (1.0, 0.27, 0.045)), (1.0, (1.0, 0.62, 0.20))],
    'ice': [(0.0, (0.006, 0.02, 0.20)), (0.30, (0.02, 0.12, 0.85)), (0.62, (0.10, 0.42, 1.0)), (1.0, (0.55, 0.86, 1.0))],
    'gold': [(0.0, (0.25, 0.08, 0.01)), (0.35, (0.9, 0.38, 0.06)), (0.7, (1.0, 0.66, 0.20)), (1.0, (1.0, 0.90, 0.55))],
}


def tag_of(color):
    return 'ice' if color[2] > color[0] else 'gold' if color[1] > 0.5 else 'fire'


def heat(g, w, color, power=1.0):
    """`w` 是熱度（0～1，超過 1 更亮）：越熱越往黃（淡藍）走"""
    tag = tag_of(color)
    return g.emit(g.ramp(w, HEAT[tag]), g.math('MAXIMUM', w, 0.0) ** 1.35 * power * {'ice': 0.62, 'gold': 0.9}.get(tag, 1.0))


def ease(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def pop(x, over=1.7):
    """彈出來：衝過頭一點再回來"""
    x = np.clip(x, 0, 1)
    return 1 + (over + 1) * (x - 1) ** 3 + over * (x - 1) ** 2


class Thing:
    """一件（或幾件）一起動的特效"""

    def __init__(self, *objects, shadow=False):
        self.o = list(objects)
        for o in self.o:
            if not shadow:
                o.visible_shadow = False
            o.hide_render = True

    def show(self, on=True):
        # 只要設定一次，Blender 就會把整個場景重送一遍，所以有變才設
        for o in self.o:
            if o.hide_render == bool(on):
                o.hide_render = not on
        return on

    def set(self, **k):
        for o in self.o:
            for n, v in k.items():
                o[n] = float(v) if np.ndim(v) == 0 else [float(x) for x in v]
            o.update_tag(refresh={'OBJECT'})

    def put(self, at=(0, 0, 0), r=None, size=1.0):
        m = np.eye(4)
        m[:3, :3] = (np.eye(3) if r is None else r) * np.asarray(size, float)
        m[:3, 3] = at
        m = Matrix((FLIP @ m @ FLIP.T).tolist())
        for o in self.o:
            o.matrix_world = m


def sheet(name, p, f, mat, **attrs):
    return keep(name, p, f, mat, attrs=attrs, where=group('fx'))


def write(o, p):
    o.data.vertices.foreach_set('co', V(p.reshape(-1, 3)).astype(np.float32).ravel())
    o.data.update()


# ───────────────────────── 地板上的預警 ─────────────────────────


class Zone(Thing):
    """危險的範圍。`kind`：disc(r)、sector(half, r0, r1)、strip(long, wide)。`k` 0～1 是還剩多久，`hot` 是打下去那一瞬間"""

    def __init__(self, name, kind, color=RED, dim=1.0, flash=1.0, **s):
        self.kind, self.s, self.dim, self.flash = kind, s, dim, flash
        if kind == 'disc':
            r = s['r']
            box = (-r, -r, r, r)
        elif kind == 'sector':
            r = s['r1']
            box = (-r, -r, r, r)
        else:
            box = (-s['wide'] / 2, 0, s['wide'] / 2, s['long'])
        x0, z0, x1, z1 = box
        p = np.array([(x0 - 1, 0, z0 - 1), (x1 + 1, 0, z0 - 1), (x1 + 1, 0, z1 + 1), (x0 - 1, 0, z1 + 1)], float)

        def shade(g):
            q = g.object()
            x, z = q.x, q.y * -1.0
            d = g.math('SQRT', x * x + z * z + 1e-6)
            a = g.math('ARCTAN2', x, z)
            k, on, hot = prop(g, 'k'), prop(g, 'on'), prop(g, 'hot')
            if kind == 'disc':
                e, run = s['r'] - d, d / s['r']
                tick = g.math('ABSOLUTE', g.math('FRACT', a * (max(12, round(s['r'] * 5)) / TAU) + 0.5) - 0.5)
            elif kind == 'sector':
                side = d * g.math('SINE', g.math('MINIMUM', g.math('MAXIMUM', s['half'] - g.math('ABSOLUTE', a), -1.4), 1.4))
                e = g.math('MINIMUM', g.math('MINIMUM', s['r1'] - d, d - s['r0']), side)
                run = (d - s['r0']) / (s['r1'] - s['r0'])
                tick = g.math('ABSOLUTE', g.math('FRACT', a * 14.0) - 0.5)
            else:
                e = g.math('MINIMUM', g.math('MINIMUM', s['wide'] / 2 - g.math('ABSOLUTE', x), z), s['long'] - z)
                run = z / s['long']
                tick = g.math('ABSOLUTE', g.math('FRACT', z * 0.7 - g.math('ABSOLUTE', x) * 0.55 - g.attr('clock', 'Fac', 'VIEW_LAYER') * 1.6) - 0.5)
            inside = g.smooth(e, 0.0, 0.03)
            line = g.smooth(e, 0.30, 0.16) * inside + g.smooth(e, 0.62, 0.58) * g.smooth(e, 0.50, 0.54) * 0.5
            near = g.math('EXPONENT', e * -0.85) * inside
            full = g.smooth(run, k, k - 0.05) * inside
            lip = g.smooth(g.math('ABSOLUTE', run - k), 0.02, 0.0) * inside
            n = g.noise(q, 0.55, 5, 0.6, 0.5)
            mark = g.smooth(tick, 0.10, 0.06) * (g.smooth(e, 1.5, 1.45) * g.smooth(e, 0.75, 0.8) if kind != 'strip' else 0.35) * inside
            w = line * 2.1 + (near * 0.5 + full * (0.34 + n * 0.75) + inside * 0.20) * prop(g, 'dim') + lip * 1.3 + mark * 0.9 + hot * inside * (0.35 + n * 1.0)
            a = g.sat(line + lip * 0.7 + mark * 0.5 + near * 0.35 + inside * 0.50 + full * 0.28 + hot * inside)
            c = g.mix(color, HEAT[tag_of(color)][3][1], g.sat(line * 0.30 + hot * 0.6))
            return g.blend(g.clear(), g.emit(c, w * (0.72 if tag_of(color) == 'ice' else 1.15)), a * on * 0.92)

        o = sheet(name, p, np.array([[3, 2, 1, 0]]), material(name, shade, 0.4))
        super().__init__(o)
        self.set(k=0, on=0, hot=0)

    def at(self, t, t0, t1, x=0.0, z=0.0, yaw=0.0, y=0.05, gone=0.35):
        """`t0` 出現、`t1` 打下來"""
        if not self.show(t0 <= t < t1 + gone):
            return
        self.put((x, y, z), turn((0, 1, 0), yaw))
        k = (t - t0) / max(t1 - t0, 1e-6)
        after = max(0.0, (t - t1) / gone)
        self.set(k=min(k, 1.0), on=ease((t - t0) / 0.15) * (1 - ease(after)), hot=0.0 if t < t1 else (1 - after) ** 2 * self.flash, dim=self.dim)


class Halo(Thing):
    """往外擴（或往裡縮）的一圈光牆：`r` 是半徑、`high` 是高。跳過去的震波、可以穿過去的金環都是它"""

    def __init__(self, name, color=RED, high=1.6, thick=0.5, half=0):
        # `half`：-1 只有左半圈、+1 只有右半圈（大招的潮水是左火右冰）
        n = 160
        a = np.linspace(0, TAU, n + 1)[:-1]
        rows = 7
        v = np.linspace(0, 1, rows)
        p = np.stack([np.tile(np.sin(a), rows), np.repeat(v, n), np.tile(np.cos(a), rows)], 1)
        i = np.arange(rows - 1)[:, None] * n + np.arange(n)[None]
        j = np.arange(rows - 1)[:, None] * n + (np.arange(n)[None] + 1) % n
        f = np.stack([i, j, j + n, i + n], -1).reshape(-1, 4)

        def wall(g):
            v, on = g.attr('v'), prop(g, 'on')
            q = g.xyz(g.attr('ca') * 5.0, g.attr('sa') * 5.0, v * 1.3 - g.attr('clock', 'Fac', 'VIEW_LAYER') * 2.0)
            n = g.noise(q, 1.6, 5, 0.62, 0.4)
            w = g.smooth(n + (1.0 - v) * 0.75, 0.55, 1.05) * (1.0 - v) ** 1.2
            base = g.smooth(v, 0.10, 0.0)
            near = g.smooth(g.node('CameraData', out='View Distance'), 2.0, 11.0)
            if half:
                near = near * g.smooth(g.attr('sa') * half + (n - 0.5) * 0.3, -0.10, 0.10)
            return g.add(g.clear(), heat(g, w * 0.72 + base * 0.7, color, 1.9 * on * near))

        wallo = sheet(name, p, f, material(name, wall, 0.4), v=np.repeat(v, n), ca=np.tile(np.cos(a), rows), sa=np.tile(np.sin(a), rows))

        def flat(g):
            q = g.object()
            d = g.math('SQRT', q.x * q.x + q.y * q.y + 1e-6)
            r, on = prop(g, 'r'), prop(g, 'on')
            e = d - r
            core = g.smooth(g.math('ABSOLUTE', e), thick * 0.5, thick * 0.2)
            wake = g.smooth(e, thick * -6.0, 0.0) * g.smooth(e, thick, 0.0)
            w = core * 0.95 + wake * wake * 0.36
            if half:
                w = w * g.smooth(q.x * half, -2.0, 2.0)
            return g.add(g.clear(), heat(g, w, color, 1.9 * on))

        R = 60.0
        q = np.array([(-R, 0, -R), (R, 0, -R), (R, 0, R), (-R, 0, R)], float)
        floor = sheet(name + ' floor', q, np.array([[3, 2, 1, 0]]), material(name + ' floor', flat, 0.4))
        super().__init__(wallo, floor)
        self.high = high
        self.set(r=1, on=0)

    def at(self, r, on=1.0, x=0.0, z=0.0, y=0.06, high=None):
        if not self.show(on > 0.003 and r > 0.05):
            return
        self.set(r=r, on=on)
        h = self.high if high is None else high
        m = np.diag([r, h, r, 1.0])
        m[:3, 3] = (x, y, z)
        self.o[0].matrix_world = Matrix((FLIP @ m @ FLIP.T).tolist())
        self.o[1].matrix_world = Matrix((FLIP @ np.array([[1, 0, 0, x], [0, 1, 0, y], [0, 0, 1, z], [0, 0, 0, 1.0]]) @ FLIP.T).tolist())


# ───────────────────────── 粒子 ─────────────────────────

_ONE = np.array([(0, 1, 0), (0.5, 0, 0), (0, 0, 0.5), (-0.5, 0, 0), (0, 0, -0.5), (0, -1.6, 0)], float)
_FACE = np.array([(0, 1, 2), (0, 2, 3), (0, 3, 4), (0, 4, 1), (5, 2, 1), (5, 3, 2), (5, 4, 3), (5, 1, 4)])


class Sparks(Thing):
    """火星（冰屑）：拋物線飛出去，順著速度拉長"""

    def __init__(self, name, color=FIRE, count=200, power=9.0):
        self.n = count
        f = (np.arange(count)[:, None, None] * 6 + _FACE[None]).reshape(-1, 3)
        super().__init__(keep(name, np.zeros((count * 6, 3)), f[:, ::-1], material(f'spark {color}{power}', lambda g: g.emit(color, power * prop(g, 'glow')), 0.2), smooth=False, where=group('fx')))
        self.set(glow=1)

    def draw(self, p, v, size, glow=1.0, stretch=0.055):
        """位置、速度、大小（0 就看不見）"""
        d = unit(v + 1e-6)
        s = unit(np.cross(d, np.array([0.21, 0.97, 0.13])))
        u = np.cross(s, d)
        long = size * (1 + np.linalg.norm(v, axis=1) * stretch * 4)
        q = p[:, None] + (s[:, None] * _ONE[None, :, :1] + u[:, None] * _ONE[None, :, 2:]) * size[:, None, None] + d[:, None] * _ONE[None, :, 1:2] * long[:, None, None]
        write(self.o[0], q)
        self.set(glow=glow)


class Spray(Sparks):
    """一次爆開的火星"""

    def __init__(self, name, color=FIRE, count=200, speed=(6, 24), up=0.9, size=(0.03, 0.12), life=1.6, seed=0, power=9.0, fall=1.0, drag=1.2):
        super().__init__(name, color, count, power)
        r = np.random.default_rng(seed)
        a, e = r.random(count) * TAU, r.random(count) ** 0.8 * up
        s = lerp(speed[0], speed[1], r.random(count) ** 1.6)
        self.v = np.stack([np.sin(a) * np.cos(e * 1.5), np.sin(e * 1.5) + 0.1, np.cos(a) * np.cos(e * 1.5)], 1) * s[:, None]
        self.size, self.life = lerp(size[0], size[1], r.random(count) ** 2.0), life * (0.45 + 0.55 * r.random(count))
        self.long, self.fall, self.drag = life, fall, drag

    def at(self, t, where, push=(0, 0, 0)):
        if not self.show(0 <= t < self.long):
            return
        k = self.drag
        e = (1 - math.exp(-k * t)) / k
        v0 = self.v + np.asarray(push, float)
        p = np.asarray(where, float) + v0 * e
        g = GRAVITY * self.fall
        p[:, 1] -= g * (t - e) / k
        v = v0 * math.exp(-k * t)
        v[:, 1] -= g * e
        low = p[:, 1] < 0.06
        p[low, 1] = 0.06
        v[low] *= [0.3, 0, 0.3]
        self.draw(p, v, self.size * np.clip(1 - t / self.life, 0, 1) ** 0.5)


class Embers(Sparks):
    """一直飄上去的火星（冰屑）：`box` 是範圍"""

    def __init__(self, name, color=FIRE, count=160, r=30.0, high=16.0, seed=0, power=7.0, size=(0.02, 0.06), rise=1.2):
        super().__init__(name, color, count, power)
        g = np.random.default_rng(seed)
        self.k, self.r, self.high, self.rise = g.random((count, 5)), r, high, rise
        self.size = lerp(size[0], size[1], self.k[:, 4] ** 2)

    def at(self, t, on=1.0, x=0.0, z=0.0):
        if not self.show(on > 0.01):
            return
        k = self.k
        a, d = k[:, 0] * TAU + t * 0.05, np.sqrt(k[:, 1]) * self.r
        y = (k[:, 2] + t * self.rise / self.high * (0.5 + k[:, 3])) % 1
        p = np.stack([x + np.sin(a) * d + np.sin(t * 0.8 + k[:, 3] * 40) * 0.6, y * self.high, z + np.cos(a) * d + np.cos(t * 0.7 + k[:, 2] * 40) * 0.6], 1)
        v = np.stack([np.cos(t * 0.8 + k[:, 3] * 40) * 0.6, np.full(self.n, self.rise), np.sin(t * 0.7 + k[:, 2] * 40) * -0.5], 1)
        self.draw(p, v, self.size * np.sin(np.clip(y, 0, 1) * math.pi) ** 0.5 * on, 1.0, 0.0)


class Rocks(Thing):
    """炸起來的石板"""

    def __init__(self, name, count=46, r=3.0, speed=(5, 15), size=(0.12, 0.75), seed=0, color=0x3A3640, glow=None):
        g = np.random.default_rng(seed)
        box = np.array([(x, y, z) for x in (-0.5, 0.5) for y in (-0.3, 0.3) for z in (-0.5, 0.5)])
        f = np.array([(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
        self.one = box[None] * (0.6 + 0.8 * g.random((count, 1, 3))) + (g.random((count, 8, 3)) - 0.5) * 0.28
        a = g.random(count) * TAU
        d = np.sqrt(g.random(count)) * r
        self.p = np.stack([np.sin(a) * d, np.zeros(count), np.cos(a) * d], 1)
        s = lerp(speed[0], speed[1], g.random(count))
        out = 0.25 + 0.75 * d / r
        self.v = np.stack([np.sin(a) * out * s * 0.75, s * (1.15 - 0.45 * out), np.cos(a) * out * s * 0.75], 1)
        self.size = lerp(size[0], size[1], g.random(count) ** 2.2)
        self.spin, self.axis = (g.random(count) - 0.5) * 16, unit(g.random((count, 3)) - 0.5)

        def shade(q):
            p = q.place()
            n = q.noise(p, 3.0, 5, 0.6)
            return q.surface(color=q.times(rgb(color), q.mix((0.6, 0.6, 0.66), (1.3, 1.25, 1.2), n)), rough=0.8, glow=glow or (0, 0, 0), power=(0.5 if glow else 0.0))

        super().__init__(keep(name, np.zeros((count * 8, 3)), (np.arange(count)[:, None, None] * 8 + f[None]).reshape(-1, 4)[:, ::-1], material(f'rock {color}{bool(glow)}', shade), smooth=False, where=group('fx')), shadow=True)

    def at(self, t, where, life=2.6):
        if not self.show(0 <= t < life):
            return
        v = self.v
        p = self.p + v * t
        p[:, 1] -= GRAVITY * t * t / 2
        land = 2 * v[:, 1] / GRAVITY
        rest = t > land
        p[rest] = (self.p + v * land[:, None] * [1, 0, 1])[rest] + [0, 0, 0]
        p[:, 1] = np.maximum(p[:, 1], 0)
        a = self.spin * np.minimum(t, land)
        c, s = np.cos(a)[:, None, None], np.sin(a)[:, None, None]
        x = self.axis[:, None]
        q = self.one
        q = q * c + np.cross(np.broadcast_to(x, q.shape), q) * s + x * (q * x).sum(-1, keepdims=True) * (1 - c)
        q = q * (self.size * (1 - ease((t - life + 0.5) / 0.5)))[:, None, None]
        q = q + p[:, None] + np.asarray(where, float) + np.array([0, 0.12, 0]) * self.size[:, None, None]
        write(self.o[0], q)


class Dust(Thing):
    """煙塵：一團一團邊緣化開的球"""

    def __init__(self, name, color=(0.30, 0.24, 0.26), count=22, r=3.0, grow=2.4, seed=0, life=2.2, out=6.0, up=1.0, dense=0.5, lit=None):
        g = np.random.default_rng(seed)
        self.n, self.k, self.r, self.grow, self.life, self.out, self.up = count, g.random((count, 5)), r, grow, life, out, up
        n, m = 14, 9
        s = grid(n, m, lambda u, v: np.stack([np.sin(v * math.pi) * np.sin(u * TAU), np.cos(v * math.pi), np.sin(v * math.pi) * np.cos(u * TAU)], -1))
        self.one = s.p
        f = (np.arange(count)[:, None, None] * len(s.p) + s.f[None]).reshape(-1, 3)
        tone = np.repeat(self.k[:, 4], len(s.p))

        def shade(q):
            p = q.place()
            t = q.attr('tone')
            n = q.noise(p + q.xyz(t * 40.0, 0.0, prop(q, 'age') * -0.8), 0.75, 6, 0.65, 0.6)
            a = q.smooth(q.facing(0.5), 0.92, 0.25) * q.smooth(n, 0.34, 0.72) * prop(q, 'on') * dense
            body = q.blend(q.node('BsdfDiffuse', {'Color': color}), q.node('BsdfTranslucent', {'Color': color}), 0.5)
            if lit:
                body = q.add(body, q.emit(lit, q.smooth(n, 0.5, 0.85) * prop(q, 'lit')))
            return q.blend(q.clear(), body, a)

        super().__init__(sheet(name, np.zeros((count * len(s.p), 3)), f, material(name, shade, 0.7), tone=tone))
        self.set(on=0, age=0, lit=0)

    def at(self, t, where, push=(0, 0, 0)):
        if not self.show(0 <= t < self.life):
            return
        k = self.k
        a = k[:, 0] * TAU
        e = 1 - math.exp(-t * 2.6)
        d = np.sqrt(k[:, 1]) * self.r + self.out * e * (0.4 + 0.6 * k[:, 2])
        p = np.stack([np.sin(a) * d, 0.3 + self.up * e * k[:, 3] * 2.4 + t * 0.35, np.cos(a) * d], 1) + np.asarray(where, float) + np.asarray(push, float) * e
        s = self.grow * (0.35 + 0.65 * e) * (0.6 + 0.7 * k[:, 4])
        write(self.o[0], p[:, None] + self.one[None] * s[:, None, None] * [1, 0.72, 1])
        self.set(on=ease(t / 0.08) * (1 - t / self.life) ** 1.3, age=t, lit=2.5 * math.exp(-t * 5))


# ───────────────────────── 爆開 ─────────────────────────


class Burst:
    """打在地上：一圈往上濺的光、裂開的地板、火星、石塊、煙、一閃的燈"""

    count = 0

    def __init__(self, name, color=FIRE, r=6.0, rocks=46, sparks=220, seed=0, dust=True, light=True, tall=1.0):
        self.r, self.color, self.tall = r, color, tall
        n, rows = 144, 12
        a = np.linspace(0, TAU, n + 1)[:-1]
        v = np.linspace(0, 1, rows)
        rng = np.random.default_rng(seed)
        jag = np.interp(np.linspace(0, 1, n, endpoint=False), np.linspace(0, 1, 40), rng.random(40), period=1.0)
        rr = 1 + 0.50 * v[:, None] ** 1.7
        p = np.stack([np.sin(a)[None] * rr, v[:, None] * (0.55 + 0.75 * jag[None]), np.cos(a)[None] * rr], -1).reshape(-1, 3)
        i = np.arange(rows - 1)[:, None] * n + np.arange(n)[None]
        j = np.arange(rows - 1)[:, None] * n + (np.arange(n)[None] + 1) % n
        f = np.stack([i, j, j + n, i + n], -1).reshape(-1, 4)
        tag = tag_of(color)

        def crown(g):
            v, on, age = g.attr('v'), prop(g, 'on'), prop(g, 'age')
            q = g.xyz(g.attr('ca') * 3.4, g.attr('sa') * 3.4, v * 0.8 - age * 1.4)
            n = g.noise(q, 1.9, 7, 0.66, 0.5)
            w = g.smooth(n + (1.0 - v) * 0.62 - age * 0.42, 0.52, 0.95)
            hot = g.smooth(w * (1.0 - v), 0.35, 1.0)
            return g.add(g.clear(), heat(g, (w * 0.66 + hot * 0.42) * g.smooth(v, 1.0, 0.55), color, 1.75 * on))

        self.crown = Thing(sheet(name + ' crown', p, f, material(f'crown {tag}', crown, 0.3), v=np.repeat(v, n), ca=np.tile(np.cos(a), rows), sa=np.tile(np.sin(a), rows)))

        R = r * 1.7

        def crack(g):
            q = g.object()
            d = g.math('SQRT', q.x * q.x + q.y * q.y + 1e-6) / R
            on, age = prop(g, 'on'), prop(g, 'age')
            w = q + (g.noise(q, 0.5, 4, 0.6, color=True) - (0.5, 0.5, 0.5)) * 2.2
            e = g.cells(w, 1.9 / r * 2.2, 'DISTANCE_TO_EDGE')
            e2 = g.cells(w, 4.4 / r * 2.2, 'DISTANCE_TO_EDGE')
            n = g.noise(q, 0.4, 4)
            reach = g.smooth(d + n * 0.45, 0.95, 0.45)
            line = g.smooth(e, 0.055, 0.012) + g.smooth(e2, 0.035, 0.008) * 0.45
            glow = line * reach * 0.95 + g.smooth(d, 0.62, 0.0) ** 2.0 * 0.8 * g.math('EXPONENT', age * -3.5)
            scorch = g.smooth(d + n * 0.3, 0.72, 0.25) * 0.75
            dark = g.node('BsdfDiffuse', {'Color': (0.004, 0.003, 0.004)})
            return g.add(g.blend(g.clear(), dark, scorch * prop(g, 'mark')), heat(g, glow, color, 2.2 * on))

        q = np.array([(-R, 0, -R), (R, 0, -R), (R, 0, R), (-R, 0, R)], float)
        self.crack = Thing(sheet(name + ' crack', q, np.array([[3, 2, 1, 0]]), material(f'crack {tag}{r}', crack, 0.4)))
        # 中間一團亮
        self.flash = Thing(sheet(name + ' flash', *_dome(), material(f'flash {tag}', lambda g: g.add(g.clear(), heat(g, g.smooth(g.facing(0.5), 0.95, 0.0) ** 2.0 * 1.2, color, 3.2 * prop(g, 'on'))), 0.2)))
        self.ring = Halo(name + ' ring', color, high=r * 0.14, thick=0.4)
        self.spray = Spray(name + ' spark', color, sparks, speed=(r * 1.0, r * 4.2), size=(0.02 * r**0.5, 0.055 * r**0.5), seed=seed + 1) if sparks else None
        self.rocks = Rocks(name + ' rock', rocks, r * 0.55, speed=(r * 0.7, r * 2.1), size=(0.03 * r, 0.13 * r), seed=seed + 2) if rocks else None
        self.dust = Dust(name + ' dust', color=(0.34, 0.25, 0.24) if tag != 'ice' else (0.26, 0.32, 0.44), r=r * 0.4, grow=r * 0.42, out=r * 1.0, up=r * 0.16, seed=seed + 3, lit=color) if dust else None
        Burst.count += 1
        self.light = f'burst{Burst.count}' if light else None

    def at(self, t, where):
        x, y, z = where
        r = self.r
        if self.crown.show(0 <= t < 1.1):
            e = 1 - math.exp(-t * 6.0)
            h = r * 1.05 * self.tall * (1 - math.exp(-t * 11)) * math.exp(-t * 1.1)
            self.crown.put((x, y, z), None, 1.0)
            m = np.diag([r * (0.30 + 0.62 * e)] * 3 + [1.0])
            m[1, 1] = h
            m[:3, 3] = (x, y, z)
            self.crown.o[0].matrix_world = Matrix((FLIP @ m @ FLIP.T).tolist())
            self.crown.set(on=(1 - t / 1.1) ** 1.2 * 1.15, age=t)
        if self.crack.show(0 <= t < 5):
            self.crack.put((x, y + 0.035, z))
            self.crack.set(on=1.6 * math.exp(-t * 1.0) + 0.12, age=t, mark=min(1.0, t * 12) * (1 - ease((t - 3.5) / 1.5)))
        if self.flash.show(0 <= t < 0.28):
            k = t / 0.28
            self.flash.put((x, y, z), None, r * (0.35 + 0.55 * k))
            self.flash.set(on=(1 - k) ** 2)
        k = 1 - math.exp(-t * 3.4) if t > 0 else 0
        self.ring.at(r * (0.4 + 1.9 * k), 0.0 if t < 0 or t > 0.9 else (1 - t / 0.9) ** 1.5, x, z, y + 0.05)
        for p in (self.spray, self.rocks, self.dust):
            if p:
                p.at(t, (x, y + 0.1, z))
        if self.light:
            power = 0 if t < 0 else 9000 * (r / 6) ** 2 * math.exp(-t * 5.5)
            lamp(self.light, 'POINT', (x, y + r * 0.35, z), (x, 0, z), lerp(np.array(self.color), np.ones(3), 0.25), power, size=r * 0.25)


def _dome(n=32, m=12):
    s = grid(n, m, lambda u, v: np.stack([np.sin(v * math.pi / 2) * np.sin(u * TAU), np.cos(v * math.pi / 2), np.sin(v * math.pi / 2) * np.cos(u * TAU)], -1))
    return s.p, s.f


# ───────────────────────── 光束 ─────────────────────────


class Beam(Thing):
    """一道光：`a` 到 `b`、半徑 `r`。裡面白熱、外面兩層捲著的光"""

    def __init__(self, name, color=FIRE, light=True, power=1.0):
        tag = tag_of(color)
        n, rows = 28, 40
        a = np.linspace(0, TAU, n + 1)[:-1]
        v = np.linspace(0, 1, rows)
        i = np.arange(rows - 1)[:, None] * n + np.arange(n)[None]
        j = np.arange(rows - 1)[:, None] * n + (np.arange(n)[None] + 1) % n
        f = np.stack([i, j, j + n, i + n], -1).reshape(-1, 4)
        p = np.stack([np.tile(np.sin(a), rows), np.repeat(v, n), np.tile(np.cos(a), rows)], 1)
        at = dict(v=np.repeat(v, n), ca=np.tile(np.cos(a), rows), sa=np.tile(np.sin(a), rows))

        def core(g):
            k = g.facing(0.5)
            return g.add(g.clear(), heat(g, g.smooth(k, 1.02, 0.0) * 1.02, color, 1.65 * prop(g, 'on') * power))

        def skin(g):
            v, on = g.attr('v'), prop(g, 'on')
            clock, long = g.attr('clock', 'Fac', 'VIEW_LAYER'), prop(g, 'long')
            tw = v * long * 0.22 - clock * 5.0
            q = g.xyz(g.attr('ca') * g.math('COSINE', tw) - g.attr('sa') * g.math('SINE', tw), g.attr('sa') * g.math('COSINE', tw) + g.attr('ca') * g.math('SINE', tw), v * long * 0.30 - clock * 9.0)
            n = g.noise(q, 1.5, 6, 0.62, 0.6)
            k = g.facing(0.5)
            return g.add(g.clear(), heat(g, g.smooth(n, 0.44, 0.78) * g.smooth(k, 1.0, 0.40) * 0.9, color, 2.0 * on * power))

        c = sheet(name, p, f, material(f'beam {tag}{power}', core, 0.2), **at)
        s1 = sheet(name + ' skin', p * [1.75, 1, 1.75], f, material(f'beam skin {tag}{power}', skin, 0.2), **at)
        super().__init__(c, s1)
        self.color, self.light = color, name + ' light' if light else None

    def at(self, a, b, r, on=1.0):
        a, b = np.asarray(a, float), np.asarray(b, float)
        if self.light:
            lamp(self.light, 'POINT', b + unit(a - b) * r * 1.6, b, lerp(np.array(self.color), np.ones(3), 0.2), (2000 if tag_of(self.color) == 'ice' else 4600) * on * r, size=r)
        if not self.show(on > 0.01 and r > 0.01):
            return
        d = b - a
        l = np.linalg.norm(d)
        y = d / l
        x = unit(np.cross(y, [0.13, 0.2, 0.97]))
        z = np.cross(x, y)
        m = np.eye(4)
        m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x * r, y * l, z * r, a
        m = Matrix((FLIP @ m @ FLIP.T).tolist())
        for o in self.o:
            o.matrix_world = m
        self.set(on=on, long=l / max(r, 0.2))


class Thread(Thing):
    """標記：一條細細的線，上面有光點跑過去"""

    def __init__(self, name, color, n=48):
        self.n = n
        c = 8
        a = np.linspace(0, TAU, c + 1)[:-1]
        self.c, self.s = np.cos(a), np.sin(a)
        i = np.arange(n - 1)[:, None] * c + np.arange(c)[None]
        j = np.arange(n - 1)[:, None] * c + (np.arange(c)[None] + 1) % c
        f = np.stack([i, j, j + c, i + c], -1).reshape(-1, 4)

        def shade(g):
            v = g.attr('v')
            run = g.math('FRACT', v * 5.0 - g.attr('clock', 'Fac', 'VIEW_LAYER') * 2.2)
            return g.add(g.clear(), g.emit(g.mix(color, WHITE, g.smooth(run, 0.86, 1.0) * 0.7), (1.6 + g.smooth(run, 0.6, 1.0) * 5.0) * prop(g, 'on')))

        super().__init__(sheet(name, np.zeros((n * c, 3)), f, material(name, shade, 0.2), v=np.repeat(np.linspace(0, 1, n), c)))
        self.set(on=0)

    def at(self, a, b, on=1.0, r=0.07, sag=1.0, t=0.0):
        if not self.show(on > 0.01):
            return
        a, b = np.asarray(a, float), np.asarray(b, float)
        v = np.linspace(0, 1, self.n)[:, None]
        p = a + (b - a) * v
        p[:, 1] += -sag * np.sin(v[:, 0] * math.pi) + 0.12 * np.sin(v[:, 0] * 14 - t * 5)
        _, s, u = (x[0] for x in carry(p[None]))
        write(self.o[0], p[:, None] + (s[:, None] * self.c[None, :, None] + u[:, None] * self.s[None, :, None]) * r)
        self.set(on=on)


# ───────────────────────── 隕石、水晶、光劍 ─────────────────────────


class Meteor:
    """燒著的石頭拖著火尾；落地接 `Burst`"""

    def __init__(self, name, color=FIRE, r=1.1, seed=0, light=False):
        rng = np.random.default_rng(seed)
        s = grid(24, 14, lambda u, v: np.stack([np.sin(v * math.pi) * np.sin(u * TAU), np.cos(v * math.pi), np.sin(v * math.pi) * np.cos(u * TAU)], -1))
        k = rng.random(9) * 6
        bump = 1 + 0.16 * np.sin(s.p[:, 0] * 4 + k[0]) * np.sin(s.p[:, 1] * 5 + k[1]) + 0.12 * np.sin(s.p[:, 2] * 6 + k[2]) + 0.10 * np.sin(s.p[:, 0] * 9 + s.p[:, 2] * 7 + k[3])
        tag = tag_of(color)

        def rock(g):
            q = g.object()
            e = g.cells(q + (g.noise(q, 2.0, 3, color=True) - (0.5, 0.5, 0.5)) * 0.4, 2.2, 'DISTANCE_TO_EDGE')
            hot = g.smooth(e, 0.09, 0.0)
            return g.surface(color=(0.02, 0.012, 0.012), rough=0.8, glow=g.ramp(hot, HEAT[tag]), power=hot * 3.4 + 0.12)

        self.rock = Thing(sheet(name, s.p * bump[:, None], s.f, material(f'meteor {tag}', rock, 0.4)))
        n, rows = 32, 26
        v = np.linspace(0, 1, rows)
        a = np.linspace(0, TAU, n + 1)[:-1]
        w = np.sqrt(np.clip(v * 7, 0, 1)) * (1 - v) ** 0.75 * 1.5
        p = np.stack([np.outer(w, np.sin(a)), np.repeat(v[:, None] * 12 - 1.35, n, 1), np.outer(w, np.cos(a))], -1).reshape(-1, 3)
        i = np.arange(rows - 1)[:, None] * n + np.arange(n)[None]
        j = np.arange(rows - 1)[:, None] * n + (np.arange(n)[None] + 1) % n

        def tail(g):
            v = g.attr('v')
            q = g.xyz(g.attr('ca') * 1.6, g.attr('sa') * 1.6, v * 4.5 - g.attr('clock', 'Fac', 'VIEW_LAYER') * 7.0 + prop(g, 'seed'))
            n = g.noise(q, 1.5, 6, 0.65, 0.5)
            w = g.smooth(n + (1.0 - v) * 0.5, 0.55, 1.0) * g.smooth(g.facing(0.5), 1.0, 0.3)
            return g.add(g.clear(), heat(g, w * (0.62 + g.smooth(v, 0.55, 0.15) * 0.45) * g.lerp(0.35, 1.0, g.smooth(v, 0.08, 0.24)), color, 2.1))

        self.tail = Thing(sheet(name + ' tail', p, np.stack([i, j, j + n, i + n], -1).reshape(-1, 4), material(f'meteor tail {tag}', tail, 0.2), v=np.repeat(v, n), ca=np.tile(np.cos(a), rows), sa=np.tile(np.sin(a), rows)))
        self.tail.set(seed=seed * 3.7)
        self.r, self.light, self.color, self.spin = r, name + ' light' if light else None, color, rng.random(3)

    def at(self, t, a, b, fall=0.55, spin=5.0):
        """`t` 秒後（負的是還沒到）砸到 `b`；從 `a` 飛過來要 `fall` 秒"""
        k = 1 + t / fall
        on = 0 <= k < 1
        for x in (self.rock, self.tail):
            x.show(on)
        if self.light:
            p = lerp(np.asarray(a, float), np.asarray(b, float), np.clip(k, 0, 1))
            lamp(self.light, 'POINT', p, b, self.color, 2600 * self.r if on else 0, size=self.r)
        if not on:
            return
        a, b = np.asarray(a, float), np.asarray(b, float)
        p = lerp(a, b, k)
        self.rock.put(p, turn(unit(self.spin - 0.4), t * spin), self.r)
        d = unit(a - b)
        x = unit(np.cross(d, [0.1, 0.1, 1.0]))
        self.tail.put(p, np.stack([x, d, np.cross(x, d)], 1), self.r * 1.15)


class Crystals(Thing):
    """從地上長出來的水晶：`at` 是 (位置, 高, 粗, 往哪邊斜, 斜多少, 幾秒長出來)"""

    def __init__(self, name, items, color=ICE, sides=6, seed=0):
        g = np.random.default_rng(seed)
        self.items = items
        a = np.arange(sides) / sides * TAU
        p, f, h = [], [], []
        self.base, self.born, self.m = [], [], []
        for i, (at, high, r, way, lean, born) in enumerate(items):
            jag = 0.8 + 0.4 * g.random(sides)
            neck = 0.62 + 0.18 * g.random()
            ring = lambda y, k: np.stack([np.cos(a) * r * jag * k, np.full(sides, y), np.sin(a) * r * jag * k], 1)
            tip = np.array([[(g.random() - 0.5) * r * 0.5, high, (g.random() - 0.5) * r * 0.5]])
            q = np.concatenate([ring(-0.3, 0.86), ring(high * neck, 1.0), tip])
            n = len(p) and sum(len(x) for x in p)
            s = np.arange(sides)
            t = (s + 1) % sides
            f += [np.stack([s, s + sides, t + sides], 1) + n, np.stack([s, t + sides, t], 1) + n, np.stack([s + sides, np.full(sides, 2 * sides), t + sides], 1) + n]
            m = turn(unit(np.cross([0, 1, 0], [math.sin(way), 0, math.cos(way)])), lean) @ turn((0, 1, 0), g.random() * TAU)
            p.append(q @ m.T)
            h.append(np.clip(q[:, 1] / high, 0, 1))
            self.base.append(np.tile(np.asarray(at, float), (len(q), 1))), self.born.append(np.full(len(q), float(born)))
        self.p, self.b, self.t0 = np.concatenate(p), np.concatenate(self.base), np.concatenate(self.born)
        tag = tag_of(color)

        def shade(q):
            y = q.attr('h')
            k = q.facing(0.45)
            pos = q.place()
            n = q.noise(pos, 0.9, 6, 0.65, 1.0)
            vein = q.smooth(q.math('ABSOLUTE', n - 0.5), 0.035, 0.0)
            m = q.noise(pos, 0.35, 3)
            c = q.mix(tuple(x * 0.22 + 0.01 for x in color), (0.35, 0.62, 1.0) if tag == 'ice' else (1.0, 0.55, 0.25), k**2.5)
            speck = q.smooth(q.cells(pos, 3.2), 0.075, 0.0) * q.smooth(m, 0.4, 0.6)
            glow = q.sat((1.0 - y) ** 2.6 * 0.62 + vein * 0.20 * (1.0 - y) + k**3.0 * 0.34 + 0.05 + m * 0.10 + speck * 0.9 + prop(q, 'hot') * 0.6)
            return q.surface(color=c, rough=0.05 + n * 0.10, spec=0.9, coat=1.0, coat_rough=0.02, through=0.55, ior=1.32, glow=q.ramp(glow, HEAT[tag]), power=glow * 1.5, normal=q.bump(n, 0.20, 0.2))

        super().__init__(keep(name, self.b, np.concatenate(f), material(f'fx crystal {tag}', shade, 0.8), smooth=False, attrs={'h': np.concatenate(h)}, where=group('fx')), shadow=True)
        self.set(hot=0)
        self.first = min(x[5] for x in items)

    def at(self, t, grow=0.16, gone=None, hot=None):
        if not self.show(t >= self.first and (gone is None or t < gone + 0.4)):
            return
        k = np.clip((t - self.t0) / grow, 0, 1)
        k = np.where(t < self.t0, 0.0, pop(k, 1.2))
        if gone is not None and t > gone:
            k = k * (1 - ease((t - gone) / 0.4))
        write(self.o[0], self.b + self.p * k[:, None])
        self.set(hot=(math.exp(-max(0, t - self.first) * 3) if hot is None else hot))


class Trail(Thing):
    """揮過去的光：把前幾格的刀根和刀尖連成一片"""

    def __init__(self, name, color=ICE, rows=48, cols=6):
        self.rows, self.cols, self.h = rows, cols, []
        i = np.arange(rows - 1)[:, None] * (cols + 1) + np.arange(cols)[None]
        f = np.stack([i, i + cols + 1, i + cols + 2, i + 1], -1).reshape(-1, 4)
        u, v = np.meshgrid(np.linspace(0, 1, cols + 1), np.linspace(0, 1, rows))
        tag = tag_of(color)

        def shade(g):
            u, v = g.attr('u'), g.attr('v')  # u：刀根 → 刀尖；v：現在 → 以前
            n = g.noise(g.xyz(u * 9.0, v * 1.6, 0.0), 1.8, 6, 0.65, 0.3)
            star = g.smooth(g.cells(g.xyz(u * 5.0, v * 9.0, 0.0), 3.0), 0.09, 0.0)
            edge = g.smooth(u, 0.90, 0.985)
            w = (g.smooth(n, 0.35, 0.8) * 1.5 + edge * 5.0 + star * 7.0) * (1.0 - v) ** 1.5 * g.smooth(u, 0.0, 0.25)
            return g.add(g.clear(), heat(g, w * 0.34, color, 2.4 * prop(g, 'on')))

        super().__init__(sheet(name, np.zeros((rows * (cols + 1), 3)), f, material(f'trail {tag}', shade, 0.2), u=u.ravel(), v=v.ravel()))
        self.set(on=0)

    def at(self, t, base, tip, on=1.0, keep_=0.34):
        self.h = [x for x in self.h if t - keep_ <= x[0] < t] + [(t, np.asarray(base, float), np.asarray(tip, float))]
        if not self.show(on > 0.01 and len(self.h) > 2):
            return
        a = np.array([x[1] for x in self.h[::-1]])
        b = np.array([x[2] for x in self.h[::-1]])
        a, b = (smooth_lines(q[None], self.rows)[0] for q in (a, b))
        u = np.linspace(0, 1, self.cols + 1)[None, :, None]
        write(self.o[0], a[:, None] * (1 - u) + b[:, None] * u)
        self.set(on=on)


def sword(name='fa', long=1.0):
    """「伐」：一把光做的劍。沿著 +y、握把在原點（長度 1，放進場景時再放大）"""
    from shapes import star_plate

    where = group('fx')
    w, th = 0.026, 0.0075
    ys = np.array([0.0, 0.03, 0.55, 0.86, 1.0])
    ws = np.array([0.8, 1.0, 0.92, 0.72, 0.0]) * w
    ring = []
    for y, k in zip(ys, ws):
        ring.append([(-k, y, 0), (0, y, th * (k / w) ** 0.6), (k, y, 0), (0, y, -th * (k / w) ** 0.6)])
    p = np.array(ring, float).reshape(-1, 3)
    f = [(r * 4 + i, r * 4 + (i + 1) % 4, r * 4 + 4 + (i + 1) % 4, r * 4 + 4 + i) for r in range(len(ys) - 1) for i in range(4)]

    def blade(g):
        q = g.object()
        x, y = q.x, q.z
        n = g.noise(q * (18.0, 18.0, 5.0), 1.0, 6, 0.65, 0.8)
        mid = g.smooth(g.math('ABSOLUTE', x), 0.004, 0.0015)
        edge = g.smooth(g.math('ABSOLUTE', x), w * 0.62, w * 0.98)
        star = g.smooth(g.cells(q * (1.0, 1.0, 1.0), 42.0), 0.10, 0.0)
        cut = prop(g, 'cut')
        s = g.surface(color=(0.10, 0.28, 0.8), rough=0.06, coat=1.0, spec=0.9, glow=g.mix(ICE, WHITE, edge * 0.7 + mid * 0.5), power=(0.35 + g.smooth(n, 0.4, 0.8) * 0.8 + edge * 3.0 + mid * 2.6 + star * 5.0) * prop(g, 'on'))
        return g.blend(g.clear(), s, g.smooth(y, cut, cut - 0.012))

    o = keep(name, p * [1, long, 1], np.array(f)[:, ::-1], material('fx sword', blade, 0.4), smooth=False, where=where)
    import skin

    guard = star_plate(0.055, 8, 0.36, 0.014)
    h = keep(name + ' guard', guard.p, guard.f, skin.silver(0.10), attrs={}, where=where)
    a = h.data.attributes.new('rest', 'FLOAT_VECTOR', 'POINT')
    a.data.foreach_set('vector', V(guard.p).astype(np.float32).ravel())
    t = Thing(o, h, shadow=True)
    t.set(on=1, cut=1.2)
    return t


# ───────────────────────── 火牆 ─────────────────────────


class Blaze(Thing):
    """光掃過的地方一路燒起來：`path` 是 [(t, x, z)…]"""

    def __init__(self, name, path, color=FIRE, high=2.2, wide=1.5, life=2.6, n=120):
        q = np.asarray(path, float)
        t = np.linspace(q[0, 0], q[-1, 0], n)
        c = np.stack([np.interp(t, q[:, 0], q[:, 1]), np.zeros(n), np.interp(t, q[:, 0], q[:, 2])], 1)
        tn = unit(np.gradient(c, axis=0))
        side = np.stack([tn[:, 2], np.zeros(n), -tn[:, 0]], 1)
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))])
        rows = 8
        v = np.linspace(0, 1, rows)
        ps, fs, at = [], [], dict(v=[], s=[], born=[], k=[], end=[])
        for j, off in enumerate((-0.42, 0.0, 0.42)):
            p = c[:, None] + side[:, None] * (off * wide + 0.25 * np.sin(s * 1.9 + j * 2)[:, None, None] * 1.0) + np.array([0, 1.0, 0]) * (v[None, :, None] * high * (0.8 + 0.3 * np.sin(s * 1.1 + j * 1.7))[:, None, None])
            i = np.arange(n - 1)[:, None] * rows + np.arange(rows - 1)[None] + j * n * rows
            ps.append(p.reshape(-1, 3)), fs.append(np.stack([i, i + rows, i + rows + 1, i + 1], -1).reshape(-1, 4))
            at['v'].append(np.tile(v, n)), at['s'].append(np.repeat(s, rows) + j * 13), at['born'].append(np.repeat(t, rows)), at['k'].append(np.full(n * rows, 1.0)), at['end'].append(np.repeat(np.minimum(s, s[-1] - s), rows) + 0.25 * np.sin(np.arange(n * rows)))
        # 地上燒紅的一道
        e = np.linspace(-1, 1, 7)
        p = c[:, None] + side[:, None] * e[None, :, None] * wide * 1.1 + [0, 0.045, 0]
        i = np.arange(n - 1)[:, None] * 7 + np.arange(6)[None] + 3 * n * rows
        ps.append(p.reshape(-1, 3)), fs.append(np.stack([i, i + 1, i + 8, i + 7], -1).reshape(-1, 4))
        at['v'].append(np.tile(np.abs(e), n)), at['s'].append(np.repeat(s, 7)), at['born'].append(np.repeat(t, 7)), at['k'].append(np.zeros(n * 7)), at['end'].append(np.repeat(np.minimum(s, s[-1] - s), 7))
        tag = tag_of(color)

        def shade(g):
            clock = prop(g, 'now')
            v, s, k = g.attr('v'), g.attr('s'), g.attr('k')
            age = clock - g.attr('born')
            live = g.smooth(age, 0.0, 0.12) * g.smooth(age, life, life * 0.55)
            n = g.noise(g.xyz(s * 0.75, v * 1.5 - clock * 2.6, s * 0.21), 1.25, 6, 0.64, 0.5)
            flame = g.smooth(n + (1.0 - v) * 0.72, 0.62, 1.05) * g.smooth(v, 1.0, 0.5)
            m = g.noise(g.xyz(s * 0.9, v * 1.2, clock * 0.4), 1.6, 5, 0.6)
            floor = g.smooth(v + (m - 0.5) * 0.9, 0.85, 0.15) * (0.45 + g.math('EXPONENT', age * -3.0) * 0.6)
            w = g.lerp(floor, flame * (0.40 + g.smooth(v, 0.45, 0.0) * 0.42), k)
            ends = g.smooth(g.attr('end') + (n - 0.5) * 3.0, 0.2, 3.2)
            return g.add(g.clear(), heat(g, w * live * ends, color, 1.25))

        super().__init__(sheet(name, np.concatenate(ps), np.concatenate(fs), material(f'blaze {tag}{life}', shade, 0.3), **{k: np.concatenate(x) for k, x in at.items()}))
        self.t = (q[0, 0], q[-1, 0] + life)

    def at(self, t):
        if self.show(self.t[0] <= t < self.t[1]):
            self.set(now=t)


# ───────────────────────── 星域、燈、眼 ─────────────────────────


class Domain(Thing):
    """星域：整片天空換成一個蓋下來的星空，二十八宿連成線。`k` 0～1 是蓋到哪裡"""

    def __init__(self, name='domain', r=150.0):
        s = grid(96, 40, lambda u, v: np.stack([np.sin(v * math.pi * 0.54) * np.sin(u * TAU), np.cos(v * math.pi * 0.54), np.sin(v * math.pi * 0.54) * np.cos(u * TAU)], -1) * r)

        def shade(g):
            q = g.object() * (1.0 / r)
            y = q.z
            n1, n2 = g.noise(q, 2.2, 8, 0.62, 0.8), g.noise(q, 7.0, 6, 0.6)
            side = g.smooth(q.x + (n1 - 0.5) * 0.8, -0.5, 0.5)
            band = g.math('EXPONENT', (q.x * 0.35 + y * 0.8 - 0.55 + (n1 - 0.5) * 0.5) ** 2.0 * -16.0)
            c = g.mix((0.30, 0.030, 0.045), (0.018, 0.06, 0.34), side)
            c2 = g.mix((1.0, 0.36, 0.16), (0.30, 0.62, 1.0), side)
            star = g.smooth(g.cells(q, 60.0), 0.075, 0.0) * 5.0 + g.smooth(g.cells(q, 24.0), 0.05, 0.0) * 12.0 * g.smooth(n2, 0.45, 0.6)
            cloud = band * g.smooth(n1 * 0.6 + n2 * 0.45, 0.42, 0.8)
            k = prop(g, 'k')
            d = y + (n1 - 0.5) * 0.35 - (1.0 - k * 1.7)
            lip = g.smooth(d, 0.10, 0.0) * g.smooth(d, 0.0, 0.01)
            e = g.add(g.emit(g.mix(c, c2, cloud), 0.10 + cloud * 0.9), g.add(g.emit((0.85, 0.92, 1.0), star), g.emit(c2, lip * 5.0)))
            return g.blend(g.clear(), e, g.smooth(d, 0.0, 0.01))

        super().__init__(sheet(name, s.p, s.f, material(name, shade, 0.0)))
        self.o[0].visible_diffuse = self.o[0].visible_glossy = True

    def at(self, k):
        if self.show(k > 0.001):
            self.set(k=k)


class Lantern:
    """燈：一盞浮著的宮燈，照出來的那一圈是安全的（共此燈燭光）"""

    def __init__(self, name, r=6.5, seed=0):
        import skin
        from shapes import hoop
        from kit import join

        self.r, self.name, self.seed = r, name, seed
        n = 8
        a = np.linspace(0, TAU, n + 1)
        prof = np.array([(0.30, -0.62), (0.50, -0.42), (0.58, 0.0), (0.50, 0.42), (0.30, 0.62)])
        p = np.stack([np.outer(prof[:, 0], np.sin(a)), np.repeat(prof[:, 1:], n + 1, 1), np.outer(prof[:, 0], np.cos(a))], -1)
        g_ = grid(n, len(prof) - 1, lambda u, v: p)

        def paper(g):
            q = g.object()
            y = q.z
            m = g.noise(q, 3.0, 4)
            core = g.math('EXPONENT', (y + 0.05) ** 2.0 * -5.0)
            return g.emit(g.mix((1.0, 0.16, 0.03), (1.0, 0.48, 0.14), core), (0.55 + core * 1.5 + m * 0.3) * prop(g, 'on'))

        o1 = sheet(name + ' paper', g_.p, g_.f, material('lantern paper', paper, 0.3))
        bars = [np.stack([prof[:, 0] * math.sin(x) * 1.03, prof[:, 1], prof[:, 0] * math.cos(x) * 1.03], 1) for x in a[:-1]]
        from kit import spline, tube

        flat = lambda y, r_, th: hoop(r_, th, 32, 6).move(turn((1, 0, 0), math.pi / 2), [0, y, 0])
        m = join(*[tube(b, 0.018, 5) for b in bars], flat(0.62, 0.31, 0.04), flat(-0.62, 0.31, 0.04), flat(0.0, 0.60, 0.022), tube([(0, 0.62, 0), (0, 1.05, 0)], 0.02, 5), flat(1.12, 0.09, 0.02))
        o2 = keep(name + ' frame', m.p, m.f, skin.gold(0.10), where=group('fx'))
        t = o2.data.attributes.new('rest', 'FLOAT_VECTOR', 'POINT')
        t.data.foreach_set('vector', V(m.p).astype(np.float32).ravel())
        self.body = Thing(o1, o2)
        self.body.set(on=1)

        def pool(g):
            q = g.object()
            d = g.math('SQRT', q.x * q.x + q.y * q.y + 1e-6) / r
            a = g.math('ARCTAN2', q.x, q.y)
            edge = g.smooth(g.math('ABSOLUTE', d - 0.97), 0.022, 0.006)
            tick = g.smooth(g.math('ABSOLUTE', g.math('FRACT', a * (28 / TAU)) - 0.5), 0.10, 0.04) * g.smooth(d, 0.86, 0.87) * g.smooth(d, 0.93, 0.92)
            return g.add(g.clear(), g.emit((1.0, 0.56, 0.20), (edge * 1.7 + tick * 1.4 + g.smooth(d, 1.0, 0.0) * 0.22 * g.smooth(d, 1.0, 0.99)) * prop(g, 'on')))

        R = r + 1
        self.pool = Thing(sheet(name + ' pool', np.array([(-R, 0, -R), (R, 0, -R), (R, 0, R), (-R, 0, R)], float), np.array([[3, 2, 1, 0]]), material('lantern pool', pool, 0.3)))

        def bubble(g):
            k = g.facing(0.5)
            n = g.noise(g.object() + g.xyz(0.0, 0.0, g.attr('clock', 'Fac', 'VIEW_LAYER') * -0.15), 2.4, 5, 0.6, 0.6)
            y = g.object().z
            return g.add(g.clear(), g.emit((1.0, 0.50, 0.17), (g.smooth(k, 0.60, 1.0) ** 2.0 * 0.55 + g.smooth(n, 0.55, 0.8) * 0.07 + g.smooth(y, 0.10, 0.0) * 0.35) * prop(g, 'on')))

        self.dome = Thing(sheet(name + ' dome', *_dome(48, 16), material('lantern dome', bubble, 0.3)))

    def at(self, t, x, z, on=1.0, high=2.6, r=None):
        r = self.r if r is None else r
        for q in (self.body, self.pool, self.dome):
            q.show(on > 0.01)
        y = high + 0.16 * math.sin(t * 1.4 + self.seed)
        lamp(self.name + ' light', 'POINT', (x, y - 0.2, z), (x, 0, z), (1.0, 0.52, 0.20), 620 * on, size=0.5)
        if on <= 0.01:
            return
        self.body.put((x, y, z), turn((0, 1, 0), t * 0.4 + self.seed), 1.15 * min(1, on * 1.4))
        self.pool.put((x, 0.055, z), None, r / self.r)
        self.dome.put((x, 0.05, z), None, r)
        for q in (self.body, self.pool, self.dome):
            q.set(on=on)


class Star(Thing):
    """一顆星：一點亮光，六道細細的芒"""

    def __init__(self, name, color=ICE):
        d, f = _dome(20, 8)
        ball = np.concatenate([d, d * [1, -1, 1]])
        faces = np.concatenate([f, f[:, ::-1] + len(d)])
        p, q = [ball * 0.5], [faces]
        n = len(ball)
        for i, (long, thin) in enumerate(((3.6, 0.055), (2.2, 0.045), (1.3, 0.04))):
            m = np.eye(3)[list(((1, 0, 2), (0, 1, 2), (0, 2, 1))[i])]
            o = np.array([(0, long, 0), (thin, 0, 0), (0, 0, thin), (-thin, 0, 0), (0, 0, -thin), (0, -long, 0)]) @ m
            p.append(o), q.append(_FACE + n)
            n += 6
        tag = tag_of(color)
        super().__init__(sheet(name, np.concatenate(p), np.concatenate(q), material(f'star {tag}', lambda g: heat(g, g.lerp(0.62, 1.15, g.smooth(g.vmath('LENGTH', g.object()), 1.6, 0.3)), color, 3.4 * prop(g, 'on')), 0.1)))
        self.light, self.color = name + ' light', color

    def at(self, p, size=1.0, on=1.0, spin=0.0, light=900.0):
        lamp(self.light, 'POINT', p, (0, 0, 0), self.color, light * on * size, size=size * 0.5)
        if self.show(on > 0.01):
            self.put(p, turn((0, 0, 1), spin) @ turn((0, 1, 0), 0.4), size)
            self.set(on=on)


class Eye(Thing):
    """兩張臉中間那顆越來越亮的核心：像一隻睜開的眼睛，左紅右藍"""

    def __init__(self, name='eye'):
        s = grid(64, 24, lambda u, v: np.stack([np.sin(u * TAU) * v, np.cos(u * TAU) * v, u * 0], -1))

        def shade(g):
            q = g.object()
            x, y = q.x, q.z
            r = g.math('SQRT', x * x + y * y + 1e-6)
            a = g.math('ARCTAN2', y, x)
            clock = g.attr('clock', 'Fac', 'VIEW_LAYER')
            ray = g.noise(g.xyz(g.math('COSINE', a) * 7.0, g.math('SINE', a) * 7.0, r * 1.2 - clock * 0.8), 1.6, 5, 0.6)
            open_ = prop(g, 'k')
            slit = g.smooth(g.math('ABSOLUTE', x) / (0.03 + 0.11 * open_) + g.math('ABSOLUTE', y) * 2.0, 0.80, 1.0)
            iris = g.smooth(r, 0.60, 0.52) * g.smooth(ray, 0.25, 0.75)
            ring = g.smooth(g.math('ABSOLUTE', r - 0.58), 0.03, 0.0) * 4.0 + g.smooth(g.math('ABSOLUTE', r - 0.70), 0.012, 0.0) * 3.0
            glow = g.math('EXPONENT', r * -3.4) * 1.6 * g.smooth(r, 1.0, 0.75)
            c = g.mix(FIRE, ICE, g.smooth(x + (ray - 0.5) * 0.2, -0.16, 0.16))
            hot = prop(g, 'hot')
            w = (iris * (0.75 + hot * 1.8) + ring * 0.32) * slit + glow * 0.22 + hot * g.smooth(r, 0.62, 0.40) * 0.9 * slit
            lid = g.smooth(r, 0.62, 0.55) * 0.88
            c = g.mix(c, WHITE, g.sat(hot * 0.35 + g.smooth(ray, 0.66, 0.85) * 0.10))
            return g.add(g.blend(g.clear(), g.emit((0.004, 0.002, 0.010), 1.0), lid * prop(g, 'on')), g.emit(c, w * prop(g, 'on')))

        super().__init__(sheet(name, s.p, s.f, material(name, shade, 0.1)))
        self.set(k=0, on=0, hot=0)

    def at(self, where, r, k=0.5, on=1.0, hot=0.0, toward=(0, 3, 40)):
        lamp('eye light', 'POINT', where, (0, 0, 0), (1.0, 0.82, 0.8), 700 * on * (0.4 + hot * 2.4) * r, size=r * 0.6)
        if not self.show(on > 0.01):
            return
        n = unit(np.asarray(toward, float) - where)
        x = unit(np.cross([0, 1, 0], n))
        self.put(where, np.stack([x, np.cross(n, x), n], 1), r)
        self.set(k=k, on=on, hot=hot)


class Bolts(Sparks):
    """玩家打出去的彈：`shots` 是 [(幾秒射出去, 從哪, 打哪, 飛多快)…]"""

    def __init__(self, name, shots, color, size=0.22, power=8.0):
        super().__init__(name, color, len(shots) * 7, power)
        self.shots, self.big = shots, size

    def at(self, t):
        p, v, s = [], [], []
        for t0, a, b, speed in self.shots:
            a, b = np.asarray(a, float), np.asarray(b, float)
            d = b - a
            l = np.linalg.norm(d)
            for i in range(7):
                k = (t - t0 - i * 0.022) * speed / l
                on = 0 < k < 1
                q = a + d * np.clip(k, 0, 1) + [0, math.sin(np.clip(k, 0, 1) * math.pi) * l * 0.05, 0]
                p.append(q), v.append(d / l * speed), s.append(self.big * (1 - i / 7) ** 0.8 if on else 0.0)
        s = np.array(s)
        if self.show(bool((s > 0).any())):
            self.draw(np.array(p), np.array(v), s, stretch=0.02)


def shake(t, hits, power=0.32):
    """鏡頭震動：`hits` 是 [(什麼時候, 多大)…]"""
    o = np.zeros(3)
    for t0, k in hits:
        if t >= t0:
            e = math.exp(-(t - t0) * 5.0) * k * power
            w = (t - t0) * 60
            o += e * np.array([math.sin(w * 0.9 + 1), math.cos(w * 1.13), 0.4 * math.sin(w * 0.7)])
    return o
