// 混音台：每個聲音在場上都有位置（`Spot`），遠的小聲、悶、殘響多，左右照鏡頭的方向，在背後的再悶一點。
// 分四條線：大場面（重擊、大招、吼聲）、普通攻擊打中、小聲音（法術、腳步、介面）、墊在底下的（配樂和風）；
// 大場面來的時候後面三條讓開，聽起來才有輕重，不會全部糊成一團。
import { LOOP_PAD, LOOPS, type Bank, type Kind } from './sfx'

/** 聲音從哪裡來；null 是自己身上，不分遠近左右 */
export type At = { x: number; y: number; z: number } | null

/** 整體音量 */
const MASTER = 0.5
/** 四條線平常各多大聲：一直在響的比大場面小，重擊來的時候才有份量 */
const BIG = 1
const MID = 0.72
const SMALL = 0.5
const BED = 0.82
/** 同時最多幾個有位置的小聲音 */
const CROWD = 26
/** 離這麼遠，音量剩一半 */
const HALF = 28
/** 不要隨便改音高的：有音高的會跟配樂打架，吼聲一放慢就變成引擎聲 */
const TUNED = new Set<Kind>(['bells', 'gong', 'roar', 'swell'])

/** 聽的人：在哪裡（自己的角色）、右手邊是哪個方向（鏡頭的） */
interface Ear {
  x: number
  y: number
  z: number
  rx: number
  rz: number
}

interface Loop {
  spot: Spot
  src: AudioBufferSourceNode
  gain: GainNode
  /** 下一次更新音量的時間、完全安靜下來的時間 */
  next: number
  until: number
}

/** 播一個音檔的細節 */
interface Play {
  delay?: number
  /** 倍速：小於 1 又慢又低，聽起來比較大 */
  rate?: number
  /** 幾秒後收掉，不把尾巴播完 */
  hold?: number
  /** 兩個版本一左一右一起播：大到把整個畫面包住的聲音 */
  wide?: boolean
}

/** 場上的一個聲源：同一下的每一層聲音都接到同一條線上，一起照距離變小、變悶、分左右 */
export class Spot {
  /** 這之後就沒有聲音了 */
  until = 0
  /** 多近：1 是在自己身上，越遠越接近 0 */
  near = 1
  private readonly mixer: Mixer
  /** 這個聲源的每一層都接到這裡 */
  readonly entry: GainNode
  private readonly dull: BiquadFilterNode | null = null
  private readonly side: StereoPannerNode | null = null
  private readonly send: GainNode
  private readonly far: number
  private readonly wet: number
  private at: At
  /** 上一次擺的時候偏哪邊、多近 */
  private panned = 0
  private heard = 0

  /** `far`：再當作遠幾公尺；`wet`：殘響是平常的幾倍 */
  constructor(mixer: Mixer, out: AudioNode, at: At, far = 0, wet = 1) {
    const ctx = mixer.ctx
    this.mixer = mixer
    this.far = far
    this.wet = wet
    this.at = at && { x: at.x, y: at.y, z: at.z }
    this.entry = ctx.createGain()
    this.send = ctx.createGain()
    this.send.gain.value = 0.16 * wet
    this.send.connect(mixer.verb)
    if (at) {
      this.dull = ctx.createBiquadFilter()
      this.dull.type = 'lowpass'
      this.dull.Q.value = 0.4
      this.side = ctx.createStereoPanner()
      this.entry.connect(this.dull).connect(this.side)
      this.side.connect(out)
      this.side.connect(this.send)
      this.aim(true)
    } else {
      this.entry.connect(out)
      this.entry.connect(this.send)
    }
  }

  move(at: At) {
    if (at && this.at) {
      this.at.x = at.x
      this.at.y = at.y
      this.at.z = at.z
    }
  }

