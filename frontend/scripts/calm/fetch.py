"""下載三個寫實場景用到的模型和照片，放進 `kit.CACHE`。全部是 CC0（Poly Haven、ambientCG、rawpixel）或公有領域（維基共享資源）。

    python scripts/calm/fetch.py            全部
    python scripts/calm/fetch.py tv bacon   只抓這幾個場景的

已經有而且內容一樣的不會再抓。不需要 Blender，一般的 Python 就能跑。
"""
import concurrent.futures as cf
import hashlib
import io
import json
import os
import pathlib
import sys
import urllib.request
import zipfile

CACHE = pathlib.Path(os.environ.get('CALM_CACHE', pathlib.Path(__file__).resolve().parents[2] / 'node_modules/.cache/calm'))
AGENT = {'User-Agent': 'asset-fetch/1.0'}

# Poly Haven 的模型（.blend 和 2K 貼圖）
MODELS = {
    'fireplace': ['mantel_clock_01', 'antique_ceramic_vase_01', 'book_encyclopedia_set_01', 'fancy_picture_frame_01'],
    'tv': ['Television_01', 'vintage_wooden_drawer_01', 'plastic_thermos', 'potted_plant_04', 'rubber_duck_toy', 'tea_set_01', 'standing_picture_frame_02', 'ArmChair_01'],
    'bacon': ['wooden_cutting_board'],
}
# Poly Haven 的材質照片：名字 → 解析度
TEXTURES = {
    'fireplace': {'rustic_stone_wall': '4k', 'rock_surface': '2k', 'rough_wood': '2k', 'wood_plank_wall': '4k', 'slate_floor_03': '2k', 'old_wooden_floor_02': '2k', 'herringbone_brick': '2k', 'medieval_red_brick': '2k', 'bark_brown_02': '2k'},
    'tv': {'wood_table_001': '4k', 'painted_plaster_wall': '4k', 'rough_linen': '2k', 'old_wooden_floor_02': '2k'},
    'bacon': {'oak_veneer_01': '4k', 'fine_grained_wood': '2k'},
}
MAPS = {'Diffuse': 'color', 'nor_gl': 'normal', 'Displacement': 'height', 'Rough': 'rough'}
# ambientCG 的木頭斷面，只要顏色
ENDS = {'fireplace': {'TreeEnd002': 'end002', 'TreeEnd004': 'end004'}}
# 生培根的照片（`strips.py` 用）：網址、md5
PHOTOS = {
    'bacon': {
        # CC0，https://www.rawpixel.com/image/5907308
        'bacon.jpg': ('https://images.rawpixel.com/editor_1024/cHJpdmF0ZS9zdGF0aWMvaW1hZ2Uvd2Vic2l0ZS8yMDIyLTA0L2xyL3B4NjM1MzgzLWltYWdlLWt3dnY5d3l1LmpwZw.jpg', '431188161fc71d4299bb26d49c415a7a'),
        # 公有領域（George Shuklin），https://commons.wikimedia.org/wiki/File:Грудинка.jpg
        'belly.jpg': ('https://upload.wikimedia.org/wikipedia/commons/5/52/%D0%93%D1%80%D1%83%D0%B4%D0%B8%D0%BD%D0%BA%D0%B0.jpg', '06323b6383f61af55f97fe0e23cad828'),
    },
}


def get(url):
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=90) as r:
                return r.read()
        except OSError:
            if i == 2:
                raise


def save(path, entry):
    """抓一個檔案，對過 md5 才存"""
    if path.exists() and hashlib.md5(path.read_bytes()).hexdigest() == entry['md5']:
        return 0
    data = get(entry['url'])
    if hashlib.md5(data).hexdigest() != entry['md5']:
        raise RuntimeError(f'{path.name} 的內容跟網站寫的不一樣')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return len(data)


def files(name):
    return json.loads(get(f'https://api.polyhaven.com/files/{name}'))


def model(name):
    e = files(name)['blend']
    e = (e.get('2k') or e[sorted(e)[0]])['blend']
    root = CACHE / 'models' / name
    return sum(save(root / k, v) for k, v in [(f'{name}.blend', e), *e.get('include', {}).items()])


def texture(name, size):
    f, total = files(name), 0
    for k, kind in MAPS.items():
        e = f.get(k, {}).get(size, {})
        e = (e.get('png') if kind == 'height' else None) or e.get('jpg')
        if e:
            total += save(CACHE / 'tex' / f'{name}-{kind}.{e["url"].rsplit(".", 1)[1]}', e)
    return total


def photo(name, url, md5):
    return save(CACHE / 'photos' / name, {'url': url, 'md5': md5})


def end(asset, name):
    path = CACHE / 'tex' / f'{name}-color.jpg'
    if path.exists():
        return 0
    with zipfile.ZipFile(io.BytesIO(get(f'https://ambientcg.com/get?file={asset}_2K-JPG.zip'))) as z:
        data = z.read(next(n for n in z.namelist() if n.endswith('_Color.jpg')))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return len(data)


if __name__ == '__main__':
    scenes = sys.argv[1:] or list(MODELS)
    jobs = {}
    for s in scenes:
        jobs |= {f'model {n}': (model, n) for n in MODELS.get(s, [])}
        jobs |= {f'texture {n}': (texture, n, r) for n, r in TEXTURES.get(s, {}).items()}
        jobs |= {f'end {n}': (end, a, n) for a, n in ENDS.get(s, {}).items()}
        jobs |= {f'photo {n}': (photo, n, *e) for n, e in PHOTOS.get(s, {}).items()}
    with cf.ThreadPoolExecutor(6) as pool:
        running = {pool.submit(f, *a): k for k, (f, *a) in jobs.items()}
        for job in cf.as_completed(running):
            print(f'{running[job]}: {job.result() / 1e6:.1f} MB', flush=True)
