import { monoBuffer, whiteNoise } from '../kit/audio'
import { throat } from '../meow/speak'

// 變聲的效果。輸入輸出都是單聲道的取樣，全部離線算好再播放，所以可以下載

export type Sound = { data: Float32Array<ArrayBuffer>; rate: number }

/** 多聲道混成一軌，頭尾的安靜剪掉，音量拉到一樣大 */
export function prepare(buffer: AudioBuffer): Sound {
  const n = buffer.length
  const mono = new Float32Array(n)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c)
    for (let i = 0; i < n; i++) mono[i] += d[i] / buffer.numberOfChannels
  }
  return { data: normalize(trim(mono, buffer.sampleRate)), rate: buffer.sampleRate }
}

function trim(data: Float32Array<ArrayBuffer>, rate: number) {
  let peak = 0
  for (const v of data) peak = Math.max(peak, Math.abs(v))
  const quiet = peak * 0.06
  let a = 0
  let b = data.length - 1
  while (a < b && Math.abs(data[a]) < quiet) a++
  while (b > a && Math.abs(data[b]) < quiet) b--
  const pad = Math.round(rate * 0.08)
  return data.slice(Math.max(0, a - pad), Math.min(data.length, b + pad))
}

function normalize(data: Float32Array<ArrayBuffer>, target = 0.86) {
  let peak = 0
  for (const v of data) peak = Math.max(peak, Math.abs(v))
  if (peak < 1e-4) return data
  const k = target / peak
  return data.map((v) => v * k)
}

/** 改變長度但不改變音高（WSOLA）：一小段一小段接起來，接的地方找最像的位置，才不會有雜音 */
function stretch(x: Float32Array, rate: number, factor: number): Float32Array<ArrayBuffer> {
  const hop = Math.round(rate * 0.02)
  const size = hop * 2
  const reach = Math.round(rate * 0.009)
  const out = new Float32Array(Math.ceil(x.length * factor) + size)
  const window = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
  let last = 0
  for (let k = 0; ; k++) {
    const want = Math.round((k * hop) / factor)
    if (want + size + reach >= x.length || k * hop + size >= out.length) break
    let at = want
    if (k) {
      // 上一段自然接下去的樣子
      const next = last + hop
      let best = -Infinity
      for (let d = -reach; d <= reach; d += 3) {
        const from = want + d
        if (from < 0) continue
        let sum = 0
        for (let i = 0; i < hop; i += 5) sum += x[from + i] * (x[next + i] ?? 0)
        if (sum > best) {
          best = sum
          at = from
        }
      }
    }
    for (let i = 0; i < size; i++) out[k * hop + i] += x[at + i] * window[i]
    last = at
  }
  return out.slice(0, Math.ceil(x.length * factor))
}

function resample(x: Float32Array, factor: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.floor(x.length / factor))
  for (let i = 0; i < out.length; i++) {
    const p = i * factor
    const a = Math.floor(p)
    out[i] = x[a] + ((x[a + 1] ?? 0) - x[a]) * (p - a)
  }
  return out
}

/** 改變音高但不改變長度；semitones 是幾個半音 */
function pitch(s: Sound, semitones: number): Float32Array<ArrayBuffer> {
  const ratio = 2 ** (semitones / 12)
  return resample(stretch(s.data, s.rate, ratio), ratio)
}

/** 用離線的 Web Audio 跑一段音效鏈；tail 是多留幾秒給回音 */
async function chain(s: Sound, tail: number, build: (ctx: OfflineAudioContext, source: AudioBufferSourceNode, out: AudioNode) => void) {
  const ctx = new OfflineAudioContext(1, s.data.length + Math.ceil(tail * s.rate), s.rate)
  const source = ctx.createBufferSource()
  source.buffer = monoBuffer(s.data, s.rate)
  build(ctx, source, ctx.destination)
  source.start()
  return new Float32Array((await ctx.startRendering()).getChannelData(0))
}

const filter = (ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.7) => {
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  return f
}
const gain = (ctx: BaseAudioContext, value: number) => {
  const g = ctx.createGain()
  g.gain.value = value
  return g
}
/** 把聲音推爆：值越大越破 */
function clip(ctx: BaseAudioContext, amount: number) {
  const shaper = ctx.createWaveShaper()
  shaper.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * amount))
  return shaper
}
function wobble(ctx: BaseAudioContext, target: AudioParam, freq: number, depth: number, type: OscillatorType = 'sine') {
  const osc = ctx.createOscillator()
  osc.type = type
  osc.frequency.value = freq
  osc.connect(gain(ctx, depth)).connect(target)
  osc.start()
}

