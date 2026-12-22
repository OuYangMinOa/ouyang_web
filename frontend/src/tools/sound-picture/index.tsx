import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { downloadBlob } from '../image-kit/files'
import { audio, monoBuffer, toWav } from '../kit/audio'
import { cssColor, newCanvas, useFrame } from '../kit/canvas'
import { fitText } from '../kit/draw'
import { PhotoPicker } from '../kit/PhotoPicker'
import { Check, Tabs } from '../kit/ui'
import { usePhoto } from '../kit/usePhoto'
import { usePlayer } from '../kit/usePlayer'
import { analyse, COLS, encode, HIGH, paintLevels, PALETTE, RATE, ROWS, type Levels } from './spectro'
import './sound-picture.css'

const TABS = [
  { value: 'make', label: '把圖變成聲音', icon: '🎨' },
  { value: 'see', label: '從聲音看出圖', icon: '👀' },
] as const

export default function SoundPicture() {
  const [tab, setTab] = useState<'make' | 'see'>('make')
  return (
    <div className="kit">
      <Tabs label="做什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'make' ? <Make /> : <See />}
      <p className="muted kit-notes">
        聽起來像外星人在撥接上網，第一次播放前先把音量關小。左右是時間、上下是音高，越亮的地方越大聲。真的有音樂人把自己的臉藏在歌裡，用的就是這個方法。
      </p>
    </div>
  )
}

/** 頻譜圖，播放的時候有一條線跟著跑 */
function Screen({ levels, position, label }: { levels: Levels | null; position: () => number | null; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const line = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (ref.current && levels) paintLevels(levels, ref.current)
  }, [levels])
  useFrame(() => {
    if (!line.current) return
    const p = position()
    line.current.style.opacity = p === null ? '0' : '1'
    line.current.style.left = `${(p ?? 0) * 100}%`
  })
  return (
    <div className="spectro">
      <canvas ref={ref} role="img" aria-label={label} />
      <span ref={line} className="spectro-line" />
    </div>
  )
}

/** 圖放進 COLS × ROWS 的格子，換成亮度 */
function toLevels(source: HTMLCanvasElement, invert: boolean): Levels {
  const { ctx } = newCanvas(COLS, ROWS, true)
  ctx.fillStyle = invert ? '#ffffff' : '#000000'
  ctx.fillRect(0, 0, COLS, ROWS)
  ctx.imageSmoothingQuality = 'high'
  // 畫面是 2:1，圖照比例放進去
  const k = Math.min(COLS / source.width, ROWS / source.height)
  ctx.drawImage(source, (COLS - source.width * k) / 2, (ROWS - source.height * k) / 2, source.width * k, source.height * k)
  const d = ctx.getImageData(0, 0, COLS, ROWS).data
  const v = new Float32Array(COLS * ROWS)
  let low = 1
  let high = 0
  for (let i = 0; i < v.length; i++) {
    const l = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255
    v[i] = invert ? 1 - l : l
    low = Math.min(low, v[i])
    high = Math.max(high, v[i])
  }
  for (let i = 0; i < v.length; i++) v[i] = (v[i] - low) / Math.max(0.1, high - low)
  return { w: COLS, h: ROWS, v }
}

function drawWords(text: string): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(COLS * 2, ROWS * 2)
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const font = (size: number) => `900 ${size}px ${cssColor('--sans')}`
  const { size, lines } = fitText(ctx, text.trim() || '？', { maxWidth: canvas.width - 40, maxHeight: canvas.height - 30, max: 240, lineHeight: 1.15, font })
  ctx.font = font(size)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, canvas.height / 2 + (i - (lines.length - 1) / 2) * size * 1.15 + size * 0.04))
  return canvas
}

function Make() {
  const [kind, setKind] = useState<'text' | 'photo'>('text')
  const [text, setText] = useState('你在聽嗎')
  const [seconds, setSeconds] = useState(6)
  const [invert, setInvert] = useState(false)
  const source = usePhoto('cat', { maxSide: 800 })
  const [made, setMade] = useState<{ data: Float32Array<ArrayBuffer>; levels: Levels } | null>(null)
  const { playing, play, stop, position } = usePlayer()
  const photo = source.photo.canvas

  useEffect(() => {
    const timer = setTimeout(() => {
      const data = encode(kind === 'text' ? toLevels(drawWords(text), false) : toLevels(photo, invert), seconds)
      // 畫面上的圖是把做好的聲音再分析一次，不是直接拿原圖來放
      setMade({ data, levels: analyse(data, RATE, 720, 360) })
    }, 200)
    return () => clearTimeout(timer)
  }, [kind, text, photo, invert, seconds])

  return (
    <div className="kit-split" {...source.handlers}>
      <div className="kit-col">
        <Screen levels={made?.levels ?? null} position={position} label="做好的聲音的頻譜圖，看得到你的圖" />
        <div className="kit-actions">
          <button type="button" disabled={!made} onClick={() => (playing ? stop() : made && play('made', made.data, RATE))}>
            {playing ? '⏹ 停' : '▶ 聽聽看'}
          </button>
          <button type="button" className="secondary" disabled={!made} onClick={() => made && downloadBlob(toWav(monoBuffer(made.data, RATE)), `${kind === 'text' ? '聲音裡的字' : source.photo.name}.wav`)}>
            下載聲音（WAV）
          </button>
        </div>
      </div>
      <div className="kit-col">
        <Tabs
          label="藏什麼"
          value={kind}
          options={[
            { value: 'text', label: '文字' },
            { value: 'photo', label: '圖片' },
          ]}
          onChange={setKind}
        />
        {kind === 'text' ? (
          <label>
            要藏的字
            <textarea rows={2} maxLength={40} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        ) : (
          <>
            <PhotoPicker source={source} hint={false} />
            <Check checked={invert} onChange={setInvert} hint="白底的圖打勾會比較清楚，也比較小聲">
              黑白相反
            </Check>
          </>
        )}
        <Range label="長度" value={seconds} min={3} max={15} onChange={setSeconds} display={`${seconds} 秒`} />
        <p className="muted">把聲音檔傳給朋友，叫他用「從聲音看出圖」打開。</p>
      </div>
    </div>
  )
}

