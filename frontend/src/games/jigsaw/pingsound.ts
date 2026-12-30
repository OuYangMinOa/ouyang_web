/**
 * 「？」的聲音：一陣金屬雜訊連著漲起來三次、每次都突然切斷，底下是一聲悶響和一條 634 Hz 的長音
 * （從左右一起開始，很快移到右耳），餘音往兩邊散開。
 *
 * 照著大家熟悉的那種問號 ping 自己合成的，沒有用到任何錄音：遊戲的音檔不能拿來用，而且這個網站的原始碼是公開的，
 * 放進來就等於散布。要更像就調下面的表，不要換成音檔。
 *
 * 一次要動用一百多個節點，所以不像其他音效那樣即時彈，開桌時用 OfflineAudioContext 在背景算一次存起來。
 * 雜訊的種子是固定的，每次聽到的都一模一樣。
 */

const RATE = 48000
const SECS = 0.9

/** [毫秒, dB]，中間用直線連起來 */
type Curve = [number, number][]
/** [中心 Hz, Q, dB]：濾波之後的音量，跟頻帶多寬無關 */
type Band = [number, number, number]

/** `wide` 是左右各自獨立的雜訊佔多少：[一開始, 後來, 從幾毫秒, 到幾毫秒] */
const NOISE: { wide: [number, number, number, number]; bands: Band[]; curve: Curve }[] = [
  {
    // 最亮的那一層：118、160、200 毫秒各切斷一次
    wide: [0.03, 0.5, 205, 330],
    bands: [[9500, 3, -3], [11700, 3.5, -1], [14300, 2.6, 0]],
    curve: [
      [0, -90], [20, -58], [28, -42], [40, -38], [50, -30], [80, -25], [98, -20.5], [112, -15], [116, -11], [122, -9.5],
      [125, -20], [140, -18.5], [150, -14.5], [160, -11.5], [162, -23], [174, -21.5], [181, -15.5], [192, -12.5], [200, -11],
      [202, -23], [260, -23], [268, -19.5], [284, -21], [300, -24.5], [360, -30], [420, -35], [540, -45], [630, -54], [720, -70], [860, -95],
    ],
  },
  {
    wide: [0.12, 0.6, 205, 360],
    bands: [[2900, 3, -6], [3900, 3, -2], [5000, 3.4, -3], [6300, 2.8, -3]],
    curve: [
      [0, -90], [20, -55], [30, -43], [50, -38], [62, -32], [76, -24], [100, -23], [112, -18], [122, -17], [128, -21], [150, -21],
      [160, -19], [165, -28], [180, -25], [199, -19], [205, -27], [290, -28], [320, -31.5], [440, -41.5], [600, -54], [700, -64], [860, -95],
    ],
  },
  {
    wide: [0.25, 0.5, 200, 400],
    bands: [[850, 1.8, -35], [1200, 1.8, -31], [1950, 1.8, -32]],
    curve: [
      [0, -90], [20, -46], [40, -19], [60, -12], [80, -4], [100, -5], [150, -7], [200, 1], [220, -0.5], [240, -5], [280, -10],
      [340, -16], [400, -18], [500, -27], [600, -33], [700, -43], [860, -80],
    ],
  },
  {
    // 悶響之後的隆隆聲
    wide: [0.06, 0.1, 200, 400],
    bands: [[60, 2, -22], [130, 1.8, -25]],
    curve: [
      [0, -46], [30, -26], [60, -12], [90, -10], [120, -4], [160, 1], [185, -8], [210, -4], [250, -9], [300, -16], [400, -14],
      [460, -25], [600, -34], [700, -42], [860, -70],
    ],
  },
  {
    wide: [0.35, 0.45, 200, 400],
    bands: [[260, 1.8, -35], [470, 1.8, -32]],
    curve: [
      [0, -46], [30, -26], [60, -14], [90, -9], [120, -4], [160, 1], [185, -9], [210, -4], [250, -10], [300, -14], [360, -12],
      [460, -23], [600, -34], [700, -41], [860, -70],
    ],
  },
]

/** 長音：右耳的一直撐到 0.34 秒；左耳的一開始一樣大聲，很快就退下去 */
const HUM: Curve = [[0, -90], [20, -82], [50, -48], [80, -24.5], [110, -23.5], [140, -20], [340, -20], [400, -25], [480, -33], [560, -38], [700, -43.5], [850, -54], [900, -90]]
const HUM_LEFT: Curve = [[0, -90], [30, -40], [60, -27], [110, -23], [160, -26.5], [210, -36], [260, -41], [480, -40], [560, -44], [610, -50], [700, -58], [860, -70]]

