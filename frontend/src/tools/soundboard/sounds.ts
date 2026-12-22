import { audio, hiss, tone, whiteNoise } from '../kit/audio'
import { throat } from '../meow/speak'

// 每個音效都是現場合成的，沒有音檔。out 是音效板自己的音量旋鈕，按「全部安靜」會整個拔掉

export type Sound = { id: string; name: string; icon: string; /** 大概多長，按鈕亮多久 */ seconds: number; play: (out: AudioNode) => void }
type Out = AudioNode

const times = (n: number, fn: (i: number) => void) => Array.from({ length: n }, (_, i) => fn(i))
const rand = (a: number, b: number) => a + Math.random() * (b - a)

/** 接一個濾波器再出去 */
function through(out: Out, type: BiquadFilterType, freq: number, q = 0.8, volume = 1): Out {
  const f = out.context.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const g = out.context.createGain()
  g.gain.value = volume
  f.connect(g).connect(out)
  return f
}

/** 銅管：鋸齒波，音量大的時候比較亮；wobble 是抖音 */
function brass(out: Out, freq: number, at: number, hold: number, { volume = 0.22, wobble = 0, fall = 1, bright = 5 } = {}) {
  const ctx = out.context
  const start = ctx.currentTime + 0.005 + at
  const end = start + hold
  const osc = ctx.createOscillator()
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(freq * 0.96, start)
  osc.frequency.exponentialRampToValueAtTime(freq, start + 0.05)
  if (fall !== 1) osc.frequency.exponentialRampToValueAtTime(freq * fall, end)
  if (wobble) {
    const lfo = ctx.createOscillator()
    const depth = ctx.createGain()
    lfo.frequency.value = 5.5
    depth.gain.value = freq * wobble
    lfo.connect(depth).connect(osc.frequency)
    lfo.start(start)
    lfo.stop(end + 0.1)
  }
  const f = ctx.createBiquadFilter()
  f.type = 'lowpass'
  f.Q.value = 1.4
  f.frequency.setValueAtTime(freq * 1.3, start)
  f.frequency.exponentialRampToValueAtTime(freq * bright, start + 0.07)
  f.frequency.exponentialRampToValueAtTime(freq * bright * 0.55, end)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, start)
  g.gain.exponentialRampToValueAtTime(volume, start + 0.035)
  g.gain.setValueAtTime(volume, Math.max(start + 0.04, end - 0.06))
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.06)
  osc.connect(f).connect(g).connect(out)
  osc.start(start)
  osc.stop(end + 0.08)
}

/** 鐘：幾個不成整數倍的音疊在一起，高的先消失 */
const bell = (out: Out, freq: number, at: number, release: number, volume = 0.2) =>
  [[0.5, 0.35, 1], [1, 1, 1], [2, 0.5, 0.7], [2.42, 0.3, 0.5], [3.01, 0.22, 0.4], [4.2, 0.14, 0.25]].forEach(([k, v, r]) => tone({ freq: freq * k, at, release: release * r, volume: volume * v, attack: 0.002, out }))
/** 音樂盒，垃圾車的喇叭也差不多是這種聲音 */
const chime = (out: Out, freq: number, at: number, release = 0.5, volume = 0.16) => {
  tone({ freq, at, release, volume, type: 'square', attack: 0.003, out: through(out, 'lowpass', 2600, 0.7) })
  tone({ freq: freq * 2, at, release: release * 0.6, volume: volume * 0.5, attack: 0.003, out })
}
const kick = (out: Out, at = 0, volume = 0.7) => tone({ freq: 160, to: 45, glide: 0.12, at, release: 0.28, volume, out })
const snare = (out: Out, at = 0, volume = 0.4) => {
  hiss({ freq: 2200, q: 0.6, at, release: 0.14, volume, out })
  tone({ freq: 210, to: 150, at, release: 0.09, volume: volume * 0.7, type: 'triangle', out })
}
const crash = (out: Out, at = 0, release = 1.5, volume = 0.3) => {
  hiss({ filter: 'highpass', freq: 5200, at, release, volume, out })
  hiss({ freq: 3400, q: 0.5, at, release: release * 0.6, volume: volume * 0.6, out })
}

/** 半音：69 是中央 A（440） */
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12)

