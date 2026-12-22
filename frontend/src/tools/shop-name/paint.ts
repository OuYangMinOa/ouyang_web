import { newCanvas } from '../kit/canvas'
import { drawColumn, fitText, roundRect } from '../kit/draw'
import { hashText } from '../kit/random'
import type { Look, Sign } from './names'

export const SIZE = { w: 1200, h: 800 }
const TC = "'Noto Sans TC', sans-serif"
const SERIF = "'Noto Serif TC', serif"

/** 招牌是成品圖，顏色跟網站主題無關 */
export function paintSign(sign: Sign, look: Look): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(SIZE.w, SIZE.h)
  const hue = hashText(sign.name) % 360
  ;({ neon, box, canvas: banner, wood })[look](ctx, sign, hue)
  return canvas
}

function lines(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, maxHeight: number, max: number, font: (s: number) => string, draw: (line: string, x: number, y: number, size: number) => void) {
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const fit = fitText(ctx, text, { maxWidth, maxHeight, max, lineHeight: 1.15, font })
  fit.lines.forEach((l, i) => draw(l, x, y + (i - (fit.lines.length - 1) / 2) * fit.size * 1.15, fit.size))
}

function neon(ctx: CanvasRenderingContext2D, s: Sign, hue: number) {
  const { w, h } = SIZE
  // 磚牆
  ctx.fillStyle = '#17131c'
  ctx.fillRect(0, 0, w, h)
  for (let row = 0; row * 40 < h; row++)
    for (let x = row % 2 ? -50 : 0; x < w; x += 100) {
      ctx.fillStyle = `hsl(${340 + ((row * 7 + x) % 20)} 16% ${12 + ((row * 13 + x / 100) % 4)}%)`
      ctx.fillRect(x + 2, row * 40 + 2, 96, 36)
    }
  const glow = ctx.createRadialGradient(w / 2, h * 0.42, 40, w / 2, h * 0.42, 640)
  glow.addColorStop(0, `hsl(${hue} 90% 60% / 0.36)`)
  glow.addColorStop(1, 'transparent')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, h)
  ctx.lineJoin = 'round'
  /** 燈管的粗細要跟著字的大小，小字用粗的會糊成一團 */
  const tube = (color: string, paint: () => void, k = 1) => {
    ctx.shadowColor = color
    ctx.strokeStyle = color
    for (const [blur, width] of [[60, 14], [24, 10], [8, 6]]) {
      ctx.shadowBlur = blur * k
      ctx.lineWidth = width * k
      paint()
    }
    ctx.shadowBlur = 0
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = Math.max(1, 2.5 * k)
    paint()
  }
  const main = `hsl(${hue} 100% 62%)`
  const second = `hsl(${(hue + 150) % 360} 100% 62%)`
  tube(second, () => {
    roundRect(ctx, 110, 110, w - 220, 470, 46)
    ctx.stroke()
  })
  lines(ctx, s.name, w / 2, 320, w - 340, 260, 220, (n) => `700 ${n}px ${TC}`, (l, x, y) => tube(main, () => ctx.strokeText(l, x, y)))
  ctx.font = `500 54px ${TC}`
  tube(second, () => ctx.strokeText(s.tail, w / 2, 520), 0.3)
  ctx.fillStyle = '#e9e2f2'
  ctx.font = `500 34px ${TC}`
  ctx.fillText(s.items.join('　'), w / 2, 660)
  ctx.globalAlpha = 0.65
  ctx.font = `400 28px ${TC}`
  ctx.fillText(`${s.rule}　${s.phone}`, w / 2, 716)
  ctx.globalAlpha = 1
}

