"""六張法陣（火、霜、雷、光、療癒、巨像的星盤），用向量畫好再轉成「離線條多遠」的圖。

每一張都是四圈同心的紋樣，圈和圈的交界（`BANDS`）剛好各有一條圓線，遊戲裡就能讓每一圈各轉各的（`vfx.ts` 的 decal）。
存的是距離不是線條本身：放得再大線都是利的，外面那一層光暈也能從同一張圖算出來。
"""
import math
import random

import cairo
import numpy as np
from PIL import Image
from scipy import ndimage

TAU = math.tau
BANDS = (0.3, 0.665, 0.865)
"""一格 `CELL` 像素，圓的半徑佔半格的 `FILL`；距離存到幾像素為止（128 是線的邊緣）"""
CELL, FILL, REACH = 768, 0.95, 11
BIG = 3


class Pen:
    """單位圓裡的畫筆：半徑 1 是整張法陣的外緣，角度從正上方順時針"""

    def __init__(self, seed):
        n = CELL * BIG
        self.surface = cairo.ImageSurface(cairo.FORMAT_A8, n, n)
        c = self.c = cairo.Context(self.surface)
        c.translate(n / 2, n / 2)
        c.scale(n / 2 * FILL, n / 2 * FILL)
        c.set_line_cap(cairo.LINE_CAP_ROUND)
        c.set_line_join(cairo.LINE_JOIN_MITER)
        self.rnd = random.Random(seed)

    @staticmethod
    def at(r, a):
        return r * math.sin(a), -r * math.cos(a)

    def _go(self, w):
        if w:
            self.c.set_line_width(w)
            self.c.stroke()
        else:
            self.c.fill()

    def ring(self, r, w=0.006):
        self.c.new_sub_path()
        self.c.arc(0, 0, r, 0, TAU)
        self._go(w)

    def disc(self, x, y, r, w=0):
        self.c.new_sub_path()
        self.c.arc(x, y, r, 0, TAU)
        self._go(w)

    def dot(self, r, a, size, w=0):
        self.disc(*self.at(r, a), size, w)

    def dots(self, r, n, size, turn=0, w=0):
        for i in range(n):
            self.dot(r, turn + i / n * TAU, size, w)

    def ticks(self, r0, r1, n, w=0.005, turn=0):
        for i in range(n):
            a = turn + i / n * TAU
            self.c.move_to(*self.at(r0, a))
            self.c.line_to(*self.at(r1, a))
            self._go(w)

    def path(self, pts, w=0.006, close=False):
        self.c.move_to(*pts[0])
        for p in pts[1:]:
            self.c.line_to(*p)
        if close:
            self.c.close_path()
        self._go(w)

    def star(self, r, n, k, w=0.007, turn=0):
        """`n` 個點、每隔 `k` 個連一條的星形"""
        for s in range(math.gcd(n, k)):
            pts = [self.at(r, turn + (s + i * k) / n * TAU) for i in range(n // math.gcd(n, k))]
            self.path(pts, w, True)

    def curve(self, pts, w=0.006, close=False, steps=14):
        """平滑地穿過每一點"""
        n = len(pts)
        get = (lambda i: pts[i % n]) if close else (lambda i: pts[min(max(i, 0), n - 1)])
        out = []
        for i in range(n if close else n - 1):
            p0, p1, p2, p3 = (np.array(get(i + j), float) for j in (-1, 0, 1, 2))
            for s in range(steps):
                t = s / steps
                out.append(tuple(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t**3)))
        if not close:
            out.append(tuple(pts[-1]))
        self.path(out, w, close)

    def around(self, n, draw, r=0, turn=0):
        """在一圈 `n` 個位置各畫一次；那裡的 +y 朝外"""
        for i in range(n):
            self.c.save()
            self.c.rotate(turn + i / n * TAU)
            self.c.translate(0, -r)
            self.c.scale(1, -1)
            draw(i)
            self.c.restore()

    def wipe(self, r):
        """把半徑 `r` 以內擦掉（下一圈才不會疊到）"""
        self.c.save()
        self.c.set_operator(cairo.OPERATOR_CLEAR)
        self.disc(0, 0, r)
        self.c.restore()

    # ── 局部的小東西：原點在底部中間，往 +y 長 ──

    def flame(self, h, w, lean=0.0):
        c = self.c
        c.move_to(-w * 0.42, 0)
        c.curve_to(-w * 0.95, h * 0.3, -w * 0.15 + lean * 0.3, h * 0.55, lean, h)
        c.curve_to(w * 0.28 + lean * 0.5, h * 0.66, w * 0.95, h * 0.34, w * 0.42, 0)
        c.curve_to(w * 0.2, -h * 0.07, -w * 0.2, -h * 0.07, -w * 0.42, 0)
        c.fill()

    def leaf(self, h, w, s=0):
        c = self.c
        c.move_to(0, 0)
        c.curve_to(-w, h * 0.32, -w * 0.62, h * 0.74, 0, h)
        c.curve_to(w * 0.62, h * 0.74, w, h * 0.32, 0, 0)
        self._go(s)

    def spike(self, h, w):
        self.path([(-w / 2, 0), (0, h), (w / 2, 0)], 0, True)

    def gem(self, h, w, s=0, y=0):
        self.path([(0, y - h / 2), (w / 2, y), (0, y + h / 2), (-w / 2, y)], s, True)

    def comma(self, r, w=0):
        """勾玉：圓圓的頭（原點），尾巴繞著中心甩出去"""
        c = self.c
        n = 40
        # 以三個勾玉拼成一個圓的那種：頭在半徑 r 的一半
        head = r * 0.47
        c.save()
        c.translate(0, head)
        c.arc(0, 0, r * 0.31, 0, TAU)
        c.fill()
        c.restore()
        outer = [self.at(r * (0.78 + 0.0 * t), 0) for t in (0,)]
        a = [(r * 0.78 * math.sin(t / n * 1.95), r * 0.78 * math.cos(t / n * 1.95)) for t in range(n + 1)]
        b = [(rr * math.sin(t / n * 1.95), rr * math.cos(t / n * 1.95)) for t in range(n, -1, -1) for rr in [r * (0.3 + 0.48 * (t / n) ** 0.75)]]
        c.move_to(*a[0])
        for p in a[1:] + b:
            c.line_to(*p)
        c.close_path()
        c.fill()

    def tomoe(self, r, turn=0.0):
        for i in range(3):
            self.c.save()
            self.c.rotate(turn + i / 3 * TAU)
            self.comma(r)
            self.c.restore()

    def bolt(self, h, w):
        """一道閃電（實心的鋸齒）"""
        self.path([(-0.1 * w, h), (0.62 * w, h), (0.1 * w, h * 0.6), (0.55 * w, h * 0.6), (-0.5 * w, 0), (-0.12 * w, h * 0.44), (-0.6 * w, h * 0.44)], 0, True)


# ── 文字：每個流派自己的一套筆畫。一個字畫在寬 1、高 1 的格子裡（原點在底部中間） ──
def script(p, kind, size, w):
    c, rnd = p.c, p.rnd
    c.save()
    c.scale(size * 0.62, size)
    k = w / size

    def line(*pts):
        c.save()
        c.move_to(*pts[0])
        for q in pts[1:]:
            c.line_to(*q)
        c.restore()
        c.save()
        c.scale(1 / 0.62, 1)
        c.set_line_width(k)
        c.stroke()
        c.restore()

    def arc(x, y, r, a, b):
        c.new_sub_path()
        c.save()
        c.translate(x, y)
        c.scale(1 / 0.62, 1)
        c.arc(0, 0, r, a, b)
        c.set_line_width(k)
        c.stroke()
        c.restore()

    def bead(x, y, r=0.075):
        c.save()
        c.translate(x, y)
        c.scale(1 / 0.62, 1)
        c.arc(0, 0, r, 0, TAU)
        c.fill()
        c.restore()

    pick = rnd.randrange
    if kind == 'fire':
        # 一根彎的主幹、往上翹的鉤、一兩點火星
        lean = rnd.choice((-1, 1))
        arc(lean * 0.18, 0.5, 0.44, (0.6 if lean > 0 else -0.4) * math.pi, (1.4 if lean > 0 else 0.4) * math.pi)
        for y in rnd.sample((0.2, 0.5, 0.78), 1 + pick(2)):
            line((-lean * 0.36, y), (lean * 0.12, y + 0.08), (lean * 0.42, y + 0.26))
        bead(lean * 0.36, rnd.choice((0.08, 0.9)))
    elif kind == 'ice':
        # 直的主幹，60 度的斜枝
        line((0, 0.02), (0, 0.98))
        for y in rnd.sample((0.22, 0.42, 0.62, 0.8), 2 + pick(2)):
            s = rnd.choice((-1, 1, 0))
            for d in (-1, 1) if s == 0 else (s,):
                line((0, y), (d * 0.42, y + rnd.choice((-0.2, 0.2))))
        if pick(2):
            bead(rnd.choice((-0.4, 0.4)), rnd.choice((0.08, 0.92)), 0.06)
    elif kind == 'light':
        # 天使文字：筆畫的兩頭都有一顆小圓珠
        pts = [(-0.4, 0.08), (0.4, 0.08), (-0.4, 0.92), (0.4, 0.92), (0, 0.5), (-0.4, 0.5), (0.4, 0.5), (0, 0.95), (0, 0.05)]
        a, b, d = rnd.sample(pts, 3)
        line(a, b, d)
        for q in (a, d):
            arc(*q, 0.075, 0, TAU)
        if pick(2):
            arc(0, 0.5, 0.26, rnd.uniform(0, 6), rnd.uniform(2.4, 4) + 3)
    elif kind == 'star':
        # 星座的符號：弧和直線
        k0 = pick(5)
        if k0 == 0:
            arc(0, 0.32, 0.27, 0, TAU)
            arc(0, 0.84, 0.24, math.pi * 1.05, TAU * 0.975)
        elif k0 == 1:
            line((-0.42, 0.1), (0.42, 0.1))
            line((-0.42, 0.9), (0.42, 0.9))
            line((-0.18, 0.1), (-0.18, 0.9))
            line((0.18, 0.1), (0.18, 0.9))
        elif k0 == 2:
            arc(-0.2, 0.72, 0.17, 0, math.pi)
            arc(0.2, 0.72, 0.17, 0, math.pi)
            line((0, 0.72), (0, 0.05))
        elif k0 == 3:
            line((-0.42, 0.62), (-0.2, 0.8), (0, 0.62), (0.2, 0.8), (0.42, 0.62))
            line((-0.42, 0.28), (-0.2, 0.46), (0, 0.28), (0.2, 0.46), (0.42, 0.28))
        else:
            arc(0, 0.5, 0.3, 0, TAU)
            line((0, 0.02), (0, 0.98))
            line((-0.46, 0.5), (0.46, 0.5))
    c.restore()


def write(p, kind, n, r, size, w, between=None):
    """繞一圈寫 `n` 個字，中間隔著 `between` 畫的小東西"""
    p.around(n, lambda i: script(p, kind, size, w), r)
    if between:
        p.around(n, lambda i: between(), r + size / 2, math.pi / n)


def fire():
    p = Pen(11)
    c = p.c
    # 火冠：高高低低、往同一邊歪的火舌
    p.around(30, lambda i: p.flame(0.098 if i % 2 else 0.066, 0.052, 0.022), 0.902)
    p.ring(0.9, 0.012)
    p.ring(0.882, 0.004)
    p.ring(BANDS[2], 0.007)
    write(p, 'fire', 20, 0.712, 0.112, 0.0105, lambda: p.gem(0.06, 0.026))
    p.ring(0.69, 0.004)
    p.ring(BANDS[1], 0.011)
    # 兩顆疊在一起的五角星，十個角各一顆珠子
    p.star(0.615, 5, 2, 0.013)
    p.star(0.615, 5, 2, 0.005, math.pi / 5)
    p.ring(0.615, 0.004)
    p.wipe(BANDS[0])
    for i in range(5):
        x, y = p.at(0.615, i / 5 * TAU)
        c.save()
        c.set_operator(cairo.OPERATOR_CLEAR)
        p.disc(x, y, 0.046)
        c.restore()
    p.dots(0.615, 5, 0.04, 0, 0.007)
    p.around(5, lambda i: p.flame(0.052, 0.034, 0.006), 0.592)
    p.dots(0.615, 5, 0.012, math.pi / 5)
    p.ring(BANDS[0], 0.01)
    # 中心：五瓣往同一邊捲的火
    p.around(5, lambda i: p.flame(0.17, 0.115, 0.075), 0.085)
    p.around(5, lambda i: p.flame(0.07, 0.04, 0.03), 0.17, 0.62)
    p.ring(0.062, 0.009)
    p.disc(0, 0, 0.026)
    return p


def flake(p, r0, r1, w, twigs):
    """雪花的一根枝：主幹加幾對 60 度的側枝，越外面越短"""
    p.path([(0, 0), (0, r1 - r0)], w)
    for t, l in twigs:
        y = (r1 - r0) * t
        for s in (-1, 1):
            p.path([(0, y), (s * l * math.sin(math.pi / 3), y + l * 0.5)], w * 0.78)


def ice():
    p = Pen(23)
    p.around(24, lambda i: p.spike(0.095 if i % 4 == 0 else 0.07 if i % 2 else 0.045, 0.034), 0.905)
    p.ring(0.9, 0.009)
    p.ring(0.882, 0.004)
    p.ring(BANDS[2], 0.007)
    write(p, 'ice', 18, 0.712, 0.114, 0.0095, lambda: p.star_small())
    p.ring(0.69, 0.004)
    p.ring(BANDS[1], 0.01)
    p.star(0.62, 6, 2, 0.011)
    p.star(0.575, 6, 2, 0.0045)
    p.path([p.at(0.62, i / 6 * TAU) for i in range(6)], 0.0045, True)
    p.wipe(BANDS[0])
    # 六角星的凹口裡各長一枝冰
    p.around(6, lambda i: flake(p, BANDS[0], 0.62, 0.0085, [(0.3, 0.1), (0.52, 0.085), (0.73, 0.06)]), BANDS[0], math.pi / 6)
    for i in range(6):
        x, y = p.at(0.62, i / 6 * TAU)
        p.path([(x + 0.032 * math.sin(j / 6 * TAU), y + 0.032 * math.cos(j / 6 * TAU)) for j in range(6)], 0, True)
    p.ring(BANDS[0], 0.009)
    p.around(6, lambda i: flake(p, 0, 0.255, 0.0105, [(0.3, 0.05), (0.52, 0.075), (0.74, 0.05)]))
    p.path([p.at(0.1, i / 6 * TAU) for i in range(6)], 0.006, True)
    p.around(6, lambda i: p.gem(0.05, 0.026), 0.215, math.pi / 6)
    return p


def _star_small(self):
    for i in range(3):
        a = i / 3 * math.pi
        self.path([(-0.024 * math.sin(a), -0.024 * math.cos(a)), (0.024 * math.sin(a), 0.024 * math.cos(a))], 0.0065)


Pen.star_small = _star_small


def storm():
    p = Pen(37)
    # 外圈：回紋（雷紋）
    n = 36
    lo, hi = 0.895, 0.985
    p.ring(hi, 0.009)
    p.ring(0.878, 0.006)
    step = TAU / n

    def key(i):
        h = hi - lo
        w = step * 0.94 * (lo + hi) / 2
        q = [(-0.5, 0.0), (-0.5, 0.8), (0.32, 0.8), (0.32, 0.26), (-0.12, 0.26), (-0.12, 0.52)]
        p.path([(x * w, y * h) for x, y in q], 0.0078)
        p.path([(-0.5 * w, 0), (0.5 * w, 0)], 0.0078)

    p.around(n, key, lo)
    p.ring(BANDS[2], 0.006)
    # 八面小鼓，中間隔著閃電
    p.around(8, lambda i: (p.disc(0, 0, 0.076, 0.009), p.disc(0, 0, 0.06, 0.004), p.tomoe(0.052, 0.4)), 0.765)
    p.around(8, lambda i: (p.bolt(0.13, 0.062),), 0.7, math.pi / 8)
    p.around(16, lambda i: p.disc(0, 0, 0.0085), 0.765, math.pi / 16)
    p.ring(BANDS[1], 0.011)
    p.star(0.632, 8, 3, 0.0095)
    p.ring(0.632, 0.004)
    p.wipe(0.41)
    p.ring(0.41, 0.006)
    p.around(8, lambda i: p.bolt(0.15, 0.06), 0.448, math.pi / 8)
    p.ticks(0.33, 0.395, 24, 0.006)
    p.wipe(BANDS[0])
    p.ring(BANDS[0], 0.011)
    p.ring(0.272, 0.004)
    p.tomoe(0.245)
    return p


def light():
    p = Pen(53)
    # 外圈：長短相間的光芒
    p.around(48, lambda i: p.spike(0.092 if i % 4 == 0 else 0.052 if i % 2 == 0 else 0.03, 0.02), 0.9)
    p.ring(0.896, 0.01)
    p.ring(0.878, 0.004)
    p.ring(BANDS[2], 0.006)
    write(p, 'light', 24, 0.716, 0.1, 0.0085, lambda: p.disc(0, 0, 0.0085))
    p.ring(0.69, 0.004)
    p.ring(BANDS[1], 0.01)
    # 八個圓疊出來的花窗，加一顆八角星
    p.dots(0.31, 8, 0.31, math.pi / 8, 0.0062)
    p.star(0.635, 8, 3, 0.0095)
    p.wipe(BANDS[0])
    p.dots(0.635, 8, 0.02)
    p.around(8, lambda i: p.gem(0.09, 0.034), 0.56, math.pi / 8)
    p.ring(BANDS[0], 0.01)
    p.ring(0.276, 0.004)
    # 中心：四長四短的十字星
    p.around(4, lambda i: p.gem(0.42, 0.075, 0, 0.0), 0.0)
    p.around(4, lambda i: p.path([(-0.022, 0.03), (0, 0.17), (0.022, 0.03)], 0, True), 0, math.pi / 4)
    p.ring(0.13, 0.005)
    p.dots(0.225, 4, 0.011, math.pi / 4)
    return p


def heal():
    p = Pen(71)
    # 桂冠：兩排葉子
    p.around(44, lambda i: (p.c.rotate(-0.75), p.leaf(0.092, 0.024)), 0.905)
    p.ring(0.898, 0.008)
    p.ring(BANDS[2], 0.006)
    # 藤蔓：上下起伏的一條線，凹處各一朵小花、凸處各一片葉子
    n = 16
    p.curve([p.at(0.765 + (0.034 if i % 2 else -0.034), i / (2 * n) * TAU) for i in range(2 * n)], 0.0075, True)
    p.around(n, lambda i: [(p.c.save(), p.c.rotate(j / 5 * TAU), p.leaf(0.034, 0.0135), p.c.restore()) for j in range(5)], 0.79)
    p.around(n, lambda i: (p.c.scale(1, -1), p.c.rotate(0.5), p.leaf(0.062, 0.02)), 0.77, math.pi / n)
    p.ring(BANDS[1], 0.009)
    # 蓮花：兩層花瓣
    p.around(8, lambda i: p.leaf(0.33, 0.135, 0.0105), 0.312)
    p.around(8, lambda i: p.leaf(0.2, 0.07, 0.005), 0.322)
    p.around(8, lambda i: p.leaf(0.24, 0.1, 0.0062), 0.312, math.pi / 8)
    p.around(8, lambda i: p.disc(0, 0, 0.012), 0.6, math.pi / 8)
    p.wipe(BANDS[0])
    p.ring(BANDS[0], 0.009)
    p.around(8, lambda i: p.leaf(0.16, 0.062, 0.0085), 0.095)
    p.around(8, lambda i: p.leaf(0.1, 0.03), 0.105, math.pi / 8)
    p.ring(0.085, 0.008)
    p.dots(0.045, 6, 0.0115)
    p.disc(0, 0, 0.0115)
    return p


def chart():
    """巨像的星盤：刻度、星座、一圈一圈偏心的軌道"""
    p = Pen(97)
    p.ring(0.985, 0.008)
    p.ticks(0.93, 0.975, 120, 0.0035)
    p.ticks(0.905, 0.975, 24, 0.0075)
    p.ring(0.893, 0.006)
    p.ring(BANDS[2], 0.004)
    write(p, 'star', 12, 0.715, 0.096, 0.0095)

    def sign(i):
        # 一小組連起來的星星
        q = [(p.rnd.uniform(-0.055, 0.055), p.rnd.uniform(-0.05, 0.05)) for _ in range(4)]
        q.sort()
        p.path(q, 0.004)
        for s in q:
            p.disc(*s, p.rnd.choice((0.007, 0.01, 0.013)))

    p.around(12, sign, 0.765, math.pi / 12)
    p.ring(BANDS[1], 0.01)
    p.star(0.635, 7, 3, 0.0085)
    for i in range(3):
        x, y = p.at(0.1, i / 3 * TAU)
        p.disc(x, y, 0.5, 0.004)
        p.dot(0.6, i / 3 * TAU, 0.024)
    p.wipe(BANDS[0])
    p.dots(0.635, 7, 0.016)
    p.ring(BANDS[0], 0.01)
    p.ticks(0.262, 0.29, 36, 0.004)
    # 中心：日月相抱
    p.around(12, lambda i: p.spike(0.08 if i % 2 else 0.055, 0.03), 0.17)
    p.ring(0.16, 0.007)
    p.disc(0, 0, 0.125)
    p.c.save()
    p.c.set_operator(cairo.OPERATOR_CLEAR)
    p.disc(0.045, -0.02, 0.098)
    p.c.restore()
    p.disc(0.062, -0.026, 0.02)
    return p


DESIGNS = (fire, ice, storm, light, heal, chart)


def distance(p):
    p.surface.flush()
    n = CELL * BIG
    a = np.frombuffer(p.surface.get_data(), np.uint8).reshape(n, p.surface.get_stride())[:, :n] >= 128
    d = ndimage.distance_transform_edt(a) - ndimage.distance_transform_edt(~a)
    d = d.reshape(CELL, BIG, CELL, BIG).mean((1, 3)) / BIG
    return np.clip(d / REACH * 0.5 + 0.5, 0, 1)


def sheet(cols=3):
    rows = -(-len(DESIGNS) // cols)
    out = np.zeros((rows * CELL, cols * CELL), np.float32)
    for i, draw in enumerate(DESIGNS):
        r, c = divmod(i, cols)
        out[r * CELL : (r + 1) * CELL, c * CELL : (c + 1) * CELL] = distance(draw())
    return Image.fromarray((out * 255 + 0.5).astype(np.uint8))


if __name__ == '__main__':
    import sys

    sheet().save(sys.argv[1])
