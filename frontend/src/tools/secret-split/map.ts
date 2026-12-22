import { newCanvas } from '../kit/canvas'
import { roundRect } from '../kit/draw'
import { createRng, hashText, type Rng } from '../kit/random'
import { encodeQr, type Matrix } from '../qrcode/matrix'
import type { Piece } from './shamir'

// 藏寶圖的樣子只看編號決定，所以拼的人不用拿到圖，也能照著收集到的碎片一塊一塊畫出來。
// 顏色是羊皮紙的顏色，跟網站主題無關

export const MAP = { width: 900, height: 560 }
const INK = '#5b3a1e'

/** 不規則的圓：幾個不同頻率的波加在一起 */
function blob(rng: Rng, cx: number, cy: number, rx: number, ry: number): [number, number][] {
  const waves = Array.from({ length: 5 }, (_, i) => ({ f: i + 2, a: rng.range(0.03, 0.17) / (1 + i * 0.35), p: rng.range(0, 7) }))
  return Array.from({ length: 90 }, (_, i) => {
    const t = (i / 90) * Math.PI * 2
    const r = 1 + waves.reduce((n, w) => n + Math.sin(t * w.f + w.p) * w.a, 0)
    return [cx + Math.cos(t) * rx * r, cy + Math.sin(t) * ry * r]
  })
}

function trace(ctx: CanvasRenderingContext2D, points: [number, number][], grow = 0, cx = 0, cy = 0) {
  ctx.beginPath()
  points.forEach(([x, y], i) => {
    const d = Math.hypot(x - cx, y - cy) || 1
    const px = x + ((x - cx) / d) * grow
    const py = y + ((y - cy) / d) * grow
    if (i) ctx.lineTo(px, py)
    else ctx.moveTo(px, py)
  })
  ctx.closePath()
}

const maps = new Map<string, HTMLCanvasElement>()

