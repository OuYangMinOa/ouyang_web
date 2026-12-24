"""每一招的分鏡：兩尊星君怎麼動、玩家怎麼躲、特效什麼時候出來、鏡頭在哪裡。

一招是一個函式：先把特效做好，回傳（幾秒, 每一格要做的事）。時間和範圍照遊戲的規則（秒、公尺）。
"""
import math

import numpy as np

import fx
import stage
from figure import lerp, smooth, turn, unit
from fx import BLUE, GOLD, RED, ease
from poses import PI, curve, in_sky, meeting, mirror, pose, shang_down, shen_down, track
from stage import FIRE, ICE, camera

MOVES = {}
FPS = 30
#: 玩家跑多快、一次衝刺多遠多久（和遊戲 `spec.ts` 的 `MOVE` 一樣，影片裡躲得掉，遊戲裡才躲得掉）
SPEED, DASH, DASH_TIME = 7.6, 6.76, 0.26


def move(name, mood='both'):
    def keep(fn):
        MOVES[name] = (fn, mood)
        return fn

    return keep


class Party:
    """四個玩家：只出場的才顯示"""

    def __init__(self, heroes):
        self.h = heroes
        self.used = set()

    def __getattr__(self, name):
        h = self.__dict__['h'][name]
        self.used.add(name)
        return h

    def begin(self):
        self.used = set()

    def end(self):
        for n, h in self.h.items():
            h.show(n in self.used)


class Dash(fx.Trail):
    """閃避拖出來的光"""

    def __init__(self, name, color=ICE):
        super().__init__(name, color, rows=24, cols=3)

    def follow(self, t, x, z, on):
        self.at(t, (x, 0.15, z), (x, 1.75, z), on, keep_=0.22)


def yaw_to(a, b):
    return math.atan2(b[0] - a[0], b[1] - a[1])


def cam(t, keys, hits=()):
    """鏡頭的時間軸：[(時間, 位置, 看哪裡, 視角, 怎麼過去)…]"""
    at = curve([(k[0], k[1], *(k[4:] or ('io',))) for k in keys], t)
    to = curve([(k[0], k[2], *(k[4:] or ('io',))) for k in keys], t)
    fov = curve([(k[0], k[3], *(k[4:] or ('io',))) for k in keys], t)
    s = fx.shake(t, hits)
    camera(np.asarray(at) + s, np.asarray(to) + s * 0.6, fov)


def tilt(p, **k):
    """改幾個地方"""
    q = dict(p)
    q.update(k)
    return q


# ───────────────────────── 墜星 ─────────────────────────


@move('fall', 'fire')
def fall(d, hero):
    """商從天上頭下腳上砸下來：先是一個大圈，再一圈往外推的火（跳過去）；撐起來那幾秒胸口是開的"""
    T, hit = 5.2, 2.0
    at = np.array([1.5, 0, 17.5])
    zone = fx.Zone('fall', 'disc', RED, r=7.0)
    burst = fx.Burst('fall hit', FIRE, 7.0, rocks=60, sparks=320, seed=4, tall=1.3)
    ring = fx.Halo('fall ring', RED, high=1.5, thick=0.7)
    flame = fx.Meteor('fall flame', FIRE, 2.6, 5)
    ember = fx.Embers('fall ember', FIRE, 200, 34, 16)
    shots = fx.Bolts('fall shot', [(3.35 + i * 0.16, (7.5 - (i % 2) * 14.5, 1.5, 27.5), (0.3 * (i % 3 - 1), 5.6, 13.2), 58) for i in range(9)], ICE)
    up = pose(in_sky(0, 14.0), waist=(0, 14.0, -1), angry=0.4)
    high = pose(up, waist=(0, 21.5, -5), pitch=-0.35, spine=(0, -0.2, 0), chest=(0, -0.25, 0), L=(3.0, 30, -3), Lf=(0, 1, 0.1), Lp=(-1, 0, 0), R=(-3.0, 30, -3), Rf=(0, 1, 0.1), Rp=(1, 0, 0), Lpole=(1, 0, -0.5), Rpole=(-1, 0, -0.5), flare=0.3, eye=(0, 10, 30), hair=(0.8, 0.5, 0, -0.6, 0), bulge=1.2)
    over = pose(high, waist=(0.4, 24.0, 3.0), pitch=1.65, spine=(0, 0.15, 0), chest=(0, 0.1, 0), L=(2.0, 24, 14), R=(-1.4, 24, 14), Lf=(0, -0.2, 1), Rf=(0, -0.2, 1), Lp=(-0.4, -1, 0), Rp=(0.4, -1, 0), eye=(1.5, 0, 17), flare=-0.10, hair=(0.6, 0.0, 0, 1.0, -1.2), bulge=0.3, end=(0, -2.2, 0))
    down = pose(over, waist=(1.3, 9.5, 12.0), pitch=2.45, L=(3.0, 1.0, 18.5), R=(0.2, 1.0, 18.5), Lf=(0.1, -0.9, 0.5), Rf=(-0.1, -0.9, 0.5), hair=(0.4, -0.2, 0, 1.6, -1.0))
    low = pose(shen_down(), waist=(1.0, 3.0, 9.5), pitch=1.15, L=(7.0, 0.9, 17.2), R=(-4.8, 0.9, 16.4), eye=(1, 0, 30), angry=0.0, sorrow=0.5, blink=0.4, open=0.0, hair=(0.5, 0.6, 0, 0, 0.2), flare=0.25)
    rest = pose(low, waist=(0.8, 3.6, 8.2), pitch=0.95, chest=(0, -0.62, 0), eye=(2, 6, 34), open=1.0, blink=0.1, sorrow=0.4)
    keys = [(0.0, up), (0.75, high, 'out'), (1.35, over, 'io'), (hit, down, 'slam'), (hit + 0.10, low, 'out'), (2.9, low), (3.5, rest, 'io'), (T, tilt(rest, waist=(0.8, 3.75, 8.1)))]
    lie = shen_down()

    def frame(t):
        d.at(t, track(keys, t), tilt(lie, open=0.0, waist=(-3.5, 1.4, -4.5), L=(1.2, 0.9, 5.0), R=(-9.0, 0.9, 4.0), angry=0.4), dt=1 / FPS)
        zone.at(t, 0.45, hit, at[0], at[2])
        burst.at(t - hit, at)
        r = 7.0 + 14.0 * (t - hit)
        ring.at(r, 0 if t < hit or r > 34 else 1.15 * (1 - ease((r - 26) / 8)), at[0], at[2])
        head = d.a.spot('head')
        flame.rock.show(False)
        if flame.tail.show(1.5 < t < hit):
            w = unit(d.a.spot('hips') - head)
            x = unit(np.cross(w, [0.1, 0.1, 1.0]))
            flame.tail.put(head + w * 2.2, np.stack([x, w, np.cross(x, w)], 1), 2.2 * ease((t - 1.5) / 0.35))
        ember.at(t, 1.0)
        shots.at(t)
        # 炎術士和霜語者：先往外跑，再跳過那一圈火
        for n, x0, x1, z0, tj in (('pyro', -1.0, -7.0, 21.0, 0.0), ('cryo', 4.0, 8.5, 20.0, 0.05)):
            h = getattr(hero, n)
            run = float(np.clip((t - 0.72) / (8.5 / SPEED), 0, 1))
            x, z = lerp(x0, x1, run), lerp(z0, 27.0, run)
            dist = math.hypot(x - at[0], z - at[2])
            j0 = hit + (dist - 7.0) / 14.0 - 0.33 + tj
            if 0 < run < 1:
                h.run(x, z, yaw_to((x0, z0), (x1, 27.0)), run * 8.5)
            elif j0 < t < j0 + 0.66:
                h.jump(x, z, yaw_to((x, z), (at[0], at[2])), (t - j0) / 0.66, 1.9, look=(1, 5, 14))
            else:
                h.stand(x, z, (1, 5, 14), t=t, staff=(0.1, 0.9, 0.5) if t > 3.2 else (0.1, 1, 0.2), right=(0.28, 1.35, 0.5) if t > 3.2 else (0.3, 1.25, 0.3))
        cam(t, [(0, (4.5, 2.0, 34), (0.6, 11.0, 0), 56), (1.3, (4.5, 1.6, 34), (0.6, 14.5, 4), 62), (hit, (4.0, 2.2, 35.5), (1.0, 6.0, 12), 58, 'in'), (3.3, (2.5, 2.4, 33.5), (0.8, 5.2, 10), 50), (T, (0.5, 2.4, 30.5), (0.6, 5.6, 9), 46)], [(hit, 2.2)])

    return T, frame


# ───────────────────────── 交掌 ─────────────────────────


