"""壁爐、老電視、煎培根的聲音：把公有領域和 CC0 的錄音剪開、變速、疊在一起，做成 src/tools/<工具>/sfx/*.mp3。

    python scripts/calm/sounds.py                 全部重做
    python scripts/calm/sounds.py fireplace/pop   只做這個開頭的

需要 numpy 和 ffmpeg。處理聲音的工具、來源的網址和授權都在 raid-sfx.py，原始錄音也放在同一個暫存資料夾。
檔名是「種類-編號」：同一種有好幾個版本，輪流播（`kit/scene/sound.ts`）；循環的前後各多 0.25 秒。
"""
import importlib
import pathlib
import subprocess
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import numpy as np

K = importlib.import_module('raid-sfx')
SR = K.SR
cut, snap, env, mix, speed = K.cut, K.snap, K.env, K.mix, K.speed
hp, lp, shelf, master, loop, room, steady, level = K.hp, K.lp, K.shelf, K.master, K.loop, K.room, K.steady, K.level
TOOLS = K.ROOT / 'src/tools'

HIT = K.OGA + 'kenney_impactsounds/Audio/'
RPG = K.OGA + 'kenney_rpgaudio/Audio/'
WOOD = K.OGA + '100-CC0-wood-metal-SFX/'
SFX = K.OGA + '100-CC0-SFX/'
SFX2 = K.OGA + '100-cc0-sfx-2/sfx100v2_'
KNIFE = K.OGA + 'Micro Pack - Kitchen Knives/Big Knife - '
LOOPS = K.OGA + '30-cc0-sfx-loops/'
STREAM = K.NPS + 'nri/avElement/nri-StreamMUWO.mp3'

RECIPES = {}


def sound(tool, count, **options):
    """登記一種聲音，count 是做幾個版本"""

    def add(make):
        kind = make.__name__.split('_')[-1]
        for i in range(count):
            RECIPES[f'{tool}/{kind}-{i + 1}'] = (make, i, options)
        return make

    return add


def damp(x, ms):
    """讓聲音照 ms 毫秒掉 20 dB 的速度收掉"""
    return x * 10 ** (-np.arange(len(x)) / SR * 1000 / ms)


def spikes(x, count, gap=0.25, width=0.18):
    """錄音裡最響的幾下劈啪，照大小排；`gap` 秒內只算一個"""
    e = np.abs(hp(x, 900))
    found, e = [], e.copy()
    while len(found) < count and e.max() > 0:
        i = int(np.argmax(e))
        found.append(i)
        e[max(0, i - int(gap * SR)): i + int(gap * SR)] = 0
    return [x[max(0, i - 60): i + int(width * SR)] for i in found]


def join(parts, n, fade=0.6):
    """一段接一段，接的地方互相淡進淡出，聽不出接縫"""
    f = int(fade * SR)
    ramp = np.sqrt(np.linspace(0, 1, f))
    out = np.array(parts[0], float)
    for p in parts[1:]:
        out[-f:] = out[-f:] * ramp[::-1] + p[:f] * ramp
        out = np.concatenate([out, p[f:]])
    return out[:n]


def noise(n, rng):
    return rng.standard_normal(n)


# ───────────────────────── 壁爐 ─────────────────────────


@sound('fireplace', 1, stereo=True)
def fire_burn(i, rng):
    """柴火一直燒：細細的劈啪加上低低的呼呼聲。左右耳用不同的段落，才有寬度"""
    n = int(13.5 * SR)

    def side(a, b):
        x = join([cut(K.CRACKLE, a, a + 7.2), cut(K.CRACKLE, b, b + 7.2)], n)
        x = hp(x, 160)
        # 太尖的爆聲壓下來：響的那幾下另外跟著畫面的火星播
        return np.tanh(x / level(x, 3) * 0.55) * 1.7

    # 太低的收掉，戴耳機才不會悶
    low = hp(lp(join([cut(K.WILDFIRE, 20.5, 28)] * 2, n), 420, 1), 60)
    low = low / level(low, 3)
    a, b = side(3, 14), side(20, 9)
    return steady(loop(np.stack([a + 0.35 * b + 0.75 * low, b + 0.35 * a + 0.75 * np.roll(low, SR)]), 12, 1.2), -24)


@sound('fireplace', 6)
def fire_pop(i, rng):
    """木柴裡的水氣爆開"""
    x = spikes(cut(K.CRACKLE, 0, 40), 6, 0.6, 0.22)[i]
    x = damp(hp(snap(x), 260), 90)
    return master(room(x, rng, 0.35, -17, 3600), 0.5, -17, tail=0.3, low=120)


@sound('fireplace', 4)
def fire_thud(i, rng):
    """木柴掉在柴架上：木頭「叩」、鐵架悶悶地響一下"""
    x = mix(
        (damp(speed(snap(cut(f'{HIT}impactWood_medium_00{i}.ogg')), (0.78, 0.7, 0.84, 0.74)[i]), 150), 0, 0),
        (damp(speed(snap(cut(f'{WOOD}wood_hit_0{(1, 4, 6, 8)[i]}.ogg')), 0.62), 130), 0.006, -3),
        (lp(damp(speed(snap(cut(f'{HIT}impactMetal_light_00{i}.ogg')), 0.55), 200), 2400, 1), 0.01, -11),
        (damp(speed(snap(cut(f'{HIT}impactWood_light_00{i}.ogg')), 0.8), 70), 0.085 + 0.02 * i, -9),
    )
    return master(room(lp(x, 5200, 1), rng, 0.5, -15, 2200), 0.9, -17, tail=0.5, low=55)


