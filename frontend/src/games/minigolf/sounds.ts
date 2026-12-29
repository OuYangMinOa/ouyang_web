// 音效檔 `sfx/種類-編號.mp3`：公有領域和 CC0 的錄音（配方在 `frontend/scripts/golf-sfx.py`，來源見 README）。
// 同一種有好幾個版本輪流播；「地圖_種類」的只有那張地圖會下載。後半場沒有自己的就用前半場的。
import { Vector3, type Camera } from 'three'
import type { Mark } from './assets'
import { Mat, What, type GolfEvent } from './physics'
import type { MapId, WorldId } from './types'

const FILES = import.meta.glob<string>('./sfx/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' })
/** 同時抓幾個：留頻寬給地圖和房間的連線 */
const LANES = 4
/** 耳朵在空氣裡、在水裡，幾赫茲以上聽不到 */
const OPEN = 22000
const UNDER = 900
/** 循環的檔案前後各多這麼多秒一樣的內容，解碼器多塞的空白才不會跑進循環裡 */
const PAD = 0.25
const LOOPS: Record<string, number> = { rollturf: 3, rollwood: 3, rollhard: 2, stream: 4, wheel: 6, motor: 4, train: 4, rocks: 5, wind: 4, air: 9 }
/** 地圖上一直有聲音的地方，用哪一段循環 */
const PLACES: Partial<Record<Mark['kind'], string>> = { stream: 'stream', sea: 'stream', wheel: 'wheel', motor: 'motor', train: 'train', rocks: 'rocks', wind: 'wind' }

export type Tune = 'start' | 'win' | 'done' | 'fail' | 'ace' | 'final'

interface Take {
  buffer: AudioBuffer
  /** 第幾秒才開始有聲音：MP3 解碼後前面會多一小段空白，每個瀏覽器不一樣 */
  start: number
}

/** 一直在播、只調大小聲的聲音 */
interface Voice {
  gain: GainNode
  pan: StereoPannerNode
  source: AudioBufferSourceNode
}

function onset(buffer: AudioBuffer): number {
  const data = buffer.getChannelData(0)
  const end = Math.min(data.length, buffer.sampleRate * 0.1)
  for (let i = 0; i < end; i++) if (Math.abs(data[i]) > 0.002) return i / buffer.sampleRate
  return 0
}

/** 滾在什麼上面，用哪一段循環 */
function rolling(mat: number): string | null {
  if (mat === Mat.Air || mat === Mat.Water || mat === Mat.Lake || mat === Mat.Cup) return null
  if (mat === Mat.Wood || mat === Mat.Rail) return 'rollwood'
  if (mat === Mat.Ice || mat === Mat.Stone || mat === Mat.Curb || mat === Mat.Metal) return 'rollhard'
  return 'rollturf'
}

/** 撞到什麼，是哪一種聲音 */
function knock(mat: number): string {
  if (mat === Mat.Wood || mat === Mat.Rail) return 'wood'
  if (mat === Mat.Stone || mat === Mat.Curb) return 'stone'
  if (mat === Mat.Metal) return 'metal'
  if (mat === Mat.Ice) return 'ice'
  if (mat === Mat.Deep || mat === Mat.Rough || mat === Mat.Rice || mat === Mat.Lake || mat === Mat.Out) return 'soft'
  return 'turf'
}

export class Sounds {
  private ctx: AudioContext | null = null
  private out: GainNode | null = null
  /** 耳朵在水裡的時候把高音悶掉 */
  private wet: BiquadFilterNode | null = null
  private dull = false
  private volume = 1
  private readonly takes = new Map<string, Take[]>()
  private readonly last = new Map<string, Take>()
  private readonly heard = new Map<string, number>()
  private readonly asked = new Set<string>()
  private map: WorldId | null = null
  /** 這個場景屬於哪張地圖 */
  private home: MapId | null = null
  private marks: Mark[] = []
  private readonly rolls = new Map<string, Voice>()
  private readonly places = new Map<Mark, Voice>()
  private air: Voice | null = null
  private closed = false
  private readonly ear = new Vector3()
  private readonly right = new Vector3()