@move('palms', 'ice')
def palms(d, hero):
    """參左右交替拍下來：金環縮到掌心的那一刻往裡面閃，掌甲就會裂開；最後兩掌一起，震出一圈冰"""
    T = 4.9
    hits = [(1.15, 'R', (-5.0, 13.2)), (2.05, 'L', (5.0, 13.6)), (3.35, 'both', (0.0, 13.0))]
    R0 = 5.5
    zones = [fx.Zone(f'palm{i}', 'disc', BLUE, r=R0 if s != 'both' else 7.0) for i, (_, s, _) in enumerate(hits)]
    rings = [fx.Halo(f'palm gold{i}', GOLD, high=0.9, thick=0.35) for i in range(2)]
    bursts = [fx.Burst(f'palm hit{i}', ICE, 5.0 if i < 2 else 6.5, rocks=34, sparks=200, seed=10 + i) for i in range(3)]
    wave = fx.Halo('palm wave', BLUE, high=1.5, thick=0.7)
    broke = fx.Spray('palm broke', GOLD, 220, (5, 20), size=(0.06, 0.20), seed=3, power=7)
    flash = fx.Halo('palm broke ring', GOLD, high=2.6, thick=0.5)
    spark = fx.Star('palm broke star', GOLD)
    trail = Dash('storm dash', ICE)
    ice = fx.Crystals('palm ice', [((x + 2.6 * math.sin(a), 0, z + 2.6 * math.cos(a)), 1.1 + 0.9 * (k % 3), 0.32 + 0.1 * (k % 2), a, 0.55, th + 0.02 * k) for th, s, (x, z) in hits[:2] for k, a in enumerate(np.linspace(0, 2 * PI, 10)[:-1])], ICE, seed=4)
    ember = fx.Embers('palm ember', ICE, 160, 34, 14)
    air = pose(waist=(0, 9.6, 0.5), pitch=0.35, chest=(0, 0.1, 0), eye=(0, 1, 20), angry=0.6, L=(6.6, 11.5, 4.5), R=(-6.6, 11.5, 4.5), Lc=0.35, Rc=0.35, Ls=0.9, Rs=0.9, Lpole=(1, -0.6, -0.5), Rpole=(-1, -0.6, -0.5))
    up_r = pose(air, waist=(0.8, 10.4, 0.0), yaw=-0.42, pitch=0.12, roll=-0.10, R=(-5.6, 20.0, 1.0), Rf=(-0.1, 1, 0.15), Rp=(0.1, 0, 1), Rpole=(-1, 0, -0.4), L=(6.4, 9.5, 6.0), flare=0.08)
    hit_r = pose(air, waist=(-0.8, 6.0, 6.5), yaw=0.34, pitch=1.0, roll=0.16, R=(-5.0, 1.15, 12.2), Rf=(-0.2, -0.12, 1), Rp=(0, -1, 0), Rx=1.0, Rpole=(-1, 0.7, -0.3), L=(5.5, 9.5, 6.0), Lpole=(1, 0.2, -1), Rc=0.05, flare=0.22, eye=(-4, 0, 18), hair=(0.8, 0.1, 0, 0.6, -0.6))
    up_l, hit_l = mirror(up_r), tilt(mirror(hit_r), L=(5.0, 1.15, 12.6))
    up_2 = pose(air, waist=(0, 12.0, -0.5), pitch=-0.12, chest=(0, -0.15, 0), L=(4.2, 21.6, 0.0), R=(-4.2, 21.6, 0.0), Lf=(0.1, 1, 0.1), Rf=(-0.1, 1, 0.1), Lp=(-0.2, 0, 1), Rp=(0.2, 0, 1), Lpole=(1, 0, -0.4), Rpole=(-1, 0, -0.4), flare=0.1)
    hit_2 = pose(air, waist=(0, 5.2, 7.0), pitch=1.12, L=(2.6, 1.15, 12.4), R=(-2.6, 1.15, 12.4), Lf=(0.15, -0.1, 1), Rf=(-0.15, -0.1, 1), Lp=(0, -1, 0), Rp=(0, -1, 0), Lx=0.6, Rx=0.6, Lpole=(1, 0.6, -0.3), Rpole=(-1, 0.6, -0.3), Lc=0.05, Rc=0.05, flare=0.25, eye=(0, 1, 26), hair=(0.8, 0.1, 0, 0.6, -0.6))
    keys = [(0, air), (0.72, up_r, 'out'), (0.95, up_r), (1.15, hit_r, 'slam'), (1.34, hit_r), (1.72, up_l, 'io'), (1.86, up_l), (2.05, hit_l, 'slam'), (2.35, hit_l), (2.95, up_2, 'io'), (3.12, up_2), (3.35, hit_2, 'slam'), (3.9, hit_2), (T, tilt(hit_2, waist=(0, 6.6, 5.4), pitch=0.85, Lx=0.2, Rx=0.2, eye=(0, 3, 30)), 'io')]
    lie = shang_down()

    def frame(t):
        d.at(t, tilt(lie, waist=(0, 1.6, -4.2), L=(-7.0, 0.85, 3.4), R=(7.0, 0.85, 2.4), open=0.0), track(keys, t), dt=1 / FPS)
        for i, (th, _, (x, z)) in enumerate(hits):
            zones[i].at(t, th - (1.05 if i < 2 else 1.1), th, x, z)
            bursts[i].at(t - th, np.array([x, 0, z]))
            if i < 2:
                k = (t - th + 0.95) / 0.95
                rings[i].at(lerp(13.0, R0 * 0.62, np.clip(k, 0, 1) ** 0.8), ease(k * 4) * (1 if t < th else max(0, 1 - (t - th) / 0.12)) if k > 0 else 0, x, z)
        r = 5.0 + 14 * (t - 3.35)
        wave.at(r, 0 if t < 3.35 or r > 32 else 1.1 * (1 - ease((r - 22) / 10)), 0, 13.0)
        x2, z2 = hits[1][2]
        broke.at(t - 2.24, (x2, 1.9, z2 - 0.6))
        k = (t - 2.24) / 0.55
        flash.at(1.5 + 7.5 * (1 - (1 - np.clip(k, 0, 1)) ** 2), 0 if k < 0 or k > 1 else (1 - k) * 1.5, x2, z2)
        spark.at((x2, 2.4, z2 - 0.4), 1.5 * math.exp(-max(0, k) * 2), 0 if k < 0 or k > 1.6 else 1 - ease(k / 1.6), t * 3)
        ice.at(t, gone=3.0)
        ember.at(t)
        # 雷行者：第二掌落下的那一刻往掌心閃過去
        a, b = np.array([7.3, 19.55]), np.array([0.92, 17.3])
        go = np.clip((t - 1.93) / DASH_TIME, 0, 1)
        p = lerp(a, b, go)
        if t < 1.93:
            q = ease(t / 1.5)
            p = lerp(np.array([3.5, 21.5]), a, q)
            h = hero.storm.run(*p, yaw_to((3.5, 21.5), a), q * 4.3, look=(4, 8, 12)) if 0.1 < t < 1.4 else hero.storm.stand(*p, (4, 8, 12), t=t)
        elif go < 1:
            hero.storm.dash(*p, yaw_to(a, b), go, look=(0, 4, 12))
        else:
            # 打完就往外跑：最後兩掌的圈比較大
            c = np.array([4.6, 20.4])
            far = float(np.linalg.norm(c - b))
            q = np.clip((t - 2.6) * SPEED / far, 0, 1)
            p = lerp(b, c, q)
            j0 = 3.35 + (math.hypot(c[0], c[1] - 13.0) - 5.0) / 14 - 0.28
            if 0 < q < 1:
                hero.storm.run(*p, yaw_to(b, c), q * far)
            elif j0 < t < j0 + 0.62:
                hero.storm.jump(*p, yaw_to(p, (0, 12)), (t - j0) / 0.62, 1.8, look=(0, 6, 10))
            else:
                hero.storm.stand(*p, (0, 6, 10), t=t, right=(0.3, 1.4, 0.45), staff=(0.1, 0.6, 0.8))
        trail.follow(t, *p, 1.0 if 1.9 < t < 2.3 else 0.0)
        z0 = 25.0
        j0 = 3.35 + (math.hypot(-6.5, z0 - 13.0) - 5.0) / 14 - 0.28
        if j0 < t < j0 + 0.62:
            hero.lumen.jump(-6.5, z0, 2.7, (t - j0) / 0.62, 1.8, look=(0, 6, 10))
        else:
            hero.lumen.stand(-6.5, z0, (0, 8, 8), t=t, right=(0.28, 1.45, 0.35), left=(-0.45, 1.5, 0.35))
        cam(t, [(0, (-1.5, 2.2, 32), (0, 9.2, 4), 54), (1.0, (-1.5, 2.0, 31), (-0.6, 9.4, 5), 54), (2.0, (0.8, 2.0, 30), (0.8, 7.6, 7), 52), (3.0, (0.6, 2.0, 31), (0, 9.8, 4), 56), (3.5, (0, 2.4, 33), (0, 6.6, 8), 54, 'out'), (T, (0, 2.4, 32), (0, 6.2, 8), 52)], [(1.15, 1.2), (2.05, 1.2), (3.35, 2.0)])

    return T, frame


# ───────────────────────── 流火 ─────────────────────────


@move('meteors', 'fire')
def meteors(d, hero):
    """七月流火：一排一排的火雨由東往西掃過去，跟著空檔走"""
    T = 4.9
    rows = []
    for i in range(6):
        x = 21 - i * 8.2
        for j in range(3):
            z = 15.5 + j * 8.6 + (4.3 if i % 2 else 0.0)
            if z < 35:
                rows.append((1.35 + i * 0.42 + j * 0.07, x + 0.8 * math.sin(i * 3 + j * 5), z))
    zones = [fx.Zone(f'met{i}', 'disc', RED, r=4.2) for i in range(len(rows))]
    stones = [fx.Meteor(f'met stone{i}', FIRE, 1.15, i) for i in range(len(rows))]
    bursts = [fx.Burst(f'met hit{i}', FIRE, 4.0, rocks=16, sparks=90, seed=30 + i, dust=i % 2 == 0, light=True) for i in range(len(rows))]
    far = [fx.Meteor(f'met far{i}', FIRE, 0.8, 50 + i) for i in range(10)]
    rng = np.random.default_rng(4)
    fars = [(rng.random() * 4.4 + 0.3, rng.random() * 70 - 25, -10 - rng.random() * 28) for _ in far]
    ember = fx.Embers('met ember', FIRE, 220, 36, 18)
    calm = pose(in_sky(0, 13.2), angry=0.4)
    raised = pose(calm, waist=(0, 14.4, -2.5), pitch=-0.10, chest=(0, -0.16, 0), L=(5.0, 23.6, -1.0), R=(-5.0, 23.6, -1.0), Lf=(0.25, 1, 0.1), Rf=(-0.25, 1, 0.1), Lp=(-0.7, 0, 0.6), Rp=(0.7, 0, 0.6), Lpole=(1, 0, -0.3), Rpole=(-1, 0, -0.3), eye=(0, 24, 20), flare=0.16, mouth=0.3, spin=0.6)
    order = pose(calm, waist=(0, 12.8, -0.5), pitch=0.26, L=(6.8, 13.2, 5.4), R=(-6.4, 17.0, 5.0), Lf=(0.6, -0.35, 0.8), Lp=(0.1, -1, 0.1), Rf=(-0.3, 0.4, 1), Rp=(0, -0.8, 0.6), eye=(0, 0, 24), flare=0.2, spin=1.6, mouth=0.15)
    sweep = pose(order, waist=(0.8, 13.0, -0.5), yaw=-0.30, L=(4.4, 16.6, 6.2), R=(-8.0, 13.6, 3.4), Rf=(-1, -0.2, 0.3), eye=(-10, 0, 24), spin=2.8)
    keys = [(0, calm), (0.85, raised, 'out'), (1.1, raised), (1.42, order, 'in'), (3.6, sweep, 'io'), (T, tilt(sweep, spin=3.6, waist=(0.8, 13.3, -0.8)))]

    def frame(t):
        d.at(t, track(keys, t), tilt(shen_down(), open=1.0), dt=1 / FPS)
        for (th, x, z), a, b, c in zip(rows, zones, stones, bursts):
            a.at(t, th - 1.05, th, x, z)
            b.at(t - th, (x + 15, 34, z - 24), (x, 0, z), fall=0.62)
            c.at(t - th, np.array([x, 0, z]))
        for (th, x, z), m in zip(fars, far):
            m.at(t - th, (x + 20, 44, z - 20), (x, -14, z), fall=1.1)
        ember.at(t)
        # 炎術士從空檔穿過去，聖詠者跟在後面
        path = [(0, 2.5, 27.0), (0.9, 2.5, 27.0), (1.67, 8.3, 26.5), (1.92, 8.3, 26.5), (2.67, 13.4, 24.0), (T, 13.4, 23.9)]
        for n, off, q in (('pyro', (0, 0), path), ('lumen', (0.4, 0.6), [(0, -4.6, 29.5), (1.75, -4.6, 29.5), (2.66, 2.2, 28.6), (T, 2.2, 28.6)])):
            f = lambda s: np.array([np.interp(s, [k[0] for k in q], [k[1] for k in q]), np.interp(s, [k[0] for k in q], [k[2] for k in q])])
            a, b = f(t), f(t + 0.05)
            v = np.linalg.norm(b - a) / 0.05
            h = getattr(hero, n)
            if v > 1.0:
                far_ = np.interp(t, np.linspace(0, T, 200), np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(np.array([f(s) for s in np.linspace(0, T, 200)]), axis=0), axis=1))]))
                h.run(*a, yaw_to(a, b), far_)
            else:
                h.stand(*a, (0, 14, 0), t=t)
        cam(t, [(0, (2.5, 2.4, 40), (0.6, 10.5, 0), 56), (1.0, (2.5, 2.2, 40), (1.2, 12.5, 0), 58), (2.6, (3.5, 2.6, 40), (1.6, 9.6, 4), 58), (T, (4.0, 2.8, 39), (1.0, 9.8, 4), 55)], [(r[0], 0.5) for r in rows])

    return T, frame