@sound('fireplace', 3)
def fire_grab(i, rng):
    """從旁邊那疊抽一根出來：木頭互相刮、輕輕碰"""
    rub = env(lp(hp(speed(cut(f'{WOOD}wood_squeak_0{1 + i % 2}.ogg'), 0.7), 300), 3000, 1), (0, -14), (0.06, 0), (0.22, -20))
    x = mix((damp(speed(snap(cut(f'{HIT}impactWood_light_00{i + 1}.ogg')), 0.72), 80), 0, 0), (rub, 0.03, -10), (damp(speed(snap(cut(f'{HIT}impactWood_light_00{i}.ogg')), 0.9), 60), 0.13, -5))
    return master(room(x, rng, 0.4, -17, 2600), 0.6, -21, tail=0.3, low=110)


@sound('fireplace', 3)
def fire_snap(i, rng):
    """燒斷：啪的一聲裂開，碎炭嘩啦掉下去"""
    crack = damp(speed(snap(cut(f'{WOOD}wood_cracking_01.ogg')), (0.95, 0.8, 1.1)[i]), 260)
    pops = spikes(cut(K.CRACKLE, 0, 40), 12, 0.5, 0.16)
    x = mix((crack, 0, 0), *((damp(hp(pops[(3 * i + k) % 12], 300), 60) * 1.4, 0.05 + 0.055 * k + 0.02 * rng.random(), -5 - 1.4 * k) for k in range(8)),
            (damp(speed(snap(cut(f'{HIT}impactWood_medium_00{i}.ogg')), 0.6), 170), 0.16, -6))
    return master(room(x, rng, 0.5, -15, 2600), 1.1, -17, tail=0.5, low=70)


@sound('fireplace', 3)
def fire_fall(i, rng):
    """燒完的炭塌下去：沙沙的"""
    n = int(0.7 * SR)
    sand = env(lp(hp(noise(n, rng), 1200), 5200, 1) * np.abs(lp(noise(n, rng), 34, 1) * 30), (0, -18), (0.05, 0), (0.6, -34))
    pops = spikes(cut(K.CRACKLE, 0, 40), 12, 0.5, 0.12)
    x = mix((sand / np.abs(sand).max(), 0, -8), *((damp(pops[(5 * i + k) % 12] / np.abs(pops[(5 * i + k) % 12]).max(), 40), 0.03 + 0.08 * k * rng.random(), -6 - k) for k in range(5)))
    return master(room(x, rng, 0.4, -16, 2600), 0.8, -23, tail=0.4, low=150)


@sound('fireplace', 4)
def fire_poke(i, rng):
    """火鉗撥木柴：鐵碰木頭、炭火劈啪"""
    pops = spikes(cut(K.CRACKLE, 0, 40), 12, 0.5, 0.12)
    x = mix(
        (lp(damp(speed(snap(cut(f'{HIT}impactMetal_light_00{i}.ogg')), (1.1, 0.95, 1.2, 1.02)[i]), 90), 5200, 1), 0, -7),
        (damp(speed(snap(cut(f'{HIT}impactWood_light_00{i}.ogg')), 0.85), 70), 0.004, 0),
        *((damp(pops[(4 * i + k) % 12] / np.abs(pops[(4 * i + k) % 12]).max(), 45), 0.06 + 0.07 * k, -5 - 2 * k) for k in range(4)),
    )
    return master(room(x, rng, 0.45, -16, 3000), 0.7, -20, tail=0.35, low=120)


@sound('fireplace', 2)
def fire_whoosh(i, rng):
    """風箱往火裡吹：呼——火轟地旺起來"""
    air = lp(hp(speed(cut(f'{SFX2}air_0{1 + i}.ogg'), 0.55), 90), 2600, 1)
    roar = lp(cut(K.WILDFIRE, 21 + 2 * i, 23.4 + 2 * i), 700, 1)
    x = mix((env(air / level(air), (0, -20), (0.16, 0), (0.6, -6), (1.3, -34)), 0, 0), (env(roar / level(roar), (0, -30), (0.35, 0), (1.0, -8), (2.0, -34)), 0.05, 1))
    return master(room(x, rng, 0.5, -16, 2000), 1.9, -20, tail=0.8, low=50)


@sound('fireplace', 2)
def fire_match(i, rng):
    """劃火柴：「嚓」一下，然後呼地燒起來"""
    n = int(0.9 * SR)
    t = np.arange(n) / SR
    strike = env(hp(noise(n, rng), 2600) * (1 + 0.8 * np.sign(np.sin(t * (900 + 200 * i)))), (0, -20), (0.015, 0), (0.12, -4), (0.2, -40))
    flare = env(lp(hp(noise(n, rng), 500), 3400, 1), (0, -60), (0.12, -24), (0.24, 0), (0.5, -12), (0.9, -44))
    pops = spikes(cut(K.CRACKLE, 0, 40), 6, 0.5, 0.08)
    x = mix((strike / np.abs(strike).max(), 0, -3), (flare / np.abs(flare).max(), 0, 0), (damp(pops[i] / np.abs(pops[i]).max(), 30), 0.16, -8))
    return master(room(x, rng, 0.35, -18, 3600), 0.9, -21, tail=0.4, low=200)


@sound('fireplace', 1)
def fire_puff(i, rng):
    """吹熄蠟燭"""
    n = int(0.5 * SR)
    x = env(lp(hp(noise(n, rng), 260), 1500, 1), (0, -30), (0.07, 0), (0.22, -8), (0.5, -46))
    return master(room(x / np.abs(x).max(), rng, 0.3, -18, 2400), 0.5, -24, tail=0.25, low=150)


