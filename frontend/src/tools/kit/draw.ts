// 在畫布上排中文：橫排斷行、直排。做成品圖的工具共用

/** 不能放在一行開頭的標點 */
const NO_START = '，。、；：！？」』）》〉】…—～,.;:!?)]}%'

/** 依寬度斷行：中文逐字、英文和數字整個詞一起；標點不會跑到行首 */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const token of paragraph.match(/[\u0021-\u007e\u00a1-\u024f]+|\s+|[^]/gu) ?? ['']) {
      if (!line || ctx.measureText(line + token).width <= maxWidth) {
        line += token
        continue
      }
      // 行首不放標點：把前一個字一起帶下去
      if (NO_START.includes(token[0]) && line.length > 1) {
        const chars = [...line]
        const last = chars.pop()!
        lines.push(chars.join('').trimEnd())
        line = last + token
        continue
      }
      lines.push(line.trimEnd())
      line = token.trimStart()
      // 一個詞就比一行還寬（很長的網址）：硬切
      while (ctx.measureText(line).width > maxWidth && [...line].length > 1) {
        const chars = [...line]
        let n = 1
        while (n < chars.length && ctx.measureText(chars.slice(0, n + 1).join('')).width <= maxWidth) n++
        lines.push(chars.slice(0, n).join(''))
        line = chars.slice(n).join('')
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}

/** 找一個放得進 maxWidth × maxHeight 的最大字級，回傳字級和斷好的行；font 給字級、傳回完整的 font 字串 */
export function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  { maxWidth, maxHeight, max, min = 10, lineHeight = 1.4, font }: { maxWidth: number; maxHeight: number; max: number; min?: number; lineHeight?: number; font: (size: number) => string },
): { size: number; lines: string[] } {
  let low = min
  let high = max
  let best = { size: min, lines: [] as string[] }
  for (let i = 0; i < 12; i++) {
    const size = (low + high) / 2
    ctx.font = font(size)
    const lines = wrapText(ctx, text, maxWidth)
    const fits = lines.length * size * lineHeight <= maxHeight && lines.every((l) => ctx.measureText(l).width <= maxWidth + 1)
    if (fits) {
      best = { size, lines }
      low = size
    } else high = size
  }
  ctx.font = font(best.size)
  if (best.lines.length === 0) best.lines = wrapText(ctx, text, maxWidth)
  return best
}

/** 直排時要轉 90 度的符號 */
const ROTATE = '「」『』（）()《》〈〉【】—–-…～~《》[]:：'
/** 直排時靠右上角的標點 */
const CORNER = '，。、；'

/** 直排一行，從 (x, y) 往下寫，x 是這一行的中線；回傳寫完的 y */
export function drawColumn(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, gap = 0.12): number {
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const ch of text) {
    const cy = y + size / 2
    if (ROTATE.includes(ch)) {
      ctx.save()
      ctx.translate(x, cy)
      ctx.rotate(Math.PI / 2)
      ctx.fillText(ch, 0, 0)
      ctx.restore()
    } else if (CORNER.includes(ch)) ctx.fillText(ch, x + size * 0.6, cy - size * 0.6)
    else ctx.fillText(ch, x, cy)
    y += ch === ' ' ? size * 0.5 : size * (1 + gap)
  }
  ctx.restore()
  return y
}

/** 畫圓角方框的路徑 */
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}
