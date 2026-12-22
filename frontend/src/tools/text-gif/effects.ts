import { cssColor, newCanvas } from '../kit/canvas'

/** 一格畫面：t 從 0 走到 1 是一輪，要能無縫接回開頭 */
export type Draw = (ctx: CanvasRenderingContext2D, t: number, text: Layout, colors: Colors) => void

export type Colors = { ink: string; edge: string; back: string | null }
export type Layout = {
  width: number
  height: number
  size: number
  font: string
  /** 每個字的中心位置 */
  chars: { ch: string; x: number; y: number; line: number }[]
}

export function layoutText(ctx: CanvasRenderingContext2D, text: string, width: number, height: number, family: string): Layout {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4)
  const fontOf = (size: number) => `900 ${size}px ${family}, ${cssColor('--sans')}`
  ctx.font = fontOf(100)
  const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width))
  const size = Math.min((width * 0.8 * 100) / widest, (height * 0.72) / Math.max(1, lines.length) / 1.15)
  ctx.font = fontOf(size)
  const chars: Layout['chars'] = []
  lines.forEach((line, i) => {
    const y = height / 2 + (i - (lines.length - 1) / 2) * size * 1.18
    let x = width / 2 - ctx.measureText(line).width / 2
    for (const ch of line) {
      const w = ctx.measureText(ch).width
      chars.push({ ch, x: x + w / 2, y, line: i })
      x += w
    }
  })
  return { width, height, size, font: fontOf(size), chars }
}

const TAU = Math.PI * 2

function put(ctx: CanvasRenderingContext2D, ch: string, x: number, y: number, size: number, ink: string, edge: string) {
  ctx.lineJoin = 'round'
  ctx.lineWidth = size * 0.17
  ctx.strokeStyle = edge
  ctx.strokeText(ch, x, y)
  ctx.fillStyle = ink
  ctx.fillText(ch, x, y)
}

/** 固定的亂數：同一格每次畫都一樣，預覽和輸出才會一致 */
const jitter = (seed: number) => {
  const v = Math.sin(seed * 127.1) * 43758.5453
  return (v - Math.floor(v)) * 2 - 1
}
const rainbow = (h: number) => `hsl(${((h % 1) + 1) % 1 * 360} 95% 55%)`