  /** 照聽的人現在的位置和方向擺好；`now` 是剛出現，不用慢慢滑過去 */
  aim(now = false) {
    if (!this.at || !this.dull || !this.side) return
    const ear = this.mixer.ear
    const dx = this.at.x - ear.x
    const dz = this.at.z - ear.z
    const flat = Math.hypot(dx, dz)
    const d = Math.hypot(flat, this.at.y - ear.y) + this.far
    // 就在腳邊的不分左右，免得走過去的時候從一隻耳朵跳到另一隻
    const k = Math.min(1, flat / 5) / Math.max(0.01, flat)
    const right = (dx * ear.rx + dz * ear.rz) * k
    const back = Math.max(0, dz * ear.rx - dx * ear.rz) * k
    const pan = right * 0.75
    const dull = (20000 / (1 + (d / 26) ** 1.5)) * (1 - 0.45 * back)
    this.near = 1 / (1 + d / HALF)
    if (now) {
      this.side.pan.value = pan
      this.dull.frequency.value = dull
      this.entry.gain.value = this.near
      this.send.gain.value = (0.12 + (0.5 * d) / (d + 30)) * this.wet
    } else {
      if (Math.abs(pan - this.panned) < 0.02 && Math.abs(this.near - this.heard) < 0.02) return
      const t = this.mixer.ctx.currentTime
      this.side.pan.setTargetAtTime(pan, t, 0.03)
      this.dull.frequency.setTargetAtTime(dull, t, 0.05)
      this.entry.gain.setTargetAtTime(this.near, t, 0.05)
    }
    this.panned = pan
    this.heard = this.near
  }

  close() {
    this.entry.disconnect()
    this.send.disconnect()
  }

  /** 播一種音檔（隨便挑一個版本，音高和大小聲每次差一點） */
  play(kind: Kind, volume: number, { delay = 0, rate = 1, hold = 0, wide = false }: Play = {}) {
    if (wide) {
      this.take(kind, volume * 0.75, delay, rate, hold, -0.7)
      this.take(kind, volume * 0.75, delay + 0.011, rate * 0.97, hold, 0.7)
    } else this.take(kind, volume, delay, rate, hold, 0)
  }

  /** 音檔最後面最大聲的那種（`swell`）：對齊成 `seconds` 秒後剛好播完 */
  rise(kind: Kind, volume: number, seconds: number) {
    const take = this.mixer.bank.pick(kind)
    if (!take) return
    const spare = take.buffer.duration - take.start - seconds
    this.source(take.buffer, volume, Math.max(0, -spare), 1, take.start + Math.max(0, spare), 0, 0)
  }

  private take(kind: Kind, volume: number, delay: number, rate: number, hold: number, pan: number) {
    const take = this.mixer.bank.pick(kind)
    if (!take) return
    const r = TUNED.has(kind) ? rate : rate * (0.94 + Math.random() * 0.12)
    this.source(take.buffer, volume * (0.86 + Math.random() * 0.28), delay, r, take.start, hold, pan)
  }

  private source(buffer: AudioBuffer, volume: number, delay: number, rate: number, offset: number, hold: number, pan: number) {
    const ctx = this.mixer.ctx
    const t = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(volume, t)
    let end = t + (buffer.duration - offset) / rate
    if (hold > 0 && t + hold * 2 < end) {
      gain.gain.setTargetAtTime(0, t + hold, hold * 0.25)
      end = t + hold * 2
    }
    src.connect(gain)
    if (pan) {
      const side = ctx.createStereoPanner()
      side.pan.value = pan
      gain.connect(side).connect(this.entry)
    } else gain.connect(this.entry)
    src.start(t, offset)
    src.stop(end)
    this.until = Math.max(this.until, end)
  }

  /** 合成的音：`from` 滑到 `to` 赫茲 */
  tone(type: OscillatorType, from: number, to: number, dur: number, volume: number, delay = 0, attack = 0.004) {
    if (volume <= 0.001) return
    const ctx = this.mixer.ctx
    const t = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0008, t)
    gain.gain.exponentialRampToValueAtTime(volume, t + attack)
    gain.gain.exponentialRampToValueAtTime(0.0008, t + dur)
    osc.connect(gain).connect(this.entry)
    osc.start(t)
    osc.stop(t + dur + 0.03)
    this.until = Math.max(this.until, t + dur + 0.03)
  }

  /** 合成的雜訊：濾掉一部分，`decay` 秒內淡掉 */
  burst(freq: number, q: number, type: BiquadFilterType, volume: number, decay: number, delay = 0, sweepTo = 0, attack = 0.002) {
    if (volume <= 0.001) return
    const ctx = this.mixer.ctx
    const t = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = this.mixer.noise
    // 雜訊只有一秒，比它長的要接著播
    src.loop = true
    src.playbackRate.value = 0.8 + Math.random() * 0.4
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.setValueAtTime(freq, t)
    if (sweepTo > 0) filter.frequency.exponentialRampToValueAtTime(sweepTo, t + decay)
    filter.Q.value = q
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0008, t)
    gain.gain.exponentialRampToValueAtTime(volume, t + attack)
    gain.gain.exponentialRampToValueAtTime(0.0008, t + decay)
    src.connect(filter).connect(gain).connect(this.entry)
    src.start(t, Math.random() * 0.5)
    src.stop(t + decay + 0.02)
    this.until = Math.max(this.until, t + decay + 0.02)
  }
}

