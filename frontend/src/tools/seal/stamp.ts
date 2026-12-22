import { cssColor, newCanvas } from '../kit/canvas'
import { createRng, type Rng } from '../kit/random'

export const SIZE = 900

export const SHAPES = [
  { value: 'red', label: '方章・朱文' },
  { value: 'white', label: '方章・白文' },
  { value: 'round', label: '圓章' },
  { value: 'gourd', label: '葫蘆章' },
  { value: 'rubber', label: '橡皮章' },
  { value: 'date', label: '日期章' },
  { value: 'teacher', label: '老師的章' },
] as const
export type Shape = (typeof SHAPES)[number]['value']

// 印泥的顏色是成品的一部分，跟網站主題無關
export const INKS = [
  { value: '#c3272b', label: '朱砂' },
  { value: '#1f4fa3', label: '藍印水' },
  { value: '#5b2a86', label: '紫印水' },
  { value: '#1b1b1b', label: '黑印水' },
]

export const PRESETS: { text: string; shape: Shape; note?: string }[] = [
  { text: '朕知道了', shape: 'red' },
  { text: '准奏', shape: 'white' },
  { text: '再議', shape: 'white' },
  { text: '貓大人印', shape: 'red' },
  { text: '吃飽沒', shape: 'round' },
  { text: '福', shape: 'gourd' },
  { text: '甲上', shape: 'teacher', note: '你很棒' },
  { text: '再加油', shape: 'teacher', note: '訂正後再交' },
  { text: '已讀', shape: 'date', note: '懶得回' },
  { text: '收到', shape: 'date', note: '明天再說' },
  { text: '急件', shape: 'rubber', note: '其實沒有很急' },
  { text: '退件', shape: 'rubber', note: '重做' },
  { text: '本人不在', shape: 'rubber', note: '在也當作不在' },
  { text: '下班了', shape: 'rubber', note: '有事請自理' },
  { text: '睡到自然醒之寶', shape: 'red' },
]

/** 看起來像機關、公司、銀行的章不刻：這裡只做好玩的 */
export const isOfficial = (text: string) => /公司|有限|股份|企業|商號|政府|法院|檢察|警|公所|戶政|地政|稅|海關|部$|局$|署$|處$|院$|委員會|大學|國中|國小|高中|醫院|診所|銀行|發票|統一編號|統編|公證|印鑑|關防|合格證|檢驗/.test(text)

/** 字怎麼排：每一直行幾個字，由右到左 */
function columns(n: number): number[] {
  const shapes: Record<number, number[]> = { 1: [1], 2: [2], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [3, 3], 7: [3, 4], 8: [4, 4], 9: [3, 3, 3] }
  return shapes[n] ?? [3, 3, 3]
}

