"""球道旁邊的矮牆：每一種樣式負責畫出來的樣子和碰撞。參數都是（洞, 路徑, 往外, 往上, 是不是一圈）。"""
import zlib

import numpy as np

import kit
from kit import V, blocks, chart, hexa, unit


def _seed(path):
    return zlib.crc32(np.round(path[[0, -1]], 2).tobytes()) % 100000


def _walk(path, *others):
    """沿著路徑走 s 公尺的地方：回傳取樣函數和全長"""
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]

    def at(q, a):
        return np.stack([np.interp(q, s, a[:, i]) for i in range(3)], -1)

    return s, at


def cuts(path, lo, hi, rng, bend=0.012, least=None):
    """切成一塊一塊：直的地方長、彎的地方短。`least`：彎得很急的地方可以短到幾公尺，尖角一定從角上斷開（沒給的話最短是 `lo` 的一半）"""
    s, at = _walk(path)
    corner = []
    if least is not None:
        d = unit(np.diff(path, axis=0))
        corner = s[1:-1][(d[1:] * d[:-1]).sum(-1) < 0.90]
    short = lo * 0.55 if least is None else least
    flat = lambda a, b: np.linalg.norm(at(np.linspace(a, b, 5), path) - (at(np.array([a]), path) + (at(np.array([b]), path) - at(np.array([a]), path)) * np.linspace(0, 1, 5)[:, None]), axis=1).max() < bend
    out = [0.0]
    while out[-1] < s[-1] - (lo * 0.6 if least is None else short * 1.2):
        want = rng.uniform(lo, hi)
        end = min([q for q in corner if q > out[-1] + 1e-6], default=s[-1])
        while want > short:
            if flat(out[-1], min(out[-1] + want, end)):
                break
            want *= 0.8
        nxt = out[-1] + want
        out.append(min(nxt, end) if least is None else end if nxt > end - short else nxt)
    if s[-1] - out[-1] > 1e-6:
        if s[-1] - out[-1] < lo * 0.5 and len(out) > 2 and (least is None or flat(out[-2], s[-1])):
            out[-1] = s[-1]
        else:
            out.append(s[-1])
    return np.array(out)


def _pieces(path, longest=22.0):
    """太長的切開，光照貼圖才塞得下"""
    s, _ = _walk(path)
    k = max(1, int(np.ceil(s[-1] / longest)))
    idx = [int(np.argmin(np.abs(s - s[-1] * i / k))) for i in range(k + 1)]
    return [(a, b + 1) for a, b in zip(idx[:-1], idx[1:])]


def snowcap(hole, path, out, up, high, thick, seed, amount=0.8, deep=0.09):
    """矮牆上的積雪：一段一段的，厚薄不一"""
    if not hole.world.snowy:
        return
    rng = np.random.default_rng(seed + 5)
    s, at = _walk(path)
    a = rng.uniform(0, 0.4)
    while a < s[-1] - 0.5:
        b = min(a + rng.uniform(1.2, 5.0), s[-1])
        if rng.random() < amount and b - a > 0.5:
            q = np.linspace(a, b, max(4, int((b - a) / 0.26) + 1))
            o, u = at(q, out), unit(at(q, up))
            mid = at(q, path) + u * (high - 0.012) + o * thick * 0.52
            part = kit.snow_on(mid, thick * rng.uniform(0.8, 1.0), deep * rng.uniform(0.7, 1.4), seed + int(a * 10), up=u, over=0.0, side=unit(o), droop=0.02)
            lm(part, len(q))
            hole.show.append(part)
        a = b + rng.uniform(0.1, 0.9)