function box(ctx: CanvasRenderingContext2D, s: Sign, hue: number) {
  const { w, h } = SIZE
  // 傍晚的天空和騎樓
  const sky = ctx.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, '#2b3358')
  sky.addColorStop(1, '#e09a6b')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#22242e'
  ctx.fillRect(0, 560, w, 240)
  ctx.fillRect(60, 60, 40, 500)
  // 直的招牌
  const colour = `hsl(${hue} 78% 44%)`
  ctx.shadowColor = 'rgba(255,240,200,0.8)'
  ctx.shadowBlur = 50
  ctx.fillStyle = '#fffdf4'
  roundRect(ctx, 100, 60, 210, 640, 16)
  ctx.fill()
  roundRect(ctx, 370, 150, 760, 390, 18)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.fillStyle = colour
  roundRect(ctx, 112, 72, 186, 130, 10)
  ctx.fill()
  roundRect(ctx, 382, 430, 736, 98, 10)
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '96px sans-serif'
  ctx.fillText(s.shop.icon, 205, 140)
  ctx.fillStyle = colour
  const label = [...s.name].slice(0, 8).join('')
  const size = Math.min(118, 440 / (label.length * 1.1))
  ctx.font = `900 ${size}px ${TC}`
  drawColumn(ctx, label, 205, 222 + (460 - label.length * size * 1.1) / 2, size, 0.1)
  lines(ctx, s.name, 750, 290, 700, 230, 190, (n) => `900 ${n}px ${TC}`, (l, x, y) => ctx.fillText(l, x, y))
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 50px ${TC}`
  ctx.fillText(`${s.tail}　${s.phone}`, 750, 480)
  ctx.fillStyle = '#ffe9b8'
  ctx.font = `500 34px ${TC}`
  ctx.fillText(s.items.join('・'), 750, 620)
  ctx.globalAlpha = 0.8
  ctx.font = `400 28px ${TC}`
  ctx.fillText(`${s.since}　${s.rule}`, 750, 680, 760)
  ctx.globalAlpha = 1
}

function banner(ctx: CanvasRenderingContext2D, s: Sign, hue: number) {
  const { w, h } = SIZE
  ctx.fillStyle = '#c9cdd2'
  ctx.fillRect(0, 0, w, h)
  // 鐵捲門
  for (let y = 0; y < h; y += 34) {
    ctx.fillStyle = y % 68 ? '#bcc1c7' : '#d3d7db'
    ctx.fillRect(0, y, w, 30)
  }
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate(-0.014)
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 26
  ctx.shadowOffsetY = 12
  ctx.fillStyle = '#ffe600'
  ctx.fillRect(-540, -290, 1080, 580)
  ctx.shadowColor = 'transparent'
  ctx.fillStyle = `hsl(${hue < 180 ? 0 : 215} 86% 42%)`
  ctx.fillRect(-540, 130, 1080, 90)
  ctx.fillStyle = '#d3141c'
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 16
  ctx.lineJoin = 'round'
  lines(ctx, s.name, 0, -70, 980, 260, 230, (n) => `900 ${n}px ${TC}`, (l, x, y) => {
    ctx.strokeText(l, x, y)
    ctx.fillText(l, x, y)
  })
  ctx.fillStyle = '#111111'
  ctx.font = `700 40px ${TC}`
  ctx.fillText(`★ ${s.since} ★`, 0, -238, 1000)
  ctx.fillText(`${s.tail}　${s.rule}　${s.phone}`, 0, 256, 1020)
  ctx.fillStyle = '#ffffff'
  ctx.font = `900 48px ${TC}`
  ctx.fillText(s.items.join('　'), 0, 177, 1020)
  // 四個角的銅扣和繩子
  for (const [x, y] of [[-520, -270], [520, -270], [-520, 270], [520, 270]]) {
    ctx.strokeStyle = '#f5f5f5'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x * 1.2, y * 1.4)
    ctx.stroke()
    ctx.fillStyle = '#9a7b35'
    ctx.beginPath()
    ctx.arc(x, y, 11, 0, 7)
    ctx.fill()
  }
  ctx.restore()
}

function wood(ctx: CanvasRenderingContext2D, s: Sign, hue: number) {
  const { w, h } = SIZE
  ctx.fillStyle = '#e9dfcb'
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.shadowColor = 'rgba(60,30,10,0.5)'
  ctx.shadowBlur = 30
  ctx.shadowOffsetY = 14
  ctx.fillStyle = '#5b341b'
  roundRect(ctx, 90, 130, w - 180, 440, 14)
  ctx.fill()
  ctx.restore()
  ctx.save()
  roundRect(ctx, 90, 130, w - 180, 440, 14)
  ctx.clip()
  // 木紋
  for (let i = 0; i < 46; i++) {
    ctx.strokeStyle = `hsl(${22 + (i % 5)} 55% ${14 + ((i * 7 + hue) % 12)}% / 0.55)`
    ctx.lineWidth = 1 + (i % 4)
    ctx.beginPath()
    for (let x = 80; x <= w; x += 30) ctx.lineTo(x, 130 + i * 10 + Math.sin(x / 130 + i * 0.5) * 7 + Math.sin(x / 47 + i) * 2)
    ctx.stroke()
  }
  ctx.restore()
  ctx.strokeStyle = '#c99a3f'
  ctx.lineWidth = 6
  roundRect(ctx, 112, 152, w - 224, 396, 8)
  ctx.stroke()
  ctx.fillStyle = '#f1c65f'
  ctx.shadowColor = 'rgba(0,0,0,0.7)'
  ctx.shadowBlur = 6
  ctx.shadowOffsetY = 5
  lines(ctx, s.name, w / 2, 350, w - 330, 300, 230, (n) => `900 ${n}px ${SERIF}`, (l, x, y) => ctx.fillText(l, x, y))
  ctx.shadowColor = 'transparent'
  ctx.font = `700 34px ${SERIF}`
  drawColumn(ctx, s.tail, 160, 200, 34)
  ctx.fillStyle = '#4b2c17'
  ctx.font = `700 40px ${SERIF}`
  ctx.fillText(s.items.join('　'), w / 2, 650)
  ctx.font = `500 28px ${SERIF}`
  ctx.fillText(`${s.since}　${s.rule}`, w / 2, 712)
}