export type Voice = { id: string; name: string; icon: string; note: string; run: (s: Sound) => Promise<Float32Array<ArrayBuffer>> }

export const VOICES: Voice[] = [
  { id: 'raw', name: '原音', icon: '🙂', note: '你在別人耳裡的聲音。對，真的是這樣。', run: async (s) => s.data },
  { id: 'chipmunk', name: '花栗鼠', icon: '🐿️', note: '嘴巴裡塞了三顆橡實。', run: async (s) => pitch(s, 8) },
  { id: 'monster', name: '地獄守門人', icon: '👹', note: '下樓買宵夜前可以先放一次。', run: async (s) => chain({ ...s, data: pitch(s, -7) }, 0.4, (ctx, src, out) => {
    src.connect(clip(ctx, 1.8)).connect(filter(ctx, 'lowshelf', 200)).connect(out)
    const d = ctx.createDelay()
    d.delayTime.value = 0.045
    src.connect(d).connect(gain(ctx, 0.5)).connect(out)
  }) },
  { id: 'robot', name: '機器人', icon: '🤖', note: '請、輸、入、您、的、員、工、編、號。', run: (s) => chain(s, 0.1, (ctx, src, out) => {
    // 每秒振動 55 次的方波去乘聲音，再疊幾個很短的延遲，就會有金屬味
    const ring = gain(ctx, 0)
    wobble(ctx, ring.gain, 55, 1, 'square')
    src.connect(ring)
    for (const t of [0, 0.0091, 0.0182, 0.0273]) {
      const d = ctx.createDelay()
      d.delayTime.value = t
      ring.connect(d).connect(gain(ctx, 0.5)).connect(out)
    }
  }) },
  { id: 'alien', name: '外星人', icon: '👽', note: '我們是來觀光的，請問夜市怎麼走。', run: (s) => chain({ ...s, data: pitch(s, 3) }, 0.4, (ctx, src, out) => {
    const ring = gain(ctx, 0)
    const osc = ctx.createOscillator()
    osc.frequency.value = 310
    wobble(ctx, osc.frequency, 5, 120)
    osc.connect(ring.gain)
    osc.start()
    src.connect(ring).connect(out)
    const d = ctx.createDelay()
    d.delayTime.value = 0.09
    ring.connect(d).connect(gain(ctx, 0.45)).connect(out)
  }) },
  { id: 'phone', name: '電話裡', icon: '📞', note: '「喂？喂？你那邊收訊不好——」', run: (s) => chain(s, 0, (ctx, src, out) => void src.connect(filter(ctx, 'highpass', 420)).connect(filter(ctx, 'lowpass', 2900)).connect(clip(ctx, 3)).connect(filter(ctx, 'peaking', 1500, 1)).connect(out)) },
  { id: 'speaker', name: '里長廣播', icon: '📢', note: '各位里民大家好，今天早上十點在活動中心……', run: (s) => chain(s, 1.3, (ctx, src, out) => {
    const horn = filter(ctx, 'bandpass', 1300, 0.9)
    src.connect(clip(ctx, 5)).connect(horn).connect(out)
    for (const [t, v] of [[0.24, 0.42], [0.49, 0.26], [0.83, 0.14]]) {
      const d = ctx.createDelay(2)
      d.delayTime.value = t
      horn.connect(d).connect(filter(ctx, 'lowpass', 1700)).connect(gain(ctx, v)).connect(out)
    }
  }) },
  { id: 'cave', name: '山洞', icon: '🕳️', note: '有人在嗎……人在嗎……在嗎……嗎……', run: (s) => chain(s, 2.6, (ctx, src, out) => {
    src.connect(out)
    const d = ctx.createDelay(1)
    d.delayTime.value = 0.32
    const back = gain(ctx, 0.52)
    src.connect(d)
    d.connect(filter(ctx, 'lowpass', 2400)).connect(back).connect(d)
    back.connect(out)
  }) },
  { id: 'church', name: '大教堂', icon: '⛪', note: '念菜單都會變得很神聖。', run: (s) => chain(s, 2.8, (ctx, src, out) => {
    const n = Math.ceil(ctx.sampleRate * 2.8)
    const noise = whiteNoise(ctx).getChannelData(0)
    const reverb = ctx.createConvolver()
    reverb.buffer = monoBuffer(Float32Array.from({ length: n }, (_, i) => noise[i % noise.length] * (1 - i / n) ** 3), ctx.sampleRate)
    src.connect(gain(ctx, 0.5)).connect(out)
    src.connect(reverb).connect(filter(ctx, 'lowpass', 4200)).connect(gain(ctx, 0.95)).connect(out)
  }) },
  { id: 'water', name: '水底', icon: '🫧', note: '咕嚕咕嚕咕嚕。', run: (s) => chain(s, 0.5, (ctx, src, out) => {
    const d = ctx.createDelay()
    d.delayTime.value = 0.02
    wobble(ctx, d.delayTime, 3.2, 0.006)
    const low = filter(ctx, 'lowpass', 520, 4)
    wobble(ctx, low.frequency, 2.1, 190)
    src.connect(d).connect(low).connect(out)
    // 泡泡：很短、往上滑的音
    for (let t = 0.1; t < s.data.length / s.rate; t += 0.19 + ((t * 7) % 0.23)) {
      const osc = ctx.createOscillator()
      const g = gain(ctx, 0)
      osc.frequency.setValueAtTime(260 + ((t * 997) % 260), t)
      osc.frequency.exponentialRampToValueAtTime(900, t + 0.09)
      g.gain.setValueAtTime(0.05, t)
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.1)
      osc.connect(g).connect(out)
      osc.start(t)
      osc.stop(t + 0.11)
    }
  }) },
  { id: 'choir', name: '分身合唱團', icon: '👯', note: '一個人也可以開演唱會。', run: async (s) => {
    const parts = [s.data, pitch(s, 4), pitch(s, 7), pitch(s, -12), pitch(s, 0.18)]
    const shift = [0, 0.024, 0.037, 0.03, 0.052].map((t) => Math.round(t * s.rate))
    const out = new Float32Array(s.data.length + shift[4])
    parts.forEach((p, k) => p.forEach((v, i) => (out[i + shift[k]] = (out[i + shift[k]] ?? 0) + v * 0.34)))
    return out
  } },
  { id: 'reverse', name: '倒著說', icon: '⏪', note: '。語密的它有都話句一每', run: async (s) => s.data.slice().reverse() },
  { id: 'fast', name: '急急忙忙', icon: '⏩', note: '我跟你說我等一下還有事所以我長話短說。', run: async (s) => stretch(s.data, s.rate, 0.55) },
  { id: 'slow', name: '樹懶', icon: '🦥', note: '請……稍……等……', run: async (s) => stretch(s.data, s.rate, 1.9) },
  { id: 'radio', name: '收音機', icon: '📻', note: '現在為您播報路況。', run: (s) => chain(s, 0.3, (ctx, src, out) => {
    src.connect(filter(ctx, 'highpass', 300)).connect(filter(ctx, 'lowpass', 4300)).connect(clip(ctx, 2)).connect(gain(ctx, 0.8)).connect(out)
    const noise = ctx.createBufferSource()
    noise.buffer = whiteNoise(ctx)
    noise.loop = true
    noise.connect(filter(ctx, 'bandpass', 2600, 0.6)).connect(gain(ctx, 0.05)).connect(out)
    noise.start()
  }) },
]

export const make = async (s: Sound, v: Voice): Promise<Sound> => ({ data: v.id === 'raw' ? s.data : normalize(await v.run(s)), rate: s.rate })

/** 沒有麥克風時的示範聲音：一條假嗓子唱「阿伊烏誒喔」 */
export async function demoSound(): Promise<Sound> {
  const rate = 24000
  const ctx = new OfflineAudioContext(1, rate * 3, rate)
  const vowels = [[[760, 700], [1250, 1200]], [[300, 280], [2500, 2700]], [[330, 300], [820, 760]], [[520, 480], [1950, 2050]], [[470, 440], [900, 820]]]
  const notes = [196, 220, 262, 247, 196]
  vowels.forEach(([mouth, second], i) => throat(ctx, ctx.destination, 0.1 + i * 0.52, { pitch: [notes[i] * 0.94, notes[i], notes[i] * 1.02, notes[i] * 0.9], mouth, second, length: i === 4 ? 0.75 : 0.44, breath: 0.03 }))
  return prepare(await ctx.startRendering())
}