  // ── 載入 ──
  /** 換場景：抓共用的和這裡的聲音。`home`：屬於哪張地圖；`marks` 是地圖上會出聲的地方 */
  load(map: WorldId, home: MapId, marks: Mark[]) {
    if (this.map !== map) {
      for (const v of this.places.values()) this.stop(v)
      this.places.clear()
      if (this.air) this.stop(this.air)
      this.air = null
    }
    this.map = map
    this.home = home
    this.marks = marks.filter((m) => PLACES[m.kind])
    void this.fetch()
  }

  /** 這個場景自己的聲音叫什麼 */
  private own(name: string): string {
    const mine = `${this.map}_${name}`
    return FILES[`./sfx/${mine}-1.mp3`] ? mine : `${this.home}_${name}`
  }

  /** 場景有自己的這種聲音就用自己的，沒有就用共用的 */
  private or(name: string, common: string): string {
    const mine = this.own(name)
    return this.takes.has(mine) ? mine : common
  }

  /** 一直響的聲音：場景有自己的就用自己的（平底鍋是滋滋聲，不是流水），沒有就用共用的 */
  private looped(kind: string): string {
    const mine = this.own(kind)
    return FILES[`./sfx/${mine}-1.mp3`] ? mine : kind
  }

  private async fetch() {
    // 關掉聲音的人、沒有 Web Audio 的瀏覽器：一個都不用下載
    if (this.volume === 0 || !this.map || typeof OfflineAudioContext === 'undefined') return
    const decoder = new OfflineAudioContext(1, 1, 44100)
    const queue = Object.entries(FILES).filter(([path]) => {
      const kind = /([a-z_]+)-\d+\.mp3$/.exec(path)?.[1]
      return kind && !this.asked.has(path) && (!kind.includes('_') || kind === this.own(kind.slice(kind.indexOf('_') + 1)))
    })
    for (const [path] of queue) this.asked.add(path)
    const lane = async () => {
      for (let next = queue.shift(); next && !this.closed; next = queue.shift()) {
        const [path, url] = next
        try {
          const res = await fetch(url, { priority: 'low' })
          if (!res.ok) continue
          const buffer = await decoder.decodeAudioData(await res.arrayBuffer())
          const kind = /([a-z_]+)-\d+\.mp3$/.exec(path)![1]
          this.takes.set(kind, [...(this.takes.get(kind) ?? []), { buffer, start: onset(buffer) }])
        } catch {
          // 少一個檔案就少一種變化
        }
      }
    }
    await Promise.all(Array.from({ length: LANES }, lane))
  }