export function drawMap(id: string): HTMLCanvasElement {
  const known = maps.get(id)
  if (known) return known
  const { width: W, height: H } = MAP
  const { canvas, ctx } = newCanvas(W, H)
  const rng = createRng(hashText(id))

  const paper = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, W * 0.62)
  paper.addColorStop(0, '#f0dcae')
  paper.addColorStop(0.75, '#e2c58a')
  paper.addColorStop(1, '#bd9353')
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, W, H)
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(110,70,30,${rng.range(0.02, 0.09)})`
    ctx.beginPath()
    ctx.arc(rng.range(0, W), rng.range(0, H), rng.range(1, 13), 0, 7)
    ctx.fill()
  }

  const cx = W / 2 + rng.range(-30, 30)
  const cy = H / 2 + rng.range(-14, 14)
  const coast = blob(rng, cx, cy, 300, 178)
  ctx.lineJoin = 'round'
  // 海岸線外面的水波
  ctx.strokeStyle = INK
  for (const [grow, alpha] of [[26, 0.22], [16, 0.38], [7, 0.6]]) {
    ctx.globalAlpha = alpha
    ctx.lineWidth = 1.6
    trace(ctx, coast, grow, cx, cy)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  trace(ctx, coast)
  ctx.fillStyle = '#d9b878'
  ctx.fill()
  ctx.lineWidth = 4
  ctx.stroke()
  const land = new Path2D()
  coast.forEach(([x, y], i) => (i ? land.lineTo(x, y) : land.moveTo(x, y)))
  land.closePath()
  const inside = (x: number, y: number, pad = 0) => [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad]].every(([dx, dy]) => ctx.isPointInPath(land, x + dx, y + dy))

  // 海浪、船、海怪
  ctx.lineWidth = 2
  for (let i = 0; i < 46; i++) {
    const x = rng.range(30, W - 60)
    const y = rng.range(30, H - 24)
    if (inside(x, y) || inside(x + 26, y) || inside(x, y + 34) || inside(x, y - 34)) continue
    ctx.globalAlpha = 0.5
    ctx.beginPath()
    ctx.arc(x, y, 7, Math.PI, 0)
    ctx.arc(x + 14, y, 7, Math.PI, 0)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = INK
  ctx.font = '54px serif'
  ctx.globalAlpha = 0.85
  ctx.fillText(rng.pick(['⛵', '🐙', '🐋']), 82, H - 74)
  ctx.fillText(rng.pick(['🦑', '🚢', '🧜']), W - 90, 78)
  ctx.globalAlpha = 1

  // 路線：從一邊走到寶藏
  const dig = { x: cx + rng.range(120, 190), y: cy + rng.range(-50, 60) }
  const from = { x: cx - rng.range(170, 215), y: cy + rng.range(-40, 60) }
  const path: [number, number][] = Array.from({ length: 41 }, (_, i) => {
    const t = i / 40
    return [from.x + (dig.x - from.x) * t, from.y + (dig.y - from.y) * t + Math.sin(t * Math.PI * 2.4 + rng.int(1)) * 46 * Math.sin(t * Math.PI)]
  })
  const near = (x: number, y: number, r: number) => path.some(([px, py]) => Math.hypot(px - x, py - y) < r)

  // 山和樹，避開路線
  const things: { x: number; y: number; kind: 'hill' | 'tree' }[] = []
  for (let i = 0; i < 400 && things.length < 34; i++) {
    const x = rng.range(100, W - 100)
    const y = rng.range(70, H - 60)
    if (!inside(x, y, 34) || near(x, y, 38) || things.some((t) => Math.hypot(t.x - x, t.y - y) < 38)) continue
    things.push({ x, y, kind: rng.chance(0.36) ? 'hill' : 'tree' })
  }
  things.sort((a, b) => a.y - b.y)
  for (const t of things) {
    ctx.strokeStyle = INK
    ctx.lineWidth = 2.6
    if (t.kind === 'hill') {
      ctx.fillStyle = '#c79b5a'
      ctx.beginPath()
      ctx.moveTo(t.x - 25, t.y + 15)
      ctx.lineTo(t.x - 3, t.y - 24)
      ctx.lineTo(t.x + 25, t.y + 15)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(t.x - 3, t.y - 24)
      ctx.lineTo(t.x + 4, t.y - 4)
      ctx.lineTo(t.x, t.y + 12)
      ctx.stroke()
    } else {
      ctx.fillStyle = '#8d9a4f'
      ctx.beginPath()
      ctx.moveTo(t.x, t.y + 14)
      ctx.lineTo(t.x, t.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(t.x, t.y - 7, 11, 0, 7)
      ctx.fill()
      ctx.stroke()
    }
  }

  ctx.strokeStyle = '#9c2a1c'
  ctx.lineWidth = 6
  ctx.lineCap = 'round'
  ctx.setLineDash([2, 15])
  ctx.beginPath()
  path.slice(0, -2).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.stroke()
  ctx.setLineDash([])
  ctx.lineWidth = 11
  ctx.beginPath()
  ctx.moveTo(dig.x - 20, dig.y - 20)
  ctx.lineTo(dig.x + 20, dig.y + 20)
  ctx.moveTo(dig.x + 20, dig.y - 20)
  ctx.lineTo(dig.x - 20, dig.y + 20)
  ctx.stroke()

  // 羅盤
  ctx.save()
  ctx.translate(92, 96)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.arc(0, 0, 40, 0, 7)
  ctx.stroke()
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i ? INK : '#9c2a1c'
    ctx.beginPath()
    ctx.moveTo(0, -56)
    ctx.lineTo(9, -9)
    ctx.lineTo(-9, -9)
    ctx.closePath()
    ctx.fill()
    ctx.rotate(Math.PI / 2)
  }
  ctx.restore()
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.strokeRect(14, 14, W - 28, H - 28)

  maps.set(id, canvas)
  return canvas
}

/** 第 x 片的形狀：直的一條，兩邊像被撕開 */
function strip(id: string, n: number, x: number): Path2D {
  const { width: W, height: H } = MAP
  const edge = (i: number): [number, number][] => {
    if (i === 0) return [[0, 0], [0, H]]
    if (i === n) return [[W, 0], [W, H]]
    const rng = createRng(hashText(`${id}-${n}-${i}`))
    const steps = 16
    return Array.from({ length: steps + 1 }, (_, k) => [(W * i) / n + rng.range(-13, 13), (H * k) / steps])
  }
  const p = new Path2D()
  edge(x - 1).forEach(([a, b], i) => (i ? p.lineTo(a, b) : p.moveTo(a, b)))
  edge(x).reverse().forEach(([a, b]) => p.lineTo(a, b))
  p.closePath()
  return p
}

/** 只畫手上有的碎片，其他地方是虛線的空位 */
export function drawPieces(ctx: CanvasRenderingContext2D, id: string, n: number, have: number[]) {
  const map = drawMap(id)
  for (let x = 1; x <= n; x++) {
    const shape = strip(id, n, x)
    ctx.save()
    if (have.includes(x)) {
      ctx.clip(shape)
      ctx.drawImage(map, 0, 0)
    } else {
      ctx.fillStyle = 'rgba(120,85,45,0.12)'
      ctx.fill(shape)
      ctx.strokeStyle = 'rgba(120,85,45,0.6)'
      ctx.lineWidth = 2
      ctx.setLineDash([8, 8])
      ctx.stroke(shape)
      ctx.setLineDash([])
      ctx.fillStyle = 'rgba(120,85,45,0.7)'
      ctx.font = '700 44px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('?', (MAP.width * (x - 0.5)) / n, MAP.height / 2)
    }
    ctx.restore()
  }
}

export const linkOf = (p: Piece) => `${location.origin}/tools/secret-split#${p.code}`

