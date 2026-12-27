"""把每一洞的碰撞、機關、區域寫成物理用的地圖檔（格式見 `backend/golf/src/course.rs`）。

Blender 是 Z 朝上，遊戲是 Y 朝上：(x, y, z) → (x, z, -y)。
"""
import struct

import numpy as np

MOVER = dict(spin=0, swing=1, slide=2, track=3, gate=4, wheel=5)
ZONE = dict(push=0, carry=1, kill=2, belt=3, field=4, well=5)
SHAPE = dict(box=0, cylinder=1, ball=2)


def yup(p):
    p = np.asarray(p, float)
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def v3(p):
    return struct.pack('<3f', *yup(p))


def size3(p):
    """長寬高：只換順序、不變號"""
    return struct.pack('<3f', p[0], p[2], p[1])


def path(p):
    p = yup(np.asarray(p, float).reshape(-1, 3))
    return struct.pack('<H', len(p)) + p.astype('<f4').tobytes()


def mesh(p, f, m):
    p = yup(p)
    return (struct.pack('<I', len(p)) + p.astype('<f4').tobytes() + struct.pack('<I', len(f)) + np.asarray(f).astype('<u4').tobytes()
            + np.asarray(m, np.uint8).tobytes())


def mover(m):
    return (struct.pack('<B', MOVER[m['kind']]) + v3(m.get('axis', (0, 0, 1))) + v3(m['origin']) + v3(m.get('from', (0, 0, 0))) + v3(m.get('to', (0, 0, 0)))
            + struct.pack('<4f', m['period'], m.get('phase', 0), m.get('amount', 0), m.get('hold', 0)) + path(m.get('track', np.zeros((0, 3)))) + mesh(*m['solid']))


def zone(z):
    return (struct.pack('<BB', ZONE[z['kind']], SHAPE[z.get('shape', 'box')]) + v3(z['at']) + size3(z['half']) + struct.pack('<f', z.get('yaw', 0))
            + v3(z.get('push', (0, 0, 0))) + struct.pack('<4f', z.get('limit', 0), z.get('period', 0), z.get('duty', 1), z.get('phase', 0))
            + struct.pack('<2f', z.get('speed', 0), z.get('wait', 0)) + v3(z.get('exit', (0, 0, 0))) + path(z.get('path', np.zeros((0, 3)))))


def hole(h):
    """`h`：name par tee yaw cup cup_r guide lo hi solid movers zones"""
    name = h['name'].encode()
    lo, hi = yup(h['lo']), yup(h['hi'])
    lo, hi = np.minimum(lo, hi), np.maximum(lo, hi)
    body = (struct.pack('<B', len(name)) + name + struct.pack('<B', h['par']) + v3(h['tee']) + struct.pack('<f', h['yaw']) + v3(h['cup']) + struct.pack('<f', h['cup_r'])
            + path(h['guide']) + struct.pack('<3f', *lo) + struct.pack('<3f', *hi) + mesh(*h['solid']) + struct.pack('<B', len(h['movers']))
            + b''.join(map(mover, h['movers'])) + struct.pack('<B', len(h['zones'])) + b''.join(map(zone, h['zones'])))
    return struct.pack('<I', len(body)) + body


def course(holes):
    return b'GLF1' + struct.pack('<B', len(holes)) + b''.join(map(hole, holes))
