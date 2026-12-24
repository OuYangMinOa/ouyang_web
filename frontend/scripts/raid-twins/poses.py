"""姿勢：一個姿勢是一張表（腰在哪、怎麼轉、手伸去哪裡、看哪裡…），每一招是幾個姿勢排成的時間軸。"""
import math

import numpy as np

from figure import about, euler, lerp, smooth, turn, unit
from stage import WELL, V  # noqa: F401

PI = math.pi

#: 一尊立在空中時的樣子（還沒偏左偏右）
BASE = dict(
    waist=(0, 12.0, -1.0), yaw=0.0, pitch=0.0, roll=0.0, size=12.0,
    spine=(0, 0, 0), chest=(0, 0, 0), eye=(0, 6, 40), limit=1.0, tilt=0.0,
    L=(6.4, 14.5, 3.0), Lpole=(0.3, -1.0, -0.5), Lf=(0.9, 0.1, 0.4), Lp=(0.0, -0.3, 1.0), Lc=0.2, Ls=0.6, Lx=0.0,
    R=(-6.4, 14.5, 3.0), Rpole=(-0.3, -1.0, -0.5), Rf=(-0.9, 0.1, 0.4), Rp=(0.0, -0.3, 1.0), Rc=0.2, Rs=0.6, Rx=0.0,
    blink=0.0, angry=0.0, sorrow=0.0, mouth=0.0, open=0.0, flare=0.0, spin=0.0, glow=1.0,
    hair=(1.0, 0.16, 0, 0, 0), bulge=1.0, turn=0.0, end=(0.0, -2.2, 0.0),
)  # fmt: skip


def pose(base=None, **k):
    p = dict(BASE if base is None else base)
    p.update(k)
    return p


def mirror(p):
    """左右對調"""
    q = dict(p)
    flip = lambda v: (-v[0], *v[1:])
    for k in ('waist', 'eye', 'end'):
        q[k] = flip(p[k])
    for k in ('yaw', 'roll', 'tilt', 'spin'):
        q[k] = -p[k]
    for k in ('spine', 'chest'):
        q[k] = (-p[k][0], p[k][1], -p[k][2])
    for k in ('', 'pole', 'f', 'p'):
        q['L' + k], q['R' + k] = flip(p['R' + k]), flip(p['L' + k])
    for k in ('c', 's', 'x'):
        q['L' + k], q['R' + k] = p['R' + k], p['L' + k]
    h = p['hair']
    q['hair'] = (h[0], h[1], -h[2], h[3], h[4])
    return q


def blend(a, b, k):
    return {n: tuple(lerp(np.asarray(a[n], float), np.asarray(b[n], float), k)) if isinstance(a[n], (tuple, list, np.ndarray)) else lerp(a[n], b[n], k) for n in a}


EASE = {
    'io': lambda u: u * u * (3 - 2 * u),
    'in': lambda u: u**2.6,
    'slam': lambda u: u**3.4,
    'out': lambda u: 1 - (1 - u) ** 2.4,
    'line': lambda u: u,
    'back': lambda u: 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2,
}


def track(keys, t):
    """時間軸：`keys` 是 [(時間, 姿勢, 怎麼過去)…]"""
    if t <= keys[0][0]:
        return keys[0][1]
    for (t0, a, *_), (t1, b, *e) in zip(keys, keys[1:]):
        if t <= t1:
            return blend(a, b, EASE[e[0] if e else 'io']((t - t0) / max(t1 - t0, 1e-6)))
    return keys[-1][1]


def curve(points, t):
    """一個數字（或一組）的時間軸：[(時間, 值, 怎麼過去)…]"""
    q = [(p[0], {'v': p[1]}, *(p[2:] or ('io',))) for p in points]
    return track(q, t)['v']


def ground(p):
    """頭髮、鎖鏈碰到地板和井緣就貼著"""
    r = np.hypot(p[..., 0], p[..., 2])
    low = np.where(r > WELL + 1.9, 0.10, np.where(r > WELL - 0.4, 0.78, -9.0))
    p = p.copy()
    p[..., 1] = np.maximum(p[..., 1], low)
    return p


def apply(f, p, t, settle):
    f.r = {}
    f.place(p['waist'], p['yaw'], p['pitch'], p['roll'], p['size'])
    f.r['spine'], f.r['chest'] = euler(*p['spine']), euler(*p['chest'])
    settle(f, t, float(p['open']), float(p['flare']), float(p['spin']))
    f.solve()
    # 手一定要碰到的時候（`Lx`、`Rx`）：手臂不夠長，整個身體跟過去
    long = np.linalg.norm(f.rig.head('foreL') - f.rig.head('upperL')) + np.linalg.norm(f.rig.head('handL') - f.rig.head('foreL'))
    for _ in range(2):
        for s in 'LR':
            if p[s + 'x'] > 0.001:
                v = np.asarray(p[s], float) - f.spot(f'upper{s}')
                l = np.linalg.norm(v)
                f.at[:3, 3] += v / l * max(0.0, l - long * f.size * 0.965) * p[s + 'x']
                f.solve()
    # 手舉高時肩膀跟著抬、往前伸時往前帶
    for s, sg in (('L', 1), ('R', -1)):
        i = f.rig['chest']
        m = f.m[i][:3, :3] / f.size
        d = m.T @ (np.asarray(p[s], float) - f.spot(f'upper{s}')) / f.size
        up, fw = np.clip(d[1] / 0.45, -0.4, 1), np.clip(d[2] / 0.45, -1, 1)
        f.r[f'shoulder{s}'] = turn((0, 0, 1), sg * (0.38 * max(up, 0) + 0.06 * min(up, 0))) @ turn((0, 1, 0), -sg * 0.28 * fw)
    f.gaze(p['eye'], p['limit'], roll=p['tilt'])
    for s in 'LR':
        f.reach(s, p[s], p[s + 'pole'], p[s + 'f'], p[s + 'p'])
        f.grip(s, p[s + 'c'], p[s + 's'])
    f.look['Blink'], f.look['Sorrow'], f.look['A'] = p['blink'], p['sorrow'], p['mouth']
    f.look['Angry'] = p['angry'] if f.name == 'shang' else max(0.35, p['angry'])
    h = p['hair']
    f.hair.stiff, f.hair.fall, f.hair.push = h[0], h[1], np.array(h[2:], float)
    for q, stiff, fall in ((f.__dict__.get('scarf'), 0.9, 0.18), (f.__dict__.get('cape'), 1.0, 0.45)):
        if q is not None:
            # 倒下時布也跟著鬆掉
            q.stiff, q.fall, q.push = stiff * min(1, h[0]), max(fall, h[1] * 0.8 if h[0] < 0.6 else fall), np.array(h[2:], float) * 0.5
    f.tail['bulge'], f.tail['turn'], f.tail['end'] = p['bulge'], p['turn'], np.array(p['end'], float)
    for x in f.live:
        if hasattr(x, 'avoid'):
            x.avoid = ground


