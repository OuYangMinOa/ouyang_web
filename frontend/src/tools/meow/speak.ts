import { hashText } from '../kit/random'
import { audio, hiss, tone, whiteNoise } from '../kit/audio'

// 把文字變成一串叫聲，而且翻得回來。每個叫聲是「身體 + 結尾」，4 種身體 × 4 種結尾剛好 16 種，
// 所以兩聲就是一個位元組。中文用 UTF-16 比較短（一個字 4 聲），英文用 UTF-8

export type Tongue = {
  id: string
  name: string
  icon: string
  /** 4 種不同的叫聲；不能有一個是另一個的開頭加結尾 */
  bodies: readonly [string, string, string, string]
  ends: readonly [string, string, string, string]
  /** 開頭的招呼，用來分辨是哪一國話 */
  hello: string
  sample: string
}

export const TONGUES: Tongue[] = [
  { id: 'cat', name: '喵星語', icon: '🐱', bodies: ['喵', '咪', '呼嚕', '喵嗚'], ends: ['～', '！', '？', '，'], hello: '喵哈囉', sample: '罐罐在哪裡' },
  { id: 'dog', name: '汪星語', icon: '🐶', bodies: ['汪', '嗷嗚', '汪汪', '嗚'], ends: ['！', '～', '？', '，'], hello: '汪哈囉', sample: '主人回來了' },
  { id: 'duck', name: '鴨語', icon: '🦆', bodies: ['呱', '嘎', '呱呱', '嘎嘎'], ends: ['。', '！', '？', '～'], hello: '呱哈囉', sample: '池塘水有點冷' },
  { id: 'sheep', name: '羊咩語', icon: '🐑', bodies: ['咩', '咩咩', '噗', '呣'], ends: ['～', '。', '！', '…'], hello: '咩哈囉', sample: '這片草不錯' },
  { id: 'baby', name: '寶寶語', icon: '👶', bodies: ['咿', '呀', '噗噗', '嘛嘛'], ends: ['～', '！', '？', '…'], hello: '咿哈囉', sample: '尿布該換了' },
  { id: 'engineer', name: '工程師語', icon: '👨‍💻', bodies: ['嗯', '喔', '蛤', '好'], ends: ['。', '…', '？', '，'], hello: '嗯哈囉', sample: '在我電腦上是好的' },
  { id: 'boss', name: '老闆語', icon: '🤵', bodies: ['那個', '這個', '然後', '所以'], ends: ['…', '，', '？', '！'], hello: '那個各位', sample: '今天大家辛苦一下' },
]

/** 位元組 ⇄ 叫聲 */
export function speak(text: string, t: Tongue): string {
  const utf8 = new TextEncoder().encode(text)
  const wide = new Uint8Array(text.length * 2)
  for (let i = 0; i < text.length; i++) {
    wide[i * 2] = text.charCodeAt(i) >> 8
    wide[i * 2 + 1] = text.charCodeAt(i) & 255
  }
  const short = wide.length < utf8.length
  const body = short ? wide : utf8
  // 第一個位元組：最高位記用哪一種編碼，其他 7 位是檢查碼
  const bytes = [(short ? 128 : 0) | (hashText(text) & 127), ...body]
  return `${t.hello}${t.ends[1]}${bytes.map((b) => call(t, b >> 4) + call(t, b & 15)).join('')}`
}

const call = (t: Tongue, n: number) => t.bodies[n >> 2] + t.ends[n & 3]

/** 哪一國的話；不是的話回傳 null */
export const tongueOf = (text: string) => TONGUES.find((t) => text.includes(t.hello)) ?? null

/** 一聲一聲拆開 */
export function calls(text: string, t: Tongue): number[] {
  const start = text.indexOf(t.hello)
  const rest = text.slice(start + t.hello.length + 1)
  // 長的先比對：「汪汪」不能被看成兩聲「汪」
  const bodies = [...t.bodies].sort((a, b) => b.length - a.length)
  const pattern = new RegExp(`(${bodies.join('|')})([${t.ends.join('')}])`, 'g')
  return [...rest.matchAll(pattern)].map((m) => t.bodies.indexOf(m[1]) * 4 + t.ends.indexOf(m[2]))
}

export function understand(text: string): { text: string; tongue: Tongue } | { error: string } {
  const t = tongueOf(text)
  if (!t) return { error: '這不是動物的話，是人話。' }
  const list = calls(text, t)
  if (list.length < 2 || list.length % 2) return { error: '有幾聲沒聽清楚，請把整段都複製過來。' }
  const bytes = Array.from({ length: list.length / 2 }, (_, i) => list[i * 2] * 16 + list[i * 2 + 1])
  const [head, ...body] = bytes
  const out = head & 128 ? String.fromCharCode(...Array.from({ length: body.length >> 1 }, (_, i) => body[i * 2] * 256 + body[i * 2 + 1])) : new TextDecoder().decode(new Uint8Array(body))
  if ((hashText(out) & 127) !== (head & 127)) return { error: '好像有人改過其中幾聲，聽不懂了。' }
  return { text: out, tongue: t }
}

/** 把前面幾聲念出來；回傳總共幾秒 */
export function chant(text: string, t: Tongue, limit = 16): number {
  const a = audio()
  if (!a) return 0
  let at = 0.05
  for (const n of calls(text, t).slice(0, limit)) {
    const body = n >> 2
    const end = n & 3
    // 結尾決定語調：上揚、下降、短促
    const bend = [0.8, 1.05, 1.45, 0.9][end]
    at += VOICES[t.id](a.ctx, a.out, at, body, bend) + 0.09
  }
  return at
}