# ───────────────────────── 老電視 ─────────────────────────


def circle(sec, two=False):
    """一圈的帶子：尾音會繞回開頭，所以接得起來"""
    return np.zeros((2, int(sec * SR)) if two else int(sec * SR))


def put(tape, x, at, db=0.0):
    n = tape.shape[-1]
    i = (int(at * SR) + np.arange(len(x))) % n
    np.add.at(tape, i, x * 10 ** (db / 20))


def around(tape, loud, pad=0.25):
    """前後各多一小段一樣的，網頁循環播放時才不會喀一聲"""
    p = int(pad * SR)
    return steady(np.concatenate([tape[..., -p:], tape, tape[..., :p]], -1), loud)


def hz(note):
    """'C4' → 頻率；# 和 b 都可以"""
    step = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}[note[0]] + note.count('#') - note.count('b')
    return 440 * 2 ** ((step + 12 * (int(note[-1]) + 1) - 69) / 12)


def times(sec):
    return np.arange(int(sec * SR)) / SR


def piano(note, sec=1.8, bright=1.0):
    """電鋼琴：頻率調變"""
    f, t = hz(note), times(sec)
    tine = np.sin(2 * np.pi * f * 14 * t) * np.exp(-t * 26) * 0.35 * bright
    body = np.sin(2 * np.pi * f * t + 1.4 * bright * np.exp(-t * 3.5) * np.sin(2 * np.pi * f * t) + tine)
    return body * np.exp(-t * 1.7) * np.minimum(1, t / 0.004) * np.minimum(1, (sec - t) / 0.05)


def bass(note, sec=0.5):
    f, t = hz(note), times(sec)
    return np.tanh(1.6 * (np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t))) * np.exp(-t * 3.2) * np.minimum(1, t / 0.006) * np.minimum(1, (sec - t) / 0.04)


def chime(note, sec=2.6):
    """音樂盒的簧片：高音很快就沒了"""
    f, t = hz(note), times(sec)
    x = sum(a * np.sin(2 * np.pi * f * k * t) * np.exp(-t * d) for k, a, d in ((1, 1, 1.9), (2.0, 0.18, 3.2), (5.42, 0.22, 9), (8.9, 0.07, 18)))
    return x * np.minimum(1, t / 0.0015)


def lead(note, sec, bright=0.5):
    """八〇年代的合成器：兩個微微走音的鋸齒波"""
    f, t = hz(note), times(sec + 0.15)
    x = sum(2 * ((f * d * t) % 1) - 1 for d in (0.996, 1.004)) / 2
    x = lp(x, 900 + 2600 * bright, 1)
    return x * np.minimum(1, t / 0.012) * np.where(t < sec, 1, np.exp(-(t - sec) * 26))


def hiss(sec, rng, lo, hi, fall):
    t = times(sec)
    return lp(hp(rng.standard_normal(len(t)), lo), hi, 1) * np.exp(-t * fall)


@sound('tv', 1, q=6)
def tv_tune(i, rng):
    """檢驗圖：等節目開始的時候放的輕音樂"""
    beat, tape = 0.5, circle(16)
    chords = [('C', 'E4 G4 B4 D5'), ('A', 'E4 G4 A4 C5'), ('D', 'D4 F4 A4 C5'), ('G', 'D4 F4 G4 B4'), ('E', 'D4 G4 B4 D5'), ('A', 'C#4 E4 G4 A4'), ('D', 'D4 F4 A4 C5'), ('G', 'C4 F4 G4 B4')]
    for b, (root, notes) in enumerate(chords):
        at = b * 4 * beat
        for off, dB in ((0.0, -13), (1.5, -15), (3.0, -14)):
            for k, n in enumerate(notes.split()):
                put(tape, piano(n, 1.3, 0.7), at + off * beat + 0.006 * k, dB)
        for off, n in ((0, root + '2'), (1.5, root + '2'), (2, ('G' if root == 'C' else 'E' if root == 'A' else 'A' if root == 'D' else 'D') + '2'), (3.5, root + '2')):
            put(tape, bass(n), at + off * beat, -8)
        for k in range(8):
            put(tape, hiss(0.06, rng, 5000, 9000, 70), at + k * beat / 2, -27 if k % 2 else -31)
        for off in ((0, 1.5, 3) if b % 2 == 0 else (1, 2.5)):
            put(tape, hiss(0.03, rng, 1200, 3200, 160), at + off * beat, -19)
    tune = [('G5', 0, 1.5), ('E5', 1.5, 0.5), ('D5', 2, 1), ('B4', 3, 1), ('C5', 4, 2.5), ('E5', 6.5, 0.5), ('A5', 7, 1), ('F5', 8, 1.5), ('D5', 9.5, 0.5), ('C5', 10, 1), ('A4', 11, 1), ('B4', 12, 3),
            ('G5', 16, 1), ('F#5', 17, 0.5), ('G5', 17.5, 1.5), ('B5', 19, 1), ('A5', 20, 2), ('E5', 22, 1), ('C#5', 23, 1), ('D5', 24, 1.5), ('F5', 25.5, 0.5), ('A5', 26, 1), ('C6', 27, 1), ('B5', 28, 2), ('D5', 30, 1)]
    for n, at, long in tune:
        put(tape, piano(n, long * beat + 0.7, 1.0), at * beat + 0.01 * rng.random(), -8)
    return around(tape, -20)