/** 金屬的泛音：[Hz, dB, 左右（-1 到 1）, 每秒掉幾 dB] */
const PARTIALS: [number, number, number, number][] = [
  [1643, -29, -0.35, 155], [2479, -30, -0.8, 86], [2763, -25, 0, 113], [2779, -22, 0, 190], [3045, -25, 0.15, 123], [3060, -20, 0.3, 153],
  [4624, -32, -0.5, 71], [5001, -34, -0.8, 53], [6845, -29, -0.7, 67], [7587, -35, 0.45, 40], [8045, -32, 0.65, 120], [8483, -28, 0, 190],
  [8814, -14, 0.2, 105], [10808, -21, -0.15, 94], [12593, -35, 0.25, 78], [12729, -32, 0, 112], [13523, -27, 0, 97], [14163, -30, -0.3, 124],
  [15225, -28, 0.4, 90], [15704, -28, 0.45, 100],
]

/** 悶響：63 Hz 往下沉到 56 Hz */
const THUMP: Curve = [[60, -70], [70, -34], [82, -24], [96, -18.5], [113, -17], [130, -18.5], [146, -23], [160, -32], [172, -70]]

const amp = (db: number) => 10 ** (db / 20)

/** 固定種子的雜訊（mulberry32），-1 到 1 */
function fill(out: Float32Array, seed: number) {
  for (let i = 0; i < out.length; i++) {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    out[i] = ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1
  }
}

async function compose(): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * SECS), RATE)
  // 0 是左邊，1 是右邊
  const ears = ctx.createChannelMerger(2)
  ears.connect(ctx.destination)

  const follow = (param: AudioParam, curve: Curve) => {
    param.setValueAtTime(amp(curve[0][1]), curve[0][0] / 1000)
    // 指數的斜坡，換成 dB 就是直線
    for (const [ms, db] of curve.slice(1)) param.exponentialRampToValueAtTime(amp(db), ms / 1000)
  }

  const hiss = ctx.createBuffer(1, RATE * 4, RATE)
  fill(hiss.getChannelData(0), 11)
  NOISE.forEach(({ wide, bands, curve }, layer) => {
    // 中間、左、右三份。每一份都從不同的地方開始放，不然相鄰的頻帶會互相抵消，凹出洞來
    for (const [i, ear] of ['both', 'left', 'right'].entries()) {
      const source = ctx.createBufferSource()
      source.buffer = hiss
      source.loop = true
      source.start(0, (layer * 3 + i) * 0.25)
      const out = ctx.createGain()
      follow(out.gain, curve)
      for (const [f, q, db] of bands) {
        const [a, b, level] = [ctx.createBiquadFilter(), ctx.createBiquadFilter(), ctx.createGain()]
        for (const filter of [a, b]) {
          filter.type = 'bandpass'
          filter.frequency.value = f
          filter.Q.value = q
        }
        // 兩層帶通讓多少雜訊過去，補回來就是 db
        level.gain.value = amp(db) * Math.sqrt((1.5 * RATE) / ((Math.PI / 4) * (f / q)))
        source.connect(a).connect(b).connect(level).connect(out)
      }
      const share = ctx.createGain()
      const [from, to] = [wide[0], wide[1]].map((w) => Math.sqrt(ear === 'both' ? 1 - w : w))
      share.gain.setValueAtTime(from, 0)
      share.gain.setValueAtTime(from, wide[2] / 1000)
      share.gain.linearRampToValueAtTime(to, wide[3] / 1000)
      out.connect(share)
      if (ear !== 'right') share.connect(ears, 0, 0)
      if (ear !== 'left') share.connect(ears, 0, 1)
    }
  })

  const tone = (f: number, pan: number, curve: Curve) => {
    const osc = ctx.createOscillator()
    osc.frequency.value = f
    const out = ctx.createGain()
    out.gain.value = 0
    follow(out.gain, curve)
    osc.connect(out)
    // 等功率的左右平衡
    ;[Math.cos(((pan + 1) * Math.PI) / 4), Math.sin(((pan + 1) * Math.PI) / 4)].forEach((share, ear) => {
      const side = ctx.createGain()
      side.gain.value = share
      out.connect(side).connect(ears, 0, ear)
    })
    osc.start()
    return osc
  }
  tone(633.5, 1, HUM)
  tone(637, -1, HUM_LEFT)
  for (const [f, db, pan, fall] of PARTIALS) {
    tone(f, pan, [[0, -90], [20, db - 46], [60, db - 20], [100, db - 6], [118, db], [200, db], [SECS * 1000, db - fall * (SECS - 0.2)]])
  }
  const thump = tone(63, 0, THUMP)
  thump.frequency.setValueAtTime(63, 0.066)
  thump.frequency.linearRampToValueAtTime(56, 0.171)
  return ctx.startRendering()
}

let made: Promise<AudioBuffer> | null = null

/** 算好的聲音；第一次呼叫才開始算（幾十毫秒，不佔畫面的執行緒）。瀏覽器不支援 Web Audio 就是 rejected */
export function pingSound(): Promise<AudioBuffer> {
  return (made ??= compose())
}
