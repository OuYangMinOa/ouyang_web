"""把每一洞的碰撞、機關、區域寫成物理用的地圖檔（格式見 `backend/golf/src/course.rs`）。

Blender 是 Z 朝上，遊戲是 Y 朝上：(x, y, z) → (x, z, -y)。
"""
import struct

import numpy as np

MOVER = dict(spin=0, swing=1, slide=2, track=3, gate=4, wheel=5, toss=6)
ZONE = dict(push=0, carry=1, kill=2, belt=3, field=4, well=5, launch=6, wade=7)
SHAPE = dict(box=0, cylinder=1, ball=2)
CURVE = dict(smooth=0, fall=1, even=2)          # 跟著開關動的時候怎麼動
WHEN = dict(only=0, also=1, unless=2)            # 區域：碰到開關才開、時間到或碰到都開、兩個都沒有才開


def yup(p):
    p = np.asarray(p, float)
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def v3(p):
    return struct.pack('<3f', *yup(p))


def size3(p):
    """半寬（右、前、上）；一個數字是三個方向都一樣（球）"""
    p = np.broadcast_to(np.asarray(p, float), 3)
    return struct.pack('<3f', p[0], p[2], p[1])


def path(p):
    p = yup(np.asarray(p, float).reshape(-1, 3))
    return struct.pack('<H', len(p)) + p.astype('<f4').tobytes()


def mesh(p, f, m):
    p = yup(p)
    return (struct.pack('<I', len(p)) + p.astype('<f4').tobytes() + struct.pack('<I', len(f)) + np.asarray(f).astype('<u4').tobytes()
            + np.asarray(m, np.uint8).tobytes())


def bits(luck):
    """哪幾種手氣（0～3）才算；空的是都算"""
    return sum(1 << k for k in luck)


def mover(m, cues=None):
    b = (struct.pack('<B', MOVER[m['kind']]) + v3(m.get('axis', (0, 0, 1))) + v3(m['origin']) + v3(m.get('from', (0, 0, 0))) + v3(m.get('to', (0, 0, 0)))
         + struct.pack('<4f', m.get('period', 0), m.get('phase', 0), m.get('amount', 0), m.get('hold', 0)) + path(m.get('track', np.zeros((0, 3)))) + mesh(*m['solid']))
    if cues is None:
        return b
    if 'cue' not in m:
        return b + b'\0'
    return b + struct.pack('<B4fBB', cues[m['cue']], m.get('delay', 0), m['rise'], m['stay'], m['back'], CURVE[m.get('curve', 'smooth')], bits(m.get('luck', ())))


def area(z):
    return struct.pack('<B', SHAPE[z.get('shape', 'box')]) + v3(z['at']) + size3(z['half']) + struct.pack('<f', z.get('yaw', 0))


def zone(z, cues=None):
    b = (struct.pack('<B', ZONE[z['kind']]) + area(z) + v3(z.get('push', (0, 0, 0))) + struct.pack('<4f', z.get('limit', 0), z.get('period', 0), z.get('duty', 1), z.get('phase', 0))
         + struct.pack('<2f', z.get('speed', 0), z.get('wait', 0)) + v3(z.get('exit', (0, 0, 0))) + path(z.get('path', np.zeros((0, 3)))))
    if cues is None:
        return b
    if 'cue' not in z:
        return b + b'\0'
    return b + struct.pack('<BB2fB', cues[z['cue']], WHEN[z.get('when', 'only')], z.get('since', 0), z['until'], bits(z.get('luck', ())))


def cue(c, names):
    keep, hush = c.get('keep'), c.get('hush')
    return area(c) + struct.pack('<3fB', c.get('least', 0.3), c.get('most', 99), c.get('again', 0), keep is not None) + (area(keep) + struct.pack('<B', bits(keep.get('luck', ()))) if keep else b'') + (struct.pack('<Bf', names[hush[0]], hush[1]) if hush else b'\0')


def crop(c):
    return v3(c['corner']) + struct.pack('<f2H2f', c['yaw'], c['cols'], c['rows'], c['cell'], c['cost'])


def reacts(h):
    return bool(h.get('cues') or h.get('crop'))


def hole(h, late=False):
    """`h`：name par tee yaw cup cup_r guide lo hi solid movers zones，會有反應的再加 cues crop。`late`：寫成 GLF2"""
    names = {c['name']: i + 1 for i, c in enumerate(h.get('cues') or [])} if late else None
    name = h['name'].encode()
    lo, hi = yup(h['lo']), yup(h['hi'])
    lo, hi = np.minimum(lo, hi), np.maximum(lo, hi)
    body = (struct.pack('<B', len(name)) + name + struct.pack('<B', h['par']) + v3(h['tee']) + struct.pack('<f', h['yaw']) + v3(h['cup']) + struct.pack('<f', h['cup_r'])
            + path(h['guide']) + struct.pack('<3f', *lo) + struct.pack('<3f', *hi) + mesh(*h['solid']) + struct.pack('<B', len(h['movers']))
            + b''.join(mover(m, names) for m in h['movers']) + struct.pack('<B', len(h['zones'])) + b''.join(zone(z, names) for z in h['zones']))
    if late:
        body += struct.pack('<B', len(names)) + b''.join(cue(c, names) for c in h.get('cues') or [])
        body += b'\1' + crop(h['crop']) if h.get('crop') else b'\0'
    return struct.pack('<I', len(body)) + body


def course(holes):
    late = any(map(reacts, holes))
    return (b'GLF2' if late else b'GLF1') + struct.pack('<B', len(holes)) + b''.join(hole(h, late) for h in holes)
