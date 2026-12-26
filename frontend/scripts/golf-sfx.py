"""迷你高爾夫的音效：把公有領域和 CC0 的錄音剪開、變速、疊在一起，做成 src/games/minigolf/sfx/*.mp3。

只在要改音效時手動跑（在 frontend/）：

    python scripts/golf-sfx.py           全部重做
    python scripts/golf-sfx.py cup       只做名字是這個開頭的

需要 numpy 和 ffmpeg。處理聲音的工具跟星穹討伐共用（raid-sfx.py），原始錄音也放在同一個暫存資料夾。
檔名是「種類-編號」：同一種有好幾個版本，遊戲裡輪流播（`sounds.ts`）；「地圖_種類」的只有那張地圖會載入。
"""
import importlib
import subprocess
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np

K = importlib.import_module('raid-sfx')
SR = K.SR
cut, snap, env, mix, speed, bend = K.cut, K.snap, K.env, K.mix, K.speed, K.bend
hp, lp, bell_eq, shelf, noise, master, loop, room = K.hp, K.lp, K.bell, K.shelf, K.noise, K.master, K.loop, K.room
OUT = K.ROOT / 'src/games/minigolf/sfx'

# ───────────────────────── 來源（網址和授權見 raid-sfx.py） ─────────────────────────

HIT = K.OGA + 'kenney_impactsounds/Audio/'
CHIP = K.OGA + 'kenney_casinoaudio/Audio/'
SHOP = K.OGA + 'BB_Retail Therapy Sample Pack/'
PLOP = K.OGA + 'bb - Bottle Plops (Apr 2021)/Plop - '
SFX = K.OGA + '100-CC0-SFX/'
SFX2 = K.OGA + '100-cc0-sfx-2/sfx100v2_'
WOOD = K.OGA + '100-CC0-wood-metal-SFX/'
WET = K.OGA + '40-cc0-water-splash-slime-sfx/'
LOOP = K.OGA + '30-cc0-sfx-loops/'
CAN = K.OGA + 'Micro Pack - Small Can/Small Can - '
MEOW = K.OGA + 'Micro Pack - Cat Meows/Cat Meows - Food Time '
KNIFE = K.OGA + 'Micro Pack - Kitchen Knives/Big Knife - '
RPG = K.OGA + 'kenney_rpgaudio/Audio/'
STRUCK = K.VCSL + 'Idiophones/Struck Idiophones/'
TRANH = K.VCSL + 'Chordophones/Zithers/Dan Tranh/'
WHISTLE = K.VCSL + 'Aerophones/Edge-blown Aerophones/Train Whistle, Toy/Main_'
MISC2 = K.VSCO + 'Miscellania Raw/Misc 2/'

STREAM = K.NPS + 'nri/avElement/nri-StreamMUWO.mp3'
CRICKET = K.NPS + 'nri/avElement/nri-Cricket.mp3'
OCEAN = K.NPS + 'nri/avElement/nri-OceanOlympicNP.mp3'
GULL = 'https://www.nps.gov/nps-audiovideo/audiovideo/588a7add-3839-4eb9-86f1-66cfd867224a.mp3'
DAWN = K.NPS + 'imr/avElement/yell-YELLDawnChorus.mp3'
MUDPOT = K.NPS + 'imr/avElement/yell-FountainPaintPot.mp3'
GEYSERS = [K.NPS + f'imr/avElement/yell-{n}.mp3' for n in ('VixenGeyser150313', 'SawmillGeyser2')]

RECIPES = {}


def sound(count, **options):
    """登記一種聲音，count 是做幾個版本"""

    def add(make):
        for i in range(count):
            RECIPES[f'{make.__name__}-{i + 1}'] = (make, i, options)
        return make

    return add


def damp(x, ms):
    """讓聲音照 ms 毫秒掉 20 dB 的速度收掉"""
    return x * 10 ** (-np.arange(len(x)) / SR * 1000 / ms)


def chip(i):
    """硬的東西互敲最前面那一下「喀」"""
    x = cut(f'{CHIP}chipLay{1 + i % 2}.ogg')
    return snap(x)[: int(0.05 * SR)]


def clave(i, v=3):
    return snap(cut(f'{STRUCK}Claves/Claves{1 + i % 2}_Hit_v{v}_rr1_Mid.wav'))


# ───────────────────────── 球 ─────────────────────────


@sound(5)
def putt(i, rng):
    """推桿打到球：清脆的一聲「叩」，後面帶一點桿頭的金屬聲"""
    r = 1 + rng.uniform(-0.05, 0.05)
    x = mix(
        (damp(speed(chip(i), 0.72 * r), 26), 0, 0),
        (damp(speed(clave(i), 1.22 * r), 34), 0.0004, 1),
        (damp(speed(snap(cut(f'{HIT}impactWood_light_00{i}.ogg')), 0.95 * r), 60), 0, -3),
        (damp(speed(snap(cut(f'{HIT}impactMetal_light_00{i}.ogg')), 1.3 * r), 70), 0.001, -15),
    )
    return master(x, 0.34, -14, tail=0.12, low=90)


@sound(4)
def stone(i, rng):
    """球撞石頭"""
    r = 1 + rng.uniform(-0.06, 0.06)
    x = mix(
        (damp(speed(snap(cut(f'{SFX2}stones_0{1 + i % 3}.ogg')), 0.78 * r), 30), 0, 0),
        (damp(speed(clave(i + 1), 1.55 * r), 18), 0, -2),
        (damp(speed(snap(cut(f'{HIT}impactGeneric_light_00{i}.ogg')), 1.1 * r), 50), 0, -3),
    )
    return master(x, 0.3, -15, tail=0.12, low=120)