const LIVE = { w: 480, h: 240, seconds: 10 }

function See() {
  const [sound, setSound] = useState<{ data: Float32Array<ArrayBuffer>; rate: number; name: string; levels: Levels } | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [message, setMessage] = useState('')
  const { playing, play, stop, position } = usePlayer()
  const input = useRef<HTMLInputElement>(null)

  async function open(file: File | undefined) {
    const a = audio()
    if (!file || !a) return
    setMessage('讀取中…')
    try {
      const buffer = await a.ctx.decodeAudioData(await file.arrayBuffer())
      const data = new Float32Array(buffer.getChannelData(0))
      stop()
      setStream(null)
      setSound({ data, rate: buffer.sampleRate, name: file.name, levels: analyse(data, buffer.sampleRate, 720, 360) })
      setMessage('')
    } catch {
      setMessage('讀不了這個檔案，請用 WAV、MP3 或 M4A。')
    }
  }

  async function listen() {
    setMessage('')
    stop()
    audio()
    try {
      setStream(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }))
    } catch {
      setMessage('打不開麥克風：沒有麥克風，或是沒有允許使用。')
    }
  }
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream])

  return (
    <div
      className="kit-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        void open(e.dataTransfer.files[0])
      }}
    >
      <input ref={input} type="file" accept="audio/*" hidden onChange={(e) => (void open(e.target.files?.[0]), (e.target.value = ''))} />
      {stream ? <Live stream={stream} /> : sound ? <Screen levels={sound.levels} position={position} label={`${sound.name} 的頻譜圖`} /> : <p className="spectro-empty muted">打開一個聲音檔，或是用麥克風聽。唱一句歌、吹口哨、學貓叫，都看得到形狀。</p>}
      <div className="kit-actions">
        <button type="button" onClick={() => input.current?.click()}>
          打開聲音檔
        </button>
        {stream ? (
          <button type="button" className="danger" onClick={() => setStream(null)}>
            關掉麥克風
          </button>
        ) : (
          <button type="button" className="secondary" onClick={() => void listen()}>
            🎙️ 用麥克風聽
          </button>
        )}
        {sound && !stream && (
          <button type="button" className="secondary" onClick={() => (playing ? stop() : play('file', sound.data, sound.rate))}>
            {playing ? '⏹ 停' : '▶ 播放'}
          </button>
        )}
      </div>
      {sound && !stream && (
        <p className="muted">
          {sound.name}，{(sound.data.length / sound.rate).toFixed(1)} 秒
        </p>
      )}
      {message && <p className={message.endsWith('…') ? 'muted' : 'error'}>{message}</p>}
    </div>
  )
}

/** 麥克風即時的頻譜：一欄一欄往右畫，畫滿從頭開始 */
function Live({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const meter = useRef<{ node: AnalyserNode; bins: Float32Array<ArrayBuffer>; rate: number; loud: number; x: number } | null>(null)

  useEffect(() => {
    const a = audio()
    if (!a) return
    const source = a.ctx.createMediaStreamSource(stream)
    const node = a.ctx.createAnalyser()
    node.fftSize = 2048
    node.smoothingTimeConstant = 0
    source.connect(node)
    meter.current = { node, bins: new Float32Array(node.frequencyBinCount), rate: a.ctx.sampleRate, loud: -60, x: 0 }
    return () => {
      source.disconnect()
      meter.current = null
    }
  }, [stream])

  useFrame((dt) => {
    const m = meter.current
    const ctx = ref.current?.getContext('2d')
    if (!m || !ctx) return
    m.node.getFloatFrequencyData(m.bins)
    // 自動調整：以最近聽到最大的聲音當最亮
    m.loud = Math.max(-65, m.loud - dt * 1.5, m.bins.reduce((x, v) => Math.max(x, v), -200))
    const next = m.x + (dt * LIVE.w) / LIVE.seconds
    const column = ctx.createImageData(1, LIVE.h)
    for (let r = 0; r < LIVE.h; r++) {
      const bin = Math.round((((LIVE.h - 0.5 - r) / LIVE.h) * (HIGH + 1500) * m.node.fftSize) / m.rate)
      const level = Math.max(0, Math.min(1, ((m.bins[bin] ?? -200) - m.loud) / 46 + 1))
      const k = Math.round(level * 255) * 3
      column.data.set([PALETTE[k], PALETTE[k + 1], PALETTE[k + 2], 255], r * 4)
    }
    for (let x = Math.floor(m.x); x <= Math.floor(next); x++) ctx.putImageData(column, x % LIVE.w, 0)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect((Math.floor(next) + 1) % LIVE.w, 0, 1, LIVE.h)
    m.x = next % LIVE.w
  })

  return (
    <div className="spectro">
      <canvas ref={ref} width={LIVE.w} height={LIVE.h} role="img" aria-label="麥克風聽到的聲音，即時的頻譜圖" />
    </div>
  )
}