@sound('tv', 1, q=6)
def tv_weather(i, rng):
    """全室天氣預報：節奏很快的合成器"""
    beat, tape = 0.46875, circle(15)
    chords = [('F', 'A4 C5 F5'), ('D', 'A4 D5 F5'), ('Bb', 'Bb4 D5 F5'), ('C', 'G4 C5 E5'), ('F', 'A4 C5 F5'), ('A', 'A4 C5 E5'), ('Bb', 'Bb4 D5 G5'), ('C', 'Bb4 C5 E5')]
    for b, (root, notes) in enumerate(chords):
        at, ns = b * 4 * beat, notes.split()
        for k in range(16):
            put(tape, lead(ns[(k * 2) % 3], beat / 4 * 0.8, 0.5), at + k * beat / 4, -19 if k % 4 else -16)
        for k in range(8):
            put(tape, bass(root + ('2' if k % 2 == 0 else '3'), 0.24), at + k * beat / 2, -8)
        for k in (0, 2):
            t = times(0.22)
            put(tape, np.sin(2 * np.pi * (52 * t + 26 * (1 - np.exp(-t * 34)) / 34 * 6)) * np.exp(-t * 16), at + k * beat, -5)
        for k in (1, 3):
            put(tape, hiss(0.2, rng, 900, 7000, 22), at + k * beat, -12)
        for k in range(8):
            put(tape, hiss(0.05, rng, 7000, 12000, 80), at + k * beat / 2, -24)
    tune = [('C5', 0, 1), ('F5', 1, 1), ('A5', 2, 1.5), ('G5', 3.5, 0.5), ('F5', 4, 3), ('D5', 8, 1), ('F5', 9, 1), ('Bb5', 10, 1.5), ('A5', 11.5, 0.5), ('G5', 12, 3), ('A5', 16, 1), ('C6', 17, 1), ('A5', 18, 1), ('F5', 19, 1), ('E5', 20, 2), ('C5', 22, 2), ('D5', 24, 1), ('F5', 25, 1), ('G5', 26, 1), ('Bb5', 27, 1), ('C6', 28, 3)]
    for n, at, long in tune:
        put(tape, lead(n, long * beat * 0.9, 0.9), at * beat, -11)
    return around(tape, -20)


@sound('tv', 1, q=6)
def tv_lullaby(i, rng):
    """收播：音樂盒的搖籃曲（布拉姆斯，作品 49 第 4 首，公有領域）"""
    beat = 0.72
    bars = ['G4:1.5 E4:.5 E4:1', 'G4:2 E4:.5 G4:.5', 'C5:1 B4:1.5 A4:.5', 'A4:1 G4:1 D4:.5 E4:.5', 'F4:1 D4:1 D4:.5 E4:.5', 'F4:2 D4:.5 F4:.5', 'B4:.5 A4:.5 G4:1 B4:1', 'C5:2 C4:.5 C4:.5',
            'C5:2 A4:.5 F4:.5', 'G4:2 E4:.5 C4:.5', 'F4:1 G4:1 A4:1', 'G4:2 C4:.5 C4:.5', 'C5:2 A4:.5 F4:.5', 'G4:2 E4:.5 C4:.5', 'F4:1 E4:1 D4:1', 'C4:2 E4:.5 E4:.5']
    under = ['C3 G3 E4', 'C3 G3 E4', 'C3 G3 E4', 'C3 E3 G3', 'G2 D3 B3', 'G2 D3 B3', 'G2 F3 B3', 'C3 G3 E4', 'F2 C3 A3', 'C3 G3 E4', 'G2 D3 B3', 'C3 G3 E4', 'F2 C3 A3', 'C3 G3 E4', 'G2 D3 B3', 'C3 G3 E4']
    tape = circle(48 * beat)
    up = lambda n: n[:-1] + str(int(n[-1]) + 1)
    at = 0.0
    for b, bar in enumerate(bars):
        for note in bar.split():
            n, long = note.split(':')
            put(tape, chime(up(n), 3.0), at * beat + 0.012 * rng.random(), -6)
            at += float(long)
        for k, n in enumerate(under[b].split()):
            put(tape, chime(up(n), 2.4), (b * 3 + k) * beat + 0.012 * rng.random(), -15)
    # 發條和梳齒的細碎聲
    for k in range(int(48 * 3)):
        put(tape, hiss(0.012, rng, 2500, 6000, 300), k * beat / 3 + 0.01 * rng.random(), -40)
    return around(tape, -22)


@sound('tv', 1, q=6)
def tv_saucer(i, rng):
    """老電影：特雷門琴、低低的弦樂、膠片的爆豆聲"""
    sec = 14
    tape = circle(sec)
    t = times(sec)
    line = [('E4', 0), ('E4', 1.2), ('C5', 2.2), ('B4', 4.0), ('A#4', 5.2), ('E5', 6.6), ('D#5', 8.4), ('G4', 9.8), ('F#4', 11.2), ('E4', 12.6), ('E4', 14)]
    f = np.interp(t, [b for _, b in line], [np.log2(hz(n)) for n, _ in line])
    # 滑音：音和音之間慢慢滑過去
    f = lp(np.tile(f - f.mean(), 3), 3.2, 1)[len(f): 2 * len(f)] + f.mean()
    f = 2 ** (f + 0.022 * np.sin(2 * np.pi * 6.0 * t) * (0.5 + 0.5 * np.sin(2 * np.pi * t / 7)))
    ph = 2 * np.pi * np.cumsum(f) / SR
    # 最後一圈的相位接回開頭
    ph *= np.round(ph[-1] / (2 * np.pi)) * 2 * np.pi / ph[-1]
    tape += (np.sin(ph) + 0.22 * np.sin(2 * ph) + 0.07 * np.sin(3 * ph)) * (0.65 + 0.35 * np.sin(2 * np.pi * t / 14 * 3 + 1)) * 0.5
    for n, a in (('E2', 0.30), ('B2', 0.2), ('E3', 0.13), ('F3', 0.10)):
        g = np.round(hz(n) * sec) / sec
        tape += a * lp(2 * ((g * t) % 1) - 1, 420, 1) * (0.7 + 0.3 * np.sin(2 * np.pi * t / 7 + a * 20))
    for _ in range(170):
        put(tape, hiss(0.006, rng, 1800, 8000, 700), rng.random() * sec, -14 - 16 * rng.random())
    tape += lp(rng.standard_normal(len(t)), 1800, 1) * 0.02 * (1 + 0.5 * np.sin(2 * np.pi * 24 * t))
    return around(tape, -21)


