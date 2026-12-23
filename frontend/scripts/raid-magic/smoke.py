"""爆炸、煙團的逐格貼圖：自己算一次真的氣體（燃燒 → 膨脹 → 捲成一坨一坨 → 冷掉變煙），再把每一格畫下來。

四個通道各存一種東西，遊戲裡才能換成任何元素的顏色（`src/games/raid/vfx.ts` 的 `boom`、`puff`）：
紅＝火有多燙、綠＝從上面照下來的光、藍＝從下面照上來的光、透明度＝有多濃。

格子是週期性的，壓力用快速傅立葉轉換一次解完（速度剛好沒有多的散度）；鏡頭是平行投影、光從正上方斜一點和正下方來，
所以「光穿過煙還剩多少」就是沿著一條軸累加，不用真的打光線。
"""
import math
import os

import numba
import numpy as np
from numba import njit, prange
from scipy import fft

#: 只用一半的核心，跑的時候電腦還能做別的事
CORES = max(1, (os.cpu_count() or 2) // 2)
numba.set_num_threads(min(CORES, numba.config.NUMBA_NUM_THREADS))
F = np.float32


@njit(parallel=True, fastmath=True, cache=True)
def _advect(q, u, v, w, k, out):
    n, m = q.shape[0], q.shape[2]
    for x in prange(n):
        for y in range(n):
            for z in range(m):
                a = x - u[x, y, z] * k
                b = y - v[x, y, z] * k
                c = z - w[x, y, z] * k
                i, j, l = math.floor(a), math.floor(b), math.floor(c)
                fa, fb, fc = a - i, b - j, c - l
                i0, j0, l0 = i % n, j % n, l % m
                i1, j1, l1 = (i0 + 1) % n, (j0 + 1) % n, (l0 + 1) % m
                out[x, y, z] = (
                    (q[i0, j0, l0] * (1 - fc) + q[i0, j0, l1] * fc) * (1 - fa) * (1 - fb)
                    + (q[i1, j0, l0] * (1 - fc) + q[i1, j0, l1] * fc) * fa * (1 - fb)
                    + (q[i0, j1, l0] * (1 - fc) + q[i0, j1, l1] * fc) * (1 - fa) * fb
                    + (q[i1, j1, l0] * (1 - fc) + q[i1, j1, l1] * fc) * fa * fb
                )
    return out


@njit(parallel=True, fastmath=True, cache=True)
def _sharpen(q, ahead, back, u, v, w, k, out):
    """MacCormack：把來回走一趟的誤差補回去一半，再夾在附近八格的範圍裡（邊緣才不會糊掉）"""
    n, m = q.shape[0], q.shape[2]
    for x in prange(n):
        for y in range(n):
            for z in range(m):
                i = math.floor(x - u[x, y, z] * k) % n
                j = math.floor(y - v[x, y, z] * k) % n
                l = math.floor(z - w[x, y, z] * k) % m
                i1, j1, l1 = (i + 1) % n, (j + 1) % n, (l + 1) % m
                lo = min(q[i, j, l], q[i1, j, l], q[i, j1, l], q[i1, j1, l], q[i, j, l1], q[i1, j, l1], q[i, j1, l1], q[i1, j1, l1])
                hi = max(q[i, j, l], q[i1, j, l], q[i, j1, l], q[i1, j1, l], q[i, j, l1], q[i1, j, l1], q[i, j1, l1], q[i1, j1, l1])
                out[x, y, z] = min(hi, max(lo, ahead[x, y, z] + 0.5 * (q[x, y, z] - back[x, y, z])))
    return out


@njit(parallel=True, fastmath=True, cache=True)
def _swirl(u, v, w, amount, dt):
    """漩渦：算出每一格轉得多快，再往漩渦中心推一把（格子太粗會自己糊掉的小漩渦補回來）"""
    n, h = u.shape[0], u.shape[2]
    a, b, c, m = np.empty_like(u), np.empty_like(u), np.empty_like(u), np.empty_like(u)
    for x in prange(n):
        p, q = (x + 1) % n, (x - 1) % n
        for y in range(n):
            r, s = (y + 1) % n, (y - 1) % n
            for z in range(h):
                t, o = (z + 1) % h, (z - 1) % h
                a[x, y, z] = 0.5 * (w[x, r, z] - w[x, s, z] - v[x, y, t] + v[x, y, o])
                b[x, y, z] = 0.5 * (u[x, y, t] - u[x, y, o] - w[p, y, z] + w[q, y, z])
                c[x, y, z] = 0.5 * (v[p, y, z] - v[q, y, z] - u[x, r, z] + u[x, s, z])
                m[x, y, z] = math.sqrt(a[x, y, z] ** 2 + b[x, y, z] ** 2 + c[x, y, z] ** 2)
    for x in prange(n):
        p, q = (x + 1) % n, (x - 1) % n
        for y in range(n):
            r, s = (y + 1) % n, (y - 1) % n
            for z in range(h):
                t, o = (z + 1) % h, (z - 1) % h
                gx, gy, gz = m[p, y, z] - m[q, y, z], m[x, r, z] - m[x, s, z], m[x, y, t] - m[x, y, o]
                k = amount * dt / (math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-4)
                u[x, y, z] += k * (gy * c[x, y, z] - gz * b[x, y, z])
                v[x, y, z] += k * (gz * a[x, y, z] - gx * c[x, y, z])
                w[x, y, z] += k * (gx * b[x, y, z] - gy * a[x, y, z])


def waves(shape):
    """每一格頻率的三個方向（單位：每邊長 1 幾個波 × 2π）；`shape` 的第一邊當作 1"""
    n, _, m = shape
    k = 2 * math.pi * fft.fftfreq(n, 1 / n).astype(F)
    return k[:, None, None], k[None, :, None], (2 * math.pi * fft.rfftfreq(m, 1 / n).astype(F))[None, None, :]


def noise(shape, scale, seed, octaves=3, mirror=False):
    """平滑的亂數場（-1～1 上下）：頻率切一刀的白雜訊，`scale` 是一邊大約幾坨"""
    rnd = np.random.default_rng(seed)
    kx, ky, kz = waves(shape)
    k = np.sqrt(kx**2 + ky**2 + kz**2) / (2 * math.pi)
    white = rnd.standard_normal(shape).astype(F)
    if mirror:
        white[:, :, : shape[2] // 2] = white[:, :, shape[2] // 2 :][:, :, ::-1]
    white = fft.rfftn(white, workers=CORES)
    out = 0
    for i in range(octaves):
        c = scale * 2**i
        out = out + fft.irfftn(white * np.exp(-(((k - c) / (0.45 * c)) ** 2)), s=shape, workers=CORES) / 1.7**i / math.sqrt(c**3)
    return (out / np.abs(out).std() / 1.6).astype(F)


class Gas:
    """底面邊長 1 的盒子，每邊 `n` 格、高 `m` 格；z 往上。`heat` 溫度、`fuel` 還沒燒的、`soot` 煙。

    `floor` 的話正中間那一層是地板：下半邊是上半邊的倒影（浮力也反過來），空氣就穿不過去
    """

    def __init__(self, n, m=None, floor=False):
        self.shape = (n, n, m or n)
        self.n = n
        z = lambda: np.zeros(self.shape, F)
        self.u, self.v, self.w = z(), z(), z()
        self.heat, self.fuel, self.soot = z(), z(), z()
        self.tmp = z()
        self.k = waves(self.shape)
        kk = self.k[0] ** 2 + self.k[1] ** 2 + self.k[2] ** 2
        kk[0, 0, 0] = 1
        self.kk = kk
        g = (np.arange(n, dtype=F) + 0.5) / n - 0.5
        h = (np.arange(self.shape[2], dtype=F) + 0.5 - self.shape[2] / 2) / n
        self.at = np.meshgrid(g, g, h, indexing='ij', sparse=True)
        self.up = np.sign(self.at[2]) if floor else F(1)

    def carry(self, names, dt, sharp=True):
        k = dt * self.n
        u, v, w = self.u, self.v, self.w
        done = {}
        for name in names:
            q = getattr(self, name)
            a = _advect(q, u, v, w, k, np.empty_like(q))
            if sharp:
                b = _advect(a, u, v, w, -k, self.tmp)
                a = _sharpen(q, a, b, u, v, w, k, np.empty_like(q))
            done[name] = a
        for name, q in done.items():
            setattr(self, name, q)

    def settle(self, swell=None):
        """讓速度的散度剛好等於 `swell`（燒起來的地方往外脹）"""
        f = [fft.rfftn(q, workers=CORES) for q in (self.u, self.v, self.w)]
        d = 1j * (self.k[0] * f[0] + self.k[1] * f[1] + self.k[2] * f[2])
        if swell is not None:
            d = d - fft.rfftn(swell - swell.mean(), workers=CORES)
        p = -d / self.kk
        for i, name in enumerate('uvw'):
            setattr(self, name, fft.irfftn(f[i] - 1j * self.k[i] * p, s=self.shape, workers=CORES).astype(F))

    def step(self, dt, burn, swell, rise, swirl, cool, thin, drag):
        spent = np.minimum(self.fuel, burn * dt * (self.fuel > 0.002))
        self.fuel -= spent
        self.heat += spent * 3.2
        self.soot += spent * 2.4
        self.w += dt * self.up * (rise * self.heat - 0.12 * self.soot)
        _swirl(self.u, self.v, self.w, F(swirl), F(dt * self.n / 100))
        k = F(math.exp(-drag * dt))
        self.u *= k
        self.v *= k
        self.w *= k
        self.settle(spent / dt * swell if swell else None)
        self.carry(('u', 'v', 'w', 'heat', 'fuel', 'soot'), dt)
        self.heat *= F(math.exp(-cool * 0.4 * dt))
        self.heat -= F(cool * 0.1 * dt)
        np.maximum(self.heat, 0, out=self.heat)
        self.soot *= F(math.exp(-thin * dt))


def picture(gas, thick, blaze, flame=0.5):
    """從 -y 看過去的一格（高度往下數）：火、上面的光、下面的光、濃度"""
    dx = 1 / gas.n
    dense = (gas.soot + gas.heat * flame) * thick
    # 光從上面斜著（往鏡頭這邊偏一點）照下來：一層一層往下走，每一層往後挪一格再累加
    def shade(d, lean):
        out = np.empty_like(d)
        run = np.zeros(d.shape[:2], F)
        for z in range(d.shape[2] - 1, -1, -1):
            out[:, :, z] = run
            run = run + d[:, :, z]
            run = run * (1 - lean) + np.roll(run, 1, axis=1) * lean
        return np.exp(-out * dx * 0.62)

    top = shade(dense, 0.6)
    low = shade(dense[:, :, ::-1], 0.35)[:, :, ::-1]
    through = np.exp(-np.cumsum(dense, axis=1) * dx)
    here = np.concatenate([np.ones_like(through[:, :1]), through[:, :-1]], axis=1)
    part = here - through
    hot = np.clip(gas.heat, 0, None)
    fire = (here * hot**1.15 * blaze * dx).sum(1)
    alpha = 1 - through[:, -1]
    seen = np.maximum(alpha, 1e-3)
    out = np.stack([fire, (part * top).sum(1) / seen, (part * low).sum(1) / seen, alpha], -1)
    return out.transpose(1, 0, 2)[::-1]


def play(g, frames, seconds, how, say=None, view=picture, late=1.35):
    """往前算，照排好的時間畫 `frames` 格（一開始密、後面疏）；`how(t)` 給那一刻的參數"""
    shots = []
    due = [seconds * (i / (frames - 1)) ** late for i in range(frames)]
    t = 0.0
    while len(shots) < frames:
        dt = 0.006 if t < 0.12 else 0.011 if t < 0.5 else 0.018
        g.step(dt, **how(t))
        t += dt
        while len(shots) < frames and t >= due[len(shots)]:
            shots.append(view(g))
            if say:
                say(len(shots), t)
    return shots


def burst(n=128, frames=36, seconds=1.7, seed=5, say=None):
    """半空中的爆炸：一團凹凸不平的燃料一下子燒完，脹成一朵花椰菜，捲、變暗、變成煙慢慢散掉"""
    g = Gas(n)
    x, y, z = g.at
    z = z + 0.05
    r = np.sqrt(x * x + y * y + z * z)
    lumps = noise(g.shape, 6, seed, 3)
    g.fuel[:] = np.clip((0.118 + 0.032 * lumps - r) * 60, 0, 1) * 1.5
    g.heat[:] = np.clip((0.07 - r) * 60, 0, 1)
    # 一開始就有點亂：每一坨往外衝的速度不一樣
    push = np.exp(-((r / 0.17) ** 2)) * (1 + 0.75 * noise(g.shape, 8, seed + 1, 2)) * 2.4
    for name, q in zip('uvw', (x, y, z)):
        getattr(g, name)[:] = push * q / np.maximum(r, 0.01)

    def how(t):
        early = math.exp(-t / 0.16)
        return dict(burn=13, swell=1.72, rise=0.36, swirl=0.34 + 0.5 * early, cool=1.2 + 2.2 * min(1, t / 0.45), thin=0.35 + 1.5 * max(0, t - 0.7), drag=2.4 + 5 * early)

    return play(g, frames, seconds, how, say, lambda g: picture(g, 62, 34))


def cloud(n=112, frames=36, seconds=2.8, seed=3, say=None):
    """貼地的大爆炸：一大團火往上衝，頂端捲成一朵蕈狀雲，腳邊一圈火和塵貼著地往外滾"""
    g = Gas(n, 2 * n, floor=True)
    x, y, z = g.at
    h = np.abs(z)
    r = np.sqrt(x * x + y * y + h * h)
    lumps = noise(g.shape, 7, seed, 3, mirror=True)
    g.fuel[:] = np.clip((0.13 + 0.024 * lumps - r) * 60, 0, 1) * 1.5
    g.heat[:] = np.clip((0.08 - r) * 60, 0, 1)
    push = np.exp(-((r / 0.2) ** 2)) * (1 + 0.5 * noise(g.shape, 8, seed + 1, 2, mirror=True)) * 1.7
    for name, q in zip('uvw', (x, y, z)):
        getattr(g, name)[:] = push * q / np.maximum(r, 0.01)

    def how(t):
        early = math.exp(-t / 0.16)
        # 根部一直有東西在燒，才有一根柄接到雲上；一開始衝得快、後來慢下來，傘蓋才會留在畫面裡慢慢捲
        if t < 1.5:
            hot = np.exp(-((x * x + y * y) / 0.0036 + (h / 0.05) ** 2))
            g.heat[:] = np.maximum(g.heat, hot * 3.4)
            g.soot[:] = np.maximum(g.soot, hot * 1.6)
        rise = 0.1 + 2.4 * math.exp(-t / 0.6)
        return dict(burn=12, swell=1.15, rise=rise, swirl=0.34 + 0.4 * early, cool=0.8 + min(1, t), thin=0.25 + 1.1 * max(0, t - 1.6), drag=1.7 * min(1, t / 0.5) + 5 * early)

    def view(g):
        # 只看地板以上，底下補一段空的湊成正方形
        class Half:
            pass

        half = Half()
        half.n = g.n
        half.soot, half.heat = g.soot[:, :, n:], g.heat[:, :, n:]
        return picture(half, 62, 30)

    return play(g, frames, seconds, how, say, view, 1.25)


def puffs(n=80, seeds=8, at=(0.34, 0.95), say=None):
    """煙團：沒有火的小爆炸，每個種子拿剛脹開和開始散掉的兩個樣子"""
    out = []
    for seed in range(seeds):
        g = Gas(n)
        x, y, z = g.at
        r = np.sqrt(x * x + y * y + z * z)
        lumps = noise(g.shape, 4 + seed % 3, 40 + seed, 3)
        g.fuel[:] = np.clip((0.13 + 0.045 * lumps - r) * 40, 0, 1) * 1.4
        g.heat[:] = np.clip((0.07 - r) * 60, 0, 1) * 0.3
        push = np.exp(-((r / 0.17) ** 2)) * (1 + 0.8 * noise(g.shape, 6, 60 + seed, 2)) * 2.4
        for name, q in zip('uvw', (x, y, z)):
            getattr(g, name)[:] = push * q / np.maximum(r, 0.01)
        t = 0.0
        for due in at:
            while t < due:
                dt = 0.006 if t < 0.12 else 0.014
                early = math.exp(-t / 0.16)
                g.step(dt, burn=13, swell=1.9, rise=0.1, swirl=0.3 + 0.5 * early, cool=6, thin=0.2 + 0.8 * t, drag=2.6 + 5 * early)
                t += dt
            g.heat[:] = 0
            out.append(picture(g, 34, 0))
        if say:
            say(len(out), t)
    return out
