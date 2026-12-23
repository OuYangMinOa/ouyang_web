"""裁縫的工具：畫布料（向量花紋，同時畫顏色和「金屬、發光」）、做裙子和披風、把衣服推到身體外面、算凹處的陰影。"""
import math

import cairo
import numpy as np
from PIL import Image

from kit import BONES, TAU, Mesh, grid, join, lerp, smooth, spline, tube, unit  # isort: skip  （先載入 bpy，下面的 mathutils 才找得到）
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# ───────────────────────── 畫布料 ─────────────────────────


def rgb(c):
    if isinstance(c, int):
        return (c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255
    return tuple(c)


GOLD = 0xD9A441
#: 金線、銀線：深色的底、本色、亮邊
GILT = (0x8A5A1E, GOLD, 0xFFE9AE)
SILVER = (0x52627F, 0xC4D2E6, 0xFFFFFF)


class Paint:
    """一塊布：座標是 0～1（左上角是原點）。每一筆都有材質：`metal` 金屬、`glow` 發光、`shade` 陰影（1 是不加暗）"""

    def __init__(self, w, h, color=0x000000, metal=0.0, glow=0.0, trim=GILT, ratio=None):
        self.w, self.h = w, h
        #: `gold` 用哪一種金屬線
        self.trim = trim
        self.s = [cairo.ImageSurface(cairo.FORMAT_ARGB32, w, h) for _ in range(2)]
        self.c = [cairo.Context(s) for s in self.s]
        for c in self.c:
            c.scale(w, h)
            c.set_line_cap(cairo.LINE_CAP_ROUND)
            c.set_line_join(cairo.LINE_JOIN_ROUND)
        #: 橫的一單位是直的幾倍長（畫圓、畫線的粗細要用）。布上身以後會變寬變窄，花紋要圓的話給實際的比例
        self.ratio = ratio or w / h
        if color is not None:
            self.rect(0, 0, 1, 1, color, metal=metal, glow=glow)

    def _ink(self, color, metal, glow, alpha, box=None):
        """顏色可以是一個、也可以是漸層 [(位置, 顏色, 透明度?)…]，方向是 `box`（x0, y0, x1, y1），半徑漸層是 (cx, cy, r)"""
        if isinstance(color, list):
            b = box or (0, 0, 0, 1)
            g = cairo.LinearGradient(*b) if len(b) == 4 else cairo.RadialGradient(b[0], b[1], 0, b[0], b[1], b[2])
            m = cairo.LinearGradient(*b) if len(b) == 4 else cairo.RadialGradient(b[0], b[1], 0, b[0], b[1], b[2])
            for stop in color:
                a = stop[2] if len(stop) > 2 else 1
                g.add_color_stop_rgba(stop[0], *rgb(stop[1]), a * alpha)
                gl = stop[3] if len(stop) > 3 else glow
                m.add_color_stop_rgba(stop[0], metal, gl, 1, a * alpha)
            self.c[0].set_source(g), self.c[1].set_source(m)
        else:
            self.c[0].set_source_rgba(*rgb(color), alpha)
            self.c[1].set_source_rgba(metal, glow, 1, alpha)

    def rect(self, x, y, w, h, color, metal=0.0, glow=0.0, alpha=1.0, box=None):
        self._ink(color, metal, glow, alpha, box or (0, y, 0, y + h))
        for c in self.c:
            c.rectangle(x, y, w, h)
            c.fill()
        return self

    def path(self, points, fill=None, line=None, width=0.004, metal=0.0, glow=0.0, alpha=1.0, close=True, curve=True, box=None):
        """`points` 是一串點；`curve` 是用平滑曲線連起來"""
        q = np.asarray(points, float)
        if curve and len(q) > 2:
            q = spline(q * [self.ratio, 1], len(q) * 10, closed=close) / [self.ratio, 1]
        for color, stroke in ((fill, False), (line, True)):
            if color is None:
                continue
            self._ink(color, metal, glow, alpha, box)
            for c in self.c:
                c.new_path()
                c.move_to(*q[0])
                for p in q[1:]:
                    c.line_to(*p)
                if close:
                    c.close_path()
                if stroke:
                    c.save()
                    c.scale(1 / self.ratio, 1)
                    c.set_line_width(width)
                    c.stroke()
                    c.restore()
                else:
                    c.fill()
        return self

    def dot(self, x, y, r, color, metal=0.0, glow=0.0, alpha=1.0):
        self._ink(color, metal, glow, alpha, (x, y, r))
        for c in self.c:
            c.save()
            c.translate(x, y)
            c.scale(r / self.ratio, r)
            c.arc(0, 0, 1, 0, TAU)
            c.restore()
            c.fill()
        return self

    def ring(self, x, y, r, color, width=0.004, metal=0.0, glow=0.0, alpha=1.0):
        a = np.linspace(0, TAU, 49)[:-1]
        return self.path(np.stack([x + np.cos(a) * r / self.ratio, y + np.sin(a) * r], 1), line=color, width=width, metal=metal, glow=glow, alpha=alpha, curve=False)

    def line(self, points, color, width=0.004, metal=0.0, glow=0.0, alpha=1.0, curve=True):
        return self.path(points, line=color, width=width, metal=metal, glow=glow, alpha=alpha, close=False, curve=curve)

    def gold(self, points, width=0.008, close=False, curve=True):
        """金線（或 `trim` 給的銀線）：深色的底、本色、上緣一道亮"""
        dark, mid, light = self.trim
        self.path(points, line=dark, width=width * 1.5, metal=0.6, close=close, curve=curve)
        self.path(points, line=mid, width=width, metal=1, close=close, curve=curve)
        q = np.asarray(points, float) - [0, width * 0.18]
        return self.path(q, line=light, width=width * 0.28, metal=1, close=close, curve=curve)

    def flake(self, x, y, r, color, width=0.004, metal=0.0, glow=0.0, alpha=1.0, turn=0.0, rich=2):
        """一朵雪花：六根枝，每根有 `rich` 對小枝"""
        for k in range(6):
            a = k * math.pi / 3 + turn
            d, s = np.array([math.sin(a), -math.cos(a)]), np.array([math.cos(a), math.sin(a)])
            at = lambda q: (x + q[0] / self.ratio, y + q[1])
            self.line([at(d * 0), at(d * r)], color, width, metal, glow, alpha, curve=False)
            for i in range(rich):
                o, b = d * r * (0.48 + 0.26 * i), r * (0.3 - 0.1 * i)
                for q in (-1, 1):
                    self.line([at(o), at(o + (d * 0.55 + s * q * 0.83) * b)], color, width * 0.85, metal, glow, alpha, curve=False)
        return self

    def images(self):
        out = []
        for i, s in enumerate(self.s):
            s.flush()
            a = np.frombuffer(s.get_data(), np.uint8).reshape(self.h, -1, 4)[:, : self.w].astype(np.float32)
            al = a[..., 3:]
            c = np.where(al > 0, a[..., 2::-1] * 255 / np.maximum(al, 1), 0)
            out.append(np.concatenate([np.clip(c, 0, 255), al], -1))
        out[1][..., :3] = np.where(out[1][..., 3:] > 0, out[1][..., :3], [0, 0, 255])
        return out


class Fabric:
    """畫好的一塊布，存成浮點數好做後續的加工（皺褶、髒污、漸層）"""

    def __init__(self, paint):
        self.rgba, self.mask = paint.images()
        self.mask = self.mask[..., :3]

    @property
    def shape(self):
        return self.rgba.shape[:2]

    def multiply(self, light, tint=(0.62, 0.55, 0.72), keep=0.0):
        """乘上一張明暗（0～1）：暗的地方偏向 `tint`；發光的地方不變暗"""
        k = np.clip(light, 0, 1.25)[..., None]
        col = lerp(np.asarray(tint, float), 1.0, np.clip(k, 0, 1)) * np.maximum(k, 0.35 + keep) ** 0.35
        glow = self.mask[..., 1:2] / 255
        self.rgba[..., :3] = np.clip(self.rgba[..., :3] * lerp(col, 1.0, glow * 0.8) * np.where(k > 1, k, 1), 0, 255)
        return self

    def shade(self, light):
        """陰影（藍色那一欄）"""
        self.mask[..., 2] = np.clip(self.mask[..., 2] * light, 0, 255)
        return self

    def cut(self, alpha):
        self.rgba[..., 3] = np.clip(self.rgba[..., 3] * alpha, 0, 255)
        return self

    def into(self, atlas, name):
        im = Image.fromarray(np.clip(self.rgba, 0, 255).astype(np.uint8), 'RGBA')
        atlas.put(name, im, Image.fromarray(np.clip(self.mask, 0, 255).astype(np.uint8), 'RGB'))


def gauss(a, r):
    """高斯模糊（浮點數）"""
    n = max(1, int(r * 3))
    k = np.exp(-(np.arange(-n, n + 1) ** 2) / (2 * r * r))
    k /= k.sum()
    p = np.pad(a, ((n, n), (0, 0)), 'edge')
    a = np.apply_along_axis(lambda c: np.convolve(c, k, 'valid'), 0, p)
    p = np.pad(a, ((0, 0), (n, n)), 'edge')
    return np.apply_along_axis(lambda c: np.convolve(c, k, 'valid'), 1, p)


def noise(w, h, cell, seed=0):
    """柔和的雜點（0～1）"""
    r = np.random.default_rng(seed)
    g = r.random((max(2, h // cell + 2), max(2, w // cell + 2)))
    return np.asarray(Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)) / 255


def flame(x, w, h, lean=0.25, base=0.0):
    """一朵火焰的輪廓：底在 y = base、往上（y 變小）`h` 高。一條主火舌、旁邊一條小的（左右對稱會變成楓葉）"""
    if lean < 0:
        w, lean = -w, -lean
    s = [(-0.5, 0), (-0.49, 0.16), (-0.38, 0.34), (-0.24, 0.5), (-0.17, 0.68), (-0.08 + lean * 0.6, 0.86), (0.1 + lean, 1.0), (0.05 + lean * 0.5, 0.82), (0.08, 0.64), (0.2, 0.47), (0.33, 0.6), (0.42, 0.68), (0.37, 0.52), (0.42, 0.34), (0.5, 0.16), (0.5, 0)]
    return [(x + a * w, base - b * h) for a, b in s]


def flames(p, y, count, h, color, metal=0.0, glow=0.0, seed=1, up=True, alpha=1.0, box=None, wide=1.25):
    """一排火焰（左右接得起來）；`up` 是往上燒，否則往下"""
    r = np.random.default_rng(seed)
    for i in range(count):
        k = 0.7 + 0.6 * r.random()
        lean = (r.random() - 0.5) * 0.5
        for shift in (-1, 0, 1):
            x = (i + 0.5) / count + shift
            if -0.2 < x < 1.2:
                q = flame(x, wide / count, h * k * (1 if up else -1), lean, y)
                p.path(q, fill=color, metal=metal, glow=glow, alpha=alpha, box=box)
    return p


def lightning(p, a, b, seed=1, width=0.006, color=0xB58BFF, core=0xF6EEFF, rough=0.16, branches=2, glow=0.9):
    """一道閃電：從 a 劈到 b，旁邊岔出幾條小的"""
    r = np.random.default_rng(seed)

    def zigzag(a, b, n, rough):
        q = np.stack([lerp(a, b, t) for t in np.linspace(0, 1, n + 1)])
        d = (b - a) * [p.ratio, 1]
        side = np.array([-d[1] / p.ratio, d[0]])
        k = (np.arange(1, n) % 2 * 2 - 1) * (0.5 + 0.6 * r.random(n - 1))
        q[1:-1] += side * k[:, None] * rough + (b - a) * ((r.random(n - 1) - 0.5) * 0.5 / n)[:, None]
        return q

    a, b = np.asarray(a, float), np.asarray(b, float)
    main = zigzag(a, b, 6, rough)
    lines = [(main, 1.0)]
    for i in range(branches):
        k = 1 + int(r.random() * 4)
        e = main[k] + (b - a) * (0.25 + 0.2 * r.random()) + np.array([-(b - a)[1] / p.ratio, (b - a)[0]]) * (0.3 if i % 2 else -0.3) * (0.6 + 0.6 * r.random())
        lines.append((zigzag(main[k], e, 3, rough), 0.55))
    for q, k in lines:
        p.line(q, color, width * 2.6 * k, glow=glow * 0.35, alpha=0.35, curve=False)
        p.line(q, color, width * k, glow=glow, curve=False)
        p.line(q, core, width * 0.4 * k, glow=glow, curve=False)
    return p


def meander(p, x0, x1, y, h, count, color=GOLD, width=0.006, metal=1.0, glow=0.0):
    """雷紋：一格一格的方形螺旋"""
    w = (x1 - x0) / count
    for i in range(count):
        q = [(0.04, 1), (0.04, 0), (0.92, 0), (0.92, 0.82), (0.28, 0.82), (0.28, 0.32), (0.66, 0.32), (0.66, 0.56)]
        p.line([(x0 + (i + a) * w, y + b * h) for a, b in q], color, width, metal=metal, glow=glow, curve=False)
    return p


def tomoe(p, x, y, r, count=3, color=GOLD, metal=1.0, glow=0.0, line=None, width=0.004):
    """巴紋：幾個勾玉頭尾相接繞成一圈"""
    for k in range(count):
        a = k * TAU / count
        # 頭是一個圓，尾巴貼著外圈收尖
        head = np.linspace(math.pi * 0.1, math.pi * 1.35, 14)
        h = np.stack([0.5 + 0.34 * np.cos(head), 0.34 * np.sin(head)], 1)
        t = np.linspace(0.0, 1.0, 14)
        outer = np.stack([np.cos(-t * 1.72 + 0.12), np.sin(-t * 1.72 + 0.12)], 1) * (0.84 + 0.12 * t)[:, None]
        inner = np.stack([np.cos(-t[::-1] * 1.4 - 0.42), np.sin(-t[::-1] * 1.4 - 0.42)], 1) * (0.42 + 0.54 * t[::-1])[:, None]
        q = np.concatenate([h[::-1][:0], outer, inner, h[::-1]])
        c, s = math.cos(a), math.sin(a)
        q = np.stack([x + (q[:, 0] * c - q[:, 1] * s) * r / p.ratio, y + (q[:, 0] * s + q[:, 1] * c) * r], 1)
        p.path(q, fill=color, line=line, width=width, metal=metal, glow=glow, curve=False)
        p.dot(x + 0.5 * c * r / p.ratio, y + 0.5 * s * r, 0.34 * r, color, metal=metal, glow=glow)
    return p


def leaf(p, x, y, way, long, wide, color=GOLD, metal=1.0, glow=0.0):
    """一片葉子：從 (x, y) 往 `way`（弧度）長"""
    c, s = math.cos(way), math.sin(way)
    q = np.array([(0, 0), (0.3, 0.5), (0.65, 0.42), (1, 0), (0.65, -0.42), (0.3, -0.5)]) * [long, wide]
    return p.path(np.stack([x + (q[:, 0] * c - q[:, 1] * s) / p.ratio, y + q[:, 0] * s + q[:, 1] * c], 1), fill=color, metal=metal, glow=glow)


def vine(p, points, width=0.005, leaves=8, size=0.03, color=GOLD, metal=1.0, glow=0.0, both=False):
    """一條藤：線的兩旁輪流長葉子，越到尾巴越小"""
    q = spline(np.concatenate([np.asarray(points, float), np.zeros((len(points), 1))], 1), 60)[:, :2]
    p.line(q, color, width, metal=metal, glow=glow)
    for i in range(leaves):
        t = (i + 0.7) / leaves
        k = min(int(t * 59), 58)
        d = (q[k + 1] - q[k]) * [p.ratio, 1]
        a = math.atan2(d[1], d[0])
        for side in (1, -1) if both else ((1, -1)[i % 2],):
            leaf(p, *q[k], a + side * 0.85, size * (1.1 - 0.5 * t), size * 0.55 * (1.1 - 0.5 * t), color, metal, glow)
    return p


def curl(p, x, y, r, start, turns=1.15, flip=1, width=0.005, color=GOLD, metal=1.0, glow=0.0):
    """卷草：從外面往裡面繞的一條線，最裡面一顆圓點"""
    t = np.linspace(0, 1, 26)
    a = start + flip * t * turns * TAU
    k = r * (1 - t) ** 0.8 * 0.86 + r * 0.14
    p.line(np.stack([x + np.cos(a) * k / p.ratio, y + np.sin(a) * k], 1), color, width, metal=metal, glow=glow)
    return p.dot(x + math.cos(a[-1]) * k[-1] / p.ratio, y + math.sin(a[-1]) * k[-1], width * 1.5, color, metal=metal, glow=glow)


def sunburst(p, x, y, r, rays=16, inner=0.3, color=GOLD, metal=1.0, glow=0.0, short=0.68):
    """日輪：長短交錯的光芒"""
    for k in range(rays):
        a = k * TAU / rays - math.pi / 2
        long = r * (1 if k % 2 == 0 else short)
        w = 0.42 * TAU / rays
        q = [(r * inner, 0), (r * inner * 1.25 + (long - r * inner) * 0.2, w), (long, 0), (r * inner * 1.25 + (long - r * inner) * 0.2, -w)]
        p.path([(x + math.cos(a + o) * d / p.ratio, y + math.sin(a + o) * d) for d, o in q], fill=color, metal=metal, glow=glow, curve=False)
    return p


def star(x, y, r, points=4, inner=0.35, ratio=1.0, turn=0.0):
    a = np.arange(points * 2) * math.pi / points - math.pi / 2 + turn
    k = np.where(np.arange(points * 2) % 2 == 0, r, r * inner)
    return np.stack([x + np.cos(a) * k / ratio, y + np.sin(a) * k], 1)


# ───────────────────────── 從模型看回貼圖 ─────────────────────────


def posmap(m, w, h, grow=3):
    """每一個貼圖的點在模型上是哪裡（`uv` 是這張貼圖的 0～1）：回傳位置、法線、有沒有東西。
    知道位置，花紋就可以照身體的左右、高低來畫，不用猜貼圖怎麼攤開的"""
    if m.n is None:
        m.normals()
    pos, nor, on = np.zeros((h, w, 3)), np.zeros((h, w, 3)), np.zeros((h, w), bool)
    t = m.uv * [w, h] - 0.5
    for f in m.f:
        a, b, c = t[f]
        lo = np.floor(np.minimum(np.minimum(a, b), c)).astype(int) - 1
        hi = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 2
        x0, y0, x1, y1 = max(lo[0], 0), max(lo[1], 0), min(hi[0], w), min(hi[1], h)
        d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if x1 <= x0 or y1 <= y0 or abs(d) < 1e-9:
            continue
        x, y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
        v = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / d
        u = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / d
        k = (v >= -0.02) & (u >= -0.02) & (u + v <= 1.02)
        if not k.any():
            continue
        v, u = v[k][:, None], u[k][:, None]
        pos[y0:y1, x0:x1][k] = m.p[f[0]] * (1 - u - v) + m.p[f[1]] * v + m.p[f[2]] * u
        nor[y0:y1, x0:x1][k] = m.n[f[0]] * (1 - u - v) + m.n[f[1]] * v + m.n[f[2]] * u
        on[y0:y1, x0:x1][k] = True
    # 往外長幾點，接縫才不會漏
    for _ in range(grow):
        for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1)):
            r = np.roll(on, sh, ax) & ~on
            pos[r], nor[r] = np.roll(pos, sh, ax)[r], np.roll(nor, sh, ax)[r]
            on |= r
    return pos, unit(nor), on


def project(image, u, v):
    """把一張圖照 (u, v)（0～1）貼上去；超出去的地方是透明的"""
    h, w = image.shape[:2]
    x, y = u * w - 0.5, v * h - 0.5
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = (x - x0)[..., None], (y - y0)[..., None]
    pre = image.copy()
    pre[..., :3] *= pre[..., 3:] / 255
    get = lambda a, b: pre[np.clip(b, 0, h - 1), np.clip(a, 0, w - 1)]
    c = get(x0, y0) * (1 - fx) * (1 - fy) + get(x0 + 1, y0) * fx * (1 - fy) + get(x0, y0 + 1) * (1 - fx) * fy + get(x0 + 1, y0 + 1) * fx * fy
    c[(u < 0) | (u > 1) | (v < 0) | (v > 1)] = 0
    return c


def over(fabric, paint, u, v, where=None):
    """把另一張畫好的花紋（`Paint`）投影到布上"""
    a, m = paint.images()
    m = np.concatenate([m[..., :3], a[..., 3:]], -1)
    c, k = project(a, u, v), project(m, u, v)
    al = c[..., 3:] / 255
    if where is not None:
        al, c, k = al * where[..., None], c * where[..., None], k * where[..., None]
    fabric.rgba[..., :3] = fabric.rgba[..., :3] * (1 - al) + c[..., :3]
    fabric.mask = fabric.mask * (1 - al) + k[..., :3]
    return fabric


# ───────────────────────── 衣服的形狀 ─────────────────────────


def drape(rig, name, parent, fn, nu, nv, cols, rows, closed=False, us=None, vs=None, flip=False, hold=None, **spring):
    """一塊會飄的布：`fn(u, v)` 是形狀，`cols` 是幾串骨頭在哪些 u、`rows` 是每一節在哪些 v。
    上緣跟著 `parent`（或是 `hold` 給的權重），往下慢慢交給骨頭。`fn` 可以被好幾層布共用（`hang` 只算權重）"""
    chains = []
    for i, u in enumerate(cols):
        pts = [np.asarray(fn(np.array([[u]]), np.array([[v]])), float).reshape(3) for v in rows]
        chains.append(rig.chain(f'{name}{i}_', parent, pts, **spring))
    m = grid(nu, nv, fn, flip=flip, us=us, vs=vs)
    hang(m, m.uv[:, 0], m.uv[:, 1], cols, rows, chains, rig[parent], closed)
    if hold is not None:
        k = m.w[:, rig[parent]].copy()[:, None]
        m.w[:, rig[parent]] = 0
        m.w += hold * k
    return m, chains


def hang(m, u, v, cols, rows, chains, parent, closed=False):
    """照 (u, v) 分給附近兩串、上下兩節骨頭"""
    cols, rows = np.asarray(cols, float), np.asarray(rows, float)
    n, k = len(cols), len(rows) - 1
    m.w[:] = 0
    if n == 1:
        a = b = np.zeros(len(u), int)
        t = np.zeros(len(u))
    elif closed:
        ext = np.concatenate([cols, cols[:1] + 1])
        uu = np.where(u < cols[0], u + 1, u)
        a = np.clip(np.searchsorted(ext, uu, 'right') - 1, 0, n - 1)
        t = (uu - ext[a]) / (ext[a + 1] - ext[a])
        b = (a + 1) % n
    else:
        a = np.clip(np.searchsorted(cols, u, 'right') - 1, 0, n - 2)
        t = np.clip((u - cols[a]) / (cols[a + 1] - cols[a]), 0, 1)
        b = a + 1
    f = np.interp(v, rows, np.arange(k + 1)) - 0.5
    top = np.clip(-2 * f, 0, 1)
    j = np.clip(np.floor(f).astype(int), 0, k - 1)
    s = np.clip(f - j, 0, 1)
    j2 = np.minimum(j + 1, k - 1)
    ids = np.array(chains)
    i = np.arange(len(u))
    for col, wu in ((a, 1 - t), (b, t)):
        np.add.at(m.w, (i, ids[col, j]), wu * (1 - s) * (1 - top))
        np.add.at(m.w, (i, ids[col, j2]), wu * s * (1 - top))
    m.w[:, parent] += top
    return m


def fit(m, skin, gap=0.008, rounds=6, relax=0.5, pin=None):
    """把衣服推到身體外面至少 `gap`（公尺），邊推邊抹平。`pin` 是不能動的頂點"""
    _, key = np.unique(np.round(m.p * 20000).astype(np.int64), axis=0, return_inverse=True)
    key = key.ravel()
    n = key.max() + 1
    e = key[np.concatenate([m.f[:, [0, 1]], m.f[:, [1, 2]], m.f[:, [2, 0]]])]
    e = np.unique(np.concatenate([e, e[:, ::-1]]), axis=0)
    deg = np.bincount(e[:, 0], minlength=n)[:, None]
    p = np.zeros((n, 3))
    p[key] = m.p
    g = np.zeros(n)
    g[key] = np.broadcast_to(gap, len(m.p))
    fixed = np.zeros(n, bool)
    if pin is not None:
        fixed[key[pin]] = True
    start = p.copy()
    move = np.zeros_like(p)
    for i in range(rounds):
        loc, nor, _, _ = skin.nearest(p)
        d = ((p - loc) * nor).sum(1)
        push = np.where(d < g, g - d, 0)[:, None] * nor
        push[fixed] = 0
        p = p + push
        if i < rounds - 1 and relax:
            # 只抹平「推了多少」，原本的形狀（皺褶）留著
            move = p - start
            s = np.zeros_like(move)
            np.add.at(s, e[:, 0], move[e[:, 1]])
            avg = s / np.maximum(deg, 1)
            avg[fixed] = 0
            p = start + np.maximum(np.abs(move), np.abs(avg) * relax) * np.sign(np.where(np.abs(move) > np.abs(avg) * relax, move, avg))
    m.p = p[key]
    m.n = None
    return m


def edge(m, name_uv, radius=0.004, sides=5, flat=0.6, lift=0.0, closed=False, at=None, every=1):
    """沿著布的一條邊縫上一圈滾邊：`at` 是那條邊的頂點編號（照順序）。權重跟著布走"""
    idx = np.asarray(at)[::every]
    if m.n is None:
        m.normals()
    path = m.p[idx] + m.n[idx] * lift
    t = tube(path, radius, sides, closed=closed, flat=flat, up=m.n[idx[0]])
    ring = sides + 1
    count = len(idx) + (1 if closed else 0)
    who = np.concatenate([idx, idx[:1]]) if closed else idx
    k = np.repeat(who, ring)
    if len(t.p) > len(k):
        # 兩端的蓋子
        k = np.concatenate([k, np.full((len(t.p) - len(k)) // 2, idx[0]), np.full(len(t.p) - len(k) - (len(t.p) - len(k)) // 2, idx[-1])])
    assert len(k) == len(t.p), (len(k), len(t.p), count)
    t.w = m.w[k].copy()
    return name_uv(t)


def along(m, us, vs, u=None, v=None):
    """`grid` 做的布上，某一行（`v`）或某一列（`u`）的頂點編號。要在沒有刪過頂點的布上用"""
    if v is not None:
        d = np.abs(m.uv[:, 1] - v)
        i = np.flatnonzero(d < d.min() + 1e-6)
        return i[np.argsort(m.uv[i, 0])]
    d = np.abs(m.uv[:, 0] - u)
    i = np.flatnonzero(d < d.min() + 1e-6)
    return i[np.argsort(m.uv[i, 1])]


def split(m, u):
    """貼圖要繞一圈的地方（`u` 是每個頂點的角度，0～1）：跨過接縫的三角形把頂點複製一份。回傳新的網格和 u"""
    f = m.f.copy()
    tri = u[f]
    bad = tri.max(1) - tri.min(1) > 0.5
    extra, made, uu = [], {}, list(u)
    for i in np.flatnonzero(bad):
        for k in range(3):
            v = f[i, k]
            if u[v] < 0.5:
                if v not in made:
                    made[v] = len(m.p) + len(extra)
                    extra.append(v)
                    uu.append(u[v] + 1)
                f[i, k] = made[v]
    if not extra:
        return m, np.array(uu)
    e = np.array(extra)
    out = Mesh(np.concatenate([m.p, m.p[e]]), f, np.concatenate([m.uv, m.uv[e]]), np.concatenate([m.w, m.w[e]]), None if m.n is None else np.concatenate([m.n, m.n[e]]), np.concatenate([m.look, m.look[e]]))
    return out, np.array(uu)


def occlusion(targets, blockers, rays=40, far=0.22, strength=1.0, floor=0.25):
    """凹進去的地方比較暗：從每個頂點往外打線，看多少被擋住。寫進 `look` 的第一欄"""
    b = join(*[Mesh(m.p, m.f) for m in blockers])
    tree = BVHTree.FromPolygons([Vector(p) for p in b.p], [tuple(map(int, f)) for f in b.f])
    r = np.random.default_rng(3)
    i = np.arange(rays) + 0.5
    z = np.sqrt(1 - i / rays)
    a = i * math.pi * (3 - math.sqrt(5)) + r.random()
    dirs = np.stack([np.cos(a) * np.sqrt(1 - z * z), np.sin(a) * np.sqrt(1 - z * z), z], 1)
    for m in targets:
        if m.n is None:
            m.normals()
        _, first, inv = np.unique(np.round(np.concatenate([m.p, m.n * 0.02], 1) * 5000).astype(np.int64), axis=0, return_index=True, return_inverse=True)
        out = np.zeros(len(first))
        for k, v in enumerate(first):
            n = m.n[v]
            t = unit(np.cross(n, [0.31, 0.87, 0.38]))
            s = np.cross(n, t)
            o = Vector(m.p[v] + n * 0.003)
            hit = 0.0
            for d in dirs @ np.stack([t, s, n]):
                q = tree.ray_cast(o, Vector(d), far)
                if q[0] is not None:
                    hit += 1 - q[3] / far
            out[k] = hit / rays
        m.look[:, 0] = np.clip(1 - out[inv.ravel()] * 1.35 * strength, floor, 1)
