"""雕塑：用「離表面多遠」的函數捏出圓潤的東西（鯨魚、章魚、骷髏岩），再轉成網格。

每個形狀吃 (n, 3) 的點，回傳到表面的距離，裡面是負的。`weld` 把兩塊黏起來、接縫抹圓；`cut` 從一塊裡挖掉另一塊；
最後 `carve` 在一個範圍裡取樣，轉成 `kit.Part`。
"""
import numpy as np

import kit
from kit import unit


# ── 形狀 ──
def ball(p, c, r):
    """球或橢球：`r` 是一個半徑或三個方向的半徑"""
    r = np.broadcast_to(np.asarray(r, float), (3,))
    q = p - np.asarray(c, float)
    a = np.linalg.norm(q / r, axis=-1)
    b = np.linalg.norm(q / r**2, axis=-1)
    return np.where(b > 1e-9, a * (a - 1) / np.maximum(b, 1e-9), -r.min())


def limb(p, a, b, ra, rb=None):
    """兩頭粗細可以不同的圓棒"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    t = np.clip(((p - a) @ d) / max(d @ d, 1e-12), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * d, axis=-1) - (ra + ((ra if rb is None else rb) - ra) * t)


def chain(p, pts, radii, k=0.0):
    """一串圓棒接起來"""
    radii = np.broadcast_to(np.asarray(radii, float), (len(pts),))
    out = None
    for i in range(len(pts) - 1):
        e = limb(p, pts[i], pts[i + 1], radii[i], radii[i + 1])
        out = e if out is None else weld(out, e, k) if k else np.minimum(out, e)
    return out


def block(p, c, half, soft=0.0, turn=None):
    """方塊，稜角磨圓 `soft`；`turn` 是 `kit.rot` 的矩陣"""
    q = p - np.asarray(c, float)
    q = np.abs(q if turn is None else q @ turn) - (np.asarray(half, float) - soft)
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - soft


def weld(a, b, k=0.3):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def cut(a, b, k=0.2):
    return -weld(-a, b, k)


def both(a, b, k=0.2):
    """兩塊重疊的地方"""
    return -weld(-a, -b, k)


# ── 轉成網格 ──
def nets(fn, lo, hi, step):
    """每一格裡有表面經過就放一個點，再接成四邊形（surface nets）。回傳（點, 面）"""
    lo = np.asarray(lo, float)
    n = np.ceil((np.asarray(hi, float) - lo) / step).astype(int) + 1
    ax = [lo[i] + np.arange(n[i]) * step for i in range(3)]
    D = np.empty(tuple(n))
    Y, Z = np.meshgrid(ax[1], ax[2], indexing='ij')
    side = np.column_stack([np.zeros(Y.size), Y.ravel(), Z.ravel()])
    slab = max(1, 500_000 // len(side))
    for i in range(0, n[0], slab):
        xs = ax[0][i:i + slab]
        q = np.repeat(side[None], len(xs), 0)
        q[..., 0] = xs[:, None]
        D[i:i + slab] = fn(q.reshape(-1, 3)).reshape(len(xs), n[1], n[2])
    m = tuple(n - 1)
    acc, cnt = np.zeros(m + (3,)), np.zeros(m)
    for a in range(3):
        e = np.eye(3, dtype=int)[a]
        for u in (0, 1):
            for v in (0, 1):
                o = np.zeros(3, int)
                o[(a + 1) % 3], o[(a + 2) % 3] = u, v
                d0 = D[tuple(slice(o[i], o[i] + m[i]) for i in range(3))]
                d1 = D[tuple(slice(o[i] + e[i], o[i] + e[i] + m[i]) for i in range(3))]
                hit = (d0 < 0) != (d1 < 0)
                t = np.where(hit, d0 / np.where(hit, d0 - d1, 1), 0)
                acc += np.where(hit[..., None], o + t[..., None] * e, 0)
                cnt += hit
    on = cnt > 0
    ids = np.full(m, -1)
    ids[on] = np.arange(on.sum())
    p = lo + step * (np.argwhere(on) + acc[on] / cnt[on][:, None])
    F = []
    for a in range(3):
        order = (a, (a + 1) % 3, (a + 2) % 3)
        d, k = np.transpose(D, order), np.transpose(ids, order)
        d0, d1 = d[:-1, 1:-1, 1:-1], d[1:, 1:-1, 1:-1]
        hit = (d0 < 0) != (d1 < 0)
        q = np.stack([k[:, :-1, :-1], k[:, 1:, :-1], k[:, 1:, 1:], k[:, :-1, 1:]], -1)[hit]
        back = (d0 >= 0)[hit]
        q[back] = q[back][:, ::-1]
        F.append(q)
    f = np.concatenate(F)
    return p, f[(f >= 0).all(1)]


def slope(fn, p, h):
    """表面朝哪個方向（往外）"""
    e = np.eye(3) * h
    return np.stack([fn(p + e[i]) - fn(p - e[i]) for i in range(3)], -1) / (2 * h)


def tight(fn, lo, hi, step, snug=2):
    """`nets` 的點再往表面上推幾次。回傳（點, 面）"""
    p, f = nets(fn, lo, hi, step)
    for _ in range(snug):
        g = slope(fn, p, step * 0.2)
        k = np.maximum((g * g).sum(-1, keepdims=True), 0.04)
        p = p - np.clip(fn(p)[:, None] * g / k, -step * 0.5, step * 0.5)
    return p, f


def carve(fn, lo, hi, step, layer='gloss', tint=1.0, angle=None, scale=1.0, snug=2):
    """把函數變成零件。`angle`：不給的話整個平滑；給了就照夾角保留稜線（石頭）"""
    p, f = tight(fn, lo, hi, step, snug)
    part = kit.mesh(p, f, layer, 180 if angle is None else angle, tint, scale)
    if angle is None:
        part.n = unit(slope(fn, part.p, step * 0.35))
    return part


def dye(part, fn):
    """照位置和方向上色：`fn(p, n)` 回傳顏色（線性，會蓋掉原本的）"""
    part.tint = np.broadcast_to(np.asarray(fn(part.p, part.n), float), part.p.shape).copy()
    return part


def split(part, planes):
    """沿著幾個平面把三角形切開，表面不會動。`planes`：[(法線, 離原點多遠)]，或是一個函式 (p) → 帶正負號的距離。切過的地方再上色，分界才是乾淨的線"""
    q = part.copy()
    for plane in planes:
        s = np.array(plane(q.p), float) if callable(plane) else q.p @ np.asarray(plane[0], float) - plane[1]
        s[np.abs(s) < 1e-6] = 0
        up = (s[q.f] >= 0).sum(1)
        hit = (up > 0) & (up < 3) & (s[q.f].min(1) < 0) & (s[q.f].max(1) > 0)
        if not hit.any():
            continue
        f, i = q.f[hit], np.arange(int(hit.sum()))
        k = ((s[f] >= 0) == (up[hit] == 1)[:, None]).argmax(1)          # 自己在一邊的那個頂點
        a, b, c = f[i, k], f[i, (k + 1) % 3], f[i, (k + 2) % 3]
        m = len(q.p)
        for name in kit.Part.FIELDS:
            v = getattr(q, name)
            new = [v]
            for e in (b, c):
                t = s[a] / (s[a] - s[e])
                new.append(v[a] if v.dtype == np.uint8 else v[a] + (v[e] - v[a]) * (t[:, None] if v.ndim > 1 else t))
            setattr(q, name, np.concatenate(new))
        u, w = m + i, m + len(i) + i
        g = np.concatenate([np.column_stack([a, u, w]), np.column_stack([u, b, c]), np.column_stack([u, c, w])])
        for name in ('chart', 'rank'):
            v = getattr(q, name)
            setattr(q, name, np.concatenate([v[~hit], np.tile(v[hit], 3)]))
        q.f = np.concatenate([q.f[~hit], g])
        x = q.p[q.f]
        q.only(np.linalg.norm(np.cross(x[:, 1] - x[:, 0], x[:, 2] - x[:, 0]), axis=1) > 1e-10)
    return q


def crisp(part, fn, times=2, gap=0.10):
    """上色，花紋的邊緣把三角形切細：顏色畫在頂點上，網格太粗的話分界會變成鋸齒。表面不會動"""
    q = dye(part.copy(), fn)
    for _ in range(times):
        e, at = np.unique(np.sort(np.concatenate([q.f[:, [0, 1]], q.f[:, [1, 2]], q.f[:, [2, 0]]]), 1), axis=0, return_inverse=True)
        half = np.abs(q.tint[e[:, 0]] - q.tint[e[:, 1]]).max(1) > gap
        at = at.reshape(3, -1).T
        new = np.where(half, len(q.p) + np.cumsum(half) - 1, -1)[at]          # 每一面三條邊的中點是第幾個頂點，-1 是不切
        for name in kit.Part.FIELDS:
            v = getattr(q, name)
            a, b = v[e[half, 0]], v[e[half, 1]]
            setattr(q, name, np.concatenate([v, a if v.dtype == np.uint8 else (a + b) / 2]))
        q.n = unit(q.n)
        n, F, src = (new >= 0).sum(1), [], []
        for k in range(4):
            i = np.nonzero(n == k)[0]
            # 轉一下：切一條邊的話是第一條，切兩條的話是前兩條
            r = np.array([np.argmax(new[j] >= 0) if k == 1 else (np.argmin(new[j] >= 0) + 1) % 3 if k == 2 else 0 for j in i], int)
            g = lambda t, c: t[i, (r + c) % 3]
            a, b, c, x, y, z = g(q.f, 0), g(q.f, 1), g(q.f, 2), g(new, 0), g(new, 1), g(new, 2)
            for t in ([(a, b, c)], [(a, x, c), (x, b, c)], [(x, b, y), (a, x, y), (a, y, c)], [(a, x, z), (x, b, y), (z, y, c), (x, y, z)])[k]:
                F.append(np.column_stack(t)), src.append(i)
        src = np.concatenate(src)
        q.f, q.chart, q.rank = np.concatenate(F), q.chart[src], q.rank[src]
        dye(q, fn)
    return q


def patch(part, which, colors):
    """一塊一塊上色：`which(p, n)` 回傳每個面是第幾種顏色，分界的頂點各用各的"""
    k = np.asarray(which(part.p[part.f].mean(1), unit(part.n[part.f].mean(1))), int)
    out = []
    for i, c in enumerate(colors):
        if (k == i).any():
            q = part.copy().only(k == i)
            q.tint[:] = c
            out.append(q)
    return kit.join(out)


def blend(k, a, b):
    """兩個顏色照 0～1 混合"""
    k = np.asarray(k, float)[:, None]
    return np.asarray(a, float) * (1 - k) + np.asarray(b, float) * k