@sound('tv', 1, q=6)
def tv_train(i, rng):
    """夜車：輪子過鐵軌接縫的「喀噹、喀噹」，經過一個平交道"""
    sec, tape = 10, circle(10)
    n = len(tape)
    low = lp(rng.standard_normal(n + SR), 150, 2)[SR:] * 9
    tape += low * (0.85 + 0.15 * np.sin(2 * np.pi * np.arange(n) / n * 3))
    air = lp(hp(rng.standard_normal(n), 300), 1400, 1)
    tape += air * 0.055
    # 前後兩個轉向架，每個兩對輪子
    for k in range(8):
        for off, dB in ((0, 0), (0.12, -2), (0.66, -5), (0.78, -7)):
            hit = mix((lp(damp(speed(snap(cut(f'{HIT}impactMetal_heavy_00{k % 4}.ogg')), 0.62 + 0.03 * rng.random()), 70), 1900, 1), 0, -5), (lp(damp(speed(snap(cut(f'{HIT}impactPlank_medium_00{(k + 1) % 4}.ogg')), 0.45), 110), 420), 0, 0))
            put(tape, hit / np.abs(hit).max(), k * 1.25 + off + 0.006 * rng.random(), dB - 5)
    # 平交道的鈴：靠近高一點、過了低一點
    t = times(4.4)
    near = 1 / (1 + ((t - 2.1) * 1.5) ** 2)
    pitch = 1 - 0.055 * np.tanh((t - 2.1) * 2.2)
    clock_ = np.cumsum(pitch) / SR
    ring = np.zeros(len(t))
    for f, a, d in ((760, 1, 7), (1190, 0.6, 10), (2040, 0.4, 14), (3300, 0.2, 22)):
        ring += a * np.sin(2 * np.pi * f * clock_) * np.exp(-((clock_ * 5.2) % 1) / 5.2 * d)
    put(tape, ring * near ** 1.5, 5.0, -13)
    return around(tape, -21)


@sound('tv', 1, q=6)
def tv_fish(i, rng):
    """水族箱：打氣的泡泡和馬達"""
    x = cut(LOOPS + 'water_boiling.ogg')
    x = np.tile(x, int(11.2 * SR / len(x)) + 1)[: int(11.2 * SR)]
    x = lp(hp(x, 180), 2600, 1)
    n = np.arange(len(x)) / SR
    pop = K.OGA + '40-cc0-water-splash-slime-sfx/bubble_01.ogg'
    parts = [(x / level(x, 3), 0, -3), (np.sin(2 * np.pi * 120 * n) + 0.4 * np.sin(2 * np.pi * 240 * n), 0, -23)]
    parts += [(damp(speed(snap(cut(pop)), 0.7 + 0.9 * rng.random()), 120), rng.random() * 11, -2 - 9 * rng.random()) for _ in range(34)]
    return steady(loop(mix(*parts)[: int(11.2 * SR)], 10, 1.0), -22)


@sound('tv', 1, q=6)
def tv_secret(i, rng):
    """藏起來的頻道：短波收音機裡忽大忽小的訊號"""
    sec, tape = 12, circle(12)
    t = times(sec)
    for k in range(6):
        for off, n in ((0.0, 'E5'), (0.18, 'B5')):
            put(tape, np.sin(2 * np.pi * hz(n) * times(0.13)) * np.hanning(int(0.13 * SR)) ** 0.3, k * 2 + off, -12)
    for k, n in enumerate(('E4', 'G4', 'B4', 'E5', 'D5', 'B4', 'A4', 'G4')):
        put(tape, chime(n, 2.2), k * 1.5 + 0.75, -10)
    fade = 0.55 + 0.45 * np.sin(2 * np.pi * t / 6) * np.sin(2 * np.pi * t / 4 + 1)
    whine = np.sin(2 * np.pi * np.cumsum(1400 + 420 * np.sin(2 * np.pi * t / 12) + 60 * np.sin(2 * np.pi * t / 3)) / SR)
    tape = tape * (0.6 + 0.4 * fade) + whine * 0.012 + lp(hp(rng.standard_normal(len(t)), 500), 3200, 1) * 0.045 * (1.3 - fade)
    return around(tape, -23)


@sound('tv', 4)
def tv_clunk(i, rng):
    """轉頻道：很重的一聲「喀」"""
    x = mix(
        (damp(speed(snap(cut(f'{HIT}impactMetal_light_00{i}.ogg')), 0.8), 26), 0, -3),
        (damp(speed(snap(cut(f'{HIT}impactPlank_medium_00{i}.ogg')), 1.25), 30), 0.001, 0),
        (lp(damp(speed(snap(cut(f'{HIT}impactWood_medium_00{i}.ogg')), 0.75), 60), 700), 0.002, -3),
        (damp(speed(snap(cut(f'{HIT}impactMetal_light_00{(i + 2) % 4}.ogg')), 1.3), 14), 0.045 + 0.006 * i, -9),
    )
    return master(room(x, rng, 0.3, -19, 3000), 0.4, -17, tail=0.2, low=70)