@sound(4)
def wood(i, rng):
    """球撞木板：悶一點、有箱子的共鳴"""
    r = 1 + rng.uniform(-0.05, 0.05)
    x = mix(
        (damp(speed(snap(cut(f'{WOOD}wood_hit_0{(5, 7, 9, 5)[i]}.ogg')), (1.12, 1.2, 1.25, 1.35)[i] * r), 75), 0, 0),
        (damp(speed(snap(cut(f'{HIT}impactWood_medium_00{i}.ogg')), 1.2 * r), 70), 0, -2),
        (damp(speed(chip(i), 0.6 * r), 16), 0, -8),
    )
    return master(x, 0.36, -15, tail=0.15, low=80)


@sound(3)
def metal(i, rng):
    """球撞鐵"""
    x = mix(
        (speed(snap(cut(f'{HIT}impactMetal_light_00{(0, 3, 1)[i]}.ogg')), (0.9, 1.0, 1.08)[i]), 0, 0),
        (damp(speed(chip(i), 0.8), 14), 0, -5),
        (damp(snap(cut(f'{HIT}impactGeneric_light_00{i}.ogg')), 50), 0, -6),
    )
    return master(lp(x, 9000, 1), 0.5, -16, tail=0.2, low=100)


@sound(3)
def ice(i, rng):
    """球敲在冰上：玻璃一樣脆，但是很短"""
    x = mix(
        (damp(speed(snap(cut(f'{HIT}impactGlass_light_00{i}.ogg')), 1.5), 45), 0, 0),
        (damp(speed(clave(i), 1.9), 16), 0, -4),
        (damp(snap(cut(f'{HIT}impactGeneric_light_00{i}.ogg')), 40), 0, -5),
    )
    return master(x, 0.3, -16, tail=0.12, low=120)


@sound(4)
def turf(i, rng):
    """球落在人工草皮上"""
    x = mix(
        (damp(speed(snap(cut(f'{HIT}footstep_carpet_00{i}.ogg')), 1.25), 55), 0, 0),
        (damp(speed(snap(cut(f'{HIT}impactSoft_medium_00{i}.ogg')), 1.9), 60), 0, -2),
        (damp(speed(chip(i), 0.45), 10), 0, -13),
    )
    return master(lp(x, 3800, 1), 0.26, -17, tail=0.12, low=70)


@sound(3)
def soft(i, rng):
    """球掉進鬆的雪、沙、草"""
    x = mix(
        (damp(speed(snap(cut(f'{HIT}footstep_snow_00{i}.ogg')), 1.15), 95), 0, 0),
        (damp(speed(snap(cut(f'{HIT}impactSoft_medium_00{i}.ogg')), 1.5), 70), 0, -5),
    )
    return master(x, 0.4, -18, tail=0.2, low=80)


@sound(4)
def clack(i, rng):
    """兩顆球相撞"""
    r = 1 + rng.uniform(-0.05, 0.05)
    x = mix(
        (damp(speed(clave(i), 1.7 * r), 15), 0, 0),
        (damp(speed(chip(i + 1), 0.85 * r), 12), 0, 0),
        (damp(speed(snap(cut(f'{HIT}impactGeneric_light_00{i}.ogg')), 1.4 * r), 28), 0, -6),
    )
    return master(x, 0.2, -14, tail=0.08, low=150)


@sound(3)
def thunk(i, rng):
    """被會動的機關打到"""
    x = mix(
        (speed(snap(cut(f'{HIT}impactPlank_medium_00{i}.ogg')), 1.3), 0, 0),
        (damp(speed(snap(cut(f'{WOOD}wood_hit_0{(1, 7, 4)[i]}.ogg')), 0.95), 90), 0, -2),
        (damp(speed(clave(i), 1.2), 25), 0, -8),
    )
    return master(x, 0.5, -14, tail=0.2, low=60)


@sound(3)
def boing(i, rng):
    """彈簧"""
    x = mix(
        (snap(cut(f'{SFX}spring_0{(1, 2, 6)[i]}.ogg')), 0, 0),
        (damp(speed(snap(cut(f'{HIT}impactTin_medium_00{i}.ogg')), 1.1), 50), 0, -6),
    )
    return master(x, 0.9, -15, tail=0.4, low=80)


def tube(x):
    """在洞杯裡：10 公分深的塑膠筒，共鳴在幾百赫茲"""
    n = int(0.12 * SR)
    t = np.arange(n) / SR
    h = np.zeros(n)
    h[0] = 1
    for f, a, d in ((430, 0.030, 0.030), (860, 0.022, 0.022), (1490, 0.012, 0.014), (2350, 0.006, 0.010)):
        h += a * np.sin(2 * np.pi * f * t) * np.exp(-t / d)
    return K.conv(np.concatenate([x, np.zeros(n)]), h)


@sound(4)
def cup(i, rng):
    """進洞：球在洞杯裡敲來敲去，越敲越快，最後停住"""
    at, gap, layers = 0.0, 0.105 + 0.02 * rng.random(), []
    for k in range(9):
        r = 1 + rng.uniform(-0.09, 0.09)
        hit = mix(
            (damp(speed(chip(k + i), 0.55 * r), 13), 0, 0),
            (damp(speed(snap(cut(f'{HIT}impactGeneric_light_00{(k + i) % 5}.ogg')), 1.15 * r), 45), 0, 0),
            (damp(speed(clave(k + i), 0.95 * r), 20), 0, -5),
        )
        layers.append((hit, at, -(0 if k == 0 else 3 + 2.1 * k) + rng.uniform(-1.2, 1.2)))
        at += gap
        gap *= rng.uniform(0.68, 0.82)
    x = tube(mix(*layers))
    drop = damp(speed(snap(cut(f'{SHOP}Plastic Thump 5.wav')), 1.7), 90)
    return master(mix((x, 0, 0), (drop, 0.004, -7)), 0.95, -13, tail=0.3, low=70)


