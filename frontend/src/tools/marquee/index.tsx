import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { cssColor, newCanvas, paintWithFonts, useFrame } from '../kit/canvas'
import { Check, Chips, Fullscreen, Tabs } from '../kit/ui'
import { isBool, isText, oneOf, useStored } from '../kit/store'
import './marquee.css'

const IDEAS = ['安可！安可！', '我愛你 ❤️', '生日快樂 🎂', '接機：王小明', '讓一讓 我趕火車', '借過一下 謝謝 🙏', '老闆 我要結帳', '可以借我充電器嗎', '下一首 還要聽', '媽 我在這裡', '司機大哥 我要下車', '加油！！！']
const MODES = [
  { value: 'led', label: 'LED 燈牌', icon: '💡' },
  { value: 'big', label: '大字', icon: '🔤' },
] as const
const MOVES = [
  { value: 'left', label: '往左跑' },
  { value: 'right', label: '往右跑' },
  { value: 'still', label: '不動' },
  { value: 'blink', label: '閃爍' },
] as const
const COLORS = [
  { value: '--crt-amber', label: '琥珀' },
  { value: '--crt-red', label: '紅' },
  { value: '--crt-text', label: '綠' },
  { value: '--crt-blue', label: '藍' },
  { value: '--ww-night-danger', label: '粉紅' },
  { value: '--crt-white', label: '白' },
  { value: 'rainbow', label: '彩虹' },
] as const
type Mode = (typeof MODES)[number]['value']
type Move = (typeof MOVES)[number]['value']
type Color = (typeof COLORS)[number]['value']
type Settings = { text: string; mode: Mode; move: Move; color: Color; speed: number }

export default function Marquee() {
  const [text, setText] = useStored('tools:marquee:text', IDEAS[0], isText)
  const [mode, setMode] = useStored<Mode>('tools:marquee:mode', 'led', oneOf(MODES.map((m) => m.value)))
  const [move, setMove] = useStored<Move>('tools:marquee:move', 'left', oneOf(MOVES.map((m) => m.value)))
  const [color, setColor] = useStored<Color>('tools:marquee:color', '--crt-amber', oneOf(COLORS.map((c) => c.value)))
  const [turn, setTurn] = useStored('tools:marquee:turn', true, isBool)
  const [speed, setSpeed] = useState(50)
  const [open, setOpen] = useState(false)
  const settings: Settings = { text, mode, move, color, speed }

  return (
    <div className="kit">
      {!open && <Screen {...settings} turn={false} />}
      <form
        className="inline-form marquee-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) setOpen(true)
        }}
      >
        <input value={text} maxLength={80} placeholder="要秀出來的字" aria-label="跑馬燈文字" onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={!text.trim()}>
          舉起來
        </button>
      </form>
      <Chips label="例子" value={text} options={IDEAS.map((v) => ({ value: v, label: v }))} onPick={setText} />
      <Tabs label="樣子" value={mode} options={MODES} onChange={setMode} />
      <Chips label="動作" value={move} options={MOVES} onPick={setMove} />
      <div className="marquee-colors" role="group" aria-label="顏色">
        {COLORS.map((c) => (
          <button key={c.value} type="button" className={`${c.value === 'rainbow' ? 'rainbow' : ''} ${c.value === color ? 'active' : ''}`} style={c.value === 'rainbow' ? undefined : { background: `var(${c.value})` }} aria-label={c.label} aria-pressed={c.value === color} onClick={() => setColor(c.value)} />
        ))}
      </div>
      {(move === 'left' || move === 'right') && <Range label="速度" value={speed} min={10} max={100} onChange={setSpeed} />}
      <Check checked={turn} onChange={setTurn} hint="手機直的拿時，字會轉 90 度，橫著舉剛剛好">
        手機自動橫過來
      </Check>
      <p className="muted kit-notes">舉起來之後螢幕不會自動變暗，記得把亮度調到最大。看表演時請舉在胸口，不要擋到後面的人。</p>
      {open && (
        <Fullscreen label="跑馬燈" className="marquee-full" onClose={() => setOpen(false)}>
          <Screen {...settings} turn={turn} />
          <button type="button" className="kit-full-close" onClick={() => setOpen(false)}>
            ✕
          </button>
        </Fullscreen>
      )}
    </div>
  )
}

/** LED 直的有幾顆燈 */
const ROWS = 34