@sound('tv', 1)
def tv_on(i, rng):
    """開電視：開關「叩」、映像管「嗡——」一聲、高壓電細細的劈啪"""
    t = times(1.6)
    hum = sum(a * np.sin(2 * np.pi * f * t) for f, a in ((60, 1), (120, 0.7), (180, 0.45), (300, 0.3), (420, 0.16))) * np.exp(-t * 3.4) * np.minimum(1, t / 0.012)
    fizz = hp(rng.standard_normal(len(t)), 3500) * np.exp(-((t - 0.32) / 0.22) ** 2) * (0.4 + 0.6 * (rng.random(len(t)) > 0.93))
    whistle = np.sin(2 * np.pi * 9800 * t) * 0.02 * np.minimum(1, t / 0.5) * np.minimum(1, (1.6 - t) / 0.4)
    x = mix((damp(speed(snap(cut(f'{HIT}impactPlank_medium_002.ogg')), 1.5), 24), 0, -4), (damp(snap(cut(f'{HIT}impactMetal_light_001.ogg')), 16), 0.002, -8), (np.tanh(hum * 1.4), 0.03, -4), (fizz, 0.03, -20), (whistle, 0.1, 0))
    return master(room(x, rng, 0.4, -17, 2400), 1.7, -18, tail=0.5, low=45)


@sound('tv', 1)
def tv_off(i, rng):
    """關電視：「叩」一聲，畫面縮掉的靜電"""
    t = times(0.5)
    fizz = hp(rng.standard_normal(len(t)), 2200) * np.exp(-t * 13) * (0.35 + 0.65 * (rng.random(len(t)) > 0.86))
    fall = np.sin(2 * np.pi * np.cumsum(180 + 900 * np.exp(-t * 16)) / SR) * np.exp(-t * 11)
    x = mix((damp(speed(snap(cut(f'{HIT}impactPlank_medium_003.ogg')), 1.4), 26), 0, 0), (fizz, 0.01, -13), (fall, 0.01, -12))
    return master(room(x, rng, 0.4, -17, 2600), 0.7, -19, tail=0.35, low=60)


@sound('tv', 3)
def tv_slap(i, rng):
    """拍電視：木殼「砰」，裡面的零件跟著抖"""
    t = times(0.5)
    shell = np.sin(2 * np.pi * (118 + 9 * i) * t) * np.exp(-t * 19) + 0.6 * np.sin(2 * np.pi * (203 + 14 * i) * t) * np.exp(-t * 28)
    palm = lp(damp(speed(snap(cut(f'{HIT}impactPunch_medium_00{i}.ogg')), 1.1), 45), 2800, 1)
    rattle = [(damp(speed(snap(cut(f'{HIT}impactMetal_light_00{(i + k) % 4}.ogg')), 1.5 + 0.3 * k), 14), 0.03 + 0.045 * k + 0.012 * rng.random(), -17 - 3 * k) for k in range(5)]
    x = mix((palm / np.abs(palm).max(), 0, 0), (shell, 0.001, -4), (damp(snap(cut(f'{HIT}impactPlank_medium_00{i}.ogg')), 50), 0, -6), *rattle, (lp(cut(f'{WOOD}metal_spring_0{1 + i % 2}.ogg', 0, 0.6), 3200, 1), 0.02, -20))
    return master(room(x, rng, 0.4, -16, 2400), 0.8, -15, tail=0.4, low=55)


@sound('tv', 3)
def tv_squeak(i, rng):
    """捏小鴨：吱——啾"""
    def reed(sec, f0, f1, f2):
        t = times(sec)
        f = np.interp(t / sec, [0, 0.35, 1], [f0, f1, f2]) * (1 + 0.012 * np.sin(2 * np.pi * 38 * t))
        ph = 2 * np.pi * np.cumsum(f) / SR
        x = sum(np.sin(k * ph) / k ** 0.8 for k in (1, 2, 3, 4)) + 0.35 * rng.standard_normal(len(t))
        x = hp(lp(x, 5200, 1), 700)
        return x * np.minimum(1, t / 0.012) * np.minimum(1, (sec - t) / 0.03)
    k = (1.0, 1.08, 0.94)[i]
    a, b = reed(0.13, 900 * k, 1500 * k, 1380 * k), reed(0.16, 1150 * k, 860 * k, 620 * k)
    x = mix((a, 0, 0), (b, 0.17, -6))
    return master(room(x, rng, 0.35, -17, 3600), 0.5, -20, tail=0.25, low=300)


@sound('tv', 2)
def tv_lamp(i, rng):
    """拉檯燈的繩子：喀、噠"""
    bit = lambda k, r, ms: damp(speed(snap(cut(f'{HIT}impactMetal_light_00{k}.ogg')), r), ms)
    x = mix((bit(i, 1.7, 12), 0, -3), (bit(i + 2, 1.35, 16), 0.075, 0), (damp(speed(snap(cut(f'{HIT}impactPlank_medium_00{i}.ogg')), 2.0), 14), 0.076, -8))
    return master(room(x, rng, 0.3, -18, 3600), 0.35, -21, tail=0.2, low=200)


