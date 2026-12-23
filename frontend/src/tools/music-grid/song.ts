import { whiteNoise } from '../kit/audio'
import type { Rng } from '../kit/random'

export const STEPS = 16
/** 上面 8 列是音，由高到低；下面 3 列是鼓 */
export const NOTES = 8
export const DRUMS = ['鈸', '小鼓', '大鼓']
export const ROWS = NOTES + DRUMS.length

export const SCALES = [
  { id: 'penta', name: '五聲音階', note: '亂按也不會難聽', semis: [0, 2, 4, 7, 9, 12, 14, 16] },
  { id: 'major', name: '大調', note: 'Do Re Mi Fa Sol La Si Do', semis: [0, 2, 4, 5, 7, 9, 11, 12] },
  { id: 'japan', name: '和風', note: '祭典、櫻花、忍者', semis: [0, 1, 5, 7, 8, 12, 13, 17] },
  { id: 'okinawa', name: '沖繩', note: '海邊、三線、鳳梨', semis: [0, 4, 5, 7, 11, 12, 16, 17] },
  { id: 'blues', name: '藍調', note: '今天又加班了', semis: [0, 3, 5, 6, 7, 10, 12, 15] },
] as const
export const VOICES = [
  { id: 'box', name: '音樂盒' },
  { id: 'chip', name: '紅白機' },
  { id: 'wood', name: '木琴' },
  { id: 'pluck', name: '撥弦' },
  { id: 'organ', name: '風琴' },
] as const
export type VoiceId = (typeof VOICES)[number]['id']

export type Song = {
  /** 每一列 16 個位元，最高位是第一拍 */
  rows: number[]
  bpm: number
  scale: number
  voice: number
}
export const EMPTY: Song = { rows: Array<number>(ROWS).fill(0), bpm: 110, scale: 0, voice: 0 }

export const bitAt = (step: number) => 1 << (STEPS - 1 - step)
export const isOn = (song: Song, row: number, step: number) => (song.rows[row] & bitAt(step)) !== 0
export const paint = (song: Song, row: number, step: number, on: boolean): Song => ({
  ...song,
  rows: song.rows.map((bits, r) => (r !== row ? bits : on ? bits | bitAt(step) : bits & ~bitAt(step))),
})

/** 「x..x」寫的樂譜 */
const draw = (lines: string[]) => lines.map((l) => [...l.replace(/\s/g, '')].reduce((bits, ch, i) => (ch === 'x' ? bits | bitAt(i) : bits), 0))
/** 旋律：每一拍是第幾個音（1 是最低音），0 是休息 */
const melody = (list: number[]) => Array.from({ length: NOTES }, (_, r) => list.reduce((bits, n, i) => (n === NOTES - r ? bits | bitAt(i) : bits), 0))

export const PRESETS: { name: string; song: Song }[] = [
  {
    name: '夜市散步',
    song: {
      rows: draw(['........ ......x.', '......x. ........', '...x.... x.......', 'x....... ..x.....', '....x... ....x...', '........ x.......', 'x.....x. ........', '....x... ....x..x', '..x...x. ..x...x.', '....x... ....x...', 'x..x.... x.x.....']),
      bpm: 112,
      scale: 0,
      voice: 0,
    },
  },
  { name: '小星星', song: { rows: [...melody([1, 1, 5, 5, 6, 6, 5, 0, 4, 4, 3, 3, 2, 2, 1, 0]), ...draw(['x.x.x.x. x.x.x.x.', '..x...x. ..x...x.', 'x...x... x...x...'])], bpm: 76, scale: 1, voice: 0 } },
  { name: '兩隻老虎', song: { rows: [...melody([1, 2, 3, 1, 1, 2, 3, 1, 3, 4, 5, 0, 3, 4, 5, 0]), ...draw(['................', '....x... ....x..x', 'x.x...x. x.x...x.'])], bpm: 96, scale: 1, voice: 2 } },
  { name: '打王關', song: { rows: draw(['........ ....x...', '......x. ......x.', '..x...x. ........', 'x...x... x.......', '........ ..x.....', '.x...... .x...x..', '...x.x.x ...x....', 'x.x.x.x. x.x.x.xx', 'x.x.x.x. x.x.x.x.', '....x... ....x..x', 'x..x..x. x..x..x.']), bpm: 156, scale: 4, voice: 1 } },
  { name: '溫泉旅館', song: { rows: draw(['........ ........', 'x....... ........', '..x..... x.......', '....x... ..x.....', '......x. ....x...', '........ ........', 'x....... ......x.', '....x... x.......', '........ ........', '........ ......x.', 'x....... ........']), bpm: 66, scale: 2, voice: 3 } },
  { name: '島嶼午後', song: { rows: draw(['........ ........', '..x..... ..x.....', '...x.... ...x.x..', 'x...x... x.......', '.....x.. ........', '......x. ......x.', '........ ....x...', 'x...x... x...x...', '..x...x. ..x...x.', '....x... ....x...', 'x.....x. x.......']), bpm: 98, scale: 3, voice: 3 } },
]

