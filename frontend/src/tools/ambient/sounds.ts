import { whiteNoise } from '../kit/audio'

// 每一種環境音都是即時合成的：連續的聲音是濾過的噪音加上緩慢起伏，零星的聲音（雨滴、蟲鳴、柴火）用計時器隨機觸發

/** 開始播放，回傳停止的函式 */
type Start = (c: AudioContext, out: AudioNode) => () => void

export type Sound = { id: string; icon: string; name: string; start: Start }

type NoiseOptions = { type?: BiquadFilterType; freq: number; q?: number; gain: number; /** 起伏：每秒幾次、幅度 0～1 */ sway?: [rate: number, depth: number]; /** 頻率跟著起伏多少 Hz */ sweep?: number; rate?: number }

function noise(c: AudioContext, out: AudioNode, { type = 'lowpass', freq, q = 0.7, gain, sway, sweep = 0, rate = 1 }: NoiseOptions): () => void {
  const source = c.createBufferSource()
  source.buffer = whiteNoise(c)
  source.loop = true
  source.playbackRate.value = rate
  const filter = c.createBiquadFilter()
  filter.type = type
  filter.frequency.value = freq
  filter.Q.value = q
  const level = c.createGain()
  level.gain.value = gain
  source.connect(filter).connect(level).connect(out)
  source.start(0, Math.random())
  const nodes: AudioScheduledSourceNode[] = [source]
  if (sway) {
    // 兩個週期不成倍數的慢波疊在一起，聽起來才不會規律
    for (const [ratio, part] of [[1, 0.65], [0.37, 0.35]]) {
      const lfo = c.createOscillator()
      lfo.frequency.value = sway[0] * ratio
      const depth = c.createGain()
      depth.gain.value = gain * sway[1] * part
      lfo.connect(depth).connect(level.gain)
      if (sweep) {
        const bend = c.createGain()
        bend.gain.value = sweep * part
        lfo.connect(bend).connect(filter.frequency)
      }
      lfo.start(0)
      nodes.push(lfo)
    }
  }
  return () => {
    for (const n of nodes) n.stop()
    level.disconnect()
  }
}

/** 隨機的時間觸發一次 */
function sometimes(min: number, max: number, play: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const next = () => {
    timer = setTimeout(
      () => {
        play()
        next()
      },
      (min + Math.random() * (max - min)) * 1000,
    )
  }
  next()
  return () => clearTimeout(timer)
}

function ping(c: AudioContext, out: AudioNode, o: { freq: number; to?: number; release: number; volume: number; at?: number; attack?: number; type?: OscillatorType; pan?: number }) {
  const t = c.currentTime + (o.at ?? 0) + 0.01
  const osc = c.createOscillator()
  osc.type = o.type ?? 'sine'
  osc.frequency.setValueAtTime(o.freq, t)
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.release)
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(o.volume, t + (o.attack ?? 0.004))
  g.gain.exponentialRampToValueAtTime(0.0001, t + (o.attack ?? 0.004) + o.release)
  const pan = c.createStereoPanner()
  pan.pan.value = o.pan ?? 0
  osc.connect(g).connect(pan).connect(out)
  osc.start(t)
  osc.stop(t + o.release + 0.1)
}

function burst(c: AudioContext, out: AudioNode, o: { freq: number; to?: number; q?: number; type?: BiquadFilterType; attack?: number; release: number; volume: number; at?: number; pan?: number }) {
  const t = c.currentTime + (o.at ?? 0) + 0.01
  const source = c.createBufferSource()
  source.buffer = whiteNoise(c)
  source.loop = true
  const f = c.createBiquadFilter()
  f.type = o.type ?? 'bandpass'
  f.frequency.setValueAtTime(o.freq, t)
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.release)
  f.Q.value = o.q ?? 1
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(o.volume, t + (o.attack ?? 0.003))
  g.gain.exponentialRampToValueAtTime(0.0001, t + (o.attack ?? 0.003) + o.release)
  const pan = c.createStereoPanner()
  pan.pan.value = o.pan ?? 0
  source.connect(f).connect(g).connect(pan).connect(out)
  source.start(t, Math.random() * 1.5)
  source.stop(t + (o.attack ?? 0.003) + o.release + 0.1)
}

