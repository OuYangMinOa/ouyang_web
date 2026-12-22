import { useEffect, useRef, useState } from 'react'
import { audio, hiss, tone, whiteNoise } from '../kit/audio'
import { cssColor, fitCanvas, newCanvas, reducedMotion } from '../kit/canvas'
import { fitText } from '../kit/draw'
import { Tabs } from '../kit/ui'
import { isCount, useStored } from '../kit/store'
import { pickOther } from '../kit/random'
import './shredder.css'

const WAYS = [
  { value: 'shred', label: '碎紙機', icon: '🗑️' },
  { value: 'burn', label: '燒掉', icon: '🔥' },
  { value: 'space', label: '射向太空', icon: '🚀' },
] as const
type Way = (typeof WAYS)[number]['value']

const LINES = [
  '已經銷毀，沒有備份，也沒有人看過。',
  '那件事現在是一堆紙屑，紙屑不會煩你。',
  '好了，深呼吸。剩下的明天再說。',
  '宇宙簽收了。',
  '你把它寫下來，又把它放下，很厲害。',
  '這張紙比你先下班了。',
  '再大的煩惱，印出來也才一張 A4。',
]
const PLACEHOLDER = '把煩惱寫在這裡。\n例如：明天的報告、那句說錯的話、冰箱裡不知道放了多久的豆腐…'

const W = 640
const H = 560
const PAPER = { w: 300, h: 360 }

export default function Shredder() {
  const [text, setText] = useState('')
  const [way, setWay] = useState<Way>('shred')
  const [running, setRunning] = useState<string | null>(null)
  const [line, setLine] = useState('')
  const [count, setCount] = useStored('tools:shredder:count', 0, isCount)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (running === null) return
    const canvas = canvasRef.current!
    const paper = drawPaper(running)
    const scene = way === 'shred' ? shredScene(paper) : way === 'burn' ? burnScene(paper) : spaceScene(paper)
    const silence = way === 'shred' ? motor() : way === 'burn' ? crackle() : rocket()
    let raf = 0
    const start = performance.now()
    const speed = reducedMotion() ? 3 : 1
    const frame = (now: number) => {
      const t = ((now - start) / 1000) * speed
      const scale = canvas.clientWidth / W
      const ctx = fitCanvas(canvas, canvas.clientWidth, canvas.clientWidth * (H / W))
      ctx.scale(scale, scale)
      ctx.clearRect(0, 0, W, H)
      if (!scene(ctx, t)) {
        ctx.clearRect(0, 0, W, H)
        setRunning(null)
        setText('')
        setCount((n) => n + 1)
        setLine((last) => pickOther(LINES, last))
        tone({ freq: 660, release: 0.5, volume: 0.12 })
        tone({ freq: 990, at: 0.1, release: 0.7, volume: 0.1 })
        return
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      silence()
    }
    // 開始之後就不看其他設定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running])

  return (
    <div className="kit">
      <Tabs label="處理方式" value={way} options={WAYS} onChange={setWay} disabled={running !== null} />
      {running === null ? (
        <textarea className="shred-paper" value={text} maxLength={300} placeholder={PLACEHOLDER} aria-label="寫下煩惱" onChange={(e) => (setText(e.target.value), setLine(''))} />
      ) : (
        <canvas ref={canvasRef} className={`shred-canvas ${way}`} style={{ aspectRatio: `${W} / ${H}` }} role="img" aria-label="正在銷毀" />
      )}
      {line && !text && (
        <p className="shred-line" role="status">
          {line}
        </p>
      )}
      <div className="kit-actions">
        <button type="button" disabled={!text.trim() || running !== null} onClick={() => setRunning(text.trim())}>
          {way === 'shred' ? '放進碎紙機' : way === 'burn' ? '點火' : '發射'}
        </button>
      </div>
      <p className="muted kit-notes">寫的內容不會儲存、不會上傳，按下去就真的沒有了。{count > 0 && `你已經處理掉 ${count} 件煩惱。`}如果煩惱一直回來，可以打 1925（安心專線，24 小時免費）跟人聊聊。</p>
    </div>
  )
}

/** 把字寫在紙上，兩倍解析度 */
function drawPaper(text: string): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(PAPER.w * 2, PAPER.h * 2)
  ctx.scale(2, 2)
  ctx.fillStyle = cssColor('--sheet')
  ctx.fillRect(0, 0, PAPER.w, PAPER.h)
  ctx.strokeStyle = cssColor('--sheet-line')
  ctx.globalAlpha = 0.6
  for (let y = 44; y < PAPER.h; y += 28) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(PAPER.w, y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.fillStyle = cssColor('--sheet-ink')
  ctx.textBaseline = 'top'
  const sans = cssColor('--sans')
  const { size, lines } = fitText(ctx, text, { maxWidth: PAPER.w - 48, maxHeight: PAPER.h - 48, max: 30, font: (s) => `500 ${s}px ${sans}` })
  lines.forEach((l, i) => ctx.fillText(l, 24, 24 + i * size * 1.4))
  return canvas
}

type Scene = (ctx: CanvasRenderingContext2D, t: number) => boolean

function shredScene(paper: HTMLCanvasElement): Scene {
  const N = 26
  const slot = 250
  const x0 = (W - PAPER.w) / 2
  const w = PAPER.w / N
  const feed = 105
  const total = PAPER.h / feed
  const strips = Array.from({ length: N }, (_, i) => ({ sway: Math.random() * 6, spin: (Math.random() - 0.5) * 1.6, vx: (i - N / 2) * 4 + (Math.random() - 0.5) * 40, delay: Math.random() * 0.25 }))
  return (ctx, t) => {
    const fed = Math.min(PAPER.h, Math.max(0, t - 0.4) * feed)
    const shake = fed > 0 && fed < PAPER.h ? (Math.random() - 0.5) * 2.4 : 0
    // 還沒進去的部分
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, W, slot)
    ctx.clip()
    ctx.drawImage(paper, x0 + shake, slot - PAPER.h + fed, PAPER.w, PAPER.h)
    ctx.restore()
    // 出來的紙條：先掛在出口底下，全部碎完後一條一條掉下去
    const done = t - 0.4 - total
    strips.forEach((s, i) => {
      const fall = Math.max(0, done - s.delay)
      const y = slot + 34 + 520 * fall * fall
      const length = fed
      if (y > H || length <= 0) return
      ctx.save()
      ctx.translate(x0 + i * w + s.vx * fall + w / 2, y)
      ctx.rotate(s.spin * fall + Math.sin(t * 9 + s.sway) * 0.025)
      ctx.drawImage(paper, i * w * 2, (PAPER.h - length) * 2, w * 2, length * 2, -w / 2 + 0.7, 0, w - 1.4, length)
      ctx.restore()
    })
    // 機器
    ctx.fillStyle = cssColor('--ship')
    ctx.beginPath()
    ctx.roundRect(x0 - 50 + shake, slot - 4, PAPER.w + 100, 52, 12)
    ctx.fill()
    ctx.fillStyle = cssColor('--crt-bg')
    ctx.fillRect(x0 - 8 + shake, slot, PAPER.w + 16, 7)
    ctx.fillStyle = done < 0 ? cssColor('--crt-red') : cssColor('--crt-text')
    ctx.beginPath()
    ctx.arc(x0 + PAPER.w + 28 + shake, slot + 26, 6, 0, 7)
    ctx.fill()
    return done < 1.5
  }
}

