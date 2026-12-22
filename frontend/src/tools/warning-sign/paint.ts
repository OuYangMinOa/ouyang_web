import { cssColor, newCanvas } from '../kit/canvas'
import { fitText } from '../kit/draw'
import type { SignType } from './presets'

// 告示牌的顏色照實際的標誌，跟網站主題無關
const RED = '#c8161d'
const BLUE = '#00529f'
const GREEN = '#006b43'
const BROWN = '#6b3a1c'
const YELLOW = '#ffc20e'
const BLACK = '#151515'

export const SIZE = 1080

type Sign = { type: SignType; icon: string; text: string; scene: boolean }

export function paintSign(sign: Sign): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(SIZE, SIZE)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (sign.scene) scene(ctx, sign.type)
  if (sign.type === 'warn' || sign.type === 'ban' || sign.type === 'must') symbol(ctx, sign)
  else if (sign.type === 'highway') highway(ctx, sign.text)
  else if (sign.type === 'tour') tour(ctx, sign)
  else if (sign.type === 'site') site(ctx, sign)
  else led(ctx, sign.text)
  return canvas
}

const font = (size: number) => `900 ${size}px ${cssColor('--sans')}`

/** 在方框裡置中寫字，盡量寫大 */
function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, color: string, max = 150) {
  const { size, lines } = fitText(ctx, text, { maxWidth: w, maxHeight: h, max, lineHeight: 1.22, font })
  ctx.fillStyle = color
  lines.forEach((l, i) => ctx.fillText(l, x + w / 2, y + h / 2 + (i - (lines.length - 1) / 2) * size * 1.22))
}

function board(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, r = 36) {
  ctx.save()
  ctx.shadowColor = 'rgb(0 0 0 / .35)'
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 8
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fill()
  ctx.restore()
}

function inset(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, gap = 16, width = 9, r = 24) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.beginPath()
  ctx.roundRect(x + gap, y + gap, w - gap * 2, h - gap * 2, r)
  ctx.stroke()
}

/** 天空、遠山和一根柱子 */
function scene(ctx: CanvasRenderingContext2D, type: SignType) {
  const g = ctx.createLinearGradient(0, 0, 0, SIZE)
  g.addColorStop(0, '#6fb7e9')
  g.addColorStop(0.8, '#dff1fa')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.fillStyle = 'rgb(255 255 255 / .85)'
  for (const [x, y, r] of [[170, 150, 52], [240, 130, 70], [320, 158, 48], [820, 90, 44], [890, 78, 60], [960, 100, 40]]) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 7)
    ctx.fill()
  }
  for (const [color, base, k] of [['#9cc4a4', 900, 0], ['#5f9a6c', 960, 2]] as const) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, SIZE)
    for (let x = 0; x <= SIZE; x += 20) ctx.lineTo(x, base - 60 * Math.sin(x / 190 + k) - 26 * Math.sin(x / 71 + k))
    ctx.lineTo(SIZE, SIZE)
    ctx.fill()
  }
  const pole = ctx.createLinearGradient(0, 0, 46, 0)
  pole.addColorStop(0, '#8d949b')
  pole.addColorStop(0.4, '#e3e7ea')
  pole.addColorStop(1, '#7c838a')
  for (const x of type === 'highway' || type === 'led' ? [190, SIZE - 236] : [SIZE / 2 - 23]) {
    ctx.save()
    ctx.translate(x, 0)
    ctx.fillStyle = pole
    ctx.fillRect(0, 300, 46, SIZE)
    ctx.restore()
  }
}

/** 注意、禁止、遵行：上面是圖形，下面是附牌 */
function symbol(ctx: CanvasRenderingContext2D, { type, icon, text }: Sign) {
  const cx = SIZE / 2
  const cy = 370
  ctx.save()
  ctx.shadowColor = 'rgb(0 0 0 / .35)'
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 8
  if (type === 'warn') {
    const tri = (r: number) => {
      ctx.beginPath()
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3
        ctx.lineTo(cx + Math.cos(a) * r, cy + 85 + Math.sin(a) * r)
      }
      ctx.closePath()
    }
    ctx.lineJoin = 'round'
    ctx.strokeStyle = ctx.fillStyle = RED
    ctx.lineWidth = 70
    tri(360)
    ctx.stroke()
    ctx.restore()
    ctx.fillStyle = RED
    tri(360)
    ctx.fill()
    ctx.strokeStyle = ctx.fillStyle = '#ffffff'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 22
    tri(286)
    ctx.fill()
    ctx.stroke()
  } else {
    ctx.fillStyle = type === 'ban' ? RED : BLUE
    ctx.beginPath()
    ctx.arc(cx, cy, 318, 0, 7)
    ctx.fill()
    ctx.restore()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 10
    ctx.beginPath()
    ctx.arc(cx, cy, 304, 0, 7)
    ctx.stroke()
    if (type === 'ban') {
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(cx, cy, 244, 0, 7)
      ctx.fill()
    }
  }
  if (icon) {
    ctx.fillStyle = type === 'must' ? '#fff' : BLACK
    ctx.font = `${type === 'warn' ? 250 : 290}px ${cssColor('--sans')}`
    ctx.fillText(icon, cx, type === 'warn' ? cy + 105 : cy + 10)
  }
  if (type === 'ban') {
    ctx.strokeStyle = RED
    ctx.lineWidth = 56
    ctx.beginPath()
    ctx.moveTo(cx - 190, cy - 190)
    ctx.lineTo(cx + 190, cy + 190)
    ctx.stroke()
  }
  if (!text.trim()) return
  board(ctx, 140, 742, 800, 270, type === 'must' ? BLUE : '#ffffff', 28)
  inset(ctx, 140, 742, 800, 270, type === 'must' ? '#ffffff' : type === 'ban' ? RED : BLACK, 12, 8, 20)
  label(ctx, text, 180, 768, 720, 218, type === 'must' ? '#ffffff' : BLACK, 120)
}

