"""下載做貼圖用的 CC0 照片材質（Poly Haven），放在 node_modules/.cache/golf/raw/。

Poly Haven 的東西全是 CC0，API 給程式用、任何用途都免費：https://polyhaven.com/our-api
"""
import concurrent.futures as cf
import hashlib
import json
import pathlib
import sys
import urllib.request

RAW = pathlib.Path(__file__).resolve().parents[2] / 'node_modules' / '.cache' / 'golf' / 'raw'
AGENT = {'User-Agent': 'minigolf-asset-fetch/1.0'}

# 哪些材質、要哪幾張：顏色、凹凸（正規化的位移）、法線
WANTED = '''
snow_02 snow_floor rock_boulder_dry rock_surface worn_rock_natural_01 rock_face_03 marble_cliff_02 dark_rock
cobblestone_floor_08 cobblestone_05 slate_floor_02 rock_tile_floor stone_pathway_02
oak_veneer_01 teak_veneer fine_grained_wood wood_table_worn weathered_planks raw_plank_wall wood_planks
pine_bark bark_brown_01 palm_bark plastered_wall yellow_plaster_02 worn_plaster_wall
metal_plate_02 rust_coarse_01 rusty_metal_02 reed_roof_03 hessian_230
sand_01 coast_sand_01 damp_sand leafy_grass aerial_grass_rock forrest_ground_01
'''.split()
MAPS = {'Diffuse': 'color', 'nor_gl': 'normal', 'Displacement': 'height', 'Rough': 'rough'}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60) as r:
        return r.read()


def one(name, size='1k'):
    try:
        files = json.loads(get(f'https://api.polyhaven.com/files/{name}'))
    except urllib.error.HTTPError as e:
        return f'{name}：{e.code}'
    done = []
    for key, short in MAPS.items():
        out = RAW / f'{name}-{short}.jpg'
        entry = files.get(key, {}).get(size, {}).get('jpg')
        if not entry or out.exists():
            continue
        data = get(entry['url'])
        if hashlib.md5(data).hexdigest() != entry['md5']:
            return f'{name} {key}：檔案不對'
        out.write_bytes(data)
        done.append(short)
    return f'{name}：{" ".join(done) or "已經有了"}'


if __name__ == '__main__':
    RAW.mkdir(parents=True, exist_ok=True)
    with cf.ThreadPoolExecutor(4) as pool:
        for line in pool.map(one, sys.argv[1:] or WANTED):
            print(line, flush=True)