export class Mixer {
  readonly ctx: AudioContext
  readonly bank: Bank
  readonly noise: AudioBuffer
  /** 整個場地的殘響 */
  readonly verb: ConvolverNode
  readonly ear: Ear = { x: 0, y: 0, z: 0, rx: 1, rz: 0 }
  /** 不分位置的：大場面、自己身上的小聲音、配樂、炸開前那半秒唯一聽得到的聲音 */
  readonly here: Spot
  /** 不加殘響的大場面：音檔自己已經有一點了 */
  readonly bare: Spot
  readonly mine: Spot
  readonly band: Spot
  readonly alone: Spot
  private readonly mix: GainNode
  private readonly veil: BiquadFilterNode
  private readonly big: GainNode
  private readonly mid: GainNode
  private readonly small: GainNode
  private readonly bed: GainNode
  private readonly spots: Spot[] = []
  private readonly loops = new Map<string, Loop>()
  private faint = false
  private duckUntil = 0
  private duckK = 0

  constructor(ctx: AudioContext, bank: Bank, on: boolean) {
    this.ctx = ctx
    this.bank = bank
    const line = (value = 1) => {
      const g = ctx.createGain()
      g.gain.value = value
      return g
    }
    // 總音量 → 倒下時蒙上一層的低通 → 擋住爆音的限制器
    const limit = ctx.createDynamicsCompressor()
    limit.threshold.value = -9
    limit.knee.value = 8
    limit.ratio.value = 12
    limit.attack.value = 0.003
    limit.release.value = 0.2
    this.veil = ctx.createBiquadFilter()
    this.veil.type = 'lowpass'
    this.veil.frequency.value = 20000
    this.veil.Q.value = 0.5
    this.mix = line(on ? MASTER : 0)
    this.mix.connect(this.veil).connect(limit).connect(ctx.destination)
    this.big = line(BIG)
    this.mid = line(MID)
    this.small = line(SMALL)
    this.bed = line(BED)
    for (const b of [this.big, this.mid, this.small, this.bed]) b.connect(this.mix)

    // 殘響：一段越來越悶的尾巴，左右耳不一樣，爆炸和落雷才有「大」的感覺
    this.verb = ctx.createConvolver()
    const tail = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 2.6), ctx.sampleRate)
    for (let c = 0; c < 2; c++) {
      const d = tail.getChannelData(c)
      let low = 0
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length
        low += (Math.random() * 2 - 1 - low) * (0.6 - 0.5 * t)
        // 前 20 毫秒慢慢進來：殘響才不會蓋掉重擊的那一下
        d[i] = low * (1 - t) ** 2.8 * Math.min(1, i / (ctx.sampleRate * 0.02))
      }
    }
    this.verb.buffer = tail
    this.verb.connect(this.mix)

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

    this.here = new Spot(this, this.big, null)
    this.bare = new Spot(this, this.big, null, 0, 0)
    this.mine = new Spot(this, this.small, null, 0, 0.6)
    const music = line(0.5)
    music.connect(this.bed)
    this.band = new Spot(this, music, null, 0, 0.9)
    this.alone = new Spot(this, this.mix, null)
  }

  /** 開關聲音 */
  set on(on: boolean) {
    this.mix.gain.setTargetAtTime(on ? MASTER : 0, this.ctx.currentTime, 0.05)
    if (!on) for (const key of [...this.loops.keys()]) this.end(key)
  }

  /** 場上的一個地方，走哪一條線；小聲音太多的時候是 null，那一個就不出聲了 */
  spot(at: At, line: 'big' | 'mid' | 'small', far = 0): Spot | null {
    if (!at) return line === 'small' ? this.mine : this.here
    if (line === 'small' && this.spots.length >= CROWD) return null
    // 普通攻擊一直在打，殘響少一點才不會糊成一片
    const s = new Spot(this, this[line], at, far, line === 'mid' ? 0.4 : 1)
    this.spots.push(s)
    return s
  }

  /**
   * 一直響著的聲音（火在燒、龍捲的風）：響著的時候一直呼叫，`hold` 秒沒有再呼叫就自己淡掉。
   * 淡出是先排好的：畫面停住（切到別的分頁）聲音也會停
   */
  sustain(key: string, kind: Kind, at: At, volume: number, rate = 1, hold = 1) {
    const ctx = this.ctx
    const t = ctx.currentTime
    let loop = this.loops.get(key)
    if (!loop) {
      const take = this.bank.pick(kind)
      const length = LOOPS[kind]
      if (!take || !length) return
      // 沒有位置的是環境的風：墊在底下，不加殘響
      const spot = new Spot(this, at ? this.mid : this.bed, at, 0, at ? 1 : 0)
      const src = ctx.createBufferSource()
      src.buffer = take.buffer
      src.playbackRate.value = rate
      src.loop = true
      src.loopStart = LOOP_PAD
      src.loopEnd = LOOP_PAD + length
      const gain = ctx.createGain()
      gain.gain.value = 0
      src.connect(gain).connect(spot.entry)
      src.start(t, LOOP_PAD + Math.random() * length)
      loop = { spot, src, gain, next: 0, until: 0 }
      this.loops.set(key, loop)
    }
    loop.spot.move(at)
    if (t < loop.next) return
    loop.next = t + hold * 0.3
    loop.until = t + hold + 1.5
    loop.gain.gain.cancelScheduledValues(t)
    loop.gain.gain.setTargetAtTime(volume, t, 0.12)
    loop.gain.gain.setTargetAtTime(0, t + hold, 0.25)
  }

  private end(key: string) {
    const loop = this.loops.get(key)
    if (!loop) return
    loop.src.stop()
    loop.spot.close()
    this.loops.delete(key)
  }

  /** 把一條線壓到平常（`level`）的 `k` 倍，`hold` 秒後慢慢回來 */
  private dip(line: GainNode, level: number, k: number, hold: number, back: number) {
    const t = this.ctx.currentTime
    line.gain.cancelScheduledValues(t)
    line.gain.setTargetAtTime(level * k, t, 0.02)
    line.gain.setTargetAtTime(level, t + hold, back)
  }

  /** 大場面：配樂、普通攻擊和小聲音讓開。`k` 0～1 讓多少，`hold` 秒後慢慢回來 */
  duck(k: number, hold: number) {
    const t = this.ctx.currentTime
    if (k < 0.05 || (t < this.duckUntil && k < this.duckK)) return
    this.duckUntil = t + hold
    this.duckK = k
    this.dip(this.bed, BED, 1 - k, hold, 0.45)
    this.dip(this.mid, MID, 1 - k * 0.85, hold, 0.3)
    this.dip(this.small, SMALL, 1 - k * 0.6, hold, 0.25)
  }

  /** 暴風雨前的安靜：`seconds` 秒內除了 `alone` 之外幾乎都聽不到 */
  hush(seconds: number) {
    this.duckUntil = 0
    this.dip(this.big, BIG, 0.1, seconds, 0.02)
    this.dip(this.mid, MID, 0.1, seconds, 0.02)
    this.dip(this.small, SMALL, 0.1, seconds, 0.02)
    this.dip(this.bed, BED, 0.1, seconds, 0.02)
  }

  /** 安靜馬上結束：炸開的第一下要完整 */
  open() {
    const t = this.ctx.currentTime
    this.big.gain.cancelScheduledValues(t)
    this.big.gain.setValueAtTime(BIG, t)
  }

  /** 每一格：聽的人動了，還在響的都重新擺一次；`faint` 是自己倒下了，世界聽起來隔著一層水 */
  update(faint: boolean) {
    const t = this.ctx.currentTime
    let n = 0
    for (const s of this.spots) {
      if (s.until <= t) s.close()
      else {
        s.aim()
        this.spots[n++] = s
      }
    }
    this.spots.length = n
    for (const [key, loop] of [...this.loops]) {
      if (loop.until <= t) this.end(key)
      else loop.spot.aim()
    }
    if (faint !== this.faint) {
      this.faint = faint
      this.veil.frequency.setTargetAtTime(faint ? 750 : 20000, t, faint ? 0.12 : 0.3)
    }
  }
}
