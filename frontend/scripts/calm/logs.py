"""木柴：圓的、對半劈的、劈成四分之一的、細的樹枝，各一根。樹皮、木紋、年輪都是照片（CC0），形狀用算的。

    python scripts/calm/logs.py      寫進 src/tools/fireplace/wood/，順便把 Blender 要用的大圖放進暫存資料夾

貼圖是一張大圖：每根柴一條（沿著長邊 × 繞一圈），最下面一排是四根柴的斷面。
"""
import json
import pathlib
import struct
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

CACHE = None
KINDS = [
    dict(name='round', r=0.050, length=0.47, shape='round', bark=(0.52, 0.10), end='002', seed=1),
    dict(name='half', r=0.069, length=0.45, shape='half', bark=(0.70, 0.45), end='004', seed=2),
    dict(name='wedge', r=0.088, length=0.46, shape='wedge', bark=(0.60, 0.05), end='002', seed=3),
    dict(name='branch', r=0.036, length=0.43, shape='round', bark=(0.78, 0.52), end='004', seed=4),
]
#: 大圖裡一條多寬多高、斷面多大
WIDE, TALL, CAP = 1024, 384, 256
TAU = np.pi * 2


def photo(path, gray=False):
    Image.MAX_IMAGE_PIXELS = None
    a = np.asarray(Image.open(path)).astype(np.float32)
    if a.max() > 300:
        a = a / 257
    if gray and a.ndim == 3:
        a = a[..., 0]
    return a[..., :3] / 255 if a.ndim == 3 else a / 255


def take(img, x, y, scale):
    """照片在 (x, y) 公尺的地方；`scale` 是一公尺幾個像素，超出去就繞回來"""
    c = [(y * scale) % img.shape[0], (x * scale) % img.shape[1]]
    if img.ndim == 2:
        return map_coordinates(img, c, order=1, mode='wrap')
    return np.stack([map_coordinates(img[..., k], c, order=1, mode='wrap') for k in range(img.shape[2])], -1)


def outline(kind, n):
    """斷面的外框（公尺，重心在原點，逆時針一圈）和每一點是不是樹皮"""
    rng = np.random.default_rng(kind['seed'])
    t = np.arange(4096) / 4096 * TAU
    wob = sum(a * np.cos(k * t + p) for k, a, p in zip((2, 3, 5), (0.045, 0.028, 0.014), rng.uniform(0, TAU, 3)))
    r = kind['r'] * (1 + wob)
    ring = np.stack([r * np.cos(t), r * np.sin(t)], 1)
    if kind['shape'] == 'round':
        p, bark = ring, np.ones(len(t))
    else:
        # 從樹心往外劈：半圓是一刀，四分之一是兩刀
        half = np.pi / 2 * (1.0 if kind['shape'] == 'half' else 0.52)
        keep = np.abs((t - np.pi / 2 + np.pi) % TAU - np.pi) < half
        arc = ring[keep]
        core = np.array([[0.0, kind['r'] * 0.06]])
        a, b = arc[-1], arc[0]
        line = lambda p, q, m: p + (q - p) * np.linspace(0, 1, m, endpoint=False)[:, None]
        p = np.concatenate([arc, line(a, core[0], 700), line(core[0], b, 700)])
        bark = np.concatenate([np.ones(len(arc)), np.zeros(1400)])
    # 換成等距的點、把角磨圓一點
    d = np.linalg.norm(np.diff(np.concatenate([p, p[:1]]), axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(d)])
    at = np.arange(2048) / 2048 * s[-1]
    q = np.stack([np.interp(at, s, np.append(p[:, k], p[0, k])) for k in (0, 1)], 1)
    m = np.interp(at, s, np.append(bark, bark[0]))
    q = gaussian_filter(q, (11, 0), mode='wrap')
    area = np.roll(q, -1, 0)
    cross = q[:, 0] * area[:, 1] - area[:, 0] * q[:, 1]
    q = q - ((q + area) * cross[:, None]).sum(0) / (3 * cross.sum())
    d = np.linalg.norm(np.roll(q, -1, 0) - q, axis=1)
    k = np.arange(n) / n * 2048
    pick = lambda v: np.interp(k, np.arange(2049), np.append(v, v[0]))
    return np.stack([pick(q[:, 0]), pick(q[:, 1])], 1), pick(gaussian_filter(m, 6, mode='wrap')), d.sum()


