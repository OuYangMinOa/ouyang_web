"""四個角色都會用到的部位：頭髮、露出來的皮膚、褲襪、靴子、沿著身體繞一圈的帶子、法杖的零件"""
import math

import numpy as np
from PIL import Image

from body import luma, ramp, recolor, wrap
from kit import HAIR, SKIN, TAU, Mesh, Skin, frames, grid, join, lerp, smooth, spline, tube, unit
from tailor import Fabric, Paint, fit, split

ARMS = ('upper', 'fore', 'hand', 'thumb', 'index', 'mid', 'ring', 'little')
LEGS = ('thigh', 'shin', 'foot', 'toe')


def share(rig, m, names):
    """每個頂點有多少權重在這些骨頭上"""
    k = [i for i, n in enumerate(rig.names) if n.startswith(tuple(names))]
    return m.w[:, k].sum(1)


def only(rig, m, names, more=0.5):
    """只留下跟著這些骨頭的面"""
    return m.pick((share(rig, m, names)[m.f] > more).all(1))


def without(rig, m, names, less=0.5):
    return m.pick((share(rig, m, names)[m.f] < less).all(1))


def crop(atlas, name, image, m, mask=None):
    """只把用得到的那一塊貼圖放進貼圖集（名字先 `room` 好）"""
    lo, hi = np.clip(m.uv.min(0) - 0.004, 0, 1), np.clip(m.uv.max(0) + 0.004, 0, 1)
    w, h = image.size
    box = (int(lo[0] * w), int(lo[1] * h), math.ceil(hi[0] * w), math.ceil(hi[1] * h))
    atlas.put(name, image.crop(box), mask.crop(box) if mask else None)
    m.uv = (m.uv * [w, h] - [box[0], box[1]]) / [box[2] - box[0], box[3] - box[1]]
    atlas.place(m, name)
    return m


def hair(base, atlas, rooms, stops, tips=None, drop=(), light=1.0, glow=0.0, move=None):
    """頭髮：`stops` 是照明暗換的顏色、`tips` 是髮尾的顏色（一束一束往下漸層）。`drop` 是不要的（材質名字或哪幾串骨頭）"""
    out = []
    for key, rect in rooms.items():
        if key not in base.parts or key in drop:
            continue
        m = base.parts[key].copy()
        wrap(m)
        bad = [base.rig[n] for n in drop if n in base.rig]
        if bad:
            m = m.pick((m.w[:, bad].sum(1)[m.f] < 0.4).all(1))
        if move is not None:
            move(m)
        if tuple(rect) and key not in atlas.rects:
            atlas.room(key, *rect)
        im = base.skins[key]
        a = np.asarray(im).astype(float) / 255
        on = a[..., 3] > 0.5
        l = luma(a[..., :3])
        lo, hi = np.percentile(l[on], 2), np.percentile(l[on], 99.5)

        def tone(c, x, y):
            t = np.clip((luma(c) - lo) / max(hi - lo, 1e-3), 0, 1) ** light
            col = ramp(t, stops)
            if tips is not None:
                k = smooth(tips[0], 1.0, y)[..., None]
                col = col * (1 - k) + ramp(t, tips[1]) * k
            return col

        done = recolor(im, tone)
        h, w = l.shape
        g = np.zeros((h, w, 3), np.uint8)
        g[..., 2] = 255
        if glow:
            g[..., 1] = (smooth(0.62, 1.0, np.mgrid[0:h, 0:w][0] / h) * glow * 255).astype(np.uint8)
        atlas.put(key, done, Image.fromarray(g))
        atlas.place(m, key)
        out.append(m.tag(HAIR, 0.5))
    combed(base.rig, out)
    return out


