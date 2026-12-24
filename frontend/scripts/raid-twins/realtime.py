"""把兩尊星君縮成遊戲裡即時畫得動的樣子，寫成 src/games/raid/twins/*。

算圖用的零件（`shang.py`、`shen.py`）原封不動拿來：厚度和細分拿掉、照看不看得出來減面，材質換成每個頂點上的幾個數字
（遊戲裡的 `twinmat.ts` 照著畫）。頭髮、衣袖、披風、星河不匯出網格，只匯出怎麼長出來的（遊戲每一格自己算）。

只在要改造型時手動跑（在 frontend/，要先 `npm ci`；Python 要有 bpy、numpy、pillow、scipy、pycairo）：

    python scripts/raid-twins/realtime.py            兩尊都做
    python scripts/raid-twins/realtime.py --count    只看面數，不寫檔案
"""
import argparse
import json
import math
import pathlib
import struct
import subprocess
import sys
import tempfile
import zlib
from types import SimpleNamespace

import numpy as np
from PIL import Image

sys.dont_write_bytecode = True
HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / 'raid-heroes')]

import stage  # noqa: E402


class Nothing:
    """假的 Blender 物件：怎麼用都不會出錯，什麼也不做"""

    def __getattr__(self, name):
        return self

    def __call__(self, *a, **k):
        return self

    def __setattr__(self, name, value):
        pass

    def __setitem__(self, name, value):
        pass


# 不真的放進場景：要在別的模組載入之前換掉
stage.keep = lambda *a, **k: Nothing()

import figure  # noqa: E402
import shang  # noqa: E402
import shapes  # noqa: E402
import shen  # noqa: E402
from kit import TAU, Mesh, order, pack, quant, tidy, tube, unit, weights4  # noqa: E402
from tailor import occlusion  # noqa: E402

# 甲片、帶子只要一層（遊戲裡兩面都畫）
shapes.shell = lambda m, thick, **k: m