function Screen({ text, mode, move, color, speed, turn }: Settings & { turn: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const strip = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null)
  const mask = useRef<{ cell: number; canvas: HTMLCanvasElement } | null>(null)
  const offset = useRef(0)
  const [ready, setReady] = useState(0)
  useEffect(() => paintWithFonts([["900 40px 'Noto Sans TC'", text]], () => setReady((n) => n + 1)), [text])

  /** 整串字先畫成一條，之後每一格只要平移 */
  function stripOf(height: number, factor: number) {
    const key = `${text}|${color}|${height}|${ready}`
    if (strip.current?.key === key) return strip.current.canvas
    const font = `900 ${Math.floor(height * factor)}px ${cssColor('--sans')}`
    const probe = newCanvas(1, 1).ctx
    probe.font = font
    const width = Math.min(16000, Math.max(1, Math.ceil(probe.measureText(text).width) + 4))
    const { canvas, ctx } = newCanvas(width, height)
    ctx.font = font
    ctx.textBaseline = 'middle'
    if (color === 'rainbow') {
      const g = ctx.createLinearGradient(0, 0, width, 0)
      for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, `hsl(${(i * 97) % 360} 95% 62%)`)
      ctx.fillStyle = g
    } else ctx.fillStyle = cssColor(color)
    ctx.fillText(text, 2, height * 0.53)
    strip.current = { key, canvas }
    return canvas
  }

  useFrame((dt, t) => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = Math.min(2, devicePixelRatio || 1)
    const fullW = Math.round(canvas.clientWidth * dpr)
    const fullH = Math.round(canvas.clientHeight * dpr)
    if (canvas.width !== fullW || canvas.height !== fullH) {
      canvas.width = fullW
      canvas.height = fullH
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = cssColor('--crt-bg')
    ctx.fillRect(0, 0, fullW, fullH)
    const sideways = turn && fullH > fullW
    const [w, h] = sideways ? [fullH, fullW] : [fullW, fullH]
    if (sideways) {
      ctx.translate(fullW, 0)
      ctx.rotate(Math.PI / 2)
    }

    const led = mode === 'led'
    const cell = Math.max(3, Math.floor(h / (ROWS + 4)))
    const image = led ? stripOf(ROWS, 0.86) : stripOf(Math.min(900, Math.round(h * 0.86)), 0.8)
    const scale = led ? cell : (h * 0.86) / image.height
    const length = image.width * scale
    // 不動的時候塞不下就縮小
    const still = move === 'still' || move === 'blink'
    const visible = move !== 'blink' || t % 1 < 0.68
    offset.current += dt * (speed / 50) * h * 0.9
    const span = length + w
    let x = still ? (w - length) / 2 : move === 'left' ? w - (offset.current % span) : (offset.current % span) - length
    if (led) x = Math.round(x / cell) * cell
    const top = led ? Math.floor((h - ROWS * cell) / 2 / cell) * cell : h * 0.07

    if (led) {
      ctx.fillStyle = cssColor('--crt-dim')
      ctx.globalAlpha = 0.22
      ctx.fillRect(0, 0, w, h)
      ctx.globalAlpha = 1
    }
    if (visible) {
      ctx.imageSmoothingEnabled = !led
      const shrink = still ? Math.min(1, (w * 0.96) / length) : 1
      if (shrink < 1) {
        const k = led ? Math.max(1, Math.floor(scale * shrink)) : scale * shrink
        ctx.drawImage(image, (w - image.width * k) / 2, (h - image.height * k) / 2, image.width * k, image.height * k)
      } else ctx.drawImage(image, x, top, length, image.height * scale)
    }
    if (led) {
      // 上面蓋一層挖了圓洞的黑板，就是一顆一顆的燈
      if (mask.current?.cell !== cell) {
        const m = newCanvas(cell, cell)
        m.ctx.fillStyle = cssColor('--crt-bg')
        m.ctx.fillRect(0, 0, cell, cell)
        m.ctx.globalCompositeOperation = 'destination-out'
        m.ctx.beginPath()
        m.ctx.arc(cell / 2, cell / 2, cell * 0.43, 0, 7)
        m.ctx.fill()
        mask.current = { cell, canvas: m.canvas }
      }
      ctx.fillStyle = ctx.createPattern(mask.current.canvas, 'repeat')!
      ctx.fillRect(0, 0, w, h)
    }
  })

  return <canvas ref={ref} className="marquee-screen" role="img" aria-label={`跑馬燈：${text}`} />
}
