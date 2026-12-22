import { newCanvas } from './canvas'
import { createRng } from './random'

// 圖片工具的範例圖：現場用畫布畫出來，一打開就有東西看，不用先上傳。顏色是畫裡的顏色，跟網站主題無關

export const SAMPLES = [
  { id: 'sunset', name: '夕陽' },
  { id: 'cat', name: '橘貓' },
  { id: 'garden', name: '花園' },
  { id: 'city', name: '夜景' },
  { id: 'boba', name: '珍奶' },
] as const
export type SampleId = (typeof SAMPLES)[number]['id']
export const sampleName = (id: string) => SAMPLES.find((s) => s.id === id)?.name ?? ''

const W = 960
const H = 720
type Ctx = CanvasRenderingContext2D

function gradient(ctx: Ctx, y0: number, y1: number, ...stops: string[]) {
  const g = ctx.createLinearGradient(0, y0, 0, y1)
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c))
  return g
}
function oval(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string | CanvasGradient, turn = 0) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2)
  ctx.fill()
}
function shape(ctx: Ctx, color: string | CanvasGradient, points: number[][]) {
  ctx.fillStyle = color
  ctx.beginPath()
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.closePath()
  ctx.fill()
}

const PAINT: Record<SampleId, (ctx: Ctx) => void> = {
  sunset(ctx) {
    const rng = createRng(7)
    ctx.fillStyle = gradient(ctx, 0, 470, '#2b2a6b', '#8b3f86', '#f0665a', '#ffc36b')
    ctx.fillRect(0, 0, W, 470)
    const glow = ctx.createRadialGradient(600, 400, 20, 600, 400, 330)
    glow.addColorStop(0, 'rgba(255,240,190,0.95)')
    glow.addColorStop(1, 'rgba(255,200,120,0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, W, 470)
    oval(ctx, 600, 400, 66, 66, '#fff3c9')
    for (let i = 0; i < 9; i++) oval(ctx, rng.range(0, W), rng.range(60, 300), rng.range(90, 220), rng.range(6, 15), 'rgba(255,190,170,0.35)')
    const ridge = (base: number, height: number, color: string, seed: number) => {
      const r = createRng(seed)
      const points: number[][] = [[0, 480]]
      for (let x = 0; x <= W; x += 40) points.push([x, base - Math.abs(Math.sin(x / 130 + seed)) * height - r.range(0, 22)])
      shape(ctx, color, [...points, [W, 480]])
    }
    ridge(440, 130, '#7a3f78', 2)
    ridge(462, 80, '#4c2a63', 5)
    ctx.fillStyle = gradient(ctx, 470, H, '#d9685f', '#5a3478', '#231f52')
    ctx.fillRect(0, 470, W, H - 470)
    for (let i = 0; i < 70; i++) {
      const y = 480 + i * 3.4
      const w = rng.range(20, 60 + i * 2.2)
      ctx.fillStyle = `rgba(255,226,160,${rng.range(0.15, 0.6)})`
      ctx.fillRect(600 - w / 2 + rng.range(-24, 24), y, w, 3)
    }
    ctx.strokeStyle = '#2a1d45'
    ctx.lineWidth = 4
    for (const [x, y, s] of [[220, 150, 1], [280, 190, 0.7], [170, 210, 0.6], [330, 130, 0.5]]) {
      ctx.beginPath()
      ctx.arc(x - 16 * s, y, 16 * s, Math.PI * 1.1, 0)
      ctx.arc(x + 16 * s, y, 16 * s, Math.PI, Math.PI * 1.9)
      ctx.stroke()
    }
    shape(ctx, '#1b1638', [[150, 640], [390, 640], [350, 676], [186, 676]])
    shape(ctx, '#f6e7d2', [[262, 624], [262, 510], [340, 624]])
    shape(ctx, '#e8b58d', [[252, 624], [252, 530], [196, 624]])
  },

  cat(ctx) {
    ctx.fillStyle = gradient(ctx, 0, H, '#9ed9d0', '#d8f0e2')
    ctx.fillRect(0, 0, W, H)
    oval(ctx, 480, 760, 330, 280, '#e98f3a')
    oval(ctx, 480, 770, 170, 230, '#fff1dc')
    shape(ctx, '#e98f3a', [[250, 290], [262, 60], [430, 190]])
    shape(ctx, '#e98f3a', [[710, 290], [698, 60], [530, 190]])
    shape(ctx, '#f7b6a8', [[286, 236], [292, 118], [384, 190]])
    shape(ctx, '#f7b6a8', [[674, 236], [668, 118], [576, 190]])
    oval(ctx, 480, 350, 262, 222, '#f2a04a')
    for (const [x, w] of [[480, 26], [420, 18], [540, 18]]) shape(ctx, '#c9691f', [[x - w, 136], [x + w, 136], [x + w * 0.4, 230], [x - w * 0.4, 230]])
    for (const s of [-1, 1]) for (const y of [330, 372]) shape(ctx, '#c9691f', [[480 + s * 258, y], [480 + s * 178, y + 10], [480 + s * 252, y + 26]])
    oval(ctx, 430, 430, 78, 62, '#fff6e8')
    oval(ctx, 530, 430, 78, 62, '#fff6e8')
    for (const x of [384, 576]) {
      oval(ctx, x, 330, 46, 52, '#3f7f3a')
      oval(ctx, x, 330, 40, 46, '#a9d65b')
      oval(ctx, x, 332, 19, 40, '#1b1a17')
      oval(ctx, x + 11, 312, 10, 12, '#ffffff')
    }
    shape(ctx, '#d9596b', [[456, 396], [504, 396], [480, 420]])
    ctx.strokeStyle = '#5a341a'
    ctx.lineWidth = 7
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(480, 420)
    ctx.quadraticCurveTo(474, 466, 430, 458)
    ctx.moveTo(480, 420)
    ctx.quadraticCurveTo(486, 466, 530, 458)
    ctx.stroke()
    ctx.lineWidth = 5
    ctx.strokeStyle = '#fffaf0'
    for (const s of [-1, 1])
      for (const [dy, up] of [[0, -34], [18, 0], [36, 34]]) {
        ctx.beginPath()
        ctx.moveTo(480 + s * 110, 416 + dy)
        ctx.lineTo(480 + s * 300, 410 + dy + up)
        ctx.stroke()
      }
    oval(ctx, 480, 588, 34, 34, '#ffd84d')
    oval(ctx, 480, 594, 8, 10, '#8a5a10')
  },

  garden(ctx) {
    const rng = createRng(21)
    ctx.fillStyle = gradient(ctx, 0, 300, '#4aa3e8', '#cfeaff')
    ctx.fillRect(0, 0, W, 300)
    for (const [x, y, s] of [[170, 100, 1], [640, 70, 0.8], [820, 150, 0.6]]) for (const [dx, dy, r] of [[-50, 10, 34], [0, 0, 48], [52, 12, 36]]) oval(ctx, x + dx * s, y + dy * s, r * s * 1.3, r * s * 0.8, '#ffffff')
    oval(ctx, 220, 430, 470, 190, '#5aa845')
    oval(ctx, 760, 450, 480, 200, '#4b9a3c')
    ctx.fillStyle = gradient(ctx, 330, H, '#66b94a', '#2f7d2c')
    ctx.fillRect(0, 360, W, H - 360)
    ctx.fillStyle = '#7b4a26'
    ctx.fillRect(748, 220, 44, 220)
    for (const [x, y, r] of [[770, 170, 110], [690, 220, 80], [850, 220, 84]]) oval(ctx, x, y, r, r * 0.86, '#3c8a34')
    for (let i = 0; i < 16; i++) oval(ctx, rng.range(640, 900), rng.range(110, 270), 14, 14, '#e02d2d')
    const colors = ['#e4252c', '#ffd21f', '#f26fb1', '#ffffff', '#3f6fe0', '#ff8a1f']
    for (let i = 0; i < 46; i++) {
      const y = 400 + Math.pow(rng.next(), 0.8) * 300
      const s = 0.5 + ((y - 400) / 300) * 1
      const x = rng.range(20, W - 20)
      ctx.fillStyle = '#2d6b26'
      ctx.fillRect(x - 2 * s, y, 4 * s, 44 * s)
      const color = rng.pick(colors)
      for (let p = 0; p < 6; p++) oval(ctx, x + Math.cos((p * Math.PI) / 3) * 13 * s, y + Math.sin((p * Math.PI) / 3) * 13 * s, 9 * s, 9 * s, color)
      oval(ctx, x, y, 8 * s, 8 * s, color === '#ffd21f' ? '#a85a12' : '#ffcf2b')
    }
    oval(ctx, 330, 610, 62, 62, '#d62828')
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(330, 610, 62, -0.5, 0.5)
    ctx.arc(330, 610, 62, Math.PI - 0.5, Math.PI + 0.5)
    ctx.fill()
    oval(ctx, 330, 610, 14, 62, '#2257c9')
  },

  city(ctx) {
    const rng = createRng(101)
    ctx.fillStyle = gradient(ctx, 0, H, '#0b1030', '#26265e', '#7c3f74')
    ctx.fillRect(0, 0, W, H)
    for (let i = 0; i < 120; i++) oval(ctx, rng.range(0, W), rng.range(0, 380), rng.range(0.7, 2.2), rng.range(0.7, 2.2), 'rgba(255,255,255,0.85)')
    oval(ctx, 780, 120, 52, 52, '#fff3cf')
    oval(ctx, 762, 108, 46, 46, '#14173d')
    const block = (x: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color
      ctx.fillRect(x, 620 - h, w, h)
      for (let y = 620 - h + 16; y < 604; y += 24)
        for (let c = x + 10; c < x + w - 12; c += 20)
          if (rng.chance(0.62)) {
            ctx.fillStyle = rng.pick(['#ffd873', '#ffedb8', '#8fd6ff', '#ff9d6b'])
            ctx.fillRect(c, y, 9, 12)
          }
    }
    for (let x = -10; x < W; x += 74) block(x, 70, rng.range(110, 260), '#1a1c45')
    // 一節一節往上長的高樓
    for (let i = 0; i < 8; i++) shape(ctx, i % 2 ? '#2f7f86' : '#2a727c', [[424 + i * 2, 300 + (7 - i) * 34 + 34 - 100], [536 - i * 2, 300 + (7 - i) * 34 + 34 - 100], [548 - i * 2, 300 + (7 - i) * 34 - 100], [412 + i * 2, 300 + (7 - i) * 34 - 100]])
    shape(ctx, '#256570', [[418, 620], [542, 620], [530, 470], [430, 470]])
    shape(ctx, '#3aa0a6', [[452, 200], [508, 200], [500, 150], [460, 150]])
    ctx.fillStyle = '#bfe9ea'
    ctx.fillRect(477, 70, 6, 80)
    oval(ctx, 480, 70, 8, 8, '#ff4a4a')
    for (let i = 0; i < 8; i++)
      for (let c = 0; c < 6; c++) {
        ctx.fillStyle = '#ffe9a6'
        ctx.fillRect(436 + c * 16, 214 + i * 34, 7, 10)
      }
    for (let x = 30; x < W; x += 96) block(x, 84, rng.range(50, 130), '#0e1030')
    ctx.fillStyle = '#14142f'
    ctx.fillRect(0, 620, W, 100)
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = i % 2 ? '#ff5a4a' : '#ffe9a6'
      ctx.fillRect(rng.range(0, W), i % 2 ? 640 : 676, rng.range(26, 90), 5)
    }
  },

  boba(ctx) {
    ctx.fillStyle = gradient(ctx, 0, H, '#9fdcd6', '#cdeee2')
    ctx.fillRect(0, 0, W, H)
    ctx.save()
    ctx.translate(560, 60)
    ctx.rotate(0.16)
    ctx.fillStyle = '#e4457a'
    ctx.fillRect(-20, -90, 40, 480)
    ctx.fillStyle = '#ff8fb0'
    for (let y = -80; y < 380; y += 60) ctx.fillRect(-20, y, 40, 26)
    ctx.restore()
    shape(ctx, '#ffffff', [[286, 176], [674, 176], [660, 214], [300, 214]])
    shape(ctx, gradient(ctx, 214, 660, '#e9bd8a', '#c98d57'), [[306, 214], [654, 214], [606, 664], [354, 664]])
    shape(ctx, 'rgba(255,255,255,0.35)', [[326, 230], [366, 230], [392, 640], [372, 640]])
    const rng = createRng(4)
    for (let i = 0; i < 46; i++) {
      const y = 645 - Math.floor(i / 8) * 34 - rng.range(0, 10)
      oval(ctx, 380 + (i % 8) * 28 + rng.range(-7, 7), y, 18, 17, '#3b1f14')
      oval(ctx, 374 + (i % 8) * 28, y - 6, 5, 4, 'rgba(255,255,255,0.45)')
    }
    oval(ctx, 420, 400, 13, 17, '#4a2a1a')
    oval(ctx, 540, 400, 13, 17, '#4a2a1a')
    oval(ctx, 392, 432, 22, 12, '#f08a7a')
    oval(ctx, 568, 432, 22, 12, '#f08a7a')
    ctx.strokeStyle = '#4a2a1a'
    ctx.lineWidth = 8
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.arc(480, 414, 26, 0.25, Math.PI - 0.25)
    ctx.stroke()
  },
}

const cache = new Map<SampleId, HTMLCanvasElement>()

export function drawSample(id: SampleId): HTMLCanvasElement {
  const known = cache.get(id)
  if (known) return known
  const { canvas, ctx } = newCanvas(W, H, true)
  PAINT[id](ctx)
  cache.set(id, canvas)
  return canvas
}