def combed(rig, locks, keep=0.3):
    """頭髮一束一束各有各的明暗會很花：法線往「整團頭髮」的形狀靠（頭是一顆球、垂下來的一束是一根柱子）"""
    c = rig.head('head') + [0, 0.1, -0.01]
    lines = [(s['bones'], np.array([rig.heads[i] for i in s['bones']] + [s['tail']])) for s in rig.springs if s['kind'] == 'hair']
    for m in locks:
        ball = unit((m.p - c) / [1, 1.15, 1])
        for bones, line in lines:
            k = m.w[:, bones].sum(1)[:, None]
            if k.max() < 0.3 or len(line) < 3:
                continue
            y = np.clip(m.p[:, 1], line[:, 1].min(), line[:, 1].max())
            o = np.argsort(line[:, 1])
            axis = np.stack([np.interp(y, line[o, 1], line[o, j]) for j in range(3)], 1)
            side = unit(m.p - axis + ball * 0.01)
            ball = unit(ball * (1 - k) + side * k)
        m.n = unit(m.n * keep + ball * (1 - keep))


def hands(base, atlas, room, more=0.35):
    """露出來的手（手腕以下）"""
    m = only(base.rig, base.parts['Body'], ARMS[2:], more)
    atlas.room('hands', *room)
    return crop(atlas, 'hands', base.skins['Body'], m).tag(SKIN, 0.7)


def neck(base, atlas, room, low):
    """脖子：`low` 以上"""
    m = without(base.rig, base.parts['Body'], ARMS, 0.6)
    m = m.pick((m.p[:, 1][m.f] > low).all(1))
    atlas.room('neck', *room)
    return crop(atlas, 'neck', base.skins['Body'], m).tag(SKIN, 0.7)


def legs(base, top, low=0.06):
    """兩條腿（到腰），重新攤開：u 是繞一圈（0.5 是正前方）、v 是從上到下。左右腿各用貼圖的一半"""
    body = without(base.rig, base.parts['Body'], ARMS, 0.5)
    body = body.pick((body.p[:, 1][body.f] < top).all(1) & (body.p[:, 1][body.f] > low).any(1))
    out = []
    rig = base.rig
    for s, sign in (('L', 1), ('R', -1)):
        x = body.p[:, 0] * sign
        half = body.pick((x[body.f].mean(1) >= 0))
        y = half.p[:, 1]
        line = [rig.head(f'{b}{s}') for b in ('thigh', 'shin', 'foot')]
        ys = np.array([p[1] for p in line])[::-1]
        c = np.stack([np.interp(y, ys, np.array([p[k] for p in line])[::-1]) for k in (0, 2)], 1)
        u = (np.arctan2((half.p[:, 0] - c[:, 0]) * sign, half.p[:, 2] - c[:, 1]) / TAU + 0.5) % 1
        half, u = split(half, u)
        v = (top - half.p[:, 1]) / (top - low)
        # 接縫多出來的那一截收回 0～1
        half.uv = np.stack([np.clip(u, 0, 1.08) / 1.08, np.clip(v, 0, 1)], 1)
        out.append(half)
    return out


def leg_line(rig, side='L'):
    """腿的中心線：高度 → (x, z)"""
    pts = [rig.head(f'{b}{side}') for b in ('thigh', 'shin', 'foot')]
    ys = np.array([p[1] for p in pts])[::-1]
    return lambda y: (np.interp(y, ys, [p[0] for p in pts][::-1]), np.interp(y, ys, [p[2] for p in pts][::-1]))


def arm(rig, s='L'):
    """手臂的中心線：每個點離肩膀多遠（公尺）、離中心線多遠的向量"""
    pts = np.array([rig.head(f'{b}{s}') for b in ('upper', 'fore', 'hand', 'mid')] if f'mid{s}' in rig else [rig.head(f'{b}{s}') for b in ('upper', 'fore', 'hand')])
    step = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])

    def project(p):
        best, out, where = np.full(len(p), np.inf), np.zeros((len(p), 3)), np.zeros(len(p))
        for i in range(len(pts) - 1):
            d = pts[i + 1] - pts[i]
            t = ((p - pts[i]) @ d) / (d @ d)
            t = np.clip(t, -0.4 if i == 0 else 0, 2 if i == len(pts) - 2 else 1)
            q = pts[i] + t[:, None] * d
            e = np.linalg.norm(p - q, axis=1)
            k = e < best
            best[k], out[k], where[k] = e[k], (p - q)[k], (step[i] + t * (step[i + 1] - step[i]))[k]
        return where, out

    return project, lambda x: np.stack([np.interp(x, step, pts[:, j]) for j in range(3)], -1)