function burnScene(paper: HTMLCanvasElement): Scene {
  const w = 200
  const h = 240
  const { canvas, ctx: small } = newCanvas(w, h)
  small.drawImage(paper, 0, 0, w, h)
  const source = small.getImageData(0, 0, w, h)
  const out = small.createImageData(w, h)
  // 每一點什麼時候燒到：由下往上，加上兩層雜訊讓邊緣不規則
  const grid = Array.from({ length: 3 }, () => Array.from({ length: 40 * 40 }, () => Math.random()))
  const noise = (layer: number, x: number, y: number) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const g = grid[layer]
    const at = (i: number, j: number) => g[((yi + j) % 40) * 40 + ((xi + i) % 40)]
    const u = x - xi
    const v = y - yi
    return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v
  }
  const when = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) when[y * w + x] = (1 - y / h) * 2.7 + noise(0, x / 26, y / 26) * 0.9 + noise(1, x / 8, y / 8) * 0.28 + noise(2, x / 3, y / 3) * 0.09
  const sparks: { x: number; y: number; vx: number; vy: number; life: number }[] = []
  let last = 0
  return (ctx, t) => {
    const dt = Math.min(0.05, t - last)
    last = t
    const burn = t * 0.95
    for (let i = 0; i < when.length; i++) {
      const d = when[i] - burn
      const p = i * 4
      const s = source.data
      const o = out.data
      if (d <= 0) {
        // 燒過的邊緣先亮再變成灰
        const ember = d > -0.07 ? 1 + d / 0.07 : 0
        o[p] = 255 * ember
        o[p + 1] = 130 * ember
        o[p + 2] = 30 * ember
        o[p + 3] = 255 * ember
        continue
      }
      const char = d < 0.32 ? d / 0.32 : 1
      const glow = d < 0.05 ? 1 - d / 0.05 : 0
      o[p] = s[p] * char + 255 * glow
      o[p + 1] = s[p + 1] * char * (0.55 + 0.45 * char) + 150 * glow
      o[p + 2] = s[p + 2] * char * (0.35 + 0.65 * char) + 40 * glow
      o[p + 3] = 255
      if (glow > 0.5 && Math.random() < 0.0035) sparks.push({ x: (i % w) / w, y: Math.floor(i / w) / h, vx: (Math.random() - 0.5) * 40, vy: -60 - Math.random() * 90, life: 1 })
    }
    small.putImageData(out, 0, 0)
    const x0 = (W - PAPER.w) / 2
    const y0 = (H - PAPER.h) / 2
    ctx.drawImage(canvas, x0, y0, PAPER.w, PAPER.h)
    ctx.fillStyle = cssColor('--crt-amber')
    for (const s of sparks) {
      s.life -= dt * 0.8
      s.vx += (Math.random() - 0.5) * 12
      s.x += (s.vx * dt) / PAPER.w
      s.y += (s.vy * dt) / PAPER.h
      if (s.life <= 0) continue
      ctx.globalAlpha = s.life
      ctx.beginPath()
      ctx.arc(x0 + s.x * PAPER.w, y0 + s.y * PAPER.h, 1.5 + s.life * 1.8, 0, 7)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    return burn < 4.4
  }
}