@sound(2)
def lip(i, rng):
    """在洞口繞一圈又跑掉"""
    a = [(damp(speed(chip(k), 0.5), 12), 0.045 * k + rng.uniform(0, 0.01), -3 * k) for k in range(4)]
    return master(tube(mix(*a)), 0.4, -19, tail=0.2, low=150)


@sound(3)
def splash(i, rng):
    """掉進水裡：先是「噗通」，再來是水花落下來"""
    a, b = ((5, 14), (11, 2), (12, 15))[i]
    x = mix(
        (speed(snap(cut(f'{WET}splash_{a:02d}.ogg')), 0.9), 0, 0),
        (speed(snap(cut(f'{WET}splash_{b:02d}.ogg')), 1.05), 0.03, -4),
        (speed(cut(f'{PLOP}Airy {i + 1}.wav'), 0.75), 0, -1),
        (speed(cut(f'{WET}bubble_01.ogg'), 1.1), 0.22, -10),
    )
    return master(x, 1.3, -14, tail=0.6, low=80)


@sound(2)
def back(i, rng):
    """球回到原地"""
    x = mix((speed(cut(f'{PLOP}Viscous {i + 1}.wav'), 1.5), 0, 0), (env(speed(cut(f'{SFX2}air_02.ogg'), 1.1), (0, -20), (0.2, 0), (0.5, -30)), 0, -13))
    return master(x, 0.5, -18, tail=0.25, low=120)


@sound(2)
def whoosh(i, rng):
    """用力打出去、飛出場外"""
    x = env(lp(speed(cut(f'{SFX2}air_0{2 + i % 2}.ogg'), (0.75, 0.55)[i]), 5200, 1), (0, -14), (0.12, 0), (0.5, -26))
    return master(x, 0.6, -21, tail=0.3, low=200)


# ───────────────────────── 滾動、機關（循環） ─────────────────────────


@sound(1, loop=3)
def rollturf(i, rng):
    """在草皮上滾：很小聲的沙沙聲"""
    x = np.concatenate([cut(f'{K.OGA}Micro Pack - Chairmat/Chair Roll {k}.wav', 0.25, 2.4) for k in (1, 3)])
    x = lp(hp(x, 110), 1300, 1)
    return K.steady(loop(np.pad(K.squash(x, 0.7), (0, SR)), 3), -24)


@sound(1, loop=3)
def rollwood(i, rng):
    """在木板上滾"""
    x = cut(f'{LOOP}rolling.ogg')
    x = np.concatenate([speed(x, r) for r in (1.25, 1.1, 1.32, 1.18, 1.4)])
    return K.steady(loop(shelf(hp(x, 120), 2500, -5), 3, 0.3), -22)


@sound(1, loop=2)
def rollhard(i, rng):
    """在石頭、冰、鐵上滾"""
    x = K.squash(cut(f'{CAN}Roll on Tile 2.wav', 0.2, 2.5), 0.7)
    x = np.concatenate([x, speed(x, 1.2)])
    return K.steady(loop(lp(hp(x, 300), 5200, 1), 2, 0.4), -24)


@sound(1, loop=4)
def stream(i, rng):
    """流水"""
    x = cut(STREAM)
    return K.steady(loop(hp(np.concatenate([x, speed(x, 0.93)]), 120), 4, 0.8), -23)


@sound(1, loop=6)
def wheel(i, rng):
    """大木輪慢慢轉：木軸的嘎吱聲"""
    n = int(7 * SR)
    x = np.zeros(n)
    for k in range(9):
        c = speed(cut(f'{RPG}creak{1 + k % 3}.ogg'), rng.uniform(0.42, 0.62))
        at = int((0.72 * k + rng.uniform(0, 0.2)) * SR)
        c = c[: max(0, n - at)]
        x[at: at + len(c)] += c * rng.uniform(0.5, 1.0) / K.level(c)
        t = damp(speed(snap(cut(f'{WOOD}wood_hit_08.ogg')), rng.uniform(0.6, 0.75)), 120)
        at = int((0.72 * k + 0.36) * SR)
        t = t[: max(0, n - at)]
        x[at: at + len(t)] += t * 0.8 / K.level(t)
    return K.steady(loop(lp(x, 3600, 1), 6, 0.3), -23)


@sound(1, loop=4)
def motor(i, rng):
    """絞盤、小火車頭：低低的機器聲"""
    a = cut(f'{SFX}machine_03.ogg')
    a = np.concatenate([speed(a, r) for r in np.linspace(0.8, 0.88, 12)])
    b = cut(f'{SFX2}loop_machine_02.ogg')
    b = np.tile(b, int(np.ceil(5.2 * SR / len(b))))
    n = int(5 * SR)
    x = lp(a[:n] / K.level(a) + 0.35 * b[:n] / K.level(b), 1800, 1)
    return K.steady(loop(x, 4, 0.6), -24)


# ───────────────────────── 音階樂器 ─────────────────────────

STEPS = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}


def pitch(name):
    return 12 * int(name[-1]) + STEPS[name[:-1]]


# 樂器 → (檔名, 有錄音的音)。檔名的音高比實際低一個八度，全部一致，所以照著用就好
TUNED = {
    'chime': (STRUCK + 'Hand Chimes/sus_{}_r01_main.wav', 'C4 D4 E4 F#4 G#4 A4 C5 D5 E5 F#5 G#5 A#5 C6'),
    'glock': (STRUCK + 'Glockenspiel/glock_medium_{}_01.wav', 'G4 C5 G5 C6 G6 C7'),
    'tranh': (TRANH + 'Normal/{}_f_1.wav', 'B2 D#3 F#3 G#3 B3 C#4 D#4 F#4 G#4 B4'),
    'harp': (K.VCSL + 'Chordophones/Composite Chordophones/Folk Harp/EWHarp_Normal_{}_v3_RR1.wav', 'C2 D2 E2 A#2 C3 D3 A#3 C4 D4 C5 D5'),
    'marimba': (STRUCK + 'Marimba/Marimba_hit_Outrigger_{}_med_01.wav', 'C2 G2 B2 F3 C4 G4 B4 F5 C6'),
    'bells': (STRUCK + 'Tubular Bells 2/TB_hit_{}_v4_1.wav', 'C4 E4 F4 G4 A4 B4 C5 D5 F5'),
}


