"""把照片材質變成手繪感的可拼接貼圖：筆觸濾鏡（Kuwahara）、重新上色、從高低差畫出縫隙的陰影和磨亮的邊。

每一種材質（`LAYERS`）輸出兩張：
  <名字>-c.webp  顏色
  <名字>-n.webp  法線 x、y 放在紅、綠，粗糙度放在藍
手機用的一半大小檔名後面多一個 -s。全部的計算都是繞一圈的（FFT 摺積），所以貼起來沒有接縫。

  python paint.py [名字…]
"""
import concurrent.futures as cf
import pathlib
import sys

import numpy as np
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
CACHE = HERE.parents[1] / 'node_modules' / '.cache' / 'golf'
RAW = CACHE / 'raw'
OUT = HERE.parents[1] / 'src' / 'games' / 'minigolf' / 'skin'
SIZE = 1024


# ── 顏色 ──
def linear(c):
    c = np.asarray(c, float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


_M1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
                [0.0883024619, 0.2817188376, 0.6299787005]])
_M2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099],
                [0.0259040371, 0.7827717662, -0.8086757660]])


def lab(rgb):
    """sRGB → OKLab"""
    return np.cbrt(np.maximum(linear(rgb) @ _M1.T, 0)) @ _M2.T


def unlab(c):
    return srgb(np.maximum(c @ np.linalg.inv(_M2).T, 0) ** 3 @ np.linalg.inv(_M1).T)


def hexa(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])


def ramp(t, *stops):
    """照 0～1 的深淺換成顏色：((位置, 顏色)…)，在 OKLab 裡內插"""
    xs = [s[0] for s in stops]
    cs = np.array([lab(hexa(s[1])) for s in stops])
    return np.stack([np.interp(t, xs, cs[:, i]) for i in range(3)], -1)


# ── 繞一圈的濾鏡 ──
def blur(a, sigma):
    """高斯模糊，邊緣繞回另一頭"""
    if a.ndim == 3:
        return np.stack([blur(a[..., i], sigma) for i in range(a.shape[2])], -1)
    h, w = a.shape
    fy, fx = np.fft.fftfreq(h)[:, None], np.fft.rfftfreq(w)[None]
    return np.fft.irfft2(np.fft.rfft2(a) * np.exp(-2 * (np.pi * sigma) ** 2 * (fx * fx + fy * fy)), s=(h, w))


def kuwahara(rgb, r, sharp=8, sectors=8):
    """筆觸濾鏡：每個像素看周圍八個扇形，取顏色最一致的那幾塊的平均。邊界會變利、細節變成一筆一筆"""
    h, w, _ = rgb.shape
    y, x = np.meshgrid(np.fft.fftfreq(h) * h, np.fft.fftfreq(w) * w, indexing='ij')
    fall = np.exp(-(x * x + y * y) / (2 * (r * 0.5) ** 2))
    angle = np.arctan2(y, x)
    data = np.concatenate([rgb, (rgb * rgb).sum(-1, keepdims=True)], -1)
    spectra = [np.fft.rfft2(data[..., i]) for i in range(4)]
    top, total = 0, 0
    for k in range(sectors):
        off = np.abs((angle - 2 * np.pi * k / sectors + np.pi) % (2 * np.pi) - np.pi)
        ker = fall * np.clip(1.5 - off / (np.pi / sectors), 0, 1)
        ker[0, 0] = fall[0, 0]
        f = np.fft.rfft2(ker / ker.sum())
        m = np.stack([np.fft.irfft2(s * f, s=(h, w)) for s in spectra], -1)
        std = np.sqrt(np.maximum(m[..., 3] - (m[..., :3] ** 2).sum(-1), 0))
        weight = 1 / (1 + (std * 60) ** sharp)
        top = top + m[..., :3] * weight[..., None]
        total = total + weight
    return top / total[..., None]