# ───────────────────────── 站位 ─────────────────────────


def in_sky(side=0.0, high=12.5):
    """在天：立在祭壇上空，微微往前俯瞰。`side` 往旁邊挪"""
    return pose(waist=(side, high, -1.5), pitch=0.10, chest=(0, 0.06, 0), eye=(0, 2, 26), L=(side + 6.6, high + 2.6, 3.0), R=(side - 6.6, high + 2.6, 3.0))


def shang_down():
    """商落在祭壇上：仰躺在井緣，胸口拱起來、頭往後垂，長髮散在地上；胸口裂開，心露出來"""
    return pose(
        waist=(0, 2.0, 5.2), yaw=PI, pitch=-PI / 2 + 0.52, spine=(0, -0.30, 0), chest=(0, -0.42, 0), eye=(0, 2.0, 40), limit=1.25, tilt=0.10,
        L=(-7.2, 0.85, 12.6), Lpole=(-0.2, 1.0, -0.3), Lf=(-0.75, 0.0, 0.65), Lp=(0, 1, 0), Lc=0.34, Ls=0.4,
        R=(7.0, 0.85, 11.4), Rpole=(0.2, 1.0, -0.3), Rf=(0.85, 0.0, 0.35), Rp=(0, 1, 0), Rc=0.42, Rs=0.4,
        blink=1.0, sorrow=0.3, open=1.0, hair=(0.06, 1.0, 0, 0, 0.42), end=(0, -2.6, -1.0), bulge=0.4,
    )  # fmt: skip


def shen_down():
    """參落在祭壇上：像虎一樣伏在井緣，兩手撐地；三顆星浮在背上"""
    return pose(
        waist=(0, 2.3, 3.6), yaw=0.0, pitch=1.26, spine=(0, -0.30, 0), chest=(0, -0.42, 0), eye=(0, 2.2, 40), limit=1.1,
        L=(5.8, 0.95, 14.2), Lpole=(1.0, 0.8, -0.5), Lf=(0.25, -0.10, 1.0), Lp=(0, -1, 0), Lc=0.16, Ls=0.9,
        R=(-5.4, 0.95, 13.0), Rpole=(-1.0, 0.8, -0.5), Rf=(-0.35, -0.10, 1.0), Rp=(0, -1, 0), Rc=0.16, Rs=0.9,
        angry=0.7, open=1.0, hair=(0.7, 0.5, 0, 0, -0.1), end=(0, -2.6, -1.0), bulge=0.4,
    )  # fmt: skip


def meeting():
    """參商相見：兩尊都在天上，兩條星河捲在一起，中間兩隻手快要碰到"""
    a = pose(
        waist=(-4.3, 12.6, -1.5), yaw=0.30, pitch=0.05, roll=0.20, spine=(0.05, 0.05, -0.08), chest=(0.12, 0.05, -0.14), eye=(2, 3, 30), tilt=-0.12,
        L=(-0.75, 20.2, 2.6), Lpole=(0.2, -1.0, -0.2), Lf=(0.45, 0.85, 0.15), Lp=(0.95, -0.35, 0.2), Lc=0.12, Ls=0.5,
        R=(-10.6, 17.2, 3.0), Rpole=(0.0, -1.0, -0.6), Rf=(-0.75, 0.55, 0.35), Rp=(-0.1, 0.5, 1.0), Rc=0.22, Rs=0.8,
        turn=PI * 0.9, flare=0.10,
    )  # fmt: skip
    b = pose(
        waist=(4.3, 11.8, -1.0), yaw=-0.30, pitch=0.08, roll=-0.20, spine=(-0.05, 0.05, 0.08), chest=(-0.12, 0.05, 0.14), eye=(-2, 3, 30), tilt=0.12, angry=0.5,
        R=(0.75, 19.6, 3.0), Rpole=(-0.2, -1.0, -0.2), Rf=(-0.45, 0.85, 0.15), Rp=(-0.95, -0.35, 0.2), Rc=0.12, Rs=0.6,
        L=(10.4, 14.6, 4.6), Lpole=(0.0, -1.0, -0.6), Lf=(0.7, 0.25, 0.6), Lp=(0.1, 0.6, 0.9), Lc=0.30, Ls=0.9,
        turn=PI * 1.9, flare=0.10,
    )  # fmt: skip
    return a, b