def wheel(r, rays=24):
    """腰帶扣上的小日輪在遊戲裡只有幾十點大：刻度和雲頭省掉"""
    if r > 0.1:
        return shapes.sun_wheel(r, rays)
    gold = [shapes.hoop(r * 0.60, r * 0.030, 28, 4), shapes.hoop(r * 0.455, r * 0.016, 24, 4)]
    for i in range(rays // 2):
        a = i / (rays // 2) * TAU
        gold.append(shapes.flame_ray(r * 0.36, r * 0.17, 0.42).move(shapes.turn((0, 0, 1), -a), np.array([math.sin(a), math.cos(a), 0]) * r * 0.62))
    ring = shapes.hoop(r * 0.60, r * 0.012, 28, 4, centre=(0, 0, r * 0.026))
    return shapes.join(*gold), ring, ring


shang.sun_wheel = wheel

ROOT = HERE.parents[1]
OUT = ROOT / 'src/games/raid/twins'


class Part:
    def __init__(self, name, mesh, mat, flat, attrs, uv, morphs):
        self.name, self.m, self.mat, self.flat, self.attrs, self.uv, self.morphs = name, mesh, mat, flat, attrs or {}, uv, morphs or {}


def add(self, name, m, mat, sub=0, smooth_=True, bone=None, morphs=None, attrs=None, bevel=0.0, uv=False, solid=0.0, edge=None):
    if bone is not None:
        m.bind(self.rig[bone])
    self.__dict__.setdefault('kept', []).append(Part(name, m, mat.name, not smooth_, attrs, uv, morphs))
    return SimpleNamespace(obj=Nothing())


figure.Figure.add = add


def simplify(meshes, errors, weight=0.35):
    """`meshes` 是 (網格, 另外要顧的欄位)；回傳每一塊每一級留下的三角形"""
    head, blob = [], []
    for m, extra in meshes:
        x = np.concatenate([m.n * weight, extra], 1).astype(np.float32)
        head.append(dict(verts=len(m.p), tris=len(m.f), width=x.shape[1], weights=[0.004] * x.shape[1], errors=errors))
        blob += [m.p.astype(np.float32).tobytes(), x.tobytes(), m.f.astype(np.uint32).tobytes()]
    with tempfile.TemporaryDirectory() as tmp:
        a, b = pathlib.Path(tmp, 'a'), pathlib.Path(tmp, 'b')
        a.write_bytes(json.dumps(head).encode() + b'\n' + b''.join(blob))
        subprocess.run(['node', str(HERE / 'simplify.mjs'), str(a), str(b)], check=True, cwd=ROOT)
        data = b.read_bytes()
    line = data.index(b'\n')
    at, out = line + 1, []
    for lods in json.loads(data[:line]):
        row = []
        for n in lods:
            row.append(np.frombuffer(data, np.uint32, n * 3, at).reshape(-1, 3).astype(int))
            at += n * 12
        out.append(row)
    return out


# ───────────────────────── 材質 ─────────────────────────

STONE, METAL, PLAIN, GLOW, ART, HAIR, SILK, EYE = range(8)


def linear(*c):
    return c


def ink(c):
    """0xrrggbb → 線性顏色"""
    v = [(c >> k & 255) / 255 for k in (16, 8, 0)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in v)


#: 算圖的材質 →（哪一種, 線性顏色, 兩個參數, 記號）。參數：石頭是（裂多少、紋路多大）、金屬和布是（粗糙、亮光漆）、
#: 發光的是（多亮／8、正面比較亮）、頭髮是（沿著長度、深淺）
LOOKS = {
    'gold': (METAL, (1.0, 0.70, 0.30), 0.22, 0.0),
    'silver': (METAL, (0.80, 0.86, 0.96), 0.22, 0.0),
    'shang porcelain': (STONE, (0.90, 0.80, 0.70), 0.40, 0.65),
    'shang plate': (STONE, (0.92, 0.84, 0.75), 0.34, 0.85),
    'shang inner': (PLAIN, ink(0xA32418), 0.42, 0.0),
    'shang collar': (PLAIN, ink(0xF4E8D6), 0.40, 0.0),
    'shang vermillion': (PLAIN, ink(0xB52C1C), 0.30, 0.6),
    'shang lacquer': (PLAIN, ink(0xA81E14), 0.20, 1.0),
    'shang shirt': (SILK, ink(0x9C2416), 0.46, 0.0),
    'shang sash': (ART, (1, 1, 1), 0.50, 0.0),
    'shang eye': (GLOW, (1.0, 0.25, 0.04), 0.02, 0.0),
    'shang ruby': (GLOW, (1.0, 0.075, 0.015), 0.16, 1.0),
    'shang hot': (GLOW, (1.0, 0.34, 0.08), 0.42, 0.0),
    'shang heart': (GLOW, (1.0, 0.27, 0.05), 0.88, 0.0),
    'shang bowl': (GLOW, (1.0, 0.13, 0.02), 0.16, 0.0),
    'shang hair': (HAIR, (1, 1, 1), 0.0, 0.5),
    'shang iris': (EYE, (1, 1, 1), 1.0, 0.0),
    'shen obsidian': (STONE, (0.012, 0.014, 0.034), 0.42, 0.65),
    'shen face': (STONE, (0.020, 0.024, 0.055), 0.30, 0.75),
    'shen plate': (STONE, (0.008, 0.010, 0.024), 0.40, 0.90),
    'shen suit': (PLAIN, ink(0x141A2E), 0.45, 0.0),
    'shen belt': (ART, (1, 1, 1), 0.50, 0.0),
    'shen eye': (GLOW, (0.1, 0.35, 1.0), 0.02, 0.0),
    'shen ice': (GLOW, (0.06, 0.34, 1.0), 0.20, 1.0),
    'shen lit': (GLOW, (0.16, 0.52, 1.0), 0.45, 0.0),
    'shen star gem': (GLOW, (0.20, 0.56, 1.0), 0.70, 0.0),
    'shen hair': (HAIR, (1, 1, 1), 0.0, 0.5),
    'shen iris': (EYE, (1, 1, 1), 1.0, 0.0),
}
#: 眉毛、睫毛是金屬片，照貼圖的透明度剪
LINES = {'shang': (1.0, 0.68, 0.28), 'shen': (0.74, 0.82, 0.96)}
for _who, _c in LINES.items():
    for _k in ('FaceEyeline', 'FaceEyelash', 'FaceBrow'):
        LOOKS[f'{_who} {_k}'] = (EYE, _c, 0.0, 0.0)
#: 光暈在遊戲裡用另外的光做
DROP = ('shang aura', 'shen aura')
FACE = ('Face', 'FaceMouth', 'EyeWhite', 'EyeIris', 'FaceEyeline', 'FaceEyelash', 'FaceBrow')
MORPHS = ('Blink', 'Angry', 'Sorrow', 'A')
IRIS = {'shang': (1.0, 0.36, 0.06), 'shen': (0.22, 0.62, 1.0)}


def srgb(c):
    c = np.clip(np.asarray(c, float), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


# ───────────────────────── 貼圖 ─────────────────────────


class Sheet:
    """一尊的花紋：衣服（透明度是金線，255 是布、128 是金）、眼睛和眉毛（透明度是要不要剪掉）"""

    def __init__(self, w, h):
        self.a = np.zeros((h, w, 4), np.uint8)
        self.rects = {}

    def put(self, name, rgba, x, y, w, h, rot=False):
        im = np.asarray(rgba).astype(np.uint8)
        if rot:
            im = im.transpose(1, 0, 2)
        im = np.stack([np.asarray(Image.fromarray(im[..., k]).resize((w, h), Image.LANCZOS)) for k in range(4)], -1)
        self.a[y : y + h, x : x + w] = im
        self.rects[name] = (x, y, w, h, rot)

    def cloth(self, name, paint, *at, **k):
        rgba, mask = paint.images()
        c = rgba.copy()
        c[..., 3] = 255 - 127 * (mask[..., 0] / 255)
        self.put(name, np.clip(c, 0, 255), *at, **k)

    def place(self, name, uv):
        """網格的 uv（0～1）→ 整張圖的 uv；邊上留一點，縮小時才不會吃到隔壁"""
        x, y, w, h, rot = self.rects[name]
        u, v = np.clip(uv[:, 0], 0, 1), np.clip(uv[:, 1], 0, 1)
        if rot:
            u, v = v, u
        H, W = self.a.shape[:2]
        return np.stack([(x + 1 + u * (w - 2)) / W, (y + 1 + v * (h - 2)) / H], 1)

    def box(self, name):
        x, y, w, h, _ = self.rects[name]
        H, W = self.a.shape[:2]
        return [round(v, 5) for v in ((x + 1) / W, (y + 1) / H, (w - 2) / W, (h - 2) / H)]


def eyes(sheet, f, x, y):
    b = f.base
    for key, dx, dy, w, h in (('EyeIris', 0, 0, 256, 128), ('FaceEyeline', 256, 0, 256, 64), ('FaceEyelash', 256, 64, 256, 64), ('FaceBrow', 512, 0, 256, 64)):
        im = np.asarray(b.skins[key].convert('RGBA').resize((w * 2, h * 2), Image.LANCZOS)).astype(float)
        if key == 'EyeIris':
            iris = np.array(IRIS[f.name])
            l = (im[..., :3] / 255) ** 2.2 @ [0.2126, 0.7152, 0.0722]
            stops = np.array([iris * 0.05, iris * 0.6, np.minimum(1, iris + 0.35)])
            im[..., :3] = srgb(np.stack([np.interp(l, (0.02, 0.25, 0.75), stops[:, k]) for k in range(3)], -1)) * 255
        else:
            im[..., :3] = 255
        sheet.put(key, im, x + dx, y + dy, w, h)


def sheet_of(f):
    if f.name == 'shang':
        s = Sheet(1024, 1024)
        s.cloth('silk', shang.silk(), 0, 0, 704, 704)
        s.cloth('ribbon', shang.ribbon_art(), 768, 0, 160, 1024)
        s.cloth('sash', shang.sash_art(), 928, 0, 96, 1024, rot=True)
        eyes(s, f, 0, 768)
    else:
        s = Sheet(1024, 256)
        s.cloth('belt', shen.belt_art(), 0, 0, 1024, 96)
        eyes(s, f, 0, 112)
    return s


# ───────────────────────── 網格 ─────────────────────────


def dress(f, sheet):
    """每一塊：材質寫成頂點上的數字，貼圖的位置換成整張圖的"""
    out = []
    for p in f.kept:
        if p.mat in DROP:
            continue
        m, n = p.m, len(p.m.p)
        if p.flat:
            # 平面的（晶體）：每個面自己一個法線
            tri = m.p[m.f]
            fn = unit(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]))
            m = Mesh(tri.reshape(-1, 3), np.arange(len(tri) * 3).reshape(-1, 3), w=m.w[m.f.ravel()], n=np.repeat(fn, 3, 0))
            n = len(m.p)
        elif m.n is None:
            m.normals()
        kind, tint, a, b = LOOKS[p.mat]
        look = np.tile([kind, a * 255, b * 255, 0.0], (n, 1))
        if kind == HAIR:
            look[:, 1], look[:, 2] = p.attrs['along'] * 255, p.attrs['tone'] * 255
        for i in range(3):
            if p.name in (f'star frame{i}', f'star gem{i}'):
                look[:, 3] = i + 1
        if p.name in ('heart bowl', 'heart star'):
            look[:, 3] = 4
        key = {'shang sash': 'sash', 'shen belt': 'belt'}.get(p.mat) or next((k for k in FACE[3:] if p.name == k), None)
        uv = sheet.place(key, m.uv) if key else np.zeros((n, 2))
        out.append(SimpleNamespace(name=p.name, m=m, uv=uv, tint=np.tile(srgb(tint), (n, 1)), look=look, morphs=p.morphs, face=p.name in FACE))
    return out


def merge(parts, tris):
    """好幾塊合成一塊：只留下用得到的頂點。`tris` 是每一塊每一級的三角形"""
    at, lods = 0, [[] for _ in tris[0]]
    cols = {k: [] for k in ('p', 'n', 'uv', 'w', 'tint', 'look', 'shade')}
    morphs = {k: [] for k in MORPHS}
    for q, rows in zip(parts, tris):
        used, first = np.unique(np.concatenate([r.ravel() for r in rows]), return_index=True)
        to = np.full(len(q.m.p), -1)
        to[used] = np.arange(len(used)) + at
        for lod, r in zip(lods, rows):
            lod.append(to[r])
        at += len(used)
        for k, v in dict(p=q.m.p, n=q.m.n, uv=q.uv, w=q.m.w, tint=q.tint, look=q.look, shade=q.m.look[:, 0]).items():
            cols[k].append(v[used])
        for k in MORPHS:
            morphs[k].append(q.morphs[k][used] if k in q.morphs else np.zeros((len(used), 3)))
    c = {k: np.concatenate(v) for k, v in cols.items()}
    lods = [np.concatenate(r) for r in lods]
    # 照最細的那一級排：檔案小、顯示卡也快
    f, keep = order(lods[0], at)
    rank = np.empty(at, int)
    rank[keep] = np.arange(len(keep))
    assert len(keep) == at < 65536, (len(keep), at)
    return {k: v[keep] for k, v in c.items()}, [f] + [rank[r] for r in lods[1:]], {k: np.concatenate(v)[keep] for k, v in morphs.items()}


def write(name, c, lods, morphs=None):
    """一塊網格 →（檔頭, 資料）"""
    p = c['p']
    lo, hi = p.min(0), p.max(0)
    j, q = weights4(c['w'])
    assert j.max() < 256
    info = dict(name=name, verts=len(p), tris=[len(f) for f in lods], lo=[round(float(x), 5) for x in lo], hi=[round(float(x), 5) for x in hi], morphs=[])
    tint = np.concatenate([c['tint'], c['shade'][:, None]], 1)
    look = np.clip(np.round(c['look']), 0, 255).astype(np.int64)
    blob = [pack(quant(p, lo, hi, 16), 16), pack(quant(unit(c['n']), -1, 1, 8), 8), pack(quant(c['uv'], 0, 1, 16), 16), pack(j, 8), pack(q, 8), pack(quant(tint, 0, 1, 8), 8), pack(look, 8)]
    blob += [pack(f, 16) for f in lods]
    for k, d in (morphs or {}).items():
        top = max(float(np.abs(d).max()), 1e-6)
        info['morphs'].append([k, round(top, 6)])
        blob.append(pack(quant(d, -top, top, 8), 8))
    return info, b''.join(blob)


# ───────────────────────── 會飄的東西 ─────────────────────────


def r3(a, n=3):
    return np.round(np.asarray(a, float), n).tolist()


def living(f, sheet):
    """頭髮、衣袖、披風、鎖鏈、星河：線的根和原本的方向，還有怎麼從線長出網格"""
    out = dict(strings=[], locks=[], veils=[], sleeves=[], chains=[])
    ids = {}

    def line(s):
        if id(s) not in ids:
            ids[id(s)] = len(out['strings'])
            role = next((k for k in ('hair', 'scarf', 'cape') if f.__dict__.get(k) is s), '')
            out['strings'].append(dict(role=role, bone=s.bone, n=s.n, roots=r3(s.roots, 4), rest=r3(s.rest.reshape(s.g, -1)), step=r3(s.len, 5), stiff=s.stiff, fall=s.fall, wind=s.wind, lag=s.lag, phase=r3(s.phase, 2)))
        return ids[id(s)]

    for x in f.live:
        kind = type(x).__name__
        if kind == 'Locks':
            rows = np.column_stack([x.a, x.b, r3(x.k), r3(x.off, 4), r3(x.long), r3(x.rad, 5), r3(x.tw, 2), r3(x.ph, 2), r3(np.random.default_rng(len(x.a)).random(len(x.a)), 2)])
            out['locks'].append(dict(strings=line(x.s), tassel=len(x.a) < 40, flat=x.flat, taper=x.taper, wave=x.wave, rows=rows.tolist()))
        elif kind == 'Veil':
            v = np.linspace(0, 1, 33)
            out['veils'].append(dict(strings=line(x.s), wide=None if x.wide is None else r3(x.wide(v), 4), normal=x.normal, ruffle=x.ruffle, box=sheet.box('ribbon') if x.wide is not None else None))
        elif kind == 'Sleeve':
            out['sleeves'].append(dict(strings=line(x.s), bone=f'fore{x.side}', a=r3(x.axis[0], 4), b=r3(x.axis[1], 4), r=r3(x.r, 4), box=sheet.box('silk')))
        elif kind == 'Chain':
            out['chains'].append(dict(strings=line(x.s), count=x.n))
        elif kind == 'River':
            out['river'] = dict(r=x.r)
    return out


def link(r=0.010, wire=0.0034, stretch=1.7):
    """鎖鏈的一環"""
    a = np.linspace(0, TAU, 11)[:-1]
    q = np.stack([np.sin(a) * r * 0.72, np.sign(np.cos(a)) * r * (stretch - 1) * (np.abs(np.cos(a)) > 0.3) * 0.75 + np.cos(a) * r, a * 0], 1)
    return tube(q, wire, 4, closed=True, up=(0, 0, 1)).normals()


def build(f, errors):
    sheet = sheet_of(f)
    parts = dress(f, sheet)
    # 用不到的骨頭（腿、底模的頭髮）拿掉
    tidy(f.rig, [q.m for q in parts], keep=[x for x in f.rig.names if x.startswith(('hand', 'fore', 'upper', 'halo', 'star'))])
    rig = f.rig
    body, face = [q for q in parts if not q.face], [q for q in parts if q.face]
    tris = simplify([(q.m, np.zeros((len(q.m.p), 0))) for q in body], errors)
    kept = [Mesh(q.m.p, t[0]) for q, t in zip(body, tris)] + [Mesh(q.m.p, q.m.f) for q in face]
    small = []
    for q, t in zip(body, tris):
        used, inv = np.unique(t[0], return_inverse=True)
        m = Mesh(q.m.p[used], inv.reshape(-1, 3), n=q.m.n[used])
        small.append((q, used, m))
    targets = [m for _, _, m in small if len(m.p)] + [q.m for q in face]
    occlusion(targets, [m for m in kept if len(m.f)], rays=48, far=0.16, strength=1.15, floor=0.18)
    for q, used, m in small:
        q.m.look[used, 0] = m.look[:, 0]
    blob, infos = b'', []
    for name, group, rows in (('body', body, tris), ('face', face, [[q.m.f] * len(errors) for q in face])):
        c, lods, morphs = merge(group, rows)
        info, data = write(name, c, lods, morphs if name == 'face' else None)
        infos.append(info)
        blob += data
    if f.name == 'shen':
        m = link()
        c = dict(p=m.p, n=m.n, uv=np.zeros((len(m.p), 2)), w=np.eye(1, 256, 0).repeat(len(m.p), 0), tint=np.tile(srgb(LOOKS['silver'][1]), (len(m.p), 1)), look=np.tile([METAL, 56, 0, 0], (len(m.p), 1)), shade=np.ones(len(m.p)))
        info, data = write('link', c, [m.f])
        infos.append(info)
        blob += data
    head = dict(
        bones=[[n, p, *r3(h, 5)] for n, p, h in zip(rig.names, rig.parents, rig.heads)],
        parts=infos,
        hands={s: dict(palm=r3(f.palm[s], 4), point=r3(f.point[s], 4), curl=[r3(f.curl[g + s], 4) for g in figure.FINGERS]) for s in 'LR'},
        skirt=[[n, round(a, 4), j] for n, a, j in f.skirt],
        **living(f, sheet),
    )
    if f.name == 'shang':
        head['heart'] = r3(f.heart, 4)
        head['shards'] = [[n, *r3(at, 4), *r3(d, 4)] for n, at, d, _ in f.shards]
    else:
        head['sword'] = r3(f.sword, 4)
    h = json.dumps(head, separators=(',', ':'), ensure_ascii=False).encode()
    h += b' ' * (-len(h) % 4)
    return struct.pack('<4sI', b'TWIN', len(h)) + h + blob, sheet, head


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('who', nargs='*')
    args.add_argument('--error', type=float, default=0.0011)
    args.add_argument('--out', default=str(OUT))
    a = args.parse_args()
    out = pathlib.Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for name, make in (('shang', shang.make), ('shen', shen.make)):
        if a.who and name not in a.who:
            continue
        data, sheet, head = build(make(), [a.error, a.error * 3])
        (out / f'{name}.bin').write_bytes(data)
        # 透明度是 0 的地方也要留著底下的顏色
        Image.fromarray(sheet.a, 'RGBA').save(out / f'{name}.webp', quality=86, method=6, alpha_quality=92, exact=True)
        for q in head['parts']:
            print(name, q['name'], q['verts'], '個頂點', q['tris'], '個三角形')
        size = (out / f'{name}.webp').stat().st_size
        print(name, len(head['bones']), '根骨頭', len(data) // 1024, 'KB（壓縮後', len(zlib.compress(data, 9)) // 1024, 'KB）貼圖', size // 1024, 'KB')