@sound('tv', 2)
def tv_rod(i, rng):
    """碰到天線：細細的金屬管子「叮——嗡嗡嗡」"""
    t = times(0.9)
    x = sum(a * np.sin(2 * np.pi * f * (1 + 0.03 * i) * t) * np.exp(-t * d) for f, a, d in ((212, 0.5, 7), (590, 0.7, 9), (1160, 1, 12), (1920, 0.7, 16), (2870, 0.5, 24)))
    x = x * (1 + 0.4 * np.sin(2 * np.pi * 14 * t) * np.exp(-t * 5)) * np.minimum(1, t / 0.001)
    return master(room(mix((x, 0, 0), (damp(snap(cut(f'{HIT}impactMetal_light_00{i + 1}.ogg')), 9), 0, -9)), rng, 0.3, -18, 3600), 0.9, -25, tail=0.4, low=150)


# ───────────────────────── 輸出 ─────────────────────────


# ───────────────────────── 煎培根 ─────────────────────────


def grains(sec, rate, tone, ms, rng, tail=2.2, top=14):
    """很多很多細小的爆裂：水珠在熱油裡一顆一顆炸開。`rate` 一秒幾顆、`tone` 多高（Hz）、`ms` 一顆多長"""
    n, count = int(sec * SR), int(sec * rate)
    long = int(5 * ms[1] / 1000 * SR)
    out, t = np.zeros(n + long), np.arange(long) / SR
    at = rng.integers(0, n, count)
    f, d = (np.exp(rng.uniform(np.log(a), np.log(b), count)) for a, b in (tone, ms))
    a = np.minimum(rng.pareto(tail, count) + 0.12, top) * rng.choice([-1, 1], count)
    for k in range(0, count, 4000):
        k = slice(k, k + 4000)
        g = a[k, None] * np.exp(-t / d[k, None] * 1000) * np.sin(2 * np.pi * f[k, None] * t)
        np.add.at(out, at[k, None] + np.arange(long), g)
    return out[:n]


def frying(sec, rng, wet=1.0):
    """油鍋：細密的滋滋聲、水泡咕嚕咕嚕、偶爾啪一下。`wet` 是水分多不多"""
    n = int(sec * SR)
    fine = grains(sec, 2600 * wet + 500, (3600, 11000), (0.12, 0.5), rng)
    mid = grains(sec, 260 * wet + 160, (1700, 5200), (0.3, 1.1), rng, 1.9)
    pops = grains(sec, 7, (900, 2600), (0.8, 2.6), rng, 1.6, 9)
    glug = grains(sec, 70 * wet + 8, (380, 1100), (2.5, 7), rng, 3)
    air = lp(hp(noise(n, rng), 2600), 9000, 1)
    # 一陣大一陣小
    swell = 10 ** (np.interp(np.arange(n) / SR, np.arange(0, sec + 1, 0.45), rng.normal(0, 1.5, len(np.arange(0, sec + 1, 0.45)))) / 20)
    x = 1.0 * fine / level(fine, 3) + 0.62 * mid / level(mid, 3) + 0.34 * pops / level(pops, 3) + 0.30 * glug / level(glug, 3) + 0.42 * air / level(air, 3)
    return x * swell


@sound('bacon', 1, stereo=True)
def fry_sizzle(i, rng):
    """一直滋滋響：左右耳各一半不同的水珠，疊一點柴火錄音裡自然的劈啪"""
    sec = 13.4
    mid, a, b = frying(sec, rng), frying(sec, rng), frying(sec, rng)
    crackle = hp(np.concatenate([cut(K.CRACKLE, 3, 10), cut(K.CRACKLE, 14, 21)])[: int(sec * SR)], 1500)
    crackle = np.tanh(crackle / level(crackle, 3) * 0.6) * 0.45
    x = np.stack([mid * 0.7 + a * 0.6 + crackle, mid * 0.7 + b * 0.6 + np.roll(crackle, SR * 2) * 0.8])
    return steady(loop(x, 12, 1.0), -24)


@sound('bacon', 1)
def fry_flame(i, rng):
    """瓦斯火：低低的呼呼聲，火孔細細的嘶嘶聲"""
    n = int(7.2 * SR)
    # 手機的喇叭放不出太低的聲音
    roar = hp(lp(cut(K.WILDFIRE, 20.5, 28)[:n], 900, 1), 160)
    hiss = lp(hp(noise(n, rng), 700), 3200, 1) * (1 + 0.25 * np.interp(np.arange(n) / SR, np.arange(0, 8.2, 0.09), rng.normal(0, 1, len(np.arange(0, 8.2, 0.09)))))
    return steady(loop(0.8 * roar[:n] / level(roar, 3) + 0.5 * hiss / level(hiss, 3), 6, 0.8), -26)


def splash(sec, rng, *steps):
    x = frying(sec, rng)
    return env(x / level(x, 0.4), *steps)


@sound('bacon', 3)
def fry_drop(i, rng):
    """生培根碰到熱鍋：滋——！"""
    slap = lp(damp(speed(snap(cut(f'{HIT}impactPlank_medium_00{i}.ogg')), 0.62), 45), 900, 1)
    x = mix((splash(2.4, rng, (0, -26), (0.03, -4), (0.16, 0), (0.7, -5), (2.3, -30)), 0.012, 0), (slap / np.abs(slap).max(), 0, -4))
    return master(room(x, rng, 0.35, -20, 4200), 2.3, -16, tail=1.1, low=110)


@sound('bacon', 3)
def fry_flip(i, rng):
    """翻面：軟軟的「啪」，另一面又滋起來"""
    slap = lp(damp(speed(snap(cut(f'{WOOD}wood_hit_0{(5, 7, 2)[i]}.ogg')), 0.5), 38), 1500, 1)
    x = mix((splash(1.7, rng, (0, -22), (0.02, -2), (0.1, 0), (0.45, -7), (1.6, -32)), 0.008, 0), (slap / np.abs(slap).max(), 0, 0))
    return master(room(x, rng, 0.35, -20, 4200), 1.6, -17, tail=0.8, low=110)