def around(skin, centre, ys, gap, nu=32, soft=1, shape=None, us=None):
    """繞著身體的一圈布（腰帶、靴筒、領子）：每個高度往外打線量出身體多粗，再加上 `gap`。
    `centre(y)` 是中心的 (x, z)；`gap` 是數字或 `gap(u, v)`；`shape(u, v)` 可以把高度往上往下挪。u = 0.5 是正前方"""
    us = np.linspace(0, 1, nu + 1) if us is None else us
    ys = np.asarray(ys, float)
    vs = np.linspace(0, 1, len(ys))
    full = abs(us[0]) < 1e-6 and abs(us[-1] - 1) < 1e-6

    def fn(u, v):
        p = np.zeros(u.shape + (3,))
        r = np.zeros(u.shape)
        y = np.interp(v, vs, ys)
        if shape is not None:
            y = y + shape(u, v)
        for i in np.ndindex(u.shape):
            cx, cz = centre(y[i])
            a = (u[i] - 0.5) * TAU
            r[i] = skin.reach((cx, y[i], cz), (math.sin(a), 0, math.cos(a)))
        for _ in range(soft):
            if full:
                q = np.concatenate([r[:, -2:-1], r, r[:, 1:2]], 1)
            else:
                q = np.concatenate([r[:, :1], r, r[:, -1:]], 1)
            r = np.maximum(r, (q[:, :-2] + q[:, 1:-1] * 2 + q[:, 2:]) / 4)
        r = r + (gap(u, v) if callable(gap) else gap)
        for i in np.ndindex(u.shape):
            cx, cz = centre(y[i])
            a = (u[i] - 0.5) * TAU
            p[i] = (cx + math.sin(a) * r[i], y[i], cz + math.cos(a) * r[i])
        if full:
            p[:, -1] = p[:, 0]
        return p

    return grid(nu, len(ys) - 1, fn, us=us, vs=vs)