def skin(kind, tex, wide=WIDE, tall=TALL):
    """一根柴攤平的顏色（sRGB）和高低（公尺）"""
    rng = np.random.default_rng(kind['seed'] + 50)
    _, bark, girth = outline(kind, tall)
    L = kind['length']
    s, v = np.meshgrid((np.arange(wide) + 0.5) / wide * L, (np.arange(tall) + 0.5) / tall * girth)
    x0, y0 = kind['bark']
    bend = 0.006 * np.sin(s * 17 + kind['seed']) + 0.003 * np.sin(s * 41)

    def around(img, scale):
        a = take(img, x0 + v + bend, y0 + s, scale)
        b = take(img, x0 + v + bend - girth, y0 + s, scale)
        w = np.clip((v / girth - 0.88) / 0.12, 0, 1)
        w = w * w * (3 - 2 * w)
        return a * (1 - w[..., None] if a.ndim == 3 else 1 - w) + b * (w[..., None] if a.ndim == 3 else w)

    c = around(tex['bark'], 2048)
    h = around(tex['bark-h'], 2048)
    lum = (c * (0.3, 0.55, 0.15)).sum(-1, keepdims=True)
    # 青苔的綠拿掉，留樹皮的棕灰
    c = 0.30 * c + 0.70 * lum * (1.16, 0.94, 0.74)
    c = c * (0.55 + 0.75 * h[..., None])
    hb = (h - 0.55) * 0.0085

    u0 = kind['seed'] * 0.13
    w = take(tex['wood'], u0 + v * 0.9 + 0.5 * bend, s * 0.9 + 0.07 * kind['seed'], 8192)
    wh = take(tex['wood-h'], u0 + v * 0.9 + 0.5 * bend, s * 0.9 + 0.07 * kind['seed'], 8192)
    g = w.mean(-1)
    g = np.clip((g - np.percentile(g, 2)) / (np.percentile(g, 98) - np.percentile(g, 2)), 0, 1)
    # 劈開的面：一絲一絲的纖維，靠樹心顏色深一點
    fiber = gaussian_filter(rng.standard_normal((tall, wide)), (0.8, 26))
    fiber /= fiber.std()
    g = np.clip(g * 0.75 + 0.18 + 0.07 * fiber, 0, 1)[..., None]
    dark, mid, pale = np.array([0.36, 0.22, 0.12]), np.array([0.70, 0.50, 0.31]), np.array([0.87, 0.71, 0.51])
    split = np.where(g < 0.5, dark + (mid - dark) * g * 2, mid + (pale - mid) * (g * 2 - 1))
    band = gaussian_filter(rng.standard_normal((tall, 1)), (16, 0), mode='wrap')
    split = split * (1 + 0.10 * band[..., None] / band.std())
    step = gaussian_filter(rng.standard_normal((tall, wide)), (3, 90))
    hs = (wh - 0.8) * 0.0040 + 0.0008 * fiber * 0.25 + 0.0010 * step / step.std()

    m = np.clip(bark[:, None], 0, 1)
    color = c * m[..., None] + split * (1 - m[..., None])
    height = hb * m + hs * (1 - m)
    return np.clip(color, 0, 1), height, girth


