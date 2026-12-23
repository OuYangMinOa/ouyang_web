"""繞著一尊轉一圈（首尾接得起來），或拍幾張定點的近照。

turntable.py <shang|shen> [--out 資料夾] [--size 720x960] [--spp 32] [--seconds 6] [--at 0,40]
turntable.py <shang|shen> --still heart,face,... [--size 1080x1080] [--spp 96]
turntable.py <meet|shang|shen> --poster [--size 1920x1080] [--spp 160]
"""
import argparse
import math
import pathlib
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np

sys.dont_write_bytecode = True
sys.path.append(str(pathlib.Path(__file__).resolve().parent.parent / 'raid-heroes'))
p = argparse.ArgumentParser()
p.add_argument('who')
p.add_argument('--out', default='film')
p.add_argument('--size', default='720x960')
p.add_argument('--spp', type=int, default=32)
p.add_argument('--seconds', type=float, default=6.0)
p.add_argument('--at', default='')
p.add_argument('--still', default='')
p.add_argument('--poster', action='store_true')
a = p.parse_args()

import moves  # noqa: E402
from duo import Duo  # noqa: E402
from poses import in_sky, meeting, pose, shang_down, shen_down  # noqa: E402
from stage import camera, look, shoot  # noqa: E402

FPS = 30
#: 首尾接在一起的那幾格（多算一段開頭之前的，淡過去）
JOIN = 12
size = tuple(int(x) for x in a.size.split('x'))
out = pathlib.Path(a.out)
fire = a.who == 'shang'


def one(d, t, p, settle=0):
    d.at(t, *((p, None) if fire else (None, p)), dt=1 / FPS, settle=settle)


if a.poster:
    from heroes import NAMES, Hero

    d = Duo({'meet': 'both', 'shang': 'fire', 'shen': 'ice'}[a.who], a.spp, size)
    party = moves.Party({n: Hero(n) for n in NAMES})
    party.begin()
    if a.who == 'meet':
        moves.line_up(party, 2.0, 25)
        d.at(2.0, *meeting(), settle=60)
        camera((0.4, 1.35, 33.5), (0, 11.6, 0), 56)
    elif fire:
        moves.line_up(party, 2.0, 25)
        d.at(2.0, in_sky(-0.5, 13.5), shen_down(), settle=60)
        camera((3.5, 1.5, 34), (0, 10.0, 0), 52)
    else:
        moves.line_up(party, 2.0, 26)
        d.at(2.0, shang_down(), in_sky(0.5, 13.5), settle=60)
        camera((-6, 4.6, 34), (0, 9.0, 2), 50)
    party.end()
    out.mkdir(parents=True, exist_ok=True)
    print(a.who, round(shoot(out / f'poster-{a.who}.png'), 1), flush=True)
elif a.still:
    d = Duo('fire' if fire else 'ice', a.spp, size, 3)
    for name in a.still.split(','):
        base = in_sky(0, 12.5)
        if name == 'heart':
            base = pose(base, open=1.0, flare=0.12, pitch=-0.05, chest=(0, -0.16, 0), sorrow=0.5)
        elif name == 'stars':
            base = pose(base, spin=0.0, eye=(0, 14, 30), angry=0.6)
        one(d, 2.0, base, 50)
        f = d.a if fire else d.b
        h, c, w = f.spot('head'), f.spot('chest'), f.spot('hips')
        eye, to, fov = {
            'heart': (c + [-2.6, -0.6, 9.4], c + [0, 0.5, 0], 40),
            'face': (h + [2.6, -0.4, 9.0], h + [0, 1.1, 0], 42),
            'chest': (c + [2.4, -0.2, 11.0], c + [0, 0.0, 0], 42),
            'stars': (h + [3.4, 0.6, 14.5], h + [0, 2.0, 0], 46),
        }[name]
        camera(eye, to, fov)
        out.mkdir(parents=True, exist_ok=True)
        print(name, round(shoot(out / f'{a.who}-{name}.png'), 1), flush=True)
else:
    d = Duo('fire' if fire else 'ice', a.spp, size, 4)
    n = int(round(a.seconds * FPS))
    want = {int(x) for x in a.at.split(',')} if a.at else set(range(-JOIN, n))
    folder = out / f'turn-{a.who}'
    folder.mkdir(parents=True, exist_ok=True)
    jobs, pool = [], ThreadPoolExecutor(1)
    for k in range(-JOIN - 45, n):
        t = k / FPS
        w = 2 * math.pi * t / a.seconds
        s = math.sin(w)
        one(d, t + 10, pose(in_sky(0, 12.5 + 0.18 * s), turn=math.pi * (0.9 if fire else 1.9) + 0.2 * math.cos(w), spin=0.0))
        if k in want:
            camera((32 * math.sin(w), 11.0 + 1.6 * (1 - math.cos(w)), 32 * math.cos(w)), (0, 12.6, 0), 40)
            jobs.append(shoot(folder / f'{k + JOIN:04d}.jpg', quality=94, pool=pool))
    for j in jobs:
        j.result()
    print('done', len(jobs), flush=True)