function highway(ctx: CanvasRenderingContext2D, text: string) {
  const rows = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4)
  const h = 130 + rows.length * 165
  const y = Math.max(60, 470 - h / 2)
  board(ctx, 70, y, 940, h, GREEN)
  inset(ctx, 70, y, 940, h, '#ffffff')
  rows.forEach((row, i) => {
    // 最後一段是距離，靠右；其餘是地名
    const parts = row.split(/\s+/)
    const at = parts.findIndex((p, k) => k > 0 && /^[\d.]/.test(p))
    const [name, tail] = at > 0 ? [parts.slice(0, at).join(' '), parts.slice(at).join(' ')] : parts.length > 1 ? [parts.slice(0, -1).join(' '), parts.at(-1)!] : [row, '']
    const cy = y + 65 + 165 * (i + 0.5)
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'left'
    ctx.font = font(116)
    ctx.fillText(name, 136, cy, tail ? 500 : 800)
    ctx.textAlign = 'right'
    ctx.font = font(94)
    ctx.fillText(tail, 944, cy, 290)
  })
  ctx.textAlign = 'center'
}

function tour(ctx: CanvasRenderingContext2D, { icon, text }: Sign) {
  board(ctx, 90, 220, 900, 470, BROWN)
  inset(ctx, 90, 220, 900, 470, '#ffffff')
  if (icon) {
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.roundRect(150, 300, 260, 310, 30)
    ctx.fill()
    ctx.font = `180px ${cssColor('--sans')}`
    ctx.fillStyle = BROWN
    ctx.fillText(icon, 280, 465)
  }
  label(ctx, text.replace(/\s+/g, '\n'), icon ? 440 : 150, 270, icon ? 500 : 780, 370, '#ffffff', 170)
}

function site(ctx: CanvasRenderingContext2D, { icon, text }: Sign) {
  const box = { x: 90, y: 130, w: 900, h: 740 }
  board(ctx, box.x, box.y, box.w, box.h, YELLOW, 20)
  // 上下兩條黃黑斜紋
  for (const y of [box.y, box.y + box.h - 96]) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(box.x, y, box.w, 96, y === box.y ? [20, 20, 0, 0] : [0, 0, 20, 20])
    ctx.clip()
    ctx.fillStyle = BLACK
    for (let x = box.x - 100; x < box.x + box.w; x += 104) {
      ctx.beginPath()
      ctx.moveTo(x, y + 96)
      ctx.lineTo(x + 96, y)
      ctx.lineTo(x + 148, y)
      ctx.lineTo(x + 52, y + 96)
      ctx.fill()
    }
    ctx.restore()
  }
  if (icon) {
    ctx.fillStyle = BLACK
    ctx.font = `190px ${cssColor('--sans')}`
    ctx.fillText(icon, SIZE / 2, box.y + 210)
  }
  label(ctx, text, box.x + 50, box.y + (icon ? 320 : 130), box.w - 100, box.h - (icon ? 440 : 260), BLACK, 170)
}

/** 國道的電子看板：字縮小再一點一點放大畫成燈 */
function led(ctx: CanvasRenderingContext2D, text: string) {
  const x = 60
  const y = 230
  const w = 960
  const h = 480
  board(ctx, x - 24, y - 24, w + 48, h + 48, '#3c4146', 14)
  ctx.fillStyle = '#0a0a0a'
  ctx.fillRect(x, y, w, h)
  const cell = 8
  const cols = w / cell
  const rows = h / cell
  const small = newCanvas(cols, rows, true)
  small.ctx.textAlign = 'center'
  small.ctx.textBaseline = 'middle'
  const { size, lines } = fitText(small.ctx, text, { maxWidth: cols - 6, maxHeight: rows - 4, max: 40, min: 8, lineHeight: 1.2, font: (s) => `500 ${s}px ${cssColor('--sans')}` })
  small.ctx.fillStyle = '#fff'
  lines.forEach((l, i) => small.ctx.fillText(l, cols / 2, rows / 2 + (i - (lines.length - 1) / 2) * size * 1.2 + 1))
  const { data } = small.ctx.getImageData(0, 0, cols, rows)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const a = data[(r * cols + c) * 4 + 3] / 255
      ctx.fillStyle = a > 0.35 ? `rgb(255 ${150 + a * 40} 20 / ${0.45 + a * 0.55})` : '#1d1b16'
      ctx.beginPath()
      ctx.arc(x + (c + 0.5) * cell, y + (r + 0.5) * cell, cell * (a > 0.35 ? 0.46 : 0.3), 0, 7)
      ctx.fill()
    }
}