def lm(part, rows, dense=1.0):
    """格子狀的曲面：照走過的距離攤平成光照貼圖"""
    p = part.p.reshape(rows, -1, 3)
    a = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p[:, p.shape[1] // 2], axis=0), axis=1))]
    w = np.linalg.norm(np.diff(p, axis=1), axis=2)
    b = np.concatenate([np.zeros((rows, 1)), np.cumsum(w, 1)], 1)
    wide = b[:, -1:].max()
    b = b / np.maximum(b[:, -1:], 1e-6) * wide
    c = chart()
    part.lm = np.stack(np.broadcast_arrays(a[:, None], b), -1).reshape(-1, 2)
    part.chart[:] = c
    part.dense = {c: dense}
    return part


def stone(hole, path, out, up, ring, high=0.30, thick=0.36, skirt=0.42, snow=0.8, tint='#ffffff', lo=0.4, hi=0.85, layer='stone', deep=0.09, cap='snow', mortar=None):
    """一塊一塊的石頭。`mortar`：縫裡面的顏色，沒給就是石頭自己的顏色壓暗"""
    hole.curb_solid(path if not ring else np.vstack([path[:-1], path[:1]]), out, up, ring, high, thick, skirt)
    seed = _seed(path)
    rng = np.random.default_rng(seed)
    s, at = _walk(path)
    q = cuts(path, lo, hi, rng)
    a, b = q[:-1] + 0.008, q[1:] - 0.008
    k = len(a)
    if not k:
        return
    c = np.zeros((k, 8, 3))
    top = high + rng.uniform(-0.022, 0.022, k)
    fat = thick * rng.uniform(0.92, 1.06, k)
    inn = rng.uniform(0.0, 0.012, k)
    local = np.zeros((k, 8, 2))
    for i in range(8):
        e = b if i & 1 else a
        o, u, p = at(e, out), unit(at(e, up)), at(e, path)
        x = np.where(i >> 1 & 1, fat, inn) + rng.uniform(-0.008, 0.012, k) * (i >> 1 & 1)
        z = np.where(i >> 2 & 1, top + rng.uniform(-0.012, 0.012, k), -skirt)
        c[:, i] = p + o * x[:, None] + (u * z[:, None] if i >> 2 & 1 else V(0, 0, 1) * z[:, None])
        local[:, i] = np.column_stack([x, z])
    t = (1 + rng.normal(0, 0.13, (k, 1))) * (1 + rng.normal(0, 0.025, (k, 3))) * hexa(tint)
    part = blocks(c, rng.uniform(0.022, 0.042, k), layer, t, seed=seed, skip=(4,))
    # 埋在下面的那一圈倒角也不要：看不到，在光照貼圖上還會蓋住側面
    part.only(~((part.f % 24) // 4 == 4).any(1))
    # 光照貼圖：裡面、上面、外面攤成一長條
    ids = np.repeat(np.arange(k), 24)
    face = np.tile(np.repeat(np.arange(6), 4), k)
    m = (a + b) / 2
    o, u, p = at(m, out)[ids], unit(at(m, up))[ids], at(m, path)[ids]
    d = part.p - p
    along = unit(np.cross(u, unit(o)))
    x, z, w = (d * unit(o)).sum(-1), (d * u).sum(-1), (d * along).sum(-1)
    sgn = np.sign((along * (at(b, path) - at(a, path))[ids]).sum(-1))
    v = np.where(face == 2, z, np.where(face == 3, high + thick + (high - z), np.where(x < thick / 2, high, high) + np.clip(x, 0, thick)))
    v = np.where((face < 2) & (z < high * 0.6), np.where(x < thick / 2, z, high + thick + (high - z)), v)
    part.lm = np.column_stack([m[ids] + w * sgn, v + skirt])
    # 太長的分成幾塊
    limit = 22.0
    n = int(np.ceil(s[-1] / limit))
    part.rank[:] = 1
    which = np.minimum((m / s[-1] * n).astype(int), n - 1)
    fc = which[np.repeat(np.arange(k), len(part.f) // k)]
    part.dense = {}
    out_c = np.zeros(len(part.f), int)
    for i in range(n):
        cid = chart()
        out_c[fc == i] = cid
        part.dense[cid] = 1.15
    part.chart = out_c
    part.dark(path[:, 2].min() - 0.1, path[:, 2].min() + 0.12, 0.25)
    if hole.world.snowy and cap:
        part.dust(0.75, 0.62, 0.95, seed)
    elif hole.world.moss and cap:
        part.dust(hole.world.moss, 0.75, 1.15, seed, hole.world.cover)
    hole.show.append(part)
    # 跟石頭斷在同樣的地方，轉角才不會從石頭裡凸出來
    grout(hole, at(q, path), at(q, out), at(q, up), high, thick, skirt, layer, hexa(tint) * 0.34 if mortar is None else mortar, bool(hole.world.snowy and cap))
    if snow:
        snowcap(hole, path, out, up, high, thick, seed, snow, deep)


def grout(hole, path, out, up, high, thick, skirt, layer, tint, snowy=False):
    """石頭中間的灰漿：不然從縫裡看得到後面亮亮的地面。下雪的地方，雪把縫填平"""
    u, z = unit(up), V(0, 0, 1)
    x0, x1, top = 0.045, thick * 0.9, high - (0.006 if snowy else 0.055)
    a, b, c, d = path + out * x0 - z * skirt, path + out * x0 + u * top, path + out * x1 + u * top, path + out * x1 - z * skirt
    for q, way, lay, col in ((np.stack([a, b], 1), -out, layer, tint), (np.stack([b, c], 1), u, 'snow' if snowy else layer, 0.95 if snowy else tint), (np.stack([c, d], 1), out, layer, tint)):
        part = kit.surface(q, lay, tint=col)
        if (part.n * np.repeat(way, 2, 0)).sum() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        hole.show.append(part.on_vertices())


def timber(hole, path, out, up, ring, high=0.27, thick=0.24, skirt=0.2, snow=0.6, base='#ffffff', lo=1.1, hi=2.6, solid=True):
    """方木一根接一根，接縫釘鐵片"""
    if solid:
        hole.curb_solid(path, out, up, ring, high, thick, skirt, 'rail', down=up)
    seed = _seed(path)
    rng = np.random.default_rng(seed)
    s, at = _walk(path)
    q = cuts(path, lo, hi, rng, 0.02, 0.24)
    p, o, u = at(q, path), at(q, out), unit(at(q, up))
    mid = p + o * (thick / 2 + 0.004) + u * (high - skirt) / 2
    way = unit(np.diff(mid, axis=0))
    # 轉彎的地方，兩根的接頭在外側會張開一個缺口：各自多伸一點，剛好補滿
    more, bent = np.full(len(q), -0.006), np.zeros(len(q))
    for i in range(0 if ring else 1, len(q) - 1):
        d0, d1 = way[i - 1], way[i]
        bent[i] = np.arccos(np.clip(d0 @ d1, -1, 1))
        if (d1 - d0) @ o[i] < 0:
            more[i] = max(-0.006, min(thick / 2 * np.tan(bent[i] / 2), thick * 0.6) - 0.002)
    if ring:
        more[-1], bent[-1] = more[0], bent[0]
    h = high + skirt
    for i, d in enumerate(way):
        log = kit.beam(mid[i] - d * more[i], mid[i + 1] + d * more[i + 1], thick, h * rng.uniform(0.97, 1.02), seed=seed + i, up=u[i], base=base, wobble=0.0, bevel=0.028)
        hole.show.append(log.dust(0.6, 0.7, 0.97, seed + i) if hole.world.snowy else log)
        if i and rng.random() < 0.8 and bent[i] < 0.16 and min(q[i] - q[i - 1], q[i + 1] - q[i]) > 0.5 and high > 0.15:
            f = unit(np.cross(u[i], o[i]))
            for z in (0.08, high - 0.07):
                c = p[i] + u[i] * z - unit(o[i]) * 0.004
                hole.show.append(kit.beam(c - f * 0.13, c + f * 0.13, 0.012, 0.045, 1.0, up=u[i], cuts=1, bevel=0.004, layer='metal'))
    if snow:
        snowcap(hole, path, out, up, high, thick, seed, snow, 0.07)


def ice(hole, path, out, up, ring, high=0.34, thick=0.4, skirt=0.5, tint='#ffffff', ends=False):
    """冰的邊：圓潤的一整條，上面結霜。`ends`：兩頭的斷面看得到，要封起來"""
    seed = _seed(path)
    hole.curb_solid(path, out, up, ring, high, thick, skirt, 'curb')
    s, at = _walk(path)
    q = np.linspace(0, s[-1], max(2, int(s[-1] / 0.3) + 1))
    p, o, u = at(q, path), at(q, out), unit(at(q, up))
    prof = np.array([[0, 0], [0.0, 0.7], [0.03, 0.9], [0.16, 1.0], [0.5, 1.03], [0.84, 0.98], [0.97, 0.85], [1.0, 0.6], [1.0, 0.0], [1.02, -1.0]])
    n = 1 + 0.10 * kit.N0(np.column_stack([q * 0.8, np.full(len(q), seed % 97), 0 * q]), 1, 2)
    z = np.where(prof[:, 1] < 0, prof[:, 1] * skirt, prof[:, 1] * high)
    g = p[:, None] + o[:, None] * (prof[:, 0] * thick)[None, :, None] + u[:, None] * (np.maximum(z, 0)[None] * np.where(prof[:, 1] > 0.8, n[:, None], 1))[..., None] + V(0, 0, 1) * np.minimum(z, 0)[None, :, None]
    part = kit.surface(g, 'ice', tint=hexa(tint))
    fit(part, p, o, u, high)
    part.mix = np.clip(kit.smooth(0.5, 0.95, part.n[:, 2] + 0.35 * kit.N0(part.p, 1.6, 2)), 0, 1)
    for a, b in _pieces(p):
        sub = kit.surface(g[a:b], 'ice', tint=hexa(tint))
        fit(sub, p[a:b], o[a:b], u[a:b], high)
        sub.mix = np.clip(kit.smooth(0.55, 1.0, sub.n[:, 2] + 0.4 * kit.N0(sub.p, 1.3, 2)), 0, 1)
        # 外側被風吹上來的雪蓋住，只露出幾塊冰：不然埋在雪裡的牆只露一條細細的藍邊，像畫上去的線
        back = np.tile(prof[:, 0] > 0.8, b - a)
        sub.mix[back] = np.maximum(sub.mix[back], kit.smooth(-0.45, 0.0, kit.N0(sub.p[back] + 31.0, 0.55, 2)))
        hole.show.append(lm(sub, b - a, 1.1))
    if ends and not ring:
        for q, way in ((g[0], p[0] - p[1]), (g[-1], p[-1] - p[-2])):
            hole.show.append(lid(q, way, 'ice', hexa(tint)))


def lid(q, way, layer, tint=1.0):
    """把一個斷面封起來：`q` 是斷面的輪廓，`way` 是朝外的方向"""
    m = len(q)
    p = np.vstack([q, q.mean(0)[None]])
    f = np.column_stack([np.arange(m), np.r_[np.arange(1, m), 0], np.full(m, m)])
    if (np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]).sum(0) * way).sum() < 0:
        f = f[:, ::-1]
    return kit.mesh(p, f, layer, 180.0, tint).on_vertices()


def fit(part, p, o, u, high):
    """法線朝外（遠離牆的中心）"""
    c = np.repeat(p + o * 0.5 * 0.4 + u * high * 0.3, len(part.p) // len(p), 0)
    if ((part.p - c) * part.n).sum() < 0:
        part.f, part.n = part.f[:, ::-1], -part.n


def trim(hole, path, out, up, ring, thick=0.09, skirt=0.3, base='#d9c9b8'):
    """沒有矮牆的邊：只有側面的封板，球可以從這裡掉下去。板子收在球道下面，外側跟邊線對齊"""
    p = np.concatenate([path, path - V(0, 0, skirt)])
    k = len(path)
    q = np.arange(k - 1)
    hole.solid.add(p, np.column_stack([q, q + k, q + k + 1, q + 1]), 'wood')
    s, at = _walk(path)
    seed = _seed(path)
    rng = np.random.default_rng(seed)
    c = cuts(path, 0.8, 2.2, rng, 0.012, 0.24)
    for i, (a, b) in enumerate(zip(c[:-1], c[1:])):
        e = np.array([a + 0.002, b - 0.002])
        x, y, u = at(e, path), unit(at(e, out)), unit(at(e, up))
        m = x - y * (thick / 2 - 0.012) - u * (skirt / 2 + 0.006)
        board = kit.beam(m[0], m[1], thick, skirt, seed=seed + i, up=u[0], base=base, wobble=0, cuts=max(1, int((b - a) / 0.8)))
        hole.show.append(board.dust(0.7, 0.6, 0.9, i) if hole.world.snowy else board)


def untie(g, path):
    """內彎很急的時候，往外推的線會自己打結、冒出尖角：把結收成交叉的那一點，再把附近幾格揉平"""
    r = len(path)
    ahead = path[np.minimum(np.arange(r) + 4, r - 1), :2] - path[np.maximum(np.arange(r) - 4, 0), :2]
    along = ahead[:-1] + ahead[1:]
    tight = np.zeros(r, bool)
    for c in range(1, g.shape[1]):
        q = g[:, c]
        back = (np.diff(q[:, :2], axis=0) * along).sum(1) < 0
        tight[1:] |= back
        i, n = 0, r - 1
        while i < n:
            if not back[i]:
                i += 1
                continue
            j = i
            while j < n and back[j]:
                j += 1
            hit = None
            for a in range(i - 1, -1, -1):
                for b in range(j, n):
                    u, v, w = q[a + 1] - q[a], q[b + 1] - q[b], q[b] - q[a]
                    det = u[0] * v[1] - u[1] * v[0]
                    if abs(det) < 1e-9:
                        continue
                    s, t = (w[0] * v[1] - w[1] * v[0]) / det, (w[0] * u[1] - w[1] * u[0]) / det
                    if 0 <= s <= 1 and 0 <= t <= 1:
                        hit = a, b, (q[a] + u * s + q[b] + v * t) / 2
                        break
                if hit:
                    break
            if hit:
                q[hit[0] + 1:hit[1] + 1] = hit[2]
                j = max(j, hit[1] + 1)
            i = j
    near = np.convolve(tight, np.ones(9), 'same') > 0
    near[[0, -1]] = False
    k = np.flatnonzero(near)
    for _ in range(40):
        g[k, 1:] = (g[k - 1, 1:] + g[k + 1, 1:]) / 2
    return g


def drift(hole, path, out, up, ring, high=0.42, wide=1.1, skirt=0.3):
    """雪堤：斜斜的一整條雪，慢的球會被推回來"""
    seed = _seed(path)
    s, at = _walk(path)
    k = len(path)
    prof = np.array([[0, 0], [0.22, 0.45], [0.42, 0.86], [0.55, 1.0], [0.75, 0.9], [1.0, 0.3], [1.15, -0.8]])
    n = 1 + 0.18 * kit.N0(np.column_stack([s * 0.6, np.full(k, seed % 97), 0 * s]), 1, 2)

    def bank(prof):
        return path[:, None] + out[:, None] * (prof[:, 0] * wide)[None, :, None] + V(0, 0, 1) * (np.maximum(prof[:, 1], 0)[None] * high * n[:, None] + np.minimum(prof[:, 1], 0)[None] * skirt)[..., None]
    g = bank(prof)
    q, c = np.arange(k - 1), len(prof)
    i, j = np.meshgrid(q, np.arange(c - 1), indexing='ij')
    b = i * c + j
    f = np.stack([b, b + 1, b + c + 1, b + c], -1).reshape(-1, 4)
    pt = g.reshape(-1, 3)
    m = np.cross(pt[f[:, 1]] - pt[f[:, 0]], pt[f[:, 2]] - pt[f[:, 0]])
    if m[:, 2].mean() < 0:
        f = f[:, ::-1]
    hole.solid.add(pt, f, 'curb')
    # 看得到的雪堤一路斜到地面，不然外面的地比較低的地方會看到球道的背面
    g = untie(bank(np.vstack([prof, [(1.5, -3.4), (2.0, -7.5), (2.5, -14.0)]])), path)
    for a, b in _pieces(path):
        part = kit.surface(g[a:b], 'snow')
        if part.n[:, 2].mean() < 0:
            part.f, part.n = part.f[:, ::-1], -part.n
        hole.show.append(lm(part, b - a))


STYLES = dict(stone=stone, timber=timber, ice=ice, trim=trim, drift=drift)
