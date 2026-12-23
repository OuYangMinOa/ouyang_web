"""星穹討伐的四個角色：CC0 的底模換髮色和瞳色、穿上另外做的衣服、帽子和配件，寫成 src/games/raid/heroes/*。

只在要改角色時手動跑（在 frontend/）：

    pip install bpy numpy pillow pycairo        Blender 的 Python 版，要跟 Python 的版本對得上
    python scripts/raid-heroes/build.py          全部重做
    python scripts/raid-heroes/build.py pyro     只做一個

底模（四個，約 65 MB）第一次用到才下載，放在 node_modules/.cache/raid-heroes/。
每個角色兩種檔案：`.bin` 是骨架和網格，`.webp` 是貼圖（`-m` 是金屬、發光、陰影；`-s` 是手機用的，長寬各一半）。
"""
import importlib
import os
import pathlib
import sys

from PIL import Image

sys.dont_write_bytecode = True
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from base import ROOT  # noqa: E402
from kit import export, tidy  # noqa: E402

OUT = pathlib.Path(os.environ.get('RAID_HEROES_OUT', ROOT / 'src/games/raid/heroes'))
HEROES = ('pyro', 'cryo', 'storm', 'lumen')


def half(im):
    """長寬各縮成一半；四個通道分開算，透明的地方底下的顏色才不會被丟掉"""
    return Image.merge(im.mode, [c.reduce(2) for c in im.split()])


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for name in sys.argv[1:] or HEROES:
        hero = importlib.import_module(name).make()
        tidy(hero['rig'], [m for _, m in hero['parts']])
        size, small = export(OUT / f'{name}.bin', hero['rig'], hero['parts'], hero['morphs'], hero['extra'])
        base = hero['atlas'].fill().base
        base.save(OUT / f'{name}.webp', quality=88, method=6, alpha_quality=90)
        half(base).save(OUT / f'{name}-s.webp', quality=86, method=6, alpha_quality=90)
        hero['atlas'].mask.resize((1024, 1024)).save(OUT / f'{name}-m.webp', quality=82, method=6)
        kb = [round((OUT / f'{name}{x}').stat().st_size / 1024) for x in ('.webp', '-m.webp', '-s.webp')]
        print(f'{name:6} {sum(len(m.f) for _, m in hero["parts"]):6} 個三角形 {len(hero["rig"].names):3} 根骨頭  網格 {size // 1024} KB（壓縮後 {small // 1024} KB）  貼圖 {kb[0]} + {kb[1]} KB（手機的 {kb[2]} KB；用了 {hero["atlas"].full.mean():.0%}）')