def note(kind, name, sec=2.0):
    """彈一個音：拿最接近的錄音變速到那個音高"""
    path, have = TUNED[kind]
    want = pitch(name)
    best = min(have.split(), key=lambda h: abs(pitch(h) - want))
    x = cut(path.format(best))
    x = snap(speed(x, 2 ** ((want - pitch(best)) / 12)))[: int(sec * SR)]
    n = min(len(x), int(0.25 * sec * SR))
    x[len(x) - n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
    return x


def tune(kind, notes, *extra, sec=2.2, loud=-17.0, wet=-13):
    """一小段旋律：(音, 第幾秒, 幾分貝)"""
    x = mix(*[(note(kind, n, sec), at, db) for n, at, db in notes], *extra)
    x = room(x, np.random.default_rng(5), 1.1, wet, 3800)
    return master(x, max(at for _, at, _ in notes) + sec, loud, tail=0.9, low=90)


def jingles(where, kind, home, shake=None):
    """一張地圖的五段短旋律。`home`：主音（音名）"""
    names = list(STEPS)

    def up(k):
        p = pitch(home) + k
        return names[p % 12] + str(p // 12)

    def more(at, db):
        return [(shake(), at, db)] if shake else []

    def start(i, rng):
        return tune(kind, [(up(7), 0, -3), (up(12), 0.16, 0)], sec=1.6, loud=-20)

    def win(i, rng):
        return tune(kind, [(up(0), 0, -3), (up(4), 0.11, -2), (up(7), 0.22, -1), (up(12), 0.36, 0)], *more(0.36, -9), sec=2.0)

    def done(i, rng):
        return tune(kind, [(up(7), 0, -2), (up(4), 0.17, -3), (up(0), 0.34, -1)], sec=1.7, loud=-19)

    def fail(i, rng):
        return tune(kind, [(up(5), 0, -2), (up(3), 0.22, -2), (up(-2), 0.46, 0)], sec=1.8, loud=-19)

    def ace(i, rng):
        run = [(up(k), 0.085 * n, -4 + 0.4 * n) for n, k in enumerate((0, 4, 7, 12, 16, 19))]
        end = [(up(12), 0.68, -2), (up(16), 0.68, -3), (up(19), 0.68, -3), (up(24), 0.70, 0)]
        return tune(kind, run + end, *more(0.02, -8), *more(0.7, -6), sec=2.6)

    def final(i, rng):
        line = [(up(0), 0, 0), (up(7), 0, -3), (up(12), 0.26, -1), (up(7), 0.52, -3), (up(16), 0.78, 0), (up(12), 1.04, -2), (up(19), 1.3, 0), (up(24), 1.82, 0), (up(12), 1.82, -2), (up(4), 1.82, -4)]
        return tune(kind, line, *more(1.82, -7), sec=2.8)

    for make in (start, win, done, fail, ace, final):
        RECIPES[f'{where}_{make.__name__}-1'] = (make, 0, {})


jingles('frost', 'chime', 'C4', lambda: speed(cut(MISC2 + 'sleighbell1_shake1.wav'), 1.0)[: int(1.4 * SR)])
jingles('lantern', 'tranh', 'D#3', lambda: cut(STRUCK + 'Hand Bells, Nepalese/HB_2.wav')[: int(2.4 * SR)])
jingles('pirate', 'marimba', 'C4', lambda: cut(MISC2 + 'tamb2_rollFast.wav')[: int(1.2 * SR)])
jingles('toys', 'glock', 'C5', lambda: cut(STRUCK + 'Mark Trees/Legacy/windchimes_fastAsc1.wav')[: int(1.8 * SR)])


@sound(1)
def tick(i, rng):
    """倒數"""
    return master(damp(speed(snap(cut(STRUCK + 'Woodblock/wood_click_mp.wav')), 1.0), 60), 0.3, -19, tail=0.12, low=150)


@sound(1)
def clap(i, rng):
    """掌聲（一桿進洞、比賽結束）"""
    x = cut(K.KIT + 'celebration/celebration-applause-small.wav')
    return master(x, 2.9, -21, tail=1.0, low=150)


# ───────────────────────── 霜嶺村 ─────────────────────────


@sound(2)
def frost_bell(i, rng):
    """鐘樓的大鐘"""
    a = speed(cut(TUNED['bells'][0].format('C4')), 0.5 if i == 0 else 0.53)
    b = speed(cut(TUNED['bells'][0].format('G4')), 0.40)
    x = mix((a, 0, 0), (b, 0, -9), (lp(speed(snap(cut(f'{HIT}impactBell_heavy_00{i}.ogg')), 0.6), 3000), 0, -7))
    x = room(x, rng, 1.6, -9, 1800)
    return master(x, 5.2, -18, tail=2.6, low=70)


@sound(1, loop=9, stereo=True)
def frost_air(i, rng):
    """山谷裡的風"""
    a, b = (shelf(hp(cut(K.WIND, t, t + 10.5), 90), 900, 2) for t in (337, 226))
    a, b = a / K.level(a, 3), b / K.level(b, 3)
    x = loop(np.stack([a + 0.4 * b, b + 0.4 * a]), 9, 1.4)
    return x / np.sqrt((K.k_weight(x) ** 2).mean()) * 10 ** (-27 / 20)


def calm(x, db):
    """整段調到一樣大聲（環境音用，不壓縮）"""
    return x / np.sqrt((K.k_weight(x) ** 2).mean()) * 10 ** (db / 20)


# ───────────────────────── 燈籠山城 ─────────────────────────


@sound(1, loop=9, stereo=True)
def lantern_air(i, rng):
    """傍晚的蟲叫，遠遠有水聲"""
    a, b = cut(CRICKET, 6, 16.6), cut(CRICKET, 13, 23.6)
    a, b = (hp(x / K.level(x, 3), 900) for x in (a, b))
    w = cut(STREAM)
    w = lp(np.tile(np.concatenate([w, speed(w, 0.9)]), 2)[: len(a)], 900, 1)
    w = w / K.level(w, 3)
    x = loop(np.stack([a + 0.25 * b + 0.32 * w, b + 0.25 * a + 0.32 * w]), 9, 1.4)
    return calm(x, -29)


# ───────────────────────── 海盜灣 ─────────────────────────


@sound(2)
def pirate_boom(i, rng):
    """大砲開火：國家公園裡真的大砲的錄音，下面墊一聲悶響"""
    a = snap(cut(K.CANNON, 0.1, 2.0))
    b = snap(cut(f'{K.BANG}cannon_0{(2, 4)[i]}.ogg'))
    x = mix((speed(a, (1.0, 0.94)[i]), 0, 0), (lp(speed(b, 0.85), 4200, 1), 0, -3))
    return master(room(lp(x, 7000, 1), rng, 1.2, -14, 1500), 2.2, -13, tail=1.4, low=45)


@sound(2)
def pirate_spout(i, rng):
    """鯨魚噴氣：一股氣帶著水衝出來，再嘩啦啦掉下來"""
    air = env(hp(lp(speed(cut(f'{SFX2}air_0{2 + i}.ogg'), 0.62), 6000), 250), (0, -12), (0.06, 0), (0.5, -8), (1.1, -40))
    rush = env(hp(np.tile(cut(STREAM), 1), 700), (0, -20), (0.08, 0), (0.6, -6), (1.6, -40))
    fall = speed(snap(cut(f'{WET}splash_{(14, 2)[i]:02d}.ogg')), 0.8)
    x = mix((air, 0, 0), (rush, 0, -5), (fall, 0.75, -8), (speed(fall, 1.2), 1.0, -13))
    return master(x, 2.0, -16, tail=0.8, low=110)


@sound(1, loop=9, stereo=True)
def pirate_air(i, rng):
    """海浪，偶爾有海鷗在遠處叫"""
    w = cut(OCEAN, 0.6)
    a = np.concatenate([w, speed(w, 0.92)])[: int(10.6 * SR)]
    b = np.concatenate([speed(w, 0.88), w])[: int(10.6 * SR)]
    a, b = (lp(shelf(x / K.level(x, 3), 2200, -5), 6500, 1) for x in (a, b))
    g = lp(cut(GULL), 3600, 1)
    g = g / K.level(g, 3)
    left, right = a + 0.35 * b, b + 0.35 * a
    for at, k, gain, pan in ((1.6, 1.0, 0.16, 0.8), (6.1, 0.93, 0.10, 0.2)):
        c = speed(g, k)[: int(2.6 * SR)] * np.hanning(int(2.6 * SR))[: len(speed(g, k)[: int(2.6 * SR)])]
        s = int(at * SR)
        left[s: s + len(c)] += c * gain * pan
        right[s: s + len(c)] += c * gain * (1 - pan)
    x = loop(np.stack([left, right]), 9, 1.4)
    return calm(x, -27)


# ───────────────────────── 玩具房 ─────────────────────────


@sound(1, loop=9, stereo=True)
def toys_air(i, rng):
    """下午的房間：窗外悶悶的風，時鐘滴答"""
    n = int(10.6 * SR)
    a, b = (lp(shelf(cut(K.WIND, t, t + 10.6), 300, -4), 420, 1)[:n] for t in (337, 226))
    a, b = a / K.level(a, 3), b / K.level(b, 3)
    left, right = a + 0.4 * b, b + 0.4 * a
    click = [damp(lp(speed(snap(cut(STRUCK + 'Woodblock/wood_click_mp.wav')), r), 5200, 1), 22) for r in (1.55, 1.32)]
    for k in range(9):
        c = click[k % 2]
        c = c / np.abs(c).max() * (0.42 + 0.03 * rng.normal())
        s = int((0.4 + k * 1.125) * SR)              # 一圈剛好八下
        c = c[: max(0, n - s)]
        left[s: s + len(c)] += c * 0.35
        right[s: s + len(c)] += c * 0.75
    x = loop(np.stack([left, right]), 9, 0.3)
    return calm(x, -31)


@sound(1)
def toys_note(i, rng):
    """木琴的一格（最低的 do，其他的音在遊戲裡變速）：金屬的琴鍵，疊一點木琴的木頭聲"""
    x = mix((snap(cut(f'{STRUCK}Glockenspiel/glock_medium_C6_01.wav')), 0, 0), (damp(speed(clave(0), 1.4), 26), 0, -13))
    return master(env(x, (0, 0), (0.5, -7), (1.3, -30)), 1.3, -16, tail=0.5, low=200)


@sound(2)
def toys_ding(i, rng):
    """彈珠台的蘑菇：橡皮彈一下，裡面的小鐘跟著響"""
    x = mix(
        (damp(speed(snap(cut(f'{STRUCK}Glockenspiel/glock_loud_C7_01.wav')), (1.0, 1.122)[i]), 170), 0, 0),
        (damp(speed(snap(cut(f'{HIT}impactTin_medium_00{i}.ogg')), 1.25), 40), 0, -7),
    )
    return master(x, 0.6, -17, tail=0.35, low=120)


@sound(2)
def toys_flip(i, rng):
    """撥桿：電磁鐵「喀」一下"""
    x = mix((damp(speed(snap(cut(f'{SHOP}Plastic Thump 5.wav')), (1.9, 1.75)[i]), 30), 0, 0), (damp(speed(clave(i), 0.7), 14), 0.004, -4), (damp(speed(chip(i), 0.6), 10), 0.07, -9))
    return master(x, 0.22, -21, tail=0.15, low=110)


@sound(1)
def toys_launch(i, rng):
    """火箭：先「嘶」地點火，再轟的一聲往上衝，越來越遠"""
    n = int(5.2 * SR)
    sea, hiss, wind = cut(OCEAN, 0.6), cut(STREAM), cut(K.WIND, 337, 343)
    low = lp(np.tile(speed(sea, 0.5), 2), 700, 2)[:n]
    mid = lp(hp(np.tile(speed(sea, 0.8), 3), 300), 2600, 1)[:n]
    air = hp(np.tile(hiss, 3), 1400)[:n]
    x = mix(
        (env(air / K.level(air), (0, -22), (0.25, -6), (1.25, -5), (1.6, -9), (4.6, -44)), 0, -8),
        (env(low / K.level(low), (0, -40), (1.1, -14), (1.38, 0), (2.4, -3), (5.0, -46)), 0, 0),
        (env(mid / K.level(mid), (0, -44), (1.15, -16), (1.40, 0), (2.2, -5), (4.8, -48)), 0, -3),
        (lp(speed(snap(cut(f'{K.BANG}cannon_04.ogg')), 0.7), 1800, 1), 1.3, -2),
        (env(speed(wind, 1.6) / K.level(wind), (0, -50), (1.5, -20), (2.6, -9), (3.7, -40)), 0, -10),
    )
    return master(room(x, rng, 1.0, -16, 1800), 5.0, -15, tail=1.0, low=40)


@sound(1, loop=4)
def toys_train(i, rng):
    """玩具火車：小馬達的嗡嗡聲，車輪過軌道接縫「喀噠、喀噠」"""
    n = int(5.2 * SR)
    hum = lp(hp(np.tile(cut(f'{LOOP}rolling.ogg'), 4), 90), 900, 1)
    hum = np.tile(hum, 1 + n // len(hum))[:n]
    x = 0.20 * hum / K.level(hum, 1)
    for k in range(int(5.2 / 0.5)):
        for j, (gap, gain) in enumerate(((0, 1.0), (0.085, 0.62), (0.21, 0.42), (0.29, 0.28))):
            c = damp(lp(speed(clave(k + j, 1 + (k + j) % 3), rng.uniform(0.78, 0.86) * (1.12 if j % 2 else 1)), 4200, 1), 14)
            s = int((0.05 + k * 0.5 + gap) * SR)
            c = c[: max(0, n - s)]
            x[s: s + len(c)] += c / np.abs(c).max() * 0.30 * gain
    return K.steady(loop(x, 4, 0.05), -24)


@sound(2)
def toys_toot(i, rng):
    """火車的汽笛"""
    x = cut(f"{WHISTLE}Train{('Med', 'Low')[i]}_Short-001.wav")
    return master(room(lp(x, 6500, 1), rng, 0.7, -15, 2600), 1.4, -20, tail=0.6, low=200)


# ───────────────────────── 晨霧茶山（燈籠山城的後半場） ─────────────────────────


@sound(1, loop=9, stereo=True)
def terrace_air(i, rng):
    """清晨的鳥叫，遠遠有水聲"""
    a, b = cut(DAWN, 4, 14.6), cut(DAWN, 17, 27.6)
    a, b = (hp(x / K.level(x, 3), 500) for x in (a, b))
    w = cut(STREAM)
    w = lp(np.tile(np.concatenate([w, speed(w, 0.9)]), 2)[: len(a)], 1100, 1)
    w = w / K.level(w, 3)
    x = loop(np.stack([a + 0.3 * b + 0.30 * w, b + 0.3 * a + 0.30 * w]), 9, 1.4)
    return calm(x, -29)


@sound(2)
def terrace_tok(i, rng):
    """竹筒倒完水，翻回來敲在石頭上：「叩——」"""
    n = int(0.16 * SR)
    t = np.arange(n) / SR
    pipe = sum(a * np.sin(2 * np.pi * f * (1, 1.09)[i] * t) * np.exp(-t / d) for f, a, d in ((318, 0.05, 0.05), (655, 0.03, 0.034), (1120, 0.012, 0.018)))
    pipe[0] += 1
    x = mix(
        (damp(speed(snap(cut(STRUCK + 'Woodblock/wood_click_mp.wav')), 0.5), 70), 0, 0),
        (damp(speed(clave(i), 0.42), 60), 0, -3),
        (damp(speed(chip(i), 0.5), 14), 0, -8),
    )
    x = K.conv(np.concatenate([x, np.zeros(n)]), pipe)
    return master(room(lp(x, 5200, 1), rng, 1.3, -13, 2200), 1.6, -19, tail=1.0, low=120)


@sound(2)
def terrace_gulp(i, rng):
    """大鯉魚把球吞下去，沉到水裡"""
    x = mix(
        (speed(cut(f'{PLOP}Viscous {i + 1}.wav'), 0.55), 0, 0),
        (speed(cut(f'{PLOP}Airy {i + 2}.wav'), 0.5), 0.10, -2),
        (speed(snap(cut(f'{WET}splash_{(5, 11)[i]:02d}.ogg')), 0.75), 0.30, -3),
        (speed(cut(f'{WET}bubble_01.ogg'), 0.8), 0.62, -7),
    )
    return master(x, 1.7, -15, tail=0.7, low=70)


# ───────────────────────── 火山島 ─────────────────────────


@sound(1, loop=9, stereo=True)
def volcano_air(i, rng):
    """遠遠的海浪，底下是岩漿低低地冒泡"""
    w = cut(OCEAN, 0.6)
    a = np.concatenate([w, speed(w, 0.92)])[: int(10.6 * SR)]
    b = np.concatenate([speed(w, 0.88), w])[: int(10.6 * SR)]
    a, b = (lp(shelf(x / K.level(x, 3), 1600, -8), 3200, 1) for x in (a, b))
    m = speed(cut(MUDPOT, 1, 9), 0.55)
    m = lp(np.tile(m / K.level(m, 3), 2), 620, 1)
    n = len(a)
    m1, m2 = m[:n], m[int(3.1 * SR): int(3.1 * SR) + n]
    k = min(len(m1), len(m2), n)
    x = loop(np.stack([0.55 * a[:k] + 0.2 * b[:k] + 0.9 * m1[:k], 0.55 * b[:k] + 0.2 * a[:k] + 0.9 * m2[:k]]), 9, 1.2)
    return calm(x, -28)


@sound(2)
def volcano_splash(i, rng):
    """球掉進岩漿：悶悶地噗一聲，然後滋——地冒煙"""
    steam = cut(GEYSERS[0], 2.0 + 1.5 * i, 4.4 + 1.5 * i)
    steam = env(hp(steam / K.level(steam, 3), 1500), (0, -40), (0.06, -4), (0.22, 0), (0.8, -12), (1.8, -44))
    x = mix((speed(cut(f'{PLOP}Viscous {i + 1}.wav'), 0.42), 0, 0), (lp(speed(snap(cut(f'{WET}splash_{(5, 11)[i]:02d}.ogg')), 0.5), 1500), 0.02, -4), (steam, 0.08, -9))
    return master(x, 2.0, -15, tail=0.9, low=60)


@sound(2)
def volcano_spout(i, rng):
    """間歇泉噴出來：轟地一聲，水和蒸氣往上衝"""
    g = cut(GEYSERS[i], 3.0, 6.0)
    g = g / K.level(g, 3)
    rush = env(hp(g, 160), (0, -24), (0.10, 0), (0.9, -4), (2.2, -42))
    low = env(lp(speed(g, 0.45), 260), (0, -10), (0.05, 0), (0.5, -10), (1.1, -40))
    fall = speed(snap(cut(f'{WET}splash_{(14, 2)[i]:02d}.ogg')), 0.75)
    return master(mix((rush, 0, 0), (low, 0, -3), (fall, 1.05, -10)), 2.4, -15, tail=0.9, low=70)


@sound(2)
def volcano_gnash(i, rng):
    """石像的牙齒合起來：石頭磨一下、咚"""
    a = damp(speed(stone(i, rng), 0.42), 150)
    b = damp(speed(stone(i + 1, rng), 0.6), 90)
    x = mix((lp(a, 2600, 1), 0.05, 0), (lp(b, 3400, 1), 0.0, -6), (lp(speed(thunk(i, rng), 0.6), 900), 0.05, -5))
    return master(room(x, rng, 1.0, -15, 1600), 1.3, -20, tail=0.8, low=70)


@sound(2)
def volcano_snap(i, rng):
    """恐龍骨頭的下巴合起來：喀啦"""
    x = mix(
        (damp(speed(clave(i), 0.5), 45), 0.05, 0),
        (damp(speed(snap(cut(STRUCK + 'Woodblock/wood_click_mp.wav')), 0.62), 60), 0.05, -2),
        (damp(speed(chip(i), 0.62), 18), 0.0, -8), (damp(speed(chip(i + 1), 0.7), 16), 0.10, -9), (damp(speed(chip(i + 2), 0.66), 14), 0.17, -14),
    )
    return master(room(lp(x, 5200, 1), rng, 0.9, -16, 2600), 1.1, -20, tail=0.6, low=110)


@sound(1)
def volcano_boom(i, rng):
    """火山爆發：很低的一聲巨響，岩漿嘩地噴上天，石頭劈哩啪啦掉下來"""
    a = snap(cut(K.CANNON, 0.1, 2.4))
    g = cut(GEYSERS[1], 3.0, 7.0)
    g = env(lp(speed(g / K.level(g, 3), 0.55), 2400, 1), (0, -20), (0.18, 0), (1.6, -5), (4.0, -42))
    rocks = [(damp(speed(stone(k % 4, rng), 0.7 + 0.12 * (k % 3)), 60), 1.5 + 0.17 * k + 0.09 * (k % 4), -15 - 0.8 * k) for k in range(9)]
    x = mix((lp(speed(a, 0.55), 1800, 1), 0, 0), (lp(speed(a, 0.8), 3200, 1), 0.28, -6), (g, 0.05, -4), *rocks)
    return master(room(x, rng, 2.0, -11, 1300), 4.2, -12, tail=1.8, low=36)


# ───────────────────────── 大廚房 ─────────────────────────


@sound(1, loop=9, stereo=True)
def kitchen_air(i, rng):
    """早上的廚房：窗外悶悶的鳥叫，冰箱嗡嗡的，牆上的時鐘一秒一下"""
    a, b = cut(DAWN, 6, 16.6), cut(DAWN, 20, 30.6)
    a, b = (lp(hp(x / K.level(x, 3), 600), 3000, 1) for x in (a, b))
    n = min(len(a), len(b))
    hum = lp(hp(cut(f'{SFX2}loop_machine_02.ogg'), 60), 260, 1)
    hum = np.tile(hum / K.level(hum, 1), 1 + n // len(hum))[:n]
    left, right = a[:n] + 0.3 * b[:n] + 0.28 * hum, 0.5 * b[:n] + 0.3 * a[:n] + 0.28 * hum
    tick = damp(lp(speed(snap(cut(STRUCK + 'Woodblock/wood_click_mp.wav')), 1.75), 6000, 1), 14)
    tick = tick / np.abs(tick).max()
    for k in range(11):
        at = int((0.3 + k) * SR)
        t = tick[: max(0, n - at)] * (0.60 + 0.04 * rng.normal())
        left[at: at + len(t)] += t * 0.35
        right[at: at + len(t)] += t * 0.8
    return calm(loop(np.stack([left, right]), 9, 0.6), -31)


@sound(1, loop=4)
def kitchen_stream(i, rng):
    """平底鍋裡的油滋滋響，偶爾爆一下"""
    n = int(5.2 * SR)
    w = cut(STREAM)
    w = hp(np.tile(np.concatenate([w, speed(w, 1.13)]), 3)[:n], 2600)
    c = hp(cut(K.CRACKLE, 3, 3 + 5.2)[:n], 1400)
    k = min(len(w), len(c))
    c = np.tanh(c / K.level(c, 3) * 0.5) * 2         # 太尖的爆聲壓下來
    x = lp(0.6 * w[:k] / K.level(w, 3) + 0.8 * c[:k], 9500, 1)
    return K.steady(loop(x, 4, 0.6), -26)


@sound(2)
def kitchen_chop(i, rng):
    """菜刀剁在砧板上：刀子「鏘」一下，木板「咚」"""
    x = mix(
        (damp(speed(snap(cut(f'{KNIFE}Tap {1 + i}.wav')), (0.92, 0.97)[i]), 130), 0.004, -5),
        (damp(speed(snap(cut(f'{HIT}impactPlank_medium_00{i}.ogg')), 0.92), 130), 0, 0),
        (damp(speed(snap(cut(f'{WOOD}wood_hit_0{(5, 7)[i]}.ogg')), 0.7), 110), 0, -2),
    )
    return master(room(x, rng, 0.6, -17, 2600), 0.9, -17, tail=0.5, low=70)


@sound(2)
def kitchen_pop(i, rng):
    """吐司跳起來：機器「喀鏘」彈上來"""
    a = cut(f'{SHOP}Toaster {(1, 4)[i]}.wav')
    x = mix(
        (lp(snap(a[int((0.04, 0.05)[i] * SR):]), 9000, 1), 0, 0),
        (damp(snap(cut(f'{SFX}spring_0{(1, 2)[i]}.ogg')), 160), 0.01, -9),
        (damp(speed(snap(cut(f'{HIT}impactTin_medium_00{i}.ogg')), 0.75), 90), 0, -5),
    )
    return master(room(x, rng, 0.6, -18, 3200), 1.1, -17, tail=0.6, low=90)


@sound(2)
def kitchen_flip(i, rng):
    """鍋鏟：刮過鍋底，「呼」地翻起來"""
    scrape = env(speed(cut(f'{KNIFE}Scrape {(4, 1)[i]}.wav', (0.30, 0.32)[i], (0.72, 0.60)[i]), 0.72), (0, -24), (0.12, 0), (0.34, -8), (0.6, -40))
    x = mix(
        (lp(scrape, 6500, 1), 0, -3),
        (damp(speed(snap(cut(f'{RPG}metalPot{1 + i}.ogg')), 0.8), 170), 0.22, -4),
        (env(lp(speed(cut(f'{SFX2}air_0{2 + i}.ogg'), 0.8), 4200, 1), (0, -20), (0.12, 0), (0.5, -28)), 0.20, -2),
    )
    return master(room(x, rng, 0.6, -18, 2600), 1.1, -20, tail=0.6, low=90)


@sound(3)
def kitchen_meow(i, rng):
    """窗邊那隻貓"""
    x = speed(cut(f'{MEOW}{(5, 10, 3)[i]}.wav'), 0.94)
    return master(room(lp(hp(x, 180), 7000, 1), rng, 0.9, -14, 2600), len(x) / SR + 0.5, -21, tail=0.6, low=160)


@sound(1)
def kitchen_party(i, rng):
    """生日快樂：好幾個拉炮一起響，彩帶嘩啦啦掉下來，貓也叫一聲"""
    pop, rain = cut(K.KIT + 'celebration/celebration-popper.wav'), cut(K.KIT + 'celebration/celebration-confetti.wav')
    pop = snap(pop)
    x = mix(
        (pop, 0, 0), (speed(pop, 0.86), 0.17, -2), (speed(pop, 1.14), 0.31, -4), (speed(pop, 0.95), 0.78, -5),
        (rain / K.level(rain) * K.level(pop), 0.12, -8), (speed(rain, 0.9) / K.level(rain) * K.level(pop), 0.7, -11),
        (speed(cut(f'{MEOW}10.wav'), 0.94) * K.level(pop), 1.75, -4),
    )
    return master(room(x, rng, 1.0, -13, 2600), 3.6, -15, tail=1.2, low=70)


# ───────────────────────── 輸出 ─────────────────────────


def build(name):
    make, i, options = RECIPES[name]
    x = make(i, np.random.default_rng(zlib.crc32(name.encode())))
    data = np.clip(x if x.ndim == 1 else x.T, -1, 1).astype(np.float32).tobytes()
    file = OUT / f'{name}.mp3'
    channels = '1' if x.ndim == 1 else '2'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', channels, '-i', '-', '-ar', '44100', '-map_metadata', '-1', '-id3v2_version', '0', '-c:a', 'libmp3lame', '-q:a', '6' if options.get('stereo') else '5', str(file)], input=data, check=True)
    return name, x.shape[-1] / SR, file.stat().st_size


if __name__ == '__main__':
    wanted = [n for n in RECIPES if not sys.argv[1:] or any(n.startswith(a) for a in sys.argv[1:])]
    OUT.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(8) as pool:
        done = list(pool.map(build, wanted))
    for name, sec, size in done:
        print(f'{name:16} {sec:5.2f} 秒 {size / 1024:6.1f} KB')
    print(f'{len(done)} 個檔案，{sum(d[1] for d in done):.0f} 秒，{sum(d[2] for d in done) / 1024:.0f} KB')