def bead(centre, r, n=8, squash=1.0):
    """小圓珠、寶石的底座"""
    m = grid(n, n // 2, lambda u, v: np.stack([np.sin(v * math.pi) * np.sin(u * TAU), np.cos(v * math.pi), np.sin(v * math.pi) * np.cos(u * TAU)], -1))
    m.p = m.p * [r, r * squash, r] + centre
    m.uv = m.uv * 0.8 + 0.1
    return m


def lathe(profile, n=14, at=(0, 0, 0)):
    """繞著 y 軸轉一圈的東西（法杖的節、鈴鐺）：`profile` 是由上到下的 (半徑, 高度)"""
    q = np.asarray(profile, float)
    k = np.linspace(0, 1, len(q))
    m = grid(n, len(q) - 1, lambda u, v: np.stack([np.interp(v, k, q[:, 0]) * np.sin(u * TAU), np.interp(v, k, q[:, 1]), np.interp(v, k, q[:, 0]) * np.cos(u * TAU)], -1), vs=k)
    m.p = m.p + np.asarray(at, float)
    return m


def crystal(r, h, sides=6, waist=0.55, tip=0.0):
    """一顆長長的水晶（稜角分明）：中心在原點"""
    a = np.arange(sides) / sides * TAU
    ring = lambda rr, y, off=0.0: np.stack([np.sin(a + off) * rr, np.full(sides, y), np.cos(a + off) * rr], 1)
    rows = [ring(r * 0.62, h * 0.24), ring(r, h * 0.05), ring(r * 0.86, -h * 0.12)]
    top, bottom = np.array([[0, h * 0.5, 0]]), np.array([[0, -h * 0.5, 0]])
    p = np.concatenate([top, *rows, bottom])
    f = []
    for i in range(sides):
        j = (i + 1) % sides
        f.append((0, 1 + i, 1 + j))
        for k in range(2):
            o = 1 + k * sides
            f += [(o + i, o + sides + i, o + j), (o + j, o + sides + i, o + sides + j)]
        o = 1 + 2 * sides
        f.append((len(p) - 1, o + j, o + i))
    m = Mesh(p, np.array(f))
    m.uv[:] = 0.5
    return m.normals(crease=12)


def upright(m):
    """貼圖從下面到上面（水晶、羽毛：v 是 0 在根部、1 在尖端）"""
    y = m.p[:, 1]
    m.uv = np.stack([np.full(len(y), 0.5), (y - y.min()) / max(y.max() - y.min(), 1e-6)], 1)
    return m


def shards(spec, sides=6):
    """一叢水晶：`spec` 是 (根的位置, 往哪個方向, 粗細, 長度)…。根部有兩成埋在底座裡"""
    out = []
    for at, way, r, h in spec:
        m = upright(crystal(r, h, sides))
        d = unit(np.asarray(way, float))
        side = unit(np.cross(d, [0.13, 0.2, 0.97]))
        m.move(np.stack([side, d, np.cross(side, d)], 1), np.asarray(at, float) + d * h * 0.3)
        out.append(m)
    return join(*out)


def flake(r, thick=0.05, rich=2, sides=4, hub=0.16):
    """立體的雪花（xy 平面上，正面朝 z）：六根枝，每根有 `rich` 對小枝"""
    out = []
    for k in range(6):
        a = k * math.pi / 3
        d, s = np.array([math.sin(a), math.cos(a), 0]), np.array([math.cos(a), -math.sin(a), 0])
        out.append(tube([d * 0, d * r * 0.6, d * r * 0.9, d * r], np.array([1, 0.9, 0.75, 0.1]) * r * thick, sides, up=(0, 0, 1)))
        for i in range(rich):
            o, b = d * r * (0.46 + 0.27 * i), r * (0.32 - 0.11 * i)
            for q in (-1, 1):
                e = d * 0.55 + s * q * 0.83
                out.append(tube([o, o + e * b * 0.7, o + e * b], np.array([0.8, 0.7, 0.1]) * r * thick, sides, up=(0, 0, 1), caps=False))
    if hub:
        out.append(bead((0, 0, 0), r * hub, 6, 1).move(scale=[1, 1, 0.5]))
    return join(*out)


def fur(path, radius, length, count, closed=False, seed=1, sag=0.35, lean=0.5, fat=0.4, flow=0.0, sides=8):
    """毛領、毛邊：沿著線長出一撮一撮往外翹的毛，`flow` 是整排順著線的方向倒。明暗照整條的形狀算，看起來才是蓬鬆的一團。
    貼圖的 v 是從毛根到毛尖"""
    path = np.asarray(path, float)
    n = len(path)
    if closed:
        path = np.concatenate([path, path[:1]])
        n += 1
    rr = np.broadcast_to(np.asarray(radius, float), (n,))
    t, side, top = frames(path)
    core = tube(path[:-1] if closed else path, rr * 0.95, sides, closed=closed)
    core.uv[:] = [0.5, 0.3]
    r = np.random.default_rng(seed)
    step = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    p, f, nor, v = [], [], [], []
    for i in range(count):
        k = (i + r.random()) / count
        x = np.interp(k * step[-1], step, np.arange(n))
        j, w = min(int(x), n - 2), x - min(int(x), n - 2)
        c, a, s, u = (lerp(q[j], q[j + 1], w) for q in (path, t, side, top))
        size = lerp(rr[j], rr[j + 1], w)
        phi = i * 2.39996 + r.random() * 0.8
        d = unit(s * math.cos(phi) + u * math.sin(phi))
        way = unit(d + a * ((r.random() * 2 - 1) * lean + flow) + np.array([0, -sag, 0]) + (r.random(3) - 0.5) * 0.3)
        long = length * (0.65 + 0.7 * r.random())
        b0 = unit(np.cross(way, a + d * 0.01))
        b1 = np.cross(way, b0)
        root = c + d * size * 0.8
        at = len(p)
        for q, (h, thin) in enumerate(((0.0, 1.0), (0.45, 0.85))):
            # 毛尖往下彎一點
            mid = root + way * long * h - np.array([0, 1, 0]) * sag * long * 0.4 * h * h
            for e in range(3):
                o = b0 * math.cos(e * TAU / 3 + phi) + b1 * math.sin(e * TAU / 3 + phi)
                p.append(mid + o * size * fat * thin), nor.append(unit(d + o * 0.25)), v.append(0.3 + 0.35 * q)
        p.append(root + way * long - np.array([0, 1, 0]) * sag * long * 0.4), nor.append(unit(d + way * 0.3)), v.append(1.0)
        for e in range(3):
            g = (e + 1) % 3
            f += [(at + e, at + g, at + 3 + e), (at + g, at + 3 + g, at + 3 + e), (at + 3 + e, at + 3 + g, at + 6)]
    hairs = Mesh(np.array(p), np.array(f), np.stack([np.full(len(p), 0.5), v], 1), None, np.array(nor))
    # 三角形要朝外
    a, b, c = (hairs.p[hairs.f[:, k]] for k in range(3))
    if (np.cross(b - a, c - a) * (hairs.n[hairs.f].mean(1))).sum(1).mean() < 0:
        hairs.f = hairs.f[:, ::-1]
    return join(core, hairs).tag(line=0.15)


def capelet(skin, opening=0.08, long=1.0, lift=0.009, nu=60, nv=7, folds=9, deep=0.007, back=0.0):
    """罩著肩膀的披肩：從正前方偏左繞到偏右，前面留一道 `opening`（佔一圈的幾分之幾）的縫。`long` 是多長（1 大約到手肘上面）"""
    k = np.array([0, 0.25, 0.5, 0.75, 1])
    curve = lambda v, r, y: np.stack([np.interp(v * long, k, r) + np.maximum(v * long - 1, 0) * (r[-1] - r[-2]) * 4, np.interp(v * long, k, y) + np.maximum(v * long - 1, 0) * (y[-1] - y[-2]) * 4], -1)

    def shape(s, v):
        a = (opening + (1 - 2 * opening) * s) * TAU
        c, sn = np.cos(a), np.sin(a)
        side = curve(v, (0.05, 0.1, 0.15, 0.185, 0.215), (1.315, 1.3, 1.245, 1.165, 1.085))
        front = curve(v, (0.04, 0.082, 0.118, 0.138, 0.15), (1.306, 1.262, 1.205, 1.14, 1.08))
        rear = curve(v * (1 + back), (0.056, 0.078, 0.09, 0.1, 0.112), (1.325, 1.285, 1.215, 1.135, 1.045))
        flat = np.where((c > 0)[..., None], front, rear)
        q = (sn**2)[..., None]
        ry = side * q + flat * (1 - q)
        r = 1 / np.sqrt((sn / side[..., 0]) ** 2 + (c / flat[..., 0]) ** 2) + deep * np.cos(s * TAU * folds) * v
        return np.stack([sn * r, ry[..., 1], -0.006 + c * r], -1)

    m = grid(nu, nv, shape)
    fit(m, skin, lift, rounds=8)
    return skin.dress(m, 8)


def boot(base, ys, gap, nu=22, shape=None):
    """左腳的靴筒（右腳用 `mirrored`）：`ys` 是由上到下的高度"""
    body = base.parts['Body']
    left = Skin(body.pick((body.p[:, 0][body.f] > 0).all(1)))
    return left.dress(around(left, leg_line(base.rig), ys, gap, nu=nu, shape=shape), 2)


def cuff(rig, sleeve, side='L', at=0.985, grow=1.0):
    """袖口那一圈：回傳圓周上的點（貼毛邊、金環用）。`sleeve` 的 v 是從肩膀到袖口"""
    k = share(rig, sleeve, (f'fore{side}', f'hand{side}')) > 0.5
    p = sleeve.p[k & (sleeve.uv[:, 1] > at - 0.02) & (sleeve.uv[:, 1] < at + 0.02)]
    c = p.mean(0)
    d = unit(rig.head(f'hand{side}') - rig.head(f'fore{side}'))
    q = p - c
    r = np.linalg.norm(q - np.outer(q @ d, d), axis=1).mean() * grow
    s = unit(np.cross(d, [0, 0, 1.0]))
    a = np.arange(16) / 16 * TAU
    return c + (np.outer(np.cos(a), s) + np.outer(np.sin(a), np.cross(d, s))) * r


def gemstone(atlas, name, dark, mid, light, glow=0.3):
    """寶石：上亮下暗，每一個切面深淺不同。回傳貼上去的函式"""
    p = Paint(64, 128)
    p.rect(0, 0, 1, 1, [(0, light), (0.35, mid), (1, dark)], metal=0.25, glow=glow)
    p.rect(0, 0, 0.34, 1, [(0, 0xFFFFFF, 0.55), (0.5, light, 0.5), (1, mid, 0.5)], metal=0.25, glow=glow * 2)
    p.rect(0.67, 0, 0.33, 1, [(0, mid, 0.7), (0.6, dark, 0.8), (1, dark, 1)], metal=0.25, glow=glow * 0.5)
    atlas.room(name, 32, 64)
    Fabric(p).into(atlas, name)

    def apply(m, line=0.5):
        if m.n is None:
            m.normals()
        y = m.p[:, 1]
        turned = np.round(np.arctan2(m.n[:, 0], m.n[:, 2]) / TAU * 6).astype(int) % 3
        m.uv = np.stack([np.array([0.16, 0.5, 0.84])[turned], 1 - (y - y.min()) / max(y.max() - y.min(), 1e-6)], 1)
        return atlas.place(m, name).tag(line=line)

    return apply


def palette(atlas, name, room, colors):
    """純色的小格子（金屬、皮革、珠子）：一格一個材質。回傳 {名字: 貼上去的函式}"""
    w, h = room
    n = len(colors)
    p = Paint(w * 2, h * 2, None)
    out = {}
    for i, (key, spec) in enumerate(colors.items()):
        color, metal, glow = (*spec, 0, 0)[:3]
        a, b = i / n, 1 / n
        if metal:
            # 金屬：上亮下暗，中間一道亮
            hi, lo = [min(1, c * 1.35 + 0.12) for c in _rgb(color)], [c * 0.5 for c in _rgb(color)]
            p.rect(0, a, 1, b, [(0, hi), (0.45, _rgb(color)), (1, lo)], metal=metal, glow=glow, box=(0, 0, 1, 0))
        else:
            p.rect(0, a, 1, b, color, metal=metal, glow=glow)
        out[key] = (i / n + 0.15 / n, (i + 0.85) / n)
    atlas.room(name, *room)
    Fabric(p).into(atlas, name)

    def apply(m, key, line=None):
        """`m` 的 u 變成格子裡的左右（亮到暗），整塊用同一種材質"""
        lo, hi = out[key]
        u = np.clip(m.uv[:, 0], 0, 1)
        # 繞一圈的：0 和 1 要接得起來
        m.uv = np.stack([0.5 - 0.45 * np.cos(u * TAU), lerp(lo, hi, np.clip(m.uv[:, 1], 0, 1))], 1)
        atlas.place(m, name)
        if line is not None:
            m.tag(line=line)
        return m

    return apply


def _rgb(c):
    return ((c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255) if isinstance(c, int) else tuple(c)


def fold_light(image):
    """原本的白衣服上畫好的皺褶：變成 0～1 的明暗"""
    a = np.asarray(image.convert('RGB')).astype(float) / 255
    l = luma(a)
    return np.clip((l - 0.42) / 0.5, 0, 1)


def dress(base):
    """底模的洋裝：上半身和袖子（裙子另外做）"""
    m = base.parts['Tops']
    v = m.uv[:, 1][m.f]
    u = m.uv[:, 0][m.f]
    skirt = v.min(1) > 0.525
    bow = (v.max(1) < 0.25) & (u.min(1) > 0.32) & (u.max(1) < 0.68)
    return m.pick(~skirt & ~bow)


def bumpers(rig, fat=1.0):
    """身體上會把布和頭髮推開的膠囊；`fat` 是腿要多粗（穿寬褲子的）"""
    out = []
    for s in 'LR':
        h, k, f = (rig.head(f'{x}{s}').tolist() for x in ('thigh', 'shin', 'foot'))
        out.append([f'thigh{s}', h, k, 0.072 * fat, 'skirt'])
        out.append([f'shin{s}', k, f, 0.05 * fat, 'skirt'])
        u, e = rig.head(f'upper{s}').tolist(), rig.head(f'fore{s}').tolist()
        out.append([f'upper{s}', u, e, 0.05, 'hair'])
    c = rig.head('chest')
    out.append(['chest', [0, float(c[1]), 0.02], [0, float(c[1]) + 0.13, 0.02], 0.115, 'hair'])
    return out