  /** 使用者點了畫面：瀏覽器這時候才准出聲 */
  unlock() {
    if (this.closed || typeof AudioContext === 'undefined') return
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.out = this.ctx.createGain()
      this.out.gain.value = this.volume
      // 很多球一起撞的時候壓一下，不要爆音
      const limit = this.ctx.createDynamicsCompressor()
      limit.threshold.value = -9
      limit.knee.value = 8
      limit.ratio.value = 6
      limit.attack.value = 0.002
      limit.release.value = 0.12
      this.wet = this.ctx.createBiquadFilter()
      this.wet.type = 'lowpass'
      this.wet.Q.value = 0.3
      this.wet.frequency.value = OPEN
      this.out.connect(this.wet).connect(limit).connect(this.ctx.destination)
      document.addEventListener('visibilitychange', this.hush)
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {})
  }

  /** 切到別的分頁就安靜 */
  private readonly hush = () => {
    if (!this.ctx) return
    if (document.hidden) void this.ctx.suspend().catch(() => {})
    else void this.ctx.resume().catch(() => {})
  }

  /** 0～1 */
  setVolume(v: number) {
    const before = this.volume
    this.volume = v
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03)
    if (before === 0 && v > 0) void this.fetch()
  }

  // ── 播 ──
  private pick(kind: string): Take | null {
    const all = this.takes.get(kind)
    if (!all) return null
    let i = Math.floor(Math.random() * all.length)
    if (all.length > 1 && all[i] === this.last.get(kind)) i = (i + 1) % all.length
    this.last.set(kind, all[i])
    return all[i]
  }

  /** 播一聲。`at`：在哪裡（沒有就是在耳邊）；`cut`：幾赫茲以上悶掉 */
  private one(kind: string, gain: number, { at, rate = 1, cut = 20000, delay = 0 }: { at?: Vector3; rate?: number; cut?: number; delay?: number } = {}) {
    const ctx = this.ctx
    if (!ctx || !this.out || ctx.state !== 'running' || this.volume === 0) return
    const [near, side] = at ? this.hear(at, 5) : [1, 0]
    const loud = gain * near
    if (loud < 0.012) return
    // 同一種聲音一瞬間不要疊好幾次
    const key = at ? kind : `${kind}!`
    if (ctx.currentTime - (this.heard.get(key) ?? -1) < 0.028) return
    const take = this.pick(kind)
    if (!take) return
    this.heard.set(key, ctx.currentTime)
    const source = ctx.createBufferSource()
    source.buffer = take.buffer
    source.playbackRate.value = rate
    const g = ctx.createGain()
    g.gain.value = loud
    const pan = ctx.createStereoPanner()
    pan.pan.value = side
    if (cut < 16000) {
      const soft = ctx.createBiquadFilter()
      soft.type = 'lowpass'
      soft.frequency.value = cut
      soft.Q.value = 0.4
      source.connect(soft).connect(g)
    } else source.connect(g)
    g.connect(pan).connect(this.out)
    source.start(ctx.currentTime + delay, take.start)
  }

  /** 從 `at` 傳到耳朵：剩多大聲、偏左還偏右。`full`：這個距離以內都是最大聲 */
  private hear(at: Vector3, full: number): [number, number] {
    const x = at.x - this.ear.x
    const y = at.y - this.ear.y
    const z = at.z - this.ear.z
    const far = Math.hypot(x, y, z)
    const side = (x * this.right.x + y * this.right.y + z * this.right.z) / Math.max(1.5, far)
    return [far <= full ? 1 : (full / far) ** 1.6, Math.max(-1, Math.min(1, side)) * 0.7]
  }

  private voice(kind: string, name = kind): Voice | null {
    const take = this.takes.get(name)?.[0]
    if (!this.ctx || !this.out || !take || this.volume === 0) return null
    const source = this.ctx.createBufferSource()
    source.buffer = take.buffer
    source.loop = true
    source.loopStart = take.start + PAD
    source.loopEnd = take.start + PAD + LOOPS[kind]
    const gain = this.ctx.createGain()
    gain.gain.value = 0
    const pan = this.ctx.createStereoPanner()
    source.connect(gain).connect(pan).connect(this.out)
    source.start(0, take.start + PAD + Math.random() * LOOPS[kind])
    return { gain, pan, source }
  }

  private stop(v: Voice) {
    try {
      v.source.stop()
    } catch {
      // 還沒開始就停
    }
    v.pan.disconnect()
  }

  // ── 遊戲那邊叫的 ──
  /** 每一格：耳朵在鏡頭的位置 */
  listen(camera: Camera) {
    const e = camera.matrixWorld.elements
    this.ear.set(e[12], e[13], e[14])
    this.right.set(e[0], e[1], e[2])
    if (!this.ctx || this.ctx.state !== 'running') return
    const now = this.ctx.currentTime
    if (!this.air) {
      this.air = this.voice('air', this.own('air'))
      this.air?.gain.gain.setTargetAtTime(1, now, 1.5)
    }
    for (const m of this.marks) {
      const at = new Vector3(...m.at)
      const [near, side] = this.hear(at, m.size ?? 3)
      let v = this.places.get(m)
      if (!v) {
        if (near < 0.05) continue
        const kind = PLACES[m.kind]!
        const made = this.voice(kind, this.looped(kind))
        if (!made) continue
        this.places.set(m, made)
        v = made
      }
      v.gain.gain.setTargetAtTime(near < 0.03 ? 0 : near, now, 0.12)
      v.pan.pan.setTargetAtTime(side, now, 0.12)
    }
  }

  event(e: GolfEvent, at: Vector3, me: boolean) {
    const mine = me ? 1 : 0.6
    const f = e.force
    switch (e.what) {
      case What.Shot: {
        // 力道 0.3～13：越用力越大聲、越亮
        const k = Math.min(1, f / 11)
        this.one('putt', mine * (0.28 + 0.72 * k ** 0.7), { at, rate: 0.96 + 0.1 * k + Math.random() * 0.04, cut: 2600 + 15000 * k })
        if (k > 0.62) this.one('whoosh', mine * (k - 0.5), { at, delay: 0.03 })
        break
      }
      case What.Hit: {
        if (f < 0.35) break
        const k = Math.min(1, f / 8)
        this.one(knock(e.other), mine * k ** 0.75, { at, rate: 0.94 + Math.random() * 0.12, cut: 1500 + 17000 * k ** 0.8 })
        break
      }
      case What.Clack:
        this.one('clack', mine * Math.min(1, 0.15 + f / 6), { at, rate: 0.95 + Math.random() * 0.1, cut: 3000 + 14000 * Math.min(1, f / 5) })
        break
      case What.Kick:
        // 琴鍵的音高要看是哪一格、打水漂要看是第幾下，由 `note` 播
        if (e.other !== Mat.Key && e.other !== Mat.Lake) this.one(this.or('ding', 'boing'), mine * 0.8, { at, rate: 0.95 + Math.random() * 0.1 })
        break
      case What.Cup:
        this.one('cup', me ? 1 : 0.75, { at })
        break
      case What.Splash:
        this.splash(at, me)
        break
      case What.Out:
        this.one(this.or('out', 'whoosh'), mine * 0.7, { at, rate: this.takes.has(this.own('out')) ? 1 : 0.8 })
        break
      case What.Back:
        this.one('back', mine * 0.7, { at })
        break
      case What.Enter:
        if (this.takes.has(this.own('enter'))) this.one(this.own('enter'), mine * 0.8, { at })
        else this.one('thunk', mine * 0.55, { at, rate: 1.1 })
        break
      case What.Leave:
        if (this.takes.has(this.own('leave'))) this.one(this.own('leave'), mine * 0.9, { at })
        else {
          this.one('thunk', mine * 0.9, { at, rate: 0.9 })
          this.one('whoosh', mine * 0.8, { at })
        }
        break
    }
  }

  splash(at: Vector3, me: boolean) {
    this.one(this.or('splash', 'splash'), me ? 1 : 0.75, { at, rate: 0.95 + Math.random() * 0.1 })
  }

  /** 鏡頭有沒有在水裡 */
  muffle(under: boolean) {
    if (under === this.dull || !this.ctx || !this.wet) return
    this.dull = under
    this.wet.frequency.setTargetAtTime(under ? UNDER : OPEN, this.ctx.currentTime, 0.08)
  }

  /** 鏡頭跟著的球滾得多快、滾在什麼上面 */
  roll(speed: number, on: number) {
    if (!this.ctx || this.ctx.state !== 'running') return
    const now = this.ctx.currentTime
    const want = speed > 0.08 ? rolling(on) : null
    if (want && !this.rolls.has(want)) {
      const v = this.voice(want)
      if (v) this.rolls.set(want, v)
    }
    const k = Math.min(1, speed / 9)
    for (const [kind, v] of this.rolls) {
      const loud = kind === want ? k ** 0.8 * 0.9 : 0
      v.gain.gain.setTargetAtTime(loud, now, 0.05)
      if (kind === want) v.source.playbackRate.setTargetAtTime(0.75 + 0.6 * k, now, 0.06)
    }
  }

  /** 這張地圖的短旋律 */
  tune(name: Tune, delay = 0) {
    this.one(this.own(name), 0.9, { delay })
    if (name === 'ace' || name === 'final') this.one('clap', 0.8, { delay: delay + 0.35 })
  }

  /** 倒數的一下 */
  tick() {
    this.one('tick', 0.6)
  }

  /** 木琴、風琴、電磁砲的線圈：比最低的那個音高幾個半音 */
  note(step: number, gain: number, at: Vector3, name = 'note') {
    this.one(this.own(name), gain, { at, rate: 2 ** (step / 12) })
  }

  /** 地圖自己的聲音，例如大鐘 */
  extra(name: string, gain: number, at: Vector3) {
    this.one(this.own(name), gain, { at })
  }

  dispose() {
    this.closed = true
    document.removeEventListener('visibilitychange', this.hush)
    void this.ctx?.close().catch(() => {})
    this.ctx = null
    this.takes.clear()
  }
}