function spaceScene(paper: HTMLCanvasElement): Scene {
  const stars = Array.from({ length: 90 }, () => ({ x: Math.random() * W, y: Math.random() * H, s: 0.5 + Math.random() * 1.6 }))
  return (ctx, t) => {
    const fold = Math.min(1, t / 0.9)
    const fly = Math.max(0, t - 1.5)
    ctx.fillStyle = cssColor('--ww-night')
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = cssColor('--ww-night-text-h')
    for (const s of stars) {
      // 起飛之後星星往下拉成線
      const v = fly * fly * 420 * s.s
      ctx.globalAlpha = 0.3 + s.s * 0.35
      ctx.fillRect(s.x, (s.y + v) % H, s.s, s.s + Math.min(90, fly * fly * 40 * s.s))
    }
    ctx.globalAlpha = 1
    const size = 1 - fold * 0.72
    const x = W / 2 + (t > 0.9 && fly < 0.6 ? (Math.random() - 0.5) * 5 : 0)
    const y = H / 2 + 60 * fold - fly * fly * 260
    ctx.save()
    ctx.translate(x, y)
    if (fold > 0.55) {
      const s = Math.min(1, (fold - 0.55) / 0.45)
      if (fly > 0 || t > 1.2) {
        const flame = 40 + Math.random() * 40
        const g = ctx.createLinearGradient(0, 70, 0, 80 + flame)
        g.addColorStop(0, cssColor('--crt-amber'))
        g.addColorStop(1, 'transparent')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.moveTo(-15, 66)
        ctx.lineTo(0, 84 + flame)
        ctx.lineTo(15, 66)
        ctx.fill()
      }
      ctx.font = `${130 * s}px ${cssColor('--sans')}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.rotate(-Math.PI / 4)
      ctx.fillText('🚀', 0, 0)
    } else {
      ctx.rotate(fold * 5)
      ctx.drawImage(paper, (-PAPER.w * size) / 2, (-PAPER.h * size) / 2, PAPER.w * size, PAPER.h * size)
    }
    ctx.restore()
    return y > -140
  }
}

/** 碎紙機的馬達聲，回傳停止的函式 */
function motor(): () => void {
  const a = audio()
  if (!a) return () => {}
  const { ctx, out } = a
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0, ctx.currentTime)
  gain.gain.linearRampToValueAtTime(0.16, ctx.currentTime + 0.3)
  gain.gain.setValueAtTime(0.16, ctx.currentTime + 3.8)
  gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 4.6)
  const saw = ctx.createOscillator()
  saw.type = 'sawtooth'
  saw.frequency.value = 92
  const low = ctx.createBiquadFilter()
  low.type = 'lowpass'
  low.frequency.value = 700
  const noise = ctx.createBufferSource()
  noise.buffer = whiteNoise(ctx)
  noise.loop = true
  const band = ctx.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = 2600
  band.Q.value = 0.6
  saw.connect(low).connect(gain)
  noise.connect(band).connect(gain)
  gain.connect(out)
  saw.start()
  noise.start()
  return () => {
    saw.stop()
    noise.stop()
    gain.disconnect()
  }
}

function crackle(): () => void {
  hiss({ filter: 'lowpass', freq: 500, attack: 0.4, hold: 3, release: 1, volume: 0.22 })
  const timer = setInterval(() => {
    if (Math.random() < 0.6) hiss({ freq: 1500 + Math.random() * 3000, q: 3, attack: 0.001, release: 0.02 + Math.random() * 0.03, volume: 0.1 + Math.random() * 0.25 })
  }, 60)
  return () => clearInterval(timer)
}

function rocket(): () => void {
  hiss({ filter: 'lowpass', freq: 180, to: 1600, at: 1.1, attack: 0.5, hold: 0.8, release: 1.4, volume: 0.5 })
  return () => {}
}
