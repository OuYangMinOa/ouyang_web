// 小工具的音效用 Web Audio 即時合成，不放音檔（跟小遊戲的配樂、計時器的鈴聲一樣）；
// 只有壁爐、老電視、煎培根是用錄音做的（`scene/sound.ts`），也接在這裡的總輸出後面

let ctx: AudioContext | null = null
let master: GainNode | null = null
let white: AudioBuffer | null = null

/**
 * 共用的 AudioContext 和總輸出。瀏覽器要使用者操作過才准出聲，所以要在按鈕的事件裡呼叫。
 * 總輸出接一個壓縮器，好幾個聲音疊在一起時不會破音。
 */
export function audio(): { ctx: AudioContext; out: AudioNode } | null {
  if (!ctx || !master) {
    const Ctx =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return null
    ctx = new Ctx()
    master = ctx.createGain()
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -10
    limiter.ratio.value = 12
    master.connect(limiter).connect(ctx.destination)
  }
  if (ctx.state !== 'running') void ctx.resume().catch(() => {})
  return { ctx, out: master }
}

/** 兩秒的白噪音，所有噪音類的聲音都從這裡濾出來 */
export function whiteNoise(c: BaseAudioContext): AudioBuffer {
  if (white && white.sampleRate === c.sampleRate) return white
  const buffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  white = buffer
  return buffer
}

type Shape = {
  /** 幾秒後開始 */
  at?: number
  attack?: number
  /** 維持最大音量多久 */
  hold?: number
  /** 從最大音量變小到聽不見要多久 */
  release: number
  volume?: number
  out?: AudioNode
}

function envelope(c: AudioContext, { at = 0, attack = 0.004, hold = 0, release, volume = 0.3 }: Shape) {
  const gain = c.createGain()
  const start = c.currentTime + 0.005 + at
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(Math.max(volume, 0.0002), start + attack)
  gain.gain.setValueAtTime(Math.max(volume, 0.0002), start + attack + hold)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + attack + hold + release)
  return { gain, start, end: start + attack + hold + release }
}

/** 一個音；給 to 會從 freq 滑到 to */
export function tone(options: Shape & { freq: number; to?: number; glide?: number; type?: OscillatorType; detune?: number }) {
  const a = audio()
  if (!a) return
  const { gain, start, end } = envelope(a.ctx, options)
  const osc = a.ctx.createOscillator()
  osc.type = options.type ?? 'sine'
  osc.detune.value = options.detune ?? 0
  osc.frequency.setValueAtTime(options.freq, start)
  if (options.to) osc.frequency.exponentialRampToValueAtTime(options.to, start + (options.glide ?? end - start))
  osc.connect(gain).connect(options.out ?? a.out)
  osc.start(start)
  osc.stop(end + 0.02)
}

/** 一段濾過的噪音：沙沙聲、敲擊的雜音、紙張 */
export function hiss(options: Shape & { filter?: BiquadFilterType; freq: number; to?: number; q?: number }) {
  const a = audio()
  if (!a) return
  const { gain, start, end } = envelope(a.ctx, options)
  const source = a.ctx.createBufferSource()
  source.buffer = whiteNoise(a.ctx)
  source.loop = true
  const filter = a.ctx.createBiquadFilter()
  filter.type = options.filter ?? 'bandpass'
  filter.Q.value = options.q ?? 1
  filter.frequency.setValueAtTime(options.freq, start)
  if (options.to) filter.frequency.exponentialRampToValueAtTime(options.to, end)
  source.connect(filter).connect(gain).connect(options.out ?? a.out)
  source.start(start, Math.random() * 1.5)
  source.stop(end + 0.02)
}

/** 一軌取樣包成 AudioBuffer */
export function monoBuffer(data: Float32Array<ArrayBuffer>, sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.max(1, data.length), sampleRate, numberOfChannels: 1 })
  buffer.copyToChannel(data, 0)
  return buffer
}

/** 把合成好的聲音寫成 WAV（16 位元），給「下載聲音」用 */
export function toWav(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels
  const frames = buffer.length
  const bytes = new DataView(new ArrayBuffer(44 + frames * channels * 2))
  const text = (at: number, s: string) => [...s].forEach((ch, i) => bytes.setUint8(at + i, ch.charCodeAt(0)))
  text(0, 'RIFF')
  bytes.setUint32(4, 36 + frames * channels * 2, true)
  text(8, 'WAVEfmt ')
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, channels, true)
  bytes.setUint32(24, buffer.sampleRate, true)
  bytes.setUint32(28, buffer.sampleRate * channels * 2, true)
  bytes.setUint16(32, channels * 2, true)
  bytes.setUint16(34, 16, true)
  text(36, 'data')
  bytes.setUint32(40, frames * channels * 2, true)
  const data = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i))
  let at = 44
  for (let i = 0; i < frames; i++)
    for (const channel of data) {
      const v = Math.max(-1, Math.min(1, channel[i]))
      bytes.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true)
      at += 2
    }
  return new Blob([bytes.buffer], { type: 'audio/wav' })
}