# ───────────────────────── 曳光 ─────────────────────────


@move('beam', 'fire')
def beam(d, hero):
    """商把心口的火聚成一道光，追著一個人拖過整座祭壇；掃過的地方會一直燒"""
    T, t0, t1 = 4.9, 1.25, 4.35
    ts = np.linspace(t0, t1, 40)
    k = (ts - t0) / (t1 - t0)
    # 追得比跑步（每秒 7.6 公尺）慢一點點：一直跑就追不到，一停就中
    ang = lerp(-0.50, 0.50, k)
    rad = 19.8 + 2.2 * np.sin(k * PI) + 0.5 * np.sin(k * 9)
    path = np.stack([ts, np.sin(ang) * rad, np.cos(ang) * rad], 1)
    where = lambda t: np.array([np.interp(t, path[:, 0], path[:, 1]), 0.0, np.interp(t, path[:, 0], path[:, 2])])

    def ahead(t):
        """人跑在光前面 0.62 秒；光停的時候人還在跑，所以同一條弧線要再長一點"""
        k = max(0.0, (min(t, t1) + 0.62 - t0) / (t1 - t0))
        a, r = lerp(-0.50, 0.50, k), 19.8 + 2.2 * math.sin(k * PI) + 0.5 * math.sin(k * 9)
        return np.array([math.sin(a) * r, 0.0, math.cos(a) * r]) * [1.02, 0, 1.02]

    ray = fx.Beam('ray', FIRE, power=1.0)
    aim_ = fx.Beam('ray aim', FIRE, light=False, power=0.35)
    fire = fx.Blaze('ray fire', path, FIRE, high=2.4, wide=1.9, life=3.4, n=160)
    zone = fx.Zone('ray zone', 'disc', RED, r=2.6)
    orb = fx.Star('ray orb', FIRE)
    sparks = [fx.Spray(f'ray spark{i}', FIRE, 70, (4, 15), size=(0.03, 0.10), life=0.6, seed=60 + i) for i in range(10)]
    dust = [fx.Dust(f'ray dust{i}', r=0.8, grow=1.6, out=2.6, up=0.8, count=8, life=1.3, dense=0.35, seed=80 + i, lit=FIRE) for i in range(5)]
    ember = fx.Embers('ray ember', FIRE, 200, 34, 15)

    def body(t):
        p = where(max(t, t0))
        w = math.atan2(p[0], p[2])
        q = ease((t - 0.1) / 0.7)
        shot = ease((t - t0 + 0.06) / 0.10) * (1 - ease((t - t1) / 0.4))
        turn_ = turn((0, 1, 0), w * 0.92)
        hand = lambda x, y, z: tuple(turn_ @ np.array([x, 0, z]) + [0, y, -1.0])
        wide = lerp(5.6, 1.75, q) + shot * 0.75
        out = lerp(3.0, 4.7, q) + shot * 0.5
        jit = 0.05 * math.sin(t * 70) * shot
        high = 15.4 + jit
        dirv = lambda x, y, z: tuple(turn_ @ np.array([x, y, z]))
        return pose(in_sky(0, 13.0), waist=(0, 13.0 - 0.3 * shot, -1.0 - 0.6 * shot), yaw=w * 0.92, pitch=0.10 + 0.12 * shot, L=hand(wide, high, out), R=hand(-wide, high, out), Lf=dirv(lerp(0.9, 0.15, q), 0.25, 1), Rf=dirv(lerp(-0.9, -0.15, q), 0.25, 1), Lp=dirv(-1, 0, 0.35 * shot), Rp=dirv(1, 0, 0.35 * shot), Lpole=(1, -0.6, -0.4), Rpole=(-1, -0.6, -0.4), Lc=0.12, Rc=0.12, eye=tuple(p), angry=0.7, mouth=0.35 * shot, spin=2.2 * t + 3.0 * ease(t - 0.4) * t, flare=0.12 + 0.10 * shot, hair=(0.9, 0.12, 0, 0.3 * shot, -0.9 * shot), open=0.55 * q)

    def frame(t):
        d.at(t, body(t), tilt(shen_down(), open=1.0), dt=1 / FPS)
        a = (d.a.spot('handL') + d.a.spot('handR')) / 2 + (d.a.spot('chest', d.a.heart) - (d.a.spot('handL') + d.a.spot('handR')) / 2) * -0.12
        p = where(t)
        on = ease((t - t0) / 0.08) * (1 - ease((t - t1) / 0.3))
        orb.at(a, 0.35 + 1.0 * ease((t - 0.35) / 0.8) + 0.35 * on + 0.06 * math.sin(t * 40), ease((t - 0.3) / 0.2) * (1 - ease((t - t1) / 0.4)), t * 2, 3200)
        ray.at(a, p, 0.95 + 0.07 * math.sin(t * 55), on)
        aim_.at(a, where(t0), 0.07, 0.9 * ease((t - 0.55) / 0.1) * (1 if t < t0 else 0))
        zone.at(t, 0.35, t0, *where(t0)[[0, 2]])
        fire.at(t)
        for i, s in enumerate(sparks):
            c = t0 + ((t - t0 - i * 0.06) // 0.6) * 0.6 + i * 0.06
            s.at(t - c if t0 <= c < t1 else -1, where(c) + [0, 0.1, 0])
        for i, s in enumerate(dust):
            c = t0 + ((t - t0 - i * 0.26) // 1.3) * 1.3 + i * 0.26
            s.at(t - c if t0 <= c < t1 else -1, where(c))
        ember.at(t)
        # 霜語者繞著跑，永遠在光的前面
        q0 = ahead(t)
        if 0.55 < t < t1:
            if t < t0 - 0.05:
                k_ = ease((t - 0.55) / 0.65)
                q0 = lerp(where(t0), where(t0 + 0.60) * 1.02, k_)
                hero.cryo.run(q0[0], q0[2], yaw_to((where(t0)[0], where(t0)[2]), (where(t0 + 0.6)[0], where(t0 + 0.6)[2])), k_ * 4.5)
            else:
                q1 = ahead(t + 0.05) if t < t1 - 0.05 else 2 * q0 - ahead(t - 0.05)
                hero.cryo.run(q0[0], q0[2], yaw_to((q0[0], q0[2]), (q1[0], q1[2])), (t - t0) * 7.6 + 4.5)
        elif t <= 0.55:
            hero.cryo.stand(where(t0)[0], where(t0)[2], (0, 14, 0), t=t)
        else:
            hero.cryo.stand(q0[0], q0[2], (0, 12, 0), t=t)
        hero.pyro.stand(-13.0, 25.5, (0, 14, 0), t=t, right=(0.3, 1.45, 0.45), staff=(0.05, 0.75, 0.65))
        cam(t, [(0, (-3.0, 2.2, 35), (-0.5, 11.2, 0), 54), (1.2, (-3.0, 2.0, 34.5), (-1.5, 9.8, 4), 56), (3.0, (1.0, 2.0, 34.5), (0.6, 8.6, 6), 57), (T, (3.0, 2.2, 35), (1.6, 9.0, 5), 54)], [(t0, 0.9), (2.0, 0.35), (2.8, 0.35), (3.6, 0.35)])

    return T, frame


# ───────────────────────── 星脈 ─────────────────────────


@move('ridges', 'ice')
def ridges(d, hero):
    """參把兩爪插進地裡，裂縫往外竄，沿著裂縫長出水晶；站在兩道中間"""
    T, stab, burst_ = 4.6, 0.95, 2.1
    yaws = [math.radians(a) for a in (-58, -34, -11, 13, 36, 59)]
    zones = [fx.Zone(f'ridge{i}', 'strip', BLUE, long=27, wide=3.2) for i in range(len(yaws))]
    items, rng = [], np.random.default_rng(6)
    for i, w in enumerate(yaws):
        for k in range(17):
            s = 11.5 + k * 1.62
            off = (rng.random() - 0.5) * 1.5
            at = (math.sin(w) * s + math.cos(w) * off, 0, math.cos(w) * s - math.sin(w) * off)
            big = 1.2 + 1.7 * math.sin(min(1, k / 13) * PI * 0.62) + rng.random() * 1.1
            items.append((at, big, 0.30 + 0.13 * big * (0.7 + 0.5 * rng.random()), w + (rng.random() - 0.5) * 1.6, 0.12 + 0.30 * rng.random(), burst_ + k * 0.022 + abs(i - 2.5) * 0.03))
            if rng.random() < 0.75:
                sd = 1 if rng.random() < 0.5 else -1
                items.append(((at[0] + math.cos(w) * sd * 0.8, 0, at[2] - math.sin(w) * sd * 0.8), big * 0.48, 0.26 + 0.05 * big, w + sd * 1.4, 0.5, burst_ + 0.05 + k * 0.022 + abs(i - 2.5) * 0.03))
    ice = fx.Crystals('ridge ice', items, ICE, seed=9)
    stabs = [fx.Burst(f'ridge stab{i}', ICE, 3.6, rocks=22, sparks=110, seed=40 + i) for i in range(2)]
    puffs = [fx.Spray(f'ridge spark{i}', ICE, 130, (3, 15), size=(0.03, 0.11), life=1.3, seed=70 + i) for i in range(len(yaws) * 2)]
    fogs = [fx.Dust(f'ridge fog{i}', color=(0.42, 0.55, 0.78), r=1.2, grow=1.7, out=3.0, up=1.0, count=10, life=1.7, dense=0.4, seed=90 + i, lit=ICE) for i in range(len(yaws))]
    ember = fx.Embers('ridge ember', ICE, 180, 34, 14)
    air = pose(in_sky(0, 11.5), angry=0.6)
    up = pose(air, waist=(0, 13.2, -1.0), pitch=-0.18, chest=(0, -0.18, 0), L=(5.4, 21.8, 0.0), R=(-5.4, 21.8, 0.0), Lf=(0.2, 1, 0.3), Rf=(-0.2, 1, 0.3), Lp=(-0.3, -0.2, 1), Rp=(0.3, -0.2, 1), Lpole=(1, 0, -0.5), Rpole=(-1, 0, -0.5), Lc=0.45, Rc=0.45, Ls=1.0, Rs=1.0, flare=0.12, mouth=0.4)
    low = pose(shen_down(), waist=(0, 4.4, 4.2), pitch=1.10, spine=(0, -0.15, 0), chest=(0, -0.25, 0), L=(3.7, 1.0, 11.4), R=(-3.7, 1.0, 11.4), Lf=(0.10, -0.92, 0.45), Rf=(-0.10, -0.92, 0.45), Lp=(0, -0.45, -0.9), Rp=(0, -0.45, -0.9), Lx=0.6, Rx=0.6, Lc=0.25, Rc=0.25, open=0.4, flare=0.22, eye=(0, 1.0, 30), hair=(0.8, 0.2, 0, 0.4, -0.4))
    heave = pose(low, waist=(0, 5.2, 3.2), pitch=0.92, chest=(0, -0.45, 0), eye=(0, 4, 30), mouth=0.6, angry=0.9, open=1.0, flare=0.3)
    keys = [(0, air), (0.68, up, 'out'), (0.78, up), (stab, low, 'slam'), (1.85, tilt(low, waist=(0, 4.1, 4.4)), 'io'), (2.15, heave, 'out'), (T, tilt(heave, waist=(0, 5.4, 3.0)))]

    def frame(t):
        d.at(t, tilt(shang_down(), waist=(0, 1.4, -5.0), L=(-7.0, 0.85, 2.4), R=(7.0, 0.85, 1.4), open=0.0), track(keys, t), dt=1 / FPS)
        for i, w in enumerate(yaws):
            zones[i].at(t, stab + 0.05, burst_, math.sin(w) * 9.5, math.cos(w) * 9.5, w)
            for j in range(2):
                s = 17 + j * 10
                puffs[i * 2 + j].at(t - burst_ - 0.10 - j * 0.14, (math.sin(w) * s, 0.6, math.cos(w) * s))
            fogs[i].at(t - burst_ - 0.05, (math.sin(w) * 21, 0.2, math.cos(w) * 21), push=(math.sin(w) * 5, 0, math.cos(w) * 5))
        for i, s in enumerate((-1, 1)):
            stabs[i].at(t - stab, np.array([s * 3.7, 0, 12.4]))
        ice.at(t, grow=0.13)
        ember.at(t)
        gap = lambda w, s: (math.sin(math.radians(w)) * s, math.cos(math.radians(w)) * s)
        # 雷行者、炎術士：看到裂縫就站到兩道中間
        for n, a, b in (('storm', (0.8, 24.5), gap(1.0, 24.0)), ('pyro', gap(-31, 23.5), gap(-22.5, 24.5))):
            h, far = getattr(hero, n), float(np.linalg.norm(np.subtract(b, a)))
            k_ = np.clip((t - 1.15) * SPEED / far, 0, 1) if far > 1.5 else ease((t - 1.15) / 0.55)
            p = lerp(np.array(a), np.array(b), k_)
            if far > 1.5 and 0 < k_ < 1:
                h.run(*p, yaw_to(a, b), k_ * far)
            else:
                h.stand(*p, (0, 7, 8), t=t, lean=0.02 if t > burst_ else 0.06, left=(-0.40, 1.35, 0.42) if t > burst_ else (-0.35, 1.3, 0.45))
        cam(t, [(0, (3.0, 2.4, 34), (0, 10.2, 0), 54), (0.8, (3.0, 2.2, 34), (0, 11.2, 2), 56), (1.05, (3.0, 2.8, 34.5), (0, 6.6, 8), 54, 'in'), (2.0, (2.6, 4.0, 35.5), (0, 5.4, 9), 54), (2.5, (2.4, 4.4, 36.0), (0, 5.8, 9), 55, 'out'), (T, (0.6, 3.6, 31.0), (0, 6.4, 8), 52)], [(stab, 1.3), (burst_, 1.5), (burst_ + 0.2, 0.8)])

    return T, frame


# ───────────────────────── 伐 ─────────────────────────


@move('sword', 'ice')
def sword(d, hero):
    """參從胸口的「伐」三小星拔出一把光劍：先貼著地橫掃半座祭壇（跳過去），再從頭頂劈下來（往旁邊閃）"""
    T, long = 5.4, 23.0
    s0, s1, c1 = 1.95, 2.42, 3.95
    half = 1.72
    zone = fx.Zone('sword sweep', 'sector', BLUE, dim=0.42, flash=0.16, half=half, r0=9.6, r1=30.0)
    line = fx.Zone('sword chop', 'strip', BLUE, long=27.0, wide=4.4)
    blade = fx.sword('fa')
    slash = fx.Trail('fa slash', ICE)
    chop = fx.Trail('fa chop', ICE)
    waves = [fx.Trail(f'fa wave{i}', ICE) for i in range(3)]
    glint = fx.Star('fa glint', ICE)
    hits = [fx.Burst(f'fa hit{i}', ICE, 3.4, rocks=20, sparks=90, seed=120 + i, dust=i % 2 == 0) for i in range(5)]
    rng = np.random.default_rng(3)
    ice = fx.Crystals('fa ice', [((1.5 + (rng.random() - 0.5) * 2.6, 0, 12 + i * 1.15), 0.8 + rng.random() * 2.1, 0.26 + rng.random() * 0.25, rng.random() * 6.3, 0.15 + 0.45 * rng.random(), c1 + 0.03 + i * 0.012) for i in range(21)], ICE, seed=5)
    scrape = [fx.Spray(f'fa scrape{i}', ICE, 60, (3, 13), size=(0.03, 0.10), life=0.8, seed=140 + i) for i in range(9)]
    ember = fx.Embers('fa ember', ICE, 180, 34, 14)
    angle = lambda t: lerp(-half - 0.12, half + 0.12, np.clip((t - s0) / (s1 - s0), 0, 1) ** 1.35)
    air = pose(in_sky(0, 11.6), angry=0.6)
    draw = pose(air, waist=(0, 11.8, -0.4), R=(0.6, 13.6, 4.6), Rf=(1, -0.1, 0.3), Rp=(0, 0, -1), Rpole=(-1, -0.7, 0.2), Rc=0.7, L=(6.6, 12.0, 4.0), eye=(0, 8, 20), pitch=0.06)
    raised = pose(air, waist=(0.4, 12.4, -0.6), yaw=-0.35, pitch=0.02, R=(-6.4, 17.6, 2.0), Rf=(-0.3, 0.2, 1), Rp=(0.9, 0.1, 0.2), Rpole=(-1, -0.4, -0.3), Rc=0.9, L=(6.0, 13.2, 6.0), Lf=(0.4, 0.2, 1), Lp=(0, -0.8, 0.5), eye=(-2, 0, 22), flare=0.10)
    ready = pose(raised, waist=(1.2, 8.8, 1.2), yaw=-0.75, pitch=0.42, roll=-0.05, R=(-8.0, 4.6, 0.8), Rf=(0, -1, 0), Rp=(0.2, 0, 1), L=(3.0, 8.6, 8.6), Lf=(-0.2, 0, 1), eye=(0, 0, 24), flare=0.16)
    after = pose(ready, waist=(-1.0, 8.6, 1.4), yaw=0.85, pitch=0.44, R=(7.4, 5.0, 3.0), Rf=(0, -1, 0), Rp=(-0.2, 0, -1), Rpole=(-0.4, 0.2, 1), L=(6.8, 9.5, -1.5), Lpole=(1, 0, -1), flare=0.26, hair=(0.8, 0.1, -1.2, 0.1, -0.2))
    over = pose(air, waist=(0, 12.2, -1.0), pitch=-0.14, chest=(0, -0.16, 0), R=(-1.0, 22.0, -1.0), L=(1.4, 21.0, -1.0), Rf=(0.5, 0.7, 0.4), Rp=(0.9, 0, 0.1), Lf=(-0.5, 0.7, 0.4), Lp=(-0.9, 0, 0.1), Lc=0.9, Rc=0.95, Rpole=(-1, 0, -0.2), Lpole=(1, 0, -0.2), eye=(1.5, 0, 24), flare=0.1)
    cut = pose(over, waist=(0.4, 6.4, 5.0), pitch=0.98, R=(0.9, 2.6, 11.2), L=(2.1, 3.4, 10.4), Rf=(0.75, -0.6, 0.2), Rp=(0.7, 0.6, 0.2), Lf=(-0.75, -0.6, 0.2), Lp=(-0.7, 0.6, 0.2), Rx=0.8, Rpole=(-1, 0.4, 0), Lpole=(1, 0.4, 0), flare=0.26, eye=(1.5, 0, 26), hair=(0.8, 0.1, 0, 0.7, -0.8))
    keys = [(0, air), (0.45, draw, 'io'), (0.6, draw), (1.15, raised, 'out'), (1.75, ready, 'io'), (s0, ready), (s1, after, 'line'), (2.75, after), (3.45, over, 'io'), (3.66, over), (c1, cut, 'slam'), (4.6, cut), (T, tilt(cut, waist=(0.4, 6.9, 4.4), pitch=0.86, Rx=0.3))]
    u3 = lambda a: np.array([math.sin(a), 0, math.cos(a)])

    def hold(t, p):
        """劍的方向：抽出來 → 舉起 → 橫掃 → 高舉 → 劈下"""
        pts = [(0.45, (0.1, 1.0, 0.15)), (1.15, (-0.35, 0.92, 0.15)), (1.75, (-0.98, 0.10, -0.2)), (s0, tuple(u3(-half - 0.12) + [0, 0.02, 0]))]
        if t <= s0:
            v = curve(pts, t)
        elif t <= s1:
            v = u3(angle(t)) + [0, -0.035, 0]
        else:
            v = curve([(s1, tuple(u3(half + 0.12) + [0, -0.03, 0])), (2.75, (0.98, 0.10, -0.1)), (3.1, (0.5, 0.9, -0.35)), (3.45, (-0.05, 0.62, -0.78)), (3.66, (-0.05, 0.60, -0.80)), (c1, (0.03, -0.075, 1.0), 'slam'), (T, (0.03, -0.075, 1.0))], t)
        return unit(np.asarray(v, float))

    def frame(t):
        p = dict(track(keys, t))
        b = hold(t, p)
        if s0 - 0.25 < t < s1 + 0.2:
            # 橫掃：手跟著劍繞身體前面走一圈
            k = ease((t - s0 + 0.25) / 0.25) * (1 - ease((t - s1) / 0.2))
            a = float(np.clip(angle(t), -1.55, 1.55))
            p['R'] = tuple(lerp(np.asarray(p['R'], float), u3(a) * [6.6, 0, 8.0] + [0, 2.3, 1.6], k))
            p['Rx'] = k
            p['yaw'] = lerp(p['yaw'], a * 0.62, k)
            p['pitch'] = lerp(p['pitch'], 0.62, k)
            p['waist'] = tuple(lerp(np.asarray(p['waist'], float), np.array([math.sin(a) * -0.6, 6.4, 1.6]), k))
        d.at(t, tilt(shang_down(), waist=(0, 1.5, -4.6), L=(-7.0, 0.85, 3.0), R=(7.0, 0.85, 2.0), open=0.0), p, dt=1 / FPS)
        f = d.b
        # 手握著劍：劍從虎口那一側出去
        w = f.spot('handR')
        have = f.m[f.rig['handR']][:3, :3] / f.size
        grip = w + have @ (f.point['R'] * 0.075 + f.palm['R'] * 0.03) * f.size
        k = ease((t - 0.48) / 0.55)
        if s0 - 0.25 < t < s1 + 0.2:
            # 掃的時候劍尖貼著地：離地一公尺左右
            a = float(np.clip(angle(t), -half, half))
            b = unit(lerp(b, unit(u3(a) * 30.0 + [0, 1.0, 0] - grip), ease((t - s0 + 0.25) / 0.2) * (1 - ease((t - s1) / 0.2))))
        if blade.show(t > 0.48):
            side = unit(np.cross(b, [0.15, 1.0, 0.1]))
            blade.put(grip - b * 0.6, np.stack([np.cross(b, np.cross(side, b)), b, np.cross(side, b)], 1), long)
            blade.set(cut=lerp(0.0, 1.06, k), on=1.0 + 1.2 * math.exp(-max(0, t - 1.05) * 6))
        tip, root = grip + b * long * min(1, k), grip + b * long * 0.12
        glint.at(tip if t < 1.3 else grip, 0.8, 0.0 if t < 0.5 or t > 1.35 else math.sin((t - 0.5) / 0.85 * PI), t * 3)
        slash.at(t, root, tip, 1.0 if s0 - 0.05 < t < s1 + 0.25 else 0.0, keep_=0.30)
        chop.at(t, root, tip, 1.0 if 3.6 < t < c1 + 0.2 else 0.0, keep_=0.22)
        for i, w_ in enumerate(waves):
            # 立起來的劍氣：一看就知道要跳
            q = u3(angle(t)) * (14.0 + 7.5 * i)
            w_.at(t, q + [0, 0.08, 0], q + [0, 1.5 + 0.25 * i, 0], 1.0 if s0 + 0.02 < t < s1 + 0.22 else 0.0, keep_=0.26)
        zone.at(t, 0.75, s0 + 0.12, gone=0.45)
        line.at(t, 2.8, c1, 1.5, 9.8, 0.0)
        for i, h in enumerate(hits):
            h.at(t - c1 - i * 0.025, np.array([1.5, 0, 13.0 + i * 5.4]))
        for i, s in enumerate(scrape):
            a = lerp(-1.4, 1.4, i / 8)
            s.at(t - (s0 + (s1 - s0) * ((a + half + 0.12) / (2 * half + 0.24)) ** (1 / 1.35)), u3(a) * 20 + [0, 0.4, 0], push=(math.cos(a) * 9, 0, -math.sin(a) * 9))
        ice.at(t)
        ember.at(t)
        # 三個人都跳過橫掃；劈下來的時候往兩邊讓開
        for n, a, r, side, colour in (('pyro', -0.36, 21.5, -5.0, 0), ('storm', 0.09, 24.5, 5.6, 1), ('lumen', 0.55, 20.5, 0.0, 2)):
            h = getattr(hero, n)
            x, z = math.sin(a) * r, math.cos(a) * r
            tj = s0 + (s1 - s0) * ((a + half + 0.12) / (2 * half + 0.24)) ** (1 / 1.35)
            j0 = tj - 0.36
            go = ease((t - 3.35) / 0.45)
            if j0 < t < j0 + 0.72:
                h.jump(x, z, yaw_to((x, z), (0, 4)), (t - j0) / 0.72, 2.5, look=(0, 6, 8))
            elif side and 3.35 < t < 3.8:
                h.dash(x + side * go, z, PI / 2 * np.sign(side), go, look=(0, 6, 8))
            else:
                h.stand(x + side * go, z, (0, 9, 6), t=t)
        cam(t, [(0, (4.0, 2.2, 31), (0, 10.6, 0), 52), (1.1, (3.6, 2.4, 32.5), (-1.6, 12.6, 0), 58), (1.9, (2.0, 4.4, 37), (0, 6.0, 6), 58), (2.5, (0.6, 4.4, 37), (0.6, 6.0, 6), 58), (3.5, (-3.0, 2.4, 35), (0.6, 11.0, 2), 60), (c1, (-4.6, 2.6, 35), (1.0, 6.0, 10), 58, 'in'), (T, (-6.0, 3.0, 33), (1.0, 5.8, 10), 54)], [(s0 + 0.2, 0.7), (c1, 1.9)])

    return T, frame


# ───────────────────────── 三星在天 ─────────────────────────


@move('stars', 'ice')
def stars(d, hero):
    """環上那三顆星飛到天上，各落一道光柱，斜斜的一排往前推；從柱子中間鑽過去"""
    T, drop, go_ = 5.2, 1.75, 2.15
    lane = [(-9.6, 13.6), (0.0, 16.6), (9.6, 19.6)]
    speed = 5.6
    zones = [fx.Zone(f'pillar{i}', 'disc', BLUE, r=3.4) for i in range(3)]
    arrows = [fx.Zone(f'pillar way{i}', 'strip', BLUE, long=21.0, wide=1.0) for i in range(3)]
    sky_ = [fx.Star(f'pillar star{i}', ICE) for i in range(3)]
    tails = [fx.Thread(f'pillar tail{i}', ICE) for i in range(3)]
    links = [fx.Thread(f'pillar link{i}', ICE) for i in range(2)]
    rays = [fx.Beam(f'pillar ray{i}', ICE, power=0.9) for i in range(3)]
    burns = [fx.Blaze(f'pillar frost{i}', [(go_, x, z), (T + 0.1, x + 1.6 * math.sin(2.4), z + speed * (T + 0.1 - go_))], ICE, high=1.5, wide=2.4, life=2.2, n=90) for i, (x, z) in enumerate(lane)]
    bursts = [fx.Burst(f'pillar hit{i}', ICE, 4.2, rocks=26, sparks=130, seed=160 + i) for i in range(3)]
    sparks = [[fx.Spray(f'pillar spark{i}{j}', ICE, 46, (3, 12), size=(0.03, 0.09), life=0.6, seed=170 + i * 6 + j) for j in range(5)] for i in range(3)]
    ember = fx.Embers('pillar ember', ICE, 180, 34, 16)
    air = pose(in_sky(0, 11.6), angry=0.5)
    call = pose(air, waist=(0, 12.6, -1.6), pitch=-0.16, chest=(0, -0.15, 0), R=(-3.6, 22.4, 0.2), Rf=(0.1, 1, 0.1), Rp=(0.3, 0, 1), Rpole=(-1, 0, -0.3), Rc=0.1, L=(6.4, 12.0, 4.8), Lp=(0, 0.8, 0.6), eye=(0, 26, 16), flare=0.12, mouth=0.3)
    bring = pose(air, waist=(0, 11.0, 0.6), pitch=0.34, R=(-4.6, 11.4, 7.4), Rf=(-0.1, -0.5, 1), Rp=(0, -0.9, -0.4), L=(5.4, 12.6, 6.6), Lf=(0.2, -0.3, 1), Lp=(0, -0.9, -0.3), eye=(0, 0, 24), flare=0.2, hair=(0.8, 0.12, 0, 0.5, -0.5))
    push = pose(bring, waist=(0, 10.6, 1.2), pitch=0.40, R=(-4.2, 12.4, 8.2), Rf=(-0.1, 0.45, 1), Rp=(0, -0.4, 1), L=(4.4, 12.4, 8.2), Lf=(0.1, 0.45, 1), Lp=(0, -0.4, 1), Rs=0.9, Ls=0.9)
    keys = [(0, air), (0.7, call, 'out'), (1.45, call), (drop, bring, 'slam'), (2.6, push, 'io'), (T, tilt(push, waist=(0, 10.9, 0.9)))]
    d.b.gone = 0.0

    def frame(t):
        d.b.gone = float(ease((t - 0.42) / 0.12))
        d.at(t, tilt(shang_down(), waist=(0, 1.4, -5.0), L=(-7.0, 0.85, 2.4), R=(7.0, 0.85, 1.4), open=0.0), track(keys, t), dt=1 / FPS)
        now = []
        for i, (x, z) in enumerate(lane):
            k = np.clip((t - 0.5 - i * 0.05) / 0.85, 0, 1)
            a = d.b.spot(f'star{i}')
            walk = max(0.0, t - go_)
            px, pz = x + 1.6 * math.sin(walk * 0.8), z + speed * walk
            top = np.array([px * 1.06, 25.0 + 2.6 * (i - 1), pz - 9.0])
            e = 1 - (1 - k) ** 3
            p = lerp(a, top, e) + np.array([math.sin(k * PI) * (i - 1) * 3.0, math.sin(k * PI) * 3.0, 0])
            now.append(p)
            sky_[i].at(p, (0.75 + 0.55 * k) * (1 + 0.5 * math.exp(-max(0, t - drop) * 5) * (t > drop)), 1.0 if t > 0.47 else 0.0, t * 1.5 + i, 900)
            tails[i].at(a, p, 0.9 * math.sin(k * PI) if 0 < k < 1 else 0.0, r=0.10, sag=-1.0, t=t)
            zones[i].at(t, 0.75, drop, x, z)
            arrows[i].at(t, 1.0, go_, x, z + 3.0, 0.0)
            on = ease((t - drop + 0.05) / 0.07)
            rays[i].at(p, (px, 0, pz), 1.35 + 0.10 * math.sin(t * 50 + i), on)
            bursts[i].at(t - drop, np.array([x, 0, z]))
            burns[i].at(t)
            for j, s in enumerate(sparks[i]):
                c = drop + ((t - drop - j * 0.12) // 0.6) * 0.6 + j * 0.12
                w = max(0.0, c - go_)
                s.at(t - c if c >= drop else -1, (x + 1.6 * math.sin(w * 0.8), 0.2, z + speed * w))
        for i in range(2):
            links[i].at(now[i], now[i + 1], ease((t - 1.3) / 0.2) * 0.8, r=0.05, sag=0.0, t=t)
        ember.at(t)
        # 霜語者、炎術士從兩道柱子的中間往前跑
        for n, x, a, b, t0, t1 in (('cryo', -4.6, 27.5, 17.5, 2.0, 3.35), ('pyro', 5.0, 30.0, 18.5, 2.05, 3.55)):
            h = getattr(hero, n)
            k = np.clip((t - t0) / (t1 - t0), 0, 1)
            z = lerp(a, b, k)
            if 0 < k < 1:
                h.run(x, z, PI, (a - z), look=(0, 8, 0))
            else:
                h.stand(x, z, (0, 12, 0), t=t, right=(0.3, 1.45, 0.42) if k >= 1 else (0.3, 1.25, 0.3), staff=(0.05, 0.75, 0.65) if k >= 1 else (0.1, 1, 0.2))
        cam(t, [(0, (-4.4, 2.2, 35), (0, 11.0, 0), 56), (1.3, (-4.4, 1.9, 37), (0, 14.0, 2), 62), (2.0, (-4.6, 2.4, 39.5), (0, 9.6, 6), 60, 'in'), (3.4, (-4.8, 2.8, 41.5), (-0.6, 9.4, 4), 58), (T, (-4.8, 3.2, 43), (-1.0, 9.6, 4), 56)], [(drop, 1.6), (2.6, 0.3), (3.4, 0.3), (4.2, 0.3)])

    return T, frame


# ───────────────────────── 此起彼落 ─────────────────────────


@move('swap', 'fire')
def swap(d, hero):
    """半血：商的心被打穿、從天上掉下來，參撐著井緣站起來——整片天從紅變藍"""
    T, land = 5.6, 2.35
    go = stage.turning('fire', 'ice')
    burst = fx.Burst('swap land', FIRE, 7.0, rocks=44, sparks=240, seed=200, tall=0.7)
    pierce = [fx.Burst(f'swap pierce{i}', c, 2.6, rocks=0, sparks=150, seed=210 + i, dust=False) for i, c in enumerate((ICE, FIRE))]
    wave = fx.Halo('swap wave', BLUE, high=2.4, thick=0.8)
    roar = [fx.Halo(f'swap roar{i}', BLUE, high=1.0, thick=0.5) for i in range(3)]
    shots = fx.Bolts('swap shot', [(0.12 + i * 0.05, ((-5.4, 1.5, 25), (6.6, 1.5, 25))[i % 2], (0, 16.6, 1.6), 62) for i in range(6)], ICE, size=0.3)
    red, blue = fx.Embers('swap ember', FIRE, 220, 34, 18), fx.Embers('swap frost', ICE, 220, 34, 18, seed=5)
    star = fx.Star('swap star', ICE)
    sky_ = tilt(in_sky(0, 13.4), angry=0.3)
    hurt = pose(sky_, waist=(0, 13.9, -2.2), pitch=-0.34, spine=(0, -0.2, 0), chest=(0, -0.3, 0), L=(7.6, 17.6, -2.0), R=(-7.6, 17.6, -2.0), Lf=(0.8, 0.5, -0.2), Rf=(-0.8, 0.5, -0.2), Lp=(0, 0, 1), Rp=(0, 0, 1), Lpole=(0.3, -1, -0.6), Rpole=(-0.3, -1, -0.6), eye=(0, 30, 10), open=1.0, sorrow=0.8, mouth=0.7, flare=0.3, hair=(0.9, 0.0, 0, 0.7, 0.9))
    reel = pose(hurt, waist=(-2.0, 12.4, -2.4), yaw=1.5, pitch=-0.50, roll=0.20, L=(-1.5, 18.6, -6.0), R=(3.5, 17.0, 4.5), blink=0.6, hair=(0.5, 0.0, 0, 1.4, 0))
    drop_ = shang_down()
    near = pose(drop_, waist=(-0.6, 5.0, 3.4), pitch=-0.86, L=(-5.0, 8.4, 9.0), R=(5.6, 9.0, 7.6), Lf=(-0.4, 0.8, 0.3), Rf=(0.4, 0.8, 0.3), hair=(0.2, 0.1, 0, 2.0, 0), blink=0.9)
    fire = [(0, sky_), (0.42, sky_), (0.62, hurt, 'out'), (1.15, tilt(hurt, waist=(0, 14.2, -2.4))), (1.75, reel, 'io'), (land - 0.12, near, 'in'), (land, drop_, 'line'), (land + 0.14, tilt(drop_, waist=(0, 2.5, 5.2))), (land + 0.32, drop_), (T, drop_)]
    lie = tilt(shen_down(), open=0.7)
    push = pose(lie, waist=(1.6, 4.0, 1.4), pitch=0.80, chest=(0, -0.42, 0), eye=(0, 14, 24), mouth=0.2, angry=0.9, L=(5.8, 1.0, 12.0), R=(-4.4, 1.0, 11.0))
    rise = pose(in_sky(1.2, 9.6), pitch=0.22, L=(7.2, 7.4, 5.0), R=(-5.4, 7.0, 5.4), Lf=(0.4, -0.7, 0.5), Rf=(-0.4, -0.7, 0.5), eye=(0, 9, 26), angry=0.9, open=0.4, flare=0.30, hair=(0.7, 0.6, 0, -0.6, 0))
    howl = pose(in_sky(0.4, 13.6), pitch=-0.20, chest=(0, -0.26, 0), L=(8.0, 17.4, 1.2), R=(-7.4, 17.4, 1.2), Lf=(0.8, 0.5, 0.3), Rf=(-0.8, 0.5, 0.3), Lp=(-0.2, 0.2, 1), Rp=(0.2, 0.2, 1), Lc=0.35, Rc=0.35, Ls=1.0, Rs=1.0, eye=(0, 26, 24), mouth=1.0, angry=1.0, open=1.0, flare=0.42, spin=1.2)
    look_ = pose(in_sky(0.4, 13.0), eye=(0, 0, 24), angry=0.7, open=0.0, spin=1.6)
    cold = [(0, lie), (1.2, lie), (1.95, push, 'io'), (2.25, push), (3.15, rise, 'io'), (3.75, howl, 'out'), (4.7, tilt(howl, waist=(0.4, 13.9, -1.6))), (T, look_, 'io')]

    def frame(t):
        go((t - 1.5) / 2.0)
        d.at(t, track(fire, t), track(cold, t), dt=1 / FPS)
        shots.at(t)
        heart = d.a.spot('chest', d.a.heart)
        for i, b in enumerate(pierce):
            b.at(t - 0.44 - i * 0.06, heart)
            b.crack.show(False), b.ring.at(0, 0)
        burst.at(t - land, np.array([0, 0.2, 9.0]))
        r = 8 + 17 * (t - 3.72)
        wave.at(r, 0 if t < 3.72 or r > 46 else 1.4 * (1 - ease((r - 28) / 18)))
        for i, q in enumerate(roar):
            k = (t - 3.72 - i * 0.16) / 0.75
            q.at(4 + 16 * k, 0 if not 0 < k < 1 else (1 - k) * 0.9, 0, -1, 17.5)
            q.o[1].hide_render = True
        red.at(t, 1 - ease((t - 2.0) / 1.4)), blue.at(t, ease((t - 2.2) / 1.2))
        k = (t - 3.70) / 0.9
        star.at(d.b.spot('star1') + [0, 0, 1.0], 2.2 * math.sin(np.clip(k, 0, 1) * PI) ** 0.6 + 0.01, 1.0 if 0 < k < 1 else 0.0, t)
        aim = 1 - ease((t - 0.9) / 0.5)
        for h, x in ((hero.cryo, -5.6), (hero.storm, 6.4)):
            h.stand(x, 25.5, (0, 10 + 4 * aim, 4), t=t, right=(0.30, 1.25 + 0.1 * aim, 0.3 + 0.2 * aim), staff=(0.1, 1.0 - 0.2 * aim, 0.2 + 0.4 * aim))
        cam(t, [(0, (2.0, 2.2, 33.5), (0, 12.6, 0), 56), (0.5, (2.0, 2.2, 33.0), (0, 13.4, 0), 56), (land, (1.0, 2.4, 34.0), (0, 6.6, 6), 56, 'io'), (3.1, (0.0, 2.4, 34.0), (0.3, 8.6, 4), 55), (3.8, (-1.0, 2.0, 33.5), (0.3, 12.6, 0), 58, 'out'), (T, (-2.0, 2.2, 33.0), (0.2, 11.4, 0), 56)], [(0.44, 0.8), (land, 1.8), (3.75, 1.2), (3.95, 0.8)])

    return T, frame


# ───────────────────────── 日尋干戈 ─────────────────────────


@move('clash', 'both')
def clash(d, hero):
    """兩尊鎖定同一個人撲過來：站在祂們中間，最後一刻閃開，讓祂們打到彼此"""
    T, hit = 5.0, 2.2
    spot = np.array([0.0, 0.0, 15.0])
    red, blue = fx.Thread('mark red', FIRE), fx.Thread('mark blue', ICE)
    zone = fx.Zone('clash zone', 'disc', RED, r=6.5)
    zone2 = fx.Zone('clash zone2', 'disc', BLUE, r=5.7)
    hot = fx.Burst('clash fire', FIRE, 6.0, rocks=50, sparks=280, seed=230, tall=1.5)
    cold = fx.Burst('clash ice', ICE, 5.0, rocks=0, sparks=280, seed=231, dust=False, tall=2.1)
    orbs = [fx.Star('clash orb0', FIRE), fx.Star('clash orb1', ICE)]
    gold = [fx.Halo(f'clash gold{i}', GOLD, high=3.0 - i, thick=0.5) for i in range(2)]
    crack = fx.Spray('clash gold spark', GOLD, 260, (6, 26), size=(0.05, 0.18), seed=8, power=7)
    ice = fx.Crystals('clash crystal', [((spot[0] + 1.4 + 2.6 * math.sin(a) + 1.2, 0, spot[2] + 2.4 * math.cos(a)), 1.6 + 1.6 * (k % 3) / 2, 0.36 + 0.12 * (k % 2), a, 0.5, hit + 0.02 * k) for k, a in enumerate(np.linspace(-0.6, 3.6, 9))], ICE, seed=14)
    trail = Dash('pyro dash', FIRE)
    e1, e2 = fx.Embers('clash e1', FIRE, 140, 34, 16), fx.Embers('clash e2', ICE, 140, 34, 16, seed=4)
    a0 = pose(waist=(-9.6, 12.2, -1.0), yaw=0.55, pitch=0.12, eye=(0, 1, 15), angry=0.7, L=(-3.4, 14.0, 4.0), R=(-15.6, 14.4, 3.4), Lpole=(0.4, -1, -0.4), Rpole=(-0.4, -1, -0.4), turn=PI * 0.9, bulge=1.1)
    a1 = pose(a0, waist=(-11.4, 12.8, -2.0), yaw=0.25, pitch=-0.05, roll=0.06, R=(-16.8, 19.0, -1.0), Rf=(-0.3, 1, 0.1), Rp=(0.6, 0, 0.8), Rpole=(-0.6, 0, -1), L=(-5.0, 13.0, 5.0), Lf=(0.6, 0.2, 0.8), Lp=(0.2, -1, 0), flare=0.12, mouth=0.3, angry=1.0)
    a2 = pose(a1, waist=(-5.2, 6.4, 8.6), yaw=1.0, pitch=0.86, roll=0.0, R=(-1.0, 3.0, 14.6), Rf=(0.92, -0.15, 0.25), Rp=(0.25, -0.85, 0.2), Rx=1.0, Rpole=(-0.4, 0.8, 0.6), L=(-8.0, 10.5, 1.5), Lpole=(0, 1, -1), flare=0.26, hair=(0.7, 0.05, -1.2, 0.4, -0.6), eye=(0, 1, 15))
    a3 = pose(a1, waist=(-9.8, 10.0, 1.4), yaw=0.35, pitch=-0.46, roll=0.30, chest=(0, -0.2, 0), L=(-3.2, 15.0, 2.0), R=(-16.0, 14.0, 5.0), Lf=(0.6, 0.6, 0.2), Rf=(-0.6, 0.5, 0.4), Lp=(0, 0, 1), Rp=(0, 0, 1), eye=(-8, 30, 20), angry=0.0, sorrow=0.9, mouth=0.7, open=1.0, flare=0.35, hair=(0.8, 0.1, 0.6, 0.6, 0.8))
    a4 = pose(a3, waist=(-8.6, 7.2, 3.0), yaw=0.42, pitch=0.42, roll=0.12, L=(-3.8, 5.4, 9.4), R=(-13.4, 5.2, 8.4), Lf=(0.2, -0.8, 0.5), Rf=(-0.2, -0.8, 0.5), Lp=(0, -0.2, -1), Rp=(0, -0.2, -1), eye=(-3, 2, 30), blink=0.35, mouth=0.1, open=1.0, flare=0.12, hair=(0.6, 0.6, 0, 0, 0))
    A = [(0, a0), (1.2, a1, 'io'), (1.8, tilt(a1, waist=(-11.8, 13.1, -2.3))), (hit, a2, 'slam'), (hit + 0.10, a2), (hit + 0.55, a3, 'out'), (3.2, tilt(a3, waist=(-10.0, 9.8, 1.2))), (4.1, a4, 'io'), (T, tilt(a4, waist=(-8.6, 7.0, 3.1)))]
    more = dict(turn=PI * 1.9, angry=0.8, sorrow=0.0, blink=0.0)
    B = [(k[0], tilt(mirror(k[1]), **(more if k[0] < 3.3 else {**more, 'angry': 0.35})), *k[2:]) for k in A]

    def frame(t):
        d.at(t, track(A, t), track(B, t), dt=1 / FPS)
        h = hero.pyro
        out_ = np.array([0.0, 15.0 + DASH])
        k = np.clip((t - hit + 0.17) / DASH_TIME, 0, 1)
        p = lerp(np.array([0.0, 15.0]), out_, k)
        if k <= 0:
            h.stand(0.0, 15.0, (0, 10, 0), t=t, stance=0.42)
        elif k < 1:
            h.dash(*p, 0.0, k, look=(0, 2, 40))
        else:
            h.stand(*p, (0, 8, 5), t=t, stance=0.42, right=(0.34, 1.45, 0.35))
        trail.follow(t, *p, 1.0 if hit - 0.2 < t < hit + 0.3 else 0.0)
        chest = np.array([p[0], 1.35, p[1]])
        on = ease((t - 0.35) / 0.25) * (1 if t < hit - 0.15 else 0)
        red.at(d.a.spot('chest', d.a.heart), chest, on, r=0.06, sag=1.6, t=t)
        blue.at(d.b.spot('chest', d.b.sword), chest, on, r=0.06, sag=1.6, t=t)
        zone.at(t, 0.8, hit, spot[0], spot[2]), zone2.at(t, 0.95, hit, spot[0], spot[2], y=0.07)
        for o, f, s in zip(orbs, (d.a, d.b), ('R', 'L')):
            q = f.spot(f'hand{s}') + f.m[f.rig[f'hand{s}']][:3, :3] @ (f.palm[s] * 0.10 + f.point[s] * 0.09)
            o.at(q, 0.3 + 0.9 * ease((t - 0.9) / 0.8), ease((t - 0.9) / 0.2) * (1 if t < hit else 0), t * 3, 1600)
        hot.at(t - hit, spot + [-1.2, 1.2, 0]), cold.at(t - hit - 0.02, spot + [1.4, 1.2, 0])
        for i, g in enumerate(gold):
            q = (t - hit - 0.10 - i * 0.12) / 0.8
            g.at(2 + 15 * (1 - (1 - np.clip(q, 0, 1)) ** 2), 0 if not 0 < q < 1 else (1 - q) * 1.3, *spot[[0, 2]])
        crack.at(t - hit - 0.06, spot + [0, 3.0, 0])
        ice.at(t)
        e1.at(t, 1.0, -14), e2.at(t, 1.0, 14)
        hero.cryo.stand(-10.5, 27.0, (0, 9, 6), t=t), hero.lumen.stand(9.5, 28.0, (0, 9, 6), t=t)
        cam(t, [(0, (0, 2.4, 36), (0, 11.0, 0), 58), (1.7, (0, 2.0, 35), (0, 10.6, 0), 60), (hit, (0, 2.2, 36), (0, 6.8, 8), 58, 'in'), (3.0, (0, 2.6, 38), (0, 8.8, 4), 60, 'out'), (T, (0, 2.4, 35), (0, 7.6, 4), 58)], [(hit, 2.6), (hit + 0.15, 1.2)])

    return T, frame


# ───────────────────────── 今夕何夕 ─────────────────────────


@move('night', 'both')
def night(d, hero):
    """大招：星域蓋下來，黑潮從場邊往中間收；四盞燈只有一盞是亮的，全隊擠進同一圈燈光裡"""
    T, close = 7.0, 5.1
    dome = fx.Domain()
    lamps = [fx.Lantern(f'lamp{i}', 6.5, seed=i * 2.0) for i in range(4)]
    places = [(0.0, 23.5), (-19.0, 13.0), (19.0, 14.0), (3.0, -22.0)]
    tide = fx.Halo('tide fire', RED, high=8.5, thick=0.9, half=-1)
    tide2 = fx.Halo('tide ice', BLUE, high=8.5, thick=0.9, half=1)
    pillars = [fx.Beam(f'mansion{i}', FIRE if math.sin(i / 28 * 2 * PI + 0.11) < 0 else ICE, light=False, power=0.55) for i in range(28)]
    tops = [fx.Star(f'mansion star{i}', FIRE if math.sin(i / 28 * 2 * PI + 0.11) < 0 else ICE) for i in range(28)]
    links = [fx.Thread(f'mansion link{i}', FIRE if math.sin((i + 0.5) / 28 * 2 * PI + 0.11) < 0 else ICE) for i in range(28)]
    blasts = [fx.Burst('night fire', FIRE, 13.0, rocks=50, sparks=260, seed=240, tall=0.9), fx.Burst('night ice', ICE, 13.0, rocks=0, sparks=260, seed=241, tall=0.9)]
    orb = fx.Eye('night eye')
    e1, e2 = fx.Embers('night e1', FIRE, 240, 38, 22), fx.Embers('night e2', ICE, 240, 38, 22, seed=4)
    a0, b0 = meeting()
    a1 = tilt(a0, waist=(-3.4, 16.4, -4.0), roll=0.10, L=(-1.4, 25.6, -2.2), R=(-10.0, 22.6, -1.0), Lf=(0.3, 1, 0.1), Lp=(0.5, 0, 0.8), Rf=(-0.6, 0.8, 0.2), Rp=(0.2, 0, 1), eye=(0, 24, 20), flare=0.25, bulge=1.5, mouth=0.4, turn=PI * 1.9)
    b1 = tilt(b0, waist=(3.4, 15.8, -4.0), roll=-0.10, R=(1.4, 25.0, -2.2), L=(10.0, 21.8, -1.0), Rf=(-0.3, 1, 0.1), Rp=(-0.5, 0, 0.8), Lf=(0.6, 0.8, 0.2), Lp=(-0.2, 0, 1), eye=(0, 24, 20), flare=0.25, bulge=1.5, mouth=0.4, turn=PI * 2.9)
    a2 = tilt(a1, waist=(-3.6, 15.4, -3.0), pitch=0.30, L=(-0.8, 13.2, 6.0), R=(-9.6, 14.0, 5.0), Lf=(0.1, -0.7, 0.7), Lp=(0.1, -0.7, -0.6), Rf=(-0.3, -0.7, 0.7), Rp=(0, -0.7, -0.6), eye=(0, 0, 22), mouth=0.8, angry=1.0, flare=0.4, turn=PI * 2.6)
    b2 = tilt(b1, waist=(3.6, 14.8, -3.0), pitch=0.30, R=(0.8, 12.8, 6.0), L=(9.6, 13.4, 5.0), Rf=(-0.1, -0.7, 0.7), Rp=(-0.1, -0.7, -0.6), Lf=(0.3, -0.7, 0.7), Lp=(0, -0.7, -0.6), eye=(0, 0, 22), mouth=0.8, angry=1.0, flare=0.4, turn=PI * 3.6)
    A = [(0, a0), (1.5, a1, 'io'), (4.6, tilt(a1, waist=(-3.4, 17.0, -4.2), turn=PI * 2.4)), (close, a2, 'slam'), (T, tilt(a2, waist=(-3.6, 15.0, -3.0)))]
    B = [(0, b0), (1.5, b1, 'io'), (4.6, tilt(b1, waist=(3.4, 16.4, -4.2), turn=PI * 3.4)), (close, b2, 'slam'), (T, tilt(b2, waist=(3.6, 14.4, -3.0)))]

    def frame(t):
        d.at(t, track(A, t), track(B, t), dt=1 / FPS)
        dome.at(ease((t - 0.5) / 1.9))
        for i in range(28):
            a = i / 28 * 2 * PI + 0.11
            s = 1.0 + ((i * 11) % 28) * 0.045
            k = ease((t - s) / 0.35)
            c = np.array([math.sin(a) * 43, 0, math.cos(a) * 43])
            h = 9 + 5 * ((i * 7) % 5) / 4
            pillars[i].at(c + [0, h * k + 0.1, 0], c, 0.10, 0.75 * k)
            tops[i].at(c + [0, h, 0], 0.55 * k + 0.01, k, t + i, 0)
            b = (i + 1) / 28 * 2 * PI + 0.11
            h2 = 9 + 5 * (((i + 1) % 28 * 7) % 5) / 4
            links[i].at(c + [0, h, 0], (math.sin(b) * 43, h2, math.cos(b) * 43), 0.55 * ease((t - 2.4) / 0.4), r=0.05, sag=0.0, t=t)
        for i, (l, (x, z)) in enumerate(zip(lamps, places)):
            k = ease((t - 1.6 - i * 0.12) / 0.4)
            lit = 1.0 if i == 0 else 0.0
            on = k * (0.35 + 0.65 * ease((t - 2.6) / 0.35)) if lit else k * 0.35 * (1 - ease((t - 4.0 - i * 0.1) / 0.3))
            grow = 1.0 if i else 0.72 + 0.28 * ease((t - 2.9) / 1.2)
            l.at(t, x, z, on * (1 + 0.5 * math.exp(-max(0, t - close) * 3) * (t > close)), high=2.6 + 7 * (1 - k), r=6.5 * grow)
        r = lerp(46.0, 6.5, np.clip((t - 2.4) / (close - 2.4), 0, 1) ** 1.25)
        on = ease((t - 2.4) / 0.3) * (1 - ease((t - close) / 0.25))
        x = places[0][0] * (46 - r) / 39.5
        z = places[0][1] * (46 - r) / 39.5
        tide.at(r, on * 0.9, x, z), tide2.at(r + 0.25, on * 1.3, x, z)
        for i, b in enumerate(blasts):
            b.at(t - close - 0.02, np.array([(-13.0, 13.0)[i], 0, 9.0]))
        k = ease((t - 3.2) / 1.6)
        orb.at(np.array([0, 24.0, -3.0]), 3.0 * k + 0.01, k, 0.9 * k * (1 - ease((t - close) / 0.4)), 0.5 * ease((t - 4.7) / 0.35) * (1 - ease((t - close - 0.05) / 0.3)))
        e1.at(t, 1, -14), e2.at(t, 1, 14)
        # 四個人往亮的那盞燈跑
        for n, a, b, t0 in (('pyro', (-10.0, 27.5), (-2.4, 24.6), 2.5), ('cryo', (-6.0, 19.0), (-0.9, 21.6), 2.7), ('storm', (12.5, 26.5), (2.6, 24.8), 2.45), ('lumen', (4.2, 21.0), (1.4, 21.4), 2.9)):
            h = getattr(hero, n)
            far = math.dist(a, b)
            k = np.clip((t - t0) / (far / 7.6), 0, 1)
            p = lerp(np.array(a), np.array(b), k)
            if 0 < k < 1:
                h.run(*p, yaw_to(a, b), k * far)
            else:
                h.stand(*p, (0, 14, 0), t=t, stance=0.3 if k < 1 else 0.38, lean=0.06 if t < close else 0.16)
        cam(t, [(0, (0.6, 2.4, 37), (0, 12.0, 0), 58), (1.8, (0.6, 2.2, 38), (0, 15.5, 0), 64), (3.2, (0.6, 3.2, 40), (0, 11.4, 4), 62), (close - 0.2, (0.4, 3.0, 39), (0, 11.6, 4), 62), (close + 0.3, (0.2, 2.8, 37.5), (0, 9.2, 6), 58, 'out'), (T, (0.0, 2.6, 35.0), (0, 8.4, 6), 54)], [(close, 2.8), (close + 0.2, 1.6), (close + 0.45, 0.8)])

    return T, frame


# ───────────────────────── 同輝 ─────────────────────────


@move('core', 'both')
def core(d, hero):
    """最後：兩張臉第一次靠在一起，中間睜開一隻眼睛。打破它，兩尊化成星；打不破，整座祭壇一起亮掉"""
    T, burst_ = 6.4, 4.7
    c = np.array([0.0, 16.6, 2.6])
    eye = fx.Eye('core eye')
    star = fx.Star('core star', GOLD)
    rings = [fx.Halo(f'core ring{i}', (RED, BLUE, GOLD)[i], high=0.8, thick=0.35) for i in range(3)]
    shots = fx.Bolts('core shots', [(1.7 + i * 0.13, ((-6, 1.5, 24), (-2.5, 1.5, 25), (2.5, 1.5, 25), (6, 1.5, 24))[i % 4], c + [0, 0, 0.6], 66) for i in range(21)], GOLD, size=0.10)
    sprays = [fx.Spray(f'core spray{i}', (FIRE, ICE)[i % 2], 60, (3, 12), size=(0.03, 0.10), life=0.6, seed=250 + i, fall=0.4) for i in range(8)]
    last = [fx.Spray(f'core last{i}', col, 420, (5, 30), up=1.0, size=(0.04, 0.16), life=1.7, seed=260 + i, fall=0.10, drag=1.8) for i, col in enumerate((FIRE, ICE, GOLD))]
    e1, e2 = fx.Embers('core e1', FIRE, 260, 26, 26, rise=2.6), fx.Embers('core e2', ICE, 260, 26, 26, seed=4, rise=2.6)
    a0 = pose(waist=(-6.3, 11.2, -0.4), yaw=1.20, pitch=0.16, roll=0.0, chest=(0.0, 0.10, 0), eye=tuple(c), limit=1.0, tilt=-0.10, angry=0.0, L=(-1.9, 13.9, 1.0), R=(-1.8, 13.5, 4.4), Lf=(0.9, 0.35, 0.1), Rf=(0.9, 0.35, -0.1), Lp=(-0.2, 1, 0.35), Rp=(-0.2, 1, -0.35), Lpole=(-0.5, -1, -0.6), Rpole=(-0.5, -1, 0.6), Lc=0.18, Rc=0.18, turn=PI * 0.9, bulge=0.9, flare=0.06, open=0.8)
    far = tilt(a0, waist=(-8.2, 11.6, -1.0), yaw=0.8, L=(-4.4, 17.0, 2.0), R=(-10.4, 15.0, 5.0), open=0.3)
    a1 = tilt(a0, waist=(-6.6, 11.4, -0.4), L=(-2.5, 13.7, 0.7), R=(-2.4, 13.2, 4.6), blink=0.0, mouth=0.5, angry=0.9, open=1.0, flare=0.14)
    a2 = tilt(a0, waist=(-4.0, 11.7, -0.6), L=(-1.9, 15.4, 0.6), R=(-1.8, 14.8, 4.8), Lf=(0.8, 0.6, 0.0), Rf=(0.8, 0.6, 0.0), Lp=(0.5, -0.2, 1), Rp=(0.5, 0.1, -1), blink=1.0, angry=0.0, sorrow=0.35, mouth=0.0, open=1.0, tilt=-0.22, flare=0.02)
    A = [(0, far), (1.1, a0, 'io'), (2.2, tilt(a0, angry=0.6)), (4.3, a1), (burst_, a1), (5.3, a2, 'io'), (T, a2)]
    B = [(k[0], tilt(mirror(k[1]), turn=PI * 1.9), *k[2:]) for k in A]

    def frame(t):
        fade = 1 - 0.55 * ease((t - 5.4) / 0.9)
        a, b = track(A, t), track(B, t)
        d.at(t, tilt(a, glow=1.0), tilt(b, glow=1.0), dt=1 / FPS)
        k = ease((t - 0.9) / 0.5)
        size = (1.5 + 1.7 * ease((t - 1.2) / 3.3)) * (1 + 0.02 * math.sin(t * 22))
        gone = ease((t - burst_) / 0.18)
        eye.at(c, size * (1 + 1.6 * gone), 0.25 + 0.75 * ease((t - 1.0) / 2.6), k * (1 - gone), 0.05 + 0.75 * ease((t - 4.25) / 0.45), toward=(0, 13, 40))
        star.at(c, 0.4 + 2.4 * math.exp(-max(0, t - burst_) * 1.6), 0 if t < burst_ - 0.05 else 1 - ease((t - burst_ - 0.6) / 1.2), t * 0.4, 900)
        for i, q in enumerate(rings):
            w = (t - burst_ - i * 0.10) / 1.2
            q.at(3 + 40 * (1 - (1 - np.clip(w, 0, 1)) ** 2), 0 if not 0 < w < 1 else (1 - w) * 1.2, 0, 0, 0.1)
        shots.at(t)
        for i, s in enumerate(sprays):
            u = 2.1 + i * 0.33
            s.at(t - u, c + [0, 0, 1.0], push=(0, 3, 6))
        for s in last:
            s.at(t - burst_, c)
        e1.at(t, 1, -6), e2.at(t, 1, 6)
        for n, x, z in (('pyro', -6, 24.5), ('cryo', -2.5, 25.5), ('storm', 2.5, 25.5), ('lumen', 6, 24.5)):
            getattr(hero, n).stand(x, z, (0, 15, 2), t=t, right=(0.28, 1.45, 0.48) if 1.5 < t < burst_ else (0.3, 1.25, 0.3), staff=(0.05, 0.85, 0.55) if 1.5 < t < burst_ else (0.1, 1, 0.2))
        cam(t, [(0, (0, 3.0, 34), (0, 12.4, 0), 54), (1.4, (0, 6.5, 27), (0, 14.4, 1), 50), (4.2, (0, 11.5, 20.5), (0, 16.0, 2), 46), (burst_, (0, 11.5, 20.5), (0, 16.0, 2), 46), (5.4, (0, 9.5, 25), (0, 15.4, 1), 50, 'out'), (T, (0, 8.5, 26.5), (0, 15.4, 1), 50)], [(burst_, 1.6), (3.0, 0.25), (3.6, 0.3), (4.2, 0.5)])

    return T, frame


# ───────────────────────── 相見（開頭的主視覺） ─────────────────────────


@move('meet', 'both')
def meet(d, hero):
    """參商相見：頁首那段慢慢推進的影片"""
    T = 9.0
    e1, e2 = fx.Embers('meet e1', FIRE, 260, 34, 22), fx.Embers('meet e2', ICE, 260, 34, 22, seed=4)
    a, b = meeting()

    def frame(t):
        w = 2 * PI / T
        s = math.sin(t * w)
        c = math.cos(t * w)
        p = tilt(a, waist=(-4.3, 12.6 + 0.35 * s, -1.5), roll=0.20 + 0.02 * c, turn=PI * 0.9 + 0.25 * s, L=(-0.95 - 0.25 * c, 20.2 + 0.3 * s, 2.6), R=(-10.6, 17.2 + 0.4 * c, 3.0))
        q = tilt(b, waist=(4.3, 11.8 - 0.35 * s, -1.0), roll=-0.20 - 0.02 * c, turn=PI * 1.9 + 0.25 * s, R=(0.95 + 0.25 * c, 19.6 - 0.3 * s, 3.0), L=(10.4, 14.6 + 0.4 * c, 4.6))
        d.at(t, p, q, dt=1 / FPS)
        e1.at(t, 1, -14), e2.at(t, 1, 14)
        line_up(hero, t)
        cam(t, [(0, (-1.4, 1.5, 34.2), (0, 11.4, 0), 55), (T / 2, (1.4, 1.9, 32.6), (0, 11.6, 0), 55), (T, (-1.4, 1.5, 34.2), (0, 11.4, 0), 55)])

    return T, frame


def line_up(hero, t=0.0, z=25.0, k=1.0):
    """四個人站成一排，背對鏡頭"""
    hero.pyro.stand(-3.6 * k, z + 0.6, t=t, staff=(0.25, 1.0, 0.1), right=(0.36, 1.52, 0.30), left=(-0.40, 1.05, 0.25))
    hero.cryo.stand(-1.2 * k, z + 1.8, t=t + 1, staff=(-0.1, 1.0, 0.35), right=(0.28, 1.15, 0.38), left=(-0.42, 1.25, 0.30), stance=0.2)
    hero.storm.stand(1.5 * k, z + 0.9, t=t + 2, staff=(0.9, 0.5, 0.2), right=(0.42, 1.05, 0.10), left=(-0.38, 1.40, 0.35), stance=0.42)
    hero.lumen.stand(4.0 * k, z + 1.5, t=t + 3, staff=(0.05, 1.0, 0.15), right=(0.26, 1.30, 0.36), left=(-0.44, 1.10, 0.20), stance=0.22)