type Voice = (ctx: AudioContext, out: AudioNode, at: number, body: number, bend: number) => number

/** 一條嗓子：鋸齒波經過兩個共鳴，口型從 from 變到 to */
export function throat(ctx: BaseAudioContext, out: AudioNode, at: number, o: { pitch: number[]; mouth: number[]; second: number[]; length: number; volume?: number; wobble?: number; breath?: number }) {
  const start = ctx.currentTime + at
  const end = start + o.length
  const osc = ctx.createOscillator()
  osc.type = 'sawtooth'
  const curve = (p: AudioParam, list: number[]) => {
    p.setValueAtTime(list[0], start)
    list.slice(1).forEach((v, i) => p.linearRampToValueAtTime(v, start + (o.length * (i + 1)) / (list.length - 1)))
  }
  curve(osc.frequency, o.pitch)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(o.volume ?? 0.5, start + Math.min(0.05, o.length * 0.3))
  gain.gain.setValueAtTime(o.volume ?? 0.5, start + o.length * 0.6)
  gain.gain.exponentialRampToValueAtTime(0.0001, end)
  if (o.wobble) {
    const lfo = ctx.createOscillator()
    const depth = ctx.createGain()
    lfo.frequency.value = o.wobble
    depth.gain.value = o.pitch[0] * 0.09
    lfo.connect(depth).connect(osc.frequency)
    lfo.start(start)
    lfo.stop(end)
  }
  for (const [list, q, level] of [[o.mouth, 5, 1], [o.second, 7, 0.6]] as const) {
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = q
    curve(f.frequency, [...list])
    const g = ctx.createGain()
    g.gain.value = level
    osc.connect(f).connect(g).connect(gain)
    if (o.breath) {
      const n = ctx.createBufferSource()
      n.buffer = whiteNoise(ctx)
      const ng = ctx.createGain()
      ng.gain.value = o.breath
      n.connect(ng).connect(f)
      n.start(start)
      n.stop(end)
    }
  }
  gain.connect(out)
  osc.start(start)
  osc.stop(end + 0.02)
  return o.length
}

const VOICES: Record<string, Voice> = {
  cat: (ctx, out, at, body, bend) => {
    if (body === 2) {
      // 呼嚕：低沉的噪音一陣一陣
      for (let i = 0; i < 9; i++) hiss({ at: at + i * 0.045, freq: 190, q: 2, attack: 0.012, release: 0.03, volume: 0.35, out })
      return 0.42
    }
    const p = body === 1 ? 760 : body === 3 ? 520 : 620
    const length = body === 1 ? 0.24 : body === 3 ? 0.62 : 0.42
    return throat(ctx, out, at, { pitch: [p * 0.85, p * 1.15, p * bend], mouth: [500, 1500, 700], second: [2200, 2900, 1700], length, breath: 0.05 })
  },
  dog: (ctx, out, at, body, bend) => {
    if (body === 1) return throat(ctx, out, at, { pitch: [260, 480, 460, 300 * bend], mouth: [420, 700, 700, 450], second: [900, 1100, 1100, 800], length: 0.7 })
    if (body === 3) return throat(ctx, out, at, { pitch: [330, 300 * bend], mouth: [380, 320], second: [800, 700], length: 0.3, volume: 0.35 })
    const bark = (t: number) => throat(ctx, out, t, { pitch: [420 * bend, 170], mouth: [900, 500], second: [1700, 1100], length: 0.13, breath: 0.5, volume: 0.6 })
    bark(at)
    if (body === 2) bark(at + 0.19)
    return body === 2 ? 0.32 : 0.14
  },
  duck: (ctx, out, at, body, bend) => {
    const quack = (t: number) => throat(ctx, out, t, { pitch: [230 * bend, 190], mouth: [1250, 950], second: [2300, 1900], length: body % 2 ? 0.12 : 0.18, volume: 0.55 })
    quack(at)
    if (body > 1) quack(at + 0.2)
    return body > 1 ? 0.38 : 0.18
  },
  sheep: (ctx, out, at, body, bend) => {
    if (body === 2) return hiss({ at, freq: 500, to: 180, q: 1, release: 0.14, volume: 0.4, out }), 0.16
    return throat(ctx, out, at, { pitch: [330, 340 * bend, 290], mouth: [700, 850, 650], second: [1500, 1700, 1400], length: body === 1 ? 0.75 : body === 3 ? 0.3 : 0.5, wobble: 9 })
  },
  baby: (ctx, out, at, body, bend) => {
    if (body === 2) return tone({ at, freq: 120, to: 60, release: 0.16, volume: 0.4, type: 'square', out }), 0.2
    return throat(ctx, out, at, { pitch: [440, 560, 470 * bend], mouth: body === 1 ? [850, 950, 800] : [350, 320, 380], second: body === 1 ? [1400, 1500, 1300] : [2700, 2800, 2500], length: body === 3 ? 0.42 : 0.3 })
  },
  engineer: (ctx, out, at, body, bend) =>
    throat(ctx, out, at, { pitch: [118, 112 * bend], mouth: [[300, 280], [480, 420], [780, 700], [600, 450]][body], second: [[1000, 900], [850, 800], [1250, 1200], [1100, 850]][body], length: 0.24, volume: 0.6 }),
  boss: (ctx, out, at, body, bend) =>
    throat(ctx, out, at, { pitch: [150, 130, 128 * bend], mouth: [[700, 450, 500], [400, 450, 500], [750, 500, 650], [450, 420, 350]][body], second: [[1200, 1100, 1300], [1800, 1300, 1300], [1300, 1100, 900], [850, 800, 2000]][body], length: 0.38, volume: 0.6 }),
}
