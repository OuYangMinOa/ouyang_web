import { newCanvas } from '../kit/canvas'
import { createRng, type Rng } from '../kit/random'

// 作業紙和筆的顏色是成品的一部分，跟網站主題無關

export const PAGE = { w: 1240, h: 1754 }

export const PAPERS = [
  { value: 'manuscript', label: '稿紙（直寫）' },
  { value: 'notebook', label: '筆記紙（橫寫）' },
  { value: 'grid', label: '國小作業簿' },
] as const
export type Paper = (typeof PAPERS)[number]['value']

export const PENS = [
  { value: 'blue', label: '🖊️ 藍筆', color: '#1c3fa8', alpha: 0.92 },
  { value: 'black', label: '🖊️ 黑筆', color: '#22232a', alpha: 0.92 },
  { value: 'pencil', label: '✏️ 鉛筆', color: '#4a4a4f', alpha: 0.72 },
  { value: 'red', label: '🖍️ 紅筆', color: '#c2242c', alpha: 0.9 },
] as const
export type Pen = (typeof PENS)[number]['value']

export type Options = {
  sentence: string
  times: number
  paper: Paper
  pen: Pen
  /** 0 工整～100 鬼畫符 */
  mess: number
  /** 越寫越累，後面越亂 */
  tired: boolean
  /** 偶爾寫錯，劃掉重寫 */
  slips: boolean
  numbered: boolean
  name: string
  seed: number
}

type Cell = { ch: string; /** 寫到全部的百分之幾 */ at: number; wrong?: boolean }
type Layout = { cells: number; place: (i: number) => { x: number; y: number; size: number }; /** 一句寫完要不要換行 */ line: number; draw: (ctx: CanvasRenderingContext2D) => void }

const LAYOUTS: Record<Paper, Layout> = {
  // 直寫，由右到左，一行 20 字、每行之間留注音的空
  manuscript: (() => {
    const cols = 14
    const rows = 22
    const size = 62
    const pitch = 80
    const left = (PAGE.w - cols * pitch) / 2
    const top = 200
    return {
      cells: cols * rows,
      line: rows,
      place: (i) => ({ x: left + (cols - 1 - Math.floor(i / rows)) * pitch + size / 2 + 4, y: top + (i % rows) * size + size / 2, size }),
      draw: (ctx) => {
        ctx.strokeStyle = '#5da271'
        ctx.lineWidth = 2
        for (let c = 0; c < cols; c++) {
          const x = left + c * pitch + 4
          for (let r = 0; r < rows; r++) ctx.strokeRect(x, top + r * size, size, size)
        }
        ctx.lineWidth = 5
        ctx.strokeRect(left - 8, top - 10, cols * pitch + 8, rows * size + 20)
        ctx.fillStyle = '#5da271'
        ctx.font = "500 24px 'Noto Serif TC', serif"
        ctx.textAlign = 'right'
        ctx.fillText(`${cols * rows} 字稿紙`, PAGE.w - left, top + rows * size + 46)
      },
    }
  })(),
  notebook: (() => {
    const cols = 19
    const rows = 25
    const size = 56
    const pitch = 60
    const left = 130
    const top = 170
    return {
      cells: cols * rows,
      line: cols,
      place: (i) => ({ x: left + (i % cols) * 55 + 28, y: top + Math.floor(i / cols) * pitch + pitch * 0.56, size }),
      draw: (ctx) => {
        ctx.strokeStyle = '#a9c5de'
        ctx.lineWidth = 2
        for (let r = 0; r <= rows; r++) {
          ctx.beginPath()
          ctx.moveTo(40, top + r * pitch)
          ctx.lineTo(PAGE.w - 40, top + r * pitch)
          ctx.stroke()
        }
        ctx.strokeStyle = '#e39a9a'
        ctx.beginPath()
        ctx.moveTo(108, 60)
        ctx.lineTo(108, PAGE.h - 40)
        ctx.stroke()
        // 活頁的洞
        ctx.fillStyle = '#dcd8cf'
        for (let i = 0; i < 10; i++) {
          ctx.beginPath()
          ctx.arc(46, 150 + i * 160, 13, 0, 7)
          ctx.fill()
        }
      },
    }
  })(),
  grid: (() => {
    const cols = 10
    const rows = 12
    const size = 100
    const left = 90
    const top = 220
    const pitch = 118
    return {
      cells: cols * rows,
      line: rows,
      place: (i) => ({ x: PAGE.w - left - Math.floor(i / rows) * 106 - 62, y: top + (i % rows) * pitch + pitch / 2, size }),
      draw: (ctx) => {
        ctx.strokeStyle = '#8fb6d9'
        for (let c = 0; c < cols; c++)
          for (let r = 0; r < rows; r++) {
            const x = PAGE.w - left - c * 106 - 106
            const y = top + r * pitch
            ctx.lineWidth = 2.5
            ctx.setLineDash([])
            ctx.strokeRect(x, y, 88, pitch)
            // 右邊窄窄一條是注音格
            ctx.lineWidth = 1.5
            ctx.strokeRect(x + 88, y, 18, pitch)
            ctx.setLineDash([6, 6])
            ctx.beginPath()
            ctx.moveTo(x + 44, y)
            ctx.lineTo(x + 44, y + pitch)
            ctx.moveTo(x, y + pitch / 2)
            ctx.lineTo(x + 88, y + pitch / 2)
            ctx.stroke()
          }
        ctx.setLineDash([])
      },
    }
  })(),
}

