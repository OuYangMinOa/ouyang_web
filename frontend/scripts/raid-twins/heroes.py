"""遊戲裡的四個玩家角色（`raid-heroes/` 做的那幾個），擺在前面當比例尺。`grab.py` 先做好、存成檔案。"""
import math
import pickle

import bpy
import numpy as np

from figure import Figure, Item, between, euler, turn, unit
from kit import Mesh, Rig
from nodes import S, material
from stage import DATA, group, keep

NAMES = ('pyro', 'cryo', 'storm', 'lumen')
GLOW = {'pyro': (1.0, 0.36, 0.10), 'cryo': (0.45, 0.80, 1.0), 'storm': (0.62, 0.42, 1.0), 'lumen': (0.55, 1.0, 0.72)}


class Hero(Figure):
    def __init__(self, name):
        d = pickle.loads((DATA / f'{name}.pkl').read_bytes())
        self.name, self.items, self.live = name, [], []
        self.where = group(name)
        self.rig = rig = Rig()
        rig.names, rig.parents, rig.heads = list(d['names']), list(d['parents']), [np.array(h) for h in d['heads']]
        self.chains = [s['bones'] for s in d['springs']]
        self._axes()
        self.reset()

        def load(suffix, color):
            im = bpy.data.images.load(str(DATA / f'{name}{suffix}.png'))
            im.name = f'{name}{suffix}'
            return im

        base, mask = load('', True), load('-m', False)

        def shade(g):
            c, a = g.image(base, g.uv(), color=True)
            k = g.t.nodes.new('ShaderNodeSeparateColor')
            g.put(k.inputs[0], g.image(mask, g.uv())[0])
            metal, glow = S(g, k.outputs[0]), S(g, k.outputs[1])
            s = g.surface(color=c, metal=metal * 0.9, rough=g.lerp(0.62, 0.3, metal), glow=c, power=glow * 4.0)
            return g.blend(g.clear(), s, g.smooth(a, 0.4, 0.6))

        mat = material(name, shade)
        gem = material(f'{name} gem', lambda g: g.emit(GLOW[name], 14.0))
        for k, p, f, uv, w, n, look in d['parts']:
            full = np.zeros((len(p), 260), np.float32)
            full[:, : w.shape[1]] = w
            m = Mesh(p, f, uv, full)
            o = keep(f'{name} {k}', p, f, gem if k == 'gem' else mat, uv=uv, smooth=k != 'gem', where=self.where)
            o['glow'] = 1.0
            if k == 'gem':
                m.p = m.p + rig.head('staff') + [0, d['extra']['staff']['tip'], 0]
                m.bind(rig['staff'])
            self.items.append(Item(o, m, rig))
        self.tip = d['extra']['staff']['tip']

    def act(self, x, z, yaw, lift=0.0, lean=0.06, legs=(-0.4, 0.27, 0.2, 0.27), twist=0.05, look=None, staff=(0.1, 1.0, 0.2), right=(0.30, 1.25, 0.30), left=(-0.35, 1.30, 0.45), wind=0.25, roll=0.0, ground=True):
        """站在 (x, z)、面向 `yaw`；`legs` 是左大腿、左小腿、右大腿、右小腿（大腿負的是往前、小腿正的是往後彎）；
        `right`、`left` 是手的位置（自己的座標：右邊、上面、前面）"""
        rig = self.rig
        self.r = {}
        hips = rig.head('hips')
        self.place((x, hips[1], z), yaw, lean, roll, 1.0)
        for s, k, a, b in (('L', 1, *legs[:2]), ('R', -1, *legs[2:])):
            self.r[f'thigh{s}'] = turn((1, 0, 0), a - lean * 0.8) @ turn((0, 0, 1), k * 0.08)
            self.r[f'shin{s}'] = turn((1, 0, 0), b)
            self.r[f'foot{s}'] = turn((1, 0, 0), -a - b + lean * 0.4 if ground else 0.5)
        self.r['spine'] = euler(twist, 0.05, 0)
        self.solve()
        foot = min(self.spot(f'toe{s}')[1] - rig.head(f'toe{s}')[1] for s in 'LR')
        self.at[1, 3] += lift - (foot if ground else 0.0)
        self.solve()
        own = euler(yaw, 0, 0)
        o = np.array([x, lift, z])
        world = lambda v: o + own @ euler(0, lean, roll) @ np.array([-v[0], v[1], v[2]])  # 面向 +z 時右手在 -x
        self.gaze(look if look is not None else o + own @ np.array([0, 1.4, 10]), 0.9)
        self.reach('R', world(right), own @ np.array([-0.4, -1, -0.3]), own @ np.array([0.2, 0.1, 1.0]), own @ np.array([1.0, 0, 0]))
        self.reach('L', world(left), own @ np.array([0.4, -1, -0.3]), own @ np.array([0.1, 0.5, 1.0]), own @ np.array([0, -0.4, 1.0]))
        self.grip('R', 0.75), self.grip('L', 0.15, 0.6)
        m = self.solve()
        # 法杖的原點在握把：搬到手心
        hand = m[rig['handR']]
        grip = np.eye(4)
        grip[:3, :3] = hand[:3, :3].T @ between((0, 1, 0), own @ np.array([-staff[0], staff[1], staff[2]]))
        grip[:3, 3] = rig.head('handR') + self.point['R'] * 0.075 + self.palm['R'] * 0.022
        up = rig.parents[rig['staff']]
        self.r['staff'] = np.linalg.inv(m[up] if up >= 0 else self.at) @ hand @ grip
        # 衣襬往後飄
        side = own.T @ np.array([1.0, 0, 0.3])
        for c in self.chains:
            for i, b in enumerate(c):
                n = rig.names[b]
                if not n.startswith('hair'):
                    self.r[n] = turn((1, 0, 0), wind * (0.35 + 0.12 * i) * (1 if rig.heads[b][2] < 0.02 else 0.15)) @ turn((0, 0, 1), 0.05 * side[0])
                else:
                    self.r[n] = turn((1, 0, 0), max(0.0, wind - 0.3) * 0.5)
        self.pose()
        return self

    def stand(self, x, z, look=(0, 12, 0), stance=0.3, t=None, **k):
        """站著：面向 `look`"""
        if t is not None:
            stance += 0.02 * math.sin(t * 1.7)
            k['lean'] = k.get('lean', 0.06) + 0.015 * math.sin(t * 1.7 + 1)
        return self.act(x, z, math.atan2(look[0] - x, look[2] - z), look=look, legs=(-stance - 0.10, 0.20 + 0.22 * stance, stance - 0.10, 0.20 + 0.22 * stance), **k)

    def run(self, x, z, yaw, far, look=None, lift=0.0, **k):
        """跑步：`far` 是跑了幾公尺（決定腳到哪裡）"""
        a = far * 1.75
        s, c = math.sin(a), math.cos(a)
        leg = lambda s, c: (-0.25 - 0.85 * s, 0.35 + 1.15 * max(0.0, c))
        o = dict(lean=0.32, twist=0.22 * s, wind=0.85, staff=(0.25, 0.75, -0.6), right=(0.36, 1.05 + 0.05 * c, 0.05 + 0.18 * s), left=(-0.34, 1.10, 0.10 - 0.28 * s))
        o.update(k)
        return self.act(x, z, yaw, lift=lift + 0.10 * abs(math.sin(a)), legs=(*leg(s, c), *leg(-s, -c)), look=look, **o)

    def dash(self, x, z, yaw, k=0.5, look=None, lift=0.25):
        """閃避：整個人往前衝，`k` 0～1 是衝到哪裡"""
        return self.act(x, z, yaw, lift=lift * math.sin(k * math.pi) + 0.12, lean=0.95, legs=(-1.15, 1.45, 0.55, 0.55), look=look, wind=1.5, staff=(0.2, 0.25, -1.0), right=(0.42, 1.05, -0.25), left=(-0.40, 1.15, -0.30), ground=False)

    def jump(self, x, z, yaw, k, high=2.2, look=None, dy=0.0, **q):
        """跳：`k` 0～1"""
        h = 4 * k * (1 - k) * high
        o = dict(lean=0.10, wind=0.9 - 0.9 * k, staff=(0.5, 0.8, 0.1), right=(0.48, 1.45, 0.15), left=(-0.55, 1.40, 0.15))
        o.update(q)
        tuck = math.sin(k * math.pi)
        return self.act(x, z, yaw, lift=h + dy, legs=(-0.35 - 0.75 * tuck, 0.35 + 1.15 * tuck, -0.05 - 0.45 * tuck, 0.35 + 1.0 * tuck), look=look, ground=h < 0.05, **o)
