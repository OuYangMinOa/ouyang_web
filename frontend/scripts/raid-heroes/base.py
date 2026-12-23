"""底模：VRoid Studio 測試版附的範例角色（pixiv 用 CC0 釋出）。只拿臉、身體、頭髮和布料的皺褶，衣服和配件都是另外做的。

授權：官方說明「The CC license for these models is CC0. … Copyright is waived」，每個檔案裡也寫著 licenseName = CC0
（下面 `load` 會檢查）。AvatarSample_A、B、C 不是 CC0，不要用。
"""
import io
import json
import math
import os
import pathlib
import struct
import urllib.request

import numpy as np
from PIL import Image

from kit import BONES, Mesh, Rig, smooth, unit

ROOT = pathlib.Path(__file__).resolve().parents[2]
CACHE = pathlib.Path(os.environ.get('RAID_HEROES_CACHE', ROOT / 'node_modules/.cache/raid-heroes'))
SOURCE = 'https://raw.githubusercontent.com/madjin/vrm-samples/e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/beta/'

SIDES = (('L', 'left'), ('R', 'right'))
FINGERS = (('thumb', 'Thumb'), ('index', 'Index'), ('mid', 'Middle'), ('ring', 'Ring'), ('little', 'Little'))


def fetch(name):
    file = CACHE / f'{name}.vrm'
    if not file.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(SOURCE + f'{name}.vrm', headers={'User-Agent': 'Mozilla/5.0 (compatible; raid-heroes/1.0)'})
        with urllib.request.urlopen(request, timeout=300) as r:
            data = r.read()
        part = file.with_suffix(f'.{os.getpid()}.part')
        part.write_bytes(data)
        part.replace(file)
    return file