/** 印出來或傳給朋友的一片：上面是地圖碎片，下面是 QR code */
export function drawCard(p: Piece, hint: string): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(1000, 1360)
  ctx.fillStyle = '#fbf3df'
  ctx.fillRect(0, 0, 1000, 1360)
  ctx.save()
  ctx.translate(50, 50)
  drawPieces(ctx, p.id, p.n, [p.x])
  ctx.restore()
  const qr: Matrix = encodeQr(linkOf(p), 'M')
  const size = 540
  ctx.fillStyle = '#ffffff'
  roundRect(ctx, 60, 690, size + 40, size + 40, 20)
  ctx.fill()
  const cell = Math.floor(size / qr.n)
  const pad = 80 + Math.floor((size - cell * qr.n) / 2)
  ctx.fillStyle = '#2b1b0d'
  for (let r = 0; r < qr.n; r++) for (let c = 0; c < qr.n; c++) if (qr.cells[r * qr.n + c]) ctx.fillRect(pad + c * cell, 710 - 80 + pad + r * cell, cell, cell)
  ctx.fillStyle = INK
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const font = (n: number, w = 700) => `${w} ${n}px 'Noto Sans TC', sans-serif`
  ctx.font = font(52)
  ctx.fillText('藏寶圖碎片', 670, 756)
  ctx.font = font(130)
  ctx.fillText(`${p.x}`, 670, 900)
  ctx.font = font(40)
  ctx.fillText(`／ ${p.n}`, 670 + 100, 900)
  ctx.font = font(32, 400)
  const rows = [`集滿任何 ${p.k} 片`, '就能解開秘密', '', '用手機掃 QR code', '收下這一片']
  rows.forEach((t, i) => ctx.fillText(t, 670, 970 + i * 46))
  if (hint) {
    ctx.font = font(30, 400)
    ctx.fillText(`線索：${hint}`, 62, 1328, 880)
  }
  return canvas
}
