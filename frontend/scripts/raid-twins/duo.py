"""兩尊星君一起放進祭壇"""
import bpy

import shang
import shen
from poses import apply
from stage import arena, clock, start


class Duo:
    def __init__(self, mood='both', samples=48, size=(1280, 720), every=1):
        start(samples, size)
        arena(mood, every)
        self.a, self.b = shang.make(), shen.make()

    def at(self, t, a=None, b=None, dt=1 / 24, settle=0):
        """擺好這一刻的姿勢；`settle` 是先讓頭髮、布料跑幾格（單張圖用）"""
        clock(t)
        for f, p, fn in ((self.a, a, shang.settle), (self.b, b, shen.settle)):
            f.show(p is not None)
            if p is None:
                continue
            if settle:
                # 單張圖：會飄的東西從頭來過，跑到停下來為止
                for x in f.live:
                    if hasattr(x, 'avoid'):
                        x.p = None
            for i in range(settle, -1, -1):
                apply(f, p, t - i * dt, fn)
                f.step(dt, t - i * dt)
            f.pose()
            if abs(p['glow'] - f.__dict__.get('lit', 1.0)) > 0.01:
                f.glow(p['glow'])
                f.lit = p['glow']
        bpy.context.view_layer.update()