/** 把一個字撐滿整格：印章的字會跟著格子變寬變高 */
function fill(ctx: CanvasRenderingContext2D, ch: string, x: number, y: number, w: number, h: number, bold: number) {
  ctx.save()
  ctx.font = `900 200px ${cssColor('--serif')}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const m = ctx.measureText(ch)
  const gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight || 1
  const gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent || 1
  // 「一」這種很扁的字不能撐太高
  const sx = Math.min(w / gw, 3)
  const sy = Math.min(h / gh, sx * 2.1)
  ctx.translate(x + w / 2, y + h / 2)
  ctx.scale(sx, sy)
  const px = -gw / 2 + m.actualBoundingBoxLeft
  const py = -gh / 2 + m.actualBoundingBoxAscent
  ctx.lineJoin = 'round'
  ctx.lineWidth = bold
  if (bold > 0) ctx.strokeText(ch, px, py)
  ctx.fillText(ch, px, py)
  ctx.restore()
}

function grid(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, gap: number, bold: number) {
  const chars = [...text].slice(0, 9)
  const cols = columns(chars.length)
  const cw = (w - gap * (cols.length - 1)) / cols.length
  let i = 0
  cols.forEach((n, c) => {
    const ch = (h - gap * (n - 1)) / n
    const left = x + w - cw - c * (cw + gap)
    for (let r = 0; r < n; r++) fill(ctx, chars[i++], left, y + r * (ch + gap), cw, ch, bold)
  })
}

export function drawStamp({ text, note, shape, ink, wear, seed }: { text: string; note: string; shape: Shape; ink: string; wear: number; seed: number }): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(SIZE, SIZE)
  const rng = createRng(seed)
  ctx.fillStyle = ctx.strokeStyle = ink
  const sans = cssColor('--sans')
  const c = SIZE / 2
  ctx.save()
  // 手蓋的章不會剛好是正的
  ctx.translate(c, c)
  ctx.rotate((rng.next() - 0.5) * (shape === 'red' || shape === 'white' ? 0.05 : 0.22))
  ctx.translate(-c, -c)

  if (shape === 'red') {
    ctx.lineWidth = 34
    ctx.strokeRect(110, 110, 680, 680)
    grid(ctx, text, 158, 158, 584, 584, 26, 3)
  } else if (shape === 'white') {
    ctx.fillRect(100, 100, 700, 700)
    ctx.globalCompositeOperation = 'destination-out'
    grid(ctx, text, 146, 146, 608, 608, 30, 0)
    ctx.globalCompositeOperation = 'source-over'
  } else if (shape === 'round') {
    ctx.lineWidth = 30
    ctx.beginPath()
    ctx.arc(c, c, 345, 0, 7)
    ctx.stroke()
    grid(ctx, text, c - 222, c - 222, 444, 444, 24, 2)
  } else if (shape === 'gourd') {
    ctx.lineWidth = 28
    ctx.beginPath()
    ctx.moveTo(c - 26, 90)
    ctx.bezierCurveTo(c - 30, 130, c - 200, 130, c - 190, 290)
    ctx.bezierCurveTo(c - 184, 370, c - 120, 380, c - 130, 410)
    ctx.bezierCurveTo(c - 330, 460, c - 340, 800, c, 810)
    ctx.bezierCurveTo(c + 340, 800, c + 330, 460, c + 130, 410)
    ctx.bezierCurveTo(c + 120, 380, c + 184, 370, c + 190, 290)
    ctx.bezierCurveTo(c + 200, 130, c + 30, 130, c + 26, 90)
    ctx.closePath()
    ctx.stroke()
    const chars = [...text]
    if (chars.length === 1) grid(ctx, text, c - 160, 460, 320, 290, 0, 3)
    else {
      fill(ctx, chars[0], c - 105, 185, 210, 190, 2)
      grid(ctx, chars.slice(1).join(''), c - 170, 460, 340, 290, 18, 2)
    }
  } else if (shape === 'rubber') {
    ctx.lineWidth = 20
    const h = note ? 420 : 330
    ctx.strokeRect(70, c - h / 2, 760, h)
    ctx.lineWidth = 7
    ctx.strokeRect(96, c - h / 2 + 26, 708, h - 52)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 200px ${sans}`
    const size = Math.min(210, (640 / ctx.measureText(text).width) * 200)
    ctx.font = `900 ${size}px ${sans}`
    ctx.fillText(text, c, c - (note ? 48 : -6))
    if (note) {
      ctx.fillRect(130, c + 82, 640, 6)
      ctx.font = `700 62px ${sans}`
      ctx.fillText(note, c, c + 134, 620)
    }
  } else if (shape === 'date') {
    ctx.lineWidth = 16
    ctx.beginPath()
    ctx.arc(c, c, 340, 0, 7)
    ctx.stroke()
    ctx.lineWidth = 9
    ctx.beginPath()
    for (const y of [c - 72, c + 72]) {
      const half = Math.sqrt(340 * 340 - 72 * 72)
      ctx.moveTo(c - half, y)
      ctx.lineTo(c + half, y)
    }
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const now = new Date()
    ctx.font = `700 96px ${sans}`
    ctx.fillText(`${now.getFullYear() - 1911}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`, c, c + 5, 600)
    ctx.font = `900 150px ${sans}`
    ctx.fillText(text, c, c - 180, 440)
    ctx.font = `700 84px ${sans}`
    ctx.fillText(note, c, c + 165, 440)
  } else {
    // 老師的章：花邊、星星、好棒
    ctx.lineWidth = 14
    ctx.beginPath()
    for (let i = 0; i <= 360; i += 3) {
      const a = (i * Math.PI) / 180
      const r = 338 + Math.abs(Math.sin(a * 9)) * 34
      ctx.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r)
    }
    ctx.closePath()
    ctx.stroke()
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(c, c, 312, 0, 7)
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 200px ${sans}`
    const size = Math.min(220, (480 / ctx.measureText(text).width) * 200)
    ctx.font = `900 ${size}px ${sans}`
    ctx.fillText(text, c, c + 4)
    ctx.font = `700 66px ${sans}`
    if (note) ctx.fillText(note, c, c + 178, 400)
    for (const [x, y, r] of [[c, c - 208, 56], [c - 118, c - 178, 38], [c + 118, c - 178, 38]]) star(ctx, x, y, r)
  }
  ctx.restore()
  wearOff(ctx, rng, wear / 100)
  return canvas
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const d = i % 2 ? r * 0.42 : r
    ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d)
  }
  ctx.fill()
}

/** 印泥沾不均勻：細小的白點、幾塊沒蓋到的地方、整體濃淡 */
function wearOff(ctx: CanvasRenderingContext2D, rng: Rng, wear: number) {
  if (wear <= 0) return
  ctx.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 5200 * wear; i++) {
    ctx.globalAlpha = rng.range(0.3, 1)
    ctx.beginPath()
    ctx.arc(rng.range(60, SIZE - 60), rng.range(60, SIZE - 60), rng.range(0.6, 3.4) * (rng.chance(0.06) ? 2.4 : 1), 0, 7)
    ctx.fill()
  }
  for (let i = 0; i < 9 * wear; i++) {
    const x = rng.range(80, SIZE - 80)
    const y = rng.range(80, SIZE - 80)
    const r = rng.range(40, 170)
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgb(0 0 0 / ${0.75 * wear})`)
    g.addColorStop(1, 'rgb(0 0 0 / 0)')
    ctx.globalAlpha = 1
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}
