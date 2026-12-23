"""星穹討伐的音效：把公有領域和 CC0 的錄音剪開、變速、疊在一起，做成 src/games/raid/sfx/*.mp3。

只在要改音效時手動跑（在 frontend/）：

    python scripts/raid-sfx.py            全部重做
    python scripts/raid-sfx.py thunder    只做名字是這個開頭的

需要 numpy 和 ffmpeg。原始錄音（約 100 MB）第一次用到才下載，放在 node_modules/.cache/raid-sfx/，重跑不會再抓。
每個檔名是「種類-編號」：同一種有好幾個版本，遊戲裡輪流播（`sfx.ts`）。亂數的種子跟著檔名走，重做出來的內容一樣。
"""
import os
import pathlib
import subprocess
import sys
import threading
import urllib.parse
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np

SR = 48000
ROOT = pathlib.Path(__file__).resolve().parent.parent
# 兩個資料夾都可以用環境變數換掉：想先試聽再放進遊戲的時候
OUT = pathlib.Path(os.environ.get('RAID_SFX_OUT', ROOT / 'src/games/raid/sfx'))
CACHE = pathlib.Path(os.environ.get('RAID_SFX_CACHE', ROOT / 'node_modules/.cache/raid-sfx'))

# ───────────────────────── 來源 ─────────────────────────

# 美國國家公園管理局（NPS）的聲音庫：公有領域，希望註明出處
#   全國 https://www.nps.gov/subjects/sound/gallery.htm
#   黃石 https://www.nps.gov/yell/learn/photosmultimedia/soundlibrary.htm
#   洛磯山 https://www.nps.gov/romo/learn/photosmultimedia/soundlibrary.htm
# 這三頁都寫明是公有領域；標成跟 Acoustic Atlas 合作的那幾段權利不清楚，不要用
NPS = 'https://www.nps.gov/nps-audiovideo/legacy/mp3/'
# rubberduck（OpenGameArt）和 Kenney 的 CC0 音效包，這裡用的是收在一起的鏡像
OGA = 'https://raw.githubusercontent.com/lavenderdotpet/CC0-Public-Domain-Sounds/f2b6264f9ab89fabc266914c3654685d68c5a39b/'
# Versilian Studios 的兩套樂器取樣，CC0
VSCO = 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/440300901dfe9275fd84e0b7763af1f8443ae62e/'
VCSL = 'https://raw.githubusercontent.com/sgossner/VCSL/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/'
# wyzowl/sfx-kit，CC0
KIT = 'https://raw.githubusercontent.com/wyzowl/sfx-kit/92780e7ab0cdfb557497a988089c47f46e8c7412/sounds/'

BANG = OGA + '25-CC0-bang-sfx/'
BREAK = OGA + '75-cc0-breaking-falling-hit-sfx/bfh1_'
RPG = OGA + '80-CC0-RPG-SFX/'
BEAST = OGA + '80-CC0-creature-sfx-2/'
KENNEY = OGA + 'kenney_impactsounds/Audio/'
MISC = VSCO + 'Miscellania Raw/Misc 1/'
CYMBAL = VSCO + 'VSCO 1 Percussion/varMetal/Cymbals/susp/'
GIANT = VSCO + 'VSCO 1 Percussion/drums/other/ethnic/giant/mallet/'
STRUCK = VCSL + 'Idiophones/Struck Idiophones/'

THUNDER = NPS + 'nri/avElement/nri-Thunder.mp3'
MUSKET = NPS + 'nri/avElement/nri-MusketFireMIMA.mp3'
CANNON = NPS + 'nri/avElement/nri-cannon.mp3'
ALLIGATOR = NPS + 'nri/avElement/nri-AlligatorEVER1.mp3'
WILDFIRE = NPS + 'imr/avElement/yell-YELLMapleFire20160814T04ms3.mp3'
CRACKLE = NPS + 'imr/avElement/yell-YELLMapleFire20160814T12ms.mp3'
FUMAROLE = NPS + 'imr/avElement/yell-NorrisPorcelainBasinFumerole.mp3'
GROWLER = NPS + 'imr/avElement/yell-NorrisBlackGrowler.mp3'
GRIZZLY = NPS + 'imr/avElement/yell-YELLGrizzlyBearVocalizations20160520Android1.mp3'
BISON = NPS + 'imr/avElement/yell-YELLMM8K2005914Bison.mp3'
STORM = NPS + 'imr/avElement/romo-ThunderstormAmbientROMO6716SunriseSiteFinalwav.mp3'
WIND = NPS + 'imr/avElement/romo-TundraAmbientROMO6916MedicineBowTrailFinal1.mp3'


_locks = {}
_guard = threading.Lock()


def fetch(url):
    """抓下來放在暫存資料夾，回傳檔案路徑。好幾個聲音會同時要同一份錄音：一條執行緒下載，其他的等它"""
    file = CACHE / urllib.parse.unquote(url.split('://')[1]).replace('/', '_').replace(' ', '_').replace('#', 's')
    with _guard:
        lock = _locks.setdefault(url, threading.Lock())
    with lock:
        if not file.exists():
            CACHE.mkdir(parents=True, exist_ok=True)
            head, path = url.split('://', 1)
            request = urllib.request.Request(f'{head}://{urllib.parse.quote(path)}', headers={'User-Agent': 'Mozilla/5.0 (compatible; raid-sfx/1.0)'})
            with urllib.request.urlopen(request, timeout=120) as r:
                data = r.read()
            part = file.with_suffix(f'.{os.getpid()}.part')
            part.write_bytes(data)
            part.replace(file)
    return file