@sound('bacon', 6)
def fry_pop(i, rng):
    """油爆一下"""
    one = spikes(cut(K.CRACKLE, 0, 40), 6, 0.6, 0.12)[i]
    fizz = grains(0.16, 420, (2600, 8000), (0.2, 0.8), rng)
    x = mix((damp(hp(one / np.abs(one).max(), 700), 26), 0, 0), (damp(fizz / np.abs(fizz).max(), 60), 0.004, -9))
    return master(room(x, rng, 0.25, -21, 5000), 0.3, -19, tail=0.18, low=400)


@sound('bacon', 3)
def fry_lift(i, rng):
    """筷子：兩根木頭輕輕「喀」一下"""
    tap = speed(snap(cut(f'{WOOD}wood_hit_0{(3, 6, 9)[i]}.ogg')), (2.5, 2.8, 2.65)[i])
    x = mix((damp(hp(tap, 700), 16), 0, 0), (damp(hp(speed(tap, 1.12), 700), 12), 0.045 + 0.012 * i, -6))
    return master(room(x, rng, 0.25, -20, 4200), 0.3, -22, tail=0.2, low=300)


@sound('bacon', 3)
def fry_plate(i, rng):
    """放到紙巾上：脆脆的「喀啦」，盤子輕輕響一下"""
    crisp = grains(0.3, 520, (1800, 7000), (0.3, 1.4), rng, 1.7)
    dish = damp(speed(snap(cut(f'{HIT}impactPlate_light_00{i}.ogg')), 1.1), 90)
    paper = env(lp(hp(noise(int(0.25 * SR), rng), 900), 5200, 1), (0, -10), (0.03, 0), (0.22, -34))
    x = mix((damp(crisp / np.abs(crisp).max(), 70), 0, 0), (dish / np.abs(dish).max(), 0.01, -9), (paper / np.abs(paper).max(), 0, -6))
    return master(room(x, rng, 0.4, -18, 3600), 0.7, -20, tail=0.35, low=160)


@sound('bacon', 3)
def fry_crunch(i, rng):
    """咬下去：喀滋、喀滋，越嚼越小聲"""
    parts = []
    at = 0.0
    for k in range(4):
        n = 0.11 + 0.03 * rng.random()
        bite = grains(n, 900 - 130 * k, (900, 5200), (0.5, 2.6), rng, 1.5)
        body = lp(damp(speed(snap(cut(f'{WOOD}wood_cracking_01.ogg')), 1.7 + 0.25 * k + 0.1 * i), 40), 3200, 1)
        parts += [(damp(bite / np.abs(bite).max(), 55), at, -2.6 * k), (body / np.abs(body).max(), at, -5 - 3 * k)]
        at += 0.25 + 0.05 * rng.random()
    # 在嘴巴裡聽起來悶一點
    return master(room(lp(mix(*parts), 6200, 1), rng, 0.2, -22, 2600), 1.35, -17, tail=0.3, low=140)


@sound('bacon', 2)
def fry_click(i, rng):
    """旋鈕轉過一格"""
    x = damp(speed(snap(cut(f'{SFX}spring_0{(3, 5)[i]}.ogg')), 2.2), 9)
    return master(room(hp(x, 600), rng, 0.2, -22, 4200), 0.16, -24, tail=0.1, low=400)


@sound('bacon', 2)
def fry_gas(i, rng):
    """點火：答、答、答，轟"""
    n = int(0.03 * SR)
    spark = damp(hp(noise(n, rng), 2500), 4)
    whoosh = hp(lp(cut(K.WILDFIRE, 21 + 2 * i, 22.6 + 2 * i), 1500, 1), 150)
    whoosh = env(whoosh / level(whoosh), (0, -40), (0.05, -3), (0.14, 0), (0.5, -10), (1.5, -40))
    x = mix(*((spark / np.abs(spark).max(), 0.085 * k, -5) for k in range(4)), (whoosh, 0.30, 0))
    return master(room(x, rng, 0.35, -18, 3000), 1.7, -20, tail=0.7, low=70)


def build(name):
    make, i, options = RECIPES[name]
    x = make(i, np.random.default_rng(zlib.crc32(name.encode())))
    data = np.clip(x if x.ndim == 1 else x.T, -1, 1).astype(np.float32).tobytes()
    tool, file = name.split('/')
    file = TOOLS / tool / 'sfx' / f'{file}.mp3'
    file.parent.mkdir(parents=True, exist_ok=True)
    channels = '1' if x.ndim == 1 else '2'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', channels, '-i', '-', '-ar', '44100', '-map_metadata', '-1', '-id3v2_version', '0', '-c:a', 'libmp3lame', '-q:a', str(options.get('q', 5 if options.get('stereo') else 4)), str(file)], input=data, check=True)
    return name, x.shape[-1] / SR, file.stat().st_size, 20 * np.log10(level(K.k_weight(x if x.ndim == 1 else x.mean(0)), 0.1) + 1e-9)


if __name__ == '__main__':
    wanted = [n for n in RECIPES if not sys.argv[1:] or any(n.startswith(a) for a in sys.argv[1:])]
    with ThreadPoolExecutor(6) as pool:
        done = list(pool.map(build, wanted))
    for name, sec, size, loud in done:
        print(f'{name:20} {sec:5.2f} 秒 {size / 1024:6.1f} KB {loud:6.1f} dB')
    print(f'{len(done)} 個檔案，{sum(d[2] for d in done) / 1024:.0f} KB')
