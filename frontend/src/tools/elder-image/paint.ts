import { cssColor, newCanvas, paintTinted } from '../kit/canvas'
import { createRng, type Rng } from '../kit/random'

// 成品圖的顏色是固定的（鮮豔就是這種圖的靈魂），跟網站主題無關

export const SIZE = 1080

export const SCENES = [
  { value: 'lotus', label: '🪷 蓮花' },
  { value: 'sunrise', label: '🌅 日出' },
  { value: 'rose', label: '🌹 玫瑰' },
  { value: 'sunflower', label: '🌻 向日葵' },
  { value: 'cherry', label: '🌸 櫻花' },
  { value: 'mountain', label: '⛰️ 山水' },
  { value: 'tea', label: '🍵 泡茶' },
  { value: 'night', label: '🌙 月夜' },
] as const
export type Scene = (typeof SCENES)[number]['value'] | 'photo'

export const STYLES = [
  { value: 'fire', label: '紅黃立體' },
  { value: 'rainbow', label: '七彩' },
  { value: 'berry', label: '桃紅' },
  { value: 'royal', label: '紫金' },
  { value: 'jade', label: '翠綠' },
] as const
export type Style = (typeof STYLES)[number]['value']
const INK: Record<Style, { fill: [string, string]; edge: string; lines: string[] }> = {
  fire: { fill: ['#fff56d', '#ff9500'], edge: '#d10a0a', lines: ['#c40000', '#0b3fc4', '#a1007c', '#0a6b1e'] },
  rainbow: { fill: ['#ff5e5e', '#ffbf00'], edge: '#ffffff', lines: ['#e00034', '#d85a00', '#0a7d2c', '#1746d1'] },
  berry: { fill: ['#ffffff', '#ffc4e6'], edge: '#d3007a', lines: ['#b5006a', '#6a11cb', '#c40000', '#0b3fc4'] },
  royal: { fill: ['#ffe978', '#ffae00'], edge: '#5317a8', lines: ['#4a148c', '#b35c00', '#a1007c', '#0b3fc4'] },
  jade: { fill: ['#fbffb0', '#86e34a'], edge: '#0b6b2b', lines: ['#0b6b2b', '#c40000', '#0b3fc4', '#a14a00'] },
}

export const LAYOUTS = ['top', 'side', 'bottom'] as const
export type Layout = (typeof LAYOUTS)[number]

const GUESTS = ['🐶', '🐱', '🐰', '🐼', '🦋', '🕊️', '🐥', '🍎', '☕', '🎈', '']

export type Card = { greeting: string; sentence: string; blessing: string; date: string; scene: Scene; style: Style; layout: Layout; seed: number; photo?: CanvasImageSource & { width: number; height: number } }

