"""培根的紋理：從兩張公有領域的照片把培根片攤平，校正成同一種光，再分出肥肉和瘦肉。

    python scripts/calm/strips.py

照片用 `fetch.py bacon` 下載。輸出 src/tools/bacon/strips/：
  raw.webp   五條生培根的顏色，由上往下排
  data.webp  紅：肥肉多少；綠：細紋（亮的地方大於一半）
  crisp.webp 煎熟以後的疙瘩，可以接起來重複
  strips.json 物理用的，每一條 41 × 7 個點有多少肥肉
"""
import json

import cv2
import numpy as np
from scipy.interpolate import PchipInterpolator

import kit

W, H = 1024, 192
PHOTOS = kit.CACHE / 'photos'
#: 每一條在照片裡的上緣和下緣（像素）
STRIPS = {
    'a': ('bacon', [(92, 194), (180, 198), (240, 207), (330, 212), (420, 218), (500, 234), (560, 250), (640, 264)], [(104, 256), (170, 292), (250, 271), (290, 280), (330, 292), (420, 310), (520, 318), (640, 316)]),
    'b': ('bacon', [(98, 376), (160, 318), (250, 286), (300, 294), (345, 306), (400, 320), (470, 328), (560, 328), (596, 330)], [(112, 436), (200, 397), (280, 391), (360, 387), (440, 383), (520, 381), (560, 374), (596, 362)]),
    'c': ('bacon', [(476, 172), (560, 172), (660, 184), (760, 200), (830, 212), (918, 262)], [(480, 206), (560, 232), (640, 246), (760, 280), (830, 304), (895, 324)]),
    'd': ('bacon', [(430, 406), (560, 390), (640, 374), (760, 364), (938, 366)], [(424, 434), (560, 436), (700, 430), (800, 412), (860, 430), (938, 448)]),
    'e': ('belly', [(340, 703), (460, 592), (600, 640), (840, 690), (1120, 670), (1400, 524), (1660, 500), (1860, 536), (2020, 476), (2180, 524), (2300, 500), (2480, 444), (2660, 500)], [(224, 960), (460, 940), (840, 980), (1120, 980), (1400, 976), (1800, 972), (2200, 960), (2500, 956), (2750, 940)]),
}
LEAN, FAT = np.array((0.46, 0.098, 0.082)), np.array((0.80, 0.60, 0.50))


def line(points, n):
    p = np.array(points, float)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    t = np.linspace(0, d[-1], n)
    return np.stack([PchipInterpolator(d, p[:, k])(t) for k in (0, 1)], -1)


def flat(photo, top, bottom):
    a, b = line(top, W), line(bottom, W)
    v = np.linspace(0, 1, H)[:, None, None]
    m = (a[None] * (1 - v) + b[None] * v).astype(np.float32)
    x = cv2.remap(photo, m[..., 0], m[..., 1], cv2.INTER_LANCZOS4)[..., ::-1]
    x = np.clip(x.astype(np.float32) / 255, 0, 1)
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def soft(a, s):
    return cv2.GaussianBlur(a.astype(np.float32), (0, 0), s, borderType=cv2.BORDER_REPLICATE)


def noise(rng, n, s):
    """可以接起來重複的雜訊"""
    f = np.fft.fft2(rng.standard_normal((n, n)))
    k = np.hypot(*np.meshgrid(np.fft.fftfreq(n), np.fft.fftfreq(n)))
    x = np.fft.ifft2(f * np.exp(-((k * s) ** 2) * 2 * np.pi ** 2)).real
    return x / x.std()