export const GROUPS: { name: string; sounds: Sound[] }[] = [
  {
    name: '冷場救援',
    sounds: [
      { id: 'cricket', name: '蟋蟀', icon: '🦗', seconds: 2.6, play: (out) => times(4, (g) => times(4, (k) => { tone({ freq: 4350 + k * 25, at: g * 0.66 + k * 0.042, attack: 0.006, hold: 0.012, release: 0.022, volume: 0.22, out }); tone({ freq: 4900, at: g * 0.66 + k * 0.042, attack: 0.006, hold: 0.01, release: 0.02, volume: 0.05, out }) })) },
      { id: 'crow', name: '烏鴉飛過', icon: '🐦‍⬛', seconds: 2.6, play: (out) => times(3, (i) => throat(out.context, out, 0.02 + i * 0.85, { pitch: [390, 455, 420, 330], mouth: [900, 1250, 1100, 800], second: [1900, 2300, 2100, 1700], length: 0.6, volume: 1.2 - i * 0.24, wobble: 34, breath: 0.4 })) },
      { id: 'rimshot', name: '咚噠ㄘ', icon: '🥁', seconds: 1.8, play: (out) => { tone({ freq: 210, to: 120, release: 0.2, volume: 0.6, out }); snare(out, 0.17, 0.5); kick(out, 0.5, 0.6); crash(out, 0.5, 1.2) } },
      { id: 'laugh', name: '罐頭笑聲', icon: '😂', seconds: 2.8, play: (out) => times(9, (p) => {
        const base = p % 2 ? rand(220, 330) : rand(120, 185)
        const pace = rand(0.16, 0.22)
        const from = rand(0, 0.5)
        times(Math.round(rand(5, 9)), (k) => throat(out.context, out, from + k * pace, { pitch: [base * (1.25 - k * 0.04), base * (1.1 - k * 0.04)], mouth: [820, 700], second: [1450, 1250], length: 0.13, volume: 0.62 * 0.93 ** k, breath: 0.35 }))
      }) },
      { id: 'clap', name: '掌聲', icon: '👏', seconds: 3.4, play: (out) => times(210, (i) => { const at = (i / 210) ** 1.15 * 3; hiss({ freq: rand(900, 2700), q: 1.6, at: at + rand(0, 0.05), attack: 0.001, release: rand(0.025, 0.06), volume: 0.85 * Math.min(1, at * 4 + 0.3) * (at > 2 ? 1 - (at - 2) * 0.75 : 1), out }) }) },
      { id: 'fail', name: '失敗長號', icon: '🎺', seconds: 2.7, play: (out) => [[58, 0, 0.3], [57, 0.38, 0.3], [56, 0.76, 0.3], [55, 1.14, 1.3]].forEach(([n, at, hold], i) => brass(out, midi(n), at, hold, { volume: 0.34, wobble: i === 3 ? 0.028 : 0, fall: i === 3 ? 0.93 : 1 })) },
      { id: 'scratch', name: '唱片刮到', icon: '💿', seconds: 0.9, play: (out) => { [[0, 500, 3800, 0.13], [0.14, 3600, 700, 0.12], [0.27, 600, 4600, 0.1], [0.38, 4200, 320, 0.3]].forEach(([at, freq, to, release]) => { hiss({ freq, to, q: 3.5, at, attack: 0.01, hold: release * 0.5, release: release * 0.5, volume: 0.7, out }); tone({ freq: freq * 0.35, to: to * 0.35, at, attack: 0.01, hold: release * 0.4, release: release * 0.4, volume: 0.13, type: 'sawtooth', out }) }) } },
      { id: 'heart', name: '心跳', icon: '💓', seconds: 3.6, play: (out) => times(4, (i) => { tone({ freq: 72, to: 42, at: i * 0.9, release: 0.17, volume: 0.95, out }); tone({ freq: 88, to: 50, at: i * 0.9 + 0.23, release: 0.14, volume: 0.7, out }) }) },
    ],
  },
  {
    name: '綜藝節目',
    sounds: [
      { id: 'right', name: '答對了', icon: '⭕', seconds: 1.3, play: (out) => { bell(out, midi(88), 0, 0.5, 0.26); bell(out, midi(84), 0.16, 1, 0.26) } },
      { id: 'wrong', name: '答錯了', icon: '❌', seconds: 0.9, play: (out) => [[0, 0.16], [0.24, 0.5]].forEach(([at, hold]) => [98, 104, 196].forEach((freq) => tone({ freq, at, hold, release: 0.05, volume: 0.16, type: 'square', out: through(out, 'lowpass', 1500) }))) },
      { id: 'roll', name: '鼓聲揭曉', icon: '🎁', seconds: 3.8, play: (out) => { times(62, (i) => snare(out, i * 0.035 + rand(0, 0.006), 0.07 + (i / 62) ** 2 * 0.24)); kick(out, 2.26, 0.8); crash(out, 2.26, 1.5, 0.4); [60, 64, 67, 72].forEach((n) => brass(out, midi(n), 2.26, 1, { volume: 0.1 })) } },
      { id: 'win', name: '勝利號角', icon: '🏆', seconds: 2, play: (out) => [[67, 0, 0.1], [67, 0.14, 0.1], [67, 0.28, 0.1], [72, 0.42, 0.3], [67, 0.78, 0.12], [72, 0.94, 0.85]].forEach(([n, at, hold]) => [0, -5, -12].forEach((d, k) => brass(out, midi(n + d), at, hold, { volume: 0.2 - k * 0.04 }))) },
      { id: 'drama', name: '登！登！登！', icon: '😱', seconds: 2.9, play: (out) => [[0, 0.24], [0.42, 0.24], [0.84, 1.7]].forEach(([at, hold], i) => { (i === 2 ? [37, 44, 49, 52, 55] : [42, 49, 54, 57]).forEach((n) => brass(out, midi(n), at, hold, { volume: 0.17, bright: 7, wobble: i === 2 ? 0.006 : 0 })); tone({ freq: 70, to: 44, at, release: 0.7, volume: 0.6, out }) }) },
      { id: 'shine', name: '亮晶晶', icon: '✨', seconds: 1.8, play: (out) => [84, 88, 91, 96, 100, 103, 108].forEach((n, i) => { tone({ freq: midi(n), at: i * 0.075, release: 1, volume: 0.12, out }); tone({ freq: midi(n) * 2.01, at: i * 0.075, release: 0.5, volume: 0.05, out }) }) },
      { id: 'count', name: '三二一', icon: '⏱️', seconds: 3.9, play: (out) => times(4, (i) => tone({ freq: i === 3 ? 1760 : 880, at: i * 0.9, hold: i === 3 ? 0.8 : 0.14, release: 0.06, volume: 0.22, type: 'square', out: through(out, 'lowpass', 4000) })) },
      { id: 'gong', name: '開台鑼', icon: '🪘', seconds: 4.5, play: (out) => { [[92, 0.5, 4.4], [146, 0.4, 3.8], [211, 0.34, 3.2], [287, 0.26, 2.6], [402, 0.2, 2], [561, 0.14, 1.5], [745, 0.1, 1.1]].forEach(([freq, volume, release]) => { tone({ freq: freq * 1.02, to: freq, glide: 0.4, attack: 0.02, release, volume: volume * 0.6, out }); tone({ freq: freq * 1.011, attack: 0.05, release: release * 0.9, volume: volume * 0.3, out }) }); hiss({ freq: 2600, to: 700, q: 0.4, attack: 0.03, release: 1.5, volume: 0.24, out }) } },
    ],
  },
  {
    name: '臺灣街頭',
    sounds: [
      // 垃圾車最常放的〈給愛麗絲〉，貝多芬 1810 年的曲子，早就是公版
      { id: 'garbage', name: '垃圾車來了', icon: '🚛', seconds: 8.2, play: (out) => {
        const step = 0.15
        const line: [number, number][] = [[0, 76], [1, 75], [2, 76], [3, 75], [4, 76], [5, 71], [6, 74], [7, 72], [8, 69], [11, 60], [12, 64], [13, 69], [14, 71], [17, 64], [18, 68], [19, 71], [20, 72], [23, 64], [24, 76], [25, 75], [26, 76], [27, 75], [28, 76], [29, 71], [30, 74], [31, 72], [32, 69], [35, 60], [36, 64], [37, 69], [38, 71], [41, 64], [42, 72], [43, 71], [44, 69]]
        const low: [number, number][] = [[8, 45], [9, 52], [10, 57], [14, 40], [15, 52], [16, 56], [20, 45], [21, 52], [22, 57], [32, 45], [33, 52], [34, 57], [38, 40], [39, 52], [40, 56], [44, 45], [45, 52], [46, 57]]
        const horn = through(out, 'peaking', 1500, 0.8, 1)
        line.forEach(([t, n], i) => chime(horn, midi(n), t * step, i === line.length - 1 ? 1.4 : 0.42))
        low.forEach(([t, n]) => chime(horn, midi(n), t * step, 0.35, 0.09))
      } },
      { id: 'babu', name: '叭噗', icon: '🍦', seconds: 1.7, play: (out) => [[0, 560, 0.13], [0.24, 400, 0.24], [0.9, 560, 0.13], [1.14, 400, 0.3]].forEach(([at, freq, hold]) => { const horn = through(out, 'bandpass', 1050, 1.4, 1.6); [1, 1.012, 2].forEach((k) => tone({ freq: freq * k * 0.93, to: freq * k, glide: 0.05, at, attack: 0.02, hold, release: 0.07, volume: 0.26, type: 'sawtooth', out: horn })) }) },
      // 學校的鐘聲：西敏寺鐘樓的旋律，1793 年
      { id: 'school', name: '上課鐘', icon: '🏫', seconds: 13, play: (out) => [64, 60, 62, 55, 55, 62, 64, 60, 64, 62, 60, 55, 55, 62, 64, 60].forEach((n, i) => bell(out, midi(n + 5), i * 0.62 + Math.floor(i / 4) * 0.62, 1.7, 0.2)) },
      { id: 'crossing', name: '平交道', icon: '🚂', seconds: 4.2, play: (out) => times(16, (i) => { const freq = i % 2 ? 690 : 740; [[1, 0.24], [2.76, 0.12], [5.4, 0.06]].forEach(([k, volume]) => tone({ freq: freq * k, at: i * 0.26, release: 0.3, volume, attack: 0.001, out })) }) },
      { id: 'cash', name: '結帳', icon: '💰', seconds: 1.3, play: (out) => { hiss({ freq: 1500, q: 1, release: 0.05, volume: 0.5, out }); hiss({ freq: 700, q: 1.2, at: 0.09, release: 0.09, volume: 0.6, out }); bell(out, 2093, 0.16, 0.9, 0.17); bell(out, 2637, 0.2, 0.9, 0.12) } },
      { id: 'phone', name: '老電話', icon: '☎️', seconds: 2.6, play: (out) => [0, 1.5].forEach((from) => times(22, (i) => bell(out, i % 2 ? 1180 : 1420, from + i * 0.045, 0.16, 0.16))) },
      { id: 'rooster', name: '公雞', icon: '🐓', seconds: 2.1, play: (out) => [[0, 0.16, [520, 620]], [0.22, 0.13, [600, 700]], [0.4, 0.26, [680, 960]], [0.68, 1.1, [900, 1060, 1010, 640]]].forEach(([at, length, pitch]) => throat(out.context, out, 0.02 + (at as number), { pitch: pitch as number[], mouth: [900, 1500, 1200], second: [2200, 2900, 2400], length: length as number, volume: 0.7, breath: 0.16, wobble: 16 })) },
      { id: 'mosquito', name: '蚊子飛過', icon: '🦟', seconds: 3.4, play: (out) => {
        const ctx = out.context
        const pan = ctx.createStereoPanner?.()
        const to = pan ?? out
        pan?.connect(out)
        pan?.pan.setValueAtTime(-1, ctx.currentTime)
        pan?.pan.linearRampToValueAtTime(1, ctx.currentTime + 3.2)
        ;[1, 1.013].forEach((k) => tone({ freq: 640 * k, to: 545 * k, attack: 1.6, hold: 0.1, release: 1.5, volume: 0.36, type: 'sawtooth', out: through(to, 'bandpass', 1300, 0.8) }))
      } },
    ],
  },
  {
    name: '搞破壞',
    sounds: [
      { id: 'slap', name: '啪！', icon: '🖐️', seconds: 0.4, play: (out) => { hiss({ freq: 1500, to: 900, q: 0.7, attack: 0.001, release: 0.09, volume: 1, out }); hiss({ filter: 'lowpass', freq: 500, attack: 0.001, release: 0.13, volume: 0.7, out }) } },
      { id: 'boing', name: '彈簧', icon: '🌀', seconds: 1.2, play: (out) => {
        const ctx = out.context
        const start = ctx.currentTime + 0.005
        const osc = ctx.createOscillator()
        const lfo = ctx.createOscillator()
        const depth = ctx.createGain()
        const g = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(150, start)
        osc.frequency.exponentialRampToValueAtTime(330, start + 1.1)
        lfo.frequency.setValueAtTime(24, start)
        lfo.frequency.linearRampToValueAtTime(11, start + 1.1)
        depth.gain.setValueAtTime(130, start)
        depth.gain.exponentialRampToValueAtTime(3, start + 1.1)
        g.gain.setValueAtTime(0.55, start)
        g.gain.exponentialRampToValueAtTime(0.0001, start + 1.15)
        lfo.connect(depth).connect(osc.frequency)
        osc.connect(g).connect(out)
        for (const o of [osc, lfo]) {
          o.start(start)
          o.stop(start + 1.2)
        }
      } },
      { id: 'slip', name: '滑倒', icon: '🍌', seconds: 1.9, play: (out) => { tone({ freq: 1000, to: 1900, glide: 0.22, attack: 0.02, hold: 0.2, release: 0.05, volume: 0.24, out }); tone({ freq: 1900, to: 330, glide: 0.72, at: 0.27, attack: 0.01, hold: 0.66, release: 0.06, volume: 0.24, out }); kick(out, 1.05, 0.95); hiss({ filter: 'lowpass', freq: 900, at: 1.05, release: 0.28, volume: 0.6, out }); [1.12, 1.24, 1.42].forEach((at) => bell(out, rand(700, 1700), at, 0.3, 0.09)) } },
      { id: 'glass', name: '玻璃破了', icon: '🪟', seconds: 1.8, play: (out) => { hiss({ filter: 'highpass', freq: 3200, attack: 0.001, release: 0.4, volume: 0.6, out }); times(30, () => tone({ freq: rand(2300, 9000), at: Math.random() ** 2 * 1.1, attack: 0.001, release: rand(0.06, 0.4), volume: rand(0.03, 0.12), out })) } },
      { id: 'thunder', name: '打雷', icon: '⛈️', seconds: 4, play: (out) => { hiss({ filter: 'highpass', freq: 1500, attack: 0.001, release: 0.22, volume: 0.6, out }); [[0.02, 900, 1.6], [0.25, 420, 1.8], [0.8, 300, 1.7], [1.5, 200, 1.6]].forEach(([at, freq, volume]) => hiss({ filter: 'lowpass', freq, to: 60, at, attack: 0.03, release: 2.2, volume, out })) } },
      { id: 'cushion', name: '放屁坐墊', icon: '💨', seconds: 1.1, play: (out) => {
        const ctx = out.context
        const start = ctx.currentTime + 0.005
        const osc = ctx.createOscillator()
        osc.type = 'sawtooth'
        const length = rand(0.55, 1)
        const base = rand(78, 118)
        times(26, (i) => osc.frequency.linearRampToValueAtTime(base * rand(0.72, 1.25) * (1 + (i / 26) * 0.35), start + (i * length) / 26))
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, start)
        g.gain.exponentialRampToValueAtTime(0.7, start + 0.03)
        times(14, (i) => g.gain.linearRampToValueAtTime(rand(0.3, 0.75), start + 0.05 + (i * (length - 0.1)) / 14))
        g.gain.exponentialRampToValueAtTime(0.0001, start + length)
        osc.connect(g).connect(through(out, 'lowpass', 720, 2.5))
        osc.start(start)
        osc.stop(start + length)
        hiss({ freq: 600, q: 0.7, hold: length * 0.6, release: 0.1, volume: 0.1, out })
      } },
      { id: 'chicken', name: '尖叫雞', icon: '🐔', seconds: 1.5, play: (out) => throat(out.context, out, 0.02, { pitch: [640, 1080, 1180, 1120, 760, 560], mouth: [1100, 1800, 2000, 1700, 1200], second: [2600, 3300, 3400, 3000, 2500], length: rand(1, 1.4), volume: 1, breath: 0.25, wobble: 21 }) },
      { id: 'horn', name: '喇叭連發', icon: '📯', seconds: 1.5, play: (out) => [[0, 0.07], [0.13, 0.07], [0.26, 0.07], [0.39, 0.85]].forEach(([at, hold]) => [466, 470, 587, 698].forEach((freq) => tone({ freq: freq * 1.06, to: freq, glide: 0.05, at, attack: 0.008, hold, release: 0.08, volume: 0.1, type: 'sawtooth', out: through(out, 'peaking', 2200, 0.8, 1.2) }))) },
    ],
  },
]

/** 鍵盤的四排剛好是四組，每組八個 */
export const KEYS = ['12345678', 'qwertyui', 'asdfghjk', 'zxcvbnm,'].map((row) => [...row])

let board: { gain: GainNode; ctx: AudioContext } | null = null

/** 音效板的總音量；換一個新的節點就等於把還在響的全部切掉 */
export function boardOut(volume: number): AudioNode | null {
  const a = audio()
  if (!a) return null
  if (!board || board.ctx !== a.ctx) {
    whiteNoise(a.ctx)
    board = { gain: a.ctx.createGain(), ctx: a.ctx }
    board.gain.connect(a.out)
  }
  board.gain.gain.value = volume
  return board.gain
}
export function hush() {
  board?.gain.disconnect()
  board = null
}