/** 寫錯時會誤寫成的字；找不到就寫成下一個字 */
const LOOKALIKE: Record<string, string> = { 再: '在', 在: '再', 己: '已', 已: '己', 的: '得', 得: '的', 講: '溝', 話: '活', 課: '諜', 上: '土', 不: '木', 敢: '散', 做: '作', 作: '做', 會: '曾', 了: '子', 人: '入', 大: '太', 我: '找', 未: '末', 天: '夭', 睡: '唾', 到: '倒' }

/** 把整份作業排成一頁一頁的格子 */
export function plan(o: Options): (Cell | null)[][] {
  const layout = LAYOUTS[o.paper]
  const rng = createRng(o.seed)
  const chars = [...o.sentence.replace(/\s+/g, '')]
  if (chars.length === 0) return [[]]
  const cells: (Cell | null)[] = []
  for (let n = 0; n < o.times; n++) {
    const at = o.times > 1 ? n / (o.times - 1) : 0
    if (o.numbered) for (const ch of `${n + 1}.`) cells.push({ ch, at })
    chars.forEach((ch, i) => {
      if (o.slips && rng.chance(0.006 + at * 0.014)) cells.push({ ch: LOOKALIKE[ch] ?? chars[(i + 1) % chars.length], at, wrong: true })
      cells.push({ ch, at })
    })
    // 同一行剩下的格子還夠寫一遍就空一格接著寫，不夠就從新的一行開始
    const left = (layout.line - (cells.length % layout.line)) % layout.line
    if (left > chars.length + (o.numbered ? 4 : 0) + 1) cells.push(null)
    else for (let i = 0; i < left; i++) cells.push(null)
  }
  const pages: (Cell | null)[][] = []
  for (let i = 0; i < cells.length; i += layout.cells) pages.push(cells.slice(i, i + layout.cells))
  return pages
}

export function drawPage(o: Options, pages: (Cell | null)[][], page: number, font: string): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(PAGE.w, PAGE.h)
  const layout = LAYOUTS[o.paper]
  const rng = createRng(o.seed + page * 977)
  ctx.fillStyle = '#fffef8'
  ctx.fillRect(0, 0, PAGE.w, PAGE.h)
  // 紙的纖維
  for (let i = 0; i < 1500; i++) {
    ctx.fillStyle = `rgb(120 100 60 / ${rng.range(0.01, 0.05)})`
    ctx.fillRect(rng.range(0, PAGE.w), rng.range(0, PAGE.h), rng.range(1, 6), 1)
  }
  layout.draw(ctx)

  const pen = PENS.find((p) => p.value === o.pen)!
  ctx.fillStyle = pen.color
  ctx.strokeStyle = pen.color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (o.name.trim()) {
    ctx.save()
    ctx.textAlign = 'left'
    writeRow(ctx, rng, `姓名：${o.name.trim()}`, o.paper === 'notebook' ? 130 : 96, 120, 46, o.mess, pen.alpha, font)
    ctx.restore()
  }

  // 同一行會一起微微往上或往下飄
  let drift = 0
  pages[page]?.forEach((cell, i) => {
    if (i % layout.line === 0) drift = rng.range(-1, 1)
    if (!cell) return
    const { x, y, size } = layout.place(i)
    const mess = (o.mess / 100) * (o.tired ? 0.45 + cell.at * 1.25 : 1)
    writeChar(ctx, rng, cell.ch, x + drift * mess * 5, y, size, mess, pen.alpha, font)
    if (cell.wrong) scribble(ctx, rng, x, y, size * 0.42)
  })
  return canvas
}

function writeRow(ctx: CanvasRenderingContext2D, rng: Rng, text: string, x: number, y: number, size: number, mess: number, alpha: number, font: string) {
  ctx.textAlign = 'center'
  for (const ch of text) {
    writeChar(ctx, rng, ch, x + size / 2, y, size, mess / 100, alpha, font)
    x += size * 0.98
  }
}

function writeChar(ctx: CanvasRenderingContext2D, rng: Rng, ch: string, x: number, y: number, size: number, mess: number, alpha: number, font: string) {
  const wobble = (v: number) => (rng.next() + rng.next() - 1) * v
  ctx.save()
  ctx.translate(x + wobble(size * 0.16 * mess), y + wobble(size * 0.16 * mess))
  ctx.rotate(wobble(0.05 + mess * 0.34))
  ctx.transform(1 + wobble(0.05 + mess * 0.2), wobble(mess * 0.2), wobble(mess * 0.32), 1 + wobble(0.05 + mess * 0.2), 0, 0)
  const s = size * (/[0-9.]/.test(ch) ? 0.62 : 0.8) * (1 + wobble(0.04 + mess * 0.16))
  ctx.font = `400 ${s}px ${font}`
  ctx.globalAlpha = alpha * (0.86 + rng.next() * 0.14)
  ctx.fillText(ch, 0, 0)
  // 下筆重的地方補一次，看起來有輕重
  if (rng.chance(0.45)) {
    ctx.globalAlpha = alpha * 0.5
    ctx.fillText(ch, rng.range(-0.7, 0.7), rng.range(-0.7, 0.7))
  }
  ctx.restore()
}

/** 寫錯了，亂塗掉 */
function scribble(ctx: CanvasRenderingContext2D, rng: Rng, x: number, y: number, r: number) {
  ctx.save()
  ctx.lineWidth = 3
  ctx.globalAlpha = 0.85
  ctx.beginPath()
  for (let i = 0; i < 13; i++) ctx.lineTo(x + (i % 2 ? r : -r) * rng.range(0.7, 1.1), y - r + (i / 12) * r * 2 + rng.range(-4, 4))
  ctx.stroke()
  ctx.restore()
}