def noise(size, cells, seed, octaves=4, fall=0.55):
    """可以拼接的雜訊，0～1"""
    rng = np.random.default_rng(seed)
    fy, fx = np.fft.fftfreq(size)[:, None] * size, np.fft.rfftfreq(size)[None] * size
    f = np.hypot(fx, fy)
    out = np.zeros((size, size))
    amp = 1.0
    for o in range(octaves):
        c = cells * 2**o
        band = np.exp(-((f - c) / (c * 0.45 + 0.3)) ** 2)
        spec = band * np.exp(2j * np.pi * rng.random(f.shape))
        spec[0, 0] = 0
        n = np.fft.irfft2(spec, s=(size, size))
        out += amp * n / n.std()
        amp *= fall
    return level(out)


def level(a, lo=1.0, hi=99.0):
    """拉開成 0～1（去掉最極端的幾個百分點）"""
    a0, a1 = np.percentile(a, [lo, hi])
    return np.clip((a - a0) / max(a1 - a0, 1e-9), 0, 1)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def normal(height, strength):
    """高低圖 → 法線（x 往右、y 往上）；`strength` 是每一格的高差倍數"""
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = np.stack([-gx, gy, np.ones_like(gx)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def add_normals(a, b):
    """兩張法線疊在一起"""
    n = np.stack([a[..., 0] + b[..., 0], a[..., 1] + b[..., 1], a[..., 2] * b[..., 2]], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


# ── 讀照片 ──
def raw(name, kind, size=SIZE):
    im = Image.open(RAW / f'{name}-{kind}.jpg').convert('RGB')
    if im.size != (size, size):
        im = im.resize((size, size), Image.LANCZOS)
    a = np.asarray(im, float) / 255
    return a if kind in ('color', 'normal') else a[..., 0]


class Layer:
    """一種材質：顏色（OKLab）、高低、法線、粗糙度"""

    def __init__(self, color, height, rough, strength=6.0, extra=None):
        self.color, self.height, self.rough = color, height, rough
        self.normal = normal(height, strength)
        if extra is not None:
            self.normal = add_normals(self.normal, extra)

    def edges(self, dark=0.10, light=0.06, wide=6.0):
        """縫隙畫深、凸出來的邊畫亮"""
        curve = self.height - blur(self.height, wide)
        curve = curve / (np.abs(curve).max() + 1e-9)
        self.color[..., 0] += np.where(curve < 0, curve * dark, curve * light) * 2.2
        return self

    def tint(self, amount, seed, cells=2, a=0.002, b=0.006):
        """大塊的冷暖變化，才不會一整片同一個顏色"""
        n = noise(self.height.shape[0], cells, seed) * 2 - 1
        m = noise(self.height.shape[0], cells, seed + 1) * 2 - 1
        self.color[..., 0] += n * amount
        self.color[..., 1] += m * a
        self.color[..., 2] += n * b
        return self

    def save(self, name):
        OUT.mkdir(parents=True, exist_ok=True)
        c = unlab(self.color)
        n = np.stack([self.normal[..., 0] * 0.5 + 0.5, self.normal[..., 1] * 0.5 + 0.5, np.clip(self.rough, 0, 1)], -1)
        for tag, a, q in (('c', c, 86), ('n', n, 88)):
            im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
            im.save(OUT / f'{name}-{tag}.webp', quality=q, method=6)
            im.resize((SIZE // 2, SIZE // 2), Image.BOX).save(OUT / f'{name}-{tag}-s.webp', quality=q, method=6)


def paint(name, r, *stops, keep=0.2, lines=0.35, flat=60):
    """照片 → 筆觸 → 照深淺重新上色。`keep`：留幾成原本的色相；`lines`：留幾成細紋；`flat`：抹平大片的明暗"""
    c = raw(name, 'color')
    p = kuwahara(c, r)
    p = p + (c - blur(c, 1.2)) * lines
    q = lab(np.clip(p, 0, 1))
    t = q[..., 0]
    t = t - blur(t, flat) + t.mean() if flat else t
    t = level(t)
    out = ramp(t, *stops)
    out[..., 1:] = out[..., 1:] * (1 - keep) + q[..., 1:] * keep
    return out, t


# ── 每一種材質 ──
def wood():
    """木頭：紋路沿著水平方向"""
    col, t = paint('teak_veneer', 7, (0, '#5b3018'), (0.35, '#94542a'), (0.7, '#c07d42'), (1, '#e3b277'), keep=0.1, lines=0.5)
    # 寬的筆觸：順著木紋拉長的雜訊
    n = noise(SIZE, 5, 3, 5)
    long = np.stack([np.interp(np.arange(SIZE) / 9, np.arange(SIZE), np.roll(row, i * 3)) for i, row in enumerate(noise(SIZE, 34, 4, 3))])
    long = level(blur(long + long[:, ::-1], 0.8))
    col[..., 0] += (long - 0.5) * 0.075 + (n - 0.5) * 0.035
    h = blur(t, 1.4) * 0.7 + long * 0.45
    return Layer(col, h, 0.62 + 0.2 * (1 - t), 3.2).edges(0.10, 0.06, 5)


def stone():
    """石塊的表面：一塊一塊鑿過的感覺"""
    col, t = paint('rock_boulder_dry', 7, (0, '#6b6f7a'), (0.35, '#858892'), (0.75, '#95979d'), (1, '#acacab'), keep=0.05, lines=0.55, flat=22)
    h = blur(raw('rock_boulder_dry', 'height'), 2)
    h = level(kuwahara(np.repeat(h[..., None], 3, -1), 13)[..., 0])
    return Layer(col, h, 0.78 + 0.12 * (1 - t), 9).edges(0.16, 0.11, 6).tint(0.014, 11, 3)


def cliff():
    col, t = paint('rock_face_03', 10, (0, '#3f434f'), (0.45, '#6d7079'), (0.8, '#97969a'), (1, '#c2beb8'), keep=0.1, lines=0.3)
    h = level(kuwahara(np.repeat(raw('rock_face_03', 'height')[..., None], 3, -1), 9)[..., 0])
    return Layer(col, h, 0.85 + 0.1 * (1 - t), 14).edges(0.16, 0.1, 9).tint(0.03, 21)


def cobble():
    col, t = paint('cobblestone_floor_08', 6, (0, '#4b4a50'), (0.35, '#7d7b7e'), (0.7, '#a5a19d'), (1, '#cbc4b8'), keep=0.55, lines=0.3, flat=0)
    h = level(blur(raw('cobblestone_floor_08', 'height'), 1.4))
    return Layer(col, h, 0.75 + 0.15 * (1 - h), 10).edges(0.2, 0.06, 7)


def snow():
    """雪：幾乎全白，陰影偏藍，有壓過和吹過的起伏"""
    n = noise(SIZE, 3, 31, 6, 0.5)
    fine = noise(SIZE, 60, 32, 3)
    h = level(blur(raw('snow_02', 'height'), 2.2) * 1.1 + n * 0.5)
    t = np.clip(h * 0.75 + n * 0.2 + fine * 0.08, 0, 1)
    col = ramp(t, (0, '#c3d2e6'), (0.4, '#e2eaf3'), (0.75, '#f3f6f9'), (1, '#fdfdfb'))
    return Layer(col, h + fine * 0.035, 0.62 + 0.25 * (1 - fine), 5)


def bark():
    col, t = paint('pine_bark', 6, (0, '#2c211d'), (0.4, '#56423a'), (0.75, '#85695a'), (1, '#b39a86'), keep=0.3, lines=0.4)
    h = level(blur(raw('pine_bark', 'height'), 1.5))
    return Layer(col, h, 0.9 * np.ones_like(h), 12).edges(0.16, 0.08, 6)


def plaster():
    """灰泥牆：抹刀的痕跡"""
    n = noise(SIZE, 4, 41, 5, 0.6)
    strokes = level(kuwahara(np.repeat(noise(SIZE, 26, 42, 4)[..., None], 3, -1), 15)[..., 0])
    t = np.clip(strokes * 0.6 + n * 0.45, 0, 1)
    col = ramp(t, (0, '#c9b594'), (0.5, '#e2d2b4'), (1, '#f1e6d0'))
    return Layer(col, strokes * 0.7 + n * 0.3, 0.88 * np.ones_like(n), 4).edges(0.05, 0.03, 8).tint(0.015, 43)


def clay():
    """陶瓦、磚的表面：灰階的明暗，顏色由頂點給"""
    n = noise(SIZE, 5, 51, 6, 0.62)
    s = level(kuwahara(np.repeat(noise(SIZE, 18, 52, 5)[..., None], 3, -1), 12)[..., 0])
    t = np.clip(s * 0.55 + n * 0.5, 0, 1)
    col = ramp(t, (0, '#a9a4a0'), (0.5, '#d2ccc6'), (1, '#f4efe8'))
    pits = noise(SIZE, 90, 53, 2) > 0.93
    col[..., 0] -= blur(pits.astype(float), 1.0) * 0.12
    return Layer(col, s * 0.6 + n * 0.4 - blur(pits.astype(float), 1.0) * 0.4, 0.8 * np.ones_like(n), 4)


def metal():
    """敲打過的鐵：凹凸的錘痕、磨亮的地方、一點鏽"""
    hammer = level(kuwahara(np.repeat(noise(SIZE, 16, 61, 3)[..., None], 3, -1), 14)[..., 0])
    wear = noise(SIZE, 4, 62, 6, 0.6)
    t = np.clip(hammer * 0.45 + wear * 0.55, 0, 1)
    col = ramp(t, (0, '#1b1c21'), (0.45, '#373a42'), (0.8, '#5f626a'), (1, '#8e8e8d'))
    rust = smooth(0.62, 0.85, noise(SIZE, 5, 63, 6, 0.65))[..., None] * 0.6
    col = col * (1 - rust) + ramp(noise(SIZE, 30, 64, 3), (0, '#4a2a1b'), (1, '#8a5130')) * rust
    return Layer(col, hammer, 0.34 + 0.25 * (1 - wear) + 0.35 * rust[..., 0], 3.0).edges(0.05, 0.08, 6)


def cells(size, count, seed, jitter=0.9):
    """可拼接的沃羅諾伊格子：到最近的點、到最近的邊界、第幾格"""
    from scipy.spatial import cKDTree
    rng = np.random.default_rng(seed)
    n = int(np.sqrt(count))
    g = (np.stack(np.meshgrid(np.arange(n), np.arange(n)), -1).reshape(-1, 2) + 0.5 + (rng.random((n * n, 2)) - 0.5) * jitter) / n
    pts = np.concatenate([g + [i, j] for i in (-1, 0, 1) for j in (-1, 0, 1)])
    y, x = np.mgrid[0:size, 0:size] / size
    warp = [(noise(size, 5, seed + 7 + k, 4) - 0.5) * 0.05 for k in range(2)]
    d, i = cKDTree(pts).query(np.stack([x + warp[0], y + warp[1]], -1), k=2)
    return d[..., 0], d[..., 1] - d[..., 0], i[..., 0] % len(g)


def ice():
    """冰面：深處的裂縫、凍住的氣泡、刮痕和薄薄的霜"""
    n = noise(SIZE, 2, 71, 6, 0.5)
    _, e1, k = cells(SIZE, 9, 72)
    _, e2, _ = cells(SIZE, 64, 73)
    # 裂縫只在某些地方看得清楚，寬窄不一
    show = smooth(0.35, 0.75, noise(SIZE, 3, 74, 3))
    thin = 0.0016 + 0.0035 * noise(SIZE, 6, 77, 2)
    crack = np.exp(-(e1 / thin) ** 2) * show
    haze = np.exp(-(e1 / 0.03) ** 2) * show
    crack2 = np.exp(-(e2 / 0.0022) ** 2) * smooth(0.6, 0.85, noise(SIZE, 4, 78, 3))
    scratch = np.zeros((SIZE, SIZE))
    rng = np.random.default_rng(75)
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
    for _ in range(26):
        # 冰刀和石頭刮過的長弧線（圓周的一小段，繞回去接得起來）
        cx, cy, r = rng.random(), rng.random(), rng.uniform(0.18, 0.46)
        dx, dy = (x - cx + 0.5) % 1 - 0.5, (y - cy + 0.5) % 1 - 0.5
        ang = (np.arctan2(dy, dx) - rng.uniform(0, 2 * np.pi)) % (2 * np.pi)
        long = rng.uniform(0.5, 1.6)
        scratch += np.exp(-((np.hypot(dx, dy) - r) / 0.0011) ** 2) * smooth(0, 0.2, ang) * smooth(long, long * 0.6, ang) * rng.uniform(0.3, 1)
    bubbles = blur((rng.random((SIZE, SIZE)) > 0.9994).astype(float), 1.6)
    bubbles = bubbles / bubbles.max() * smooth(0.5, 0.8, noise(SIZE, 5, 79, 2))
    tone = np.random.default_rng(76).random(9)[k]
    t = np.clip(0.08 + n * 0.62 + blur(tone, 22) * 0.2 + haze * 0.10 + crack * 0.3 + crack2 * 0.2 + scratch * 0.16 + bubbles * 0.35, 0, 1)
    col = ramp(t, (0, '#2f6c80'), (0.35, '#5f9fae'), (0.68, '#9bcbd0'), (1, '#eaf6f5'))
    ripple = noise(SIZE, 5, 80, 4, 0.5)
    return Layer(col, ripple * 0.9 - crack * 0.12 - scratch * 0.05, 0.06 + 0.22 * smooth(0.5, 0.95, n) + crack * 0.25 + scratch * 0.2, 2.0)


def turf():
    """球道的短草：Blender 算好的草皮（`turf.py`），沒有的話先用雜訊代替"""
    src = CACHE / 'turf.npz'
    if not src.exists():
        n = noise(SIZE, 120, 81, 3)
        col = ramp(n, (0, '#7c9a86'), (0.5, '#b9cfc0'), (1, '#e9f2ec'))
        return Layer(col, n, 0.9 * np.ones_like(n), 3)
    d = np.load(src)
    t = level(d['shade'])
    # 顏色接近中性，實際的顏色由球道的頂點色決定
    col = ramp(t, (0, '#8f9a90'), (0.45, '#ccd6cc'), (1, '#f7fbf3'))
    return Layer(col, d['height'], 0.85 * np.ones_like(t), 4)


def sand():
    """沙灘：風吹出來的波紋、細細的顆粒"""
    n = noise(SIZE, 3, 121, 5, 0.5)
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
    wave = 0.5 + 0.5 * np.sin(2 * np.pi * (y * 9 + 0.55 * noise(SIZE, 3, 122, 3) + 0.25 * noise(SIZE, 7, 123, 2)))
    wave = 1 - np.abs(wave * 2 - 1) ** 1.4
    show = smooth(0.35, 0.7, noise(SIZE, 2, 124, 3))
    grain = noise(SIZE, 170, 125, 2)
    t = np.clip(0.30 + wave * 0.28 * show + n * 0.35 + (grain - 0.5) * 0.22, 0, 1)
    col = ramp(t, (0, '#c09a63'), (0.45, '#dcbd84'), (0.8, '#eed7a6'), (1, '#f8ebc8'))
    return Layer(col, wave * 0.55 * show + n * 0.5 + grain * 0.05, 0.92 * np.ones_like(n), 4).edges(0.05, 0.03, 8)


def grass():
    """野地的草：一撮一撮、往四面八方倒的短草。顏色接近中性，實際的綠由地圖決定"""
    rng = np.random.default_rng(131)
    acc, top = np.zeros((SIZE, SIZE)), np.zeros((SIZE, SIZE))
    lean = noise(SIZE, 5, 132, 3) * 4 * np.pi
    clump = noise(SIZE, 9, 133, 4)
    y, x = np.mgrid[-32:32, -32:32]
    for i in range(15000):
        ox, oy = rng.integers(0, SIZE, 2)
        ang = lean[oy, ox] + rng.normal(0, 0.55)
        l, w = rng.uniform(20, 46), rng.uniform(1.2, 2.6)
        u, v = x * np.cos(ang) + y * np.sin(ang), -x * np.sin(ang) + y * np.cos(ang)
        s = u / l + 0.5
        m = np.clip(1.4 - np.abs(v + 2.5 * s * s) / (w * np.sqrt(np.clip(1 - s, 0, 1)) + 1e-3), 0, 1) * (s > 0) * (s < 1)
        iy, ix = (oy + y) % SIZE, (ox + x) % SIZE
        shade = 0.25 + 0.55 * np.clip(s, 0, 1) + rng.uniform(-0.18, 0.18)
        acc[iy, ix] = acc[iy, ix] * (1 - m) + shade * m
        top[iy, ix] = top[iy, ix] * (1 - m) + m * (0.35 + 0.65 * np.clip(s, 0, 1)) * (0.6 + 0.4 * i / 15000)
    t = np.clip(acc * 0.8 + clump * 0.28 - 0.04, 0, 1)
    col = ramp(t, (0, '#4d5a3f'), (0.35, '#8d9a74'), (0.7, '#c3cb9f'), (1, '#eef0cc'))
    return Layer(col, blur(top, 0.9) * 0.8 + clump * 0.35, 0.9 * np.ones_like(t), 6).edges(0.14, 0.05, 5).tint(0.02, 134, 3, 0.004, 0.01)


def brick():
    """紅磚：一皮一皮錯開，灰縫凹進去"""
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
    wx, wy = noise(SIZE, 14, 151, 3) - 0.5, noise(SIZE, 14, 152, 3) - 0.5
    v = (y + wy * 0.006) * 20
    row = np.floor(v).astype(int) % 20
    u = (x + wx * 0.006) * 7 + 0.5 * (row % 2)
    col = np.floor(u).astype(int) % 7
    fu, fv = u - np.floor(u), v - np.floor(v)
    d = np.minimum(np.minimum(fu, 1 - fu) * 228, np.minimum(fv, 1 - fv) * 80)      # 離磚邊幾公釐
    face = smooth(3.0, 9.0, d + (noise(SIZE, 70, 153, 2) - 0.5) * 5)
    rng = np.random.default_rng(154)
    own = rng.random((20, 7))[row, col]
    burnt = (rng.random((20, 7)) < 0.10)[row, col]
    rough = noise(SIZE, 34, 155, 4)
    t = np.clip(own * 0.62 + rough * 0.45 - 0.05 - burnt * 0.45, 0, 1)
    c = ramp(t, (0, '#56302a'), (0.3, '#87402f'), (0.65, '#ad5a41'), (1, '#cf8463'))
    lime = ramp(np.clip(noise(SIZE, 50, 156, 3), 0, 1), (0, '#83786c'), (1, '#b9ad9c'))
    c = c * face[..., None] + lime * (1 - face[..., None])
    h = face * 0.8 + rough * 0.22 * face + (own - 0.5) * 0.12 * face
    return Layer(c, h, 0.86 * np.ones_like(h), 5).edges(0.10, 0.05, 4).tint(0.02, 157, 3)


def gloss():
    """瓷器、搪瓷、塑膠、烤漆：很平、很亮，只有一點點厚薄不均"""
    n = noise(SIZE, 3, 141, 4, 0.5)
    m = noise(SIZE, 14, 142, 3, 0.5)
    t = np.clip(0.55 + (n - 0.5) * 0.5 + (m - 0.5) * 0.12, 0, 1)
    col = ramp(t, (0, '#e2ded8'), (0.5, '#efece7'), (1, '#fbf9f6'))
    return Layer(col, n * 0.3 + m * 0.08, 0.20 + 0.10 * m, 1.2)


def painted():
    """上過漆的木頭：隱約看得到木紋和幾條細細的刮痕"""
    t = level(paint('teak_veneer', 7, (0, '#000000'), (1, '#ffffff'), lines=0.5)[1])
    grain = level(blur(t, 1.2))
    n = noise(SIZE, 4, 161, 4)
    v = np.clip(0.62 + (grain - 0.5) * 0.36 + (n - 0.5) * 0.34, 0, 1)
    col = ramp(v, (0, '#d8d2c7'), (0.5, '#ece8df'), (1, '#fbf9f4'))
    chip = np.zeros((SIZE, SIZE))
    y, x = np.mgrid[0:SIZE, 0:SIZE]
    rng = np.random.default_rng(164)
    for _ in range(26):
        a, long = rng.normal(0, 0.5), rng.uniform(40, 170)
        dx = (x - rng.uniform(0, SIZE) + SIZE / 2) % SIZE - SIZE / 2
        dy = (y - rng.uniform(0, SIZE) + SIZE / 2) % SIZE - SIZE / 2
        u, w = dx * np.cos(a) + dy * np.sin(a), dy * np.cos(a) - dx * np.sin(a) + 0.0012 * (dx * dx) * rng.normal()
        chip = np.maximum(chip, rng.uniform(0.15, 0.42) * np.exp(-(w / 1.5) ** 2) * smooth(long / 2, long / 2 - 14, np.abs(u)))
    col = col * (1 - chip[..., None]) + ramp(grain, (0, '#a98a68'), (1, '#d8bf9c')) * chip[..., None]
    return Layer(col, grain * 0.42 + n * 0.12 - chip * 0.5, np.clip(0.44 + 0.16 * (1 - grain) + 0.3 * chip, 0, 1), 2.2)


def rings():
    """圓木鋸開的那一面：年輪、裂縫，外圈是樹皮"""
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE - 0.5
    r = np.hypot(x, y) * 2
    a = np.arctan2(y, x)
    wob = sum(np.sin(a * k + p) * amp for k, p, amp in ((2, 0.4, 0.03), (3, 2.1, 0.02), (5, 4.0, 0.012), (9, 1.0, 0.006)))
    q = r * (1 + wob) + (noise(SIZE, 5, 91, 3) - 0.5) * 0.03
    band = 0.5 + 0.5 * np.sin(q * 62 + 3 * np.sin(q * 7))
    band = np.where(band > 0.5, 1 - (1 - band) * 0.8, band)
    grain = noise(SIZE, 40, 92, 3)
    t = np.clip(0.30 + 0.45 * band + 0.18 * grain - 0.25 * smooth(0.0, 0.35, 0.35 - q), 0, 1)
    crack = sum(np.exp(-(((a - c + np.pi) % (2 * np.pi) - np.pi) * q / 0.012) ** 2) * smooth(lo, lo + 0.1, q) for c, lo in ((0.7, 0.05), (2.9, 0.3), (-1.9, 0.2)))
    t = np.clip(t - crack * 0.8, 0, 1)
    col = ramp(t, (0, '#5a351c'), (0.4, '#a96d38'), (0.75, '#d39d5e'), (1, '#efcb93'))
    rim = smooth(0.86, 0.92, q)[..., None]
    col = col * (1 - rim) + ramp(noise(SIZE, 24, 93, 4), (0, '#2c211d'), (1, '#6d5243')) * rim
    return Layer(col, band * 0.3 + grain * 0.2 - crack * 0.8, 0.75 * np.ones_like(r), 2.5)


def leaf():
    """針葉、草葉：一筆一筆往外（水平方向）刷的短線"""
    rng = np.random.default_rng(101)
    acc, top = np.zeros((SIZE, SIZE)), np.zeros((SIZE, SIZE))
    y, x = np.mgrid[0:48, 0:120]
    for i in range(5200):
        l, w = rng.uniform(34, 84), rng.uniform(1.6, 3.6)
        ang = rng.normal(0, 0.42)
        cx, cy = x - 60, y - 24
        u, v = cx * np.cos(ang) + cy * np.sin(ang), -cx * np.sin(ang) + cy * np.cos(ang)
        k = np.clip(1 - (u / (l / 2)) ** 2, 0, 1)
        m = np.clip(1.3 - np.abs(v) / (w * np.sqrt(k) + 1e-3), 0, 1) * (k > 0)
        ox, oy = rng.integers(0, SIZE, 2)
        iy, ix = (oy + y) % SIZE, (ox + x) % SIZE
        shade = rng.random()
        acc[iy, ix] = acc[iy, ix] * (1 - m) + shade * m
        top[iy, ix] = np.maximum(top[iy, ix] * (1 - m * 0.6), m * (0.5 + 0.5 * i / 5200))
    t = np.clip(acc * 0.75 + noise(SIZE, 4, 102, 4) * 0.3, 0, 1)
    col = ramp(t, (0, '#8c8f86'), (0.5, '#cfd2c6'), (1, '#fbfdf2'))
    return Layer(col, blur(top, 0.8), 0.8 * np.ones_like(t), 4).edges(0.12, 0.05, 4)


def cloth():
    """粗布、繩子：斜紋"""
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
    w = 0.5 + 0.5 * np.sin(2 * np.pi * (x * 48 + y * 48)) * np.sin(2 * np.pi * (x * 48 - y * 48))
    n = noise(SIZE, 4, 111, 5)
    t = np.clip(w * 0.4 + n * 0.6, 0, 1)
    return Layer(ramp(t, (0, '#a7a19a'), (1, '#f6f2ea')), w, 0.95 * np.ones_like(w), 2)


LAYERS = {f.__name__: f for f in (wood, stone, cliff, cobble, snow, bark, plaster, clay, metal, ice, turf, rings, leaf, cloth, sand, grass, gloss, brick, painted)}


def make(name):
    LAYERS[name]().save(name)
    return name


def sheet(names, out, tile=2, S=460):
    """把每一種貼圖貼 2×2 再打一道斜光，看拼接和凹凸"""
    cols = 4
    rows = -(-len(names) // cols)
    page = Image.new('RGB', (cols * S, rows * S))
    light = np.array([-0.5, 0.55, 0.67])
    light = light / np.linalg.norm(light)
    for i, name in enumerate(names):
        c = np.asarray(Image.open(OUT / f'{name}-c-s.webp').convert('RGB'), float) / 255
        n = np.asarray(Image.open(OUT / f'{name}-n-s.webp').convert('RGB'), float) / 255
        xy = n[..., :2] * 2 - 1
        z = np.sqrt(np.maximum(1 - (xy**2).sum(-1), 0.01))
        lit = np.maximum(xy[..., 0] * light[0] + xy[..., 1] * light[1] + z * light[2], 0) * 1.1 + 0.25
        a = srgb(linear(c) * lit[..., None])
        im = Image.fromarray((np.tile(a, (tile, tile, 1)) * 255).astype(np.uint8)).resize((S, S), Image.LANCZOS)
        page.paste(im, (i % cols * S, i // cols * S))
    page.save(out, quality=90)


if __name__ == '__main__':
    args = sys.argv[1:]
    look = None
    if args[:1] == ['--sheet']:
        look, args = args[1], args[2:]
    names = args or list(LAYERS)
    with cf.ProcessPoolExecutor(6) as pool:
        for n in pool.map(make, names):
            print(n, flush=True)
    if look:
        sheet(names, look)