def crisp(n=512):
    """煎脆的表面：大大小小的泡泡疙瘩、中間凹下去的坑、細細的油渣。3 公分一輪"""
    rng = np.random.default_rng(4)
    big, mid, fine = noise(rng, n, 26), noise(rng, n, 9), noise(rng, n, 2.4)
    # 疙瘩：雜訊的絕對值翻過來，變成一顆一顆圓圓的、交界是溝
    lumps = 1 - np.abs(mid) / 1.6
    pits = np.exp(-np.maximum(0, noise(rng, n, 5) + 1.1) ** 2 * 4)
    h = 0.42 * big + 0.62 * lumps + 0.20 * fine - 0.55 * pits
    h = (h - h.mean()) / h.std()
    return np.clip(0.5 + h * 0.17, 0, 1)


def main():
    out = kit.TOOLS / 'bacon/strips'
    photos = {k: cv2.imread(str(PHOTOS / f'{k}.jpg')) for k in ('bacon', 'belly')}
    raws, datas, coarse = [], [], []
    for i, (name, (photo, top, bottom)) in enumerate(STRIPS.items()):
        x = flat(photos[photo], top, bottom)
        g = np.where(x <= 0.0031308, x * 12.92, 1.055 * np.maximum(x, 1e-6) ** (1 / 2.4) - 0.055)
        # 瘦肉比較紅，也比較暗（淡粉紅的那種只能靠亮度認）；燻黃的肥肉偏黃，要扣回來
        total = np.maximum(g.sum(-1), 0.05)
        red, yellow = (g[..., 0] - g[..., 1]) / total, np.maximum(0, g[..., 1] - g[..., 2]) / total
        score = soft(2.0 * red + 1.3 * (0.72 - g.mean(-1)) - 1.7 * yellow, 0.8)
        mid = 0.25 if photo == 'bacon' else 0.07
        lean = np.clip((score - mid) / 0.24 + 0.5, 0, 1)
        fat = 1 - lean * lean * (3 - 2 * lean)
        light = x @ np.array((0.3, 0.55, 0.15))
        # 肥肉和瘦肉各自的平均亮度，除掉以後只剩細紋
        part = lambda w: soft(light * w, 22) / np.maximum(soft(w, 22), 1e-3)
        mean = part(np.maximum(1 - fat, 0.02)) * (1 - fat) + part(np.maximum(fat, 0.02)) * fat
        detail = soft(light, 0.7) / np.maximum(mean, 1e-3)
        detail = np.clip(detail, 0.45 + 0.3 * fat, 1.55 - 0.42 * fat)
        # 顏色：兩種肉的標準色，加上照片原本一半的色偏
        base = LEAN * (1 - fat[..., None]) + FAT * fat[..., None]
        tone = x / np.maximum(light[..., None], 1e-3)
        usual = soft(tone, 40)
        color = base * detail[..., None] ** 0.75 * np.clip(tone / np.maximum(usual, 1e-3), 0.6, 1.6) ** 0.45
        # 瘦肉深深淺淺：同一塊肉裡大範圍的變化
        color *= (1 + 0.16 * np.clip(soft(light, 30) / soft(light, 90) - 1, -1, 1))[..., None]
        raws.append(color)
        datas.append(np.stack([fat, np.clip(detail * 0.5, 0, 1), np.zeros_like(fat)], -1))
        # 給網頁的物理用：41 × 7 個點各有多少肥肉
        coarse.append(np.round(cv2.resize(soft(fat, 8), (41, 7), interpolation=cv2.INTER_AREA), 2).tolist())
    kit.webp(out / 'raw.webp', np.concatenate(raws), 88)
    kit.webp(out / 'data.webp', np.concatenate(datas), 80, encode=False)
    kit.webp(out / 'crisp.webp', np.repeat(crisp()[..., None], 3, -1), 86, encode=False)
    (out / 'strips.json').write_text(json.dumps(coarse, separators=(',', ':')) + '\n')
    kit.save_jpg(kit.CACHE / 'bacon/strips.jpg', np.concatenate([np.concatenate([np.clip(r, 0, 1) ** (1 / 2.2) for r in raws]), np.concatenate(datas)], 1))


if __name__ == '__main__':
    main()