const side = () => Math.random() * 1.6 - 0.8
const all =
  (...stops: (() => void)[]) =>
  () =>
    stops.forEach((stop) => stop())

export const SOUNDS: readonly Sound[] = [
  {
    id: 'rain', icon: '🌧️', name: '下雨',
    start: (c, out) =>
      all(
        noise(c, out, { type: 'bandpass', freq: 5200, q: 0.35, gain: 0.2, sway: [0.07, 0.25] }),
        noise(c, out, { freq: 700, gain: 0.12, sway: [0.05, 0.3] }),
        sometimes(0.02, 0.12, () => burst(c, out, { freq: 2500 + Math.random() * 4000, q: 5, release: 0.02, volume: 0.05 + Math.random() * 0.1, pan: side() })),
      ),
  },
  {
    id: 'thunder', icon: '⛈️', name: '遠方的雷',
    start: (c, out) => {
      const boom = () => {
        const pan = side() * 0.6
        burst(c, out, { type: 'lowpass', freq: 420, to: 60, attack: 0.08 + Math.random() * 0.3, release: 4 + Math.random() * 3, volume: 0.9, pan })
        for (let i = 0; i < 4; i++) burst(c, out, { type: 'lowpass', freq: 200, to: 50, at: 0.3 + Math.random() * 2.2, attack: 0.15, release: 1.6, volume: 0.6, pan })
      }
      const first = setTimeout(boom, 800)
      return all(() => clearTimeout(first), sometimes(9, 26, boom))
    },
  },
  {
    id: 'wave', icon: '🌊', name: '海浪',
    start: (c, out) => all(noise(c, out, { freq: 900, gain: 0.34, sway: [0.11, 0.85], sweep: 520 }), noise(c, out, { type: 'highpass', freq: 3800, gain: 0.05, sway: [0.11, 0.95] }), noise(c, out, { freq: 160, gain: 0.3 })),
  },
  {
    id: 'stream', icon: '🏞️', name: '小溪',
    start: (c, out) =>
      all(
        noise(c, out, { type: 'bandpass', freq: 1500, q: 0.6, gain: 0.16, sway: [0.6, 0.3], sweep: 260 }),
        sometimes(0.03, 0.16, () => {
          const f = 500 + Math.random() * 1100
          ping(c, out, { freq: f, to: f * 1.5, release: 0.05 + Math.random() * 0.05, volume: 0.05, pan: side() })
        }),
      ),
  },
  { id: 'wind', icon: '🍃', name: '風', start: (c, out) => all(noise(c, out, { type: 'bandpass', freq: 480, q: 1.6, gain: 0.55, sway: [0.09, 0.8], sweep: 260 }), noise(c, out, { type: 'bandpass', freq: 900, q: 4, gain: 0.2, sway: [0.14, 0.9], sweep: 330 })) },
  {
    id: 'fire', icon: '🔥', name: '營火',
    start: (c, out) =>
      all(
        noise(c, out, { freq: 260, gain: 0.55, sway: [0.9, 0.35] }),
        sometimes(0.03, 0.35, () => burst(c, out, { freq: 1200 + Math.random() * 3200, q: 2.5, release: 0.012 + Math.random() * 0.03, volume: Math.random() ** 3 * 0.9 + 0.05, pan: side() * 0.6 })),
      ),
  },
  {
    id: 'cricket', icon: '🦗', name: '夏夜蟲鳴',
    start: (c, out) =>
      all(
        ...[4100, 4550, 3700].map((freq, k) =>
          sometimes(0.5 + k * 0.4, 1.2 + k * 0.9, () => {
            const pan = side()
            const n = 3 + Math.floor(Math.random() * 3)
            for (let i = 0; i < n; i++) ping(c, out, { freq: freq + Math.random() * 60, at: i * 0.055, attack: 0.012, release: 0.03, volume: 0.07, pan })
          }),
        ),
        noise(c, out, { type: 'bandpass', freq: 5600, q: 14, gain: 0.1, sway: [7, 0.8] }),
      ),
  },
  {
    id: 'bird', icon: '🐦', name: '早晨的鳥',
    start: (c, out) =>
      sometimes(0.7, 3.4, () => {
        const pan = side()
        const base = 2300 + Math.random() * 1700
        const n = 1 + Math.floor(Math.random() * 6)
        for (let i = 0; i < n; i++) ping(c, out, { freq: base * (0.9 + Math.random() * 0.25), to: base * (0.75 + Math.random() * 0.6), at: i * (0.09 + Math.random() * 0.06), attack: 0.015, release: 0.07 + Math.random() * 0.06, volume: 0.08, pan })
      }),
  },
  {
    id: 'frog', icon: '🐸', name: '田裡的青蛙',
    start: (c, out) =>
      all(
        ...[0, 1, 2].map((k) =>
          sometimes(0.9 + k * 0.6, 2.6 + k, () => {
            const pan = side()
            const f = 260 + k * 90 + Math.random() * 30
            for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++)
              for (let j = 0; j < 6; j++) ping(c, out, { freq: f * 2.6, to: f * 2.1, at: i * 0.32 + j * 0.022, attack: 0.003, release: 0.018, volume: 0.1, type: 'triangle', pan })
          }),
        ),
      ),
  },
  {
    id: 'cafe', icon: '☕', name: '咖啡廳',
    start: (c, out) =>
      all(
        // 聽不清楚內容的人聲：幾個共振峰慢慢飄
        ...[320, 520, 760, 1150].map((f, i) => noise(c, out, { type: 'bandpass', freq: f, q: 5, gain: 0.3 - i * 0.055, sway: [0.9 + i * 0.63, 0.75], sweep: 60 })),
        sometimes(1.5, 6, () => {
          const f = 2400 + Math.random() * 1800
          const pan = side()
          for (const [r, v] of [[1, 0.06], [2.76, 0.035], [5.4, 0.015]]) ping(c, out, { freq: f * r, attack: 0.001, release: 0.35 / r + 0.08, volume: v, pan })
        }),
        sometimes(18, 45, () => burst(c, out, { type: 'highpass', freq: 3000, attack: 0.4, release: 2.2, volume: 0.09, pan: 0.5 })),
      ),
  },
  {
    id: 'train', icon: '🚃', name: '夜車',
    start: (c, out) => {
      const clack = (at: number, v: number) => {
        burst(c, out, { type: 'lowpass', freq: 480, at, release: 0.09, volume: 0.7 * v })
        burst(c, out, { freq: 1500, at, release: 0.03, volume: 0.12 * v })
      }
      const loop = setInterval(() => {
        clack(0, 1)
        clack(0.13, 0.8)
        clack(0.62, 0.6)
        clack(0.75, 0.5)
      }, 1480)
      return all(() => clearInterval(loop), noise(c, out, { freq: 210, gain: 0.55, sway: [0.3, 0.2] }), noise(c, out, { type: 'bandpass', freq: 640, q: 1, gain: 0.07 }))
    },
  },
  {
    id: 'fan', icon: '🌀', name: '老電風扇',
    start: (c, out) => all(noise(c, out, { type: 'bandpass', freq: 420, q: 0.5, gain: 0.34, sway: [11, 0.22] }), noise(c, out, { freq: 140, gain: 0.3 }), sometimes(5.8, 6.2, () => burst(c, out, { freq: 2100, q: 6, release: 0.03, volume: 0.08 }))),
  },
  {
    id: 'vinyl', icon: '💿', name: '黑膠雜音',
    start: (c, out) => all(noise(c, out, { type: 'highpass', freq: 5000, gain: 0.018 }), noise(c, out, { freq: 90, gain: 0.2, sway: [0.55, 0.3] }), sometimes(0.04, 0.5, () => burst(c, out, { freq: 2600 + Math.random() * 2500, q: 1.5, attack: 0.001, release: 0.006, volume: 0.04 + Math.random() ** 4 * 0.4, pan: side() * 0.4 }))),
  },
  {
    id: 'purr', icon: '🐈', name: '貓呼嚕',
    start: (c, out) => {
      // 吸氣和吐氣交替，每秒約 25 下的震動
      const breath = c.createGain()
      breath.gain.value = 0.6
      breath.connect(out)
      const lfo = c.createOscillator()
      lfo.frequency.value = 0.34
      const depth = c.createGain()
      depth.gain.value = 0.34
      lfo.connect(depth).connect(breath.gain)
      lfo.start()
      const stop = all(noise(c, breath, { freq: 190, gain: 1.1, sway: [25, 0.95] }), noise(c, breath, { type: 'bandpass', freq: 420, q: 1, gain: 0.16, sway: [25, 0.9] }))
      return () => {
        stop()
        lfo.stop()
        breath.disconnect()
      }
    },
  },
  {
    id: 'clock', icon: '🕰️', name: '時鐘滴答',
    start: (c, out) => {
      let n = 0
      const timer = setInterval(() => {
        const f = n++ % 2 ? 2100 : 2700
        burst(c, out, { freq: f, q: 7, attack: 0.001, release: 0.02, volume: 0.5 })
        ping(c, out, { freq: f / 3, attack: 0.001, release: 0.03, volume: 0.05 })
      }, 1000)
      return () => clearInterval(timer)
    },
  },
  {
    id: 'bell', icon: '🎐', name: '風鈴',
    start: (c, out) =>
      sometimes(0.8, 5, () => {
        const scale = [1047, 1175, 1319, 1568, 1760, 2093]
        for (let i = 0; i < 1 + Math.floor(Math.random() * 4); i++) {
          const f = scale[Math.floor(Math.random() * scale.length)]
          const at = i * (0.08 + Math.random() * 0.25)
          const pan = side()
          for (const [r, v, d] of [[1, 0.07, 2.4], [2.76, 0.03, 1.1], [5.4, 0.012, 0.5]]) ping(c, out, { freq: f * r, at, attack: 0.002, release: d, volume: v, pan })
        }
      }),
  },
  {
    id: 'piano', icon: '🎹', name: '隨手彈的琴',
    start: (c, out) => {
      const scale = [130.8, 164.8, 196, 220, 246.9, 261.6, 293.7, 329.6, 392, 440, 493.9, 523.3, 587.3, 659.3]
      let last = 6
      return sometimes(0.5, 3, () => {
        last = Math.max(0, Math.min(scale.length - 1, last + Math.floor(Math.random() * 7) - 3))
        const notes = Math.random() < 0.3 ? [last, Math.max(0, last - 4)] : [last]
        for (const n of notes) for (const [r, v, d] of [[1, 0.13, 3.2], [2, 0.045, 1.8], [3, 0.02, 1.1], [4.02, 0.008, 0.7]]) ping(c, out, { freq: scale[n] * r, attack: 0.006, release: d, volume: v, type: 'sine' })
      })
    },
  },
  { id: 'brown', icon: '🟤', name: '棕噪音', start: (c, out) => all(noise(c, out, { freq: 120, q: 0.3, gain: 1 }), noise(c, out, { freq: 420, q: 0.2, gain: 0.2 })) },
]

export const PRESETS: { value: string; label: string; mix: Record<string, number> }[] = [
  { value: 'cafe', label: '☕ 雨天的咖啡廳', mix: { rain: 45, cafe: 55, vinyl: 40, piano: 45 } },
  { value: 'camp', label: '⛺ 山上露營', mix: { fire: 70, cricket: 40, stream: 35, wind: 20 } },
  { value: 'train', label: '🌃 夜車回家', mix: { train: 70, rain: 30, thunder: 20 } },
  { value: 'grandma', label: '👵 阿嬤家的午後', mix: { fan: 60, clock: 25, cricket: 20, bell: 40 } },
  { value: 'cat', label: '🐈 抱著貓睡覺', mix: { purr: 80, rain: 25, clock: 10 } },
  { value: 'farm', label: '🌾 鄉下的晚上', mix: { frog: 55, cricket: 45, wind: 25 } },
  { value: 'sea', label: '🏖️ 海邊發呆', mix: { wave: 75, bird: 25, bell: 25 } },
  { value: 'focus', label: '🧠 專心', mix: { brown: 70, fan: 25 } },
]
