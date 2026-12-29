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
SCIFI = K.OGA + '50-cc0-sci-fi-sfx/'
BEING = K.OGA + '80-CC0-creature-SFX/'
OLD = K.OGA + '80-CC0-RPG-SFX/'
SMOL = K.OGA + 'bb - Smol Mechanisms (May 2021)/'
SLIDE = K.OGA + 'bb - Slide Whistle (Aug 2021)/'
FANS = K.OGA + 'bb - Fans and Drones (Jul 2021)/'
SWISH = K.OGA + 'Micro Pack - Organic Wooshes/'
PIPES = K.VCSL + 'Aerophones/Edge-blown Aerophones/'

STREAM = K.NPS + 'nri/avElement/nri-StreamMUWO.mp3'
CRICKET = K.NPS + 'nri/avElement/nri-Cricket.mp3'
OCEAN = K.NPS + 'nri/avElement/nri-OceanOlympicNP.mp3'
GULL = 'https://www.nps.gov/nps-audiovideo/audiovideo/588a7add-3839-4eb9-86f1-66cfd867224a.mp3'
DAWN = K.NPS + 'imr/avElement/yell-YELLDawnChorus.mp3'
MUDPOT = K.NPS + 'imr/avElement/yell-FountainPaintPot.mp3'
OWL = K.NPS + 'nri/avElement/nri-SpottedOwlYOSE.mp3'
ELK_CALF = K.NPS + 'imr/avElement/yell-YELLMJ23ElkCalf20051116.mp3'
WOLF = K.NPS + 'nri/avElement/nri-WolfDENA.mp3'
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
    'flute8': (PIPES + "Renaissance Organ/8'/RenOrgan_8foot_Room_{}_rr1.wav", 'C2 D2 E2 F#2 G#2 A#2 C3 D3 E3 F#3 G#3 A#3 C4 D4 E4 F#4 G#4 A#4 C5 D5 E5'),
    'flute4': (PIPES + "Renaissance Organ/4'/RenOrgan_4foot_Room_{}_rr1.wav", 'C2 D2 E2 F#2 G#2 A#2 C3 D3 E3 F#3 G#3 A#3 C4 D4 E4 F#4 G#4 A#4 C5 D5 E5'),
    'pipe': (PIPES + 'Pipe Organ/Loud/Rode_Man3Open_{}.wav', 'A1 C2 D#2 F#2 A2 C3 D#3 F#3 A3 C4 D#4 F#4 A4 C5 D#5 F#5 A5 C6'),
    'bowed': (STRUCK + 'Vibraphone/Bowed/Vibes_bowed_{}_rr1_Main.wav', 'A2 E3 G3 D4 A4 E5'),
    'fm': (K.VCSL + 'Electrophones/TX81Z/FM Piano/FMPiano_{}_vl2.wav', 'C2 E2 G#2 C3 E3 G#3 C4 E4 G#4 C5 E5 G#5 C6 E6 G#6 C7'),
}
# 好幾種樂器一起彈：(樂器, 高幾個半音, 幾分貝)。電鋼琴的檔名就是實際的音高，比別的多加一個八度才對得齊
LAYERS = {
    'fair': (('flute8', 0, 0), ('flute4', 0, -7), ('glock', 12, -8)),
    'crypt': (('pipe', 0, 0), ('pipe', -12, -5)),
    'orbit': (('fm', 12, 0), ('bowed', 0, -13)),
    'void': (('fm', 12, 0), ('fm', 0, -5), ('bowed', 0, -8)),
    'breeze': (('harp', 0, 0), ('marimba', 0, -7), ('glock', 12, -12)),
    'dusk': (('harp', 0, 0), ('bowed', 0, -11), ('chime', 12, -13)),
}
# 按著才有聲音的樂器，彈到下一個音為止；數字是慢慢出聲要幾秒
HELD = {'flute8': 0.012, 'flute4': 0.012, 'pipe': 0.02, 'fair': 0, 'crypt': 0}


