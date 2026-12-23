"""把一招算成一格一格的圖。

film.py <招式> [--step 10] [--size 640x360] [--spp 16] [--part 0/2] [--out 資料夾] [--at 1.2,2.4]
"""
import argparse
import pathlib
import sys
import time
from concurrent.futures import ThreadPoolExecutor

sys.dont_write_bytecode = True
sys.path.append(str(pathlib.Path(__file__).resolve().parent.parent / 'raid-heroes'))
T0 = time.time()
p = argparse.ArgumentParser()
p.add_argument('name')
p.add_argument('--step', type=int, default=1)
p.add_argument('--size', default='1280x720')
p.add_argument('--spp', type=int, default=32)
p.add_argument('--part', default='0/1')
p.add_argument('--out', default='film')
p.add_argument('--at', default='')
p.add_argument('--grass', type=int, default=4)
a = p.parse_args()

import moves  # noqa: E402
from duo import Duo  # noqa: E402
from heroes import NAMES, Hero  # noqa: E402
from stage import shoot  # noqa: E402

fn, mood = moves.MOVES[a.name]
size = tuple(int(x) for x in a.size.split('x'))
d = Duo(mood, a.spp, size, a.grass)
party = moves.Party({n: Hero(n) for n in NAMES})
total, frame = fn(d, party)
count = int(round(total * moves.FPS))
i, n = (int(x) for x in a.part.split('/'))
want = [round(float(x) * moves.FPS) for x in a.at.split(',')] if a.at else list(range(0, count, a.step))
lo, hi = len(want) * i // n, len(want) * (i + 1) // n
want = want[lo:hi]
folder = pathlib.Path(a.out) / a.name
folder.mkdir(parents=True, exist_ok=True)
print(a.name, count, 'frames; doing', len(want), 'ready', round(time.time() - T0, 1), flush=True)
jobs, pool = [], ThreadPoolExecutor(1)
for k in range(max(want) + 1):
    party.begin()
    frame(k / moves.FPS)
    party.end()
    if k in want:
        jobs.append(shoot(folder / f'{k:04d}.jpg', quality=94, pool=pool))
        if len(want) > 40 and k % 30 == 0:
            print(k, round(time.time() - T0, 1), flush=True)
for j in jobs:
    j.result()
print('done', round(time.time() - T0, 1), flush=True)