export function paintCard(card: Card): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(SIZE, SIZE)
  const rng = createRng(card.seed)
  if (card.scene === 'photo' && card.photo) {
    const { width, height } = card.photo
    const scale = Math.max(SIZE / width, SIZE / height)
    // 長輩圖的照片都特別鮮豔
    const { photo } = card
    paintTinted(ctx, { saturate: 1.55, contrast: 1.06, brightness: 1.05 }, () =>
      ctx.drawImage(photo, (SIZE - width * scale) / 2, (SIZE - height * scale) / 2, width * scale, height * scale),
    )
    corner(ctx, rng, () => (rng.chance(0.5) ? rose : cherry))
  } else PAINT[card.scene === 'photo' ? 'lotus' : card.scene](ctx, rng)
  sparkle(ctx, rng)

  const guest = rng.pick(GUESTS)
  if (guest && card.scene !== 'photo') {
    ctx.font = `190px ${cssColor('--sans')}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(guest, card.layout === 'side' ? 170 : SIZE - 170, card.layout === 'bottom' ? 470 : 640)
  }
  writeText(ctx, card, rng)
  return canvas
}

/* ---------- 文字 ---------- */

function writeText(ctx: CanvasRenderingContext2D, card: Card, rng: Rng) {
  const ink = INK[card.style]
  const serif = cssColor('--serif')
  const chars = [...card.greeting.trim()].slice(0, 8)
  const lines = card.sentence.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5)
  const gradient = (top: number, bottom: number, i: number) => {
    const g = ctx.createLinearGradient(0, top, 0, bottom)
    if (card.style === 'rainbow') {
      const h = (i * 52 + 350) % 360
      g.addColorStop(0, `hsl(${h} 100% 66%)`)
      g.addColorStop(1, `hsl(${(h + 25) % 360} 100% 42%)`)
    } else {
      g.addColorStop(0, ink.fill[0])
      g.addColorStop(1, ink.fill[1])
    }
    return g
  }
  /** 一個大字：白邊、色邊、漸層，再加一點點歪 */
  const big = (ch: string, x: number, y: number, size: number, i: number) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate((rng.next() - 0.5) * 0.14)
    ctx.font = `900 ${size}px ${serif}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.shadowColor = 'rgb(0 0 0 / .45)'
    ctx.shadowBlur = size * 0.07
    ctx.shadowOffsetY = size * 0.05
    ctx.strokeStyle = card.style === 'rainbow' ? '#222' : '#fff'
    ctx.lineWidth = size * 0.2
    ctx.strokeText(ch, 0, 0)
    ctx.shadowColor = 'transparent'
    ctx.strokeStyle = ink.edge
    ctx.lineWidth = size * 0.11
    ctx.strokeText(ch, 0, 0)
    ctx.fillStyle = gradient(-size / 2, size / 2, i)
    ctx.fillText(ch, 0, 0)
    ctx.restore()
  }
  /** 內文：每一行換一個顏色 */
  const small = (text: string, x: number, y: number, size: number, i: number) => {
    ctx.font = `900 ${size}px ${serif}`
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = size * 0.24
    ctx.strokeText(text, x, y)
    ctx.fillStyle = ink.lines[i % ink.lines.length]
    ctx.fillText(text, x, y)
  }

  if (card.layout === 'side') {
    // 直排：問候在右邊，內文由右往左
    const size = Math.min(250, 900 / Math.max(2, chars.length))
    const x = SIZE - size * 0.72
    chars.forEach((ch, i) => big(ch, x, 90 + size * (i + 0.45) * 1.02, size, i))
    const longest = Math.max(1, ...lines.map((l) => [...l].length))
    const s = Math.min(78, 800 / longest)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    lines.forEach((l, i) => {
      const cx = x - size * 0.72 - s * 1.42 * (i + 0.35)
      ;[...l].forEach((ch, k) => small(ch, cx, 130 + i * 40 + s * 1.08 * (k + 0.5), s, i))
    })
  } else {
    const size = Math.min(300, 940 / Math.max(2, chars.length))
    const top = card.layout === 'top'
    const y = top ? 70 + size / 2 : SIZE - 150 - size / 2
    chars.forEach((ch, i) => big(ch, SIZE / 2 + (i - (chars.length - 1) / 2) * size * 1.04, y, size, i))
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    let s = 84
    ctx.font = `900 100px ${serif}`
    for (const l of lines) s = Math.min(s, (940 / ctx.measureText(l).width) * 100)
    const height = s * 1.36
    const y0 = top ? SIZE - 130 - height * (lines.length - 0.5) : 110 + height * 0.4
    lines.forEach((l, i) => small(l, SIZE / 2, y0 + i * height, s, i))
  }

  // 最底下一條祝福
  const strip = [card.date, card.blessing].filter(Boolean).join('　')
  if (!strip) return
  const g = ctx.createLinearGradient(0, 0, SIZE, 0)
  g.addColorStop(0, 'rgb(190 0 40 / 0)')
  g.addColorStop(0.2, 'rgb(190 0 40 / .85)')
  g.addColorStop(0.8, 'rgb(190 0 40 / .85)')
  g.addColorStop(1, 'rgb(190 0 40 / 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, SIZE - 74, SIZE, 58)
  ctx.fillStyle = '#fff6c9'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 34px ${cssColor('--sans')}`
  ctx.fillText(strip, SIZE / 2, SIZE - 45, SIZE - 80)
}

/* ---------- 花 ---------- */

type Flower = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rng: Rng) => void

function petal(ctx: CanvasRenderingContext2D, length: number, width: number) {
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(-width, -length * 0.35, -width * 0.8, -length * 0.85, 0, -length)
  ctx.bezierCurveTo(width * 0.8, -length * 0.85, width, -length * 0.35, 0, 0)
}

const lotus: Flower = (ctx, x, y, r) => {
  ctx.save()
  ctx.translate(x, y)
  // 後面、中間、前面三層花瓣
  for (const [n, spread, length, light] of [[9, 1.5, 1, 74], [8, 1.2, 0.92, 82], [6, 0.95, 0.72, 90]]) {
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => Math.abs(b - (n - 1) / 2) - Math.abs(a - (n - 1) / 2))
    for (const i of order) {
      ctx.save()
      ctx.rotate((i / (n - 1) - 0.5) * 2 * spread)
      const g = ctx.createLinearGradient(0, 0, 0, -r * length)
      g.addColorStop(0, `hsl(335 100% ${light + 6}%)`)
      g.addColorStop(1, `hsl(335 92% ${light - 14}%)`)
      ctx.fillStyle = g
      petal(ctx, r * length, r * 0.3)
      ctx.fill()
      ctx.strokeStyle = 'rgb(190 40 110 / .3)'
      ctx.lineWidth = r * 0.012
      ctx.stroke()
      ctx.restore()
    }
  }
  ctx.fillStyle = '#ffd84a'
  ctx.beginPath()
  ctx.ellipse(0, -r * 0.1, r * 0.2, r * 0.12, 0, 0, 7)
  ctx.fill()
  ctx.restore()
}

const rose: Flower = (ctx, x, y, r, rng) => {
  const hue = rng.pick([350, 340, 356])
  ctx.save()
  ctx.translate(x, y)
  ctx.fillStyle = '#1e7a34'
  for (let i = 0; i < 4; i++) {
    ctx.save()
    ctx.rotate(rng.range(0, 6.28))
    petal(ctx, r * 1.55, r * 0.42)
    ctx.fill()
    ctx.restore()
  }
  // 一片一片照黃金角往裡面疊
  const n = 30
  for (let i = 0; i < n; i++) {
    const k = 1 - i / n
    const a = i * 2.4
    const d = r * 0.42 * k
    ctx.save()
    ctx.translate(Math.cos(a) * d, Math.sin(a) * d)
    ctx.rotate(a + 1.2)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.68 * k + 2)
    g.addColorStop(0, `hsl(${hue} 88% ${28 + (i % 3) * 5}%)`)
    g.addColorStop(1, `hsl(${hue} 90% ${46 + (i % 4) * 5}%)`)
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.ellipse(0, 0, r * 0.66 * k + 2, r * 0.5 * k + 2, 0, 0, 7)
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()
}

const sunflower: Flower = (ctx, x, y, r, rng) => {
  ctx.save()
  ctx.translate(x, y)
  for (const [n, len, color, turn] of [[20, 1, '#f59b00', 0], [18, 0.88, '#ffd21f', 0.17]] as const)
    for (let i = 0; i < n; i++) {
      ctx.save()
      ctx.rotate((i / n) * Math.PI * 2 + turn)
      ctx.translate(0, -r * 0.3)
      ctx.fillStyle = color
      petal(ctx, r * 0.72 * len * rng.range(0.92, 1.06), r * 0.16)
      ctx.fill()
      ctx.restore()
    }
  ctx.fillStyle = '#5a2d0c'
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.42, 0, 7)
  ctx.fill()
  for (let i = 0; i < 130; i++) {
    const d = Math.sqrt(i / 130) * r * 0.4
    ctx.fillStyle = i % 2 ? '#8a4b16' : '#3a1b06'
    ctx.beginPath()
    ctx.arc(Math.cos(i * 2.4) * d, Math.sin(i * 2.4) * d, r * 0.022, 0, 7)
    ctx.fill()
  }
  ctx.restore()
}

const cherry: Flower = (ctx, x, y, r, rng) => {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rng.range(0, 6))
  for (let i = 0; i < 5; i++) {
    ctx.save()
    ctx.rotate((i / 5) * Math.PI * 2)
    const g = ctx.createLinearGradient(0, 0, 0, -r)
    g.addColorStop(0, '#ff7fae')
    g.addColorStop(0.5, '#ffc6dc')
    g.addColorStop(1, '#fff0f6')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.bezierCurveTo(-r * 0.62, -r * 0.35, -r * 0.42, -r * 1.02, -r * 0.1, -r)
    ctx.lineTo(0, -r * 0.86)
    ctx.lineTo(r * 0.1, -r)
    ctx.bezierCurveTo(r * 0.42, -r * 1.02, r * 0.62, -r * 0.35, 0, 0)
    ctx.fill()
    ctx.restore()
  }
  ctx.strokeStyle = '#d6336c'
  ctx.fillStyle = '#ffd43b'
  ctx.lineWidth = r * 0.03
  for (let i = 0; i < 9; i++) {
    const a = i * 0.7
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(a) * r * 0.34, Math.sin(a) * r * 0.34)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36, r * 0.05, 0, 7)
    ctx.fill()
  }
  ctx.restore()
}

/** 兩個對角擺滿花 */
function corner(ctx: CanvasRenderingContext2D, rng: Rng, kind: () => Flower, size = 105) {
  for (const [cx, cy] of [[0, SIZE], [SIZE, SIZE]]) {
    for (let i = 0; i < 7; i++) {
      const a = (i / 6) * (Math.PI / 2)
      const d = 60 + (i % 2) * 150 + rng.range(0, 40)
      kind()(ctx, cx + (cx ? -1 : 1) * Math.cos(a) * d * 1.25, cy - Math.sin(a) * d * 0.95 - 50, size * rng.range(0.75, 1.1), rng)
    }
  }
}

/* ---------- 場景 ---------- */

function sky(ctx: CanvasRenderingContext2D, ...stops: string[]) {
  const g = ctx.createLinearGradient(0, 0, 0, SIZE)
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, SIZE, SIZE)
}

function rays(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.fillStyle = color
  for (let i = 0; i < 18; i++) {
    ctx.rotate(Math.PI / 9)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(1500, -110)
    ctx.lineTo(1500, 110)
    ctx.fill()
  }
  ctx.restore()
}

function cloud(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath()
  for (const [dx, dy, k] of [[-1.3, 0.1, 0.6], [-0.6, -0.3, 0.8], [0.2, -0.45, 1], [1, -0.1, 0.75], [0.2, 0.15, 0.8]]) {
    ctx.moveTo(x + dx * r + k * r, y + dy * r)
    ctx.arc(x + dx * r, y + dy * r, k * r, 0, 7)
  }
  ctx.fill()
}

function ridge(ctx: CanvasRenderingContext2D, rng: Rng, base: number, height: number, color: string) {
  const a = rng.range(0, 9)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, SIZE)
  for (let x = 0; x <= SIZE; x += 12) ctx.lineTo(x, base - height * (0.5 + 0.3 * Math.sin(x / 130 + a) + 0.2 * Math.sin(x / 47 + a * 3) + 0.08 * Math.sin(x / 15 + a)))
  ctx.lineTo(SIZE, SIZE)
  ctx.fill()
}

function sparkle(ctx: CanvasRenderingContext2D, rng: Rng) {
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = `rgb(255 255 255 / ${rng.range(0.08, 0.28)})`
    ctx.beginPath()
    ctx.arc(rng.range(0, SIZE), rng.range(0, SIZE), rng.range(14, 70), 0, 7)
    ctx.fill()
  }
  ctx.fillStyle = 'rgb(255 255 255 / .92)'
  for (let i = 0; i < 12; i++) {
    const x = rng.range(30, SIZE - 30)
    const y = rng.range(30, SIZE - 120)
    const r = rng.range(10, 30)
    ctx.beginPath()
    for (let k = 0; k < 8; k++) {
      const d = k % 2 ? r * 0.16 : r
      ctx.lineTo(x + Math.cos((k * Math.PI) / 4) * d, y + Math.sin((k * Math.PI) / 4) * d)
    }
    ctx.fill()
  }
}

const PAINT: Record<Exclude<Scene, 'photo'>, (ctx: CanvasRenderingContext2D, rng: Rng) => void> = {
  lotus(ctx, rng) {
    sky(ctx, '#d6f5ff', '#a8e6cf', '#3fa67a', '#1d6b4f')
    rays(ctx, SIZE * 0.2, -60, 'rgb(255 255 255 / .16)')
    for (let i = 0; i < 15; i++) {
      const y = 620 + (i / 15) * 440
      const r = 70 + i * 9
      const x = rng.range(0, SIZE)
      ctx.fillStyle = `hsl(${rng.range(128, 150)} 52% ${rng.range(26, 40)}%)`
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.ellipse(x, y, r * 1.5, r * 0.5, 0, 0.25, 6.05)
      ctx.fill()
    }
    lotus(ctx, 250, 770, 190, rng)
    lotus(ctx, 830, 830, 230, rng)
    lotus(ctx, 540, 900, 150, rng)
  },
  sunrise(ctx, rng) {
    sky(ctx, '#ff7a3d', '#ffb347', '#ffe08a', '#ffd0a0')
    rays(ctx, SIZE / 2, 640, 'rgb(255 255 200 / .32)')
    const g = ctx.createRadialGradient(SIZE / 2, 640, 20, SIZE / 2, 640, 230)
    g.addColorStop(0, '#fffef0')
    g.addColorStop(0.55, '#fff07a')
    g.addColorStop(1, 'rgb(255 200 60 / 0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 380, SIZE, 520)
    ctx.fillStyle = 'rgb(255 255 255 / .6)'
    for (let i = 0; i < 4; i++) cloud(ctx, rng.range(60, SIZE - 60), rng.range(330, 520), rng.range(40, 70))
    const sea = ctx.createLinearGradient(0, 690, 0, SIZE)
    sea.addColorStop(0, '#ff9f5a')
    sea.addColorStop(0.3, '#d9607a')
    sea.addColorStop(1, '#3a4fa0')
    ctx.fillStyle = sea
    ctx.fillRect(0, 690, SIZE, 400)
    for (let i = 0; i < 90; i++) {
      const y = 700 + (i / 90) ** 1.4 * 370
      const w = rng.range(20, 90) * (1 + (y - 690) / 300)
      ctx.fillStyle = `rgb(255 245 190 / ${rng.range(0.15, 0.55)})`
      ctx.fillRect(SIZE / 2 + (rng.next() - 0.5) * (160 + (y - 690) * 1.5) - w / 2, y, w, 4)
    }
    ctx.strokeStyle = '#5a2a2a'
    ctx.lineWidth = 5
    for (let i = 0; i < 5; i++) {
      const x = rng.range(100, SIZE - 100)
      const y = rng.range(400, 560)
      ctx.beginPath()
      ctx.moveTo(x - 26, y - 8)
      ctx.quadraticCurveTo(x - 10, y - 20, x, y)
      ctx.quadraticCurveTo(x + 10, y - 20, x + 26, y - 8)
      ctx.stroke()
    }
  },
  rose(ctx, rng) {
    sky(ctx, '#fff0f5', '#ffd0e0', '#ff9fc0')
    rays(ctx, SIZE / 2, SIZE / 2, 'rgb(255 255 255 / .3)')
    for (let i = 0; i < 17; i++) rose(ctx, rng.range(0, SIZE), i < 5 ? rng.range(-20, 60) : rng.range(760, SIZE), rng.range(70, 125), rng)
  },
  sunflower(ctx, rng) {
    sky(ctx, '#38a8ff', '#a9ddff', '#fff7c4')
    ctx.fillStyle = 'rgb(255 255 255 / .92)'
    for (let i = 0; i < 4; i++) cloud(ctx, rng.range(0, SIZE), rng.range(140, 480), rng.range(50, 90))
    ridge(ctx, rng, 800, 90, '#4fa83d')
    for (let i = 0; i < 20; i++) {
      const y = 740 + (i / 20) * 330
      sunflower(ctx, (i * 397) % SIZE, y, 62 + i * 3.6, rng)
    }
  },
  cherry(ctx, rng) {
    sky(ctx, '#bfe6ff', '#ffe6f1', '#ffc2da')
    ctx.strokeStyle = '#5b3a29'
    ctx.lineCap = 'round'
    const branch = (x: number, y: number, a: number, length: number, w: number) => {
      const x2 = x + Math.cos(a) * length
      const y2 = y + Math.sin(a) * length
      ctx.lineWidth = w
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x2, y2)
      ctx.stroke()
      if (w > 6) for (const d of [-0.5, 0.35]) branch(x2, y2, a + d * rng.range(0.6, 1.2), length * 0.72, w * 0.66)
      else for (let i = 0; i < 3; i++) cherry(ctx, x2 + rng.range(-50, 50), y2 + rng.range(-50, 50), rng.range(32, 58), rng)
    }
    branch(-20, 1010, -0.42, 260, 34)
    branch(SIZE + 20, 60, 2.7, 240, 30)
    ctx.fillStyle = '#ffb3cf'
    for (let i = 0; i < 40; i++) {
      ctx.save()
      ctx.translate(rng.range(0, SIZE), rng.range(0, SIZE))
      ctx.rotate(rng.range(0, 6))
      petal(ctx, 26, 11)
      ctx.fill()
      ctx.restore()
    }
  },
  mountain(ctx, rng) {
    sky(ctx, '#8fd3ff', '#e6f7ff', '#fff3d6')
    rays(ctx, SIZE * 0.75, 200, 'rgb(255 255 255 / .3)')
    ctx.fillStyle = '#fff'
    for (let i = 0; i < 4; i++) cloud(ctx, rng.range(0, SIZE), rng.range(300, 460), rng.range(40, 80))
    ridge(ctx, rng, 760, 330, '#8db8d8')
    ridge(ctx, rng, 820, 270, '#5b93b5')
    ridge(ctx, rng, 900, 210, '#34795f')
    ctx.fillStyle = 'rgb(255 255 255 / .5)'
    for (let i = 0; i < 5; i++) cloud(ctx, rng.range(0, SIZE), rng.range(760, 860), rng.range(40, 70))
    ridge(ctx, rng, 1040, 160, '#1d5a3a')
    corner(ctx, rng, () => cherry, 60)
  },
  tea(ctx, rng) {
    sky(ctx, '#fff4d6', '#ffe0a8', '#e8b878')
    rays(ctx, -40, -40, 'rgb(255 255 255 / .35)')
    ctx.fillStyle = '#8a5528'
    ctx.fillRect(0, 850, SIZE, 240)
    ctx.fillStyle = 'rgb(60 30 10 / .25)'
    for (let i = 0; i < 9; i++) ctx.fillRect(0, 860 + i * 26, SIZE, 3)
    const cup = (x: number, y: number, r: number) => {
      ctx.fillStyle = 'rgb(0 0 0 / .2)'
      ctx.beginPath()
      ctx.ellipse(x, y + r * 0.86, r * 1.5, r * 0.26, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#f7fbff'
      ctx.beginPath()
      ctx.moveTo(x - r, y - r * 0.4)
      ctx.quadraticCurveTo(x - r * 0.8, y + r * 0.85, x, y + r * 0.85)
      ctx.quadraticCurveTo(x + r * 0.8, y + r * 0.85, x + r, y - r * 0.4)
      ctx.fill()
      ctx.strokeStyle = '#2b6cb0'
      ctx.lineWidth = r * 0.06
      ctx.beginPath()
      ctx.arc(x + r * 1.05, y + r * 0.1, r * 0.3, -1.3, 1.6)
      ctx.stroke()
      ctx.beginPath()
      for (let i = 0; i < 5; i++) ctx.arc(x + (i - 2) * r * 0.27, y + r * 0.2, r * 0.12, 0, 6.28)
      ctx.stroke()
      ctx.fillStyle = '#c98a2b'
      ctx.beginPath()
      ctx.ellipse(x, y - r * 0.4, r, r * 0.25, 0, 0, 7)
      ctx.fill()
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.strokeStyle = 'rgb(255 255 255 / .75)'
      ctx.lineWidth = r * 0.1
      ctx.lineCap = 'round'
      for (const d of [-0.4, 0, 0.4]) {
        ctx.beginPath()
        ctx.moveTo(x + d * r, y - r * 0.8)
        ctx.bezierCurveTo(x + (d - 0.4) * r, y - r * 1.3, x + (d + 0.4) * r, y - r * 1.6, x + d * r, y - r * 2.1)
        ctx.stroke()
      }
    }
    cup(330, 830, 170)
    cup(760, 860, 130)
    for (let i = 0; i < 4; i++) sunflower(ctx, 960 + (i % 2) * 90, 930 + i * 34, 80, rng)
  },
  night(ctx, rng) {
    sky(ctx, '#0b1a4a', '#28408f', '#7a5ba8')
    ctx.fillStyle = '#fff'
    for (let i = 0; i < 130; i++) {
      ctx.globalAlpha = rng.range(0.3, 1)
      ctx.fillRect(rng.range(0, SIZE), rng.range(0, 800), 4, 4)
    }
    ctx.globalAlpha = 1
    const g = ctx.createRadialGradient(800, 500, 60, 800, 500, 260)
    g.addColorStop(0, 'rgb(255 245 190 / .9)')
    g.addColorStop(1, 'rgb(255 245 190 / 0)')
    ctx.fillStyle = g
    ctx.fillRect(500, 220, 580, 560)
    ctx.fillStyle = '#fff3b8'
    ctx.beginPath()
    ctx.arc(800, 500, 120, 0, 7)
    ctx.fill()
    ctx.fillStyle = 'rgb(255 255 255 / .35)'
    for (let i = 0; i < 4; i++) cloud(ctx, rng.range(0, SIZE), rng.range(560, 760), rng.range(50, 80))
    ridge(ctx, rng, 930, 130, '#1b2a5e')
    for (let i = 0; i < 9; i++) {
      const x = i * 130 - 20
      const h = rng.range(90, 170)
      ctx.fillStyle = '#101a3f'
      ctx.fillRect(x, SIZE - h - 40, 104, h + 40)
      ctx.beginPath()
      ctx.moveTo(x - 14, SIZE - h - 38)
      ctx.lineTo(x + 52, SIZE - h - 90)
      ctx.lineTo(x + 118, SIZE - h - 38)
      ctx.fill()
      if (rng.chance(0.7)) {
        ctx.fillStyle = '#ffd667'
        ctx.fillRect(x + 34, SIZE - h - 8, 34, 34)
      }
    }
  },
}
