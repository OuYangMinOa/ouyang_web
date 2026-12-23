"""四個角色共用的：臉、眼睛、頭髮、身體放進貼圖集，表情挑出要用的幾種"""
import colorsys

import numpy as np
from PIL import Image

from kit import HAIR, SKIN, Mesh, join, smooth, unit

#: 遊戲用到的表情：底模自己的表情混起來
LOOKS = {
    'blink': {'Blink': 1},
    'shout': {'A': 0.75, 'Angry': 0.55},
    'hurt': {'Sorrow': 0.7, 'Blink': 0.75, 'I': 0.4},
    'smile': {'Fun': 0.7, 'Joy': 0.0},
}
#: 臉上每一塊在貼圖集裡放多大
FACE_ROOM = {
    'Face': (512, 512),
    'EyeIris': (512, 256),
    'FaceMouth': (256, 256),
    'EyeWhite': (256, 128),
    'EyeHighlight': (256, 128),
    'FaceEyeline': (256, 64),
    'FaceEyelash': (256, 64),
    'FaceBrow': (256, 64),
}
OVER = ('FaceEyeline', 'FaceEyelash', 'FaceBrow', 'EyeHighlight')


def wrap(m):
    """頭髮的貼圖座標有的超出 0～1（重複貼圖）：一束一束搬回來，跨在邊上的整束往旁邊挪"""
    parent = np.arange(len(m.p))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b, c in m.f:
        ra, rb, rc = find(a), find(b), find(c)
        parent[rb] = ra
        parent[find(rc)] = ra
    root = np.array([find(i) for i in range(len(m.p))])
    for r in np.unique(root):
        k = root == r
        m.uv[k] -= np.floor(m.uv[k].min(0) + 1e-3)
        m.uv[k] -= np.maximum(m.uv[k].max(0) - 1, 0)
    m.uv = np.clip(m.uv, 0, 1)
    return root


def recolor(im, fn):
    """`fn(rgb, x, y)` 收 0～1 的顏色和位置、回傳新的顏色；透明度不變"""
    a = np.asarray(im.convert('RGBA')).astype(np.float64) / 255
    h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    a[..., :3] = np.clip(fn(a[..., :3], (x + 0.5) / w, (y + 0.5) / h), 0, 1)
    return Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'RGBA')


def luma(rgb):
    return rgb @ np.array([0.299, 0.587, 0.114])


def ramp(t, stops):
    """照明暗換顏色：`stops` 是 [(位置, 0xrrggbb)…]"""
    pos = [s[0] for s in stops]
    col = np.array([[(s[1] >> 16 & 255) / 255, (s[1] >> 8 & 255) / 255, (s[1] & 255) / 255] for s in stops])
    return np.stack([np.interp(t, pos, col[:, k]) for k in range(3)], -1)


def face(base, atlas, iris, brow, skin=None):
    """臉的每一塊放進貼圖集。回傳（不透明的, 半透明的, 表情）"""
    solid, over, moves = [], [], {'face': {k: [] for k in LOOKS}, 'over': {k: [] for k in LOOKS}}
    for key, (w, h) in FACE_ROOM.items():
        im = base.skins[key]
        if key == 'EyeIris':
            im = recolor(im, iris)
        elif key == 'FaceBrow':
            im = recolor(im, brow)
        elif key == 'Face' and skin:
            im = recolor(im, skin)
        glow = Image.fromarray(np.dstack([np.zeros((h, w)), np.full((h, w), 70 if key == 'EyeIris' else 0), np.full((h, w), 255)]).astype(np.uint8))
        atlas.room(key, w, h).put(key, im, glow)
        m = base.parts[key].copy()
        atlas.place(m, key)
        (over if key in OVER else solid).append(m)
        for look, mix in LOOKS.items():
            d = sum(base.faces[key].get(n, 0) * k for n, k in mix.items())
            moves['over' if key in OVER else 'face'][look].append(d)
    f, o = join(*solid).tag(SKIN, 0.6), join(*over).tag(SKIN, 0)
    # 臉的明暗看起來要乾淨：法線換成一顆橢圓球的，鼻子、眼窩才不會有碎碎的陰影
    c = base.rig.head('head') + [0, 0.085, -0.01]
    for m in (f, o):
        d = m.p - c
        soft = unit(d / np.array([1.0, 1.25, 1.0]) ** 2 + [0, 0, 0.02])
        m.n = unit(m.n * 0.12 + soft * 0.88)
    return f, o, {k: {n: np.concatenate(v) for n, v in mv.items()} for k, mv in moves.items()}