export const EFFECTS: { value: string; label: string; draw: Draw; /** 一輪幾毫秒 */ ms: number }[] = [
  {
    value: 'wave', label: '🌈 彩虹波浪', ms: 1200,
    draw: (ctx, t, l, c) => l.chars.forEach(({ ch, x, y }, i) => put(ctx, ch, x, y + Math.sin(TAU * (t - i * 0.12)) * l.size * 0.14, l.size, rainbow(t - i * 0.09), c.edge)),
  },
  {
    value: 'shake', label: '🫨 地震', ms: 500,
    draw: (ctx, t, l, c) => {
      const f = Math.floor(t * 10)
      l.chars.forEach(({ ch, x, y }, i) => put(ctx, ch, x + jitter(f * 31 + i) * l.size * 0.07, y + jitter(f * 17 + i * 3) * l.size * 0.07, l.size, c.ink, c.edge))
    },
  },
  {
    value: 'jump', label: '🐸 跳跳', ms: 1100,
    draw: (ctx, t, l, c) =>
      l.chars.forEach(({ ch, x, y }, i) => {
        const p = (((t - i / Math.max(4, l.chars.length)) % 1) + 1) % 1
        const up = p < 0.45 ? Math.sin((p / 0.45) * Math.PI) : 0
        const flat = p > 0.45 && p < 0.6 ? Math.sin(((p - 0.45) / 0.15) * Math.PI) * 0.18 : 0
        ctx.save()
        ctx.translate(x, y - up * l.size * 0.42 + l.size * 0.45)
        ctx.scale(1 + flat, 1 - flat)
        put(ctx, ch, 0, -l.size * 0.45, l.size, c.ink, c.edge)
        ctx.restore()
      }),
  },
  {
    value: 'slam', label: '💥 衝出來', ms: 1600,
    draw: (ctx, t, l, c) => {
      const p = Math.min(1, t / 0.2)
      const scale = t < 0.2 ? 5 - 4 * p * p : 1 + Math.sin((t - 0.2) * 40) * Math.exp(-(t - 0.2) * 14) * 0.18
      const quake = t > 0.2 && t < 0.5 ? (0.5 - t) * l.size * 0.35 : 0
      ctx.save()
      ctx.globalAlpha = t > 0.9 ? (1 - t) * 10 : Math.min(1, p * 1.4)
      ctx.translate(l.width / 2 + jitter(Math.floor(t * 30)) * quake, l.height / 2 + jitter(Math.floor(t * 30) + 9) * quake)
      ctx.scale(scale, scale)
      ctx.translate(-l.width / 2, -l.height / 2)
      for (const { ch, x, y } of l.chars) put(ctx, ch, x, y, l.size, c.ink, c.edge)
      ctx.restore()
    },
  },
  {
    value: 'neon', label: '💡 霓虹燈', ms: 2000,
    draw: (ctx, t, l, c) =>
      l.chars.forEach(({ ch, x, y }, i) => {
        // 第一個字接觸不良
        const off = i === 0 ? [0.1, 0.14, 0.2, 0.62, 0.66].some((k) => t > k && t < k + 0.03) : t > 0.9 && t < 0.94
        // 先在另一張畫布描邊再把字挖空，才不會看到筆畫交疊的線
        const s = Math.ceil(l.size * 1.4)
        const tube = newCanvas(s * 2, s * 2)
        tube.ctx.scale(2, 2)
        tube.ctx.font = l.font
        tube.ctx.textAlign = 'center'
        tube.ctx.textBaseline = 'middle'
        tube.ctx.lineJoin = 'round'
        tube.ctx.strokeStyle = c.ink
        tube.ctx.lineWidth = l.size * 0.11
        tube.ctx.strokeText(ch, s / 2, s / 2)
        tube.ctx.globalCompositeOperation = 'destination-out'
        tube.ctx.fillText(ch, s / 2, s / 2)
        ctx.save()
        ctx.globalAlpha = off ? 0.25 : 1
        for (const blur of off ? [0] : [0.45, 0.16]) {
          ctx.shadowColor = blur ? c.ink : 'transparent'
          ctx.shadowBlur = l.size * blur
          ctx.drawImage(tube.canvas, x - s / 2, y - s / 2, s, s)
        }
        ctx.restore()
      }),
  },
  {
    value: 'type', label: '⌨️ 打字', ms: 2600,
    draw: (ctx, t, l, c) => {
      const n = Math.min(l.chars.length, Math.floor((t / 0.65) * (l.chars.length + 1)))
      l.chars.slice(0, n).forEach(({ ch, x, y }) => put(ctx, ch, x, y, l.size, c.ink, c.edge))
      const last = l.chars[Math.max(0, n - 1)]
      if (last && Math.floor(t * 12) % 2 === 0) {
        ctx.fillStyle = c.ink
        ctx.fillRect(last.x + (n ? l.size * 0.56 : -l.size * 0.5), last.y - l.size * 0.46, l.size * 0.08, l.size * 0.92)
      }
    },
  },
  {
    value: 'spin', label: '🪙 翻轉', ms: 1400,
    draw: (ctx, t, l, c) =>
      l.chars.forEach(({ ch, x, y }, i) => {
        const k = Math.cos(TAU * (t - i * 0.07))
        ctx.save()
        ctx.translate(x, y)
        ctx.scale(Math.abs(k) < 0.06 ? 0.06 : Math.abs(k), 1)
        put(ctx, ch, 0, 0, l.size, k > 0 ? c.ink : c.edge, k > 0 ? c.edge : c.ink)
        ctx.restore()
      }),
  },
  {
    value: 'party', label: '🎉 派對', ms: 900,
    draw: (ctx, t, l, c) => {
      const f = Math.floor(t * 6)
      ctx.fillStyle = rainbow(f / 6)
      ctx.fillRect(0, 0, l.width, l.height)
      ctx.save()
      ctx.translate(l.width / 2, l.height / 2)
      ctx.fillStyle = rainbow(f / 6 + 0.12)
      for (let i = 0; i < 10; i++) {
        ctx.rotate(TAU / 10)
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.arc(0, 0, l.width, t * (TAU / 10) * 2, t * (TAU / 10) * 2 + TAU / 20)
        ctx.fill()
      }
      const s = 1 + Math.abs(Math.sin(TAU * t)) * 0.12
      ctx.scale(s, s)
      ctx.rotate(Math.sin(TAU * t) * 0.07)
      ctx.translate(-l.width / 2, -l.height / 2)
      for (const { ch, x, y } of l.chars) put(ctx, ch, x, y, l.size, c.ink, c.edge)
      ctx.restore()
    },
  },
  {
    value: 'glitch', label: '📺 故障', ms: 1500,
    draw: (ctx, t, l, c) => {
      const f = Math.floor(t * 18)
      const bad = [2, 3, 4, 9, 10, 15].includes(f)
      const d = bad ? l.size * 0.09 * (1 + Math.abs(jitter(f))) : l.size * 0.015
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      for (const [dx, color] of [[-d, '#ff2a6d'], [d, '#05d9e8'], [0, c.ink]] as const) {
        ctx.globalAlpha = dx ? 0.75 : 1
        ctx.fillStyle = color
        for (const { ch, x, y } of l.chars) ctx.fillText(ch, x + dx, y + (bad && dx ? jitter(f + 4) * 4 : 0))
      }
      ctx.restore()
      if (!bad) return
      // 幾條橫的切片往旁邊錯開
      const { a, d: sy } = ctx.getTransform()
      for (let i = 0; i < 4; i++) {
        const y = ((jitter(f * 5 + i) + 1) / 2) * l.height
        const h = l.height * 0.06
        ctx.drawImage(ctx.canvas, 0, y * sy, l.width * a, h * sy, jitter(f * 7 + i) * l.size * 0.35, y, l.width, h)
      }
    },
  },
  {
    value: 'heart', label: '💓 心跳', ms: 1000,
    draw: (ctx, t, l, c) => {
      const beat = (at: number) => Math.exp(-(((t - at) * 11) ** 2))
      const s = 1 + 0.22 * beat(0.18) + 0.16 * beat(0.42)
      ctx.save()
      ctx.translate(l.width / 2, l.height / 2)
      ctx.scale(s, s)
      ctx.translate(-l.width / 2, -l.height / 2)
      for (const { ch, x, y } of l.chars) put(ctx, ch, x, y, l.size, c.ink, c.edge)
      ctx.restore()
    },
  },
]