def up(name, k):
    """往上 k 個半音是哪個音"""
    p = pitch(name) + k
    return list(STEPS)[p % 12] + str(p // 12)


def note(kind, name, sec=2.0):
    """彈一個音：拿最接近的錄音變速到那個音高"""
    if kind in LAYERS:
        return mix(*[(note(k, up(name, step), sec), 0, db) for k, step, db in LAYERS[kind]])
    path, have = TUNED[kind]
    want = pitch(name)
    best = min(have.split(), key=lambda h: abs(pitch(h) - want))
    x = cut(path.format(best))
    x = snap(speed(x, 2 ** ((want - pitch(best)) / 12)))[: int(sec * SR)]
    n = min(len(x), int(0.25 * sec * SR))
    if kind in HELD:
        rise = int(HELD[kind] * SR)
        x[:rise] *= np.linspace(0, 1, rise)
        x *= 10 ** (-7 * np.arange(len(x)) / SR / 20)       # 慢慢鬆開，不要一直一樣大聲
        n = min(n, int(0.06 * SR))
    x[len(x) - n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
    return x


def tune(kind, notes, *extra, sec=2.2, loud=-17.0, wet=-13, hall=1.1):
    """一小段旋律：(音, 第幾秒, 幾分貝)"""

    def lasts(at):
        later = [t for _, t, _ in notes if t > at + 0.05]
        return min(later) - at + 0.03 if later and kind in HELD else sec

    x = mix(*[(note(kind, n, lasts(at)), at, db) for n, at, db in notes], *extra)
    x = room(x, np.random.default_rng(5), hall, wet, 3800)
    return master(x, max(at for _, at, _ in notes) + sec, loud, tail=0.9, low=90)


def jingles(where, kind, home, shake=None, steps=(0, 4, 7, 12, 16, 19, 24), sad=(5, 3, -2), **echo):
    """一張地圖的六段短旋律。`home`：主音（音名）；`steps`：用哪幾個音（比主音高幾個半音），預設是大三和弦"""
    s0, s1, s2, s3, s4, s5, s6 = steps

    def more(at, db):
        return [(shake(), at, db)] if shake else []

    def play(notes, *extra, **k):
        return tune(kind, [(up(home, n), at, db) for n, at, db in notes], *extra, **k, **echo)

    def start(i, rng):
        return play([(7, 0, -3), (12, 0.16, 0)], sec=1.6, loud=-20)

    def win(i, rng):
        return play([(s0, 0, -3), (s1, 0.11, -2), (s2, 0.22, -1), (s3, 0.36, 0)], *more(0.36, -9), sec=2.0)

    def done(i, rng):
        return play([(s2, 0, -2), (s1, 0.17, -3), (s0, 0.34, -1)], sec=1.7, loud=-19)

    def fail(i, rng):
        return play([(sad[0], 0, -2), (sad[1], 0.22, -2), (sad[2], 0.46, 0)], sec=1.8, loud=-19)

    def ace(i, rng):
        run = [(k, 0.085 * n, -4 + 0.4 * n) for n, k in enumerate((s0, s1, s2, s3, s4, s5))]
        end = [(s3, 0.68, -2), (s4, 0.68, -3), (s5, 0.68, -3), (s6, 0.70, 0)]
        return play(run + end, *more(0.02, -8), *more(0.7, -6), sec=2.6)

    def final(i, rng):
        line = [(s0, 0, 0), (s2, 0, -3), (s3, 0.26, -1), (s2, 0.52, -3), (s4, 0.78, 0), (s3, 1.04, -2), (s5, 1.3, 0), (s6, 1.82, 0), (s3, 1.82, -2), (s1, 1.82, -4)]
        return play(line, *more(1.82, -7), sec=2.8)

    for make in (start, win, done, fail, ace, final):
        RECIPES[f'{where}_{make.__name__}-1'] = (make, 0, {})


jingles('frost', 'chime', 'C4', lambda: speed(cut(MISC2 + 'sleighbell1_shake1.wav'), 1.0)[: int(1.4 * SR)])
jingles('lantern', 'tranh', 'D#3', lambda: cut(STRUCK + 'Hand Bells, Nepalese/HB_2.wav')[: int(2.4 * SR)])
jingles('pirate', 'marimba', 'C4', lambda: cut(MISC2 + 'tamb2_rollFast.wav')[: int(1.2 * SR)])
jingles('toys', 'glock', 'C5', lambda: cut(STRUCK + 'Mark Trees/Legacy/windchimes_fastAsc1.wav')[: int(1.8 * SR)])
jingles('park', 'fair', 'F3', lambda: cut(MISC2 + 'tamb2_rollFast.wav')[: int(1.0 * SR)])
jingles('manor', 'crypt', 'D3', None, (0, 3, 7, 12, 15, 19, 24), (3, 2, 1), wet=-9, hall=2.0)
jingles('moon', 'orbit', 'A3', None, (0, 7, 14, 16, 19, 21, 24), wet=-10, hall=1.8)
jingles('abyss', 'void', 'E3', None, (0, 7, 10, 12, 15, 22, 24), (5, 3, 0), wet=-7, hall=2.4)
jingles('taiwan', 'breeze', 'D4', lambda: env(cut(MISC2 + 'tamb2_rollFast.wav')[: int(1.1 * SR)], (0, 0), (0.5, -3), (1.1, -40)), (0, 7, 9, 12, 16, 19, 24), (7, 4, 2))
jingles('islets', 'dusk', 'G3', lambda: cut(STRUCK + 'Mark Trees/Legacy/windchimes_fastAsc1.wav')[: int(1.8 * SR)], (0, 7, 9, 12, 16, 19, 24), (7, 4, 2), wet=-10, hall=1.6)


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


# ───────────────────────── 遊樂園 ─────────────────────────


def bed(sec, *layers):
    """環境音的底：好幾段錄音各自調好大小聲，左右聲道錯開。每一層是（左, 右, 幾分貝）"""
    n = int(sec * SR)
    left, right = np.zeros(n), np.zeros(n)
    for a, b, db in layers:
        g = 10 ** (db / 20)
        for side, x in ((left, a), (right, b)):
            x = np.tile(x, 1 + n // len(x))[:n]
            side += g * x / K.level(x, 3)
    return left, right


def put(track, x, at, gain):
    """把一聲放進聲道的第幾秒"""
    i = int(at * SR)
    x = x[: max(0, len(track) - i)]
    track[i: i + len(x)] += x * gain


def bleat(x, base, *, f0, sec, off, rate, ph, fm, drop, am, lag, sharp, f1, f2, f3, h2, h3):
    """把一段有音高的錄音捏成羊叫：喉嚨一開一合地抖（`rate` 赫茲），嘴巴張成「咩」的形狀（三個共振峰）。
    公有領域裡找不到羊的錄音；這幾組數字是用會認聲音的模型挑出來的，它有八九成把握聽到的是羊"""
    y = speed(x / np.abs(x).max(), f0 / base)
    n = int(sec * SR)
    a = int(off * max(0, len(y) - n))
    y = y[a: a + n]
    n = len(y)
    t = np.arange(n) / SR
    grow = np.clip(t / 0.12, 0, 1)
    shake = 2 * np.pi * np.cumsum(rate * (1 + 0.12 * np.sin(2 * np.pi * 1.3 * t + ph))) / SR
    pos = np.cumsum(1 + fm * np.sin(shake) * grow - drop * (t / t[-1]) ** 2 + 0.05 * np.exp(-(((t - 0.1) / 0.08) ** 2)))
    y = np.interp(pos / pos[-1] * (n - 1), np.arange(n), y)
    y = y * (1 - am * grow * (0.5 - 0.5 * np.cos(shake + lag)) ** sharp)
    fr = np.fft.rfftfreq(n, 1 / SR)
    mouth = 0.06 + sum(h * np.exp(-0.5 * ((fr - c) / w) ** 2) for c, w, h in ((f1, 160, 1.0), (f2, 260, h2), (f3, 420, h3)))
    return env(np.fft.irfft(np.fft.rfft(y) * mouth, n), (0, -26), (0.05, -3), (0.12, 0), (t[-1] * 0.7, -2), (t[-1], -34))


@sound(1, loop=9, stereo=True)
def park_air(i, rng):
    """晴天的遊樂園：鳥叫、微風，遠遠有遊樂設施低低的轉動聲"""
    a, b = (lp(hp(cut(DAWN, t, t + 10.6), 500), 5200, 1) for t in (8, 21))
    w1, w2 = (lp(cut(K.WIND, t, t + 10.6), 700, 1) for t in (337, 226))
    hum = lp(hp(cut(f'{SFX2}loop_machine_02.ogg'), 70), 330, 1)
    left, right = bed(10.6, (a, b, 0), (b, a, -9), (w1, w2, -8), (hum, speed(hum, 0.94), -15))
    return calm(loop(np.stack([left, right]), 9, 1.4), -30)


@sound(1)
def park_carousel(i, rng):
    """旋轉木馬的風琴：八小節的華爾滋，一輪剛好十二秒"""
    beat = 0.5
    tune_ = 'A3 C4 F4|E4:1.5 D4:.5 C4|A#3 D4 G4|F4:1.5 E4:.5 D4|C4 F4 A4|A#4:1.5 A4:.5 G4|F4 E4 G4|F4:2 .'
    bass = 'F2 D2 G2 C2 F2 A#2 C2 F2'.split()
    chords = 'A3+C4 A3+D4 A#3+D4 A#3+E4 A3+C4 A#3+D4 A#3+E4 A3+C4'.split()
    layers = []
    for bar, (line, low, pair) in enumerate(zip(tune_.split('|'), bass, chords)):
        at = bar * 3 * beat
        layers.append((note('flute8', low, beat * 0.9), at, -4))
        for k in (1, 2):
            layers += [(note('flute8', n, beat * 0.42), at + k * beat, -11) for n in pair.split('+')]
        for part in line.split():
            name, _, long = part.partition(':')
            long = float(long or 1)
            if name != '.':
                layers += [(note('flute8', name, long * beat * 0.95), at, -3), (note('flute4', name, long * beat * 0.95), at, -8), (note('glock', up(name, 12), 0.9), at, -9)]
            at += long * beat
    x = mix(*layers)
    t = np.arange(len(x)) / SR
    x = lp(x * (1 + 0.10 * np.sin(2 * np.pi * 5.6 * t)), 5200, 1)
    return master(room(x, rng, 0.9, -13, 2600), 12.25, -21, tail=0.25, low=90)


@sound(1)
def park_gate(i, rng):
    """小丑張開嘴巴：棘輪喀啦喀啦往上，滑哨跟著揚起來"""
    a = env(lp(speed(cut(STRUCK + 'Ratchet/Ratchet1_Crank_rr1_Mid.wav'), 0.9), 7000, 1), (0, -6), (0.1, 0), (0.75, -2), (0.95, -40))
    b = speed(cut(SLIDE + 'Quick Rise.wav'), 0.9)
    return master(mix((a, 0, 0), (lp(b, 4000, 1), 0.08, -8)), 1.0, -19, tail=0.25, low=150)


@sound(2)
def park_bite(i, rng):
    """小丑咬下來：木頭牙齒「啪」一聲"""
    x = mix(
        (damp(speed(snap(cut(f'{STRUCK}Slapstick/slapstick_rr{1 + i}.wav')), 0.8), 60), 0, -3),
        (damp(speed(snap(cut(f'{WOOD}wood_slam_0{(1, 3)[i]}.ogg')), 1.15), 110), 0, 0),
        (damp(speed(clave(i), 0.7), 40), 0.02, -7),
    )
    return master(lp(x, 7000, 1), 0.5, -17, tail=0.2, low=90)


@sound(1)
def park_claw(i, rng):
    """夾娃娃機：爪子「喀」地合起來，馬達嗡嗡地把它拉上去"""
    clicks = [(speed(snap(cut(f'{RPG}metalLatch.ogg')), 0.9 + 0.08 * k), 0.06 * k, -2 * k) for k in range(3)]
    whirr = cut(SMOL + 'Cable Coiler 3.wav')
    whirr = np.concatenate([speed(whirr, r) for r in (0.62, 0.66)])
    whirr = env(lp(whirr, 3600, 1), (0, -30), (0.12, 0), (1.5, -1), (2.0, -30))
    hum = np.tile(cut(f'{SFX2}loop_machine_02.ogg'), 2)
    hum = env(lp(speed(hum, 1.5), 1500, 1), (0, -30), (0.15, 0), (1.5, 0), (1.9, -36))
    return master(mix(*clicks, (whirr, 0.28, -7), (hum, 0.28, -4)), 2.3, -20, tail=0.4, low=90)


@sound(4)
def park_mole(i, rng):
    """地鼠冒出來：「啵」一聲，吱地叫一下"""
    a = snap(speed(cut(f'{PLOP}Airy {1 + i % 3}.wav'), (1.5, 1.7, 1.35, 1.6)[i]))
    b = snap(speed(cut(f"{BEING}cute_0{(7, 1, 6, 4)[i]}.ogg"), (1.7, 1.75, 1.8, 1.25)[i]))
    return master(mix((damp(a, 160), 0, 0), (lp(damp(b, 130), 5000, 1), 0.09, -7)), 0.42, -19, tail=0.18, low=180)


@sound(3)
def park_swing(i, rng):
    """空中飛人盪過去：一陣風，繩子嘎吱一聲"""
    a = speed(cut(f'{SWISH}Swish {(1, 3, 5)[i]}.wav'), 0.42)
    rope = speed(cut(f'{RPG}creak{1 + i}.ogg'), 0.8)
    return master(mix((lp(a, 2600, 1), 0, 0), (lp(rope, 3000, 1), 0.05, -9)), 0.95, -21, tail=0.4, low=120)


@sound(3)
def park_gallop(i, rng):
    """馬蹄踩在木屑上：喀噠噠"""
    layers = []
    for k, (at, db) in enumerate(((0, -3), (0.115, -5), (0.225, 0))):
        r = rng.uniform(0.94, 1.06)
        layers += [
            (damp(speed(clave(k + i, 1 + (k + i) % 3), 0.36 * r), 34), at, db - 2),
            (damp(speed(snap(cut(f'{HIT}impactSoft_medium_00{(k + i) % 5}.ogg')), 1.2 * r), 60), at, db),
        ]
    return master(lp(mix(*layers), 3200, 1), 0.5, -20, tail=0.15, low=90)


@sound(2)
def park_switch(i, rng):
    """轉轍器扳過去：鐵桿「喀——鏘」"""
    a = damp(speed(snap(cut(K.KIT + 'mechanical/mechanical-ratchet-heavy.wav')), 0.8), 200)
    b = speed(snap(cut(f'{WOOD}metal_slam_01.ogg')), (0.9, 0.84)[i])
    ring = damp(speed(snap(cut(f'{STRUCK}Anvil/Anvil_Hit{(3, 1)[i]}_v2_rr1_Mid.wav')), 0.5), 260)
    return master(room(mix((a, 0, -5), (b, 0.16, 0), (lp(ring, 4200, 1), 0.16, -10)), rng, 0.6, -17, 2600), 1.0, -17, tail=0.5, low=70)


@sound(2)
def park_bell(i, rng):
    """大力士：打到頂端的大鈴「噹——」"""
    x = mix(
        (speed(snap(cut(TUNED['bells'][0].format(('C5', 'D5')[i]))), 0.94), 0, 0),
        (damp(speed(snap(cut(f'{STRUCK}Anvil/Anvil_Hit{(2, 1)[i]}_v2_rr1_Mid.wav')), 0.7), 300), 0, -4),
        (damp(speed(snap(cut(f'{HIT}impactBell_heavy_00{i}.ogg')), 1.1), 500), 0, -6),
    )
    return master(room(x, rng, 1.0, -14, 4200), 2.8, -15, tail=1.4, low=130)


@sound(1, loop=4)
def park_train(i, rng):
    """雲霄飛車上坡的鏈條：止退齒喀、喀、喀"""
    n = int(5.2 * SR)
    hum = lp(np.tile(cut(f'{SFX2}loop_machine_02.ogg'), 4), 700, 1)[:n]
    x = 0.10 * hum / K.level(hum, 1)
    for k in range(int(5.2 / 0.25)):
        r = rng.uniform(0.96, 1.04) * (1.0, 0.93)[k % 2]
        c = mix((damp(speed(snap(cut(K.KIT + 'mechanical/mechanical-ratchet-heavy.wav')), 0.9 * r), 60), 0, 0), (damp(speed(snap(cut(f'{RPG}metalLatch.ogg')), 0.6 * r), 45), 0, -5))
        put(x, c / np.abs(c).max(), 0.02 + k * 0.25, 0.30 * (1.0, 0.8)[k % 2])
    return K.steady(loop(lp(x, 5200, 1), 4, 0.02), -25)


# ───────────────────────── 幽靈古堡 ─────────────────────────


@sound(1, loop=9, stereo=True)
def manor_air(i, rng):
    """夜裡的風呼呼地吹，貓頭鷹叫了幾聲，更遠的地方有狼"""
    w1, w2 = (lp(shelf(cut(K.WIND, t, t + 10.6), 250, -2), 900, 1) for t in (226, 337))
    c1, c2 = (lp(hp(cut(CRICKET, t, t + 10.6), 1500), 6000, 1) for t in (6, 13))
    left, right = bed(10.6, (w1, w2, 0), (w2, w1, -8), (c1, c2, -17))
    far = lambda x, dark: room(lp(hp(x, 250), dark, 1), rng, 2.2, -2, 1300)
    owl = far(cut(OWL, 0.2, 5.0), 1500)
    wolf = far(cut(WOLF, 0.2, 4.6), 1100)
    put(left, owl / K.level(owl), 1.7, 0.62)
    put(right, owl / K.level(owl), 1.71, 0.24)
    put(right, wolf / K.level(wolf), 5.3, 0.20)
    put(left, wolf / K.level(wolf), 5.32, 0.09)
    return calm(loop(np.stack([left, right]), 9, 1.4), -28)


def rusty(rng, sec, count, low, high):
    """生鏽的鉸鏈：一長串嘎吱聲"""
    layers = []
    for k in range(count):
        r = rng.uniform(low, high)
        layers.append((snap(speed(cut(f'{RPG}creak{1 + k % 3}.ogg'), r)), sec * k / count + rng.uniform(0, 0.05), -4 * rng.random()))
    return mix(*layers)


@sound(2)
def manor_gate(i, rng):
    """鐵門慢慢打開：鉸鏈嘎——地響"""
    x = mix((lp(rusty(rng, 1.0, 4, 0.55, 0.75), 4200, 1), 0, 0), (lp(speed(snap(cut(f'{WOOD}metal_open_01.ogg')), 0.7), 3800, 1), 0, -5))
    return master(room(x, rng, 1.3, -11, 2200), 2.0, -19, tail=0.9, low=110)


@sound(2)
def manor_clang(i, rng):
    """鐵門關上：鏘"""
    x = mix(
        (speed(snap(cut(f'{WOOD}metal_slam_01.ogg')), (0.75, 0.8)[i]), 0, 0),
        (damp(speed(snap(cut(f'{STRUCK}Brake Drum/BrakeDrum1_Hammer_v2_rr1_Mid.wav')), (0.42, 0.45)[i]), 420), 0, -5),
        (damp(speed(snap(cut(f'{OLD}chain_0{1 + i}.ogg')), 0.8), 200), 0.05, -12),
    )
    return master(room(lp(x, 5200, 1), rng, 1.5, -11, 2000), 1.9, -18, tail=1.0, low=70)


@sound(2)
def manor_ghost(i, rng):
    """鬼飄過去：「嗚——」地拉長，音高彎上去又掉下來"""
    n = int(2.4 * SR)
    t = np.arange(n) / SR
    x = cut(STRUCK + 'Vibraphone/Bowed/Vibes_bowed_A4_rr1_Main.wav', 2.2, 9.0)
    rate = (0.62, 0.55)[i] * 2 ** ((3.2 * np.sin(np.pi * np.minimum(1, t / 1.9)) + 0.45 * np.sin(2 * np.pi * 5.2 * t)) / 12)
    at = np.cumsum(rate)
    x = np.interp(at, np.arange(len(x)), x)
    air = lp(hp(cut(K.WIND, 337, 339.4), 400), 1600, 1)[:n]
    x = mix((x, 0, 0), (air, 0, -12))
    x = env(x, (0, -40), (0.45, 0), (1.3, 0), (2.35, -40))
    return master(room(x, rng, 1.8, -7, 2400), 3.0, -21, tail=1.0, low=150)


@sound(2)
def manor_stairs(i, rng):
    """樓梯自己轉過去：石頭磨石頭，最後「咚」一聲卡進去"""
    drag = cut(K.VSCO + 'Miscellania Raw/Misc 1/brick_scrape2.wav')
    drag = np.concatenate([speed(drag, r) for r in (0.8, 0.9)])
    drag = env(lp(hp(drag, 90), 1800, 1), (0, -24), (0.2, 0), (1.35, -1), (1.7, -36))
    x = mix((drag, 0, 0), (lp(rusty(rng, 1.2, 4, 0.45, 0.6), 2600, 1), 0.1, -7), (speed(snap(cut(f'{WOOD}wood_slam_03.ogg')), 0.62), 1.52, 1), (lp(speed(stone(i, rng), 0.45), 2000, 1), 1.52, -4))
    return master(room(x, rng, 1.4, -11, 1700), 2.6, -17, tail=0.9, low=60)


@sound(3)
def manor_axe(i, rng):
    """大斧頭盪過去：低低的一陣風，刀刃嗡地一聲"""
    a = speed(cut(f'{SWISH}Swish {(2, 4, 6)[i]}.wav'), 0.36)
    ring = damp(speed(cut(f'{KNIFE}Tap {1 + i % 2}.wav'), 0.72), 330)
    return master(room(mix((lp(a, 2200, 1), 0, 0), (lp(ring, 5200, 1), 0.10, -13)), rng, 0.9, -15, 1800), 1.25, -20, tail=0.6, low=80)


@sound(2)
def manor_shelf(i, rng):
    """會轉的書櫃：木頭嘎吱嘎吱，書跟著晃"""
    x = mix(
        (lp(rusty(rng, 1.1, 5, 0.6, 0.85), 2800, 1), 0, 0),
        (lp(damp(speed(snap(cut(f'{RPG}bookPlace{1 + i}.ogg')), 0.8), 200), 2400), 0.55, -4),
        (lp(np.tile(speed(cut(f'{LOOP}rolling.ogg'), 0.6), 3)[: int(1.4 * SR)], 500, 1), 0, -8),
    )
    return master(room(x, rng, 0.8, -15, 2200), 1.7, -21, tail=0.6, low=80)


@sound(2)
def manor_book(i, rng):
    """會飛的書：書頁像翅膀一樣拍"""
    layers = []
    for k in range(7):
        at = 0.27 * k + rng.uniform(0, 0.03)
        flap = env(snap(speed(cut(f'{RPG}cloth{1 + (k + i) % 4}.ogg'), rng.uniform(1.0, 1.15))), (0, -6), (0.05, 0), (0.2, -26))
        page = env(snap(speed(cut(f'{RPG}bookFlip{1 + (k + i) % 3}.ogg'), rng.uniform(0.75, 0.9))), (0, 0), (0.16, -24))
        fade = -abs(k - 2.5) * 1.6
        layers += [(hp(flap, 120), at, fade), (lp(page, 5200, 1), at + 0.02, fade - 6)]
    return master(room(mix(*layers), rng, 0.9, -15, 2400), 2.3, -20, tail=0.6, low=110)


@sound(2)
def manor_lid(i, rng):
    """風琴管的蓋子掀開：金屬「喀」，一股氣衝出來"""
    air = env(lp(hp(speed(cut(f'{SFX2}air_0{2 + i}.ogg'), 0.8), 300), 4200, 1), (0, -10), (0.08, 0), (0.45, -24))
    x = mix((damp(speed(snap(cut(f'{RPG}metalPot{1 + i}.ogg')), 1.05), 160), 0, 0), (damp(speed(snap(cut(f'{RPG}metalLatch.ogg')), 0.8), 60), 0, -3), (air, 0.04, -5))
    return master(room(x, rng, 1.2, -13, 2600), 1.3, -20, tail=0.7, low=110)


@sound(1)
def manor_note(i, rng):
    """教堂風琴的一根音管（最低的那個音，其他的在遊戲裡變速）"""
    x = mix((note('pipe', 'D3', 1.5), 0, 0), (note('pipe', 'D2', 1.5), 0, -4), (note('pipe', 'A3', 1.5), 0, -9))
    return master(room(env(x, (0, 0), (0.9, 0), (1.5, -14)), rng, 2.0, -9, 2800), 2.8, -16, tail=1.2, low=70)


@sound(3)
def manor_chain(i, rng):
    """吊燈盪過去：鐵鍊叮叮噹噹"""
    chain = speed(cut(f'{OLD}chain_0{1 + i}.ogg'), (0.62, 0.6, 0.7)[i])
    x = mix((lp(chain, 6000, 1), 0, 0), (lp(speed(cut(f'{RPG}creak{1 + i}.ogg'), 0.6), 2400, 1), 0.06, -4))
    return master(room(x, rng, 1.0, -14, 2400), 1.3, -21, tail=0.6, low=120)


@sound(2)
def manor_broom(i, rng):
    """魔法掃帚飛過去：呼——"""
    a = speed(cut(f'{SWISH}Twirl Smol {(1, 4)[i]}.wav'), 0.6)
    b = env(lp(hp(speed(cut(f'{SFX2}air_0{2 + i}.ogg'), 0.5), 250), 3600, 1), (0, -26), (0.4, 0), (1.1, -28))
    spark = env(hp(cut(STRUCK + 'Mark Trees/Legacy/windchimes_fastAsc1.wav')[: int(1.3 * SR)], 1500), (0, -10), (0.5, 0), (1.3, -30))
    return master(room(mix((lp(a, 4200, 1), 0, -2), (b, 0, 0), (spark, 0.05, -15)), rng, 1.0, -14, 2800), 1.7, -20, tail=0.7, low=120)


@sound(3)
def manor_bubble(i, rng):
    """大鍋冒泡：濃濃的湯「咕嘟」一聲"""
    x = mix(
        (speed(cut(f'{WET}bubble_0{1 + i % 2}.ogg'), (0.42, 0.5, 0.36)[i]), 0, 0),
        (speed(cut(f'{PLOP}Viscous {1 + i}.wav'), (0.5, 0.45, 0.55)[i]), 0.12, 0),
        (speed(cut(f'{PLOP}Airy {1 + i}.wav'), 0.6), 0.34, -5),
    )
    return master(lp(x, 3200, 1), 1.2, -18, tail=0.4, low=70)


@sound(1, loop=4)
def manor_stream(i, rng):
    """大鍋：底下的柴火劈啪，湯咕嚕咕嚕地滾"""
    n = int(5.2 * SR)
    boil = np.tile(speed(cut(f'{LOOP}water_boiling.ogg'), 0.72), 2)[:n]
    fire = cut(K.CRACKLE, 3, 3 + 5.2)[:n]
    fire = np.tanh(fire / K.level(fire, 3) * 0.6) * 1.6
    k = min(len(boil), len(fire))
    return K.steady(loop(lp(boil[:k] / K.level(boil, 3) + 0.42 * fire[:k], 5200, 1), 4, 0.6), -24)


# ───────────────────────── 月球基地 ─────────────────────────


@sound(1, loop=9, stereo=True)
def moon_air(i, rng):
    """太空衣裡面：通風的嗡嗡聲，很輕的長音，無線電偶爾沙一下"""
    vent = lp(hp(cut(FANS + 'Air Vent.wav', 0.5, 11.4), 70), 480, 1)
    vent2 = lp(hp(cut(FANS + 'Furnace Fan.wav', 0.5, 11.4), 70), 480, 1)
    n = int(10.6 * SR)

    def swell(name, a, b):
        """一個慢慢浮出來又退掉的長音，剛好九秒一輪"""
        x = note('bowed', name, 10.6)
        x = np.pad(x, (0, max(0, n - len(x))))[:n]
        t = np.arange(n) / SR
        return lp(x, 2600, 1) / K.level(x, 1) * (a + b * np.cos(2 * np.pi * t / 9))

    pad1, pad2 = swell('A2', 0.55, 0.35) + 0.6 * swell('E3', 0.5, -0.4), swell('E3', 0.5, -0.4) + 0.5 * swell('G3', 0.4, 0.3)
    left, right = bed(10.6, (vent, vent2, 0), (pad1, pad2, -6))
    radio = lp(hp(cut(K.KIT + 'digital/digital-radio.wav'), 500), 3000, 1)
    radio = env(radio, (0, -20), (0.1, 0), (0.7, -6), (1.2, -40))
    put(right, radio / K.level(radio), 6.2, 0.10)
    put(left, radio / K.level(radio), 6.2, 0.04)
    return calm(loop(np.stack([left, right]), 9, 1.5), -32)


@sound(2)
def moon_pound(i, rng):
    """月兔搗麻糬：木槌「咚」地敲下去，麻糬黏答答地噗一聲，風箱跟著噴氣"""
    x = mix(
        (damp(speed(snap(cut(K.GIANT + f'EthnicLargeMallet_hit_{("f", "ff")[i]}_1.wav')), 1.15), 260), 0, 0),
        (damp(speed(snap(cut(f'{WOOD}wood_hit_0{(1, 4)[i]}.ogg')), 0.7), 110), 0, -2),
        (env(lp(speed(cut(f'{PLOP}Viscous {1 + i}.wav'), 0.8), 4200, 1), (0, 0), (0.35, -4), (0.7, -30)), 0.03, -8),
        (env(lp(speed(cut(f'{SFX2}air_0{2 + i}.ogg'), 0.8), 3200, 1), (0, -6), (0.06, 0), (0.45, -30)), 0.06, -9),
    )
    return master(x, 0.95, -15, tail=0.45, low=55)


@sound(2)
def moon_airlock(i, rng):
    """氣密門：「嘶——」地洩氣，門板滑開，喀一聲到底"""
    hiss = cut(GEYSERS[i], 3.0, 4.6)
    hiss = env(hp(hiss, 1500), (0, -14), (0.05, 0), (0.5, -8), (1.35, -38))
    slide = env(lp(np.tile(speed(cut(f'{SFX2}loop_machine_02.ogg'), 1.25), 2)[: int(1.45 * SR)], 1400, 1), (0, -30), (0.15, 0), (1.25, 0), (1.45, -40))
    x = mix(
        (damp(speed(snap(cut(f'{WOOD}metal_slam_01.ogg')), 0.8), 200), 0, -2),
        (hiss, 0.02, -3), (slide, 0.05, -5),
        (damp(speed(snap(cut(K.KIT + 'mechanical/mechanical-latch-heavy.wav')), 0.7), 120), 1.42, -3),
    )
    return master(room(lp(x, 9000, 1), rng, 0.6, -17, 3000), 2.0, -18, tail=0.5, low=70)


@sound(1)
def moon_lift(i, rng):
    """太空電梯：喀一聲鎖好，馬達越轉越快、到頂再慢下來，叮"""
    n = int(4.9 * SR)
    a = np.tile(cut(f'{SCIFI}loop_machine_02.ogg'), 4)
    t = np.arange(n) / SR
    rate = 0.75 + 0.6 * np.sin(np.pi * np.clip(t / 4.6, 0, 1)) ** 1.5
    a = np.interp(np.cumsum(rate), np.arange(len(a)), lp(a, 9000))
    a = env(lp(a, 2400, 1), (0, -34), (0.5, -4), (2.0, 0), (4.0, -4), (4.7, -44))
    wind = env(lp(hp(cut(K.WIND, 337, 341.9), 250), 1800, 1)[:n], (0, -40), (1.6, 0), (3.0, 0), (4.6, -40))
    ding = damp(speed(snap(cut(f'{STRUCK}Glockenspiel/glock_medium_C6_01.wav')), 1.0), 420)
    x = mix((damp(speed(snap(cut(f'{WOOD}metal_slam_01.ogg')), 0.9), 160), 0, -3), (a, 0.05, 0), (wind, 0.05, -9), (ding, 4.62, -7), (speed(ding, 0.75), 4.80, -8))
    return master(x, 5.9, -20, tail=0.8, low=70)


@sound(2)
def moon_zap(i, rng):
    """電磁砲：電弧「啪滋」，砲管嗡地一震，球被甩出去"""
    arc = hp(speed(snap(cut(K.MISC + f'zap{(3, 8)[i]}.wav')), 0.85), 300)
    low = speed(snap(cut(K.KIT + 'booms-and-bass/boom-hit-strong.wav')), 1.35)
    ring = damp(speed(snap(cut(f'{STRUCK}Brake Drum/BrakeDrum1_Hammer_v2_rr1_Mid.wav')), 0.6), 380)
    fly = env(bend(lp(cut(f'{SFX2}air_0{2 + i}.ogg'), 5200, 1), 1.0, 0.45), (0, -6), (0.08, 0), (0.7, -30))
    x = mix((env(arc, (0, 0), (0.3, -8), (0.9, -34)), 0, 0), (low, 0, 0), (lp(ring, 4200, 1), 0, -9), (fly, 0.02, -4))
    return master(room(lp(x, 8500, 1), rng, 1.1, -15, 2600), 1.7, -15.5, tail=0.9, low=50)


@sound(2)
def moon_coil(i, rng):
    """球衝過電磁砲的一個線圈：「滋」一下（遊戲裡一個比一個高）"""
    arc = damp(hp(speed(snap(cut(K.MISC + f'zap{(4, 3)[i]}.wav')), 1.1), 500), 45)
    ping = damp(speed(snap(cut(f'{STRUCK}Glockenspiel/glock_medium_C6_01.wav')), 0.5), 110)
    return master(lp(mix((arc, 0, 0), (ping, 0, -3)), 8000, 1), 0.3, -19, tail=0.15, low=180)


# ───────────────────────── 黑洞邊緣 ─────────────────────────


@sound(1, loop=9, stereo=True)
def abyss_air(i, rng):
    """黑洞旁邊：低沉的轟鳴慢慢起伏，玻璃一樣的長音飄在上面"""
    n = int(10.6 * SR)
    deep = lp(np.tile(cut(f'{LOOP}ambient_01.ogg'), 2), 420, 1)[:n]
    wide = lp(np.tile(speed(cut(f'{LOOP}ambient_03.ogg'), 0.7), 2), 900, 1)[:n]
    t = np.arange(n) / SR

    def glass(name, at):
        x = note('bowed', name, 10.6)
        x = np.pad(x, (0, max(0, n - len(x))))[:n]
        return lp(x, 3200, 1) / K.level(x, 1) * (0.5 + 0.5 * np.cos(2 * np.pi * (t - at) / 9)) ** 1.5

    one, two = glass('E3', 1.5) + 0.7 * glass('F#3', 6.0), 0.8 * glass('B2', 4.0) + 0.6 * glass('D4', 7.5)
    wave = 1 + 0.35 * np.cos(2 * np.pi * t / 4.5)
    left, right = bed(10.6, (deep * wave, deep[::-1] * wave[::-1], 0), (wide, wide[::-1], -7), (one + 0.4 * two, two + 0.4 * one, -7))
    return calm(loop(np.stack([left, right]), 9, 1.5), -30)


def drop(rng, turn):
    """重力翻面：低音往下沉（`turn` = 1）或往上抬（-1），空氣跟著被抽走"""
    low = snap(cut(K.KIT + 'booms-and-bass/bass-sub-drop-medium.wav'))[: int(1.3 * SR)]
    ring = cut(K.VSCO + 'Miscellania Raw/Misc 1/vibraring1.wav')[: int(1.4 * SR)]
    air = cut(f'{SFX2}air_02.ogg')
    if turn > 0:
        low, ring, air = bend(low, 1.7, 0.9), bend(ring, 1.3, 0.55), bend(air, 0.9, 0.4)
        low, air = env(low, (0, 0), (0.7, -6), (1.2, -40)), env(air, (0, -8), (0.12, 0), (0.95, -36))
    else:
        low, ring, air = bend(low[::-1], 0.9, 1.9), bend(ring, 0.6, 1.5), bend(air[::-1], 0.4, 0.9)
        low, air = env(low, (0, -20), (0.45, 0), (0.7, -4), (1.1, -40)), env(air, (0, -30), (0.6, 0), (1.0, -36))
        ring = env(ring, (0, -6), (0.6, 0), (1.1, -30))
    x = mix((low, 0, 0), (lp(ring, 5000, 1), 0, -6), (lp(hp(air, 200), 5200, 1), 0, -5))
    return master(room(x, rng, 1.4, -10, 2600), 1.9, -17, tail=0.9, low=45)


@sound(1)
def abyss_rise(i, rng):
    """重力往上翻：球要掉到天花板上了"""
    return drop(rng, -1)


@sound(1)
def abyss_fall(i, rng):
    """重力翻回來"""
    return drop(rng, 1)


@sound(2)
def abyss_enter(i, rng):
    """滾進星門、掉進黑洞：聲音被吸進去，越來越高、越來越細"""
    a = cut(K.KIT + 'appear-and-vanish/appear-dissolve.wav')
    b = cut(f'{SCIFI}teleport_02.ogg')
    c = note('bowed', ('B3', 'E4')[i], 1.6)
    a = env(lp(bend(a, 0.9, 2.0), 7500, 1), (0, -4), (0.2, 0), (0.75, -34))
    b = env(bend(b, 1.3, 3.0), (0, 0), (0.55, 0), (0.8, -34))
    x = mix((a, 0, -3), (b, 0, 0), (env(bend(c, 0.7, 2.1), (0, -4), (0.4, 0), (0.75, -36)), 0, -3))
    return master(room(x, rng, 1.4, -10, 3200), 1.4, -17, tail=0.8, low=70)


@sound(2)
def abyss_leave(i, rng):
    """從星門出來：「啵」地彈回這個世界，尾巴亮晶晶的"""
    a = cut(K.KIT + 'appear-and-vanish/appear-materialise.wav')
    low = snap(cut(K.KIT + 'booms-and-bass/boom-hit-soft.wav'))
    pop = speed(snap(cut(f'{PLOP}Airy {1 + i}.wav')), 0.8)
    shine = env(hp(cut(STRUCK + 'Mark Trees/Legacy/windchimes_fastAsc1.wav')[: int(1.2 * SR)], 1500), (0, 0), (1.2, -30))
    x = mix((lp(bend(a[::-1], 1.2, 0.8), 7000, 1), 0, -5), (speed(low, 1.4), 0, 0), (pop, 0, -2), (shine, 0.04, -12))
    return master(room(x, rng, 1.4, -10, 3400), 1.6, -16, tail=0.9, low=55)


@sound(2)
def abyss_out(i, rng):
    """掉進太空：越掉越遠，聲音一路往下滑"""
    ring = cut(K.VSCO + f'Miscellania Raw/Misc 1/vibraring{1 + i}.wav')
    air = cut(f'{SFX2}air_0{2 + i}.ogg')
    x = mix((env(lp(bend(ring, 1.15, 0.35), 3600, 1), (0, -8), (0.12, 0), (1.5, -34)), 0, 0), (env(lp(bend(air, 0.9, 0.3), 3800, 1), (0, -8), (0.2, 0), (1.2, -36)), 0, -2))
    return master(room(x, rng, 1.8, -7, 2200), 2.2, -19, tail=1.2, low=70)


@sound(1, loop=4)
def abyss_motor(i, rng):
    """黑洞的吸積盤：低沉的漩渦一圈一圈地轉"""
    n = int(5.2 * SR)
    t = np.arange(n) / SR
    wind = np.tile(speed(cut(K.WIND, 226, 231.5), 0.6), 1)[:n]
    deep = np.tile(speed(cut(f'{SCIFI}loop_ambient_01.ogg'), 0.7), 2)[:n]
    whirl = 1 + 0.55 * np.cos(2 * np.pi * t / 2)                 # 四秒剛好轉兩圈
    x = lp(hp(wind, 60), 520, 1) / K.level(wind, 3) * whirl + 0.6 * lp(deep, 600, 1) / K.level(deep, 3)
    return K.steady(loop(x, 4, 0.8), -23)


# ───────────────────────── 環島 ─────────────────────────


@sound(1, loop=9, stereo=True)
def taiwan_air(i, rng):
    """晴天的中午：鳥叫、微微的風，遠遠有海浪"""
    a, b = (hp(cut(DAWN, t, t + 10.6), 900) for t in (4, 17))
    w = cut(OCEAN, 0.6)
    s1, s2 = (lp(np.concatenate([speed(w, r), w]), 1300, 1) for r in (0.86, 0.8))
    g1, g2 = (lp(hp(cut(K.WIND, t, t + 10.6), 120), 800, 1) for t in (337, 226))
    return calm(loop(np.stack(bed(10.6, (a, b, -3), (s1, s2, 0), (g1, g2, -4))), 9, 1.4), -30)


@sound(3)
def taiwan_panel(i, rng):
    """九宮格的板子被打掉：「啪」一聲，整片往後倒"""
    x = mix(
        (damp(speed(snap(cut(f'{HIT}impactPlank_medium_00{i}.ogg')), 0.95), 150), 0, 0),
        (damp(speed(chip(i), 0.62), 50), 0, -3),
        (damp(speed(snap(cut(f'{HIT}impactPlate_light_00{i}.ogg')), 0.72), 110), 0.002, -9),
        (speed(snap(cut(f'{WOOD}wood_falling_0{1 + i}.ogg')), 1.1)[: int(0.5 * SR)], 0.14, -8),
    )
    return master(room(x, rng, 0.4, -15, 3200), 0.8, -15, tail=0.35, low=90)


@sound(1)
def taiwan_chime(i, rng):
    """好消息的「叮」：鐵琴加一點木琴，遊戲裡照進度往上爬"""
    x = mix((note('glock', 'C5', 1.3), 0, 0), (damp(note('marimba', 'C5', 0.8), 260), 0, -5))
    return master(room(x, rng, 0.9, -14, 4200), 1.3, -18, tail=0.7, low=200)


@sound(3)
def taiwan_tile(i, rng):
    """比人還高的麻將牌倒在桌上：「啪！」桌子跟著悶悶地震一下"""
    r = 1 + rng.uniform(-0.04, 0.04)
    x = mix(
        (damp(speed(chip(i), 0.42 * r), 70), 0, 0),
        (damp(speed(snap(cut(f'{HIT}impactPlank_medium_00{i + 2}.ogg')), 0.6 * r), 120), 0, -3),
        (damp(speed(snap(cut(f'{HIT}impactWood_heavy_00{i}.ogg')), 0.7 * r), 200), 0, -1),
        (damp(lp(speed(snap(cut(K.KIT + 'impacts/impact-heavy-firm.wav')), 0.8 * r), 420, 1), 260), 0, -4),
    )
    return master(room(x, rng, 0.7, -13, 2600), 0.95, -13, tail=0.5, low=48)


@sound(5)
def taiwan_sheep(i, rng):
    """清境的綿羊被球碰到：「咩——」（貓叫、中提琴、小麋鹿的錄音捏出來的）"""
    url, a, b, base, p = (
        (f'{MEOW}12.wav', 0, None, 667, dict(f0=285.6, sec=0.686, off=0.713, rate=10.8, ph=5.127, fm=0.012, drop=0.114, am=0.773, lag=3.291, sharp=1.473, f1=1102, f2=1970, f3=3033, h2=1.503, h3=1.498)),
        (K.VSCO + 'Strings/Viola Section/susvib/ViolaEns_susvib_A3_v1_1.wav', 0.05, 3.0, 440, dict(f0=251.5, sec=0.878, off=0.717, rate=13.1, ph=1.725, fm=0.064, drop=0.004, am=0.983, lag=4.786, sharp=1.016, f1=802, f2=1986, f3=3781, h2=0.776, h3=1.143)),
        (f'{MEOW}13.wav', 0, None, 686, dict(f0=438.5, sec=0.835, off=0.288, rate=14.2, ph=0.177, fm=0.077, drop=0.053, am=0.965, lag=0.115, sharp=1.667, f1=458, f2=1891, f3=2902, h2=0.787, h3=1.254)),
        (f'{MEOW}9.wav', 0, None, 873, dict(f0=277.4, sec=0.858, off=0.77, rate=13.5, ph=3.459, fm=0.051, drop=0.035, am=0.463, lag=4.555, sharp=2.57, f1=1020, f2=2129, f3=3071, h2=0.892, h3=0.472)),
        (ELK_CALF, 0, None, 350, dict(f0=234.6, sec=1.168, off=0.77, rate=12.8, ph=2.589, fm=0.028, drop=0.048, am=0.844, lag=2.609, sharp=1.586, f1=483, f2=1195, f3=2841, h2=0.422, h3=0.993)),
    )[i]
    x = bleat(cut(url, a, b), base, **p)
    return master(room(x, rng, 0.35, -20, 3600), len(x) / SR + 0.15, -17, tail=0.2, low=140)


@sound(2)
def taiwan_block(i, rng):
    """大筊杯落在石板上：「叩」，再彈一下"""
    knock = mix(
        (damp(speed(clave(i), 0.46), 100), 0, 0),
        (damp(speed(snap(cut(f'{WOOD}wood_hit_0{4 + i}.ogg')), 0.72), 130), 0, -2),
        (damp(speed(snap(cut(f'{HIT}impactWood_heavy_00{i + 1}.ogg')), 0.85), 110), 0, -4),
    )
    x = mix((knock, 0, 0), (speed(knock, 1.12), 0.13, -8), (speed(knock, 1.2), 0.21, -14))
    return master(room(x, rng, 0.6, -13, 2600), 0.8, -15, tail=0.4, low=70)


@sound(1)
def taiwan_door(i, rng):
    """廟的中門打開：厚厚的門板推開，底下「咚」一聲"""
    x = mix(
        (lp(speed(cut(f'{RPG}doorOpen_2.ogg'), 0.72), 2600, 1), 0, 0),
        (lp(speed(cut(f'{WOOD}door_open_01.ogg'), 0.6), 2200, 1), 0.02, -6),
        (damp(speed(snap(cut(f'{HIT}impactWood_heavy_003.ogg')), 0.55), 260), 0.5, -2),
        (damp(lp(speed(snap(cut(K.KIT + 'impacts/impact-deep-soft.wav')), 0.9), 500, 1), 300), 0.5, -7),
    )
    return master(room(x, rng, 1.0, -12, 2200), 1.5, -16, tail=0.8, low=55)


@sound(2)
def taiwan_lily(i, rng):
    """睡蓮浮起來：一滴水，帶一個圓圓的音（遊戲裡一片一個音）"""
    x = mix(
        (damp(note('marimba', 'C4', 1.0), 420), 0, 0),
        (damp(note('tranh', 'C4', 0.9), 300), 0, -13),
        (speed(snap(cut(f'{WET}splash_{(5, 11)[i]:02d}.ogg')), 1.0), 0, -10),
    )
    return master(room(x, rng, 0.9, -13, 3200), 0.95, -20, tail=0.6, low=110)


@sound(1)
def taiwan_tiger(i, rng):
    """掉進老虎的嘴巴：喉嚨裡低低地吼一聲，咕嚕吞下去"""
    growl = lp(speed(cut(f'{BEING}grunt_01.ogg'), 0.8), 2800, 1)
    gulp = mix((speed(cut(f'{WET}bubble_01.ogg'), 0.62), 0, 0), (speed(cut(f'{WET}splash_14.ogg'), 0.55), 0.06, -4))
    x = mix((growl, 0, 0), (gulp, 0.3, -2), (damp(speed(snap(cut(f'{WOOD}wood_hit_08.ogg')), 0.7), 90), 0, -10))
    return master(room(x, rng, 0.9, -12, 1900), 1.7, -16, tail=0.8, low=60)


@sound(1)
def taiwan_leave(i, rng):
    """老虎把球吐出來：「吼——」"""
    roar = env(speed(cut(f'{BEING}monster_07.ogg'), 0.92), (0, 0), (0.75, -2), (1.2, -30))
    gust = env(speed(cut(f'{SFX2}air_03.ogg'), 0.7), (0, -8), (0.1, 0), (0.6, -28))
    return master(room(mix((roar, 0, 0), (gust, 0, -12)), rng, 0.9, -12, 2600), 1.7, -16, tail=0.8, low=90)


@sound(1)
def taiwan_gate(i, rng):
    """柵欄打開：馬達「嗡——」地往上抬，到頂「喀」一聲"""
    n = int(0.75 * SR)
    whirr = bend(lp(hp(np.tile(cut(f'{SFX2}loop_machine_02.ogg'), 3), 160), 2400, 1)[: int(1.4 * SR)], 1.25, 1.7)[:n]
    whirr = env(whirr / K.level(whirr, 0.4), (0, -30), (0.06, 0), (0.55, -1), (0.72, -40))
    x = mix((whirr * 0.25, 0, 0), (cut(K.KIT + 'mechanical/mechanical-latch-heavy.wav'), 0, -5), (cut(K.KIT + 'mechanical/mechanical-latch-light.wav'), 0.62, -3))
    return master(x, 0.95, -19, tail=0.25, low=110)


@sound(1)
def taiwan_shutter(i, rng):
    """測速照相：快門「喀嚓」，閃光燈「啵」一聲，後面是電容充電的細細高音"""
    t = np.arange(int(0.8 * SR)) / SR
    whine = env(np.sin(2 * np.pi * np.cumsum(4200 + 2600 * (1 - np.exp(-t * 3.0))) / SR), (0, -40), (0.12, -6), (0.5, -10), (0.8, -50))
    click = speed(cut(f'{WET}splash_06.ogg'), 1.0)                  # 名字叫水花，聽起來是快門
    x = mix((click, 0, 0), (damp(speed(click, 1.2), 60), 0.11, -3), (damp(hp(speed(chip(0), 1.5), 900), 40), 0.0, -8), (whine, 0.05, -34))
    return master(room(x, rng, 0.3, -19, 4200), 0.95, -15, tail=0.3, low=120)


@sound(3)
def taiwan_mow(i, rng):
    """球輾過去，一叢稻子倒下來：「唰」"""
    r = 1 + rng.uniform(-0.05, 0.05)
    a = (0.35, 1.1, 1.9)[i]
    straw = K.squash(hp(cut(K.OGA + 'Micro Pack - Paper Cutter/Paper Flutter 2.wav', a, a + 0.6), 700), 0.7)
    x = mix(
        (env(hp(speed(cut(f'{RPG}cloth3.ogg'), (1.0, 1.15, 0.9)[i]), 500), (0, -30), (0.08, 0), (0.35, -30)), 0, 0),
        (env(speed(straw, 1.25 * r), (0, -40), (0.09, 0), (0.2, -5), (0.42, -34)), 0, -5),
        (env(hp(speed(cut(f'{SWISH}Gentle Swish.wav'), (1.3, 1.5, 1.15)[i]), 900), (0, -30), (0.06, 0), (0.25, -30)), 0, -5),
    )
    return master(x, 0.45, -20, tail=0.2, low=160)


@sound(3)
def taiwan_skip(i, rng):
    """打水漂：扁扁地切過水面「啵」，水花落回去"""
    r = 1 + rng.uniform(-0.04, 0.04)
    x = mix(
        (speed(snap(cut(f'{WET}splash_{(3, 5, 12)[i]:02d}.ogg')), 1.1 * r), 0, 0),
        (speed(snap(cut(f'{WET}splash_{(9, 10, 9)[i]:02d}.ogg')), (1.0, 0.95, 1.1)[i]), 0, -2),
        (damp(note('marimba', 'G3', 0.5), 160), 0, -10),
    )
    return master(x, 0.7, -17, tail=0.4, low=100)


@sound(1, loop=5)
def taiwan_rocks(i, rng):
    """落石坡：大石頭咕隆咕隆地滾下來，偶爾掉幾顆碎石"""
    n = int(6.2 * SR)
    low = lp(np.tile(speed(cut(K.THUNDER, 2.0, 6.0), 1.1), 3), 260, 1)[:n]
    x = low / K.level(low, 1)
    for count, slow, fast, dark, gain in ((24, 0.20, 0.34, 520, 0.9), (16, 0.36, 0.55, 1300, 0.2)):
        track = np.zeros(n)
        for at in np.sort(rng.uniform(0, 5.6, count)):
            c = speed(cut(K.BREAK + str(rng.choice(K.ROCKS)) + '.ogg'), rng.uniform(slow, fast))
            put(track, lp(c / np.abs(c).max(), dark, 1), at, rng.uniform(0.3, 1.0))
        x = x + gain * track / K.level(track, 1)
    return K.steady(loop(K.squash(x, 0.4), 5, 0.7), -23)


@sound(1)
def taiwan_note(i, rng):
    """球撞到大理石樁：石頭「叩」一聲，帶一個像石琴的音（一根一個音）"""
    x = mix(
        (damp(note('marimba', 'C4', 1.2), 380), 0, 0),
        (damp(note('chime', 'C5', 1.0), 300), 0, -14),
        (damp(speed(snap(cut(f'{SFX2}stones_02.ogg')), 0.8), 34), 0, -4),
        (damp(speed(clave(1), 1.2), 30), 0, -8),
    )
    return master(room(x, rng, 0.8, -13, 3400), 1.1, -17, tail=0.6, low=110)


@sound(1, loop=6)
def taiwan_wheel(i, rng):
    """風車的葉片一片一片掃過去：「呼——呼——」"""
    n = int(7 * SR)
    wind = lp(hp(cut(K.WIND, 337, 344.1), 160), 1500, 1)[:n]
    t = np.arange(n) / SR
    sweep = (0.5 + 0.5 * np.cos(2 * np.pi * t / 1.5)) ** 3          # 六秒剛好掃過四片
    hum = lp(np.tile(speed(cut(f'{SFX2}loop_machine_02.ogg'), 0.7), 6), 300, 1)[:n]
    return K.steady(loop(wind / K.level(wind, 1) * (0.16 + sweep) + 0.12 * hum / K.level(hum, 1), 6, 0.4), -24)


@sound(1, loop=4)
def taiwan_motor(i, rng):
    """隧道頂上的風機、落山風：悶悶的一股氣流"""
    n = int(5.2 * SR)
    a, b = (speed(cut(K.WIND, t, t + 5.4), 1.0)[:n] for t in (226, 338))
    fan = lp(hp(np.tile(speed(cut(f'{SFX2}loop_machine_02.ogg'), 0.85), 6), 90), 700, 1)[:n]
    x = lp(hp(a, 110), 900, 1) / K.level(a, 1) + 0.6 * lp(hp(b, 300), 1800, 1) / K.level(b, 1) + 0.25 * fan / K.level(fan, 1)
    return K.steady(loop(x, 4, 0.8), -24)


@sound(1)
def taiwan_party(i, rng):
    """最後一洞進了：一串鞭炮，敲一聲鑼"""
    n = int(3.4 * SR)
    track = np.zeros(n)
    at = 0.0
    while at < 1.75:
        c = damp(speed(K.bang((6, 2, 9)[rng.integers(3)]), rng.uniform(1.9, 2.9)), 45)
        put(track, c / np.abs(c).max(), at, rng.uniform(0.35, 1.0))
        at += rng.uniform(0.028, 0.075)
    gong = env(cut(f'{STRUCK}Gong 1/gong_mf.wav')[: int(3.8 * SR)], (0, 0), (1.2, -4), (3.8, -34))
    pop = snap(cut(K.KIT + 'celebration/celebration-popper.wav'))
    x = mix((hp(track, 260), 0, -1), (gong, 0.05, -2), (pop, 1.85, 1), (cut(K.KIT + 'celebration/celebration-confetti.wav'), 1.95, -8))
    return master(room(x, rng, 1.1, -13, 2800), 4.0, -15, tail=1.6, low=70)


# ───────────────────────── 跳島（環島的後半場） ─────────────────────────


@sound(1, loop=9, stereo=True)
def islets_air(i, rng):
    """傍晚的海邊：浪慢慢來、慢慢退，蟲叫，遠遠有浮標的鐘"""
    w = cut(OCEAN, 0.6)
    s1, s2 = (lp(np.concatenate([speed(w, r), speed(w, 0.9)]), 2600, 1) for r in (0.78, 0.7))
    c1, c2 = (hp(cut(CRICKET, t, t + 10.6), 1500) for t in (6, 13))
    left, right = bed(10.6, (s1, s2, 0), (c1, c2, -15))
    buoy = room(lp(speed(snap(cut(TUNED['bells'][0].format('C5'))), 0.84)[: int(2.2 * SR)], 2600, 1), rng, 1.8, -4, 1800)
    for at, gain, pan in ((2.3, 0.11, 0.75), (3.5, 0.07, 0.7), (7.2, 0.08, 0.3)):
        put(left, buoy / K.level(buoy), at, gain * pan)
        put(right, buoy / K.level(buoy), at, gain * (1 - pan))
    return calm(loop(np.stack([left, right]), 9, 1.5), -28)


def surf(sec, *at):
    """浪的錄音，壓得比較平均"""
    w = np.concatenate([speed(cut(OCEAN, a), r) for a, r in at])
    w = K.squash(np.tile(w, 1 + int(sec * SR) // len(w))[: int(sec * SR)], 0.8)
    return w / K.level(w, 1)


@sound(1)
def islets_sea(i, rng):
    """海往兩邊分開：低低地「轟」，水嘩啦啦地往上掀"""
    rush = env(lp(surf(3.0, (0.6, 1.05), (2.0, 0.85)), 6200, 1), (0, -30), (0.3, -2), (0.7, 0), (1.4, -5), (2.8, -34))
    low = env(speed(cut(K.KIT + 'booms-and-bass/bass-rumble-long.wav'), 0.95)[: int(2.6 * SR)], (0, -20), (0.3, 0), (1.2, -8), (2.5, -40))
    splash = [(speed(cut(f'{WET}splash_{k:02d}.ogg'), rng.uniform(0.6, 0.85)), 0.16 + 0.17 * j, -8 - j) for j, k in enumerate((2, 11, 7, 12, 5, 14))]
    x = mix((rush * 0.5, 0, 0), (low / K.level(low, 0.4) * 0.2, 0, 0), *splash)
    return master(room(x, rng, 1.1, -14, 3000), 2.8, -15, tail=1.0, low=42)


@sound(1)
def islets_close(i, rng):
    """兩邊的水牆合起來：越來越響，「嘩——」地撞在一起"""
    build_ = env(lp(surf(1.3, (1.0, 0.9)), 2600, 1), (0, -34), (0.7, -8), (1.0, 0), (1.25, -14))
    crash = env(surf(2.4, (0.6, 1.15), (1.4, 0.95)), (0, -4), (0.06, 0), (0.6, -7), (2.3, -36))
    slam = speed(snap(cut(K.KIT + 'booms-and-bass/boom-hit-strong.wav')), 0.8)
    splash = [(speed(snap(cut(f'{WET}splash_{k:02d}.ogg')), r), 0.98 + 0.07 * j, -5) for j, (k, r) in enumerate(((14, 0.6), (2, 0.7), (10, 0.55), (12, 0.8)))]
    x = mix((build_ * 0.3, 0, 0), (crash * 0.42, 0.95, 0), (slam, 0.95, -6), *splash)
    return master(room(x, rng, 1.1, -14, 3000), 3.1, -14, tail=1.2, low=42)


@sound(1)
def islets_clam(i, rng):
    """大硨磲貝闔起來：厚厚的殼「喀」一聲，咕嘟"""
    shell = mix(
        (damp(speed(snap(cut(f'{SFX2}stones_02.ogg')), 0.5), 130), 0, 0),
        (damp(speed(clave(0), 0.38), 120), 0.004, -4),
        (damp(speed(snap(cut(f'{HIT}impactPlate_heavy_002.ogg')), 0.7), 150), 0, -8),
    )
    x = mix((lp(shell, 2200, 1), 0.02, 0), (speed(cut(f'{WET}bubble_01.ogg'), 0.6), 0.1, 0), (env(cut(f'{WET}loop_bubbles_1.ogg')[: int(0.9 * SR)], (0, -20), (0.3, 0), (0.85, -36)), 0.3, -3))
    return master(x, 1.3, -16, tail=0.4, low=60)


@sound(2)
def islets_bubble(i, rng):
    """一大串泡泡咕嚕咕嚕地衝上來"""
    a = (0.0, 2.6)[i]
    many = cut(f'{WET}loop_bubbles_02.ogg', a, a + 2.0)
    x = mix(
        (env(bend(many, 0.85, 1.5), (0, -6), (0.15, 0), (0.7, -4), (1.4, -34)), 0, 0),
        (bend(cut(f'{WET}bubble_01.ogg'), 0.7, 1.2), 0, 0),
        (env(cut(f'{WET}loop_bubbles_1.ogg', 0.4 + i, 1.8 + i), (0, -10), (0.3, 0), (1.35, -36)), 0.05, -2),
    )
    return master(x, 1.45, -17, tail=0.5, low=80)


@sound(2)
def islets_leave(i, rng):
    """大貝殼把球吐出水面"""
    air = env(speed(cut(f'{SFX2}air_0{2 + i}.ogg'), 0.8), (0, -8), (0.1, 0), (0.6, -28))
    x = mix((speed(cut(f'{PLOP}Airy {i + 1}.wav'), 1.0), 0, 0), (air, 0, -3), (speed(snap(cut(f'{WET}splash_{(14, 2)[i]:02d}.ogg')), 0.9), 0.12, -9))
    return master(x, 1.0, -17, tail=0.5, low=100)


@sound(1)
def islets_roar(i, rng):
    """風獅爺醒了：石頭喀喀地動一下，一聲獅吼，風跟著從嘴巴裡衝出來"""
    grind = env(lp(speed(cut(f'{OLD}stones_04.ogg'), 0.6), 1500, 1), (0, 0), (0.2, -6), (0.4, -40))
    voice = speed(cut(f'{BEING}monster_07.ogg'), 0.78)
    gust = env(lp(hp(cut(K.WIND, 226, 229.2), 200), 2200, 1), (0, -40), (0.9, -8), (1.6, 0), (3.1, -40))
    x = mix((grind, 0, -14), (voice, 0.1, 0), (lp(voice, 500, 1), 0.1, -2), (gust / K.level(gust, 1) * 0.05, 0.2, 0))
    return master(room(x, rng, 1.6, -13, 2300), 3.4, -13, tail=1.6, low=48)


@sound(1)
def islets_match(i, rng):
    """劃火柴：「嚓——轟」，接著燒起來"""
    grit = env(hp(noise(rng, 0.3), 2200), (0, -34), (0.04, -3), (0.13, 0), (0.22, -34))
    flare = env(speed(cut(f'{OLD}spell_fire_07.ogg'), 0.9), (0, -10), (0.08, 0), (0.7, -30))
    burn = K.squash(cut(K.CRACKLE, 9, 10.4), 0.5)
    burn = env(burn / K.level(burn, 0.4), (0, -20), (0.15, 0), (0.6, -5), (1.25, -34))
    x = mix((grit * 0.25, 0, -4), (flare, 0.12, 0), (burn * 0.22, 0.14, 0))
    return master(x, 1.4, -17, tail=0.5, low=120)


@sound(3)
def islets_fizz(i, rng):
    """引線燒著：「嘶嘶」（遊戲裡一秒接四段，前後各淡一點就連成一片）"""
    t = (3.0, 9.4, 15.2)[i]
    spark = hp(speed(cut(K.CRACKLE, t, t + 1.0), 1.5), 2200)[: int(0.44 * SR)]
    hiss = hp(cut(K.FUMAROLE, 4 + i, 4.44 + i), 3000)[: len(spark)]
    x = K.pops(spark / K.level(spark, 0.2), 0.7) + 0.55 * hiss[: len(spark)] / K.level(hiss, 0.2)
    x = env(x, (0, -40), (0.09, 0), (0.33, 0), (0.43, -40))
    return master(x, 0.44, -22, tail=0.02, low=900)


@sound(1, loop=4)
def islets_wind(i, rng):
    """海峽上的風：低低的「呼——」，一陣大一陣小"""
    n = int(5.2 * SR)
    t = np.arange(n) / SR
    a, b = (cut(K.WIND, s, s + 5.4)[:n] for s in (228, 339))
    puff = 1 + 0.35 * np.cos(2 * np.pi * t / 2)                     # 四秒剛好兩陣
    x = bell_eq(lp(hp(a, 120), 1400, 1), 420, 7, 0.6) / K.level(a, 1) * puff + 0.4 * lp(hp(b, 700), 3000, 1) / K.level(b, 1)
    return K.steady(loop(x, 4, 0.7), -23)


@sound(1, loop=4)
def islets_stream(i, rng):
    """水牆旁邊：一整片水一直在翻"""
    n = int(5.2 * SR)
    s = cut(STREAM)
    b = np.tile(np.concatenate([s, speed(s, 0.9)]), 2)[:n]
    return K.steady(loop(lp(hp(surf(5.2, (0.6, 1.0), (0.6, 0.9)), 90), 3800, 1) + 0.4 * hp(b, 500) / K.level(b, 1), 4, 0.8), -22)


@sound(2)
def islets_launch(i, rng):
    """煙火升空：砲筒「砰」一聲，咻地拉上去"""
    thump = lp(speed(K.gun((2, 4)[i]), 0.9), 900, 1)[: int(0.5 * SR)]
    t = np.arange(int(1.15 * SR)) / SR
    tone = np.sin(2 * np.pi * np.cumsum((2350 - 620 * t) * (1 + 0.006 * np.sin(2 * np.pi * 27 * t))) / SR)
    air = bend(hp(cut(K.WIND, 338 + i, 340.4 + i), 900), 1.5, 0.95)[: len(t)]
    whistle = env(tone, (0, -30), (0.12, -8), (0.7, 0), (1.1, -34))
    x = mix((thump, 0, 0), (whistle, 0.04, -8), (env(air, (0, -24), (0.2, -2), (0.8, 0), (1.12, -34)), 0.04, -11))
    return master(room(x, rng, 1.2, -9, 2600), 1.5, -20, tail=0.5, low=60)


@sound(4)
def islets_firework(i, rng):
    """煙火炸開：低低的「碰」，接著一片劈哩啪啦，回聲從海面上傳回來"""
    low = speed(snap(cut(K.KIT + f'booms-and-bass/boom-hit-{("soft", "strong")[i % 2]}.wav')), (0.95, 1.05, 0.82, 1.15)[i])
    shot = lp(speed(K.gun((4, 5, 2, 5)[i]), (0.8, 0.9, 0.85, 1.0)[i]), 1600, 1)
    a = (3.0, 9.0, 15.0, 21.0)[i]
    crackle = K.pops(hp(cut(K.CRACKLE, a, a + 2.2), 1800), 1.2)
    crackle = env(speed(crackle, 1.25), (0, -40), (0.12, -8), (0.35, 0), (1.0, -5), (1.7, -36))
    x = mix((low, 0, 0), (shot, 0, -2), (lp(speed(shot, 0.8), 700, 1), 0.34, -13), (crackle, 0.05, (-2, 0, -5, 1)[i]))
    return master(room(x, rng, 2.0, -9, 1500), 2.8, -13, tail=1.6, low=42)


@sound(1)
def islets_party(i, rng):
    """最後一洞進了：岸上的人一起拍手叫好"""
    clap_ = cut(K.KIT + 'celebration/celebration-applause-big.wav')[: int(3.6 * SR)]
    chimes = cut(STRUCK + 'Mark Trees/Legacy/windchimes_fastAsc1.wav')[: int(2.0 * SR)]
    return master(mix((clap_, 0.1, 0), (chimes, 0, -7)), 3.6, -19, tail=1.4, low=120)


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