_loaded = {}


def decode(url, ch, *seek):
    raw = subprocess.run(['ffmpeg', '-v', 'error', *seek, '-i', str(fetch(url)), '-f', 'f32le', '-ac', str(ch), '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32).astype(np.float64)
    return x if ch == 1 else x.reshape(-1, ch).T


def cut(url, a=0.0, b=None, ch=1):
    """錄音的第 a 到 b 秒"""
    if fetch(url).stat().st_size > 8e6:
        # 半小時的雷雨只解要用的那幾秒
        x = decode(url, ch, '-ss', str(a), '-t', str(b - a))
    else:
        if (url, ch) not in _loaded:
            _loaded[url, ch] = decode(url, ch)
        x = _loaded[url, ch][..., int(a * SR): None if b is None else int(b * SR)].copy()
    # 切口淡一下，免得有「喀」的一聲
    n = min(96, x.shape[-1] // 4)
    if n:
        ramp = np.linspace(0, 1, n)
        if a > 0:
            x[..., :n] *= ramp
        x[..., -n:] *= ramp[::-1]
    return x


# ───────────────────────── 處理 ─────────────────────────


def snap(x):
    """切掉敲下去之前的空白，疊在一起時每一層的重擊才對得齊"""
    loud = np.abs(x)
    i = max(0, int(np.argmax(loud > loud.max() * 0.25)) - SR // 1000)
    y = x[i:].copy()
    y[:24] *= np.linspace(0, 1, 24)
    return y


def pops(x, power=1.6):
    """只留下劈啪響、壓掉底噪：越大聲的地方留越多"""
    e = np.sqrt(np.convolve(x**2, np.ones(96) / 96, 'same')) + 1e-9
    return x * np.minimum(1, e / np.percentile(e, 99.5)) ** power


def conv(x, h):
    n = 1 << int(np.ceil(np.log2(x.shape[-1] + len(h))))
    return np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(h, n), n)[..., : x.shape[-1]]


def eq(x, gain):
    """照 gain(頻率) 調整頻率響應；最小相位，敲擊聲前面不會多出預響"""
    n = 16384
    f = np.fft.fftfreq(n, 1 / SR)
    g = np.maximum(gain(np.maximum(np.abs(f), 1.0)), 1e-4)
    c = np.fft.ifft(np.log(g)).real
    w = np.zeros(n)
    w[0] = w[n // 2] = 1
    w[1: n // 2] = 2
    return conv(x, np.fft.ifft(np.exp(np.fft.fft(c * w))).real)


def hp(x, fc, n=2):
    return eq(x, lambda f: 1 / np.sqrt(1 + (fc / f) ** (2 * n)))


def lp(x, fc, n=2):
    return eq(x, lambda f: 1 / np.sqrt(1 + (f / fc) ** (2 * n)))


def bell(x, fc, db, octaves=1.0):
    return eq(x, lambda f: 10 ** (db / 20 * np.exp(-((np.log2(f / fc) / octaves) ** 2))))


def shelf(x, fc, db):
    """fc 以上整個抬高 db"""
    g = 10 ** (db / 20)
    return eq(x, lambda f: np.sqrt((1 + (g * f / fc) ** 2) / (1 + (f / fc) ** 2)))


def speed(x, r):
    """像轉快、轉慢的唱盤：r 小於 1 又慢又低（把小石頭變成大石頭就靠它）"""
    pad = 2048
    y = np.concatenate([x, np.zeros(x.shape[:-1] + (pad,))], -1)
    n = round(y.shape[-1] / r)
    spec = np.fft.rfft(y)
    out = np.zeros(x.shape[:-1] + (n // 2 + 1,), complex)
    k = min(spec.shape[-1], out.shape[-1])
    out[..., :k] = spec[..., :k]
    return np.fft.irfft(out, n)[..., : round(x.shape[-1] / r)] * n / y.shape[-1]


def bend(x, start, end):
    """從 start 倍速滑到 end 倍速：音高往下掉或往上揚"""
    n = x.shape[-1]
    rate = np.geomspace(start, end, n)
    at = np.cumsum(rate)
    at = at[at < n - 1]
    return np.interp(at, np.arange(n), lp(x, 0.45 * SR / max(start, end, 1)))


def env(x, *points):
    """音量的走勢：(第幾秒, 幾分貝)，中間直線連起來"""
    t = np.arange(x.shape[-1]) / SR
    return x * 10 ** (np.interp(t, [p[0] for p in points], [p[1] for p in points]) / 20)


def peak(x):
    return np.abs(x).max() + 1e-12


def level(x, window=0.05):
    """最大聲的那 0.05 秒有多大聲"""
    n = int(window * SR)
    p = np.concatenate([[0], np.cumsum((x if x.ndim == 1 else x.mean(0)) ** 2)])
    if len(p) <= n:
        return np.sqrt(p[-1] / n) + 1e-12
    return np.sqrt((p[n:] - p[:-n]).max() / n) + 1e-12


def drive(x, db):
    """推到飽和：聲音變厚，尖峰壓下來才能更大聲"""
    g = 10 ** (db / 20)
    y = speed(x / peak(x), 0.5)
    return speed(np.tanh(y * g) / np.tanh(g), 2)[: x.shape[-1]]


def squash(x, amount=0.5, attack=0.004, release=0.12):
    """壓縮：小聲的地方抬起來，尾巴才聽得到。amount 0～1"""
    step = SR // 1000
    n = len(x) // step
    e = np.sqrt((x[: n * step].reshape(n, step) ** 2).mean(1)) + 1e-9
    up, down = np.exp(-0.001 / attack), np.exp(-0.001 / release)
    s, held = np.empty(n), e[0]
    for i, v in enumerate(e):
        k = up if v > held else down
        held = held * k + v * (1 - k)
        s[i] = held
    g = (np.maximum(s, s.max() * 0.02) / s.max()) ** -amount
    return x * np.interp(np.arange(len(x)) / step, np.arange(n) + 0.5, g)


def mix(*layers):
    """疊起來：(聲音, 第幾秒開始, 幾分貝)。每一層先調到一樣大聲，所以分貝數就是彼此的差距"""
    size = max(int(at * SR) + len(x) for x, at, _ in layers)
    out = np.zeros(size)
    for x, at, db in layers:
        i = int(at * SR)
        out[i: i + len(x)] += x / level(x) * 10 ** (db / 20)
    return out


def flutter(x, rng, hz=11, depth=0.6):
    """火焰、氣流的抖動：音量忽大忽小"""
    n = int(len(x) / SR * 200) + 2
    slow = np.interp(np.arange(len(x)) / SR * 200, np.arange(n), rng.standard_normal(n))
    slow = lp(slow, hz)
    return x * np.maximum(0.05, 1 + depth * slow / slow.std())


def noise(rng, sec):
    return rng.standard_normal(int(sec * SR))


def room(x, rng, sec, wet, dark=3000):
    """一間很大的石頭殿堂：後面拖一段越來越悶的尾巴"""
    n = int(sec * SR)
    t = np.arange(n) / SR
    h = lp(rng.standard_normal(n), dark, 1) * 10 ** (-3 * t / sec) * np.minimum(1, t / 0.02)
    y = np.concatenate([x, np.zeros(n)])
    w = conv(y, h)
    return y / level(y) + w / level(w) * 10 ** (wet / 20)


def k_weight(x):
    """人耳覺得多大聲（ITU-R BS.1770 的加權，近似）"""
    return eq(x, lambda f: (f ** 2 / (f ** 2 + 38.0 ** 2)) * np.sqrt((1 + (1.585 * f / 1500) ** 2) / (1 + (f / 1500) ** 2)))


def master(x, sec, loud=-13.0, tail=0.25, low=30):
    """收尾：切長度、淡出、調到一樣大聲（`loud`），尖峰不超過 -1 dB"""
    x = x[: int(sec * SR)]
    n = min(int(tail * SR), len(x))
    x = hp(x, low)
    x[len(x) - n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
    x = x / level(k_weight(x), 0.1) * 10 ** (loud / 20)
    top = 10 ** (-1 / 20)
    if peak(x) > top:
        # 超過的部分用軟的削平，最多吃 5 dB，再多就整個調小
        over = min(peak(x) / top, 10 ** (5 / 20))
        x = drive(x, 20 * np.log10(over) + 1) * top
    return x


def loop(x, sec, fade=0.6, pad=0.25):
    """剪成剛好 sec 秒、頭尾接得起來的一段；前後各多留 pad 秒同樣的內容，解碼器多塞的空白才不會跑進循環裡"""
    n, f, p = int(sec * SR), int(fade * SR), int(pad * SR)
    k = np.linspace(0, np.pi / 2, f)
    y = x[..., :n].copy()
    y[..., :f] = y[..., :f] * np.sin(k) + x[..., n: n + f] * np.cos(k)
    return np.concatenate([y[..., -p:], y, y[..., :p]], -1)


def steady(x, loud):
    """循環用的：整段調到一樣大聲，太尖的地方壓一點"""
    x = x / np.sqrt((k_weight(x) ** 2).mean()) * 10 ** (loud / 20)
    return np.tanh(x * 1.1) / 1.1


# ───────────────────────── 配方 ─────────────────────────

RECIPES = {}


def sound(count, **options):
    """登記一種聲音，count 是做幾個版本"""

    def add(make):
        for i in range(count):
            RECIPES[f'{make.__name__}-{i + 1}'] = (make, i, options)
        return make

    return add


def bang(i):
    return snap(cut(f'{BANG}bang_{i:02d}.ogg'))


def gun(i):
    return snap(cut(f'{BANG}cannon_{i:02d}.ogg'))


@sound(4)
def crack(i, rng):
    """爆炸最前面脆的那一聲「啪」"""
    shot = [cut(MUSKET, 3.225, 3.7), bang(6), gun(5), bang(2)][i][: int(0.4 * SR)]
    click = env(hp(noise(rng, 0.05), 2500), (0, 0), (0.004, 0), (0.03, -40))
    x = mix((hp(shot, 420), 0, 0), (click, 0, -5))
    return master(drive(env(x, (0, 0), (0.05, 0), (0.16, -9), (0.38, -40)), 7), 0.36, tail=0.08)


def boom_body(i, rng):
    a, b = [(9, 1), (7, 6), (1, 10), (6, 9)][i]
    big = speed(bang(a), 0.6)
    mid = speed(bang(b), 0.82)
    shot = [gun(2), snap(cut(CANNON, 0.1, 1.6)), gun(4), snap(cut(CANNON, 0.1, 1.6))][i]
    deep = lp(cut(KIT + f'cinematic-hits/cinematic-{["slam-big", "drum-massive", "slam-massive", "drum-big"][i]}.wav'), 170)
    return mix((big, 0, 0), (mid, 0.008, -4), (speed(shot, 0.72), 0.014, -3), (deep, 0, 1))


@sound(4)
def blast(i, rng):
    """爆炸的身體：一團悶響帶著中頻的撕裂"""
    x = squash(lp(boom_body(i, rng), 6500, 1), 0.35)
    return master(env(drive(x, 9), (0, 0), (0.35, 0), (1.5, -16)), 1.5, tail=0.5)


@sound(2)
def rumble(i, rng):
    """大爆炸後面還在滾的低音"""
    roll = lp(speed(cut(THUNDER, *[(4.3, 7.6), (12.6, 16.4)][i]), 0.86), 230)
    deep = lp(cut(KIT + 'cinematic-hits/cinematic-thunder-massive.wav'), 200)
    x = mix((roll, 0.02, 0), (deep, 0, -1))
    return master(env(drive(x, 5), (0, -8), (0.06, 0), (0.9, 0), (3, -22)), 3, tail=1)


ROCKS = ['rock_breaking_01', 'rock_breaking_02', 'rock_breaking_03', 'rock_falling_01', 'rock_falling_02', 'rock_falling_03', 'rock_falling_05', 'rock_falling_08', 'rock_falling_09', 'rock_hit_01']


def rocks(rng, count, sec, low, high, dark=-8):
    """一堆石頭落地：小石頭放慢（low～high 倍速）就變成大石頭；大的在前面，越後面越稀、越小聲"""
    layers = []
    for _ in range(count):
        at = sec * rng.random() ** 1.4
        r = np.exp(rng.uniform(np.log(low), np.log(high)))
        x = speed(cut(BREAK + str(rng.choice(ROCKS)) + '.ogg'), r)
        layers.append((shelf(x, 2500, dark), at, -8 * at / sec - 7 * rng.random() - 2.5 * np.log2(r / low)))
    return mix(*layers)


@sound(4)
def rubble(i, rng):
    """碎石落地：大塊先砸下來，小顆的跟著彈"""
    x = mix((rocks(rng, 60, 1.1, 0.4, 1.1, -10), 0, 0), (lp(rocks(rng, 6, 0.8, 0.25, 0.35), 900), 0, -2))
    return master(env(drive(squash(x, 0.3), 4), (0, 0), (0.9, 0), (1.6, -18)), 1.6, tail=0.5, low=60)


@sound(3)
def slam(i, rng):
    """巨手拍在石板上：很重的一拳、石板裂開、碎石彈起來"""
    fist = mix(
        (speed(cut(GIANT + f'EthnicLargeMallet_hit_{["ff_1", "ff_2", "f_1"][i]}.wav'), 0.5), 0, 0),
        (speed(cut(BEAST + 'stomp_01.ogg'), [0.62, 0.56, 0.68][i]), 0, 2),
        (speed(cut(KENNEY + f'impactPunch_heavy_00{i}.ogg'), 0.5), 0, -2),
    )
    split = mix(
        (speed(snap(cut(BREAK + 'breaking_02.ogg')), [0.4, 0.44, 0.36][i]), 0, 0),
        (speed(snap(cut(OGA + f'100-CC0-SFX/slam_0{[6, 3, 4][i]}.ogg')), 0.5), 0, 0),
        (speed(snap(cut(BREAK + 'rock_breaking_01.ogg')), 0.36), 0.01, -4),
    )
    x = mix((fist, 0, 2), (lp(split, 2600, 1), 0.004, 0), (lp(boom_body(i, rng), 1800), 0, 0), (rocks(rng, 40, 1.3, 0.28, 0.7), 0.12, -13))
    return master(env(drive(squash(x, 0.3), 9), (0, 0), (0.5, 0), (2.2, -20)), 2.2, tail=0.7)


@sound(3)
def thunder(i, rng):
    """近的落雷：空氣被一段一段撕開，接著是真的雷，慢慢滾遠"""
    tear = []
    at = 0.0
    for n in range(6):
        shot = cut(MUSKET, 3.225, 3.6) if n % 2 else bang([6, 2, 7][(i + n) % 3])[: int(0.3 * SR)]
        tear.append((hp(speed(shot, 0.85 + 0.5 * rng.random()), 900), at, -1.5 * n - 3 * rng.random()))
        at += 0.012 + 0.03 * rng.random()
    tear = env(mix(*tear), (0, 0), (0.12, 0), (0.45, -30))
    real = [cut(THUNDER, 4.17, 8.6), cut(STORM, 1744.8, 1749.2), cut(THUNDER, 4.55, 9)][i]
    clap = env(shelf(speed(real, [1, 1, 1.18][i]), 700, [6, 8, 7][i]), (0, 0), (0.02, 0))
    x = mix((tear, 0, [-2, -3, -1][i]), (clap, 0, 0), (lp(speed(bang(9), 0.5), 300), 0.005, -3))
    return master(env(drive(squash(x, 0.3), 6), (0, 0), (0.5, 0), (3.5, -22)), 3.5, tail=1.4)


@sound(5)
def arc(i, rng):
    """電弧：每秒一百多下、斷斷續續的劈啪，前面一聲「啪」"""
    sec = 0.6
    x = np.zeros(int(sec * SR))
    t, gate = 0.0, 1.0
    while t < sec - 0.02:
        # 一小下一小下的放電
        n = int(SR * (0.0004 + 0.001 * rng.random()))
        j = int(t * SR)
        x[j: j + n] += rng.standard_normal(n) * np.exp(-np.arange(n) / n * 5) * gate * (0.3 + 0.7 * rng.random() ** 2)
        t += (1 + 0.3 * (rng.random() - 0.5)) / 120
        if rng.random() < 0.1:
            gate = rng.choice([0, 0.3, 1.0, 1.0, 1.5])
    spark = bell(hp(x, 2500), 5000, 5)
    snap_ = hp(bang([6, 2, 7, 6, 2][i]), 1200)[: int(0.2 * SR)]
    hiss = env(hp(cut(KIT + 'digital/digital-static.wav', 0.02 * i, 0.02 * i + sec), 2500), (0, 0), (0.3, -12))
    x = mix((spark, 0, 0), (speed(snap_, [1, 1.1, 0.95, 0.85, 1.2][i]), 0, 2), (hiss, 0, -8))
    return master(env(drive(x, 5), (0, 0), (0.15, -1), (0.6, -26)), 0.6, tail=0.12, low=200)


@sound(4)
def flame(i, rng):
    """一團火竄出來：「呼」的一聲，火舌抖幾下"""
    gust = speed(cut(KIT + f'whooshes/whoosh-slow-{["hard", "medium", "medium", "hard"][i]}.wav'), [1.3, 1.2, 1.4, 1.6][i])
    gust = lp(gust[max(0, int(np.argmax(np.abs(gust))) - int(0.2 * SR)):], 4000, 1)
    puff = cut(RPG + 'spell_fire_07.ogg', 0.05)
    puff = speed(env(puff, (0, 0), (0.6, -12)), [0.9, 0.8, 1, 0.74][i])
    tongue = env(flutter(lp(cut(WILDFIRE, 21 + i * 0.9, 22.2 + i * 0.9), 900, 1), rng, 10, 0.5), (0, -26), (0.12, 0), (0.45, -3), (1.2, -30))
    x = mix((gust, 0, 0), (puff, 0, 0), (tongue, 0, -4))
    return master(drive(squash(x, 0.2), 3), 1.1, tail=0.4, low=45)


@sound(1, loop=4)
def burn(i, rng):
    """大火在燒（循環）：NPS 在 2016 年楓樹大火現場錄的，下面墊一層火牆的呼呼聲"""
    x = mix((cut(CRACKLE, 26, 31.1), 0, 0), (lp(cut(WILDFIRE, 20.5, 25.6), 400, 1), 0, -6))
    return steady(loop(x, 4), -18)


@sound(1, loop=3)
def jet(i, rng):
    """火龍捲、暴風（循環）：黃石的噴氣孔，加上火牆的低音"""
    hiss = flutter(lp(speed(cut(FUMAROLE, 4.2, 8), 0.7), 1400, 1), rng, 9, 0.7)
    low = flutter(hp(cut(WILDFIRE, 20.5, 25), 40), rng, 6, 0.5)
    spit = pops(speed(hp(cut(CRACKLE, 26, 30), 500), 0.6))
    return steady(loop(mix((hiss, 0, 0), (low, 0, 2), (spit, 0, -6))[: int(4 * SR)], 3), -18)


@sound(4)
def shatter(i, rng):
    """厚厚的冰炸開"""
    glass = cut(MISC + f'glass_break{[5, 6, 8, 3][i]}.wav', [0.02, 0, 0.05, 0.07][i])
    big = cut(BREAK + f'glass_breaking_0{[1, 6, 5, 2][i]}.ogg')
    pieces = cut(BREAK + f'glass_falling_0{[2, 4, 3, 1][i]}.ogg')
    ice = cut(BREAK + f'rock_breaking_0{[1, 3, 2, 1][i]}.ogg')
    x = mix((speed(glass, 0.72), 0, 0), (speed(big, 0.6), 0, 1), (speed(pieces, 0.75), 0.12, -7), (speed(ice, 0.8), 0, -3), (speed(cut(KENNEY + f'impactPunch_medium_00{i}.ogg'), 0.7), 0, -4))
    return master(env(drive(squash(shelf(x, 6000, -4), 0.3), 5), (0, 0), (0.4, 0), (1.2, -20)), 1.2, tail=0.4, low=60)


@sound(4)
def frost(i, rng):
    """小塊的冰：結霜、冰片彈開"""
    chip = cut(BREAK + ['glass_hit_01', 'glass_hit_02', 'glass_falling_01', 'glass_falling_03'][i] + '.ogg')
    air = env(hp(cut(OGA + '100-cc0-sfx-2/sfx100v2_air_03.ogg'), 2500), (0, 0), (0.25, -30))
    x = mix((speed(chip, [0.8, 0.72, 0.9, 0.85][i]), 0, 0), (air, 0, -7), (speed(cut(BREAK + 'rock_hit_01.ogg'), 1.1 + 0.1 * i), 0, -8))
    return master(shelf(x, 7000, -4), 0.5, tail=0.15, low=150)


@sound(4)
def blade(i, rng):
    """冰劍出鞘又插進去的那一聲「鏘」"""
    draw = cut(RPG + f'blade_0{[1, 2, 3, 1][i]}.ogg')
    ring = cut([CYMBAL + 'susp_FX_scrape_1.wav', CYMBAL + 'susp_FX_scrape_2.wav', CYMBAL + 'susp_FX_scrape_3.wav', STRUCK + 'Suspended Cymbal 1/susCymb1_scrape_1.wav'][i], 0, 1.6)
    hit = cut(STRUCK + f'Anvil/Anvil_Hit{[1, 2, 3, 2][i]}_v3_rr1_Mid.wav', 0, 1.6)
    x = mix((speed(draw, [0.8, 0.86, 0.74, 0.68][i]), 0, 0), (ring, 0.01, -2), (speed(hit, [0.9, 0.82, 0.76, 0.7][i]), 0.02, 0), (speed(cut(BREAK + f'glass_hit_0{i % 2 + 1}.ogg'), 0.8), 0.03, -6))
    return master(env(shelf(x, 6500, -5), (0, 0), (0.25, -3), (1.1, -24)), 1.1, tail=0.4, low=220)


@sound(3)
def clang(i, rng):
    """很大塊的金屬被打歪"""
    x = mix(
        (speed(cut(MISC + f'metal_hit{[8, 13, 6][i]}.wav', [0, 0.06, 0.01][i]), [0.55, 0.5, 0.62][i]), 0, 0),
        (speed(cut(STRUCK + 'Brake Drum/BrakeDrum1_Susp_v3_rr1_Mid.wav', 0, 1.5), [0.6, 0.5, 0.7][i]), 0, -4),
        (lp(speed(cut(STRUCK + 'Gong 2/hit_full2_loudest_ST.mp3', 0.05, 2.6), [1.2, 1.0, 1.35][i]), 2600), 0, -3),
        (speed(cut(KENNEY + f'impactPlate_heavy_00{i}.ogg'), 0.6), 0, -1),
    )
    return master(env(drive(squash(x, 0.25), 6), (0, 0), (0.5, -2), (2.1, -26)), 2.1, tail=0.8, low=45)


@sound(3)
def grind(i, rng):
    """巨像動起來：石頭磨石頭、關節的金屬在咬，合在一起像低吼"""
    stone = hp(speed(cut(MISC + 'brick_scrape.wav', 0.02, 0.92), [0.6, 0.6, 0.54][i]), 50)
    chain = lp(speed(cut(MISC + 'chaingrindLoop.wav', *[(6.3, 7.5), (1.3, 2.5), (6.3, 7.5)][i]), 0.45), 2600)
    knock = lp(rocks(rng, 6, 1.1, 0.24, 0.4), 1200)
    x = mix((stone, 0, 0), (chain, 0, 0), (knock, 0.1, -3))
    return master(env(drive(squash(x, 0.4), 6), (0, -24), (0.14, 0), (1.0, 0), (1.7, -24)), 1.7, tail=0.4, low=45)


@sound(1)
def gong(i, rng):
    """大鑼：聖裁、階段轉換"""
    x = mix((speed(cut(STRUCK + 'Gong 2/hit_full1.mp3', 0.3, 6), 0.9), 0, 0), (speed(cut(MISC + 'cymb_gong2.wav', 0, 5), 0.7), 0, -7))
    return master(env(x, (0, 0), (1.2, -3), (4.4, -26)), 4.4, tail=1.6, low=45)


@sound(2)
def bells(i, rng):
    """聖光的鐘聲：配樂是 A 小調，這裡用 A 和 E（第二個版本是 C 和 G）"""
    up = [1.0, 2 ** (3 / 12)][i]
    a = cut(STRUCK + 'Tubular Bells 1/chimes_A#3_ff_rr1.wav', 0, 5)
    e = cut(STRUCK + 'Tubular Bells 1/chimes_E4_ff_rr2.wav', 0, 5)
    x = mix((speed(a, 2 ** (-1 / 12) * up), 0, 0), (speed(e, up), 0.012, -3), (speed(cut(STRUCK + 'Hand Chimes/sus_A4_r01_main.wav', 0, 4), up), 0, -5), (speed(cut(STRUCK + 'Hand Chimes/sus_E5_r01_main.wav', 0, 4), up), 0.03, -8))
    return master(env(x, (0, 0), (0.8, -5), (2.8, -26)), 2.8, tail=1.2, low=120)


@sound(3)
def shine(i, rng):
    """亮晶晶的一把：治療、撿到東西、聖光"""
    tree = cut(STRUCK + f'Bell Tree/Stroke/BellTree_Stroke_{[3, 6, 3][i]}_Mid.wav', 0, 1.6)
    kit = cut(KIT + f'shimmers/shimmer-{["medium-sparkle", "medium-bright", "long-sparkle"][i]}.wav')
    x = mix((speed(hp(tree, 900), [0.9, 1.0, 1.15][i]), 0, 0), (kit, 0, -2))
    return master(env(shelf(x, 7000, -5), (0, 0), (0.3, 0), (1.1, -20)), 1.1, tail=0.5, low=400)


@sound(1)
def swell(i, rng):
    """蓄力：1.6 秒內往上衝，最大聲的地方剛好在最後（倒著放的爆炸＋滾奏的鈸）"""
    end = 1.6
    cymbal = cut(STRUCK + 'Suspended Cymbal 1/susCymb1_cresc_1.5s.wav', 0, 1.32)
    back = speed(bang(9), 0.5)[::-1]
    back = back[np.argmax(np.abs(back)) - int(1.5 * SR) if np.argmax(np.abs(back)) > 1.5 * SR else 0:]
    lift = cut(KIT + 'reverse-whooshes/reverse-whoosh-long-strong.wav', 0, 1.2)
    x = np.zeros(int(end * SR))
    for y, db in ((cymbal, 0), (back[: int(end * SR)], -1), (lift, 0)):
        y = y / level(y) * 10 ** (db / 20)
        x[len(x) - len(y):] += y
    return master(env(x, (0, -20), (0.8, -8), (1.5, 0), (1.6, 0)), end, tail=0.02, low=50)


@sound(2)
def roar(i, rng):
    """巨像的吼聲：灰熊、野牛、短吻鱷放慢疊在一起，從喉嚨裡推出來"""
    bear = speed(cut(GRIZZLY, *[(66.35, 68.6), (69.8, 72.2)][i]), [0.72, 0.8][i])
    bull = bend(cut(BISON, *[(1.6, 2.75), (5.55, 6.35)][i]), *[(0.5, 0.36), (0.42, 0.28)][i])
    gator = hp(cut(ALLIGATOR, *[(14.9, 17.6), (8.6, 10.9)][i]), 32)
    throat = speed(cut(BEAST + f'monster_{[19, 20][i]}.ogg'), 0.5)
    breath = env(speed(cut(FUMAROLE, 5, 7.4), 0.8), (0, -20), (0.2, 0), (1.4, -4), (3, -26))
    x = mix((bear, 0, 2), (bull, 0.04, -4), (gator, 0, 0), (throat, 0.03, -2), (breath, 0, -8))
    x = env(x, (0, -14), (0.16, 0), (1.5, 0), (2.7, -18))
    # 嘴巴張開再合起來：共鳴從低往上再往下
    n = len(x)
    out = np.zeros(n)
    t = np.arange(n) / SR
    weight = np.interp(t, [0, 0.35, 1.3, 2.7], [0, 1, 0.7, 0])
    out = bell(x, 320, 7) * (1 - weight) + bell(bell(x, 720, 8), 1700, 5) * weight
    x = room(drive(squash(out, 0.4), 11), rng, 1.4, -13, 1800)
    return master(x, 3.3, tail=1.0, low=32)


@sound(3)
def growl(i, rng):
    """出招前喉嚨裡低低的一聲"""
    bear = speed(cut(GRIZZLY, *[(66.9, 67.8), (70.4, 71.3), (43.0, 44.0)][i]), 0.62)
    low = speed(cut(ALLIGATOR, *[(7.1, 8.2), (15.3, 16.4), (22.2, 23.3)][i]), 0.8)
    beast = speed(cut(RPG + f'creature_roar_0{i + 1}.ogg'), 0.6)
    x = mix((bear, 0, 0), (hp(low, 34), 0, 0), (beast, 0.02, -3))
    return master(env(drive(squash(bell(x, 450, 5), 0.35), 8), (0, -20), (0.12, 0), (0.8, -3), (1.4, -26)), 1.4, tail=0.4, low=36)


@sound(3)
def swish(i, rng):
    """衝刺、出手的風切聲"""
    x = speed(cut(KIT + f'whooshes/whoosh-{["medium-hard", "medium-medium", "fast-medium"][i]}.wav'), [1.1, 1, 0.8][i])
    air = env(hp(cut(FUMAROLE, 4 + i, 4.5 + i), 900), (0, -30), (0.12, 0), (0.2, -2), (0.5, -34))
    return master(mix((x, 0, 0), (air, 0, -8)), 0.55, tail=0.12, low=90)


@sound(3)
def sweep(i, rng):
    """巨手掃過去：很大一片空氣被推開"""
    wide = speed(cut(KIT + f'whooshes/whoosh-slow-{["hard", "medium", "hard"][i]}.wav'), [0.86, 0.8, 0.72][i])
    a = [4, 6, 25][i]
    air = env(speed(cut(FUMAROLE, a, a + 1.3), 0.7), (0, -34), (0.42, 0), (0.62, -2), (1.35, -34))
    low = env(lp(speed(cut(GROWLER, 8 + i, 9.4 + i), 0.7), 240), (0, -30), (0.45, 0), (0.7, -3), (1.4, -34))
    return master(squash(mix((wide, 0, 0), (air, 0, -1), (low, 0, 2)), 0.15), 1.35, tail=0.3, low=36)


@sound(5)
def step(i, rng):
    """踩在石板上"""
    x = mix((hp(cut(KENNEY + f'footstep_concrete_00{i}.ogg'), 70), 0, 0), (hp(cut(KENNEY + f'footstep_grass_00{i}.ogg', 0, 0.2), 900), 0.004, -7))
    return master(env(x, (0, 0), (0.05, 0), (0.18, -30)), 0.2, loud=-16, tail=0.05, low=70)


@sound(2)
def land(i, rng):
    """落地"""
    x = mix((speed(cut(KENNEY + f'impactPunch_medium_00{i + 2}.ogg'), 0.8), 0, 0), (speed(cut(KENNEY + f'footstep_grass_00{i + 1}.ogg', 0, 0.3), 0.7), 0.005, -4), (speed(cut(KENNEY + f'footstep_concrete_00{i}.ogg'), 0.7), 0, -2))
    return master(env(x, (0, 0), (0.1, 0), (0.4, -30)), 0.42, loud=-15, tail=0.12, low=55)


@sound(3)
def hurt(i, rng):
    """被打到：悶悶的一拳"""
    x = mix((cut(KENNEY + f'impactPunch_heavy_00{i + 1}.ogg'), 0, 0), (speed(cut(OGA + '100-CC0-SFX/slam_03.ogg'), [0.6, 0.5, 0.7][i]), 0, -1), (lp(cut(KENNEY + f'impactPlate_medium_00{i}.ogg'), 1800), 0, -6))
    return master(env(drive(x, 6), (0, 0), (0.12, 0), (0.45, -28)), 0.45, tail=0.12, low=45)


@sound(5)
def hit(i, rng):
    """自己的法術打在巨像的石頭上：一直會聽到，所以短、不刺耳"""
    chip = cut(BREAK + ['rock_hit_01', 'rock_falling_06', 'rock_falling_04', 'rock_hit_01', 'rock_falling_08'][i] + '.ogg', 0, 0.3)
    x = mix((cut(KENNEY + f'impactPunch_medium_00{i}.ogg', 0, 0.3), 0, 0), (speed(cut(KENNEY + f'impactPlate_light_00{i}.ogg', 0, 0.3), 0.7), 0, -5), (speed(chip, [0.7, 0.8, 0.8, 0.6, 0.7][i]), 0, -3))
    return master(env(shelf(x, 4000, -5), (0, 0), (0.05, -2), (0.24, -30)), 0.25, loud=-16, tail=0.06, low=90)


@sound(3)
def crit(i, rng):
    """打中弱點：石頭裂開的一聲，加上金屬被敲到"""
    x = mix(
        (speed(snap(cut(BREAK + ['breaking_02', 'rock_breaking_03', 'breaking_03'][i] + '.ogg')), [0.6, 0.55, 0.5][i])[: int(0.5 * SR)], 0, 0),
        (speed(cut(KENNEY + f'impactPunch_medium_00{i}.ogg'), 0.8), 0, 0),
        (speed(cut(MISC + 'metal_hit14.wav'), [0.6, 0.52, 0.68][i]), 0, -4),
    )
    return master(env(drive(x, 5), (0, 0), (0.1, 0), (0.5, -28)), 0.5, loud=-14, tail=0.15, low=60)


@sound(1)
def nova(i, rng):
    """「蝕」炸開：整個場地被吞掉，中間像有東西在哀號"""
    x = mix(
        (speed(boom_body(0, rng), 0.62), 0, 0),
        (speed(cut(THUNDER, 4.17, 8.4), 0.72), 0.05, -2),
        (speed(cut(MISC + 'cymb_gong2.wav', 0, 3), 0.5), 0, -4),
        (speed(cut(VCSL + 'Membranophones/Struck Membranophones/Bass Drum 2/bassdrum_rub2.wav', 0.3, 5), 0.9), 0.1, -3),
        (bend(cut(BISON, 1.6, 2.75), 0.32, 0.18), 0.2, -8),
    )
    x = room(drive(squash(env(x, (0, 0), (1.4, 0), (4, -16)), 0.35), 9), rng, 1.8, -10, 1500)
    return master(x, 4.6, tail=1.8)


@sound(1, loop=9, stereo=True)
def wind(i, rng):
    """環境的風聲（循環、立體聲）：洛磯山國家公園的苔原，一陣一陣的。錄音左右耳幾乎一樣，拿前後兩段各放一邊才有寬度"""
    a, b = (shelf(hp(cut(WIND, t, t + 10.5), 110), 700, 5) for t in (337, 226))
    a, b = a / level(a, 3), b / level(b, 3)
    x = loop(np.stack([a + 0.4 * b, b + 0.4 * a]), 9, 1.4)
    return x / np.sqrt((k_weight(x) ** 2).mean()) * 10 ** (-23 / 20)


# ───────────────────────── 輸出 ─────────────────────────


def build(name):
    make, i, options = RECIPES[name]
    x = make(i, np.random.default_rng(zlib.crc32(name.encode())))
    data = np.clip(x if x.ndim == 1 else x.T, -1, 1).astype(np.float32).tobytes()
    file = OUT / f'{name}.mp3'
    channels = '1' if x.ndim == 1 else '2'
    quality = '6' if options.get('stereo') else '4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', channels, '-i', '-', '-ar', '44100', '-map_metadata', '-1', '-id3v2_version', '0', '-c:a', 'libmp3lame', '-q:a', quality, str(file)], input=data, check=True)
    return name, x.shape[-1] / SR, file.stat().st_size


if __name__ == '__main__':
    wanted = [n for n in RECIPES if not sys.argv[1:] or any(n.startswith(a) for a in sys.argv[1:])]
    OUT.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(6) as pool:
        done = list(pool.map(build, wanted))
    for name, sec, size in done:
        print(f'{name:12} {sec:5.2f} 秒 {size / 1024:6.1f} KB')
    print(f'{len(done)} 個檔案，{sum(d[1] for d in done):.0f} 秒，{sum(d[2] for d in done) / 1024:.0f} KB')
