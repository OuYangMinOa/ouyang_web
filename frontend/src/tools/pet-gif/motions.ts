import { paintTinted } from '../kit/canvas'

// 每一種動作：t 從 0 走到 1 是一輪。畫布是 100 × 100 的座標，圖原本佔中間約 76

export type Motion = {
  value: string
  label: string
  ms: number
  /** 固定的格數；沒寫就依時間算 */
  frames?: number
  draw: (ctx: CanvasRenderingContext2D, t: number, picture: (x: number, y: number, w: number, h: number) => void) => void
}

const TAU = Math.PI * 2

/** 以圖的中心做變形 */
function around(ctx: CanvasRenderingContext2D, x: number, y: number, turn: number, sx: number, sy: number, body: () => void) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.scale(sx, sy)
  body()
  ctx.restore()
}

/** 白手套：手掌、四根手指、大拇指和袖口。原點在手指尖附近，壓在頭頂上 */
function hand(ctx: CanvasRenderingContext2D, x: number, y: number, turn: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const limb = (points: [number, number][], width: number) => {
    for (const [extra, color] of [[2.6, '#2b2521'], [0, '#fffaf2']] as const) {
      ctx.strokeStyle = color
      ctx.lineWidth = width + extra
      ctx.beginPath()
      ctx.moveTo(...points[0])
      if (points.length === 3) ctx.quadraticCurveTo(...points[1], ...points[2])
      else ctx.lineTo(...points[1])
      ctx.stroke()
    }
  }
  // 袖口
  ctx.save()
  ctx.translate(38, -21)
  ctx.rotate(-0.55)
  ctx.fillStyle = '#e8590c'
  ctx.strokeStyle = '#2b2521'
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.roundRect(-3, -11, 26, 22, 3)
  ctx.fill()
  ctx.stroke()
  ctx.restore()
  limb([[20, -14], [6, -20], [-2, -13]], 7)
  // 手背
  ctx.fillStyle = '#fffaf2'
  ctx.strokeStyle = '#2b2521'
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.ellipse(24, -9, 16, 12, -0.35, 0, TAU)
  ctx.fill()
  ctx.stroke()
  limb([[18, -11], [2, -15], [-13, -4]], 7.6)
  limb([[18, -6], [2, -9], [-14, 3]], 8)
  limb([[20, -1], [5, -3], [-10, 9]], 7.6)
  limb([[24, 3], [12, 3], [0, 13]], 6.6)
  // 把手背蓋回指根，看起來是連在一起的
  ctx.beginPath()
  ctx.ellipse(25, -8.6, 13, 10, -0.35, 0, TAU)
  ctx.fill()
  ctx.restore()
}

export const MOTIONS: readonly Motion[] = [
  {
    value: 'pet', label: '🫳 摸摸頭', ms: 500, frames: 10,
    draw: (ctx, t, picture) => {
      const p = 0.5 - 0.5 * Math.cos(TAU * t)
      const w = 74 + p * 12
      const h = 74 - p * 20
      picture(50 - w / 2, 97 - h, w, h)
      hand(ctx, 34 - p * 3, 26 + p * 19, -0.05 - p * 0.1)
    },
  },
  {
    value: 'bounce', label: '🏀 彈跳', ms: 700,
    draw: (ctx, t, picture) => {
      const up = Math.abs(Math.sin(Math.PI * t))
      const flat = Math.max(0, 0.16 - up) * 1.6
      const w = 66 * (1 + flat)
      const h = 66 * (1 - flat)
      ctx.fillStyle = 'rgb(0 0 0 / .25)'
      ctx.beginPath()
      ctx.ellipse(50, 95, 26 - up * 12, 3.4, 0, 0, TAU)
      ctx.fill()
      picture(50 - w / 2, 94 - h - up * 26, w, h)
    },
  },
  { value: 'spin', label: '🌀 轉圈圈', ms: 900, draw: (ctx, t, picture) => around(ctx, 50, 50, TAU * t, 1, 1, () => picture(-35, -35, 70, 70)) },
  {
    value: 'shake', label: '🥶 發抖', ms: 300, frames: 6,
    draw: (_, t, picture) => {
      const f = Math.floor(t * 6 + 0.01)
      picture(12 + [2, -2, 1, -1.5, 2.4, -2.2][f], 12 + [-1, 2, -2, 1, -1.6, 1.4][f], 76, 76)
    },
  },
  {
    value: 'party', label: '🥳 派對', ms: 900,
    draw: (ctx, t, picture) =>
      paintTinted(ctx, { hue: Math.round(t * 360), saturate: 1.6 }, () => picture(50 + Math.cos(TAU * t) * 9 - 36, 52 + Math.sin(TAU * t) * 9 - 36, 72, 72)),
  },
  { value: 'nod', label: '🙂 搖頭晃腦', ms: 1100, draw: (ctx, t, picture) => around(ctx, 50, 96, Math.sin(TAU * t) * 0.3, 1, 1, () => picture(-36, -74, 72, 72)) },
  {
    value: 'zoom', label: '😱 衝到臉前', ms: 1500,
    draw: (ctx, t, picture) => {
      const p = t < 0.6 ? (t / 0.6) ** 4 : 1 - (t - 0.6) / 0.4
      const s = 40 + p * 190
      picture(50 - s / 2, 50 - s * 0.47, s, s)
      if (t > 0.6 && t < 0.75) {
        ctx.fillStyle = 'rgb(255 255 255 / .35)'
        ctx.fillRect(0, 0, 100, 100)
      }
    },
  },
  {
    value: 'roll', label: '🛞 滾走', ms: 1800,
    draw: (ctx, t, picture) => around(ctx, -36 + t * 172, 62, t * TAU * 2, 1, 1, () => picture(-32, -32, 64, 64)),
  },
  {
    value: 'jelly', label: '🍮 果凍', ms: 800,
    draw: (_, t, picture) => {
      const k = Math.sin(TAU * t) * 0.16
      const w = 72 * (1 + k)
      const h = 72 * (1 - k)
      picture(50 - w / 2, 92 - h, w, h)
    },
  },
  {
    value: 'ghost', label: '👻 飄走', ms: 2200,
    draw: (ctx, t, picture) => {
      ctx.globalAlpha = Math.min(1, t * 6, (1 - t) * 1.6)
      picture(14 + Math.sin(t * TAU * 1.5) * 9, 40 - t * 58, 72, 72)
      ctx.globalAlpha = 1
    },
  },
]