/** 亂數編一首：旋律一次跳不遠，鼓用常見的節奏改一改 */
export function randomSong(rng: Rng): Song {
  const line: number[] = []
  let at = rng.range(3, 6)
  for (let i = 0; i < STEPS; i++) {
    const strong = i % 4 === 0
    if (rng.chance(strong ? 0.9 : i % 2 ? 0.28 : 0.6)) {
      at = Math.max(1, Math.min(NOTES, at + rng.pick([-2, -1, -1, 0, 1, 1, 2, strong ? 3 : 1])))
      line.push(at)
    } else line.push(0)
  }
  const rows = melody(line)
  // 每四拍墊一個低音
  for (let i = 0; i < STEPS; i += 4) rows[NOTES - 1 - rng.int(2)] |= bitAt(i)
  const [hat, snare, kick] = rng.pick([
    ['..x...x. ..x...x.', '....x... ....x...', 'x...x... x...x...'],
    ['x.x.x.x. x.x.x.x.', '....x... ....x..x', 'x..x.... x.x.....'],
    ['x..x..x. x..x..x.', '...x.... ..x.....', 'x.....x. ....x...'],
    ['........ ........', '..x..x.. ..x..x..', 'x...x... x...x...'],
  ])
  return { rows: [...rows, ...draw([hat, snare, kick])], bpm: 80 + rng.int(9) * 8, scale: rng.pick([0, 0, 2, 3, 4]), voice: rng.int(VOICES.length) }
}

/** 分享用的短碼：每列 4 個十六進位，後面是速度、音階、音色 */
export const encodeSong = (s: Song) => `${s.rows.map((r) => r.toString(16).padStart(4, '0')).join('')}-${s.bpm}-${s.scale}${s.voice}`
export function decodeSong(code: string): Song | null {
  const m = new RegExp(`^([0-9a-f]{${ROWS * 4}})-(\\d{2,3})-(\\d)(\\d)$`).exec(code)
  if (!m) return null
  const [bpm, scale, voice] = [Number(m[2]), Number(m[3]), Number(m[4])]
  if (bpm < 50 || bpm > 220 || !SCALES[scale] || !VOICES[voice]) return null
  return { rows: Array.from({ length: ROWS }, (_, i) => parseInt(m[1].slice(i * 4, i * 4 + 4), 16)), bpm, scale, voice }
}

/** 一格是半拍 */
export const stepSeconds = (song: Song) => 60 / song.bpm / 2

function blip(ctx: BaseAudioContext, out: AudioNode, t: number, o: { freq: number; to?: number; type?: OscillatorType; hold?: number; release: number; volume: number }) {
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = o.type ?? 'sine'
  osc.frequency.setValueAtTime(o.freq, t)
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.release * 0.5)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(o.volume, t + 0.004)
  g.gain.setValueAtTime(o.volume, t + 0.004 + (o.hold ?? 0))
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.004 + (o.hold ?? 0) + o.release)
  osc.connect(g).connect(out)
  osc.start(t)
  osc.stop(t + (o.hold ?? 0) + o.release + 0.02)
}
function burst(ctx: BaseAudioContext, out: AudioNode, t: number, type: BiquadFilterType, freq: number, release: number, volume: number) {
  const s = ctx.createBufferSource()
  s.buffer = whiteNoise(ctx)
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  const g = ctx.createGain()
  g.gain.setValueAtTime(volume, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + release)
  s.connect(f).connect(g).connect(out)
  s.start(t, (t * 7) % 1.5)
  s.stop(t + release + 0.02)
}

const PLAY: Record<VoiceId, (ctx: BaseAudioContext, out: AudioNode, t: number, freq: number) => void> = {
  box: (ctx, out, t, f) => [[2, 0.2, 1.1], [4.02, 0.07, 0.6], [10.9, 0.025, 0.12]].forEach(([k, volume, release]) => blip(ctx, out, t, { freq: f * k, volume, release })),
  chip: (ctx, out, t, f) => blip(ctx, out, t, { freq: f, type: 'square', hold: 0.07, release: 0.1, volume: 0.1 }),
  wood: (ctx, out, t, f) => [[1, 0.28, 0.3], [4, 0.09, 0.09], [9.2, 0.04, 0.03]].forEach(([k, volume, release]) => blip(ctx, out, t, { freq: f * k, volume, release })),
  pluck: (ctx, out, t, f) => {
    blip(ctx, out, t, { freq: f, type: 'triangle', release: 0.8, volume: 0.24 })
    blip(ctx, out, t, { freq: f * 2, type: 'sawtooth', release: 0.1, volume: 0.05 })
  },
  organ: (ctx, out, t, f) => [[1, 0.12], [2, 0.08], [3, 0.04], [0.5, 0.06]].forEach(([k, volume]) => blip(ctx, out, t, { freq: f * k, volume, hold: 0.16, release: 0.09 })),
}

/** 在 t 秒的時候演奏第 step 格；即時播放和離線存檔用同一套 */
export function playStep(ctx: BaseAudioContext, out: AudioNode, song: Song, step: number, t: number) {
  const { semis } = SCALES[song.scale]
  for (let r = 0; r < NOTES; r++) if (isOn(song, r, step)) PLAY[VOICES[song.voice].id](ctx, out, t, 261.63 * 2 ** (semis[NOTES - 1 - r] / 12))
  if (isOn(song, NOTES, step)) burst(ctx, out, t, 'highpass', 7500, 0.06, 0.22)
  if (isOn(song, NOTES + 1, step)) {
    burst(ctx, out, t, 'bandpass', 1900, 0.15, 0.55)
    blip(ctx, out, t, { freq: 200, to: 140, type: 'triangle', release: 0.09, volume: 0.25 })
  }
  if (isOn(song, NOTES + 2, step)) blip(ctx, out, t, { freq: 150, to: 45, release: 0.26, volume: 0.6 })
}

/** 整首算成一段聲音；loops 是重複幾次 */
export async function renderSong(song: Song, loops: number): Promise<AudioBuffer> {
  const rate = 44100
  const step = stepSeconds(song)
  const ctx = new OfflineAudioContext(1, Math.ceil((step * STEPS * loops + 1.2) * rate), rate)
  const limiter = ctx.createDynamicsCompressor()
  limiter.connect(ctx.destination)
  for (let i = 0; i < STEPS * loops; i++) playStep(ctx, limiter, song, i % STEPS, 0.02 + i * step)
  return ctx.startRendering()
}
