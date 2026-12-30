/** 建立頁的預覽：把切線壓在圖上，挑一片拿出來放在旁邊，看得出一片有多大。 */

import type { Cut } from './cut'

export type PreviewInk = { dark: string; light: string; tray: string; shade: string }

/** 整張圖左上角在 (x, y)，每片 w × h 像素 */
type Place = { x: number; y: number; w: number; h: number }

/** 拿出來的是哪一片：右下方、不在邊上的 */
function chosen(cut: Cut): number {
  const c = Math.min(cut.cols - 1, Math.max(0, Math.round(cut.cols * 0.68 - 0.5)))
  const r = Math.min(cut.rows - 1, Math.max(0, Math.round(cut.rows * 0.6 - 0.5)))
  return r * cut.cols + c
}

export function drawPreview(ctx: CanvasRenderingContext2D, picture: CanvasImageSource, cut: Cut, at: Place, ink: PreviewInk) {
  const { x, y, w, h } = at
  const [width, height] = [cut.cols * w, cut.rows * h]
  ctx.save()
  ctx.translate(x, y)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, 0, 0, width, height)

  // 縫：一條深、一條淺錯開一點，看起來是凹下去的
  const size = Math.sqrt(w * h)
  const fine = Math.min(1, size / 26)
  ctx.lineWidth = Math.max(0.6, Math.min(1.5, size / 40))
  const off = ctx.lineWidth * 0.55
  for (const [color, alpha, shift] of [
    [ink.light, 0.5 * fine, off],
    [ink.dark, 0.62 * fine + 0.12, -off * 0.4],
  ] as const) {
    ctx.save()
    ctx.translate(shift, shift)
    ctx.globalAlpha = alpha
    ctx.strokeStyle = color
    ctx.beginPath()
    cut.trace(ctx, w, h)
    ctx.stroke()
    ctx.restore()
  }

  const piece = chosen(cut)
  const { points } = cut.outline(piece, 30)
  const shape = new Path2D()
  for (let i = 0; i < points.length; i += 2) shape.lineTo(points[i] * w, points[i + 1] * h)
  shape.closePath()

  // 拿走之後的洞
  ctx.save()
  ctx.fillStyle = ink.tray
  ctx.fill(shape)
  ctx.clip(shape)
  ctx.lineWidth = size * 0.14
  ctx.strokeStyle = ink.shade
  ctx.globalAlpha = 0.45
  ctx.translate(size * 0.02, size * 0.035)
  ctx.stroke(shape)
  ctx.restore()

  // 拿起來的那一片，往右下挪一點、浮起來
  ctx.save()
  ctx.translate(w * 0.42, h * 0.46)
  ctx.save()
  ctx.shadowColor = ink.shade
  ctx.shadowBlur = size * 0.24
  ctx.shadowOffsetX = size * 0.04
  ctx.shadowOffsetY = size * 0.1
  ctx.fillStyle = ink.dark
  ctx.fill(shape)
  ctx.restore()
  ctx.save()
  ctx.clip(shape)
  ctx.drawImage(picture, 0, 0, width, height)
  // 上緣受光、下緣背光
  ctx.lineWidth = Math.max(1.2, size * 0.055)
  for (const [color, alpha, shift] of [
    [ink.light, 0.75, 1],
    [ink.dark, 0.5, -1],
  ] as const) {
    ctx.save()
    ctx.translate(size * 0.012 * shift, size * 0.018 * shift)
    ctx.globalAlpha = alpha
    ctx.strokeStyle = color
    ctx.globalCompositeOperation = shift > 0 ? 'soft-light' : 'multiply'
    ctx.stroke(shape)
    ctx.restore()
  }
  ctx.restore()
  ctx.restore()
  ctx.restore()
}