def normals(h, du, dv, wrap=True):
    """高低 → 切線空間的法線；x 沿著長邊、y 繞圈"""
    gx = np.gradient(h, du, axis=1)
    hh = np.concatenate([h[-1:], h, h[:1]]) if wrap else np.pad(h, ((1, 1), (0, 0)), 'edge')
    gy = (hh[2:] - hh[:-2]) / (2 * dv)
    n = np.stack([-gx, -gy, np.ones_like(h)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def cap(kind, tex, size=CAP):
    """斷面：把年輪的照片照外框的形狀放進去"""
    a = tex['end' + kind['end']]
    rng = np.random.default_rng(kind['seed'])
    span = kind['r'] * 2.25
    y, x = np.meshgrid((np.arange(size) + 0.5) / size - 0.5, (np.arange(size) + 0.5) / size - 0.5, indexing='ij')
    turn = rng.uniform(0, TAU)
    if kind['shape'] != 'round':
        # 樹心在劈開的那個角上
        q, _, _ = outline(kind, 256)
        low = q[:, 1].min()
        y = y - (low + kind['r'] * 0.06) / span
    px, py = x * np.cos(turn) - y * np.sin(turn), x * np.sin(turn) + y * np.cos(turn)
    k = a.shape[0] * 0.93 * (span / (kind['r'] * 2.05))
    c = np.stack([map_coordinates(a[..., i], [(0.5 * a.shape[0] + py * k), (0.5 * a.shape[1] + px * k)], order=1, mode='nearest') for i in range(3)], -1)
    # 照片外面是黑的，用木頭的顏色補
    dark = np.clip(1 - c.max(-1, keepdims=True) * 6, 0, 1)
    c = c * (1 - dark) + np.array([0.42, 0.27, 0.15]) * dark
    # 乾掉的裂縫：從樹心往外
    r, t = np.hypot(px, py), np.arctan2(py, px)
    crack = np.zeros_like(r)
    for a0 in rng.uniform(-np.pi, np.pi, 4):
        d = np.abs((t - a0 - 0.12 * np.sin(r * 30 + a0) + np.pi) % TAU - np.pi) * r
        crack = np.maximum(crack, np.clip(1 - d / 0.006, 0, 1) * np.clip(1.2 - r * rng.uniform(2.6, 4.5), 0, 1))
    return np.clip(c * (0.92 - 0.75 * crack[..., None]), 0, 1), crack


def char(size=512, span=0.20):
    """燒焦的表面：一格一格裂開，像鱷魚皮。可以上下左右接起來；rg 是法線、b 是高低（裂縫是 0）"""
    rng = np.random.default_rng(11)

    def cells(nx, ny, jitter, seed):
        r = np.random.default_rng(seed)
        jx, jy = r.uniform(-jitter, jitter, (2, ny, nx))
        # 磚塊一樣錯開
        gx, gy = np.meshgrid(np.arange(nx), np.arange(ny))
        cx, cy = (gx + 0.5 + jx + 0.5 * (gy % 2)) / nx, (gy + 0.5 + jy) / ny
        y, x = np.meshgrid((np.arange(size) + 0.5) / size, (np.arange(size) + 0.5) / size, indexing='ij')
        wx = gaussian_filter(r.standard_normal((size, size)), 9, mode='wrap')
        wy = gaussian_filter(r.standard_normal((size, size)), 9, mode='wrap')
        x, y = x + 0.006 * wx / wx.std(), y + 0.006 * wy / wy.std()
        # 用四次方的距離，格子才是方方的；周圍多放一圈，邊上才接得起來
        pts = np.concatenate([np.stack([(cx.ravel() + a) * nx, (cy.ravel() + b) * ny], 1) for a in (-1, 0, 1) for b in (-1, 0, 1)])
        d, _ = cKDTree(pts).query(np.stack([x.ravel() * nx, y.ravel() * ny], 1), k=2, p=4, workers=-1)
        return (d[:, 1] - d[:, 0]).reshape(size, size)

    e = cells(11, 15, 0.30, 3)
    f = cells(27, 34, 0.36, 5)
    main = np.clip(e / 0.42, 0, 1)
    main = 1 - (1 - main) ** 2.6
    fine = np.clip(f / 0.30, 0, 1)
    grain = gaussian_filter(rng.standard_normal((size, size)), (0.8, 7), mode='wrap')
    grit = gaussian_filter(rng.standard_normal((size, size)), 1.0, mode='wrap')
    out = main * (0.86 + 0.14 * fine) + 0.022 * grain / grain.std() + 0.014 * grit / grit.std()
    lo, hi = np.percentile(out, (0.3, 99.7))
    out = np.clip((out - lo) / (hi - lo), 0, 1)
    pitch = span / size
    h = out * 0.0032
    p = np.pad(h, 1, 'wrap')
    n = np.stack([-(p[1:-1, 2:] - p[1:-1, :-2]) / (2 * pitch), -(p[2:, 1:-1] - p[:-2, 1:-1]) / (2 * pitch), np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, out])


def body(kind, height, nu, nv, rings=4):
    """網格：x 是長邊（中心在 0），斷面在 y、z；`uv` 是大圖裡這一條的 0～1；斷面的 uv 另外算"""
    q, _, girth = outline(kind, nv)
    L = kind['length']
    rng = np.random.default_rng(kind['seed'] + 9)
    a, b = rng.uniform(0, TAU, 2)
    low = gaussian_filter(height, (5, 9), mode=('wrap', 'nearest'))
    # 端面稍微斜、整根有一點彎
    tilt = rng.uniform(-0.10, 0.10, (2, 2))
    us = np.linspace(0, 1, nu + 1)
    tan = np.roll(q, -1, 0) - np.roll(q, 1, 0)
    out = np.stack([tan[:, 1], -tan[:, 0]], 1)
    out /= np.linalg.norm(out, axis=1, keepdims=True)
    P, T = [], []
    for u in us:
        s = (u - 0.5) * L
        v = np.arange(nv) / nv
        d = map_coordinates(low, [v * height.shape[0], np.full(nv, u * (height.shape[1] - 1))], order=1, mode='nearest')
        taper = 1 + 0.03 * np.sin(u * 5 + a) + 0.02 * np.sin(u * 11 + b)
        # 兩端的邊有一點點崩掉
        edge = 1 - 0.035 * np.exp(-min(u, 1 - u) * L / 0.004)
        r = q * taper * edge + out * d[:, None]
        slant = r @ (tilt[0] if u < 0.5 else tilt[1]) * np.exp(-min(u, 1 - u) * 8)
        cy, cz = 0.006 * np.sin(u * 3.1 + a), 0.006 * np.sin(u * 2.7 + b)
        P.append(np.stack([s + slant, r[:, 0] + cy, r[:, 1] + cz], 1))
        T.append(np.stack([np.full(nv, u), v], 1))
    P, T = np.stack(P), np.stack(T)
    # 繞一圈最後一排要多一排（uv 才不會倒著跑回來）
    P = np.concatenate([P, P[:, :1]], 1)
    T = np.concatenate([T, np.stack([us, np.ones(nu + 1)], 1)[:, None]], 1)
    F = []
    m = nv + 1
    i = np.arange(nu)[:, None] * m + np.arange(nv)
    F.append(np.stack([i, i + 1, i + m + 1, i + m], -1).reshape(-1, 4))
    pts, uvs, kinds, at = [P.reshape(-1, 3)], [T.reshape(-1, 2)], [np.zeros((nu + 1) * m)], (nu + 1) * m
    span = kind['r'] * 2.25
    for side, end in ((0, P[0]), (1, P[-1])):
        mid = end[:-1].mean(0)
        grid = [mid + (end - mid) * k / rings for k in range(1, rings + 1)]
        c = np.concatenate([mid[None]] + grid)
        pts.append(c), kinds.append(np.ones(len(c)))
        uvs.append(np.stack([(c[:, 1] / span) + 0.5, (c[:, 2] / span) + 0.5], 1))
        f = []
        for j in range(nv):
            f.append((at, at + 1 + j, at + 2 + j, at + 2 + j))
            for k in range(rings - 1):
                a0, b0 = at + 1 + k * m + j, at + 1 + (k + 1) * m + j
                f.append((a0, b0, b0 + 1, a0 + 1))
        f = np.array(f)
        F.append(f if side == 1 else f[:, ::-1])
        at += len(c)
    return np.concatenate(pts), np.concatenate(F), np.concatenate(uvs), np.concatenate(kinds)


def shade(p, f, seam):
    """平滑的法線；`seam`：接縫兩邊同一個位置的點要一樣"""
    t = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    n = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
    out = np.zeros_like(p)
    for k in range(3):
        np.add.at(out, t[:, k], n)
    for a, b in seam:
        out[a] = out[b] = out[a] + out[b]
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


def sources(cache):
    t = cache / 'tex'
    get = lambda n, k: photo(next(t.glob(f'{n}-{k}.*')), k == 'height')
    out = {'bark': get('bark_brown_02', 'color'), 'bark-h': get('bark_brown_02', 'height'), 'wood': get('rough_wood', 'color'), 'wood-h': get('rough_wood', 'height')}
    for k in ('bark-h', 'wood-h'):
        lo, hi = np.percentile(out[k], (0.5, 99.5))
        out[k] = np.clip((out[k] - lo) / (hi - lo), 0, 1)
    for n in ('002', '004'):
        out['end' + n] = photo(t / f'end{n}-color.jpg')
    return out


def main():
    import kit
    tex = sources(kit.CACHE)
    big = kit.CACHE / 'logs'
    big.mkdir(parents=True, exist_ok=True)
    web = kit.TOOLS / 'fireplace/wood'
    web.mkdir(parents=True, exist_ok=True)
    H = TALL * 4 + CAP
    color, bump = np.zeros((H, WIDE, 3)), np.zeros((H, WIDE, 3))
    bump[...] = (0.5, 0.5, 0.5)
    head, blob = [], b''
    png = lambda a, p: Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(p)
    for i, k in enumerate(KINDS):
        c, h, girth = skin(k, tex, WIDE * 2, TALL * 2)
        png(c, big / f"{k['name']}-color.png")
        np.save(big / f"{k['name']}-height.npy", h.astype(np.float32))
        Image.fromarray((np.clip(h / 0.016 + 0.5, 0, 1) * 65535).astype(np.uint16)).save(big / f"{k['name']}-height.png")
        n = normals(h - gaussian_filter(h, (10, 18), mode=('wrap', 'nearest')), k['length'] / (WIDE * 2), girth / (TALL * 2))
        half = lambda a: a.reshape(TALL, 2, WIDE, 2, -1).mean((1, 3))
        y = i * TALL
        color[y:y + TALL] = half(c)
        nn = half(n)
        nn /= np.linalg.norm(nn, axis=-1, keepdims=True)
        bump[y:y + TALL] = np.dstack([nn[..., :2] * 0.5 + 0.5, np.clip(half(h)[..., 0] / 0.012 + 0.5, 0, 1)])
        e, crack = cap(k, tex)
        y, x = TALL * 4, i * CAP
        color[y:y + CAP, x:x + CAP] = e
        g = gaussian_filter(e.mean(-1), 0.8)
        cn = normals(0.0012 * g - 0.003 * crack, k['r'] * 2.25 / CAP, k['r'] * 2.25 / CAP, False)
        bump[y:y + CAP, x:x + CAP] = np.dstack([cn[..., :2] * 0.5 + 0.5, 0.5 - 0.4 * crack])
        png(np.asarray(Image.fromarray((e * 255).astype(np.uint8)).resize((512, 512))) / 255, big / f"{k['name']}-end.png")

        nu, nv = 36, 36
        p, f, uv, kind = body(k, h, nu, nv)
        m = nv + 1
        seam = [(j * m, j * m + nv) for j in range(nu + 1)]
        normal = shade(p, f, seam)
        side = kind < 0.5
        # 大圖裡的位置
        at = np.where(side[:, None], np.stack([uv[:, 0], (i * TALL + 0.5 + uv[:, 1] * (TALL - 1)) / H], 1), np.stack([(i * CAP + 1 + uv[:, 0] * (CAP - 2)) / WIDE, (4 * TALL + 1 + uv[:, 1] * (CAP - 2)) / H], 1))
        t = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
        t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
        lo, hi = p.min(0), p.max(0)
        q = np.round((p - lo) / (hi - lo) * 65535).astype('<u2')
        rows = np.ascontiguousarray(np.concatenate([q, np.round(np.clip(at, 0, 1) * 65535).astype('<u2')], 1))
        nb = np.ascontiguousarray(np.concatenate([np.round(normal * 127).astype(np.int8), kind[:, None].astype(np.int8)], 1))
        # 一點 16 位元組：位置、貼圖座標、法線和是不是斷面，最後兩個補滿
        point = np.concatenate([rows.view(np.uint8).reshape(len(p), -1), nb.view(np.uint8).reshape(len(p), -1), np.zeros((len(p), 2), np.uint8)], 1)
        blob += point.tobytes() + t.astype('<u2').tobytes() + (b'\0\0' if t.size % 2 else b'')
        area = 0.5 * abs(np.sum(outline(k, 512)[0][:, 0] * np.roll(outline(k, 512)[0][:, 1], -1) - np.roll(outline(k, 512)[0][:, 0], -1) * outline(k, 512)[0][:, 1]))
        head.append(dict(name=k['name'], count=len(p), faces=len(t), lo=[round(float(x), 5) for x in lo], hi=[round(float(x), 5) for x in hi], length=k['length'], radius=round(float(np.sqrt(area / np.pi)), 4), girth=round(float(girth), 4)))
        print(k['name'], len(p), len(t), head[-1]['radius'], flush=True)
    j = json.dumps(head, separators=(',', ':')).encode()
    j += b' ' * (-(8 + len(j)) % 4)
    (web / 'logs.bin').write_bytes(b'WOOD' + struct.pack('<I', len(j)) + j + blob)
    webp = lambda a, p, q: Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(p, quality=q, method=6)
    webp(color, web / 'wood.webp', 84), webp(bump, web / 'wood-n.webp', 88)
    ch = char()
    webp(ch, web / 'char.webp', 90), png(ch, big / 'char.png')
    for p in sorted(web.iterdir()):
        print(p.name, round(p.stat().st_size / 1024), 'KB')


if __name__ == '__main__':
    main()
