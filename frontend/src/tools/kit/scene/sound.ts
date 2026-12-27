// 寫實場景的聲音：循環的底（柴火、油鍋）加上一次性的（丟木柴、翻面）。
// 檔案是公有領域和 CC0 的錄音，配方在 `frontend/scripts/calm/sounds.py`；檔名是「種類-編號.mp3」，同一種輪流播。
import { audio } from '../audio'

interface Take {
  buffer: AudioBuffer
  /** 第幾秒才開始有聲音：MP3 解碼後前面會多一小段空白，每個瀏覽器不一樣 */
  start: number
}

export interface Loop {
  /** 0～1，慢慢變過去 */
  set(volume: number, rate?: number): void
  stop(): void
}

/** 循環的檔案前後各多這麼多秒一樣的內容（跟 sounds.py 的 PAD 一樣），解碼器多塞的空白才不會跑進循環裡 */
export const PAD = 0.25

function onset(buffer: AudioBuffer): number {
  const data = buffer.getChannelData(0)
  const end = Math.min(data.length, buffer.sampleRate * 0.1)
  for (let i = 0; i < end; i++) if (Math.abs(data[i]) > 0.002) return i / buffer.sampleRate
  return 0
}

export interface Extra {
  /** 循環的聲音先經過的濾波器（例如電視的小喇叭），回傳第一個和最後一個節點 */
  shape?: (ctx: AudioContext) => [AudioNode, AudioNode]
  /** 用算的聲音，不用下載。拿來循環的前後也要各多 PAD 秒 */
  made?: Record<string, (ctx: AudioContext) => AudioBuffer>
  /** 這幾種用到才下載 */
  lazy?: readonly string[]
}

const kindOf = (path: string) => /([a-z]+)-\d+\.mp3$/.exec(path)?.[1]

export class Sound {
  private files: Record<string, string>
  private extra: Extra
  private bed: AudioNode | null = null
  private takes = new Map<string, Take[]>()
  private last = new Map<string, Take>()
  private loops = new Map<string, { gain: GainNode; source: AudioBufferSourceNode | null; volume: number; rate: number; seconds: number }>()
  private out: GainNode | null = null
  private volume = 0.8
  private asked: Promise<void> | null = null

  constructor(files: Record<string, string>, extra: Extra = {}) {
    this.files = files
    this.extra = extra
  }

  /** 使用者點了畫面：瀏覽器這時候才准出聲，也這時候才下載 */
  unlock() {
    const a = audio()
    if (!a) return
    if (!this.out) {
      this.out = a.ctx.createGain()
      this.out.gain.value = this.volume
      this.out.connect(a.out)
      this.bed = this.out
      if (this.extra.shape) {
        const [first, last] = this.extra.shape(a.ctx)
        last.connect(this.out)
        this.bed = first
      }
      for (const [kind, make] of Object.entries(this.extra.made ?? {})) {
        this.takes.set(kind, [{ buffer: make(a.ctx), start: 0 }])
        if (this.loops.has(kind)) this.begin(kind)
      }
    }
    if (this.volume > 0) this.asked ??= this.fetch(a.ctx, (kind) => !this.extra.lazy?.includes(kind) || this.loops.has(kind))
  }

  private async fetch(ctx: BaseAudioContext, want: (kind: string) => boolean) {
    await Promise.all(
      Object.entries(this.files).map(async ([path, url]) => {
        const kind = kindOf(path)
        if (!kind || !want(kind)) return
        try {
          const res = await fetch(url)
          if (!res.ok) return
          const buffer = await ctx.decodeAudioData(await res.arrayBuffer())
          this.takes.set(kind, [...(this.takes.get(kind) ?? []), { buffer, start: onset(buffer) }])
          if (this.loops.has(kind)) this.begin(kind)
        } catch {
          // 少一個檔案就少一種聲音
        }
      }),
    )
  }

  /** 0～1 */
  setVolume(v: number, seconds = 0.05) {
    this.volume = v
    if (!this.out) return
    this.out.gain.setTargetAtTime(v, this.out.context.currentTime, seconds)
    if (v > 0) this.unlock()
  }

  play(kind: string, options: { volume?: number; rate?: number; pan?: number; at?: number; shaped?: boolean } = {}) {
    const all = this.takes.get(kind)
    const { out } = this
    if (!all?.length || !out) return
    let i = Math.floor(Math.random() * all.length)
    if (all.length > 1 && all[i] === this.last.get(kind)) i = (i + 1) % all.length
    const take = all[i]
    this.last.set(kind, take)
    const ctx = out.context
    const source = ctx.createBufferSource()
    source.buffer = take.buffer
    source.playbackRate.value = options.rate ?? 0.94 + Math.random() * 0.12
    const gain = ctx.createGain()
    gain.gain.value = options.volume ?? 1
    const pan = ctx.createStereoPanner()
    pan.pan.value = Math.max(-1, Math.min(1, options.pan ?? 0))
    source.connect(gain).connect(pan).connect((options.shaped && this.bed) || out)
    source.start(ctx.currentTime + (options.at ?? 0), take.start)
    source.onended = () => pan.disconnect()
  }

  /** 一直響的聲音；檔案還沒下載好也可以先叫，好了自己開始。`seconds`：一圈多長 */
  loop(kind: string, seconds: number): Loop {
    this.loops.get(kind)?.source?.stop()
    this.loops.set(kind, { gain: null as unknown as GainNode, source: null, volume: 0, rate: 1, seconds })
    if (this.takes.has(kind)) this.begin(kind)
    else if (this.asked && this.out && this.extra.lazy?.includes(kind)) void this.fetch(this.out.context, (k) => k === kind)
    return {
      set: (volume, rate = 1) => {
        const l = this.loops.get(kind)
        if (!l) return
        l.volume = volume
        l.rate = rate
        if (!l.source) return
        const now = l.gain.context.currentTime
        l.gain.gain.setTargetAtTime(volume, now, 0.12)
        l.source.playbackRate.setTargetAtTime(rate, now, 0.12)
      },
      stop: () => {
        this.loops.get(kind)?.source?.stop()
        this.loops.delete(kind)
      },
    }
  }

  private begin(kind: string) {
    const l = this.loops.get(kind)
    const take = this.takes.get(kind)?.[0]
    if (!l || l.source || !take || !this.bed) return
    const ctx = this.bed.context
    l.gain = ctx.createGain()
    l.gain.gain.value = 0
    l.gain.connect(this.bed)
    l.source = ctx.createBufferSource()
    l.source.buffer = take.buffer
    l.source.loop = true
    l.source.loopStart = take.start + PAD
    l.source.loopEnd = take.start + PAD + l.seconds
    l.source.playbackRate.value = l.rate
    l.source.connect(l.gain)
    l.source.start(ctx.currentTime, take.start + PAD + Math.random() * l.seconds * 0.9)
    l.gain.gain.setTargetAtTime(l.volume, ctx.currentTime, 0.5)
  }

  /** 全部停掉。之後再 `unlock` 還可以重新開始：開發模式的 React 會把元件拆掉再裝一次 */
  dispose() {
    const { out, loops } = this
    this.out = this.bed = null
    this.loops = new Map()
    if (!out) return
    // 突然切掉會「啪」一聲
    out.gain.setTargetAtTime(0, out.context.currentTime, 0.06)
    setTimeout(() => {
      for (const l of loops.values()) l.source?.stop()
      out.disconnect()
    }, 400)
  }
}
