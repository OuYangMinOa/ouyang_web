import { cssColor, newCanvas } from '../kit/canvas'
import { drawColumn, wrapText } from '../kit/draw'
import { LUCK_NAMES, type Lot } from './lots'

/** 籤詩存成圖片：直式的籤紙 */
export function drawLot(lot: Lot): HTMLCanvasElement {
  const W = 900
  const H = 1400
  const { canvas, ctx } = newCanvas(W, H)
  const paper = cssColor('--sheet')
  const ink = cssColor('--sheet-ink')
  const red = cssColor('--sheet-red')
  const serif = cssColor('--serif')
  const font = (size: number, weight = 400) => `${weight} ${size}px ${serif}`

  ctx.fillStyle = paper
  ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = red
  ctx.lineWidth = 8
  ctx.strokeRect(30, 30, W - 60, H - 60)
  ctx.lineWidth = 2
  ctx.strokeRect(46, 46, W - 92, H - 92)

  ctx.fillStyle = red
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = font(34)
  ctx.fillText('六十甲子籤', W / 2, 110)
  ctx.font = font(76, 700)
  ctx.fillText(`第 ${lot.no} 籤`, W / 2, 190)
  ctx.font = font(34)
  ctx.fillText(lot.ganzhi, W / 2, 262)
  ctx.beginPath()
  ctx.moveTo(90, 310)
  ctx.lineTo(W - 90, 310)
  ctx.moveTo(90, 1010)
  ctx.lineTo(W - 90, 1010)
  ctx.stroke()

  ctx.fillStyle = ink
  ctx.font = font(76, 700)
  // 直排由右到左
  lot.lines.forEach((l, i) => drawColumn(ctx, l, W - 190 - i * 173, 350, 76, 0.16))

  ctx.textAlign = 'left'
  let y = 1064
  for (const [title, text] of [
    [LUCK_NAMES[lot.luck], lot.meaning],
    ['今天的建議', lot.advice],
  ]) {
    ctx.fillStyle = red
    ctx.font = font(34, 700)
    ctx.fillText(title, 90, y)
    y += 46
    ctx.fillStyle = ink
    ctx.font = font(31)
    for (const l of wrapText(ctx, text, W - 180)) {
      ctx.fillText(l, 90, y)
      y += 44
    }
    y += 16
  }
  ctx.textAlign = 'center'
  ctx.globalAlpha = 0.55
  ctx.font = font(22)
  ctx.fillText('ouyang.app/tools/poe', W / 2, H - 72)
  return canvas
}