class Base:
    """`parts` 是照材質分開的網格（uv 是自己那張貼圖的 0～1）、`skins` 是貼圖、`faces` 是臉上每一塊的表情位移"""

    def __init__(self, name, height, head=1.0, arms=0.5):
        data = fetch(name).read_bytes()
        n = struct.unpack('<I', data[12:16])[0]
        self.j = j = json.loads(data[20 : 20 + n])
        self.bin = memoryview(data)[20 + n + 8 :]
        vrm = j['extensions']['VRM']
        assert vrm['meta']['licenseName'] == 'CC0', name
        nodes = j['nodes']
        up = {c: i for i, x in enumerate(nodes) for c in x.get('children', [])}

        def world(i):
            p = np.zeros(3)
            while i is not None:
                p += nodes[i].get('translation', [0, 0, 0])
                i = up.get(i)
            return p * [-1, 1, -1]

        human = {h['bone']: h['node'] for h in vrm['humanoid']['humanBones']}
        self.rig = rig = Rig()
        #: glTF 的節點 → 我們的骨頭
        to = {}

        def bone(ours, parent, *theirs):
            i = rig.add(ours, parent, world(human[theirs[0]]))
            for t in theirs:
                to[human[t]] = i

        bone('hips', None, 'hips')
        bone('spine', 'hips', 'spine')
        bone('chest', 'spine', 'chest', 'upperChest')
        bone('neck', 'chest', 'neck')
        bone('head', 'neck', 'head', 'leftEye', 'rightEye')
        for s, side in SIDES:
            bone(f'shoulder{s}', 'chest', f'{side}Shoulder')
            bone(f'upper{s}', f'shoulder{s}', f'{side}UpperArm')
            bone(f'fore{s}', f'upper{s}', f'{side}LowerArm')
            bone(f'hand{s}', f'fore{s}', f'{side}Hand')
            for ours, theirs in FINGERS:
                bone(f'{ours}{s}1', f'hand{s}', f'{side}{theirs}Proximal')
                bone(f'{ours}{s}2', f'{ours}{s}1', f'{side}{theirs}Intermediate', f'{side}{theirs}Distal')
        for s, side in SIDES:
            bone(f'thigh{s}', 'hips', f'{side}UpperLeg')
            bone(f'shin{s}', f'thigh{s}', f'{side}LowerLeg')
            bone(f'foot{s}', f'shin{s}', f'{side}Foot')
            bone(f'toe{s}', f'foot{s}', f'{side}Toes')

        # 頭髮會飄的骨頭
        k = 0
        for g in vrm['secondaryAnimation']['boneGroups']:
            if g.get('comment'):
                continue
            for r in g['bones']:
                line = [r]
                while nodes[line[-1]].get('children'):
                    line.append(nodes[line[-1]]['children'][0])
                if len(line) < 2:
                    continue
                ids = rig.chain(f'hair{k}_', 'head', [world(i) for i in line], stiff=60 + 190 * g['stiffiness'], drag=7, gravity=8, wind=9 - 5 * g['stiffiness'], radius=g['hitRadius'], kind='hair', limit=75)
                for i, node in enumerate(line):
                    to[node] = ids[min(i, len(ids) - 1)]
                k += 1

        def owner(i):
            while i is not None and i not in to:
                i = up.get(i)
            return 0 if i is None else to[i]

        self.parts, self.skins, self.faces = {}, {}, {}
        # 每一塊網格用哪一組骨頭、哪些表情
        skin_of = {x['mesh']: x['skin'] for x in nodes if 'mesh' in x and 'skin' in x}
        shapes = {g['name']: {(b['mesh'], b['index']): b['weight'] / 100 for b in g['binds']} for g in vrm['blendShapeMaster']['blendShapeGroups']}
        self.shapes = list(shapes)
        for mi, mesh in enumerate(j['meshes']):
            joints = np.array([owner(i) for i in j['skins'][skin_of[mi]]['joints']])
            found = {}
            for prim in mesh['primitives']:
                at = prim['attributes']
                idx = self.read(prim['indices']).ravel().astype(int)
                used, f = np.unique(idx, return_inverse=True)
                p = self.read(at['POSITION'])[used] * [-1, 1, -1]
                w = np.zeros((len(used), BONES), np.float32)
                jo, we = joints[self.read(at['JOINTS_0'])[used].astype(int)], self.read(at['WEIGHTS_0'])[used]
                for c in range(4):
                    np.add.at(w, (np.arange(len(used)), jo[:, c]), we[:, c])
                m = Mesh(p, f.reshape(-1, 3), self.read(at['TEXCOORD_0'])[used], w, self.read(at['NORMAL'])[used] * [-1, 1, -1])
                moves = {}
                if prim.get('targets'):
                    for name_, binds in shapes.items():
                        d = np.zeros((len(used), 3))
                        for (bm, bi), bw in binds.items():
                            if bm == mi:
                                d += self.read(prim['targets'][bi]['POSITION'])[used] * [-1, 1, -1] * bw
                        moves[name_] = d
                key = self.label(j['materials'][prim['material']]['name'])
                found.setdefault(key, []).append((m, moves))
                self.texture(key, prim['material'])
            for key, lst in found.items():
                at, ps = 0, [m for m, _ in lst]
                m = Mesh(np.concatenate([m.p for m in ps]), np.concatenate([m.f + a for m, a in zip(ps, np.cumsum([0] + [len(m.p) for m in ps[:-1]]))]), np.concatenate([m.uv for m in ps]), np.concatenate([m.w for m in ps]), np.concatenate([m.n for m in ps]))
                self.parts[key] = m
                if lst[0][1]:
                    self.faces[key] = {n_: np.concatenate([mv[n_] for _, mv in lst]) for n_ in shapes}
        self._size(height, head)
        self._lower(arms)

    @staticmethod
    def label(name):
        for key in ('FaceMouth', 'EyeWhite', 'FaceEyeline', 'FaceEyelash', 'FaceBrow', 'EyeIris', 'EyeHighlight', 'EyeExtra', 'Face_00_SKIN', 'Body_00_SKIN', 'Tops', 'Bottoms', 'Shoes', 'HairBack'):
            if key in name:
                return {'Face_00_SKIN': 'Face', 'Body_00_SKIN': 'Body'}.get(key, key)
        return 'Hair' + (name[-1] if name[-1].isdigit() and 'HAIR_0' in name else '1')

    def read(self, i):
        a = self.j['accessors'][i]
        width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        kind = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']]
        if 'bufferView' in a:
            v = self.j['bufferViews'][a['bufferView']]
            start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
            step = v.get('byteStride') or width * np.dtype(kind).itemsize
            raw = np.frombuffer(self.bin, np.uint8, step * (a['count'] - 1) + width * np.dtype(kind).itemsize, start)
            out = np.lib.stride_tricks.as_strided(raw, (a['count'], width * np.dtype(kind).itemsize), (step, 1)).copy().view(kind).reshape(a['count'], width)
        else:
            out = np.zeros((a['count'], width), kind)
        if 'sparse' in a:
            s = a['sparse']
            out = out.copy()
            iv, vv = self.j['bufferViews'][s['indices']['bufferView']], self.j['bufferViews'][s['values']['bufferView']]
            ik = {5121: 'u1', 5123: '<u2', 5125: '<u4'}[s['indices']['componentType']]
            ids = np.frombuffer(self.bin, ik, s['count'], iv.get('byteOffset', 0) + s['indices'].get('byteOffset', 0))
            out[ids] = np.frombuffer(self.bin, kind, s['count'] * width, vv.get('byteOffset', 0) + s['values'].get('byteOffset', 0)).reshape(-1, width)
        return out.astype(float)

    def texture(self, key, material):
        if key in self.skins:
            return
        t = self.j['materials'][material].get('pbrMetallicRoughness', {}).get('baseColorTexture')
        v = self.j['bufferViews'][self.j['images'][self.j['textures'][t['index']]['source']]['bufferView']]
        start = v.get('byteOffset', 0)
        self.skins[key] = Image.open(io.BytesIO(bytes(self.bin[start : start + v['byteLength']]))).convert('RGBA')

    def _size(self, height, head):
        """整個人縮放到 `height` 公尺高（頭頂），再把頭放大 `head` 倍（遊戲裡離得遠，頭大一點臉才看得清楚）"""
        rig = self.rig
        top = self.parts['Face'].p[:, 1].max()
        hair = max(m.p[:, 1].max() for k, m in self.parts.items() if k.startswith('Hair'))
        k = height / max(top, hair if hair < top + 0.12 else top + 0.03)
        inside = np.zeros(BONES, bool)
        for i, p in enumerate(rig.parents):
            inside[i] = rig.names[i] == 'head' or (p >= 0 and inside[p])
        c = rig.head('head') * k + [0, 0.012 * height, 0]
        for key, m in self.parts.items():
            w = m.w[:, inside].sum(1, keepdims=True)
            m.p = m.p * k
            m.p = m.p + (m.p - c) * (head - 1) * smooth(0, 1, w)
            for name, d in self.faces.get(key, {}).items():
                self.faces[key][name] = d * k * head
        for i in range(len(rig.heads)):
            h = rig.heads[i] * k
            rig.heads[i] = h + (h - c) * (head - 1) if inside[i] and rig.names[i] != 'head' else h
        for s in rig.springs:
            t = s['tail'] * k
            s['tail'] = t + (t - c) * (head - 1)
            s['radius'] *= k * head
        self.k = k

    def _lower(self, angle):
        """底模的手是往兩邊平舉的，放下來到離身體 `angle`（弧度）：衣服照手自然垂下的樣子做，形狀才自然"""
        rig = self.rig
        self.arms = angle
        turn_all = np.tile(np.eye(4), (BONES, 1, 1))
        for s, sign in (('L', 1), ('R', -1)):
            lift = 0.12  # 鎖骨跟著往下一點
            shoulder = _about(rig.head(f'shoulder{s}'), -sign * lift)
            upper = shoulder @ _about(rig.head(f'upper{s}'), -sign * (math.pi / 2 - angle - lift))
            for i, name in enumerate(rig.names):
                chain = []
                k = i
                while k >= 0:
                    chain.append(rig.names[k])
                    k = rig.parents[k]
                if f'upper{s}' in chain:
                    turn_all[i] = upper
                elif f'shoulder{s}' in chain:
                    turn_all[i] = shoulder
        for key, m in self.parts.items():
            t = np.einsum('vb,bij->vij', m.w[:, : len(rig.names)].astype(float), turn_all[: len(rig.names)])
            m.p = np.einsum('vij,vj->vi', t[:, :3, :3], m.p) + t[:, :3, 3]
            if m.n is not None:
                m.n = unit(np.einsum('vij,vj->vi', t[:, :3, :3], m.n))
        for i in range(len(rig.heads)):
            h = rig.heads[i]
            rig.heads[i] = turn_all[i][:3, :3] @ h + turn_all[i][:3, 3]


def _about(point, angle):
    """繞著通過 `point` 的前後軸轉"""
    c, s = math.cos(angle), math.sin(angle)
    m = np.eye(4)
    m[:2, :2] = [[c, -s], [s, c]]
    m[:3, 3] = point - m[:3, :3] @ point
    return m
